import crypto from 'node:crypto';
import net from 'node:net';
import { Router } from 'express';
import { detectLanAddresses } from '../config/runtime';
import {
  recordStockMovement,
  serializeIngredient,
  serializePurchaseOrder,
  serializeRecipe,
} from '../lib/domainHelpers';
import {
  appendAudit,
  createAuthMiddleware,
  round2,
  round4,
  sendError,
  sendOk,
  type AuthedRequest,
  type ServerContext,
} from '../lib/http';
import type { LocalDatabase } from '../types/database';

export function createInventoryAndDeploymentRouter(ctx: ServerContext): Router {
  const router = Router();
  const { requireAuth, requirePermission } = createAuthMiddleware(ctx.store);

  const generateFingerprint = () => {
    const raw = crypto.createHash('sha256').update(crypto.randomUUID() + String(Date.now())).digest('hex').toUpperCase();
    return raw.match(/.{1,2}/g)?.join(':') ?? raw;
  };

  const renderDeploymentTemplates = (cfg: LocalDatabase['local_network_configs'][number]) => {
    const forwarders = cfg.upstream_dns.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
    const nginx_conf = `server {\n    listen 80;\n    server_name ${cfg.local_domain} *.restaurant.local;\n    return 301 https://$host:${cfg.https_port}$request_uri;\n}\n\nserver {\n    listen ${cfg.https_port} ssl http2;\n    server_name ${cfg.local_domain} *.restaurant.local;\n    root /opt/smart-restaurant-os/frontend/dist;\n    server_tokens off;\n\n    ssl_certificate     /opt/smart-restaurant-os/tls/server-fullchain.crt;\n    ssl_certificate_key /opt/smart-restaurant-os/tls/private/server.key;\n    ssl_protocols       TLSv1.2 TLSv1.3;\n\n    location /api/ { proxy_pass http://127.0.0.1:3000; }\n    location /ws/ {\n        proxy_pass http://127.0.0.1:${cfg.ws_port};\n        proxy_http_version 1.1;\n        proxy_set_header Upgrade $http_upgrade;\n        proxy_set_header Connection "Upgrade";\n    }\n    location / { try_files $uri $uri/ /index.html; }\n}`;
    const corefile = `restaurant.local:53 {\n    hosts /opt/smart-restaurant-os/dns/smartrestaurant.hosts {\n        fallthrough\n    }\n    reload 10s\n}\n\n.:53 {\n    forward . ${forwarders} {\n        expire 10s\n        health_check 5s\n    }\n    cache 60\n}`;
    const hosts_entries = `${cfg.local_server_ip} ${cfg.local_domain}\n${cfg.local_server_ip} restaurant.local\n${cfg.local_server_ip} pos.restaurant.local\n${cfg.local_server_ip} kds.restaurant.local\n${cfg.local_server_ip} waiter.restaurant.local\n${cfg.local_server_ip} qr.restaurant.local`;
    const tls_script = `#!/usr/bin/env bash\n./infrastructure/local-server/tls/generate-lan-ca.sh "${cfg.local_server_ip}" "${cfg.local_domain}"\n`;
    return { nginx_conf, corefile, hosts_entries, tls_script };
  };

  const getOrCreateNetworkConfig = (db: LocalDatabase, restId: number, branchId: number) => {
    let cfg = db.local_network_configs.find((c) => c.restaurant_id === restId && c.branch_id === branchId);
    if (!cfg) {
      const branch = db.branches.find((b) => b.id === branchId);
      const slug = (branch?.code ?? 'main').toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'main';
      const detectedIp = detectLanAddresses(ctx.config.port)[0]?.address ?? '192.168.10.50';
      cfg = {
        id: (db.local_network_configs.at(-1)?.id ?? 0) + 1,
        uuid: crypto.randomUUID(),
        restaurant_id: restId,
        branch_id: branchId,
        local_domain: `${slug}.restaurant.local`,
        local_server_ip: detectedIp,
        https_port: 443,
        ws_port: ctx.config.port,
        mdns_enabled: true,
        split_dns_enabled: true,
        tls_enabled: true,
        ca_common_name: 'Smart Restaurant OS Local Root CA',
        ca_fingerprint_sha256: generateFingerprint(),
        server_cert_expires_at: new Date(Date.now() + 825 * 86400 * 1000).toISOString(),
        upstream_dns: '1.1.1.1, 8.8.8.8',
      };
      db.local_network_configs.push(cfg);
      ctx.store.saveDb(db);
    }
    return cfg;
  };

  router.get('/inventory/ingredients', requireAuth, requirePermission('inventory.view'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const rows = db.ingredients
      .filter((i) => i.restaurant_id === restId && i.branch_id === branchId)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(serializeIngredient);
    return sendOk(res, rows);
  });

  router.post('/inventory/ingredients', requireAuth, requirePermission('inventory.manage'), (req: AuthedRequest, res) => {
    const { branch_id, name, sku, category, base_unit, current_stock, par_level, reorder_point, unit_cost } = req.body ?? {};
    const validCategories = ['produce', 'meat', 'dairy', 'dry_goods', 'beverage', 'packaging', 'other'];
    const validUnits = ['kg', 'g', 'l', 'ml', 'pcs'];
    if (!name || !String(name).trim() || !sku || !String(sku).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Ingredient name and SKU are required.', 422);
    }
    if (!validCategories.includes(String(category)) || !validUnits.includes(String(base_unit))) {
      return sendError(res, 'VALIDATION_ERROR', 'Invalid category or base measurement unit.', 422);
    }
    const costNum = Number(unit_cost);
    if (Number.isNaN(costNum) || costNum < 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Unit cost must be 0 or greater.', 422);
    }
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = branch_id ? Number(branch_id) : (req.authUser!.default_branch_id ?? 1);
    const normalizedSku = String(sku).trim().toUpperCase();
    if (db.ingredients.some((i) => i.branch_id === branchId && i.sku === normalizedSku)) {
      return sendError(res, 'DUPLICATE_SKU', 'An ingredient with this SKU already exists on this branch.', 422);
    }

    const initialStock = round4(Math.max(0, Number(current_stock ?? 0)));
    const ing: LocalDatabase['ingredients'][number] = {
      id: (db.ingredients.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      restaurant_id: restId,
      branch_id: branchId,
      name: String(name).trim().slice(0, 160),
      sku: normalizedSku.slice(0, 64),
      category,
      base_unit,
      current_stock: 0,
      par_level: round4(Math.max(0, Number(par_level ?? 0))),
      reorder_point: round4(Math.max(0, Number(reorder_point ?? 0))),
      unit_cost: round4(costNum),
      is_active: true,
    };
    db.ingredients.push(ing);

    if (initialStock > 0) {
      recordStockMovement(
        db,
        ing,
        'opening_balance',
        initialStock,
        req.authUser!.id,
        ing.unit_cost,
        'Ingredient',
        ing.id,
        'Opening inventory balance'
      );
    }

    appendAudit(db, 'ingredient.created', req.authUser!, branchId, 'Ingredient', ing.id, { sku: normalizedSku }, req);
    ctx.store.saveDb(db);
    return sendOk(res, serializeIngredient(ing), 201);
  });

  router.post('/inventory/ingredients/:uuid/adjust', requireAuth, requirePermission('inventory.manage'), (req: AuthedRequest, res) => {
    const { adjustment_type, quantity, notes } = req.body ?? {};
    if (!['adjustment_in', 'adjustment_out'].includes(String(adjustment_type))) {
      return sendError(res, 'VALIDATION_ERROR', 'adjustment_type must be adjustment_in or adjustment_out.', 422);
    }
    const qty = Number(quantity);
    if (Number.isNaN(qty) || qty <= 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Adjustment quantity must be greater than zero.', 422);
    }
    if (!notes || !String(notes).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Adjustment notes are required for audit tracking.', 422);
    }
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const ing = db.ingredients.find((i) => i.restaurant_id === restId && i.uuid === String(req.params.uuid));
    if (!ing) {
      return sendError(res, 'NOT_FOUND', 'Ingredient not found.', 404);
    }
    const delta = adjustment_type === 'adjustment_in' ? qty : -qty;
    const movement = recordStockMovement(
      db,
      ing,
      adjustment_type,
      delta,
      req.authUser!.id,
      ing.unit_cost,
      'Ingredient',
      ing.id,
      String(notes).trim()
    );
    appendAudit(db, 'ingredient.adjusted', req.authUser!, ing.branch_id, 'Ingredient', ing.id, { type: adjustment_type, delta }, req);
    ctx.store.saveDb(db);
    return sendOk(res, { ingredient: serializeIngredient(ing), movement });
  });

  router.get('/inventory/movements', requireAuth, requirePermission('inventory.view'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const ingredientId = req.query.ingredient_id ? Number(req.query.ingredient_id) : null;
    const rows = db.stock_movements
      .filter((m) => m.branch_id === branchId && (!ingredientId || m.ingredient_id === ingredientId))
      .slice(-150)
      .reverse()
      .map((m) => ({
        ...m,
        ingredient: db.ingredients.find((i) => i.id === m.ingredient_id) ?? null,
      }));
    return sendOk(res, rows);
  });

  router.get('/inventory/recipes', requireAuth, requirePermission('inventory.view'), (_req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const rows = db.recipes
      .filter((r) => r.restaurant_id === restId)
      .slice()
      .sort((a, b) => b.id - a.id)
      .map((r) => serializeRecipe(db, r));
    return sendOk(res, rows);
  });

  router.post('/inventory/recipes', requireAuth, requirePermission('inventory.manage'), (req: AuthedRequest, res) => {
    const { product_id, yield_quantity, notes, items } = req.body ?? {};
    if (!product_id || !Array.isArray(items) || items.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Product and at least one recipe ingredient are required.', 422);
    }
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const product = db.products.find((p) => p.restaurant_id === restId && p.id === Number(product_id));
    if (!product) {
      return sendError(res, 'NOT_FOUND', 'Menu product not found.', 404);
    }
    const validUnits = ['kg', 'g', 'l', 'ml', 'pcs'];
    for (const row of items as Array<Record<string, unknown>>) {
      const ing = db.ingredients.find((i) => i.restaurant_id === restId && i.id === Number(row.ingredient_id));
      if (!ing) {
        return sendError(res, 'VALIDATION_ERROR', 'Invalid ingredient referenced in recipe.', 422);
      }
      if (!(Number(row.quantity_required) > 0) || !validUnits.includes(String(row.unit))) {
        return sendError(res, 'VALIDATION_ERROR', 'Each recipe item requires a positive quantity and valid unit.', 422);
      }
    }

    let recipe = db.recipes.find((r) => r.product_id === product.id);
    if (!recipe) {
      recipe = {
        id: (db.recipes.at(-1)?.id ?? 0) + 1,
        uuid: crypto.randomUUID(),
        restaurant_id: restId,
        product_id: product.id,
        yield_quantity: Math.round(Math.max(0.001, Number(yield_quantity ?? 1)) * 1000) / 1000,
        notes: notes ? String(notes).trim().slice(0, 300) : null,
        items: [],
      };
      db.recipes.push(recipe);
    } else {
      recipe.yield_quantity = Math.round(Math.max(0.001, Number(yield_quantity ?? 1)) * 1000) / 1000;
      recipe.notes = notes ? String(notes).trim().slice(0, 300) : null;
    }

    let riSeq = db.recipes.reduce((max, r) => Math.max(max, ...r.items.map((x) => x.id), 0), 0);
    recipe.items = (items as Array<Record<string, unknown>>).map((row) => ({
      id: ++riSeq,
      recipe_id: recipe!.id,
      ingredient_id: Number(row.ingredient_id),
      quantity_required: round4(Number(row.quantity_required)),
      unit: row.unit as 'kg' | 'g' | 'l' | 'ml' | 'pcs',
      wastage_factor_pct: round2(Math.min(90, Math.max(0, Number(row.wastage_factor_pct ?? 0)))),
    }));

    appendAudit(db, 'recipe.saved', req.authUser!, req.authUser!.default_branch_id, 'Recipe', recipe.id, { product_id: product.id }, req);
    ctx.store.saveDb(db);
    return sendOk(res, serializeRecipe(db, recipe), 201);
  });

  router.get('/inventory/wastage', requireAuth, requirePermission('inventory.view'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const rows = db.wastage_logs
      .filter((w) => w.branch_id === branchId)
      .slice(-100)
      .reverse()
      .map((w) => ({
        ...w,
        ingredient: db.ingredients.find((i) => i.id === w.ingredient_id) ?? null,
      }));
    return sendOk(res, rows);
  });

  router.post('/inventory/wastage', requireAuth, requirePermission('inventory.manage'), (req: AuthedRequest, res) => {
    const { ingredient_id, quantity, reason, notes } = req.body ?? {};
    const validReasons = ['spoiled', 'expired', 'spill', 'prep_trim', 'burnt', 'other'];
    const qty = round4(Number(quantity));
    if (!ingredient_id || !(qty > 0) || !validReasons.includes(String(reason))) {
      return sendError(res, 'VALIDATION_ERROR', 'Valid ingredient, positive quantity, and wastage reason are required.', 422);
    }
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const ing = db.ingredients.find((i) => i.restaurant_id === restId && i.id === Number(ingredient_id));
    if (!ing) {
      return sendError(res, 'NOT_FOUND', 'Ingredient not found.', 404);
    }
    const estimatedCost = round2(qty * Number(ing.unit_cost));
    const log: LocalDatabase['wastage_logs'][number] = {
      id: (db.wastage_logs.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      branch_id: ing.branch_id,
      ingredient_id: ing.id,
      logged_by_user_id: req.authUser!.id,
      quantity: qty,
      reason,
      estimated_cost: estimatedCost,
      notes: notes ? String(notes).trim().slice(0, 300) : null,
      logged_at: new Date().toISOString(),
    };
    db.wastage_logs.push(log);

    recordStockMovement(
      db,
      ing,
      'wastage',
      -qty,
      req.authUser!.id,
      ing.unit_cost,
      'WastageLog',
      log.id,
      `Wastage (${reason}): ${log.notes ?? ing.name}`
    );

    appendAudit(db, 'wastage.logged', req.authUser!, ing.branch_id, 'WastageLog', log.id, { ingredient_id: ing.id, quantity: qty, estimated_cost: estimatedCost }, req);
    ctx.store.saveDb(db);
    return sendOk(res, { ...log, ingredient: ing }, 201);
  });

  router.get('/procurement/suppliers', requireAuth, requirePermission('inventory.view'), (_req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const rows = db.suppliers
      .filter((s) => s.restaurant_id === restId)
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name));
    return sendOk(res, rows);
  });

  router.post('/procurement/suppliers', requireAuth, requirePermission('inventory.manage'), (req: AuthedRequest, res) => {
    const { name, contact_name, phone, email, address, payment_terms } = req.body ?? {};
    if (!name || !String(name).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Supplier name is required.', 422);
    }
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const supplier: LocalDatabase['suppliers'][number] = {
      id: (db.suppliers.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      restaurant_id: restId,
      name: String(name).trim().slice(0, 160),
      contact_name: contact_name ? String(contact_name).trim().slice(0, 120) : null,
      phone: phone ? String(phone).trim().slice(0, 40) : null,
      email: email ? String(email).trim().slice(0, 160) : null,
      address: address ? String(address).trim().slice(0, 255) : null,
      payment_terms: payment_terms ? String(payment_terms).trim().slice(0, 80) : null,
      is_active: true,
    };
    db.suppliers.push(supplier);
    appendAudit(db, 'supplier.created', req.authUser!, req.authUser!.default_branch_id, 'Supplier', supplier.id, { name: supplier.name }, req);
    ctx.store.saveDb(db);
    return sendOk(res, supplier, 201);
  });

  router.get('/procurement/purchase-orders', requireAuth, requirePermission('inventory.view'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const rows = db.purchase_orders
      .filter((po) => po.restaurant_id === restId && po.branch_id === branchId)
      .slice(-100)
      .reverse()
      .map((po) => serializePurchaseOrder(db, po));
    return sendOk(res, rows);
  });

  router.post('/procurement/purchase-orders', requireAuth, requirePermission('inventory.manage'), (req: AuthedRequest, res) => {
    const { branch_id, supplier_id, expected_date, tax_total, notes, submit_now, items } = req.body ?? {};
    if (!supplier_id || !Array.isArray(items) || items.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Supplier and at least one purchase order line item are required.', 422);
    }
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = branch_id ? Number(branch_id) : (req.authUser!.default_branch_id ?? 1);
    const supplier = db.suppliers.find((s) => s.restaurant_id === restId && s.id === Number(supplier_id));
    if (!supplier) {
      return sendError(res, 'NOT_FOUND', 'Supplier not found.', 404);
    }

    let poItemSeq = db.purchase_orders.reduce((max, po) => Math.max(max, ...po.items.map((x) => x.id), 0), 0);
    const poId = (db.purchase_orders.at(-1)?.id ?? 0) + 1;
    const seq = db.purchase_orders.filter((po) => po.branch_id === branchId).length + 1;
    const nowDate = new Date();
    const yy = String(nowDate.getUTCFullYear()).slice(-2);
    const mm = String(nowDate.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(nowDate.getUTCDate()).padStart(2, '0');
    const poNumber = `PO-${yy}${mm}${dd}-${String(seq).padStart(4, '0')}`;

    let subtotal = 0;
    const lineItems: LocalDatabase['purchase_orders'][number]['items'] = [];
    for (const row of items as Array<Record<string, unknown>>) {
      const ing = db.ingredients.find((i) => i.restaurant_id === restId && i.id === Number(row.ingredient_id));
      const qty = round4(Number(row.quantity_ordered));
      const cost = round4(Number(row.unit_cost));
      if (!ing || !(qty > 0) || Number.isNaN(cost) || cost < 0) {
        return sendError(res, 'VALIDATION_ERROR', 'Each PO line requires a valid ingredient, positive quantity, and non-negative unit cost.', 422);
      }
      const lineTotal = round2(qty * cost);
      subtotal += lineTotal;
      lineItems.push({
        id: ++poItemSeq,
        purchase_order_id: poId,
        ingredient_id: ing.id,
        quantity_ordered: qty,
        quantity_received: 0,
        unit_cost: cost,
        line_total: lineTotal,
      });
    }

    const taxAmount = round2(Math.max(0, Number(tax_total ?? 0)));
    const shouldSubmit = submit_now === undefined ? true : Boolean(submit_now);
    const po: LocalDatabase['purchase_orders'][number] = {
      id: poId,
      uuid: crypto.randomUUID(),
      restaurant_id: restId,
      branch_id: branchId,
      supplier_id: supplier.id,
      created_by_user_id: req.authUser!.id,
      po_number: poNumber,
      status: shouldSubmit ? 'ordered' : 'draft',
      expected_date: expected_date ? String(expected_date) : null,
      subtotal: round2(subtotal),
      tax_total: taxAmount,
      grand_total: round2(subtotal + taxAmount),
      notes: notes ? String(notes).trim().slice(0, 500) : null,
      ordered_at: shouldSubmit ? nowDate.toISOString() : null,
      received_at: null,
      items: lineItems,
    };
    db.purchase_orders.push(po);
    appendAudit(db, 'purchase_order.created', req.authUser!, branchId, 'PurchaseOrder', po.id, { po_number: poNumber }, req);
    ctx.store.saveDb(db);
    return sendOk(res, serializePurchaseOrder(db, po), 201);
  });

  router.patch('/procurement/purchase-orders/:uuid/status', requireAuth, requirePermission('inventory.manage'), (req: AuthedRequest, res) => {
    const { status } = req.body ?? {};
    if (!['ordered', 'cancelled'].includes(String(status))) {
      return sendError(res, 'VALIDATION_ERROR', 'Status must be ordered or cancelled.', 422);
    }
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const po = db.purchase_orders.find((p) => p.restaurant_id === restId && p.uuid === String(req.params.uuid));
    if (!po) {
      return sendError(res, 'NOT_FOUND', 'Purchase order not found.', 404);
    }
    if (po.status === 'received' || po.status === 'cancelled') {
      return sendError(res, 'PO_LOCKED', 'Completed or cancelled purchase orders cannot change state.', 422);
    }
    po.status = status;
    if (status === 'ordered' && !po.ordered_at) {
      po.ordered_at = new Date().toISOString();
    }
    appendAudit(db, 'purchase_order.status_updated', req.authUser!, po.branch_id, 'PurchaseOrder', po.id, { status }, req);
    ctx.store.saveDb(db);
    return sendOk(res, serializePurchaseOrder(db, po));
  });

  router.post('/procurement/purchase-orders/:uuid/receive', requireAuth, requirePermission('inventory.manage'), (req: AuthedRequest, res) => {
    const { supplier_invoice_number, notes, items } = req.body ?? {};
    if (!Array.isArray(items) || items.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'At least one received item line is required.', 422);
    }
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const po = db.purchase_orders.find((p) => p.restaurant_id === restId && p.uuid === String(req.params.uuid));
    if (!po) {
      return sendError(res, 'NOT_FOUND', 'Purchase order not found.', 404);
    }
    if (po.status === 'received' || po.status === 'cancelled') {
      return sendError(res, 'PO_LOCKED', 'This purchase order is already closed.', 422);
    }

    const nowDate = new Date();
    const yy = String(nowDate.getUTCFullYear()).slice(-2);
    const mm = String(nowDate.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(nowDate.getUTCDate()).padStart(2, '0');
    const seq = db.goods_receipts.filter((g) => g.branch_id === po.branch_id).length + 1;
    const grnNumber = `GRN-${yy}${mm}${dd}-${String(seq).padStart(4, '0')}`;
    const grnId = (db.goods_receipts.at(-1)?.id ?? 0) + 1;
    let grnItemSeq = db.goods_receipts.reduce((max, g) => Math.max(max, ...g.items.map((x) => x.id), 0), 0);

    const grnItems: LocalDatabase['goods_receipts'][number]['items'] = [];
    for (const row of items as Array<Record<string, unknown>>) {
      const poItem = po.items.find((i) => i.id === Number(row.purchase_order_item_id));
      if (!poItem) continue;
      const qty = round4(Number(row.quantity_received));
      if (!(qty > 0)) continue;
      const unitCost =
        row.unit_cost !== undefined && row.unit_cost !== null && row.unit_cost !== ''
          ? round4(Math.max(0, Number(row.unit_cost)))
          : Number(poItem.unit_cost);

      grnItems.push({
        id: ++grnItemSeq,
        goods_receipt_id: grnId,
        purchase_order_item_id: poItem.id,
        ingredient_id: poItem.ingredient_id,
        quantity_received: qty,
        unit_cost: unitCost,
        batch_number: row.batch_number ? String(row.batch_number).trim().slice(0, 80) : null,
        expiry_date: row.expiry_date ? String(row.expiry_date) : null,
      });

      poItem.quantity_received = round4(poItem.quantity_received + qty);

      const ing = db.ingredients.find((i) => i.id === poItem.ingredient_id);
      if (ing) {
        const existingStock = Math.max(0, Number(ing.current_stock));
        const totalQty = existingStock + qty;
        if (totalQty > 0) {
          const weightedCost = (existingStock * Number(ing.unit_cost) + qty * unitCost) / totalQty;
          ing.unit_cost = round4(weightedCost);
        }
        recordStockMovement(
          db,
          ing,
          'purchase_receipt',
          qty,
          req.authUser!.id,
          unitCost,
          'GoodsReceipt',
          grnId,
          `GRN ${grnNumber} (PO ${po.po_number})`
        );
      }
    }

    if (grnItems.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'No valid purchase order line quantities were provided.', 422);
    }

    const grn: LocalDatabase['goods_receipts'][number] = {
      id: grnId,
      uuid: crypto.randomUUID(),
      branch_id: po.branch_id,
      purchase_order_id: po.id,
      received_by_user_id: req.authUser!.id,
      grn_number: grnNumber,
      supplier_invoice_number: supplier_invoice_number ? String(supplier_invoice_number).trim().slice(0, 80) : null,
      notes: notes ? String(notes).trim().slice(0, 500) : null,
      received_at: nowDate.toISOString(),
      items: grnItems,
    };
    db.goods_receipts.push(grn);

    const allReceived = po.items.every((i) => i.quantity_received + 0.0001 >= i.quantity_ordered);
    po.status = allReceived ? 'received' : 'partially_received';
    po.received_at = allReceived ? nowDate.toISOString() : null;

    appendAudit(db, 'goods_receipt.posted', req.authUser!, po.branch_id, 'GoodsReceipt', grn.id, { grn_number: grnNumber, po_number: po.po_number }, req);
    ctx.store.saveDb(db);
    return sendOk(
      res,
      {
        goods_receipt: {
          ...grn,
          purchase_order: { ...po, supplier: db.suppliers.find((s) => s.id === po.supplier_id) ?? null },
          items: grn.items.map((gi) => ({
            ...gi,
            ingredient: db.ingredients.find((i) => i.id === gi.ingredient_id) ?? null,
          })),
        },
        purchase_order: serializePurchaseOrder(db, po),
      },
      201
    );
  });

  router.get('/procurement/goods-receipts', requireAuth, requirePermission('inventory.view'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const rows = db.goods_receipts
      .filter((grn) => grn.branch_id === branchId)
      .slice(-100)
      .reverse()
      .map((grn) => {
        const po = db.purchase_orders.find((p) => p.id === grn.purchase_order_id) ?? null;
        return {
          ...grn,
          purchase_order: po
            ? {
                ...po,
                supplier: db.suppliers.find((s) => s.id === po.supplier_id) ?? null,
              }
            : null,
          items: grn.items.map((gi) => ({
            ...gi,
            ingredient: db.ingredients.find((i) => i.id === gi.ingredient_id) ?? null,
          })),
        };
      });
    return sendOk(res, rows);
  });

  router.get('/deployment/lan-info', requireAuth, (_req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const addresses = detectLanAddresses(ctx.config.port);
    const primaryBranch = db.branches.find((b) => b.is_primary) ?? db.branches[0] ?? null;
    const primaryUrl = addresses[0]?.url ?? `http://127.0.0.1:${ctx.config.port}`;
    return sendOk(res, {
      port: ctx.config.port,
      ws_path: '/ws/local',
      primary_url: primaryUrl,
      primary_ws_url: `${primaryUrl.replace(/^http/, 'ws')}/ws/local`,
      addresses: addresses.map((addr) => ({
        ...addr,
        ws_url: `ws://${addr.address}:${ctx.config.port}/ws/local`,
      })),
      identity: {
        installation_uuid: db.installation?.installation_uuid ?? null,
        company_uuid: db.company?.uuid ?? null,
        restaurant_uuid: db.restaurant?.uuid ?? null,
        branch_uuid: primaryBranch?.uuid ?? null,
        deployment_mode: db.installation?.deployment_mode ?? 'standalone',
      },
    });
  });

  router.get('/deployment/network', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const config = getOrCreateNetworkConfig(db, restId, branchId);
    const devices = db.registered_lan_devices
      .filter((d) => d.restaurant_id === restId)
      .slice()
      .sort((a, b) => (b.last_seen_at ?? '').localeCompare(a.last_seen_at ?? ''));

    return sendOk(res, {
      config,
      devices,
      templates: renderDeploymentTemplates(config),
    });
  });

  router.put('/deployment/network', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    const domain = String(body.local_domain ?? '').trim().toLowerCase();
    const ip = String(body.local_server_ip ?? '').trim();
    const httpsPort = Number(body.https_port ?? 443);
    const wsPort = Number(body.ws_port ?? 8080);

    if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(domain)) {
      return sendError(res, 'VALIDATION_ERROR', 'Local domain must be a valid hostname (e.g. main.restaurant.local).', 422);
    }
    if (net.isIP(ip) === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Local server IP must be a valid IPv4 or IPv6 address.', 422);
    }
    if (!Number.isInteger(httpsPort) || httpsPort < 1 || httpsPort > 65535 || !Number.isInteger(wsPort) || wsPort < 1 || wsPort > 65535) {
      return sendError(res, 'VALIDATION_ERROR', 'Ports must be valid TCP port numbers (1-65535).', 422);
    }

    const rawUpstream = String(body.upstream_dns ?? '1.1.1.1, 8.8.8.8');
    const validDns = Array.from(
      new Set(
        rawUpstream
          .split(/[\s,]+/)
          .map((s) => s.trim())
          .filter((s) => net.isIP(s) !== 0)
      )
    );
    if (validDns.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Upstream DNS must include at least one valid IP address.', 422);
    }

    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = body.branch_id ? Number(body.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const config = getOrCreateNetworkConfig(db, restId, branchId);

    config.local_domain = domain;
    config.local_server_ip = ip;
    config.https_port = httpsPort;
    config.ws_port = wsPort;
    config.mdns_enabled = Boolean(body.mdns_enabled);
    config.split_dns_enabled = Boolean(body.split_dns_enabled);
    config.tls_enabled = Boolean(body.tls_enabled);
    config.upstream_dns = validDns.join(', ');
    if (body.rotate_ca) {
      config.ca_fingerprint_sha256 = generateFingerprint();
      config.server_cert_expires_at = new Date(Date.now() + 825 * 86400 * 1000).toISOString();
    }

    appendAudit(db, 'deployment.network_updated', req.authUser!, branchId, 'LocalNetworkConfig', config.id, { domain, ip }, req);
    ctx.store.saveDb(db);

    const devices = db.registered_lan_devices
      .filter((d) => d.restaurant_id === restId)
      .slice()
      .sort((a, b) => (b.last_seen_at ?? '').localeCompare(a.last_seen_at ?? ''));

    return sendOk(res, {
      config,
      devices,
      templates: renderDeploymentTemplates(config),
    });
  });

  router.post('/deployment/devices/register', requireAuth, (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    const deviceUuid = String(body.device_uuid ?? '').trim();
    const deviceName = String(body.device_name ?? '').trim();
    const deviceRole = String(body.device_role ?? 'pos');
    const platform = String(body.platform ?? 'pwa');

    if (!/^[a-zA-Z0-9-]{8,64}$/.test(deviceUuid) || !deviceName) {
      return sendError(res, 'VALIDATION_ERROR', 'Valid device UUID and device name are required.', 422);
    }
    if (!['pos', 'kds', 'waiter', 'admin', 'customer_kiosk'].includes(deviceRole)) {
      return sendError(res, 'VALIDATION_ERROR', 'Invalid device role.', 422);
    }
    if (!['pwa', 'desktop', 'android', 'browser'].includes(platform)) {
      return sendError(res, 'VALIDATION_ERROR', 'Invalid device platform.', 422);
    }

    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = body.branch_id ? Number(body.branch_id) : (req.authUser!.default_branch_id ?? 1);

    const existing = db.registered_lan_devices.find((d) => d.restaurant_id === restId && d.device_uuid === deviceUuid);

    if (existing && existing.revoked_at) {
      return sendError(res, 'DEVICE_REVOKED', 'This terminal device was revoked by an administrator.', 403);
    }

    const nowIso = new Date().toISOString();
    if (existing) {
      existing.branch_id = branchId;
      existing.device_name = deviceName.slice(0, 120);
      existing.device_role = deviceRole as typeof existing.device_role;
      existing.platform = platform as typeof existing.platform;
      existing.lan_ip = req.ip ?? null;
      existing.user_agent = String(req.headers['user-agent'] ?? '').slice(0, 250) || null;
      existing.is_active = true;
      existing.last_seen_at = nowIso;
      ctx.store.saveDb(db);
      return sendOk(res, existing);
    }

    const device = {
      id: (db.registered_lan_devices.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      restaurant_id: restId,
      branch_id: branchId,
      device_uuid: deviceUuid,
      device_name: deviceName.slice(0, 120),
      device_role: deviceRole as LocalDatabase['registered_lan_devices'][number]['device_role'],
      platform: platform as LocalDatabase['registered_lan_devices'][number]['platform'],
      lan_ip: req.ip ?? null,
      user_agent: String(req.headers['user-agent'] ?? '').slice(0, 250) || null,
      is_active: true,
      last_seen_at: nowIso,
      revoked_at: null,
    };
    db.registered_lan_devices.push(device);
    appendAudit(db, 'deployment.device_registered', req.authUser!, branchId, 'RegisteredLanDevice', device.id, { device_name: device.device_name }, req);
    ctx.store.saveDb(db);
    return sendOk(res, device, 201);
  });

  router.patch('/deployment/devices/:uuid/revoke', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const device = db.registered_lan_devices.find(
      (d) => d.restaurant_id === restId && d.uuid === String(req.params.uuid)
    );
    if (!device) {
      return sendError(res, 'NOT_FOUND', 'Registered device not found.', 404);
    }
    device.is_active = false;
    device.revoked_at = new Date().toISOString();
    appendAudit(db, 'deployment.device_revoked', req.authUser!, device.branch_id, 'RegisteredLanDevice', device.id, { device_name: device.device_name }, req);
    ctx.store.saveDb(db);
    return sendOk(res, device);
  });

  router.get('/deployment/artifacts/:artifact', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const artifact = String(req.params.artifact ?? '');
    if (!['nginx', 'corefile', 'hosts', 'tls_command'].includes(artifact)) {
      return sendError(res, 'NOT_FOUND', 'Artifact template not found.', 404);
    }
    const db = ctx.store.loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const config = getOrCreateNetworkConfig(db, restId, branchId);
    const templates = renderDeploymentTemplates(config);

    const map: Record<string, { filename: string; body: string }> = {
      nginx: { filename: 'smart-restaurant-lan.conf', body: templates.nginx_conf },
      corefile: { filename: 'Corefile', body: templates.corefile },
      hosts: { filename: 'smartrestaurant.hosts', body: templates.hosts_entries },
      tls_command: { filename: 'lan-ca-provision.sh', body: templates.tls_script },
    };
    const chosen = map[artifact];
    res.setHeader('Content-Type', 'text/plain; charset=UTF-8');
    res.setHeader('Content-Disposition', `attachment; filename="${chosen.filename}"`);
    return res.status(200).send(chosen.body);
  });

  router.get('/cloud/sync/status', requireAuth, requirePermission('settings.manage'), (_req, res) => {
    const db = ctx.store.loadDb();
    const registry = db.installation;
    const installationUuid = registry?.installation_uuid ?? 'local-unregistered-uuid';
    const backups = db.cloud_backups.slice().sort((a, b) => b.backed_up_at.localeCompare(a.backed_up_at));
    const conflicts = db.cloud_conflicts.filter((c) => c.status === 'conflict');

    return sendOk(res, {
      installation_uuid: installationUuid,
      company_uuid: db.company?.uuid ?? registry?.company_uuid ?? null,
      deployment_mode: registry?.deployment_mode ?? 'standalone',
      outbox_pending_count: ctx.store.getOutboxPendingCount(),
      cloud_registered: Boolean(registry?.cloud_registered),
      cloud_registered_at: registry?.cloud_registered_at ?? null,
      last_synced_at: backups[0]?.backed_up_at ?? null,
      backups,
      conflicts,
    });
  });

  router.post('/cloud/sync/register', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    if (!db.installation || !db.restaurant) {
      return sendError(res, 'NOT_FOUND', 'Local installation not initialized.', 404);
    }
    db.installation.cloud_registered = true;
    db.installation.cloud_registered_at = new Date().toISOString();
    db.installation.deployment_mode = 'branch_connected';
    appendAudit(db, 'cloud.registered', req.authUser!, req.authUser!.default_branch_id, 'Restaurant', db.restaurant.id, { installation_uuid: db.installation.installation_uuid }, req);
    ctx.store.saveDb(db);
    return sendOk(res, {
      cloud_registered: true,
      deployment_mode: db.installation.deployment_mode,
      installation_uuid: db.installation.installation_uuid,
      last_synced_at: new Date().toISOString(),
    });
  });

  router.post('/cloud/backups', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    if (!db.installation || !db.installation.cloud_registered) {
      return sendError(res, 'NOT_REGISTERED', 'Installation is not registered with the cloud backup service.', 403);
    }
    const filename = `sros-backup-${db.installation.installation_uuid}-${new Date().toISOString().replace(/[:.]/g, '')}.enc`;
    const payloadStr = JSON.stringify({ company: db.company, restaurant: db.restaurant, timestamp: new Date().toISOString() });
    const checksum = crypto.createHash('sha256').update(payloadStr).digest('hex');

    const backup = {
      id: (db.cloud_backups.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      installation_id: 1,
      backup_filename: filename,
      file_size_bytes: Buffer.byteLength(payloadStr, 'utf8'),
      checksum_sha256: checksum,
      is_encrypted: true,
      backed_up_at: new Date().toISOString(),
    };
    db.cloud_backups.push(backup);
    appendAudit(db, 'cloud.backup_created', req.authUser!, req.authUser!.default_branch_id, 'CloudBackup', backup.id, { filename }, req);
    ctx.store.saveDb(db);
    return sendOk(res, backup, 201);
  });

  router.post('/cloud/sync/push', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const { mutations } = req.body ?? {};
    if (!Array.isArray(mutations)) {
      return sendError(res, 'VALIDATION_ERROR', 'Mutations array is required.', 422);
    }
    const db = ctx.store.loadDb();
    if (!db.installation || !db.installation.cloud_registered) {
      return sendError(res, 'NOT_REGISTERED', 'Installation not registered with cloud sync.', 403);
    }

    let applied = 0;
    const conflicts = 0;
    for (const m of mutations) {
      if (!m.mutation_id || !m.entity_type) continue;
      const exists = db.cloud_conflicts.find((c) => c.mutation_id === m.mutation_id);
      if (exists) continue;

      db.cloud_conflicts.push({
        id: (db.cloud_conflicts.at(-1)?.id ?? 0) + 1,
        uuid: crypto.randomUUID(),
        installation_id: 1,
        mutation_id: String(m.mutation_id),
        entity_type: String(m.entity_type),
        entity_id: Number(m.entity_id ?? 1),
        action: String(m.action ?? 'update'),
        payload: m.payload ?? {},
        status: 'applied',
        conflict_details: null,
        occurred_at: new Date().toISOString(),
      });
      applied++;
    }

    ctx.store.saveDb(db);
    return sendOk(res, {
      synced: true,
      applied_count: applied,
      conflict_count: conflicts,
      last_synced_at: new Date().toISOString(),
    });
  });

  router.patch('/cloud/sync/conflicts/:uuid/resolve', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const { resolution } = req.body ?? {};
    if (!['client_wins', 'server_wins'].includes(String(resolution))) {
      return sendError(res, 'VALIDATION_ERROR', 'Valid resolution (client_wins or server_wins) is required.', 422);
    }
    const db = ctx.store.loadDb();
    const conflict = db.cloud_conflicts.find((c) => c.uuid === String(req.params.uuid));
    if (!conflict) {
      return sendError(res, 'NOT_FOUND', 'Conflict record not found.', 404);
    }
    conflict.status = 'applied';
    conflict.conflict_details = {
      resolved_by: req.authUser!.name,
      resolution: String(resolution),
      resolved_at: new Date().toISOString(),
    };
    appendAudit(db, 'cloud.conflict_resolved', req.authUser!, req.authUser!.default_branch_id, 'CloudConflict', conflict.id, { resolution }, req);
    ctx.store.saveDb(db);
    return sendOk(res, conflict);
  });

  const androidFlavors = [
    {
      key: 'pos',
      name: 'Smart Restaurant POS Terminal',
      package_id: 'com.smartrestaurant.pos',
      default_route: '/pos',
      orientation: 'sensorLandscape',
      target_devices: 'Counter POS tablets, cash register touchscreens',
      features: ['Camera (Barcodes/QR)', 'Bluetooth (Receipt Printers)', 'LAN WakeLock', 'Cleartext LAN Permitted'],
    },
    {
      key: 'kds',
      name: 'Smart Restaurant Kitchen Display (KDS)',
      package_id: 'com.smartrestaurant.kds',
      default_route: '/kds',
      orientation: 'landscape',
      target_devices: 'Wall-mounted kitchen monitors, prep station tablets',
      features: ['Always-On Screen (WakeLock)', 'Full Screen Immersive', 'LAN WebSockets', 'Cleartext LAN Permitted'],
    },
    {
      key: 'waiter',
      name: 'Smart Restaurant Waiter Handheld',
      package_id: 'com.smartrestaurant.waiter',
      default_route: '/waiter',
      orientation: 'portrait',
      target_devices: 'Server handheld devices, staff smartphones',
      features: ['Camera (Table QR Scan)', 'Vibration (Call Bells)', 'Fast Offline Cache', 'Cleartext LAN Permitted'],
    },
    {
      key: 'customer',
      name: 'Smart Restaurant Table Kiosk & QR Menu',
      package_id: 'com.smartrestaurant.customer',
      default_route: '/',
      orientation: 'sensorLandscape',
      target_devices: 'On-table guest tablets, self-ordering kiosks',
      features: ['Pinned Screen / Kiosk Mode', 'IndexedDB Menu Cache', 'Offline Outbox Replay', 'Cleartext LAN Permitted'],
    },
  ];

  router.get('/android/flavors', requireAuth, requirePermission('settings.manage'), (_req, res) => {
    return sendOk(res, {
      flavors: androidFlavors,
      build_guide: {
        step1: 'Run npm run build to produce the React Vite production web distribution in dist/',
        step2: 'Run ./android/scripts/build-apks.sh [flavor] to compile APK binaries',
        step3: 'Or open the android/ project directory in Android Studio and select Build > Generate Signed Bundle / APK',
      },
    });
  });

  router.get('/android/artifacts/:flavor/:artifact', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const flavor = String(req.params.flavor);
    const artifact = String(req.params.artifact);
    const f = androidFlavors.find((item) => item.key === flavor);

    if (!f) {
      return sendError(res, 'NOT_FOUND', 'Android flavor not found.', 404);
    }

    let filename = '';
    let content = '';

    if (artifact === 'capacitor_config') {
      filename = `capacitor.config.${flavor}.json`;
      content = JSON.stringify(
        {
          appId: `com.smartrestaurant.os.${flavor}`,
          appName: f.name,
          webDir: 'dist',
          server: {
            androidScheme: 'http',
            cleartext: true,
            allowNavigation: ['localhost', '127.0.0.1', 'restaurant.local', '*.restaurant.local', '192.168.*.*', '10.*.*.*', '172.16.*.*'],
          },
          android: {
            allowMixedContent: true,
            captureInput: true,
            backgroundColor: '#0f172a',
          },
        },
        null,
        2
      );
    } else if (artifact === 'network_security') {
      filename = 'network_security_config.xml';
      content = `<?xml version="1.0" encoding="utf-8"?>\n<network-security-config>\n    <base-config cleartextTrafficPermitted="true">\n        <trust-anchors>\n            <certificates src="system" />\n            <certificates src="user" />\n        </trust-anchors>\n    </base-config>\n    <domain-config cleartextTrafficPermitted="true">\n        <domain includeSubdomains="true">restaurant.local</domain>\n        <domain includeSubdomains="true">localhost</domain>\n        <domain includeSubdomains="true">10.0.0.0</domain>\n        <domain includeSubdomains="true">192.168.0.0</domain>\n    </domain-config>\n</network-security-config>`;
    } else if (artifact === 'manifest') {
      filename = `AndroidManifest.${flavor}.xml`;
      content = `<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android"\n    package="${f.package_id}">\n    <uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />\n    <uses-permission android:name="android.permission.ACCESS_WIFI_STATE" />\n    <uses-permission android:name="android.permission.WAKE_LOCK" />\n    <application\n        android:allowBackup="true"\n        android:label="${f.name}"\n        android:usesCleartextTraffic="true"\n        android:networkSecurityConfig="@xml/network_security_config">\n        <activity\n            android:name=".MainActivity"\n            android:screenOrientation="${f.orientation}"\n            android:exported="true">\n            <intent-filter>\n                <action android:name="android.intent.action.MAIN" />\n                <category android:name="android.intent.category.LAUNCHER" />\n            </intent-filter>\n        </activity>\n    </application>\n</manifest>`;
    } else if (artifact === 'build_script') {
      filename = `build-${flavor}.sh`;
      content = `#!/usr/bin/env bash\nset -e\necho "Building ${f.name} (${f.package_id})..."\nnpm run build\ncp "android/flavors/${flavor}/capacitor.config.json" "capacitor.config.json"\nnpx cap sync android\necho "Done. Open android/ in Android Studio or run ./gradlew assemble${flavor}Release"`;
    } else {
      return sendError(res, 'NOT_FOUND', 'Android artifact type not found.', 404);
    }

    res.setHeader('Content-Type', 'text/plain; charset=UTF-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.status(200).send(content);
  });

  return router;
}
