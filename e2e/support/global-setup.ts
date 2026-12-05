import { build } from 'vite';
import { GUARDS_BUNDLE_DIR, GUARDS_BUNDLE_FILE } from './paths';

// Bundle src/layout-guards as an IIFE (window.LayoutGuards) so any page, including
// setContent() fixtures with no server, can load the exact module the app ships.
export default async function globalSetup() {
  await build({
    configFile: false,
    logLevel: 'warn',
    build: {
      outDir: GUARDS_BUNDLE_DIR,
      emptyOutDir: true,
      minify: false,
      lib: {
        entry: 'src/layout-guards/index.ts',
        name: 'LayoutGuards',
        formats: ['iife'],
        fileName: () => GUARDS_BUNDLE_FILE,
      },
    },
  });
}
