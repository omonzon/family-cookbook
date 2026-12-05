/* eslint-disable react-refresh/only-export-components, @typescript-eslint/no-explicit-any */
import { Component, lazy, useState, type ComponentType, type LazyExoticComponent, type ReactNode } from 'react';
import { Check, Copy, RefreshCw } from 'lucide-react';
import { Button } from '../components/ui';
import { hardRefresh } from './updates';

const RELOAD_KEY = 'cookbook_chunk_reload_at';
const RELOAD_COOLDOWN_MS = 15_000;

function shouldAutoReload(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? '0');
    const now = Date.now();
    if (!Number.isFinite(last) || now - last > RELOAD_COOLDOWN_MS) {
      sessionStorage.setItem(RELOAD_KEY, String(now));
      return true;
    }
  } catch {
    // Ignore sessionStorage errors in restricted contexts.
  }
  return false;
}

export function isChunkLoadError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = `${err.name} ${err.message}`.toLowerCase();
  return (
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('unable to preload css') ||
    msg.includes('chunkloaderror')
  );
}

function ReloadFallback() {
  return (
    <div role="alert" className="mx-auto my-8 flex max-w-lg flex-col items-start gap-3 rounded-2xl border border-line bg-surface p-6">
      <h2 className="font-display text-2xl font-bold">הספר עודכן לגרסה חדשה</h2>
      <p className="text-ink-muted">כדי לפתוח את המסך הזה, יש לרענן את הדף לטעינת הגרסה העדכנית.</p>
      <Button onClick={() => void hardRefresh()}>
        <RefreshCw aria-hidden="true" className="size-5 shrink-0" />
        רענון הדף
      </Button>
    </div>
  );
}

function ErrorFallback({ error }: { error: Error | null }) {
  const [copied, setCopied] = useState(false);
  const details = `${error?.name ?? 'Error'}: ${error?.message ?? 'Unknown error'}`;
  return (
    <div role="alert" className="mx-auto my-8 flex max-w-lg flex-col items-start gap-3 rounded-2xl border border-danger bg-surface p-6">
      <h2 className="font-display text-2xl font-bold">משהו השתבש בהצגת העמוד</h2>
      <p className="text-ink-muted">אפשר לרענן את הדף או להעתיק את פרטי התקלה לבדיקה.</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={() => window.location.reload()}>
          <RefreshCw aria-hidden="true" className="size-5 shrink-0" />
          רענון הדף
        </Button>
        <Button
          onClick={() => {
            void navigator.clipboard?.writeText(details).then(() => setCopied(true));
          }}
        >
          {copied ? <Check aria-hidden="true" className="size-5 shrink-0" /> : <Copy aria-hidden="true" className="size-5 shrink-0" />}
          {copied ? 'פרטי התקלה הועתקו' : 'העתקת פרטי תקלה'}
        </Button>
      </div>
    </div>
  );
}

/**
 * Wraps React.lazy so that when a new deployment replaces chunk hashes on Hosting while a tab is
 * open, navigating to a lazy route automatically triggers a one-time hardRefresh() instead of
 * crashing with a blank screen.
 */
export function lazyWithReload<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await factory();
    } catch (err) {
      if (isChunkLoadError(err) && shouldAutoReload()) {
        void hardRefresh();
        // Keep Suspense on the loading indicator while the browser reloads.
        return new Promise<{ default: T }>(() => {});
      }
      return { default: ReloadFallback as unknown as T };
    }
  });
}

export function installChunkErrorHandler(): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    if (shouldAutoReload()) {
      void hardRefresh();
    }
  });
}

interface BoundaryProps {
  children: ReactNode;
  /**
   * The route: a shown error clears when it changes. Never use it as the React `key`: that
   * unmounts the whole signed-in app on every navigation (all Firestore listeners re-created,
   * pages briefly fed from the local snapshot copy).
   */
  resetKey?: string;
}

interface BoundaryState {
  hasError: boolean;
  error: Error | null;
  resetKey: string | undefined;
}

export class ChunkErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { hasError: false, error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<BoundaryState> {
    return { hasError: true, error };
  }

  static getDerivedStateFromProps(props: BoundaryProps, state: BoundaryState): Partial<BoundaryState> | null {
    return props.resetKey === state.resetKey ? null : { hasError: false, error: null, resetKey: props.resetKey };
  }

  componentDidCatch(error: Error): void {
    if (isChunkLoadError(error) && shouldAutoReload()) {
      void hardRefresh();
    }
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return isChunkLoadError(this.state.error) ? <ReloadFallback /> : <ErrorFallback error={this.state.error} />;
    }
    return this.props.children;
  }
}
