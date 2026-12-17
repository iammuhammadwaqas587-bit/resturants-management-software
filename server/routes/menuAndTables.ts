import crypto from 'node:crypto';
import { Router } from 'express';
import { hydrateProduct, serializeTable } from '../lib/domainHelpers';
import {
  appendAudit,
  createAuthMiddleware,
  enqueueOutboxEvent,
  sendError,
  sendOk,
  sha256,
  type AuthedRequest,
  type ServerContext,
} from '../lib/http';
import type { LocalDatabase } from '../types/database';

export function createMenuAndTablesRouter(ctx: ServerContext): Router {
  const router = Router();
  const { requireAuth, requirePermission } = createAuthMiddleware(ctx.store);

  router.get('/kitchen/stations', requireAuth, (_req, res) => {
    const db = ctx.store.loadDb();
    return sendOk(res, db.kitchen_stations);
  });

  router.get('/menu/allergens', requireAuth, (_req, res) => {
    const db = ctx.store.loadDb();
    return sendOk(res, db.allergens);
  });

  router.get('/menu', requireAuth, requirePermission('menu.manage'), (_req, res) => {
    const db = ctx.store.loadDb();
    const menus = db.menus
      .slice()
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((menu) => ({
        ...menu,
        categories: db.menu_categories
          .filter((c) => c.menu_id === menu.id)
          .sort((a, b) => a.sort_order - b.sort_order),
      }));
    return sendOk(res, menus);
  });

  router.post('/menu', requireAuth, requirePermission('menu.manage'), (req: AuthedRequest, res) => {
    const { name, description, branch_id, is_active } = req.body ?? {};
    if (!name || !String(name).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Menu name is required.', 422);
    }
    const db = ctx.store.loadDb();
    const menu = {
      id: (db.menus.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      restaurant_id: db.restaurant?.id ?? 1,
      branch_id: branch_id ? Number(branch_id) : null,
      name: String(name).trim(),
      description: description ? String(description).trim() : null,
      is_active: is_active !== false,
      sort_order: db.menus.length + 1,
    };
    db.menus.push(menu);
    appendAudit(db, 'menu.created', req.authUser!, menu.branch_id, 'Menu', menu.id, { name: menu.name }, req);
    ctx.store.saveDb(db);
    return sendOk(res, { ...menu, categories: [] }, 201);
  });

  router.post('/menu/categories', requireAuth, requirePermission('menu.manage'), (req: AuthedRequest, res) => {
    const { menu_id, parent_id, name, description, sort_order } = req.body ?? {};
    if (!menu_id || !name || !String(name).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Menu ID and category name are required.', 422);
    }
    const db = ctx.store.loadDb();
    const menu = db.menus.find((m) => m.id === Number(menu_id));
    if (!menu) {
      return sendError(res, 'NOT_FOUND', 'Parent menu not found.', 404);
    }
    if (parent_id && !db.menu_categories.some((c) => c.id === Number(parent_id) && c.menu_id === menu.id)) {
      return sendError(res, 'VALIDATION_ERROR', 'Parent category must belong to the same menu.', 422);
    }
    const category = {
      id: (db.menu_categories.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      menu_id: menu.id,
      parent_id: parent_id ? Number(parent_id) : null,
      name: String(name).trim(),
      description: description ? String(description).trim() : null,
      sort_order:
        sort_order !== undefined
          ? Number(sort_order)
          : db.menu_categories.filter((c) => c.menu_id === menu.id).length + 1,
      is_active: true,
    };
    db.menu_categories.push(category);
    appendAudit(db, 'menu_category.created', req.authUser!, menu.branch_id, 'MenuCategory', category.id, { name: category.name }, req);
    ctx.store.saveDb(db);
    return sendOk(res, category, 201);
  });

  router.get('/modifier-groups', requireAuth, (_req, res) => {
    const db = ctx.store.loadDb();
    return sendOk(res, db.modifier_groups);
  });

  router.post('/modifier-groups', requireAuth, requirePermission('menu.manage'), (req: AuthedRequest, res) => {
    const { name, is_required, min_selections, max_selections, modifiers } = req.body ?? {};
    if (!name || !String(name).trim() || !Array.isArray(modifiers) || modifiers.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Modifier group name and at least one option are required.', 422);
    }
    const minSel = Number(min_selections ?? 0);
    const maxSel = Number(max_selections ?? 1);
    if (minSel > maxSel || maxSel < 1) {
      return sendError(res, 'INVALID_MODIFIER_BOUNDS', 'Minimum selections cannot exceed maximum selections.', 422);
    }

    const db = ctx.store.loadDb();
    const groupId = (db.modifier_groups.at(-1)?.id ?? 0) + 1;
    let modIdSeq = db.modifier_groups.reduce((max, g) => Math.max(max, ...g.modifiers.map((m) => m.id), 0), 0);

    const group = {
      id: groupId,
      uuid: crypto.randomUUID(),
      restaurant_id: db.restaurant?.id ?? 1,
      name: String(name).trim(),
      is_required: Boolean(is_required),
      min_selections: minSel,
      max_selections: maxSel,
      is_active: true,
      modifiers: modifiers.map((m: Record<string, unknown>, idx: number) => ({
        id: ++modIdSeq,
        uuid: crypto.randomUUID(),
        modifier_group_id: groupId,
        name: String(m.name ?? '').trim(),
        price_delta: Number(m.price_delta ?? 0),
        is_default: Boolean(m.is_default),
        is_available: m.is_available !== false,
        sort_order: idx + 1,
      })),
    };

    db.modifier_groups.push(group);
    appendAudit(db, 'modifier_group.created', req.authUser!, req.authUser!.default_branch_id, 'ModifierGroup', group.id, { name: group.name }, req);
    ctx.store.saveDb(db);
    return sendOk(res, group, 201);
  });

  router.put('/modifier-groups/:id', requireAuth, requirePermission('menu.manage'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { name, is_required, min_selections, max_selections, modifiers } = req.body ?? {};
    const db = ctx.store.loadDb();
    const group = db.modifier_groups.find((g) => g.id === id);
    if (!group) {
      return sendError(res, 'NOT_FOUND', 'Modifier group not found.', 404);
    }
    if (!name || !Array.isArray(modifiers) || modifiers.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Name and at least one modifier are required.', 422);
    }
    const minSel = Number(min_selections ?? 0);
    const maxSel = Number(max_selections ?? 1);
    if (minSel > maxSel || maxSel < 1) {
      return sendError(res, 'INVALID_MODIFIER_BOUNDS', 'Minimum selections cannot exceed maximum selections.', 422);
    }
    let modIdSeq = db.modifier_groups.reduce((max, g) => Math.max(max, ...g.modifiers.map((m) => m.id), 0), 0);
    group.name = String(name).trim();
    group.is_required = Boolean(is_required);
    group.min_selections = minSel;
    group.max_selections = maxSel;
    group.modifiers = modifiers.map((m: Record<string, unknown>, idx: number) => ({
      id: typeof m.id === 'number' ? m.id : ++modIdSeq,
      uuid: typeof m.uuid === 'string' ? m.uuid : crypto.randomUUID(),
      modifier_group_id: group.id,
      name: String(m.name ?? '').trim(),
      price_delta: Number(m.price_delta ?? 0),
      is_default: Boolean(m.is_default),
      is_available: m.is_available !== false,
      sort_order: idx + 1,
    }));

    appendAudit(db, 'modifier_group.updated', req.authUser!, req.authUser!.default_branch_id, 'ModifierGroup', group.id, { name: group.name }, req);
    ctx.store.saveDb(db);
    return sendOk(res, group);
  });

  router.get('/products', requireAuth, (req, res) => {
    const db = ctx.store.loadDb();
    const categoryId = req.query.category_id ? Number(req.query.category_id) : null;
    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';
    const items = db.products
      .filter((p) => !categoryId || p.category_id === categoryId)
      .filter((p) => !search || p.name.toLowerCase().includes(search) || p.sku.toLowerCase().includes(search))
      .map((p) => hydrateProduct(db, p));
    return sendOk(res, items);
  });

  router.post('/products', requireAuth, requirePermission('menu.manage'), (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    if (!body.category_id || !body.name || !body.sku || body.base_price === undefined) {
      return sendError(res, 'VALIDATION_ERROR', 'Category, product name, SKU, and base price are required.', 422);
    }
    const db = ctx.store.loadDb();
    if (!db.menu_categories.some((c) => c.id === Number(body.category_id))) {
      return sendError(res, 'VALIDATION_ERROR', 'Selected category does not exist.', 422);
    }
    const skuUpper = String(body.sku).trim().toUpperCase();
    if (db.products.some((p) => p.sku === skuUpper)) {
      return sendError(res, 'DUPLICATE_SKU', 'A product with this SKU already exists.', 422);
    }

    const productId = (db.products.at(-1)?.id ?? 0) + 1;
    let varIdSeq = db.products.reduce((max, p) => Math.max(max, ...p.variations.map((v) => v.id), 0), 0);
    const basePrice = Number(body.base_price);

    const product: LocalDatabase['products'][number] = {
      id: productId,
      uuid: crypto.randomUUID(),
      restaurant_id: db.restaurant?.id ?? 1,
      category_id: Number(body.category_id),
      name: String(body.name).trim(),
      description: body.description ? String(body.description).trim() : null,
      sku: skuUpper,
      image_data_url:
        typeof body.image_data_url === 'string' && body.image_data_url.startsWith('data:image/')
          ? body.image_data_url
          : null,
      base_price: basePrice,
      dine_in_price: body.dine_in_price !== undefined && body.dine_in_price !== null ? Number(body.dine_in_price) : basePrice,
      takeaway_price: body.takeaway_price !== undefined && body.takeaway_price !== null ? Number(body.takeaway_price) : basePrice,
      delivery_price: body.delivery_price !== undefined && body.delivery_price !== null ? Number(body.delivery_price) : basePrice,
      tax_rate_override:
        body.tax_rate_override !== undefined && body.tax_rate_override !== null && body.tax_rate_override !== ''
          ? Number(body.tax_rate_override)
          : null,
      prep_time_minutes: Number(body.prep_time_minutes ?? 12),
      is_available: body.is_available !== false,
      is_sold_out: Boolean(body.is_sold_out),
      dietary_tags: Array.isArray(body.dietary_tags) ? body.dietary_tags.map(String) : [],
      spice_level: Number(body.spice_level ?? 0),
      sort_order: db.products.length + 1,
      variations: Array.isArray(body.variations)
        ? body.variations.map((v: Record<string, unknown>, idx: number) => ({
            id: ++varIdSeq,
            uuid: crypto.randomUUID(),
            product_id: productId,
            name: String(v.name ?? '').trim(),
            sku: v.sku ? String(v.sku).trim().toUpperCase() : null,
            price: Number(v.price ?? basePrice),
            takeaway_price: v.takeaway_price ? Number(v.takeaway_price) : null,
            delivery_price: v.delivery_price ? Number(v.delivery_price) : null,
            is_default: v.is_default !== undefined ? Boolean(v.is_default) : idx === 0,
            is_available: true,
            sort_order: idx + 1,
          }))
        : [],
      modifier_group_ids: Array.isArray(body.modifier_group_ids) ? body.modifier_group_ids.map(Number) : [],
      allergen_ids: Array.isArray(body.allergen_ids) ? body.allergen_ids.map(Number) : [],
      kitchen_station_ids: Array.isArray(body.kitchen_station_ids) ? body.kitchen_station_ids.map(Number) : [],
      branch_ids:
        Array.isArray(body.branch_ids) && body.branch_ids.length > 0
          ? body.branch_ids.map(Number)
          : db.branches.map((b) => b.id),
      schedules: Array.isArray(body.schedules) ? body.schedules : [],
    };

    db.products.push(product);
    appendAudit(db, 'product.created', req.authUser!, req.authUser!.default_branch_id, 'Product', product.id, { name: product.name, sku: product.sku }, req);
    ctx.store.saveDb(db);
    enqueueOutboxEvent(ctx.store, db, 'product', product.uuid, 'create', { name: product.name, sku: product.sku, base_price: product.base_price });
    return sendOk(res, hydrateProduct(db, product), 201);
  });

  router.put('/products/:id', requireAuth, requirePermission('menu.manage'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const body = req.body ?? {};
    const db = ctx.store.loadDb();
    const product = db.products.find((p) => p.id === id);
    if (!product) {
      return sendError(res, 'NOT_FOUND', 'Product not found.', 404);
    }
    const skuUpper = String(body.sku ?? product.sku).trim().toUpperCase();
    if (db.products.some((p) => p.id !== id && p.sku === skuUpper)) {
      return sendError(res, 'DUPLICATE_SKU', 'Another product already uses this SKU.', 422);
    }
    let varIdSeq = db.products.reduce((max, p) => Math.max(max, ...p.variations.map((v) => v.id), 0), 0);
    const basePrice = body.base_price !== undefined ? Number(body.base_price) : product.base_price;

    product.category_id = body.category_id ? Number(body.category_id) : product.category_id;
    product.name = body.name ? String(body.name).trim() : product.name;
    product.description =
      body.description !== undefined ? (body.description ? String(body.description).trim() : null) : product.description;
    product.sku = skuUpper;
    if (body.image_data_url !== undefined) {
      product.image_data_url =
        typeof body.image_data_url === 'string' && body.image_data_url.startsWith('data:image/')
          ? body.image_data_url
          : null;
    }
    product.base_price = basePrice;
    product.dine_in_price = body.dine_in_price !== undefined && body.dine_in_price !== null ? Number(body.dine_in_price) : basePrice;
    product.takeaway_price = body.takeaway_price !== undefined && body.takeaway_price !== null ? Number(body.takeaway_price) : basePrice;
    product.delivery_price = body.delivery_price !== undefined && body.delivery_price !== null ? Number(body.delivery_price) : basePrice;
    product.tax_rate_override =
      body.tax_rate_override !== undefined && body.tax_rate_override !== null && body.tax_rate_override !== ''
        ? Number(body.tax_rate_override)
        : null;
    product.prep_time_minutes = body.prep_time_minutes !== undefined ? Number(body.prep_time_minutes) : product.prep_time_minutes;
    product.is_available = body.is_available !== undefined ? Boolean(body.is_available) : product.is_available;
    product.is_sold_out = body.is_sold_out !== undefined ? Boolean(body.is_sold_out) : product.is_sold_out;
    if (Array.isArray(body.dietary_tags)) product.dietary_tags = body.dietary_tags.map(String);
    if (body.spice_level !== undefined) product.spice_level = Number(body.spice_level);
    if (Array.isArray(body.modifier_group_ids)) product.modifier_group_ids = body.modifier_group_ids.map(Number);
    if (Array.isArray(body.allergen_ids)) product.allergen_ids = body.allergen_ids.map(Number);
    if (Array.isArray(body.kitchen_station_ids)) product.kitchen_station_ids = body.kitchen_station_ids.map(Number);
    if (Array.isArray(body.branch_ids)) product.branch_ids = body.branch_ids.map(Number);
    if (Array.isArray(body.schedules)) product.schedules = body.schedules;
    if (Array.isArray(body.variations)) {
      product.variations = body.variations.map((v: Record<string, unknown>, idx: number) => ({
        id: typeof v.id === 'number' ? v.id : ++varIdSeq,
        uuid: typeof v.uuid === 'string' ? v.uuid : crypto.randomUUID(),
        product_id: product.id,
        name: String(v.name ?? '').trim(),
        sku: v.sku ? String(v.sku).trim().toUpperCase() : null,
        price: Number(v.price ?? basePrice),
        takeaway_price: v.takeaway_price ? Number(v.takeaway_price) : null,
        delivery_price: v.delivery_price ? Number(v.delivery_price) : null,
        is_default: v.is_default !== undefined ? Boolean(v.is_default) : idx === 0,
        is_available: true,
        sort_order: idx + 1,
      }));
    }

    appendAudit(db, 'product.updated', req.authUser!, req.authUser!.default_branch_id, 'Product', product.id, { name: product.name, base_price: product.base_price }, req);
    ctx.store.saveDb(db);
    enqueueOutboxEvent(ctx.store, db, 'product', product.uuid, 'update', { name: product.name, base_price: product.base_price });
    return sendOk(res, hydrateProduct(db, product));
  });

  router.patch('/products/:id/availability', requireAuth, requirePermission('menu.manage'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { is_available, is_sold_out } = req.body ?? {};
    const db = ctx.store.loadDb();
    const product = db.products.find((p) => p.id === id);
    if (!product) {
      return sendError(res, 'NOT_FOUND', 'Product not found.', 404);
    }
    if (is_available !== undefined) product.is_available = Boolean(is_available);
    if (is_sold_out !== undefined) product.is_sold_out = Boolean(is_sold_out);
    appendAudit(db, 'product.availability_updated', req.authUser!, req.authUser!.default_branch_id, 'Product', product.id, { is_available: product.is_available, is_sold_out: product.is_sold_out }, req);
    ctx.store.saveDb(db);
    return sendOk(res, hydrateProduct(db, product));
  });

  router.get('/tables/floors', requireAuth, (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const floors = db.floors
      .filter((f) => f.branch_id === branchId)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((f) => ({
        ...f,
        is_active: f.is_active !== false,
        tables: db.tables.filter((t) => t.floor_id === f.id).map((t) => serializeTable(db, t)),
      }));
    return sendOk(res, floors);
  });

  router.post('/tables/floors', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const { branch_id, name } = req.body ?? {};
    if (!name || !String(name).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Floor name is required.', 422);
    }
    const db = ctx.store.loadDb();
    const targetBranch = Number(branch_id || req.authUser!.default_branch_id || 1);
    const floor = {
      id: (db.floors.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      branch_id: targetBranch,
      name: String(name).trim(),
      sort_order: db.floors.filter((f) => f.branch_id === targetBranch).length + 1,
      is_active: true,
    };
    db.floors.push(floor);
    appendAudit(db, 'floor.created', req.authUser!, targetBranch, 'Floor', floor.id, { name: floor.name }, req);
    ctx.store.saveDb(db);
    return sendOk(res, { ...floor, tables: [] }, 201);
  });

  router.post('/tables', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const { branch_id, floor_id, table_number, name, capacity } = req.body ?? {};
    if (!floor_id || !table_number) {
      return sendError(res, 'VALIDATION_ERROR', 'Floor and table number are required.', 422);
    }
    const db = ctx.store.loadDb();
    const targetBranch = Number(branch_id || req.authUser!.default_branch_id || 1);
    const upperNum = String(table_number).trim().toUpperCase();
    if (db.tables.some((t) => t.branch_id === targetBranch && t.table_number === upperNum)) {
      return sendError(res, 'DUPLICATE_TABLE_NUMBER', 'A table with this number already exists in this branch.', 422);
    }
    const table = {
      id: (db.tables.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      branch_id: targetBranch,
      floor_id: Number(floor_id),
      table_number: upperNum,
      name: name ? String(name).trim() : `Table ${upperNum}`,
      capacity: Number(capacity ?? 4),
      status: 'available' as const,
      merged_group_uuid: null,
      is_active: true,
      qr_token: crypto.randomBytes(24).toString('hex'),
      qr_rotated_at: null,
    };
    db.tables.push(table);
    appendAudit(db, 'table.created', req.authUser!, targetBranch, 'Table', table.id, { table_number: table.table_number }, req);
    ctx.store.saveDb(db);
    return sendOk(res, serializeTable(db, table), 201);
  });

  router.post('/tables/:id/rotate-qr', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const db = ctx.store.loadDb();
    const table = db.tables.find((t) => t.id === id);
    if (!table) {
      return sendError(res, 'NOT_FOUND', 'Table not found.', 404);
    }
    table.qr_token = crypto.randomBytes(24).toString('hex');
    table.qr_rotated_at = new Date().toISOString();
    appendAudit(db, 'table.qr_rotated', req.authUser!, table.branch_id, 'Table', table.id, null, req);
    ctx.store.saveDb(db);
    return sendOk(res, { qr_token: table.qr_token, is_active: true, rotated_at: table.qr_rotated_at });
  });

  router.patch('/tables/:id/status', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { status } = req.body ?? {};
    if (!['available', 'occupied', 'bill_requested', 'cleaning', 'reserved'].includes(String(status))) {
      return sendError(res, 'VALIDATION_ERROR', 'Invalid table status.', 422);
    }
    const db = ctx.store.loadDb();
    const table = db.tables.find((t) => t.id === id);
    if (!table) {
      return sendError(res, 'NOT_FOUND', 'Table not found.', 404);
    }
    table.status = status;
    appendAudit(db, 'table.status_updated', req.authUser!, table.branch_id, 'Table', table.id, { status }, req);
    ctx.store.saveDb(db);
    ctx.ws.broadcastChannels([`branch.${table.branch_id}.tables`, `branch.${table.branch_id}.waiters`], 'table.updated', {
      table_uuid: table.uuid,
      table_number: table.table_number,
      status: table.status,
    });
    return sendOk(res, serializeTable(db, table));
  });

  router.post('/tables/transfer', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const { from_table_id, to_table_id } = req.body ?? {};
    const db = ctx.store.loadDb();
    const fromTable = db.tables.find((t) => t.id === Number(from_table_id));
    const toTable = db.tables.find((t) => t.id === Number(to_table_id));
    if (!fromTable || !toTable || fromTable.id === toTable.id) {
      return sendError(res, 'VALIDATION_ERROR', 'Select two distinct valid tables.', 422);
    }
    const session = db.table_sessions.find((s) => s.table_id === fromTable.id && s.status === 'active');
    if (!session) {
      return sendError(res, 'NO_ACTIVE_SESSION', 'Source table has no active session to transfer.', 422);
    }
    if (db.table_sessions.some((s) => s.table_id === toTable.id && s.status === 'active')) {
      return sendError(res, 'TARGET_OCCUPIED', 'Target table already has an active dining session.', 422);
    }
    session.table_id = toTable.id;
    fromTable.status = 'cleaning';
    fromTable.merged_group_uuid = null;
    toTable.status = 'occupied';
    appendAudit(db, 'table.transferred', req.authUser!, session.branch_id, 'TableSession', session.id, { from_table_id, to_table_id }, req);
    ctx.store.saveDb(db);
    return sendOk(res, session);
  });

  router.post('/tables/merge', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const { primary_table_id, table_ids } = req.body ?? {};
    const db = ctx.store.loadDb();
    const primary = db.tables.find((t) => t.id === Number(primary_table_id));
    if (!primary || !Array.isArray(table_ids) || table_ids.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Primary table and tables to merge are required.', 422);
    }
    const groupUuid = crypto.randomUUID();
    let session = db.table_sessions.find((s) => s.table_id === primary.id && s.status === 'active');
    if (!session) {
      session = {
        id: (db.table_sessions.at(-1)?.id ?? 0) + 1,
        uuid: crypto.randomUUID(),
        branch_id: primary.branch_id,
        table_id: primary.id,
        session_code: crypto.randomBytes(3).toString('hex').toUpperCase(),
        status: 'active',
        merged_table_ids: [],
        opened_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 8 * 3600 * 1000).toISOString(),
        closed_at: null,
        guests: [],
      };
      db.table_sessions.push(session);
    }
    const numericIds = table_ids.map(Number).filter((id) => id !== primary.id);
    session.merged_table_ids = Array.from(new Set([...session.merged_table_ids, ...numericIds]));
    primary.status = 'occupied';
    primary.merged_group_uuid = groupUuid;
    for (const t of db.tables) {
      if (numericIds.includes(t.id)) {
        t.status = 'occupied';
        t.merged_group_uuid = groupUuid;
      }
    }
    appendAudit(db, 'table.merged', req.authUser!, primary.branch_id, 'TableSession', session.id, { primary_table_id, table_ids: numericIds }, req);
    ctx.store.saveDb(db);
    return sendOk(res, session);
  });

  router.post('/tables/split', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const { table_id } = req.body ?? {};
    const db = ctx.store.loadDb();
    const table = db.tables.find((t) => t.id === Number(table_id));
    if (!table) {
      return sendError(res, 'NOT_FOUND', 'Table not found.', 404);
    }
    for (const s of db.table_sessions) {
      if (s.status === 'active' && s.merged_table_ids.includes(table.id)) {
        s.merged_table_ids = s.merged_table_ids.filter((id) => id !== table.id);
      }
    }
    table.status = 'available';
    table.merged_group_uuid = null;
    appendAudit(db, 'table.split', req.authUser!, table.branch_id, 'Table', table.id, null, req);
    ctx.store.saveDb(db);
    return sendOk(res, serializeTable(db, table));
  });

  router.get('/tables/reservations', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    return sendOk(res, db.table_reservations.filter((r) => r.branch_id === branchId));
  });

  router.post('/tables/reservations', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const { branch_id, table_id, guest_name, guest_phone, party_size, reserved_for, notes } = req.body ?? {};
    if (!guest_name || !guest_phone || !reserved_for) {
      return sendError(res, 'VALIDATION_ERROR', 'Guest name, phone, and reservation time are required.', 422);
    }
    const db = ctx.store.loadDb();
    const reservation = {
      id: (db.table_reservations.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      branch_id: Number(branch_id || req.authUser!.default_branch_id || 1),
      table_id: table_id ? Number(table_id) : null,
      guest_name: String(guest_name).trim(),
      guest_phone: String(guest_phone).trim(),
      party_size: Number(party_size ?? 2),
      reserved_for: String(reserved_for),
      status: 'confirmed' as const,
      notes: notes ? String(notes).trim() : null,
    };
    db.table_reservations.push(reservation);
    if (reservation.table_id) {
      const t = db.tables.find((tbl) => tbl.id === reservation.table_id);
      if (t && (t.status ?? 'available') === 'available') {
        t.status = 'reserved';
      }
    }
    appendAudit(db, 'reservation.created', req.authUser!, reservation.branch_id, 'TableReservation', reservation.id, { guest_name: reservation.guest_name }, req);
    ctx.store.saveDb(db);
    return sendOk(res, reservation, 201);
  });

  router.patch('/tables/reservations/:uuid/status', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const { status } = req.body ?? {};
    if (!['confirmed', 'seated', 'cancelled', 'no_show'].includes(String(status))) {
      return sendError(res, 'VALIDATION_ERROR', 'Invalid reservation status.', 422);
    }
    const db = ctx.store.loadDb();
    const reservation = db.table_reservations.find((r) => r.uuid === String(req.params.uuid));
    if (!reservation) {
      return sendError(res, 'NOT_FOUND', 'Reservation not found.', 404);
    }
    reservation.status = status;
    if (reservation.table_id) {
      const t = db.tables.find((tbl) => tbl.id === reservation.table_id);
      if (t) {
        if (status === 'seated') {
          t.status = 'occupied';
        } else if ((status === 'cancelled' || status === 'no_show') && t.status === 'reserved') {
          t.status = 'available';
        }
      }
    }
    appendAudit(db, 'reservation.status_updated', req.authUser!, reservation.branch_id, 'TableReservation', reservation.id, { status }, req);
    ctx.store.saveDb(db);
    return sendOk(res, reservation);
  });

  router.get('/restaurant/wifi', requireAuth, (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    if (!db.wifi || db.wifi.branch_id !== branchId) {
      return sendOk(res, {
        branch_id: branchId,
        ssid: '',
        password: '',
        security_type: 'WPA2',
        show_on_qr_menu: true,
      });
    }
    return sendOk(res, {
      branch_id: db.wifi.branch_id,
      ssid: db.wifi.ssid,
      password: db.wifi.password ?? '',
      security_type: db.wifi.security_type ?? 'WPA2',
      show_on_qr_menu: db.wifi.show_on_qr_menu !== false,
    });
  });

  router.put('/restaurant/wifi', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const { branch_id, ssid, password, security_type, show_on_qr_menu } = req.body ?? {};
    if (!ssid || !String(ssid).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'WiFi network SSID is required.', 422);
    }
    const db = ctx.store.loadDb();
    const targetBranch = Number(branch_id || req.authUser!.default_branch_id || 1);
    db.wifi = {
      branch_id: targetBranch,
      ssid: String(ssid).trim(),
      password: password ? String(password) : '',
      security_type: security_type || 'WPA2',
      show_on_qr_menu: show_on_qr_menu !== false,
    };
    appendAudit(db, 'wifi.updated', req.authUser!, targetBranch, 'WifiSetting', targetBranch, { ssid: db.wifi.ssid }, req);
    ctx.store.saveDb(db);
    return sendOk(res, db.wifi);
  });

  router.post('/table-sessions/join/:qrToken', (req, res) => {
    const qrToken = String(req.params.qrToken);
    const { guest_label } = req.body ?? {};
    const db = ctx.store.loadDb();
    const table = db.tables.find((t) => t.qr_token === qrToken && t.is_active !== false);
    if (!table) {
      return sendError(res, 'INVALID_QR_TOKEN', 'This table QR code is invalid or has been rotated.', 404);
    }
    const branch = db.branches.find((b) => b.id === table.branch_id) ?? db.branches[0];
    const floor = db.floors.find((f) => f.id === table.floor_id);
    let session = db.table_sessions.find((s) => s.table_id === table.id && s.status === 'active');
    if (session && session.expires_at && new Date(session.expires_at).getTime() < Date.now()) {
      session.status = 'expired';
      session.closed_at = new Date().toISOString();
      session = undefined;
    }
    if (!session) {
      session = {
        id: (db.table_sessions.at(-1)?.id ?? 0) + 1,
        uuid: crypto.randomUUID(),
        branch_id: table.branch_id,
        table_id: table.id,
        session_code: crypto.randomBytes(3).toString('hex').toUpperCase(),
        status: 'active',
        merged_table_ids: [],
        opened_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 8 * 3600 * 1000).toISOString(),
        closed_at: null,
        guests: [],
      };
      db.table_sessions.push(session);
      table.status = 'occupied';
    }

    const plainGuestToken = crypto.randomBytes(24).toString('hex');
    const guest = {
      id: session.guests.length + 1,
      uuid: crypto.randomUUID(),
      guest_label: guest_label ? String(guest_label).trim() : `Guest ${session.guests.length + 1}`,
      guest_token_hash: sha256(plainGuestToken),
      is_host: session.guests.length === 0,
      joined_at: new Date().toISOString(),
    };
    session.guests.push(guest);
    ctx.store.saveDb(db);

    return sendOk(
      res,
      {
        restaurant: {
          name: db.restaurant?.name ?? 'Smart Restaurant',
          currency_code: db.restaurant?.currency_code ?? 'USD',
          currency_symbol: db.restaurant?.currency_symbol ?? '$',
        },
        branch: {
          uuid: branch?.uuid ?? '',
          name: branch?.name ?? 'Main Branch',
        },
        table: {
          uuid: table.uuid,
          table_number: table.table_number,
          name: table.name,
          floor_name: floor?.name ?? null,
        },
        wifi:
          db.wifi && db.wifi.show_on_qr_menu !== false && db.wifi.ssid
            ? {
                ssid: db.wifi.ssid,
                security_type: db.wifi.security_type ?? 'WPA2',
                password: db.wifi.password ?? null,
              }
            : null,
        session: {
          ...session,
          guests: session.guests.map((g) => ({
            id: g.id,
            uuid: g.uuid,
            guest_label: g.guest_label,
            is_host: g.is_host,
            joined_at: g.joined_at,
          })),
        },
        guest: {
          id: guest.id,
          uuid: guest.uuid,
          guest_label: guest.guest_label,
          is_host: guest.is_host,
          joined_at: guest.joined_at,
        },
        guest_token: plainGuestToken,
      },
      201
    );
  });

  router.post('/table-sessions/request', (req, res) => {
    const guestToken = req.header('X-Table-Session-Token');
    if (!guestToken) {
      return sendError(res, 'MISSING_SESSION_TOKEN', 'Table session token is required.', 401);
    }
    const tokenHash = sha256(guestToken);
    const db = ctx.store.loadDb();
    let matchedSession: LocalDatabase['table_sessions'][number] | undefined;
    let matchedGuestId: number | null = null;
    for (const s of db.table_sessions) {
      const g = s.guests.find((guest) => guest.guest_token_hash === tokenHash);
      if (g) {
        matchedSession = s;
        matchedGuestId = g.id;
        break;
      }
    }
    if (!matchedSession) {
      return sendError(res, 'INVALID_SESSION_TOKEN', 'Guest session token was not recognized.', 401);
    }
    if (matchedSession.status !== 'active') {
      return sendError(res, 'SESSION_CLOSED', 'This dining session is closed.', 409);
    }
    const { request_type, notes } = req.body ?? {};
    if (!['waiter', 'water', 'cutlery', 'cleaning', 'bill', 'split_bill'].includes(String(request_type))) {
      return sendError(res, 'VALIDATION_ERROR', 'Invalid customer request type.', 422);
    }
    const reqRecord = {
      id: (db.customer_requests.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      branch_id: matchedSession.branch_id,
      table_id: matchedSession.table_id,
      table_session_id: matchedSession.id,
      session_guest_id: matchedGuestId,
      request_type,
      notes: notes ? String(notes).trim() : null,
      status: 'pending' as const,
      created_at: new Date().toISOString(),
    };
    db.customer_requests.unshift(reqRecord);
    const tbl = db.tables.find((t) => t.id === matchedSession!.table_id);
    if (request_type === 'bill' || request_type === 'split_bill') {
      if (tbl) tbl.status = 'bill_requested';
    }
    ctx.store.saveDb(db);
    ctx.ws.broadcastChannels(
      [`branch.${matchedSession.branch_id}.waiters`, `branch.${matchedSession.branch_id}.orders`],
      'customer_request.created',
      {
        request_uuid: reqRecord.uuid,
        request_type: reqRecord.request_type,
        status: reqRecord.status,
        table_number: tbl?.table_number ?? '?',
      }
    );
    return sendOk(res, reqRecord, 201);
  });

  router.post('/table-sessions/:uuid/close', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const sessionUuid = String(req.params.uuid);
    const db = ctx.store.loadDb();
    const session = db.table_sessions.find((s) => s.uuid === sessionUuid);
    if (!session) {
      return sendError(res, 'NOT_FOUND', 'Table session not found.', 404);
    }
    if (session.status !== 'active') {
      return sendError(res, 'SESSION_ALREADY_CLOSED', 'Table session is already closed.', 409);
    }
    session.status = 'closed';
    session.closed_at = new Date().toISOString();
    const primary = db.tables.find((t) => t.id === session.table_id);
    if (primary) {
      primary.status = 'cleaning';
      primary.merged_group_uuid = null;
    }
    for (const tbl of db.tables) {
      if (session.merged_table_ids.includes(tbl.id)) {
        tbl.status = 'cleaning';
        tbl.merged_group_uuid = null;
      }
    }
    appendAudit(db, 'table_session.closed', req.authUser!, session.branch_id, 'TableSession', session.id, null, req);
    ctx.store.saveDb(db);
    return sendOk(res, session);
  });

  return router;
}
