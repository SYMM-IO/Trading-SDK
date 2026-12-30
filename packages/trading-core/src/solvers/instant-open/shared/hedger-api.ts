import { isAxiosError } from "axios";
import type { Config } from "../../../core/config";
import { SymmApiError, SymmError } from "../../../shared/errors/symm-error";
import type { Compute, ReadSolverParameter } from "../../../shared/types/properties";
import { TimelockSolverError, parseTimelockErrorDetails } from "../../../timelock/errors";
import { readSolverErrorEnvelope } from "../../shared/solver-error-envelope";
import {
  postInstantTradeInstantOpen,
  type ApiPostInstantOpenResponse,
  type ApiV2InstantOpenRequest,
} from "../../types/generated/enigma-solver";
import {
  instantRequestForQuoteWithSignatureInstantTradeOpenPost,
  type InstantRFQResponse,
  type InstantOperation as RasaInstantOperation,
} from "../../types/generated/rasa-solver";
import type { InstantOperationPayload } from "./types";

/**
 * Response shape from the hedger's `/instant_trade/instant_open` endpoint.
 *
 * Re-exported from the orval-generated client so consumers can read the raw
 * response without importing the generated module directly.
 */
export type SendInstantOpenReturnType = ApiPostInstantOpenResponse;

/**
 * Parameters for {@link sendInstantOpen}.
 */
export type SendInstantOpenParameters = Compute<
  ReadSolverParameter & {
    /** Pre-signed addMargin + sendQuote payloads (the orval `ApiV2InstantOpenRequest` shape). */
    request: ApiV2InstantOpenRequest;
    /**
     * Time limit for the submit request, in milliseconds. When it passes, the
     * request fails with `SEND_INSTANT_OPEN_FAILED` (status `0`) and the outcome
     * is unknown — see `classifyInstantOpenSubmitError`. @default 30_000
     */
    timeoutMs?: number;
  }
>;

/** Default time limit for an instant-open submit request. */
const DEFAULT_SUBMIT_TIMEOUT_MS = 30_000;
/** Largest delay `setTimeout` honours; axios timers above it fire at once. */
const MAX_SUBMIT_TIMEOUT_MS = 2_147_483_647;

/**
 * Validate a submit time limit and fill the default. Call it before signing so
 * a bad value never costs the trader a signature.
 *
 * @throws {SymmError} `INVALID_TIMEOUT` when `timeoutMs` is not a positive number up to 2147483647.
 * @internal
 */
export function resolveSubmitTimeout(timeoutMs: number | undefined, caller: string): number {
  if (timeoutMs === undefined) return DEFAULT_SUBMIT_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_SUBMIT_TIMEOUT_MS) {
    throw new SymmError(
      "validation",
      "INVALID_TIMEOUT",
      `${caller}: timeoutMs must be a positive number up to ${MAX_SUBMIT_TIMEOUT_MS}.`,
    );
  }
  return timeoutMs;
}

/**
 * Submit a v2 instant open request to the chain's hedger.
 *
 * Wraps the orval-generated `postInstantTradeInstantOpen` with the chain's
 * solver/hedger base URL, a time limit (`timeoutMs`) and SDK error wrapping.
 * Pass a caught error to `classifyInstantOpenSubmitError` to tell a refusal
 * from an unknown outcome.
 *
 * @throws {SymmApiError} when the hedger request fails or times out.
 * @throws {SymmError} `INVALID_TIMEOUT` for a bad `timeoutMs`; when the chain is unsupported.
 */
