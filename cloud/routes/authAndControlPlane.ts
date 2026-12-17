import crypto from 'node:crypto';
import { Router } from 'express';
import { runInCloudTransaction } from '../db/sqlite';
import {
  appendCloudAudit,
  cloudError,
  cloudOk,
  createCloudRateLimiter,
  createCloudUserAuthMiddleware,
  hashPassword,
  resolveBranchMembership,
  resolveCompanyMembership,
  sanitizeSqlParams,
  sha256Hex,
  verifyPassword,
  type CloudAuthedRequest,
  type CloudServerContext,
} from '../lib/security';
import type { CloudMemberRole } from '../types/cloud';

function isBranchOnline(lastSeenAt: string | null): boolean {
  if (!lastSeenAt) return false;
  const ts = new Date(lastSeenAt).getTime();
  return Number.isFinite(ts) && Date.now() - ts < 90_000;
}

export function createCloudControlPlaneRouter(ctx: CloudServerContext): Router {
  const router = Router();
  const { requireCloudAuth } = createCloudUserAuthMiddleware(ctx.db);
  const authRateLimit = createCloudRateLimiter(30, 60000);

  router.get('/health', (_req, res) => {
    const quick = ctx.db.prepare('PRAGMA quick_check').get() as { quick_check?: string } | undefined;
    const companyCount = (ctx.db.prepare('SELECT COUNT(*) AS cnt FROM cloud_companies').get() as { cnt: number }).cnt;
    const branchCount = (ctx.db.prepare('SELECT COUNT(*) AS cnt FROM cloud_branches').get() as { cnt: number }).cnt;
    return cloudOk(res, {
      status: quick?.quick_check === 'ok' ? 'healthy' : 'degraded',
      service: 'Smart Restaurant OS Central Cloud Control Plane',
      database_engine: 'sqlite-wal',
      companies_count: companyCount,
      branches_count: branchCount,
      uptime_seconds: Math.floor((Date.now() - ctx.startedAtMs) / 1000),
    });
  });

  router.post('/auth/register', (req, res) => {
    const ipKey = req.ip || req.socket.remoteAddress || 'unknown';
    if (authRateLimit(`reg:${ipKey}`)) {
      return cloudError(res, 'TOO_MANY_REQUESTS', 'Too many registration attempts.', 429);
    }

    const { name, email, password, company_name, company_code, restaurant_name, branch_name, branch_code } =
      req.body ?? {};
    if (!name || !email || !password) {
      return cloudError(res, 'VALIDATION_ERROR', 'Name, email, and password are required.', 422);
    }
    if (String(password).length < 8) {
      return cloudError(res, 'VALIDATION_ERROR', 'Password must be at least 8 characters.', 422);
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const existing = ctx.db.prepare('SELECT id FROM cloud_users WHERE email = ?').get(cleanEmail);
    if (existing) {
      return cloudError(res, 'EMAIL_EXISTS', 'An account with this email already exists.', 409);
    }

    const nowIso = new Date().toISOString();
    const userUuid = crypto.randomUUID();
    const passwordHash = hashPassword(String(password));
    const plainToken = `sros_cuser_${crypto.randomBytes(32).toString('hex')}`;
    const expiresAt = new Date(Date.now() + 30 * 86400 * 1000).toISOString();

    const created = runInCloudTransaction(ctx.db, () => {
      const userRes = ctx.db
        .prepare(
          `INSERT INTO cloud_users (uuid, name, email, password_hash, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'active', ?, ?)`
        )
        .run(userUuid, String(name).trim(), cleanEmail, passwordHash, nowIso, nowIso);
      const userId = Number(userRes.lastInsertRowid);

      ctx.db
        .prepare('INSERT INTO cloud_sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
        .run(sha256Hex(plainToken), userId, expiresAt, nowIso);

      let createdCompanyUuid: string | null = null;
      if (company_name && String(company_name).trim()) {
        createdCompanyUuid = crypto.randomUUID();
        const code =
          String(company_code || company_name)
            .toUpperCase()
            .replace(/[^A-Z0-9]+/g, '')
            .slice(0, 12) || 'COMP01';
        const compRes = ctx.db
          .prepare(
            `INSERT INTO cloud_companies (uuid, owner_user_id, name, legal_name, code, country_code, currency_code, timezone, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 'US', 'USD', 'UTC', 'active', ?, ?)`
          )
          .run(createdCompanyUuid, userId, String(company_name).trim(), null, code, nowIso, nowIso);
        const companyId = Number(compRes.lastInsertRowid);

        ctx.db
          .prepare(
            `INSERT INTO cloud_company_members (uuid, company_id, user_id, role, branch_ids_json, created_at)
             VALUES (?, ?, ?, 'owner', '[]', ?)`
          )
          .run(crypto.randomUUID(), companyId, userId, nowIso);

        if (restaurant_name && String(restaurant_name).trim()) {
          const restUuid = crypto.randomUUID();
          const restRes = ctx.db
            .prepare(
              `INSERT INTO cloud_restaurants (uuid, company_id, name, currency_code, currency_symbol, timezone, updated_at)
               VALUES (?, ?, ?, 'USD', '$', 'UTC', ?)`
            )
            .run(restUuid, companyId, String(restaurant_name).trim(), nowIso);
          const restaurantId = Number(restRes.lastInsertRowid);

          if (branch_name && String(branch_name).trim()) {
            const bCode =
              String(branch_code || 'BR01')
                .toUpperCase()
                .replace(/[^A-Z0-9_-]+/g, '')
                .slice(0, 12) || 'BR01';
            ctx.db
              .prepare(
                `INSERT INTO cloud_branches (uuid, company_id, restaurant_id, name, code, is_active, registration_status, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, 1, 'unpaired', ?, ?)`
              )
              .run(crypto.randomUUID(), companyId, restaurantId, String(branch_name).trim(), bCode, nowIso, nowIso);
          }
        }
      }

      return {
        user: {
          id: userId,
          uuid: userUuid,
          name: String(name).trim(),
          email: cleanEmail,
          status: 'active',
        },
        company_uuid: createdCompanyUuid,
      };
    });

    return cloudOk(
      res,
      {
        token: plainToken,
        user: created.user,
        default_company_uuid: created.company_uuid,
      },
      201
    );
  });

  router.post('/auth/login', (req, res) => {
    const ipKey = req.ip || req.socket.remoteAddress || 'unknown';
    if (authRateLimit(`login:${ipKey}`)) {
      return cloudError(res, 'TOO_MANY_REQUESTS', 'Too many login attempts.', 429);
    }

    const { email, password } = req.body ?? {};
    if (!email || !password) {
      return cloudError(res, 'VALIDATION_ERROR', 'Email and password are required.', 422);
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const userRow = ctx.db
      .prepare('SELECT id, uuid, name, email, password_hash, status FROM cloud_users WHERE email = ?')
      .get(cleanEmail) as
      | { id: number; uuid: string; name: string; email: string; password_hash: string; status: string }
      | undefined;

    if (!userRow || !verifyPassword(String(password), userRow.password_hash)) {
      return cloudError(res, 'INVALID_CREDENTIALS', 'Invalid cloud account email or password.', 401);
    }
    if (userRow.status !== 'active') {
      return cloudError(res, 'ACCOUNT_DISABLED', 'Cloud user account is disabled.', 403);
    }

    const nowIso = new Date().toISOString();
    const plainToken = `sros_cuser_${crypto.randomBytes(32).toString('hex')}`;
    const expiresAt = new Date(Date.now() + 30 * 86400 * 1000).toISOString();
    ctx.db
      .prepare('INSERT INTO cloud_sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .run(sha256Hex(plainToken), userRow.id, expiresAt, nowIso);

    return cloudOk(res, {
      token: plainToken,
      user: {
        id: Number(userRow.id),
        uuid: String(userRow.uuid),
        name: String(userRow.name),
        email: String(userRow.email),
        status: userRow.status,
      },
    });
  });

  router.get('/auth/me', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    const companies = ctx.db
      .prepare(
        `SELECT c.*, m.role, m.branch_ids_json
         FROM cloud_companies c
         JOIN cloud_company_members m ON m.company_id = c.id
         WHERE m.user_id = ?
         ORDER BY c.id ASC`
      )
      .all(req.cloudUser!.id) as Array<Record<string, unknown>>;

    return cloudOk(res, {
      user: req.cloudUser,
      companies: companies.map((c) => ({
        id: Number(c.id),
        uuid: String(c.uuid),
        name: String(c.name),
        code: String(c.code),
        country_code: String(c.country_code),
        currency_code: String(c.currency_code),
        timezone: String(c.timezone),
        status: String(c.status),
        role: String(c.role),
      })),
    });
  });

  router.post('/auth/logout', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    if (req.cloudTokenHash) {
      ctx.db.prepare('DELETE FROM cloud_sessions WHERE token_hash = ?').run(req.cloudTokenHash);
    }
    return cloudOk(res, { logged_out: true });
  });

  router.get('/companies', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    const rows = ctx.db
      .prepare(
        `SELECT c.*, m.role
         FROM cloud_companies c
         JOIN cloud_company_members m ON m.company_id = c.id
         WHERE m.user_id = ?
         ORDER BY c.id ASC`
      )
      .all(req.cloudUser!.id) as Array<Record<string, unknown>>;

    return cloudOk(res, rows);
  });

  router.post('/companies', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    const { name, legal_name, code, country_code, currency_code, timezone } = req.body ?? {};
    if (!name || !String(name).trim()) {
      return cloudError(res, 'VALIDATION_ERROR', 'Company name is required.', 422);
    }
    const nowIso = new Date().toISOString();
    const companyUuid = crypto.randomUUID();
    const cleanCode =
      String(code || name)
        .toUpperCase()
        .replace(/[^A-Z0-9_-]+/g, '')
        .slice(0, 16) || 'COMP01';

    const created = runInCloudTransaction(ctx.db, () => {
      const compRes = ctx.db
        .prepare(
          `INSERT INTO cloud_companies (uuid, owner_user_id, name, legal_name, code, country_code, currency_code, timezone, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
        )
        .run(
          ...sanitizeSqlParams([
            companyUuid,
            req.cloudUser!.id,
            String(name).trim().slice(0, 160),
            legal_name ? String(legal_name).trim().slice(0, 160) : null,
            cleanCode,
            String(country_code || 'US').toUpperCase().slice(0, 2),
            String(currency_code || 'USD').toUpperCase().slice(0, 3),
            String(timezone || 'UTC').slice(0, 64),
            nowIso,
            nowIso,
          ])
        );
      const companyId = Number(compRes.lastInsertRowid);
      ctx.db
        .prepare(
          `INSERT INTO cloud_company_members (uuid, company_id, user_id, role, branch_ids_json, created_at)
           VALUES (?, ?, ?, 'owner', '[]', ?)`
        )
        .run(crypto.randomUUID(), companyId, req.cloudUser!.id, nowIso);

      appendCloudAudit(ctx.db, {
        companyId,
        branchId: null,
        actorType: 'user',
        actorId: req.cloudUser!.uuid,
        action: 'cloud.company_created',
        targetType: 'Company',
        targetId: companyUuid,
        ipAddress: req.ip ?? null,
      });

      return ctx.db.prepare('SELECT * FROM cloud_companies WHERE id = ?').get(companyId);
    });

    return cloudOk(res, created, 201);
  });

  router.post('/companies/:companyUuid/restaurants', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    const member = resolveCompanyMembership(ctx.db, req.cloudUser!.id, String(req.params.companyUuid));
    if (!member) {
      return cloudError(res, 'FORBIDDEN', 'You do not have access to this company.', 403);
    }
    if (!['owner', 'company_admin'].includes(member.role)) {
      return cloudError(res, 'FORBIDDEN', 'Only company owners or admins can create restaurants.', 403);
    }

    const { name, legal_name, city, country_code, currency_code, currency_symbol, timezone, default_tax_rate } =
      req.body ?? {};
    if (!name || !String(name).trim()) {
      return cloudError(res, 'VALIDATION_ERROR', 'Restaurant name is required.', 422);
    }

    const nowIso = new Date().toISOString();
    const restUuid = crypto.randomUUID();
    const restRes = ctx.db
      .prepare(
        `INSERT INTO cloud_restaurants (uuid, company_id, name, legal_name, city, country_code, currency_code, currency_symbol, timezone, default_tax_rate, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        ...sanitizeSqlParams([
          restUuid,
          member.companyId,
          String(name).trim().slice(0, 160),
          legal_name ? String(legal_name).trim().slice(0, 160) : null,
          city ? String(city).trim().slice(0, 120) : '',
          String(country_code || 'US').toUpperCase().slice(0, 2),
          String(currency_code || 'USD').toUpperCase().slice(0, 3),
          String(currency_symbol || '$').slice(0, 8),
          String(timezone || 'UTC').slice(0, 64),
          Number(default_tax_rate ?? 0),
          nowIso,
        ])
      );

    const row = ctx.db.prepare('SELECT * FROM cloud_restaurants WHERE id = ?').get(Number(restRes.lastInsertRowid));
    return cloudOk(res, row, 201);
  });

  router.post('/companies/:companyUuid/branches', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    const member = resolveCompanyMembership(ctx.db, req.cloudUser!.id, String(req.params.companyUuid));
    if (!member) {
      return cloudError(res, 'FORBIDDEN', 'You do not have access to this company.', 403);
    }
    if (!['owner', 'company_admin'].includes(member.role)) {
      return cloudError(res, 'FORBIDDEN', 'Only company owners or admins can create branches.', 403);
    }

    const { restaurant_uuid, name, code, address, phone, timezone } = req.body ?? {};
    if (!name || !String(name).trim()) {
      return cloudError(res, 'VALIDATION_ERROR', 'Branch name is required.', 422);
    }

    const restRow = restaurant_uuid
      ? (ctx.db
          .prepare('SELECT id, uuid, timezone FROM cloud_restaurants WHERE uuid = ? AND company_id = ?')
          .get(String(restaurant_uuid), member.companyId) as { id: number; uuid: string; timezone: string } | undefined)
      : (ctx.db
          .prepare('SELECT id, uuid, timezone FROM cloud_restaurants WHERE company_id = ? ORDER BY id ASC LIMIT 1')
          .get(member.companyId) as { id: number; uuid: string; timezone: string } | undefined);

    if (!restRow) {
      return cloudError(res, 'NOT_FOUND', 'Create a restaurant under this company before adding branches.', 404);
    }

    const existingCount = (
      ctx.db.prepare('SELECT COUNT(*) AS cnt FROM cloud_branches WHERE company_id = ?').get(member.companyId) as {
        cnt: number;
      }
    ).cnt;

    const cleanCode =
      String(code || `BR${String(existingCount + 1).padStart(2, '0')}`)
        .toUpperCase()
        .replace(/[^A-Z0-9_-]+/g, '')
        .slice(0, 16) || `BR${existingCount + 1}`;

    const nowIso = new Date().toISOString();
    const branchUuid = crypto.randomUUID();
    const resInsert = ctx.db
      .prepare(
        `INSERT INTO cloud_branches (uuid, company_id, restaurant_id, name, code, address, phone, timezone, is_active, registration_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'unpaired', ?, ?)`
      )
      .run(
        ...sanitizeSqlParams([
          branchUuid,
          member.companyId,
          restRow.id,
          String(name).trim().slice(0, 160),
          cleanCode,
          address ? String(address).trim().slice(0, 250) : null,
          phone ? String(phone).trim().slice(0, 40) : null,
          timezone ? String(timezone).trim().slice(0, 64) : restRow.timezone,
          nowIso,
          nowIso,
        ])
      );

    const branchId = Number(resInsert.lastInsertRowid);
    appendCloudAudit(ctx.db, {
      companyId: member.companyId,
      branchId,
      actorType: 'user',
      actorId: req.cloudUser!.uuid,
      action: 'cloud.branch_created',
      targetType: 'Branch',
      targetId: branchUuid,
      ipAddress: req.ip ?? null,
    });

    const row = ctx.db.prepare('SELECT * FROM cloud_branches WHERE id = ?').get(branchId);
    return cloudOk(res, row, 201);
  });

  router.post('/companies/:companyUuid/members', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    const member = resolveCompanyMembership(ctx.db, req.cloudUser!.id, String(req.params.companyUuid));
    if (!member) {
      return cloudError(res, 'FORBIDDEN', 'You do not have access to this company.', 403);
    }
    if (!['owner', 'company_admin'].includes(member.role)) {
      return cloudError(res, 'FORBIDDEN', 'Only owners or company admins can manage team members.', 403);
    }

    const { name, email, password, role, branch_uuids } = req.body ?? {};
    const validRoles: CloudMemberRole[] = ['company_admin', 'branch_manager', 'analyst'];
    if (!email || !validRoles.includes(role)) {
      return cloudError(res, 'VALIDATION_ERROR', 'Email and valid role (company_admin, branch_manager, analyst) are required.', 422);
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const nowIso = new Date().toISOString();
    let targetUser = ctx.db.prepare('SELECT id, uuid, name, email FROM cloud_users WHERE email = ?').get(cleanEmail) as
      | { id: number; uuid: string; name: string; email: string }
      | undefined;

    if (!targetUser) {
      if (!name || !password || String(password).length < 8) {
        return cloudError(res, 'VALIDATION_ERROR', 'New user requires name and password (>= 8 chars).', 422);
      }
      const userUuid = crypto.randomUUID();
      const uRes = ctx.db
        .prepare(
          `INSERT INTO cloud_users (uuid, name, email, password_hash, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'active', ?, ?)`
        )
        .run(userUuid, String(name).trim(), cleanEmail, hashPassword(String(password)), nowIso, nowIso);
      targetUser = {
        id: Number(uRes.lastInsertRowid),
        uuid: userUuid,
        name: String(name).trim(),
        email: cleanEmail,
      };
    }

    const branchUuids = Array.isArray(branch_uuids) ? branch_uuids.map(String) : [];
    const allowedBranchIds: number[] = [];
    for (const bUuid of branchUuids) {
      const b = ctx.db
        .prepare('SELECT id FROM cloud_branches WHERE uuid = ? AND company_id = ?')
        .get(bUuid, member.companyId) as { id: number } | undefined;
      if (b) allowedBranchIds.push(Number(b.id));
    }

    ctx.db
      .prepare(
        `INSERT INTO cloud_company_members (uuid, company_id, user_id, role, branch_ids_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(company_id, user_id) DO UPDATE SET
           role = excluded.role,
           branch_ids_json = excluded.branch_ids_json`
      )
      .run(crypto.randomUUID(), member.companyId, targetUser.id, role, JSON.stringify(allowedBranchIds), nowIso);

    return cloudOk(
      res,
      {
        user: targetUser,
        role,
        branch_ids: allowedBranchIds,
      },
      201
    );
  });

  router.get('/companies/:companyUuid/overview', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    const member = resolveCompanyMembership(ctx.db, req.cloudUser!.id, String(req.params.companyUuid));
    if (!member) {
      return cloudError(res, 'FORBIDDEN', 'You do not have access to this company.', 403);
    }

    const company = ctx.db.prepare('SELECT * FROM cloud_companies WHERE id = ?').get(member.companyId);
    const restaurants = ctx.db
      .prepare('SELECT * FROM cloud_restaurants WHERE company_id = ? ORDER BY id ASC')
      .all(member.companyId);

    let branchRows = ctx.db
      .prepare('SELECT * FROM cloud_branches WHERE company_id = ? ORDER BY id ASC')
      .all(member.companyId) as Array<Record<string, unknown>>;

    if (member.allowedBranchIds !== null) {
      const allowedSet = new Set(member.allowedBranchIds);
      branchRows = branchRows.filter((b) => allowedSet.has(Number(b.id)));
    }

    const branchIds = branchRows.map((b) => Number(b.id));

    const branchSummaries = branchRows.map((b) => {
      const bid = Number(b.id);
      const orderStats = ctx.db
        .prepare(
          `SELECT COUNT(*) AS order_count,
                  COALESCE(SUM(CASE WHEN status != 'cancelled' THEN grand_total ELSE 0 END), 0) AS gross_sales,
                  COALESCE(SUM(CASE WHEN payment_status = 'paid' THEN paid_total ELSE 0 END), 0) AS collected_total
           FROM cloud_synced_orders WHERE company_id = ? AND branch_id = ?`
        )
        .get(member.companyId, bid) as { order_count: number; gross_sales: number; collected_total: number };

      const lowStockCount = (
        ctx.db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM cloud_synced_inventory
             WHERE company_id = ? AND branch_id = ? AND is_active = 1 AND current_stock <= reorder_point`
          )
          .get(member.companyId, bid) as { cnt: number }
      ).cnt;

      const lastSeenAt = b.last_seen_at ? String(b.last_seen_at) : null;
      return {
        id: bid,
        uuid: String(b.uuid),
        company_id: Number(b.company_id),
        restaurant_id: Number(b.restaurant_id),
        name: String(b.name),
        code: String(b.code),
        address: b.address ? String(b.address) : null,
        phone: b.phone ? String(b.phone) : null,
        timezone: b.timezone ? String(b.timezone) : null,
        is_active: Number(b.is_active) === 1,
        registration_status: String(b.registration_status),
        online: isBranchOnline(lastSeenAt),
        last_seen_at: lastSeenAt,
        last_sync_at: b.last_sync_at ? String(b.last_sync_at) : null,
        last_sync_status: b.last_sync_status ? String(b.last_sync_status) : null,
        pending_outbox_count: Number(b.pending_outbox_count ?? 0),
        failed_outbox_count: Number(b.failed_outbox_count ?? 0),
        app_version: b.app_version ? String(b.app_version) : null,
        order_count: Number(orderStats.order_count ?? 0),
        gross_sales: Math.round(Number(orderStats.gross_sales ?? 0) * 100) / 100,
        collected_total: Math.round(Number(orderStats.collected_total ?? 0) * 100) / 100,
        low_stock_count: Number(lowStockCount ?? 0),
      };
    });

    const combinedSales = branchSummaries.reduce(
      (acc, b) => ({
        order_count: acc.order_count + b.order_count,
        gross_sales: Math.round((acc.gross_sales + b.gross_sales) * 100) / 100,
        collected_total: Math.round((acc.collected_total + b.collected_total) * 100) / 100,
        low_stock_alerts: acc.low_stock_alerts + b.low_stock_count,
        online_branches: acc.online_branches + (b.online ? 1 : 0),
        pending_events: acc.pending_events + b.pending_outbox_count,
        failed_events: acc.failed_events + b.failed_outbox_count,
      }),
      {
        order_count: 0,
        gross_sales: 0,
        collected_total: 0,
        low_stock_alerts: 0,
        online_branches: 0,
        pending_events: 0,
        failed_events: 0,
      }
    );

    const openConflictsCount =
      branchIds.length === 0
        ? 0
        : (
            ctx.db
              .prepare(
                `SELECT COUNT(*) AS cnt FROM cloud_sync_conflicts
                 WHERE company_id = ? AND status = 'open'`
              )
              .get(member.companyId) as { cnt: number }
          ).cnt;

    const recentOrders =
      branchIds.length === 0
        ? []
        : (ctx.db
            .prepare(
              `SELECT o.*, b.name AS branch_name, b.code AS branch_code
               FROM cloud_synced_orders o
               JOIN cloud_branches b ON b.id = o.branch_id
               WHERE o.company_id = ?
               ORDER BY o.order_created_at DESC
               LIMIT 30`
            )
            .all(member.companyId) as Array<Record<string, unknown>>).filter((o) =>
            branchIds.includes(Number(o.branch_id))
          );

    return cloudOk(res, {
      role: member.role,
      company,
      restaurants,
      summary: {
        total_branches: branchSummaries.length,
        open_conflicts: openConflictsCount,
        ...combinedSales,
      },
      branches: branchSummaries,
      recent_orders: recentOrders,
    });
  });

  router.post('/branches/:branchUuid/registration-token', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    const access = resolveBranchMembership(ctx.db, req.cloudUser!.id, String(req.params.branchUuid));
    if (!access) {
      return cloudError(res, 'FORBIDDEN', 'You do not have access to this branch.', 403);
    }
    if (!['owner', 'company_admin', 'branch_manager'].includes(access.role)) {
      return cloudError(res, 'FORBIDDEN', 'Insufficient permissions to generate branch pairing credentials.', 403);
    }

    const ttlMinutes = Math.min(120, Math.max(5, Number(req.body?.ttl_minutes ?? 15)));
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + ttlMinutes * 60_000).toISOString();
    const plainToken = `sros_reg_${crypto.randomBytes(24).toString('hex')}`;
    const tokenUuid = crypto.randomUUID();

    ctx.db
      .prepare(
        `INSERT INTO cloud_branch_registration_tokens (uuid, company_id, restaurant_id, branch_id, token_hash, token_prefix, created_by_user_id, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        tokenUuid,
        access.companyId,
        access.restaurantId,
        access.branchId,
        sha256Hex(plainToken),
        plainToken.slice(0, 16),
        req.cloudUser!.id,
        expiresAt,
        nowIso
      );

    appendCloudAudit(ctx.db, {
      companyId: access.companyId,
      branchId: access.branchId,
      actorType: 'user',
      actorId: req.cloudUser!.uuid,
      action: 'cloud.branch_pairing_token_issued',
      targetType: 'Branch',
      targetId: access.branchUuid,
      ipAddress: req.ip ?? null,
      details: { token_uuid: tokenUuid, expires_at: expiresAt },
    });

    return cloudOk(
      res,
      {
        token_uuid: tokenUuid,
        registration_token: plainToken,
        branch_uuid: access.branchUuid,
        company_uuid: access.companyUuid,
        expires_at: expiresAt,
      },
      201
    );
  });

  router.delete('/branches/:branchUuid/registration-token/:tokenUuid', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    const access = resolveBranchMembership(ctx.db, req.cloudUser!.id, String(req.params.branchUuid));
    if (!access) {
      return cloudError(res, 'FORBIDDEN', 'You do not have access to this branch.', 403);
    }
    const nowIso = new Date().toISOString();
    ctx.db
      .prepare('UPDATE cloud_branch_registration_tokens SET revoked_at = ? WHERE uuid = ? AND branch_id = ?')
      .run(nowIso, String(req.params.tokenUuid), access.branchId);
    return cloudOk(res, { revoked: true });
  });

  router.post('/branches/:branchUuid/credentials/revoke', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    const access = resolveBranchMembership(ctx.db, req.cloudUser!.id, String(req.params.branchUuid));
    if (!access || !['owner', 'company_admin'].includes(access.role)) {
      return cloudError(res, 'FORBIDDEN', 'Only owners or company admins can revoke branch credentials.', 403);
    }

    const nowIso = new Date().toISOString();
    runInCloudTransaction(ctx.db, () => {
      ctx.db
        .prepare(
          `UPDATE cloud_branch_credentials SET status = 'revoked', revoked_at = ? WHERE branch_id = ? AND status = 'active'`
        )
        .run(nowIso, access.branchId);
      ctx.db
        .prepare(`UPDATE cloud_branches SET registration_status = 'revoked', updated_at = ? WHERE id = ?`)
        .run(nowIso, access.branchId);
      appendCloudAudit(ctx.db, {
        companyId: access.companyId,
        branchId: access.branchId,
        actorType: 'user',
        actorId: req.cloudUser!.uuid,
        action: 'cloud.branch_credential_revoked',
        targetType: 'Branch',
        targetId: access.branchUuid,
        ipAddress: req.ip ?? null,
      });
    });

    return cloudOk(res, { revoked: true, branch_uuid: access.branchUuid });
  });

  router.get('/branches/:branchUuid/telemetry', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    const access = resolveBranchMembership(ctx.db, req.cloudUser!.id, String(req.params.branchUuid));
    if (!access) {
      return cloudError(res, 'FORBIDDEN', 'You do not have access to this branch.', 403);
    }

    const branch = ctx.db.prepare('SELECT * FROM cloud_branches WHERE id = ?').get(access.branchId) as Record<
      string,
      unknown
    >;
    const events = ctx.db
      .prepare(
        `SELECT id, event_id, entity_type, entity_id, event_type, schema_version, idempotency_key, processing_status, error_message, source_created_at, received_at
         FROM cloud_ingested_events
         WHERE branch_id = ? AND company_id = ?
         ORDER BY id DESC LIMIT 100`
      )
      .all(access.branchId, access.companyId);

    const commands = ctx.db
      .prepare(
        `SELECT id, command_id, command_type, entity_type, entity_uuid, version, status, ack_error, created_at, delivered_at, acknowledged_at
         FROM cloud_branch_commands
         WHERE branch_id = ? AND company_id = ?
         ORDER BY id DESC LIMIT 50`
      )
      .all(access.branchId, access.companyId);

    const pairingTokens = ctx.db
      .prepare(
        `SELECT uuid, token_prefix, expires_at, used_at, revoked_at, created_at
         FROM cloud_branch_registration_tokens
         WHERE branch_id = ? AND company_id = ?
         ORDER BY id DESC LIMIT 10`
      )
      .all(access.branchId, access.companyId);

    return cloudOk(res, {
      branch: {
        ...branch,
        online: isBranchOnline(branch.last_seen_at ? String(branch.last_seen_at) : null),
      },
      ingested_events: events,
      pending_commands: commands,
      pairing_tokens: pairingTokens,
    });
  });

  router.get('/branches/:branchUuid/inventory', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    const access = resolveBranchMembership(ctx.db, req.cloudUser!.id, String(req.params.branchUuid));
    if (!access) {
      return cloudError(res, 'FORBIDDEN', 'You do not have access to this branch.', 403);
    }

    const items = ctx.db
      .prepare(
        `SELECT * FROM cloud_synced_inventory WHERE branch_id = ? AND company_id = ? ORDER BY name ASC`
      )
      .all(access.branchId, access.companyId);

    return cloudOk(res, items);
  });

  router.post('/branches/:branchUuid/events/:eventId/retry', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    const access = resolveBranchMembership(ctx.db, req.cloudUser!.id, String(req.params.branchUuid));
    if (!access) {
      return cloudError(res, 'FORBIDDEN', 'You do not have access to this branch.', 403);
    }

    const ev = ctx.db
      .prepare('SELECT * FROM cloud_ingested_events WHERE event_id = ? AND branch_id = ? AND company_id = ?')
      .get(String(req.params.eventId), access.branchId, access.companyId) as Record<string, unknown> | undefined;

    if (!ev) {
      return cloudError(res, 'NOT_FOUND', 'Ingested event not found for this branch.', 404);
    }

    ctx.db
      .prepare(`UPDATE cloud_ingested_events SET processing_status = 'processed', error_message = NULL WHERE id = ?`)
      .run(Number(ev.id));

    return cloudOk(res, { retried: true, event_id: ev.event_id });
  });

  router.get('/companies/:companyUuid/catalog', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    const member = resolveCompanyMembership(ctx.db, req.cloudUser!.id, String(req.params.companyUuid));
    if (!member) {
      return cloudError(res, 'FORBIDDEN', 'You do not have access to this company.', 403);
    }

    const products = ctx.db
      .prepare('SELECT * FROM cloud_catalog_products WHERE company_id = ? ORDER BY category_name ASC, name ASC')
      .all(member.companyId);
    const commands = ctx.db
      .prepare(
        `SELECT bc.*, b.name AS branch_name, b.code AS branch_code
         FROM cloud_branch_commands bc
         JOIN cloud_branches b ON b.id = bc.branch_id
         WHERE bc.company_id = ?
         ORDER BY bc.id DESC
         LIMIT 50`
      )
      .all(member.companyId);

    return cloudOk(res, { products, recent_commands: commands });
  });

  router.post('/companies/:companyUuid/catalog/products', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    const member = resolveCompanyMembership(ctx.db, req.cloudUser!.id, String(req.params.companyUuid));
    if (!member) {
      return cloudError(res, 'FORBIDDEN', 'You do not have access to this company.', 403);
    }
    if (!['owner', 'company_admin'].includes(member.role)) {
      return cloudError(res, 'FORBIDDEN', 'Only company owners or admins can publish central menu changes.', 403);
    }

    const {
      restaurant_uuid,
      category_name,
      name,
      sku,
      description,
      base_price,
      dine_in_price,
      takeaway_price,
      delivery_price,
      is_available,
      is_sold_out,
      target_branch_uuids,
    } = req.body ?? {};

    if (!name || !sku || base_price === undefined) {
      return cloudError(res, 'VALIDATION_ERROR', 'Product name, SKU, and base_price are required.', 422);
    }

    const restRow = restaurant_uuid
      ? (ctx.db
          .prepare('SELECT id, uuid FROM cloud_restaurants WHERE uuid = ? AND company_id = ?')
          .get(String(restaurant_uuid), member.companyId) as { id: number; uuid: string } | undefined)
      : (ctx.db
          .prepare('SELECT id, uuid FROM cloud_restaurants WHERE company_id = ? ORDER BY id ASC LIMIT 1')
          .get(member.companyId) as { id: number; uuid: string } | undefined);

    if (!restRow) {
      return cloudError(res, 'NOT_FOUND', 'Restaurant not found for company.', 404);
    }

    const cleanSku = String(sku).trim().toUpperCase().slice(0, 40);
    const nowIso = new Date().toISOString();

    const result = runInCloudTransaction(ctx.db, () => {
      const existing = ctx.db
        .prepare('SELECT id, uuid, version FROM cloud_catalog_products WHERE restaurant_id = ? AND sku = ?')
        .get(restRow.id, cleanSku) as { id: number; uuid: string; version: number } | undefined;

      const productUuid = existing?.uuid ?? crypto.randomUUID();
      const nextVersion = existing ? Number(existing.version) + 1 : 1;

      if (existing) {
        ctx.db
          .prepare(
            `UPDATE cloud_catalog_products
             SET category_name = ?, name = ?, description = ?, base_price = ?, dine_in_price = ?, takeaway_price = ?, delivery_price = ?, is_available = ?, is_sold_out = ?, version = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            ...sanitizeSqlParams([
              String(category_name || 'Main Menu').trim(),
              String(name).trim(),
              description ? String(description).trim() : null,
              Number(base_price),
              dine_in_price !== undefined && dine_in_price !== null ? Number(dine_in_price) : null,
              takeaway_price !== undefined && takeaway_price !== null ? Number(takeaway_price) : null,
              delivery_price !== undefined && delivery_price !== null ? Number(delivery_price) : null,
              is_available !== false ? 1 : 0,
              Boolean(is_sold_out) ? 1 : 0,
              nextVersion,
              nowIso,
              existing.id,
            ])
          );
      } else {
        ctx.db
          .prepare(
            `INSERT INTO cloud_catalog_products (uuid, company_id, restaurant_id, category_name, name, sku, description, base_price, dine_in_price, takeaway_price, delivery_price, is_available, is_sold_out, version, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            ...sanitizeSqlParams([
              productUuid,
              member.companyId,
              restRow.id,
              String(category_name || 'Main Menu').trim(),
              String(name).trim(),
              cleanSku,
              description ? String(description).trim() : null,
              Number(base_price),
              dine_in_price !== undefined && dine_in_price !== null ? Number(dine_in_price) : null,
              takeaway_price !== undefined && takeaway_price !== null ? Number(takeaway_price) : null,
              delivery_price !== undefined && delivery_price !== null ? Number(delivery_price) : null,
              is_available !== false ? 1 : 0,
              Boolean(is_sold_out) ? 1 : 0,
              nextVersion,
              nowIso,
            ])
          );
      }

      const allBranches = ctx.db
        .prepare('SELECT id, uuid FROM cloud_branches WHERE company_id = ? AND restaurant_id = ? AND is_active = 1')
        .all(member.companyId, restRow.id) as Array<{ id: number; uuid: string }>;

      const targetSet =
        Array.isArray(target_branch_uuids) && target_branch_uuids.length > 0
          ? new Set(target_branch_uuids.map(String))
          : null;

      const targetBranches = targetSet ? allBranches.filter((b) => targetSet.has(b.uuid)) : allBranches;
      const payload = {
        product_uuid: productUuid,
        category_name: String(category_name || 'Main Menu').trim(),
        name: String(name).trim(),
        sku: cleanSku,
        description: description ? String(description).trim() : null,
        base_price: Number(base_price),
        dine_in_price: dine_in_price !== undefined && dine_in_price !== null ? Number(dine_in_price) : null,
        takeaway_price: takeaway_price !== undefined && takeaway_price !== null ? Number(takeaway_price) : null,
        delivery_price: delivery_price !== undefined && delivery_price !== null ? Number(delivery_price) : null,
        is_available: is_available !== false,
        is_sold_out: Boolean(is_sold_out),
      };

      const queuedCommands: string[] = [];
      for (const br of targetBranches) {
        const commandId = crypto.randomUUID();
        queuedCommands.push(commandId);
        ctx.db
          .prepare(
            `INSERT INTO cloud_branch_commands (command_id, company_id, restaurant_id, branch_id, target_scope, command_type, entity_type, entity_uuid, version, payload_json, status, created_at)
             VALUES (?, ?, ?, ?, ?, 'product.upsert', 'product', ?, ?, ?, 'pending', ?)`
          )
          .run(
            commandId,
            member.companyId,
            restRow.id,
            br.id,
            targetSet ? 'branch' : 'restaurant',
            productUuid,
            nextVersion,
            JSON.stringify(payload),
            nowIso
          );
      }

      const product = ctx.db.prepare('SELECT * FROM cloud_catalog_products WHERE uuid = ?').get(productUuid);
      return { product, queued_commands: queuedCommands, target_branch_count: targetBranches.length };
    });

    return cloudOk(res, result, 201);
  });

  router.patch('/companies/:companyUuid/catalog/products/:productUuid', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    const member = resolveCompanyMembership(ctx.db, req.cloudUser!.id, String(req.params.companyUuid));
    if (!member || !['owner', 'company_admin'].includes(member.role)) {
      return cloudError(res, 'FORBIDDEN', 'Only owners or company admins can update central catalog items.', 403);
    }

    const existing = ctx.db
      .prepare('SELECT * FROM cloud_catalog_products WHERE uuid = ? AND company_id = ?')
      .get(String(req.params.productUuid), member.companyId) as Record<string, unknown> | undefined;

    if (!existing) {
      return cloudError(res, 'NOT_FOUND', 'Catalog product not found.', 404);
    }

    const body = req.body ?? {};
    const nowIso = new Date().toISOString();
    const nextVersion = Number(existing.version ?? 1) + 1;
    const nextName = body.name !== undefined ? String(body.name).trim() : String(existing.name);
    const nextPrice = body.base_price !== undefined ? Number(body.base_price) : Number(existing.base_price);
    const nextAvail = body.is_available !== undefined ? Boolean(body.is_available) : Number(existing.is_available) === 1;
    const nextSoldOut = body.is_sold_out !== undefined ? Boolean(body.is_sold_out) : Number(existing.is_sold_out) === 1;

    const targetBranchUuids = Array.isArray(body.target_branch_uuids) ? body.target_branch_uuids.map(String) : null;

    const out = runInCloudTransaction(ctx.db, () => {
      ctx.db
        .prepare(
          `UPDATE cloud_catalog_products
           SET name = ?, base_price = ?, is_available = ?, is_sold_out = ?, version = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(nextName, nextPrice, nextAvail ? 1 : 0, nextSoldOut ? 1 : 0, nextVersion, nowIso, Number(existing.id));

      const branches = ctx.db
        .prepare('SELECT id, uuid FROM cloud_branches WHERE company_id = ? AND restaurant_id = ? AND is_active = 1')
        .all(member.companyId, Number(existing.restaurant_id)) as Array<{ id: number; uuid: string }>;

      const targetBranches =
        targetBranchUuids && targetBranchUuids.length > 0
          ? branches.filter((b) => targetBranchUuids.includes(b.uuid))
          : branches;

      const payload = {
        product_uuid: String(existing.uuid),
        category_name: String(existing.category_name),
        name: nextName,
        sku: String(existing.sku),
        base_price: nextPrice,
        is_available: nextAvail,
        is_sold_out: nextSoldOut,
      };

      for (const br of targetBranches) {
        ctx.db
          .prepare(
            `INSERT INTO cloud_branch_commands (command_id, company_id, restaurant_id, branch_id, target_scope, command_type, entity_type, entity_uuid, version, payload_json, status, created_at)
             VALUES (?, ?, ?, ?, ?, 'product.availability', 'product', ?, ?, ?, 'pending', ?)`
          )
          .run(
            crypto.randomUUID(),
            member.companyId,
            Number(existing.restaurant_id),
            br.id,
            targetBranchUuids ? 'branch' : 'restaurant',
            String(existing.uuid),
            nextVersion,
            JSON.stringify(payload),
            nowIso
          );
      }

      return ctx.db.prepare('SELECT * FROM cloud_catalog_products WHERE id = ?').get(Number(existing.id));
    });

    return cloudOk(res, out);
  });

  router.put('/branches/:branchUuid/settings', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    const access = resolveBranchMembership(ctx.db, req.cloudUser!.id, String(req.params.branchUuid));
    if (!access) {
      return cloudError(res, 'FORBIDDEN', 'You do not have access to this branch.', 403);
    }

    const body = req.body ?? {};
    const nowIso = new Date().toISOString();
    const curBranch = ctx.db.prepare('SELECT * FROM cloud_branches WHERE id = ?').get(access.branchId) as Record<
      string,
      unknown
    >;
    const nextVersion = Number(curBranch.config_version ?? 1) + 1;
    const nextName = body.name ? String(body.name).trim() : String(curBranch.name);
    const nextPhone = body.phone !== undefined ? (body.phone ? String(body.phone).trim() : null) : (curBranch.phone as string | null);
    const nextAddress =
      body.address !== undefined ? (body.address ? String(body.address).trim() : null) : (curBranch.address as string | null);
    const nextTimezone =
      body.timezone !== undefined ? (body.timezone ? String(body.timezone).trim() : null) : (curBranch.timezone as string | null);

    const commandId = crypto.randomUUID();
    runInCloudTransaction(ctx.db, () => {
      ctx.db
        .prepare(
          `UPDATE cloud_branches SET name = ?, phone = ?, address = ?, timezone = ?, config_version = ?, updated_at = ? WHERE id = ?`
        )
        .run(...sanitizeSqlParams([nextName, nextPhone, nextAddress, nextTimezone, nextVersion, nowIso, access.branchId]));

      ctx.db
        .prepare(
          `INSERT INTO cloud_branch_commands (command_id, company_id, restaurant_id, branch_id, target_scope, command_type, entity_type, entity_uuid, version, payload_json, status, created_at)
           VALUES (?, ?, ?, ?, 'branch', 'branch.settings', 'branch', ?, ?, ?, 'pending', ?)`
        )
        .run(
          commandId,
          access.companyId,
          access.restaurantId,
          access.branchId,
          access.branchUuid,
          nextVersion,
          JSON.stringify({
            name: nextName,
            phone: nextPhone,
            address: nextAddress,
            timezone: nextTimezone,
            receipt_footer: body.receipt_footer ?? undefined,
            default_tax_rate: body.default_tax_rate ?? undefined,
          }),
          nowIso
        );
    });

    return cloudOk(res, { command_id: commandId, config_version: nextVersion });
  });

  router.get('/companies/:companyUuid/conflicts', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    const member = resolveCompanyMembership(ctx.db, req.cloudUser!.id, String(req.params.companyUuid));
    if (!member) {
      return cloudError(res, 'FORBIDDEN', 'You do not have access to this company.', 403);
    }

    const rows = ctx.db
      .prepare('SELECT * FROM cloud_sync_conflicts WHERE company_id = ? ORDER BY id DESC LIMIT 100')
      .all(member.companyId) as Array<Record<string, unknown>>;

    const filtered =
      member.allowedBranchIds === null
        ? rows
        : rows.filter((r) => member.allowedBranchIds!.includes(Number(r.branch_id)));

    return cloudOk(res, filtered);
  });

  router.patch('/companies/:companyUuid/conflicts/:uuid/resolve', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    const member = resolveCompanyMembership(ctx.db, req.cloudUser!.id, String(req.params.companyUuid));
    if (!member || !['owner', 'company_admin', 'branch_manager'].includes(member.role)) {
      return cloudError(res, 'FORBIDDEN', 'Insufficient permissions to resolve conflicts.', 403);
    }

    const { resolution } = req.body ?? {};
    if (!['resolved_local', 'resolved_cloud'].includes(String(resolution))) {
      return cloudError(res, 'VALIDATION_ERROR', 'Resolution must be resolved_local or resolved_cloud.', 422);
    }

    const row = ctx.db
      .prepare('SELECT * FROM cloud_sync_conflicts WHERE uuid = ? AND company_id = ?')
      .get(String(req.params.uuid), member.companyId) as Record<string, unknown> | undefined;
    if (!row) {
      return cloudError(res, 'NOT_FOUND', 'Conflict record not found.', 404);
    }
    if (member.allowedBranchIds !== null && !member.allowedBranchIds.includes(Number(row.branch_id))) {
      return cloudError(res, 'FORBIDDEN', 'Branch manager cannot resolve conflicts for another branch.', 403);
    }

    const nowIso = new Date().toISOString();
    ctx.db
      .prepare('UPDATE cloud_sync_conflicts SET status = ?, resolved_by_user_id = ?, resolved_at = ? WHERE id = ?')
      .run(String(resolution), req.cloudUser!.id, nowIso, Number(row.id));

    return cloudOk(res, ctx.db.prepare('SELECT * FROM cloud_sync_conflicts WHERE id = ?').get(Number(row.id)));
  });

  router.put('/branches/:branchUuid/staff-permissions', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    const access = resolveBranchMembership(ctx.db, req.cloudUser!.id, String(req.params.branchUuid));
    if (!access || !['owner', 'company_admin', 'branch_manager'].includes(access.role)) {
      return cloudError(res, 'FORBIDDEN', 'Insufficient permissions to manage branch staff permissions.', 403);
    }

    const { role_slug, permission_keys } = req.body ?? {};
    if (!role_slug || !Array.isArray(permission_keys)) {
      return cloudError(res, 'VALIDATION_ERROR', 'role_slug and permission_keys array are required.', 422);
    }

    const nowIso = new Date().toISOString();
    const commandId = crypto.randomUUID();
    const cleanSlug = String(role_slug).trim().toLowerCase();
    const cleanKeys = Array.from(new Set(permission_keys.map((k) => String(k).trim()).filter(Boolean)));

    ctx.db
      .prepare(
        `INSERT INTO cloud_branch_commands (command_id, company_id, restaurant_id, branch_id, target_scope, command_type, entity_type, entity_uuid, version, payload_json, status, created_at)
         VALUES (?, ?, ?, ?, 'branch', 'staff.permissions', 'role', ?, ?, ?, 'pending', ?)`
      )
      .run(
        commandId,
        access.companyId,
        access.restaurantId,
        access.branchId,
        cleanSlug,
        Date.now(),
        JSON.stringify({ role_slug: cleanSlug, permission_keys: cleanKeys }),
        nowIso
      );

    appendCloudAudit(ctx.db, {
      companyId: access.companyId,
      branchId: access.branchId,
      actorType: 'user',
      actorId: req.cloudUser!.uuid,
      action: 'cloud.branch_staff_permissions_queued',
      targetType: 'Branch',
      targetId: access.branchUuid,
      ipAddress: req.ip ?? null,
      details: { role_slug: cleanSlug, permissions_count: cleanKeys.length },
    });

    return cloudOk(res, { command_id: commandId, role_slug: cleanSlug, permission_keys: cleanKeys }, 201);
  });

  router.put('/companies/:companyUuid/restaurant/config', requireCloudAuth, (req: CloudAuthedRequest, res) => {
    const member = resolveCompanyMembership(ctx.db, req.cloudUser!.id, String(req.params.companyUuid));
    if (!member || !['owner', 'company_admin'].includes(member.role)) {
      return cloudError(res, 'FORBIDDEN', 'Only owners or company admins can publish restaurant config.', 403);
    }

    const { restaurant_uuid, default_tax_rate, tax_inclusive, service_charge_rate, receipt_header, receipt_footer } =
      req.body ?? {};
    const restRow = restaurant_uuid
      ? (ctx.db
          .prepare('SELECT * FROM cloud_restaurants WHERE uuid = ? AND company_id = ?')
          .get(String(restaurant_uuid), member.companyId) as Record<string, unknown> | undefined)
      : (ctx.db
          .prepare('SELECT * FROM cloud_restaurants WHERE company_id = ? ORDER BY id ASC LIMIT 1')
          .get(member.companyId) as Record<string, unknown> | undefined);

    if (!restRow) {
      return cloudError(res, 'NOT_FOUND', 'Restaurant not found for company.', 404);
    }

    const nowIso = new Date().toISOString();
    const nextTax =
      default_tax_rate !== undefined ? Number(default_tax_rate) : Number(restRow.default_tax_rate ?? 0);
    const nextVersion = Date.now();

    const queuedCommands = runInCloudTransaction(ctx.db, () => {
      ctx.db
        .prepare('UPDATE cloud_restaurants SET default_tax_rate = ?, updated_at = ? WHERE id = ?')
        .run(nextTax, nowIso, Number(restRow.id));

      const branches = ctx.db
        .prepare('SELECT id, uuid FROM cloud_branches WHERE company_id = ? AND restaurant_id = ? AND is_active = 1')
        .all(member.companyId, Number(restRow.id)) as Array<{ id: number; uuid: string }>;

      const cmdIds: string[] = [];
      for (const br of branches) {
        const cmdId = crypto.randomUUID();
        cmdIds.push(cmdId);
        ctx.db
          .prepare(
            `INSERT INTO cloud_branch_commands (command_id, company_id, restaurant_id, branch_id, target_scope, command_type, entity_type, entity_uuid, version, payload_json, status, created_at)
             VALUES (?, ?, ?, ?, 'restaurant', 'restaurant.config', 'restaurant', ?, ?, ?, 'pending', ?)`
          )
          .run(
            cmdId,
            member.companyId,
            Number(restRow.id),
            br.id,
            String(restRow.uuid),
            nextVersion,
            JSON.stringify({
              default_tax_rate: nextTax,
              tax_inclusive: tax_inclusive !== undefined ? Boolean(tax_inclusive) : undefined,
              service_charge_rate: service_charge_rate !== undefined ? Number(service_charge_rate) : undefined,
              receipt_header: receipt_header !== undefined ? String(receipt_header) : undefined,
              receipt_footer: receipt_footer !== undefined ? String(receipt_footer) : undefined,
            }),
            nowIso
          );
      }
      return cmdIds;
    });

    return cloudOk(res, { queued_commands: queuedCommands, default_tax_rate: nextTax });
  });

  return router;
}
