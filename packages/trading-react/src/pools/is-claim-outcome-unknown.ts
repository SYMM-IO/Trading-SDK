import type { SymmioRequestError } from "../errors/symmio-request-error";

/**
 * Whether a failed claim request may have been accepted all the same: no answer came back,
 * or the service failed while handling it. The rewards may be reserved already.
 *
 * @internal
 */
export function isClaimOutcomeUnknown(error: SymmioRequestError): boolean {
  const status = error.status ?? 0;
  return status === 0 || status === 408 || status >= 500;
}
