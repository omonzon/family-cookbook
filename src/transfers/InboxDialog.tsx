import type { User } from 'firebase/auth';
import { getDocFromServer } from 'firebase/firestore';
import { Ban, Check, Inbox, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { dataErrorMessage } from '../auth/errors';
import { Dialog } from '../components/Dialog';
import { Button, Notice, SelectField } from '../components/ui';
import { selectFamily, type Family, type Role } from '../families/api';
import { idToken, photoConfig } from '../images/config';
import { copyTransferImages } from '../images/upload';
import type { OptionItem } from '../model/options';
import { parseTransferRecipe, type TransferRecipe } from '../model/transferSchema';
import { addOption } from '../options/api';
import type { OptionLists } from '../options/hooks';
import { recipeRef, startCreateRecipe } from '../recipes/api';
import { blockSender, claimTransfer, declineTransfer, acceptTransfer } from './hooks';
import { senderLine, type Transfer } from './model';
import { saveTransfer, type RecipeSaveResult, type TransferSaveDeps, type TransferSaveOutcome } from './save';

// Item 6 (b): the receiving side. Transfers sent to my address wait for an owner to pick the book
// (claim); transfers in the open book wait for an owner or editor to approve them. Everything shown
// comes from another family: re-validated, rendered as text only.

const dateFmt = new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'long' });
const WRITE_TIMEOUT_MS = 45_000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

function SenderInfo({ t }: { t: Transfer }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5" data-testid="transfer-sender">
      <p className="font-semibold break-words">{t.fromName.trim() || 'בלי שם'}</p>
      <p className="text-sm break-words text-ink-muted">
        <bdi dir="ltr">{t.fromEmail}</bdi>
      </p>
      <p className="text-sm break-words text-ink-muted">מהספר: {t.fromFamilyName.trim() || 'בלי שם'}</p>
    </div>
  );
}

const countText = (t: Transfer) => `${t.recipes.length} מתכונים${t.parts > 1 ? ` (חלק ${t.part} מתוך ${t.parts})` : ''}${t.expiresAt ? ` · ממתין עד ${dateFmt.format(t.expiresAt)}` : ''}`;

