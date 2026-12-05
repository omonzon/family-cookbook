import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App.tsx';
import { AuthProvider } from './auth/AuthContext.tsx';
import { rememberReturnTo } from './auth/service.ts';
import { wasSignedIn } from './auth/deviceData.ts';
import { captureShare } from './import/share.ts';
import { installChunkErrorHandler } from './pwa/lazyWithReload.tsx';

// The entry module is running, so the bundle parsed: public/browser-check.js stops treating a SyntaxError as "too old".
document.documentElement.setAttribute('data-app-started', '');

installChunkErrorHandler();

if (window.location.hash.startsWith('#/invite/') || window.location.hash.startsWith('#/book-invite/')) {
  rememberReturnTo(window.location.hash);
}

// A link shared to the installed app (Android share target) goes to the import page.
captureShare();

// UX D2: a device that had a signed-in person starts fetching the signed-in chunk now, while Firebase
// Auth is still checking the saved session, instead of after it. The specifier is the same string App.tsx
// uses, so it is one chunk and one request. Fire and forget: a failure is handled by App's own lazy
// load (lazyWithReload), so it is swallowed here.
if (wasSignedIn()) void import('./SignedInApp').catch(() => {});

console.log(`%c[Cookbook] v${__APP_VERSION__} (${__BUILD_SHA__})`, 'color: #a8482a; font-weight: bold;');

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </StrictMode>,
);
