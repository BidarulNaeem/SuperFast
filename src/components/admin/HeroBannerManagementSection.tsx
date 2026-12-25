import React, { useMemo, useRef, useState } from 'react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Eye,
  EyeOff,
  ImagePlus,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { Category, HeroSlide, Shop } from '../../types';
import { adminDb as db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { compressCatalogImage } from '../../lib/photos';
import { useToast } from '../Toast';
import { SafeImage } from '../SafeImage';

interface HeroBannerManagementSectionProps {
  slides: HeroSlide[];
  categories: Category[];
  shops: Shop[];
  onAudit: (action: string, targetPath: string, details: string) => Promise<void>;
}

const DEFAULT_BUTTON_LABEL = 'দোকান দেখুন';

export const HeroBannerManagementSection: React.FC<HeroBannerManagementSectionProps> = ({
  slides,
  categories,
  shops,
  onAudit,
}) => {
  const { notify } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const sortedSlides = useMemo(
    () =>
      [...slides].sort(
        (a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0) || a.slideId.localeCompare(b.slideId)
      ),
    [slides]
  );

  const categoryOptions = useMemo(() => {
    const map = new Map<string, string>();
    categories.forEach((c) => {
      if (c.isActive && c.name && c.scope !== 'product') {
        map.set(c.name, c.nameBn ? `${c.nameBn} (${c.name})` : c.name);
      }
    });
    shops.forEach((s) => {
      if (s.category && !map.has(s.category)) {
        map.set(s.category, s.category);
      }
    });
    return Array.from(map.entries()).map(([value, label]) => ({ value, label }));
  }, [categories, shops]);

  const categoryLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    map.set('All', 'সব দোকান (All)');
    categories.forEach((c) => {
      if (c.name) map.set(c.name, c.nameBn || c.name);
    });
    return map;
  }, [categories]);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [buttonLabel, setButtonLabel] = useState(DEFAULT_BUTTON_LABEL);
  const [targetCategory, setTargetCategory] = useState('All');
  const [imageUrl, setImageUrl] = useState('');
  const [sortOrder, setSortOrder] = useState<string>('1');
  const [isActive, setIsActive] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setDescription('');
    setButtonLabel(DEFAULT_BUTTON_LABEL);
    setTargetCategory('All');
    setImageUrl('');
    setSortOrder(String(sortedSlides.length + 1));
    setIsActive(true);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleEdit = (slide: HeroSlide) => {
    setEditingId(slide.slideId);
    setTitle(slide.title || '');
    setDescription(slide.description || '');
    setButtonLabel(slide.buttonLabel || DEFAULT_BUTTON_LABEL);
    setTargetCategory(slide.targetCategory || 'All');
    setImageUrl(slide.imageUrl || '');
    setSortOrder(String(Number(slide.sortOrder) || 0));
    setIsActive(Boolean(slide.isActive));
    setConfirmDeleteId(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const compressed = await compressCatalogImage(file, {
        maxDim: 1200,
        maxLength: 260_000,
      });
      setImageUrl(compressed);
      notify('ব্যানার ছবি সফলভাবে প্রস্তুত হয়েছে।', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'ছবি প্রসেস করা যায়নি।', 'error');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanImg = imageUrl.trim();
    if (!cleanImg) {
      notify('অনুগ্রহ করে একটি ব্যানার ছবি আপলোড করুন অথবা URL দিন।', 'error');
      return;
    }
    if (
      !cleanImg.startsWith('data:image/') &&
      !cleanImg.startsWith('https://') &&
      !cleanImg.startsWith('http://') &&
      !cleanImg.startsWith('/')
    ) {
      notify('সঠিক ছবি URL দিন (https:// বা আপলোড করা ছবি)।', 'error');
      return;
    }
    if (!cleanImg.startsWith('data:image/') && cleanImg.length > 500) {
      notify('ছবির URL সর্বোচ্চ ৫০০ অক্ষরের হতে পারে।', 'error');
      return;
    }

    const parsedOrder = Math.max(0, Math.min(1000, Math.round(Number(sortOrder) || 0)));
    const slideId = editingId || `SLIDE-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const payload = {
      slideId,
      title: title.trim().slice(0, 140),
      description: description.trim().slice(0, 400),
      buttonLabel: (buttonLabel.trim() || DEFAULT_BUTTON_LABEL).slice(0, 60),
      targetCategory: (targetCategory || 'All').slice(0, 80),
      imageUrl: cleanImg,
      sortOrder: parsedOrder,
      isActive,
      ...(editingId ? {} : { createdAt: serverTimestamp() }),
      updatedAt: serverTimestamp(),
    };

    setSaving(true);
    try {
      await setDoc(doc(db, 'heroSlides', slideId), payload, { merge: Boolean(editingId) });
      await onAudit(
        editingId ? 'hero_slide_updated' : 'hero_slide_created',
        `heroSlides/${slideId}`,
        `${editingId ? 'Updated' : 'Created'} slide "${payload.title || slideId}" -> ${payload.targetCategory}`
      );
      notify(editingId ? 'স্লাইড আপডেট হয়েছে।' : 'নতুন ব্যানার স্লাইড যুক্ত হয়েছে।', 'success');
      resetForm();
    } catch (err) {
      handleFirestoreError(err, editingId ? OperationType.UPDATE : OperationType.CREATE, `heroSlides/${slideId}`);
      notify('স্লাইড সংরক্ষণ করা যায়নি।', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (slide: HeroSlide) => {
    const nextActive = !slide.isActive;
    try {
      await updateDoc(doc(db, 'heroSlides', slide.slideId), {
        isActive: nextActive,
        updatedAt: serverTimestamp(),
      });
      await onAudit(
        'hero_slide_visibility',
        `heroSlides/${slide.slideId}`,
        `Set isActive=${nextActive}`
      );
      notify(
        nextActive
          ? 'স্লাইড চালু করা হয়েছে।'
          : 'স্লাইড লুকানো হয়েছে।',
        'success'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `heroSlides/${slide.slideId}`);
    }
  };

  const handleDelete = async (slide: HeroSlide) => {
    try {
      await deleteDoc(doc(db, 'heroSlides', slide.slideId));
      await onAudit('hero_slide_deleted', `heroSlides/${slide.slideId}`, `Deleted slide "${slide.title || slide.slideId}"`);
      if (editingId === slide.slideId) resetForm();
      setConfirmDeleteId(null);
      notify('স্লাইড মুছে ফেলা হয়েছে।', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `heroSlides/${slide.slideId}`);
    }
  };

  const handleMove = async (index: number, direction: -1 | 1) => {
    const swapIndex = index + direction;
    if (swapIndex < 0 || swapIndex >= sortedSlides.length) return;
    const current = sortedSlides[index];
    const target = sortedSlides[swapIndex];
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'heroSlides', current.slideId), {
        sortOrder: swapIndex + 1,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'heroSlides', target.slideId), {
        sortOrder: index + 1,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      await onAudit(
        'hero_slide_reorder',
        `heroSlides/${current.slideId}`,
        `Swapped order with ${target.slideId}`
      );
      notify('স্লাইডের ক্রম আপডেট হয়েছে।', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `heroSlides/${current.slideId}`);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">
          ব্যানার স্লাইডার (Hero Banners)
        </h1>
        <p className="text-sm text-slate-600 mt-0.5">
          কাস্টমার হোমপেজের উপরের স্লাইডারে ছবি, শিরোনাম, ডেসক্রিপশন, বাটন ও টার্গেট দোকান ক্যাটাগরি যুক্ত করুন।
        </p>
      </div>

      {/* Add / Edit Slide Form + Live Preview */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <form
          onSubmit={handleSave}
          className="xl:col-span-7 border border-slate-200 rounded-xl bg-white p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <h2 className="text-base font-bold text-slate-900">
              {editingId ? 'স্লাইড এডিট করুন' : 'নতুন ব্যানার স্লাইড যোগ করুন'}
            </h2>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                বাতিল
              </button>
            )}
          </div>

          {/* Image Upload */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700">
              ব্যানার ছবি (প্রস্তাবিত: ল্যান্ডস্কেপ / চওড়া ছবি) *
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => void handleImagePick(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 cursor-pointer disabled:opacity-60"
              >
                <ImagePlus className="w-4 h-4" />
                {uploading ? 'প্রসেস হচ্ছে...' : 'ছবি আপলোড করুন'}
              </button>
              {imageUrl && (
                <button
                  type="button"
                  onClick={() => setImageUrl('')}
                  className="px-3 py-2 text-xs font-medium text-red-700 border border-red-200 rounded-lg hover:bg-red-50 cursor-pointer"
                >
                  ছবি সরান
                </button>
              )}
            </div>
            <input
              type="text"
              value={imageUrl.startsWith('data:image/') ? '' : imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="অথবা ছবির URL দিন (https://...)"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700"
            />
            {imageUrl.startsWith('data:image/') && (
              <p className="text-[11px] text-emerald-700 font-medium">
                আপলোড করা ছবি প্রস্তুত আছে (অপটিমাইজড JPEG)।
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                টাইটেল / শিরোনাম
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={140}
                placeholder="যেমন: তাজা মুদি পণ্যে আজ বিশেষ ছাড়!"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                ডেসক্রিপশন / বিবরণ
              </label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={400}
                rows={2}
                placeholder="যেমন: আপনার এলাকার বিশ্বস্ত দোকান থেকে দ্রুত ডেলিভারি নিন।"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                বাটনের লেখা (Button Text)
              </label>
              <input
                type="text"
                value={buttonLabel}
                onChange={(e) => setButtonLabel(e.target.value)}
                maxLength={60}
                placeholder="যেমন: দোকান দেখুন"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                বাটনে ক্লিক করলে কোন ক্যাটাগরির দোকানে যাবে?
              </label>
              <select
                value={targetCategory}
                onChange={(e) => setTargetCategory(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700"
              >
                <option value="All">সব দোকান (All Shops)</option>
                {categoryOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                ক্রম নম্বর (Sort Order)
              </label>
              <input
                type="number"
                min={0}
                max={1000}
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700 tabular-nums"
              />
            </div>

            <div className="flex items-end pb-1.5">
              <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="w-4 h-4 accent-emerald-700 rounded"
                />
                কাস্টমার হোমপেজে দেখাবে
              </label>
            </div>
          </div>

          <div className="flex items-center gap-3 pt-2">
            <button
              type="submit"
              disabled={saving || uploading}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 cursor-pointer disabled:opacity-60"
            >
              <Plus className="w-4 h-4" />
              {saving ? 'সংরক্ষণ হচ্ছে...' : editingId ? 'আপডেট সংরক্ষণ করুন' : 'স্লাইড আপলোড করুন'}
            </button>
          </div>
        </form>

        {/* Live Preview */}
        <div className="xl:col-span-5 space-y-2">
          <p className="text-xs font-semibold text-slate-600">লাইভ প্রিভিউ (কাস্টমার যেভাবে দেখবে)</p>
          <div className="rounded-xl overflow-hidden border border-slate-200 relative min-h-[240px] bg-slate-900 flex items-end">
            {imageUrl ? (
              <SafeImage
                src={imageUrl}
                alt={title || 'Banner preview'}
                className="absolute inset-0 w-full h-full object-cover"
              />
            ) : (
              <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-400">
                ছবি আপলোড করলে এখানে প্রিভিউ দেখাবে
              </div>
            )}
            <div className="relative z-10 w-full bg-gradient-to-t from-slate-950/90 via-slate-950/50 to-transparent p-5 pt-14 space-y-2">
              {title.trim() && (
                <h3 className="font-display text-xl font-bold text-white leading-tight">
                  {title}
                </h3>
              )}
              {description.trim() && (
                <p className="text-xs text-slate-200 max-w-md leading-relaxed">
                  {description}
                </p>
              )}
              <div className="pt-1">
                <span className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold">
                  {buttonLabel.trim() || DEFAULT_BUTTON_LABEL}
                  <ArrowRight className="w-3.5 h-3.5" />
                </span>
              </div>
            </div>
          </div>
          <p className="text-[11px] text-slate-500">
            টার্গেট ক্যাটাগরি:{' '}
            <strong className="text-slate-700">
              {categoryLabelMap.get(targetCategory) || targetCategory}
            </strong>
          </p>
        </div>
      </div>

      {/* Existing Slides List */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">
            আপলোড করা স্লাইডসমূহ ({sortedSlides.length})
          </h2>
          <p className="text-xs text-slate-500">
            একাধিক স্লাইড থাকলে কাস্টমার পেজে অটো-স্লাইডার চালু থাকবে।
          </p>
        </div>

        {sortedSlides.length === 0 ? (
          <div className="border border-dashed border-slate-300 rounded-xl p-10 text-center text-sm text-slate-500 bg-slate-50/50">
            এখনো কোনো ব্যানার স্লাইড আপলোড করা হয়নি। উপরের ফর্ম থেকে প্রথম স্লাইডটি যোগ করুন।
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3">
            {sortedSlides.map((slide, idx) => (
              <div
                key={slide.slideId}
                className={`border rounded-xl bg-white p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center gap-4 ${
                  slide.isActive ? 'border-slate-200' : 'border-slate-200 opacity-70 bg-slate-50'
                }`}
              >
                <div className="w-full sm:w-44 h-28 rounded-lg overflow-hidden bg-slate-100 border border-slate-200 shrink-0">
                  <SafeImage
                    src={slide.imageUrl}
                    alt={slide.title || 'Banner slide'}
                    className="w-full h-full object-cover"
                  />
                </div>

                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-mono font-semibold text-slate-500">
                      #{idx + 1}
                    </span>
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                        slide.isActive
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {slide.isActive ? 'সক্রিয়' : 'লুকানো'}
                    </span>
                    <span className="text-[11px] text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
                      ক্যাটাগরি: {categoryLabelMap.get(slide.targetCategory) || slide.targetCategory}
                    </span>
                  </div>
                  <h3 className="text-sm font-bold text-slate-900 truncate">
                    {slide.title || '(শিরোনাম ছাড়া স্লাইড)'}
                  </h3>
                  {slide.description && (
                    <p className="text-xs text-slate-600 line-clamp-2">{slide.description}</p>
                  )}
                  <p className="text-xs text-emerald-700 font-medium">
                    বাটন: {slide.buttonLabel || DEFAULT_BUTTON_LABEL}
                  </p>
                </div>

                <div className="flex flex-wrap sm:flex-col items-center sm:items-end gap-1.5 shrink-0">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleMove(idx, -1)}
                      disabled={idx === 0}
                      title="উপরে নিন"
                      className="p-1.5 border border-slate-200 rounded-md hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleMove(idx, 1)}
                      disabled={idx === sortedSlides.length - 1}
                      title="নিচে নিন"
                      className="p-1.5 border border-slate-200 rounded-md hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleEdit(slide)}
                      title="এডিট"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      এডিট
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleActive(slide)}
                      title={slide.isActive ? 'লুকান' : 'দেখান'}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer"
                    >
                      {slide.isActive ? (
                        <>
                          <EyeOff className="w-3.5 h-3.5" />
                          লুকান
                        </>
                      ) : (
                        <>
                          <Eye className="w-3.5 h-3.5" />
                          দেখান
                        </>
                      )}
                    </button>
                  </div>
                  {confirmDeleteId === slide.slideId ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleDelete(slide)}
                        className="px-2.5 py-1 text-[11px] font-semibold bg-red-600 text-white rounded-md hover:bg-red-700 cursor-pointer"
                      >
                        নিশ্চিত মুছুন
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100 rounded-md cursor-pointer"
                      >
                        না
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(slide.slideId)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      মুছে ফেলুন
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
