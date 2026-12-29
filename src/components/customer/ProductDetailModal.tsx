import React, { useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Link2, Minus, Plus, ShoppingCart, X } from 'lucide-react';
import { AppLang, Product, ProductVariant } from '../../types';
import { formatBDT, formatKg } from '../../lib/i18n';
import {
  formatProductPackLabel,
  getEffectiveUnitPrice,
  getMinOrderQty,
  getOrderQtyStep,
  getProductVariants,
  productSupportsCustomAmount,
  requiresEvenOrderQty,
  resolveProductForVariant,
  usesSingleImageForVariants,
} from '../../lib/units';
import { SafeImage } from '../SafeImage';
import { ProductCollageFrame } from './ProductCollageFrame';

interface ProductDetailModalProps {
  product: Product;
  lang: AppLang;
  onClose: () => void;
  onAddToCart: (product: Product, qty: number, variant?: ProductVariant) => void;
  onOpenCustomAmount?: (product: Product) => void;
}

export const ProductDetailModal: React.FC<ProductDetailModalProps> = ({
  product,
  lang,
  onClose,
  onAddToCart,
  onOpenCustomAmount,
}) => {
  const variants = useMemo(() => getProductVariants(product), [product]);
  const hasMultipleVariants = variants.length > 0;
  const singleSharedImage = usesSingleImageForVariants(product);
  const evenOnly = requiresEvenOrderQty(product);
  const qtyStep = getOrderQtyStep(product);
  const minQty = getMinOrderQty(product);

  // Slide 0 = framed collage photo (when multi-variant with separate images); Slides 1..N = individual variant photos
  const [slideIndex, setSlideIndex] = useState(0);
  const [selectedVariantId, setSelectedVariantId] = useState<string>('');
  const [qty, setQty] = useState(minQty);
  const [copiedProductLink, setCopiedProductLink] = useState(false);
  const touchStartXRef = useRef<number | null>(null);

  const handleCopyProductLink = async () => {
    const url = `${window.location.origin}/product/${encodeURIComponent(product.productId)}`;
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
      setCopiedProductLink(true);
      window.setTimeout(() => setCopiedProductLink(false), 2000);
    } catch {
      // Ignore clipboard denial
    }
  };

  const selectedVariant = useMemo(
    () => (selectedVariantId ? variants.find((v) => v.variantId === selectedVariantId) : undefined),
    [selectedVariantId, variants]
  );

  const activeProduct = useMemo(
    () => (selectedVariant ? resolveProductForVariant(product, selectedVariant) : product),
    [product, selectedVariant]
  );

  const priceRange = useMemo(() => {
    if (!hasMultipleVariants) {
      const eff = getEffectiveUnitPrice(product.price, product.discountPercent);
      return { min: eff, max: eff };
    }
    const prices = variants.map((v) => getEffectiveUnitPrice(v.price, v.discountPercent || 0));
    return { min: Math.min(...prices), max: Math.max(...prices) };
  }, [hasMultipleVariants, product.price, product.discountPercent, variants]);

  const totalSlides = hasMultipleVariants && !singleSharedImage ? variants.length + 1 : 1;

  const displayName = lang === 'bn' ? product.nameBn || product.name : product.name;
  const secondaryName =
    lang === 'bn' && product.nameBn && product.name && product.nameBn !== product.name
      ? product.name
      : '';

  const effPrice = getEffectiveUnitPrice(activeProduct.price, activeProduct.discountPercent);
  const hasDiscount = Number(activeProduct.discountPercent) > 0;

  const handleSelectVariant = (nextId: string) => {
    setSelectedVariantId(nextId);
    setQty(minQty);
    if (singleSharedImage) {
      setSlideIndex(0);
      return;
    }
    if (!nextId) {
      setSlideIndex(0);
      return;
    }
    const idx = variants.findIndex((v) => v.variantId === nextId);
    if (idx >= 0) {
      setSlideIndex(idx + 1);
    }
  };

  const goToSlide = (nextIdx: number) => {
    if (totalSlides <= 1) return;
    const wrapped = (nextIdx + totalSlides) % totalSlides;
    setSlideIndex(wrapped);
    if (hasMultipleVariants && !singleSharedImage) {
      if (wrapped === 0) {
        setSelectedVariantId('');
      } else {
        const target = variants[wrapped - 1];
        if (target) {
          setSelectedVariantId(target.variantId);
          setQty(minQty);
        }
      }
    }
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (totalSlides <= 1) return;
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (totalSlides <= 1 || touchStartXRef.current === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartXRef.current;
    const diff = endX - touchStartXRef.current;
    touchStartXRef.current = null;
    if (Math.abs(diff) > 40) {
      goToSlide(diff < 0 ? slideIndex + 1 : slideIndex - 1);
    }
  };

  const currentSlideVariant =
    hasMultipleVariants && !singleSharedImage && slideIndex > 0 ? variants[slideIndex - 1] : undefined;

  const canAddToCart = hasMultipleVariants
    ? Boolean(selectedVariant)
    : true;

  const handleAdd = () => {
    if (!canAddToCart) return;
    if (hasMultipleVariants && selectedVariant) {
      onAddToCart(product, qty, selectedVariant);
    } else {
      onAddToCart(product, qty);
    }
    onClose();
  };

  const canCustomAmount =
    Boolean(onOpenCustomAmount) &&
    (!hasMultipleVariants || Boolean(selectedVariant)) &&
    productSupportsCustomAmount(activeProduct);

  return (
    <div
      className="fixed inset-0 z-[85] bg-slate-900/55 flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg max-h-[92vh] overflow-y-auto shadow-2xl"
      >
        {/* Top Close Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 px-4 py-3 bg-white/95 backdrop-blur border-b border-slate-100">
          <p className="text-sm font-bold text-slate-900 truncate flex-1">{displayName}</p>
          <button
            type="button"
            onClick={() => void handleCopyProductLink()}
            title={lang === 'bn' ? 'পণ্যের লিংক কপি করুন' : 'Copy product link'}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer shrink-0 ${
              copiedProductLink
                ? 'bg-emerald-700 text-white border-emerald-700'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            {copiedProductLink ? <Check className="w-3.5 h-3.5" /> : <Link2 className="w-3.5 h-3.5" />}
            {copiedProductLink
              ? lang === 'bn'
                ? 'কপি হয়েছে'
                : 'Copied'
              : lang === 'bn'
                ? 'লিংক'
                : 'Link'}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Image / Framed Collage Slider */}
        <div className="p-4 pb-2 space-y-3">
          <div
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            className="relative aspect-[4/3] w-full rounded-xl overflow-hidden border border-slate-200 bg-slate-50 select-none"
          >
            {hasMultipleVariants && !singleSharedImage && slideIndex === 0 ? (
              <ProductCollageFrame
                variants={variants}
                fallbackSrc={product.imageUrl}
                alt={displayName}
                className="w-full h-full"
                showLabels
              />
            ) : currentSlideVariant ? (
              <div className="relative w-full h-full">
                <SafeImage
                  src={currentSlideVariant.imageUrl || product.imageUrl}
                  alt={`${displayName} - ${currentSlideVariant.label}`}
                  className="w-full h-full object-contain bg-white"
                />
                <span className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-md bg-slate-900/80 text-white text-xs font-semibold">
                  {currentSlideVariant.label} · {formatBDT(getEffectiveUnitPrice(currentSlideVariant.price, currentSlideVariant.discountPercent || 0))}
                </span>
              </div>
            ) : (
              <SafeImage
                src={product.imageUrl}
                alt={displayName}
                className="w-full h-full object-contain bg-white"
              />
            )}

            {totalSlides > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => goToSlide(slideIndex - 1)}
                  aria-label="Previous image"
                  className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white/90 border border-slate-200 shadow-sm flex items-center justify-center text-slate-800 hover:bg-white cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => goToSlide(slideIndex + 1)}
                  aria-label="Next image"
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white/90 border border-slate-200 shadow-sm flex items-center justify-center text-slate-800 hover:bg-white cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-slate-900/65 text-white text-[10px] font-mono tabular-nums">
                  {slideIndex + 1}/{totalSlides}
                </span>
              </>
            )}
          </div>

          {/* Slide Thumbnail Strip */}
          {hasMultipleVariants && !singleSharedImage && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => goToSlide(0)}
                className={`w-14 h-14 rounded-lg overflow-hidden border-2 shrink-0 cursor-pointer ${
                  slideIndex === 0 ? 'border-emerald-700' : 'border-slate-200 hover:border-slate-300'
                }`}
                title={lang === 'bn' ? 'সব অপশন' : 'All options'}
              >
                <ProductCollageFrame
                  variants={variants}
                  fallbackSrc={product.imageUrl}
                  alt={displayName}
                  className="w-full h-full"
                />
              </button>
              {variants.map((v, idx) => {
                const isActive = slideIndex === idx + 1;
                return (
                  <button
                    key={v.variantId}
                    type="button"
                    onClick={() => goToSlide(idx + 1)}
                    className={`relative w-14 h-14 rounded-lg overflow-hidden border-2 shrink-0 cursor-pointer bg-white ${
                      isActive ? 'border-emerald-700' : 'border-slate-200 hover:border-slate-300'
                    }`}
                    title={v.label}
                  >
                    <SafeImage
                      src={v.imageUrl || product.imageUrl}
                      alt={v.label}
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute inset-x-0 bottom-0 bg-slate-900/70 text-white text-[9px] font-semibold text-center truncate px-0.5">
                      {v.label}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Details & Variant Dropdown */}
        <div className="p-4 pt-2 space-y-4">
          <div>
            <p className="text-[11px] font-medium text-emerald-800">{product.category}</p>
            <h3 className="text-lg font-bold text-slate-900 leading-snug">{displayName}</h3>
            {secondaryName && (
              <p className="text-xs text-slate-500 mt-0.5">{secondaryName}</p>
            )}
            {product.description && (
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">{product.description}</p>
            )}
          </div>

          {hasMultipleVariants && (
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-800">
                {lang === 'bn' ? 'অপশন নির্বাচন করুন *' : 'Select option *'}
              </label>
              <select
                value={selectedVariantId}
                onChange={(e) => handleSelectVariant(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm font-medium border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700"
              >
                <option value="">
                  {lang === 'bn' ? '— অপশন সিলেক্ট করুন —' : '— Select option —'}
                </option>
                {variants.map((v) => {
                  const vPrice = getEffectiveUnitPrice(v.price, v.discountPercent || 0);
                  return (
                    <option key={v.variantId} value={v.variantId}>
                      {v.label} — {formatBDT(vPrice)}
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          {/* Price / Weight Summary */}
          <div className="flex items-center justify-between gap-3 bg-emerald-50/60 border border-emerald-200 rounded-xl p-3.5">
            <div>
              {hasMultipleVariants && !selectedVariant ? (
                <>
                  <p className="text-[11px] font-medium text-slate-600">
                    {lang === 'bn' ? 'দামের রেঞ্জ' : 'Price range'}
                  </p>
                  <p className="font-mono text-xl font-bold text-emerald-900 tabular-nums">
                    {priceRange.min === priceRange.max
                      ? formatBDT(priceRange.min)
                      : `${formatBDT(priceRange.min)} – ${formatBDT(priceRange.max)}`}
                  </p>
                </>
              ) : (
                <>
                  <p className="text-[11px] font-medium text-slate-600">
                    {lang === 'bn'
                      ? `দর (${formatProductPackLabel(activeProduct, lang)})`
                      : `Rate (${formatProductPackLabel(activeProduct, lang)})`}
                  </p>
                  <div className="flex items-baseline gap-2">
                    <p className="font-mono text-xl font-bold text-emerald-900 tabular-nums">
                      {formatBDT(effPrice)}
                    </p>
                    {hasDiscount && (
                      <p className="font-mono text-xs text-slate-400 line-through tabular-nums">
                        {formatBDT(activeProduct.price)}
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>

            <div className="text-right text-xs text-slate-600 tabular-nums">
              {hasMultipleVariants && !selectedVariant ? (
                <p className="font-semibold text-emerald-800">
                  {lang === 'bn' ? `${variants.length}টি অপশন` : `${variants.length} options`}
                </p>
              ) : (
                <p className="text-[11px] text-slate-600 font-mono">
                  {lang === 'bn' ? 'ওজন:' : 'Weight:'} {formatKg(activeProduct.weightKg)}
                </p>
              )}
            </div>
          </div>

          {(minQty > 1 || evenOnly) && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs font-semibold text-amber-900">
              {evenOnly
                ? lang === 'bn'
                  ? `এই পণ্যটি সর্বনিম্ন ${minQty}টি এবং শুধু জোড় সংখ্যায় (২, ৪, ৬...) অর্ডার করতে হবে।`
                  : `Minimum order is ${minQty}, in even quantities only (2, 4, 6...).`
                : lang === 'bn'
                  ? `এই পণ্যটি সর্বনিম্ন ${minQty}টি অর্ডার করতে হবে।`
                  : `Minimum order quantity for this product is ${minQty}.`}
            </div>
          )}

          {/* Quantity & Actions */}
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {(!hasMultipleVariants || selectedVariant) && (
              <div className="inline-flex items-center border border-slate-300 rounded-xl overflow-hidden shrink-0">
                <button
                  type="button"
                  disabled={qty <= minQty}
                  onClick={() => setQty((q) => Math.max(minQty, q - qtyStep))}
                  className="w-10 h-10 flex items-center justify-center text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  aria-label="Decrease"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className="w-10 text-center font-mono text-sm font-bold tabular-nums">
                  {qty}
                </span>
                <button
                  type="button"
                  onClick={() => setQty((q) => q + qtyStep)}
                  className="w-10 h-10 flex items-center justify-center text-slate-700 hover:bg-slate-100 cursor-pointer"
                  aria-label="Increase"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            )}

            {canCustomAmount && (
              <button
                type="button"
                onClick={() => {
                  onOpenCustomAmount?.(activeProduct);
                  onClose();
                }}
                className="px-3.5 h-10 border border-emerald-700/40 bg-emerald-50 text-emerald-800 text-xs font-bold rounded-xl hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
              >
                {lang === 'bn' ? '৳ দিয়ে কিনুন' : 'Buy by ৳'}
              </button>
            )}

            <button
              type="button"
              disabled={!canAddToCart}
              onClick={handleAdd}
              className="flex-1 min-w-[160px] h-10 inline-flex items-center justify-center gap-1.5 bg-emerald-700 text-white text-sm font-semibold rounded-xl hover:bg-emerald-800 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              <ShoppingCart className="w-4 h-4" />
              {hasMultipleVariants && !selectedVariant
                ? lang === 'bn'
                  ? 'অপশন সিলেক্ট করুন'
                  : 'Select an option'
                : lang === 'bn'
                  ? `কার্টে যোগ (${formatBDT(effPrice * qty)})`
                  : `Add (${formatBDT(effPrice * qty)})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
