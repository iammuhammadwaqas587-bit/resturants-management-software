import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { RuntimeConfig } from '../config/runtime';
import type { LocalSqliteStore } from '../db/store';
import type { LocalDatabase, StoredUser } from '../types/database';

export interface AuthedRequest extends Request {
  authUser?: StoredUser;
  authTokenHash?: string;
}

export interface WsHub {
  broadcastChannels: (channels: string[], event: string, payload: Record<string, unknown>) => void;
  emitOrderEvents: (db: LocalDatabase, order: LocalDatabase['orders'][number], eventName: string) => void;
  emitTicketEvent: (
    db: LocalDatabase,
    ticket: LocalDatabase['kitchen_tickets'][number],
    order: LocalDatabase['orders'][number] | undefined
  ) => void;
  handleUpgrade: (request: import('node:http').IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => void;
  close: () => Promise<void>;
}

export interface ServerContext {
  config: RuntimeConfig;
  store: LocalSqliteStore;
  startedAtMs: number;
  ws: WsHub;
}

export const round2 = (n: number) => Math.round(n * 100) / 100;
export const round4 = (n: number) => Math.round(n * 10000) / 10000;

export function hashSecret(secret: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySecret(secret: string, storedHash: string | null): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derived = crypto.scryptSync(secret, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function resolveUserPermissions(db: LocalDatabase, user: StoredUser): string[] {
  if (user.is_owner) return db.permissions.map((p) => p.key);
  const keys = new Set<string>();
  for (const rRef of user.roles) {
    const role = db.roles.find((r) => r.id === rRef.id || r.slug === rRef.slug);
    if (role) {
      for (const k of role.permission_keys) keys.add(k);
    }
  }
  return Array.from(keys);
}

export function serializeUser(db: LocalDatabase, user: StoredUser) {
  return {
    id: user.id,
    uuid: user.uuid,
    company_id: user.company_id ?? db.company?.id ?? 1,
    name: user.name,
    email: user.email,
    phone: user.phone,
    is_owner: user.is_owner,
    is_active: user.is_active,
    has_pin: user.pin_hash !== null,
    default_branch_id: user.default_branch_id,
    last_login_at: user.last_login_at,
    roles: user.roles,
    permissions: resolveUserPermissions(db, user),
  };
}

export function serializeRestaurant(db: LocalDatabase) {
  if (!db.restaurant) return null;
  return {
    ...db.restaurant,
    company_id: db.restaurant.company_id ?? db.company?.id ?? 1,
    company: db.company,
    branches: db.branches,
  };
}

export function appendAudit(
  db: LocalDatabase,
  action: string,
  user: StoredUser | null,
  branchId: number | null,
  auditableType: string | null,
  auditableId: string | number | null,
  newValues: Record<string, unknown> | null,
  req: Request
) {
  db.audit_logs.unshift({
    id: (db.audit_logs[0]?.id ?? 0) + 1,
    uuid: crypto.randomUUID(),
    user_id: user?.id ?? null,
    branch_id: branchId,
    action,
    auditable_type: auditableType,
    auditable_id: auditableId !== null ? String(auditableId) : null,
    actor_name: user?.name ?? null,
    actor_email: user?.email ?? null,
    ip_address: req.ip ?? null,
    new_values: newValues,
    created_at: new Date().toISOString(),
  });
  if (db.audit_logs.length > 500) {
    db.audit_logs = db.audit_logs.slice(0, 500);
  }
}

export function enqueueOutboxEvent(
  store: LocalSqliteStore,
  db: LocalDatabase,
  entityType: string,
  entityUuid: string,
  action: string,
  payload: Record<string, unknown>,
  branchId?: number | null
) {
  if (!db.installation?.cloud_registered && db.installation?.deployment_mode !== 'branch_connected') {
    return;
  }
  const branch = branchId ? db.branches.find((b) => b.id === branchId) : db.branches[0];
  store.sqlite
    .prepare(
      `INSERT INTO sync_outbox (uuid, company_uuid, restaurant_uuid, branch_uuid, entity_type, entity_uuid, action, payload_json, status, retry_count, last_error, created_at, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, NULL, ?, NULL)`
    )
    .run(
      crypto.randomUUID(),
      db.company?.uuid ?? db.installation?.company_uuid ?? null,
      db.restaurant?.uuid ?? db.installation?.restaurant_uuid ?? null,
      branch?.uuid ?? db.installation?.branch_uuid ?? null,
      entityType,
      entityUuid,
      action,
      JSON.stringify(payload),
      new Date().toISOString()
    );
}

export function sendOk(res: Response, data: unknown, status = 200) {
  return res.status(status).json({
    success: true,
    data,
    meta: { server_time_utc: new Date().toISOString() },
  });
}

export function sendError(
  res: Response,
  code: string,
  message: string,
  status = 400,
  details?: Record<string, unknown>
) {
  return res.status(status).json({
    success: false,
    error: { code, message, details },
  });
}

export function createAuthRateLimiter(limit = 20, windowMs = 60000) {
  const attempts = new Map<string, { count: number; resetAt: number }>();
  return (req: Request): boolean => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const record = attempts.get(ip);
    if (!record || record.resetAt <= now) {
      attempts.set(ip, { count: 1, resetAt: now + windowMs });
      return false;
    }
    if (record.count >= limit) {
      return true;
    }
    record.count++;
    return false;
  };
}

export function isSessionExpired(expiresAt?: string): boolean {
  if (!expiresAt) return false;
  const ts = new Date(expiresAt).getTime();
  return Number.isFinite(ts) && ts < Date.now();
}

export function createSessionExpiryIso(days = 30): string {
  return new Date(Date.now() + days * 24 * 3600 * 1000).toISOString();
}

export function createAuthMiddleware(store: LocalSqliteStore) {
  const requireAuth = (req: AuthedRequest, res: Response, next: NextFunction) => {
    const header = req.header('authorization');
    if (!header || !header.startsWith('Bearer ')) {
      return sendError(res, 'UNAUTHENTICATED', 'Authentication is required.', 401);
    }
    const token = header.slice('Bearer '.length).trim();
    const tokenHash = sha256(token);
    const db = store.loadDb();
    const session = db.sessions.find((s) => s.token_hash === tokenHash);
    if (!session || isSessionExpired(session.expires_at)) {
      return sendError(res, 'INVALID_TOKEN', 'Session token is invalid or expired.', 401);
    }
    const user = db.users.find((u) => u.id === session.user_id);
    if (!user || !user.is_active) {
      return sendError(res, 'ACCOUNT_DISABLED', 'Staff account is inactive.', 403);
    }
    req.authUser = user;
    req.authTokenHash = tokenHash;
    return next();
  };

  const requirePermission = (permission: string) => {
    return (req: AuthedRequest, res: Response, next: NextFunction) => {
      const user = req.authUser;
      if (!user) {
        return sendError(res, 'UNAUTHENTICATED', 'Authentication is required.', 401);
      }
      const db = store.loadDb();
      const perms = resolveUserPermissions(db, user);
      if (!perms.includes(permission)) {
        return sendError(
          res,
          'FORBIDDEN',
          'You do not have permission to perform this action.',
          403,
          { required_permission: permission }
        );
      }
      return next();
    };
  };

  return { requireAuth, requirePermission };
}
