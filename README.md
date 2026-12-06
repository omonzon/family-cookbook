# ספר המתכונים של המשפחה

<p align="center">
  <a href="docs/media/brag.mp4"><img src="docs/media/brag.gif" alt="A 26-second tour of the app: a recipe, cups to grams, ingredients by part, the AI advisor and dark mode" width="300"></a>
  <br>
  <sub><a href="docs/media/brag.mp4">Watch the full-quality video (MP4, 26 seconds)</a></sub>
</p>

A private family cookbook as a web app (PWA), in Hebrew and right-to-left. Each family keeps its own book: recipes with photos and the story behind them, who cooked what and when, and one place everybody can open from a phone.

The live site is invite-only, so this repository is for reading, learning and running your own copy. The plan is in [PLAN.md](PLAN.md).

## What it does
- **Recipes:** write them by hand, or import from a link, a photo, a video or a whole PDF cookbook with AI (Gemini). Categories, Shabbat and holiday tags, kashrut (meat, dairy, parve), search and filters.
- **Cook mode:** step-by-step view with timers, a wake lock and hands-free voice commands in Hebrew.
- **Everyday tools:** scaling by servings, cups to grams, a shopping list, a weekly meal plan, a nutrition estimate with traffic lights, and ratings for difficulty, time, allergens and kid-friendliness.
- **Families and roles:** an owner, editors and viewers per book, invitations by link, recipe transfers between books, export and import of a backup, and a recycle bin.
- **An AI advisor** that suggests dishes from the book, answers questions about a recipe, and (for the owner) updates many recipes at once after a review.
- **Works offline** as an installed app, prints cleanly, and has a help page inside the app.

## Stack
Vite, React 19, TypeScript (strict), Tailwind CSS v4, Firebase Auth and Firestore on the free Spark plan, a small Cloudflare Worker (Hono) in [worker/](worker/) that holds the secrets and calls Gemini and Cloudinary. Firestore Rules default to deny and have their own test suite.

## Run your own copy
1. Run it locally with the emulators first (below). Nothing there touches a real project.
2. For your own site, create a Firebase project, a Cloudflare account and a Cloudinary account, and follow "Firebase projects", "Photos" and "AI import" below. Replace the project IDs and URLs in `.firebaserc`, `src/firebase/config.ts`, `src/images/config.ts`, `worker/wrangler.jsonc`, `scripts/hosting-headers.mjs` and `src/legal/content.ts` with your own.
3. The legal texts in [src/legal/content.ts](src/legal/content.ts) are short Hebrew drafts for a private family site. They are not legal advice, so have them reviewed before you open a site to other people.

## Requirements
- Node.js 22+ (CI uses 24)
- Java 21+ (for the Firebase emulators)
- npm

