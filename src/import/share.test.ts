import { beforeEach, describe, expect, it } from 'vitest';
import { captureShare, forgetSharedImport, sharedFromSearch, takeSharedImport } from './share';
import { linkToImport } from './sharedLink';

describe('share target', () => {
  beforeEach(() => sessionStorage.clear());

  it('takes the url, or the link inside the text (what Android apps send)', () => {
    expect(sharedFromSearch('?shared_url=https%3A%2F%2Fvm.tiktok.com%2FZMh4AbCdE%2F')).toBe('https://vm.tiktok.com/ZMh4AbCdE/');
    expect(sharedFromSearch('?shared_title=%D7%A2%D7%95%D7%92%D7%94&shared_text=%D7%AA%D7%A8%D7%90%D7%95%20https%3A%2F%2Fwww.instagram.com%2Freel%2FC9xYz12AbCd%2F')).toBe('תראו https://www.instagram.com/reel/C9xYz12AbCd/');
    expect(sharedFromSearch('?mode=signIn&oobCode=x')).toBeNull();
    expect(sharedFromSearch('')).toBeNull();
  });

  it('moves the shared link to the import page and out of the address bar', () => {
    const replaced: string[] = [];
    const loc = { search: '?shared_url=https%3A%2F%2Fyoutu.be%2FdQw4w9WgXcQ', pathname: '/' } as Location;
    const hist = { replaceState: (_d: unknown, _t: string, url: string) => replaced.push(url) } as unknown as History;
    expect(captureShare(loc, hist)).toBe(true);
    expect(replaced).toEqual(['/#/import']);
    expect(takeSharedImport()).toBe('https://youtu.be/dQw4w9WgXcQ');
    expect(sessionStorage.getItem('cookbook.sharedImport')).toBeNull(); // out of storage at once
    // A second mount of the import page (the family settling) still gets it, until it's used.
    expect(takeSharedImport()).toBe('https://youtu.be/dQw4w9WgXcQ');
    forgetSharedImport();
    expect(takeSharedImport()).toBeNull();
  });

  it('does nothing for a normal start (including the email sign-in link)', () => {
    const hist = { replaceState: () => {
      throw new Error('should not navigate');
    } } as unknown as History;
    expect(captureShare({ search: '?mode=signIn&oobCode=abc', pathname: '/' } as Location, hist)).toBe(false);
  });
});

describe('a shared link starts the import (UX A4)', () => {
  const LINK = 'https://www.instagram.com/reel/C9xRecipe01/?igsh=MWQ1ZGUxMzBkMA==';

  it('a link inside shared text is the one to import (what Android apps send)', () => {
    const text = `תראו איזה מתכון! ${LINK}`;
    expect(sharedFromSearch(`?shared_text=${encodeURIComponent(text)}`)).toBe(text);
    expect(linkToImport(text)).toBe(text);
    expect(linkToImport(LINK)).toBe(LINK);
    expect(linkToImport('www.youtube.com/watch?v=dQw4w9WgXcQ')).not.toBeNull();
  });

  it('text without a link only pre-fills: nothing to start', () => {
    expect(linkToImport('2 כוסות קמח, כוס סוכר, 3 ביצים. מערבבים ואופים 35 דקות ב-180 מעלות.')).toBeNull();
    expect(linkToImport('Best chocolate cake: 200g flour, 3 eggs')).toBeNull();
    expect(linkToImport('   ')).toBeNull();
    expect(linkToImport(null)).toBeNull();
    // A link buried in a long text is a recipe text, not a link to import.
    expect(linkToImport(`${'מערבבים היטב. '.repeat(30)} ${LINK}`)).toBeNull();
  });

  it('a javascript: or data: "link" is never started', () => {
    expect(linkToImport('javascript:alert(1)')).toBeNull();
    expect(linkToImport('data:text/html,<script>alert(1)</script>')).toBeNull();
  });
});
