import type { Config } from "../../core/config";
import type { Compute, ReadSolverParameter } from "../../shared/types/properties";
import { assertSolverKind } from "../assert-solver-kind";
import type { EnigmaSolverInfo } from "../get-solver-info";
import { resolveSolverInfoForMarkets, type StaticSolverFeesMarket } from "../shared/resolvers/resolve-solver-info";

/** The final static solver fees of one market, returned by {@link getStaticSolverFees}. */
export interface MarketStaticSolverFees {
  /** Market (symbol) id the amounts belong to. */
  marketId: number;
  /**
   * Flat USD amount the solver charges per instant open on this market
   * (decimal string): the base static open fee plus the swap gas fee of the
   * market's token chain.
   */
  staticSolverFeeOpen: string;
  /**
   * Flat USD amount the solver charges per instant close on this market,
   * including each partial close (decimal string): the base static close fee
   * plus the swap gas fee of the market's token chain.
   */
  staticSolverFeeClose: string;
}

/** Parameters for {@link getStaticSolverFees}. */
export type GetStaticSolverFeesParameters = Compute<
  ReadSolverParameter & {
    /**
     * Markets to price. Each needs only its `id`; add `chainId` (the market's
     * token chain — `Market.chainId`) when you already hold it and the SDK
     * skips the market-list read for that market.
     */
    markets: readonly StaticSolverFeesMarket[];
    /**
     * Pre-fetched solver info (matches `getSolverInfo` return). Supplied with
     * its `swapGasFees` list, `/info` is not read. When omitted the SDK reads
     * `/info` itself and reuses it for a short time.
     */
    solverInfo?: EnigmaSolverInfo;
  }
>;

/** Return type of {@link getStaticSolverFees}: one row per requested market, in request order. */
export type GetStaticSolverFeesReturnType = MarketStaticSolverFees[];

/**
 * Read the final flat USD fees a lowcap (Enigma) solver charges per open and
 * per close on each of the given markets.
 *
 * The solver charges one static amount per trade: its base static fee plus a
 * **swap gas fee** that depends on the chain the market's token lives on. This
 * action returns that final amount, so a screen that shows the fee without a
 * full open or close preview (a fee row before an amount is typed, a close
 * dialog, a bulk close summary) shows exactly what `getInstantOpenFees`,
 * `prepareInstantOpenParams` and `getInstantCloseFees` price.
 *
 * Pass only the market ids: the SDK reads the solver info and the market
 * chains itself and reuses them for a short time, so many markets cost one
 * `/info` read and at most one market-list read. A value you do pass
 * (`solverInfo`, a market's `chainId`) is used as given and not read again.
 *
 * A failed `/info` read rejects instead of resolving to zero fees. HTTP 404 (a
 * solver without the endpoint) resolves both legs to `"0"`.
 *
 * @param config - The SDK config.
 * @param parameters - Markets to price, plus optional chain/solver and pre-fetched solver info.
 * @returns One {@link MarketStaticSolverFees} row per requested market, in request order.
 * @throws {SymmError} `UNSUPPORTED_BY_SOLVER` when the resolved solver is not an `enigma` solver.
 * @throws {SymmApiError} `FETCH_SOLVER_INFO_FAILED` when `/info` cannot be read (other than 404).
 * @throws {SymmError} `RESOLVE_MARKET_NOT_FOUND` when a market's chain must be looked up and the solver does not list the market.
 * @throws {SymmError} `INVALID_SOLVER_STATIC_FEE` when an amount that would be used is malformed.
 *
 * @example
 * ```ts
 * const [fees] = await getStaticSolverFees(config, { markets: [{ id: 1 }] });
 * // fees.staticSolverFeeOpen → "0.12" (base "0.1" + swap gas "0.02" of the market's token chain)
 * ```
 */
export async function getStaticSolverFees(
  config: Config,
  parameters: GetStaticSolverFeesParameters,
): Promise<GetStaticSolverFeesReturnType> {
  const solver = config.getSolver({ chainId: parameters.chainId, solverId: parameters.solverId });
  assertSolverKind(solver, "enigma", "getStaticSolverFees");
  const fees = await resolveSolverInfoForMarkets(config, {
    chainId: parameters.chainId,
    solverId: parameters.solverId,
    solverInfo: parameters.solverInfo,
    markets: parameters.markets,
  });
  return parameters.markets.map((market, index) => ({ marketId: market.id, ...fees[index]! }));
}
