import crypto from 'node:crypto';
import type { LocalSqliteStore } from '../db/store';

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export interface CloudSyncStateRow {
  cloud_url: string;
  cloud_company_uuid: string | null;
  cloud_restaurant_uuid: string | null;
  cloud_branch_uuid: string | null;
  branch_credential_id: string | null;
  encrypted_secret: string | null;
  pairing_status: string;
  last_sync_at: string | null;
  last_sync_error: string | null;
  last_heartbeat_at: string | null;
  last_command_cursor: number;
}

export async function runLocalCloudSyncCycle(store: LocalSqliteStore): Promise<{
  synced: boolean;
  events_pushed: number;
  commands_pulled: number;
  error?: string;
}> {
  const db = store.sqlite;
  const stateRow = db.prepare('SELECT * FROM cloud_sync_state WHERE id = 1').get() as CloudSyncStateRow | undefined;

  if (!stateRow || stateRow.pairing_status !== 'paired' || !stateRow.cloud_url || !stateRow.branch_credential_id || !stateRow.encrypted_secret) {
    return { synced: false, events_pushed: 0, commands_pulled: 0 };
  }

  const cloudUrl = stateRow.cloud_url.replace(/\/+$/, '');
  const credentialId = stateRow.branch_credential_id;
  const branchSecret = stateRow.encrypted_secret; // stored secret
  const nowIso = new Date().toISOString();

  let eventsPushed = 0;
  let commandsPulled = 0;

  try {
    // 1. Push pending outbox events
    const pendingEvents = db
      .prepare(
        `SELECT * FROM sync_outbox
         WHERE status IN ('pending', 'failed') AND (next_retry_at IS NULL OR next_retry_at <= datetime('now'))
         ORDER BY id ASC
         LIMIT 50`
      )
      .all() as Array<{
        id: number;
        uuid: string;
        company_uuid: string | null;
        restaurant_uuid: string | null;
        branch_uuid: string | null;
        entity_type: string;
        entity_uuid: string;
        event_type: string;
        schema_version: number;
        idempotency_key: string | null;
        payload_json: string;
        retry_count: number;
        created_at: string;
      }>;

    if (pendingEvents.length > 0) {
      const eventEnvelopes = pendingEvents.map((ev) => ({
        event_id: ev.uuid,
        company_id: ev.company_uuid || stateRow.cloud_company_uuid,
        restaurant_id: ev.restaurant_uuid || stateRow.cloud_restaurant_uuid,
        branch_id: ev.branch_uuid || stateRow.cloud_branch_uuid,
        entity_type: ev.entity_type,
        entity_id: ev.entity_uuid,
        event_type: ev.event_type || `${ev.entity_type}.${ev.uuid}`,
        schema_version: ev.schema_version || 1,
        idempotency_key: ev.idempotency_key || ev.uuid,
        payload: JSON.parse(ev.payload_json),
        created_at: ev.created_at,
      }));

      const bodyPayload = { events: eventEnvelopes };
      const bodyJson = JSON.stringify(bodyPayload);
      const timestamp = String(Date.now());
      const nonce = crypto.randomBytes(16).toString('hex');
      const payloadHash = sha256Hex(bodyJson);

      const res = await fetch(`${cloudUrl}/cloud-api/v1/sync/events`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Branch ${credentialId}.${branchSecret}`,
          'X-Branch-Credential-Id': credentialId,
          'X-Branch-Timestamp': timestamp,
          'X-Branch-Nonce': nonce,
          'X-Payload-SHA256': payloadHash,
        },
        body: bodyJson,
      });

      if (res.ok) {
        const json = (await res.json()) as { success?: boolean; data?: { acknowledgements?: Array<{ event_id: string; status: string; error?: string }> } };
        const acks = json.data?.acknowledgements ?? [];
        const updateSynced = db.prepare(`UPDATE sync_outbox SET status = 'synced', synced_at = ? WHERE uuid = ?`);
        const updateFailed = db.prepare(`UPDATE sync_outbox SET status = 'failed', retry_count = retry_count + 1, last_error = ?, next_retry_at = datetime('now', '+60 seconds') WHERE uuid = ?`);

        for (const ev of pendingEvents) {
          const ack = acks.find((a) => a.event_id === ev.uuid);
          if (!ack || ack.status === 'accepted' || ack.status === 'duplicate') {
            updateSynced.run(nowIso, ev.uuid);
            eventsPushed++;
          } else {
            updateFailed.run(ack.error || `Cloud rejected event with status: ${ack.status}`, ev.uuid);
          }
        }
      } else {
        const errText = await res.text();
        const updateFailed = db.prepare(`UPDATE sync_outbox SET status = 'failed', retry_count = retry_count + 1, last_error = ?, next_retry_at = datetime('now', '+30 seconds') WHERE id = ?`);
        for (const ev of pendingEvents) {
          updateFailed.run(`HTTP ${res.status}: ${errText.slice(0, 200)}`, ev.id);
        }
      }
    }

    // 2. Pull remote commands
    const cursor = stateRow.last_command_cursor || 0;
    const cmdRes = await fetch(`${cloudUrl}/cloud-api/v1/sync/commands?after_id=${cursor}&limit=50`, {
      method: 'GET',
      headers: {
        Authorization: `Branch ${credentialId}.${branchSecret}`,
        'X-Branch-Credential-Id': credentialId,
        'X-Branch-Timestamp': String(Date.now()),
        'X-Branch-Nonce': crypto.randomBytes(16).toString('hex'),
      },
    });

    if (cmdRes.ok) {
      const cmdJson = (await cmdRes.json()) as {
        success?: boolean;
        data?: {
          commands?: Array<{
            id: number;
            command_id: string;
            command_type: string;
            entity_type: string;
            entity_uuid: string;
            version: number;
            payload: Record<string, unknown>;
            created_at: string;
          }>;
        };
      };

      const commands = cmdJson.data?.commands ?? [];
      const ackResults: Array<{ command_id: string; status: string; error?: string }> = [];
      let maxCmdId = cursor;

      const insertInbox = db.prepare(
        `INSERT OR IGNORE INTO sync_inbox (command_id, cloud_command_row_id, command_type, entity_type, entity_uuid, version, payload_json, status, received_at, applied_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'applied', ?, ?)`
      );

      for (const cmd of commands) {
        maxCmdId = Math.max(maxCmdId, cmd.id);
        try {
          insertInbox.run(
            cmd.command_id,
            cmd.id,
            cmd.command_type,
            cmd.entity_type,
            cmd.entity_uuid,
            cmd.version || 1,
            JSON.stringify(cmd.payload),
            nowIso,
            nowIso
          );
          commandsPulled++;
          ackResults.push({ command_id: cmd.command_id, status: 'acknowledged' });
        } catch (err) {
          ackResults.push({
            command_id: cmd.command_id,
            status: 'failed',
            error: err instanceof Error ? err.message : 'Command application error',
          });
        }
      }

      if (maxCmdId > cursor) {
        db.prepare('UPDATE cloud_sync_state SET last_command_cursor = ?, updated_at = ? WHERE id = 1').run(maxCmdId, nowIso);
      }

      if (ackResults.length > 0) {
        const ackBody = JSON.stringify({ results: ackResults });
        await fetch(`${cloudUrl}/cloud-api/v1/sync/commands/ack`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Branch ${credentialId}.${branchSecret}`,
            'X-Branch-Credential-Id': credentialId,
            'X-Branch-Timestamp': String(Date.now()),
            'X-Branch-Nonce': crypto.randomBytes(16).toString('hex'),
            'X-Payload-SHA256': sha256Hex(ackBody),
          },
          body: ackBody,
        });
      }
    }

    // 3. Send heartbeat
    const hbBody = JSON.stringify({
      pending_outbox_count: pendingEvents.length,
      failed_outbox_count: 0,
    });
    await fetch(`${cloudUrl}/cloud-api/v1/sync/heartbeat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Branch ${credentialId}.${branchSecret}`,
        'X-Branch-Credential-Id': credentialId,
        'X-Branch-Timestamp': String(Date.now()),
        'X-Branch-Nonce': crypto.randomBytes(16).toString('hex'),
        'X-Payload-SHA256': sha256Hex(hbBody),
      },
      body: hbBody,
    });

    db.prepare('UPDATE cloud_sync_state SET last_sync_at = ?, last_sync_error = NULL, last_heartbeat_at = ?, updated_at = ? WHERE id = 1').run(
      nowIso,
      nowIso,
      nowIso
    );

    return { synced: true, events_pushed: eventsPushed, commands_pulled: commandsPulled };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : 'Network sync error';
    db.prepare('UPDATE cloud_sync_state SET last_sync_error = ?, updated_at = ? WHERE id = 1').run(errorMsg, nowIso);
    return { synced: false, events_pushed: eventsPushed, commands_pulled: commandsPulled, error: errorMsg };
  }
}

let workerInterval: NodeJS.Timeout | null = null;

export function startCloudSyncWorker(store: LocalSqliteStore, intervalMs = 30000) {
  if (workerInterval) return;
  workerInterval = setInterval(async () => {
    try {
      await runLocalCloudSyncCycle(store);
    } catch {
      // Background sync worker should never crash the server
    }
  }, intervalMs);
}

export function stopCloudSyncWorker() {
  if (workerInterval) {
    clearInterval(workerInterval);
    workerInterval = null;
  }
}
