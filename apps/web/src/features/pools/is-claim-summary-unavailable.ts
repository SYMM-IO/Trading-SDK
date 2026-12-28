import type { SymmioRequestError } from "@symmio/trading-react";

/**
 * Whether a failed claim summary read means the deployment has no summary, and so no Claim All.
 *
 * Such a deployment reads the path `claim/summary` as a claim with the id `summary` and answers a
 * signed-in caller `422`. A `404` is a deployment without claims at all.
 */
export function isClaimSummaryUnavailable(error: Pick<SymmioRequestError, "status"> | null): boolean {
  return error?.status === 404 || error?.status === 422;
}
