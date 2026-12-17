import { useEffect, useRef, useState } from 'react';
import {
  getApiAccessToken,
  getLocalServerBaseUrl,
  resolveWsUrl,
  SERVER_URL_CHANGED_EVENT,
} from '@frontend/packages/api-client/index';
import type { RealtimeEventMessage } from '@frontend/packages/types/index';

export type RealtimeConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'offline';

interface UseLocalRealtimeOptions {
  channels: string[];
  guestToken?: string | null;
  enabled?: boolean;
  onEvent?: (message: RealtimeEventMessage) => void;
  onReconnect?: () => void;
}

export function useLocalRealtime({
  channels,
  guestToken,
  enabled = true,
  onEvent,
  onReconnect,
}: UseLocalRealtimeOptions) {
  const [connectionState, setConnectionState] = useState<RealtimeConnectionState>(
    enabled ? 'connecting' : 'offline'
  );
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);
  const [serverBaseUrl, setServerBaseUrl] = useState<string>(() => getLocalServerBaseUrl());

  useEffect(() => {
    const onUrlChange = () => setServerBaseUrl(getLocalServerBaseUrl());
    window.addEventListener(SERVER_URL_CHANGED_EVENT, onUrlChange);
    return () => window.removeEventListener(SERVER_URL_CHANGED_EVENT, onUrlChange);
  }, []);

  const onEventRef = useRef(onEvent);
  const onReconnectRef = useRef(onReconnect);
  onEventRef.current = onEvent;
  onReconnectRef.current = onReconnect;

  const channelsKey = channels.join('|');
  const wsRef = useRef<WebSocket | null>(null);
  const hasConnectedOnceRef = useRef(false);

  useEffect(() => {
    const token = getApiAccessToken();
    const hasCredential = Boolean(token || guestToken);
    if (!enabled || !hasCredential || channels.length === 0) {
      setConnectionState('offline');
      return;
    }

    let disposed = false;
    let reconnectAttempt = 0;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;

    const connect = () => {
      if (disposed) return;
      setConnectionState(hasConnectedOnceRef.current ? 'reconnecting' : 'connecting');

      const ws = new WebSocket(resolveWsUrl('/ws/local'));
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        reconnectAttempt = 0;
        ws.send(
          JSON.stringify({
            type: 'auth',
            token: token ?? undefined,
            guest_token: guestToken ?? undefined,
            channels,
          })
        );
        pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25000);
      };

      ws.onmessage = (evt) => {
        try {
          const data = JSON.parse(String(evt.data)) as {
            type?: string;
            event?: string;
            channel?: string;
            payload?: Record<string, unknown>;
            server_time_utc?: string;
          };
          if (data.type === 'subscribed') {
            const wasReconnect = hasConnectedOnceRef.current;
            hasConnectedOnceRef.current = true;
            setConnectionState('connected');
            if (wasReconnect) {
              onReconnectRef.current?.();
            }
          } else if (data.type === 'event' && data.event && data.channel) {
            setLastEventAt(data.server_time_utc ?? new Date().toISOString());
            onEventRef.current?.({
              type: 'event',
              event: data.event,
              channel: data.channel,
              payload: data.payload ?? {},
              server_time_utc: data.server_time_utc ?? new Date().toISOString(),
            });
          }
        } catch {
          // Ignore invalid JSON frames
        }
      };

      ws.onclose = () => {
        if (pingTimer !== null) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        if (disposed) return;
        setConnectionState('reconnecting');
        const delayMs = Math.min(10000, 1000 * 2 ** reconnectAttempt);
        reconnectAttempt += 1;
        reconnectTimer = window.setTimeout(connect, delayMs);
      };

      ws.onerror = () => {
        // Trigger clean close -> reconnect loop
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (pingTimer !== null) window.clearInterval(pingTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [enabled, guestToken, channelsKey, serverBaseUrl]);

  return { connectionState, lastEventAt };
}
