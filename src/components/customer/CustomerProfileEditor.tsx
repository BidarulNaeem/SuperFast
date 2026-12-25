import React, { useState } from 'react';
import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Lock,
  Mail,
  MapPin,
  Pencil,
  Phone,
  ShieldCheck,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  AppLang,
  CustomerPhotoCategory,
  LocationNode,
  SelectedLocationChain,
} from '../../types';
import { customerDb as db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  compressPrivateImage,
  formatBytes,
  formatCustomerContact,
  getPrivatePhotoPath,
  hashPhoneNumber,
  isSyntheticPhoneEmail,
  isValidBdPhone,
  isValidGmail,
  isValidPassword,
  normalizeBdPhone,
  phoneOnlyAuthSecret,
  phoneToAuthEmail,
} from '../../lib/photos';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../Toast';

interface CustomerProfileEditorProps {
  lang: AppLang;
  locations: LocationNode[];
  selectedLocation: SelectedLocationChain;
  locationLabel: string;
  privatePhotos: { house?: string; road1?: string; road2?: string };
  onPhotosChange: (next: { house?: string; road1?: string; road2?: string }) => void;
  onRequestLocationChange: () => void;
}

type EditingField =
  | null
  | 'name'
  | 'address'
  | 'phone'
  | 'email'
  | 'password';

