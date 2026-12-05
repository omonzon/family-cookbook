import { expect, test, type Page } from '@playwright/test';
import type { GuardReport, GuardRule } from '../src/layout-guards';
import { runGuards } from './support/guards';

// Deliberately broken (and deliberately tricky-but-fine) fixtures for the layout-guards library.
// Hebrew text with niqqud and mixed bidi content, so the fixtures look like the real app.

const IMG_4x3 = `data:image/svg+xml,${encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' width='400' height='300'><rect width='400' height='300' fill='#c96'/></svg>",
)}`;
const LONG_HE =
  'סַבְתָּא רוּחָמָה הייתה אופה את העוגה הזאת בכל יום שישי בבוקר, והבית כולו היה מתמלא בריח של שמרים וקינמון. ' +
  'את המתכון היא כתבה בכתב יד על גב של מעטפה ישנה מ-1974, עם 500 גרם קמח ו-2 tbsp Vanilla extract.';

async function fixture(page: Page, body: string, css = '') {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.setContent(`<!doctype html>
<html lang="he" dir="rtl"><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  body { margin: 0; font: 1rem/1.5 system-ui, sans-serif; }
  [data-page-frame] { max-width: 600px; margin-inline: auto; padding: 1rem; }
  img { display: block; max-width: 100%; height: auto; }
  ${css}
</style></head><body>${body}</body></html>`);
}

const rules = (r: GuardReport) => [...new Set(r.violations.map((v) => v.rule))].sort();
const targetsOf = (r: GuardReport, rule: GuardRule) =>
  r.violations
    .filter((v) => v.rule === rule)
    .flatMap((v) => v.targets)
    .join(' | ');

test.describe('clean page', () => {
  test('a healthy RTL page with tricky-but-valid content has no violations', async ({ page }) => {
    await fixture(
      page,
      `<div data-page-frame>
        <h1>עוּגַת שְׁמָרִים שֶׁל סָבְתָא</h1>
        <p>${LONG_HE} <span>טקסט עטוף בתוך <bdi>span</bdi> שנשבר על פני כמה שורות ${LONG_HE}</span> <bdi>250 גרם</bdi></p>
        <span class="sr-only">שלב 1:</span>
        <div hidden><p style="height:1rem;overflow:hidden">${LONG_HE}</p></div>
        <figure style="position:relative;margin:0">
          <img src="${IMG_4x3}" width="400" height="300" alt="" data-aspect="4:3" style="width:100%;aspect-ratio:4/3">
          <img src="${IMG_4x3}" width="40" height="30" alt="" data-decor style="position:absolute;inset-block-start:8px;inset-inline-end:8px;width:40px">
        </figure>
        <h3 data-clamp style="display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">${LONG_HE}</h3>
        <div data-clamp style="max-height:3rem;overflow:hidden"><p>${LONG_HE}</p></div>
        <pre style="overflow:auto;max-height:3rem">${LONG_HE}\n${LONG_HE}\n${LONG_HE}</pre>
        <p style="overflow-wrap:anywhere">https://example.com/grandma/recipes/chicken-soup-original-scan-1962-page-1</p>
      </div>`,
      '.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}',
    );
    const report = await runGuards(page);
    expect(report.violations).toEqual([]);
    expect(report.checked.boxes).toBeGreaterThan(5);
    expect(report.checked.images).toBe(2);
  });
});

