import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import nodemailer from 'nodemailer';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '1mb' }));

// Ephemeral HMAC key fallback (never persisted to disk or client bundle)
const OTP_SIGNING_SECRET =
  process.env.EMAIL_OTP_SECRET && process.env.EMAIL_OTP_SECRET.trim().length >= 16
    ? process.env.EMAIL_OTP_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

function isSmtpConfigured(): boolean {
  return Boolean(
    process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim()
  );
}

interface PendingOtpEntry {
  otpHash: string;
  salt: string;
  expiresAt: number;
  lastSentAt: number;
  attempts: number;
}

const pendingEmailOtps = new Map<string, PendingOtpEntry>();
const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_COOLDOWN_MS = 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;

function hashOtpCode(otp: string, salt: string): string {
  return crypto.createHmac('sha256', OTP_SIGNING_SECRET).update(`${salt}:${otp}`).digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

function signEmailVerificationToken(email: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      email: email.toLowerCase(),
      exp: Date.now() + 15 * 60 * 1000,
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', OTP_SIGNING_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyEmailVerificationToken(token: string, expectedEmail: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', OTP_SIGNING_SECRET)
    .update(payload)
    .digest('base64url');
  if (sig.length !== expectedSig.length) return false;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      email?: string;
      exp?: number;
    };
    return (
      typeof parsed.email === 'string' &&
      parsed.email === expectedEmail.toLowerCase() &&
      typeof parsed.exp === 'number' &&
      parsed.exp > Date.now()
    );
  } catch {
    return false;
  }
}

function isValidGmailAddress(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const clean = raw.trim().toLowerCase();
  return clean.length >= 11 && clean.length <= 200 && /^[a-z0-9._%+-]+@gmail\.com$/.test(clean);
}

interface WeightTier {
  id: string;
  label: string;
  minKg: number;
  maxKg: number | null;
  customerCharge: number;
  riderAllocation: number;
  platformFee: number;
}

const DEFAULT_WEIGHT_TIERS: WeightTier[] = [
  { id: 't1', label: '0–30 kg', minKg: 0, maxKg: 30, customerCharge: 20, riderAllocation: 15, platformFee: 5 },
  { id: 't2', label: 'Above 30–60 kg', minKg: 30, maxKg: 60, customerCharge: 40, riderAllocation: 30, platformFee: 10 },
  { id: 't3', label: 'Above 60–80 kg', minKg: 60, maxKg: 80, customerCharge: 50, riderAllocation: 38, platformFee: 12 },
  { id: 't4', label: 'Above 80 kg', minKg: 80, maxKg: null, customerCharge: 80, riderAllocation: 60, platformFee: 20 },
];

