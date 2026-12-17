import crypto from 'node:crypto';
import { Router } from 'express';
import {
  appendAudit,
  createAuthMiddleware,
  createAuthRateLimiter,
  createSessionExpiryIso,
  enqueueOutboxEvent,
  hashSecret,
  sendError,
  sendOk,
  serializeRestaurant,
  serializeUser,
  sha256,
  verifySecret,
  type AuthedRequest,
  type ServerContext,
} from '../lib/http';
import type { CompanyRecord, StoredUser } from '../types/database';

export function createAuthAndCompanyRouter(ctx: ServerContext): Router {
  const router = Router();
  const { requireAuth, requirePermission } = createAuthMiddleware(ctx.store);
  const isAuthRateLimited = createAuthRateLimiter(20, 60000);

  router.get('/auth/setup-wizard/status', (_req, res) => {
    const db = ctx.store.loadDb();
    return sendOk(res, {
      setup_completed: Boolean(db.installation?.setup_completed && db.restaurant),
      installation_uuid: db.installation?.installation_uuid ?? null,
      company_uuid: db.company?.uuid ?? db.installation?.company_uuid ?? null,
      app_version: db.installation?.app_version ?? ctx.config.appVersion,
    });
  });

  router.post('/auth/setup-wizard/bootstrap', (req, res) => {
    const db = ctx.store.loadDb();
    if (db.installation?.setup_completed && db.restaurant) {
      return sendError(res, 'SETUP_ALREADY_COMPLETED', 'This restaurant installation has already been initialized.', 409);
    }

    const body = req.body ?? {};
    const c = body.company ?? {};
    const r = body.restaurant ?? {};
    const b = body.branch ?? {};
    const o = body.owner ?? {};
    const s = body.settings ?? {};
    const w = body.wifi ?? {};

    if (!r.name || !r.address_line_1 || !r.city || !r.phone || !o.name || !o.email || !o.password || !o.pin) {
      return sendError(res, 'VALIDATION_ERROR', 'Required restaurant, branch, and owner fields are missing.', 422);
    }
    if (String(o.password).length < 8) {
      return sendError(res, 'VALIDATION_ERROR', 'Owner password must be at least 8 characters.', 422);
    }
    if (!/^\d{4,8}$/.test(String(o.pin))) {
      return sendError(res, 'VALIDATION_ERROR', 'Owner PIN must be 4 to 8 digits.', 422);
    }

    const nowIso = new Date().toISOString();
    const installationUuid = crypto.randomUUID();
    const companyUuid = crypto.randomUUID();
    const restaurantUuid = crypto.randomUUID();
    const branchUuid = crypto.randomUUID();
    const countryCode = String(c.country_code || r.country_code || 'US').toUpperCase().slice(0, 2);
    const currencyCode = String(c.currency_code || r.currency_code || 'USD').toUpperCase().slice(0, 3);
    const timezone = String(c.timezone || r.timezone || 'UTC');

    const companyCode =
      String(c.code || b.code || r.name)
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '')
        .slice(0, 12) || 'COMP01';

    const company: CompanyRecord = {
      id: 1,
      uuid: companyUuid,
      name: String(c.name || r.name).trim(),
      legal_name: c.legal_name ? String(c.legal_name).trim() : null,
      code: companyCode,
      country_code: countryCode,
      currency_code: currencyCode,
      timezone,
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
    };
    db.company = company;

    db.installation = {
      installation_uuid: installationUuid,
      company_id: company.id,
      company_uuid: company.uuid,
      restaurant_uuid: restaurantUuid,
      branch_uuid: branchUuid,
      deployment_mode: body.deployment_mode === 'branch_connected' ? 'branch_connected' : 'standalone',
      app_version: ctx.config.appVersion,
      setup_completed: true,
      setup_completed_at: nowIso,
      cloud_registered: false,
      cloud_registered_at: null,
    };

    const restaurantId = 1;
    db.restaurant = {
      id: restaurantId,
      uuid: restaurantUuid,
      company_id: company.id,
      name: String(r.name).trim(),
      legal_name: r.legal_name ? String(r.legal_name).trim() : null,
      logo_data_url:
        typeof r.logo_data_url === 'string' && r.logo_data_url.startsWith('data:image/') ? r.logo_data_url : null,
      address_line_1: String(r.address_line_1).trim(),
      city: String(r.city).trim(),
      country_code: countryCode,
      phone: String(r.phone).trim(),
      email: r.email ? String(r.email).trim().toLowerCase() : null,
      currency_code: currencyCode,
      currency_symbol: String(r.currency_symbol || '$').slice(0, 8),
      timezone,
      default_tax_rate: Number(r.default_tax_rate ?? 0),
      tax_inclusive: Boolean(r.tax_inclusive),
      service_charge_rate: Number(r.service_charge_rate ?? 0),
      settings: {
        receipt_header: String(s.receipt_header || r.name).trim(),
        receipt_footer: String(s.receipt_footer || 'Thank you for dining with us.').trim(),
        printer_connection_type: s.printer_connection_type || 'lan',
        printer_address: s.printer_address ? String(s.printer_address).trim() : null,
        customer_registration_required: false,
        auto_backup_enabled: s.auto_backup_enabled !== false,
        backup_frequency: s.backup_frequency || 'daily',
        cloud_sync_enabled: Boolean(s.cloud_sync_enabled),
        opening_hours: Array.isArray(s.opening_hours) ? s.opening_hours : [],
      },
    };

    const primaryBranch = {
      id: 1,
      uuid: branchUuid,
      company_id: company.id,
      restaurant_id: restaurantId,
      name: String(b.name || 'Main Branch').trim(),
      code: String(b.code || 'MAIN').trim().toUpperCase(),
      address: db.restaurant.address_line_1,
      phone: db.restaurant.phone,
      timezone: db.restaurant.timezone,
      is_primary: true,
      is_active: true,
    };
    db.branches = [primaryBranch];

    const floorsInput =
      Array.isArray(b.floors) && b.floors.length > 0 ? b.floors : [{ name: 'Main Dining', table_count: 8 }];
    let tableSeq = 1;
    let floorSeq = 1;
    db.floors = [];
    db.tables = [];
    for (const fl of floorsInput) {
      const floorId = floorSeq++;
      db.floors.push({
        id: floorId,
        uuid: crypto.randomUUID(),
        branch_id: primaryBranch.id,
        name: String(fl.name || `Floor ${floorId}`),
        sort_order: floorId,
        is_active: true,
      });
      const count = Math.min(Math.max(Number(fl.table_count ?? 0), 0), 100);
      for (let i = 0; i < count; i++) {
        db.tables.push({
          id: tableSeq,
          uuid: crypto.randomUUID(),
          branch_id: primaryBranch.id,
          floor_id: floorId,
          table_number: `T${String(tableSeq).padStart(2, '0')}`,
          name: `Table ${tableSeq}`,
          capacity: 4,
          status: 'available',
          merged_group_uuid: null,
          is_active: true,
          qr_token: crypto.randomBytes(24).toString('hex'),
          qr_rotated_at: null,
        });
        tableSeq++;
      }
    }

    const stationNames: string[] =
      Array.isArray(body.kitchen_stations) && body.kitchen_stations.length > 0
        ? body.kitchen_stations
        : ['Main Kitchen', 'Grill', 'Drinks'];
    db.kitchen_stations = stationNames.map((name, idx) => ({
      id: idx + 1,
      uuid: crypto.randomUUID(),
      branch_id: primaryBranch.id,
      name: String(name).trim(),
      code: String(name).trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_'),
    }));

    if (w.ssid) {
      db.wifi = {
        branch_id: primaryBranch.id,
        ssid: String(w.ssid).trim(),
        password: w.password ? String(w.password) : '',
        security_type: 'WPA2',
        show_on_qr_menu: true,
      };
    }

    const ownerRole = db.roles.find((role) => role.slug === 'owner')!;
    const ownerUser: StoredUser = {
      id: 1,
      uuid: crypto.randomUUID(),
      company_id: company.id,
      restaurant_id: restaurantId,
      default_branch_id: primaryBranch.id,
      name: String(o.name).trim(),
      email: String(o.email).trim().toLowerCase(),
      phone: null,
      password_hash: hashSecret(String(o.password)),
      pin_hash: hashSecret(String(o.pin)),
      is_owner: true,
      is_active: true,
      last_login_at: nowIso,
      roles: [{ id: ownerRole.id, slug: ownerRole.slug, name: ownerRole.name, branch_id: null }],
    };
    db.users = [ownerUser];

    const plainToken = crypto.randomBytes(32).toString('hex');
    db.sessions = [
      {
        token_hash: sha256(plainToken),
        user_id: ownerUser.id,
        device_name: 'setup-wizard',
        created_at: nowIso,
        expires_at: createSessionExpiryIso(30),
      },
    ];

    appendAudit(
      db,
      'installation.bootstrapped',
      ownerUser,
      primaryBranch.id,
      'Restaurant',
      restaurantId,
      {
        installation_uuid: installationUuid,
        company_uuid: company.uuid,
        restaurant_name: db.restaurant.name,
        tables_created: db.tables.length,
      },
      req
    );

    ctx.store.saveDb(db);

    return sendOk(
      res,
      {
        token: plainToken,
        installation: db.installation,
        company: db.company,
        restaurant: serializeRestaurant(db),
        user: serializeUser(db, ownerUser),
      },
      201
    );
  });

  router.post('/auth/login', (req, res) => {
    if (isAuthRateLimited(req)) {
      return sendError(res, 'TOO_MANY_REQUESTS', 'Too many login attempts. Please wait a moment before retrying.', 429);
    }
    const { email, password, device_name } = req.body ?? {};
    if (!email || !password) {
      return sendError(res, 'VALIDATION_ERROR', 'Email and password are required.', 422);
    }

    const db = ctx.store.loadDb();
    const user = db.users.find((u) => u.email === String(email).trim().toLowerCase());
    if (!user || !verifySecret(String(password), user.password_hash)) {
      appendAudit(db, 'auth.login_failed', null, null, 'User', null, { email: String(email) }, req);
      ctx.store.saveDb(db);
      return sendError(res, 'INVALID_CREDENTIALS', 'Invalid email or password.', 401);
    }
    if (!user.is_active) {
      return sendError(res, 'ACCOUNT_DISABLED', 'This staff account is deactivated.', 403);
    }

    const nowIso = new Date().toISOString();
    user.last_login_at = nowIso;
    const plainToken = crypto.randomBytes(32).toString('hex');
    db.sessions.push({
      token_hash: sha256(plainToken),
      user_id: user.id,
      device_name: String(device_name || 'admin-web'),
      created_at: nowIso,
      expires_at: createSessionExpiryIso(30),
    });
    appendAudit(db, 'auth.login', user, user.default_branch_id, 'User', user.id, { device: device_name || 'admin-web' }, req);
    ctx.store.saveDb(db);

    return sendOk(res, {
      token: plainToken,
      user: serializeUser(db, user),
      company: db.company,
      restaurant: serializeRestaurant(db),
      installation: db.installation,
    });
  });

  router.post('/auth/pin-login', (req, res) => {
    if (isAuthRateLimited(req)) {
      return sendError(
        res,
        'TOO_MANY_REQUESTS',
        'Too many PIN verification attempts. Please wait a moment before retrying.',
        429
      );
    }
    const { pin, device_name } = req.body ?? {};
    if (!pin || !/^\d{4,8}$/.test(String(pin))) {
      return sendError(res, 'VALIDATION_ERROR', 'Enter a valid 4 to 8 digit PIN.', 422);
    }
    const db = ctx.store.loadDb();
    const matched = db.users.find((u) => u.is_active && verifySecret(String(pin), u.pin_hash));
    if (!matched) {
      appendAudit(db, 'auth.pin_login_failed', null, null, 'User', null, null, req);
      ctx.store.saveDb(db);
      return sendError(res, 'INVALID_PIN', 'PIN code was not recognized for an active staff member.', 401);
    }

    const nowIso = new Date().toISOString();
    matched.last_login_at = nowIso;
    const plainToken = crypto.randomBytes(32).toString('hex');
    db.sessions.push({
      token_hash: sha256(plainToken),
      user_id: matched.id,
      device_name: String(device_name || 'pos-pin'),
      created_at: nowIso,
      expires_at: createSessionExpiryIso(30),
    });
    appendAudit(db, 'auth.pin_login', matched, matched.default_branch_id, 'User', matched.id, null, req);
    ctx.store.saveDb(db);

    return sendOk(res, {
      token: plainToken,
      user: serializeUser(db, matched),
      company: db.company,
      restaurant: serializeRestaurant(db),
      installation: db.installation,
    });
  });

  router.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    return sendOk(res, {
      user: serializeUser(db, req.authUser!),
      company: db.company,
      restaurant: serializeRestaurant(db),
      installation: db.installation,
    });
  });

  router.post('/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    db.sessions = db.sessions.filter((s) => s.token_hash !== req.authTokenHash);
    appendAudit(db, 'auth.logout', req.authUser!, req.authUser!.default_branch_id, 'User', req.authUser!.id, null, req);
    ctx.store.saveDb(db);
    return sendOk(res, { logged_out: true });
  });

  router.get('/company', requireAuth, (_req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    if (!db.company) {
      return sendError(res, 'NOT_FOUND', 'Company identity record not found.', 404);
    }
    return sendOk(res, {
      ...db.company,
      restaurant_count: db.restaurant ? 1 : 0,
      branch_count: db.branches.length,
      active_branch_count: db.branches.filter((b) => b.is_active).length,
      deployment_mode: db.installation?.deployment_mode ?? 'standalone',
    });
  });

  router.put('/company', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    if (!db.company) {
      return sendError(res, 'NOT_FOUND', 'Company identity record not found.', 404);
    }
    const body = req.body ?? {};
    if (typeof body.name === 'string' && body.name.trim()) db.company.name = body.name.trim().slice(0, 160);
    if (body.legal_name !== undefined) {
      db.company.legal_name = body.legal_name ? String(body.legal_name).trim().slice(0, 160) : null;
    }
    if (typeof body.code === 'string' && body.code.trim()) {
      const cleaned = body.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
      if (cleaned) db.company.code = cleaned;
    }
    if (typeof body.country_code === 'string' && body.country_code.trim()) {
      db.company.country_code = body.country_code.trim().toUpperCase().slice(0, 2);
    }
    if (typeof body.currency_code === 'string' && body.currency_code.trim()) {
      db.company.currency_code = body.currency_code.trim().toUpperCase().slice(0, 3);
    }
    if (typeof body.timezone === 'string' && body.timezone.trim()) {
      db.company.timezone = body.timezone.trim().slice(0, 64);
    }
    if (body.status === 'active' || body.status === 'suspended') {
      db.company.status = body.status;
    }
    db.company.updated_at = new Date().toISOString();

    appendAudit(db, 'company.updated', req.authUser!, req.authUser!.default_branch_id, 'Company', db.company.id, { name: db.company.name, code: db.company.code }, req);
    ctx.store.saveDb(db);
    enqueueOutboxEvent(ctx.store, db, 'company', db.company.uuid, 'update', db.company as unknown as Record<string, unknown>);
    return sendOk(res, db.company);
  });

  router.get('/restaurant', requireAuth, (_req, res) => {
    const db = ctx.store.loadDb();
    return sendOk(res, serializeRestaurant(db));
  });

  router.put('/restaurant', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    if (!db.restaurant) {
      return sendError(res, 'NOT_FOUND', 'Restaurant record not found.', 404);
    }
    const body = req.body ?? {};
    if (typeof body.name === 'string' && body.name.trim()) db.restaurant.name = body.name.trim();
    if (body.legal_name !== undefined) {
      db.restaurant.legal_name = body.legal_name ? String(body.legal_name).trim() : null;
    }
    if (body.logo_data_url !== undefined) {
      db.restaurant.logo_data_url =
        typeof body.logo_data_url === 'string' && body.logo_data_url.startsWith('data:image/')
          ? body.logo_data_url
          : null;
    }
    if (typeof body.address_line_1 === 'string' && body.address_line_1.trim()) {
      db.restaurant.address_line_1 = body.address_line_1.trim();
    }
    if (typeof body.city === 'string' && body.city.trim()) db.restaurant.city = body.city.trim();
    if (typeof body.country_code === 'string' && body.country_code.trim()) {
      db.restaurant.country_code = body.country_code.trim().toUpperCase().slice(0, 2);
    }
    if (typeof body.phone === 'string' && body.phone.trim()) db.restaurant.phone = body.phone.trim();
    if (typeof body.email === 'string') db.restaurant.email = body.email.trim() || null;
    if (typeof body.currency_code === 'string') db.restaurant.currency_code = body.currency_code.toUpperCase().slice(0, 3);
    if (typeof body.currency_symbol === 'string') db.restaurant.currency_symbol = body.currency_symbol.slice(0, 8);
    if (typeof body.timezone === 'string') db.restaurant.timezone = body.timezone;
    if (body.default_tax_rate !== undefined) db.restaurant.default_tax_rate = Number(body.default_tax_rate);
    if (body.tax_inclusive !== undefined) db.restaurant.tax_inclusive = Boolean(body.tax_inclusive);
    if (body.service_charge_rate !== undefined) db.restaurant.service_charge_rate = Number(body.service_charge_rate);

    if (body.settings && typeof body.settings === 'object') {
      const s = body.settings;
      if (typeof s.receipt_header === 'string') db.restaurant.settings.receipt_header = s.receipt_header;
      if (typeof s.receipt_footer === 'string') db.restaurant.settings.receipt_footer = s.receipt_footer;
      if (['lan', 'usb', 'none'].includes(String(s.printer_connection_type))) {
        db.restaurant.settings.printer_connection_type = s.printer_connection_type;
      }
      if (s.printer_address !== undefined) {
        db.restaurant.settings.printer_address = s.printer_address ? String(s.printer_address).trim() : null;
      }
      if (s.customer_registration_required !== undefined) {
        db.restaurant.settings.customer_registration_required = Boolean(s.customer_registration_required);
      }
      if (s.auto_backup_enabled !== undefined) db.restaurant.settings.auto_backup_enabled = Boolean(s.auto_backup_enabled);
      if (['hourly', 'daily', 'weekly'].includes(String(s.backup_frequency))) {
        db.restaurant.settings.backup_frequency = s.backup_frequency;
      }
      if (s.cloud_sync_enabled !== undefined) db.restaurant.settings.cloud_sync_enabled = Boolean(s.cloud_sync_enabled);
      if (Array.isArray(s.opening_hours)) db.restaurant.settings.opening_hours = s.opening_hours;
    }

    appendAudit(
      db,
      'restaurant.updated',
      req.authUser!,
      req.authUser!.default_branch_id,
      'Restaurant',
      db.restaurant.id,
      { name: db.restaurant.name },
      req
    );
    ctx.store.saveDb(db);
    enqueueOutboxEvent(
      ctx.store,
      db,
      'restaurant',
      db.restaurant.uuid,
      'update',
      { name: db.restaurant.name, settings: db.restaurant.settings }
    );
    return sendOk(res, serializeRestaurant(db));
  });

  router.get('/branches', requireAuth, (_req, res) => {
    const db = ctx.store.loadDb();
    return sendOk(res, db.branches);
  });

  router.post('/branches', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const { name, code, address, phone, timezone } = req.body ?? {};
    if (!name || !code) {
      return sendError(res, 'VALIDATION_ERROR', 'Branch name and code are required.', 422);
    }
    const db = ctx.store.loadDb();
    const upperCode = String(code).trim().toUpperCase();
    if (db.branches.some((b) => b.code === upperCode)) {
      return sendError(res, 'DUPLICATE_BRANCH_CODE', 'A branch with this code already exists.', 422);
    }

    const branch = {
      id: (db.branches.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      company_id: db.company?.id ?? db.restaurant?.company_id ?? 1,
      restaurant_id: db.restaurant?.id ?? 1,
      name: String(name).trim(),
      code: upperCode,
      address: address ? String(address).trim() : null,
      phone: phone ? String(phone).trim() : null,
      timezone: timezone ? String(timezone).trim() : db.restaurant?.timezone ?? 'UTC',
      is_primary: false,
      is_active: true,
    };
    db.branches.push(branch);
    appendAudit(db, 'branch.created', req.authUser!, branch.id, 'Branch', branch.id, { name: branch.name, code: branch.code }, req);
    ctx.store.saveDb(db);
    enqueueOutboxEvent(ctx.store, db, 'branch', branch.uuid, 'create', branch, branch.id);
    return sendOk(res, branch, 201);
  });

  router.patch('/branches/:uuid', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const db = ctx.store.loadDb();
    const branch = db.branches.find((b) => b.uuid === String(req.params.uuid));
    if (!branch) {
      return sendError(res, 'NOT_FOUND', 'Branch not found.', 404);
    }
    const body = req.body ?? {};
    if (typeof body.name === 'string' && body.name.trim()) {
      branch.name = body.name.trim();
    }
    if (typeof body.code === 'string' && body.code.trim()) {
      const upperCode = body.code.trim().toUpperCase();
      if (db.branches.some((b) => b.id !== branch.id && b.code === upperCode)) {
        return sendError(res, 'DUPLICATE_BRANCH_CODE', 'A branch with this code already exists.', 422);
      }
      branch.code = upperCode;
    }
    if (body.address !== undefined) {
      branch.address = body.address ? String(body.address).trim() : null;
    }
    if (body.phone !== undefined) {
      branch.phone = body.phone ? String(body.phone).trim() : null;
    }
    if (body.timezone !== undefined) {
      branch.timezone = body.timezone ? String(body.timezone).trim() : branch.timezone;
    }
    if (body.is_active !== undefined) {
      if (branch.is_primary && !Boolean(body.is_active)) {
        return sendError(res, 'CANNOT_DEACTIVATE_PRIMARY_BRANCH', 'The primary branch cannot be deactivated.', 422);
      }
      branch.is_active = Boolean(body.is_active);
    }
    if (body.is_primary === true && !branch.is_primary) {
      for (const b of db.branches) {
        b.is_primary = b.id === branch.id;
      }
      branch.is_active = true;
      if (db.installation) {
        db.installation.branch_uuid = branch.uuid;
      }
    }

    appendAudit(db, 'branch.updated', req.authUser!, branch.id, 'Branch', branch.id, { name: branch.name, code: branch.code, is_active: branch.is_active }, req);
    ctx.store.saveDb(db);
    enqueueOutboxEvent(ctx.store, db, 'branch', branch.uuid, 'update', branch, branch.id);
    return sendOk(res, branch);
  });

  router.get('/staff', requireAuth, requirePermission('staff.manage'), (_req, res) => {
    const db = ctx.store.loadDb();
    return sendOk(
      res,
      db.users.map((u) => serializeUser(db, u))
    );
  });

  router.post('/staff', requireAuth, requirePermission('staff.manage'), (req: AuthedRequest, res) => {
    const { name, email, phone, password, pin, role_slug, default_branch_id } = req.body ?? {};
    if (!name || !email || !password || !role_slug) {
      return sendError(res, 'VALIDATION_ERROR', 'Name, email, password, and role are required.', 422);
    }
    if (String(password).length < 8) {
      return sendError(res, 'VALIDATION_ERROR', 'Password must be at least 8 characters.', 422);
    }
    if (pin && !/^\d{4,8}$/.test(String(pin))) {
      return sendError(res, 'VALIDATION_ERROR', 'PIN must be 4 to 8 digits.', 422);
    }

    const db = ctx.store.loadDb();
    const normalizedEmail = String(email).trim().toLowerCase();
    if (db.users.some((u) => u.email === normalizedEmail)) {
      return sendError(res, 'EMAIL_EXISTS', 'A staff member with this email already exists.', 422);
    }
    const role = db.roles.find((r) => r.slug === role_slug);
    if (!role) {
      return sendError(res, 'INVALID_ROLE', 'Selected role does not exist.', 422);
    }

    const branchId = default_branch_id ? Number(default_branch_id) : (req.authUser!.default_branch_id ?? 1);
    const newUser: StoredUser = {
      id: (db.users.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      company_id: db.company?.id ?? db.restaurant?.company_id ?? 1,
      restaurant_id: db.restaurant?.id ?? 1,
      default_branch_id: branchId,
      name: String(name).trim(),
      email: normalizedEmail,
      phone: phone ? String(phone).trim() : null,
      password_hash: hashSecret(String(password)),
      pin_hash: pin ? hashSecret(String(pin)) : null,
      is_owner: false,
      is_active: true,
      last_login_at: null,
      roles: [{ id: role.id, slug: role.slug, name: role.name, branch_id: branchId }],
    };

    db.users.push(newUser);
    appendAudit(db, 'staff.created', req.authUser!, branchId, 'User', newUser.id, { email: newUser.email, role: role.slug }, req);
    ctx.store.saveDb(db);
    return sendOk(res, serializeUser(db, newUser), 201);
  });

  router.patch('/staff/:id/status', requireAuth, requirePermission('staff.manage'), (req: AuthedRequest, res) => {
    const targetId = Number(req.params.id);
    const { is_active } = req.body ?? {};
    const db = ctx.store.loadDb();
    const user = db.users.find((u) => u.id === targetId);
    if (!user) {
      return sendError(res, 'NOT_FOUND', 'Staff member not found.', 404);
    }
    if (user.is_owner && !is_active) {
      return sendError(res, 'CANNOT_DEACTIVATE_OWNER', 'The primary restaurant owner cannot be deactivated.', 422);
    }
    user.is_active = Boolean(is_active);
    if (!user.is_active) {
      db.sessions = db.sessions.filter((s) => s.user_id !== user.id);
    }
    appendAudit(db, 'staff.status_updated', req.authUser!, user.default_branch_id, 'User', user.id, { is_active: user.is_active }, req);
    ctx.store.saveDb(db);
    return sendOk(res, serializeUser(db, user));
  });

  router.get('/roles', requireAuth, requirePermission('staff.manage'), (_req, res) => {
    const db = ctx.store.loadDb();
    const rolesWithPermissions = db.roles.map((r) => ({
      id: r.id,
      uuid: r.uuid,
      slug: r.slug,
      name: r.name,
      description: r.description,
      is_system: r.is_system,
      permissions: db.permissions.filter((p) => r.permission_keys.includes(p.key)),
    }));
    return sendOk(res, rolesWithPermissions);
  });

  router.get('/audit-logs', requireAuth, requirePermission('settings.manage'), (_req, res) => {
    const db = ctx.store.loadDb();
    return sendOk(res, db.audit_logs.slice(0, 100));
  });

  return router;
}
