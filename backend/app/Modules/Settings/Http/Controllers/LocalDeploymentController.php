<?php

namespace App\Modules\Settings\Http\Controllers;

use App\Modules\Restaurants\Models\Branch;
use App\Modules\Settings\Models\LocalNetworkConfig;
use App\Modules\Settings\Models\RegisteredLanDevice;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Str;

class LocalDeploymentController
{
    public function network(Request $request): JsonResponse
    {
        $actor = $request->user();
        $branchId = $this->resolveBranchId($request, $actor->restaurant_id, $actor->default_branch_id);
        $config = $this->getOrCreateConfig($actor->restaurant_id, $branchId);

        $devices = RegisteredLanDevice::where('restaurant_id', $actor->restaurant_id)
            ->orderByDesc('last_seen_at')
            ->get();

        return ApiResponse::ok([
            'config' => $config,
            'devices' => $devices,
            'templates' => $this->renderTemplates($config),
        ]);
    }

    public function updateNetwork(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'branch_id' => ['nullable', 'integer'],
            'local_domain' => [
                'required',
                'string',
                'max:120',
                'regex:/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i',
            ],
            'local_server_ip' => ['required', 'ip'],
            'https_port' => ['required', 'integer', 'min:1', 'max:65535'],
            'ws_port' => ['required', 'integer', 'min:1', 'max:65535'],
            'mdns_enabled' => ['required', 'boolean'],
            'split_dns_enabled' => ['required', 'boolean'],
            'tls_enabled' => ['required', 'boolean'],
            'upstream_dns' => ['nullable', 'string', 'max:120'],
            'rotate_ca' => ['nullable', 'boolean'],
        ]);

        $actor = $request->user();
        $branchId = $this->resolveBranchId($request, $actor->restaurant_id, $actor->default_branch_id);
        $config = $this->getOrCreateConfig($actor->restaurant_id, $branchId);
        $old = $config->toArray();

        $upstreamList = $this->sanitizeDnsList($validated['upstream_dns'] ?? '1.1.1.1, 8.8.8.8');
        if ($upstreamList === '') {
            return ApiResponse::error('VALIDATION_ERROR', 'Upstream DNS must contain valid IP addresses.', 422);
        }

        $config->fill([
            'local_domain' => strtolower(trim($validated['local_domain'])),
            'local_server_ip' => trim($validated['local_server_ip']),
            'https_port' => (int) $validated['https_port'],
            'ws_port' => (int) $validated['ws_port'],
            'mdns_enabled' => (bool) $validated['mdns_enabled'],
            'split_dns_enabled' => (bool) $validated['split_dns_enabled'],
            'tls_enabled' => (bool) $validated['tls_enabled'],
            'upstream_dns' => $upstreamList,
        ]);

        if (!empty($validated['rotate_ca'])) {
            $config->ca_fingerprint_sha256 = $this->generateFingerprint();
            $config->server_cert_expires_at = now()->addDays(825);
        }

        $config->save();

        AuditLogger::record(
            'deployment.network_updated',
            $actor->id,
            $branchId,
            LocalNetworkConfig::class,
            $config->id,
            $old,
            $config->fresh()->toArray(),
            $request
        );

        return ApiResponse::ok([
            'config' => $config->fresh(),
            'devices' => RegisteredLanDevice::where('restaurant_id', $actor->restaurant_id)
                ->orderByDesc('last_seen_at')
                ->get(),
            'templates' => $this->renderTemplates($config),
        ]);
    }

    public function registerDevice(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'branch_id' => ['nullable', 'integer'],
            'device_uuid' => ['required', 'string', 'min:8', 'max:64', 'regex:/^[a-zA-Z0-9-]+$/'],
            'device_name' => ['required', 'string', 'max:120'],
            'device_role' => ['required', 'in:pos,kds,waiter,admin,customer_kiosk'],
            'platform' => ['required', 'in:pwa,desktop,android,browser'],
        ]);

        $actor = $request->user();
        $branchId = $this->resolveBranchId($request, $actor->restaurant_id, $actor->default_branch_id);

        $existing = RegisteredLanDevice::where('restaurant_id', $actor->restaurant_id)
            ->where('device_uuid', $validated['device_uuid'])
            ->first();

        if ($existing && $existing->revoked_at !== null) {
            return ApiResponse::error(
                'DEVICE_REVOKED',
                'This terminal device was revoked by an administrator.',
                403
            );
        }

        if ($existing) {
            $existing->update([
                'branch_id' => $branchId,
                'device_name' => trim($validated['device_name']),
                'device_role' => $validated['device_role'],
                'platform' => $validated['platform'],
                'lan_ip' => $request->ip(),
                'user_agent' => Str::limit((string) $request->userAgent(), 250, ''),
                'is_active' => true,
                'last_seen_at' => now(),
                'registered_by_user_id' => $actor->id,
            ]);
            return ApiResponse::ok($existing->fresh());
        }

        $device = RegisteredLanDevice::create([
            'uuid' => (string) Str::uuid(),
            'restaurant_id' => $actor->restaurant_id,
            'branch_id' => $branchId,
            'device_uuid' => $validated['device_uuid'],
            'device_name' => trim($validated['device_name']),
            'device_role' => $validated['device_role'],
            'platform' => $validated['platform'],
            'lan_ip' => $request->ip(),
            'user_agent' => Str::limit((string) $request->userAgent(), 250, ''),
            'is_active' => true,
            'last_seen_at' => now(),
            'registered_by_user_id' => $actor->id,
        ]);

        AuditLogger::record(
            'deployment.device_registered',
            $actor->id,
            $branchId,
            RegisteredLanDevice::class,
            $device->id,
            null,
            $device->toArray(),
            $request
        );

        return ApiResponse::ok($device, [], 201);
    }

    public function revokeDevice(Request $request, string $uuid): JsonResponse
    {
        $actor = $request->user();
        $device = RegisteredLanDevice::where('restaurant_id', $actor->restaurant_id)
            ->where('uuid', $uuid)
            ->firstOrFail();

        $device->update([
            'is_active' => false,
            'revoked_at' => now(),
        ]);

        AuditLogger::record(
            'deployment.device_revoked',
            $actor->id,
            $device->branch_id,
            RegisteredLanDevice::class,
            $device->id,
            null,
            $device->fresh()->toArray(),
            $request
        );

        return ApiResponse::ok($device->fresh());
    }

    public function downloadArtifact(Request $request, string $artifact): Response|JsonResponse
    {
        $allowed = ['nginx', 'corefile', 'hosts', 'tls_command'];
        if (!in_array($artifact, $allowed, true)) {
            return ApiResponse::error('NOT_FOUND', 'Artifact template not found.', 404);
        }

        $actor = $request->user();
        $branchId = $this->resolveBranchId($request, $actor->restaurant_id, $actor->default_branch_id);
        $config = $this->getOrCreateConfig($actor->restaurant_id, $branchId);
        $templates = $this->renderTemplates($config);

        $map = [
            'nginx' => ['filename' => 'smart-restaurant-lan.conf', 'body' => $templates['nginx_conf']],
            'corefile' => ['filename' => 'Corefile', 'body' => $templates['corefile']],
            'hosts' => ['filename' => 'smartrestaurant.hosts', 'body' => $templates['hosts_entries']],
            'tls_command' => ['filename' => 'lan-ca-provision.sh', 'body' => $templates['tls_script']],
        ];

        $selected = $map[$artifact];

        return response($selected['body'], 200, [
            'Content-Type' => 'text/plain; charset=UTF-8',
            'Content-Disposition' => 'attachment; filename="' . $selected['filename'] . '"',
        ]);
    }

    private function resolveBranchId(Request $request, int $restaurantId, ?int $defaultBranchId): int
    {
        $requested = $request->input('branch_id') ?? $request->query('branch_id') ?? $defaultBranchId;
        if ($requested) {
            $branch = Branch::where('restaurant_id', $restaurantId)->where('id', (int) $requested)->first();
            if ($branch) {
                return $branch->id;
            }
        }
        return Branch::where('restaurant_id', $restaurantId)->orderByDesc('is_primary')->value('id') ?? 1;
    }

    private function getOrCreateConfig(int $restaurantId, int $branchId): LocalNetworkConfig
    {
        $existing = LocalNetworkConfig::where('restaurant_id', $restaurantId)
            ->where('branch_id', $branchId)
            ->first();
        if ($existing) {
            return $existing;
        }

        $branch = Branch::find($branchId);
        $slug = Str::slug($branch?->code ?: 'main');

        return LocalNetworkConfig::create([
            'uuid' => (string) Str::uuid(),
            'restaurant_id' => $restaurantId,
            'branch_id' => $branchId,
            'local_domain' => "{$slug}.restaurant.local",
            'local_server_ip' => '192.168.10.50',
            'https_port' => 443,
            'ws_port' => 8080,
            'mdns_enabled' => true,
            'split_dns_enabled' => true,
            'tls_enabled' => true,
            'ca_common_name' => 'Smart Restaurant OS Local Root CA',
            'ca_fingerprint_sha256' => $this->generateFingerprint(),
            'server_cert_expires_at' => now()->addDays(825),
            'upstream_dns' => '1.1.1.1, 8.8.8.8',
        ]);
    }

    private function generateFingerprint(): string
    {
        return strtoupper(implode(':', str_split(hash('sha256', (string) Str::uuid() . microtime(true)), 2)));
    }

    private function sanitizeDnsList(string $raw): string
    {
        $parts = preg_split('/[\s,]+/', trim($raw)) ?: [];
        $valid = [];
        foreach ($parts as $part) {
            if (filter_var($part, FILTER_VALIDATE_IP)) {
                $valid[] = $part;
            }
        }
        return implode(', ', array_unique($valid));
    }

    private function renderTemplates(LocalNetworkConfig $config): array
    {
        $domain = $config->local_domain;
        $ip = $config->local_server_ip;
        $httpsPort = $config->https_port;
        $wsPort = $config->ws_port;
        $forwarders = str_replace(',', '', $config->upstream_dns);

        $nginx = <<<CONF
server {
    listen 80;
    server_name {$domain} *.restaurant.local;
    return 301 https://\$host:{$httpsPort}\$request_uri;
}

server {
    listen {$httpsPort} ssl http2;
    server_name {$domain} *.restaurant.local;
    root /opt/smart-restaurant-os/frontend/dist;
    server_tokens off;

    ssl_certificate     /opt/smart-restaurant-os/tls/server-fullchain.crt;
    ssl_certificate_key /opt/smart-restaurant-os/tls/private/server.key;
    ssl_protocols       TLSv1.2 TLSv1.3;

    location /api/ { try_files \$uri /index.php?\$query_string; }
    location /ws/ {
        proxy_pass http://127.0.0.1:{$wsPort};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "Upgrade";
    }
    location / { try_files \$uri \$uri/ /index.html; }
}
CONF;

        $corefile = <<<CORE
restaurant.local:53 {
    hosts /opt/smart-restaurant-os/dns/smartrestaurant.hosts {
        fallthrough
    }
    reload 10s
}

.:53 {
    forward . {$forwarders} {
        expire 10s
        health_check 5s
    }
    cache 60
}
CORE;

        $hosts = <<<HOSTS
{$ip} {$domain}
{$ip} restaurant.local
{$ip} pos.restaurant.local
{$ip} kds.restaurant.local
{$ip} waiter.restaurant.local
{$ip} qr.restaurant.local
HOSTS;

        $tlsScript = "#!/usr/bin/env bash\n./infrastructure/local-server/tls/generate-lan-ca.sh \"{$ip}\" \"{$domain}\"\n";

        return [
            'nginx_conf' => $nginx,
            'corefile' => $corefile,
            'hosts_entries' => $hosts,
            'tls_script' => $tlsScript,
        ];
    }
}
