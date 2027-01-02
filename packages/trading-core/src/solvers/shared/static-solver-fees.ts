import { formatUnits, parseUnits } from "viem";
import { SymmError } from "../../shared/errors/symm-error";
import type { EnigmaSolverInfo } from "../get-solver-info";

/**
 * The final flat USD fees the solver charges on one market: the base static fee
 * plus the swap gas fee of the market's token chain.
 */
export interface StaticSolverFees {
  /** Flat USD amount charged per instant open (decimal string). */
  staticSolverFeeOpen: string;
  /** Flat USD amount charged per instant close, including each partial close (decimal string). */
  staticSolverFeeClose: string;
}

/** Fee amounts are USD decimals with at most this many fraction digits. */
const FEE_DECIMALS = 18;

/** A plain non-negative decimal: no sign, no exponent, no surrounding space. */
const PLAIN_DECIMAL = /^\d+(?:\.\d{1,18})?$/;

/**
 * Add the swap gas fee of a market's token chain to the solver's base static fees.
 *
 * This is the one place the addition is made, so the amount shown and the
 * amount funded cannot drift apart:
 *
 * ```
 * open  = staticSolverFeeOpen  + swapGasFees[marketChainId]
 * close = staticSolverFeeClose + swapGasFees[marketChainId]
 * ```
 *
 * A market with no chain (`null`), or on a chain with no row, adds nothing and
 * the base amounts come back unchanged. `0` is a real chain id.
 *
 * @param solverInfo - Raw solver info: the base amounts and the per-chain rows. A missing base amount counts as `"0"`.
 * @param marketChainId - The market's token chain, or `null` when it has none.
 * @throws {SymmError} `INVALID_SOLVER_STATIC_FEE` when an amount that would be used is not a plain non-negative decimal.
 */
export function calculateStaticSolverFees(
  solverInfo: EnigmaSolverInfo,
  marketChainId: number | null,
): StaticSolverFees {
  const open = toCheckedFee("staticSolverFeeOpen", solverInfo.staticSolverFeeOpen ?? "0");
  const close = toCheckedFee("staticSolverFeeClose", solverInfo.staticSolverFeeClose ?? "0");
  const row = marketChainId === null ? undefined : solverInfo.swapGasFees?.find((fee) => fee.chainId === marketChainId);
  if (!row) return { staticSolverFeeOpen: open, staticSolverFeeClose: close };

  const swapGasFee = toCheckedFee(`swapGasFees[chainId=${row.chainId}].fee`, row.fee);
  return { staticSolverFeeOpen: addFees(open, swapGasFee), staticSolverFeeClose: addFees(close, swapGasFee) };
}

/** Exact sum of two checked amounts: integer math, so no rounding and no dependence on decimal settings. */
function addFees(left: string, right: string): string {
  return formatUnits(parseUnits(left, FEE_DECIMALS) + parseUnits(right, FEE_DECIMALS), FEE_DECIMALS);
}

function toCheckedFee(field: string, value: string): string {
  if (!PLAIN_DECIMAL.test(value)) {
    throw new SymmError(
      "validation",
      "INVALID_SOLVER_STATIC_FEE",
      `Solver info ${field} "${value}" is not a plain non-negative decimal.`,
    );
  }
  return value;
}
