import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiRequest } from '@frontend/packages/api-client/index';
import { useAuth, useCan } from '@frontend/packages/authentication/index';
import type {
  Branch,
  RestaurantFloor,
  RestaurantTable,
  TableReservation,
  TableStatus,
  WifiSettings,
} from '@frontend/packages/types/index';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  QrCodeImage,
  Select,
} from '@frontend/packages/ui/index';
import {
  ArrowLeftRight,
  CalendarClock,
  ExternalLink,
  GitMerge,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Scissors,
  Users,
  Wifi,
} from 'lucide-react';

type TablesTab = 'floor-map' | 'qr-sheets' | 'wifi' | 'reservations';

const STATUS_LABEL: Record<TableStatus, string> = {
  available: 'Available',
  occupied: 'Occupied',
  bill_requested: 'Bill Requested',
  cleaning: 'Cleaning',
  reserved: 'Reserved',
};

const STATUS_DOT: Record<TableStatus, string> = {
  available: 'bg-green-600',
  occupied: 'bg-amber-600',
  bill_requested: 'bg-red-600',
  cleaning: 'bg-slate-400',
  reserved: 'bg-teal-600',
};

function escapeWifiValue(input: string): string {
  return input.replace(/([\\;,:"])/g, '\\$1');
}

function buildWifiQrPayload(ssid: string, password: string, securityType: WifiSettings['security_type']): string {
  const safeSsid = escapeWifiValue(ssid);
  if (securityType === 'nopass' || !password) {
    return `WIFI:T:nopass;S:${safeSsid};;`;
  }
  const safePass = escapeWifiValue(password);
  return `WIFI:T:WPA;S:${safeSsid};P:${safePass};;`;
}

export function TablesAndQrPage() {
  const { restaurant, user } = useAuth();
  const canSettings = useCan('settings.manage');
  const queryClient = useQueryClient();

  const branches: Branch[] = restaurant?.branches ?? [];
  const defaultBranchId = user?.default_branch_id ?? branches[0]?.id ?? 1;

  const [selectedBranchId, setSelectedBranchId] = useState<number>(defaultBranchId);
  const [activeTab, setActiveTab] = useState<TablesTab>('floor-map');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [showFloorForm, setShowFloorForm] = useState(false);
  const [floorName, setFloorName] = useState('');

  const [showTableForm, setShowTableForm] = useState(false);
  const [tableForm, setTableForm] = useState({
    floor_id: '',
    table_number: '',
    name: '',
    capacity: '4',
  });

  const [transferSourceId, setTransferSourceId] = useState<number | null>(null);
  const [transferTargetId, setTransferTargetId] = useState<string>('');

  const [mergePrimaryId, setMergePrimaryId] = useState<number | null>(null);
  const [mergeTargetIds, setMergeTargetIds] = useState<number[]>([]);

  const [wifiForm, setWifiForm] = useState<{
    ssid: string;
    password: string;
    security_type: WifiSettings['security_type'];
    show_on_qr_menu: boolean;
  }>({
    ssid: '',
    password: '',
    security_type: 'WPA2',
    show_on_qr_menu: true,
  });

  const [showReservationForm, setShowReservationForm] = useState(false);
  const [reservationForm, setReservationForm] = useState({
    table_id: '',
    guest_name: '',
    guest_phone: '',
    party_size: '2',
    reserved_for: '',
    notes: '',
  });

  const { data: floors = [], isLoading: loadingFloors } = useQuery({
    queryKey: ['tables-floors', selectedBranchId],
    queryFn: () => apiRequest<RestaurantFloor[]>(`/api/v1/tables/floors?branch_id=${selectedBranchId}`),
  });

  const { data: wifiSettings, isLoading: loadingWifi } = useQuery({
    queryKey: ['restaurant-wifi', selectedBranchId],
    queryFn: () => apiRequest<WifiSettings>(`/api/v1/restaurant/wifi?branch_id=${selectedBranchId}`),
  });

  const { data: reservations = [], isLoading: loadingReservations } = useQuery({
    queryKey: ['tables-reservations', selectedBranchId],
    queryFn: () => apiRequest<TableReservation[]>(`/api/v1/tables/reservations?branch_id=${selectedBranchId}`),
    enabled: activeTab === 'reservations',
  });

  useEffect(() => {
    if (wifiSettings) {
      setWifiForm({
        ssid: wifiSettings.ssid ?? '',
        password: wifiSettings.password ?? '',
        security_type: wifiSettings.security_type ?? 'WPA2',
        show_on_qr_menu: wifiSettings.show_on_qr_menu !== false,
      });
    }
  }, [wifiSettings]);

  useEffect(() => {
    if (!tableForm.floor_id && floors.length > 0) {
      setTableForm((prev) => ({ ...prev, floor_id: String(floors[0].id) }));
    }
  }, [floors, tableForm.floor_id]);

  const allTables = useMemo<RestaurantTable[]>(() => floors.flatMap((f) => f.tables), [floors]);

  const invalidateFloorData = () => {
    void queryClient.invalidateQueries({ queryKey: ['tables-floors', selectedBranchId] });
    void queryClient.invalidateQueries({ queryKey: ['system-health'] });
  };

  const createFloor = useMutation({
    mutationFn: () =>
      apiRequest<RestaurantFloor>('/api/v1/tables/floors', {
        method: 'POST',
        body: JSON.stringify({ branch_id: selectedBranchId, name: floorName }),
      }),
    onSuccess: (created) => {
      invalidateFloorData();
      setFloorName('');
      setShowFloorForm(false);
      setTableForm((prev) => ({ ...prev, floor_id: String(created.id) }));
      setFeedback({ type: 'success', message: `Floor "${created.name}" created.` });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to create floor.' });
    },
  });

  const createTable = useMutation({
    mutationFn: () =>
      apiRequest<RestaurantTable>('/api/v1/tables', {
        method: 'POST',
        body: JSON.stringify({
          branch_id: selectedBranchId,
          floor_id: Number(tableForm.floor_id),
          table_number: tableForm.table_number,
          name: tableForm.name || undefined,
          capacity: Number(tableForm.capacity) || 4,
        }),
      }),
    onSuccess: (created) => {
      invalidateFloorData();
      setTableForm((prev) => ({ ...prev, table_number: '', name: '', capacity: '4' }));
      setShowTableForm(false);
      setFeedback({ type: 'success', message: `Table ${created.table_number} created with QR token.` });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to create table.' });
    },
  });

  const updateTableStatus = useMutation({
    mutationFn: ({ tableId, status }: { tableId: number; status: TableStatus }) =>
      apiRequest<RestaurantTable>(`/api/v1/tables/${tableId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: (updated) => {
      invalidateFloorData();
      setFeedback({ type: 'success', message: `Table ${updated.table_number} marked ${STATUS_LABEL[updated.status]}.` });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to update table status.' });
    },
  });

  const rotateQr = useMutation({
    mutationFn: (tableId: number) =>
      apiRequest(`/api/v1/tables/${tableId}/rotate-qr`, {
        method: 'POST',
      }),
    onSuccess: () => {
      invalidateFloorData();
      setFeedback({ type: 'success', message: 'QR token rotated. Previous printed QR codes for that table are invalidated.' });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to rotate QR code.' });
    },
  });

  const closeSession = useMutation({
    mutationFn: (sessionUuid: string) =>
      apiRequest(`/api/v1/table-sessions/${sessionUuid}/close`, {
        method: 'POST',
      }),
    onSuccess: () => {
      invalidateFloorData();
      setFeedback({ type: 'success', message: 'Dining session closed and table marked for cleaning.' });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to close dining session.' });
    },
  });

  const transferTable = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/tables/transfer', {
        method: 'POST',
        body: JSON.stringify({
          from_table_id: transferSourceId,
          to_table_id: Number(transferTargetId),
        }),
      }),
    onSuccess: () => {
      invalidateFloorData();
      setTransferSourceId(null);
      setTransferTargetId('');
      setFeedback({ type: 'success', message: 'Active session transferred to destination table.' });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to transfer table.' });
    },
  });

  const mergeTables = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/tables/merge', {
        method: 'POST',
        body: JSON.stringify({
          primary_table_id: mergePrimaryId,
          table_ids: mergeTargetIds,
        }),
      }),
    onSuccess: () => {
      invalidateFloorData();
      setMergePrimaryId(null);
      setMergeTargetIds([]);
      setFeedback({ type: 'success', message: 'Tables merged into shared dining session.' });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to merge tables.' });
    },
  });

  const splitTable = useMutation({
    mutationFn: (tableId: number) =>
      apiRequest('/api/v1/tables/split', {
        method: 'POST',
        body: JSON.stringify({ table_id: tableId }),
      }),
    onSuccess: () => {
      invalidateFloorData();
      setFeedback({ type: 'success', message: 'Table detached from merged group and marked available.' });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to split table.' });
    },
  });

  const saveWifi = useMutation({
    mutationFn: () =>
      apiRequest<WifiSettings>('/api/v1/restaurant/wifi', {
        method: 'PUT',
        body: JSON.stringify({
          branch_id: selectedBranchId,
          ...wifiForm,
        }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['restaurant-wifi', selectedBranchId] });
      setFeedback({ type: 'success', message: 'Guest WiFi credentials updated for this branch.' });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to save WiFi settings.' });
    },
  });

  const createReservation = useMutation({
    mutationFn: () =>
      apiRequest<TableReservation>('/api/v1/tables/reservations', {
        method: 'POST',
        body: JSON.stringify({
          branch_id: selectedBranchId,
          table_id: reservationForm.table_id ? Number(reservationForm.table_id) : null,
          guest_name: reservationForm.guest_name,
          guest_phone: reservationForm.guest_phone,
          party_size: Number(reservationForm.party_size) || 2,
          reserved_for: reservationForm.reserved_for,
          notes: reservationForm.notes || null,
        }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['tables-reservations', selectedBranchId] });
      invalidateFloorData();
      setReservationForm({ table_id: '', guest_name: '', guest_phone: '', party_size: '2', reserved_for: '', notes: '' });
      setShowReservationForm(false);
      setFeedback({ type: 'success', message: 'Reservation recorded.' });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to create reservation.' });
    },
  });

  const updateReservationStatus = useMutation({
    mutationFn: ({ uuid, status }: { uuid: string; status: 'seated' | 'cancelled' | 'no_show' }) =>
      apiRequest<TableReservation>(`/api/v1/tables/reservations/${uuid}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['tables-reservations', selectedBranchId] });
      invalidateFloorData();
      setFeedback({ type: 'success', message: 'Reservation status updated.' });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to update reservation status.' });
    },
  });

  const tabs: Array<{ id: TablesTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'floor-map', label: 'Floor Map & Sessions', icon: Users },
    { id: 'qr-sheets', label: 'Printable QR Sheets', icon: QrCode },
    { id: 'wifi', label: 'Guest WiFi', icon: Wifi },
    { id: 'reservations', label: 'Reservations', icon: CalendarClock },
  ];

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 print:hidden">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Tables, QR Codes & WiFi</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Manage floor layouts, rotating cryptographic table QR sheets, multi-guest dining sessions, and branch WiFi.
          </p>
        </div>

        {branches.length > 1 && (
          <div className="w-full lg:w-64">
            <Label htmlFor="branch-filter">Branch</Label>
            <Select
              id="branch-filter"
              value={String(selectedBranchId)}
              onChange={(e) => {
                setSelectedBranchId(Number(e.target.value));
                setTableForm((prev) => ({ ...prev, floor_id: '' }));
              }}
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

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-xs flex items-center justify-between gap-4 print:hidden ${
            feedback.type === 'success'
              ? 'border-green-200 dark:border-green-900 bg-green-50 dark:bg-green-950/40 text-green-800 dark:text-green-300'
              : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 dark:border-slate-800 print:hidden">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'border-teal-600 text-teal-700 dark:text-teal-400'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {activeTab === 'floor-map' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-400">
              {(['available', 'occupied', 'bill_requested', 'cleaning', 'reserved'] as TableStatus[]).map((st) => (
                <span key={st} className="inline-flex items-center gap-1.5">
                  <span className={`h-2 w-2 rounded-full ${STATUS_DOT[st]}`} />
                  <span>{STATUS_LABEL[st]}</span>
                </span>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setShowFloorForm((v) => !v)}>
                <Plus className="h-4 w-4" />
                Add Floor
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={floors.length === 0}
                onClick={() => setShowTableForm((v) => !v)}
              >
                <Plus className="h-4 w-4" />
                Add Table
              </Button>
            </div>
          </div>

          {showFloorForm && (
            <Card>
              <CardHeader>
                <CardTitle>Create Floor / Zone</CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    createFloor.mutate();
                  }}
                  className="flex flex-col sm:flex-row sm:items-end gap-3"
                >
                  <div className="flex-1">
                    <Label htmlFor="new-floor-name">Floor Name *</Label>
                    <Input
                      id="new-floor-name"
                      required
                      placeholder="Patio Terrace"
                      value={floorName}
                      onChange={(e) => setFloorName(e.target.value)}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <Button variant="outline" onClick={() => setShowFloorForm(false)}>
                      Cancel
                    </Button>
                    <Button type="submit" variant="secondary" disabled={createFloor.isPending}>
                      {createFloor.isPending ? 'Creating...' : 'Create Floor'}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          {showTableForm && (
            <Card>
              <CardHeader>
                <CardTitle>Add Table to Floor</CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    createTable.mutate();
                  }}
                  className="space-y-4"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div>
                      <Label htmlFor="tbl-floor">Floor *</Label>
                      <Select
                        id="tbl-floor"
                        required
                        value={tableForm.floor_id}
                        onChange={(e) => setTableForm((f) => ({ ...f, floor_id: e.target.value }))}
                      >
                        {floors.map((fl) => (
                          <option key={fl.id} value={fl.id}>
                            {fl.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="tbl-number">Table Number *</Label>
                      <Input
                        id="tbl-number"
                        required
                        placeholder="P1"
                        value={tableForm.table_number}
                        onChange={(e) => setTableForm((f) => ({ ...f, table_number: e.target.value.toUpperCase() }))}
                      />
                    </div>
                    <div>
                      <Label htmlFor="tbl-name">Display Name</Label>
                      <Input
                        id="tbl-name"
                        placeholder="Table P1"
                        value={tableForm.name}
                        onChange={(e) => setTableForm((f) => ({ ...f, name: e.target.value }))}
                      />
                    </div>
                    <div>
                      <Label htmlFor="tbl-cap">Seats</Label>
                      <Input
                        id="tbl-cap"
                        type="number"
                        min={1}
                        max={40}
                        value={tableForm.capacity}
                        onChange={(e) => setTableForm((f) => ({ ...f, capacity: e.target.value }))}
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setShowTableForm(false)}>
                      Cancel
                    </Button>
                    <Button type="submit" variant="secondary" disabled={createTable.isPending}>
                      {createTable.isPending ? 'Saving...' : 'Save Table'}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          {transferSourceId !== null && (
            <Card>
              <CardHeader>
                <CardTitle>
                  Transfer Active Session from{' '}
                  {allTables.find((t) => t.id === transferSourceId)?.table_number ?? 'Table'}
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col sm:flex-row sm:items-end gap-3">
                <div className="flex-1">
                  <Label htmlFor="transfer-dest">Destination Table (without active session)</Label>
                  <Select
                    id="transfer-dest"
                    value={transferTargetId}
                    onChange={(e) => setTransferTargetId(e.target.value)}
                  >
                    <option value="">Select destination table...</option>
                    {allTables
                      .filter((t) => t.id !== transferSourceId && !t.active_session)
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.table_number} · {t.name} ({STATUS_LABEL[t.status]})
                        </option>
                      ))}
                  </Select>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    onClick={() => {
                      setTransferSourceId(null);
                      setTransferTargetId('');
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={!transferTargetId || transferTable.isPending}
                    onClick={() => transferTable.mutate()}
                  >
                    Confirm Transfer
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {mergePrimaryId !== null && (
            <Card>
              <CardHeader>
                <CardTitle>
                  Merge Adjacent Tables into {allTables.find((t) => t.id === mergePrimaryId)?.table_number}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2">
                  {allTables
                    .filter((t) => t.id !== mergePrimaryId)
                    .map((t) => {
                      const checked = mergeTargetIds.includes(t.id);
                      return (
                        <label
                          key={t.id}
                          className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setMergeTargetIds((prev) =>
                                e.target.checked ? [...prev, t.id] : prev.filter((id) => id !== t.id)
                              )
                            }
                          />
                          <span className="font-medium tabular-nums">{t.table_number}</span>
                        </label>
                      );
                    })}
                </div>
                <div className="flex justify-end gap-2">
                  <Button
                    variant="outline"
                    onClick={() => {
                      setMergePrimaryId(null);
                      setMergeTargetIds([]);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={mergeTargetIds.length === 0 || mergeTables.isPending}
                    onClick={() => mergeTables.mutate()}
                  >
                    Confirm Merge
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {loadingFloors ? (
            <Card>
              <CardContent className="p-6 text-sm text-slate-500">Loading floors and tables...</CardContent>
            </Card>
          ) : floors.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center space-y-3">
                <p className="text-sm font-medium">No floors configured for this branch yet.</p>
                <p className="text-xs text-slate-500">Create your first dining zone to start adding tables and QR sheets.</p>
              </CardContent>
            </Card>
          ) : (
            floors.map((floor) => (
              <div key={floor.id} className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold tracking-tight">
                    {floor.name}
                    <span className="ml-2 text-xs font-normal text-slate-500 tabular-nums">
                      · {floor.tables.length} tables
                    </span>
                  </h2>
                </div>

                {floor.tables.length === 0 ? (
                  <Card>
                    <CardContent className="p-5 text-xs text-slate-500">
                      No tables on this floor yet.
                    </CardContent>
                  </Card>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                    {floor.tables.map((table) => (
                      <Card key={table.id}>
                        <CardContent className="p-5 space-y-4">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="text-lg font-bold tabular-nums">{table.table_number}</span>
                                <span className="text-sm text-slate-500 truncate">{table.name}</span>
                              </div>
                              <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                                {table.capacity} seats
                                {table.merged_group_uuid ? ' · Merged Group' : ''}
                              </p>
                            </div>

                            <span className="inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0">
                              <span className={`h-2 w-2 rounded-full ${STATUS_DOT[table.status]}`} />
                              <span>{STATUS_LABEL[table.status]}</span>
                            </span>
                          </div>

                          {table.active_session ? (
                            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-2">
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-medium">
                                  Session <span className="font-mono tabular-nums">{table.active_session.session_code}</span>
                                </span>
                                <span className="text-slate-500 tabular-nums">
                                  {table.active_session.guests.length} guest
                                  {table.active_session.guests.length === 1 ? '' : 's'}
                                </span>
                              </div>
                              {table.active_session.guests.length > 0 && (
                                <p className="text-xs text-slate-600 dark:text-slate-400 truncate">
                                  {table.active_session.guests
                                    .map((g) => (g.is_host ? `${g.guest_label} (Host)` : g.guest_label))
                                    .join(' · ')}
                                </p>
                              )}
                              {table.active_session.merged_table_ids.length > 0 && (
                                <p className="text-xs text-slate-500 tabular-nums">
                                  Includes merged tables:{' '}
                                  {table.active_session.merged_table_ids
                                    .map((id) => allTables.find((t) => t.id === id)?.table_number ?? `#${id}`)
                                    .join(', ')}
                                </p>
                              )}
                              <div className="flex flex-wrap gap-2 pt-1">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => {
                                    setTransferSourceId(table.id);
                                    setTransferTargetId('');
                                  }}
                                >
                                  <ArrowLeftRight className="h-3.5 w-3.5" />
                                  Transfer
                                </Button>
                                <Button
                                  variant="destructive"
                                  size="sm"
                                  disabled={closeSession.isPending}
                                  onClick={() => closeSession.mutate(table.active_session!.uuid)}
                                >
                                  Close Session
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <div className="text-xs text-slate-500">
                              No active dining session.
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                            <Select
                              aria-label={`Status for table ${table.table_number}`}
                              value={table.status}
                              onChange={(e) =>
                                updateTableStatus.mutate({
                                  tableId: table.id,
                                  status: e.target.value as TableStatus,
                                })
                              }
                              className="h-9 text-xs w-36"
                            >
                              {(['available', 'occupied', 'bill_requested', 'cleaning', 'reserved'] as TableStatus[]).map(
                                (st) => (
                                  <option key={st} value={st}>
                                    {STATUS_LABEL[st]}
                                  </option>
                                )
                              )}
                            </Select>

                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setMergePrimaryId(table.id);
                                setMergeTargetIds([]);
                              }}
                            >
                              <GitMerge className="h-3.5 w-3.5" />
                              Merge
                            </Button>

                            {table.merged_group_uuid && (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={splitTable.isPending}
                                onClick={() => splitTable.mutate(table.id)}
                              >
                                <Scissors className="h-3.5 w-3.5" />
                                Split
                              </Button>
                            )}

                            {table.active_qr && (
                              <Link
                                to={`/qr/${table.active_qr.qr_token}`}
                                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-teal-700 dark:text-teal-400 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                                Test QR
                              </Link>
                            )}
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {activeTab === 'qr-sheets' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 print:hidden">
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Each table QR embeds a 256-bit rotated token. Rotating a token immediately invalidates prior table tent prints.
            </p>
            <Button variant="primary" onClick={() => window.print()}>
              <Printer className="h-4 w-4" />
              Print Table QR Sheet
            </Button>
          </div>

          {allTables.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center text-sm text-slate-500">
                Add floors and tables first to generate printable QR tent cards.
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 print:grid-cols-2">
              {allTables.map((table) => {
                const floor = floors.find((f) => f.id === table.floor_id);
                const qrUrl = table.active_qr ? `${origin}/qr/${table.active_qr.qr_token}` : '';
                return (
                  <Card key={table.id} className="break-inside-avoid">
                    <CardContent className="p-6 flex flex-col items-center text-center space-y-4">
                      <div>
                        <p className="text-xs font-medium text-slate-500">
                          {restaurant?.name} · {floor?.name ?? 'Dining Room'}
                        </p>
                        <h3 className="text-xl font-bold tabular-nums mt-0.5">{table.table_number}</h3>
                        <p className="text-xs text-slate-500">{table.name}</p>
                      </div>

                      {qrUrl && (
                        <QrCodeImage
                          value={qrUrl}
                          size={176}
                          alt={`QR code for ${table.name}`}
                        />
                      )}

                      <div className="space-y-1 w-full">
                        <p className="text-xs text-slate-500">Scan on restaurant WiFi to join table session</p>
                        {table.active_qr && (
                          <p className="text-[11px] font-mono text-slate-400 truncate">
                            Token: {table.active_qr.qr_token.slice(0, 14)}...
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-center gap-2 pt-2 print:hidden">
                        {table.active_qr && (
                          <Link
                            to={`/qr/${table.active_qr.qr_token}`}
                            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-teal-600 text-white text-xs font-medium hover:bg-teal-700 whitespace-nowrap shrink-0"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            Open QR Join Test
                          </Link>
                        )}
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={rotateQr.isPending}
                          onClick={() => rotateQr.mutate(table.id)}
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Rotate Token
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === 'wifi' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Branch Guest WiFi Configuration</CardTitle>
            </CardHeader>
            <CardContent>
              {loadingWifi ? (
                <p className="text-sm text-slate-500">Loading WiFi settings...</p>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    saveWifi.mutate();
                  }}
                  className="space-y-4"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <Label htmlFor="wifi-ssid">Network SSID *</Label>
                      <Input
                        id="wifi-ssid"
                        required
                        disabled={!canSettings}
                        placeholder="Restaurant_Guest_5G"
                        value={wifiForm.ssid}
                        onChange={(e) => setWifiForm((f) => ({ ...f, ssid: e.target.value }))}
                      />
                    </div>
                    <div>
                      <Label htmlFor="wifi-sec">Security Type</Label>
                      <Select
                        id="wifi-sec"
                        disabled={!canSettings}
                        value={wifiForm.security_type}
                        onChange={(e) =>
                          setWifiForm((f) => ({
                            ...f,
                            security_type: e.target.value as WifiSettings['security_type'],
                          }))
                        }
                      >
                        <option value="WPA2">WPA2</option>
                        <option value="WPA3">WPA3</option>
                        <option value="nopass">Open (No Password)</option>
                      </Select>
                    </div>
                  </div>

                  {wifiForm.security_type !== 'nopass' && (
                    <div>
                      <Label htmlFor="wifi-pass">WiFi Password</Label>
                      <Input
                        id="wifi-pass"
                        disabled={!canSettings}
                        placeholder="Enter guest WiFi passphrase"
                        value={wifiForm.password}
                        onChange={(e) => setWifiForm((f) => ({ ...f, password: e.target.value }))}
                      />
                    </div>
                  )}

                  <label className="flex items-center gap-2.5 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!canSettings}
                      checked={wifiForm.show_on_qr_menu}
                      onChange={(e) => setWifiForm((f) => ({ ...f, show_on_qr_menu: e.target.checked }))}
                    />
                    <span>Show guest WiFi card and scannable connect QR on customer table pages</span>
                  </label>

                  {canSettings ? (
                    <div className="flex justify-end">
                      <Button type="submit" variant="secondary" disabled={saveWifi.isPending}>
                        {saveWifi.isPending ? 'Saving...' : 'Save WiFi Settings'}
                      </Button>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">
                      Saving branch WiFi credentials requires settings management permission.
                    </p>
                  )}
                </form>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Scannable WiFi Card</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col items-center text-center space-y-3">
              {wifiForm.ssid.trim() ? (
                <>
                  <QrCodeImage
                    value={buildWifiQrPayload(wifiForm.ssid.trim(), wifiForm.password, wifiForm.security_type)}
                    size={176}
                    alt={`WiFi QR for ${wifiForm.ssid}`}
                  />
                  <div className="text-xs space-y-0.5">
                    <p className="font-semibold">{wifiForm.ssid}</p>
                    <p className="text-slate-500">
                      {wifiForm.security_type === 'nopass'
                        ? 'Open Network'
                        : `${wifiForm.security_type} · Password: ${wifiForm.password || 'None'}`}
                    </p>
                  </div>
                </>
              ) : (
                <p className="text-xs text-slate-500 py-8">
                  Enter an SSID to preview the scannable WiFi QR card.
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {activeTab === 'reservations' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Upcoming bookings linked to branch tables.
            </p>
            <Button variant="primary" size="sm" onClick={() => setShowReservationForm((v) => !v)}>
              <Plus className="h-4 w-4" />
              New Reservation
            </Button>
          </div>

          {showReservationForm && (
            <Card>
              <CardHeader>
                <CardTitle>Book Table Reservation</CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    createReservation.mutate();
                  }}
                  className="space-y-4"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    <div>
                      <Label htmlFor="res-name">Guest Name *</Label>
                      <Input
                        id="res-name"
                        required
                        value={reservationForm.guest_name}
                        onChange={(e) => setReservationForm((f) => ({ ...f, guest_name: e.target.value }))}
                      />
                    </div>
                    <div>
                      <Label htmlFor="res-phone">Phone *</Label>
                      <Input
                        id="res-phone"
                        required
                        value={reservationForm.guest_phone}
                        onChange={(e) => setReservationForm((f) => ({ ...f, guest_phone: e.target.value }))}
                      />
                    </div>
                    <div>
                      <Label htmlFor="res-party">Party Size</Label>
                      <Input
                        id="res-party"
                        type="number"
                        min={1}
                        max={30}
                        value={reservationForm.party_size}
                        onChange={(e) => setReservationForm((f) => ({ ...f, party_size: e.target.value }))}
                      />
                    </div>
                    <div>
                      <Label htmlFor="res-time">Date & Time *</Label>
                      <Input
                        id="res-time"
                        type="datetime-local"
                        required
                        value={reservationForm.reserved_for}
                        onChange={(e) => setReservationForm((f) => ({ ...f, reserved_for: e.target.value }))}
                      />
                    </div>
                    <div>
                      <Label htmlFor="res-table">Assign Table (Optional)</Label>
                      <Select
                        id="res-table"
                        value={reservationForm.table_id}
                        onChange={(e) => setReservationForm((f) => ({ ...f, table_id: e.target.value }))}
                      >
                        <option value="">Unassigned</option>
                        {allTables.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.table_number} · {t.name} ({t.capacity} seats)
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="res-notes">Notes</Label>
                      <Input
                        id="res-notes"
                        placeholder="High chair, window seat..."
                        value={reservationForm.notes}
                        onChange={(e) => setReservationForm((f) => ({ ...f, notes: e.target.value }))}
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setShowReservationForm(false)}>
                      Cancel
                    </Button>
                    <Button type="submit" variant="secondary" disabled={createReservation.isPending}>
                      {createReservation.isPending ? 'Saving...' : 'Save Reservation'}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardContent className="p-0 overflow-x-auto">
              {loadingReservations ? (
                <div className="p-6 text-sm text-slate-500">Loading reservations...</div>
              ) : reservations.length === 0 ? (
                <div className="p-6 text-sm text-slate-500">No reservations scheduled for this branch.</div>
              ) : (
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Guest</th>
                      <th className="py-2.5 px-4 font-medium">Party</th>
                      <th className="py-2.5 px-4 font-medium">Table</th>
                      <th className="py-2.5 px-4 font-medium">Time</th>
                      <th className="py-2.5 px-4 font-medium">Status</th>
                      <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {reservations.map((r) => {
                      const tbl = allTables.find((t) => t.id === r.table_id);
                      return (
                        <tr key={r.id}>
                          <td className="py-3 px-4">
                            <p className="font-medium">{r.guest_name}</p>
                            <p className="text-xs text-slate-500">{r.guest_phone}</p>
                          </td>
                          <td className="py-3 px-4 tabular-nums">{r.party_size}</td>
                          <td className="py-3 px-4 tabular-nums">{tbl ? tbl.table_number : 'Unassigned'}</td>
                          <td className="py-3 px-4 text-xs tabular-nums text-slate-600 dark:text-slate-400">
                            {new Date(r.reserved_for).toLocaleString()}
                          </td>
                          <td className="py-3 px-4 text-xs font-medium capitalize">{r.status.replace('_', ' ')}</td>
                          <td className="py-3 px-4 text-right">
                            {r.status === 'confirmed' && (
                              <div className="flex justify-end gap-1.5">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => updateReservationStatus.mutate({ uuid: r.uuid, status: 'seated' })}
                                >
                                  Seat
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => updateReservationStatus.mutate({ uuid: r.uuid, status: 'no_show' })}
                                >
                                  No-Show
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => updateReservationStatus.mutate({ uuid: r.uuid, status: 'cancelled' })}
                                >
                                  Cancel
                                </Button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
