import { useCallback, useEffect, useState } from 'react';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { ApiClientError, getApiAccessToken, resolveApiUrl, SERVER_URL_CHANGED_EVENT } from '@frontend/packages/api-client/index';
import { generateIdempotencyKey } from '@frontend/packages/utilities/index';

const DB_NAME = 'smart_restaurant_local_cache';
const DB_VERSION = 2;
const OUTBOX_EVENT = 'sros-offline-outbox-changed';
const DEVICE_UUID_STORAGE_KEY = 'sros_device_uuid';

export interface OfflineSnapshotMeta {
  key: string;
  updatedAt: string;
}

export interface OfflineMutationRecord {
  id: string;
  idempotency_key: string;
  endpoint: string;
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  label: string;
  payload: unknown;
  extra_headers?: Record<string, string>;
  requires_staff_auth: boolean;
  status: 'queued' | 'syncing' | 'synced' | 'failed';
  retry_count: number;
  last_error: string | null;
  created_at: string;
  synced_at: string | null;
}

interface LocalCacheSchema extends DBSchema {
  kv: {
    key: string;
    value: {
      key: string;
      data: unknown;
      updatedAt: string;
    };
  };
  offline_mutations: {
    key: string;
    value: OfflineMutationRecord;
    indexes: {
      'by-status': OfflineMutationRecord['status'];
    };
  };
}

let dbPromise: Promise<IDBPDatabase<LocalCacheSchema>> | null = null;

function getDb(): Promise<IDBPDatabase<LocalCacheSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<LocalCacheSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('kv')) {
          db.createObjectStore('kv', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('offline_mutations')) {
          const store = db.createObjectStore('offline_mutations', { keyPath: 'id' });
          store.createIndex('by-status', 'status');
        }
      },
    });
  }
  return dbPromise;
}

function notifyOutboxChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OUTBOX_EVENT));
  }
}

export function getOrCreateDeviceUuid(): string {
  if (typeof window === 'undefined') return 'server-render-device';
  try {
    const existing = window.localStorage.getItem(DEVICE_UUID_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9-]{8,64}$/.test(existing)) {
      return existing;
    }
    const created = generateIdempotencyKey();
    window.localStorage.setItem(DEVICE_UUID_STORAGE_KEY, created);
    return created;
  } catch {
    return generateIdempotencyKey();
  }
}

export async function cacheLocalSnapshot<T>(key: string, data: T): Promise<void> {
  try {
    const db = await getDb();
    await db.put('kv', {
      key,
      data,
      updatedAt: new Date().toISOString(),
    });
  } catch {
    // IndexedDB unavailable in restricted sandbox; continue gracefully
  }
}

export async function readLocalSnapshot<T>(key: string): Promise<T | null> {
  try {
    const db = await getDb();
    const record = await db.get('kv', key);
    return (record?.data as T) ?? null;
  } catch {
    return null;
  }
}

