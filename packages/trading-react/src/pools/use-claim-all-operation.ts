"use client";

import {
  getClaimAllOperationQueryOptions,
  isClaimAllSettled,
  type ConfigParameter,
  type GetClaimAllOperationOptions,
  type GetClaimAllOperationReturnType,
} from "@symmio/trading-core";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { normalizeSymmError } from "../errors/normalize-symm-error";
import type { SymmioRequestError } from "../errors/symmio-request-error";
import { useSymmioChainId } from "../provider/use-symmio-chain-id";
import { useSymmioConfig } from "../provider/use-symmio-config";
import { useInvalidateSettledClaim } from "./use-invalidate-settled-claim";

/** Parameters for {@link useClaimAllOperation}: the core query options plus an optional `config`. */
export type UseClaimAllOperationParameters = GetClaimAllOperationOptions & ConfigParameter;

/** Return type of {@link useClaimAllOperation}: the operation with one page of pool results. */
export type UseClaimAllOperationReturnType = UseQueryResult<GetClaimAllOperationReturnType, SymmioRequestError>;

/**
 * Follow a Claim All operation to its outcome.
 *
 * **Polls on its own**: every 5 seconds while a claim is in progress, every 60 seconds when
 * the claims left on the page are `delayed` (manual review) or after a failed read, and not at all
 * once the operation has settled. A failed read is not a failed claim: the last known result
 * stays in `data`. Pass `query.refetchInterval` only to override the cadence.
 *
 * Off while `accessToken` or `operationId` is empty, so the hook can mount before there is
 * an operation. The status and the counters cover every pool, `items` is one page.
 *
 * When it first sees the operation settled, it refreshes the claim summary, the pool
 * balances and the claim history once ({@link invalidateClaimReads}), and the sub-account
 * balances ({@link useAccountBalanceOf}, {@link useAccountBalanceInfo}).
 *
 * Report success only on `completed`, or for the paid pools on `partial`: `failed` and
 * `skipped` operations are settled too, and paid nothing.
 *
 * When another wallet signs in, call `claimAll.reset()`, or give the component a `key` per wallet:
 * a mutation keeps its last answer, so the example would go on with the previous wallet's claim.
 * Pass `userAddress` to both reads as well, or the summary of the previous wallet names its claim.
 *
 * @example
 * ```tsx
 * // `wallet` is the one that signed in for this token.
 * const claimAll = useClaimAllProfits();
 * const { data: summary } = useClaimSummary({ accessToken, userAddress: wallet });
 * // The one just started. Before this page sends a claim, the latest one: that can be an old one, so
 * // show its `time`. It is not the result of a new claim that has no answer yet or was refused.
 * const operationId = (claimAll.isIdle ? summary?.latestOperationId : claimAll.data?.operationId) ?? "";
 * const { data: operation } = useClaimAllOperation({ accessToken, userAddress: wallet, operationId });
 * ```
 */
export function useClaimAllOperation(parameters: UseClaimAllOperationParameters): UseClaimAllOperationReturnType {
  const config = useSymmioConfig(parameters);
  const chainId = useSymmioChainId();
  const claimChainId = parameters.chainId ?? chainId;
  const options = getClaimAllOperationQueryOptions(config, { ...parameters, chainId: claimChainId });

  const result = useQuery({
    ...options,
    queryFn: async () => {
      try {
        return await options.queryFn();
      } catch (err) {
        throw normalizeSymmError(err);
      }
    },
  }) as UseClaimAllOperationReturnType;

  // Placeholder data can belong to the operation or page shown before this one.
  const operation = result.isPlaceholderData ? undefined : result.data;
  useInvalidateSettledClaim(
    parameters.operationId,
    operation !== undefined && isClaimAllSettled(operation),
    config.getChainConfigKey(claimChainId),
  );

  return result;
}
