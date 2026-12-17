import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest, getApiAccessToken, resolveApiUrl } from '@frontend/packages/api-client/index';
import { useAuth } from '@frontend/packages/authentication/index';
import {
  clearCachedSnapshots,
  clearSyncedOfflineMutations,
  getOrCreateDeviceUuid,
  getServiceWorkerStatus,
  listCachedSnapshotKeys,
  removeOfflineMutation,
  retryOfflineMutation,
  useLocalConnectionState,
  useOfflineOutbox,
  type OfflineSnapshotMeta,
  type ServiceWorkerRuntimeStatus,
} from '@frontend/packages/offline/index';
import type { DeploymentNetworkOverview, RegisteredLanDevice } from '@frontend/packages/types/index';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  PWAInstallButton,
  Select,
} from '@frontend/packages/ui/index';
import { formatTimestamp } from '@frontend/packages/utilities/index';
import {
  Download,
  HardDrive,
  Laptop,
  Network,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';

type DeploymentTab = 'offline-pwa' | 'dns-tls' | 'devices';

export function LocalDeploymentPage() {
  const { restaurant } = useAuth();
  const queryClient = useQueryClient();
  const branches = restaurant?.branches ?? [];
  const [selectedBranchId, setSelectedBranchId] = useState<number>(branches[0]?.id ?? 1);
  const [tab, setTab] = useState<DeploymentTab>('offline-pwa');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const { browserOnline, localServerReachable, lastCheckedAt } = useLocalConnectionState();
  const { mutations, queuedCount, failedCount, syncing, syncNow, refresh: refreshOutbox } = useOfflineOutbox(false);

  const [swStatus, setSwStatus] = useState<ServiceWorkerRuntimeStatus>({
    supported: true,
    registered: false,
    scope: null,
    state: 'checking',
  });
  const [snapshots, setSnapshots] = useState<OfflineSnapshotMeta[]>([]);

  const loadOfflineDiagnostics = async () => {
    const [sw, keys] = await Promise.all([getServiceWorkerStatus(), listCachedSnapshotKeys()]);
    setSwStatus(sw);
    setSnapshots(keys);
  };

  useEffect(() => {
    void loadOfflineDiagnostics();
  }, [mutations.length]);

  const { data: overview, isLoading } = useQuery({
    queryKey: ['deployment-network', selectedBranchId],
    queryFn: () => apiRequest<DeploymentNetworkOverview>(`/api/v1/deployment/network?branch_id=${selectedBranchId}`),
  });

  const [domain, setDomain] = useState('main.restaurant.local');
  const [serverIp, setServerIp] = useState('192.168.10.50');
  const [httpsPort, setHttpsPort] = useState('443');
  const [wsPort, setWsPort] = useState('8080');
  const [upstreamDns, setUpstreamDns] = useState('1.1.1.1, 8.8.8.8');
  const [mdnsEnabled, setMdnsEnabled] = useState(true);
  const [splitDnsEnabled, setSplitDnsEnabled] = useState(true);
  const [tlsEnabled, setTlsEnabled] = useState(true);
  const [templatePreview, setTemplatePreview] = useState<'nginx' | 'corefile' | 'hosts'>('nginx');

  useEffect(() => {
    if (overview?.config) {
      setDomain(overview.config.local_domain);
      setServerIp(overview.config.local_server_ip);
      setHttpsPort(String(overview.config.https_port));
      setWsPort(String(overview.config.ws_port));
      setUpstreamDns(overview.config.upstream_dns);
      setMdnsEnabled(overview.config.mdns_enabled);
      setSplitDnsEnabled(overview.config.split_dns_enabled);
      setTlsEnabled(overview.config.tls_enabled);
    }
  }, [overview?.config]);

  const [deviceUuid] = useState<string>(() => getOrCreateDeviceUuid());
  const [deviceName, setDeviceName] = useState('Front Counter Terminal');
  const [deviceRole, setDeviceRole] = useState<'pos' | 'kds' | 'waiter' | 'admin' | 'customer_kiosk'>('admin');
  const [devicePlatform, setDevicePlatform] = useState<'pwa' | 'desktop' | 'android' | 'browser'>('pwa');

  const saveNetwork = useMutation({
    mutationFn: (rotateCa: boolean) =>
      apiRequest<DeploymentNetworkOverview>('/api/v1/deployment/network', {
        method: 'PUT',
        body: JSON.stringify({
          branch_id: selectedBranchId,
          local_domain: domain.trim(),
          local_server_ip: serverIp.trim(),
          https_port: Number(httpsPort),
          ws_port: Number(wsPort),
          mdns_enabled: mdnsEnabled,
          split_dns_enabled: splitDnsEnabled,
          tls_enabled: tlsEnabled,
          upstream_dns: upstreamDns.trim(),
          rotate_ca: rotateCa,
        }),
      }),
    onSuccess: (updated, rotateCa) => {
      queryClient.setQueryData(['deployment-network', selectedBranchId], updated);
      setFeedback({
        type: 'success',
        message: rotateCa
          ? 'Local LAN configuration saved and Root CA SHA-256 fingerprint rotated.'
          : 'Split-horizon DNS and LAN TLS settings saved.',
      });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to save network configuration.' });
    },
  });

  const registerDevice = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/deployment/devices/register', {
        method: 'POST',
        body: JSON.stringify({
          branch_id: selectedBranchId,
          device_uuid: deviceUuid,
          device_name: deviceName.trim(),
          device_role: deviceRole,
          platform: devicePlatform,
        }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['deployment-network', selectedBranchId] });
      setFeedback({ type: 'success', message: 'This terminal is registered in the local LAN registry.' });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to register device.' });
    },
  });

  const revokeDevice = useMutation({
    mutationFn: (uuid: string) =>
      apiRequest(`/api/v1/deployment/devices/${uuid}/revoke`, { method: 'PATCH' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['deployment-network', selectedBranchId] });
      setFeedback({ type: 'success', message: 'Device access revoked.' });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to revoke device.' });
    },
  });

  const downloadArtifact = async (artifact: 'nginx' | 'corefile' | 'hosts' | 'tls_command', filename: string) => {
    setFeedback(null);
    try {
      const token = getApiAccessToken();
      const res = await fetch(
        resolveApiUrl(`/api/v1/deployment/artifacts/${artifact}?branch_id=${selectedBranchId}`),
        {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        }
      );
      if (!res.ok) {
        throw new Error(`Export failed with HTTP ${res.status}`);
      }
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
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Failed to download template.' });
    }
  };

  const tabs: Array<{ id: DeploymentTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'offline-pwa', label: 'PWA & IndexedDB Offline', icon: HardDrive },
    { id: 'dns-tls', label: 'Split-Horizon DNS & LAN TLS', icon: Network },
    { id: 'devices', label: 'LAN Terminals & Devices', icon: Laptop },
  ];

  const previewText =
    templatePreview === 'nginx'
      ? overview?.templates.nginx_conf ?? ''
      : templatePreview === 'corefile'
        ? overview?.templates.corefile ?? ''
        : overview?.templates.hosts_entries ?? '';

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Local Server, LAN TLS &amp; Offline Hardening</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Manage IndexedDB offline queues, PWA service worker installation, split-horizon DNS, and LAN device trust.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <PWAInstallButton />
          {branches.length > 1 && (
            <div className="w-56">
              <Select
                aria-label="Branch"
                value={selectedBranchId}
                onChange={(e) => setSelectedBranchId(Number(e.target.value))}
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </Select>
            </div>
          )}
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
          <button
            type="button"
            className="underline cursor-pointer whitespace-nowrap shrink-0"
            onClick={() => setFeedback(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {tabs.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                active
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {tab === 'offline-pwa' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card>
              <CardContent className="p-5">
                <p className="text-xs text-slate-500">Local Host Reachability</p>
                <p className="text-xl font-bold mt-1">
                  {localServerReachable ? 'LAN Connected' : 'Unreachable'}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  Browser Network: {browserOnline ? 'Online' : 'Offline'}
                  {lastCheckedAt ? ` · ${formatTimestamp(lastCheckedAt, restaurant?.timezone)}` : ''}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-5">
                <p className="text-xs text-slate-500">PWA Service Worker</p>
                <p className="text-xl font-bold mt-1 capitalize">
                  {swStatus.registered ? swStatus.state : 'Standby'}
                </p>
                <p className="text-[11px] text-slate-500 mt-1 truncate">
                  {swStatus.scope ?? 'App-shell & menu precache'}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-5">
                <p className="text-xs text-slate-500">IndexedDB Offline Outbox</p>
                <p className="text-xl font-bold tabular-nums mt-1">{queuedCount} queued</p>
                <p className="text-[11px] text-slate-500 mt-1 tabular-nums">{failedCount} failed</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-5">
                <p className="text-xs text-slate-500">Cached Menu &amp; Order Snapshots</p>
                <p className="text-xl font-bold tabular-nums mt-1">{snapshots.length}</p>
                <p className="text-[11px] text-slate-500 mt-1">Stored locally in IndexedDB</p>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <CardTitle>Offline Mutation Outbox (Auto-Replays with Idempotency Keys)</CardTitle>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={syncing || queuedCount === 0}
                  onClick={() => void syncNow()}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                  {syncing ? 'Syncing...' : 'Replay Queued Now'}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void clearSyncedOfflineMutations().then(refreshOutbox)}
                >
                  Clear Synced
                </Button>
              </div>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-xs text-left border-t border-slate-200 dark:border-slate-800">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Created</th>
                    <th className="py-2.5 px-4 font-medium">Operation</th>
                    <th className="py-2.5 px-4 font-medium">Endpoint</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium">Retries</th>
                    <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {mutations.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 px-4 text-center text-slate-500">
                        No offline mutations recorded on this terminal. Orders or table requests placed during brief LAN drops appear here automatically.
                      </td>
                    </tr>
                  ) : (
                    mutations.map((m) => (
                      <tr key={m.id}>
                        <td className="py-2.5 px-4 tabular-nums text-slate-500">
                          {formatTimestamp(m.created_at, restaurant?.timezone)}
                        </td>
                        <td className="py-2.5 px-4 font-medium">
                          {m.label}
                          {m.last_error && (
                            <p className="text-[11px] text-red-600 dark:text-red-400 mt-0.5">{m.last_error}</p>
                          )}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[11px]">{m.method} {m.endpoint}</td>
                        <td className="py-2.5 px-4 font-medium uppercase">{m.status}</td>
                        <td className="py-2.5 px-4 tabular-nums">{m.retry_count}</td>
                        <td className="py-2.5 px-4 text-right space-x-2 whitespace-nowrap">
                          {m.status === 'failed' && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void retryOfflineMutation(m.id).then(refreshOutbox)}
                            >
                              <RotateCcw className="h-3 w-3" />
                              Retry
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void removeOfflineMutation(m.id).then(refreshOutbox)}
                          >
                            <Trash2 className="h-3 w-3" />
                            Discard
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <CardTitle>IndexedDB Cached Snapshots</CardTitle>
              <Button
                variant="outline"
                size="sm"
                disabled={snapshots.length === 0}
                onClick={() => void clearCachedSnapshots().then(loadOfflineDiagnostics)}
              >
                Purge Snapshot Cache
              </Button>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-xs text-left border-t border-slate-200 dark:border-slate-800">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Cache Key</th>
                    <th className="py-2.5 px-4 font-medium">Last Refreshed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {snapshots.length === 0 ? (
                    <tr>
                      <td colSpan={2} className="py-6 px-4 text-center text-slate-500">
                        No offline snapshots stored yet.
                      </td>
                    </tr>
                  ) : (
                    snapshots.map((snap) => (
                      <tr key={snap.key}>
                        <td className="py-2.5 px-4 font-mono">{snap.key}</td>
                        <td className="py-2.5 px-4 tabular-nums text-slate-500">
                          {formatTimestamp(snap.updatedAt, restaurant?.timezone)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === 'dns-tls' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Split-Horizon DNS &amp; LAN HTTPS Settings</CardTitle>
            </CardHeader>
            <CardContent>
              {isLoading ? (
                <p className="text-xs text-slate-500">Loading local network settings...</p>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setFeedback(null);
                    saveNetwork.mutate(false);
                  }}
                  className="space-y-4"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <Label htmlFor="lan-domain">Branch Local Domain</Label>
                      <Input
                        id="lan-domain"
                        value={domain}
                        onChange={(e) => setDomain(e.target.value)}
                        placeholder="main.restaurant.local"
                      />
                    </div>
                    <div>
                      <Label htmlFor="lan-ip">Local Host Server Static IP</Label>
                      <Input
                        id="lan-ip"
                        className="font-mono tabular-nums"
                        value={serverIp}
                        onChange={(e) => setServerIp(e.target.value)}
                        placeholder="192.168.10.50"
                      />
                    </div>
                    <div>
                      <Label htmlFor="lan-https">LAN HTTPS Port</Label>
                      <Input
                        id="lan-https"
                        type="number"
                        className="tabular-nums"
                        value={httpsPort}
                        onChange={(e) => setHttpsPort(e.target.value)}
                      />
                    </div>
                    <div>
                      <Label htmlFor="lan-ws">Local WebSocket Port</Label>
                      <Input
                        id="lan-ws"
                        type="number"
                        className="tabular-nums"
                        value={wsPort}
                        onChange={(e) => setWsPort(e.target.value)}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <Label htmlFor="lan-dns">Upstream Internet DNS Forwarders</Label>
                      <Input
                        id="lan-dns"
                        className="font-mono"
                        value={upstreamDns}
                        onChange={(e) => setUpstreamDns(e.target.value)}
                        placeholder="1.1.1.1, 8.8.8.8"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-6 pt-1 text-xs">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={splitDnsEnabled}
                        onChange={(e) => setSplitDnsEnabled(e.target.checked)}
                      />
                      <span>Split-Horizon CoreDNS</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={mdnsEnabled}
                        onChange={(e) => setMdnsEnabled(e.target.checked)}
                      />
                      <span>Advertise `.local` via mDNS</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={tlsEnabled}
                        onChange={(e) => setTlsEnabled(e.target.checked)}
                      />
                      <span>Enforce Local LAN HTTPS</span>
                    </label>
                  </div>

                  <div className="flex flex-wrap justify-end gap-2 pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={saveNetwork.isPending}
                      onClick={() => saveNetwork.mutate(true)}
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Rotate Local CA Fingerprint
                    </Button>
                    <Button type="submit" variant="primary" disabled={saveNetwork.isPending}>
                      {saveNetwork.isPending ? 'Saving...' : 'Save LAN Configuration'}
                    </Button>
                  </div>
                </form>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Local Root CA &amp; Downloads</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              <div>
                <p className="text-slate-500">Certificate Authority</p>
                <p className="font-medium mt-0.5">{overview?.config.ca_common_name ?? 'Smart Restaurant OS Local Root CA'}</p>
              </div>
              <div>
                <p className="text-slate-500">Root CA SHA-256 Fingerprint</p>
                <p className="font-mono text-[11px] break-all mt-0.5 text-slate-700 dark:text-slate-300">
                  {overview?.config.ca_fingerprint_sha256 ?? '—'}
                </p>
              </div>
              {overview?.config.server_cert_expires_at && (
                <div>
                  <p className="text-slate-500">LAN Server Certificate Validity</p>
                  <p className="tabular-nums mt-0.5">
                    Expires {formatTimestamp(overview.config.server_cert_expires_at, restaurant?.timezone)}
                  </p>
                </div>
              )}
              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full justify-start"
                  onClick={() => void downloadArtifact('nginx', 'smart-restaurant-lan.conf')}
                >
                  <Download className="h-3.5 w-3.5" />
                  Download Nginx LAN Proxy Conf
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full justify-start"
                  onClick={() => void downloadArtifact('corefile', 'Corefile')}
                >
                  <Download className="h-3.5 w-3.5" />
                  Download CoreDNS Corefile
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full justify-start"
                  onClick={() => void downloadArtifact('hosts', 'smartrestaurant.hosts')}
                >
                  <Download className="h-3.5 w-3.5" />
                  Download Split-DNS Hosts Map
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full justify-start"
                  onClick={() => void downloadArtifact('tls_command', 'lan-ca-provision.sh')}
                >
                  <Download className="h-3.5 w-3.5" />
                  Download LAN CA Provision Script
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card className="lg:col-span-3">
            <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <CardTitle>Generated Server Configuration Preview</CardTitle>
              <div className="flex gap-2">
                {(['nginx', 'corefile', 'hosts'] as const).map((k) => (
                  <Button
                    key={k}
                    size="sm"
                    variant={templatePreview === k ? 'primary' : 'outline'}
                    onClick={() => setTemplatePreview(k)}
                  >
                    {k === 'nginx' ? 'Nginx HTTPS' : k === 'corefile' ? 'CoreDNS' : 'Hosts Map'}
                  </Button>
                ))}
              </div>
            </CardHeader>
            <CardContent>
              <pre className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 p-4 text-xs font-mono overflow-x-auto leading-relaxed">
                {previewText}
              </pre>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === 'devices' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Register Current Terminal</CardTitle>
            </CardHeader>
            <CardContent>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setFeedback(null);
                  registerDevice.mutate();
                }}
                className="space-y-4"
              >
                <div>
                  <Label>Local Browser Device ID</Label>
                  <p className="font-mono text-xs text-slate-500 break-all">{deviceUuid}</p>
                </div>
                <div>
                  <Label htmlFor="dev-name">Terminal Display Name</Label>
                  <Input
                    id="dev-name"
                    value={deviceName}
                    onChange={(e) => setDeviceName(e.target.value)}
                    placeholder="Bar POS iPad 1"
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="dev-role">Station Role</Label>
                  <Select
                    id="dev-role"
                    value={deviceRole}
                    onChange={(e) => setDeviceRole(e.target.value as typeof deviceRole)}
                  >
                    <option value="admin">Back-Office Admin</option>
                    <option value="pos">POS Terminal</option>
                    <option value="kds">Kitchen Display (KDS)</option>
                    <option value="waiter">Waiter Handheld</option>
                    <option value="customer_kiosk">Customer Kiosk</option>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="dev-platform">Runtime Platform</Label>
                  <Select
                    id="dev-platform"
                    value={devicePlatform}
                    onChange={(e) => setDevicePlatform(e.target.value as typeof devicePlatform)}
                  >
                    <option value="pwa">Installed PWA</option>
                    <option value="browser">LAN Browser</option>
                    <option value="desktop">Windows Desktop App</option>
                    <option value="android">Android APK</option>
                  </Select>
                </div>
                <Button type="submit" variant="secondary" className="w-full" disabled={registerDevice.isPending}>
                  {registerDevice.isPending ? 'Registering...' : 'Register This Device'}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Registered LAN Terminals &amp; Tablets</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-xs text-left border-t border-slate-200 dark:border-slate-800">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Terminal</th>
                    <th className="py-2.5 px-4 font-medium">Role / Platform</th>
                    <th className="py-2.5 px-4 font-medium">LAN IP</th>
                    <th className="py-2.5 px-4 font-medium">Last Seen</th>
                    <th className="py-2.5 px-4 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(overview?.devices ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 px-4 text-center text-slate-500">
                        No LAN terminals registered yet. Register this device to track active POS, KDS, and Waiter stations.
                      </td>
                    </tr>
                  ) : (
                    overview!.devices.map((d: RegisteredLanDevice) => (
                      <tr key={d.uuid}>
                        <td className="py-2.5 px-4">
                          <p className="font-medium">{d.device_name}</p>
                          <p className="font-mono text-[11px] text-slate-500">{d.device_uuid}</p>
                        </td>
                        <td className="py-2.5 px-4 uppercase">
                          {d.device_role} · {d.platform}
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums">{d.lan_ip ?? '—'}</td>
                        <td className="py-2.5 px-4 tabular-nums text-slate-500">
                          {d.revoked_at
                            ? 'Revoked'
                            : d.last_seen_at
                              ? formatTimestamp(d.last_seen_at, restaurant?.timezone)
                              : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          {d.is_active ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={revokeDevice.isPending}
                              onClick={() => revokeDevice.mutate(d.uuid)}
                            >
                              Revoke
                            </Button>
                          ) : (
                            <span className="text-red-600 dark:text-red-400 font-medium">Revoked</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
