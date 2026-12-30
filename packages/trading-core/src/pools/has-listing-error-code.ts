/**
 * Whether a failed listing request carries this HTTP status and service `error_code`.
 *
 * Accepts any error with the response's `status` and `responseData`: core's
 * `SymmApiError` and React's normalized `SymmioRequestError` both do. The service
 * reuses one status for several meanings (a `409` alone does not say which), so
 * both have to match.
 *
 * @param error - The error a listing call rejected with.
 * @param status - The expected HTTP status.
 * @param code - The expected numeric `error_code` of the response body.
 * @returns `true` only when both match.
 *
 * @internal
 */
export function hasListingErrorCode(error: unknown, status: number, code: number): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { status: actual, responseData } = error as { status?: unknown; responseData?: unknown };
  return (
    actual === status &&
    typeof responseData === "object" &&
    responseData !== null &&
    (responseData as { error_code?: unknown }).error_code === code
  );
}
