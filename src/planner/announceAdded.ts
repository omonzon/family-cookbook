import { dataErrorMessage } from '../auth/errors';
import { dismissToast, showToast, toastEpoch } from '../components/toastStore';

/**
 * UX C4: "נוסף לתכנון השבועי" with a link to the planner. The write is not awaited (it lands in the
 * local cache at once), so if the server refuses it the bar is replaced by an error instead of
 * staying as a promise nobody keeps.
 */
export function announceAdded(written: Promise<unknown>): void {
  const epoch = toastEpoch(); // a refusal after a sign-out is not shown to the next person (L4)
  const id = showToast({ epoch, key: 'plan-added', message: 'נוסף לתכנון השבועי', durationMs: 8000, action: { label: 'לתכנון', href: '#/planner' } });
  written.catch((e: unknown) => {
    dismissToast(id);
    showToast({ epoch, key: 'plan-add-failed', message: `ההוספה לתכנון השבועי נכשלה: ${dataErrorMessage(e).replace(/\.$/, '')}.`, tone: 'error', durationMs: null });
  });
}
