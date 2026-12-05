import { describe, expect, it } from 'vitest';
import { normalizeTransferEmail, outboxState, parseBlockedSender, parseTransfer, senderLine, sortOutbox, visibleInbox } from './model';

// Item 6: the lenient reader of transfer documents written by other families, and what is shown.

const NOW = Date.parse('2026-11-16T10:00:00Z');
const ts = (iso: string) => ({ toDate: () => new Date(iso) });
const raw = (over: Record<string, unknown> = {}) => ({
  fromUid: 'uLevi000000000000000000000001',
  fromFamilyId: 'fLevi0000000000000001',
  fromFamilyName: 'משפחת לוי',
  fromName: 'רחל לוי',
  fromEmail: 'rachel.levi@example.com',
  toEmail: 'dana.cohen@example.com',
  batchId: 'Bq7Wz3Lm9Pk2Xc5Vb8Nn',
  part: 1,
  parts: 2,
  recipeCount: 1,
  recipes: [{ content: { title: 'קובה' } }],
  createdAt: ts('2026-11-15T10:00:00Z'),
  expiresAt: ts('2026-12-15T10:00:00Z'),
  status: 'pending',
  toFamilyId: null,
  decidedBy: null,
  decidedAt: null,
  acceptedCount: null,
  ...over,
});
const ID = 'Tq7Wz3Lm9Pk2Xc5Vb8Nn';
function must<T>(v: T | null): T {
  if (v === null) throw new Error('fixture did not parse');
  return v;
}

describe('parseTransfer', () => {
  it('reads a stored transfer', () => {
    const t = parseTransfer(ID, raw());
    expect(t?.fromName).toBe('רחל לוי');
    expect(t?.parts).toBe(2);
    expect(t?.expiresAt?.toISOString()).toBe('2026-12-15T10:00:00.000Z');
  });
  it('drops a malformed one: bad id, status, sender uid or book id', () => {
    expect(parseTransfer('short', raw())).toBeNull();
    expect(parseTransfer(ID, raw({ status: 'hacked' }))).toBeNull();
    expect(parseTransfer(ID, raw({ fromUid: '../users/x' }))).toBeNull();
    expect(parseTransfer(ID, raw({ fromFamilyId: '' }))).toBeNull();
    expect(parseTransfer(ID, null)).toBeNull();
  });
  it('clips long text and ignores strange values (a hostile name stays plain text)', () => {
    const t = parseTransfer(ID, raw({ fromName: '<img src=x onerror=alert(1)>'.repeat(10), recipes: 'nope', part: 9, toFamilyId: 'a/b' }));
    expect(t?.fromName.length).toBe(80);
    expect(t?.recipes).toEqual([]);
    expect(t?.part).toBe(1);
    expect(t?.toFamilyId).toBeNull();
  });
});

describe('visibleInbox', () => {
  const t = (over: Record<string, unknown>, id = ID) => must(parseTransfer(id, raw(over)));
  it('only pending, unexpired, with recipes, not from a blocked sender; newest first', () => {
    const list = [
      t({ createdAt: ts('2026-11-14T10:00:00Z') }, 'Aaaaaaaaaaaaaaaaaaaa'),
      t({ createdAt: ts('2026-11-16T09:00:00Z') }, 'Bbbbbbbbbbbbbbbbbbbb'),
      t({ status: 'accepted' }, 'Cccccccccccccccccccc'),
      t({ expiresAt: ts('2026-11-16T09:59:59Z') }, 'Dddddddddddddddddddd'),
      t({ fromUid: 'uBlocked00000000000000000001' }, 'Eeeeeeeeeeeeeeeeeeee'),
      t({ recipes: [] }, 'Ffffffffffffffffffff'),
      t({ expiresAt: null }, 'Gggggggggggggggggggg'),
    ];
    expect(visibleInbox(list, new Set(['uBlocked00000000000000000001']), NOW).map((x) => x.id)).toEqual(['Bbbbbbbbbbbbbbbbbbbb', 'Aaaaaaaaaaaaaaaaaaaa']);
  });
});

describe('outboxState', () => {
  const t = (over: Record<string, unknown>) => must(parseTransfer(ID, raw(over)));
  it('pending until it expires, then "not saved"; a decline looks the same; accepted shows the count', () => {
    expect(outboxState(t({}), NOW)).toEqual({ kind: 'pending' });
    expect(outboxState(t({ status: 'declined' }), NOW)).toEqual({ kind: 'pending' });
    expect(outboxState(t({ status: 'declined', expiresAt: ts('2026-11-01T00:00:00Z') }), NOW)).toEqual({ kind: 'notSaved' });
    expect(outboxState(t({ expiresAt: ts('2026-11-01T00:00:00Z') }), NOW)).toEqual({ kind: 'notSaved' });
    expect(outboxState(t({ status: 'accepted', acceptedCount: 3 }), NOW)).toEqual({ kind: 'accepted', count: 3 });
  });
  it('sorts the outbox newest first', () => {
    const a = must(parseTransfer('Aaaaaaaaaaaaaaaaaaaa', raw({ createdAt: ts('2026-11-01T00:00:00Z') })));
    const b = must(parseTransfer('Bbbbbbbbbbbbbbbbbbbb', raw({ createdAt: null })));
    const c = must(parseTransfer('Cccccccccccccccccccc', raw({ createdAt: ts('2026-11-10T00:00:00Z') })));
    expect(sortOutbox([a, b, c]).map((x) => x.id)).toEqual([c.id, a.id, b.id]);
  });
});

describe('small helpers', () => {
  it('senderLine: name and book, the email when there is no name, ≤100', () => {
    expect(senderLine({ fromName: 'רחל לוי', fromEmail: 'r@example.com', fromFamilyName: 'משפחת לוי' })).toBe('רחל לוי · משפחת לוי');
    expect(senderLine({ fromName: ' ', fromEmail: 'r@example.com', fromFamilyName: '' })).toBe('r@example.com');
    expect(senderLine({ fromName: 'ש'.repeat(80), fromEmail: '', fromFamilyName: 'ס'.repeat(60) }).length).toBe(100);
  });
  it('normalizeTransferEmail: lower-case, one address, ≤254', () => {
    expect(normalizeTransferEmail('  Dana.Cohen@Example.COM ')).toBe('dana.cohen@example.com');
    expect(normalizeTransferEmail('')).toBeNull();
    expect(normalizeTransferEmail('דנה')).toBeNull();
    expect(normalizeTransferEmail('a@b.co, c@d.co')).toBeNull();
    expect(normalizeTransferEmail(`${'a'.repeat(250)}@b.co`)).toBeNull();
  });
  it('parseBlockedSender: only a uid-shaped id', () => {
    expect(parseBlockedSender('uLevi000000000000000000000001', { label: 'רחל לוי', blockedAt: ts('2026-11-16T10:00:00Z') })?.label).toBe('רחל לוי');
    expect(parseBlockedSender('a/b', {})).toBeNull();
  });
});
