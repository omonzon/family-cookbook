// schema.org/Recipe from a page's JSON-LD (PLAN.md §4 item 8): tried before any AI on page text.
// Handles a single object, arrays, @graph, "@type": ["Recipe", ...] and HowToSection steps.

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8}|#39);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const plain = (v: unknown): string => (typeof v === 'string' ? decodeEntities(v.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim() : typeof v === 'number' ? String(v) : '');

function isRecipe(o: Obj): boolean {
  const t = o['@type'];
  return t === 'Recipe' || (Array.isArray(t) && t.includes('Recipe'));
}

function collect(node: unknown, out: Obj[], depth = 0): void {
  if (depth > 6 || out.length >= 5) return;
  if (Array.isArray(node)) {
    for (const n of node) collect(n, out, depth + 1);
    return;
  }
  if (!isObj(node)) return;
  if (isRecipe(node)) {
    out.push(node);
    return;
  }
  if (node['@graph']) collect(node['@graph'], out, depth + 1);
  if (isObj(node.mainEntity)) collect(node.mainEntity, out, depth + 1);
}

/** Every schema.org Recipe in the page's ld+json blocks (at most 5). Bad JSON blocks are skipped. */
export function findRecipes(html: string): Obj[] {
  const out: Obj[] = [];
  const re = /<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script\s*>/gi;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    try {
      collect(JSON.parse((m[1] ?? '').trim()), out);
    } catch {
      // ignore a malformed block
    }
  }
  return out;
}

function list(v: unknown): unknown[] {
  return Array.isArray(v) ? v : v === undefined || v === null ? [] : [v];
}

function steps(v: unknown, depth = 0): string[] {
  if (depth > 4) return [];
  if (typeof v === 'string') return v.split(/\n+/).map(plain).filter(Boolean);
  const out: string[] = [];
  for (const s of list(v)) {
    if (typeof s === 'string') out.push(...steps(s, depth + 1));
    else if (isObj(s)) {
      if (s['@type'] === 'HowToSection' || Array.isArray(s.itemListElement)) {
        const name = plain(s.name);
        if (name) out.push(`== ${name} ==`);
        out.push(...steps(s.itemListElement, depth + 1));
      } else {
        const t = plain(s.text) || plain(s.name);
        if (t) out.push(t);
      }
    }
  }
  return out;
}

function personName(v: unknown): string {
  for (const a of list(v)) {
    if (typeof a === 'string') return plain(a);
    if (isObj(a) && a.name) return plain(a.name);
  }
  return '';
}

