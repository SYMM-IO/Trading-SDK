import { hasListingErrorCode } from "../has-listing-error-code";

/**
 * Whether a failed `claimProfit` call means a claim is already running for this
 * wallet and pool: the listing service answers `409` with `error_code` `52`, for
 * example on a second attempt after a lost response. A wallet has one active claim
 * per pool at a time.
 *
 * Follow the running claim instead of showing a failure: `getClaimSummary` reports
 * its `claimRequestId` and, when it came from Claim All, its `operationId`.
 *
 * Accepts any error carrying the response's `status` and `responseData`: core's
 * `SymmApiError` and React's normalized `SymmioRequestError` both do.
 *
 * @param error - The error a claim call rejected with.
 * @returns `true` only for `409` / `error_code` `52`.
 */
export function isClaimInProgressError(error: unknown): boolean {
  return hasListingErrorCode(error, 409, 52);
}
