import { FirebaseApp, getApps, initializeApp } from 'firebase/app';
import { Auth, getAuth } from 'firebase/auth';
import { Firestore, doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { PortalView } from '../types';

function getOrCreateApp(name: string): FirebaseApp {
  const existing = getApps().find((a) => a.name === name);
  return existing || initializeApp(firebaseConfig, name);
}

// Completely isolated Firebase App + Auth + Firestore instances per portal.
// Signing in, registering, or signing out in one portal NEVER affects the other two portals.
const customerApp = getOrCreateApp('superfast-customer');
const riderApp = getOrCreateApp('superfast-rider');
const adminApp = getOrCreateApp('superfast-admin');

export const customerAuth: Auth = getAuth(customerApp);
export const customerDb: Firestore = getFirestore(customerApp, firebaseConfig.firestoreDatabaseId);

export const riderAuth: Auth = getAuth(riderApp);
export const riderDb: Firestore = getFirestore(riderApp, firebaseConfig.firestoreDatabaseId);

export const adminAuth: Auth = getAuth(adminApp);
export const adminDb: Firestore = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);

// Default aliases (used for public unauthenticated catalog reads)
export const db: Firestore = customerDb;
export const auth: Auth = customerAuth;

export function getPortalFirebase(portal: PortalView): { auth: Auth; db: Firestore } {
  if (portal === 'rider') return { auth: riderAuth, db: riderDb };
  if (portal === 'admin') return { auth: adminAuth, db: adminDb };
  return { auth: customerAuth, db: customerDb };
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  authInstance: Auth = customerAuth
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: authInstance.currentUser?.uid,
      email: authInstance.currentUser?.email,
      emailVerified: authInstance.currentUser?.emailVerified,
      isAnonymous: authInstance.currentUser?.isAnonymous,
      tenantId: authInstance.currentUser?.tenantId,
      providerInfo:
        authInstance.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(customerDb, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    return true;
  }
}

if (typeof window !== 'undefined') {
  window.setTimeout(() => {
    void testConnection();
  }, 4000);
}
