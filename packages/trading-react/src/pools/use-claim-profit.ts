"use client";

import {
  claimProfitMutationOptions,
  isClaimInProgressError,
  type ClaimProfitParameters,
  type ClaimProfitReturnType,
  type ConfigParameter,
} from "@symmio/trading-core";
import { useMutation, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import { normalizeSymmError } from "../errors/normalize-symm-error";
import type { SymmioRequestError } from "../errors/symmio-request-error";
import { useSymmioChainId } from "../provider/use-symmio-chain-id";
import { useSymmioConfig } from "../provider/use-symmio-config";
import { invalidateClaimReads } from "./invalidate-claim-reads";
import { isClaimOutcomeUnknown } from "./is-claim-outcome-unknown";

/** Parameters for {@link useClaimProfit}: just an optional `config`. */
export type UseClaimProfitParameters = ConfigParameter;

/**
 * Variables for the {@link useClaimProfit} mutation — the same shape as core's
 * {@link ClaimProfitParameters}.
 *
 * `accessToken`, `tokenContractAddress`, `depositChain`, `accountAddress`, and
 * `amount` are required; `chainId` defaults to the connected chain when omitted. Send
 * `expectedFee` and `idempotencyKey` too where `useListingConfig` reports `claimFeeUsdc`.
 */
export type ClaimProfitVariables = ClaimProfitParameters;

/**
 * Return type of {@link useClaimProfit}: resolves to the accepted
 * `PoolClaimResult` on success, or a normalized error.
 */
export type UseClaimProfitReturnType = UseMutationResult<
  ClaimProfitReturnType,
  SymmioRequestError,
  ClaimProfitVariables
>;

/**
 * Claim a pool's accrued LP rewards as USDC — POST the claim to the listing
 * backend in one call.
 *
 * The mutation POSTs the USDC `amount`, the pool's `tokenContractAddress`, the
 * `depositChain` (the pool's `chainId`), and the `accountAddress` sub-account to
 * credit, authed with the caller's Bearer `accessToken` (mint it with
 * {@link useAuthenticateListing}). The claim is asynchronous: success means the request
 * was **accepted** and resolves to a `PoolClaimResult` with its `claimRequestId`; the USDC
 * is paid later. Follow it with {@link usePoolClaim} and report success only when the
 * status is `completed`.
 *
 * On success the hook refreshes the claim summary, the pool balances and the claim history
 * ({@link invalidateClaimReads}). It does the same when a claim for this pool is already
 * running ({@link isClaimInProgressError}), and when no answer came back (a timeout or a
 * `5xx`), because the claim may have been accepted. A running claim then shows up instead of
 * a stale balance.
 *
 * Cap `amount` at the pool's `claimableReward` from {@link useUserProfit} — the
 * service rejects an over-claim — and, where `useListingConfig` reports
 * `minimumClaimUsdc`, do not send less than it. Pools is **chain-level** — `mutate` /
 * `mutateAsync` reject with a normalized {@link SymmioRequestError}
 * (`LISTING_NOT_CONFIGURED`) on a chain with no listing backend, and a bad or
 * expired token comes back as a `CLAIM_PROFIT_FAILED` `401`. Failures are
 * normalized to {@link SymmioRequestError}.
 *
 * @example
 * ```tsx
 * const claim = useClaimProfit();
 * const { data: listing } = useListingConfig();
 * const { data: profit } = useUserProfit({ accessToken, tokenContractAddress });
 *
 * claim.mutate({
 *   accessToken, // from useAuthenticateListing
 *   tokenContractAddress,
 *   depositChain: market.chainId,
 *   accountAddress: "0xSubAccount…",
 *   amount: profit?.claimableReward ?? 0n,
 *   expectedFee: listing?.claimFeeUsdc ?? undefined, // the fee the user confirmed
 *   idempotencyKey, // created when the user confirmed, and sent again on a retry
 * });
 * ```
 */
export function useClaimProfit(parameters: UseClaimProfitParameters = {}): UseClaimProfitReturnType {
  const config = useSymmioConfig(parameters);
  const chainId = useSymmioChainId();
  const queryClient = useQueryClient();
  const options = claimProfitMutationOptions(config);

  return useMutation({
    ...options,
    mutationFn: async (variables: ClaimProfitVariables): Promise<ClaimProfitReturnType> => {
      try {
        return await options.mutationFn({ ...variables, chainId: variables.chainId ?? chainId });
      } catch (err) {
        throw normalizeSymmError(err);
      }
    },
    // The rewards are reserved as soon as the claim is accepted. A claim that is already
    // running (409 / 52) leaves the same state behind.
    onSuccess: () => void invalidateClaimReads(queryClient),
    onError: (error) => {
      if (isClaimInProgressError(error) || isClaimOutcomeUnknown(error)) void invalidateClaimReads(queryClient);
    },
  }) as UseClaimProfitReturnType;
}
