import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp, doc, getDoc, serverTimestamp, setDoc, updateDoc, type Firestore } from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

// Phase 8a item 3 (PLAN.md §13ג): legal consent on users/{uid}.legal = {version, acceptedAt}.
// Owner-only, and acceptedAt must be the server's request.time, so the time can't be faked.
const USERS = {
  alice: { uid: 'uAlice8f2LmZ0aTq', email: 'alice@example.com' },
  mallory: { uid: 'uMal7cRf4Yz1Ot7', email: 'mallory@example.com' },
} as const;
type Who = keyof typeof USERS;
const VERSION = '2026-11-08';

let env: RulesTestEnvironment;
const db = (who: Who) => env.authenticatedContext(USERS[who].uid, { email: USERS[who].email, email_verified: true }).firestore() as unknown as Firestore;
const anon = () => env.unauthenticatedContext().firestore() as unknown as Firestore;
const mine = (who: Who = 'alice') => doc(db(who), `users/${USERS.alice.uid}`);
const accept = (legal: unknown) => ({ legal, updatedAt: serverTimestamp(), schemaVersion: 1 });

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-my-family-cooks-rules8', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
});
afterAll(async () => env?.cleanup());
beforeEach(async () => env.clearFirestore());

describe('users/{uid}.legal', () => {
  it('a new user accepts with the server time; only they can read or write it', async () => {
    await assertSucceeds(setDoc(mine(), accept({ version: VERSION, acceptedAt: serverTimestamp() }), { merge: true }));
    await assertSucceeds(getDoc(mine()));
    await assertFails(getDoc(mine('mallory')));
    await assertFails(setDoc(mine('mallory'), accept({ version: VERSION, acceptedAt: serverTimestamp() }), { merge: true }));
    await assertFails(setDoc(doc(anon(), `users/${USERS.alice.uid}`), accept({ version: VERSION, acceptedAt: serverTimestamp() })));
  });

  it('ATTACK: the acceptance time cannot come from the client clock', async () => {
    await assertFails(setDoc(mine(), accept({ version: VERSION, acceptedAt: Timestamp.now() }), { merge: true }));
    await assertFails(setDoc(mine(), accept({ version: VERSION, acceptedAt: Timestamp.fromMillis(Date.UTC(2020, 0, 1)) }), { merge: true }));
    await assertFails(setDoc(mine(), accept({ version: VERSION, acceptedAt: '2026-11-08T10:00:00Z' }), { merge: true }));
  });

  it('the version is a short plain string; nothing else rides along', async () => {
    const at = serverTimestamp();
    await assertFails(setDoc(mine(), accept({ version: '', acceptedAt: at })));
    await assertFails(setDoc(mine(), accept({ version: 'x'.repeat(21), acceptedAt: at })));
    await assertFails(setDoc(mine(), accept({ version: '<b>2026</b>', acceptedAt: at })));
    await assertFails(setDoc(mine(), accept({ version: 20261108, acceptedAt: at })));
    await assertFails(setDoc(mine(), accept({ version: VERSION })));
    await assertFails(setDoc(mine(), accept({ version: VERSION, acceptedAt: at, age16: true })));
    await assertFails(setDoc(mine(), accept('accepted')));
    await assertSucceeds(setDoc(mine(), accept({ version: 'x'.repeat(20), acceptedAt: at })));
  });

  it('later profile writes keep the stored consent without re-checking its time', async () => {
    await assertSucceeds(setDoc(mine(), accept({ version: VERSION, acceptedAt: serverTimestamp() }), { merge: true }));
    await assertSucceeds(setDoc(mine(), { theme: 'dark', updatedAt: serverTimestamp(), schemaVersion: 1 }, { merge: true }));
    await assertSucceeds(setDoc(mine(), { textScale: 150, lastFamilyId: 'fA7kQ2mZ9xLp3Rt8Wv1N', updatedAt: serverTimestamp(), schemaVersion: 1 }, { merge: true }));
  });

  it('ATTACK: a stored consent cannot be moved to another version or time without accepting again', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const s = ctx.firestore() as unknown as Firestore;
      await setDoc(doc(s, `users/${USERS.alice.uid}`), { theme: 'light', legal: { version: '2026-01-01', acceptedAt: Timestamp.fromMillis(Date.UTC(2026, 0, 1)) }, updatedAt: Timestamp.now(), schemaVersion: 1 });
    });
    const old = Timestamp.fromMillis(Date.UTC(2026, 0, 1));
    await assertFails(updateDoc(mine(), { 'legal.version': VERSION, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(mine(), { legal: { version: VERSION, acceptedAt: old }, updatedAt: serverTimestamp() }));
    // Accepting the new version again, with the server time, is fine (a LEGAL_VERSION bump).
    await assertSucceeds(updateDoc(mine(), { legal: { version: VERSION, acceptedAt: serverTimestamp() }, updatedAt: serverTimestamp() }));
  });
});
