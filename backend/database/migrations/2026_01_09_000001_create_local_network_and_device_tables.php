<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('local_network_configs', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('restaurant_id')->constrained('restaurants')->cascadeOnDelete();
            $table->foreignId('branch_id')->constrained('branches')->cascadeOnDelete();
            $table->string('local_domain', 120)->default('main.restaurant.local');
            $table->string('local_server_ip', 64)->default('192.168.10.50');
            $table->unsignedInteger('https_port')->default(443);
            $table->unsignedInteger('ws_port')->default(8080);
            $table->boolean('mdns_enabled')->default(true);
            $table->boolean('split_dns_enabled')->default(true);
            $table->boolean('tls_enabled')->default(true);
            $table->string('ca_common_name', 160)->default('Smart Restaurant OS Local Root CA');
            $table->string('ca_fingerprint_sha256', 96);
            $table->timestamp('server_cert_expires_at')->nullable();
            $table->string('upstream_dns', 120)->default('1.1.1.1, 8.8.8.8');
            $table->timestamps();

            $table->unique(['restaurant_id', 'branch_id']);
        });

        Schema::create('registered_lan_devices', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('restaurant_id')->constrained('restaurants')->cascadeOnDelete();
            $table->foreignId('branch_id')->constrained('branches')->cascadeOnDelete();
            $table->string('device_uuid', 64);
            $table->string('device_name', 120);
            $table->string('device_role', 32)->default('pos');
            $table->string('platform', 32)->default('pwa');
            $table->string('lan_ip', 64)->nullable();
            $table->string('user_agent', 255)->nullable();
            $table->boolean('is_active')->default(true);
            $table->timestamp('last_seen_at')->nullable();
            $table->foreignId('registered_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('revoked_at')->nullable();
            $table->timestamps();

            $table->unique(['restaurant_id', 'device_uuid']);
            $table->index(['restaurant_id', 'branch_id', 'is_active']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('registered_lan_devices');
        Schema::dropIfExists('local_network_configs');
    }
};
