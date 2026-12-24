import React, { useMemo, useState } from 'react';
import { Check, Layers, Link2, Minus, Plus, ShoppingCart } from 'lucide-react';
import { AppLang, CartItem, Product, Shop } from '../../types';
import { COPY, formatBDT, formatKg } from '../../lib/i18n';
import {
  formatProductPackLabel,
  getProductPriceRange,
  getProductVariants,
  getUnitOption,
  inferUnitType,
  productSupportsCustomAmount,
} from '../../lib/units';
import { SafeImage } from '../SafeImage';
import { ProductCollageFrame } from './ProductCollageFrame';

export type CatalogViewMode = 'grid' | 'list';

interface ShopProductGridProps {
  products: Product[];
  shops: Shop[];
  cart: CartItem[];
  lang: AppLang;
  insideShop: boolean;
  groupByCategory: boolean;
  viewMode: CatalogViewMode;
  onAddToCart: (product: Product) => void;
  onUpdateCartQty: (productId: string, delta: number) => void;
  onOpenCustomAmount?: (product: Product) => void;
  onOpenProductDetail?: (product: Product) => void;
}

export const ShopProductGrid: React.FC<ShopProductGridProps> = ({
  products,
  shops,
  cart,
  lang,
  insideShop,
  groupByCategory,
  viewMode,
  onAddToCart,
  onUpdateCartQty,
  onOpenCustomAmount,
  onOpenProductDetail,
}) => {
  const t = COPY[lang];
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopyLink = async (e: React.MouseEvent, productId: string) => {
    e.stopPropagation();
    const url = `${window.location.origin}/product/${encodeURIComponent(productId)}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      }
      setCopiedId(productId);
      window.setTimeout(() => setCopiedId((prev) => (prev === productId ? null : prev)), 2000);
    } catch {
      // Ignore clipboard denial
    }
  };

  const cartItemByProductId = useMemo(() => {
    const map: Record<string, CartItem> = {};
    for (const item of cart) {
      map[item.product.productId] = item;
    }
    return map;
  }, [cart]);

  const qtyByProductId = useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of cart) {
      map[item.product.productId] = (map[item.product.productId] || 0) + item.quantity;
    }
    return map;
  }, [cart]);

  const shopById = useMemo(() => {
    const map = new Map<string, Shop>();
    for (const s of shops) map.set(s.shopId, s);
    return map;
  }, [shops]);

  const sections = useMemo(() => {
    if (!groupByCategory) {
      return [{ key: '__all__', label: '', items: products }];
    }
    const grouped = new Map<string, Product[]>();
    for (const prod of products) {
      const cat = prod.category || (lang === 'bn' ? 'অন্যান্য' : 'Other');
      if (!grouped.has(cat)) grouped.set(cat, []);
      grouped.get(cat)!.push(prod);
    }
    return Array.from(grouped.entries()).map(([cat, items]) => ({
      key: cat,
      label: cat,
      items,
    }));
  }, [products, groupByCategory, lang]);

  const renderAction = (product: Product, qtyInCart: number, compact = false) => {
    const variants = getProductVariants(product);
    if (variants.length > 0 && onOpenProductDetail) {
      const anyInStock = variants.some((v) => v.stock > 0);
      if (!anyInStock) {
        return (
          <span className="text-[11px] font-medium text-slate-400 whitespace-nowrap shrink-0">
            {t.outOfStock}
          </span>
        );
      }
      return (
        <button
          type="button"
          onClick={() => onOpenProductDetail(product)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-700 text-white text-xs font-semibold rounded-lg hover:bg-emerald-800 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          <Layers className="w-3.5 h-3.5" />
          <span>{lang === 'bn' ? (qtyInCart > 0 ? `সাইজ (${Number.isInteger(qtyInCart) ? qtyInCart : qtyInCart.toFixed(1)})` : 'সাইজ দেখুন') : 'Select size'}</span>
        </button>
      );
    }

    if (product.stock <= 0) {
      return (
        <span className="text-[11px] font-medium text-slate-400 whitespace-nowrap shrink-0">
          {t.outOfStock}
        </span>
      );
    }

    if (qtyInCart > 0) {
      const existingItem = cartItemByProductId[product.productId];
      if (existingItem?.customAmount && onOpenCustomAmount) {
        return (
          <button
            type="button"
            onClick={() => onOpenCustomAmount(product)}
            className="px-2.5 py-1.5 border border-emerald-700/40 bg-emerald-50 text-emerald-900 text-[11px] font-bold rounded-lg hover:bg-emerald-100 whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
          >
            {formatBDT(existingItem.customAmount)}
          </button>
        );
      }
      return (
        <div
          className="inline-flex items-center border border-emerald-700/30 bg-emerald-50 rounded-lg overflow-hidden shrink-0"
          role="group"
          aria-label={lang === 'bn' ? 'পরিমাণ পরিবর্তন' : 'Adjust quantity'}
        >
          <button
            type="button"
            onClick={() => onUpdateCartQty(product.productId, -1)}
            className="w-7 h-7 flex items-center justify-center text-emerald-800 hover:bg-emerald-100 cursor-pointer transition-colors"
            aria-label={lang === 'bn' ? 'কমান' : 'Decrease'}
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span className="w-6 text-center text-xs font-mono font-bold text-emerald-900 tabular-nums">
            {Number.isInteger(qtyInCart) ? qtyInCart : qtyInCart.toFixed(2)}
          </span>
          <button
            type="button"
            disabled={qtyInCart >= product.stock}
            onClick={() => onUpdateCartQty(product.productId, 1)}
            className="w-7 h-7 flex items-center justify-center text-emerald-800 hover:bg-emerald-100 disabled:opacity-35 cursor-pointer transition-colors"
            aria-label={lang === 'bn' ? 'বাড়ান' : 'Increase'}
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
      );
    }

    const canBuyByAmount = Boolean(onOpenCustomAmount && productSupportsCustomAmount(product));

    return (
      <div className="flex items-center gap-1.5 shrink-0">
        {canBuyByAmount && (
          <button
            type="button"
            onClick={() => onOpenCustomAmount?.(product)}
            title={lang === 'bn' ? 'টাকা দিয়ে পরিমাণ নির্ধারণ করুন' : 'Buy by custom BDT amount'}
            className="px-2 py-1.5 border border-emerald-700/40 bg-emerald-50 text-emerald-800 text-[11px] font-bold rounded-lg hover:bg-emerald-100 whitespace-nowrap cursor-pointer transition-colors"
          >
            {lang === 'bn' ? '৳ দিয়ে' : 'By ৳'}
          </button>
        )}
        <button
          type="button"
          onClick={() => onAddToCart(product)}
          className={`inline-flex items-center gap-1 bg-emerald-700 text-white text-xs font-semibold rounded-lg hover:bg-emerald-800 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
            compact ? 'px-2.5 py-1.5' : 'px-3 py-1.5'
          }`}
        >
          <ShoppingCart className="w-3.5 h-3.5" />
          <span>{lang === 'bn' ? 'যোগ' : 'Add'}</span>
        </button>
      </div>
    );
  };

  const renderGridCard = (product: Product) => {
    const variants = getProductVariants(product);
    const isMultiVariant = variants.length > 0;
    const priceRange = getProductPriceRange(product);
    const discount = Math.max(0, Number(product.discountPercent) || 0);
    const discountedPrice = product.price * (1 - discount / 100);
    const qtyInCart = qtyByProductId[product.productId] || 0;
    const shop = shopById.get(product.shopId);
    const displayName = lang === 'bn' ? product.nameBn || product.name : product.name;
    const secondaryName =
      lang === 'bn' && product.nameBn && product.name && product.nameBn !== product.name
        ? product.name
        : '';
    const isOutOfStock = isMultiVariant
      ? !variants.some((v) => v.stock > 0)
      : product.stock <= 0;

    return (
      <article
        key={product.productId}
        className={`group border rounded-xl overflow-hidden bg-white flex flex-col transition-colors ${
          qtyInCart > 0
            ? 'border-emerald-600/60'
            : 'border-slate-200 hover:border-slate-300'
        }`}
      >
        <div
          onClick={() => onOpenProductDetail?.(product)}
          className={`relative aspect-square bg-slate-50 overflow-hidden border-b border-slate-100 ${
            onOpenProductDetail ? 'cursor-pointer' : ''
          }`}
        >
          {isMultiVariant ? (
            <ProductCollageFrame
              variants={variants}
              fallbackSrc={product.imageUrl}
              alt={displayName}
              className="w-full h-full group-hover:scale-[1.02] transition-transform duration-200"
              showLabels
            />
          ) : (
            <SafeImage
              src={product.imageUrl}
              alt={displayName}
              className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
            />
          )}
          {!isMultiVariant && discount > 0 && (
            <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold font-mono tabular-nums">
              -{discount}%
            </span>
          )}
          {isMultiVariant && (
            <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-emerald-800/90 text-white text-[10px] font-semibold tabular-nums">
              {lang === 'bn' ? `${variants.length} সাইজ` : `${variants.length} sizes`}
            </span>
          )}
          <button
            type="button"
            onClick={(e) => void handleCopyLink(e, product.productId)}
            aria-label={lang === 'bn' ? 'পণ্যের লিংক কপি করুন' : 'Copy product link'}
            title={lang === 'bn' ? 'পণ্যের লিংক কপি করুন' : 'Copy product link'}
            className={`absolute top-2 right-2 w-7 h-7 rounded-full border shadow-xs flex items-center justify-center cursor-pointer transition-colors ${
              copiedId === product.productId
                ? 'bg-emerald-700 text-white border-emerald-700'
                : 'bg-white/90 text-slate-700 border-slate-200 hover:bg-white'
            }`}
          >
            {copiedId === product.productId ? <Check className="w-3.5 h-3.5" /> : <Link2 className="w-3.5 h-3.5" />}
          </button>
          {isOutOfStock && (
            <div className="absolute inset-0 bg-white/75 flex items-center justify-center">
              <span className="px-2.5 py-1 rounded bg-slate-900/85 text-white text-[11px] font-semibold">
                {t.outOfStock}
              </span>
            </div>
          )}
        </div>

        <div className="p-3.5 flex flex-col flex-1">
          <p className="text-xs font-semibold text-emerald-800 truncate tabular-nums">
            {isMultiVariant
              ? variants.map((v) => v.label).join(' · ')
              : formatProductPackLabel(product, lang)}
            {!isMultiVariant &&
              (() => {
                const tUnit = inferUnitType(product.unit, product.unitType);
                const showExtraWeight =
                  tUnit !== 'kg' && tUnit !== 'gram' && tUnit !== 'liter' && tUnit !== 'ml' && product.weightKg > 0;
                return showExtraWeight ? (
                  <span className="text-[11px] font-normal text-slate-500"> · {formatKg(product.weightKg)}</span>
                ) : null;
              })()}
            {!insideShop && shop ? (
              <span className="text-[11px] font-normal text-slate-500"> · {shop.nameBn || shop.name}</span>
            ) : null}
          </p>

          <h3
            onClick={() => onOpenProductDetail?.(product)}
            className={`text-sm font-semibold text-slate-900 leading-snug line-clamp-2 min-h-[2.5rem] mt-1 ${
              onOpenProductDetail ? 'cursor-pointer hover:text-emerald-800' : ''
            }`}
          >
            {displayName}
          </h3>

          {secondaryName && (
            <p className="text-[11px] text-slate-400 truncate mt-0.5">{secondaryName}</p>
          )}

          <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
            {isMultiVariant
              ? lang === 'bn'
                ? 'ক্লিক করে পরিমাণ সিলেক্ট করুন'
                : 'Tap to choose size'
              : product.stock > 0
                ? lang === 'bn'
                  ? `স্টক: ${product.stock} ${getUnitOption(inferUnitType(product.unit, product.unitType)).shortBn}`
                  : `${product.stock} in stock`
                : t.outOfStock}
          </p>

          <div className="mt-auto pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              {isMultiVariant ? (
                <>
                  <p className="font-mono text-sm font-bold text-slate-900 tabular-nums leading-tight">
                    {priceRange.isRange
                      ? `${formatBDT(priceRange.min)} – ${formatBDT(priceRange.max)}`
                      : formatBDT(priceRange.min)}
                  </p>
                  <p className="text-[10px] font-medium text-emerald-700 truncate leading-tight mt-0.5">
                    {lang === 'bn' ? `${variants.length}টি ভিন্ন ওজন/দাম` : `${variants.length} options`}
                  </p>
                </>
              ) : (
                <>
                  <p className="font-mono text-sm sm:text-[15px] font-bold text-slate-900 tabular-nums leading-tight">
                    {formatBDT(discountedPrice)}
                  </p>
                  <p className="text-[10px] font-medium text-slate-500 truncate tabular-nums leading-tight mt-0.5">
                    / {formatProductPackLabel(product, lang)}
                  </p>
                  {discount > 0 && (
                    <p className="font-mono text-[11px] text-slate-400 line-through tabular-nums leading-tight">
                      {formatBDT(product.price)}
                    </p>
                  )}
                </>
              )}
            </div>
            {renderAction(product, qtyInCart, true)}
          </div>
        </div>
      </article>
    );
  };

  const renderListRow = (product: Product) => {
    const variants = getProductVariants(product);
    const isMultiVariant = variants.length > 0;
    const priceRange = getProductPriceRange(product);
    const discount = Math.max(0, Number(product.discountPercent) || 0);
    const discountedPrice = product.price * (1 - discount / 100);
    const qtyInCart = qtyByProductId[product.productId] || 0;
    const shop = shopById.get(product.shopId);
    const displayName = lang === 'bn' ? product.nameBn || product.name : product.name;

    return (
      <article
        key={product.productId}
        className={`border rounded-xl bg-white p-3 flex items-center gap-3.5 transition-colors ${
          qtyInCart > 0
            ? 'border-emerald-600/60'
            : 'border-slate-200 hover:border-slate-300'
        }`}
      >
        <div
          onClick={() => onOpenProductDetail?.(product)}
          className={`relative w-20 h-20 sm:w-22 sm:h-22 rounded-lg overflow-hidden bg-slate-50 border border-slate-100 shrink-0 ${
            onOpenProductDetail ? 'cursor-pointer' : ''
          }`}
        >
          {isMultiVariant ? (
            <ProductCollageFrame
              variants={variants}
              fallbackSrc={product.imageUrl}
              alt={displayName}
              className="w-full h-full"
            />
          ) : (
            <SafeImage
              src={product.imageUrl}
              alt={displayName}
              className="w-full h-full object-cover"
            />
          )}
          {!isMultiVariant && discount > 0 && (
            <span className="absolute top-1 left-1 px-1 py-0.5 rounded bg-rose-600 text-white text-[9px] font-bold font-mono tabular-nums">
              -{discount}%
            </span>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p className="text-[11px] text-slate-500 truncate tabular-nums">
            {product.category} ·{' '}
            <span className="font-semibold text-emerald-800">
              {isMultiVariant ? variants.map((v) => v.label).join(', ') : formatProductPackLabel(product, lang)}
            </span>
            {!insideShop && shop ? ` · ${shop.nameBn || shop.name}` : ''}
          </p>
          <h3
            onClick={() => onOpenProductDetail?.(product)}
            className={`text-sm font-semibold text-slate-900 truncate mt-0.5 ${
              onOpenProductDetail ? 'cursor-pointer hover:text-emerald-800' : ''
            }`}
          >
            {displayName}
          </h3>
          {product.description && (
            <p className="text-xs text-slate-500 line-clamp-1 mt-0.5">{product.description}</p>
          )}
          <div className="flex items-baseline gap-2 mt-1.5">
            <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
              {isMultiVariant
                ? priceRange.isRange
                  ? `${formatBDT(priceRange.min)} – ${formatBDT(priceRange.max)}`
                  : formatBDT(priceRange.min)
                : formatBDT(discountedPrice)}
            </span>
            {!isMultiVariant && discount > 0 && (
              <span className="font-mono text-xs text-slate-400 line-through tabular-nums">
                {formatBDT(product.price)}
              </span>
            )}
            <span className="text-[11px] text-slate-500 tabular-nums">
              ·{' '}
              {isMultiVariant
                ? lang === 'bn'
                  ? `${variants.length} সাইজ`
                  : `${variants.length} sizes`
                : product.stock > 0
                  ? lang === 'bn'
                    ? `স্টক ${product.stock}`
                    : `${product.stock} left`
                  : t.outOfStock}
            </span>
          </div>
        </div>

        <div className="shrink-0">{renderAction(product, qtyInCart)}</div>
      </article>
    );
  };

  if (products.length === 0) {
    return (
      <div className="border border-dashed border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
        {lang === 'bn' ? 'কোনো পণ্য পাওয়া যায়নি।' : 'No matching products found.'}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {sections.map((section) => (
        <div key={section.key} className="space-y-4">
          {section.label && (
            <div className="flex items-baseline justify-between gap-3 pb-2 border-b border-slate-200">
              <h3 className="text-base font-bold text-slate-900">{section.label}</h3>
              <span className="text-xs text-slate-500 tabular-nums">
                {lang === 'bn' ? `${section.items.length} টি পণ্য` : `${section.items.length} items`}
              </span>
            </div>
          )}

          {viewMode === 'grid' ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-5">
              {section.items.map(renderGridCard)}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {section.items.map(renderListRow)}
            </div>
          )}
        </div>
      ))}
    </div>
  );
};
