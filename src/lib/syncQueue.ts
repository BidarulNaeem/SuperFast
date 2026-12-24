/**
 * Coalesces rapid repeated updates targeting the same Firestore document into a single write
 * every 5 seconds (and flushes automatically before the user leaves the tab).
 * This genuinely reduces Firestore write usage when the same record is toggled/edited multiple times.
 */

interface PendingWrite {
  flush: (mergedPayload: Record<string, unknown>) => Promise<void>;
  payload: Record<string, unknown>;
}

const FLUSH_INTERVAL_MS = 5000;
const pendingWrites = new Map<string, PendingWrite>();
let flushTimer: number | null = null;
let listenersInstalled = false;

function ensureListeners() {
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
}

export function enqueueCoalescedWrite(
  key: string,
  payload: Record<string, unknown>,
  flush: (mergedPayload: Record<string, unknown>) => Promise<void>
): void {
  ensureListeners();
  const existing = pendingWrites.get(key);
  if (existing) {
    existing.payload = { ...existing.payload, ...payload };
    existing.flush = flush;
  } else {
    pendingWrites.set(key, { payload: { ...payload }, flush });
  }

  if (flushTimer === null && typeof window !== 'undefined') {
    flushTimer = window.setTimeout(() => {
      flushTimer = null;
      void flushWriteQueueNow();
    }, FLUSH_INTERVAL_MS);
  }
}

export async function flushWriteQueueNow(): Promise<void> {
  if (pendingWrites.size === 0) return;
  if (flushTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(flushTimer);
    flushTimer = null;
  }
  const entries = Array.from(pendingWrites.entries());
  pendingWrites.clear();
  await Promise.allSettled(
    entries.map(([, entry]) => entry.flush(entry.payload))
  );
}
