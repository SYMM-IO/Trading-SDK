/** How often a claim in progress is read again. Payouts settle in seconds to minutes. */
const CLAIM_POLL_MS = 5_000;

/** How often a claim is read again when nothing is expected to change soon. */
const SLOW_CLAIM_POLL_MS = 60_000;

/** How far a claim is from its outcome, for {@link claimPollDelay}. */
export type ClaimPollPhase = "moving" | "delayed" | "settled";

/**
 * How long to wait before reading a claim again, or `false` to stop.
 *
 * - `moving`: every 5 seconds.
 * - `delayed` (manual review by the service's team): every 60 seconds.
 * - `settled`: stop, the outcome no longer changes.
 *
 * A failed read is not a failed claim, so polling goes on after an error, every 60
 * seconds or later when the service sent a longer `Retry-After`. It stops only on
 * a `404` before the first answer: there is no such claim to follow.
 *
 * @param phase - The claim's phase, or `undefined` before the first answer.
 * @param error - The last read's error, if it failed.
 * @returns Milliseconds until the next read, or `false`.
 *
 * @internal
 */
export function claimPollDelay(phase: ClaimPollPhase | undefined, error: unknown): number | false {
  if (phase === "settled") return false;
  if (error) {
    const { status, retryAfterMs } = error as { status?: unknown; retryAfterMs?: unknown };
    if (phase === undefined && status === 404) return false;
    return Math.max(SLOW_CLAIM_POLL_MS, typeof retryAfterMs === "number" ? retryAfterMs : 0);
  }
  if (phase === undefined) return false;
  return phase === "delayed" ? SLOW_CLAIM_POLL_MS : CLAIM_POLL_MS;
}
