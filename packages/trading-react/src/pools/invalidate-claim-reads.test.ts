import { QueryClient } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { invalidateClaimReads } from "./invalidate-claim-reads";

it("marks every read a claim changes as stale, and nothing else", async () => {
  const queryClient = new QueryClient();
  const keys = [
    ["getClaimSummary", { start: 0 }],
    ["getUserProfit", { tokenContractAddress: "0xPool" }],
    ["getClaimHistory", {}],
    ["getClaimAllOperation", { operationId: "operation-1" }],
  ];
  for (const key of keys) queryClient.setQueryData(key, 1);
  const spy = vi.spyOn(queryClient, "invalidateQueries");
  await invalidateClaimReads(queryClient);
  expect(spy).toHaveBeenCalledTimes(3);
  expect(keys.map((key) => queryClient.getQueryState(key)?.isInvalidated)).toEqual([true, true, true, false]);
});
