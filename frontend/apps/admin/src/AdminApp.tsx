import React, { useEffect, useRef, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useAuth, useCan } from '@frontend/packages/authentication/index';
import { useLocalConnectionState, useOfflineOutbox } from '@frontend/packages/offline/index';
import { Button, OfflineIndicator, PWAInstallButton } from '@frontend/packages/ui/index';
import { Award, BarChart3, BellRing, Briefcase, Building2, ClipboardList, Cloud, CreditCard, Flame, HardDrive, LayoutDashboard, LogOut, Monitor, Moon, Package, QrCode, RefreshCw, Settings, ShieldCheck, Smartphone, Sun, Users, UtensilsCrossed, Wallet } from 'lucide-react';
import { LocalServerConfigCard } from './features/auth/LocalServerConfigCard';
import { LoginScreen } from './features/auth/LoginScreen';
import { BranchesPage } from './features/branches/BranchesPage';
import { CrmAndLoyaltyPage } from './features/crm/CrmAndLoyaltyPage';
import { CloudSyncAndBackupPage } from './features/sync/CloudSyncAndBackupPage';
import { ReleaseAuditPage } from './features/audit/ReleaseAuditPage';
import { AndroidPackagingPage } from './features/deployment/AndroidPackagingPage';
import { DesktopShellPage } from './features/deployment/DesktopShellPage';
import { LocalDeploymentPage } from './features/deployment/LocalDeploymentPage';
import { FinanceAndExpensesPage } from './features/finance/FinanceAndExpensesPage';
import { HrAndPayrollPage } from './features/hr/HrAndPayrollPage';
import { InventoryAndProcurementPage } from './features/inventory/InventoryAndProcurementPage';
import { KitchenDisplayPage } from './features/kds/KitchenDisplayPage';
import { MenuManagementPage } from './features/menu/MenuManagementPage';
import { OrdersPage } from './features/orders/OrdersPage';
import { OverviewPage } from './features/overview/OverviewPage';
import { PosTerminalPage } from './features/pos/PosTerminalPage';
import { ReportsAndExportsPage } from './features/reports/ReportsAndExportsPage';
import { SettingsAndAuditPage } from './features/settings/SettingsAndAuditPage';
import { StaffAndRolesPage } from './features/staff/StaffAndRolesPage';
import { QrTableJoinPage } from './features/tables/QrTableJoinPage';
import { TablesAndQrPage } from './features/tables/TablesAndQrPage';
import { WaiterDashboardPage } from './features/waiter/WaiterDashboardPage';
import { SetupWizard } from './features/wizard/SetupWizard';

