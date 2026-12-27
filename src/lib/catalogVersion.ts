import {
  collection,
  deleteDoc,
  doc,
  documentId,
  Firestore,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  where,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import {
  Category,
  HeroSlide,
  LocationNode,
  PlatformSettings,
  PortalBranding,
  Product,
  PublicRiderDispatch,
  Shop,
} from '../types';

import { shrinkExistingDataUrl } from './photos';
import { idbGet, idbSet } from './catalogCache';

export const CATALOG_META_COLLECTION = 'catalogMeta';
export const CATALOG_VERSION_DOC_ID = 'version';
export const CATALOG_BUNDLE_DOC_ID = 'bundle';
export const RIDER_BUNDLE_DOC_ID = 'riderBundle';

const TARGET_MEDIA_CHUNK_BYTES = 48_000; // Crisp Retina images fit cleanly with fast incremental chunk updates
const MAX_MEDIA_CHUNK_DOCS = 95; // Safely under media_[0-9]{1,2} (0..99)
const MAX_MEDIA_CHUNKS_TO_CLEAN = 100;
const IDB_ADMIN_MEDIA_LAYOUT_KEY = 'admin_media_layout_v2';

const CATALOG_AFFECTING_PREFIXES = [
  'products',
  'shops',
  'categories',
  'heroSlides',
  'locations',
  'portalBranding',
  'platformSettings',
  'publicRiders',
];

export function isCatalogAffectingPath(targetPath: string): boolean {
  return CATALOG_AFFECTING_PREFIXES.some((prefix) => targetPath.startsWith(prefix));
}

export interface CatalogBundleData {
  version: number;
  mediaVersion: string;
  mediaChunks: number;
  mediaChunkVersions?: Record<string, string>;
  mediaAliases?: Record<string, string>;
  locations: LocationNode[];
  categories: Category[];
  publicRiders: PublicRiderDispatch[];
  settings?: PlatformSettings;
  branding?: PortalBranding;
  shops: Shop[];
  products: Product[];
  heroSlides: HeroSlide[];
}

export interface RiderBundleData {
  version: number;
  locations: LocationNode[];
  settings?: PlatformSettings;
  branding?: PortalBranding;
}

export interface PublishBundleResult {
  version: number;
  bundleBytes: number;
  riderBundleBytes: number;
  mediaChunks: number;
  mediaBytes: number;
}

function isInlineDataImage(val: unknown): val is string {
  return typeof val === 'string' && val.startsWith('data:image/');
}

function computeSimpleHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Strips Firestore Timestamp/non-serializable fields so JSON.stringify is compact & clean.
 */
function stripTimestamps<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (key === 'createdAt' || key === 'updatedAt' || key === 'lastSeenAt') continue;
    if (val && typeof val === 'object' && typeof (val as { toMillis?: unknown }).toMillis === 'function') {
      continue;
    }
    out[key] = val;
  }
  return out as T;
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
 * Reads the single compact catalogMeta/bundle document (1 doc read for ALL public catalog metadata!).
 * Returns null if the bundle has not been published yet.
 */
export async function fetchCatalogBundle(db: Firestore): Promise<CatalogBundleData | null> {
  try {
    const snap = await getDoc(doc(db, CATALOG_META_COLLECTION, CATALOG_BUNDLE_DOC_ID));
    if (!snap.exists()) return null;
    const data = snap.data() as {
      version?: number;
      mediaVersion?: string;
      mediaChunks?: number;
      mediaChunkVersions?: Record<string, string>;
      payloadJson?: string;
    };
    if (!data?.payloadJson || typeof data.payloadJson !== 'string') return null;
    const parsed = JSON.parse(data.payloadJson) as Partial<CatalogBundleData>;
    return {
      version: typeof data.version === 'number' ? data.version : 1,
      mediaVersion: typeof data.mediaVersion === 'string' ? data.mediaVersion : '',
      mediaChunks: typeof data.mediaChunks === 'number' ? data.mediaChunks : 0,
      mediaChunkVersions:
        data.mediaChunkVersions && typeof data.mediaChunkVersions === 'object'
          ? data.mediaChunkVersions
          : undefined,
      mediaAliases:
        parsed.mediaAliases && typeof parsed.mediaAliases === 'object'
          ? parsed.mediaAliases
          : undefined,
      locations: Array.isArray(parsed.locations) ? parsed.locations : [],
      categories: Array.isArray(parsed.categories) ? parsed.categories : [],
      publicRiders: Array.isArray(parsed.publicRiders) ? parsed.publicRiders : [],
      settings: parsed.settings,
      branding: parsed.branding,
      shops: Array.isArray(parsed.shops) ? parsed.shops : [],
      products: Array.isArray(parsed.products) ? parsed.products : [],
      heroSlides: Array.isArray(parsed.heroSlides) ? parsed.heroSlides : [],
    };
  } catch {
    return null;
  }
}

