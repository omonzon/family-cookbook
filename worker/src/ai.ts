import type { Env } from './env';
import { HttpError } from './errors';
import { fetchPublicPage } from './egress';
import { deleteFile, generateJson, uploadFile, waitActive, type GeminiDeps, type Part } from './gemini';
import {
  extractCommentSectionText,
  extractContinuationUrls,
  extractIframeUrls,
  findRecipes,
  hasContinuationCue,
  jsonLdFallback,
  jsonLdText,
  pageText,
  toJsonLdRecipe,
} from './jsonld';
import { SYSTEM_PROMPT, hasPictures, responseSchema, userParts, type DataKind } from './prompt';
import { acceptImageUrl, pickImageUrl } from './pageImage';
import { fetchPost, recipeLinksIn, resolveLink } from './reels';
import {
  IMPORT_LIMITS,
  maxRecipesFor,
  VIDEO_MIME,
  aiResultSchema,
  allowedIdsOf,
  bookFieldsWithin,
  coversWithin,
  extractResponseSchema,
  type AiResult,
  type AllowedIds,
  type BookWindow,
  type ExtractRequest,
  type ExtractResponse,
  type ImportOptions,
  type SourceInfo,
} from '../../src/model/importSchema';
import { stripPersonalData } from '../../src/model/privacy';

// AI import (PLAN.md §4 item 8, §13ב). The path from cheap to expensive, stopping as soon as
// there is a recipe: JSON-LD → caption → a recipe link in the caption → the video itself.

export interface AiDeps extends GeminiDeps {
  /** Spends one unit of the per-user video budget (YouTube analysis inside a reel import). */
  takeVideoBudget: () => Promise<void>;
}

interface Ctx {
  env: Env;
  deps: AiDeps;
  options: ImportOptions;
  allowed: AllowedIds;
  /** F3: the pictures are a window of a cookbook (the request said so): the page fields. */
  book?: BookWindow;
  /** Recipes kept from one answer (`maxRecipesFor`): 12 for photos and PDF pages, 5 otherwise. */
  maxRecipes: number;
}

const maxRecipesOf = (ctx: Ctx) => ctx.maxRecipes;

async function runAi(ctx: Ctx, kind: DataKind, data: { text?: string; media?: Part[] }): Promise<AiResult> {
  const pictures = hasPictures(kind);
  const sent = pictures ? (data.media?.length ?? 0) : 0;
  const frame = ctx.book && pictures ? { start: ctx.book.start, total: ctx.book.total, pictures: sent } : undefined;
  const raw = await generateJson(ctx.env, ctx.deps, { system: SYSTEM_PROMPT, parts: userParts(ctx.options, kind, data, frame), schema: responseSchema(ctx.options, pictures, frame !== undefined) });
  const parsed = aiResultSchema(ctx.allowed, maxRecipesOf(ctx)).safeParse(raw);
  if (!parsed.success) throw new HttpError(502, 'ai_bad_output', 'The AI returned something unexpected');
  // G3: a cover box means something only for photographs and PDF pages, and only for a picture that was
  // really sent. For text, a caption, a web page or a video, whatever the model put there is dropped.
  // F3: the same for the page fields of a cookbook window: they exist only when the request was one.
  return { ...parsed.data, recipes: bookFieldsWithin(coversWithin(parsed.data.recipes, sent), frame ? sent : null) };
}

const emptySource = (kind: SourceInfo['kind'], from: SourceInfo['extractedFrom']): SourceInfo => ({
  kind,
  platform: null,
  url: null,
  urlHash: null,
  author: null,
  authorUrl: null,
  imageUrl: null,
  extractedFrom: from,
  originalText: '',
});

function finish(ctx: Ctx, res: unknown): ExtractResponse {
  // The last gate on the Worker: the same schema the client checks again.
  const parsed = extractResponseSchema(ctx.allowed, maxRecipesOf(ctx)).safeParse(res);
  if (!parsed.success) throw new HttpError(502, 'ai_bad_output', 'The import result did not pass validation');
  return parsed.data;
}

