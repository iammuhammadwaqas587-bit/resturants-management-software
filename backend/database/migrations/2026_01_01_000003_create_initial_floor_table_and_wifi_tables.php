<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('restaurant_floors', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('branch_id')->constrained('branches')->cascadeOnDelete();
            $table->string('name', 80);
            $table->unsignedInteger('sort_order')->default(0);
            $table->boolean('is_active')->default(true);
            $table->timestamps();
        });

        Schema::create('restaurant_tables', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('branch_id')->constrained('branches')->cascadeOnDelete();
            $table->foreignId('floor_id')->constrained('restaurant_floors')->cascadeOnDelete();
            $table->string('table_number', 24);
            $table->string('name', 80)->nullable();
            $table->unsignedSmallInteger('capacity')->default(4);
            $table->string('status', 32)->default('available');
            $table->boolean('is_active')->default(true);
            $table->timestamps();
            $table->unique(['branch_id', 'table_number']);
        });

        Schema::create('table_qr_codes', function (Blueprint $table) {
            $table->id();
            $table->foreignId('table_id')->constrained('restaurant_tables')->cascadeOnDelete();
            $table->string('qr_token', 64)->unique();
            $table->boolean('is_active')->default(true);
            $table->timestamp('rotated_at')->nullable();
            $table->timestamps();
        });

        Schema::create('wifi_settings', function (Blueprint $table) {
            $table->id();
            $table->foreignId('branch_id')->constrained('branches')->cascadeOnDelete();
            $table->string('ssid', 64);
            $table->string('encrypted_password', 255)->nullable();
            $table->string('security_type', 16)->default('WPA2');
            $table->boolean('show_on_qr_menu')->default(true);
            $table->timestamps();
            $table->unique('branch_id');
        });

        Schema::create('kitchen_stations', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('branch_id')->constrained('branches')->cascadeOnDelete();
            $table->string('name', 80);
            $table->string('code', 32);
            $table->string('color_hex', 7)->default('#0D9488');
            $table->boolean('sound_alerts_enabled')->default(true);
            $table->boolean('is_active')->default(true);
            $table->timestamps();
            $table->unique(['branch_id', 'code']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('kitchen_stations');
        Schema::dropIfExists('wifi_settings');
        Schema::dropIfExists('table_qr_codes');
        Schema::dropIfExists('restaurant_tables');
        Schema::dropIfExists('restaurant_floors');
    }
};
