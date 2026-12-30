"use client";

import {
  getPoolClaimQueryOptions,
  isPoolClaimSettled,
  type ConfigParameter,
  type GetPoolClaimOptions,
  type PoolClaim,
} from "@symmio/trading-core";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { normalizeSymmError } from "../errors/normalize-symm-error";
import type { SymmioRequestError } from "../errors/symmio-request-error";
import { useSymmioChainId } from "../provider/use-symmio-chain-id";
import { useSymmioConfig } from "../provider/use-symmio-config";
import { useInvalidateSettledClaim } from "./use-invalidate-settled-claim";

/** Parameters for {@link usePoolClaim}: the core query options plus an optional `config`. */
export type UsePoolClaimParameters = GetPoolClaimOptions & ConfigParameter;

/** Return type of {@link usePoolClaim}: the claim with its current status. */
export type UsePoolClaimReturnType = UseQueryResult<PoolClaim, SymmioRequestError>;

/**
 * Follow one pool claim to its outcome, by the `claimRequestId` of
 * {@link useClaimProfit}'s receipt.
 *
 * **Polls on its own**: every 5 seconds while the claim is `processing`, every 60 seconds
 * while it is `delayed` (manual review) or after a failed read, and not at all once it is
 * `completed` or `failed`. Pass `query.refetchInterval` only to override the cadence.
 *
 * Off while `accessToken` or `claimRequestId` is empty, so the hook can mount before there
 * is a claim. When it first sees the claim settled, it refreshes the claim summary, the
 * pool balances and the claim history once ({@link invalidateClaimReads}), and the sub-account
 * balances ({@link useAccountBalanceOf}, {@link useAccountBalanceInfo}).
 *
 * When another wallet signs in, call `claim.reset()`, or give the component a `key` per wallet: a
 * mutation keeps its last answer, so the example would go on with the previous wallet's claim.
 *
 * @example
 * ```tsx
 * const claim = useClaimProfit();
 * const { data } = usePoolClaim({ accessToken, claimRequestId: claim.data?.claimRequestId ?? "" });
 * const paid = data?.status === PoolClaimStatus.COMPLETED;
 * ```
 */
export function usePoolClaim(parameters: UsePoolClaimParameters): UsePoolClaimReturnType {
  const config = useSymmioConfig(parameters);
  const chainId = useSymmioChainId();
  const claimChainId = parameters.chainId ?? chainId;
  const options = getPoolClaimQueryOptions(config, { ...parameters, chainId: claimChainId });

  const result = useQuery({
    ...options,
    queryFn: async () => {
      try {
        return await options.queryFn();
      } catch (err) {
        throw normalizeSymmError(err);
      }
    },
  }) as UsePoolClaimReturnType;

  // Placeholder data can belong to the claim shown before this one.
  const claim = result.isPlaceholderData ? undefined : result.data;
  useInvalidateSettledClaim(
    parameters.claimRequestId,
    claim !== undefined && isPoolClaimSettled(claim),
    config.getChainConfigKey(claimChainId),
  );

  return result;
}
