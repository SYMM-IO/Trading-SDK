import { isAxiosError, isCancel } from "axios";
import type { Config } from "../../core/config";
import { SymmApiError, SymmError } from "../../shared/errors/symm-error";
import type { Compute, ReadSolverParameter } from "../../shared/types/properties";
import { PositionType } from "../../symmio-contracts/symmio/types";
import { assertSolverKind } from "../assert-solver-kind";
import { readSolverErrorEnvelope } from "../shared/solver-error-envelope";
import { readWithSolverCooldown } from "../shared/solver-read-cooldown";
import { getEstimatedPrice as requestEstimatedPrice } from "../types/generated/enigma-solver";
import { classifyOpenEstimateError } from "./classify-open-estimate-error";
import { toEstimateRequestPrice } from "./estimate-request-price";
import { toEstimatedPrice } from "./to-estimated-price";

/** Whether a price estimate is for **opening** or **closing** a position. */
export type EstimatedPriceEntry = "open" | "close";

/**
 * Parameters for {@link getEstimatedPrice}. Pass `markPrice` (+ optional
 * `tolerance`); the raw `price` form is deprecated.
 */
export type GetEstimatedPriceParameters = Compute<
  ReadSolverParameter & {
    /** Solver market id. */
    symbolId: number;
    /** Order quantity (decimal string). */
    quantity: string;
    /** Long or short. */
    positionType: PositionType;
    /** Whether this estimate is for an open or a close. */
    entry: EstimatedPriceEntry;
    /** Cancels the HTTP request. An explicit TimeoutError deadline makes an open estimate unavailable. */
    signal?: AbortSignal;
  } & (
      | {
          /** Current mark price (decimal string). The SDK builds the solver's price limit from it. */
          markPrice: string;
          /**
           * How far from `markPrice`, in percent, the fill may be before the solver
           * refuses to answer (e.g. `80` = 80%). Default and minimum
           * {@link ESTIMATED_PRICE_MIN_TOLERANCE}; lower values are raised to it. It
           * only decides answer vs refusal — it never changes the returned price.
           * Same side rule as slippage: no upper cap for a long open or short close;
           * below 100 for a short open or long close.
           */
          tolerance?: number;
          price?: never;
        }
      | {
          /**
           * @deprecated Raw solver price limit, sent as-is (no floor, no
           * validation). Pass `markPrice` (+ `tolerance`) instead. Removed in the
           * next major.
           */
          price: string;
          markPrice?: never;
          tolerance?: never;
        }
    )
>;

/**
 * Return type of {@link getEstimatedPrice}.
 */
export interface GetEstimatedPriceReturnType {
  /** Shadow-inclusive execution price (decimal string); `"0"` when the solver omits it. Use for all trading calculations. */
  estimatedPrice: string;
  /** Execution price without shadow, when supplied by the solver. Diagnostic only; never a trading-price fallback. */
  estimatedPriceWithoutShadow?: string;
  /**
   * Execution price without the solver's temporary movement adjustment, when supplied by the
   * solver. Equal to `estimatedPrice` while no adjustment applies. Diagnostic only; never a
   * trading-price fallback.
   */
  estimatedPriceWithoutMovementAdjustment?: string;
}

/** Solver wire value for a position side (`"long"` / `"short"`). */
function positionTypeToWire(positionType: PositionType): string {
  return positionType === PositionType.SHORT ? "short" : "long";
}

function openEstimateAbortError(signal?: AbortSignal, cause?: unknown): SymmError {
  if (signal?.aborted && signal.reason?.name === "TimeoutError") {
    return new SymmError("api", "OPEN_ESTIMATE_UNAVAILABLE", "The open estimate deadline elapsed.", {
      cause: signal.reason,
    });
  }
  return new SymmError("api", "ESTIMATED_PRICE_CANCELLED", "Price estimate cancelled.", { cause });
}

