import { RefreshCw, WifiOff } from 'lucide-react';
import { useEffect } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { Button } from '../components/ui';
import { useOnline } from './online';
import { hardRefresh, useUpdateState, watchForUpdates } from './updates';
import { useAutoUpdate } from './useAutoUpdate';
import { CURRENT_BUILD, updateMessage } from './version';

/**
 * Offline notice and "new version" prompt (PLAN.md §4 item 7, §13ג item 1). The service worker
 * itself stays a prompt (registerType: 'prompt'): a new worker never takes over mid-edit. Coming
 * back to the window re-reads /version.json, so the prompt names both versions. When the app is
 * opened, or the window returns after a minute or more away, and the person is not in the middle
 * of something, useAutoUpdate asks for that refresh by itself; otherwise the banner stays.
 */
export function PwaBanners() {
  const online = useOnline();
  const update = useUpdateState();
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({ immediate: true });
  useEffect(() => watchForUpdates(), []);
  useAutoUpdate({ needRefresh, updateServiceWorker });

  // A waiting service worker, or (no worker controls this tab) a newer version.json.
  const controlled = typeof navigator !== 'undefined' && Boolean(navigator.serviceWorker?.controller);
  const newer = update.status === 'available' && update.latest ? update.latest : null;
  const showUpdate = needRefresh || (newer !== null && !controlled);
  if (online && !showUpdate) return null;
  return (
    <div className="flex min-w-0 flex-col gap-2 border-b border-line bg-sunken px-4 py-2">
      {!online && (
        <p role="status" className="mx-auto flex w-full max-w-6xl min-w-0 items-center gap-2 text-base" data-testid="offline-banner">
          <WifiOff aria-hidden="true" className="size-5 shrink-0" />
          <span className="min-w-0">אין חיבור לרשת. רואים את המתכונים ששמורים במכשיר, ושינויים יישמרו כשהחיבור יחזור.</span>
        </p>
      )}
      {showUpdate && (
        <div role="status" className="mx-auto flex w-full max-w-6xl min-w-0 flex-wrap items-center gap-3" data-testid="update-banner">
          <span className="min-w-0">{newer ? `${updateMessage(newer, CURRENT_BUILD)}.` : 'יש גרסה חדשה של הספר.'}</span>
          <Button onClick={() => (needRefresh ? void updateServiceWorker(true) : void hardRefresh())}>
            <RefreshCw aria-hidden="true" className="size-5" />
            רענון
          </Button>
        </div>
      )}
    </div>
  );
}
