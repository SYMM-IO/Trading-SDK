import type { Config } from "../../core/config";
import type { Compute, ConfigKeyParameter } from "../../shared/types/properties";
import type { QueryParameter, SymmioQueryOptions } from "../../shared/types/query";
import { filterQueryOptions } from "../../shared/utils/query";
import { claimPollDelay, shouldRetryClaimRead, type ClaimPollPhase } from "../claim-poll-delay";
import { PoolClaimStatus, type PoolClaim } from "../types";
import { getPoolClaim, type GetPoolClaimParameters } from "./get-pool-claim";
import { isPoolClaimSettled } from "./is-pool-claim-settled";

/** Data resolved by the {@link getPoolClaimQueryOptions} query. */
export type GetPoolClaimData = PoolClaim;

/**
 * Build the TanStack Query key for {@link getPoolClaimQueryOptions}. The bearer
 * `accessToken` is dropped from the key: it is a credential, not a cache dimension. Only
 * `userAddress` names the user.
 *
 * @param options - The action's parameters plus the resolved config key.
 * @returns A stable, hashable query key.
 */
export function getPoolClaimQueryKey(options: Compute<GetPoolClaimParameters & ConfigKeyParameter>) {
  return ["getPoolClaim", filterQueryOptions(options)] as const;
}

/** Query-key type produced by {@link getPoolClaimQueryKey}. */
export type GetPoolClaimQueryKey = ReturnType<typeof getPoolClaimQueryKey>;

/**
 * Options accepted by {@link getPoolClaimQueryOptions}: the action's parameters and
 * TanStack overrides.
 */
export type GetPoolClaimOptions = Compute<
  GetPoolClaimParameters & QueryParameter<GetPoolClaimData, Error, GetPoolClaimData, GetPoolClaimQueryKey>
>;

/** TanStack Query options returned by {@link getPoolClaimQueryOptions}. */
export type GetPoolClaimQueryOptions = SymmioQueryOptions<
  GetPoolClaimData,
  Error,
  GetPoolClaimData,
  GetPoolClaimQueryKey
>;

function pollPhase(claim: PoolClaim | undefined): ClaimPollPhase | undefined {
  if (!claim) return undefined;
  if (isPoolClaimSettled(claim)) return "settled";
  return claim.status === PoolClaimStatus.DELAYED ? "delayed" : "moving";
}

/**
 * Build TanStack Query options for {@link getPoolClaim}: follow one claim to its outcome.
 *
 * **Polls by default**: every 5 seconds while the claim is `processing`, every 60 seconds
 * while it is `delayed` (manual review) or after a failed read, and not at all once it is
 * `completed` or `failed`. Pass `query.refetchInterval` to use your own cadence.
 *
 * A read that got no usable answer (a lost connection, a `404`, a `408` or a `5xx`) is first tried
 * again a few times, unless the service sent a `Retry-After`. If the claim is still a `404` then,
 * polling stops. Pass `query.retry` to change the retries.
 *
 * Disabled while `accessToken` or `claimRequestId` is empty, so it can be built before
 * there is a claim.
 *
 * @param config - The SDK config.
 * @param options - The action's parameters and TanStack overrides.
 * @returns Options to pass to `useQuery` / `queryClient.fetchQuery`.
 *
 * @example
 * ```ts
 * useQuery(getPoolClaimQueryOptions(config, { accessToken, claimRequestId: receipt.claimRequestId }));
 * ```
 */
export function getPoolClaimQueryOptions(config: Config, options: GetPoolClaimOptions): GetPoolClaimQueryOptions {
  const { query } = options;

  return {
    ...query,
    queryKey: getPoolClaimQueryKey({
      ...options,
      configKey: config.getChainConfigKey(options.chainId),
    }),
    enabled: options.accessToken.length > 0 && options.claimRequestId.length > 0 ? (query?.enabled ?? true) : false,
    queryFn: () =>
      getPoolClaim(config, {
        chainId: options.chainId,
        accessToken: options.accessToken,
        claimRequestId: options.claimRequestId,
      }),
    refetchInterval: query?.refetchInterval ?? ((q) => claimPollDelay(pollPhase(q.state.data), q.state.error)),
    retry: query?.retry ?? shouldRetryClaimRead,
  };
}
