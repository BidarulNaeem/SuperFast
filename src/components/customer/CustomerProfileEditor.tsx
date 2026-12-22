import React, { useEffect, useState } from 'react';
import {
  deleteDoc,
  doc,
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
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  compressPrivateImage,
  formatBytes,
  isValidBdPhone,
  isValidGmail,
  isValidPassword,
  normalizeBdPhone,
} from '../../lib/photos';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../Toast';

interface CustomerProfileEditorProps {
  lang: AppLang;
  locations: LocationNode[];
  selectedLocation: SelectedLocationChain;
  locationLabel: string;
  privatePhotos: { profile?: string; house?: string; road?: string };
  onPhotosChange: (next: { profile?: string; house?: string; road?: string }) => void;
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
  const [draftEmail, setDraftEmail] = useState(profile?.email || user?.email || '');
  const [emailPasswordConfirm, setEmailPasswordConfirm] = useState('');

  // Email OTP state for Gmail change
  const [emailOtpConfigured, setEmailOtpConfigured] = useState<boolean | null>(null);
  const [phoneOtpConfigured, setPhoneOtpConfigured] = useState<boolean | null>(null);
  const [emailOtpSent, setEmailOtpSent] = useState(false);
  const [emailOtpInput, setEmailOtpInput] = useState('');
  const [emailOtpBusy, setEmailOtpBusy] = useState(false);
  const [verifiedEmailToken, setVerifiedEmailToken] = useState('');
  const [verifiedEmailValue, setVerifiedEmailValue] = useState('');

  // Password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  // Photo upload busy state
  const [photoBusy, setPhotoBusy] = useState<CustomerPhotoCategory | null>(null);
  const [photoMeta, setPhotoMeta] = useState<Partial<Record<CustomerPhotoCategory, string>>>({});

