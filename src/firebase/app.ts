import { initializeApp } from 'firebase/app';
import { browserLocalPersistence, connectAuthEmulator, initializeAuth, browserPopupRedirectResolver, indexedDBLocalPersistence } from 'firebase/auth';
import { FIREBASE_CONFIGS, firebaseEnvFromMode } from './config';

// App + Auth only: this is in the initial bundle. Firestore lives in ./db and is loaded with the
// signed-in part of the app (bundle budget, PLAN.md §8).

export const firebaseEnv = firebaseEnvFromMode(import.meta.env.MODE);
export const useEmulators = firebaseEnv === 'emulator';

export const app = initializeApp(FIREBASE_CONFIGS[firebaseEnv]);

// Sign-in persists on the device for a long time, so each person needs a link once per device.
export const auth = initializeAuth(app, {
  persistence: [indexedDBLocalPersistence, browserLocalPersistence],
  popupRedirectResolver: browserPopupRedirectResolver,
});
auth.languageCode = 'he';

if (useEmulators) {
  // Default emulator port for `npm run dev`; the e2e build passes its own (scripts/e2e-ports.mjs).
  const authPort = Number(import.meta.env.VITE_AUTH_EMULATOR_PORT ?? 9099);
  connectAuthEmulator(auth, `http://127.0.0.1:${authPort}`, { disableWarnings: true });
}
