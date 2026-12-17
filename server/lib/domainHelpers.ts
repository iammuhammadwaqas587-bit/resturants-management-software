import crypto from 'node:crypto';
import type { LocalDatabase } from '../types/database';
import { round2, round4 } from './http';

export function hydrateProduct(db: LocalDatabase, p: LocalDatabase['products'][number]) {
  return {
    ...p,
    category: db.menu_categories.find((c) => c.id === p.category_id) ?? null,
    modifier_groups: db.modifier_groups.filter((g) => p.modifier_group_ids.includes(g.id)),
    allergens: db.allergens.filter((a) => p.allergen_ids.includes(a.id)),
  };
}

export function serializeTable(db: LocalDatabase, t: LocalDatabase['tables'][number]) {
  const activeSession = db.table_sessions.find((s) => s.table_id === t.id && s.status === 'active') ?? null;
  return {
    id: t.id,
    uuid: t.uuid,
    branch_id: t.branch_id,
    floor_id: t.floor_id,
    table_number: t.table_number,
    name: t.name,
    capacity: t.capacity ?? 4,
    status: t.status ?? 'available',
    merged_group_uuid: t.merged_group_uuid ?? null,
    is_active: t.is_active !== false,
    active_qr: {
      qr_token: t.qr_token,
      is_active: true,
      rotated_at: t.qr_rotated_at ?? null,
    },
    active_session: activeSession
      ? {
          ...activeSession,
          guests: activeSession.guests.map((g) => ({
            id: g.id,
            uuid: g.uuid,
            guest_label: g.guest_label,
            is_host: g.is_host,
            joined_at: g.joined_at,
          })),
        }
      : null,
  };
}

export function serializeOrder(db: LocalDatabase, order: LocalDatabase['orders'][number]) {
  const table = order.table_id ? db.tables.find((t) => t.id === order.table_id) : null;
  const tickets = db.kitchen_tickets
    .filter((kt) => kt.order_id === order.id)
    .map((kt) => ({
      ...kt,
      station_name: kt.kitchen_station_id
        ? db.kitchen_stations.find((s) => s.id === kt.kitchen_station_id)?.name ?? null
        : null,
    }));
  const paidSum = db.payments
    .filter((p) => p.order_id === order.id)
    .reduce((s, p) => s + p.amount, 0);
  const refundSum = db.refunds
    .filter((r) => r.order_id === order.id)
    .reduce((s, r) => s + r.amount, 0);
  const paidTotal = round2(Math.max(0, paidSum - refundSum));
  const balanceDue = round2(Math.max(0, order.grand_total - paidTotal));
  return {
    ...order,
    table: table ? { id: table.id, table_number: table.table_number, name: table.name } : null,
    paid_total: paidTotal,
    balance_due: balanceDue,
    kitchen_tickets: tickets,
  };
}

export function recalculateOrder(db: LocalDatabase, order: LocalDatabase['orders'][number]) {
  const activeItems = order.items.filter((it) => it.status !== 'cancelled');
  const subtotal = round2(activeItems.reduce((sum, it) => sum + it.line_total, 0));
  const taxTotal = round2(activeItems.reduce((sum, it) => sum + it.tax_amount, 0));
  const scRate = order.order_type === 'dine_in' ? Number(db.restaurant?.service_charge_rate ?? 0) : 0;
  const serviceCharge = round2(subtotal * (scRate / 100));
  const grandTotal = db.restaurant?.tax_inclusive
    ? Math.max(0, round2(subtotal + serviceCharge - order.discount_total))
    : Math.max(0, round2(subtotal + taxTotal + serviceCharge - order.discount_total));
  order.subtotal = subtotal;
  order.tax_total = taxTotal;
  order.service_charge_total = serviceCharge;
  order.grand_total = grandTotal;
}

