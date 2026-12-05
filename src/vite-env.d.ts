/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/react" />

// Build-time settings for emulator builds only (e2e passes them; production builds never do).
interface ImportMetaEnv {
  readonly VITE_AUTH_EMULATOR_PORT?: string;
  readonly VITE_FIRESTORE_EMULATOR_PORT?: string;
  readonly VITE_WORKER_URL?: string;
}

/** Fixed at build time by vite.config.ts (Phase 8a item 1): package.json version and short commit. */
declare const __APP_VERSION__: string;
declare const __BUILD_SHA__: string;

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
