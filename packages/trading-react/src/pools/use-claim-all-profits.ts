"use client";

import {
  claimAllProfitsMutationOptions,
  isClaimFeeChangedError,
  type ClaimAllProfitsParameters,
  type ClaimAllProfitsReturnType,
  type ConfigParameter,
} from "@symmio/trading-core";
import { useMutation, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import { normalizeSymmError } from "../errors/normalize-symm-error";
import type { SymmioRequestError } from "../errors/symmio-request-error";
import { useSymmioChainId } from "../provider/use-symmio-chain-id";
import { useSymmioConfig } from "../provider/use-symmio-config";
import { invalidateClaimReads } from "./invalidate-claim-reads";
import { isClaimOutcomeUnknown } from "./is-claim-outcome-unknown";

/** Parameters for {@link useClaimAllProfits}: just an optional `config`. */
export type UseClaimAllProfitsParameters = ConfigParameter;

/**
 * Variables for the {@link useClaimAllProfits} mutation — the same shape as core's
 * {@link ClaimAllProfitsParameters}.
 *
 * `accessToken`, `accountAddress`, `idempotencyKey` and `expectedFee` are required;
 * `chainId` defaults to the connected chain when omitted.
 */
export type ClaimAllProfitsVariables = ClaimAllProfitsParameters;

/**
 * Return type of {@link useClaimAllProfits}: resolves to the accepted
 * `PoolClaimAllOperation`, or a normalized error.
 */
export type UseClaimAllProfitsReturnType = UseMutationResult<
  ClaimAllProfitsReturnType,
  SymmioRequestError,
  ClaimAllProfitsVariables
>;

/**
 * Claim the signed-in user's rewards from every eligible pool with one request and one
 * payout to `accountAddress`.
 *
 * The claim is asynchronous: success means the request was **accepted** and resolves to an
 * operation, usually `processing`. Follow it with {@link useClaimAllOperation} and report
 * success only when it says so.
 *
 * Create `idempotencyKey` once per user confirmation and send the same one when you retry
 * after a timeout, so a lost response cannot start a second payout. `expectedFee` is the
 * `claimFeeUsdc` from {@link useClaimSummary} that the user confirmed.
 *
 * On success the hook refreshes the claim summary, the pool balances and the claim history
 * ({@link invalidateClaimReads}). It does the same when no answer came back (a timeout or a
 * `5xx`), because the claim may have been accepted, and when the service refuses the claim
 * because the fee changed ({@link isClaimFeeChangedError}). It then refreshes
 * {@link useListingConfig} too, and the claim stays pending while the summary is read, so the new
 * fee is on screen before the user can confirm again.
 *
 * Pools is **chain-level** — `mutate` / `mutateAsync` reject with a normalized
 * {@link SymmioRequestError} (`LISTING_NOT_CONFIGURED`) on a chain with no listing
 * backend. The other failures come back as `CLAIM_ALL_PROFITS_FAILED` with the service's
 * status and body.
 *
 * @example
 * ```tsx
 * const { data: summary } = useClaimSummary({ accessToken });
 * const claimAll = useClaimAllProfits();
 *
 * function onConfirm() {
 *   if (!summary) return;
 *   claimAll.mutate({
 *     accessToken, // from useAuthenticateListing
 *     accountAddress: "0xSubAccount…",
 *     idempotencyKey: crypto.randomUUID(), // a new one for every confirmation
 *     expectedFee: summary.claimFeeUsdc,
 *   });
 * }
 *
 * // No answer came back: repeat the same request, with its key and its account.
 * function onSendAgain() {
 *   if (claimAll.variables) claimAll.mutate({ ...claimAll.variables, accessToken });
 * }
 * ```
 */
export function useClaimAllProfits(parameters: UseClaimAllProfitsParameters = {}): UseClaimAllProfitsReturnType {
  const config = useSymmioConfig(parameters);
  const chainId = useSymmioChainId();
  const queryClient = useQueryClient();
  const options = claimAllProfitsMutationOptions(config);

  return useMutation({
    ...options,
    mutationFn: async (variables: ClaimAllProfitsVariables): Promise<ClaimAllProfitsReturnType> => {
      try {
        return await options.mutationFn({ ...variables, chainId: variables.chainId ?? chainId });
      } catch (err) {
        throw normalizeSymmError(err);
      }
    },
    // The rewards are reserved as soon as the claim is accepted.
    onSuccess: () => void invalidateClaimReads(queryClient),
    onError: async (error) => {
      const isFeeChanged = isClaimFeeChangedError(error);
      if (isFeeChanged || isClaimOutcomeUnknown(error)) void invalidateClaimReads(queryClient);
      if (!isFeeChanged) return;
      void queryClient.invalidateQueries({ queryKey: ["getListingConfig"] });
      // Awaited, so the claim stays pending while the fee to confirm is read. The refresh above has
      // started that read: join it instead of sending another.
      await queryClient.refetchQueries({ queryKey: ["getClaimSummary"], type: "active" }, { cancelRefetch: false });
    },
  }) as UseClaimAllProfitsReturnType;
}
