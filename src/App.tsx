import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  Bell,
  Bike,
  ClipboardList,
  ExternalLink,
  HelpCircle,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  RefreshCw,
  ShoppingBag,
  Star,
  Store,
  User as UserIcon,
  Wallet,
  X,
} from 'lucide-react';
import {
  AppLang,
  AppNotification,
  CartItem,
  Category,
  HeroSlide,
  LocationNode,
  PlatformSettings,
  PortalBranding,
  PortalView,
  Product,
  PublicRiderDispatch,
  RiderPortalTab,
  SelectedLocationChain,
  Shop,
} from './types';
import { COPY } from './lib/i18n';
import { customerDb as db } from './lib/firebase';
import {
  idbGet,
  idbSet,
} from './lib/catalogCache';
import {
  applyMediaMapToCatalog,
  fetchCatalogBundle,
  fetchCatalogMediaMap,
  fetchRemoteCatalogVersion,
  fetchRiderBundle,
} from './lib/catalogVersion';
import { getLocationLabel, resolveLocationChain } from './lib/locations';
import { DEFAULT_PLATFORM_SETTINGS, normalizeDeliverySettings } from './lib/pricing';
import { getProductVariants, resolveProductForVariant } from './lib/units';
import { AuthProvider, PortalAuthScope, usePortalAuth } from './context/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastProvider, useToast } from './components/Toast';
import { SuperFastLogo } from './components/Logo';
import { NotificationsDrawer } from './components/NotificationsDrawer';
import { NotificationCenterBridge } from './components/NotificationCenterBridge';

const CustomerAuthOnboarding = lazy(() =>
  import('./components/customer/CustomerAuthOnboarding').then((m) => ({
    default: m.CustomerAuthOnboarding,
  }))
);
const CustomerPortal = lazy(() =>
  import('./components/customer/CustomerPortal').then((m) => ({
    default: m.CustomerPortal,
  }))
);
const RiderPortal = lazy(() =>
  import('./components/rider/RiderPortal').then((m) => ({
    default: m.RiderPortal,
  }))
);
const AdminPortal = lazy(() =>
  import('./components/admin/AdminPortal').then((m) => ({
    default: m.AdminPortal,
  }))
);
const StandaloneMemoPage = lazy(() =>
  import('./components/StandaloneMemoPage').then((m) => ({
    default: m.StandaloneMemoPage,
  }))
);
const MasterProductPortal = lazy(() =>
  import('./components/admin/MasterProductPortal').then((m) => ({
    default: m.MasterProductPortal,
  }))
);

const STORAGE_LOCATION_KEY = 'superfast_selected_location_chain';
const STORAGE_CATALOG_META_KEY = 'superfast_catalog_meta_v1';
const STORAGE_CATALOG_ITEMS_KEY = 'superfast_catalog_items_v1';
const STORAGE_HERO_SLIDES_KEY = 'superfast_hero_slides_v1';
const STORAGE_BRANDING_KEY = 'superfast_portal_branding_v1';
const STORAGE_CATALOG_TS_KEY = 'superfast_catalog_fetched_at_v1';
const CATALOG_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7-day permanent fallback cache for returning devices
const CATALOG_VERSION_CHECK_INTERVAL_MS = 2 * 60 * 1000; // 2-min fallback check (live updates arrive instantly via single-doc catalogMeta/version listener)
const IDB_FULL_CATALOG_KEY = 'catalog_full_v3';
const IDB_RIDER_META_KEY = 'catalog_rider_meta_v1';
const IDB_ADMIN_META_KEY = 'admin_meta_v1';
const IDB_MEDIA_CACHE_KEY = 'catalog_media_v2';
const MAX_ITEMS_CACHE_BYTES = 1_800_000;

function readCatalogCacheTimestamp(): number {
  try {
    const raw = localStorage.getItem(STORAGE_CATALOG_TS_KEY);
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : 0;
  } catch {
    return 0;
  }
}

function writeCatalogCacheTimestamp(ts: number): void {
  try {
    localStorage.setItem(STORAGE_CATALOG_TS_KEY, String(ts));
  } catch {
    // Ignore storage errors
  }
}

interface CachedMeta {
  locations: LocationNode[];
  categories: Category[];
  publicRiders: PublicRiderDispatch[];
  settings?: PlatformSettings;
}

interface CachedItems {
  shops: Shop[];
  products: Product[];
}

