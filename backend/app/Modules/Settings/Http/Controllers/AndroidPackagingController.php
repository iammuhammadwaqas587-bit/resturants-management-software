<?php

namespace App\Modules\Settings\Http\Controllers;

use App\Services\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

class AndroidPackagingController
{
    private array $flavors = [
        'pos' => [
            'key' => 'pos',
            'name' => 'Smart Restaurant POS Terminal',
            'package_id' => 'com.smartrestaurant.pos',
            'default_route' => '/pos',
            'orientation' => 'sensorLandscape',
            'target_devices' => 'Counter POS tablets, cash register touchscreens',
            'features' => ['Camera (Barcodes/QR)', 'Bluetooth (Receipt Printers)', 'LAN WakeLock', 'Cleartext LAN Permitted'],
        ],
        'kds' => [
            'key' => 'kds',
            'name' => 'Smart Restaurant Kitchen Display (KDS)',
            'package_id' => 'com.smartrestaurant.kds',
            'default_route' => '/kds',
            'orientation' => 'landscape',
            'target_devices' => 'Wall-mounted kitchen monitors, prep station tablets',
            'features' => ['Always-On Screen (WakeLock)', 'Full Screen Immersive', 'LAN WebSockets', 'Cleartext LAN Permitted'],
        ],
        'waiter' => [
            'key' => 'waiter',
            'name' => 'Smart Restaurant Waiter Handheld',
            'package_id' => 'com.smartrestaurant.waiter',
            'default_route' => '/waiter',
            'orientation' => 'portrait',
            'target_devices' => 'Server handheld devices, staff smartphones',
            'features' => ['Camera (Table QR Scan)', 'Vibration (Call Bells)', 'Fast Offline Cache', 'Cleartext LAN Permitted'],
        ],
        'customer' => [
            'key' => 'customer',
            'name' => 'Smart Restaurant Table Kiosk & QR Menu',
            'package_id' => 'com.smartrestaurant.customer',
            'default_route' => '/',
            'orientation' => 'sensorLandscape',
            'target_devices' => 'On-table guest tablets, self-ordering kiosks',
            'features' => ['Pinned Screen / Kiosk Mode', 'IndexedDB Menu Cache', 'Offline Outbox Replay', 'Cleartext LAN Permitted'],
        ],
    ];

    public function flavors(Request $request): JsonResponse
    {
        return ApiResponse::ok([
            'flavors' => array_values($this->flavors),
            'build_guide' => [
                'step1' => 'Run npm run build to produce the React Vite production web distribution in dist/',
                'step2' => 'Run ./android/scripts/build-apks.sh [flavor] to compile APK binaries',
                'step3' => 'Or open the android/ project directory in Android Studio and select Build > Generate Signed Bundle / APK',
            ],
        ]);
    }

    public function downloadArtifact(Request $request, string $flavor, string $artifact): Response|JsonResponse
    {
        if (!isset($this->flavors[$flavor])) {
            return ApiResponse::error('NOT_FOUND', 'Android flavor not found.', 404);
        }

        $allowedArtifacts = ['capacitor_config', 'manifest', 'network_security', 'gradle_app', 'build_script'];
        if (!in_array($artifact, $allowedArtifacts, true)) {
            return ApiResponse::error('NOT_FOUND', 'Android artifact type not found.', 404);
        }

        $f = $this->flavors[$flavor];

        $content = '';
        $filename = '';

        switch ($artifact) {
            case 'capacitor_config':
                $filename = "capacitor.config.{$flavor}.json";
                $content = json_encode([
                    'appId' => $f['package_id'],
                    'appName' => $f['name'],
                    'webDir' => 'dist',
                    'server' => [
                        'url' => "https://restaurant.local{$f['default_route']}",
                        'cleartext' => true,
                        'allowNavigation' => ['restaurant.local', '*.restaurant.local', '192.168.*.*', '10.*.*.*'],
                    ],
                    'android' => [
                        'allowMixedContent' => true,
                        'captureInput' => true,
                        'backgroundColor' => '#0f172a',
                    ],
                ], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
                break;

            case 'network_security':
                $filename = 'network_security_config.xml';
                $content = <<<'XML'
<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="true">
        <trust-anchors>
            <certificates src="system" />
            <certificates src="user" />
        </trust-anchors>
    </base-config>
    <domain-config cleartextTrafficPermitted="true">
        <domain includeSubdomains="true">restaurant.local</domain>
        <domain includeSubdomains="true">localhost</domain>
        <domain includeSubdomains="true">10.0.0.0</domain>
        <domain includeSubdomains="true">192.168.0.0</domain>
    </domain-config>
</network-security-config>
XML;
                break;

            case 'manifest':
                $filename = "AndroidManifest.{$flavor}.xml";
                $content = <<<XML
<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="{$f['package_id']}">

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.ACCESS_WIFI_STATE" />
    <uses-permission android:name="android.permission.WAKE_LOCK" />

    <application
        android:allowBackup="true"
        android:label="{$f['name']}"
        android:usesCleartextTraffic="true"
        android:networkSecurityConfig="@xml/network_security_config">
        <activity
            android:name=".MainActivity"
            android:screenOrientation="{$f['orientation']}"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
XML;
                break;

            case 'build_script':
                $filename = "build-{$flavor}.sh";
                $content = <<<BASH
#!/usr/bin/env bash
set -e
echo "Building {$f['name']} ({$f['package_id']})..."
npm run build
cp "android/flavors/{$flavor}/capacitor.config.json" "capacitor.config.json"
npx cap sync android
echo "Done. Open android/ in Android Studio or run ./gradlew assemble{$flavor}Release"
BASH;
                break;

            case 'gradle_app':
                $filename = 'app-build.gradle';
                $content = '// Refer to android/templates/app-build.gradle for full flavor configuration';
                break;
        }

        return response($content, 200, [
            'Content-Type' => 'text/plain; charset=UTF-8',
            'Content-Disposition' => 'attachment; filename="' . $filename . '"',
        ]);
    }
}