## Run locally (emulators, no real data)
```bash
npm install
npx firebase emulators:start --only auth,firestore --project demo-my-family-cooks
npm run dev          # http://localhost:5173, wired to the emulators
```
`npm run dev` always uses the emulators (`demo-my-family-cooks`, which never reaches a real project). To create a family locally, add yourself as a creator in the emulator UI (http://127.0.0.1:4000 → Firestore → `config/app`, field `creators`: an array of lowercase emails). Sign-in links appear in the Auth emulator UI instead of being emailed.

Demo recipe pages are public: `/#/demo` and `/#/demo/recipe/r_7fK2mQ9xLp`.

## Firebase projects
| Alias | Project | Build |
|---|---|---|
| `default` | `my-family-cooks` | `npm run build` |
| `staging` | `my-family-cooks-staging` | `npx vite build --mode staging` |
| (emulator) | `demo-my-family-cooks` | `npx vite build --mode emulator` |

**The Firebase web config in [src/firebase/config.ts](src/firebase/config.ts) is committed on purpose. It isn't secret:** it only identifies the project, and every web visitor receives it anyway. Access is enforced by Firestore Rules and Auth authorized domains. The real secrets (Cloudinary secret now, Gemini key later) live only in the Cloudflare Worker, as `wrangler secret`s. Never commit service accounts or `.env` files. `scripts/scan-bundle.mjs` and `.gitleaks.toml` allow exactly the two public web keys and flag any other key.

### Security headers (Hosting)
`firebase.json` sends a strict Content-Security-Policy plus `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin-allow-popups` (keeps the Google sign-in popup working), `Permissions-Policy` (for the site itself only: `camera` for photos, `clipboard-write` for invite links, `fullscreen`, `screen-wake-lock` and `microphone` for cook mode, and `geolocation` for "מצא סניפים קרובים" in the shopping list's price card; everything else off), HSTS, `nosniff` and `Referrer-Policy`. `scripts/hosting-headers.test.ts` pins the exact value. Each source and why it's there:

| Directive | Sources | Why |
|---|---|---|
| `script-src` | `'self'`, `https://apis.google.com` | app bundle, `prefs-boot.js` and `browser-check.js` (external, no inline script; the second shows a Hebrew notice on a browser too old for the build, e.g. Safari 12, and styles it through the CSSOM); the Firebase Auth popup loads Google's gapi loader |
| `style-src` | `'self'` | bundled CSS only (UX D3: no outside stylesheet any more). No `'unsafe-inline'`: React sets `style` through the CSSOM, which CSP doesn't block |
| `font-src` | `'self'` | Assistant and Frank Ruhl Libre, served by the app itself from `src/fonts.css` (`@fontsource/assistant`, `@fontsource/frank-ruhl-libre`, SIL Open Font License; Hebrew and Latin subsets of the six weights, woff2 only). Google Fonts is no longer used or allowed |
| `img-src` | `'self'`, `blob:`, `https://res.cloudinary.com`, `https://www.google.com/images/cleardot.gif` | demo images and app icons; recipe photos from Cloudinary (`f_auto,q_auto`, `srcset`); `blob:` only for the local preview of a photo while it uploads; the one exact image Firestore's WebChannel loads to test connectivity when offline. No `data:` URIs, no profile photos |
| `worker-src`, `manifest-src` | `'self'` | the PWA service worker (`/sw.js`, never cached: `Cache-Control: no-cache`) and the web manifest |
| `connect-src` | `'self'`, `firestore`, `identitytoolkit`, `securetoken` and `www` on `googleapis.com`, `https://api.cloudinary.com`, `https://omonzon.github.io`, the staging and production Worker origins | Firestore (including the Listen web channel), Auth REST, token refresh, Auth project config (listed one by one instead of `*.googleapis.com`); the direct signed upload to Cloudinary; `res.cloudinary.com` again because the service worker fetches and caches recipe photos itself; the upload-signing Worker; `omonzon.github.io` serves the public price files (static JSON on GitHub Pages, one exact origin) that the shopping list's price card reads in the browser (`src/prices/config.ts`). The Worker hosts are the author's `workers.dev` subdomain: put yours there (see "Photos" below) |
| `frame-src` | `https://my-family-cooks.web.app`, `https://my-family-cooks-staging.web.app`, `https://www.youtube-nocookie.com`, `https://www.instagram.com`, `https://www.tiktok.com`, `https://www.facebook.com` | the `authDomain` `/__/auth/iframe` used by the popup (one `firebase.json` serves both projects); Phase 5: the official reel/video players, loaded only after a click in "המקור" (embed URLs are built from the cleaned link, never from oEmbed HTML, and none of these hosts may run scripts on our page) |
| `media-src` | `blob:` | Phase 5: the import page reads a chosen video's length from a local `blob:` URL before uploading it (≤3 minutes) |
| also | `object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests` | |

These headers apply to every path except Firebase's reserved `/__/…` (a regex rule). The auth iframe there must stay frameable by the app, and the HSTS/nosniff/Referrer rule still covers it. Video embeds are in `frame-src` (Phase 5).

E2E runs use `firebase.emulator.json`, generated by `node scripts/hosting-headers.mjs` and gitignored. It's the same config with the emulator origins (`127.0.0.1:9099`, `:8080`) in `connect-src`, the Auth emulator in `frame-src`, and without `upgrade-insecure-requests`, and is never deployed. Every e2e test fails on any `securitypolicyviolation` (`e2e/support/csp.ts`). On Linux (CI) the Hosting emulator serves it. On Windows the Hosting emulator applies **no** headers at all: superstatic turns `/` into `\` before matching. So `scripts/serve-hosting.mjs` serves the same config there instead.

Deploys aren't part of CI. They go through `/deploy`: rules first, then hosting, with approval at each stage.

## Checks
| Command | What it runs |
|---|---|
| `npm run typecheck` | TypeScript (strict) |
| `npm run lint` | ESLint, which bans physical Tailwind classes (`ml-`/`mr-`/`left-`/`text-right`…) and `dangerouslySetInnerHTML`, plus Stylelint, which allows logical properties only and font sizes in `rem` only |
| `npm test` | Vitest unit tests |
| `npm run test:rules` | Firestore Rules tests in the emulator (`@firebase/rules-unit-testing`) |
| `npm run build` | Production build to `dist/` |
| `npm run e2e` | Playwright: the `layout-guards` library on broken fixtures; the public pages matrix (5 widths × light/dark × 87.5/100/150%, with layout guards and axe); the signed-in flows, the recipe-page matrix, the photo tests, the page editor and the template matrix (with print and a screenshot baseline per template) against the emulators, the local Worker and a fake Cloudinary (it starts them all itself) |
| `npm run e2e:guards` | Only the `layout-guards` library tests |
| `cd worker && npm test` | Worker tests inside workerd (Google keys, Firestore and Cloudinary faked) |

Before the first e2e run, install Chromium once (`npx playwright install chromium`) and the Worker's dependencies (`npm ci --prefix worker`).

**E2E ports.** The e2e stack runs on its own ports ([scripts/e2e-ports.mjs](scripts/e2e-ports.mjs): Auth 9199, Firestore 8180, Hosting 5100, hub 4410, logging 4510, Worker 8797, fake Cloudinary 8790), so it never collides with `npm run dev` emulators on the default ports.

## Photos: Cloudinary + Cloudflare Worker (Phase 3)
The browser compresses each photo (WebP, longest side 1600px; re-encoding drops EXIF/GPS) and uploads it **straight to Cloudinary** with a signature from the Worker in [worker/](worker/). The Worker checks the Firebase ID token and the caller's role (owner or editor, read through Firestore with the caller's own token), and signs only for the folder `families/{familyId}/`. Recipes store the Cloudinary `public_id`, never a URL. Until the steps below are done, staging and production hide the photo buttons.

### 1. Cloudinary (free plan)
1. Sign up at https://cloudinary.com/users/register_free (free plan; max 10 MB per image).
2. In the Console, open **Settings → API Keys** and note the **Cloud name**, **API Key** and **API Secret**. The secret goes only into the Worker, never into this repo.
3. **Settings → Security → Signature algorithm**: choose **SHA-256**. If your account doesn't offer the choice, set `"CLOUDINARY_SIGNATURE_ALGORITHM": "sha1"` in both environments in `worker/wrangler.jsonc` instead.
4. **Settings → Upload → Upload presets**: make sure no preset is **Unsigned** (the app never uses presets; every upload is signed).

### 2. Cloudflare (Workers Free plan)
1. Sign up at https://dash.cloudflare.com/sign-up. Under **Workers & Pages**, pick your `workers.dev` subdomain (for example `cohen-family`), so the Workers will live at `family-cookbook-worker-staging.<subdomain>.workers.dev` and `family-cookbook-worker.<subdomain>.workers.dev`.
2. Log in from the repo:
   ```bash
   cd worker && npm ci && npx wrangler login
   ```
3. Put the Cloudinary **cloud name** into `worker/wrangler.jsonc` (`CLOUDINARY_CLOUD_NAME` in `staging` and `production`, which now hold the author's cloud name).
4. Set the secrets for each environment (each command asks for the value):
   ```bash
   npx wrangler secret put CLOUDINARY_API_KEY --env staging
   npx wrangler secret put CLOUDINARY_API_SECRET --env staging
   npx wrangler secret put CLOUDINARY_API_KEY --env production
   npx wrangler secret put CLOUDINARY_API_SECRET --env production
   ```
5. Deploy (staging first; deploys go through `/deploy`, with approval):
   ```bash
   npm run deploy:staging
   ```
   Check it: `https://family-cookbook-worker-staging.<subdomain>.workers.dev/health` answers `{"ok":true}`. Then `npm run deploy:production`.

### 3. Point the app at them
1. Replace the author's subdomain (`omonzon`) with yours in **both** places: the CSP in [firebase.json](firebase.json) (two Worker hosts in `connect-src`) and `WORKER_ORIGINS` in [scripts/hosting-headers.mjs](scripts/hosting-headers.mjs). `npm test` checks they match.
2. In [src/images/config.ts](src/images/config.ts), fill `staging` and `production`:
   ```ts
   staging: { workerUrl: 'https://family-cookbook-worker-staging.<subdomain>.workers.dev', cloudName: '<cloud name>' },
   production: { workerUrl: 'https://family-cookbook-worker.<subdomain>.workers.dev', cloudName: '<cloud name>' },
   ```
3. Rebuild and deploy Hosting (staging first). Then, on staging, add a photo to a recipe as an editor and check that a viewer sees it.

**Local Worker:** `cd worker && cp .dev.vars.example .dev.vars && npx wrangler dev` (port 8787) works with `npm run dev` and the emulators on their default ports. It uses fake keys and a demo project; the emulator settings in `wrangler.jsonc` are refused by the code for any real project.

## AI import: Gemini through the Worker (Phase 5)
Editors import recipes at `#/import` from a link (recipe site, Instagram, TikTok, YouTube, Facebook, Threads), pasted text, photos, a PDF, or their own saved/screen-recorded video. The Worker calls Gemini (the key never reaches the browser); nothing is saved until the person approves the review screen. Imported recipes show the creator's credit.

### Create the Gemini key (free tier, **no billing**)
1. Open https://aistudio.google.com and sign in with a Google account.
2. **Get API key → Create API key**, and choose **create a new Google Cloud project** (or a project you made just for this). **Do not** use a project that has a billing account, and never add one: with billing, the Gemini API becomes paid per call and the free tier is gone (PLAN.md §5). It must not be the Firebase project either.
3. Copy the key. It goes only into the Worker as a secret, never into this repo, a chat or `.dev.vars`.
4. Set it for each environment (each command asks for the value):
   ```bash
   cd worker
   npx wrangler secret put GEMINI_API_KEY --env staging
   npx wrangler secret put GEMINI_API_KEY --env production
   ```
5. The model name is configuration: `GEMINI_MODEL` in `worker/wrangler.jsonc` (default `gemini-flash-latest`). If Google retires it, change it there (check the current names in AI Studio) and redeploy the Worker; no code change.
6. Deploy the Worker (`/deploy`, staging first). Free-tier quotas reset at midnight Pacific time; when they run out the app says so and offers a retry with a countdown.

### Worker endpoints
Every route except `/health` needs a Firebase ID token (`Authorization: Bearer …`). CORS is an exact origin list per environment; every answer is `Cache-Control: no-store` with `nosniff`.

| Route | Who | Limit (per user) | What it does |
|---|---|---|---|
| `GET /health` | anyone | none | `{"ok":true}` |
| `POST /upload/sign` | editors (any member for `madeit`) | 30/min (`UPLOAD_LIMITER`) | signs a Cloudinary upload into `families/{familyId}/` |
| `POST /upload/destroy` | editors (members, own `madeit` folder) | 30/min (`UPLOAD_LIMITER`) | deletes one image of the family's folder |
| `POST /ai/resolve` | editors | 20/min (`AI_LIMITER`) | cleans and expands a pasted link |
| `POST /ai/extract` | editors | 20/min (`AI_LIMITER`) | text, link, reel, photos or PDF pages → recipes (Gemini); a link answer carries `source.imageUrl`, a photo answer may carry a `cover` box per recipe |
| `POST /ai/video` | editors | 2/min (`VIDEO_LIMITER`) | the person's own video → recipe; deleted at Gemini after |
| `POST /ai/advise` | any member | 20/min (`AI_LIMITER`) | the cooking advisor |
| `POST /import/image` | editors | 20/min (`AI_LIMITER`, key `img:<uid>`, its own counter) | fetches ONE public image for the import review (G2): https, public hosts, redirects checked per hop (3 at most), 10 s, 8 MB streamed, `image/jpeg\|png\|webp\|gif` only (the first bytes must agree; never SVG, HTML or AVIF: AVIF's size is a claim in a box that the AV1 stream need not agree with, so it can't be bounded without decoding, and the request doesn't ask for it). Body `{familyId, url}`; the answer is the bytes. Errors are fixed codes: `image_unavailable`, `image_too_large`, `image_type`, `blocked_url`. |

**Per-user limits** (`ratelimits` in `wrangler.jsonc`): 20 AI requests a minute, and a separate 2 a minute for video analysis.
**Privacy:** emails and phone numbers are removed from text before it is sent; on the free tier Google may use what is sent to improve its products, so don't import photos of people.
**Cookbook PDFs (Package F).** A PDF of up to 10 pages is read in one request, as before. A PDF of **11 to 150 pages** (at most **80 MB**; a short PDF keeps its 25 MB) is a book: the app shows a cost screen first (calls, minutes, who pays, and a "from page / to page" choice so the index and ads can be skipped), then reads it **6 pages at a time with one page shared between windows** (pages 1-6, 6-11, 11-16, ...), one call after another, so a recipe that crosses a boundary is whole in one of them. The pages are drawn in the browser one window at a time; the Worker only sees the 6 pictures of a window and the optional `window: {start, total}` of `POST /ai/extract` (the answer may carry `pages`, `continuesFromPrevious`, `continuesOnNext` per recipe, and up to 12 recipes). **AI cost: 150 pages are at least 30 calls ("לפחות 30" on the cost screen: a window that fails is read again, and each retry is another call) and about 10-15 minutes**, on the family's shared Gemini quota (the free tier may run out; the app waits as long as Google says for a short limit, retries a failed window twice, and offers "ניסיון חוזר" for the rest) or on the person's own key in Settings. Nothing of the pages is stored: each saved recipe keeps its cover (cut from the page by the AI's box) and a source credit with the file name and pages; the answers of finished windows are kept on the device for 7 days (text only, `cookbook-import-book` in IndexedDB) so a reload can resume, and removed at sign-out. No rules, index or data-model change.
**Videos from Instagram/TikTok/Facebook are never downloaded by the server.** When a caption has no recipe, the person uploads their own copy (≤100 MB, ≤3 minutes); it streams through the Worker to the Gemini File API and is deleted right after.

## Layout
```
src/
  auth/            sign-in (Google, email link), error messages, auth context
  families/        Firestore access for families, members, invites, recipes (stub)
  pages/           signed-in pages: family home, settings, invite, no-family
  firebase/        web config per project + SDK init (emulators in dev/e2e)
  layout-guards/   visual checks; one module for the browser, the page editor and Playwright
  layout/          recipe page renderer, templates, palettes, decorations, page editor parts
  prefs/           theme + text size (users/{uid} when signed in, localStorage before)
  components/      header, UI primitives, demo recipe card/page
  demo/            Hebrew fixture data for the demo pages
firestore.rules    default-deny rules; tests in tests/rules/
public/prefs-boot.js  applies saved prefs before first paint (external file, CSP-safe)
public/browser-check.js  "browser too old" notice instead of a blank page (classic ES5, before the module script)
e2e/               Playwright specs + emulator helpers
```

## Layout guards in short
`runLayoutGuards()` reports: horizontal scroll; a text, image or decoration box outside `[data-page-frame]`; text hidden by `overflow: hidden/clip` (mark intentional clamps with `data-clamp`); overlap between text, images and headings (`data-decor` may cover images, never text); broken images; and images whose rendered aspect doesn't match `data-aspect`. Rule 6: text inside `[data-over-image]` must be on a `[data-scrim]` that is at least 50% opaque, contains the text and is painted on top. Rule 7, with `{ print: { pageHeightPx } }` under print media: photos are kept whole and fit one page, and headings never end a page. `rootSelector` limits the checks to the page editor's preview, and `runLayoutGuardsLive` also returns the elements so they can be highlighted.

## Page editor ("עריכת עמוד", Phase 4b)
Owners and editors open it from a recipe (`#/recipe/{id}/layout`):
- **Blocks:** move them between slots (drag, touch, keyboard or buttons), hide them, and give them their own titles and texts.
- **Design:** pick one of 5 templates and frames, heading styles, dividers and accent palettes from fixed, contrast-checked sets.
- **Photos:** set each photo's place, shape and focal point.
- **Decorations:** add illustrations to a photo or beside a heading, never over the photo's focal point.
- **Preview:** see the page as a phone, a desktop or an A4 sheet; undo and redo, or go back to the template.
- **Checks:** the layout guards run on the preview as you work, warn in Hebrew and highlight the element, but never block saving.
- **Conflicts:** if someone else saved meanwhile, the editor asks before overwriting.

A recipe without a layout uses the default template.

## Family features (Phase 7)
- **Versions** ("גרסאות" under a recipe): the original and its versions with labels, a side-by-side diff of ingredients and steps, and "יצירת גרסה" (a copy without photos).
- **"הכנתי את זה", comments, favourites** under each recipe. Any member adds their own, the author edits, the owner moderates. "הכנתי את זה" photos use the Worker's upload kind `madeit`, signed into `families/{f}/madeit/{uid}/` for any member (a member may destroy only there).
- **Weekly planner** `#/planner` (Sunday-first weeks, drag with mouse, touch or keyboard) and "הוספת השבוע לרשימת הקניות".
- **Printable book** `#/book`: choose by course, occasion or favourites, then the browser's print or "Save as PDF".
- **Account and privacy:** `#/account` ("delete my account"), public `#/terms`, `#/privacy`, `#/ai` and `#/accessibility` (footer; all texts in `src/legal/content.ts`). Fill in `SITE_CONTACT` there before launch.
- **Usage** `#/usage` (owners): estimates against the free limits, a warning at 70%, links to the real dashboards.

## Backups (Phase 7)

### In the app
The family owner exports a backup with **"ייצוא גיבוי"** in the family settings, and **"ייבוא מגיבוי"** restores one as a **new** family. Photos are not re-uploaded: the file holds their Cloudinary `public_id`s, and the photos themselves stay in Cloudinary.

### Firestore backup, run on your own computer
`scripts/backup-firestore.mjs` walks the whole database through the Firestore REST API with a read-only service account and writes one JSON file. (On the Spark plan the managed `gcloud firestore export` needs Blaze, so the script reads the documents itself. It only lists and reads; it never writes.)

**Do not run it in GitHub Actions on a public repository.** A workflow artifact of a public repository can be downloaded by any signed-in GitHub user, and the backup holds your family's recipes and member names. Run it by hand or from a scheduled task on your own machine, and keep the file somewhere private.

**One-time setup, in the Google Cloud console for your Firebase project:**
1. **IAM & Admin → Service Accounts → Create service account.** Name it `local-backup`.
2. Grant it only the role **Cloud Datastore Viewer** (`roles/datastore.viewer`). No other roles.
3. Open the new account, **Keys → Add key → Create new key → JSON**. A `.json` file downloads. Keep it outside the repository.
4. Run the backup. The key goes in an environment variable for that one command, never in a file under the project:
   ```bash
   FIREBASE_BACKUP_SA="$(cat /path/to/key.json)" node scripts/backup-firestore.mjs backup/firestore.json
   ```
5. Rotate the key yearly: create a new key, delete the old one in the console.

**Good to know**
- The `backup/` folder is gitignored. Never commit it.
- The file is plain JSON (`format: family-cookbook-firestore-backup`, one entry per document path). Timestamps appear as `{"__ts": ...}` and references as `{"__ref": ...}`.

### Photos (Cloudinary), run by hand
Cloudinary keeps the photos, so back them up separately, for example once a month. Create an API key in the Cloudinary console (**Settings → API Keys**), then:
```bash
export CLOUDINARY_CLOUD_NAME=<cloud name>
export CLOUDINARY_API_KEY=<api key>
export CLOUDINARY_API_SECRET=<api secret>
node scripts/backup-cloudinary.mjs <familyId> backup/photos-<familyId>
```
It downloads every image under `families/<familyId>/` into the folder (re-runs skip files already there with the same size) and writes `manifest.json` (public_id, format, bytes, created_at, width, height). The **API secret must never be committed** or pasted into a chat; set it in your own shell only. Don't commit the `backup/` folder either: it holds the family's data.

## Rules (from PLAN.md §11)
Logical CSS only, sizes in `rem`, colours only from the tokens in `src/index.css`, user-editable option lists looked up by ID or `systemKey` and never by label, no secrets in the repo, and Firestore Rules default to deny.

## License
MIT License. See [LICENSE](LICENSE). In short: you may use, copy, change and share the code, including in your own projects, as long as you keep the copyright notice.
