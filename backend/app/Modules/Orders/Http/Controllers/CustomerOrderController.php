<?php

namespace App\Modules\Orders\Http\Controllers;

use App\Events\KitchenTicketUpdatedEvent;
use App\Events\OrderUpdatedEvent;
use App\Modules\Menus\Models\Menu;
use App\Modules\Orders\Models\Order;
use App\Modules\Orders\Services\OrderEngineService;
use App\Modules\Restaurants\Models\Branch;
use App\Modules\Restaurants\Models\Restaurant;
use App\Modules\Tables\Models\SessionGuest;
use App\Modules\Tables\Models\TableQrCode;
use App\Modules\Tables\Models\TableSession;
use App\Services\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class CustomerOrderController
{
    public function __construct(private readonly OrderEngineService $engine)
    {
    }

    public function menu(string $qrToken): JsonResponse
    {
        $qr = TableQrCode::with('table.floor')->where('qr_token', $qrToken)->where('is_active', true)->first();
        if (! $qr || ! $qr->table || ! $qr->table->is_active) {
            return ApiResponse::error('INVALID_QR_TOKEN', 'This table QR code is invalid or has been rotated.', [], 404);
        }

        $branch = Branch::findOrFail($qr->table->branch_id);
        $restaurant = Restaurant::findOrFail($branch->restaurant_id);

        $menus = Menu::query()
            ->where('restaurant_id', $restaurant->id)
            ->where('is_active', true)
            ->where(function ($q) use ($branch) {
                $q->whereNull('branch_id')->orWhere('branch_id', $branch->id);
            })
            ->with([
                'categories' => fn ($q) => $q->where('is_active', true)->orderBy('sort_order'),
                'categories.products' => fn ($q) => $q->where('is_available', true)->orderBy('sort_order'),
                'categories.products.variations' => fn ($q) => $q->where('is_available', true)->orderBy('sort_order'),
                'categories.products.modifierGroups.modifiers' => fn ($q) => $q->where('is_available', true)->orderBy('sort_order'),
                'categories.products.allergens',
            ])
            ->orderBy('sort_order')
            ->get();

        return ApiResponse::ok([
            'restaurant' => [
                'name' => $restaurant->name,
                'currency_code' => $restaurant->currency_code,
                'currency_symbol' => $restaurant->currency_symbol,
                'default_tax_rate' => $restaurant->default_tax_rate,
                'tax_inclusive' => $restaurant->tax_inclusive,
                'service_charge_rate' => $restaurant->service_charge_rate,
            ],
            'branch' => [
                'id' => $branch->id,
                'name' => $branch->name,
            ],
            'table' => [
                'table_number' => $qr->table->table_number,
                'name' => $qr->table->name,
                'floor_name' => $qr->table->floor?->name,
            ],
            'menus' => $menus,
        ]);
    }

    public function sessionOrders(Request $request): JsonResponse
    {
        $resolved = $this->resolveGuestSession($request);
        if ($resolved instanceof JsonResponse) {
            return $resolved;
        }
        [, $session] = $resolved;

        $orders = Order::query()
            ->where('table_session_id', $session->id)
            ->with(['items.modifiers', 'statusHistory'])
            ->orderByDesc('id')
            ->get();

        return ApiResponse::ok($orders);
    }

    public function store(Request $request): JsonResponse
    {
        $resolved = $this->resolveGuestSession($request);
        if ($resolved instanceof JsonResponse) {
            return $resolved;
        }
        [$guest, $session] = $resolved;

        $validated = $request->validate([
            'notes' => ['nullable', 'string', 'max:500'],
            'items' => ['required', 'array', 'min:1', 'max:50'],
            'items.*.product_id' => ['required', 'integer'],
            'items.*.variation_id' => ['nullable', 'integer'],
            'items.*.quantity' => ['required', 'integer', 'min:1', 'max:99'],
            'items.*.modifier_ids' => ['nullable', 'array'],
            'items.*.modifier_ids.*' => ['integer'],
            'items.*.notes' => ['nullable', 'string', 'max:300'],
        ]);

        $idempotencyKey = $request->header('Idempotency-Key');
        if ($idempotencyKey) {
            $existing = Order::where('branch_id', $session->branch_id)
                ->where('idempotency_key', $idempotencyKey)
                ->with(['items.modifiers', 'kitchenTickets'])
                ->first();
            if ($existing) {
                return ApiResponse::ok($existing, ['idempotent_replay' => true], 200);
            }
        }

        $branch = Branch::findOrFail($session->branch_id);
        $restaurant = Restaurant::findOrFail($branch->restaurant_id);

        $order = DB::transaction(function () use ($session, $guest, $restaurant, $validated, $idempotencyKey) {
            $order = Order::create([
                'uuid' => (string) Str::uuid(),
                'restaurant_id' => $restaurant->id,
                'branch_id' => $session->branch_id,
                'table_id' => $session->table_id,
                'table_session_id' => $session->id,
                'session_guest_id' => $guest->id,
                'order_number' => $this->engine->nextOrderNumber($session->branch_id),
                'order_type' => 'dine_in',
                'source' => 'qr_menu',
                'status' => 'confirmed',
                'payment_status' => 'unpaid',
                'customer_name' => $guest->guest_label,
                'notes' => $validated['notes'] ?? null,
                'currency_code' => $restaurant->currency_code,
                'idempotency_key' => $idempotencyKey,
                'confirmed_at' => now(),
            ]);

            $this->engine->appendOrderItemsAndCreateTickets($order, $restaurant, $validated['items'], $guest->id);
            $this->engine->recordStatusChange($order, null, 'confirmed', null, 'Placed from QR table menu');

            return $order->fresh(['items.modifiers', 'kitchenTickets', 'statusHistory']);
        });

        event(new OrderUpdatedEvent($order->branch_id, $order->uuid, $order->order_number, $order->status, $order->payment_status, $session->uuid, 'order.created'));
        foreach ($order->kitchenTickets as $kt) {
            event(new KitchenTicketUpdatedEvent($kt->branch_id, $kt->uuid, $kt->ticket_number, $order->uuid, $kt->status, $kt->priority, $kt->kitchen_station_id));
        }

        return ApiResponse::ok($order, [], 201);
    }

    private function resolveGuestSession(Request $request): array|JsonResponse
    {
        $guestToken = $request->header('X-Table-Session-Token');
        if (! $guestToken) {
            return ApiResponse::error('MISSING_SESSION_TOKEN', 'Table session token is required.', [], 401);
        }

        $guest = SessionGuest::where('guest_token_hash', hash('sha256', $guestToken))->first();
        if (! $guest) {
            return ApiResponse::error('INVALID_SESSION_TOKEN', 'Guest session token was not recognized.', [], 401);
        }

        $session = TableSession::findOrFail($guest->table_session_id);
        if ($session->status !== 'active' || ($session->expires_at && $session->expires_at->isPast())) {
            return ApiResponse::error('SESSION_CLOSED', 'This dining session has ended.', [], 409);
        }

        return [$guest, $session];
    }
}
