import React, { useMemo, useState } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Package, Plus, Store, Tag, Trash2, Upload } from 'lucide-react';
import {
  Category,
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
  const [catId, setCatId] = useState('');
  const [catName, setCatName] = useState('');
  const [catNameBn, setCatNameBn] = useState('');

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

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = catId.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-');
    if (!cleanId) return;
    try {
      const existingCat = categories.find((c) => c.categoryId === cleanId);
      await setDoc(
        doc(db, 'categories', cleanId),
        {
          categoryId: cleanId,
          name: catName.trim().slice(0, 80),
          nameBn: (catNameBn.trim() || catName.trim()).slice(0, 80),
          isActive: existingCat ? existingCat.isActive : true,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      await onAudit('save_category', `categories/${cleanId}`, `Category ${catName}`);
      setCatId('');
      setCatName('');
      setCatNameBn('');
      notify('Category saved.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `categories/${cleanId}`);
    }
  };

  if (mode === 'categories') {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form onSubmit={handleSaveCategory} className="lg:col-span-5 border border-slate-200 rounded-xl p-5 bg-white space-y-3 h-fit">
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Tag className="w-4 h-4 text-emerald-700" />
            Add / edit category
          </h2>
          <input required value={catId} onChange={(e) => setCatId(e.target.value)} placeholder="ID (e.g. groceries)" className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
          <input required value={catName} onChange={(e) => setCatName(e.target.value)} placeholder="Category Name" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          <input value={catNameBn} onChange={(e) => setCatNameBn(e.target.value)} placeholder="বাংলা নাম" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          <button type="submit" className="w-full py-2.5 bg-emerald-700 text-white text-sm font-semibold rounded-lg hover:bg-emerald-800 cursor-pointer">
            Save Category
          </button>
        </form>
        <div className="lg:col-span-7 border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white">
          {categories.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500">No categories created yet.</p>
          ) : (
            categories.map((c) => (
              <div key={c.categoryId} className="p-4 flex items-center justify-between text-sm">
                <div>
                  <p className="font-semibold text-slate-900">{c.name} ({c.nameBn})</p>
                  <p className="text-xs font-mono text-slate-500">{c.categoryId}</p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void updateDoc(doc(db, 'categories', c.categoryId), {
                      isActive: !c.isActive,
                      updatedAt: serverTimestamp(),
                    })
                  }
                  className="text-xs font-medium text-emerald-700 hover:underline cursor-pointer"
                >
                  {c.isActive ? 'Active (Deactivate)' : 'Inactive (Activate)'}
                </button>
              </div>
            ))
          )}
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
              {(categories.length > 0 ? categories : [{ categoryId: 'g', name: 'Groceries' }]).map((c) => (
                <option key={c.categoryId} value={c.name}>{c.name}</option>
              ))}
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
            {(categories.length > 0 ? categories : [{ categoryId: 'g', name: 'Groceries' }]).map((c) => (
              <option key={c.categoryId} value={c.name}>{c.name}</option>
            ))}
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
