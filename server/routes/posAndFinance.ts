import crypto from 'node:crypto';
import { Router } from 'express';
import {
  computeShiftExpectedCash,
  convertInventoryUnits,
  findBranchIngredientForRecipeItem,
  recalculateOrder,
  serializeOrder,
  serializeShift,
} from '../lib/domainHelpers';
import {
  appendAudit,
  createAuthMiddleware,
  enqueueOutboxEvent,
  round2,
  sendError,
  sendOk,
  type AuthedRequest,
  type ServerContext,
} from '../lib/http';
import type { LocalDatabase } from '../types/database';

export function createPosAndFinanceRouter(ctx: ServerContext): Router {
  const router = Router();
  const { requireAuth, requirePermission } = createAuthMiddleware(ctx.store);

  const ensureDefaultExpenseCategories = (db: LocalDatabase, restId: number) => {
    if (db.expense_categories.some((c) => c.restaurant_id === restId)) return;
    const defaults = [
      { code: 'SUPPLIES', name: 'Ingredients & Kitchen Supplies' },
      { code: 'UTILITIES', name: 'Utilities & Internet' },
      { code: 'RENT', name: 'Facility Rent & Lease' },
      { code: 'PAYROLL', name: 'Staff Salaries & Wages' },
      { code: 'MARKETING', name: 'Marketing & Promotions' },
      { code: 'MAINTENANCE', name: 'Equipment Maintenance' },
      { code: 'OTHER', name: 'General Operating Expense' },
    ];
    let nextId = (db.expense_categories.at(-1)?.id ?? 0) + 1;
    for (const row of defaults) {
      db.expense_categories.push({
        id: nextId++,
        uuid: crypto.randomUUID(),
        restaurant_id: restId,
        name: row.name,
        code: row.code,
        is_system: true,
      });
    }
    ctx.store.saveDb(db);
  };

  const inDateWindow = (iso: string | null | undefined, from?: string, to?: string): boolean => {
    if (!iso) return false;
    const day = iso.slice(0, 10);
    if (from && day < from) return false;
    if (to && day > to) return false;
    return true;
  };

  const buildReportsSummary = (db: LocalDatabase, restId: number, branchId: number, from?: string, to?: string) => {
    const orders = db.orders.filter(
      (o) =>
        o.restaurant_id === restId &&
        o.branch_id === branchId &&
        o.status !== 'cancelled' &&
        inDateWindow(o.created_at, from, to)
    );
    const orderIds = new Set(orders.map((o) => o.id));
    const payments = db.payments.filter((p) => orderIds.has(p.order_id));
    const refunds = db.refunds.filter((r) => orderIds.has(r.order_id));

    const grossSales = round2(orders.reduce((s, o) => s + o.subtotal + o.tax_total + o.service_charge_total, 0));
    const discountsTotal = round2(orders.reduce((s, o) => s + o.discount_total, 0));
    const taxCollected = round2(orders.reduce((s, o) => s + o.tax_total, 0));
    const serviceChargeCollected = round2(orders.reduce((s, o) => s + o.service_charge_total, 0));
    const refundsTotal = round2(refunds.reduce((s, r) => s + r.amount, 0));
    const netSales = round2(Math.max(0, orders.reduce((s, o) => s + o.grand_total, 0) - refundsTotal));
    const orderCount = orders.length;

    const tenderMap = new Map<string, { payment_method: string; count: number; amount: number; tips: number }>();
    for (const p of payments) {
      const prev = tenderMap.get(p.payment_method) ?? { payment_method: p.payment_method, count: 0, amount: 0, tips: 0 };
      prev.count += 1;
      prev.amount = round2(prev.amount + p.amount);
      prev.tips = round2(prev.tips + p.tip_amount);
      tenderMap.set(p.payment_method, prev);
    }

    const productMap = new Map<string, { product_name: string; qty_sold: number; revenue: number }>();
    let recipeCogs = 0;
    for (const o of orders) {
      for (const it of o.items) {
        if (it.status === 'cancelled') continue;
        const prev = productMap.get(it.product_name) ?? { product_name: it.product_name, qty_sold: 0, revenue: 0 };
        prev.qty_sold += it.quantity;
        prev.revenue = round2(prev.revenue + it.line_total);
        productMap.set(it.product_name, prev);

        if (it.product_id) {
          const recipe = db.recipes.find((r) => r.restaurant_id === restId && r.product_id === it.product_id);
          if (recipe) {
            const yieldQty = Math.max(0.001, Number(recipe.yield_quantity || 1));
            for (const ri of recipe.items) {
              const ing = findBranchIngredientForRecipeItem(db, branchId, ri);
              if (!ing) continue;
              const need = (Number(ri.quantity_required) * (1 + Number(ri.wastage_factor_pct || 0) / 100) * it.quantity) / yieldQty;
              recipeCogs += convertInventoryUnits(need, ri.unit, ing.base_unit) * Number(ing.unit_cost);
            }
          }
        }
      }
    }

    const topProducts = Array.from(productMap.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 10);

    const operatingExpenses = round2(
      db.expenses
        .filter((e) => e.restaurant_id === restId && e.branch_id === branchId && inDateWindow(e.incurred_at, from, to))
        .reduce((s, e) => s + e.amount, 0)
    );

    const payrollPaid = round2(
      db.payroll_runs
        .filter((r) => r.restaurant_id === restId && r.branch_id === branchId && r.status === 'paid' && inDateWindow(r.paid_at, from, to))
        .reduce((s, r) => s + r.total_net, 0)
    );

    const wastageCost = round2(
      db.wastage_logs
        .filter((w) => w.branch_id === branchId && inDateWindow(w.logged_at, from, to))
        .reduce((s, w) => s + w.estimated_cost, 0)
    );

    recipeCogs = round2(recipeCogs);
    const totalCosts = round2(recipeCogs + wastageCost + operatingExpenses);
    const netProfit = round2(netSales - totalCosts);
    const netMarginPct = netSales > 0 ? Math.round((netProfit / netSales) * 1000) / 10 : 0;

    return {
      period: { branch_id: branchId, from: from ?? null, to: to ?? null },
      sales: {
        order_count: orderCount,
        gross_sales: grossSales,
        discounts_total: discountsTotal,
        tax_collected: taxCollected,
        service_charge_collected: serviceChargeCollected,
        refunds_total: refundsTotal,
        net_sales: netSales,
        avg_order_value: orderCount > 0 ? round2(netSales / orderCount) : 0,
      },
      tenders: Array.from(tenderMap.values()),
      top_products: topProducts,
      costs: {
        recipe_cogs: recipeCogs,
        wastage_cost: wastageCost,
        operating_expenses: operatingExpenses,
        payroll_paid: payrollPaid,
      },
      pnl: {
        net_sales: netSales,
        total_costs: totalCosts,
        net_profit: netProfit,
        net_margin_pct: netMarginPct,
      },
    };
  };

  const escapeCsvField = (val: unknown): string => {
    let str = val === null || val === undefined ? '' : String(val);
    if (str.length > 0 && ['=', '+', '-', '@', '\t', '\r'].includes(str[0])) {
      str = `'${str}`;
    }
    if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  router.get('/pos/shifts', requireAuth, requirePermission('payments.view'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const list = db.cashier_shifts
      .filter((s) => s.branch_id === branchId)
      .sort((a, b) => b.id - a.id)
      .slice(0, 30)
      .map((s) => serializeShift(db, s));
    return sendOk(res, list);
  });

  router.post('/pos/shifts/open', requireAuth, requirePermission('payments.manage'), (req: AuthedRequest, res) => {
    const { branch_id, terminal_name, opening_float } = req.body ?? {};
    const openingFloat = Number(opening_float ?? 0);
    if (Number.isNaN(openingFloat) || openingFloat < 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Opening float must be zero or positive.', 422);
    }
    const db = ctx.store.loadDb();
    const targetBranch = Number(branch_id || req.authUser!.default_branch_id || 1);
    const alreadyOpen = db.cashier_shifts.find(
      (s) => s.branch_id === targetBranch && s.user_id === req.authUser!.id && s.status === 'open'
    );
    if (alreadyOpen) {
      return sendError(res, 'SHIFT_ALREADY_OPEN', 'You already have an open cashier shift on this branch.', 409);
    }
    const shift = {
      id: (db.cashier_shifts.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      branch_id: targetBranch,
      user_id: req.authUser!.id,
      terminal_name: terminal_name ? String(terminal_name).trim() : 'POS-01',
      status: 'open' as const,
      opening_float: round2(openingFloat),
      expected_cash: round2(openingFloat),
      counted_cash: null,
      cash_variance: null,
      closing_notes: null,
      opened_at: new Date().toISOString(),
      closed_at: null,
    };
    db.cashier_shifts.push(shift);
    appendAudit(db, 'cashier_shift.opened', req.authUser!, targetBranch, 'CashierShift', shift.id, { opening_float: shift.opening_float }, req);
    ctx.store.saveDb(db);
    return sendOk(res, serializeShift(db, shift), 201);
  });

  router.post('/pos/shifts/:uuid/movements', requireAuth, requirePermission('payments.manage'), (req: AuthedRequest, res) => {
    const { movement_type, amount, reason } = req.body ?? {};
    if (!['cash_in', 'cash_out'].includes(String(movement_type)) || !reason || Number(amount) <= 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Movement type, positive amount, and reason are required.', 422);
    }
    const db = ctx.store.loadDb();
    const shift = db.cashier_shifts.find((s) => s.uuid === String(req.params.uuid));
    if (!shift) {
      return sendError(res, 'NOT_FOUND', 'Cashier shift not found.', 404);
    }
    if (shift.status !== 'open') {
      return sendError(res, 'SHIFT_CLOSED', 'Cannot record drawer movement on a closed shift.', 409);
    }
    const movement = {
      id: (db.cash_drawer_movements.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      cashier_shift_id: shift.id,
      user_id: req.authUser!.id,
      movement_type,
      amount: round2(Number(amount)),
      reason: String(reason).trim(),
      created_at: new Date().toISOString(),
    };
    db.cash_drawer_movements.push(movement);
    shift.expected_cash = computeShiftExpectedCash(db, shift);
    appendAudit(db, 'cash_drawer.movement', req.authUser!, shift.branch_id, 'CashDrawerMovement', movement.id, { movement_type, amount: movement.amount }, req);
    ctx.store.saveDb(db);
    return sendOk(res, serializeShift(db, shift), 201);
  });

  router.post('/pos/shifts/:uuid/close', requireAuth, requirePermission('payments.manage'), (req: AuthedRequest, res) => {
    const { counted_cash, closing_notes } = req.body ?? {};
    const counted = Number(counted_cash);
    if (counted_cash === undefined || Number.isNaN(counted) || counted < 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Counted cash amount is required.', 422);
    }
    const db = ctx.store.loadDb();
    const shift = db.cashier_shifts.find((s) => s.uuid === String(req.params.uuid));
    if (!shift) {
      return sendError(res, 'NOT_FOUND', 'Cashier shift not found.', 404);
    }
    if (shift.status !== 'open') {
      return sendError(res, 'SHIFT_ALREADY_CLOSED', 'This cashier shift is already closed.', 409);
    }
    const expected = computeShiftExpectedCash(db, shift);
    shift.status = 'closed';
    shift.expected_cash = expected;
    shift.counted_cash = round2(counted);
    shift.cash_variance = round2(shift.counted_cash - expected);
    shift.closing_notes = closing_notes ? String(closing_notes).trim() : null;
    shift.closed_at = new Date().toISOString();
    appendAudit(db, 'cashier_shift.closed', req.authUser!, shift.branch_id, 'CashierShift', shift.id, { expected_cash: expected, counted_cash: shift.counted_cash, cash_variance: shift.cash_variance }, req);
    ctx.store.saveDb(db);
    return sendOk(res, serializeShift(db, shift));
  });

  router.get('/payments', requireAuth, requirePermission('payments.view'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const list = db.payments
      .filter((p) => p.branch_id === branchId)
      .sort((a, b) => b.id - a.id)
      .slice(0, 100)
      .map((p) => {
        const order = db.orders.find((o) => o.id === p.order_id);
        return {
          ...p,
          order: order
            ? {
                id: order.id,
                uuid: order.uuid,
                order_number: order.order_number,
                grand_total: order.grand_total,
                payment_status: order.payment_status,
              }
            : null,
          refunds: db.refunds.filter((r) => r.payment_id === p.id),
        };
      });
    return sendOk(res, list);
  });

  router.post('/orders/:uuid/pay', requireAuth, requirePermission('payments.manage'), (req: AuthedRequest, res) => {
    const { tenders, complete_order } = req.body ?? {};
    if (!Array.isArray(tenders) || tenders.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Provide at least one payment tender.', 422);
    }

    const db = ctx.store.loadDb();
    const order = db.orders.find((o) => o.uuid === String(req.params.uuid));
    if (!order) {
      return sendError(res, 'NOT_FOUND', 'Order not found.', 404);
    }
    if (order.status === 'cancelled') {
      return sendError(res, 'ORDER_CANCELLED', 'Cancelled orders cannot accept payments.', 422);
    }

    const idempotencyKey = req.header('Idempotency-Key') ?? null;
    if (idempotencyKey) {
      const replay = db.payments.find(
        (p) => p.branch_id === order.branch_id && p.idempotency_key?.startsWith(`${idempotencyKey}:`)
      );
      if (replay) {
        return sendOk(res, {
          payments: db.payments.filter((p) => p.idempotency_key?.startsWith(`${idempotencyKey}:`)),
          order: serializeOrder(db, order),
          invoice: db.invoices.find((inv) => inv.order_id === order.id) ?? null,
        });
      }
    }

    const paidBefore = round2(
      db.payments.filter((p) => p.order_id === order.id).reduce((s, p) => s + p.amount, 0) -
        db.refunds.filter((r) => r.order_id === order.id).reduce((s, r) => s + r.amount, 0)
    );
    const balanceDue = round2(Math.max(0, order.grand_total - paidBefore));
    if (balanceDue <= 0) {
      return sendError(res, 'ORDER_ALREADY_PAID', 'This order is already fully paid.', 409);
    }

    const validMethods = ['cash', 'card', 'mobile_wallet', 'bank_transfer', 'voucher'];
    let tendersTotal = 0;
    for (const t of tenders) {
      if (!validMethods.includes(String(t.payment_method))) {
        return sendError(res, 'VALIDATION_ERROR', 'Invalid payment method.', 422);
      }
      const amt = round2(Number(t.amount));
      if (amt <= 0 || Number.isNaN(amt)) {
        return sendError(res, 'VALIDATION_ERROR', 'Each tender amount must be greater than zero.', 422);
      }
      if (t.payment_method === 'cash' && t.tendered_amount !== undefined && Number(t.tendered_amount) < amt) {
        return sendError(res, 'INSUFFICIENT_CASH', 'Cash tendered amount cannot be less than applied amount.', 422);
      }
      tendersTotal = round2(tendersTotal + amt);
    }

    if (tendersTotal > balanceDue + 0.01) {
      return sendError(
        res,
        'OVERPAYMENT_NOT_ALLOWED',
        `Applied payment (${tendersTotal}) exceeds balance due (${balanceDue}).`,
        422
      );
    }

    const openShift = db.cashier_shifts.find(
      (s) => s.branch_id === order.branch_id && s.user_id === req.authUser!.id && s.status === 'open'
    );
    const nowIso = new Date().toISOString();
    const createdPayments: LocalDatabase['payments'] = [];

    for (let i = 0; i < tenders.length; i++) {
      const t = tenders[i];
      const amount = round2(Number(t.amount));
      const tendered = t.tendered_amount !== undefined && t.tendered_amount !== '' ? round2(Number(t.tendered_amount)) : amount;
      const changeGiven = t.payment_method === 'cash' ? round2(Math.max(0, tendered - amount)) : 0;
      const payment = {
        id: (db.payments.at(-1)?.id ?? 0) + 1,
        uuid: crypto.randomUUID(),
        branch_id: order.branch_id,
        order_id: order.id,
        cashier_shift_id: openShift?.id ?? null,
        processed_by_user_id: req.authUser!.id,
        payment_method: t.payment_method,
        amount,
        tip_amount: round2(Number(t.tip_amount ?? 0)),
        tendered_amount: tendered,
        change_given: changeGiven,
        reference_number: t.reference_number ? String(t.reference_number).trim() : null,
        status: 'completed' as const,
        idempotency_key: idempotencyKey ? `${idempotencyKey}:${i}` : null,
        paid_at: nowIso,
      };
      db.payments.push(payment);
      createdPayments.push(payment);
    }

    const netPaidAfter = round2(paidBefore + tendersTotal);
    const fullyPaid = netPaidAfter + 0.01 >= order.grand_total;
    order.payment_status = fullyPaid ? 'paid' : 'partially_paid';
    if (fullyPaid && complete_order !== false && order.status !== 'completed') {
      order.status = 'completed';
      order.completed_at = nowIso;
    }

    if (fullyPaid && order.customer_id) {
      const cust = db.customers.find((c) => c.id === order.customer_id);
      if (cust) {
        cust.lifetime_spend = round2(cust.lifetime_spend + order.grand_total);
        cust.visit_count += 1;
        cust.last_visit_at = nowIso;
        const earned = Math.floor(order.grand_total / 10);
        if (earned > 0) {
          cust.loyalty_points += earned;
          db.loyalty_transactions.push({
            id: (db.loyalty_transactions.at(-1)?.id ?? 0) + 1,
            uuid: crypto.randomUUID(),
            customer_id: cust.id,
            branch_id: order.branch_id,
            order_id: order.id,
            type: 'earn',
            points_delta: earned,
            balance_after: cust.loyalty_points,
            notes: `Earned from ${order.order_number}`,
            created_at: nowIso,
          });
        }
      }
    }

    let invoice = db.invoices.find((inv) => inv.order_id === order.id) ?? null;
    if (fullyPaid && !invoice) {
      const branchInvCount = db.invoices.filter((inv) => inv.branch_id === order.branch_id).length + 1;
      const tbl = order.table_id ? db.tables.find((t) => t.id === order.table_id) : null;
      invoice = {
        id: (db.invoices.at(-1)?.id ?? 0) + 1,
        uuid: crypto.randomUUID(),
        branch_id: order.branch_id,
        order_id: order.id,
        invoice_number: `INV-${nowIso.slice(2, 10).replace(/-/g, '')}-${String(branchInvCount).padStart(4, '0')}`,
        currency_code: order.currency_code,
        subtotal: order.subtotal,
        discount_total: order.discount_total,
        tax_total: order.tax_total,
        service_charge_total: order.service_charge_total,
        grand_total: order.grand_total,
        paid_total: netPaidAfter,
        snapshot_payload: {
          restaurant_name: db.restaurant?.name,
          address: db.restaurant ? `${db.restaurant.address_line_1}, ${db.restaurant.city}` : '',
          phone: db.restaurant?.phone,
          receipt_header: db.restaurant?.settings.receipt_header,
          receipt_footer: db.restaurant?.settings.receipt_footer,
          order_number: order.order_number,
          order_type: order.order_type,
          table_number: tbl?.table_number ?? null,
          cashier_name: req.authUser!.name,
          items: order.items.filter((it) => it.status !== 'cancelled'),
        },
        issued_at: nowIso,
      };
      db.invoices.push(invoice);
    }

    appendAudit(db, 'order.paid', req.authUser!, order.branch_id, 'Order', order.id, { payment_status: order.payment_status, amount: tendersTotal }, req);
    ctx.store.saveDb(db);
    enqueueOutboxEvent(ctx.store, db, 'order', order.uuid, 'payment', { payment_status: order.payment_status, amount: tendersTotal }, order.branch_id);
    ctx.ws.emitOrderEvents(db, order, 'order.updated');

    return sendOk(
      res,
      {
        payments: createdPayments,
        order: serializeOrder(db, order),
        invoice,
      },
      201
    );
  });

  router.post('/payments/:uuid/refund', requireAuth, requirePermission('orders.refund'), (req: AuthedRequest, res) => {
    const { amount, refund_method, reason } = req.body ?? {};
    if (!reason || !String(reason).trim() || Number(amount) <= 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Refund amount and reason are required.', 422);
    }
    const db = ctx.store.loadDb();
    const payment = db.payments.find((p) => p.uuid === String(req.params.uuid));
    if (!payment) {
      return sendError(res, 'NOT_FOUND', 'Payment record not found.', 404);
    }
    const refundedSoFar = db.refunds.filter((r) => r.payment_id === payment.id).reduce((s, r) => s + r.amount, 0);
    const remaining = round2(payment.amount - refundedSoFar);
    const refundAmt = round2(Number(amount));
    if (refundAmt > remaining) {
      return sendError(res, 'REFUND_EXCEEDS_PAYMENT', `Maximum refundable amount is ${remaining}.`, 422);
    }

    const openShift = db.cashier_shifts.find(
      (s) => s.branch_id === payment.branch_id && s.user_id === req.authUser!.id && s.status === 'open'
    );
    const refund = {
      id: (db.refunds.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      branch_id: payment.branch_id,
      order_id: payment.order_id,
      payment_id: payment.id,
      cashier_shift_id: openShift?.id ?? null,
      refunded_by_user_id: req.authUser!.id,
      refund_method: refund_method === 'cash' ? ('cash' as const) : ('original_method' as const),
      amount: refundAmt,
      reason: String(reason).trim(),
      refunded_at: new Date().toISOString(),
    };
    db.refunds.push(refund);
    payment.status = refundedSoFar + refundAmt + 0.01 >= payment.amount ? 'refunded' : 'partially_refunded';

    const order = db.orders.find((o) => o.id === payment.order_id);
    if (order) {
      const netPaid = round2(
        db.payments.filter((p) => p.order_id === order.id).reduce((s, p) => s + p.amount, 0) -
          db.refunds.filter((r) => r.order_id === order.id).reduce((s, r) => s + r.amount, 0)
      );
      order.payment_status = netPaid <= 0 ? 'refunded' : netPaid + 0.01 >= order.grand_total ? 'paid' : 'partially_paid';
    }

    appendAudit(db, 'payment.refunded', req.authUser!, payment.branch_id, 'Refund', refund.id, { amount: refundAmt, reason: refund.reason }, req);
    ctx.store.saveDb(db);
    return sendOk(res, refund, 201);
  });

  router.get('/invoices', requireAuth, requirePermission('payments.view'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const list = db.invoices
      .filter((inv) => inv.branch_id === branchId)
      .sort((a, b) => b.id - a.id)
      .slice(0, 100);
    return sendOk(res, list);
  });

  router.get('/finance/categories', requireAuth, requirePermission('finance.manage'), (_req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    ensureDefaultExpenseCategories(db, restId);
    const rows = db.expense_categories
      .filter((c) => c.restaurant_id === restId)
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name));
    return sendOk(res, rows);
  });

  router.post('/finance/categories', requireAuth, requirePermission('finance.manage'), (req: AuthedRequest, res) => {
    const { name, code } = req.body ?? {};
    if (!name || !String(name).trim() || !code || !String(code).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Category name and code are required.', 422);
    }
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const normCode = String(code).trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    if (db.expense_categories.some((c) => c.restaurant_id === restId && c.code === normCode)) {
      return sendError(res, 'DUPLICATE_CODE', 'An expense category with this code already exists.', 422);
    }
    const cat: LocalDatabase['expense_categories'][number] = {
      id: (db.expense_categories.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      restaurant_id: restId,
      name: String(name).trim().slice(0, 120),
      code: normCode.slice(0, 40),
      is_system: false,
    };
    db.expense_categories.push(cat);
    ctx.store.saveDb(db);
    return sendOk(res, cat, 201);
  });

  router.get('/finance/expenses', requireAuth, requirePermission('finance.manage'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    ensureDefaultExpenseCategories(db, restId);
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const from = req.query.from ? String(req.query.from) : undefined;
    const to = req.query.to ? String(req.query.to) : undefined;
    const rows = db.expenses
      .filter((e) => e.restaurant_id === restId && e.branch_id === branchId && inDateWindow(e.incurred_at, from, to))
      .slice()
      .sort((a, b) => b.incurred_at.localeCompare(a.incurred_at) || b.id - a.id)
      .slice(0, 200)
      .map((e) => ({
        ...e,
        category: db.expense_categories.find((c) => c.id === e.expense_category_id) ?? null,
      }));
    return sendOk(res, rows);
  });

  router.post('/finance/expenses', requireAuth, requirePermission('finance.manage'), (req: AuthedRequest, res) => {
    const {
      branch_id,
      expense_category_id,
      vendor_name,
      description,
      amount,
      payment_method,
      reference_number,
      incurred_at,
      notes,
    } = req.body ?? {};
    const amt = round2(Number(amount));
    if (!expense_category_id || !vendor_name || !description || !(amt > 0)) {
      return sendError(res, 'VALIDATION_ERROR', 'Category, vendor, description, and positive amount are required.', 422);
    }
    if (!['cash', 'card', 'bank_transfer', 'mobile_wallet'].includes(String(payment_method))) {
      return sendError(res, 'VALIDATION_ERROR', 'Invalid expense payment method.', 422);
    }
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    ensureDefaultExpenseCategories(db, restId);
    const branchId = branch_id ? Number(branch_id) : (req.authUser!.default_branch_id ?? 1);
    const cat = db.expense_categories.find((c) => c.restaurant_id === restId && c.id === Number(expense_category_id));
    if (!cat) {
      return sendError(res, 'NOT_FOUND', 'Expense category not found.', 404);
    }
    const expense: LocalDatabase['expenses'][number] = {
      id: (db.expenses.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      restaurant_id: restId,
      branch_id: branchId,
      expense_category_id: cat.id,
      recorded_by_user_id: req.authUser!.id,
      reference_number: reference_number ? String(reference_number).trim().slice(0, 64) : null,
      vendor_name: String(vendor_name).trim().slice(0, 160),
      description: String(description).trim().slice(0, 255),
      amount: amt,
      payment_method,
      incurred_at: incurred_at ? new Date(String(incurred_at)).toISOString() : new Date().toISOString(),
      notes: notes ? String(notes).trim().slice(0, 500) : null,
    };
    db.expenses.push(expense);
    appendAudit(db, 'expense.created', req.authUser!, branchId, 'Expense', expense.id, { amount: amt, category: cat.code }, req);
    ctx.store.saveDb(db);
    return sendOk(res, { ...expense, category: cat }, 201);
  });

  router.get('/hr/profiles', requireAuth, requirePermission('staff.manage'), (_req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const rows = db.users
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((u) => ({
        user_id: u.id,
        name: u.name,
        email: u.email,
        is_active: u.is_active,
        default_branch_id: u.default_branch_id,
        roles: u.roles.map((r) => r.name),
        profile: db.staff_profiles.find((p) => p.user_id === u.id) ?? null,
      }));
    return sendOk(res, rows);
  });

  router.post('/hr/profiles', requireAuth, requirePermission('staff.manage'), (req: AuthedRequest, res) => {
    const { user_id, branch_id, job_title, employment_type, pay_basis, base_salary, hourly_rate, hired_on } = req.body ?? {};
    if (!user_id || !job_title || !String(job_title).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Staff member and job title are required.', 422);
    }
    if (!['full_time', 'part_time', 'contract'].includes(String(employment_type)) || !['monthly', 'hourly'].includes(String(pay_basis))) {
      return sendError(res, 'VALIDATION_ERROR', 'Invalid employment type or pay basis.', 422);
    }
    const db = ctx.store.loadDb();
    const staff = db.users.find((u) => u.id === Number(user_id));
    if (!staff) {
      return sendError(res, 'NOT_FOUND', 'Staff member not found.', 404);
    }
    let profile = db.staff_profiles.find((p) => p.user_id === staff.id);
    if (!profile) {
      profile = {
        id: (db.staff_profiles.at(-1)?.id ?? 0) + 1,
        uuid: crypto.randomUUID(),
        user_id: staff.id,
        branch_id: branch_id ? Number(branch_id) : staff.default_branch_id,
        job_title: String(job_title).trim().slice(0, 120),
        employment_type,
        pay_basis,
        base_salary: round2(Math.max(0, Number(base_salary ?? 0))),
        hourly_rate: round2(Math.max(0, Number(hourly_rate ?? 0))),
        hired_on: hired_on ? String(hired_on) : null,
        is_active: true,
      };
      db.staff_profiles.push(profile);
    } else {
      profile.branch_id = branch_id ? Number(branch_id) : staff.default_branch_id;
      profile.job_title = String(job_title).trim().slice(0, 120);
      profile.employment_type = employment_type;
      profile.pay_basis = pay_basis;
      profile.base_salary = round2(Math.max(0, Number(base_salary ?? 0)));
      profile.hourly_rate = round2(Math.max(0, Number(hourly_rate ?? 0)));
      profile.hired_on = hired_on ? String(hired_on) : null;
    }
    appendAudit(db, 'hr.profile_saved', req.authUser!, profile.branch_id, 'StaffProfile', profile.id, { user_id: staff.id }, req);
    ctx.store.saveDb(db);
    return sendOk(res, profile, 201);
  });

  router.get('/hr/attendance', requireAuth, requirePermission('staff.manage'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const rows = db.staff_attendance_logs
      .filter((a) => a.branch_id === branchId)
      .slice(-150)
      .reverse()
      .map((a) => {
        const u = db.users.find((usr) => usr.id === a.user_id);
        return {
          ...a,
          user: u ? { id: u.id, name: u.name, email: u.email } : null,
        };
      });
    return sendOk(res, rows);
  });

  router.post('/hr/attendance/clock-in', requireAuth, requirePermission('staff.manage'), (req: AuthedRequest, res) => {
    const { branch_id, user_id, notes } = req.body ?? {};
    const db = ctx.store.loadDb();
    const staff = db.users.find((u) => u.id === Number(user_id));
    if (!staff) {
      return sendError(res, 'NOT_FOUND', 'Staff member not found.', 404);
    }
    if (db.staff_attendance_logs.some((a) => a.user_id === staff.id && !a.clock_out_at)) {
      return sendError(res, 'ALREADY_CLOCKED_IN', 'This staff member already has an open attendance shift.', 409);
    }
    const branchId = branch_id ? Number(branch_id) : (req.authUser!.default_branch_id ?? 1);
    const log: LocalDatabase['staff_attendance_logs'][number] = {
      id: (db.staff_attendance_logs.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      branch_id: branchId,
      user_id: staff.id,
      clock_in_at: new Date().toISOString(),
      clock_out_at: null,
      minutes_worked: 0,
      notes: notes ? String(notes).trim().slice(0, 255) : null,
    };
    db.staff_attendance_logs.push(log);
    ctx.store.saveDb(db);
    return sendOk(res, { ...log, user: { id: staff.id, name: staff.name, email: staff.email } }, 201);
  });

  router.post('/hr/attendance/:uuid/clock-out', requireAuth, requirePermission('staff.manage'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const log = db.staff_attendance_logs.find((a) => a.uuid === String(req.params.uuid));
    if (!log) {
      return sendError(res, 'NOT_FOUND', 'Attendance record not found.', 404);
    }
    if (log.clock_out_at) {
      return sendError(res, 'ALREADY_CLOCKED_OUT', 'This attendance entry is already clocked out.', 409);
    }
    const now = new Date();
    const diffMs = Math.max(60000, now.getTime() - new Date(log.clock_in_at).getTime());
    log.clock_out_at = now.toISOString();
    log.minutes_worked = Math.max(1, Math.round(diffMs / 60000));
    ctx.store.saveDb(db);
    const u = db.users.find((usr) => usr.id === log.user_id);
    return sendOk(res, { ...log, user: u ? { id: u.id, name: u.name, email: u.email } : null });
  });

  router.get('/hr/payroll', requireAuth, requirePermission('finance.manage'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const rows = db.payroll_runs
      .filter((r) => r.restaurant_id === restId && r.branch_id === branchId)
      .slice(-50)
      .reverse();
    return sendOk(res, rows);
  });

  router.post('/hr/payroll/generate', requireAuth, requirePermission('finance.manage'), (req: AuthedRequest, res) => {
    const { branch_id, period_label, period_start, period_end, adjustments } = req.body ?? {};
    if (!period_label || !period_start || !period_end) {
      return sendError(res, 'VALIDATION_ERROR', 'Period label, start date, and end date are required.', 422);
    }
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = branch_id ? Number(branch_id) : (req.authUser!.default_branch_id ?? 1);
    const profiles = db.staff_profiles.filter((p) => p.is_active && (p.branch_id === branchId || p.branch_id === null));
    if (profiles.length === 0) {
      return sendError(res, 'NO_STAFF_PROFILES', 'Configure at least one staff compensation profile before running payroll.', 422);
    }

    const adjList = Array.isArray(adjustments) ? (adjustments as Array<Record<string, unknown>>) : [];
    const runId = (db.payroll_runs.at(-1)?.id ?? 0) + 1;
    let piSeq = db.payroll_runs.reduce((max, r) => Math.max(max, ...r.items.map((i) => i.id), 0), 0);

    let totalGross = 0;
    let totalDeductions = 0;
    let totalNet = 0;
    const items: LocalDatabase['payroll_runs'][number]['items'] = [];

    for (const prof of profiles) {
      const staff = db.users.find((u) => u.id === prof.user_id);
      const mins = db.staff_attendance_logs
        .filter((a) => a.branch_id === branchId && a.user_id === prof.user_id && inDateWindow(a.clock_in_at, String(period_start), String(period_end)))
        .reduce((s, a) => s + a.minutes_worked, 0);
      const hours = round2(mins / 60);
      const basePay = prof.pay_basis === 'hourly' ? round2(hours * prof.hourly_rate) : round2(prof.base_salary);
      const adj = adjList.find((x) => Number(x.user_id) === prof.user_id);
      const bonusPay = round2(Math.max(0, Number(adj?.bonus_pay ?? 0)));
      const deductions = round2(Math.max(0, Number(adj?.deductions ?? 0)));
      const gross = round2(basePay + bonusPay);
      const net = round2(Math.max(0, gross - deductions));

      items.push({
        id: ++piSeq,
        payroll_run_id: runId,
        user_id: prof.user_id,
        staff_name: staff?.name ?? `Staff #${prof.user_id}`,
        hours_worked: hours,
        base_pay: basePay,
        overtime_pay: 0,
        bonus_pay: bonusPay,
        deductions,
        net_pay: net,
      });

      totalGross += gross;
      totalDeductions += deductions;
      totalNet += net;
    }

    const run: LocalDatabase['payroll_runs'][number] = {
      id: runId,
      uuid: crypto.randomUUID(),
      restaurant_id: restId,
      branch_id: branchId,
      generated_by_user_id: req.authUser!.id,
      period_label: String(period_label).trim().slice(0, 80),
      period_start: String(period_start),
      period_end: String(period_end),
      status: 'draft',
      total_gross: round2(totalGross),
      total_deductions: round2(totalDeductions),
      total_net: round2(totalNet),
      paid_at: null,
      items,
    };
    db.payroll_runs.push(run);
    appendAudit(db, 'hr.payroll_generated', req.authUser!, branchId, 'PayrollRun', run.id, { period: run.period_label, total_net: run.total_net }, req);
    ctx.store.saveDb(db);
    return sendOk(res, run, 201);
  });

  router.post('/hr/payroll/:uuid/pay', requireAuth, requirePermission('finance.manage'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const run = db.payroll_runs.find((r) => r.restaurant_id === restId && r.uuid === String(req.params.uuid));
    if (!run) {
      return sendError(res, 'NOT_FOUND', 'Payroll run not found.', 404);
    }
    if (run.status === 'paid') {
      return sendError(res, 'PAYROLL_ALREADY_PAID', 'This payroll run has already been paid.', 409);
    }
    ensureDefaultExpenseCategories(db, restId);
    const payrollCat = db.expense_categories.find((c) => c.restaurant_id === restId && c.code === 'PAYROLL');
    const nowIso = new Date().toISOString();
    run.status = 'paid';
    run.paid_at = nowIso;

    if (payrollCat && run.total_net > 0) {
      db.expenses.push({
        id: (db.expenses.at(-1)?.id ?? 0) + 1,
        uuid: crypto.randomUUID(),
        restaurant_id: restId,
        branch_id: run.branch_id,
        expense_category_id: payrollCat.id,
        recorded_by_user_id: req.authUser!.id,
        reference_number: `PAY-${run.id}`,
        vendor_name: 'Staff Payroll Disbursement',
        description: `Payroll Run: ${run.period_label}`,
        amount: run.total_net,
        payment_method: 'bank_transfer',
        incurred_at: nowIso,
        notes: null,
      });
    }

    appendAudit(db, 'hr.payroll_paid', req.authUser!, run.branch_id, 'PayrollRun', run.id, { total_net: run.total_net }, req);
    ctx.store.saveDb(db);
    return sendOk(res, run);
  });

  router.get('/crm/customers', requireAuth, requirePermission('crm.manage'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const q = req.query.q ? String(req.query.q).trim().toLowerCase() : '';
    const rows = db.customers
      .filter((c) => c.restaurant_id === restId && (!q || c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q)))
      .slice(-150)
      .reverse();
    return sendOk(res, rows);
  });

  router.post('/crm/customers', requireAuth, requirePermission('crm.manage'), (req: AuthedRequest, res) => {
    const { name, phone, email, notes, initial_points } = req.body ?? {};
    if (!name || !String(name).trim() || !phone || !String(phone).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Customer name and phone number are required.', 422);
    }
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const normPhone = String(phone).trim();
    if (db.customers.some((c) => c.restaurant_id === restId && c.phone === normPhone)) {
      return sendError(res, 'DUPLICATE_CUSTOMER', 'A customer with this phone number already exists.', 422);
    }
    const pts = Math.max(0, Math.floor(Number(initial_points ?? 0)));
    const customer: LocalDatabase['customers'][number] = {
      id: (db.customers.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      restaurant_id: restId,
      name: String(name).trim().slice(0, 160),
      phone: normPhone.slice(0, 40),
      email: email ? String(email).trim().slice(0, 160) : null,
      loyalty_points: pts,
      lifetime_spend: 0,
      visit_count: 0,
      notes: notes ? String(notes).trim().slice(0, 500) : null,
      last_visit_at: null,
    };
    db.customers.push(customer);
    if (pts > 0) {
      db.loyalty_transactions.push({
        id: (db.loyalty_transactions.at(-1)?.id ?? 0) + 1,
        uuid: crypto.randomUUID(),
        customer_id: customer.id,
        branch_id: req.authUser!.default_branch_id,
        order_id: null,
        type: 'adjust',
        points_delta: pts,
        balance_after: pts,
        notes: 'Welcome loyalty bonus',
        created_at: new Date().toISOString(),
      });
    }
    appendAudit(db, 'customer.created', req.authUser!, req.authUser!.default_branch_id, 'Customer', customer.id, { phone: normPhone }, req);
    ctx.store.saveDb(db);
    return sendOk(res, customer, 201);
  });

  router.get('/crm/customers/:uuid/transactions', requireAuth, requirePermission('crm.manage'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const customer = db.customers.find((c) => c.restaurant_id === restId && c.uuid === String(req.params.uuid));
    if (!customer) {
      return sendError(res, 'NOT_FOUND', 'Customer not found.', 404);
    }
    const rows = db.loyalty_transactions.filter((t) => t.customer_id === customer.id).slice(-100).reverse();
    return sendOk(res, rows);
  });

  router.post('/crm/customers/:uuid/loyalty', requireAuth, requirePermission('crm.manage'), (req: AuthedRequest, res) => {
    const { points_delta, notes } = req.body ?? {};
    const delta = Math.trunc(Number(points_delta));
    if (!delta || !notes || !String(notes).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Non-zero points delta and notes are required.', 422);
    }
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const customer = db.customers.find((c) => c.restaurant_id === restId && c.uuid === String(req.params.uuid));
    if (!customer) {
      return sendError(res, 'NOT_FOUND', 'Customer not found.', 404);
    }
    const nextBalance = customer.loyalty_points + delta;
    if (nextBalance < 0) {
      return sendError(res, 'INSUFFICIENT_POINTS', 'Customer loyalty points balance cannot drop below zero.', 422);
    }
    customer.loyalty_points = nextBalance;
    const tx: LocalDatabase['loyalty_transactions'][number] = {
      id: (db.loyalty_transactions.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      customer_id: customer.id,
      branch_id: req.authUser!.default_branch_id,
      order_id: null,
      type: 'adjust',
      points_delta: delta,
      balance_after: nextBalance,
      notes: String(notes).trim().slice(0, 300),
      created_at: new Date().toISOString(),
    };
    db.loyalty_transactions.push(tx);
    ctx.store.saveDb(db);
    return sendOk(res, { customer, transaction: tx });
  });

  router.get('/crm/coupons', requireAuth, requirePermission('crm.manage'), (_req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    return sendOk(res, db.coupons.filter((c) => c.restaurant_id === restId).slice().reverse());
  });

  router.post('/crm/coupons', requireAuth, requirePermission('crm.manage'), (req: AuthedRequest, res) => {
    const { code, description, discount_type, discount_value, min_order_amount, max_discount_amount, usage_limit, expires_at } = req.body ?? {};
    const val = round2(Number(discount_value));
    if (!code || !String(code).trim() || !description || !String(description).trim() || !(val > 0)) {
      return sendError(res, 'VALIDATION_ERROR', 'Coupon code, description, and positive value are required.', 422);
    }
    if (!['percentage', 'fixed'].includes(String(discount_type))) {
      return sendError(res, 'VALIDATION_ERROR', 'discount_type must be percentage or fixed.', 422);
    }
    if (discount_type === 'percentage' && val > 100) {
      return sendError(res, 'INVALID_PERCENTAGE', 'Percentage discount cannot exceed 100%.', 422);
    }
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const normCode = String(code).trim().toUpperCase();
    if (db.coupons.some((c) => c.restaurant_id === restId && c.code === normCode)) {
      return sendError(res, 'DUPLICATE_COUPON', 'A coupon with this code already exists.', 422);
    }
    const coupon: LocalDatabase['coupons'][number] = {
      id: (db.coupons.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      restaurant_id: restId,
      code: normCode.slice(0, 40),
      description: String(description).trim().slice(0, 255),
      discount_type,
      discount_value: val,
      min_order_amount: round2(Math.max(0, Number(min_order_amount ?? 0))),
      max_discount_amount:
        max_discount_amount !== undefined && max_discount_amount !== null && max_discount_amount !== ''
          ? round2(Math.max(0, Number(max_discount_amount)))
          : null,
      usage_limit: usage_limit ? Math.max(1, Math.floor(Number(usage_limit))) : null,
      times_used: 0,
      starts_at: null,
      expires_at: expires_at ? new Date(String(expires_at)).toISOString() : null,
      is_active: true,
    };
    db.coupons.push(coupon);
    ctx.store.saveDb(db);
    return sendOk(res, coupon, 201);
  });

  router.patch('/crm/coupons/:uuid/toggle', requireAuth, requirePermission('crm.manage'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const coupon = db.coupons.find((c) => c.restaurant_id === restId && c.uuid === String(req.params.uuid));
    if (!coupon) {
      return sendError(res, 'NOT_FOUND', 'Coupon not found.', 404);
    }
    coupon.is_active = !coupon.is_active;
    ctx.store.saveDb(db);
    return sendOk(res, coupon);
  });

  router.post('/orders/:uuid/apply-coupon', requireAuth, requirePermission('payments.manage'), (req: AuthedRequest, res) => {
    const { code, customer_id } = req.body ?? {};
    if (!code || !String(code).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Coupon code is required.', 422);
    }
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const order = db.orders.find((o) => o.restaurant_id === restId && o.uuid === String(req.params.uuid));
    if (!order) {
      return sendError(res, 'NOT_FOUND', 'Order not found.', 404);
    }
    if (order.payment_status === 'paid' || order.status === 'cancelled') {
      return sendError(res, 'ORDER_LOCKED', 'Discounts cannot be applied to paid or cancelled orders.', 422);
    }
    const normCode = String(code).trim().toUpperCase();
    const coupon = db.coupons.find((c) => c.restaurant_id === restId && c.code === normCode);
    if (!coupon || !coupon.is_active) {
      return sendError(res, 'INVALID_COUPON', 'Coupon code is invalid or inactive.', 422);
    }
    if (coupon.expires_at && new Date(coupon.expires_at).getTime() < Date.now()) {
      return sendError(res, 'COUPON_EXPIRED', 'This coupon has expired.', 422);
    }
    if (coupon.usage_limit !== null && coupon.times_used >= coupon.usage_limit) {
      return sendError(res, 'COUPON_LIMIT_REACHED', 'Coupon usage limit has been reached.', 422);
    }
    if (order.subtotal < coupon.min_order_amount) {
      return sendError(res, 'MIN_ORDER_NOT_MET', `Minimum subtotal of ${coupon.min_order_amount} is required.`, 422);
    }

    let discount =
      coupon.discount_type === 'percentage'
        ? round2(order.subtotal * (coupon.discount_value / 100))
        : round2(coupon.discount_value);
    if (coupon.max_discount_amount !== null) {
      discount = Math.min(discount, coupon.max_discount_amount);
    }
    discount = Math.min(discount, order.subtotal);

    order.discount_total = discount;
    order.coupon_code = coupon.code;
    if (customer_id) {
      order.customer_id = Number(customer_id);
    }
    coupon.times_used += 1;
    recalculateOrder(db, order);
    ctx.store.saveDb(db);
    ctx.ws.emitOrderEvents(db, order, 'order.updated');
    return sendOk(res, serializeOrder(db, order));
  });

  router.get('/reports/summary', requireAuth, requirePermission('reports.view'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const from = req.query.from ? String(req.query.from) : undefined;
    const to = req.query.to ? String(req.query.to) : undefined;
    return sendOk(res, buildReportsSummary(db, restId, branchId, from, to));
  });

  router.get('/reports/export', requireAuth, requirePermission('reports.view'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const from = req.query.from ? String(req.query.from) : undefined;
    const to = req.query.to ? String(req.query.to) : undefined;
    const dataset = String(req.query.dataset || 'sales').replace(/[^a-z]/g, '') || 'sales';

    const lines: string[] = [];
    const pushRow = (cells: unknown[]) => lines.push(cells.map(escapeCsvField).join(','));

    if (dataset === 'expenses') {
      pushRow(['Date', 'Vendor', 'Category', 'Description', 'Payment Method', 'Amount', 'Reference']);
      const rows = db.expenses
        .filter((e) => e.restaurant_id === restId && e.branch_id === branchId && inDateWindow(e.incurred_at, from, to))
        .sort((a, b) => b.incurred_at.localeCompare(a.incurred_at));
      for (const r of rows) {
        const cat = db.expense_categories.find((c) => c.id === r.expense_category_id);
        pushRow([r.incurred_at, r.vendor_name, cat?.name ?? '', r.description, r.payment_method, r.amount.toFixed(2), r.reference_number ?? '']);
      }
    } else if (dataset === 'inventory') {
      pushRow(['SKU', 'Ingredient', 'Category', 'Base Unit', 'Current Stock', 'Reorder Point', 'Unit Cost', 'Valuation']);
      const rows = db.ingredients.filter((i) => i.restaurant_id === restId && i.branch_id === branchId);
      for (const i of rows) {
        pushRow([
          i.sku,
          i.name,
          i.category,
          i.base_unit,
          i.current_stock.toFixed(4),
          i.reorder_point.toFixed(4),
          i.unit_cost.toFixed(4),
          (Math.max(0, i.current_stock) * i.unit_cost).toFixed(2),
        ]);
      }
    } else if (dataset === 'pnl') {
      const summary = buildReportsSummary(db, restId, branchId, from, to);
      pushRow(['Metric', 'Amount']);
      pushRow(['Net Sales', summary.sales.net_sales.toFixed(2)]);
      pushRow(['Estimated Recipe COGS', (-summary.costs.recipe_cogs).toFixed(2)]);
      pushRow(['Wastage Cost', (-summary.costs.wastage_cost).toFixed(2)]);
      pushRow(['Operating Expenses (incl. Paid Payroll)', (-summary.costs.operating_expenses).toFixed(2)]);
      pushRow(['Net Profit', summary.pnl.net_profit.toFixed(2)]);
    } else {
      pushRow(['Order Number', 'Type', 'Status', 'Payment Status', 'Subtotal', 'Discount', 'Tax', 'Service Charge', 'Grand Total', 'Created At']);
      const orders = db.orders
        .filter((o) => o.restaurant_id === restId && o.branch_id === branchId && inDateWindow(o.created_at, from, to))
        .slice()
        .reverse();
      for (const o of orders) {
        pushRow([
          o.order_number,
          o.order_type,
          o.status,
          o.payment_status,
          o.subtotal.toFixed(2),
          o.discount_total.toFixed(2),
          o.tax_total.toFixed(2),
          o.service_charge_total.toFixed(2),
          o.grand_total.toFixed(2),
          o.created_at,
        ]);
      }
    }

    res.setHeader('Content-Type', 'text/csv; charset=UTF-8');
    res.setHeader('Content-Disposition', `attachment; filename="${dataset}-report-b${branchId}.csv"`);
    return res.status(200).send(lines.join('\r\n'));
  });

  return router;
}
