import { toCheckedBoundPrice } from "../shared/utils/slippage-bounds";
import { PositionType } from "../symmio-contracts/symmio/types";

/**
 * Default slippage percent applied when deriving the conditional order's
 * "opened" price for lowcap markets. The handler quotes against a very wide
 * tolerance — 90 percent — so the SDK mirrors that as the default unless the
 * caller overrides it.
 */
export const DEFAULT_TPSL_SLIPPAGE_LOWCAPS = 90;

/**
 * Shift a trigger price by `slippage` percent in the direction the conditional
 * order would fill at. Used to derive the `price` field on each
 * {@link TpSlConditionalOrderLeg}. A TP/SL leg closes the position, so it
 * follows the close limits:
 *
 * - `SHORT` (buys back): shifts up by `1 + slippage/100` — any slippage ≥ 0.
 * - `LONG` (sells): shifts down by `1 − slippage/100` — slippage below 100.
 *
 * The result is rounded down to `pricePrecision` decimals, whatever the host
 * app's global Decimal settings. A `LONG` leg that falls below one price tick
 * signs one tick instead of 0 — trigger `0.000008` at 90% with 6 decimals is
 * `0.000001` — as long as the trigger is at least one tick.
 *
 * @throws {SymmError} `INVALID_SLIPPAGE` when the slippage is not a valid close
 *   limit for the side; `PRICE_ROUNDS_TO_ZERO` when the trigger is below one
 *   price tick, so the price rounds to 0 at `pricePrecision`.
 *
 * @example
 * ```ts
 * priceSlippageCalculation("100", 90, PositionType.LONG, 4); // "10.0000"
 * ```
 */
export function priceSlippageCalculation(
  price: string,
  slippage: number,
  positionType: PositionType,
  pricePrecision: number,
): string {
  return toCheckedBoundPrice({
    reference: price,
    slippage,
    positionType,
    entry: "close",
    pricePrecision,
    label: `${positionType === PositionType.SHORT ? "short" : "long"} TP/SL leg`,
  });
}
