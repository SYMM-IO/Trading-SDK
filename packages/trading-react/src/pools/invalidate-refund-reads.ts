import type { QueryClient } from "@tanstack/react-query";

/**
 * Refetch the reads a refund changes: the user's transaction lists
 * (`getUserTransactions`), the pools' public transaction lists
 * (`getPoolTransactions`) and the user's pools view (`getUserListingMarkets`).
 *
 * {@link useRefundMarket} calls it when a request is accepted, so mounted views
 * show the deposits as `refunding`. The payment comes later, so call it again
 * when the refund settles — the history shows `refund`, or `rejected` again after
 * a failed payment, or a `refund_completed` / `refund_failed` notification
 * arrives. A view that polls only one read (such as `usePoolPosition`) otherwise
 * leaves the other lists on `refunding`.
 *
 * @param queryClient - The active TanStack query client.
 * @returns Resolves when the matching queries have been marked stale.
 */
export async function invalidateRefundReads(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ["getUserTransactions"] }),
    queryClient.invalidateQueries({ queryKey: ["getPoolTransactions"] }),
    queryClient.invalidateQueries({ queryKey: ["getUserListingMarkets"] }),
  ]);
}