export function convertInventoryUnits(quantity: number, fromUnit: string, toUnit: string): number {
  if (fromUnit === toUnit) return quantity;
  if (fromUnit === 'g' && toUnit === 'kg') return quantity / 1000;
  if (fromUnit === 'kg' && toUnit === 'g') return quantity * 1000;
  if (fromUnit === 'ml' && toUnit === 'l') return quantity / 1000;
  if (fromUnit === 'l' && toUnit === 'ml') return quantity * 1000;
  return quantity;
}

export function recordStockMovement(
  db: LocalDatabase,
  ingredient: LocalDatabase['ingredients'][number],
  movementType: LocalDatabase['stock_movements'][number]['movement_type'],
  quantityDelta: number,
  userId: number | null = null,
  unitCost: number | null = null,
  referenceType: string | null = null,
  referenceId: number | null = null,
  notes: string | null = null
) {
  const nextBalance = round4(ingredient.current_stock + quantityDelta);
  ingredient.current_stock = nextBalance;
  const movement: LocalDatabase['stock_movements'][number] = {
    id: (db.stock_movements.at(-1)?.id ?? 0) + 1,
    uuid: crypto.randomUUID(),
    branch_id: ingredient.branch_id,
    ingredient_id: ingredient.id,
    user_id: userId,
    movement_type: movementType,
    quantity_delta: round4(quantityDelta),
    balance_after: nextBalance,
    unit_cost: round4(unitCost ?? ingredient.unit_cost),
    reference_type: referenceType,
    reference_id: referenceId,
    notes: notes ? notes.trim().slice(0, 300) : null,
    created_at: new Date().toISOString(),
  };
  db.stock_movements.push(movement);
  return movement;
}

export function findBranchIngredientForRecipeItem(
  db: LocalDatabase,
  branchId: number,
  recipeItem: LocalDatabase['recipes'][number]['items'][number]
) {
  const direct = db.ingredients.find((ing) => ing.branch_id === branchId && ing.id === recipeItem.ingredient_id);
  if (direct) return direct;
  const refIng = db.ingredients.find((ing) => ing.id === recipeItem.ingredient_id);
  if (!refIng) return undefined;
  return db.ingredients.find((ing) => ing.branch_id === branchId && ing.sku === refIng.sku);
}

export function deductInventoryForOrderItems(
  db: LocalDatabase,
  order: LocalDatabase['orders'][number],
  orderItems: LocalDatabase['orders'][number]['items'],
  userId: number | null = null
) {
  for (const item of orderItems) {
    if (!item.product_id || item.status === 'cancelled') continue;
    const recipe = db.recipes.find(
      (r) => r.restaurant_id === order.restaurant_id && r.product_id === item.product_id
    );
    if (!recipe) continue;
    const yieldQty = Math.max(0.001, Number(recipe.yield_quantity || 1));
    for (const ri of recipe.items) {
      const ingredient = findBranchIngredientForRecipeItem(db, order.branch_id, ri);
      if (!ingredient) continue;
      const wastageMult = 1 + Number(ri.wastage_factor_pct || 0) / 100;
      const rawNeed = (Number(ri.quantity_required) * wastageMult * Number(item.quantity)) / yieldQty;
      const converted = round4(convertInventoryUnits(rawNeed, ri.unit, ingredient.base_unit));
      if (converted > 0) {
        recordStockMovement(
          db,
          ingredient,
          'order_deduction',
          -converted,
          userId,
          ingredient.unit_cost,
          'Order',
          order.id,
          `Order ${order.order_number}: ${item.quantity}x ${item.product_name}`
        );
      }
    }
  }
}

