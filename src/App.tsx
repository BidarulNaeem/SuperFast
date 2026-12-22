import React, { useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { Bell, ShoppingBag } from 'lucide-react';
import {
  AppLang,
  AppNotification,
  CartItem,
  Category,
  LocationNode,
  PlatformSettings,
  PortalView,
  Product,
  PublicRiderDispatch,
  SelectedLocationChain,
  Shop,
} from './types';
import { COPY } from './lib/i18n';
import { db } from './lib/firebase';
import { getLocationLabel, resolveLocationChain } from './lib/locations';
import { DEFAULT_PLATFORM_SETTINGS } from './lib/pricing';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastProvider } from './components/Toast';
import { SuperFastLogo } from './components/Logo';
import { NotificationsDrawer } from './components/NotificationsDrawer';
import { CustomerAuthOnboarding } from './components/customer/CustomerAuthOnboarding';
import { CustomerPortal } from './components/customer/CustomerPortal';
import { RiderPortal } from './components/rider/RiderPortal';
import { AdminPortal } from './components/admin/AdminPortal';

const STORAGE_LOCATION_KEY = 'superfast_selected_location_chain';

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

function SuperFastShell() {
  const { user, profile, authReady, setProfileState, signOut, updateLanguagePreference } = useAuth();
  const [lang, setLang] = useState<AppLang>(() => {
    try {
      return localStorage.getItem('superfast_lang') === 'en' ? 'en' : 'bn';
    } catch {
      return 'bn';
    }
  });
  const [portal, setPortal] = useState<PortalView>('customer');

  // Strictly Firestore-backed state (zero fake shops, riders, or customers)
  const [locations, setLocations] = useState<LocationNode[]>([]);
  const [locationsLoading, setLocationsLoading] = useState(true);
  const [categories, setCategories] = useState<Category[]>([]);
  const [shops, setShops] = useState<Shop[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [publicRiders, setPublicRiders] = useState<PublicRiderDispatch[]>([]);
  const [settings, setSettings] = useState<PlatformSettings>(DEFAULT_PLATFORM_SETTINGS);

  const [selectedLocation, setSelectedLocation] = useState<SelectedLocationChain | null>(null);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [customerTab, setCustomerTab] = useState<'browse' | 'orders' | 'account'>('browse');
  const [notifOpen, setNotifOpen] = useState(false);
  const [focusRiderOrderId, setFocusRiderOrderId] = useState<string | null>(null);

  const t = COPY[lang];

  useEffect(() => {
    let active = true;
    const loadCatalog = async () => {
      try {
        const [locSnap, catSnap, shopSnap, prodSnap, riderSnap, settingsSnap] = await Promise.all([
          getDocs(query(collection(db, 'locations'), where('isActive', '==', true), limit(300))),
          getDocs(query(collection(db, 'categories'), where('isActive', '==', true), limit(60))),
          getDocs(query(collection(db, 'shops'), where('isActive', '==', true), limit(150))),
          getDocs(query(collection(db, 'products'), where('isActive', '==', true), limit(300))),
          getDocs(
            query(
              collection(db, 'publicRiders'),
              where('approvalStatus', '==', 'approved'),
              limit(100)
            )
          ),
          getDoc(doc(db, 'platformSettings', 'global')),
        ]);
        if (!active) return;
        setLocations(locSnap.docs.map((d) => d.data() as LocationNode));
        setCategories(catSnap.docs.map((d) => d.data() as Category));
        setShops(shopSnap.docs.map((d) => d.data() as Shop));
        setProducts(prodSnap.docs.map((d) => d.data() as Product));
        setPublicRiders(riderSnap.docs.map((d) => d.data() as PublicRiderDispatch));
        if (settingsSnap.exists()) {
          setSettings(settingsSnap.data() as PlatformSettings);
        }
      } catch (err) {
        console.warn('Firestore catalog fetch error:', err);
      } finally {
        if (active) setLocationsLoading(false);
      }
    };
    void loadCatalog();
    return () => {
      active = false;
    };
  }, [portal]);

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
      const saved = JSON.parse(raw) as Array<{ productId: string; shopId: string; quantity: number }>;
      if (!Array.isArray(saved) || saved.length === 0) return;
      setCart((prev) => {
        if (prev.length > 0) return prev;
        const rebuilt: CartItem[] = [];
        for (const entry of saved) {
          const shop = shops.find((s) => s.shopId === entry.shopId);
          const product = products.find(
            (p) => p.productId === entry.productId && p.shopId === entry.shopId
          );
          if (shop && product) {
            rebuilt.push({
              shop,
              product,
              quantity: Math.max(1, Math.floor(Number(entry.quantity) || 1)),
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

  const handleSelectOrderNotification = (orderId: string, type: AppNotification['type']) => {
    if (type === 'order_request') {
      setPortal('rider');
      setFocusRiderOrderId(orderId);
      return;
    }
    setPortal('customer');
    setCustomerTab('orders');
  };

  const customerIsActive = Boolean(
    user &&
      profile &&
      profile.role === 'customer' &&
      profile.status === 'active' &&
      profile.registrationComplete &&
      isValidChainShape(profile.selectedLocation) &&
      selectedLocation
  );

  const cartCount = cart.reduce((s, c) => s + c.quantity, 0);

  return (
    <div className="min-h-screen flex flex-col bg-white text-slate-900">
      {/* Strict 3-Portal Header (Customer | Delivery | Admin) */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setPortal('customer')}
            className="cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 rounded-md"
            aria-label="SuperFast Home"
          >
            <SuperFastLogo />
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            {(
              [
                { id: 'customer', label: t.customerPortal },
                { id: 'rider', label: t.riderPortal },
                { id: 'admin', label: t.adminPortal },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setPortal(item.id)}
                className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                  portal === item.id
                    ? 'text-emerald-800 border-emerald-700'
                    : 'border-transparent hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {portal === 'customer' && customerIsActive && (
              <button
                type="button"
                onClick={() => setCartOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ShoppingBag className="w-4 h-4" />
                <span>
                  {t.cart}
                  {cartCount > 0 ? ` (${cartCount})` : ''}
                </span>
              </button>
            )}
            {user ? (
              <button
                type="button"
                onClick={() => void signOut()}
                className="px-4 py-2 text-xs font-semibold text-slate-800 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {t.signOut}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setPortal('customer')}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {t.signIn}
              </button>
            )}
          </div>
        </div>

        <div className="md:hidden border-t border-slate-100 px-3 py-2 flex items-center gap-1 overflow-x-auto no-scrollbar">
          {(
            [
              { id: 'customer', label: t.customerPortal },
              { id: 'rider', label: t.riderPortal },
              { id: 'admin', label: t.adminPortal },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setPortal(item.id)}
              className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                portal === item.id ? 'bg-emerald-700 text-white' : 'text-slate-600'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      <div className="flex-1">
        {portal === 'customer' &&
          (!authReady ? (
            <div className="max-w-lg mx-auto px-4 py-20 text-center text-sm text-slate-500">
              Loading your account...
            </div>
          ) : user && profile && profile.role !== 'customer' ? (
            <div className="max-w-lg mx-auto px-4 py-16 text-center space-y-4">
              <ShoppingBag className="w-10 h-10 text-amber-600 mx-auto" />
              <h1 className="font-display text-2xl font-bold text-slate-900">
                {lang === 'bn' ? 'আলাদা ক্রেতা অ্যাকাউন্ট প্রয়োজন' : 'Separate Customer Account Required'}
              </h1>
              <p className="text-sm text-slate-600">
                {lang === 'bn'
                  ? `আপনি বর্তমানে একটি ${profile.role === 'admin' ? 'অ্যাডমিন' : 'রাইডার'} অ্যাকাউন্টে লগইন আছেন। ক্রেতা, রাইডার এবং অ্যাডমিন অ্যাকাউন্ট সম্পূর্ণ আলাদা। ক্রেতা পোর্টালে যেতে লগআউট করে আলাদা ক্রেতা অ্যাকাউন্ট দিয়ে লগইন করুন।`
                  : `You are currently signed in with a ${profile.role} account. Customer, Rider, and Admin accounts are strictly separate. Sign out to use a dedicated Customer account.`}
              </p>
              <button
                type="button"
                onClick={() => void signOut()}
                className="px-5 py-2.5 bg-slate-900 text-white text-sm font-semibold rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                {lang === 'bn' ? 'লগআউট করুন' : 'Sign Out'}
              </button>
            </div>
          ) : !customerIsActive || !selectedLocation ? (
            <CustomerAuthOnboarding
              lang={lang}
              locations={locations}
              locationsLoading={locationsLoading}
              onCompleted={(chain) => persistSelectedLocation(chain)}
              onOpenAdminPortal={() => setPortal('admin')}
            />
          ) : (
            <CustomerPortal
              lang={lang}
              locations={locations}
              selectedLocation={selectedLocation}
              shops={shops}
              products={products}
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
          ))}

        {portal === 'rider' && (
          <RiderPortal
            lang={lang}
            locations={locations}
            focusOrderId={focusRiderOrderId}
            onClearFocusOrder={() => setFocusRiderOrderId(null)}
          />
        )}

        {portal === 'admin' && (
          <AdminPortal
            locations={locations}
            categories={categories}
            shops={shops}
            products={products}
            settings={settings}
          />
        )}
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

      <NotificationsDrawer
        open={notifOpen}
        onClose={() => setNotifOpen(false)}
        onSelectOrderNotification={handleSelectOrderNotification}
      />
    </div>
  );
}

export default function App() {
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
