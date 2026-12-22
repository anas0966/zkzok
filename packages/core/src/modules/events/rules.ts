/**
 * Pure rules of the event outbox (P4-02a, ADR-0028): what an event kind looks like, how big
 * a payload may be, and when a failed delivery is tried again.
 * @module events
 */

/**
 * An event's kind: a lower-case area, a dot, and a camel-case name (`order.created`,
 * `order.paymentConfirmed`); at most 64 characters. The same rule is in `record_outbox_event`.
 */
const OUTBOX_EVENT_KIND = /^[a-z][a-zA-Z]*(\.[a-z][a-zA-Z]*)+$/u;

/** Longest event kind. */
export const OUTBOX_KIND_MAX_LENGTH = 64;

/** Largest payload, in bytes of its JSON: ids and small facts only, never personal data. */
export const OUTBOX_PAYLOAD_MAX_BYTES = 8192;

/** Hours after the event when a delivery that keeps failing is given up (ADR-0028). */
export const OUTBOX_GIVE_UP_HOURS = 48;

/** Waits after the 1st, 2nd… failed attempt, in seconds; the last repeats. */
const RETRY_DELAYS_SECONDS = [30, 120, 600, 1800, 3600] as const;

/**
 * Tells whether a text is a valid event kind.
 *
 * @param kind - The text.
 * @returns Whether it is.
 */
export function isOutboxEventKind(kind: string): boolean {
  return kind.length <= OUTBOX_KIND_MAX_LENGTH && OUTBOX_EVENT_KIND.test(kind);
}

/**
 * Works out when a failed delivery is tried again: 30 seconds after the first failure, then
 * longer, up to every hour; never once 48 hours have passed since the event.
 *
 * @param attempts - How many attempts were made, the failed one included (1 or more).
 * @param eventCreatedAt - When the event was written.
 * @param now - The current time.
 * @returns The next attempt's time, or `null` to give up.
 */
export function calculateOutboxRetryAt(
  attempts: number,
  eventCreatedAt: Date,
  now: Date,
): Date | null {
  const delay =
    RETRY_DELAYS_SECONDS[Math.max(0, attempts - 1)] ?? RETRY_DELAYS_SECONDS.at(-1) ?? 3600;
  const next = new Date(now.getTime() + delay * 1000);
  const deadline = eventCreatedAt.getTime() + OUTBOX_GIVE_UP_HOURS * 3_600_000;
  return next.getTime() > deadline ? null : next;
}
