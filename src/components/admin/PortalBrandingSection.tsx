import React, { useEffect, useRef, useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { ImagePlus, Palette, Save, Trash2 } from 'lucide-react';
import { PortalBranding } from '../../types';
import { adminDb as db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { compressLogoImage } from '../../lib/photos';
import { useToast } from '../Toast';

interface PortalBrandingSectionProps {
  branding: PortalBranding;
  onBrandingUpdated: (next: PortalBranding) => void;
  onAudit: (action: string, targetPath: string, details: string) => Promise<void>;
}

type LogoKey = 'customerLogoUrl' | 'riderLogoUrl' | 'adminLogoUrl';

const PORTAL_META: Array<{
  key: LogoKey;
  title: string;
  subtitle: string;
  themeLabel: string;
  previewHeaderClass: string;
  badgeClass: string;
  dotColor: string;
}> = [
  {
    key: 'customerLogoUrl',
    title: 'কাস্টমার পোর্টাল (/)',
    subtitle: 'ক্রেতাদের হেডার পিকচার',
    themeLabel: 'সবুজ থিম (Green)',
    previewHeaderClass: 'bg-white border-emerald-200',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    dotColor: '#047857',
  },
  {
    key: 'riderLogoUrl',
    title: 'রাইডার পোর্টাল (/rider)',
    subtitle: 'রাইডারদের হেডার পিকচার',
    themeLabel: 'লাল থিম (Red)',
    previewHeaderClass: 'bg-red-50/80 border-red-200',
    badgeClass: 'bg-red-50 text-red-800 border-red-200',
    dotColor: '#b91c1c',
  },
  {
    key: 'adminLogoUrl',
    title: 'অ্যাডমিন পোর্টাল (/admin)',
    subtitle: 'অ্যাডমিনের হেডার পিকচার',
    themeLabel: 'নীল থিম (Blue)',
    previewHeaderClass: 'bg-blue-50/80 border-blue-200',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
    dotColor: '#1d4ed8',
  },
];

export const PortalBrandingSection: React.FC<PortalBrandingSectionProps> = ({
  branding,
  onBrandingUpdated,
  onAudit,
}) => {
  const { notify } = useToast();
  const [draft, setDraft] = useState<PortalBranding>({
    brandingId: 'global',
    customerLogoUrl: branding.customerLogoUrl || '',
    riderLogoUrl: branding.riderLogoUrl || '',
    adminLogoUrl: branding.adminLogoUrl || '',
    showBrandText: branding.showBrandText !== false,
  });
  const [uploadingKey, setUploadingKey] = useState<LogoKey | null>(null);
  const [saving, setSaving] = useState(false);

  const fileRefs = useRef<Record<LogoKey, HTMLInputElement | null>>({
    customerLogoUrl: null,
    riderLogoUrl: null,
    adminLogoUrl: null,
  });

  useEffect(() => {
    setDraft({
      brandingId: 'global',
      customerLogoUrl: branding.customerLogoUrl || '',
      riderLogoUrl: branding.riderLogoUrl || '',
      adminLogoUrl: branding.adminLogoUrl || '',
      showBrandText: branding.showBrandText !== false,
    });
  }, [branding]);

  const handleUpload = async (key: LogoKey, file?: File) => {
    if (!file) return;
    setUploadingKey(key);
    try {
      const compressed = await compressLogoImage(file);
      setDraft((prev) => ({ ...prev, [key]: compressed }));
      notify('হেডার পিকচার প্রস্তুত হয়েছে। সেভ বাটনে ক্লিক করে সংরক্ষণ করুন।', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'ছবিটি প্রসেস করা যায়নি।', 'error');
    } finally {
      setUploadingKey(null);
      const input = fileRefs.current[key];
      if (input) input.value = '';
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanField = (val?: string) => (val || '').trim();
    const customerLogoUrl = cleanField(draft.customerLogoUrl);
    const riderLogoUrl = cleanField(draft.riderLogoUrl);
    const adminLogoUrl = cleanField(draft.adminLogoUrl);

    for (const [label, url] of [
      ['কাস্টমার', customerLogoUrl],
      ['রাইডার', riderLogoUrl],
      ['অ্যাডমিন', adminLogoUrl],
    ] as const) {
      if (!url) continue;
      if (
        !url.startsWith('data:image/') &&
        !url.startsWith('https://') &&
        !url.startsWith('http://') &&
        !url.startsWith('/')
      ) {
        notify(`${label} পোর্টালের ছবির URL সঠিক নয় (https:// দিন বা ছবি আপলোড করুন)।`, 'error');
        return;
      }
      if (!url.startsWith('data:image/') && url.length > 500) {
        notify(`${label} পোর্টালের ছবির URL সর্বোচ্চ ৫০০ অক্ষরের হতে পারে।`, 'error');
        return;
      }
    }

    const nextBranding: PortalBranding = {
      brandingId: 'global',
      customerLogoUrl,
      riderLogoUrl,
      adminLogoUrl,
      showBrandText: draft.showBrandText !== false,
    };

    setSaving(true);
    try {
      await setDoc(doc(db, 'portalBranding', 'global'), {
        ...nextBranding,
        updatedAt: serverTimestamp(),
      });
      onBrandingUpdated(nextBranding);
      await onAudit(
        'portal_branding_updated',
        'portalBranding/global',
        `Updated portal header logos (customer=${Boolean(customerLogoUrl)}, rider=${Boolean(riderLogoUrl)}, admin=${Boolean(adminLogoUrl)}, showText=${nextBranding.showBrandText})`
      );
      notify('তিনটি পোর্টালের হেডার পিকচার সফলভাবে সংরক্ষিত হয়েছে!', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'portalBranding/global');
      notify('হেডার পিকচার সংরক্ষণ করা যায়নি।', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 flex items-center gap-2">
          <Palette className="w-6 h-6 text-emerald-700" />
          হেডার লোগো ও পোর্টাল থিম
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          ক্রেতা (সবুজ), রাইডার (লাল) ও অ্যাডমিন (নীল) — তিনটি পোর্টালের হেডারে আলাদা আলাদা পিকচার এখান থেকে আপলোড করুন।
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {PORTAL_META.map((item) => {
          const url = (draft[item.key] || '').trim();
          const isUploading = uploadingKey === item.key;
          return (
            <div
              key={item.key}
              className="border border-slate-200 rounded-xl bg-white overflow-hidden flex flex-col"
            >
              <div className="p-4 border-b border-slate-100 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-slate-900">{item.title}</h2>
                  <span
                    className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded border ${item.badgeClass}`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: item.dotColor }}
                    />
                    {item.themeLabel}
                  </span>
                </div>
                <p className="text-xs text-slate-500">{item.subtitle}</p>
              </div>

              {/* Live Mini Header Preview */}
              <div className="p-4 bg-slate-50 border-b border-slate-100">
                <p className="text-[11px] font-medium text-slate-500 mb-2">হেডার প্রিভিউ</p>
                <div
                  className={`h-14 px-3.5 rounded-lg border flex items-center justify-between ${item.previewHeaderClass}`}
                >
                  <div className="inline-flex items-center gap-2 min-w-0">
                    {url ? (
                      <img
                        src={url}
                        alt={item.title}
                        className="h-8 w-auto max-w-[110px] object-contain rounded shrink-0"
                      />
                    ) : (
                      <div
                        className="w-7 h-7 rounded-md shrink-0 flex items-center justify-center text-white text-xs font-bold"
                        style={{ backgroundColor: item.dotColor }}
                      >
                        S
                      </div>
                    )}
                    {draft.showBrandText !== false && (
                      <span className="font-display text-sm font-bold text-slate-900 truncate">
                        Super<span style={{ color: item.dotColor }}>Fast</span>
                      </span>
                    )}
                  </div>
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: item.dotColor }}
                  />
                </div>
              </div>

              <div className="p-4 space-y-3 mt-auto">
                <input
                  ref={(el) => {
                    fileRefs.current[item.key] = el;
                  }}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => void handleUpload(item.key, e.target.files?.[0])}
                  className="hidden"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileRefs.current[item.key]?.click()}
                    disabled={isUploading}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer disabled:opacity-60"
                    style={{ backgroundColor: item.dotColor }}
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                    {isUploading ? 'প্রসেস হচ্ছে...' : 'ছবি আপলোড করুন'}
                  </button>
                  {url && (
                    <button
                      type="button"
                      onClick={() => setDraft((prev) => ({ ...prev, [item.key]: '' }))}
                      className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-red-700 border border-red-200 rounded-lg hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      সরান
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={url.startsWith('data:image/') ? '' : url}
                  onChange={(e) => setDraft((prev) => ({ ...prev, [item.key]: e.target.value }))}
                  placeholder="অথবা ছবির URL দিন (https://...)"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700"
                />
                {url.startsWith('data:image/') && (
                  <p className="text-[11px] font-medium text-slate-600">
                    ছবি আপলোড করা হয়েছে (PNG/WebP/JPEG অপটিমাইজড)।
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="border border-slate-200 rounded-xl bg-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <label className="inline-flex items-center gap-2.5 text-sm font-medium text-slate-800 cursor-pointer">
          <input
            type="checkbox"
            checked={draft.showBrandText !== false}
            onChange={(e) => setDraft((prev) => ({ ...prev, showBrandText: e.target.checked }))}
            className="w-4 h-4 accent-emerald-700 rounded"
          />
          <span>হেডার ছবির পাশে <strong>SuperFast</strong> লেখাটি দেখান</span>
        </label>

        <button
          type="submit"
          disabled={saving || uploadingKey !== null}
          className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 cursor-pointer disabled:opacity-60"
        >
          <Save className="w-4 h-4" />
          {saving ? 'সংরক্ষণ হচ্ছে...' : 'সব হেডার পিকচার সেভ করুন'}
        </button>
      </div>
    </form>
  );
};
