import { Order, OrderItem, OrderPrivateContact, ShopPaymentMethod } from '../types';
import { formatBDT, formatKg } from './i18n';

export const SHOP_PAYMENT_METHODS: Array<{ id: ShopPaymentMethod; labelBn: string; labelEn: string }> = [
  { id: 'cash', labelBn: 'ক্যাশ (Cash)', labelEn: 'Cash' },
  { id: 'bkash', labelBn: 'বিকাশ (bKash)', labelEn: 'bKash' },
  { id: 'nagad', labelBn: 'নগদ (Nagad)', labelEn: 'Nagad' },
  { id: 'rocket', labelBn: 'রকেট (Rocket)', labelEn: 'Rocket' },
  { id: 'bank', labelBn: 'ব্যাংক (Bank)', labelEn: 'Bank' },
];

export function formatShopPaymentMethod(method?: ShopPaymentMethod | string, bn = true): string {
  const found = SHOP_PAYMENT_METHODS.find((m) => m.id === method);
  if (!found) return method || '';
  return bn ? found.labelBn : found.labelEn;
}

export function isMemoAvailableForOrder(order: Order): boolean {
  return [
    'Picked Up',
    'On The Way',
    'Delivered',
    'Return Requested',
    'Return Approved',
    'Returned',
    'Refund Processing',
    'Refunded',
  ].includes(order.status);
}

export function getOrderLiveStatusSummary(order: Order): {
  labelBn: string;
  tone: 'amber' | 'emerald' | 'red' | 'orange';
} {
  if (order.status === 'Returned' && order.returnType === 'full') {
    return {
      labelBn: 'সম্পূর্ণ ফেরত (শুধু ডেলিভারি চার্জ পরিশোধিত)',
      tone: 'red',
    };
  }
  if (order.status === 'Delivered' && order.returnType === 'partial') {
    return {
      labelBn: 'কাস্টমার ডেলিভার্ড (আংশিক ফেরতসহ · পেমেন্ট সম্পন্ন)',
      tone: 'orange',
    };
  }
  if (order.status === 'Delivered' || order.paymentStatus === 'collected') {
    return {
      labelBn: 'কাস্টমার ডেলিভার্ড · পেমেন্ট সম্পন্ন',
      tone: 'emerald',
    };
  }
  if (order.status === 'Picked Up' || order.status === 'On The Way') {
    return {
      labelBn: 'ডেলিভারির পথে · পেমেন্ট বাকি (ক্যাশ অন ডেলিভারি)',
      tone: 'amber',
    };
  }
  return {
    labelBn: `${order.status}`,
    tone: 'amber',
  };
}

function getItemUnitPrice(it: OrderItem): number {
  const discount = Math.min(100, Math.max(0, Number(it.discountPercent) || 0));
  return Math.round(it.price * (1 - discount / 100) * 100) / 100;
}

function getItemLineTotal(it: OrderItem): number {
  if (it.customAmount && it.customAmount > 0) return it.customAmount;
  return Math.round(getItemUnitPrice(it) * it.quantity * 100) / 100;
}

