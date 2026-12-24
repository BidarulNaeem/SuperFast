import { doc, Firestore, serverTimestamp, writeBatch } from 'firebase/firestore';

/**
 * 10-Second Phone-Storage Sync Buffer (persistent localStorage queue).
 *
 * - Every queued write is immediately saved to phone localStorage (survives reloads & brief offline gaps).
 * - Nothing is sent to Firebase immediately for queued operations.
 * - Every 10 seconds (or when leaving/backgrounding the app or regaining network), all pending changes
 *   for the same document are merged into ONE write, and all pending writes for a portal are flushed
 *   together via chunked writeBatch commits.
 *
 * Note: Firestore always bills per unique document read/written (not per batch HTTP request),
 * so coalescing repeated updates to the same document and caching repeated reads inside the
 * 10-second window are what genuinely save quota.
 */

export const SYNC_INTERVAL_MS = 10_000;
export const SERVER_TS_SENTINEL = '__SF_SERVER_TS__';
const QUEUE_STORAGE_KEY = 'superfast_sync_queue_v1';
const READ_CACHE_PREFIX = 'superfast_read10s_';
const MAX_BATCH_OPS = 400;

export type SyncPortal = 'customer' | 'rider' | 'admin';
export type SyncWriteMode = 'update' | 'set' | 'set_merge';

export interface StoredPendingWrite {
  id: string; // `${portal}:${path}`
  portal: SyncPortal;
  path: string; // e.g. `products/prod-123`
  mode: SyncWriteMode;
  payload: Record<string, unknown>;
  includeUpdatedAt?: boolean;
  includeCreatedAt?: boolean;
  updatedAtMs: number;
}

const portalDbs = new Map<SyncPortal, Firestore>();
const pendingMap = new Map<string, StoredPendingWrite>();
const memoryReadCache = new Map<string, { ts: number; data: unknown }>();
const inFlightReads = new Map<string, Promise<unknown>>();
let flushTimer: number | null = null;
let flushing = false;
let hydrated = false;
let listenersInstalled = false;

function readStoredQueue(): StoredPendingWrite[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredPendingWrite[]) : [];
  } catch {
    return [];
  }
}

function persistQueueToPhone(): void {
  if (typeof window === 'undefined') return;
  try {
    const list = Array.from(pendingMap.values());
    if (list.length === 0) {
      window.localStorage.removeItem(QUEUE_STORAGE_KEY);
      return;
    }
    const encoded = JSON.stringify(list);
    if (encoded.length <= 2_500_000) {
      window.localStorage.setItem(QUEUE_STORAGE_KEY, encoded);
    }
  } catch {
    // Ignore storage quota errors; in-memory queue still flushes after 10s
  }
}

function hydrateFromPhone(): void {
  if (hydrated) return;
  hydrated = true;
  const saved = readStoredQueue();
  for (const item of saved) {
    if (item && typeof item.id === 'string' && typeof item.path === 'string' && item.portal) {
      pendingMap.set(item.id, item);
    }
  }
}

function scheduleFlush(): void {
  if (typeof window === 'undefined') return;
  if (flushTimer !== null) return;
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    void flushWriteQueueNow();
  }, SYNC_INTERVAL_MS);
}

function ensureLifecycleListeners(): void {
  if (typeof window === 'undefined' || listenersInstalled) return;
  listenersInstalled = true;
  window.addEventListener('pagehide', () => {
    void flushWriteQueueNow();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      void flushWriteQueueNow();
    }
  });
  window.addEventListener('online', () => {
    void flushWriteQueueNow();
  });
}

function resolvePayloadForFirestore(entry: StoredPendingWrite): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(entry.payload)) {
    out[key] = val === SERVER_TS_SENTINEL ? serverTimestamp() : val;
  }
  if (entry.includeUpdatedAt) out.updatedAt = serverTimestamp();
  if (entry.includeCreatedAt) out.createdAt = serverTimestamp();
  return out;
}

/**
 * Registers a portal's Firestore instance so recovered writes in phone localStorage
 * flush automatically on the next 10-second cycle after auth/app boot.
 */
export function registerPortalDb(portal: SyncPortal, db: Firestore): void {
  portalDbs.set(portal, db);
  hydrateFromPhone();
  ensureLifecycleListeners();
  if (Array.from(pendingMap.values()).some((w) => w.portal === portal)) {
    scheduleFlush();
  }
}

/**
 * Saves a Firestore write to phone localStorage immediately and schedules a single batched
 * flush after 10 seconds. Repeated updates to the same document within 10 seconds are merged
 * into ONE billable write.
 */
export function queueBufferedWrite(params: {
  portal: SyncPortal;
  db: Firestore;
  path: string;
  mode: SyncWriteMode;
  payload: Record<string, unknown>;
  includeUpdatedAt?: boolean;
  includeCreatedAt?: boolean;
}): void {
  portalDbs.set(params.portal, params.db);
  hydrateFromPhone();
  ensureLifecycleListeners();

  const cleanPath = params.path.replace(/^\/+/, '');
  const id = `${params.portal}:${cleanPath}`;
  const existing = pendingMap.get(id);

  if (existing) {
    existing.payload = { ...existing.payload, ...params.payload };
    // Preserve 'set' / 'set_merge' semantics if a document was created before updating
    if (params.mode === 'set') {
      existing.mode = 'set';
    } else if (existing.mode === 'update' && params.mode === 'set_merge') {
      existing.mode = 'set_merge';
    }
    if (params.includeUpdatedAt) existing.includeUpdatedAt = true;
    if (params.includeCreatedAt) existing.includeCreatedAt = true;
    existing.updatedAtMs = Date.now();
  } else {
    pendingMap.set(id, {
      id,
      portal: params.portal,
      path: cleanPath,
      mode: params.mode,
      payload: { ...params.payload },
      includeUpdatedAt: params.includeUpdatedAt,
      includeCreatedAt: params.includeCreatedAt,
      updatedAtMs: Date.now(),
    });
  }

  persistQueueToPhone();
  scheduleFlush();
}

