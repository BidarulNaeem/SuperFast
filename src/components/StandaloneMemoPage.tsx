import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, FileText, Loader2 } from 'lucide-react';
import { formatBDT, formatKg } from '../lib/i18n';
import {
  decodeMemoPayload,
  downloadMemoPdf,
  downloadMemoPng,
  formatShopPaymentMethod,
  getOrderLiveStatusSummary,
} from '../lib/memoExport';

export const StandaloneMemoPage: React.FC = () => {
  const [downloadState, setDownloadState] = useState<'idle' | 'generating' | 'started' | 'error'>('idle');
  const triggeredRef = useRef(false);

  const queryParams = useMemo(() => {
    if (typeof window === 'undefined') return { d: '', dl: '', autoprint: false };
    const params = new URLSearchParams(window.location.search);
    return {
      d: params.get('d') || '',
      dl: (params.get('dl') || '').toLowerCase(),
      autoprint: params.get('autoprint') === '1',
    };
  }, []);

  const decoded = useMemo(() => decodeMemoPayload(queryParams.d), [queryParams.d]);

  // Automatically trigger real PDF or PNG download immediately upon opening the link in a browser
  useEffect(() => {
    if (!decoded || triggeredRef.current) return;
    const dl = queryParams.dl;
    if (dl === 'pdf' || dl === 'png') {
      triggeredRef.current = true;
      setDownloadState('generating');
      const run = async () => {
        try {
          if (dl === 'pdf') {
            await downloadMemoPdf(decoded.order, decoded.contact, decoded.options);
          } else {
            await downloadMemoPng(decoded.order, decoded.contact, decoded.options);
          }
          setDownloadState('started');
        } catch {
          setDownloadState('error');
        }
      };
      // Short yield so the page mounts cleanly before download fires
      const timer = window.setTimeout(() => void run(), 180);
      return () => window.clearTimeout(timer);
    }
    if (queryParams.autoprint) {
      triggeredRef.current = true;
      const timer = window.setTimeout(() => window.print(), 450);
      return () => window.clearTimeout(timer);
    }
  }, [decoded, queryParams.dl, queryParams.autoprint]);

  if (!decoded) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-md w-full text-center space-y-3 shadow-sm">
          <FileText className="w-10 h-10 text-slate-400 mx-auto" />
          <h1 className="text-lg font-bold text-slate-900">মেমো পাওয়া যায়নি</h1>
          <p className="text-xs text-slate-600">
            মেমো লিংকটি অসম্পূর্ণ অথবা মেয়াদোত্তীর্ণ। অনুগ্রহ করে অর্ডার তালিকা থেকে আবার লিংক কপি করুন।
          </p>
          <a
            href="/"
            className="inline-block px-4 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg"
          >
            হোমে ফিরে যান
          </a>
        </div>
      </div>
    );
  }

  const { order, contact, options } = decoded;
  const statusInfo = getOrderLiveStatusSummary(order);
  const returnedMap = new Map<string, number>();
  (order.returnedItems || []).forEach((r) => {
    returnedMap.set(r.productId, (returnedMap.get(r.productId) || 0) + r.returnedQty);
  });
  const showShopDue =
    options.viewer !== 'customer' && options.includeShopDue === true && Boolean(order.shopPaymentStatus);

  const formattedDate = (() => {
    const ms = order.deliveredAtMs || order.pickedUpAtMs || Date.now();
    try {
      return new Date(ms).toLocaleString('bn-BD', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return new Date(ms).toLocaleString();
    }
  })();

  const formatLabel = queryParams.dl === 'png' ? 'PNG' : 'PDF';

  return (
    <div className="min-h-screen bg-slate-100 py-6 px-3 sm:px-6 print:bg-white print:p-0">
      <div className="max-w-2xl mx-auto space-y-4">
        {(queryParams.dl === 'pdf' || queryParams.dl === 'png') && (
          <div className="bg-white border border-emerald-200 rounded-xl px-4 py-3 shadow-sm flex items-center gap-3 print:hidden">
            {downloadState === 'started' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
            ) : (
              <Loader2 className="w-5 h-5 text-emerald-700 animate-spin shrink-0" />
            )}
            <div className="text-xs sm:text-sm text-slate-800">
              {downloadState === 'started' ? (
                <span className="font-semibold text-emerald-800">
                  {formatLabel} মেমো ডাউনলোড শুরু হয়েছে!
                </span>
              ) : downloadState === 'error' ? (
                <span className="text-red-700 font-semibold">
                  স্বয়ংক্রিয় ডাউনলোড ব্যর্থ হয়েছে। অনুগ্রহ করে পেজটি রিফ্রেশ করুন।
                </span>
              ) : (
                <span className="font-medium">
                  আপনার {formatLabel} মেমো তৈরি ও ডাউনলোড হচ্ছে...
                </span>
              )}
            </div>
          </div>
        )}

        {/* Printable Invoice Card */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm print:border-0 print:shadow-none print:rounded-none">
          <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-xl font-bold">SuperFast</h1>
              <p className="text-xs text-slate-300">অর্ডার মেমো / চালান</p>
            </div>
            <div className="text-right">
              <p className="text-xs font-mono font-semibold">{order.orderId}</p>
              <p className="text-[11px] text-slate-300 mt-0.5">{formattedDate}</p>
            </div>
          </div>

          <div className="p-5 space-y-4">
            <div className="border rounded-lg px-3.5 py-2 text-xs sm:text-sm font-bold bg-emerald-50 border-emerald-200 text-emerald-900">
              স্ট্যাটাস: {statusInfo.labelBn}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3.5">
              <div className="space-y-0.5">
                <p className="text-[11px] font-semibold text-slate-500">দোকানের তথ্য</p>
                <p className="text-sm font-bold text-slate-900">{order.shopName}</p>
                <p className="text-slate-600">{order.shopAddress || order.locationLabel}</p>
                {order.riderName && (
                  <p className="text-slate-600 pt-1">
                    রাইডার: <strong>{order.riderName}</strong>
                    {order.riderPhone ? ` (${order.riderPhone})` : ''}
                  </p>
                )}
              </div>
              <div className="space-y-0.5">
                <p className="text-[11px] font-semibold text-slate-500">কাস্টমারের তথ্য</p>
                <p className="text-sm font-bold text-slate-900">{contact?.customerName || 'কাস্টমার'}</p>
                {contact?.customerPhone && <p className="text-slate-700 font-mono">{contact.customerPhone}</p>}
                {contact?.deliveryAddress && <p className="text-slate-600">{contact.deliveryAddress}</p>}
                <p className="text-slate-500 pt-1">
                  পেমেন্ট মাধ্যম: <strong>{order.paymentMethod.toUpperCase()}</strong>
                </p>
              </div>
            </div>

            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-100 border-b border-slate-200 text-slate-700">
                  <tr>
                    <th className="px-3 py-2 font-semibold">পণ্য</th>
                    <th className="px-3 py-2 font-semibold text-center">পরিমাণ</th>
                    <th className="px-3 py-2 font-semibold text-right">দর</th>
                    <th className="px-3 py-2 font-semibold text-right">মোট</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {order.items.map((it) => {
                    const discount = Math.min(100, Math.max(0, Number(it.discountPercent) || 0));
                    const unitPrice = Math.round(it.price * (1 - discount / 100) * 100) / 100;
                    const lineTotal =
                      it.customAmount && it.customAmount > 0
                        ? it.customAmount
                        : Math.round(unitPrice * it.quantity * 100) / 100;
                    const retQty = returnedMap.get(it.productId) || 0;
                    return (
                      <tr key={it.productId} className={retQty > 0 ? 'bg-orange-50/70' : ''}>
                        <td className="px-3 py-2.5">
                          <p className="font-semibold text-slate-900">{it.nameBn || it.name}</p>
                          {retQty > 0 && (
                            <p className="text-[11px] font-semibold text-red-700 mt-0.5">
                              ফেরত: {retQty} টি
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-center whitespace-nowrap">
                          {it.measureLabel || `${it.quantity} ${it.unit}`}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatBDT(unitPrice)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold whitespace-nowrap">
                          {formatBDT(lineTotal)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-1.5 text-xs">
              {order.originalSubtotal !== undefined && order.originalSubtotal > order.subtotal && (
                <div className="flex justify-between text-slate-600">
                  <span>মূল পণ্যের দাম</span>
                  <span className="font-mono">{formatBDT(order.originalSubtotal)}</span>
                </div>
              )}
              {order.returnedSubtotal !== undefined && order.returnedSubtotal > 0 && (
                <div className="flex justify-between text-red-700 font-semibold">
                  <span>ফেরত পণ্যের দাম (বাদ)</span>
                  <span className="font-mono">- {formatBDT(order.returnedSubtotal)}</span>
                </div>
              )}
              <div className="flex justify-between text-slate-700">
                <span>পণ্যের নেট মূল্য</span>
                <span className="font-mono">{formatBDT(order.subtotal)}</span>
              </div>
              <div className="flex justify-between text-slate-700">
                <span>ডেলিভারি চার্জ ({formatKg(order.totalWeightKg)})</span>
                <span className="font-mono">{formatBDT(order.deliveryCharge)}</span>
              </div>
              {order.platformFee > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>প্ল্যাটফর্ম ফি</span>
                  <span className="font-mono">{formatBDT(order.platformFee)}</span>
                </div>
              )}
              {order.statutoryTax > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>ভ্যাট / ট্যাক্স</span>
                  <span className="font-mono">{formatBDT(order.statutoryTax)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold text-slate-900 pt-2 border-t border-slate-300">
                <span>
                  {order.status === 'Delivered' || order.paymentStatus === 'collected'
                    ? 'সর্বমোট পরিশোধিত'
                    : 'সর্বমোট পরিশোধযোগ্য'}
                </span>
                <span className="font-mono text-base">{formatBDT(order.finalAmount)}</span>
              </div>
            </div>

            {order.returnReason && (
              <p className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                <strong>ফেরতের কারণ:</strong> {order.returnReason}
              </p>
            )}

            {showShopDue && (
              <div
                className={`border rounded-lg px-3.5 py-2.5 text-xs font-semibold ${
                  order.shopPaymentStatus === 'paid'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-amber-50 border-amber-300 text-amber-900'
                }`}
              >
                {order.shopPaymentStatus === 'paid'
                  ? `দোকানের ডিউ: পেইড · মেথড: ${formatShopPaymentMethod(order.shopPaymentMethod, true)} · পরিমাণ: ${formatBDT(order.shopPaidAmount ?? order.subtotal)}`
                  : `দোকানের ডিউ বাকি: ${formatBDT(order.subtotal)} (দোকানদারকে পরিশোধ করতে হবে)`}
              </div>
            )}

            <p className="text-center text-[11px] text-slate-500 pt-2">
              SuperFast — আপনার এলাকার বিশ্বস্ত হাইপারলোকাল ডেলিভারি সেবা · ধন্যবাদ!
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
