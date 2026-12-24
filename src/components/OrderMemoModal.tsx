import React, { useMemo, useState } from 'react';
import {
  Bluetooth,
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Printer,
  Share2,
  X,
} from 'lucide-react';
import { Order, OrderPrivateContact } from '../types';
import { formatBDT, formatKg } from '../lib/i18n';
import {
  downloadMemoPdf,
  downloadMemoPng,
  formatShopPaymentMethod,
  getChromeOpenIntentUrl,
  getOrderLiveStatusSummary,
  isEmbeddedWebView,
  printThermalReceipt,
  printViaRawBt,
  renderMemoPngDataUrl,
  renderThermalReceiptDataUrl,
  shareMemoFile,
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
  const [paperWidth, setPaperWidth] = useState<58 | 80>(80);
  const [busyAction, setBusyAction] = useState<
    'png' | 'pdf' | 'share_png' | 'share_pdf' | 'preview_memo' | 'preview_thermal' | 'rawbt' | null
  >(null);
  const [includeShopDue, setIncludeShopDue] = useState(false);
  const [hintMessage, setHintMessage] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<{ title: string; dataUrl: string; kind: 'memo' | 'thermal' } | null>(null);

  const inWebView = useMemo(() => isEmbeddedWebView(), []);
  const chromeIntentUrl = useMemo(() => (inWebView ? getChromeOpenIntentUrl() : null), [inWebView]);

  const canSeeShopDue = (viewer === 'rider' || viewer === 'admin') && Boolean(order.shopPaymentStatus);
  const showShopDueInMemo = canSeeShopDue && includeShopDue;
  const exportOpts = { viewer, includeShopDue: showShopDueInMemo };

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

  const handleOpenPreview = async (kind: 'memo' | 'thermal') => {
    setBusyAction(kind === 'memo' ? 'preview_memo' : 'preview_thermal');
    setHintMessage(null);
    try {
      const dataUrl =
        kind === 'thermal'
          ? await renderThermalReceiptDataUrl(order, contact, paperWidth, exportOpts)
          : await renderMemoPngDataUrl(order, contact, exportOpts);
      setPreviewImage({
        title:
          kind === 'thermal'
            ? `${paperWidth}mm থার্মাল রিসিট (ছবি)`
            : 'অর্ডার মেমো (ছবি)',
        dataUrl,
        kind,
      });
    } catch {
      setHintMessage('ছবি তৈরি করা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePng = async () => {
    setBusyAction('png');
    setHintMessage(null);
    try {
      if (inWebView) {
        const res = await shareMemoFile(order, contact, 'png', exportOpts);
        if (res === 'unsupported') {
          await handleOpenPreview('memo');
          setHintMessage('অ্যাপ থেকে সরাসরি ডাউনলোড বন্ধ থাকলে নিচের ছবির ওপর চেপে ধরে (Long-press) সেভ করুন।');
        }
        return;
      }
      await downloadMemoPng(order, contact, exportOpts);
    } finally {
      setBusyAction(null);
    }
  };

  const handlePdf = async () => {
    setBusyAction('pdf');
    setHintMessage(null);
    try {
      if (inWebView) {
        const res = await shareMemoFile(order, contact, 'pdf', exportOpts);
        if (res === 'unsupported') {
          setHintMessage(
            'এই অ্যাপ থেকে সরাসরি PDF ডাউনলোড ব্লক করা আছে। "ছবি প্রিভিউ" থেকে চেপে ধরে সেভ করুন অথবা "Chrome-এ খুলুন" বাটনে ক্লিক করে PDF ডাউনলোড করুন।'
          );
          await handleOpenPreview('memo');
        }
        return;
      }
      await downloadMemoPdf(order, contact, exportOpts);
    } finally {
      setBusyAction(null);
    }
  };

  const handleShare = async (kind: 'png' | 'pdf' | 'thermal_png') => {
    setBusyAction(kind === 'pdf' ? 'share_pdf' : 'share_png');
    setHintMessage(null);
    try {
      const res = await shareMemoFile(order, contact, kind, exportOpts, paperWidth);
      if (res === 'unsupported') {
        await handleOpenPreview(kind === 'thermal_png' ? 'thermal' : 'memo');
        setHintMessage('সরাসরি শেয়ার সাপোর্ট না করলে ছবির ওপর চেপে ধরে (Long-press) সেভ করুন।');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleRawBtPrint = async () => {
    setBusyAction('rawbt');
    setHintMessage(null);
    try {
      await printViaRawBt(order, contact, paperWidth, exportOpts);
      setHintMessage(
        'RawBT অ্যাপ খোলা হয়েছে। ফোনে RawBT ইনস্টল না থাকলে "থার্মাল ছবি / শেয়ার" ব্যবহার করে যেকোনো ব্লুটুথ প্রিন্টার অ্যাপে প্রিন্ট করুন।'
      );
    } catch {
      await handleOpenPreview('thermal');
    } finally {
      setBusyAction(null);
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
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Live Memo Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {inWebView && (
            <div className="bg-blue-50 border border-blue-200 rounded-lg px-3.5 py-2.5 text-xs text-blue-900 space-y-1">
              <p className="font-bold">অ্যাপ (AppCreator24 / WebView) থেকে সেভ ও প্রিন্টের সহজ উপায়:</p>
              <p>
                অনেক অ্যান্ড্রয়েড অ্যাপ সরাসরি ফাইল ডাউনলোড বা প্রিন্ট আটকে রাখে। তাই নিচে থেকে{' '}
                <strong>শেয়ার/সেভ</strong>, <strong>ছবি প্রিভিউ (চেপে ধরে সেভ)</strong>,{' '}
                <strong>RawBT প্রিন্ট</strong> অথবা <strong>Chrome-এ খুলুন</strong> ব্যবহার করুন।
              </p>
            </div>
          )}

          {hintMessage && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2 text-xs text-amber-900 flex items-start justify-between gap-2">
              <span>{hintMessage}</span>
              <button
                type="button"
                onClick={() => setHintMessage(null)}
                className="text-amber-700 hover:text-amber-950 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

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
                <span>অভ্যন্তরীণ দোকানের ডিউ স্ট্যাটাস মেমো/প্রিন্টে যোগ করুন (কাস্টমার কপিতে বন্ধ থাকে)</span>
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

          {/* Inline Image Preview (Long-press to Save — works inside 100% of Android WebViews) */}
          {previewImage && (
            <div className="border-2 border-slate-300 rounded-xl p-3 bg-slate-100 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-800">{previewImage.title}</p>
                <button
                  type="button"
                  onClick={() => setPreviewImage(null)}
                  className="text-xs text-slate-600 hover:text-slate-900 font-medium cursor-pointer"
                >
                  বন্ধ করুন
                </button>
              </div>
              <p className="text-[11px] text-slate-600">
                ফোনে সেভ করতে ছবির ওপর ২ সেকেন্ড চেপে ধরুন (Long-press → Download/Save image) অথবা নিচে শেয়ার করুন।
              </p>
              <div className="bg-white rounded-lg p-2 border border-slate-200 overflow-auto max-h-96 flex justify-center">
                <img
                  src={previewImage.dataUrl}
                  alt={previewImage.title}
                  className={previewImage.kind === 'thermal' ? 'max-w-[280px] w-full h-auto' : 'w-full h-auto'}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleShare(previewImage.kind === 'thermal' ? 'thermal_png' : 'png')}
                  disabled={busyAction !== null}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 cursor-pointer disabled:opacity-60"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  শেয়ার / প্রিন্টার অ্যাপে পাঠান
                </button>
                {previewImage.kind === 'thermal' && (
                  <button
                    type="button"
                    onClick={() => void handleRawBtPrint()}
                    disabled={busyAction !== null}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-blue-700 text-white rounded-lg hover:bg-blue-800 cursor-pointer disabled:opacity-60"
                  >
                    <Bluetooth className="w-3.5 h-3.5" />
                    RawBT প্রিন্ট
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Actions Bar: PDF, PNG, Share, Preview, Thermal Printer, RawBT, Chrome */}
        <div className="border-t border-slate-200 bg-slate-50 px-4 py-3.5 space-y-2.5 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handlePdf()}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 cursor-pointer disabled:opacity-60"
              >
                <Download className="w-3.5 h-3.5" />
                {busyAction === 'pdf' ? 'তৈরি হচ্ছে...' : 'PDF ডাউনলোড'}
              </button>
              <button
                type="button"
                onClick={() => void handlePng()}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-800 text-white rounded-lg hover:bg-slate-900 cursor-pointer disabled:opacity-60"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                {busyAction === 'png' ? 'তৈরি হচ্ছে...' : 'PNG ডাউনলোড'}
              </button>
              <button
                type="button"
                onClick={() => void handleOpenPreview('memo')}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-slate-300 bg-white text-slate-800 rounded-lg hover:bg-slate-100 cursor-pointer disabled:opacity-60"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                {busyAction === 'preview_memo' ? 'তৈরি হচ্ছে...' : 'ছবি প্রিভিউ'}
              </button>
              <button
                type="button"
                onClick={() => void handleShare('pdf')}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-emerald-300 bg-emerald-50 text-emerald-800 rounded-lg hover:bg-emerald-100 cursor-pointer disabled:opacity-60"
              >
                <Share2 className="w-3.5 h-3.5" />
                {busyAction === 'share_pdf' ? 'অপেক্ষা...' : 'শেয়ার'}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <select
                value={paperWidth}
                onChange={(e) => setPaperWidth(Number(e.target.value) === 58 ? 58 : 80)}
                aria-label="Thermal paper width"
                className="px-2 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white text-slate-800"
              >
                <option value={58}>58mm</option>
                <option value={80}>80mm</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  if (inWebView) {
                    void handleRawBtPrint();
                    return;
                  }
                  printThermalReceipt(order, contact, paperWidth, exportOpts);
                }}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-slate-300 bg-white text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer disabled:opacity-60"
              >
                <Printer className="w-3.5 h-3.5" />
                {inWebView ? 'RawBT প্রিন্ট' : 'থার্মাল প্রিন্ট'}
              </button>
              {!inWebView && (
                <button
                  type="button"
                  onClick={() => void handleRawBtPrint()}
                  disabled={busyAction !== null}
                  title="অ্যান্ড্রয়েড ব্লুটুথ থার্মাল প্রিন্ট (RawBT)"
                  className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-semibold border border-blue-200 bg-blue-50 text-blue-800 rounded-lg hover:bg-blue-100 cursor-pointer disabled:opacity-60"
                >
                  <Bluetooth className="w-3.5 h-3.5" />
                  RawBT
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleOpenPreview('thermal')}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded-lg hover:bg-slate-100 cursor-pointer disabled:opacity-60"
              >
                {busyAction === 'preview_thermal' ? '...' : 'রিসিট ছবি'}
              </button>
            </div>
          </div>

          {chromeIntentUrl && (
            <div className="flex items-center justify-end">
              <a
                href={chromeIntentUrl}
                className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-blue-700 hover:text-blue-900 underline"
              >
                <ExternalLink className="w-3 h-3" />
                Chrome ব্রাউজারে খুলে সরাসরি প্রিন্ট / PDF ডাউনলোড করুন
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