function formatDateTimeBn(ms?: number): string {
  const ts = ms && ms > 0 ? ms : Date.now();
  try {
    return new Date(ts).toLocaleString('bn-BD', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return new Date(ts).toLocaleString();
  }
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = (text || '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i += 1) {
    const test = `${current} ${words[i]}`;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

export interface MemoRenderOptions {
  viewer: 'customer' | 'rider' | 'admin';
  includeShopDue?: boolean;
}

function renderMemoToCanvas(
  order: Order,
  contact: OrderPrivateContact | null | undefined,
  options: MemoRenderOptions
): HTMLCanvasElement {
  const scale = 2;
  const width = 760;
  const pad = 40;
  const contentW = width - pad * 2;
  const fontStack = '"Hind Siliguri", "Plus Jakarta Sans", Arial, sans-serif';
  const monoStack = '"IBM Plex Mono", "Hind Siliguri", monospace';

  const returnedMap = new Map<string, number>();
  (order.returnedItems || []).forEach((r) => {
    returnedMap.set(r.productId, (returnedMap.get(r.productId) || 0) + r.returnedQty);
  });

  // First pass to compute total height accurately
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d')!;
  mctx.font = `600 15px ${fontStack}`;

  let itemsHeight = 0;
  order.items.forEach((it) => {
    const name = it.nameBn || it.name;
    const lines = wrapCanvasText(mctx, name, 320);
    const hasReturn = (returnedMap.get(it.productId) || 0) > 0;
    itemsHeight += Math.max(46, lines.length * 20 + (hasReturn ? 28 : 16));
  });

  const showShopDueBlock =
    options.viewer !== 'customer' &&
    options.includeShopDue === true &&
    Boolean(order.shopPaymentStatus);
  const hasReturnSummary = Boolean(order.returnedSubtotal && order.returnedSubtotal > 0);
  const hasReason = Boolean(order.returnReason);

  const height =
    330 +
    (contact ? 64 : 24) +
    itemsHeight +
    190 +
    (hasReturnSummary ? 52 : 0) +
    (hasReason ? 38 : 0) +
    (showShopDueBlock ? 72 : 0) +
    70;

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);

  // Background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Outer border
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(14, 14, width - 28, height - 28);

  // Top Header Band
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(14, 14, width - 28, 86);

  ctx.fillStyle = '#ffffff';
  ctx.font = `700 28px ${fontStack}`;
  ctx.fillText('SuperFast', pad, 56);
  ctx.fillStyle = '#94a3b8';
  ctx.font = `500 13px ${fontStack}`;
  ctx.fillText('অর্ডার মেমো / চালান (Live Order Invoice)', pad, 80);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffffff';
  ctx.font = `600 15px ${monoStack}`;
  ctx.fillText(order.orderId, width - pad, 54);
  ctx.fillStyle = '#cbd5e1';
  ctx.font = `400 12px ${fontStack}`;
  ctx.fillText(formatDateTimeBn(order.deliveredAtMs || order.pickedUpAtMs), width - pad, 78);
  ctx.textAlign = 'left';

  let y = 122;

  // Live Status Banner
  const statusInfo = getOrderLiveStatusSummary(order);
  const bannerBg =
    statusInfo.tone === 'emerald'
      ? '#ecfdf5'
      : statusInfo.tone === 'red'
        ? '#fef2f2'
        : statusInfo.tone === 'orange'
          ? '#fff7ed'
          : '#fffbeb';
  const bannerBorder =
    statusInfo.tone === 'emerald'
      ? '#a7f3d0'
      : statusInfo.tone === 'red'
        ? '#fecaca'
        : statusInfo.tone === 'orange'
          ? '#fed7aa'
          : '#fde68a';
  const bannerText =
    statusInfo.tone === 'emerald'
      ? '#065f46'
      : statusInfo.tone === 'red'
        ? '#991b1b'
        : statusInfo.tone === 'orange'
          ? '#9a3412'
          : '#92400e';

  ctx.fillStyle = bannerBg;
  ctx.fillRect(pad, y, contentW, 42);
  ctx.strokeStyle = bannerBorder;
  ctx.lineWidth = 1;
  ctx.strokeRect(pad, y, contentW, 42);
  ctx.fillStyle = bannerText;
  ctx.font = `700 15px ${fontStack}`;
  ctx.fillText(`স্ট্যাটাস: ${statusInfo.labelBn}`, pad + 14, y + 26);

  y += 62;

  // Two-column metadata (Shop + Customer/Rider)
  ctx.fillStyle = '#64748b';
  ctx.font = `600 12px ${fontStack}`;
  ctx.fillText('দোকানের তথ্য (Shop)', pad, y);
  ctx.fillText('কাস্টমার ও রাইডার', pad + contentW / 2 + 10, y);
  y += 20;

  ctx.fillStyle = '#0f172a';
  ctx.font = `700 15px ${fontStack}`;
  ctx.fillText(order.shopName, pad, y);
  ctx.fillText(contact?.customerName || 'কাস্টমার', pad + contentW / 2 + 10, y);
  y += 19;

  ctx.fillStyle = '#334155';
  ctx.font = `400 13px ${fontStack}`;
  ctx.fillText((order.shopAddress || order.locationLabel || '').slice(0, 48), pad, y);
  ctx.fillText(
    contact?.customerPhone ? `ফোন: ${contact.customerPhone}` : `পেমেন্ট: ${order.paymentMethod.toUpperCase()}`,
    pad + contentW / 2 + 10,
    y
  );
  y += 18;

  if (contact?.deliveryAddress) {
    ctx.fillText((order.locationLabel || '').slice(0, 48), pad, y);
    ctx.fillText(`ঠিকানা: ${contact.deliveryAddress.slice(0, 42)}`, pad + contentW / 2 + 10, y);
    y += 18;
  }

  if (order.riderName) {
    ctx.fillStyle = '#475569';
    ctx.font = `500 12px ${fontStack}`;
    ctx.fillText(`রাইডার: ${order.riderName}${order.riderPhone ? ` (${order.riderPhone})` : ''}`, pad, y + 4);
    y += 22;
  }

  y += 14;

  // Table header
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(pad, y, contentW, 34);
  ctx.fillStyle = '#334155';
  ctx.font = `700 13px ${fontStack}`;
  ctx.fillText('পণ্যের বিবরণ', pad + 10, y + 22);
  ctx.textAlign = 'center';
  ctx.fillText('পরিমাণ', pad + 400, y + 22);
  ctx.textAlign = 'right';
  ctx.fillText('দর', pad + 540, y + 22);
  ctx.fillText('মোট', width - pad - 10, y + 22);
  ctx.textAlign = 'left';
  y += 34;

  // Table rows
  order.items.forEach((it) => {
    const name = it.nameBn || it.name;
    const lines = wrapCanvasText(ctx, name, 320);
    const returnedQty = returnedMap.get(it.productId) || 0;
    const rowH = Math.max(46, lines.length * 20 + (returnedQty > 0 ? 28 : 16));
    const unitPrice = getItemUnitPrice(it);
    const lineTotal = getItemLineTotal(it);

    ctx.fillStyle = returnedQty > 0 ? '#fff7ed' : '#ffffff';
    ctx.fillRect(pad, y, contentW, rowH);

    ctx.fillStyle = '#0f172a';
    ctx.font = `600 14px ${fontStack}`;
    lines.forEach((line, idx) => {
      ctx.fillText(line, pad + 10, y + 20 + idx * 18);
    });
    if (returnedQty > 0) {
      ctx.fillStyle = '#b91c1c';
      ctx.font = `600 11px ${fontStack}`;
      ctx.fillText(
        `ফেরত: ${returnedQty} টি (রেখেছেন: ${Math.max(0, it.quantity - returnedQty)} টি)`,
        pad + 10,
        y + 20 + lines.length * 18
      );
    }

    ctx.fillStyle = '#334155';
    ctx.font = `500 13px ${fontStack}`;
    ctx.textAlign = 'center';
    ctx.fillText(it.measureLabel || `${it.quantity} ${it.unit}`, pad + 400, y + 24);

    ctx.textAlign = 'right';
    ctx.font = `500 13px ${monoStack}`;
    ctx.fillText(formatBDT(unitPrice), pad + 540, y + 24);
    ctx.fillStyle = '#0f172a';
    ctx.font = `700 13px ${monoStack}`;
    ctx.fillText(formatBDT(lineTotal), width - pad - 10, y + 24);
    ctx.textAlign = 'left';

    ctx.strokeStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.moveTo(pad, y + rowH);
    ctx.lineTo(width - pad, y + rowH);
    ctx.stroke();

    y += rowH;
  });

  y += 18;

  // Totals section
  const drawSummaryRow = (label: string, val: string, bold = false, color = '#334155') => {
    ctx.fillStyle = color;
    ctx.font = `${bold ? '700 16px' : '500 13px'} ${fontStack}`;
    ctx.fillText(label, pad + 260, y);
    ctx.textAlign = 'right';
    ctx.font = `${bold ? '700 17px' : '600 13px'} ${monoStack}`;
    ctx.fillText(val, width - pad - 10, y);
    ctx.textAlign = 'left';
    y += bold ? 28 : 22;
  };

  if (order.originalSubtotal !== undefined && order.originalSubtotal > order.subtotal) {
    drawSummaryRow('মূল পণ্যের দাম', formatBDT(order.originalSubtotal));
  }
  if (hasReturnSummary) {
    drawSummaryRow(
      'ফেরত পণ্যের দাম (বাদ)',
      `- ${formatBDT(order.returnedSubtotal || 0)}`,
      false,
      '#b91c1c'
    );
  }
  drawSummaryRow('পণ্যের নেট মূল্য', formatBDT(order.subtotal));
  drawSummaryRow(`ডেলিভারি চার্জ (${formatKg(order.totalWeightKg)})`, formatBDT(order.deliveryCharge));
  if (order.platformFee > 0) drawSummaryRow('প্ল্যাটফর্ম ফি', formatBDT(order.platformFee));
  if (order.statutoryTax > 0) drawSummaryRow('ভ্যাট / ট্যাক্স', formatBDT(order.statutoryTax));

  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(pad + 260, y - 8);
  ctx.lineTo(width - pad, y - 8);
  ctx.stroke();
  y += 14;

  const grandLabel =
    order.status === 'Delivered' || order.paymentStatus === 'collected'
      ? 'সর্বমোট পরিশোধিত'
      : 'সর্বমোট পরিশোধযোগ্য';
  drawSummaryRow(grandLabel, formatBDT(order.finalAmount), true, '#0f172a');

  if (hasReason) {
    y += 4;
    ctx.fillStyle = '#991b1b';
    ctx.font = `500 12px ${fontStack}`;
    ctx.fillText(`ফেরতের কারণ: ${(order.returnReason || '').slice(0, 80)}`, pad, y);
    y += 22;
  }

  if (showShopDueBlock) {
    y += 8;
    const isPaid = order.shopPaymentStatus === 'paid';
    ctx.fillStyle = isPaid ? '#ecfdf5' : '#fffbeb';
    ctx.fillRect(pad, y, contentW, 48);
    ctx.strokeStyle = isPaid ? '#6ee7b7' : '#fcd34d';
    ctx.lineWidth = 1;
    ctx.strokeRect(pad, y, contentW, 48);

    ctx.fillStyle = isPaid ? '#065f46' : '#92400e';
    ctx.font = `700 14px ${fontStack}`;
    const text = isPaid
      ? `দোকানের ডিউ: পেইড · মেথড: ${formatShopPaymentMethod(order.shopPaymentMethod, true)} · পরিমাণ: ${formatBDT(order.shopPaidAmount ?? order.subtotal)}`
      : `দোকানের ডিউ বাকি: ${formatBDT(order.subtotal)} (দোকানদারকে পরিশোধ করতে হবে)`;
    ctx.fillText(text, pad + 14, y + 30);
    y += 62;
  }

  // Footer
  ctx.fillStyle = '#64748b';
  ctx.font = `500 12px ${fontStack}`;
  ctx.textAlign = 'center';
  ctx.fillText(
    'SuperFast — আপনার এলাকার বিশ্বস্ত হাইপারলোকাল ডেলিভারি সেবা · ধন্যবাদ!',
    width / 2,
    height - 32
  );
  ctx.textAlign = 'left';

  return canvas;
}

export function isEmbeddedWebView(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/webtonative|median|gonative|webview/i.test(ua)) return true;
  if (/\bwv\b/i.test(ua)) return true;
  if (/Android/i.test(ua) && /Version\/\d+\.\d+/i.test(ua) && !/Firefox/i.test(ua)) return true;
  return false;
}

export function getChromeOpenIntentUrl(): string | null {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return null;
  const ua = navigator.userAgent || '';
  if (!/Android/i.test(ua)) return null;
  try {
    const scheme = window.location.protocol.replace(':', '') || 'https';
    const hostAndPath = `${window.location.host}${window.location.pathname}${window.location.search}`;
    return `intent://${hostAndPath}#Intent;scheme=${scheme};package=com.android.chrome;end`;
  } catch {
    return null;
  }
}

async function waitForFonts(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts?.ready) return;
  try {
    await Promise.race([
      document.fonts.ready,
      new Promise<void>((resolve) => window.setTimeout(resolve, 600)),
    ]);
  } catch {
    // Proceed with fallback system font
  }
}

