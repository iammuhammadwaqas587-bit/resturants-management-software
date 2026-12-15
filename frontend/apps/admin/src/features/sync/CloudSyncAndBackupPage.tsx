import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@frontend/packages/api-client/index';
import { useAuth } from '@frontend/packages/authentication/index';
import type { CloudSyncStatusResponse } from '@frontend/packages/types/index';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label } from '@frontend/packages/ui/index';
import { formatTimestamp } from '@frontend/packages/utilities/index';
import { AlertCircle, CheckCircle2, Cloud, HardDrive, RefreshCw, ShieldCheck, Upload } from 'lucide-react';

export function CloudSyncAndBackupPage() {
  const { restaurant } = useAuth();
  const queryClient = useQueryClient();
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [apiToken, setApiToken] = useState('');

  const { data: cloudStatus, isLoading } = useQuery({
    queryKey: ['cloud-sync-status'],
    queryFn: () => apiRequest<CloudSyncStatusResponse>('/api/v1/cloud/sync/status'),
    refetchInterval: 15000,
  });

  const registerCloud = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/cloud/sync/register', {
        method: 'POST',
        body: JSON.stringify({ cloud_api_token: apiToken.trim() || undefined }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['cloud-sync-status'] });
      setFeedback({ type: 'success', message: 'This local installation is successfully registered with the cloud.' });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to register with cloud.' });
    },
  });

  const createBackup = useMutation({
    mutationFn: () => apiRequest('/api/v1/cloud/backups', { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['cloud-sync-status'] });
      setFeedback({ type: 'success', message: 'Encrypted cloud backup created and stored securely.' });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to create backup.' });
    },
  });

  const resolveConflict = useMutation({
    mutationFn: ({ uuid, resolution }: { uuid: string; resolution: 'client_wins' | 'server_wins' }) =>
      apiRequest(`/api/v1/cloud/sync/conflicts/${uuid}/resolve`, {
        method: 'PATCH',
        body: JSON.stringify({ resolution }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['cloud-sync-status'] });
      setFeedback({ type: 'success', message: 'Sync conflict resolved successfully.' });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to resolve conflict.' });
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Cloud Sync, Encrypted Backup &amp; Conflicts</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Manage offsite encrypted backups, asynchronous cloud synchronization, and transactional conflict resolution.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            disabled={!cloudStatus?.cloud_registered || createBackup.isPending}
            onClick={() => {
              setFeedback(null);
              createBackup.mutate();
            }}
          >
            <Upload className="h-4 w-4" />
            {createBackup.isPending ? 'Backing Up...' : 'Create Encrypted Backup Now'}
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

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-5">
            <p className="text-xs text-slate-500">Cloud Status</p>
            <p className="text-xl font-bold mt-1">
              {cloudStatus?.cloud_registered ? 'Registered & Active' : 'Offline / Unlinked'}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              Last Synced: {cloudStatus?.last_synced_at ? formatTimestamp(cloudStatus.last_synced_at, restaurant?.timezone) : 'Never'}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <p className="text-xs text-slate-500">Encrypted Backups</p>
            <p className="text-xl font-bold tabular-nums mt-1">{cloudStatus?.backups.length ?? 0}</p>
            <p className="text-[11px] text-slate-500 mt-1">Stored in secure cloud storage</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <p className="text-xs text-slate-500">Pending Conflicts</p>
            <p className="text-xl font-bold tabular-nums mt-1 text-amber-600 dark:text-amber-400">
              {cloudStatus?.conflicts.length ?? 0}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">Requires manual or policy review</p>
          </CardContent>
        </Card>
      </div>

      {!cloudStatus?.cloud_registered && (
        <Card>
          <CardHeader>
            <CardTitle>Register Installation with Cloud</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setFeedback(null);
                registerCloud.mutate();
              }}
              className="space-y-4 max-w-lg"
            >
              <div>
                <Label htmlFor="cloud-token">Cloud API Token (Optional in Preview)</Label>
                <Input
                  id="cloud-token"
                  type="password"
                  value={apiToken}
                  onChange={(e) => setApiToken(e.target.value)}
                  placeholder="sros_cloud_live_..."
                />
              </div>
              <Button type="submit" variant="primary" disabled={registerCloud.isPending}>
                {registerCloud.isPending ? 'Registering...' : 'Register Cloud Identity'}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      {cloudStatus?.conflicts && cloudStatus.conflicts.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-amber-700 dark:text-amber-400 flex items-center gap-2">
              <AlertCircle className="h-5 w-5" />
              <span>Synchronization Conflicts</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-xs text-left border-t border-slate-200 dark:border-slate-800">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Entity</th>
                  <th className="py-2.5 px-4 font-medium">Action</th>
                  <th className="py-2.5 px-4 font-medium">Conflict Reason</th>
                  <th className="py-2.5 px-4 font-medium text-right">Resolution Options</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {cloudStatus.conflicts.map((c) => (
                  <tr key={c.uuid}>
                    <td className="py-2.5 px-4 font-medium">
                      {c.entity_type} #{c.entity_id}
                    </td>
                    <td className="py-2.5 px-4 uppercase font-mono">{c.action}</td>
                    <td className="py-2.5 px-4 text-slate-500">
                      {c.conflict_details?.reason ?? 'Concurrent modification detected'}
                    </td>
                    <td className="py-2.5 px-4 text-right space-x-2 whitespace-nowrap">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={resolveConflict.isPending}
                        onClick={() => resolveConflict.mutate({ uuid: c.uuid, resolution: 'client_wins' })}
                      >
                        Keep Local (Client Wins)
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={resolveConflict.isPending}
                        onClick={() => resolveConflict.mutate({ uuid: c.uuid, resolution: 'server_wins' })}
                      >
                        Accept Cloud (Server Wins)
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Offsite Encrypted Backups</CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-xs text-left border-t border-slate-200 dark:border-slate-800">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2.5 px-4 font-medium">Backup Filename</th>
                <th className="py-2.5 px-4 font-medium">Size</th>
                <th className="py-2.5 px-4 font-medium">SHA-256 Checksum</th>
                <th className="py-2.5 px-4 font-medium">Backed Up At</th>
                <th className="py-2.5 px-4 font-medium text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(cloudStatus?.backups ?? []).length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 px-4 text-center text-slate-500">
                    No cloud backups created yet. Click &#34;Create Encrypted Backup Now&#34; above to create your first secure snapshot.
                  </td>
                </tr>
              ) : (
                cloudStatus!.backups.map((b) => (
                  <tr key={b.uuid}>
                    <td className="py-2.5 px-4 font-mono font-medium">{b.backup_filename}</td>
                    <td className="py-2.5 px-4 tabular-nums">{(b.file_size_bytes / 1024).toFixed(1)} KB</td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 truncate max-w-xs">
                      {b.checksum_sha256}
                    </td>
                    <td className="py-2.5 px-4 tabular-nums text-slate-500">
                      {formatTimestamp(b.backed_up_at, restaurant?.timezone)}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <span className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 font-medium">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Encrypted
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
