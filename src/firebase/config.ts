import type { FirebaseOptions } from 'firebase/app';

// Firebase *web* config is public by design: it only identifies the project, it grants nothing.
// Access is enforced by Firestore Rules and Auth authorized domains, never by hiding these values.
// Real secrets (Gemini key, Cloudinary secret) live only in the Cloudflare Worker (PLAN.md §7.4).
// storageBucket is left out on purpose: the project has no Cloud Storage (Spark, PLAN.md §5).

export type FirebaseEnv = 'production' | 'staging' | 'emulator';

export const FIREBASE_CONFIGS: Record<FirebaseEnv, FirebaseOptions> = {
  production: {
    apiKey: 'AIzaSyBsTUZr8By7E-C9bwvO5rBcl8l6md5P_-o',
    // web.app, not firebaseapp.com, so the Google sign-in window shows our address (PLAN.md §14).
    authDomain: 'my-family-cooks.web.app',
    projectId: 'my-family-cooks',
    messagingSenderId: '405913847798',
    appId: '1:405913847798:web:4ca120fa44a759a5f4e9d7',
  },
  staging: {
    apiKey: 'AIzaSyD8JTAE8Kawe-NjDnHYYOlK-r8mrR7RWAo',
    authDomain: 'my-family-cooks-staging.web.app',
    projectId: 'my-family-cooks-staging',
    messagingSenderId: '3789257397',
    appId: '1:3789257397:web:14ebda82c67e0e20615cfc',
  },
  // "demo-" project IDs never touch real resources; the emulators accept any key.
  emulator: {
    apiKey: 'demo-api-key',
    authDomain: 'demo-my-family-cooks.firebaseapp.com',
    projectId: 'demo-my-family-cooks',
    appId: '1:000000000000:web:demo',
  },
};

/** Vite mode picks the project: `vite build` → production, `--mode staging`, `--mode emulator`. */
export function firebaseEnvFromMode(mode: string): FirebaseEnv {
  if (mode === 'staging' || mode === 'emulator') return mode;
  if (mode === 'development') return 'emulator';
  return 'production';
}

export const EMULATOR_PROJECT_ID = 'demo-my-family-cooks';
