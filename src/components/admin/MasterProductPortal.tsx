import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  documentId,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  writeBatch,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Database,
  Layers,
  Package,
  RefreshCw,
  Search,
  ShieldAlert,
  Store,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Category, Product, ProductUnitType, ProductVariant, Shop } from '../../types';
import { adminDb as db } from '../../lib/firebase';
import { formatBDT, formatKg } from '../../lib/i18n';
import { GENERATED_IMAGES } from '../../lib/seedData';
import { compressCatalogImage, compressVariantImage } from '../../lib/photos';
import { clearCatalogCacheTimestamp, idbSet } from '../../lib/catalogCache';
import { publishCatalogBundle } from '../../lib/catalogVersion';
import {
  formatProductPackLabel,
  getProductPriceRange,
  getProductVariants,
  getUnitOption,
  getMinOrderQty,
  hasNumericQuantity,
  inferUnitType,
  PRODUCT_UNIT_OPTIONS,
  requiresEvenOrderQty,
  usesSingleImageForVariants,
} from '../../lib/units';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../Toast';
import { SafeImage } from '../SafeImage';
import { ProductCollageFrame } from '../customer/ProductCollageFrame';
import { EmailPasswordSignInCard } from '../auth/EmailPasswordSignInCard';

interface MasterProductPortalProps {
  onBackToAdmin: () => void;
}

interface VariantDraft {
  variantId: string;
  label: string;
  price: string;
  discountPercent: string;
  weightKg: string;
  imageUrl: string;
}

interface MasterProductGroup {
  groupKey: string;
  masterProductId: string;
  representative: Product;
  items: Product[];
  shopCount: number;
  activeCount: number;
  minPrice: number;
  maxPrice: number;
  hasPriceDiff: boolean;
  hasVariantDiff: boolean;
}

type MasterFilterChip = 'all' | 'multi' | 'price_diff' | 'custom_amount';

function makeEmptyVariantDrafts(): VariantDraft[] {
  return [1, 2, 3, 4].map((num) => ({
    variantId: `var-${num}`,
    label: '',
    price: '',
    discountPercent: '0',
    weightKg: '1',
    imageUrl: '',
  }));
}

function isSafeImageInput(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (/^data:image\/(jpeg|png|webp);base64,/.test(trimmed)) {
    return trimmed.length <= 300_000;
  }
  return (
    trimmed.length <= 2000 &&
    (trimmed.startsWith('https://') ||
      trimmed.startsWith('http://') ||
      trimmed.startsWith('/'))
  );
}

function getNormalizedProductName(p: Product): string {
  return (p.nameBn || p.name || p.productId).trim().toLowerCase().replace(/\s+/g, ' ');
}

function getMasterGroupKey(p: Product): string {
  const explicit = p.masterProductId?.trim();
  if (explicit) return `m:${explicit}`;
  return `n:${getNormalizedProductName(p)}`;
}

