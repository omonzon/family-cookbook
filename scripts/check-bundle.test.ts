import { describe, expect, it } from 'vitest';
import { initialScripts } from './check-bundle.mjs';

describe('initialScripts', () => {
  it('takes the module entry and its modulepreloads, once each, without classic scripts or CSS', () => {
    const html = `<script src="/prefs-boot.js"></script>
      <script type="module" crossorigin src="/assets/index-Ab12.js"></script>
      <link rel="modulepreload" crossorigin href="/assets/app-Cd34.js">
      <link rel="modulepreload" crossorigin href="/assets/app-Cd34.js">
      <link rel="stylesheet" href="/assets/index-Ef56.css">`;
    expect(initialScripts(html)).toEqual(['assets/index-Ab12.js', 'assets/app-Cd34.js']);
  });
  it('returns nothing for a page without a module entry', () => {
    expect(initialScripts('<html></html>')).toEqual([]);
  });
});
