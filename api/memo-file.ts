interface MemoItem {
  n?: string;
  q?: number;
  u?: string;
  ml?: string;
  p?: number;
  d?: number;
  cu?: number;
  rq?: number;
}

interface MemoPayload {
  o?: string;
  dt?: number;
  st?: string;
  rawSt?: string;
  ps?: string;
  pm?: string;
  sn?: string;
  sa?: string;
  ll?: string;
  rn?: string;
  rp?: string;
  cn?: string;
  cp?: string;
  ca?: string;
  it?: MemoItem[];
  os?: number;
  rs?: number;
  sb?: number;
  dc?: number;
  tw?: number;
  pf?: number;
  tx?: number;
  fa?: number;
  rr?: string;
  sd?: { s?: string; m?: string; a?: number };
  vw?: string;
  pw?: number;
}

interface ReqLike {
  query?: Record<string, unknown>;
  url?: string;
}

interface ResLike {
  status: (code: number) => ResLike;
  setHeader: (name: string, value: string) => void;
  send: (body: string) => void;
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtBdt(n: number): string {
  const val = Number.isFinite(n) ? n : 0;
  return `৳${val % 1 === 0 ? val.toFixed(0) : val.toFixed(2)}`;
}

function decodeBase64UrlJson(encoded: string): MemoPayload | null {
  try {
    if (!encoded || encoded.length > 20000) return null;
    const clean = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const json = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(json) as MemoPayload;
    if (!parsed || typeof parsed.o !== 'string' || !Array.isArray(parsed.it)) return null;
    return parsed;
  } catch {
    return null;
  }
}

const METHOD_BN: Record<string, string> = {
  cash: 'ক্যাশ (Cash)',
  bkash: 'বিকাশ (bKash)',
  nagad: 'নগদ (Nagad)',
  rocket: 'রকেট (Rocket)',
  bank: 'ব্যাংক (Bank)',
};

export default function handler(req: ReqLike, res: ResLike) {
  const queryD = req.query?.d;
  const queryDl = req.query?.dl;
  const rawD = Array.isArray(queryD) ? queryD[0] : queryD;
  const rawDl = Array.isArray(queryDl) ? queryDl[0] : queryDl;
  const encoded = typeof rawD === 'string' ? rawD : '';
  const isDownload = String(rawDl ?? '') === '1';

  const p = decodeBase64UrlJson(String(encoded));
  if (!p) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(400).send('<h1>Invalid memo link</h1>');
    return;
  }

