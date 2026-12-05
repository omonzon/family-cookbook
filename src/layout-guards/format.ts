import type { Violation } from './types';

export function formatViolations(violations: Violation[]): string {
  if (violations.length === 0) return 'layout-guards: no violations';
  return violations.map((v, i) => `${i + 1}. [${v.rule}] ${v.message}\n   ${v.targets.join('\n   ')}`).join('\n');
}
