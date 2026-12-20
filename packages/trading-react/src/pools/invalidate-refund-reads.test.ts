import { QueryClient } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { invalidateRefundReads } from "./invalidate-refund-reads";

it("marks every read a refund changes as stale, and nothing else", async () => {
  const queryClient = new QueryClient();
  const keys = [
    ["getUserTransactions", { tokenAddress: "0xPool" }],
    ["getPoolTransactions", { tokenAddress: "0xPool" }],
    ["getUserListingMarkets", {}],
    ["getListingMarketDetail", {}],
  ];
  for (const key of keys) queryClient.setQueryData(key, 1);
  const spy = vi.spyOn(queryClient, "invalidateQueries");
  await invalidateRefundReads(queryClient);
  expect(spy).toHaveBeenCalledTimes(3);
  expect(keys.map((key) => queryClient.getQueryState(key)?.isInvalidated)).toEqual([true, true, true, false]);
});
