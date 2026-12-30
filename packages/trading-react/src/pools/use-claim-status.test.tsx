import { getAccountBalanceOfQueryKey, PoolClaimAllStatus, PoolClaimStatus } from "@symmio/trading-core";
import type { Query } from "@tanstack/react-query";
import { waitFor } from "@testing-library/react";
import { arbitrum, base } from "viem/chains";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockSymmioConfig, createTestQueryClient, renderHookWithProviders } from "../test/test-utils";

const { getClaimAllOperationQueryOptions, getPoolClaimQueryOptions } = vi.hoisted(() => ({
  getClaimAllOperationQueryOptions: vi.fn(),
  getPoolClaimQueryOptions: vi.fn(),
}));

vi.mock("@symmio/trading-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@symmio/trading-core")>();
  return { ...actual, getClaimAllOperationQueryOptions, getPoolClaimQueryOptions };
});

import { useClaimAllOperation } from "./use-claim-all-operation";
import { usePoolClaim } from "./use-pool-claim";

const { config } = createMockSymmioConfig();
const ACCOUNT = "0x00000000000000000000000000000000000000aa";

const FLOWS = [
  {
    name: "useClaimAllOperation",
    factory: getClaimAllOperationQueryOptions,
    useStatus: (id: string) => useClaimAllOperation({ config, accessToken: "t", operationId: id }),
    processing: PoolClaimAllStatus.PROCESSING,
    settled: [
      PoolClaimAllStatus.COMPLETED,
      PoolClaimAllStatus.PARTIAL,
      PoolClaimAllStatus.FAILED,
      PoolClaimAllStatus.SKIPPED,
    ],
  },
  {
    name: "usePoolClaim",
    factory: getPoolClaimQueryOptions,
    useStatus: (id: string) => usePoolClaim({ config, accessToken: "t", claimRequestId: id }),
    processing: PoolClaimStatus.PROCESSING,
    settled: [PoolClaimStatus.COMPLETED, PoolClaimStatus.FAILED],
  },
];

describe.each(FLOWS)("$name", ({ factory, useStatus, processing, settled }) => {
  /** Answer each read with the next status, polling fast until the last one. */
  function mockStatuses(statuses: string[]) {
    let reads = 0;
    const queryFn = vi.fn(async () => ({ status: statuses[Math.min(reads++, statuses.length - 1)] }));
    factory.mockImplementation((_config, options: { operationId?: string; claimRequestId?: string }) => ({
      queryKey: ["status", options.operationId ?? options.claimRequestId],
      enabled: true,
      queryFn,
      refetchInterval: () => (reads < statuses.length ? 5 : false),
    }));
    return queryFn;
  }

  function render(initialProps: { id: string }, queryClient = createTestQueryClient()) {
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const view = renderHookWithProviders(({ id }: { id: string }) => useStatus(id), { queryClient, initialProps });
    const refreshed = () => invalidate.mock.calls.map(([filters]) => filters?.queryKey ?? "account balances");
    const refreshesBalance = (chainId: number) => {
      const queryKey = getAccountBalanceOfQueryKey({ account: ACCOUNT, configKey: config.getChainConfigKey(chainId) });
      return invalidate.mock.calls.some(([filters]) => filters?.predicate?.({ queryKey } as unknown as Query) ?? false);
    };
    return { ...view, refreshed, refreshesBalance };
  }

  const REFRESHED = [
    ["getClaimSummary"],
    ["getUserProfit"],
    ["getClaimHistory"],
    "account balances",
    "account balances",
  ];

  afterEach(() => {
    factory.mockReset();
  });

  it("leaves the other reads alone while the claim is processing", async () => {
    const queryFn = mockStatuses([processing, processing, processing]);
    const { refreshed } = render({ id: "claim-1" });

    await waitFor(() => expect(queryFn).toHaveBeenCalledTimes(3));
    expect(refreshed()).toEqual([]);
  });

  it.each<string>(settled)("refreshes the claim reads once when it turns %s", async (status) => {
    mockStatuses([processing, status]);
    const { result, rerender, refreshed } = render({ id: "claim-1" });

    await waitFor(() => expect(result.current.data?.status).toBe(status));
    rerender({ id: "claim-1" });
    expect(refreshed()).toEqual(REFRESHED);
  });

  it("refreshes them for a payout that finished before the first read", async () => {
    mockStatuses([settled[0]!]);
    const { result, refreshed } = render({ id: "claim-1" });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(refreshed()).toEqual(REFRESHED);
  });

  it("refreshes the account balances of its own chain, because the payout goes to one", async () => {
    mockStatuses([processing, settled[0]!]);
    const { refreshesBalance } = render({ id: "claim-1" });
    expect(refreshesBalance(arbitrum.id)).toBe(false);

    await waitFor(() => expect(refreshesBalance(arbitrum.id)).toBe(true));
    expect(refreshesBalance(base.id)).toBe(false);
  });

  it("refreshes them again for the next claim", async () => {
    mockStatuses([settled[0]!]);
    const { result, rerender, refreshed } = render({ id: "claim-1" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    rerender({ id: "claim-2" });
    await waitFor(() => expect(refreshed()).toEqual([...REFRESHED, ...REFRESHED]));
  });

  it("does not refresh them again when a finished claim is shown again, or in two places", async () => {
    mockStatuses([settled[0]!]);
    const queryClient = createTestQueryClient();
    const first = render({ id: "claim-1" }, queryClient);
    await waitFor(() => expect(first.refreshed()).toEqual(REFRESHED));
    const second = render({ id: "claim-1" }, queryClient);
    await waitFor(() => expect(second.result.current.isSuccess).toBe(true));
    first.unmount();
    second.unmount();
    const third = render({ id: "claim-1" }, queryClient);
    await waitFor(() => expect(third.result.current.isFetching).toBe(false));

    expect(third.refreshed()).toEqual(REFRESHED);
  });

  it("does not take the previous claim's placeholder for this claim's outcome", async () => {
    const queryFn = vi.fn(async (id: string) => ({ status: id === "claim-1" ? settled[0]! : processing }));
    factory.mockImplementation((_config, options: { operationId?: string; claimRequestId?: string }) => {
      const id = options.operationId ?? options.claimRequestId ?? "";
      return {
        queryKey: ["status", id],
        enabled: true,
        queryFn: () => queryFn(id),
        placeholderData: (previous: unknown) => previous,
      };
    });
    const { result, rerender, refreshed } = render({ id: "claim-1" });
    await waitFor(() => expect(refreshed()).toEqual(REFRESHED));

    rerender({ id: "claim-2" });
    await waitFor(() => expect(result.current.data?.status).toBe(processing));
    expect(refreshed()).toEqual(REFRESHED);
  });

  it("normalizes a thrown error into a SymmioRequestError", async () => {
    factory.mockReturnValue({
      queryKey: ["status"],
      enabled: true,
      queryFn: vi.fn().mockRejectedValue(new Error("boom")),
    });
    const { result, refreshed } = render({ id: "claim-1" });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toMatchObject({ kind: expect.any(String) });
    expect(refreshed()).toEqual([]);
  });
});
