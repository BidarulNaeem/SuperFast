import { CartItem, FaultType, OrderItem, PlatformSettings, ReturnItem, WeightTier } from '../types';

export const DEFAULT_PLATFORM_SETTINGS: PlatformSettings = {
  settingsId: 'global',
  weightTiers: [
    { id: 't1', label: '0–30 kg', minKg: 0, maxKg: 30, customerCharge: 25, riderAllocation: 20, platformFee: 5 },
    { id: 't2', label: 'Above 30–60 kg', minKg: 30, maxKg: 60, customerCharge: 40, riderAllocation: 30, platformFee: 10 },
    { id: 't3', label: 'Above 60–80 kg', minKg: 60, maxKg: 80, customerCharge: 50, riderAllocation: 38, platformFee: 12 },
    { id: 't4', label: 'Above 80 kg', minKg: 80, maxKg: null, customerCharge: 80, riderAllocation: 60, platformFee: 20 },
  ],
  statutoryTaxPercent: 0,
  taxLabel: 'Statutory VAT / Tax (Bangladesh)',
  multiShopCheckoutEnabled: true,
  orderTimeoutMinutes: 10,
  paymentMethods: [
    { id: 'cod', label: 'Cash on Delivery', labelBn: 'ক্যাশ অন ডেলিভারি', enabled: true, requiresGateway: false },
    { id: 'bkash', label: 'bKash (Gateway Pending)', labelBn: 'বিকাশ (গেটওয়ে কনফিগারেশন বাকি)', enabled: false, requiresGateway: true },
    { id: 'nagad', label: 'Nagad (Gateway Pending)', labelBn: 'নগদ (গেটওয়ে কনফিগারেশন বাকি)', enabled: false, requiresGateway: true },
  ],
};

export interface PricingBreakdown {
  subtotal: number;
  totalWeightKg: number;
  tierId: string;
  tierLabel: string;
  deliveryCharge: number;
  riderAllocation: number;
  platformFee: number;
  statutoryTaxPercent: number;
  statutoryTax: number;
  finalAmount: number;
}

export interface ReturnPricingBreakdown {
  isPartialReturn: boolean;
  returnedItems: ReturnItem[];
  returnedWeightKg: number;
  returnedSubtotal: number;
  tierId: string;
  tierLabel: string;
  baseWeightCharge: number;
  returnFeeCharged: number;
  refundAmount: number;
}

export function normalizeWeightTiers(tiers?: WeightTier[]): WeightTier[] {
  const source = Array.isArray(tiers) && tiers.length > 0 ? tiers : DEFAULT_PLATFORM_SETTINGS.weightTiers;
  return source.map((tier) => {
    const isBaseTier = tier.id === 't1' || (tier.minKg === 0 && (tier.maxKg === 30 || tier.maxKg === null));
    if (!isBaseTier) return tier;
    const rawCharge = Number(tier.customerCharge);
    const rawFee = Number(tier.platformFee);
    const rawRider = Number(tier.riderAllocation);
    const customerCharge = Number.isFinite(rawCharge) && rawCharge >= 25 ? rawCharge : 25;
    const platformFee = Number.isFinite(rawFee) && rawFee >= 5 ? rawFee : 5;
    const riderAllocation =
      customerCharge === 25 && platformFee === 5
        ? 20
        : Number.isFinite(rawRider) && rawRider >= 20
          ? rawRider
          : Math.max(0, customerCharge - platformFee);
    return {
      ...tier,
      customerCharge,
      riderAllocation,
      platformFee,
    };
  });
}

export function normalizeDeliverySettings(settings: PlatformSettings): PlatformSettings {
  return {
    ...settings,
    weightTiers: normalizeWeightTiers(settings.weightTiers),
  };
}

export function matchWeightTier(weightKg: number, tiers: WeightTier[]): WeightTier {
  const safeWeight = Math.max(0, Number(weightKg) || 0);
  const active = normalizeWeightTiers(tiers);
  const sorted = [...active].sort((a, b) => a.minKg - b.minKg);

  for (const tier of sorted) {
    const aboveMin =
      safeWeight === 0
        ? tier.minKg === 0
        : safeWeight > tier.minKg || (tier.minKg === 0 && safeWeight <= (tier.maxKg ?? Infinity));
    const withinMax = tier.maxKg === null || safeWeight <= tier.maxKg;
    if (aboveMin && withinMax) {
      return tier;
    }
  }
  return sorted[sorted.length - 1];
}

export async function calculateOrderPricingServer(
  items: CartItem[],
  settings: PlatformSettings
): Promise<PricingBreakdown> {
  const normalized = normalizeDeliverySettings(settings);
  const payload = {
    items: items.map((c) => ({
      price: c.product.price,
      weightKg: c.product.weightKg,
      quantity: c.quantity,
      discountPercent: c.product.discountPercent || 0,
      ...(c.customAmount && c.customAmount > 0 ? { customAmount: c.customAmount } : {}),
    })),
    weightTiers: normalized.weightTiers,
    statutoryTaxPercent: normalized.statutoryTaxPercent,
  };

  try {
    const res = await fetch('/api/pricing/calculate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      return (await res.json()) as PricingBreakdown;
    }
  } catch {
    // Fallback strictly matches server logic if transient network blip happens
  }

  return calculatePricingLocalFallback(items, normalized.weightTiers, normalized.statutoryTaxPercent);
}

export function calculatePricingLocalFallback(
  items: CartItem[],
  tiers: WeightTier[],
  statutoryTaxPercent: number
): PricingBreakdown {
  let subtotal = 0;
  let totalWeightKg = 0;
  for (const item of items) {
    if (item.customAmount && item.customAmount > 0 && item.quantity > 0) {
      subtotal += item.customAmount;
    } else {
      const eff = item.product.price * (1 - (item.product.discountPercent || 0) / 100);
      subtotal += eff * item.quantity;
    }
    totalWeightKg += item.product.weightKg * item.quantity;
  }
  subtotal = Math.round(subtotal * 100) / 100;
  totalWeightKg = Math.round(totalWeightKg * 1000) / 1000;
  const matched = matchWeightTier(totalWeightKg, tiers);
  const statutoryTax = Math.round((subtotal + matched.platformFee) * (statutoryTaxPercent / 100) * 100) / 100;
  const finalAmount = Math.round((subtotal + matched.customerCharge + statutoryTax) * 100) / 100;
  return {
    subtotal,
    totalWeightKg,
    tierId: matched.id,
    tierLabel: matched.label,
    deliveryCharge: matched.customerCharge,
    riderAllocation: matched.riderAllocation,
    platformFee: matched.platformFee,
    statutoryTaxPercent,
    statutoryTax,
    finalAmount,
  };
}

/**
 * Authoritative weight-based return fee calculation via backend API.
 * Keeps return delivery charge strictly separate from the product refund amount.
 */
export async function calculateReturnPricingServer(
  orderItems: OrderItem[],
  selectedQuantities: Record<string, number>,
  faultType: FaultType,
  tiers: WeightTier[]
): Promise<ReturnPricingBreakdown> {
  const res = await fetch('/api/returns/calculate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderItems,
      selectedQuantities,
      faultType,
      weightTiers: tiers,
    }),
  });
  const data = (await res.json()) as ReturnPricingBreakdown & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Could not calculate return charge.');
  }
  return data;
}