export async function listCachedSnapshotKeys(): Promise<OfflineSnapshotMeta[]> {
  try {
    const db = await getDb();
    const records = await db.getAll('kv');
    return records
      .map((r) => ({ key: r.key, updatedAt: r.updatedAt }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch {
    return [];
  }
}

export async function clearCachedSnapshots(): Promise<void> {
  try {
    const db = await getDb();
    await db.clear('kv');
  } catch {
    // ignore
  }
}

export async function enqueueOfflineMutation(input: {
  idempotency_key?: string;
  endpoint: string;
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  label: string;
  payload: unknown;
  extra_headers?: Record<string, string>;
  requires_staff_auth: boolean;
}): Promise<OfflineMutationRecord> {
  const record: OfflineMutationRecord = {
    id: generateIdempotencyKey(),
    idempotency_key: input.idempotency_key ?? generateIdempotencyKey(),
    endpoint: input.endpoint,
    method: input.method,
    label: input.label,
    payload: input.payload,
    extra_headers: input.extra_headers,
    requires_staff_auth: input.requires_staff_auth,
    status: 'queued',
    retry_count: 0,
    last_error: null,
    created_at: new Date().toISOString(),
    synced_at: null,
  };

  try {
    const db = await getDb();
    await db.put('offline_mutations', record);
    notifyOutboxChanged();
  } catch {
    // ignore if IndexedDB blocked
  }

  return record;
}

export async function listOfflineMutations(): Promise<OfflineMutationRecord[]> {
  try {
    const db = await getDb();
    const items = await db.getAll('offline_mutations');
    return items.sort((a, b) => b.created_at.localeCompare(a.created_at));
  } catch {
    return [];
  }
}

export async function removeOfflineMutation(id: string): Promise<void> {
  try {
    const db = await getDb();
    await db.delete('offline_mutations', id);
    notifyOutboxChanged();
  } catch {
    // ignore
  }
}

export async function retryOfflineMutation(id: string): Promise<void> {
  try {
    const db = await getDb();
    const item = await db.get('offline_mutations', id);
    if (!item) return;
    item.status = 'queued';
    item.last_error = null;
    await db.put('offline_mutations', item);
    notifyOutboxChanged();
  } catch {
    // ignore
  }
}

export async function clearSyncedOfflineMutations(): Promise<void> {
  try {
    const db = await getDb();
    const all = await db.getAll('offline_mutations');
    for (const item of all) {
      if (item.status === 'synced') {
        await db.delete('offline_mutations', item.id);
      }
    }
    notifyOutboxChanged();
  } catch {
    // ignore
  }
}

let replayInFlight: Promise<{ synced: number; failed: number }> | null = null;

export async function replayOfflineMutations(): Promise<{ synced: number; failed: number }> {
  if (replayInFlight) return replayInFlight;

  replayInFlight = (async () => {
    let synced = 0;
    let failed = 0;

    try {
      const db = await getDb();
      const pending = (await db.getAll('offline_mutations'))
        .filter((item) => item.status === 'queued')
        .sort((a, b) => a.created_at.localeCompare(b.created_at));

      for (const item of pending) {
        const token = getApiAccessToken();
        if (item.requires_staff_auth && !token) {
          continue;
        }

        item.status = 'syncing';
        await db.put('offline_mutations', item);
        notifyOutboxChanged();

        try {
          const headers = new Headers(item.extra_headers ?? {});
          headers.set('Accept', 'application/json');
          headers.set('Content-Type', 'application/json');
          headers.set('Idempotency-Key', item.idempotency_key);
          if (item.requires_staff_auth && token) {
            headers.set('Authorization', `Bearer ${token}`);
          }

          const res = await fetch(resolveApiUrl(item.endpoint), {
            method: item.method,
            headers,
            body: item.payload !== undefined ? JSON.stringify(item.payload) : undefined,
          });

          if (res.ok || res.status === 409) {
            item.status = 'synced';
            item.synced_at = new Date().toISOString();
            item.last_error = null;
            await db.put('offline_mutations', item);
            synced += 1;
          } else if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
            const errBody = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
            item.status = 'failed';
            item.last_error = errBody?.error?.message ?? `Server rejected request (${res.status})`;
            await db.put('offline_mutations', item);
            failed += 1;
          } else {
            item.status = 'queued';
            item.retry_count += 1;
            item.last_error = `Temporary HTTP ${res.status}; will retry automatically`;
            await db.put('offline_mutations', item);
          }
        } catch (err) {
          item.status = 'queued';
          item.retry_count += 1;
          item.last_error =
            err instanceof ApiClientError || err instanceof Error ? err.message : 'Network unreachable';
          await db.put('offline_mutations', item);
        }

        notifyOutboxChanged();
      }
    } catch {
      // ignore if IndexedDB unavailable
    } finally {
      replayInFlight = null;
    }

    return { synced, failed };
  })();

  return replayInFlight;
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}

export function useLocalConnectionState(healthEndpoint = '/api/v1/system/health') {
  const browserOnline = useOnlineStatus();
  const [localServerReachable, setLocalServerReachable] = useState<boolean>(true);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const probe = async () => {
      try {
        const res = await fetch(resolveApiUrl(healthEndpoint), { method: 'GET', cache: 'no-store' });
        if (active) {
          setLocalServerReachable(res.ok);
          setLastCheckedAt(new Date().toISOString());
        }
      } catch {
        if (active) {
          setLocalServerReachable(false);
          setLastCheckedAt(new Date().toISOString());
        }
      }
    };

    void probe();
    const timer = window.setInterval(() => void probe(), 15000);
    window.addEventListener('online', probe);
    window.addEventListener(SERVER_URL_CHANGED_EVENT, probe);

    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('online', probe);
      window.removeEventListener(SERVER_URL_CHANGED_EVENT, probe);
    };
  }, [healthEndpoint]);

  return {
    browserOnline,
    localServerReachable,
    lastCheckedAt,
  };
}

export function useOfflineOutbox(autoReplayEnabled = true) {
  const [mutations, setMutations] = useState<OfflineMutationRecord[]>([]);
  const [syncing, setSyncing] = useState(false);
  const { browserOnline, localServerReachable } = useLocalConnectionState();

  const refresh = useCallback(async () => {
    const list = await listOfflineMutations();
    setMutations(list);
  }, []);

  const syncNow = useCallback(async () => {
    setSyncing(true);
    try {
      return await replayOfflineMutations();
    } finally {
      await refresh();
      setSyncing(false);
    }
  }, [refresh]);

  useEffect(() => {
    void refresh();
    const handler = () => void refresh();
    window.addEventListener(OUTBOX_EVENT, handler);
    return () => window.removeEventListener(OUTBOX_EVENT, handler);
  }, [refresh]);

  useEffect(() => {
    if (!autoReplayEnabled) return;
    if (localServerReachable && mutations.some((m) => m.status === 'queued')) {
      void syncNow();
    }
  }, [autoReplayEnabled, localServerReachable, browserOnline, mutations, syncNow]);

  const queuedCount = mutations.filter((m) => m.status === 'queued' || m.status === 'syncing').length;
  const failedCount = mutations.filter((m) => m.status === 'failed').length;

  return {
    mutations,
    queuedCount,
    failedCount,
    syncing,
    syncNow,
    refresh,
  };
}

export interface ServiceWorkerRuntimeStatus {
  supported: boolean;
  registered: boolean;
  scope: string | null;
  state: string;
}

export async function getServiceWorkerStatus(): Promise<ServiceWorkerRuntimeStatus> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return { supported: false, registered: false, scope: null, state: 'unsupported' };
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) {
      return { supported: true, registered: false, scope: null, state: 'not_registered' };
    }
    const worker = reg.active ?? reg.installing ?? reg.waiting;
    return {
      supported: true,
      registered: true,
      scope: reg.scope,
      state: worker?.state ?? 'registered',
    };
  } catch {
    return { supported: true, registered: false, scope: null, state: 'unavailable' };
  }
}

export function registerPwaServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  import('virtual:pwa-register')
    .then(({ registerSW }) => {
      registerSW({
        immediate: true,
      });
    })
    .catch(() => {
      // Service worker registration skipped if running outside Vite PWA runtime
    });
}
