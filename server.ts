import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import memoFileHandler from './api/memo-file.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '1mb' }));

interface WeightTier {
  id: string;
  label: string;
  minKg: number;
  maxKg: number | null;
  customerCharge: number;
  riderAllocation: number;
  platformFee: number;
}

const MULTI_SHOP_FEE_PER_SHOP = 0;
const CROSS_UNION_MIN_DELIVERY_CHARGE = 60;

const DEFAULT_WEIGHT_TIERS: WeightTier[] = [
  { id: 't1', label: '0–30 kg', minKg: 0, maxKg: 30, customerCharge: 20, riderAllocation: 13, platformFee: 7 },
  { id: 't2', label: 'Above 30–60 kg', minKg: 30, maxKg: 60, customerCharge: 40, riderAllocation: 30, platformFee: 10 },
  { id: 't3', label: 'Above 60–80 kg', minKg: 60, maxKg: 80, customerCharge: 50, riderAllocation: 38, platformFee: 12 },
  { id: 't4', label: 'Above 80 kg', minKg: 80, maxKg: null, customerCharge: 80, riderAllocation: 60, platformFee: 20 },
];

function calculateDeliveryPricing(
  items: Array<{
    price: number;
    weightKg: number;
    quantity: number;
    discountPercent?: number;
    customAmount?: number;
  }>,
  tiers: WeightTier[],
  statutoryTaxPercent: number,
  shopCount = 1,
  isCrossUnion = false
) {
  let subtotal = 0;
  let totalWeightKg = 0;

  for (const item of items) {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const unitPrice = Math.max(0, Number(item.price) || 0);
    const discount = Math.min(100, Math.max(0, Number(item.discountPercent) || 0));
    const effectivePrice = unitPrice * (1 - discount / 100);
    const weight = Math.max(0, Number(item.weightKg) || 0);
    const customAmt = Number(item.customAmount);
    if (Number.isFinite(customAmt) && customAmt > 0 && qty > 0) {
      subtotal += customAmt;
    } else {
      subtotal += effectivePrice * qty;
    }
    totalWeightKg += weight * qty;
  }

  subtotal = Math.round(subtotal * 100) / 100;
  totalWeightKg = Math.round(totalWeightKg * 1000) / 1000;

  const rawActiveTiers = Array.isArray(tiers) && tiers.length > 0 ? tiers : DEFAULT_WEIGHT_TIERS;
  const activeTiers = rawActiveTiers.map((tier) => {
    const isBaseTier = tier.id === 't1' || (tier.minKg === 0 && (tier.maxKg === 30 || tier.maxKg === null));
    if (!isBaseTier) return tier;
    const rawCharge = Number(tier.customerCharge);
    const rawFee = Number(tier.platformFee);
    const rawRider = Number(tier.riderAllocation);
    const isLegacyDefault25 = rawCharge === 25 && (rawFee === 7 || !Number.isFinite(rawFee));
    const customerCharge =
      isLegacyDefault25 || !Number.isFinite(rawCharge) || rawCharge < 20 ? 20 : rawCharge;
    const platformFee = Number.isFinite(rawFee) && rawFee >= 7 ? rawFee : 7;
    const riderAllocation =
      customerCharge === 20 && platformFee === 7
        ? 13
        : Number.isFinite(rawRider) && rawRider >= 0
          ? Math.max(0, customerCharge - platformFee)
          : Math.max(0, customerCharge - platformFee);
    return { ...tier, customerCharge, riderAllocation, platformFee };
  });
  const sorted = [...activeTiers].sort((a, b) => a.minKg - b.minKg);

  let matched = sorted[sorted.length - 1];
  for (const tier of sorted) {
    const aboveMin =
      totalWeightKg === 0
        ? tier.minKg === 0
        : totalWeightKg > tier.minKg || (tier.minKg === 0 && totalWeightKg <= (tier.maxKg ?? Infinity));
    const withinMax = tier.maxKg === null || totalWeightKg <= tier.maxKg;
    if (aboveMin && withinMax) {
      matched = tier;
      break;
    }
  }

  const safeShopCount = Math.max(1, Math.floor(Number(shopCount) || 1));
  const multiShopSurcharge = safeShopCount > 1 ? safeShopCount * MULTI_SHOP_FEE_PER_SHOP : 0;
  const tierDeliveryCharge = Number(matched.customerCharge) || 20;
  const crossUnionActive = Boolean(isCrossUnion);
  const crossUnionSurcharge = crossUnionActive
    ? Math.max(0, CROSS_UNION_MIN_DELIVERY_CHARGE - tierDeliveryCharge)
    : 0;
  const baseDeliveryCharge = tierDeliveryCharge + crossUnionSurcharge;
  const deliveryCharge = baseDeliveryCharge + multiShopSurcharge;
  const riderAllocation = (Number(matched.riderAllocation) || 13) + crossUnionSurcharge + multiShopSurcharge;
  const platformFee = Number(matched.platformFee) || 7;
  // Statutory tax is kept strictly separate from SuperFast platform fee
  const safeTaxPct = Math.min(50, Math.max(0, Number(statutoryTaxPercent) || 0));
  const statutoryTax = Math.round((subtotal + platformFee) * (safeTaxPct / 100) * 100) / 100;
  const finalAmount = Math.round((subtotal + deliveryCharge + statutoryTax) * 100) / 100;

  return {
    subtotal,
    totalWeightKg,
    tierId: matched.id,
    tierLabel: matched.label,
    deliveryCharge,
    baseDeliveryCharge,
    crossUnionSurcharge,
    isCrossUnion: crossUnionActive,
    multiShopSurcharge,
    shopCount: safeShopCount,
    riderAllocation,
    platformFee,
    statutoryTaxPercent: safeTaxPct,
    statutoryTax,
    finalAmount,
  };
}

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'superfast-api', locationMode: 'manual-hierarchical' });
});

