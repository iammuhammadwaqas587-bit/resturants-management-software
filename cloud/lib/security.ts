import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { CloudRuntimeConfig } from '../config/runtime';
import type { CloudMemberRole, CloudUser } from '../types/cloud';

export interface CloudAuthedRequest extends Request {
  cloudUser?: CloudUser;
  cloudTokenHash?: string;
}

export interface BranchIdentityContext {
  credentialRowId: number;
  credentialId: string;
  companyId: number;
  companyUuid: string;
  restaurantId: number;
  restaurantUuid: string;
  branchId: number;
  branchUuid: string;
}

export interface BranchAuthedRequest extends Request {
  branchCtx?: BranchIdentityContext;
}

export interface CloudServerContext {
  config: CloudRuntimeConfig;
  db: DatabaseSync;
  startedAtMs: number;
  emitCloudEvent?: (companyUuid: string, event: string, payload: Record<string, unknown>) => void;
}

export function cloudOk(res: Response, data: unknown, status = 200) {
  return res.status(status).json({
    success: true,
    data,
    meta: { server_time_utc: new Date().toISOString() },
  });
}

export function cloudError(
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

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function hashPassword(secret: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(secret: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derived = crypto.scryptSync(secret, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function timingSafeHexEquals(aHex: string, bHex: string): boolean {
  if (aHex.length !== bHex.length) return false;
  const aBuf = Buffer.from(aHex, 'hex');
  const bBuf = Buffer.from(bHex, 'hex');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export function sanitizeSqlParams(params: unknown[]): Array<null | number | bigint | string | Uint8Array> {
  return params.map((v) => {
    if (v === undefined) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    return v as null | number | bigint | string | Uint8Array;
  });
}

export function createCloudRateLimiter(limit = 60, windowMs = 60000) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  return (key: string): boolean => {
    const now = Date.now();
    const cur = buckets.get(key);
    if (!cur || cur.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return false;
    }
    if (cur.count >= limit) return true;
    cur.count += 1;
    return false;
  };
}

export function appendCloudAudit(
  db: DatabaseSync,
  params: {
    companyId: number | null;
    branchId: number | null;
    actorType: 'user' | 'branch';
    actorId: string;
    action: string;
    targetType?: string | null;
    targetId?: string | null;
    ipAddress?: string | null;
    details?: Record<string, unknown> | null;
  }
) {
  db.prepare(
    `INSERT INTO cloud_audit_logs (uuid, company_id, branch_id, actor_type, actor_id, action, target_type, target_id, ip_address, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    ...sanitizeSqlParams([
      crypto.randomUUID(),
      params.companyId,
      params.branchId,
      params.actorType,
      params.actorId,
      params.action,
      params.targetType ?? null,
      params.targetId ?? null,
      params.ipAddress ?? null,
      params.details ? JSON.stringify(params.details) : null,
      new Date().toISOString(),
    ])
  );
}

export function createCloudUserAuthMiddleware(db: DatabaseSync) {
  const requireCloudAuth = (req: CloudAuthedRequest, res: Response, next: NextFunction) => {
    const header = req.header('authorization');
    if (!header || !header.startsWith('Bearer ')) {
      return cloudError(res, 'UNAUTHENTICATED', 'Cloud authentication token is required.', 401);
    }
    const token = header.slice('Bearer '.length).trim();
    const tokenHash = sha256Hex(token);
    const row = db
      .prepare(
        `SELECT s.token_hash, s.expires_at, u.id, u.uuid, u.name, u.email, u.status, u.created_at, u.updated_at
         FROM cloud_sessions s
         JOIN cloud_users u ON u.id = s.user_id
         WHERE s.token_hash = ?`
      )
      .get(tokenHash) as (CloudUser & { token_hash: string; expires_at: string }) | undefined;

    if (!row || new Date(row.expires_at).getTime() < Date.now()) {
      return cloudError(res, 'INVALID_TOKEN', 'Cloud session is invalid or expired.', 401);
    }
    if (row.status !== 'active') {
      return cloudError(res, 'ACCOUNT_DISABLED', 'Cloud user account is disabled.', 403);
    }

    req.cloudUser = {
      id: Number(row.id),
      uuid: String(row.uuid),
      name: String(row.name),
      email: String(row.email),
      status: row.status,
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
    req.cloudTokenHash = tokenHash;
    return next();
  };

  return { requireCloudAuth };
}

export interface CompanyMembershipContext {
  companyId: number;
  companyUuid: string;
  role: CloudMemberRole;
  allowedBranchIds: number[] | null; // null means all branches in company
}

export function resolveCompanyMembership(
  db: DatabaseSync,
  userId: number,
  companyUuid: string
): CompanyMembershipContext | null {
  const row = db
    .prepare(
      `SELECT c.id AS company_id, c.uuid AS company_uuid, m.role, m.branch_ids_json
       FROM cloud_companies c
       JOIN cloud_company_members m ON m.company_id = c.id
       WHERE c.uuid = ? AND m.user_id = ?`
    )
    .get(companyUuid, userId) as
    | { company_id: number; company_uuid: string; role: CloudMemberRole; branch_ids_json: string }
    | undefined;

  if (!row) return null;
  let parsedBranchIds: number[] = [];
  try {
    parsedBranchIds = JSON.parse(row.branch_ids_json || '[]') as number[];
  } catch {
    parsedBranchIds = [];
  }

  const fullCompanyRoles: CloudMemberRole[] = ['owner', 'company_admin', 'analyst'];
  return {
    companyId: Number(row.company_id),
    companyUuid: String(row.company_uuid),
    role: row.role,
    allowedBranchIds: fullCompanyRoles.includes(row.role) ? null : parsedBranchIds,
  };
}

export function resolveBranchMembership(
  db: DatabaseSync,
  userId: number,
  branchUuid: string
): (CompanyMembershipContext & { branchId: number; branchUuid: string; restaurantId: number }) | null {
  const row = db
    .prepare(
      `SELECT b.id AS branch_id, b.uuid AS branch_uuid, b.restaurant_id, c.id AS company_id, c.uuid AS company_uuid, m.role, m.branch_ids_json
       FROM cloud_branches b
       JOIN cloud_companies c ON c.id = b.company_id
       JOIN cloud_company_members m ON m.company_id = c.id
       WHERE b.uuid = ? AND m.user_id = ?`
    )
    .get(branchUuid, userId) as
    | {
        branch_id: number;
        branch_uuid: string;
        restaurant_id: number;
        company_id: number;
        company_uuid: string;
        role: CloudMemberRole;
        branch_ids_json: string;
      }
    | undefined;

  if (!row) return null;
  let parsedBranchIds: number[] = [];
  try {
    parsedBranchIds = JSON.parse(row.branch_ids_json || '[]') as number[];
  } catch {
    parsedBranchIds = [];
  }
  const fullCompanyRoles: CloudMemberRole[] = ['owner', 'company_admin', 'analyst'];
  const allowed = fullCompanyRoles.includes(row.role) ? null : parsedBranchIds;
  if (allowed !== null && !allowed.includes(Number(row.branch_id))) {
    return null;
  }

  return {
    companyId: Number(row.company_id),
    companyUuid: String(row.company_uuid),
    restaurantId: Number(row.restaurant_id),
    branchId: Number(row.branch_id),
    branchUuid: String(row.branch_uuid),
    role: row.role,
    allowedBranchIds: allowed,
  };
}

export function createBranchAuthMiddleware(db: DatabaseSync) {
  const rateLimit = createCloudRateLimiter(300, 60000);

  return (req: BranchAuthedRequest, res: Response, next: NextFunction) => {
    const authHeader = req.header('authorization') ?? '';
    const credHeader = req.header('x-branch-credential-id') ?? '';
    const tsHeader = req.header('x-branch-timestamp') ?? '';
    const nonceHeader = req.header('x-branch-nonce') ?? '';
    const payloadHashHeader = req.header('x-payload-sha256') ?? '';

    if (!authHeader.startsWith('Branch ')) {
      return cloudError(res, 'BRANCH_UNAUTHENTICATED', 'Branch credential authorization is required.', 401);
    }

    const tokenPart = authHeader.slice('Branch '.length).trim();
    const dotIdx = tokenPart.indexOf('.');
    if (dotIdx <= 0) {
      return cloudError(res, 'INVALID_BRANCH_CREDENTIAL', 'Malformed branch credential.', 401);
    }
    const credentialId = tokenPart.slice(0, dotIdx);
    const branchSecret = tokenPart.slice(dotIdx + 1);

    if (credHeader && credHeader !== credentialId) {
      return cloudError(res, 'INVALID_BRANCH_CREDENTIAL', 'Credential ID header mismatch.', 401);
    }
    if (rateLimit(`branch:${credentialId}`)) {
      return cloudError(res, 'RATE_LIMITED', 'Too many sync requests from this branch.', 429);
    }

    // Timestamp & replay nonce enforcement
    const tsMs = Number(tsHeader);
    if (!tsHeader || !Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > 5 * 60 * 1000) {
      return cloudError(res, 'STALE_TIMESTAMP', 'Sync request timestamp is missing or outside the allowed 5-minute window.', 401);
    }
    if (!nonceHeader || !/^[a-zA-Z0-9_-]{12,80}$/.test(nonceHeader)) {
      return cloudError(res, 'INVALID_NONCE', 'Unique request nonce is required.', 401);
    }

    // Verify payload hash if provided for integrity check
    if (payloadHashHeader) {
      const rawJson = req.body && Object.keys(req.body).length > 0 ? JSON.stringify(req.body) : '';
      const expectedHash = sha256Hex(rawJson);
      if (!timingSafeHexEquals(payloadHashHeader.toLowerCase(), expectedHash)) {
        return cloudError(res, 'PAYLOAD_DIGEST_MISMATCH', 'Payload integrity digest mismatch.', 401);
      }
    }

    const credRow = db
      .prepare(
        `SELECT cr.id AS cred_row_id, cr.credential_id, cr.secret_hash, cr.status, cr.expires_at,
                b.id AS branch_id, b.uuid AS branch_uuid, b.is_active AS branch_active, b.registration_status,
                r.id AS restaurant_id, r.uuid AS restaurant_uuid,
                c.id AS company_id, c.uuid AS company_uuid
         FROM cloud_branch_credentials cr
         JOIN cloud_branches b ON b.id = cr.branch_id
         JOIN cloud_restaurants r ON r.id = cr.restaurant_id
         JOIN cloud_companies c ON c.id = cr.company_id
         WHERE cr.credential_id = ?`
      )
      .get(credentialId) as
      | {
          cred_row_id: number;
          credential_id: string;
          secret_hash: string;
          status: string;
          expires_at: string | null;
          branch_id: number;
          branch_uuid: string;
          branch_active: number;
          registration_status: string;
          restaurant_id: number;
          restaurant_uuid: string;
          company_id: number;
          company_uuid: string;
        }
      | undefined;

    if (!credRow) {
      return cloudError(res, 'INVALID_BRANCH_CREDENTIAL', 'Unknown branch credential.', 401);
    }
    if (credRow.status !== 'active' || credRow.registration_status === 'revoked') {
      return cloudError(res, 'BRANCH_REVOKED', 'Branch credential has been revoked or rotated.', 401);
    }
    if (credRow.expires_at && new Date(credRow.expires_at).getTime() < Date.now()) {
      return cloudError(res, 'BRANCH_CREDENTIAL_EXPIRED', 'Branch credential has expired.', 401);
    }
    if (Number(credRow.branch_active) !== 1) {
      return cloudError(res, 'BRANCH_INACTIVE', 'Branch is currently deactivated in cloud.', 403);
    }

    const presentedHash = sha256Hex(branchSecret);
    if (!timingSafeHexEquals(presentedHash, credRow.secret_hash)) {
      return cloudError(res, 'INVALID_BRANCH_CREDENTIAL', 'Branch secret verification failed.', 401);
    }

    // Purge expired nonces opportunistically and enforce single-use nonce for replay prevention
    const nowIso = new Date().toISOString();
    db.prepare('DELETE FROM cloud_branch_nonces WHERE expires_at < ?').run(nowIso);
    const nonceKey = `${credRow.branch_id}:${nonceHeader}`;
    try {
      db.prepare('INSERT INTO cloud_branch_nonces (nonce_key, branch_id, expires_at) VALUES (?, ?, ?)').run(
        nonceKey,
        credRow.branch_id,
        new Date(Date.now() + 10 * 60 * 1000).toISOString()
      );
    } catch {
      return cloudError(res, 'REPLAY_DETECTED', 'Duplicate nonce rejected to prevent replay attack.', 409);
    }

    db.prepare('UPDATE cloud_branch_credentials SET last_used_at = ? WHERE id = ?').run(nowIso, credRow.cred_row_id);

    req.branchCtx = {
      credentialRowId: Number(credRow.cred_row_id),
      credentialId: String(credRow.credential_id),
      companyId: Number(credRow.company_id),
      companyUuid: String(credRow.company_uuid),
      restaurantId: Number(credRow.restaurant_id),
      restaurantUuid: String(credRow.restaurant_uuid),
      branchId: Number(credRow.branch_id),
      branchUuid: String(credRow.branch_uuid),
    };

    return next();
  };
}