export function InboxDialog({
  user,
  family,
  role,
  ownedBooks,
  unclaimed,
  book,
  options,
  onClose,
}: {
  user: User;
  family: Family;
  role: Role;
  /** The books I manage (only owners claim). */
  ownedBooks: readonly Family[];
  unclaimed: readonly Transfer[];
  book: readonly Transfer[];
  options: OptionLists | null;
  onClose: () => void;
}) {
  // A snapshot: once accepted, the transfer leaves the live list, but its results stay on screen.
  const [open, setOpen] = useState<Transfer | null>(null);
  return (
    <Dialog title={open ? 'אישור מתכונים שנשלחו לספר' : 'מתכונים שנשלחו אליכם'} onClose={onClose}>
      {open ? (
        <Approve key={open.id} user={user} family={family} transfer={open} options={options} onBack={() => setOpen(null)} />
      ) : (
        <div className="flex min-w-0 flex-col gap-5">
          {unclaimed.length > 0 && (
            <section className="flex min-w-0 flex-col gap-3" aria-labelledby="tr-unclaimed">
              <h3 id="tr-unclaimed" className="text-lg font-bold">
                נשלחו לכתובת שלכם
              </h3>
              <p className="text-sm text-ink-muted">בחרו לאיזה ספר שאתם מנהלים הם יגיעו. אחר כך תוכלו לבחור אילו מתכונים לשמור.</p>
              <ul className="flex min-w-0 flex-col gap-3">
                {unclaimed.map((t) => (
                  <Claim key={t.id} user={user} transfer={t} ownedBooks={ownedBooks} currentId={family.id} />
                ))}
              </ul>
            </section>
          )}
          {(role === 'owner' || role === 'editor') && (
            <section className="flex min-w-0 flex-col gap-3" aria-labelledby="tr-book">
              <h3 id="tr-book" className="text-lg font-bold break-words">
                ממתינים לאישור ב{family.name}
              </h3>
              {book.length === 0 ? (
                <p className="text-ink-muted">אין כרגע מתכונים שממתינים בספר הזה.</p>
              ) : (
                <ul className="flex min-w-0 flex-col gap-3">
                  {book.map((t) => (
                    <li key={t.id} className="flex min-w-0 flex-col gap-2 rounded-xl border border-line p-3">
                      <SenderInfo t={t} />
                      <p className="text-sm text-ink-muted">{countText(t)}</p>
                      <Button variant="primary" className="self-start" onClick={() => setOpen(t)}>
                        <Inbox aria-hidden="true" className="size-5 shrink-0" />
                        צפייה ואישור
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      )}
    </Dialog>
  );
}

function DeclineAndBlock({ user, transfer, onDone }: { user: User; transfer: Transfer; onDone?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(block: boolean) {
    const who = senderLine(transfer, 80);
    const ask = block ? `לחסום את ${who}? לא תראו יותר מתכונים ממנו/ממנה, והשליחה הזאת תידחה. השולח/ת לא יקבל/תקבל הודעה.` : 'לדחות את המתכונים? כלום לא יישמר בספר.';
    if (!window.confirm(ask)) return;
    setBusy(true);
    setError(null);
    try {
      if (block) await blockSender(user.uid, transfer.fromUid, who);
      await declineTransfer(transfer, user.uid);
      onDone?.();
    } catch (e) {
      setError(dataErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void run(false)}>
          <X aria-hidden="true" className="size-5 shrink-0" />
          דחייה
        </Button>
        <Button variant="danger" disabled={busy} onClick={() => void run(true)}>
          <Ban aria-hidden="true" className="size-5 shrink-0" />
          חסימת השולח/ת
        </Button>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}

function Claim({ user, transfer, ownedBooks, currentId }: { user: User; transfer: Transfer; ownedBooks: readonly Family[]; currentId: string }) {
  const [target, setTarget] = useState(() => (ownedBooks.some((f) => f.id === currentId) ? currentId : (ownedBooks[0]?.id ?? '')));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function claim() {
    if (!ownedBooks.some((f) => f.id === target)) return;
    setBusy(true);
    setError(null);
    try {
      await claimTransfer(transfer.id, target);
      // The approval happens in that book: open it.
      if (target !== currentId) await selectFamily(user.uid, target);
    } catch (e) {
      setError(dataErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-xl border border-line p-3">
      <SenderInfo t={transfer} />
      <p className="text-sm text-ink-muted">{countText(transfer)}</p>
      {ownedBooks.length === 0 ? (
        <p className="text-ink-muted">רק מנהל/ת של ספר יכול/ה לקבל מתכונים לספר.</p>
      ) : (
        <div className="flex min-w-0 flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1">
            <SelectField label="לאיזה ספר?" value={target} onChange={(e) => setTarget(e.target.value)}>
              {ownedBooks.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </SelectField>
          </div>
          <Button variant="primary" disabled={busy || !target} onClick={() => void claim()}>
            <Check aria-hidden="true" className="size-5 shrink-0" />
            קבלה לספר
          </Button>
        </div>
      )}
      <DeclineAndBlock user={user} transfer={transfer} />
      {error && <Notice tone="error">{error}</Notice>}
    </li>
  );
}

interface Row {
  index: number;
  title: string;
  recipe: TransferRecipe | null;
}

const rawTitle = (raw: unknown): string => {
  const c = (raw as { content?: { title?: unknown } } | null)?.content;
  return typeof c?.title === 'string' ? c.title.slice(0, 200) : '';
};

const STATUS_TEXT: Record<RecipeSaveResult['status'], string> = {
  saved: 'נשמר',
  already: 'כבר נשמר קודם',
  failed: 'לא נשמר',
  invalid: 'לא ניתן לשמור',
};

export function Approve({ user, family, transfer, options, onBack }: { user: User; family: Family; transfer: Transfer; options: OptionLists | null; onBack: () => void }) {
  const rows: Row[] = useMemo(() => transfer.recipes.map((raw, index) => ({ index, title: rawTitle(raw), recipe: parseTransferRecipe(raw) })), [transfer.recipes]);
  const valid = rows.filter((r) => r.recipe);
  const [picked, setPicked] = useState<ReadonlySet<number>>(() => new Set(valid.map((r) => r.index)));
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<TransferSaveOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const extraUnits = useRef<OptionItem[]>([]);
  const allOn = valid.length > 0 && valid.every((r) => picked.has(r.index));
  const chosen = valid.filter((r) => picked.has(r.index));
  const resultOf = (i: number) => outcome?.results.find((r) => r.index === i);

  function toggle(i: number) {
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(i)) n.delete(i);
      else n.add(i);
      return n;
    });
  }

  async function save() {
    if (!options) return;
    setBusy(true);
    setError(null);
    const deps: TransferSaveDeps = {
      exists: async (id) => (await getDocFromServer(recipeRef(family.id, id))).exists(),
      create: (id, content, source) => withTimeout(startCreateRecipe(user, family.id, content, source, undefined, undefined, id).done, WRITE_TIMEOUT_MS),
      addUnit: (label, order) => addOption(family.id, 'unit', label, order),
      copyImages: (ids) => (photoConfig ? copyTransferImages(photoConfig.workerUrl, idToken, { transferId: transfer.id, familyId: family.id, publicIds: ids }) : Promise.resolve({})),
      accept: (count) => acceptTransfer(transfer.id, user.uid, count),
    };
    try {
      const lists = { ...options, unit: [...options.unit, ...extraUnits.current.filter((u) => !options.unit.some((o) => o.id === u.id))] };
      const out = await saveTransfer(
        { transfer, familyId: family.id, selected: chosen.flatMap((r) => (r.recipe ? [{ index: r.index, title: r.title, recipe: r.recipe }] : [])), lists },
        deps,
      );
      extraUnits.current.push(...out.createdUnits);
      setOutcome(out);
    } catch (e) {
      setError(dataErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (outcome?.accepted) {
    const n = outcome.results.length;
    return (
      <div className="flex min-w-0 flex-col gap-3" data-testid="transfer-accepted">
        <Notice tone="success">{n === 1 ? 'המתכון נשמר בספר.' : `${n} מתכונים נשמרו בספר.`}</Notice>
        <ResultList rows={rows} outcome={outcome} />
        <Button className="self-start" onClick={onBack} data-autofocus>
          חזרה לרשימה
        </Button>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Button className="self-start" onClick={onBack}>
        חזרה לרשימה
      </Button>
      <SenderInfo t={transfer} />
      <p className="text-sm text-ink-muted">נשמרים עותקים חדשים בספר {family.name}. המקור בספר השולח לא משתנה.</p>
      <fieldset className="flex min-w-0 flex-col gap-1">
        <legend className="mb-1 text-base font-semibold">אילו מתכונים לשמור?</legend>
        <label className="flex min-h-11 min-w-0 items-center gap-3 border-b border-line">
          <input type="checkbox" checked={allOn} disabled={busy || valid.length === 0} onChange={() => setPicked(allOn ? new Set() : new Set(valid.map((r) => r.index)))} className="size-5 shrink-0 accent-accent" />
          <span className="min-w-0 font-semibold">בחירת הכול ({valid.length})</span>
        </label>
        <ul className="flex min-w-0 flex-col" aria-label="המתכונים שנשלחו" data-testid="transfer-recipes">
          {rows.map((r) => {
            const res = resultOf(r.index);
            const saved = res?.status === 'saved' || res?.status === 'already';
            return (
              <li key={r.index} className="flex min-w-0 flex-col gap-0.5 border-b border-line py-2 last:border-b-0">
                <label className="flex min-h-11 min-w-0 items-center gap-3">
                  <input type="checkbox" checked={r.recipe !== null && picked.has(r.index)} disabled={busy || r.recipe === null || saved} onChange={() => toggle(r.index)} className="size-5 shrink-0 accent-accent" />
                  <span className="min-w-0 font-semibold break-words">{r.title || 'ללא שם'}</span>
                </label>
                {r.recipe ? (
                  <p className="ps-8 text-sm break-words text-ink-muted">
                    {r.recipe.content.ingredientGroups.reduce((n, g) => n + g.items.length, 0)} רכיבים · {r.recipe.content.steps.length} שלבים
                    {r.recipe.content.fromPerson ? ` · ממי: ${r.recipe.content.fromPerson}` : ''}
                  </p>
                ) : (
                  <p className="ps-8 text-sm text-danger">לא ניתן לשמור את המתכון הזה: הנתונים שהגיעו פגומים.</p>
                )}
                {res && <ResultLine res={res} />}
              </li>
            );
          })}
        </ul>
      </fieldset>
      {outcome && !outcome.accepted && (
        <Notice tone="error">
          {outcome.acceptFailed
            ? 'המתכונים נשמרו, אבל לא הצלחנו לסמן את השליחה כמאושרת. נסו שוב.'
            : 'חלק מהמתכונים לא נשמרו. השליחה נשארת ממתינה: אפשר לנסות שוב, ומה שכבר נשמר לא יישמר פעמיים.'}
        </Notice>
      )}
      {!options && <Notice>טוענים את הקטגוריות של הספר…</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button variant="primary" disabled={busy || !options || chosen.length === 0} onClick={() => void save()}>
          <Check aria-hidden="true" className="size-5 shrink-0" />
          {busy ? 'שומרים…' : outcome ? 'ניסיון נוסף' : `שמירה בספר (${chosen.length})`}
        </Button>
      </div>
      <DeclineAndBlock user={user} transfer={transfer} onDone={onBack} />
    </div>
  );
}

function ResultLine({ res }: { res: RecipeSaveResult }) {
  return (
    <div className="ps-8 text-sm break-words" role="status">
      <span className={res.status === 'saved' || res.status === 'already' ? 'font-semibold text-ink' : 'font-semibold text-danger'}>{STATUS_TEXT[res.status]}</span>
      {res.lostImages > 0 && <span className="text-ink-muted"> · {res.lostImages === 1 ? 'תמונה אחת לא הועתקה' : `${res.lostImages} תמונות לא הועתקו`}</span>}
      {res.droppedTags.length > 0 && <span className="block text-ink-muted">קטגוריות שאין בספר שלכם ולא נשמרו: {res.droppedTags.join(', ')}</span>}
    </div>
  );
}

function ResultList({ rows, outcome }: { rows: readonly Row[]; outcome: TransferSaveOutcome }) {
  return (
    <ul className="flex min-w-0 flex-col gap-2" aria-label="תוצאות השמירה">
      {outcome.results.map((res) => (
        <li key={res.index} className="min-w-0">
          <p className="font-semibold break-words">{rows.find((r) => r.index === res.index)?.title || 'ללא שם'}</p>
          <ResultLine res={res} />
        </li>
      ))}
    </ul>
  );
}

export default InboxDialog;
