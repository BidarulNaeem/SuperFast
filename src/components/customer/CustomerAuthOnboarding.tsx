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
import { customerDb as db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getLocationLabel, resolveLocationChain } from '../../lib/locations';
import {
  CompressedPhotoResult,
  customerPinToAuthPassword,
  formatCustomerContact,
  getPrivatePhotoPath,
  hashPhoneNumber,
  isValidBdPhone,
  normalizeBdPhone,
  phoneOnlyAuthSecret,
  phoneToAuthEmail,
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

  // Phone-only sign-in form (NO password or PIN required)
  const [loginPhone, setLoginPhone] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  // Hidden legacy fallback ONLY shown if an old PIN/password account tries to sign in
  const [showLegacyPinFallback, setShowLegacyPinFallback] = useState(false);
  const [legacyPin, setLegacyPin] = useState('');

  // Registration form (Phone number only + 2 Road Side photos — NO password/PIN, NO house photo)
  const [fullName, setFullName] = useState(profile?.displayName || user?.displayName || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [address, setAddress] = useState(profile?.residentialAddress || '');
  const [locationChain, setLocationChain] = useState<SelectedLocationChain>(
    profile?.selectedLocation || EMPTY_CHAIN
  );
  const [locationConfirmed, setLocationConfirmed] = useState(false);

  // Exactly 2 mandatory private road side location photos (NO house photo, NO face photo)
  const [roadSidePhoto1, setRoadSidePhoto1] = useState<CompressedPhotoResult | null>(null);
  const [roadSidePhoto2, setRoadSidePhoto2] = useState<CompressedPhotoResult | null>(null);

  const [uploadProgress, setUploadProgress] = useState<{
    road1: number | null;
    road2: number | null;
  }>({ road1: null, road2: null });

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (user && profile) {
      if (!fullName) setFullName(profile.displayName || user.displayName || '');
      if (!phone && profile.phone) setPhone(profile.phone);
      if (!address && profile.residentialAddress) setAddress(profile.residentialAddress);
    }
  }, [user, profile, fullName, phone, address]);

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
          Your customer account ({formatCustomerContact(user.email, profile.phone) || 'this account'}) is currently suspended by the Super Admin. Contact support for assistance.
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
    const normalizedPhone = normalizeBdPhone(loginPhone);
    if (!normalizedPhone) {
      setFormError('সঠিক বাংলাদেশি মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX)।');
      return;
    }
    setLoginBusy(true);
    try {
      const secret =
        showLegacyPinFallback && legacyPin.trim()
          ? customerPinToAuthPassword(legacyPin)
          : phoneOnlyAuthSecret(normalizedPhone);
      await signInWithEmailPassword(phoneToAuthEmail(normalizedPhone), secret);
      notify('সফলভাবে লগইন হয়েছে।', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (
        msg.includes('কারিগরি ত্রুটি') ||
        msg.includes('দুপুর ২টার') ||
        msg.includes('Quota') ||
        msg.includes('quota')
      ) {
        setFormError(msg);
      } else {
        setShowLegacyPinFallback(true);
        setFormError(
          showLegacyPinFallback && legacyPin.trim()
            ? 'লগইন করা যায়নি। মোবাইল নম্বর অথবা পুরনো পিন/পাসওয়ার্ড যাচাই করুন।'
            : 'এই নম্বরে সরাসরি প্রবেশ করা যায়নি। নতুন কাস্টমার হলে "নতুন অ্যাকাউন্ট" ট্যাবে যান, অথবা পুরনো পিন দিয়ে তৈরি করা অ্যাকাউন্ট হলে নিচে পিন লিখুন।'
        );
      }
    } finally {
      setLoginBusy(false);
    }
  };

  const handleRegistrationSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const cleanName = fullName.trim();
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
    if (!roadSidePhoto1 || !roadSidePhoto2) {
      setFormError(
        'রেজিস্ট্রেশন সম্পন্ন করতে অবশ্যই রাস্তার ২টি ছবিই আপলোড করুন: রাস্তার পাশের ছবি ১ এবং রাস্তার পাশের ছবি ২।'
      );
      return;
    }

    setSubmitting(true);
    setUploadProgress({ road1: 15, road2: 15 });
    try {
      const authEmail = phoneToAuthEmail(normalizedPhone);
      const authSecret = phoneOnlyAuthSecret(normalizedPhone);
      let targetUser = user;
      if (!isCompletingPendingUser) {
        try {
          targetUser = await registerWithEmailPassword(authEmail, authSecret, cleanName);
        } catch (regErr) {
          if (regErr instanceof Error && regErr.message.includes('email-already-in-use')) {
            // Returning phone-only customer: sign them right in seamlessly
            try {
              await signInWithEmailPassword(authEmail, authSecret);
              notify('আপনার আগের অ্যাকাউন্টে লগইন হয়েছে।', 'success');
              return;
            } catch {
              setMode('signin');
              setLoginPhone(phone);
              setShowLegacyPinFallback(true);
              setFormError('এই মোবাইল নম্বরটি ইতিমধ্যে নিবন্ধিত আছে। লগইন ট্যাবে গিয়ে প্রবেশ করুন।');
              return;
            }
          }
          throw regErr;
        }
      }

      if (!targetUser) {
        setFormError('অ্যাকাউন্ট সেশন তৈরি করা যায়নি।');
        setSubmitting(false);
        setUploadProgress({ road1: null, road2: null });
        return;
      }

      // Duplicate phone check via SHA-256 hash registry
      const phoneHash = await hashPhoneNumber(normalizedPhone);
      const phoneRegRef = doc(db, 'phoneRegistry', phoneHash);
      const existingPhoneSnap = await getDoc(phoneRegRef);
      if (existingPhoneSnap.exists() && existingPhoneSnap.data()?.uid !== targetUser.uid) {
        setFormError('এই মোবাইল নম্বরটি ইতিমধ্যে অন্য একটি SuperFast অ্যাকাউন্টে ব্যবহৃত হয়েছে।');
        setSubmitting(false);
        setUploadProgress({ road1: null, road2: null });
        return;
      }

      // Upload the 2 required private road side photos
      const road1Path = getPrivatePhotoPath(targetUser.uid, 'road1');
      const road2Path = getPrivatePhotoPath(targetUser.uid, 'road2');

      setUploadProgress({ road1: 50, road2: 15 });
      await setDoc(doc(db, 'customerPrivate', targetUser.uid, 'photos', 'road1'), {
        customerId: targetUser.uid,
        category: 'road1',
        dataUrl: roadSidePhoto1.dataUrl,
        mimeType: roadSidePhoto1.mimeType,
        sizeBytes: roadSidePhoto1.sizeBytes,
        updatedAt: serverTimestamp(),
      });
      setUploadProgress({ road1: 100, road2: 55 });

      await setDoc(doc(db, 'customerPrivate', targetUser.uid, 'photos', 'road2'), {
        customerId: targetUser.uid,
        category: 'road2',
        dataUrl: roadSidePhoto2.dataUrl,
        mimeType: roadSidePhoto2.mimeType,
        sizeBytes: roadSidePhoto2.sizeBytes,
        updatedAt: serverTimestamp(),
      });
      setUploadProgress({ road1: 100, road2: 100 });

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
        email: (targetUser.email || authEmail).slice(0, 200),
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
        emailVerified: false,
        phoneVerified: false,
        housePhotoUrl: '',
        roadSidePhoto1Url: road1Path,
        roadSidePhoto2Url: road2Path,
        hasHousePhoto: false,
        hasRoadSidePhoto1: true,
        hasRoadSidePhoto2: true,
        registrationComplete: true,
        ...(isCompletingPendingUser ? {} : { createdAt: serverTimestamp() }),
        updatedAt: serverTimestamp(),
      };

      await setDoc(doc(db, 'users', targetUser.uid), updatedProfile, { merge: true });

      // Cache road photos locally right away to avoid re-reading them from Firestore
      try {
        localStorage.setItem(
          `superfast_cust_photos_v2_${targetUser.uid}`,
          JSON.stringify({
            ts: Date.now(),
            road1: roadSidePhoto1.dataUrl,
            road2: roadSidePhoto2.dataUrl,
          })
        );
      } catch {
        // Ignore quota error
      }

      setProfileState(updatedProfile);
      notify(
        lang === 'bn'
          ? 'নিবন্ধন সম্পন্ন হয়েছে! আপনার লোকেশন ও রাস্তার ২টি ছবি সংরক্ষিত হয়েছে।'
          : 'Registration complete! Your delivery location and 2 road photos are saved.',
        'success'
      );
      onCompleted(locationChain);
    } catch (err) {
      setUploadProgress({ road1: null, road2: null });
      handleFirestoreError(err, OperationType.WRITE, `customer-registration/${user?.uid || 'new'}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 lg:py-12">
      <div className="mb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-emerald-800 mb-1.5">
            {lang === 'bn' ? 'সুপারফাস্ট গ্রাহক প্রবেশ' : 'SuperFast Customer Access'}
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
                  ? 'ফোন নম্বর দিয়ে প্রবেশ করুন'
                  : 'Sign in with phone number'}
          </h1>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            {lang === 'bn'
              ? 'কোনো পাসওয়ার্ড বা পিন লাগবে না—শুধু মোবাইল নম্বর দিলেই হবে। নিবন্ধনের সময় রাস্তার ২টি ছবি আপলোড করুন।'
              : 'No password or PIN required—just enter your mobile number. Upload 2 road side photos to register.'}
          </p>
        </div>

        {!isCompletingPendingUser && (
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setFormError('');
                setShowLegacyPinFallback(false);
              }}
              className={`px-4 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                mode === 'register' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {lang === 'bn' ? 'নতুন অ্যাকাউন্ট' : 'Register'}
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
              {lang === 'bn' ? 'লগইন' : 'Sign In'}
            </button>
          </div>
        )}
      </div>

      {!isCompletingPendingUser && mode === 'signin' ? (
        <div className="max-w-md border border-slate-200 rounded-xl p-6 bg-white space-y-5 shadow-xs">
          <form onSubmit={handleSignInSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                মোবাইল নম্বর (Mobile Number)
              </label>
              <input
                type="tel"
                required
                value={loginPhone}
                onChange={(e) => setLoginPhone(e.target.value)}
                placeholder="017XXXXXXXX"
                className="w-full px-3 py-2.5 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>

            {showLegacyPinFallback && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  পুরনো অ্যাকাউন্টের পিন / পাসওয়ার্ড (ঐচ্ছিক)
                </label>
                <input
                  type="password"
                  value={legacyPin}
                  onChange={(e) => setLegacyPin(e.target.value)}
                  placeholder="আগের ৪ ডিজিট পিন থাকলে দিন"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
            )}

            {formError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 whitespace-pre-line">
                {formError}
              </p>
            )}

            <button
              type="submit"
              disabled={loginBusy}
              className="w-full py-2.5 bg-emerald-700 text-white text-sm font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
            >
              {loginBusy ? 'প্রবেশ হচ্ছে...' : 'প্রবেশ করুন'}
            </button>
          </form>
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

            <p className="text-[11px] text-emerald-800">
              পাসওয়ার্ড বা পিন লাগবে না—শুধু মোবাইল নম্বর দিলেই আপনার অ্যাকাউন্ট তৈরি ও লগইন হবে।
            </p>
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

          {/* 3. Required 2 Private Road Side Photos (NO house photo) */}
          <section className="space-y-3">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-2">
              <Lock className="w-4 h-4 text-emerald-700" />
              3. ডেলিভারির জন্য বাধ্যতামূলক রাস্তার ২টি গোপন ছবি (Mandatory Road Side Photos)
            </h2>
            <p className="text-xs text-slate-600">
              ছবিগুলো গোপনে সংরক্ষিত থাকবে। শুধুমাত্র আপনি, Super Admin, এবং আপনার অর্ডারে নির্ধারিত রাইডার এই ছবিগুলো দেখতে পারবেন।
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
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

            {isCompletingPendingUser && (
              <button
                type="button"
                onClick={() => void signOut()}
                className="text-xs text-slate-600 hover:underline cursor-pointer"
              >
                Use a different account
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
};
