import { CustomerPhotoCategory } from '../types';

export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_RAW_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB raw upload limit
export const MAX_COMPRESSED_DATA_URL_LENGTH = 26_000; // ~19 KB max to keep Firestore read units minimal

export function getPrivatePhotoPath(uid: string, category: CustomerPhotoCategory): string {
  return `customerPrivate/${uid}/photos/${category}`;
}

export interface CompressedPhotoResult {
  category: CustomerPhotoCategory;
  dataUrl: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  sizeBytes: number;
}

export function isValidGmail(raw: string): boolean {
  const clean = raw.trim().toLowerCase();
  return clean.length >= 11 && clean.length <= 200 && /^[a-z0-9._%+-]+@gmail\.com$/.test(clean);
}

export function normalizeBdPhone(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, '').replace(/^\+880/, '0').replace(/^880/, '0');
  if (/^01[3-9]\d{8}$/.test(digits)) {
    return `+88${digits}`;
  }
  return '';
}

export function isValidBdPhone(raw: string): boolean {
  return normalizeBdPhone(raw).length > 0;
}

export const PHONE_AUTH_EMAIL_DOMAIN = 'phone.superfast.app';

/** Maps a normalized Bangladesh phone number (+8801XXXXXXXXX) to an internal Firebase Auth identifier. */
export function phoneToAuthEmail(normalizedPhone: string): string {
  const digits = normalizedPhone.replace(/\D/g, '');
  return `${digits}@${PHONE_AUTH_EMAIL_DOMAIN}`;
}

export function isSyntheticPhoneEmail(email?: string | null): boolean {
  if (!email) return false;
  return email.trim().toLowerCase().endsWith(`@${PHONE_AUTH_EMAIL_DOMAIN}`);
}

export function formatCustomerContact(email?: string | null, phone?: string | null): string {
  if (email && !isSyntheticPhoneEmail(email)) return email;
  return phone || '';
}

export function isValidPassword(password: string): boolean {
  return password.length >= 8 && /[A-Za-z]/.test(password) && /\d/.test(password);
}

/** Validates a simple 4-digit numeric PIN for customer registration. */
export function isValidCustomerPin(pin: string): boolean {
  return /^\d{4}$/.test(pin.trim());
}

/**
 * Maps a 4-digit customer PIN to a valid Firebase Auth credential (>= 6 chars).
 * If a legacy customer enters an existing 6+ character password at login, pass it through unchanged.
 */
export function customerPinToAuthPassword(pinOrLegacyPassword: string): string {
  const trimmed = pinOrLegacyPassword.trim();
  if (/^\d{4}$/.test(trimmed)) {
    return `sfpin-${trimmed}#bd`;
  }
  return pinOrLegacyPassword;
}

/**
 * Deterministic internal credential for phone-only customer sign-in/registration
 * (no user-facing password or PIN prompt).
 */
export function phoneOnlyAuthSecret(normalizedPhone: string): string {
  const digits = normalizedPhone.replace(/\D/g, '');
  return `sfph-${digits}#bd26`;
}

