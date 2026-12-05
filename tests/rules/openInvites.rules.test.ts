import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp, doc, serverTimestamp, setDoc, writeBatch, type Firestore } from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

// Open family links (an invite with email == '', shared on WhatsApp): whoever holds the link joins
// without a personal address, so the link can only make a viewer. Personal invites keep editor/viewer.
const FAM = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const NAME = 'משפחת כהן';
const DAY = 86_400_000;
const OPEN_VIEWER = 'iOpenViewer4Pq7Lm2Zx9';
const OPEN_EDITOR_OLD = 'iOpenEditorOld8f2LmZ0'; // created before open links became viewer-only
const PERSONAL_EDITOR = 'iPersonal9kX93pWv1RdS';

const USERS = {
  alice: { uid: 'uAlice8f2LmZ0aTq', email: 'alice@example.com' }, // manager
  nechda: { uid: 'uNechda4Pq7Lm2Zx9', email: 'nechda@example.co.il' }, // holds the WhatsApp link
  shira: { uid: 'uShira3Ew0Qa7Sd4', email: 'shira.levi@example.com' }, // personally invited as editor
} as const;
type Who = keyof typeof USERS;

let env: RulesTestEnvironment;
const db = (who: Who) => env.authenticatedContext(USERS[who].uid, { email: USERS[who].email, email_verified: true }).firestore() as unknown as Firestore;

const invite = (email: string, role: string) => ({
  email,
  role,
  familyName: NAME,
  createdBy: USERS.alice.uid,
  createdAt: Timestamp.fromMillis(Date.now() - DAY),
  expiresAt: Timestamp.fromMillis(Date.now() + 5 * DAY),
  usedBy: null,
  usedAt: null,
});

async function seed() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const s = ctx.firestore() as unknown as Firestore;
    const created = Timestamp.fromMillis(Date.now() - 10 * DAY);
    await setDoc(doc(s, `families/${FAM}`), { name: NAME, ownerUid: USERS.alice.uid, createdAt: created, schemaVersion: 1 });
    await setDoc(doc(s, `families/${FAM}/members/${USERS.alice.uid}`), { uid: USERS.alice.uid, email: USERS.alice.email, displayName: 'אמא', role: 'owner', joinedAt: created });
    await setDoc(doc(s, `families/${FAM}/invites/${OPEN_VIEWER}`), invite('', 'viewer'));
    await setDoc(doc(s, `families/${FAM}/invites/${OPEN_EDITOR_OLD}`), invite('', 'editor'));
    await setDoc(doc(s, `families/${FAM}/invites/${PERSONAL_EDITOR}`), invite(USERS.shira.email, 'editor'));
  });
}

/** What InvitePage does after "הצטרפות לספר": the member doc, and for a personal invite the burn. */
function join(who: Who, inviteId: string, role: string, burn: boolean) {
  const d = db(who);
  const b = writeBatch(d);
  b.set(doc(d, `families/${FAM}/members/${USERS[who].uid}`), { uid: USERS[who].uid, email: USERS[who].email, displayName: 'נכדה', role, joinedAt: serverTimestamp(), inviteId });
  if (burn) b.update(doc(d, `families/${FAM}/invites/${inviteId}`), { usedBy: USERS[who].uid, usedAt: serverTimestamp() });
  return b.commit();
}

const newInvite = (email: string, role: string) => ({
  email,
  role,
  familyName: NAME,
  createdBy: USERS.alice.uid,
  createdAt: serverTimestamp(),
  expiresAt: Timestamp.fromMillis(Date.now() + 7 * DAY - 60_000),
  usedBy: null,
  usedAt: null,
});

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-my-family-cooks-rules-open-invites', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
});
afterAll(async () => {
  await env.cleanup();
});
beforeEach(async () => {
  await env.clearFirestore();
  await seed();
});

describe('open family links are viewer-only', () => {
  it('a manager creates an open link only with the viewer role', async () => {
    await assertSucceeds(setDoc(doc(db('alice'), `families/${FAM}/invites/iNewOpen0aB1cD2eF3gH4`), newInvite('', 'viewer')));
    await assertFails(setDoc(doc(db('alice'), `families/${FAM}/invites/iNewOpen1aB1cD2eF3gH4`), newInvite('', 'editor')));
  });
  it('a personal invite still offers editor', async () => {
    await assertSucceeds(setDoc(doc(db('alice'), `families/${FAM}/invites/iNewPers0aB1cD2eF3gH4`), newInvite('savta.rivka@example.com', 'editor')));
  });
  it('whoever holds an open viewer link joins as a viewer, not as an editor', async () => {
    await assertFails(join('nechda', OPEN_VIEWER, 'editor', false));
    await assertSucceeds(join('nechda', OPEN_VIEWER, 'viewer', false));
  });
  it('ATTACK: an open link created as editor before the change no longer lets anyone join', async () => {
    await assertFails(join('nechda', OPEN_EDITOR_OLD, 'editor', false));
    await assertFails(join('nechda', OPEN_EDITOR_OLD, 'viewer', false));
  });
  it('a personal editor invite still joins its address as an editor', async () => {
    await assertSucceeds(join('shira', PERSONAL_EDITOR, 'editor', true));
  });
});
