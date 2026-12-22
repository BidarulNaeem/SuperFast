import React, { useEffect, useMemo, useState } from 'react';
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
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
  getPrivatePhotoPath,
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

  // Registration form (no Gmail or Phone OTP verification required)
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

  // Exactly 3 mandatory private location photos (NO face/profile photo)
  const [housePhoto, setHousePhoto] = useState<CompressedPhotoResult | null>(null);
  const [roadSidePhoto1, setRoadSidePhoto1] = useState<CompressedPhotoResult | null>(null);
  const [roadSidePhoto2, setRoadSidePhoto2] = useState<CompressedPhotoResult | null>(null);

  const [uploadProgress, setUploadProgress] = useState<{
    house: number | null;
    road1: number | null;
    road2: number | null;
  }>({ house: null, road1: null, road2: null });

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (user && profile) {
      if (!fullName) setFullName(profile.displayName || user.displayName || '');
      if (!gmail && user.email) setGmail(user.email);
      if (!phone && profile.phone) setPhone(profile.phone);
      if (!address && profile.residentialAddress) setAddress(profile.residentialAddress);
    }
  }, [user, profile, fullName, gmail, phone, address]);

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

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setLoginBusy(true);
    try {
      await signInWithEmailPassword(loginEmail, loginPassword);
      notify('সফলভাবে লগইন হয়েছে।', 'success');
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message.replace(/^Firebase:\s*/i, '')
          : 'লগইন করা যায়নি। আপনার জিমেইল ও পাসওয়ার্ড যাচাই করুন।'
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
      setFormError('আপনার পূর্ণ নাম লিখুন (কমপক্ষে ২ অক্ষর)।');
      return;
    }
    if (!isValidBdPhone(phone) || !normalizedPhone) {
      setFormError('সঠিক বাংলাদেশি মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX বা +88017XXXXXXXX)।');
      return;
    }
    if (!isValidGmail(cleanGmail)) {
      setFormError('একটি সঠিক @gmail.com ঠিকানা দিন।');
      return;
    }
    if (cleanAddr.length < 6) {
      setFormError('আপনার সম্পূর্ণ ঠিকানা লিখুন (বাড়ি, রাস্তা, ফ্ল্যাট, কাছের ল্যান্ডমার্ক)।');
      return;
    }
    const locCheck = resolveLocationChain(locationChain, locations);
    if (!locCheck.valid) {
      setFormError(locCheck.reason || 'অ্যাডমিন কর্তৃক চালু করা একটি সক্রিয় ডেলিভারি লোকেশন নির্বাচন করুন।');
      return;
    }
    if (!locationConfirmed) {
      setFormError('আপনার স্থায়ী ডেলিভারি লোকেশন নিশ্চিতকরণ চেকবক্সে টিক দিন।');
      return;
    }
    if (!isCompletingPendingUser) {
      if (!isValidPassword(password)) {
        setFormError('পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে এবং অক্ষর ও সংখ্যা থাকতে হবে।');
        return;
      }
      if (password !== confirmPassword) {
        setFormError('পাসওয়ার্ড ও নিশ্চিত পাসওয়ার্ড মিলছে না।');
        return;
      }
    }
    if (!housePhoto || !roadSidePhoto1 || !roadSidePhoto2) {
      setFormError(
        'রেজিস্ট্রেশন সম্পন্ন করতে অবশ্যই ৩টি ছবিই আপলোড করুন: বাড়ির ছবি, রাস্তার পাশের ছবি ১, এবং রাস্তার পাশের ছবি ২।'
      );
      return;
    }

    setSubmitting(true);
    setUploadProgress({ house: 10, road1: 10, road2: 10 });
    try {
      let targetUser = user;
      if (!isCompletingPendingUser) {
        targetUser = await registerWithEmailPassword(cleanGmail, password, cleanName);
      }

      if (!targetUser) {
        setFormError('অ্যাকাউন্ট সেশন তৈরি করা যায়নি।');
        setSubmitting(false);
        setUploadProgress({ house: null, road1: null, road2: null });
        return;
      }

      // Duplicate phone check via SHA-256 hash registry (no phone enumeration possible)
      const phoneHash = await hashPhoneNumber(normalizedPhone);
      const phoneRegRef = doc(db, 'phoneRegistry', phoneHash);
      const existingPhoneSnap = await getDoc(phoneRegRef);
      if (existingPhoneSnap.exists() && existingPhoneSnap.data()?.uid !== targetUser.uid) {
        setFormError('এই মোবাইল নম্বরটি ইতিমধ্যে অন্য একটি SuperFast অ্যাকাউন্টে ব্যবহৃত হয়েছে।');
        setSubmitting(false);
        setUploadProgress({ house: null, road1: null, road2: null });
        return;
      }

      // Upload all 3 required private location photos individually with clear progress
      const housePath = getPrivatePhotoPath(targetUser.uid, 'house');
      const road1Path = getPrivatePhotoPath(targetUser.uid, 'road1');
      const road2Path = getPrivatePhotoPath(targetUser.uid, 'road2');

      setUploadProgress({ house: 40, road1: 10, road2: 10 });
      await setDoc(doc(db, 'customerPrivate', targetUser.uid, 'photos', 'house'), {
        customerId: targetUser.uid,
        category: 'house',
        dataUrl: housePhoto.dataUrl,
        mimeType: housePhoto.mimeType,
        sizeBytes: housePhoto.sizeBytes,
        updatedAt: serverTimestamp(),
      });
      setUploadProgress({ house: 100, road1: 45, road2: 10 });

      await setDoc(doc(db, 'customerPrivate', targetUser.uid, 'photos', 'road1'), {
        customerId: targetUser.uid,
        category: 'road1',
        dataUrl: roadSidePhoto1.dataUrl,
        mimeType: roadSidePhoto1.mimeType,
        sizeBytes: roadSidePhoto1.sizeBytes,
        updatedAt: serverTimestamp(),
      });
      setUploadProgress({ house: 100, road1: 100, road2: 50 });

      await setDoc(doc(db, 'customerPrivate', targetUser.uid, 'photos', 'road2'), {
        customerId: targetUser.uid,
        category: 'road2',
        dataUrl: roadSidePhoto2.dataUrl,
        mimeType: roadSidePhoto2.mimeType,
        sizeBytes: roadSidePhoto2.sizeBytes,
        updatedAt: serverTimestamp(),
      });
      setUploadProgress({ house: 100, road1: 100, road2: 100 });

      if (!existingPhoneSnap.exists()) {
        await setDoc(phoneRegRef, {
          uid: targetUser.uid,
          createdAt: serverTimestamp(),
        });
      }

      const locLabel = getLocationLabel(locationChain, locations, 'en');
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
        // Honest contact storage: neither Gmail nor mobile number is falsely marked verified
        emailVerified: false,
        phoneVerified: false,
        housePhotoUrl: housePath,
        roadSidePhoto1Url: road1Path,
        roadSidePhoto2Url: road2Path,
        hasHousePhoto: true,
        hasRoadSidePhoto1: true,
        hasRoadSidePhoto2: true,
        registrationComplete: true,
        ...(isCompletingPendingUser ? {} : { createdAt: serverTimestamp() }),
        updatedAt: serverTimestamp(),
      };

      await setDoc(doc(db, 'users', targetUser.uid), updatedProfile, { merge: true });

      setProfileState(updatedProfile);
      notify(
        lang === 'bn'
          ? 'নিবন্ধন সম্পন্ন হয়েছে! আপনার স্থায়ী লোকেশন ও ৩টি ছবি সংরক্ষিত হয়েছে।'
          : 'Registration complete! Your permanent delivery location and 3 photos are saved.',
        'success'
      );
      onCompleted(locationChain);
    } catch (err) {
      setUploadProgress({ house: null, road1: null, road2: null });
      if (err instanceof Error && err.message.includes('email-already-in-use')) {
        setFormError('এই জিমেইল ঠিকানাটি ইতিমধ্যে নিবন্ধিত আছে। লগইন ট্যাবে গিয়ে সাইন ইন করুন।');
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
              ? 'নিবন্ধনের সময় আপনার স্থায়ী ডেলিভারি লোকেশন ও বাড়ি/রাস্তার ৩টি গোপন ছবি আপলোড করুন। কোনো OTP যাচাইকরণের প্রয়োজন নেই।'
              : 'Enter your contact details, set your permanent delivery location, and upload your House Photo and 2 Road Side photos. No OTP required.'}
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
              1. ব্যক্তিগত ও যোগাযোগের তথ্য (Personal &amp; Contact Information)
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  পূর্ণ নাম (Full Name) *
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="আপনার পূর্ণ নাম লিখুন"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  মোবাইল নম্বর (Mobile Number) *
                </label>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="017XXXXXXXX"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  জিমেইল ঠিকানা (Gmail Address) *
                </label>
                <input
                  type="email"
                  required
                  disabled={isCompletingPendingUser}
                  value={gmail}
                  onChange={(e) => setGmail(e.target.value)}
                  placeholder="example@gmail.com"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-100"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  আপনার দেওয়া যোগাযোগের তথ্য হিসেবে সংরক্ষিত থাকবে।
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  সম্পূর্ণ ঠিকানা (Complete Residential Address) *
                </label>
                <input
                  type="text"
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="বাড়ি নং, রোড নং, তলা, কাছের ল্যান্ডমার্ক"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {!isCompletingPendingUser && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    পাসওয়ার্ড (Password — কমপক্ষে ৮ অক্ষর, অক্ষর ও সংখ্যা) *
                  </label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="একটি শক্তিশালী পাসওয়ার্ড দিন"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    পাসওয়ার্ড নিশ্চিত করুন (Confirm Password) *
                  </label>
                  <input
                    type="password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="পাসওয়ার্ডটি পুনরায় লিখুন"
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
              2. স্থায়ী ডেলিভারি লোকেশন (Permanent Delivery Location)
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
                  আমি <strong>{selectedLocationLabel}</strong>-কে আমার স্থায়ী ডেলিভারি লোকেশন হিসেবে নিশ্চিত করছি। এটি আমার অ্যাকাউন্টে সংরক্ষিত থাকবে এবং শুধুমাত্র অ্যাকাউন্ট সেটিংস থেকে পরিবর্তন করা যাবে।
                </span>
              </label>
            )}
          </section>

          {/* 3. Required 3 Private Location Photos (NO face/profile photo) */}
          <section className="space-y-3">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-2">
              <Lock className="w-4 h-4 text-emerald-700" />
              3. ডেলিভারির জন্য বাধ্যতামূলক ৩টি গোপন ছবি (Mandatory Location Photos)
            </h2>
            <p className="text-xs text-slate-600">
              সবগুলো ছবি গোপনে সংরক্ষিত থাকবে। শুধুমাত্র আপনি, Super Admin, এবং আপনার অর্ডারে নির্ধারিত (assigned) ডেলিভারি রাইডার এই ছবিগুলো দেখতে পারবেন। অর্ডার অন্য রাইডারকে দেওয়া হলে আগের রাইডারের অ্যাক্সেস সাথে সাথে বন্ধ হয়ে যাবে।
            </p>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <PrivatePhotoUpload
                category="house"
                label="বাড়ির ছবি (House Photo)"
                helperText="আপনার বাড়ি বা ভবনের স্পষ্ট সামনের ছবি।"
                value={housePhoto}
                progressPercent={uploadProgress.house}
                onChange={setHousePhoto}
              />
              <PrivatePhotoUpload
                category="road1"
                label="রাস্তার পাশের ছবি ১ (Road Side Photo 1)"
                helperText="আপনার বাড়ির সামনের রাস্তার এক পাশের স্পষ্ট ছবি।"
                value={roadSidePhoto1}
                progressPercent={uploadProgress.road1}
                onChange={setRoadSidePhoto1}
              />
              <PrivatePhotoUpload
                category="road2"
                label="রাস্তার পাশের ছবি ২ (Road Side Photo 2)"
                helperText="আপনার বাড়ির সামনের রাস্তার বিপরীত পাশের স্পষ্ট ছবি।"
                value={roadSidePhoto2}
                progressPercent={uploadProgress.road2}
                onChange={setRoadSidePhoto2}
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
                ? 'ছবি আপলোড ও অ্যাকাউন্ট তৈরি হচ্ছে...'
                : 'অ্যাকাউন্ট সক্রিয় ও নিবন্ধন সম্পন্ন করুন'}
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
