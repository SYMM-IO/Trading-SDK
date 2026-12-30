import type { GetClaimSummaryReturnType } from "@symmio/trading-core";
import { waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockSymmioConfig, renderHookWithProviders } from "../test/test-utils";

const getClaimSummaryQueryOptions = vi.hoisted(() => vi.fn());

vi.mock("@symmio/trading-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@symmio/trading-core")>();
  return { ...actual, getClaimSummaryQueryOptions };
});

import { useClaimSummary } from "./use-claim-summary";

const SUMMARY = { totalEligibleReward: 5n, count: 120, items: [] } as unknown as GetClaimSummaryReturnType;

function mockOptions(queryFn: () => Promise<unknown>) {
  getClaimSummaryQueryOptions.mockReturnValue({ queryKey: ["getClaimSummary", {}], enabled: true, queryFn });
}

describe("useClaimSummary", () => {
  afterEach(() => {
    getClaimSummaryQueryOptions.mockReset();
  });

  it("forwards the token, paging and chainId into the core query options and returns the summary", async () => {
    const { config } = createMockSymmioConfig();
    mockOptions(vi.fn().mockResolvedValue(SUMMARY));

    const { result } = renderHookWithProviders(() => useClaimSummary({ config, accessToken: "t", start: 100 }));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(SUMMARY);
    expect(getClaimSummaryQueryOptions).toHaveBeenCalledWith(
      config,
      expect.objectContaining({ accessToken: "t", start: 100, chainId: expect.any(Number) }),
    );
  });

  it("normalizes a thrown error into a SymmioRequestError", async () => {
    const { config } = createMockSymmioConfig();
    mockOptions(vi.fn().mockRejectedValue(new Error("boom")));

    const { result } = renderHookWithProviders(() => useClaimSummary({ config, accessToken: "t" }));

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toMatchObject({ kind: expect.any(String) });
  });
});