export async function renderMemoPngDataUrl(
  order: Order,
  contact: OrderPrivateContact | null | undefined,
  options: MemoRenderOptions
): Promise<string> {
  await waitForFonts();
  const canvas = renderMemoToCanvas(order, contact, options);
  return canvas.toDataURL('image/png');
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mime: string,
  quality?: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mime, quality);
    } catch {
      resolve(null);
    }
  });
}

function triggerBlobOrUrlDownload(url: string, filename: string, isBlob: boolean): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener noreferrer';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  if (isBlob) {
    window.setTimeout(() => URL.revokeObjectURL(url), 15000);
  }
}

export async function downloadMemoPng(
  order: Order,
  contact: OrderPrivateContact | null | undefined,
  options: MemoRenderOptions
): Promise<void> {
  await waitForFonts();
  const canvas = renderMemoToCanvas(order, contact, options);
  const blob = await canvasToBlob(canvas, 'image/png');
  const filename = `SuperFast-Memo-${order.orderId}.png`;
  if (blob) {
    const blobUrl = URL.createObjectURL(blob);
    triggerBlobOrUrlDownload(blobUrl, filename, true);
    return;
  }
  triggerBlobOrUrlDownload(canvas.toDataURL('image/png'), filename, false);
}

/**
 * Generates a valid single-page PDF 1.4 binary embedding the crisp high-DPI memo image
 * completely client-side with zero popup windows or external library issues.
 */
