import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiRequest } from '@frontend/packages/api-client/index';
import { useAuth, useCan } from '@frontend/packages/authentication/index';
import type { SystemHealth } from '@frontend/packages/types/index';
import { Card, CardContent, CardHeader, CardTitle } from '@frontend/packages/ui/index';
import { ArrowRight } from 'lucide-react';

export function OverviewPage() {
  const { restaurant, installation, user } = useAuth();
  const canPos = useCan('payments.view');
  const canKitchen = useCan('kitchen.view');
  const canOrders = useCan('orders.view');
  const canMenu = useCan('menu.manage');
  const canInventory = useCan('inventory.view');
  const canTables = useCan('tables.manage');
  const canStaff = useCan('staff.manage');
  const canFinance = useCan('finance.manage');
  const canHrOrPayroll = canStaff || canFinance;
  const canCrm = useCan('crm.manage');
  const canReports = useCan('reports.view');
  const canSettings = useCan('settings.manage');

  const { data: health } = useQuery({
    queryKey: ['system-health'],
    queryFn: () => apiRequest<SystemHealth>('/api/v1/system/health'),
    refetchInterval: 30000,
  });

  const stats = [
    { label: 'Active Branches', value: health?.branch_count ?? restaurant?.branches.length ?? 1 },
    { label: 'Registered Staff', value: health?.staff_count ?? 1 },
    { label: 'Tables Initialized', value: health?.table_count ?? 0 },
    { label: 'Kitchen Stations', value: health?.station_count ?? 0 },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{restaurant?.name}</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {restaurant?.address_line_1}, {restaurant?.city} · {restaurant?.currency_code} · {restaurant?.timezone}
          </p>
        </div>
        <div className="text-xs font-mono text-slate-500 tabular-nums">
          UUID: {installation?.installation_uuid}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {stats.map((item) => (
          <Card key={item.label}>
            <CardContent className="p-5">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{item.label}</p>
              <p className="text-2xl font-bold tabular-nums mt-1">{item.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Phase 1 Operational Foundation</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <p className="font-medium">Local-Authoritative Storage</p>
                <p className="text-xs text-slate-500 mt-1">
                  {health?.database_connected ? 'Connected to local installation store' : 'Checking local database'} · Zero cloud dependency
                </p>
              </div>
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <p className="font-medium">Signed-In Operator</p>
                <p className="text-xs text-slate-500 mt-1">
                  {user?.name} · {user?.roles.map((r) => r.name).join(', ')}
                </p>
              </div>
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <p className="font-medium">Tax & Service Configuration</p>
                <p className="text-xs text-slate-500 tabular-nums mt-1">
                  Tax {restaurant?.default_tax_rate}% ({restaurant?.tax_inclusive ? 'Inclusive' : 'Exclusive'}) · Service {restaurant?.service_charge_rate}%
                </p>
              </div>
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <p className="font-medium">Backups & Sync Policy</p>
                <p className="text-xs text-slate-500 mt-1">
                  {restaurant?.settings.auto_backup_enabled ? `Auto (${restaurant.settings.backup_frequency})` : 'Manual'} · Cloud Sync {restaurant?.settings.cloud_sync_enabled ? 'Enabled' : 'Local Only'}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Quick Actions</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {canPos && (
              <Link
                to="/pos"
                className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm font-medium transition-colors"
              >
                <span>POS Register & Checkout</span>
                <ArrowRight className="h-4 w-4 text-slate-400" />
              </Link>
            )}
            {canKitchen && (
              <Link
                to="/kds"
                className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm font-medium transition-colors"
              >
                <span>Kitchen Display System (KDS)</span>
                <ArrowRight className="h-4 w-4 text-slate-400" />
              </Link>
            )}
            {canOrders && (
              <>
                <Link
                  to="/waiter"
                  className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm font-medium transition-colors"
                >
                  <span>Waiter & Floor Service</span>
                  <ArrowRight className="h-4 w-4 text-slate-400" />
                </Link>
                <Link
                  to="/orders"
                  className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm font-medium transition-colors"
                >
                  <span>Live Orders & Table Requests</span>
                  <ArrowRight className="h-4 w-4 text-slate-400" />
                </Link>
              </>
            )}
            {canMenu && (
              <Link
                to="/menu"
                className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm font-medium transition-colors"
              >
                <span>Manage Menu & Products</span>
                <ArrowRight className="h-4 w-4 text-slate-400" />
              </Link>
            )}
            {canInventory && (
              <Link
                to="/inventory"
                className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm font-medium transition-colors"
              >
                <span>Inventory, Recipes &amp; POs</span>
                <ArrowRight className="h-4 w-4 text-slate-400" />
              </Link>
            )}
            {canTables && (
              <Link
                to="/tables"
                className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm font-medium transition-colors"
              >
                <span>Tables, QR & WiFi</span>
                <ArrowRight className="h-4 w-4 text-slate-400" />
              </Link>
            )}
            {canStaff && (
              <Link
                to="/staff"
                className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm font-medium transition-colors"
              >
                <span>Manage Staff & Roles</span>
                <ArrowRight className="h-4 w-4 text-slate-400" />
              </Link>
            )}
            {canHrOrPayroll && (
              <Link
                to="/hr"
                className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm font-medium transition-colors"
              >
                <span>HR Attendance & Payroll</span>
                <ArrowRight className="h-4 w-4 text-slate-400" />
              </Link>
            )}
            {canFinance && (
              <Link
                to="/finance"
                className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm font-medium transition-colors"
              >
                <span>Finance & Expenses</span>
                <ArrowRight className="h-4 w-4 text-slate-400" />
              </Link>
            )}
            {canCrm && (
              <Link
                to="/crm"
                className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm font-medium transition-colors"
              >
                <span>CRM Loyalty & Coupons</span>
                <ArrowRight className="h-4 w-4 text-slate-400" />
              </Link>
            )}
            {canReports && (
              <Link
                to="/reports"
                className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm font-medium transition-colors"
              >
                <span>Reports, P&L & CSV Export</span>
                <ArrowRight className="h-4 w-4 text-slate-400" />
              </Link>
            )}
            {canSettings && (
              <>
                <Link
                  to="/branches"
                  className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm font-medium transition-colors"
                >
                  <span>Branches & Locations</span>
                  <ArrowRight className="h-4 w-4 text-slate-400" />
                </Link>
                <Link
                  to="/deployment"
                  className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm font-medium transition-colors"
                >
                  <span>LAN TLS, DNS &amp; Offline PWA</span>
                  <ArrowRight className="h-4 w-4 text-slate-400" />
                </Link>
                <Link
                  to="/desktop-shell"
                  className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm font-medium transition-colors"
                >
                  <span>Windows Desktop Shell &amp; EXE</span>
                  <ArrowRight className="h-4 w-4 text-slate-400" />
                </Link>
                <Link
                  to="/android-apps"
                  className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm font-medium transition-colors"
                >
                  <span>Android APKs (POS, KDS, Waiter)</span>
                  <ArrowRight className="h-4 w-4 text-slate-400" />
                </Link>
                <Link
                  to="/cloud-sync"
                  className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm font-medium transition-colors"
                >
                  <span>Cloud Sync &amp; Backups</span>
                  <ArrowRight className="h-4 w-4 text-slate-400" />
                </Link>
                <Link
                  to="/release-audit"
                  className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm font-medium transition-colors"
                >
                  <span>Release Audit &amp; System Health (100%)</span>
                  <ArrowRight className="h-4 w-4 text-slate-400" />
                </Link>
                <Link
                  to="/settings"
                  className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm font-medium transition-colors"
                >
                  <span>Settings & Audit Logs</span>
                  <ArrowRight className="h-4 w-4 text-slate-400" />
                </Link>
              </>
            )}
            {!canPos && !canKitchen && !canOrders && !canMenu && !canInventory && !canTables && !canStaff && !canFinance && !canCrm && !canReports && !canSettings && (
              <p className="text-xs text-slate-500">
                Your current role is scoped for floor/POS operations. Contact an administrator for staff or system settings access.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
