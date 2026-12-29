import React, { useMemo, useState } from 'react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { CheckSquare, Copy, Package, Pencil, Plus, Search, Square, Store, Tag, Trash2, Upload, X } from 'lucide-react';
import {
  Category,
  CategoryScope,
  LocationNode,
  Product,
  ProductUnitType,
  ProductVariant,
  SelectedLocationChain,
  Shop,
} from '../../types';
import { adminDb as db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { formatBDT, formatKg } from '../../lib/i18n';
import { getLocationLabel } from '../../lib/locations';
import { compressCatalogImage, compressVariantImage } from '../../lib/photos';
import { GENERATED_IMAGES } from '../../lib/seedData';
import {
  calculateAmountPurchase,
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
import { SearchableLocationSelect } from '../SearchableLocationSelect';

interface CatalogManagementSectionProps {
  mode: 'shops' | 'products' | 'categories';
  locations: LocationNode[];
  categories: Category[];
  shops: Shop[];
  products: Product[];
  onAudit: (action: string, targetPath: string, details: string, skipPatch?: boolean) => Promise<void>;
  onProductsMutated?: (mutatedProducts: Product[], deletedIds?: string[]) => void;
  productShopFilter?: string;
  onChangeProductShopFilter?: (shopId: string) => void;
  onOpenShopProducts?: (shopId: string) => void;
}

const EMPTY_CHAIN: SelectedLocationChain = {
  districtId: '',
  upazilaId: '',
  unionVillageId: '',
  neighborhoodId: '',
};

interface VariantDraft {
  variantId: string;
  label: string;
  price: string;
  discountPercent: string;
  weightKg: string;
  imageUrl: string;
}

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

export const CatalogManagementSection: React.FC<CatalogManagementSectionProps> = ({
  mode,
  locations,
  categories,
  shops,
  products,
  onAudit,
  onProductsMutated,
  productShopFilter = 'all',
  onChangeProductShopFilter,
  onOpenShopProducts,
}) => {
  const { user } = useAuth();
  const { notify } = useToast();

  // Shop form state
  const [editingShopId, setEditingShopId] = useState<string | null>(null);
  const [shopLoc, setShopLoc] = useState<SelectedLocationChain>(EMPTY_CHAIN);
  const [shopName, setShopName] = useState('');
  const [shopNameBn, setShopNameBn] = useState('');
  const [shopOwnerName, setShopOwnerName] = useState('');
  const [shopCat, setShopCat] = useState('Groceries');
  const [shopAddress, setShopAddress] = useState('');
  const [shopPhone, setShopPhone] = useState('');
  const [shopHours, setShopHours] = useState('8:00 AM – 10:00 PM');
  const [shopEta, setShopEta] = useState('25');
  const [shopImg, setShopImg] = useState(GENERATED_IMAGES.shopFreshMart);
  const [shopImgBusy, setShopImgBusy] = useState(false);

  // Product form state (multi-shop creation + single-shop independent editing)
  const [editingProdId, setEditingProdId] = useState<string | null>(null);
  const [prodShopId, setProdShopId] = useState('');
  const [selectedShopIds, setSelectedShopIds] = useState<string[]>([]);
  const [shopPickerSearch, setShopPickerSearch] = useState('');
  const [prodListSearch, setProdListSearch] = useState('');
  const [confirmDeleteProdId, setConfirmDeleteProdId] = useState<string | null>(null);
  const [savingProduct, setSavingProduct] = useState(false);
  const [prodName, setProdName] = useState('');
  const [prodNameBn, setProdNameBn] = useState('');
  const [prodCat, setProdCat] = useState('Groceries');
  const [prodPrice, setProdPrice] = useState('120');
  const [prodDiscount, setProdDiscount] = useState('0');
  const [prodWeight, setProdWeight] = useState('1');
  const [prodUnitType, setProdUnitType] = useState<ProductUnitType>('kg');
  const [prodUnit, setProdUnit] = useState('1 কেজি');
  const [prodAllowCustomAmount, setProdAllowCustomAmount] = useState(false);
  const [prodMinCustomAmount, setProdMinCustomAmount] = useState('20');
  const [prodHasVariants, setProdHasVariants] = useState(false);
  const [prodUseSingleImageForVariants, setProdUseSingleImageForVariants] = useState(false);
  const [prodHasMinOrderQty, setProdHasMinOrderQty] = useState(false);
  const [prodMinOrderQty, setProdMinOrderQty] = useState('2');
  const [prodRequireEvenQty, setProdRequireEvenQty] = useState(false);
  const [variantDrafts, setVariantDrafts] = useState<VariantDraft[]>(makeEmptyVariantDrafts);
  const [variantUploadBusyIdx, setVariantUploadBusyIdx] = useState<number | null>(null);
  const [prodImg, setProdImg] = useState(GENERATED_IMAGES.pantryBundle);
  const [prodImgBusy, setProdImgBusy] = useState(false);
  const [prodDesc, setProdDesc] = useState('');

  // Copy existing product to additional shops modal state
  const [copySourceProduct, setCopySourceProduct] = useState<Product | null>(null);
  const [copyTargetShopIds, setCopyTargetShopIds] = useState<string[]>([]);
  const [copyShopSearch, setCopyShopSearch] = useState('');
  const [copyingProduct, setCopyingProduct] = useState(false);

  // Category form state
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [catId, setCatId] = useState('');
  const [catName, setCatName] = useState('');
  const [catNameBn, setCatNameBn] = useState('');
  const [catScope, setCatScope] = useState<CategoryScope>('both');
  const [catFilter, setCatFilter] = useState<'all' | 'shop' | 'product'>('all');
  const [confirmDeleteCatId, setConfirmDeleteCatId] = useState<string | null>(null);

  const shopCategoryOptions = useMemo(() => {
    const active = categories.filter(
      (c) => c.isActive && (!c.scope || c.scope === 'shop' || c.scope === 'both')
    );
    return active.length > 0 ? active : categories.filter((c) => !c.scope || c.scope === 'shop' || c.scope === 'both');
  }, [categories]);

  const productCategoryOptions = useMemo(() => {
    const active = categories.filter(
      (c) => c.isActive && (!c.scope || c.scope === 'product' || c.scope === 'both')
    );
    return active.length > 0 ? active : categories.filter((c) => !c.scope || c.scope === 'product' || c.scope === 'both');
  }, [categories]);

  const filteredCategories = useMemo(() => {
    if (catFilter === 'all') return categories;
    return categories.filter((c) => {
      const s: CategoryScope = c.scope || 'both';
      return s === catFilter || s === 'both';
    });
  }, [categories, catFilter]);

  const locationMap = useMemo(
    () => new Map(locations.map((l) => [l.locationId, l])),
    [locations]
  );

  const neighborhoodsCount = useMemo(
    () => locations.filter((l) => l.type === 'neighborhood').length,
    [locations]
  );

  const shopById = useMemo(
    () => new Map(shops.map((s) => [s.shopId, s])),
    [shops]
  );

  const filteredShopPickerList = useMemo(() => {
    const q = shopPickerSearch.trim().toLowerCase();
    if (!q) return shops;
    return shops.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.nameBn || '').toLowerCase().includes(q) ||
        (s.category || '').toLowerCase().includes(q) ||
        (s.locationLabel || '').toLowerCase().includes(q)
    );
  }, [shops, shopPickerSearch]);

  const filteredProductsList = useMemo(() => {
    let list = products;
    if (productShopFilter && productShopFilter !== 'all') {
      list = list.filter((p) => p.shopId === productShopFilter);
    }
    const q = prodListSearch.trim().toLowerCase();
    if (q) {
      list = list.filter((p) => {
        const shop = shopById.get(p.shopId);
        return (
          p.name.toLowerCase().includes(q) ||
          (p.nameBn || '').toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q) ||
          (shop?.name || '').toLowerCase().includes(q) ||
          (shop?.nameBn || '').toLowerCase().includes(q)
        );
      });
    }
    return list;
  }, [products, productShopFilter, prodListSearch, shopById]);

  const effectiveMinCustom = Math.max(1, Math.min(10000, Math.round(Number(prodMinCustomAmount) || 20)));
  const productPricePreview = useMemo(() => {
    const base = {
      price: Number(prodPrice) || 0,
      discountPercent: Number(prodDiscount) || 0,
      weightKg: Math.max(0.01, Number(prodWeight) || 0.5),
      unit: prodUnit.trim() || getUnitOption(prodUnitType).defaultUnitTextBn,
      unitType: prodUnitType,
    };
    const tiers = Array.from(
      new Set([
        effectiveMinCustom,
        Math.max(effectiveMinCustom + 30, 50),
        Math.max(effectiveMinCustom * 2, 100),
      ])
    ).slice(0, 3);
    return tiers.map((amt) => ({
      amt,
      calc: calculateAmountPurchase(base, amt, 'bn'),
    }));
  }, [prodPrice, prodDiscount, prodWeight, prodUnit, prodUnitType, effectiveMinCustom]);

  const toggleShopSelection = (shopId: string) => {
    setSelectedShopIds((prev) =>
      prev.includes(shopId) ? prev.filter((id) => id !== shopId) : [...prev, shopId]
    );
  };

  const handleSelectUnitType = (nextType: ProductUnitType) => {
    setProdUnitType(nextType);
    const opt = getUnitOption(nextType);
    setProdUnit(opt.defaultUnitTextBn);
    setProdWeight(String(opt.defaultWeightKg));
  };

  const isSafeImageInput = (raw: string) => {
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
  };

  const commitProductBatchBySize = async (
    writes: Array<{ refId: string; data: Record<string, unknown> }>
  ) => {
    const MAX_DOCS = 100;
    const MAX_BYTES = 3_200_000; // safely below Firestore's 10 MiB WriteBatch cap
    let currentBatch = writeBatch(db);
    let docsInBatch = 0;
    let bytesInBatch = 0;

    for (const w of writes) {
      const estBytes = JSON.stringify(w.data).length + 256;
      if (docsInBatch > 0 && (docsInBatch >= MAX_DOCS || bytesInBatch + estBytes > MAX_BYTES)) {
        await currentBatch.commit();
        currentBatch = writeBatch(db);
        docsInBatch = 0;
        bytesInBatch = 0;
      }
      currentBatch.set(
        doc(db, 'products', w.refId),
        { ...w.data, updatedAt: serverTimestamp() },
        { merge: true }
      );
      docsInBatch += 1;
      bytesInBatch += estBytes;
    }

    if (docsInBatch > 0) {
      await currentBatch.commit();
    }
  };

  const handleUploadCatalogPhoto = async (
    file: File | undefined,
    target: 'shop' | 'product'
  ) => {
    if (!file) return;
    if (target === 'shop') setShopImgBusy(true);
    else setProdImgBusy(true);
    try {
      const dataUrl = await compressCatalogImage(file);
      if (target === 'shop') setShopImg(dataUrl);
      else setProdImg(dataUrl);
      notify('ছবি সফলভাবে যুক্ত হয়েছে। Save/Update বাটনে ক্লিক করে সংরক্ষণ করুন।', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'ছবি আপলোড করা যায়নি।', 'error');
    } finally {
      if (target === 'shop') setShopImgBusy(false);
      else setProdImgBusy(false);
    }
  };

  const handleUploadVariantPhoto = async (file: File | undefined, idx: number) => {
    if (!file) return;
    setVariantUploadBusyIdx(idx);
    try {
      const dataUrl = await compressVariantImage(file);
      setVariantDrafts((prev) =>
        prev.map((row, i) => (i === idx ? { ...row, imageUrl: dataUrl } : row))
      );
      notify(`ভ্যারিয়েন্ট ${idx + 1} এর ছবি যুক্ত হয়েছে।`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'ছবি আপলোড করা যায়নি।', 'error');
    } finally {
      setVariantUploadBusyIdx(null);
    }
  };

  const updateVariantField = (idx: number, key: keyof VariantDraft, value: string) => {
    setVariantDrafts((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [key]: value } : row))
    );
  };

  const previewVariants = useMemo<ProductVariant[]>(() => {
    const sharedImg = prodImg.trim() || GENERATED_IMAGES.pantryBundle;
    return variantDrafts
      .filter((v) =>
        prodUseSingleImageForVariants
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
        imageUrl: prodUseSingleImageForVariants ? sharedImg : v.imageUrl.trim() || sharedImg,
      }));
  }, [variantDrafts, prodImg, prodUseSingleImageForVariants]);

  const resetShopForm = () => {
    setEditingShopId(null);
    setShopLoc(EMPTY_CHAIN);
    setShopName('');
    setShopNameBn('');
    setShopOwnerName('');
    setShopAddress('');
    setShopPhone('');
    setShopHours('8:00 AM – 10:00 PM');
    setShopEta('25');
    setShopImg(GENERATED_IMAGES.shopFreshMart);
  };

  const handleSaveShop = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const neighborhood = locationMap.get(shopLoc.neighborhoodId);
    if (
      !shopLoc.districtId ||
      !shopLoc.upazilaId ||
      !shopLoc.unionVillageId ||
      !shopLoc.neighborhoodId ||
      !neighborhood
    ) {
      notify(
        'Select District → Upazila → Village/Union → Neighborhood/Mohalla for this shop.',
        'error'
      );
      return;
    }
    if (!isSafeImageInput(shopImg)) {
      notify('Image URL must start with https://, http://, or /', 'error');
      return;
    }
    const existingShop = editingShopId ? shops.find((s) => s.shopId === editingShopId) : undefined;
    const shopId = editingShopId || `shop-${Date.now()}`;
    const locationLabel = getLocationLabel(shopLoc, locations, 'en');

    const safeShopNameBn = (shopNameBn.trim() || shopName.trim()).slice(0, 120);
    const safeShopName = (shopName.trim() || shopNameBn.trim()).slice(0, 120);
    if (!safeShopNameBn) {
      notify('দোকানের নাম (বাংলায়) লিখুন।', 'error');
      return;
    }

    const payload: Record<string, unknown> = {
      shopId,
      managedByAdminId: user.uid,
      districtId: shopLoc.districtId,
      upazilaId: shopLoc.upazilaId,
      unionVillageId: shopLoc.unionVillageId,
      neighborhoodId: shopLoc.neighborhoodId,
      locationId: shopLoc.neighborhoodId,
      locationLabel: locationLabel.slice(0, 200),
      name: safeShopName,
      nameBn: safeShopNameBn,
      ownerName: shopOwnerName.trim().slice(0, 120),
      category: shopCat,
      address: shopAddress.trim().slice(0, 240),
      phone: shopPhone.trim().slice(0, 30),
      openingHours: shopHours.trim().slice(0, 100),
      imageUrl: shopImg.trim() || GENERATED_IMAGES.shopFreshMart,
      rating: existingShop?.rating ?? 0,
      etaMinutes: Math.max(10, Number(shopEta) || 25),
      isFeatured: existingShop?.isFeatured ?? true,
      isAvailable: existingShop?.isAvailable ?? true,
      isActive: existingShop?.isActive ?? true,
      updatedAt: serverTimestamp(),
      ...(existingShop ? {} : { createdAt: serverTimestamp() }),
    };
    if (neighborhood.countryId) payload.countryId = neighborhood.countryId;
    if (neighborhood.divisionId) payload.divisionId = neighborhood.divisionId;

    try {
      await setDoc(doc(db, 'shops', shopId), payload, { merge: true });
      await onAudit(
        editingShopId ? 'edit_shop' : 'create_shop',
        `shops/${shopId}`,
        `${safeShopNameBn} @ ${locationLabel}`
      );
      resetShopForm();
      notify(`"${safeShopNameBn}" দোকানটি সংরক্ষণ হয়েছে।`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `shops/${shopId}`);
    }
  };

  const resetProductForm = (keepUnit = false) => {
    setEditingProdId(null);
    setProdName('');
    setProdNameBn('');
    setProdDesc('');
    setProdPrice('120');
    setProdDiscount('0');
    if (!keepUnit) {
      setProdUnitType('kg');
      setProdUnit('1 কেজি');
      setProdWeight('1');
    }
    setProdAllowCustomAmount(false);
    setProdMinCustomAmount('20');
    setProdHasVariants(false);
    setProdUseSingleImageForVariants(false);
    setProdHasMinOrderQty(false);
    setProdMinOrderQty('2');
    setProdRequireEvenQty(false);
    setVariantDrafts(makeEmptyVariantDrafts());
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const usingSingleVariantImg = prodHasVariants && prodUseSingleImageForVariants;
    if ((!prodHasVariants || usingSingleVariantImg) && !isSafeImageInput(prodImg)) {
      notify('Product image URL must start with https://, http://, or /', 'error');
      return;
    }

    const trimmedUnit = prodUnit.trim().slice(0, 40);
    const detectedFromText = trimmedUnit ? inferUnitType(trimmedUnit, undefined) : 'custom';
    const effectiveUnitType: ProductUnitType =
      prodUnitType === 'custom'
        ? 'custom'
        : trimmedUnit &&
            trimmedUnit !== getUnitOption(prodUnitType).defaultUnitTextBn &&
            detectedFromText !== 'custom'
          ? detectedFromText
          : prodUnitType;

    const sharedImageUrl = prodImg.trim() || GENERATED_IMAGES.pantryBundle;

    let cleanedVariants: ProductVariant[] = [];
    if (prodHasVariants) {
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
        const invalidVariantUrlIdx = variantDrafts.findIndex(
          (v) => v.label.trim() && Number(v.price) > 0 && v.imageUrl.trim() && !isSafeImageInput(v.imageUrl)
        );
        if (invalidVariantUrlIdx >= 0) {
          notify(
            `সাইজ / ছবি #${invalidVariantUrlIdx + 1} এর লিংকটি সঠিক নয় বা ২০০০ অক্ষরের বেশি।`,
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
          notify('ভ্যারিয়েন্টের ছবিগুলো মিলিয়ে অনেক বড় হয়ে গেছে। অনুগ্রহ করে ছোট ছবি ব্যবহার করুন।', 'error');
          return;
        }
      } else if (sharedImageUrl.length > 420_000) {
        notify('ছবিটি অনেক বড় হয়ে গেছে। অনুগ্রহ করে ছোট ছবি বা HTTPS লিংক ব্যবহার করুন।', 'error');
        return;
      }
    }

    const primaryVariant = prodHasVariants ? cleanedVariants[0] : undefined;
    const safeWeightKg = primaryVariant
      ? primaryVariant.weightKg
      : Math.max(0.01, Number(prodWeight) || 0.5);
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

    const safeProdNameBn = (prodNameBn.trim() || prodName.trim()).slice(0, 140);
    const safeProdName = (prodName.trim() || prodNameBn.trim()).slice(0, 140);
    if (!safeProdNameBn) {
      notify('পণ্যের নাম (বাংলায়) লিখুন।', 'error');
      return;
    }

    const parsedMinOrderQty = Math.floor(Number(prodMinOrderQty));
    if (prodHasMinOrderQty && (!Number.isFinite(parsedMinOrderQty) || parsedMinOrderQty < 1 || parsedMinOrderQty > 1000)) {
      notify('সর্বনিম্ন অর্ডারের পরিমাণ ১ থেকে ১০০০ এর মধ্যে লিখুন।', 'error');
      return;
    }
    if (prodHasMinOrderQty && prodRequireEvenQty && parsedMinOrderQty % 2 !== 0) {
      notify('শুধু জোড় সংখ্যা চালু থাকলে সর্বনিম্ন পরিমাণ অবশ্যই জোড় সংখ্যা (যেমন: ২, ৪, ৬) হতে হবে।', 'error');
      return;
    }
    const safeMinOrderQty = prodHasMinOrderQty ? parsedMinOrderQty : 1;

    const commonFields = {
      name: safeProdName,
      nameBn: safeProdNameBn,
      category: prodCat,
      description: prodDesc.trim().slice(0, 600) || 'Quality local product.',
      price: primaryVariant ? primaryVariant.price : Math.max(0, Number(prodPrice) || 0),
      discountPercent: primaryVariant
        ? primaryVariant.discountPercent || 0
        : Math.min(90, Math.max(0, Number(prodDiscount) || 0)),
      unit: normalizedUnit,
      unitType: inferUnitType(normalizedUnit, effectiveUnitType),
      allowCustomAmount: prodAllowCustomAmount,
      minCustomAmountBDT: effectiveMinCustom,
      hasVariants: prodHasVariants && cleanedVariants.length > 0,
      useSingleImageForVariants: prodHasVariants && cleanedVariants.length > 0 ? prodUseSingleImageForVariants : false,
      variants: prodHasVariants ? cleanedVariants : [],
      hasMinOrderQty: prodHasMinOrderQty,
      minOrderQty: safeMinOrderQty,
      requireEvenQty: prodHasMinOrderQty && prodRequireEvenQty,
      weightKg: safeWeightKg,
      stock: 9999,
      imageUrl: usingSingleVariantImg
        ? sharedImageUrl
        : primaryVariant
          ? primaryVariant.imageUrl
          : sharedImageUrl,
    };

    setSavingProduct(true);
    try {
      if (editingProdId) {
        const shop = shops.find((s) => s.shopId === prodShopId);
        if (!shop) {
          notify('এই পণ্যের জন্য একটি দোকান নির্বাচন করুন।', 'error');
          setSavingProduct(false);
          return;
        }
        const existingProd = products.find((p) => p.productId === editingProdId);
        const savedDoc: Product = {
          productId: editingProdId,
          ...(existingProd?.masterProductId ? { masterProductId: existingProd.masterProductId } : {}),
          shopId: shop.shopId,
          locationId: shop.locationId,
          ...commonFields,
          isPopular: existingProd?.isPopular ?? true,
          isActive: existingProd?.isActive ?? true,
        };
        await setDoc(
          doc(db, 'products', editingProdId),
          {
            ...savedDoc,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        if (onProductsMutated) {
          onProductsMutated([savedDoc]);
        }
        await onAudit(
          'edit_product',
          `products/${editingProdId}`,
          `${commonFields.name} @ ${shop.name}`,
          Boolean(onProductsMutated)
        );
        resetProductForm(false);
        notify(`"${commonFields.nameBn}" (${commonFields.unit}) আপডেট হয়েছে।`, 'success');
        return;
      }

      // Multi-shop creation: save an INDEPENDENT product document per selected shop
      const targetShops = selectedShopIds
        .map((id) => shopById.get(id))
        .filter((s): s is Shop => Boolean(s));

      if (targetShops.length === 0) {
        notify('কমপক্ষে একটি দোকান সিলেক্ট করুন।', 'error');
        setSavingProduct(false);
        return;
      }

      const now = Date.now();
      const masterProductId = `master-${now}-${Math.random().toString(36).slice(2, 7)}`;
      const createdDocs: Product[] = targetShops.map((shop, idx) => {
        const safeShopSuffix = shop.shopId.replace(/[^a-zA-Z0-9_-]/g, '').slice(-8) || String(idx);
        const productId = `prod-${now}-${idx + 1}-${safeShopSuffix}`;
        return {
          productId,
          masterProductId,
          shopId: shop.shopId,
          locationId: shop.locationId,
          ...commonFields,
          isPopular: true,
          isActive: true,
        };
      });

      await commitProductBatchBySize(
        createdDocs.map((p) => ({
          refId: p.productId,
          data: p as unknown as Record<string, unknown>,
        }))
      );

      if (onProductsMutated) {
        onProductsMutated(createdDocs);
      }
      await onAudit(
        'create_product_multi_shop',
        'products',
        `${commonFields.name} added to ${targetShops.length} shop(s)`,
        Boolean(onProductsMutated)
      );
      resetProductForm(true);
      notify(
        `"${commonFields.nameBn}" (${commonFields.unit}) মোট ${targetShops.length}টি দোকানে আলাদাভাবে যোগ হয়েছে! প্রতিটি দোকানে গিয়ে আলাদা এডিট করতে পারবেন।`,
        'success'
      );
    } catch (err) {
      console.error('Product save error:', err);
      notify(
        err instanceof Error ? `পণ্য সেভ করা যায়নি: ${err.message}` : 'পণ্য সেভ করা যায়নি। আবার চেষ্টা করুন।',
        'error'
      );
    } finally {
      setSavingProduct(false);
    }
  };

  const handleDeleteProduct = async (p: Product) => {
    try {
      await deleteDoc(doc(db, 'products', p.productId));
      if (onProductsMutated) {
        onProductsMutated([], [p.productId]);
      }
      await onAudit(
        'delete_product',
        `products/${p.productId}`,
        `Deleted product ${p.name}`,
        Boolean(onProductsMutated)
      );
      if (editingProdId === p.productId) resetProductForm();
      setConfirmDeleteProdId(null);
      notify(`"${p.nameBn || p.name}" পণ্যটি মুছে ফেলা হয়েছে।`, 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `products/${p.productId}`);
    }
  };

  const openCopyToShopsModal = (p: Product) => {
    setCopySourceProduct(p);
    setCopyTargetShopIds([]);
    setCopyShopSearch('');
  };

  const closeCopyToShopsModal = () => {
    if (copyingProduct) return;
    setCopySourceProduct(null);
    setCopyTargetShopIds([]);
    setCopyShopSearch('');
  };

  const existingShopIdsForCopySource = useMemo(() => {
    if (!copySourceProduct) return new Set<string>();
    const masterId = copySourceProduct.masterProductId?.trim() || '';
    const normEn = copySourceProduct.name.trim().toLowerCase();
    const normBn = (copySourceProduct.nameBn || '').trim().toLowerCase();
    const set = new Set<string>();
    set.add(copySourceProduct.shopId);
    for (const item of products) {
      if (masterId && item.masterProductId?.trim() === masterId) {
        set.add(item.shopId);
        continue;
      }
      const itemEn = item.name.trim().toLowerCase();
      const itemBn = (item.nameBn || '').trim().toLowerCase();
      if ((normEn && itemEn === normEn) || (normBn && itemBn === normBn)) {
        set.add(item.shopId);
      }
    }
    return set;
  }, [copySourceProduct, products]);

  const filteredCopyShopList = useMemo(() => {
    const q = copyShopSearch.trim().toLowerCase();
    if (!q) return shops;
    return shops.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.nameBn || '').toLowerCase().includes(q) ||
        (s.category || '').toLowerCase().includes(q) ||
        (s.locationLabel || '').toLowerCase().includes(q)
    );
  }, [shops, copyShopSearch]);

  const handleCopyProductToShops = async () => {
    if (!copySourceProduct) return;
    const targetShops = copyTargetShopIds
      .filter((id) => id !== copySourceProduct.shopId)
      .map((id) => shopById.get(id))
      .filter((s): s is Shop => Boolean(s));

    if (targetShops.length === 0) {
      notify('কমপক্ষে একটি নতুন দোকান সিলেক্ট করুন।', 'error');
      return;
    }

    const src = copySourceProduct;
    if (!src.productId) {
      notify('মূল পণ্যের আইডি পাওয়া যায়নি। পেজ রিফ্রেশ করে আবার চেষ্টা করুন।', 'error');
      return;
    }

    const safeImageUrl =
      src.imageUrl && isSafeImageInput(src.imageUrl) ? src.imageUrl : GENERATED_IMAGES.pantryBundle;

    const srcVariants = getProductVariants(src).slice(0, 4).map((v, idx) => ({
      variantId: v.variantId || `var-${idx + 1}`,
      label: (v.label || `সাইজ ${idx + 1}`).slice(0, 40),
      price: Math.max(0, Number(v.price) || 0),
      discountPercent: Math.min(90, Math.max(0, Number(v.discountPercent) || 0)),
      weightKg: Math.max(0.01, Number(v.weightKg) || 0.5),
      stock: 9999,
      imageUrl: v.imageUrl && isSafeImageInput(v.imageUrl)
        ? v.imageUrl
        : safeImageUrl,
    }));

    const safeUnitType = inferUnitType(src.unit, src.unitType);
    const safeUnit = (src.unit || getUnitOption(safeUnitType).defaultUnitTextBn).slice(0, 40);
    const safeWeightKg = Math.min(500, Math.max(0.01, Number(src.weightKg) || 0.5));

    const commonFields = {
      name: (src.name || src.nameBn || 'Product').trim().slice(0, 140),
      nameBn: (src.nameBn || src.name || 'পণ্য').trim().slice(0, 140),
      category: (src.category || 'Groceries').slice(0, 60),
      description: (src.description || 'Quality local product.').slice(0, 600),
      price: Math.max(0, Number(src.price) || 0),
      discountPercent: Math.min(90, Math.max(0, Number(src.discountPercent) || 0)),
      unit: safeUnit,
      unitType: safeUnitType,
      allowCustomAmount: src.allowCustomAmount === true,
      minCustomAmountBDT:
        typeof src.minCustomAmountBDT === 'number' && src.minCustomAmountBDT >= 1
          ? Math.min(10000, Math.round(src.minCustomAmountBDT))
          : 20,
      hasVariants: srcVariants.length > 0,
      useSingleImageForVariants: srcVariants.length > 0 ? src.useSingleImageForVariants === true : false,
      variants: srcVariants,
      hasMinOrderQty: src.hasMinOrderQty === true,
      minOrderQty: getMinOrderQty(src),
      requireEvenQty: requiresEvenOrderQty(src),
      weightKg: safeWeightKg,
      stock: 9999,
      imageUrl: safeImageUrl,
    };

    setCopyingProduct(true);
    try {
      const now = Date.now();
      const masterProductId = src.masterProductId?.trim() || `master-${src.productId}`;
      const needPatchSource = !src.masterProductId?.trim();

      const copiedDocs: Product[] = targetShops.map((shop, idx) => {
        const safeShopSuffix =
          shop.shopId.replace(/[^a-zA-Z0-9_-]/g, '').slice(-8) || String(idx);
        const productId = `prod-${now}-${idx + 1}-${safeShopSuffix}`;
        return {
          productId,
          masterProductId,
          shopId: shop.shopId,
          locationId: shop.locationId,
          ...commonFields,
          isPopular: src.isPopular ?? true,
          isActive: true,
        };
      });

      const writes: Array<{ refId: string; data: Record<string, unknown> }> = [];
      if (needPatchSource) {
        writes.push({
          refId: src.productId,
          data: { masterProductId },
        });
      }
      copiedDocs.forEach((docData) => {
        writes.push({
          refId: docData.productId,
          data: docData as unknown as Record<string, unknown>,
        });
      });

      await commitProductBatchBySize(writes);

      if (onProductsMutated) {
        const mutatedList: Product[] = needPatchSource
          ? [{ ...src, masterProductId }, ...copiedDocs]
          : copiedDocs;
        onProductsMutated(mutatedList);
      }

      await onAudit(
        'copy_product_multi_shop',
        `products/${src.productId}`,
        `Copied "${commonFields.name}" to ${targetShops.length} additional shop(s)`,
        Boolean(onProductsMutated)
      );
      notify(
        `"${commonFields.nameBn}" মোট ${targetShops.length}টি নতুন দোকানে সব তথ্যসহ যোগ হয়েছে! প্রতিটি দোকানে গিয়ে আলাদা এডিট করতে পারবেন।`,
        'success'
      );
      setCopySourceProduct(null);
      setCopyTargetShopIds([]);
      setCopyShopSearch('');
    } catch (err) {
      console.error('Copy product error:', err);
      notify(
        err instanceof Error ? `কপি করা যায়নি: ${err.message}` : 'অন্য দোকানে কপি করা যায়নি। আবার চেষ্টা করুন।',
        'error'
      );
    } finally {
      setCopyingProduct(false);
    }
  };

  const resetCategoryForm = () => {
    setEditingCatId(null);
    setCatId('');
    setCatName('');
    setCatNameBn('');
    setCatScope('both');
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const rawId = editingCatId || catId.trim() || catName.trim();
    const cleanId = rawId
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64);
    const finalId = cleanId || `cat-${Date.now()}`;
    if (!catName.trim() && !catNameBn.trim()) {
      notify('ক্যাটাগরির বাংলা বা ইংরেজি নাম দিন।', 'error');
      return;
    }
    try {
      const existingCat = categories.find((c) => c.categoryId === finalId);
      const safeName = (catName.trim() || catNameBn.trim()).slice(0, 80);
      const safeNameBn = (catNameBn.trim() || catName.trim()).slice(0, 80);
      await setDoc(
        doc(db, 'categories', finalId),
        {
          categoryId: finalId,
          name: safeName,
          nameBn: safeNameBn,
          scope: catScope,
          isActive: existingCat ? existingCat.isActive : true,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      await onAudit(
        editingCatId ? 'edit_category' : 'create_category',
        `categories/${finalId}`,
        `Category ${safeName} (${catScope})`
      );
      resetCategoryForm();
      notify(
        editingCatId ? 'ক্যাটাগরি আপডেট করা হয়েছে।' : 'নতুন ক্যাটাগরি তৈরি করা হয়েছে।',
        'success'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `categories/${finalId}`);
    }
  };

  const handleDeleteCategory = async (c: Category) => {
    try {
      await deleteDoc(doc(db, 'categories', c.categoryId));
      await onAudit(
        'delete_category',
        `categories/${c.categoryId}`,
        `Deleted category ${c.name} (${c.scope || 'both'})`
      );
      if (editingCatId === c.categoryId) resetCategoryForm();
      setConfirmDeleteCatId(null);
      notify(`"${c.nameBn || c.name}" ক্যাটাগরি মুছে ফেলা হয়েছে।`, 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `categories/${c.categoryId}`);
    }
  };

  if (mode === 'categories') {
    const scopeLabel = (s?: CategoryScope) => {
      if (s === 'shop') return 'দোকান (Shop)';
      if (s === 'product') return 'পণ্য (Product)';
      return 'দোকান ও পণ্য (Both)';
    };

    const scopeBadgeClass = (s?: CategoryScope) => {
      if (s === 'shop') return 'bg-sky-50 text-sky-800 border-sky-200';
      if (s === 'product') return 'bg-violet-50 text-violet-800 border-violet-200';
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    };

    return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form onSubmit={handleSaveCategory} className="lg:col-span-5 border border-slate-200 rounded-xl p-5 bg-white space-y-3 h-fit">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Tag className="w-4 h-4 text-emerald-700" />
              {editingCatId ? 'ক্যাটাগরি এডিট করুন' : 'নতুন ক্যাটাগরি তৈরি করুন'}
            </h2>
            {editingCatId && (
              <button
                type="button"
                onClick={resetCategoryForm}
                className="text-xs font-medium text-slate-600 hover:underline cursor-pointer"
              >
                বাতিল
              </button>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              ক্যাটাগরির ধরন (Type)
            </label>
            <select
              value={catScope}
              onChange={(e) => setCatScope(e.target.value as CategoryScope)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="shop">দোকানের ক্যাটাগরি (Shop Only)</option>
              <option value="product">পণ্যের ক্যাটাগরি (Product Only)</option>
              <option value="both">দোকান ও পণ্য উভয়ের জন্য (Both)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              বাংলা নাম *
            </label>
            <input
              required
              value={catNameBn}
              onChange={(e) => setCatNameBn(e.target.value)}
              placeholder="যেমন: মুদি দোকান, কাঁচাবাজার, ফার্মেসি"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              English Name *
            </label>
            <input
              required
              value={catName}
              onChange={(e) => {
                setCatName(e.target.value);
                if (!editingCatId && !catId) {
                  // Auto-hint slug only visually; kept clean on submit
                }
              }}
              placeholder="e.g. Groceries, Fresh Produce, Pharmacy"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              ক্যাটাগরি ID (ঐচ্ছিক / Slug)
            </label>
            <input
              value={catId}
              disabled={Boolean(editingCatId)}
              onChange={(e) => setCatId(e.target.value)}
              placeholder="যেমন: groceries (ফাঁকা রাখলে স্বয়ংক্রিয় তৈরি হবে)"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg disabled:bg-slate-100 disabled:text-slate-500"
            />
          </div>

          <button
            type="submit"
            className="w-full py-2.5 bg-emerald-700 text-white text-sm font-semibold rounded-lg hover:bg-emerald-800 cursor-pointer"
          >
            {editingCatId ? 'পরিবর্তন সংরক্ষণ করুন (Update)' : 'ক্যাটাগরি তৈরি করুন (Save)'}
          </button>
        </form>

        <div className="lg:col-span-7 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {[
                { id: 'all' as const, label: `সব (${categories.length})` },
                {
                  id: 'shop' as const,
                  label: `দোকান (${categories.filter((c) => !c.scope || c.scope === 'shop' || c.scope === 'both').length})`,
                },
                {
                  id: 'product' as const,
                  label: `পণ্য (${categories.filter((c) => !c.scope || c.scope === 'product' || c.scope === 'both').length})`,
                },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCatFilter(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                    catFilter === tab.id
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white">
            {filteredCategories.length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-500">
                কোনো ক্যাটাগরি তৈরি করা হয়নি। বাম পাশের ফর্ম থেকে নতুন ক্যাটাগরি যোগ করুন।
              </p>
            ) : (
              filteredCategories.map((c) => {
                const shopCount = shops.filter((s) => s.category === c.name).length;
                const prodCount = products.filter((p) => p.category === c.name).length;
                const confirming = confirmDeleteCatId === c.categoryId;
                return (
                  <div
                    key={c.categoryId}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-slate-900">
                          {c.nameBn || c.name}
                          {c.nameBn && c.nameBn !== c.name && (
                            <span className="text-slate-500 font-normal ml-1.5">({c.name})</span>
                          )}
                        </p>
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${scopeBadgeClass(
                            c.scope
                          )}`}
                        >
                          {scopeLabel(c.scope)}
                        </span>
                        {!c.isActive && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                            Hidden
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5 font-mono">
                        {c.categoryId} · {shopCount} shop{shopCount === 1 ? '' : 's'} · {prodCount}{' '}
                        product{prodCount === 1 ? '' : 's'}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {confirming ? (
                        <>
                          <span className="text-[11px] font-medium text-red-700">মুছবেন?</span>
                          <button
                            type="button"
                            onClick={() => void handleDeleteCategory(c)}
                            className="px-2.5 py-1 text-xs font-semibold bg-red-600 text-white rounded-md hover:bg-red-700 cursor-pointer"
                          >
                            হ্যাঁ, মুছুন
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteCatId(null)}
                            className="px-2.5 py-1 text-xs font-medium border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 cursor-pointer"
                          >
                            না
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCatId(c.categoryId);
                              setCatId(c.categoryId);
                              setCatName(c.name);
                              setCatNameBn(c.nameBn || '');
                              setCatScope(c.scope || 'both');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const nextActive = !c.isActive;
                              void updateDoc(doc(db, 'categories', c.categoryId), {
                                isActive: nextActive,
                                updatedAt: serverTimestamp(),
                              })
                                .then(() => {
                                  void onAudit(
                                    'toggle_category',
                                    `categories/${c.categoryId}`,
                                    `${c.name} isActive=${nextActive}`
                                  );
                                  notify(
                                    `${c.name}: ${nextActive ? 'চালু' : 'লুকানো'} হয়েছে।`,
                                    'success'
                                  );
                                })
                                .catch((err) => handleFirestoreError(err, OperationType.UPDATE, `categories/${c.categoryId}`));
                            }}
                            className="px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 rounded-md cursor-pointer"
                          >
                            {c.isActive ? 'Hide' : 'Activate'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteCatId(c.categoryId)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-red-200 text-red-700 rounded-md hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Delete
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    );
  }

  if (mode === 'shops') {
    return (
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <form onSubmit={handleSaveShop} className="xl:col-span-5 border border-slate-200 rounded-xl p-5 bg-white space-y-3 h-fit">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Store className="w-4 h-4 text-emerald-700" />
              {editingShopId ? 'Edit Shop' : 'Add New Shop (Admin-Managed)'}
            </h2>
            {editingShopId && (
              <button
                type="button"
                onClick={resetShopForm}
                className="text-xs text-slate-600 hover:underline cursor-pointer"
              >
                Cancel
              </button>
            )}
          </div>
          <SearchableLocationSelect
            lang="en"
            locations={locations}
            value={shopLoc}
            onChange={setShopLoc}
            activeOnly={false}
            compact
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input required value={shopNameBn} onChange={(e) => setShopNameBn(e.target.value)} placeholder="দোকানের নাম (বাংলায়) *" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            <input value={shopName} onChange={(e) => setShopName(e.target.value)} placeholder="Shop name (English — ঐচ্ছিক)" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            <input value={shopOwnerName} onChange={(e) => setShopOwnerName(e.target.value)} placeholder="মালিকের নাম (ঐচ্ছিক)" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            <input required value={shopPhone} onChange={(e) => setShopPhone(e.target.value)} placeholder="ফোন নাম্বার (017XXXXXXXX) *" className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            <select value={shopCat} onChange={(e) => setShopCat(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
              {(shopCategoryOptions.length > 0 ? shopCategoryOptions : [{ categoryId: 'g', name: 'Groceries', nameBn: 'মুদি পণ্য' }]).map((c) => (
                <option key={c.categoryId} value={c.name}>
                  {c.nameBn ? `${c.nameBn} (${c.name})` : c.name}
                </option>
              ))}
              {shopCat && !shopCategoryOptions.some((c) => c.name === shopCat) && (
                <option value={shopCat}>{shopCat}</option>
              )}
            </select>
            <input value={shopHours} onChange={(e) => setShopHours(e.target.value)} placeholder="Opening hours" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <input required value={shopAddress} onChange={(e) => setShopAddress(e.target.value)} placeholder="সম্পূর্ণ ঠিকানা (Full address)" className="col-span-2 px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            <input type="number" min="10" value={shopEta} onChange={(e) => setShopEta(e.target.value)} placeholder="ETA (mins)" className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
          </div>
          <div className="border border-slate-200 rounded-lg p-3 bg-slate-50/70 space-y-2.5">
            <p className="text-xs font-semibold text-slate-800">দোকানের ছবি (Shop Photo)</p>
            <div className="flex items-center gap-3">
              <div className="w-20 h-16 rounded-lg overflow-hidden border border-slate-200 bg-white shrink-0">
                <SafeImage src={shopImg} alt="Shop preview" className="w-full h-full object-cover" />
              </div>
              <div className="flex-1 flex flex-wrap gap-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-900 text-white text-xs font-semibold rounded-lg hover:bg-slate-800 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  {shopImgBusy ? 'আপলোড হচ্ছে...' : 'ছবি আপলোড করুন'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    disabled={shopImgBusy}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      void handleUploadCatalogPhoto(f, 'shop');
                    }}
                  />
                </label>
                {shopImg && (
                  <button
                    type="button"
                    onClick={() => setShopImg('')}
                    className="inline-flex items-center gap-1 px-2.5 py-2 border border-red-200 text-red-700 text-xs font-medium rounded-lg hover:bg-red-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    মুছুন
                  </button>
                )}
              </div>
            </div>
            <input
              value={shopImg.startsWith('data:') ? '' : shopImg}
              onChange={(e) => setShopImg(e.target.value)}
              placeholder="অথবা ছবির HTTPS লিংক পেস্ট করুন (ঐচ্ছিক)"
              className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            />
          </div>
          <button type="submit" disabled={neighborhoodsCount === 0 || shopImgBusy} className="w-full py-2.5 bg-emerald-700 text-white text-sm font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer">
            {editingShopId ? 'Update Shop' : 'Create Shop'}
          </button>
          {neighborhoodsCount === 0 && (
            <p className="text-[11px] text-amber-700">
              Create at least one Neighborhood/Mohalla in Location Management before adding shops.
            </p>
          )}
        </form>

        <div className="xl:col-span-7 border border-slate-200 rounded-xl overflow-x-auto bg-white">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="px-4 py-3 font-medium">Shop</th>
                <th className="px-4 py-3 font-medium">Assigned Location</th>
                <th className="px-4 py-3 font-medium">Hours</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shops.length === 0 ? (
                <tr><td colSpan={4} className="px-4 py-8 text-center text-slate-500">No shops created yet. Add your first shop on the left.</td></tr>
              ) : (
                shops.map((s) => (
                  <tr key={s.shopId}>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className="w-12 h-10 rounded-md overflow-hidden border border-slate-200 bg-slate-100 shrink-0">
                          <SafeImage src={s.imageUrl} alt={s.nameBn || s.name} className="w-full h-full object-cover" />
                        </div>
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">{s.nameBn || s.name}</p>
                          <p className="text-xs text-slate-500 truncate">
                            {s.ownerName ? `মালিক: ${s.ownerName} · ` : ''}{s.phone}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <p>{s.locationLabel || s.locationId}</p>
                      <p className="font-mono text-[11px] text-slate-400">{s.locationId}</p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">{s.openingHours || 'Open'}</td>
                    <td className="px-4 py-3 text-right space-x-2.5 whitespace-nowrap">
                      {onOpenShopProducts && (
                        <button
                          type="button"
                          onClick={() => onOpenShopProducts(s.shopId)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-md hover:bg-emerald-100 cursor-pointer"
                        >
                          <Package className="w-3 h-3" />
                          পণ্য ({products.filter((p) => p.shopId === s.shopId).length})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditingShopId(s.shopId);
                          setShopLoc({
                            districtId: s.districtId,
                            upazilaId: s.upazilaId,
                            unionVillageId: s.unionVillageId,
                            neighborhoodId: s.neighborhoodId || s.locationId,
                          });
                          setShopName(s.name);
                          setShopNameBn(s.nameBn);
                          setShopOwnerName(s.ownerName || '');
                          setShopCat(s.category);
                          setShopAddress(s.address);
                          setShopPhone(s.phone);
                          setShopHours(s.openingHours || '');
                          setShopEta(String(s.etaMinutes || 25));
                          setShopImg(s.imageUrl);
                        }}
                        className="text-xs font-medium text-slate-700 hover:underline cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const nextActive = !s.isActive;
                          void updateDoc(doc(db, 'shops', s.shopId), {
                            isActive: nextActive,
                            isAvailable: nextActive,
                            updatedAt: serverTimestamp(),
                          })
                            .then(() => {
                              void onAudit(
                                'toggle_shop',
                                `shops/${s.shopId}`,
                                `${s.name} isActive=${nextActive}`
                              );
                              notify(
                                `${s.name}: ${nextActive ? 'চালু' : 'লুকানো'} হয়েছে।`,
                                'success'
                              );
                            })
                            .catch((err) => handleFirestoreError(err, OperationType.UPDATE, `shops/${s.shopId}`));
                        }}
                        className="text-xs font-medium text-emerald-700 hover:underline cursor-pointer"
                      >
                        {s.isActive ? 'Active (Hide)' : 'Hidden (Activate)'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
      <form onSubmit={handleSaveProduct} className="xl:col-span-5 border border-slate-200 rounded-xl p-5 bg-white space-y-3.5 h-fit">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Plus className="w-4 h-4 text-emerald-700" />
            {editingProdId ? 'পণ্য এডিট করুন (Edit Product)' : 'নতুন পণ্য যোগ করুন (একাধিক দোকান)'}
          </h2>
          {editingProdId && (
            <button
              type="button"
              onClick={() => resetProductForm(false)}
              className="text-xs text-slate-600 hover:underline cursor-pointer"
            >
              বাতিল
            </button>
          )}
        </div>

        {/* Shop selector: Multi-select checklist when adding, single shop when editing */}
        {editingProdId ? (
          <div className="space-y-1">
            <label className="block text-xs font-medium text-slate-700">
              নির্বাচিত দোকান (শুধু এই দোকানের পণ্যটি আপডেট হবে)
            </label>
            <select
              required
              value={prodShopId}
              onChange={(e) => setProdShopId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="">দোকান নির্বাচন করুন</option>
              {shops.map((s) => (
                <option key={s.shopId} value={s.shopId}>
                  {s.nameBn || s.name} ({s.locationLabel || s.locationId})
                </option>
              ))}
            </select>
            {shops.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  const currentProd = products.find((item) => item.productId === editingProdId);
                  if (currentProd) openCopyToShopsModal(currentProd);
                }}
                className="mt-1.5 inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg hover:bg-emerald-100 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                এই পণ্যটি অন্য দোকানেও যোগ করুন
              </button>
            )}
          </div>
        ) : (
          <div className="border border-slate-200 rounded-xl p-3 bg-slate-50/70 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-900">
                দোকান নির্বাচন করুন *{' '}
                <span className="text-emerald-700 font-mono tabular-nums">
                  ({selectedShopIds.length} টি নির্বাচিত)
                </span>
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedShopIds(filteredShopPickerList.map((s) => s.shopId))}
                  className="px-2 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer"
                >
                  সব সিলেক্ট
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedShopIds([])}
                  className="px-2 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer"
                >
                  সব বাদ
                </button>
              </div>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={shopPickerSearch}
                onChange={(e) => setShopPickerSearch(e.target.value)}
                placeholder="দোকানের নাম, ক্যাটাগরি বা এলাকা খুঁজুন..."
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>

            <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 bg-white border border-slate-200 rounded-lg">
              {filteredShopPickerList.length === 0 ? (
                <p className="p-3 text-center text-xs text-slate-500">কোনো দোকান পাওয়া যায়নি।</p>
              ) : (
                filteredShopPickerList.map((s) => {
                  const checked = selectedShopIds.includes(s.shopId);
                  return (
                    <button
                      key={s.shopId}
                      type="button"
                      onClick={() => toggleShopSelection(s.shopId)}
                      className={`w-full px-3 py-2 text-left flex items-center gap-2.5 text-xs transition-colors cursor-pointer ${
                        checked ? 'bg-emerald-50 text-emerald-950' : 'hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      {checked ? (
                        <CheckSquare className="w-4 h-4 text-emerald-700 shrink-0" />
                      ) : (
                        <Square className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold truncate">{s.nameBn || s.name}</p>
                        <p className="text-[10px] text-slate-500 truncate">
                          {s.category} · {s.locationLabel || s.locationId}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              সেভ করার পর প্রতিটি সিলেক্টেড দোকানে পণ্যটি আলাদাভাবে যোগ হবে; পরে প্রতিটি দোকানে গিয়ে আলাদা করে দাম বা ছবি এডিট করতে পারবেন।
            </p>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <input required value={prodNameBn} onChange={(e) => setProdNameBn(e.target.value)} placeholder="পণ্যের নাম (বাংলায়) *" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          <input value={prodName} onChange={(e) => setProdName(e.target.value)} placeholder="Product name (English — ঐচ্ছিক)" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          <select value={prodCat} onChange={(e) => setProdCat(e.target.value)} className="col-span-2 px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
            {(productCategoryOptions.length > 0 ? productCategoryOptions : [{ categoryId: 'g', name: 'Groceries', nameBn: 'মুদি পণ্য' }]).map((c) => (
              <option key={c.categoryId} value={c.name}>
                {c.nameBn ? `${c.nameBn} (${c.name})` : c.name}
              </option>
            ))}
            {prodCat && !productCategoryOptions.some((c) => c.name === prodCat) && (
              <option value={prodCat}>{prodCat}</option>
            )}
          </select>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              এককের ধরন (Unit)
            </label>
            <select
              value={prodUnitType}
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
          {!prodHasVariants && (
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                এককের লেবেল (যেমন: 1 পিস, 1 গজ, 1 কেজি)
              </label>
              <input
                value={prodUnit}
                onChange={(e) => {
                  const nextLabel = e.target.value;
                  setProdUnit(nextLabel);
                  if (prodUnitType !== 'custom' && nextLabel.trim()) {
                    const detected = inferUnitType(nextLabel, undefined);
                    if (detected !== 'custom' && detected !== prodUnitType) {
                      setProdUnitType(detected);
                    }
                  }
                }}
                placeholder="যেমন: 1 পিস / 1 গজ / 1 মিটার"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          )}

          {!prodHasVariants && (
            <>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  প্রতি এককের দাম (৳) *
                </label>
                <input required type="number" min="1" step="0.5" value={prodPrice} onChange={(e) => setProdPrice(e.target.value)} placeholder="দাম (৳)" className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  ডেলিভারি ওজন (kg — চার্জের জন্য) *
                </label>
                <input required type="number" step="0.01" min="0.01" value={prodWeight} onChange={(e) => setProdWeight(e.target.value)} placeholder="Weight (kg)" className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">ছাড় (%)</label>
                <input type="number" min="0" max="90" value={prodDiscount} onChange={(e) => setProdDiscount(e.target.value)} placeholder="Discount %" className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
            </>
          )}
        </div>

        {/* Multi-variant toggle (up to 4 sizes/weights with individual photos & prices) */}
        <div className="border border-sky-200 bg-sky-50/50 rounded-xl p-3 space-y-3">
          <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={prodHasVariants}
              onChange={(e) => setProdHasVariants(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-emerald-700"
            />
            <span>
              <strong className="text-sky-950">
                একই পণ্যের একাধিক ওজন / সাইজ আপলোড করুন (সর্বোচ্চ ৪টি ছবি ও দাম)
              </strong>
              <br />
              <span className="text-[11px] text-slate-600">
                টিক দিলে ৪টি আলাদা ছবি, পরিমাণ ও দামের ঘর খুলবে। ক্রেতা ফ্রেমের মধ্যে সব ছবি দেখবে এবং ক্লিক করে ড্রপডাউন থেকে পরিমাণ সিলেক্ট করলে ওই সাইজের ছবি ও দাম অটোমেটিক দেখাবে।
              </span>
            </span>
          </label>

          {prodHasVariants && (
            <div className="space-y-3 pt-2 border-t border-sky-200/80">
              {/* Single shared image toggle for identical-looking variations */}
              <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer select-none bg-white border border-sky-200 rounded-lg p-2.5">
                <input
                  type="checkbox"
                  checked={prodUseSingleImageForVariants}
                  onChange={(e) => setProdUseSingleImageForVariants(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-emerald-700"
                />
                <span>
                  <strong className="text-sky-950">
                    সব ভেরিয়েশনের ছবি দেখতে একই — একটি ছবিই ব্যবহার করুন
                  </strong>
                  <br />
                  <span className="text-[11px] text-slate-600">
                    টিক দিলে আলাদা ছবি আপলোড করতে হবে না। একটি ছবি সেট করলেই সব ভেরিয়েশনে সেটি ব্যবহৃত হবে এবং প্রিভিউতেও একটি ছবিই দেখাবে।
                  </span>
                </span>
              </label>

              {/* Live Preview (Single Photo OR Framed Collage) */}
              {prodUseSingleImageForVariants ? (
                <div className="flex items-center gap-3 bg-white border border-sky-200 rounded-lg p-2.5">
                  <div className="w-20 h-20 rounded-lg overflow-hidden border border-slate-200 shrink-0 bg-slate-50">
                    <SafeImage
                      src={prodImg}
                      alt={prodNameBn || prodName || 'Preview'}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="text-[11px] text-slate-600 min-w-0">
                    <p className="font-semibold text-slate-900">প্রিভিউ (একটি ছবিই দেখাবে)</p>
                    <p className="mt-0.5 truncate">
                      {previewVariants.length > 0
                        ? previewVariants.map((v) => `${v.label} (${formatBDT(v.price)})`).join(' · ')
                        : 'নিচে ভেরিয়েশনের পরিমাণ ও দাম দিন।'}
                    </p>
                  </div>
                </div>
              ) : (
                previewVariants.length > 0 && (
                  <div className="flex items-center gap-3 bg-white border border-sky-200 rounded-lg p-2.5">
                    <div className="w-20 h-20 rounded-lg overflow-hidden border border-slate-200 shrink-0">
                      <ProductCollageFrame
                        variants={previewVariants}
                        fallbackSrc={prodImg}
                        alt={prodNameBn || prodName || 'Preview'}
                        className="w-full h-full"
                        showLabels
                      />
                    </div>
                    <div className="text-[11px] text-slate-600 min-w-0">
                      <p className="font-semibold text-slate-900">ক্রেতার কাছে ফ্রেমের প্রিভিউ</p>
                      <p className="mt-0.5 truncate">
                        {previewVariants.map((v) => `${v.label} (${formatBDT(v.price)})`).join(' · ')}
                      </p>
                    </div>
                  </div>
                )
              )}

              {/* 4 Variant Slots */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {variantDrafts.map((v, idx) => (
                  <div
                    key={v.variantId}
                    className="bg-white border border-slate-200 rounded-xl p-2.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-800">
                        {prodUseSingleImageForVariants ? `ভেরিয়েশন #${idx + 1}` : `সাইজ / ছবি #${idx + 1}`}
                      </span>
                      {!prodUseSingleImageForVariants && v.imageUrl && (
                        <button
                          type="button"
                          onClick={() => updateVariantField(idx, 'imageUrl', '')}
                          className="text-[10px] text-red-600 hover:underline cursor-pointer"
                        >
                          ছবি মুছুন
                        </button>
                      )}
                    </div>

                    {!prodUseSingleImageForVariants && (
                      <>
                        <div className="flex items-center gap-2">
                          <div className="w-12 h-12 rounded-lg overflow-hidden border border-slate-200 bg-slate-50 shrink-0">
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
                          <label className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-2 bg-slate-900 text-white text-[11px] font-semibold rounded-lg hover:bg-slate-800 cursor-pointer">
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
                          className="w-full px-2.5 py-1.5 text-[11px] border border-slate-300 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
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
                        onChange={(e) => updateVariantField(idx, 'discountPercent', e.target.value)}
                        placeholder="ছাড় (%)"
                        className="px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-slate-500">
                যে ঘরগুলোতে পরিমাণ ও দাম দিবেন শুধু সেগুলোই সেভ হবে (১ থেকে ৪টি পর্যন্ত)।
              </p>
            </div>
          )}
        </div>

        {/* Custom price-by-amount toggle + per-product minimum + live rate preview */}
        <div className="border border-emerald-200 bg-emerald-50/50 rounded-xl p-3 space-y-2.5">
          <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={prodAllowCustomAmount}
              onChange={(e) => setProdAllowCustomAmount(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-emerald-700"
            />
            <span>
              <strong className="text-emerald-900">টাকার পরিমাণে কেনার সুবিধা চালু করুন (ঐচ্ছিক)</strong>
              <br />
              <span className="text-[11px] text-slate-600">
                এই বক্সে টিক দিলে ক্রেতারা নির্দিষ্ট সর্বনিম্ন টাকা বা তার বেশি লিখে পণ্যটি কিনতে পারবে।
              </span>
            </span>
          </label>
          {prodAllowCustomAmount && (
            <div className="pt-2 border-t border-emerald-200/70 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="text-xs font-semibold text-emerald-950">
                  সর্বনিম্ন কত টাকা থেকে কিনতে পারবে (৳):
                </label>
                <div className="relative w-28">
                  <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-500">৳</span>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    step={1}
                    value={prodMinCustomAmount}
                    onChange={(e) => setProdMinCustomAmount(e.target.value)}
                    placeholder="20"
                    className="w-full pl-6 pr-2 py-1.5 text-sm font-mono font-bold bg-white border border-emerald-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
                  />
                </div>
              </div>
              {!prodHasVariants && Number(prodPrice) > 0 && (
                <div className="grid grid-cols-3 gap-2 text-[11px]">
                  {productPricePreview.map(({ amt, calc }) => (
                    <div key={amt} className="bg-white rounded-lg px-2 py-1.5 border border-emerald-100 text-center">
                      <p className="font-mono font-bold text-emerald-800">৳{amt}</p>
                      <p className="text-slate-700 font-medium truncate">{calc.measureLabel}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Minimum order quantity toggle */}
        <div className="border border-amber-200 bg-amber-50/50 rounded-xl p-3 space-y-2.5">
          <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={prodHasMinOrderQty}
              onChange={(e) => setProdHasMinOrderQty(e.target.checked)}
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
          {prodHasMinOrderQty && (
            <div className="pt-2 border-t border-amber-200/70 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="text-xs font-semibold text-amber-950">
                  মিনিমাম কয়টি পণ্য নিতে হবে:
                </label>
                <input
                  type="number"
                  min={prodRequireEvenQty ? 2 : 1}
                  max={1000}
                  step={prodRequireEvenQty ? 2 : 1}
                  value={prodMinOrderQty}
                  onChange={(e) => setProdMinOrderQty(e.target.value)}
                  placeholder="2"
                  className="w-24 px-2.5 py-1.5 text-sm font-mono font-bold bg-white border border-amber-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-600/30"
                />
              </div>
              <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer select-none bg-white border border-amber-200 rounded-lg p-2.5">
                <input
                  type="checkbox"
                  checked={prodRequireEvenQty}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setProdRequireEvenQty(checked);
                    if (checked) {
                      const curr = Math.floor(Number(prodMinOrderQty) || 0);
                      if (curr < 2) setProdMinOrderQty('2');
                      else if (curr % 2 !== 0) setProdMinOrderQty(String(Math.min(1000, curr + 1)));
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

        {(!prodHasVariants || prodUseSingleImageForVariants) && (
          <div className="border border-slate-200 rounded-lg p-3 bg-slate-50/70 space-y-2.5">
            <p className="text-xs font-semibold text-slate-800">
              {prodHasVariants && prodUseSingleImageForVariants
                ? 'পণ্যের ছবি (সব ভেরিয়েশনের জন্য এই একটি ছবিই দেখাবে)'
                : 'পণ্যের ছবি (Product Photo)'}
            </p>
            <div className="flex items-center gap-3">
              <div className="w-20 h-16 rounded-lg overflow-hidden border border-slate-200 bg-white shrink-0">
                <SafeImage src={prodImg} alt="Product preview" className="w-full h-full object-cover" />
              </div>
              <div className="flex-1 flex flex-wrap gap-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-900 text-white text-xs font-semibold rounded-lg hover:bg-slate-800 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  {prodImgBusy ? 'আপলোড হচ্ছে...' : 'ছবি আপলোড করুন'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    disabled={prodImgBusy}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      void handleUploadCatalogPhoto(f, 'product');
                    }}
                  />
                </label>
                {prodImg && (
                  <button
                    type="button"
                    onClick={() => setProdImg('')}
                    className="inline-flex items-center gap-1 px-2.5 py-2 border border-red-200 text-red-700 text-xs font-medium rounded-lg hover:bg-red-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    মুছুন
                  </button>
                )}
              </div>
            </div>
            <input
              value={prodImg.startsWith('data:') ? '' : prodImg}
              onChange={(e) => setProdImg(e.target.value)}
              placeholder="অথবা ছবির HTTPS লিংক পেস্ট করুন (ঐচ্ছিক)"
              className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            />
          </div>
        )}
        <textarea rows={2} value={prodDesc} onChange={(e) => setProdDesc(e.target.value)} placeholder="পণ্যের বিবরণ (Product description)" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
        <button
          type="submit"
          disabled={shops.length === 0 || prodImgBusy || savingProduct || (!editingProdId && selectedShopIds.length === 0)}
          className="w-full py-2.5 bg-emerald-700 text-white text-sm font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
        >
          {savingProduct
            ? 'সেভ হচ্ছে...'
            : editingProdId
              ? 'পরিবর্তন সংরক্ষণ করুন (Update Product)'
              : selectedShopIds.length > 1
                ? `${selectedShopIds.length}টি দোকানে একসাথে যোগ করুন`
                : 'পণ্য সেভ করুন (Save Product)'}
        </button>
      </form>

      <div className="xl:col-span-7 space-y-3">
        {/* Filter products by Shop & search */}
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-col sm:flex-row gap-2.5">
          <select
            value={productShopFilter}
            onChange={(e) => onChangeProductShopFilter?.(e.target.value)}
            className="sm:w-64 px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white"
          >
            <option value="all">সব দোকানের পণ্য ({products.length})</option>
            {shops.map((s) => (
              <option key={s.shopId} value={s.shopId}>
                {s.nameBn || s.name} ({products.filter((p) => p.shopId === s.shopId).length})
              </option>
            ))}
          </select>
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={prodListSearch}
              onChange={(e) => setProdListSearch(e.target.value)}
              placeholder="পণ্য, ক্যাটাগরি বা দোকানের নাম খুঁজুন..."
              className="w-full pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            />
          </div>
          {productShopFilter !== 'all' && (
            <button
              type="button"
              onClick={() => {
                setEditingProdId(null);
                setSelectedShopIds([productShopFilter]);
                notify('নতুন পণ্য ফর্মে এই দোকানটি সিলেক্ট করা হয়েছে।', 'info');
              }}
              className="px-3 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 whitespace-nowrap cursor-pointer"
            >
              + এই দোকানে যোগ
            </button>
          )}
        </div>

        <div className="border border-slate-200 rounded-xl overflow-x-auto bg-white">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="px-4 py-3 font-medium">পণ্য ও দোকান</th>
                <th className="px-4 py-3 font-medium text-right">দাম / একক</th>
                <th className="px-4 py-3 font-medium text-right">ডেলিভারি ওজন</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredProductsList.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-slate-500">
                    <Package className="w-5 h-5 mx-auto mb-1 text-slate-400" />
                    কোনো পণ্য পাওয়া যায়নি। বাম পাশের ফর্ম থেকে একাধিক দোকানে পণ্য যোগ করুন।
                  </td>
                </tr>
              ) : (
                filteredProductsList.map((p) => {
                  const shop = shopById.get(p.shopId);
                  const confirming = confirmDeleteProdId === p.productId;
                  const pVariants = getProductVariants(p);
                  const isMulti = pVariants.length > 0;
                  const range = getProductPriceRange(p);
                  return (
                    <tr key={p.productId}>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="w-12 h-11 rounded-md overflow-hidden border border-slate-200 bg-slate-100 shrink-0">
                            {isMulti && !usesSingleImageForVariants(p) ? (
                              <ProductCollageFrame
                                variants={pVariants}
                                fallbackSrc={p.imageUrl}
                                alt={p.nameBn || p.name}
                                className="w-full h-full"
                              />
                            ) : (
                              <SafeImage src={p.imageUrl} alt={p.nameBn || p.name} className="w-full h-full object-cover" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 truncate">{p.nameBn || p.name}</p>
                            <p className="text-[11px] text-slate-500 truncate">
                              <span className="font-medium text-emerald-800">{shop?.nameBn || shop?.name || p.shopId}</span> · {p.category}
                              {isMulti ? ` · ${pVariants.length} সাইজ` : ''}
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                const nextVal = p.allowCustomAmount !== true;
                                void updateDoc(doc(db, 'products', p.productId), {
                                  allowCustomAmount: nextVal,
                                  updatedAt: serverTimestamp(),
                                })
                                  .then(() => {
                                    void onAudit(
                                      'toggle_product_custom_amount',
                                      `products/${p.productId}`,
                                      `${p.name} allowCustomAmount=${nextVal}`
                                    );
                                    notify(
                                      nextVal
                                        ? `"${p.nameBn || p.name}" এ টাকা দিয়ে কেনা চালু হয়েছে।`
                                        : `"${p.nameBn || p.name}" এ টাকা দিয়ে কেনা বন্ধ হয়েছে।`,
                                      'success'
                                    );
                                  })
                                  .catch((err) => handleFirestoreError(err, OperationType.UPDATE, `products/${p.productId}`));
                              }}
                              className={`mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold cursor-pointer transition-colors ${
                                p.allowCustomAmount === true
                                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                                  : 'bg-slate-50 border-slate-200 text-slate-500 hover:bg-slate-100'
                              }`}
                            >
                              {p.allowCustomAmount === true
                                ? `✓ ৳ দিয়ে কেনা চালু (সর্বনিম্ন ৳${
                                    typeof p.minCustomAmountBDT === 'number' && p.minCustomAmountBDT >= 1
                                      ? Math.round(p.minCustomAmountBDT)
                                      : 20
                                  })`
                                : '৳ দিয়ে কেনা বন্ধ'}
                            </button>
                            {(getMinOrderQty(p) > 1 || requiresEvenOrderQty(p)) && (
                              <span className="mt-1 ml-1 inline-flex items-center px-1.5 py-0.5 rounded border border-amber-200 bg-amber-50 text-amber-800 text-[10px] font-semibold">
                                সর্বনিম্ন {getMinOrderQty(p)}টি
                                {requiresEvenOrderQty(p) ? ' · শুধু জোড়' : ''}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <p className="font-semibold text-slate-900">
                          {isMulti && range.isRange
                            ? `${formatBDT(range.min)} – ${formatBDT(range.max)}`
                            : formatBDT(p.price)}
                        </p>
                        <p className="text-[11px] font-sans font-semibold text-emerald-700">
                          {isMulti
                            ? pVariants.map((v) => v.label).join(', ')
                            : formatProductPackLabel(p, 'bn')}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap text-xs text-slate-500">{formatKg(p.weightKg)}</td>
                      <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                        {confirming ? (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleDeleteProduct(p)}
                              className="px-2 py-1 text-[11px] font-semibold bg-red-600 text-white rounded hover:bg-red-700 cursor-pointer"
                            >
                              মুছুন
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteProdId(null)}
                              className="px-2 py-1 text-[11px] font-medium border border-slate-300 rounded cursor-pointer"
                            >
                              না
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => openCopyToShopsModal(p)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-md hover:bg-emerald-100 cursor-pointer"
                              title="এই পণ্যটি অন্য দোকানেও যোগ করুন"
                            >
                              <Copy className="w-3 h-3" />
                              অন্য দোকানে
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingProdId(p.productId);
                                setProdShopId(p.shopId);
                                setProdName(p.name);
                                setProdNameBn(p.nameBn);
                                setProdCat(p.category);
                                setProdPrice(String(p.price));
                                setProdDiscount(String(p.discountPercent || 0));
                                setProdWeight(String(p.weightKg));
                                const inferred = inferUnitType(p.unit, p.unitType);
                                setProdUnitType(inferred);
                                setProdUnit(p.unit || getUnitOption(inferred).defaultUnitTextBn);
                                setProdAllowCustomAmount(p.allowCustomAmount === true);
                                setProdMinCustomAmount(
                                  String(
                                    typeof p.minCustomAmountBDT === 'number' && p.minCustomAmountBDT >= 1
                                      ? Math.round(p.minCustomAmountBDT)
                                      : 20
                                  )
                                );
                                setProdImg(p.imageUrl);
                                setProdDesc(p.description);
                                const existingVars = getProductVariants(p);
                                setProdHasMinOrderQty(p.hasMinOrderQty === true);
                                setProdMinOrderQty(String(Math.max(1, getMinOrderQty(p) || 2)));
                                setProdRequireEvenQty(requiresEvenOrderQty(p));
                                if (existingVars.length > 0) {
                                  setProdHasVariants(true);
                                  setProdUseSingleImageForVariants(p.useSingleImageForVariants === true);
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
                                  setProdHasVariants(false);
                                  setProdUseSingleImageForVariants(false);
                                  setVariantDrafts(makeEmptyVariantDrafts());
                                }
                              }}
                              className="text-xs font-medium text-slate-700 hover:underline cursor-pointer"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const nextActive = !p.isActive;
                                void updateDoc(doc(db, 'products', p.productId), {
                                  isActive: nextActive,
                                  updatedAt: serverTimestamp(),
                                })
                                  .then(() => {
                                    if (onProductsMutated) {
                                      onProductsMutated([{ ...p, isActive: nextActive }]);
                                    }
                                    void onAudit(
                                      'toggle_product',
                                      `products/${p.productId}`,
                                      `${p.name} isActive=${nextActive}`,
                                      Boolean(onProductsMutated)
                                    );
                                    notify(
                                      `"${p.nameBn || p.name}": ${nextActive ? 'চালু' : 'লুকানো'} হয়েছে।`,
                                      'success'
                                    );
                                  })
                                  .catch((err) => handleFirestoreError(err, OperationType.UPDATE, `products/${p.productId}`));
                              }}
                              className="text-xs font-medium text-emerald-700 hover:underline cursor-pointer"
                            >
                              {p.isActive ? 'Hide' : 'Activate'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteProdId(p.productId)}
                              className="text-xs font-medium text-red-600 hover:underline cursor-pointer"
                            >
                              Delete
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal: Copy an already-uploaded product to multiple shops */}
      {copySourceProduct && (() => {
        const srcVariants = getProductVariants(copySourceProduct);
        const srcIsMulti = srcVariants.length > 0;
        const srcRange = getProductPriceRange(copySourceProduct);
        const srcShop = shopById.get(copySourceProduct.shopId);
        const selectableFiltered = filteredCopyShopList.filter(
          (s) => !existingShopIdsForCopySource.has(s.shopId)
        );
        return (
          <div
            className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
            onClick={closeCopyToShopsModal}
          >
            <div
              className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Copy className="w-4 h-4 text-emerald-700 shrink-0" />
                    অন্য দোকানে পণ্য যোগ করুন
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    একসাথে একাধিক দোকানে এই পণ্যের আলাদা কপি তৈরি হবে (ছবি, দাম ও সাইজসহ)।
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeCopyToShopsModal}
                  disabled={copyingProduct}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer disabled:opacity-40"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4 overflow-y-auto">
                {/* Source product preview */}
                <div className="flex items-center gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="w-14 h-14 rounded-lg overflow-hidden border border-slate-200 bg-white shrink-0">
                    {srcIsMulti && !usesSingleImageForVariants(copySourceProduct) ? (
                      <ProductCollageFrame
                        variants={srcVariants}
                        fallbackSrc={copySourceProduct.imageUrl}
                        alt={copySourceProduct.nameBn || copySourceProduct.name}
                        className="w-full h-full"
                      />
                    ) : (
                      <SafeImage
                        src={copySourceProduct.imageUrl}
                        alt={copySourceProduct.nameBn || copySourceProduct.name}
                        className="w-full h-full object-cover"
                      />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-slate-900 truncate">
                      {copySourceProduct.nameBn || copySourceProduct.name}
                    </p>
                    <p className="text-xs text-slate-600 truncate">
                      মূল দোকান: <span className="font-semibold text-emerald-800">{srcShop?.nameBn || srcShop?.name || copySourceProduct.shopId}</span>
                    </p>
                    <p className="text-xs font-semibold text-slate-800 mt-0.5 font-mono">
                      {srcIsMulti && srcRange.isRange
                        ? `${formatBDT(srcRange.min)} – ${formatBDT(srcRange.max)}`
                        : formatBDT(copySourceProduct.price)}
                      <span className="font-sans text-emerald-700 ml-1.5">
                        · {srcIsMulti
                          ? `${srcVariants.length} সাইজ (${srcVariants.map((v) => v.label).join(', ')})`
                          : formatProductPackLabel(copySourceProduct, 'bn')}
                      </span>
                    </p>
                  </div>
                </div>

                {/* Shop picker controls */}
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-900">
                      যে দোকানগুলোতে যোগ করবেন সিলেক্ট করুন{' '}
                      <span className="text-emerald-700 font-mono tabular-nums">
                        ({copyTargetShopIds.length} টি নির্বাচিত)
                      </span>
                    </p>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setCopyTargetShopIds(selectableFiltered.map((s) => s.shopId))}
                        className="px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer"
                      >
                        নতুন সব সিলেক্ট
                      </button>
                      <button
                        type="button"
                        onClick={() => setCopyTargetShopIds([])}
                        className="px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer"
                      >
                        সব বাদ
                      </button>
                    </div>
                  </div>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={copyShopSearch}
                      onChange={(e) => setCopyShopSearch(e.target.value)}
                      placeholder="দোকানের নাম, ক্যাটাগরি বা এলাকা খুঁজুন..."
                      className="w-full pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </div>

                  <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl bg-white">
                    {filteredCopyShopList.length === 0 ? (
                      <p className="p-4 text-center text-xs text-slate-500">কোনো দোকান পাওয়া যায়নি।</p>
                    ) : (
                      filteredCopyShopList.map((s) => {
                        const isSourceShop = s.shopId === copySourceProduct.shopId;
                        const hasSameName = !isSourceShop && existingShopIdsForCopySource.has(s.shopId);
                        const checked = copyTargetShopIds.includes(s.shopId);
                        return (
                          <button
                            key={s.shopId}
                            type="button"
                            disabled={isSourceShop}
                            onClick={() =>
                              setCopyTargetShopIds((prev) =>
                                prev.includes(s.shopId)
                                  ? prev.filter((id) => id !== s.shopId)
                                  : [...prev, s.shopId]
                              )
                            }
                            className={`w-full px-3.5 py-2.5 text-left flex items-center gap-2.5 text-xs transition-colors ${
                              isSourceShop
                                ? 'bg-slate-50 text-slate-400 cursor-not-allowed'
                                : checked
                                  ? 'bg-emerald-50 text-emerald-950 cursor-pointer'
                                  : 'hover:bg-slate-50 text-slate-700 cursor-pointer'
                            }`}
                          >
                            {isSourceShop ? (
                              <CheckSquare className="w-4 h-4 text-slate-300 shrink-0" />
                            ) : checked ? (
                              <CheckSquare className="w-4 h-4 text-emerald-700 shrink-0" />
                            ) : (
                              <Square className="w-4 h-4 text-slate-400 shrink-0" />
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-semibold truncate">{s.nameBn || s.name}</span>
                                {isSourceShop && (
                                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-200 text-slate-600">
                                    মূল দোকান
                                  </span>
                                )}
                                {hasSameName && (
                                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200">
                                    একই নাম আছে
                                  </span>
                                )}
                              </div>
                              <p className="text-[10px] text-slate-500 truncate">
                                {s.category} · {s.locationLabel || s.locationId}
                              </p>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    যোগ করার পর প্রতিটি দোকানের পণ্যের তালিকায় গিয়ে আলাদাভাবে দাম বা ছবি এডিট করতে পারবেন।
                  </p>
                </div>
              </div>

              <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={closeCopyToShopsModal}
                  disabled={copyingProduct}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer disabled:opacity-50"
                >
                  বাতিল
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyProductToShops()}
                  disabled={copyingProduct || copyTargetShopIds.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 cursor-pointer disabled:opacity-50"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {copyingProduct
                    ? 'যোগ হচ্ছে...'
                    : `${copyTargetShopIds.length}টি দোকানে যোগ করুন`}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
