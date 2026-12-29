import { AppLang, CartItem, Product, ProductUnitType, ProductVariant } from '../types';

export interface UnitOption {
  value: ProductUnitType;
  labelBn: string;
  labelEn: string;
  shortBn: string;
  shortEn: string;
  defaultUnitTextBn: string;
  defaultUnitTextEn: string;
  defaultWeightKg: number;
  supportsAmountByDefault: boolean;
}

export const PRODUCT_UNIT_OPTIONS: UnitOption[] = [
  {
    value: 'kg',
    labelBn: 'কেজি (kg)',
    labelEn: 'Kilogram (kg)',
    shortBn: 'কেজি',
    shortEn: 'kg',
    defaultUnitTextBn: '1 কেজি',
    defaultUnitTextEn: '1 kg',
    defaultWeightKg: 1,
    supportsAmountByDefault: true,
  },
  {
    value: 'gram',
    labelBn: 'গ্রাম (g)',
    labelEn: 'Gram (g)',
    shortBn: 'গ্রাম',
    shortEn: 'g',
    defaultUnitTextBn: '100 গ্রাম',
    defaultUnitTextEn: '100 g',
    defaultWeightKg: 0.1,
    supportsAmountByDefault: true,
  },
  {
    value: 'piece',
    labelBn: 'পিস (Piece)',
    labelEn: 'Piece (pcs)',
    shortBn: 'পিস',
    shortEn: 'pcs',
    defaultUnitTextBn: '1 পিস',
    defaultUnitTextEn: '1 pcs',
    defaultWeightKg: 0.25,
    supportsAmountByDefault: false,
  },
  {
    value: 'yard',
    labelBn: 'গজ (Yard)',
    labelEn: 'Yard (yd)',
    shortBn: 'গজ',
    shortEn: 'yd',
    defaultUnitTextBn: '1 গজ',
    defaultUnitTextEn: '1 yard',
    defaultWeightKg: 0.2,
    supportsAmountByDefault: true,
  },
  {
    value: 'meter',
    labelBn: 'মিটার (Meter)',
    labelEn: 'Meter (m)',
    shortBn: 'মিটার',
    shortEn: 'm',
    defaultUnitTextBn: '1 মিটার',
    defaultUnitTextEn: '1 meter',
    defaultWeightKg: 0.2,
    supportsAmountByDefault: true,
  },
  {
    value: 'liter',
    labelBn: 'লিটার (Liter)',
    labelEn: 'Liter (L)',
    shortBn: 'লিটার',
    shortEn: 'L',
    defaultUnitTextBn: '1 লিটার',
    defaultUnitTextEn: '1 liter',
    defaultWeightKg: 1,
    supportsAmountByDefault: true,
  },
  {
    value: 'ml',
    labelBn: 'মিলি লিটার (ml)',
    labelEn: 'Milliliter (ml)',
    shortBn: 'মি.লি.',
    shortEn: 'ml',
    defaultUnitTextBn: '500 মি.লি.',
    defaultUnitTextEn: '500 ml',
    defaultWeightKg: 0.5,
    supportsAmountByDefault: true,
  },
  {
    value: 'dozen',
    labelBn: 'ডজন (Dozen)',
    labelEn: 'Dozen (dz)',
    shortBn: 'ডজন',
    shortEn: 'dozen',
    defaultUnitTextBn: '1 ডজন',
    defaultUnitTextEn: '1 dozen',
    defaultWeightKg: 0.75,
    supportsAmountByDefault: false,
  },
  {
    value: 'packet',
    labelBn: 'প্যাকেট (Packet)',
    labelEn: 'Packet (pkt)',
    shortBn: 'প্যাকেট',
    shortEn: 'pkt',
    defaultUnitTextBn: '1 প্যাকেট',
    defaultUnitTextEn: '1 packet',
    defaultWeightKg: 0.25,
    supportsAmountByDefault: false,
  },
  {
    value: 'bottle',
    labelBn: 'বোতল (Bottle)',
    labelEn: 'Bottle',
    shortBn: 'বোতল',
    shortEn: 'bottle',
    defaultUnitTextBn: '1 বোতল',
    defaultUnitTextEn: '1 bottle',
    defaultWeightKg: 0.5,
    supportsAmountByDefault: false,
  },
  {
    value: 'box',
    labelBn: 'বক্স (Box)',
    labelEn: 'Box',
    shortBn: 'বক্স',
    shortEn: 'box',
    defaultUnitTextBn: '1 বক্স',
    defaultUnitTextEn: '1 box',
    defaultWeightKg: 0.5,
    supportsAmountByDefault: false,
  },
  {
    value: 'bundle',
    labelBn: 'আঁটি / বান্ডিল (Bundle)',
    labelEn: 'Bundle',
    shortBn: 'আঁটি',
    shortEn: 'bundle',
    defaultUnitTextBn: '1 আঁটি',
    defaultUnitTextEn: '1 bundle',
    defaultWeightKg: 0.25,
    supportsAmountByDefault: false,
  },
  {
    value: 'custom',
    labelBn: 'অন্যান্য (Custom)',
    labelEn: 'Other (Custom)',
    shortBn: 'ইউনিট',
    shortEn: 'unit',
    defaultUnitTextBn: '1 ইউনিট',
    defaultUnitTextEn: '1 unit',
    defaultWeightKg: 0.5,
    supportsAmountByDefault: true,
  },
];