/**
 * Ask the solver what price an open or close would actually fill at — a
 * read-only simulation of the trade (`GET /estimated-price`; nothing is
 * submitted). Pass the order `quantity`, the side, whether it's an open or
 * close, and the current `markPrice`; the solver returns the price it would
 * fill at, from which the UI derives price impact (see
 * {@link calculatePriceImpact}) and — for a close — an estimated PnL.
 *
 * The solver reads the request price only as a limit: it refuses to answer
 * when the fill would be worse, and otherwise returns the same price however
 * loose the limit is. The SDK therefore builds that limit itself — `markPrice`
 * moved by `tolerance` percent (default and minimum
 * {@link ESTIMATED_PRICE_MIN_TOLERANCE}) above the mark for a long open or
 * short close, below it for a short open or long close. Raise `tolerance` to get
 * an answer for a fill further from the mark; a lower value is raised to 50,
 * which can only turn a refusal into an answer. To check a fill against the
 * user's own slippage, compare the returned price with the mark
 * ({@link calculatePriceImpact}).
 *
 * @param config - The SDK config.
 * @param parameters - Market, quantity, side, entry (open/close), and `markPrice` (+ `tolerance`).
 * @returns The estimated execution price.
 * Open requests distinguish technical unavailability (`OPEN_ESTIMATE_UNAVAILABLE`)
 * from solver refusals (`OPEN_ESTIMATE_REJECTED`), including HTTP 200 error
 * envelopes. Requests wait by default. A caller-supplied timeout signal reports
 * unavailability when it expires. Other cancellations report `ESTIMATED_PRICE_CANCELLED`.
 *
 * @throws {SymmApiError} when the solver request fails or refuses an open estimate.
 * @throws {SymmError} when the chain is unsupported, an open estimate is
 *   cancelled, `markPrice` is not a positive decimal (`INVALID_MARK_PRICE`), or
 *   `tolerance` is not valid for the side (`INVALID_TOLERANCE`).
 *
 * @example
 * ```ts
 * const { estimatedPrice } = await getEstimatedPrice(config, {
 *   symbolId: 1,
 *   quantity: "1000",
 *   positionType: PositionType.LONG,
 *   entry: "open",
 *   markPrice, // the live mark — the SDK builds the solver's price limit
 *   tolerance: 80, // optional; default and minimum 50
 * });
 * ```
 */
export async function getEstimatedPrice(
  config: Config,
  parameters: GetEstimatedPriceParameters,
): Promise<GetEstimatedPriceReturnType> {
  const solver = config.getSolver({ chainId: parameters.chainId, solverId: parameters.solverId });
  assertSolverKind(solver, "enigma", "getEstimatedPrice");

  // Build (and validate) the solver's price limit before any network work.
  const price =
    parameters.markPrice !== undefined
      ? toEstimateRequestPrice({
          markPrice: parameters.markPrice,
          tolerance: parameters.tolerance,
          positionType: parameters.positionType,
          entry: parameters.entry,
        })
      : parameters.price;

  if (parameters.entry === "open" && parameters.signal?.aborted) throw openEstimateAbortError(parameters.signal);
  return readWithSolverCooldown(config, `${solver.url}/estimated-price`, {
    code: parameters.entry === "open" ? "OPEN_ESTIMATE_UNAVAILABLE" : "FETCH_ESTIMATED_PRICE_FAILED",
    read: () => fetchEstimatedPrice(solver.url, parameters, price),
  });
}

async function fetchEstimatedPrice(
  baseURL: string,
  parameters: GetEstimatedPriceParameters,
  price: string,
): Promise<GetEstimatedPriceReturnType> {
  const isOpen = parameters.entry === "open";
  const signal = parameters.signal;
  try {
    const response = await requestEstimatedPrice(
      {
        symbol_id: parameters.symbolId,
        quantity: parameters.quantity,
        position_type: positionTypeToWire(parameters.positionType),
        entry: parameters.entry,
        price,
      },
      { baseURL, signal },
    );

    if (isOpen && signal?.aborted) throw openEstimateAbortError(signal);

    const envelope = isOpen ? readSolverErrorEnvelope(response.data, "estimate") : undefined;
    if (envelope) {
      const code = classifyOpenEstimateError(response.status ?? 200, envelope);
      throw new SymmApiError({
        code,
        message:
          code === "OPEN_ESTIMATE_UNAVAILABLE"
            ? "The solver could not provide an open estimate."
            : "The solver refused the open estimate.",
        status: response.status ?? 200,
        statusText: response.statusText ?? "OK",
        responseData: response.data,
        url: `${baseURL}/estimated-price`,
        method: "GET",
      });
    }
    return toEstimatedPrice(isOpen && (!response.data || typeof response.data !== "object") ? {} : response.data);
  } catch (err) {
    if (err instanceof SymmError) throw err;
    if (isOpen && (isCancel(err) || (isAxiosError(err) && err.code === "ERR_CANCELED") || signal?.aborted)) {
      throw openEstimateAbortError(signal, err);
    }
    if (isAxiosError(err)) {
      const code = isOpen
        ? classifyOpenEstimateError(
            err.response?.status ?? 0,
            readSolverErrorEnvelope(err.response?.data, "estimate"),
            err.code,
          )
        : "FETCH_ESTIMATED_PRICE_FAILED";
      throw SymmApiError.fromAxios(err, { code, baseURL });
    }
    throw new SymmError(
      "api",
      "FETCH_ESTIMATED_PRICE_FAILED",
      `Failed to fetch estimated price: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err instanceof Error ? err : undefined },
    );
  }
}
