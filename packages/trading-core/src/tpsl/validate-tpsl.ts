import { toDecimal } from "@symmio/utils/decimal";
import { PositionType } from "../symmio-contracts/symmio/types";
import type { TpSlConfig, TpSlValidation } from "./types";

/**
 * Inputs to {@link validateTpSl}. `openPrice` is the price the conditional
 * order's distance is measured against — the quote's open price for a closed
 * position, or the live mark price when validating against an open position
 * (set `isOpenPosition: true` so error text reads accordingly).
 */
export interface ValidateTpSlInputs {
  /** TP trigger price (decimal string). Omit when only setting an SL. */
  takeProfitPrice?: string;
  /** SL trigger price (decimal string). Omit when only setting a TP. */
  stopLossPrice?: string;
  /** Reference price for direction and minimum distance (decimal string). */
  openPrice: string;
  positionType: PositionType;
  /** Market price precision — only used to render the "should be above/below X" hint. */
  pricePrecision: number;
  /** Live handler `/configs/` data. */
  config: TpSlConfig;
  /** When `true`, error text says "current price" instead of "open price". */
  isOpenPosition?: boolean;
}

/**
 * Validate a candidate TP/SL pair against the handler's published rules.
 *
 * 1. Sign rule (TP above/below open per side; SL the opposite).
 * 2. `minPriceDistancePercent` — |target − open| / open × 100 must meet the floor.
 * 3. `minProfitStopLossSpreadPercent` — |TP − SL| / min(TP, SL) × 100 must meet the floor.
 *
 * Returns `{ ok: true }` when every supplied side passes. Otherwise carries
 * per-side error strings so the UI can render them inline. The SDK does NOT
 * throw — the caller decides whether to surface, block, or proceed.
 */
export function validateTpSl(inputs: ValidateTpSlInputs): TpSlValidation {
  const { takeProfitPrice, stopLossPrice, openPrice, positionType, pricePrecision, config, isOpenPosition } = inputs;
  let tpError: string | undefined;
  let slError: string | undefined;

  const isShort = positionType === PositionType.SHORT;
  const open = parsePrice(openPrice);
  const sideLabel = isOpenPosition ? "current price" : "open price";
  if (!open || open.lte(0)) {
    if (!takeProfitPrice && !stopLossPrice) return { ok: true };
    const error = `A positive ${sideLabel} is required`;
    return { ok: false, tpError: takeProfitPrice ? error : undefined, slError: stopLossPrice ? error : undefined };
  }

  if (
    !Number.isFinite(config.minPriceDistancePercent) ||
    config.minPriceDistancePercent < 0 ||
    !Number.isFinite(config.minProfitStopLossSpreadPercent) ||
    config.minProfitStopLossSpreadPercent < 0
  ) {
    if (!takeProfitPrice && !stopLossPrice) return { ok: true };
    const error = "Invalid conditional-order price floor";
    return { ok: false, tpError: takeProfitPrice ? error : undefined, slError: stopLossPrice ? error : undefined };
  }

  if (takeProfitPrice && takeProfitPrice.length > 0) {
    const tp = parsePrice(takeProfitPrice);
    if (!tp || tp.lt(0)) {
      tpError = "Price must be greater than 0";
    } else if (isShort && tp.gt(open)) {
      tpError = `Price must be below ${sideLabel}`;
    } else if (!isShort && tp.lt(open)) {
      tpError = `Price must be above ${sideLabel}`;
    } else {
      const limit = thresholdPrice(open, config.minPriceDistancePercent, isShort);
      if (isShort ? tp.gt(limit) : tp.lt(limit)) {
        tpError = isShort
          ? `Take Profit price should be below ${limit.toFixed(pricePrecision)}`
          : `Take Profit price should be above ${limit.toFixed(pricePrecision)}`;
      }
    }
  }

  if (stopLossPrice && stopLossPrice.length > 0) {
    const sl = parsePrice(stopLossPrice);
    if (!sl || sl.lt(0)) {
      slError = "Price must be greater than 0";
    } else if (isShort && sl.lt(open)) {
      slError = `Price must be above ${sideLabel}`;
    } else if (!isShort && sl.gt(open)) {
      slError = `Price must be below ${sideLabel}`;
    } else {
      const limit = thresholdPrice(open, config.minPriceDistancePercent, !isShort);
      if (!isShort ? sl.gt(limit) : sl.lt(limit)) {
        slError = isShort
          ? `Stop Loss price should be above ${limit.toFixed(pricePrecision)}`
          : `Stop Loss price should be below ${limit.toFixed(pricePrecision)}`;
      }
    }
  }

  if (takeProfitPrice && stopLossPrice && !tpError && !slError) {
    const tp = toDecimal(takeProfitPrice);
    const sl = toDecimal(stopLossPrice);
    const smaller = tp.lt(sl) ? tp : sl;
    const larger = tp.lt(sl) ? sl : tp;
    if (smaller.isZero() || larger.lt(thresholdPrice(smaller, config.minProfitStopLossSpreadPercent, false))) {
      tpError = "Take Profit and Stop Loss prices should be further apart";
      slError = "Take Profit and Stop Loss prices should be further apart";
    }
  }

  if (tpError || slError) return { ok: false, tpError, slError };
  return { ok: true };
}

function parsePrice(value: string) {
  try {
    const price = toDecimal(value);
    return price.isFinite() ? price : undefined;
  } catch {
    return undefined;
  }
}

/** Compute base × (1 ± percent / 100) exactly, independently of the host's Decimal precision. */
function thresholdPrice(base: ReturnType<typeof toDecimal>, percent: number, below: boolean) {
  const floor = toDecimal(percent);
  const decimalPlaces = floor.decimalPlaces();
  const hundred = 10n ** BigInt(decimalPlaces + 2);
  const units = BigInt(floor.toFixed().replace(".", ""));
  const factor = below ? hundred - units : hundred + units;

  // Keep the exponent separate so even a scientific-notation price never needs zero padding.
  const [mantissa, exponent] = base.toExponential().split("e");
  const coefficient = BigInt(mantissa!.replace(".", ""));
  const scale = Number(exponent) - (base.precision() - 1) - decimalPlaces - 2;
  return toDecimal(`${coefficient * factor}e${scale}`);
}