  const safeOrderId = String(p.o || 'order').replace(/[^a-zA-Z0-9_-]/g, '');
  const widthMm = p.pw === 58 ? 58 : 80;
  const dateText = (() => {
    const ms = Number(p.dt) > 0 ? Number(p.dt) : Date.now();
    try {
      return new Date(ms).toLocaleString('bn-BD', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return new Date(ms).toLocaleString();
    }
  })();

  const rowsHtml = (p.it || [])
    .slice(0, 60)
    .map((it) => {
      const qty = Number(it.q) || 0;
      const price = Number(it.p) || 0;
      const discount = Math.min(100, Math.max(0, Number(it.d) || 0));
      const unitEff = Math.round(price * (1 - discount / 100) * 100) / 100;
      const total = it.cu && it.cu > 0 ? Number(it.cu) : Math.round(unitEff * qty * 100) / 100;
      const qtyText = it.ml || `${qty} ${it.u || ''}`;
      const retQty = Number(it.rq) || 0;
      return `<tr>
        <td><b>${escapeHtml(it.n || '')}</b>${retQty > 0 ? `<div class="ret">ফেরত: ${retQty} টি</div>` : ''}</td>
        <td class="c">${escapeHtml(qtyText)}</td>
        <td class="r">${escapeHtml(fmtBdt(unitEff))}</td>
        <td class="r"><b>${escapeHtml(fmtBdt(total))}</b></td>
      </tr>`;
    })
    .join('');

  const showShopDue = p.vw !== 'customer' && Boolean(p.sd?.s);
  const paidLabel =
    p.rawSt === 'Delivered' || p.ps === 'collected' ? 'সর্বমোট পরিশোধিত' : 'সর্বমোট পরিশোধযোগ্য';

  const html = `<!doctype html>
<html lang="bn">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>SuperFast Memo ${escapeHtml(safeOrderId)}</title>
<link href="https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;600;700&display=swap" rel="stylesheet" />
<style>
  *{box-sizing:border-box}
  body{margin:0;padding:16px;background:#f1f5f9;color:#0f172a;font-family:"Hind Siliguri",Arial,sans-serif}
  .wrap{max-width:680px;margin:0 auto;background:#fff;border:1px solid #cbd5e1;border-radius:10px;overflow:hidden}
  .hdr{background:#0f172a;color:#fff;padding:16px 20px;display:flex;justify-content:space-between;align-items:center;gap:12px}
  .hdr h1{margin:0;font-size:22px}.hdr p{margin:2px 0 0;font-size:12px;color:#cbd5e1}
  .body{padding:18px 20px}
  .status{background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;padding:8px 12px;border-radius:8px;font-weight:700;font-size:13px;margin-bottom:14px}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;font-size:12px;margin-bottom:14px}
  table{width:100%;border-collapse:collapse;font-size:12px;margin-bottom:14px}
  th,td{border-bottom:1px solid #e2e8f0;padding:8px 6px;text-align:left;vertical-align:top}
  th{background:#f1f5f9;font-weight:700}.c{text-align:center}.r{text-align:right;white-space:nowrap}
  .ret{color:#b91c1c;font-size:11px;font-weight:700;margin-top:2px}
  .sum{background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;font-size:12px}
  .kv{display:flex;justify-content:space-between;margin:4px 0}
  .grand{border-top:1px solid #0f172a;margin-top:8px;padding-top:8px;font-size:15px;font-weight:700}
  .due{margin-top:12px;padding:10px 12px;border-radius:8px;font-size:12px;font-weight:700;border:1px solid #fcd34d;background:#fffbeb;color:#92400e}
  .due.paid{border-color:#6ee7b7;background:#ecfdf5;color:#065f46}
  .reason{margin-top:10px;padding:8px 12px;border-radius:8px;background:#fef2f2;border:1px solid #fecaca;color:#991b1b;font-size:12px}
  .btns{display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap}
  .btn{border:1px solid #cbd5e1;background:#0f172a;color:#fff;padding:8px 14px;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer}
  .btn.alt{background:#fff;color:#0f172a}
  .foot{text-align:center;color:#64748b;font-size:11px;margin-top:16px}
  @media(max-width:520px){.grid{grid-template-columns:1fr}}
  @media print{
    body{padding:0;background:#fff}.btns{display:none!important}.wrap{border:0;border-radius:0;max-width:${widthMm === 58 ? '56mm' : '100%'}}
  }
</style>
</head>
<body>
<div class="wrap">
  <div class="hdr">
    <div><h1>SuperFast</h1><p>অর্ডার মেমো / চালান</p></div>
    <div style="text-align:right"><p style="color:#fff;font-weight:700">${escapeHtml(safeOrderId)}</p><p>${escapeHtml(dateText)}</p></div>
  </div>
  <div class="body">
    <div class="btns">
      <button class="btn" onclick="window.print()">প্রিন্ট / PDF সেভ করুন</button>
    </div>
    <div class="status">স্ট্যাটাস: ${escapeHtml(p.st || '')}</div>
    <div class="grid">
      <div>
        <div style="color:#64748b;font-size:11px">দোকানের তথ্য</div>
        <div style="font-size:14px;font-weight:700">${escapeHtml(p.sn || '')}</div>
        <div>${escapeHtml(p.sa || p.ll || '')}</div>
        ${p.rn ? `<div>রাইডার: <b>${escapeHtml(p.rn)}</b>${p.rp ? ` (${escapeHtml(p.rp)})` : ''}</div>` : ''}
      </div>
      <div>
        <div style="color:#64748b;font-size:11px">কাস্টমারের তথ্য</div>
        <div style="font-size:14px;font-weight:700">${escapeHtml(p.cn || 'কাস্টমার')}</div>
        ${p.cp ? `<div>${escapeHtml(p.cp)}</div>` : ''}
        ${p.ca ? `<div>${escapeHtml(p.ca)}</div>` : ''}
        <div>পেমেন্ট: <b>${escapeHtml(String(p.pm || 'cod').toUpperCase())}</b></div>
      </div>
    </div>
    <table>
      <thead><tr><th>পণ্য</th><th class="c">পরিমাণ</th><th class="r">দর</th><th class="r">মোট</th></tr></thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <div class="sum">
      ${p.os !== undefined && p.os > Number(p.sb || 0) ? `<div class="kv"><span>মূল পণ্যের দাম</span><span>${escapeHtml(fmtBdt(Number(p.os)))}</span></div>` : ''}
      ${p.rs !== undefined && p.rs > 0 ? `<div class="kv" style="color:#b91c1c;font-weight:700"><span>ফেরত পণ্যের দাম (বাদ)</span><span>-${escapeHtml(fmtBdt(Number(p.rs)))}</span></div>` : ''}
      <div class="kv"><span>পণ্যের নেট মূল্য</span><span>${escapeHtml(fmtBdt(Number(p.sb || 0)))}</span></div>
      <div class="kv"><span>ডেলিভারি চার্জ (${escapeHtml(String(p.tw || 0))} kg)</span><span>${escapeHtml(fmtBdt(Number(p.dc || 0)))}</span></div>
      ${p.pf && p.pf > 0 ? `<div class="kv"><span>প্ল্যাটফর্ম ফি</span><span>${escapeHtml(fmtBdt(Number(p.pf)))}</span></div>` : ''}
      ${p.tx && p.tx > 0 ? `<div class="kv"><span>ভ্যাট / ট্যাক্স</span><span>${escapeHtml(fmtBdt(Number(p.tx)))}</span></div>` : ''}
      <div class="kv grand"><span>${escapeHtml(paidLabel)}</span><span>${escapeHtml(fmtBdt(Number(p.fa || 0)))}</span></div>
    </div>
    ${p.rr ? `<div class="reason"><b>ফেরতের কারণ:</b> ${escapeHtml(p.rr)}</div>` : ''}
    ${
      showShopDue
        ? `<div class="due ${p.sd?.s === 'paid' ? 'paid' : ''}">${
            p.sd?.s === 'paid'
              ? `দোকানের ডিউ: পেইড · মেথড: ${escapeHtml(METHOD_BN[p.sd.m || ''] || p.sd.m || '')} · পরিমাণ: ${escapeHtml(fmtBdt(Number(p.sd.a ?? p.sb ?? 0)))}`
              : `দোকানের ডিউ বাকি: ${escapeHtml(fmtBdt(Number(p.sb || 0)))} (দোকানদারকে পরিশোধ করতে হবে)`
          }</div>`
        : ''
    }
    <div class="foot">SuperFast — আপনার এলাকার বিশ্বস্ত হাইপারলোকাল ডেলিভারি সেবা · ধন্যবাদ!</div>
  </div>
</div>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (isDownload) {
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="SuperFast-Memo-${safeOrderId}.html"`
    );
  }
  res.status(200).send(html);
}
