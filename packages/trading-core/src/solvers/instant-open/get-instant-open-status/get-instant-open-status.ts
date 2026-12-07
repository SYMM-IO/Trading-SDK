import { isAxiosError } from "axios";
import type { Config } from "../../../core/config";
import { SymmApiError, SymmError } from "../../../shared/errors/symm-error";
import { getTempQuoteStatusTempQuoteId } from "../../types/generated/enigma-solver";
import type { GetInstantOpenQuoteIdParameters } from "../get-instant-open-quote-id";

/** Temporary quote ID, chain, solver and base URL for {@link getInstantOpenStatus}. */
export type GetInstantOpenStatusParameters = GetInstantOpenQuoteIdParameters;

/** Current solver-reported state; an unrecognized or missing state is `unknown`. */
export type GetInstantOpenStatusReturnType = "pending" | "completed" | "failed" | "cancelled" | "expired" | "unknown";

/**
 * Read the Enigma solver's current instant-open request state. A later chain
 * recovery can change a previously failed request to completed.
 *
 * @param config - SDK configuration.
 * @param parameters - Temporary quote ID and optional solver, chain and base URL.
 * @returns The normalized state observed in the response.
 * @throws {SymmApiError} when the solver request fails.
 * @example
 * const state = await getInstantOpenStatus(config, { tempQuoteId: -1001 });
 */
export async function getInstantOpenStatus(
  config: Config,
  parameters: GetInstantOpenStatusParameters,
): Promise<GetInstantOpenStatusReturnType> {
  const solver = config.getSolver({ chainId: parameters.chainId, solverId: parameters.solverId });
  if (solver.id !== "enigma")
    throw new SymmError("config", "INSTANT_OPEN_STATUS_UNSUPPORTED", "Instant-open status requires the Enigma solver.");
  const baseURL = parameters.baseUrl ?? solver.url;
  try {
    const { data } = await getTempQuoteStatusTempQuoteId(parameters.tempQuoteId, { baseURL });
    const state = typeof data?.state === "string" ? data.state.toLowerCase() : undefined;
    switch (state) {
      case "pending":
      case "completed":
      case "failed":
      case "cancelled":
      case "expired":
        return state;
      case "canceled":
        return "cancelled";
      default:
        return "unknown";
    }
  } catch (error) {
    if (isAxiosError(error)) throw SymmApiError.fromAxios(error, { code: "GET_INSTANT_OPEN_STATUS_FAILED", baseURL });
    throw new SymmError("api", "GET_INSTANT_OPEN_STATUS_FAILED", "Failed to fetch instant-open status.", {
      cause: error instanceof Error ? error : undefined,
    });
  }
}
