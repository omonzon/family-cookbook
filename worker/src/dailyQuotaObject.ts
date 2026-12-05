import { DurableObject } from 'cloudflare:workers';
import { isDailyQuotaKind, quotaStep, type DailyQuotaKind, type DailyQuotaResult } from './dailyQuota';
import type { Env } from './env';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** The day's counts are deleted a minute after it ends (UTC). */
const CLEANUP_DELAY_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * S6: one user's daily AI counts (binding DAILY_QUOTA, `idFromName(uid)`), in the object's own
 * SQLite storage (a `new_sqlite_classes` migration: available on the Workers Free plan).
 * One row per kind (a number only, no uid, no content) for the current UTC day. The first call of
 * a day sets an alarm for just after that day ends, which deletes everything the object stored;
 * rows of earlier days are also deleted on the next call, should an alarm be missed.
 * `take` runs its SQL synchronously, so two calls at once can never both take the last unit.
 */
export class DailyQuotaCounter extends DurableObject<Env> {
  async take(kind: DailyQuotaKind, day: string): Promise<DailyQuotaResult> {
    if (!isDailyQuotaKind(kind)) throw new Error('Unknown quota kind');
    if (typeof day !== 'string' || !DAY_RE.test(day)) throw new Error('Malformed day');
    const sql = this.ctx.storage.sql;
    // Every call: the alarm below may have deleted the table.
    sql.exec('CREATE TABLE IF NOT EXISTS counts (kind TEXT NOT NULL, day TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (kind, day))');
    // ISO days sort as text: anything before today is over.
    sql.exec('DELETE FROM counts WHERE day < ?', day);
    const firstToday = sql.exec('SELECT 1 FROM counts WHERE day = ? LIMIT 1', day).toArray().length === 0;
    const row = sql.exec<{ n: number }>('SELECT n FROM counts WHERE kind = ? AND day = ?', kind, day).toArray()[0];
    const result = quotaStep(kind, row?.n ?? 0);
    if (result.allowed) {
      sql.exec('INSERT INTO counts (kind, day, n) VALUES (?, ?, 1) ON CONFLICT (kind, day) DO UPDATE SET n = n + 1', kind, day);
    }
    if (firstToday && result.allowed) {
      try {
        await this.ctx.storage.setAlarm(Date.parse(`${day}T00:00:00Z`) + DAY_MS + CLEANUP_DELAY_MS);
      } catch {
        // No alarm: the next call still deletes the old day's rows. The count itself was taken.
      }
    }
    return result;
  }

  /** After the day: nothing about this person's use is kept. */
  override async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}
