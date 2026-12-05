import { describe, expect, it } from 'vitest';
import { coverDecision, type CoverInputs } from './cover';

// IMPORT_PLAN G4/G5: which cover an import offers. Pure.

const none: CoverInputs = { imageUrl: null, hasBox: false, hasFrame: false, removed: false };
const url = 'https://images.savta-recipes.co.il/shakshuka.jpg';

describe('coverDecision', () => {
  it.each<[string, Partial<CoverInputs>, string]>([
    ['nothing at all', {}, 'none'],
    ['only a link to the page photo', { imageUrl: url }, 'url'],
    ['only a box in a scan', { hasBox: true }, 'crop'],
    ['only a frame of the person\'s own video', { hasFrame: true }, 'frame'],
    ['a box beats the link (the photo is in the very pages that were read)', { hasBox: true, imageUrl: url }, 'crop'],
    ['a link beats a video frame (the creator\'s own picture of the dish)', { imageUrl: url, hasFrame: true }, 'url'],
    ['a box beats a frame', { hasBox: true, hasFrame: true }, 'crop'],
    ['the person pressed "הסרה" on a link photo', { imageUrl: url, removed: true }, 'removed'],
    ['the person pressed "הסרה" on a crop', { hasBox: true, removed: true }, 'removed'],
    ['"הסרה" with nothing to remove stays none', { removed: true }, 'none'],
  ])('%s → %s', (_name, over, expected) => {
    expect(coverDecision({ ...none, ...over })).toBe(expected);
  });
  it('an empty or non-https link is not a link', () => {
    expect(coverDecision({ ...none, imageUrl: '' })).toBe('none');
    expect(coverDecision({ ...none, imageUrl: 'http://images.savta-recipes.co.il/a.jpg' })).toBe('none');
    expect(coverDecision({ ...none, imageUrl: 'javascript:alert(1)' })).toBe('none');
  });
});