  useEffect(() => {
    let active = true;
    fetch('/api/auth/capabilities')
      .then((r) => r.json())
      .then((d: { emailOtpConfigured?: boolean; phoneOtpConfigured?: boolean }) => {
        if (!active) return;
        setEmailOtpConfigured(Boolean(d.emailOtpConfigured));
        setPhoneOtpConfigured(Boolean(d.phoneOtpConfigured));
      })
      .catch(() => {
        if (!active) return;
        setEmailOtpConfigured(false);
        setPhoneOtpConfigured(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (!user || !profile) return null;

  const resetFeedback = () => {
    setStatusError('');
    setStatusSuccess('');
  };

  const startEdit = (field: EditingField) => {
    resetFeedback();
    setEditing(field);
    if (field === 'name') setDraftName(profile.displayName || '');
    if (field === 'address') setDraftAddress(profile.residentialAddress || '');
    if (field === 'phone') setDraftPhone(profile.phone || '');
    if (field === 'email') {
      setDraftEmail(profile.email || user.email || '');
      setEmailPasswordConfirm('');
      setEmailOtpSent(false);
      setEmailOtpInput('');
      setVerifiedEmailToken('');
      setVerifiedEmailValue('');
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

  const handleRequestPhoneOtp = async () => {
    resetFeedback();
    const normalized = normalizeBdPhone(draftPhone);
    if (!isValidBdPhone(draftPhone) || !normalized) {
      setStatusError('Enter a valid Bangladesh mobile number (e.g. 017XXXXXXXX).');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/auth/send-phone-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: normalized }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setStatusError(
          data.error ||
            'Mobile number verification is not configured on this server yet.'
        );
      }
    } catch {
      setStatusError('Network error while checking SMS OTP service.');
    } finally {
      setSaving(false);
    }
  };

  const handleSendEmailChangeOtp = async () => {
    resetFeedback();
    const clean = draftEmail.trim().toLowerCase();
    if (!isValidGmail(clean)) {
      setStatusError('Enter a valid new @gmail.com address.');
      return;
    }
    if (clean === (profile.email || user.email || '').toLowerCase()) {
      setStatusError('Enter a different Gmail address than your current one.');
      return;
    }
    setEmailOtpBusy(true);
    try {
      const res = await fetch('/api/auth/send-email-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: clean }),
      });
      const data = (await res.json()) as { sent?: boolean; error?: string };
      if (!res.ok || !data.sent) {
        setStatusError(data.error || 'Could not send OTP to the new Gmail address.');
        return;
      }
      setEmailOtpSent(true);
      setStatusSuccess(`A 6-digit OTP was sent to ${clean}.`);
    } catch {
      setStatusError('Network error while sending Gmail OTP.');
    } finally {
      setEmailOtpBusy(false);
    }
  };

  const handleVerifyEmailChangeOtp = async () => {
    resetFeedback();
    const clean = draftEmail.trim().toLowerCase();
    if (!/^\d{6}$/.test(emailOtpInput.trim())) {
      setStatusError('Enter the 6-digit OTP code.');
      return;
    }
    setEmailOtpBusy(true);
    try {
      const res = await fetch('/api/auth/verify-email-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: clean, otp: emailOtpInput.trim() }),
      });
      const data = (await res.json()) as {
        verified?: boolean;
        verificationToken?: string;
        error?: string;
      };
      if (!res.ok || !data.verified || !data.verificationToken) {
        setStatusError(data.error || 'OTP verification failed.');
        return;
      }
      setVerifiedEmailToken(data.verificationToken);
      setVerifiedEmailValue(clean);
      setStatusSuccess('New Gmail verified via OTP. Enter your current password to save the change.');
    } catch {
      setStatusError('Network error while verifying OTP.');
    } finally {
      setEmailOtpBusy(false);
    }
  };

  const handleSaveEmailChange = async () => {
    resetFeedback();
    const clean = draftEmail.trim().toLowerCase();
    if (!verifiedEmailToken || verifiedEmailValue !== clean) {
      setStatusError('Verify the new Gmail address with OTP before saving.');
      return;
    }
    if (!emailPasswordConfirm) {
      setStatusError('Enter your current password to confirm this Gmail change.');
      return;
    }
    setSaving(true);
    try {
      const tokenCheck = await fetch('/api/auth/validate-verification-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: clean, token: verifiedEmailToken }),
      });
      if (!tokenCheck.ok) {
        setStatusError('OTP verification session expired. Verify your new Gmail again.');
        return;
      }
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
    try {
      const compressed = await compressPrivateImage(file, category);
      await setDoc(doc(db, 'customerPrivate', user.uid, 'photos', category), {
        customerId: user.uid,
        category,
        dataUrl: compressed.dataUrl,
        mimeType: compressed.mimeType,
        sizeBytes: compressed.sizeBytes,
        updatedAt: serverTimestamp(),
      });
      const flagKey =
        category === 'profile'
          ? 'hasProfilePhoto'
          : category === 'house'
            ? 'hasHousePhoto'
            : 'hasRoadPhoto';
      await updateDoc(doc(db, 'users', user.uid), {
        [flagKey]: true,
        updatedAt: serverTimestamp(),
      });
      onPhotosChange({ ...privatePhotos, [category]: compressed.dataUrl });
      setPhotoMeta((prev) => ({
        ...prev,
        [category]: `Saved (${formatBytes(compressed.sizeBytes)})`,
      }));
      setProfileState((prev) => (prev ? { ...prev, [flagKey]: true } : prev));
      setStatusSuccess(`${category.charAt(0).toUpperCase() + category.slice(1)} photo replaced and saved privately.`);
      notify('Private photo updated.', 'success');
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to save photograph.');
    } finally {
      setPhotoBusy(null);
    }
  };

  const handleRemovePhoto = async (category: CustomerPhotoCategory) => {
    resetFeedback();
    setPhotoBusy(category);
    try {
      await deleteDoc(doc(db, 'customerPrivate', user.uid, 'photos', category));
      const flagKey =
        category === 'profile'
          ? 'hasProfilePhoto'
          : category === 'house'
            ? 'hasHousePhoto'
            : 'hasRoadPhoto';
      await updateDoc(doc(db, 'users', user.uid), {
        [flagKey]: false,
        updatedAt: serverTimestamp(),
      });
      const next = { ...privatePhotos };
      delete next[category];
      onPhotosChange(next);
      setProfileState((prev) => (prev ? { ...prev, [flagKey]: false } : prev));
      setStatusSuccess(`${category.charAt(0).toUpperCase() + category.slice(1)} photo removed. Upload a replacement to keep your profile complete.`);
      notify('Photo removed.', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `customerPrivate/${user.uid}/photos/${category}`);
    } finally {
      setPhotoBusy(null);
    }
  };

  const photoCards: Array<{ key: CustomerPhotoCategory; title: string; note: string }> = [
    { key: 'profile', title: 'Profile Photograph', note: 'Private to you & Super Admin' },
    { key: 'house', title: 'House / Building Photo', note: 'Shared with assigned rider only' },
    { key: 'road', title: 'Road / Street Photo', note: 'Shared with assigned rider only' },
  ];

  return (
    <div className="space-y-5">
      {/* Header summary */}
      <div className="flex items-center gap-3 pb-4 border-b border-slate-100">
        {privatePhotos.profile ? (
          <img
            src={privatePhotos.profile}
            alt={profile.displayName || 'Customer'}
            className="w-14 h-14 rounded-full object-cover border border-slate-200"
          />
        ) : (
          <div className="w-14 h-14 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center">
            <UserIcon className="w-6 h-6 text-emerald-700" />
          </div>
        )}
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-slate-900 truncate">{profile.displayName}</h2>
          <p className="text-xs font-mono text-slate-600 truncate">{profile.email || user.email}</p>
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

        {/* Mobile Number (requires verification before change) */}
        <div className="p-4 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-slate-500 flex items-center gap-1">
                <Phone className="w-3.5 h-3.5" /> Mobile Number
              </p>
              <p className="text-sm font-mono text-slate-900 mt-0.5">
                {profile.phone || 'Not set'}{' '}
                <span className={`text-[11px] font-sans ${profile.phoneVerified ? 'text-emerald-700' : 'text-amber-700'}`}>
                  ({profile.phoneVerified ? 'Verified' : 'Unverified'})
                </span>
              </p>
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
            <div className="space-y-2 bg-slate-50 border border-slate-200 rounded-lg p-3">
              <p className="text-[11px] text-slate-600">
                Changing your mobile number requires SMS OTP verification of the new number before saving.
              </p>
              {phoneOtpConfigured === false && (
                <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-2">
                  SMS OTP verification is not configured on this server yet. Your existing mobile number cannot be overwritten until an SMS gateway is connected.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <input
                  type="tel"
                  value={draftPhone}
                  onChange={(e) => setDraftPhone(e.target.value)}
                  placeholder="017XXXXXXXX"
                  className="flex-1 min-w-[180px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white"
                />
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleRequestPhoneOtp()}
                  className="px-4 py-2 bg-slate-900 text-white text-xs font-semibold rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Checking...' : 'Send Verification OTP'}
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

        {/* Gmail Address (requires OTP + current password) */}
        <div className="p-4 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-500 flex items-center gap-1">
                <Mail className="w-3.5 h-3.5" /> Gmail Address
              </p>
              <p className="text-sm font-mono text-slate-900 mt-0.5 truncate">
                {profile.email || user.email}{' '}
                <span className={`text-[11px] font-sans ${profile.emailVerified ? 'text-emerald-700' : 'text-amber-700'}`}>
                  ({profile.emailVerified ? 'Verified' : 'Unverified'})
                </span>
              </p>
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
            <div className="space-y-3 bg-slate-50 border border-slate-200 rounded-lg p-3">
              <p className="text-[11px] text-slate-600">
                Enter your new @gmail.com address, verify it with a 6-digit OTP, and confirm your current password.
              </p>
              {emailOtpConfigured === false && (
                <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-2">
                  SMTP mail delivery is not configured yet. Configure SMTP_* variables in your server environment to send Gmail OTP verification codes.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <input
                  type="email"
                  disabled={Boolean(verifiedEmailToken)}
                  value={draftEmail}
                  onChange={(e) => {
                    setDraftEmail(e.target.value);
                    setEmailOtpSent(false);
                    setVerifiedEmailToken('');
                    setVerifiedEmailValue('');
                  }}
                  placeholder="newaddress@gmail.com"
                  className="flex-1 min-w-[200px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                />
                {!verifiedEmailToken && (
                  <button
                    type="button"
                    disabled={emailOtpBusy || !isValidGmail(draftEmail)}
                    onClick={() => void handleSendEmailChangeOtp()}
                    className="px-3.5 py-2 bg-slate-900 text-white text-xs font-semibold rounded-lg hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                  >
                    {emailOtpBusy ? 'Sending...' : emailOtpSent ? 'Resend OTP' : 'Send OTP'}
                  </button>
                )}
              </div>
              {emailOtpSent && !verifiedEmailToken && (
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    maxLength={6}
                    value={emailOtpInput}
                    onChange={(e) => setEmailOtpInput(e.target.value.replace(/\D/g, ''))}
                    placeholder="6-digit OTP"
                    className="w-36 px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg bg-white"
                  />
                  <button
                    type="button"
                    disabled={emailOtpBusy || emailOtpInput.length !== 6}
                    onClick={() => void handleVerifyEmailChangeOtp()}
                    className="px-4 py-1.5 bg-emerald-700 text-white text-xs font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-40 cursor-pointer"
                  >
                    Verify OTP
                  </button>
                </div>
              )}
              {verifiedEmailToken && (
                <input
                  type="password"
                  value={emailPasswordConfirm}
                  onChange={(e) => setEmailPasswordConfirm(e.target.value)}
                  placeholder="Current password to confirm Gmail change"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                />
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={saving || !verifiedEmailToken}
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

        {/* Permanent Delivery Location */}
        <div className="p-4 flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-slate-500 flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5 text-emerald-700" />
              {lang === 'bn' ? 'স্থায়ী ডেলিভারি লোকেশন' : 'Permanent Delivery Location'}
            </p>
            <p className="text-sm text-slate-900 mt-0.5">{locationLabel}</p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Changing location requires confirmation and revalidates your shopping cart and active shops.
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

        {/* Password Change */}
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
      </div>

      {/* Private Photographs Section */}
      <div className="space-y-3 pt-1">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
          <Lock className="w-4 h-4 text-emerald-700" />
          Private Verification Photographs
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {photoCards.map((card) => {
            const src = privatePhotos[card.key];
            const isBusy = photoBusy === card.key;
            return (
              <div key={card.key} className="border border-slate-200 rounded-xl p-3 bg-white space-y-2.5">
                <div className="h-28 rounded-lg overflow-hidden border border-slate-200 bg-slate-50 flex items-center justify-center">
                  {src ? (
                    <img src={src} alt={card.title} className="w-full h-full object-cover" />
                  ) : (
                    <div className="text-center text-[11px] text-slate-400">
                      <Lock className="w-5 h-5 mx-auto mb-1" />
                      No photo uploaded
                    </div>
                  )}
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-900">{card.title}</p>
                  <p className="text-[10px] text-slate-500">{card.note}</p>
                  {photoMeta[card.key] && (
                    <p className="text-[10px] text-emerald-700 font-medium mt-0.5">{photoMeta[card.key]}</p>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <label className="flex-1 text-center px-2.5 py-1.5 text-[11px] font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer">
                    {isBusy ? 'Saving...' : src ? 'Replace' : 'Upload'}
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
          Protected fields (Account ID, Role, Account Status, Verification Status, and Financial Ledger) cannot be modified by customers.
        </div>
      </div>
    </div>
  );
};
