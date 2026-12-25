import {
  collection,
  deleteDoc,
  doc,
  Firestore,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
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

export const CATALOG_META_COLLECTION = 'catalogMeta';
export const CATALOG_VERSION_DOC_ID = 'version';
export const CATALOG_BUNDLE_DOC_ID = 'bundle';
export const RIDER_BUNDLE_DOC_ID = 'riderBundle';

const MAX_MEDIA_CHUNK_BYTES = 350_000; // Safely below Firestore's 1 MiB doc limit
const MAX_MEDIA_CHUNKS_TO_CLEAN = 12;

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

export interface CatalogBundleData {
  version: number;
  mediaVersion: string;
  mediaChunks: number;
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
      payloadJson?: string;
    };
    if (!data?.payloadJson || typeof data.payloadJson !== 'string') return null;
    const parsed = JSON.parse(data.payloadJson) as Partial<CatalogBundleData>;
    return {
      version: typeof data.version === 'number' ? data.version : 1,
      mediaVersion: typeof data.mediaVersion === 'string' ? data.mediaVersion : '',
      mediaChunks: typeof data.mediaChunks === 'number' ? data.mediaChunks : 0,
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
 * Downloads chunked legacy base64 image maps ONLY when mediaVersion changes.
 * Once saved to IndexedDB on the user's device, returning visits spend 0 reads on images.
 */
export async function fetchCatalogMediaMap(
  db: Firestore,
  chunkCount: number
): Promise<Record<string, string>> {
  const merged: Record<string, string> = {};
  if (!chunkCount || chunkCount <= 0) return merged;
  const count = Math.min(MAX_MEDIA_CHUNKS_TO_CLEAN, Math.max(0, Math.floor(chunkCount)));
  const snaps = await Promise.all(
    Array.from({ length: count }, (_, idx) =>
      getDoc(doc(db, CATALOG_META_COLLECTION, `media_${idx}`)).catch(() => null)
    )
  );
  for (const snap of snaps) {
    if (!snap || !snap.exists()) continue;
    const raw = snap.data()?.imagesJson;
    if (typeof raw !== 'string') continue;
    try {
      const part = JSON.parse(raw) as Record<string, string>;
      Object.assign(merged, part);
    } catch {
      // Ignore malformed chunk
    }
  }
  return merged;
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
  const shops = bundle.shops.map((s) => {
    const img = mediaMap[`shop:${s.shopId}`];
    return img ? { ...s, imageUrl: img } : s;
  });
  const products = bundle.products.map((p) => {
    const mainImg = mediaMap[`prod:${p.productId}`];
    const nextVariants = Array.isArray(p.variants)
      ? p.variants.map((v, idx) => {
          const vImg = mediaMap[`var:${p.productId}:${idx}`];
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
    const img = mediaMap[`slide:${sl.slideId}`];
    return img ? { ...sl, imageUrl: img } : sl;
  });
  const branding: PortalBranding | undefined = bundle.branding
    ? {
        ...bundle.branding,
        customerLogoUrl: mediaMap['logo:customer'] || bundle.branding.customerLogoUrl || '',
        riderLogoUrl: mediaMap['logo:rider'] || bundle.branding.riderLogoUrl || '',
        adminLogoUrl: mediaMap['logo:admin'] || bundle.branding.adminLogoUrl || '',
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
export async function publishCatalogBundle(
  db: Firestore,
  preload?: PublishBundlePreload
): Promise<PublishBundleResult> {
  const [locSnap, catSnap, riderSnap, settingsSnap, brandingSnap, shopSnap, prodSnap, slideSnap, verSnap] =
    await Promise.all([
      preload?.locations
        ? Promise.resolve(null)
        : getDocs(query(collection(db, 'locations'), where('isActive', '==', true), limit(150))),
      preload?.categories
        ? Promise.resolve(null)
        : getDocs(query(collection(db, 'categories'), where('isActive', '==', true), limit(50))),
      preload?.publicRiders
        ? Promise.resolve(null)
        : getDocs(query(collection(db, 'publicRiders'), where('approvalStatus', '==', 'approved'), limit(40))),
      preload?.settings
        ? Promise.resolve(null)
        : getDoc(doc(db, 'platformSettings', 'global')).catch(() => null),
      preload?.branding
        ? Promise.resolve(null)
        : getDoc(doc(db, 'portalBranding', 'global')).catch(() => null),
      preload?.shops
        ? Promise.resolve(null)
        : getDocs(query(collection(db, 'shops'), where('isActive', '==', true), limit(80))),
      preload?.products
        ? Promise.resolve(null)
        : getDocs(query(collection(db, 'products'), where('isActive', '==', true), limit(150))),
      preload?.heroSlides
        ? Promise.resolve(null)
        : getDocs(query(collection(db, 'heroSlides'), where('isActive', '==', true), limit(12))).catch(() => null),
      getDoc(doc(db, CATALOG_META_COLLECTION, CATALOG_VERSION_DOC_ID)).catch(() => null),
    ]);

  const prevVersion =
    verSnap && verSnap.exists() && typeof verSnap.data()?.version === 'number'
      ? Number(verSnap.data().version)
      : 0;
  const nextVersion = prevVersion + 1;

  const mediaEntries: Record<string, string> = {};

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
    const custLogo = isInlineDataImage(rawBranding.customerLogoUrl) ? (mediaEntries['logo:customer'] = rawBranding.customerLogoUrl, '') : (rawBranding.customerLogoUrl || '');
    const riderLogo = isInlineDataImage(rawBranding.riderLogoUrl) ? (mediaEntries['logo:rider'] = rawBranding.riderLogoUrl, '') : (rawBranding.riderLogoUrl || '');
    const adminLogo = isInlineDataImage(rawBranding.adminLogoUrl) ? (mediaEntries['logo:admin'] = rawBranding.adminLogoUrl, '') : (rawBranding.adminLogoUrl || '');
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
    : (shopSnap ? shopSnap.docs.map((d) => d.data() as Shop) : []);
  const shops = rawShops.map((orig) => {
    const s = stripTimestamps(orig as unknown as Record<string, unknown>) as unknown as Shop;
    if (isInlineDataImage(s.imageUrl)) {
      mediaEntries[`shop:${s.shopId}`] = s.imageUrl;
      return { ...s, imageUrl: '' };
    }
    return s;
  });

  const rawProducts = preload?.products
    ? preload.products.filter((p) => p.isActive)
    : (prodSnap ? prodSnap.docs.map((d) => d.data() as Product) : []);
  const products = rawProducts.map((orig) => {
    const p = stripTimestamps(orig as unknown as Record<string, unknown>) as unknown as Product;
    let nextImg = p.imageUrl;
    if (isInlineDataImage(p.imageUrl)) {
      mediaEntries[`prod:${p.productId}`] = p.imageUrl;
      nextImg = '';
    }
    const nextVariants = Array.isArray(p.variants)
      ? p.variants.map((v, idx) => {
          if (isInlineDataImage(v.imageUrl)) {
            mediaEntries[`var:${p.productId}:${idx}`] = v.imageUrl;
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
    : (slideSnap ? slideSnap.docs.map((d) => d.data() as HeroSlide) : []);
  const heroSlides = rawSlides
    .map((orig) => {
      const sl = stripTimestamps(orig as unknown as Record<string, unknown>) as unknown as HeroSlide;
      if (isInlineDataImage(sl.imageUrl)) {
        mediaEntries[`slide:${sl.slideId}`] = sl.imageUrl;
        return { ...sl, imageUrl: '' };
      }
      return sl;
    })
    .sort(
      (a, b) =>
        (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0) ||
        a.slideId.localeCompare(b.slideId)
    );

  // Pack legacy inline base64 images into <= 350 KB chunks
  const mediaChunksList: Array<Record<string, string>> = [];
  let currentChunk: Record<string, string> = {};
  let currentBytes = 2;
  let totalMediaBytes = 0;

  for (const key of Object.keys(mediaEntries).sort()) {
    const val = mediaEntries[key];
    const entryBytes = key.length + val.length + 8;
    totalMediaBytes += entryBytes;
    if (currentBytes + entryBytes > MAX_MEDIA_CHUNK_BYTES && Object.keys(currentChunk).length > 0) {
      mediaChunksList.push(currentChunk);
      currentChunk = {};
      currentBytes = 2;
    }
    currentChunk[key] = val;
    currentBytes += entryBytes;
  }
  if (Object.keys(currentChunk).length > 0) {
    mediaChunksList.push(currentChunk);
  }

  const mediaVersion =
    mediaChunksList.length > 0
      ? computeSimpleHash(
          Object.keys(mediaEntries)
            .sort()
            .map((k) => `${k}:${mediaEntries[k].length}`)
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
  });

  const riderPayloadJson = JSON.stringify({
    locations,
    settings,
    branding,
  });

  // Guard Firestore 1 MiB document size cap safely
  if (payloadJson.length > 900_000) {
    throw new Error('Catalog text bundle exceeds 900 KB limit. Trim inactive or oversized descriptions.');
  }

  // Write media chunks first so customers reading the new bundle always find matching chunks
  for (let i = 0; i < mediaChunksList.length; i += 1) {
    await setDoc(doc(db, CATALOG_META_COLLECTION, `media_${i}`), {
      imagesJson: JSON.stringify(mediaChunksList[i]),
      updatedAt: serverTimestamp(),
    });
  }

  // Write main customer & rider compact single-doc bundles
  await Promise.all([
    setDoc(doc(db, CATALOG_META_COLLECTION, CATALOG_BUNDLE_DOC_ID), {
      version: nextVersion,
      mediaVersion,
      mediaChunks: mediaChunksList.length,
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

  // Clean up any leftover old media chunks if images were reduced/migrated to URLs
  for (let i = mediaChunksList.length; i < MAX_MEDIA_CHUNKS_TO_CLEAN; i += 1) {
    await deleteDoc(doc(db, CATALOG_META_COLLECTION, `media_${i}`)).catch(() => {});
  }

  return {
    version: nextVersion,
    bundleBytes: payloadJson.length,
    riderBundleBytes: riderPayloadJson.length,
    mediaChunks: mediaChunksList.length,
    mediaBytes: totalMediaBytes,
  };
}
