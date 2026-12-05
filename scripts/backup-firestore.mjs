// Read-only backup of the whole Firestore database through the REST API (v1).
// Spark plan: the managed export needs Blaze, so we walk the database ourselves.
// Zero dependencies (Node 22+). Run it on your own computer, never in a public repository's CI:
// a workflow artifact of a public repository can be downloaded by any signed-in GitHub user.
//
//   FIREBASE_BACKUP_SA='<service account JSON>' node scripts/backup-firestore.mjs [outFile]
//
// The service account should only hold roles/datastore.viewer. Only list/GET calls are made
// (listCollectionIds is a POST by API design but it reads only). Nothing but counts is printed.
import { createSign } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

export const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const SCOPE = 'https://www.googleapis.com/auth/datastore';
export const FORMAT = 'family-cookbook-firestore-backup';
export const SCHEMA_VERSION = 1;
export const PAGE_SIZE = 300;
export const MAX_RETRIES = 5;

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function b64url(input) {
  return Buffer.from(input).toString('base64url');
}

/** RS256 JWT for the Google OAuth2 service-account flow. */
export function signJwt(sa, nowSec) {
  const header = { alg: 'RS256', typ: 'JWT' };
  const claims = {
    iss: sa.client_email,
    sub: sa.client_email,
    aud: TOKEN_URL,
    scope: SCOPE,
    iat: nowSec,
    exp: nowSec + 3600,
  };
  const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  const signature = createSign('RSA-SHA256').update(signingInput).sign(sa.private_key);
  return `${signingInput}.${signature.toString('base64url')}`;
}

/** fetch with backoff on 429 and 5xx (up to MAX_RETRIES retries). Other failures throw at once. */
export async function fetchWithRetry(fetchFn, url, init, sleep = defaultSleep) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetchFn(url, init);
    if (res.ok) return res;
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= MAX_RETRIES) {
      throw new Error(`Request failed: HTTP ${res.status} for ${new URL(url).pathname}`);
    }
    await sleep(Math.min(500 * 2 ** attempt, 15000));
  }
}

export async function getAccessToken(sa, fetchFn, nowSec, sleep = defaultSleep) {
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion: signJwt(sa, nowSec),
  }).toString();
  const res = await fetchWithRetry(
    fetchFn,
    TOKEN_URL,
    { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body },
    sleep,
  );
  const json = await res.json();
  if (typeof json.access_token !== 'string' || json.access_token === '') {
    throw new Error('Token response had no access_token');
  }
  return json.access_token;
}

