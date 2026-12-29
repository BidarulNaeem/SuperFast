import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  FileText,
  Flag,
  Home,
  LayoutGrid,
  Link2,
  List,
  Lock,
  MapPin,
  MessageSquare,
  Minus,
  Package,
  Phone,
  Plus,
  Search,
  ShoppingBag,
  Star,
  Store,
  Trash2,
  User as UserIcon,
  UserCheck,
  X,
} from 'lucide-react';
import {
  AppLang,
  CartItem,
  Category,
  CustomerPrivatePhoto,
  FaultType,
  HeroSlide,
  LocationNode,
  Order,
  OrderOtpSecret,
  PaymentMethod,
  PlatformSettings,
  Product,
  ProductVariant,
  PublicRiderDispatch,
  RiderReview,
  SavedAddress,
  SelectedLocationChain,
  Shop,
  ShopReview,
} from '../../types';
import { COPY, formatBDT, formatKg } from '../../lib/i18n';
import { customerDb as db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { idbGet, idbSet } from '../../lib/catalogCache';
import {
  calculateOrderPricingServer,
  calculateReturnPricingServer,
  getMinCustomAmountBDT,
  isCrossUnionDelivery,
  PricingBreakdown,
  ReturnPricingBreakdown,
} from '../../lib/pricing';
import { generateDeliveryOtp } from '../../lib/geo';
import {
  getLocationLabel,
  resolveLocationChain,
  resolveUnionLocationChain,
} from '../../lib/locations';
import {
  buildCombinedMemoOrder,
  getGroupOverallStatus,
  groupOrdersByCheckout,
  isGroupOngoing,
  isGroupReturned,
} from '../../lib/orderGroups';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../Toast';
import { SafeImage } from '../SafeImage';
import { OrderCountdown } from '../OrderCountdown';
import { OrderChatModal } from '../OrderChatModal';
import { SearchableLocationSelect } from '../SearchableLocationSelect';
import { CustomerProfileEditor } from './CustomerProfileEditor';
import { ShopReviewsSection } from './ShopReviewsSection';
import { CatalogViewMode, ShopProductGrid } from './ShopProductGrid';
import { CustomAmountModal } from './CustomAmountModal';
import { ProductDetailModal } from './ProductDetailModal';
import { RiderReviewModal } from './RiderReviewModal';
import { RiderProfileModal } from './RiderProfileModal';
import { HeroBannerSlider } from './HeroBannerSlider';
import { OrderMemoModal } from '../OrderMemoModal';
import { isMemoAvailableForOrder } from '../../lib/memoExport';
import {
  calculateAmountPurchase,
  formatMeasureQuantity,
  formatProductPackLabel,
  getCartItemKey,
  getCartLineTotal,
  getCartLineUnitPrice,
  getMinOrderQty,
  getOrderQtyStep,
  requiresEvenOrderQty,
  resolveProductForVariant,
} from '../../lib/units';

interface CustomerPortalProps {
  lang: AppLang;
  locations: LocationNode[];
  categories?: Category[];
  selectedLocation: SelectedLocationChain;
  shops: Shop[];
  products: Product[];
  heroSlides?: HeroSlide[];
  publicRiders: PublicRiderDispatch[];
  settings: PlatformSettings;
  onChangeLocation: (chain: SelectedLocationChain) => void;
  onResetLocation: () => void;
  cartOpen: boolean;
  setCartOpen: (open: boolean) => void;
  cart: CartItem[];
  setCart: React.Dispatch<React.SetStateAction<CartItem[]>>;
  activeTab: 'browse' | 'orders' | 'account';
  setActiveTab: (tab: 'browse' | 'orders' | 'account') => void;
}

export const CustomerPortal: React.FC<CustomerPortalProps> = ({
  lang,
  locations,
  categories = [],
  selectedLocation,
  shops,
  products,
  heroSlides = [],
  publicRiders,
  settings,
  onChangeLocation,
  onResetLocation,
  cartOpen,
  setCartOpen,
  cart,
  setCart,
  activeTab,
  setActiveTab,
}) => {
  const t = COPY[lang];
  const { user, profile, authReady, setProfileState } = useAuth();
  const { notify } = useToast();

  const [selectedShop, setSelectedShop] = useState<Shop | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [sortBy, setSortBy] = useState<'popular' | 'price_asc' | 'price_desc'>('popular');
  const [viewMode, setViewMode] = useState<CatalogViewMode>('grid');

  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [deliveryAddress, setDeliveryAddress] = useState(profile?.residentialAddress || '');
  const [deliveryInstructions, setDeliveryInstructions] = useState('');
  const [customerPhone, setCustomerPhone] = useState(profile?.phone || '');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cod');
  const [pricingMap, setPricingMap] = useState<Record<string, PricingBreakdown>>({});
  const [combinedPricing, setCombinedPricing] = useState<PricingBreakdown | null>(null);
  const [placingOrder, setPlacingOrder] = useState(false);
  const [editingCheckoutHome, setEditingCheckoutHome] = useState(false);
  const [draftCheckoutHome, setDraftCheckoutHome] = useState<SelectedLocationChain>({
    districtId: '',
    upazilaId: '',
    unionVillageId: '',
    neighborhoodId: '',
  });
  const [savingCheckoutHome, setSavingCheckoutHome] = useState(false);

  const [orders, setOrders] = useState<Order[]>([]);
  type CustomerOrderFilter = 'all' | 'ongoing' | 'completed' | 'cancelled' | 'returned';
  const getCustomerOrderFilterFromUrl = (): CustomerOrderFilter => {
    if (typeof window === 'undefined') return 'all';
    const f = new URLSearchParams(window.location.search).get('filter');
    if (f === 'ongoing' || f === 'completed' || f === 'cancelled' || f === 'returned' || f === 'all') {
      return f;
    }
    return 'all';
  };
  const [orderHistoryFilter, setOrderHistoryFilterState] = useState<CustomerOrderFilter>(
    getCustomerOrderFilterFromUrl
  );
  const setOrderHistoryFilter = (next: CustomerOrderFilter) => {
    setOrderHistoryFilterState(next);
    if (typeof window !== 'undefined') {
      const target = next === 'all' ? '/?tab=orders' : `/?tab=orders&filter=${next}`;
      const current = `${window.location.pathname}${window.location.search}`;
      if (current !== target) {
        window.history.replaceState(null, '', target);
      }
    }
  };
  useEffect(() => {
    const onPopState = () => {
      setOrderHistoryFilterState(getCustomerOrderFilterFromUrl());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  const [orderOtps, setOrderOtps] = useState<Record<string, string>>({});
  const [addresses, setAddresses] = useState<SavedAddress[]>([]);
  const [chatOrder, setChatOrder] = useState<Order | null>(null);
  const [memoOrderId, setMemoOrderId] = useState<string | null>(null);
  const [returnOrder, setReturnOrder] = useState<Order | null>(null);
  const [returnFault, setReturnFault] = useState<FaultType>('voluntary');
  const [returnReason, setReturnReason] = useState('');
  const [returnQuantities, setReturnQuantities] = useState<Record<string, number>>({});
  const [returnPreview, setReturnPreview] = useState<ReturnPricingBreakdown | null>(null);
  const [returnCalcError, setReturnCalcError] = useState('');
  const [returnSubmitting, setReturnSubmitting] = useState(false);
  const [newAddressLabel, setNewAddressLabel] = useState('Home');
  const [newAddressStreet, setNewAddressStreet] = useState('');
  const [switchLoc, setSwitchLoc] = useState<SelectedLocationChain>(selectedLocation);
  const [changeLocModalOpen, setChangeLocModalOpen] = useState(false);
  const [changeLocStep, setChangeLocStep] = useState<'confirm' | 'pick'>('confirm');
  const [privatePhotos, setPrivatePhotos] = useState<{
    house?: string;
    road1?: string;
    road2?: string;
  }>({});
  const [shopReviews, setShopReviews] = useState<ShopReview[]>([]);
  const [riderReviewsByOrder, setRiderReviewsByOrder] = useState<Record<string, RiderReview>>({});
  const [reviewRiderOrder, setReviewRiderOrder] = useState<Order | null>(null);
  const [profileRiderState, setProfileRiderState] = useState<{
    order: Order;
    tab: 'history' | 'reviews' | 'report';
  } | null>(null);
  const [shopCategoryFilter, setShopCategoryFilter] = useState('All');
  const [shopSearchTerm, setShopSearchTerm] = useState('');
  const [customAmountProduct, setCustomAmountProduct] = useState<Product | null>(null);
  const [detailProduct, setDetailProduct] = useState<Product | null>(null);
  const [closedShopNoticeCat, setClosedShopNoticeCat] = useState<string | null>(null);
  const [copiedShopId, setCopiedShopId] = useState<string | null>(null);
  const shopsSectionRef = useRef<HTMLElement | null>(null);
  const shopTopRef = useRef<HTMLElement | null>(null);
  const prevLeafLocRef = useRef<string>(selectedLocation.neighborhoodId);

  const buildShopShareUrl = (shopId: string) =>
    `${window.location.origin}/shop/${encodeURIComponent(shopId)}`;

  const syncBrowseUrl = (shopId: string | null, productId: string | null) => {
    if (typeof window === 'undefined') return;
    let targetPath = '/';
    if (productId) {
      targetPath = `/product/${encodeURIComponent(productId)}`;
    } else if (shopId) {
      targetPath = `/shop/${encodeURIComponent(shopId)}`;
    }
    const current = `${window.location.pathname}${window.location.search}`;
    if (current !== targetPath) {
      window.history.pushState(null, '', targetPath);
    }
  };

  const handleCopyShopLink = async (shopId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const url = buildShopShareUrl(shopId);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedShopId(shopId);
      notify(lang === 'bn' ? 'দোকানের লিংক কপি হয়েছে।' : 'Shop link copied.', 'success');
      window.setTimeout(() => {
        setCopiedShopId((prev) => (prev === shopId ? null : prev));
      }, 2000);
    } catch {
      notify(lang === 'bn' ? 'লিংক কপি করা যায়নি।' : 'Could not copy link.', 'error');
    }
  };

  const openShop = (shop: Shop | null) => {
    setSelectedShop(shop);
    setSelectedCategory('All');
    setSearchTerm('');
    syncBrowseUrl(shop?.shopId || null, null);
    if (shop && typeof window !== 'undefined') {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
        shopTopRef.current?.scrollIntoView({ behavior: 'auto', block: 'start' });
      });
    }
  };

  useEffect(() => {
    if (!selectedShop || typeof window === 'undefined') return;
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    const raf = window.requestAnimationFrame(() => {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
      shopTopRef.current?.scrollIntoView({ behavior: 'auto', block: 'start' });
      shopTopRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [selectedShop?.shopId]);

  const openProductDetail = (prod: Product | null) => {
    setDetailProduct(prod);
    syncBrowseUrl(selectedShop?.shopId || prod?.shopId || null, prod?.productId || null);
  };

  const handleHeroCategoryClick = (targetCategory: string) => {
    setClosedShopNoticeCat(null);
    setShopSearchTerm('');
    setShopCategoryFilter(targetCategory || 'All');
    window.requestAnimationFrame(() => {
      shopsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const leafLocationId = selectedLocation.neighborhoodId;
  const activeUpazilaId = profile?.homeLocation?.upazilaId || selectedLocation.upazilaId || '';
  const activeHomeLocation = profile?.homeLocation || null;
  const activeHomeUnionVillageId =
    activeHomeLocation?.unionVillageId || selectedLocation.unionVillageId || '';
  const locationLabel = useMemo(
    () =>
      activeHomeLocation?.unionVillageId
        ? getLocationLabel(activeHomeLocation, locations, lang)
        : getLocationLabel(selectedLocation, locations, lang),
    [activeHomeLocation, selectedLocation, locations, lang]
  );

  // Pre-fill saved residential / saved address and phone cleanly (without fighting manual edits while typing)
  useEffect(() => {
    const matchingSaved =
      addresses.find((a) => a.locationId === leafLocationId && a.street.trim()) ||
      addresses.find((a) => a.street.trim());
    const fallbackAddress = (profile?.residentialAddress || matchingSaved?.street || '').trim();
    if (fallbackAddress) {
      setDeliveryAddress((prev) => (prev.trim() ? prev : fallbackAddress));
    }
    const fallbackPhone = (profile?.phone || '').trim();
    if (fallbackPhone) {
      setCustomerPhone((prev) => (prev.trim() ? prev : fallbackPhone));
    }
  }, [profile?.residentialAddress, profile?.phone, addresses, leafLocationId, checkoutOpen]);

  // Load customer's own private road side verification photos (cached in high-quota IndexedDB so 260 KB base64 images never re-download on every open!)
  useEffect(() => {
    if (!authReady || !user || (!profile?.hasRoadSidePhoto1 && !profile?.hasRoadSidePhoto2)) {
      setPrivatePhotos({});
      return;
    }
    const idbKey = `customer_road_photos_v1_${user.uid}`;
    let active = true;
    const loadPrivatePhotos = async () => {
      try {
        const cached = await idbGet<{ road1?: string; road2?: string }>(idbKey);
        if (!active) return;
        if (cached && (cached.road1 || cached.road2)) {
          setPrivatePhotos({ road1: cached.road1, road2: cached.road2 });
          if (cached.road1 && cached.road2) {
            return;
          }
        }
      } catch {
        // Ignore IDB read error
      }
      try {
        const [r1Snap, r2Snap] = await Promise.all([
          getDoc(doc(db, 'customerPrivate', user.uid, 'photos', 'road1')),
          getDoc(doc(db, 'customerPrivate', user.uid, 'photos', 'road2')),
        ]);
        if (!active) return;
        const nextPhotos = {
          road1: r1Snap.exists() ? (r1Snap.data() as CustomerPrivatePhoto).dataUrl : undefined,
          road2: r2Snap.exists() ? (r2Snap.data() as CustomerPrivatePhoto).dataUrl : undefined,
        };
        setPrivatePhotos(nextPhotos);
        if (nextPhotos.road1 || nextPhotos.road2) {
          await idbSet(idbKey, nextPhotos);
        }
      } catch {
        // Non-blocking private photo fetch
      }
    };
    void loadPrivatePhotos();
    return () => {
      active = false;
    };
  }, [authReady, user, profile?.hasRoadSidePhoto1, profile?.hasRoadSidePhoto2]);

  // Cached one-time shop reviews fetch (24 hour TTL) to save daily Firestore read quota
  useEffect(() => {
    const CACHE_KEY = 'superfast_shop_reviews_cache_v1';
    const TTL_MS = 24 * 60 * 60 * 1000;
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { ts: number; items: ShopReview[] };
        if (Array.isArray(parsed.items)) {
          setShopReviews(parsed.items);
          if (Date.now() - Number(parsed.ts || 0) < TTL_MS) return;
        }
      }
    } catch {
      // Ignore cache read error
    }
    let active = true;
    void getDocs(query(collection(db, 'shopReviews'), limit(30)))
      .then((snap) => {
        if (!active) return;
        const list = snap.docs.map((d) => d.data() as ShopReview);
        setShopReviews(list);
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), items: list }));
        } catch {
          // Ignore quota error
        }
      })
      .catch((err) => console.warn('Shop reviews fetch warning:', err instanceof Error ? err.message : err));
    return () => {
      active = false;
    };
  }, []);

  const reviewStatsByShop = useMemo(() => {
    const sums: Record<string, { total: number; count: number }> = {};
    for (const r of shopReviews) {
      if (!r.shopId || typeof r.rating !== 'number') continue;
      if (!sums[r.shopId]) sums[r.shopId] = { total: 0, count: 0 };
      sums[r.shopId].total += r.rating;
      sums[r.shopId].count += 1;
    }
    const stats: Record<string, { avg: number; count: number }> = {};
    for (const [shopId, entry] of Object.entries(sums)) {
      stats[shopId] = {
        avg: entry.count > 0 ? entry.total / entry.count : 0,
        count: entry.count,
      };
    }
    return stats;
  }, [shopReviews]);

  // Filter strictly to Admin-activated shops in the customer's upazila (fallback to leaf location for legacy docs)
  const isShopInCustomerUpazila = useMemo(
    () => (s: Shop) =>
      s.isActive &&
      s.isAvailable !== false &&
      ((Boolean(activeUpazilaId) && s.upazilaId === activeUpazilaId) ||
        s.locationId === leafLocationId),
    [activeUpazilaId, leafLocationId]
  );

  // Eligible approved riders assigned to the customer's upazila locations (or matching active shops)
  const eligibleRiders = useMemo(() => {
    const validLocIds = new Set<string>();
    if (leafLocationId) validLocIds.add(leafLocationId);
    for (const loc of locations) {
      if (loc.isActive && activeUpazilaId && loc.upazilaId === activeUpazilaId) {
        validLocIds.add(loc.locationId);
      }
    }
    for (const s of shops) {
      if (isShopInCustomerUpazila(s) && s.locationId) {
        validLocIds.add(s.locationId);
      }
    }
    return publicRiders.filter(
      (r) =>
        r.approvalStatus === 'approved' &&
        Array.isArray(r.assignedLocationIds) &&
        r.assignedLocationIds.some((id) => validLocIds.has(id))
    );
  }, [publicRiders, locations, shops, activeUpazilaId, leafLocationId, isShopInCustomerUpazila]);

  // Flag unavailable cart items (never silently discard) when upazila changes or shops deactivate
  const invalidCartProductIds = useMemo(() => {
    const invalid = new Set<string>();
    for (const item of cart) {
      const liveShop = shops.find((s) => s.shopId === item.shop.shopId);
      const liveProd = products.find((p) => p.productId === item.product.productId);
      if (
        !liveShop ||
        !isShopInCustomerUpazila(liveShop) ||
        !liveProd ||
        !liveProd.isActive
      ) {
        invalid.add(item.product.productId);
      }
    }
    return invalid;
  }, [cart, shops, products, isShopInCustomerUpazila]);

  const hasInvalidCartItems = invalidCartProductIds.size > 0;

  useEffect(() => {
    const nextScopeKey = activeUpazilaId || leafLocationId;
    if (prevLeafLocRef.current !== nextScopeKey) {
      prevLeafLocRef.current = nextScopeKey;
      setSelectedShop(null);
      setSelectedCategory('All');
    }
    setSwitchLoc(selectedLocation);
  }, [selectedLocation, leafLocationId, activeUpazilaId]);

  // Sync deep links (/shop/:shopId and /product/:productId) and browser back/forward
  useEffect(() => {
    const applyRouteFromUrl = () => {
      const path = window.location.pathname;
      const params = new URLSearchParams(window.location.search);
      const shopMatch = path.match(/^\/shop\/([^/]+)/i);
      const productMatch = path.match(/^\/product\/([^/]+)/i);
      const shopIdParam = shopMatch ? decodeURIComponent(shopMatch[1]) : params.get('shop');
      const productIdParam = productMatch ? decodeURIComponent(productMatch[1]) : params.get('product');

      if (productIdParam) {
        const matchedProduct = products.find((p) => p.productId === productIdParam && p.isActive);
        if (matchedProduct) {
          const matchedShop = shops.find((s) => s.shopId === matchedProduct.shopId && s.isActive);
          if (matchedShop) {
            setSelectedShop(matchedShop);
          }
          setDetailProduct(matchedProduct);
          return;
        }
      }
      if (shopIdParam) {
        const matchedShop = shops.find((s) => s.shopId === shopIdParam && s.isActive);
        if (matchedShop) {
          setSelectedShop(matchedShop);
          setDetailProduct(null);
          return;
        }
      }
      if (path === '/' && !shopIdParam && !productIdParam) {
        setDetailProduct(null);
        setSelectedShop(null);
      }
    };

    applyRouteFromUrl();
    window.addEventListener('popstate', applyRouteFromUrl);
    return () => window.removeEventListener('popstate', applyRouteFromUrl);
  }, [shops, products]);

  const activeOrdersCount = useMemo(
    () =>
      orders.filter(
        (o) => !['Delivered', 'Cancelled', 'Returned', 'Refunded'].includes(o.status)
      ).length,
    [orders]
  );

  const isCustomerOrderReturned = (ord: Order) =>
    ['Return Requested', 'Return Approved', 'Returned', 'Refund Processing', 'Refunded'].includes(ord.status) ||
    ord.returnType === 'partial' ||
    ord.returnType === 'full';
  const isCustomerOrderOngoing = (ord: Order) =>
    ['Pending', 'Confirmed', 'Accepted', 'Shopping / Preparing', 'Picked Up', 'On The Way'].includes(ord.status);

  const groupedCustomerOrders = useMemo(() => groupOrdersByCheckout(orders), [orders]);

  const orderFilterCounts = useMemo(
    () => ({
      all: groupedCustomerOrders.length,
      ongoing: groupedCustomerOrders.filter(isGroupOngoing).length,
      completed: groupedCustomerOrders.filter((g) => getGroupOverallStatus(g) === 'Delivered').length,
      cancelled: groupedCustomerOrders.filter((g) => getGroupOverallStatus(g) === 'Cancelled').length,
      returned: groupedCustomerOrders.filter(isGroupReturned).length,
    }),
    [groupedCustomerOrders]
  );

  const filteredCustomerOrderGroups = useMemo(
    () =>
      groupedCustomerOrders.filter((group) => {
        const overallStatus = getGroupOverallStatus(group);
        if (orderHistoryFilter === 'ongoing') return isGroupOngoing(group);
        if (orderHistoryFilter === 'completed') return overallStatus === 'Delivered';
        if (orderHistoryFilter === 'cancelled') return overallStatus === 'Cancelled';
        if (orderHistoryFilter === 'returned') return isGroupReturned(group);
        return true;
      }),
    [groupedCustomerOrders, orderHistoryFilter]
  );

  // Active shops across the customer's entire upazila; same village/union shops are ranked first
  const locationShops = useMemo(() => {
    const matching = shops.filter(isShopInCustomerUpazila);
    return [...matching].sort((a, b) => {
      const aHome = Boolean(activeHomeUnionVillageId && a.unionVillageId === activeHomeUnionVillageId);
      const bHome = Boolean(activeHomeUnionVillageId && b.unionVillageId === activeHomeUnionVillageId);
      if (aHome !== bHome) return aHome ? -1 : 1;
      return 0;
    });
  }, [shops, isShopInCustomerUpazila, activeHomeUnionVillageId]);

  const locationShopIds = useMemo(() => new Set(locationShops.map((s) => s.shopId)), [locationShops]);

  const categoryLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    categories.forEach((c) => {
      if (c.name) {
        map.set(c.name, lang === 'bn' ? c.nameBn || c.name : c.name);
      }
    });
    return map;
  }, [categories, lang]);

  const formatCategoryLabel = (cat: string) => categoryLabelMap.get(cat) || cat;

  const shopCategories = useMemo(() => {
    const set = new Set<string>();
    locationShops.forEach((s) => {
      if (s.category) set.add(s.category);
    });
    return ['All', ...Array.from(set)];
  }, [locationShops]);

  const filteredLocationShops = useMemo(() => {
    let list = locationShops;
    if (shopCategoryFilter !== 'All') {
      list = list.filter((s) => s.category === shopCategoryFilter);
    }
    if (shopSearchTerm.trim()) {
      const q = shopSearchTerm.toLowerCase();
      list = list.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          (s.nameBn || '').toLowerCase().includes(q) ||
          (s.ownerName || '').toLowerCase().includes(q) ||
          s.category.toLowerCase().includes(q) ||
          (s.address || '').toLowerCase().includes(q)
      );
    }
    return list;
  }, [locationShops, shopCategoryFilter, shopSearchTerm]);

  const sameVillageFilteredShops = useMemo(
    () =>
      activeHomeUnionVillageId
        ? filteredLocationShops.filter((s) => s.unionVillageId === activeHomeUnionVillageId)
        : filteredLocationShops,
    [filteredLocationShops, activeHomeUnionVillageId]
  );

  const otherUpazilaFilteredShops = useMemo(
    () =>
      activeHomeUnionVillageId
        ? filteredLocationShops.filter((s) => s.unionVillageId !== activeHomeUnionVillageId)
        : [],
    [filteredLocationShops, activeHomeUnionVillageId]
  );

  const isDefaultHomeBrowse = !shopSearchTerm.trim() && shopCategoryFilter === 'All';

  const groupShopsByCategory = (list: Shop[]) => {
    const map = new Map<string, Shop[]>();
    for (const shop of list) {
      const cat = shop.category || (lang === 'bn' ? 'অন্যান্য' : 'Other');
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat)!.push(shop);
    }
    return Array.from(map.entries()).map(([category, items]) => ({ category, items }));
  };

  const shopsGroupedByCategory = useMemo(
    () => groupShopsByCategory(filteredLocationShops),
    [filteredLocationShops, lang]
  );

  const sameVillageGrouped = useMemo(
    () => groupShopsByCategory(sameVillageFilteredShops),
    [sameVillageFilteredShops, lang]
  );

  const otherUpazilaGrouped = useMemo(
    () => groupShopsByCategory(otherUpazilaFilteredShops),
    [otherUpazilaFilteredShops, lang]
  );

  const locationProducts = useMemo(
    () => products.filter((p) => locationShopIds.has(p.shopId) && p.isActive),
    [products, locationShopIds]
  );

  const homeSearchQuery = shopSearchTerm.trim().toLowerCase();

  const homeSearchedProducts = useMemo(() => {
    if (!homeSearchQuery) return [];
    const shopMap = new Map(locationShops.map((s) => [s.shopId, s]));
    return locationProducts
      .filter((p) => {
        const shop = shopMap.get(p.shopId);
        if (shopCategoryFilter !== 'All' && shop?.category !== shopCategoryFilter) {
          return false;
        }
        return (
          p.name.toLowerCase().includes(homeSearchQuery) ||
          (p.nameBn || '').toLowerCase().includes(homeSearchQuery) ||
          (p.category || '').toLowerCase().includes(homeSearchQuery) ||
          (p.description || '').toLowerCase().includes(homeSearchQuery) ||
          (shop?.name || '').toLowerCase().includes(homeSearchQuery) ||
          (shop?.nameBn || '').toLowerCase().includes(homeSearchQuery)
        );
      })
      .sort((a, b) => {
        if (activeHomeUnionVillageId) {
          const shopA = shopMap.get(a.shopId);
          const shopB = shopMap.get(b.shopId);
          const aSame = shopA?.unionVillageId === activeHomeUnionVillageId ? 1 : 0;
          const bSame = shopB?.unionVillageId === activeHomeUnionVillageId ? 1 : 0;
          if (aSame !== bSame) return bSame - aSame;
        }
        return Number(b.isPopular) - Number(a.isPopular);
      });
  }, [
    homeSearchQuery,
    locationProducts,
    locationShops,
    shopCategoryFilter,
    activeHomeUnionVillageId,
  ]);

  const productCategoryList = useMemo(() => {
    const source = selectedShop
      ? locationProducts.filter((p) => p.shopId === selectedShop.shopId)
      : locationProducts;
    const set = new Set<string>();
    source.forEach((p) => set.add(p.category));
    return ['All', ...Array.from(set)];
  }, [locationProducts, selectedShop]);

  const filteredProducts = useMemo(() => {
    let list = selectedShop
      ? locationProducts.filter((p) => p.shopId === selectedShop.shopId)
      : locationProducts;
    if (selectedCategory !== 'All') {
      list = list.filter((p) => p.category === selectedCategory);
    }
    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase();
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.nameBn || '').toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
      );
    }
    if (sortBy === 'price_asc') {
      list = [...list].sort((a, b) => a.price - b.price);
    } else if (sortBy === 'price_desc') {
      list = [...list].sort((a, b) => b.price - a.price);
    } else {
      list = [...list].sort((a, b) => Number(b.isPopular) - Number(a.isPopular));
    }
    return list;
  }, [locationProducts, selectedShop, selectedCategory, searchTerm, sortBy]);

  const cartByShop = useMemo(() => {
    const groups: Record<string, { shop: Shop; items: CartItem[] }> = {};
    for (const item of cart) {
      if (!groups[item.shop.shopId]) {
        groups[item.shop.shopId] = { shop: item.shop, items: [] };
      }
      groups[item.shop.shopId].items.push(item);
    }
    return Object.values(groups);
  }, [cart]);

  const activeHomeLocationLabel = useMemo(() => {
    if (activeHomeLocation?.unionVillageId) {
      return getLocationLabel(activeHomeLocation, locations, lang);
    }
    return profile?.homeLocationLabel || getLocationLabel(selectedLocation, locations, lang) || '';
  }, [activeHomeLocation, selectedLocation, locations, lang, profile?.homeLocationLabel]);
  const activeIsCrossUnion = useMemo(
    () =>
      cartByShop.some((g) =>
        isCrossUnionDelivery(g.shop.unionVillageId, activeHomeUnionVillageId)
      ),
    [cartByShop, activeHomeUnionVillageId]
  );

  useEffect(() => {
    let active = true;
    const loadPricing = async () => {
      const next: Record<string, PricingBreakdown> = {};
      for (const group of cartByShop) {
        const shopCross = isCrossUnionDelivery(
          group.shop.unionVillageId || selectedLocation.unionVillageId,
          activeHomeUnionVillageId
        );
        next[group.shop.shopId] = await calculateOrderPricingServer(
          group.items,
          settings,
          1,
          shopCross
        );
      }
      const combined = await calculateOrderPricingServer(
        cart,
        settings,
        cartByShop.length,
        activeIsCrossUnion
      );
      if (active) {
        setPricingMap(next);
        setCombinedPricing(combined);
      }
    };
    if (cartByShop.length > 0) {
      void loadPricing();
    } else {
      setPricingMap({});
      setCombinedPricing(null);
    }
    return () => {
      active = false;
    };
  }, [cart, cartByShop, settings, activeIsCrossUnion, activeHomeUnionVillageId, selectedLocation.unionVillageId]);

  // Live orders listener scoped to current customer
  useEffect(() => {
    if (!authReady || !user) {
      setOrders([]);
      setOrderOtps({});
      return;
    }
    const q = query(
      collection(db, 'orders'),
      where('customerId', '==', user.uid),
      limit(150)
    );
    const applyOrders = (docs: Array<{ data: () => unknown }>) => {
      const list = docs.map((d) => d.data() as Order);
      list.sort((a, b) => b.orderId.localeCompare(a.orderId));
      setOrders(list);
    };
    const unsub = onSnapshot(
      q,
      (snap) => applyOrders(snap.docs),
      (err) => {
        console.warn('Customer orders listener error:', err);
      }
    );
    return () => {
      unsub();
    };
  }, [authReady, user]);

  const attemptedOtpIdsRef = useRef<Set<string>>(new Set());

  // Fetch isolated OTP strictly for active undelivered/unreturned orders (once per orderId)
  useEffect(() => {
    if (!authReady || !user || orders.length === 0) return;
    const OTP_ACTIVE_STATUSES = [
      'Pending',
      'Confirmed',
      'Accepted',
      'Shopping / Preparing',
      'Picked Up',
      'On The Way',
    ];
    let active = true;
    const loadOtps = async () => {
      const map: Record<string, string> = {};
      const checkoutOtpMap: Record<string, string> = {};
      for (const ord of orders) {
        if (ord.parentCheckoutId && orderOtps[ord.orderId]) {
          checkoutOtpMap[ord.parentCheckoutId] = orderOtps[ord.orderId];
        }
      }
      for (const ord of orders) {
        if (
          !OTP_ACTIVE_STATUSES.includes(ord.status) ||
          orderOtps[ord.orderId] ||
          attemptedOtpIdsRef.current.has(ord.orderId)
        ) {
          continue;
        }
        if (ord.parentCheckoutId && checkoutOtpMap[ord.parentCheckoutId]) {
          map[ord.orderId] = checkoutOtpMap[ord.parentCheckoutId];
          attemptedOtpIdsRef.current.add(ord.orderId);
          continue;
        }
        attemptedOtpIdsRef.current.add(ord.orderId);
        try {
          const snap = await getDoc(doc(db, 'orders', ord.orderId, 'security', 'otp'));
          if (snap.exists()) {
            const data = snap.data() as OrderOtpSecret;
            map[ord.orderId] = data.otp;
            if (ord.parentCheckoutId) {
              checkoutOtpMap[ord.parentCheckoutId] = data.otp;
            }
          }
        } catch {
          // Allow retry on next update if OTP fetch hit a transient error
          attemptedOtpIdsRef.current.delete(ord.orderId);
        }
      }
      if (active && Object.keys(map).length > 0) {
        setOrderOtps((prev) => ({ ...prev, ...map }));
      }
    };
    void loadOtps();
    return () => {
      active = false;
    };
  }, [authReady, user, orders, orderOtps]);

  // Cached one-time saved addresses fetch (24 hour TTL) — saves live listener reads every app open
  useEffect(() => {
    if (!authReady || !user) {
      setAddresses([]);
      return;
    }
    const cacheKey = `superfast_addresses_${user.uid}`;
    const TTL_MS = 24 * 60 * 60 * 1000;
    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { ts: number; items: SavedAddress[] };
        if (Array.isArray(parsed.items)) {
          setAddresses(parsed.items);
          if (Date.now() - Number(parsed.ts || 0) < TTL_MS) return;
        }
      }
    } catch {
      // Ignore cache error
    }
    let active = true;
    const q = query(
      collection(db, 'addresses'),
      where('customerId', '==', user.uid),
      limit(20)
    );
    void getDocs(q)
      .then((snap) => {
        if (!active) return;
        const list = snap.docs.map((d) => d.data() as SavedAddress);
        setAddresses(list);
        try {
          localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), items: list }));
        } catch {
          // Ignore storage errors
        }
      })
      .catch((err) => console.warn('Addresses fetch warning:', err instanceof Error ? err.message : err));
    return () => {
      active = false;
    };
  }, [authReady, user]);

  // Cached one-time customer rider reviews fetch (24 hour TTL) — saves up to 40 reads per app open
  useEffect(() => {
    if (!authReady || !user) {
      setRiderReviewsByOrder({});
      return;
    }
    const cacheKey = `superfast_my_rider_reviews_${user.uid}`;
    const TTL_MS = 24 * 60 * 60 * 1000;
    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { ts: number; map: Record<string, RiderReview> };
        if (parsed.map && typeof parsed.map === 'object') {
          setRiderReviewsByOrder(parsed.map);
          if (Date.now() - Number(parsed.ts || 0) < TTL_MS) return;
        }
      }
    } catch {
      // Ignore cache error
    }
    let active = true;
    const q = query(
      collection(db, 'riderReviews'),
      where('customerId', '==', user.uid),
      limit(20)
    );
    void getDocs(q)
      .then((snap) => {
        if (!active) return;
        const map: Record<string, RiderReview> = {};
        snap.docs.forEach((d) => {
          const r = d.data() as RiderReview;
          if (r.orderId) map[r.orderId] = r;
        });
        setRiderReviewsByOrder(map);
        try {
          localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), map }));
        } catch {
          // Ignore storage errors
        }
      })
      .catch((err) => console.warn('Rider reviews fetch warning:', err instanceof Error ? err.message : err));
    return () => {
      active = false;
    };
  }, [authReady, user]);

  const addToCart = (product: Product, addQty = 1, variant?: ProductVariant) => {
    const shop = locationShops.find((s) => s.shopId === product.shopId);
    if (!shop) return;
    if (!settings.multiShopCheckoutEnabled && cart.length > 0 && cart[0].shop.shopId !== shop.shopId) {
      notify(
        lang === 'bn'
          ? 'সিঙ্গেল-শপ চেকআউট মোড চালু রয়েছে। আগে কার্ট খালি করুন।'
          : 'Single-shop checkout mode is active. Clear your cart to order from another shop.',
        'error'
      );
      return;
    }
    const resolvedProduct = variant ? resolveProductForVariant(product, variant) : product;
    const itemKey = variant ? `${product.productId}__${variant.variantId}` : product.productId;
    const minQty = getMinOrderQty(product);
    const evenOnly = requiresEvenOrderQty(product);
    const normalizeEven = (n: number) => (evenOnly && n % 2 !== 0 ? n + 1 : n);
    const requestedQty = Math.max(1, Math.floor(Number(addQty) || 1));
    const alreadyInCart = cart.some((c) => getCartItemKey(c) === itemKey);
    const qtyToAdd = normalizeEven(alreadyInCart ? requestedQty : Math.max(minQty, requestedQty));
    setCart((prev) => {
      const idx = prev.findIndex((c) => getCartItemKey(c) === itemKey);
      if (idx >= 0) {
        const copy = [...prev];
        const nextTotal = normalizeEven(Math.max(minQty, copy[idx].quantity + requestedQty));
        copy[idx] = {
          ...copy[idx],
          product: resolvedProduct,
          quantity: nextTotal,
        };
        return copy;
      }
      return [
        ...prev,
        {
          product: resolvedProduct,
          shop,
          quantity: qtyToAdd,
          ...(variant ? { variantId: variant.variantId, variantLabel: variant.label } : {}),
        },
      ];
    });
    const labelName = lang === 'bn' ? product.nameBn || product.name : product.name;
    const bumpedNote =
      !alreadyInCart && qtyToAdd > requestedQty
        ? evenOnly
          ? lang === 'bn'
            ? ` (সর্বনিম্ন জোড় সংখ্যা ${qtyToAdd}টি যোগ করা হয়েছে)`
            : ` (even minimum ${qtyToAdd} added)`
          : lang === 'bn'
            ? ` (সর্বনিম্ন ${minQty}টি যোগ করা হয়েছে)`
            : ` (minimum ${minQty} added)`
        : '';
    notify(
      variant
        ? `${labelName} (${variant.label})${bumpedNote} ${lang === 'bn' ? 'কার্টে যোগ হয়েছে' : 'added to cart'}`
        : `${labelName}${bumpedNote} ${lang === 'bn' ? 'কার্টে যোগ হয়েছে' : 'added to cart'}`,
      'success'
    );
  };

  const addCustomAmountToCart = ({
    product,
    quantity,
    customAmount,
    measureLabel,
  }: {
    product: Product;
    quantity: number;
    customAmount: number;
    measureLabel: string;
  }) => {
    const shop = locationShops.find((s) => s.shopId === product.shopId);
    if (!shop) return;
    if (product.allowCustomAmount !== true) {
      notify(
        lang === 'bn'
          ? 'এই পণ্যটি টাকার পরিমাণে কেনার জন্য চালু নেই।'
          : 'This product is not enabled for custom amount ordering.',
        'error'
      );
      return;
    }
    if (!settings.multiShopCheckoutEnabled && cart.length > 0 && cart[0].shop.shopId !== shop.shopId) {
      notify(
        lang === 'bn'
          ? 'সিঙ্গেল-শপ চেকআউট মোড চালু রয়েছে। আগে কার্ট খালি করুন।'
          : 'Single-shop checkout mode is active. Clear your cart to order from another shop.',
        'error'
      );
      return;
    }
    const productMinAmount = getMinCustomAmountBDT(product);
    if (customAmount < productMinAmount) {
      notify(
        lang === 'bn'
          ? `টাকা দিয়ে কেনার ক্ষেত্রে সর্বনিম্ন ${productMinAmount} টাকা থেকে শুরু হবে।`
          : `Minimum custom purchase amount is ৳${productMinAmount}.`,
        'error'
      );
      return;
    }
    setCart((prev) => {
      const idx = prev.findIndex((c) => getCartItemKey(c) === product.productId);
      const nextItem: CartItem = { product, shop, quantity, customAmount, measureLabel };
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = nextItem;
        return copy;
      }
      return [...prev, nextItem];
    });
    notify(
      lang === 'bn'
        ? `${product.nameBn || product.name} (${measureLabel} · ${formatBDT(customAmount)}) কার্টে যোগ হয়েছে`
        : `${product.name} (${measureLabel} · ${formatBDT(customAmount)}) added to cart`,
      'success'
    );
  };

  const adjustCartCustomAmount = (cartKey: string, deltaBDT: number) => {
    setCart((prev) =>
      prev
        .map((c) => {
          if (getCartItemKey(c) !== cartKey || !c.customAmount) return c;
          const nextAmount = Math.round((c.customAmount + deltaBDT) * 100) / 100;
          if (nextAmount < getMinCustomAmountBDT(c.product)) {
            return { ...c, quantity: 0, customAmount: 0 };
          }
          const calc = calculateAmountPurchase(c.product, nextAmount, lang);
          return {
            ...c,
            quantity: calc.quantity,
            customAmount: calc.amountBDT,
            measureLabel: calc.measureLabel,
          };
        })
        .filter((c) => c.quantity > 0)
    );
  };

  const updateCartQty = (cartKey: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => {
          if (getCartItemKey(c) !== cartKey) return c;
          if (c.customAmount) {
            return delta < 0 ? { ...c, quantity: 0 } : c;
          }
          const minQty = getMinOrderQty(c.product);
          const evenOnly = requiresEvenOrderQty(c.product);
          const step = getOrderQtyStep(c.product);
          let nextQty = c.quantity + delta * step;
          if (evenOnly && nextQty > 0 && nextQty % 2 !== 0) {
            nextQty = delta > 0 ? nextQty + 1 : nextQty - 1;
          }
          if (delta < 0 && nextQty < minQty) {
            return { ...c, quantity: 0 };
          }
          return { ...c, quantity: nextQty };
        })
        .filter((c) => c.quantity > 0)
    );
  };

  const combinedSubtotal =
    combinedPricing?.subtotal ?? Object.values(pricingMap).reduce((sum, p) => sum + p.subtotal, 0);
  const combinedCrossUnionSurcharge = combinedPricing?.crossUnionSurcharge ?? 0;
  const combinedBaseDelivery =
    combinedPricing?.baseDeliveryCharge ?? combinedPricing?.deliveryCharge ?? 0;
  const combinedTax = combinedPricing?.statutoryTax ?? 0;
  const totalFinalAmount =
    combinedPricing?.finalAmount ??
    Math.round((combinedSubtotal + combinedBaseDelivery + combinedTax) * 100) / 100;

  const handleSaveCheckoutHomeLocation = async () => {
    if (!user) return;
    const homeToSave: SelectedLocationChain = {
      districtId: draftCheckoutHome.districtId,
      upazilaId: draftCheckoutHome.upazilaId,
      unionVillageId: draftCheckoutHome.unionVillageId,
      neighborhoodId: '',
    };
    const check = resolveUnionLocationChain(homeToSave, locations);
    if (!check.valid) {
      notify(
        lang === 'bn'
          ? 'অনুগ্রহ করে বাড়ির ঠিকানার ১, ২ ও ৩ নম্বর ধাপ (জেলা → উপজেলা → গ্রাম/ইউনিয়ন) নির্বাচন করুন।'
          : 'Please select District, Upazila, and Village/Union for your home location.',
        'error'
      );
      return;
    }
    const labelEn = getLocationLabel(homeToSave, locations, 'en').slice(0, 200);
    const activeNodes = locations.filter((l) => l.isActive);
    const matchingNeighborhood =
      activeNodes.find((l) => l.type === 'neighborhood' && l.parentId === homeToSave.unionVillageId) ||
      activeNodes.find((l) => l.type === 'neighborhood' && l.upazilaId === homeToSave.upazilaId);
    const syncedSelectedLocation: SelectedLocationChain = matchingNeighborhood
      ? {
          districtId: matchingNeighborhood.districtId || homeToSave.districtId,
          upazilaId: matchingNeighborhood.upazilaId || homeToSave.upazilaId,
          unionVillageId: matchingNeighborhood.unionVillageId || homeToSave.unionVillageId,
          neighborhoodId: matchingNeighborhood.locationId,
        }
      : {
          districtId: homeToSave.districtId,
          upazilaId: homeToSave.upazilaId,
          unionVillageId: homeToSave.unionVillageId,
          neighborhoodId: homeToSave.unionVillageId,
        };
    setSavingCheckoutHome(true);
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        homeLocation: homeToSave,
        homeLocationLabel: labelEn,
        selectedLocation: syncedSelectedLocation,
        locationLabel: labelEn,
        updatedAt: serverTimestamp(),
      });
      setProfileState((prev) =>
        prev
          ? {
              ...prev,
              homeLocation: homeToSave,
              homeLocationLabel: labelEn,
              selectedLocation: syncedSelectedLocation,
              locationLabel: labelEn,
            }
          : prev
      );
      setEditingCheckoutHome(false);
      notify(
        lang === 'bn'
          ? 'বাড়ির ঠিকানা আপডেট হয়েছে এবং ডেলিভারি চার্জ পুনরায় হিসাব করা হয়েছে।'
          : 'Home location updated and delivery fee recalculated.',
        'success'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
    } finally {
      setSavingCheckoutHome(false);
    }
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      notify('Please sign in with your Gmail and password to place an order.', 'error');
      return;
    }
    if (cartByShop.length === 0) {
      notify(lang === 'bn' ? 'আপনার কার্ট খালি।' : 'Your cart is empty.', 'error');
      return;
    }
    if (eligibleRiders.length === 0) {
      notify(
        lang === 'bn'
          ? 'এই লোকেশনে এখনো কোনো অনুমোদিত ডেলিভারি রাইডার নির্ধারিত নেই।'
          : 'No approved delivery rider is assigned to this location yet. Orders cannot be placed.',
        'error'
      );
      return;
    }
    if (!deliveryAddress.trim() || deliveryAddress.trim().length < 5) {
      notify(lang === 'bn' ? 'সঠিক ডেলিভারি ঠিকানা লিখুন।' : 'Enter a complete delivery address.', 'error');
      return;
    }

    if (hasInvalidCartItems) {
      notify(
        lang === 'bn'
          ? 'আপনার কার্টে নতুন লোকেশনে অনুপলব্ধ পণ্য রয়েছে। চেকআউটের আগে সেগুলো মুছে ফেলুন।'
          : 'Your cart contains items unavailable in your saved location. Remove them before checkout.',
        'error'
      );
      return;
    }

    const invalidQtyItem = cart.find((c) => {
      if (c.customAmount) return false;
      const minQty = getMinOrderQty(c.product);
      if (c.quantity < minQty) return true;
      if (requiresEvenOrderQty(c.product) && c.quantity % 2 !== 0) return true;
      return false;
    });
    if (invalidQtyItem) {
      const minQty = getMinOrderQty(invalidQtyItem.product);
      const evenOnly = requiresEvenOrderQty(invalidQtyItem.product);
      const pName =
        lang === 'bn'
          ? invalidQtyItem.product.nameBn || invalidQtyItem.product.name
          : invalidQtyItem.product.name;
      notify(
        evenOnly
          ? lang === 'bn'
            ? `"${pName}" পণ্যটি অবশ্যই জোড় সংখ্যায় (সর্বনিম্ন ${minQty}টি) অর্ডার করতে হবে।`
            : `"${pName}" must be ordered in even quantities (minimum ${minQty}).`
          : lang === 'bn'
            ? `"${pName}" পণ্যটি সর্বনিম্ন ${minQty}টি অর্ডার করতে হবে।`
            : `"${pName}" requires a minimum order of ${minQty}.`,
        'error'
      );
      return;
    }

    setPlacingOrder(true);
    const parentCheckoutId = `chk-${Date.now()}`;
    const sharedOtp = generateDeliveryOtp();
    try {
      const totalShopCount = cartByShop.length;
      const checkoutIsCrossUnion = cartByShop.some((g) =>
        isCrossUnionDelivery(g.shop.unionVillageId, activeHomeUnionVillageId)
      );
      const checkoutCombined = await calculateOrderPricingServer(
        cart,
        settings,
        totalShopCount,
        checkoutIsCrossUnion
      );
      const baseDeliveryCharge =
        checkoutCombined.baseDeliveryCharge ?? checkoutCombined.deliveryCharge;
      const baseRiderAllocation = checkoutCombined.riderAllocation;
      const checkoutCrossUnionSurcharge = checkoutCombined.crossUnionSurcharge ?? 0;
      const placedSummary: Array<{
        orderId: string;
        shopName: string;
        totalWeightKg: number;
        finalAmount: number;
      }> = [];

      for (let i = 0; i < totalShopCount; i++) {
        const group = cartByShop[i];
        // Refresh shop doc directly from Firestore so stale cart snapshots never fail validation
        let liveShop: Shop = shops.find((s) => s.shopId === group.shop.shopId) ?? group.shop;
        try {
          const freshShopSnap = await getDoc(doc(db, 'shops', group.shop.shopId));
          if (!freshShopSnap.exists()) {
            notify(
              lang === 'bn'
                ? 'এই দোকানটি আর পাওয়া যাচ্ছে না।'
                : 'This shop is no longer available.',
              'error'
            );
            setPlacingOrder(false);
            return;
          }
          liveShop = freshShopSnap.data() as Shop;
        } catch {
          // Proceed using in-memory live shop; Firestore rules enforce authoritatively on commit
        }

        if (!isShopInCustomerUpazila(liveShop)) {
          notify(
            lang === 'bn'
              ? 'এই দোকানটি বর্তমানে বন্ধ অথবা আপনার উপজেলায় সক্রিয় নয়।'
              : 'This shop is currently inactive or unavailable in your upazila.',
            'error'
          );
          setPlacingOrder(false);
          return;
        }

        const shopLocChain: SelectedLocationChain = {
          districtId: liveShop.districtId || selectedLocation.districtId,
          upazilaId: liveShop.upazilaId || selectedLocation.upazilaId,
          unionVillageId: liveShop.unionVillageId || selectedLocation.unionVillageId,
          neighborhoodId: liveShop.neighborhoodId || liveShop.locationId,
        };
        const shopChainCheck = resolveLocationChain(shopLocChain, locations);
        const shopLocationLabel =
          getLocationLabel(shopLocChain, locations, 'en') || locationLabel;

        // Send ONLY minimal metadata (never base64 shop images!) to avoid 413 payload limits
        if (shopChainCheck.valid) {
          try {
            const validationRes = await fetch('/api/location/validate-order', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                locationChain: shopChainCheck.nodes.map((n) => ({
                  locationId: n.locationId,
                  name: n.name,
                  parentId: n.parentId,
                  isActive: n.isActive,
                })),
                shop: {
                  shopId: liveShop.shopId,
                  name: liveShop.name,
                  locationId: liveShop.locationId,
                  isActive: liveShop.isActive,
                  isAvailable: liveShop.isAvailable,
                },
              }),
            });
            const contentType = validationRes.headers.get('content-type') || '';
            if (contentType.includes('application/json')) {
              const validationData = (await validationRes.json().catch(() => ({}))) as {
                valid?: boolean;
                reason?: string;
              };
              if (!validationRes.ok || validationData.valid === false) {
                notify(
                  validationData.reason ||
                    (lang === 'bn'
                      ? 'এই দোকান বা লোকেশনটি বর্তমানে সক্রিয় নয়।'
                      : 'This shop or delivery location is not eligible for checkout.'),
                  'error'
                );
                setPlacingOrder(false);
                return;
              }
            }
          } catch {
            // Non-blocking network glitch: Firestore rules authoritatively enforce shop & location on commit
          }
        }

        const shopBreakdown = await calculateOrderPricingServer(
          group.items,
          settings,
          1,
          checkoutIsCrossUnion
        );
        // Single delivery charge & platform fee charged ONCE on Order #1 of this checkout (no multi-shop surcharge).
        const orderDeliveryCharge = i === 0 ? baseDeliveryCharge : 0;
        const orderPlatformFee = i === 0 ? checkoutCombined.platformFee : 0;
        const orderRiderAllocation = i === 0 ? Math.max(0, baseRiderAllocation) : 0;
        const orderStatutoryTax = i === 0 ? checkoutCombined.statutoryTax : 0;
        const orderFinalAmount =
          Math.round((shopBreakdown.subtotal + orderDeliveryCharge + orderStatutoryTax) * 100) / 100;
        const breakdown: PricingBreakdown = {
          ...shopBreakdown,
          deliveryCharge: orderDeliveryCharge,
          riderAllocation: orderRiderAllocation,
          platformFee: orderPlatformFee,
          statutoryTax: orderStatutoryTax,
          finalAmount: orderFinalAmount,
        };
        const orderId = `ORD-${Date.now()}-${i + 1}`;
        const otp = sharedOtp;

        const timeoutMinutes = Math.max(1, Math.min(120, Number(settings.orderTimeoutMinutes) || 10));
        const expiresAtMs = Date.now() + timeoutMinutes * 60 * 1000;

        // Main order doc contains NO deliveryOtp, NO customerPhone, NO full street address
        const newOrder: Order = {
          orderId,
          parentCheckoutId,
          customerId: user.uid,
          shopId: liveShop.shopId,
          shopName: liveShop.nameBn || liveShop.name,
          shopCategory: liveShop.category || '',
          shopAddress: liveShop.address,
          districtId: liveShop.districtId || selectedLocation.districtId,
          upazilaId: liveShop.upazilaId || selectedLocation.upazilaId,
          unionVillageId: liveShop.unionVillageId || selectedLocation.unionVillageId,
          neighborhoodId: liveShop.neighborhoodId || liveShop.locationId,
          locationId: liveShop.locationId,
          locationLabel: shopLocationLabel,
          ...(activeHomeUnionVillageId ? { homeUnionVillageId: activeHomeUnionVillageId.slice(0, 64) } : {}),
          ...(activeHomeLocation?.unionVillageId
            ? { homeLocationLabel: getLocationLabel(activeHomeLocation, locations, 'en').slice(0, 200) }
            : profile?.homeLocationLabel
              ? { homeLocationLabel: profile.homeLocationLabel.slice(0, 200) }
              : {}),
          isCrossUnion: checkoutIsCrossUnion,
          crossUnionSurcharge: i === 0 ? checkoutCrossUnionSurcharge : 0,
          riderId: '',
          riderName: '',
          riderPhone: '',
          riderVehicle: '',
          ignoredByRiderIds: [],
          items: group.items.map((c) => ({
            productId: c.variantId ? `${c.product.productId}__${c.variantId}` : c.product.productId,
            name: c.variantLabel ? `${c.product.name} (${c.variantLabel})` : c.product.name,
            nameBn: c.variantLabel ? `${c.product.nameBn || c.product.name} (${c.variantLabel})` : c.product.nameBn,
            price: c.product.price,
            discountPercent: c.product.discountPercent,
            unit: c.variantLabel || c.product.unit,
            ...(c.product.unitType ? { unitType: c.product.unitType } : {}),
            ...(c.variantId ? { variantId: c.variantId } : {}),
            weightKg: c.product.weightKg,
            quantity: c.quantity,
            ...(c.customAmount && c.customAmount > 0 ? { customAmount: c.customAmount } : {}),
            ...(c.measureLabel ? { measureLabel: c.measureLabel } : {}),
            // Avoid copying large base64 data URIs into order documents (prevents 1 MiB Firestore limit)
            imageUrl: c.product.imageUrl?.startsWith('data:') ? '' : c.product.imageUrl || '',
          })),
          totalWeightKg: breakdown.totalWeightKg,
          subtotal: breakdown.subtotal,
          deliveryCharge: breakdown.deliveryCharge,
          riderAllocation: breakdown.riderAllocation,
          platformFee: breakdown.platformFee,
          statutoryTax: breakdown.statutoryTax,
          finalAmount: breakdown.finalAmount,
          paymentMethod,
          paymentStatus: paymentMethod === 'cod' ? 'pending' : 'awaiting_gateway',
          status: 'Pending',
          expiresAtMs,
          timeoutMinutes,
        };

        const batch = writeBatch(db);
        batch.set(doc(db, 'orders', orderId), {
          ...newOrder,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        // Private contact subcollection (readable ONLY by customer, currently assigned rider, or Admin)
        batch.set(doc(db, 'orders', orderId, 'private', 'contact'), {
          orderId,
          customerId: user.uid,
          customerName: (profile?.displayName || user.displayName || 'Customer').slice(0, 120),
          customerPhone: (customerPhone.trim() || profile?.phone || 'Not provided').slice(0, 30),
          deliveryAddress: deliveryAddress.trim().slice(0, 300),
          deliveryInstructions: deliveryInstructions.trim().slice(0, 300),
        });

        // Isolated OTP secret subcollection (NEVER readable by unassigned riders or included in notifications)
        batch.set(doc(db, 'orders', orderId, 'security', 'otp'), {
          orderId,
          customerId: user.uid,
          otp,
        });

        // Snapshot 2 road side location photos strictly for the currently assigned rider + Admin
        if (privatePhotos.road1 || privatePhotos.road2) {
          batch.set(doc(db, 'orders', orderId, 'private', 'deliveryPhotos'), {
            orderId,
            customerId: user.uid,
            housePhotoDataUrl: '',
            roadSidePhoto1DataUrl: privatePhotos.road1 || '',
            roadSidePhoto2DataUrl: privatePhotos.road2 || '',
          });
        }

        // Immutable charge ledger entry
        const txId = `TX-${Date.now()}-${i + 1}`;
        batch.set(doc(db, 'transactions', txId), {
          txId,
          orderId,
          type: 'order_charge',
          productSubtotal: breakdown.subtotal,
          deliveryFee: breakdown.deliveryCharge,
          platformFee: breakdown.platformFee,
          statutoryTax: breakdown.statutoryTax,
          riderEarnings: breakdown.riderAllocation,
          note: `Order placed (${paymentMethod.toUpperCase()})`,
          recordedBy: user.uid,
          createdAt: serverTimestamp(),
        });

        await batch.commit();
        placedSummary.push({
          orderId,
          shopName: liveShop.nameBn || liveShop.name,
          totalWeightKg: breakdown.totalWeightKg,
          finalAmount: breakdown.finalAmount,
        });
      }

      if (placedSummary.length > 0) {
        const primaryPlaced = placedSummary[0];
        const shopNamesLabel = Array.from(new Set(placedSummary.map((p) => p.shopName))).join(' + ');
        const isMulti = placedSummary.length > 1;
        const combinedFinal = Math.round(
          placedSummary.reduce((s, p) => s + p.finalAmount, 0) * 100
        ) / 100;
        const combinedWeight = Math.round(
          placedSummary.reduce((s, p) => s + p.totalWeightKg, 0) * 1000
        ) / 1000;
        const notifRefId = isMulti ? parentCheckoutId : primaryPlaced.orderId;

        // ONE customer confirmation notification per checkout (no duplicate notifications across shops)
        const custNotifId = `NTF-${Date.now()}-C`;
        await setDoc(doc(db, 'notifications', custNotifId), {
          notificationId: custNotifId,
          recipientId: user.uid,
          title: isMulti
            ? `Order ${notifRefId} placed (${placedSummary.length} shops)`
            : `Order ${primaryPlaced.orderId} placed`,
          body: `${shopNamesLabel} · ${formatBDT(combinedFinal)} · ${locationLabel}`,
          type: 'order_placed',
          orderId: primaryPlaced.orderId,
          isRead: false,
          createdAt: serverTimestamp(),
        }).catch((err) => console.warn('Customer confirmation notif failed:', err));

        // ONE incoming order notification per eligible rider for the whole combined checkout
        for (const r of eligibleRiders) {
          const rNotifId = `NTF-${Date.now()}-R-${r.riderId.slice(0, 6)}`;
          try {
            await setDoc(doc(db, 'notifications', rNotifId), {
              notificationId: rNotifId,
              recipientId: r.riderId,
              title: isMulti
                ? `নতুন অর্ডার এসেছে! (${placedSummary.length}টি দোকান একসাথে)`
                : `নতুন অর্ডার এসেছে! (${primaryPlaced.orderId})`,
              body: `${shopNamesLabel} · ${locationLabel} · ${formatKg(combinedWeight)}`,
              type: 'order_request',
              orderId: primaryPlaced.orderId,
              isRead: false,
              createdAt: serverTimestamp(),
            });
          } catch (notifErr) {
            console.warn('Order request notification fan-out failed:', r.riderId, notifErr);
          }
        }
      }

      // Auto-save delivery address to profile if the customer did not have a residential address saved yet
      const cleanPlacedAddr = deliveryAddress.trim().slice(0, 300);
      if (user && cleanPlacedAddr.length >= 6 && !profile?.residentialAddress?.trim()) {
        void updateDoc(doc(db, 'users', user.uid), {
          residentialAddress: cleanPlacedAddr,
          updatedAt: serverTimestamp(),
        })
          .then(() => {
            setProfileState((prev) =>
              prev ? { ...prev, residentialAddress: cleanPlacedAddr } : prev
            );
          })
          .catch((addrErr) =>
            console.warn('Could not auto-save checkout address to profile:', addrErr)
          );
      }

      setCart([]);
      setCheckoutOpen(false);
      setCartOpen(false);
      setDeliveryInstructions('');
      setActiveTab('orders');
      notify(
        lang === 'bn'
          ? 'অর্ডার নিশ্চিত হয়েছে এবং নির্ধারিত রাইডারদের জানানো হয়েছে।'
          : 'Order confirmed and eligible delivery riders notified.',
        'success'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'orders');
    } finally {
      setPlacingOrder(false);
    }
  };

  const handleCancelOrder = async (orderOrOrders: Order | Order[]) => {
    const targets = (Array.isArray(orderOrOrders) ? orderOrOrders : [orderOrOrders]).filter((o) =>
      ['Pending', 'Confirmed'].includes(o.status)
    );
    if (targets.length === 0) return;
    try {
      const batch = writeBatch(db);
      for (const target of targets) {
        batch.update(doc(db, 'orders', target.orderId), {
          status: 'Cancelled',
          cancelReason: 'Cancelled by customer before acceptance',
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      notify(
        targets.length > 1
          ? lang === 'bn'
            ? `সব ${targets.length}টি দোকানের একত্রিত অর্ডার বাতিল হয়েছে।`
            : `Combined order across ${targets.length} shops cancelled.`
          : `Order ${targets[0].orderId} cancelled. Chat history preserved.`,
        'info'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${targets[0].orderId}`);
    }
  };

  const handleAutoCancelExpiredOrder = async (orderOrOrders: Order | Order[]) => {
    const targets = (Array.isArray(orderOrOrders) ? orderOrOrders : [orderOrOrders]).filter(
      (o) => ['Pending', 'Confirmed'].includes(o.status) && !o.riderId
    );
    if (targets.length === 0) return;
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
      notify(
        lang === 'bn'
          ? targets.length > 1
            ? `একত্রিত অর্ডার সময়সীমার মধ্যে রাইডার গ্রহণ না করায় অটো ক্যানসেল হয়েছে।`
            : `অর্ডার ${targets[0].orderId} সময়সীমার মধ্যে রাইডার গ্রহণ না করায় অটো ক্যানসেল হয়েছে।`
          : `Order was auto-cancelled because no rider accepted in time.`,
        'info'
      );
    } catch {
      // Order may have just been accepted or cancelled concurrently
    }
  };

  // Live backend calculation for full/partial weight-based returns
  useEffect(() => {
    if (!returnOrder) {
      setReturnPreview(null);
      setReturnCalcError('');
      return;
    }
    let active = true;
    const anySelected = Object.values(returnQuantities).some((q) => q > 0);
    if (!anySelected) {
      setReturnPreview(null);
      setReturnCalcError('Select at least one item quantity to return.');
      return;
    }
    setReturnCalcError('');
    calculateReturnPricingServer(
      returnOrder.items,
      returnQuantities,
      returnFault,
      settings.weightTiers
    )
      .then((res) => {
        if (active) setReturnPreview(res);
      })
      .catch((err) => {
        if (active) {
          setReturnPreview(null);
          setReturnCalcError(err instanceof Error ? err.message : 'Unable to calculate return charge.');
        }
      });
    return () => {
      active = false;
    };
  }, [returnOrder, returnQuantities, returnFault, settings.weightTiers]);

  const openReturnModal = (ord: Order) => {
    const initialQty: Record<string, number> = {};
    for (const item of ord.items) {
      initialQty[item.productId] = item.quantity; // Default to full return; user can adjust per item for partial
    }
    setReturnOrder(ord);
    setReturnFault('voluntary');
    setReturnReason('');
    setReturnQuantities(initialQty);
    setReturnPreview(null);
    setReturnCalcError('');
  };

  const handleSubmitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !returnOrder || returnReason.trim().length < 3 || !returnPreview) return;
    setReturnSubmitting(true);
    setReturnCalcError('');
    const returnId = `RET-${Date.now()}`;
    try {
      // Authoritative backend validation before writing to Firestore
      const valRes = await fetch('/api/returns/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderItems: returnOrder.items,
          selectedQuantities: returnQuantities,
          faultType: returnFault,
          claimedReturnFee: returnPreview.returnFeeCharged,
          claimedReturnedWeightKg: returnPreview.returnedWeightKg,
        }),
      });
      const validated = (await valRes.json()) as {
        valid?: boolean;
        error?: string;
        isPartialReturn: boolean;
        returnedItems: ReturnPricingBreakdown['returnedItems'];
        returnedWeightKg: number;
        returnedSubtotal: number;
        tierLabel: string;
        returnFeeCharged: number;
        refundAmount: number;
      };
      if (!valRes.ok || !validated.valid) {
        setReturnCalcError(validated.error || 'Return weight/charge validation failed.');
        setReturnSubmitting(false);
        return;
      }

      await setDoc(doc(db, 'returns', returnId), {
        returnId,
        orderId: returnOrder.orderId,
        customerId: user.uid,
        shopId: returnOrder.shopId,
        faultType: returnFault,
        reason: returnReason.trim().slice(0, 500),
        isPartialReturn: validated.isPartialReturn,
        returnedItems: validated.returnedItems,
        returnedWeightKg: validated.returnedWeightKg,
        returnedSubtotal: validated.returnedSubtotal,
        returnTierLabel: validated.tierLabel,
        returnFeeCharged: validated.returnFeeCharged,
        refundAmount: validated.refundAmount,
        status: 'Return Requested',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'orders', returnOrder.orderId), {
        status: 'Return Requested',
        updatedAt: serverTimestamp(),
      });
      setReturnOrder(null);
      setReturnReason('');
      setReturnQuantities({});
      setReturnPreview(null);
      notify('Weight-based return request submitted for admin review.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `returns/${returnId}`);
    } finally {
      setReturnSubmitting(false);
    }
  };

  const handleSetDefaultAddress = async (addr: SavedAddress) => {
    if (!user || !addr.street.trim()) return;
    const cleanStreet = addr.street.trim().slice(0, 300);
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        residentialAddress: cleanStreet,
        updatedAt: serverTimestamp(),
      });
      setProfileState((prev) =>
        prev ? { ...prev, residentialAddress: cleanStreet } : prev
      );
      setDeliveryAddress(cleanStreet);
      notify(
        lang === 'bn'
          ? 'ঠিকানাটি ডিফল্ট বাসার ঠিকানা হিসেবে সেভ হয়েছে।'
          : 'Address saved as your default delivery address.',
        'success'
      );
    } catch (err) {
      console.warn('Set default address error:', err);
      notify(
        lang === 'bn'
          ? 'ঠিকানা ডিফল্ট হিসেবে সেভ করা যায়নি।'
          : 'Could not set default address.',
        'error'
      );
    }
  };

  const handleSaveAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const cleanStreet = newAddressStreet.trim().slice(0, 240);
    if (cleanStreet.length < 3) {
      notify(
        lang === 'bn'
          ? 'অনুগ্রহ করে সম্পূর্ণ ঠিকানা লিখুন (কমপক্ষে ৩ অক্ষর)।'
          : 'Please enter a full address (at least 3 characters).',
        'error'
      );
      return;
    }
    const addressId = `ADDR-${Date.now()}`;
    const newAddr: SavedAddress = {
      addressId,
      customerId: user.uid,
      label: newAddressLabel.trim().slice(0, 60) || 'Home',
      street: cleanStreet,
      districtId: selectedLocation.districtId,
      upazilaId: selectedLocation.upazilaId,
      unionVillageId: selectedLocation.unionVillageId,
      neighborhoodId: selectedLocation.neighborhoodId,
      locationId: leafLocationId,
      locationLabel,
    };
    try {
      await setDoc(doc(db, 'addresses', addressId), newAddr);
      // Also sync to users/{uid}.residentialAddress so it persists everywhere and auto-fills checkout
      const shouldSyncPrimary =
        !profile?.residentialAddress?.trim() ||
        addresses.length === 0 ||
        ['home', 'বাসা'].includes(newAddr.label.trim().toLowerCase());
      if (shouldSyncPrimary) {
        try {
          await updateDoc(doc(db, 'users', user.uid), {
            residentialAddress: cleanStreet,
            updatedAt: serverTimestamp(),
          });
          setProfileState((prev) =>
            prev ? { ...prev, residentialAddress: cleanStreet } : prev
          );
        } catch (syncErr) {
          console.warn('Profile residentialAddress sync warning:', syncErr);
        }
      }
      setAddresses((prev) => {
        const next = [newAddr, ...prev.filter((a) => a.addressId !== addressId)];
        try {
          localStorage.setItem(
            `superfast_addresses_${user.uid}`,
            JSON.stringify({ ts: Date.now(), items: next })
          );
        } catch {
          // Ignore storage errors
        }
        return next;
      });
      setDeliveryAddress(cleanStreet);
      setNewAddressStreet('');
      notify(
        lang === 'bn' ? 'ঠিকানা সফলভাবে সেভ হয়েছে।' : 'Address saved.',
        'success'
      );
    } catch (err) {
      console.warn('Save address error:', err);
      notify(
        lang === 'bn'
          ? 'ঠিকানা সেভ করা যায়নি। আবার চেষ্টা করুন।'
          : 'Could not save address. Please try again.',
        'error'
      );
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-6">

      {/* BROWSE VIEW */}
      {activeTab === 'browse' && (
        <div className="space-y-10">
          {eligibleRiders.length === 0 && (
            <div className="border border-amber-200 bg-amber-50 rounded-xl px-4 py-3 text-sm text-amber-950">
              {lang === 'bn'
                ? 'এই লোকেশনে এখনো কোনো অনুমোদিত ডেলিভারি রাইডার নির্ধারিত নেই। রাইডার যুক্ত না হওয়া পর্যন্ত অর্ডার নেওয়া বন্ধ রয়েছে।'
                : 'No approved delivery rider is assigned to this location yet. Browsing is open, and checkout unlocks once the Admin assigns a rider.'}
            </div>
          )}

          {!selectedShop && heroSlides.length > 0 && (
            <section>
              <HeroBannerSlider
                slides={heroSlides}
                locationLabel={locationLabel}
                lang={lang}
                onSelectCategory={handleHeroCategoryClick}
              />
            </section>
          )}

          {selectedShop ? (
            <>
              <section ref={shopTopRef} tabIndex={-1} className="space-y-6 scroll-mt-20 outline-none">
                <button
                  type="button"
                  onClick={() => openShop(null)}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700 hover:underline cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  {lang === 'bn' ? 'সব দোকানে ফিরে যান' : 'Back to all shops'}
                </button>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-6 border border-slate-200 rounded-xl overflow-hidden bg-white">
                  <div className="md:col-span-4 aspect-[4/3] md:aspect-auto bg-slate-100">
                    <SafeImage
                      src={selectedShop.imageUrl}
                      alt={selectedShop.nameBn || selectedShop.name}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="md:col-span-8 p-6 flex flex-col justify-center">
                    {(() => {
                      const stats = reviewStatsByShop[selectedShop.shopId];
                      const displayRating = stats && stats.count > 0 ? stats.avg.toFixed(1) : '0.0';
                      const displayCount = stats ? stats.count : 0;
                      const primaryName = selectedShop.nameBn || selectedShop.name;
                      const secondaryName =
                        selectedShop.nameBn && selectedShop.name && selectedShop.nameBn !== selectedShop.name
                          ? selectedShop.name
                          : '';
                      return (
                        <>
                          <p className="text-xs text-slate-500 mb-1 flex flex-wrap items-center gap-1.5">
                            <span>{selectedShop.category}</span>
                            <span>·</span>
                            <span>{selectedShop.etaMinutes} min</span>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1 tabular-nums font-medium text-slate-700">
                              <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                              {displayRating}
                              {displayCount > 0 && (
                                <span className="text-slate-500 font-normal">
                                  ({displayCount} {lang === 'bn' ? 'টি রিভিউ' : displayCount === 1 ? 'review' : 'reviews'})
                                </span>
                              )}
                            </span>
                          </p>
                          <h2 className="font-display text-2xl font-bold text-slate-900">
                            {primaryName}
                          </h2>
                          {secondaryName && (
                            <p className="text-xs text-slate-500 mt-0.5">{secondaryName}</p>
                          )}
                          <p className="text-sm text-slate-600 mt-2">{selectedShop.address}</p>
                          <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-700">
                            {selectedShop.ownerName && (
                              <span className="inline-flex items-center gap-1.5">
                                <UserIcon className="w-4 h-4 text-emerald-700 shrink-0" />
                                <span className="text-xs text-slate-500">
                                  {lang === 'bn' ? 'মালিক:' : 'Owner:'}
                                </span>
                                <span className="font-medium text-slate-900">
                                  {selectedShop.ownerName}
                                </span>
                              </span>
                            )}
                            {selectedShop.phone && (
                              <a
                                href={`tel:${selectedShop.phone}`}
                                className="inline-flex items-center gap-1.5 text-emerald-700 hover:underline font-medium tabular-nums"
                              >
                                <Phone className="w-4 h-4 shrink-0" />
                                <span>{selectedShop.phone}</span>
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={(e) => void handleCopyShopLink(selectedShop.shopId, e)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                            >
                              {copiedShopId === selectedShop.shopId ? (
                                <>
                                  <Check className="w-3.5 h-3.5" />
                                  {lang === 'bn' ? 'কপি হয়েছে' : 'Copied'}
                                </>
                              ) : (
                                <>
                                  <Link2 className="w-3.5 h-3.5" />
                                  {lang === 'bn' ? 'দোকানের লিংক' : 'Copy Shop Link'}
                                </>
                              )}
                            </button>
                          </div>
                          {selectedShop.openingHours && (
                            <p className="text-xs text-slate-500 mt-2">{selectedShop.openingHours}</p>
                          )}
                        </>
                      );
                    })()}
                  </div>
                </div>
              </section>

              <section className="space-y-5">
                <div className="flex flex-col gap-4 bg-slate-50/80 border border-slate-200 rounded-xl p-4">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div>
                      <h2 className="font-display text-xl font-bold text-slate-900">
                        {lang === 'bn' ? 'দোকানের পণ্যসমূহ' : 'Shop catalog'}
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        {lang === 'bn'
                          ? `মোট ${filteredProducts.length} টি পণ্য দেখাচ্ছে`
                          : `Showing ${filteredProducts.length} product${filteredProducts.length === 1 ? '' : 's'}`}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative flex-1 sm:w-56 sm:flex-initial">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={searchTerm}
                          onChange={(e) => setSearchTerm(e.target.value)}
                          placeholder={t.searchPlaceholder}
                          className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700"
                        />
                      </div>
                      <select
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value as 'popular' | 'price_asc' | 'price_desc')}
                        aria-label="Sort products"
                        className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-700"
                      >
                        <option value="popular">{lang === 'bn' ? 'জনপ্রিয়' : 'Popular'}</option>
                        <option value="price_asc">{lang === 'bn' ? 'দাম: কম থেকে বেশি' : 'Price: Low to High'}</option>
                        <option value="price_desc">{lang === 'bn' ? 'দাম: বেশি থেকে কম' : 'Price: High to Low'}</option>
                      </select>
                      <div className="inline-flex items-center p-0.5 bg-white border border-slate-300 rounded-lg shrink-0">
                        <button
                          type="button"
                          onClick={() => setViewMode('grid')}
                          className={`p-1.5 rounded-md cursor-pointer transition-colors ${
                            viewMode === 'grid'
                              ? 'bg-emerald-700 text-white'
                              : 'text-slate-500 hover:text-slate-900'
                          }`}
                          aria-label={lang === 'bn' ? 'গ্রিড ভিউ' : 'Grid view'}
                        >
                          <LayoutGrid className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setViewMode('list')}
                          className={`p-1.5 rounded-md cursor-pointer transition-colors ${
                            viewMode === 'list'
                              ? 'bg-emerald-700 text-white'
                              : 'text-slate-500 hover:text-slate-900'
                          }`}
                          aria-label={lang === 'bn' ? 'তালিকা ভিউ' : 'List view'}
                        >
                          <List className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-2 border-t border-slate-200/80">
                    {productCategoryList.map((cat) => {
                      const source = locationProducts.filter((p) => p.shopId === selectedShop.shopId);
                      const catCount =
                        cat === 'All' ? source.length : source.filter((p) => p.category === cat).length;
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setSelectedCategory(cat)}
                          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            selectedCategory === cat
                              ? 'bg-emerald-700 text-white'
                              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {cat === 'All' ? t.allCategories : formatCategoryLabel(cat)}
                          <span
                            className={`ml-1.5 tabular-nums ${
                              selectedCategory === cat ? 'text-emerald-100' : 'text-slate-400'
                            }`}
                          >
                            ({catCount})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <ShopProductGrid
                  products={filteredProducts}
                  shops={locationShops}
                  cart={cart}
                  lang={lang}
                  insideShop
                  groupByCategory={selectedCategory === 'All' && !searchTerm.trim()}
                  viewMode={viewMode}
                  onAddToCart={(prod) => addToCart(prod, 1)}
                  onUpdateCartQty={updateCartQty}
                  onOpenCustomAmount={(prod) => setCustomAmountProduct(prod)}
                  onOpenProductDetail={(prod) => openProductDetail(prod)}
                />
              </section>

              <ShopReviewsSection shop={selectedShop} lang={lang} />
            </>
          ) : (
            <section ref={shopsSectionRef} className="space-y-6 scroll-mt-20">
              {/* Shop Search + Category Filter Toolbar */}
              <div className="bg-slate-50/80 border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-xl font-bold text-slate-900 flex items-center gap-2">
                      <Store className="w-5 h-5 text-emerald-700" />
                      {lang === 'bn' ? 'আপনার এলাকার দোকানসমূহ' : t.nearbyShops}
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {homeSearchQuery
                        ? lang === 'bn'
                          ? `খোঁজার ফলাফল: ${filteredLocationShops.length} টি দোকান ও ${homeSearchedProducts.length} টি পণ্য`
                          : `Results: ${filteredLocationShops.length} shops & ${homeSearchedProducts.length} products`
                        : lang === 'bn'
                          ? `মোট ${filteredLocationShops.length} টি সক্রিয় দোকান · পণ্যের তালিকা দেখতে যেকোনো দোকানে ক্লিক করুন`
                          : `${filteredLocationShops.length} active shops · click a shop to view its products`}
                    </p>
                  </div>
                  <div className="relative sm:w-72">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={shopSearchTerm}
                      onChange={(e) => setShopSearchTerm(e.target.value)}
                      placeholder={
                        lang === 'bn'
                          ? 'দোকান বা পণ্য খুঁজুন...'
                          : 'Search shops or products...'
                      }
                      className="w-full pl-9 pr-8 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700"
                    />
                    {shopSearchTerm && (
                      <button
                        type="button"
                        onClick={() => setShopSearchTerm('')}
                        aria-label={lang === 'bn' ? 'সার্চ মুছুন' : 'Clear search'}
                        className="p-1 text-slate-400 hover:text-slate-700 rounded-md absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {shopCategories.length > 1 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-2 border-t border-slate-200/80">
                    {shopCategories.map((cat) => {
                      const count =
                        cat === 'All'
                          ? locationShops.length
                          : locationShops.filter((s) => s.category === cat).length;
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setShopCategoryFilter(cat)}
                          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            shopCategoryFilter === cat
                              ? 'bg-emerald-700 text-white'
                              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {cat === 'All' ? (lang === 'bn' ? 'সব দোকান' : 'All shops') : formatCategoryLabel(cat)}
                          <span
                            className={`ml-1.5 tabular-nums ${
                              shopCategoryFilter === cat ? 'text-emerald-100' : 'text-slate-400'
                            }`}
                          >
                            ({count})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {closedShopNoticeCat && shopCategoryFilter === closedShopNoticeCat && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900">
                  <p>
                    {lang === 'bn'
                      ? `শুধুমাত্র "${formatCategoryLabel(closedShopNoticeCat)}" ক্যাটাগরির খোলা দোকানগুলো দেখানো হচ্ছে।`
                      : `Showing alternative shops in "${formatCategoryLabel(closedShopNoticeCat)}".`}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setClosedShopNoticeCat(null);
                      setShopCategoryFilter('All');
                    }}
                    className="font-semibold text-emerald-800 hover:underline cursor-pointer"
                  >
                    {lang === 'bn' ? 'সব ক্যাটাগরি দেখুন' : 'Show all categories'}
                  </button>
                </div>
              )}

              {(() => {
                const renderShopCard = (shop: Shop) => {
                  const stats = reviewStatsByShop[shop.shopId];
                  const displayRating = stats && stats.count > 0 ? stats.avg.toFixed(1) : '0.0';
                  const displayCount = stats ? stats.count : 0;
                  const primaryName = shop.nameBn || shop.name;
                  const prodCount = locationProducts.filter((p) => p.shopId === shop.shopId).length;
                  const isSameVillage =
                    !activeHomeUnionVillageId ||
                    !shop.unionVillageId ||
                    shop.unionVillageId === activeHomeUnionVillageId;
                  return (
                    <div
                      key={shop.shopId}
                      className="relative group border border-slate-200 rounded-xl overflow-hidden bg-white hover:border-emerald-600/60 hover:shadow-sm transition-all flex flex-col min-w-0"
                    >
                      <button
                        type="button"
                        onClick={(e) => void handleCopyShopLink(shop.shopId, e)}
                        title={lang === 'bn' ? 'দোকানের লিংক কপি করুন' : 'Copy shop link'}
                        aria-label={lang === 'bn' ? 'দোকানের লিংক কপি করুন' : 'Copy shop link'}
                        className="absolute top-2 right-2 z-10 inline-flex items-center justify-center w-7 h-7 rounded-full bg-white/90 text-slate-700 border border-slate-200 shadow-xs hover:text-emerald-700 hover:border-emerald-300 cursor-pointer"
                      >
                        {copiedShopId === shop.shopId ? (
                          <Check className="w-3.5 h-3.5 text-emerald-700" />
                        ) : (
                          <Link2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => openShop(shop)}
                        className="text-left cursor-pointer flex flex-col flex-1 min-w-0"
                      >
                        <div className="aspect-[4/3] overflow-hidden bg-slate-100 border-b border-slate-100">
                          <SafeImage
                            src={shop.imageUrl}
                            alt={primaryName}
                            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                          />
                        </div>
                        <div className="p-2.5 sm:p-4 flex-1 flex flex-col min-w-0">
                          <p className="text-[10px] sm:text-[11px] text-slate-500 flex flex-wrap items-center gap-x-1 gap-y-0.5 leading-tight">
                            <span>{shop.etaMinutes}m</span>
                            <span>·</span>
                            <span className="inline-flex items-center gap-0.5 tabular-nums text-slate-700 font-medium">
                              <Star className="w-2.5 h-2.5 sm:w-3 sm:h-3 fill-amber-400 text-amber-400 shrink-0" />
                              {displayRating}
                              {displayCount > 0 && (
                                <span className="text-slate-400 font-normal">({displayCount})</span>
                              )}
                            </span>
                            <span>·</span>
                            <span
                              className={`font-semibold tabular-nums ${
                                isSameVillage ? 'text-emerald-700' : 'text-amber-700'
                              }`}
                            >
                              {isSameVillage
                                ? lang === 'bn'
                                  ? '৳২০'
                                  : '৳20'
                                : lang === 'bn'
                                  ? '৳৬০'
                                  : '৳60'}
                            </span>
                            <span className="hidden sm:inline">·</span>
                            <span className="tabular-nums hidden sm:inline">
                              {lang === 'bn' ? `${prodCount} পণ্য` : `${prodCount} items`}
                            </span>
                          </p>
                          <h4 className="text-sm sm:text-base font-bold text-slate-900 truncate mt-1">
                            {primaryName}
                          </h4>
                          <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 truncate">{shop.address}</p>

                          {(shop.ownerName || shop.phone) && (
                            <div className="mt-2 pt-2 border-t border-slate-100 space-y-0.5 sm:space-y-1 text-[11px] sm:text-xs text-slate-600">
                              {shop.ownerName && (
                                <p className="flex items-center gap-1 sm:gap-1.5 truncate">
                                  <UserIcon className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-emerald-700 shrink-0" />
                                  <span className="truncate font-medium text-slate-800">
                                    {shop.ownerName}
                                  </span>
                                </p>
                              )}
                              {shop.phone && (
                                <p className="flex items-center gap-1 sm:gap-1.5 truncate tabular-nums">
                                  <Phone className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-emerald-700 shrink-0" />
                                  <span className="truncate font-medium text-slate-800">{shop.phone}</span>
                                </p>
                              )}
                            </div>
                          )}

                          <div className="mt-auto pt-2.5 sm:pt-3 flex items-center justify-between text-[11px] sm:text-xs font-semibold text-emerald-700">
                            <span className="truncate">{lang === 'bn' ? 'দোকান দেখুন' : 'Visit shop'}</span>
                            <ArrowRight className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 group-hover:translate-x-0.5 transition-transform" />
                          </div>
                        </div>
                      </button>
                    </div>
                  );
                };

                if (homeSearchQuery) {
                  if (filteredLocationShops.length === 0 && homeSearchedProducts.length === 0) {
                    return (
                      <div className="border border-dashed border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500">
                        {lang === 'bn'
                          ? `"${shopSearchTerm.trim()}" নামে এই উপজেলায় কোনো দোকান বা পণ্য পাওয়া যায়নি।`
                          : `No shops or products match "${shopSearchTerm.trim()}" in this upazila.`}
                      </div>
                    );
                  }
                  return (
                    <div className="space-y-8">
                      {filteredLocationShops.length > 0 && (
                        <div className="space-y-4">
                          <div className="flex items-baseline justify-between gap-3 pb-2 border-b border-slate-200">
                            <h3 className="font-display text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
                              <Store className="w-4 h-4 text-emerald-700" />
                              {lang === 'bn' ? 'মিলে যাওয়া দোকানসমূহ' : 'Matching Shops'}
                            </h3>
                            <span className="text-xs text-slate-500 tabular-nums">
                              {lang === 'bn'
                                ? `${filteredLocationShops.length} টি দোকান`
                                : `${filteredLocationShops.length} shop${filteredLocationShops.length === 1 ? '' : 's'}`}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-5">
                            {filteredLocationShops.map(renderShopCard)}
                          </div>
                        </div>
                      )}

                      {homeSearchedProducts.length > 0 && (
                        <div className="space-y-4">
                          <div className="flex items-baseline justify-between gap-3 pb-2 border-b border-slate-200">
                            <h3 className="font-display text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
                              <Package className="w-4 h-4 text-emerald-700" />
                              {lang === 'bn' ? 'মিলে যাওয়া পণ্যসমূহ' : 'Matching Products'}
                            </h3>
                            <span className="text-xs text-slate-500 tabular-nums">
                              {lang === 'bn'
                                ? `${homeSearchedProducts.length} টি পণ্য`
                                : `${homeSearchedProducts.length} item${homeSearchedProducts.length === 1 ? '' : 's'}`}
                            </span>
                          </div>
                          <ShopProductGrid
                            products={homeSearchedProducts}
                            shops={locationShops}
                            cart={cart}
                            lang={lang}
                            insideShop={false}
                            groupByCategory={false}
                            viewMode="grid"
                            onAddToCart={(prod) => addToCart(prod, 1)}
                            onUpdateCartQty={updateCartQty}
                            onOpenCustomAmount={(prod) => setCustomAmountProduct(prod)}
                            onOpenProductDetail={(prod) => openProductDetail(prod)}
                          />
                        </div>
                      )}
                    </div>
                  );
                }

                if (filteredLocationShops.length === 0) {
                  return (
                    <div className="border border-dashed border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500">
                      {lang === 'bn'
                        ? 'এই ক্যাটাগরি বা উপজেলায় কোনো সক্রিয় দোকান পাওয়া যায়নি।'
                        : 'No active shops match your current filter in this upazila.'}
                    </div>
                  );
                }

                const renderGroupedSections = (
                  groups: Array<{ category: string; items: Shop[] }>
                ) => (
                  <div className="space-y-8">
                    {groups.map(({ category, items }) => (
                      <div key={category} className="space-y-3 sm:space-y-4">
                        <div className="flex items-baseline justify-between gap-3 pb-2 border-b border-slate-200">
                          <h3 className="font-display text-base sm:text-lg font-bold text-slate-900">
                            {formatCategoryLabel(category)}
                          </h3>
                          <span className="text-xs text-slate-500 tabular-nums">
                            {lang === 'bn' ? `${items.length} টি দোকান` : `${items.length} shop${items.length === 1 ? '' : 's'}`}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-5">
                          {items.map(renderShopCard)}
                        </div>
                      </div>
                    ))}
                  </div>
                );

                if (isDefaultHomeBrowse && activeHomeUnionVillageId && otherUpazilaFilteredShops.length > 0) {
                  return (
                    <div className="space-y-10">
                      {sameVillageGrouped.length > 0 ? (
                        <div className="space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5">
                            <p className="text-sm font-bold text-emerald-950">
                              {lang === 'bn' ? 'আপনার গ্রাম/ইউনিয়নের দোকানসমূহ' : 'Shops in your village/union'}
                            </p>
                            <span className="text-xs font-semibold text-emerald-800">
                              {lang === 'bn' ? 'ডেলিভারি চার্জ ৳২০' : 'Delivery ৳20'}
                            </span>
                          </div>
                          {renderGroupedSections(sameVillageGrouped)}
                        </div>
                      ) : (
                        <div className="border border-amber-200 bg-amber-50 rounded-xl px-4 py-3 text-xs text-amber-900">
                          {lang === 'bn'
                            ? 'আপনার গ্রাম/ইউনিয়নে এখনো কোনো সক্রিয় দোকান নেই। নিচে এই উপজেলার অন্যান্য গ্রামের দোকান দেখানো হচ্ছে (ডেলিভারি চার্জ ৳৬০)।'
                            : 'No active shops in your village/union yet. Showing other shops in your upazila (delivery ৳60).'}
                        </div>
                      )}

                      <div className="space-y-4 pt-2 border-t border-slate-200">
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-100 border border-slate-200 rounded-xl px-4 py-2.5">
                          <p className="text-sm font-bold text-slate-900">
                            {lang === 'bn' ? 'এই উপজেলার অন্যান্য গ্রামের দোকান' : 'Other shops in your upazila'}
                          </p>
                          <span className="text-xs font-semibold text-amber-800">
                            {lang === 'bn' ? 'ডেলিভারি চার্জ ৳৬০' : 'Delivery ৳60'}
                          </span>
                        </div>
                        {renderGroupedSections(otherUpazilaGrouped)}
                      </div>
                    </div>
                  );
                }

                return renderGroupedSections(shopsGroupedByCategory);
              })()}
            </section>
          )}
        </div>
      )}

      {/* ORDERS TAB */}
      {activeTab === 'orders' && (
        <section className="space-y-4">
          <button
            type="button"
            onClick={() => setActiveTab('browse')}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700 hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            {lang === 'bn' ? 'সব দোকানে ফিরে যান' : 'Back to shops'}
          </button>
          {!user ? (
            <div className="border border-slate-200 rounded-xl p-10 text-center">
              <p className="text-sm text-slate-600">
                {lang === 'bn' ? 'অর্ডার দেখতে সাইন ইন করুন।' : 'Sign in with your Gmail and password to track your orders.'}
              </p>
            </div>
          ) : orders.length === 0 ? (
            <div className="border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              {t.noOrders}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto w-fit max-w-full">
                {(
                  [
                    { id: 'all', label: lang === 'bn' ? `সব (${orderFilterCounts.all})` : `All (${orderFilterCounts.all})` },
                    { id: 'ongoing', label: lang === 'bn' ? `অন গোয়িং (${orderFilterCounts.ongoing})` : `Ongoing (${orderFilterCounts.ongoing})` },
                    { id: 'completed', label: lang === 'bn' ? `সম্পন্ন (${orderFilterCounts.completed})` : `Completed (${orderFilterCounts.completed})` },
                    { id: 'cancelled', label: lang === 'bn' ? `ক্যানসেল (${orderFilterCounts.cancelled})` : `Cancelled (${orderFilterCounts.cancelled})` },
                    { id: 'returned', label: lang === 'bn' ? `রিটার্ন (${orderFilterCounts.returned})` : `Returned (${orderFilterCounts.returned})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setOrderHistoryFilter(tab.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      orderHistoryFilter === tab.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              {filteredCustomerOrderGroups.length === 0 ? (
                <div className="border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
                  {lang === 'bn' ? 'এই তালিকায় কোনো অর্ডার নেই।' : 'No orders in this category.'}
                </div>
              ) : filteredCustomerOrderGroups.map((group) => {
                const ord = group.primaryOrder;
                const overallStatus = getGroupOverallStatus(group);
                const riderOrder =
                  group.orders.find((o) => Boolean(o.riderId && o.riderName)) ||
                  group.orders.find((o) => Boolean(o.riderId)) ||
                  ord;
                const chatUnlocked = Boolean(riderOrder.riderId);
                const riderReview =
                  group.orders
                    .map((o) => riderReviewsByOrder[o.orderId])
                    .find((r) => Boolean(r)) || undefined;
                const pendingOrders = group.orders.filter((o) =>
                  ['Pending', 'Confirmed'].includes(o.status)
                );
                const isWaitingForRider = pendingOrders.length > 0 && !riderOrder.riderId;
                const groupOtp =
                  group.orders
                    .map((o) => orderOtps[o.orderId])
                    .find((code) => Boolean(code)) || '';
                const totalTax = group.orders.reduce((s, o) => s + (Number(o.statutoryTax) || 0), 0);
                const cancelledWithReason = group.orders.find(
                  (o) => o.status === 'Cancelled' && o.cancelReason
                );
                const canOpenMemo = group.orders.some((o) => isMemoAvailableForOrder(o));
                const anyDelivered = group.orders.some((o) => o.status === 'Delivered');
                const anyPartialReturn = group.orders.some((o) => o.returnType === 'partial');
                const isActiveChat = isGroupOngoing(group);
                const displayRefId = group.isMultiShop
                  ? ord.parentCheckoutId || ord.orderId
                  : ord.orderId;

                return (
                  <div
                    key={group.key}
                    className={`border rounded-xl p-5 bg-white space-y-3 ${
                      group.isMultiShop ? 'border-emerald-300 ring-1 ring-emerald-50' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-xs font-mono text-slate-500">
                            {displayRefId} · {ord.locationLabel}
                          </p>
                          {group.isMultiShop && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800">
                              {lang === 'bn'
                                ? `${group.orders.length}টি দোকান একসাথে`
                                : `${group.orders.length} shops together`}
                            </span>
                          )}
                        </div>
                        <h3 className="text-base font-semibold text-slate-900 mt-0.5">
                          {group.shopNames.join(' + ')}
                        </h3>
                      </div>
                      <div className="flex flex-wrap sm:flex-col items-start sm:items-end gap-1.5">
                        <p className={`text-sm font-semibold ${overallStatus === 'Cancelled' || overallStatus === 'Returned' ? 'text-red-700' : 'text-emerald-800'}`}>
                          {overallStatus === 'Delivered'
                            ? lang === 'bn'
                              ? 'কাস্টমার ডেলিভার্ড'
                              : 'Delivered'
                            : overallStatus === 'Returned'
                              ? lang === 'bn'
                                ? 'সম্পূর্ণ ফেরত (শুধু ডেলিভারি চার্জ)'
                                : 'Returned (Delivery charge only)'
                              : overallStatus}
                        </p>
                        {anyPartialReturn && (
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-orange-50 border border-orange-200 text-orange-800">
                            {lang === 'bn' ? 'আংশিক ফেরতসহ' : 'Partial return'}
                          </span>
                        )}
                        {isWaitingForRider && group.earliestExpiresAtMs && (
                          <OrderCountdown
                            expiresAtMs={group.earliestExpiresAtMs}
                            lang={lang}
                            compact
                            onExpire={() => void handleAutoCancelExpiredOrder(pendingOrders)}
                          />
                        )}
                        {groupOtp && (
                          <p className="text-xs font-mono text-slate-600 tabular-nums">
                            Delivery OTP: <strong className="text-slate-900">{groupOtp}</strong>
                          </p>
                        )}
                      </div>
                    </div>

                    {overallStatus === 'Cancelled' && cancelledWithReason?.cancelReason && (
                      <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <p className="leading-relaxed">{cancelledWithReason.cancelReason}</p>
                        {(cancelledWithReason.cancelReason.includes('দোকান বন্ধ') ||
                          cancelledWithReason.cancelReason.toLowerCase().includes('shop closed')) && (() => {
                          const targetCat =
                            cancelledWithReason.shopCategory ||
                            shops.find((s) => s.shopId === cancelledWithReason.shopId)?.category ||
                            'All';
                          return (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedShop(null);
                                setShopSearchTerm('');
                                setShopCategoryFilter(targetCat);
                                setClosedShopNoticeCat(targetCat !== 'All' ? targetCat : null);
                                setActiveTab('browse');
                                window.scrollTo({ top: 0, behavior: 'smooth' });
                              }}
                              className="inline-flex items-center justify-center gap-1 px-3 py-1.5 bg-red-700 text-white font-semibold rounded-md hover:bg-red-800 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <Store className="w-3.5 h-3.5" />
                              {targetCat !== 'All'
                                ? lang === 'bn'
                                  ? `অন্য ${formatCategoryLabel(targetCat)} দেখুন`
                                  : `Other ${formatCategoryLabel(targetCat)}`
                                : lang === 'bn'
                                  ? 'অন্য দোকান দেখুন'
                                  : 'Browse Other Shops'}
                            </button>
                          );
                        })()}
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 py-1 text-sm">
                      <div>
                        <p className="text-xs text-slate-500 mb-1">
                          {lang === 'bn'
                            ? `পণ্যসমূহ (${group.totalItemsCount})`
                            : `Items (${group.totalItemsCount})`}
                        </p>
                        {group.isMultiShop ? (
                          <div className="space-y-2">
                            {group.orders.map((subOrd) => (
                              <div key={subOrd.orderId} className="text-xs text-slate-700">
                                <p className="font-semibold text-emerald-800 flex items-center justify-between gap-2">
                                  <span className="truncate">{subOrd.shopName}</span>
                                  <span className="font-mono text-slate-600 shrink-0 tabular-nums">
                                    {formatBDT(subOrd.subtotal)}
                                  </span>
                                </p>
                                <ul className="space-y-0.5 pl-2 border-l-2 border-emerald-100 mt-0.5">
                                  {subOrd.items.map((it) => (
                                    <li key={`${subOrd.orderId}-${it.productId}`}>
                                      {lang === 'bn' ? it.nameBn || it.name : it.name}{' '}
                                      {it.measureLabel
                                        ? `· ${it.measureLabel}${it.customAmount ? ` (${formatBDT(it.customAmount)})` : ''}`
                                        : `· ${formatMeasureQuantity(it.quantity, it.unit, it.unitType, lang, it.weightKg)}`}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <ul className="text-xs text-slate-700 space-y-0.5">
                            {ord.items.map((it) => (
                              <li key={it.productId}>
                                {lang === 'bn' ? it.nameBn || it.name : it.name}{' '}
                                {it.measureLabel
                                  ? `· ${it.measureLabel}${it.customAmount ? ` (${formatBDT(it.customAmount)})` : ''}`
                                  : `· ${formatMeasureQuantity(it.quantity, it.unit, it.unitType, lang, it.weightKg)}`}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <div className="font-mono text-xs space-y-1 text-slate-600 tabular-nums">
                        <p>{lang === 'bn' ? 'পণ্যের দাম:' : 'Subtotal:'} {formatBDT(group.totalSubtotal)}</p>
                        <p>{lang === 'bn' ? 'ডেলিভারি চার্জ:' : 'Delivery:'} {formatBDT(group.totalDeliveryCharge)}</p>
                        {totalTax > 0 && (
                          <p>{lang === 'bn' ? 'ভ্যাট / ট্যাক্স:' : 'Tax:'} {formatBDT(totalTax)}</p>
                        )}
                        <p className="font-semibold text-slate-900 text-sm">
                          {lang === 'bn' ? 'সর্বমোট:' : 'Total:'} {formatBDT(group.totalFinalAmount)}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Delivery Rider</p>
                        {riderOrder.riderId ? (
                          <button
                            type="button"
                            onClick={() => setProfileRiderState({ order: riderOrder, tab: 'history' })}
                            className="text-left group mt-0.5 cursor-pointer"
                          >
                            <p className="text-slate-900 font-semibold group-hover:text-emerald-700 group-hover:underline">
                              {riderOrder.riderName} ({riderOrder.riderVehicle})
                            </p>
                            {riderOrder.riderPhone && (
                              <p className="text-xs font-mono text-slate-600">{riderOrder.riderPhone}</p>
                            )}
                          </button>
                        ) : (
                          <p className="text-slate-800 mt-0.5">
                            {lang === 'bn' ? 'রাইডারের অপেক্ষায়...' : 'Waiting for rider acceptance'}
                          </p>
                        )}
                        {riderReview && (
                          <div className="mt-2 p-2 rounded-lg bg-amber-50 border border-amber-200 text-xs">
                            <div className="flex items-center gap-0.5">
                              {[1, 2, 3, 4, 5].map((s) => (
                                <Star
                                  key={s}
                                  className={`w-3.5 h-3.5 ${
                                    s <= riderReview.rating ? 'fill-amber-400 text-amber-400' : 'text-slate-300'
                                  }`}
                                />
                              ))}
                              <span className="ml-1 font-semibold text-amber-900">
                                {riderReview.rating}/5
                              </span>
                            </div>
                            {riderReview.comment && (
                              <p className="text-slate-700 mt-1">{riderReview.comment}</p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
                      {riderOrder.riderId && (
                        <button
                          type="button"
                          onClick={() => setProfileRiderState({ order: riderOrder, tab: 'history' })}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-100 border border-slate-200 text-slate-800 rounded-lg hover:bg-slate-200/70 cursor-pointer"
                        >
                          <UserCheck className="w-3.5 h-3.5 text-emerald-700" />
                          {lang === 'bn' ? 'রাইডার প্রোফাইল' : 'Rider Profile'}
                        </button>
                      )}
                      {riderOrder.riderId && (
                        <button
                          type="button"
                          onClick={() => setProfileRiderState({ order: riderOrder, tab: 'report' })}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-red-200 text-red-700 rounded-lg hover:bg-red-50 cursor-pointer"
                        >
                          <Flag className="w-3.5 h-3.5" />
                          {lang === 'bn' ? 'রিপোর্ট' : 'Report'}
                        </button>
                      )}
                      {canOpenMemo && (
                        <button
                          type="button"
                          onClick={() => setMemoOrderId(ord.orderId)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-emerald-300 bg-emerald-50 text-emerald-800 rounded-lg hover:bg-emerald-100 cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          {lang === 'bn' ? 'মেমো / ডাউনলোড' : 'Memo / Print'}
                        </button>
                      )}
                      {chatUnlocked && (
                        <button
                          type="button"
                          onClick={() => setChatOrder(riderOrder)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          {isActiveChat ? t.chatTitle : 'View chat history'}
                        </button>
                      )}
                      {pendingOrders.length > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleCancelOrder(pendingOrders)}
                          className="px-3.5 py-2 text-xs font-medium border border-red-200 text-red-700 rounded-lg hover:bg-red-50 cursor-pointer"
                        >
                          {t.cancelOrder}
                        </button>
                      )}
                      {anyDelivered && riderOrder.riderId && (
                        <button
                          type="button"
                          onClick={() => setReviewRiderOrder(riderOrder)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-amber-50 border border-amber-300 text-amber-900 rounded-lg hover:bg-amber-100 cursor-pointer"
                        >
                          <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                          {riderReview
                            ? lang === 'bn'
                              ? 'রাইডার রিভিউ আপডেট করুন'
                              : 'Edit Rider Review'
                            : lang === 'bn'
                              ? 'রাইডারকে রেটিং দিন'
                              : 'Rate Rider'}
                        </button>
                      )}
                      {!group.isMultiShop && ord.status === 'Delivered' && (
                        <button
                          type="button"
                          onClick={() => openReturnModal(ord)}
                          className="px-3.5 py-2 text-xs font-medium border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-50 cursor-pointer"
                        >
                          {t.requestReturn}
                        </button>
                      )}
                      {group.isMultiShop &&
                        group.orders
                          .filter((o) => o.status === 'Delivered')
                          .map((subOrd) => (
                            <button
                              key={`ret-${subOrd.orderId}`}
                              type="button"
                              onClick={() => openReturnModal(subOrd)}
                              className="px-3 py-1.5 text-[11px] font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 cursor-pointer"
                            >
                              {lang === 'bn' ? `ফেরত (${subOrd.shopName})` : `Return (${subOrd.shopName})`}
                            </button>
                          ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* ACCOUNT TAB */}
      {activeTab === 'account' && (
        <section className="space-y-4">
          <button
            type="button"
            onClick={() => setActiveTab('browse')}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700 hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            {lang === 'bn' ? 'সব দোকানে ফিরে যান' : 'Back to shops'}
          </button>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 border border-slate-200 rounded-xl p-5 sm:p-6 bg-white space-y-4">
            <h2 className="text-lg font-semibold text-slate-900">
              {lang === 'bn' ? 'প্রোফাইল ও অ্যাকাউন্ট সেটিংস' : 'Customer Profile & Account Settings'}
            </h2>
            {!user ? (
              <p className="text-sm text-slate-600">Sign in to manage your profile.</p>
            ) : (
              <CustomerProfileEditor
                lang={lang}
                locations={locations}
                selectedLocation={selectedLocation}
                locationLabel={locationLabel}
                privatePhotos={privatePhotos}
                onPhotosChange={setPrivatePhotos}
                onRequestLocationChange={() => {
                  setSwitchLoc(selectedLocation);
                  setChangeLocStep('confirm');
                  setChangeLocModalOpen(true);
                }}
              />
            )}
          </div>

          <div className="border border-slate-200 rounded-xl p-6 bg-white space-y-4">
            <h2 className="text-lg font-semibold text-slate-900">{t.savedAddresses}</h2>
            {addresses.length === 0 ? (
              <p className="text-sm text-slate-500">No saved addresses yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {addresses.map((addr) => {
                  const isDefault =
                    (profile?.residentialAddress || '').trim() === addr.street.trim();
                  return (
                    <li key={addr.addressId} className="py-2.5 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <p className="font-medium text-slate-900">{addr.label}</p>
                          {isDefault && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                              {lang === 'bn' ? 'ডিফল্ট' : 'Default'}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 break-words">{addr.street}</p>
                        <p className="text-[11px] text-slate-500">{addr.locationLabel}</p>
                      </div>
                      {!isDefault && user && (
                        <button
                          type="button"
                          onClick={() => void handleSetDefaultAddress(addr)}
                          className="text-[11px] font-semibold text-emerald-700 hover:underline shrink-0 cursor-pointer"
                        >
                          {lang === 'bn' ? 'ডিফল্ট করুন' : 'Set default'}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {user && (
              <form onSubmit={handleSaveAddress} className="pt-3 border-t border-slate-200 space-y-2.5">
                <input
                  type="text"
                  value={newAddressLabel}
                  onChange={(e) => setNewAddressLabel(e.target.value)}
                  placeholder="Label (Home / Office)"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  value={newAddressStreet}
                  onChange={(e) => setNewAddressStreet(e.target.value)}
                  placeholder="House, road, flat number..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <button
                  type="submit"
                  className="px-4 py-2 bg-slate-900 text-white text-xs font-medium rounded-lg hover:bg-slate-800 cursor-pointer"
                >
                  Save address for current location
                </button>
              </form>
            )}
          </div>
          </div>
        </section>
      )}

      {/* CART DRAWER */}
      {cartOpen && (
        <div className="fixed inset-0 z-[70] bg-slate-900/35 flex justify-end">
          <div className="bg-white w-full max-w-md h-full border-l border-slate-200 flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-emerald-700" />
                {t.cart} ({cart.length})
              </h3>
              <button
                type="button"
                onClick={() => setCartOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {hasInvalidCartItems && (
                <div className="border border-red-200 bg-red-50 rounded-lg p-3 space-y-2 text-xs text-red-800">
                  <p className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    Some items in your cart are unavailable in {locationLabel}.
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      setCart((prev) => prev.filter((item) => !invalidCartProductIds.has(item.product.productId)))
                    }
                    className="px-3 py-1.5 bg-red-700 text-white font-semibold rounded-md hover:bg-red-800 cursor-pointer"
                  >
                    Remove unavailable items
                  </button>
                </div>
              )}

              {cartByShop.length === 0 ? (
                <p className="text-center text-sm text-slate-500 py-14">Your cart is empty.</p>
              ) : (
                cartByShop.map((group) => {
                  const p = pricingMap[group.shop.shopId];
                  const shopMismatch = !isShopInCustomerUpazila(group.shop);
                  return (
                    <div
                      key={group.shop.shopId}
                      className={`border-b border-slate-200 pb-4 space-y-3 ${
                        shopMismatch ? 'bg-red-50/50 p-3 rounded-lg border border-red-200' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-emerald-800">
                          {lang === 'bn' ? group.shop.nameBn || group.shop.name : group.shop.name}
                        </p>
                        {shopMismatch && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-red-100 text-red-700">
                            Unavailable in current location
                          </span>
                        )}
                      </div>
                      {group.items.map((item) => {
                        const cartKey = getCartItemKey(item);
                        const flagged = invalidCartProductIds.has(item.product.productId);
                        const isCustomAmt = Boolean(item.customAmount && item.customAmount > 0);
                        const unitRate = getCartLineUnitPrice(item);
                        const lineTotal = getCartLineTotal(item);
                        const packLabel = item.variantLabel || formatProductPackLabel(item.product, lang);
                        const itemDisplayName =
                          lang === 'bn' ? item.product.nameBn || item.product.name : item.product.name;
                        const measureText = isCustomAmt
                          ? item.measureLabel ||
                            formatMeasureQuantity(item.quantity, item.product.unit, item.product.unitType, lang, item.product.weightKg)
                          : formatMeasureQuantity(item.quantity, item.product.unit, item.product.unitType, lang, item.product.weightKg);

                        return (
                          <div
                            key={cartKey}
                            className="bg-slate-50/70 border border-slate-200/80 rounded-xl p-2.5 space-y-2"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <p className={`text-sm font-semibold leading-snug ${flagged ? 'text-red-700 line-through' : 'text-slate-900'}`}>
                                  {itemDisplayName}
                                  {item.variantLabel ? (
                                    <span className="text-emerald-800 font-medium"> ({item.variantLabel})</span>
                                  ) : null}
                                </p>
                                <p className="text-[11px] text-slate-600 font-mono tabular-nums mt-0.5">
                                  {lang === 'bn' ? 'দর:' : 'Rate:'} {formatBDT(unitRate)} / {packLabel}
                                  {!isCustomAmt && item.quantity > 1 ? ` × ${item.quantity}` : ''}
                                </p>
                                <p className="text-[11px] text-slate-500 tabular-nums">
                                  {lang === 'bn' ? 'পরিমাণ:' : 'Qty:'} {measureText}
                                </p>
                              </div>
                              <div className="text-right shrink-0">
                                <p className="text-[10px] text-slate-500 leading-none">
                                  {lang === 'bn' ? 'মোট' : 'Total'}
                                </p>
                                <p className="text-sm font-mono font-bold text-emerald-800 tabular-nums mt-0.5">
                                  {formatBDT(lineTotal)}
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70">
                              <span className="text-[10px] font-mono text-slate-500 tabular-nums">
                                {flagged
                                  ? lang === 'bn'
                                    ? 'অর্ডার করার আগে বাদ দিন'
                                    : 'Remove before checkout'
                                  : formatKg(item.product.weightKg * item.quantity)}
                              </span>
                              {isCustomAmt ? (
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => adjustCartCustomAmount(cartKey, -10)}
                                    className="px-1.5 h-7 border border-slate-300 bg-white rounded text-[10px] font-mono font-semibold hover:bg-slate-100 cursor-pointer"
                                    title="৳10 কমান"
                                  >
                                    -10
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setCustomAmountProduct(item.product)}
                                    className="px-2 h-7 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded text-[11px] font-mono font-bold cursor-pointer"
                                  >
                                    {formatBDT(item.customAmount!)}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={flagged}
                                    onClick={() => adjustCartCustomAmount(cartKey, 10)}
                                    className="px-1.5 h-7 border border-slate-300 bg-white rounded text-[10px] font-mono font-semibold hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                                    title="৳10 বাড়ান"
                                  >
                                    +10
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => updateCartQty(cartKey, -1)}
                                    className="w-7 h-7 border border-red-200 bg-white rounded flex items-center justify-center hover:bg-red-50 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5 text-red-600" />
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => updateCartQty(cartKey, -1)}
                                    className="w-7 h-7 border border-slate-300 bg-white rounded flex items-center justify-center hover:bg-slate-100 cursor-pointer"
                                  >
                                    {item.quantity <= getMinOrderQty(item.product) ? (
                                      <Trash2 className="w-3.5 h-3.5 text-red-600" />
                                    ) : (
                                      <Minus className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                  <span className="w-6 text-center text-sm font-mono font-bold tabular-nums">{item.quantity}</span>
                                  <button
                                    type="button"
                                    disabled={flagged}
                                    onClick={() => updateCartQty(cartKey, 1)}
                                    className="w-7 h-7 border border-slate-300 bg-white rounded flex items-center justify-center hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                                  >
                                    <Plus className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}

                      {p && !shopMismatch && (
                        <div className="text-xs text-slate-600 bg-slate-50 rounded-lg p-3 flex items-center justify-between font-mono tabular-nums">
                          <span>{t.subtotal}</span>
                          <span className="font-semibold text-slate-800">{formatBDT(p.subtotal)}</span>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {cartByShop.length > 0 && (
              <div className="p-5 border-t border-slate-200 bg-slate-50 space-y-3">
                <div className="text-xs text-slate-600 space-y-1.5 font-mono tabular-nums">
                  <div className="flex justify-between">
                    <span>{t.subtotal}</span>
                    <span>{formatBDT(combinedSubtotal)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>
                      {t.deliveryFee}
                      {activeHomeUnionVillageId && (
                        <span
                          className={`ml-1.5 text-[10px] font-semibold ${
                            activeIsCrossUnion ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          ({activeIsCrossUnion
                            ? lang === 'bn'
                              ? 'ভিন্ন গ্রাম/ইউনিয়ন'
                              : 'diff. union'
                            : lang === 'bn'
                              ? 'একই গ্রাম/ইউনিয়ন'
                              : 'same union'})
                        </span>
                      )}
                    </span>
                    <span>{formatBDT(combinedBaseDelivery)}</span>
                  </div>
                  {combinedCrossUnionSurcharge > 0 && (
                    <p className="text-[11px] font-sans text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                      {lang === 'bn'
                        ? 'দোকান ও বাড়ির গ্রাম/ইউনিয়ন ভিন্ন হওয়ায় ডেলিভারি চার্জ ৳৬০ প্রযোজ্য।'
                        : 'Different village/union between shop and home — delivery charge is ৳60.'}
                    </p>
                  )}
                  {combinedTax > 0 && (
                    <div className="flex justify-between">
                      <span>{t.statutoryTax} ({combinedPricing?.statutoryTaxPercent || 0}%)</span>
                      <span>{formatBDT(combinedTax)}</span>
                    </div>
                  )}
                </div>
                <div className="flex items-center justify-between text-base font-semibold text-slate-900 pt-2 border-t border-slate-200">
                  <span>{t.finalTotal}</span>
                  <span className="font-mono tabular-nums">{formatBDT(totalFinalAmount)}</span>
                </div>
                <button
                  type="button"
                  disabled={hasInvalidCartItems}
                  onClick={() => setCheckoutOpen(true)}
                  className="w-full py-3 bg-emerald-700 text-white text-sm font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  {hasInvalidCartItems ? 'Remove unavailable items to checkout' : t.checkout}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* CHECKOUT MODAL (Manual Address — No GPS / No Maps) */}
      {checkoutOpen && (
        <div className="fixed inset-0 z-[80] bg-slate-900/45 flex items-center justify-center p-4">
          <form
            onSubmit={handlePlaceOrder}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 space-y-5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">{t.checkout}</h3>
              <button
                type="button"
                onClick={() => setCheckoutOpen(false)}
                className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2.5">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <Home className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <span>
                        {lang === 'bn' ? 'বাড়ির ঠিকানা: ' : 'Home location: '}
                        <strong>
                          {activeHomeLocationLabel ||
                            (lang === 'bn' ? 'এখনো সেট করা হয়নি' : 'Not set yet')}
                        </strong>
                      </span>
                      {activeHomeUnionVillageId ? (
                        <p
                          className={`text-[11px] font-semibold mt-0.5 ${
                            activeIsCrossUnion ? 'text-amber-800' : 'text-emerald-800'
                          }`}
                        >
                          {activeIsCrossUnion
                            ? lang === 'bn'
                              ? `ভিন্ন গ্রাম/ইউনিয়ন → ডেলিভারি চার্জ ${formatBDT(combinedBaseDelivery)}`
                              : `Different village/union → Delivery charge ${formatBDT(combinedBaseDelivery)}`
                            : lang === 'bn'
                              ? `একই গ্রাম/ইউনিয়ন → ডেলিভারি চার্জ ${formatBDT(combinedBaseDelivery)}`
                              : `Same village/union → Delivery charge ${formatBDT(combinedBaseDelivery)}`}
                        </p>
                      ) : (
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {lang === 'bn'
                            ? 'সঠিক ডেলিভারি চার্জ (৳২০/৳৬০) পেতে বাড়ির ঠিকানা নির্বাচন করুন।'
                            : 'Select home location for exact delivery charge (৳20/৳60).'}
                        </p>
                      )}
                    </div>
                  </div>
                  {user && !editingCheckoutHome && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraftCheckoutHome(
                          activeHomeLocation || {
                            districtId: '',
                            upazilaId: '',
                            unionVillageId: '',
                            neighborhoodId: '',
                          }
                        );
                        setEditingCheckoutHome(true);
                      }}
                      className="text-[11px] font-semibold text-emerald-800 border border-emerald-300 bg-white hover:bg-emerald-50 rounded px-2.5 py-1 cursor-pointer shrink-0"
                    >
                      {activeHomeUnionVillageId
                        ? lang === 'bn'
                          ? 'পরিবর্তন'
                          : 'Change'
                        : lang === 'bn'
                          ? 'সেট করুন'
                          : 'Set'}
                    </button>
                  )}
                </div>

                {editingCheckoutHome && (
                  <div className="pt-2 border-t border-slate-200 space-y-2">
                    <SearchableLocationSelect
                      lang={lang}
                      locations={locations}
                      value={draftCheckoutHome}
                      onChange={setDraftCheckoutHome}
                      activeOnly
                      compact
                      hideNeighborhood
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={savingCheckoutHome}
                        onClick={() => void handleSaveCheckoutHomeLocation()}
                        className="px-3 py-1.5 bg-emerald-700 text-white text-[11px] font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                      >
                        {savingCheckoutHome
                          ? lang === 'bn'
                            ? 'সংরক্ষণ হচ্ছে...'
                            : 'Saving...'
                          : lang === 'bn'
                            ? 'সংরক্ষণ করুন'
                            : 'Save'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingCheckoutHome(false)}
                        className="px-2.5 py-1.5 border border-slate-300 text-slate-600 text-[11px] font-medium rounded-lg hover:bg-white cursor-pointer"
                      >
                        {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{t.deliveryAddress}</label>
                <input
                  type="text"
                  required
                  value={deliveryAddress}
                  onChange={(e) => setDeliveryAddress(e.target.value)}
                  placeholder="House, road, landmark, flat"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
                {(addresses.length > 0 || Boolean(profile?.residentialAddress?.trim())) && (
                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                    {profile?.residentialAddress?.trim() && (
                      <button
                        type="button"
                        onClick={() => setDeliveryAddress(profile.residentialAddress!.trim())}
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded border cursor-pointer transition-colors ${
                          deliveryAddress.trim() === profile.residentialAddress.trim()
                            ? 'bg-emerald-50 border-emerald-400 text-emerald-800'
                            : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                        }`}
                      >
                        {lang === 'bn' ? 'বাসার ঠিকানা' : 'Residential'}
                      </button>
                    )}
                    {addresses
                      .filter((a) => a.street.trim() !== (profile?.residentialAddress || '').trim())
                      .slice(0, 4)
                      .map((addr) => (
                        <button
                          key={addr.addressId}
                          type="button"
                          onClick={() => setDeliveryAddress(addr.street.trim())}
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded border cursor-pointer transition-colors ${
                            deliveryAddress.trim() === addr.street.trim()
                              ? 'bg-emerald-50 border-emerald-400 text-emerald-800'
                              : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                          }`}
                        >
                          {addr.label}
                        </button>
                      ))}
                  </div>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                <input
                  type="tel"
                  required
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="+880 17XX-XXXXXX"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{t.deliveryInstructions}</label>
              <textarea
                rows={2}
                value={deliveryInstructions}
                onChange={(e) => setDeliveryInstructions(e.target.value)}
                placeholder="Call upon arrival, leave at gate, etc."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <p className="text-xs font-medium text-slate-700 mb-2">Payment method</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {settings.paymentMethods.map((pm) => (
                  <button
                    key={pm.id}
                    type="button"
                    disabled={!pm.enabled}
                    onClick={() => setPaymentMethod(pm.id)}
                    className={`p-3 rounded-lg border text-left text-xs transition-colors ${
                      paymentMethod === pm.id
                        ? 'border-emerald-700 bg-emerald-50 text-emerald-950 font-medium'
                        : 'border-slate-200 text-slate-600'
                    } ${!pm.enabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                  >
                    {lang === 'bn' ? pm.labelBn : pm.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-200">
              <div>
                <p className="text-xs text-slate-500">{t.finalTotal}</p>
                <p className="text-xl font-bold font-mono text-slate-900 tabular-nums">
                  {formatBDT(totalFinalAmount)}
                </p>
              </div>
              <button
                type="submit"
                disabled={placingOrder || eligibleRiders.length === 0}
                className="px-6 py-3 bg-emerald-700 text-white text-sm font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
              >
                {placingOrder ? 'Placing...' : user ? t.placeOrder : t.signIn}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* RETURN REQUEST MODAL (Weight-Based Partial / Full Returns) */}
      {returnOrder && (
        <div className="fixed inset-0 z-[80] bg-slate-900/45 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSubmitReturn}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4 my-8"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">{t.requestReturn}</h3>
              <button
                type="button"
                onClick={() => setReturnOrder(null)}
                className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-600">{t.returnPolicyNote}</p>

            {/* Full vs Partial Return Item Selector */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-800">
                  Select items &amp; quantities to return
                </label>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const all: Record<string, number> = {};
                      for (const it of returnOrder.items) all[it.productId] = it.quantity;
                      setReturnQuantities(all);
                    }}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-red-50 border border-red-200 text-red-700 rounded-md hover:bg-red-100 cursor-pointer"
                  >
                    {lang === 'bn' ? 'সব পণ্য ফেরত' : 'Full order'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const none: Record<string, number> = {};
                      for (const it of returnOrder.items) none[it.productId] = 0;
                      setReturnQuantities(none);
                    }}
                    className="px-2 py-1 text-[11px] font-medium border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-48 overflow-y-auto">
                {returnOrder.items.map((item) => {
                  const qty = returnQuantities[item.productId] ?? 0;
                  const unitPrice = item.price * (1 - (item.discountPercent || 0) / 100);
                  return (
                    <div key={item.productId} className="p-2.5 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900 truncate">{item.name}</p>
                        <p className="text-[11px] text-slate-500 font-mono">
                          {formatProductPackLabel(item, lang)} ({formatKg(item.weightKg)}) · {formatBDT(unitPrice)} · Ordered: {item.quantity}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setReturnQuantities((prev) => ({
                              ...prev,
                              [item.productId]: Math.max(0, (prev[item.productId] ?? 0) - 1),
                            }))
                          }
                          className="w-6 h-6 border border-slate-300 rounded flex items-center justify-center hover:bg-slate-50 cursor-pointer"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="w-6 text-center font-mono font-semibold">{qty}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setReturnQuantities((prev) => ({
                              ...prev,
                              [item.productId]: Math.min(item.quantity, (prev[item.productId] ?? 0) + 1),
                            }))
                          }
                          className="w-6 h-6 border border-slate-300 rounded flex items-center justify-center hover:bg-slate-50 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Return reason category</label>
              <select
                value={returnFault}
                onChange={(e) => setReturnFault(e.target.value as FaultType)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="voluntary">Voluntary return (weight-based fee)</option>
                <option value="damaged_item">Damaged product (৳0 fee)</option>
                <option value="wrong_item">Wrong product sent (৳0 fee)</option>
                <option value="delivery_issue">Delivery service fault (৳0 fee)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Details</label>
              <textarea
                required
                minLength={3}
                rows={3}
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                placeholder="Describe the issue clearly..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            {returnCalcError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {returnCalcError}
              </p>
            )}

            {returnPreview && (
              <div className="text-xs font-mono bg-slate-50 border border-slate-200 p-3.5 rounded-lg space-y-1.5 tabular-nums">
                <div className="flex justify-between">
                  <span className="text-slate-600">Return type</span>
                  <span className="font-semibold text-slate-900">
                    {returnPreview.isPartialReturn ? 'Partial return' : 'Full return'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Returned weight</span>
                  <span className="font-semibold text-slate-900">
                    {formatKg(returnPreview.returnedWeightKg)} ({returnPreview.tierLabel})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Separate return delivery charge</span>
                  <span className="font-bold text-emerald-800">{formatBDT(returnPreview.returnFeeCharged)}</span>
                </div>
                <div className="flex justify-between pt-1.5 border-t border-slate-200 text-slate-900 font-semibold">
                  <span>Product refund amount (separate)</span>
                  <span>{formatBDT(returnPreview.refundAmount)}</span>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={returnSubmitting || !returnPreview || Boolean(returnCalcError)}
              className="w-full py-2.5 bg-emerald-700 text-white text-sm font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
            >
              {returnSubmitting ? 'Validating & submitting...' : 'Confirm Return Request'}
            </button>
          </form>
        </div>
      )}

      {/* CHANGE PERMANENT LOCATION CONFIRMATION MODAL */}
      {changeLocModalOpen && (
        <div className="fixed inset-0 z-[85] bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <MapPin className="w-4 h-4 text-emerald-700" />
                {changeLocStep === 'confirm'
                  ? 'Confirm Delivery Location Change'
                  : 'Select New Permanent Location'}
              </h3>
              <button
                type="button"
                onClick={() => setChangeLocModalOpen(false)}
                className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {changeLocStep === 'confirm' ? (
              <div className="space-y-4">
                <p className="text-sm text-slate-600 leading-relaxed">
                  Your current permanent delivery location is <strong>{locationLabel}</strong>. Changing it will update your account profile, refresh available shops and products, and revalidate your cart (unavailable items will be flagged and blocked from checkout).
                </p>
                <div className="flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setChangeLocModalOpen(false)}
                    className="px-4 py-2 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    Keep current location
                  </button>
                  <button
                    type="button"
                    onClick={() => setChangeLocStep('pick')}
                    className="px-4 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 cursor-pointer"
                  >
                    Yes, choose new location
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <SearchableLocationSelect
                  lang={lang}
                  locations={locations}
                  value={switchLoc}
                  onChange={setSwitchLoc}
                  activeOnly
                  compact
                  neighborhoodLabel={lang === 'bn' ? '৪. দোকানের ঠিকানা' : '4. Shop Address'}
                  neighborhoodPlaceholder={
                    lang === 'bn' ? 'দোকানের ঠিকানা নির্বাচন করুন' : 'Select shop address'
                  }
                />
                <div className="flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setChangeLocModalOpen(false)}
                    className="px-4 py-2 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!switchLoc.neighborhoodId || switchLoc.neighborhoodId === leafLocationId}
                    onClick={() => {
                      const verified = resolveLocationChain(switchLoc, locations);
                      if (!verified.valid) {
                        notify(verified.reason || 'Select an active location hierarchy.', 'error');
                        return;
                      }
                      onChangeLocation(switchLoc);
                      setChangeLocModalOpen(false);
                      notify(
                        lang === 'bn'
                          ? 'ডেলিভারি লোকেশন স্থায়ীভাবে আপডেট হয়েছে এবং কার্ট যাচাই করা হয়েছে।'
                          : 'Permanent location updated. Shops refreshed and cart revalidated.',
                        'success'
                      );
                    }}
                    className="px-4 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-40 cursor-pointer"
                  >
                    Save New Permanent Location
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {chatOrder && (
        <OrderChatModal order={chatOrder} senderRole="customer" onClose={() => setChatOrder(null)} />
      )}

      {reviewRiderOrder && (
        <RiderReviewModal
          order={reviewRiderOrder}
          existingReview={riderReviewsByOrder[reviewRiderOrder.orderId]}
          lang={lang}
          onClose={() => setReviewRiderOrder(null)}
          onSaved={(savedReview) => {
            setRiderReviewsByOrder((prev) => {
              const next = { ...prev, [savedReview.orderId]: savedReview };
              if (user) {
                try {
                  localStorage.setItem(
                    `superfast_my_rider_reviews_${user.uid}`,
                    JSON.stringify({ ts: Date.now(), map: next })
                  );
                } catch {
                  // Ignore storage errors
                }
              }
              return next;
            });
          }}
        />
      )}

      {profileRiderState && (
        <RiderProfileModal
          riderId={profileRiderState.order.riderId}
          riderName={profileRiderState.order.riderName}
          riderPhone={profileRiderState.order.riderPhone}
          riderVehicle={profileRiderState.order.riderVehicle}
          sourceOrderId={profileRiderState.order.orderId}
          publicRider={publicRiders.find((r) => r.riderId === profileRiderState.order.riderId)}
          customerOrders={orders}
          lang={lang}
          initialTab={profileRiderState.tab}
          onClose={() => setProfileRiderState(null)}
        />
      )}
      {detailProduct && (
        <ProductDetailModal
          product={detailProduct}
          lang={lang}
          onClose={() => openProductDetail(null)}
          onAddToCart={(prod, q, variant) => addToCart(prod, q, variant)}
          onOpenCustomAmount={(prod) => setCustomAmountProduct(prod)}
        />
      )}
      {customAmountProduct && (
        <CustomAmountModal
          product={customAmountProduct}
          lang={lang}
          minAmount={getMinCustomAmountBDT(customAmountProduct)}
          initialAmount={
            cart.find((c) => getCartItemKey(c) === customAmountProduct.productId)?.customAmount ||
            getMinCustomAmountBDT(customAmountProduct)
          }
          onClose={() => setCustomAmountProduct(null)}
          onConfirm={addCustomAmountToCart}
        />
      )}
      {memoOrderId && (() => {
        const group = groupedCustomerOrders.find((g) =>
          g.orders.some((o) => o.orderId === memoOrderId)
        );
        if (!group) return null;
        const combinedOrd = buildCombinedMemoOrder(group);
        return (
          <OrderMemoModal
            order={combinedOrd}
            contact={
              profile
                ? {
                    orderId: combinedOrd.orderId,
                    customerId: combinedOrd.customerId,
                    customerName: profile.displayName || '',
                    customerPhone: profile.phone || '',
                    deliveryAddress: profile.residentialAddress || combinedOrd.locationLabel || '',
                    deliveryInstructions: '',
                  }
                : null
            }
            viewer="customer"
            onClose={() => setMemoOrderId(null)}
          />
        );
      })()}
    </div>
  );
};
