import React, { useMemo, useState } from 'react';
import { Check, Copy, FileText, Image as ImageIcon, X } from 'lucide-react';
import { Order, OrderPrivateContact } from '../types';
import { formatBDT, formatKg } from '../lib/i18n';
import {
  formatShopPaymentMethod,
  getMemoDirectDownloadUrl,
  getOrderLiveStatusSummary,
} from '../lib/memoExport';

interface OrderMemoModalProps {
  order: Order;
  contact?: OrderPrivateContact | null;
  viewer: 'customer' | 'rider' | 'admin';
  onClose: () => void;
}

export const OrderMemoModal: React.FC<OrderMemoModalProps> = ({
  order,
  contact,
  viewer,
  onClose,
}) => {
  const [includeShopDue, setIncludeShopDue] = useState(false);
  const [copiedKind, setCopiedKind] = useState<'pdf' | 'png' | null>(null);

  const canSeeShopDue = (viewer === 'rider' || viewer === 'admin') && Boolean(order.shopPaymentStatus);
  const showShopDueInMemo = canSeeShopDue && includeShopDue;
  const exportOpts = useMemo(
    () => ({ viewer, includeShopDue: showShopDueInMemo }),
    [viewer, showShopDueInMemo]
  );

  // Direct one-click copy links — opening either URL in a browser auto-downloads the real file immediately
  const pdfDownloadLink = useMemo(
    () => getMemoDirectDownloadUrl(order, contact, exportOpts, 'pdf'),
    [order, contact, exportOpts]
  );
  const pngDownloadLink = useMemo(
    () => getMemoDirectDownloadUrl(order, contact, exportOpts, 'png'),
    [order, contact, exportOpts]
  );

  const statusInfo = getOrderLiveStatusSummary(order);
  const statusBadgeClass =
    statusInfo.tone === 'emerald'
      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
      : statusInfo.tone === 'red'
        ? 'bg-red-50 border-red-200 text-red-800'
        : statusInfo.tone === 'orange'
          ? 'bg-orange-50 border-orange-200 text-orange-800'
          : 'bg-amber-50 border-amber-200 text-amber-800';

  const returnedMap = new Map<string, number>();
  (order.returnedItems || []).forEach((r) => {
    returnedMap.set(r.productId, (returnedMap.get(r.productId) || 0) + r.returnedQty);
  });

  const handleCopy = async (kind: 'pdf' | 'png', url: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedKind(kind);
      window.setTimeout(() => setCopiedKind((prev) => (prev === kind ? null : prev)), 2500);
    } catch {
      // Fallback: prompt selection via temporary input if clipboard blocked
    }
  };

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

  return (
    <div className="fixed inset-0 z-[90] bg-slate-900/55 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl shadow-2xl overflow-hidden my-6 flex flex-col max-h-[92vh]">
        {/* Modal Header */}
        <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between gap-3 shrink-0">
          <div>
            <h3 className="font-display text-lg font-bold flex items-center gap-2">
              <FileText className="w-5 h-5 text-emerald-400" />
              SuperFast মেমো / চালান
            </h3>
            <p className="text-xs font-mono text-slate-300 mt-0.5">
              {order.orderId} · {formattedDate}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="বন্ধ করুন"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Live Memo Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {/* ONLY Two Clean One-Click Copy Download Links (PDF & PNG) */}
          <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3.5 space-y-2.5">
            <p className="text-xs font-bold text-emerald-950">
              লিংকে এক ক্লিকেই কপি হবে। ব্রাউজারে পেস্ট করে ওপেন করলেই ফাইলটি সরাসরি ডাউনলোড হয়ে যাবে।
            </p>

            {/* PDF Download Link */}
            <button
              type="button"
              onClick={() => void handleCopy('pdf', pdfDownloadLink)}
              className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 bg-white border border-emerald-300 rounded-lg hover:bg-emerald-50 transition-colors cursor-pointer text-left"
            >
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 shrink-0" />
                  PDF ডাউনলোড লিংক
                </p>
                <p className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                  {pdfDownloadLink}
                </p>
              </div>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold shrink-0 ${
                  copiedKind === 'pdf'
                    ? 'bg-emerald-700 text-white'
                    : 'bg-emerald-100 text-emerald-900'
                }`}
              >
                {copiedKind === 'pdf' ? (
                  <>
                    <Check className="w-3.5 h-3.5" /> কপি হয়েছে
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" /> কপি
                  </>
                )}
              </span>
            </button>

            {/* PNG Download Link */}
            <button
              type="button"
              onClick={() => void handleCopy('png', pngDownloadLink)}
              className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer text-left"
            >
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                  PNG ডাউনলোড লিংক
                </p>
                <p className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                  {pngDownloadLink}
                </p>
              </div>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold shrink-0 ${
                  copiedKind === 'png'
                    ? 'bg-emerald-700 text-white'
                    : 'bg-slate-200 text-slate-900'
                }`}
              >
                {copiedKind === 'png' ? (
                  <>
                    <Check className="w-3.5 h-3.5" /> কপি হয়েছে
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" /> কপি
                  </>
                )}
              </span>
            </button>
          </div>

          <div className={`border rounded-lg px-3.5 py-2.5 text-xs sm:text-sm font-bold ${statusBadgeClass}`}>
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
              <p className="text-sm font-bold text-slate-900">
                {contact?.customerName || 'কাস্টমার'}
              </p>
              {contact?.customerPhone && (
                <p className="text-slate-700 font-mono">{contact.customerPhone}</p>
              )}
              {contact?.deliveryAddress && (
                <p className="text-slate-600">{contact.deliveryAddress}</p>
              )}
              <p className="text-slate-500 pt-1">
                পেমেন্ট মাধ্যম: <strong>{order.paymentMethod.toUpperCase()}</strong>
              </p>
            </div>
          </div>

          {/* Itemized Table */}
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
                  const returnedQty = returnedMap.get(it.productId) || 0;
                  return (
                    <tr key={it.productId} className={returnedQty > 0 ? 'bg-orange-50/70' : ''}>
                      <td className="px-3 py-2.5">
                        <p className="font-semibold text-slate-900">{it.nameBn || it.name}</p>
                        {returnedQty > 0 && (
                          <p className="text-[11px] font-semibold text-red-700 mt-0.5">
                            ফেরত: {returnedQty} টি (রেখেছেন: {Math.max(0, it.quantity - returnedQty)} টি)
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center text-slate-700 whitespace-nowrap">
                        {it.measureLabel || `${it.quantity} ${it.unit}`}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatBDT(unitPrice)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                        {formatBDT(lineTotal)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Totals */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-1.5 text-xs">
            {order.originalSubtotal !== undefined && order.originalSubtotal > order.subtotal && (
              <div className="flex justify-between text-slate-600">
                <span>মূল পণ্যের দাম</span>
                <span className="font-mono tabular-nums">{formatBDT(order.originalSubtotal)}</span>
              </div>
            )}
            {order.returnedSubtotal !== undefined && order.returnedSubtotal > 0 && (
              <div className="flex justify-between text-red-700 font-semibold">
                <span>ফেরত পণ্যের দাম (বাদ)</span>
                <span className="font-mono tabular-nums">- {formatBDT(order.returnedSubtotal)}</span>
              </div>
            )}
            <div className="flex justify-between text-slate-700">
              <span>পণ্যের নেট মূল্য</span>
              <span className="font-mono tabular-nums font-medium">{formatBDT(order.subtotal)}</span>
            </div>
            <div className="flex justify-between text-slate-700">
              <span>ডেলিভারি চার্জ ({formatKg(order.totalWeightKg)})</span>
              <span className="font-mono tabular-nums font-medium">{formatBDT(order.deliveryCharge)}</span>
            </div>
            {order.platformFee > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>প্ল্যাটফর্ম ফি</span>
                <span className="font-mono tabular-nums">{formatBDT(order.platformFee)}</span>
              </div>
            )}
            {order.statutoryTax > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>ভ্যাট / ট্যাক্স</span>
                <span className="font-mono tabular-nums">{formatBDT(order.statutoryTax)}</span>
              </div>
            )}
            <div className="flex justify-between text-sm font-bold text-slate-900 pt-2 border-t border-slate-300">
              <span>
                {order.status === 'Delivered' || order.paymentStatus === 'collected'
                  ? 'সর্বমোট পরিশোধিত'
                  : 'সর্বমোট পরিশোধযোগ্য'}
              </span>
              <span className="font-mono tabular-nums text-base">{formatBDT(order.finalAmount)}</span>
            </div>
          </div>

          {order.returnReason && (
            <p className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              <strong>ফেরতের কারণ:</strong> {order.returnReason}
            </p>
          )}

          {canSeeShopDue && (
            <div className="space-y-2">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeShopDue}
                  onChange={(e) => setIncludeShopDue(e.target.checked)}
                  className="rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                />
                <span>অভ্যন্তরীণ দোকানের ডিউ স্ট্যাটাস লিংকে যোগ করুন (কাস্টমার কপিতে বন্ধ থাকে)</span>
              </label>
              {showShopDueInMemo && (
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
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