export function restoreInventoryForOrderItems(
  db: LocalDatabase,
  order: LocalDatabase['orders'][number],
  orderItems: LocalDatabase['orders'][number]['items'],
  userId: number | null = null
) {
  for (const item of orderItems) {
    if (!item.product_id) continue;
    const recipe = db.recipes.find(
      (r) => r.restaurant_id === order.restaurant_id && r.product_id === item.product_id
    );
    if (!recipe) continue;
    const yieldQty = Math.max(0.001, Number(recipe.yield_quantity || 1));
    for (const ri of recipe.items) {
      const ingredient = findBranchIngredientForRecipeItem(db, order.branch_id, ri);
      if (!ingredient) continue;
      const wastageMult = 1 + Number(ri.wastage_factor_pct || 0) / 100;
      const rawNeed = (Number(ri.quantity_required) * wastageMult * Number(item.quantity)) / yieldQty;
      const converted = round4(convertInventoryUnits(rawNeed, ri.unit, ingredient.base_unit));
      if (converted > 0) {
        recordStockMovement(
          db,
          ingredient,
          'order_void_return',
          converted,
          userId,
          ingredient.unit_cost,
          'Order',
          order.id,
          `Void return ${order.order_number}: ${item.quantity}x ${item.product_name}`
        );
      }
    }
  }
}

