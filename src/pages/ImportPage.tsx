import type { User } from 'firebase/auth';
import { ArrowRight, Camera, ClipboardPaste, FileText, ImagePlus, Link2, ScanLine, Sparkles, Video } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { AiProgress } from '../components/AiProgress';
import { Button, Notice, TextArea } from '../components/ui';
import { isTextEntry } from '../components/textEntry';
import { appendPasted, boxIsFree, buttonClip, classifyClipboard, pasteAction, pastedFilesNote, readClipboardInput, type ClipboardKind } from '../import/clipboard';
import { ImportError, extract, extractVideo, importErrorMessage, resolveLink, retryWaitSec, type ImportDeps } from '../import/api';
import { importOptionsOf, toDraft, type Lists } from '../import/draft';
import { BOOK_MAX_BYTES, BOOK_MAX_PAGES, classifyPdfPages, pdfRefusal } from '../import/book';
import { BookImport } from '../import/BookImport';
import { MAX_IMPORT_IMAGES, checkImageFile, checkVideoFile, isPdf, openPdf, prepareImage, renderFirstPages, type OpenedPdf, type PreparedImage } from '../import/files';
import { mapLimit } from '../import/mapLimit';
import { ScanUploads } from '../import/scanUploads';
import { planCovers, type CoverEnv } from '../import/covers';
import type { CoverUpload } from '../import/coverUpload';
import { forgetSharedImport, takeSharedImport } from '../import/share';
import { IMPORT_PLANS, importWaitNote, type Plan } from '../import/stages';
import { linkToImport } from '../import/sharedLink';
import { ClickToLoadEmbed, OriginalText, SourceCredit } from '../import/SourcePanel';
import { ScanQueue } from '../import/ScanQueue';
import { idToken, photoConfig } from '../images/config';
import { destroyImage, uploadPhoto } from '../images/upload';
import type { AiRecipe, ExtractResponse, ImportOptions, SourceInfo } from '../model/importSchema';
import { MAX_SCANS, type Recipe } from '../model/recipe';
import { linkIn } from '../model/reelUrl';
import type { OptionLists } from '../options/hooks';
import type { ImportedSource } from '../recipes/api';
import { forceNavigate } from '../router';
import { RecipeEditorPage } from './RecipeEditorPage';

// AI import (PLAN.md §4 item 8, §13ב): link, text, photos, PDF, or the person's own video →
// the Worker → a review screen where nothing is saved without explicit approval.

type Media =
  | {
      kind: 'images';
      urls: string[];
      from: 'image' | 'pdf';
      /** What a cover is cropped from: the photos as they were taken, or the PDF pages as rendered (IMPORT_PLAN G5). */
      originals: Blob[];
      /** The 1600 px copies of the same pictures: the fallback when an original can't be decoded (HEIC). */
      archives: Blob[];
    }
  | { kind: 'none'; /** The person's own video: a frame of it can be the cover (kept in memory only while the import is open). */ video?: Blob };

interface Result {
  recipes: AiRecipe[];
  source: SourceInfo;
  media: Media;
  /** G4/G5: the main photo each recipe may get (a link's photo, a crop of a scan, a video frame), or null. They load and upload beside the review. */
  covers: (CoverUpload | null)[];
  /**
   * The original photos/pages going up to Cloudinary beside the AI call (UX D1); the review screen
   * shows each page's progress and puts the finished ids into originalScanIds. Null without photos.
   */
  uploads: ScanUploads | null;
}

type Step =
  | { s: 'input' }
  /** `run` identifies this wait: a late event of an earlier one must not move the stage. */
  | { s: 'working'; stages: readonly string[]; stage: number; run: number; note?: string }
  | { s: 'error'; message: string; retry: (() => void) | null; waitUntil: number | null }
  | { s: 'duplicate'; recipe: Recipe; proceed: () => void }
  /** IMPORT_PLAN F1: a PDF of more than 10 pages: the cost screen, before anything is read. */
  | { s: 'book'; file: File; numPages: number; note?: string }
  | { s: 'needsVideo'; source: SourceInfo; carousel: boolean }
  | { s: 'noRecipe'; reason: string; source: SourceInfo | null }
  | { s: 'pick'; result: Result; chosen: boolean[] }
  | { s: 'review'; result: Result; queue: number[]; index: number; saved: string[] }
  | { s: 'done'; saved: { id: string; title: string }[] };

const now = () => Date.now();
const MIN_TEXT = 20;
/** Photos decoded and shrunk at the same time (UX D1): more is a memory spike on a phone. */
const PREPARE_AT_ONCE = 2;

function Countdown({ until, onDone }: { until: number; onDone: () => void }) {
  const [left, setLeft] = useState(() => Math.max(0, Math.ceil((until - now()) / 1000)));
  useEffect(() => {
    const t = setInterval(() => {
      const l = Math.max(0, Math.ceil((until - now()) / 1000));
      setLeft(l);
      if (l === 0) {
        clearInterval(t);
        onDone();
      }
    }, 1000);
    return () => clearInterval(t);
  }, [until, onDone]);
  return left > 0 ? <span aria-live="off">({left} שניות)</span> : null;
}

