import { stmt, type AppDatabase, type DbStatement } from './database.ts';
import type { EmailMessage, Mailer } from './email.ts';
import { logError } from './log.ts';

export type EmailKind = 'confirm' | 'reset';

export interface OutboxRow {
  id: number;
  user_id: string;
  kind: EmailKind;
  recipient: string;
  token: string;
  created_at: number;
  expires_at: number;
  attempts: number;
  next_attempt_at: number;
  last_error: string | null;
}

export interface OutboxOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  retryTimers?: boolean;
}

export interface Outbox {
  /** Try to send due messages now and schedule a timer for the next retry. */
  kick(): void;
  /** Send messages due at `now` once. Used by kick and by tests. */
  runDue(now?: number): Promise<number>;
  /** Stop timers. A stopped outbox does not send more messages. */
  stop(): void;
}

export const OUTBOX_BASE_DELAY_MS = 30_000;
export const OUTBOX_MAX_DELAY_MS = 15 * 60_000;

function redactEmails(text: string): string {
  return text.replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]');
}

export function enqueueOutboxStatement(entry: {
  userId: string;
  kind: EmailKind;
  recipient: string;
  token: string;
  now: number;
  expiresAt: number;
}): DbStatement {
  return stmt(
    `INSERT INTO email_outbox (
      user_id, kind, recipient, token, created_at, expires_at,
      attempts, next_attempt_at, last_error
    ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, NULL)`,
    entry.userId,
    entry.kind,
    entry.recipient,
    entry.token,
    entry.now,
    entry.expiresAt,
    entry.now,
  );
}

/** Remove queued mail for a user, optionally only for one purpose. */
export function deleteOutboxForUserStatements(
  userId: string,
  kind?: EmailKind,
): DbStatement[] {
  if (kind) {
    return [
      stmt(
        'DELETE FROM email_outbox WHERE user_id = ? AND kind = ?',
        userId,
        kind,
      ),
    ];
  }
  return [stmt('DELETE FROM email_outbox WHERE user_id = ?', userId)];
}

export function createOutbox(deps: {
  db: AppDatabase;
  sendEmail: Mailer;
  buildMessage: (
    kind: EmailKind,
    recipient: string,
    token: string,
  ) => EmailMessage;
  options?: OutboxOptions;
  onBackground?: (promise: Promise<unknown>) => void;
}): Outbox {
  const baseDelayMs = Math.max(
    1,
    Math.floor(deps.options?.baseDelayMs ?? OUTBOX_BASE_DELAY_MS),
  );
  const maxDelayMs = Math.max(
    baseDelayMs,
    Math.floor(deps.options?.maxDelayMs ?? OUTBOX_MAX_DELAY_MS),
  );
  const retryTimers = deps.options?.retryTimers !== false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let stopped = false;

  function retryDelay(attempts: number): number {
    const exponent = Math.min(attempts - 1, 10);
    return Math.min(maxDelayMs, baseDelayMs * 2 ** exponent);
  }

  async function runDue(now = Date.now()): Promise<number> {
    if (stopped) return 0;
    // An expired link must never be sent, so drop it without trying.
    await deps.db.run('DELETE FROM email_outbox WHERE expires_at <= ?', now);
    let processed = 0;
    while (!stopped) {
      const rows = await deps.db.all<OutboxRow>(
        'SELECT * FROM email_outbox WHERE next_attempt_at <= ? ORDER BY id ASC LIMIT 10',
        now,
      );
      if (rows.length === 0) break;
      for (const row of rows) {
        if (stopped) break;
        try {
          await deps.sendEmail(
            deps.buildMessage(row.kind, row.recipient, row.token),
          );
          await deps.db.run('DELETE FROM email_outbox WHERE id = ?', row.id);
        } catch (error) {
          const attempts = Number(row.attempts) + 1;
          const delay = retryDelay(attempts);
          const rawMessage =
            error instanceof Error ? error.message : String(error);
          const message = redactEmails(rawMessage).slice(0, 300);
          const stack = error instanceof Error ? error.stack : undefined;
          await deps.db.run(
            'UPDATE email_outbox SET attempts = ?, next_attempt_at = ?, last_error = ? WHERE id = ?',
            attempts,
            now + delay,
            message,
            row.id,
          );
          // Log the failure without the token, recipient or email body.
          logError({
            msg: 'Email delivery failed; retry scheduled',
            outboxId: Number(row.id),
            kind: row.kind,
            attempts,
            retryInMs: delay,
            error: message,
            stack: stack ? redactEmails(stack) : undefined,
          });
        }
        processed += 1;
      }
    }
    return processed;
  }

  async function pump(): Promise<void> {
    if (running || stopped) return;
    running = true;
    try {
      while (!stopped) {
        await runDue();
        if (stopped || !retryTimers) break;
        const row = await deps.db.get<{ next: number | null }>(
          'SELECT MIN(next_attempt_at) AS next FROM email_outbox',
        );
        const next = row?.next;
        if (next === undefined || next === null) break;
        const delay = Math.max(0, Number(next) - Date.now());
        if (delay > 0) {
          timer = setTimeout(() => {
            timer = null;
            void pump();
          }, delay);
          timer.unref?.();
          break;
        }
      }
    } catch (error) {
      stopped = true;
      logError({
        msg: 'Email outbox stopped after an error',
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
    } finally {
      running = false;
    }
  }

  return {
    kick() {
      if (stopped) return;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      const task = pump();
      if (deps.onBackground) deps.onBackground(task);
      else void task;
    },
    runDue,
    stop() {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}