export function getUnitOption(unitType?: ProductUnitType): UnitOption {
  return (
    PRODUCT_UNIT_OPTIONS.find((u) => u.value === unitType) ||
    PRODUCT_UNIT_OPTIONS[0]
  );
}

/** Infer unitType for legacy products that only have a free-text `unit` string. */
export function inferUnitType(unitText?: string, unitType?: ProductUnitType): ProductUnitType {
  if (unitType && PRODUCT_UNIT_OPTIONS.some((u) => u.value === unitType)) {
    return unitType;
  }
  const lower = (unitText || '').toLowerCase();
  if (/(^|\s|\d)(kg|কেজি|kilo)/.test(lower)) return 'kg';
  if (/(^|\s|\d)(gm|gram|গ্রাম|g\b)/.test(lower)) return 'gram';
  if (/(^|\s|\d)(yard|গজ|yd\b)/.test(lower)) return 'yard';
  if (/(^|\s|\d)(meter|metre|মিটার|m\b)/.test(lower)) return 'meter';
  if (/(^|\s|\d)(liter|litre|লিটার|ltr|l\b)/.test(lower)) return 'liter';
  if (/(^|\s|\d)(ml|মি\.?লি)/.test(lower)) return 'ml';
  if (/(dozen|ডজন|dz)/.test(lower)) return 'dozen';
  if (/(packet|প্যাকেট|pkt|pack)/.test(lower)) return 'packet';
  if (/(bottle|বোতল)/.test(lower)) return 'bottle';
  if (/(box|বক্স)/.test(lower)) return 'box';
  if (/(bundle|আঁটি|বান্ডিল)/.test(lower)) return 'bundle';
  if (/(pc|pcs|piece|পিস|টি)/.test(lower)) return 'piece';
  return 'custom';
}

export function productSupportsCustomAmount(product: Pick<Product, 'allowCustomAmount' | 'price'>): boolean {
  if ((Number(product.price) || 0) <= 0) return false;
  return product.allowCustomAmount === true;
}

export function getEffectiveUnitPrice(price: number, discountPercent = 0): number {
  const safePrice = Math.max(0, Number(price) || 0);
  const safeDiscount = Math.min(90, Math.max(0, Number(discountPercent) || 0));
  return Math.round(safePrice * (1 - safeDiscount / 100) * 100) / 100;
}

