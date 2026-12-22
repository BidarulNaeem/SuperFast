import React, { useEffect, useMemo, useState } from 'react';
import {
  doc,
  getDoc,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  MailCheck,
  MapPin,
  ShieldCheck,
} from 'lucide-react';
import {
  AppLang,
  LocationNode,
  SelectedLocationChain,
  UserProfile,
} from '../../types';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getLocationLabel, resolveLocationChain } from '../../lib/locations';
import {
  CompressedPhotoResult,
  hashPhoneNumber,
  isValidBdPhone,
  isValidGmail,
  isValidPassword,
  normalizeBdPhone,
} from '../../lib/photos';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../Toast';
import { SearchableLocationSelect } from '../SearchableLocationSelect';
import { PrivatePhotoUpload } from './PrivatePhotoUpload';

interface CustomerAuthOnboardingProps {
  lang: AppLang;
  locations: LocationNode[];
  locationsLoading: boolean;
  onCompleted: (chain: SelectedLocationChain) => void;
  onOpenAdminPortal?: () => void;
}

const EMPTY_CHAIN: SelectedLocationChain = {
  districtId: '',
  upazilaId: '',
  unionVillageId: '',
  neighborhoodId: '',
};

export const CustomerAuthOnboarding: React.FC<CustomerAuthOnboardingProps> = ({
  lang,
  locations,
  locationsLoading,
  onCompleted,
  onOpenAdminPortal,
}) => {
  const {
    user,
    profile,
    signInWithEmailPassword,
    registerWithEmailPassword,
    setProfileState,
    signOut,
  } = useAuth();
  const { notify } = useToast();

  const isCompletingPendingUser = Boolean(
    user && profile && profile.role === 'customer' && !profile.registrationComplete
  );

  const [mode, setMode] = useState<'register' | 'signin'>('register');

  // Sign-in form
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);

  // Registration form
  const [fullName, setFullName] = useState(profile?.displayName || user?.displayName || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [gmail, setGmail] = useState(user?.email || '');
  const [address, setAddress] = useState(profile?.residentialAddress || '');
  const [locationChain, setLocationChain] = useState<SelectedLocationChain>(
    profile?.selectedLocation || EMPTY_CHAIN
  );
  const [locationConfirmed, setLocationConfirmed] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Server-side Gmail OTP state
  const [emailOtpConfigured, setEmailOtpConfigured] = useState<boolean | null>(null);
  const [otpSent, setOtpSent] = useState(false);
  const [otpInput, setOtpInput] = useState('');
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [otpVerifiedToken, setOtpVerifiedToken] = useState('');
  const [otpVerifiedEmail, setOtpVerifiedEmail] = useState('');

  // Required 3 private photographs
  const [profilePhoto, setProfilePhoto] = useState<CompressedPhotoResult | null>(null);
  const [housePhoto, setHousePhoto] = useState<CompressedPhotoResult | null>(null);
  const [roadPhoto, setRoadPhoto] = useState<CompressedPhotoResult | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    let active = true;
    fetch('/api/auth/capabilities')
      .then((r) => r.json())
      .then((data: { emailOtpConfigured?: boolean }) => {
        if (active) setEmailOtpConfigured(Boolean(data.emailOtpConfigured));
      })
      .catch(() => {
        if (active) setEmailOtpConfigured(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (user && profile) {
      if (!fullName) setFullName(profile.displayName || user.displayName || '');
      if (!gmail && user.email) setGmail(user.email);
      if (!phone && profile.phone) setPhone(profile.phone);
      if (!address && profile.residentialAddress) setAddress(profile.residentialAddress);
    }
  }, [user, profile, fullName, gmail, phone, address]);

  const emailOtpVerified =
    Boolean(otpVerifiedToken) && otpVerifiedEmail === gmail.trim().toLowerCase();

  const locationCheck = useMemo(() => {
    if (!locationChain.neighborhoodId) return null;
    return resolveLocationChain(locationChain, locations);
  }, [locationChain, locations]);

  const selectedLocationLabel = useMemo(
    () => (locationCheck?.valid ? getLocationLabel(locationChain, locations, lang) : ''),
    [locationCheck, locationChain, locations, lang]
  );

  // If user is suspended, show clean locked message
  if (user && profile && profile.status === 'suspended') {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center space-y-4">
        <AlertTriangle className="w-10 h-10 text-red-600 mx-auto" />
        <h1 className="font-display text-2xl font-bold text-slate-900">Account Suspended</h1>
        <p className="text-sm text-slate-600">
          Your customer account ({user.email}) is currently suspended by the Super Admin. Contact support for assistance.
        </p>
        <button
          type="button"
          onClick={() => void signOut()}
          className="px-5 py-2.5 bg-slate-900 text-white text-sm font-medium rounded-lg cursor-pointer"
        >
          Sign out
        </button>
      </div>
    );
  }

  const handleSendOtp = async () => {
    const clean = gmail.trim().toLowerCase();
    if (!isValidGmail(clean)) {
      setFormError('Enter a valid @gmail.com address before requesting an OTP.');
      return;
    }
    setOtpSending(true);
    setFormError('');
    try {
      const res = await fetch('/api/auth/send-email-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: clean }),
      });
      const data = (await res.json()) as { sent?: boolean; error?: string };
      if (!res.ok || !data.sent) {
        setFormError(data.error || 'Could not send Gmail OTP.');
        return;
      }
      setOtpSent(true);
      notify(`A 6-digit verification OTP has been sent to ${clean}.`, 'success');
    } catch {
      setFormError('Network error while requesting Gmail OTP.');
    } finally {
      setOtpSending(false);
    }
  };

  const handleVerifyOtp = async () => {
    const clean = gmail.trim().toLowerCase();
    if (!/^\d{6}$/.test(otpInput.trim())) {
      setFormError('Enter the 6-digit OTP code.');
      return;
    }
    setOtpVerifying(true);
    setFormError('');
    try {
      const res = await fetch('/api/auth/verify-email-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: clean, otp: otpInput.trim() }),
      });
      const data = (await res.json()) as {
        verified?: boolean;
        verificationToken?: string;
        error?: string;
      };
      if (!res.ok || !data.verified || !data.verificationToken) {
        setFormError(data.error || 'OTP verification failed.');
        return;
      }
      setOtpVerifiedToken(data.verificationToken);
      setOtpVerifiedEmail(clean);
      notify('Gmail address verified successfully.', 'success');
    } catch {
      setFormError('Network error while verifying OTP.');
    } finally {
      setOtpVerifying(false);
    }
  };

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setLoginBusy(true);
    try {
      await signInWithEmailPassword(loginEmail, loginPassword);
      notify('Signed in successfully.', 'success');
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message.replace(/^Firebase:\s*/i, '')
          : 'Unable to sign in. Check your Gmail and password.'
      );
    } finally {
      setLoginBusy(false);
    }
  };

  const handleRegistrationSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const cleanName = fullName.trim();
    const cleanGmail = gmail.trim().toLowerCase();
    const cleanAddr = address.trim();
    const normalizedPhone = normalizeBdPhone(phone);

    if (cleanName.length < 2) {
      setFormError('Enter your full name (at least 2 characters).');
      return;
    }
    if (!isValidBdPhone(phone) || !normalizedPhone) {
      setFormError('Enter a valid Bangladesh mobile number (e.g. 017XXXXXXXX or +88017XXXXXXXX).');
      return;
    }
    if (!isValidGmail(cleanGmail)) {
      setFormError('A valid @gmail.com address is required.');
      return;
    }
    if (cleanAddr.length < 6) {
      setFormError('Enter your complete residential address (house, road, landmark, flat).');
      return;
    }
    const locCheck = resolveLocationChain(locationChain, locations);
    if (!locCheck.valid) {
      setFormError(locCheck.reason || 'Select a valid active District → Upazila → Village/Union → Neighborhood/Mohalla.');
      return;
    }
    if (!locationConfirmed) {
      setFormError('Please confirm your permanent delivery location checkbox before activating your account.');
      return;
    }
    if (!isCompletingPendingUser) {
      if (!isValidPassword(password)) {
        setFormError('Password must be at least 8 characters and include letters and numbers.');
        return;
      }
      if (password !== confirmPassword) {
        setFormError('Password and Confirm Password do not match.');
        return;
      }
    }
    if (!emailOtpVerified) {
      setFormError('Verify your Gmail address with the 6-digit OTP before activating your account.');
      return;
    }

    if (!profilePhoto || !housePhoto || !roadPhoto) {
      setFormError('Upload all three required photographs: Profile Photo, House/Building Photo, and Road/Street Photo.');
      return;
    }

    setSubmitting(true);
    try {
      // Double-check signed verification token with backend right before creating/activating account
      const tokenCheck = await fetch('/api/auth/validate-verification-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanGmail, token: otpVerifiedToken }),
      });
      if (!tokenCheck.ok) {
        setFormError('Gmail OTP verification session expired. Please verify your Gmail again.');
        setSubmitting(false);
        return;
      }

      let targetUser = user;
      if (!isCompletingPendingUser) {
        targetUser = await registerWithEmailPassword(cleanGmail, password, cleanName);
      }

      if (!targetUser) {
        setFormError('Authentication session could not be created.');
        setSubmitting(false);
        return;
      }

      // Enforce duplicate phone prevention using SHA-256 hash (no phone enumeration possible)
      const phoneHash = await hashPhoneNumber(normalizedPhone);
      const phoneRegRef = doc(db, 'phoneRegistry', phoneHash);
      const existingPhoneSnap = await getDoc(phoneRegRef);
      if (existingPhoneSnap.exists() && existingPhoneSnap.data()?.uid !== targetUser.uid) {
        setFormError('This mobile phone number is already registered to another SuperFast account.');
        setSubmitting(false);
        return;
      }

      const locLabel = getLocationLabel(locationChain, locations, 'en');
      const batch = writeBatch(db);

      // Store 3 required private photos inside owner+Admin-only vault (never public URLs)
      batch.set(doc(db, 'customerPrivate', targetUser.uid, 'photos', 'profile'), {
        customerId: targetUser.uid,
        category: 'profile',
        dataUrl: profilePhoto.dataUrl,
        mimeType: profilePhoto.mimeType,
        sizeBytes: profilePhoto.sizeBytes,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'customerPrivate', targetUser.uid, 'photos', 'house'), {
        customerId: targetUser.uid,
        category: 'house',
        dataUrl: housePhoto.dataUrl,
        mimeType: housePhoto.mimeType,
        sizeBytes: housePhoto.sizeBytes,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'customerPrivate', targetUser.uid, 'photos', 'road'), {
        customerId: targetUser.uid,
        category: 'road',
        dataUrl: roadPhoto.dataUrl,
        mimeType: roadPhoto.mimeType,
        sizeBytes: roadPhoto.sizeBytes,
        updatedAt: serverTimestamp(),
      });

      if (!existingPhoneSnap.exists()) {
        batch.set(phoneRegRef, {
          uid: targetUser.uid,
          createdAt: serverTimestamp(),
        });
      }

      const updatedProfile: UserProfile = {
        uid: targetUser.uid,
        displayName: cleanName.slice(0, 120),
        email: (targetUser.email || cleanGmail).slice(0, 200),
        phone: normalizedPhone,
        normalizedPhone,
        photoURL: '',
        role: 'customer',
        language: lang,
        status: 'active',
        residentialAddress: cleanAddr.slice(0, 300),
        selectedLocation: locationChain,
        locationLabel: locLabel.slice(0, 200),
        locationConfirmedAt: serverTimestamp(),
        emailVerified: true,
        phoneVerified: false, // Honest: no SMS gateway configured
        hasProfilePhoto: true,
        hasHousePhoto: true,
        hasRoadPhoto: true,
        registrationComplete: true,
        ...(isCompletingPendingUser ? {} : { createdAt: serverTimestamp() }),
        updatedAt: serverTimestamp(),
      };

      batch.set(doc(db, 'users', targetUser.uid), updatedProfile, { merge: true });
      await batch.commit();

      setProfileState(updatedProfile);
      notify(
        lang === 'bn'
          ? 'নিবন্ধন সম্পন্ন হয়েছে! আপনার স্থায়ী ডেলিভারি লোকেশন সংরক্ষিত হয়েছে।'
          : 'Registration complete! Your permanent delivery location is saved.',
        'success'
      );
      onCompleted(locationChain);
    } catch (err) {
      if (err instanceof Error && err.message.includes('email-already-in-use')) {
        setFormError('This Gmail address is already registered. Switch to Sign In instead.');
      } else {
        handleFirestoreError(err, OperationType.WRITE, `customer-registration/${user?.uid || 'new'}`);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 lg:py-12">
      <div className="mb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-emerald-800 mb-1.5">
            {lang === 'bn' ? 'সুপারফাস্ট গ্রাহক নিবন্ধন' : 'SuperFast Customer Access'}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900">
            {isCompletingPendingUser
              ? lang === 'bn'
                ? 'আপনার গ্রাহক নিবন্ধন সম্পন্ন করুন'
                : 'Complete your customer registration'
              : mode === 'register'
                ? lang === 'bn'
                  ? 'নতুন গ্রাহক অ্যাকাউন্ট তৈরি করুন'
                  : 'Create your customer account'
                : lang === 'bn'
                  ? 'আপনার অ্যাকাউন্টে লগইন করুন'
                  : 'Sign in to your account'}
          </h1>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            {lang === 'bn'
              ? 'নিবন্ধনের সময় স্থায়ী ডেলিভারি লোকেশন ও ৩টি গোপন ছবি জমা দিন। এই লোকেশনটি আপনার অ্যাকাউন্টে স্থায়ীভাবে সংরক্ষিত থাকবে।'
              : 'Set your permanent delivery location and upload 3 private verification photos. Your saved location stays locked to your account across devices.'}
          </p>
        </div>

        {!isCompletingPendingUser && (
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setFormError('');
              }}
              className={`px-4 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                mode === 'register' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Register
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                setFormError('');
              }}
              className={`px-4 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                mode === 'signin' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Sign In
            </button>
          </div>
        )}
      </div>

      {!isCompletingPendingUser && mode === 'signin' ? (
        <div className="max-w-md border border-slate-200 rounded-xl p-6 bg-white space-y-5 shadow-xs">
          <form onSubmit={handleSignInSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Gmail Address</label>
              <input
                type="email"
                required
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="you@gmail.com"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Password</label>
              <input
                type="password"
                required
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="Your password"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            {formError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {formError}
              </p>
            )}

            <button
              type="submit"
              disabled={loginBusy}
              className="w-full py-2.5 bg-emerald-700 text-white text-sm font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
            >
              {loginBusy ? 'Signing in...' : 'Sign In with Gmail & Password'}
            </button>
          </form>

          {onOpenAdminPortal && (
            <button
              type="button"
              onClick={onOpenAdminPortal}
              className="w-full text-xs text-slate-500 hover:text-slate-900 hover:underline cursor-pointer"
            >
              Super Admin portal
            </button>
          )}
        </div>
      ) : (
        <form
          onSubmit={handleRegistrationSubmit}
          className="border border-slate-200 rounded-xl p-5 sm:p-7 bg-white space-y-7 shadow-xs"
        >

          {/* 1. Identity & Contact */}
          <section className="space-y-4">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-2">
              <ShieldCheck className="w-4 h-4 text-emerald-700" />
              1. Personal Details &amp; Gmail Verification
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Enter your full name"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Mobile Phone Number (Bangladesh) *
                </label>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="017XXXXXXXX"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
                <p className="text-[11px] text-amber-700 mt-1">
                  Phone SMS OTP verification is not configured on this server — stored as unverified.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Gmail Address *</label>
                <div className="flex gap-2">
                  <input
                    type="email"
                    required
                    disabled={isCompletingPendingUser || emailOtpVerified}
                    value={gmail}
                    onChange={(e) => {
                      setGmail(e.target.value);
                      setOtpVerifiedToken('');
                      setOtpVerifiedEmail('');
                      setOtpSent(false);
                    }}
                    placeholder="example@gmail.com"
                    className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-100"
                  />
                  {!emailOtpVerified && (
                    <button
                      type="button"
                      disabled={otpSending || !isValidGmail(gmail)}
                      onClick={() => void handleSendOtp()}
                      className="px-3.5 py-2 bg-slate-900 text-white text-xs font-semibold rounded-lg hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                    >
                      {otpSending ? 'Sending...' : otpSent ? 'Resend OTP' : 'Send OTP'}
                    </button>
                  )}
                </div>

                {emailOtpVerified ? (
                  <p className="text-[11px] text-emerald-700 font-medium mt-1 flex items-center gap-1">
                    <MailCheck className="w-3.5 h-3.5" />
                    Gmail OTP verified
                  </p>
                ) : emailOtpConfigured === false ? (
                  <p className="text-[11px] text-amber-700 mt-1">
                    SMTP mail settings are not configured yet. Configure SMTP_HOST, SMTP_USER, and SMTP_PASS in server settings to send Gmail OTP codes.
                  </p>
                ) : null}

                {otpSent && !emailOtpVerified && (
                  <div className="flex gap-2 mt-2">
                    <input
                      type="text"
                      maxLength={6}
                      value={otpInput}
                      onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ''))}
                      placeholder="6-digit OTP"
                      className="w-36 px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      disabled={otpVerifying || otpInput.length !== 6}
                      onClick={() => void handleVerifyOtp()}
                      className="px-4 py-1.5 bg-emerald-700 text-white text-xs font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-40 cursor-pointer"
                    >
                      {otpVerifying ? 'Checking...' : 'Verify OTP'}
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Complete Residential Address *
                </label>
                <input
                  type="text"
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="House #, road #, floor, nearby landmark"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {!isCompletingPendingUser && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Password (min 8 chars, letters &amp; numbers) *
                  </label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Create a strong password"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Confirm Password *
                  </label>
                  <input
                    type="password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter your password"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            )}
          </section>

          {/* 2. Permanent Delivery Location */}
          <section className="space-y-3">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-2">
              <MapPin className="w-4 h-4 text-emerald-700" />
              2. Permanent Delivery Location (Admin-Activated Areas Only)
            </h2>

            <SearchableLocationSelect
              lang={lang}
              locations={locations}
              value={locationChain}
              onChange={(next) => {
                setLocationChain(next);
                setLocationConfirmed(false);
              }}
              activeOnly
              loading={locationsLoading}
            />

            {selectedLocationLabel && (
              <label className="flex items-start gap-2.5 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={locationConfirmed}
                  onChange={(e) => setLocationConfirmed(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I confirm <strong>{selectedLocationLabel}</strong> as my permanent delivery location. I understand it stays saved to my account and can only be changed intentionally from Account Settings.
                </span>
              </label>
            )}
          </section>

          {/* 3. Required Private Customer Photographs */}
          <section className="space-y-3">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-2">
              <Lock className="w-4 h-4 text-emerald-700" />
              3. Required Private Verification Photographs (All 3 Mandatory)
            </h2>
            <p className="text-xs text-slate-600">
              All photos are stored privately inside Firestore without public links. Your profile photo is visible only to you and Super Admin. Your house and road photos are shared exclusively with your currently assigned delivery rider after order acceptance and revoked immediately if reassigned.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <PrivatePhotoUpload
                category="profile"
                label="Customer Profile Photo"
                helperText="Clear face photo (private to you & Admin)."
                value={profilePhoto}
                onChange={setProfilePhoto}
              />
              <PrivatePhotoUpload
                category="house"
                label="House / Building Photo"
                helperText="Helps the assigned rider recognize your gate or building."
                value={housePhoto}
                onChange={setHousePhoto}
              />
              <PrivatePhotoUpload
                category="road"
                label="Road / Street Photo"
                helperText="Shows the approach road or landmark outside your house."
                value={roadPhoto}
                onChange={setRoadPhoto}
              />
            </div>
          </section>

          {formError && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-3">
              {formError}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-100">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-6 py-3 bg-emerald-700 text-white text-sm font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              {submitting
                ? 'Saving account & private photos...'
                : 'Confirm Location & Activate Customer Account'}
            </button>

            {isCompletingPendingUser ? (
              <button
                type="button"
                onClick={() => void signOut()}
                className="text-xs text-slate-600 hover:underline cursor-pointer"
              >
                Use a different account
              </button>
            ) : (
              onOpenAdminPortal && (
                <button
                  type="button"
                  onClick={onOpenAdminPortal}
                  className="text-xs text-slate-500 hover:text-slate-900 hover:underline cursor-pointer"
                >
                  Super Admin portal
                </button>
              )
            )}
          </div>
        </form>
      )}
    </div>
  );
};
