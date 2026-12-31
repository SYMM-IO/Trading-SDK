import type { SolverId } from "../../../core/chains/types";
import type { Config } from "../../../core/config";
import { SymmApiError, SymmError } from "../../../shared/errors/symm-error";
import { getSolverInfo, type EnigmaSolverInfo } from "../../get-solver-info";
import { getMarkets } from "../../markets/get-markets";
import { readWithSolverCache, type SolverReadCacheOptions } from "../solver-read-cache";
import { calculateStaticSolverFees, type StaticSolverFees } from "../static-solver-fees";

/** How long the default `/info` read may take before it counts as failed, in ms. */
export const SOLVER_INFO_READ_TIMEOUT_MS = 5_000;

/** Chain and solver a static-fee read targets. */
interface SolverScope {
  /** Target chain. */
  chainId?: number;
  /** Target solver. */
  solverId?: SolverId;
}

/** A market the static fees are resolved for. */
export interface StaticSolverFeesMarket {
  /** Market (symbol) id. */
  id: number;
  /**
   * The market's token chain, when the caller already has it: a chain id
   * (`0` is real), or `null` for a market with no chain. Omit it to let the SDK
   * look the chain up by market id.
   */
  chainId?: number | null;
}

/** Parameters for {@link resolveSolverInfo}. */
export interface ResolveSolverInfoParameters extends SolverScope {
  /**
   * Pre-fetched solver info (matches `getSolverInfo` return). When supplied
   * with its `swapGasFees` list, `/info` is not read. Supplied without the
   * list, the base amounts are used as given and only the list is read.
   */
  solverInfo?: EnigmaSolverInfo;
  /** Market the fees are priced for. */
  marketId: number;
  /** Pre-fetched token chain of that market — see {@link StaticSolverFeesMarket.chainId}. */
  marketChainId?: number | null;
}

/** Parameters for {@link resolveSolverInfoForMarkets}. */
export interface ResolveSolverInfoForMarketsParameters extends SolverScope {
  /** Pre-fetched solver info — see {@link ResolveSolverInfoParameters.solverInfo}. */
  solverInfo?: EnigmaSolverInfo;
  /** Markets to price, in the order the result is returned. */
  markets: readonly StaticSolverFeesMarket[];
}

/** Return type of {@link resolveSolverInfo}: both final static fee legs of one market. */
export type ResolvedSolverStaticFees = StaticSolverFees;

/**
 * Resolve the final static per-trade fees of one lowcap (Enigma) market: the
 * solver's base static fee plus the swap gas fee of the market's token chain.
 *
 * Shared by the open cost model and the close fee preview, so both price the
 * same amount. See {@link resolveSolverInfoForMarkets} for the read rules.
 */
export async function resolveSolverInfo(
  config: Config,
  parameters: ResolveSolverInfoParameters,
): Promise<ResolvedSolverStaticFees> {
  const [fees] = await resolveSolverInfoForMarkets(config, {
    chainId: parameters.chainId,
    solverId: parameters.solverId,
    solverInfo: parameters.solverInfo,
    markets: [{ id: parameters.marketId, chainId: parameters.marketChainId }],
  });
  return fees!;
}

/**
 * Resolve the final static fees of several lowcap (Enigma) markets from one
 * `/info` read and at most one market-list read.
 *
 * - **Supplied values are used as given and not read again.** Solver info that
 *   carries its `swapGasFees` list skips `/info`; a market that carries its
 *   `chainId` (a number or `null`) skips the market list.
 * - **Anything not supplied is read by the SDK and reused** for a short time
 *   (see `SOLVER_READ_CACHE_MS`).
 * - **A failed `/info` read is an error, not a zero fee.** Pricing the fee at
 *   `"0"` would under-fund every open by the whole static fee. The one
 *   exception is HTTP 404: a solver without the endpoint publishes no static
 *   fees, so both legs resolve to `"0"`.
 * - The market list is read only when a swap gas fee could apply: with no
 *   per-chain rows the chain does not matter.
 *
 * @throws {SymmApiError} `FETCH_SOLVER_INFO_FAILED` when `/info` cannot be read (other than 404).
 * @throws {SymmError} `RESOLVE_MARKET_NOT_FOUND` when a market's chain must be looked up and the solver does not list the market.
 * @throws {SymmError} `INVALID_SOLVER_STATIC_FEE` when an amount that would be used is malformed.
 */
export async function resolveSolverInfoForMarkets(
  config: Config,
  parameters: ResolveSolverInfoForMarketsParameters,
): Promise<ResolvedSolverStaticFees[]> {
  const scope: SolverScope = { chainId: parameters.chainId, solverId: parameters.solverId };
  const supplied = parameters.solverInfo;
  const fetched = supplied?.swapGasFees === undefined ? await readSolverInfo(config, scope) : undefined;
  const info: EnigmaSolverInfo = supplied
    ? { ...supplied, swapGasFees: supplied.swapGasFees ?? fetched?.swapGasFees ?? [] }
    : (fetched ?? {});

  if (!info.swapGasFees?.length) return parameters.markets.map(() => calculateStaticSolverFees(info, null));

  const marketChainIds = await resolveMarketChainIds(config, scope, parameters.markets);
  return marketChainIds.map((marketChainId) => calculateStaticSolverFees(info, marketChainId));
}

/** The SDK's own `/info` read: reused for a short time, bounded in time, and never turned into a zero fee. */
function readSolverInfo(config: Config, scope: SolverScope): Promise<EnigmaSolverInfo> {
  const solver = config.getSolver(scope);
  return readWithSolverCache(config, `${solver.url}|info`, async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SOLVER_INFO_READ_TIMEOUT_MS);
    try {
      return await getSolverInfo(config, { ...scope, signal: controller.signal });
    } catch (error) {
      // The endpoint is not deployed on every solver: without it there are no static fees.
      if (error instanceof SymmApiError && error.status === 404) return {};
      throw error;
    } finally {
      clearTimeout(timer);
    }
  });
}

/** Token chain per market: the supplied value, else the one the solver's market list reports. */
async function resolveMarketChainIds(
  config: Config,
  scope: SolverScope,
  markets: readonly StaticSolverFeesMarket[],
): Promise<(number | null)[]> {
  const toLookUp = markets.filter((market) => market.chainId === undefined);
  if (toLookUp.length === 0) return markets.map((market) => market.chainId ?? null);

  let listed = await readMarketChainIds(config, scope);
  // A market missing from a reused list may simply be newer than the list.
  if (toLookUp.some((market) => !listed.has(market.id))) {
    listed = await readMarketChainIds(config, scope, { fresh: true });
  }
  return markets.map((market) => {
    if (market.chainId !== undefined) return market.chainId;
    const marketChainId = listed.get(market.id);
    if (marketChainId === undefined) {
      throw new SymmError(
        "api",
        "RESOLVE_MARKET_NOT_FOUND",
        `Market id ${market.id} not returned by solver /contract-symbols.`,
      );
    }
    return marketChainId;
  });
}

function readMarketChainIds(
  config: Config,
  scope: SolverScope,
  options?: SolverReadCacheOptions,
): Promise<Map<number, number | null>> {
  const solver = config.getSolver(scope);
  return readWithSolverCache(
    config,
    `${solver.url}|market-chain-ids`,
    async () => {
      const markets = await getMarkets(config, scope);
      return new Map(markets.map((market) => [market.symbolId, market.kind === "enigma" ? market.chainId : null]));
    },
    options,
  );
}