app.get('/api/memo-file', (req, res) => {
  memoFileHandler(req, res);
});

// Weight-based return fee calculator (authoritative server-side logic)
// Exact SuperFast tiers: 0–30 kg = ৳20, >30–60 kg = ৳40, >60–80 kg = ৳50, >80 kg = ৳80
interface OrderItemInput {
  productId?: string;
  name?: string;
  unit?: string;
  price?: number;
  discountPercent?: number;
  weightKg?: number;
  quantity?: number;
  customAmount?: number;
}

const CANONICAL_RETURN_TIERS: WeightTier[] = [
  { id: 't1', label: '0–30 kg', minKg: 0, maxKg: 30, customerCharge: 20, riderAllocation: 15, platformFee: 5 },
  { id: 't2', label: 'Above 30–60 kg', minKg: 30, maxKg: 60, customerCharge: 40, riderAllocation: 30, platformFee: 10 },
  { id: 't3', label: 'Above 60–80 kg', minKg: 60, maxKg: 80, customerCharge: 50, riderAllocation: 38, platformFee: 12 },
  { id: 't4', label: 'Above 80 kg', minKg: 80, maxKg: null, customerCharge: 80, riderAllocation: 60, platformFee: 20 },
];

function computeReturnFeeBreakdown(
  orderItems: OrderItemInput[],
  selectedQuantities: Record<string, unknown>,
  faultType: string
) {
  if (!Array.isArray(orderItems) || orderItems.length === 0) {
    throw new Error('Order items are required.');
  }
  const allowedFaults = new Set(['voluntary', 'damaged_item', 'wrong_item', 'delivery_issue']);
  if (!allowedFaults.has(faultType)) {
    throw new Error('Invalid return fault category.');
  }

  let totalOrderedQty = 0;
  let totalReturnedQty = 0;
  let returnedWeightKg = 0;
  let returnedSubtotal = 0;

  const returnedItems: Array<{
    productId: string;
    name: string;
    unit: string;
    weightKg: number;
    unitPrice: number;
    quantity: number;
    lineWeightKg: number;
    lineSubtotal: number;
  }> = [];

  for (const item of orderItems.slice(0, 100)) {
    const productId = typeof item.productId === 'string' ? item.productId : '';
    const orderedQty = Math.max(0, Number(item.quantity) || 0);
    const unitWeight = Number(item.weightKg);
    const unitBasePrice = Number(item.price);
    const discount = Math.min(100, Math.max(0, Number(item.discountPercent) || 0));
    const customAmt = Number(item.customAmount);
    const hasCustomAmt = Number.isFinite(customAmt) && customAmt > 0;

    if (!productId || orderedQty <= 0 || !Number.isFinite(unitWeight) || unitWeight <= 0 || !Number.isFinite(unitBasePrice) || unitBasePrice < 0) {
      throw new Error('Invalid order item data.');
    }

    totalOrderedQty += orderedQty;
    const rawRequested = Number(selectedQuantities?.[productId] ?? 0);
    const requestedQty = Number.isFinite(rawRequested) ? rawRequested : 0;

    if (requestedQty < 0 || requestedQty > orderedQty + 0.0001) {
      throw new Error(`Invalid return quantity for item "${item.name || productId}".`);
    }
    if (requestedQty === 0) continue;

    const effectiveUnitPrice = Math.round(unitBasePrice * (1 - discount / 100) * 100) / 100;
    const lineWeightKg = Math.round(unitWeight * requestedQty * 1000) / 1000;
    const lineSubtotal = hasCustomAmt
      ? Math.round(customAmt * Math.min(1, requestedQty / orderedQty) * 100) / 100
      : Math.round(effectiveUnitPrice * requestedQty * 100) / 100;

    totalReturnedQty += requestedQty;
    returnedWeightKg += lineWeightKg;
    returnedSubtotal += lineSubtotal;

    returnedItems.push({
      productId,
      name: String(item.name || productId).slice(0, 140),
      unit: String(item.unit || 'unit').slice(0, 40),
      weightKg: unitWeight,
      unitPrice: effectiveUnitPrice,
      quantity: Math.round(requestedQty * 10000) / 10000,
      lineWeightKg,
      lineSubtotal,
    });
  }

  if (returnedItems.length === 0 || totalReturnedQty <= 0) {
    throw new Error('Select at least one product quantity to return.');
  }

  returnedWeightKg = Math.round(returnedWeightKg * 1000) / 1000;
  returnedSubtotal = Math.round(returnedSubtotal * 100) / 100;

  let matched = CANONICAL_RETURN_TIERS[3];
  if (returnedWeightKg <= 30) {
    matched = CANONICAL_RETURN_TIERS[0];
  } else if (returnedWeightKg <= 60) {
    matched = CANONICAL_RETURN_TIERS[1];
  } else if (returnedWeightKg <= 80) {
    matched = CANONICAL_RETURN_TIERS[2];
  }

  const baseWeightCharge = matched.customerCharge;
  // Voluntary returns carry exact weight-based charge; fault returns carry ৳0.
  // Return charge is kept strictly separate from product refund amount.
  const returnFeeCharged = faultType === 'voluntary' ? baseWeightCharge : 0;

  return {
    isPartialReturn: totalReturnedQty < totalOrderedQty,
    returnedItems,
    returnedWeightKg,
    returnedSubtotal,
    tierId: matched.id,
    tierLabel: matched.label,
    baseWeightCharge,
    returnFeeCharged,
    refundAmount: returnedSubtotal,
  };
}