export function AdminApp() {
  const { user, restaurant, setupStatus, connectionError, isLoading, logout, refreshSession } = useAuth();
  const { localServerReachable } = useLocalConnectionState();
  useOfflineOutbox(true);
  const canOrders = useCan('orders.view');
  const canKitchen = useCan('kitchen.view');
  const canPos = useCan('payments.view');
  const canMenu = useCan('menu.manage');
  const canInventory = useCan('inventory.view');
  const canTables = useCan('tables.manage');
  const canStaff = useCan('staff.manage');
  const canFinance = useCan('finance.manage');
  const canHrOrPayroll = canStaff || canFinance;
  const canCrm = useCan('crm.manage');
  const canReports = useCan('reports.view');
  const canSettings = useCan('settings.manage');
  const location = useLocation();
  const navigate = useNavigate();
  const [darkMode, setDarkMode] = useState(false);
  const [flavorDefaultRoute, setFlavorDefaultRoute] = useState<string | null>(null);
  const flavorRoutedUserRef = useRef<number | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    let active = true;
    fetch('/sros-flavor.json', { cache: 'no-store' })
      .then(async (res) => {
        const ct = res.headers.get('content-type') || '';
        if (!res.ok || !ct.includes('application/json')) return null;
        return (await res.json()) as { defaultRoute?: string };
      })
      .then((data) => {
        if (active && data?.defaultRoute && data.defaultRoute !== '/') {
          setFlavorDefaultRoute(data.defaultRoute);
        }
      })
      .catch(() => {
        // Standard web/desktop mode without flavor bundle
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!user) {
      flavorRoutedUserRef.current = null;
      return;
    }
    if (flavorDefaultRoute && flavorRoutedUserRef.current !== user.id && location.pathname === '/') {
      flavorRoutedUserRef.current = user.id;
      navigate(flavorDefaultRoute, { replace: true });
    }
  }, [user, flavorDefaultRoute, location.pathname, navigate]);

  if (location.pathname.startsWith('/qr/')) {
    return (
      <Routes>
        <Route path="/qr/:qrToken" element={<QrTableJoinPage />} />
      </Routes>
    );
  }

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center text-sm text-slate-500">
        Connecting to local restaurant server...
      </div>
    );
  }

  if (connectionError || !setupStatus) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4">
        <div className="w-full max-w-md space-y-5">
          <div className="text-center space-y-1">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Smart Restaurant OS
            </h1>
            <p className="text-xs text-slate-500">
              {connectionError || 'Unable to reach the local restaurant server.'}
            </p>
          </div>
          <LocalServerConfigCard onConnected={() => void refreshSession()} />
          <div className="text-center">
            <Button variant="outline" size="sm" onClick={() => void refreshSession()}>
              <RefreshCw className="h-3.5 w-3.5" />
              Retry Connection
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (!setupStatus.setup_completed) {
    return <SetupWizard />;
  }

  if (!user) {
    return <LoginScreen />;
  }

  const navItems = [
    { to: '/', label: 'Overview', icon: LayoutDashboard, visible: true },
    { to: '/pos', label: 'POS & Register', icon: CreditCard, visible: canPos },
    { to: '/kds', label: 'Kitchen Display', icon: Flame, visible: canKitchen },
    { to: '/waiter', label: 'Waiter & Floor', icon: BellRing, visible: canOrders },
    { to: '/orders', label: 'Orders', icon: ClipboardList, visible: canOrders },
    { to: '/menu', label: 'Menu & Catalog', icon: UtensilsCrossed, visible: canMenu },
    { to: '/inventory', label: 'Inventory & Stock', icon: Package, visible: canInventory },
    { to: '/tables', label: 'Tables & QR', icon: QrCode, visible: canTables },
    { to: '/staff', label: 'Staff & Roles', icon: Users, visible: canStaff },
    { to: '/hr', label: 'HR & Payroll', icon: Briefcase, visible: canHrOrPayroll },
    { to: '/finance', label: 'Finance & Expenses', icon: Wallet, visible: canFinance },
    { to: '/crm', label: 'CRM & Coupons', icon: Award, visible: canCrm },
    { to: '/reports', label: 'Reports & P&L', icon: BarChart3, visible: canReports },
    { to: '/branches', label: 'Branches', icon: Building2, visible: canSettings },
    { to: '/deployment', label: 'LAN & Offline PWA', icon: HardDrive, visible: canSettings },
    { to: '/desktop-shell', label: 'Desktop & Windows EXE', icon: Monitor, visible: canSettings },
    { to: '/android-apps', label: 'Android APKs', icon: Smartphone, visible: canSettings },
    { to: '/cloud-sync', label: 'Cloud Sync & Backups', icon: Cloud, visible: canSettings },
    { to: '/release-audit', label: 'Release Audit', icon: ShieldCheck, visible: canSettings },
    { to: '/settings', label: 'Settings & Audit', icon: Settings, visible: canSettings },
  ].filter((item) => item.visible);

  const sectionLabel =
    navItems.find((item) => (item.to === '/' ? location.pathname === '/' : location.pathname.startsWith(item.to)))
      ?.label ?? 'Overview';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      <aside className="w-64 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between">
        <div>
          <div className="h-16 px-5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-3">
            {restaurant?.logo_data_url ? (
              <img
                src={restaurant.logo_data_url}
                alt={restaurant.name}
                className="h-8 w-8 rounded-md object-cover shrink-0"
              />
            ) : null}
            <span className="font-display font-bold text-sm truncate">
              {restaurant?.name || 'Smart Restaurant OS'}
            </span>
          </div>

          <nav className="p-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  className={({ isActive }) =>
                    `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs">
          <div className="flex items-center justify-between text-slate-500">
            <span>Local Host</span>
            <span className={localServerReachable ? 'text-green-700 dark:text-green-400 font-medium' : 'text-red-600 font-medium'}>
              {localServerReachable ? 'Connected' : 'Unreachable'}
            </span>
          </div>
          <div className="text-slate-500 truncate">{user.name}</div>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-8">
          <div className="text-sm text-slate-500 whitespace-nowrap truncate">
            <span>{restaurant?.name}</span>
            <span className="mx-2">/</span>
            <span className="text-slate-900 dark:text-slate-100 font-medium">{sectionLabel}</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton compact />
            <Button
              variant="ghost"
              size="sm"
              aria-label="Toggle color theme"
              onClick={() => setDarkMode((d) => !d)}
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
            <Button variant="outline" size="sm" onClick={() => void logout()}>
              <LogOut className="h-4 w-4" />
              Sign Out
            </Button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-6xl w-full mx-auto">
          <Routes>
            <Route path="/" element={<OverviewPage />} />
            <Route
              path="/pos"
              element={canPos ? <PosTerminalPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/kds"
              element={canKitchen ? <KitchenDisplayPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/waiter"
              element={canOrders ? <WaiterDashboardPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/orders"
              element={canOrders ? <OrdersPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/menu"
              element={canMenu ? <MenuManagementPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/inventory"
              element={canInventory ? <InventoryAndProcurementPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/tables"
              element={canTables ? <TablesAndQrPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/staff"
              element={canStaff ? <StaffAndRolesPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/hr"
              element={canHrOrPayroll ? <HrAndPayrollPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/finance"
              element={canFinance ? <FinanceAndExpensesPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/crm"
              element={canCrm ? <CrmAndLoyaltyPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/reports"
              element={canReports ? <ReportsAndExportsPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/branches"
              element={canSettings ? <BranchesPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/deployment"
              element={canSettings ? <LocalDeploymentPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/desktop-shell"
              element={canSettings ? <DesktopShellPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/android-apps"
              element={canSettings ? <AndroidPackagingPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/cloud-sync"
              element={canSettings ? <CloudSyncAndBackupPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/release-audit"
              element={canSettings ? <ReleaseAuditPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/settings"
              element={canSettings ? <SettingsAndAuditPage /> : <Navigate to="/" replace />}
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
      <OfflineIndicator />
    </div>
  );
}
