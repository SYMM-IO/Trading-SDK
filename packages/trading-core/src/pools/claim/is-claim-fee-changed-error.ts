import { hasListingErrorCode } from "../has-listing-error-code";

/**
 * Whether a failed `claimProfit` or `claimAllProfits` call means the claim fee is not
 * the one the user confirmed: the listing service answers `409` with `error_code`
 * `64` when `expectedFee` is missing or out of date. Nothing was claimed.
 *
 * Read the fee again, show it, and let the user confirm before a new attempt with a
 * **new** `idempotencyKey`. Do not retry with the new fee on your own.
 *
 * Accepts any error carrying the response's `status` and `responseData`: core's
 * `SymmApiError` and React's normalized `SymmioRequestError` both do.
 *
 * @param error - The error a claim call rejected with.
 * @returns `true` only for `409` / `error_code` `64`.
 *
 * @example
 * ```ts
 * if (isClaimFeeChangedError(error)) {
 *   const { claimFeeUsdc } = await getClaimSummary(config, { accessToken });
 *   askToConfirm(claimFeeUsdc);
 * }
 * ```
 */
export function isClaimFeeChangedError(error: unknown): boolean {
  return hasListingErrorCode(error, 409, 64);
}