/**
 * Reads the single ultra-compact catalogMeta/riderBundle document (locations + settings + URL branding).
 * Typically 2-6 KB = only 1-2 read units total!
 */
export async function fetchRiderBundle(db: Firestore): Promise<RiderBundleData | null> {
  try {
    const snap = await getDoc(doc(db, CATALOG_META_COLLECTION, RIDER_BUNDLE_DOC_ID));
    if (!snap.exists()) return null;
    const data = snap.data() as { version?: number; payloadJson?: string };
    if (!data?.payloadJson || typeof data.payloadJson !== 'string') return null;
    const parsed = JSON.parse(data.payloadJson) as Partial<RiderBundleData>;
    return {
      version: typeof data.version === 'number' ? data.version : 1,
      locations: Array.isArray(parsed.locations) ? parsed.locations : [],
      settings: parsed.settings,
      branding: parsed.branding,
    };
  } catch {
    return null;
  }
}

/**
 * Downloads chunked compact base64 image maps INCREMENTALLY using per-chunk version hashes.
 * When Admin adds 1 new product (~3–8 KB), returning customers download ONLY that single
 * changed 1–10 KB chunk (~1–3 read units!) instead of re-downloading all catalog images.
 */
export async function fetchCatalogMediaMap(
  db: Firestore,
  chunkCount: number,
  options?: {
    remoteChunkVersions?: Record<string, string>;
    cachedChunkVersions?: Record<string, string>;
    cachedChunksData?: Record<string, Record<string, string>>;
  }
): Promise<{
  map: Record<string, string>;
  chunkVersions: Record<string, string>;
  chunksData: Record<string, Record<string, string>>;
  missingChunks: number;
}> {
  const merged: Record<string, string> = {};
  const nextChunkVersions: Record<string, string> = {};
  const nextChunksData: Record<string, Record<string, string>> = {};
  if (!chunkCount || chunkCount <= 0) {
    return {
      map: merged,
      chunkVersions: nextChunkVersions,
      chunksData: nextChunksData,
      missingChunks: 0,
    };
  }
  const count = Math.min(MAX_MEDIA_CHUNKS_TO_CLEAN, Math.max(0, Math.floor(chunkCount)));
  const remoteVers = options?.remoteChunkVersions;
  const cachedVers = options?.cachedChunkVersions;
  const cachedData = options?.cachedChunksData;

  const toFetchIndices: number[] = [];
  for (let idx = 0; idx < count; idx += 1) {
    const key = String(idx);
    const remoteVer = remoteVers?.[key];
    const cachedVer = cachedVers?.[key];
    const existingPart = cachedData?.[key];
    if (remoteVer && cachedVer && remoteVer === cachedVer && existingPart) {
      nextChunkVersions[key] = remoteVer;
      nextChunksData[key] = existingPart;
      Object.assign(merged, existingPart);
    } else {
      toFetchIndices.push(idx);
    }
  }

  let missingChunks = 0;
  const fetchOneChunk = async (idx: number): Promise<boolean> => {
    const key = String(idx);
    const ref = doc(db, CATALOG_META_COLLECTION, `media_${idx}`);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const snap = await getDoc(ref);
        if (!snap.exists()) return false;
        const raw = snap.data()?.imagesJson;
        if (typeof raw !== 'string') return false;
        const part = JSON.parse(raw) as Record<string, string>;
        nextChunksData[key] = part;
        nextChunkVersions[key] = remoteVers?.[key] || computeSimpleHash(raw);
        Object.assign(merged, part);
        return true;
      } catch {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 250));
        }
      }
    }
    return false;
  };

  // Gentle batches of 6 prevent mobile/WebView burst drops after clearing app cache
  const FETCH_BATCH_SIZE = 6;
  for (let start = 0; start < toFetchIndices.length; start += FETCH_BATCH_SIZE) {
    const batch = toFetchIndices.slice(start, start + FETCH_BATCH_SIZE);
    const results = await Promise.all(batch.map((idx) => fetchOneChunk(idx)));
    for (const ok of results) {
      if (!ok) missingChunks += 1;
    }
  }

  return {
    map: merged,
    chunkVersions: nextChunkVersions,
    chunksData: nextChunksData,
    missingChunks,
  };
}

