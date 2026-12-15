<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('cashier_shifts', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('branch_id')->constrained('branches')->cascadeOnDelete();
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->string('terminal_name', 80)->default('POS-01');
            $table->string('status', 20)->default('open'); // open | closed
            $table->decimal('opening_float', 12, 2)->default(0);
            $table->decimal('expected_cash', 12, 2)->default(0);
            $table->decimal('counted_cash', 12, 2)->nullable();
            $table->decimal('cash_variance', 12, 2)->nullable();
            $table->string('closing_notes', 500)->nullable();
            $table->timestamp('opened_at')->useCurrent();
            $table->timestamp('closed_at')->nullable();
            $table->timestamps();

            $table->index(['branch_id', 'status']);
        });

        Schema::create('cash_drawer_movements', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('cashier_shift_id')->constrained('cashier_shifts')->cascadeOnDelete();
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->string('movement_type', 20); // cash_in | cash_out
            $table->decimal('amount', 12, 2);
            $table->string('reason', 255);
            $table->timestamp('created_at')->useCurrent();
        });

        Schema::create('payments', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('branch_id')->constrained('branches')->cascadeOnDelete();
            $table->foreignId('order_id')->constrained('orders')->cascadeOnDelete();
            $table->foreignId('cashier_shift_id')->nullable()->constrained('cashier_shifts')->nullOnDelete();
            $table->foreignId('processed_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->string('payment_method', 32); // cash | card | mobile_wallet | bank_transfer | voucher
            $table->decimal('amount', 12, 2);
            $table->decimal('tip_amount', 12, 2)->default(0);
            $table->decimal('tendered_amount', 12, 2)->nullable();
            $table->decimal('change_given', 12, 2)->default(0);
            $table->string('reference_number', 100)->nullable();
            $table->string('status', 24)->default('completed'); // completed | refunded | partially_refunded
            $table->string('idempotency_key', 100)->nullable();
            $table->timestamp('paid_at')->useCurrent();
            $table->timestamps();

            $table->unique(['branch_id', 'idempotency_key']);
            $table->index(['order_id', 'status']);
        });

        Schema::create('refunds', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('branch_id')->constrained('branches')->cascadeOnDelete();
            $table->foreignId('order_id')->constrained('orders')->cascadeOnDelete();
            $table->foreignId('payment_id')->constrained('payments')->cascadeOnDelete();
            $table->foreignId('cashier_shift_id')->nullable()->constrained('cashier_shifts')->nullOnDelete();
            $table->foreignId('refunded_by_user_id')->constrained('users')->cascadeOnDelete();
            $table->string('refund_method', 32); // cash | original_method
            $table->decimal('amount', 12, 2);
            $table->string('reason', 255);
            $table->timestamp('refunded_at')->useCurrent();
            $table->timestamps();
        });

        Schema::create('invoices', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('branch_id')->constrained('branches')->cascadeOnDelete();
            $table->foreignId('order_id')->constrained('orders')->cascadeOnDelete();
            $table->string('invoice_number', 40);
            $table->string('currency_code', 3)->default('USD');
            $table->decimal('subtotal', 12, 2);
            $table->decimal('discount_total', 12, 2)->default(0);
            $table->decimal('tax_total', 12, 2)->default(0);
            $table->decimal('service_charge_total', 12, 2)->default(0);
            $table->decimal('grand_total', 12, 2);
            $table->decimal('paid_total', 12, 2);
            $table->json('snapshot_payload');
            $table->timestamp('issued_at')->useCurrent();
            $table->timestamps();

            $table->unique(['branch_id', 'invoice_number']);
            $table->unique(['order_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('invoices');
        Schema::dropIfExists('refunds');
        Schema::dropIfExists('payments');
        Schema::dropIfExists('cash_drawer_movements');
        Schema::dropIfExists('cashier_shifts');
    }
};