test.describe('internal scroller', () => {
  // The home action row (ScrollRow): one swipeable line on phones. Its hidden buttons are
  // clipped by the scroller, so they are not outside the frame and the page doesn't scroll.
  const row = () => `<div data-page-frame style="max-width:360px">
      <nav aria-label="פעולות בספר" id="row" style="display:flex;flex-wrap:nowrap;gap:8px;overflow:auto hidden;padding:6px;margin:-6px">
        ${['מתכון חדש', 'ייבוא מתכון', 'יועץ', 'רשימת קניות', 'תכנון שבועי', 'ספר להדפסה', 'ניהול קטגוריות', 'סל המחזור', 'ניהול המשפחה']
          .map((t) => `<a href="#" style="flex-shrink:0;white-space:nowrap;min-height:44px;padding-inline:20px;border:1px solid">${t}</a>`)
          .join('')}
      </nav>
      <p>${LONG_HE}</p>
    </div>`;

  test('a horizontal row scrolled inside its own box is not a violation, at the start or scrolled', async ({ page }) => {
    await fixture(page, row());
    const sizes = await page.locator('#row').evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
    expect(sizes.sw).toBeGreaterThan(sizes.cw);
    expect((await runGuards(page)).violations).toEqual([]);
    await page.locator('#row').evaluate((el) => el.scrollBy({ left: -400 }));
    expect((await runGuards(page)).violations).toEqual([]);
  });

  test('the same row without its own scroller still fails (outside-frame)', async ({ page }) => {
    await fixture(page, row().replace('overflow:auto hidden;', ''));
    expect(rules(await runGuards(page))).toContain('outside-frame');
  });
});

test.describe('horizontal scroll', () => {
  test('content wider than the viewport fails', async ({ page }) => {
    await fixture(page, `<div data-page-frame><p>שלום</p></div><div style="width:150vw;height:10px"></div>`);
    expect(rules(await runGuards(page))).toContain('horizontal-scroll');
  });
});

test.describe('outside frame', () => {
  test('text pushed past the frame on the start (right) side fails even with no scrollbar', async ({ page }) => {
    await fixture(page, `<div data-page-frame><p data-guard-name="pushed" style="margin-inline-start:-120px">${LONG_HE}</p></div>`);
    const report = await runGuards(page);
    expect(rules(report)).toEqual(['outside-frame']);
    expect(targetsOf(report, 'outside-frame')).toContain('pushed');
  });

  test('a sticky layer marked data-overlay may cover page text, but not its own text', async ({ page }) => {
    const bar = (inner: string) =>
      `<div data-page-frame><p style="height:2000px">${LONG_HE}</p><div data-overlay style="position:sticky;bottom:0;background:#fff">${inner}</div></div>`;
    await fixture(page, bar('<button>שמירה</button>'));
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(rules(await runGuards(page))).toEqual([]);
    await fixture(page, bar('<span style="display:block">שמירה</span><span style="display:block;margin-top:-1em">ביטול</span>'));
    expect(rules(await runGuards(page))).toContain('overlap');
  });

  test('text inside a closed <details> is not checked; the same text opened is', async ({ page }) => {
    const body = (open: string) =>
      `<div data-page-frame><details ${open}><summary>סינון</summary><p data-guard-name="inner" style="margin-inline-start:-120px">${LONG_HE}</p></details></div>`;
    await fixture(page, body(''));
    expect(rules(await runGuards(page))).toEqual([]);
    await fixture(page, body('open'));
    expect(targetsOf(await runGuards(page), 'outside-frame')).toContain('inner');
  });

  test('without a frame marker the viewport is the frame', async ({ page }) => {
    await fixture(page, `<h2 data-guard-name="edge" style="margin-inline-start:-50px">כותרת שבורחת מהמסך</h2>`);
    const report = await runGuards(page);
    expect(targetsOf(report, 'outside-frame')).toContain('edge');
  });

  test('an image wider than the frame fails', async ({ page }) => {
    await fixture(
      page,
      `<div data-page-frame><img data-guard-name="wide" src="${IMG_4x3}" width="400" height="300" alt="" style="max-width:none;width:700px;height:auto"></div>`,
    );
    expect(targetsOf(await runGuards(page), 'outside-frame')).toContain('wide');
  });
});