function done(ctx: Ctx, result: AiResult, source: SourceInfo, via: 'jsonld' | 'ai' | 'caption' | 'video'): ExtractResponse {
  if (result.recipes.length) return finish(ctx, { status: 'ok', via, recipes: result.recipes, source });
  return finish(ctx, { status: 'no_recipe', source, reason: result.noRecipeReason || 'לא נמצא מתכון' });
}

interface WebsiteResult {
  result: AiResult;
  via: 'jsonld' | 'ai';
  text: string;
  author: string | null;
  /** G1: the page's main photo (JSON-LD, og:image, twitter:image), a validated https link or null. */
  imageUrl: string | null;
}

const aiDown = (e: unknown) => e instanceof HttpError && (e.code === 'ai_quota' || e.code === 'ai_busy' || e.code === 'ai_unavailable');

function isIncompleteRecipe(r: AiResult['recipes'][number]): boolean {
  const ingredientCount = r.groups.reduce((sum, g) => sum + g.items.length, 0);
  return r.steps.length === 0 || ingredientCount === 0;
}

async function importWebsite(ctx: Ctx, url: string, preambleText = ''): Promise<WebsiteResult> {
  const page = await fetchPublicPage(url, ctx.env, ctx.deps.fetch);
  const rawRecipes = findRecipes(page.html);
  // The photo comes from the page we already hold: no second request (the bytes are fetched later, by G2).
  const imageUrl = pickImageUrl(page.html, page.url.href, rawRecipes);
  const recipes = rawRecipes
    .map(toJsonLdRecipe)
    .filter((r) => r.ingredients.length > 0 || r.steps.length > 0);
  const complete = recipes.filter((r) => r.ingredients.length > 0 && r.steps.length > 0);
  const mainBody = pageText(page.html);
  const shouldFollowContinuation = hasContinuationCue(mainBody) && (complete.length === 0 || (complete[0]?.steps.length ?? 0) <= 1);
  if (complete.length && !shouldFollowContinuation) {
    const jsonLdBlock = complete.map(jsonLdText).join('\n\n---\n\n');
    const combinedText = preambleText.trim()
      ? `${preambleText.trim()}\n\n--- המשך מהקישור ---\n\n${jsonLdBlock}`
      : jsonLdBlock;
    const text = stripPersonalData(combinedText).slice(0, IMPORT_LIMITS.text);
    let result: AiResult;
    try {
      result = await runAi(ctx, 'recipe data from a web page', { text });
    } catch (e) {
      // The structured data is good enough to review by hand when the AI is out of quota.
      if (!aiDown(e)) throw e;
      result = aiResultSchema(ctx.allowed).parse(jsonLdFallback(complete));
    }
    if (result.recipes.some((r) => r.steps.length > 0)) {
      return { result, via: 'jsonld', text, author: complete[0]?.author || null, imageUrl };
    }
  }

  // Either there was no JSON-LD, it was partial, or the page indicated the full recipe continues elsewhere.
  const allJsonLd = [...recipes];
  const textBlocks: string[] = [];
  if (preambleText.trim()) textBlocks.push(preambleText.trim());
  if (recipes.length) textBlocks.push(recipes.map(jsonLdText).join('\n\n---\n\n'));
  if (mainBody) textBlocks.push(mainBody);
  const commentText = extractCommentSectionText(page.html);
  if (commentText && !mainBody.includes(commentText.slice(0, 60))) {
    textBlocks.push(`--- המשך מהתגובות ---\n${commentText}`);
  }

  for (const iframeUrl of extractIframeUrls(page.html, page.url.href)) {
    try {
      const sub = await fetchPublicPage(iframeUrl, ctx.env, ctx.deps.fetch);
      const subRecipes = findRecipes(sub.html)
        .map(toJsonLdRecipe)
        .filter((r) => r.ingredients.length > 0 || r.steps.length > 0);
      if (subRecipes.length) {
        allJsonLd.push(...subRecipes);
        textBlocks.push(subRecipes.map(jsonLdText).join('\n\n---\n\n'));
      }
      const subBody = pageText(sub.html, 8_000);
      if (subBody) textBlocks.push(subBody);
    } catch {
      // An unreachable or blocked iframe must not abort importing the main page.
    }
  }

  // Follow continuation links ("להמשך המתכון / למתכון המלא בקישור") and combine their text with this page.
  const continuationCandidates = [...extractContinuationUrls(page.html, page.url.href)];
  if (hasContinuationCue(mainBody)) {
    for (const u of recipeLinksIn(mainBody)) {
      if (u !== page.url.href && !continuationCandidates.includes(u)) continuationCandidates.push(u);
    }
  }
  const visited = new Set<string>([page.url.href]);
  for (const nextUrl of continuationCandidates.slice(0, 2)) {
    if (visited.has(nextUrl)) continue;
    visited.add(nextUrl);
    try {
      const cont = await fetchPublicPage(nextUrl, ctx.env, ctx.deps.fetch);
      const contRecipes = findRecipes(cont.html)
        .map(toJsonLdRecipe)
        .filter((r) => r.ingredients.length > 0 || r.steps.length > 0);
      if (contRecipes.length) {
        allJsonLd.push(...contRecipes);
        textBlocks.push(`--- המשך מהקישור ---\n${contRecipes.map(jsonLdText).join('\n\n---\n\n')}`);
      } else {
        const contBody = pageText(cont.html, 10_000);
        if (contBody) textBlocks.push(`--- המשך מהקישור ---\n${contBody}`);
      }
    } catch {
      // An unreachable or blocked continuation link must not abort importing the main page.
    }
  }

  const text = stripPersonalData(textBlocks.join('\n\n---\n\n')).slice(0, IMPORT_LIMITS.text);
  const author = allJsonLd[0]?.author || null;
  if (text.length < 40) return { result: { recipes: [], noRecipeReason: 'בעמוד כמעט אין טקסט' }, via: 'ai', text, author, imageUrl };
  try {
    return { result: await runAi(ctx, 'web page text', { text }), via: allJsonLd.length ? 'jsonld' : 'ai', text, author, imageUrl };
  } catch (e) {
    if (!aiDown(e) || !allJsonLd.length) throw e;
    return { result: aiResultSchema(ctx.allowed).parse(jsonLdFallback(allJsonLd)), via: 'jsonld', text, author, imageUrl };
  }
}

