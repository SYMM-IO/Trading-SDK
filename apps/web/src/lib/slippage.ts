import { isValidSlippage, type PositionType } from "@symmio/trading-react";

/** The order a slippage input applies to. A TP/SL leg is a close. */
interface SlippageOrder {
  positionType: PositionType;
  entry: "open" | "close";
}

/**
 * Parse a slippage input: a number greater than 0 that the SDK accepts as a
 * price limit for the order (`isValidSlippage`). Returns `undefined` otherwise.
 */
export function parseSlippage(value: string, order: SlippageOrder): number | undefined {
  if (!value.trim()) return undefined;
  const parsed = Number(value);
  return parsed > 0 && isValidSlippage(parsed, order) ? parsed : undefined;
}

/**
 * Whether the order's slippage must stay below 100 — an order that sells (a
 * short open, a long close, a long's TP/SL), whose price limit reaches 0 there.
 */
export function isSlippageBelow100Only(order: SlippageOrder): boolean {
  return !isValidSlippage(100, order);
}

/** Helper text for a slippage field, naming the upper bound when the side has one. */
export function slippageHint(order: SlippageOrder): string {
  return isSlippageBelow100Only(order)
    ? "Percent tolerance — greater than 0 and below 100."
    : "Percent tolerance — must be greater than 0.";
}