/** Check if a unit string already includes a Latin or Bengali numeric quantity. */
export function hasNumericQuantity(unitText?: string): boolean {
  return /[\d০-৯]/.test(unitText || '');
}

/** Extract numeric multiplier prefix from a unit string (e.g. "500 গ্রাম" -> 500, "2 kg" -> 2, "1 গজ" -> 1). */
export function extractUnitBaseNumber(unitText?: string): number {
  const match = (unitText || '').match(/(\d+(?:\.\d+)?)/);
  const num = match ? Number(match[1]) : 1;
  return Number.isFinite(num) && num > 0 ? num : 1;
}

function fmtNum(val: number, maxDecimals = 2): string {
  if (!Number.isFinite(val)) return '0';
  return val.toLocaleString('en-BD', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  });
}

/**
 * Formats a product's pack size / selling quantity cleanly even when `unit` only
 * contains a bare unit word like "Kg" or "Litre" without a number (e.g. derives
 * "2 লিটার" from unit="Litre", weightKg=2, or "500 গ্রাম" from unit="Kg", weightKg=0.5).
 */
export function formatProductPackLabel(
  product: Pick<Product, 'unit' | 'unitType' | 'weightKg'>,
  lang: AppLang
): string {
  const raw = (product.unit || '').trim();
  const inferred = inferUnitType(raw, product.unitType);
  const opt = getUnitOption(inferred);

  if (raw && hasNumericQuantity(raw)) {
    return raw;
  }

  const w = Number(product.weightKg) || 0;
  if (w > 0) {
    if (inferred === 'kg' || inferred === 'gram') {
      if (w < 1) {
        const g = Math.round(w * 1000);
        return lang === 'bn' ? `${g} গ্রাম` : `${g} g`;
      }
      return lang === 'bn' ? `${fmtNum(w, 2)} কেজি` : `${fmtNum(w, 2)} kg`;
    }
    if (inferred === 'liter' || inferred === 'ml') {
      if (w < 1) {
        const ml = Math.round(w * 1000);
        return lang === 'bn' ? `${ml} মি.লি.` : `${ml} ml`;
      }
      return lang === 'bn' ? `${fmtNum(w, 2)} লিটার` : `${fmtNum(w, 2)} L`;
    }
  }

  if (raw) {
    return `1 ${lang === 'bn' ? opt.shortBn : raw}`;
  }
  return lang === 'bn' ? opt.defaultUnitTextBn : opt.defaultUnitTextEn;
}

/**
 * Formats the exact physical quantity a customer gets (e.g. 0.2 kg -> "200 গ্রাম",
 * 0.25 yard -> "0.25 গজ", 1.5 liter -> "1.5 লিটার").
 * When `unitText` has no numeric prefix (e.g. bare "Kg" or "Litre"), uses `weightKg`
 * for weight/volume units so pack sizes like 500 গ্রাম or 2 লিটার display accurately.
 */
