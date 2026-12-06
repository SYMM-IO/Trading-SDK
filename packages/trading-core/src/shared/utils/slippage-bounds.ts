import { RoundingMode, toDecimal } from "@symmio/utils/decimal";
import { PositionType } from "../../symmio-contracts/symmio/types";
import { SymmError } from "../errors/symm-error";

/**
 * Parameters for {@link isValidSlippage}.
 */
export interface IsValidSlippageParameters {
  /** Side of the position the order opens or closes. */
  positionType: PositionType;
  /** Whether the order opens or closes the position. A TP/SL leg is a close. */
  entry: "open" | "close";
}

/**
 * Parameters for {@link toBoundPrice} and {@link toCheckedBoundPrice}.
 */
export interface BoundPriceParameters extends IsValidSlippageParameters {
  /**
   * Price the slippage moves (decimal string): the mark for a market open or
   * close, the trigger for a TP/SL leg, the limit price for a limit order.
   */
  reference: string;
  /** Slippage percent (`5` = 5%). */
  slippage: number;
  /** Market price precision — decimals the signed price keeps. */
  pricePrecision: number;
  /** What the price is for, in error messages. Defaults to the order, e.g. `"long close"`. */
  label?: string;
}

/**
 * Whether the order buys, so its price limit sits above the reference: a long
 * open or a short close (a short's TP/SL leg included). An order that sells —
 * a short open or a long close — has its limit below the reference.
 */
function isBuySideLimit({ positionType, entry }: IsValidSlippageParameters): boolean {
  return (positionType === PositionType.LONG) === (entry === "open");
}

/** The order named in error messages: the caller's label, else e.g. `"long close"`. */
function describeOrder(parameters: IsValidSlippageParameters & { label?: string }): string {
  return parameters.label ?? `${parameters.positionType === PositionType.SHORT ? "short" : "long"} ${parameters.entry}`;
}

/**
 * Whether `slippage` (percent, e.g. `5` for 5%) is a usable price limit for an
 * order.
 *
 * An order that buys — a long open, a short close, a short's TP/SL leg — limits
 * the price to `reference × (1 + slippage/100)`, which stays positive for any
 * value, so any finite slippage ≥ 0 is valid. An order that sells — a short
 * open, a long close, a long's TP/SL leg — limits it to
 * `reference × (1 − slippage/100)`, which reaches zero at 100, so its slippage
 * must also stay below 100.
 *
 * Checks the percent only. It cannot see the price or the market's price
 * precision, so the SDK checks the final rounded price again before signing and
 * rejects one that is not above zero (`PRICE_ROUNDS_TO_ZERO`).
 *
 * @param slippage - Slippage percent (`5` = 5%).
 * @param parameters - The position side, and whether the order opens or closes it.
 * @returns `true` when the slippage forms a valid price limit for that order.
 *
 * @example
 * ```ts
 * isValidSlippage(150, { positionType: PositionType.LONG, entry: "open" }); // true
 * isValidSlippage(150, { positionType: PositionType.SHORT, entry: "open" }); // false
 * isValidSlippage(100, { positionType: PositionType.LONG, entry: "close" }); // false
 * ```
 */
export function isValidSlippage(slippage: number, parameters: IsValidSlippageParameters): boolean {
  if (typeof slippage !== "number" || !Number.isFinite(slippage) || slippage < 0) return false;
  return isBuySideLimit(parameters) || slippage < 100;
}

/**
 * Throw unless {@link isValidSlippage} accepts `slippage` for this order.
 *
 * @throws {SymmError} `INVALID_SLIPPAGE` (validation).
 */
export function assertValidSlippage(
  slippage: number,
  parameters: IsValidSlippageParameters & { label?: string },
): void {
  if (isValidSlippage(slippage, parameters)) return;
  const order = describeOrder(parameters);
  const reason =
    typeof slippage === "number" && Number.isFinite(slippage) && slippage >= 0
      ? `its price limit is the reference × (1 − slippage/100), so slippage must be below 100`
      : "expected a finite percent of 0 or more, e.g. 1 for 1%";
  throw new SymmError(
    "validation",
    "INVALID_SLIPPAGE",
    `Invalid slippage "${String(slippage)}" for a ${order}: ${reason}.`,
  );
}

/** The price limit before rounding: `reference × (1 ± slippage/100)`. */
function toUnroundedBoundPrice(parameters: Omit<BoundPriceParameters, "pricePrecision">) {
  const shift = toDecimal(parameters.slippage).div(100);
  const factor = isBuySideLimit(parameters) ? toDecimal(1).plus(shift) : toDecimal(1).minus(shift);
  return toDecimal(parameters.reference).times(factor);
}

/**
 * The price limit `reference × (1 ± slippage/100)` without rounding to a market
 * precision, as a plain decimal string (never exponent notation, even for a
 * tiny price). For a limit that only gates a read, such as the estimate request.
 *
 * Does not validate.
 */
export function toExactBoundPrice(parameters: Omit<BoundPriceParameters, "pricePrecision">): string {
  return toUnroundedBoundPrice(parameters).toFixed();
}

/**
 * The signed price limit for an order: `reference` moved by `slippage` percent
 * — up for an order that buys, down for one that sells — and rounded down to
 * `pricePrecision`. Open, close and TP/SL prices all come from here, so the
 * price that is checked is the price that is signed.
 *
 * A sell-side limit that is above 0 but below one price tick becomes one tick
 * instead of 0, as long as the reference itself is at least one tick: `0.08`
 * at 99.99% is `0.000008`, which signs `0.0001` at 4 decimals. One tick is the
 * lowest price the market can show, so every fill on its price grid still
 * qualifies, while a 0 floor — "sell at any price" — is never produced. A
 * reference below one tick still gives 0, on either side.
 *
 * Does not validate; {@link toCheckedBoundPrice} does.
 */
export function toBoundPrice(parameters: BoundPriceParameters): string {
  const exact = toUnroundedBoundPrice(parameters);
  const rounded = exact.toFixed(parameters.pricePrecision, RoundingMode.ROUND_DOWN);
  if (isBuySideLimit(parameters) || toDecimal(rounded).gt(0) || !exact.gt(0)) return rounded;

  const tick = toDecimal(10).pow(-parameters.pricePrecision);
  return toDecimal(parameters.reference).gte(tick) ? tick.toFixed(parameters.pricePrecision) : rounded;
}

/**
 * {@link toBoundPrice}, after {@link assertValidSlippage}, rejecting a price that
 * rounds to zero. With a valid slippage that happens only when the reference —
 * the mark, trigger or limit price — is below one price tick, on either side.
 *
 * @throws {SymmError} `INVALID_SLIPPAGE` or `PRICE_ROUNDS_TO_ZERO` (validation).
 */
export function toCheckedBoundPrice(parameters: BoundPriceParameters): string {
  assertValidSlippage(parameters.slippage, parameters);
  const price = toBoundPrice(parameters);
  if (toDecimal(price).gt(0)) return price;

  throw new SymmError(
    "validation",
    "PRICE_ROUNDS_TO_ZERO",
    `The ${describeOrder(parameters)} price rounds to 0 at this market's ${parameters.pricePrecision}-decimal price precision: the reference price ${toDecimal(parameters.reference).toFixed()} is below one price tick.`,
  );
}
