<?php

namespace App\Events;

use Illuminate\Broadcasting\PrivateChannel;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;

class OrderUpdatedEvent implements ShouldBroadcastNow
{
    use Dispatchable, SerializesModels;

    public function __construct(
        public readonly int $branchId,
        public readonly string $orderUuid,
        public readonly string $orderNumber,
        public readonly string $status,
        public readonly string $paymentStatus,
        public readonly ?string $tableSessionUuid = null,
        public readonly string $eventType = 'order.updated'
    ) {
    }

    public function broadcastOn(): array
    {
        $channels = [
            new PrivateChannel("branch.{$this->branchId}.orders"),
            new PrivateChannel("branch.{$this->branchId}.waiters"),
        ];

        if ($this->tableSessionUuid) {
            $channels[] = new PrivateChannel("table-session.{$this->tableSessionUuid}");
        }

        return $channels;
    }

    public function broadcastAs(): string
    {
        return $this->eventType;
    }

    public function broadcastWith(): array
    {
        return [
            'order_uuid' => $this->orderUuid,
            'order_number' => $this->orderNumber,
            'status' => $this->status,
            'payment_status' => $this->paymentStatus,
            'branch_id' => $this->branchId,
        ];
    }
}
