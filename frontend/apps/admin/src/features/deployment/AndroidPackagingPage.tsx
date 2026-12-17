import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiRequest, getApiAccessToken, resolveApiUrl } from '@frontend/packages/api-client/index';
import { useAuth } from '@frontend/packages/authentication/index';
import type { AndroidFlavor, AndroidPackagingResponse } from '@frontend/packages/types/index';
import { Button, Card, CardContent, CardHeader, CardTitle } from '@frontend/packages/ui/index';
import {
  CheckCircle2,
  Copy,
  CreditCard,
  Download,
  Flame,
  Layers,
  Lock,
  QrCode,
  ShieldCheck,
  Smartphone,
  Terminal,
  UserCheck,
  Wifi,
} from 'lucide-react';

export function AndroidPackagingPage() {
  const { restaurant } = useAuth();
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

  const { data: packagingData, isLoading } = useQuery({
    queryKey: ['android-packaging-flavors'],
    queryFn: () => apiRequest<AndroidPackagingResponse>('/api/v1/android/flavors'),
  });

  const downloadArtifact = async (
    flavor: string,
    artifact: 'capacitor_config' | 'network_security' | 'manifest' | 'build_script',
    filename: string
  ) => {
    setFeedback(null);
    try {
      const token = getApiAccessToken();
      const res = await fetch(resolveApiUrl(`/api/v1/android/artifacts/${flavor}/${artifact}`), {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`Artifact download failed with HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setFeedback({ type: 'success', message: `Downloaded ${filename} successfully.` });
    } catch (err) {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Failed to download artifact.' });
    }
  };

  const copyToClipboard = async (text: string, index: number) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedIndex(index);
      setTimeout(() => setCopiedIndex(null), 2000);
    } catch {
      // ignore
    }
  };

  const getFlavorIcon = (key: AndroidFlavor['key']) => {
    switch (key) {
      case 'pos':
        return CreditCard;
      case 'kds':
        return Flame;
      case 'waiter':
        return Smartphone;
      case 'customer':
        return QrCode;
      default:
        return Smartphone;
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Capacitor Android Packaging</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Export and compile dedicated native Android APKs for POS terminals, Kitchen displays, Waiter handhelds, and Customer kiosks.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            onClick={() => void downloadArtifact('pos', 'build_script', 'build-apks.sh')}
          >
            <Download className="h-4 w-4" />
            Download Build Automation Script (.sh)
          </Button>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-xs flex items-center justify-between gap-4 ${
            feedback.type === 'success'
              ? 'border-teal-200 dark:border-teal-900 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300'
              : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
          }`}
        >
          <span>{feedback.message}</span>
          <button type="button" className="underline cursor-pointer" onClick={() => setFeedback(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* Target Summary Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-5">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>POS Terminal</span>
              <CreditCard className="h-4 w-4 text-indigo-500" />
            </div>
            <p className="text-xl font-bold mt-1">pos-release.apk</p>
            <p className="text-[11px] text-slate-500 mt-1">Landscape · WakeLock · EscPOS</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Kitchen Display</span>
              <Flame className="h-4 w-4 text-amber-500" />
            </div>
            <p className="text-xl font-bold mt-1">kds-release.apk</p>
            <p className="text-[11px] text-slate-500 mt-1">Landscape · Immersive · Audio Bell</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Waiter Handheld</span>
              <Smartphone className="h-4 w-4 text-blue-500" />
            </div>
            <p className="text-xl font-bold mt-1">waiter-release.apk</p>
            <p className="text-[11px] text-slate-500 mt-1">Portrait · QR Camera · Vibrate</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Customer Kiosk</span>
              <QrCode className="h-4 w-4 text-teal-500" />
            </div>
            <p className="text-xl font-bold mt-1">customer-release.apk</p>
            <p className="text-[11px] text-slate-500 mt-1">Kiosk Pinning · Self-Order</p>
          </CardContent>
        </Card>
      </div>

      {/* 4 Android Flavors Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {packagingData?.flavors.map((flavor) => {
          const Icon = getFlavorIcon(flavor.key);
          return (
            <Card key={flavor.key} className="flex flex-col justify-between">
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100">
                      <Icon className="h-5 w-5" />
                    </div>
                    <div>
                      <CardTitle className="text-base">{flavor.name}</CardTitle>
                      <p className="text-xs font-mono text-slate-500 mt-0.5">{flavor.package_id}</p>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-slate-600 dark:text-slate-300">
                    {flavor.orientation}
                  </span>
                </div>
              </CardHeader>
              <CardContent className="space-y-4 flex-1 flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    <span className="font-medium text-slate-900 dark:text-slate-100">Default Route: </span>
                    <code className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-xs">
                      {flavor.default_route}
                    </code>
                  </div>

                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    <span className="font-medium text-slate-900 dark:text-slate-100">Target Devices: </span>
                    <span>{flavor.target_devices}</span>
                  </div>

                  <div>
                    <span className="text-xs font-medium text-slate-900 dark:text-slate-100 block mb-1.5">
                      Native Capabilities:
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {flavor.features.map((feature) => (
                        <span
                          key={feature}
                          className="text-[11px] px-2 py-0.5 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/30 text-slate-600 dark:text-slate-400"
                        >
                          {feature}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300 block mb-2">
                    Download Android Artifacts:
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-xs justify-start"
                      onClick={() =>
                        void downloadArtifact(flavor.key, 'capacitor_config', `capacitor.config.${flavor.key}.json`)
                      }
                    >
                      <Download className="h-3.5 w-3.5 mr-1.5 text-slate-400" />
                      capacitor.config.json
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-xs justify-start"
                      onClick={() =>
                        void downloadArtifact(flavor.key, 'manifest', `AndroidManifest.${flavor.key}.xml`)
                      }
                    >
                      <Download className="h-3.5 w-3.5 mr-1.5 text-slate-400" />
                      AndroidManifest.xml
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-xs justify-start"
                      onClick={() =>
                        void downloadArtifact(
                          flavor.key,
                          'network_security',
                          `network_security_config.${flavor.key}.xml`
                        )
                      }
                    >
                      <Download className="h-3.5 w-3.5 mr-1.5 text-slate-400" />
                      network_security.xml
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-xs justify-start"
                      onClick={() =>
                        void downloadArtifact(flavor.key, 'build_script', 'build-apks.sh')
                      }
                    >
                      <Terminal className="h-3.5 w-3.5 mr-1.5 text-slate-400" />
                      build-apks.sh
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Network Security Configuration & Local Root CA Trust */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-teal-600 dark:text-teal-400" />
            <CardTitle>LAN Network Security &amp; Local Root CA Trust</CardTitle>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-slate-600 dark:text-slate-400">
          <p>
            Android 9 (API 28) and newer blocks cleartext HTTP traffic and rejects custom SSL certificates by default.
            Smart Restaurant OS includes an authoritative <code className="text-xs font-mono bg-slate-100 dark:bg-slate-800 px-1 py-0.5 rounded">network_security_config.xml</code> tailored for local restaurant networks:
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
              <p className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-teal-600" />
                User-Installed CA Trust
              </p>
              <p className="mt-1">
                Trusts local root certificates installed by operators from the LAN &amp; TLS settings page, enabling zero-warning HTTPS across all tablets.
              </p>
            </div>
            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
              <p className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-teal-600" />
                Subnet Cleartext Allowed
              </p>
              <p className="mt-1">
                Permits cleartext HTTP to <code className="font-mono">restaurant.local</code>, <code className="font-mono">192.168.0.0/16</code>, and <code className="font-mono">10.0.0.0/8</code> during initial setup or offline fallbacks.
              </p>
            </div>
            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
              <p className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-teal-600" />
                WebSockets &amp; Reverb
              </p>
              <p className="mt-1">
                WSS / WS socket connections on port 8080 and 443 are exempted from external domain restrictions for real-time kitchen bumping and floor alerts.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Build & Compilation Guide */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Terminal className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            <CardTitle>Multi-Flavor APK Build &amp; Deployment Guide</CardTitle>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Execute these commands from your local repository root to compile release APKs using Gradle and Android SDK:
          </p>

          <div className="space-y-3">
            {[
              {
                step: 'Step 1: Build Web App Distribution',
                cmd: packagingData?.build_guide?.step1 ?? 'npm run build:all',
                desc: 'Compiles production bundles for all apps into dist/ ready for Capacitor bundling.',
              },
              {
                step: 'Step 2: Run Multi-Flavor APK Automation',
                cmd: packagingData?.build_guide?.step2 ?? 'bash android/scripts/build-apks.sh (or android\\scripts\\build-apks.bat on Windows)',
                desc: 'Copies assets, syncs Capacitor configurations, and runs gradle assembleRelease for pos, kds, waiter, and customer.',
              },
              {
                step: 'Step 3: Deploy to Device via ADB or SD Card',
                cmd: packagingData?.build_guide?.step3 ?? 'adb install -r android/app/build/outputs/apk/pos/release/app-pos-release.apk',
                desc: 'Installs the flavor-specific APK directly to connected Android hardware.',
              },
            ].map((item, idx) => (
              <div
                key={item.step}
                className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 space-y-1.5"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">{item.step}</span>
                  <button
                    type="button"
                    onClick={() => void copyToClipboard(item.cmd, idx)}
                    className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 flex items-center gap-1 cursor-pointer"
                  >
                    {copiedIndex === idx ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5 text-teal-600" />
                        <span className="text-teal-600 font-medium">Copied!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
                <div className="p-2 rounded bg-slate-900 text-slate-100 font-mono text-xs overflow-x-auto">
                  {item.cmd}
                </div>
                <p className="text-xs text-slate-500">{item.desc}</p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
