import { toDecimal } from "@symmio/utils/decimal";
import { SymmError } from "../../shared/errors/symm-error";
import { isValidSlippage, toExactBoundPrice } from "../../shared/utils/slippage-bounds";
import { PositionType } from "../../symmio-contracts/symmio/types";

/**
 * Default **and** minimum `tolerance` (percent) for `getEstimatedPrice`: the
 * estimate is requested with a price limit at least 50% away from the mark.
 *
 * The solver reads the request price only as a limit — it refuses to answer
 * when the fill would be worse, and otherwise returns the same price however
 * loose the limit is. So a wider limit never changes an estimate; it only stops
 * a refusal. Raise `tolerance` above this to get an answer for a fill further
 * from the mark.
 */
export const ESTIMATED_PRICE_MIN_TOLERANCE = 50;

/** Inputs for {@link toEstimateRequestPrice}. */
interface EstimateRequestPriceParameters {
  /** Current mark price (decimal string). */
  markPrice: string;
  /** Tolerance percent; raised to {@link ESTIMATED_PRICE_MIN_TOLERANCE} when lower or omitted. */
  tolerance?: number;
  /** Position side. */
  positionType: PositionType;
  /** Whether the estimate is for an open or a close. */
  entry: "open" | "close";
}

/**
 * The tolerance an estimate request actually uses: the caller's value raised to
 * {@link ESTIMATED_PRICE_MIN_TOLERANCE}. An unusable value passes through
 * unchanged so it still fails validation — this only folds requests that send
 * the same limit onto one cache key.
 */
export function effectiveEstimateTolerance(tolerance: number | undefined): number {
  if (tolerance === undefined) return ESTIMATED_PRICE_MIN_TOLERANCE;
  if (!Number.isFinite(tolerance) || tolerance < 0) return tolerance;
  return Math.max(ESTIMATED_PRICE_MIN_TOLERANCE, tolerance);
}

/**
 * The price sent to `GET /estimated-price` for `markPrice` + `tolerance`: the
 * mark moved by the effective tolerance in the direction the order trades —
 * above it for a long open or a short close, below it for a short open or a
 * long close (the same side rule as slippage, see `isValidSlippage`). Not
 * rounded to a market precision and never in exponent notation.
 *
 * @throws {SymmError} `INVALID_MARK_PRICE` when `markPrice` is not a positive
 *   decimal; `INVALID_TOLERANCE` when the tolerance is negative, not finite, or
 *   100 or more on a short open / long close.
 */
export function toEstimateRequestPrice(parameters: EstimateRequestPriceParameters): string {
  const { markPrice, positionType, entry } = parameters;
  let mark;
  try {
    mark = toDecimal(markPrice);
  } catch {
    mark = undefined;
  }
  if (mark === undefined || !mark.isFinite() || mark.lte(0)) {
    throw new SymmError(
      "validation",
      "INVALID_MARK_PRICE",
      `Invalid mark price "${markPrice}": expected a positive decimal string.`,
    );
  }

  const order = { positionType, entry };
  const tolerance = parameters.tolerance ?? ESTIMATED_PRICE_MIN_TOLERANCE;
  if (!isValidSlippage(tolerance, order)) {
    const side = positionType === PositionType.SHORT ? "short" : "long";
    const reason =
      Number.isFinite(tolerance) && tolerance >= 0
        ? "its price limit is the mark × (1 − tolerance/100), so tolerance must be below 100"
        : "expected a finite percent of 0 or more, e.g. 80 for 80%";
    throw new SymmError(
      "validation",
      "INVALID_TOLERANCE",
      `Invalid tolerance "${String(tolerance)}" for a ${side} ${entry} estimate: ${reason}.`,
    );
  }

  return toExactBoundPrice({ ...order, reference: markPrice, slippage: effectiveEstimateTolerance(tolerance) });
}
