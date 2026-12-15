<?php

namespace App\Events;

use Illuminate\Broadcasting\PrivateChannel;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;

class KitchenTicketUpdatedEvent implements ShouldBroadcastNow
{
    use Dispatchable, SerializesModels;

    public function __construct(
        public readonly int $branchId,
        public readonly string $ticketUuid,
        public readonly string $ticketNumber,
        public readonly string $orderUuid,
        public readonly string $status,
        public readonly int $priority = 0,
        public readonly ?int $kitchenStationId = null
    ) {
    }

    public function broadcastOn(): array
    {
        $channels = [
            new PrivateChannel("branch.{$this->branchId}.kitchen"),
            new PrivateChannel("branch.{$this->branchId}.waiters"),
        ];

        if ($this->kitchenStationId) {
            $channels[] = new PrivateChannel("branch.{$this->branchId}.station.{$this->kitchenStationId}");
        }

        return $channels;
    }

    public function broadcastAs(): string
    {
        return 'kitchen_ticket.updated';
    }

    public function broadcastWith(): array
    {
        return [
            'ticket_uuid' => $this->ticketUuid,
            'ticket_number' => $this->ticketNumber,
            'order_uuid' => $this->orderUuid,
            'kitchen_station_id' => $this->kitchenStationId,
            'status' => $this->status,
            'priority' => $this->priority,
        ];
    }
}
