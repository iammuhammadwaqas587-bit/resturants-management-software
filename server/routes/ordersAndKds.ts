import crypto from 'node:crypto';
import { Router, type Request } from 'express';
import {
  appendOrderItemsAndTickets,
  hydrateProduct,
  recalculateOrder,
  restoreInventoryForOrderItems,
  serializeOrder,
} from '../lib/domainHelpers';
import {
  appendAudit,
  createAuthMiddleware,
  enqueueOutboxEvent,
  resolveUserPermissions,
  round2,
  sendError,
  sendOk,
  sha256,
  type AuthedRequest,
  type ServerContext,
} from '../lib/http';
import type { LocalDatabase } from '../types/database';

export function createOrdersAndKdsRouter(ctx: ServerContext): Router {
  const router = Router();
  const { requireAuth, requirePermission } = createAuthMiddleware(ctx.store);

  const resolveCustomerGuest = (db: LocalDatabase, req: Request) => {
    const guestToken = req.header('X-Table-Session-Token');
    if (!guestToken) {
      return { error: { code: 'MISSING_SESSION_TOKEN', message: 'Table session token is required.', status: 401 } };
    }
    const tokenHash = sha256(guestToken);
    for (const s of db.table_sessions) {
      const g = s.guests.find((guest) => guest.guest_token_hash === tokenHash);
      if (g) {
        if (s.status !== 'active' || (s.expires_at && new Date(s.expires_at).getTime() < Date.now())) {
          return { error: { code: 'SESSION_CLOSED', message: 'This dining session has ended.', status: 409 } };
        }
        return { session: s, guest: g };
      }
    }
    return { error: { code: 'INVALID_SESSION_TOKEN', message: 'Guest session token was not recognized.', status: 401 } };
  };

  const syncParentOrderStatusFromTickets = (
    db: LocalDatabase,
    order: LocalDatabase['orders'][number],
    actorId: number
  ) => {
    if (order.status === 'completed' || order.status === 'cancelled') return;
    const activeTickets = db.kitchen_tickets.filter((kt) => kt.order_id === order.id && kt.status !== 'cancelled');
    if (activeTickets.length === 0) return;

    const statuses = activeTickets.map((kt) => kt.status);
    let target: LocalDatabase['orders'][number]['status'] = order.status;
    if (statuses.every((s) => s === 'served')) {
      target = 'served';
    } else if (statuses.every((s) => s === 'ready' || s === 'served')) {
      target = 'ready';
    } else if (statuses.some((s) => s === 'preparing' || s === 'ready' || s === 'served')) {
      target = 'preparing';
    } else {
      target = 'confirmed';
    }

    if (target !== order.status) {
      const previous = order.status;
      const nowIso = new Date().toISOString();
      order.status = target;
      if (target === 'ready') order.ready_at = nowIso;
      if (target === 'served') order.served_at = nowIso;
      order.status_history.push({
        id: (order.status_history.at(-1)?.id ?? 0) + 1,
        order_id: order.id,
        changed_by_user_id: actorId,
        from_status: previous,
        to_status: target,
        notes: 'Synchronized from Kitchen Display',
        created_at: nowIso,
      });
    }
  };

  const serializeKdsTicket = (db: LocalDatabase, ticket: LocalDatabase['kitchen_tickets'][number]) => {
    const order = db.orders.find((o) => o.id === ticket.order_id);
    const table = order?.table_id ? db.tables.find((t) => t.id === order.table_id) : null;
    const station = ticket.kitchen_station_id
      ? db.kitchen_stations.find((s) => s.id === ticket.kitchen_station_id)
      : null;

    return {
      ...ticket,
      order_uuid: order?.uuid ?? null,
      order_number: order?.order_number ?? 'ORD',
      order_type: order?.order_type ?? 'dine_in',
      order_source: order?.source ?? 'waiter',
      customer_name: order?.customer_name ?? null,
      order_notes: order?.notes ?? null,
      table: table ? { id: table.id, table_number: table.table_number, name: table.name } : null,
      station_name: station?.name ?? 'Main Kitchen',
      items: ticket.items.map((ti) => {
        const oi = order?.items.find((i) => i.id === ti.order_item_id);
        return {
          id: ti.id,
          order_item_id: ti.order_item_id,
          status: ti.status,
          product_name: oi?.product_name ?? 'Menu Item',
          variation_name: oi?.variation_name ?? null,
          quantity: oi?.quantity ?? 1,
          notes: oi?.notes ?? null,
          cancellation_reason: oi?.cancellation_reason ?? null,
          modifiers:
            oi?.modifiers.map((m) => ({
              modifier_group_name: m.modifier_group_name,
              modifier_name: m.modifier_name,
            })) ?? [],
        };
      }),
    };
  };

  router.get('/customer/menu/:qrToken', (req, res) => {
    const qrToken = String(req.params.qrToken);
    const db = ctx.store.loadDb();
    const table = db.tables.find((t) => t.qr_token === qrToken && t.is_active !== false);
    if (!table) {
      return sendError(res, 'INVALID_QR_TOKEN', 'This table QR code is invalid or has been rotated.', 404);
    }
    const branch = db.branches.find((b) => b.id === table.branch_id) ?? db.branches[0];
    const floor = db.floors.find((f) => f.id === table.floor_id);

    const menus = db.menus
      .filter((m) => m.is_active && (m.branch_id === null || m.branch_id === branch?.id))
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((menu) => ({
        ...menu,
        categories: db.menu_categories
          .filter((c) => c.menu_id === menu.id && c.is_active)
          .sort((a, b) => a.sort_order - b.sort_order)
          .map((cat) => ({
            ...cat,
            products: db.products
              .filter(
                (p) =>
                  p.category_id === cat.id &&
                  p.is_available &&
                  (p.branch_ids.length === 0 || !branch || p.branch_ids.includes(branch.id))
              )
              .sort((a, b) => a.sort_order - b.sort_order)
              .map((p) => hydrateProduct(db, p)),
          })),
      }));

    return sendOk(res, {
      restaurant: {
        name: db.restaurant?.name ?? 'Smart Restaurant',
        currency_code: db.restaurant?.currency_code ?? 'USD',
        currency_symbol: db.restaurant?.currency_symbol ?? '$',
        default_tax_rate: db.restaurant?.default_tax_rate ?? 0,
        tax_inclusive: db.restaurant?.tax_inclusive ?? false,
        service_charge_rate: db.restaurant?.service_charge_rate ?? 0,
      },
      branch: {
        id: branch?.id ?? 1,
        name: branch?.name ?? 'Main Branch',
      },
      table: {
        table_number: table.table_number,
        name: table.name,
        floor_name: floor?.name ?? null,
      },
      menus,
    });
  });

  router.get('/customer/orders', (req, res) => {
    const db = ctx.store.loadDb();
    const resolved = resolveCustomerGuest(db, req);
    if ('error' in resolved && resolved.error) {
      return sendError(res, resolved.error.code, resolved.error.message, resolved.error.status);
    }
    const orders = db.orders
      .filter((o) => o.table_session_id === resolved.session.id)
      .sort((a, b) => b.id - a.id)
      .map((o) => serializeOrder(db, o));
    return sendOk(res, orders);
  });

  router.post('/customer/orders', (req, res) => {
    const db = ctx.store.loadDb();
    const resolved = resolveCustomerGuest(db, req);
    if ('error' in resolved && resolved.error) {
      return sendError(res, resolved.error.code, resolved.error.message, resolved.error.status);
    }
    const { items, notes } = req.body ?? {};
    if (!Array.isArray(items) || items.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Select at least one menu item before submitting an order.', 422);
    }

    const idempotencyKey = req.header('Idempotency-Key') ?? null;
    if (idempotencyKey) {
      const existing = db.orders.find(
        (o) => o.branch_id === resolved.session.branch_id && o.idempotency_key === idempotencyKey
      );
      if (existing) {
        return sendOk(res, serializeOrder(db, existing), 200);
      }
    }

    const nowIso = new Date().toISOString();
    const orderId = (db.orders.at(-1)?.id ?? 0) + 1;
    const branchOrderCount = db.orders.filter((o) => o.branch_id === resolved.session.branch_id).length + 1;
    const order: LocalDatabase['orders'][number] = {
      id: orderId,
      uuid: crypto.randomUUID(),
      restaurant_id: db.restaurant?.id ?? 1,
      branch_id: resolved.session.branch_id,
      table_id: resolved.session.table_id,
      table_session_id: resolved.session.id,
      session_guest_id: resolved.guest.id,
      created_by_user_id: null,
      order_number: `ORD-${nowIso.slice(2, 10).replace(/-/g, '')}-${String(branchOrderCount).padStart(4, '0')}`,
      order_type: 'dine_in',
      source: 'qr_menu',
      status: 'confirmed',
      payment_status: 'unpaid',
      customer_name: resolved.guest.guest_label,
      customer_phone: null,
      notes: typeof notes === 'string' && notes.trim() ? notes.trim().slice(0, 500) : null,
      currency_code: db.restaurant?.currency_code ?? 'USD',
      subtotal: 0,
      discount_total: 0,
      tax_total: 0,
      service_charge_total: 0,
      grand_total: 0,
      idempotency_key: idempotencyKey,
      confirmed_at: nowIso,
      ready_at: null,
      served_at: null,
      completed_at: null,
      cancelled_at: null,
      cancellation_reason: null,
      created_at: nowIso,
      items: [],
      status_history: [
        {
          id: 1,
          order_id: orderId,
          changed_by_user_id: null,
          from_status: null,
          to_status: 'confirmed',
          notes: 'Placed from QR table menu',
          created_at: nowIso,
        },
      ],
    };

    const result = appendOrderItemsAndTickets(db, order, items, resolved.guest.id);
    if (result.error) {
      db.kitchen_tickets = db.kitchen_tickets.filter((kt) => kt.order_id !== order.id);
      return sendError(res, result.error.code, result.error.message, result.error.status);
    }

    db.orders.push(order);
    ctx.store.saveDb(db);
    enqueueOutboxEvent(ctx.store, db, 'order', order.uuid, 'create', { order_number: order.order_number, grand_total: order.grand_total }, order.branch_id);
    ctx.ws.emitOrderEvents(db, order, 'order.created');
    for (const kt of db.kitchen_tickets.filter((t) => t.order_id === order.id)) {
      ctx.ws.emitTicketEvent(db, kt, order);
    }
    return sendOk(res, serializeOrder(db, order), 201);
  });

  router.get('/orders', requireAuth, requirePermission('orders.view'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : null;
    const status = req.query.status ? String(req.query.status) : '';
    const orderType = req.query.order_type ? String(req.query.order_type) : '';
    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';

    const orders = db.orders
      .filter((o) => !branchId || o.branch_id === branchId)
      .filter((o) => !status || o.status === status)
      .filter((o) => !orderType || o.order_type === orderType)
      .filter((o) => {
        if (!search) return true;
        const tbl = o.table_id ? db.tables.find((t) => t.id === o.table_id) : null;
        return (
          o.order_number.toLowerCase().includes(search) ||
          (o.customer_name?.toLowerCase().includes(search) ?? false) ||
          (tbl?.table_number.toLowerCase().includes(search) ?? false)
        );
      })
      .sort((a, b) => b.id - a.id)
      .slice(0, 100)
      .map((o) => serializeOrder(db, o));

    return sendOk(res, orders);
  });

  router.post('/orders', requireAuth, requirePermission('orders.create'), (req: AuthedRequest, res) => {
    const { branch_id, table_id, order_type, source, customer_name, customer_phone, notes, items } = req.body ?? {};
    if (!['dine_in', 'takeaway', 'delivery'].includes(String(order_type))) {
      return sendError(res, 'VALIDATION_ERROR', 'Valid order type (dine_in, takeaway, or delivery) is required.', 422);
    }
    if (!Array.isArray(items) || items.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'At least one item is required to create an order.', 422);
    }

    const db = ctx.store.loadDb();
    const targetBranch = Number(branch_id || req.authUser!.default_branch_id || 1);
    const idempotencyKey = req.header('Idempotency-Key') ?? null;
    if (idempotencyKey) {
      const existing = db.orders.find((o) => o.branch_id === targetBranch && o.idempotency_key === idempotencyKey);
      if (existing) {
        return sendOk(res, serializeOrder(db, existing), 200);
      }
    }

    const table = table_id ? db.tables.find((t) => t.id === Number(table_id)) : null;
    const nowIso = new Date().toISOString();
    const orderId = (db.orders.at(-1)?.id ?? 0) + 1;
    const branchOrderCount = db.orders.filter((o) => o.branch_id === targetBranch).length + 1;

    const order: LocalDatabase['orders'][number] = {
      id: orderId,
      uuid: crypto.randomUUID(),
      restaurant_id: db.restaurant?.id ?? 1,
      branch_id: targetBranch,
      table_id: table?.id ?? null,
      table_session_id: table ? db.table_sessions.find((s) => s.table_id === table.id && s.status === 'active')?.id ?? null : null,
      session_guest_id: null,
      created_by_user_id: req.authUser!.id,
      order_number: `ORD-${nowIso.slice(2, 10).replace(/-/g, '')}-${String(branchOrderCount).padStart(4, '0')}`,
      order_type,
      source: source === 'pos' ? 'pos' : 'waiter',
      status: 'confirmed',
      payment_status: 'unpaid',
      customer_name: customer_name ? String(customer_name).trim() : null,
      customer_phone: customer_phone ? String(customer_phone).trim() : null,
      notes: notes ? String(notes).trim().slice(0, 500) : null,
      currency_code: db.restaurant?.currency_code ?? 'USD',
      subtotal: 0,
      discount_total: 0,
      tax_total: 0,
      service_charge_total: 0,
      grand_total: 0,
      idempotency_key: idempotencyKey,
      confirmed_at: nowIso,
      ready_at: null,
      served_at: null,
      completed_at: null,
      cancelled_at: null,
      cancellation_reason: null,
      created_at: nowIso,
      items: [],
      status_history: [
        {
          id: 1,
          order_id: orderId,
          changed_by_user_id: req.authUser!.id,
          from_status: null,
          to_status: 'confirmed',
          notes: 'Created by staff',
          created_at: nowIso,
        },
      ],
    };

    const result = appendOrderItemsAndTickets(db, order, items, null);
    if (result.error) {
      db.kitchen_tickets = db.kitchen_tickets.filter((kt) => kt.order_id !== order.id);
      return sendError(res, result.error.code, result.error.message, result.error.status);
    }

    if (table && (table.status ?? 'available') === 'available') {
      table.status = 'occupied';
    }

    db.orders.push(order);
    appendAudit(db, 'order.created', req.authUser!, targetBranch, 'Order', order.id, { order_number: order.order_number }, req);
    ctx.store.saveDb(db);
    enqueueOutboxEvent(ctx.store, db, 'order', order.uuid, 'create', { order_number: order.order_number, grand_total: order.grand_total }, targetBranch);
    ctx.ws.emitOrderEvents(db, order, 'order.created');
    for (const kt of db.kitchen_tickets.filter((t) => t.order_id === order.id)) {
      ctx.ws.emitTicketEvent(db, kt, order);
    }
    return sendOk(res, serializeOrder(db, order), 201);
  });

  router.get('/orders/:uuid', requireAuth, requirePermission('orders.view'), (req, res) => {
    const db = ctx.store.loadDb();
    const order = db.orders.find((o) => o.uuid === String(req.params.uuid));
    if (!order) {
      return sendError(res, 'NOT_FOUND', 'Order not found.', 404);
    }
    return sendOk(res, serializeOrder(db, order));
  });

  router.post('/orders/:uuid/items', requireAuth, requirePermission('orders.update'), (req: AuthedRequest, res) => {
    const { items } = req.body ?? {};
    if (!Array.isArray(items) || items.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Provide at least one item to add.', 422);
    }
    const db = ctx.store.loadDb();
    const order = db.orders.find((o) => o.uuid === String(req.params.uuid));
    if (!order) {
      return sendError(res, 'NOT_FOUND', 'Order not found.', 404);
    }
    if (order.status === 'completed' || order.status === 'cancelled') {
      return sendError(res, 'ORDER_LOCKED', 'Cannot modify a completed or cancelled order.', 422);
    }

    const result = appendOrderItemsAndTickets(db, order, items, null);
    if (result.error) {
      return sendError(res, result.error.code, result.error.message, result.error.status);
    }

    appendAudit(db, 'order.items_added', req.authUser!, order.branch_id, 'Order', order.id, { added_count: items.length }, req);
    ctx.store.saveDb(db);
    ctx.ws.emitOrderEvents(db, order, 'order.updated');
    return sendOk(res, serializeOrder(db, order));
  });

  router.patch('/orders/:uuid/status', requireAuth, requirePermission('orders.update'), (req: AuthedRequest, res) => {
    const { status, reason } = req.body ?? {};
    const validStatuses = ['pending', 'confirmed', 'preparing', 'ready', 'served', 'completed', 'cancelled'];
    if (!validStatuses.includes(String(status))) {
      return sendError(res, 'VALIDATION_ERROR', 'Invalid order status.', 422);
    }
    const db = ctx.store.loadDb();
    if (status === 'cancelled' && !resolveUserPermissions(db, req.authUser!).includes('orders.cancel')) {
      return sendError(res, 'FORBIDDEN', 'Cancelling orders requires orders.cancel permission.', 403);
    }

    const order = db.orders.find((o) => o.uuid === String(req.params.uuid));
    if (!order) {
      return sendError(res, 'NOT_FOUND', 'Order not found.', 404);
    }

    const previous = order.status;
    const nowIso = new Date().toISOString();
    order.status = status;
    if (status === 'confirmed' && !order.confirmed_at) order.confirmed_at = nowIso;
    if (status === 'ready') order.ready_at = nowIso;
    if (status === 'served') order.served_at = nowIso;
    if (status === 'completed') order.completed_at = nowIso;
    if (status === 'cancelled') {
      const activeItems = order.items.filter((it) => it.status !== 'cancelled');
      order.cancelled_at = nowIso;
      order.cancellation_reason = reason ? String(reason).trim() : 'Cancelled by staff';
      for (const it of order.items) {
        it.status = 'cancelled';
        it.cancellation_reason = order.cancellation_reason;
      }
      for (const kt of db.kitchen_tickets) {
        if (kt.order_id === order.id) kt.status = 'cancelled';
      }
      if (previous !== 'cancelled' && activeItems.length > 0) {
        restoreInventoryForOrderItems(db, order, activeItems, req.authUser!.id);
      }
    } else if (status === 'preparing' || status === 'ready' || status === 'served') {
      for (const kt of db.kitchen_tickets) {
        if (kt.order_id === order.id && kt.status !== 'cancelled') {
          kt.status = status;
          if (status === 'preparing' && !kt.started_at) kt.started_at = nowIso;
          if (status === 'ready') kt.ready_at = nowIso;
          if (status === 'served') kt.served_at = nowIso;
        }
      }
    }

    order.status_history.push({
      id: (order.status_history.at(-1)?.id ?? 0) + 1,
      order_id: order.id,
      changed_by_user_id: req.authUser!.id,
      from_status: previous,
      to_status: status,
      notes: reason ? String(reason).trim() : null,
      created_at: nowIso,
    });

    appendAudit(db, 'order.status_updated', req.authUser!, order.branch_id, 'Order', order.id, { from: previous, to: status }, req);
    ctx.store.saveDb(db);
    enqueueOutboxEvent(ctx.store, db, 'order', order.uuid, 'status_update', { status }, order.branch_id);
    ctx.ws.emitOrderEvents(db, order, 'order.updated');
    return sendOk(res, serializeOrder(db, order));
  });

  router.post('/orders/:uuid/items/:itemId/cancel', requireAuth, requirePermission('orders.cancel'), (req: AuthedRequest, res) => {
    const { reason } = req.body ?? {};
    if (!reason || !String(reason).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Cancellation reason is required.', 422);
    }
    const db = ctx.store.loadDb();
    const order = db.orders.find((o) => o.uuid === String(req.params.uuid));
    if (!order) {
      return sendError(res, 'NOT_FOUND', 'Order not found.', 404);
    }
    const item = order.items.find((it) => it.id === Number(req.params.itemId));
    if (!item) {
      return sendError(res, 'NOT_FOUND', 'Order item not found.', 404);
    }
    const wasActive = item.status !== 'cancelled';
    item.status = 'cancelled';
    item.cancellation_reason = String(reason).trim();
    for (const kt of db.kitchen_tickets) {
      if (kt.order_id === order.id) {
        for (const ti of kt.items) {
          if (ti.order_item_id === item.id) ti.status = 'cancelled';
        }
      }
    }
    recalculateOrder(db, order);
    if (wasActive) {
      restoreInventoryForOrderItems(db, order, [item], req.authUser!.id);
    }
    appendAudit(db, 'order.item_cancelled', req.authUser!, order.branch_id, 'OrderItem', item.id, { reason: item.cancellation_reason }, req);
    ctx.store.saveDb(db);
    return sendOk(res, serializeOrder(db, order));
  });

  router.get('/customer-requests', requireAuth, requirePermission('orders.view'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const list = db.customer_requests
      .filter((r) => r.branch_id === branchId)
      .slice(0, 50)
      .map((r) => {
        const tbl = db.tables.find((t) => t.id === r.table_id);
        return {
          ...r,
          table_number: tbl?.table_number ?? '?',
          table_name: tbl?.name ?? 'Table',
        };
      });
    return sendOk(res, list);
  });

  router.patch('/customer-requests/:uuid', requireAuth, requirePermission('orders.update'), (req: AuthedRequest, res) => {
    const { status } = req.body ?? {};
    if (!['acknowledged', 'resolved'].includes(String(status))) {
      return sendError(res, 'VALIDATION_ERROR', 'Invalid request status.', 422);
    }
    const db = ctx.store.loadDb();
    const rec = db.customer_requests.find((r) => r.uuid === String(req.params.uuid));
    if (!rec) {
      return sendError(res, 'NOT_FOUND', 'Customer request not found.', 404);
    }
    rec.status = status;
    appendAudit(db, 'customer_request.updated', req.authUser!, rec.branch_id, 'CustomerRequest', rec.id, { status }, req);
    ctx.store.saveDb(db);
    const tbl = db.tables.find((t) => t.id === rec.table_id);
    ctx.ws.broadcastChannels(
      [`branch.${rec.branch_id}.waiters`, `branch.${rec.branch_id}.orders`],
      'customer_request.updated',
      {
        request_uuid: rec.uuid,
        request_type: rec.request_type,
        status: rec.status,
        table_number: tbl?.table_number ?? '?',
      }
    );
    return sendOk(res, rec);
  });

  router.get('/kds/tickets', requireAuth, requirePermission('kitchen.view'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const stationId = req.query.station_id ? Number(req.query.station_id) : null;
    const statusFilter = req.query.status ? String(req.query.status) : '';
    const includeServed = req.query.include_served === '1' || req.query.include_served === 'true';

    const list = db.kitchen_tickets
      .filter((kt) => kt.branch_id === branchId)
      .filter((kt) => !stationId || kt.kitchen_station_id === stationId)
      .filter((kt) => {
        if (statusFilter) return kt.status === statusFilter;
        if (includeServed) return kt.status !== 'cancelled';
        return kt.status === 'queued' || kt.status === 'preparing' || kt.status === 'ready';
      })
      .sort((a, b) => {
        if ((b.priority ?? 0) !== (a.priority ?? 0)) return (b.priority ?? 0) - (a.priority ?? 0);
        return a.id - b.id;
      })
      .slice(0, 120)
      .map((kt) => serializeKdsTicket(db, kt));

    return sendOk(res, list);
  });

  router.patch('/kds/tickets/:uuid/status', requireAuth, requirePermission('kitchen.update'), (req: AuthedRequest, res) => {
    const { status, recall } = req.body ?? {};
    if (!['queued', 'preparing', 'ready', 'served'].includes(String(status))) {
      return sendError(res, 'VALIDATION_ERROR', 'Valid ticket status is required.', 422);
    }
    const db = ctx.store.loadDb();
    const ticket = db.kitchen_tickets.find((kt) => kt.uuid === String(req.params.uuid));
    if (!ticket) {
      return sendError(res, 'NOT_FOUND', 'Kitchen ticket not found.', 404);
    }
    if (ticket.status === 'cancelled') {
      return sendError(res, 'TICKET_CANCELLED', 'Cancelled tickets cannot change state.', 422);
    }

    const nextStatus = status as 'queued' | 'preparing' | 'ready' | 'served';
    const nowIso = new Date().toISOString();
    ticket.status = nextStatus;
    ticket.assigned_to_user_id = req.authUser!.id;
    if (nextStatus === 'preparing' && !ticket.started_at) ticket.started_at = nowIso;
    if (nextStatus === 'ready') {
      ticket.ready_at = nowIso;
      ticket.bumped_at = nowIso;
    }
    if (nextStatus === 'served') {
      ticket.served_at = nowIso;
      ticket.bumped_at = nowIso;
    }
    if (recall) {
      ticket.recalled_at = nowIso;
    }

    const order = db.orders.find((o) => o.id === ticket.order_id);
    for (const ti of ticket.items) {
      if (ti.status !== 'cancelled') {
        ti.status = nextStatus;
        if (order) {
          const oi = order.items.find((i) => i.id === ti.order_item_id);
          if (oi && oi.status !== 'cancelled') oi.status = nextStatus;
        }
      }
    }

    if (order) {
      syncParentOrderStatusFromTickets(db, order, req.authUser!.id);
    }

    appendAudit(db, 'kitchen_ticket.status_updated', req.authUser!, ticket.branch_id, 'KitchenTicket', ticket.id, { status: nextStatus, recalled: Boolean(recall) }, req);
    ctx.store.saveDb(db);
    ctx.ws.emitTicketEvent(db, ticket, order);
    if (order) ctx.ws.emitOrderEvents(db, order, 'order.updated');
    return sendOk(res, serializeKdsTicket(db, ticket));
  });

  router.patch('/kds/tickets/:uuid/items/:itemId/status', requireAuth, requirePermission('kitchen.update'), (req: AuthedRequest, res) => {
    const { status } = req.body ?? {};
    if (!['queued', 'preparing', 'ready', 'served'].includes(String(status))) {
      return sendError(res, 'VALIDATION_ERROR', 'Valid item status is required.', 422);
    }
    const db = ctx.store.loadDb();
    const ticket = db.kitchen_tickets.find((kt) => kt.uuid === String(req.params.uuid));
    if (!ticket) {
      return sendError(res, 'NOT_FOUND', 'Kitchen ticket not found.', 404);
    }
    const ticketItem = ticket.items.find((ti) => ti.id === Number(req.params.itemId));
    if (!ticketItem) {
      return sendError(res, 'NOT_FOUND', 'Ticket item not found.', 404);
    }
    if (ticketItem.status === 'cancelled') {
      return sendError(res, 'ITEM_CANCELLED', 'Cancelled item cannot change state.', 422);
    }

    const nextStatus = status as 'queued' | 'preparing' | 'ready' | 'served';
    const nowIso = new Date().toISOString();
    ticketItem.status = nextStatus;

    const order = db.orders.find((o) => o.id === ticket.order_id);
    if (order) {
      const oi = order.items.find((i) => i.id === ticketItem.order_item_id);
      if (oi && oi.status !== 'cancelled') oi.status = nextStatus;
    }

    const activeItems = ticket.items.filter((ti) => ti.status !== 'cancelled');
    if (activeItems.length > 0) {
      if (activeItems.every((ti) => ti.status === 'served')) {
        ticket.status = 'served';
        ticket.served_at = nowIso;
        ticket.bumped_at = nowIso;
      } else if (activeItems.every((ti) => ti.status === 'ready' || ti.status === 'served')) {
        ticket.status = 'ready';
        ticket.ready_at = nowIso;
      } else if (activeItems.some((ti) => ti.status === 'preparing' || ti.status === 'ready')) {
        ticket.status = 'preparing';
        if (!ticket.started_at) ticket.started_at = nowIso;
      }
    }

    if (order) {
      syncParentOrderStatusFromTickets(db, order, req.authUser!.id);
    }

    ctx.store.saveDb(db);
    ctx.ws.emitTicketEvent(db, ticket, order);
    if (order) ctx.ws.emitOrderEvents(db, order, 'order.updated');
    return sendOk(res, serializeKdsTicket(db, ticket));
  });

  router.patch('/kds/tickets/:uuid/priority', requireAuth, requirePermission('kitchen.update'), (req: AuthedRequest, res) => {
    const priority = Math.max(0, Math.min(5, Number(req.body?.priority ?? 0)));
    const db = ctx.store.loadDb();
    const ticket = db.kitchen_tickets.find((kt) => kt.uuid === String(req.params.uuid));
    if (!ticket) {
      return sendError(res, 'NOT_FOUND', 'Kitchen ticket not found.', 404);
    }
    ticket.priority = priority;
    const order = db.orders.find((o) => o.id === ticket.order_id);
    ctx.store.saveDb(db);
    ctx.ws.emitTicketEvent(db, ticket, order);
    return sendOk(res, serializeKdsTicket(db, ticket));
  });

  router.get('/waiter/overview', requireAuth, requirePermission('orders.view'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);

    const readyOrders = db.orders
      .filter((o) => o.branch_id === branchId && o.status === 'ready')
      .sort((a, b) => a.id - b.id)
      .map((o) => serializeOrder(db, o));

    const pendingRequests = db.customer_requests
      .filter((r) => r.branch_id === branchId && (r.status === 'pending' || r.status === 'acknowledged'))
      .map((r) => {
        const tbl = db.tables.find((t) => t.id === r.table_id);
        return {
          ...r,
          table_number: tbl?.table_number ?? '?',
          table_name: tbl?.name ?? 'Table',
        };
      });

    const floors = db.floors
      .filter((f) => f.branch_id === branchId && f.is_active !== false)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((floor) => ({
        id: floor.id,
        name: floor.name,
        tables: db.tables
          .filter((t) => t.floor_id === floor.id && t.is_active !== false)
          .map((t) => {
            const activeSession = db.table_sessions.find((s) => s.table_id === t.id && s.status === 'active');
            const tableOrders = db.orders.filter(
              (o) => o.table_id === t.id && o.status !== 'completed' && o.status !== 'cancelled'
            );
            const unpaidTotal = round2(
              tableOrders
                .filter((o) => o.payment_status !== 'paid')
                .reduce((sum, o) => sum + serializeOrder(db, o).balance_due, 0)
            );
            return {
              id: t.id,
              uuid: t.uuid,
              table_number: t.table_number,
              name: t.name,
              capacity: t.capacity ?? 4,
              status: t.status ?? 'available',
              guest_count: activeSession?.guests.length ?? 0,
              active_orders_count: tableOrders.length,
              unpaid_total: unpaidTotal,
            };
          }),
      }));

    return sendOk(res, {
      ready_orders: readyOrders,
      pending_requests: pendingRequests,
      floors,
    });
  });

  router.post('/waiter/orders/:uuid/mark-served', requireAuth, requirePermission('orders.update'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const order = db.orders.find((o) => o.uuid === String(req.params.uuid));
    if (!order) {
      return sendError(res, 'NOT_FOUND', 'Order not found.', 404);
    }
    if (order.status === 'completed' || order.status === 'cancelled') {
      return sendError(res, 'ORDER_LOCKED', 'Completed or cancelled orders cannot be marked served.', 422);
    }

    const previous = order.status;
    const nowIso = new Date().toISOString();
    order.status = 'served';
    order.served_at = nowIso;
    for (const oi of order.items) {
      if (oi.status !== 'cancelled') oi.status = 'served';
    }
    const touchedTickets: LocalDatabase['kitchen_tickets'] = [];
    for (const kt of db.kitchen_tickets) {
      if (kt.order_id === order.id && kt.status !== 'cancelled') {
        kt.status = 'served';
        kt.served_at = nowIso;
        for (const ti of kt.items) {
          if (ti.status !== 'cancelled') ti.status = 'served';
        }
        touchedTickets.push(kt);
      }
    }
    order.status_history.push({
      id: (order.status_history.at(-1)?.id ?? 0) + 1,
      order_id: order.id,
      changed_by_user_id: req.authUser!.id,
      from_status: previous,
      to_status: 'served',
      notes: 'Picked up & served by waiter',
      created_at: nowIso,
    });

    appendAudit(db, 'order.served_by_waiter', req.authUser!, order.branch_id, 'Order', order.id, { from: previous }, req);
    ctx.store.saveDb(db);
    ctx.ws.emitOrderEvents(db, order, 'order.updated');
    for (const kt of touchedTickets) {
      ctx.ws.emitTicketEvent(db, kt, order);
    }
    return sendOk(res, serializeOrder(db, order));
  });

  return router;
}
