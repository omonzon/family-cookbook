import type { User } from 'firebase/auth';
import { Send } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { dataErrorMessage } from '../auth/errors';
import { Dialog } from '../components/Dialog';
import { Button, Notice, SelectField, TextField } from '../components/ui';
import { useFamilies, useMyMemberships } from '../families/hooks';
import { db } from '../firebase/db';
import type { Recipe } from '../model/recipe';
import { TooManyRecipesError, prepareTransfer, type PreparedTransfer } from '../model/transferSchema';
import type { OptionLists } from '../options/hooks';
import { TransferEmailError, TransferLimitError, TransferNotVerifiedError, TransferSelfError, sendTransfersIn } from './api';
import { RECIPES_PER_SEND, TRANSFER_DAYS } from './model';

// Item 6 (a): sending recipes to another family's book. The person writes the address of the
// receiving book's manager; nothing is looked up, and the same message follows whatever the address.

export const SHARE_NOTICE = 'המתכונים כולל הסיפור, ממי המתכון והתמונות, ושם ואימייל שלכם ושם הספר יוצגו למנהלים ולעורכים של הספר המקבל; כלום לא נשמר שם בלי אישור';
export const SENT_MESSAGE = `נשלח. אם הכתובת שייכת למנהל/ת של ספר משפחתי, המתכונים יחכו שם לאישור עד ${TRANSFER_DAYS} יום. אפשר לראות מה שלחתם ב״ניהול המשפחה״.`;

const KNOWN = [TransferEmailError, TransferLimitError, TransferNotVerifiedError, TransferSelfError, TooManyRecipesError];

