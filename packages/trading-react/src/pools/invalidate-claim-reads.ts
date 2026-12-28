import type { QueryClient } from "@tanstack/react-query";

/**
 * Refetch the reads a claim changes: what can be claimed (`getClaimSummary`), the
 * claimable and claimed balances of each pool (`getUserProfit`) and the claim list
 * (`getClaimHistory`).
 *
 * The claim hooks call it for you, twice per claim. {@link useClaimProfit} and
 * {@link useClaimAllProfits} call it when a claim is accepted, or may have been, because the
 * rewards are reserved at once. {@link usePoolClaim} and {@link useClaimAllOperation} call it when
 * the claim settles, because only then are the rewards paid, or claimable again. Call it
 * yourself when you follow a claim without those hooks.
 *
 * @param queryClient - The active TanStack query client.
 * @returns Resolves when the matching queries have been marked stale.
 */
export async function invalidateClaimReads(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ["getClaimSummary"] }),
    queryClient.invalidateQueries({ queryKey: ["getUserProfit"] }),
    queryClient.invalidateQueries({ queryKey: ["getClaimHistory"] }),
  ]);
}
