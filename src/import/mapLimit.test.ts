import { describe, expect, it } from 'vitest';
import { mapLimit } from './mapLimit';

const tick = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

describe('mapLimit', () => {
  it('keeps the result order even when later items finish first', async () => {
    const delays = [30, 5, 20, 1, 10];
    const out = await mapLimit(delays, 2, async (d, i) => {
      await tick(d);
      return `עמוד ${i + 1}`;
    });
    expect(out).toEqual(['עמוד 1', 'עמוד 2', 'עמוד 3', 'עמוד 4', 'עמוד 5']);
  });

  it('never runs more than n at once, and does use all n', async () => {
    let running = 0;
    let peak = 0;
    await mapLimit(Array.from({ length: 9 }, (_, i) => i), 3, async () => {
      running++;
      peak = Math.max(peak, running);
      await tick(5);
      running--;
    });
    expect(peak).toBe(3);
  });

  it('starts items in order', async () => {
    const started: number[] = [];
    await mapLimit([0, 1, 2, 3, 4, 5], 2, async (n) => {
      started.push(n);
      await tick(n % 2 === 0 ? 8 : 2);
    });
    expect(started).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('handles an empty list, a limit above the length and a nonsense limit', async () => {
    expect(await mapLimit([], 3, async () => 1)).toEqual([]);
    expect(await mapLimit([1, 2], 10, async (n) => n * 2)).toEqual([2, 4]);
    expect(await mapLimit([1, 2, 3], 0, async (n) => n)).toEqual([1, 2, 3]);
  });

  it('rejects with the first error and starts nothing more after it', async () => {
    const started: number[] = [];
    await expect(
      mapLimit([0, 1, 2, 3, 4], 1, async (n) => {
        started.push(n);
        if (n === 1) throw new Error('התמונה פגומה');
        return n;
      }),
    ).rejects.toThrow('התמונה פגומה');
    expect(started).toEqual([0, 1]);
  });
});
