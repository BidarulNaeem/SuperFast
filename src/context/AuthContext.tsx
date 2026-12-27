import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Auth,
  EmailAuthProvider,
  User,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reauthenticateWithCredential,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  updateEmail,
  updatePassword,
  updateProfile,
} from 'firebase/auth';
import { Firestore, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  adminAuth,
  adminDb,
  customerAuth,
  customerDb,
  getPortalFirebase,
  handleFirestoreError,
  OperationType,
  riderAuth,
  riderDb,
} from '../lib/firebase';
import { SUPER_ADMIN_EMAIL } from '../lib/i18n';
import { AppLang, PortalView, UserProfile } from '../types';

interface PortalAuthState {
  authReady: boolean;
  user: User | null;
  profile: UserProfile | null;
}

interface AuthContextValue {
  portal: PortalView;
  auth: Auth;
  db: Firestore;
  authReady: boolean;
  user: User | null;
  profile: UserProfile | null;
  isSuperAdmin: boolean;
  signInWithEmailPassword: (email: string, password: string) => Promise<void>;
  registerWithEmailPassword: (
    email: string,
    password: string,
    displayName: string,
    intendedRole?: 'customer' | 'rider'
  ) => Promise<User>;
  changeAccountPassword: (currentPassword: string, newPassword: string) => Promise<void>;
  changeAccountEmail: (currentPassword: string, newEmail: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  setProfileState: React.Dispatch<React.SetStateAction<UserProfile | null>>;
  updateLanguagePreference: (lang: AppLang) => Promise<void>;
}

interface MultiPortalStore {
  states: Record<PortalView, PortalAuthState>;
  setPortalState: (portal: PortalView, next: PortalAuthState) => void;
  setPortalProfile: (
    portal: PortalView,
    updater: React.SetStateAction<UserProfile | null>
  ) => void;
  skipAutoCreate: Record<PortalView, boolean>;
  loadOrCreateProfile: (portal: PortalView, firebaseUser: User) => Promise<UserProfile | null>;
}

const MultiPortalContext = createContext<MultiPortalStore | null>(null);
const PortalScopeContext = createContext<PortalView>('customer');

function getProfileCacheKey(portal: PortalView, uid: string): string {
  return `superfast_profile_cache_v1_${portal}_${uid}`;
}

const PROFILE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

function readCachedProfileEntry(
  portal: PortalView,
  uid: string
): { profile: UserProfile; cachedAt: number } | null {
  if (portal === 'admin') return null; // Never cache admin role locally; always verify from Firestore
  try {
    const raw = localStorage.getItem(getProfileCacheKey(portal, uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UserProfile> & { _cachedAt?: number };
    if (!parsed || parsed.uid !== uid || parsed.role !== portal) return null;
    const cachedAt = typeof parsed._cachedAt === 'number' ? parsed._cachedAt : 0;
    return { profile: parsed as UserProfile, cachedAt };
  } catch {
    return null;
  }
}

function writeCachedProfile(portal: PortalView, profile: UserProfile | null): void {
  if (portal === 'admin' || !profile?.uid) return;
  try {
    const {
      uid,
      displayName,
      email,
      phone,
      photoURL,
      role,
      language,
      status,
      emailVerified,
      phoneVerified,
      hasHousePhoto,
      hasRoadSidePhoto1,
      hasRoadSidePhoto2,
      registrationComplete,
      selectedLocation,
      locationLabel,
      approvalStatus,
      areaId,
      locationId,
      neighborhoodId,
      shopIds,
      rating,
      ratingCount,
      deliveryCount,
      vehicleType,
      address,
      landmark,
      ward,
    } = profile as UserProfile & Record<string, unknown>;
    const compact = {
      uid,
      displayName,
      email,
      phone,
      photoURL: typeof photoURL === 'string' && photoURL.length < 4000 ? photoURL : '',
      role,
      language,
      status,
      emailVerified,
      phoneVerified,
      hasHousePhoto,
      hasRoadSidePhoto1,
      hasRoadSidePhoto2,
      registrationComplete,
      selectedLocation,
      locationLabel,
      approvalStatus,
      areaId,
      locationId,
      neighborhoodId,
      shopIds,
      rating,
      ratingCount,
      deliveryCount,
      vehicleType,
      address,
      landmark,
      ward,
      _cachedAt: Date.now(),
    };
    localStorage.setItem(getProfileCacheKey(portal, uid), JSON.stringify(compact));
  } catch {
    // Ignore storage quota errors
  }
}

function clearCachedProfile(portal: PortalView, uid?: string): void {
  if (portal === 'admin') return;
  try {
    if (uid) {
      localStorage.removeItem(getProfileCacheKey(portal, uid));
      return;
    }
    const prefix = `superfast_profile_cache_v1_${portal}_`;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage errors
  }
}

function isPortalAdmin(user: User | null, profile: UserProfile | null): boolean {
  return Boolean(
    user &&
      ((user.emailVerified && user.email?.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase()) ||
        profile?.role === 'admin')
  );
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [states, setStates] = useState<Record<PortalView, PortalAuthState>>({
    customer: { authReady: false, user: null, profile: null },
    rider: { authReady: false, user: null, profile: null },
    admin: { authReady: false, user: null, profile: null },
  });

  const skipAutoCreateRef = useRef<Record<PortalView, boolean>>({
    customer: false,
    rider: false,
    admin: false,
  });

  const setPortalState = useCallback((portal: PortalView, next: PortalAuthState) => {
    setStates((prev) => ({ ...prev, [portal]: next }));
  }, []);

  const setPortalProfile = useCallback(
    (portal: PortalView, updater: React.SetStateAction<UserProfile | null>) => {
      setStates((prev) => {
        const current = prev[portal].profile;
        const nextProfile = typeof updater === 'function' ? updater(current) : updater;
        if (nextProfile) {
          writeCachedProfile(portal, nextProfile);
        }
        return {
          ...prev,
          [portal]: { ...prev[portal], profile: nextProfile },
        };
      });
    },
    []
  );

  const loadOrCreateProfile = useCallback(
    async (portal: PortalView, firebaseUser: User): Promise<UserProfile | null> => {
      const { auth: pAuth, db: pDb } = getPortalFirebase(portal);
      const userRef = doc(pDb, 'users', firebaseUser.uid);
      try {
        const snap = await getDoc(userRef);
        if (snap.exists()) {
          const loaded = snap.data() as UserProfile;
          writeCachedProfile(portal, loaded);
          setStates((prev) => ({
            ...prev,
            [portal]: { authReady: true, user: firebaseUser, profile: loaded },
          }));
          return loaded;
        }

        // Check trusted /admins/{uid} marker document as well as verified bootstrap email
        let hasAdminMarker = false;
        if (portal === 'admin') {
          const adminSnap = await getDoc(doc(pDb, 'admins', firebaseUser.uid)).catch(() => null);
          hasAdminMarker = Boolean(adminSnap?.exists());
        }

        const isBootstrapAdmin =
          portal === 'admin' &&
          (hasAdminMarker ||
            (firebaseUser.emailVerified &&
              firebaseUser.email?.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase()));

        if (portal === 'admin' && !isBootstrapAdmin) {
          setStates((prev) => ({
            ...prev,
            admin: { authReady: true, user: firebaseUser, profile: null },
          }));
          return null;
        }

        const role: UserProfile['role'] = isBootstrapAdmin
          ? 'admin'
          : portal === 'rider'
            ? 'rider'
            : 'customer';

        const newProfile: UserProfile = {
          uid: firebaseUser.uid,
          displayName: (firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'User').slice(0, 120),
          email: (firebaseUser.email || '').slice(0, 200),
          phone: '',
          photoURL: '',
          role,
          language: 'bn',
          status: isBootstrapAdmin ? 'active' : 'pending',
          emailVerified: Boolean(firebaseUser.emailVerified),
          phoneVerified: false,
          hasHousePhoto: false,
          hasRoadSidePhoto1: false,
          hasRoadSidePhoto2: false,
          registrationComplete: Boolean(isBootstrapAdmin),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        await setDoc(userRef, newProfile);
        setStates((prev) => ({
          ...prev,
          [portal]: { authReady: true, user: firebaseUser, profile: newProfile },
        }));
        return newProfile;
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${firebaseUser.uid}`, pAuth);
      }
    },
    []
  );

  useEffect(() => {
    const entries: Array<{ portal: PortalView; auth: Auth; db: Firestore }> = [
      { portal: 'customer', auth: customerAuth, db: customerDb },
      { portal: 'rider', auth: riderAuth, db: riderDb },
      { portal: 'admin', auth: adminAuth, db: adminDb },
    ];

    const unsubs = entries.map(({ portal, auth: pAuth }) =>
      onAuthStateChanged(pAuth, async (firebaseUser) => {
        if (!firebaseUser) {
          clearCachedProfile(portal);
          setStates((prev) => ({
            ...prev,
            [portal]: { authReady: true, user: null, profile: null },
          }));
          return;
        }

        const cachedEntry = readCachedProfileEntry(portal, firebaseUser.uid);
        const cachedProfile = cachedEntry?.profile ?? null;
        setStates((prev) => ({
          ...prev,
          [portal]: cachedProfile
            ? { authReady: true, user: firebaseUser, profile: cachedProfile }
            : { ...prev[portal], user: firebaseUser },
        }));

        if (skipAutoCreateRef.current[portal]) {
          skipAutoCreateRef.current[portal] = false;
          setStates((prev) => ({
            ...prev,
            [portal]: { ...prev[portal], authReady: true, user: firebaseUser },
          }));
          return;
        }

        // Skip redundant users/{uid} reads during reloads/edits when customer/rider profile cache is < 6h fresh
        if (
          portal !== 'admin' &&
          cachedEntry &&
          cachedEntry.cachedAt > 0 &&
          Date.now() - cachedEntry.cachedAt < PROFILE_CACHE_TTL_MS
        ) {
          return;
        }

        try {
          await loadOrCreateProfile(portal, firebaseUser);
        } catch (err) {
          console.error(`Failed to sync ${portal} profile:`, err);
          setStates((prev) => ({
            ...prev,
            [portal]: {
              authReady: true,
              user: firebaseUser,
              profile: cachedProfile ?? null,
            },
          }));
        }
      })
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [loadOrCreateProfile]);

  const store = useMemo<MultiPortalStore>(
    () => ({
      states,
      setPortalState,
      setPortalProfile,
      skipAutoCreate: skipAutoCreateRef.current,
      loadOrCreateProfile,
    }),
    [states, setPortalState, setPortalProfile, loadOrCreateProfile]
  );

  return (
    <MultiPortalContext.Provider value={store}>
      <PortalScopeContext.Provider value="customer">{children}</PortalScopeContext.Provider>
    </MultiPortalContext.Provider>
  );
};

export const PortalAuthScope: React.FC<{ portal: PortalView; children: React.ReactNode }> = ({
  portal,
  children,
}) => {
  return <PortalScopeContext.Provider value={portal}>{children}</PortalScopeContext.Provider>;
};

export function usePortalAuth(portal: PortalView): AuthContextValue {
  const store = useContext(MultiPortalContext);
  if (!store) {
    throw new Error('usePortalAuth must be used inside AuthProvider');
  }

  const { auth: pAuth, db: pDb } = getPortalFirebase(portal);
  const { authReady, user, profile } = store.states[portal];
  const isSuperAdmin = portal === 'admin' && isPortalAdmin(user, profile);

  const signInWithEmailPassword = useCallback(
    async (email: string, password: string) => {
      const cred = await signInWithEmailAndPassword(pAuth, email.trim().toLowerCase(), password);
      let userSnap;
      try {
        userSnap = await getDoc(doc(pDb, 'users', cred.user.uid));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.toLowerCase().includes('quota') || msg.toLowerCase().includes('resource-exhausted')) {
          throw new Error(
            'কারিগরি ত্রুটির জন্য আমাদের সার্ভিস সাময়িকভাবে বন্ধ আছে। আমরা আন্তরিকভাবে দুঃখিত!\nআগামীকাল অথবা আজকে দুপুর ২টার পর আবার চেষ্টা করুন!'
          );
        }
        throw err;
      }
      const existingRole = userSnap.exists() ? (userSnap.data() as UserProfile).role : null;

      if (portal === 'customer' && existingRole && existingRole !== 'customer') {
        await firebaseSignOut(pAuth);
        throw new Error('এই অ্যাকাউন্টটি ক্রেতা অ্যাকাউন্ট নয়। আলাদা ক্রেতা অ্যাকাউন্ট ব্যবহার করুন।');
      }
      if (portal === 'rider' && existingRole && existingRole !== 'rider') {
        await firebaseSignOut(pAuth);
        throw new Error('এই অ্যাকাউন্টটি রাইডার অ্যাকাউন্ট নয়। আলাদা রাইডার অ্যাকাউন্ট ব্যবহার করুন।');
      }
      if (portal === 'admin') {
        const adminSnap = await getDoc(doc(pDb, 'admins', cred.user.uid)).catch(() => null);
        const isAllowedAdmin =
          existingRole === 'admin' ||
          Boolean(adminSnap?.exists()) ||
          (cred.user.emailVerified &&
            cred.user.email?.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase());
        if (!isAllowedAdmin) {
          await firebaseSignOut(pAuth);
          throw new Error('This account does not have Super Admin access.');
        }
      }
    },
    [pAuth, pDb, portal]
  );

  const registerWithEmailPassword = useCallback(
    async (
      email: string,
      password: string,
      displayName: string,
      intendedRole?: 'customer' | 'rider'
    ): Promise<User> => {
      const role: 'customer' | 'rider' =
        intendedRole || (portal === 'rider' ? 'rider' : 'customer');
      if (portal === 'admin') {
        throw new Error('Public Admin registration is disabled.');
      }
      store.skipAutoCreate[portal] = true;
      try {
        const cred = await createUserWithEmailAndPassword(
          pAuth,
          email.trim().toLowerCase(),
          password
        );
        const cleanName = (displayName.trim() || email.split('@')[0] || 'User').slice(0, 120);
        if (displayName.trim()) {
          await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
        }
        if (role === 'rider') {
          const riderUserProfile: UserProfile = {
            uid: cred.user.uid,
            displayName: cleanName,
            email: (cred.user.email || email.trim().toLowerCase()).slice(0, 200),
            phone: '',
            photoURL: '',
            role: 'rider',
            language: 'bn',
            status: 'pending',
            emailVerified: false,
            phoneVerified: false,
            hasHousePhoto: false,
            hasRoadSidePhoto1: false,
            hasRoadSidePhoto2: false,
            registrationComplete: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          await setDoc(doc(pDb, 'users', cred.user.uid), riderUserProfile);
          store.setPortalState(portal, {
            authReady: true,
            user: cred.user,
            profile: riderUserProfile,
          });
          writeCachedProfile(portal, riderUserProfile);
        } else {
          store.setPortalState(portal, {
            authReady: true,
            user: cred.user,
            profile: null,
          });
        }
        return cred.user;
      } catch (err) {
        store.skipAutoCreate[portal] = false;
        throw err;
      }
    },
    [pAuth, pDb, portal, store]
  );

  const changeAccountPassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      if (!pAuth.currentUser || !pAuth.currentUser.email) {
        throw new Error('You must be signed in to change your password.');
      }
      const credential = EmailAuthProvider.credential(pAuth.currentUser.email, currentPassword);
      await reauthenticateWithCredential(pAuth.currentUser, credential);
      await updatePassword(pAuth.currentUser, newPassword);
    },
    [pAuth]
  );

  const changeAccountEmail = useCallback(
    async (currentPassword: string, newEmail: string) => {
      if (!pAuth.currentUser || !pAuth.currentUser.email) {
        throw new Error('You must be signed in to update your login identifier.');
      }
      const cleanNew = newEmail.trim().toLowerCase();
      const credential = EmailAuthProvider.credential(pAuth.currentUser.email, currentPassword);
      await reauthenticateWithCredential(pAuth.currentUser, credential);
      await updateEmail(pAuth.currentUser, cleanNew);
      await pAuth.currentUser.getIdToken(true);
      await setDoc(
        doc(pDb, 'users', pAuth.currentUser.uid),
        {
          email: cleanNew,
          emailVerified: Boolean(pAuth.currentUser.emailVerified),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      store.setPortalProfile(portal, (prev) =>
        prev
          ? {
              ...prev,
              email: cleanNew,
              emailVerified: Boolean(pAuth.currentUser?.emailVerified),
            }
          : prev
      );
    },
    [pAuth, pDb, portal, store]
  );

  const signOut = useCallback(async () => {
    clearCachedProfile(portal, pAuth.currentUser?.uid);
    await firebaseSignOut(pAuth);
  }, [pAuth, portal]);

  const refreshProfile = useCallback(async () => {
    if (!user) return;
    await store.loadOrCreateProfile(portal, user);
  }, [portal, store, user]);

  const setProfileState: React.Dispatch<React.SetStateAction<UserProfile | null>> = useCallback(
    (updater) => {
      store.setPortalProfile(portal, updater);
    },
    [portal, store]
  );

  const updateLanguagePreference = useCallback(
    async (lang: AppLang) => {
      if (!user) return;
      try {
        await setDoc(
          doc(pDb, 'users', user.uid),
          { language: lang, updatedAt: serverTimestamp() },
          { merge: true }
        );
        store.setPortalProfile(portal, (prev) => (prev ? { ...prev, language: lang } : prev));
      } catch (err) {
        console.warn('Could not persist language preference:', err);
      }
    },
    [pDb, portal, store, user]
  );

  return useMemo(
    () => ({
      portal,
      auth: pAuth,
      db: pDb,
      authReady,
      user,
      profile,
      isSuperAdmin,
      signInWithEmailPassword,
      registerWithEmailPassword,
      changeAccountPassword,
      changeAccountEmail,
      signOut,
      refreshProfile,
      setProfileState,
      updateLanguagePreference,
    }),
    [
      portal,
      pAuth,
      pDb,
      authReady,
      user,
      profile,
      isSuperAdmin,
      signInWithEmailPassword,
      registerWithEmailPassword,
      changeAccountPassword,
      changeAccountEmail,
      signOut,
      refreshProfile,
      setProfileState,
      updateLanguagePreference,
    ]
  );
}

export function useAuth(): AuthContextValue {
  const portal = useContext(PortalScopeContext);
  return usePortalAuth(portal);
}