function buildPdfBlobFromJpeg(jpegBytes: Uint8Array, imgW: number, imgH: number): Blob {
  // Fit inside A4 width (595pt) with clean margin
  const pageW = 595;
  const margin = 24;
  const drawW = pageW - margin * 2;
  const drawH = (imgH / imgW) * drawW;
  const pageH = Math.max(420, Math.round(drawH + margin * 2));

  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let cursor = 0;

  const pushStr = (s: string) => {
    const b = enc.encode(s);
    chunks.push(b);
    cursor += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    cursor += b.length;
  };

  pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xff, 0xff, 0xff, 0xff, 0x0a]));

  // Obj 1: Catalog
  offsets.push(cursor);
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // Obj 2: Pages
  offsets.push(cursor);
  pushStr('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  // Obj 3: Page
  offsets.push(cursor);
  pushStr(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  // Obj 4: JPEG Image XObject
  offsets.push(cursor);
  pushStr(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushStr('\nendstream\nendobj\n');

  // Obj 5: Content stream placing image
  const drawY = pageH - margin - drawH;
  const stream = `q\n${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${margin.toFixed(2)} ${drawY.toFixed(2)} cm\n/Im0 Do\nQ\n`;
  offsets.push(cursor);
  pushStr(`5 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}endstream\nendobj\n`);

  // Cross-reference table
  const xrefOffset = cursor;
  pushStr(`xref\n0 ${offsets.length + 1}\n`);
  pushStr('0000000000 65535 f \n');
  offsets.forEach((off) => {
    pushStr(`${String(off).padStart(10, '0')} 00000 n \n`);
  });

  pushStr(
    `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`
  );

  return new Blob(chunks as BlobPart[], { type: 'application/pdf' });
}

export async function generateMemoPdfBlob(
  order: Order,
  contact: OrderPrivateContact | null | undefined,
  options: MemoRenderOptions
): Promise<Blob> {
  await waitForFonts();
  const canvas = renderMemoToCanvas(order, contact, options);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
  const base64 = dataUrl.split(',')[1] || '';
  const binary = atob(base64);
  const jpegBytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    jpegBytes[i] = binary.charCodeAt(i);
  }
  return buildPdfBlobFromJpeg(jpegBytes, canvas.width, canvas.height);
}

export async function downloadMemoPdf(
  order: Order,
  contact: OrderPrivateContact | null | undefined,
  options: MemoRenderOptions
): Promise<void> {
  const blob = await generateMemoPdfBlob(order, contact, options);
  const blobUrl = URL.createObjectURL(blob);
  triggerBlobOrUrlDownload(blobUrl, `SuperFast-Memo-${order.orderId}.pdf`, true);
}

/**
 * Renders a crisp high-contrast black-and-white POS thermal receipt canvas (384px for 58mm, 576px for 80mm)
 * with Bengali font support so RawBT / Bluetooth thermal printer apps print cleanly from Android WebViews.
 */
function renderThermalReceiptCanvas(
  order: Order,
  contact: OrderPrivateContact | null | undefined,
  paperWidthMm: 58 | 80,
  options: MemoRenderOptions
): HTMLCanvasElement {
  const width = paperWidthMm === 58 ? 384 : 576;
  const pad = paperWidthMm === 58 ? 14 : 20;
  const contentW = width - pad * 2;
  const fontStack = '"Hind Siliguri", Arial, sans-serif';
  const baseFont = paperWidthMm === 58 ? 18 : 22;
  const smallFont = paperWidthMm === 58 ? 15 : 18;
  const lineH = paperWidthMm === 58 ? 24 : 28;
  const smallLineH = paperWidthMm === 58 ? 20 : 24;

  const returnedMap = new Map<string, number>();
  (order.returnedItems || []).forEach((r) => {
    returnedMap.set(r.productId, (returnedMap.get(r.productId) || 0) + r.returnedQty);
  });
  const statusInfo = getOrderLiveStatusSummary(order);
  const showShopDue =
    options.viewer !== 'customer' &&
    options.includeShopDue === true &&
    Boolean(order.shopPaymentStatus);

  const mCanvas = document.createElement('canvas');
  const mctx = mCanvas.getContext('2d')!;
  const nameColW = Math.round(contentW * 0.56);

  const metaLines: string[] = [
    `অর্ডার: ${order.orderId}`,
    `সময়: ${formatDateTimeBn(order.deliveredAtMs || order.pickedUpAtMs)}`,
    `স্ট্যাটাস: ${statusInfo.labelBn}`,
  ];
  const partyLines: string[] = [`দোকান: ${order.shopName}`];
  if (order.shopAddress) partyLines.push(order.shopAddress);
  if (contact?.customerName) partyLines.push(`ক্রেতা: ${contact.customerName}`);
  if (contact?.customerPhone) partyLines.push(`ফোন: ${contact.customerPhone}`);
  if (contact?.deliveryAddress) partyLines.push(`ঠিকানা: ${contact.deliveryAddress}`);
  if (order.riderName) {
    partyLines.push(`রাইডার: ${order.riderName}${order.riderPhone ? ` (${order.riderPhone})` : ''}`);
  }

  mctx.font = `400 ${smallFont}px ${fontStack}`;
  const wrappedMeta = metaLines.flatMap((l) => wrapCanvasText(mctx, l, contentW));
  const wrappedParty = partyLines.flatMap((l) => wrapCanvasText(mctx, l, contentW));

  let itemBlockH = 0;
  mctx.font = `600 ${smallFont}px ${fontStack}`;
  order.items.forEach((it) => {
    const lines = wrapCanvasText(mctx, it.nameBn || it.name, nameColW);
    const hasRet = (returnedMap.get(it.productId) || 0) > 0;
    itemBlockH += lines.length * smallLineH + (hasRet ? smallLineH : 0) + 10;
  });

  const extraTotals =
    (order.originalSubtotal && order.originalSubtotal > order.subtotal ? 1 : 0) +
    (order.returnedSubtotal && order.returnedSubtotal > 0 ? 1 : 0) +
    (order.platformFee > 0 ? 1 : 0) +
    (order.statutoryTax > 0 ? 1 : 0);

  const totalH =
    96 +
    wrappedMeta.length * smallLineH +
    18 +
    wrappedParty.length * smallLineH +
    20 +
    smallLineH +
    16 +
    itemBlockH +
    20 +
    (2 + extraTotals) * lineH +
    lineH +
    36 +
    (showShopDue ? lineH + 22 : 0) +
    70;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = totalH;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, totalH);
  ctx.fillStyle = '#000000';

  let y = pad + 26;
  const drawDashed = () => {
    ctx.save();
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(width - pad, y);
    ctx.stroke();
    ctx.restore();
    y += 16;
  };

  ctx.textAlign = 'center';
  ctx.font = `700 ${baseFont + 10}px ${fontStack}`;
  ctx.fillText('SuperFast', width / 2, y);
  y += lineH;
  ctx.font = `600 ${smallFont}px ${fontStack}`;
  ctx.fillText('মেমো / চালান', width / 2, y);
  y += 14;
  ctx.textAlign = 'left';
  drawDashed();

  ctx.font = `400 ${smallFont}px ${fontStack}`;
  wrappedMeta.forEach((line) => {
    ctx.fillText(line, pad, y + smallFont - 4);
    y += smallLineH;
  });
  y += 4;
  drawDashed();

  wrappedParty.forEach((line) => {
    ctx.fillText(line, pad, y + smallFont - 4);
    y += smallLineH;
  });
  y += 4;
  drawDashed();

  ctx.font = `700 ${smallFont}px ${fontStack}`;
  ctx.fillText('পণ্য', pad, y + smallFont - 4);
  ctx.textAlign = 'center';
  ctx.fillText('পরিমাণ', pad + nameColW + Math.round((contentW - nameColW) * 0.25), y + smallFont - 4);
  ctx.textAlign = 'right';
  ctx.fillText('মোট', width - pad, y + smallFont - 4);
  ctx.textAlign = 'left';
  y += smallLineH + 2;
  drawDashed();

  order.items.forEach((it) => {
    const retQty = returnedMap.get(it.productId) || 0;
    const qtyLabel = it.measureLabel || `${it.quantity} ${it.unit}`;
    const lineTotal = formatBDT(getItemLineTotal(it));
    ctx.font = `600 ${smallFont}px ${fontStack}`;
    const lines = wrapCanvasText(ctx, it.nameBn || it.name, nameColW);
    lines.forEach((line, idx) => {
      ctx.fillText(line, pad, y + smallFont - 4 + idx * smallLineH);
    });
    ctx.textAlign = 'center';
    ctx.font = `400 ${smallFont}px ${fontStack}`;
    ctx.fillText(
      qtyLabel,
      pad + nameColW + Math.round((contentW - nameColW) * 0.25),
      y + smallFont - 4
    );
    ctx.textAlign = 'right';
    ctx.font = `700 ${smallFont}px ${fontStack}`;
    ctx.fillText(lineTotal, width - pad, y + smallFont - 4);
    ctx.textAlign = 'left';
    y += lines.length * smallLineH;
    if (retQty > 0) {
      ctx.font = `700 ${smallFont - 2}px ${fontStack}`;
      ctx.fillText(`ফেরত: ${retQty} টি`, pad, y + smallFont - 6);
      y += smallLineH;
    }
    y += 10;
  });

  drawDashed();

  const drawKv = (k: string, v: string, bold = false) => {
    ctx.font = `${bold ? '700' : '400'} ${bold ? baseFont : smallFont}px ${fontStack}`;
    ctx.fillText(k, pad, y + (bold ? baseFont : smallFont) - 4);
    ctx.textAlign = 'right';
    ctx.fillText(v, width - pad, y + (bold ? baseFont : smallFont) - 4);
    ctx.textAlign = 'left';
    y += bold ? lineH + 4 : lineH;
  };

  if (order.originalSubtotal && order.originalSubtotal > order.subtotal) {
    drawKv('মূল দাম', formatBDT(order.originalSubtotal));
  }
  if (order.returnedSubtotal && order.returnedSubtotal > 0) {
    drawKv('ফেরত বাদ', `-${formatBDT(order.returnedSubtotal)}`);
  }
  drawKv('পণ্যের নেট দাম', formatBDT(order.subtotal));
  drawKv(`ডেলিভারি (${formatKg(order.totalWeightKg)})`, formatBDT(order.deliveryCharge));
  if (order.platformFee > 0) drawKv('প্ল্যাটফর্ম ফি', formatBDT(order.platformFee));
  if (order.statutoryTax > 0) drawKv('ভ্যাট/ট্যাক্স', formatBDT(order.statutoryTax));
  drawDashed();

  drawKv(
    order.status === 'Delivered' || order.paymentStatus === 'collected'
      ? 'মোট পরিশোধিত'
      : 'মোট পরিশোধযোগ্য',
    formatBDT(order.finalAmount),
    true
  );

  if (showShopDue) {
    y += 2;
    drawDashed();
    ctx.textAlign = 'center';
    ctx.font = `700 ${smallFont}px ${fontStack}`;
    ctx.fillText(
      order.shopPaymentStatus === 'paid'
        ? `দোকানের ডিউ: পেইড (${formatShopPaymentMethod(order.shopPaymentMethod, true)})`
        : `দোকানের ডিউ বাকি: ${formatBDT(order.subtotal)}`,
      width / 2,
      y + smallFont - 2
    );
    ctx.textAlign = 'left';
    y += lineH;
  }

  y += 6;
  drawDashed();
  ctx.textAlign = 'center';
  ctx.font = `600 ${smallFont}px ${fontStack}`;
  ctx.fillText('ধন্যবাদ! আবার অর্ডার করুন।', width / 2, y + smallFont);
  return canvas;
}