function readCachedMeta(): CachedMeta | null {
  try {
    const raw = localStorage.getItem(STORAGE_CATALOG_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedMeta>;
    if (!Array.isArray(parsed.locations) || !Array.isArray(parsed.categories)) return null;
    return {
      locations: parsed.locations,
      categories: parsed.categories,
      publicRiders: Array.isArray(parsed.publicRiders) ? parsed.publicRiders : [],
      settings: parsed.settings,
    };
  } catch {
    return null;
  }
}

function readCachedItems(): CachedItems | null {
  try {
    const raw = localStorage.getItem(STORAGE_CATALOG_ITEMS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedItems>;
    if (!Array.isArray(parsed.shops) || !Array.isArray(parsed.products)) return null;
    return { shops: parsed.shops, products: parsed.products };
  } catch {
    return null;
  }
}

function writeCachedMeta(meta: CachedMeta): void {
  try {
    localStorage.setItem(STORAGE_CATALOG_META_KEY, JSON.stringify(meta));
  } catch {
    // Ignore storage quota errors
  }
}

function writeCachedItems(items: CachedItems): void {
  try {
    const encoded = JSON.stringify(items);
    if (encoded.length <= MAX_ITEMS_CACHE_BYTES) {
      localStorage.setItem(STORAGE_CATALOG_ITEMS_KEY, encoded);
    } else {
      localStorage.removeItem(STORAGE_CATALOG_ITEMS_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

function readCachedHeroSlides(): HeroSlide[] {
  try {
    const raw = localStorage.getItem(STORAGE_HERO_SLIDES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as HeroSlide[]) : [];
  } catch {
    return [];
  }
}

function writeCachedHeroSlides(slides: HeroSlide[]): void {
  try {
    const encoded = JSON.stringify(slides);
    if (encoded.length <= MAX_ITEMS_CACHE_BYTES) {
      localStorage.setItem(STORAGE_HERO_SLIDES_KEY, encoded);
    } else {
      localStorage.removeItem(STORAGE_HERO_SLIDES_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

function readCachedBranding(): PortalBranding {
  try {
    const raw = localStorage.getItem(STORAGE_BRANDING_KEY);
    if (!raw) return { brandingId: 'global', showBrandText: true };
    const parsed = JSON.parse(raw) as Partial<PortalBranding>;
    return {
      brandingId: 'global',
      customerLogoUrl: typeof parsed.customerLogoUrl === 'string' ? parsed.customerLogoUrl : '',
      riderLogoUrl: typeof parsed.riderLogoUrl === 'string' ? parsed.riderLogoUrl : '',
      adminLogoUrl: typeof parsed.adminLogoUrl === 'string' ? parsed.adminLogoUrl : '',
      showBrandText: parsed.showBrandText !== false,
    };
  } catch {
    return { brandingId: 'global', showBrandText: true };
  }
}

function writeCachedBranding(branding: PortalBranding): void {
  try {
    localStorage.setItem(STORAGE_BRANDING_KEY, JSON.stringify(branding));
  } catch {
    // Ignore storage quota errors
  }
}

function isValidChainShape(raw: unknown): raw is SelectedLocationChain {
  if (!raw || typeof raw !== 'object') return false;
  const c = raw as Partial<SelectedLocationChain>;
  return (
    typeof c.districtId === 'string' &&
    typeof c.upazilaId === 'string' &&
    typeof c.unionVillageId === 'string' &&
    typeof c.neighborhoodId === 'string' &&
    Boolean(c.districtId && c.upazilaId && c.unionVillageId && c.neighborhoodId)
  );
}

function getPortalFromPath(pathname: string): PortalView {
  const clean = pathname.replace(/\/+$/, '').toLowerCase();
  if (clean === '/rider' || clean.startsWith('/rider/')) return 'rider';
  if (clean === '/admin' || clean.startsWith('/admin/')) return 'admin';
  return 'customer';
}

function getCustomerTabFromLocation(): 'browse' | 'orders' | 'account' {
  if (typeof window === 'undefined') return 'browse';
  const clean = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  if (clean === '/orders') return 'orders';
  if (clean === '/account') return 'account';
  const tabParam = new URLSearchParams(window.location.search).get('tab')?.toLowerCase();
  if (tabParam === 'orders') return 'orders';
  if (tabParam === 'account') return 'account';
  return 'browse';
}

function getPathForPortal(portal: PortalView): string {
  if (portal === 'rider') return '/rider';
  if (portal === 'admin') return '/admin';
  return '/';
}

function SuperFastShell() {
  const [portal, setPortalState] = useState<PortalView>(() =>
    typeof window !== 'undefined' ? getPortalFromPath(window.location.pathname) : 'customer'
  );

  const setPortal = useCallback((next: PortalView) => {
    setPortalState(next);
    if (typeof window !== 'undefined') {
      const targetPath = getPathForPortal(next);
      if (window.location.pathname !== targetPath) {
        window.history.pushState({ portal: next }, '', targetPath);
      }
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      setPortalState(getPortalFromPath(window.location.pathname));
      setCustomerTabState(getCustomerTabFromLocation());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const customerAuthState = usePortalAuth('customer');
  const activeAuth = usePortalAuth(portal);
  const { user, profile, authReady, setProfileState, updateLanguagePreference } = customerAuthState;
  const [lang, setLang] = useState<AppLang>(() => {
    try {
      return localStorage.getItem('superfast_lang') === 'en' ? 'en' : 'bn';
    } catch {
      return 'bn';
    }
  });

  // Strictly Firestore-backed state hydrated with localStorage cache for instant first paint
  const [cachedMeta] = useState<CachedMeta | null>(() => readCachedMeta());
  const [cachedItems] = useState<CachedItems | null>(() => readCachedItems());
  const [locations, setLocations] = useState<LocationNode[]>(() => cachedMeta?.locations ?? []);
  const [locationsLoading, setLocationsLoading] = useState<boolean>(
    () => !(cachedMeta && cachedMeta.locations.length > 0)
  );
  const [categories, setCategories] = useState<Category[]>(() => cachedMeta?.categories ?? []);
  const [shops, setShops] = useState<Shop[]>(() => cachedItems?.shops ?? []);
  const [products, setProducts] = useState<Product[]>(() => cachedItems?.products ?? []);
  const [heroSlides, setHeroSlides] = useState<HeroSlide[]>(() => readCachedHeroSlides());
  const [portalBranding, setPortalBranding] = useState<PortalBranding>(() => readCachedBranding());
  const [publicRiders, setPublicRiders] = useState<PublicRiderDispatch[]>(
    () => cachedMeta?.publicRiders ?? []
  );
  const [settings, setSettings] = useState<PlatformSettings>(
    () => normalizeDeliverySettings(cachedMeta?.settings ?? DEFAULT_PLATFORM_SETTINGS)
  );

  const [selectedLocation, setSelectedLocation] = useState<SelectedLocationChain | null>(null);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [customerTab, setCustomerTabState] = useState<'browse' | 'orders' | 'account'>(() =>
    getCustomerTabFromLocation()
  );
  const setCustomerTab = useCallback((tab: 'browse' | 'orders' | 'account') => {
    setCustomerTabState(tab);
    if (typeof window !== 'undefined' && getPortalFromPath(window.location.pathname) === 'customer') {
      const nextUrl = tab === 'browse' ? '/' : `/?tab=${tab}`;
      if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
        window.history.pushState({ portal: 'customer', tab }, '', nextUrl);
      }
    }
  }, []);
  const [notifOpen, setNotifOpen] = useState(false);
  const [customerMenuOpen, setCustomerMenuOpen] = useState(false);
  const [riderMenuOpen, setRiderMenuOpen] = useState(false);
  const [riderTab, setRiderTabState] = useState<RiderPortalTab>(() => {
    if (typeof window === 'undefined') return 'dashboard';
    const p = new URLSearchParams(window.location.search).get('tab');
    if (
      p === 'dashboard' ||
      p === 'active' ||
      p === 'history' ||
      p === 'earnings' ||
      p === 'payoutHistory' ||
      p === 'account' ||
      p === 'reviews' ||
      p === 'requests'
    ) {
      return p;
    }
    return 'dashboard';
  });
  const setRiderTab = useCallback((tab: RiderPortalTab) => {
    setRiderTabState(tab);
    if (typeof window !== 'undefined' && getPortalFromPath(window.location.pathname) === 'rider') {
      const nextUrl = tab === 'dashboard' ? '/rider' : `/rider?tab=${tab}`;
      if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
        window.history.pushState({ portal: 'rider', tab }, '', nextUrl);
      }
    }
  }, []);
  const [refreshingCatalog, setRefreshingCatalog] = useState(false);
  const [requestedAuthMode, setRequestedAuthMode] = useState<'register' | 'signin' | null>(null);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [focusRiderOrderId, setFocusRiderOrderId] = useState<string | null>(null);
  const { notify } = useToast();

  const prevPortalRef = useRef<PortalView>(portal);
  const lastCatalogFetchRef = useRef<number>(0);
  const currentCatalogVersionRef = useRef<number | null>(null);
  const loadingCatalogVersionRef = useRef<number | null>(null);
  const inFlightCatalogPortalRef = useRef<PortalView | null>(null);

  const t = COPY[lang];

  const loadCatalog = useCallback(async (
    isCancelled: () => boolean,
    targetPortal: PortalView = 'customer',
    knownVersion?: number | null
  ) => {
    // Admin portal manages its own per-tab IndexedDB-cached collections — never double-fetch the public catalog!
    if (targetPortal === 'admin') {
      try {
        const [settingsSnap, brandingSnap] = await Promise.all([
          getDoc(doc(db, 'platformSettings', 'global')).catch(() => null),
          getDoc(doc(db, 'portalBranding', 'global')).catch(() => null),
        ]);
        if (isCancelled()) return;
        const nextSettings = settingsSnap && settingsSnap.exists()
          ? normalizeDeliverySettings(settingsSnap.data() as PlatformSettings)
          : undefined;
        if (nextSettings) setSettings(nextSettings);
        let nextBranding: PortalBranding | undefined;
        if (brandingSnap && brandingSnap.exists()) {
          const data = brandingSnap.data() as Partial<PortalBranding>;
          nextBranding = {
            brandingId: 'global',
            customerLogoUrl: data.customerLogoUrl || '',
            riderLogoUrl: data.riderLogoUrl || '',
            adminLogoUrl: data.adminLogoUrl || '',
            showBrandText: data.showBrandText !== false,
          };
          setPortalBranding(nextBranding);
          writeCachedBranding(nextBranding);
        }
        await idbSet(IDB_ADMIN_META_KEY, {
          ts: Date.now(),
          settings: nextSettings,
          branding: nextBranding,
        });
      } finally {
        if (!isCancelled()) setLocationsLoading(false);
      }
      return;
    }

    // Rider portal: try 1-doc compact catalogMeta/riderBundle first (~1-2 read units total!)
    if (targetPortal === 'rider') {
      try {
        const riderBundle = await fetchRiderBundle(db);
        if (isCancelled()) return;
        if (riderBundle) {
          const safeRiderSettings = riderBundle.settings
            ? normalizeDeliverySettings(riderBundle.settings)
            : undefined;
          let resolvedBranding = riderBundle.branding;
          if (!resolvedBranding?.riderLogoUrl) {
            const brandingSnap = await getDoc(doc(db, 'portalBranding', 'global')).catch(() => null);
            if (!isCancelled() && brandingSnap && brandingSnap.exists()) {
              const data = brandingSnap.data() as Partial<PortalBranding>;
              resolvedBranding = {
                brandingId: 'global',
                customerLogoUrl: data.customerLogoUrl || '',
                riderLogoUrl: data.riderLogoUrl || '',
                adminLogoUrl: data.adminLogoUrl || '',
                showBrandText: data.showBrandText !== false,
              };
            }
          }
          if (isCancelled()) return;
          setLocations(riderBundle.locations);
          if (safeRiderSettings) setSettings(safeRiderSettings);
          if (resolvedBranding) {
            setPortalBranding(resolvedBranding);
            writeCachedBranding(resolvedBranding);
          }
          const nowTs = Date.now();
          lastCatalogFetchRef.current = nowTs;
          currentCatalogVersionRef.current = riderBundle.version;
          await idbSet(IDB_RIDER_META_KEY, {
            ts: nowTs,
            checkedAt: nowTs,
            catalogVersion: riderBundle.version,
            locations: riderBundle.locations,
            settings: safeRiderSettings,
            branding: resolvedBranding,
          });
          return;
        }
        // Fallback when Admin has not published riderBundle yet
        const resolvedVersion =
          knownVersion !== undefined ? knownVersion : await fetchRemoteCatalogVersion(db);
        const [locSnap, settingsSnap, brandingSnap] = await Promise.all([
          getDocs(query(collection(db, 'locations'), where('isActive', '==', true), limit(150))),
          getDoc(doc(db, 'platformSettings', 'global')).catch(() => null),
          getDoc(doc(db, 'portalBranding', 'global')).catch(() => null),
        ]);
        if (isCancelled()) return;
        const nextLocations = locSnap.docs.map((d) => d.data() as LocationNode);
        const nextSettings = settingsSnap && settingsSnap.exists()
          ? normalizeDeliverySettings(settingsSnap.data() as PlatformSettings)
          : undefined;
        let nextBranding: PortalBranding | undefined;
        setLocations(nextLocations);
        if (nextSettings) setSettings(nextSettings);
        if (brandingSnap && brandingSnap.exists()) {
          const data = brandingSnap.data() as Partial<PortalBranding>;
          nextBranding = {
            brandingId: 'global',
            customerLogoUrl: data.customerLogoUrl || '',
            riderLogoUrl: data.riderLogoUrl || '',
            adminLogoUrl: data.adminLogoUrl || '',
            showBrandText: data.showBrandText !== false,
          };
          setPortalBranding(nextBranding);
          writeCachedBranding(nextBranding);
        }
        const nowTs = Date.now();
        lastCatalogFetchRef.current = nowTs;
        if (resolvedVersion !== null) currentCatalogVersionRef.current = resolvedVersion;
        await idbSet(IDB_RIDER_META_KEY, {
          ts: nowTs,
          checkedAt: nowTs,
          catalogVersion: resolvedVersion,
          locations: nextLocations,
          settings: nextSettings,
          branding: nextBranding,
        });
      } catch (err) {
        console.warn('Firestore rider meta fetch error:', err);
      } finally {
        if (!isCancelled()) setLocationsLoading(false);
      }
      return;
    }

    // Customer portal: try 1-doc compact catalogMeta/bundle FIRST (1 doc read instead of 484!)
    inFlightCatalogPortalRef.current = 'customer';
    try {
      const bundle = await fetchCatalogBundle(db);
      if (isCancelled()) return;
      if (bundle) {
        let mediaMap: Record<string, string> = {};
        let mediaIncomplete = false;
        if (bundle.mediaChunks > 0) {
          const cachedMedia = await idbGet<{
            mediaVersion?: string;
            map?: Record<string, string>;
            chunkVersions?: Record<string, string>;
            chunksData?: Record<string, Record<string, string>>;
          }>(IDB_MEDIA_CACHE_KEY);
          if (cachedMedia && cachedMedia.mediaVersion === bundle.mediaVersion && cachedMedia.map) {
            mediaMap = cachedMedia.map;
          } else {
            const synced = await fetchCatalogMediaMap(db, bundle.mediaChunks, {
              remoteChunkVersions: bundle.mediaChunkVersions,
              cachedChunkVersions: cachedMedia?.chunkVersions,
              cachedChunksData: cachedMedia?.chunksData,
            });
            mediaMap = synced.map;
            mediaIncomplete = synced.missingChunks > 0;
            if (!mediaIncomplete) {
              await idbSet(IDB_MEDIA_CACHE_KEY, {
                mediaVersion: bundle.mediaVersion,
                map: synced.map,
                chunkVersions: synced.chunkVersions,
                chunksData: synced.chunksData,
              });
            }
          }
        }
        if (isCancelled()) return;
        const hydrated = applyMediaMapToCatalog(bundle, mediaMap);
        let finalShops = hydrated.shops;
        let finalProducts = hydrated.products;
        let finalSlides = hydrated.heroSlides;
        let finalBranding = hydrated.branding;

        // Self-healing fallback: if any banner, logo, shop, or product image is still empty
        // (e.g. a media chunk was missing or failed after clearing app cache), fetch those
        // live docs directly from Firestore so images NEVER disappear!
        const missingBrandingLogo =
          !finalBranding?.customerLogoUrl &&
          !finalBranding?.riderLogoUrl &&
          !finalBranding?.adminLogoUrl;
        const missingSlideImages = finalSlides.some((sl) => !sl.imageUrl?.trim());
        const missingShopImages = finalShops.some((s) => !s.imageUrl?.trim());
        const missingProductImages = finalProducts.some(
          (p) =>
            !p.imageUrl?.trim() ||
            (Array.isArray(p.variants) && p.variants.some((v) => !v.imageUrl?.trim()))
        );

        let fallbackFailed = false;
        if (
          mediaIncomplete ||
          missingBrandingLogo ||
          missingSlideImages ||
          missingShopImages ||
          missingProductImages
        ) {
          const [brandingFb, slidesFb, shopsFb, prodsFb] = await Promise.all([
            missingBrandingLogo
              ? getDoc(doc(db, 'portalBranding', 'global')).catch(() => {
                  fallbackFailed = true;
                  return null;
                })
              : Promise.resolve(null),
            missingSlideImages
              ? getDocs(query(collection(db, 'heroSlides'), where('isActive', '==', true), limit(12))).catch(() => {
                  fallbackFailed = true;
                  return null;
                })
              : Promise.resolve(null),
            missingShopImages
              ? getDocs(query(collection(db, 'shops'), where('isActive', '==', true), limit(200))).catch(() => {
                  fallbackFailed = true;
                  return null;
                })
              : Promise.resolve(null),
            missingProductImages
              ? getDocs(query(collection(db, 'products'), where('isActive', '==', true), limit(500))).catch(() => {
                  fallbackFailed = true;
                  return null;
                })
              : Promise.resolve(null),
          ]);
          if (isCancelled()) return;
          if (brandingFb && brandingFb.exists()) {
            const data = brandingFb.data() as Partial<PortalBranding>;
            finalBranding = {
              brandingId: 'global',
              customerLogoUrl: data.customerLogoUrl || finalBranding?.customerLogoUrl || '',
              riderLogoUrl: data.riderLogoUrl || finalBranding?.riderLogoUrl || '',
              adminLogoUrl: data.adminLogoUrl || finalBranding?.adminLogoUrl || '',
              showBrandText: data.showBrandText !== false,
            };
          }
          if (slidesFb && !slidesFb.empty) {
            finalSlides = slidesFb.docs
              .map((d) => d.data() as HeroSlide)
              .sort(
                (a, b) =>
                  (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0) ||
                  a.slideId.localeCompare(b.slideId)
              );
          }
          if (shopsFb && !shopsFb.empty) {
            finalShops = shopsFb.docs.map((d) => d.data() as Shop);
          }
          if (prodsFb && !prodsFb.empty) {
            finalProducts = prodsFb.docs.map((d) => d.data() as Product);
          }
        }

        const safeBundleSettings = bundle.settings
          ? normalizeDeliverySettings(bundle.settings)
          : undefined;
        setLocations(bundle.locations);
        setCategories(bundle.categories);
        setPublicRiders(bundle.publicRiders);
        if (safeBundleSettings) setSettings(safeBundleSettings);
        if (finalBranding) {
          setPortalBranding(finalBranding);
          writeCachedBranding(finalBranding);
        }
        setShops(finalShops);
        setProducts(finalProducts);
        setHeroSlides(finalSlides);
        setLocationsLoading(false);
        writeCachedMeta({
          locations: bundle.locations,
          categories: bundle.categories,
          publicRiders: bundle.publicRiders,
          settings: safeBundleSettings,
        });
        const savedAt = Date.now();
        lastCatalogFetchRef.current = savedAt;
        // Only lock in catalogVersion when all media resolved cleanly so a retry happens otherwise
        if (!mediaIncomplete && !fallbackFailed) {
          currentCatalogVersionRef.current = bundle.version;
          writeCatalogCacheTimestamp(savedAt);
          await idbSet(IDB_FULL_CATALOG_KEY, {
            ts: savedAt,
            checkedAt: savedAt,
            catalogVersion: bundle.version,
            locations: bundle.locations,
            categories: bundle.categories,
            publicRiders: bundle.publicRiders,
            settings: safeBundleSettings,
            branding: finalBranding,
            shops: finalShops,
            products: finalProducts,
            heroSlides: finalSlides,
          });
        }
        return;
      }
    } finally {
      if (inFlightCatalogPortalRef.current === 'customer') {
        inFlightCatalogPortalRef.current = null;
      }
    }

    // Fallback when Admin hasn't published catalogMeta/bundle yet
    const resolvedVersion =
      knownVersion !== undefined ? knownVersion : await fetchRemoteCatalogVersion(db);
    const now = Date.now();
    lastCatalogFetchRef.current = now;
    writeCatalogCacheTimestamp(now);

    let nextLocations: LocationNode[] = [];
    let nextCategories: Category[] = [];
    let nextRiders: PublicRiderDispatch[] = [];
    let nextSettings: PlatformSettings | undefined;
    let nextBranding: PortalBranding | undefined;
    let nextShops: Shop[] = [];
    let nextProducts: Product[] = [];
    let sortedSlides: HeroSlide[] | undefined;

    // Tier 1: tiny critical metadata (locations, categories, settings) resolves fast
    const metaPromise = Promise.all([
      getDocs(query(collection(db, 'locations'), where('isActive', '==', true), limit(150))),
      getDocs(query(collection(db, 'categories'), where('isActive', '==', true), limit(50))),
      getDoc(doc(db, 'platformSettings', 'global')),
      getDocs(
        query(
          collection(db, 'publicRiders'),
          where('approvalStatus', '==', 'approved'),
          limit(40)
        )
      ),
      getDoc(doc(db, 'portalBranding', 'global')).catch(() => null),
    ])
      .then(([locSnap, catSnap, settingsSnap, riderSnap, brandingSnap]) => {
        if (isCancelled()) return;
        nextLocations = locSnap.docs.map((d) => d.data() as LocationNode);
        nextCategories = catSnap.docs.map((d) => d.data() as Category);
        nextRiders = riderSnap.docs.map((d) => d.data() as PublicRiderDispatch);
        nextSettings = settingsSnap.exists()
          ? normalizeDeliverySettings(settingsSnap.data() as PlatformSettings)
          : undefined;
        setLocations(nextLocations);
        setCategories(nextCategories);
        setPublicRiders(nextRiders);
        if (nextSettings) setSettings(nextSettings);
        if (brandingSnap && brandingSnap.exists()) {
          const data = brandingSnap.data() as Partial<PortalBranding>;
          nextBranding = {
            brandingId: 'global',
            customerLogoUrl: data.customerLogoUrl || '',
            riderLogoUrl: data.riderLogoUrl || '',
            adminLogoUrl: data.adminLogoUrl || '',
            showBrandText: data.showBrandText !== false,
          };
          setPortalBranding(nextBranding);
          writeCachedBranding(nextBranding);
        }
        // Keep a tiny copy in localStorage without risking quota failure from images
        writeCachedMeta({
          locations: nextLocations,
          categories: nextCategories,
          publicRiders: nextRiders,
          settings: nextSettings,
        });
      })
      .catch((err) => {
        console.warn('Firestore metadata fetch error:', err);
      })
      .finally(() => {
        if (!isCancelled()) setLocationsLoading(false);
      });

    // Tier 2: heavier catalog docs (shops & products may contain images) load in parallel
    const itemsPromise = Promise.all([
      getDocs(query(collection(db, 'shops'), where('isActive', '==', true), limit(200))),
      getDocs(query(collection(db, 'products'), where('isActive', '==', true), limit(500))),
      getDocs(query(collection(db, 'heroSlides'), where('isActive', '==', true), limit(20))).catch(
        () => null
      ),
    ])
      .then(([shopSnap, prodSnap, slideSnap]) => {
        if (isCancelled()) return;
        nextShops = shopSnap.docs.map((d) => d.data() as Shop);
        nextProducts = prodSnap.docs.map((d) => d.data() as Product);
        setShops(nextShops);
        setProducts(nextProducts);
        // Remove legacy huge localStorage blobs so 5MB quota never blocks small caches
        try {
          localStorage.removeItem(STORAGE_CATALOG_ITEMS_KEY);
          localStorage.removeItem(STORAGE_HERO_SLIDES_KEY);
        } catch {
          // Ignore storage error
        }
        sortedSlides = slideSnap
          ? slideSnap.docs
              .map((d) => d.data() as HeroSlide)
              .sort(
                (a, b) =>
                  (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0) ||
                  a.slideId.localeCompare(b.slideId)
              )
          : undefined;
        if (sortedSlides) {
          setHeroSlides(sortedSlides);
        }
      })
      .catch((err) => {
        console.warn('Firestore catalog items fetch error:', err);
      });

    await Promise.all([metaPromise, itemsPromise]);
    if (isCancelled()) return;

    // Persist the COMPLETE catalog snapshot (meta + items + version + ts) inside high-quota IndexedDB
    const savedAt = Date.now();
    if (resolvedVersion !== null) currentCatalogVersionRef.current = resolvedVersion;
    await idbSet(IDB_FULL_CATALOG_KEY, {
      ts: savedAt,
      checkedAt: savedAt,
      catalogVersion: resolvedVersion,
      locations: nextLocations,
      categories: nextCategories,
      publicRiders: nextRiders,
      settings: nextSettings,
      branding: nextBranding,
      shops: nextShops,
      products: nextProducts,
      heroSlides: sortedSlides,
    });
  }, []);

  // Hydrate immediately from high-quota IndexedDB (zero buffering, zero 5MB localStorage quota drops).
  // Re-verify via ONE tiny catalogMeta/version read (<1 KB = 1 read unit) at most once per hour.
  // If Admin hasn't changed anything, skip all 8 collection fetches completely!
  useEffect(() => {
    let active = true;
    const bootstrapCatalog = async () => {
      const now = Date.now();

      if (portal === 'admin') {
        const cachedAdmin = await idbGet<{
          ts: number;
          branding?: PortalBranding;
          settings?: PlatformSettings;
        }>(IDB_ADMIN_META_KEY);
        const cachedFull =
          !cachedAdmin
            ? await idbGet<{
                ts: number;
                branding?: PortalBranding;
                settings?: PlatformSettings;
              }>(IDB_FULL_CATALOG_KEY)
            : null;
        if (!active) return;
        const hit = cachedAdmin || cachedFull;
        if (hit?.settings) setSettings(normalizeDeliverySettings(hit.settings));
        if (hit?.branding) setPortalBranding(hit.branding);
        setLocationsLoading(false);
        if (hit && now - Number(hit.ts || 0) < CATALOG_VERSION_CHECK_INTERVAL_MS) {
          return;
        }
        void loadCatalog(() => !active, 'admin');
        return;
      }

      if (portal === 'rider') {
        const cachedRiderMeta = await idbGet<{
          ts: number;
          checkedAt?: number;
          catalogVersion?: number | null;
          locations?: LocationNode[];
          settings?: PlatformSettings;
          branding?: PortalBranding;
        }>(IDB_RIDER_META_KEY);
        const cachedFull =
          !cachedRiderMeta
            ? await idbGet<{
                ts: number;
                checkedAt?: number;
                catalogVersion?: number | null;
                locations?: LocationNode[];
                settings?: PlatformSettings;
                branding?: PortalBranding;
              }>(IDB_FULL_CATALOG_KEY)
            : null;
        if (!active) return;
        const hit = cachedRiderMeta || cachedFull;
        if (hit) {
          if (Array.isArray(hit.locations) && hit.locations.length > 0) {
            setLocations(hit.locations);
            setLocationsLoading(false);
          }
          if (hit.settings) setSettings(normalizeDeliverySettings(hit.settings));
          if (hit.branding) setPortalBranding(hit.branding);
          if (typeof hit.catalogVersion === 'number') {
            currentCatalogVersionRef.current = hit.catalogVersion;
          }
          const lastCheck = Number(hit.checkedAt || hit.ts || 0);
          if (hit.branding?.riderLogoUrl && now - lastCheck < CATALOG_VERSION_CHECK_INTERVAL_MS) {
            lastCatalogFetchRef.current = lastCheck;
            return;
          }
          // Spend 1 single read to check if Admin updated locations/settings/branding
          const remoteVersion = await fetchRemoteCatalogVersion(db);
          if (!active) return;
          const versionUnchanged =
            (remoteVersion !== null && hit.catalogVersion === remoteVersion) ||
            (remoteVersion === null && now - Number(hit.ts || 0) < CATALOG_CACHE_TTL_MS);
          if (versionUnchanged) {
            lastCatalogFetchRef.current = now;
            await idbSet(IDB_RIDER_META_KEY, {
              ...hit,
              checkedAt: now,
            });
            return;
          }
          void loadCatalog(() => !active, 'rider', remoteVersion);
          return;
        }
        void loadCatalog(() => !active, 'rider');
        return;
      }

      // Customer portal: hydrate complete catalog snapshot from IndexedDB first
      const idbFull = await idbGet<{
        ts: number;
        checkedAt?: number;
        catalogVersion?: number | null;
        locations?: LocationNode[];
        categories?: Category[];
        publicRiders?: PublicRiderDispatch[];
        settings?: PlatformSettings;
        branding?: PortalBranding;
        shops?: Shop[];
        products?: Product[];
        heroSlides?: HeroSlide[];
      }>(IDB_FULL_CATALOG_KEY);
      if (!active) return;

      if (idbFull && typeof idbFull.ts === 'number') {
        if (Array.isArray(idbFull.locations)) setLocations(idbFull.locations);
        if (Array.isArray(idbFull.categories)) setCategories(idbFull.categories);
        if (Array.isArray(idbFull.publicRiders)) setPublicRiders(idbFull.publicRiders);
        if (idbFull.settings) setSettings(normalizeDeliverySettings(idbFull.settings));
        if (idbFull.branding) setPortalBranding(idbFull.branding);
        if (Array.isArray(idbFull.shops)) setShops(idbFull.shops);
        if (Array.isArray(idbFull.products)) setProducts(idbFull.products);
        if (Array.isArray(idbFull.heroSlides)) setHeroSlides(idbFull.heroSlides);
        setLocationsLoading(false);
        if (typeof idbFull.catalogVersion === 'number') {
          currentCatalogVersionRef.current = idbFull.catalogVersion;
        }

        const hasMissingCachedImages =
          (Array.isArray(idbFull.heroSlides) && idbFull.heroSlides.some((sl) => !sl.imageUrl?.trim())) ||
          (Array.isArray(idbFull.shops) && idbFull.shops.some((s) => !s.imageUrl?.trim())) ||
          (Array.isArray(idbFull.products) && idbFull.products.some((p) => !p.imageUrl?.trim()));
        const lastCheck = Number(idbFull.checkedAt || idbFull.ts || 0);
        // Fresh check window: rely on live catalogMeta/version listener (unless images were missing)
        if (!hasMissingCachedImages && now - lastCheck < CATALOG_VERSION_CHECK_INTERVAL_MS) {
          lastCatalogFetchRef.current = lastCheck;
          return;
        }
        if (hasMissingCachedImages) {
          void loadCatalog(() => !active, 'customer');
          return;
        }
        // New hour / new day: 1 single read on catalogMeta/version (< 1 KB)
        const remoteVersion = await fetchRemoteCatalogVersion(db);
        if (!active) return;
        const versionUnchanged =
          (remoteVersion !== null && idbFull.catalogVersion === remoteVersion) ||
          (remoteVersion === null && now - idbFull.ts < CATALOG_CACHE_TTL_MS);
        if (versionUnchanged) {
          lastCatalogFetchRef.current = now;
          await idbSet(IDB_FULL_CATALOG_KEY, {
            ...idbFull,
            checkedAt: now,
          });
          return;
        }
        void loadCatalog(() => !active, 'customer', remoteVersion);
        return;
      }

      // Fresh device / cleared storage: download catalog once and save versioned snapshot in IndexedDB
      void loadCatalog(() => !active, 'customer');
    };
    void bootstrapCatalog();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadCatalog]);

  // Single-doc real-time version listener (1 read on open + 1 read ONLY when Admin publishes an update).
  // Automatically syncs Customer & Rider immediately whenever Admin updates products, shops, banners,
  // locations, branding, settings, or approved riders — zero cache wipe or re-login required!
  useEffect(() => {
    if (portal !== 'customer' && portal !== 'rider') return;
    let active = true;
    const versionRef = doc(db, 'catalogMeta', 'version');
    const unsub = onSnapshot(
      versionRef,
      (snap) => {
        if (!active || !snap.exists()) return;
        const rawVer = snap.data()?.version;
        if (typeof rawVer !== 'number' || !Number.isFinite(rawVer)) return;
        if (currentCatalogVersionRef.current === rawVer) return;
        if (loadingCatalogVersionRef.current === rawVer) return;
        if (inFlightCatalogPortalRef.current === portal) return;
        loadingCatalogVersionRef.current = rawVer;
        void loadCatalog(() => !active, portal, rawVer).finally(() => {
          if (loadingCatalogVersionRef.current === rawVer) {
            loadingCatalogVersionRef.current = null;
          }
        });
      },
      (err) => {
        console.warn('catalogMeta/version live listener warning:', err instanceof Error ? err.message : err);
      }
    );
    return () => {
      active = false;
      unsub();
    };
  }, [portal, loadCatalog]);

  // Refresh catalog when returning from Admin or switching into Customer only if version check indicates a change
  useEffect(() => {
    const prev = prevPortalRef.current;
    prevPortalRef.current = portal;
    if (prev === portal) return;
    if (portal === 'customer') {
      const isStale = Date.now() - lastCatalogFetchRef.current > CATALOG_VERSION_CHECK_INTERVAL_MS;
      if (prev === 'admin' || isStale || shops.length === 0) {
        let active = true;
        const checkAndRefresh = async () => {
          const cached = await idbGet<{
            ts?: number;
            checkedAt?: number;
            catalogVersion?: number | null;
          }>(IDB_FULL_CATALOG_KEY);
          if (!active) return;
          if (!cached) {
            void loadCatalog(() => !active, 'customer');
            return;
          }
          // Even when coming back from Admin, spend at most 1 version-marker read instead of re-fetching everything
          const remoteVersion = await fetchRemoteCatalogVersion(db);
          if (!active) return;
          const unchanged =
            (remoteVersion !== null && cached.catalogVersion === remoteVersion) ||
            (remoteVersion === null && Date.now() - Number(cached.ts || 0) < CATALOG_VERSION_CHECK_INTERVAL_MS);
          if (unchanged) {
            lastCatalogFetchRef.current = Date.now();
            return;
          }
          void loadCatalog(() => !active, 'customer', remoteVersion);
        };
        void checkAndRefresh();
        return () => {
          active = false;
        };
      }
    }
  }, [portal, loadCatalog, shops.length]);

  // Sync saved language preference from authenticated Firestore user profile
  useEffect(() => {
    if (profile?.language && (profile.language === 'bn' || profile.language === 'en')) {
      setLang(profile.language);
      document.documentElement.lang = profile.language;
      try {
        localStorage.setItem('superfast_lang', profile.language);
      } catch {
        // Ignore storage errors
      }
    }
  }, [profile?.language]);

  // Restore permanent customer location strictly from Firestore profile (cross-device / post-logout / refresh)
  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      setSelectedLocation(null);
      try {
        localStorage.removeItem(STORAGE_LOCATION_KEY);
      } catch {
        // Ignore storage errors
      }
      return;
    }

    if (isValidChainShape(profile?.selectedLocation)) {
      setSelectedLocation(profile.selectedLocation);
      try {
        localStorage.setItem(STORAGE_LOCATION_KEY, JSON.stringify(profile.selectedLocation));
      } catch {
        // Ignore storage errors
      }
      return;
    }

    // Fallback to localStorage only while profile is hydrating if valid in live locations
    if (!locationsLoading && locations.length > 0 && !profile) {
      try {
        const raw = localStorage.getItem(STORAGE_LOCATION_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as unknown;
          if (isValidChainShape(parsed) && resolveLocationChain(parsed, locations).valid) {
            setSelectedLocation(parsed);
          }
        }
      } catch {
        // Ignore parse errors
      }
    }
  }, [authReady, user, profile, locationsLoading, locations]);

  // Restore cart across refreshes (keep items so CustomerPortal can flag unavailable items if location changed)
  useEffect(() => {
    if (shops.length === 0 || products.length === 0) return;
    try {
      const raw = localStorage.getItem('superfast_cart');
      if (!raw) return;
      const saved = JSON.parse(raw) as Array<{
        productId: string;
        shopId: string;
        quantity: number;
        variantId?: string;
        variantLabel?: string;
        customAmount?: number;
        measureLabel?: string;
      }>;
      if (!Array.isArray(saved) || saved.length === 0) return;
      setCart((prev) => {
        if (prev.length > 0) return prev;
        const rebuilt: CartItem[] = [];
        for (const entry of saved) {
          const shop = shops.find((s) => s.shopId === entry.shopId);
          const baseProduct = products.find(
            (p) => p.productId === entry.productId && p.shopId === entry.shopId
          );
          if (shop && baseProduct) {
            const matchedVariant = entry.variantId
              ? getProductVariants(baseProduct).find((v) => v.variantId === entry.variantId)
              : undefined;
            const resolvedProduct = matchedVariant
              ? resolveProductForVariant(baseProduct, matchedVariant)
              : baseProduct;
            const qty = Number(entry.quantity);
            rebuilt.push({
              shop,
              product: resolvedProduct,
              quantity: Number.isFinite(qty) && qty > 0 ? qty : 1,
              ...(matchedVariant ? { variantId: matchedVariant.variantId, variantLabel: matchedVariant.label } : {}),
              ...(entry.customAmount && entry.customAmount > 0 ? { customAmount: entry.customAmount } : {}),
              ...(entry.measureLabel ? { measureLabel: entry.measureLabel } : {}),
            });
          }
        }
        return rebuilt;
      });
    } catch {
      // Ignore storage parse issues
    }
  }, [shops, products]);

  useEffect(() => {
    try {
      const compact = cart.map((c) => ({
        productId: c.product.productId,
        shopId: c.shop.shopId,
        quantity: c.quantity,
        ...(c.variantId ? { variantId: c.variantId, variantLabel: c.variantLabel || c.product.unit } : {}),
        ...(c.customAmount && c.customAmount > 0 ? { customAmount: c.customAmount } : {}),
        ...(c.measureLabel ? { measureLabel: c.measureLabel } : {}),
      }));
      localStorage.setItem('superfast_cart', JSON.stringify(compact));
    } catch {
      // Ignore storage errors
    }
  }, [cart]);

  const persistSelectedLocation = (chain: SelectedLocationChain | null) => {
    setSelectedLocation(chain);
    try {
      if (chain) {
        localStorage.setItem(STORAGE_LOCATION_KEY, JSON.stringify(chain));
      } else {
        localStorage.removeItem(STORAGE_LOCATION_KEY);
      }
    } catch {
      // Ignore storage errors
    }

    if (user && chain) {
      const locationLabel = getLocationLabel(chain, locations, 'en');
      void setDoc(
        doc(db, 'users', user.uid),
        {
          selectedLocation: chain,
          locationLabel,
          locationConfirmedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      )
        .then(() => {
          setProfileState((prev) =>
            prev ? { ...prev, selectedLocation: chain, locationLabel } : prev
          );
        })
        .catch(() => {});
    }
  };

  const handleLangSwitch = (next: AppLang) => {
    setLang(next);
    document.documentElement.lang = next;
    try {
      localStorage.setItem('superfast_lang', next);
    } catch {
      // Ignore storage errors
    }
    void updateLanguagePreference(next);
  };

  const handleSelectOrderNotification = useCallback(
    (orderId: string, type: AppNotification['type']) => {
      if (type === 'order_request' || (type === 'chat' && portal === 'rider')) {
        setPortal('rider');
        setFocusRiderOrderId(orderId);
        return;
      }
      setPortal('customer');
      setCustomerTab('orders');
    },
    [portal]
  );

  const unreadNotifCount = notifications.filter((n) => !n.isRead).length;

  const customerIsActive = Boolean(
    user &&
      profile &&
      profile.role === 'customer' &&
      profile.status === 'active' &&
      profile.registrationComplete &&
      isValidChainShape(profile.selectedLocation) &&
      selectedLocation
  );

  const cartCount = cart.length;
  const activeHeaderLogoUrl =
    portal === 'rider'
      ? portalBranding.riderLogoUrl
      : portal === 'admin'
        ? portalBranding.adminLogoUrl
        : portalBranding.customerLogoUrl;
  const headerThemeClass =
    portal === 'rider'
      ? 'bg-red-50/75 border-red-200'
      : portal === 'admin'
        ? 'bg-blue-50/75 border-blue-200'
        : 'bg-white/95 border-emerald-200/80';

  const resolveWhatsAppHref = (raw?: string): string => {
    const clean = (raw || '').trim();
    if (!clean) return '';
    if (/^https:\/\/(wa\.me|api\.whatsapp\.com)\//i.test(clean)) return clean;
    const digits = clean.replace(/\D/g, '');
    if (!digits) return '';
    const bdDigits = digits.startsWith('01') && digits.length === 11 ? `88${digits}` : digits;
    return `https://wa.me/${bdDigits}`;
  };

  const resolveFacebookHref = (raw?: string): string => {
    const clean = (raw || '').trim();
    if (!clean) return '';
    if (/^https?:\/\//i.test(clean)) return clean;
    return `https://${clean}`;
  };

  const whatsappHref = resolveWhatsAppHref(settings.supportWhatsApp);
  const facebookHref = resolveFacebookHref(settings.facebookPageUrl);
  const riderIsActive = Boolean(activeAuth.user && activeAuth.profile?.role === 'rider');

  return (
    <div data-portal={portal} className="min-h-screen flex flex-col bg-white text-slate-900">
      {/* Dedicated Route Header (/ = Customer Green | /rider = Delivery Red | /admin = Admin Blue) */}
      <header className={`sticky top-0 z-40 backdrop-blur border-b transition-colors ${headerThemeClass}`}>
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            {portal === 'customer' && customerIsActive && (
              <button
                type="button"
                onClick={() => setCustomerMenuOpen(true)}
                aria-label={lang === 'bn' ? 'মেনু খুলুন' : 'Open menu'}
                className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 bg-white text-slate-800 hover:bg-emerald-50 hover:text-emerald-800 hover:border-emerald-200 transition-colors cursor-pointer shrink-0"
              >
                <Menu className="w-5 h-5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (portal === 'customer') {
                  setCustomerTab('browse');
                } else if (portal === 'rider') {
                  setRiderTab('dashboard');
                }
                setPortal(portal);
              }}
              className="cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 rounded-md"
              aria-label="Home"
            >
              <SuperFastLogo
                logoUrl={activeHeaderLogoUrl}
                showText={false}
              />
            </button>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {portal === 'customer' && (
              <button
                type="button"
                disabled={refreshingCatalog}
                onClick={() => {
                  if (refreshingCatalog) return;
                  setRefreshingCatalog(true);
                  window.location.reload();
                }}
                title={lang === 'bn' ? 'পুরো সাইট রিফ্রেশ করুন' : 'Refresh page'}
                aria-label={lang === 'bn' ? 'পুরো সাইট রিফ্রেশ করুন' : 'Refresh page'}
                className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50 hover:text-emerald-800 hover:border-emerald-200 transition-colors cursor-pointer shrink-0 disabled:opacity-60"
              >
                <RefreshCw className={`w-4 h-4 ${refreshingCatalog ? 'animate-spin' : ''}`} />
              </button>
            )}
            {activeAuth.user && (portal !== 'customer' || customerIsActive) && (
              <button
                type="button"
                onClick={() => setNotifOpen(true)}
                aria-label={t.notifications}
                className="relative inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer shrink-0"
              >
                <Bell className="w-4 h-4" />
                {unreadNotifCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 flex items-center justify-center rounded-full bg-red-600 text-white text-[10px] font-bold leading-none shadow-xs">
                    {unreadNotifCount > 99 ? '99+' : unreadNotifCount}
                  </span>
                )}
              </button>
            )}
            {portal === 'customer' && customerIsActive && (
              <button
                type="button"
                onClick={() => setCartOpen(true)}
                className="inline-flex items-center gap-2 px-3 sm:px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ShoppingBag className="w-4 h-4" />
                <span>
                  {t.cart}
                  {cartCount > 0 ? ` (${cartCount})` : ''}
                </span>
              </button>
            )}
            {!(activeAuth.user && (portal !== 'customer' || customerIsActive)) && (
              <button
                type="button"
                onClick={() => {
                  if (portal === 'customer') {
                    if (activeAuth.user && !customerIsActive) {
                      void activeAuth.signOut();
                    }
                    setRequestedAuthMode('signin');
                  } else {
                    setPortal(portal);
                  }
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {t.signIn}
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Rider 3-line Menu Bar directly below the header logo (left-aligned) */}
      {portal === 'rider' && riderIsActive && (
        <div className="bg-white border-b border-slate-200">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-12 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setRiderMenuOpen(true)}
              aria-label={lang === 'bn' ? 'মেনু খুলুন' : 'Open menu'}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 hover:bg-red-50 hover:text-red-700 hover:border-red-200 transition-colors cursor-pointer text-xs sm:text-sm font-semibold shrink-0"
            >
              <Menu className="w-5 h-5" />
              <span>{lang === 'bn' ? 'মেনু' : 'Menu'}</span>
            </button>
            {riderTab !== 'dashboard' && (
              <button
                type="button"
                onClick={() => setRiderTab('dashboard')}
                className="text-xs font-semibold text-red-700 hover:underline cursor-pointer whitespace-nowrap shrink-0"
              >
                {lang === 'bn' ? '← ড্যাশবোর্ড' : '← Dashboard'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Customer Left-Side Slide-Out Navigation Drawer */}
      {portal === 'customer' && customerIsActive && customerMenuOpen && (
        <div
          className="fixed inset-0 z-[75] bg-slate-900/40 flex"
          onClick={() => setCustomerMenuOpen(false)}
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            className="w-72 max-w-[85vw] bg-white h-full border-r border-slate-200 shadow-2xl flex flex-col"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 bg-emerald-50/60">
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 truncate">
                  {profile?.displayName || user?.displayName || (lang === 'bn' ? 'কাস্টমার' : 'Customer')}
                </p>
                {profile?.phone && (
                  <p className="text-xs font-mono text-emerald-800 truncate">{profile.phone}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setCustomerMenuOpen(false)}
                aria-label="Close menu"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-white cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <nav className="flex-1 overflow-y-auto p-3 space-y-1">
              <button
                type="button"
                onClick={() => {
                  setCustomerTab('browse');
                  setCustomerMenuOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                  customerTab === 'browse'
                    ? 'bg-emerald-700 text-white'
                    : 'text-slate-800 hover:bg-slate-100'
                }`}
              >
                <Store className="w-4 h-4 shrink-0" />
                {lang === 'bn' ? 'দোকানসমূহ (হোম)' : 'Shops (Home)'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setCustomerTab('account');
                  setCustomerMenuOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                  customerTab === 'account'
                    ? 'bg-emerald-700 text-white'
                    : 'text-slate-800 hover:bg-slate-100'
                }`}
              >
                <UserIcon className="w-4 h-4 shrink-0" />
                {lang === 'bn' ? 'অ্যাকাউন্ট' : 'Account'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setCustomerTab('orders');
                  setCustomerMenuOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                  customerTab === 'orders'
                    ? 'bg-emerald-700 text-white'
                    : 'text-slate-800 hover:bg-slate-100'
                }`}
              >
                <Package className="w-4 h-4 shrink-0" />
                {lang === 'bn' ? 'আমার অর্ডার' : 'My Orders'}
              </button>

              <div className="my-2 border-t border-slate-200" />

              {whatsappHref ? (
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setCustomerMenuOpen(false)}
                  className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg text-sm font-medium text-emerald-800 hover:bg-emerald-50 transition-colors"
                >
                  <span className="flex items-center gap-3">
                    <HelpCircle className="w-4 h-4 shrink-0 text-emerald-700" />
                    {lang === 'bn' ? 'হেল্প ও সাপোর্ট (WhatsApp)' : 'Help & Support (WhatsApp)'}
                  </span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-70" />
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setCustomerMenuOpen(false);
                    notify(
                      lang === 'bn'
                        ? 'সাপোর্ট WhatsApp নম্বর এখনো যোগ করা হয়নি।'
                        : 'WhatsApp support contact is not configured yet.',
                      'info'
                    );
                  }}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  <HelpCircle className="w-4 h-4 shrink-0 text-emerald-700" />
                  {lang === 'bn' ? 'হেল্প ও সাপোর্ট (WhatsApp)' : 'Help & Support (WhatsApp)'}
                </button>
              )}

              {facebookHref ? (
                <a
                  href={facebookHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setCustomerMenuOpen(false)}
                  className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg text-sm font-medium text-blue-800 hover:bg-blue-50 transition-colors"
                >
                  <span className="flex items-center gap-3">
                    <ExternalLink className="w-4 h-4 shrink-0 text-blue-600" />
                    {lang === 'bn' ? 'ফেসবুক পেজ' : 'Facebook Page'}
                  </span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-70" />
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setCustomerMenuOpen(false);
                    notify(
                      lang === 'bn'
                        ? 'ফেসবুক পেজের লিংক এখনো যোগ করা হয়নি।'
                        : 'Facebook page URL is not configured yet.',
                      'info'
                    );
                  }}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  <ExternalLink className="w-4 h-4 shrink-0 text-blue-600" />
                  {lang === 'bn' ? 'ফেসবুক পেজ' : 'Facebook Page'}
                </button>
              )}
            </nav>

            <div className="p-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setCustomerMenuOpen(false);
                  void activeAuth.signOut();
                }}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm font-semibold hover:bg-red-100 transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                {lang === 'bn' ? 'সাইন আউট' : 'Sign Out'}
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Rider Left-Side Slide-Out Navigation Drawer */}
      {portal === 'rider' && riderIsActive && riderMenuOpen && (
        <div
          className="fixed inset-0 z-[75] bg-slate-900/40 flex"
          onClick={() => setRiderMenuOpen(false)}
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            className="w-72 max-w-[85vw] bg-white h-full border-r border-slate-200 shadow-2xl flex flex-col"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 bg-red-50/70">
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 truncate">
                  {activeAuth.profile?.displayName || activeAuth.user?.displayName || (lang === 'bn' ? 'রাইডার' : 'Rider')}
                </p>
                {activeAuth.profile?.phone ? (
                  <p className="text-xs font-mono text-red-700 truncate">{activeAuth.profile.phone}</p>
                ) : (
                  <p className="text-xs text-slate-500">
                    {lang === 'bn' ? 'ডেলিভারি পার্টনার' : 'Delivery Partner'}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setRiderMenuOpen(false)}
                aria-label="Close menu"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-white cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <nav className="flex-1 overflow-y-auto p-3 space-y-1">
              {(
                [
                  { id: 'dashboard' as RiderPortalTab, icon: LayoutDashboard, label: lang === 'bn' ? 'ড্যাশবোর্ড' : 'Dashboard' },
                  { id: 'requests' as RiderPortalTab, icon: Bike, label: lang === 'bn' ? 'নতুন অর্ডার রিকোয়েস্ট' : 'New Order Requests' },
                  { id: 'active' as RiderPortalTab, icon: ClipboardList, label: lang === 'bn' ? 'চলমান ডেলিভারি' : 'Active Deliveries' },
                  { id: 'history' as RiderPortalTab, icon: Package, label: lang === 'bn' ? 'অর্ডার হিস্টোরি' : 'Order History' },
                  { id: 'earnings' as RiderPortalTab, icon: Wallet, label: lang === 'bn' ? 'উইথড্র রিকুয়েস্ট' : 'Withdraw Request' },
                  { id: 'reviews' as RiderPortalTab, icon: Star, label: lang === 'bn' ? 'কাস্টমার রিভিউ' : 'Customer Reviews' },
                  { id: 'account' as RiderPortalTab, icon: UserIcon, label: lang === 'bn' ? 'অ্যাকাউন্ট' : 'Account' },
                ] as const
              ).map(({ id, icon: Icon, label }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setRiderTab(id);
                    setRiderMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                    riderTab === id
                      ? 'bg-red-700 text-white'
                      : 'text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {label}
                </button>
              ))}

              <div className="my-2 border-t border-slate-200" />

              {whatsappHref ? (
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setRiderMenuOpen(false)}
                  className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg text-sm font-medium text-emerald-800 hover:bg-emerald-50 transition-colors"
                >
                  <span className="flex items-center gap-3">
                    <HelpCircle className="w-4 h-4 shrink-0 text-emerald-700" />
                    {lang === 'bn' ? 'হেল্প অ্যান্ড সাপোর্ট' : 'Help & Support'}
                  </span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-70" />
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setRiderMenuOpen(false);
                    notify(
                      lang === 'bn'
                        ? 'অ্যাডমিনের WhatsApp নম্বর এখনো যোগ করা হয়নি।'
                        : 'Admin WhatsApp number is not configured yet.',
                      'info'
                    );
                  }}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  <HelpCircle className="w-4 h-4 shrink-0 text-emerald-700" />
                  {lang === 'bn' ? 'হেল্প অ্যান্ড সাপোর্ট' : 'Help & Support'}
                </button>
              )}
            </nav>

            <div className="p-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setRiderMenuOpen(false);
                  void activeAuth.signOut();
                }}
                className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-semibold text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4 shrink-0" />
                {lang === 'bn' ? 'সাইন আউট' : 'Sign Out'}
              </button>
            </div>
          </aside>
        </div>
      )}

      <PortalAuthScope portal={portal}>
        <NotificationCenterBridge
          lang={lang}
          onItemsChange={setNotifications}
          onClickNotification={handleSelectOrderNotification}
        />
      </PortalAuthScope>

      <div className="flex-1">
        <Suspense
          fallback={
            <div className="max-w-lg mx-auto px-4 py-20 text-center text-sm text-slate-500">
              <div className="w-6 h-6 mx-auto mb-3 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin" />
              {lang === 'bn' ? 'লোড হচ্ছে...' : 'Loading...'}
            </div>
          }
        >
          {portal === 'customer' && (
            <PortalAuthScope portal="customer">
              {!authReady ? (
                <div className="max-w-lg mx-auto px-4 py-20 text-center text-sm text-slate-500">
                  <div className="w-6 h-6 mx-auto mb-3 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin" />
                  {lang === 'bn' ? 'অ্যাকাউন্ট লোড হচ্ছে...' : 'Loading your account...'}
                </div>
              ) : !customerIsActive || !selectedLocation ? (
                <CustomerAuthOnboarding
                  lang={lang}
                  locations={locations}
                  locationsLoading={locationsLoading}
                  requestedMode={requestedAuthMode}
                  onRequestedModeHandled={() => setRequestedAuthMode(null)}
                  onCompleted={(chain) => persistSelectedLocation(chain)}
                />
              ) : (
                <CustomerPortal
                  lang={lang}
                  locations={locations}
                  categories={categories}
                  selectedLocation={selectedLocation}
                  shops={shops}
                  products={products}
                  heroSlides={heroSlides}
                  publicRiders={publicRiders}
                  settings={settings}
                  onChangeLocation={(chain) => persistSelectedLocation(chain)}
                  onResetLocation={() => {}}
                  cartOpen={cartOpen}
                  setCartOpen={setCartOpen}
                  cart={cart}
                  setCart={setCart}
                  activeTab={customerTab}
                  setActiveTab={setCustomerTab}
                />
              )}
            </PortalAuthScope>
          )}

          {portal === 'rider' && (
            <PortalAuthScope portal="rider">
              <RiderPortal
                lang={lang}
                locations={locations}
                focusOrderId={focusRiderOrderId}
                onClearFocusOrder={() => setFocusRiderOrderId(null)}
                activeTab={riderTab}
                setActiveTab={setRiderTab}
                supportWhatsApp={settings.supportWhatsApp}
                whatsappHref={whatsappHref}
              />
            </PortalAuthScope>
          )}

          {portal === 'admin' && (
            <PortalAuthScope portal="admin">
              <AdminPortal
                locations={locations}
                categories={categories}
                shops={shops}
                products={products}
                settings={settings}
                branding={portalBranding}
                onSettingsUpdated={(next) => {
                  const normalized = normalizeDeliverySettings(next);
                  setSettings(normalized);
                  void idbSet(IDB_ADMIN_META_KEY, {
                    ts: Date.now(),
                    settings: normalized,
                    branding: portalBranding,
                  });
                }}
                onBrandingUpdated={(next) => {
                  setPortalBranding(next);
                  writeCachedBranding(next);
                  void idbSet(IDB_ADMIN_META_KEY, {
                    ts: Date.now(),
                    settings,
                    branding: next,
                  });
                }}
              />
            </PortalAuthScope>
          )}
        </Suspense>
      </div>

      <footer className="border-t border-slate-200 bg-slate-50/70 mt-auto">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-600">
          <p>© {new Date().getFullYear()} SuperFast Bangladesh · Hyperlocal Delivery Platform</p>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setNotifOpen(true)}
              className="inline-flex items-center gap-1.5 text-slate-700 hover:text-slate-900 cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5" />
              {t.notifications}
            </button>
            <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-md">
              <button
                type="button"
                onClick={() => handleLangSwitch('bn')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                  lang === 'bn' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                বাংলা
              </button>
              <button
                type="button"
                onClick={() => handleLangSwitch('en')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                  lang === 'en' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                English
              </button>
            </div>
          </div>
        </div>
      </footer>

      <PortalAuthScope portal={portal}>
        <NotificationsDrawer
          open={notifOpen}
          onClose={() => setNotifOpen(false)}
          lang={lang}
          portal={portal}
          items={notifications}
          onSelectOrderNotification={handleSelectOrderNotification}
        />
      </PortalAuthScope>
    </div>
  );
}

function isCatalogPortalPath(pathname: string): boolean {
  const clean = pathname.replace(/\/+$/, '').toLowerCase();
  return clean === '/catalog' || clean.startsWith('/catalog/') || clean === '/master-products';
}

export default function App() {
  const [pathname, setPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePop = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, []);

  const isStandaloneMemo = pathname.replace(/\/+$/, '').toLowerCase() === '/memo';
  const isCatalogPortal = isCatalogPortalPath(pathname);

  if (isStandaloneMemo) {
    return (
      <ErrorBoundary>
        <Suspense
          fallback={
            <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-600 text-sm">
              মেমো লোড হচ্ছে...
            </div>
          }
        >
          <StandaloneMemoPage />
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (isCatalogPortal) {
    return (
      <ErrorBoundary>
        <AuthProvider>
          <ToastProvider>
            <PortalAuthScope portal="admin">
              <Suspense
                fallback={
                  <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-600 text-sm">
                    মাস্টার পণ্য পোর্টাল লোড হচ্ছে...
                  </div>
                }
              >
                <MasterProductPortal
                  onBackToAdmin={() => {
                    if (typeof window !== 'undefined') {
                      window.history.pushState({}, '', '/admin');
                      setPathname('/admin');
                    }
                  }}
                />
              </Suspense>
            </PortalAuthScope>
          </ToastProvider>
        </AuthProvider>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <AuthProvider>
        <ToastProvider>
          <SuperFastShell />
        </ToastProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