test.describe('clipped text', () => {
  test('fixed height with overflow hidden fails', async ({ page }) => {
    await fixture(page, `<div data-page-frame><div data-guard-name="box" style="height:2.5rem;overflow:hidden"><p>${LONG_HE}</p></div></div>`);
    const report = await runGuards(page);
    expect(rules(report)).toEqual(['clipped-text']);
    expect(targetsOf(report, 'clipped-text')).toContain('box');
  });

  test('single-line ellipsis without data-clamp fails', async ({ page }) => {
    await fixture(
      page,
      `<div data-page-frame><p data-guard-name="ellipsis" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${LONG_HE}</p></div>`,
    );
    expect(targetsOf(await runGuards(page), 'clipped-text')).toContain('ellipsis');
  });

  test('the same clipping marked data-clamp passes', async ({ page }) => {
    await fixture(
      page,
      `<div data-page-frame><p data-clamp style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${LONG_HE}</p>
       <div data-clamp style="height:2.5rem;overflow:hidden"><p>${LONG_HE}</p></div></div>`,
    );
    expect((await runGuards(page)).violations).toEqual([]);
  });
});

test.describe('overlap', () => {
  test('two text blocks overlapping fail', async ({ page }) => {
    await fixture(
      page,
      `<div data-page-frame><p data-guard-name="p1">${LONG_HE}</p><p data-guard-name="p2" style="margin-block-start:-2.5rem">${LONG_HE}</p></div>`,
    );
    const report = await runGuards(page);
    expect(rules(report)).toEqual(['overlap']);
    expect(targetsOf(report, 'overlap')).toMatch(/p1.*p2|p2.*p1/);
  });

  test('an image covering a heading fails', async ({ page }) => {
    await fixture(
      page,
      `<div data-page-frame style="position:relative"><h2 data-guard-name="title">מרק עוף של דודה</h2>
       <img data-guard-name="cover" src="${IMG_4x3}" width="400" height="300" alt="" style="position:absolute;inset-block-start:0;inset-inline-start:0;width:200px"></div>`,
    );
    const t = targetsOf(await runGuards(page), 'overlap');
    expect(t).toContain('title');
    expect(t).toContain('cover');
  });

  test('decor over text fails, decor over an image passes', async ({ page }) => {
    await fixture(
      page,
      `<div data-page-frame>
        <figure style="position:relative;margin:0">
          <img src="${IMG_4x3}" width="400" height="300" alt="" data-aspect="4:3" style="width:100%">
          <img data-decor data-guard-name="decor-ok" src="${IMG_4x3}" width="40" height="30" alt="" style="position:absolute;inset-block-start:4px;inset-inline-end:4px;width:40px">
        </figure>
        <div style="position:relative"><p data-guard-name="body-text">${LONG_HE}</p>
          <img data-decor data-guard-name="decor-bad" src="${IMG_4x3}" width="40" height="30" alt="" style="position:absolute;inset-block-start:0;inset-inline-start:20px;width:40px">
        </div>
      </div>`,
    );
    const report = await runGuards(page);
    expect(rules(report)).toEqual(['overlap']);
    const t = targetsOf(report, 'overlap');
    expect(t).toContain('decor-bad');
    expect(t).toContain('body-text');
    expect(t).not.toContain('decor-ok');
  });

  test('two images overlapping fail', async ({ page }) => {
    await fixture(
      page,
      `<div data-page-frame><img data-guard-name="img-a" src="${IMG_4x3}" width="400" height="300" alt="">
       <img data-guard-name="img-b" src="${IMG_4x3}" width="400" height="300" alt="" style="margin-block-start:-100px"></div>`,
    );
    expect(targetsOf(await runGuards(page), 'overlap')).toMatch(/img-a.*img-b|img-b.*img-a/);
  });
});

test.describe('broken images', () => {
  test('an image that failed to load fails', async ({ page }) => {
    await fixture(page, `<div data-page-frame><img data-guard-name="missing" src="does-not-exist.png" width="400" height="300" alt="חסר"></div>`);
    const report = await runGuards(page);
    expect(rules(report)).toEqual(['broken-image']);
    expect(targetsOf(report, 'broken-image')).toContain('missing');
  });

  test('an image rendered at the wrong aspect fails', async ({ page }) => {
    await fixture(
      page,
      `<div data-page-frame><img data-guard-name="squashed" src="${IMG_4x3}" width="400" height="300" alt="" data-aspect="1:1" style="width:300px;height:225px"></div>`,
    );
    expect(targetsOf(await runGuards(page), 'broken-image')).toContain('squashed');
  });
});