export function appendOrderItemsAndTickets(
  db: LocalDatabase,
  order: LocalDatabase['orders'][number],
  rawItems: Array<Record<string, unknown>>,
  sessionGuestId: number | null
): { error?: { code: string; message: string; status: number } } {
  const branchStations = db.kitchen_stations.filter((s) => s.branch_id === order.branch_id);
  const defaultStationId = branchStations[0]?.id ?? db.kitchen_stations[0]?.id ?? null;

  let itemIdSeq = db.orders.reduce((max, o) => Math.max(max, ...o.items.map((it) => it.id), 0), 0);
  let modSnapIdSeq = db.orders.reduce(
    (max, o) => Math.max(max, ...o.items.flatMap((it) => it.modifiers.map((m) => m.id)), 0),
    0
  );

  const addedItems: LocalDatabase['orders'][number]['items'] = [];
  const newItemsByStation = new Map<number | null, LocalDatabase['orders'][number]['items']>();

  for (const raw of rawItems) {
    const product = db.products.find((p) => p.id === Number(raw.product_id));
    if (!product) {
      return { error: { code: 'PRODUCT_NOT_FOUND', message: 'Selected menu product was not found.', status: 422 } };
    }
    if (!product.is_available || product.is_sold_out) {
      return {
        error: {
          code: 'PRODUCT_UNAVAILABLE',
          message: `${product.name} is currently unavailable or sold out.`,
          status: 422,
        },
      };
    }

    const quantity = Math.max(1, Math.min(99, Number(raw.quantity ?? 1)));
    let variation = product.variations.find((v) => v.id === Number(raw.variation_id));
    if (raw.variation_id && (!variation || !variation.is_available)) {
      return {
        error: {
          code: 'INVALID_VARIATION',
          message: `Selected variation for ${product.name} is invalid or unavailable.`,
          status: 422,
        },
      };
    }
    if (!variation && product.variations.length > 0) {
      variation = product.variations.find((v) => v.is_default) ?? product.variations[0];
    }

    let unitPrice = product.base_price;
    if (variation) {
      if (order.order_type === 'takeaway' && variation.takeaway_price !== null) unitPrice = variation.takeaway_price;
      else if (order.order_type === 'delivery' && variation.delivery_price !== null) unitPrice = variation.delivery_price;
      else unitPrice = variation.price;
    } else {
      if (order.order_type === 'takeaway' && product.takeaway_price !== null) unitPrice = product.takeaway_price;
      else if (order.order_type === 'delivery' && product.delivery_price !== null) unitPrice = product.delivery_price;
      else if (order.order_type === 'dine_in' && product.dine_in_price !== null) unitPrice = product.dine_in_price;
    }

    const reqModIds = Array.isArray(raw.modifier_ids) ? Array.from(new Set(raw.modifier_ids.map(Number))) : [];
    const modSnapshots: LocalDatabase['orders'][number]['items'][number]['modifiers'] = [];
    let modifiersTotal = 0;

    const attachedGroups = db.modifier_groups.filter((g) => product.modifier_group_ids.includes(g.id) && g.is_active);
    for (const group of attachedGroups) {
      const groupModIds = group.modifiers.map((m) => m.id);
      const selectedInGroup = reqModIds.filter((id) => groupModIds.includes(id));
      const minSel = group.is_required ? Math.max(1, group.min_selections) : group.min_selections;
      const maxSel = Math.max(1, group.max_selections);
      if (selectedInGroup.length < minSel || selectedInGroup.length > maxSel) {
        return {
          error: {
            code: 'MODIFIER_RULE_VIOLATION',
            message: `${product.name}: "${group.name}" requires between ${minSel} and ${maxSel} selection(s).`,
            status: 422,
          },
        };
      }
      for (const modId of selectedInGroup) {
        const mod = group.modifiers.find((m) => m.id === modId);
        if (mod && mod.is_available) {
          const delta = round2(mod.price_delta);
          modifiersTotal += delta;
          modSnapshots.push({
            id: ++modSnapIdSeq,
            order_item_id: 0,
            modifier_id: mod.id,
            modifier_group_name: group.name,
            modifier_name: mod.name,
            price_delta: delta,
          });
        }
      }
    }

    const stationId = product.kitchen_station_ids[0] ?? defaultStationId;
    const taxRate =
      product.tax_rate_override !== null
        ? Number(product.tax_rate_override)
        : Number(db.restaurant?.default_tax_rate ?? 0);
    const lineTotal = round2((unitPrice + modifiersTotal) * quantity);
    const taxAmount = db.restaurant?.tax_inclusive
      ? round2(lineTotal - lineTotal / (1 + taxRate / 100))
      : round2(lineTotal * (taxRate / 100));

    const itemId = ++itemIdSeq;
    const itemRecord: LocalDatabase['orders'][number]['items'][number] = {
      id: itemId,
      uuid: crypto.randomUUID(),
      order_id: order.id,
      product_id: product.id,
      variation_id: variation?.id ?? null,
      kitchen_station_id: stationId,
      session_guest_id: sessionGuestId,
      product_name: product.name,
      product_sku: variation?.sku ?? product.sku,
      variation_name: variation?.name ?? null,
      quantity,
      unit_price: round2(unitPrice),
      modifiers_total: round2(modifiersTotal),
      tax_rate: taxRate,
      tax_amount: taxAmount,
      line_total: lineTotal,
      notes: typeof raw.notes === 'string' && raw.notes.trim() ? raw.notes.trim().slice(0, 300) : null,
      status: 'queued',
      cancellation_reason: null,
      modifiers: modSnapshots.map((ms) => ({ ...ms, order_item_id: itemId })),
    };

    order.items.push(itemRecord);
    addedItems.push(itemRecord);
    const bucket = newItemsByStation.get(stationId) ?? [];
    bucket.push(itemRecord);
    newItemsByStation.set(stationId, bucket);
  }

  let ktItemIdSeq = db.kitchen_tickets.reduce((max, t) => Math.max(max, ...t.items.map((ti) => ti.id), 0), 0);
  for (const [stationId, stItems] of newItemsByStation.entries()) {
    const ticketId = (db.kitchen_tickets.at(-1)?.id ?? 0) + 1;
    const branchTicketCount = db.kitchen_tickets.filter((kt) => kt.branch_id === order.branch_id).length + 1;
    db.kitchen_tickets.push({
      id: ticketId,
      uuid: crypto.randomUUID(),
      branch_id: order.branch_id,
      order_id: order.id,
      kitchen_station_id: stationId,
      ticket_number: `KT-${String(branchTicketCount).padStart(4, '0')}`,
      status: 'queued',
      priority: 0,
      started_at: null,
      ready_at: null,
      served_at: null,
      created_at: new Date().toISOString(),
      items: stItems.map((it) => ({
        id: ++ktItemIdSeq,
        kitchen_ticket_id: ticketId,
        order_item_id: it.id,
        status: 'queued',
      })),
    });
  }

  recalculateOrder(db, order);
  deductInventoryForOrderItems(db, order, addedItems, order.created_by_user_id);
  return {};
}

