import type { SymmioRequestError } from "@symmio/trading-react";
import { useRef } from "react";

/**
 * The idempotency key of the claim the user is confirming.
 *
 * `keyFor` returns the same key for the same values, so pressing Claim again after a
 * timeout or a server error repeats the first request instead of starting a second
 * payout. Another account, amount or fee is another confirmation and gets a new key. So
 * does the next claim once the service has answered this one: call `settle` with the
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
    /** `null` for an accepted claim. Without a 4xx answer the outcome is unknown, so the key is kept. */
    settle(error: SymmioRequestError | null): void {
      const status = error?.status;
      if (error === null || (status !== undefined && status >= 400 && status < 500)) attempt.current = null;
    },
  };
}
