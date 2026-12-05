// Security checks (Fable items 12 & 18):
//   1. Scan source files under src/, worker/src/, scripts/, and firestore.rules for hardcoded secrets.
//   2. Parse firestore.rules and verify static document-lookup count (get/getAfter/exists/existsAfter)
//      per allow rule (expanding helper functions) does not exceed Firestore's 20-lookup limit.
// Run: node scripts/check-security.mjs
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LOOKUPS_LIMIT = 20;

const SCAN_ROOTS = ['src', 'worker/src', 'scripts', 'firestore.rules'];
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git']);
const PRIVATE_KEY_RE = /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/g;
const GOOGLE_API_KEY_RE = /AIza[0-9A-Za-z_-]{35}/g;
const OAUTH_TOKEN_RE = /AQ\.[0-9A-Za-z._-]{30,}/g;
const LOOKUP_CALL_RE = /\b(get|getAfter|exists|existsAfter)\s*\(/g;
const FUNC_CALL_RE = /\b([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;

function normalizeRel(rootDir, fullPath) {
  return path.relative(rootDir, fullPath).replace(/\\/g, '/');
}

function isSkippedEntry(name) {
  return SKIP_DIRS.has(name) || name === 'keys.txt' || name.startsWith('.env');
}

function isTestFile(relPath) {
  return /\.test\.[cm]?[jt]sx?$/.test(relPath);
}

function collectSourceFiles(rootDir) {
  const out = [];
  function walk(target) {
    if (!existsSync(target)) return;
    const base = path.basename(target);
    if (isSkippedEntry(base)) return;
    const st = statSync(target);
    if (st.isDirectory()) {
      for (const entry of readdirSync(target)) {
        if (!isSkippedEntry(entry)) walk(path.join(target, entry));
      }
    } else if (st.isFile()) {
      out.push(target);
    }
  }
  for (const rel of SCAN_ROOTS) walk(path.join(rootDir, rel));
  return out.sort();
}

function readFirebasePublicKeys(rootDir) {
  const configPath = path.join(rootDir, 'src', 'firebase', 'config.ts');
  if (!existsSync(configPath)) return new Set();
  const text = readFileSync(configPath, 'utf8');
  return new Set([...text.matchAll(GOOGLE_API_KEY_RE)].map((m) => m[0]));
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

/** Scans source files under src/, worker/src/, scripts/, and firestore.rules for hardcoded secrets. */
export function scanForSecrets(rootDir = process.cwd()) {
  const files = collectSourceFiles(rootDir);
  const publicFirebaseKeys = readFirebasePublicKeys(rootDir);
  const violations = [];

  for (const filePath of files) {
    const rel = normalizeRel(rootDir, filePath);
    const text = readFileSync(filePath, 'utf8');
    const testFile = isTestFile(rel);

    for (const m of text.matchAll(PRIVATE_KEY_RE)) {
      const idx = m.index ?? 0;
      // Allow synthetic test fixture stubs (e.g. backup-firestore.test.ts's SECRETSECRET stub) in *.test.ts.
      if (testFile && text.slice(idx, idx + 80).includes('SECRETSECRET')) continue;
      violations.push({
        file: rel,
        line: lineNumberAt(text, idx),
        kind: 'private key',
        sample: m[0].slice(0, 24),
      });
    }

    if (!testFile && rel !== 'src/firebase/config.ts') {
      for (const m of text.matchAll(GOOGLE_API_KEY_RE)) {
        // scripts/scan-bundle.mjs embeds the public Firebase web keys allowlist from src/firebase/config.ts.
        if (rel === 'scripts/scan-bundle.mjs' && publicFirebaseKeys.has(m[0])) continue;
        violations.push({
          file: rel,
          line: lineNumberAt(text, m.index ?? 0),
          kind: 'Google API key',
          sample: `${m[0].slice(0, 10)}...`,
        });
      }
    }

    if (!testFile) {
      for (const m of text.matchAll(OAUTH_TOKEN_RE)) {
        violations.push({
          file: rel,
          line: lineNumberAt(text, m.index ?? 0),
          kind: 'Vertex/Gemini OAuth token',
          sample: `${m[0].slice(0, 10)}...`,
        });
      }
    }
  }

  return { filesScanned: files.length, violations };
}

/**
 * Replaces comments and string literal contents with spaces while keeping newlines and indices intact,
 * so structural parsing of firestore.rules never triggers on comment text or regex/string literals.
 */
function maskCommentsAndStrings(src) {
  const chars = [...src];
  const n = chars.length;
  let i = 0;
  while (i < n) {
    const ch = chars[i];
    const next = chars[i + 1];
    if (ch === '/' && next === '/') {
      chars[i] = ' ';
      chars[i + 1] = ' ';
      i += 2;
      while (i < n && chars[i] !== '\n') {
        if (chars[i] !== '\r') chars[i] = ' ';
        i++;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      chars[i] = ' ';
      chars[i + 1] = ' ';
      i += 2;
      while (i < n && !(chars[i] === '*' && chars[i + 1] === '/')) {
        if (chars[i] !== '\n' && chars[i] !== '\r') chars[i] = ' ';
        i++;
      }
      if (i < n) {
        chars[i] = ' ';
        chars[i + 1] = ' ';
        i += 2;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i++;
      while (i < n && chars[i] !== quote) {
        if (chars[i] === '\\' && i + 1 < n) {
          chars[i] = ' ';
          if (chars[i + 1] !== '\n' && chars[i + 1] !== '\r') chars[i + 1] = ' ';
          i += 2;
          continue;
        }
        if (chars[i] !== '\n' && chars[i] !== '\r') chars[i] = ' ';
        i++;
      }
      i++;
      continue;
    }
    i++;
  }
  return chars.join('');
}

function findMatchingBrace(text, openBraceIndex) {
  let depth = 0;
  for (let i = openBraceIndex; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  throw new Error(`Unmatched '{' at index ${openBraceIndex}`);
}

function findMatchingParen(text, openParenIndex) {
  let depth = 0;
  for (let i = openParenIndex; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  throw new Error(`Unmatched '(' at index ${openParenIndex}`);
}

function isIdentChar(ch) {
  return ch !== undefined && /[A-Za-z0-9_]/.test(ch);
}

function skipWs(text, i) {
  while (i < text.length && /\s/.test(text[i])) i++;
  return i;
}

function isPropertyAccess(text, callIndex) {
  let i = callIndex - 1;
  while (i >= 0 && /\s/.test(text[i])) i--;
  return i >= 0 && text[i] === '.';
}

function countLookupsInExpr(expr, scopeFunctions, visited = new Set()) {
  let count = 0;

  for (const m of expr.matchAll(LOOKUP_CALL_RE)) {
    if (isPropertyAccess(expr, m.index ?? 0)) continue;
    count++;
  }

  for (const m of expr.matchAll(FUNC_CALL_RE)) {
    const fnName = m[1];
    if (!fnName) continue;
    if (fnName === 'get' || fnName === 'getAfter' || fnName === 'exists' || fnName === 'existsAfter') continue;
    if (isPropertyAccess(expr, m.index ?? 0)) continue;
    const fn = scopeFunctions.get(fnName);
    if (!fn || visited.has(fnName)) continue;
    const nextVisited = new Set(visited);
    nextVisited.add(fnName);
    count += countLookupsInExpr(fn.body, fn.scopeFunctions, nextVisited);
  }

  return count;
}

function findMatchBlockOpenBrace(masked, start, end) {
  let i = start;
  while (i < end) {
    if (masked[i] === '{') {
      // Path wildcards like `/{docId}` or `/{path=**}` always follow `/`; the block's `{` does not.
      if (i > 0 && masked[i - 1] === '/') {
        i = findMatchingBrace(masked, i) + 1;
        continue;
      }
      return i;
    }
    i++;
  }
  return -1;
}

/**
 * Parses `firestore.rules` and returns every declared helper function and every `allow` rule
 * with its expanded static lookup count (`get`, `getAfter`, `exists`, `existsAfter`).
 */
export function analyzeFirestoreRules(rulesSource) {
  const masked = maskCommentsAndStrings(rulesSource);
  const helpers = [];
  const allowRules = [];

  function parseBlock(start, end, matchStack, parentFunctions) {
    const localFunctions = new Map(parentFunctions);
    const pendingAllows = [];
    const nestedMatches = [];

    let i = start;
    while (i < end) {
      // Check word boundary keywords at block statement level.
      const prev = i > 0 ? masked[i - 1] : undefined;
      if (!isIdentChar(prev)) {
        if (masked.startsWith('service', i) && !isIdentChar(masked[i + 7]) && /\s/.test(masked[i + 7] ?? '')) {
          const openBrace = masked.indexOf('{', i + 7);
          if (openBrace !== -1 && openBrace < end) {
            const closeBrace = findMatchingBrace(masked, openBrace);
            parseBlock(openBrace + 1, closeBrace, matchStack, localFunctions);
            i = closeBrace + 1;
            continue;
          }
        } else if (masked.startsWith('function', i) && !isIdentChar(masked[i + 8])) {
          let cursor = skipWs(masked, i + 8);
          const nameMatch = /^[A-Za-z_][A-Za-z0-9_]*/.exec(masked.slice(cursor, end));
          if (nameMatch) {
            const name = nameMatch[0];
            cursor = skipWs(masked, cursor + name.length);
            if (masked[cursor] === '(') {
              const closeParen = findMatchingParen(masked, cursor);
              const openBrace = skipWs(masked, closeParen + 1);
              if (masked[openBrace] === '{') {
                const closeBrace = findMatchingBrace(masked, openBrace);
                const body = masked.slice(openBrace + 1, closeBrace);
                const def = {
                  name,
                  scopePath: matchStack.join(' > ') || 'root',
                  line: lineNumberAt(rulesSource, i),
                  body,
                  scopeFunctions: localFunctions,
                };
                localFunctions.set(name, def);
                helpers.push({ name: def.name, scopePath: def.scopePath, line: def.line });
                i = closeBrace + 1;
                continue;
              }
            }
          }
        } else if (masked.startsWith('match', i) && !isIdentChar(masked[i + 5]) && /\s/.test(masked[i + 5] ?? '')) {
          const openBrace = findMatchBlockOpenBrace(masked, i + 5, end);
          if (openBrace !== -1) {
            const closeBrace = findMatchingBrace(masked, openBrace);
            const rawMatchPath = rulesSource.slice(i + 5, openBrace).trim();
            nestedMatches.push({
              matchPath: rawMatchPath,
              start: openBrace + 1,
              end: closeBrace,
            });
            i = closeBrace + 1;
            continue;
          }
        } else if (masked.startsWith('allow', i) && !isIdentChar(masked[i + 5]) && /\s/.test(masked[i + 5] ?? '')) {
          const semi = masked.indexOf(';', i + 5);
          if (semi !== -1 && semi < end) {
            const rawStmt = rulesSource.slice(i, semi);
            const maskedStmt = masked.slice(i, semi);
            const colon = maskedStmt.indexOf(':');
            const methods = (colon >= 0 ? rawStmt.slice(5, colon) : rawStmt.slice(5)).trim();
            const expr = colon >= 0 ? maskedStmt.slice(colon + 1) : '';
            pendingAllows.push({
              matchPath: matchStack.join(' > ') || 'root',
              methods,
              line: lineNumberAt(rulesSource, i),
              expr,
            });
            i = semi + 1;
            continue;
          }
        }
      }

      if (masked[i] === '{') {
        i = findMatchingBrace(masked, i) + 1;
        continue;
      }
      i++;
    }

    for (const rule of pendingAllows) {
      const lookups = countLookupsInExpr(rule.expr, localFunctions);
      allowRules.push({
        matchPath: rule.matchPath,
        methods: rule.methods,
        line: rule.line,
        lookups,
      });
    }

    for (const child of nestedMatches) {
      parseBlock(child.start, child.end, [...matchStack, child.matchPath], localFunctions);
    }
  }

  parseBlock(0, masked.length, [], new Map());

  const maxLookups = allowRules.reduce((max, r) => Math.max(max, r.lookups), 0);
  const violations = allowRules.filter((r) => r.lookups > LOOKUPS_LIMIT);

  return { helpers, allowRules, maxLookups, violations };
}

export function runSecurityChecks(rootDir = process.cwd()) {
  const secrets = scanForSecrets(rootDir);
  const rulesPath = path.join(rootDir, 'firestore.rules');
  if (!existsSync(rulesPath)) {
    throw new Error(`firestore.rules not found at ${rulesPath}`);
  }
  const rulesSource = readFileSync(rulesPath, 'utf8');
  const rules = analyzeFirestoreRules(rulesSource);

  const ok = secrets.violations.length === 0 && rules.allowRules.length > 0 && rules.violations.length === 0;
  return { ok, secrets, rules };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = runSecurityChecks(process.cwd());

  if (result.secrets.violations.length > 0) {
    for (const v of result.secrets.violations) {
      console.error(`secret violation: ${v.file}:${v.line} (${v.kind}: ${v.sample})`);
    }
  } else {
    console.log(`secrets: ${result.secrets.filesScanned} files clean`);
  }

  if (result.rules.allowRules.length === 0) {
    console.error('rules violation: no allow rules found in firestore.rules');
  } else if (result.rules.violations.length > 0) {
    for (const r of result.rules.violations) {
      console.error(
        `rules budget violation: ${r.matchPath} (allow ${r.methods}, line ${r.line}) uses ${r.lookups} lookups (limit ${LOOKUPS_LIMIT})`,
      );
    }
  } else {
    console.log(
      `rules: ${result.rules.allowRules.length} allow rules across ${result.rules.helpers.length} helpers clean (max ${result.rules.maxLookups}/${LOOKUPS_LIMIT} lookups)`,
    );
  }

  if (!result.ok) process.exit(1);
}
