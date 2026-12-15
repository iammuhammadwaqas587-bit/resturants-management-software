<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('kitchen_tickets', function (Blueprint $table) {
            $table->foreignId('assigned_to_user_id')->nullable()->after('priority')->constrained('users')->nullOnDelete();
            $table->timestamp('bumped_at')->nullable()->after('served_at');
            $table->timestamp('recalled_at')->nullable()->after('bumped_at');
        });

        Schema::table('customer_requests', function (Blueprint $table) {
            $table->foreignId('acknowledged_by_user_id')->nullable()->after('status')->constrained('users')->nullOnDelete();
            $table->foreignId('resolved_by_user_id')->nullable()->after('acknowledged_by_user_id')->constrained('users')->nullOnDelete();
            $table->timestamp('acknowledged_at')->nullable()->after('resolved_by_user_id');
            $table->timestamp('resolved_at')->nullable()->after('acknowledged_at');
        });
    }

    public function down(): void
    {
        Schema::table('customer_requests', function (Blueprint $table) {
            $table->dropConstrainedForeignId('acknowledged_by_user_id');
            $table->dropConstrainedForeignId('resolved_by_user_id');
            $table->dropColumn(['acknowledged_at', 'resolved_at']);
        });

        Schema::table('kitchen_tickets', function (Blueprint $table) {
            $table->dropConstrainedForeignId('assigned_to_user_id');
            $table->dropColumn(['bumped_at', 'recalled_at']);
        });
    }
};
