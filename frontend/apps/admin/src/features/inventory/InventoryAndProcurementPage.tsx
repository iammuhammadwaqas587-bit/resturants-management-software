import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@frontend/packages/api-client/index';
import { useAuth, useCan } from '@frontend/packages/authentication/index';
import type {
  GoodsReceipt,
  Ingredient,
  IngredientCategory,
  MeasurementUnit,
  Product,
  PurchaseOrder,
  Recipe,
  StockMovement,
  StockMovementType,
  Supplier,
  WastageLog,
  WastageReason,
} from '@frontend/packages/types/index';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Select } from '@frontend/packages/ui/index';
import { formatCurrency, formatTimestamp } from '@frontend/packages/utilities/index';
import {
  AlertTriangle,
  ArrowDownUp,
  CheckCircle2,
  ClipboardCheck,
  Package,
  Plus,
  Search,
  Trash2,
  Truck,
  Utensils,
} from 'lucide-react';

type InventoryTab = 'ingredients' | 'recipes' | 'procurement' | 'wastage' | 'ledger';

const CATEGORY_LABELS: Record<IngredientCategory, string> = {
  produce: 'Produce',
  meat: 'Meat & Poultry',
  dairy: 'Dairy',
  dry_goods: 'Dry Goods',
  beverage: 'Beverage',
  packaging: 'Packaging',
  other: 'Other',
};

const UNIT_OPTIONS: MeasurementUnit[] = ['kg', 'g', 'l', 'ml', 'pcs'];

const WASTAGE_LABELS: Record<WastageReason, string> = {
  spoiled: 'Spoiled',
  expired: 'Expired',
  spill: 'Spill / Dropped',
  prep_trim: 'Prep Trim',
  burnt: 'Burnt in Kitchen',
  other: 'Other',
};

const MOVEMENT_LABELS: Record<StockMovementType, string> = {
  opening_balance: 'Opening Balance',
  purchase_receipt: 'Purchase Receipt (GRN)',
  order_deduction: 'Order Deduction',
  order_void_return: 'Order Void Return',
  adjustment_in: 'Manual Stock In',
  adjustment_out: 'Manual Stock Out',
  wastage: 'Wastage Deduction',
};

function convertUnitsPreview(qty: number, fromUnit: MeasurementUnit, toUnit: MeasurementUnit): number {
  if (fromUnit === toUnit) return qty;
  if (fromUnit === 'g' && toUnit === 'kg') return qty / 1000;
  if (fromUnit === 'kg' && toUnit === 'g') return qty * 1000;
  if (fromUnit === 'ml' && toUnit === 'l') return qty / 1000;
  if (fromUnit === 'l' && toUnit === 'ml') return qty * 1000;
  return qty;
}

