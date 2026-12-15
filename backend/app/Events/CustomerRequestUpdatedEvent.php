<?php

namespace App\Events;

use Illuminate\Broadcasting\PrivateChannel;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;

class CustomerRequestUpdatedEvent implements ShouldBroadcastNow
{
    use Dispatchable, SerializesModels;

    public function __construct(
        public readonly int $branchId,
        public readonly string $requestUuid,
        public readonly string $requestType,
        public readonly string $status,
        public readonly string $tableNumber
    ) {
    }

    public function broadcastOn(): array
    {
        return [
            new PrivateChannel("branch.{$this->branchId}.waiters"),
            new PrivateChannel("branch.{$this->branchId}.orders"),
        ];
    }

    public function broadcastAs(): string
    {
        return 'customer_request.updated';
    }

    public function broadcastWith(): array
    {
        return [
            'request_uuid' => $this->requestUuid,
            'request_type' => $this->requestType,
            'status' => $this->status,
            'table_number' => $this->tableNumber,
            'branch_id' => $this->branchId,
        ];
    }
}
