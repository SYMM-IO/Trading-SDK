import type { Config } from "../../core/config";
import type { Compute, ConfigKeyParameter } from "../../shared/types/properties";
import type { QueryParameter, SymmioQueryOptions } from "../../shared/types/query";
import { filterQueryOptions } from "../../shared/utils/query";
import { shouldRetryClaimRead } from "../claim-poll-delay";
import { getClaimSummary, type GetClaimSummaryParameters, type GetClaimSummaryReturnType } from "./get-claim-summary";

/** Data resolved by the {@link getClaimSummaryQueryOptions} query. */
export type GetClaimSummaryData = GetClaimSummaryReturnType;

/**
 * Build the TanStack Query key for {@link getClaimSummaryQueryOptions}.
 *
 * The bearer `accessToken` is dropped from the key: it is a credential, not a cache
 * dimension. Only `userAddress` names the user. Without it, reset the query when another
 * wallet signs in.
 *
 * @param options - The action's parameters plus the resolved config key.
 * @returns A stable, hashable query key.
 */
export function getClaimSummaryQueryKey(options: Compute<GetClaimSummaryParameters & ConfigKeyParameter>) {
  return ["getClaimSummary", filterQueryOptions(options)] as const;
}

/** Query-key type produced by {@link getClaimSummaryQueryKey}. */
export type GetClaimSummaryQueryKey = ReturnType<typeof getClaimSummaryQueryKey>;

/**
 * Options accepted by {@link getClaimSummaryQueryOptions}: the action's parameters and
 * TanStack overrides.
 */
export type GetClaimSummaryOptions = Compute<
  GetClaimSummaryParameters & QueryParameter<GetClaimSummaryData, Error, GetClaimSummaryData, GetClaimSummaryQueryKey>
>;

/** TanStack Query options returned by {@link getClaimSummaryQueryOptions}. */
export type GetClaimSummaryQueryOptions = SymmioQueryOptions<
  GetClaimSummaryData,
  Error,
  GetClaimSummaryData,
  GetClaimSummaryQueryKey
>;

/** A `404` says that the deployment has no claim summary. Asking again would not change that. */
function shouldRetryClaimSummary(failureCount: number, error: Error): boolean {
  return (error as { status?: unknown }).status !== 404 && shouldRetryClaimRead(failureCount, error);
}

/**
 * Build TanStack Query options for {@link getClaimSummary}. Disabled while
 * `accessToken` is empty.
 *
 * A read that got no usable answer (a lost connection, a `408` or a `5xx`) is tried again a few
 * times, unless the service sent a `Retry-After`. A refusal is not, so a deployment without a
 * claim summary (`422` or `404`) is known after one request. Pass `query.retry` to change this.
 *
 * @param config - The SDK config.
 * @param options - The action's parameters (including the required `accessToken`) and TanStack overrides.
 * @returns Options to pass to `useQuery` / `queryClient.fetchQuery`.
 *
 * @example
 * ```ts
 * useQuery(getClaimSummaryQueryOptions(config, { accessToken }));
 * ```
 */
export function getClaimSummaryQueryOptions(
  config: Config,
  options: GetClaimSummaryOptions,
): GetClaimSummaryQueryOptions {
  return {
    ...options.query,
    queryKey: getClaimSummaryQueryKey({
      ...options,
      configKey: config.getChainConfigKey(options.chainId),
    }),
    enabled: options.accessToken.length > 0 ? (options.query?.enabled ?? true) : false,
    queryFn: () =>
      getClaimSummary(config, {
        chainId: options.chainId,
        accessToken: options.accessToken,
        start: options.start,
        size: options.size,
      }),
    retry: options.query?.retry ?? shouldRetryClaimSummary,
  };
}