/**
 * Hydrates base64 image strings back into shops, products, heroSlides, and portalBranding.
 */
export function applyMediaMapToCatalog(
  bundle: CatalogBundleData,
  mediaMap: Record<string, string>
): {
  shops: Shop[];
  products: Product[];
  heroSlides: HeroSlide[];
  branding?: PortalBranding;
} {
  const resolveMedia = (key: string): string | undefined => {
    const alias = bundle.mediaAliases?.[key];
    if (alias && mediaMap[alias]) return mediaMap[alias];
    return mediaMap[key];
  };
  const shops = bundle.shops.map((s) => {
    const img = resolveMedia(`shop:${s.shopId}`);
    return img ? { ...s, imageUrl: img } : s;
  });
  const products = bundle.products.map((p) => {
    const mainImg = resolveMedia(`prod:${p.productId}`);
    const nextVariants = Array.isArray(p.variants)
      ? p.variants.map((v, idx) => {
          const vImg = resolveMedia(`var:${p.productId}:${idx}`);
          return vImg ? { ...v, imageUrl: vImg } : v;
        })
      : p.variants;
    return {
      ...p,
      ...(mainImg ? { imageUrl: mainImg } : {}),
      ...(nextVariants ? { variants: nextVariants } : {}),
    };
  });
  const heroSlides = bundle.heroSlides.map((sl) => {
    const img = resolveMedia(`slide:${sl.slideId}`);
    return img ? { ...sl, imageUrl: img } : sl;
  });
  const branding: PortalBranding | undefined = bundle.branding
    ? {
        ...bundle.branding,
        customerLogoUrl: resolveMedia('logo:customer') || bundle.branding.customerLogoUrl || '',
        riderLogoUrl: resolveMedia('logo:rider') || bundle.branding.riderLogoUrl || '',
        adminLogoUrl: resolveMedia('logo:admin') || bundle.branding.adminLogoUrl || '',
      }
    : undefined;
  return { shops, products, heroSlides, branding };
}

/**
 * Bumps the shared catalog version counter when Admin mutates public catalog data.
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

export interface PublishBundlePreload {
  locations?: LocationNode[];
  categories?: Category[];
  shops?: Shop[];
  products?: Product[];
  heroSlides?: HeroSlide[];
  settings?: PlatformSettings;
  branding?: PortalBranding;
  publicRiders?: PublicRiderDispatch[];
}

/**
 * Compiles ALL active public catalog data into:
 *  1) catalogMeta/bundle       (compact text + URL images -> 1 doc read, ~3-10 read units!)
 *  2) catalogMeta/riderBundle  (locations + settings -> 1 doc read, ~1-2 read units!)
 *  3) catalogMeta/media_0..N   (ONLY for legacy inline base64 images, versioned separately!)
 *  4) catalogMeta/version      (1-read version counter)
 *
 * When `preload` arrays are supplied from Admin memory/IndexedDB, zero redundant
 * Firestore collection reads occur during publishing!
 */
async function fetchAllActivePaginated<T extends Record<string, unknown>>(
  db: Firestore,
  colName: string,
  idField: string,
  pageSize = 300,
  maxPages = 20
): Promise<T[]> {
  const results: T[] = [];
  let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;
  for (let page = 0; page < maxPages; page += 1) {
    const pageQuery: Query<DocumentData> = lastDoc
      ? query(
          collection(db, colName),
          orderBy(documentId()),
          startAfter(lastDoc),
          limit(pageSize)
        )
      : query(
          collection(db, colName),
          orderBy(documentId()),
          limit(pageSize)
        );
    const snap: QuerySnapshot<DocumentData> = await getDocs(pageQuery);
    if (snap.empty) break;
    snap.docs.forEach((d) => {
      const raw = d.data();
      if (raw.isActive === true) {
        results.push({ ...raw, [idField]: raw[idField] || d.id } as T);
      }
    });
    lastDoc = snap.docs[snap.docs.length - 1];
    if (snap.size < pageSize) break;
  }
  return results;
}

