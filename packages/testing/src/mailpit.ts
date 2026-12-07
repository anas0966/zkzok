/**
 * Reads emails the local services sent, from Mailpit's API (compose.yaml, port 8025).
 * @module testing
 */

/** Mailpit's API on this machine. */
const MAILPIT_API = 'http://127.0.0.1:8025/api/v1';

/** An email as the tests need it. */
export interface CapturedEmail {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

/** Options of `waitForEmail`. */
export interface WaitForEmailOptions {
  /** How many emails to that address must exist; the newest is returned (default 1). */
  readonly count?: number;
  /** Give up after this many milliseconds (default 15 s). */
  readonly timeoutMs?: number;
}

/**
 * Waits until Mailpit holds an email to `to`, then returns the newest one.
 *
 * @param to - The recipient address.
 * @param options - How many emails to wait for, and for how long.
 * @returns Subject, text and HTML of the newest email to that address.
 * @throws Error when no such email arrives in time.
 */
export async function waitForEmail(
  to: string,
  { count = 1, timeoutMs = 15_000 }: WaitForEmailOptions = {},
): Promise<CapturedEmail> {
  const deadline = Date.now() + timeoutMs;
  const query = encodeURIComponent(`to:"${to}"`);
  while (Date.now() < deadline) {
    const response = await fetch(`${MAILPIT_API}/search?query=${query}&limit=50`);
    const { messages } = (await response.json()) as { messages: { ID: string }[] };
    const newest = messages[0];
    if (newest && messages.length >= count) {
      const message = await fetch(`${MAILPIT_API}/message/${newest.ID}`);
      const { Subject, Text, HTML } = (await message.json()) as Record<string, string>;
      return { subject: Subject ?? '', text: Text ?? '', html: HTML ?? '' };
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`no email #${String(count)} to ${to} within ${String(timeoutMs)} ms`);
}