export async function extract(req: ExtractRequest, env: Env, deps: AiDeps): Promise<ExtractResponse> {
  const ctx: Ctx = { env, deps, options: req.options, allowed: allowedIdsOf(req.options), maxRecipes: maxRecipesFor(req.mode), ...(req.mode === 'images' && req.window ? { book: req.window } : {}) };

  if (req.mode === 'text') {
    const text = stripPersonalData(req.text);
    const result = await runAi(ctx, 'pasted text', { text });
    return done(ctx, result, { ...emptySource('manual', ['text']), originalText: text }, 'ai');
  }

  if (req.mode === 'images') {
    const media: Part[] = req.images.map((i) => ({ inline_data: { mime_type: i.mimeType, data: i.data } }));
    const result = await runAi(ctx, req.from === 'pdf' ? 'PDF pages' : 'recipe photos', { media });
    return done(ctx, result, emptySource('scan', [req.from]), 'ai');
  }

  const link = await resolveLink(req.url, env, deps.fetch);

  if (!link.platform) {
    const w = await importWebsite(ctx, link.url);
    const source: SourceInfo = { ...emptySource('website', ['website']), url: link.url, urlHash: link.urlHash, author: w.author, imageUrl: w.imageUrl, originalText: w.text };
    return done(ctx, w.result, source, w.via);
  }

  // A reel, post or video (§13ב). Caption and creator through the official oEmbed.
  const post = await fetchPost(link.platform, link.url, env, deps.fetch);
  const caption = stripPersonalData(post.caption);
  const source: SourceInfo = {
    kind: link.contentType === 'video' ? 'video' : 'reel',
    platform: link.platform,
    url: link.url,
    urlHash: link.urlHash,
    author: post.author,
    authorUrl: post.authorUrl,
    // The post's own picture (G1); the same gate as a page's image.
    imageUrl: acceptImageUrl(post.imageUrl),
    extractedFrom: ['caption'],
    originalText: caption,
  };

  const links = recipeLinksIn(post.caption);
  let fromCaption: AiResult | null = null;
  if (link.platform !== 'youtube' && caption.trim().length >= 15) {
    fromCaption = await runAi(ctx, 'social media caption', { text: caption });
    const hasContinuation = links.length > 0 && (hasContinuationCue(caption) || fromCaption.recipes.some(isIncompleteRecipe));
    if (fromCaption.recipes.length && !hasContinuation) {
      return done(ctx, fromCaption, source, 'caption');
    }
  }

  // "Full recipe on my site" or continuation link: fetch the linked website page(s), combine with
  // the post caption (and any first-comment continuation), and import the complete merged recipe.
  for (const href of links) {
    try {
      const w = await importWebsite(ctx, href, caption);
      // The post's picture wins; the recipe site's photo is the fallback.
      if (w.result.recipes.length) {
        return done(
          ctx,
          w.result,
          {
            ...source,
            imageUrl: source.imageUrl ?? w.imageUrl,
            extractedFrom: ['caption', 'website'],
            originalText: w.text || caption,
          },
          w.via,
        );
      }
    } catch (e) {
      if (e instanceof HttpError && e.code === 'ai_quota') throw e;
      // an unreachable or blocked link: try the next path
    }
  }

  if (fromCaption?.recipes.length) {
    return done(ctx, fromCaption, source, 'caption');
  }

  if (link.platform === 'youtube') {
    // YouTube: Gemini watches the public video by URL; nothing is downloaded here.
    await deps.takeVideoBudget();
    const fromVideo = await runAi(ctx, 'video', { media: [{ file_data: { file_uri: link.url } }] });
    return done(ctx, fromVideo, { ...source, extractedFrom: ['caption', 'video'] }, 'video');
  }

  // Instagram, TikTok, Facebook, Threads: never downloaded server-side. The person uploads it.
  return finish(ctx, { status: 'needs_video', source });
}