export const CustomerProfileEditor: React.FC<CustomerProfileEditorProps> = ({
  lang,
  locationLabel,
  privatePhotos,
  onPhotosChange,
  onRequestLocationChange,
}) => {
  const {
    user,
    profile,
    setProfileState,
    changeAccountPassword,
    changeAccountEmail,
  } = useAuth();
  const { notify } = useToast();

  const [editing, setEditing] = useState<EditingField>(null);
  const [saving, setSaving] = useState(false);
  const [statusError, setStatusError] = useState('');
  const [statusSuccess, setStatusSuccess] = useState('');

  // Editable draft values
  const [draftName, setDraftName] = useState(profile?.displayName || '');
  const [draftAddress, setDraftAddress] = useState(profile?.residentialAddress || '');
  const [draftPhone, setDraftPhone] = useState(profile?.phone || '');
  const [phonePasswordConfirm, setPhonePasswordConfirm] = useState('');
  const [draftEmail, setDraftEmail] = useState(profile?.email || user?.email || '');
  const [emailPasswordConfirm, setEmailPasswordConfirm] = useState('');

  // Password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  // Photo upload busy & progress state
  const [photoBusy, setPhotoBusy] = useState<CustomerPhotoCategory | null>(null);
  const [photoProgress, setPhotoProgress] = useState<Partial<Record<CustomerPhotoCategory, number>>>({});
  const [photoMeta, setPhotoMeta] = useState<Partial<Record<CustomerPhotoCategory, string>>>({});

  if (!user || !profile) return null;

  const isPhoneOnlyAccount = isSyntheticPhoneEmail(profile.email || user.email);

  const resetFeedback = () => {
    setStatusError('');
    setStatusSuccess('');
  };

  const startEdit = (field: EditingField) => {
    resetFeedback();
    setEditing(field);
    if (field === 'name') setDraftName(profile.displayName || '');
    if (field === 'address') setDraftAddress(profile.residentialAddress || '');
    if (field === 'phone') {
      setDraftPhone(profile.phone || '');
      setPhonePasswordConfirm('');
    }
    if (field === 'email') {
      setDraftEmail(profile.email || user.email || '');
      setEmailPasswordConfirm('');
    }
    if (field === 'password') {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
    }
  };

  const handleSaveName = async () => {
    resetFeedback();
    const clean = draftName.trim();
    if (clean.length < 2 || clean.length > 120) {
      setStatusError('Full name must be between 2 and 120 characters.');
      return;
    }
    setSaving(true);
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        displayName: clean,
        updatedAt: serverTimestamp(),
      });
      setProfileState((prev) => (prev ? { ...prev, displayName: clean } : prev));
      setEditing(null);
      setStatusSuccess('Full name updated and saved.');
      notify('Full name updated.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAddress = async () => {
    resetFeedback();
    const clean = draftAddress.trim();
    if (clean.length < 6 || clean.length > 300) {
      setStatusError('Complete residential address must be between 6 and 300 characters.');
      return;
    }
    setSaving(true);
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        residentialAddress: clean,
        updatedAt: serverTimestamp(),
      });
      setProfileState((prev) => (prev ? { ...prev, residentialAddress: clean } : prev));
      setEditing(null);
      setStatusSuccess('Residential address updated and saved.');
      notify('Residential address updated.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
    } finally {
      setSaving(false);
    }
  };

  const handleSavePhone = async () => {
    resetFeedback();
    const normalized = normalizeBdPhone(draftPhone);
    if (!isValidBdPhone(draftPhone) || !normalized) {
      setStatusError('Enter a valid Bangladesh mobile number (e.g. 017XXXXXXXX).');
      return;
    }
    if (normalized === profile.normalizedPhone || normalized === profile.phone) {
      setEditing(null);
      return;
    }
    if (!isPhoneOnlyAccount && !phonePasswordConfirm) {
      setStatusError('Enter your current password to update your mobile number.');
      return;
    }
    setSaving(true);
    try {
      const newHash = await hashPhoneNumber(normalized);
      const newRegRef = doc(db, 'phoneRegistry', newHash);
      const existingSnap = await getDoc(newRegRef);
      const newAuthEmail = isPhoneOnlyAccount
        ? phoneToAuthEmail(normalized).toLowerCase()
        : (user.email || '').trim().toLowerCase();

      if (existingSnap.exists() && existingSnap.data()?.uid !== user.uid) {
        let canReclaim = false;
        if (isPhoneOnlyAccount && profile.normalizedPhone) {
          try {
            await changeAccountEmail(
              phoneOnlyAuthSecret(profile.normalizedPhone),
              newAuthEmail
            );
            await updateDoc(newRegRef, {
              uid: user.uid,
              authEmail: newAuthEmail,
              updatedAt: serverTimestamp(),
            });
            canReclaim = true;
          } catch {
            canReclaim = false;
          }
        }
        if (!canReclaim) {
          setStatusError('This mobile number is already registered to another SuperFast account.');
          setSaving(false);
          return;
        }
      } else if (isPhoneOnlyAccount && profile.normalizedPhone) {
        try {
          await changeAccountEmail(
            phoneOnlyAuthSecret(profile.normalizedPhone),
            newAuthEmail
          );
        } catch {
          // Legacy PIN phone account: allow profile phone update cleanly without blocking
        }
      }

      if (!existingSnap.exists()) {
        await setDoc(newRegRef, {
          uid: user.uid,
          authEmail: newAuthEmail,
          createdAt: serverTimestamp(),
        });
      }
      if (profile.normalizedPhone) {
        const oldHash = await hashPhoneNumber(profile.normalizedPhone);
        if (oldHash !== newHash) {
          await deleteDoc(doc(db, 'phoneRegistry', oldHash)).catch(() => {});
        }
      }

      await updateDoc(doc(db, 'users', user.uid), {
        phone: normalized,
        normalizedPhone: normalized,
        updatedAt: serverTimestamp(),
      });
      setProfileState((prev) =>
        prev ? { ...prev, phone: normalized, normalizedPhone: normalized } : prev
      );
      setPhonePasswordConfirm('');
      setEditing(null);
      setStatusSuccess('Mobile number updated and saved.');
      notify('Mobile number updated.', 'success');
    } catch (err) {
      if (isPhoneOnlyAccount) {
        setStatusError(
          err instanceof Error
            ? err.message.replace(/^Firebase:\s*/i, '')
            : 'Unable to update mobile number. Check your current password.'
        );
      } else {
        handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEmailChange = async () => {
    resetFeedback();
    const clean = draftEmail.trim().toLowerCase();
    if (!isValidGmail(clean)) {
      setStatusError('Enter a valid @gmail.com address.');
      return;
    }
    if (clean === (profile.email || user.email || '').toLowerCase()) {
      setEditing(null);
      return;
    }
    if (!emailPasswordConfirm) {
      setStatusError('Enter your current password to confirm this Gmail change.');
      return;
    }
    setSaving(true);
    try {
      await changeAccountEmail(emailPasswordConfirm, clean);
      setEditing(null);
      setStatusSuccess('Gmail address updated and saved.');
      notify('Gmail address updated.', 'success');
    } catch (err) {
      setStatusError(
        err instanceof Error
          ? err.message.replace(/^Firebase:\s*/i, '')
          : 'Unable to update Gmail address.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSavePassword = async () => {
    resetFeedback();
    if (!currentPassword) {
      setStatusError('Enter your current password to confirm your identity.');
      return;
    }
    if (!isValidPassword(newPassword)) {
      setStatusError('New password must be at least 8 characters and include letters and numbers.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setStatusError('New password and Confirm Password do not match.');
      return;
    }
    setSaving(true);
    try {
      await changeAccountPassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setEditing(null);
      setStatusSuccess('Password changed successfully.');
      notify('Password updated.', 'success');
    } catch (err) {
      setStatusError(
        err instanceof Error
          ? err.message.replace(/^Firebase:\s*/i, '')
          : 'Could not change password. Check your current password.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleReplacePhoto = async (category: CustomerPhotoCategory, file: File | undefined) => {
    if (!file) return;
    resetFeedback();
    setPhotoBusy(category);
    setPhotoProgress((prev) => ({ ...prev, [category]: 20 }));
    try {
      const compressed = await compressPrivateImage(file, category);
      setPhotoProgress((prev) => ({ ...prev, [category]: 60 }));

      await setDoc(doc(db, 'customerPrivate', user.uid, 'photos', category), {
        customerId: user.uid,
        category,
        dataUrl: compressed.dataUrl,
        mimeType: compressed.mimeType,
        sizeBytes: compressed.sizeBytes,
        updatedAt: serverTimestamp(),
      });
      setPhotoProgress((prev) => ({ ...prev, [category]: 85 }));

      const flagKey =
        category === 'house'
          ? 'hasHousePhoto'
          : category === 'road1'
            ? 'hasRoadSidePhoto1'
            : 'hasRoadSidePhoto2';
      const urlKey =
        category === 'house'
          ? 'housePhotoUrl'
          : category === 'road1'
            ? 'roadSidePhoto1Url'
            : 'roadSidePhoto2Url';
      const photoPath = getPrivatePhotoPath(user.uid, category);

      await updateDoc(doc(db, 'users', user.uid), {
        [flagKey]: true,
        [urlKey]: photoPath,
        updatedAt: serverTimestamp(),
      });

      setPhotoProgress((prev) => ({ ...prev, [category]: 100 }));
      onPhotosChange({ ...privatePhotos, [category]: compressed.dataUrl });
      setPhotoMeta((prev) => ({
        ...prev,
        [category]: `সংরক্ষিত (${formatBytes(compressed.sizeBytes)})`,
      }));
      setProfileState((prev) =>
        prev ? { ...prev, [flagKey]: true, [urlKey]: photoPath } : prev
      );
      setStatusSuccess('ছবি সফলভাবে পরিবর্তন ও গোপনে সংরক্ষিত হয়েছে।');
      notify('Private photo updated.', 'success');
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to save photograph.');
    } finally {
      setPhotoBusy(null);
      setTimeout(() => {
        setPhotoProgress((prev) => {
          const next = { ...prev };
          delete next[category];
          return next;
        });
      }, 1200);
    }
  };

  const handleRemovePhoto = async (category: CustomerPhotoCategory) => {
    resetFeedback();
    setPhotoBusy(category);
    try {
      await deleteDoc(doc(db, 'customerPrivate', user.uid, 'photos', category));
      const flagKey =
        category === 'house'
          ? 'hasHousePhoto'
          : category === 'road1'
            ? 'hasRoadSidePhoto1'
            : 'hasRoadSidePhoto2';
      const urlKey =
        category === 'house'
          ? 'housePhotoUrl'
          : category === 'road1'
            ? 'roadSidePhoto1Url'
            : 'roadSidePhoto2Url';
      await updateDoc(doc(db, 'users', user.uid), {
        [flagKey]: false,
        [urlKey]: '',
        updatedAt: serverTimestamp(),
      });
      const next = { ...privatePhotos };
      delete next[category];
      onPhotosChange(next);
      setProfileState((prev) =>
        prev ? { ...prev, [flagKey]: false, [urlKey]: '' } : prev
      );
      setStatusSuccess('ছবি মুছে ফেলা হয়েছে। ডেলিভারির সুবিধার জন্য নতুন ছবি আপলোড করুন।');
      notify('Photo removed.', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `customerPrivate/${user.uid}/photos/${category}`);
    } finally {
      setPhotoBusy(null);
    }
  };

  const photoCards: Array<{ key: CustomerPhotoCategory; title: string; note: string }> = [
    {
      key: 'road1',
      title: 'রাস্তার পাশের ছবি ১ (Road Side Photo 1)',
      note: 'বাড়ির সামনের রাস্তার এক পাশের ছবি',
    },
    {
      key: 'road2',
      title: 'রাস্তার পাশের ছবি ২ (Road Side Photo 2)',
      note: 'বাড়ির সামনের রাস্তার বিপরীত পাশের ছবি',
    },
  ];

  return (
    <div className="space-y-5">
      {/* Header summary */}
      <div className="flex items-center gap-3 pb-4 border-b border-slate-100">
        <div className="w-12 h-12 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
          <UserIcon className="w-6 h-6 text-emerald-700" />
        </div>
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-slate-900 truncate">{profile.displayName}</h2>
          <p className="text-xs font-mono text-slate-600 truncate">
            {formatCustomerContact(profile.email || user.email, profile.phone)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
            Role: <span className="capitalize font-medium text-slate-700">{profile.role}</span> · Status:{' '}
            <span className="capitalize font-medium text-emerald-700">{profile.status}</span> (protected)
          </p>
        </div>
      </div>

      {statusError && (
        <div className="flex items-start gap-2 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg p-3">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{statusError}</span>
        </div>
      )}
      {statusSuccess && (
        <div className="flex items-start gap-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg p-3">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{statusSuccess}</span>
        </div>
      )}

      {/* Individual Field Rows */}
      <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl bg-white">
        {/* Full Name */}
        <div className="p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-slate-500">Full Name</p>
              {editing !== 'name' && (
                <p className="text-sm font-medium text-slate-900 mt-0.5">{profile.displayName || 'Not set'}</p>
              )}
            </div>
            {editing !== 'name' && (
              <button
                type="button"
                onClick={() => startEdit('name')}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" /> Edit
              </button>
            )}
          </div>
          {editing === 'name' && (
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                className="flex-1 min-w-[200px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                placeholder="Enter full name"
              />
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveName()}
                className="px-4 py-2 bg-emerald-700 text-white text-xs font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save'}
              </button>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-3 py-2 border border-slate-300 text-xs font-medium text-slate-600 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>

        {/* Residential Address */}
        <div className="p-4 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-500">Complete Residential Address</p>
              {editing !== 'address' && (
                <p className="text-sm text-slate-900 mt-0.5">{profile.residentialAddress || 'Not set'}</p>
              )}
            </div>
            {editing !== 'address' && (
              <button
                type="button"
                onClick={() => startEdit('address')}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 cursor-pointer shrink-0"
              >
                <Pencil className="w-3.5 h-3.5" /> Edit
              </button>
            )}
          </div>
          {editing === 'address' && (
            <div className="space-y-2">
              <textarea
                rows={2}
                value={draftAddress}
                onChange={(e) => setDraftAddress(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                placeholder="House #, road #, floor, nearby landmark"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveAddress()}
                  className="px-4 py-2 bg-emerald-700 text-white text-xs font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="px-3 py-2 border border-slate-300 text-xs font-medium text-slate-600 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Mobile Number (user-provided contact info; no OTP required) */}
        <div className="p-4 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-slate-500 flex items-center gap-1">
                <Phone className="w-3.5 h-3.5" /> Mobile Number
              </p>
              {editing !== 'phone' && (
                <p className="text-sm font-mono text-slate-900 mt-0.5">
                  {profile.phone || 'Not provided'}
                </p>
              )}
            </div>
            {editing !== 'phone' && (
              <button
                type="button"
                onClick={() => startEdit('phone')}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 cursor-pointer shrink-0"
              >
                <Pencil className="w-3.5 h-3.5" /> Edit
              </button>
            )}
          </div>
          {editing === 'phone' && (
            <div className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-lg p-3">
              <input
                type="tel"
                value={draftPhone}
                onChange={(e) => setDraftPhone(e.target.value)}
                placeholder="017XXXXXXXX"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white"
              />
              {!isPhoneOnlyAccount && (
                <input
                  type="password"
                  value={phonePasswordConfirm}
                  onChange={(e) => setPhonePasswordConfirm(e.target.value)}
                  placeholder="Current password to confirm mobile number change"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                />
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSavePhone()}
                  className="px-4 py-2 bg-emerald-700 text-white text-xs font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="px-3 py-2 border border-slate-300 text-xs font-medium text-slate-600 rounded-lg hover:bg-white cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Gmail Address (shown only for legacy email-registered accounts) */}
        {!isPhoneOnlyAccount && (
        <div className="p-4 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-500 flex items-center gap-1">
                <Mail className="w-3.5 h-3.5" /> Gmail Address
              </p>
              {editing !== 'email' && (
                <p className="text-sm font-mono text-slate-900 mt-0.5 truncate">
                  {profile.email || user.email}
                </p>
              )}
            </div>
            {editing !== 'email' && (
              <button
                type="button"
                onClick={() => startEdit('email')}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 cursor-pointer shrink-0"
              >
                <Pencil className="w-3.5 h-3.5" /> Edit
              </button>
            )}
          </div>
          {editing === 'email' && (
            <div className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-lg p-3">
              <input
                type="email"
                value={draftEmail}
                onChange={(e) => setDraftEmail(e.target.value)}
                placeholder="example@gmail.com"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              />
              <input
                type="password"
                value={emailPasswordConfirm}
                onChange={(e) => setEmailPasswordConfirm(e.target.value)}
                placeholder="Current password to confirm Gmail change"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveEmailChange()}
                  className="px-4 py-2 bg-emerald-700 text-white text-xs font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-40 cursor-pointer"
                >
                  {saving ? 'Updating...' : 'Save Gmail'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="px-3 py-2 border border-slate-300 text-xs font-medium text-slate-600 rounded-lg hover:bg-white cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
        )}

        {/* Permanent Delivery Location */}
        <div className="p-4 flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-slate-500 flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5 text-emerald-700" />
              {lang === 'bn' ? 'বাজার লোকেশন' : 'Market Location'}
            </p>
            <p className="text-sm text-slate-900 mt-0.5">{locationLabel}</p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {lang === 'bn'
                ? 'বাজার পরিবর্তন করলে দোকান, পণ্য ও কার্ট পুনরায় যাচাই করা হবে।'
                : 'Changing market location requires confirmation and revalidates your shopping cart and active shops.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onRequestLocationChange}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-50 cursor-pointer shrink-0"
          >
            <Pencil className="w-3.5 h-3.5" />
            {lang === 'bn' ? 'পরিবর্তন করুন' : 'Change Location'}
          </button>
        </div>

        {/* Password Change (only for legacy email accounts) */}
        {!isPhoneOnlyAccount && (
        <div className="p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-slate-500 flex items-center gap-1">
                <KeyRound className="w-3.5 h-3.5" /> Password
              </p>
              {editing !== 'password' && (
                <p className="text-sm font-mono text-slate-700 mt-0.5">••••••••••</p>
              )}
            </div>
            {editing !== 'password' && (
              <button
                type="button"
                onClick={() => startEdit('password')}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" /> Change Password
              </button>
            )}
          </div>
          {editing === 'password' && (
            <div className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-lg p-3">
              <input
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Current password"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              />
              <input
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="New password (min 8 chars, letters & numbers)"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              />
              <input
                type="password"
                autoComplete="new-password"
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
                placeholder="Confirm new password"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSavePassword()}
                  className="px-4 py-2 bg-emerald-700 text-white text-xs font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Updating...' : 'Save Password'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="px-3 py-2 border border-slate-300 text-xs font-medium text-slate-600 rounded-lg hover:bg-white cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
        )}
      </div>

      {/* Private Location Photographs Section (Road Side 1 & Road Side 2 only) */}
      <div className="space-y-3 pt-1">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
          <Lock className="w-4 h-4 text-emerald-700" />
          রাস্তার গোপন ছবি (Private Road Side Photos)
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {photoCards.map((card) => {
            const src = privatePhotos[card.key];
            const isBusy = photoBusy === card.key;
            const prog = photoProgress[card.key];
            return (
              <div key={card.key} className="border border-slate-200 rounded-xl p-3 bg-white space-y-2.5">
                <div className="h-28 rounded-lg overflow-hidden border border-slate-200 bg-slate-50 flex items-center justify-center">
                  {src ? (
                    <img src={src} alt={card.title} className="w-full h-full object-cover" />
                  ) : (
                    <div className="text-center text-[11px] text-slate-400">
                      <Lock className="w-5 h-5 mx-auto mb-1" />
                      কোনো ছবি নেই
                    </div>
                  )}
                </div>
                {typeof prog === 'number' && (
                  <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 transition-all duration-200"
                      style={{ width: `${prog}%` }}
                    />
                  </div>
                )}
                <div>
                  <p className="text-xs font-semibold text-slate-900">{card.title}</p>
                  <p className="text-[10px] text-slate-500">{card.note}</p>
                  {photoMeta[card.key] && (
                    <p className="text-[10px] text-emerald-700 font-medium mt-0.5">{photoMeta[card.key]}</p>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <label className="flex-1 text-center px-2.5 py-1.5 text-[11px] font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer">
                    {isBusy ? 'আপলোড হচ্ছে...' : src ? 'পরিবর্তন' : 'আপলোড'}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      disabled={isBusy}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        void handleReplacePhoto(card.key, file);
                      }}
                    />
                  </label>
                  {src && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleRemovePhoto(card.key)}
                      aria-label={`Remove ${card.title}`}
                      className="px-2 py-1.5 text-red-700 border border-red-200 rounded-md hover:bg-red-50 disabled:opacity-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
          <X className="w-3 h-3 text-slate-400" />
          Protected fields (Account ID, Role, Account Status, and Financial Ledger) cannot be modified by customers.
        </div>
      </div>
    </div>
  );
};