/** ISO 8601 duration (PT1H30M) → minutes, or null. */
export function isoMinutes(v: unknown): number | null {
  if (typeof v !== 'string') return null;
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/.exec(v.trim());
  if (!m || (!m[1] && !m[2] && !m[3])) return null;
  return Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

export interface JsonLdRecipe {
  title: string;
  author: string;
  servings: string;
  prepMin: number | null;
  cookMin: number | null;
  ingredients: string[];
  steps: string[];
  keywords: string;
}

export function toJsonLdRecipe(o: Obj): JsonLdRecipe {
  return {
    title: plain(o.name).slice(0, 200),
    author: personName(o.author).slice(0, 100),
    servings: plain(list(o.recipeYield)[0]).slice(0, 60),
    prepMin: isoMinutes(o.prepTime),
    cookMin: isoMinutes(o.cookTime) ?? (isoMinutes(o.totalTime) !== null && isoMinutes(o.prepTime) !== null ? Math.max(0, (isoMinutes(o.totalTime) ?? 0) - (isoMinutes(o.prepTime) ?? 0)) : null),
    ingredients: list(o.recipeIngredient ?? o.ingredients).map(plain).filter(Boolean).slice(0, 100),
    steps: steps(o.recipeInstructions).slice(0, 80),
    keywords: (Array.isArray(o.keywords) ? o.keywords.map(plain).join(', ') : plain(o.keywords)).slice(0, 300),
  };
}

/** The recipe as compact text for the AI (much smaller and cleaner than the whole page). */
export function jsonLdText(r: JsonLdRecipe): string {
  return [
    `Title: ${r.title}`,
    r.servings && `Yield: ${r.servings}`,
    r.prepMin !== null && `Prep time (minutes): ${r.prepMin}`,
    r.cookMin !== null && `Cook time (minutes): ${r.cookMin}`,
    r.keywords && `Keywords: ${r.keywords}`,
    'Ingredients:',
    ...r.ingredients.map((i) => `- ${i}`),
    'Method:',
    ...r.steps.map((s, i) => `${i + 1}. ${s}`),
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * No AI available (quota, outage): the same recipe as a raw AI-shaped result, every ingredient
 * marked uncertain because it isn't split into amount/unit/name. It still goes through Zod.
 */
export function jsonLdFallback(all: JsonLdRecipe[]): unknown {
  return {
    recipes: all.map((r) => {
      const servings = /^\s*(\d{1,4})\b/.exec(r.servings)?.[1];
      return {
        title: r.title,
        titleOriginal: r.title,
        story: '',
        servings: servings ? Number(servings) : null,
        prepMin: r.prepMin,
        cookMin: r.cookMin,
        kashrut: null,
        groups: [{ title: '', items: r.ingredients.map((line) => ({ qty: null, unitId: null, unitText: '', name: line, note: '', original: line })) }],
        steps: r.steps.filter((s) => !/^== .* ==$/.test(s)).map((s) => ({ text: s, original: s })),
        courseIds: [],
        mainIngredientIds: [],
        cuisineIds: [],
        dietIds: [],
        occasionIds: [],
        hashtags: [],
        uncertain: ['title', ...r.ingredients.map((_, i) => `groups.0.items.${i}`)],
        sourceLanguage: 'und',
      };
    }),
    noRecipeReason: '',
  };
}

/** Visible page text, for the AI when there is no JSON-LD. */
export function pageText(html: string, max = 20_000): string {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|noscript|svg|nav|header|footer|form|iframe|template)\b[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim()
    .slice(0, max);
}

const IGNORED_IFRAME_HOSTS = /(?:^|\.)(?:googletagmanager\.com|googlesyndication\.com|doubleclick\.net|google\.com|youtube\.com|youtube-nocookie\.com|youtu\.be|vimeo\.com|facebook\.com|instagram\.com|tiktok\.com|twitter\.com|x\.com|spotify\.com|soundcloud\.com|disqus\.com|cloudflare\.com|AddToAny\.com|pinterest\.com)$/i;

/**
 * Extracts up to 3 candidate `<iframe src="...">` URLs that may hold embedded recipe content
 * (e.g. a recipe card or preparation steps hosted in a sub-frame).
 */
export function extractIframeUrls(html: string, baseUrl: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /<iframe\b[^>]*?\b(?:src|data-src)\s*=\s*["']([^"']+)["'][^>]*>/gi;
  for (let m = re.exec(html); m && out.length < 3; m = re.exec(html)) {
    const raw = decodeEntities((m[1] ?? '').trim());
    if (!raw || raw.startsWith('javascript:') || raw.startsWith('data:') || raw.startsWith('about:')) continue;
    try {
      const resolved = new URL(raw, baseUrl);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
      if (IGNORED_IFRAME_HOSTS.test(resolved.hostname)) continue;
      if (resolved.href === baseUrl || seen.has(resolved.href)) continue;
      seen.add(resolved.href);
      out.push(resolved.href);
    } catch {
      // ignore invalid URL
    }
  }
  return out;
}

const CONTINUATION_CUE_RE =
  /(?:המתכון\s+המלא|המשך\s+(?:ה)?מתכון|להמשך\s+(?:ה)?מתכון|למתכון\s+המלא|המשך\s+אופן\s+ההכנה|להמשך\s+ההכנה|המשך\s+הקריאה|הוראות\s+(?:ה)?הכנה\s+בקישור|בתגובה\s+הראשונה|בהודעה\s+הראשונה|בהודעה\s+הנוספת|בתגובות|בקישור\s+(?:המצורף|הבא|למטה)|full\s+recipe|continue\s+(?:to\s+)?(?:the\s+)?recipe|recipe\s+(?:in|at)\s+(?:the\s+)?(?:first\s+)?(?:comment|comments|link)|read\s+more|next\s+page)/i;

const COMMENT_CUE_RE =
  /(?:בתגובה\s+הראשונה|בהודעה\s+הראשונה|בהודעה\s+הנוספת|המשך\s+בתגובה|המתכון\s+בתגובות|בתגובות|first\s+comment|recipe\s+in\s+(?:the\s+)?comments?|pinned\s+comment)/i;

const ANCHOR_CONTINUATION_RE =
  /(?:המתכון\s*המלא|המשך\s*(?:ה)?מתכון|להמשך|למתכון\s*המלא|למתכון|אופן\s*ההכנה|המשך\s*הקריאה|print\s*recipe|full\s*recipe|continue\s*(?:to|reading)?|jump\s*to\s*recipe|next\s*page)/i;

const NOISY_LINK_HOSTS = /(?:^|\.)(?:facebook\.com|instagram\.com|pinterest\.com|twitter\.com|x\.com|whatsapp\.com|t\.me|doubleclick\.net|googletagmanager\.com|addtoany\.com)$/i;

/** True when text indicates the full recipe or its continuation lives in a link or comment. */
export function hasContinuationCue(text: string): boolean {
  return CONTINUATION_CUE_RE.test(text);
}

/** True when text explicitly points to the comments / first reply for the rest of the recipe. */
export function hasCommentCue(text: string): boolean {
  return COMMENT_CUE_RE.test(text);
}

/**
 * Finds up to 2 valid continuation URLs (`<a href="...">`) on a web page whose anchor label or
 * surrounding text indicates the rest of the recipe continues at that link.
 */
export function extractContinuationUrls(html: string, baseUrl: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const baseNoHash = baseUrl.split('#')[0] ?? baseUrl;
  const body = html.replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const re = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi;
  for (let m = re.exec(body); m && out.length < 2; m = re.exec(body)) {
    const rawHref = decodeEntities((m[1] ?? m[2] ?? '').trim());
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:') || rawHref.startsWith('data:') || rawHref.startsWith('mailto:') || rawHref.startsWith('tel:')) continue;
    const anchorText = decodeEntities((m[3] ?? '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    const prefixStart = Math.max(0, m.index - 220);
    const prefixText = decodeEntities(body.slice(prefixStart, m.index).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (!ANCHOR_CONTINUATION_RE.test(anchorText) && !CONTINUATION_CUE_RE.test(prefixText)) continue;
    try {
      const resolved = new URL(rawHref, baseUrl);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
      if (resolved.username || resolved.password) continue;
      const normalizedNoHash = resolved.href.split('#')[0] ?? resolved.href;
      if (normalizedNoHash === baseNoHash || seen.has(normalizedNoHash)) continue;
      if (NOISY_LINK_HOSTS.test(resolved.hostname) && !/sharer|share/.test(resolved.pathname) && !ANCHOR_CONTINUATION_RE.test(anchorText)) continue;
      if (NOISY_LINK_HOSTS.test(resolved.hostname) && /(?:sharer|share|intent)/i.test(resolved.pathname + resolved.search)) continue;
      seen.add(normalizedNoHash);
      out.push(resolved.href);
    } catch {
      // ignore malformed URL
    }
  }
  return out;
}

/**
 * Extracts text from comment / reply containers (up to `max` chars) so recipes split into a first
 * comment past the initial 20 KB of markup are still captured and merged.
 */
export function extractCommentSectionText(html: string, max = 8_000): string {
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const chunks: string[] = [];
  const containerRe = /<(div|section|ol|ul|article)\b[^>]*(?:\b(?:class|id)\s*=\s*(?:"[^"]*(?:comments?|replies|first[-_]?comment|thread)[^"]*"|'[^']*(?:comments?|replies|first[-_]?comment|thread)[^']*'))[^>]*>([\s\S]{1,16000}?)<\/\1\s*>/gi;
  for (let m = containerRe.exec(cleaned); m; m = containerRe.exec(cleaned)) {
    const inner = decodeEntities(
      (m[2] ?? '')
        .replace(/<(?:br|\/p|\/div|\/li)\b[^>]*>/gi, '\n')
        .replace(/<[^>]+>/g, ' '),
    )
      .replace(/[^\S\n]+/g, ' ')
      .replace(/\s*\n\s*/g, '\n')
      .replace(/\n{2,}/g, '\n')
      .trim();
    if (inner.length >= 20) chunks.push(inner);
    if (chunks.join('\n').length >= max) break;
  }
  return chunks.join('\n').slice(0, max);
}