test('rules option limits which checks run', async ({ page }) => {
  await fixture(page, `<div data-page-frame><p>שלום</p></div><div style="width:150vw;height:10px"></div>`);
  expect((await runGuards(page, { rules: ['overlap'] })).violations).toEqual([]);
});

// ---------- rule 6: text over an image needs a scrim (PLAN.md §13א feature 5) ----------
const OVER = (scrimStyle: string, extra = '') => `<div data-page-frame>
  <div data-over-image style="display:grid">
    <img src="${IMG_4x3}" width="400" height="300" alt="" style="grid-area:1/1;width:100%;aspect-ratio:4/3">
    <div ${scrimStyle} style="grid-area:1/1;align-self:end;padding:1rem;${extra}"><h1 data-guard-name="title" style="margin:0;color:#fff">עוּגַת שְׁמָרִים</h1></div>
  </div></div>`;

test.describe('text over an image (scrim)', () => {
  test('a title on its scrim over the photo is fine', async ({ page }) => {
    await fixture(page, OVER('data-scrim', 'background:rgb(28 22 18 / 62%)'));
    expect((await runGuards(page)).violations).toEqual([]);
  });
  test('a title over the photo with no scrim fails (scrim, not overlap)', async ({ page }) => {
    await fixture(page, OVER(''));
    const report = await runGuards(page);
    expect(rules(report)).toEqual(['scrim']);
    expect(targetsOf(report, 'scrim')).toContain('title');
  });
  test('a scrim that is see-through fails', async ({ page }) => {
    await fixture(page, OVER('data-scrim', 'background:rgb(0 0 0 / 15%)'));
    expect(rules(await runGuards(page))).toEqual(['scrim']);
  });
  test('text that sticks out of its scrim fails', async ({ page }) => {
    await fixture(page, OVER('data-scrim', 'background:rgb(0 0 0 / 70%);height:1rem;overflow:visible'));
    expect(rules(await runGuards(page))).toContain('scrim');
  });
  test('a title on its scrim but painted under the photo fails', async ({ page }) => {
    await fixture(
      page,
      `<div data-page-frame><div data-over-image style="display:grid;position:relative">
        <div style="grid-area:1/1;position:relative;aspect-ratio:4/3"><img src="${IMG_4x3}" width="400" height="300" alt="" style="position:absolute;inset:0;width:100%;height:100%"></div>
        <div data-scrim style="grid-area:1/1;align-self:end;padding:1rem;background:rgb(28 22 18 / 62%)"><h1 data-guard-name="buried" style="margin:0;color:#fff">עוּגַת שְׁמָרִים</h1></div>
      </div></div>`,
    );
    const report = await runGuards(page);
    expect(rules(report)).toEqual(['scrim']);
    expect(report.violations[0]?.message).toContain('under');
  });
  // UX B1: a fixed bar (the phone's bottom navigation) is an opaque layer marked data-overlay; a title
  // that happens to sit under it at this scroll position is covered by design, not buried.
  const BAR = (attr: string) => `<div ${attr} style="position:fixed;inset-inline:110px;inset-block-start:0;block-size:100vh;background:#fffdf8;z-index:5"><a href="#/">ספר</a></div>`;
  test('a title on its scrim, covered by an opaque data-overlay bar (fixed navigation), is fine', async ({ page }) => {
    await fixture(page, OVER('data-scrim', 'background:rgb(28 22 18 / 62%)') + BAR('data-overlay'));
    expect((await runGuards(page)).violations).toEqual([]);
  });
  test('the same cover by a layer without data-overlay still fails (painted under)', async ({ page }) => {
    await fixture(page, OVER('data-scrim', 'background:rgb(28 22 18 / 62%)') + BAR(''));
    expect(rules(await runGuards(page))).toContain('scrim');
  });
  test('a data-overlay layer INSIDE the over-image container still buries the title (only outside layers are exempt)', async ({ page }) => {
    await fixture(
      page,
      `<div data-page-frame><div data-over-image style="display:grid;position:relative">
        <img src="${IMG_4x3}" width="400" height="300" alt="" style="grid-area:1/1;width:100%;aspect-ratio:4/3">
        <div data-scrim style="grid-area:1/1;align-self:end;padding:1rem;background:rgb(28 22 18 / 62%)"><h1 data-guard-name="title" style="margin:0;color:#fff">עוּגַת שְׁמָרִים</h1></div>
        <div data-overlay style="grid-area:1/1;position:relative;z-index:5;background:#fffdf8"></div>
      </div></div>`,
    );
    const report = await runGuards(page);
    expect(rules(report)).toContain('scrim');
    expect(report.violations.find((v) => v.rule === 'scrim')?.message).toContain('under');
  });
  test('text on an image outside a data-over-image container is still an overlap', async ({ page }) => {
    await fixture(page, `<div data-page-frame><img src="${IMG_4x3}" width="400" height="300" alt=""><p style="margin-block-start:-100px">כיתוב על התמונה</p></div>`);
    const r = rules(await runGuards(page));
    expect(r).toContain('overlap');
    expect(r).not.toContain('scrim');
  });
});