export async function sendInstantOpen(
  config: Config,
  parameters: SendInstantOpenParameters,
): Promise<SendInstantOpenReturnType> {
  const timeout = resolveSubmitTimeout(parameters.timeoutMs, "sendInstantOpen");
  const solver = config.getSolver({ chainId: parameters.chainId, solverId: parameters.solverId });
  try {
    const response = await postInstantTradeInstantOpen(parameters.request, { baseURL: solver.url, timeout });
    // Business rejections can arrive with HTTP 200; the generated success type
    // does not describe those bodies. Never report acceptance without an id.
    const body = response.data;
    const rejected = readSolverErrorEnvelope(body, "submission");
    const id = body?.temp_quote_id;
    if (rejected || id == null || !/^-?\d+$/.test(String(id)) || BigInt(id) === 0n) {
      const ErrorType =
        parseTimelockErrorDetails(body).knownCode || (body && typeof body === "object" && "error_category" in body)
          ? TimelockSolverError
          : SymmApiError;
      throw new ErrorType({
        code: rejected ? "INSTANT_OPEN_REJECTED" : "INSTANT_OPEN_INVALID_RESPONSE",
        message: rejected
          ? rejected.message || "The solver did not accept the instant-open request."
          : "The solver reply had no temporary id; the outcome is unknown.",
        status: response.status,
        statusText: response.statusText,
        responseData: response.data,
        url: `${solver.url}/instant_trade/instant_open`,
        method: "POST",
      });
    }
    return body;
  } catch (err) {
    if (err instanceof SymmError) throw err;

    if (isAxiosError(err)) {
      const details = parseTimelockErrorDetails(err.response?.data);
      if (details.knownCode || details.errorCategory !== "unknown") {
        const error = SymmApiError.fromAxios(err, { code: "SEND_INSTANT_OPEN_FAILED", baseURL: solver.url });
        throw new TimelockSolverError({ ...error, cause: err });
      }
      throw SymmApiError.fromAxios(err, {
        code: "SEND_INSTANT_OPEN_FAILED",
        baseURL: solver.url,
      });
    }

    throw new SymmError(
      "api",
      "SEND_INSTANT_OPEN_FAILED",
      `Failed to send instant open: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err instanceof Error ? err : undefined },
    );
  }
}

/**
 * Response shape from Rasa's `/instant_trade/open` endpoint — the accepted
 * request-for-quote, echoed back in full.
 */
export type SendRasaInstantOpenReturnType = InstantRFQResponse;

/**
 * Parameters for {@link sendRasaInstantOpen}.
 */
export type SendRasaInstantOpenParameters = Compute<
  ReadSolverParameter & {
    /** The pre-signed `sendQuote` payload. Rasa's flow has no `addMargin` leg. */
    sendQuote: InstantOperationPayload;
    /** Time limit for the submit request, in milliseconds. @default 30_000 */
    timeoutMs?: number;
  }
>;

/**
 * Submit a v2 instant open request to a Rasa hedger.
 *
 * Rasa is cross-margin, so the request carries only `sendQuote` — its
 * `addMargin` field is optional and deliberately omitted.
 *
 * @remarks
 * Rasa's OpenAPI spec declares `SignedOperation` **without** `flexFields` /
 * `maxUses` and with a required `nonce`, which does not match what the service
 * actually accepts — the reference implementation posts the same full payload to
 * both solvers in production. The cast below bridges that stale spec; regenerate
 * the client and drop it once the vendor publishes a corrected schema.
 *
 * @throws {SymmApiError} when the hedger request fails or times out, or
 * `INSTANT_OPEN_INVALID_RESPONSE` when the reply has no integer `temp_quote_id`
 * (the outcome is unknown).
 * @throws {SymmError} `INVALID_TIMEOUT` for a bad `timeoutMs`; when the chain or solver is unsupported.
 */
export async function sendRasaInstantOpen(
  config: Config,
  parameters: SendRasaInstantOpenParameters,
): Promise<SendRasaInstantOpenReturnType> {
  const timeout = resolveSubmitTimeout(parameters.timeoutMs, "sendRasaInstantOpen");
  const solver = config.getSolver({ chainId: parameters.chainId, solverId: parameters.solverId });
  try {
    const response = await instantRequestForQuoteWithSignatureInstantTradeOpenPost(
      { sendQuote: parameters.sendQuote as unknown as RasaInstantOperation },
      { baseURL: solver.url, timeout },
    );
    // The request was sent, so a reply without a usable id must not surface as a
    // plain mapping error: callers would read it as "not sent" and resubmit.
    const body: unknown = response.data;
    const id = body && typeof body === "object" && "temp_quote_id" in body ? body.temp_quote_id : undefined;
    if (id == null || !/^-?\d+$/.test(String(id))) {
      throw new SymmApiError({
        code: "INSTANT_OPEN_INVALID_RESPONSE",
        message: "The solver reply had no temporary id; the outcome is unknown.",
        status: response.status,
        statusText: response.statusText,
        responseData: response.data,
        url: `${solver.url}/instant_trade/open`,
        method: "POST",
      });
    }
    return response.data;
  } catch (err) {
    if (err instanceof SymmError) throw err;

    if (isAxiosError(err)) {
      throw SymmApiError.fromAxios(err, {
        code: "SEND_RASA_INSTANT_OPEN_FAILED",
        baseURL: solver.url,
      });
    }

    throw new SymmError(
      "api",
      "SEND_RASA_INSTANT_OPEN_FAILED",
      `Failed to send Rasa instant open: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err instanceof Error ? err : undefined },
    );
  }
}