export function serializeIngredient(ing: LocalDatabase['ingredients'][number]) {
  const stock = Number(ing.current_stock);
  const reorder = Number(ing.reorder_point);
  return {
    ...ing,
    stock_status: stock <= 0 ? 'out_of_stock' : stock <= reorder ? 'low_stock' : 'in_stock',
    stock_value: round2(Math.max(0, stock) * Number(ing.unit_cost)),
  };
}

export function serializeRecipe(db: LocalDatabase, recipe: LocalDatabase['recipes'][number]) {
  const product = db.products.find((p) => p.id === recipe.product_id) ?? null;
  const yieldQty = Math.max(0.001, Number(recipe.yield_quantity || 1));
  let totalCost = 0;
  const items = recipe.items.map((ri) => {
    const ing = db.ingredients.find((i) => i.id === ri.ingredient_id) ?? null;
    let lineCost = 0;
    if (ing) {
      const converted = convertInventoryUnits(
        Number(ri.quantity_required) * (1 + Number(ri.wastage_factor_pct || 0) / 100),
        ri.unit,
        ing.base_unit
      );
      lineCost = round4((converted * Number(ing.unit_cost)) / yieldQty);
      totalCost += lineCost;
    }
    return {
      ...ri,
      unit_line_cost: lineCost,
      ingredient: ing,
    };
  });
  const sellingPrice = Number(product?.base_price ?? 0);
  const costPerServing = round2(totalCost);
  const marginPct = sellingPrice > 0 ? Math.round(((sellingPrice - costPerServing) / sellingPrice) * 1000) / 10 : 0;
  return {
    id: recipe.id,
    uuid: recipe.uuid,
    product_id: recipe.product_id,
    product_name: product?.name ?? null,
    product_price: sellingPrice,
    yield_quantity: recipe.yield_quantity,
    notes: recipe.notes,
    estimated_cost: costPerServing,
    gross_margin_pct: marginPct,
    items,
  };
}

export function serializePurchaseOrder(db: LocalDatabase, po: LocalDatabase['purchase_orders'][number]) {
  const supplier = db.suppliers.find((s) => s.id === po.supplier_id) ?? null;
  const items = po.items.map((it) => ({
    ...it,
    ingredient: db.ingredients.find((i) => i.id === it.ingredient_id) ?? null,
  }));
  const receipts = db.goods_receipts
    .filter((grn) => grn.purchase_order_id === po.id)
    .map((grn) => ({
      ...grn,
      items: grn.items.map((gi) => ({
        ...gi,
        ingredient: db.ingredients.find((i) => i.id === gi.ingredient_id) ?? null,
      })),
    }));
  return {
    ...po,
    supplier,
    items,
    receipts,
  };
}

export function computeShiftExpectedCash(db: LocalDatabase, shift: LocalDatabase['cashier_shifts'][number]) {
  const cashSales = db.payments
    .filter((p) => p.cashier_shift_id === shift.id && p.payment_method === 'cash')
    .reduce((s, p) => s + p.amount, 0);
  const cashRefunds = db.refunds
    .filter((r) => r.cashier_shift_id === shift.id && r.refund_method === 'cash')
    .reduce((s, r) => s + r.amount, 0);
  const cashIn = db.cash_drawer_movements
    .filter((m) => m.cashier_shift_id === shift.id && m.movement_type === 'cash_in')
    .reduce((s, m) => s + m.amount, 0);
  const cashOut = db.cash_drawer_movements
    .filter((m) => m.cashier_shift_id === shift.id && m.movement_type === 'cash_out')
    .reduce((s, m) => s + m.amount, 0);
  return round2(shift.opening_float + cashSales - cashRefunds + cashIn - cashOut);
}

export function serializeShift(db: LocalDatabase, shift: LocalDatabase['cashier_shifts'][number]) {
  const shiftUser = db.users.find((u) => u.id === shift.user_id);
  const movements = db.cash_drawer_movements.filter((m) => m.cashier_shift_id === shift.id);
  return {
    ...shift,
    expected_cash: computeShiftExpectedCash(db, shift),
    user: shiftUser ? { id: shiftUser.id, name: shiftUser.name, email: shiftUser.email } : null,
    movements,
  };
}
