import { toDecimal } from "@symmio/utils/decimal";
import { SymmError } from "../../../shared/errors/symm-error";
import type { FullBalanceFunding } from "../prepare-instant-open-params/prepare-instant-open-params";
import {
  computeInstantOpenCosts,
  resolveLongLockPrice,
  sizeFullBalanceInstantOpen,
  type SizeFullBalanceInstantOpenParameters,
  type SizeFullBalanceInstantOpenReturnType,
} from "./full-balance-sizing";
import type { CalculateTradeParamsReturnType } from "./trade-math";

/**
 * Validate the caller-supplied balance and typed margin without fetching data.
 * Use before requesting a fill estimate; preparation and fee preview also run
 * this check. An omitted availableBalance leaves existing funding behavior intact.
 *
 * @param parameters - Funding inputs and whether the selected solver supports lowcap opens.
 * @returns Nothing when the supplied balance funding is valid.
 * @throws {SymmError} INVALID_TRADE_PARAMETERS for invalid amounts or a margin above
 * the balance; AMBIGUOUS_FUNDING for fund plus availableBalance;
 * FULL_BALANCE_UNSUPPORTED for a non-lowcap solver with availableBalance.
 * @example
 * ```ts
 * validateInstantOpenBalanceFunding({ initialMargin: "100", availableBalance: "100", isLowcap: true });
 * ```
 */
export function validateInstantOpenBalanceFunding(parameters: {
  /** Explicit full-balance funding; cannot accompany availableBalance. */
  fund?: FullBalanceFunding;
  /** Typed initial margin as a decimal string; must not exceed availableBalance. */
  initialMargin?: string;
  /** Raw available collateral as a positive, finite decimal string. */
  availableBalance?: string;
  /** Whether the selected solver supports lowcap full-balance sizing. */
  isLowcap: boolean;
}): void {
  const { fund, availableBalance, isLowcap } = parameters;
  if (availableBalance === undefined) return;
  if (fund !== undefined) {
    throw new SymmError("validation", "AMBIGUOUS_FUNDING", "Pass availableBalance with initialMargin, not with fund.");
  }
  if (!isLowcap) {
    throw new SymmError("validation", "FULL_BALANCE_UNSUPPORTED", "Automatic full-balance funding is lowcap only.");
  }
  if (!isPositiveFiniteDecimal(availableBalance)) {
    throw new SymmError(
      "validation",
      "INVALID_TRADE_PARAMETERS",
      "availableBalance must be a positive finite decimal.",
    );
  }
  if (parameters.initialMargin !== undefined && !isPositiveFiniteDecimal(parameters.initialMargin)) {
    throw new SymmError("validation", "INVALID_TRADE_PARAMETERS", "initialMargin must be a positive finite decimal.");
  }
  if (parameters.initialMargin !== undefined && toDecimal(parameters.initialMargin).gt(availableBalance)) {
    throw new SymmError("validation", "INVALID_TRADE_PARAMETERS", "Initial margin exceeds available balance.");
  }
}

function isPositiveFiniteDecimal(value: string): boolean {
  try {
    const amount = toDecimal(value);
    return amount.isFinite() && amount.gt(0);
  } catch {
    return false;
  }
}

/** Parameters for {@link resolveInstantOpenSizing}. */
export type ResolveInstantOpenSizingParameters = Omit<
  SizeFullBalanceInstantOpenParameters,
  "balance" | "quantityCap" | "lockPrice"
> & {
  /** The typed trade, sized from the typed margin (or the balance in full-balance mode) at the final slippage. */
  trade: CalculateTradeParamsReturnType;
  isLowcap: boolean;
  fund?: FullBalanceFunding;
  availableBalance?: string;
  /**
   * Auto-slippage path: the quantity the solver priced. A balance-funded order
   * never signs more; a typed order above it is sized to the balance instead.
   */
  quantityCap?: string;
  /**
   * Explicit-slippage path: the solver's estimated fill price. A balance-funded
   * LONG is re-sized with its locks priced at it (see {@link resolveLongLockPrice}).
   */
  estimatedOpenPrice?: string;
  /** Market maximum leverage — the floor of the LONG re-size. `undefined` or `0` turns the re-size off. */
  maxLeverage?: number;
};

/**
 * Resolve the effective trade and funding amount: the typed order when its
 * funding fits, otherwise the full-balance size (the whole balance moves).
 *
 * A balance-funded LONG with an estimated price and a known maximum leverage
 * is then re-sized at that price; see {@link resolveLongLockPrice}.
 */
export function resolveInstantOpenSizing(parameters: ResolveInstantOpenSizingParameters) {
  const { trade, calculationInput, availableBalance, fund, quantityCap } = parameters;
  const costs = computeInstantOpenCosts({
    ...parameters,
    positionType: calculationInput.positionType,
    markPrice: calculationInput.markPrice,
    cvaPercent: calculationInput.cvaPercent,
    lfPercent: calculationInput.lfPercent,
    partyAmmPercent: calculationInput.partyAmmPercent,
  });
  const balance = fund?.balance ?? availableBalance;
  if (fund === undefined && availableBalance !== undefined) {
    if (!toDecimal(costs.marginAmount).isFinite()) {
      throw new SymmError("validation", "INVALID_TRADE_PARAMETERS", "Calculated funding must be finite.");
    }
  }
  // A typed order larger than the priced quantity was never priced: size it to the balance under the cap.
  const aboveCap = quantityCap !== undefined && toDecimal(trade.quantity).gt(quantityCap);
  if (balance !== undefined && (fund !== undefined || aboveCap || toDecimal(costs.marginAmount).gt(balance))) {
    const sizing = { ...parameters, balance };
    const sized = resizeLongAtPrice(sizing, sizeFullBalanceInstantOpen(sizing));
    return { ...sized, marginAmount: balance, fundingMode: "full-balance" as const };
  }
  return { trade, costs, marginAmount: costs.marginAmount, fundingMode: "initial-margin" as const };
}

/**
 * Explicit-slippage, balance-funded LONG: size again with the locks priced at
 * the solver's price instead of the signed limit, which stays unchanged. An
 * automatic fallback never grows past the typed size, and a re-sized order
 * that breaks a market limit keeps the first size.
 */
function resizeLongAtPrice(
  parameters: ResolveInstantOpenSizingParameters & { balance: string },
  sized: SizeFullBalanceInstantOpenReturnType,
): SizeFullBalanceInstantOpenReturnType {
  // The auto-slippage path keeps its priced-quantity cap and is never re-sized.
  if (parameters.quantityCap !== undefined) return sized;
  const { positionType, leverage, cvaPercent, lfPercent, partyAmmPercent } = parameters.calculationInput;
  const lockedPercent = toDecimal(cvaPercent ?? "0")
    .plus(lfPercent ?? "0")
    .plus(partyAmmPercent ?? "0");
  const lockPrice = resolveLongLockPrice({
    positionType,
    requestedOpenPrice: sized.trade.requestedOpenPrice,
    estimatedOpenPrice: parameters.estimatedOpenPrice,
    leverage,
    maxLeverage: parameters.maxLeverage,
    lockedPercent: lockedPercent.toString(),
  });
  if (lockPrice === undefined) return sized;
  try {
    return sizeFullBalanceInstantOpen({
      ...parameters,
      lockPrice,
      quantityCap: parameters.fund === undefined ? parameters.trade.quantity : undefined,
    });
  } catch (error) {
    if (error instanceof SymmError && error.code === "QUOTE_CONSTRAINT_VIOLATED") return sized;
    throw error;
  }
}
