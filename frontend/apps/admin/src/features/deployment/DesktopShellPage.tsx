import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiRequest, getApiAccessToken, resolveApiUrl } from '@frontend/packages/api-client/index';
import { useAuth } from '@frontend/packages/authentication/index';
import { Button, Card, CardContent, CardHeader, CardTitle } from '@frontend/packages/ui/index';
import { Download, Monitor, Server, ShieldCheck, Terminal } from 'lucide-react';

interface DesktopOverviewResponse {
  app_version: string;
  electron_supported: boolean;
  windows_service_command: string;
  nsis_config_preview: string;
}

export function DesktopShellPage() {
  const { restaurant } = useAuth();
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const { data: desktopInfo, isLoading } = useQuery({
    queryKey: ['desktop-shell-info'],
    queryFn: () => apiRequest<DesktopOverviewResponse>('/api/v1/desktop/shell-info'),
  });

  const downloadScript = async (artifact: 'service_script' | 'nsis_script' | 'electron_config', filename: string) => {
    setFeedback(null);
    try {
      const token = getApiAccessToken();
      const res = await fetch(resolveApiUrl(`/api/v1/desktop/artifacts/${artifact}`), {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`Export failed with HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Failed to download artifact.' });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Electron Desktop Shell &amp; Windows Installer</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Package Smart Restaurant OS into a standalone Windows desktop EXE with background service management.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            onClick={() => void downloadScript('nsis_script', 'SmartRestaurantSetup.nsi')}
          >
            <Download className="h-4 w-4" />
            Download NSIS Installer Script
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

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-5">
            <p className="text-xs text-slate-500">Desktop Runtime</p>
            <p className="text-xl font-bold mt-1">Electron v34</p>
            <p className="text-[11px] text-slate-500 mt-1">Bundled Node.js host</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <p className="text-xs text-slate-500">Windows Service</p>
            <p className="text-xl font-bold mt-1">Auto-Start</p>
            <p className="text-[11px] text-slate-500 mt-1">NSSM / Windows Service</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <p className="text-xs text-slate-500">Installer Type</p>
            <p className="text-xl font-bold mt-1">NSIS EXE</p>
            <p className="text-[11px] text-slate-500 mt-1">SmartRestaurantSetup.exe</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <p className="text-xs text-slate-500">Local Port</p>
            <p className="text-xl font-bold tabular-nums mt-1">3000</p>
            <p className="text-[11px] text-slate-500 mt-1">Loopback REST &amp; WSS</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Windows Service PowerShell Commands</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            <p className="text-slate-600 dark:text-slate-300">
              Run the following PowerShell script as Administrator on the restaurant host computer to install Smart Restaurant OS as an automatic Windows Service:
            </p>
            <pre className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 p-4 font-mono overflow-x-auto leading-relaxed">
              {desktopInfo?.windows_service_command ?? 'powershell -ExecutionPolicy Bypass -File .\windows-service-manager.ps1 -Action Install'}
            </pre>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => void downloadScript('service_script', 'windows-service-manager.ps1')}
              >
                <Terminal className="h-3.5 w-3.5" />
                Download PowerShell Service Script
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void downloadScript('electron_config', 'electron-builder.json')}
              >
                <Monitor className="h-3.5 w-3.5" />
                Download Electron Builder Config
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Build Instructions</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs text-slate-600 dark:text-slate-300">
            <p>1. Run <code className="font-mono bg-slate-100 dark:bg-slate-800 px-1 py-0.5 rounded">npm run build</code> to bundle the Vite PWA frontend.</p>
            <p>2. Run <code className="font-mono bg-slate-100 dark:bg-slate-800 px-1 py-0.5 rounded">npx electron-builder --win --x64</code> to compile the standalone Windows NSIS installer.</p>
            <p>3. Distribute <code className="font-mono bg-slate-100 dark:bg-slate-800 px-1 py-0.5 rounded">SmartRestaurantSetup.exe</code> to the restaurant host computer.</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>NSIS Installer Configuration Preview</CardTitle>
        </CardHeader>
        <CardContent>
          <pre className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 p-4 text-xs font-mono overflow-x-auto leading-relaxed">
            {desktopInfo?.nsis_config_preview ?? 'Loading NSIS script...'}
          </pre>
        </CardContent>
      </Card>
    </div>
  );
}
