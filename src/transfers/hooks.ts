import type { User } from 'firebase/auth';
import { collection, limit, query, where } from 'firebase/firestore';
import { useEffect, useMemo, useState } from 'react';
import { db } from '../firebase/db';
import type { Member } from '../families/api';
import { useLiveQuery, type Live } from '../families/hooks';
import {
  acceptTransferIn,
  blockSenderIn,
  claimTransferIn,
  declineTransferIn,
  expireTransferIn,
  revokeTransferIn,
  unblockSenderIn,
} from './api';
import { parseBlockedSender, parseTransfer, sortOutbox, visibleInbox, type BlockedSender, type Transfer } from './model';

// Item 6: live queries of recipeTransfers (the three the Rules allow) and the actions, bound to the
// app's database. Every document is read leniently (parseTransfer) and malformed ones are dropped.

const TRANSFER_QUERY_LIMIT = 100;
const cleanedIds = new Set<string>();

const ready = <T,>(live: Live<(T | null)[]>): Live<T[]> => (live.status === 'ready' ? { status: 'ready', data: live.data.filter((x): x is T => x !== null) } : live);

/** What I sent (newest first, sorted here to need no composite index). */
export function useOutbox(uid: string | null): Live<Transfer[]> {
  const live = ready(
    useLiveQuery(
      uid ? `out:${uid}` : null,
      () => query(collection(db, 'recipeTransfers'), where('fromUid', '==', uid ?? '-'), limit(TRANSFER_QUERY_LIMIT)),
      (id, d) => parseTransfer(id, d),
    ),
  );
  // Item 2: sender automatically deletes their own expired transfer records on load.
  useEffect(() => {
    if (live.status !== 'ready') return;
    const now = Date.now();
    for (const t of live.data) {
      if (t.expiresAt && t.expiresAt.getTime() <= now && !cleanedIds.has(`del:${t.id}`)) {
        cleanedIds.add(`del:${t.id}`);
        void revokeTransferIn(db, t.id).catch(() => {});
      }
    }
  }, [live]);
  return live.status === 'ready' ? { status: 'ready', data: sortOutbox(live.data) } : live;
}

/** What was sent from this book (managers only; newest first). `familyId` null = do not subscribe. */
export function useFamilyOutbox(familyId: string | null): Live<Transfer[]> {
  const live = ready(
    useLiveQuery(
      familyId ? `famOut:${familyId}` : null,
      () => query(collection(db, 'recipeTransfers'), where('fromFamilyId', '==', familyId ?? '-'), limit(TRANSFER_QUERY_LIMIT)),
      (id, d) => parseTransfer(id, d),
    ),
  );
  return live.status === 'ready' ? { status: 'ready', data: sortOutbox(live.data) } : live;
}

/** Sent to my (verified) address and not yet given a book. `email` null = do not subscribe. */
export function useAddresseeInbox(email: string | null): Live<Transfer[]> {
  return ready(
    useLiveQuery(
      email ? `to:${email}` : null,
      () => query(collection(db, 'recipeTransfers'), where('toEmail', '==', email ?? '-'), where('toFamilyId', '==', null), limit(TRANSFER_QUERY_LIMIT)),
      (id, d) => parseTransfer(id, d),
    ),
  );
}

/** Waiting in this book. `familyId` null = do not subscribe (viewers never do). */
export function useBookInbox(familyId: string | null): Live<Transfer[]> {
  return ready(
    useLiveQuery(
      familyId ? `book:${familyId}` : null,
      () => query(collection(db, 'recipeTransfers'), where('toFamilyId', '==', familyId ?? '-'), limit(TRANSFER_QUERY_LIMIT)),
      (id, d) => parseTransfer(id, d),
    ),
  );
}

export function useBlockedSenders(uid: string | null): Live<BlockedSender[]> {
  return ready(useLiveQuery(uid ? `blocked:${uid}` : null, () => collection(db, 'users', uid ?? '-', 'blockedSenders'), (id, d) => parseBlockedSender(id, d)));
}

export interface TransferInbox {
  /** Sent to my address, not claimed yet (only for someone who manages a book: only owners claim). */
  unclaimed: Transfer[];
  /** Waiting in the open book (owners and editors only). */
  book: Transfer[];
  count: number;
}

/**
 * The transfers waiting for me: blocked senders and expired ones are left out. The book inbox is
 * subscribed only by owners and editors of the open book; the address inbox only by a person with a
 * verified email who manages at least one book.
 */
export function useTransferInbox(user: User | null, memberships: readonly Member[] | null, current: Member | null): TransferInbox {
  const [now] = useState(() => Date.now());
  const ownsABook = memberships?.some((m) => m.role === 'owner') ?? false;
  const email = user?.email && user.emailVerified && ownsABook ? user.email.trim().toLowerCase() : null;
  const canReceive = current !== null && (current.role === 'owner' || current.role === 'editor');
  const unclaimed = useAddresseeInbox(email);
  const book = useBookInbox(canReceive ? current.familyId : null);
  const blocked = useBlockedSenders(user && (email || canReceive) ? user.uid : null);
  // Item 2: recipient automatically empties expired pending transfers on load. S10: this device's clock
  // only picks the candidates; the rules let the write through only once the server time has passed
  // expiresAt. A refusal (a clock running ahead) is ignored quietly and not retried in this session
  // (cleanedIds): no toast, no loop, and the transfer stays as it was.
  useEffect(() => {
    if (!user) return;
    const nowMs = Date.now();
    const list = [
      ...(unclaimed.status === 'ready' ? unclaimed.data : []),
      ...(book.status === 'ready' && canReceive ? book.data : []),
    ];
    for (const t of list) {
      if (t.status === 'pending' && t.expiresAt && t.expiresAt.getTime() <= nowMs && !cleanedIds.has(`dec:${t.id}`)) {
        cleanedIds.add(`dec:${t.id}`);
        void expireTransferIn(db, t).catch(() => {});
      }
    }
  }, [user, unclaimed, book, canReceive]);
  return useMemo(() => {
    const ids = new Set(blocked.status === 'ready' ? blocked.data.map((b) => b.uid) : []);
    const u = unclaimed.status === 'ready' ? visibleInbox(unclaimed.data, ids, now) : [];
    const b = book.status === 'ready' && canReceive ? visibleInbox(book.data, ids, now) : [];
    return { unclaimed: u, book: b, count: u.length + b.length };
  }, [unclaimed, book, blocked, now, canReceive]);
}

export const claimTransfer = (id: string, familyId: string) => claimTransferIn(db, id, familyId);
export const declineTransfer = (t: Pick<Transfer, 'id' | 'toFamilyId'>, uid: string) => declineTransferIn(db, t, uid);
export const acceptTransfer = (id: string, uid: string, count: number) => acceptTransferIn(db, id, uid, count);
export const revokeTransfer = (id: string) => revokeTransferIn(db, id);
export const blockSender = (uid: string, senderUid: string, label: string) => blockSenderIn(db, uid, senderUid, label);
export const unblockSender = (uid: string, senderUid: string) => unblockSenderIn(db, uid, senderUid);
