import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  Bike,
  CheckCircle2,
  Clock,
  Flag,
  MapPin,
  PackageCheck,
  Phone,
  ShieldAlert,
  Star,
  UserCheck,
  X,
} from 'lucide-react';
import {
  AppLang,
  Order,
  PublicRiderDispatch,
  RiderDeliveryHistory,
  RiderReport,
  RiderReportReason,
  RiderReview,
} from '../../types';
import { customerDb as db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { formatBDT, formatKg } from '../../lib/i18n';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../Toast';

interface RiderProfileModalProps {
  riderId: string;
  riderName: string;
  riderPhone?: string;
  riderVehicle?: string;
  sourceOrderId?: string;
  publicRider?: PublicRiderDispatch;
  customerOrders: Order[];
  lang: AppLang;
  initialTab?: 'history' | 'reviews' | 'report';
  onClose: () => void;
}

const REPORT_REASONS: Array<{ value: RiderReportReason; bn: string; en: string }> = [
  { value: 'late_delivery', bn: 'দেরিতে ডেলিভারি', en: 'Late delivery' },
  { value: 'rude_behavior', bn: 'অসদাচরণ / খারাপ ব্যবহার', en: 'Rude behavior' },
  { value: 'wrong_or_damaged', bn: 'পণ্য ক্ষতিগ্রস্ত বা ভুল পণ্য', en: 'Wrong or damaged item' },
  { value: 'overcharging', bn: 'অতিরিক্ত টাকা দাবি', en: 'Overcharging' },
  { value: 'unsafe_driving', bn: 'অনিরাপদ ডেলিভারি / অসতর্কতা', en: 'Unsafe handling or driving' },
  { value: 'other', bn: 'অন্যান্য সমস্যা', en: 'Other issue' },
];

const STATUS_BADGE_MAP: Record<RiderReport['status'], string> = {
  Open: 'bg-amber-50 text-amber-800 border-amber-200',
  Reviewed: 'bg-sky-50 text-sky-800 border-sky-200',
  Resolved: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Dismissed: 'bg-slate-100 text-slate-600 border-slate-200',
};

const VEHICLE_LABELS: Record<string, { bn: string; en: string }> = {
  bicycle: { bn: 'সাইকেল', en: 'Bicycle' },
  motorbike: { bn: 'মোটরবাইক', en: 'Motorbike' },
  ebike: { bn: 'ই-বাইক', en: 'E-Bike' },
  van: { bn: 'ভ্যান', en: 'Van' },
};

function formatDateTime(ms: number, lang: AppLang): string {
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function getReasonLabel(reason: RiderReportReason, lang: AppLang): string {
  const found = REPORT_REASONS.find((r) => r.value === reason);
  if (!found) return reason;
  return lang === 'bn' ? found.bn : found.en;
}

export const RiderProfileModal: React.FC<RiderProfileModalProps> = ({
  riderId,
  riderName,
  riderPhone,
  riderVehicle,
  sourceOrderId,
  publicRider,
  customerOrders,
  lang,
  initialTab = 'history',
  onClose,
}) => {
  const { user, profile } = useAuth();
  const { notify } = useToast();

  const [tab, setTab] = useState<'history' | 'reviews' | 'report'>(initialTab);
  const [deliveryHistory, setDeliveryHistory] = useState<RiderDeliveryHistory[]>([]);
  const [reviews, setReviews] = useState<RiderReview[]>([]);
  const [myReports, setMyReports] = useState<RiderReport[]>([]);
  const [loading, setLoading] = useState(true);

  const [reason, setReason] = useState<RiderReportReason>('late_delivery');
  const [orderRefId, setOrderRefId] = useState(sourceOrderId || '');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [reportError, setReportError] = useState('');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (!user || !riderId) return;
    const CACHE_KEY = `superfast_rider_profile_${riderId}_${user.uid}_v1`;
    const TTL_MS = 60 * 60 * 1000;
    try {
      const raw = sessionStorage.getItem(CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          ts: number;
          history: RiderDeliveryHistory[];
          reviews: RiderReview[];
          reports: RiderReport[];
        };
        if (Array.isArray(parsed.history) && Array.isArray(parsed.reviews)) {
          setDeliveryHistory(parsed.history);
          setReviews(parsed.reviews);
          setMyReports(Array.isArray(parsed.reports) ? parsed.reports : []);
          setLoading(false);
          if (Date.now() - Number(parsed.ts || 0) < TTL_MS) return;
        }
      }
    } catch {
      // Ignore cache errors
    }

    let active = true;
    setLoading(true);
    void Promise.all([
      getDocs(
        query(
          collection(db, 'riderDeliveryHistory'),
          where('riderId', '==', riderId),
          limit(30)
        )
      ).catch(() => null),
      getDocs(
        query(
          collection(db, 'riderReviews'),
          where('riderId', '==', riderId),
          limit(30)
        )
      ).catch(() => null),
      getDocs(
        query(
          collection(db, 'riderReports'),
          where('customerId', '==', user.uid),
          limit(20)
        )
      ).catch(() => null),
    ]).then(([histSnap, revSnap, repSnap]) => {
      if (!active) return;
      const historyList = histSnap
        ? histSnap.docs.map((d) => d.data() as RiderDeliveryHistory)
        : [];
      historyList.sort((a, b) => (b.deliveredAtMs || 0) - (a.deliveredAtMs || 0));

      const reviewsList = revSnap
        ? revSnap.docs.map((d) => d.data() as RiderReview)
        : [];
      reviewsList.sort((a, b) => b.reviewId.localeCompare(a.reviewId));

      const reportsList = repSnap
        ? repSnap.docs
            .map((d) => d.data() as RiderReport)
            .filter((r) => r.riderId === riderId)
        : [];
      reportsList.sort((a, b) => b.reportId.localeCompare(a.reportId));

      setDeliveryHistory(historyList);
      setReviews(reviewsList);
      setMyReports(reportsList);
      setLoading(false);
      try {
        sessionStorage.setItem(
          CACHE_KEY,
          JSON.stringify({
            ts: Date.now(),
            history: historyList,
            reviews: reviewsList,
            reports: reportsList,
          })
        );
      } catch {
        // Ignore storage errors
      }
    });

    return () => {
      active = false;
    };
  }, [user, riderId]);

  // Merge non-PII riderDeliveryHistory with the customer's own delivered orders for this rider
  const mergedHistory = useMemo(() => {
    const map = new Map<string, RiderDeliveryHistory>();
    for (const item of deliveryHistory) {
      map.set(item.orderId, item);
    }
    for (const ord of customerOrders) {
      if (ord.riderId === riderId && ord.status === 'Delivered' && !map.has(ord.orderId)) {
        const tsMs =
          ord.updatedAt && typeof (ord.updatedAt as { toMillis?: () => number }).toMillis === 'function'
            ? (ord.updatedAt as { toMillis: () => number }).toMillis()
            : 0;
        map.set(ord.orderId, {
          orderId: ord.orderId,
          riderId: ord.riderId,
          shopName: ord.shopName,
          locationLabel: ord.locationLabel,
          itemCount: ord.items.reduce((sum, i) => sum + i.quantity, 0),
          totalWeightKg: ord.totalWeightKg,
          finalAmount: ord.finalAmount,
          deliveredAtMs: tsMs,
        });
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => (b.deliveredAtMs || 0) - (a.deliveredAtMs || 0)
    );
  }, [deliveryHistory, customerOrders, riderId]);

  const ratingStats = useMemo(() => {
    if (reviews.length > 0) {
      const sum = reviews.reduce((acc, r) => acc + (Number(r.rating) || 0), 0);
      const breakdown: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
      reviews.forEach((r) => {
        const key = Math.min(5, Math.max(1, Math.round(Number(r.rating) || 5)));
        breakdown[key] += 1;
      });
      return { avg: sum / reviews.length, count: reviews.length, breakdown };
    }
    return {
      avg: publicRider?.ratingAvg ?? 0,
      count: publicRider?.ratingCount ?? 0,
      breakdown: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
    };
  }, [reviews, publicRider]);

  const displayName = publicRider?.displayName || riderName || (lang === 'bn' ? 'রাইডার' : 'Rider');
  const displayPhone = publicRider?.phone || riderPhone || '';
  const displayVehicleRaw = publicRider?.vehicleType || riderVehicle || '';
  const displayVehicle = VEHICLE_LABELS[displayVehicleRaw]
    ? VEHICLE_LABELS[displayVehicleRaw][lang]
    : displayVehicleRaw;
  const totalDeliveries = Math.max(mergedHistory.length, publicRider?.completedDeliveries ?? 0);

  const riderOrdersForCustomer = useMemo(
    () => customerOrders.filter((o) => o.riderId === riderId),
    [customerOrders, riderId]
  );

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setReportError('');
    if (!user) return;
    const cleanDetails = details.trim();
    if (cleanDetails.length < 5) {
      setReportError(
        lang === 'bn'
          ? 'রিপোর্টের কারণ বিস্তারিত লিখুন (কমপক্ষে ৫ অক্ষর)।'
          : 'Please describe the issue (at least 5 characters).'
      );
      return;
    }

    setSubmitting(true);
    const reportId = `RPT-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    try {
      await setDoc(doc(db, 'riderReports', reportId), {
        reportId,
        riderId,
        riderName: displayName.slice(0, 120),
        orderId: orderRefId.trim().slice(0, 128),
        customerId: user.uid,
        customerName: (profile?.displayName || user.displayName || 'Customer').slice(0, 120),
        customerPhone: (profile?.phone || '').slice(0, 30),
        reason,
        details: cleanDetails.slice(0, 800),
        status: 'Open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const optimisticReport: RiderReport = {
        reportId,
        riderId,
        riderName: displayName.slice(0, 120),
        orderId: orderRefId.trim().slice(0, 128),
        customerId: user.uid,
        customerName: (profile?.displayName || user.displayName || 'Customer').slice(0, 120),
        customerPhone: (profile?.phone || '').slice(0, 30),
        reason,
        details: cleanDetails.slice(0, 800),
        status: 'Open',
      };
      setMyReports((prev) => {
        const next = [optimisticReport, ...prev];
        try {
          const CACHE_KEY = `superfast_rider_profile_${riderId}_${user.uid}_v1`;
          const raw = sessionStorage.getItem(CACHE_KEY);
          const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
          sessionStorage.setItem(CACHE_KEY, JSON.stringify({ ...parsed, ts: Date.now(), reports: next }));
        } catch {
          // Ignore storage error
        }
        return next;
      });
      setDetails('');
      notify(
        lang === 'bn'
          ? 'আপনার রিপোর্ট সফলভাবে অ্যাডমিনের কাছে জমা দেওয়া হয়েছে।'
          : 'Your report has been submitted to Super Admin.',
        'success'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `riderReports/${reportId}`);
      setReportError(
        lang === 'bn'
          ? 'রিপোর্ট জমা দেওয়া যায়নি। আবার চেষ্টা করুন।'
          : 'Could not submit report. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[85] bg-slate-900/50 flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl"
      >
        {/* Header */}
        <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-start justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-12 h-12 rounded-xl bg-emerald-700 text-white font-bold text-lg flex items-center justify-center shrink-0">
              {displayName.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                  {displayName}
                </h2>
                {publicRider && (
                  <span
                    className={`inline-flex items-center gap-1.5 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                      publicRider.isOnline
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        publicRider.isOnline
                          ? 'bg-emerald-500 animate-pulse shadow-[0_0_6px_rgba(16,185,129,0.8)]'
                          : 'bg-slate-400'
                      }`}
                    />
                    {publicRider.isOnline
                      ? lang === 'bn'
                        ? 'অনলাইন'
                        : 'Online'
                      : lang === 'bn'
                        ? 'অফলাইন'
                        : 'Offline'}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 mt-1">
                {displayPhone && (
                  <a
                    href={`tel:${displayPhone}`}
                    className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-700 hover:underline tabular-nums"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    {displayPhone}
                  </a>
                )}
                {displayVehicle && (
                  <span className="inline-flex items-center gap-1">
                    <Bike className="w-3.5 h-3.5 text-slate-500" />
                    {displayVehicle}
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:bg-slate-200/70 rounded-lg cursor-pointer shrink-0"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Summary KPIs */}
        <div className="grid grid-cols-3 divide-x divide-slate-200 border-b border-slate-200 bg-white">
          <div className="p-3 text-center">
            <p className="text-[11px] text-slate-500">
              {lang === 'bn' ? 'রেটিং পয়েন্ট' : 'Rating Points'}
            </p>
            <p className="text-base sm:text-lg font-bold font-mono text-slate-900 tabular-nums inline-flex items-center gap-1 mt-0.5">
              <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
              {ratingStats.count > 0 ? ratingStats.avg.toFixed(1) : '—'}
            </p>
            <p className="text-[10px] text-slate-400 tabular-nums">
              {lang === 'bn' ? `${ratingStats.count} রিভিউ` : `${ratingStats.count} reviews`}
            </p>
          </div>
          <div className="p-3 text-center">
            <p className="text-[11px] text-slate-500">
              {lang === 'bn' ? 'মোট ডেলিভারি' : 'Deliveries'}
            </p>
            <p className="text-base sm:text-lg font-bold font-mono text-emerald-700 tabular-nums mt-0.5">
              {totalDeliveries}
            </p>
            <p className="text-[10px] text-slate-400">
              {lang === 'bn' ? 'সম্পন্ন' : 'completed'}
            </p>
          </div>
          <div className="p-3 text-center">
            <p className="text-[11px] text-slate-500">
              {lang === 'bn' ? 'ভেরিফায়েড স্ট্যাটাস' : 'Status'}
            </p>
            <p className="text-xs sm:text-sm font-bold text-slate-800 inline-flex items-center gap-1 mt-1.5">
              <UserCheck className="w-4 h-4 text-emerald-700" />
              {publicRider?.approvalStatus === 'suspended'
                ? lang === 'bn'
                  ? 'স্থগিত'
                  : 'Suspended'
                : lang === 'bn'
                  ? 'অনুমোদিত'
                  : 'Approved'}
            </p>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-slate-200 bg-slate-50/70 px-3 pt-2 gap-1 overflow-x-auto no-scrollbar">
          {[
            {
              id: 'history' as const,
              icon: <PackageCheck className="w-3.5 h-3.5" />,
              label:
                lang === 'bn'
                  ? `ডেলিভারি হিস্ট্রি (${mergedHistory.length})`
                  : `History (${mergedHistory.length})`,
            },
            {
              id: 'reviews' as const,
              icon: <Star className="w-3.5 h-3.5" />,
              label:
                lang === 'bn'
                  ? `রেটিং ও রিভিউ (${ratingStats.count})`
                  : `Reviews (${ratingStats.count})`,
            },
            {
              id: 'report' as const,
              icon: <Flag className="w-3.5 h-3.5" />,
              label: lang === 'bn' ? 'রিপোর্ট করুন' : 'Report Rider',
            },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-t-lg border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === item.id
                  ? item.id === 'report'
                    ? 'border-red-600 text-red-700 bg-white'
                    : 'border-emerald-700 text-emerald-800 bg-white'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>

        {/* Tab Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {tab === 'history' && (
            <>
              {loading && mergedHistory.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-10">
                  {lang === 'bn' ? 'ডেলিভারি হিস্ট্রি লোড হচ্ছে...' : 'Loading delivery history...'}
                </p>
              ) : mergedHistory.length === 0 ? (
                <div className="border border-dashed border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                  {lang === 'bn'
                    ? 'এই রাইডারের কোনো সম্পন্ন ডেলিভারির তথ্য এখনো পাওয়া যায়নি।'
                    : 'No completed delivery records yet for this rider.'}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {mergedHistory.map((h) => (
                    <div
                      key={h.orderId}
                      className="border border-slate-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                            <CheckCircle2 className="w-3 h-3" />
                            {lang === 'bn' ? 'ডেলিভার্ড' : 'Delivered'}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500">{h.orderId}</span>
                        </div>
                        <p className="text-sm font-semibold text-slate-900 mt-1 truncate">
                          {h.shopName}
                        </p>
                        <p className="text-xs text-slate-500 flex items-center gap-1 mt-0.5 truncate">
                          <MapPin className="w-3 h-3 shrink-0" />
                          {h.locationLabel}
                        </p>
                      </div>
                      <div className="sm:text-right text-xs text-slate-600 shrink-0 space-y-0.5">
                        <p className="font-mono font-bold text-slate-900 tabular-nums">
                          {formatBDT(h.finalAmount)}
                        </p>
                        <p className="font-mono tabular-nums">
                          {lang === 'bn' ? `${h.itemCount} পণ্য` : `${h.itemCount} items`} ·{' '}
                          {formatKg(h.totalWeightKg)}
                        </p>
                        {h.deliveredAtMs > 0 && (
                          <p className="text-[11px] text-slate-400 inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {formatDateTime(h.deliveredAtMs, lang)}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'reviews' && (
            <>
              {ratingStats.count > 0 && (
                <div className="bg-amber-50/60 border border-amber-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center gap-4">
                  <div className="text-center sm:border-r sm:border-amber-200 sm:pr-5 shrink-0">
                    <p className="text-3xl font-bold font-mono text-slate-900 tabular-nums">
                      {ratingStats.avg.toFixed(1)}
                    </p>
                    <div className="flex items-center justify-center gap-0.5 mt-1">
                      {[1, 2, 3, 4, 5].map((s) => (
                        <Star
                          key={s}
                          className={`w-3.5 h-3.5 ${
                            s <= Math.round(ratingStats.avg)
                              ? 'fill-amber-400 text-amber-400'
                              : 'text-slate-300'
                          }`}
                        />
                      ))}
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1">
                      {lang === 'bn'
                        ? `মোট ${ratingStats.count} টি রিভিউ`
                        : `${ratingStats.count} total reviews`}
                    </p>
                  </div>
                  <div className="flex-1 space-y-1">
                    {[5, 4, 3, 2, 1].map((star) => {
                      const count = ratingStats.breakdown[star] || 0;
                      const pct = reviews.length > 0 ? Math.round((count / reviews.length) * 100) : 0;
                      return (
                        <div key={star} className="flex items-center gap-2 text-[11px]">
                          <span className="w-5 font-mono text-slate-700">{star}★</span>
                          <div className="flex-1 h-2 bg-amber-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-amber-400 rounded-full"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="w-6 text-right font-mono text-slate-500 tabular-nums">
                            {count}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {reviews.length === 0 ? (
                <div className="border border-dashed border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                  {lang === 'bn'
                    ? 'এই রাইডার এখনো কোনো কাস্টমার রিভিউ পাননি।'
                    : 'No customer reviews yet for this rider.'}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {reviews.map((rev) => (
                    <div
                      key={rev.reviewId}
                      className="border border-slate-200 rounded-xl p-3.5 bg-white space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <p className="text-xs font-semibold text-slate-600">
                          {lang === 'bn' ? 'যাচাইকৃত রেটিং' : 'Verified Rating'}
                        </p>
                        <div className="flex items-center gap-0.5">
                          {[1, 2, 3, 4, 5].map((s) => (
                            <Star
                              key={s}
                              className={`w-3.5 h-3.5 ${
                                s <= rev.rating
                                  ? 'fill-amber-400 text-amber-400'
                                  : 'text-slate-300'
                              }`}
                            />
                          ))}
                          <span className="ml-1 text-xs font-mono font-bold text-slate-800">
                            {rev.rating}/5
                          </span>
                        </div>
                      </div>
                      {rev.comment && (
                        <p className="text-xs text-slate-700 leading-relaxed">{rev.comment}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'report' && (
            <div className="space-y-5">
              <form
                onSubmit={handleSubmitReport}
                className="border border-red-200 bg-red-50/40 rounded-xl p-4 space-y-3"
              >
                <div className="flex items-start gap-2.5">
                  <ShieldAlert className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-sm font-bold text-red-900">
                      {lang === 'bn' ? 'রাইডার সম্পর্কে অভিযোগ / রিপোর্ট' : 'Report this Rider'}
                    </h3>
                    <p className="text-xs text-red-800/80 mt-0.5">
                      {lang === 'bn'
                        ? 'আপনার রিপোর্ট সরাসরি সুপার অ্যাডমিনের কাছে জমা হবে এবং যাচাই করে ব্যবস্থা নেওয়া হবে।'
                        : 'Your report goes directly to Super Admin for confidential review and action.'}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {lang === 'bn' ? 'সমস্যার ধরন' : 'Reason'}
                    </label>
                    <select
                      value={reason}
                      onChange={(e) => setReason(e.target.value as RiderReportReason)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      {REPORT_REASONS.map((r) => (
                        <option key={r.value} value={r.value}>
                          {lang === 'bn' ? r.bn : r.en}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {lang === 'bn' ? 'অর্ডার আইডি (ঐচ্ছিক)' : 'Related Order ID (optional)'}
                    </label>
                    {riderOrdersForCustomer.length > 0 ? (
                      <select
                        value={orderRefId}
                        onChange={(e) => setOrderRefId(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="">
                          {lang === 'bn' ? 'নির্দিষ্ট অর্ডার নির্বাচন করুন' : 'Select order (optional)'}
                        </option>
                        {riderOrdersForCustomer.map((o) => (
                          <option key={o.orderId} value={o.orderId}>
                            {o.orderId} · {o.shopName}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={orderRefId}
                        onChange={(e) => setOrderRefId(e.target.value)}
                        placeholder="ORD-..."
                        className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                      />
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {lang === 'bn' ? 'বিস্তারিত বিবরণ *' : 'Details *'}
                  </label>
                  <textarea
                    rows={3}
                    maxLength={800}
                    required
                    value={details}
                    onChange={(e) => setDetails(e.target.value)}
                    placeholder={
                      lang === 'bn'
                        ? 'কী ঘটেছে বিস্তারিত লিখুন যাতে অ্যাডমিন দ্রুত ব্যবস্থা নিতে পারেন...'
                        : 'Describe what happened so Admin can investigate quickly...'
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-red-500/30 focus:border-red-600"
                  />
                </div>

                {reportError && (
                  <p className="text-xs text-red-700 bg-white border border-red-200 rounded-lg px-3 py-2">
                    {reportError}
                  </p>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Flag className="w-3.5 h-3.5" />
                    {submitting
                      ? lang === 'bn'
                        ? 'জমা হচ্ছে...'
                        : 'Submitting...'
                      : lang === 'bn'
                        ? 'অ্যাডমিনের কাছে রিপোর্ট জমা দিন'
                        : 'Submit Report to Admin'}
                  </button>
                </div>
              </form>

              {myReports.length > 0 && (
                <div className="space-y-2.5">
                  <h4 className="text-xs font-semibold text-slate-700">
                    {lang === 'bn'
                      ? 'এই রাইডারের বিরুদ্ধে আপনার পূর্ববর্তী রিপোর্ট'
                      : 'Your previous reports for this rider'}
                  </h4>
                  {myReports.map((rep) => (
                    <div
                      key={rep.reportId}
                      className="border border-slate-200 rounded-xl p-3 bg-white text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="font-semibold text-slate-900">
                          {getReasonLabel(rep.reason, lang)}
                        </span>
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                            STATUS_BADGE_MAP[rep.status]
                          }`}
                        >
                          {rep.status}
                        </span>
                      </div>
                      <p className="text-slate-600 leading-relaxed">{rep.details}</p>
                      {rep.adminNote && (
                        <p className="text-[11px] bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5 text-slate-700">
                          <strong>{lang === 'bn' ? 'অ্যাডমিন নোট:' : 'Admin note:'}</strong>{' '}
                          {rep.adminNote}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
