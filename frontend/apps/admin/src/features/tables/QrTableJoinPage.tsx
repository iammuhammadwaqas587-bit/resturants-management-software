import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { ApiClientError, apiRequest } from '@frontend/packages/api-client/index';
import { cacheLocalSnapshot, enqueueOfflineMutation, readLocalSnapshot } from '@frontend/packages/offline/index';
import { useLocalRealtime } from '@frontend/packages/realtime/index';
import type {
  CustomerMenuResponse,
  CustomerRequestType,
  JoinQrResponse,
  Order,
  Product,
} from '@frontend/packages/types/index';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, OfflineIndicator, PWAInstallButton, QrCodeImage } from '@frontend/packages/ui/index';
import { formatCurrency, generateIdempotencyKey } from '@frontend/packages/utilities/index';
import {
  ArrowLeft,
  Bell,
  CheckCircle2,
  ClipboardList,
  Droplets,
  Minus,
  Plus,
  Receipt,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  Trash2,
  Users,
  Utensils,
  UtensilsCrossed,
  Wifi,
} from 'lucide-react';

function escapeWifiValue(input: string): string {
  return input.replace(/([\\;,:"])/g, '\\$1');
}

function buildWifiQrPayload(ssid: string, password: string | null, securityType: 'WPA2' | 'WPA3' | 'nopass'): string {
  const safeSsid = escapeWifiValue(ssid);
  if (securityType === 'nopass' || !password) {
    return `WIFI:T:nopass;S:${safeSsid};;`;
  }
  return `WIFI:T:WPA;S:${safeSsid};P:${escapeWifiValue(password)};;`;
}

const QUICK_REQUESTS: Array<{
  type: CustomerRequestType;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { type: 'waiter', label: 'Call Waiter', icon: Bell },
  { type: 'water', label: 'Refill Water', icon: Droplets },
  { type: 'cutlery', label: 'Extra Cutlery', icon: Utensils },
  { type: 'cleaning', label: 'Table Cleanup', icon: Sparkles },
  { type: 'bill', label: 'Request Bill', icon: Receipt },
  { type: 'split_bill', label: 'Split Bill', icon: Users },
];

type CustomerTab = 'menu' | 'cart' | 'orders' | 'service';

interface CartEntry {
  key: string;
  product: Product;
  variation_id: number | null;
  variation_name: string | null;
  modifier_ids: number[];
  modifier_summary: string;
  unit_price: number;
  modifiers_total: number;
  quantity: number;
  notes: string;
}

const ORDER_STATUS_LABELS: Record<Order['status'], string> = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  preparing: 'Preparing in Kitchen',
  ready: 'Ready to Serve',
  served: 'Served',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export function QrTableJoinPage() {
  const { qrToken = '' } = useParams<{ qrToken: string }>();
  const [guestLabel, setGuestLabel] = useState('');
  const [joined, setJoined] = useState<JoinQrResponse | null>(null);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<CustomerTab>('menu');
  const [menuSearch, setMenuSearch] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | 'all'>('all');

  const [configuringProduct, setConfiguringProduct] = useState<Product | null>(null);
  const [configVariationId, setConfigVariationId] = useState<number | null>(null);
  const [configModifierIds, setConfigModifierIds] = useState<number[]>([]);
  const [configQty, setConfigQty] = useState(1);
  const [configNotes, setConfigNotes] = useState('');
  const [configError, setConfigError] = useState<string | null>(null);

  const [cart, setCart] = useState<CartEntry[]>([]);
  const [orderNotes, setOrderNotes] = useState('');
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [cartIdempotencyKey, setCartIdempotencyKey] = useState<string>(() => generateIdempotencyKey());
  const [orderFeedback, setOrderFeedback] = useState<string | null>(null);

  const [sentRequest, setSentRequest] = useState<string | null>(null);
  const [sendingType, setSendingType] = useState<CustomerRequestType | null>(null);

  const { data: menuData, isLoading: loadingMenu } = useQuery({
    queryKey: ['customer-qr-menu', qrToken],
    queryFn: async () => {
      const cacheKey = `qr_menu:${qrToken}`;
      try {
        const fresh = await apiRequest<CustomerMenuResponse>(`/api/v1/customer/menu/${encodeURIComponent(qrToken)}`);
        await cacheLocalSnapshot(cacheKey, fresh);
        return fresh;
      } catch (err) {
        if (err instanceof ApiClientError) throw err;
        const cached = await readLocalSnapshot<CustomerMenuResponse>(cacheKey);
        if (cached) return cached;
        throw err;
      }
    },
    enabled: Boolean(joined && qrToken),
  });

  const queryClient = useQueryClient();

  const {
    data: sessionOrders = [],
    isLoading: loadingOrders,
    refetch: refetchOrders,
  } = useQuery({
    queryKey: ['customer-table-orders', joined?.session.uuid],
    queryFn: async () => {
      const cacheKey = `qr_orders:${joined!.session.uuid}`;
      try {
        const fresh = await apiRequest<Order[]>('/api/v1/customer/orders', {
          headers: { 'X-Table-Session-Token': joined!.guest_token },
        });
        await cacheLocalSnapshot(cacheKey, fresh);
        return fresh;
      } catch (err) {
        if (err instanceof ApiClientError) throw err;
        const cached = await readLocalSnapshot<Order[]>(cacheKey);
        if (cached) return cached;
        throw err;
      }
    },
    enabled: Boolean(joined?.guest_token),
    refetchInterval: activeTab === 'orders' ? 10000 : false,
  });

  const guestChannels = useMemo(
    () => (joined?.session.uuid ? [`table-session.${joined.session.uuid}`] : []),
    [joined?.session.uuid]
  );

  useLocalRealtime({
    channels: guestChannels,
    guestToken: joined?.guest_token ?? null,
    enabled: Boolean(joined?.guest_token),
    onEvent: () => {
      void queryClient.invalidateQueries({ queryKey: ['customer-table-orders'] });
    },
    onReconnect: () => {
      void queryClient.invalidateQueries({ queryKey: ['customer-table-orders'] });
    },
  });

  const allCategories = useMemo(
    () => (menuData?.menus ?? []).flatMap((m) => m.categories),
    [menuData]
  );

  const currencyCode = menuData?.restaurant.currency_code ?? joined?.restaurant.currency_code ?? 'USD';

  const cartItemCount = useMemo(() => cart.reduce((sum, c) => sum + c.quantity, 0), [cart]);
  const cartSubtotal = useMemo(
    () => cart.reduce((sum, c) => sum + (c.unit_price + c.modifiers_total) * c.quantity, 0),
    [cart]
  );

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setJoining(true);
    setError(null);
    try {
      const result = await apiRequest<JoinQrResponse>(`/api/v1/table-sessions/join/${encodeURIComponent(qrToken)}`, {
        method: 'POST',
        body: JSON.stringify({ guest_label: guestLabel.trim() || undefined }),
      });
      setJoined(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to join table session.');
    } finally {
      setJoining(false);
    }
  };

  const openProductConfigurator = (product: Product) => {
    const defaultVar = product.variations.find((v) => v.is_default) ?? product.variations[0] ?? null;
    const defaultModIds = product.modifier_groups.flatMap((g) =>
      g.modifiers.filter((m) => m.is_default && m.is_available).map((m) => m.id)
    );
    setConfiguringProduct(product);
    setConfigVariationId(defaultVar?.id ?? null);
    setConfigModifierIds(defaultModIds);
    setConfigQty(1);
    setConfigNotes('');
    setConfigError(null);
  };

  const toggleModifierSelection = (groupId: number, modId: number, maxSelections: number) => {
    const product = configuringProduct;
    if (!product) return;
    const group = product.modifier_groups.find((g) => g.id === groupId);
    if (!group) return;
    const groupModIds = group.modifiers.map((m) => m.id);

    setConfigModifierIds((prev) => {
      const exists = prev.includes(modId);
      if (exists) {
        return prev.filter((id) => id !== modId);
      }
      const currentInGroup = prev.filter((id) => groupModIds.includes(id));
      if (maxSelections === 1) {
        return [...prev.filter((id) => !groupModIds.includes(id)), modId];
      }
      if (currentInGroup.length >= maxSelections) {
        return prev;
      }
      return [...prev, modId];
    });
  };

  const confirmAddToCart = () => {
    const product = configuringProduct;
    if (!product) return;

    for (const group of product.modifier_groups) {
      if (!group.is_active) continue;
      const groupModIds = group.modifiers.map((m) => m.id);
      const selectedCount = configModifierIds.filter((id) => groupModIds.includes(id)).length;
      const min = group.is_required ? Math.max(1, group.min_selections) : group.min_selections;
      if (selectedCount < min || selectedCount > group.max_selections) {
        setConfigError(`"${group.name}" requires between ${min} and ${group.max_selections} option(s).`);
        return;
      }
    }

    const variation = product.variations.find((v) => v.id === configVariationId) ?? null;
    const unitPrice = variation ? variation.price : (product.dine_in_price ?? product.base_price);

    const selectedMods = product.modifier_groups.flatMap((g) =>
      g.modifiers.filter((m) => configModifierIds.includes(m.id))
    );
    const modifiersTotal = selectedMods.reduce((sum, m) => sum + m.price_delta, 0);
    const modifierSummary = selectedMods.map((m) => m.name).join(', ');
    const sortedModKey = [...configModifierIds].sort((a, b) => a - b).join('-');
    const cleanNote = configNotes.trim();
    const key = `${product.id}:${variation?.id ?? 0}:${sortedModKey}:${cleanNote}`;

    setCart((prev) => {
      const existing = prev.find((c) => c.key === key);
      if (existing) {
        return prev.map((c) => (c.key === key ? { ...c, quantity: c.quantity + configQty } : c));
      }
      return [
        ...prev,
        {
          key,
          product,
          variation_id: variation?.id ?? null,
          variation_name: variation?.name ?? null,
          modifier_ids: [...configModifierIds],
          modifier_summary: modifierSummary,
          unit_price: unitPrice,
          modifiers_total: modifiersTotal,
          quantity: configQty,
          notes: cleanNote,
        },
      ];
    });
    setCartIdempotencyKey(generateIdempotencyKey());
    setConfiguringProduct(null);
    setOrderFeedback(`${product.name} added to your cart.`);
  };

  const handleSubmitOrder = async () => {
    if (!joined || cart.length === 0) return;
    setSubmittingOrder(true);
    setError(null);
    const payload = {
      notes: orderNotes.trim() || undefined,
      items: cart.map((entry) => ({
        product_id: entry.product.id,
        variation_id: entry.variation_id,
        quantity: entry.quantity,
        modifier_ids: entry.modifier_ids,
        notes: entry.notes || undefined,
      })),
    };
    try {
      const created = await apiRequest<Order>('/api/v1/customer/orders', {
        method: 'POST',
        headers: {
          'X-Table-Session-Token': joined.guest_token,
          'Idempotency-Key': cartIdempotencyKey,
        },
        body: JSON.stringify(payload),
      });
      setCart([]);
      setOrderNotes('');
      setCartIdempotencyKey(generateIdempotencyKey());
      setOrderFeedback(`Order ${created.order_number} sent to the kitchen.`);
      setActiveTab('orders');
      void refetchOrders();
    } catch (err) {
      if (!(err instanceof ApiClientError)) {
        await enqueueOfflineMutation({
          idempotency_key: cartIdempotencyKey,
          endpoint: '/api/v1/customer/orders',
          method: 'POST',
          label: `Table ${joined.table.table_number} order (${cart.reduce((s, c) => s + c.quantity, 0)} items)`,
          payload,
          extra_headers: { 'X-Table-Session-Token': joined.guest_token },
          requires_staff_auth: false,
        });
        setCart([]);
        setOrderNotes('');
        setCartIdempotencyKey(generateIdempotencyKey());
        setOrderFeedback('Local server momentarily unreachable — order queued in IndexedDB and will transmit automatically.');
        setActiveTab('orders');
      } else {
        setError(err.message);
      }
    } finally {
      setSubmittingOrder(false);
    }
  };

  const handleServiceRequest = async (requestType: CustomerRequestType, label: string) => {
    if (!joined) return;
    setSendingType(requestType);
    setError(null);
    try {
      await apiRequest('/api/v1/table-sessions/request', {
        method: 'POST',
        headers: {
          'X-Table-Session-Token': joined.guest_token,
        },
        body: JSON.stringify({ request_type: requestType }),
      });
      setSentRequest(`"${label}" sent to floor staff for ${joined.table.name}.`);
    } catch (err) {
      if (!(err instanceof ApiClientError)) {
        await enqueueOfflineMutation({
          endpoint: '/api/v1/table-sessions/request',
          method: 'POST',
          label: `Table ${joined.table.table_number} request: ${label}`,
          payload: { request_type: requestType },
          extra_headers: { 'X-Table-Session-Token': joined.guest_token },
          requires_staff_auth: false,
        });
        setSentRequest(`Offline mode — "${label}" queued and will alert staff once LAN reconnects.`);
      } else {
        setError(err.message);
      }
    } finally {
      setSendingType(null);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 py-6 px-4">
      <div className="max-w-2xl mx-auto space-y-5">
        <div className="flex items-center justify-between gap-2">
          <Link
            to="/tables"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-200"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Admin
          </Link>
          <div className="flex items-center gap-2">
            <PWAInstallButton compact />
            <span className="text-xs text-slate-400 whitespace-nowrap">Local LAN Dining Session</span>
          </div>
        </div>

        {!joined ? (
          <Card className="max-w-md mx-auto">
            <CardHeader>
              <CardTitle>Join Table Session</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Browse the live restaurant menu and order directly over the local WiFi server—no internet connection required.
              </p>

              {error && (
                <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}

              <form onSubmit={handleJoin} className="space-y-4">
                <div>
                  <Label htmlFor="guest-label">Your Name or Seat Label (Optional)</Label>
                  <Input
                    id="guest-label"
                    placeholder="Alex, Seat 2, etc."
                    value={guestLabel}
                    onChange={(e) => setGuestLabel(e.target.value)}
                  />
                </div>
                <Button type="submit" variant="secondary" size="lg" className="w-full" disabled={joining || !qrToken}>
                  {joining ? 'Joining Table...' : 'Open Menu & Join Table'}
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            <Card>
              <CardContent className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-xs text-slate-500">
                      {joined.restaurant.name} · {joined.branch.name}
                    </p>
                    <h1 className="text-xl font-bold tracking-tight mt-0.5">
                      {joined.table.name} ({joined.table.table_number})
                    </h1>
                    <p className="text-xs text-slate-500 mt-1">
                      Joined as {joined.guest.guest_label} {joined.guest.is_host ? '(Host)' : ''} ·{' '}
                      {joined.session.guests.length} guest{joined.session.guests.length === 1 ? '' : 's'} at table
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[11px] text-slate-500">Session Code</p>
                    <p className="font-mono text-sm font-bold tabular-nums">{joined.session.session_code}</p>
                  </div>
                </div>
              </CardContent>
            </Card>

            {error && (
              <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            {orderFeedback && (
              <div className="rounded-lg border border-green-200 dark:border-green-900 bg-green-50 dark:bg-green-950/40 px-3 py-2 text-xs text-green-800 dark:text-green-300 flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{orderFeedback}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setOrderFeedback(null)}
                  className="underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            <div className="grid grid-cols-4 gap-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1.5">
              {(
                [
                  { id: 'menu', label: 'Menu', icon: UtensilsCrossed },
                  { id: 'cart', label: `Cart (${cartItemCount})`, icon: ShoppingBag },
                  { id: 'orders', label: `Orders (${sessionOrders.length})`, icon: ClipboardList },
                  { id: 'service', label: 'Service', icon: Bell },
                ] as Array<{ id: CustomerTab; label: string; icon: React.ComponentType<{ className?: string }> }>
              ).map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {activeTab === 'menu' && (
              <div className="space-y-4">
                {configuringProduct && (
                  <Card>
                    <CardHeader className="pb-3">
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <CardTitle>{configuringProduct.name}</CardTitle>
                          {configuringProduct.description && (
                            <p className="text-xs text-slate-500 mt-1">{configuringProduct.description}</p>
                          )}
                        </div>
                        <Button variant="ghost" size="sm" onClick={() => setConfiguringProduct(null)}>
                          Close
                        </Button>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      {configError && (
                        <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                          {configError}
                        </div>
                      )}

                      {configuringProduct.variations.length > 0 && (
                        <div className="space-y-2">
                          <Label>Select Size / Option</Label>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {configuringProduct.variations.map((v) => (
                              <label
                                key={v.id}
                                className={`flex items-center justify-between p-2.5 rounded-lg border text-xs cursor-pointer ${
                                  configVariationId === v.id
                                    ? 'border-teal-600 bg-teal-50/50 dark:bg-teal-950/20'
                                    : 'border-slate-200 dark:border-slate-800'
                                }`}
                              >
                                <span className="flex items-center gap-2">
                                  <input
                                    type="radio"
                                    name="prod-variation"
                                    checked={configVariationId === v.id}
                                    onChange={() => setConfigVariationId(v.id)}
                                  />
                                  <span className="font-medium">{v.name}</span>
                                </span>
                                <span className="font-mono tabular-nums">
                                  {formatCurrency(v.price, currencyCode)}
                                </span>
                              </label>
                            ))}
                          </div>
                        </div>
                      )}

                      {configuringProduct.modifier_groups.map((group) => {
                        if (!group.is_active) return null;
                        const min = group.is_required ? Math.max(1, group.min_selections) : group.min_selections;
                        return (
                          <div key={group.id} className="space-y-2">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-semibold">{group.name}</span>
                              <span className="text-slate-500 tabular-nums">
                                {group.is_required ? 'Required' : 'Optional'} · Pick {min}–{group.max_selections}
                              </span>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {group.modifiers
                                .filter((m) => m.is_available)
                                .map((mod) => {
                                  const checked = configModifierIds.includes(mod.id);
                                  return (
                                    <label
                                      key={mod.id}
                                      className={`flex items-center justify-between p-2.5 rounded-lg border text-xs cursor-pointer ${
                                        checked
                                          ? 'border-teal-600 bg-teal-50/50 dark:bg-teal-950/20'
                                          : 'border-slate-200 dark:border-slate-800'
                                      }`}
                                    >
                                      <span className="flex items-center gap-2">
                                        <input
                                          type={group.max_selections === 1 ? 'radio' : 'checkbox'}
                                          name={`group-${group.id}`}
                                          checked={checked}
                                          onChange={() => toggleModifierSelection(group.id, mod.id, group.max_selections)}
                                        />
                                        <span>{mod.name}</span>
                                      </span>
                                      <span className="font-mono tabular-nums text-slate-500">
                                        {mod.price_delta > 0 ? `+${formatCurrency(mod.price_delta, currencyCode)}` : 'Included'}
                                      </span>
                                    </label>
                                  );
                                })}
                            </div>
                          </div>
                        );
                      })}

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                        <div className="sm:col-span-2">
                          <Label htmlFor="item-note">Kitchen Instructions (Optional)</Label>
                          <Input
                            id="item-note"
                            placeholder="No onions, sauce on the side..."
                            value={configNotes}
                            onChange={(e) => setConfigNotes(e.target.value)}
                          />
                        </div>
                        <div className="flex items-center justify-between border border-slate-200 dark:border-slate-800 rounded-lg h-10 px-2">
                          <button
                            type="button"
                            aria-label="Decrease quantity"
                            onClick={() => setConfigQty((q) => Math.max(1, q - 1))}
                            className="p-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                          >
                            <Minus className="h-4 w-4" />
                          </button>
                          <span className="text-sm font-semibold tabular-nums">{configQty}</span>
                          <button
                            type="button"
                            aria-label="Increase quantity"
                            onClick={() => setConfigQty((q) => Math.min(99, q + 1))}
                            className="p-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      <div className="flex justify-end gap-2 pt-2">
                        <Button variant="outline" onClick={() => setConfiguringProduct(null)}>
                          Cancel
                        </Button>
                        <Button variant="secondary" onClick={confirmAddToCart}>
                          Add to Cart
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                )}

                <div className="flex flex-col sm:flex-row gap-3">
                  <Input
                    placeholder="Search dishes, drinks, dietary tags..."
                    value={menuSearch}
                    onChange={(e) => setMenuSearch(e.target.value)}
                  />
                </div>

                {allCategories.length > 0 && (
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    <button
                      type="button"
                      onClick={() => setSelectedCategoryId('all')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border whitespace-nowrap shrink-0 cursor-pointer ${
                        selectedCategoryId === 'all'
                          ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      All Categories
                    </button>
                    {allCategories.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedCategoryId(cat.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border whitespace-nowrap shrink-0 cursor-pointer ${
                          selectedCategoryId === cat.id
                            ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {cat.name}
                      </button>
                    ))}
                  </div>
                )}

                {loadingMenu ? (
                  <Card>
                    <CardContent className="p-6 text-sm text-slate-500">Loading restaurant menu...</CardContent>
                  </Card>
                ) : allCategories.length === 0 ? (
                  <Card>
                    <CardContent className="p-8 text-center text-sm text-slate-500">
                      No active menu items are published yet. Ask staff to publish a menu in Menu & Catalog.
                    </CardContent>
                  </Card>
                ) : (
                  allCategories
                    .filter((c) => selectedCategoryId === 'all' || c.id === selectedCategoryId)
                    .map((cat) => {
                      const query = menuSearch.trim().toLowerCase();
                      const filteredProducts = cat.products.filter(
                        (p) =>
                          !query ||
                          p.name.toLowerCase().includes(query) ||
                          (p.description?.toLowerCase().includes(query) ?? false) ||
                          p.dietary_tags.some((t) => t.toLowerCase().includes(query))
                      );
                      if (filteredProducts.length === 0) return null;

                      return (
                        <div key={cat.id} className="space-y-2.5">
                          <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200">{cat.name}</h2>
                          <div className="space-y-2.5">
                            {filteredProducts.map((product) => {
                              const displayPrice = product.dine_in_price ?? product.base_price;
                              return (
                                <Card key={product.id}>
                                  <CardContent className="p-4 flex items-start justify-between gap-4">
                                    <div className="flex items-start gap-3 min-w-0">
                                      {product.image_data_url && (
                                        <img
                                          src={product.image_data_url}
                                          alt={product.name}
                                          className="h-16 w-16 rounded-lg object-cover shrink-0 border border-slate-200 dark:border-slate-800"
                                        />
                                      )}
                                      <div className="min-w-0 space-y-1">
                                        <p className="font-semibold text-sm">{product.name}</p>
                                        {product.description && (
                                          <p className="text-xs text-slate-500 line-clamp-2">{product.description}</p>
                                        )}
                                        <p className="text-[11px] text-slate-500">
                                          {[
                                            product.prep_time_minutes ? `${product.prep_time_minutes}m prep` : null,
                                            product.dietary_tags.length > 0 ? product.dietary_tags.join(' · ') : null,
                                            product.allergens.length > 0
                                              ? `Contains: ${product.allergens.map((a) => a.name).join(', ')}`
                                              : null,
                                          ]
                                            .filter(Boolean)
                                            .join(' · ')}
                                        </p>
                                      </div>
                                    </div>

                                    <div className="flex flex-col items-end gap-2 shrink-0">
                                      <span className="font-semibold text-sm tabular-nums">
                                        {formatCurrency(displayPrice, currencyCode)}
                                      </span>
                                      {product.is_sold_out ? (
                                        <span className="text-xs font-medium text-red-600">Sold Out</span>
                                      ) : (
                                        <Button
                                          variant="secondary"
                                          size="sm"
                                          onClick={() => openProductConfigurator(product)}
                                        >
                                          <Plus className="h-3.5 w-3.5" />
                                          Add
                                        </Button>
                                      )}
                                    </div>
                                  </CardContent>
                                </Card>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })
                )}
              </div>
            )}

            {activeTab === 'cart' && (
              <Card>
                <CardHeader>
                  <CardTitle>Your Order Cart</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  {cart.length === 0 ? (
                    <div className="py-6 text-center space-y-3">
                      <p className="text-sm text-slate-500">Your cart is currently empty.</p>
                      <Button variant="outline" size="sm" onClick={() => setActiveTab('menu')}>
                        Browse Menu
                      </Button>
                    </div>
                  ) : (
                    <>
                      <div className="divide-y divide-slate-100 dark:divide-slate-800">
                        {cart.map((entry) => (
                          <div key={entry.key} className="py-3 flex items-start justify-between gap-3">
                            <div className="min-w-0 space-y-0.5">
                              <p className="text-sm font-medium">
                                {entry.product.name}
                                {entry.variation_name ? ` (${entry.variation_name})` : ''}
                              </p>
                              {entry.modifier_summary && (
                                <p className="text-xs text-slate-500">{entry.modifier_summary}</p>
                              )}
                              {entry.notes && <p className="text-xs text-slate-400 italic">Note: {entry.notes}</p>}
                            </div>

                            <div className="flex items-center gap-3 shrink-0">
                              <div className="flex items-center gap-1.5 border border-slate-200 dark:border-slate-800 rounded-lg px-1.5 h-8">
                                <button
                                  type="button"
                                  aria-label="Decrease item quantity"
                                  onClick={() => {
                                    setCartIdempotencyKey(generateIdempotencyKey());
                                    setCart((prev) =>
                                      prev
                                        .map((c) => (c.key === entry.key ? { ...c, quantity: c.quantity - 1 } : c))
                                        .filter((c) => c.quantity > 0)
                                    );
                                  }}
                                  className="p-0.5 cursor-pointer"
                                >
                                  <Minus className="h-3.5 w-3.5" />
                                </button>
                                <span className="text-xs font-semibold tabular-nums px-1">{entry.quantity}</span>
                                <button
                                  type="button"
                                  aria-label="Increase item quantity"
                                  onClick={() => {
                                    setCartIdempotencyKey(generateIdempotencyKey());
                                    setCart((prev) =>
                                      prev.map((c) => (c.key === entry.key ? { ...c, quantity: c.quantity + 1 } : c))
                                    );
                                  }}
                                  className="p-0.5 cursor-pointer"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                </button>
                              </div>

                              <span className="text-sm font-semibold tabular-nums w-20 text-right">
                                {formatCurrency(
                                  (entry.unit_price + entry.modifiers_total) * entry.quantity,
                                  currencyCode
                                )}
                              </span>

                              <button
                                type="button"
                                aria-label="Remove item"
                                onClick={() => {
                                  setCartIdempotencyKey(generateIdempotencyKey());
                                  setCart((prev) => prev.filter((c) => c.key !== entry.key));
                                }}
                                className="text-slate-400 hover:text-red-600 cursor-pointer"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>

                      <div>
                        <Label htmlFor="order-notes">Table / Order Note (Optional)</Label>
                        <Input
                          id="order-notes"
                          placeholder="Serve starters together, allergy reminder..."
                          value={orderNotes}
                          onChange={(e) => setOrderNotes(e.target.value)}
                        />
                      </div>

                      <div className="border-t border-slate-200 dark:border-slate-800 pt-3 flex items-center justify-between text-sm">
                        <span className="text-slate-600 dark:text-slate-400">
                          Estimated Items Subtotal (final tax calculated on server)
                        </span>
                        <span className="font-bold tabular-nums">{formatCurrency(cartSubtotal, currencyCode)}</span>
                      </div>

                      <Button
                        variant="secondary"
                        size="lg"
                        className="w-full"
                        disabled={submittingOrder}
                        onClick={() => void handleSubmitOrder()}
                      >
                        {submittingOrder ? 'Sending to Kitchen...' : 'Place Order'}
                      </Button>
                    </>
                  )}
                </CardContent>
              </Card>
            )}

            {activeTab === 'orders' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs text-slate-500">Shared order feed for all guests at {joined.table.name}</p>
                  <Button variant="outline" size="sm" onClick={() => void refetchOrders()}>
                    <RefreshCw className="h-3.5 w-3.5" />
                    Refresh
                  </Button>
                </div>

                {loadingOrders ? (
                  <Card>
                    <CardContent className="p-6 text-sm text-slate-500">Loading table orders...</CardContent>
                  </Card>
                ) : sessionOrders.length === 0 ? (
                  <Card>
                    <CardContent className="p-8 text-center text-sm text-slate-500">
                      No orders have been placed for this table session yet.
                    </CardContent>
                  </Card>
                ) : (
                  sessionOrders.map((order) => (
                    <Card key={order.uuid}>
                      <CardContent className="p-5 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-mono text-sm font-bold tabular-nums">{order.order_number}</p>
                            <p className="text-xs text-slate-500">
                              Placed by {order.customer_name || 'Guest'} · {new Date(order.created_at).toLocaleTimeString()}
                            </p>
                          </div>
                          <span className="text-xs font-semibold text-teal-700 dark:text-teal-400">
                            {ORDER_STATUS_LABELS[order.status]}
                          </span>
                        </div>

                        <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                          {order.items.map((item) => (
                            <div key={item.id} className="py-2 flex items-start justify-between gap-2">
                              <div>
                                <p className={item.status === 'cancelled' ? 'line-through text-slate-400' : 'font-medium'}>
                                  {item.quantity}x {item.product_name}
                                  {item.variation_name ? ` (${item.variation_name})` : ''}
                                </p>
                                {item.modifiers.length > 0 && (
                                  <p className="text-slate-500">
                                    {item.modifiers.map((m) => m.modifier_name).join(', ')}
                                  </p>
                                )}
                              </div>
                              <span className="font-mono tabular-nums">
                                {item.status === 'cancelled'
                                  ? 'Cancelled'
                                  : formatCurrency(item.line_total, order.currency_code)}
                              </span>
                            </div>
                          ))}
                        </div>

                        <div className="border-t border-slate-200 dark:border-slate-800 pt-2.5 text-xs space-y-1">
                          <div className="flex justify-between text-slate-500">
                            <span>Subtotal</span>
                            <span className="tabular-nums">{formatCurrency(order.subtotal, order.currency_code)}</span>
                          </div>
                          <div className="flex justify-between text-slate-500">
                            <span>Tax</span>
                            <span className="tabular-nums">{formatCurrency(order.tax_total, order.currency_code)}</span>
                          </div>
                          {order.service_charge_total > 0 && (
                            <div className="flex justify-between text-slate-500">
                              <span>Service Charge</span>
                              <span className="tabular-nums">
                                {formatCurrency(order.service_charge_total, order.currency_code)}
                              </span>
                            </div>
                          )}
                          <div className="flex justify-between text-sm font-bold pt-1">
                            <span>Grand Total</span>
                            <span className="tabular-nums">{formatCurrency(order.grand_total, order.currency_code)}</span>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  ))
                )}
              </div>
            )}

            {activeTab === 'service' && (
              <div className="space-y-4">
                {sentRequest && (
                  <div className="rounded-lg border border-green-200 dark:border-green-900 bg-green-50 dark:bg-green-950/40 px-3 py-2 text-xs text-green-800 dark:text-green-300 flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>{sentRequest}</span>
                  </div>
                )}

                <Card>
                  <CardHeader>
                    <CardTitle>Table Assistance & Requests</CardTitle>
                  </CardHeader>
                  <CardContent className="grid grid-cols-2 gap-2.5">
                    {QUICK_REQUESTS.map((item) => {
                      const Icon = item.icon;
                      return (
                        <Button
                          key={item.type}
                          variant="outline"
                          size="md"
                          className="justify-start"
                          disabled={sendingType !== null}
                          onClick={() => void handleServiceRequest(item.type, item.label)}
                        >
                          <Icon className="h-4 w-4 text-teal-600 shrink-0" />
                          <span>{sendingType === item.type ? 'Sending...' : item.label}</span>
                        </Button>
                      );
                    })}
                  </CardContent>
                </Card>

                {joined.wifi && (
                  <Card>
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2">
                        <Wifi className="h-4 w-4 text-teal-600" />
                        <span>Guest WiFi</span>
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="flex items-center gap-4">
                      <QrCodeImage
                        value={buildWifiQrPayload(joined.wifi.ssid, joined.wifi.password, joined.wifi.security_type)}
                        size={96}
                        alt={`WiFi QR for ${joined.wifi.ssid}`}
                      />
                      <div className="text-xs space-y-1 min-w-0">
                        <p className="font-semibold truncate">{joined.wifi.ssid}</p>
                        <p className="text-slate-500">
                          {joined.wifi.security_type === 'nopass'
                            ? 'Open Network'
                            : `Password: ${joined.wifi.password || 'None'}`}
                        </p>
                        <p className="text-slate-400">Scan QR to connect automatically</p>
                      </div>
                    </CardContent>
                  </Card>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      <OfflineIndicator />
    </div>
  );
}