// ---------- rule 7: print on A4 (no photo across a page boundary, no orphan heading) ----------
const PAGE_H = 1000; // px of printable height per page in these fixtures
test.describe('print', () => {
  const css = 'figure{margin:0} .keep{break-inside:avoid} h2.keep-next{break-after:avoid}';
  test('kept-together photos and headings that stay with their text are fine', async ({ page }) => {
    await fixture(
      page,
      `<div data-page-frame><h2 class="keep-next">רכיבים</h2><p>${LONG_HE}</p>
       <figure class="keep"><img src="${IMG_4x3}" width="400" height="300" alt="" style="width:100%"></figure></div>`,
      css,
    );
    await page.emulateMedia({ media: 'print' });
    expect((await runGuards(page, { print: { pageHeightPx: PAGE_H } })).violations).toEqual([]);
  });
  test('a photo that may split across pages fails', async ({ page }) => {
    await fixture(page, `<div data-page-frame><img data-guard-name="split" src="${IMG_4x3}" width="400" height="300" alt="" style="width:100%"></div>`, css);
    await page.emulateMedia({ media: 'print' });
    const report = await runGuards(page, { print: { pageHeightPx: PAGE_H } });
    expect(rules(report)).toEqual(['print']);
    expect(targetsOf(report, 'print')).toContain('split');
  });
  test('a photo taller than a page fails even when kept together', async ({ page }) => {
    await fixture(page, `<div data-page-frame><figure class="keep"><img data-guard-name="tall" src="${IMG_4x3}" width="400" height="300" alt="" style="width:100%;height:1200px"></figure></div>`, css);
    await page.emulateMedia({ media: 'print' });
    expect(targetsOf(await runGuards(page, { print: { pageHeightPx: PAGE_H } }), 'print')).toContain('tall');
  });
  test('a heading that may be left alone at the bottom of a page fails', async ({ page }) => {
    await fixture(page, `<div data-page-frame><h2 data-guard-name="orphan">אופן ההכנה</h2><p>${LONG_HE}</p></div>`, css);
    await page.emulateMedia({ media: 'print' });
    const report = await runGuards(page, { print: { pageHeightPx: PAGE_H } });
    expect(rules(report)).toEqual(['print']);
    expect(targetsOf(report, 'print')).toContain('orphan');
  });
  test('print checks run only when asked (they need the page height)', async ({ page }) => {
    await fixture(page, `<div data-page-frame><h2>אופן ההכנה</h2><p>${LONG_HE}</p></div>`, css);
    expect((await runGuards(page)).violations).toEqual([]);
  });
});

test('rootSelector limits the checks to one part of the page (the editor preview)', async ({ page }) => {
  await fixture(
    page,
    `<div data-page-frame><div id="preview" style="width:300px"><p>בתוך התצוגה</p></div>
     <img src="${IMG_4x3}" width="400" height="300" alt=""><p style="margin-block-start:-100px">מחוץ לתצוגה</p></div>`,
  );
  expect(rules(await runGuards(page))).toContain('overlap');
  expect((await runGuards(page, { rootSelector: '#preview', frameSelector: '#preview' })).violations).toEqual([]);
});
