import type { User } from 'firebase/auth';
import { Inbox } from 'lucide-react';
import { useMemo, useState } from 'react';
import { dataErrorMessage } from '../auth/errors';
import { Button, Notice, Panel } from '../components/ui';
import { revokeTransfer, unblockSender, useBlockedSenders, useFamilyOutbox, useOutbox } from './hooks';
import { outboxState, sortOutbox, type Transfer } from './model';

// Item 6 (c, d): in the family settings, the recipes I sent (with their state) and the senders I
// blocked. Both are mine only (the Rules: fromUid == me; users/{me}/blockedSenders).

const dateFmt = new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'long' });

function stateText(t: Transfer, now: number): string {
  const s = outboxState(t, now);
  if (s.kind === 'accepted') return s.count === 1 ? 'נשמר מתכון אחד' : `נשמרו ${s.count} מתכונים`;
  if (s.kind === 'notSaved') return 'לא נשמר';
  return t.expiresAt ? `ממתין לאישור עד ${dateFmt.format(t.expiresAt)}` : 'ממתין לאישור';
}

export function OutboxPanel({ user, familyId, isOwner }: { user: User; familyId?: string | null; isOwner?: boolean }) {
  const outbox = useOutbox(user.uid);
  const familyOutbox = useFamilyOutbox(isOwner && familyId ? familyId : null);
  const [now] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const merged = useMemo(() => {
    const byId = new Map<string, Transfer>();
    if (outbox.status === 'ready') for (const t of outbox.data) byId.set(t.id, t);
    if (familyOutbox.status === 'ready') for (const t of familyOutbox.data) byId.set(t.id, t);
    return sortOutbox([...byId.values()]);
  }, [outbox, familyOutbox]);
  if ((outbox.status !== 'ready' && familyOutbox.status !== 'ready') || merged.length === 0) return null;
  return (
    <Panel title="מתכונים ששלחתם לספרים אחרים">
      <ul className="flex min-w-0 flex-col" aria-label="מתכונים ששלחתם">
        {merged.map((t) => {
          const pending = outboxState(t, now).kind === 'pending';
          return (
            <li key={t.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-line py-3 last:border-b-0" data-testid="outbox-row">
              <div className="min-w-0">
                <p className="font-semibold break-words">
                  <bdi dir="ltr">{t.toEmail}</bdi>
                </p>
                <p className="text-sm text-ink-muted">
                  {t.fromUid !== user.uid ? `שלח/ה: ${t.fromName || t.fromEmail} · ` : ''}
                  {t.recipeCount} מתכונים{t.parts > 1 ? ` (חלק ${t.part} מתוך ${t.parts})` : ''}
                  {t.createdAt ? ` · נשלח ב-${dateFmt.format(t.createdAt)}` : ''} · {stateText(t, now)}
                </p>
              </div>
              <Button
                variant={pending ? 'danger' : 'secondary'}
                aria-label={`${pending ? 'ביטול השליחה' : 'הסרה מהרשימה'}: ${t.toEmail}`}
                onClick={() => revokeTransfer(t.id).catch((e: unknown) => setError(dataErrorMessage(e)))}
              >
                {pending ? 'ביטול השליחה' : 'הסרה מהרשימה'}
              </Button>
            </li>
          );
        })}
      </ul>
      {error && <Notice tone="error">{error}</Notice>}
    </Panel>
  );
}

export function BlockedSendersPanel({ user }: { user: User }) {
  const blocked = useBlockedSenders(user.uid);
  const [error, setError] = useState<string | null>(null);
  if (blocked.status !== 'ready' || blocked.data.length === 0) return null;
  return (
    <Panel title="שולחים שחסמתם">
      <p className="text-sm text-ink-muted">מתכונים מהשולחים האלה לא מוצגים לכם.</p>
      <ul className="flex min-w-0 flex-col" aria-label="שולחים שחסמתם">
        {blocked.data.map((b) => (
          <li key={b.uid} className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-line py-3 last:border-b-0">
            <p className="min-w-0 font-semibold break-words">{b.label || 'שולח/ת בלי שם'}</p>
            <Button aria-label={`ביטול החסימה: ${b.label || 'שולח/ת בלי שם'}`} onClick={() => unblockSender(user.uid, b.uid).catch((e: unknown) => setError(dataErrorMessage(e)))}>
              ביטול החסימה
            </Button>
          </li>
        ))}
      </ul>
      {error && <Notice tone="error">{error}</Notice>}
    </Panel>
  );
}

/** Item 6 (b): the banner for owners and editors when recipes wait for them. */
export function TransfersBanner({ count, onOpen }: { count: number; onOpen: () => void }) {
  if (count <= 0) return null;
  return (
    <div role="status" className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-accent bg-sunken px-4 py-3" data-testid="transfers-banner">
      <p className="flex min-w-0 items-center gap-2 font-semibold break-words">
        <Inbox aria-hidden="true" className="size-5 shrink-0" />
        {count === 1 ? 'משפחה אחרת שלחה לכם מתכונים' : `יש ${count} משלוחים של מתכונים ממשפחות אחרות`}
      </p>
      <Button variant="primary" onClick={onOpen}>
        צפייה ואישור
      </Button>
    </div>
  );
}
