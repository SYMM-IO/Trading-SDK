import type { Config } from "../../core/config";
import type { Compute, ConfigKeyParameter } from "../../shared/types/properties";
import type { QueryParameter, SymmioQueryOptions } from "../../shared/types/query";
import { filterQueryOptions } from "../../shared/utils/query";
import { claimPollDelay, shouldRetryClaimRead, type ClaimPollPhase } from "../claim-poll-delay";
import { PoolClaimAllItemStatus, type PoolClaimAllOperation } from "../types";
import { claimAllProfits, type ClaimAllProfitsParameters, type ClaimAllProfitsReturnType } from "./claim-all-profits";
import {
  getClaimAllOperation,
  type GetClaimAllOperationParameters,
  type GetClaimAllOperationReturnType,
} from "./get-claim-all-operation";
import { isClaimAllSettled } from "./is-claim-all-settled";

/**
 * Build TanStack Mutation options for {@link claimAllProfits}. The mutation resolves once
 * the claim is accepted; the payout follows later.
 *
 * Never retried on its own, whatever the query client's default is: most failures here are
 * refusals, and only the user can confirm a claim again. To repeat a request whose answer was
 * lost, send the same variables, with the same `idempotencyKey`.
 *
 * @param config - The SDK config.
 * @returns Options to pass to `useMutation`.
 *
 * @example
 * ```ts
 * const { mutateAsync } = useMutation(claimAllProfitsMutationOptions(config));
 * const operation = await mutateAsync({ accessToken, accountAddress, idempotencyKey, expectedFee });
 * ```
 */
export function claimAllProfitsMutationOptions(config: Config) {
  return {
    mutationKey: ["claimAllProfits"] as const,
    retry: false as const,
    mutationFn: (variables: ClaimAllProfitsParameters): Promise<ClaimAllProfitsReturnType> =>
      claimAllProfits(config, variables),
  };
}

/** Data resolved by the {@link getClaimAllOperationQueryOptions} query. */
export type GetClaimAllOperationData = GetClaimAllOperationReturnType;

/**
 * Build the TanStack Query key for {@link getClaimAllOperationQueryOptions}. The bearer
 * `accessToken` is dropped from the key: it is a credential, not a cache dimension. Only
 * `userAddress` names the user.
 *
 * @param options - The action's parameters plus the resolved config key.
 * @returns A stable, hashable query key.
 */
export function getClaimAllOperationQueryKey(options: Compute<GetClaimAllOperationParameters & ConfigKeyParameter>) {
  return ["getClaimAllOperation", filterQueryOptions(options)] as const;
}

/** Query-key type produced by {@link getClaimAllOperationQueryKey}. */
export type GetClaimAllOperationQueryKey = ReturnType<typeof getClaimAllOperationQueryKey>;

/**
 * Options accepted by {@link getClaimAllOperationQueryOptions}: the action's parameters
 * and TanStack overrides.
 */
export type GetClaimAllOperationOptions = Compute<
  GetClaimAllOperationParameters &
    QueryParameter<GetClaimAllOperationData, Error, GetClaimAllOperationData, GetClaimAllOperationQueryKey>
>;

/** TanStack Query options returned by {@link getClaimAllOperationQueryOptions}. */
export type GetClaimAllOperationQueryOptions = SymmioQueryOptions<
  GetClaimAllOperationData,
  Error,
  GetClaimAllOperationData,
  GetClaimAllOperationQueryKey
>;

/**
 * An operation's polling phase. `items` is one page while the counters cover every page, so
 * the page decides: one payout covers every pool, so a page with delayed claims and none in
 * progress means the payout is in review.
 */
function pollPhase(operation: PoolClaimAllOperation | undefined): ClaimPollPhase | undefined {
  if (!operation) return undefined;
  if (isClaimAllSettled(operation)) return "settled";
  const shows = (status: PoolClaimAllItemStatus) => operation.items.some((item) => item.status === status);
  return shows(PoolClaimAllItemStatus.DELAYED) && !shows(PoolClaimAllItemStatus.PROCESSING) ? "delayed" : "moving";
}

/**
 * Build TanStack Query options for {@link getClaimAllOperation}.
 *
 * **Polls by default**, because an operation is a workflow and not a value: every 5
 * seconds while a claim is in progress, every 60 seconds when the claims left on the page
 * are `delayed` (manual review) or after a failed read, and not at all once the operation
 * has settled. A failed read is not a failed claim: the last known result stays in
 * `data`. Pass `query.refetchInterval` to use your own cadence.
 *
 * A read that got no usable answer (a lost connection, a `404`, a `408` or a `5xx`) is first tried
 * again a few times, unless the service sent a `Retry-After`. If the claim is still a `404` then,
 * polling stops. Pass `query.retry` to change the retries.
 *
 * Disabled while `accessToken` or `operationId` is empty, so it can be built before
 * there is an operation.
 *
 * @param config - The SDK config.
 * @param options - The action's parameters and TanStack overrides.
 * @returns Options to pass to `useQuery` / `queryClient.fetchQuery`.
 *
 * @example
 * ```ts
 * useQuery(getClaimAllOperationQueryOptions(config, { accessToken, operationId }));
 * ```
 */
export function getClaimAllOperationQueryOptions(
  config: Config,
  options: GetClaimAllOperationOptions,
): GetClaimAllOperationQueryOptions {
  const { query } = options;

  return {
    ...query,
    queryKey: getClaimAllOperationQueryKey({
      ...options,
      configKey: config.getChainConfigKey(options.chainId),
    }),
    enabled: options.accessToken.length > 0 && options.operationId.length > 0 ? (query?.enabled ?? true) : false,
    queryFn: () =>
      getClaimAllOperation(config, {
        chainId: options.chainId,
        accessToken: options.accessToken,
        operationId: options.operationId,
        start: options.start,
        size: options.size,
      }),
    refetchInterval: query?.refetchInterval ?? ((q) => claimPollDelay(pollPhase(q.state.data), q.state.error)),
    retry: query?.retry ?? shouldRetryClaimRead,
  };
}
