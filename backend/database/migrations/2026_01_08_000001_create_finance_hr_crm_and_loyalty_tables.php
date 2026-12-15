<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('expense_categories', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('restaurant_id')->constrained('restaurants')->cascadeOnDelete();
            $table->string('name', 120);
            $table->string('code', 40);
            $table->boolean('is_system')->default(false);
            $table->timestamps();

            $table->unique(['restaurant_id', 'code']);
        });

        Schema::create('expenses', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('restaurant_id')->constrained('restaurants')->cascadeOnDelete();
            $table->foreignId('branch_id')->constrained('branches')->cascadeOnDelete();
            $table->foreignId('expense_category_id')->constrained('expense_categories')->restrictOnDelete();
            $table->foreignId('recorded_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->string('reference_number', 64)->nullable();
            $table->string('vendor_name', 160);
            $table->string('description', 255);
            $table->decimal('amount', 12, 2);
            $table->string('payment_method', 32)->default('bank_transfer'); // cash | card | bank_transfer | mobile_wallet
            $table->timestamp('incurred_at')->useCurrent();
            $table->string('notes', 500)->nullable();
            $table->timestamps();

            $table->index(['branch_id', 'incurred_at']);
            $table->index(['restaurant_id', 'expense_category_id']);
        });

        Schema::create('staff_profiles', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('user_id')->unique()->constrained('users')->cascadeOnDelete();
            $table->foreignId('branch_id')->nullable()->constrained('branches')->nullOnDelete();
            $table->string('job_title', 120);
            $table->string('employment_type', 32)->default('full_time'); // full_time | part_time | contract
            $table->string('pay_basis', 24)->default('monthly'); // monthly | hourly
            $table->decimal('base_salary', 12, 2)->default(0);
            $table->decimal('hourly_rate', 10, 2)->default(0);
            $table->date('hired_on')->nullable();
            $table->boolean('is_active')->default(true);
            $table->timestamps();
        });

        Schema::create('staff_attendance_logs', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('branch_id')->constrained('branches')->cascadeOnDelete();
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->timestamp('clock_in_at');
            $table->timestamp('clock_out_at')->nullable();
            $table->unsignedInteger('minutes_worked')->default(0);
            $table->string('notes', 255)->nullable();
            $table->timestamps();

            $table->index(['branch_id', 'user_id', 'clock_in_at']);
        });

        Schema::create('payroll_runs', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('restaurant_id')->constrained('restaurants')->cascadeOnDelete();
            $table->foreignId('branch_id')->constrained('branches')->cascadeOnDelete();
            $table->foreignId('generated_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->string('period_label', 80);
            $table->date('period_start');
            $table->date('period_end');
            $table->string('status', 24)->default('draft'); // draft | approved | paid
            $table->decimal('total_gross', 14, 2)->default(0);
            $table->decimal('total_deductions', 14, 2)->default(0);
            $table->decimal('total_net', 14, 2)->default(0);
            $table->timestamp('paid_at')->nullable();
            $table->timestamps();

            $table->index(['branch_id', 'status']);
        });

        Schema::create('payroll_items', function (Blueprint $table) {
            $table->id();
            $table->foreignId('payroll_run_id')->constrained('payroll_runs')->cascadeOnDelete();
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->string('staff_name', 160);
            $table->decimal('hours_worked', 8, 2)->default(0);
            $table->decimal('base_pay', 12, 2)->default(0);
            $table->decimal('overtime_pay', 12, 2)->default(0);
            $table->decimal('bonus_pay', 12, 2)->default(0);
            $table->decimal('deductions', 12, 2)->default(0);
            $table->decimal('net_pay', 12, 2)->default(0);
            $table->timestamps();
        });

        Schema::create('customers', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('restaurant_id')->constrained('restaurants')->cascadeOnDelete();
            $table->string('name', 160);
            $table->string('phone', 40);
            $table->string('email', 160)->nullable();
            $table->integer('loyalty_points')->default(0);
            $table->decimal('lifetime_spend', 14, 2)->default(0);
            $table->unsignedInteger('visit_count')->default(0);
            $table->string('notes', 500)->nullable();
            $table->timestamp('last_visit_at')->nullable();
            $table->timestamps();

            $table->unique(['restaurant_id', 'phone']);
        });

        Schema::create('loyalty_transactions', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('customer_id')->constrained('customers')->cascadeOnDelete();
            $table->foreignId('branch_id')->nullable()->constrained('branches')->nullOnDelete();
            $table->foreignId('order_id')->nullable()->constrained('orders')->nullOnDelete();
            $table->string('type', 24); // earn | redeem | adjust
            $table->integer('points_delta');
            $table->integer('balance_after');
            $table->string('notes', 300)->nullable();
            $table->timestamp('created_at')->useCurrent();

            $table->index(['customer_id', 'created_at']);
        });

        Schema::create('coupons', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('restaurant_id')->constrained('restaurants')->cascadeOnDelete();
            $table->string('code', 40);
            $table->string('description', 255);
            $table->string('discount_type', 24); // percentage | fixed
            $table->decimal('discount_value', 10, 2);
            $table->decimal('min_order_amount', 12, 2)->default(0);
            $table->decimal('max_discount_amount', 12, 2)->nullable();
            $table->unsignedInteger('usage_limit')->nullable();
            $table->unsignedInteger('times_used')->default(0);
            $table->timestamp('starts_at')->nullable();
            $table->timestamp('expires_at')->nullable();
            $table->boolean('is_active')->default(true);
            $table->timestamps();

            $table->unique(['restaurant_id', 'code']);
        });

        Schema::table('orders', function (Blueprint $table) {
            $table->foreignId('customer_id')->nullable()->after('session_guest_id')->constrained('customers')->nullOnDelete();
            $table->string('coupon_code', 40)->nullable()->after('discount_total');
        });
    }

    public function down(): void
    {
        Schema::table('orders', function (Blueprint $table) {
            $table->dropConstrainedForeignId('customer_id');
            $table->dropColumn('coupon_code');
        });
        Schema::dropIfExists('coupons');
        Schema::dropIfExists('loyalty_transactions');
        Schema::dropIfExists('customers');
        Schema::dropIfExists('payroll_items');
        Schema::dropIfExists('payroll_runs');
        Schema::dropIfExists('staff_attendance_logs');
        Schema::dropIfExists('staff_profiles');
        Schema::dropIfExists('expenses');
        Schema::dropIfExists('expense_categories');
    }
};
