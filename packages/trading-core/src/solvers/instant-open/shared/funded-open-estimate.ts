import { toDecimal } from "@symmio/utils/decimal";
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

/**
 * Read a quote for the funded lot size. Reprice when quantity-dependent settlement changes that size.
 *
 * Price ticks and lot rounding can leave no lot that funds exactly itself. When the size does not
 * settle, return the latest quote whose price funds a lot below the lot it priced: sizing from that
 * price funds a smaller order against a fill quoted for more quantity, so the settlement provision
 * stays conservative. The latest such quote also bounds the lot it funds against fills that moved
 * during the requests: a later reply for that lot that does not qualify fills no worse.
 */
export async function readFundedOpenEstimate<T>(
  funding: OpenEstimateFunding,
  read: (quantity: string) => Promise<T>,
  priceOf: (response: T) => string | null | undefined,
): Promise<T> {
  const { calculationInput, slippage: tolerance } = funding;
  const { markPrice, positionType } = calculationInput;
  const requested = new Set<string>();
  function sizeAt(expectedFillPrice?: string) {
    const slippage = tolerance ?? deriveAutoSlippage({ markPrice, positionType, expectedFillPrice });
    const input = { ...calculationInput, slippage };
    const trade = calculateTradeParams(input);
    if (!trade) throw new SymmError("validation", "INVALID_TRADE_PARAMETERS", "Cannot size this funded order.");
    try {
      const sizing = resolveInstantOpenSizing({
        ...funding,
        trade,
        isLowcap: true,
        calculationInput: input,
        expectedFillPrice,
      });
      return { quantity: sizing.trade.quantity, funded: true };
    } catch (error) {
      // The signed-bound cost can put the first funded lot below a market floor.
      // Price the smallest admissible lot once. Only an actually funded size may settle the quote.
      if (error instanceof FullBalanceBelowMinimumError && !requested.has(error.minimumQuantity)) {
        return { quantity: error.minimumQuantity, funded: false };
      }
      throw error;
    }
  }

  let fallback: { quote: T } | undefined;
  let quantity = sizeAt().quantity;
  while (requested.size < 4 && !requested.has(quantity)) {
    requested.add(quantity);
    const quote = await read(quantity);
    const price = toUsableOpenPrice(priceOf(quote));
    if (price === undefined) return quote;
    const next = sizeAt(price);
    if (next.quantity === quantity) return quote;
    // A fill quoted for a larger lot bounds the fill of the smaller lot its price funds. Keep the
    // latest one: prices can move between requests, and an older, better fill no longer bounds it.
    if (next.funded && toDecimal(next.quantity).lt(quantity)) fallback = { quote };
    quantity = next.quantity;
  }
  if (fallback) return fallback.quote;
  throw new SymmError(
    "validation",
    "OPEN_ESTIMATE_SIZE_UNSTABLE",
    "The quoted price and funded quantity did not settle. Refresh the estimate.",
  );
}