app.post('/api/returns/calculate', (req, res) => {
  try {
    const { orderItems, selectedQuantities, faultType } = req.body ?? {};
    const breakdown = computeReturnFeeBreakdown(
      orderItems,
      selectedQuantities && typeof selectedQuantities === 'object' ? selectedQuantities : {},
      typeof faultType === 'string' ? faultType : 'voluntary'
    );
    res.json(breakdown);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid return payload.' });
  }
});

app.post('/api/returns/validate', (req, res) => {
  try {
    const { orderItems, selectedQuantities, faultType, claimedReturnFee, claimedReturnedWeightKg } = req.body ?? {};
    const breakdown = computeReturnFeeBreakdown(
      orderItems,
      selectedQuantities && typeof selectedQuantities === 'object' ? selectedQuantities : {},
      typeof faultType === 'string' ? faultType : 'voluntary'
    );
    if (claimedReturnFee !== undefined && Number(claimedReturnFee) !== breakdown.returnFeeCharged) {
      res.status(400).json({
        valid: false,
        error: `Return charge mismatch. Expected ৳${breakdown.returnFeeCharged} for ${breakdown.returnedWeightKg} kg (${breakdown.tierLabel}).`,
        expected: breakdown,
      });
      return;
    }
    if (
      claimedReturnedWeightKg !== undefined &&
      Math.abs(Number(claimedReturnedWeightKg) - breakdown.returnedWeightKg) > 0.01
    ) {
      res.status(400).json({
        valid: false,
        error: `Returned weight mismatch. Expected ${breakdown.returnedWeightKg} kg.`,
        expected: breakdown,
      });
      return;
    }
    res.json({ valid: true, ...breakdown });
  } catch (err) {
    res.status(400).json({
      valid: false,
      error: err instanceof Error ? err.message : 'Invalid return validation request.',
    });
  }
});

