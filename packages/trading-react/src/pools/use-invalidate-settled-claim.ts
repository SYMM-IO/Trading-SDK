import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { invalidateClaimReads } from "./invalidate-claim-reads";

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
  const refreshedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!settled || refreshedFor.current === claimId) return;
    refreshedFor.current = claimId;
    void invalidateClaimReads(queryClient);
  }, [claimId, settled, queryClient]);
}
