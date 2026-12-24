import React, { useEffect, useMemo, useState } from 'react';
import {
  arrayUnion,
  collection,
  doc,
  getDoc,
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
  Bike,
  Check,
  Lock,
  MessageSquare,
  Package,
  ShieldCheck,
  Star,
  Store,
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
  RiderReview,
  SelectedLocationChain,
  VehicleType,
} from '../../types';
import { COPY, formatBDT, formatKg } from '../../lib/i18n';
import { formatMeasureQuantity, formatProductPackLabel } from '../../lib/units';
import { riderAuth, riderDb as db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getLocationLabel } from '../../lib/locations';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../Toast';
import { SafeImage } from '../SafeImage';
import { OrderCountdown } from '../OrderCountdown';
import { OrderChatModal } from '../OrderChatModal';
import { SearchableLocationSelect } from '../SearchableLocationSelect';
import { EmailPasswordSignInCard } from '../auth/EmailPasswordSignInCard';

interface RiderPortalProps {
  lang: AppLang;
  locations: LocationNode[];
  focusOrderId?: string | null;
  onClearFocusOrder?: () => void;
}

export const RiderPortal: React.FC<RiderPortalProps> = ({
  lang,
  locations,
  focusOrderId,
  onClearFocusOrder,
}) => {
  const t = COPY[lang];
  const { user, profile, authReady } = useAuth();
  const { notify } = useToast();
  const isRiderRole = Boolean(user && profile && profile.role === 'rider');

  const [rider, setRider] = useState<DeliveryPersonnel | null>(null);
  const [availableOrders, setAvailableOrders] = useState<Order[]>([]);
  const [myOrders, setMyOrders] = useState<Order[]>([]);
  const [privateContacts, setPrivateContacts] = useState<Record<string, OrderPrivateContact>>({});
  const [deliveryPhotos, setDeliveryPhotos] = useState<Record<string, OrderDeliveryPhotos>>({});
  const [zoomedPhoto, setZoomedPhoto] = useState<{ label: string; src: string } | null>(null);
  const [previewOrder, setPreviewOrder] = useState<Order | null>(null);
  const [chatOrder, setChatOrder] = useState<Order | null>(null);
  const [otpInputs, setOtpInputs] = useState<Record<string, string>>({});
  const [productPhotos, setProductPhotos] = useState<Record<string, string>>({});
  const [riderReviews, setRiderReviews] = useState<RiderReview[]>([]);
  const [shopClosedOrder, setShopClosedOrder] = useState<Order | null>(null);
  const [shopClosedNote, setShopClosedNote] = useState('');
  const [shopClosedBusy, setShopClosedBusy] = useState(false);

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
      return;
    }
    const unsub = onSnapshot(
      doc(db, 'deliveryPersonnel', user.uid),
      (snap) => setRider(snap.exists() ? (snap.data() as DeliveryPersonnel) : null),
      (err) => console.warn('Rider profile listener:', err.message)
    );
    return unsub;
  }, [authReady, isRiderRole, user]);

  const authorizedLocationIds = useMemo(() => {
    if (!rider) return [];
    const set = new Set<string>([rider.locationId, ...(rider.assignedLocationIds || [])].filter(Boolean));
    return Array.from(set).slice(0, 10);
  }, [rider]);

  // Real-time available order requests strictly inside rider's Admin-assigned active locations
  useEffect(() => {
    if (!authReady || !user || !rider || rider.approvalStatus !== 'approved' || authorizedLocationIds.length === 0) {
      setAvailableOrders([]);
      return;
    }
    const q = query(
      collection(db, 'orders'),
      where('locationId', 'in', authorizedLocationIds),
      where('status', 'in', ['Pending', 'Confirmed']),
      limit(15)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const now = Date.now();
        const list = snap.docs
          .map((d) => d.data() as Order)
          .filter(
            (o) =>
              !o.riderId &&
              !(o.ignoredByRiderIds || []).includes(user.uid) &&
              (!o.expiresAtMs || o.expiresAtMs > now)
          );
        setAvailableOrders(list);
      },
      (err) => console.warn('Available rider orders listener:', err.message)
    );
    return unsub;
  }, [authReady, user, rider, authorizedLocationIds]);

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
    if (!authReady || !user || !rider) return;
    const q = query(collection(db, 'orders'), where('riderId', '==', user.uid), limit(25));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as Order);
        list.sort((a, b) => b.orderId.localeCompare(a.orderId));
        setMyOrders(list);
      },
      (err) => {
        console.warn('Assigned rider orders listener:', err.message);
      }
    );
    return unsub;
  }, [authReady, user, rider]);

  // Cached one-time rider reviews fetch (15 min TTL) to avoid continuous listener reads
  useEffect(() => {
    if (!authReady || !user || !isRiderRole) {
      setRiderReviews([]);
      return;
    }
    const cacheKey = `superfast_rider_reviews_${user.uid}`;
    const TTL_MS = 15 * 60 * 1000;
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
      where('riderId', '==', user.uid),
      limit(40)
    );
    void getDocs(q)
      .then((snap) => {
        if (!active) return;
        const list = snap.docs.map((d) => d.data() as RiderReview);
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
  }, [authReady, user, isRiderRole]);

  // Resolve live product photos from Firestore /products (cached in localStorage to avoid repeated getDoc reads)
  useEffect(() => {
    const PHOTO_CACHE_KEY = 'superfast_rider_product_photos_v1';
    let cachedMap: Record<string, string> = {};
    try {
      const raw = localStorage.getItem(PHOTO_CACHE_KEY);
      if (raw) cachedMap = JSON.parse(raw) as Record<string, string>;
    } catch {
      cachedMap = {};
    }

    const allOrders = [...availableOrders, ...myOrders, ...(previewOrder ? [previewOrder] : [])];
    const fromCache: Record<string, string> = {};
    const missingIds = new Set<string>();
    for (const ord of allOrders) {
      for (const it of ord.items) {
        if (!it.imageUrl && it.productId && !productPhotos[it.productId]) {
          if (cachedMap[it.productId]) {
            fromCache[it.productId] = cachedMap[it.productId];
          } else {
            missingIds.add(it.productId);
          }
        }
      }
    }
    if (Object.keys(fromCache).length > 0) {
      setProductPhotos((prev) => ({ ...prev, ...fromCache }));
    }
    if (missingIds.size === 0) return;
    let active = true;
    const loadPhotos = async () => {
      const next: Record<string, string> = {};
      await Promise.all(
        Array.from(missingIds).map(async (productId) => {
          try {
            const pSnap = await getDoc(doc(db, 'products', productId));
            if (pSnap.exists()) {
              const p = pSnap.data() as Product;
              if (p.imageUrl) next[productId] = p.imageUrl;
            }
          } catch {
            // Leave empty if unavailable
          }
        })
      );
      if (active && Object.keys(next).length > 0) {
        setProductPhotos((prev) => ({ ...prev, ...next }));
        try {
          const merged = { ...cachedMap, ...next };
          const encoded = JSON.stringify(merged);
          if (encoded.length < 1_000_000) {
            localStorage.setItem(PHOTO_CACHE_KEY, encoded);
          }
        } catch {
          // Ignore storage quota error
        }
      }
    };
    void loadPhotos();
    return () => {
      active = false;
    };
  }, [availableOrders, myOrders, previewOrder, productPhotos]);

  // Load isolated customer contact PII and house/road photos strictly for orders currently assigned to THIS rider.
  // Clears cached records immediately when an order is unassigned/reassigned away from this rider.
  useEffect(() => {
    if (!authReady || !user) {
      setPrivateContacts({});
      setDeliveryPhotos({});
      return;
    }
    const activeOrderIds = new Set(myOrders.map((o) => o.orderId));
    setPrivateContacts((prev) => {
      const pruned: Record<string, OrderPrivateContact> = {};
      Object.entries(prev).forEach(([id, val]) => {
        if (activeOrderIds.has(id)) pruned[id] = val;
      });
      return pruned;
    });
    setDeliveryPhotos((prev) => {
      const pruned: Record<string, OrderDeliveryPhotos> = {};
      Object.entries(prev).forEach(([id, val]) => {
        if (activeOrderIds.has(id)) pruned[id] = val;
      });
      return pruned;
    });

    if (myOrders.length === 0) return;
    let active = true;
    const loadPrivateDetails = async () => {
      const nextContacts: Record<string, OrderPrivateContact> = {};
      const nextPhotos: Record<string, OrderDeliveryPhotos> = {};
      for (const ord of myOrders) {
        if (!privateContacts[ord.orderId]) {
          try {
            const snap = await getDoc(doc(db, 'orders', ord.orderId, 'private', 'contact'));
            if (snap.exists()) {
              nextContacts[ord.orderId] = snap.data() as OrderPrivateContact;
            }
          } catch {
            // Revoked or unavailable
          }
        }
        if (!deliveryPhotos[ord.orderId]) {
          try {
            const pSnap = await getDoc(doc(db, 'orders', ord.orderId, 'private', 'deliveryPhotos'));
            if (pSnap.exists()) {
              nextPhotos[ord.orderId] = pSnap.data() as OrderDeliveryPhotos;
            }
          } catch {
            // Revoked or unavailable
          }
        }
      }
      if (!active) return;
      if (Object.keys(nextContacts).length > 0) {
        setPrivateContacts((prev) => ({ ...prev, ...nextContacts }));
      }
      if (Object.keys(nextPhotos).length > 0) {
        setDeliveryPhotos((prev) => ({ ...prev, ...nextPhotos }));
      }
    };
    void loadPrivateDetails();
    return () => {
      active = false;
    };
  }, [authReady, user, myOrders]);

  const earnings = useMemo(() => {
    const delivered = myOrders.filter((o) => o.status === 'Delivered');
    const pending = myOrders.filter((o) =>
      ['Accepted', 'Shopping / Preparing', 'Picked Up', 'On The Way'].includes(o.status)
    );
    return {
      completedCount: delivered.length,
      total: delivered.reduce((s, o) => s + o.riderAllocation, 0),
      pending: pending.reduce((s, o) => s + o.riderAllocation, 0),
    };
  }, [myOrders]);

  const ratingStats = useMemo(() => {
    if (riderReviews.length === 0) return { avg: 0, count: 0 };
    const sum = riderReviews.reduce((acc, r) => acc + (Number(r.rating) || 0), 0);
    return { avg: sum / riderReviews.length, count: riderReviews.length };
  }, [riderReviews]);

  const getItemPhoto = (it: OrderItem): string => it.imageUrl || productPhotos[it.productId] || '';

  const getItemUnitPrice = (it: OrderItem): number => {
    const discount = Math.min(100, Math.max(0, Number(it.discountPercent) || 0));
    return Math.round(it.price * (1 - discount / 100) * 100) / 100;
  };

  const getItemLineTotal = (it: OrderItem): number => {
    if (it.customAmount && it.customAmount > 0) return it.customAmount;
    return Math.round(getItemUnitPrice(it) * it.quantity * 100) / 100;
  };

  const handleAutoCancelExpired = async (order: Order) => {
    if (!user || !rider || rider.approvalStatus !== 'approved') return;
    if (order.riderId || !['Pending', 'Confirmed'].includes(order.status)) return;
    try {
      await updateDoc(doc(db, 'orders', order.orderId), {
        status: 'Cancelled',
        cancelReason: 'Auto-cancelled: no rider accepted within the time limit.',
        updatedAt: serverTimestamp(),
      });
      setAvailableOrders((prev) => prev.filter((o) => o.orderId !== order.orderId));
      setPreviewOrder((prev) => (prev?.orderId === order.orderId ? null : prev));
    } catch {
      // Already cancelled or accepted by another user/rider
      setAvailableOrders((prev) => prev.filter((o) => o.orderId !== order.orderId));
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
        rating: 5.0,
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
    try {
      await updateDoc(doc(db, 'deliveryPersonnel', user.uid), {
        isOnline: !rider.isOnline,
        updatedAt: serverTimestamp(),
      });
      // Sync online state & public contact summary to dispatch record if approved
      if (rider.approvalStatus === 'approved') {
        await updateDoc(doc(db, 'publicRiders', user.uid), {
          isOnline: !rider.isOnline,
          phone: (rider.phone || '').slice(0, 30),
          vehicleType: rider.vehicleType,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `deliveryPersonnel/${user.uid}`);
    }
  };

  const handleIgnoreOrder = async (order: Order) => {
    if (!user || !rider || rider.approvalStatus !== 'approved') return;
    try {
      await updateDoc(doc(db, 'orders', order.orderId), {
        ignoredByRiderIds: arrayUnion(user.uid),
        updatedAt: serverTimestamp(),
      });
      setPreviewOrder(null);
      notify(`Order ${order.orderId} ignored. Other eligible riders can still accept it.`, 'info');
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

  const handleAtomicAccept = async (order: Order) => {
    if (!user || !rider) return;
    if (rider.approvalStatus !== 'approved') {
      notify('Your rider account must be approved by Admin before accepting orders.', 'error');
      return;
    }
    if (!authorizedLocationIds.includes(order.locationId)) {
      notify('You are not authorized to accept orders outside your assigned locations.', 'error');
      return;
    }
    const orderRef = doc(db, 'orders', order.orderId);
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(orderRef);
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
        tx.update(orderRef, {
          riderId: user.uid,
          riderName: rider.fullName,
          riderPhone: rider.phone,
          riderVehicle: rider.vehicleType,
          status: 'Accepted',
          updatedAt: serverTimestamp(),
        });
      });

      // Notify customer immediately with accepted rider profile (no OTP)
      const nId = `NTF-${Date.now()}-ACC`;
      await setDoc(doc(db, 'notifications', nId), {
        notificationId: nId,
        recipientId: order.customerId,
        title: `Rider assigned for ${order.orderId}`,
        body: `${rider.fullName} (${rider.vehicleType}) · ${rider.phone} accepted your order. Live chat is now open.`,
        type: 'rider_accepted',
        orderId: order.orderId,
        isRead: false,
        createdAt: serverTimestamp(),
      }).catch(() => {});

      setPreviewOrder(null);
      notify(`Accepted ${order.orderId}. Customer contact and chat are now unlocked.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to accept order.', 'error');
    }
  };

  const advanceStatus = async (order: Order, nextStatus: 'Picked Up' | 'On The Way' | 'Delivered') => {
    if (nextStatus === 'Delivered') {
      const entered = (otpInputs[order.orderId] || '').trim();
      if (entered.length !== 4) {
        notify('Enter the 4-digit OTP provided by the customer.', 'error');
        return;
      }
      // Verify securely against isolated /orders/{orderId}/security/otp without displaying OTP on screen
      try {
        const otpSnap = await getDoc(doc(db, 'orders', order.orderId, 'security', 'otp'));
        if (!otpSnap.exists()) {
          notify('OTP record not found for this order.', 'error');
          return;
        }
        const secret = otpSnap.data() as OrderOtpSecret;
        if (entered !== secret.otp) {
          notify('Incorrect delivery OTP. Ask the customer to confirm their 4-digit OTP.', 'error');
          return;
        }
      } catch {
        notify('Unable to verify delivery OTP.', 'error');
        return;
      }
    }

    try {
      if (nextStatus === 'Delivered' && user) {
        const batch = writeBatch(db);
        batch.update(doc(db, 'orders', order.orderId), {
          status: 'Delivered',
          paymentStatus: order.paymentMethod === 'cod' ? 'collected' : order.paymentStatus,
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
          deliveredAtMs: Date.now(),
        });
        await batch.commit();
        // Best-effort sync of completed deliveries counter & contact to public profile
        const newCompletedCount = myOrders.filter((o) => o.status === 'Delivered').length + 1;
        await updateDoc(doc(db, 'publicRiders', user.uid), {
          phone: (rider?.phone || '').slice(0, 30),
          vehicleType: rider?.vehicleType || 'motorbike',
          completedDeliveries: Math.max(newCompletedCount, (rider?.completedDeliveries || 0) + 1),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      } else {
        await updateDoc(doc(db, 'orders', order.orderId), {
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
      }
      notify(`Order ${order.orderId} marked as ${nextStatus}.`, 'success');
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

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <p className="text-xs text-slate-500">
            Delivery Portal · {rider.vehicleType} · Assigned locations:{' '}
            <strong className="text-slate-800">
              {authorizedLocationIds.map(resolveLocName).join(', ')}
            </strong>{' '}
            · Status: <strong>{rider.approvalStatus}</strong>
          </p>
          <h1 className="font-display text-2xl font-bold text-slate-900">{rider.fullName}</h1>
        </div>
        {rider.approvalStatus === 'approved' && (
          <button
            type="button"
            onClick={() => void toggleOnline()}
            className={`px-5 py-2.5 rounded-lg text-sm font-semibold cursor-pointer ${
              rider.isOnline
                ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                : 'bg-slate-200 text-slate-800 hover:bg-slate-300'
            }`}
          >
            {rider.isOnline ? t.online : t.offline}
          </button>
        )}
      </div>

      {rider.approvalStatus !== 'approved' && (
        <div className="border border-amber-200 bg-amber-50 rounded-xl p-4 text-sm text-amber-900 flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 shrink-0" />
          Awaiting Super Admin approval and location authorization before order requests appear.
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Completed deliveries</p>
          <p className="text-2xl font-bold font-mono text-slate-900 tabular-nums mt-1">{earnings.completedCount}</p>
        </div>
        <div className="border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Total rider earnings</p>
          <p className="text-2xl font-bold font-mono text-emerald-700 tabular-nums mt-1">{formatBDT(earnings.total)}</p>
        </div>
        <div className="border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Pending earnings (active)</p>
          <p className="text-2xl font-bold font-mono text-slate-900 tabular-nums mt-1">{formatBDT(earnings.pending)}</p>
        </div>
        <div className="border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">{lang === 'bn' ? 'ক্রেতাদের রেটিং' : 'Customer rating'}</p>
          <p className="text-2xl font-bold font-mono text-amber-600 tabular-nums mt-1 flex items-center gap-1.5">
            <Star className="w-5 h-5 fill-amber-400 text-amber-400" />
            {ratingStats.count > 0 ? ratingStats.avg.toFixed(1) : 'New'}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            {lang === 'bn' ? `${ratingStats.count}টি রিভিউ` : `${ratingStats.count} review${ratingStats.count === 1 ? '' : 's'}`}
          </p>
        </div>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-slate-900">
          Incoming order requests ({availableOrders.length})
        </h2>
        {availableOrders.length === 0 ? (
          <div className="border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
            No unassigned orders in your assigned locations right now.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {availableOrders.map((ord) => (
              <div key={ord.orderId} className="border border-slate-200 rounded-xl p-5 bg-white space-y-3">
                <div className="flex justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      <p className="text-xs font-mono text-slate-500">{ord.orderId}</p>
                      {ord.expiresAtMs && (
                        <OrderCountdown
                          expiresAtMs={ord.expiresAtMs}
                          lang={lang}
                          compact
                          onExpire={() => void handleAutoCancelExpired(ord)}
                        />
                      )}
                    </div>
                    <h3 className="text-base font-semibold text-slate-900 truncate">{ord.shopName}</h3>
                    <p className="text-xs text-slate-600 truncate">{ord.locationLabel}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xs text-slate-500">{lang === 'bn' ? 'আপনার ফি' : 'Your fee'}</p>
                    <p className="font-mono font-bold text-emerald-700 text-lg tabular-nums">
                      {formatBDT(ord.riderAllocation)}
                    </p>
                  </div>
                </div>

                {/* Product photo + name + price preview strip */}
                <div className="space-y-2 border-t border-b border-slate-100 py-2.5">
                  {ord.items.slice(0, 3).map((it) => {
                    const photo = getItemPhoto(it);
                    const unitPrice = getItemUnitPrice(it);
                    const itemName = lang === 'bn' ? it.nameBn || it.name : it.name;
                    return (
                      <div key={it.productId} className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => photo && setZoomedPhoto({ label: itemName, src: photo })}
                          className="w-11 h-11 rounded-lg overflow-hidden border border-slate-200 bg-slate-50 shrink-0 cursor-pointer"
                        >
                          <SafeImage src={photo} alt={itemName} className="w-full h-full object-cover" />
                        </button>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-slate-900 truncate">{itemName}</p>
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
                  {ord.items.length > 3 && (
                    <p className="text-[11px] text-emerald-700 font-medium">
                      + {ord.items.length - 3} {lang === 'bn' ? 'টি আরও পণ্য দেখতে বিস্তারিত খুলুন' : 'more item(s) — inspect order'}
                    </p>
                  )}
                </div>

                <p className="text-xs font-mono text-slate-600 tabular-nums">
                  {ord.items.length} item(s) · {formatKg(ord.totalWeightKg)} · Total: {formatBDT(ord.finalAmount)}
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
                    {lang === 'bn' ? 'সব পণ্যের ছবি ও বিস্তারিত দেখুন' : 'Inspect order details'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleIgnoreOrder(ord)}
                    className="py-2.5 text-xs font-semibold border border-red-200 text-red-700 rounded-lg hover:bg-red-50 cursor-pointer"
                  >
                    {t.ignoreOrder}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleAtomicAccept(ord)}
                    className="py-2.5 bg-emerald-700 text-white text-xs font-semibold rounded-lg hover:bg-emerald-800 cursor-pointer"
                  >
                    {t.acceptOrder}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">My assigned deliveries</h2>
        {myOrders.length === 0 ? (
          <div className="border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
            Accept an incoming request to start delivering.
          </div>
        ) : (
          myOrders.map((ord) => {
            const active = ['Accepted', 'Shopping / Preparing', 'Picked Up', 'On The Way'].includes(ord.status);
            const contact = privateContacts[ord.orderId];
            const dPhotos = deliveryPhotos[ord.orderId];
            return (
              <div key={ord.orderId} className="border border-slate-200 rounded-xl p-5 bg-white space-y-4">
                <div className="flex flex-wrap justify-between gap-2 pb-3 border-b border-slate-100">
                  <div>
                    <p className="text-xs font-mono text-slate-500">{ord.orderId} · {ord.status}</p>
                    <h3 className="text-base font-semibold text-slate-900">
                      {ord.shopName} → {contact?.customerName || 'Loading customer...'}
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {contact ? `${contact.deliveryAddress} · ${contact.customerPhone}` : ord.locationLabel}
                    </p>
                    {contact?.deliveryInstructions && (
                      <p className="text-xs text-emerald-800 mt-1">
                        Instructions: {contact.deliveryInstructions}
                      </p>
                    )}
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <p className="text-xs text-slate-500">Collect ({ord.paymentMethod.toUpperCase()})</p>
                    <p className="text-base font-bold text-slate-900">{formatBDT(ord.finalAmount)}</p>
                    <p className="text-xs text-emerald-700">Your fee: {formatBDT(ord.riderAllocation)}</p>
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

                  {active && ['Accepted', 'Shopping / Preparing'].includes(ord.status) && (
                    <>
                      <button
                        type="button"
                        onClick={() => void advanceStatus(ord, 'Picked Up')}
                        className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg cursor-pointer"
                      >
                        Confirm Pickup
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
                      Start Delivery
                    </button>
                  )}
                  {active && ord.status === 'On The Way' && (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        maxLength={4}
                        value={otpInputs[ord.orderId] || ''}
                        onChange={(e) => setOtpInputs((p) => ({ ...p, [ord.orderId]: e.target.value }))}
                        placeholder="4-digit customer OTP"
                        className="w-36 px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                      />
                      <button
                        type="button"
                        onClick={() => void advanceStatus(ord, 'Delivered')}
                        className="px-4 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg cursor-pointer"
                      >
                        Complete Delivery
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </section>

      {/* INCOMING ORDER DETAILS MODAL (Accept / Ignore) */}
      {previewOrder && (
        <div className="fixed inset-0 z-[80] bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {lang === 'bn' ? 'অর্ডারের বিস্তারিত ও পণ্যের ছবি' : 'Incoming Order Request'}
                </h3>
                <div className="flex flex-wrap items-center gap-2 mt-0.5">
                  <p className="text-xs font-mono text-slate-500">{previewOrder.orderId}</p>
                  {previewOrder.expiresAtMs && (
                    <OrderCountdown
                      expiresAtMs={previewOrder.expiresAtMs}
                      lang={lang}
                      compact
                      onExpire={() => void handleAutoCancelExpired(previewOrder)}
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
              <p><strong>{lang === 'bn' ? 'দোকান:' : 'Shop:'}</strong> {previewOrder.shopName}</p>
              <p className="text-xs text-slate-600">{previewOrder.shopAddress}</p>
              <p><strong>{lang === 'bn' ? 'ডেলিভারি লোকেশন:' : 'Delivery location:'}</strong> {previewOrder.locationLabel || getLocationLabel({ districtId: previewOrder.districtId, upazilaId: previewOrder.upazilaId, unionVillageId: previewOrder.unionVillageId, neighborhoodId: previewOrder.neighborhoodId }, locations, lang)}</p>
            </div>

            <div className="border-t border-b border-slate-200 py-3 space-y-2.5 max-h-[40vh] overflow-y-auto pr-1">
              <p className="text-xs font-semibold text-slate-800">
                {lang === 'bn' ? 'অর্ডারকৃত পণ্যসমূহ (ছবি, নাম ও দাম)' : 'Ordered products (photo, name & price)'}
              </p>
              {previewOrder.items.map((it) => {
                const photo = getItemPhoto(it);
                const unitPrice = getItemUnitPrice(it);
                const itemName = lang === 'bn' ? it.nameBn || it.name : it.name;
                return (
                  <div key={it.productId} className="flex items-center gap-3 p-2 rounded-lg bg-slate-50 border border-slate-100">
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

            <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums bg-slate-50 p-3 rounded-lg">
              <span>{lang === 'bn' ? 'মোট বিল:' : 'Order total:'} <strong>{formatBDT(previewOrder.finalAmount)}</strong></span>
              <span>{lang === 'bn' ? 'ডেলিভারি চার্জ:' : 'Delivery charge:'} <strong>{formatBDT(previewOrder.deliveryCharge)}</strong></span>
              <span>{lang === 'bn' ? 'আপনার ফি:' : 'Your fee:'} <strong className="text-emerald-700">{formatBDT(previewOrder.riderAllocation)}</strong></span>
              <span>{lang === 'bn' ? 'মোট ওজন:' : 'Weight:'} <strong>{formatKg(previewOrder.totalWeightKg)}</strong></span>
            </div>

            <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              Customer phone, full street address, and delivery OTP remain protected until you accept this order.
            </p>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <button
                type="button"
                onClick={() => void handleIgnoreOrder(previewOrder)}
                className="py-2.5 border border-red-200 text-red-700 text-sm font-semibold rounded-lg hover:bg-red-50 cursor-pointer"
              >
                {t.ignoreOrder}
              </button>
              <button
                type="button"
                onClick={() => void handleAtomicAccept(previewOrder)}
                className="inline-flex items-center justify-center gap-1.5 py-2.5 bg-emerald-700 text-white text-sm font-semibold rounded-lg hover:bg-emerald-800 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                {t.acceptOrder}
              </button>
            </div>
          </div>
        </div>
      )}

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

      {chatOrder && (
        <OrderChatModal order={chatOrder} senderRole="rider" onClose={() => setChatOrder(null)} />
      )}
    </div>
  );
};
