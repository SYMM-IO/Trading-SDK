import type { Config } from "../../../core/config";
import type { Compute, ConfigKeyParameter } from "../../../shared/types/properties";
import type { QueryParameter, SymmioQueryOptions } from "../../../shared/types/query";
import { filterQueryOptions } from "../../../shared/utils/query";
import {
  getInstantOpenStatus,
  type GetInstantOpenStatusParameters,
  type GetInstantOpenStatusReturnType,
} from "./get-instant-open-status";

/** Data resolved by the {@link getInstantOpenStatusQueryOptions} query. */
export type GetInstantOpenStatusData = GetInstantOpenStatusReturnType;

/**
 * Build the TanStack Query key for {@link getInstantOpenStatusQueryOptions}.
 *
 * @param options - Query parameters (chain id, temp quote id, base url, config key).
 * @returns A stable, hashable query key.
 */
export function getInstantOpenStatusQueryKey(options: Compute<GetInstantOpenStatusParameters & ConfigKeyParameter>) {
  return ["getInstantOpenStatus", filterQueryOptions(options)] as const;
}

/** Query-key type produced by {@link getInstantOpenStatusQueryKey}. */
export type GetInstantOpenStatusQueryKey = ReturnType<typeof getInstantOpenStatusQueryKey>;

/**
 * Options accepted by {@link getInstantOpenStatusQueryOptions}: the action's
 * parameters, an optional cache scope, and TanStack overrides.
 */
export type GetInstantOpenStatusOptions = Compute<
  GetInstantOpenStatusParameters &
    QueryParameter<GetInstantOpenStatusData, Error, GetInstantOpenStatusData, GetInstantOpenStatusQueryKey>
>;

/** TanStack Query options returned by {@link getInstantOpenStatusQueryOptions}. */
export type GetInstantOpenStatusQueryOptions = SymmioQueryOptions<
  GetInstantOpenStatusData,
  Error,
  GetInstantOpenStatusData,
  GetInstantOpenStatusQueryKey
>;

/**
 * Build TanStack Query options for {@link getInstantOpenStatus}. Request the current solver state for a temporary quote ID.
 *
 * @param config - The SDK config.
 * @param options - Query parameters and TanStack overrides.
 * @returns Options to pass to `useQuery` / `queryClient.fetchQuery`.
 *
 * @example
 * ```ts
 * useQuery(
 *   getInstantOpenStatusQueryOptions(config, {
 *     tempQuoteId: -1001,
 *     query: { refetchInterval: 2_000 },
 *   }),
 * );
 * ```
 */
export function getInstantOpenStatusQueryOptions(
  config: Config,
  options: GetInstantOpenStatusOptions,
): GetInstantOpenStatusQueryOptions {
  return {
    ...options.query,
    queryKey: getInstantOpenStatusQueryKey({
      ...options,
      configKey: config.getChainConfigKey(options.chainId),
    }),
    enabled: options.query?.enabled ?? true,
    queryFn: () =>
      getInstantOpenStatus(config, {
        chainId: options.chainId,
        solverId: options.solverId,
        tempQuoteId: options.tempQuoteId,
        baseUrl: options.baseUrl,
      }),
  };
}