/** Backwards-compatible coalesced callback helper (now using exact 10-second interval). */
interface LegacyPendingWrite {
  flush: (mergedPayload: Record<string, unknown>) => Promise<void>;
  payload: Record<string, unknown>;
}
const legacyPending = new Map<string, LegacyPendingWrite>();

export function enqueueCoalescedWrite(
  key: string,
  payload: Record<string, unknown>,
  flush: (mergedPayload: Record<string, unknown>) => Promise<void>
): void {
  ensureLifecycleListeners();
  const existing = legacyPending.get(key);
  if (existing) {
    existing.payload = { ...existing.payload, ...payload };
    existing.flush = flush;
  } else {
    legacyPending.set(key, { payload: { ...payload }, flush });
  }
  scheduleFlush();
}

export async function flushWriteQueueNow(): Promise<void> {
  if (flushing) return;
  if (flushTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(flushTimer);
    flushTimer = null;
  }

  hydrateFromPhone();
  if (pendingMap.size === 0 && legacyPending.size === 0) return;
  flushing = true;

  try {
    // 1) Group persistent writes by portal & commit in chunked writeBatches
    const byPortal = new Map<SyncPortal, StoredPendingWrite[]>();
    for (const entry of pendingMap.values()) {
      if (!portalDbs.has(entry.portal)) continue;
      const arr = byPortal.get(entry.portal) || [];
      arr.push(entry);
      byPortal.set(entry.portal, arr);
    }

    for (const [portal, entries] of byPortal.entries()) {
      const db = portalDbs.get(portal);
      if (!db || entries.length === 0) continue;

      // Remove from active queue first; re-insert only if transient network error occurs
      entries.forEach((e) => pendingMap.delete(e.id));
      persistQueueToPhone();

      for (let i = 0; i < entries.length; i += MAX_BATCH_OPS) {
        const chunk = entries.slice(i, i + MAX_BATCH_OPS);
        try {
          const batch = writeBatch(db);
          for (const entry of chunk) {
            const ref = doc(db, entry.path);
            const data = resolvePayloadForFirestore(entry);
            if (entry.mode === 'set') {
              batch.set(ref, data);
            } else if (entry.mode === 'set_merge') {
              batch.set(ref, data, { merge: true });
            } else {
              batch.update(ref, data);
            }
          }
          await batch.commit();
        } catch (batchErr) {
          // If one bad/deleted doc caused the batch to fail, retry individually so valid writes still succeed
          console.warn('10s batch flush fallback (retrying individually):', batchErr);
          await Promise.allSettled(
            chunk.map(async (entry) => {
              try {
                const single = writeBatch(db);
                const ref = doc(db, entry.path);
                const data = resolvePayloadForFirestore(entry);
                if (entry.mode === 'set') single.set(ref, data);
                else if (entry.mode === 'set_merge') single.set(ref, data, { merge: true });
                else single.update(ref, data);
                await single.commit();
              } catch (singleErr) {
                const code = (singleErr as { code?: string })?.code || '';
                if (code === 'unavailable' || code === 'deadline-exceeded') {
                  // Keep offline/transient writes in phone storage for next 10s cycle
                  pendingMap.set(entry.id, entry);
                } else {
                  console.warn('Queued write dropped:', entry.path, code || singleErr);
                }
              }
            })
          );
          persistQueueToPhone();
        }
      }
    }

    // 2) Flush any legacy callback writes
    if (legacyPending.size > 0) {
      const legacyEntries = Array.from(legacyPending.entries());
      legacyPending.clear();
      await Promise.allSettled(legacyEntries.map(([, entry]) => entry.flush(entry.payload)));
    }
  } finally {
    flushing = false;
    if (pendingMap.size > 0 || legacyPending.size > 0) {
      scheduleFlush();
    }
  }
}

/**
 * 10-second read deduplication & phone-storage cache.
 * Repeated reads for the same key within `ttlMs` (default 10s) return directly from memory
 * or localStorage with ZERO Firestore reads.
 */
export async function readWithTenSecondCache<T>(
  cacheKey: string,
  loader: () => Promise<T>,
  ttlMs = SYNC_INTERVAL_MS
): Promise<T> {
  const now = Date.now();
  const mem = memoryReadCache.get(cacheKey);
  if (mem && now - mem.ts < ttlMs) {
    return mem.data as T;
  }

  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(`${READ_CACHE_PREFIX}${cacheKey}`);
      if (raw) {
        const parsed = JSON.parse(raw) as { ts: number; data: T };
        if (parsed && now - Number(parsed.ts || 0) < ttlMs) {
          memoryReadCache.set(cacheKey, parsed);
          return parsed.data;
        }
      }
    } catch {
      // Ignore cache read error
    }
  }

  const existingPromise = inFlightReads.get(cacheKey);
  if (existingPromise) {
    return existingPromise as Promise<T>;
  }

  const promise = loader()
    .then((result) => {
      const record = { ts: Date.now(), data: result };
      memoryReadCache.set(cacheKey, record);
      if (typeof window !== 'undefined') {
        try {
          const encoded = JSON.stringify(record);
          if (encoded.length <= 500_000) {
            window.localStorage.setItem(`${READ_CACHE_PREFIX}${cacheKey}`, encoded);
          }
        } catch {
          // Ignore storage quota errors
        }
      }
      return result;
    })
    .finally(() => {
      inFlightReads.delete(cacheKey);
    });

  inFlightReads.set(cacheKey, promise);
  return promise;
}
