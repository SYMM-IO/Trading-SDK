import { SymmError } from "../../../shared/errors/symm-error";
import { FullBalanceBelowMinimumError } from "./full-balance-sizing";
import { deriveAutoSlippage } from "./open-estimate-guard";
import { toUsableOpenPrice } from "./open-price";
import { resolveInstantOpenSizing } from "./resolve-instant-open-sizing";
import { calculateTradeParams, type CalculateTradeParamsParameters } from "./trade-math";

/** Funding inputs required to ask the solver about the exact fee-inclusive order quantity. */
export type OpenEstimateFunding = Omit<
  Parameters<typeof resolveInstantOpenSizing>[0],
  "trade" | "calculationInput" | "expectedFillPrice" | "isLowcap"
> & {
  calculationInput: Omit<CalculateTradeParamsParameters, "slippage">;
  slippage?: number;
};

/** Read a quote for the funded lot size. Reprice when quantity-dependent settlement changes that size. */
export async function readFundedOpenEstimate<T>(
  funding: OpenEstimateFunding,
  read: (quantity: string) => Promise<T>,
  priceOf: (response: T) => string | null | undefined,
): Promise<T> {
  const { calculationInput, slippage: tolerance } = funding;
  const { markPrice, positionType } = calculationInput;
  const requested = new Set<string>();
  function quantityAt(expectedFillPrice?: string) {
    const slippage = tolerance ?? deriveAutoSlippage({ markPrice, positionType, expectedFillPrice });
    const input = { ...calculationInput, slippage };
    const trade = calculateTradeParams(input);
    if (!trade) throw new SymmError("validation", "INVALID_TRADE_PARAMETERS", "Cannot size this funded order.");
    try {
      return resolveInstantOpenSizing({ ...funding, trade, isLowcap: true, calculationInput: input, expectedFillPrice })
        .trade.quantity;
    } catch (error) {
      // The signed-bound cost can put the first funded lot below a market floor.
      // Price the smallest admissible lot once. Only an actually funded size may settle the quote.
      if (error instanceof FullBalanceBelowMinimumError && !requested.has(error.minimumQuantity)) {
        return error.minimumQuantity;
      }
      throw error;
    }
  }

  let quantity = quantityAt();
  while (requested.size < 4 && !requested.has(quantity)) {
    requested.add(quantity);
    const quote = await read(quantity);
    const price = toUsableOpenPrice(priceOf(quote));
    if (price === undefined) return quote;
    const funded = quantityAt(price);
    if (funded === quantity) return quote;
    quantity = funded;
  }
  throw new SymmError(
    "validation",
    "OPEN_ESTIMATE_SIZE_UNSTABLE",
    "The quoted price and funded quantity did not settle. Refresh the estimate.",
  );
}
