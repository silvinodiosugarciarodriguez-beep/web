import { initializeApp, getApps } from 'firebase/app';
import {
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentSingleTabManager,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

// Clean up legacy WebStorageSharedClientState keys left by older multi-tab persistence builds
// so Firestore metadata never exhausts the 5 MB browser localStorage quota.
if (typeof window !== 'undefined' && window.localStorage) {
  try {
    const keysToPurge: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (
        k &&
        (k.startsWith('firestore_') ||
          k === 'pizzeria_oz_products' ||
          k === 'pizzeria_oz_products_v4' ||
          k === 'pizzeria_oz_products_v5' ||
          k === 'pizzeria_oz_products_v6')
      ) {
        keysToPurge.push(k);
      }
    }
    for (const k of keysToPurge) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

// Initialize Firebase App
const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);

// Use single-tab IndexedDB persistent cache (stores cache in IndexedDB without touching localStorage)
// with graceful memory fallback if IndexedDB is unavailable.
let firestoreDb;
try {
  firestoreDb = initializeFirestore(
    app,
    {
      localCache: persistentLocalCache({
        tabManager: persistentSingleTabManager({ forceOwnership: true }),
      }),
    },
    firebaseConfig.firestoreDatabaseId || undefined
  );
} catch {
  try {
    firestoreDb = initializeFirestore(
      app,
      { localCache: memoryLocalCache() },
      firebaseConfig.firestoreDatabaseId || undefined
    );
  } catch {
    firestoreDb = firebaseConfig.firestoreDatabaseId
      ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
      : getFirestore(app);
  }
}

export const db = firestoreDb;

export default app;
