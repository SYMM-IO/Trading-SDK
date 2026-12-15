import { SymmApiError, SymmError } from "../../../shared/errors/symm-error";
import { parseTimelockErrorDetails } from "../../../timelock/errors";

/**
 * What a failed instant-open submit means for the order.
 *
 * - `"notSent"` — the error happened before the request left the app
 *   (validation, signing, a `beforeSubmit` guard). No order exists.
 * - `"rejected"` — the solver clearly refused the request. No order exists.
 * - `"unknown"` — the request may have reached the solver: no reply, a
 *   timeout, a server error, or a reply without a temporary id. The order may
 *   exist. Never resubmit; look it up with `findInstantOpenByUuid`.
 */
export type InstantOpenSubmitOutcome = "notSent" | "rejected" | "unknown";

/** Error codes the submit helpers throw once the request was sent. */
const SUBMIT_ERROR_CODES = new Set([
  "SEND_INSTANT_OPEN_FAILED",
  "SEND_RASA_INSTANT_OPEN_FAILED",
  "INSTANT_OPEN_REJECTED",
  "INSTANT_OPEN_INVALID_RESPONSE",
]);
/** Paths of the two solvers' submit endpoints. */
const SUBMIT_PATHS = ["/instant_trade/instant_open", "/instant_trade/open"];
/** HTTP statuses that mean the solver refused the request. */
const REJECTED_STATUSES = new Set([400, 401, 403, 422, 429]);
/** Solver error categories that mean the outcome is not known. */
const AMBIGUOUS_CATEGORIES = new Set(["timeout", "internal", "unavailable"]);
/** Solver error categories that mean a business refusal. */
const REFUSAL_CATEGORIES = new Set(["validation", "authentication", "authorization", "account_state", "rate_limit"]);
/** HTTP 408 (request timeout): the server may still process the request. */
const REQUEST_TIMEOUT_STATUS = 408;
/** Solver code for an explicitly ambiguous or duplicate admission. */
const AMBIGUOUS_SOLVER_CODE = 3117;

/**
 * Classify an error thrown by `instantOpen`, `instantOpenAuto`,
 * `submitPreparedInstantOpen`, `sendInstantOpen` or `sendRasaInstantOpen`.
 *
 * Only a clear refusal is `"rejected"`: HTTP 400/401/403/422/429, a solver
 * code in the 3000–3999 range, or a coded refusal in the validation,
 * authentication, authorization, account-state or rate-limit category. A
 * solver category of timeout/internal/unavailable, solver code 3117, HTTP 408
 * or any HTTP 5xx is `"unknown"` even when another rule matches. Any other failure of a sent
 * request is `"unknown"`. An error from before the request was sent is
 * `"notSent"`. A wrapped error (for example a React hook's
 * `SymmioRequestError`) is classified by the SDK error in its `cause` chain.
 *
 * Pure: no request, no state.
 *
 * @param caught - The value caught from a submit call (an SDK error, or one that wraps it).
 * @returns `"notSent"`, `"rejected"` or `"unknown"`.
 *
 * @example
 * ```ts
 * try {
 *   await instantOpen(config, { ...params, uuid, deadline });
 * } catch (error) {
 *   if (classifyInstantOpenSubmitError(error) === "unknown") {
 *     // Keep the order "confirming" and look it up by uuid; never resubmit.
 *     await findInstantOpenByUuid(config, { partyA: params.subAccountAddress, uuid });
 *   }
 * }
 * ```
 */
export function classifyInstantOpenSubmitError(caught: unknown): InstantOpenSubmitOutcome {
  const error = findSymmError(caught);
  if (!isSubmitError(error)) return "notSent";
  if (!(error instanceof SymmApiError)) return "unknown";

  const details = parseTimelockErrorDetails(error.responseData);
  if (details.code === AMBIGUOUS_SOLVER_CODE || AMBIGUOUS_CATEGORIES.has(details.errorCategory)) return "unknown";
  // A server error or request timeout never proves a refusal, whatever code its body carries.
  if (error.status >= 500 || error.status === REQUEST_TIMEOUT_STATUS) return "unknown";

  const businessRefusal = details.code !== null && details.code > 0 && REFUSAL_CATEGORIES.has(details.errorCategory);
  const solverRefusalCode = details.code !== null && details.code >= 3000 && details.code < 4000;
  return REJECTED_STATUSES.has(error.status) || businessRefusal || solverRefusalCode ? "rejected" : "unknown";
}

/** How many `cause` links to follow when looking for the SDK error. */
const MAX_CAUSE_DEPTH = 5;

/** The first `SymmError` in the `cause` chain, starting with `caught` itself. */
function findSymmError(caught: unknown): SymmError | undefined {
  let current = caught;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH && current instanceof Error; depth++) {
    if (current instanceof SymmError) return current;
    current = current.cause;
  }
  return undefined;
}

/** True when the error comes from the submit request itself, not from an earlier step. */
function isSubmitError(error: SymmError | undefined): error is SymmError {
  if (!error) return false;
  if (SUBMIT_ERROR_CODES.has(error.code)) return true;
  // A solver error envelope replaces the code with the solver's own, so fall back to the request.
  return (
    error instanceof SymmApiError &&
    error.method.toUpperCase() === "POST" &&
    SUBMIT_PATHS.some((path) => error.url.split("?")[0]!.endsWith(path))
  );
}
