import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowLeft,
  Bike,
  Check,
  Clock,
  ExternalLink,
  FileText,
  HelpCircle,
  History,
  ImagePlus,
  LayoutDashboard,
  Lock,
  MessageSquare,
  Minus,
  Package,
  PackageCheck,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Star,
  Store,
  User,
  Wallet,
  X,
} from 'lucide-react';
import {
  AppLang,
  DeliveryPersonnel,
  LocationNode,
  Order,
  OrderDeliveryPhotos,
  OrderItem,
  OrderOtpSecret,
  OrderPrivateContact,
  Product,
  ReturnedOrderItemSummary,
  RiderFeePaymentMethod,
  RiderFeeSubmission,
  RiderPortalTab,
  RiderReview,
  SelectedLocationChain,
  ShopPaymentMethod,
  VehicleType,
} from '../../types';
import { COPY, formatBDT, formatKg } from '../../lib/i18n';
import { formatMeasureQuantity, formatProductPackLabel } from '../../lib/units';
import { riderAuth, riderDb as db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { idbGet, idbSet } from '../../lib/catalogCache';
import { getLocationLabel } from '../../lib/locations';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../Toast';
import { SafeImage } from '../SafeImage';
import { OrderCountdown } from '../OrderCountdown';
import { OrderChatModal } from '../OrderChatModal';
import { OrderMemoModal } from '../OrderMemoModal';
import { SearchableLocationSelect } from '../SearchableLocationSelect';
import { EmailPasswordSignInCard } from '../auth/EmailPasswordSignInCard';
import { compressCatalogImage } from '../../lib/photos';
import {
  formatShopPaymentMethod,
  isMemoAvailableForOrder,
  SHOP_PAYMENT_METHODS,
} from '../../lib/memoExport';
import {
  buildCombinedMemoOrder,
  getOrderSortMs,
  getOrderUnlockMs,
  groupOrdersByCheckout as groupCheckoutOrders,
  isOrderIncomeUnlocked,
} from '../../lib/orderGroups';

const FEE_METHOD_LABELS: Record<RiderFeePaymentMethod, { bn: string; en: string }> = {
  cash: { bn: 'ক্যাশ', en: 'Cash' },
  bkash: { bn: 'বিকাশ', en: 'bKash' },
  nagad: { bn: 'নগদ', en: 'Nagad' },
  rocket: { bn: 'রকেট', en: 'Rocket' },
  other: { bn: 'অন্যান্য', en: 'Other' },
};

type IncomePeriod = 'daily' | 'weekly' | 'monthly' | 'yearly' | 'all';

interface OrderGroup {
  key: string;
  primaryOrder: Order;
  orders: Order[];
  isMultiShop: boolean;
  shopNames: string[];
  totalItemsCount: number;
  totalWeightKg: number;
  totalSubtotal: number;
  totalDeliveryCharge: number;
  totalPlatformFee: number;
  totalRiderIncome: number;
  totalFinalAmount: number;
  earliestExpiresAtMs?: number;
}

const getSafeOrderRiderIncome = (o: Order) =>
  typeof o.riderAllocation === 'number' && Number.isFinite(o.riderAllocation) && o.riderAllocation >= 0
    ? Number(o.riderAllocation)
    : 18;

const getSafeOrderPlatformFee = (o: Order) =>
  typeof o.platformFee === 'number' && Number.isFinite(o.platformFee) && o.platformFee >= 0
    ? Number(o.platformFee)
    : 7;

const groupOrdersByCheckout = (orders: Order[]): OrderGroup[] => {
  const map = new Map<string, Order[]>();
  const keyOrder: string[] = [];
  for (const ord of orders) {
    const key =
      ord.parentCheckoutId && ord.parentCheckoutId.trim()
        ? `chk:${ord.parentCheckoutId.trim()}`
        : `ord:${ord.orderId}`;
    const existing = map.get(key);
    if (existing) {
      existing.push(ord);
    } else {
      map.set(key, [ord]);
      keyOrder.push(key);
    }
  }
  return keyOrder.map((key) => {
    const list = (map.get(key) || []).slice().sort((a, b) => {
      const aFee = getSafeOrderPlatformFee(a);
      const bFee = getSafeOrderPlatformFee(b);
      if (bFee !== aFee) return bFee - aFee;
      return a.orderId.localeCompare(b.orderId);
    });
    const shopNames: string[] = [];
    for (const o of list) {
      if (o.shopName && !shopNames.includes(o.shopName)) {
        shopNames.push(o.shopName);
      }
    }
    const expiresList = list
      .map((o) => o.expiresAtMs)
      .filter((ms): ms is number => typeof ms === 'number' && Number.isFinite(ms) && ms > 0);
    return {
      key,
      primaryOrder: list[0],
      orders: list,
      isMultiShop: list.length > 1,
      shopNames,
      totalItemsCount: list.reduce((s, o) => s + (o.items?.length || 0), 0),
      totalWeightKg: list.reduce((s, o) => s + (Number(o.totalWeightKg) || 0), 0),
      totalSubtotal: list.reduce((s, o) => s + (Number(o.subtotal) || 0), 0),
      totalDeliveryCharge: list.reduce((s, o) => s + (Number(o.deliveryCharge) || 0), 0),
      totalPlatformFee: list.reduce((s, o) => s + getSafeOrderPlatformFee(o), 0),
      totalRiderIncome: list.reduce((s, o) => s + getSafeOrderRiderIncome(o), 0),
      totalFinalAmount: list.reduce((s, o) => s + (Number(o.finalAmount) || 0), 0),
      earliestExpiresAtMs: expiresList.length > 0 ? Math.min(...expiresList) : undefined,
    };
  });
};

const getPeriodStartMs = (period: IncomePeriod, nowMs: number): number => {
  if (period === 'all') return 0;
  const d = new Date(nowMs);
  if (period === 'daily') {
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
  if (period === 'weekly') {
    d.setHours(0, 0, 0, 0);
    const day = d.getDay();
    d.setDate(d.getDate() - day);
    return d.getTime();
  }
  if (period === 'monthly') {
    return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  }
  return new Date(d.getFullYear(), 0, 1).getTime();
};

const formatDateTime = (ms: number, lang: AppLang): string => {
  if (!ms) return '';
  return new Date(ms).toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const buildWhatsAppWithMessage = (baseHref: string, message: string): string => {
  if (!baseHref) return '';
  const sep = baseHref.includes('?') ? '&' : '?';
  return `${baseHref}${sep}text=${encodeURIComponent(message)}`;
};

interface RiderPortalProps {
  lang: AppLang;
  locations: LocationNode[];
  focusOrderId?: string | null;
  onClearFocusOrder?: () => void;
  activeTab?: RiderPortalTab;
  setActiveTab?: (tab: RiderPortalTab) => void;
  supportWhatsApp?: string;
  whatsappHref?: string;
}

/** Converts Bengali (০-৯) and Arabic-Indic (٠-٩) numerals to ASCII 0-9 and strips non-digits. */
const normalizeOtpDigits = (value: string): string => {
  const converted = String(value ?? '').replace(/[\u09E6-\u09EF\u0660-\u0669]/g, (ch) => {
    const code = ch.charCodeAt(0);
    if (code >= 0x09e6 && code <= 0x09ef) return String(code - 0x09e6);
    if (code >= 0x0660 && code <= 0x0669) return String(code - 0x0660);
    return ch;
  });
  return converted.replace(/\D/g, '');
};

export const RiderPortal: React.FC<RiderPortalProps> = ({
  lang,
  locations,
  focusOrderId,
  onClearFocusOrder,
  activeTab,
  setActiveTab,
  supportWhatsApp,
  whatsappHref = '',
}) => {
  const t = COPY[lang];
  const { user, profile, authReady } = useAuth();
  const { notify } = useToast();
  const isRiderRole = Boolean(user && profile && profile.role === 'rider');

  const [rider, setRider] = useState<DeliveryPersonnel | null>(null);
  const [riderLoadedUid, setRiderLoadedUid] = useState<string | null>(null);
  const [riderSyncError, setRiderSyncError] = useState<boolean>(false);
  const [availableOrders, setAvailableOrders] = useState<Order[]>([]);
  const [myOrders, setMyOrders] = useState<Order[]>([]);
  const [ordersSyncError, setOrdersSyncError] = useState<string>('');
  const [refreshingOrders, setRefreshingOrders] = useState(false);
  const [privateContacts, setPrivateContacts] = useState<Record<string, OrderPrivateContact>>({});
  const [deliveryPhotos, setDeliveryPhotos] = useState<Record<string, OrderDeliveryPhotos>>({});
  const [loadingPrivateId, setLoadingPrivateId] = useState<string | null>(null);
  const privateContactsRef = useRef<Record<string, OrderPrivateContact>>({});
  const deliveryPhotosRef = useRef<Record<string, OrderDeliveryPhotos>>({});
  const [zoomedPhoto, setZoomedPhoto] = useState<{ label: string; src: string } | null>(null);
  const [previewOrder, setPreviewOrder] = useState<Order | null>(null);
  const [chatOrder, setChatOrder] = useState<Order | null>(null);
  const [otpInputs, setOtpInputs] = useState<Record<string, string>>({});
  const [productPhotos, setProductPhotos] = useState<Record<string, string>>({});
  const productPhotosRef = useRef<Record<string, string>>({});
  const photoCacheLoadedRef = useRef(false);
  const fetchedBaseIdsRef = useRef<Set<string>>(new Set());
  const inFlightBaseIdsRef = useRef<Set<string>>(new Set());
  const privateCacheLoadedRef = useRef(false);
  const checkedEmptyPhotoIdsRef = useRef<Set<string>>(new Set());
  const isMountedRef = useRef(true);
  const [riderReviews, setRiderReviews] = useState<RiderReview[]>([]);
  const [shopClosedOrder, setShopClosedOrder] = useState<Order | null>(null);
  const [shopClosedNote, setShopClosedNote] = useState('');
  const [shopClosedBusy, setShopClosedBusy] = useState(false);

  // URL-synced tabs for Rider Portal (/rider?tab=dashboard|requests|active|history|earnings|account|payoutHistory|reviews)
  const getRiderTabFromUrl = (): RiderPortalTab => {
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
  };
  const [internalTab, setInternalTab] = useState<RiderPortalTab>(getRiderTabFromUrl);
  const riderTab: RiderPortalTab = activeTab ?? internalTab;
  type OrderHistoryFilter = 'all' | 'ongoing' | 'completed' | 'cancelled' | 'returned';
  const getHistoryFilterFromUrl = (): OrderHistoryFilter => {
    if (typeof window === 'undefined') return 'all';
    const f = new URLSearchParams(window.location.search).get('filter');
    if (f === 'ongoing' || f === 'completed' || f === 'cancelled' || f === 'returned' || f === 'all') {
      return f;
    }
    return 'all';
  };
  const [historyFilter, setHistoryFilterState] = useState<OrderHistoryFilter>(getHistoryFilterFromUrl);
  const otpCacheRef = useRef<Record<string, string>>({});

  // Income & withdraw request states
  const [incomePeriod, setIncomePeriod] = useState<IncomePeriod>('daily');
  const [feeMethod, setFeeMethod] = useState<RiderFeePaymentMethod>('bkash');
  const [feeProofNote, setFeeProofNote] = useState<string>('');
  const [feeProofImage, setFeeProofImage] = useState<string>('');
  const [feeUploadingProof, setFeeUploadingProof] = useState<boolean>(false);
  const [feeSubmitting, setFeeSubmitting] = useState<boolean>(false);
  const [nowTickMs, setNowTickMs] = useState<number>(() => Date.now());

  const setRiderTab = (next: RiderPortalTab) => {
    if (setActiveTab) {
      setActiveTab(next);
    } else {
      setInternalTab(next);
    }
    if (typeof window !== 'undefined') {
      const target =
        next === 'dashboard'
          ? '/rider'
          : next === 'history' && historyFilter !== 'all'
            ? `/rider?tab=history&filter=${historyFilter}`
            : `/rider?tab=${next}`;
      const current = `${window.location.pathname}${window.location.search}`;
      if (current !== target) {
        window.history.pushState(null, '', target);
      }
    }
  };
  const setHistoryFilter = (next: OrderHistoryFilter) => {
    setHistoryFilterState(next);
    if (typeof window !== 'undefined') {
      const target = next === 'all' ? '/rider?tab=history' : `/rider?tab=history&filter=${next}`;
      const current = `${window.location.pathname}${window.location.search}`;
      if (current !== target) {
        window.history.replaceState(null, '', target);
      }
    }
  };
  useEffect(() => {
    const onPopState = () => {
      if (window.location.pathname.startsWith('/rider')) {
        const nextTab = getRiderTabFromUrl();
        if (setActiveTab) setActiveTab(nextTab);
        else setInternalTab(nextTab);
        setHistoryFilterState(getHistoryFilterFromUrl());
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [setActiveTab]);

  useEffect(() => {
    if (rider?.pendingFeeSubmission?.status !== 'ongoing') return;
    setNowTickMs(Date.now());
    const id = window.setInterval(() => setNowTickMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [rider?.pendingFeeSubmission?.status]);

  // Live Memo, Shop Due Settlement, and Doorstep Delivery-Charge-Only Return states
  const [memoOrderId, setMemoOrderId] = useState<string | null>(null);
  const [settleOrder, setSettleOrder] = useState<Order | null>(null);
  const [settleMethod, setSettleMethod] = useState<ShopPaymentMethod>('cash');
  const [settleNote, setSettleNote] = useState('');
  const [settleBusy, setSettleBusy] = useState(false);

  const [doorstepReturnOrder, setDoorstepReturnOrder] = useState<Order | null>(null);
  const [returnQtyMap, setReturnQtyMap] = useState<Record<string, number>>({});
  const [returnReasonType, setReturnReasonType] = useState('পণ্য পছন্দ হয়নি');
  const [returnCustomNote, setReturnCustomNote] = useState('');
  const [returnBusy, setReturnBusy] = useState(false);

  const [handoverOrder, setHandoverOrder] = useState<Order | null>(null);
  const [handoverNote, setHandoverNote] = useState('');
  const [handoverBusy, setHandoverBusy] = useState(false);

  // Registration form state
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [locSel, setLocSel] = useState<SelectedLocationChain>({
    districtId: '',
    upazilaId: '',
    unionVillageId: '',
    neighborhoodId: '',
  });
  const [vehicleType, setVehicleType] = useState<VehicleType>('motorbike');
  const [presentAddress, setPresentAddress] = useState('');
  const [emergencyContact, setEmergencyContact] = useState('');
  const [nidLastFour, setNidLastFour] = useState('');

  useEffect(() => {
    if (!authReady || !isRiderRole || !user) {
      setRider(null);
      setRiderLoadedUid(null);
      setRiderSyncError(false);
      return;
    }
    const cacheKey = `sf_rider_profile_v1_${user.uid}`;
    let hasCached = false;
    try {
      const raw = window.localStorage.getItem(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw) as DeliveryPersonnel;
        if (parsed && (parsed.riderId || parsed.uid)) {
          setRider(parsed);
          hasCached = true;
        }
      }
    } catch {
      // ignore corrupted cache
    }
    setRiderSyncError(false);
    const unsub = onSnapshot(
      doc(db, 'deliveryPersonnel', user.uid),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as DeliveryPersonnel;
          setRider(data);
          try {
            window.localStorage.setItem(cacheKey, JSON.stringify(data));
          } catch {
            // ignore storage quota errors
          }
        } else {
          setRider(null);
          try {
            window.localStorage.removeItem(cacheKey);
          } catch {
            // ignore storage errors
          }
        }
        setRiderSyncError(false);
        setRiderLoadedUid(user.uid);
      },
      (err) => {
        console.warn('Rider profile listener:', err.message);
        if (!hasCached) setRiderSyncError(true);
      }
    );
    return unsub;
  }, [authReady, isRiderRole, user]);

  const authorizedLocationIds = useMemo(() => {
    if (!rider) return [];
    const set = new Set<string>([rider.locationId, ...(rider.assignedLocationIds || [])].filter(Boolean));
    return Array.from(set).slice(0, 10);
  }, [rider?.locationId, rider?.assignedLocationIds]);

  const riderId = rider?.riderId || rider?.uid || '';
  const riderApproved = rider?.approvalStatus === 'approved';
  const authLocsKey = authorizedLocationIds.join(',');

  const patchOrderLocally = (orderId: string, patch: Partial<Order>) => {
    setMyOrders((prev) =>
      prev.map((o) => (o.orderId === orderId ? { ...o, ...patch } : o))
    );
    setAvailableOrders((prev) =>
      patch.status && !['Pending', 'Confirmed'].includes(patch.status)
        ? prev.filter((o) => o.orderId !== orderId)
        : prev.map((o) => (o.orderId === orderId ? { ...o, ...patch } : o))
    );
    setPreviewOrder((prev) =>
      prev && prev.orderId === orderId ? { ...prev, ...patch } : prev
    );
  };

  // Real-time available order requests per Admin-assigned active location
  // (avoids Firestore double-'in' disjunction rule issues and tolerates client clock skew)
  useEffect(() => {
    if (!authReady || !user || !riderId || !riderApproved || !authLocsKey) {
      setAvailableOrders([]);
      return;
    }
    const locs = authLocsKey.split(',').filter(Boolean).slice(0, 10);
    const byLoc = new Map<string, Order[]>();
    const CLOCK_SKEW_GRACE_MS = 60 * 60 * 1000;
    const seenOrderIds = new Set<string>();
    let seededLocations = new Set<string>();

    const rebuildAvailable = (triggerAlertsForNew: boolean) => {
      const now = Date.now();
      const merged = new Map<string, Order>();
      byLoc.forEach((ordersForLoc) => {
        for (const o of ordersForLoc) {
          if (
            !o.riderId &&
            !(o.ignoredByRiderIds || []).includes(user.uid) &&
            (!o.expiresAtMs || o.expiresAtMs + CLOCK_SKEW_GRACE_MS > now)
          ) {
            merged.set(o.orderId, o);
          }
        }
      });
      const list = Array.from(merged.values());
      list.sort((a, b) => b.orderId.localeCompare(a.orderId));

      if (!triggerAlertsForNew) {
        for (const o of list) seenOrderIds.add(o.orderId);
      } else {
        const groupedNew = groupCheckoutOrders(list.filter((o) => !seenOrderIds.has(o.orderId)));
        for (const o of list) seenOrderIds.add(o.orderId);
        for (const grp of groupedNew) {
          const primary = grp.primaryOrder;
          window.dispatchEvent(
            new CustomEvent('superfast:sticky-alert', {
              detail: {
                notificationId: `LIVE-ORD-${grp.key}`,
                recipientId: user.uid,
                title: grp.isMultiShop
                  ? `নতুন অর্ডার এসেছে! (${grp.orders.length}টি দোকান একসাথে)`
                  : `নতুন অর্ডার এসেছে! (${primary.orderId})`,
                body: `${grp.shopNames.join(' + ')} · ${primary.locationLabel} · ${formatKg(grp.totalWeightKg)}`,
                type: 'order_request',
                orderId: primary.orderId,
                isRead: false,
              },
            })
          );
        }
      }

      setAvailableOrders(list);
    };

    const queries = locs.map((locId) => ({
      locId,
      q: query(
        collection(db, 'orders'),
        where('locationId', '==', locId),
        where('status', 'in', ['Pending', 'Confirmed']),
        limit(20)
      ),
    }));

    const unsubs = queries.map(({ locId, q }) =>
      onSnapshot(
        q,
        (snap) => {
          const isInitialForLoc = !seededLocations.has(locId);
          seededLocations.add(locId);
          byLoc.set(
            locId,
            snap.docs.map((d) => d.data() as Order)
          );
          setOrdersSyncError('');
          rebuildAvailable(!isInitialForLoc);
        },
        (err) => {
          const code = (err as { code?: string })?.code || '';
          console.warn(`Available rider orders listener (${locId}):`, code, err.message);
          setOrdersSyncError(
            lang === 'bn'
              ? `নতুন অর্ডার লোড করা যায়নি (${code || err.message})। রিফ্রেশ বাটনে চাপুন।`
              : `Could not sync incoming orders (${code || err.message}). Tap refresh.`
          );
        }
      )
    );

    // Rely on live onSnapshot only; do NOT blast getDocsFromServer on every phone unlock/online event
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, user, riderId, riderApproved, authLocsKey, lang]);

  // Focus an incoming order directly when clicking a notification
  useEffect(() => {
    if (!focusOrderId) return;
    const match = availableOrders.find((o) => o.orderId === focusOrderId);
    if (match) {
      setPreviewOrder(match);
      onClearFocusOrder?.();
    }
  }, [focusOrderId, availableOrders, onClearFocusOrder]);

  useEffect(() => {
    if (!authReady || !user || !riderId) return;
    const q = query(collection(db, 'orders'), where('riderId', '==', user.uid), limit(100));
    const applyMyOrders = (docs: Array<{ data: () => unknown }>) => {
      const seen = new Set<string>();
      const list: Order[] = [];
      for (const d of docs) {
        const ord = d.data() as Order;
        if (!ord?.orderId || seen.has(ord.orderId)) continue;
        seen.add(ord.orderId);
        list.push(ord);
      }
      list.sort((a, b) => {
        const ta = getOrderSortMs(a);
        const tb = getOrderSortMs(b);
        if (tb !== ta) return tb - ta;
        return b.orderId.localeCompare(a.orderId);
      });
      setMyOrders(list);
    };
    const unsub = onSnapshot(
      q,
      (snap) => {
        setOrdersSyncError('');
        applyMyOrders(snap.docs);
      },
      (err) => {
        const code = (err as { code?: string })?.code || '';
        console.warn('Assigned rider orders listener:', code, err.message);
        setOrdersSyncError(
          lang === 'bn'
            ? `চলমান অর্ডার সিঙ্ক করা যায়নি (${code || err.message})। রিফ্রেশ বাটনে চাপুন।`
            : `Could not sync assigned orders (${code || err.message}). Tap refresh.`
        );
      }
    );
    // Rely on live onSnapshot only; manual refresh button handles forced server pulls
    return () => {
      unsub();
    };
  }, [authReady, user, riderId, lang]);

  const handleManualRefreshOrders = () => {
    if (refreshingOrders) return;
    setRefreshingOrders(true);
    window.location.reload();
  };

  // Cached one-time rider reviews fetch (30 min TTL) to avoid continuous listener reads
  useEffect(() => {
    if (!authReady || !user || !isRiderRole) {
      setRiderReviews([]);
      return;
    }
    const riderTargetId = rider?.riderId || user.uid;
    const cacheKey = `superfast_rider_reviews_${riderTargetId}`;
    const TTL_MS = 5 * 60 * 1000;
    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { ts: number; items: RiderReview[] };
        if (Array.isArray(parsed.items)) {
          setRiderReviews(parsed.items);
          if (Date.now() - Number(parsed.ts || 0) < TTL_MS) return;
        }
      }
    } catch {
      // Ignore cache error
    }
    let active = true;
    const q = query(
      collection(db, 'riderReviews'),
      where('riderId', '==', riderTargetId),
      limit(12)
    );
    void getDocs(q)
      .then((snap) => {
        if (!active) return;
        const list = snap.docs.map((d) => d.data() as RiderReview);
        list.sort((a, b) => b.reviewId.localeCompare(a.reviewId));
        setRiderReviews(list);
        try {
          localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), items: list }));
        } catch {
          // Ignore quota error
        }
      })
      .catch((err) => console.warn('Rider reviews fetch:', err instanceof Error ? err.message : err));
    return () => {
      active = false;
    };
  }, [authReady, user, isRiderRole, rider?.riderId]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Resolve live product & variant photos from Firestore /products (cached in high-quota IndexedDB
  // so localStorage never overflows and completed history orders never waste reads on app open)
  useEffect(() => {
    const IDB_PHOTO_KEY = 'rider_product_photos_v2';
    const IDB_FETCHED_IDS_KEY = 'rider_fetched_product_ids_v1';
    const LEGACY_PHOTO_KEY = 'superfast_rider_product_photos_v2';

    const runPhotoSync = async () => {
      if (!photoCacheLoadedRef.current) {
        photoCacheLoadedRef.current = true;
        try {
          localStorage.removeItem(LEGACY_PHOTO_KEY);
        } catch {
          // Ignore storage error
        }
        const [saved, cachedIds] = await Promise.all([
          idbGet<Record<string, string>>(IDB_PHOTO_KEY),
          idbGet<string[]>(IDB_FETCHED_IDS_KEY),
        ]);
        if (Array.isArray(cachedIds)) {
          cachedIds.forEach((id) => {
            if (typeof id === 'string' && id) fetchedBaseIdsRef.current.add(id);
          });
        }
        if (saved && typeof saved === 'object' && Object.keys(saved).length > 0 && isMountedRef.current) {
          productPhotosRef.current = { ...saved, ...productPhotosRef.current };
          setProductPhotos((prev) => ({ ...saved, ...prev }));
        }
      }

      const ACTIVE_PHOTO_STATUSES = [
        'Accepted',
        'Shopping / Preparing',
        'Picked Up',
        'On The Way',
        'Return Requested',
        'Return Approved',
      ];
      // Only fetch missing product photos for active/opened orders (never blast dozens of reads for incoming/history lists)
      const previewSiblings = previewOrder
        ? previewOrder.parentCheckoutId
          ? availableOrders.filter((o) => o.parentCheckoutId === previewOrder.parentCheckoutId)
          : [previewOrder]
        : [];
      const allOrders = [
        ...myOrders.filter((o) => ACTIVE_PHOTO_STATUSES.includes(o.status)),
        ...(previewSiblings.length > 0 ? previewSiblings : previewOrder ? [previewOrder] : []),
        ...(doorstepReturnOrder ? [doorstepReturnOrder] : []),
      ];

      const missingBaseIds = new Set<string>();
      for (const ord of allOrders) {
        for (const it of ord.items) {
          if (it.imageUrl) continue;
          const rawId = it.productId || '';
          if (!rawId) continue;
          const sepIdx = rawId.indexOf('__');
          const baseProductId = sepIdx >= 0 ? rawId.slice(0, sepIdx) : rawId;
          const variantId = it.variantId || (sepIdx >= 0 ? rawId.slice(sepIdx + 2) : '');
          const variantKey = variantId ? `${baseProductId}__${variantId}` : '';

          const known =
            productPhotosRef.current[rawId] ||
            (variantKey ? productPhotosRef.current[variantKey] : '') ||
            productPhotosRef.current[baseProductId];

          if (!known && baseProductId && !fetchedBaseIdsRef.current.has(baseProductId) && !inFlightBaseIdsRef.current.has(baseProductId)) {
            missingBaseIds.add(baseProductId);
          }
        }
      }

      if (missingBaseIds.size === 0) return;

      missingBaseIds.forEach((id) => inFlightBaseIdsRef.current.add(id));

      const next: Record<string, string> = {};
      await Promise.all(
        Array.from(missingBaseIds).map(async (baseProductId) => {
          try {
            const pSnap = await getDoc(doc(db, 'products', baseProductId));
            fetchedBaseIdsRef.current.add(baseProductId);
            if (pSnap.exists()) {
              const p = pSnap.data() as Product;
              const baseImg = typeof p.imageUrl === 'string' ? p.imageUrl.trim() : '';
              if (baseImg) {
                next[baseProductId] = baseImg;
              }
              if (Array.isArray(p.variants)) {
                for (const v of p.variants) {
                  const vImg = typeof v.imageUrl === 'string' ? v.imageUrl.trim() : '';
                  // Only store variant entry when distinct from base image to avoid duplicating large base64 strings
                  if (v.variantId && vImg && vImg !== baseImg) {
                    next[`${baseProductId}__${v.variantId}`] = vImg;
                  }
                }
              }
            }
          } catch (err) {
            console.warn('Product photo lookup:', baseProductId, err instanceof Error ? err.message : err);
          } finally {
            inFlightBaseIdsRef.current.delete(baseProductId);
          }
        })
      );

      void idbSet(IDB_FETCHED_IDS_KEY, Array.from(fetchedBaseIdsRef.current));
      if (Object.keys(next).length > 0) {
        const merged = { ...productPhotosRef.current, ...next };
        productPhotosRef.current = merged;
        void idbSet(IDB_PHOTO_KEY, merged);
        if (isMountedRef.current) {
          setProductPhotos((prev) => ({ ...prev, ...next }));
        }
      }
    };

    void runPhotoSync();
  }, [availableOrders.length, myOrders.length, previewOrder?.orderId, doorstepReturnOrder?.orderId]);

  // Keep refs synced so private fetches never re-read already loaded docs
  useEffect(() => {
    privateContactsRef.current = privateContacts;
  }, [privateContacts]);
  useEffect(() => {
    deliveryPhotosRef.current = deliveryPhotos;
  }, [deliveryPhotos]);

  const loadSinglePrivateDetails = async (orderId: string) => {
    if (!user || loadingPrivateId === orderId) return;
    setLoadingPrivateId(orderId);
    try {
      const [cSnap, pSnap] = await Promise.allSettled([
        !privateContactsRef.current[orderId]
          ? getDoc(doc(db, 'orders', orderId, 'private', 'contact'))
          : Promise.resolve(null),
        !deliveryPhotosRef.current[orderId]
          ? getDoc(doc(db, 'orders', orderId, 'private', 'deliveryPhotos'))
          : Promise.resolve(null),
      ]);
      if (cSnap.status === 'fulfilled' && cSnap.value && cSnap.value.exists()) {
        const contactData = cSnap.value.data() as OrderPrivateContact;
        setPrivateContacts((prev) => ({ ...prev, [orderId]: contactData }));
      }
      if (pSnap.status === 'fulfilled' && pSnap.value && pSnap.value.exists()) {
        const photoData = pSnap.value.data() as OrderDeliveryPhotos;
        setDeliveryPhotos((prev) => ({ ...prev, [orderId]: photoData }));
      }
    } finally {
      setLoadingPrivateId((prev) => (prev === orderId ? null : prev));
    }
  };

  const activePrivateOrderIdsKey = useMemo(() => {
    const ACTIVE_PRIVATE_STATUSES = [
      'Accepted',
      'Shopping / Preparing',
      'Picked Up',
      'On The Way',
      'Return Requested',
      'Return Approved',
    ];
    return myOrders
      .filter((o) => ACTIVE_PRIVATE_STATUSES.includes(o.status))
      .map((o) => o.orderId)
      .sort()
      .join(',');
  }, [myOrders]);

  // Load isolated customer contact PII and road photos ONCE per active order (permanently cached in IndexedDB
  // so status updates Accepted -> Picked Up -> On The Way -> Delivered NEVER re-read base64 road photos!)
  useEffect(() => {
    if (!authReady || !user) {
      setPrivateContacts({});
      setDeliveryPhotos({});
      privateCacheLoadedRef.current = false;
      return;
    }
    const IDB_PRIVATE_KEY = `rider_private_cache_v1_${user.uid}`;
    const targetIds = activePrivateOrderIdsKey.split(',').filter(Boolean);
    if (targetIds.length === 0) return;

    let active = true;
    const loadPrivateDetails = async () => {
      if (!privateCacheLoadedRef.current) {
        privateCacheLoadedRef.current = true;
        const cached = await idbGet<{
          contacts?: Record<string, OrderPrivateContact>;
          photos?: Record<string, OrderDeliveryPhotos>;
          emptyPhotoIds?: string[];
        }>(IDB_PRIVATE_KEY);
        if (!active) return;
        if (Array.isArray(cached?.emptyPhotoIds)) {
          cached!.emptyPhotoIds.forEach((id) => checkedEmptyPhotoIdsRef.current.add(id));
        }
        if (cached?.contacts) {
          privateContactsRef.current = { ...cached.contacts, ...privateContactsRef.current };
          setPrivateContacts((prev) => ({ ...cached.contacts, ...prev }));
        }
        if (cached?.photos) {
          deliveryPhotosRef.current = { ...cached.photos, ...deliveryPhotosRef.current };
          setDeliveryPhotos((prev) => ({ ...cached.photos, ...prev }));
        }
      }

      const nextContacts: Record<string, OrderPrivateContact> = {};
      const nextPhotos: Record<string, OrderDeliveryPhotos> = {};
      let markedEmpty = false;
      for (const orderId of targetIds) {
        if (!privateContactsRef.current[orderId]) {
          try {
            const snap = await getDoc(doc(db, 'orders', orderId, 'private', 'contact'));
            if (snap.exists()) {
              nextContacts[orderId] = snap.data() as OrderPrivateContact;
            }
          } catch {
            // Revoked or unavailable
          }
        }
        if (!deliveryPhotosRef.current[orderId] && !checkedEmptyPhotoIdsRef.current.has(orderId)) {
          try {
            const pSnap = await getDoc(doc(db, 'orders', orderId, 'private', 'deliveryPhotos'));
            if (pSnap.exists()) {
              nextPhotos[orderId] = pSnap.data() as OrderDeliveryPhotos;
            } else {
              checkedEmptyPhotoIdsRef.current.add(orderId);
              markedEmpty = true;
            }
          } catch {
            checkedEmptyPhotoIdsRef.current.add(orderId);
            markedEmpty = true;
          }
        }
      }
      if (!active) return;
      const mergedContacts = { ...privateContactsRef.current, ...nextContacts };
      const mergedPhotos = { ...deliveryPhotosRef.current, ...nextPhotos };
      if (Object.keys(nextContacts).length > 0) {
        privateContactsRef.current = mergedContacts;
        setPrivateContacts(mergedContacts);
      }
      if (Object.keys(nextPhotos).length > 0) {
        deliveryPhotosRef.current = mergedPhotos;
        setDeliveryPhotos(mergedPhotos);
      }
      if (Object.keys(nextContacts).length > 0 || Object.keys(nextPhotos).length > 0 || markedEmpty) {
        await idbSet(IDB_PRIVATE_KEY, {
          contacts: mergedContacts,
          photos: mergedPhotos,
          emptyPhotoIds: Array.from(checkedEmptyPhotoIdsRef.current).slice(-60),
        });
      }
    };
    void loadPrivateDetails();
    return () => {
      active = false;
    };
  }, [authReady, user, activePrivateOrderIdsKey]);

  const onTheWayOrderIdsKey = useMemo(
    () =>
      myOrders
        .filter((o) => o.status === 'On The Way')
        .map((o) => o.orderId)
        .sort()
        .join(','),
    [myOrders]
  );

  // Silently cache the OTP secret in memory (NEVER rendered in UI) for 'On The Way' orders
  // keyed by stable orderId string so unrelated updates never re-trigger OTP reads.
  useEffect(() => {
    if (!authReady || !user) {
      otpCacheRef.current = {};
      return;
    }
    const ids = onTheWayOrderIdsKey.split(',').filter(Boolean);
    if (ids.length === 0) return;
    let active = true;
    for (const orderId of ids) {
      if (otpCacheRef.current[orderId]) continue;
      void getDoc(doc(db, 'orders', orderId, 'security', 'otp'))
        .then((snap) => {
          if (!active || !snap.exists()) return;
          const secret = snap.data() as OrderOtpSecret;
          const val = normalizeOtpDigits(String(secret.otp ?? ''));
          if (val.length === 4) {
            otpCacheRef.current[orderId] = val;
          }
        })
        .catch(() => {
          // Will retry with token refresh when rider submits OTP
        });
    }
    return () => {
      active = false;
    };
  }, [authReady, user, onTheWayOrderIdsKey]);

  const feeSettlement = useMemo(() => {
    const delivered = myOrders
      .filter(isOrderIncomeUnlocked)
      .slice()
      .sort((a, b) => {
        const ta = getOrderUnlockMs(a);
        const tb = getOrderUnlockMs(b);
        if (ta !== tb) return ta - tb;
        return a.orderId.localeCompare(b.orderId);
      });

    // Delivered via OTP (or collected return) where shop due has NOT been paid yet — NOT unlocked into income!
    const awaitingShopDueOrders = myOrders.filter(
      (o) =>
        (o.status === 'Delivered' || (o.status === 'Returned' && o.paymentStatus === 'collected')) &&
        !isOrderIncomeUnlocked(o)
    );

    const approvals = Array.isArray(rider?.feeApprovals) ? rider!.feeApprovals : [];
    const approvedCount = Math.max(0, Math.floor(Number(rider?.approvedDeliveredCount) || 0));
    // Cutoff timestamp: prefer the latest approval's submittedAtMs (so orders settled while review was ongoing stay Pending!)
    const approvedCutoffMs =
      approvals.length > 0
        ? Math.max(0, ...approvals.map((ap) => Number(ap.submittedAtMs) || Number(ap.approvedAtMs) || 0))
        : Math.max(0, Number(rider?.lastFeeApprovedAtMs) || 0);

    const paidOrderIds = new Set<string>();
    if (approvedCutoffMs > 0) {
      // Mark ONLY orders unlocked at/before the approval cutoff as paid (up to approvedCount for legacy items)
      const eligibleOlder = delivered.filter((o) => {
        const ts = getOrderUnlockMs(o);
        return ts > 0 ? ts <= approvedCutoffMs : false;
      });
      if (approvals.length > 0) {
        eligibleOlder.forEach((o) => {
          paidOrderIds.add(o.orderId);
        });
      }
      if (paidOrderIds.size < approvedCount) {
        const fallbackPool = eligibleOlder.length > 0 ? eligibleOlder : delivered;
        for (const o of fallbackPool) {
          if (paidOrderIds.size >= approvedCount) break;
          paidOrderIds.add(o.orderId);
        }
      }
    } else if (approvedCount > 0) {
      delivered.slice(0, approvedCount).forEach((o) => paidOrderIds.add(o.orderId));
    }

    const pendingDelivered = delivered.filter((o) => !paidOrderIds.has(o.orderId));
    const paidDelivered = delivered.filter((o) => paidOrderIds.has(o.orderId));

    const pendingSub = rider?.pendingFeeSubmission ?? null;
    const isOngoingSub = pendingSub?.status === 'ongoing';
    const ongoingCount = isOngoingSub ? Math.max(0, Math.floor(Number(pendingSub.deliveries) || 0)) : 0;
    const ongoingOrderIds = new Set<string>();
    if (ongoingCount > 0) {
      pendingDelivered.slice(0, ongoingCount).forEach((o) => ongoingOrderIds.add(o.orderId));
    }

    const getOrderRiderIncome = (o: Order) =>
      typeof o.riderAllocation === 'number' && Number.isFinite(o.riderAllocation) && o.riderAllocation >= 0
        ? Number(o.riderAllocation)
        : 18;
    const getOrderPlatformFee = (o: Order) =>
      typeof o.platformFee === 'number' && Number.isFinite(o.platformFee) && o.platformFee >= 0
        ? Number(o.platformFee)
        : 7;

    const awaitingShopDueEarnings = awaitingShopDueOrders.reduce(
      (s, o) => s + getOrderRiderIncome(o),
      0
    );
    const pendingPlatformFee = pendingDelivered.reduce((s, o) => s + getOrderPlatformFee(o), 0);
    const pendingDeliveredEarnings = pendingDelivered.reduce(
      (s, o) => s + getOrderRiderIncome(o),
      0
    );
    const ongoingEarnings = pendingDelivered
      .filter((o) => ongoingOrderIds.has(o.orderId))
      .reduce((s, o) => s + getOrderRiderIncome(o), 0);
    const paidDeliveredSum = paidDelivered.reduce((s, o) => s + getOrderRiderIncome(o), 0);
    const paidPlatformFee =
      Number(rider?.paidPlatformFeeTotal) ||
      paidDelivered.reduce((s, o) => s + getOrderPlatformFee(o), 0);
    const totalApprovedIncome = approvals.reduce(
      (s, ap) =>
        s +
        (Number(ap.riderIncome) > 0
          ? Number(ap.riderIncome)
          : Math.max(0, Number(ap.deliveries) || 0) * 18),
      0
    );

    return {
      completedCount: delivered.length,
      deliveredOrders: delivered,
      awaitingShopDueCount: awaitingShopDueOrders.length,
      awaitingShopDueEarnings,
      approvedCount,
      paidDeliveredCount: paidDelivered.length,
      pendingDeliveredCount: pendingDelivered.length,
      pendingDeliveredOrders: pendingDelivered,
      paidOrderIds,
      ongoingOrderIds,
      ongoingCount: ongoingOrderIds.size,
      ongoingEarnings:
        ongoingOrderIds.size > 0
          ? ongoingEarnings
          : isOngoingSub
            ? Math.max(0, Number(pendingSub?.riderIncome) || 0)
            : 0,
      pendingSub,
      isOngoingSub,
      paidEarnings: totalApprovedIncome > 0 ? totalApprovedIncome : paidDeliveredSum,
      pendingEarnings: pendingDeliveredEarnings,
      pendingDeliveredEarnings,
      pendingPlatformFee,
      paidPlatformFee,
      approvals,
      getOrderRiderIncome,
      getOrderPlatformFee,
    };
  }, [myOrders, rider]);

  const filteredDelivered = useMemo(() => {
    const startMs = getPeriodStartMs(incomePeriod, nowTickMs);
    const rows = feeSettlement.deliveredOrders.filter((o) => {
      if (incomePeriod === 'all') return true;
      const ms = getOrderUnlockMs(o);
      if (ms > 0) return ms >= startMs;
      // Fallback: check createdAt if neither shopPaidAtMs nor deliveredAtMs exists on legacy order
      const created = (o as unknown as { createdAt?: { toMillis?: () => number } }).createdAt;
      const createdMs = typeof created?.toMillis === 'function' ? created.toMillis() : 0;
      return createdMs > 0 ? createdMs >= startMs : false;
    });
    const totalIncome = rows.reduce((s, o) => s + feeSettlement.getOrderRiderIncome(o), 0);
    const totalFee = rows.reduce((s, o) => s + feeSettlement.getOrderPlatformFee(o), 0);
    return { rows, count: rows.length, totalIncome, totalFee };
  }, [feeSettlement, incomePeriod, nowTickMs]);

  const filteredApprovals = useMemo(() => {
    const startMs = getPeriodStartMs(incomePeriod, nowTickMs);
    const rows = feeSettlement.approvals.filter(
      (ap) => (Number(ap.approvedAtMs) || 0) >= startMs
    );
    const totalDeliveries = rows.reduce((s, ap) => s + Math.max(0, Number(ap.deliveries) || 0), 0);
    const totalIncome = rows.reduce(
      (s, ap) =>
        s +
        (Number(ap.riderIncome) > 0
          ? Number(ap.riderIncome)
          : Math.max(0, Number(ap.deliveries) || 0) * 18),
      0
    );
    const totalFee = rows.reduce((s, ap) => s + Math.max(0, Number(ap.platformFee) || 0), 0);
    return { rows, totalDeliveries, totalIncome, totalFee };
  }, [feeSettlement.approvals, incomePeriod, nowTickMs]);

  const handleUploadFeeProof = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFeeUploadingProof(true);
    try {
      const compressed = await compressCatalogImage(file, {
        maxDim: 360,
        maxLength: 22_000,
      });
      setFeeProofImage(compressed);
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : lang === 'bn'
            ? 'প্রুফ ছবি প্রসেস করা যায়নি।'
            : 'Could not process proof image.',
        'error'
      );
    } finally {
      setFeeUploadingProof(false);
    }
  };

  const handleSubmitFeeProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !rider) return;
    if (feeSettlement.pendingDeliveredCount <= 0) {
      notify(
        lang === 'bn'
          ? 'সাবমিট করার মতো কোনো পেন্ডিং ডেলিভারি নেই।'
          : 'No pending deliveries to submit.',
        'info'
      );
      return;
    }
    const slice = feeSettlement.pendingDeliveredOrders;
    const cleanCount = slice.length;
    const platformFee = slice.reduce((s, o) => s + feeSettlement.getOrderPlatformFee(o), 0);
    const riderIncome = slice.reduce((s, o) => s + feeSettlement.getOrderRiderIncome(o), 0);
    const cleanNote = feeProofNote.trim().slice(0, 300);

    if (feeMethod !== 'cash' && !cleanNote && !feeProofImage) {
      notify(
        lang === 'bn'
          ? 'বিকাশ/নগদ/রকেট বা অন্যান্য মেথডে TrxID/নম্বর অথবা প্রুফ স্ক্রিনশট দিন।'
          : 'Please provide a TrxID/sender note or proof screenshot.',
        'error'
      );
      return;
    }

    setFeeSubmitting(true);
    try {
      const nowMs = Date.now();
      const submission: RiderFeeSubmission = {
        submissionId: `SUB-${nowMs}`,
        deliveries: cleanCount,
        platformFee,
        riderIncome,
        method: feeMethod,
        proofNote: cleanNote || (feeMethod === 'cash' ? 'ক্যাশ হ্যান্ডওভার' : ''),
        ...(feeProofImage ? { proofImageDataUrl: feeProofImage } : {}),
        submittedAtMs: nowMs,
        status: 'ongoing',
      };
      await updateDoc(doc(db, 'deliveryPersonnel', rider.riderId), {
        pendingFeeSubmission: submission,
        updatedAt: serverTimestamp(),
      });
      setRider((prev) =>
        prev ? { ...prev, pendingFeeSubmission: submission } : prev
      );
      setFeeProofNote('');
      setFeeProofImage('');
      setNowTickMs(nowMs);
      notify(
        lang === 'bn'
          ? 'উইথড্র রিকুয়েস্ট সাবমিট হয়েছে! স্ট্যাটাস এখন অনগোয়িং। ৩০ মিনিটের মধ্যে অ্যাডমিন রিভিউ করে এপ্রুভ করবেন।'
          : 'Withdraw request submitted! Status is now Ongoing for admin review within 30 minutes.',
        'success'
      );
    } catch (err) {
      notify(
        lang === 'bn'
          ? 'উইথড্র রিকুয়েস্ট পাঠানো যায়নি। অনুগ্রহ করে ইন্টারনেট সংযোগ চেক করে আবার চেষ্টা করুন।'
          : 'Could not submit withdraw request. Please try again.',
        'error'
      );
      handleFirestoreError(err, OperationType.UPDATE, `deliveryPersonnel/${rider.riderId}`);
    } finally {
      setFeeSubmitting(false);
    }
  };

  const ratingStats = useMemo(() => {
    if (riderReviews.length === 0) return { avg: 0, count: 0 };
    const sum = riderReviews.reduce((acc, r) => acc + (Number(r.rating) || 0), 0);
    return { avg: sum / riderReviews.length, count: riderReviews.length };
  }, [riderReviews]);

  const getItemPhoto = (it: OrderItem): string => {
    if (it.imageUrl) return it.imageUrl;
    const rawId = it.productId || '';
    if (rawId && productPhotos[rawId]) return productPhotos[rawId];
    const sepIdx = rawId.indexOf('__');
    const baseProductId = sepIdx >= 0 ? rawId.slice(0, sepIdx) : rawId;
    const variantId = it.variantId || (sepIdx >= 0 ? rawId.slice(sepIdx + 2) : '');
    if (variantId && productPhotos[`${baseProductId}__${variantId}`]) {
      return productPhotos[`${baseProductId}__${variantId}`];
    }
    return (baseProductId && productPhotos[baseProductId]) || '';
  };

  const getItemUnitPrice = (it: OrderItem): number => {
    const discount = Math.min(100, Math.max(0, Number(it.discountPercent) || 0));
    return Math.round(it.price * (1 - discount / 100) * 100) / 100;
  };

  const getItemLineTotal = (it: OrderItem): number => {
    if (it.customAmount && it.customAmount > 0) return it.customAmount;
    return Math.round(getItemUnitPrice(it) * it.quantity * 100) / 100;
  };

  const handleAutoCancelExpired = async (orderOrOrders: Order | Order[]) => {
    if (!user || !rider || rider.approvalStatus !== 'approved') return;
    const targets = (Array.isArray(orderOrOrders) ? orderOrOrders : [orderOrOrders]).filter(
      (o) => !o.riderId && ['Pending', 'Confirmed'].includes(o.status)
    );
    if (targets.length === 0) return;
    const targetIds = new Set(targets.map((o) => o.orderId));
    try {
      const batch = writeBatch(db);
      for (const target of targets) {
        batch.update(doc(db, 'orders', target.orderId), {
          status: 'Cancelled',
          cancelReason: 'Auto-cancelled: no rider accepted within the time limit.',
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      setAvailableOrders((prev) => prev.filter((o) => !targetIds.has(o.orderId)));
      setPreviewOrder((prev) => (prev && targetIds.has(prev.orderId) ? null : prev));
    } catch {
      // Already cancelled or accepted by another user/rider
      setAvailableOrders((prev) => prev.filter((o) => !targetIds.has(o.orderId)));
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !locSel.neighborhoodId) {
      notify('Select your preferred District → Upazila → Village/Union → Neighborhood/Mohalla.', 'error');
      return;
    }
    try {
      await setDoc(doc(db, 'deliveryPersonnel', user.uid), {
        riderId: user.uid,
        uid: user.uid,
        fullName: fullName.trim().slice(0, 120),
        phone: phone.trim().slice(0, 30),
        email: (user.email || '').slice(0, 200),
        locationId: locSel.neighborhoodId,
        assignedLocationIds: [locSel.neighborhoodId],
        vehicleType,
        presentAddress: presentAddress.trim().slice(0, 240),
        emergencyContact: emergencyContact.trim().slice(0, 80),
        nidLastFour: nidLastFour.trim().slice(0, 20),
        approvalStatus: 'pending',
        isOnline: false,
        rating: 0,
        completedDeliveries: 0,
        totalEarnings: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      notify('Rider application submitted. Admin approval and location assignment required.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `deliveryPersonnel/${user.uid}`);
    }
  };

  const toggleOnline = async () => {
    if (!user || !rider) return;
    const prevOnline = rider.isOnline;
    const nextOnline = !prevOnline;
    setRider((prev) => (prev ? { ...prev, isOnline: nextOnline } : prev));
    try {
      await updateDoc(doc(db, 'deliveryPersonnel', user.uid), {
        isOnline: nextOnline,
        updatedAt: serverTimestamp(),
      });
      if (rider.approvalStatus === 'approved') {
        await updateDoc(doc(db, 'publicRiders', user.uid), {
          isOnline: nextOnline,
          phone: (rider.phone || '').slice(0, 30),
          vehicleType: rider.vehicleType,
          updatedAt: serverTimestamp(),
        }).catch((err) => console.warn('publicRiders isOnline sync failed:', err));
      }
      notify(
        nextOnline
          ? 'আপনি এখন অনলাইন আছেন।'
          : 'আপনি এখন অফলাইন আছেন।',
        'success'
      );
    } catch (err) {
      setRider((prev) => (prev ? { ...prev, isOnline: prevOnline } : prev));
      notify(
        err instanceof Error ? err.message : 'অনলাইন স্ট্যাটাস আপডেট করা যায়নি।',
        'error'
      );
    }
  };

  const handleIgnoreOrder = async (orderOrOrders: Order | Order[]) => {
    if (!user || !rider || rider.approvalStatus !== 'approved') return;
    const targets = Array.isArray(orderOrOrders) ? orderOrOrders : [orderOrOrders];
    if (targets.length === 0) return;
    const targetIds = new Set(targets.map((o) => o.orderId));
    try {
      if (targets.length === 1) {
        await updateDoc(doc(db, 'orders', targets[0].orderId), {
          ignoredByRiderIds: arrayUnion(user.uid),
          updatedAt: serverTimestamp(),
        });
      } else {
        const batch = writeBatch(db);
        for (const target of targets) {
          batch.update(doc(db, 'orders', target.orderId), {
            ignoredByRiderIds: arrayUnion(user.uid),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }
      setAvailableOrders((prev) => prev.filter((o) => !targetIds.has(o.orderId)));
      setPreviewOrder(null);
      notify(
        targets.length > 1
          ? lang === 'bn'
            ? `${targets.length}টি দোকানের একত্রিত অর্ডার ইগনোর করা হয়েছে।`
            : `Ignored combined order across ${targets.length} shops.`
          : `Order ${targets[0].orderId} ignored. Other eligible riders can still accept it.`,
        'info'
      );
    } catch (err) {
      console.error('Ignore order error:', err);
      notify(
        err instanceof Error
          ? err.message
          : lang === 'bn'
            ? 'অর্ডার ইগনোর করা যায়নি।'
            : 'Unable to ignore order.',
        'error'
      );
    }
  };

  const handleAtomicAccept = async (orderOrOrders: Order | Order[]) => {
    if (!user || !rider) return;
    const targets = Array.isArray(orderOrOrders) ? orderOrOrders : [orderOrOrders];
    if (targets.length === 0) return;
    if (rider.approvalStatus !== 'approved') {
      notify('Your rider account must be approved by Admin before accepting orders.', 'error');
      return;
    }
    if (targets.some((o) => !authorizedLocationIds.includes(o.locationId))) {
      notify('You are not authorized to accept orders outside your assigned locations.', 'error');
      return;
    }
    const orderRefs = targets.map((o) => doc(db, 'orders', o.orderId));
    try {
      await runTransaction(db, async (tx) => {
        const snaps = await Promise.all(orderRefs.map((ref) => tx.get(ref)));
        for (const snap of snaps) {
          if (!snap.exists()) throw new Error('Order no longer exists.');
          const current = snap.data() as Order;
          if (current.riderId && current.riderId !== '') {
            throw new Error('Another rider already accepted this order.');
          }
          if ((current.ignoredByRiderIds || []).includes(user.uid)) {
            throw new Error('You have already ignored this order.');
          }
          if (!['Pending', 'Confirmed'].includes(current.status)) {
            throw new Error('Order is no longer available.');
          }
        }
        for (const ref of orderRefs) {
          tx.update(ref, {
            riderId: user.uid,
            riderName: rider.fullName,
            riderPhone: rider.phone,
            riderVehicle: rider.vehicleType,
            status: 'Accepted',
            updatedAt: serverTimestamp(),
          });
        }
      });

      const primary = targets[0];
      const shopSummary = Array.from(new Set(targets.map((o) => o.shopName))).join(', ');
      const nId = `NTF-${Date.now()}-ACC`;
      await setDoc(doc(db, 'notifications', nId), {
        notificationId: nId,
        recipientId: primary.customerId,
        title:
          targets.length > 1
            ? `Rider assigned for ${targets.length} shops (${primary.orderId})`
            : `Rider assigned for ${primary.orderId}`,
        body:
          targets.length > 1
            ? `${rider.fullName} (${rider.vehicleType}) · ${rider.phone} accepted your combined order (${shopSummary}). Live chat is now open.`
            : `${rider.fullName} (${rider.vehicleType}) · ${rider.phone} accepted your order. Live chat is now open.`,
        type: 'rider_accepted',
        orderId: primary.orderId,
        isRead: false,
        createdAt: serverTimestamp(),
      }).catch(() => {});

      const targetIds = new Set(targets.map((o) => o.orderId));
      const acceptedOrders: Order[] = targets.map((o) => ({
        ...o,
        riderId: user.uid,
        riderName: rider.fullName,
        riderPhone: rider.phone,
        riderVehicle: rider.vehicleType,
        status: 'Accepted',
      }));
      setAvailableOrders((prev) => prev.filter((o) => !targetIds.has(o.orderId)));
      setMyOrders((prev) => {
        const next = [...acceptedOrders, ...prev.filter((o) => !targetIds.has(o.orderId))];
        next.sort((a, b) => b.orderId.localeCompare(a.orderId));
        return next;
      });
      setPreviewOrder(null);
      setRiderTab('active');
      notify(
        targets.length > 1
          ? lang === 'bn'
            ? `${targets.length}টি দোকানের একত্রিত অর্ডার গ্রহণ করা হয়েছে। কাস্টমার যোগাযোগ এখন চালু।`
            : `Accepted combined order across ${targets.length} shops. Customer contact and chat are now unlocked.`
          : `Accepted ${primary.orderId}. Customer contact and chat are now unlocked.`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to accept order.', 'error');
    }
  };

  const advanceStatus = async (order: Order, nextStatus: 'Picked Up' | 'On The Way' | 'Delivered') => {
    if (nextStatus === 'Delivered') {
      const entered = normalizeOtpDigits(otpInputs[order.orderId] || '');
      if (entered.length !== 4) {
        notify('কাস্টমারের দেওয়া ৪ সংখ্যার সঠিক OTP লিখুন।', 'error');
        return;
      }
      // Verify securely: use pre-cached OTP first (0 reads!), otherwise fetch from Firestore
      let expected = otpCacheRef.current[order.orderId] || '';
      let lastErrCode = '';
      const otpRef = doc(db, 'orders', order.orderId, 'security', 'otp');
      if (!expected) {
        try {
          const otpSnap = await getDoc(otpRef);
          if (otpSnap.exists()) {
            const secret = otpSnap.data() as OrderOtpSecret;
            expected = normalizeOtpDigits(String(secret.otp ?? ''));
            if (expected.length === 4) {
              otpCacheRef.current[order.orderId] = expected;
            }
          } else {
            notify('এই অর্ডারের জন্য OTP পাওয়া যায়নি।', 'error');
            return;
          }
        } catch (firstErr) {
        const code1 = (firstErr as { code?: string })?.code || '';
        lastErrCode = code1 || (firstErr instanceof Error ? firstErr.message : 'unknown');
        console.warn('OTP primary read failed, retrying with refreshed token:', lastErrCode);
        try {
          if (riderAuth.currentUser) {
            await riderAuth.currentUser.getIdToken(true);
          }
          const serverSnap = await getDocFromServer(otpRef);
          if (serverSnap.exists()) {
            const secret = serverSnap.data() as OrderOtpSecret;
            expected = normalizeOtpDigits(String(secret.otp ?? ''));
            if (expected.length === 4) {
              otpCacheRef.current[order.orderId] = expected;
            }
          } else {
            notify('এই অর্ডারের জন্য OTP পাওয়া যায়নি।', 'error');
            return;
          }
        } catch (retryErr) {
          const code2 = (retryErr as { code?: string })?.code || '';
          lastErrCode = code2 || lastErrCode;
          console.error('OTP retry read failed:', lastErrCode, retryErr);
          if (otpCacheRef.current[order.orderId]) {
            expected = otpCacheRef.current[order.orderId];
          }
        }
      }
      }

      if (!expected) {
        if (lastErrCode.includes('permission-denied')) {
          notify('OTP পড়ার অনুমতি পাওয়া যায়নি (permission-denied)। পেজ রিফ্রেশ করে আবার চেষ্টা করুন।', 'error');
        } else if (lastErrCode.includes('resource-exhausted')) {
          notify('ফায়ারবেস দৈনিক কোটা শেষ হয়ে গেছে (resource-exhausted)।', 'error');
        } else if (lastErrCode.includes('unavailable')) {
          notify('ইন্টারনেট সংযোগ বিচ্ছিন্ন রয়েছে (unavailable)। সংযোগ চালু করে আবার চেষ্টা করুন।', 'error');
        } else {
          notify(`OTP যাচাই করা যায়নি (${lastErrCode || 'network'})। আবার চেষ্টা করুন।`, 'error');
        }
        return;
      }

      if (entered !== expected) {
        notify('OTP মেলেনি! কাস্টমারের কাছে থাকা ৪ সংখ্যার সঠিক OTP আবার যাচাই করুন।', 'error');
        return;
      }
    }

    const nowMs = Date.now();
    try {
      if (nextStatus === 'Delivered' && user) {
        const nextPaymentStatus = order.paymentMethod === 'cod' ? 'collected' : order.paymentStatus;
        const nextShopPaymentStatus = order.shopPaymentStatus || (order.subtotal > 0 ? 'due' : 'paid');
        const batch = writeBatch(db);
        batch.update(doc(db, 'orders', order.orderId), {
          status: 'Delivered',
          paymentStatus: nextPaymentStatus,
          shopPaymentStatus: nextShopPaymentStatus,
          deliveredAtMs: nowMs,
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'riderDeliveryHistory', order.orderId), {
          orderId: order.orderId,
          riderId: user.uid,
          shopName: (order.shopName || 'Shop').slice(0, 120),
          locationLabel: (order.locationLabel || order.locationId || '').slice(0, 200),
          itemCount: Math.max(1, order.items.length),
          totalWeightKg: Math.max(0, Number(order.totalWeightKg) || 0),
          finalAmount: Math.max(0, Number(order.finalAmount) || 0),
          deliveredAt: serverTimestamp(),
          deliveredAtMs: nowMs,
        });
        await batch.commit();
        patchOrderLocally(order.orderId, {
          status: 'Delivered',
          paymentStatus: nextPaymentStatus,
          shopPaymentStatus: nextShopPaymentStatus,
          deliveredAtMs: nowMs,
        });
        setOtpInputs((p) => {
          const copy = { ...p };
          delete copy[order.orderId];
          return copy;
        });
        delete otpCacheRef.current[order.orderId];
        // Best-effort sync of completed deliveries counter & contact to public profile
        const newCompletedCount = myOrders.filter((o) => o.status === 'Delivered').length + 1;
        await updateDoc(doc(db, 'publicRiders', user.uid), {
          phone: (rider?.phone || '').slice(0, 30),
          vehicleType: rider?.vehicleType || 'motorbike',
          completedDeliveries: Math.max(newCompletedCount, (rider?.completedDeliveries || 0) + 1),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      } else if (nextStatus === 'Picked Up') {
        const nextShopPaymentStatus = order.shopPaymentStatus || 'due';
        const pickedUpAtMs = order.pickedUpAtMs || nowMs;
        await updateDoc(doc(db, 'orders', order.orderId), {
          status: 'Picked Up',
          shopPaymentStatus: nextShopPaymentStatus,
          pickedUpAtMs,
          updatedAt: serverTimestamp(),
        });
        patchOrderLocally(order.orderId, {
          status: 'Picked Up',
          shopPaymentStatus: nextShopPaymentStatus,
          pickedUpAtMs,
        });
      } else {
        await updateDoc(doc(db, 'orders', order.orderId), {
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
        patchOrderLocally(order.orderId, { status: nextStatus });
      }
      notify(
        nextStatus === 'Picked Up'
          ? 'পণ্য পিকআপ সম্পন্ন! স্ট্যাটাস "দোকানের ডিউ" হয়েছে এবং লাইভ মেমো তৈরি হয়েছে।'
          : nextStatus === 'Delivered'
            ? 'কাস্টমার ডেলিভার্ড সম্পন্ন! মেমো আপডেট হয়েছে — এখন দোকানদারের ডিউ পরিশোধ করে পেইড করুন।'
            : `অর্ডার ${order.orderId} এখন ${nextStatus}.`,
        'success'
      );
    } catch (err) {
      console.error('Advance status error:', err);
      notify(
        err instanceof Error
          ? err.message
          : lang === 'bn'
            ? 'অর্ডারের স্ট্যাটাস আপডেট করা যায়নি।'
            : 'Unable to update order status.',
        'error'
      );
    }
  };

  const advanceGroupStatus = async (
    group: OrderGroup,
    nextStatus: 'Picked Up' | 'On The Way' | 'Delivered'
  ) => {
    const targets =
      nextStatus === 'Picked Up'
        ? group.orders.filter((o) => ['Accepted', 'Shopping / Preparing'].includes(o.status))
        : nextStatus === 'On The Way'
          ? group.orders.filter((o) => o.status === 'Picked Up')
          : group.orders.filter((o) => o.status === 'On The Way');
    if (targets.length === 0) return;

    if (targets.length === 1 && nextStatus !== 'Delivered') {
      await advanceStatus(targets[0], nextStatus);
      return;
    }

    if (nextStatus === 'Delivered') {
      const entered = normalizeOtpDigits(otpInputs[group.key] || '');
      if (entered.length !== 4) {
        notify('কাস্টমারের দেওয়া ৪ সংখ্যার সঠিক OTP লিখুন।', 'error');
        return;
      }

      const fetchOrderOtp = async (orderId: string): Promise<{ otp: string; errCode: string }> => {
        const cached = otpCacheRef.current[orderId] || '';
        if (cached.length === 4) return { otp: cached, errCode: '' };
        const otpRef = doc(db, 'orders', orderId, 'security', 'otp');
        let lastErrCode = '';
        try {
          const otpSnap = await getDoc(otpRef);
          if (otpSnap.exists()) {
            const secret = otpSnap.data() as OrderOtpSecret;
            const val = normalizeOtpDigits(String(secret.otp ?? ''));
            if (val.length === 4) {
              otpCacheRef.current[orderId] = val;
              return { otp: val, errCode: '' };
            }
          }
        } catch (firstErr) {
          const code1 = (firstErr as { code?: string })?.code || '';
          lastErrCode = code1 || (firstErr instanceof Error ? firstErr.message : 'unknown');
          try {
            if (riderAuth.currentUser) {
              await riderAuth.currentUser.getIdToken(true);
            }
            const serverSnap = await getDocFromServer(otpRef);
            if (serverSnap.exists()) {
              const secret = serverSnap.data() as OrderOtpSecret;
              const val = normalizeOtpDigits(String(secret.otp ?? ''));
              if (val.length === 4) {
                otpCacheRef.current[orderId] = val;
                return { otp: val, errCode: '' };
              }
            }
          } catch (retryErr) {
            const code2 = (retryErr as { code?: string })?.code || '';
            lastErrCode = code2 || lastErrCode;
          }
        }
        return { otp: otpCacheRef.current[orderId] || '', errCode: lastErrCode };
      };

      const candidateIds = Array.from(
        new Set([group.primaryOrder.orderId, ...targets.map((o) => o.orderId)])
      );
      let matched = false;
      let anyFetched = false;
      let lastErrCode = '';
      for (const cid of candidateIds) {
        const res = await fetchOrderOtp(cid);
        if (res.errCode) lastErrCode = res.errCode;
        if (res.otp) {
          anyFetched = true;
          if (entered === res.otp) {
            matched = true;
            break;
          }
        }
      }

      if (!anyFetched) {
        if (lastErrCode.includes('permission-denied')) {
          notify('OTP পড়ার অনুমতি পাওয়া যায়নি (permission-denied)। পেজ রিফ্রেশ করে আবার চেষ্টা করুন।', 'error');
        } else if (lastErrCode.includes('resource-exhausted')) {
          notify('ফায়ারবেস দৈনিক কোটা শেষ হয়ে গেছে (resource-exhausted)।', 'error');
        } else if (lastErrCode.includes('unavailable')) {
          notify('ইন্টারনেট সংযোগ বিচ্ছিন্ন রয়েছে (unavailable)। সংযোগ চালু করে আবার চেষ্টা করুন।', 'error');
        } else {
          notify(`OTP যাচাই করা যায়নি (${lastErrCode || 'network'})। আবার চেষ্টা করুন।`, 'error');
        }
        return;
      }

      if (!matched) {
        notify('OTP মেলেনি! কাস্টমারের কাছে থাকা ৪ সংখ্যার সঠিক OTP আবার যাচাই করুন।', 'error');
        return;
      }
    }

    const nowMs = Date.now();
    try {
      const batch = writeBatch(db);
      const localPatches = new Map<string, Partial<Order>>();

      if (nextStatus === 'Delivered' && user) {
        for (const ord of targets) {
          const nextPaymentStatus = ord.paymentMethod === 'cod' ? 'collected' : ord.paymentStatus;
          const nextShopPaymentStatus = ord.shopPaymentStatus || (ord.subtotal > 0 ? 'due' : 'paid');
          batch.update(doc(db, 'orders', ord.orderId), {
            status: 'Delivered',
            paymentStatus: nextPaymentStatus,
            shopPaymentStatus: nextShopPaymentStatus,
            deliveredAtMs: nowMs,
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'riderDeliveryHistory', ord.orderId), {
            orderId: ord.orderId,
            riderId: user.uid,
            shopName: (ord.shopName || 'Shop').slice(0, 120),
            locationLabel: (ord.locationLabel || ord.locationId || '').slice(0, 200),
            itemCount: Math.max(1, ord.items.length),
            totalWeightKg: Math.max(0, Number(ord.totalWeightKg) || 0),
            finalAmount: Math.max(0, Number(ord.finalAmount) || 0),
            deliveredAt: serverTimestamp(),
            deliveredAtMs: nowMs,
          });
          localPatches.set(ord.orderId, {
            status: 'Delivered',
            paymentStatus: nextPaymentStatus,
            shopPaymentStatus: nextShopPaymentStatus,
            deliveredAtMs: nowMs,
          });
        }
        await batch.commit();
        for (const [oid, patch] of localPatches.entries()) {
          patchOrderLocally(oid, patch);
          delete otpCacheRef.current[oid];
        }
        setOtpInputs((p) => {
          const copy = { ...p };
          delete copy[group.key];
          return copy;
        });
        const prevDelivered = myOrders.filter((o) => o.status === 'Delivered').length;
        await updateDoc(doc(db, 'publicRiders', user.uid), {
          phone: (rider?.phone || '').slice(0, 30),
          vehicleType: rider?.vehicleType || 'motorbike',
          completedDeliveries: Math.max(
            prevDelivered + targets.length,
            (rider?.completedDeliveries || 0) + targets.length
          ),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
        notify(
          lang === 'bn'
            ? `সব ${targets.length}টি দোকানের একত্রিত অর্ডার ডেলিভারি সম্পন্ন হয়েছে!`
            : `All ${targets.length} shop orders marked delivered!`,
          'success'
        );
      } else if (nextStatus === 'Picked Up') {
        for (const ord of targets) {
          const nextShopPaymentStatus = ord.shopPaymentStatus || 'due';
          const pickedUpAtMs = ord.pickedUpAtMs || nowMs;
          batch.update(doc(db, 'orders', ord.orderId), {
            status: 'Picked Up',
            shopPaymentStatus: nextShopPaymentStatus,
            pickedUpAtMs,
            updatedAt: serverTimestamp(),
          });
          localPatches.set(ord.orderId, {
            status: 'Picked Up',
            shopPaymentStatus: nextShopPaymentStatus,
            pickedUpAtMs,
          });
        }
        await batch.commit();
        for (const [oid, patch] of localPatches.entries()) {
          patchOrderLocally(oid, patch);
        }
        notify(
          lang === 'bn'
            ? `সব ${targets.length}টি দোকানের পণ্য পিকআপ সম্পন্ন! স্ট্যাটাস "দোকানের ডিউ" হয়েছে।`
            : `Picked up all ${targets.length} shops together.`,
          'success'
        );
      } else {
        for (const ord of targets) {
          batch.update(doc(db, 'orders', ord.orderId), {
            status: 'On The Way',
            updatedAt: serverTimestamp(),
          });
          localPatches.set(ord.orderId, { status: 'On The Way' });
        }
        await batch.commit();
        for (const [oid, patch] of localPatches.entries()) {
          patchOrderLocally(oid, patch);
        }
        notify(
          lang === 'bn'
            ? `সব ${targets.length}টি দোকানের ডেলিভারি শুরু হয়েছে!`
            : `Delivery started for all ${targets.length} shops.`,
          'success'
        );
      }
    } catch (err) {
      console.error('Advance group status error:', err);
      notify(
        err instanceof Error
          ? err.message
          : lang === 'bn'
            ? 'একত্রিত অর্ডারের স্ট্যাটাস আপডেট করা যায়নি।'
            : 'Unable to update combined order status.',
        'error'
      );
    }
  };

  const handleConfirmShopPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleOrder) return;
    if (
      !['Delivered', 'Returned'].includes(settleOrder.status) ||
      (settleOrder.paymentMethod === 'cod' && settleOrder.paymentStatus !== 'collected')
    ) {
      notify(
        'কাস্টমারের পণ্য ডেলিভারি ও টাকা গ্রহণ সম্পন্ন হওয়ার পর দোকানদারকে টাকা পরিশোধ করা যাবে।',
        'error'
      );
      return;
    }
    setSettleBusy(true);
    try {
      const paidAmount = Math.max(0, Number(settleOrder.subtotal) || 0);
      const shopPaidNote = settleNote.trim().slice(0, 240);
      const shopPaidAtMs = Date.now();
      await updateDoc(doc(db, 'orders', settleOrder.orderId), {
        shopPaymentStatus: 'paid',
        shopPaymentMethod: settleMethod,
        shopPaidAmount: paidAmount,
        shopPaidNote,
        shopPaidAtMs,
        updatedAt: serverTimestamp(),
      });
      patchOrderLocally(settleOrder.orderId, {
        shopPaymentStatus: 'paid',
        shopPaymentMethod: settleMethod,
        shopPaidAmount: paidAmount,
        shopPaidNote,
        shopPaidAtMs,
      });
      notify(
        `দোকানের ডিউ পেইড হিসেবে আপডেট হয়েছে (${formatShopPaymentMethod(settleMethod, true)} · ${formatBDT(paidAmount)})।`,
        'success'
      );
      setSettleOrder(null);
      setSettleNote('');
    } catch (err) {
      console.error('Shop settlement error:', err);
      notify(err instanceof Error ? err.message : 'দোকানের পেমেন্ট আপডেট করা যায়নি।', 'error');
    } finally {
      setSettleBusy(false);
    }
  };

  const openDoorstepReturn = (order: Order) => {
    const initial: Record<string, number> = {};
    order.items.forEach((it) => {
      const prevRet = (order.returnedItems || []).find((r) => r.productId === it.productId);
      initial[it.productId] = prevRet ? prevRet.returnedQty : 0;
    });
    setReturnQtyMap(initial);
    setReturnReasonType('পণ্য পছন্দ হয়নি');
    setReturnCustomNote('');
    setDoorstepReturnOrder(order);
  };

  const handleSubmitDoorstepReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!doorstepReturnOrder) return;
    const ord = doorstepReturnOrder;
    const originalSubtotal =
      ord.originalSubtotal !== undefined
        ? Number(ord.originalSubtotal)
        : ord.items.reduce((sum, it) => sum + getItemLineTotal(it), 0);

    const returnedList: ReturnedOrderItemSummary[] = [];
    let returnedSubtotal = 0;
    let totalOrderedUnits = 0;
    let totalReturnedUnits = 0;

    ord.items.forEach((it) => {
      const orderedQty = Math.max(1, Number(it.quantity) || 1);
      totalOrderedUnits += orderedQty;
      const retQty = Math.max(0, Math.min(orderedQty, Number(returnQtyMap[it.productId]) || 0));
      totalReturnedUnits += retQty;
      if (retQty > 0) {
        const lineTotal = getItemLineTotal(it);
        const unitEffective = Math.round((lineTotal / orderedQty) * 100) / 100;
        const retAmount =
          retQty === orderedQty ? lineTotal : Math.round(unitEffective * retQty * 100) / 100;
        returnedSubtotal += retAmount;
        returnedList.push({
          productId: it.productId,
          name: it.name,
          nameBn: it.nameBn,
          returnedQty: retQty,
          orderedQty,
          unit: it.unit,
          unitPrice: unitEffective,
          returnedAmount: retAmount,
        });
      }
    });

    if (returnedList.length === 0) {
      notify('কমপক্ষে একটি ফেরতযোগ্য পণ্য ও পরিমাণ নির্বাচন করুন।', 'error');
      return;
    }

    returnedSubtotal = Math.round(returnedSubtotal * 100) / 100;
    const isFullReturn = totalReturnedUnits >= totalOrderedUnits;
    const keptSubtotal = isFullReturn ? 0 : Math.max(0, Math.round((originalSubtotal - returnedSubtotal) * 100) / 100);
    const nextFinalAmount = isFullReturn
      ? Math.max(0, Number(ord.deliveryCharge) || 0)
      : Math.max(
          Number(ord.deliveryCharge) || 0,
          Math.round((keptSubtotal + (Number(ord.deliveryCharge) || 0) + (Number(ord.platformFee) || 0) + (Number(ord.statutoryTax) || 0)) * 100) / 100
        );
    const reasonText = [returnReasonType, returnCustomNote.trim()].filter(Boolean).join(' — ').slice(0, 300);

    setReturnBusy(true);
    try {
      const retPayload: Partial<Order> = {
        status: isFullReturn ? 'Returned' : 'On The Way',
        ...(isFullReturn ? { paymentStatus: 'collected', shopPaymentStatus: 'paid', deliveredAtMs: Date.now() } : {}),
        originalSubtotal,
        subtotal: keptSubtotal,
        finalAmount: nextFinalAmount,
        returnType: isFullReturn ? 'full' : 'partial',
        returnedItems: returnedList,
        returnedSubtotal,
        returnReason: reasonText,
        deliveryChargeOnlyReturn: true,
        returnHandoverStatus: 'pending',
      };
      await updateDoc(doc(db, 'orders', ord.orderId), {
        ...retPayload,
        updatedAt: serverTimestamp(),
      });
      patchOrderLocally(ord.orderId, retPayload);
      notify(
        isFullReturn
          ? `সব পণ্য ফেরত সম্পন্ন! শুধু ডেলিভারি চার্জ ${formatBDT(nextFinalAmount)} আদায়যোগ্য এবং মেমো আপডেট হয়েছে।`
          : `আংশিক ফেরত সংরক্ষিত হয়েছে! এখন কাস্টমারের ৪ সংখ্যার OTP দিয়ে ডেলিভারি সম্পন্ন করুন।`,
        'success'
      );
      setDoorstepReturnOrder(null);
    } catch (err) {
      console.error('Doorstep return error:', err);
      notify(err instanceof Error ? err.message : 'ফেরত তথ্য সংরক্ষণ করা যায়নি।', 'error');
    } finally {
      setReturnBusy(false);
    }
  };

  const handleConfirmReturnHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!handoverOrder) return;
    setHandoverBusy(true);
    try {
      const returnHandoverNote = handoverNote.trim().slice(0, 240);
      const returnHandoverAtMs = Date.now();
      await updateDoc(doc(db, 'orders', handoverOrder.orderId), {
        returnHandoverStatus: 'handed_over',
        returnHandoverNote,
        returnHandoverAtMs,
        updatedAt: serverTimestamp(),
      });
      patchOrderLocally(handoverOrder.orderId, {
        returnHandoverStatus: 'handed_over',
        returnHandoverNote,
        returnHandoverAtMs,
      });
      notify(
        `ফেরত পণ্য "${handoverOrder.shopName}" দোকানদারকে বুঝিয়ে দেওয়া সম্পন্ন হয়েছে।`,
        'success'
      );
      setHandoverOrder(null);
      setHandoverNote('');
    } catch (err) {
      console.error('Return handover error:', err);
      notify(err instanceof Error ? err.message : 'ফেরত বুঝিয়ে দেওয়ার স্ট্যাটাস আপডেট করা যায়নি।', 'error');
    } finally {
      setHandoverBusy(false);
    }
  };

  const handleConfirmShopClosed = async () => {
    if (!user || !shopClosedOrder) return;
    const order = shopClosedOrder;
    const extraNote = shopClosedNote.trim();
    const cancelReason = (
      `দোকান বন্ধ: "${order.shopName}" দোকানটি বর্তমানে বন্ধ থাকায় অর্ডারটি বাতিল করা হয়েছে। অনুগ্রহ করে অন্য দোকান থেকে অর্ডার করুন।` +
      (extraNote ? ` (${extraNote})` : '')
    ).slice(0, 260);
    const nId = `NTF-${Date.now()}-CLOSED`;
    const notifTitle = `দোকান বন্ধ: অর্ডার বাতিল (${order.shopName})`.slice(0, 140);
    const notifBody = (
      `দুঃখিত, "${order.shopName}" দোকানটি বর্তমানে বন্ধ থাকায় আপনার অর্ডার (${order.orderId}) বাতিল করা হয়েছে। অনুগ্রহ করে অন্য কোনো দোকান থেকে অর্ডার করুন।` +
      (extraNote ? ` নোট: ${extraNote}` : '')
    ).slice(0, 380);

    setShopClosedBusy(true);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'orders', order.orderId), {
        status: 'Cancelled',
        cancelReason,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'notifications', nId), {
        notificationId: nId,
        recipientId: order.customerId,
        title: notifTitle,
        body: notifBody,
        type: 'order_update',
        orderId: order.orderId,
        isRead: false,
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      patchOrderLocally(order.orderId, {
        status: 'Cancelled',
        cancelReason,
      });
      setShopClosedOrder(null);
      setShopClosedNote('');
      notify(
        lang === 'bn'
          ? 'অর্ডার বাতিল করা হয়েছে এবং ক্রেতাকে দোকান বন্ধের নোটিফিকেশন পাঠানো হয়েছে।'
          : 'Order cancelled and customer notified that the shop is closed.',
        'success'
      );
    } catch (err) {
      console.error('Shop closed cancellation error:', err);
      notify(
        err instanceof Error
          ? err.message
          : lang === 'bn'
            ? 'অর্ডার বাতিল করা যায়নি। আবার চেষ্টা করুন।'
            : 'Could not cancel order. Please try again.',
        'error'
      );
      void riderAuth;
    } finally {
      setShopClosedBusy(false);
    }
  };

  const resolveLocName = (locId: string) => {
    const node = locations.find((l) => l.locationId === locId);
    if (!node) return locId;
    return lang === 'bn' ? node.nameBn || node.name : node.name;
  };

  if (!authReady) {
    return (
      <div className="max-w-lg mx-auto px-4 py-20 text-center text-sm text-slate-500">
        Loading delivery account...
      </div>
    );
  }

  if (!user || !profile || profile.role !== 'rider') {
    return (
      <EmailPasswordSignInCard
        title="Delivery Portal"
        subtitle="Sign in or create a dedicated rider account with Email & Password to apply for delivery access in your Admin-assigned locations."
        icon={<Bike className="w-5 h-5 text-emerald-700" />}
        allowRegistration
        intendedRole="rider"
        emailPlaceholder="rider@example.com"
      />
    );
  }

  if (!rider && riderLoadedUid !== user.uid) {
    return (
      <div className="max-w-lg mx-auto px-4 py-20 text-center space-y-3">
        {riderSyncError ? (
          <>
            <p className="text-sm text-red-700 font-medium">
              {lang === 'bn'
                ? 'রাইডার প্রোফাইল লোড করা যায়নি। অনুগ্রহ করে ইন্টারনেট সংযোগ চেক করুন।'
                : 'Could not load your rider profile. Please check your connection.'}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-700 text-white hover:bg-emerald-800 cursor-pointer"
            >
              {lang === 'bn' ? 'আবার চেষ্টা করুন' : 'Retry'}
            </button>
          </>
        ) : (
          <>
            <div className="w-6 h-6 mx-auto border-2 border-red-600 border-t-transparent rounded-full animate-spin" />
            <p className="text-sm text-slate-500">
              {lang === 'bn' ? 'ডেলিভারি ড্যাশবোর্ড লোড হচ্ছে...' : 'Loading delivery dashboard...'}
            </p>
          </>
        )}
      </div>
    );
  }

  if (!rider) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-10">
        <h1 className="font-display text-2xl font-bold text-slate-900 mb-2">Delivery rider application</h1>
        <p className="text-sm text-slate-600 mb-6">
          Select your preferred active location below. Final location assignments are controlled by the Super Admin.
        </p>
        <form onSubmit={handleRegister} className="border border-slate-200 rounded-xl p-6 space-y-4 bg-white">
          <SearchableLocationSelect
            lang={lang}
            locations={locations}
            value={locSel}
            onChange={setLocSel}
            activeOnly
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <input required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Full name" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            <input required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Mobile (+880 17XX...)" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            <select value={vehicleType} onChange={(e) => setVehicleType(e.target.value as VehicleType)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
              <option value="motorbike">Motorbike</option>
              <option value="bicycle">Bicycle</option>
              <option value="ebike">E-Bike</option>
              <option value="van">Mini Van</option>
            </select>
            <input required value={emergencyContact} onChange={(e) => setEmergencyContact(e.target.value)} placeholder="Emergency contact name & phone" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            <input required value={nidLastFour} onChange={(e) => setNidLastFour(e.target.value)} placeholder="NID reference (last 4 digits)" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          </div>
          <input required value={presentAddress} onChange={(e) => setPresentAddress(e.target.value)} placeholder="Present address" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          <button
            type="submit"
            disabled={!locSel.neighborhoodId}
            className="px-6 py-2.5 bg-emerald-700 text-white text-sm font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
          >
            Submit Rider Application
          </button>
        </form>
      </div>
    );
  }

  const subElapsedMin = feeSettlement.isOngoingSub && feeSettlement.pendingSub
    ? Math.max(0, Math.floor((nowTickMs - (Number(feeSettlement.pendingSub.submittedAtMs) || nowTickMs)) / 60_000))
    : 0;
  const subOverdue = feeSettlement.isOngoingSub && subElapsedMin >= 30;
  const riderWhatsAppHref = (() => {
    if (!whatsappHref || !rider) return '';
    const sub = feeSettlement.pendingSub;
    const msg = sub && sub.status === 'ongoing'
      ? `আসসালামু আলাইকুম, আমি রাইডার ${rider.fullName}। আমি ${sub.deliveries}টি ডেলিভারির প্ল্যাটফর্ম ফি ${formatBDT(sub.platformFee)} (${FEE_METHOD_LABELS[sub.method]?.bn || sub.method}) সাবমিট করেছি। ${subElapsedMin} মিনিট পার হয়েছে, অনুগ্রহ করে রিভিউ করে এপ্রুভ করুন।`
      : `আসসালামু আলাইকুম, আমি রাইডার ${rider.fullName}। পেমেন্ট/ডেলিভারি বিষয়ে সহায়তা প্রয়োজন।`;
    return buildWhatsAppWithMessage(whatsappHref, msg);
  })();

  const periodTabs: Array<{ id: IncomePeriod; label: string }> = [
    { id: 'daily', label: lang === 'bn' ? 'দৈনিক' : 'Daily' },
    { id: 'weekly', label: lang === 'bn' ? 'সাপ্তাহিক' : 'Weekly' },
    { id: 'monthly', label: lang === 'bn' ? 'মাসিক' : 'Monthly' },
    { id: 'yearly', label: lang === 'bn' ? 'বার্ষিক' : 'Yearly' },
    { id: 'all', label: lang === 'bn' ? 'সব' : 'All' },
  ];

  const calcDeliveriesCount = feeSettlement.pendingDeliveredCount;
  const calcSlice = feeSettlement.pendingDeliveredOrders;
  const calcFeeToSend = calcSlice.reduce((s, o) => s + feeSettlement.getOrderPlatformFee(o), 0);
  const calcIncomeToUnlock = calcSlice.reduce((s, o) => s + feeSettlement.getOrderRiderIncome(o), 0);

  const dashActiveCount = myOrders.filter((o) =>
    ['Accepted', 'Shopping / Preparing', 'Picked Up', 'On The Way'].includes(o.status)
  ).length;
  const dashCancelledCount = myOrders.filter((o) => o.status === 'Cancelled').length;

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {rider.approvalStatus !== 'approved' && (
        <div className="border border-amber-200 bg-amber-50 rounded-xl p-4 text-sm text-amber-900 flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 shrink-0" />
          {lang === 'bn'
            ? 'অ্যাডমিনের অনুমোদনের অপেক্ষায় আছেন। অনুমোদন হলেই অর্ডার রিকোয়েস্ট দেখা যাবে।'
            : 'Awaiting Super Admin approval and location authorization before order requests appear.'}
        </div>
      )}

      {/* RIDER DASHBOARD (DEFAULT LANDING VIEW) */}
      {riderTab === 'dashboard' && (
        <section className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-bold text-slate-900 flex items-center gap-2">
                <LayoutDashboard className="w-5 h-5 text-red-700" />
                {lang === 'bn' ? 'ড্যাশবোর্ড হিসাব-নিকাশ' : 'Dashboard Summary'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {lang === 'bn'
                  ? 'দিন, সপ্তাহ, মাস বা বছর অনুযায়ী ইনকাম, পেন্ডিং ও পেইড হিসাব দেখুন।'
                  : 'Filtered income, pending, paid, and delivery counts.'}
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start overflow-x-auto max-w-full">
              {periodTabs.map((pt) => (
                <button
                  key={pt.id}
                  type="button"
                  onClick={() => setIncomePeriod(pt.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    incomePeriod === pt.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {pt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="border border-emerald-200 bg-emerald-50/40 rounded-xl p-4">
              <p className="text-xs text-emerald-900 font-medium">
                {lang === 'bn' ? 'মোট ডেলিভারি ইনকাম (৳১৮/অর্ডার + বোনাস)' : 'Delivered Income (৳18+ / order)'}
              </p>
              <p className="text-2xl font-bold font-mono text-emerald-800 tabular-nums mt-1">
                {formatBDT(filteredDelivered.totalIncome)}
              </p>
              <p className="text-[11px] text-emerald-700 mt-1 tabular-nums">
                {lang === 'bn'
                  ? `${filteredDelivered.count}টি ডেলিভারি · ফি ${formatBDT(filteredDelivered.totalFee)}`
                  : `${filteredDelivered.count} delivered · fee ${formatBDT(filteredDelivered.totalFee)}`}
              </p>
            </div>
            <div className="border border-amber-200 bg-amber-50/40 rounded-xl p-4">
              <p className="text-xs text-amber-900 font-medium">
                {feeSettlement.isOngoingSub
                  ? lang === 'bn' ? 'অনগোয়িং / পেন্ডিং ইনকাম' : 'Ongoing / Pending Income'
                  : lang === 'bn' ? 'পেন্ডিং ইনকাম (৳১৮/অর্ডার + বোনাস)' : 'Pending Income'}
              </p>
              <p className="text-2xl font-bold font-mono text-amber-700 tabular-nums mt-1">
                {formatBDT(feeSettlement.pendingDeliveredEarnings)}
              </p>
              <p className="text-[11px] text-amber-800 mt-1 tabular-nums">
                {lang === 'bn'
                  ? `${feeSettlement.pendingDeliveredCount}টি অর্ডার · ফি ${formatBDT(feeSettlement.pendingPlatformFee)}`
                  : `${feeSettlement.pendingDeliveredCount} orders · fee ${formatBDT(feeSettlement.pendingPlatformFee)}`}
              </p>
              {feeSettlement.awaitingShopDueCount > 0 && (
                <p className="text-[10px] text-slate-600 mt-0.5 tabular-nums">
                  {lang === 'bn'
                    ? `ডিউ পরিশোধ বাকি: ${feeSettlement.awaitingShopDueCount}টি (${formatBDT(feeSettlement.awaitingShopDueEarnings)})`
                    : `Awaiting shop due: ${feeSettlement.awaitingShopDueCount} (${formatBDT(feeSettlement.awaitingShopDueEarnings)})`}
                </p>
              )}
            </div>
            <div className="border border-slate-200 bg-white rounded-xl p-4">
              <p className="text-xs text-slate-500">
                {lang === 'bn' ? 'অনুমোদিত ইনকাম (পেইড)' : 'Approved Income (Paid)'}
              </p>
              <p className="text-2xl font-bold font-mono text-slate-900 tabular-nums mt-1">
                {formatBDT(filteredApprovals.totalIncome)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                {lang === 'bn'
                  ? `${filteredApprovals.totalDeliveries}টি পেইড · সর্বমোট ${formatBDT(feeSettlement.paidEarnings)}`
                  : `${filteredApprovals.totalDeliveries} paid · total ${formatBDT(feeSettlement.paidEarnings)}`}
              </p>
            </div>
            <div className="border border-slate-200 bg-white rounded-xl p-4">
              <p className="text-xs text-slate-500">
                {lang === 'bn' ? 'মোট ডেলিভারি সংখ্যা' : 'Total Deliveries'}
              </p>
              <p className="text-2xl font-bold font-mono text-slate-900 tabular-nums mt-1">
                {feeSettlement.completedCount}
              </p>
              <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                {lang === 'bn'
                  ? `চলমান: ${dashActiveCount} · বাতিল: ${dashCancelledCount}`
                  : `Active: ${dashActiveCount} · Cancelled: ${dashCancelledCount}`}
              </p>
            </div>
          </div>

          {(feeSettlement.isOngoingSub || feeSettlement.pendingDeliveredCount > 0) && (
            <button
              type="button"
              onClick={() => setRiderTab('earnings')}
              className={`w-full text-left flex flex-wrap items-center justify-between gap-2 px-4 py-3.5 rounded-xl border transition-colors cursor-pointer ${
                feeSettlement.isOngoingSub
                  ? subOverdue
                    ? 'border-amber-300 bg-amber-50 text-amber-950'
                    : 'border-sky-200 bg-sky-50 text-sky-950'
                  : 'border-emerald-200 bg-emerald-50/60 text-emerald-950 hover:bg-emerald-50'
              }`}
            >
              <span className="text-xs sm:text-sm font-medium flex items-center gap-2">
                <Wallet className="w-4 h-4 shrink-0" />
                {feeSettlement.isOngoingSub
                  ? lang === 'bn'
                    ? `উইথড্র রিকুয়েস্ট অনগোয়িং · ${subElapsedMin} মিনিট হয়েছে${subOverdue ? ' — WhatsApp করুন' : ''}`
                    : `Withdraw request ongoing · ${subElapsedMin} min elapsed`
                  : lang === 'bn'
                    ? `পেন্ডিং ডেলিভারি: ${feeSettlement.pendingDeliveredCount}টি · প্ল্যাটফর্ম ফি ${formatBDT(feeSettlement.pendingPlatformFee)} দিয়ে উইথড্র রিকুয়েস্ট পাঠান`
                    : `${feeSettlement.pendingDeliveredCount} pending deliveries — submit withdraw request`}
              </span>
              <span className="text-xs font-semibold underline shrink-0">
                {lang === 'bn' ? 'উইথড্র রিকুয়েস্ট →' : 'Withdraw Request →'}
              </span>
            </button>
          )}

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                {lang === 'bn'
                  ? 'সাম্প্রতিক অনুমোদিত ইনকাম (পেইড)'
                  : 'Recent Approved Income (Paid)'}
              </h3>
              <button
                type="button"
                onClick={() => setRiderTab('earnings')}
                className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
              >
                {lang === 'bn' ? 'সব দেখুন →' : 'View all →'}
              </button>
            </div>
            {filteredApprovals.rows.length === 0 ? (
              <div className="border border-slate-200 rounded-xl p-6 text-center text-xs text-slate-500 bg-white">
                {lang === 'bn'
                  ? 'নির্বাচিত সময়ে কোনো অনুমোদিত ইনকাম রেকর্ড নেই।'
                  : 'No approved income records for this period.'}
              </div>
            ) : (
              <div className="border border-slate-200 rounded-xl bg-white divide-y divide-slate-200">
                {filteredApprovals.rows.slice(0, 5).map((ap) => {
                  const inc =
                    Number(ap.riderIncome) > 0
                      ? Number(ap.riderIncome)
                      : Math.max(0, Number(ap.deliveries) || 0) * 18;
                  return (
                    <div key={ap.approvalId} className="px-4 py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-semibold text-slate-900 tabular-nums">
                          {ap.deliveries} {lang === 'bn' ? 'ডেলিভারি' : 'deliveries'} ·{' '}
                          <span className="text-emerald-700">{lang === 'bn' ? 'পেইড' : 'Paid'}</span>
                        </p>
                        <p className="text-[11px] text-slate-500 tabular-nums">
                          {formatDateTime(ap.approvedAtMs, lang)}
                        </p>
                      </div>
                      <p className="font-mono font-bold text-sm text-emerald-700 tabular-nums shrink-0">
                        +{formatBDT(inc)}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* RIDER ACCOUNT VIEW */}
      {riderTab === 'account' && (
        <section className="space-y-5">
          <div>
            <h2 className="font-display text-xl font-bold text-slate-900 flex items-center gap-2">
              <User className="w-5 h-5 text-red-700" />
              {lang === 'bn' ? 'রাইডার অ্যাকাউন্ট' : 'Rider Account'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {lang === 'bn'
                ? 'আপনার ব্যক্তিগত তথ্য, অনুমোদিত এলাকা এবং রেটিং সারসংক্ষেপ।'
                : 'Your profile details, assigned area, and rating summary.'}
            </p>
          </div>

          <div className="border border-slate-200 rounded-xl bg-white p-5 sm:p-6 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-xs text-slate-500">{lang === 'bn' ? 'পুরো নাম' : 'Full Name'}</p>
                <p className="font-semibold text-slate-900 mt-0.5">{rider.fullName}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">{lang === 'bn' ? 'মোবাইল নম্বর' : 'Phone'}</p>
                <p className="font-mono font-semibold text-slate-900 mt-0.5">{rider.phone}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">{lang === 'bn' ? 'ইমেইল' : 'Email'}</p>
                <p className="font-medium text-slate-900 mt-0.5 break-all">{rider.email}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">{lang === 'bn' ? 'যানবাহন' : 'Vehicle'}</p>
                <p className="font-semibold text-slate-900 mt-0.5 capitalize">{rider.vehicleType}</p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-xs text-slate-500">{lang === 'bn' ? 'নির্ধারিত এলাকা' : 'Assigned Location(s)'}</p>
                <p className="font-medium text-slate-900 mt-0.5">
                  {authorizedLocationIds.map(resolveLocName).join(', ') || '—'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">{lang === 'bn' ? 'অ্যাকাউন্ট স্ট্যাটাস' : 'Status'}</p>
                <p className="font-semibold text-emerald-700 mt-0.5">
                  {rider.approvalStatus === 'approved'
                    ? lang === 'bn' ? 'অনুমোদিত (Active)' : 'Approved (Active)'
                    : rider.approvalStatus}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">{lang === 'bn' ? 'কাস্টমার রেটিং' : 'Customer Rating'}</p>
                <p className="font-mono font-bold text-amber-600 mt-0.5 flex items-center gap-1">
                  <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
                  {ratingStats.count > 0 ? ratingStats.avg.toFixed(1) : '0.0'} / 5 ({ratingStats.count})
                </p>
              </div>
              {rider.emergencyContact && (
                <div>
                  <p className="text-xs text-slate-500">{lang === 'bn' ? 'জরুরি যোগাযোগ' : 'Emergency Contact'}</p>
                  <p className="font-medium text-slate-900 mt-0.5">{rider.emergencyContact}</p>
                </div>
              )}
              {rider.nidLastFour && (
                <div>
                  <p className="text-xs text-slate-500">{lang === 'bn' ? 'NID (শেষ ৪ সংখ্যা)' : 'NID (Last 4 digits)'}</p>
                  <p className="font-mono font-semibold text-slate-900 mt-0.5">****{rider.nidLastFour}</p>
                </div>
              )}
              {rider.presentAddress && (
                <div className="sm:col-span-2">
                  <p className="text-xs text-slate-500">{lang === 'bn' ? 'বর্তমান ঠিকানা' : 'Present Address'}</p>
                  <p className="font-medium text-slate-900 mt-0.5">{rider.presentAddress}</p>
                </div>
              )}
            </div>

            <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center gap-3">
              {rider.approvalStatus === 'approved' && (
                <button
                  type="button"
                  onClick={() => void toggleOnline()}
                  className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                    rider.isOnline
                      ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                      : 'bg-slate-200 text-slate-800 hover:bg-slate-300'
                  }`}
                >
                  {rider.isOnline ? t.online : t.offline}
                </button>
              )}
              <button
                type="button"
                onClick={() => setRiderTab('reviews')}
                className="px-4 py-2 text-xs font-semibold border border-slate-300 bg-white text-slate-800 rounded-lg hover:bg-slate-50 cursor-pointer inline-flex items-center gap-1.5"
              >
                <Star className="w-3.5 h-3.5 text-amber-500" />
                {lang === 'bn' ? 'রেটিং ও রিভিউ দেখুন' : 'View Ratings & Reviews'}
              </button>
              {riderWhatsAppHref && (
                <a
                  href={riderWhatsAppHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 inline-flex items-center gap-1.5"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  {lang === 'bn' ? 'হেল্প অ্যান্ড সাপোর্ট (WhatsApp)' : 'Help & Support (WhatsApp)'}
                </a>
              )}
            </div>
          </div>
        </section>
      )}

      {/* DEDICATED INCOME & PAYMENT VIEW */}
      {riderTab === 'earnings' && (
        <section className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-bold text-slate-900">
                {lang === 'bn' ? 'উইথড্র রিকুয়েস্ট' : 'Withdraw Request'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {lang === 'bn'
                  ? 'সব পেন্ডিং অর্ডারের প্ল্যাটফর্ম ফি (৳৭/অর্ডার) অ্যাডমিনকে পাঠিয়ে প্রুফ সাবমিট করুন। অ্যাডমিন পুরোটাই এপ্রুভ করলে আপনার ইনকাম (৳১৮/অর্ডার + একাধিক দোকানের ৳৩ বোনাস) পেইড হবে।'
                  : 'Submit payment proof for all pending orders (৳7 platform fee/order). Once admin approves, your income becomes Paid.'}
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start overflow-x-auto max-w-full">
              {periodTabs.map((pt) => (
                <button
                  key={pt.id}
                  type="button"
                  onClick={() => setIncomePeriod(pt.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    incomePeriod === pt.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {pt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="border border-emerald-200 bg-emerald-50/40 rounded-xl p-4">
              <p className="text-xs text-emerald-900 font-medium">
                {lang === 'bn' ? 'অনুমোদিত ইনকাম (৳১৮+)' : 'Approved Income'}
              </p>
              <p className="text-2xl font-bold font-mono text-emerald-800 tabular-nums mt-1">
                {formatBDT(filteredApprovals.totalIncome)}
              </p>
              <p className="text-[11px] text-emerald-700 mt-1 tabular-nums">
                {lang === 'bn'
                  ? `${filteredApprovals.totalDeliveries}টি ডেলিভারি · পেইড`
                  : `${filteredApprovals.totalDeliveries} deliveries · Paid`}
              </p>
            </div>
            <div className="border border-slate-200 bg-white rounded-xl p-4">
              <p className="text-xs text-slate-500">
                {lang === 'bn' ? 'পেন্ডিং ইনকাম (৳১৮+)' : 'Pending Income'}
              </p>
              <p className="text-2xl font-bold font-mono text-amber-700 tabular-nums mt-1">
                {formatBDT(feeSettlement.pendingDeliveredEarnings)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                {lang === 'bn'
                  ? `${feeSettlement.pendingDeliveredCount}টি সম্পন্ন ডেলিভারি`
                  : `${feeSettlement.pendingDeliveredCount} completed`}
              </p>
            </div>
            <div className="border border-slate-200 bg-white rounded-xl p-4">
              <p className="text-xs text-slate-500">
                {lang === 'bn' ? 'পেন্ডিং প্ল্যাটফর্ম ফি (৳৭)' : 'Pending Platform Fee'}
              </p>
              <p className="text-2xl font-bold font-mono text-slate-900 tabular-nums mt-1">
                {formatBDT(feeSettlement.pendingPlatformFee)}
              </p>
              <p className="text-[11px] font-semibold mt-1 text-amber-700">
                {feeSettlement.isOngoingSub
                  ? lang === 'bn' ? 'স্ট্যাটাস: অনগোয়িং' : 'Status: Ongoing'
                  : feeSettlement.pendingPlatformFee > 0
                    ? lang === 'bn' ? 'স্ট্যাটাস: পেন্ডিং' : 'Status: Pending'
                    : lang === 'bn' ? 'স্ট্যাটাস: পেইড' : 'Status: Paid'}
              </p>
            </div>
            <div className="border border-slate-200 bg-white rounded-xl p-4">
              <p className="text-xs text-slate-500">
                {lang === 'bn' ? 'মোট পরিশোধিত ফি' : 'Total Paid Fee'}
              </p>
              <p className="text-2xl font-bold font-mono text-slate-900 tabular-nums mt-1">
                {formatBDT(filteredApprovals.totalFee)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                {lang === 'bn'
                  ? `সর্বমোট পেইড আয়: ${formatBDT(feeSettlement.paidEarnings)}`
                  : `Lifetime paid: ${formatBDT(feeSettlement.paidEarnings)}`}
              </p>
            </div>
          </div>

          {/* Active Ongoing Submission Status */}
          {feeSettlement.isOngoingSub && feeSettlement.pendingSub && (
            <div
              className={`border rounded-xl p-5 space-y-4 ${
                subOverdue
                  ? 'border-amber-300 bg-amber-50/70'
                  : 'border-sky-200 bg-sky-50/60'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Clock className="w-4 h-4 text-sky-700" />
                    {lang === 'bn'
                      ? 'আপনার পেমেন্ট সাবমিশন এখন অনগোয়িং অবস্থায় আছে'
                      : 'Your fee submission is Ongoing (under review)'}
                  </p>
                  <p className="text-xs text-slate-600 tabular-nums">
                    {FEE_METHOD_LABELS[feeSettlement.pendingSub.method]?.bn || feeSettlement.pendingSub.method} ·{' '}
                    {feeSettlement.pendingSub.deliveries} ডেলিভারি · প্ল্যাটফর্ম ফি{' '}
                    <strong className="font-mono text-slate-900">
                      {formatBDT(feeSettlement.pendingSub.platformFee)}
                    </strong>{' '}
                    · ইনকাম{' '}
                    <strong className="font-mono text-emerald-700">
                      {formatBDT(feeSettlement.pendingSub.riderIncome)}
                    </strong>
                  </p>
                  <p className="text-xs text-slate-500">
                    {lang === 'bn' ? 'সাবমিটের সময়:' : 'Submitted:'}{' '}
                    {formatDateTime(feeSettlement.pendingSub.submittedAtMs, lang)}
                  </p>
                  {feeSettlement.pendingSub.proofNote && (
                    <p className="text-xs text-slate-800 pt-1">
                      <strong>{lang === 'bn' ? 'প্রুফ / TrxID:' : 'Proof:'}</strong>{' '}
                      {feeSettlement.pendingSub.proofNote}
                    </p>
                  )}
                </div>
                {feeSettlement.pendingSub.proofImageDataUrl && (
                  <button
                    type="button"
                    onClick={() =>
                      setZoomedPhoto({
                        label: lang === 'bn' ? 'পেমেন্ট প্রুফ' : 'Payment Proof',
                        src: feeSettlement.pendingSub!.proofImageDataUrl!,
                      })
                    }
                    className="w-20 h-20 rounded-lg overflow-hidden border border-slate-300 bg-white shrink-0 cursor-pointer"
                  >
                    <img
                      src={feeSettlement.pendingSub.proofImageDataUrl}
                      alt="Payment proof"
                      className="w-full h-full object-cover"
                    />
                  </button>
                )}
              </div>

              <div className="pt-3 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs font-medium text-slate-800 tabular-nums">
                  {subOverdue
                    ? lang === 'bn'
                      ? `৩০ মিনিটের বেশি (${subElapsedMin} মিনিট) পার হয়েছে। অনুগ্রহ করে অ্যাডমিনকে WhatsApp করুন।`
                      : `${subElapsedMin} min elapsed (over 30 min SLA). Please contact admin on WhatsApp.`
                    : lang === 'bn'
                      ? `অ্যাডমিন ৩০ মিনিটের মধ্যে রিভিউ করবেন (বাকি আনুমানিক ${Math.max(1, 30 - subElapsedMin)} মিনিট)।`
                      : `Admin will review within 30 minutes (~${Math.max(1, 30 - subElapsedMin)} min remaining).`}
                </p>
                {riderWhatsAppHref ? (
                  <a
                    href={riderWhatsAppHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
                      subOverdue
                        ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                        : 'border border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-50'
                    }`}
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    {lang === 'bn' ? 'অ্যাডমিনকে WhatsApp করুন' : 'WhatsApp Admin'}
                    {supportWhatsApp ? ` (${supportWhatsApp})` : ''}
                  </a>
                ) : (
                  <span className="text-xs text-slate-500">
                    {lang === 'bn'
                      ? 'অ্যাডমিন WhatsApp নম্বর এখনো সেট করা হয়নি।'
                      : 'Admin WhatsApp not configured yet.'}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Rejected Submission Notice */}
          {feeSettlement.pendingSub?.status === 'rejected' && (
            <div className="border border-red-200 bg-red-50 rounded-xl p-4 text-sm text-red-900 space-y-1">
              <p className="font-bold">
                {lang === 'bn'
                  ? 'আপনার আগের পেমেন্ট সাবমিশনটি রিজেক্ট হয়েছে — অনুগ্রহ করে সঠিক তথ্য দিয়ে পুনরায় সাবমিট করুন।'
                  : 'Your previous payment submission was rejected — please resubmit with accurate proof.'}
              </p>
              {feeSettlement.pendingSub.adminNote && (
                <p className="text-xs">
                  <strong>{lang === 'bn' ? 'কারণ:' : 'Note:'}</strong> {feeSettlement.pendingSub.adminNote}
                </p>
              )}
            </div>
          )}

          {/* Platform Fee Proof Submission Form */}
          {!feeSettlement.isOngoingSub && feeSettlement.pendingDeliveredCount > 0 && (
            <form
              onSubmit={handleSubmitFeeProof}
              className="border border-slate-200 bg-white rounded-xl p-5 space-y-4"
            >
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {lang === 'bn'
                    ? 'অ্যাডমিনকে প্ল্যাটফর্ম ফি পাঠানোর প্রুফ সাবমিট করুন'
                    : 'Submit Platform Fee Payment Proof'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {lang === 'bn'
                    ? 'সাবমিট করলে স্ট্যাটাস অনগোয়িং হবে। ৩০ মিনিটের মধ্যে অ্যাডমিন রিভিউ করে পেইড করবেন।'
                    : 'Submitting marks your status Ongoing for admin review within 30 minutes.'}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-stretch">
                <div className="bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
                  <p className="text-[11px] text-slate-500">
                    {lang === 'bn' ? 'মোট পেন্ডিং অর্ডার (সবগুলো)' : 'All Pending Orders'}
                  </p>
                  <p className="text-base font-bold font-mono text-slate-900 tabular-nums mt-0.5">
                    {calcDeliveriesCount} {lang === 'bn' ? 'টি অর্ডার' : 'orders'}
                  </p>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
                  <p className="text-[11px] text-slate-500">
                    {lang === 'bn' ? 'প্ল্যাটফর্ম ফি (৳৭/অর্ডার)' : 'Platform fee to send'}
                  </p>
                  <p className="text-base font-bold font-mono text-slate-900 tabular-nums mt-0.5">
                    {formatBDT(calcFeeToSend)}
                  </p>
                </div>
                <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5">
                  <p className="text-[11px] text-emerald-800">
                    {lang === 'bn' ? 'এপ্রুভ হলে ইনকাম (৳১৮+ বোনাস)' : 'Income unlocked on approval'}
                  </p>
                  <p className="text-base font-bold font-mono text-emerald-800 tabular-nums mt-0.5">
                    {formatBDT(calcIncomeToUnlock)}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-slate-700">
                  {lang === 'bn' ? 'পেমেন্ট মেথড সিলেক্ট করুন' : 'Select payment method'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {(Object.keys(FEE_METHOD_LABELS) as RiderFeePaymentMethod[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setFeeMethod(m)}
                      className={`px-4 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        feeMethod === m
                          ? 'bg-red-700 text-white border-red-700'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {lang === 'bn' ? FEE_METHOD_LABELS[m].bn : FEE_METHOD_LABELS[m].en}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {feeMethod === 'cash'
                      ? lang === 'bn'
                        ? 'কাকে/কখন ক্যাশ দিয়েছেন (নোট)'
                        : 'Cash handover note'
                      : lang === 'bn'
                        ? 'TrxID / সেন্ডার নম্বর / প্রুফ নোট'
                        : 'TrxID / Sender number / Proof note'}
                  </label>
                  <textarea
                    rows={2}
                    maxLength={300}
                    value={feeProofNote}
                    onChange={(e) => setFeeProofNote(e.target.value)}
                    placeholder={
                      feeMethod === 'cash'
                        ? lang === 'bn'
                          ? 'যেমন: অফিসে হাতে নগদ দেওয়া হয়েছে'
                          : 'e.g., Handed cash at office'
                        : lang === 'bn'
                          ? 'যেমন: 017XXXXXXXX · TrxID: AB12CD34'
                          : 'e.g., 017XXXXXXXX · TrxID: AB12CD34'
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-slate-700">
                    {lang === 'bn' ? 'প্রুফ স্ক্রিনশট / রসিদ (ঐচ্ছিক)' : 'Proof screenshot (optional)'}
                  </label>
                  <div className="flex items-center gap-3">
                    <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white hover:bg-slate-50 cursor-pointer">
                      <ImagePlus className="w-4 h-4 text-slate-600" />
                      {feeUploadingProof
                        ? lang === 'bn' ? 'প্রসেস হচ্ছে...' : 'Processing...'
                        : lang === 'bn' ? 'ছবি যোগ করুন' : 'Attach image'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) => void handleUploadFeeProof(e)}
                      />
                    </label>
                    {feeProofImage && (
                      <div className="flex items-center gap-2">
                        <img
                          src={feeProofImage}
                          alt="Proof preview"
                          className="w-10 h-10 rounded-lg object-cover border border-slate-200"
                        />
                        <button
                          type="button"
                          onClick={() => setFeeProofImage('')}
                          className="text-xs text-red-600 hover:underline cursor-pointer"
                        >
                          {lang === 'bn' ? 'মুছুন' : 'Remove'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <button
                  type="submit"
                  disabled={feeSubmitting || feeUploadingProof}
                  className="px-6 py-2.5 bg-red-700 text-white text-sm font-semibold rounded-lg hover:bg-red-800 disabled:opacity-60 cursor-pointer"
                >
                  {feeSubmitting
                    ? lang === 'bn' ? 'সাবমিট হচ্ছে...' : 'Submitting...'
                    : lang === 'bn' ? 'সাবমিট করুন (অনগোয়িং)' : 'Submit Proof (Ongoing)'}
                </button>
                <button
                  type="button"
                  onClick={() => setRiderTab('payoutHistory')}
                  className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer inline-flex items-center gap-1"
                >
                  <History className="w-3.5 h-3.5" />
                  {lang === 'bn' ? 'অ্যাপ্রুভাল হিস্ট্রি দেখুন' : 'View approval history'}
                </button>
              </div>
            </form>
          )}

          {!feeSettlement.isOngoingSub && feeSettlement.pendingDeliveredCount === 0 && (
            <div className="border border-emerald-200 bg-emerald-50/40 rounded-xl p-6 text-center space-y-1">
              <p className="text-sm font-semibold text-emerald-900">
                {lang === 'bn'
                  ? 'কোনো পেন্ডিং প্ল্যাটফর্ম ফি নেই — সব ডেলিভারি পরিশোধিত!'
                  : 'No pending platform fees — all deliveries are settled.'}
              </p>
              <button
                type="button"
                onClick={() => setRiderTab('payoutHistory')}
                className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
              >
                {lang === 'bn' ? 'আগের অ্যাপ্রুভাল হিস্ট্রি দেখুন →' : 'View approval history →'}
              </button>
            </div>
          )}
        </section>
      )}

      {/* APPROVAL & INCOME HISTORY (VISIBLE ON BOTH WITHDRAW & PAYOUT HISTORY TABS) */}
      {(riderTab === 'payoutHistory' || riderTab === 'earnings') && (
        <section className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-bold text-slate-900">
                {lang === 'bn' ? 'ইনকাম ও অ্যাপ্রুভাল হিস্ট্রি' : 'Income & Approval History'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {lang === 'bn'
                  ? `মোট অনুমোদিত ডেলিভারি: ${filteredApprovals.totalDeliveries}টি · মোট ইনকাম: ${formatBDT(filteredApprovals.totalIncome)} · ফি: ${formatBDT(filteredApprovals.totalFee)}`
                  : `${filteredApprovals.totalDeliveries} deliveries · Income: ${formatBDT(filteredApprovals.totalIncome)} · Fee: ${formatBDT(filteredApprovals.totalFee)}`}
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start overflow-x-auto max-w-full">
              {periodTabs.map((pt) => (
                <button
                  key={pt.id}
                  type="button"
                  onClick={() => setIncomePeriod(pt.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    incomePeriod === pt.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {pt.label}
                </button>
              ))}
            </div>
          </div>

          {filteredApprovals.rows.length === 0 ? (
            <div className="border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
              {lang === 'bn'
                ? 'এই সময়ের মধ্যে কোনো অনুমোদিত পেমেন্ট রেকর্ড নেই।'
                : 'No approved payout records found for this period.'}
            </div>
          ) : (
            <div className="border border-slate-200 rounded-xl bg-white divide-y divide-slate-200">
              {filteredApprovals.rows.map((ap) => {
                const incomeAmt =
                  Number(ap.riderIncome) > 0
                    ? Number(ap.riderIncome)
                    : Math.max(0, Number(ap.deliveries) || 0) * 20;
                const methodLabel = ap.method
                  ? lang === 'bn'
                    ? FEE_METHOD_LABELS[ap.method]?.bn || ap.method
                    : FEE_METHOD_LABELS[ap.method]?.en || ap.method
                  : lang === 'bn'
                    ? 'অ্যাডমিন এপ্রুভড'
                    : 'Admin approved';
                return (
                  <div
                    key={ap.approvalId}
                    className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-sm font-semibold text-slate-900 tabular-nums">
                        {lang === 'bn'
                          ? `${ap.deliveries}টি ডেলিভারি · ${methodLabel}`
                          : `${ap.deliveries} deliveries · ${methodLabel}`}
                        <span className="mx-2 text-slate-300">·</span>
                        <span className="text-emerald-700 font-bold">
                          {lang === 'bn' ? 'পেইড' : 'Paid'}
                        </span>
                      </p>
                      <p className="text-xs text-slate-500 tabular-nums">
                        {lang === 'bn' ? 'অ্যাপ্রুভের সময়:' : 'Approved:'}{' '}
                        {formatDateTime(ap.approvedAtMs, lang)}
                        {ap.submittedAtMs
                          ? ` · ${lang === 'bn' ? 'সাবমিট:' : 'Submitted:'} ${formatDateTime(ap.submittedAtMs, lang)}`
                          : ''}
                      </p>
                      {ap.proofNote && (
                        <p className="text-xs text-slate-600 break-words">
                          {lang === 'bn' ? 'প্রুফ:' : 'Proof:'} {ap.proofNote}
                        </p>
                      )}
                    </div>
                    <div className="sm:text-right font-mono tabular-nums shrink-0">
                      <p className="text-lg font-bold text-emerald-700">
                        +{formatBDT(incomeAmt)}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {lang === 'bn'
                          ? `প্ল্যাটফর্ম ফি: ${formatBDT(ap.platformFee)}`
                          : `Platform fee: ${formatBDT(ap.platformFee)}`}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* DEDICATED RATINGS & REVIEWS VIEW */}
      {riderTab === 'reviews' && (
        <section className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-bold text-slate-900">
                {lang === 'bn' ? 'কাস্টমার রেটিং ও রিভিউ' : 'Customer Ratings & Reviews'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {lang === 'bn'
                  ? `গড় রেটিং: ${ratingStats.count > 0 ? ratingStats.avg.toFixed(1) : '0.0'} / 5 · মোট ${ratingStats.count}টি রিভিউ`
                  : `Average: ${ratingStats.count > 0 ? ratingStats.avg.toFixed(1) : '0.0'} / 5 · ${ratingStats.count} review(s)`}
              </p>
            </div>
            <div className="flex items-center gap-1.5 font-mono text-2xl font-bold text-amber-600">
              <Star className="w-6 h-6 fill-amber-400 text-amber-400" />
              {ratingStats.count > 0 ? ratingStats.avg.toFixed(1) : '0.0'}
            </div>
          </div>

          {riderReviews.length === 0 ? (
            <div className="border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
              {lang === 'bn' ? 'এখনো কোনো রেটিং পাওয়া যায়নি।' : 'No customer ratings yet.'}
            </div>
          ) : (
            <div className="border border-slate-200 rounded-xl bg-white divide-y divide-slate-200">
              {riderReviews.map((rev) => (
                <div key={rev.reviewId} className="p-4 sm:p-5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">{rev.customerName}</span>
                    <span className="inline-flex items-center gap-1 text-xs font-mono font-bold text-amber-600 shrink-0">
                      <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                      {rev.rating}.0
                    </span>
                  </div>
                  {rev.comment && <p className="text-sm text-slate-600">{rev.comment}</p>}
                  <p className="text-[11px] font-mono text-slate-400">{rev.orderId}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {(() => {
        const isOrderOpenForRider = (ord: Order) =>
          ['Accepted', 'Shopping / Preparing', 'Picked Up', 'On The Way'].includes(ord.status) ||
          ((ord.status === 'Delivered' || (ord.status === 'Returned' && ord.returnType !== 'full')) &&
            ord.shopPaymentStatus === 'due' &&
            ord.subtotal > 0) ||
          (ord.status !== 'Cancelled' &&
            (ord.returnType === 'partial' || ord.returnType === 'full') &&
            (ord.returnedItems?.length || 0) > 0 &&
            ord.returnHandoverStatus !== 'handed_over');
        const isOrderReturned = (ord: Order) =>
          ['Return Requested', 'Return Approved', 'Returned', 'Refund Processing', 'Refunded'].includes(ord.status) ||
          ord.returnType === 'partial' ||
          ord.returnType === 'full';
        const isOrderOngoing = (ord: Order) =>
          ['Accepted', 'Shopping / Preparing', 'Picked Up', 'On The Way'].includes(ord.status) ||
          (ord.status === 'Delivered' &&
            ord.returnType !== 'full' &&
            ord.shopPaymentStatus === 'due' &&
            ord.subtotal > 0);
        const isOrderCompleted = (ord: Order) =>
          ord.status === 'Delivered' && isOrderIncomeUnlocked(ord);
        const activeList = myOrders.filter(isOrderOpenForRider);
        const allMyGroups = groupOrdersByCheckout(myOrders);
        const historyCounts = {
          all: allMyGroups.length,
          ongoing: allMyGroups.filter((g) => g.orders.some(isOrderOngoing)).length,
          completed: allMyGroups.filter(
            (g) => !g.orders.some(isOrderOngoing) && g.orders.some(isOrderCompleted)
          ).length,
          cancelled: allMyGroups.filter((g) => g.orders.every((o) => o.status === 'Cancelled')).length,
          returned: allMyGroups.filter((g) => g.orders.some(isOrderReturned)).length,
        };
        const groupedDisplayedOrders =
          riderTab === 'history'
            ? allMyGroups.filter((g) => {
                if (historyFilter === 'ongoing') return g.orders.some(isOrderOngoing);
                if (historyFilter === 'completed') {
                  return !g.orders.some(isOrderOngoing) && g.orders.some(isOrderCompleted);
                }
                if (historyFilter === 'cancelled') {
                  return g.orders.every((o) => o.status === 'Cancelled');
                }
                if (historyFilter === 'returned') return g.orders.some(isOrderReturned);
                return true;
              })
            : groupOrdersByCheckout(activeList);
        const groupedAvailableOrders = groupOrdersByCheckout(availableOrders);
        return (
          <>

            {ordersSyncError && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" />
                  <span className="font-medium break-words">{ordersSyncError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleManualRefreshOrders()}
                  disabled={refreshingOrders}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-700 text-white text-xs font-semibold hover:bg-amber-800 disabled:opacity-60 cursor-pointer shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshingOrders ? 'animate-spin' : ''}`} />
                  {lang === 'bn' ? 'রিফ্রেশ' : 'Refresh'}
                </button>
              </div>
            )}

      {riderTab === 'requests' && (
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-slate-900">
            {lang === 'bn'
              ? `নতুন অর্ডার রিকোয়েস্ট (${groupedAvailableOrders.length})`
              : `Incoming order requests (${groupedAvailableOrders.length})`}
          </h2>
          <button
            type="button"
            onClick={() => void handleManualRefreshOrders()}
            disabled={refreshingOrders}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 disabled:opacity-60 cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshingOrders ? 'animate-spin' : ''}`} />
            {lang === 'bn' ? 'রিফ্রেশ' : 'Refresh'}
          </button>
        </div>
        {groupedAvailableOrders.length === 0 ? (
          <div className="border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
            No unassigned orders in your assigned locations right now.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {groupedAvailableOrders.map((group) => {
              const ord = group.primaryOrder;
              const allItemsWithShop = group.orders.flatMap((o) =>
                o.items.map((it) => ({ orderId: o.orderId, shopName: o.shopName, item: it }))
              );
              const previewLimit = group.isMultiShop ? 4 : 3;
              const visibleItems = allItemsWithShop.slice(0, previewLimit);
              return (
                <div
                  key={group.key}
                  className={`border rounded-xl p-5 bg-white space-y-3 ${
                    group.isMultiShop ? 'border-emerald-300 ring-1 ring-emerald-100' : 'border-slate-200'
                  }`}
                >
                  <div className="flex justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <p className="text-xs font-mono text-slate-500">
                          {group.isMultiShop
                            ? ord.parentCheckoutId || ord.orderId
                            : ord.orderId}
                        </p>
                        {group.isMultiShop && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800">
                            {lang === 'bn'
                              ? `${group.orders.length}টি দোকান একসাথে`
                              : `${group.orders.length} shops together`}
                          </span>
                        )}
                        {group.earliestExpiresAtMs && (
                          <OrderCountdown
                            expiresAtMs={group.earliestExpiresAtMs}
                            lang={lang}
                            compact
                            onExpire={() => void handleAutoCancelExpired(group.orders)}
                          />
                        )}
                      </div>
                      <h3 className="text-base font-semibold text-slate-900 line-clamp-2">
                        {group.shopNames.join(' + ')}
                      </h3>
                      <p className="text-xs text-slate-600 truncate">{ord.locationLabel}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs text-slate-500">{lang === 'bn' ? 'মোট ডেলিভারি' : 'Delivery'}</p>
                      <p className="font-mono font-bold text-emerald-700 text-lg tabular-nums">
                        {formatBDT(group.totalDeliveryCharge)}
                      </p>
                      <p className="text-[10px] font-mono text-slate-500 tabular-nums">
                        {lang === 'bn'
                          ? `ফি: ${formatBDT(group.totalPlatformFee)} · আয়: ${formatBDT(group.totalRiderIncome)}`
                          : `Fee: ${formatBDT(group.totalPlatformFee)} · Earn: ${formatBDT(group.totalRiderIncome)}`}
                      </p>
                    </div>
                  </div>

                  {/* Product photo + name + price preview strip */}
                  <div className="space-y-2 border-t border-b border-slate-100 py-2.5">
                    {visibleItems.map(({ orderId, shopName, item: it }) => {
                      const photo = getItemPhoto(it);
                      const unitPrice = getItemUnitPrice(it);
                      const itemName = lang === 'bn' ? it.nameBn || it.name : it.name;
                      return (
                        <div key={`${orderId}-${it.productId}`} className="flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => photo && setZoomedPhoto({ label: itemName, src: photo })}
                            className="w-11 h-11 rounded-lg overflow-hidden border border-slate-200 bg-slate-50 shrink-0 cursor-pointer"
                          >
                            <SafeImage src={photo} alt={itemName} className="w-full h-full object-cover" />
                          </button>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-slate-900 truncate">{itemName}</p>
                            {group.isMultiShop && (
                              <p className="text-[10px] font-medium text-emerald-700 truncate">{shopName}</p>
                            )}
                            <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                              {it.measureLabel
                                ? `${it.measureLabel} (${formatBDT(unitPrice)} / ${formatProductPackLabel(it, lang)})`
                                : `${formatBDT(unitPrice)} / ${formatProductPackLabel(it, lang)} · ${formatMeasureQuantity(it.quantity, it.unit, it.unitType, lang, it.weightKg)}`}
                            </p>
                          </div>
                          <p className="text-xs font-mono font-semibold text-slate-900 tabular-nums shrink-0">
                            {formatBDT(getItemLineTotal(it))}
                          </p>
                        </div>
                      );
                    })}
                    {allItemsWithShop.length > previewLimit && (
                      <p className="text-[11px] text-emerald-700 font-medium">
                        + {allItemsWithShop.length - previewLimit}{' '}
                        {lang === 'bn' ? 'টি আরও পণ্য দেখতে বিস্তারিত খুলুন' : 'more item(s) — inspect order'}
                      </p>
                    )}
                  </div>

                  <p className="text-xs font-mono text-slate-600 tabular-nums">
                    {group.isMultiShop
                      ? lang === 'bn'
                        ? `${group.orders.length}টি দোকান · ${group.totalItemsCount} টি পণ্য · ${formatKg(group.totalWeightKg)} · মোট: ${formatBDT(group.totalFinalAmount)}`
                        : `${group.orders.length} shops · ${group.totalItemsCount} item(s) · ${formatKg(group.totalWeightKg)} · Total: ${formatBDT(group.totalFinalAmount)}`
                      : `${group.totalItemsCount} item(s) · ${formatKg(group.totalWeightKg)} · Total: ${formatBDT(group.totalFinalAmount)}`}
                  </p>
                  <p className="text-[11px] text-slate-500 flex items-center gap-1">
                    <Lock className="w-3 h-3 shrink-0" />
                    Customer contact details &amp; OTP are protected until acceptance.
                  </p>
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setPreviewOrder(ord)}
                      className="col-span-2 py-2 text-xs font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 cursor-pointer"
                    >
                      {group.isMultiShop
                        ? lang === 'bn'
                          ? 'সব দোকানের পণ্য ও একত্রিত হিসাব দেখুন'
                          : 'Inspect combined shops & details'
                        : lang === 'bn'
                          ? 'সব পণ্যের ছবি ও বিস্তারিত দেখুন'
                          : 'Inspect order details'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleIgnoreOrder(group.orders)}
                      className="py-2.5 text-xs font-semibold border border-red-200 text-red-700 rounded-lg hover:bg-red-50 cursor-pointer"
                    >
                      {t.ignoreOrder}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleAtomicAccept(group.orders)}
                      className="py-2.5 bg-emerald-700 text-white text-xs font-semibold rounded-lg hover:bg-emerald-800 cursor-pointer"
                    >
                      {group.isMultiShop
                        ? lang === 'bn'
                          ? `সবগুলো গ্রহণ করুন (${group.orders.length})`
                          : `Accept all (${group.orders.length})`
                        : t.acceptOrder}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
      )}

      {(riderTab === 'active' || riderTab === 'history') && (
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold text-slate-900">
              {riderTab === 'history'
                ? lang === 'bn'
                  ? 'অর্ডার হিস্ট্রি'
                  : 'Order History'
                : lang === 'bn'
                  ? 'চলমান ডেলিভারি ও ডিউ'
                  : 'My active deliveries'}
            </h2>
            <button
              type="button"
              onClick={() => void handleManualRefreshOrders()}
              disabled={refreshingOrders}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 disabled:opacity-60 cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-3 h-3 ${refreshingOrders ? 'animate-spin' : ''}`} />
              {lang === 'bn' ? 'রিফ্রেশ' : 'Refresh'}
            </button>
          </div>
          {riderTab === 'history' && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full">
              {(
                [
                  { id: 'all', label: lang === 'bn' ? `সব (${historyCounts.all})` : `All (${historyCounts.all})` },
                  { id: 'ongoing', label: lang === 'bn' ? `অন গোয়িং (${historyCounts.ongoing})` : `Ongoing (${historyCounts.ongoing})` },
                  { id: 'completed', label: lang === 'bn' ? `সম্পন্ন (${historyCounts.completed})` : `Completed (${historyCounts.completed})` },
                  { id: 'cancelled', label: lang === 'bn' ? `ক্যানসেল (${historyCounts.cancelled})` : `Cancelled (${historyCounts.cancelled})` },
                  { id: 'returned', label: lang === 'bn' ? `রিটার্ন (${historyCounts.returned})` : `Returned (${historyCounts.returned})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setHistoryFilter(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    historyFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        </div>
        {groupedDisplayedOrders.length === 0 ? (
          <div className="border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
            {riderTab === 'history'
              ? lang === 'bn'
                ? 'এই তালিকায় কোনো অর্ডার নেই।'
                : 'No orders in this category.'
              : 'Accept an incoming request to start delivering.'}
          </div>
        ) : (
          groupedDisplayedOrders.map((group) => {
            const firstContact = group.orders
              .map((o) => privateContacts[o.orderId])
              .find((c) => Boolean(c));
            const allDelivered = group.orders.every((o) => o.status === 'Delivered');
            const anyFailed = group.orders.some(
              (o) => o.status === 'Cancelled' || o.status === 'Returned'
            );
            const renderOrderCard = (ord: Order, nested: boolean) => {
              const active = ['Accepted', 'Shopping / Preparing', 'Picked Up', 'On The Way'].includes(ord.status);
              const contact = privateContacts[ord.orderId];
              const dPhotos = deliveryPhotos[ord.orderId];
              return (
                <div
                  key={ord.orderId}
                  className={
                    nested
                      ? `rounded-xl p-4 bg-white space-y-3 border ${
                          ord.status === 'Delivered'
                            ? 'border-emerald-200'
                            : ord.status === 'Cancelled' || ord.status === 'Returned'
                              ? 'border-red-200'
                              : 'border-slate-200'
                        }`
                      : `rounded-xl p-5 bg-white space-y-4 border-2 ${
                          ord.status === 'Delivered'
                            ? 'border-emerald-300'
                            : ord.status === 'Cancelled' || ord.status === 'Returned'
                              ? 'border-red-300'
                              : 'border-slate-200'
                        }`
                  }
                >
                  <div className="flex flex-wrap justify-between gap-2 pb-3 border-b border-slate-100">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      <p className="text-xs font-mono text-slate-500">{ord.orderId}</p>
                      <span
                        className={`text-[11px] font-bold px-2.5 py-0.5 rounded border ${
                          ord.status === 'Delivered'
                            ? 'bg-emerald-600 border-emerald-700 text-white'
                            : ord.status === 'Cancelled' || ord.status === 'Returned'
                              ? 'bg-red-600 border-red-700 text-white'
                              : 'bg-slate-100 border-slate-200 text-slate-700'
                        }`}
                      >
                        {ord.status === 'Delivered'
                          ? lang === 'bn' ? 'কাস্টমার ডেলিভার্ড (সম্পন্ন)' : 'Delivered'
                          : ord.status === 'Cancelled'
                            ? lang === 'bn' ? 'ক্যানসেল হয়েছে' : 'Cancelled'
                            : ord.status === 'Returned'
                              ? lang === 'bn' ? 'সম্পূর্ণ ফেরত' : 'Returned'
                              : ord.status}
                      </span>
                      {(ord.status === 'Delivered' || (ord.status === 'Returned' && ord.paymentStatus === 'collected')) && (
                        !isOrderIncomeUnlocked(ord) ? (
                          <span className="text-[11px] font-semibold text-slate-600">
                            · {lang === 'bn' ? 'দোকানের ডিউ পরিশোধ হলে ইনকাম জমা হবে' : 'Income unlocks after shop due paid'}
                          </span>
                        ) : feeSettlement.paidOrderIds.has(ord.orderId) ? (
                          <span className="text-[11px] font-semibold text-emerald-700">
                            · {lang === 'bn' ? `ইনকাম: পেইড (${formatBDT(feeSettlement.getOrderRiderIncome(ord))})` : `Earnings: Paid (${formatBDT(feeSettlement.getOrderRiderIncome(ord))})`}
                          </span>
                        ) : feeSettlement.ongoingOrderIds.has(ord.orderId) ? (
                          <span className="text-[11px] font-semibold text-sky-700">
                            · {lang === 'bn' ? 'ইনকাম: অনগোয়িং' : 'Earnings: Ongoing'}
                          </span>
                        ) : (
                          <span className="text-[11px] font-semibold text-amber-700">
                            · {lang === 'bn' ? `ইনকাম: পেন্ডিং (${formatBDT(feeSettlement.getOrderRiderIncome(ord))})` : `Earnings: Pending (${formatBDT(feeSettlement.getOrderRiderIncome(ord))})`}
                          </span>
                        )
                      )}
                      {ord.shopPaymentStatus === 'due' && ord.subtotal > 0 && (
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900">
                          দোকানের ডিউ: {formatBDT(ord.subtotal)}
                        </span>
                      )}
                      {ord.shopPaymentStatus === 'paid' && ord.returnType !== 'full' && (
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-100 border border-emerald-300 text-emerald-900">
                          {`দোকানের ডিউ: পেইড${ord.shopPaymentMethod ? ` (${formatShopPaymentMethod(ord.shopPaymentMethod, true)})` : ''}`}
                        </span>
                      )}
                      {ord.returnType === 'partial' && (
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-orange-50 border border-orange-200 text-orange-800">
                          আংশিক ফেরত
                        </span>
                      )}
                      {(ord.returnType === 'partial' || ord.returnType === 'full') &&
                        (ord.returnHandoverStatus === 'handed_over' ? (
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-100 border border-emerald-300 text-emerald-900">
                            দোকানদারকে ফেরত সম্পন্ন
                          </span>
                        ) : (
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-rose-100 border border-rose-300 text-rose-900">
                            দোকানে ফেরত বাকি
                          </span>
                        ))}
                    </div>
                    <h3 className="text-base font-semibold text-slate-900">
                      {ord.shopName}
                      {contact?.customerName
                        ? ` → ${contact.customerName}`
                        : active
                          ? ' → Loading customer...'
                          : ''}
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {contact ? `${contact.deliveryAddress} · ${contact.customerPhone}` : ord.locationLabel}
                    </p>
                    {contact?.deliveryInstructions && (
                      <p className="text-xs text-emerald-800 mt-1">
                        Instructions: {contact.deliveryInstructions}
                      </p>
                    )}
                    {!active && !contact && (
                      <button
                        type="button"
                        onClick={() => void loadSinglePrivateDetails(ord.orderId)}
                        disabled={loadingPrivateId === ord.orderId}
                        className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 hover:underline disabled:opacity-50 cursor-pointer"
                      >
                        {loadingPrivateId === ord.orderId
                          ? lang === 'bn'
                            ? 'লোড হচ্ছে...'
                            : 'Loading...'
                          : lang === 'bn'
                            ? 'কাস্টমারের ঠিকানা ও ছবি দেখুন'
                            : 'View customer contact & photos'}
                      </button>
                    )}
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <p className="text-xs text-slate-500">Collect ({ord.paymentMethod.toUpperCase()})</p>
                    <p className="text-base font-bold text-slate-900">{formatBDT(ord.finalAmount)}</p>
                    <p className="text-[11px] text-slate-600">
                      {lang === 'bn' ? `প্ল্যাটফর্ম ফি: ${formatBDT(ord.platformFee ?? 7)}` : `Platform fee: ${formatBDT(ord.platformFee ?? 7)}`}
                    </p>
                  </div>
                </div>

                {/* Full packing checklist: Photo + Name + Unit Price + Qty + Weight + Line Total */}
                <div className="space-y-2.5 bg-slate-50/70 border border-slate-200 rounded-xl p-3.5">
                  <p className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                    <Package className="w-4 h-4 text-emerald-700 shrink-0" />
                    {lang === 'bn'
                      ? `পার্সেলের পণ্যের তালিকা (${ord.items.length} টি পণ্য · ${formatKg(ord.totalWeightKg)})`
                      : `Packing checklist (${ord.items.length} items · ${formatKg(ord.totalWeightKg)})`}
                  </p>
                  <div className="divide-y divide-slate-200/80">
                    {ord.items.map((it) => {
                      const photo = getItemPhoto(it);
                      const unitPrice = getItemUnitPrice(it);
                      const itemName = lang === 'bn' ? it.nameBn || it.name : it.name;
                      const altName =
                        lang === 'bn' && it.nameBn && it.name && it.nameBn !== it.name ? it.name : '';
                      return (
                        <div key={it.productId} className="py-2.5 flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => photo && setZoomedPhoto({ label: itemName, src: photo })}
                            className="w-16 h-16 rounded-lg overflow-hidden border border-slate-200 bg-white shrink-0 cursor-pointer hover:ring-2 hover:ring-emerald-600/40"
                            title={lang === 'bn' ? 'বড় করে দেখুন' : 'Zoom photo'}
                          >
                            <SafeImage src={photo} alt={itemName} className="w-full h-full object-cover" />
                          </button>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-slate-900 leading-snug">
                              {itemName}
                            </p>
                            {altName && (
                              <p className="text-[11px] text-slate-500 truncate">{altName}</p>
                            )}
                            <p className="text-xs text-slate-600 font-mono tabular-nums mt-0.5">
                              {it.measureLabel
                                ? `${formatBDT(unitPrice)} / ${formatProductPackLabel(it, lang)} · ${formatKg(it.weightKg * it.quantity)}`
                                : `${formatBDT(unitPrice)} / ${formatProductPackLabel(it, lang)} · ${formatKg(it.weightKg)} × ${it.quantity}`}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-sm font-mono font-bold text-slate-900 tabular-nums">
                              {formatBDT(getItemLineTotal(it))}
                            </p>
                            <p className="text-[11px] font-semibold text-emerald-700 tabular-nums">
                              {it.measureLabel
                                ? it.measureLabel
                                : formatMeasureQuantity(it.quantity, it.unit, it.unitType, lang, it.weightKg)}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {dPhotos &&
                  (dPhotos.housePhotoDataUrl ||
                    dPhotos.roadSidePhoto1DataUrl ||
                    dPhotos.roadSidePhoto2DataUrl) && (
                    <div className="space-y-2">
                      <p className="text-[11px] font-medium text-slate-600 flex items-center gap-1.5">
                        <Lock className="w-3 h-3 text-emerald-700" />
                        Destination photos (private — revoked immediately if reassigned)
                      </p>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                        {dPhotos.housePhotoDataUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              setZoomedPhoto({
                                label: 'বাড়ির ছবি (House Photo)',
                                src: dPhotos.housePhotoDataUrl,
                              })
                            }
                            className="text-left space-y-1 cursor-pointer group"
                          >
                            <div className="h-24 rounded-lg overflow-hidden border border-slate-200 bg-slate-100">
                              <img
                                src={dPhotos.housePhotoDataUrl}
                                alt="House Photo"
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                              />
                            </div>
                            <span className="text-[11px] text-slate-600">বাড়ির ছবি (House)</span>
                          </button>
                        )}
                        {dPhotos.roadSidePhoto1DataUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              setZoomedPhoto({
                                label: 'রাস্তার পাশের ছবি ১ (Road Side Photo 1)',
                                src: dPhotos.roadSidePhoto1DataUrl,
                              })
                            }
                            className="text-left space-y-1 cursor-pointer group"
                          >
                            <div className="h-24 rounded-lg overflow-hidden border border-slate-200 bg-slate-100">
                              <img
                                src={dPhotos.roadSidePhoto1DataUrl}
                                alt="Road Side Photo 1"
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                              />
                            </div>
                            <span className="text-[11px] text-slate-600">রাস্তার পাশ ১ (Road 1)</span>
                          </button>
                        )}
                        {dPhotos.roadSidePhoto2DataUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              setZoomedPhoto({
                                label: 'রাস্তার পাশের ছবি ২ (Road Side Photo 2)',
                                src: dPhotos.roadSidePhoto2DataUrl,
                              })
                            }
                            className="text-left space-y-1 cursor-pointer group"
                          >
                            <div className="h-24 rounded-lg overflow-hidden border border-slate-200 bg-slate-100">
                              <img
                                src={dPhotos.roadSidePhoto2DataUrl}
                                alt="Road Side Photo 2"
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                              />
                            </div>
                            <span className="text-[11px] text-slate-600">রাস্তার পাশ ২ (Road 2)</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setChatOrder(ord)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    {active ? 'Chat customer' : 'View chat history'}
                  </button>

                  {isMemoAvailableForOrder(ord) && (
                    <button
                      type="button"
                      onClick={() => setMemoOrderId(ord.orderId)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold border border-emerald-300 bg-emerald-50 text-emerald-800 rounded-lg hover:bg-emerald-100 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      মেমো / প্রিন্ট
                    </button>
                  )}

                  {active && ['Accepted', 'Shopping / Preparing'].includes(ord.status) && (
                    <>
                      <button
                        type="button"
                        onClick={() => void advanceStatus(ord, 'Picked Up')}
                        className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg cursor-pointer"
                      >
                        Confirm Pickup (দোকানের ডিউ)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShopClosedOrder(ord);
                          setShopClosedNote('');
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold border border-red-300 bg-red-50 text-red-700 rounded-lg hover:bg-red-100 cursor-pointer"
                      >
                        <Store className="w-3.5 h-3.5" />
                        {lang === 'bn' ? 'দোকান বন্ধ' : 'Shop Closed'}
                      </button>
                    </>
                  )}
                  {active && ord.status === 'Picked Up' && (
                    <button
                      type="button"
                      onClick={() => void advanceStatus(ord, 'On The Way')}
                      className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg cursor-pointer"
                    >
                      ডেলিভারি শুরু করুন
                    </button>
                  )}
                  {active && ['Picked Up', 'On The Way'].includes(ord.status) && (
                    <button
                      type="button"
                      onClick={() => openDoorstepReturn(ord)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-orange-300 bg-orange-50 text-orange-800 rounded-lg hover:bg-orange-100 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      পণ্য ফেরত (ডেলিভারি চার্জ)
                    </button>
                  )}
                  {active && ord.status === 'On The Way' && (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={4}
                        value={otpInputs[ord.orderId] || ''}
                        onChange={(e) =>
                          setOtpInputs((p) => ({
                            ...p,
                            [ord.orderId]: normalizeOtpDigits(e.target.value).slice(0, 4),
                          }))
                        }
                        placeholder="কাস্টমার OTP (৪ সংখ্যা)"
                        className="w-40 px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                      />
                      <button
                        type="button"
                        onClick={() => void advanceStatus(ord, 'Delivered')}
                        className="px-4 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg cursor-pointer"
                      >
                        কাস্টমার ডেলিভার্ড
                      </button>
                    </div>
                  )}
                  {ord.shopPaymentStatus === 'due' &&
                    ord.subtotal > 0 &&
                    ['Delivered', 'Returned'].includes(ord.status) &&
                    (ord.paymentMethod !== 'cod' || ord.paymentStatus === 'collected') && (
                      <button
                        type="button"
                        onClick={() => {
                          setSettleOrder(ord);
                          setSettleMethod('cash');
                          setSettleNote('');
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-amber-600 text-white rounded-lg hover:bg-amber-700 cursor-pointer"
                      >
                        <Wallet className="w-3.5 h-3.5" />
                        দোকানের ডিউ পরিশোধ করুন ({formatBDT(ord.subtotal)})
                      </button>
                    )}
                  {(ord.returnType === 'partial' || ord.returnType === 'full') &&
                    (ord.returnedItems?.length || 0) > 0 &&
                    ord.returnHandoverStatus !== 'handed_over' && (
                      <button
                        type="button"
                        onClick={() => {
                          setHandoverOrder(ord);
                          setHandoverNote('');
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-rose-600 text-white rounded-lg hover:bg-rose-700 cursor-pointer"
                      >
                        <PackageCheck className="w-3.5 h-3.5" />
                        ফেরত পণ্য দোকানদারকে বুঝিয়ে দিন
                      </button>
                    )}
                  </div>
                </div>
              );
            };

            if (!group.isMultiShop) {
              return renderOrderCard(group.primaryOrder, false);
            }

            const waitingPickupOrders = group.orders.filter((o) =>
              ['Accepted', 'Shopping / Preparing'].includes(o.status)
            );
            const pickedUpOrders = group.orders.filter((o) => o.status === 'Picked Up');
            const onTheWayOrders = group.orders.filter((o) => o.status === 'On The Way');
            const hasActiveOrder =
              waitingPickupOrders.length > 0 || pickedUpOrders.length > 0 || onTheWayOrders.length > 0;
            const deliveredCount = group.orders.filter((o) => o.status === 'Delivered').length;
            const totalDueAmount = group.orders
              .filter((o) => o.shopPaymentStatus === 'due' && o.subtotal > 0)
              .reduce((s, o) => s + o.subtotal, 0);
            const firstPhotos = group.orders
              .map((o) => deliveryPhotos[o.orderId])
              .find(
                (p) =>
                  p &&
                  (p.housePhotoDataUrl || p.roadSidePhoto1DataUrl || p.roadSidePhoto2DataUrl)
              );

            const groupStatusLabel =
              waitingPickupOrders.length > 0
                ? lang === 'bn' ? 'পিকআপ বাকি' : 'Awaiting pickup'
                : pickedUpOrders.length > 0
                  ? lang === 'bn' ? 'ডেলিভারির জন্য প্রস্তুত' : 'Picked up'
                  : onTheWayOrders.length > 0
                    ? lang === 'bn' ? 'ডেলিভারি চলছে' : 'On The Way'
                    : allDelivered
                      ? lang === 'bn' ? 'সম্পন্ন (ডেলিভার্ড)' : 'Delivered'
                      : anyFailed
                        ? lang === 'bn' ? 'ফেরত / ক্যানসেল' : 'Returned / Cancelled'
                        : group.primaryOrder.status;

            return (
              <div
                key={group.key}
                className={`rounded-2xl p-4 sm:p-5 bg-white space-y-4 border-2 ${
                  allDelivered
                    ? 'border-emerald-300'
                    : anyFailed
                      ? 'border-red-300'
                      : 'border-emerald-400/80'
                }`}
              >
                {/* Unified Header Summary */}
                <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-bold px-2.5 py-0.5 rounded bg-emerald-700 text-white">
                        {lang === 'bn'
                          ? `${group.orders.length}টি দোকান একসাথে`
                          : `${group.orders.length} shops together`}
                      </span>
                      <span className="text-xs font-mono text-slate-500">
                        {group.primaryOrder.parentCheckoutId || group.primaryOrder.orderId}
                      </span>
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded border ${
                          allDelivered
                            ? 'bg-emerald-600 border-emerald-700 text-white'
                            : anyFailed
                              ? 'bg-red-600 border-red-700 text-white'
                              : 'bg-slate-100 border-slate-200 text-slate-700'
                        }`}
                      >
                        {groupStatusLabel} ({deliveredCount}/{group.orders.length})
                      </span>
                      {group.orders.some(
                        (o) => o.status === 'Delivered' || (o.status === 'Returned' && o.paymentStatus === 'collected')
                      ) && (
                        group.orders.some((o) => o.status !== 'Cancelled' && !isOrderIncomeUnlocked(o)) ? (
                          <span className="text-[11px] font-semibold text-slate-600">
                            · {lang === 'bn' ? 'দোকানের ডিউ পরিশোধ হলে ইনকাম জমা হবে' : 'Income unlocks after shop due paid'}
                          </span>
                        ) : group.orders.every((o) => feeSettlement.paidOrderIds.has(o.orderId)) ? (
                          <span className="text-[11px] font-semibold text-emerald-700">
                            · {lang === 'bn' ? `ইনকাম: পেইড (${formatBDT(group.totalRiderIncome)})` : `Earnings: Paid (${formatBDT(group.totalRiderIncome)})`}
                          </span>
                        ) : group.orders.some((o) => feeSettlement.ongoingOrderIds.has(o.orderId)) ? (
                          <span className="text-[11px] font-semibold text-sky-700">
                            · {lang === 'bn' ? 'ইনকাম: অনগোয়িং' : 'Earnings: Ongoing'}
                          </span>
                        ) : (
                          <span className="text-[11px] font-semibold text-amber-700">
                            · {lang === 'bn' ? `ইনকাম: পেন্ডিং (${formatBDT(group.totalRiderIncome)})` : `Earnings: Pending (${formatBDT(group.totalRiderIncome)})`}
                          </span>
                        )
                      )}
                      {totalDueAmount > 0 && (
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900">
                          {lang === 'bn'
                            ? `মোট দোকানের ডিউ: ${formatBDT(totalDueAmount)}`
                            : `Total shop due: ${formatBDT(totalDueAmount)}`}
                        </span>
                      )}
                    </div>
                    <h3 className="text-base font-bold text-slate-900">
                      {group.shopNames.join(' + ')}
                      {firstContact?.customerName
                        ? ` → ${firstContact.customerName}`
                        : hasActiveOrder
                          ? ' → Loading customer...'
                          : ''}
                    </h3>
                    <p className="text-xs text-slate-600">
                      {firstContact
                        ? `${firstContact.deliveryAddress} · ${firstContact.customerPhone}`
                        : group.primaryOrder.locationLabel}
                    </p>
                    {firstContact?.deliveryInstructions && (
                      <p className="text-xs text-emerald-800">
                        Instructions: {firstContact.deliveryInstructions}
                      </p>
                    )}
                    {!hasActiveOrder && !firstContact && (
                      <button
                        type="button"
                        onClick={() => void loadSinglePrivateDetails(group.primaryOrder.orderId)}
                        disabled={loadingPrivateId === group.primaryOrder.orderId}
                        className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 hover:underline disabled:opacity-50 cursor-pointer"
                      >
                        {loadingPrivateId === group.primaryOrder.orderId
                          ? lang === 'bn' ? 'লোড হচ্ছে...' : 'Loading...'
                          : lang === 'bn' ? 'কাস্টমারের ঠিকানা ও ছবি দেখুন' : 'View customer contact & photos'}
                      </button>
                    )}
                  </div>
                  <div className="text-right font-mono tabular-nums shrink-0">
                    <p className="text-[11px] text-slate-500">
                      {lang === 'bn'
                        ? `সর্বমোট বিল (${group.primaryOrder.paymentMethod.toUpperCase()})`
                        : `Combined total (${group.primaryOrder.paymentMethod.toUpperCase()})`}
                    </p>
                    <p className="text-lg font-bold text-slate-900">
                      {formatBDT(group.totalFinalAmount)}
                    </p>
                    <p className="text-[11px] text-slate-600">
                      {lang === 'bn'
                        ? `ডেলিভারি: ${formatBDT(group.totalDeliveryCharge)} · ফি: ${formatBDT(group.totalPlatformFee)}`
                        : `Delivery: ${formatBDT(group.totalDeliveryCharge)} · Fee: ${formatBDT(group.totalPlatformFee)}`}
                    </p>
                    <p className="text-[11px] font-semibold text-emerald-700">
                      {lang === 'bn'
                        ? `মোট রাইডার আয়: ${formatBDT(group.totalRiderIncome)} · ${formatKg(group.totalWeightKg)}`
                        : `Total earn: ${formatBDT(group.totalRiderIncome)} · ${formatKg(group.totalWeightKg)}`}
                    </p>
                  </div>
                </div>

                {/* Unified Packing Checklist grouped by shop inside ONE summary box */}
                <div className="space-y-3 bg-slate-50/80 border border-slate-200 rounded-xl p-3.5">
                  <p className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                    <Package className="w-4 h-4 text-emerald-700 shrink-0" />
                    {lang === 'bn'
                      ? `একত্রিত পণ্যের তালিকা (${group.orders.length}টি দোকান · ${group.totalItemsCount}টি পণ্য · ${formatKg(group.totalWeightKg)})`
                      : `Combined packing checklist (${group.orders.length} shops · ${group.totalItemsCount} items · ${formatKg(group.totalWeightKg)})`}
                  </p>
                  <div className="space-y-3">
                    {group.orders.map((subOrd, idx) => {
                      const subActive = ['Accepted', 'Shopping / Preparing', 'Picked Up', 'On The Way'].includes(subOrd.status);
                      return (
                        <div key={subOrd.orderId} className="bg-white border border-slate-200 rounded-lg p-3 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <span className="text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                                {lang === 'bn' ? `দোকান ${idx + 1}` : `Shop ${idx + 1}`}
                              </span>
                              <span className="text-sm font-semibold text-slate-900 truncate">{subOrd.shopName}</span>
                              <span className="text-[11px] font-mono text-slate-400">{subOrd.orderId}</span>
                              {subOrd.shopPaymentStatus === 'due' && subOrd.subtotal > 0 && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900">
                                  ডিউ: {formatBDT(subOrd.subtotal)}
                                </span>
                              )}
                              {subOrd.shopPaymentStatus === 'paid' && subOrd.returnType !== 'full' && (
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 border border-emerald-300 text-emerald-900">
                                  {`পেইড${subOrd.shopPaymentMethod ? ` (${formatShopPaymentMethod(subOrd.shopPaymentMethod, true)})` : ''}`}
                                </span>
                              )}
                              {subOrd.status === 'Cancelled' && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-red-100 border border-red-300 text-red-800">
                                  ক্যানসেল
                                </span>
                              )}
                              {subOrd.status === 'Returned' && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-red-100 border border-red-300 text-red-800">
                                  ফেরত
                                </span>
                              )}
                            </div>
                            <span className="text-xs font-mono font-bold text-slate-900 tabular-nums shrink-0">
                              {formatBDT(subOrd.subtotal)}
                            </span>
                          </div>

                          <div className="divide-y divide-slate-100">
                            {subOrd.items.map((it) => {
                              const photo = getItemPhoto(it);
                              const unitPrice = getItemUnitPrice(it);
                              const itemName = lang === 'bn' ? it.nameBn || it.name : it.name;
                              return (
                                <div key={`${subOrd.orderId}-${it.productId}`} className="py-2 flex items-center gap-3">
                                  <button
                                    type="button"
                                    onClick={() => photo && setZoomedPhoto({ label: itemName, src: photo })}
                                    className="w-12 h-12 rounded-lg overflow-hidden border border-slate-200 bg-white shrink-0 cursor-pointer"
                                  >
                                    <SafeImage src={photo} alt={itemName} className="w-full h-full object-cover" />
                                  </button>
                                  <div className="min-w-0 flex-1">
                                    <p className="text-xs font-semibold text-slate-900 leading-snug">{itemName}</p>
                                    <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                                      {it.measureLabel
                                        ? `${formatBDT(unitPrice)} / ${formatProductPackLabel(it, lang)} · ${formatKg(it.weightKg * it.quantity)}`
                                        : `${formatBDT(unitPrice)} / ${formatProductPackLabel(it, lang)} · ${formatKg(it.weightKg)} × ${it.quantity}`}
                                    </p>
                                  </div>
                                  <div className="text-right shrink-0">
                                    <p className="text-xs font-mono font-bold text-slate-900 tabular-nums">
                                      {formatBDT(getItemLineTotal(it))}
                                    </p>
                                    <p className="text-[10px] font-semibold text-emerald-700 tabular-nums">
                                      {it.measureLabel
                                        ? it.measureLabel
                                        : formatMeasureQuantity(it.quantity, it.unit, it.unitType, lang, it.weightKg)}
                                    </p>
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          {/* Compact shop-only secondary actions (no duplicate Pickup/OnTheWay/OTP/Delivered buttons) */}
                          {(
                            (subActive && ['Accepted', 'Shopping / Preparing'].includes(subOrd.status)) ||
                            (subActive && ['Picked Up', 'On The Way'].includes(subOrd.status)) ||
                            (subOrd.shopPaymentStatus === 'due' &&
                              subOrd.subtotal > 0 &&
                              ['Delivered', 'Returned'].includes(subOrd.status) &&
                              (subOrd.paymentMethod !== 'cod' || subOrd.paymentStatus === 'collected')) ||
                            ((subOrd.returnType === 'partial' || subOrd.returnType === 'full') &&
                              (subOrd.returnedItems?.length || 0) > 0 &&
                              subOrd.returnHandoverStatus !== 'handed_over')) && (
                            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                              {subActive && ['Accepted', 'Shopping / Preparing'].includes(subOrd.status) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setShopClosedOrder(subOrd);
                                    setShopClosedNote('');
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-red-200 bg-red-50 text-red-700 rounded-md hover:bg-red-100 cursor-pointer"
                                >
                                  <Store className="w-3 h-3" />
                                  {lang === 'bn' ? 'দোকান বন্ধ' : 'Shop Closed'}
                                </button>
                              )}
                              {subActive && ['Picked Up', 'On The Way'].includes(subOrd.status) && (
                                <button
                                  type="button"
                                  onClick={() => openDoorstepReturn(subOrd)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-orange-200 bg-orange-50 text-orange-800 rounded-md hover:bg-orange-100 cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  পণ্য ফেরত
                                </button>
                              )}
                              {subOrd.shopPaymentStatus === 'due' &&
                                subOrd.subtotal > 0 &&
                                ['Delivered', 'Returned'].includes(subOrd.status) &&
                                (subOrd.paymentMethod !== 'cod' || subOrd.paymentStatus === 'collected') && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSettleOrder(subOrd);
                                      setSettleMethod('cash');
                                      setSettleNote('');
                                    }}
                                    className="inline-flex items-center gap-1 px-3 py-1 text-[11px] font-semibold bg-amber-600 text-white rounded-md hover:bg-amber-700 cursor-pointer"
                                  >
                                    <Wallet className="w-3 h-3" />
                                    দোকানের ডিউ পরিশোধ ({formatBDT(subOrd.subtotal)})
                                  </button>
                                )}
                              {(subOrd.returnType === 'partial' || subOrd.returnType === 'full') &&
                                (subOrd.returnedItems?.length || 0) > 0 &&
                                subOrd.returnHandoverStatus !== 'handed_over' && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setHandoverOrder(subOrd);
                                      setHandoverNote('');
                                    }}
                                    className="inline-flex items-center gap-1 px-3 py-1 text-[11px] font-semibold bg-rose-600 text-white rounded-md hover:bg-rose-700 cursor-pointer"
                                  >
                                    <PackageCheck className="w-3 h-3" />
                                    ফেরত পণ্য দোকানদারকে দিন
                                  </button>
                                )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Single Destination Photos Section */}
                {firstPhotos && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-medium text-slate-600 flex items-center gap-1.5">
                      <Lock className="w-3 h-3 text-emerald-700" />
                      Destination photos (private — revoked immediately if reassigned)
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      {firstPhotos.housePhotoDataUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setZoomedPhoto({
                              label: 'বাড়ির ছবি (House Photo)',
                              src: firstPhotos.housePhotoDataUrl,
                            })
                          }
                          className="text-left space-y-1 cursor-pointer group"
                        >
                          <div className="h-24 rounded-lg overflow-hidden border border-slate-200 bg-slate-100">
                            <img src={firstPhotos.housePhotoDataUrl} alt="House Photo" className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                          </div>
                          <span className="text-[11px] text-slate-600">বাড়ির ছবি (House)</span>
                        </button>
                      )}
                      {firstPhotos.roadSidePhoto1DataUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setZoomedPhoto({
                              label: 'রাস্তার পাশের ছবি ১ (Road Side Photo 1)',
                              src: firstPhotos.roadSidePhoto1DataUrl,
                            })
                          }
                          className="text-left space-y-1 cursor-pointer group"
                        >
                          <div className="h-24 rounded-lg overflow-hidden border border-slate-200 bg-slate-100">
                            <img src={firstPhotos.roadSidePhoto1DataUrl} alt="Road Side Photo 1" className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                          </div>
                          <span className="text-[11px] text-slate-600">রাস্তার পাশ ১ (Road 1)</span>
                        </button>
                      )}
                      {firstPhotos.roadSidePhoto2DataUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setZoomedPhoto({
                              label: 'রাস্তার পাশের ছবি ২ (Road Side Photo 2)',
                              src: firstPhotos.roadSidePhoto2DataUrl,
                            })
                          }
                          className="text-left space-y-1 cursor-pointer group"
                        >
                          <div className="h-24 rounded-lg overflow-hidden border border-slate-200 bg-slate-100">
                            <img src={firstPhotos.roadSidePhoto2DataUrl} alt="Road Side Photo 2" className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                          </div>
                          <span className="text-[11px] text-slate-600">রাস্তার পাশ ২ (Road 2)</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* ONE Unified Action Bar & ONE OTP Verification for the whole multi-shop summary */}
                <div className="flex flex-wrap items-center gap-2.5 pt-1 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setChatOrder(group.primaryOrder)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    {hasActiveOrder ? 'Chat customer' : 'View chat history'}
                  </button>

                  {group.orders.some((o) => isMemoAvailableForOrder(o)) && (
                    <button
                      type="button"
                      onClick={() => setMemoOrderId(group.primaryOrder.orderId)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold border border-emerald-300 bg-emerald-50 text-emerald-800 rounded-lg hover:bg-emerald-100 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      {lang === 'bn' ? 'একত্রিত মেমো / প্রিন্ট' : 'Combined Memo'}
                    </button>
                  )}

                  {waitingPickupOrders.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void advanceGroupStatus(group, 'Picked Up')}
                      className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 cursor-pointer"
                    >
                      {lang === 'bn'
                        ? `Confirm Pickup — সব দোকান (${waitingPickupOrders.length}টি)`
                        : `Confirm Pickup (${waitingPickupOrders.length} shops)`}
                    </button>
                  )}

                  {waitingPickupOrders.length === 0 && pickedUpOrders.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void advanceGroupStatus(group, 'On The Way')}
                      className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 cursor-pointer"
                    >
                      {lang === 'bn'
                        ? `ডেলিভারি শুরু করুন (${pickedUpOrders.length}টি দোকান)`
                        : `Start delivery (${pickedUpOrders.length} shops)`}
                    </button>
                  )}

                  {waitingPickupOrders.length === 0 &&
                    pickedUpOrders.length === 0 &&
                    onTheWayOrders.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          maxLength={4}
                          value={otpInputs[group.key] || ''}
                          onChange={(e) =>
                            setOtpInputs((p) => ({
                              ...p,
                              [group.key]: normalizeOtpDigits(e.target.value).slice(0, 4),
                            }))
                          }
                          placeholder={lang === 'bn' ? 'একত্রিত OTP (৪ সংখ্যা)' : 'Shared OTP (4 digits)'}
                          className="w-44 px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                        />
                        <button
                          type="button"
                          onClick={() => void advanceGroupStatus(group, 'Delivered')}
                          className="px-4 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 cursor-pointer"
                        >
                          {lang === 'bn'
                            ? `কাস্টমার ডেলিভার্ড (${onTheWayOrders.length}টি দোকান)`
                            : `Mark all delivered (${onTheWayOrders.length})`}
                        </button>
                      </div>
                    )}
                </div>
              </div>
            );
          })
        )}
      </section>
      )}
          </>
        );
      })()}

      {/* INCOMING ORDER DETAILS MODAL (Accept / Ignore) */}
      {previewOrder && (() => {
        const previewSiblings = previewOrder.parentCheckoutId
          ? availableOrders.filter((o) => o.parentCheckoutId === previewOrder.parentCheckoutId)
          : [previewOrder];
        const previewGroup = groupOrdersByCheckout(
          previewSiblings.length > 0 ? previewSiblings : [previewOrder]
        )[0];
        return (
          <div className="fixed inset-0 z-[80] bg-slate-900/45 flex items-center justify-center p-4">
            <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4 shadow-xl">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {previewGroup.isMultiShop
                      ? lang === 'bn'
                        ? `একত্রিত অর্ডার বিস্তারিত (${previewGroup.orders.length}টি দোকান)`
                        : `Combined Order Request (${previewGroup.orders.length} shops)`
                      : lang === 'bn'
                        ? 'অর্ডারের বিস্তারিত ও পণ্যের ছবি'
                        : 'Incoming Order Request'}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 mt-0.5">
                    <p className="text-xs font-mono text-slate-500">
                      {previewGroup.isMultiShop
                        ? previewGroup.primaryOrder.parentCheckoutId || previewGroup.primaryOrder.orderId
                        : previewGroup.primaryOrder.orderId}
                    </p>
                    {previewGroup.earliestExpiresAtMs && (
                      <OrderCountdown
                        expiresAtMs={previewGroup.earliestExpiresAtMs}
                        lang={lang}
                        compact
                        onExpire={() => void handleAutoCancelExpired(previewGroup.orders)}
                      />
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewOrder(null)}
                  className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-1.5 text-sm">
                <p>
                  <strong>{lang === 'bn' ? (previewGroup.isMultiShop ? 'দোকানসমূহ:' : 'দোকান:') : previewGroup.isMultiShop ? 'Shops:' : 'Shop:'}</strong>{' '}
                  {previewGroup.shopNames.join(' + ')}
                </p>
                {!previewGroup.isMultiShop && previewGroup.primaryOrder.shopAddress && (
                  <p className="text-xs text-slate-600">{previewGroup.primaryOrder.shopAddress}</p>
                )}
                <p>
                  <strong>{lang === 'bn' ? 'ডেলিভারি লোকেশন:' : 'Delivery location:'}</strong>{' '}
                  {previewGroup.primaryOrder.locationLabel ||
                    getLocationLabel(
                      {
                        districtId: previewGroup.primaryOrder.districtId,
                        upazilaId: previewGroup.primaryOrder.upazilaId,
                        unionVillageId: previewGroup.primaryOrder.unionVillageId,
                        neighborhoodId: previewGroup.primaryOrder.neighborhoodId,
                      },
                      locations,
                      lang
                    )}
                </p>
              </div>

              <div className="border-t border-b border-slate-200 py-3 space-y-3 max-h-[42vh] overflow-y-auto pr-1">
                {previewGroup.orders.map((subOrd, idx) => (
                  <div key={subOrd.orderId} className="space-y-2">
                    {previewGroup.isMultiShop && (
                      <div className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-emerald-50 border border-emerald-200">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-emerald-900 truncate">
                            {lang === 'bn' ? `দোকান ${idx + 1}: ` : `Shop ${idx + 1}: `}
                            {subOrd.shopName}
                          </p>
                          {subOrd.shopAddress && (
                            <p className="text-[10px] text-emerald-800/80 truncate">{subOrd.shopAddress}</p>
                          )}
                        </div>
                        <span className="text-xs font-mono font-semibold text-emerald-900 shrink-0 tabular-nums">
                          {formatBDT(subOrd.subtotal)}
                        </span>
                      </div>
                    )}
                    {!previewGroup.isMultiShop && (
                      <p className="text-xs font-semibold text-slate-800">
                        {lang === 'bn' ? 'অর্ডারকৃত পণ্যসমূহ (ছবি, নাম ও দাম)' : 'Ordered products (photo, name & price)'}
                      </p>
                    )}
                    {subOrd.items.map((it) => {
                      const photo = getItemPhoto(it);
                      const unitPrice = getItemUnitPrice(it);
                      const itemName = lang === 'bn' ? it.nameBn || it.name : it.name;
                      return (
                        <div key={`${subOrd.orderId}-${it.productId}`} className="flex items-center gap-3 p-2 rounded-lg bg-slate-50 border border-slate-100">
                          <button
                            type="button"
                            onClick={() => photo && setZoomedPhoto({ label: itemName, src: photo })}
                            className="w-14 h-14 rounded-lg overflow-hidden border border-slate-200 bg-white shrink-0 cursor-pointer"
                          >
                            <SafeImage src={photo} alt={itemName} className="w-full h-full object-cover" />
                          </button>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-slate-900 truncate">{itemName}</p>
                            <p className="text-xs text-slate-600 font-mono tabular-nums">
                              {it.measureLabel
                                ? `${it.measureLabel} (${formatBDT(unitPrice)} / ${formatProductPackLabel(it, lang)})`
                                : `${formatBDT(unitPrice)} / ${formatProductPackLabel(it, lang)} · ${formatMeasureQuantity(it.quantity, it.unit, it.unitType, lang, it.weightKg)}`}
                            </p>
                          </div>
                          <p className="text-sm font-mono font-bold text-slate-900 tabular-nums shrink-0">
                            {formatBDT(getItemLineTotal(it))}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums bg-slate-50 p-3 rounded-lg">
                <span>{lang === 'bn' ? 'মোট বিল:' : 'Order total:'} <strong>{formatBDT(previewGroup.totalFinalAmount)}</strong></span>
                <span>{lang === 'bn' ? 'ডেলিভারি চার্জ:' : 'Delivery charge:'} <strong>{formatBDT(previewGroup.totalDeliveryCharge)}</strong></span>
                <span>{lang === 'bn' ? 'প্ল্যাটফর্ম ফি:' : 'Platform fee:'} <strong className="text-slate-900">{formatBDT(previewGroup.totalPlatformFee)}</strong></span>
                <span>{lang === 'bn' ? 'রাইডার আয়:' : 'Rider earn:'} <strong className="text-emerald-700">{formatBDT(previewGroup.totalRiderIncome)}</strong></span>
                <span className="col-span-2">{lang === 'bn' ? 'মোট ওজন:' : 'Weight:'} <strong>{formatKg(previewGroup.totalWeightKg)}</strong></span>
              </div>

              <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                Customer phone, full street address, and delivery OTP remain protected until you accept this order.
              </p>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => void handleIgnoreOrder(previewGroup.orders)}
                  className="py-2.5 border border-red-200 text-red-700 text-sm font-semibold rounded-lg hover:bg-red-50 cursor-pointer"
                >
                  {t.ignoreOrder}
                </button>
                <button
                  type="button"
                  onClick={() => void handleAtomicAccept(previewGroup.orders)}
                  className="inline-flex items-center justify-center gap-1.5 py-2.5 bg-emerald-700 text-white text-sm font-semibold rounded-lg hover:bg-emerald-800 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  {previewGroup.isMultiShop
                    ? lang === 'bn'
                      ? `সব গ্রহণ করুন (${previewGroup.orders.length})`
                      : `Accept all (${previewGroup.orders.length})`
                    : t.acceptOrder}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {zoomedPhoto && (
        <div
          className="fixed inset-0 z-[90] bg-slate-950/80 flex items-center justify-center p-4"
          onClick={() => setZoomedPhoto(null)}
        >
          <div className="bg-white rounded-xl overflow-hidden max-w-xl w-full" onClick={(e) => e.stopPropagation()}>
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <p className="text-sm font-semibold text-slate-900">{zoomedPhoto.label}</p>
              <button
                type="button"
                onClick={() => setZoomedPhoto(null)}
                className="p-1 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <img src={zoomedPhoto.src} alt={zoomedPhoto.label} className="w-full max-h-[75vh] object-contain bg-slate-100" />
          </div>
        </div>
      )}

      {shopClosedOrder && (
        <div
          className="fixed inset-0 z-[85] bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => !shopClosedBusy && setShopClosedOrder(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5 text-red-600" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {lang === 'bn'
                      ? 'দোকান বন্ধ হিসেবে অর্ডার বাতিল?'
                      : 'Cancel Order — Shop Closed?'}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5 font-mono">
                    {shopClosedOrder.orderId} · {shopClosedOrder.shopName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={shopClosedBusy}
                onClick={() => setShopClosedOrder(null)}
                className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-800 leading-relaxed">
              {lang === 'bn'
                ? `"${shopClosedOrder.shopName}" দোকানটি বন্ধ নিশ্চিত করলে এই অর্ডারটি বাতিল হয়ে যাবে এবং ক্রেতার কাছে নোটিফিকেশনে জানানো হবে যে দোকানটি বন্ধ, অন্য দোকান থেকে অর্ডার করার জন্য।`
                : `Confirming will cancel this order and notify the customer that "${shopClosedOrder.shopName}" is currently closed and to order from another shop.`}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'bn' ? 'অতিরিক্ত নোট (ঐচ্ছিক)' : 'Optional note for customer'}
              </label>
              <input
                type="text"
                maxLength={120}
                value={shopClosedNote}
                onChange={(e) => setShopClosedNote(e.target.value)}
                placeholder={
                  lang === 'bn'
                    ? 'যেমন: দোকানের শাটার বন্ধ, কল রিসিভ করেননি'
                    : 'e.g. Shutter closed, no answer on phone'
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500/30 focus:border-red-600"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={shopClosedBusy}
                onClick={() => setShopClosedOrder(null)}
                className="px-4 py-2 text-xs font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                {lang === 'bn' ? 'ফিরে যান' : 'Go Back'}
              </button>
              <button
                type="button"
                disabled={shopClosedBusy}
                onClick={() => void handleConfirmShopClosed()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50 cursor-pointer"
              >
                <Store className="w-3.5 h-3.5" />
                {shopClosedBusy
                  ? lang === 'bn'
                    ? 'বাতিল হচ্ছে...'
                    : 'Cancelling...'
                  : lang === 'bn'
                    ? 'হ্যাঁ, দোকান বন্ধ — বাতিল করুন'
                    : 'Confirm Shop Closed'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SHOP DUE SETTLEMENT MODAL */}
      {settleOrder && (
        <div className="fixed inset-0 z-[85] bg-slate-900/55 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmShopPayment}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-amber-600" />
                  দোকানদারকে টাকা পরিশোধ করুন
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {settleOrder.shopName} · {settleOrder.orderId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSettleOrder(null)}
                className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3.5 text-center">
              <p className="text-xs text-amber-800">দোকানের ডিউ পরিমাণ</p>
              <p className="text-2xl font-bold font-mono text-amber-950 tabular-nums mt-0.5">
                {formatBDT(settleOrder.subtotal)}
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                কোন মেথডে পরিশোধ করেছেন?
              </label>
              <div className="grid grid-cols-2 gap-2">
                {SHOP_PAYMENT_METHODS.map((pm) => (
                  <button
                    key={pm.id}
                    type="button"
                    onClick={() => setSettleMethod(pm.id)}
                    className={`px-3 py-2 text-xs font-semibold rounded-lg border text-left cursor-pointer transition-colors ${
                      settleMethod === pm.id
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {pm.labelBn}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                ট্রানজেকশন আইডি / নোট (ঐচ্ছিক)
              </label>
              <input
                type="text"
                maxLength={200}
                value={settleNote}
                onChange={(e) => setSettleNote(e.target.value)}
                placeholder="যেমন: TrxID বা দোকানদারকে নগদ দেওয়া হয়েছে"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setSettleOrder(null)}
                className="px-4 py-2 text-xs font-medium border border-slate-300 rounded-lg cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="submit"
                disabled={settleBusy}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 cursor-pointer disabled:opacity-60"
              >
                <Check className="w-4 h-4" />
                {settleBusy ? 'আপডেট হচ্ছে...' : 'পেইড হিসেবে সাবমিট করুন'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* RETURN HANDOVER TO SHOPKEEPER MODAL */}
      {handoverOrder && (
        <div className="fixed inset-0 z-[85] bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleConfirmReturnHandover(e)}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <PackageCheck className="w-4 h-4 text-rose-600" />
                  ফেরত পণ্য দোকানদারকে বুঝিয়ে দিন
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {handoverOrder.shopName} · {handoverOrder.orderId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHandoverOrder(null)}
                className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 space-y-2">
              <p className="text-xs font-semibold text-rose-900">ফেরতযোগ্য পণ্যের তালিকা</p>
              <div className="divide-y divide-rose-200/70 max-h-44 overflow-y-auto">
                {(handoverOrder.returnedItems || []).map((ri) => (
                  <div key={ri.productId} className="py-1.5 flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-900 truncate">{ri.nameBn || ri.name}</span>
                    <span className="font-mono font-bold text-rose-800 shrink-0">
                      {ri.returnedQty} {ri.unit} ({formatBDT(ri.returnedAmount)})
                    </span>
                  </div>
                ))}
              </div>
              {handoverOrder.returnedSubtotal !== undefined && handoverOrder.returnedSubtotal > 0 && (
                <div className="pt-1.5 border-t border-rose-200 flex justify-between text-xs font-bold text-rose-950">
                  <span>মোট ফেরত পণ্যের মূল্য</span>
                  <span className="font-mono">{formatBDT(handoverOrder.returnedSubtotal)}</span>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                নোট / কে গ্রহণ করেছেন (ঐচ্ছিক)
              </label>
              <input
                type="text"
                maxLength={200}
                value={handoverNote}
                onChange={(e) => setHandoverNote(e.target.value)}
                placeholder="যেমন: দোকানদারকে সব ফেরত পণ্য বুঝিয়ে দেওয়া হয়েছে"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setHandoverOrder(null)}
                className="px-4 py-2 text-xs font-medium border border-slate-300 rounded-lg cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="submit"
                disabled={handoverBusy}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold bg-rose-600 text-white rounded-lg hover:bg-rose-700 cursor-pointer disabled:opacity-60"
              >
                <Check className="w-4 h-4" />
                {handoverBusy ? 'আপডেট হচ্ছে...' : 'বুঝিয়ে দিয়েছি (সাবমিট)'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* DOORSTEP RETURN MODAL (Delivery Charge Only — Partial or Full Return) */}
      {doorstepReturnOrder && (() => {
        const origSub =
          doorstepReturnOrder.originalSubtotal !== undefined
            ? Number(doorstepReturnOrder.originalSubtotal)
            : doorstepReturnOrder.items.reduce((sum, it) => sum + getItemLineTotal(it), 0);
        let retSub = 0;
        let totalOrdQty = 0;
        let totalRetQty = 0;
        doorstepReturnOrder.items.forEach((it) => {
          const oQty = Math.max(1, Number(it.quantity) || 1);
          totalOrdQty += oQty;
          const rQty = Math.max(0, Math.min(oQty, Number(returnQtyMap[it.productId]) || 0));
          totalRetQty += rQty;
          if (rQty > 0) {
            const lt = getItemLineTotal(it);
            retSub += rQty === oQty ? lt : Math.round((lt / oQty) * rQty * 100) / 100;
          }
        });
        retSub = Math.round(retSub * 100) / 100;
        const isFull = totalRetQty >= totalOrdQty && totalOrdQty > 0;
        const keptSub = isFull ? 0 : Math.max(0, Math.round((origSub - retSub) * 100) / 100);
        const payable = isFull
          ? doorstepReturnOrder.deliveryCharge
          : keptSub + doorstepReturnOrder.deliveryCharge + (doorstepReturnOrder.platformFee || 0) + (doorstepReturnOrder.statutoryTax || 0);

        return (
          <div className="fixed inset-0 z-[85] bg-slate-900/55 flex items-center justify-center p-4 overflow-y-auto">
            <form
              onSubmit={handleSubmitDoorstepReturn}
              className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4 my-8 shadow-xl"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <RotateCcw className="w-4 h-4 text-orange-600" />
                    পণ্য ফেরত (শুধু ডেলিভারি চার্জ পরিশোধ)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {doorstepReturnOrder.shopName} · {doorstepReturnOrder.orderId}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDoorstepReturnOrder(null)}
                  className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-700">কোন কোন পণ্য ও কয়টি ফেরত?</p>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const all: Record<string, number> = {};
                      doorstepReturnOrder.items.forEach((it) => {
                        all[it.productId] = Math.max(1, Number(it.quantity) || 1);
                      });
                      setReturnQtyMap(all);
                    }}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-red-50 border border-red-200 text-red-700 rounded-md hover:bg-red-100 cursor-pointer"
                  >
                    সব পণ্য ফেরত
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const none: Record<string, number> = {};
                      doorstepReturnOrder.items.forEach((it) => {
                        none[it.productId] = 0;
                      });
                      setReturnQtyMap(none);
                    }}
                    className="px-2.5 py-1 text-[11px] font-medium border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 cursor-pointer"
                  >
                    রিসেট
                  </button>
                </div>
              </div>

              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-56 overflow-y-auto">
                {doorstepReturnOrder.items.map((it) => {
                  const orderedQty = Math.max(1, Number(it.quantity) || 1);
                  const retQty = returnQtyMap[it.productId] || 0;
                  const itemPhoto = getItemPhoto(it);
                  const itemName = lang === 'bn' ? it.nameBn || it.name : it.name;
                  return (
                    <div key={it.productId} className="p-3 flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => itemPhoto && setZoomedPhoto({ label: itemName, src: itemPhoto })}
                          className="w-10 h-10 rounded-lg overflow-hidden border border-slate-200 bg-slate-50 shrink-0 cursor-pointer"
                        >
                          <SafeImage src={itemPhoto} alt={itemName} className="w-full h-full object-cover" />
                        </button>
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">{itemName}</p>
                          <p className="text-[11px] text-slate-500 font-mono">
                            অর্ডার: {orderedQty} {it.unit} · মোট: {formatBDT(getItemLineTotal(it))}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setReturnQtyMap((p) => ({
                              ...p,
                              [it.productId]: Math.max(0, (p[it.productId] || 0) - 1),
                            }))
                          }
                          className="w-7 h-7 border border-slate-300 rounded flex items-center justify-center hover:bg-slate-50 cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="w-7 text-center font-mono font-bold text-slate-900">
                          {retQty}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setReturnQtyMap((p) => ({
                              ...p,
                              [it.productId]: Math.min(orderedQty, (p[it.productId] || 0) + 1),
                            }))
                          }
                          className="w-7 h-7 border border-slate-300 rounded flex items-center justify-center hover:bg-slate-50 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">ফেরতের কারণ</label>
                  <select
                    value={returnReasonType}
                    onChange={(e) => setReturnReasonType(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="পণ্য পছন্দ হয়নি">পণ্য পছন্দ হয়নি</option>
                    <option value="প্যাকেট ক্ষতিগ্রস্ত">প্যাকেট ক্ষতিগ্রস্ত</option>
                    <option value="ভুল পণ্য">ভুল পণ্য</option>
                    <option value="অন্যান্য">অন্যান্য</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">নোট (ঐচ্ছিক)</label>
                  <input
                    type="text"
                    maxLength={150}
                    value={returnCustomNote}
                    onChange={(e) => setReturnCustomNote(e.target.value)}
                    placeholder="সংক্ষিপ্ত বিবরণ"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="bg-orange-50 border border-orange-200 rounded-lg p-3.5 space-y-1 text-xs">
                <div className="flex justify-between text-slate-700">
                  <span>মূল পণ্যের দাম</span>
                  <span className="font-mono">{formatBDT(origSub)}</span>
                </div>
                <div className="flex justify-between text-red-700 font-semibold">
                  <span>ফেরত পণ্যের দাম (বাদ)</span>
                  <span className="font-mono">- {formatBDT(retSub)}</span>
                </div>
                <div className="flex justify-between text-slate-800">
                  <span>কাস্টমার রাখছেন</span>
                  <span className="font-mono font-semibold">{formatBDT(keptSub)}</span>
                </div>
                <div className="flex justify-between text-slate-800">
                  <span>ডেলিভারি চার্জ (পরিশোধযোগ্য)</span>
                  <span className="font-mono font-semibold">{formatBDT(doorstepReturnOrder.deliveryCharge)}</span>
                </div>
                <div className="flex justify-between text-sm font-bold text-slate-900 pt-1.5 border-t border-orange-300">
                  <span>{isFull ? 'আদায়যোগ্য (শুধু ডেলিভারি চার্জ)' : 'নতুন সর্বমোট আদায়যোগ্য'}</span>
                  <span className="font-mono">{formatBDT(payable)}</span>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDoorstepReturnOrder(null)}
                  className="px-4 py-2 text-xs font-medium border border-slate-300 rounded-lg cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={returnBusy || totalRetQty === 0}
                  className="px-5 py-2 text-xs font-semibold bg-orange-600 text-white rounded-lg hover:bg-orange-700 disabled:opacity-50 cursor-pointer"
                >
                  {returnBusy
                    ? 'সংরক্ষণ হচ্ছে...'
                    : isFull
                      ? `সব ফেরত নিশ্চিত (${formatBDT(payable)} আদায়)`
                      : 'আংশিক ফেরত সংরক্ষণ করুন'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {memoOrderId && (() => {
        const grp = groupCheckoutOrders(myOrders).find((g) =>
          g.orders.some((o) => o.orderId === memoOrderId)
        );
        if (!grp) return null;
        const combinedOrd = buildCombinedMemoOrder(grp);
        const firstContact = grp.orders
          .map((o) => privateContacts[o.orderId])
          .find((c) => Boolean(c));
        return (
          <OrderMemoModal
            order={combinedOrd}
            contact={firstContact}
            viewer="rider"
            onClose={() => setMemoOrderId(null)}
          />
        );
      })()}

      {chatOrder && (
        <OrderChatModal order={chatOrder} senderRole="rider" onClose={() => setChatOrder(null)} />
      )}
    </div>
  );
};
