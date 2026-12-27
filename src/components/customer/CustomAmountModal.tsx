import React, { useMemo, useState } from 'react';
import { Calculator, ShoppingCart, X } from 'lucide-react';
import { AppLang, Product } from '../../types';
import { formatBDT, formatKg } from '../../lib/i18n';
import {
  calculateAmountPurchase,
  calculateQuantityPurchase,
  formatProductPackLabel,
  getEffectiveUnitPrice,
  getUnitOption,
  inferUnitType,
} from '../../lib/units';
import { SafeImage } from '../SafeImage';

interface CustomAmountModalProps {
  product: Product;
  lang: AppLang;
  initialAmount?: number;
  minAmount?: number;
  onClose: () => void;
  onConfirm: (payload: {
    product: Product;
    quantity: number;
    customAmount: number;
    measureLabel: string;
  }) => void;
}

export const MIN_CUSTOM_AMOUNT_BDT = 20;

export const CustomAmountModal: React.FC<CustomAmountModalProps> = ({
  product,
  lang,
  initialAmount,
  minAmount = MIN_CUSTOM_AMOUNT_BDT,
  onClose,
  onConfirm,
}) => {
  const effectiveMin = Math.max(1, Math.round(Number(minAmount) || MIN_CUSTOM_AMOUNT_BDT));
  const presetAmounts = useMemo(() => {
    const base = [effectiveMin, Math.max(effectiveMin + 10, 30), Math.max(effectiveMin + 30, 50), Math.max(effectiveMin * 2, 100), Math.max(effectiveMin * 5, 200)];
    return Array.from(new Set(base.filter((v) => v >= effectiveMin))).slice(0, 4).sort((a, b) => a - b);
  }, [effectiveMin]);

  const [inputMode, setInputMode] = useState<'amount' | 'quantity'>('amount');
  const [amountStr, setAmountStr] = useState(
    String(Math.max(effectiveMin, Number(initialAmount) || effectiveMin))
  );
  const [qtyStr, setQtyStr] = useState('0.5');

  const unitType = inferUnitType(product.unit, product.unitType);
  const unitOpt = getUnitOption(unitType);
  const unitShort = lang === 'bn' ? unitOpt.shortBn : unitOpt.shortEn;
  const effPrice = getEffectiveUnitPrice(product.price, product.discountPercent);
  const displayName = lang === 'bn' ? product.nameBn || product.name : product.name;

  const calc = useMemo(() => {
    if (inputMode === 'amount') {
      return calculateAmountPurchase(product, Number(amountStr) || 0, lang);
    }
    return calculateQuantityPurchase(product, Number(qtyStr) || 0, lang);
  }, [inputMode, amountStr, qtyStr, product, lang]);

  const maxStockExceeded = calc.quantity > product.stock;
  const belowMinimum = calc.amountBDT < effectiveMin;
  const canConfirm = calc.quantity > 0 && !belowMinimum && !maxStockExceeded;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canConfirm) return;
    onConfirm({
      product,
      quantity: calc.quantity,
      customAmount: calc.amountBDT,
      measureLabel: calc.measureLabel,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[90] bg-slate-900/50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-5 sm:p-6 space-y-4 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-14 h-14 rounded-xl overflow-hidden border border-slate-200 bg-slate-50 shrink-0">
              <SafeImage src={product.imageUrl} alt={displayName} className="w-full h-full object-cover" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 truncate">{displayName}</h3>
              <p className="text-xs font-mono text-emerald-800 font-semibold mt-0.5 tabular-nums">
                {formatBDT(effPrice)} / {formatProductPackLabel(product, lang)}
              </p>
              <p className="text-[11px] text-slate-500 tabular-nums">
                {lang === 'bn'
                  ? `স্টক: ${product.stock} (${formatProductPackLabel(product, lang)})`
                  : `Stock: ${product.stock} (${formatProductPackLabel(product, lang)})`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode tabs */}
        <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg text-xs font-semibold">
          <button
            type="button"
            onClick={() => setInputMode('amount')}
            className={`py-2 rounded-md cursor-pointer transition-colors ${
              inputMode === 'amount'
                ? 'bg-white text-emerald-800 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {lang === 'bn' ? 'টাকা দিয়ে কিনুন (৳)' : 'Buy by Amount (৳)'}
          </button>
          <button
            type="button"
            onClick={() => setInputMode('quantity')}
            className={`py-2 rounded-md cursor-pointer transition-colors ${
              inputMode === 'quantity'
                ? 'bg-white text-emerald-800 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {lang === 'bn' ? `পরিমাণ দিয়ে (${unitShort})` : `Buy by ${unitShort}`}
          </button>
        </div>

        {inputMode === 'amount' ? (
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                {lang === 'bn'
                  ? `কত টাকার পণ্য নিতে চান? (সর্বনিম্ন ${effectiveMin} টাকা)`
                  : `How much (৳) would you like to buy? (Minimum ৳${effectiveMin})`}
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-base font-bold text-slate-500">
                  ৳
                </span>
                <input
                  type="number"
                  min={effectiveMin}
                  step="1"
                  required
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  className="w-full pl-9 pr-4 py-2.5 text-lg font-mono font-bold border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700"
                  placeholder={String(effectiveMin)}
                  autoFocus
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {presetAmounts.map((amt) => {
                const active = Number(amountStr) === amt;
                return (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setAmountStr(String(amt))}
                    className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg border cursor-pointer transition-colors ${
                      active
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-emerald-50 hover:border-emerald-300'
                    }`}
                  >
                    ৳{amt}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-700">
              {lang === 'bn'
                ? `কত ${unitShort} নিতে চান?`
                : `Enter amount in ${unitShort}`}
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min="0.05"
                step="0.05"
                required
                value={qtyStr}
                onChange={(e) => setQtyStr(e.target.value)}
                className="flex-1 px-3.5 py-2.5 text-lg font-mono font-bold border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700"
                placeholder="0.5"
                autoFocus
              />
              <span className="px-3 py-2.5 bg-slate-100 rounded-xl text-sm font-semibold text-slate-700 shrink-0">
                {unitShort}
              </span>
            </div>
          </div>
        )}

        {/* Auto-calculated live preview */}
        <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3.5 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-900">
            <Calculator className="w-3.5 h-3.5" />
            {lang === 'bn' ? 'অটোমেটিক হিসাব' : 'Automatic calculation'}
          </div>
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className="text-slate-700">
              {lang === 'bn' ? 'আপনি পাবেন:' : 'You get:'}
            </span>
            <span className="font-bold text-slate-900 text-base tabular-nums">
              {calc.measureLabel || '—'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-slate-600 font-mono tabular-nums">
            <span>{lang === 'bn' ? 'ডেলিভারি ওজন (চার্জের জন্য):' : 'Delivery weight:'}</span>
            <span>{formatKg(calc.weightKg)}</span>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-emerald-200/80">
            <span className="text-xs font-medium text-slate-700">
              {lang === 'bn' ? 'মোট দাম:' : 'Total price:'}
            </span>
            <span className="font-mono font-bold text-lg text-emerald-800 tabular-nums">
              {formatBDT(calc.amountBDT)}
            </span>
          </div>
        </div>

        {calc.amountBDT > 0 && belowMinimum && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            {lang === 'bn'
              ? `টাকা দিয়ে কেনার ক্ষেত্রে সর্বনিম্ন ${effectiveMin} টাকা থেকে অর্ডার করতে হবে।`
              : `Minimum purchase amount is ৳${effectiveMin}.`}
          </p>
        )}

        {maxStockExceeded && (
          <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {lang === 'bn'
              ? `দুঃখিত, এই পণ্যের স্টকে সর্বোচ্চ ${product.stock} (${product.unit}) আছে।`
              : `Exceeds available stock (${product.stock} × ${product.unit}).`}
          </p>
        )}

        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 text-xs font-semibold border border-slate-300 text-slate-700 rounded-xl hover:bg-slate-50 cursor-pointer"
          >
            {lang === 'bn' ? 'বাতিল' : 'Cancel'}
          </button>
          <button
            type="submit"
            disabled={!canConfirm}
            className="flex-[1.6] inline-flex items-center justify-center gap-1.5 py-2.5 bg-emerald-700 text-white text-xs sm:text-sm font-semibold rounded-xl hover:bg-emerald-800 disabled:opacity-45 cursor-pointer"
          >
            <ShoppingCart className="w-4 h-4" />
            {lang === 'bn'
              ? `কার্টে যোগ করুন (${formatBDT(calc.amountBDT)})`
              : `Add to cart (${formatBDT(calc.amountBDT)})`}
          </button>
        </div>
      </form>
    </div>
  );
};
