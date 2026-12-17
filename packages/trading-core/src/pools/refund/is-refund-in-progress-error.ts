/**
 * Whether a failed {@link refundMarket} call means the wallet's refund is already in
 * progress: the listing service answers `409` with `error_code` `54`, for example on a
 * retry after a lost response. Treat it like an accepted request: the deposits are
 * `refunding` and the outcome arrives the same way.
 *
 * Accepts any error carrying the response's `status` and `responseData`: core's
 * `SymmApiError` and React's normalized `SymmioRequestError` both do.
 *
 * @param error - The error a refund call rejected with.
 * @returns `true` only for `409` / `error_code` `54`.
 */
export function isRefundInProgressError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { status, responseData } = error as { status?: unknown; responseData?: unknown };
  return (
    status === 409 &&
    typeof responseData === "object" &&
    responseData !== null &&
    (responseData as { error_code?: unknown }).error_code === 54
  );
}
