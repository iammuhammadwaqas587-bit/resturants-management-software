import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@frontend/packages/api-client/index';
import { useAuth } from '@frontend/packages/authentication/index';
import type { CloudSyncStatusResponse } from '@frontend/packages/types/index';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label } from '@frontend/packages/ui/index';
import { formatTimestamp } from '@frontend/packages/utilities/index';
import { AlertCircle, CheckCircle2, Cloud, HardDrive, RefreshCw, ShieldCheck, Upload, Wifi, WifiOff } from 'lucide-react';

export function CloudSyncAndBackupPage() {
  const { restaurant } = useAuth();
  const queryClient = useQueryClient();
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [cloudUrl, setCloudUrl] = useState('https://cloud.smartrestaurant.os');
  const [registrationToken, setRegistrationToken] = useState('');

  const { data: cloudStatus, isLoading } = useQuery({
    queryKey: ['cloud-sync-status'],
    queryFn: () => apiRequest<CloudSyncStatusResponse>('/api/v1/cloud/sync/status'),
    refetchInterval: 10000,
  });

  const pairCloud = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/cloud/sync/pair', {
        method: 'POST',
        body: JSON.stringify({
          cloud_url: cloudUrl.trim(),
          registration_token: registrationToken.trim(),
        }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['cloud-sync-status'] });
      setFeedback({ type: 'success', message: 'Branch installation successfully paired with central cloud control plane.' });
      setRegistrationToken('');
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Cloud pairing failed.' });
    },
  });

  const triggerSync = useMutation({
    mutationFn: () => apiRequest('/api/v1/cloud/sync/trigger', { method: 'POST' }),
    onSuccess: (res: any) => {
      void queryClient.invalidateQueries({ queryKey: ['cloud-sync-status'] });
      const pushed = res?.data?.events_pushed ?? 0;
      const pulled = res?.data?.commands_pulled ?? 0;
      setFeedback({ type: 'success', message: `Sync completed: pushed ${pushed} events, pulled ${pulled} commands.` });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Manual sync failed.' });
    },
  });

  const unpairCloud = useMutation({
    mutationFn: () => apiRequest('/api/v1/cloud/sync/unpair', { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['cloud-sync-status'] });
      setFeedback({ type: 'success', message: 'Branch successfully disconnected from cloud.' });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to unpair.' });
    },
  });

  const createBackup = useMutation({
    mutationFn: () => apiRequest('/api/v1/cloud/backups', { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['cloud-sync-status'] });
      setFeedback({ type: 'success', message: 'Encrypted local backup created successfully.' });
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

  const isPaired = cloudStatus?.pairing_status === 'paired';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Cloud Sync &amp; Control Plane</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Manage offline-first branch pairing, real-time synchronization outbox, encrypted backups, and transactional conflicts.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isPaired && (
            <Button
              variant="secondary"
              disabled={triggerSync.isPending}
              onClick={() => {
                setFeedback(null);
                triggerSync.mutate();
              }}
            >
              <RefreshCw className={`h-4 w-4 ${triggerSync.isPending ? 'animate-spin' : ''}`} />
              {triggerSync.isPending ? 'Syncing...' : 'Sync Now'}
            </Button>
          )}
          <Button
            variant="outline"
            disabled={createBackup.isPending}
            onClick={() => {
              setFeedback(null);
              createBackup.mutate();
            }}
          >
            <Upload className="h-4 w-4" />
            {createBackup.isPending ? 'Backing Up...' : 'Create Encrypted Backup'}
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

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-5">
            <p className="text-xs text-slate-500">Pairing Status</p>
            <div className="flex items-center gap-2 mt-1">
              {isPaired ? (
                <>
                  <Wifi className="h-5 w-5 text-teal-600" />
                  <span className="text-lg font-bold text-teal-700 dark:text-teal-400">Paired &amp; Active</span>
                </>
              ) : (
                <>
                  <WifiOff className="h-5 w-5 text-slate-400" />
                  <span className="text-lg font-bold text-slate-600 dark:text-slate-300">Standalone (Unpaired)</span>
                </>
              )}
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              Installation UUID: <span className="font-mono">{cloudStatus?.installation_uuid ?? '...'}</span>
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <p className="text-xs text-slate-500">Pending Outbox Events</p>
            <p className="text-2xl font-bold tabular-nums mt-1 text-indigo-600 dark:text-indigo-400">
              {cloudStatus?.outbox_pending_count ?? 0}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">Queued for sync transmission</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <p className="text-xs text-slate-500">Last Successful Sync</p>
            <p className="text-sm font-semibold mt-1">
              {cloudStatus?.last_synced_at ? formatTimestamp(cloudStatus.last_synced_at, restaurant?.timezone) : 'Never'}
            </p>
            {cloudStatus?.last_sync_error && (
              <p className="text-[11px] text-red-600 dark:text-red-400 truncate mt-1" title={cloudStatus.last_sync_error}>
                Error: {cloudStatus.last_sync_error}
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <p className="text-xs text-slate-500">Encrypted Backups</p>
            <p className="text-2xl font-bold tabular-nums mt-1">{cloudStatus?.backups?.length ?? 0}</p>
            <p className="text-[11px] text-slate-500 mt-1">Local &amp; Cloud snapshots</p>
          </CardContent>
        </Card>
      </div>

      {!isPaired ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Cloud className="h-5 w-5 text-indigo-600" />
              <span>Connect Branch to Central Cloud Control Plane</span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setFeedback(null);
                pairCloud.mutate();
              }}
              className="space-y-4 max-w-xl"
            >
              <div>
                <Label htmlFor="cloud-url">Central Cloud Control Plane URL</Label>
                <Input
                  id="cloud-url"
                  type="text"
                  value={cloudUrl}
                  onChange={(e) => setCloudUrl(e.target.value)}
                  placeholder="https://cloud.restaurant.com"
                  required
                />
                <p className="text-[11px] text-slate-500 mt-1">The web address of your central Smart Restaurant OS cloud server.</p>
              </div>
              <div>
                <Label htmlFor="reg-token">Branch Registration Token</Label>
                <Input
                  id="reg-token"
                  type="password"
                  value={registrationToken}
                  onChange={(e) => setRegistrationToken(e.target.value)}
                  placeholder="sros_reg_..."
                  required
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Generated from your Central Cloud Owner Dashboard under Branches &gt; Add Branch.
                </p>
              </div>
              <Button type="submit" variant="primary" disabled={pairCloud.isPending}>
                {pairCloud.isPending ? 'Pairing Branch...' : 'Pair & Connect Branch'}
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-teal-700 dark:text-teal-400">
                <CheckCircle2 className="h-5 w-5" />
                <span>Connected to Cloud Control Plane</span>
              </span>
              <Button
                size="sm"
                variant="outline"
                className="text-red-600 border-red-200 hover:bg-red-50 dark:hover:bg-red-950/40"
                disabled={unpairCloud.isPending}
                onClick={() => {
                  if (window.confirm('Are you sure you want to disconnect this branch from the cloud? Local operations will continue uninterrupted.')) {
                    setFeedback(null);
                    unpairCloud.mutate();
                  }
                }}
              >
                {unpairCloud.isPending ? 'Disconnecting...' : 'Disconnect Branch'}
              </Button>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs text-slate-600 dark:text-slate-300">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-slate-50 dark:bg-slate-950 p-4 rounded-lg">
              <div>
                <p className="text-slate-500 font-medium">Cloud Server URL</p>
                <p className="font-mono text-slate-900 dark:text-slate-100 mt-0.5 truncate">{cloudStatus?.cloud_url}</p>
              </div>
              <div>
                <p className="text-slate-500 font-medium">Company UUID</p>
                <p className="font-mono text-slate-900 dark:text-slate-100 mt-0.5 truncate">{cloudStatus?.cloud_company_uuid ?? 'N/A'}</p>
              </div>
              <div>
                <p className="text-slate-500 font-medium">Branch UUID</p>
                <p className="font-mono text-slate-900 dark:text-slate-100 mt-0.5 truncate">{cloudStatus?.cloud_branch_uuid ?? 'N/A'}</p>
              </div>
            </div>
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
          <CardTitle>Encrypted Local &amp; Cloud Backups</CardTitle>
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
                    No backups created yet. Click &#34;Create Encrypted Backup&#34; above to create your first secure snapshot.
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
