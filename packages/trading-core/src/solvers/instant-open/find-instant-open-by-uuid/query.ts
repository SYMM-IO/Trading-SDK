import type { Config } from "../../../core/config";
import type { Compute, ConfigKeyParameter, ExactPartial } from "../../../shared/types/properties";
import type { QueryParameter, SymmioQueryOptions } from "../../../shared/types/query";
import { filterQueryOptions } from "../../../shared/utils/query";
import {
  findInstantOpenByUuid,
  type FindInstantOpenByUuidParameters,
  type FindInstantOpenByUuidReturnType,
} from "./find-instant-open-by-uuid";

/** Data resolved by the {@link findInstantOpenByUuidQueryOptions} query. */
export type FindInstantOpenByUuidData = FindInstantOpenByUuidReturnType;

/**
 * Build the TanStack Query key for {@link findInstantOpenByUuidQueryOptions}.
 *
 * @param options - Query parameters (chain id, solver, partyA, uuid, appName, config key).
 * @returns A stable, hashable query key.
 */
export function getFindInstantOpenByUuidQueryKey(
  options: Compute<ExactPartial<FindInstantOpenByUuidParameters> & ConfigKeyParameter> = {},
) {
  return ["findInstantOpenByUuid", filterQueryOptions(options)] as const;
}

/** Query-key type produced by {@link getFindInstantOpenByUuidQueryKey}. */
export type FindInstantOpenByUuidQueryKey = ReturnType<typeof getFindInstantOpenByUuidQueryKey>;

/** Options accepted by {@link findInstantOpenByUuidQueryOptions}: the action's parameters and TanStack overrides. */
export type FindInstantOpenByUuidOptions = Compute<
  FindInstantOpenByUuidParameters &
    QueryParameter<FindInstantOpenByUuidData, Error, FindInstantOpenByUuidData, FindInstantOpenByUuidQueryKey>
>;

/** TanStack Query options returned by {@link findInstantOpenByUuidQueryOptions}. */
export type FindInstantOpenByUuidQueryOptions = SymmioQueryOptions<
  FindInstantOpenByUuidData,
  Error,
  FindInstantOpenByUuidData,
  FindInstantOpenByUuidQueryKey
>;

/**
 * Build TanStack Query options for {@link findInstantOpenByUuid}. There is no
 * default polling: pass `query.refetchInterval` while the open's outcome is
 * unknown, and stop once it is found or its deadline has been indexed.
 *
 * @param config - The SDK config.
 * @param options - Query parameters and TanStack overrides.
 * @returns Options to pass to `useQuery` / `queryClient.fetchQuery`.
 *
 * @example
 * ```ts
 * useQuery(
 *   findInstantOpenByUuidQueryOptions(config, {
 *     partyA: "0xsub…",
 *     uuid,
 *     query: { refetchInterval: 3_000 },
 *   }),
 * );
 * ```
 */
export function findInstantOpenByUuidQueryOptions(
  config: Config,
  options: FindInstantOpenByUuidOptions,
): FindInstantOpenByUuidQueryOptions {
  return {
    ...options.query,
    queryKey: getFindInstantOpenByUuidQueryKey({
      chainId: options.chainId,
      solverId: options.solverId,
      partyA: options.partyA,
      uuid: options.uuid,
      appName: options.appName,
      configKey: config.getChainConfigKey(options.chainId),
    }),
    enabled: options.query?.enabled ?? true,
    queryFn: () =>
      findInstantOpenByUuid(config, {
        chainId: options.chainId,
        solverId: options.solverId,
        partyA: options.partyA,
        uuid: options.uuid,
        appName: options.appName,
        timeoutMs: options.timeoutMs,
      }),
  };
}