function calculateDeliveryPricing(
  items: Array<{ price: number; weightKg: number; quantity: number; discountPercent?: number }>,
  tiers: WeightTier[],
  statutoryTaxPercent: number
) {
  let subtotal = 0;
  let totalWeightKg = 0;

  for (const item of items) {
    const qty = Math.max(0, Math.floor(Number(item.quantity) || 0));
    const unitPrice = Math.max(0, Number(item.price) || 0);
    const discount = Math.min(100, Math.max(0, Number(item.discountPercent) || 0));
    const effectivePrice = unitPrice * (1 - discount / 100);
    const weight = Math.max(0, Number(item.weightKg) || 0);
    subtotal += effectivePrice * qty;
    totalWeightKg += weight * qty;
  }

  subtotal = Math.round(subtotal * 100) / 100;
  totalWeightKg = Math.round(totalWeightKg * 100) / 100;

  const activeTiers = Array.isArray(tiers) && tiers.length > 0 ? tiers : DEFAULT_WEIGHT_TIERS;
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

  const deliveryCharge = Number(matched.customerCharge) || 20;
  const riderAllocation = Number(matched.riderAllocation) || 15;
  const platformFee = Number(matched.platformFee) || 5;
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

app.get('/api/auth/capabilities', (_req, res) => {
  res.json({
    emailOtpConfigured: isSmtpConfigured(),
    phoneOtpConfigured: false,
  });
});

app.post('/api/auth/send-email-otp', async (req, res) => {
  const emailRaw = req.body?.email;
  if (!isValidGmailAddress(emailRaw)) {
    res.status(400).json({ error: 'Enter a valid @gmail.com address.' });
    return;
  }
  const email = emailRaw.trim().toLowerCase();

  if (!isSmtpConfigured()) {
    res.status(503).json({
      error:
        'Gmail OTP email delivery is not configured yet. Configure SMTP_HOST, SMTP_USER, and SMTP_PASS in your server environment.',
      smtpConfigured: false,
    });
    return;
  }

  const existing = pendingEmailOtps.get(email);
  if (existing && Date.now() - existing.lastSentAt < OTP_COOLDOWN_MS) {
    const waitSec = Math.ceil((OTP_COOLDOWN_MS - (Date.now() - existing.lastSentAt)) / 1000);
    res.status(429).json({ error: `Please wait ${waitSec}s before requesting another OTP.` });
    return;
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const salt = crypto.randomBytes(16).toString('hex');
  const otpHash = hashOtpCode(otp, salt);

  try {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST!.trim(),
      port: Number(process.env.SMTP_PORT || 587),
      secure: String(process.env.SMTP_SECURE || 'false') === 'true',
      auth: {
        user: process.env.SMTP_USER!.trim(),
        pass: process.env.SMTP_PASS!.trim(),
      },
    });

    await transporter.sendMail({
      from: process.env.SMTP_FROM?.trim() || process.env.SMTP_USER!.trim(),
      to: email,
      subject: 'SuperFast Email Verification OTP',
      text: `Your SuperFast verification code is ${otp}. It expires in 10 minutes. Do not share this code with anyone.`,
    });

    pendingEmailOtps.set(email, {
      otpHash,
      salt,
      expiresAt: Date.now() + OTP_TTL_MS,
      lastSentAt: Date.now(),
      attempts: 0,
    });

    res.json({ sent: true, expiresInSeconds: 600 });
  } catch (err) {
    console.error('Failed to send email OTP:', err instanceof Error ? err.message : 'SMTP error');
    res.status(502).json({ error: 'Unable to send verification email via SMTP. Check server mail settings.' });
  }
});

app.post('/api/auth/verify-email-otp', (req, res) => {
  const emailRaw = req.body?.email;
  const otpRaw = req.body?.otp;
  if (!isValidGmailAddress(emailRaw)) {
    res.status(400).json({ verified: false, error: 'Invalid Gmail address.' });
    return;
  }
  const email = emailRaw.trim().toLowerCase();
  const otp = typeof otpRaw === 'string' ? otpRaw.trim() : '';
  if (!/^\d{6}$/.test(otp)) {
    res.status(400).json({ verified: false, error: 'Enter the 6-digit OTP sent to your Gmail.' });
    return;
  }

  const entry = pendingEmailOtps.get(email);
  if (!entry) {
    res.status(400).json({ verified: false, error: 'No active OTP found for this Gmail. Request a new code.' });
    return;
  }
  if (entry.expiresAt < Date.now()) {
    pendingEmailOtps.delete(email);
    res.status(400).json({ verified: false, error: 'OTP has expired. Request a new code.' });
    return;
  }
  if (entry.attempts >= OTP_MAX_ATTEMPTS) {
    pendingEmailOtps.delete(email);
    res.status(429).json({ verified: false, error: 'Too many invalid attempts. Request a new OTP.' });
    return;
  }

  const candidateHash = hashOtpCode(otp, entry.salt);
  if (!safeEqualHex(candidateHash, entry.otpHash)) {
    entry.attempts += 1;
    pendingEmailOtps.set(email, entry);
    res.status(400).json({ verified: false, error: 'Incorrect OTP code. Please try again.' });
    return;
  }

  pendingEmailOtps.delete(email);
  res.json({
    verified: true,
    email,
    verificationToken: signEmailVerificationToken(email),
  });
});

