import React, { useState } from 'react';
import {
  getLocalServerBaseUrl,
  setLocalServerBaseUrl,
  testLocalServerConnection,
} from '@frontend/packages/api-client/index';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label } from '@frontend/packages/ui/index';
import { CheckCircle2, Server, Wifi } from 'lucide-react';

interface LocalServerConfigCardProps {
  title?: string;
  description?: string;
  onConnected?: () => void;
}

export function LocalServerConfigCard({
  title = 'Connect to Restaurant Local Server',
  description = 'Enter the LAN address of your restaurant Windows PC (shown on the Admin LAN & Offline PWA page, e.g. http://192.168.1.50:3000).',
  onConnected,
}: LocalServerConfigCardProps) {
  const [urlInput, setUrlInput] = useState(() => getLocalServerBaseUrl() || 'http://192.168.1.50:3000');
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null);

  const handleTestAndSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setTesting(true);
    setStatus(null);
    const result = await testLocalServerConnection(urlInput);
    setTesting(false);
    setStatus({ ok: result.ok, message: result.message });
    if (result.ok) {
      setLocalServerBaseUrl(result.normalizedUrl);
      onConnected?.();
    }
  };

  const handleSaveWithoutTest = () => {
    setLocalServerBaseUrl(urlInput);
    onConnected?.();
  };

  const handleResetSameOrigin = () => {
    setUrlInput('');
    setLocalServerBaseUrl('');
    setStatus(null);
    onConnected?.();
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <Server className="h-4 w-4 text-teal-600 dark:text-teal-400" />
          <CardTitle className="text-base">{title}</CardTitle>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs text-slate-600 dark:text-slate-400">{description}</p>

        {status && (
          <div
            role="status"
            className={`rounded-lg border px-3 py-2 text-xs flex items-center gap-2 ${
              status.ok
                ? 'border-teal-200 dark:border-teal-900 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300'
                : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
            }`}
          >
            {status.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <Wifi className="h-4 w-4 shrink-0" />}
            <span>{status.message}</span>
          </div>
        )}

        <form onSubmit={handleTestAndSave} className="space-y-3">
          <div>
            <Label htmlFor="local-server-url">Local Server URL</Label>
            <Input
              id="local-server-url"
              type="url"
              placeholder="http://192.168.1.50:3000"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" size="sm" disabled={testing || !urlInput.trim()}>
              {testing ? 'Testing Connection...' : 'Test & Connect'}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={handleSaveWithoutTest} disabled={!urlInput.trim()}>
              Save URL
            </Button>
            {getLocalServerBaseUrl() && (
              <Button type="button" variant="ghost" size="sm" onClick={handleResetSameOrigin}>
                Use Current Host
              </Button>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
