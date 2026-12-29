import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BarChart3,
  ExternalLink,
  Eye,
  FileText,
  Flag,
  Image as ImageIcon,
  KeyRound,
  Layers,
  LayoutDashboard,
  Lock,
  LogOut,
  MapPin,
  MessageSquare,
  Package,
  Palette,
  Receipt,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  ShoppingBag,
  Star,
  Store,
  Tag,
  Trash2,
  Truck,
  Users,
  X,
} from 'lucide-react';
import {
  AuditLog,
  Category,
  CustomerPrivatePhoto,
  DeliveryPersonnel,
  HeroSlide,
  LocationNode,
  Order,
  OrderPrivateContact,
  PlatformSettings,
  PortalBranding,
  Product,
  ReturnRequest,
  RiderFeeApproval,
  RiderFeePaymentMethod,
  RiderFeeSubmission,
  RiderReport,
  RiderReportStatus,
  RiderReview,
  Shop,
  TransactionLedger,
  UserProfile,
} from '../../types';
import { formatBDT } from '../../lib/i18n';
import { formatCustomerContact, isSyntheticPhoneEmail } from '../../lib/photos';
import { adminDb as db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { clearCatalogCacheTimestamp, idbGet, idbSet } from '../../lib/catalogCache';
import {
  fetchRemoteCatalogVersion,
  isCatalogAffectingPath,
  publishCatalogBundle,
} from '../../lib/catalogVersion';
import {
  BOGURA_MATIDALI_DRAFT_LOCATIONS,
  DEFAULT_CATEGORIES_TEMPLATE,
} from '../../lib/seedData';
import { DEFAULT_PLATFORM_SETTINGS } from '../../lib/pricing';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../Toast';
import { OrderChatModal } from '../OrderChatModal';
import { OrderCountdown } from '../OrderCountdown';
import { OrderMemoModal } from '../OrderMemoModal';
import { formatShopPaymentMethod, isMemoAvailableForOrder } from '../../lib/memoExport';
import {
  buildCombinedMemoOrder,
  getGroupOverallStatus,
  getOrderUnlockMs,
  groupOrdersByCheckout,
  isOrderIncomeUnlocked,
} from '../../lib/orderGroups';
import { LocationManagementSection } from './LocationManagementSection';
import { CatalogManagementSection } from './CatalogManagementSection';
import { HeroBannerManagementSection } from './HeroBannerManagementSection';
import { PortalBrandingSection } from './PortalBrandingSection';
import { EmailPasswordSignInCard } from '../auth/EmailPasswordSignInCard';

type AdminSection =
  | 'overview'
  | 'locations'
  | 'shops'
  | 'products'
  | 'categories'
  | 'banners'
  | 'branding'
  | 'riders'
  | 'reports'
  | 'customers'
  | 'orders'
  | 'chats'
  | 'returns'
  | 'pricing'
  | 'ledger'
  | 'analytics';

interface AdminPortalProps {
  locations: LocationNode[];
  categories: Category[];
  shops: Shop[];
  products: Product[];
  settings: PlatformSettings;
  branding: PortalBranding;
  onSettingsUpdated?: (next: PlatformSettings) => void;
  onBrandingUpdated: (next: PortalBranding) => void;
}

const ACTIVE_ORDER_STATUSES = [
  'Accepted',
  'Shopping / Preparing',
  'Picked Up',
  'On The Way',
];

const ADMIN_SECTION_IDS: readonly AdminSection[] = [
  'overview',
  'locations',
  'shops',
  'products',
  'categories',
  'banners',
  'branding',
  'riders',
  'reports',
  'customers',
  'orders',
  'chats',
  'returns',
  'pricing',
  'ledger',
  'analytics',
];

const getAdminSectionFromUrl = (): AdminSection => {
  if (typeof window === 'undefined') return 'overview';
  const param = new URLSearchParams(window.location.search).get('tab');
  if (param && (ADMIN_SECTION_IDS as readonly string[]).includes(param)) {
    return param as AdminSection;
  }
  return 'overview';
};

export const AdminPortal: React.FC<AdminPortalProps> = ({
  locations,
  categories,
  shops,
  products,
  settings,
  branding,
  onSettingsUpdated,
  onBrandingUpdated,
}) => {
  const { user, isSuperAdmin, changeAccountPassword, signOut } = useAuth();
  const { notify } = useToast();

  const [section, setSectionState] = useState<AdminSection>(getAdminSectionFromUrl);
  const setSection = useCallback((next: AdminSection) => {
    setSectionState(next);
    if (typeof window !== 'undefined') {
      const target = next === 'overview' ? '/admin' : `/admin?tab=${encodeURIComponent(next)}`;
      const current = `${window.location.pathname}${window.location.search}`;
      if (current !== target) {
        window.history.pushState(null, '', target);
      }
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      if (window.location.pathname.startsWith('/admin')) {
        setSectionState(getAdminSectionFromUrl());
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  const [productShopFilter, setProductShopFilter] = useState<string>('all');
  const [adminLocations, setAdminLocations] = useState<LocationNode[]>(locations);
  const [adminCategories, setAdminCategories] = useState<Category[]>(categories);
  const [adminShops, setAdminShops] = useState<Shop[]>(shops);
  const [adminProducts, setAdminProducts] = useState<Product[]>(products);
  const [heroSlides, setHeroSlides] = useState<HeroSlide[]>([]);

  const [riders, setRiders] = useState<DeliveryPersonnel[]>([]);
  const [ongoingWithdrawRiders, setOngoingWithdrawRiders] = useState<DeliveryPersonnel[]>([]);
  const [customers, setCustomers] = useState<UserProfile[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [returns, setReturns] = useState<ReturnRequest[]>([]);
  const [transactions, setTransactions] = useState<TransactionLedger[]>([]);
  const [riderReviews, setRiderReviews] = useState<RiderReview[]>([]);
  const [riderReports, setRiderReports] = useState<RiderReport[]>([]);
  const [reportStatusFilter, setReportStatusFilter] = useState<'All' | RiderReportStatus>('All');
  const [reportNotes, setReportNotes] = useState<Record<string, string>>({});
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [tabRefreshing, setTabRefreshing] = useState(false);
  const loadedCollectionsRef = useRef<Set<string>>(new Set());
  const onBrandingUpdatedRef = useRef(onBrandingUpdated);
  onBrandingUpdatedRef.current = onBrandingUpdated;
  const [initializing, setInitializing] = useState(false);
  const [publishingBundle, setPublishingBundle] = useState(false);
  const publishingBundleRef = useRef(false);
  const pendingRepublishRef = useRef(false);
  const queuedPublishOverrideRef = useRef<Partial<typeof latestCatalogRef.current> | null>(null);
  const [lastBundleSummary, setLastBundleSummary] = useState('');
  const bundlePublishTimerRef = useRef<number | null>(null);
  const latestCatalogRef = useRef({
    locations: adminLocations,
    categories: adminCategories,
    shops: adminShops,
    products: adminProducts,
    heroSlides,
    settings,
    branding,
  });
  latestCatalogRef.current = {
    locations: adminLocations,
    categories: adminCategories,
    shops: adminShops,
    products: adminProducts,
    heroSlides,
    settings,
    branding,
  };
  const [monitorOrder, setMonitorOrder] = useState<Order | null>(null);
  const [memoState, setMemoState] = useState<{
    orderId: string;
    contact: OrderPrivateContact | null;
  } | null>(null);
  const [selectedCustomer, setSelectedCustomer] = useState<UserProfile | null>(null);
  const [selectedCustomerPhotos, setSelectedCustomerPhotos] = useState<{
    house?: string;
    road1?: string;
    road2?: string;
    loading: boolean;
  }>({ loading: false });
  const [selectedOrderPhotos, setSelectedOrderPhotos] = useState<{
    order: Order | null;
    house?: string;
    road1?: string;
    road2?: string;
    loading: boolean;
  }>({ order: null, loading: false });

  const [draftSettings, setDraftSettings] = useState<PlatformSettings>(settings);
  const [feeRejectNotes, setFeeRejectNotes] = useState<Record<string, string>>({});
  const [approvingFeeRiderId, setApprovingFeeRiderId] = useState<string | null>(null);
  const [proofPreviewSrc, setProofPreviewSrc] = useState<{ label: string; src: string } | null>(null);
  const [adminCurrentPassword, setAdminCurrentPassword] = useState('');
  const [adminNewPassword, setAdminNewPassword] = useState('');
  const [adminConfirmPassword, setAdminConfirmPassword] = useState('');
  const [adminPwBusy, setAdminPwBusy] = useState(false);
  const [adminPwError, setAdminPwError] = useState('');
  const [adminPwSuccess, setAdminPwSuccess] = useState('');

  const handleChangeAdminPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminPwError('');
    setAdminPwSuccess('');
    if (!adminCurrentPassword) {
      setAdminPwError('Enter your current password.');
      return;
    }
    if (adminNewPassword.length < 8 || !/[A-Za-z]/.test(adminNewPassword) || !/\d/.test(adminNewPassword)) {
      setAdminPwError('New password must be at least 8 characters and include letters and numbers.');
      return;
    }
    if (adminNewPassword !== adminConfirmPassword) {
      setAdminPwError('New password and Confirm Password do not match.');
      return;
    }
    setAdminPwBusy(true);
    try {
      await changeAccountPassword(adminCurrentPassword, adminNewPassword);
      setAdminCurrentPassword('');
      setAdminNewPassword('');
      setAdminConfirmPassword('');
      setAdminPwSuccess('Admin password updated successfully.');
      await recordAudit(
        'admin_password_changed',
        `users/${user?.uid || 'admin'}`,
        'Super Admin updated account password after current password verification.'
      );
      notify('Admin password updated.', 'success');
    } catch (err) {
      setAdminPwError(
        err instanceof Error
          ? err.message.replace(/^Firebase:\s*/i, '')
          : 'Could not update password. Verify your current password.'
      );
    } finally {
      setAdminPwBusy(false);
    }
  };

  const handleOpenCustomerProfile = async (c: UserProfile) => {
    setSelectedCustomer(c);
    setSelectedCustomerPhotos({ loading: true });
    try {
      const [r1Snap, r2Snap] = await Promise.all([
        getDoc(doc(db, 'customerPrivate', c.uid, 'photos', 'road1')),
        getDoc(doc(db, 'customerPrivate', c.uid, 'photos', 'road2')),
      ]);
      setSelectedCustomerPhotos({
        road1: r1Snap.exists() ? (r1Snap.data() as CustomerPrivatePhoto).dataUrl : undefined,
        road2: r2Snap.exists() ? (r2Snap.data() as CustomerPrivatePhoto).dataUrl : undefined,
        loading: false,
      });
      await recordAudit(
        'view_customer_private_photos',
        `customerPrivate/${c.uid}/photos`,
        `Admin reviewed registration details & private photos for ${formatCustomerContact(c.email, c.phone) || c.uid}`
      );
    } catch {
      setSelectedCustomerPhotos({ loading: false });
    }
  };

  const handleOpenMemo = async (o: Order) => {
    setMemoState({ orderId: o.orderId, contact: null });
    try {
      const snap = await getDoc(doc(db, 'orders', o.orderId, 'private', 'contact'));
      if (snap.exists()) {
        setMemoState({ orderId: o.orderId, contact: snap.data() as OrderPrivateContact });
      }
    } catch {
      // Non-blocking private contact load
    }
  };

  const handleOpenOrderPhotos = async (o: Order) => {
    setSelectedOrderPhotos({ order: o, loading: true });
    try {
      const snap = await getDoc(doc(db, 'orders', o.orderId, 'private', 'deliveryPhotos'));
      if (snap.exists()) {
        const d = snap.data() as {
          housePhotoDataUrl?: string;
          roadSidePhoto1DataUrl?: string;
          roadSidePhoto2DataUrl?: string;
        };
        setSelectedOrderPhotos({
          order: o,
          house: d.housePhotoDataUrl || undefined,
          road1: d.roadSidePhoto1DataUrl || undefined,
          road2: d.roadSidePhoto2DataUrl || undefined,
          loading: false,
        });
      } else {
        setSelectedOrderPhotos({ order: o, loading: false });
      }
      await recordAudit(
        'view_order_delivery_photos',
        `orders/${o.orderId}/private/deliveryPhotos`,
        `Admin reviewed delivery location photos for order ${o.orderId}`
      );
    } catch {
      setSelectedOrderPhotos({ order: o, loading: false });
    }
  };

  const handleUpdateCustomerStatus = async (c: UserProfile, status: 'active' | 'suspended') => {
    try {
      await updateDoc(doc(db, 'users', c.uid), {
        status,
        updatedAt: serverTimestamp(),
      });
      setSelectedCustomer((prev) => (prev && prev.uid === c.uid ? { ...prev, status } : prev));
      await recordAudit(
        'customer_account_status',
        `users/${c.uid}`,
        `Set customer status=${status} for ${formatCustomerContact(c.email, c.phone) || c.uid}`
      );
      notify(`${c.displayName} marked ${status}.`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${c.uid}`);
    }
  };

  useEffect(() => {
    setDraftSettings(settings);
  }, [settings]);

  // Keep only 1 lightweight live listener for active orders; load every other collection on-demand per tab
  // with a 30-minute IndexedDB cache to cut Admin Firestore read usage by ~90%.
  useEffect(() => {
    if (!isSuperAdmin) return;
    const unsub = onSnapshot(
      query(collection(db, 'orders'), limit(15)),
      (s) => {
        const list = s.docs.map((d) => d.data() as Order);
        list.sort((a, b) => b.orderId.localeCompare(a.orderId));
        setOrders(list);
      },
      (err) => console.warn('Admin orders listener:', err.message)
    );
    return unsub;
  }, [isSuperAdmin]);

  const fetchCollection = useCallback(async (key: string, force = false) => {
    if (!isSuperAdmin) return;
    if (!force && loadedCollectionsRef.current.has(key)) return;
    loadedCollectionsRef.current.add(key);

    const ADMIN_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
    const isCatalogCol =
      key === 'products' || key === 'shops' || key === 'categories' || key === 'locations';
    const cacheKey = isCatalogCol ? `admin_col_${key}_v2` : `admin_col_${key}_v1`;

    const applyData = (k: string, data: unknown) => {
      switch (k) {
        case 'locations': setAdminLocations(data as LocationNode[]); break;
        case 'categories': setAdminCategories(data as Category[]); break;
        case 'shops': setAdminShops(data as Shop[]); break;
        case 'products': setAdminProducts(data as Product[]); break;
        case 'heroSlides': setHeroSlides(data as HeroSlide[]); break;
        case 'portalBranding':
          if (data && typeof data === 'object') {
            onBrandingUpdatedRef.current(data as PortalBranding);
          }
          break;
        case 'riders': setRiders(data as DeliveryPersonnel[]); break;
        case 'customers': setCustomers(data as UserProfile[]); break;
        case 'returns': setReturns(data as ReturnRequest[]); break;
        case 'transactions': setTransactions(data as TransactionLedger[]); break;
        case 'riderReviews': setRiderReviews(data as RiderReview[]); break;
        case 'riderReports': setRiderReports(data as RiderReport[]); break;
        case 'auditLogs': setAuditLogs(data as AuditLog[]); break;
      }
    };

    let remoteCatalogVer: number | null = null;
    if (isCatalogCol) {
      remoteCatalogVer = await fetchRemoteCatalogVersion(db);
    }

    if (!force) {
      const cached = await idbGet<{ ts: number; version?: number | null; data: unknown }>(cacheKey);
      const versionFresh =
        !isCatalogCol ||
        (remoteCatalogVer !== null &&
          typeof cached?.version === 'number' &&
          cached.version === remoteCatalogVer);
      if (
        cached &&
        versionFresh &&
        Date.now() - Number(cached.ts || 0) < ADMIN_CACHE_TTL_MS
      ) {
        applyData(key, cached.data);
        return;
      }
    }

    try {
      let data: unknown = null;
      switch (key) {
        case 'locations': {
          const s = await getDocs(query(collection(db, 'locations'), limit(250)));
          data = s.docs.map((d) => ({ ...d.data(), locationId: d.data().locationId || d.id }) as LocationNode);
          break;
        }
        case 'categories': {
          const s = await getDocs(query(collection(db, 'categories'), limit(100)));
          data = s.docs.map((d) => ({ ...d.data(), categoryId: d.data().categoryId || d.id }) as Category);
          break;
        }
        case 'shops': {
          const shopRows: Shop[] = [];
          let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;
          for (let page = 0; page < 5; page += 1) {
            const pageQuery: Query<DocumentData> = lastDoc
              ? query(collection(db, 'shops'), orderBy(documentId()), startAfter(lastDoc), limit(200))
              : query(collection(db, 'shops'), orderBy(documentId()), limit(200));
            const s: QuerySnapshot<DocumentData> = await getDocs(pageQuery);
            if (s.empty) break;
            s.docs.forEach((d) => shopRows.push({ ...d.data(), shopId: d.data().shopId || d.id } as Shop));
            lastDoc = s.docs[s.docs.length - 1];
            if (s.size < 200) break;
          }
          data = shopRows;
          break;
        }
        case 'products': {
          const prodRows: Product[] = [];
          let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;
          for (let page = 0; page < 20; page += 1) {
            const pageQuery: Query<DocumentData> = lastDoc
              ? query(collection(db, 'products'), orderBy(documentId()), startAfter(lastDoc), limit(300))
              : query(collection(db, 'products'), orderBy(documentId()), limit(300));
            const s: QuerySnapshot<DocumentData> = await getDocs(pageQuery);
            if (s.empty) break;
            s.docs.forEach((d) => prodRows.push({ ...d.data(), productId: d.data().productId || d.id } as Product));
            lastDoc = s.docs[s.docs.length - 1];
            if (s.size < 300) break;
          }
          data = prodRows;
          break;
        }
        case 'heroSlides': {
          const s = await getDocs(query(collection(db, 'heroSlides'), limit(12)));
          const list = s.docs.map((d) => d.data() as HeroSlide);
          list.sort(
            (a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0) || a.slideId.localeCompare(b.slideId)
          );
          data = list;
          break;
        }
        case 'portalBranding': {
          const s = await getDoc(doc(db, 'portalBranding', 'global'));
          if (s.exists()) {
            const raw = s.data() as Partial<PortalBranding>;
            data = {
              brandingId: 'global',
              customerLogoUrl: raw.customerLogoUrl || '',
              riderLogoUrl: raw.riderLogoUrl || '',
              adminLogoUrl: raw.adminLogoUrl || '',
              showBrandText: raw.showBrandText !== false,
            };
          }
          break;
        }
        case 'riders': {
          const s = await getDocs(query(collection(db, 'deliveryPersonnel'), limit(25)));
          data = s.docs.map((d) => d.data() as DeliveryPersonnel);
          break;
        }
        case 'customers': {
          const s = await getDocs(query(collection(db, 'users'), limit(25)));
          data = s.docs.map((d) => d.data() as UserProfile);
          break;
        }
        case 'returns': {
          const s = await getDocs(query(collection(db, 'returns'), limit(15)));
          data = s.docs.map((d) => d.data() as ReturnRequest);
          break;
        }
        case 'transactions': {
          const s = await getDocs(query(collection(db, 'transactions'), limit(20)));
          data = s.docs.map((d) => d.data() as TransactionLedger);
          break;
        }
        case 'riderReviews': {
          const s = await getDocs(query(collection(db, 'riderReviews'), limit(30)));
          const list = s.docs.map((d) => d.data() as RiderReview);
          list.sort((a, b) => b.reviewId.localeCompare(a.reviewId));
          data = list;
          break;
        }
        case 'riderReports': {
          const s = await getDocs(query(collection(db, 'riderReports'), limit(15)));
          const list = s.docs.map((d) => d.data() as RiderReport);
          list.sort((a, b) => b.reportId.localeCompare(a.reportId));
          data = list;
          break;
        }
        case 'auditLogs': {
          const s = await getDocs(query(collection(db, 'auditLogs'), limit(15)));
          const list = s.docs.map((d) => d.data() as AuditLog);
          list.sort((a, b) => b.logId.localeCompare(a.logId));
          data = list;
          break;
        }
      }
      if (data !== null) {
        applyData(key, data);
        void idbSet(cacheKey, {
          ts: Date.now(),
          ...(isCatalogCol && remoteCatalogVer !== null ? { version: remoteCatalogVer } : {}),
          data,
        });
      }
    } catch (err) {
      loadedCollectionsRef.current.delete(key);
      console.warn(`Admin fetch (${key}):`, err instanceof Error ? err.message : err);
    }
  }, [isSuperAdmin]);

  // Lightweight live listener ONLY for riders with an ongoing withdraw request
  // (0 doc reads when no request is pending; bypasses the 24h riders cache instantly)
  useEffect(() => {
    if (!isSuperAdmin) return;
    let unsub: (() => void) | null = null;
    try {
      const q = query(
        collection(db, 'deliveryPersonnel'),
        where('pendingFeeSubmission.status', '==', 'ongoing'),
        limit(15)
      );
      unsub = onSnapshot(
        q,
        (snap) => {
          const pendingList = snap.docs
            .map((d) => d.data() as DeliveryPersonnel)
            .sort(
              (a, b) =>
                (Number(b.pendingFeeSubmission?.submittedAtMs) || 0) -
                (Number(a.pendingFeeSubmission?.submittedAtMs) || 0)
            );
          setOngoingWithdrawRiders(pendingList);
          if (pendingList.length > 0) {
            setRiders((prev) => {
              const merged = new Map<string, DeliveryPersonnel>();
              prev.forEach((item) => merged.set(item.riderId, item));
              pendingList.forEach((item) => merged.set(item.riderId, item));
              const next = Array.from(merged.values());
              void idbSet('admin_col_riders_v1', { ts: Date.now(), data: next });
              return next;
            });
          }
        },
        (err) => {
          console.warn('Admin withdraw requests listener:', err.message);
          // Fallback: pull fresh riders once if nested query index is unavailable
          void fetchCollection('riders', true);
        }
      );
    } catch (err) {
      console.warn('Admin withdraw requests listener setup failed:', err);
    }
    return () => {
      if (unsub) unsub();
    };
  }, [isSuperAdmin, fetchCollection]);

  // Live riderReviews sync ONLY while Admin is viewing the Riders tab
  // (0 reads on every other tab; bypasses the 24h cache so new customer reviews appear immediately)
  useEffect(() => {
    if (!isSuperAdmin || section !== 'riders') return;
    const unsub = onSnapshot(
      query(collection(db, 'riderReviews'), limit(30)),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as RiderReview);
        list.sort((a, b) => b.reviewId.localeCompare(a.reviewId));
        setRiderReviews(list);
        void idbSet('admin_col_riderReviews_v1', { ts: Date.now(), data: list });
      },
      (err) => console.warn('Admin riderReviews listener:', err.message)
    );
    return unsub;
  }, [isSuperAdmin, section]);

  const getCollectionsForSection = useCallback((sec: AdminSection): string[] => {
    switch (sec) {
      case 'overview':
        return [];
      case 'locations':
        return ['locations'];
      case 'categories':
        return ['categories'];
      case 'banners':
        return ['heroSlides', 'categories', 'shops'];
      case 'branding':
        return ['portalBranding'];
      case 'shops':
        return ['shops', 'products', 'locations', 'categories'];
      case 'products':
        return ['products', 'shops', 'categories'];
      case 'riders':
        return ['riders', 'locations'];
      case 'reports':
        return ['riderReports', 'riders'];
      case 'customers':
        return ['customers'];
      case 'returns':
        return ['returns'];
      case 'ledger':
        return ['transactions'];
      case 'analytics':
        return ['transactions', 'auditLogs', 'riders'];
      case 'orders':
      case 'chats':
      case 'pricing':
      default:
        return [];
    }
  }, []);

  useEffect(() => {
    if (!isSuperAdmin) return;
    const keys = getCollectionsForSection(section);
    if (keys.length === 0) return;
    void Promise.all(keys.map((k) => fetchCollection(k, false)));
  }, [isSuperAdmin, section, getCollectionsForSection, fetchCollection]);

  const handleRefreshCurrentTab = async () => {
    if (tabRefreshing) return;
    setTabRefreshing(true);
    try {
      const keys = getCollectionsForSection(section);
      const uniqueKeys = Array.from(
        new Set(keys.length > 0 ? keys : ['products', 'shops', 'categories'])
      );
      await Promise.all(uniqueKeys.map((k) => fetchCollection(k, true)));
      notify('সব ডেটা নতুন করে লোড হয়েছে।', 'success');
    } catch {
      notify('ডেটা রিফ্রেশ করা যায়নি।', 'error');
    } finally {
      setTabRefreshing(false);
    }
  };

  const handleUpdateRiderReport = async (rep: RiderReport, status: RiderReportStatus) => {
    const adminNote = (reportNotes[rep.reportId] ?? rep.adminNote ?? '').trim().slice(0, 500);
    try {
      await updateDoc(doc(db, 'riderReports', rep.reportId), {
        status,
        adminNote,
        updatedAt: serverTimestamp(),
      });
      await recordAudit(
        'rider_report_update',
        `riderReports/${rep.reportId}`,
        `Rider ${rep.riderName} report marked ${status}`
      );
      notify(`Report ${rep.reportId} updated to ${status}.`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `riderReports/${rep.reportId}`);
    }
  };

  const handleDeleteRiderReport = async (rep: RiderReport) => {
    try {
      await deleteDoc(doc(db, 'riderReports', rep.reportId));
      await recordAudit(
        'delete_rider_report',
        `riderReports/${rep.reportId}`,
        `Deleted report against rider ${rep.riderName}`
      );
      notify('Rider report deleted.', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `riderReports/${rep.reportId}`);
    }
  };

  const handleDeleteRiderReview = async (rev: RiderReview) => {
    try {
      await deleteDoc(doc(db, 'riderReviews', rev.reviewId));
      const remaining = riderReviews.filter(
        (r) => r.riderId === rev.riderId && r.reviewId !== rev.reviewId
      );
      const nextCount = remaining.length;
      const nextAvg =
        nextCount > 0
          ? Number(
              (
                remaining.reduce((acc, r) => acc + (Number(r.rating) || 0), 0) / nextCount
              ).toFixed(2)
            )
          : 0;
      await updateDoc(doc(db, 'publicRiders', rev.riderId), {
        ratingAvg: nextAvg,
        ratingCount: nextCount,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
      scheduleBundlePublish();
      await recordAudit(
        'delete_rider_review',
        `riderReviews/${rev.reviewId}`,
        `Removed review (${rev.rating}/5) for rider ${rev.riderName} on order ${rev.orderId}`
      );
      notify('Rider review removed.', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `riderReviews/${rev.reviewId}`);
    }
  };

  const handleProductsMutated = (mutatedProducts: Product[], deletedIds: string[] = []) => {
    if (!loadedCollectionsRef.current.has('products')) {
      void fetchCollection('products', true);
      return;
    }
    const deleteSet = new Set(deletedIds);
    const mutatedMap = new Map(mutatedProducts.map((p) => [p.productId, p]));
    const base = latestCatalogRef.current.products;
    const kept = base
      .filter((p) => !deleteSet.has(p.productId) && !mutatedMap.has(p.productId));
    const next = [...mutatedProducts, ...kept];
    latestCatalogRef.current.products = next;
    setAdminProducts(next);
    void idbSet('admin_col_products_v2', { ts: Date.now(), data: next });
    scheduleBundlePublish({ products: next });
  };

  const recordAudit = async (
    action: string,
    targetPath: string,
    details: string,
    skipPatch = false
  ) => {
    if (!user) return;
    const logId = `LOG-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    try {
      await setDoc(doc(db, 'auditLogs', logId), {
        logId,
        actorId: user.uid,
        actorEmail: user.email || '',
        action: action.slice(0, 120),
        targetPath: targetPath.slice(0, 200),
        details: details.slice(0, 400),
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      console.warn('Audit log write failed:', err);
    }
    if (skipPatch) return;
    // Patch ONLY the single mutated document (1 read!) instead of re-downloading entire 150-doc collections (2,000+ reads!)
    const parts = targetPath.split('/').filter(Boolean);
    const colName = parts[0] || '';
    const docId = parts.length === 2 ? parts[1] : '';

    const patchSingleDoc = async <T extends object>(
      collectionKey: string,
      firestoreCol: string,
      idField: string,
      currentList: T[],
      setter: React.Dispatch<React.SetStateAction<T[]>>
    ): Promise<T[] | null> => {
      if (!docId || docId.includes('..') || currentList.length === 0) {
        await fetchCollection(collectionKey, true);
        return null;
      }
      try {
        const snap = await getDoc(doc(db, firestoreCol, docId));
        const filtered = currentList.filter(
          (item) => String((item as Record<string, unknown>)[idField]) !== docId
        );
        const updatedList = snap.exists() ? [snap.data() as T, ...filtered] : filtered;
        setter(updatedList);
        const cacheSuffix =
          collectionKey === 'products' ||
          collectionKey === 'shops' ||
          collectionKey === 'categories' ||
          collectionKey === 'locations'
            ? 'v2'
            : 'v1';
        void idbSet(`admin_col_${collectionKey}_${cacheSuffix}`, { ts: Date.now(), data: updatedList });
        return updatedList;
      } catch {
        return null;
      }
    };

    let patchedProducts: Product[] | undefined;
    let patchedShops: Shop[] | undefined;
    let patchedCategories: Category[] | undefined;
    let patchedSlides: HeroSlide[] | undefined;
    let patchedLocations: LocationNode[] | undefined;
    let patchedSettings: PlatformSettings | undefined;
    let patchedBranding: PortalBranding | undefined;

    if (colName === 'products') {
      const next = await patchSingleDoc<Product>('products', 'products', 'productId', latestCatalogRef.current.products, setAdminProducts);
      if (next) {
        patchedProducts = next;
        latestCatalogRef.current.products = next;
      }
    } else if (colName === 'shops') {
      const next = await patchSingleDoc<Shop>('shops', 'shops', 'shopId', latestCatalogRef.current.shops, setAdminShops);
      if (next) {
        patchedShops = next;
        latestCatalogRef.current.shops = next;
      }
    } else if (colName === 'categories') {
      const next = await patchSingleDoc<Category>('categories', 'categories', 'categoryId', latestCatalogRef.current.categories, setAdminCategories);
      if (next) {
        patchedCategories = next;
        latestCatalogRef.current.categories = next;
      }
    } else if (colName === 'heroSlides') {
      const next = await patchSingleDoc<HeroSlide>('heroSlides', 'heroSlides', 'slideId', latestCatalogRef.current.heroSlides, setHeroSlides);
      if (next) {
        next.sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0) || a.slideId.localeCompare(b.slideId));
        patchedSlides = next;
        latestCatalogRef.current.heroSlides = next;
      }
    } else if (colName === 'locations') {
      const next = await patchSingleDoc<LocationNode>('locations', 'locations', 'locationId', latestCatalogRef.current.locations, setAdminLocations);
      if (next) {
        patchedLocations = next;
        latestCatalogRef.current.locations = next;
      }
    } else if (colName === 'platformSettings') {
      try {
        const snap = await getDoc(doc(db, 'platformSettings', 'global'));
        if (snap.exists()) {
          const next = snap.data() as PlatformSettings;
          patchedSettings = next;
          latestCatalogRef.current.settings = next;
          onSettingsUpdated?.(next);
        }
      } catch {
        // Ignore single-doc refresh warning
      }
    } else if (colName === 'portalBranding') {
      try {
        const snap = await getDoc(doc(db, 'portalBranding', 'global'));
        if (snap.exists()) {
          const next = snap.data() as PortalBranding;
          patchedBranding = next;
          latestCatalogRef.current.branding = next;
          onBrandingUpdatedRef.current(next);
        }
      } catch {
        // Ignore single-doc refresh warning
      }
    } else if (colName === 'deliveryPersonnel') {
      await patchSingleDoc<DeliveryPersonnel>('riders', 'deliveryPersonnel', 'riderId', riders, setRiders);
    } else if (colName === 'users') {
      await patchSingleDoc<UserProfile>('customers', 'users', 'uid', customers, setCustomers);
    } else if (colName === 'riderReports') {
      await patchSingleDoc<RiderReport>('riderReports', 'riderReports', 'reportId', riderReports, setRiderReports);
    } else if (colName === 'returns') {
      await patchSingleDoc<ReturnRequest>('returns', 'returns', 'returnId', returns, setReturns);
    }

    // Rebuild single-doc public catalog bundles using IN-MEMORY state (0 extra product/shop reads!)
    if (isCatalogAffectingPath(targetPath)) {
      scheduleBundlePublish({
        ...(patchedProducts ? { products: patchedProducts } : {}),
        ...(patchedShops ? { shops: patchedShops } : {}),
        ...(patchedCategories ? { categories: patchedCategories } : {}),
        ...(patchedSlides ? { heroSlides: patchedSlides } : {}),
        ...(patchedLocations ? { locations: patchedLocations } : {}),
        ...(patchedSettings ? { settings: patchedSettings } : {}),
        ...(patchedBranding ? { branding: patchedBranding } : {}),
      });
    }
  };

  function scheduleBundlePublish(override?: Partial<typeof latestCatalogRef.current>) {
    void clearCatalogCacheTimestamp();
    if (bundlePublishTimerRef.current) {
      window.clearTimeout(bundlePublishTimerRef.current);
    }
    if (override) {
      queuedPublishOverrideRef.current = {
        ...(queuedPublishOverrideRef.current || {}),
        ...override,
      };
    }
    bundlePublishTimerRef.current = window.setTimeout(() => {
      bundlePublishTimerRef.current = null;
      const mergedOverride = queuedPublishOverrideRef.current || undefined;
      queuedPublishOverrideRef.current = null;
      void handlePublishBundle(true, mergedOverride);
    }, 500);
  }

  const handlePublishBundle = async (
    silent = false,
    override?: Partial<typeof latestCatalogRef.current>
  ) => {
    if (publishingBundleRef.current) {
      pendingRepublishRef.current = true;
      if (override) {
        queuedPublishOverrideRef.current = {
          ...(queuedPublishOverrideRef.current || {}),
          ...override,
        };
      }
      return;
    }
    publishingBundleRef.current = true;
    setPublishingBundle(true);
    try {
      const cur = latestCatalogRef.current;
      const merged = {
        locations: override?.locations ?? cur.locations,
        categories: override?.categories ?? cur.categories,
        shops: override?.shops ?? cur.shops,
        products: override?.products ?? cur.products,
        heroSlides: override?.heroSlides ?? cur.heroSlides,
        settings: override?.settings ?? cur.settings,
        branding: override?.branding ?? cur.branding,
      };
      // Reuse in-memory arrays when loaded so publishing costs 0 redundant collection reads!
      const preload = {
        ...(merged.locations.length > 0 ? { locations: merged.locations } : {}),
        ...(merged.categories.length > 0 ? { categories: merged.categories } : {}),
        ...(merged.shops.length > 0 ? { shops: merged.shops } : {}),
        ...(merged.products.length > 0 ? { products: merged.products } : {}),
        ...(merged.heroSlides.length > 0 ? { heroSlides: merged.heroSlides } : {}),
        ...(merged.settings ? { settings: merged.settings } : {}),
        ...(merged.branding ? { branding: merged.branding } : {}),
      };
      const res = await publishCatalogBundle(db, preload);
      await clearCatalogCacheTimestamp();
      if (merged.products.length > 0 && loadedCollectionsRef.current.has('products')) {
        void idbSet('admin_col_products_v2', { ts: Date.now(), version: res.version, data: merged.products });
      }
      if (merged.shops.length > 0 && loadedCollectionsRef.current.has('shops')) {
        void idbSet('admin_col_shops_v2', { ts: Date.now(), version: res.version, data: merged.shops });
      }
      if (merged.categories.length > 0 && loadedCollectionsRef.current.has('categories')) {
        void idbSet('admin_col_categories_v2', { ts: Date.now(), version: res.version, data: merged.categories });
      }
      const summary = `v${res.version} · কাস্টমার বান্ডেল ${Math.ceil(res.bundleBytes / 1024)} KB · রাইডার ${Math.ceil(res.riderBundleBytes / 1024)} KB${
        res.mediaChunks > 0 ? ` · ছবি ${res.mediaChunks} চ্যাংক (${Math.ceil(res.mediaBytes / 1024)} KB)` : ' · সব ছবি URL'
      }`;
      setLastBundleSummary(summary);
      if (!silent) {
        notify(`ক্যাটালগ বান্ডেল পাবলিশ হয়েছে (${summary})`, 'success');
      }
    } catch (err) {
      if (!silent) {
        notify(err instanceof Error ? err.message : 'বান্ডেল পাবলিশ করা যায়নি।', 'error');
      }
      console.warn('Bundle publish warning:', err instanceof Error ? err.message : err);
    } finally {
      publishingBundleRef.current = false;
      setPublishingBundle(false);
      if (pendingRepublishRef.current || queuedPublishOverrideRef.current) {
        const nextOverride = queuedPublishOverrideRef.current || undefined;
        pendingRepublishRef.current = false;
        queuedPublishOverrideRef.current = null;
        void handlePublishBundle(true, nextOverride);
      }
    }
  };

  const neighborhoods = useMemo(
    () => adminLocations.filter((l) => l.type === 'neighborhood'),
    [adminLocations]
  );

  const locationMap = useMemo(
    () => new Map(adminLocations.map((l) => [l.locationId, l])),
    [adminLocations]
  );

  const kpis = useMemo(() => {
    const gmv = orders.reduce((s, o) => s + o.subtotal, 0);
    const deliveryRev = orders.reduce((s, o) => s + o.deliveryCharge, 0);
    const platformRev = orders.reduce((s, o) => s + o.platformFee, 0);
    const taxTotal = orders.reduce((s, o) => s + o.statutoryTax, 0);
    return {
      totalOrders: orders.length,
      completedOrders: orders.filter((o) => o.status === 'Delivered').length,
      cancelledOrders: orders.filter((o) => o.status === 'Cancelled').length,
      returnRequests: returns.filter((r) => r.status === 'Return Requested').length,
      activeShops: adminShops.filter((s) => s.isActive).length,
      activeRiders: riders.filter((r) => r.approvalStatus === 'approved').length,
      activeLocations: neighborhoods.filter((l) => l.isActive).length,
      customerCount: customers.filter((c) => c.role === 'customer').length,
      gmv,
      deliveryRev,
      platformRev,
      taxTotal,
    };
  }, [orders, returns, adminShops, riders, neighborhoods, customers]);

  const locationDemandChart = useMemo(() => {
    const counts: Record<string, { area: string; orders: number }> = {};
    neighborhoods.forEach((l) => {
      counts[l.locationId] = { area: l.name, orders: 0 };
    });
    orders.forEach((o) => {
      const key = o.locationId || o.neighborhoodId;
      if (!counts[key]) {
        counts[key] = { area: o.locationLabel || key, orders: 0 };
      }
      counts[key].orders += 1;
    });
    return Object.values(counts);
  }, [neighborhoods, orders]);

  /**
   * Syncs the non-PII dispatch record (/publicRiders/{riderId}) whenever Admin
   * approves, suspends, or updates assigned locations for a rider.
   */
  const syncPublicRiderRecord = async (
    rider: DeliveryPersonnel,
    overrides?: Partial<Pick<DeliveryPersonnel, 'approvalStatus' | 'assignedLocationIds' | 'isOnline'>>
  ) => {
    const approvalStatus = overrides?.approvalStatus ?? rider.approvalStatus;
    const assignedLocationIds = overrides?.assignedLocationIds ?? rider.assignedLocationIds;
    const isOnline = overrides?.isOnline ?? rider.isOnline;
    if (approvalStatus === 'pending') return;

    const rReviews = riderReviews.filter((rev) => rev.riderId === rider.riderId);
    const ratingCount = rReviews.length;
    const ratingAvg =
      ratingCount > 0
        ? Number(
            (rReviews.reduce((acc, rev) => acc + (Number(rev.rating) || 0), 0) / ratingCount).toFixed(2)
          )
        : 0;
    const completedDeliveries = Math.max(
      rider.completedDeliveries || 0,
      orders.filter((o) => o.riderId === rider.riderId && o.status === 'Delivered').length
    );

    await setDoc(doc(db, 'publicRiders', rider.riderId), {
      riderId: rider.riderId,
      displayName: rider.fullName.slice(0, 120),
      phone: (rider.phone || '').slice(0, 30),
      vehicleType: rider.vehicleType,
      ratingAvg,
      ratingCount,
      completedDeliveries,
      assignedLocationIds: Array.from(new Set(assignedLocationIds.filter(Boolean))).slice(0, 20),
      approvalStatus: approvalStatus === 'approved' ? 'approved' : 'suspended',
      isOnline: approvalStatus === 'approved' ? Boolean(isOnline) : false,
      updatedAt: serverTimestamp(),
    });
  };

  // Explicit Admin-only action: writes 6-level Bogura/Matidali draft hierarchy (ALL isActive: false) + categories + pricing
  const handleInitBoguraLaunch = async () => {
    if (!isSuperAdmin) return;
    setInitializing(true);
    try {
      const batch = writeBatch(db);
      for (const loc of BOGURA_MATIDALI_DRAFT_LOCATIONS) {
        const exists = adminLocations.some((l) => l.locationId === loc.locationId);
        if (!exists) {
          batch.set(doc(db, 'locations', loc.locationId), {
            ...loc,
            isActive: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }
      DEFAULT_CATEGORIES_TEMPLATE.forEach((cat) => {
        if (!adminCategories.some((c) => c.categoryId === cat.categoryId)) {
          batch.set(doc(db, 'categories', cat.categoryId), {
            ...cat,
            updatedAt: serverTimestamp(),
          });
        }
      });
      batch.set(
        doc(db, 'platformSettings', 'global'),
        {
          ...DEFAULT_PLATFORM_SETTINGS,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      await batch.commit();
      await recordAudit(
        'init_bogura_draft',
        'locations/bangladesh..bogura-sadar-matidali-main',
        'Created 6-level Bogura/Matidali draft hierarchy (all inactive) with zero fake shops or riders'
      );
      notify(
        'Bogura / Matidali 6-level draft hierarchy created (ALL INACTIVE). Activate records manually in Locations.',
        'success'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'batch-init-bogura-draft');
    } finally {
      setInitializing(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTimeout = Math.max(1, Math.min(120, Number(draftSettings.orderTimeoutMinutes) || 10));
    const cleanWhatsApp = (draftSettings.supportWhatsApp || '').trim().slice(0, 300);
    const cleanFacebook = (draftSettings.facebookPageUrl || '').trim().slice(0, 300);
    const nextSettings: PlatformSettings = {
      ...draftSettings,
      orderTimeoutMinutes: cleanTimeout,
      supportWhatsApp: cleanWhatsApp,
      facebookPageUrl: cleanFacebook,
      settingsId: 'global',
    };
    try {
      await setDoc(doc(db, 'platformSettings', 'global'), {
        ...nextSettings,
        updatedAt: serverTimestamp(),
      });
      setDraftSettings(nextSettings);
      latestCatalogRef.current.settings = nextSettings;
      onSettingsUpdated?.(nextSettings);
      await recordAudit(
        'update_pricing',
        'platformSettings/global',
        `Tax=${draftSettings.statutoryTaxPercent}%, timeout=${cleanTimeout}m, support updated`
      );
      notify('সেটিংস সাথে সাথেই সংরক্ষণ হয়েছে।', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'platformSettings/global');
    }
  };

  const handleToggleRiderLocation = async (r: DeliveryPersonnel, locationId: string) => {
    const current = new Set<string>([r.locationId, ...(r.assignedLocationIds || [])].filter(Boolean));
    if (current.has(locationId)) {
      if (current.size <= 1) {
        notify('A rider must stay assigned to at least one location.', 'error');
        return;
      }
      current.delete(locationId);
    } else {
      current.add(locationId);
    }
    const nextList = Array.from(current);
    try {
      await updateDoc(doc(db, 'deliveryPersonnel', r.riderId), {
        locationId: nextList[0],
        assignedLocationIds: nextList,
        updatedAt: serverTimestamp(),
      });
      await syncPublicRiderRecord(r, { assignedLocationIds: nextList });
      scheduleBundlePublish();
      await recordAudit(
        'rider_location_assignment',
        `deliveryPersonnel/${r.riderId}`,
        `Assigned locations: ${nextList.join(', ')}`
      );
      notify(`Updated authorized locations for ${r.fullName}.`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `deliveryPersonnel/${r.riderId}`);
    }
  };

  const handleRiderApproval = async (r: DeliveryPersonnel, status: 'approved' | 'suspended') => {
    try {
      await updateDoc(doc(db, 'deliveryPersonnel', r.riderId), {
        approvalStatus: status,
        ...(status === 'suspended' ? { isOnline: false } : {}),
        updatedAt: serverTimestamp(),
      });
      await syncPublicRiderRecord(r, {
        approvalStatus: status,
        isOnline: status === 'suspended' ? false : r.isOnline,
      });
      scheduleBundlePublish();
      await recordAudit(
        'rider_status',
        `deliveryPersonnel/${r.riderId}`,
        `Set approvalStatus=${status}`
      );
      notify(`${r.fullName} marked ${status}.`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `deliveryPersonnel/${r.riderId}`);
    }
  };

  const feeMethodLabel = (m?: RiderFeePaymentMethod): string => {
    if (m === 'cash') return 'ক্যাশ';
    if (m === 'bkash') return 'বিকাশ';
    if (m === 'nagad') return 'নগদ';
    if (m === 'rocket') return 'রকেট';
    if (m === 'other') return 'অন্যান্য';
    return 'ক্যাশ / ম্যানুয়াল';
  };

  const handleApproveRiderPlatformFee = async (
    r: DeliveryPersonnel,
    approveDeliveries: number,
    platformFeeAmount: number,
    opts?: {
      riderIncome?: number;
      method?: RiderFeePaymentMethod;
      proofNote?: string;
      submittedAtMs?: number;
      clearSubmission?: boolean;
    }
  ) => {
    const cleanCount = Math.max(1, Math.floor(Number(approveDeliveries) || 0));
    const cleanFee = Math.max(0, Math.round(Number(platformFeeAmount) || 0));
    const cleanIncome =
      opts?.riderIncome !== undefined
        ? Math.max(0, Math.round(Number(opts.riderIncome) || 0))
        : cleanCount * 20;
    if (cleanCount <= 0) {
      notify('অন্তত ১টি ডেলিভারি সংখ্যা দিন।', 'error');
      return;
    }
    setApprovingFeeRiderId(r.riderId);
    try {
      const nowMs = Date.now();
      const nextApprovedCount = Math.max(0, (Number(r.approvedDeliveredCount) || 0) + cleanCount);
      const nextPaidFee = Math.max(0, (Number(r.paidPlatformFeeTotal) || 0) + cleanFee);
      const newEntry: RiderFeeApproval = {
        approvalId: `FEE-${nowMs}`,
        deliveries: cleanCount,
        platformFee: cleanFee,
        riderIncome: cleanIncome,
        method: opts?.method || 'cash',
        ...(opts?.proofNote ? { proofNote: opts.proofNote.slice(0, 300) } : {}),
        ...(opts?.submittedAtMs ? { submittedAtMs: opts.submittedAtMs } : {}),
        approvedAtMs: nowMs,
      };
      const prevApprovals = Array.isArray(r.feeApprovals) ? r.feeApprovals : [];
      const nextApprovals = [newEntry, ...prevApprovals].slice(0, 40);

      // Single document write (0 extra reads, no catalog bundle rebuild)
      await updateDoc(doc(db, 'deliveryPersonnel', r.riderId), {
        approvedDeliveredCount: nextApprovedCount,
        paidPlatformFeeTotal: nextPaidFee,
        lastFeeApprovedAtMs: nowMs,
        feeApprovals: nextApprovals,
        ...(opts?.clearSubmission ? { pendingFeeSubmission: null } : {}),
        updatedAt: serverTimestamp(),
      });

      const updatedRiders = riders.map((item) =>
        item.riderId === r.riderId
          ? {
              ...item,
              approvedDeliveredCount: nextApprovedCount,
              paidPlatformFeeTotal: nextPaidFee,
              lastFeeApprovedAtMs: nowMs,
              feeApprovals: nextApprovals,
              ...(opts?.clearSubmission ? { pendingFeeSubmission: null } : {}),
            }
          : item
      );
      setRiders(updatedRiders);
      setOngoingWithdrawRiders((prev) => prev.filter((item) => item.riderId !== r.riderId));
      void idbSet('admin_col_riders_v1', { ts: nowMs, data: updatedRiders });
      notify(
        `${r.fullName}-এর ${cleanCount}টি ডেলিভারি (ইনকাম ${formatBDT(cleanIncome)} · ফি ${formatBDT(cleanFee)}) পেইড হিসেবে এপ্রুভ হয়েছে।`,
        'success'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `deliveryPersonnel/${r.riderId}`);
    } finally {
      setApprovingFeeRiderId(null);
    }
  };

  const handleRejectRiderFeeSubmission = async (r: DeliveryPersonnel) => {
    const sub = r.pendingFeeSubmission;
    if (!sub || sub.status !== 'ongoing') return;
    setApprovingFeeRiderId(r.riderId);
    try {
      const nowMs = Date.now();
      const note = (feeRejectNotes[r.riderId] || '').trim().slice(0, 300) || 'তথ্য/প্রুফ মেলেনি, পুনরায় যাচাই করে পাঠান।';
      const rejectedSub: RiderFeeSubmission = {
        ...sub,
        status: 'rejected',
        reviewedAtMs: nowMs,
        adminNote: note,
      };
      delete rejectedSub.proofImageDataUrl;
      await updateDoc(doc(db, 'deliveryPersonnel', r.riderId), {
        pendingFeeSubmission: rejectedSub,
        updatedAt: serverTimestamp(),
      });
      const updatedRiders = riders.map((item) =>
        item.riderId === r.riderId ? { ...item, pendingFeeSubmission: rejectedSub } : item
      );
      setRiders(updatedRiders);
      setOngoingWithdrawRiders((prev) => prev.filter((item) => item.riderId !== r.riderId));
      void idbSet('admin_col_riders_v1', { ts: nowMs, data: updatedRiders });
      setFeeRejectNotes((prev) => {
        const next = { ...prev };
        delete next[r.riderId];
        return next;
      });
      notify(`${r.fullName}-এর পেমেন্ট সাবমিশন রিজেক্ট করা হয়েছে।`, 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `deliveryPersonnel/${r.riderId}`);
    } finally {
      setApprovingFeeRiderId(null);
    }
  };

  const handleReassignOrderRider = async (orderOrOrders: Order | Order[], nextRiderId: string) => {
    const targets = Array.isArray(orderOrOrders) ? orderOrOrders : [orderOrOrders];
    if (targets.length === 0) return;
    const primary = targets[0];
    const refLabel =
      targets.length > 1 ? primary.parentCheckoutId || primary.orderId : primary.orderId;
    try {
      const batch = writeBatch(db);
      if (!nextRiderId) {
        for (const target of targets) {
          batch.update(doc(db, 'orders', target.orderId), {
            riderId: '',
            riderName: '',
            riderPhone: '',
            riderVehicle: '',
            status: 'Pending',
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
        await recordAudit(
          'order_unassign_rider',
          `orders/${primary.orderId}`,
          `Removed rider ${primary.riderId} from ${refLabel} (${targets.length} shop order(s)); returned to Pending`
        );
        notify(`Order ${refLabel} unassigned and returned to Pending.`, 'success');
        return;
      }

      const rider = riders.find((r) => r.riderId === nextRiderId && r.approvalStatus === 'approved');
      if (!rider) {
        notify('Select an approved rider.', 'error');
        return;
      }
      for (const target of targets) {
        const nextStatus =
          target.status === 'Pending' || target.status === 'Confirmed' ? 'Accepted' : target.status;
        batch.update(doc(db, 'orders', target.orderId), {
          riderId: rider.riderId,
          riderName: rider.fullName,
          riderPhone: rider.phone,
          riderVehicle: rider.vehicleType,
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();

      const shopNamesLabel = Array.from(new Set(targets.map((o) => o.shopName))).join(' + ');
      const notifId = `NOTIF-REASSIGN-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      await setDoc(doc(db, 'notifications', notifId), {
        notificationId: notifId,
        recipientId: rider.riderId,
        title:
          targets.length > 1
            ? `Assigned Order ${refLabel} (${targets.length} shops)`
            : `Assigned Order ${primary.orderId}`,
        body: `Super Admin assigned you to deliver from ${shopNamesLabel} (${primary.locationLabel || primary.locationId}).`,
        type: 'order_update',
        orderId: primary.orderId,
        isRead: false,
        createdAt: serverTimestamp(),
      });

      await recordAudit(
        'order_reassign_rider',
        `orders/${primary.orderId}`,
        `Reassigned ${refLabel} (${targets.length} shop order(s)) from ${primary.riderId || 'none'} to ${rider.riderId} (${rider.fullName})`
      );
      notify(
        `Order ${refLabel} assigned to ${rider.fullName}. Previous rider access revoked.`,
        'success'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${primary.orderId}`);
    }
  };

  const handleReturnDecision = async (
    ret: ReturnRequest,
    decision: 'Return Approved' | 'Rejected' | 'Refunded'
  ) => {
    try {
      await updateDoc(doc(db, 'returns', ret.returnId), {
        status: decision,
        adminNote: `Processed by admin (${decision})`,
        updatedAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'orders', ret.orderId), {
        status: decision === 'Rejected' ? 'Delivered' : decision,
        ...(decision === 'Refunded' ? { paymentStatus: 'refunded' } : {}),
        updatedAt: serverTimestamp(),
      });
      if (decision === 'Refunded') {
        const txId = `TX-REF-${Date.now()}`;
        await setDoc(doc(db, 'transactions', txId), {
          txId,
          orderId: ret.orderId,
          type: 'refund',
          productSubtotal: -ret.refundAmount,
          deliveryFee: ret.returnFeeCharged,
          platformFee: 0,
          statutoryTax: 0,
          riderEarnings: 0,
          note: `Refund for ${ret.faultType} return`,
          recordedBy: user?.uid || 'admin',
          createdAt: serverTimestamp(),
        });
      }
      await recordAudit('return_decision', `returns/${ret.returnId}`, `Decision=${decision}`);
      notify(`Return ${ret.returnId} updated to ${decision}.`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `returns/${ret.returnId}`);
    }
  };

  if (!user || !isSuperAdmin) {
    return (
      <EmailPasswordSignInCard
        title="Super Admin Portal"
        subtitle="Sign in with your configured administrator email and password. Public Admin registration is disabled."
        icon={<ShieldAlert className="w-5 h-5 text-emerald-700" />}
        allowRegistration={false}
        emailPlaceholder="example@gmail.com"
      />
    );
  }

  const openReportsCount = riderReports.filter((r) => r.status === 'Open').length;
  const pendingWithdrawCount = ongoingWithdrawRiders.length;

  const navItems: Array<{ id: AdminSection; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'locations', label: 'Locations', icon: <MapPin className="w-4 h-4" /> },
    { id: 'shops', label: 'Shops', icon: <Store className="w-4 h-4" /> },
    { id: 'products', label: 'Products', icon: <Package className="w-4 h-4" /> },
    { id: 'categories', label: 'Categories', icon: <Tag className="w-4 h-4" /> },
    { id: 'banners', label: 'Banners / Slider', icon: <ImageIcon className="w-4 h-4" /> },
    { id: 'branding', label: 'Header Logos', icon: <Palette className="w-4 h-4" /> },
    {
      id: 'riders',
      label: 'Delivery Riders',
      icon: <Truck className="w-4 h-4" />,
      badge: pendingWithdrawCount > 0 ? pendingWithdrawCount : undefined,
    },
    {
      id: 'reports',
      label: 'Rider Reports',
      icon: <Flag className="w-4 h-4" />,
      badge: openReportsCount > 0 ? openReportsCount : undefined,
    },
    { id: 'customers', label: 'Customers', icon: <Users className="w-4 h-4" /> },
    { id: 'orders', label: 'Orders', icon: <ShoppingBag className="w-4 h-4" /> },
    { id: 'chats', label: 'Chat Monitoring', icon: <MessageSquare className="w-4 h-4" /> },
    { id: 'returns', label: 'Returns', icon: <RotateCcw className="w-4 h-4" /> },
    { id: 'ledger', label: 'Financials', icon: <Receipt className="w-4 h-4" /> },
    { id: 'pricing', label: 'System Settings', icon: <Settings className="w-4 h-4" /> },
    { id: 'analytics', label: 'Analytics & Logs', icon: <BarChart3 className="w-4 h-4" /> },
  ];

  const approvedRiders = riders.filter((r) => r.approvalStatus === 'approved');

  return (
    <div className="max-w-[1440px] mx-auto flex flex-col lg:flex-row min-h-[calc(100vh-64px)]">
      <aside className="lg:w-60 border-b lg:border-b-0 lg:border-r border-slate-200 p-4 bg-slate-50/70 shrink-0">
        <div className="flex items-center justify-between px-3 mb-2 gap-2">
          <p className="text-xs font-medium text-slate-500">Super Admin</p>
          <button
            type="button"
            onClick={() => void handleRefreshCurrentTab()}
            disabled={tabRefreshing}
            title="বর্তমান ট্যাবের ডেটা নতুন করে লোড করুন"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-emerald-700 bg-white border border-emerald-200 rounded-md hover:bg-emerald-50 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${tabRefreshing ? 'animate-spin' : ''}`} />
            রিফ্রেশ
          </button>
        </div>
        <a
          href="/catalog"
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            window.history.pushState({}, '', '/catalog');
            window.dispatchEvent(new PopStateEvent('popstate'));
          }}
          className="mb-3 flex items-center justify-between gap-2 px-3 py-2 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2 min-w-0">
            <Layers className="w-3.5 h-3.5 shrink-0 text-blue-700" />
            <span className="truncate">মাস্টার পণ্য পোর্টাল</span>
          </span>
          <ExternalLink className="w-3.5 h-3.5 shrink-0 text-blue-600" />
        </a>
        <nav className="flex lg:flex-col gap-1 overflow-x-auto no-scrollbar">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`flex items-center justify-between gap-2 px-3 py-2 text-sm rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                section === item.id
                  ? 'bg-emerald-700 text-white font-medium'
                  : 'text-slate-700 hover:bg-slate-200/70'
              }`}
            >
              <span className="flex items-center gap-2.5">
                {item.icon}
                {item.label}
              </span>
              {item.badge !== undefined && (
                <span
                  className={`text-[10px] font-bold font-mono px-1.5 py-0.5 rounded-full ${
                    section === item.id
                      ? 'bg-white text-red-700'
                      : 'bg-red-600 text-white'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="mt-6 pt-4 border-t border-slate-200 space-y-2.5">
          <button
            type="button"
            onClick={() => void handlePublishBundle(false)}
            disabled={publishingBundle}
            className="w-full py-2 px-3 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-60 cursor-pointer leading-snug"
          >
            {publishingBundle ? 'বান্ডেল তৈরি হচ্ছে...' : 'ক্যাটালগ বান্ডেল পাবলিশ (১ রিড)'}
          </button>
          {lastBundleSummary && (
            <p className="text-[10px] text-emerald-700 px-1 leading-snug">{lastBundleSummary}</p>
          )}
          <button
            type="button"
            onClick={() => void handleInitBoguraLaunch()}
            disabled={initializing}
            className="w-full py-2 px-3 text-xs font-medium border border-slate-300 bg-white rounded-lg hover:bg-slate-100 cursor-pointer leading-snug"
          >
            {initializing ? 'Creating Draft...' : 'Create Bogura / Matidali Draft Hierarchy'}
          </button>
          <p className="text-[10px] text-slate-500 px-1">
            All draft locations start inactive. No fake shops or riders are added.
          </p>
          <button
            type="button"
            onClick={() => void signOut()}
            className="w-full py-2 px-3 text-xs font-semibold border border-red-200 text-red-700 bg-white rounded-lg hover:bg-red-50 cursor-pointer inline-flex items-center justify-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            সাইন আউট
          </button>
        </div>
      </aside>

      <main className="flex-1 p-5 sm:p-8 space-y-6 min-w-0">
        {ongoingWithdrawRiders.length > 0 && section !== 'riders' && (
          <div className="border border-sky-200 bg-sky-50 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5 text-xs sm:text-sm text-sky-950">
              <p className="font-bold">
                রাইডার উইথড্র রিকুয়েস্ট এসেছে ({ongoingWithdrawRiders.length}টি পেন্ডিং রিভিউ)
              </p>
              <p className="text-xs text-sky-800">
                {ongoingWithdrawRiders
                  .map((wr) => {
                    const sub = wr.pendingFeeSubmission;
                    return sub
                      ? `${wr.fullName} (${sub.deliveries} অর্ডার · ইনকাম ${formatBDT(sub.riderIncome)} · ফি ${formatBDT(sub.platformFee)})`
                      : wr.fullName;
                  })
                  .join(' · ')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSection('riders')}
              className="px-3.5 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 cursor-pointer shrink-0 whitespace-nowrap"
            >
              রিভিউ ও এপ্রুভ করুন →
            </button>
          </div>
        )}
        {section === 'overview' && (
          <div className="space-y-6">
            <div>
              <h1 className="font-display text-2xl font-bold text-slate-900">Executive Overview</h1>
              <p className="text-sm text-slate-600">
                Centralized Super Admin control over manual locations, shops, products, riders, orders, and chat monitoring.
              </p>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {[
                { label: 'Active neighborhoods', value: String(kpis.activeLocations) },
                { label: 'Active shops', value: String(kpis.activeShops) },
                { label: 'Approved riders', value: String(kpis.activeRiders) },
                { label: 'Customers', value: String(kpis.customerCount) },
                { label: 'Gross order value', value: formatBDT(kpis.gmv) },
                { label: 'Delivery revenue', value: formatBDT(kpis.deliveryRev) },
                { label: 'Platform fee (separate)', value: formatBDT(kpis.platformRev) },
                { label: 'Statutory VAT / Tax', value: formatBDT(kpis.taxTotal) },
              ].map((stat) => (
                <div key={stat.label} className="border border-slate-200 rounded-xl p-4 bg-white">
                  <p className="text-xs text-slate-500">{stat.label}</p>
                  <p className="text-xl font-bold font-mono text-slate-900 tabular-nums mt-1">{stat.value}</p>
                </div>
              ))}
            </div>
            <div className="border border-slate-200 rounded-xl p-6 bg-white">
              <h2 className="text-base font-semibold text-slate-900 mb-4">Location-wise order demand</h2>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={locationDemandChart}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="area" tick={{ fontSize: 12 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Bar dataKey="orders" fill="#047857" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        )}

        {section === 'locations' && (
          <LocationManagementSection
            locations={adminLocations}
            shops={adminShops}
            riders={riders}
            orders={orders}
            onAudit={recordAudit}
          />
        )}

        {(section === 'shops' || section === 'products' || section === 'categories') && (
          <CatalogManagementSection
            mode={section}
            locations={adminLocations}
            categories={adminCategories}
            shops={adminShops}
            products={adminProducts}
            onAudit={recordAudit}
            onProductsMutated={handleProductsMutated}
            productShopFilter={productShopFilter}
            onChangeProductShopFilter={setProductShopFilter}
            onOpenShopProducts={(shopId) => {
              setProductShopFilter(shopId);
              setSection('products');
            }}
          />
        )}

        {section === 'banners' && (
          <HeroBannerManagementSection
            slides={heroSlides}
            categories={adminCategories}
            shops={adminShops}
            onAudit={recordAudit}
          />
        )}

        {section === 'branding' && (
          <PortalBrandingSection
            branding={branding}
            onBrandingUpdated={onBrandingUpdated}
            onAudit={recordAudit}
          />
        )}

        {section === 'riders' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900">Delivery Personnel Management</h1>
                <p className="text-sm text-slate-600">
                  Approve/suspend riders, review withdraw requests, and assign active neighborhoods.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  void fetchCollection('riders', true);
                  void fetchCollection('riderReviews', true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                রাইডার রিফ্রেশ
              </button>
            </div>
            <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white">
              {riders.length === 0 ? (
                <p className="p-8 text-center text-sm text-slate-500">No riders registered yet.</p>
              ) : (
                [...riders]
                  .sort((a, b) => {
                    const aPending = a.pendingFeeSubmission?.status === 'ongoing' ? 1 : 0;
                    const bPending = b.pendingFeeSubmission?.status === 'ongoing' ? 1 : 0;
                    if (aPending !== bPending) return bPending - aPending;
                    return (
                      (Number(b.pendingFeeSubmission?.submittedAtMs) || 0) -
                      (Number(a.pendingFeeSubmission?.submittedAtMs) || 0)
                    );
                  })
                  .map((r) => {
                  const assignedSet = new Set([r.locationId, ...(r.assignedLocationIds || [])].filter(Boolean));
                  const activeOrderCount = orders.filter(
                    (o) => o.riderId === r.riderId && ACTIVE_ORDER_STATUSES.includes(o.status)
                  ).length;

                  return (
                    <div key={r.riderId} className="p-5 space-y-3">
                      <div className="flex flex-wrap justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-semibold text-slate-900">{r.fullName}</p>
                            <span
                              className={`text-[11px] font-medium px-2 py-0.5 rounded ${
                                r.approvalStatus === 'approved'
                                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                  : r.approvalStatus === 'pending'
                                    ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                    : 'bg-red-50 text-red-700 border border-red-200'
                              }`}
                            >
                              {r.approvalStatus}
                            </span>
                            <span
                              className={`text-[11px] font-medium px-2 py-0.5 rounded ${
                                r.isOnline
                                  ? 'bg-sky-50 text-sky-800 border border-sky-200'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {r.isOnline ? 'Online' : 'Offline'}
                            </span>
                            {(() => {
                              const openCount = riderReports.filter(
                                (rep) => rep.riderId === r.riderId && rep.status === 'Open'
                              ).length;
                              if (openCount === 0) return null;
                              return (
                                <button
                                  type="button"
                                  onClick={() => setSection('reports')}
                                  className="text-[11px] font-semibold px-2 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 cursor-pointer inline-flex items-center gap-1"
                                >
                                  <Flag className="w-3 h-3" />
                                  {openCount} open report{openCount === 1 ? '' : 's'}
                                </button>
                              );
                            })()}
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {r.phone} · {r.vehicleType} · NID ****{r.nidLastFour} · Active orders:{' '}
                            <strong className="font-mono text-slate-800">{activeOrderCount}</strong>
                          </p>
                        </div>
                        <div className="flex items-center gap-3">
                          {r.approvalStatus !== 'approved' && (
                            <button
                              type="button"
                              onClick={() => void handleRiderApproval(r, 'approved')}
                              className="px-3 py-1.5 text-xs font-medium bg-emerald-700 text-white rounded-lg cursor-pointer"
                            >
                              Approve
                            </button>
                          )}
                          {r.approvalStatus !== 'suspended' && (
                            <button
                              type="button"
                              onClick={() => void handleRiderApproval(r, 'suspended')}
                              className="px-3 py-1.5 text-xs font-medium border border-red-200 text-red-700 rounded-lg cursor-pointer"
                            >
                              Suspend
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="pt-2 border-t border-slate-100">
                        <p className="text-[11px] font-medium text-slate-500 mb-1.5">
                          Assign authorized neighborhood/mohalla locations:
                        </p>
                        {neighborhoods.length === 0 ? (
                          <p className="text-xs text-slate-500">No neighborhoods created yet.</p>
                        ) : (
                          <div className="flex flex-wrap gap-3">
                            {neighborhoods.map((loc) => {
                              const parent = loc.parentId ? locationMap.get(loc.parentId) : undefined;
                              return (
                                <label
                                  key={loc.locationId}
                                  className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    checked={assignedSet.has(loc.locationId)}
                                    onChange={() => void handleToggleRiderLocation(r, loc.locationId)}
                                  />
                                  {loc.name}
                                  {parent ? ` (${parent.name})` : ''}
                                  {!loc.isActive ? ' [Inactive]' : ''}
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                      {/* Platform Fee Approval (Paid / Pending) */}
                      {(() => {
                        const completedOrders = orders
                          .filter((o) => o.riderId === r.riderId && isOrderIncomeUnlocked(o))
                          .sort((a, b) => {
                            const ta = getOrderUnlockMs(a);
                            const tb = getOrderUnlockMs(b);
                            if (ta !== tb) return ta - tb;
                            return a.orderId.localeCompare(b.orderId);
                          });
                        const totalDelivered = completedOrders.length;
                        const approvalsList = Array.isArray(r.feeApprovals) ? r.feeApprovals : [];
                        const approvedCount = Math.max(0, Number(r.approvedDeliveredCount) || 0);
                        const approvedCutoffMs =
                          approvalsList.length > 0
                            ? Math.max(0, ...approvalsList.map((ap) => Number(ap.submittedAtMs) || Number(ap.approvedAtMs) || 0))
                            : Math.max(0, Number(r.lastFeeApprovedAtMs) || 0);
                        const paidIds = new Set<string>();
                        if (approvedCutoffMs > 0) {
                          const eligibleOlder = completedOrders.filter((o) => {
                            const ts = getOrderUnlockMs(o);
                            return ts > 0 ? ts <= approvedCutoffMs : false;
                          });
                          if (approvalsList.length > 0) {
                            eligibleOlder.forEach((o) => {
                              paidIds.add(o.orderId);
                            });
                          }
                          if (paidIds.size < approvedCount) {
                            const fallbackPool = eligibleOlder.length > 0 ? eligibleOlder : completedOrders;
                            for (const o of fallbackPool) {
                              if (paidIds.size >= approvedCount) break;
                              paidIds.add(o.orderId);
                            }
                          }
                        } else if (approvedCount > 0) {
                          completedOrders.slice(0, approvedCount).forEach((o) => paidIds.add(o.orderId));
                        }
                        const pendingOrders = completedOrders.filter((o) => !paidIds.has(o.orderId));
                        const pendingCount = pendingOrders.length;
                        const defaultUnitFee = Number(settings.weightTiers?.[0]?.platformFee) || 7;
                        const pendingFeeTotal = pendingOrders.reduce(
                          (sum, ord) =>
                            sum +
                            (typeof ord.platformFee === 'number' && Number.isFinite(ord.platformFee)
                              ? ord.platformFee
                              : defaultUnitFee),
                          0
                        );
                        const pendingSub = r.pendingFeeSubmission;
                        const isOngoingSub = pendingSub?.status === 'ongoing';
                        const elapsedMin = isOngoingSub && pendingSub
                          ? Math.max(0, Math.floor((Date.now() - (Number(pendingSub.submittedAtMs) || Date.now())) / 60_000))
                          : 0;
                        const lastApprovedLabel = r.lastFeeApprovedAtMs
                          ? new Date(r.lastFeeApprovedAtMs).toLocaleString('bn-BD', {
                              day: '2-digit',
                              month: 'short',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : '';

                        return (
                          <div className="pt-3 border-t border-slate-100 space-y-2.5">
                            {isOngoingSub && pendingSub && (
                              <div className="bg-sky-50 border border-sky-200 rounded-lg p-3.5 space-y-2.5">
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                  <div className="space-y-0.5 text-xs">
                                    <p className="font-bold text-sky-950">
                                      উইথড্র রিকুয়েস্ট (অনগোয়িং) · {feeMethodLabel(pendingSub.method)} · {pendingSub.deliveries} ডেলিভারি
                                    </p>
                                    <p className="text-slate-700 font-mono tabular-nums">
                                      প্ল্যাটফর্ম ফি: <strong>{formatBDT(pendingSub.platformFee)}</strong> · রাইডার ইনকাম: <strong className="text-emerald-700">{formatBDT(pendingSub.riderIncome)}</strong>
                                    </p>
                                    <p className={`text-[11px] font-medium ${elapsedMin >= 30 ? 'text-red-700' : 'text-sky-800'}`}>
                                      সাবমিট: {new Date(pendingSub.submittedAtMs).toLocaleString('bn-BD', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} · {elapsedMin} মিনিট হয়েছে{elapsedMin >= 30 ? ' (৩০ মিনিট অতিক্রান্ত!)' : ''}
                                    </p>
                                    {pendingSub.proofNote && (
                                      <p className="text-xs text-slate-800 pt-0.5">
                                        <strong>প্রুফ / TrxID:</strong> {pendingSub.proofNote}
                                      </p>
                                    )}
                                  </div>
                                  {pendingSub.proofImageDataUrl && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setProofPreviewSrc({
                                          label: `${r.fullName} — পেমেন্ট প্রুফ`,
                                          src: pendingSub.proofImageDataUrl!,
                                        })
                                      }
                                      className="w-16 h-16 rounded-lg overflow-hidden border border-sky-300 bg-white shrink-0 cursor-pointer"
                                      title="বড় করে দেখুন"
                                    >
                                      <img
                                        src={pendingSub.proofImageDataUrl}
                                        alt="Rider payment proof"
                                        className="w-full h-full object-cover"
                                      />
                                    </button>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-sky-200/70">
                                  <button
                                    type="button"
                                    disabled={approvingFeeRiderId === r.riderId}
                                    onClick={() =>
                                      void handleApproveRiderPlatformFee(
                                        r,
                                        pendingSub.deliveries,
                                        pendingSub.platformFee,
                                        {
                                          riderIncome: pendingSub.riderIncome,
                                          method: pendingSub.method,
                                          proofNote: pendingSub.proofNote,
                                          submittedAtMs: pendingSub.submittedAtMs,
                                          clearSubmission: true,
                                        }
                                      )
                                    }
                                    className="px-3.5 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                                  >
                                    {approvingFeeRiderId === r.riderId
                                      ? 'এপ্রুভ হচ্ছে...'
                                      : `পুরোটাই এপ্রুভ করুন (পেইড · ${pendingSub.deliveries} অর্ডার · ${formatBDT(pendingSub.riderIncome)})`}
                                  </button>
                                  <input
                                    type="text"
                                    placeholder="রিজেক্ট কারণ (ঐচ্ছিক)"
                                    value={feeRejectNotes[r.riderId] || ''}
                                    onChange={(e) =>
                                      setFeeRejectNotes((prev) => ({
                                        ...prev,
                                        [r.riderId]: e.target.value,
                                      }))
                                    }
                                    className="px-2.5 py-1.5 text-xs border border-slate-300 bg-white rounded-lg w-44"
                                  />
                                  <button
                                    type="button"
                                    disabled={approvingFeeRiderId === r.riderId}
                                    onClick={() => void handleRejectRiderFeeSubmission(r)}
                                    className="px-3 py-1.5 text-xs font-semibold border border-red-300 text-red-700 bg-white rounded-lg hover:bg-red-50 disabled:opacity-50 cursor-pointer"
                                  >
                                    রিজেক্ট
                                  </button>
                                </div>
                              </div>
                            )}

                            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
                              <div className="space-y-0.5 text-xs">
                                <p className="font-semibold text-slate-900">
                                  প্ল্যাটফর্ম ফি ও উইথড্র হিসাব (প্রতি অর্ডার ফি {formatBDT(defaultUnitFee)} · একই গ্রামে ডেলিভারি ৳20, ভিন্ন গ্রামে ৳60)
                                </p>
                                <p className="text-slate-600 font-mono tabular-nums">
                                  মোট সম্পন্ন: <strong>{totalDelivered}</strong> ·{' '}
                                  <span className="text-emerald-700 font-semibold">
                                    পেইড: {approvedCount} ({formatBDT(Number(r.paidPlatformFeeTotal) || 0)})
                                  </span>{' '}
                                  ·{' '}
                                  <span className="text-amber-700 font-semibold">
                                    পেন্ডিং: {pendingCount} ({formatBDT(pendingFeeTotal)})
                                  </span>
                                </p>
                                {lastApprovedLabel && (
                                  <p className="text-[11px] text-slate-500">
                                    সর্বশেষ এপ্রুভ: {lastApprovedLabel}
                                  </p>
                                )}
                              </div>
                              {!isOngoingSub && (
                                <p className="text-[11px] text-slate-500 font-medium">
                                  রাইডার উইথড্র রিকুয়েস্ট পাঠালে এখানে পূর্ণ হিসাবসহ এপ্রুভ বাটন দেখা যাবে।
                                </p>
                              )}
                            </div>
                          </div>
                        );
                      })()}
                      {/* Customer Ratings & Reviews for this rider */}
                      {(() => {
                        const rReviews = riderReviews.filter((rev) => rev.riderId === r.riderId);
                        const avg =
                          rReviews.length > 0
                            ? rReviews.reduce((acc, rev) => acc + (Number(rev.rating) || 0), 0) /
                              rReviews.length
                            : 0;
                        return (
                          <div className="pt-3 border-t border-slate-100 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-[11px] font-semibold text-slate-700 flex items-center gap-1.5">
                                <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                                Customer rating:{' '}
                                <span className="font-mono text-slate-900">
                                  {rReviews.length > 0 ? avg.toFixed(1) : 'New'}
                                </span>{' '}
                                <span className="text-slate-500 font-normal">
                                  ({rReviews.length} review{rReviews.length === 1 ? '' : 's'})
                                </span>
                              </p>
                            </div>
                            {rReviews.length === 0 ? (
                              <p className="text-[11px] text-slate-400">
                                এখনো কোনো কাস্টমার রিভিউ নেই।
                              </p>
                            ) : (
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                {rReviews.slice(0, 10).map((rev) => (
                                  <div
                                    key={rev.reviewId}
                                    className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 flex items-start justify-between gap-2 text-xs"
                                  >
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="font-semibold text-slate-900">
                                          {rev.customerName}
                                        </span>
                                        <span className="inline-flex items-center gap-0.5 text-amber-700 font-mono font-semibold">
                                          <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                                          {rev.rating}/5
                                        </span>
                                        <span className="text-[10px] font-mono text-slate-400">
                                          {rev.orderId}
                                        </span>
                                      </div>
                                      {rev.comment && (
                                        <p className="text-slate-600 mt-1 break-words">
                                          {rev.comment}
                                        </p>
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteRiderReview(rev)}
                                      className="p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer shrink-0"
                                      title="Delete review"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {proofPreviewSrc && (
          <div
            className="fixed inset-0 z-[90] bg-slate-900/75 flex items-center justify-center p-4"
            onClick={() => setProofPreviewSrc(null)}
          >
            <div
              className="bg-white rounded-xl max-w-lg w-full p-4 space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-bold text-slate-900">{proofPreviewSrc.label}</p>
                <button
                  type="button"
                  onClick={() => setProofPreviewSrc(null)}
                  className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <img
                src={proofPreviewSrc.src}
                alt={proofPreviewSrc.label}
                className="w-full max-h-[70vh] object-contain rounded-lg border border-slate-200 bg-slate-50"
              />
            </div>
          </div>
        )}

        {section === 'reports' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900">
                  Customer Rider Reports
                </h1>
                <p className="text-sm text-slate-600">
                  Review complaints submitted by customers against delivery riders and take action.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(['All', 'Open', 'Reviewed', 'Resolved', 'Dismissed'] as const).map((st) => {
                  const count =
                    st === 'All'
                      ? riderReports.length
                      : riderReports.filter((r) => r.status === st).length;
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setReportStatusFilter(st)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                        reportStatusFilter === st
                          ? 'bg-emerald-700 text-white border-emerald-700'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {st} ({count})
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-3">
              {riderReports.filter(
                (r) => reportStatusFilter === 'All' || r.status === reportStatusFilter
              ).length === 0 ? (
                <div className="border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500 bg-white">
                  No rider reports match this filter.
                </div>
              ) : (
                riderReports
                  .filter((r) => reportStatusFilter === 'All' || r.status === reportStatusFilter)
                  .map((rep) => {
                    const targetRider = riders.find((r) => r.riderId === rep.riderId);
                    const noteVal = reportNotes[rep.reportId] ?? rep.adminNote ?? '';
                    const badgeClass =
                      rep.status === 'Open'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : rep.status === 'Reviewed'
                          ? 'bg-sky-50 text-sky-800 border-sky-200'
                          : rep.status === 'Resolved'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200';
                    return (
                      <div
                        key={rep.reportId}
                        className="border border-slate-200 rounded-xl p-5 bg-white space-y-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${badgeClass}`}
                              >
                                {rep.status}
                              </span>
                              <span className="text-xs font-mono text-slate-500">
                                {rep.reportId}
                              </span>
                              <span className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 px-2 py-0.5 rounded">
                                {rep.reason.replace(/_/g, ' ')}
                              </span>
                            </div>
                            <p className="text-sm font-bold text-slate-900">
                              Rider: {rep.riderName}{' '}
                              {targetRider?.phone && (
                                <span className="font-mono text-xs font-normal text-slate-500">
                                  ({targetRider.phone})
                                </span>
                              )}
                            </p>
                            <p className="text-xs text-slate-600">
                              Reported by <strong>{rep.customerName}</strong>
                              {rep.customerPhone ? ` · ${rep.customerPhone}` : ''}
                              {rep.orderId ? ` · Order ${rep.orderId}` : ''}
                            </p>
                          </div>

                          <div className="flex items-center gap-2">
                            {targetRider && targetRider.approvalStatus !== 'suspended' && (
                              <button
                                type="button"
                                onClick={() => void handleRiderApproval(targetRider, 'suspended')}
                                className="px-3 py-1.5 text-xs font-semibold border border-red-200 text-red-700 rounded-lg hover:bg-red-50 cursor-pointer"
                              >
                                Suspend Rider
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleDeleteRiderReport(rep)}
                              className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg hover:bg-red-50 cursor-pointer"
                              title="Delete report"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        <p className="text-sm text-slate-800 bg-slate-50 border border-slate-200 rounded-lg p-3 leading-relaxed">
                          {rep.details}
                        </p>

                        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-1">
                          <input
                            type="text"
                            value={noteVal}
                            onChange={(e) =>
                              setReportNotes((prev) => ({
                                ...prev,
                                [rep.reportId]: e.target.value,
                              }))
                            }
                            placeholder="Admin note (visible to reporting customer)..."
                            className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg"
                          />
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            {(['Reviewed', 'Resolved', 'Dismissed'] as RiderReportStatus[]).map(
                              (nextSt) => (
                                <button
                                  key={nextSt}
                                  type="button"
                                  onClick={() => void handleUpdateRiderReport(rep, nextSt)}
                                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
                                    nextSt === 'Resolved'
                                      ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                                      : nextSt === 'Reviewed'
                                        ? 'bg-sky-700 text-white hover:bg-sky-800'
                                        : 'border border-slate-300 text-slate-700 hover:bg-slate-50'
                                  }`}
                                >
                                  Mark {nextSt}
                                </button>
                              )
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
              )}
            </div>
          </div>
        )}

        {section === 'customers' && (
          <div className="space-y-4">
            <div>
              <h1 className="font-display text-2xl font-bold text-slate-900">Customer Management</h1>
              <p className="text-sm text-slate-600">
                Inspect registered profiles, saved permanent delivery locations, private verification photos (logged to Audit Log), account status, and order history.
              </p>
            </div>
            <div className="border border-slate-200 rounded-xl overflow-x-auto bg-white">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-medium">Customer</th>
                    <th className="px-4 py-3 font-medium">Phone</th>
                    <th className="px-4 py-3 font-medium">Saved Location</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right">Orders</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {customers.filter((c) => c.role === 'customer').length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        No customers registered yet.
                      </td>
                    </tr>
                  ) : (
                    customers
                      .filter((c) => c.role === 'customer')
                      .map((c) => (
                        <tr key={c.uid}>
                          <td className="px-4 py-3">
                            <p className="font-medium text-slate-900">{c.displayName}</p>
                            <p className="font-mono text-xs text-slate-500">
                              {formatCustomerContact(c.email, c.phone) || 'Not provided'}
                            </p>
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-slate-700">
                            {c.phone || '—'}
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-600">
                            {c.locationLabel || 'Not confirmed'}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <span
                              className={`px-2 py-0.5 rounded font-medium ${
                                c.status === 'active'
                                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                  : c.status === 'suspended'
                                    ? 'bg-red-50 text-red-700 border border-red-200'
                                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                              }`}
                            >
                              {c.status}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            {orders.filter((o) => o.customerId === c.uid).length}
                          </td>
                          <td className="px-4 py-3 text-right space-x-3 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => void handleOpenCustomerProfile(c)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Review
                            </button>
                          </td>
                        </tr>
                      ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {section === 'orders' && (
          <div className="space-y-4">
            <div>
              <h1 className="font-display text-2xl font-bold text-slate-900">Order Management</h1>
              <p className="text-sm text-slate-600">
                Monitor orders across all active locations. Reassigning a rider immediately revokes the previous rider&apos;s access to private contact info, OTP, and order chat.
              </p>
            </div>
            <div className="border border-slate-200 rounded-xl overflow-x-auto bg-white">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-medium">Order</th>
                    <th className="px-4 py-3 font-medium">Shop / Location</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right">Final Total</th>
                    <th className="px-4 py-3 font-medium">Assigned Rider</th>
                    <th className="px-4 py-3 font-medium text-right">Chat</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {orders.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        No orders placed yet.
                      </td>
                    </tr>
                  ) : (
                    groupOrdersByCheckout(orders).map((group) => {
                      const o = group.primaryOrder;
                      const overallStatus = getGroupOverallStatus(group);
                      const riderOrd = group.orders.find((x) => Boolean(x.riderId)) || o;
                      const totalDue = group.orders
                        .filter((x) => x.shopPaymentStatus === 'due' && x.subtotal > 0)
                        .reduce((s, x) => s + x.subtotal, 0);
                      const allPaid =
                        group.orders.length > 0 &&
                        group.orders
                          .filter((x) => x.status !== 'Cancelled' && x.subtotal > 0)
                          .every((x) => x.shopPaymentStatus === 'paid');
                      const anyPartialReturn = group.orders.some((x) => x.returnType === 'partial');
                      const anyReturnPending = group.orders.some(
                        (x) =>
                          (x.returnType === 'partial' || x.returnType === 'full') &&
                          x.returnHandoverStatus !== 'handed_over'
                      );
                      const anyReturnHandedOver =
                        group.orders.some(
                          (x) => x.returnType === 'partial' || x.returnType === 'full'
                        ) && !anyReturnPending;
                      const isLocked = group.orders.every((x) =>
                        ['Delivered', 'Cancelled', 'Refunded', 'Returned'].includes(x.status)
                      );
                      const cancelWithReason = group.orders.find(
                        (x) => x.status === 'Cancelled' && x.cancelReason
                      );
                      return (
                        <tr key={group.key}>
                          <td className="px-4 py-3 font-mono text-xs">
                            <p>{group.isMultiShop ? o.parentCheckoutId || o.orderId : o.orderId}</p>
                            {group.isMultiShop && (
                              <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-sans font-bold">
                                {group.orders.length}টি দোকান একসাথে
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-medium text-slate-900">{group.shopNames.join(' + ')}</p>
                            <p className="text-xs text-slate-500">{o.locationLabel || o.locationId}</p>
                          </td>
                          <td className="px-4 py-3 text-xs font-medium space-y-1">
                            <p className={overallStatus === 'Cancelled' || overallStatus === 'Returned' ? 'text-red-700' : 'text-slate-900'}>
                              {overallStatus === 'Delivered'
                                ? 'কাস্টমার ডেলিভার্ড'
                                : overallStatus === 'Returned'
                                  ? 'সম্পূর্ণ ফেরত'
                                  : overallStatus}
                            </p>
                            {totalDue > 0 && (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-bold">
                                দোকানের ডিউ: {formatBDT(totalDue)}
                              </span>
                            )}
                            {totalDue === 0 && allPaid && overallStatus !== 'Returned' && (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-100 border border-emerald-300 text-emerald-900 text-[10px] font-semibold">
                                {`পেইড${o.shopPaymentMethod ? ` (${formatShopPaymentMethod(o.shopPaymentMethod, true)})` : ''}`}
                              </span>
                            )}
                            {anyPartialReturn && (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-orange-50 border border-orange-200 text-orange-800 text-[10px] font-semibold">
                                আংশিক ফেরত
                              </span>
                            )}
                            {anyReturnHandedOver && (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-100 border border-emerald-300 text-emerald-900 text-[10px] font-semibold">
                                দোকানদারকে ফেরত সম্পন্ন
                              </span>
                            )}
                            {anyReturnPending && (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-rose-100 border border-rose-300 text-rose-900 text-[10px] font-bold">
                                দোকানে ফেরত বাকি
                              </span>
                            )}
                            {['Pending', 'Confirmed'].includes(overallStatus) && !riderOrd.riderId && group.earliestExpiresAtMs && (
                              <OrderCountdown expiresAtMs={group.earliestExpiresAtMs} lang="bn" compact />
                            )}
                            {overallStatus === 'Cancelled' && cancelWithReason?.cancelReason && (
                              <p className="text-[10px] text-red-600 max-w-[180px] truncate" title={cancelWithReason.cancelReason}>
                                {cancelWithReason.cancelReason}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            {formatBDT(group.totalFinalAmount)}
                          </td>
                          <td className="px-4 py-3">
                            <select
                              value={riderOrd.riderId || ''}
                              disabled={isLocked}
                              onChange={(e) => void handleReassignOrderRider(group.orders, e.target.value)}
                              className="px-2 py-1 text-xs border border-slate-300 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 max-w-[190px]"
                            >
                              <option value="">Unassigned</option>
                              {approvedRiders.map((r) => (
                                <option key={r.riderId} value={r.riderId}>
                                  {r.fullName} ({r.vehicleType})
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-4 py-3 text-right space-x-3 whitespace-nowrap">
                            {group.orders.some((x) => isMemoAvailableForOrder(x)) && (
                              <button
                                type="button"
                                onClick={() => void handleOpenMemo(o)}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                মেমো
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleOpenOrderPhotos(o)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:underline cursor-pointer"
                            >
                              <Lock className="w-3.5 h-3.5 text-emerald-700" />
                              Photos
                            </button>
                            <button
                              type="button"
                              onClick={() => setMonitorOrder(riderOrd)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline cursor-pointer"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              View chat
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {section === 'chats' && (
          <div className="space-y-4">
            <div>
              <h1 className="font-display text-2xl font-bold text-slate-900">Chat Monitoring (Dispute Resolution)</h1>
              <p className="text-sm text-slate-600">
                Read-only oversight of Customer ↔ Delivery Personnel conversations. Chats automatically lock for new messages when an order is delivered or cancelled, while preserving history.
              </p>
            </div>
            <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white">
              {orders.length === 0 ? (
                <p className="p-8 text-center text-sm text-slate-500">No order conversations available yet.</p>
              ) : (
                orders.map((o) => (
                  <div key={o.orderId} className="p-4 flex flex-wrap items-center justify-between gap-4 text-sm">
                    <div className="min-w-0">
                      <p className="font-mono text-xs font-semibold text-slate-900">
                        {o.orderId} · <span className="text-emerald-700">{o.status}</span>
                      </p>
                      <p className="text-xs text-slate-600 truncate">
                        {o.shopName} · {o.locationLabel || o.locationId} · Rider: {o.riderName || 'Unassigned'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setMonitorOrder(o)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer shrink-0"
                    >
                      <MessageSquare className="w-3.5 h-3.5 text-emerald-700" />
                      View chat
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {section === 'returns' && (
          <div className="space-y-3">
            {returns.length === 0 ? (
              <div className="border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500 bg-white">
                No return requests yet.
              </div>
            ) : (
              returns.map((ret) => (
                <div key={ret.returnId} className="border border-slate-200 rounded-xl p-5 bg-white flex flex-wrap justify-between gap-4">
                  <div className="space-y-1.5">
                    <p className="text-xs font-mono text-slate-500">
                      {ret.returnId} · Order {ret.orderId} ·{' '}
                      <span className="font-semibold text-slate-700">
                        {ret.isPartialReturn ? 'Partial Return' : 'Full Return'}
                      </span>
                    </p>
                    <p className="text-sm font-semibold text-slate-900">{ret.faultType} · {ret.status}</p>
                    <p className="text-xs text-slate-600">{ret.reason}</p>
                    {Array.isArray(ret.returnedItems) && ret.returnedItems.length > 0 && (
                      <ul className="text-xs text-slate-600 space-y-0.5 pt-1">
                        {ret.returnedItems.map((it) => (
                          <li key={it.productId}>
                            {it.name} × {it.quantity} ({it.lineWeightKg} kg · {formatBDT(it.lineSubtotal)})
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="text-xs font-mono text-slate-700 pt-1 tabular-nums">
                      Returned weight: <strong>{ret.returnedWeightKg ?? 0} kg</strong> ({ret.returnTierLabel || 'tier'}) · Separate return fee: <strong>{formatBDT(ret.returnFeeCharged)}</strong> · Product refund: <strong>{formatBDT(ret.refundAmount)}</strong>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 self-start">
                    <button type="button" onClick={() => void handleReturnDecision(ret, 'Return Approved')} className="px-3 py-1.5 text-xs font-medium bg-emerald-700 text-white rounded-lg cursor-pointer">Approve</button>
                    <button type="button" onClick={() => void handleReturnDecision(ret, 'Refunded')} className="px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg cursor-pointer">Mark Refunded</button>
                    <button type="button" onClick={() => void handleReturnDecision(ret, 'Rejected')} className="px-3 py-1.5 text-xs font-medium border border-red-200 text-red-700 rounded-lg cursor-pointer">Reject</button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {section === 'pricing' && (
          <form onSubmit={handleSaveSettings} className="max-w-3xl border border-slate-200 rounded-xl p-6 bg-white space-y-5">
            <div>
              <h2 className="text-lg font-bold text-slate-900">System Settings — Delivery Pricing &amp; Tax</h2>
              <p className="text-xs text-slate-600 mt-1">
                SuperFast platform fee and statutory VAT/tax are kept strictly separate.
              </p>
            </div>
            <div className="space-y-3">
              {draftSettings.weightTiers.map((tier, idx) => (
                <div key={tier.id} className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end border-b border-slate-100 pb-3">
                  <div>
                    <label className="text-[11px] text-slate-500">Weight tier</label>
                    <p className="text-sm font-medium text-slate-900 py-2">{tier.label}</p>
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-500">Customer charge (৳)</label>
                    <input type="number" value={tier.customerCharge} onChange={(e) => { const c = [...draftSettings.weightTiers]; c[idx] = { ...tier, customerCharge: Number(e.target.value) }; setDraftSettings({ ...draftSettings, weightTiers: c }); }} className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-500">Rider allocation (৳)</label>
                    <input type="number" value={tier.riderAllocation} onChange={(e) => { const c = [...draftSettings.weightTiers]; c[idx] = { ...tier, riderAllocation: Number(e.target.value) }; setDraftSettings({ ...draftSettings, weightTiers: c }); }} className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-500">Platform fee (৳)</label>
                    <input type="number" value={tier.platformFee} onChange={(e) => { const c = [...draftSettings.weightTiers]; c[idx] = { ...tier, platformFee: Number(e.target.value) }; setDraftSettings({ ...draftSettings, weightTiers: c }); }} className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg" />
                  </div>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="text-xs text-slate-600">Statutory VAT / Tax (%)</label>
                <input type="number" step="0.5" min="0" max="50" value={draftSettings.statutoryTaxPercent} onChange={(e) => setDraftSettings({ ...draftSettings, statutoryTaxPercent: Number(e.target.value) })} className="w-full mt-1 px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="text-xs text-slate-600">Auto-Cancel Timeout (min)</label>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={draftSettings.orderTimeoutMinutes ?? 10}
                  onChange={(e) =>
                    setDraftSettings({
                      ...draftSettings,
                      orderTimeoutMinutes: Math.max(1, Math.min(120, Number(e.target.value) || 1)),
                    })
                  }
                  className="w-full mt-1 px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700 pt-6 cursor-pointer">
                <input type="checkbox" checked={draftSettings.multiShopCheckoutEnabled} onChange={(e) => setDraftSettings({ ...draftSettings, multiShopCheckoutEnabled: e.target.checked })} />
                Multi-shop checkout
              </label>
            </div>
            <div className="pt-4 border-t border-slate-200 space-y-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">হেল্প ও সাপোর্ট এবং ফেসবুক পেজ</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  কাস্টমারের বাম পাশের থ্রি-লাইন মেনুতে এই WhatsApp সাপোর্ট ও ফেসবুক পেজ লিংক দেখানো হবে।
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-medium text-slate-700">
                    WhatsApp সাপোর্ট নম্বর বা লিংক
                  </label>
                  <input
                    type="text"
                    placeholder="যেমন: 8801712345678 অথবা https://wa.me/8801712345678"
                    value={draftSettings.supportWhatsApp || ''}
                    maxLength={300}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        supportWhatsApp: e.target.value,
                      })
                    }
                    className="w-full mt-1 px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">
                    ফেসবুক পেজ লিংক
                  </label>
                  <input
                    type="text"
                    placeholder="যেমন: https://facebook.com/yourpage"
                    value={draftSettings.facebookPageUrl || ''}
                    maxLength={300}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        facebookPageUrl: e.target.value,
                      })
                    }
                    className="w-full mt-1 px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            </div>
            <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3">
              ডেলিভারি চার্জ ডিফল্ট: <strong>একই গ্রাম/ইউনিয়ন = ৳20</strong> (রাইডার ৳13 + প্ল্যাটফর্ম ফি ৳7), <strong>ভিন্ন গ্রাম/ইউনিয়ন = ৳60</strong> (রাইডার ৳53 + প্ল্যাটফর্ম ফি ৳7)। একাধিক দোকানে অতিরিক্ত কোনো চার্জ নেই। Voluntary return charges are calculated separately on the backend from returned product weight: <strong>0–30 kg = ৳20</strong>, <strong>&gt;30–60 kg = ৳40</strong>, <strong>&gt;60–80 kg = ৳50</strong>, <strong>&gt;80 kg = ৳80</strong>.
            </p>
            <button type="submit" className="px-6 py-2.5 bg-emerald-700 text-white text-sm font-semibold rounded-lg hover:bg-emerald-800 cursor-pointer">
              Save System Settings
            </button>
          </form>
        )}

        {section === 'pricing' && (
          <form
            onSubmit={handleChangeAdminPassword}
            className="max-w-3xl border border-slate-200 rounded-xl p-6 bg-white space-y-4 mt-6"
          >
            <div>
              <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-emerald-700" />
                Admin Account Settings — Change Password
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                Confirm your current password to set a new Super Admin password. Changes are saved securely in Firebase Authentication.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Current Password</label>
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={adminCurrentPassword}
                  onChange={(e) => setAdminCurrentPassword(e.target.value)}
                  placeholder="Current password"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">New Password</label>
                <input
                  type="password"
                  required
                  autoComplete="new-password"
                  value={adminNewPassword}
                  onChange={(e) => setAdminNewPassword(e.target.value)}
                  placeholder="Min 8 chars, letters & numbers"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Confirm New Password</label>
                <input
                  type="password"
                  required
                  autoComplete="new-password"
                  value={adminConfirmPassword}
                  onChange={(e) => setAdminConfirmPassword(e.target.value)}
                  placeholder="Repeat new password"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            {adminPwError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {adminPwError}
              </p>
            )}
            {adminPwSuccess && (
              <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                {adminPwSuccess}
              </p>
            )}
            <button
              type="submit"
              disabled={adminPwBusy}
              className="px-5 py-2.5 bg-slate-900 text-white text-sm font-semibold rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              {adminPwBusy ? 'Updating Password...' : 'Update Admin Password'}
            </button>
          </form>
        )}

        {section === 'ledger' && (
          <div className="border border-slate-200 rounded-xl overflow-x-auto bg-white">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-medium">Transaction ID</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium text-right">Subtotal</th>
                  <th className="px-4 py-3 font-medium text-right">Delivery</th>
                  <th className="px-4 py-3 font-medium text-right">Platform</th>
                  <th className="px-4 py-3 font-medium text-right">Tax</th>
                  <th className="px-4 py-3 font-medium text-right">Rider</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono text-xs tabular-nums">
                {transactions.map((tx) => (
                  <tr key={tx.txId}>
                    <td className="px-4 py-3">{tx.txId}</td>
                    <td className="px-4 py-3">{tx.type}</td>
                    <td className="px-4 py-3 text-right">{formatBDT(tx.productSubtotal)}</td>
                    <td className="px-4 py-3 text-right">{formatBDT(tx.deliveryFee)}</td>
                    <td className="px-4 py-3 text-right">{formatBDT(tx.platformFee)}</td>
                    <td className="px-4 py-3 text-right">{formatBDT(tx.statutoryTax)}</td>
                    <td className="px-4 py-3 text-right">{formatBDT(tx.riderEarnings)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {section === 'analytics' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="border border-slate-200 rounded-xl p-5 bg-white">
                <p className="text-xs text-slate-500">Order completion rate</p>
                <p className="text-2xl font-bold font-mono text-slate-900 tabular-nums mt-1">
                  {kpis.totalOrders > 0 ? `${Math.round((kpis.completedOrders / kpis.totalOrders) * 100)}%` : '0%'}
                </p>
              </div>
              <div className="border border-slate-200 rounded-xl p-5 bg-white">
                <p className="text-xs text-slate-500">Cancellation rate</p>
                <p className="text-2xl font-bold font-mono text-slate-900 tabular-nums mt-1">
                  {kpis.totalOrders > 0 ? `${Math.round((kpis.cancelledOrders / kpis.totalOrders) * 100)}%` : '0%'}
                </p>
              </div>
              <div className="border border-slate-200 rounded-xl p-5 bg-white">
                <p className="text-xs text-slate-500">Recorded audit actions</p>
                <p className="text-2xl font-bold font-mono text-slate-900 tabular-nums mt-1">{auditLogs.length}</p>
              </div>
            </div>
            <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700">
                Immutable Admin Audit Log
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                {auditLogs.map((l) => (
                  <div key={l.logId} className="px-4 py-3 flex flex-wrap justify-between gap-2">
                    <div>
                      <span className="font-mono font-semibold text-slate-900">{l.action}</span>
                      <span className="text-slate-500 ml-2">{l.targetPath}</span>
                      <p className="text-slate-600 mt-0.5">{l.details}</p>
                    </div>
                    <span className="font-mono text-slate-500">{l.actorEmail}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </main>

      {selectedCustomer && (
        <div className="fixed inset-0 z-[85] bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-5 shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900">{selectedCustomer.displayName}</h3>
                <p className="text-xs font-mono text-slate-500">
                  {formatCustomerContact(selectedCustomer.email, selectedCustomer.phone) || 'No contact'} · UID: {selectedCustomer.uid}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCustomer(null)}
                className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 p-4 rounded-lg border border-slate-200">
              <p><strong>Phone:</strong> {selectedCustomer.phone || 'Not provided'} (user-provided)</p>
              {!isSyntheticPhoneEmail(selectedCustomer.email) && selectedCustomer.email && (
                <p><strong>Gmail:</strong> {selectedCustomer.email} (user-provided)</p>
              )}
              <p><strong>Account Status:</strong> {selectedCustomer.status}</p>
              <p><strong>Registration Complete:</strong> {selectedCustomer.registrationComplete ? 'Yes' : 'Incomplete'}</p>
              <p className="sm:col-span-2"><strong>Permanent Location:</strong> {selectedCustomer.locationLabel || 'Not selected'}</p>
              <p className="sm:col-span-2"><strong>Residential Address:</strong> {selectedCustomer.residentialAddress || 'Not provided'}</p>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-emerald-700" />
                Authorized Private Location Photos (access recorded in Audit Log)
              </p>
              {selectedCustomerPhotos.loading ? (
                <p className="text-xs text-slate-500 py-4">Loading private photos...</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[
                    ...(selectedCustomerPhotos.house
                      ? [{ label: 'বাড়ির ছবি (House Photo)', src: selectedCustomerPhotos.house }]
                      : []),
                    { label: 'রাস্তার পাশ ১ (Road Side 1)', src: selectedCustomerPhotos.road1 },
                    { label: 'রাস্তার পাশ ২ (Road Side 2)', src: selectedCustomerPhotos.road2 },
                  ].map((item) => (
                    <div key={item.label} className="space-y-1">
                      <div className="h-36 rounded-lg overflow-hidden border border-slate-200 bg-slate-100 flex items-center justify-center">
                        {item.src ? (
                          <img src={item.src} alt={item.label} className="w-full h-full object-cover" />
                        ) : (
                          <span className="text-[11px] text-slate-400">Not uploaded</span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-600 text-center font-medium">{item.label}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-800">Order History</p>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs max-h-44 overflow-y-auto">
                {orders.filter((o) => o.customerId === selectedCustomer.uid).length === 0 ? (
                  <p className="p-3 text-slate-500 text-center">No orders yet.</p>
                ) : (
                  orders
                    .filter((o) => o.customerId === selectedCustomer.uid)
                    .map((o) => (
                      <div key={o.orderId} className="px-3 py-2 flex items-center justify-between gap-3">
                        <span className="font-mono">{o.orderId} · {o.shopName}</span>
                        <span>{o.status} · <strong>{formatBDT(o.finalAmount)}</strong></span>
                      </div>
                    ))
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
              {selectedCustomer.status !== 'active' && (
                <button
                  type="button"
                  onClick={() => void handleUpdateCustomerStatus(selectedCustomer, 'active')}
                  className="px-4 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 cursor-pointer"
                >
                  Activate Account
                </button>
              )}
              {selectedCustomer.status !== 'suspended' && (
                <button
                  type="button"
                  onClick={() => void handleUpdateCustomerStatus(selectedCustomer, 'suspended')}
                  className="px-4 py-2 text-xs font-semibold border border-red-200 text-red-700 rounded-lg hover:bg-red-50 cursor-pointer"
                >
                  Suspend Account
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {selectedOrderPhotos.order && (
        <div className="fixed inset-0 z-[86] bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl p-6 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-1.5">
                  <Lock className="w-4 h-4 text-emerald-700" />
                  Order Delivery Location Photos
                </h3>
                <p className="text-xs font-mono text-slate-500">
                  {selectedOrderPhotos.order.orderId} · {selectedOrderPhotos.order.shopName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrderPhotos({ order: null, loading: false })}
                className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {selectedOrderPhotos.loading ? (
              <p className="text-xs text-slate-500 py-8 text-center">Loading delivery photos...</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[
                  ...(selectedOrderPhotos.house
                    ? [{ label: 'বাড়ির ছবি (House Photo)', src: selectedOrderPhotos.house }]
                    : []),
                  { label: 'রাস্তার পাশ ১ (Road Side 1)', src: selectedOrderPhotos.road1 },
                  { label: 'রাস্তার পাশ ২ (Road Side 2)', src: selectedOrderPhotos.road2 },
                ].map((item) => (
                  <div key={item.label} className="space-y-1">
                    <div className="h-40 rounded-lg overflow-hidden border border-slate-200 bg-slate-100 flex items-center justify-center">
                      {item.src ? (
                        <img src={item.src} alt={item.label} className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-[11px] text-slate-400">No photo snapshot</span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600 text-center font-medium">{item.label}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {memoState && (() => {
        const grp = groupOrdersByCheckout(orders).find((g) =>
          g.orders.some((o) => o.orderId === memoState.orderId)
        );
        if (!grp) return null;
        return (
          <OrderMemoModal
            order={buildCombinedMemoOrder(grp)}
            contact={memoState.contact}
            viewer="admin"
            onClose={() => setMemoState(null)}
          />
        );
      })()}

      {monitorOrder && (
        <OrderChatModal
          order={monitorOrder}
          senderRole="admin"
          readOnlyMonitor
          onClose={() => setMonitorOrder(null)}
        />
      )}
    </div>
  );
};
