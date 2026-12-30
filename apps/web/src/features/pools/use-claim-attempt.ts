import type { SymmioRequestError } from "@symmio/trading-react";
import { useRef } from "react";

/** Answers that say nothing about the claim itself: signed out, timed out, too many requests. */
const UNDECIDED_STATUSES = new Set([401, 408, 429]);

/** Whether no usable answer came back. The service may have accepted the claim all the same. */
export function isClaimUnanswered(error: Pick<SymmioRequestError, "status">): boolean {
  const status = error.status ?? 0;
  return status === 0 || status === 408 || status >= 500;
}

/** Whether the service accepted (`null`) or refused the claim, so that it need not be sent again. */
export function isClaimDecided(error: Pick<SymmioRequestError, "status"> | null): boolean {
  const status = error?.status ?? 0;
  return error === null || (status >= 400 && status < 500 && !UNDECIDED_STATUSES.has(status));
}

/**
 * The idempotency key of the claim the user is confirming.
 *
 * `keyFor` returns the same key for the same values, so pressing Claim again after a
 * timeout or a server error repeats the first request instead of starting a second
 * payout. Another account, amount or fee is another confirmation and gets a new key. So
 * does the next claim once the service has decided this one: call `settle` with the
 * outcome.
 */
export function useClaimAttempt() {
  const attempt = useRef<{ values: string; key: string } | null>(null);

  return {
    keyFor(...values: (string | number | bigint)[]): string {
      const confirmed = values.join(":");
      if (attempt.current?.values !== confirmed) {
        attempt.current = { values: confirmed, key: crypto.randomUUID() };
      }
      return attempt.current.key;
    },
    /**
     * `null` for an accepted claim. The key is kept unless the service decided: an earlier
     * request with it may have been accepted, even when this one hit a rate limit.
     */
    settle(error: SymmioRequestError | null): void {
      if (isClaimDecided(error)) attempt.current = null;
    },
  };
}
