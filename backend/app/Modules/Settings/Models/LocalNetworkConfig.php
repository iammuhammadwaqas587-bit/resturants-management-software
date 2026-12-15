<?php

namespace App\Modules\Settings\Models;

use Illuminate\Database\Eloquent\Model;

class LocalNetworkConfig extends Model
{
    protected $fillable = [
        'uuid',
        'restaurant_id',
        'branch_id',
        'local_domain',
        'local_server_ip',
        'https_port',
        'ws_port',
        'mdns_enabled',
        'split_dns_enabled',
        'tls_enabled',
        'ca_common_name',
        'ca_fingerprint_sha256',
        'server_cert_expires_at',
        'upstream_dns',
    ];

    protected $casts = [
        'https_port' => 'integer',
        'ws_port' => 'integer',
        'mdns_enabled' => 'boolean',
        'split_dns_enabled' => 'boolean',
        'tls_enabled' => 'boolean',
        'server_cert_expires_at' => 'datetime',
    ];
}
