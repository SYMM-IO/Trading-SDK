import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { invalidateClaimReads } from "./invalidate-claim-reads";

/**
 * The settled claims each query client was already refreshed for. Kept with the client and not
 * in the component: a refresh can unmount the component that follows the claim, for example
 * behind a loading state, and its next mount would refresh again, without end.
 */
const refreshedClaims = new WeakMap<QueryClient, Set<string>>();

/**
 * Refresh the reads a claim changes, once per claim, when it is first seen settled.
 *
 * That includes a claim already settled on the first status read: a payout can finish
 * between the accepted request and that read, and the balances fetched in between would
 * otherwise keep showing it as running.
 *
 * @param claimId - The claim or operation being followed.
 * @param settled - Whether its last read shows a final status.
 *
 * @internal
 */
export function useInvalidateSettledClaim(claimId: string, settled: boolean): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!settled) return;
    const refreshed = refreshedClaims.get(queryClient) ?? new Set<string>();
    if (refreshed.has(claimId)) return;
    refreshedClaims.set(queryClient, refreshed.add(claimId));
    void invalidateClaimReads(queryClient);
  }, [claimId, settled, queryClient]);
}
