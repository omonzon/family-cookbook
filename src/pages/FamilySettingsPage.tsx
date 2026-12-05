import type { User } from 'firebase/auth';
import { MessageCircle } from 'lucide-react';
import { Suspense, lazy, useId, useState, type FormEvent, type ReactNode } from 'react';
import { dataErrorMessage } from '../auth/errors';
import { Button, Notice, Panel, SelectField, TextField } from '../components/ui';
import {
  INVITE_DAYS,
  ROLE_LABELS,
  createInvite,
  inviteLink,
  leaveFamily,
  removeMember,
  bookInviteLink,
  resendBookInvite,
  resendInvite,
  revokeBookInvite,
  sendBookInvite,
  revokeInvite,
  setKitniyotOnPassover,
  setMemberRole,
  unblockMember,
  type BookInvite,
  type Family,
  type Invite,
  type Member,
  type Role,
} from '../families/api';
import { BOOK_INVITE_LIMIT, BookInviteLimitError, BookInviteSelfError } from '../families/bookInvites';
import { useBlockedMembers, useInvites, useMembers, useMyBookInvites } from '../families/hooks';
import { canDemote, checkLeave } from '../families/managers';
import { InviteGoneError, InviteUsedError, inviteRoleFor } from '../families/invites';
import { buildWhatsAppInviteMessage } from '../families/whatsappInvite';
import { CopyLink, WhatsAppInviteComposer } from '../families/WhatsAppInviteComposer';
import { BlockedSendersPanel, OutboxPanel } from '../transfers/TransferPanels';

// Phase 7: export/import (Zod and the whole-family reader load only here).
const BackupPanel = lazy(() => import('../backup/BackupPanel'));

const dateFmt = new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

