<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('restaurant_tables', function (Blueprint $table) {
            $table->uuid('merged_group_uuid')->nullable()->after('status');
            $table->index(['branch_id', 'status']);
        });

        Schema::create('table_sessions', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('branch_id')->constrained('branches')->cascadeOnDelete();
            $table->foreignId('table_id')->constrained('restaurant_tables')->cascadeOnDelete();
            $table->foreignId('opened_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->string('session_code', 16);
            $table->string('status', 24)->default('active'); // active, closed, expired
            $table->json('merged_table_ids')->nullable();
            $table->timestamp('opened_at')->useCurrent();
            $table->timestamp('expires_at')->nullable();
            $table->timestamp('closed_at')->nullable();
            $table->timestamps();
            $table->index(['table_id', 'status']);
            $table->index(['branch_id', 'status']);
        });

        Schema::create('session_guests', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('table_session_id')->constrained('table_sessions')->cascadeOnDelete();
            $table->string('guest_label', 80);
            $table->string('guest_token_hash', 64)->unique();
            $table->boolean('is_host')->default(false);
            $table->timestamp('joined_at')->useCurrent();
            $table->timestamp('last_seen_at')->nullable();
            $table->timestamps();
        });

        Schema::create('table_reservations', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('branch_id')->constrained('branches')->cascadeOnDelete();
            $table->foreignId('table_id')->nullable()->constrained('restaurant_tables')->nullOnDelete();
            $table->string('guest_name', 120);
            $table->string('guest_phone', 40);
            $table->unsignedSmallInteger('party_size')->default(2);
            $table->timestamp('reserved_for');
            $table->string('status', 24)->default('confirmed'); // confirmed, seated, cancelled, no_show
            $table->string('notes', 500)->nullable();
            $table->timestamps();
            $table->index(['branch_id', 'reserved_for', 'status']);
        });

        Schema::create('customer_requests', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('branch_id')->constrained('branches')->cascadeOnDelete();
            $table->foreignId('table_id')->constrained('restaurant_tables')->cascadeOnDelete();
            $table->foreignId('table_session_id')->constrained('table_sessions')->cascadeOnDelete();
            $table->foreignId('session_guest_id')->nullable()->constrained('session_guests')->nullOnDelete();
            $table->string('request_type', 32); // waiter, water, cutlery, cleaning, bill, split_bill
            $table->string('notes', 255)->nullable();
            $table->string('status', 24)->default('pending'); // pending, acknowledged, resolved
            $table->foreignId('resolved_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('resolved_at')->nullable();
            $table->timestamps();
            $table->index(['branch_id', 'status', 'created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('customer_requests');
        Schema::dropIfExists('table_reservations');
        Schema::dropIfExists('session_guests');
        Schema::dropIfExists('table_sessions');
        Schema::table('restaurant_tables', function (Blueprint $table) {
            $table->dropIndex(['branch_id', 'status']);
            $table->dropColumn('merged_group_uuid');
        });
    }
};
