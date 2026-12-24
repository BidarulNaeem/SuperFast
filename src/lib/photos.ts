import { CustomerPhotoCategory } from '../types';

export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_RAW_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB raw upload limit
export const MAX_COMPRESSED_DATA_URL_LENGTH = 260_000; // Fits 3 photos safely under Firestore 1 MB doc limit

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

    const maxDim = 800;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const targetW = Math.max(1, Math.round(img.width * scale));
    const targetH = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas image processing is unavailable in this browser.');
    ctx.drawImage(img, 0, 0, targetW, targetH);

    let quality = 0.76;
    let dataUrl = canvas.toDataURL('image/jpeg', quality);
    while (dataUrl.length > MAX_COMPRESSED_DATA_URL_LENGTH && quality > 0.42) {
      quality -= 0.1;
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }

    if (dataUrl.length > MAX_COMPRESSED_DATA_URL_LENGTH) {
      throw new Error('Compressed image is still too large. Choose a simpler or smaller photo.');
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
 * Validates and compresses a shop or product photo into a compact JPEG data URL
 * so Admins can upload directly from disk/camera with a single click.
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

  const maxDim = options?.maxDim ?? 900;
  const maxLength = options?.maxLength ?? MAX_COMPRESSED_DATA_URL_LENGTH;

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('নির্বাচিত ছবিটি পড়া যায়নি।'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const targetW = Math.max(1, Math.round(img.width * scale));
    const targetH = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Image processing is unavailable in this browser.');
    ctx.drawImage(img, 0, 0, targetW, targetH);

    let quality = 0.78;
    let dataUrl = canvas.toDataURL('image/jpeg', quality);
    while (dataUrl.length > maxLength && quality > 0.36) {
      quality -= 0.08;
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }

    if (dataUrl.length > maxLength) {
      // Final downscale pass for busy high-resolution photos inside 4-photo variants
      const shrinkScale = 0.72;
      canvas.width = Math.max(1, Math.round(targetW * shrinkScale));
      canvas.height = Math.max(1, Math.round(targetH * shrinkScale));
      const shrinkCtx = canvas.getContext('2d');
      if (shrinkCtx) {
        shrinkCtx.drawImage(img, 0, 0, canvas.width, canvas.height);
        dataUrl = canvas.toDataURL('image/jpeg', 0.62);
      }
    }

    if (dataUrl.length > maxLength) {
      throw new Error('ছবিটি অনেক বড়। অনুগ্রহ করে ছোট বা কম রেজোলিউশনের ছবি দিন।');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/** Compact variant photo compressor so 4 variant photos fit well inside Firestore's 1 MiB doc limit. */
export async function compressVariantImage(file: File): Promise<string> {
  return compressCatalogImage(file, { maxDim: 640, maxLength: 165_000 });
}

/**
 * Compresses a header logo image (max 360px, <= 120 KB) preserving PNG/WebP transparency when possible.
 * Ensures all 3 portal logos fit safely inside one Firestore document.
 */
export async function compressLogoImage(file: File): Promise<string> {
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(file.type as (typeof ALLOWED_IMAGE_MIME_TYPES)[number])) {
    throw new Error('শুধুমাত্র JPG, PNG অথবা WebP ছবি আপলোড করুন।');
  }
  if (file.size <= 0 || file.size > MAX_RAW_IMAGE_BYTES) {
    throw new Error('ছবির সাইজ সর্বোচ্চ ৫ MB হতে পারে।');
  }

  const maxDim = 360;
  const maxLength = 120_000;
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('নির্বাচিত ছবিটি পড়া যায়নি।'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const targetW = Math.max(1, Math.round(img.width * scale));
    const targetH = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Image processing is unavailable in this browser.');
    ctx.drawImage(img, 0, 0, targetW, targetH);

    // Keep transparent PNG/WebP if small enough for crisp logo edges
    if (file.type === 'image/png' || file.type === 'image/webp') {
      const webpUrl = canvas.toDataURL('image/webp', 0.88);
      if (webpUrl.startsWith('data:image/webp') && webpUrl.length <= maxLength) {
        return webpUrl;
      }
      const pngUrl = canvas.toDataURL('image/png');
      if (pngUrl.length <= maxLength) {
        return pngUrl;
      }
    }

    let quality = 0.86;
    let dataUrl = canvas.toDataURL('image/jpeg', quality);
    while (dataUrl.length > maxLength && quality > 0.45) {
      quality -= 0.08;
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }
    if (dataUrl.length > maxLength) {
      throw new Error('লোগো ছবিটি অনেক বড়। ছোট বা সাধারণ ছবি নির্বাচন করুন।');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