function InviteForm({ user, family }: { user: User; family: Family }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Invite['role']>('editor');
  const [link, setLink] = useState<{ url: string; openInvite: boolean } | null>(null);
  const [whatsAppText, setWhatsAppText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const roleNoteId = useId();
  // An open link (no email) lets whoever holds it join, so it is viewer-only (the Rules agree).
  const openLink = email.trim() === '';
  const effectiveRole = inviteRoleFor(email, role);

  async function generateInvite(openWhatsAppComposer: boolean) {
    setBusy(true);
    setError(null);
    setLink(null);
    if (!openWhatsAppComposer) setWhatsAppText(null);
    const trimmed = email.trim();
    try {
      const id = await createInvite(user, family, trimmed, effectiveRole);
      const url = inviteLink(family.id, id);
      setLink({ url, openInvite: trimmed === '' });
      if (openWhatsAppComposer) {
        setWhatsAppText(buildWhatsAppInviteMessage(family.name, effectiveRole, url));
      }
      setEmail('');
    } catch (e) {
      setError(dataErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function submit(ev: FormEvent) {
    ev.preventDefault();
    void generateInvite(false);
  }

  return (
    <Panel title="הזמנת בן או בת משפחה">
      <form onSubmit={submit} className="flex min-w-0 flex-col gap-4">
        <TextField
          label="המייל של המוזמן/ת"
          type="email"
          name="inviteEmail"
          dir="ltr"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          hint={`אפשר להזין מייל להזמנה אישית, או להשאיר ריק ליצירת קישור פתוח לכל בני המשפחה (תקף ${INVITE_DAYS} ימים).`}
        />
        <SelectField
          label="הרשאה"
          name="inviteRole"
          value={effectiveRole}
          disabled={openLink}
          aria-describedby={openLink ? roleNoteId : undefined}
          onChange={(e) => setRole(e.target.value as Invite['role'])}
        >
          <option value="editor">{ROLE_LABELS.editor}: מוסיפים ועורכים מתכונים</option>
          <option value="viewer">{ROLE_LABELS.viewer}</option>
        </SelectField>
        {openLink && (
          <p id={roleNoteId} className="text-sm text-ink-muted">
            קישור פתוח מצרף בהרשאת צפייה בלבד. כדי לתת הרשאת עריכה, הזינו את המייל של המוזמן/ת.
          </p>
        )}
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" disabled={busy}>
            יצירת קישור הזמנה
          </Button>
          <Button
            type="button"
            disabled={busy}
            onClick={() => void generateInvite(true)}
            data-testid="whatsapp-invite-btn"
          >
            <MessageCircle aria-hidden="true" className="size-5 shrink-0" />
            הזמנה דרך WhatsApp
          </Button>
        </div>
      </form>
      {link && <CopyLink link={link.url} openInvite={link.openInvite} />}
      {whatsAppText !== null && (
        <WhatsAppInviteComposer
          text={whatsAppText}
          onChange={setWhatsAppText}
          onClose={() => setWhatsAppText(null)}
        />
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </Panel>
  );
}

function PendingInvites({ user, family }: { user: User; family: Family }) {
  const familyId = family.id;
  const invites = useInvites(familyId);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [fresh, setFresh] = useState<{ email: string; link: string } | null>(null);
  const [whatsAppDraft, setWhatsAppDraft] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  async function resend(i: Invite) {
    setError(null);
    setBusyId(i.id);
    try {
      const id = await resendInvite(user, family, i.id);
      setFresh({ email: i.email, link: inviteLink(familyId, id) });
    } catch (e) {
      setError(e instanceof InviteUsedError || e instanceof InviteGoneError ? e.message : dataErrorMessage(e));
    } finally {
      setBusyId(null);
    }
  }
  if (invites.status !== 'ready') return null;
  const pending = invites.data.filter((i) => i.email === '' || !i.usedBy);
  if (pending.length === 0) return null;
  return (
    <Panel title="הזמנות שעדיין לא נוצלו">
      <ul className="flex min-w-0 flex-col">
        {pending.map((i) => {
          const expired = i.expiresAt.toMillis() < now;
          const label = i.email || 'קישור פתוח למשפחה';
          // An open link made as editor before open links became viewer-only: the Rules refuse joining with it.
          const deadOpen = i.email === '' && i.role !== 'viewer';
          return (
            <li key={i.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-line py-3 last:border-b-0">
              <div className="min-w-0">
                <p className="font-semibold">
                  <bdi>{label}</bdi>
                </p>
                <p className="text-sm text-ink-muted">
                  {deadOpen
                    ? 'הקישור הפתוח הזה כבר לא פעיל: קישור פתוח מצרף רק בהרשאת צפייה. שליחה מחדש תיצור קישור בהרשאת צפייה.'
                    : `${ROLE_LABELS[i.role]} · ${expired ? 'פג תוקף' : `בתוקף עד ${dateFmt.format(i.expiresAt.toDate())}`}`}
                </p>
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {!expired && !deadOpen && (
                  <Button
                    type="button"
                    onClick={() => setWhatsAppDraft(buildWhatsAppInviteMessage(family.name, i.role, inviteLink(familyId, i.id)))}
                  >
                    <MessageCircle aria-hidden="true" className="size-5 shrink-0" />
                    WhatsApp
                  </Button>
                )}
                <Button aria-label={`שליחה מחדש: ${label}`} disabled={busyId !== null} onClick={() => void resend(i)}>
                  שליחה מחדש
                </Button>
                <Button
                  variant="danger"
                  onClick={() => revokeInvite(familyId, i.id).catch((e: unknown) => setError(dataErrorMessage(e)))}
                >
                  ביטול ההזמנה
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {fresh && (
        <div className="flex min-w-0 flex-col gap-2" data-testid="resent-invite">
          <p className="font-semibold">
            {fresh.email ? (
              <>
                קישור חדש עבור <bdi>{fresh.email}</bdi>. הקישור הקודם כבר לא עובד.
              </>
            ) : (
              'קישור פתוח חדש למשפחה. הקישור הקודם כבר לא עובד.'
            )}
          </p>
          <CopyLink link={fresh.link} openInvite={!fresh.email} />
        </div>
      )}
      {whatsAppDraft !== null && (
        <WhatsAppInviteComposer
          text={whatsAppDraft}
          onChange={setWhatsAppDraft}
          onClose={() => setWhatsAppDraft(null)}
        />
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </Panel>
  );
}

/**
 * A manager invites a person to open a NEW book of their own: that person becomes its manager, and
 * the inviter is not a member of it. Up to BOOK_INVITE_LIMIT invites per 24 hours (see bookInvites.ts).
 */
function BookInvites({ user, familyId }: { user: User; familyId: string }) {
  const invites = useMyBookInvites(user.uid);
  const [email, setEmail] = useState('');
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const knownErrors = [BookInviteLimitError, BookInviteSelfError, InviteUsedError, InviteGoneError];
  const msg = (e: unknown) => (knownErrors.some((k) => e instanceof k) ? (e as Error).message : dataErrorMessage(e));

  async function send(ev: FormEvent) {
    ev.preventDefault();
    setBusyId('new');
    setError(null);
    setLink(null);
    try {
      const id = await sendBookInvite(user, familyId, email);
      setLink({ email: email.trim().toLowerCase(), url: bookInviteLink(id) });
      setEmail('');
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusyId(null);
    }
  }
  async function resend(i: BookInvite) {
    setBusyId(i.id);
    setError(null);
    try {
      setLink({ email: i.email, url: bookInviteLink(await resendBookInvite(user, i.viaFamilyId, i.id)) });
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusyId(null);
    }
  }
  const pending = invites.status === 'ready' ? invites.data.filter((i) => !i.usedBy) : [];
  const opened = invites.status === 'ready' ? invites.data.filter((i) => i.usedBy) : [];

  return (
    <Panel title="הזמנה לפתוח ספר משפחתי משלהם">
      <p className="text-sm text-ink-muted">
        מי שתזמינו יפתחו ספר חדש ויהיו המנהלים/ות שלו. אתם לא תהיו חברים בו. ההזמנה חד-פעמית, תקפה {INVITE_DAYS} ימים, ואפשר לשלוח עד {BOOK_INVITE_LIMIT} הזמנות כאלה ב-24 שעות.
      </p>
      <form onSubmit={(ev) => void send(ev)} className="flex min-w-0 flex-col gap-4">
        <TextField label="המייל של מי שיפתחו ספר" type="email" name="bookInviteEmail" dir="ltr" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <Button type="submit" variant="primary" disabled={busyId !== null || !email.trim()} className="self-start">
          יצירת קישור לפתיחת ספר
        </Button>
      </form>
      {link && (
        <div className="flex min-w-0 flex-col gap-2" data-testid="book-invite-link">
          <p className="font-semibold">
            קישור עבור <bdi>{link.email}</bdi>
          </p>
          <CopyLink link={link.url} />
        </div>
      )}
      {pending.length > 0 && (
        <ul className="flex min-w-0 flex-col" aria-label="הזמנות לפתיחת ספר שעדיין לא נוצלו">
          {pending.map((i) => (
            <li key={i.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-line py-3 last:border-b-0">
              <div className="min-w-0">
                <p className="font-semibold">
                  <bdi>{i.email}</bdi>
                </p>
                <p className="text-sm text-ink-muted">{i.expiresAt.toMillis() < now ? 'פג תוקף' : `בתוקף עד ${dateFmt.format(i.expiresAt.toDate())}`}</p>
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Button aria-label={`שליחה מחדש של ההזמנה לספר: ${i.email}`} disabled={busyId !== null} onClick={() => void resend(i)}>
                  שליחה מחדש
                </Button>
                <Button
                  variant="danger"
                  aria-label={`ביטול ההזמנה לספר: ${i.email}`}
                  onClick={() => revokeBookInvite(i.id).catch((e: unknown) => setError(msg(e)))}
                >
                  ביטול ההזמנה
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {opened.length > 0 && (
        <p className="text-sm text-ink-muted">
          כבר פתחו ספר: {opened.map((i, n) => (
            <span key={i.id}>
              {n > 0 && ', '}
              <bdi>{i.email}</bdi>
            </span>
          ))}
        </p>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </Panel>
  );
}

function MemberRow({ m, me, isOwner, familyId, ownerUid }: { m: Member; me: string; isOwner: boolean; familyId: string; ownerUid: string }) {
  const [error, setError] = useState<string | null>(null);
  const editable = isOwner && m.role !== 'owner';
  const run = (p: Promise<unknown>) => p.catch((e: unknown) => setError(dataErrorMessage(e)));
  return (
    <li className="flex min-w-0 flex-col gap-2 border-b border-line py-3 last:border-b-0">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">
            {m.displayName || <bdi>{m.email}</bdi>} {m.uid === me && <span className="text-ink-muted">(את/ה)</span>}
            {m.uid === ownerUid && <span className="text-ink-muted"> · יוצר/ת הספר</span>}
          </p>
          <p className="text-sm text-ink-muted">
            <bdi>{m.email}</bdi>
          </p>
        </div>
        {editable ? (
          <div className="flex min-w-0 flex-wrap items-end gap-2">
            <SelectField
              label={`הרשאה של ${m.displayName || m.email}`}
              value={m.role}
              onChange={(e) => run(setMemberRole(familyId, m.uid, e.target.value as Role))}
            >
              <option value="owner">{ROLE_LABELS.owner}</option>
              <option value="editor">{ROLE_LABELS.editor}</option>
              <option value="viewer">{ROLE_LABELS.viewer}</option>
            </SelectField>
            <Button variant="danger" onClick={() => run(removeMember(familyId, m.uid, me))}>
              הסרה
            </Button>
          </div>
        ) : (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="rounded-full bg-sunken px-3 py-1 text-sm font-semibold">{ROLE_LABELS[m.role]}</span>
            {isOwner && canDemote(m, me, ownerUid) && (
              <Button aria-label={`הורדה לעורך/ת: ${m.displayName || m.email}`} onClick={() => run(setMemberRole(familyId, m.uid, 'editor'))}>
                הורדה לעורך/ת
              </Button>
            )}
          </div>
        )}
      </div>
      {error && <Notice tone="error">{error}</Notice>}
    </li>
  );
}

/**
 * Members a manager removed: they cannot rejoin through an open family link while it is valid
 * (the Rules check `blocked/{uid}`). Only the uid is kept, so the list shows when, not who; a
 * personal invite still works. Managers only; hidden when empty.
 */
function BlockedMembers({ familyId }: { familyId: string }) {
  const blocked = useBlockedMembers(familyId);
  const [error, setError] = useState<string | null>(null);
  if (blocked.status !== 'ready' || blocked.data.length === 0) return null;
  const sorted = [...blocked.data].sort((a, b) => (b.blockedAt?.toMillis() ?? 0) - (a.blockedAt?.toMillis() ?? 0));
  return (
    <Panel title="הוסרו מהספר">
      <p className="text-sm text-ink-muted">
        מי שהוסרו מהספר לא יוכלו להצטרף שוב דרך קישור פתוח. הזמנה אישית במייל עדיין תעבוד, ואפשר גם לבטל את החסימה.
      </p>
      <ul className="flex min-w-0 flex-col" aria-label="הוסרו מהספר">
        {sorted.map((b) => {
          const when = b.blockedAt ? `הוסר/ה ב-${dateFmt.format(b.blockedAt.toDate())}` : 'הוסר/ה עכשיו';
          return (
            <li key={b.uid} className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-line py-3 last:border-b-0">
              <p className="min-w-0">{when}</p>
              <Button
                aria-label={`ביטול החסימה: ${when}`}
                onClick={() => {
                  setError(null);
                  unblockMember(familyId, b.uid).catch((e: unknown) => setError(dataErrorMessage(e)));
                }}
              >
                ביטול החסימה
              </Button>
            </li>
          );
        })}
      </ul>
      {error && <Notice tone="error">{error}</Notice>}
    </Panel>
  );
}

/** Book-wide settings (PLAN.md §13א): kitniyot on Passover. The owner changes them. */
function BookSettings({ family, isOwner, onChanged }: { family: Family; isOwner: boolean; onChanged: () => void }) {
  const [value, setValue] = useState(family.kitniyotOnPassover ?? false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Panel title="הגדרות הספר">
      <label className="flex min-h-11 min-w-0 items-start gap-3">
        <input
          type="checkbox"
          checked={value}
          disabled={!isOwner}
          onChange={(e) => {
            const next = e.target.checked;
            setValue(next);
            setError(null);
            setKitniyotOnPassover(family.id, next)
              .then(onChanged)
              .catch((err: unknown) => {
                setValue(!next);
                setError(dataErrorMessage(err));
              });
          }}
          className="mt-1 size-5 shrink-0 accent-accent"
        />
        <span className="min-w-0">
          <span className="font-semibold">אוכלים קטניות בפסח</span>
          <span className="block text-sm text-ink-muted">כשמסננים לפי פסח, מתכונים עם קטניות יוצגו רק אם זה מסומן.</span>
        </span>
      </label>
      {!isOwner && <p className="text-sm text-ink-muted">רק מנהל/ת הספר יכול/ה לשנות את ההגדרה.</p>}
      {error && <Notice tone="error">{error}</Notice>}
      <a href="#/categories" className="inline-flex min-h-11 w-fit items-center font-semibold text-accent-strong">
        ניהול קטגוריות
      </a>
    </Panel>
  );
}

export function FamilySettingsPage({
  user,
  family,
  role,
  onFamilyChanged,
  canCreate = false,
  extra,
}: {
  user: User;
  family: Family;
  role: Role;
  onFamilyChanged: () => void;
  /** Allowed to open families (config/app.creators), so also to restore a backup into a new one. */
  canCreate?: boolean;
  /** A card under the title (the ratings backfill, for editors, while some recipes have none). */
  extra?: ReactNode;
}) {
  const members = useMembers(family.id);
  const isOwner = role === 'owner';
  const [leaveError, setLeaveError] = useState<string | null>(null);
  const [chosenOwnerUid, setChosenOwnerUid] = useState('');
  // A manager leaves only when another manager stays; the creator then hands the book (ownerUid) to one.
  const leave = checkLeave(user.uid, family.ownerUid, members.status === 'ready' ? members.data : []);
  const successorCandidates = leave.ok && leave.candidates ? leave.candidates : [];
  const effectiveNewOwnerUid =
    leave.ok && leave.newOwnerUid
      ? successorCandidates.some((c) => c.uid === chosenOwnerUid)
        ? chosenOwnerUid
        : leave.newOwnerUid
      : null;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <a href="#/" className="inline-flex min-h-11 w-fit items-center font-semibold text-accent-strong">
        חזרה לספר
      </a>
      <h1 className="font-display text-4xl font-black">{isOwner ? `ניהול ${family.name}` : `חברי ${family.name}`}</h1>
      {extra}
      <div className="grid min-w-0 gap-6 lg:grid-cols-2">
        <Panel title="חברי המשפחה">
          {members.status === 'loading' && <p>טוענים…</p>}
          {members.status === 'error' && <Notice tone="error">{dataErrorMessage(members.error)}</Notice>}
          {members.status === 'ready' && (
            <ul className="flex min-w-0 flex-col" aria-label="חברי המשפחה">
              {members.data.map((m) => (
                <MemberRow key={m.uid} m={m} me={user.uid} isOwner={isOwner} familyId={family.id} ownerUid={family.ownerUid} />
              ))}
            </ul>
          )}
          {members.status === 'ready' && (
            <div className="flex min-w-0 flex-col gap-3">
              {leave.ok && leave.candidates && leave.candidates.length > 1 && (
                <SelectField
                  label="העברת בעלות הספר אל"
                  name="newOwnerUid"
                  value={effectiveNewOwnerUid ?? ''}
                  onChange={(e) => setChosenOwnerUid(e.target.value)}
                >
                  {leave.candidates.map((c) => (
                    <option key={c.uid} value={c.uid}>
                      {c.displayName || c.email}
                    </option>
                  ))}
                </SelectField>
              )}
              <Button
                variant="danger"
                className="self-start"
                disabled={!leave.ok}
                aria-describedby={leave.ok ? undefined : 'leave-why'}
                onClick={() => {
                  if (leave.ok && window.confirm(`לעזוב את ${family.name}? כדי לחזור תצטרכו הזמנה חדשה.`)) {
                    leaveFamily(
                      family.id,
                      user.uid,
                      effectiveNewOwnerUid ? { newOwnerUid: effectiveNewOwnerUid, promote: false } : undefined,
                    ).catch((e: unknown) => setLeaveError(dataErrorMessage(e)));
                  }
                }}
              >
                עזיבת הספר
              </Button>
              {!leave.ok && (
                <p id="leave-why" className="text-sm text-ink-muted">
                  {leave.reason}
                </p>
              )}
            </div>
          )}
          {leaveError && <Notice tone="error">{leaveError}</Notice>}
        </Panel>
        <BookSettings family={family} isOwner={isOwner} onChanged={onFamilyChanged} />
        {isOwner && (
          <div className="flex min-w-0 flex-col gap-6">
            <InviteForm user={user} family={family} />
            <PendingInvites user={user} family={family} />
            <BlockedMembers familyId={family.id} />
            {!family.fromFamilyInviteId && <BookInvites user={user} familyId={family.id} />}
          </div>
        )}
        {/* Item 6: what I sent (or my book sent, for managers) to other families' books, and the senders I blocked (mine only; hidden when empty). */}
        <OutboxPanel user={user} familyId={family.id} isOwner={isOwner} />
        <BlockedSendersPanel user={user} />
        {(isOwner || canCreate) && (
          <Suspense fallback={<p>טוענים…</p>}>
            <BackupPanel user={user} familyId={family.id} isOwner={isOwner} canImport={canCreate} />
          </Suspense>
        )}
      </div>
      {isOwner && (
        <a href="#/usage" className="inline-flex min-h-11 w-fit items-center font-semibold text-accent-strong underline">
          שימוש ומכסות
        </a>
      )}
    </div>
  );
}
