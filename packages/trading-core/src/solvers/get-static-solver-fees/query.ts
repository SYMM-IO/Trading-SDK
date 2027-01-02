import type { Config } from "../../core/config";
import type { Compute, ConfigKeyParameter } from "../../shared/types/properties";
import type { QueryParameter, SymmioQueryOptions } from "../../shared/types/query";
import { filterQueryOptions } from "../../shared/utils/query";
import {
  getStaticSolverFees,
  type GetStaticSolverFeesParameters,
  type GetStaticSolverFeesReturnType,
} from "./get-static-solver-fees";

/** Data resolved by the {@link getStaticSolverFeesQueryOptions} query. */
export type GetStaticSolverFeesData = GetStaticSolverFeesReturnType;

/**
 * Build the TanStack Query key for {@link getStaticSolverFeesQueryOptions}.
 *
 * @param options - Query parameters (chain id, solver, markets, pre-fetched solver info).
 * @returns A stable, hashable query key.
 */
export function getStaticSolverFeesQueryKey(options: Compute<GetStaticSolverFeesParameters & ConfigKeyParameter>) {
  return ["getStaticSolverFees", filterQueryOptions(options)] as const;
}

/** Query-key type produced by {@link getStaticSolverFeesQueryKey}. */
export type GetStaticSolverFeesQueryKey = ReturnType<typeof getStaticSolverFeesQueryKey>;

/** Options accepted by {@link getStaticSolverFeesQueryOptions}. */
export type GetStaticSolverFeesOptions = Compute<
  GetStaticSolverFeesParameters &
    QueryParameter<GetStaticSolverFeesData, Error, GetStaticSolverFeesData, GetStaticSolverFeesQueryKey>
>;

/** TanStack Query options returned by {@link getStaticSolverFeesQueryOptions}. */
export type GetStaticSolverFeesQueryOptions = SymmioQueryOptions<
  GetStaticSolverFeesData,
  Error,
  GetStaticSolverFeesData,
  GetStaticSolverFeesQueryKey
>;

/**
 * Build TanStack Query options for {@link getStaticSolverFees}. The query is
 * disabled while `markets` is empty. A non-enigma solver surfaces
 * `UNSUPPORTED_BY_SOLVER` from the query function.
 *
 * @param config - The SDK config.
 * @param options - Query parameters and TanStack overrides.
 * @returns Options to pass to `useQuery` / `queryClient.fetchQuery`.
 */
export function getStaticSolverFeesQueryOptions(
  config: Config,
  options: GetStaticSolverFeesOptions,
): GetStaticSolverFeesQueryOptions {
  return {
    ...options.query,
    queryKey: getStaticSolverFeesQueryKey({
      chainId: options.chainId,
      solverId: options.solverId,
      markets: options.markets,
      solverInfo: options.solverInfo,
      configKey: config.getChainConfigKey(options.chainId),
    }),
    enabled: (options.query?.enabled ?? true) && options.markets.length > 0,
    queryFn: () =>
      getStaticSolverFees(config, {
        chainId: options.chainId,
        solverId: options.solverId,
        markets: options.markets,
        solverInfo: options.solverInfo,
      }),
  };
}
