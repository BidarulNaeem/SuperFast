import React, { useMemo, useState } from 'react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Package, Pencil, Plus, Store, Tag, Trash2, Upload } from 'lucide-react';
import {
  Category,
  CategoryScope,
  LocationNode,
  Product,
  SelectedLocationChain,
  Shop,
} from '../../types';
import { adminDb as db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { formatBDT, formatKg } from '../../lib/i18n';
import { getLocationLabel } from '../../lib/locations';
import { compressCatalogImage } from '../../lib/photos';
import { GENERATED_IMAGES } from '../../lib/seedData';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../Toast';
import { SafeImage } from '../SafeImage';
import { SearchableLocationSelect } from '../SearchableLocationSelect';

interface CatalogManagementSectionProps {
  mode: 'shops' | 'products' | 'categories';
  locations: LocationNode[];
  categories: Category[];
  shops: Shop[];
  products: Product[];
  onAudit: (action: string, targetPath: string, details: string) => Promise<void>;
}

const EMPTY_CHAIN: SelectedLocationChain = {
  districtId: '',
  upazilaId: '',
  unionVillageId: '',
  neighborhoodId: '',
};

export const CatalogManagementSection: React.FC<CatalogManagementSectionProps> = ({
  mode,
  locations,
  categories,
  shops,
  products,
  onAudit,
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

  // Product form state
  const [editingProdId, setEditingProdId] = useState<string | null>(null);
  const [prodShopId, setProdShopId] = useState('');
  const [prodName, setProdName] = useState('');
  const [prodNameBn, setProdNameBn] = useState('');
  const [prodCat, setProdCat] = useState('Groceries');
  const [prodPrice, setProdPrice] = useState('120');
  const [prodDiscount, setProdDiscount] = useState('0');
  const [prodWeight, setProdWeight] = useState('1');
  const [prodUnit, setProdUnit] = useState('1 kg');
  const [prodStock, setProdStock] = useState('25');
  const [prodImg, setProdImg] = useState(GENERATED_IMAGES.pantryBundle);
  const [prodImgBusy, setProdImgBusy] = useState(false);
  const [prodDesc, setProdDesc] = useState('');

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

  const isSafeImageInput = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return true;
    return (
      trimmed.startsWith('https://') ||
      trimmed.startsWith('http://') ||
      trimmed.startsWith('/') ||
      /^data:image\/(jpeg|png|webp);base64,/.test(trimmed)
    );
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

    const payload: Record<string, unknown> = {
      shopId,
      managedByAdminId: user.uid,
      districtId: shopLoc.districtId,
      upazilaId: shopLoc.upazilaId,
      unionVillageId: shopLoc.unionVillageId,
      neighborhoodId: shopLoc.neighborhoodId,
      locationId: shopLoc.neighborhoodId,
      locationLabel: locationLabel.slice(0, 200),
      name: shopName.trim().slice(0, 120),
      nameBn: (shopNameBn.trim() || shopName.trim()).slice(0, 120),
      ownerName: shopOwnerName.trim().slice(0, 120),
      category: shopCat,
      address: shopAddress.trim().slice(0, 240),
      phone: shopPhone.trim().slice(0, 30),
      openingHours: shopHours.trim().slice(0, 100),
      imageUrl: shopImg.trim() || GENERATED_IMAGES.shopFreshMart,
      rating: existingShop?.rating ?? 5.0,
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
        `${shopName} @ ${locationLabel}`
      );
      resetShopForm();
      notify(`Shop "${shopName}" saved.`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `shops/${shopId}`);
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const shop = shops.find((s) => s.shopId === prodShopId);
    if (!shop) {
      notify('Select a target shop for this product.', 'error');
      return;
    }
    if (!isSafeImageInput(prodImg)) {
      notify('Product image URL must start with https://, http://, or /', 'error');
      return;
    }
    const existingProd = editingProdId ? products.find((p) => p.productId === editingProdId) : undefined;
    const productId = editingProdId || `prod-${Date.now()}`;
    try {
      await setDoc(
        doc(db, 'products', productId),
        {
          productId,
          shopId: shop.shopId,
          locationId: shop.locationId,
          name: prodName.trim().slice(0, 140),
          nameBn: (prodNameBn.trim() || prodName.trim()).slice(0, 140),
          category: prodCat,
          description: prodDesc.trim().slice(0, 600) || 'Quality local product.',
          price: Math.max(0, Number(prodPrice) || 0),
          discountPercent: Math.min(90, Math.max(0, Number(prodDiscount) || 0)),
          unit: prodUnit.trim().slice(0, 40) || '1 unit',
          weightKg: Math.max(0.05, Number(prodWeight) || 0.5),
          stock: Math.max(0, Math.floor(Number(prodStock) || 0)),
          imageUrl: prodImg.trim() || GENERATED_IMAGES.pantryBundle,
          isPopular: existingProd?.isPopular ?? true,
          isActive: existingProd?.isActive ?? true,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      await onAudit(
        editingProdId ? 'edit_product' : 'create_product',
        `products/${productId}`,
        `${prodName} @ ${shop.name}`
      );
      setEditingProdId(null);
      setProdName('');
      setProdNameBn('');
      setProdDesc('');
      notify(`Product "${prodName}" saved.`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `products/${productId}`);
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
                            onClick={() =>
                              void updateDoc(doc(db, 'categories', c.categoryId), {
                                isActive: !c.isActive,
                                updatedAt: serverTimestamp(),
                              })
                            }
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
            <input required value={shopName} onChange={(e) => setShopName(e.target.value)} placeholder="Shop name (English) *" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            <input required value={shopOwnerName} onChange={(e) => setShopOwnerName(e.target.value)} placeholder="মালিকের নাম (Owner Name) *" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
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
                    <td className="px-4 py-3 text-right space-x-3 whitespace-nowrap">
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
                          });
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
      <form onSubmit={handleSaveProduct} className="xl:col-span-5 border border-slate-200 rounded-xl p-5 bg-white space-y-3 h-fit">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Plus className="w-4 h-4 text-emerald-700" />
            {editingProdId ? 'Edit Product' : 'Add Product to Shop'}
          </h2>
          {editingProdId && (
            <button
              type="button"
              onClick={() => {
                setEditingProdId(null);
                setProdName('');
                setProdNameBn('');
                setProdDesc('');
              }}
              className="text-xs text-slate-600 hover:underline cursor-pointer"
            >
              Cancel
            </button>
          )}
        </div>
        <select required value={prodShopId} onChange={(e) => setProdShopId(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
          <option value="">Select shop</option>
          {shops.map((s) => (
            <option key={s.shopId} value={s.shopId}>{s.name} ({s.locationLabel || s.locationId})</option>
          ))}
        </select>
        <div className="grid grid-cols-2 gap-3">
          <input required value={prodName} onChange={(e) => setProdName(e.target.value)} placeholder="Product name (EN)" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          <input value={prodNameBn} onChange={(e) => setProdNameBn(e.target.value)} placeholder="পণ্যের নাম (বাংলা)" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          <select value={prodCat} onChange={(e) => setProdCat(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
            {(productCategoryOptions.length > 0 ? productCategoryOptions : [{ categoryId: 'g', name: 'Groceries', nameBn: 'মুদি পণ্য' }]).map((c) => (
              <option key={c.categoryId} value={c.name}>
                {c.nameBn ? `${c.nameBn} (${c.name})` : c.name}
              </option>
            ))}
            {prodCat && !productCategoryOptions.some((c) => c.name === prodCat) && (
              <option value={prodCat}>{prodCat}</option>
            )}
          </select>
          <input value={prodUnit} onChange={(e) => setProdUnit(e.target.value)} placeholder="Unit (e.g. 1 kg)" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          <input required type="number" min="1" value={prodPrice} onChange={(e) => setProdPrice(e.target.value)} placeholder="Price (৳)" className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
          <input required type="number" step="0.05" min="0.05" value={prodWeight} onChange={(e) => setProdWeight(e.target.value)} placeholder="Weight (kg)" className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
          <input type="number" min="0" max="90" value={prodDiscount} onChange={(e) => setProdDiscount(e.target.value)} placeholder="Discount %" className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
          <input required type="number" min="0" value={prodStock} onChange={(e) => setProdStock(e.target.value)} placeholder="Stock qty" className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
        </div>
        <div className="border border-slate-200 rounded-lg p-3 bg-slate-50/70 space-y-2.5">
          <p className="text-xs font-semibold text-slate-800">পণ্যের ছবি (Product Photo)</p>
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
        <textarea rows={2} value={prodDesc} onChange={(e) => setProdDesc(e.target.value)} placeholder="Product description" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
        <button type="submit" disabled={shops.length === 0 || prodImgBusy} className="w-full py-2.5 bg-emerald-700 text-white text-sm font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer">
          {editingProdId ? 'Update Product' : 'Save Product'}
        </button>
      </form>

      <div className="xl:col-span-7 border border-slate-200 rounded-xl overflow-x-auto bg-white">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            <tr>
              <th className="px-4 py-3 font-medium">Product</th>
              <th className="px-4 py-3 font-medium text-right">Price</th>
              <th className="px-4 py-3 font-medium text-right">Weight</th>
              <th className="px-4 py-3 font-medium text-right">Stock</th>
              <th className="px-4 py-3 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {products.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                  <Package className="w-5 h-5 mx-auto mb-1 text-slate-400" />
                  No products yet. Create a shop first, then add products.
                </td>
              </tr>
            ) : (
              products.map((p) => (
                <tr key={p.productId}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <div className="w-11 h-10 rounded-md overflow-hidden border border-slate-200 bg-slate-100 shrink-0">
                        <SafeImage src={p.imageUrl} alt={p.nameBn || p.name} className="w-full h-full object-cover" />
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{p.nameBn || p.name}</p>
                        <p className="text-xs text-slate-500 truncate">{p.category} · {p.locationId}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{formatBDT(p.price)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{formatKg(p.weightKg)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{p.stock}</td>
                  <td className="px-4 py-3 text-right space-x-3 whitespace-nowrap">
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
                        setProdUnit(p.unit);
                        setProdStock(String(p.stock));
                        setProdImg(p.imageUrl);
                        setProdDesc(p.description);
                      }}
                      className="text-xs font-medium text-slate-700 hover:underline cursor-pointer"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void updateDoc(doc(db, 'products', p.productId), {
                          isActive: !p.isActive,
                          updatedAt: serverTimestamp(),
                        })
                      }
                      className="text-xs font-medium text-emerald-700 hover:underline cursor-pointer"
                    >
                      {p.isActive ? 'Active (Hide)' : 'Hidden (Activate)'}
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
};