function Card({ title, children, icon }: { title: string; children: ReactNode; icon: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5">
      <h2 className="flex items-center gap-2 text-2xl font-bold">
        {icon}
        {title}
      </h2>
      {children}
    </section>
  );
}

const importedSource = (s: SourceInfo): ImportedSource => ({
  kind: s.kind,
  platform: s.platform,
  url: s.url,
  urlHash: s.urlHash,
  author: s.author,
  authorUrl: s.authorUrl,
  extractedFrom: s.extractedFrom,
  ...(s.originalText ? { originalText: s.originalText } : {}),
});

export function ImportPage({ user, familyId, options, recipes }: { user: User; familyId: string; options: OptionLists; recipes: Recipe[] }) {
  const config = photoConfig;
  const [shared] = useState(() => takeSharedImport());
  const [text, setText] = useState(shared ?? '');
  const [step, setStep] = useState<Step>({ s: 'input' });
  const [attempt, setAttempt] = useState(0);
  const [pasteNote, setPasteNote] = useState<string | null>(null);
  const [canRetryNow, setCanRetryNow] = useState(true);
  const statusRef = useRef<HTMLDivElement>(null);
  const objectUrls = useRef<string[]>([]);
  /** The scan uploads of the import in hand (UX D1): they run beside the AI call and are cleaned up if nobody saves. */
  const uploadsRef = useRef<ScanUploads | null>(null);
  /** The main photos (IMPORT_PLAN G4/G5) of the import in hand: stopped, and destroyed unless a saved recipe holds them, when it ends. */
  const coversRef = useRef<(CoverUpload | null)[]>([]);
  const savedAny = useRef(false);
  /** Numbers the waits, so a late event of an earlier one can't move the current stage. */
  const waitCounter = useRef(0);

  const lists = options as Lists;
  const importOptions: ImportOptions = importOptionsOf(lists);
  const deps: ImportDeps | null = config ? { workerUrl: config.workerUrl, getToken: idToken } : null;

  /** Stops the scan uploads of the import in hand; what already went up is destroyed unless a recipe was saved. */
  function disposeUploads() {
    // Each recipe's main photo knows whether a saved recipe holds it (`finish`): only the unsaved ones are destroyed.
    const covers = coversRef.current;
    coversRef.current = [];
    for (const c of covers) c?.dispose();
    const uploads = uploadsRef.current;
    uploadsRef.current = null;
    if (!uploads) return;
    uploads.abort();
    if (!savedAny.current && config) for (const id of uploads.doneIds()) void destroyImage(config.workerUrl, idToken, familyId, id).catch(() => {});
    // "A recipe was saved" describes the import that just ended, not the next one (Fable review of D1, F2).
    savedAny.current = false;
  }

  // Leaving the import: free preview URLs; scans uploaded for a draft nobody saved are destroyed.
  const disposeOnLeave = useRef(disposeUploads);
  useEffect(() => {
    disposeOnLeave.current = disposeUploads;
  });
  useEffect(
    () => () => {
      for (const u of objectUrls.current) URL.revokeObjectURL(u);
      disposeOnLeave.current();
    },
    [],
  );

  useEffect(() => {
    if (step.s !== 'input' && step.s !== 'review') statusRef.current?.focus();
  }, [step.s]);

  // IMPORT_PLAN E2: a paste anywhere on the start screen. The listener lives on `document` only while
  // the start screen shows (nothing running, no review, no result): the wait, the review and every
  // other page of the app never see it. It always calls the latest handler, so it needn't be re-added.
  const onPasteRef = useRef<(e: ClipboardEvent) => void>(() => {});
  /**
   * A paste or the paste button is working: an import is starting from it, or the button is waiting
   * for the browser to hand over the clipboard. Set synchronously, so a held Ctrl+V (a second paste
   * before the effect below removes the listener) and a double tap can't start two imports. Cleared
   * when the start screen is shown again.
   */
  const pasting = useRef(false);
  const alive = useRef(true);
  const stepNow = useRef<Step['s']>('input');
  const textNow = useRef(text);
  useEffect(() => {
    onPasteRef.current = onPaste;
    stepNow.current = step.s;
    textNow.current = text;
  });
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (step.s === 'input') pasting.current = false;
  }, [step.s]);
  const listening = step.s === 'input' && deps !== null;
  useEffect(() => {
    if (!listening) return;
    const handler = (e: ClipboardEvent) => onPasteRef.current(e);
    document.addEventListener('paste', handler);
    return () => document.removeEventListener('paste', handler);
  }, [listening]);

  // UX A4: a link shared to the app (Android share target) starts the same action as the "ייבוא"
  // button, once. The ref guards strict mode's second effect run and re-renders; submitText clears
  // the stored share (forgetSharedImport) before it starts. Plain text only pre-fills the field.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (autoStarted.current || !deps || !linkToImport(shared)) return;
    autoStarted.current = true;
    submitText();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount, with the shared value of that mount
  }, []);

  if (!deps || !config) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="font-display text-4xl font-black">ייבוא מתכון</h1>
        <Notice>ייבוא בעזרת AI עוד לא הוגדר בסביבה הזו.</Notice>
        <a href="#/recipe/new" className="font-semibold text-accent-strong underline">
          הקלדת מתכון ידנית
        </a>
      </div>
    );
  }

  function fail(e: unknown, retry: (() => void) | null) {
    const quota = e instanceof ImportError && (e.code === 'ai_quota' || e.code === 'ai_busy' || e.code === 'rate_limited');
    const wait = quota ? retryWaitSec(attempt + 1, e instanceof ImportError ? e.retryAfterSec : undefined) : undefined;
    if (quota) {
      setAttempt((a) => a + 1);
      setCanRetryNow(false);
    }
    if (e instanceof ImportError && e.code === 'post_unavailable') {
      setStep({ s: 'noRecipe', reason: importErrorMessage(e), source: null });
      return;
    }
    setStep({ s: 'error', message: importErrorMessage(e, wait), retry, waitUntil: wait ? now() + wait * 1000 : null });
  }

  /** A new wait at `stage`: returns its number, to be passed to `advance`. */
  function begin(plan: Plan, stage: number, note?: string): number {
    const run = ++waitCounter.current;
    setStep({ s: 'working', stages: plan.stages, stage, run, ...(note ? { note } : {}) });
    return run;
  }

  /** Moves a wait forward (never back) when something really happened; a stale wait is ignored. */
  function advance(run: number, stage: number) {
    setStep((cur) => (cur.s === 'working' && cur.run === run && stage > cur.stage ? { ...cur, stage } : cur));
  }

  /** Starts the scan uploads of a photo import: they go up while the AI reads, in page order, three at a time. */
  function startUploads(blobs: Blob[]): ScanUploads | null {
    if (!config || blobs.length === 0) return null;
    const { workerUrl } = config;
    disposeUploads();
    const uploads = new ScanUploads(
      blobs,
      (blob, onProgress, signal) => uploadPhoto({ workerUrl, getToken: idToken, familyId, kind: 'scan', blob, onProgress, signal }),
      3,
      MAX_SCANS,
    );
    // An upload that finished at the server after the person left: nobody will use it.
    uploads.onOrphan = (id) => void destroyImage(workerUrl, idToken, familyId, id).catch(() => {});
    uploadsRef.current = uploads;
    void uploads.start();
    return uploads;
  }

  /** What a main photo needs to be made, sent and (if nobody keeps it) removed. */
  function coverEnv(): CoverEnv | null {
    if (!config || !deps) return null;
    const { workerUrl } = config;
    return {
      deps: { workerUrl: deps.workerUrl, getToken: deps.getToken },
      familyId,
      upload: (blob, onProgress, signal) => uploadPhoto({ workerUrl, getToken: idToken, familyId, kind: 'cover', blob, onProgress, signal }),
      destroy: (id) => void destroyImage(workerUrl, idToken, familyId, id).catch(() => {}),
    };
  }

  function handle(res: ExtractResponse, media: Media, uploads: ScanUploads | null) {
    if (res.status === 'needs_video') {
      disposeUploads();
      setStep({ s: 'needsVideo', source: res.source, carousel: false });
      return;
    }
    if (res.status === 'no_recipe') {
      disposeUploads();
      setStep({ s: 'noRecipe', reason: res.reason, source: res.source });
      return;
    }
    setAttempt(0);
    // The main photo of each recipe (G4/G5) is planned now and starts when its review opens.
    const env = coverEnv();
    const covers = env ? planCovers(res, media, env) : res.recipes.map(() => null);
    coversRef.current = covers;
    // The review opens now; the original photos/pages ("המקור") keep uploading beside it and "אישור ושמירה" waits for them.
    const result: Result = { recipes: res.recipes, source: res.source, media, uploads, covers };
    if (res.recipes.length > 1) setStep({ s: 'pick', result, chosen: res.recipes.map(() => true) });
    else setStep({ s: 'review', result, queue: [0], index: 0, saved: [] });
  }

  /**
   * One AI call, from `runId` (a wait already begun). The stage moves when the request is out and when
   * the answer is back: events, not timers. A retry starts a new wait at "שולחים".
   */
  async function run(plan: Plan, runId: number, fn: (d: ImportDeps) => Promise<ExtractResponse>, media: Media = { kind: 'none' }, uploads: ScanUploads | null = null) {
    if (!deps) return;
    try {
      const res = await fn({ ...deps, onSent: () => advance(runId, plan.send + 1) });
      advance(runId, plan.send + 2);
      handle(res, media, uploads);
    } catch (e) {
      fail(e, () => void run(plan, begin(plan, plan.send), fn, media, uploads));
    }
  }

  async function importLink(raw: string) {
    if (!deps) return;
    const link = linkIn(raw);
    if (!link) {
      pasting.current = false; // nothing started: the next paste may
      return;
    }
    const plan = IMPORT_PLANS.link;
    begin(plan, 0); // "בודקים את הקישור" until the link is resolved
    try {
      const resolved = await resolveLink(deps, familyId, link.href);
      const go = () => void run(plan, begin(plan, plan.send), (d) => extract(d, { familyId, options: importOptions, mode: resolved.platform ? 'reel' : 'url', url: resolved.url }));
      const dup = recipes.find((r) => r.source.urlHash === resolved.urlHash && !r.deletedAt);
      if (dup) setStep({ s: 'duplicate', recipe: dup, proceed: go });
      else go();
    } catch (e) {
      fail(e, () => void importLink(raw));
    }
  }

  function submitText() {
    const t = text.trim();
    if (!t || !deps) return;
    forgetSharedImport();
    if (linkIn(t)) {
      void importLink(t);
      return;
    }
    if (t.length < MIN_TEXT) {
      setStep({ s: 'error', message: 'הטקסט קצר מדי בשביל מתכון. אפשר להדביק את כל המתכון, או קישור.', retry: null, waitUntil: null });
      return;
    }
    const plan = IMPORT_PLANS.text;
    void run(plan, begin(plan, plan.send), (d) => extract(d, { familyId, options: importOptions, mode: 'text', text: t }));
  }

  async function onImages(e: ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    await importPhotoFiles(files);
  }

  /** Photo files from the picker or a paste: checked, then sent. `note` (files left out of a paste) shows during the wait. */
  async function importPhotoFiles(files: File[], note?: string) {
    if (!files.length || !deps) return;
    if (files.length > MAX_IMPORT_IMAGES) {
      setStep({ s: 'error', message: `אפשר עד ${MAX_IMPORT_IMAGES} תמונות בכל ייבוא.`, retry: null, waitUntil: null });
      return;
    }
    const bad = files.find((f) => checkImageFile(f) !== 'ok');
    if (bad) {
      setStep({ s: 'error', message: checkImageFile(bad) === 'size' ? 'אחת התמונות גדולה מדי (עד 25MB).' : 'אחד הקבצים אינו תמונה נתמכת (JPG, PNG, WebP, HEIC).', retry: null, waitUntil: null });
      return;
    }
    await importImages(files, note);
  }

  /** Photos from the gallery, the camera, a paste or the scan queue (in this order) → the AI. */
  async function importImages(files: Blob[], note?: string) {
    if (!deps) return;
    disposeUploads(); // an earlier attempt's uploads are of no use to this one
    const plan = IMPORT_PLANS.images;
    const runId = begin(plan, 0, note);
    let prepared: PreparedImage[];
    try {
      // Two photos at a time: ten decoded at once is a memory spike on a phone (order is kept).
      prepared = await mapLimit(files, PREPARE_AT_ONCE, (f) => prepareImage(f));
    } catch {
      setStep({ s: 'error', message: 'לא הצלחנו לקרוא את אחת התמונות. אפשר לנסות צילום אחר.', retry: null, waitUntil: null });
      return;
    }
    const urls = prepared.map((p) => URL.createObjectURL(p.blob));
    objectUrls.current.push(...urls);
    // The photos are ready: the request goes out, and the scans go up beside it.
    advance(runId, plan.send);
    const uploads = startUploads(prepared.map((p) => p.blob));
    await run(
      plan,
      runId,
      (d) => extract(d, { familyId, options: importOptions, mode: 'images', from: 'image', images: prepared.map((p) => ({ mimeType: p.mimeType, data: p.data })) }),
      { kind: 'images', urls, from: 'image', originals: files, archives: prepared.map((p) => p.blob) },
      uploads,
    );
  }

  async function onPdf(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) await importPdfFile(file);
  }

  /** One PDF from the picker or a paste. `note` (files left out of a paste) shows during the wait. */
  async function importPdfFile(file: File, note?: string) {
    if (!deps) return;
    if (!isPdf(file)) {
      setStep({ s: 'error', message: 'הקובץ אינו PDF.', retry: null, waitUntil: null });
      return;
    }
    // A book may be up to 80 MB (it is opened by pdf.js and read a window at a time); a short PDF keeps its 25 MB.
    if (file.size > BOOK_MAX_BYTES) {
      setStep({ s: 'error', message: 'קובץ ה-PDF גדול מדי (עד 80MB).', retry: null, waitUntil: null });
      return;
    }
    disposeUploads();
    const plan = IMPORT_PLANS.images;
    const runId = begin(plan, 0, note); // the pages become pictures in the browser: "מכינים את התמונות"
    // The PDF is opened ONCE (final review L7): its page count (more than 10 pages is a cookbook, F1) decides the road, the
    // 25 MB limit of a short one is checked at once, before a page is drawn, and a short one is drawn from this same document.
    let doc: OpenedPdf;
    try {
      doc = await openPdf(file);
    } catch {
      setStep({ s: 'error', message: 'לא הצלחנו לפתוח את קובץ ה-PDF.', retry: null, waitUntil: null });
      return;
    }
    const numPages = doc.numPages;
    const kind = classifyPdfPages(numPages);
    const refusal = pdfRefusal(kind, file.size);
    if (refusal || kind === 'book') {
      doc.destroy(); // a book is opened again by its own reader, page by page
      if (refusal) setStep({ s: 'error', message: refusal, retry: null, waitUntil: null });
      else setStep({ s: 'book', file, numPages, ...(note ? { note } : {}) });
      return;
    }
    let prepared: PreparedImage[];
    let total: number;
    let pages: Blob[];
    try {
      const pdf = await renderFirstPages(doc);
      pages = pdf.images;
      total = pdf.totalPages;
      prepared = await mapLimit(pdf.images, PREPARE_AT_ONCE, (img) => prepareImage(img));
    } catch {
      setStep({ s: 'error', message: 'לא הצלחנו לפתוח את קובץ ה-PDF.', retry: null, waitUntil: null });
      return;
    } finally {
      doc.destroy();
    }
    const urls = prepared.map((p) => URL.createObjectURL(p.blob));
    objectUrls.current.push(...urls);
    advance(runId, plan.send);
    if (total > prepared.length) {
      const cut = `קוראים את ${prepared.length} העמודים הראשונים מתוך ${total}.`;
      setStep((cur) => (cur.s === 'working' && cur.run === runId ? { ...cur, note: note ? `${note}. ${cut}` : cut } : cur));
    }
    const uploads = startUploads(prepared.map((p) => p.blob));
    await run(
      plan,
      runId,
      (d) => extract(d, { familyId, options: importOptions, mode: 'images', from: 'pdf', images: prepared.map((p) => ({ mimeType: p.mimeType, data: p.data })) }),
      { kind: 'images', urls, from: 'pdf', originals: pages, archives: prepared.map((p) => p.blob) },
      uploads,
    );
  }

  async function onVideo(e: ChangeEvent<HTMLInputElement>, reel: SourceInfo) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !deps) return;
    const check = await checkVideoFile(file);
    if (!check.ok) {
      const message =
        check.reason === 'size' ? 'הסרטון גדול מ-100MB. אפשר לקצר אותו או להקליט מחדש.' : check.reason === 'duration' ? 'הסרטון ארוך מ-3 דקות. אפשר לחתוך אותו לחלק של המתכון.' : 'זה לא קובץ וידאו נתמך (mp4, mov, webm).';
      setStep({ s: 'error', message, retry: null, waitUntil: null });
      return;
    }
    const plan = IMPORT_PLANS.video;
    void run(
      plan,
      begin(plan, plan.send),
      async (d) => {
        const res = await extractVideo(d, familyId, importOptions, file);
        // The credit stays with the creator of the reel the video came from.
        const source: SourceInfo = { ...reel, extractedFrom: [...new Set([...reel.extractedFrom, 'video' as const])] };
        return res.status === 'ok' ? { ...res, source } : res.status === 'no_recipe' ? { ...res, source } : res;
      },
      // The video itself is never stored; a frame of it may become the recipe's main photo (G5).
      { kind: 'none', video: file },
    );
  }

  function onVideoChosen(e: ChangeEvent<HTMLInputElement>) {
    if (step.s === 'needsVideo') void onVideo(e, step.source);
  }

  /** Pasted text the browser isn't pasting itself goes into the import text box, after what is there, and the box takes the focus. */
  function putTextInBox(pasted: string) {
    setText((prev) => appendPasted(prev, pasted));
    document.getElementById('import-input')?.focus();
  }

  /** What was pasted (the paste event, the button) → the same actions as the pickers and the text box. */
  function applyClipboard(clip: ClipboardKind): boolean {
    switch (clip.kind) {
      case 'images':
        pasting.current = true;
        void importPhotoFiles(clip.files, pastedFilesNote(clip) ?? undefined);
        return true;
      case 'pdf':
        pasting.current = true;
        void importPdfFile(clip.file, pastedFilesNote(clip) ?? undefined);
        return true;
      case 'link':
        pasting.current = true;
        // The box shows the link (as the old button did) unless the person's own text is in it.
        setText((prev) => (boxIsFree(prev) ? clip.url : prev));
        void importLink(clip.url);
        return true;
      case 'text':
        putTextInBox(clip.text);
        return false;
      case 'empty':
        return false;
    }
  }

  /**
   * A paste anywhere on the start screen. Only photos, a PDF and a link are taken over (preventDefault),
   * and never over text the person is pasting into a field themselves: `pasteAction` decides.
   */
  function onPaste(e: ClipboardEvent) {
    const data = e.clipboardData;
    if (!deps || step.s !== 'input' || !data || pasting.current) return;
    // A dialog, or a scan queue with pages in it, is open: the paste belongs to it, not to the import.
    if (document.querySelector('[role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-blocks-paste]')) return;
    const action = pasteAction({ files: [...data.files], text: data.getData('text/plain'), inField: isTextEntry(e.target), boxText: text });
    if (action.do === 'native') return;
    if (action.prevent) e.preventDefault();
    applyClipboard(action.clip);
  }

  async function pasteFromClipboard() {
    if (pasting.current) return; // a second tap while the browser is still answering, or an import already starting
    pasting.current = true;
    let started = false;
    setPasteNote(null);
    try {
      // Only on this tap: the browser asks (iOS shows its own "Paste" button) and nothing is read before.
      const read = await readClipboardInput(navigator.clipboard);
      // The browser may take its time: if the person has left the page or something else has started, drop the answer.
      if (!alive.current || stepNow.current !== 'input') return;
      const clip = buttonClip(classifyClipboard(read), textNow.current);
      if (clip.kind === 'empty') setPasteNote('לא מצאנו משהו שהועתק.');
      else started = applyClipboard(clip);
    } catch {
      if (alive.current) setPasteNote('הדפדפן לא איפשר להדביק מכאן. אפשר ללחוץ לחיצה ארוכה בתיבה ולבחור "הדבקה".');
    } finally {
      if (!started) pasting.current = false;
    }
  }

  const back = (
    <a href="#/" className="flex min-h-11 w-fit items-center gap-1 text-base font-semibold text-accent-strong">
      <ArrowRight aria-hidden="true" className="size-5 shrink-0" />
      חזרה לספר
    </a>
  );
  /** Back to the start: the scan uploads of the import left behind are stopped (and removed, unless something was saved). */
  function backToStart() {
    disposeUploads();
    setStep({ s: 'input' });
  }
  const again = (
    <Button onClick={backToStart} className="self-start">
      ייבוא אחר
    </Button>
  );
  const status = (title: string, children: ReactNode) => (
    <div ref={statusRef} tabIndex={-1} role="status" className="flex min-w-0 flex-col gap-4 outline-none" data-testid="import-status">
      <h2 className="text-2xl font-bold">{title}</h2>
      {children}
    </div>
  );

  function body() {
    switch (step.s) {
      case 'working':
        // The progress list is its own live region (stage changes only), so this wrapper is not one.
        return (
          <div ref={statusRef} tabIndex={-1} className="flex min-w-0 flex-col gap-4 outline-none" data-testid="import-status">
            <h2 className="text-2xl font-bold">מייבאים את המתכון</h2>
            <AiProgress stages={step.stages} stage={step.stage} />
            {/* Always in the page, so a note that arrives while it is empty is announced; hidden when empty. */}
            <p role="status" className="text-ink-muted empty:hidden">
              {step.note}
            </p>
            <p className="text-ink-muted">{importWaitNote(step.stages)}</p>
          </div>
        );
      case 'error':
        return status(
          'הייבוא לא הצליח',
          <>
            <Notice tone="error">{step.message}</Notice>
            <div className="flex flex-wrap gap-2">
              {step.retry && (
                <Button variant="primary" disabled={!canRetryNow && step.waitUntil !== null} onClick={step.retry}>
                  ניסיון נוסף {step.waitUntil !== null && !canRetryNow && <Countdown until={step.waitUntil} onDone={() => setCanRetryNow(true)} />}
                </Button>
              )}
              {again}
            </div>
          </>,
        );
      case 'duplicate':
        return status(
          'המתכון כבר בספר. לפתוח אותו?',
          <>
            <p>
              <bdi>{step.recipe.title}</bdi> כבר יובא מאותו קישור.
            </p>
            <div className="flex flex-wrap gap-2">
              <a href={`#/recipe/${step.recipe.id}`} className="inline-flex min-h-11 items-center rounded-full border border-accent bg-accent px-5 font-semibold text-on-accent">
                פתיחת המתכון
              </a>
              <Button onClick={step.proceed}>ייבוא בכל זאת</Button>
            </div>
          </>,
        );
      case 'book':
        return deps ? (
          <BookImport
            user={user}
            file={step.file}
            numPages={step.numPages}
            familyId={familyId}
            options={importOptions}
            lists={lists}
            deps={deps}
            coverEnv={coverEnv()}
            existingRecipes={recipes.filter((r) => !r.deletedAt).map((r) => ({ id: r.id, title: r.title }))}
            note={step.note}
            onExit={backToStart}
          />
        ) : null;
      case 'needsVideo':
        return status(
          'לא מצאנו מתכון בכיתוב',
          <>
            <SourceCredit source={step.source} />
            <p>שמרו את הסרטון או הקליטו את המסך, והעלו אותו כאן. Gemini יצפה בו, ונמחק אותו מיד אחרי.</p>
            <p className="text-sm text-ink-muted">עד 100MB ועד 3 דקות. אנחנו לא מורידים סרטונים מהרשתות בעצמנו. אם זה פוסט של תמונות, אפשר להעלות צילומי מסך בייבוא מתמונות.</p>
            <label className="inline-flex min-h-11 w-fit cursor-pointer items-center gap-2 rounded-full border border-accent bg-accent px-5 font-semibold text-on-accent focus-within:outline-2">
              <Video aria-hidden="true" className="size-5 shrink-0" />
              העלאת הסרטון
              <input type="file" accept="video/mp4,video/quicktime,video/webm,video/3gpp" className="sr-only" data-testid="video-input" onChange={onVideoChosen} />
            </label>
            {again}
          </>,
        );
      case 'noRecipe':
        return status(
          step.source ? 'לא נמצא מתכון' : 'הפוסט לא זמין',
          <>
            {step.source && <SourceCredit source={step.source} />}
            <Notice>{step.reason}</Notice>
            {!step.source || <p>אין כאן מתכון מומצא: אם יש מתכון בסרטון, אפשר להעלות אותו, או להדביק את הטקסט.</p>}
            {again}
          </>,
        );
      case 'pick':
        return (
          <PickRecipes
            recipes={step.result.recipes}
            chosen={step.chosen}
            onChange={(chosen) => setStep({ ...step, chosen })}
            onContinue={() => {
              const queue = step.chosen.flatMap((c, i) => (c ? [i] : []));
              if (queue.length) setStep({ s: 'review', result: step.result, queue, index: 0, saved: [] });
            }}
          />
        );
      case 'done':
        return status(
          step.saved.length === 1 ? 'המתכון נשמר בספר' : step.saved.length ? `${step.saved.length} מתכונים נשמרו בספר` : 'לא נשמר אף מתכון',
          <>
            <ul className="flex flex-col gap-1">
              {step.saved.map((r) => (
                <li key={r.id}>
                  <a href={`#/recipe/${r.id}`} className="font-semibold text-accent-strong underline">
                    <bdi>{r.title}</bdi>
                  </a>
                </li>
              ))}
            </ul>
            {again}
          </>,
        );
      default:
        return null;
    }
  }

  if (step.s === 'review') {
    const { result, queue, index } = step;
    const recipeIndex = queue[index] ?? 0;
    const ai = result.recipes[recipeIndex];
    if (!ai) return null;
    return (
      <ReviewStep
        key={`${recipeIndex}`}
        user={user}
        familyId={familyId}
        options={options}
        lists={lists}
        ai={ai}
        result={result}
        position={{ index, total: queue.length }}
        cover={result.covers[recipeIndex] ?? null}
        onCancel={backToStart}
        onNext={(saved) => {
          if (saved) savedAny.current = true;
          // This recipe's main photo: if it was saved, `finish` already told the store whether the recipe holds it.
          // Either way the review of this recipe is over, so a photo nobody saved is destroyed now.
          result.covers[recipeIndex]?.dispose();
          const all = saved ? [...step.saved, saved] : step.saved;
          if (index + 1 < queue.length) setStep({ ...step, index: index + 1, saved: all });
          else if (all.length === 1 && queue.length === 1 && saved) forceNavigate(`#/recipe/${saved}`);
          else setStep({ s: 'done', saved: all.map((id) => ({ id, title: recipes.find((r) => r.id === id)?.title ?? 'מתכון' })) });
        }}
      />
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {back}
      <h1 className="font-display text-4xl font-black break-words">ייבוא מתכון</h1>
      <p className="text-ink-muted">מקישור, מטקסט, מצילום או מ-PDF. ה-AI מציע, ואתם בודקים ומאשרים לפני שמשהו נשמר. לא נשלחים שמות, טלפונים או מיילים.</p>
      {step.s !== 'input' ? (
        body()
      ) : (
        <div className="grid min-w-0 gap-4 lg:grid-cols-2">
          <Card title="קישור או טקסט" icon={<Link2 aria-hidden="true" className="size-6 shrink-0" />}>
            <TextArea
              id="import-input"
              label="הדביקו קישור (אתר, Instagram, TikTok, YouTube, Facebook) או את טקסט המתכון"
              rows={5}
              maxLength={20_000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              dir="auto"
            />
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" onClick={submitText} disabled={!text.trim()}>
                <Sparkles aria-hidden="true" className="size-5 shrink-0" />
                ייבוא
              </Button>
              {typeof navigator !== 'undefined' && navigator.clipboard && ('read' in navigator.clipboard || 'readText' in navigator.clipboard) && (
                <Button onClick={() => void pasteFromClipboard()}>
                  <ClipboardPaste aria-hidden="true" className="size-5 shrink-0" />
                  הדבקה מהלוח
                </Button>
              )}
            </div>
            <p className="text-sm text-ink-muted">
              אפשר להדביק גם תמונה או PDF, וגם <bdi>Ctrl+V</bdi> בכל מקום במסך
            </p>
            {pasteNote && <Notice>{pasteNote}</Notice>}
            {/* A link that starts the import by itself needs no "press import" prompt. */}
            {shared && !linkToImport(shared) && <Notice>הקישור ששיתפתם מוכן. לחצו "ייבוא" כדי להתחיל.</Notice>}
          </Card>
          <Card title="צילום או תמונות" icon={<Camera aria-hidden="true" className="size-6 shrink-0" />}>
            <p className="text-ink-muted">כתב יד של סבתא, דף מספר או צילומי מסך. עד {MAX_IMPORT_IMAGES} תמונות של אותו מתכון. כדאי לא לצלם אנשים.</p>
            <div className="flex flex-wrap gap-2">
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-line bg-surface px-5 font-semibold text-ink hover:border-accent focus-within:outline-2">
                <Camera aria-hidden="true" className="size-5 shrink-0" />
                צילום
                <input type="file" accept="image/*,.heic,.heif" capture="environment" className="sr-only" data-testid="camera-input" onChange={(e) => void onImages(e)} />
              </label>
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-line bg-surface px-5 font-semibold text-ink hover:border-accent focus-within:outline-2">
                <ImagePlus aria-hidden="true" className="size-5 shrink-0" />
                מהגלריה
                <input type="file" accept="image/*,image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif" multiple className="sr-only" data-testid="images-input" onChange={(e) => void onImages(e)} />
              </label>
            </div>
          </Card>
          <Card title="סריקת דפים" icon={<ScanLine aria-hidden="true" className="size-6 shrink-0" />}>
            <p className="text-ink-muted">מתכון של כמה עמודים: מצלמים עמוד אחרי עמוד, מסדרים, מוחקים ומיישרים כל דף לפי ארבע הפינות שלו, ואז שולחים הכל יחד.</p>
            <ScanQueue max={MAX_IMPORT_IMAGES} disabled={false} onSubmit={(blobs) => void importImages(blobs)} />
          </Card>
          <Card title="קובץ PDF" icon={<FileText aria-hidden="true" className="size-6 shrink-0" />}>
            <p className="text-ink-muted">כל עמוד נהפך לתמונה כאן בדפדפן. עד {MAX_IMPORT_IMAGES} עמודים בבת אחת; ספר מתכונים של עד {BOOK_MAX_PAGES} עמודים נסרק בחלקים.</p>
            <label className="inline-flex min-h-11 w-fit cursor-pointer items-center gap-2 rounded-full border border-line bg-surface px-5 font-semibold text-ink hover:border-accent focus-within:outline-2">
              <FileText aria-hidden="true" className="size-5 shrink-0" />
              בחירת PDF
              <input type="file" accept="application/pdf,.pdf" className="sr-only" data-testid="pdf-input" onChange={(e) => void onPdf(e)} />
            </label>
          </Card>
        </div>
      )}
    </div>
  );
}

function PickRecipes({ recipes, chosen, onChange, onContinue }: { recipes: AiRecipe[]; chosen: boolean[]; onChange: (c: boolean[]) => void; onContinue: () => void }) {
  const count = chosen.filter(Boolean).length;
  return (
    <section aria-labelledby="pick-h" className="flex min-w-0 flex-col gap-4" data-testid="recipe-picker">
      <h2 id="pick-h" className="text-2xl font-bold">
        נמצאו {recipes.length} מתכונים. אילו לייבא?
      </h2>
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="sr-only">המתכונים שנמצאו</legend>
        {recipes.map((r, i) => (
          <label key={i} className="flex min-h-11 min-w-0 items-center gap-3 rounded-xl border border-line bg-surface px-3">
            <input type="checkbox" checked={chosen[i] ?? false} onChange={(e) => onChange(chosen.map((c, j) => (j === i ? e.target.checked : c)))} className="size-5 shrink-0 accent-accent" />
            <bdi className="min-w-0 break-words">{r.title || r.titleOriginal || `מתכון ${i + 1}`}</bdi>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => onChange(recipes.map(() => true))}>בחירת כולם</Button>
        <Button variant="primary" disabled={count === 0} onClick={onContinue}>
          {count === 1 ? 'לבדיקת המתכון' : `לבדיקת ${count} המתכונים`}
        </Button>
      </div>
    </section>
  );
}

function ReviewStep({
  user,
  familyId,
  options,
  lists,
  ai,
  result,
  position,
  cover,
  onNext,
  onCancel,
}: {
  onCancel: () => void;
  user: User;
  familyId: string;
  options: OptionLists;
  lists: Lists;
  ai: AiRecipe;
  result: Result;
  position: { index: number; total: number };
  /** The main photo planned for this recipe (G4/G5), or null. */
  cover: CoverUpload | null;
  onNext: (savedId: string | null) => void;
}) {
  // Starts when this recipe's review opens (a recipe left unchecked in the picker never fetches or uploads anything).
  // `start` does nothing the second time, so strict mode's double effect is harmless.
  useEffect(() => {
    cover?.start();
  }, [cover]);
  const [draft] = useState(() => {
    const d = toDraft(ai, lists);
    // The scans arrive in the form as they finish uploading (the editor merges them by page position).
    return { ...d, content: { ...d.content, originalScanIds: [] } };
  });
  const { source, media } = result;
  const many = position.total > 1;
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <h1 className="font-display text-4xl font-black break-words">בדיקה ואישור</h1>
      <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <aside aria-labelledby="source-h" className="flex min-w-0 flex-col gap-3 self-start rounded-2xl border border-line bg-surface p-4 shadow-card lg:sticky lg:top-4" data-testid="import-source">
          <h2 id="source-h" className="text-2xl font-bold">
            המקור
          </h2>
          <SourceCredit source={source} />
          {source.url && <ClickToLoadEmbed url={source.url} platform={source.platform} />}
          {media.kind === 'images' && (
            <ul className="grid min-w-0 grid-cols-2 gap-2" aria-label={media.from === 'pdf' ? 'עמודי ה-PDF' : 'התמונות ששלחתם'}>
              {media.urls.map((u, i) => (
                <li key={u} className="min-w-0">
                  <img src={u} alt={`${media.from === 'pdf' ? 'עמוד' : 'תמונה'} ${i + 1} מהמקור`} className="aspect-[3/4] w-full rounded-lg border border-line bg-sunken object-contain" data-aspect="3:4" />
                </li>
              ))}
            </ul>
          )}
          <OriginalText text={source.originalText} open={media.kind === 'none'} />
          {draft.language !== 'he' && draft.language !== 'und' && <p className="text-sm text-ink-muted">המקור לא בעברית: המתכון תורגם, והמקור מוצג ליד כל שורה.</p>}
        </aside>
        <div className="min-w-0">
          <RecipeEditorPage
            user={user}
            familyId={familyId}
            options={options}
            live={null}
            draft={{
              content: draft.content,
              source: importedSource(source),
              uncertain: draft.uncertain,
              originals: draft.originals,
              titleOriginal: draft.titleOriginal,
              kashrutNote: draft.kashrutNote,
              suggestions: draft.suggestions,
              scanUploads: result.uploads,
              cover,
              heading: many ? `מתכון ${position.index + 1} מתוך ${position.total}` : 'המתכון שחולץ',
              discardLabel: many ? 'דילוג על המתכון הזה' : 'ביטול הייבוא',
              onSaved: (id) => onNext(id),
              onDiscard: () => (many ? onNext(null) : onCancel()),
            }}
          />
        </div>
      </div>
    </div>
  );
}
