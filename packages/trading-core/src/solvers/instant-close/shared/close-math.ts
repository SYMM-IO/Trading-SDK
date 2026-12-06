import { RoundingMode, toDecimal } from "@symmio/utils/decimal";
import { isValidSlippage, toBoundPrice } from "../../../shared/utils/slippage-bounds";
import type { PositionType } from "./types";

/**
 * Parameters for {@link calculateClosePrice}.
 */
export interface CalculateClosePriceParameters {
  /** Current mark price as decimal string. */
  markPrice: string;
  /** Slippage percent (e.g. `5` for 5%). */
  slippage: number;
  /** Side of the position being closed (LONG = selling, SHORT = buying). */
  positionType: PositionType;
  /** Price precision (decimals). */
  pricePrecision: number;
}

/**
 * Compute the slippage-adjusted close price for a MARKET close.
 *
 * - **LONG close** = selling. Worst fill is a *lower* price, so the user
 *   accepts `markPrice × (1 − s)`.
 * - **SHORT close** = buying. Worst fill is a *higher* price, so the user
 *   accepts `markPrice × (1 + s)`.
 *
 * Result is rounded *down* to `pricePrecision` (matches the open-side
 * `calculateTradeParams` rounding so the contract-side encoding never sees a
 * value with too many fractional digits).
 *
 * A SHORT close accepts any slippage ≥ 0. A LONG close needs it below 100: at
 * 100% its price limit is zero, which the contract would accept as "sell at any
 * price". A valid slippage can still put a LONG close floor below one price
 * tick — mark `0.08` at 99.99% is `0.000008` — and that floor signs one tick
 * (`0.0001` at 4 decimals) instead of 0, so the price stays above zero while
 * the mark is at least one tick.
 *
 * @returns Close price as a decimal string, or `null` when `markPrice` is
 *   zero/NaN, `slippage` is not a valid close limit for the side (see
 *   `isValidSlippage`), or the mark is below one price tick, so the price would
 *   round to 0 at `pricePrecision`.
 */
export function calculateClosePrice(parameters: CalculateClosePriceParameters): string | null {
  const markPriceDec = toDecimal(parameters.markPrice);
  if (markPriceDec.isZero() || markPriceDec.isNaN()) return null;

  // LONG close → sell at lower; SHORT close → buy at higher.
  const order = { positionType: parameters.positionType, entry: "close" } as const;
  if (!isValidSlippage(parameters.slippage, order)) return null;
  const closePrice = toBoundPrice({
    ...order,
    reference: parameters.markPrice,
    slippage: parameters.slippage,
    pricePrecision: parameters.pricePrecision,
  });
  return toDecimal(closePrice).gt(0) ? closePrice : null;
}

/**
 * Parameters for {@link clampClosePrecision}.
 */
export interface ClampClosePrecisionParameters {
  /** Quantity to close as decimal string. */
  quantityToClose: string;
  /** Quantity precision (decimals). */
  quantityPrecision: number;
}

/**
 * Trim a user-entered close quantity to the market's `quantityPrecision`,
 * rounded down so the on-chain encoding stays within the allowed digits.
 *
 * @returns Quantity as a decimal string, or `null` when the input is invalid.
 */
export function clampClosePrecision(parameters: ClampClosePrecisionParameters): string | null {
  const quantityDec = toDecimal(parameters.quantityToClose);
  if (quantityDec.isNaN() || quantityDec.lte(0)) return null;
  return quantityDec.toFixed(parameters.quantityPrecision, RoundingMode.ROUND_DOWN);
}
