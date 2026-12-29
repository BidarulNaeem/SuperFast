import React, { useEffect, useState } from 'react';
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  Home,
  ShieldCheck,
} from 'lucide-react';
import {
  AppLang,
  LocationNode,
  SelectedLocationChain,
  UserProfile,
} from '../../types';
import { customerDb as db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  getLocationLabel,
  resolveUnionLocationChain,
} from '../../lib/locations';
import {
  customerPinToAuthPassword,
  formatCustomerContact,
  hashPhoneNumber,
  isValidBdPhone,
  normalizeBdPhone,
  phoneOnlyAuthSecret,
  phoneToAuthEmail,
} from '../../lib/photos';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../Toast';
import { SearchableLocationSelect } from '../SearchableLocationSelect';

interface CustomerAuthOnboardingProps {
  lang: AppLang;
  locations: LocationNode[];
  locationsLoading: boolean;
  requestedMode?: 'register' | 'signin' | null;
  onRequestedModeHandled?: () => void;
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
  requestedMode,
  onRequestedModeHandled,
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

  useEffect(() => {
    if (!requestedMode) return;
    setMode(requestedMode);
    setFormError('');
    onRequestedModeHandled?.();
  }, [requestedMode, onRequestedModeHandled]);

  // Phone-only sign-in form (NO password or PIN required)
  const [loginPhone, setLoginPhone] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  // Hidden legacy fallback ONLY shown if an old PIN/password account tries to sign in
  const [showLegacyPinFallback, setShowLegacyPinFallback] = useState(false);
  const [legacyPin, setLegacyPin] = useState('');

  // Registration form (Phone number only — NO password/PIN, NO photos)
  const [fullName, setFullName] = useState(profile?.displayName || user?.displayName || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [address, setAddress] = useState(profile?.residentialAddress || '');
  const [homeLocationChain, setHomeLocationChain] = useState<SelectedLocationChain>(
    profile?.homeLocation || profile?.selectedLocation || EMPTY_CHAIN
  );

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const effectiveHomeLocation: SelectedLocationChain = {
    districtId: homeLocationChain.districtId,
    upazilaId: homeLocationChain.upazilaId,
    unionVillageId: homeLocationChain.unionVillageId,
    neighborhoodId: '',
  };

  useEffect(() => {
    if (user && profile) {
      if (!fullName) setFullName(profile.displayName || user.displayName || '');
      if (!phone && profile.phone) setPhone(profile.phone);
      if (!address && profile.residentialAddress) setAddress(profile.residentialAddress);
    }
  }, [user, profile, fullName, phone, address]);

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
    const homeChainToSave: SelectedLocationChain = {
      districtId: effectiveHomeLocation.districtId,
      upazilaId: effectiveHomeLocation.upazilaId,
      unionVillageId: effectiveHomeLocation.unionVillageId,
      neighborhoodId: '',
    };
    const homeCheck = resolveUnionLocationChain(homeChainToSave, locations);
    if (!homeCheck.valid) {
      setFormError('অনুগ্রহ করে বাড়ির ঠিকানার ১, ২ ও ৩ নম্বর ধাপ (জেলা → উপজেলা → গ্রাম/ইউনিয়ন) নির্বাচন করুন।');
      return;
    }
    if (cleanAddr.length < 6) {
      setFormError('অনুগ্রহ করে ৪ নম্বর ঘরে আপনার সম্পূর্ণ ঠিকানা লিখুন (বাড়ি, রাস্তা, তলা, কাছের ল্যান্ডমার্ক)।');
      return;
    }

    setSubmitting(true);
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
        return;
      }

      // Duplicate phone check via SHA-256 hash registry.
      // If the previous Auth account for this phone number was deleted from Firebase Auth,
      // the newly created Auth UID holds the exact matching authEmail and can re-claim the entry.
      const phoneHash = await hashPhoneNumber(normalizedPhone);
      const phoneRegRef = doc(db, 'phoneRegistry', phoneHash);
      const existingPhoneSnap = await getDoc(phoneRegRef);
      const effectiveAuthEmail = (targetUser.email || authEmail).trim().toLowerCase();
      if (existingPhoneSnap.exists() && existingPhoneSnap.data()?.uid !== targetUser.uid) {
        let reclaimed = false;
        if (effectiveAuthEmail === authEmail.toLowerCase()) {
          try {
            await updateDoc(phoneRegRef, {
              uid: targetUser.uid,
              authEmail: effectiveAuthEmail,
              updatedAt: serverTimestamp(),
            });
            reclaimed = true;
          } catch {
            reclaimed = false;
          }
        }
        if (!reclaimed) {
          setFormError('এই মোবাইল নম্বরটি ইতিমধ্যে অন্য একটি SuperFast অ্যাকাউন্টে ব্যবহৃত হয়েছে।');
          setSubmitting(false);
          return;
        }
      }

      if (!existingPhoneSnap.exists()) {
        await setDoc(phoneRegRef, {
          uid: targetUser.uid,
          authEmail: effectiveAuthEmail,
          createdAt: serverTimestamp(),
        });
      }

