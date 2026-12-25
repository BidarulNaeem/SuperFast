/**
 * High-quota IndexedDB catalog cache for instant zero-buffering startup.
 *
 * Unlike localStorage (5 MB limit, which previously evicted image-heavy shops/products),
 * IndexedDB safely caches full shops, products, hero slides, categories, locations,
 * riders, settings, and branding so returning users see the catalog immediately on frame 0
 * without redundant Firestore reads.
 */

const DB_NAME = 'superfast_catalog_idb_v1';
const STORE_NAME = 'kv';
const DB_VERSION = 1;

export interface CatalogSnapshot {
  ts: number;
  locations?: unknown[];
  categories?: unknown[];
  publicRiders?: unknown[];
  settings?: unknown;
  branding?: unknown;
  shops?: unknown[];
  products?: unknown[];
  heroSlides?: unknown[];
}

function openCatalogDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openCatalogDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openCatalogDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function idbDelete(key: string): Promise<void> {
  const db = await openCatalogDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function readCatalogItemsFromIdb<S, P, H>(): Promise<{
  shops?: S[];
  products?: P[];
  heroSlides?: H[];
  ts?: number;
} | null> {
  return idbGet('catalog_items_v1');
}

export async function writeCatalogItemsToIdb<S, P, H>(data: {
  shops: S[];
  products: P[];
  heroSlides?: H[];
}): Promise<void> {
  await idbSet('catalog_items_v1', {
    ...data,
    ts: Date.now(),
  });
}

export async function clearCatalogCacheTimestamp(): Promise<void> {
  try {
    localStorage.removeItem('superfast_catalog_fetched_at_v1');
  } catch {
    // Ignore storage error
  }
  await Promise.all([
    idbDelete('catalog_items_v1'),
    idbDelete('catalog_full_v2'),
    idbDelete('catalog_rider_meta_v1'),
  ]);
}