/** Firestore REST typed value -> plain JSON (timestamps, references, bytes and the like are tagged objects). */
export function decodeValue(value) {
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) {
    const n = Number(value.integerValue);
    // Beyond 2^53 a JS number is lossy: keep the exact digits.
    return Number.isSafeInteger(n) ? n : { __int: String(value.integerValue) };
  }
  if ('doubleValue' in value) {
    const d = value.doubleValue;
    // The REST API sends NaN and the infinities as strings; JSON cannot hold them.
    return typeof d === 'number' && Number.isFinite(d) ? d : { __double: String(d) };
  }
  if ('booleanValue' in value) return value.booleanValue;
  if ('nullValue' in value) return null;
  if ('timestampValue' in value) return { __ts: value.timestampValue };
  if ('mapValue' in value) return decodeFields(value.mapValue.fields ?? {});
  if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(decodeValue);
  if ('referenceValue' in value) return { __ref: value.referenceValue.replace(/^projects\/[^/]+\/databases\/[^/]+\/documents\//, '') };
  if ('geoPointValue' in value) {
    return { __geo: { latitude: value.geoPointValue.latitude ?? 0, longitude: value.geoPointValue.longitude ?? 0 } };
  }
  if ('bytesValue' in value) return { __bytes: value.bytesValue };
  throw new Error(`Unknown Firestore value type: ${Object.keys(value).join(',')}`);
}

export function decodeFields(fields) {
  const out = {};
  for (const [key, value] of Object.entries(fields)) out[key] = decodeValue(value);
  return out;
}

function docsBase(projectId) {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
}

function encodePath(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}

function authHeaders(token) {
  return { authorization: `Bearer ${token}` };
}

/** Collection ids directly under `parentPath` ('' = the database root), all pages. */
export async function listCollectionIds({ projectId, token, fetchFn, sleep }, parentPath) {
  const url = `${docsBase(projectId)}${parentPath === '' ? '' : `/${encodePath(parentPath)}`}:listCollectionIds`;
  const ids = [];
  let pageToken;
  do {
    const body = { pageSize: PAGE_SIZE, ...(pageToken !== undefined ? { pageToken } : {}) };
    const res = await fetchWithRetry(
      fetchFn,
      url,
      { method: 'POST', headers: { ...authHeaders(token), 'content-type': 'application/json' }, body: JSON.stringify(body) },
      sleep,
    );
    const json = await res.json();
    ids.push(...(json.collectionIds ?? []));
    pageToken = json.nextPageToken || undefined;
  } while (pageToken !== undefined);
  return ids;
}

/** Raw document resources of one collection, all pages. */
export async function listDocuments({ projectId, token, fetchFn, sleep }, collectionPath) {
  const base = `${docsBase(projectId)}/${encodePath(collectionPath)}`;
  const docs = [];
  let pageToken;
  do {
    // showMissing: also reach documents that only exist as the parent of a subcollection.
    const url = `${base}?pageSize=${PAGE_SIZE}&showMissing=true&pageToken=${encodeURIComponent(pageToken ?? '')}`;
    const res = await fetchWithRetry(fetchFn, url, { method: 'GET', headers: authHeaders(token) }, sleep);
    const json = await res.json();
    docs.push(...(json.documents ?? []));
    pageToken = json.nextPageToken || undefined;
  } while (pageToken !== undefined);
  return docs;
}

function relativeDocPath(name) {
  const marker = '/documents/';
  const at = name.indexOf(marker);
  if (at === -1) throw new Error('Unexpected document name');
  return name.slice(at + marker.length);
}

/** Ephemeral collections excluded from 90-day backups (temporary invites, transfer copies, and rate-limit quotas). */
export const EXCLUDED_COLLECTIONS = new Set([
  'recipeTransfers',
  'recipeTransferQuota',
  'familyInvites',
  'familyInviteQuota',
  'invites',
]);

/** Walks every collection and subcollection. Returns { documents: { path: fields }, collections: number }. */
export async function walkDatabase({ projectId, token, fetchFn, sleep = defaultSleep }) {
  const ctx = { projectId, token, fetchFn, sleep };
  const documents = {};
  let collections = 0;

  async function walk(parentPath) {
    const ids = await listCollectionIds(ctx, parentPath);
    for (const id of ids) {
      if (EXCLUDED_COLLECTIONS.has(id)) continue;
      collections++;
      const collectionPath = parentPath === '' ? id : `${parentPath}/${id}`;
      for (const doc of await listDocuments(ctx, collectionPath)) {
        const path = relativeDocPath(doc.name);
        // A "missing" parent (only subcollections under it) has neither fields nor timestamps.
        const isMissing = doc.fields === undefined && doc.createTime === undefined;
        if (!isMissing) documents[path] = decodeFields(doc.fields ?? {});
        await walk(path);
      }
    }
  }

  await walk('');
  const sorted = Object.fromEntries(Object.entries(documents).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return { documents: sorted, collections };
}

export function parseServiceAccount(text) {
  let sa;
  try {
    sa = JSON.parse(text);
  } catch {
    // Never echo the parser's message: it can quote part of the secret.
    throw new Error('FIREBASE_BACKUP_SA is not valid JSON');
  }
  if (typeof sa !== 'object' || sa === null || typeof sa.client_email !== 'string' || typeof sa.private_key !== 'string') {
    throw new Error('FIREBASE_BACKUP_SA is missing client_email or private_key');
  }
  return sa;
}

export async function createBackup({ sa, projectId, fetchFn, now = new Date(), sleep = defaultSleep }) {
  const token = await getAccessToken(sa, fetchFn, Math.floor(now.getTime() / 1000), sleep);
  const { documents, collections } = await walkDatabase({ projectId, token, fetchFn, sleep });
  return {
    backup: { format: FORMAT, schemaVersion: SCHEMA_VERSION, projectId, exportedAt: now.toISOString(), documents },
    collections,
  };
}

export async function main(argv = process.argv, env = process.env) {
  const raw = env.FIREBASE_BACKUP_SA;
  if (raw === undefined || raw.trim() === '') throw new Error('FIREBASE_BACKUP_SA is not set');
  const sa = parseServiceAccount(raw);
  const projectId = env.FIREBASE_PROJECT_ID || sa.project_id;
  if (typeof projectId !== 'string' || projectId === '') throw new Error('No project id: set FIREBASE_PROJECT_ID or use a key that has project_id');
  const now = new Date();
  const outFile = argv[2] ?? `backup/firestore-${now.toISOString().slice(0, 10)}.json`;

  const { backup, collections } = await createBackup({ sa, projectId, fetchFn: fetch, now });
  await mkdir(dirname(outFile), { recursive: true });
  await writeFile(outFile, `${JSON.stringify(backup, null, 2)}\n`, 'utf8');
  console.log(`Backup written to ${outFile}: ${Object.keys(backup.documents).length} documents in ${collections} collections.`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`Backup failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    process.exit(1);
  });
}
