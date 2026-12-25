import { doc, Firestore, getDoc, increment, serverTimestamp, setDoc } from 'firebase/firestore';

export const CATALOG_META_COLLECTION = 'catalogMeta';
export const CATALOG_VERSION_DOC_ID = 'version';

const CATALOG_AFFECTING_PREFIXES = [
  'products',
  'shops',
  'categories',
  'heroSlides',
  'locations',
  'portalBranding',
  'platformSettings',
  'publicRiders',
  'deliveryPersonnel',
];

export function isCatalogAffectingPath(targetPath: string): boolean {
  return CATALOG_AFFECTING_PREFIXES.some((prefix) => targetPath.startsWith(prefix));
}

/**
 * Single tiny (< 1 KB = 1 read unit) Firestore read to verify whether
 * any public catalog data has changed since the client last cached it.
 */
export async function fetchRemoteCatalogVersion(db: Firestore): Promise<number | null> {
  try {
    const snap = await getDoc(doc(db, CATALOG_META_COLLECTION, CATALOG_VERSION_DOC_ID));
    if (!snap.exists()) return null;
    const raw = snap.data()?.version;
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
  } catch {
    return null;
  }
}

/**
 * Bumps the shared catalog version counter when Admin mutates public catalog data,
 * triggering returning customers/riders to refresh their IndexedDB snapshot cleanly.
 */
export async function bumpCatalogVersion(db: Firestore): Promise<void> {
  try {
    await setDoc(
      doc(db, CATALOG_META_COLLECTION, CATALOG_VERSION_DOC_ID),
      {
        version: increment(1),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (err) {
    console.warn('Catalog version bump skipped:', err instanceof Error ? err.message : err);
  }
}
