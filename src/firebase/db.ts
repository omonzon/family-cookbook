import { connectFirestoreEmulator, initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore';
import { app, useEmulators } from './app';

// Firestore with a persistent local cache (IndexedDB, all tabs): the recipe list loads once and
// then only changes arrive, search runs on the cache, and recipes seen once open offline
// (PLAN.md §6, §4 item 7). Only the signed-in chunk imports this module.
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});

if (useEmulators) {
  const firestorePort = Number(import.meta.env.VITE_FIRESTORE_EMULATOR_PORT ?? 8080);
  connectFirestoreEmulator(db, '127.0.0.1', firestorePort);
}