      const activeNodes = locations.filter((l) => l.isActive);
      const matchingNeighborhood =
        activeNodes.find(
          (l) => l.type === 'neighborhood' && l.parentId === homeChainToSave.unionVillageId
        ) ||
        activeNodes.find(
          (l) => l.type === 'neighborhood' && l.upazilaId === homeChainToSave.upazilaId
        );
      const resolvedSelectedLocation: SelectedLocationChain = matchingNeighborhood
        ? {
            districtId: matchingNeighborhood.districtId || homeChainToSave.districtId,
            upazilaId: matchingNeighborhood.upazilaId || homeChainToSave.upazilaId,
            unionVillageId: matchingNeighborhood.unionVillageId || homeChainToSave.unionVillageId,
            neighborhoodId: matchingNeighborhood.locationId,
          }
        : {
            districtId: homeChainToSave.districtId,
            upazilaId: homeChainToSave.upazilaId,
            unionVillageId: homeChainToSave.unionVillageId,
            neighborhoodId: homeChainToSave.unionVillageId,
          };

      const homeLocLabel = getLocationLabel(homeChainToSave, locations, 'en');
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
        selectedLocation: resolvedSelectedLocation,
        locationLabel: homeLocLabel.slice(0, 200),
        homeLocation: homeChainToSave,
        homeLocationLabel: homeLocLabel.slice(0, 200),
        locationConfirmedAt: serverTimestamp(),
        emailVerified: false,
        phoneVerified: false,
        housePhotoUrl: '',
        roadSidePhoto1Url: '',
        roadSidePhoto2Url: '',
        hasHousePhoto: false,
        hasRoadSidePhoto1: false,
        hasRoadSidePhoto2: false,
        registrationComplete: true,
        ...(isCompletingPendingUser ? {} : { createdAt: serverTimestamp() }),
        updatedAt: serverTimestamp(),
      };

      await setDoc(doc(db, 'users', targetUser.uid), updatedProfile, { merge: true });

      setProfileState(updatedProfile);
      notify(
        lang === 'bn'
          ? 'নিবন্ধন সম্পন্ন হয়েছে! আপনার অ্যাকাউন্ট ও ঠিকানা সংরক্ষিত হয়েছে।'
          : 'Registration complete! Your account and location are saved.',
        'success'
      );
      onCompleted(resolvedSelectedLocation);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      console.error('Customer registration error:', rawMsg);
      const lower = rawMsg.toLowerCase();
      if (lower.includes('quota') || lower.includes('resource-exhausted')) {
        setFormError(
          'কারিগরি ত্রুটির জন্য আমাদের সার্ভিস সাময়িকভাবে বন্ধ আছে। কিছুক্ষণ পর আবার চেষ্টা করুন।'
        );
      } else if (lower.includes('permission-denied') || lower.includes('insufficient permissions')) {
        setFormError(
          'অ্যাকাউন্ট সংরক্ষণে অনুমতি সমস্যা হয়েছে। অনুগ্রহ করে পেজটি রিফ্রেশ করে আবার চেষ্টা করুন।'
        );
      } else if (lower.includes('network') || lower.includes('unavailable') || lower.includes('offline')) {
        setFormError('ইন্টারনেট সংযোগে সমস্যা হচ্ছে। নেটওয়ার্ক চেক করে আবার চেষ্টা করুন।');
      } else {
        setFormError('অ্যাকাউন্ট তৈরি করা যায়নি। অনুগ্রহ করে তথ্যগুলো যাচাই করে আবার চেষ্টা করুন।');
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
          {mode === 'register' && !isCompletingPendingUser && (
            <p className="text-sm text-slate-600 mt-1 max-w-2xl">
              {lang === 'bn'
                ? 'নাম, মোবাইল নম্বর ও বাড়ির ঠিকানা দিয়ে সহজেই অ্যাকাউন্ট খুলুন।'
                : 'Fill in your name, mobile number, and home address to register.'}
            </p>
          )}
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

          </section>

          {/* 2. বাড়ির ঠিকানা নির্বাচন করুন */}
          <section className="space-y-3">
            <div className="border-b border-slate-100 pb-2">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Home className="w-4 h-4 text-emerald-700" />
                2. বাড়ির ঠিকানা নির্বাচন করুন *
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                আপনার নির্বাচিত গ্রাম/ইউনিয়নের দোকানগুলো হোমপেজে সবার উপরে দেখাবে। একই গ্রামের দোকানে ডেলিভারি চার্জ ৳২০ এবং অন্য গ্রামের দোকানে ৳৬০।
              </p>
            </div>

            <SearchableLocationSelect
              lang={lang}
              locations={locations}
              value={effectiveHomeLocation}
              onChange={(next) => {
                setHomeLocationChain({
                  districtId: next.districtId,
                  upazilaId: next.upazilaId,
                  unionVillageId: next.unionVillageId,
                  neighborhoodId: '',
                });
                if (formError) setFormError('');
              }}
              activeOnly
              loading={locationsLoading}
              hideNeighborhood
              customFourthField={
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    {lang === 'bn' ? '৪. সম্পূর্ণ ঠিকানা *' : '4. Complete Address *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={address}
                    onChange={(e) => {
                      setAddress(e.target.value);
                      if (formError) setFormError('');
                    }}
                    placeholder={
                      lang === 'bn'
                        ? 'বাড়ি নং, রোড নং, তলা, কাছের ল্যান্ডমার্ক'
                        : 'House #, road #, floor, landmark'
                    }
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 hover:border-emerald-700/60 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700"
                  />
                </div>
              }
            />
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
                ? 'অ্যাকাউন্ট তৈরি হচ্ছে...'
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
