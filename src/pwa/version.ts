// The app's version and commit (PLAN.md §13ג, Phase 8a item 1). Both are fixed at build time by
// vite.config.ts (`__APP_VERSION__` from package.json, `__BUILD_SHA__` from git); the same pair
// is written to /version.json, which Hosting serves with no-cache, so a running tab can tell
// whether a newer build is deployed.

export interface BuildInfo {
  version: string;
  sha: string;
}

export const CURRENT_BUILD: BuildInfo = { version: __APP_VERSION__, sha: __BUILD_SHA__ };

const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const SHA_RE = /^(?:[0-9a-f]{7,12}|dev)$/;

/** "v1.2.3 · abc1234" */
export function formatVersion(b: BuildInfo): string {
  return `v${b.version} · ${b.sha}`;
}

/** version.json as data: only a plain version number and a short commit id, nothing else. */
export function parseBuildInfo(x: unknown): BuildInfo | null {
  if (!x || typeof x !== 'object') return null;
  const { version, sha } = x as Record<string, unknown>;
  if (typeof version !== 'string' || typeof sha !== 'string') return null;
  if (!VERSION_RE.test(version) || !SHA_RE.test(sha)) return null;
  return { version, sha };
}

export function sameBuild(a: BuildInfo, b: BuildInfo): boolean {
  return a.version === b.version && a.sha === b.sha;
}

/** "גרסה X זמינה (אצלך Y)"; with the same number, the commits tell them apart. */
export function updateMessage(latest: BuildInfo, current: BuildInfo): string {
  if (latest.version === current.version) return `גרסה ${latest.version} · ${latest.sha} זמינה (אצלך ${current.version} · ${current.sha})`;
  return `גרסה ${latest.version} זמינה (אצלך ${current.version})`;
}
