import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Phase 8a item 6 (PLAN.md §13ג): tests that try to break in are named "ATTACK: …", so they can be
// run and reviewed on their own (CI runs the Worker's separately). This keeps the main ones from
// being renamed or dropped by accident.

function titles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (!/\.(test|spec)\.ts$/.test(name)) continue;
    const text = readFileSync(join(dir, name), 'utf8');
    for (const m of text.matchAll(/\b(?:describe|it|test)(?:\.each\([^)]*\))?\(\s*'(ATTACK:[^']*)'/g)) out.push(`${name}: ${m[1]}`);
  }
  return out;
}

describe('ATTACK: tests', () => {
  const all = [...titles('worker/test'), ...titles('tests/rules'), ...titles('e2e')];

  it('cover prompt injection, SSRF, forged tokens, key leaks, forged consent and blocked addresses', () => {
    for (const topic of [/injection/i, /SSRF/, /authentication/, /secrets never leave/, /acceptance time/, /scope, system prompt/, /blocked address/]) {
      expect(all.some((t) => topic.test(t)), String(topic)).toBe(true);
    }
  });
  it('exist in the Worker, rules and e2e suites', () => {
    for (const where of ['ai.test.ts', 'worker.test.ts', 'phase8.rules.test.ts', 'import.spec.ts', 'phase6.spec.ts']) {
      expect(all.some((t) => t.startsWith(where)), where).toBe(true);
    }
  });
});
