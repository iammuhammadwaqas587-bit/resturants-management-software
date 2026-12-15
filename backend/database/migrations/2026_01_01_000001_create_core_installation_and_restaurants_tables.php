<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('installation_registry', function (Blueprint $table) {
            $table->id();
            $table->uuid('installation_uuid')->unique();
            $table->string('hardware_fingerprint', 128)->nullable();
            $table->string('app_version', 32)->default('1.0.0');
            $table->boolean('setup_completed')->default(false);
            $table->timestamp('setup_completed_at')->nullable();
            $table->boolean('cloud_registered')->default(false);
            $table->timestamp('cloud_registered_at')->nullable();
            $table->timestamps();
        });

        Schema::create('restaurants', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->string('name', 160);
            $table->string('legal_name', 180)->nullable();
            $table->string('logo_path', 255)->nullable();
            $table->string('address_line_1', 255);
            $table->string('address_line_2', 255)->nullable();
            $table->string('city', 100);
            $table->string('country_code', 2)->default('US');
            $table->string('phone', 40);
            $table->string('email', 160)->nullable();
            $table->char('currency_code', 3)->default('USD');
            $table->string('currency_symbol', 8)->default('$');
            $table->string('timezone', 64)->default('UTC');
            $table->decimal('default_tax_rate', 6, 4)->default(0.0000);
            $table->boolean('tax_inclusive')->default(false);
            $table->decimal('service_charge_rate', 6, 4)->default(0.0000);
            $table->timestamps();
        });

        Schema::create('restaurant_settings', function (Blueprint $table) {
            $table->id();
            $table->foreignId('restaurant_id')->constrained('restaurants')->cascadeOnDelete();
            $table->string('receipt_header', 500)->nullable();
            $table->string('receipt_footer', 500)->nullable();
            $table->string('printer_connection_type', 32)->default('lan');
            $table->string('printer_address', 128)->nullable();
            $table->boolean('customer_registration_required')->default(false);
            $table->boolean('auto_backup_enabled')->default(true);
            $table->string('backup_frequency', 24)->default('daily');
            $table->boolean('cloud_sync_enabled')->default(false);
            $table->json('opening_hours')->nullable();
            $table->timestamps();
            $table->unique('restaurant_id');
        });

        Schema::create('branches', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('restaurant_id')->constrained('restaurants')->cascadeOnDelete();
            $table->string('name', 120);
            $table->string('code', 24);
            $table->string('address', 255)->nullable();
            $table->string('phone', 40)->nullable();
            $table->string('timezone', 64)->nullable();
            $table->boolean('is_primary')->default(false);
            $table->boolean('is_active')->default(true);
            $table->timestamps();
            $table->unique(['restaurant_id', 'code']);
        });

        Schema::create('branch_settings', function (Blueprint $table) {
            $table->id();
            $table->foreignId('branch_id')->constrained('branches')->cascadeOnDelete();
            $table->decimal('tax_rate_override', 6, 4)->nullable();
            $table->decimal('service_charge_override', 6, 4)->nullable();
            $table->json('opening_hours')->nullable();
            $table->string('local_server_ip', 64)->nullable();
            $table->string('local_domain', 160)->nullable();
            $table->timestamps();
            $table->unique('branch_id');
        });

        Schema::create('system_settings', function (Blueprint $table) {
            $table->id();
            $table->string('key', 120)->unique();
            $table->json('value')->nullable();
            $table->boolean('is_secret')->default(false);
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('system_settings');
        Schema::dropIfExists('branch_settings');
        Schema::dropIfExists('branches');
        Schema::dropIfExists('restaurant_settings');
        Schema::dropIfExists('restaurants');
        Schema::dropIfExists('installation_registry');
    }
};
