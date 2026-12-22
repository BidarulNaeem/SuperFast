import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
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
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { SUPER_ADMIN_EMAIL } from '../lib/i18n';
import { AppLang, UserProfile } from '../types';

interface AuthContextValue {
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

const AuthContext = createContext<AuthContextValue>({
  authReady: false,
  user: null,
  profile: null,
  isSuperAdmin: false,
  signInWithEmailPassword: async () => {},
  registerWithEmailPassword: async () => {
    throw new Error('AuthProvider not mounted');
  },
  changeAccountPassword: async () => {
    throw new Error('AuthProvider not mounted');
  },
  changeAccountEmail: async () => {
    throw new Error('AuthProvider not mounted');
  },
  signOut: async () => {},
  refreshProfile: async () => {},
  setProfileState: () => {},
  updateLanguagePreference: async () => {},
});

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const skipAutoCreateRef = useRef(false);

  const isSuperAdmin = Boolean(
    user &&
      ((user.emailVerified && user.email?.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase()) ||
        profile?.role === 'admin')
  );

  const loadOrCreateProfile = async (firebaseUser: User) => {
    const userRef = doc(db, 'users', firebaseUser.uid);
    try {
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        setProfile(snap.data() as UserProfile);
        return;
      }
      const isBootstrapAdmin =
        firebaseUser.emailVerified &&
        firebaseUser.email?.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase();
      const newProfile: UserProfile = {
        uid: firebaseUser.uid,
        displayName: (firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'User').slice(0, 120),
        email: (firebaseUser.email || '').slice(0, 200),
        phone: '',
        photoURL: '',
        role: isBootstrapAdmin ? 'admin' : 'customer',
        language: 'bn',
        // Non-admin accounts stay pending until registration, 3 required location photos, and delivery location are completed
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
      setProfile(newProfile);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${firebaseUser.uid}`);
    }
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (firebaseUser) {
        if (skipAutoCreateRef.current) {
          skipAutoCreateRef.current = false;
        } else {
          try {
            await loadOrCreateProfile(firebaseUser);
          } catch (err) {
            console.error('Failed to sync profile:', err);
          }
        }
      } else {
        setProfile(null);
      }
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  const signInWithEmailPassword = async (email: string, password: string) => {
    await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
  };

  const registerWithEmailPassword = async (
    email: string,
    password: string,
    displayName: string,
    intendedRole: 'customer' | 'rider' = 'customer'
  ): Promise<User> => {
    skipAutoCreateRef.current = true;
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
      const cleanName = (displayName.trim() || email.split('@')[0] || 'User').slice(0, 120);
      if (displayName.trim()) {
        await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
      }
      if (intendedRole === 'rider') {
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
        await setDoc(doc(db, 'users', cred.user.uid), riderUserProfile);
        setProfile(riderUserProfile);
      }
      return cred.user;
    } catch (err) {
      skipAutoCreateRef.current = false;
      throw err;
    }
  };

  const changeAccountPassword = async (currentPassword: string, newPassword: string) => {
    if (!auth.currentUser || !auth.currentUser.email) {
      throw new Error('You must be signed in with Email/Password to change your password.');
    }
    const credential = EmailAuthProvider.credential(auth.currentUser.email, currentPassword);
    await reauthenticateWithCredential(auth.currentUser, credential);
    await updatePassword(auth.currentUser, newPassword);
  };

  const changeAccountEmail = async (currentPassword: string, newEmail: string) => {
    if (!auth.currentUser || !auth.currentUser.email) {
      throw new Error('You must be signed in with Email/Password to change your Gmail address.');
    }
    const cleanNew = newEmail.trim().toLowerCase();
    const credential = EmailAuthProvider.credential(auth.currentUser.email, currentPassword);
    await reauthenticateWithCredential(auth.currentUser, credential);
    await updateEmail(auth.currentUser, cleanNew);
    await auth.currentUser.getIdToken(true);
    await setDoc(
      doc(db, 'users', auth.currentUser.uid),
      {
        email: cleanNew,
        emailVerified: Boolean(auth.currentUser.emailVerified),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    setProfile((prev) =>
      prev ? { ...prev, email: cleanNew, emailVerified: Boolean(auth.currentUser?.emailVerified) } : prev
    );
  };

  const signOut = async () => {
    await firebaseSignOut(auth);
  };

  const refreshProfile = async () => {
    if (!user) return;
    await loadOrCreateProfile(user);
  };

  const updateLanguagePreference = async (lang: AppLang) => {
    if (!user) return;
    try {
      await setDoc(
        doc(db, 'users', user.uid),
        { language: lang, updatedAt: serverTimestamp() },
        { merge: true }
      );
      setProfile((prev) => (prev ? { ...prev, language: lang } : prev));
    } catch (err) {
      console.warn('Could not persist language preference:', err);
    }
  };

  return (
    <AuthContext.Provider
      value={{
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
        setProfileState: setProfile,
        updateLanguagePreference,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  return useContext(AuthContext);
}