export function InventoryAndProcurementPage() {
  const { restaurant, user } = useAuth();
  const canManage = useCan('inventory.manage');
  const queryClient = useQueryClient();
  const currency = restaurant?.currency_code ?? 'USD';
  const timezone = restaurant?.timezone ?? 'UTC';
  const branches = restaurant?.branches ?? [];
  const [selectedBranchId, setSelectedBranchId] = useState<number>(
    user?.default_branch_id ?? branches[0]?.id ?? 1
  );

  const [activeTab, setActiveTab] = useState<InventoryTab>('ingredients');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; message: string } | null>(null);

  // Ingredients filters & forms
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [alertOnly, setAlertOnly] = useState(false);
  const [showAddIngredient, setShowAddIngredient] = useState(false);
  const [ingForm, setIngForm] = useState({
    name: '',
    sku: '',
    category: 'produce' as IngredientCategory,
    base_unit: 'kg' as MeasurementUnit,
    current_stock: '0',
    par_level: '10',
    reorder_point: '2',
    unit_cost: '0.00',
  });

  const [adjustingIng, setAdjustingIng] = useState<Ingredient | null>(null);
  const [adjustForm, setAdjustForm] = useState({
    adjustment_type: 'adjustment_in' as 'adjustment_in' | 'adjustment_out',
    quantity: '',
    notes: '',
  });

  // Recipes BOM builder state
  const [recipeForm, setRecipeForm] = useState<{
    product_id: string;
    yield_quantity: string;
    notes: string;
    items: Array<{ ingredient_id: string; quantity_required: string; unit: MeasurementUnit; wastage_factor_pct: string }>;
  }>({
    product_id: '',
    yield_quantity: '1',
    notes: '',
    items: [{ ingredient_id: '', quantity_required: '1', unit: 'g', wastage_factor_pct: '0' }],
  });

  // Procurement state
  const [showAddSupplier, setShowAddSupplier] = useState(false);
  const [supplierForm, setSupplierForm] = useState({
    name: '',
    contact_name: '',
    phone: '',
    email: '',
    address: '',
    payment_terms: 'Net 15',
  });
  const [showCreatePo, setShowCreatePo] = useState(false);
  const [poForm, setPoForm] = useState<{
    supplier_id: string;
    expected_date: string;
    tax_total: string;
    notes: string;
    submit_now: boolean;
    items: Array<{ ingredient_id: string; quantity_ordered: string; unit_cost: string }>;
  }>({
    supplier_id: '',
    expected_date: '',
    tax_total: '0',
    notes: '',
    submit_now: true,
    items: [{ ingredient_id: '', quantity_ordered: '10', unit_cost: '0' }],
  });

  const [receivingPo, setReceivingPo] = useState<PurchaseOrder | null>(null);
  const [grnForm, setGrnForm] = useState<{
    supplier_invoice_number: string;
    notes: string;
    lines: Record<number, { quantity_received: string; unit_cost: string; batch_number: string; expiry_date: string }>;
  }>({
    supplier_invoice_number: '',
    notes: '',
    lines: {},
  });

  // Wastage form state
  const [wastageForm, setWastageForm] = useState({
    ingredient_id: '',
    quantity: '',
    reason: 'spoiled' as WastageReason,
    notes: '',
  });

  // Ledger filter
  const [ledgerIngredientId, setLedgerIngredientId] = useState<string>('all');

  const invalidateInventory = () => {
    void queryClient.invalidateQueries({ queryKey: ['inventory-ingredients'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory-recipes'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory-movements'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory-wastage'] });
    void queryClient.invalidateQueries({ queryKey: ['procurement-suppliers'] });
    void queryClient.invalidateQueries({ queryKey: ['procurement-pos'] });
    void queryClient.invalidateQueries({ queryKey: ['procurement-grns'] });
  };

  const { data: ingredients = [], isLoading: loadingIngredients } = useQuery({
    queryKey: ['inventory-ingredients', selectedBranchId],
    queryFn: () => apiRequest<Ingredient[]>(`/api/v1/inventory/ingredients?branch_id=${selectedBranchId}`),
  });

  const { data: products = [] } = useQuery({
    queryKey: ['products-list'],
    queryFn: () => apiRequest<Product[]>('/api/v1/products'),
  });

  const { data: recipes = [] } = useQuery({
    queryKey: ['inventory-recipes'],
    queryFn: () => apiRequest<Recipe[]>('/api/v1/inventory/recipes'),
  });

  const { data: movements = [] } = useQuery({
    queryKey: ['inventory-movements', selectedBranchId, ledgerIngredientId],
    queryFn: () =>
      apiRequest<StockMovement[]>(
        `/api/v1/inventory/movements?branch_id=${selectedBranchId}${
          ledgerIngredientId !== 'all' ? `&ingredient_id=${ledgerIngredientId}` : ''
        }`
      ),
  });

  const { data: wastageLogs = [] } = useQuery({
    queryKey: ['inventory-wastage', selectedBranchId],
    queryFn: () => apiRequest<WastageLog[]>(`/api/v1/inventory/wastage?branch_id=${selectedBranchId}`),
  });

  const { data: suppliers = [] } = useQuery({
    queryKey: ['procurement-suppliers'],
    queryFn: () => apiRequest<Supplier[]>('/api/v1/procurement/suppliers'),
  });

  const { data: purchaseOrders = [] } = useQuery({
    queryKey: ['procurement-pos', selectedBranchId],
    queryFn: () => apiRequest<PurchaseOrder[]>(`/api/v1/procurement/purchase-orders?branch_id=${selectedBranchId}`),
  });

  const { data: goodsReceipts = [] } = useQuery({
    queryKey: ['procurement-grns', selectedBranchId],
    queryFn: () => apiRequest<GoodsReceipt[]>(`/api/v1/procurement/goods-receipts?branch_id=${selectedBranchId}`),
  });

  const createIngredientMutation = useMutation({
    mutationFn: () =>
      apiRequest<Ingredient>('/api/v1/inventory/ingredients', {
        method: 'POST',
        body: JSON.stringify({
          branch_id: selectedBranchId,
          name: ingForm.name,
          sku: ingForm.sku,
          category: ingForm.category,
          base_unit: ingForm.base_unit,
          current_stock: Number(ingForm.current_stock || 0),
          par_level: Number(ingForm.par_level || 0),
          reorder_point: Number(ingForm.reorder_point || 0),
          unit_cost: Number(ingForm.unit_cost || 0),
        }),
      }),
    onSuccess: (created) => {
      setFeedback({ type: 'ok', message: `Ingredient ${created.name} (${created.sku}) added to branch stock.` });
      setShowAddIngredient(false);
      setIngForm({
        name: '',
        sku: '',
        category: 'produce',
        base_unit: 'kg',
        current_stock: '0',
        par_level: '10',
        reorder_point: '2',
        unit_cost: '0.00',
      });
      invalidateInventory();
    },
    onError: (err: Error) => setFeedback({ type: 'err', message: err.message }),
  });

  const adjustStockMutation = useMutation({
    mutationFn: () => {
      if (!adjustingIng) throw new Error('No ingredient selected');
      return apiRequest(`/api/v1/inventory/ingredients/${adjustingIng.uuid}/adjust`, {
        method: 'POST',
        body: JSON.stringify({
          adjustment_type: adjustForm.adjustment_type,
          quantity: Number(adjustForm.quantity),
          notes: adjustForm.notes,
        }),
      });
    },
    onSuccess: () => {
      setFeedback({ type: 'ok', message: `Stock adjustment recorded for ${adjustingIng?.name}.` });
      setAdjustingIng(null);
      setAdjustForm({ adjustment_type: 'adjustment_in', quantity: '', notes: '' });
      invalidateInventory();
    },
    onError: (err: Error) => setFeedback({ type: 'err', message: err.message }),
  });

  const saveRecipeMutation = useMutation({
    mutationFn: () =>
      apiRequest<Recipe>('/api/v1/inventory/recipes', {
        method: 'POST',
        body: JSON.stringify({
          product_id: Number(recipeForm.product_id),
          yield_quantity: Number(recipeForm.yield_quantity || 1),
          notes: recipeForm.notes || null,
          items: recipeForm.items.map((it) => ({
            ingredient_id: Number(it.ingredient_id),
            quantity_required: Number(it.quantity_required),
            unit: it.unit,
            wastage_factor_pct: Number(it.wastage_factor_pct || 0),
          })),
        }),
      }),
    onSuccess: (saved) => {
      setFeedback({
        type: 'ok',
        message: `Recipe saved for ${saved.product_name ?? 'product'} · Unit cost ${formatCurrency(saved.estimated_cost, currency)}.`,
      });
      invalidateInventory();
    },
    onError: (err: Error) => setFeedback({ type: 'err', message: err.message }),
  });

  const createSupplierMutation = useMutation({
    mutationFn: () =>
      apiRequest<Supplier>('/api/v1/procurement/suppliers', {
        method: 'POST',
        body: JSON.stringify(supplierForm),
      }),
    onSuccess: (created) => {
      setFeedback({ type: 'ok', message: `Supplier ${created.name} added.` });
      setShowAddSupplier(false);
      setSupplierForm({ name: '', contact_name: '', phone: '', email: '', address: '', payment_terms: 'Net 15' });
      invalidateInventory();
    },
    onError: (err: Error) => setFeedback({ type: 'err', message: err.message }),
  });

  const createPoMutation = useMutation({
    mutationFn: () =>
      apiRequest<PurchaseOrder>('/api/v1/procurement/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({
          branch_id: selectedBranchId,
          supplier_id: Number(poForm.supplier_id),
          expected_date: poForm.expected_date || null,
          tax_total: Number(poForm.tax_total || 0),
          notes: poForm.notes || null,
          submit_now: poForm.submit_now,
          items: poForm.items.map((it) => ({
            ingredient_id: Number(it.ingredient_id),
            quantity_ordered: Number(it.quantity_ordered),
            unit_cost: Number(it.unit_cost),
          })),
        }),
      }),
    onSuccess: (created) => {
      setFeedback({ type: 'ok', message: `Purchase Order ${created.po_number} created.` });
      setShowCreatePo(false);
      setPoForm({
        supplier_id: '',
        expected_date: '',
        tax_total: '0',
        notes: '',
        submit_now: true,
        items: [{ ingredient_id: '', quantity_ordered: '10', unit_cost: '0' }],
      });
      invalidateInventory();
    },
    onError: (err: Error) => setFeedback({ type: 'err', message: err.message }),
  });

  const updatePoStatusMutation = useMutation({
    mutationFn: ({ uuid, status }: { uuid: string; status: 'ordered' | 'cancelled' }) =>
      apiRequest<PurchaseOrder>(`/api/v1/procurement/purchase-orders/${uuid}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: (updated) => {
      setFeedback({ type: 'ok', message: `PO ${updated.po_number} updated to ${updated.status}.` });
      invalidateInventory();
    },
    onError: (err: Error) => setFeedback({ type: 'err', message: err.message }),
  });

  const receiveGrnMutation = useMutation({
    mutationFn: () => {
      if (!receivingPo) throw new Error('No PO selected');
      const items = Object.entries(grnForm.lines)
        .map(([poItemId, val]) => ({
          purchase_order_item_id: Number(poItemId),
          quantity_received: Number(val.quantity_received || 0),
          unit_cost: val.unit_cost !== '' ? Number(val.unit_cost) : undefined,
          batch_number: val.batch_number || null,
          expiry_date: val.expiry_date || null,
        }))
        .filter((row) => row.quantity_received > 0);
      if (items.length === 0) {
        throw new Error('Enter at least one received quantity greater than zero.');
      }
      return apiRequest<{ goods_receipt: GoodsReceipt; purchase_order: PurchaseOrder }>(
        `/api/v1/procurement/purchase-orders/${receivingPo.uuid}/receive`,
        {
          method: 'POST',
          body: JSON.stringify({
            supplier_invoice_number: grnForm.supplier_invoice_number || null,
            notes: grnForm.notes || null,
            items,
          }),
        }
      );
    },
    onSuccess: (data) => {
      setFeedback({
        type: 'ok',
        message: `Posted ${data.goods_receipt.grn_number} against ${data.purchase_order.po_number}. Stock and moving-average cost updated.`,
      });
      setReceivingPo(null);
      setGrnForm({ supplier_invoice_number: '', notes: '', lines: {} });
      invalidateInventory();
    },
    onError: (err: Error) => setFeedback({ type: 'err', message: err.message }),
  });

  const logWastageMutation = useMutation({
    mutationFn: () =>
      apiRequest<WastageLog>('/api/v1/inventory/wastage', {
        method: 'POST',
        body: JSON.stringify({
          ingredient_id: Number(wastageForm.ingredient_id),
          quantity: Number(wastageForm.quantity),
          reason: wastageForm.reason,
          notes: wastageForm.notes || null,
        }),
      }),
    onSuccess: (logged) => {
      setFeedback({
        type: 'ok',
        message: `Wastage logged (${formatCurrency(logged.estimated_cost, currency)} estimated loss). Stock ledger updated.`,
      });
      setWastageForm({ ingredient_id: '', quantity: '', reason: 'spoiled', notes: '' });
      invalidateInventory();
    },
    onError: (err: Error) => setFeedback({ type: 'err', message: err.message }),
  });

  const filteredIngredients = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ingredients.filter((ing) => {
      if (categoryFilter !== 'all' && ing.category !== categoryFilter) return false;
      if (alertOnly && ing.stock_status === 'in_stock') return false;
      if (q && !ing.name.toLowerCase().includes(q) && !ing.sku.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [ingredients, search, categoryFilter, alertOnly]);

  const kpis = useMemo(() => {
    const totalSkus = ingredients.length;
    const lowOrOut = ingredients.filter(
      (i) => i.stock_status === 'low_stock' || i.stock_status === 'out_of_stock'
    ).length;
    const stockValuation = ingredients.reduce(
      (sum, i) => sum + (i.stock_value ?? Math.max(0, i.current_stock) * i.unit_cost),
      0
    );
    const openPos = purchaseOrders.filter(
      (p) => p.status === 'draft' || p.status === 'ordered' || p.status === 'partially_received'
    ).length;
    return { totalSkus, lowOrOut, stockValuation, openPos };
  }, [ingredients, purchaseOrders]);

  const recipeLiveCostPreview = useMemo(() => {
    const prod = products.find((p) => p.id === Number(recipeForm.product_id));
    const yieldQty = Math.max(0.001, Number(recipeForm.yield_quantity || 1));
    let total = 0;
    for (const row of recipeForm.items) {
      const ing = ingredients.find((i) => i.id === Number(row.ingredient_id));
      const qty = Number(row.quantity_required || 0);
      if (!ing || !(qty > 0)) continue;
      const wastage = 1 + Number(row.wastage_factor_pct || 0) / 100;
      const converted = convertUnitsPreview(qty * wastage, row.unit, ing.base_unit);
      total += (converted * ing.unit_cost) / yieldQty;
    }
    const selling = Number(prod?.base_price ?? 0);
    const margin = selling > 0 ? ((selling - total) / selling) * 100 : 0;
    return { cost: total, selling, margin };
  }, [recipeForm, ingredients, products]);

  const startReceivingPo = (po: PurchaseOrder) => {
    const lines: Record<
      number,
      { quantity_received: string; unit_cost: string; batch_number: string; expiry_date: string }
    > = {};
    for (const item of po.items) {
      const remaining = Math.max(0, Number((item.quantity_ordered - item.quantity_received).toFixed(4)));
      lines[item.id] = {
        quantity_received: String(remaining),
        unit_cost: String(item.unit_cost),
        batch_number: '',
        expiry_date: '',
      };
    }
    setReceivingPo(po);
    setGrnForm({ supplier_invoice_number: '', notes: '', lines });
  };

  const loadRecipeForEdit = (recipe: Recipe) => {
    setRecipeForm({
      product_id: String(recipe.product_id),
      yield_quantity: String(recipe.yield_quantity),
      notes: recipe.notes ?? '',
      items: recipe.items.map((it) => ({
        ingredient_id: String(it.ingredient_id),
        quantity_required: String(it.quantity_required),
        unit: it.unit,
        wastage_factor_pct: String(it.wastage_factor_pct),
      })),
    });
    setActiveTab('recipes');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Inventory, Recipes &amp; Procurement</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Ingredient ledger, recipe bill-of-materials costing, supplier purchase orders, and automatic order stock deduction.
          </p>
        </div>

        {branches.length > 1 && (
          <div className="w-full sm:w-56">
            <Label htmlFor="inv-branch">Active Branch</Label>
            <Select
              id="inv-branch"
              value={String(selectedBranchId)}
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

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm flex items-center justify-between gap-4 ${
            feedback.type === 'ok'
              ? 'border-teal-200 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200'
              : 'border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-medium underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Tracked Ingredients</p>
            <p className="text-2xl font-bold tabular-nums mt-1">{kpis.totalSkus}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Low / Out of Stock Alerts</p>
            <p
              className={`text-2xl font-bold tabular-nums mt-1 ${
                kpis.lowOrOut > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {kpis.lowOrOut}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Stock Valuation</p>
            <p className="text-2xl font-bold tabular-nums mt-1">{formatCurrency(kpis.stockValuation, currency)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Open Purchase Orders</p>
            <p className="text-2xl font-bold tabular-nums mt-1">{kpis.openPos}</p>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {(
          [
            { id: 'ingredients', label: 'Ingredients & Stock', icon: Package },
            { id: 'recipes', label: 'Recipes & Costing', icon: Utensils },
            { id: 'procurement', label: 'Suppliers & Purchase Orders', icon: Truck },
            { id: 'wastage', label: 'Wastage Log', icon: AlertTriangle },
            { id: 'ledger', label: 'Stock Movement Ledger', icon: ArrowDownUp },
          ] as Array<{ id: InventoryTab; label: string; icon: React.ComponentType<{ className?: string }> }>
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <Button
              key={tab.id}
              variant={active ? 'primary' : 'outline'}
              size="sm"
              onClick={() => setActiveTab(tab.id)}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{tab.label}</span>
            </Button>
          );
        })}
      </div>

      {activeTab === 'ingredients' && (
        <div className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 flex-1">
              <div className="relative w-full sm:w-64">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search ingredient or SKU..."
                  className="pl-9"
                />
              </div>
              <div className="w-44">
                <Select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                  <option value="all">All Categories</option>
                  {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </Select>
              </div>
              <Button
                variant={alertOnly ? 'secondary' : 'outline'}
                size="sm"
                onClick={() => setAlertOnly((v) => !v)}
              >
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{alertOnly ? 'Showing Low / Out Only' : 'Filter Low Stock'}</span>
              </Button>
            </div>

            {canManage && (
              <Button size="sm" onClick={() => setShowAddIngredient((v) => !v)}>
                <Plus className="h-4 w-4 shrink-0" />
                <span>{showAddIngredient ? 'Cancel New Ingredient' : 'Add Ingredient'}</span>
              </Button>
            )}
          </div>

          {showAddIngredient && canManage && (
            <Card>
              <CardHeader>
                <CardTitle>Register New Ingredient SKU</CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    createIngredientMutation.mutate();
                  }}
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
                >
                  <div>
                    <Label htmlFor="ing-name">Ingredient Name</Label>
                    <Input
                      id="ing-name"
                      required
                      value={ingForm.name}
                      onChange={(e) => setIngForm({ ...ingForm, name: e.target.value })}
                      placeholder="Fresh Salmon Fillet"
                    />
                  </div>
                  <div>
                    <Label htmlFor="ing-sku">SKU Code</Label>
                    <Input
                      id="ing-sku"
                      required
                      value={ingForm.sku}
                      onChange={(e) => setIngForm({ ...ingForm, sku: e.target.value.toUpperCase() })}
                      placeholder="ING-SALM-01"
                    />
                  </div>
                  <div>
                    <Label htmlFor="ing-cat">Category</Label>
                    <Select
                      id="ing-cat"
                      value={ingForm.category}
                      onChange={(e) => setIngForm({ ...ingForm, category: e.target.value as IngredientCategory })}
                    >
                      {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="ing-unit">Base Tracking Unit</Label>
                    <Select
                      id="ing-unit"
                      value={ingForm.base_unit}
                      onChange={(e) => setIngForm({ ...ingForm, base_unit: e.target.value as MeasurementUnit })}
                    >
                      {UNIT_OPTIONS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="ing-stock">Opening Stock</Label>
                    <Input
                      id="ing-stock"
                      type="number"
                      step="0.001"
                      min="0"
                      value={ingForm.current_stock}
                      onChange={(e) => setIngForm({ ...ingForm, current_stock: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="ing-reorder">Reorder Alert Threshold</Label>
                    <Input
                      id="ing-reorder"
                      type="number"
                      step="0.001"
                      min="0"
                      value={ingForm.reorder_point}
                      onChange={(e) => setIngForm({ ...ingForm, reorder_point: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="ing-par">Target Par Level</Label>
                    <Input
                      id="ing-par"
                      type="number"
                      step="0.001"
                      min="0"
                      value={ingForm.par_level}
                      onChange={(e) => setIngForm({ ...ingForm, par_level: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="ing-cost">Unit Cost ({currency})</Label>
                    <Input
                      id="ing-cost"
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={ingForm.unit_cost}
                      onChange={(e) => setIngForm({ ...ingForm, unit_cost: e.target.value })}
                    />
                  </div>
                  <div className="sm:col-span-2 lg:col-span-4 flex justify-end gap-2">
                    <Button type="submit" disabled={createIngredientMutation.isPending}>
                      {createIngredientMutation.isPending ? 'Saving...' : 'Save Ingredient'}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          {adjustingIng && canManage && (
            <Card>
              <CardHeader>
                <CardTitle>
                  Manual Stock Adjustment — {adjustingIng.name} ({adjustingIng.sku})
                </CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    adjustStockMutation.mutate();
                  }}
                  className="grid grid-cols-1 sm:grid-cols-4 gap-4 items-end"
                >
                  <div>
                    <Label htmlFor="adj-type">Adjustment Type</Label>
                    <Select
                      id="adj-type"
                      value={adjustForm.adjustment_type}
                      onChange={(e) =>
                        setAdjustForm({
                          ...adjustForm,
                          adjustment_type: e.target.value as 'adjustment_in' | 'adjustment_out',
                        })
                      }
                    >
                      <option value="adjustment_in">Stock Count In (+)</option>
                      <option value="adjustment_out">Stock Correction Out (-)</option>
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="adj-qty">Quantity ({adjustingIng.base_unit})</Label>
                    <Input
                      id="adj-qty"
                      type="number"
                      step="0.001"
                      min="0.001"
                      required
                      value={adjustForm.quantity}
                      onChange={(e) => setAdjustForm({ ...adjustForm, quantity: e.target.value })}
                      placeholder="1.5"
                    />
                  </div>
                  <div>
                    <Label htmlFor="adj-notes">Audit Reason / Notes</Label>
                    <Input
                      id="adj-notes"
                      required
                      value={adjustForm.notes}
                      onChange={(e) => setAdjustForm({ ...adjustForm, notes: e.target.value })}
                      placeholder="Cycle count reconciliation"
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button type="submit" disabled={adjustStockMutation.isPending}>
                      {adjustStockMutation.isPending ? 'Posting...' : 'Post Adjustment'}
                    </Button>
                    <Button variant="outline" onClick={() => setAdjustingIng(null)}>
                      Cancel
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-left text-xs font-medium text-slate-500">
                  <tr>
                    <th className="py-3 px-4">SKU &amp; Ingredient</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4">Stock Level</th>
                    <th className="py-3 px-4">Reorder / Par</th>
                    <th className="py-3 px-4">Unit Cost</th>
                    <th className="py-3 px-4">Value</th>
                    <th className="py-3 px-4">Status</th>
                    {canManage && <th className="py-3 px-4 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {loadingIngredients ? (
                    <tr>
                      <td colSpan={canManage ? 8 : 7} className="py-8 text-center text-slate-500">
                        Loading inventory ledger...
                      </td>
                    </tr>
                  ) : filteredIngredients.length === 0 ? (
                    <tr>
                      <td colSpan={canManage ? 8 : 7} className="py-8 text-center text-slate-500">
                        No ingredients match the current filter.
                      </td>
                    </tr>
                  ) : (
                    filteredIngredients.map((ing) => {
                      const status =
                        ing.stock_status ??
                        (ing.current_stock <= 0
                          ? 'out_of_stock'
                          : ing.current_stock <= ing.reorder_point
                          ? 'low_stock'
                          : 'in_stock');
                      const valuation = ing.stock_value ?? Math.max(0, ing.current_stock) * ing.unit_cost;

                      return (
                        <tr key={ing.uuid} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="py-3 px-4">
                            <p className="font-medium text-slate-900 dark:text-slate-100">{ing.name}</p>
                            <p className="text-xs font-mono text-slate-500">{ing.sku}</p>
                          </td>
                          <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                            {CATEGORY_LABELS[ing.category] ?? ing.category}
                          </td>
                          <td className="py-3 px-4 font-semibold tabular-nums">
                            {ing.current_stock} {ing.base_unit}
                          </td>
                          <td className="py-3 px-4 text-slate-500 tabular-nums">
                            {ing.reorder_point} / {ing.par_level} {ing.base_unit}
                          </td>
                          <td className="py-3 px-4 tabular-nums">
                            {formatCurrency(ing.unit_cost, currency)} / {ing.base_unit}
                          </td>
                          <td className="py-3 px-4 tabular-nums font-medium">
                            {formatCurrency(valuation, currency)}
                          </td>
                          <td className="py-3 px-4">
                            {status === 'out_of_stock' ? (
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 dark:text-red-400">
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                Out of Stock
                              </span>
                            ) : status === 'low_stock' ? (
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                Low Stock
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 dark:text-teal-400">
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                In Stock
                              </span>
                            )}
                          </td>
                          {canManage && (
                            <td className="py-3 px-4 text-right">
                              <div className="flex justify-end gap-2">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => {
                                    setAdjustingIng(ing);
                                    setAdjustForm({ adjustment_type: 'adjustment_in', quantity: '', notes: '' });
                                  }}
                                >
                                  Adjust Stock
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => {
                                    setLedgerIngredientId(String(ing.id));
                                    setActiveTab('ledger');
                                  }}
                                >
                                  Ledger
                                </Button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}

      {activeTab === 'recipes' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {canManage && (
            <Card className="lg:col-span-5">
              <CardHeader>
                <CardTitle>Recipe Bill of Materials (BOM)</CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    saveRecipeMutation.mutate();
                  }}
                  className="space-y-4"
                >
                  <div>
                    <Label htmlFor="rec-prod">Menu Product</Label>
                    <Select
                      id="rec-prod"
                      required
                      value={recipeForm.product_id}
                      onChange={(e) => setRecipeForm({ ...recipeForm, product_id: e.target.value })}
                    >
                      <option value="">Select menu item...</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({formatCurrency(p.base_price, currency)})
                        </option>
                      ))}
                    </Select>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <Label htmlFor="rec-yield">Yield (Servings)</Label>
                      <Input
                        id="rec-yield"
                        type="number"
                        step="0.1"
                        min="0.1"
                        required
                        value={recipeForm.yield_quantity}
                        onChange={(e) => setRecipeForm({ ...recipeForm, yield_quantity: e.target.value })}
                      />
                    </div>
                    <div>
                      <Label htmlFor="rec-notes">Prep Notes</Label>
                      <Input
                        id="rec-notes"
                        value={recipeForm.notes}
                        onChange={(e) => setRecipeForm({ ...recipeForm, notes: e.target.value })}
                        placeholder="Standard plating"
                      />
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <Label className="mb-0">Ingredient Lines</Label>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setRecipeForm({
                            ...recipeForm,
                            items: [
                              ...recipeForm.items,
                              { ingredient_id: '', quantity_required: '1', unit: 'g', wastage_factor_pct: '0' },
                            ],
                          })
                        }
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Line
                      </Button>
                    </div>

                    {recipeForm.items.map((row, idx) => (
                      <div
                        key={idx}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2"
                      >
                        <div className="flex items-center gap-2">
                          <Select
                            required
                            value={row.ingredient_id}
                            onChange={(e) => {
                              const next = [...recipeForm.items];
                              next[idx] = { ...row, ingredient_id: e.target.value };
                              setRecipeForm({ ...recipeForm, items: next });
                            }}
                          >
                            <option value="">Choose ingredient...</option>
                            {ingredients.map((ing) => (
                              <option key={ing.id} value={ing.id}>
                                {ing.name} ({ing.base_unit})
                              </option>
                            ))}
                          </Select>
                          {recipeForm.items.length > 1 && (
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label="Remove recipe ingredient"
                              onClick={() =>
                                setRecipeForm({
                                  ...recipeForm,
                                  items: recipeForm.items.filter((_, i) => i !== idx),
                                })
                              }
                            >
                              <Trash2 className="h-4 w-4 text-red-600" />
                            </Button>
                          )}
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          <div>
                            <Label>Qty</Label>
                            <Input
                              type="number"
                              step="0.001"
                              min="0.001"
                              required
                              value={row.quantity_required}
                              onChange={(e) => {
                                const next = [...recipeForm.items];
                                next[idx] = { ...row, quantity_required: e.target.value };
                                setRecipeForm({ ...recipeForm, items: next });
                              }}
                            />
                          </div>
                          <div>
                            <Label>Unit</Label>
                            <Select
                              value={row.unit}
                              onChange={(e) => {
                                const next = [...recipeForm.items];
                                next[idx] = { ...row, unit: e.target.value as MeasurementUnit };
                                setRecipeForm({ ...recipeForm, items: next });
                              }}
                            >
                              {UNIT_OPTIONS.map((u) => (
                                <option key={u} value={u}>
                                  {u}
                                </option>
                              ))}
                            </Select>
                          </div>
                          <div>
                            <Label>Trim Waste %</Label>
                            <Input
                              type="number"
                              step="1"
                              min="0"
                              max="90"
                              value={row.wastage_factor_pct}
                              onChange={(e) => {
                                const next = [...recipeForm.items];
                                next[idx] = { ...row, wastage_factor_pct: e.target.value };
                                setRecipeForm({ ...recipeForm, items: next });
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Estimated Cost / Serving</span>
                      <span className="font-semibold tabular-nums">
                        {formatCurrency(recipeLiveCostPreview.cost, currency)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Menu Price / Projected Margin</span>
                      <span className="font-semibold tabular-nums">
                        {formatCurrency(recipeLiveCostPreview.selling, currency)} ({recipeLiveCostPreview.margin.toFixed(1)}%)
                      </span>
                    </div>
                  </div>

                  <Button type="submit" className="w-full" disabled={saveRecipeMutation.isPending}>
                    {saveRecipeMutation.isPending ? 'Saving BOM...' : 'Save Recipe BOM'}
                  </Button>
                </form>
              </CardContent>
            </Card>
          )}

          <Card className={canManage ? 'lg:col-span-7' : 'lg:col-span-12'}>
            <CardHeader>
              <CardTitle>Active Recipes &amp; Dish Costing ({recipes.length})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {recipes.length === 0 ? (
                <p className="text-sm text-slate-500">
                  No recipes configured yet. Link menu products to ingredients to enable automatic stock deduction on orders.
                </p>
              ) : (
                recipes.map((rec) => (
                  <div
                    key={rec.uuid}
                    className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-sm">{rec.product_name ?? `Product #${rec.product_id}`}</p>
                        <p className="text-xs text-slate-500 tabular-nums">
                          Yield: {rec.yield_quantity} serving(s) · Menu Price {formatCurrency(rec.product_price, currency)}
                        </p>
                      </div>
                      <div className="flex items-center gap-4">
                        <div className="text-right text-xs tabular-nums">
                          <p className="font-semibold">Cost: {formatCurrency(rec.estimated_cost, currency)}</p>
                          <p
                            className={
                              rec.gross_margin_pct < 55
                                ? 'text-amber-600 dark:text-amber-400 font-medium'
                                : 'text-teal-700 dark:text-teal-400 font-medium'
                            }
                          >
                            Margin: {rec.gross_margin_pct}%
                          </p>
                        </div>
                        {canManage && (
                          <Button variant="outline" size="sm" onClick={() => loadRecipeForEdit(rec)}>
                            Edit BOM
                          </Button>
                        )}
                      </div>
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300 grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                      {rec.items.map((item) => (
                        <div key={item.id} className="flex justify-between tabular-nums">
                          <span>
                            {item.ingredient?.name ?? `Ingredient #${item.ingredient_id}`}: {item.quantity_required}{' '}
                            {item.unit}
                            {item.wastage_factor_pct > 0 ? ` (+${item.wastage_factor_pct}% trim)` : ''}
                          </span>
                          <span className="text-slate-500">
                            {formatCurrency(item.unit_line_cost ?? 0, currency)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {activeTab === 'procurement' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">Suppliers &amp; Purchase Orders</h2>
            {canManage && (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => setShowAddSupplier((v) => !v)}>
                  <Plus className="h-4 w-4 shrink-0" />
                  <span>{showAddSupplier ? 'Close Supplier Form' : 'New Supplier'}</span>
                </Button>
                <Button size="sm" onClick={() => setShowCreatePo((v) => !v)}>
                  <Plus className="h-4 w-4 shrink-0" />
                  <span>{showCreatePo ? 'Close PO Form' : 'Create Purchase Order'}</span>
                </Button>
              </div>
            )}
          </div>

          {showAddSupplier && canManage && (
            <Card>
              <CardHeader>
                <CardTitle>Register Supplier</CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    createSupplierMutation.mutate();
                  }}
                  className="grid grid-cols-1 sm:grid-cols-3 gap-4"
                >
                  <div>
                    <Label htmlFor="sup-name">Supplier / Vendor Name</Label>
                    <Input
                      id="sup-name"
                      required
                      value={supplierForm.name}
                      onChange={(e) => setSupplierForm({ ...supplierForm, name: e.target.value })}
                      placeholder="Metro Food Distributors"
                    />
                  </div>
                  <div>
                    <Label htmlFor="sup-contact">Contact Person</Label>
                    <Input
                      id="sup-contact"
                      value={supplierForm.contact_name}
                      onChange={(e) => setSupplierForm({ ...supplierForm, contact_name: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="sup-phone">Phone</Label>
                    <Input
                      id="sup-phone"
                      value={supplierForm.phone}
                      onChange={(e) => setSupplierForm({ ...supplierForm, phone: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="sup-email">Email</Label>
                    <Input
                      id="sup-email"
                      type="email"
                      value={supplierForm.email}
                      onChange={(e) => setSupplierForm({ ...supplierForm, email: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="sup-terms">Payment Terms</Label>
                    <Input
                      id="sup-terms"
                      value={supplierForm.payment_terms}
                      onChange={(e) => setSupplierForm({ ...supplierForm, payment_terms: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="sup-addr">Address</Label>
                    <Input
                      id="sup-addr"
                      value={supplierForm.address}
                      onChange={(e) => setSupplierForm({ ...supplierForm, address: e.target.value })}
                    />
                  </div>
                  <div className="sm:col-span-3 flex justify-end">
                    <Button type="submit" disabled={createSupplierMutation.isPending}>
                      {createSupplierMutation.isPending ? 'Saving...' : 'Save Supplier'}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          {showCreatePo && canManage && (
            <Card>
              <CardHeader>
                <CardTitle>New Purchase Order</CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    createPoMutation.mutate();
                  }}
                  className="space-y-4"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                    <div>
                      <Label htmlFor="po-sup">Supplier</Label>
                      <Select
                        id="po-sup"
                        required
                        value={poForm.supplier_id}
                        onChange={(e) => setPoForm({ ...poForm, supplier_id: e.target.value })}
                      >
                        <option value="">Select supplier...</option>
                        {suppliers.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="po-exp">Expected Delivery Date</Label>
                      <Input
                        id="po-exp"
                        type="date"
                        value={poForm.expected_date}
                        onChange={(e) => setPoForm({ ...poForm, expected_date: e.target.value })}
                      />
                    </div>
                    <div>
                      <Label htmlFor="po-tax">Tax / Freight ({currency})</Label>
                      <Input
                        id="po-tax"
                        type="number"
                        step="0.01"
                        min="0"
                        value={poForm.tax_total}
                        onChange={(e) => setPoForm({ ...poForm, tax_total: e.target.value })}
                      />
                    </div>
                    <div>
                      <Label htmlFor="po-status">Initial State</Label>
                      <Select
                        id="po-status"
                        value={poForm.submit_now ? 'ordered' : 'draft'}
                        onChange={(e) => setPoForm({ ...poForm, submit_now: e.target.value === 'ordered' })}
                      >
                        <option value="ordered">Submit as Ordered</option>
                        <option value="draft">Save as Draft</option>
                      </Select>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="mb-0">Order Line Items</Label>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setPoForm({
                            ...poForm,
                            items: [...poForm.items, { ingredient_id: '', quantity_ordered: '10', unit_cost: '0' }],
                          })
                        }
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Line
                      </Button>
                    </div>

                    {poForm.items.map((line, idx) => (
                      <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                        <div className="sm:col-span-5">
                          <Label>Ingredient</Label>
                          <Select
                            required
                            value={line.ingredient_id}
                            onChange={(e) => {
                              const picked = ingredients.find((i) => i.id === Number(e.target.value));
                              const next = [...poForm.items];
                              next[idx] = {
                                ...line,
                                ingredient_id: e.target.value,
                                unit_cost: picked ? String(picked.unit_cost) : line.unit_cost,
                              };
                              setPoForm({ ...poForm, items: next });
                            }}
                          >
                            <option value="">Choose ingredient...</option>
                            {ingredients.map((i) => (
                              <option key={i.id} value={i.id}>
                                {i.name} ({i.base_unit})
                              </option>
                            ))}
                          </Select>
                        </div>
                        <div className="sm:col-span-3">
                          <Label>Qty Ordered</Label>
                          <Input
                            type="number"
                            step="0.001"
                            min="0.001"
                            required
                            value={line.quantity_ordered}
                            onChange={(e) => {
                              const next = [...poForm.items];
                              next[idx] = { ...line, quantity_ordered: e.target.value };
                              setPoForm({ ...poForm, items: next });
                            }}
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <Label>Unit Cost ({currency})</Label>
                          <Input
                            type="number"
                            step="0.01"
                            min="0"
                            required
                            value={line.unit_cost}
                            onChange={(e) => {
                              const next = [...poForm.items];
                              next[idx] = { ...line, unit_cost: e.target.value };
                              setPoForm({ ...poForm, items: next });
                            }}
                          />
                        </div>
                        <div className="sm:col-span-1 flex justify-end">
                          {poForm.items.length > 1 && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setPoForm({ ...poForm, items: poForm.items.filter((_, i) => i !== idx) })
                              }
                            >
                              <Trash2 className="h-4 w-4 text-red-600" />
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex justify-end">
                    <Button type="submit" disabled={createPoMutation.isPending}>
                      {createPoMutation.isPending ? 'Creating PO...' : 'Create Purchase Order'}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          {receivingPo && canManage && (
            <Card>
              <CardHeader>
                <CardTitle>
                  Receive Goods (GRN) — {receivingPo.po_number} ({receivingPo.supplier?.name})
                </CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    receiveGrnMutation.mutate();
                  }}
                  className="space-y-4"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <Label htmlFor="grn-inv">Supplier Invoice Number</Label>
                      <Input
                        id="grn-inv"
                        value={grnForm.supplier_invoice_number}
                        onChange={(e) => setGrnForm({ ...grnForm, supplier_invoice_number: e.target.value })}
                        placeholder="INV-88412"
                      />
                    </div>
                    <div>
                      <Label htmlFor="grn-notes">Receiving Notes</Label>
                      <Input
                        id="grn-notes"
                        value={grnForm.notes}
                        onChange={(e) => setGrnForm({ ...grnForm, notes: e.target.value })}
                        placeholder="Delivered cold chain intact"
                      />
                    </div>
                  </div>

                  <div className="space-y-3">
                    {receivingPo.items.map((item) => {
                      const val = grnForm.lines[item.id] ?? {
                        quantity_received: '0',
                        unit_cost: String(item.unit_cost),
                        batch_number: '',
                        expiry_date: '',
                      };
                      const remaining = Math.max(0, item.quantity_ordered - item.quantity_received);
                      return (
                        <div
                          key={item.id}
                          className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                        >
                          <div className="sm:col-span-4">
                            <p className="text-sm font-medium">
                              {item.ingredient?.name ?? `Ingredient #${item.ingredient_id}`}
                            </p>
                            <p className="text-xs text-slate-500 tabular-nums">
                              Ordered: {item.quantity_ordered} · Already Received: {item.quantity_received} · Remaining:{' '}
                              {remaining}
                            </p>
                          </div>
                          <div className="sm:col-span-2">
                            <Label>Qty Received</Label>
                            <Input
                              type="number"
                              step="0.001"
                              min="0"
                              value={val.quantity_received}
                              onChange={(e) =>
                                setGrnForm({
                                  ...grnForm,
                                  lines: {
                                    ...grnForm.lines,
                                    [item.id]: { ...val, quantity_received: e.target.value },
                                  },
                                })
                              }
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <Label>Unit Cost ({currency})</Label>
                            <Input
                              type="number"
                              step="0.01"
                              min="0"
                              value={val.unit_cost}
                              onChange={(e) =>
                                setGrnForm({
                                  ...grnForm,
                                  lines: {
                                    ...grnForm.lines,
                                    [item.id]: { ...val, unit_cost: e.target.value },
                                  },
                                })
                              }
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <Label>Batch #</Label>
                            <Input
                              value={val.batch_number}
                              onChange={(e) =>
                                setGrnForm({
                                  ...grnForm,
                                  lines: {
                                    ...grnForm.lines,
                                    [item.id]: { ...val, batch_number: e.target.value },
                                  },
                                })
                              }
                              placeholder="LOT-01"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <Label>Expiry Date</Label>
                            <Input
                              type="date"
                              value={val.expiry_date}
                              onChange={(e) =>
                                setGrnForm({
                                  ...grnForm,
                                  lines: {
                                    ...grnForm.lines,
                                    [item.id]: { ...val, expiry_date: e.target.value },
                                  },
                                })
                              }
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setReceivingPo(null)}>
                      Cancel
                    </Button>
                    <Button type="submit" disabled={receiveGrnMutation.isPending}>
                      <ClipboardCheck className="h-4 w-4 shrink-0" />
                      <span>{receiveGrnMutation.isPending ? 'Posting GRN...' : 'Confirm & Post Goods Receipt'}</span>
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <Card className="lg:col-span-8">
              <CardHeader>
                <CardTitle>Purchase Orders ({purchaseOrders.length})</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {purchaseOrders.length === 0 ? (
                  <p className="text-sm text-slate-500">No purchase orders recorded yet.</p>
                ) : (
                  purchaseOrders.map((po) => (
                    <div
                      key={po.uuid}
                      className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="font-semibold text-sm">
                            {po.po_number} · {po.supplier?.name ?? `Supplier #${po.supplier_id}`}
                          </p>
                          <p className="text-xs text-slate-500 tabular-nums">
                            Status: <span className="font-medium uppercase">{po.status.replace('_', ' ')}</span>
                            {po.expected_date ? ` · Expected ${po.expected_date}` : ''}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold tabular-nums mr-2">
                            {formatCurrency(po.grand_total, currency)}
                          </span>
                          {canManage && po.status === 'draft' && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => updatePoStatusMutation.mutate({ uuid: po.uuid, status: 'ordered' })}
                            >
                              Mark Ordered
                            </Button>
                          )}
                          {canManage &&
                            (po.status === 'draft' || po.status === 'ordered' || po.status === 'partially_received') && (
                              <>
                                <Button size="sm" onClick={() => startReceivingPo(po)}>
                                  Receive Goods
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => updatePoStatusMutation.mutate({ uuid: po.uuid, status: 'cancelled' })}
                                >
                                  Cancel PO
                                </Button>
                              </>
                            )}
                        </div>
                      </div>

                      <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                        {po.items.map((item) => (
                          <div key={item.id} className="flex justify-between tabular-nums">
                            <span>
                              {item.ingredient?.name ?? `Ingredient #${item.ingredient_id}`} — Ordered:{' '}
                              {item.quantity_ordered} · Received: {item.quantity_received}
                            </span>
                            <span>{formatCurrency(item.line_total, currency)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <div className="lg:col-span-4 space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle>Suppliers ({suppliers.length})</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2.5 text-sm">
                  {suppliers.length === 0 ? (
                    <p className="text-slate-500">No suppliers added yet.</p>
                  ) : (
                    suppliers.map((sup) => (
                      <div key={sup.uuid} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                        <p className="font-medium">{sup.name}</p>
                        <p className="text-xs text-slate-500">
                          {sup.contact_name || 'No contact'} · {sup.phone || sup.email || 'No phone/email'}
                        </p>
                        {sup.payment_terms && (
                          <p className="text-xs text-slate-500 mt-0.5">Terms: {sup.payment_terms}</p>
                        )}
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Recent Goods Receipts ({goodsReceipts.length})</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2.5 text-xs">
                  {goodsReceipts.length === 0 ? (
                    <p className="text-slate-500 text-sm">No goods receipts posted yet.</p>
                  ) : (
                    goodsReceipts.slice(0, 8).map((grn) => (
                      <div key={grn.uuid} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                        <p className="font-semibold text-sm">{grn.grn_number}</p>
                        <p className="text-slate-500">
                          {grn.purchase_order?.po_number ?? `PO #${grn.purchase_order_id}`} ·{' '}
                          {formatTimestamp(grn.received_at, timezone)}
                        </p>
                        {grn.supplier_invoice_number && (
                          <p className="text-slate-500">Supplier Inv: {grn.supplier_invoice_number}</p>
                        )}
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'wastage' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {canManage && (
            <Card className="lg:col-span-4">
              <CardHeader>
                <CardTitle>Log Spoilage &amp; Kitchen Wastage</CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    logWastageMutation.mutate();
                  }}
                  className="space-y-4"
                >
                  <div>
                    <Label htmlFor="waste-ing">Ingredient</Label>
                    <Select
                      id="waste-ing"
                      required
                      value={wastageForm.ingredient_id}
                      onChange={(e) => setWastageForm({ ...wastageForm, ingredient_id: e.target.value })}
                    >
                      <option value="">Select ingredient...</option>
                      {ingredients.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.name} ({i.current_stock} {i.base_unit} on hand)
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <Label htmlFor="waste-qty">Quantity Lost</Label>
                      <Input
                        id="waste-qty"
                        type="number"
                        step="0.001"
                        min="0.001"
                        required
                        value={wastageForm.quantity}
                        onChange={(e) => setWastageForm({ ...wastageForm, quantity: e.target.value })}
                      />
                    </div>
                    <div>
                      <Label htmlFor="waste-reason">Reason</Label>
                      <Select
                        id="waste-reason"
                        value={wastageForm.reason}
                        onChange={(e) => setWastageForm({ ...wastageForm, reason: e.target.value as WastageReason })}
                      >
                        {Object.entries(WASTAGE_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="waste-notes">Notes</Label>
                    <Input
                      id="waste-notes"
                      value={wastageForm.notes}
                      onChange={(e) => setWastageForm({ ...wastageForm, notes: e.target.value })}
                      placeholder="Walk-in cooler shelf #2"
                    />
                  </div>
                  <Button type="submit" className="w-full" disabled={logWastageMutation.isPending}>
                    {logWastageMutation.isPending ? 'Recording...' : 'Record Wastage & Deduct Stock'}
                  </Button>
                </form>
              </CardContent>
            </Card>
          )}

          <Card className={canManage ? 'lg:col-span-8' : 'lg:col-span-12'}>
            <CardHeader>
              <CardTitle>Wastage History ({wastageLogs.length})</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-left text-xs font-medium text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Ingredient</th>
                    <th className="py-3 px-4">Quantity</th>
                    <th className="py-3 px-4">Reason</th>
                    <th className="py-3 px-4">Estimated Loss</th>
                    <th className="py-3 px-4">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {wastageLogs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        No wastage entries logged on this branch.
                      </td>
                    </tr>
                  ) : (
                    wastageLogs.map((w) => (
                      <tr key={w.uuid}>
                        <td className="py-3 px-4 text-xs text-slate-500 tabular-nums">
                          {formatTimestamp(w.logged_at, timezone)}
                        </td>
                        <td className="py-3 px-4 font-medium">
                          {w.ingredient?.name ?? `Ingredient #${w.ingredient_id}`}
                        </td>
                        <td className="py-3 px-4 tabular-nums">
                          -{w.quantity} {w.ingredient?.base_unit ?? ''}
                        </td>
                        <td className="py-3 px-4">{WASTAGE_LABELS[w.reason] ?? w.reason}</td>
                        <td className="py-3 px-4 tabular-nums font-medium text-red-700 dark:text-red-400">
                          {formatCurrency(w.estimated_cost, currency)}
                        </td>
                        <td className="py-3 px-4 text-slate-500">{w.notes || '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}

      {activeTab === 'ledger' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">Immutable Stock Movement Ledger</h2>
            <div className="w-64">
              <Select
                value={ledgerIngredientId}
                onChange={(e) => setLedgerIngredientId(e.target.value)}
              >
                <option value="all">All Ingredients</option>
                {ingredients.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} ({i.sku})
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <Card>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-left text-xs font-medium text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Timestamp</th>
                    <th className="py-3 px-4">Ingredient</th>
                    <th className="py-3 px-4">Movement Type</th>
                    <th className="py-3 px-4">Delta</th>
                    <th className="py-3 px-4">Balance After</th>
                    <th className="py-3 px-4">Unit Cost</th>
                    <th className="py-3 px-4">Reference Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {movements.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        No stock movements recorded yet.
                      </td>
                    </tr>
                  ) : (
                    movements.map((m) => (
                      <tr key={m.uuid} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                          {formatTimestamp(m.created_at, timezone)}
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-medium">{m.ingredient?.name ?? `Ingredient #${m.ingredient_id}`}</p>
                          <p className="text-xs font-mono text-slate-500">{m.ingredient?.sku ?? ''}</p>
                        </td>
                        <td className="py-3 px-4">{MOVEMENT_LABELS[m.movement_type] ?? m.movement_type}</td>
                        <td
                          className={`py-3 px-4 font-semibold tabular-nums ${
                            m.quantity_delta >= 0
                              ? 'text-teal-700 dark:text-teal-400'
                              : 'text-red-700 dark:text-red-400'
                          }`}
                        >
                          {m.quantity_delta >= 0 ? `+${m.quantity_delta}` : m.quantity_delta}{' '}
                          {m.ingredient?.base_unit ?? ''}
                        </td>
                        <td className="py-3 px-4 tabular-nums">
                          {m.balance_after} {m.ingredient?.base_unit ?? ''}
                        </td>
                        <td className="py-3 px-4 tabular-nums">{formatCurrency(m.unit_cost, currency)}</td>
                        <td className="py-3 px-4 text-xs text-slate-500">{m.notes || '—'}</td>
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
