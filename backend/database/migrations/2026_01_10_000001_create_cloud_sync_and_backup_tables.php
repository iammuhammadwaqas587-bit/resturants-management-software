<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('cloud_installations', function (Blueprint $table) {
            $table->id();
            $table->uuid('installation_uuid')->unique();
            $table->foreignId('restaurant_id')->constrained('restaurants')->cascadeOnDelete();
            $table->string('branch_code', 32)->default('MAIN');
            $table->string('encryption_salt', 128);
            $table->boolean('is_active')->default(true);
            $table->timestamp('last_synced_at')->nullable();
            $table->timestamps();
        });

        Schema::create('cloud_backups', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('installation_id')->constrained('cloud_installations')->cascadeOnDelete();
            $table->string('backup_filename', 255);
            $table->unsignedBigInteger('file_size_bytes');
            $table->string('checksum_sha256', 64);
            $table->boolean('is_encrypted')->default(true);
            $table->timestamp('backed_up_at');
            $table->timestamps();
        });

        Schema::create('cloud_sync_outbox', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('installation_id')->constrained('cloud_installations')->cascadeOnDelete();
            $table->string('mutation_id', 64)->unique();
            $table->string('entity_type', 64);
            $table->unsignedBigInteger('entity_id');
            $table->string('action', 32);
            $table->json('payload');
            $table->string('status', 32)->default('pending'); // pending, applied, conflict
            $table->json('conflict_details')->nullable();
            $table->timestamp('occurred_at');
            $table->timestamps();

            $table->index(['installation_id', 'status']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('cloud_sync_outbox');
        Schema::dropIfExists('cloud_backups');
        Schema::dropIfExists('cloud_installations');
    }
};
