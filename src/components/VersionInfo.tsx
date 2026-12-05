import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { hardRefresh, runUpdateCheck, useUpdateState, type UpdateStatus } from '../pwa/updates';
import { CURRENT_BUILD, formatVersion, updateMessage } from '../pwa/version';
import { Button } from './ui';

const UPDATE_TEXT: Partial<Record<UpdateStatus, string>> = {
  checking: 'בודקים…',
  updating: 'מעדכן…',
  current: 'זו הגרסה העדכנית.',
  offline: 'אין חיבור לרשת. אפשר לבדוק שוב אחר כך.',
  error: 'לא הצלחנו לבדוק עכשיו. אפשר לנסות שוב.',
};

/**
 * Phase 8a item 1: "v1.2.3 · abc1234" and "check for an update" (second click forces a hard refresh).
 * Shown in the settings panel of the header and at the bottom of the help page.
 */
export function VersionInfo({ testId = 'version-info' }: { testId?: string }) {
  const update = useUpdateState();
  const [checkedOnce, setCheckedOnce] = useState(false);
  const text = update.status === 'available' && update.latest ? updateMessage(update.latest, CURRENT_BUILD) : UPDATE_TEXT[update.status];
  function handleClick() {
    if (checkedOnce) {
      void hardRefresh();
      return;
    }
    setCheckedOnce(true);
    void runUpdateCheck();
  }
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid={testId}>
      <p className="text-sm font-semibold text-ink-muted">גרסה</p>
      <p className="font-semibold">
        <bdi dir="ltr">{formatVersion(CURRENT_BUILD)}</bdi>
      </p>
      <Button onClick={handleClick} disabled={update.status === 'checking' || update.status === 'updating'} className="self-start">
        <RefreshCw aria-hidden="true" className="size-5 shrink-0" />
        בדיקת עדכון
      </Button>
      <p role="status" className="text-sm">
        {text ?? ''}
      </p>
    </div>
  );
}