export function formatMeasureQuantity(
  quantity: number,
  unitText: string,
  unitType: ProductUnitType | undefined,
  lang: AppLang,
  weightKg?: number
): string {
  const inferred = inferUnitType(unitText, unitType);
  const explicitNum = hasNumericQuantity(unitText);
  const fallbackWeight = Number(weightKg) || 0;
  const useWeightFallback =
    !explicitNum &&
    fallbackWeight > 0 &&
    (inferred === 'kg' || inferred === 'gram' || inferred === 'liter' || inferred === 'ml');

  const baseQty = useWeightFallback
    ? inferred === 'gram' || inferred === 'ml'
      ? fallbackWeight * 1000
      : fallbackWeight
    : extractUnitBaseNumber(unitText);
  const totalUnits = Math.max(0, quantity * baseQty);
  const opt = getUnitOption(inferred);

  if (inferred === 'kg') {
    if (totalUnits < 1) {
      const grams = Math.round(totalUnits * 1000);
      return lang === 'bn' ? `${grams} গ্রাম` : `${grams} g`;
    }
    return lang === 'bn' ? `${fmtNum(totalUnits, 3)} কেজি` : `${fmtNum(totalUnits, 3)} kg`;
  }

  if (inferred === 'gram') {
    if (totalUnits >= 1000) {
      const kgs = totalUnits / 1000;
      return lang === 'bn' ? `${fmtNum(kgs, 3)} কেজি` : `${fmtNum(kgs, 3)} kg`;
    }
    return lang === 'bn' ? `${Math.round(totalUnits)} গ্রাম` : `${Math.round(totalUnits)} g`;
  }

  if (inferred === 'liter') {
    if (totalUnits < 1) {
      const ml = Math.round(totalUnits * 1000);
      return lang === 'bn' ? `${ml} মি.লি.` : `${ml} ml`;
    }
    return lang === 'bn' ? `${fmtNum(totalUnits, 2)} লিটার` : `${fmtNum(totalUnits, 2)} L`;
  }

  if (inferred === 'ml') {
    if (totalUnits >= 1000) {
      return lang === 'bn' ? `${fmtNum(totalUnits / 1000, 2)} লিটার` : `${fmtNum(totalUnits / 1000, 2)} L`;
    }
    return lang === 'bn' ? `${Math.round(totalUnits)} মি.লি.` : `${Math.round(totalUnits)} ml`;
  }

  if (inferred === 'yard') {
    return lang === 'bn' ? `${fmtNum(totalUnits, 2)} গজ` : `${fmtNum(totalUnits, 2)} yard`;
  }

  if (inferred === 'meter') {
    return lang === 'bn' ? `${fmtNum(totalUnits, 2)} মিটার` : `${fmtNum(totalUnits, 2)} m`;
  }

  const label = lang === 'bn' ? opt.shortBn : opt.shortEn;
  return `${fmtNum(totalUnits, 2)} ${label}`;
}

export interface AmountCalculation {
  amountBDT: number;
  effectiveUnitPrice: number;
  quantity: number;
  weightKg: number;
  measureLabel: string;
}

export function calculateAmountPurchase(
  product: Pick<Product, 'price' | 'discountPercent' | 'weightKg' | 'unit' | 'unitType'>,
  amountBDT: number,
  lang: AppLang
): AmountCalculation {
  const effectiveUnitPrice = getEffectiveUnitPrice(product.price, product.discountPercent);
  const safeAmount = Math.max(0, Math.round((Number(amountBDT) || 0) * 100) / 100);
  if (effectiveUnitPrice <= 0 || safeAmount <= 0) {
    return {
      amountBDT: 0,
      effectiveUnitPrice,
      quantity: 0,
      weightKg: 0,
      measureLabel: '',
    };
  }
  const rawQty = safeAmount / effectiveUnitPrice;
  const quantity = Math.max(0.001, Math.round(rawQty * 10000) / 10000);
  const weightKg = Math.max(0.005, Math.round(product.weightKg * quantity * 1000) / 1000);
  const measureLabel = formatMeasureQuantity(quantity, product.unit, product.unitType, lang, product.weightKg);
  return {
    amountBDT: safeAmount,
    effectiveUnitPrice,
    quantity,
    weightKg,
    measureLabel,
  };
}

export function calculateQuantityPurchase(
  product: Pick<Product, 'price' | 'discountPercent' | 'weightKg' | 'unit' | 'unitType'>,
  rawUnitAmount: number,
  lang: AppLang
): AmountCalculation {
  const effectiveUnitPrice = getEffectiveUnitPrice(product.price, product.discountPercent);
  const baseQty = extractUnitBaseNumber(product.unit);
  const safeUnits = Math.max(0, Number(rawUnitAmount) || 0);
  if (effectiveUnitPrice <= 0 || safeUnits <= 0) {
    return {
      amountBDT: 0,
      effectiveUnitPrice,
      quantity: 0,
      weightKg: 0,
      measureLabel: '',
    };
  }
  const quantity = Math.max(0.001, Math.round((safeUnits / baseQty) * 10000) / 10000);
  const amountBDT = Math.round(effectiveUnitPrice * quantity * 100) / 100;
  const weightKg = Math.max(0.005, Math.round(product.weightKg * quantity * 1000) / 1000);
  const measureLabel = formatMeasureQuantity(quantity, product.unit, product.unitType, lang, product.weightKg);
  return {
    amountBDT,
    effectiveUnitPrice,
    quantity,
    weightKg,
    measureLabel,
  };
}

