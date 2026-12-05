import { auth, firebaseEnv } from '../firebase/app';
import type { FirebaseEnv } from '../firebase/config';

// Where photos go, per environment. Both values are public (the secret stays in the Worker).
// Staging and production stay null until the user creates the Cloudinary and Cloudflare accounts
// and deploys the Worker (README.md → Photos); until then the editor hides the photo buttons.
export interface PhotoConfig {
  /** The upload-signing Worker's origin (no trailing slash). */
  workerUrl: string;
  /** Cloudinary cloud name, for delivery URLs. */
  cloudName: string;
}

const CONFIGS: Record<FirebaseEnv, PhotoConfig | null> = {
  // `wrangler dev` in worker/ plus a fake Cloudinary (e2e intercepts api/res.cloudinary.com).
  // VITE_WORKER_URL: the e2e build points at its own wrangler dev port.
  emulator: { workerUrl: import.meta.env.VITE_WORKER_URL ?? 'http://127.0.0.1:8787', cloudName: 'demo-cookbook' },
  staging: { workerUrl: 'https://family-cookbook-worker-staging.omonzon.workers.dev', cloudName: 'nkzpoity' },
  production: { workerUrl: 'https://family-cookbook-worker.omonzon.workers.dev', cloudName: 'nkzpoity' },
};

export const photoConfig: PhotoConfig | null = CONFIGS[firebaseEnv];

/** The signed-in user's Firebase ID token, for the Worker. */
export async function idToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('not signed in');
  return user.getIdToken();
}
