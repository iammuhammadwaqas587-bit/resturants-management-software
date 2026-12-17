import type { LocalSqliteStore } from '../db/store';
import type { LocalDatabase, StoredUser } from '../types/database';
import { WebSocket, WebSocketServer } from 'ws';
import { isSessionExpired, resolveUserPermissions, sha256, type WsHub } from './http';

interface WsClientState {
  authenticated: boolean;
  userId: number | null;
  guestSessionUuid: string | null;
  channels: Set<string>;
  isAlive: boolean;
}

export function setupWebSocketHub(store: LocalSqliteStore): WsHub {
  const wsClients = new Map<WebSocket, WsClientState>();
  const wss = new WebSocketServer({ noServer: true });

  const authorizeChannel = (
    db: LocalDatabase,
    channel: string,
    user: StoredUser | null,
    guestSessionUuid: string | null
  ): boolean => {
    if (guestSessionUuid && channel === `table-session.${guestSessionUuid}`) {
      return true;
    }
    if (!user || !user.is_active) return false;
    const perms = resolveUserPermissions(db, user);
    if (/^branch\.\d+\.kitchen$/.test(channel) || /^branch\.\d+\.station\.\d+$/.test(channel)) {
      return perms.includes('kitchen.view');
    }
    if (/^branch\.\d+\.(orders|waiters)$/.test(channel)) {
      return perms.includes('orders.view');
    }
    if (/^branch\.\d+\.tables$/.test(channel)) {
      return perms.includes('tables.manage') || perms.includes('orders.view');
    }
    if (channel === 'cloud.sync') {
      return perms.includes('settings.manage') || perms.includes('orders.view');
    }
    return false;
  };

  const broadcastChannels = (channels: string[], event: string, payload: Record<string, unknown>) => {
    const channelSet = new Set(channels);
    const nowIso = new Date().toISOString();
    for (const [ws, state] of wsClients.entries()) {
      if (!state.authenticated || ws.readyState !== WebSocket.OPEN) continue;
      let matchedChannel: string | null = null;
      for (const ch of channelSet) {
        if (state.channels.has(ch)) {
          matchedChannel = ch;
          break;
        }
      }
      if (matchedChannel) {
        ws.send(
          JSON.stringify({
            type: 'event',
            event,
            channel: matchedChannel,
            payload,
            server_time_utc: nowIso,
          })
        );
      }
    }
  };

  const emitOrderEvents = (db: LocalDatabase, order: LocalDatabase['orders'][number], eventName: string) => {
    const session = order.table_session_id ? db.table_sessions.find((s) => s.id === order.table_session_id) : null;
    const channels = [
      `branch.${order.branch_id}.orders`,
      `branch.${order.branch_id}.waiters`,
      `branch.${order.branch_id}.kitchen`,
    ];
    if (session) {
      channels.push(`table-session.${session.uuid}`);
    }
    broadcastChannels(channels, eventName, {
      order_uuid: order.uuid,
      order_number: order.order_number,
      status: order.status,
      payment_status: order.payment_status,
      branch_id: order.branch_id,
    });
  };

  const emitTicketEvent = (
    _db: LocalDatabase,
    ticket: LocalDatabase['kitchen_tickets'][number],
    order: LocalDatabase['orders'][number] | undefined
  ) => {
    const channels = [`branch.${ticket.branch_id}.kitchen`, `branch.${ticket.branch_id}.waiters`];
    if (ticket.kitchen_station_id) {
      channels.push(`branch.${ticket.branch_id}.station.${ticket.kitchen_station_id}`);
    }
    broadcastChannels(channels, 'kitchen_ticket.updated', {
      ticket_uuid: ticket.uuid,
      ticket_number: ticket.ticket_number,
      order_uuid: order?.uuid ?? null,
      kitchen_station_id: ticket.kitchen_station_id,
      status: ticket.status,
      priority: ticket.priority,
      branch_id: ticket.branch_id,
    });
  };

  wss.on('connection', (ws) => {
    const clientState: WsClientState = {
      authenticated: false,
      userId: null,
      guestSessionUuid: null,
      channels: new Set<string>(),
      isAlive: true,
    };
    wsClients.set(ws, clientState);

    ws.send(JSON.stringify({ type: 'welcome', server_time_utc: new Date().toISOString() }));

    const authTimeout = setTimeout(() => {
      if (!clientState.authenticated && ws.readyState === WebSocket.OPEN) {
        ws.close(4001, 'Authentication timeout');
      }
    }, 10000);

    ws.on('pong', () => {
      clientState.isAlive = true;
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          token?: string;
          guest_token?: string;
          channels?: unknown;
        };

        if (msg.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', server_time_utc: new Date().toISOString() }));
          return;
        }

        if (msg.type === 'auth' || msg.type === 'subscribe') {
          const db = store.loadDb();
          let user: StoredUser | null = null;
          let guestSessionUuid: string | null = null;

          if (typeof msg.token === 'string' && msg.token.trim()) {
            const session = db.sessions.find((s) => s.token_hash === sha256(msg.token!.trim()));
            if (session && !isSessionExpired(session.expires_at)) {
              const found = db.users.find((u) => u.id === session.user_id && u.is_active);
              if (found) user = found;
            }
          } else if (typeof msg.guest_token === 'string' && msg.guest_token.trim()) {
            const gHash = sha256(msg.guest_token.trim());
            const activeSession = db.table_sessions.find(
              (s) => s.status === 'active' && s.guests.some((g) => g.guest_token_hash === gHash)
            );
            if (activeSession) guestSessionUuid = activeSession.uuid;
          } else if (clientState.authenticated) {
            if (clientState.userId) {
              user = db.users.find((u) => u.id === clientState.userId && u.is_active) ?? null;
            }
            guestSessionUuid = clientState.guestSessionUuid;
          }

          if (!user && !guestSessionUuid) {
            ws.send(JSON.stringify({ type: 'error', code: 'UNAUTHORIZED', message: 'Invalid WebSocket credentials.' }));
            ws.close(4003, 'Unauthorized');
            return;
          }

          clearTimeout(authTimeout);
          clientState.authenticated = true;
          clientState.userId = user?.id ?? null;
          clientState.guestSessionUuid = guestSessionUuid;

          const requested = Array.isArray(msg.channels)
            ? msg.channels.filter((c): c is string => typeof c === 'string')
            : [];
          clientState.channels.clear();
          for (const ch of requested) {
            if (authorizeChannel(db, ch, user, guestSessionUuid)) {
              clientState.channels.add(ch);
            }
          }

          ws.send(
            JSON.stringify({
              type: 'subscribed',
              channels: Array.from(clientState.channels),
              server_time_utc: new Date().toISOString(),
            })
          );
        }
      } catch {
        // Ignore malformed JSON frames cleanly
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      wsClients.delete(ws);
    });
  });

  const heartbeatInterval = setInterval(() => {
    for (const [ws, state] of wsClients.entries()) {
      if (!state.isAlive) {
        ws.terminate();
        wsClients.delete(ws);
        continue;
      }
      state.isAlive = false;
      if (ws.readyState === WebSocket.OPEN) {
        ws.ping();
      }
    }
  }, 30000);
  wss.on('close', () => clearInterval(heartbeatInterval));

  return {
    broadcastChannels,
    emitOrderEvents,
    emitTicketEvent,
    handleUpgrade: (request, socket, head) => {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    },
    close: async () => {
      clearInterval(heartbeatInterval);
      for (const ws of wsClients.keys()) {
        try {
          ws.close(1001, 'Server shutting down');
        } catch {
          // Ignore close errors
        }
      }
      await new Promise<void>((resolve) => {
        wss.close(() => resolve());
      });
    },
  };
}