export function getProductVariants(product: Pick<Product, 'hasVariants' | 'variants'>): ProductVariant[] {
  if (!product.hasVariants || !Array.isArray(product.variants)) return [];
  return product.variants.filter(
    (v) => v && typeof v.variantId === 'string' && v.label && Number(v.price) > 0
  );
}

export function getProductPriceRange(
  product: Pick<Product, 'price' | 'discountPercent' | 'hasVariants' | 'variants'>
): { min: number; max: number; isRange: boolean } {
  const vars = getProductVariants(product);
  if (vars.length === 0) {
    const eff = getEffectiveUnitPrice(product.price, product.discountPercent);
    return { min: eff, max: eff, isRange: false };
  }
  const prices = vars.map((v) => getEffectiveUnitPrice(v.price, v.discountPercent || 0));
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  return { min, max, isRange: min !== max };
}

export function usesSingleImageForVariants(
  product: Pick<Product, 'useSingleImageForVariants'>
): boolean {
  return product.useSingleImageForVariants === true;
}

export function requiresEvenOrderQty(
  product: Pick<Product, 'hasMinOrderQty' | 'requireEvenQty'>
): boolean {
  return product.hasMinOrderQty === true && product.requireEvenQty === true;
}

export function getOrderQtyStep(
  product: Pick<Product, 'hasMinOrderQty' | 'requireEvenQty'>
): number {
  return requiresEvenOrderQty(product) ? 2 : 1;
}

export function getMinOrderQty(
  product: Pick<Product, 'hasMinOrderQty' | 'minOrderQty' | 'requireEvenQty'>
): number {
  if (product.hasMinOrderQty !== true) return 1;
  const raw = Math.floor(Number(product.minOrderQty));
  let safe = !Number.isFinite(raw) || raw < 1 ? 1 : Math.min(1000, raw);
  if (product.requireEvenQty === true && safe % 2 !== 0) {
    safe = safe + 1 <= 1000 ? safe + 1 : 1000;
  }
  return safe;
}

export function resolveProductForVariant(product: Product, variant: ProductVariant): Product {
  return {
    ...product,
    price: Number(variant.price) || 0,
    discountPercent: Math.min(90, Math.max(0, Number(variant.discountPercent) || 0)),
    unit: variant.label,
    weightKg: Math.max(0.01, Number(variant.weightKg) || product.weightKg || 0.5),
    stock: Math.max(0, Math.floor(Number(variant.stock) || 0)),
    imageUrl: product.useSingleImageForVariants ? product.imageUrl : variant.imageUrl || product.imageUrl,
  };
}

export function getCartItemKey(
  item: Pick<CartItem, 'product' | 'variantId'>
): string {
  return item.variantId ? `${item.product.productId}__${item.variantId}` : item.product.productId;
}

export function getCartLineUnitPrice(item: Pick<CartItem, 'product'>): number {
  return getEffectiveUnitPrice(item.product.price, item.product.discountPercent || 0);
}

export function getCartLineTotal(item: Pick<CartItem, 'product' | 'quantity' | 'customAmount'>): number {
  if (item.customAmount && item.customAmount > 0 && item.quantity > 0) {
    return Math.round(item.customAmount * 100) / 100;
  }
  return Math.round(getCartLineUnitPrice(item) * item.quantity * 100) / 100;
}
