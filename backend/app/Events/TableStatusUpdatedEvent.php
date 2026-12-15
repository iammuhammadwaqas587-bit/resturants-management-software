<?php

namespace App\Events;

use Illuminate\Broadcasting\PrivateChannel;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;

class TableStatusUpdatedEvent implements ShouldBroadcastNow
{
    use Dispatchable, SerializesModels;

    public function __construct(
        public readonly int $branchId,
        public readonly string $tableUuid,
        public readonly string $tableNumber,
        public readonly string $status
    ) {
    }

    public function broadcastOn(): array
    {
        return [
            new PrivateChannel("branch.{$this->branchId}.tables"),
            new PrivateChannel("branch.{$this->branchId}.waiters"),
        ];
    }

    public function broadcastAs(): string
    {
        return 'table.updated';
    }

    public function broadcastWith(): array
    {
        return [
            'table_uuid' => $this->tableUuid,
            'table_number' => $this->tableNumber,
            'status' => $this->status,
            'branch_id' => $this->branchId,
        ];
    }
}
