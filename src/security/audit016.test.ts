import { describe, expect, it } from 'vitest';
import { imageUrl, isValidPublicId } from '../images/cloudinary';
import { LIMITS } from '../model/recipe';
import { TRANSFER_RECIPE_BYTES, TransferRecipeSchema, parseTransferRecipe, type TransferRecipe } from '../model/transferSchema';
import { normalizeTransferEmail } from '../transfers/model';
import { canDemote, checkLeave } from '../families/managers';
import type { Member } from '../families/api';
import { redactSecrets } from '../../worker/src/errors';

function makeValidTransferRecipe(): TransferRecipe {
  return {
    content: {
      title: 'מרק עוף של סבתא',
      story: 'מתכון מסורתי לשבת',
      fromPerson: 'סבתא שרה',
      servings: 6,
      prepMin: 20,
      cookMin: 90,
      kashrut: 'meat' as const,
      ingredientGroups: [
        {
          id: 'grp1',
          title: 'למרק',
          items: [
            { id: 'ing1', qty: 1, unitId: 'unit1', name: 'עוף שלם', note: 'חתוך לרבעים' },
            { id: 'ing2', qty: 2, unitId: null, name: 'גזר', note: '' },
          ],
        },
      ],
      steps: [{ id: 'step1', text: 'מבשלים הכל יחד בסיר גדול על אש קטנה.', timerSec: 5400, imageId: null }],
      dietIds: [],
      occasionIds: [],
      courseIds: ['course1'],
      mainIngredientIds: [],
      cuisineIds: [],
      shabbatKeepWarm: true,
      makeAhead: true,
      servedCold: false,
      passover: 'kosherForPassover' as const,
      coverImageId: 'families/fam1/cover_1',
      originalScanIds: [],
    },
    options: {
      course: [{ id: 'course1', label: 'מרקים', systemKey: 'soup' }],
      unit: [{ id: 'unit1', label: 'יחידה', systemKey: null }],
    },
  };
}

