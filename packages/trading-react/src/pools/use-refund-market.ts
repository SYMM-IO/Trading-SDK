"use client";

import {
  isRefundInProgressError,
  refundMarketMutationOptions,
  type ConfigParameter,
  type RefundMarketParameters,
  type RefundMarketReturnType,
} from "@symmio/trading-core";
import { useMutation, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import { normalizeSymmError } from "../errors/normalize-symm-error";
import type { SymmioRequestError } from "../errors/symmio-request-error";
import { useSymmioChainId } from "../provider/use-symmio-chain-id";
import { useSymmioConfig } from "../provider/use-symmio-config";
import { invalidateRefundReads } from "./invalidate-refund-reads";

/** Parameters for {@link useRefundMarket}: just an optional `config`. */
export type UseRefundMarketParameters = ConfigParameter;

/**
 * Variables for the {@link useRefundMarket} mutation — the same shape as core's
 * {@link RefundMarketParameters}.
 *
 * `accessToken`, `marketAddress`, `depositChain`, and `recipientAddress` are
 * required; `chainId` defaults to the connected chain when omitted.
 */
export type RefundMarketVariables = RefundMarketParameters;

/**
 * Return type of {@link useRefundMarket}: resolves to a `PoolRefundResult` (the
 * accepted request's `refundId`) on success, or a normalized error.
 */
export type UseRefundMarketReturnType = UseMutationResult<
  RefundMarketReturnType,
  SymmioRequestError,
  RefundMarketVariables
>;

/**
 * Request a refund of the caller's **rejected** deposits on a market — the funds
 * the listing service received and did not accept.
 *
 * The mutation POSTs the `marketAddress`, its `depositChain`, and the
 * `recipientAddress` to send the deposit to, authed with the caller's Bearer
 * `accessToken` (mint it with {@link useAuthenticateListing}). The market
 * can have any `marketStatus`; offer it when the position's `refundableToken` is
 * above zero and its `refundingToken` is zero. The refund is asynchronous: success
 * means the request was **accepted** and resolves to a `PoolRefundResult`
 * carrying its `refundId`; the payment is sent later. Only the wallet's
 * `rejected` deposits are refunded.
 *
 * On success the hook invalidates the user's transaction lists
 * (`getUserTransactions`, `getPoolTransactions`) and their pools view
 * (`getUserListingMarkets`) with {@link invalidateRefundReads}, so mounted views
 * refetch and show the deposits as `refunding`. It does the same when the request fails with `409` / `54`
 * ({@link isRefundInProgressError}): a refund is already in progress, for example
 * after a retry, so treat that error like an accepted request.
 *
 * The outcome arrives later through the deposit history (`refund`, or back to
 * `rejected` when the payment fails): poll it while `refundingToken` is above
 * zero, for example with `usePoolPosition`'s `refetchInterval`, and call
 * {@link invalidateRefundReads} once it settles so the other views follow. The
 * `refund_completed`, `refund_failed` and `refund_manual_review` listing
 * notifications ({@link useListingNotifications}) can update a view sooner, but
 * they are best effort and missed events are not resent.
 *
 * Pools is **chain-level** — `mutate` / `mutateAsync` reject with a normalized
 * {@link SymmioRequestError} (`LISTING_NOT_CONFIGURED`) on a chain with no listing
 * backend, and a bad or expired token comes back as a `REFUND_MARKET_FAILED`
 * `401`. A market that is not refundable is rejected by the service. Failures are
 * normalized to {@link SymmioRequestError}.
 *
 * @example
 * ```tsx
 * const refund = useRefundMarket();
 * refund.mutate({
 *   accessToken, // from useAuthenticateListing
 *   marketAddress: rejectedMarket.contractAddress,
 *   depositChain: rejectedMarket.chainId,
 *   recipientAddress: account.address,
 * });
 * ```
 */
export function useRefundMarket(parameters: UseRefundMarketParameters = {}): UseRefundMarketReturnType {
  const config = useSymmioConfig(parameters);
  const chainId = useSymmioChainId();
  const queryClient = useQueryClient();
  const options = refundMarketMutationOptions(config);

  return useMutation({
    ...options,
    mutationFn: async (variables: RefundMarketVariables): Promise<RefundMarketReturnType> => {
      try {
        return await options.mutationFn({ ...variables, chainId: variables.chainId ?? chainId });
      } catch (err) {
        throw normalizeSymmError(err);
      }
    },
    // An accepted refund moves the rejected deposits to `refunding` and updates
    // the market in the user's pools view. Invalidate each by key tag so mounted
    // views refetch — the caller does not refetch these by hand. A refund already
    // in progress (409 / 54) leaves the same state behind.
    onSuccess: () => void invalidateRefundReads(queryClient),
    onError: (error) => {
      if (isRefundInProgressError(error)) void invalidateRefundReads(queryClient);
    },
  }) as UseRefundMarketReturnType;
}
