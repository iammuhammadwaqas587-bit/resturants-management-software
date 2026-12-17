import crypto from 'node:crypto';
import { Router } from 'express';
import { runInCloudTransaction } from '../db/sqlite';
import {
  appendCloudAudit,
  cloudError,
  cloudOk,
  createBranchAuthMiddleware,
  createCloudRateLimiter,
  sanitizeSqlParams,
  sha256Hex,
  type BranchAuthedRequest,
  type CloudServerContext,
} from '../lib/security';
import type { CloudSyncEventEnvelope } from '../types/cloud';

export function createCloudBranchSyncRouter(ctx: CloudServerContext): Router {
  const router = Router();
  const requireBranchAuth = createBranchAuthMiddleware(ctx.db);
  const pairLimiter = createCloudRateLimiter(20, 60000);

  router.post('/branches/register', (req, res) => {
    const ipKey = req.ip || req.socket.remoteAddress || 'unknown';
    if (pairLimiter(`pair:${ipKey}`)) {
      return cloudError(res, 'TOO_MANY_REQUESTS', 'Too many branch pairing attempts.', 429);
    }

    const { registration_token, installation_uuid, app_version } = req.body ?? {};
    if (!registration_token || !installation_uuid) {
      return cloudError(res, 'VALIDATION_ERROR', 'registration_token and installation_uuid are required.', 422);
    }

    const tokenHash = sha256Hex(String(registration_token).trim());
    const nowIso = new Date().toISOString();

    const tokenRow = ctx.db
      .prepare(
        `SELECT t.*, b.uuid AS branch_uuid, b.name AS branch_name, b.code AS branch_code, b.is_active AS branch_active,
                r.uuid AS restaurant_uuid, r.name AS restaurant_name, r.currency_code, r.currency_symbol, r.timezone AS restaurant_timezone,
                c.uuid AS company_uuid, c.name AS company_name, c.code AS company_code
         FROM cloud_branch_registration_tokens t
         JOIN cloud_branches b ON b.id = t.branch_id
         JOIN cloud_restaurants r ON r.id = t.restaurant_id
         JOIN cloud_companies c ON c.id = t.company_id
         WHERE t.token_hash = ?`
      )
      .get(tokenHash) as Record<string, unknown> | undefined;

    if (!tokenRow) {
      return cloudError(res, 'INVALID_REGISTRATION_TOKEN', 'Branch pairing token is invalid.', 401);
    }
    if (tokenRow.revoked_at) {
      return cloudError(res, 'REGISTRATION_TOKEN_REVOKED', 'Branch pairing token has been revoked.', 401);
    }
    if (tokenRow.used_at) {
      return cloudError(res, 'REGISTRATION_TOKEN_USED', 'Branch pairing token has already been redeemed.', 409);
    }
    if (new Date(String(tokenRow.expires_at)).getTime() < Date.now()) {
      return cloudError(res, 'REGISTRATION_TOKEN_EXPIRED', 'Branch pairing token has expired.', 401);
    }
    if (Number(tokenRow.branch_active) !== 1) {
      return cloudError(res, 'BRANCH_INACTIVE', 'Target branch is inactive in cloud.', 403);
    }

    const credentialId = `br_${crypto.randomBytes(8).toString('hex')}`;
    const branchSecret = `sros_br_${crypto.randomBytes(32).toString('hex')}`;

    runInCloudTransaction(ctx.db, () => {
      ctx.db
        .prepare('UPDATE cloud_branch_registration_tokens SET used_at = ? WHERE id = ?')
        .run(nowIso, Number(tokenRow.id));

      // Rotate out any prior active credential for this branch cleanly
      ctx.db
        .prepare(
          `UPDATE cloud_branch_credentials SET status = 'rotated', revoked_at = ? WHERE branch_id = ? AND status = 'active'`
        )
        .run(nowIso, Number(tokenRow.branch_id));

      ctx.db
        .prepare(
          `INSERT INTO cloud_branch_credentials (uuid, company_id, restaurant_id, branch_id, credential_id, secret_hash, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'active', ?)`
        )
        .run(
          crypto.randomUUID(),
          Number(tokenRow.company_id),
          Number(tokenRow.restaurant_id),
          Number(tokenRow.branch_id),
          credentialId,
          sha256Hex(branchSecret),
          nowIso
        );

      ctx.db
        .prepare(
          `UPDATE cloud_branches
           SET registration_status = 'connected',
               installation_uuid = ?,
               app_version = ?,
               last_seen_at = ?,
               updated_at = ?
           WHERE id = ?`
        )
        .run(
          String(installation_uuid).trim(),
          app_version ? String(app_version).trim() : null,
          nowIso,
          nowIso,
          Number(tokenRow.branch_id)
        );

      appendCloudAudit(ctx.db, {
        companyId: Number(tokenRow.company_id),
        branchId: Number(tokenRow.branch_id),
        actorType: 'branch',
        actorId: String(tokenRow.branch_uuid),
        action: 'cloud.branch_registered',
        targetType: 'Branch',
        targetId: String(tokenRow.branch_uuid),
        ipAddress: req.ip ?? null,
        details: { installation_uuid, credential_id: credentialId },
      });
    });

    return cloudOk(
      res,
      {
        credential_id: credentialId,
        branch_secret: branchSecret,
        company: {
          uuid: String(tokenRow.company_uuid),
          name: String(tokenRow.company_name),
          code: String(tokenRow.company_code),
        },
        restaurant: {
          uuid: String(tokenRow.restaurant_uuid),
          name: String(tokenRow.restaurant_name),
          currency_code: String(tokenRow.currency_code),
          currency_symbol: String(tokenRow.currency_symbol),
          timezone: String(tokenRow.restaurant_timezone),
        },
        branch: {
          uuid: String(tokenRow.branch_uuid),
          name: String(tokenRow.branch_name),
          code: String(tokenRow.branch_code),
        },
      },
      201
    );
  });

  router.post('/sync/heartbeat', requireBranchAuth, (req: BranchAuthedRequest, res) => {
    const branchCtx = req.branchCtx!;
    const { pending_outbox_count, failed_outbox_count, app_version } = req.body ?? {};
    const nowIso = new Date().toISOString();

    ctx.db
      .prepare(
        `UPDATE cloud_branches
         SET last_seen_at = ?,
             pending_outbox_count = COALESCE(?, pending_outbox_count),
             failed_outbox_count = COALESCE(?, failed_outbox_count),
             app_version = COALESCE(?, app_version),
             updated_at = ?
         WHERE id = ? AND company_id = ?`
      )
      .run(
        ...sanitizeSqlParams([
          nowIso,
          pending_outbox_count !== undefined ? Number(pending_outbox_count) : null,
          failed_outbox_count !== undefined ? Number(failed_outbox_count) : null,
          app_version ? String(app_version).trim() : null,
          nowIso,
          branchCtx.branchId,
          branchCtx.companyId,
        ])
      );

    return cloudOk(res, {
      ok: true,
      server_time_utc: nowIso,
      branch_uuid: branchCtx.branchUuid,
    });
  });

  router.post('/sync/rotate-credential', requireBranchAuth, (req: BranchAuthedRequest, res) => {
    const branchCtx = req.branchCtx!;
    const nowIso = new Date().toISOString();
    const newCredentialId = `br_${crypto.randomBytes(8).toString('hex')}`;
    const newSecret = `sros_br_${crypto.randomBytes(32).toString('hex')}`;

    runInCloudTransaction(ctx.db, () => {
      ctx.db
        .prepare(
          `UPDATE cloud_branch_credentials SET status = 'rotated', revoked_at = ? WHERE branch_id = ? AND status = 'active'`
        )
        .run(nowIso, branchCtx.branchId);

      ctx.db
        .prepare(
          `INSERT INTO cloud_branch_credentials (uuid, company_id, restaurant_id, branch_id, credential_id, secret_hash, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'active', ?)`
        )
        .run(
          crypto.randomUUID(),
          branchCtx.companyId,
          branchCtx.restaurantId,
          branchCtx.branchId,
          newCredentialId,
          sha256Hex(newSecret),
          nowIso
        );

      appendCloudAudit(ctx.db, {
        companyId: branchCtx.companyId,
        branchId: branchCtx.branchId,
        actorType: 'branch',
        actorId: branchCtx.branchUuid,
        action: 'cloud.branch_credential_rotated',
        targetType: 'Branch',
        targetId: branchCtx.branchUuid,
        ipAddress: req.ip ?? null,
      });
    });

    return cloudOk(res, {
      credential_id: newCredentialId,
      branch_secret: newSecret,
      rotated_at: nowIso,
    });
  });

  router.post('/sync/events', requireBranchAuth, (req: BranchAuthedRequest, res) => {
    const branchCtx = req.branchCtx!;
    const { events } = req.body ?? {};
    if (!Array.isArray(events) || events.length === 0) {
      return cloudError(res, 'VALIDATION_ERROR', 'events array is required.', 422);
    }
    if (events.length > 200) {
      return cloudError(res, 'BATCH_TOO_LARGE', 'Maximum 200 events per sync batch.', 422);
    }

    const nowIso = new Date().toISOString();
    const acknowledgements: Array<{
      event_id: string;
      status: 'accepted' | 'duplicate' | 'rejected' | 'conflict';
      error?: string;
    }> = [];

    runInCloudTransaction(ctx.db, () => {
      for (const rawEv of events as Partial<CloudSyncEventEnvelope>[]) {
        const eventId = String(rawEv.event_id ?? '').trim();
        const entityType = String(rawEv.entity_type ?? '').trim();
        const entityId = String(rawEv.entity_id ?? '').trim();
        const eventType = String(rawEv.event_type ?? '').trim();
        const idempotencyKey = String(rawEv.idempotency_key ?? eventId).trim();
        const schemaVersion = Number(rawEv.schema_version ?? 1);
        const payload = rawEv.payload;

        if (!eventId || !entityType || !entityId || !eventType || !payload || typeof payload !== 'object') {
          acknowledgements.push({
            event_id: eventId || 'unknown',
            status: 'rejected',
            error: 'Missing required event envelope fields.',
          });
          continue;
        }

        // Strict tenant check: never allow a branch to submit events claiming a different company or branch
        if (
          (rawEv.company_id && rawEv.company_id !== branchCtx.companyUuid) ||
          (rawEv.branch_id && rawEv.branch_id !== branchCtx.branchUuid)
        ) {
          acknowledgements.push({
            event_id: eventId,
            status: 'rejected',
            error: 'TENANT_MISMATCH: Event company_id or branch_id does not match authenticated branch credential.',
          });
          continue;
        }

        // Idempotency check by event_id OR (branch_id, idempotency_key)
        const existing = ctx.db
          .prepare('SELECT id FROM cloud_ingested_events WHERE event_id = ? OR (branch_id = ? AND idempotency_key = ?)')
          .get(eventId, branchCtx.branchId, idempotencyKey) as { id: number } | undefined;

        if (existing) {
          acknowledgements.push({ event_id: eventId, status: 'duplicate' });
          continue;
        }

        const sourceCreatedAt = String(rawEv.created_at ?? nowIso);
        let processingStatus: 'processed' | 'failed' = 'processed';
        let errorMessage: string | null = null;
        let isConflict = false;

        try {
          if (entityType === 'order') {
            const o = payload as Record<string, unknown>;
            ctx.db
              .prepare(
                `INSERT INTO cloud_synced_orders (event_id, company_id, restaurant_id, branch_id, order_uuid, order_number, order_type, source, status, payment_status, currency_code, subtotal, discount_total, tax_total, service_charge_total, grand_total, paid_total, items_json, order_created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(branch_id, order_uuid) DO UPDATE SET
                   status = excluded.status,
                   payment_status = excluded.payment_status,
                   subtotal = excluded.subtotal,
                   discount_total = excluded.discount_total,
                   tax_total = excluded.tax_total,
                   service_charge_total = excluded.service_charge_total,
                   grand_total = excluded.grand_total,
                   paid_total = excluded.paid_total,
                   items_json = excluded.items_json,
                   updated_at = excluded.updated_at`
              )
              .run(
                ...sanitizeSqlParams([
                  eventId,
                  branchCtx.companyId,
                  branchCtx.restaurantId,
                  branchCtx.branchId,
                  String(o.uuid ?? entityId),
                  String(o.order_number ?? 'ORD'),
                  String(o.order_type ?? 'dine_in'),
                  String(o.source ?? 'pos'),
                  String(o.status ?? 'confirmed'),
                  String(o.payment_status ?? 'unpaid'),
                  String(o.currency_code ?? 'USD'),
                  Number(o.subtotal ?? 0),
                  Number(o.discount_total ?? 0),
                  Number(o.tax_total ?? 0),
                  Number(o.service_charge_total ?? 0),
                  Number(o.grand_total ?? 0),
                  Number(o.paid_total ?? 0),
                  JSON.stringify(Array.isArray(o.items) ? o.items : []),
                  String(o.created_at ?? sourceCreatedAt),
                  nowIso,
                ])
              );
          } else if (entityType === 'payment') {
            const p = payload as Record<string, unknown>;
            ctx.db
              .prepare(
                `INSERT INTO cloud_synced_payments (event_id, company_id, restaurant_id, branch_id, payment_uuid, order_uuid, payment_method, amount, tip_amount, status, paid_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(branch_id, payment_uuid) DO UPDATE SET status = excluded.status`
              )
              .run(
                ...sanitizeSqlParams([
                  eventId,
                  branchCtx.companyId,
                  branchCtx.restaurantId,
                  branchCtx.branchId,
                  String(p.uuid ?? entityId),
                  String(p.order_uuid ?? ''),
                  String(p.payment_method ?? 'cash'),
                  Number(p.amount ?? 0),
                  Number(p.tip_amount ?? 0),
                  String(p.status ?? 'completed'),
                  String(p.paid_at ?? sourceCreatedAt),
                ])
              );
          } else if (entityType === 'ingredient') {
            const ing = payload as Record<string, unknown>;
            ctx.db
              .prepare(
                `INSERT INTO cloud_synced_inventory (company_id, restaurant_id, branch_id, ingredient_uuid, name, sku, category, base_unit, current_stock, par_level, reorder_point, unit_cost, is_active, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(branch_id, ingredient_uuid) DO UPDATE SET
                   name = excluded.name,
                   current_stock = excluded.current_stock,
                   par_level = excluded.par_level,
                   reorder_point = excluded.reorder_point,
                   unit_cost = excluded.unit_cost,
                   is_active = excluded.is_active,
                   updated_at = excluded.updated_at`
              )
              .run(
                ...sanitizeSqlParams([
                  branchCtx.companyId,
                  branchCtx.restaurantId,
                  branchCtx.branchId,
                  String(ing.uuid ?? entityId),
                  String(ing.name ?? 'Ingredient'),
                  String(ing.sku ?? ''),
                  String(ing.category ?? 'other'),
                  String(ing.base_unit ?? 'pcs'),
                  Number(ing.current_stock ?? 0),
                  Number(ing.par_level ?? 0),
                  Number(ing.reorder_point ?? 0),
                  Number(ing.unit_cost ?? 0),
                  ing.is_active !== false ? 1 : 0,
                  nowIso,
                ])
              );
          } else if (entityType === 'stock_movement') {
            const sm = payload as Record<string, unknown>;
            ctx.db
              .prepare(
                `INSERT INTO cloud_synced_stock_movements (event_id, company_id, restaurant_id, branch_id, movement_uuid, ingredient_uuid, movement_type, quantity_delta, balance_after, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(branch_id, movement_uuid) DO NOTHING`
              )
              .run(
                ...sanitizeSqlParams([
                  eventId,
                  branchCtx.companyId,
                  branchCtx.restaurantId,
                  branchCtx.branchId,
                  String(sm.uuid ?? entityId),
                  String(sm.ingredient_uuid ?? ''),
                  String(sm.movement_type ?? 'adjustment'),
                  Number(sm.quantity_delta ?? 0),
                  Number(sm.balance_after ?? 0),
                  String(sm.created_at ?? sourceCreatedAt),
                ])
              );
            if (sm.ingredient_uuid) {
              ctx.db
                .prepare(
                  `UPDATE cloud_synced_inventory SET current_stock = ?, updated_at = ?
                   WHERE branch_id = ? AND ingredient_uuid = ?`
                )
                .run(Number(sm.balance_after ?? 0), nowIso, branchCtx.branchId, String(sm.ingredient_uuid));
            }
          } else if (entityType === 'branch_bootstrap' && eventType === 'branch.bootstrap_sync') {
            const snap = payload as Record<string, unknown>;
            const orders = Array.isArray(snap.orders) ? (snap.orders as Array<Record<string, unknown>>) : [];
            for (const o of orders) {
              ctx.db
                .prepare(
                  `INSERT INTO cloud_synced_orders (event_id, company_id, restaurant_id, branch_id, order_uuid, order_number, order_type, source, status, payment_status, currency_code, subtotal, discount_total, tax_total, service_charge_total, grand_total, paid_total, items_json, order_created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT(branch_id, order_uuid) DO UPDATE SET status = excluded.status, payment_status = excluded.payment_status, paid_total = excluded.paid_total, updated_at = excluded.updated_at`
                )
                .run(
                  ...sanitizeSqlParams([
                    eventId,
                    branchCtx.companyId,
                    branchCtx.restaurantId,
                    branchCtx.branchId,
                    String(o.uuid ?? ''),
                    String(o.order_number ?? 'ORD'),
                    String(o.order_type ?? 'dine_in'),
                    String(o.source ?? 'pos'),
                    String(o.status ?? 'confirmed'),
                    String(o.payment_status ?? 'unpaid'),
                    String(o.currency_code ?? 'USD'),
                    Number(o.subtotal ?? 0),
                    Number(o.discount_total ?? 0),
                    Number(o.tax_total ?? 0),
                    Number(o.service_charge_total ?? 0),
                    Number(o.grand_total ?? 0),
                    Number(o.paid_total ?? 0),
                    JSON.stringify(Array.isArray(o.items) ? o.items : []),
                    String(o.created_at ?? nowIso),
                    nowIso,
                  ])
                );
            }
            const ingredients = Array.isArray(snap.ingredients)
              ? (snap.ingredients as Array<Record<string, unknown>>)
              : [];
            for (const ing of ingredients) {
              ctx.db
                .prepare(
                  `INSERT INTO cloud_synced_inventory (company_id, restaurant_id, branch_id, ingredient_uuid, name, sku, category, base_unit, current_stock, par_level, reorder_point, unit_cost, is_active, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT(branch_id, ingredient_uuid) DO UPDATE SET current_stock = excluded.current_stock, updated_at = excluded.updated_at`
                )
                .run(
                  ...sanitizeSqlParams([
                    branchCtx.companyId,
                    branchCtx.restaurantId,
                    branchCtx.branchId,
                    String(ing.uuid ?? ''),
                    String(ing.name ?? 'Ingredient'),
                    String(ing.sku ?? ''),
                    String(ing.category ?? 'other'),
                    String(ing.base_unit ?? 'pcs'),
                    Number(ing.current_stock ?? 0),
                    Number(ing.par_level ?? 0),
                    Number(ing.reorder_point ?? 0),
                    Number(ing.unit_cost ?? 0),
                    ing.is_active !== false ? 1 : 0,
                    nowIso,
                  ])
                );
            }
          } else if (entityType === 'product' && payload && typeof payload === 'object') {
            const prod = payload as Record<string, unknown>;
            const localVer = Number(prod.local_version ?? 0);
            const cloudProd = ctx.db
              .prepare('SELECT id, uuid, version, name, base_price FROM cloud_catalog_products WHERE restaurant_id = ? AND (uuid = ? OR sku = ?)')
              .get(branchCtx.restaurantId, entityId, String(prod.sku ?? '')) as
              | { id: number; uuid: string; version: number; name: string; base_price: number }
              | undefined;
            if (cloudProd && localVer > 0 && Number(cloudProd.version) > localVer) {
              isConflict = true;
              ctx.db
                .prepare(
                  `INSERT INTO cloud_sync_conflicts (uuid, company_id, restaurant_id, branch_id, source_event_id, entity_type, entity_uuid, conflict_reason, local_payload_json, cloud_payload_json, status, created_at)
                   VALUES (?, ?, ?, ?, ?, 'product', ?, ?, ?, ?, 'open', ?)`
                )
                .run(
                  crypto.randomUUID(),
                  branchCtx.companyId,
                  branchCtx.restaurantId,
                  branchCtx.branchId,
                  eventId,
                  entityId,
                  `Concurrent update: cloud catalog version ${cloudProd.version} supersedes branch base version ${localVer}`,
                  JSON.stringify(payload),
                  JSON.stringify(cloudProd),
                  nowIso
                );
            }
          }
        } catch (err) {
          processingStatus = 'failed';
          errorMessage = err instanceof Error ? err.message : 'Failed to materialize event.';
        }

        ctx.db
          .prepare(
            `INSERT INTO cloud_ingested_events (event_id, company_id, restaurant_id, branch_id, entity_type, entity_id, event_type, schema_version, idempotency_key, payload_json, source_created_at, received_at, processing_status, error_message)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            ...sanitizeSqlParams([
              eventId,
              branchCtx.companyId,
              branchCtx.restaurantId,
              branchCtx.branchId,
              entityType,
              entityId,
              eventType,
              schemaVersion,
              idempotencyKey,
              JSON.stringify(payload),
              sourceCreatedAt,
              nowIso,
              processingStatus,
              errorMessage,
            ])
          );

        if (processingStatus === 'failed') {
          acknowledgements.push({
            event_id: eventId,
            status: 'rejected',
            error: errorMessage ?? 'Processing error',
          });
        } else if (isConflict) {
          acknowledgements.push({
            event_id: eventId,
            status: 'conflict',
            error: 'Catalog version conflict detected; logged for review.',
          });
        } else {
          acknowledgements.push({ event_id: eventId, status: 'accepted' });
        }
      }

      ctx.db
        .prepare(
          `UPDATE cloud_branches
           SET last_seen_at = ?, last_sync_at = ?, last_sync_status = 'ok', updated_at = ?
           WHERE id = ? AND company_id = ?`
        )
        .run(nowIso, nowIso, nowIso, branchCtx.branchId, branchCtx.companyId);
    });

    if (ctx.emitCloudEvent) {
      ctx.emitCloudEvent(branchCtx.companyUuid, 'cloud.events_ingested', {
        branch_uuid: branchCtx.branchUuid,
        count: acknowledgements.length,
      });
    }

    return cloudOk(res, {
      received_at: nowIso,
      acknowledgements,
    });
  });

  router.get('/sync/commands', requireBranchAuth, (req: BranchAuthedRequest, res) => {
    const branchCtx = req.branchCtx!;
    const afterId = Math.max(0, Number(req.query.after_id ?? 0));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 50)));
    const nowIso = new Date().toISOString();

    const rows = ctx.db
      .prepare(
        `SELECT * FROM cloud_branch_commands
         WHERE branch_id = ? AND company_id = ? AND status IN ('pending', 'delivered') AND id > ?
         ORDER BY id ASC
         LIMIT ?`
      )
      .all(branchCtx.branchId, branchCtx.companyId, afterId, limit) as Array<Record<string, unknown>>;

    if (rows.length > 0) {
      const markDelivered = ctx.db.prepare(
        `UPDATE cloud_branch_commands SET status = 'delivered', delivered_at = COALESCE(delivered_at, ?) WHERE id = ? AND status = 'pending'`
      );
      for (const r of rows) {
        markDelivered.run(nowIso, Number(r.id));
      }
    }

    return cloudOk(res, {
      commands: rows.map((r) => ({
        id: Number(r.id),
        command_id: String(r.command_id),
        company_uuid: branchCtx.companyUuid,
        restaurant_uuid: branchCtx.restaurantUuid,
        branch_uuid: branchCtx.branchUuid,
        target_scope: String(r.target_scope),
        command_type: String(r.command_type),
        entity_type: String(r.entity_type),
        entity_uuid: String(r.entity_uuid),
        version: Number(r.version),
        payload: JSON.parse(String(r.payload_json)),
        created_at: String(r.created_at),
      })),
    });
  });

  router.post('/sync/commands/ack', requireBranchAuth, (req: BranchAuthedRequest, res) => {
    const branchCtx = req.branchCtx!;
    const { results } = req.body ?? {};
    if (!Array.isArray(results)) {
      return cloudError(res, 'VALIDATION_ERROR', 'results array is required.', 422);
    }
    const nowIso = new Date().toISOString();
    let acknowledged = 0;

    runInCloudTransaction(ctx.db, () => {
      const stmt = ctx.db.prepare(
        `UPDATE cloud_branch_commands
         SET status = ?, ack_error = ?, acknowledged_at = ?
         WHERE command_id = ? AND branch_id = ? AND company_id = ?`
      );
      for (const item of results as Array<{ command_id?: string; status?: string; error?: string }>) {
        if (!item.command_id) continue;
        const st = item.status === 'failed' ? 'failed' : 'acknowledged';
        const info = stmt.run(
          st,
          item.error ? String(item.error).slice(0, 500) : null,
          nowIso,
          String(item.command_id),
          branchCtx.branchId,
          branchCtx.companyId
        );
        if (info.changes > 0) acknowledged++;
      }
      ctx.db
        .prepare(`UPDATE cloud_branches SET last_seen_at = ?, last_sync_at = ?, updated_at = ? WHERE id = ?`)
        .run(nowIso, nowIso, nowIso, branchCtx.branchId);
    });

    return cloudOk(res, { acknowledged_count: acknowledged, server_time_utc: nowIso });
  });

  return router;
}