describe('H15 security audit (0.13–0.16)', () => {
  describe('isValidPublicId (src/images/cloudinary.ts)', () => {
    it('accepts valid family Cloudinary public ids', () => {
      expect(isValidPublicId('families/fam123/photo_1')).toBe(true);
      expect(isValidPublicId('families/fam-123/steps/step_01-a')).toBe(true);
    });

    it('rejects path traversal (..)', () => {
      expect(isValidPublicId('families/fam1/../secret')).toBe(false);
      expect(isValidPublicId('families/../fam1/img')).toBe(false);
      expect(isValidPublicId('../families/fam1/img')).toBe(false);
      expect(isValidPublicId('families/fam1/a..b')).toBe(false);
    });

    it('rejects leading, trailing, and empty double slashes', () => {
      expect(isValidPublicId('/families/fam1/img')).toBe(false);
      expect(isValidPublicId('families/fam1/img/')).toBe(false);
      expect(isValidPublicId('families/fam1//img')).toBe(false);
      expect(isValidPublicId('families//img')).toBe(false);
    });

    it('rejects full URLs, query strings, fragments, and whitespace', () => {
      expect(isValidPublicId('https://res.cloudinary.com/demo/image/upload/families/fam1/img')).toBe(false);
      expect(isValidPublicId('http://example.com/a.jpg')).toBe(false);
      expect(isValidPublicId('families/fam1/img?width=100')).toBe(false);
      expect(isValidPublicId('families/fam1/img#frag')).toBe(false);
      expect(isValidPublicId('families/fam1/my img')).toBe(false);
      expect(isValidPublicId(' families/fam1/img')).toBe(false);
      expect(isValidPublicId('families/fam1/img\n')).toBe(false);
      expect(isValidPublicId('')).toBe(false);
      expect(isValidPublicId('other/fam1/img')).toBe(false);
    });

    it('prevents imageUrl from building URLs with invalid public ids', () => {
      expect(() => imageUrl('demo-cloud', 'families/fam1/../etc/passwd', { width: 480 })).toThrow(/Invalid Cloudinary public id/);
    });
  });

  describe('normalizeTransferEmail (src/transfers/model.ts)', () => {
    it('trims and lowercases valid email addresses', () => {
      expect(normalizeTransferEmail('  Alice.Cohen+cook@Example.COM  ')).toBe('alice.cohen+cook@example.com');
      expect(normalizeTransferEmail('bob@sub.domain.co.il')).toBe('bob@sub.domain.co.il');
    });

    it('rejects emails with internal whitespace or newlines/control characters', () => {
      expect(normalizeTransferEmail('alice cohen@example.com')).toBeNull();
      expect(normalizeTransferEmail('alice@exam ple.com')).toBeNull();
      expect(normalizeTransferEmail('alice\ncohen@example.com')).toBeNull();
      expect(normalizeTransferEmail('alice@example.com\r\nbcc:evil@x.com')).toBeNull();
      expect(normalizeTransferEmail('alice\t@example.com')).toBeNull();
      expect(normalizeTransferEmail('   ')).toBeNull();
    });

    it('rejects emails with multiple @ signs or missing domain TLD', () => {
      expect(normalizeTransferEmail('a@b@example.com')).toBeNull();
      expect(normalizeTransferEmail('alice@localhost')).toBeNull();
      expect(normalizeTransferEmail('alice@example')).toBeNull();
      expect(normalizeTransferEmail('@example.com')).toBeNull();
      expect(normalizeTransferEmail('alice@')).toBeNull();
    });

    it('rejects emails exceeding 254 characters and accepts exactly 254 characters', () => {
      const domain = '@example.com';
      const maxLocal = 'a'.repeat(254 - domain.length);
      expect(normalizeTransferEmail(`${maxLocal}${domain}`)).toBe(`${maxLocal}${domain}`);
      expect(normalizeTransferEmail(`a${maxLocal}${domain}`)).toBeNull();
    });
  });

  describe('TransferRecipeSchema (src/model/transferSchema.ts)', () => {
    it('accepts a valid transfer recipe', () => {
      const valid = makeValidTransferRecipe();
      expect(TransferRecipeSchema.safeParse(valid).success).toBe(true);
      expect(parseTransferRecipe(valid)).not.toBeNull();
    });

    it('enforces recipe title presence and max length', () => {
      const emptyTitle = makeValidTransferRecipe();
      emptyTitle.content.title = '   ';
      expect(TransferRecipeSchema.safeParse(emptyTitle).success).toBe(false);

      const longTitle = makeValidTransferRecipe();
      longTitle.content.title = 'א'.repeat(LIMITS.title + 1);
      expect(TransferRecipeSchema.safeParse(longTitle).success).toBe(false);
    });

    it('enforces ingredient group and total ingredient count limits', () => {
      const tooManyGroups = makeValidTransferRecipe();
      tooManyGroups.content.ingredientGroups = Array.from({ length: LIMITS.groups + 1 }, (_, idx) => ({
        id: `g${idx}`,
        title: `קבוצה ${idx}`,
        items: [{ id: `i${idx}`, qty: 1, unitId: null, name: 'מלח', note: '' }],
      }));
      expect(TransferRecipeSchema.safeParse(tooManyGroups).success).toBe(false);

      const tooManyIngredients = makeValidTransferRecipe();
      tooManyIngredients.content.ingredientGroups = [
        {
          id: 'g1',
          title: 'א',
          items: Array.from({ length: 60 }, (_, idx) => ({ id: `a${idx}`, qty: 1, unitId: null, name: 'קמח', note: '' })),
        },
        {
          id: 'g2',
          title: 'ב',
          items: Array.from({ length: 41 }, (_, idx) => ({ id: `b${idx}`, qty: 1, unitId: null, name: 'סוכר', note: '' })),
        },
      ];
      expect(TransferRecipeSchema.safeParse(tooManyIngredients).success).toBe(false);
    });

    it('enforces step count limits', () => {
      const tooManySteps = makeValidTransferRecipe();
      tooManySteps.content.steps = Array.from({ length: LIMITS.steps + 1 }, (_, idx) => ({
        id: `s${idx}`,
        text: `שלב ${idx + 1}`,
        timerSec: null,
        imageId: null,
      }));
      expect(TransferRecipeSchema.safeParse(tooManySteps).success).toBe(false);
    });

    it('enforces string length limits across content fields', () => {
      const longStory = makeValidTransferRecipe();
      longStory.content.story = 'א'.repeat(LIMITS.story + 1);
      expect(TransferRecipeSchema.safeParse(longStory).success).toBe(false);

      const longFromPerson = makeValidTransferRecipe();
      longFromPerson.content.fromPerson = 'א'.repeat(LIMITS.fromPerson + 1);
      expect(TransferRecipeSchema.safeParse(longFromPerson).success).toBe(false);

      const longIngName = makeValidTransferRecipe();
      longIngName.content.ingredientGroups = [
        {
          id: 'grp1',
          title: 'למרק',
          items: [{ id: 'ing1', qty: 1, unitId: null, name: 'א'.repeat(LIMITS.ingredientName + 1), note: '' }],
        },
      ];
      expect(TransferRecipeSchema.safeParse(longIngName).success).toBe(false);

      const longStepText = makeValidTransferRecipe();
      longStepText.content.steps = [{ id: 'step1', text: 'א'.repeat(LIMITS.stepText + 1), timerSec: null, imageId: null }];
      expect(TransferRecipeSchema.safeParse(longStepText).success).toBe(false);
    });

    it('rejects malformed payloads, scans, unknown keys, non-https source URLs, and oversized docs', () => {
      const withScans = makeValidTransferRecipe();
      withScans.content.originalScanIds = ['families/fam1/scan_1'] as never;
      expect(TransferRecipeSchema.safeParse(withScans).success).toBe(false);

      const withExtraKey = { ...makeValidTransferRecipe(), injected: true };
      expect(TransferRecipeSchema.safeParse(withExtraKey).success).toBe(false);

      const badSourceUrl = {
        ...makeValidTransferRecipe(),
        source: {
          kind: 'website' as const,
          platform: null,
          url: 'javascript:alert(1)',
          urlHash: null,
          author: null,
          authorUrl: null,
          extractedFrom: [],
        },
      };
      expect(TransferRecipeSchema.safeParse(badSourceUrl).success).toBe(false);

      expect(parseTransferRecipe(null)).toBeNull();
      expect(parseTransferRecipe('not an object')).toBeNull();

      const oversized = makeValidTransferRecipe();
      oversized.content.steps = Array.from({ length: 30 }, (_, idx) => ({
        id: `s${idx}`,
        text: 'א'.repeat(1800),
        timerSec: null,
        imageId: null,
      }));
      expect(new TextEncoder().encode(JSON.stringify(oversized)).length).toBeGreaterThan(TRANSFER_RECIPE_BYTES);
      expect(parseTransferRecipe(oversized)).toBeNull();
    });
  });

  describe('checkLeave and canDemote (src/families/managers.ts)', () => {
    const member = (uid: string, role: Member['role'], displayName: string): Member => ({
      uid,
      role,
      displayName,
      email: `${uid}@example.com`,
      familyId: 'fam1',
    });

    const creator = member('uCreator1', 'owner', 'אמא');
    const managerA = member('uManagerA', 'owner', 'אבא');
    const managerB = member('uManagerB', 'owner', 'דוד');
    const editor = member('uEditor1', 'editor', 'עורכת');
    const viewer = member('uViewer1', 'viewer', 'צופה');

    it('canDemote prevents demoting the book creator (ownerUid), self, or non-owners', () => {
      expect(canDemote(creator, managerA.uid, creator.uid)).toBe(false);
      expect(canDemote(creator, creator.uid, creator.uid)).toBe(false);
      expect(canDemote(managerA, managerA.uid, creator.uid)).toBe(false);
      expect(canDemote(editor, creator.uid, creator.uid)).toBe(false);
      expect(canDemote(viewer, creator.uid, creator.uid)).toBe(false);
      expect(canDemote(managerA, creator.uid, creator.uid)).toBe(true);
    });

    it('checkLeave prevents leaving when the user is the last owner even if editors/viewers exist', () => {
      const res = checkLeave(creator.uid, creator.uid, [creator, editor, viewer]);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.reason.length).toBeGreaterThan(0);

      // Even if a non-creator manager is the sole owner in the list, they cannot leave.
      const resOther = checkLeave(managerA.uid, creator.uid, [managerA, editor, viewer]);
      expect(resOther.ok).toBe(false);
    });

    it('checkLeave excludes non-owners (editors/viewers) from successor candidates when creator leaves', () => {
      const res = checkLeave(creator.uid, creator.uid, [creator, editor, viewer, managerB, managerA]);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.newOwnerUid).toBe(managerA.uid);
        expect(res.candidates?.map((c) => c.uid)).toEqual([managerA.uid, managerB.uid]);
        expect(res.candidates?.every((c) => c.role === 'owner' && c.uid !== creator.uid)).toBe(true);
        expect(res.candidates?.some((c) => c.uid === editor.uid || c.uid === viewer.uid)).toBe(false);
      }

      // Calling checkLeave with extra runtime arguments (e.g. a non-owner preferredSuccessorUid) never promotes a non-owner.
      const fn = checkLeave as (me: string, ownerUid: string, members: readonly Member[], preferredSuccessorUid?: string) => ReturnType<typeof checkLeave>;
      const withIgnoredArg = fn(creator.uid, creator.uid, [creator, editor, viewer, managerB], editor.uid);
      expect(withIgnoredArg).toEqual({
        ok: true,
        newOwnerUid: managerB.uid,
        candidates: [managerB],
      });
    });
  });

  describe('redactSecrets (worker/src/errors.ts)', () => {
    it('scrubs Google AIza... API keys and AQ.... Vertex/Gemini OAuth tokens', () => {
      const fakeGoogleKey = `AIza${'AbCdEfGhIjKlMnOpQrStUvWxYz012345678'}`;
      const fakeOauthToken = `AQ.${'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-'}`;
      const msg = `upstream error key=${fakeGoogleKey} bearer=${fakeOauthToken} ok`;

      const redacted = redactSecrets(msg);
      expect(redacted).not.toContain('AIza');
      expect(redacted).not.toContain('AQ.');
      expect(redacted).not.toContain('AbCdEfGh');
      expect(redacted).toContain('[redacted]');
    });

    it('scrubs secret URL parameters, sk-/gsk_ tokens, private key blocks, and caps output at 500 chars', () => {
      const fakeSk = `sk-${'a1b2c3d4e5f6g7h8i9j0'}`;
      const fakeGsk = `gsk_${'a1b2c3d4e5f6g7h8i9j0'}`;
      const pem = `${'-----BEGIN '}PRIVATE KEY-----\nSECRET\n${'-----END '}PRIVATE KEY-----`;
      const out = redactSecrets(`https://api.example/x?api_key=secret123&token=tok456 ${fakeSk} ${fakeGsk} ${pem}`);

      expect(out).not.toContain('secret123');
      expect(out).not.toContain('tok456');
      expect(out).not.toContain(fakeSk);
      expect(out).not.toContain(fakeGsk);
      expect(out).not.toContain('SECRET');
      expect(out).toContain('?api_key=[redacted]&token=[redacted]');
      expect(redactSecrets('z'.repeat(800))).toHaveLength(500);
    });
  });
});