/** Computes a SHA-256 hex hash so duplicate phone checks never expose raw phone numbers. */
export async function hashPhoneNumber(normalizedPhone: string): Promise<string> {
  const data = new TextEncoder().encode(`superfast-phone-v1:${normalizedPhone}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Validates format & raw size, resizes to max 800px on the longest edge,
 * and encodes as compact JPEG for private storage inside Firestore.
 */
export async function compressPrivateImage(
  file: File,
  category: CustomerPhotoCategory
): Promise<CompressedPhotoResult> {
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(file.type as (typeof ALLOWED_IMAGE_MIME_TYPES)[number])) {
    throw new Error('Only JPG, PNG, or WebP images are allowed.');
  }
  if (file.size <= 0 || file.size > MAX_RAW_IMAGE_BYTES) {
    throw new Error('Image size must be between 1 KB and 5 MB.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image file.'));
      el.src = objectUrl;
    });

    const maxDim = 500;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const targetW = Math.max(1, Math.round(img.width * scale));
    const targetH = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas image processing is unavailable in this browser.');
    ctx.drawImage(img, 0, 0, targetW, targetH);

    let quality = 0.66;
    let dataUrl = canvas.toDataURL('image/jpeg', quality);
    while (dataUrl.length > MAX_COMPRESSED_DATA_URL_LENGTH && quality > 0.34) {
      quality -= 0.08;
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }

    if (dataUrl.length > MAX_COMPRESSED_DATA_URL_LENGTH) {
      const shrinkScale = 0.72;
      canvas.width = Math.max(1, Math.round(targetW * shrinkScale));
      canvas.height = Math.max(1, Math.round(targetH * shrinkScale));
      const shrinkCtx = canvas.getContext('2d');
      if (shrinkCtx) {
        shrinkCtx.drawImage(img, 0, 0, canvas.width, canvas.height);
        dataUrl = canvas.toDataURL('image/jpeg', 0.48);
      }
    }

    if (dataUrl.length > MAX_COMPRESSED_DATA_URL_LENGTH) {
      throw new Error('ছবিটি অনেক বড়। আরও ছোট বা কম রেজোলিউশনের ছবি দিন।');
    }

    const base64Part = dataUrl.split(',')[1] || '';
    const sizeBytes = Math.round((base64Part.length * 3) / 4);

    return {
      category,
      dataUrl,
      mimeType: 'image/jpeg',
      sizeBytes,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Validates and compresses a shop or product photo into an ultra-compact WebP/JPEG data URL
 * (~3–8 KB) so Firestore chunks stay tiny (1–10 KB) and read units stay minimal.
 */
export async function compressCatalogImage(
  file: File,
  options?: { maxDim?: number; maxLength?: number }
): Promise<string> {
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(file.type as (typeof ALLOWED_IMAGE_MIME_TYPES)[number])) {
    throw new Error('শুধুমাত্র JPG, PNG অথবা WebP ছবি আপলোড করুন।');
  }
  if (file.size <= 0 || file.size > MAX_RAW_IMAGE_BYTES) {
    throw new Error('ছবির সাইজ সর্বোচ্চ ৫ MB হতে পারে।');
  }

  const maxDim = options?.maxDim ?? 240;
  const maxLength = options?.maxLength ?? 10_500;

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('নির্বাচিত ছবিটি পড়া যায়নি।'));
      el.src = objectUrl;
    });

    const dataUrl = encodeCanvasToBudget(img, maxDim, maxLength);
    if (dataUrl.length > maxLength) {
      throw new Error('ছবিটি অনেক বড়। অনুগ্রহ করে ছোট বা কম রেজোলিউশনের ছবি দিন।');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/** Compact variant photo compressor (~3–6 KB WebP) to keep Firestore read units tiny. */
export async function compressVariantImage(file: File): Promise<string> {
  return compressCatalogImage(file, { maxDim: 180, maxLength: 7_500 });
}

/**
 * Encodes an HTMLImageElement into WebP (preferred) or JPEG under maxLength bytes.
 */
function encodeCanvasToBudget(
  img: HTMLImageElement,
  initialMaxDim: number,
  maxLength: number,
  preserveTransparency = false
): string {
  const canvas = document.createElement('canvas');
  let curMaxDim = initialMaxDim;

  const renderAt = (dim: number) => {
    const scale = Math.min(1, dim / Math.max(img.width || 1, img.height || 1));
    canvas.width = Math.max(1, Math.round((img.width || dim) * scale));
    canvas.height = Math.max(1, Math.round((img.height || dim) * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Image processing is unavailable in this browser.');
    if (!preserveTransparency) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  };

  renderAt(curMaxDim);
  let best = '';
  const mimes: Array<'image/webp' | 'image/jpeg'> = preserveTransparency
    ? ['image/webp', 'image/jpeg']
    : ['image/webp', 'image/jpeg'];

  for (let pass = 0; pass < 3; pass += 1) {
    for (const mime of mimes) {
      let quality = pass === 0 ? 0.62 : pass === 1 ? 0.46 : 0.34;
      while (quality >= 0.22) {
        const candidate = canvas.toDataURL(mime, quality);
        if (candidate.startsWith(`data:${mime}`) && (!best || candidate.length < best.length)) {
          best = candidate;
        }
        if (candidate.startsWith(`data:${mime}`) && candidate.length <= maxLength) {
          return candidate;
        }
        quality -= 0.1;
      }
    }
    curMaxDim = Math.max(96, Math.round(curMaxDim * 0.72));
    renderAt(curMaxDim);
  }
  return best;
}

/**
 * Re-compresses an existing inline base64 data URL (e.g. legacy 50-150 KB image from Firestore)
 * down to ~2–10 KB WebP/JPEG without requiring the Admin to manually re-upload every photo.
 */
export async function shrinkExistingDataUrl(
  dataUrl: string,
  options?: { maxDim?: number; maxLength?: number; preserveTransparency?: boolean }
): Promise<string> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return dataUrl;
  const maxDim = options?.maxDim ?? 220;
  const maxLength = options?.maxLength ?? 9_500;
  if (dataUrl.length <= maxLength) return dataUrl;
  if (typeof document === 'undefined' || typeof Image === 'undefined') return dataUrl;

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Invalid image'));
      el.src = dataUrl;
    });
    const shrunk = encodeCanvasToBudget(img, maxDim, maxLength, Boolean(options?.preserveTransparency));
    return shrunk && shrunk.length < dataUrl.length ? shrunk : dataUrl;
  } catch {
    return dataUrl;
  }
}

/**
 * Compresses a header logo image (max 180px, ~6–8 KB) preserving PNG/WebP transparency when possible.
 * Ensures all 3 portal logos stay ultra-compact inside Firestore.
 */
export async function compressLogoImage(file: File): Promise<string> {
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(file.type as (typeof ALLOWED_IMAGE_MIME_TYPES)[number])) {
    throw new Error('শুধুমাত্র JPG, PNG অথবা WebP ছবি আপলোড করুন।');
  }
  if (file.size <= 0 || file.size > MAX_RAW_IMAGE_BYTES) {
    throw new Error('ছবির সাইজ সর্বোচ্চ ৫ MB হতে পারে।');
  }

  const maxDim = 180;
  const maxLength = 9_500;
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('নির্বাচিত ছবিটি পড়া যায়নি।'));
      el.src = objectUrl;
    });

    const preserve = file.type === 'image/png' || file.type === 'image/webp';
    const dataUrl = encodeCanvasToBudget(img, maxDim, maxLength, preserve);
    if (dataUrl.length > maxLength) {
      throw new Error('লোগো ছবিটি অনেক বড়। ছোট বা সাধারণ ছবি নির্বাচন করুন।');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