export const MasterProductPortal: React.FC<MasterProductPortalProps> = ({ onBackToAdmin }) => {
  const { user, isSuperAdmin, authReady } = useAuth();
  const { notify } = useToast();

  const [products, setProducts] = useState<Product[]>([]);
  const [shops, setShops] = useState<Shop[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [filterChip, setFilterChip] = useState<MasterFilterChip>('all');

  // Edit modal state
  const [editingGroup, setEditingGroup] = useState<MasterProductGroup | null>(null);
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [formNameBn, setFormNameBn] = useState('');
  const [formName, setFormName] = useState('');
  const [formCat, setFormCat] = useState('Groceries');
  const [formUnitType, setFormUnitType] = useState<ProductUnitType>('kg');
  const [formUnit, setFormUnit] = useState('1 কেজি');
  const [formPrice, setFormPrice] = useState('120');
  const [formDiscount, setFormDiscount] = useState('0');
  const [formWeight, setFormWeight] = useState('1');
  const [formAllowCustomAmount, setFormAllowCustomAmount] = useState(false);
  const [formMinCustomAmount, setFormMinCustomAmount] = useState('20');
  const [formHasVariants, setFormHasVariants] = useState(false);
  const [formUseSingleImageForVariants, setFormUseSingleImageForVariants] = useState(false);
  const [formHasMinOrderQty, setFormHasMinOrderQty] = useState(false);
  const [formMinOrderQty, setFormMinOrderQty] = useState('2');
  const [formRequireEvenQty, setFormRequireEvenQty] = useState(false);
  const [variantDrafts, setVariantDrafts] = useState<VariantDraft[]>(makeEmptyVariantDrafts);
  const [formImg, setFormImg] = useState(GENERATED_IMAGES.pantryBundle);
  const [formImgBusy, setFormImgBusy] = useState(false);
  const [variantUploadBusyIdx, setVariantUploadBusyIdx] = useState<number | null>(null);
  const [formDesc, setFormDesc] = useState('');
  const [activeMode, setActiveMode] = useState<'keep' | 'active' | 'inactive'>('keep');

  const shopById = useMemo(() => new Map(shops.map((s) => [s.shopId, s])), [shops]);

  const loadAllData = useCallback(
    async (isManualRefresh = false) => {
      if (!isSuperAdmin) return;
      if (isManualRefresh) setRefreshing(true);
      else setLoading(true);
      try {
        // Paginate through ALL products (up to 6000) so no shop copy is ever missed
        const fetchedProducts: Product[] = [];
        let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;
        for (let page = 0; page < 20; page += 1) {
          const pageQuery: Query<DocumentData> = lastDoc
            ? query(collection(db, 'products'), orderBy(documentId()), startAfter(lastDoc), limit(300))
            : query(collection(db, 'products'), orderBy(documentId()), limit(300));
          const snap: QuerySnapshot<DocumentData> = await getDocs(pageQuery);
          if (snap.empty) break;
          snap.docs.forEach((d) => {
            const raw = d.data();
            fetchedProducts.push({ ...raw, productId: raw.productId || d.id } as Product);
          });
          lastDoc = snap.docs[snap.docs.length - 1];
          if (snap.size < 300) break;
        }

        const fetchedShops: Shop[] = [];
        let lastShopDoc: QueryDocumentSnapshot<DocumentData> | null = null;
        for (let page = 0; page < 5; page += 1) {
          const shopQuery: Query<DocumentData> = lastShopDoc
            ? query(collection(db, 'shops'), orderBy(documentId()), startAfter(lastShopDoc), limit(200))
            : query(collection(db, 'shops'), orderBy(documentId()), limit(200));
          const snap: QuerySnapshot<DocumentData> = await getDocs(shopQuery);
          if (snap.empty) break;
          snap.docs.forEach((d) => {
            const raw = d.data();
            fetchedShops.push({ ...raw, shopId: raw.shopId || d.id } as Shop);
          });
          lastShopDoc = snap.docs[snap.docs.length - 1];
          if (snap.size < 200) break;
        }

        const catSnap = await getDocs(query(collection(db, 'categories'), limit(150)));
        const fetchedCategories = catSnap.docs.map((d) => {
          const raw = d.data();
          return { ...raw, categoryId: raw.categoryId || d.id } as Category;
        });

        setProducts(fetchedProducts);
        setShops(fetchedShops);
        setCategories(fetchedCategories);
        void idbSet('admin_col_products_v2', { ts: Date.now(), data: fetchedProducts });
        void idbSet('admin_col_shops_v2', { ts: Date.now(), data: fetchedShops });
        void idbSet('admin_col_categories_v2', { ts: Date.now(), data: fetchedCategories });
        if (isManualRefresh) {
          notify('মাস্টার পণ্য তালিকা রিফ্রেশ হয়েছে।', 'success');
        }
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'পণ্যের তালিকা লোড করা যায়নি।',
          'error'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [isSuperAdmin, notify]
  );

  useEffect(() => {
    if (isSuperAdmin) {
      void loadAllData(false);
    }
  }, [isSuperAdmin, loadAllData]);

  const masterGroups = useMemo<MasterProductGroup[]>(() => {
    const map = new Map<string, Product[]>();
    const nameToExplicitKeys = new Map<string, Set<string>>();

    // First pass: group explicitly linked products by masterProductId
    for (const p of products) {
      if (p.masterProductId?.trim()) {
        const key = `m:${p.masterProductId.trim()}`;
        const list = map.get(key);
        if (list) list.push(p);
        else map.set(key, [p]);

        const norm = getNormalizedProductName(p);
        const existingKeys = nameToExplicitKeys.get(norm);
        if (existingKeys) existingKeys.add(key);
        else nameToExplicitKeys.set(norm, new Set([key]));
      }
    }

    // Second pass: attach legacy unlinked products to a matching explicit group
    // when unambiguous, otherwise group them together by normalized name
    for (const p of products) {
      if (p.masterProductId?.trim()) continue;
      const norm = getNormalizedProductName(p);
      const matchedExplicit = nameToExplicitKeys.get(norm);
      const key =
        matchedExplicit && matchedExplicit.size === 1
          ? Array.from(matchedExplicit)[0]
          : getMasterGroupKey(p);
      const list = map.get(key);
      if (list) list.push(p);
      else map.set(key, [p]);
    }
    const groups: MasterProductGroup[] = [];
    map.forEach((items, groupKey) => {
      // Pick the first active product (or first overall) as representative
      const representative = items.find((i) => i.isActive) || items[0];
      const existingMaster = items.find((i) => i.masterProductId?.trim())?.masterProductId?.trim();
      const masterProductId = existingMaster || `master-${representative.productId}`;
      const priceValues = items.map((i) => Number(i.price) || 0);
      const minPrice = Math.min(...priceValues);
      const maxPrice = Math.max(...priceValues);
      const activeCount = items.filter((i) => i.isActive).length;
      const variantCounts = new Set(items.map((i) => getProductVariants(i).length));
      groups.push({
        groupKey,
        masterProductId,
        representative,
        items: [...items].sort((a, b) => {
          const sA = shopById.get(a.shopId)?.nameBn || shopById.get(a.shopId)?.name || a.shopId;
          const sB = shopById.get(b.shopId)?.nameBn || shopById.get(b.shopId)?.name || b.shopId;
          return sA.localeCompare(sB);
        }),
        shopCount: new Set(items.map((i) => i.shopId)).size,
        activeCount,
        minPrice,
        maxPrice,
        hasPriceDiff: minPrice !== maxPrice,
        hasVariantDiff: variantCounts.size > 1,
      });
    });
    return groups.sort((a, b) =>
      (a.representative.nameBn || a.representative.name).localeCompare(
        b.representative.nameBn || b.representative.name
      )
    );
  }, [products, shopById]);

  const categoryOptions = useMemo(() => {
    const active = categories.filter(
      (c) => c.isActive && (!c.scope || c.scope === 'product' || c.scope === 'both')
    );
    return active.length > 0 ? active : categories;
  }, [categories]);

  const filteredGroups = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return masterGroups.filter((g) => {
      const rep = g.representative;
      if (categoryFilter !== 'All' && rep.category !== categoryFilter) return false;
      if (filterChip === 'multi' && g.shopCount < 2) return false;
      if (filterChip === 'price_diff' && !g.hasPriceDiff) return false;
      if (filterChip === 'custom_amount' && rep.allowCustomAmount !== true) return false;
      if (q) {
        const hay = `${rep.nameBn || ''} ${rep.name || ''} ${rep.category || ''} ${rep.unit || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [masterGroups, categoryFilter, filterChip, searchTerm]);

  const stats = useMemo(() => {
    const multiCount = masterGroups.filter((g) => g.shopCount >= 2).length;
    const priceDiffCount = masterGroups.filter((g) => g.hasPriceDiff).length;
    return {
      uniqueProducts: masterGroups.length,
      totalShopEntries: products.length,
      multiCount,
      priceDiffCount,
    };
  }, [masterGroups, products.length]);

  const openEditor = (group: MasterProductGroup) => {
    const rep = group.representative;
    setEditingGroup(group);
    setSelectedProductIds(group.items.map((i) => i.productId));
    setConfirmDelete(false);
    setActiveMode('keep');

    setFormNameBn(rep.nameBn || rep.name || '');
    setFormName(rep.name || '');
    setFormCat(rep.category || 'Groceries');
    const inferred = inferUnitType(rep.unit, rep.unitType);
    setFormUnitType(inferred);
    setFormUnit(rep.unit || getUnitOption(inferred).defaultUnitTextBn);
    setFormPrice(String(rep.price ?? 0));
    setFormDiscount(String(rep.discountPercent || 0));
    setFormWeight(String(rep.weightKg ?? 1));
    setFormAllowCustomAmount(rep.allowCustomAmount === true);
    setFormMinCustomAmount(
      String(
        typeof rep.minCustomAmountBDT === 'number' && rep.minCustomAmountBDT >= 1
          ? Math.round(rep.minCustomAmountBDT)
          : 20
      )
    );
    setFormImg(rep.imageUrl || GENERATED_IMAGES.pantryBundle);
    setFormDesc(rep.description || '');

    const existingVars = getProductVariants(rep);
    setFormHasMinOrderQty(rep.hasMinOrderQty === true);
    setFormMinOrderQty(String(Math.max(1, getMinOrderQty(rep) || 2)));
    setFormRequireEvenQty(requiresEvenOrderQty(rep));
    if (existingVars.length > 0) {
      setFormHasVariants(true);
      setFormUseSingleImageForVariants(rep.useSingleImageForVariants === true);
      const nextDrafts = makeEmptyVariantDrafts();
      existingVars.slice(0, 4).forEach((ev, idx) => {
        nextDrafts[idx] = {
          variantId: ev.variantId || `var-${idx + 1}`,
          label: ev.label || '',
          price: String(ev.price ?? ''),
          discountPercent: String(ev.discountPercent || 0),
          weightKg: String(ev.weightKg ?? 0.5),
          imageUrl: ev.imageUrl || '',
        };
      });
      setVariantDrafts(nextDrafts);
    } else {
      setFormHasVariants(false);
      setFormUseSingleImageForVariants(false);
      setVariantDrafts(makeEmptyVariantDrafts());
    }
  };

  const closeEditor = () => {
    if (saving || deleting) return;
    setEditingGroup(null);
    setConfirmDelete(false);
  };

  const handleSelectUnitType = (nextType: ProductUnitType) => {
    setFormUnitType(nextType);
    const opt = getUnitOption(nextType);
    setFormUnit(opt.defaultUnitTextBn);
    setFormWeight(String(opt.defaultWeightKg));
  };

  const updateVariantField = (idx: number, key: keyof VariantDraft, value: string) => {
    setVariantDrafts((prev) => prev.map((row, i) => (i === idx ? { ...row, [key]: value } : row)));
  };

  const handleUploadMainPhoto = async (file?: File) => {
    if (!file) return;
    setFormImgBusy(true);
    try {
      const dataUrl = await compressCatalogImage(file);
      setFormImg(dataUrl);
      notify('মূল ছবি যুক্ত হয়েছে।', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'ছবি আপলোড করা যায়নি।', 'error');
    } finally {
      setFormImgBusy(false);
    }
  };

  const handleUploadVariantPhoto = async (file: File | undefined, idx: number) => {
    if (!file) return;
    setVariantUploadBusyIdx(idx);
    try {
      const dataUrl = await compressVariantImage(file);
      updateVariantField(idx, 'imageUrl', dataUrl);
      notify(`সাইজ / ছবি #${idx + 1} যুক্ত হয়েছে।`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'ছবি আপলোড করা যায়নি।', 'error');
    } finally {
      setVariantUploadBusyIdx(null);
    }
  };

  const previewVariants = useMemo<ProductVariant[]>(() => {
    const sharedImg = formImg.trim() || GENERATED_IMAGES.pantryBundle;
    return variantDrafts
      .filter((v) =>
        formUseSingleImageForVariants
          ? Boolean(v.label.trim() && Number(v.price) > 0)
          : Boolean(v.imageUrl.trim() || (v.label.trim() && Number(v.price) > 0))
      )
      .map((v, idx) => ({
        variantId: v.variantId || `var-${idx + 1}`,
        label: v.label.trim() || `সাইজ ${idx + 1}`,
        price: Math.max(0, Number(v.price) || 0),
        discountPercent: Math.min(90, Math.max(0, Number(v.discountPercent) || 0)),
        weightKg: Math.max(0.01, Number(v.weightKg) || 0.5),
        stock: 9999,
        imageUrl: formUseSingleImageForVariants ? sharedImg : v.imageUrl.trim() || sharedImg,
      }));
  }, [variantDrafts, formImg, formUseSingleImageForVariants]);

  const toggleProductSelection = (productId: string) => {
    setSelectedProductIds((prev) =>
      prev.includes(productId) ? prev.filter((id) => id !== productId) : [...prev, productId]
    );
  };

  const handleSaveAllShops = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingGroup) return;
    const targetItems = editingGroup.items.filter((i) => selectedProductIds.includes(i.productId));
    if (targetItems.length === 0) {
      notify('কমপক্ষে একটি দোকান সিলেক্ট করুন।', 'error');
      return;
    }

    const usingSingleVariantImg = formHasVariants && formUseSingleImageForVariants;
    if ((!formHasVariants || usingSingleVariantImg) && !isSafeImageInput(formImg)) {
      notify('মূল ছবির লিংকটি সঠিক নয়। https://, http:// অথবা / দিয়ে শুরু হওয়া লিংক দিন।', 'error');
      return;
    }

    const safeNameBn = (formNameBn.trim() || formName.trim()).slice(0, 140);
    const safeName = (formName.trim() || formNameBn.trim()).slice(0, 140);
    if (!safeNameBn) {
      notify('পণ্যের নাম (বাংলায়) লিখুন।', 'error');
      return;
    }

    const trimmedUnit = formUnit.trim().slice(0, 40);
    const detectedFromText = trimmedUnit ? inferUnitType(trimmedUnit, undefined) : 'custom';
    const effectiveUnitType: ProductUnitType =
      formUnitType === 'custom'
        ? 'custom'
        : trimmedUnit &&
            trimmedUnit !== getUnitOption(formUnitType).defaultUnitTextBn &&
            detectedFromText !== 'custom'
          ? detectedFromText
          : formUnitType;

    const sharedImageUrl = formImg.trim() || GENERATED_IMAGES.pantryBundle;

    let cleanedVariants: ProductVariant[] = [];
    if (formHasVariants) {
      const incompleteSlotIdx = variantDrafts.findIndex((v) =>
        usingSingleVariantImg
          ? (v.label.trim() || (v.price.trim() && Number(v.price) > 0)) &&
            (!v.label.trim() || !(Number(v.price) > 0))
          : (v.label.trim() || v.imageUrl.trim()) && (!v.label.trim() || !(Number(v.price) > 0))
      );
      if (incompleteSlotIdx >= 0) {
        notify(
          `সাইজ / ভেরিয়েশন #${incompleteSlotIdx + 1} এর পরিমাণ অথবা দাম অসম্পূর্ণ আছে। সম্পূর্ণ তথ্য দিন অথবা ঘরটি খালি করুন।`,
          'error'
        );
        return;
      }
      if (!usingSingleVariantImg) {
        const invalidIdx = variantDrafts.findIndex(
          (v) => v.label.trim() && Number(v.price) > 0 && v.imageUrl.trim() && !isSafeImageInput(v.imageUrl)
        );
        if (invalidIdx >= 0) {
          notify(
            `সাইজ / ছবি #${invalidIdx + 1} এর লিংকটি সঠিক নয় বা ২০০০ অক্ষরের বেশি।`,
            'error'
          );
          return;
        }
      }
      cleanedVariants = variantDrafts
        .filter((v) => v.label.trim() && Number(v.price) > 0)
        .map((v, idx) => ({
          variantId: v.variantId || `var-${idx + 1}`,
          label: v.label.trim().slice(0, 40),
          price: Math.max(0, Number(v.price) || 0),
          discountPercent: Math.min(90, Math.max(0, Number(v.discountPercent) || 0)),
          weightKg: Math.max(0.01, Number(v.weightKg) || 0.5),
          stock: 9999,
          imageUrl: usingSingleVariantImg
            ? sharedImageUrl
            : v.imageUrl.trim() && isSafeImageInput(v.imageUrl)
              ? v.imageUrl.trim()
              : sharedImageUrl,
        }));
      if (cleanedVariants.length === 0) {
        notify('কমপক্ষে ১টি ভ্যারিয়েন্টের পরিমাণ ও দাম দিন।', 'error');
        return;
      }
      if (!usingSingleVariantImg) {
        const approxBytes = cleanedVariants.reduce((sum, v) => sum + v.imageUrl.length, 0);
        if (approxBytes > 820_000) {
          notify('ভ্যারিয়েন্টের ছবিগুলো মিলিয়ে অনেক বড় হয়ে গেছে। ছোট ছবি বা লিংক ব্যবহার করুন।', 'error');
          return;
        }
      } else if (sharedImageUrl.length > 420_000) {
        notify('ছবিটি অনেক বড় হয়ে গেছে। ছোট ছবি বা HTTPS লিংক ব্যবহার করুন।', 'error');
        return;
      }
    }

    const primaryVariant = formHasVariants ? cleanedVariants[0] : undefined;
    const safeWeightKg = primaryVariant
      ? primaryVariant.weightKg
      : Math.min(500, Math.max(0.01, Number(formWeight) || 0.5));
    const normalizedUnit = primaryVariant
      ? primaryVariant.label
      : trimmedUnit && hasNumericQuantity(trimmedUnit)
        ? trimmedUnit
        : formatProductPackLabel(
            {
              unit: trimmedUnit || getUnitOption(effectiveUnitType).defaultUnitTextBn,
              unitType: effectiveUnitType,
              weightKg: safeWeightKg,
            },
            'bn'
          ).slice(0, 40);

    const parsedMinCustom = Math.round(Number(formMinCustomAmount));
    const safeMinCustom =
      Number.isFinite(parsedMinCustom) && parsedMinCustom >= 1
        ? Math.min(10000, parsedMinCustom)
        : 20;

    const parsedMinOrderQty = Math.floor(Number(formMinOrderQty));
    if (formHasMinOrderQty && (!Number.isFinite(parsedMinOrderQty) || parsedMinOrderQty < 1 || parsedMinOrderQty > 1000)) {
      notify('সর্বনিম্ন অর্ডারের পরিমাণ ১ থেকে ১০০০ এর মধ্যে লিখুন।', 'error');
      return;
    }
    if (formHasMinOrderQty && formRequireEvenQty && parsedMinOrderQty % 2 !== 0) {
      notify('শুধু জোড় সংখ্যা চালু থাকলে সর্বনিম্ন পরিমাণ অবশ্যই জোড় সংখ্যা (যেমন: ২, ৪, ৬) হতে হবে।', 'error');
      return;
    }

    const sharedUpdate: Partial<Product> = {
      masterProductId: editingGroup.masterProductId,
      name: safeName,
      nameBn: safeNameBn,
      category: formCat.slice(0, 60),
      description: formDesc.trim().slice(0, 600) || 'Quality local product.',
      price: primaryVariant ? primaryVariant.price : Math.max(0, Number(formPrice) || 0),
      discountPercent: primaryVariant
        ? primaryVariant.discountPercent || 0
        : Math.min(90, Math.max(0, Number(formDiscount) || 0)),
      unit: normalizedUnit,
      unitType: inferUnitType(normalizedUnit, effectiveUnitType),
      allowCustomAmount: formAllowCustomAmount,
      minCustomAmountBDT: safeMinCustom,
      hasVariants: formHasVariants && cleanedVariants.length > 0,
      useSingleImageForVariants: formHasVariants && cleanedVariants.length > 0 ? formUseSingleImageForVariants : false,
      variants: formHasVariants ? cleanedVariants : [],
      hasMinOrderQty: formHasMinOrderQty,
      minOrderQty: formHasMinOrderQty ? parsedMinOrderQty : 1,
      requireEvenQty: formHasMinOrderQty && formRequireEvenQty,
      weightKg: safeWeightKg,
      stock: 9999,
      imageUrl: usingSingleVariantImg
        ? sharedImageUrl
        : primaryVariant
          ? primaryVariant.imageUrl
          : sharedImageUrl,
    };

    if (activeMode === 'active') sharedUpdate.isActive = true;
    if (activeMode === 'inactive') sharedUpdate.isActive = false;

    const targetIdSet = new Set(targetItems.map((i) => i.productId));

    setSaving(true);
    try {
      const MAX_DOCS = 100;
      const MAX_BYTES = 3_200_000;
      const estPerDoc = JSON.stringify(sharedUpdate).length + 256;
      let batch = writeBatch(db);
      let docsInBatch = 0;
      let bytesInBatch = 0;

      for (const item of targetItems) {
        if (docsInBatch > 0 && (docsInBatch >= MAX_DOCS || bytesInBatch + estPerDoc > MAX_BYTES)) {
          await batch.commit();
          batch = writeBatch(db);
          docsInBatch = 0;
          bytesInBatch = 0;
        }
        batch.set(
          doc(db, 'products', item.productId),
          {
            ...sharedUpdate,
            productId: item.productId,
            shopId: item.shopId,
            locationId: item.locationId,
            isPopular: item.isPopular ?? true,
            isActive:
              sharedUpdate.isActive !== undefined
                ? sharedUpdate.isActive
                : item.isActive !== false,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        docsInBatch += 1;
        bytesInBatch += estPerDoc;
      }
      if (docsInBatch > 0) {
        await batch.commit();
      }

      const nextAllProducts = products.map((p) =>
        targetIdSet.has(p.productId) ? { ...p, ...sharedUpdate } : p
      );
      setProducts(nextAllProducts);
      await idbSet('admin_col_products_v2', { ts: Date.now(), data: nextAllProducts });

      await clearCatalogCacheTimestamp();
      const pubRes = await publishCatalogBundle(db, {
        products: nextAllProducts,
        shops,
        categories,
      });
      await idbSet('admin_col_products_v2', { ts: Date.now(), version: pubRes.version, data: nextAllProducts });

      notify(
        `"${safeNameBn}" মোট ${targetItems.length}টি দোকানে সব তথ্যসহ একসাথে আপডেট হয়েছে এবং কাস্টমার অ্যাপে লাইভ হয়েছে!`,
        'success'
      );
      setEditingGroup(null);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'সব দোকানে আপডেট করা যায়নি। আবার চেষ্টা করুন।',
        'error'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSelected = async () => {
    if (!editingGroup) return;
    const targetItems = editingGroup.items.filter((i) => selectedProductIds.includes(i.productId));
    if (targetItems.length === 0) return;

    const targetIdSet = new Set(targetItems.map((i) => i.productId));
    setDeleting(true);
    try {
      const CHUNK_SIZE = 200;
      for (let start = 0; start < targetItems.length; start += CHUNK_SIZE) {
        const chunk = targetItems.slice(start, start + CHUNK_SIZE);
        const batch = writeBatch(db);
        chunk.forEach((item) => batch.delete(doc(db, 'products', item.productId)));
        await batch.commit();
      }
      const nextAllProducts = products.filter((p) => !targetIdSet.has(p.productId));
      setProducts(nextAllProducts);
      await idbSet('admin_col_products_v2', { ts: Date.now(), data: nextAllProducts });

      await clearCatalogCacheTimestamp();
      const pubRes = await publishCatalogBundle(db, {
        products: nextAllProducts,
        shops,
        categories,
      });
      await idbSet('admin_col_products_v2', { ts: Date.now(), version: pubRes.version, data: nextAllProducts });

      notify(`মোট ${targetItems.length}টি দোকান থেকে পণ্যটি মুছে ফেলা হয়েছে।`, 'info');
      setEditingGroup(null);
      setConfirmDelete(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'মুছে ফেলা যায়নি।', 'error');
    } finally {
      setDeleting(false);
    }
  };

  if (!authReady) {
    return (
      <div className="max-w-lg mx-auto px-4 py-20 text-center text-sm text-slate-500">
        <div className="w-6 h-6 mx-auto mb-3 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
        অ্যাকাউন্ট যাচাই হচ্ছে...
      </div>
    );
  }

  if (!user || !isSuperAdmin) {
    return (
      <EmailPasswordSignInCard
        title="মাস্টার পণ্য পোর্টাল (Admin)"
        subtitle="অ্যাডমিনের ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করুন। এখান থেকে এক ক্লিকে সব দোকানের পণ্য একসাথে আপডেট করা যায়।"
        icon={<ShieldAlert className="w-5 h-5 text-blue-700" />}
        allowRegistration={false}
        emailPlaceholder="example@gmail.com"
      />
    );
  }

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Top Header Strip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-blue-800 text-xs font-semibold">
            <Database className="w-4 h-4" />
            <span>Master Product Sync Portal</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900">
            মাস্টার পণ্য তালিকা ও বাল্ক আপডেট
          </h1>
          <p className="text-sm text-slate-600 max-w-2xl">
            এখান থেকে যেকোনো পণ্যের নাম, দাম, ছাড়, ওজন, ছবি বা সাইজ পরিবর্তন করলে ওই পণ্যটি যেসব দোকানে আছে সব দোকানে একসাথে আপডেট হয়ে যাবে।
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadAllData(true)}
            disabled={refreshing || loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            রিফ্রেশ
          </button>
          <button
            type="button"
            onClick={onBackToAdmin}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            অ্যাডমিন প্যানেল
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="border border-slate-200 rounded-xl p-4 bg-white">
          <p className="text-xs text-slate-500 font-medium">মোট ইউনিক পণ্য</p>
          <p className="font-mono text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {stats.uniqueProducts}
          </p>
        </div>
        <div className="border border-slate-200 rounded-xl p-4 bg-white">
          <p className="text-xs text-slate-500 font-medium">মোট দোকানে তালিকাভুক্ত</p>
          <p className="font-mono text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
            {stats.totalShopEntries}
          </p>
        </div>
        <div className="border border-slate-200 rounded-xl p-4 bg-white">
          <p className="text-xs text-slate-500 font-medium">একাধিক দোকানে থাকা পণ্য</p>
          <p className="font-mono text-2xl font-bold text-blue-700 mt-1 tabular-nums">
            {stats.multiCount}
          </p>
        </div>
        <div className="border border-amber-200 rounded-xl p-4 bg-amber-50/60">
          <p className="text-xs text-amber-800 font-medium">দোকানভেদে দামের ভিন্নতা</p>
          <p className="font-mono text-2xl font-bold text-amber-900 mt-1 tabular-nums">
            {stats.priceDiffCount}
          </p>
        </div>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="পণ্যের বাংলা/ইংরেজি নাম বা ক্যাটাগরি লিখে খুঁজুন..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="sm:w-56 px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
          >
            <option value="All">সব ক্যাটাগরি ({masterGroups.length})</option>
            {categoryOptions.map((c) => (
              <option key={c.categoryId} value={c.name}>
                {c.nameBn ? `${c.nameBn} (${c.name})` : c.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: `সব পণ্য (${masterGroups.length})` },
              { id: 'multi', label: `একাধিক দোকান (${stats.multiCount})` },
              { id: 'price_diff', label: `দামের ভিন্নতা (${stats.priceDiffCount})` },
              {
                id: 'custom_amount',
                label: `৳ দিয়ে কেনা চালু (${masterGroups.filter((g) => g.representative.allowCustomAmount === true).length})`,
              },
            ] as Array<{ id: MasterFilterChip; label: string }>
          ).map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => setFilterChip(chip.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                filterChip === chip.id
                  ? 'bg-blue-700 text-white border-blue-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </div>

      {/* Master Product Table */}
      <div className="border border-slate-200 rounded-xl overflow-x-auto bg-white">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            <tr>
              <th className="px-4 py-3 font-semibold">পণ্য</th>
              <th className="px-4 py-3 font-semibold">ক্যাটাগরি ও একক</th>
              <th className="px-4 py-3 font-semibold text-center">দোকান সংখ্যা</th>
              <th className="px-4 py-3 font-semibold text-right">দাম</th>
              <th className="px-4 py-3 font-semibold text-center">স্ট্যাটাস</th>
              <th className="px-4 py-3 font-semibold text-right">অ্যাকশন</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={6} className="px-4 py-12 text-center text-slate-500">
                  <div className="w-6 h-6 mx-auto mb-2 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
                  সব দোকানের পণ্য লোড হচ্ছে...
                </td>
              </tr>
            ) : filteredGroups.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-12 text-center text-slate-500">
                  <Package className="w-6 h-6 mx-auto mb-1.5 text-slate-400" />
                  কোনো পণ্য পাওয়া যায়নি।
                </td>
              </tr>
            ) : (
              filteredGroups.map((group) => {
                const rep = group.representative;
                const variants = getProductVariants(rep);
                const isMultiVar = variants.length > 0;
                const range = getProductPriceRange(rep);
                return (
                  <tr key={group.groupKey} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3 min-w-[200px]">
                        <div className="w-12 h-11 rounded-lg overflow-hidden border border-slate-200 bg-slate-100 shrink-0">
                          {isMultiVar && !usesSingleImageForVariants(rep) ? (
                            <ProductCollageFrame
                              variants={variants}
                              fallbackSrc={rep.imageUrl}
                              alt={rep.nameBn || rep.name}
                              className="w-full h-full"
                            />
                          ) : (
                            <SafeImage
                              src={rep.imageUrl}
                              alt={rep.nameBn || rep.name}
                              className="w-full h-full object-cover"
                            />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">
                            {rep.nameBn || rep.name}
                          </p>
                          {rep.name && rep.name !== rep.nameBn && (
                            <p className="text-[11px] text-slate-500 truncate">{rep.name}</p>
                          )}
                          {rep.allowCustomAmount === true && (
                            <p className="text-[10px] font-semibold text-emerald-700 mt-0.5">
                              ৳ দিয়ে কেনা চালু (সর্বনিম্ন ৳
                              {typeof rep.minCustomAmountBDT === 'number' && rep.minCustomAmountBDT >= 1
                                ? Math.round(rep.minCustomAmountBDT)
                                : 20}
                              )
                            </p>
                          )}
                          {(getMinOrderQty(rep) > 1 || requiresEvenOrderQty(rep)) && (
                            <p className="text-[10px] font-semibold text-amber-800 mt-0.5">
                              সর্বনিম্ন {getMinOrderQty(rep)}টি নিতে হবে
                              {requiresEvenOrderQty(rep) ? ' (শুধু জোড় সংখ্যা)' : ''}
                            </p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <p className="text-xs font-medium text-slate-800">{rep.category}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {isMultiVar
                          ? `${variants.length} সাইজ (${variants.map((v) => v.label).join(', ')})`
                          : `${formatProductPackLabel(rep, 'bn')} · ${formatKg(rep.weightKg)}`}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-center whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-bold tabular-nums border ${
                          group.shopCount >= 2
                            ? 'bg-blue-50 text-blue-800 border-blue-200'
                            : 'bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        <Store className="w-3 h-3" />
                        {group.shopCount}টি দোকান
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap font-mono tabular-nums">
                      {group.hasPriceDiff ? (
                        <div>
                          <p className="font-bold text-amber-800">
                            {formatBDT(group.minPrice)} – {formatBDT(group.maxPrice)}
                          </p>
                          <p className="inline-flex items-center gap-1 text-[10px] font-sans font-semibold text-amber-700">
                            <AlertTriangle className="w-3 h-3" />
                            ভিন্ন দাম
                          </p>
                        </div>
                      ) : isMultiVar && range.isRange ? (
                        <p className="font-bold text-slate-900">
                          {formatBDT(range.min)} – {formatBDT(range.max)}
                        </p>
                      ) : (
                        <p className="font-bold text-slate-900">{formatBDT(rep.price)}</p>
                      )}
                      {rep.discountPercent > 0 && (
                        <p className="text-[10px] text-rose-600 font-semibold">
                          -{rep.discountPercent}% ছাড়
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center whitespace-nowrap">
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                          group.activeCount === group.items.length
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : group.activeCount === 0
                              ? 'bg-slate-100 text-slate-600 border-slate-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {group.activeCount === group.items.length
                          ? 'সব চালু'
                          : group.activeCount === 0
                            ? 'সব বন্ধ'
                            : `${group.activeCount}/${group.items.length} চালু`}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openEditor(group)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-700 text-white text-xs font-semibold rounded-lg hover:bg-blue-800 cursor-pointer transition-colors"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        এডিট করুন
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Bulk Sync Edit Modal */}
      {editingGroup && (
        <div
          className="fixed inset-0 z-[90] bg-slate-900/55 flex items-center justify-center p-3 sm:p-4"
          onClick={closeEditor}
        >
          <form
            onSubmit={handleSaveAllShops}
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-3xl max-h-[92vh] overflow-hidden flex flex-col shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-slate-200 bg-blue-50/70 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                  {editingGroup.representative.nameBn || editingGroup.representative.name} — সব দোকানে আপডেট
                </h2>
                <p className="text-xs text-blue-900 mt-0.5">
                  মোট {editingGroup.items.length}টি দোকানের মধ্যে {selectedProductIds.length}টি দোকানে একসাথে আপডেট হবে।
                </p>
              </div>
              <button
                type="button"
                onClick={closeEditor}
                aria-label="Close"
                className="p-1.5 text-slate-500 hover:bg-white rounded-lg cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 flex-1">
              {/* Names & Category */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    পণ্যের নাম (বাংলায়) *
                  </label>
                  <input
                    required
                    value={formNameBn}
                    onChange={(e) => setFormNameBn(e.target.value)}
                    placeholder="পণ্যের নাম (বাংলায়)"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Product Name (English)
                  </label>
                  <input
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="English name (ঐচ্ছিক)"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    ক্যাটাগরি
                  </label>
                  <select
                    value={formCat}
                    onChange={(e) => setFormCat(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {categoryOptions.map((c) => (
                      <option key={c.categoryId} value={c.name}>
                        {c.nameBn ? `${c.nameBn} (${c.name})` : c.name}
                      </option>
                    ))}
                    {formCat && !categoryOptions.some((c) => c.name === formCat) && (
                      <option value={formCat}>{formCat}</option>
                    )}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    এককের ধরন (Unit Type)
                  </label>
                  <select
                    value={formUnitType}
                    onChange={(e) => handleSelectUnitType(e.target.value as ProductUnitType)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {PRODUCT_UNIT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.labelBn}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Single-product pricing & unit */}
              {!formHasVariants && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      এককের লেবেল
                    </label>
                    <input
                      value={formUnit}
                      onChange={(e) => setFormUnit(e.target.value)}
                      placeholder="1 কেজি"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      দাম (৳) *
                    </label>
                    <input
                      required
                      type="number"
                      min="0"
                      step="0.5"
                      value={formPrice}
                      onChange={(e) => setFormPrice(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono font-bold border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      ছাড় (%)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="90"
                      value={formDiscount}
                      onChange={(e) => setFormDiscount(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      ওজন (kg) *
                    </label>
                    <input
                      required
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={formWeight}
                      onChange={(e) => setFormWeight(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
              )}

              {/* Variants Section */}
              <div className="border border-sky-200 bg-sky-50/50 rounded-xl p-3.5 space-y-3">
                <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={formHasVariants}
                    onChange={(e) => setFormHasVariants(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-blue-700"
                  />
                  <span>
                    <strong className="text-sky-950">
                      একাধিক ওজন / সাইজ ভ্যারিয়েন্ট (সর্বোচ্চ ৪টি ছবি ও দাম)
                    </strong>
                    <br />
                    <span className="text-[11px] text-slate-600">
                      প্রতিটি সাইজের জন্য ছবি আপলোড করতে পারবেন অথবা সরাসরি ছবির লিংক (`https://...`) পেস্ট করতে পারবেন।
                    </span>
                  </span>
                </label>

                {formHasVariants && (
                  <div className="space-y-3 pt-2 border-t border-sky-200/80">
                    <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer select-none bg-white border border-sky-200 rounded-lg p-2.5">
                      <input
                        type="checkbox"
                        checked={formUseSingleImageForVariants}
                        onChange={(e) => setFormUseSingleImageForVariants(e.target.checked)}
                        className="mt-0.5 rounded border-slate-300 text-blue-700"
                      />
                      <span>
                        <strong className="text-sky-950">
                          সব ভেরিয়েশনের ছবি দেখতে একই — একটি ছবিই ব্যবহার করুন
                        </strong>
                        <br />
                        <span className="text-[11px] text-slate-600">
                          টিক দিলে আলাদা ছবি আপলোড করতে হবে না। একটি ছবি দিলেই সব ভেরিয়েশনে সেটি ব্যবহৃত হবে এবং প্রিভিউতেও একটি ছবিই দেখাবে।
                        </span>
                      </span>
                    </label>

                    {formUseSingleImageForVariants ? (
                      <div className="flex items-center gap-3 bg-white border border-sky-200 rounded-lg p-2.5">
                        <div className="w-16 h-16 rounded-lg overflow-hidden border border-slate-200 shrink-0 bg-slate-50">
                          <SafeImage
                            src={formImg}
                            alt={formNameBn || formName || 'Preview'}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="text-[11px] text-slate-600 min-w-0">
                          <p className="font-semibold text-slate-900">প্রিভিউ (একটি ছবিই দেখাবে)</p>
                          <p className="mt-0.5 truncate">
                            {previewVariants.length > 0
                              ? previewVariants
                                  .map((v) => `${v.label} (${formatBDT(v.price)})`)
                                  .join(' · ')
                              : 'নিচে ভেরিয়েশনের পরিমাণ ও দাম দিন।'}
                          </p>
                        </div>
                      </div>
                    ) : (
                      previewVariants.length > 0 && (
                        <div className="flex items-center gap-3 bg-white border border-sky-200 rounded-lg p-2.5">
                          <div className="w-16 h-16 rounded-lg overflow-hidden border border-slate-200 shrink-0">
                            <ProductCollageFrame
                              variants={previewVariants}
                              fallbackSrc={formImg}
                              alt={formNameBn || formName || 'Preview'}
                              className="w-full h-full"
                              showLabels
                            />
                          </div>
                          <p className="text-[11px] text-slate-600 truncate">
                            {previewVariants
                              .map((v) => `${v.label} (${formatBDT(v.price)})`)
                              .join(' · ')}
                          </p>
                        </div>
                      )
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {variantDrafts.map((v, idx) => (
                        <div
                          key={v.variantId}
                          className="bg-white border border-slate-200 rounded-xl p-2.5 space-y-2"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-bold text-slate-800">
                              {formUseSingleImageForVariants ? `ভেরিয়েশন #${idx + 1}` : `সাইজ / ছবি #${idx + 1}`}
                            </span>
                            {!formUseSingleImageForVariants && v.imageUrl && (
                              <button
                                type="button"
                                onClick={() => updateVariantField(idx, 'imageUrl', '')}
                                className="text-[10px] text-red-600 hover:underline cursor-pointer"
                              >
                                মুছুন
                              </button>
                            )}
                          </div>
                          {!formUseSingleImageForVariants && (
                            <>
                              <div className="flex items-center gap-2">
                                <div className="w-11 h-11 rounded-lg overflow-hidden border border-slate-200 bg-slate-50 shrink-0">
                                  {v.imageUrl ? (
                                    <SafeImage
                                      src={v.imageUrl}
                                      alt={`Variant ${idx + 1}`}
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center text-[9px] text-slate-400">
                                      ছবি নেই
                                    </div>
                                  )}
                                </div>
                                <label className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 bg-slate-900 text-white text-[11px] font-semibold rounded-lg hover:bg-slate-800 cursor-pointer">
                                  <Upload className="w-3 h-3" />
                                  {variantUploadBusyIdx === idx ? 'আপলোড হচ্ছে...' : 'ছবি আপলোড'}
                                  <input
                                    type="file"
                                    accept="image/jpeg,image/png,image/webp"
                                    className="hidden"
                                    disabled={variantUploadBusyIdx !== null}
                                    onChange={(e) => {
                                      const f = e.target.files?.[0];
                                      e.target.value = '';
                                      void handleUploadVariantPhoto(f, idx);
                                    }}
                                  />
                                </label>
                              </div>
                              <input
                                type="text"
                                value={v.imageUrl.startsWith('data:') ? '' : v.imageUrl}
                                onChange={(e) => updateVariantField(idx, 'imageUrl', e.target.value)}
                                placeholder="অথবা ছবির লিংক পেস্ট করুন (https://...)"
                                className="w-full px-2.5 py-1.5 text-[11px] border border-slate-300 rounded-lg bg-slate-50 focus:bg-white"
                              />
                            </>
                          )}
                          <input
                            value={v.label}
                            onChange={(e) => updateVariantField(idx, 'label', e.target.value)}
                            placeholder="পরিমাণ (যেমন: 500 মি.লি., 1 লিটার)"
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                          />
                          <div className="grid grid-cols-3 gap-1.5">
                            <input
                              type="number"
                              min="0"
                              step="0.5"
                              value={v.price}
                              onChange={(e) => updateVariantField(idx, 'price', e.target.value)}
                              placeholder="দাম (৳)"
                              className="px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                            />
                            <input
                              type="number"
                              min="0.01"
                              step="0.01"
                              value={v.weightKg}
                              onChange={(e) => updateVariantField(idx, 'weightKg', e.target.value)}
                              placeholder="ওজন (kg)"
                              className="px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                            />
                            <input
                              type="number"
                              min="0"
                              max="90"
                              value={v.discountPercent}
                              onChange={(e) =>
                                updateVariantField(idx, 'discountPercent', e.target.value)
                              }
                              placeholder="ছাড় (%)"
                              className="px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Custom Amount Option */}
              <div className="border border-emerald-200 bg-emerald-50/50 rounded-xl p-3 space-y-2">
                <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={formAllowCustomAmount}
                    onChange={(e) => setFormAllowCustomAmount(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-emerald-700"
                  />
                  <span>
                    <strong className="text-emerald-900">টাকার পরিমাণে কেনার সুবিধা চালু করুন</strong>
                  </span>
                </label>
                {formAllowCustomAmount && (
                  <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-emerald-200/70">
                    <label className="text-xs font-semibold text-emerald-950">
                      সর্বনিম্ন কত টাকা (৳):
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={10000}
                      step={1}
                      value={formMinCustomAmount}
                      onChange={(e) => setFormMinCustomAmount(e.target.value)}
                      className="w-24 px-2.5 py-1.5 text-sm font-mono font-bold bg-white border border-emerald-300 rounded-lg"
                    />
                  </div>
                )}
              </div>

              {/* Minimum order quantity toggle */}
              <div className="border border-amber-200 bg-amber-50/50 rounded-xl p-3 space-y-2">
                <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={formHasMinOrderQty}
                    onChange={(e) => setFormHasMinOrderQty(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-amber-700"
                  />
                  <span>
                    <strong className="text-amber-950">সর্বনিম্ন অর্ডারের পরিমাণ নির্ধারণ করুন (ঐচ্ছিক)</strong>
                    <br />
                    <span className="text-[11px] text-slate-600">
                      টিক দিলে ক্রেতাকে কমপক্ষে কয়টি পণ্য নিতে হবে তা লিখে দিতে পারবেন।
                    </span>
                  </span>
                </label>
                {formHasMinOrderQty && (
                  <div className="space-y-2 pt-1.5 border-t border-amber-200/70">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="text-xs font-semibold text-amber-950">
                        মিনিমাম কয়টি পণ্য নিতে হবে:
                      </label>
                      <input
                        type="number"
                        min={formRequireEvenQty ? 2 : 1}
                        max={1000}
                        step={formRequireEvenQty ? 2 : 1}
                        value={formMinOrderQty}
                        onChange={(e) => setFormMinOrderQty(e.target.value)}
                        className="w-24 px-2.5 py-1.5 text-sm font-mono font-bold bg-white border border-amber-300 rounded-lg"
                      />
                    </div>
                    <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer select-none bg-white border border-amber-200 rounded-lg p-2.5">
                      <input
                        type="checkbox"
                        checked={formRequireEvenQty}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setFormRequireEvenQty(checked);
                          if (checked) {
                            const curr = Math.floor(Number(formMinOrderQty) || 0);
                            if (curr < 2) setFormMinOrderQty('2');
                            else if (curr % 2 !== 0) setFormMinOrderQty(String(Math.min(1000, curr + 1)));
                          }
                        }}
                        className="mt-0.5 rounded border-slate-300 text-amber-700"
                      />
                      <span>
                        <strong className="text-amber-950">
                          শুধু জোড় সংখ্যার পরিমাণে অর্ডার করা যাবে (২, ৪, ৬...)
                        </strong>
                        <br />
                        <span className="text-[11px] text-slate-600">
                          টিক দিলে ক্রেতা বিজোড় সংখ্যায় (১, ৩, ৫...) নিতে পারবে না — অবশ্যই জোড় সংখ্যায় নিতে হবে।
                        </span>
                      </span>
                    </label>
                  </div>
                )}
              </div>

              {/* Main Image (when single-variant OR single shared image mode) */}
              {(!formHasVariants || formUseSingleImageForVariants) && (
                <div className="border border-slate-200 rounded-xl p-3 bg-slate-50/70 space-y-2">
                  <p className="text-xs font-semibold text-slate-800">
                    {formHasVariants && formUseSingleImageForVariants
                      ? 'পণ্যের ছবি (সব ভেরিয়েশনের জন্য এই একটি ছবিই দেখাবে)'
                      : 'পণ্যের ছবি'}
                  </p>
                  <div className="flex items-center gap-3">
                    <div className="w-16 h-14 rounded-lg overflow-hidden border border-slate-200 bg-white shrink-0">
                      <SafeImage src={formImg} alt="Preview" className="w-full h-full object-cover" />
                    </div>
                    <label className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-900 text-white text-xs font-semibold rounded-lg hover:bg-slate-800 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      {formImgBusy ? 'আপলোড হচ্ছে...' : 'ছবি আপলোড করুন'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        disabled={formImgBusy}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          void handleUploadMainPhoto(f);
                        }}
                      />
                    </label>
                  </div>
                  <input
                    value={formImg.startsWith('data:') ? '' : formImg}
                    onChange={(e) => setFormImg(e.target.value)}
                    placeholder="অথবা ছবির HTTPS লিংক পেস্ট করুন"
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              )}

              {/* Description & Active Status */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    পণ্যের বিবরণ
                  </label>
                  <textarea
                    rows={2}
                    value={formDesc}
                    onChange={(e) => setFormDesc(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    সক্রিয় / বন্ধ স্ট্যাটাস
                  </label>
                  <select
                    value={activeMode}
                    onChange={(e) => setActiveMode(e.target.value as 'keep' | 'active' | 'inactive')}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="keep">দোকানের আগের স্ট্যাটাসই রাখুন</option>
                    <option value="active">সব দোকানে চালু (Active)</option>
                    <option value="inactive">সব দোকানে বন্ধ (Hidden)</option>
                  </select>
                </div>
              </div>

              {/* Shop Selection Checkboxes */}
              <div className="border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold text-slate-900">
                    কোন কোন দোকানে আপডেট হবে ({selectedProductIds.length}/{editingGroup.items.length})
                  </p>
                  <div className="flex items-center gap-2 text-[11px] font-semibold">
                    <button
                      type="button"
                      onClick={() => setSelectedProductIds(editingGroup.items.map((i) => i.productId))}
                      className="text-blue-700 hover:underline cursor-pointer"
                    >
                      সব সিলেক্ট করুন
                    </button>
                    <span className="text-slate-300">|</span>
                    <button
                      type="button"
                      onClick={() => setSelectedProductIds([])}
                      className="text-slate-600 hover:underline cursor-pointer"
                    >
                      বাদ দিন
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-44 overflow-y-auto">
                  {editingGroup.items.map((item) => {
                    const shop = shopById.get(item.shopId);
                    const checked = selectedProductIds.includes(item.productId);
                    return (
                      <button
                        key={item.productId}
                        type="button"
                        onClick={() => toggleProductSelection(item.productId)}
                        className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-left text-xs transition-colors cursor-pointer ${
                          checked
                            ? 'bg-blue-50 border-blue-300 text-blue-950'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                              checked
                                ? 'bg-blue-700 border-blue-700 text-white'
                                : 'bg-white border-slate-300'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" />}
                          </span>
                          <span className="truncate font-medium">
                            {shop?.nameBn || shop?.name || item.shopId}
                          </span>
                        </span>
                        <span className="font-mono text-[11px] shrink-0 tabular-nums">
                          {formatBDT(item.price)}
                          {!item.isActive ? ' (বন্ধ)' : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Footer Actions */}
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div>
                {confirmDelete ? (
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-red-700">
                      {selectedProductIds.length}টি দোকান থেকে মুছবেন?
                    </span>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => void handleDeleteSelected()}
                      className="px-3 py-1.5 text-xs font-semibold bg-red-600 text-white rounded-lg hover:bg-red-700 cursor-pointer disabled:opacity-50"
                    >
                      {deleting ? 'মুছছে...' : 'হ্যাঁ, মুছুন'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="px-2.5 py-1.5 text-xs font-medium border border-slate-300 bg-white rounded-lg cursor-pointer"
                    >
                      না
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={selectedProductIds.length === 0 || saving}
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 cursor-pointer disabled:opacity-40"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    সব দোকান থেকে মুছুন
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={closeEditor}
                  disabled={saving || deleting}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={saving || deleting || selectedProductIds.length === 0}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs sm:text-sm font-semibold bg-blue-700 text-white rounded-lg hover:bg-blue-800 cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  {saving
                    ? 'আপডেট হচ্ছে...'
                    : `${selectedProductIds.length}টি দোকানে একসাথে আপডেট করুন`}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