/** Decodes the options header of a video upload (base64url JSON). */
export function optionsFromHeader(value: string | undefined): unknown {
  if (!value || value.length > 48_000 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const b64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))) as unknown;
  } catch {
    return null;
  }
}

export function checkVideo(contentType: string | undefined, contentLength: string | undefined): { mime: string; size: number } {
  const mime = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (!(VIDEO_MIME as readonly string[]).includes(mime)) throw new HttpError(415, 'unsupported_media', 'Upload an mp4, mov or webm video');
  const size = Number(contentLength);
  if (!Number.isInteger(size) || size <= 0) throw new HttpError(411 as 400, 'bad_request', 'Content-Length is required');
  if (size > IMPORT_LIMITS.videoBytes) throw new HttpError(413, 'payload_too_large', 'The video is larger than 100 MB');
  return { mime, size };
}

/** A video the person uploaded (their own saved copy or screen recording), analysed and deleted. */
export async function extractVideo(env: Env, deps: AiDeps, options: ImportOptions, body: ReadableStream, video: { mime: string; size: number }): Promise<ExtractResponse> {
  const ctx: Ctx = { env, deps, options, allowed: allowedIdsOf(options), maxRecipes: maxRecipesFor('video') };
  const file = await uploadFile(env, deps, body, video.size, video.mime);
  try {
    // Inside the try: a FAILED state, a timeout or a 429 while polling still deletes the file.
    await waitActive(env, deps, file);
    const result = await runAi(ctx, 'video', { media: [{ file_data: { file_uri: file.uri, mime_type: file.mimeType } }] });
    return done(ctx, result, emptySource('video', ['video']), 'video');
  } finally {
    await deleteFile(env, deps, file.name);
  }
}
