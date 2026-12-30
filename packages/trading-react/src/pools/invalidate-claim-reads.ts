import type { QueryClient } from "@tanstack/react-query";

/**
 * Refetch the reads a claim changes: what can be claimed (`getClaimSummary`), the
 * claimable and claimed balances of each pool (`getUserProfit`) and the claim list
 * (`getClaimHistory`).
 *
 * The claim hooks call it for you. {@link useClaimProfit} and {@link useClaimAllProfits} call it
 * when a claim is accepted, or may have been, because the rewards are reserved at once, and when
 * it is refused because the fee changed. {@link useClaimProfit} also does when a claim for the pool is
 * already running, and after a `400`.
 * {@link usePoolClaim} and {@link useClaimAllOperation} call it once more, when they first see the
 * claim settled, because only then are the rewards paid, or claimable again. Call it yourself
 * when you follow a claim without those hooks. The payout also changes the balance of the
 * sub-account: those two hooks refresh it as well, this function does not.
 *
 * @param queryClient - The active TanStack query client.
 * @returns Resolves when the matching queries are marked stale and the ones on screen were read again.
 */
export async function invalidateClaimReads(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ["getClaimSummary"] }),
    queryClient.invalidateQueries({ queryKey: ["getUserProfit"] }),
    queryClient.invalidateQueries({ queryKey: ["getClaimHistory"] }),
  ]);
}
