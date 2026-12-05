import type { User } from 'firebase/auth';
import { describe, expect, it } from 'vitest';
import { buildWhatsAppInviteMessage, displayNameOf } from './whatsappInvite';

describe('displayNameOf', () => {
  it('prefers user.displayName, then Google providerData displayName, then email prefix', () => {
    expect(
      displayNameOf({
        displayName: 'רונית כהן',
        email: 'ronit@example.com',
        providerData: [],
      } as unknown as User),
    ).toBe('רונית כהן');

    expect(
      displayNameOf({
        displayName: null,
        email: 'ronit@example.com',
        providerData: [{ displayName: 'רונית מגוגל' }],
      } as unknown as User),
    ).toBe('רונית מגוגל');

    expect(
      displayNameOf({
        displayName: null,
        email: 'ronit@example.com',
        providerData: [],
      } as unknown as User),
    ).toBe('ronit');
  });
});

describe('buildWhatsAppInviteMessage', () => {
  it('creates a warm Hebrew family invitation including the family name, role description, and link', () => {
    const msg = buildWhatsAppInviteMessage('משפחת מונזון', 'editor', 'https://my-family-cooks.web.app/#/invite/f1/inv123');
    expect(msg).toContain('משפחת מונזון');
    expect(msg).toContain('להיות שותפים ביצירה המשפחתית המשותפת');
    expect(msg).toContain('https://my-family-cooks.web.app/#/invite/f1/inv123');
  });
});
