import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// worker/wrangler.jsonc: a bare `wrangler deploy` uses the top-level (local, demo) config, which
// has AUTH_EMULATOR on. It must never share a name with a real Worker.
const raw = readFileSync('worker/wrangler.jsonc', 'utf8');
interface DoConfig {
  durable_objects?: { bindings: { name: string; class_name: string }[] };
  migrations?: { tag: string; new_sqlite_classes?: string[]; new_classes?: string[] }[];
  ratelimits?: { name: string; namespace_id: string; simple: { limit: number; period: number } }[];
}
const cfg = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, '')) as DoConfig & {
  name: string;
  vars: Record<string, string>;
  env: Record<string, DoConfig & { name: string; vars: Record<string, string> }>;
};
/** The local (dev and e2e `wrangler dev`) config, then staging and production. */
const ALL = () => [
  ['dev', cfg],
  ['staging', cfg.env.staging],
  ['production', cfg.env.production],
] as const;

describe('worker/wrangler.jsonc', () => {
  it('the top-level (local) Worker has its own -dev name, never staging or production', () => {
    expect(cfg.name).toBe('family-cookbook-worker-dev');
    expect(cfg.vars.FIREBASE_PROJECT_ID).toMatch(/^demo-/);
  });
  it('staging and production name their Workers explicitly and switch the local-only settings off', () => {
    expect(cfg.env.staging?.name).toBe('family-cookbook-worker-staging');
    expect(cfg.env.production?.name).toBe('family-cookbook-worker');
    for (const e of [cfg.env.staging, cfg.env.production]) {
      expect(e?.vars.FIREBASE_PROJECT_ID).not.toMatch(/^demo-/);
      for (const k of ['AUTH_EMULATOR', 'FIRESTORE_BASE', 'CLOUDINARY_API_BASE', 'EGRESS_STUB']) expect(e?.vars[k]).toBe('');
    }
    expect(new Set([cfg.name, cfg.env.staging?.name, cfg.env.production?.name]).size).toBe(3);
  });
  // S6: bindings and migrations are not inherited by an env; a missing one would make every AI call
  // on the shared key fail closed (503) there.
  it('every config binds DAILY_QUOTA to the SQLite Durable Object class, with its migration (Free plan: SQLite only)', () => {
    for (const [name, e] of ALL()) {
      expect(e?.durable_objects?.bindings, name).toContainEqual({ name: 'DAILY_QUOTA', class_name: 'DailyQuotaCounter' });
      expect(e?.migrations, name).toEqual([{ tag: 'v1-daily-quota', new_sqlite_classes: ['DailyQuotaCounter'] }]);
    }
  });
  it('every config has the same per-minute budgets, each on its own namespace id (the readout apart from the import)', () => {
    const ids = new Set<string>();
    for (const [name, e] of ALL()) {
      const byName = Object.fromEntries((e?.ratelimits ?? []).map((r) => [r.name, r.simple]));
      expect(byName, name).toEqual({
        UPLOAD_LIMITER: { limit: 30, period: 60 },
        AI_LIMITER: { limit: 20, period: 60 },
        VIDEO_LIMITER: { limit: 2, period: 60 },
        TTS_LIMITER: { limit: 30, period: 60 },
        VOICE_LIMITER: { limit: 10, period: 60 },
      });
      for (const r of e?.ratelimits ?? []) ids.add(r.namespace_id);
    }
    expect(ids.size).toBe(5 * 3);
  });
  it('the Durable Object class is exported by the Worker entry', () => {
    expect(readFileSync('worker/src/index.ts', 'utf8')).toMatch(/export \{ DailyQuotaCounter \} from '\.\/dailyQuotaObject'/);
  });
});
