import { Router } from 'express';
import { runLocalCloudSyncCycle } from '../lib/syncEngine';
import {
  appendAudit,
  createAuthMiddleware,
  sendError,
  sendOk,
  type AuthedRequest,
  type ServerContext,
} from '../lib/http';

export function createCloudSyncRouter(ctx: ServerContext): Router {
  const router = Router();
  const { requireAuth, requirePermission } = createAuthMiddleware(ctx.store);

  router.get('/cloud/sync/status', requireAuth, requirePermission('settings.manage'), (_req: AuthedRequest, res) => {
    const db = ctx.store.sqlite;
    const stateRow = db.prepare('SELECT * FROM cloud_sync_state WHERE id = 1').get() as Record<string, unknown> | undefined;
    const pendingCount = (db.prepare("SELECT COUNT(*) AS cnt FROM sync_outbox WHERE status IN ('pending', 'failed')").get() as { cnt: number }).cnt;
    const conflicts = db.prepare("SELECT * FROM cloud_conflicts WHERE status = 'open'").all();
    const installation = db.prepare('SELECT * FROM installation_metadata WHERE id = 1').get() as Record<string, unknown> | undefined;

    return sendOk(res, {
      pairing_status: stateRow?.pairing_status ?? 'unpaired',
      cloud_url: stateRow?.cloud_url ?? '',
      cloud_company_uuid: stateRow?.cloud_company_uuid ?? installation?.company_uuid ?? null,
      cloud_branch_uuid: stateRow?.cloud_branch_uuid ?? installation?.branch_uuid ?? null,
      installation_uuid: installation?.installation_uuid ?? 'unknown',
      outbox_pending_count: pendingCount,
      last_sync_at: stateRow?.last_sync_at ?? null,
      last_sync_error: stateRow?.last_sync_error ?? null,
      last_heartbeat_at: stateRow?.last_heartbeat_at ?? null,
      conflicts,
    });
  });

  router.post('/cloud/sync/pair', requireAuth, requirePermission('settings.manage'), async (req: AuthedRequest, res) => {
    const { cloud_url, registration_token } = req.body ?? {};
    if (!cloud_url || !registration_token) {
      return sendError(res, 'VALIDATION_ERROR', 'cloud_url and registration_token are required.', 422);
    }

    const trimmedCloudUrl = String(cloud_url).trim().replace(/\/+$/, '');
    const token = String(registration_token).trim();
    const db = ctx.store.sqlite;
    const installation = db.prepare('SELECT * FROM installation_metadata WHERE id = 1').get() as { installation_uuid: string } | undefined;
    const installationUuid = installation?.installation_uuid ?? crypto.randomUUID();

    try {
      const regRes = await fetch(`${trimmedCloudUrl}/cloud-api/v1/branches/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          registration_token: token,
          installation_uuid: installationUuid,
          app_version: ctx.config.appVersion,
        }),
      });

      const regJson = (await regRes.json()) as {
        success?: boolean;
        error?: { message?: string };
        data?: {
          credential_id: string;
          branch_secret: string;
          company?: { uuid: string; name: string };
          restaurant?: { uuid: string; name: string };
          branch?: { uuid: string; name: string };
        };
      };

      if (!regRes.ok || !regJson.success || !regJson.data) {
        return sendError(
          res,
          'CLOUD_PAIR_FAILED',
          regJson.error?.message ?? `Cloud pairing failed with HTTP ${regRes.status}`,
          400
        );
      }

      const { credential_id, branch_secret, company, restaurant, branch } = regJson.data;
      const nowIso = new Date().toISOString();

      db.prepare(
        `UPDATE cloud_sync_state
         SET cloud_url = ?, cloud_company_uuid = ?, cloud_restaurant_uuid = ?, cloud_branch_uuid = ?,
             branch_credential_id = ?, encrypted_secret = ?, pairing_status = 'paired',
             last_sync_at = ?, last_sync_error = NULL, updated_at = ?
         WHERE id = 1`
      ).run(
        trimmedCloudUrl,
        company?.uuid ?? null,
        restaurant?.uuid ?? null,
        branch?.uuid ?? null,
        credential_id,
        branch_secret,
        nowIso,
        nowIso
      );

      db.prepare(
        `UPDATE installation_metadata
         SET cloud_registered = 1, cloud_registered_at = ?, deployment_mode = 'branch_connected',
             company_uuid = COALESCE(?, company_uuid), restaurant_uuid = COALESCE(?, restaurant_uuid), branch_uuid = COALESCE(?, branch_uuid)
         WHERE id = 1`
      ).run(nowIso, company?.uuid ?? null, restaurant?.uuid ?? null, branch?.uuid ?? null);

      const fullDb = ctx.store.loadDb();
      appendAudit(fullDb, 'cloud.paired', req.authUser!, req.authUser!.default_branch_id, 'CloudSync', 1, { cloud_url: trimmedCloudUrl }, req);
      ctx.store.saveDb(fullDb);

      // Run initial sync cycle immediately
      await runLocalCloudSyncCycle(ctx.store);

      return sendOk(res, {
        paired: true,
        cloud_url: trimmedCloudUrl,
        company,
        restaurant,
        branch,
      });
    } catch (err) {
      return sendError(
        res,
        'CLOUD_CONNECTION_ERROR',
        err instanceof Error ? err.message : 'Failed to reach cloud server endpoint.',
        502
      );
    }
  });

  router.post('/cloud/sync/trigger', requireAuth, requirePermission('settings.manage'), async (_req: AuthedRequest, res) => {
    const result = await runLocalCloudSyncCycle(ctx.store);
    return sendOk(res, result);
  });

  router.post('/cloud/sync/unpair', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const db = ctx.store.sqlite;
    const nowIso = new Date().toISOString();

    db.prepare(
      `UPDATE cloud_sync_state
       SET cloud_url = '', branch_credential_id = NULL, encrypted_secret = NULL,
           pairing_status = 'unpaired', last_sync_error = NULL, updated_at = ?
       WHERE id = 1`
    ).run(nowIso);

    db.prepare(
      `UPDATE installation_metadata
       SET cloud_registered = 0, deployment_mode = 'standalone'
       WHERE id = 1`
    ).run();

    const fullDb = ctx.store.loadDb();
    appendAudit(fullDb, 'cloud.unpaired', req.authUser!, req.authUser!.default_branch_id, 'CloudSync', 1, {}, req);
    ctx.store.saveDb(fullDb);

    return sendOk(res, { paired: false, message: 'Branch disconnected from cloud control plane.' });
  });

  return router;
}
