import type { User } from 'firebase/auth';
import { CookingPot, Heart, MessageSquare, Pencil, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { dataErrorMessage } from '../auth/errors';
import { Button, Notice, TextArea, TextField } from '../components/ui';
import { CloudImage } from '../images/CloudImage';
import { PhotoField } from '../images/PhotoField';
import { idToken, photoConfig } from '../images/config';
import { destroyImage } from '../images/upload';
import { ENTRY_PAGE, addComment, addMadeIt, deleteComment, deleteMadeIt, editComment, toggleFavorite, updateMadeIt, useComments, useMadeIt, type Favorites } from './api';
import { useMembers } from '../families/hooks';
import { COMMUNITY_LIMITS, authorLabel, formatEntryDate, isIsoDate, latestFirst, todayIso, type Comment, type MadeIt } from './model';

// Under a recipe (Phase 7 item 2): "הכנתי את זה" with a date, a note and an optional photo, and the
// family's comments. Counts and the latest entries first; "show all" for the rest. Authors edit and
// delete their own; the owner may delete anyone's (moderation).

const LATEST = 3;
const countText = (n: number, one: string, many: (n: string) => string) => (n === 1 ? one : many(n >= ENTRY_PAGE ? `${ENTRY_PAGE}+` : String(n)));

export interface CommunityProps {
  user: User;
  familyId: string;
  recipeId: string;
  recipeTitle: string;
  /** My member doc's displayName, exactly (the rules compare it). */
  myName: string;
  isOwner: boolean;
  /** The name to show for an entry's author (see authorLabel). */
  nameOf: (uid: string, stored: string) => string;
}

export function FavoriteButton({ familyId, uid, recipeId, recipeTitle, favorites }: { familyId: string; uid: string; recipeId: string; recipeTitle: string; favorites: Favorites }) {
  const [error, setError] = useState<string | null>(null);
  if (favorites.status !== 'ready') return null;
  const on = favorites.ids.includes(recipeId);
  return (
    <div className="flex min-w-0 flex-col items-end gap-1" data-print-hide>
      <button
        type="button"
        aria-pressed={on}
        aria-label={`מועדף: ${recipeTitle}`}
        onClick={() => {
          setError(null);
          toggleFavorite(familyId, uid, favorites.ids, recipeId).catch((e: unknown) => setError(dataErrorMessage(e)));
        }}
        className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line bg-surface px-4 font-semibold text-ink hover:border-accent aria-pressed:border-accent aria-pressed:text-accent-strong"
      >
        <Heart aria-hidden="true" className={`size-5 shrink-0 ${on ? 'fill-current' : ''}`} />
        {/* A toggle keeps one name; aria-pressed (and the filled heart) carry the state. */}
        מועדף
      </button>
      {error && <span role="alert" className="text-sm text-danger">{error}</span>}
    </div>
  );
}

function Who({ name, date }: { name: string; date: string }) {
  return (
    <p className="flex min-w-0 flex-wrap gap-x-2 text-sm text-ink-muted">
      <bdi className="font-semibold text-ink">{name || 'בן/בת משפחה'}</bdi>
      {date && <span>{date}</span>}
    </p>
  );
}

function MadeItSection({ user, familyId, recipeId, recipeTitle, myName, isOwner, nameOf }: CommunityProps) {
  const live = useMadeIt(familyId, recipeId);
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const [date, setDate] = useState(todayIso);
  const [note, setNote] = useState('');
  const [imageId, setImageId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; date: string; note: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (live.status === 'error') return <Notice tone="error">{dataErrorMessage(live.error)}</Notice>;
  const entries = live.status === 'ready' ? latestFirst(live.data) : [];
  const shown = all ? entries : entries.slice(0, LATEST);

  async function act(fn: () => Promise<void>, after?: () => void) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      after?.();
    } catch (e) {
      setError(dataErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function cancelNew() {
    // A photo uploaded for an entry that was never saved is removed again (best effort).
    if (imageId && photoConfig) void destroyImage(photoConfig.workerUrl, idToken, familyId, imageId).catch(() => {});
    setImageId(null);
    setNote('');
    setOpen(false);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!isIsoDate(date)) return setError('התאריך לא תקין.');
    // Not awaited for the form: the write lands in the local cache at once (works offline).
    const p = addMadeIt(user, familyId, recipeId, { displayName: myName, date, note, imageId });
    setNote('');
    setImageId(null);
    setOpen(false);
    p.catch((err: unknown) => setError(dataErrorMessage(err)));
  }

  return (
    <section aria-labelledby="madeit-h" className="flex min-w-0 flex-col gap-3" data-testid="madeit">
      <h2 id="madeit-h" className="flex items-center gap-2 text-2xl font-bold">
        <CookingPot aria-hidden="true" className="size-6 shrink-0 text-accent" />
        הכנתי את זה
      </h2>
      <p data-testid="madeit-count">{entries.length ? countText(entries.length, 'הוכן פעם אחת במשפחה', (n) => `הוכן ${n} פעמים במשפחה`) : 'עוד אף אחד לא סימן שהכין את המתכון.'}</p>
      {shown.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-3">
          {shown.map((m: MadeIt) => (
            <li key={m.id} className="flex min-w-0 flex-col gap-2 rounded-xl border border-line p-3" data-testid="madeit-entry">
              <Who name={nameOf(m.uid, m.displayName)} date={formatEntryDate(m.date)} />
              {editing?.id === m.id ? (
                <form
                  className="flex min-w-0 flex-col gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act(() => updateMadeIt(familyId, recipeId, m.id, editing), () => setEditing(null));
                  }}
                >
                  <TextField label="מתי" type="date" required value={editing.date} onChange={(e) => setEditing({ ...editing, date: e.target.value })} />
                  <TextArea label="הערה" maxLength={COMMUNITY_LIMITS.note} value={editing.note} onChange={(e) => setEditing({ ...editing, note: e.target.value })} />
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" variant="primary" disabled={busy}>
                      שמירה
                    </Button>
                    <Button onClick={() => setEditing(null)}>ביטול</Button>
                  </div>
                </form>
              ) : (
                m.note && <p className="break-words whitespace-pre-line">{m.note}</p>
              )}
              {m.imageId && (
                <div className="w-full max-w-xs">
                  <CloudImage publicId={m.imageId} alt={`${recipeTitle}, כפי שהכין/ה ${nameOf(m.uid, m.displayName)}`} aspect={[4, 3]} sizes="20rem" className="rounded-lg" />
                </div>
              )}
              {(m.uid === user.uid || isOwner) && editing?.id !== m.id && (
                <div className="flex flex-wrap gap-2">
                  {m.uid === user.uid && (
                    <Button onClick={() => setEditing({ id: m.id, date: m.date || todayIso(), note: m.note })} aria-label={`עריכה: הכנתי את זה ${formatEntryDate(m.date)}`}>
                      <Pencil aria-hidden="true" className="size-5" />
                      עריכה
                    </Button>
                  )}
                  <Button variant="danger" disabled={busy} onClick={() => void act(() => deleteMadeIt(familyId, recipeId, m))} aria-label={`מחיקה: הכנתי את זה ${formatEntryDate(m.date)}`}>
                    <Trash2 aria-hidden="true" className="size-5" />
                    מחיקה
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {entries.length > LATEST && (
        <Button className="self-start" onClick={() => setAll((a) => !a)} aria-expanded={all}>
          {all ? 'להציג פחות' : `להציג את כל ${entries.length}`}
        </Button>
      )}
      {open ? (
        <form onSubmit={submit} className="flex min-w-0 flex-col gap-3 rounded-xl border border-line bg-sunken p-3" aria-label="הוספת הכנתי את זה">
          <TextField label="מתי הכנת?" type="date" required max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} />
          <TextArea label="הערה (לא חובה)" hint={`עד ${COMMUNITY_LIMITS.note} תווים`} maxLength={COMMUNITY_LIMITS.note} value={note} onChange={(e) => setNote(e.target.value)} />
          <PhotoField familyId={familyId} kind="madeit" value={imageId} onChange={setImageId} label="תמונה של מה שהכנת" testId="madeit-photo" />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary">
              שמירה
            </Button>
            <Button onClick={cancelNew}>ביטול</Button>
          </div>
        </form>
      ) : (
        <Button className="self-start" variant="primary" onClick={() => setOpen(true)}>
          <CookingPot aria-hidden="true" className="size-5" />
          הכנתי את זה
        </Button>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </section>
  );
}

function CommentsSection({ user, familyId, recipeId, myName, isOwner, nameOf }: CommunityProps) {
  const live = useComments(familyId, recipeId);
  const [text, setText] = useState('');
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (live.status === 'error') return <Notice tone="error">{dataErrorMessage(live.error)}</Notice>;
  const comments = live.status === 'ready' ? latestFirst(live.data) : [];
  const shown = all ? comments : comments.slice(0, LATEST);
  const fail = (e: unknown) => setError(dataErrorMessage(e));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    setError(null);
    addComment(user, familyId, recipeId, myName, text).catch(fail);
    setText('');
  }

  return (
    <section aria-labelledby="comments-h" className="flex min-w-0 flex-col gap-3" data-testid="comments">
      <h2 id="comments-h" className="flex items-center gap-2 text-2xl font-bold">
        <MessageSquare aria-hidden="true" className="size-6 shrink-0 text-accent" />
        תגובות
      </h2>
      <p data-testid="comments-count">{comments.length ? countText(comments.length, 'תגובה אחת', (n) => `${n} תגובות`) : 'אין עדיין תגובות.'}</p>
      {shown.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-3">
          {shown.map((c: Comment) => (
            <li key={c.id} className="flex min-w-0 flex-col gap-2 rounded-xl border border-line p-3" data-testid="comment">
              <Who name={nameOf(c.uid, c.displayName)} date={c.createdAt ? new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'short' }).format(c.createdAt) : ''} />
              {editing?.id === c.id ? (
                <form
                  className="flex min-w-0 flex-col gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!editing.text.trim()) return;
                    editComment(familyId, recipeId, c.id, editing.text).catch(fail);
                    setEditing(null);
                  }}
                >
                  <TextArea label="עריכת התגובה" maxLength={COMMUNITY_LIMITS.comment} value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} />
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" variant="primary">
                      שמירה
                    </Button>
                    <Button onClick={() => setEditing(null)}>ביטול</Button>
                  </div>
                </form>
              ) : (
                <p className="break-words whitespace-pre-line">
                  {c.text}
                  {c.editedAt && <span className="text-sm text-ink-muted"> (נערכה)</span>}
                </p>
              )}
              {(c.uid === user.uid || isOwner) && editing?.id !== c.id && (
                <div className="flex flex-wrap gap-2">
                  {c.uid === user.uid && (
                    <Button onClick={() => setEditing({ id: c.id, text: c.text })} aria-label={`עריכה: התגובה של ${nameOf(c.uid, c.displayName)}`}>
                      <Pencil aria-hidden="true" className="size-5" />
                      עריכה
                    </Button>
                  )}
                  <Button variant="danger" onClick={() => deleteComment(familyId, recipeId, c.id).catch(fail)} aria-label={`מחיקה: התגובה של ${nameOf(c.uid, c.displayName)}`}>
                    <Trash2 aria-hidden="true" className="size-5" />
                    מחיקה
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {comments.length > LATEST && (
        <Button className="self-start" onClick={() => setAll((a) => !a)} aria-expanded={all}>
          {all ? 'להציג פחות' : `להציג את כל ${comments.length}`}
        </Button>
      )}
      <form onSubmit={submit} className="flex min-w-0 flex-col gap-2">
        <TextArea label="תגובה חדשה" hint={`עד ${COMMUNITY_LIMITS.comment} תווים`} maxLength={COMMUNITY_LIMITS.comment} rows={3} value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" className="self-start" disabled={!text.trim()}>
          שליחת התגובה
        </Button>
      </form>
      {error && <Notice tone="error">{error}</Notice>}
    </section>
  );
}

export function RecipeCommunity(props: Omit<CommunityProps, 'nameOf'>) {
  // Names come from the member list by uid; the copy stored on an entry is never shown as is.
  const members = useMembers(props.familyId);
  const names = members.status === 'ready' ? new Map(members.data.map((m) => [m.uid, m.displayName ?? ''])) : null;
  const full: CommunityProps = { ...props, nameOf: (uid, stored) => authorLabel(uid, stored, names) };
  return (
    <div data-print-hide className="flex min-w-0 flex-col gap-8 rounded-2xl border border-line bg-surface p-4 shadow-card">
      <MadeItSection {...full} />
      <CommentsSection {...full} />
    </div>
  );
}