app.post('/api/auth/validate-verification-token', (req, res) => {
  const emailRaw = req.body?.email;
  const token = typeof req.body?.token === 'string' ? req.body.token : '';
  if (!isValidGmailAddress(emailRaw) || !token) {
    res.status(400).json({ valid: false });
    return;
  }
  const valid = verifyEmailVerificationToken(token, emailRaw.trim().toLowerCase());
  res.status(valid ? 200 : 400).json({ valid });
});

// Honest SMS OTP endpoints (no SMS gateway configured yet; never fake OTPs)
app.post('/api/auth/send-phone-otp', (req, res) => {
  const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
  if (!phone) {
    res.status(400).json({ error: 'Enter a valid Bangladesh mobile number.' });
    return;
  }
  res.status(503).json({
    smsConfigured: false,
    error:
      'Mobile SMS OTP verification is not configured on this server yet. Connect an SMS gateway before changing mobile numbers.',
  });
});

app.post('/api/auth/verify-phone-otp', (_req, res) => {
  res.status(503).json({
    verified: false,
    smsConfigured: false,
    error: 'Mobile SMS OTP verification is not configured on this server yet.',
  });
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
    const orderedQty = Math.max(0, Math.floor(Number(item.quantity) || 0));
    const unitWeight = Number(item.weightKg);
    const unitBasePrice = Number(item.price);
    const discount = Math.min(100, Math.max(0, Number(item.discountPercent) || 0));

    if (!productId || orderedQty <= 0 || !Number.isFinite(unitWeight) || unitWeight <= 0 || !Number.isFinite(unitBasePrice) || unitBasePrice < 0) {
      throw new Error('Invalid order item data.');
    }

    totalOrderedQty += orderedQty;
    const rawRequested = Number(selectedQuantities?.[productId] ?? 0);
    const requestedQty = Number.isFinite(rawRequested) ? Math.floor(rawRequested) : 0;

    if (requestedQty < 0 || requestedQty > orderedQty) {
      throw new Error(`Invalid return quantity for item "${item.name || productId}".`);
    }
    if (requestedQty === 0) continue;

    const effectiveUnitPrice = Math.round(unitBasePrice * (1 - discount / 100) * 100) / 100;
    const lineWeightKg = Math.round(unitWeight * requestedQty * 100) / 100;
    const lineSubtotal = Math.round(effectiveUnitPrice * requestedQty * 100) / 100;

    totalReturnedQty += requestedQty;
    returnedWeightKg += lineWeightKg;
    returnedSubtotal += lineSubtotal;

    returnedItems.push({
      productId,
      name: String(item.name || productId).slice(0, 140),
      unit: String(item.unit || 'unit').slice(0, 40),
      weightKg: unitWeight,
      unitPrice: effectiveUnitPrice,
      quantity: requestedQty,
      lineWeightKg,
      lineSubtotal,
    });
  }

  if (returnedItems.length === 0 || totalReturnedQty <= 0) {
    throw new Error('Select at least one product quantity to return.');
  }

  returnedWeightKg = Math.round(returnedWeightKg * 100) / 100;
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
    const { items, weightTiers, statutoryTaxPercent } = req.body ?? {};
    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'At least one order item is required.' });
      return;
    }
    const sanitizedItems = items.slice(0, 100).map((it) => ({
      price: Number(it?.price),
      weightKg: Number(it?.weightKg),
      quantity: Number(it?.quantity),
      discountPercent: Number(it?.discountPercent ?? 0),
    }));
    const result = calculateDeliveryPricing(
      sanitizedItems,
      Array.isArray(weightTiers) ? weightTiers : DEFAULT_WEIGHT_TIERS,
      Number(statutoryTaxPercent ?? 0)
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
    if (!shop || !shop.isActive || !shop.isAvailable) {
      res.status(400).json({
        valid: false,
        reason: 'Selected shop is currently inactive or unavailable.',
      });
      return;
    }
    if (shop.locationId !== leaf.locationId) {
      res.status(400).json({
        valid: false,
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