export async function renderThermalReceiptDataUrl(
  order: Order,
  contact: OrderPrivateContact | null | undefined,
  paperWidthMm: 58 | 80,
  options: MemoRenderOptions
): Promise<string> {
  await waitForFonts();
  return renderThermalReceiptCanvas(order, contact, paperWidthMm, options).toDataURL('image/png');
}

/**
 * Triggers direct Bluetooth thermal printing on Android via RawBT app scheme.
 */
export async function printViaRawBt(
  order: Order,
  contact: OrderPrivateContact | null | undefined,
  paperWidthMm: 58 | 80,
  options: MemoRenderOptions
): Promise<void> {
  const dataUrl = await renderThermalReceiptDataUrl(order, contact, paperWidthMm, options);
  const link = document.createElement('a');
  link.href = `rawbt:${dataUrl}`;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * Uses the native Android/iOS Share Sheet to save/share/print PNG, PDF, or Thermal Receipt images.
 */
export async function shareMemoFile(
  order: Order,
  contact: OrderPrivateContact | null | undefined,
  kind: 'png' | 'pdf' | 'thermal_png',
  options: MemoRenderOptions,
  paperWidthMm: 58 | 80 = 80
): Promise<'shared' | 'cancelled' | 'unsupported'> {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return 'unsupported';
  }
  let file: File;
  if (kind === 'pdf') {
    const blob = await generateMemoPdfBlob(order, contact, options);
    file = new File([blob], `SuperFast-Memo-${order.orderId}.pdf`, { type: 'application/pdf' });
  } else {
    await waitForFonts();
    const canvas =
      kind === 'thermal_png'
        ? renderThermalReceiptCanvas(order, contact, paperWidthMm, options)
        : renderMemoToCanvas(order, contact, options);
    const blob = await canvasToBlob(canvas, 'image/png');
    if (!blob) return 'unsupported';
    const suffix = kind === 'thermal_png' ? `Thermal-${paperWidthMm}mm` : 'Memo';
    file = new File([blob], `SuperFast-${suffix}-${order.orderId}.png`, { type: 'image/png' });
  }

  if (typeof navigator.canShare === 'function' && !navigator.canShare({ files: [file] })) {
    return 'unsupported';
  }
  try {
    await navigator.share({
      title: `SuperFast Memo ${order.orderId}`,
      files: [file],
    });
    return 'shared';
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return 'cancelled';
    }
    return 'unsupported';
  }
}

