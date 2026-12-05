import { useSyncExternalStore } from 'react';

// Whether the browser says it is online. On its own (not in PwaBanners) so pages can use it
// without pulling in the service-worker registration.

function subscribeOnline(cb: () => void) {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}
