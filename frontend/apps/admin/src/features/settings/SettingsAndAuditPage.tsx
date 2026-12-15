import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@frontend/packages/api-client/index';
import { useAuth } from '@frontend/packages/authentication/index';
import type { AuditLogEntry, SystemHealth } from '@frontend/packages/types/index';
import { formatTimestamp } from '@frontend/packages/utilities/index';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Select } from '@frontend/packages/ui/index';

export function SettingsAndAuditPage() {
  const { restaurant, installation, refreshSession } = useAuth();
  const queryClient = useQueryClient();

  const [name, setName] = useState(restaurant?.name ?? '');
  const [phone, setPhone] = useState(restaurant?.phone ?? '');
  const [taxRate, setTaxRate] = useState(String(restaurant?.default_tax_rate ?? 0));
  const [serviceRate, setServiceRate] = useState(String(restaurant?.service_charge_rate ?? 0));
  const [receiptHeader, setReceiptHeader] = useState(restaurant?.settings.receipt_header ?? '');
  const [receiptFooter, setReceiptFooter] = useState(restaurant?.settings.receipt_footer ?? '');
  const [backupFreq, setBackupFreq] = useState<'hourly' | 'daily' | 'weekly'>(
    restaurant?.settings.backup_frequency ?? 'daily'
  );
  const [cloudSyncEnabled, setCloudSyncEnabled] = useState(Boolean(restaurant?.settings.cloud_sync_enabled));
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const { data: health } = useQuery({
    queryKey: ['system-health'],
    queryFn: () => apiRequest<SystemHealth>('/api/v1/system/health'),
  });

  const { data: auditLogs = [] } = useQuery({
    queryKey: ['audit-logs'],
    queryFn: () => apiRequest<AuditLogEntry[]>('/api/v1/audit-logs'),
  });

  const updateMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/restaurant', {
        method: 'PUT',
        body: JSON.stringify({
          name,
          phone,
          default_tax_rate: Number(taxRate),
          service_charge_rate: Number(serviceRate),
          settings: {
            receipt_header: receiptHeader,
            receipt_footer: receiptFooter,
            backup_frequency: backupFreq,
            cloud_sync_enabled: cloudSyncEnabled,
          },
        }),
      }),
    onSuccess: async () => {
      await refreshSession();
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      setSavedNotice('Settings saved to local installation store.');
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Settings, Installation & Audit Logs</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Update local tax/receipt configuration and inspect security audit history.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Restaurant & Receipt Configuration</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setSavedNotice(null);
                updateMutation.mutate();
              }}
              className="space-y-4"
            >
              {savedNotice && (
                <div className="rounded-lg border border-teal-200 dark:border-teal-900 bg-teal-50 dark:bg-teal-950/40 px-3 py-2 text-xs text-teal-800 dark:text-teal-300">
                  {savedNotice}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="cfg-name">Restaurant Name</Label>
                  <Input id="cfg-name" value={name} onChange={(e) => setName(e.target.value)} />
                </div>
                <div>
                  <Label htmlFor="cfg-phone">Phone</Label>
                  <Input id="cfg-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
                </div>
                <div>
                  <Label htmlFor="cfg-tax">Default Tax Rate (%)</Label>
                  <Input
                    id="cfg-tax"
                    type="number"
                    step="0.01"
                    className="tabular-nums"
                    value={taxRate}
                    onChange={(e) => setTaxRate(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="cfg-svc">Service Charge (%)</Label>
                  <Input
                    id="cfg-svc"
                    type="number"
                    step="0.01"
                    className="tabular-nums"
                    value={serviceRate}
                    onChange={(e) => setServiceRate(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="cfg-hdr">Receipt Header</Label>
                  <Input id="cfg-hdr" value={receiptHeader} onChange={(e) => setReceiptHeader(e.target.value)} />
                </div>
                <div>
                  <Label htmlFor="cfg-ftr">Receipt Footer</Label>
                  <Input id="cfg-ftr" value={receiptFooter} onChange={(e) => setReceiptFooter(e.target.value)} />
                </div>
                <div>
                  <Label htmlFor="cfg-bkp">Backup Schedule</Label>
                  <Select
                    id="cfg-bkp"
                    value={backupFreq}
                    onChange={(e) => setBackupFreq(e.target.value as 'hourly' | 'daily' | 'weekly')}
                  >
                    <option value="hourly">Hourly</option>
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                  </Select>
                </div>
                <div className="flex items-end pb-2">
                  <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cloudSyncEnabled}
                      onChange={(e) => setCloudSyncEnabled(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300"
                    />
                    <span>Enable Asynchronous Cloud Sync</span>
                  </label>
                </div>
              </div>

              <div className="flex justify-end">
                <Button type="submit" variant="primary" disabled={updateMutation.isPending}>
                  {updateMutation.isPending ? 'Saving...' : 'Save Configuration'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Installation Identity</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div>
              <p className="text-slate-500">Installation UUID</p>
              <p className="font-mono mt-0.5 break-all">{installation?.installation_uuid}</p>
            </div>
            <div>
              <p className="text-slate-500">Server Mode</p>
              <p className="mt-0.5 font-medium">{health?.local_mode ? 'Local-Authoritative Host' : 'Remote'}</p>
            </div>
            <div>
              <p className="text-slate-500">Database Connection</p>
              <p className="mt-0.5 font-medium">{health?.database_connected ? 'Connected' : 'Unavailable'}</p>
            </div>
            <div>
              <p className="text-slate-500">Cloud Registration</p>
              <p className="mt-0.5">{installation?.cloud_registered ? 'Registered' : 'Offline / Unlinked'}</p>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Security Audit Log</CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-xs text-left border-t border-slate-200 dark:border-slate-800">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2.5 px-4 font-medium">Timestamp</th>
                <th className="py-2.5 px-4 font-medium">Action</th>
                <th className="py-2.5 px-4 font-medium">Actor</th>
                <th className="py-2.5 px-4 font-medium">Entity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {auditLogs.map((log) => (
                <tr key={log.uuid}>
                  <td className="py-2.5 px-4 tabular-nums text-slate-500">
                    {formatTimestamp(log.created_at, restaurant?.timezone)}
                  </td>
                  <td className="py-2.5 px-4 font-mono">{log.action}</td>
                  <td className="py-2.5 px-4">{log.actor_name ?? log.actor_email ?? 'System'}</td>
                  <td className="py-2.5 px-4 text-slate-500">
                    {log.auditable_type ? `${log.auditable_type} #${log.auditable_id ?? ''}` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