function escapeHtml(text: string): string {
  return (text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Prints a clean 58mm or 80mm POS thermal printer receipt using inline @media print CSS
 * without opening any popup window (safe inside iframes & mobile browsers).
 */
export function printThermalReceipt(
  order: Order,
  contact: OrderPrivateContact | null | undefined,
  paperWidthMm: 58 | 80,
  options: MemoRenderOptions
): void {
  const existingRoot = document.getElementById('sf-thermal-print-root');
  if (existingRoot) existingRoot.remove();
  const existingStyle = document.getElementById('sf-thermal-print-style');
  if (existingStyle) existingStyle.remove();

  const returnedMap = new Map<string, number>();
  (order.returnedItems || []).forEach((r) => {
    returnedMap.set(r.productId, (returnedMap.get(r.productId) || 0) + r.returnedQty);
  });
  const statusInfo = getOrderLiveStatusSummary(order);
  const showShopDue =
    options.viewer !== 'customer' &&
    options.includeShopDue === true &&
    Boolean(order.shopPaymentStatus);

  const itemsHtml = order.items
    .map((it) => {
      const retQty = returnedMap.get(it.productId) || 0;
      const lineTotal = getItemLineTotal(it);
      const qtyLabel = it.measureLabel || `${it.quantity} ${it.unit}`;
      return `
        <div class="sf-row">
          <div class="sf-name">${escapeHtml(it.nameBn || it.name)}${
            retQty > 0 ? `<div class="sf-ret">ফেরত: ${retQty} টি</div>` : ''
          }</div>
          <div class="sf-qty">${escapeHtml(qtyLabel)}</div>
          <div class="sf-amt">${escapeHtml(formatBDT(lineTotal))}</div>
        </div>`;
    })
    .join('');

  const root = document.createElement('div');
  root.id = 'sf-thermal-print-root';
  root.innerHTML = `
    <div class="sf-receipt">
      <div class="sf-center sf-bold sf-lg">SuperFast</div>
      <div class="sf-center sf-xs">মেমো / চালান</div>
      <div class="sf-hr"></div>
      <div class="sf-xs"><b>অর্ডার:</b> ${escapeHtml(order.orderId)}</div>
      <div class="sf-xs"><b>সময়:</b> ${escapeHtml(formatDateTimeBn(order.deliveredAtMs || order.pickedUpAtMs))}</div>
      <div class="sf-xs"><b>স্ট্যাটাস:</b> ${escapeHtml(statusInfo.labelBn)}</div>
      <div class="sf-hr"></div>
      <div class="sf-xs"><b>দোকান:</b> ${escapeHtml(order.shopName)}</div>
      ${order.shopAddress ? `<div class="sf-xs">${escapeHtml(order.shopAddress)}</div>` : ''}
      ${contact?.customerName ? `<div class="sf-xs"><b>ক্রেতা:</b> ${escapeHtml(contact.customerName)}</div>` : ''}
      ${contact?.customerPhone ? `<div class="sf-xs"><b>ফোন:</b> ${escapeHtml(contact.customerPhone)}</div>` : ''}
      ${contact?.deliveryAddress ? `<div class="sf-xs"><b>ঠিকানা:</b> ${escapeHtml(contact.deliveryAddress)}</div>` : ''}
      ${order.riderName ? `<div class="sf-xs"><b>রাইডার:</b> ${escapeHtml(order.riderName)}${order.riderPhone ? ` (${escapeHtml(order.riderPhone)})` : ''}</div>` : ''}
      <div class="sf-hr"></div>
      <div class="sf-row sf-bold sf-xs">
        <div class="sf-name">পণ্য</div>
        <div class="sf-qty">পরিমাণ</div>
        <div class="sf-amt">মোট</div>
      </div>
      <div class="sf-hr-thin"></div>
      ${itemsHtml}
      <div class="sf-hr"></div>
      ${order.originalSubtotal && order.originalSubtotal > order.subtotal ? `<div class="sf-kv"><span>মূল দাম</span><span>${escapeHtml(formatBDT(order.originalSubtotal))}</span></div>` : ''}
      ${order.returnedSubtotal && order.returnedSubtotal > 0 ? `<div class="sf-kv"><span>ফেরত বাদ</span><span>-${escapeHtml(formatBDT(order.returnedSubtotal))}</span></div>` : ''}
      <div class="sf-kv"><span>পণ্যের নেট দাম</span><span>${escapeHtml(formatBDT(order.subtotal))}</span></div>
      <div class="sf-kv"><span>ডেলিভারি (${escapeHtml(formatKg(order.totalWeightKg))})</span><span>${escapeHtml(formatBDT(order.deliveryCharge))}</span></div>
      ${order.platformFee > 0 ? `<div class="sf-kv"><span>প্ল্যাটফর্ম ফি</span><span>${escapeHtml(formatBDT(order.platformFee))}</span></div>` : ''}
      ${order.statutoryTax > 0 ? `<div class="sf-kv"><span>ভ্যাট/ট্যাক্স</span><span>${escapeHtml(formatBDT(order.statutoryTax))}</span></div>` : ''}
      <div class="sf-hr"></div>
      <div class="sf-kv sf-bold sf-md">
        <span>${order.status === 'Delivered' || order.paymentStatus === 'collected' ? 'মোট পরিশোধিত' : 'মোট পরিশোধযোগ্য'}</span>
        <span>${escapeHtml(formatBDT(order.finalAmount))}</span>
      </div>
      ${
        showShopDue
          ? `<div class="sf-hr-thin"></div>
             <div class="sf-xs sf-center"><b>${
               order.shopPaymentStatus === 'paid'
                 ? `দোকানের ডিউ: পেইড (${escapeHtml(formatShopPaymentMethod(order.shopPaymentMethod, true))})`
                 : `দোকানের ডিউ বাকি: ${escapeHtml(formatBDT(order.subtotal))}`
             }</b></div>`
          : ''
      }
      <div class="sf-hr"></div>
      <div class="sf-center sf-xs">ধন্যবাদ! আবার অর্ডার করুন।</div>
    </div>
  `;

  const style = document.createElement('style');
  style.id = 'sf-thermal-print-style';
  const fontSize = paperWidthMm === 58 ? '11px' : '12px';
  style.textContent = `
    #sf-thermal-print-root { display: none; }
    @media print {
      @page { size: ${paperWidthMm}mm auto; margin: 2mm; }
      body > *:not(#sf-thermal-print-root) { display: none !important; }
      #sf-thermal-print-root {
        display: block !important;
        width: ${paperWidthMm - 4}mm !important;
        margin: 0 auto;
        color: #000 !important;
        background: #fff !important;
        font-family: "Hind Siliguri", "IBM Plex Mono", Arial, sans-serif;
        font-size: ${fontSize};
        line-height: 1.35;
      }
      #sf-thermal-print-root .sf-center { text-align: center; }
      #sf-thermal-print-root .sf-bold { font-weight: 700; }
      #sf-thermal-print-root .sf-lg { font-size: 16px; }
      #sf-thermal-print-root .sf-md { font-size: 13px; }
      #sf-thermal-print-root .sf-xs { font-size: ${paperWidthMm === 58 ? '10px' : '11px'}; }
      #sf-thermal-print-root .sf-hr { border-top: 1px dashed #000; margin: 5px 0; }
      #sf-thermal-print-root .sf-hr-thin { border-top: 1px dotted #444; margin: 3px 0; }
      #sf-thermal-print-root .sf-row { display: flex; justify-content: space-between; gap: 4px; margin: 2px 0; }
      #sf-thermal-print-root .sf-name { flex: 1; word-break: break-word; }
      #sf-thermal-print-root .sf-qty { width: 42px; text-align: center; white-space: nowrap; }
      #sf-thermal-print-root .sf-amt { width: 52px; text-align: right; white-space: nowrap; }
      #sf-thermal-print-root .sf-kv { display: flex; justify-content: space-between; margin: 2px 0; }
      #sf-thermal-print-root .sf-ret { font-size: 9px; font-weight: 700; }
    }
  `;

  document.head.appendChild(style);
  document.body.appendChild(root);

  const cleanup = () => {
    window.removeEventListener('afterprint', cleanup);
    const r = document.getElementById('sf-thermal-print-root');
    const s = document.getElementById('sf-thermal-print-style');
    if (r) r.remove();
    if (s) s.remove();
  };
  window.addEventListener('afterprint', cleanup);
  window.setTimeout(() => {
    window.print();
    // Allow slow mobile/desktop print previews plenty of time before fallback cleanup
    window.setTimeout(cleanup, 60000);
  }, 80);
}

// ─── Stateless shareable Memo payload (zero-login /memo & /api/memo-file) ───
export interface CompactMemoPayload {
  o: string; // orderId
  dt: number; // timestamp ms
  st: string; // status label
  rawSt: Order['status'];
  ps: Order['paymentStatus'];
  pm: Order['paymentMethod'];
  sn: string; // shopName
  sa?: string; // shopAddress
  ll?: string; // locationLabel
  rn?: string; // riderName
  rp?: string; // riderPhone
  cn?: string; // customerName
  cp?: string; // customerPhone
  ca?: string; // deliveryAddress
  it: Array<{
    id: string;
    n: string;
    q: number;
    u: string;
    ml?: string;
    p: number;
    d?: number;
    w: number;
    cu?: number;
    rq?: number;
  }>;
  os?: number; // originalSubtotal
  rs?: number; // returnedSubtotal
  sb: number; // subtotal
  dc: number; // deliveryCharge
  tw: number; // totalWeightKg
  pf?: number; // platformFee
  tx?: number; // statutoryTax
  fa: number; // finalAmount
  rr?: string; // returnReason
  sd?: {
    s: 'due' | 'paid';
    m?: ShopPaymentMethod;
    a?: number;
  };
  vw: 'customer' | 'rider' | 'admin';
  pw: 58 | 80;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const clean = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodeMemoPayload(
  order: Order,
  contact: OrderPrivateContact | null | undefined,
  options: MemoRenderOptions,
  paperWidthMm: 58 | 80 = 80
): string {
  const returnedMap = new Map<string, number>();
  (order.returnedItems || []).forEach((r) => {
    returnedMap.set(r.productId, (returnedMap.get(r.productId) || 0) + r.returnedQty);
  });
  const includeShopDue =
    options.viewer !== 'customer' &&
    options.includeShopDue === true &&
    Boolean(order.shopPaymentStatus);

  const payload: CompactMemoPayload = {
    o: order.orderId,
    dt: order.deliveredAtMs || order.pickedUpAtMs || Date.now(),
    st: getOrderLiveStatusSummary(order).labelBn,
    rawSt: order.status,
    ps: order.paymentStatus,
    pm: order.paymentMethod,
    sn: order.shopName,
    ...(order.shopAddress ? { sa: order.shopAddress } : {}),
    ...(order.locationLabel ? { ll: order.locationLabel } : {}),
    ...(order.riderName ? { rn: order.riderName } : {}),
    ...(order.riderPhone ? { rp: order.riderPhone } : {}),
    ...(contact?.customerName ? { cn: contact.customerName } : {}),
    ...(contact?.customerPhone ? { cp: contact.customerPhone } : {}),
    ...(contact?.deliveryAddress ? { ca: contact.deliveryAddress } : {}),
    it: order.items.slice(0, 60).map((item) => {
      const rq = returnedMap.get(item.productId) || 0;
      return {
        id: item.productId,
        n: (item.nameBn || item.name).slice(0, 100),
        q: item.quantity,
        u: item.unit,
        ...(item.measureLabel ? { ml: item.measureLabel } : {}),
        p: item.price,
        ...(item.discountPercent ? { d: item.discountPercent } : {}),
        w: item.weightKg,
        ...(item.customAmount && item.customAmount > 0 ? { cu: item.customAmount } : {}),
        ...(rq > 0 ? { rq } : {}),
      };
    }),
    ...(order.originalSubtotal && order.originalSubtotal > order.subtotal
      ? { os: order.originalSubtotal }
      : {}),
    ...(order.returnedSubtotal && order.returnedSubtotal > 0 ? { rs: order.returnedSubtotal } : {}),
    sb: order.subtotal,
    dc: order.deliveryCharge,
    tw: order.totalWeightKg,
    ...(order.platformFee > 0 ? { pf: order.platformFee } : {}),
    ...(order.statutoryTax > 0 ? { tx: order.statutoryTax } : {}),
    fa: order.finalAmount,
    ...(order.returnReason ? { rr: order.returnReason.slice(0, 180) } : {}),
    ...(includeShopDue && order.shopPaymentStatus
      ? {
          sd: {
            s: order.shopPaymentStatus,
            ...(order.shopPaymentMethod ? { m: order.shopPaymentMethod } : {}),
            ...(order.shopPaidAmount !== undefined ? { a: order.shopPaidAmount } : {}),
          },
        }
      : {}),
    vw: options.viewer,
    pw: paperWidthMm,
  };

  const json = JSON.stringify(payload);
  return bytesToBase64Url(new TextEncoder().encode(json));
}

export function decodeMemoPayload(encoded: string): {
  order: Order;
  contact: OrderPrivateContact | null;
  options: MemoRenderOptions;
  paperWidthMm: 58 | 80;
} | null {
  try {
    if (!encoded || encoded.length > 20000) return null;
    const json = new TextDecoder().decode(base64UrlToBytes(encoded));
    const p = JSON.parse(json) as CompactMemoPayload;
    if (!p || typeof p.o !== 'string' || !Array.isArray(p.it)) return null;

    const returnedItems = p.it
      .filter((i) => i.rq && i.rq > 0)
      .map((i) => ({
        productId: i.id,
        name: i.n,
        nameBn: i.n,
        returnedQty: Number(i.rq) || 0,
        orderedQty: Number(i.q) || 0,
        unit: i.u || '',
        unitPrice: Number(i.p) || 0,
        returnedAmount: 0,
      }));

    const order: Order = {
      orderId: p.o,
      parentCheckoutId: '',
      customerId: '',
      shopId: '',
      shopName: p.sn || '',
      shopAddress: p.sa || '',
      districtId: '',
      upazilaId: '',
      unionVillageId: '',
      neighborhoodId: '',
      locationId: '',
      locationLabel: p.ll || '',
      riderId: '',
      riderName: p.rn || '',
      riderPhone: p.rp || '',
      riderVehicle: '',
      ignoredByRiderIds: [],
      items: p.it.map((i) => ({
        productId: i.id,
        name: i.n,
        nameBn: i.n,
        price: Number(i.p) || 0,
        discountPercent: Number(i.d) || 0,
        unit: i.u || '',
        weightKg: Number(i.w) || 0.5,
        quantity: Number(i.q) || 1,
        ...(i.cu ? { customAmount: Number(i.cu) } : {}),
        ...(i.ml ? { measureLabel: i.ml } : {}),
        imageUrl: '',
      })),
      totalWeightKg: Number(p.tw) || 0,
      subtotal: Number(p.sb) || 0,
      ...(p.os !== undefined ? { originalSubtotal: Number(p.os) } : {}),
      deliveryCharge: Number(p.dc) || 0,
      riderAllocation: 0,
      platformFee: Number(p.pf) || 0,
      statutoryTax: Number(p.tx) || 0,
      finalAmount: Number(p.fa) || 0,
      paymentMethod: p.pm || 'cod',
      paymentStatus: p.ps || 'pending',
      ...(p.sd
        ? {
            shopPaymentStatus: p.sd.s,
            ...(p.sd.m ? { shopPaymentMethod: p.sd.m } : {}),
            ...(p.sd.a !== undefined ? { shopPaidAmount: Number(p.sd.a) } : {}),
          }
        : {}),
      ...(returnedItems.length > 0 ? { returnedItems, returnType: p.rawSt === 'Returned' ? 'full' : 'partial' } : {}),
      ...(p.rs !== undefined ? { returnedSubtotal: Number(p.rs) } : {}),
      ...(p.rr ? { returnReason: p.rr } : {}),
      pickedUpAtMs: Number(p.dt) || Date.now(),
      deliveredAtMs: p.rawSt === 'Delivered' || p.ps === 'collected' ? Number(p.dt) || Date.now() : undefined,
      status: p.rawSt || 'Picked Up',
    };

    const contact: OrderPrivateContact | null =
      p.cn || p.cp || p.ca
        ? {
            orderId: p.o,
            customerId: '',
            customerName: p.cn || '',
            customerPhone: p.cp || '',
            deliveryAddress: p.ca || '',
            deliveryInstructions: '',
          }
        : null;

    const viewer = p.vw === 'rider' || p.vw === 'admin' ? p.vw : 'customer';
    const includeShopDue = viewer !== 'customer' && Boolean(p.sd);
    return {
      order,
      contact,
      options: { viewer, includeShopDue },
      paperWidthMm: p.pw === 58 ? 58 : 80,
    };
  } catch {
    return null;
  }
}

export function getStandaloneMemoUrl(
  order: Order,
  contact: OrderPrivateContact | null | undefined,
  options: MemoRenderOptions,
  paperWidthMm: 58 | 80,
  autoprint = false
): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const d = encodeMemoPayload(order, contact, options, paperWidthMm);
  return `${origin}/memo?d=${encodeURIComponent(d)}${autoprint ? '&autoprint=1' : ''}`;
}

export function getServerMemoDownloadUrl(
  order: Order,
  contact: OrderPrivateContact | null | undefined,
  options: MemoRenderOptions,
  paperWidthMm: 58 | 80
): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const d = encodeMemoPayload(order, contact, options, paperWidthMm);
  return `${origin}/api/memo-file?d=${encodeURIComponent(d)}&dl=1`;
}

export function getMemoDirectDownloadUrl(
  order: Order,
  contact: OrderPrivateContact | null | undefined,
  options: MemoRenderOptions,
  format: 'pdf' | 'png'
): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const d = encodeMemoPayload(order, contact, options, 80);
  return `${origin}/memo?d=${encodeURIComponent(d)}&dl=${format}`;
}

export function getChromeIntentForUrl(targetUrl: string): string | null {
  if (typeof navigator === 'undefined') return null;
  if (!/Android/i.test(navigator.userAgent || '')) return null;
  try {
    const parsed = new URL(targetUrl);
    const scheme = parsed.protocol.replace(':', '') || 'https';
    return `intent://${parsed.host}${parsed.pathname}${parsed.search}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(targetUrl)};end`;
  } catch {
    return null;
  }
}