app.post('/api/pricing/calculate', (req, res) => {
  try {
    const { items, weightTiers, statutoryTaxPercent, shopCount, isCrossUnion } = req.body ?? {};
    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'At least one order item is required.' });
      return;
    }
    const sanitizedItems = items.slice(0, 100).map((it) => ({
      price: Number(it?.price),
      weightKg: Number(it?.weightKg),
      quantity: Number(it?.quantity),
      discountPercent: Number(it?.discountPercent ?? 0),
      customAmount: it?.customAmount !== undefined ? Number(it.customAmount) : undefined,
    }));
    const result = calculateDeliveryPricing(
      sanitizedItems,
      Array.isArray(weightTiers) ? weightTiers : DEFAULT_WEIGHT_TIERS,
      Number(statutoryTaxPercent ?? 0),
      Number(shopCount) || 1,
      Boolean(isCrossUnion)
    );
    res.json(result);
  } catch {
    res.status(400).json({ error: 'Invalid pricing calculation payload.' });
  }
});

// Stateless manual hierarchical location & shop-eligibility validator
// (Authoritative enforcement runs inside firestore.rules against live Firestore documents)
app.post('/api/location/validate-order', (req, res) => {
  try {
    const { locationChain, shop } = req.body ?? {};
    if (!Array.isArray(locationChain) || locationChain.length < 4) {
      res.status(400).json({
        valid: false,
        reason: 'Complete location hierarchy (District → Upazila → Village/Union → Neighborhood/Mohalla) is required.',
      });
      return;
    }
    for (const loc of locationChain) {
      if (!loc || typeof loc.locationId !== 'string' || !loc.isActive) {
        res.status(400).json({
          valid: false,
          reason: `Selected location "${loc?.name || loc?.locationId || 'unknown'}" is inactive or invalid.`,
        });
        return;
      }
    }
    for (let i = 1; i < locationChain.length; i++) {
      const parent = locationChain[i - 1];
      const child = locationChain[i];
      if (child.parentId !== parent.locationId) {
        res.status(400).json({
          valid: false,
          reason: 'Invalid parent-child location hierarchy selected.',
        });
        return;
      }
    }
    const leaf = locationChain[locationChain.length - 1];
    if (!shop || shop.isActive !== true || shop.isAvailable === false) {
      res.status(400).json({
        valid: false,
        code: 'shop_inactive',
        reason: 'Selected shop is currently inactive or unavailable.',
      });
      return;
    }
    if (shop.locationId !== leaf.locationId) {
      res.status(400).json({
        valid: false,
        code: 'location_mismatch',
        reason: 'Shop is not assigned to the selected delivery location.',
      });
      return;
    }
    res.json({
      valid: true,
      locationId: leaf.locationId,
      locationName: leaf.name,
    });
  } catch {
    res.status(400).json({ valid: false, reason: 'Unable to validate manual location hierarchy.' });
  }
});

async function startServer() {
  const port = Number(process.env.PORT) || 3000;
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`SuperFast server listening on http://localhost:${port}`);
  });
}

startServer();
