"use client";

import {
  claimProfitMutationOptions,
  isClaimFeeChangedError,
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
 * running ({@link isClaimInProgressError}), when no answer came back (a timeout or a `5xx`),
 * because the claim may have been accepted, and when the service refuses the request itself
 * (`400`), because the claimable reward may have changed. A running claim or the new reward then
 * shows up instead of a stale balance. When the service refuses the claim because the fee changed
 * ({@link isClaimFeeChangedError}), it also refreshes {@link useListingConfig}, and the claim stays
 * pending until that is done: ask the user to confirm the new fee, and send it with a new
 * `idempotencyKey`.
 *
 * Cap `amount` at the pool's `claimableReward` from {@link useUserProfit} — the
 * service rejects an over-claim. It rounds `amount` down to six decimals, and refuses the
 * result when it is zero, below the `minimumClaimUsdc` of {@link useListingConfig}, or not
 * above `claimFeeUsdc`. Pools is **chain-level** — `mutate` /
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
 * function onConfirm() {
 *   if (!listing || !profit) return; // the fee is not known yet
 *   const { claimFeeUsdc } = listing;
 *   claim.mutate({
 *     accessToken, // from useAuthenticateListing
 *     tokenContractAddress,
 *     depositChain: market.chainId,
 *     accountAddress: "0xSubAccount…",
 *     amount: profit.claimableReward,
 *     // The fee the user confirmed, with a new key for this confirmation. Leave both out where
 *     // the service reports no fee.
 *     ...(claimFeeUsdc == null ? {} : { expectedFee: claimFeeUsdc, idempotencyKey: crypto.randomUUID() }),
 *   });
 * }
 *
 * // No answer came back: repeat the same request, with its key, amount and account. Without a key,
 * // look for the claim in useClaimHistory instead.
 * function onSendAgain() {
 *   if (claim.variables?.idempotencyKey) claim.mutate({ ...claim.variables, accessToken });
 * }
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
    onError: async (error) => {
      const isFeeChanged = isClaimFeeChangedError(error);
      // The service answers an amount above what is left to claim with a `400`.
      const isAmountRefused = error.status === 400;
      if (isFeeChanged || isAmountRefused || isClaimInProgressError(error) || isClaimOutcomeUnknown(error)) {
        void invalidateClaimReads(queryClient);
      }
      // Awaited, so the claim stays pending while the fee to confirm is read.
      if (isFeeChanged) await queryClient.invalidateQueries({ queryKey: ["getListingConfig"] });
    },
  }) as UseClaimProfitReturnType;
}