export async function publishCatalogBundle(
  db: Firestore,
  preload?: PublishBundlePreload
): Promise<PublishBundleResult> {
  const [locSnap, catSnap, riderSnap, settingsSnap, brandingSnap, fetchedShops, fetchedProducts, slideSnap, verSnap] =
    await Promise.all([
      preload?.locations
        ? Promise.resolve(null)
        : getDocs(query(collection(db, 'locations'), where('isActive', '==', true), limit(250))),
      preload?.categories
        ? Promise.resolve(null)
        : getDocs(query(collection(db, 'categories'), where('isActive', '==', true), limit(100))),
      preload?.publicRiders
        ? Promise.resolve(null)
        : getDocs(query(collection(db, 'publicRiders'), where('approvalStatus', '==', 'approved'), limit(100))),
      preload?.settings
        ? Promise.resolve(null)
        : getDoc(doc(db, 'platformSettings', 'global')).catch(() => null),
      preload?.branding
        ? Promise.resolve(null)
        : getDoc(doc(db, 'portalBranding', 'global')).catch(() => null),
      preload?.shops
        ? Promise.resolve(null)
        : fetchAllActivePaginated<Shop & Record<string, unknown>>(db, 'shops', 'shopId', 200, 5),
      preload?.products
        ? Promise.resolve(null)
        : fetchAllActivePaginated<Product & Record<string, unknown>>(db, 'products', 'productId', 300, 20),
      preload?.heroSlides
        ? Promise.resolve(null)
        : getDocs(query(collection(db, 'heroSlides'), where('isActive', '==', true), limit(20))).catch(() => null),
      getDoc(doc(db, CATALOG_META_COLLECTION, CATALOG_VERSION_DOC_ID)).catch(() => null),
    ]);

  const prevVersion =
    verSnap && verSnap.exists() && typeof verSnap.data()?.version === 'number'
      ? Number(verSnap.data().version)
      : 0;
  const nextVersion = prevVersion + 1;

  const mediaEntries: Record<string, string> = {};
  const mediaAliases: Record<string, string> = {};
  const registerMedia = (logicalKey: string, dataUrl: string): void => {
    const hashKey = `h:${computeSimpleHash(dataUrl)}_${dataUrl.length.toString(36)}`;
    if (!(hashKey in mediaEntries)) {
      mediaEntries[hashKey] = dataUrl;
    }
    mediaAliases[logicalKey] = hashKey;
  };

  const locations = (preload?.locations
    ? preload.locations.filter((l) => l.isActive)
    : (locSnap ? locSnap.docs.map((d) => d.data() as LocationNode) : [])
  ).map((l) => stripTimestamps(l as unknown as Record<string, unknown>) as unknown as LocationNode);

  const categories = (preload?.categories
    ? preload.categories.filter((c) => c.isActive)
    : (catSnap ? catSnap.docs.map((d) => d.data() as Category) : [])
  ).map((c) => stripTimestamps(c as unknown as Record<string, unknown>) as unknown as Category);

  const publicRiders = (preload?.publicRiders
    ? preload.publicRiders.filter((r) => r.approvalStatus === 'approved')
    : (riderSnap ? riderSnap.docs.map((d) => d.data() as PublicRiderDispatch) : [])
  ).map((r) => stripTimestamps(r as unknown as Record<string, unknown>) as unknown as PublicRiderDispatch);

  const settings = preload?.settings
    ? (stripTimestamps(preload.settings as unknown as Record<string, unknown>) as unknown as PlatformSettings)
    : settingsSnap && settingsSnap.exists()
      ? (stripTimestamps(settingsSnap.data() as unknown as Record<string, unknown>) as unknown as PlatformSettings)
      : undefined;

  let branding: PortalBranding | undefined;
  const rawBranding: Partial<PortalBranding> | null = preload?.branding
    ? preload.branding
    : brandingSnap && brandingSnap.exists()
      ? (brandingSnap.data() as Partial<PortalBranding>)
      : null;
  if (rawBranding) {
    const custLogo = isInlineDataImage(rawBranding.customerLogoUrl) ? (registerMedia('logo:customer', rawBranding.customerLogoUrl), '') : (rawBranding.customerLogoUrl || '');
    const riderLogo = isInlineDataImage(rawBranding.riderLogoUrl) ? (registerMedia('logo:rider', rawBranding.riderLogoUrl), '') : (rawBranding.riderLogoUrl || '');
    const adminLogo = isInlineDataImage(rawBranding.adminLogoUrl) ? (registerMedia('logo:admin', rawBranding.adminLogoUrl), '') : (rawBranding.adminLogoUrl || '');
    branding = {
      brandingId: 'global',
      customerLogoUrl: custLogo,
      riderLogoUrl: riderLogo,
      adminLogoUrl: adminLogo,
      showBrandText: rawBranding.showBrandText !== false,
    };
  }

  const rawShops = preload?.shops
    ? preload.shops.filter((s) => s.isActive)
    : (fetchedShops || []);
  const shops = rawShops.map((orig) => {
    const s = stripTimestamps(orig as unknown as Record<string, unknown>) as unknown as Shop;
    if (isInlineDataImage(s.imageUrl)) {
      registerMedia(`shop:${s.shopId}`, s.imageUrl);
      return { ...s, imageUrl: '' };
    }
    return s;
  });

  const rawProducts = preload?.products
    ? preload.products.filter((p) => p.isActive)
    : (fetchedProducts || []);
  const products = rawProducts.map((orig) => {
    const p = stripTimestamps(orig as unknown as Record<string, unknown>) as unknown as Product;
    let nextImg = p.imageUrl;
    if (isInlineDataImage(p.imageUrl)) {
      registerMedia(`prod:${p.productId}`, p.imageUrl);
      nextImg = '';
    }
    const nextVariants = Array.isArray(p.variants)
      ? p.variants.map((v, idx) => {
          if (isInlineDataImage(v.imageUrl)) {
            registerMedia(`var:${p.productId}:${idx}`, v.imageUrl);
            return { ...v, imageUrl: '' };
          }
          return v;
        })
      : p.variants;
    return {
      ...p,
      imageUrl: nextImg,
      ...(nextVariants ? { variants: nextVariants } : {}),
    };
  });

  const rawSlides = preload?.heroSlides
    ? preload.heroSlides.filter((sl) => sl.isActive)
    : (slideSnap ? slideSnap.docs.map((d) => ({ ...d.data(), slideId: d.data().slideId || d.id }) as HeroSlide) : []);
  const heroSlides = rawSlides
    .map((orig) => {
      const sl = stripTimestamps(orig as unknown as Record<string, unknown>) as unknown as HeroSlide;
      if (isInlineDataImage(sl.imageUrl)) {
        registerMedia(`slide:${sl.slideId}`, sl.imageUrl);
        return { ...sl, imageUrl: '' };
      }
      return sl;
    })
    .sort(
      (a, b) =>
        (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0) ||
        a.slideId.localeCompare(b.slideId)
    );

  // Auto-compress oversized legacy inline base64 images down to ~2–10 KB WebP in small parallel batches
  const mediaAliasValues = new Set(Object.values(mediaAliases));
  const rawKeys = Object.keys(mediaEntries).sort();
  const BATCH_SIZE = 6;
  for (let i = 0; i < rawKeys.length; i += BATCH_SIZE) {
    const batch = rawKeys.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (key) => {
        const val = mediaEntries[key];
        const isSlide =
          key.startsWith('slide:') ||
          (mediaAliasValues.has(key) &&
            Object.entries(mediaAliases).some(([lk, hk]) => hk === key && lk.startsWith('slide:')));
        const isLogo =
          key.startsWith('logo:') ||
          (mediaAliasValues.has(key) &&
            Object.entries(mediaAliases).some(([lk, hk]) => hk === key && lk.startsWith('logo:')));
        const isVar =
          key.startsWith('var:') ||
          (mediaAliasValues.has(key) &&
            Object.entries(mediaAliases).some(([lk, hk]) => hk === key && lk.startsWith('var:')));
        const targetOpts = isSlide
          ? { maxDim: 1200, maxLength: 85_000 }
          : isLogo
            ? { maxDim: 320, maxLength: 22_000, preserveTransparency: true }
            : isVar
              ? { maxDim: 480, maxLength: 28_000 }
              : { maxDim: 600, maxLength: 40_000 };
        mediaEntries[key] = await shrinkExistingDataUrl(val, targetOpts);
      })
    );
  }

  // Choose chunk budget: target 1–10 KB per chunk so single uploads only change 1 tiny chunk!
  // Only expand budget if total compressed media exceeds 95 * 10 KB (~950 KB) to stay within media_0..94.
  const totalEstimatedBytes = Object.entries(mediaEntries).reduce(
    (sum, [k, v]) => sum + k.length + v.length + 8,
    0
  );
  const effectiveChunkBytes = Math.max(
    TARGET_MEDIA_CHUNK_BYTES,
    Math.ceil((totalEstimatedBytes * 1.15) / MAX_MEDIA_CHUNK_DOCS)
  );

  // Load previous Admin chunk layout so existing images stay in their exact chunks (delta updates!)
  const prevLayout = await idbGet<{
    keyToChunk?: Record<string, number>;
    chunkHashes?: Record<string, string>;
    prevChunkCount?: number;
  }>(IDB_ADMIN_MEDIA_LAYOUT_KEY);

  const mediaChunksList: Array<Record<string, string>> = [];
  const chunkSizes: number[] = [];
  const nextKeyToChunk: Record<string, number> = {};

  const ensureChunk = (idx: number) => {
    while (mediaChunksList.length <= idx) {
      mediaChunksList.push({});
      chunkSizes.push(2);
    }
  };

  // First pass: place existing keys back in their previous chunk if they still fit
  const unplacedKeys: string[] = [];
  const oldAssign =
    prevLayout?.keyToChunk && effectiveChunkBytes === TARGET_MEDIA_CHUNK_BYTES
      ? prevLayout.keyToChunk
      : {};
  for (const key of rawKeys) {
    const val = mediaEntries[key];
    const entryBytes = key.length + val.length + 8;
    const prevIdx = oldAssign[key];
    if (
      typeof prevIdx === 'number' &&
      prevIdx >= 0 &&
      prevIdx < MAX_MEDIA_CHUNK_DOCS &&
      entryBytes <= effectiveChunkBytes
    ) {
      ensureChunk(prevIdx);
      if (chunkSizes[prevIdx] + entryBytes <= effectiveChunkBytes || Object.keys(mediaChunksList[prevIdx]).length === 0) {
        mediaChunksList[prevIdx][key] = val;
        chunkSizes[prevIdx] += entryBytes;
        nextKeyToChunk[key] = prevIdx;
        continue;
      }
    }
    unplacedKeys.push(key);
  }

  // Second pass: pack new/unplaced keys into the first chunk with room (or append a new chunk)
  for (const key of unplacedKeys) {
    const val = mediaEntries[key];
    const entryBytes = key.length + val.length + 8;
    let placed = -1;
    for (let i = 0; i < mediaChunksList.length; i += 1) {
      if (chunkSizes[i] + entryBytes <= effectiveChunkBytes) {
        placed = i;
        break;
      }
    }
    if (placed === -1) {
      placed = mediaChunksList.length;
      ensureChunk(placed);
    }
    mediaChunksList[placed][key] = val;
    chunkSizes[placed] += entryBytes;
    nextKeyToChunk[key] = placed;
  }

  // Drop trailing empty chunks if items were deleted
  while (
    mediaChunksList.length > 0 &&
    Object.keys(mediaChunksList[mediaChunksList.length - 1]).length === 0
  ) {
    mediaChunksList.pop();
  }

  // Strictly guarantee <= MAX_MEDIA_CHUNK_DOCS (matches firestore.rules ^media_[0-9]{1,2}$)
  while (mediaChunksList.length > MAX_MEDIA_CHUNK_DOCS) {
    const overflow = mediaChunksList.pop()!;
    chunkSizes.pop();
    for (const [k, v] of Object.entries(overflow)) {
      let bestIdx = 0;
      for (let i = 1; i < chunkSizes.length; i += 1) {
        if (chunkSizes[i] < chunkSizes[bestIdx]) bestIdx = i;
      }
      mediaChunksList[bestIdx][k] = v;
      chunkSizes[bestIdx] += k.length + v.length + 8;
      nextKeyToChunk[k] = bestIdx;
    }
  }

  const mediaChunkVersions: Record<string, string> = {};
  let totalMediaBytes = 0;
  const serializedChunks: string[] = [];

  for (let i = 0; i < mediaChunksList.length; i += 1) {
    const json = JSON.stringify(mediaChunksList[i]);
    serializedChunks.push(json);
    totalMediaBytes += json.length;
    mediaChunkVersions[String(i)] = computeSimpleHash(json);
  }

  const mediaVersion =
    mediaChunksList.length > 0
      ? computeSimpleHash(
          Object.keys(mediaChunkVersions)
            .sort()
            .map((k) => `${k}:${mediaChunkVersions[k]}`)
            .join('|')
        )
      : '';

  const payloadJson = JSON.stringify({
    locations,
    categories,
    publicRiders,
    settings,
    branding,
    shops,
    products,
    heroSlides,
    ...(Object.keys(mediaAliases).length > 0 ? { mediaAliases } : {}),
  });

  const riderPayloadJson = JSON.stringify({
    locations,
    settings,
    branding,
  });

  // Guard Firestore 1 MiB document size cap safely
  if (payloadJson.length > 900_000) {
    throw new Error('ক্যাটালগ ডেটার সাইজ ৯০০ KB সীমা ছাড়িয়ে গেছে। অপ্রয়োজনীয় বা নিষ্ক্রিয় পণ্য/বিবরণ ছোট করুন।');
  }

  // Write ONLY media chunks whose hash changed (saves writes AND keeps updates fast!)
  const prevHashes = prevLayout?.chunkHashes || {};
  for (let i = 0; i < serializedChunks.length; i += 1) {
    const key = String(i);
    if (prevHashes[key] === mediaChunkVersions[key]) continue;
    await setDoc(doc(db, CATALOG_META_COLLECTION, `media_${i}`), {
      imagesJson: serializedChunks[i],
      updatedAt: serverTimestamp(),
    });
  }

  // Write main customer & rider compact single-doc bundles
  await Promise.all([
    setDoc(doc(db, CATALOG_META_COLLECTION, CATALOG_BUNDLE_DOC_ID), {
      version: nextVersion,
      mediaVersion,
      mediaChunks: serializedChunks.length,
      mediaChunkVersions,
      payloadJson,
      updatedAt: serverTimestamp(),
    }),
    setDoc(doc(db, CATALOG_META_COLLECTION, RIDER_BUNDLE_DOC_ID), {
      version: nextVersion,
      payloadJson: riderPayloadJson,
      updatedAt: serverTimestamp(),
    }),
  ]);

  // Write version marker last so clients see consistent bundles immediately
  await setDoc(doc(db, CATALOG_META_COLLECTION, CATALOG_VERSION_DOC_ID), {
    version: nextVersion,
    updatedAt: serverTimestamp(),
  });

  // Clean up only previously existing trailing chunks instead of issuing 90 blind deletes
  const cleanUpTo = Math.min(
    MAX_MEDIA_CHUNKS_TO_CLEAN,
    Math.max(Number(prevLayout?.prevChunkCount) || 16, serializedChunks.length)
  );
  for (let i = serializedChunks.length; i < cleanUpTo; i += 1) {
    await deleteDoc(doc(db, CATALOG_META_COLLECTION, `media_${i}`)).catch(() => {});
  }

  await idbSet(IDB_ADMIN_MEDIA_LAYOUT_KEY, {
    keyToChunk: nextKeyToChunk,
    chunkHashes: mediaChunkVersions,
    prevChunkCount: serializedChunks.length,
  });

  return {
    version: nextVersion,
    bundleBytes: payloadJson.length,
    riderBundleBytes: riderPayloadJson.length,
    mediaChunks: serializedChunks.length,
    mediaBytes: totalMediaBytes,
  };
}