export function SendDialog({
  user,
  familyId,
  candidates,
  options,
  heading,
  onClose,
}: {
  user: User;
  familyId: string;
  /** The recipes on offer (all ticked when there are at most 50). */
  candidates: readonly Recipe[];
  options: OptionLists;
  /** What the list is ("המתכונים שמוצגים לפי החיפוש והסינון"). */
  heading: string;
  onClose: () => void;
}) {
  const [email, setEmail] = useState('');
  const [includeStory, setIncludeStory] = useState(true);
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(candidates.length <= RECIPES_PER_SEND ? candidates.map((r) => r.id) : []));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<PreparedTransfer['skipped'] | null>(null);
  const [targetFamilyId, setTargetFamilyId] = useState('');
  const [copyBusy, setCopyBusy] = useState(false);
  const [copyMessage, setCopyMessage] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

  const memberships = useMyMemberships(user.uid);
  const editableIdSet = new Set(
    memberships.status === 'ready'
      ? memberships.data
          .filter((m) => m.familyId !== familyId && (m.role === 'owner' || m.role === 'editor'))
          .map((m) => m.familyId)
      : [],
  );
  const allFamilyIds = memberships.status === 'ready' ? memberships.data.map((m) => m.familyId).sort() : [];
  const families = useFamilies(allFamilyIds);
  const allFamilies = families.status === 'ready' ? families.data : [];
  const editableBooks = allFamilies.filter((f) => editableIdSet.has(f.id));
  const fromFamilyName = allFamilies.find((f) => f.id === familyId)?.name ?? '';
  const effectiveTargetId = editableBooks.some((f) => f.id === targetFamilyId) ? targetFamilyId : (editableBooks[0]?.id ?? '');

  const chosen = candidates.filter((r) => picked.has(r.id));
  const tooMany = chosen.length > RECIPES_PER_SEND;
  const allOn = chosen.length === candidates.length && candidates.length > 0;

  async function handleDirectCopy() {
    if (!effectiveTargetId || chosen.length === 0) return;
    setCopyError(null);
    setCopyMessage(null);
    setCopyBusy(true);
    try {
      const targetName = editableBooks.find((f) => f.id === effectiveTargetId)?.name ?? '';
      const { copyRecipesToMyFamily } = await import('./directCopy');
      const res = await copyRecipesToMyFamily(user, { id: familyId, name: fromFamilyName }, effectiveTargetId, chosen, options);
      if (res.copied === 0) {
        setCopyError('אף אחד מהמתכונים שנבחרו לא הועתק (חסרים בו פרטים או שהוא לא תקין).');
        return;
      }
      const skippedNote = res.skipped > 0 ? ` (${res.skipped} דולגו)` : '';
      const countText = res.copied === 1 ? 'הועתק מתכון אחד' : `הועתקו ${res.copied} מתכונים`;
      // F1: an old copy can show a photo its book no longer has a share record for; it was left out.
      const photosNote =
        res.photosDropped === 0 ? '' : res.photosDropped === 1 ? ' תמונה אחת לא הועתקה.' : ` ${res.photosDropped} תמונות לא הועתקו.`;
      setCopyMessage(`${countText} לספר "${targetName}"${skippedNote}.${photosNote}`);
    } catch (e) {
      setCopyError(dataErrorMessage(e));
    } finally {
      setCopyBusy(false);
    }
  }

  function toggle(id: string) {
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const prepared = prepareTransfer(chosen, options, { includeStory });
      if (prepared.docs.length === 0) {
        setError('אף אחד מהמתכונים שנבחרו לא יכול להישלח (חסר בו שם, או שהוא גדול מדי).');
        return;
      }
      await sendTransfersIn(db, { uid: user.uid, email: user.email, emailVerified: user.emailVerified }, familyId, email, prepared.docs);
      setSent(prepared.skipped);
    } catch (e) {
      setError(KNOWN.some((k) => e instanceof k) ? (e as Error).message : dataErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="שליחת מתכונים לספר של משפחה אחרת" onClose={onClose}>
      {sent ? (
        <div className="flex min-w-0 flex-col gap-3" data-testid="transfer-sent">
          <Notice tone="success">{SENT_MESSAGE}</Notice>
          {sent.length > 0 && <SkippedList skipped={sent} />}
          <Button variant="primary" className="self-start" onClick={onClose} data-autofocus>
            סגירה
          </Button>
        </div>
      ) : (
        <div className="flex min-w-0 flex-col gap-4">
          {editableBooks.length > 0 && (
            <section
              data-testid="direct-copy-section"
              className="flex min-w-0 flex-col gap-3 rounded-xl border border-line bg-sunken p-4"
            >
              <h3 className="text-base font-bold">העתקה ישירה לספר אחר שלכם (ללא שכפול תמונות)</h3>
              <SelectField label="ספר יעד" value={effectiveTargetId} onChange={(e) => setTargetFamilyId(e.target.value)}>
                {editableBooks.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </SelectField>
              {copyError && <Notice tone="error">{copyError}</Notice>}
              {copyMessage && <Notice tone="success">{copyMessage}</Notice>}
              <Button
                type="button"
                variant="primary"
                className="self-start"
                data-testid="direct-copy-btn"
                disabled={copyBusy || busy || chosen.length === 0 || !effectiveTargetId}
                onClick={() => void handleDirectCopy()}
              >
                {copyBusy ? 'מעתיקים…' : 'העתקה לספר שנבחר'}
              </Button>
            </section>
          )}
          <form onSubmit={(ev) => void submit(ev)} className="flex min-w-0 flex-col gap-4">
          <TextField
            label="המייל של מנהל/ת הספר המקבל"
            type="email"
            name="transferEmail"
            dir="ltr"
            required
            autoComplete="off"
            maxLength={254}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            data-autofocus
          />
          <label className="flex min-h-11 min-w-0 items-start gap-3">
            <input type="checkbox" checked={includeStory} onChange={(e) => setIncludeStory(e.target.checked)} className="mt-1 size-5 shrink-0 accent-accent" />
            <span className="min-w-0 font-semibold">לשלוח גם את הסיפור ואת ״ממי המתכון״</span>
          </label>
          <p className="text-sm break-words text-ink-muted" data-testid="transfer-share-notice">
            {SHARE_NOTICE}
          </p>
          <fieldset className="flex min-w-0 flex-col gap-1">
            <legend className="mb-1 text-base font-semibold break-words">{heading}</legend>
            <label className="flex min-h-11 min-w-0 items-center gap-3 border-b border-line">
              <input
                type="checkbox"
                checked={allOn}
                onChange={() => setPicked(allOn ? new Set() : new Set(candidates.map((r) => r.id)))}
                className="size-5 shrink-0 accent-accent"
              />
              <span className="min-w-0 font-semibold">בחירת הכול ({candidates.length})</span>
            </label>
            <ul className="flex min-w-0 flex-col" aria-label="המתכונים לשליחה">
              {candidates.map((r) => (
                <li key={r.id} className="min-w-0">
                  <label className="flex min-h-11 min-w-0 items-center gap-3">
                    <input type="checkbox" checked={picked.has(r.id)} onChange={() => toggle(r.id)} className="size-5 shrink-0 accent-accent" />
                    <span className="min-w-0 break-words">{r.title || 'ללא שם'}</span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
          <p role="status" className="text-sm text-ink-muted">
            נבחרו {chosen.length} מתכונים{tooMany ? `. אפשר לשלוח עד ${RECIPES_PER_SEND} בבת אחת.` : ''}
          </p>
          {error && <Notice tone="error">{error}</Notice>}
          <Button type="submit" variant="primary" className="self-start" disabled={busy || copyBusy || chosen.length === 0 || tooMany || !email.trim()}>
            <Send aria-hidden="true" className="size-5 shrink-0" />
            {busy ? 'שולחים…' : `שליחת ${chosen.length} מתכונים`}
          </Button>
        </form>
        </div>
      )}
    </Dialog>
  );
}

function SkippedList({ skipped }: { skipped: PreparedTransfer['skipped'] }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className="font-semibold">לא נשלחו:</p>
      <ul className="flex min-w-0 list-disc flex-col gap-1 ps-6">
        {skipped.map((s, i) => (
          <li key={i} className="break-words">
            {s.title || 'ללא שם'} ({s.reason === 'too-large' ? 'גדול מדי' : 'חסרים בו פרטים'})
          </li>
        ))}
      </ul>
    </div>
  );
}

export default SendDialog;
