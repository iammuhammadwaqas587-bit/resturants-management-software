<?php

use Illuminate\Support\Facades\Broadcast;

Broadcast::channel('branch.{branchId}.kitchen', function ($user, int $branchId) {
    return $user->is_active && $user->hasPermission('kitchen.view');
});

Broadcast::channel('branch.{branchId}.station.{stationId}', function ($user, int $branchId, int $stationId) {
    return $user->is_active && $user->hasPermission('kitchen.view');
});

Broadcast::channel('branch.{branchId}.orders', function ($user, int $branchId) {
    return $user->is_active && $user->hasPermission('orders.view');
});

Broadcast::channel('branch.{branchId}.waiters', function ($user, int $branchId) {
    return $user->is_active && $user->hasPermission('orders.view');
});

Broadcast::channel('branch.{branchId}.tables', function ($user, int $branchId) {
    return $user->is_active && ($user->hasPermission('tables.manage') || $user->hasPermission('orders.view'));
});
