import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@frontend/packages/api-client/index';
import { useAuth } from '@frontend/packages/authentication/index';
import type {
  Allergen,
  KitchenStation,
  Menu,
  MenuCategory,
  ModifierGroup,
  Product,
} from '@frontend/packages/types/index';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Select } from '@frontend/packages/ui/index';
import { formatCurrency } from '@frontend/packages/utilities/index';
import { Pencil, Plus, Search, Trash2, UtensilsCrossed } from 'lucide-react';

const DIETARY_OPTIONS = ['Vegetarian', 'Vegan', 'Halal', 'Gluten-Free', 'Dairy-Free', 'Spicy'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

interface ProductFormState {
  id: number | null;
  category_id: number;
  name: string;
  sku: string;
  description: string;
  image_data_url: string | null;
  base_price: string;
  dine_in_price: string;
  takeaway_price: string;
  delivery_price: string;
  tax_rate_override: string;
  prep_time_minutes: string;
  spice_level: string;
  is_available: boolean;
  is_sold_out: boolean;
  dietary_tags: string[];
  allergen_ids: number[];
  modifier_group_ids: number[];
  kitchen_station_ids: number[];
  branch_ids: number[];
  variations: Array<{ name: string; sku: string; price: string; is_default: boolean }>;
  schedule_enabled: boolean;
  schedule_day: number;
  schedule_start: string;
  schedule_end: string;
}

export function MenuManagementPage() {
  const { restaurant } = useAuth();
  const queryClient = useQueryClient();
  const currency = restaurant?.currency_code ?? 'USD';

  const [activeTab, setActiveTab] = useState<'products' | 'categories' | 'modifiers'>('products');
  const [search, setSearch] = useState('');
  const [filterCategoryId, setFilterCategoryId] = useState<string>('');
  const [availabilityFilter, setAvailabilityFilter] = useState<'all' | 'available' | 'sold_out'>('all');

  const [showProductForm, setShowProductForm] = useState(false);
  const [productError, setProductError] = useState<string | null>(null);

  const [menuName, setMenuName] = useState('');
  const [menuDesc, setMenuDesc] = useState('');
  const [menuBranchId, setMenuBranchId] = useState<string>('');
  const [catMenuId, setCatMenuId] = useState<string>('');
  const [catParentId, setCatParentId] = useState<string>('');
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [categoryError, setCategoryError] = useState<string | null>(null);

  const [modGroupForm, setModGroupForm] = useState<{
    id: number | null;
    name: string;
    is_required: boolean;
    min_selections: string;
    max_selections: string;
    modifiers: Array<{ name: string; price_delta: string; is_default: boolean; is_available: boolean }>;
  }>({
    id: null,
    name: '',
    is_required: false,
    min_selections: '0',
    max_selections: '2',
    modifiers: [{ name: '', price_delta: '0.00', is_default: false, is_available: true }],
  });
  const [modError, setModError] = useState<string | null>(null);

  const { data: menus = [] } = useQuery({
    queryKey: ['menus-list'],
    queryFn: () => apiRequest<Menu[]>('/api/v1/menu'),
  });

  const { data: products = [], isLoading: loadingProducts } = useQuery({
    queryKey: ['products-list'],
    queryFn: () => apiRequest<Product[]>('/api/v1/products'),
  });

  const { data: modifierGroups = [] } = useQuery({
    queryKey: ['modifier-groups'],
    queryFn: () => apiRequest<ModifierGroup[]>('/api/v1/modifier-groups'),
  });

  const { data: allergens = [] } = useQuery({
    queryKey: ['allergens-list'],
    queryFn: () => apiRequest<Allergen[]>('/api/v1/menu/allergens'),
  });

  const { data: stations = [] } = useQuery({
    queryKey: ['kitchen-stations'],
    queryFn: () => apiRequest<KitchenStation[]>('/api/v1/kitchen/stations'),
  });

  const allCategories = useMemo(() => {
    const list: Array<MenuCategory & { menuName: string; displayName: string }> = [];
    for (const menu of menus) {
      const cats = menu.categories ?? [];
      const byId = new Map(cats.map((c) => [c.id, c]));
      for (const cat of cats) {
        const parent = cat.parent_id ? byId.get(cat.parent_id) : null;
        list.push({
          ...cat,
          menuName: menu.name,
          displayName: parent ? `${menu.name} · ${parent.name} / ${cat.name}` : `${menu.name} · ${cat.name}`,
        });
      }
    }
    return list;
  }, [menus]);

  const emptyProductForm = (): ProductFormState => ({
    id: null,
    category_id: allCategories[0]?.id ?? 0,
    name: '',
    sku: '',
    description: '',
    image_data_url: null,
    base_price: '0.00',
    dine_in_price: '',
    takeaway_price: '',
    delivery_price: '',
    tax_rate_override: '',
    prep_time_minutes: '12',
    spice_level: '0',
    is_available: true,
    is_sold_out: false,
    dietary_tags: [],
    allergen_ids: [],
    modifier_group_ids: [],
    kitchen_station_ids: stations[0] ? [stations[0].id] : [],
    branch_ids: (restaurant?.branches ?? []).map((b) => b.id),
    variations: [],
    schedule_enabled: false,
    schedule_day: 1,
    schedule_start: '11:00',
    schedule_end: '15:00',
  });

  const [productForm, setProductForm] = useState<ProductFormState>(emptyProductForm);

  const openNewProductForm = () => {
    setProductError(null);
    setProductForm(emptyProductForm());
    setShowProductForm(true);
  };

  const openEditProductForm = (p: Product) => {
    setProductError(null);
    const firstSchedule = p.schedules?.[0];
    setProductForm({
      id: p.id,
      category_id: p.category_id,
      name: p.name,
      sku: p.sku,
      description: p.description ?? '',
      image_data_url: p.image_data_url,
      base_price: String(p.base_price),
      dine_in_price: p.dine_in_price !== null ? String(p.dine_in_price) : '',
      takeaway_price: p.takeaway_price !== null ? String(p.takeaway_price) : '',
      delivery_price: p.delivery_price !== null ? String(p.delivery_price) : '',
      tax_rate_override: p.tax_rate_override !== null ? String(p.tax_rate_override) : '',
      prep_time_minutes: String(p.prep_time_minutes),
      spice_level: String(p.spice_level),
      is_available: p.is_available,
      is_sold_out: p.is_sold_out,
      dietary_tags: p.dietary_tags ?? [],
      allergen_ids: p.allergens.map((a) => a.id),
      modifier_group_ids: p.modifier_groups.map((g) => g.id),
      kitchen_station_ids: p.kitchen_station_ids ?? [],
      branch_ids: p.branch_ids ?? [],
      variations: p.variations.map((v) => ({
        name: v.name,
        sku: v.sku ?? '',
        price: String(v.price),
        is_default: v.is_default,
      })),
      schedule_enabled: Boolean(firstSchedule),
      schedule_day: firstSchedule?.day_of_week ?? 1,
      schedule_start: firstSchedule?.start_time ?? '11:00',
      schedule_end: firstSchedule?.end_time ?? '15:00',
    });
    setShowProductForm(true);
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 600_000) {
      setProductError('Product photo must be under 600 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setProductForm((prev) => ({ ...prev, image_data_url: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const saveProductMutation = useMutation({
    mutationFn: () => {
      const payload = {
        category_id: Number(productForm.category_id),
        name: productForm.name,
        sku: productForm.sku,
        description: productForm.description || null,
        image_data_url: productForm.image_data_url,
        base_price: Number(productForm.base_price),
        dine_in_price: productForm.dine_in_price ? Number(productForm.dine_in_price) : null,
        takeaway_price: productForm.takeaway_price ? Number(productForm.takeaway_price) : null,
        delivery_price: productForm.delivery_price ? Number(productForm.delivery_price) : null,
        tax_rate_override: productForm.tax_rate_override ? Number(productForm.tax_rate_override) : null,
        prep_time_minutes: Number(productForm.prep_time_minutes || 12),
        spice_level: Number(productForm.spice_level || 0),
        is_available: productForm.is_available,
        is_sold_out: productForm.is_sold_out,
        dietary_tags: productForm.dietary_tags,
        allergen_ids: productForm.allergen_ids,
        modifier_group_ids: productForm.modifier_group_ids,
        kitchen_station_ids: productForm.kitchen_station_ids,
        branch_ids: productForm.branch_ids,
        variations: productForm.variations
          .filter((v) => v.name.trim())
          .map((v, idx) => ({
            name: v.name.trim(),
            sku: v.sku.trim() || null,
            price: Number(v.price || productForm.base_price),
            is_default: v.is_default || idx === 0,
          })),
        schedules: productForm.schedule_enabled
          ? [
              {
                day_of_week: productForm.schedule_day,
                start_time: productForm.schedule_start,
                end_time: productForm.schedule_end,
              },
            ]
          : [],
      };

      if (productForm.id) {
        return apiRequest<Product>(`/api/v1/products/${productForm.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      }
      return apiRequest<Product>('/api/v1/products', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['products-list'] });
      setShowProductForm(false);
      setProductError(null);
    },
    onError: (err) => {
      setProductError(err instanceof Error ? err.message : 'Unable to save product.');
    },
  });

  const toggleSoldOutMutation = useMutation({
    mutationFn: ({ id, is_sold_out }: { id: number; is_sold_out: boolean }) =>
      apiRequest<Product>(`/api/v1/products/${id}/availability`, {
        method: 'PATCH',
        body: JSON.stringify({ is_sold_out }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['products-list'] });
    },
  });

  const createMenuMutation = useMutation({
    mutationFn: () =>
      apiRequest<Menu>('/api/v1/menu', {
        method: 'POST',
        body: JSON.stringify({
          name: menuName,
          description: menuDesc || null,
          branch_id: menuBranchId ? Number(menuBranchId) : null,
        }),
      }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ['menus-list'] });
      setMenuName('');
      setMenuDesc('');
      setCategoryError(null);
      if (!catMenuId) setCatMenuId(String(created.id));
    },
    onError: (err) => {
      setCategoryError(err instanceof Error ? err.message : 'Could not create menu.');
    },
  });

  const createCategoryMutation = useMutation({
    mutationFn: () =>
      apiRequest<MenuCategory>('/api/v1/menu/categories', {
        method: 'POST',
        body: JSON.stringify({
          menu_id: Number(catMenuId || menus[0]?.id),
          parent_id: catParentId ? Number(catParentId) : null,
          name: catName,
          description: catDesc || null,
        }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['menus-list'] });
      setCatName('');
      setCatDesc('');
      setCatParentId('');
      setCategoryError(null);
    },
    onError: (err) => {
      setCategoryError(err instanceof Error ? err.message : 'Could not create category.');
    },
  });

  const saveModifierGroupMutation = useMutation({
    mutationFn: () => {
      const payload = {
        name: modGroupForm.name,
        is_required: modGroupForm.is_required,
        min_selections: Number(modGroupForm.min_selections),
        max_selections: Number(modGroupForm.max_selections),
        modifiers: modGroupForm.modifiers
          .filter((m) => m.name.trim())
          .map((m) => ({
            name: m.name.trim(),
            price_delta: Number(m.price_delta || 0),
            is_default: m.is_default,
            is_available: m.is_available,
          })),
      };
      if (modGroupForm.id) {
        return apiRequest<ModifierGroup>(`/api/v1/modifier-groups/${modGroupForm.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      }
      return apiRequest<ModifierGroup>('/api/v1/modifier-groups', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['modifier-groups'] });
      void queryClient.invalidateQueries({ queryKey: ['products-list'] });
      setModGroupForm({
        id: null,
        name: '',
        is_required: false,
        min_selections: '0',
        max_selections: '2',
        modifiers: [{ name: '', price_delta: '0.00', is_default: false, is_available: true }],
      });
      setModError(null);
    },
    onError: (err) => {
      setModError(err instanceof Error ? err.message : 'Unable to save modifier group.');
    },
  });

  const toggleIdInArray = (arr: number[], id: number) =>
    arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id];

  const toggleStrInArray = (arr: string[], val: string) =>
    arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val];

  const filteredProducts = products.filter((p) => {
    const q = search.trim().toLowerCase();
    const matchesSearch = !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q);
    const matchesCat = !filterCategoryId || p.category_id === Number(filterCategoryId);
    const matchesStatus =
      availabilityFilter === 'all' ||
      (availabilityFilter === 'available' && p.is_available && !p.is_sold_out) ||
      (availabilityFilter === 'sold_out' && p.is_sold_out);
    return matchesSearch && matchesCat && matchesStatus;
  });

  const selectedMenuIdForCat = Number(catMenuId || menus[0]?.id || 0);
  const parentCategoriesForSelectedMenu = allCategories.filter(
    (c) => c.menu_id === selectedMenuIdForCat && c.parent_id === null
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Menu & Catalog</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Configure menus, categories, channel pricing, variations, modifiers, allergens, and kitchen routing.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            {(
              [
                { id: 'products', label: 'Products' },
                { id: 'categories', label: 'Menus & Categories' },
                { id: 'modifiers', label: 'Modifier Groups' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === t.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {activeTab === 'products' && (
            <Button
              variant="primary"
              disabled={allCategories.length === 0}
              onClick={openNewProductForm}
            >
              <Plus className="h-4 w-4" />
              Add Product
            </Button>
          )}
        </div>
      </div>

      {activeTab === 'products' && allCategories.length === 0 && (
        <Card>
          <CardContent className="p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <p className="font-medium text-sm">Create a Menu and Category First</p>
              <p className="text-xs text-slate-500 mt-1">
                Every product belongs to a menu category. Set up your first menu and category to start adding items.
              </p>
            </div>
            <Button variant="secondary" onClick={() => setActiveTab('categories')}>
              Go to Menus & Categories
            </Button>
          </CardContent>
        </Card>
      )}

      {activeTab === 'products' && showProductForm && (
        <Card>
          <CardHeader className="border-b border-slate-100 dark:border-slate-800">
            <CardTitle>{productForm.id ? 'Edit Product' : 'New Menu Product'}</CardTitle>
          </CardHeader>
          <CardContent className="pt-6">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveProductMutation.mutate();
              }}
              className="space-y-6"
            >
              {productError && (
                <div role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {productError}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <Label htmlFor="p-name">Product Name *</Label>
                  <Input
                    id="p-name"
                    required
                    value={productForm.name}
                    onChange={(e) => setProductForm((f) => ({ ...f, name: e.target.value }))}
                  />
                </div>
                <div>
                  <Label htmlFor="p-sku">SKU *</Label>
                  <Input
                    id="p-sku"
                    required
                    placeholder="BRG-001"
                    value={productForm.sku}
                    onChange={(e) => setProductForm((f) => ({ ...f, sku: e.target.value.toUpperCase() }))}
                  />
                </div>
                <div>
                  <Label htmlFor="p-cat">Category *</Label>
                  <Select
                    id="p-cat"
                    required
                    value={productForm.category_id}
                    onChange={(e) => setProductForm((f) => ({ ...f, category_id: Number(e.target.value) }))}
                  >
                    {allCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.displayName}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="md:col-span-2">
                  <Label htmlFor="p-desc">Description</Label>
                  <Input
                    id="p-desc"
                    placeholder="Ingredients, plating notes, or guest description"
                    value={productForm.description}
                    onChange={(e) => setProductForm((f) => ({ ...f, description: e.target.value }))}
                  />
                </div>
                <div>
                  <Label htmlFor="p-photo">Product Image (max 600 KB)</Label>
                  <Input id="p-photo" type="file" accept="image/png,image/jpeg,image/webp" onChange={handleImageUpload} />
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-6 gap-4">
                <div>
                  <Label htmlFor="p-base">Base Price *</Label>
                  <Input
                    id="p-base"
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    className="tabular-nums"
                    value={productForm.base_price}
                    onChange={(e) => setProductForm((f) => ({ ...f, base_price: e.target.value }))}
                  />
                </div>
                <div>
                  <Label htmlFor="p-dine">Dine-In Price</Label>
                  <Input
                    id="p-dine"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder={productForm.base_price}
                    className="tabular-nums"
                    value={productForm.dine_in_price}
                    onChange={(e) => setProductForm((f) => ({ ...f, dine_in_price: e.target.value }))}
                  />
                </div>
                <div>
                  <Label htmlFor="p-take">Takeaway Price</Label>
                  <Input
                    id="p-take"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder={productForm.base_price}
                    className="tabular-nums"
                    value={productForm.takeaway_price}
                    onChange={(e) => setProductForm((f) => ({ ...f, takeaway_price: e.target.value }))}
                  />
                </div>
                <div>
                  <Label htmlFor="p-del">Delivery Price</Label>
                  <Input
                    id="p-del"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder={productForm.base_price}
                    className="tabular-nums"
                    value={productForm.delivery_price}
                    onChange={(e) => setProductForm((f) => ({ ...f, delivery_price: e.target.value }))}
                  />
                </div>
                <div>
                  <Label htmlFor="p-tax">Tax Override (%)</Label>
                  <Input
                    id="p-tax"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="Default"
                    className="tabular-nums"
                    value={productForm.tax_rate_override}
                    onChange={(e) => setProductForm((f) => ({ ...f, tax_rate_override: e.target.value }))}
                  />
                </div>
                <div>
                  <Label htmlFor="p-prep">Prep Time (min)</Label>
                  <Input
                    id="p-prep"
                    type="number"
                    min="1"
                    className="tabular-nums"
                    value={productForm.prep_time_minutes}
                    onChange={(e) => setProductForm((f) => ({ ...f, prep_time_minutes: e.target.value }))}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <Label>Kitchen Stations</Label>
                  <div className="space-y-1.5 mt-1">
                    {stations.map((st) => (
                      <label key={st.id} className="flex items-center gap-2 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={productForm.kitchen_station_ids.includes(st.id)}
                          onChange={() =>
                            setProductForm((f) => ({
                              ...f,
                              kitchen_station_ids: toggleIdInArray(f.kitchen_station_ids, st.id),
                            }))
                          }
                        />
                        <span>{st.name}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div>
                  <Label>Dietary Information</Label>
                  <div className="grid grid-cols-2 gap-1.5 mt-1">
                    {DIETARY_OPTIONS.map((tag) => (
                      <label key={tag} className="flex items-center gap-2 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={productForm.dietary_tags.includes(tag)}
                          onChange={() =>
                            setProductForm((f) => ({
                              ...f,
                              dietary_tags: toggleStrInArray(f.dietary_tags, tag),
                            }))
                          }
                        />
                        <span>{tag}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div>
                  <Label>Allergens</Label>
                  <div className="grid grid-cols-2 gap-1.5 mt-1">
                    {allergens.map((al) => (
                      <label key={al.id} className="flex items-center gap-2 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={productForm.allergen_ids.includes(al.id)}
                          onChange={() =>
                            setProductForm((f) => ({
                              ...f,
                              allergen_ids: toggleIdInArray(f.allergen_ids, al.id),
                            }))
                          }
                        />
                        <span>{al.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label className="mb-0">Product Variations (e.g. Sizes / Portions)</Label>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setProductForm((f) => ({
                          ...f,
                          variations: [
                            ...f.variations,
                            { name: '', sku: '', price: f.base_price, is_default: f.variations.length === 0 },
                          ],
                        }))
                      }
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Variation
                    </Button>
                  </div>

                  {productForm.variations.length === 0 ? (
                    <p className="text-xs text-slate-500">No variations added. Product sells at base price.</p>
                  ) : (
                    <div className="space-y-2">
                      {productForm.variations.map((v, idx) => (
                        <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                          <Input
                            placeholder="Size name"
                            className="col-span-5"
                            value={v.name}
                            onChange={(e) =>
                              setProductForm((f) => ({
                                ...f,
                                variations: f.variations.map((item, i) =>
                                  i === idx ? { ...item, name: e.target.value } : item
                                ),
                              }))
                            }
                          />
                          <Input
                            placeholder="SKU"
                            className="col-span-3"
                            value={v.sku}
                            onChange={(e) =>
                              setProductForm((f) => ({
                                ...f,
                                variations: f.variations.map((item, i) =>
                                  i === idx ? { ...item, sku: e.target.value.toUpperCase() } : item
                                ),
                              }))
                            }
                          />
                          <Input
                            type="number"
                            step="0.01"
                            placeholder="Price"
                            className="col-span-3 tabular-nums"
                            value={v.price}
                            onChange={(e) =>
                              setProductForm((f) => ({
                                ...f,
                                variations: f.variations.map((item, i) =>
                                  i === idx ? { ...item, price: e.target.value } : item
                                ),
                              }))
                            }
                          />
                          <button
                            type="button"
                            aria-label="Remove variation"
                            onClick={() =>
                              setProductForm((f) => ({
                                ...f,
                                variations: f.variations.filter((_, i) => i !== idx),
                              }))
                            }
                            className="col-span-1 text-slate-400 hover:text-red-600 cursor-pointer flex justify-center"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-3">
                  <Label>Attached Modifier Groups</Label>
                  {modifierGroups.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No modifier groups defined yet. Create them in the Modifier Groups tab.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {modifierGroups.map((mg) => (
                        <label
                          key={mg.id}
                          className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={productForm.modifier_group_ids.includes(mg.id)}
                            onChange={() =>
                              setProductForm((f) => ({
                                ...f,
                                modifier_group_ids: toggleIdInArray(f.modifier_group_ids, mg.id),
                              }))
                            }
                          />
                          <span className="font-medium truncate">{mg.name}</span>
                        </label>
                      ))}
                    </div>
                  )}

                  <div className="pt-2 space-y-2">
                    <label className="flex items-center gap-2 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={productForm.schedule_enabled}
                        onChange={(e) => setProductForm((f) => ({ ...f, schedule_enabled: e.target.checked }))}
                      />
                      <span>Restrict availability to a scheduled time window</span>
                    </label>
                    {productForm.schedule_enabled && (
                      <div className="grid grid-cols-3 gap-2">
                        <Select
                          value={productForm.schedule_day}
                          onChange={(e) => setProductForm((f) => ({ ...f, schedule_day: Number(e.target.value) }))}
                        >
                          {WEEKDAYS.map((day, idx) => (
                            <option key={day} value={idx}>
                              {day}
                            </option>
                          ))}
                        </Select>
                        <Input
                          type="time"
                          value={productForm.schedule_start}
                          onChange={(e) => setProductForm((f) => ({ ...f, schedule_start: e.target.value }))}
                        />
                        <Input
                          type="time"
                          value={productForm.schedule_end}
                          onChange={(e) => setProductForm((f) => ({ ...f, schedule_end: e.target.value }))}
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between pt-4 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-5 text-xs">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={productForm.is_available}
                      onChange={(e) => setProductForm((f) => ({ ...f, is_available: e.target.checked }))}
                    />
                    <span>Active on Menu</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={productForm.is_sold_out}
                      onChange={(e) => setProductForm((f) => ({ ...f, is_sold_out: e.target.checked }))}
                    />
                    <span>Mark Sold Out</span>
                  </label>
                </div>

                <div className="flex items-center gap-2">
                  <Button variant="outline" onClick={() => setShowProductForm(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="secondary" disabled={saveProductMutation.isPending}>
                    {saveProductMutation.isPending ? 'Saving...' : 'Save Product'}
                  </Button>
                </div>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {activeTab === 'products' && (
        <Card>
          <CardHeader className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <CardTitle>Catalog Items ({filteredProducts.length})</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-56">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
                <Input
                  placeholder="Search name or SKU..."
                  className="pl-9"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <Select
                className="w-48"
                value={filterCategoryId}
                onChange={(e) => setFilterCategoryId(e.target.value)}
              >
                <option value="">All Categories</option>
                {allCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              <Select
                className="w-36"
                value={availabilityFilter}
                onChange={(e) => setAvailabilityFilter(e.target.value as 'all' | 'available' | 'sold_out')}
              >
                <option value="all">All Statuses</option>
                <option value="available">Available</option>
                <option value="sold_out">Sold Out</option>
              </Select>
            </div>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            {loadingProducts ? (
              <div className="p-6 text-sm text-slate-500">Loading catalog...</div>
            ) : filteredProducts.length === 0 ? (
              <div className="p-6 text-sm text-slate-500">
                No products found. Add a product to populate your restaurant menu.
              </div>
            ) : (
              <table className="w-full text-sm text-left border-t border-slate-200 dark:border-slate-800">
                <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Product</th>
                    <th className="py-2.5 px-4 font-medium">Category</th>
                    <th className="py-2.5 px-4 font-medium">Stations</th>
                    <th className="py-2.5 px-4 font-medium text-right">Dine-In / Takeaway</th>
                    <th className="py-2.5 px-4 font-medium">Options</th>
                    <th className="py-2.5 px-4 font-medium">Stock Status</th>
                    <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredProducts.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          {p.image_data_url ? (
                            <img
                              src={p.image_data_url}
                              alt={p.name}
                              className="h-10 w-10 rounded-md object-cover shrink-0 border border-slate-200 dark:border-slate-800"
                            />
                          ) : (
                            <div className="h-10 w-10 rounded-md bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 text-slate-400">
                              <UtensilsCrossed className="h-4 w-4" />
                            </div>
                          )}
                          <div>
                            <div className="font-medium text-slate-900 dark:text-slate-100">{p.name}</div>
                            <div className="text-xs font-mono text-slate-500">
                              {p.sku} · {p.prep_time_minutes}m
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                        {p.category?.name ?? '—'}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500">
                        {p.kitchen_station_ids
                          .map((sid) => stations.find((s) => s.id === sid)?.name)
                          .filter(Boolean)
                          .join(', ') || 'Unassigned'}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums">
                        <div className="font-medium">{formatCurrency(p.dine_in_price ?? p.base_price, currency)}</div>
                        <div className="text-xs text-slate-500">
                          {formatCurrency(p.takeaway_price ?? p.base_price, currency)}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500 tabular-nums">
                        {p.variations.length} var · {p.modifier_groups.length} mod
                      </td>
                      <td className="py-3 px-4 text-xs font-medium">
                        <span className={p.is_sold_out ? 'text-amber-600 dark:text-amber-400' : 'text-green-700 dark:text-green-400'}>
                          {p.is_sold_out ? 'Sold Out' : 'In Stock'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              toggleSoldOutMutation.mutate({ id: p.id, is_sold_out: !p.is_sold_out })
                            }
                          >
                            {p.is_sold_out ? 'Restock' : 'Sold Out'}
                          </Button>
                          <Button variant="ghost" size="sm" aria-label="Edit product" onClick={() => openEditProductForm(p)}>
                            <Pencil className="h-4 w-4" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      )}

      {activeTab === 'categories' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Create Menu</CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    createMenuMutation.mutate();
                  }}
                  className="space-y-3"
                >
                  {categoryError && (
                    <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                      {categoryError}
                    </div>
                  )}
                  <div>
                    <Label htmlFor="m-name">Menu Name *</Label>
                    <Input
                      id="m-name"
                      required
                      placeholder="e.g. All-Day Dining"
                      value={menuName}
                      onChange={(e) => setMenuName(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="m-desc">Description</Label>
                    <Input
                      id="m-desc"
                      placeholder="Lunch & dinner service"
                      value={menuDesc}
                      onChange={(e) => setMenuDesc(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="m-branch">Branch Scope</Label>
                    <Select
                      id="m-branch"
                      value={menuBranchId}
                      onChange={(e) => setMenuBranchId(e.target.value)}
                    >
                      <option value="">All Branches</option>
                      {(restaurant?.branches ?? []).map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({b.code})
                        </option>
                      ))}
                    </Select>
                  </div>
                  <Button type="submit" variant="primary" className="w-full" disabled={createMenuMutation.isPending}>
                    Create Menu
                  </Button>
                </form>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Add Category or Subcategory</CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    createCategoryMutation.mutate();
                  }}
                  className="space-y-3"
                >
                  <div>
                    <Label htmlFor="c-menu">Parent Menu *</Label>
                    <Select
                      id="c-menu"
                      required
                      disabled={menus.length === 0}
                      value={selectedMenuIdForCat}
                      onChange={(e) => {
                        setCatMenuId(e.target.value);
                        setCatParentId('');
                      }}
                    >
                      {menus.length === 0 && <option value="">Create a menu first</option>}
                      {menus.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="c-parent">Parent Category (Optional for Subcategory)</Label>
                    <Select
                      id="c-parent"
                      value={catParentId}
                      onChange={(e) => setCatParentId(e.target.value)}
                    >
                      <option value="">Top-Level Category</option>
                      {parentCategoriesForSelectedMenu.map((pc) => (
                        <option key={pc.id} value={pc.id}>
                          {pc.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="c-name">Category Name *</Label>
                    <Input
                      id="c-name"
                      required
                      placeholder="e.g. Wood-Fired Pizza"
                      value={catName}
                      onChange={(e) => setCatName(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="c-desc">Description</Label>
                    <Input id="c-desc" value={catDesc} onChange={(e) => setCatDesc(e.target.value)} />
                  </div>
                  <Button
                    type="submit"
                    variant="secondary"
                    className="w-full"
                    disabled={menus.length === 0 || createCategoryMutation.isPending}
                  >
                    Add Category
                  </Button>
                </form>
              </CardContent>
            </Card>
          </div>

          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Menu Hierarchy</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {menus.length === 0 ? (
                <p className="text-sm text-slate-500">No menus created yet.</p>
              ) : (
                menus.map((menu) => {
                  const cats = menu.categories ?? [];
                  const roots = cats.filter((c) => !c.parent_id);
                  return (
                    <div key={menu.id} className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="font-semibold text-sm">{menu.name}</p>
                          {menu.description && <p className="text-xs text-slate-500">{menu.description}</p>}
                        </div>
                        <span className="text-xs text-slate-500 tabular-nums">{cats.length} categories</span>
                      </div>
                      {roots.length === 0 ? (
                        <p className="text-xs text-slate-500">No categories yet.</p>
                      ) : (
                        <div className="space-y-2 pl-2 border-l border-slate-200 dark:border-slate-800">
                          {roots.map((root) => {
                            const children = cats.filter((c) => c.parent_id === root.id);
                            return (
                              <div key={root.id} className="text-sm">
                                <div className="font-medium">{root.name}</div>
                                {children.length > 0 && (
                                  <div className="pl-4 mt-1 space-y-1 text-xs text-slate-600 dark:text-slate-400">
                                    {children.map((sub) => (
                                      <div key={sub.id}>{sub.name}</div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {activeTab === 'modifiers' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card>
            <CardHeader>
              <CardTitle>{modGroupForm.id ? 'Edit Modifier Group' : 'New Modifier Group'}</CardTitle>
            </CardHeader>
            <CardContent>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  saveModifierGroupMutation.mutate();
                }}
                className="space-y-4"
              >
                {modError && (
                  <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                    {modError}
                  </div>
                )}
                <div>
                  <Label htmlFor="mg-name">Group Name *</Label>
                  <Input
                    id="mg-name"
                    required
                    placeholder="e.g. Choose Your Sauce"
                    value={modGroupForm.name}
                    onChange={(e) => setModGroupForm((g) => ({ ...g, name: e.target.value }))}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="mg-min">Min Selections</Label>
                    <Input
                      id="mg-min"
                      type="number"
                      min="0"
                      className="tabular-nums"
                      value={modGroupForm.min_selections}
                      onChange={(e) => setModGroupForm((g) => ({ ...g, min_selections: e.target.value }))}
                    />
                  </div>
                  <div>
                    <Label htmlFor="mg-max">Max Selections</Label>
                    <Input
                      id="mg-max"
                      type="number"
                      min="1"
                      className="tabular-nums"
                      value={modGroupForm.max_selections}
                      onChange={(e) => setModGroupForm((g) => ({ ...g, max_selections: e.target.value }))}
                    />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={modGroupForm.is_required}
                    onChange={(e) => setModGroupForm((g) => ({ ...g, is_required: e.target.checked }))}
                  />
                  <span>Guest must satisfy minimum selection before adding to cart</span>
                </label>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label className="mb-0">Options & Add-On Prices</Label>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setModGroupForm((g) => ({
                          ...g,
                          modifiers: [
                            ...g.modifiers,
                            { name: '', price_delta: '0.00', is_default: false, is_available: true },
                          ],
                        }))
                      }
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Option
                    </Button>
                  </div>

                  {modGroupForm.modifiers.map((m, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                      <Input
                        placeholder="Option name"
                        className="col-span-7"
                        value={m.name}
                        onChange={(e) =>
                          setModGroupForm((g) => ({
                            ...g,
                            modifiers: g.modifiers.map((item, i) =>
                              i === idx ? { ...item, name: e.target.value } : item
                            ),
                          }))
                        }
                      />
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="0.00"
                        className="col-span-4 tabular-nums"
                        value={m.price_delta}
                        onChange={(e) =>
                          setModGroupForm((g) => ({
                            ...g,
                            modifiers: g.modifiers.map((item, i) =>
                              i === idx ? { ...item, price_delta: e.target.value } : item
                            ),
                          }))
                        }
                      />
                      <button
                        type="button"
                        aria-label="Remove modifier"
                        onClick={() =>
                          setModGroupForm((g) => ({
                            ...g,
                            modifiers: g.modifiers.filter((_, i) => i !== idx),
                          }))
                        }
                        className="col-span-1 text-slate-400 hover:text-red-600 cursor-pointer flex justify-center"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>

                <Button type="submit" variant="secondary" className="w-full" disabled={saveModifierGroupMutation.isPending}>
                  {modGroupForm.id ? 'Update Modifier Group' : 'Save Modifier Group'}
                </Button>
              </form>
            </CardContent>
          </Card>

          <div className="lg:col-span-2 space-y-4">
            {modifierGroups.length === 0 ? (
              <Card>
                <CardContent className="p-6 text-sm text-slate-500">
                  No modifier groups yet. Create groups like Spice Level, Extra Toppings, or Side Choice.
                </CardContent>
              </Card>
            ) : (
              modifierGroups.map((group) => (
                <Card key={group.id}>
                  <CardHeader className="flex flex-row items-center justify-between pb-3">
                    <div>
                      <CardTitle>{group.name}</CardTitle>
                      <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                        {group.is_required ? 'Required' : 'Optional'} · Min {group.min_selections} · Max {group.max_selections}
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setModGroupForm({
                          id: group.id,
                          name: group.name,
                          is_required: group.is_required,
                          min_selections: String(group.min_selections),
                          max_selections: String(group.max_selections),
                          modifiers: group.modifiers.map((m) => ({
                            name: m.name,
                            price_delta: String(m.price_delta),
                            is_default: m.is_default,
                            is_available: m.is_available,
                          })),
                        })
                      }
                    >
                      Edit
                    </Button>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      {group.modifiers.map((m) => (
                        <div
                          key={m.id}
                          className="flex items-center justify-between px-3 py-2 rounded-md border border-slate-100 dark:border-slate-800"
                        >
                          <span>{m.name}</span>
                          <span className="font-mono tabular-nums text-slate-500">
                            {m.price_delta > 0 ? `+${formatCurrency(m.price_delta, currency)}` : 'Included'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
