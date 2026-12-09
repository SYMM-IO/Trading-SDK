import { SymmError } from "../../../shared/errors/symm-error";
import { deriveAutoSlippage } from "./open-estimate-guard";
import { resolveInstantOpenSizing, type ResolveInstantOpenSizingParameters } from "./resolve-instant-open-sizing";
import { calculateTradeParams, type CalculateTradeParamsParameters } from "./trade-math";

/** Funding inputs required to ask the solver about the exact fee-inclusive order quantity. */
export type OpenEstimateFunding = Omit<
  ResolveInstantOpenSizingParameters,
  "trade" | "calculationInput" | "isLowcap" | "quantityCap" | "estimatedOpenPrice" | "maxLeverage"
> & {
  calculationInput: Omit<CalculateTradeParamsParameters, "slippage">;
  slippage?: number;
};

/**
 * Size the balance-funded order that the one solver price call asks about —
 * pure math, no network. Sized at the user's slippage, or at the auto-slippage
 * fallback when it is omitted. Nothing is settled at open, so the funding (the
 * locks at the signed limit plus the open fees) does not depend on the price:
 * the size already fits the balance before the solver answers.
 *
 * @throws {SymmError} `INVALID_TRADE_PARAMETERS` when the inputs cannot size an
 *   order; `QUOTE_CONSTRAINT_VIOLATED` when the balance-funded size breaks a
 *   market limit, before any solver call.
 */
export function sizeOpenEstimateQuantity(funding: OpenEstimateFunding): string {
  const { calculationInput, slippage: tolerance } = funding;
  const { markPrice, positionType } = calculationInput;
  const slippage = tolerance ?? deriveAutoSlippage({ markPrice, positionType, expectedFillPrice: undefined });
  const input = { ...calculationInput, slippage };
  const trade = calculateTradeParams(input);
  if (!trade) throw new SymmError("validation", "INVALID_TRADE_PARAMETERS", "Cannot size this funded order.");
  return resolveInstantOpenSizing({ ...funding, trade, isLowcap: true, calculationInput: input }).trade.quantity;
}

/**
 * Ask the solver once for the price of the balance-funded order: size it with
 * {@link sizeOpenEstimateQuantity}, then read the estimate for exactly that
 * quantity.
 */
export async function readFundedOpenEstimate<T>(
  funding: OpenEstimateFunding,
  read: (quantity: string) => Promise<T>,
): Promise<T> {
  return read(sizeOpenEstimateQuantity(funding));
}

/**
 * What the one solver price adds to a balance-funded sizing. Shared by the
 * open and its fee preview, so both size the same order.
 *
 * - Auto slippage (`slippage` omitted): cap the final quantity at the one the
 *   solver priced, so the price stays on the safe side.
 * - Explicit slippage: the solver's price and the market's maximum leverage,
 *   which re-size a LONG at that price.
 */
export function resolveOpenEstimateSizing(parameters: {
  openFunding: OpenEstimateFunding | undefined;
  estimatedOpenPrice: string | undefined;
  maxLeverage: number | undefined;
}): Pick<ResolveInstantOpenSizingParameters, "quantityCap" | "estimatedOpenPrice" | "maxLeverage"> {
  const { openFunding } = parameters;
  if (openFunding === undefined) return {};
  if (openFunding.slippage === undefined) return { quantityCap: sizeOpenEstimateQuantity(openFunding) };
  return { estimatedOpenPrice: parameters.estimatedOpenPrice, maxLeverage: parameters.maxLeverage };
}
