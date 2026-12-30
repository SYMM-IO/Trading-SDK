import type { Query } from "@tanstack/query-core";
import { describe, expect, it, vi } from "vitest";
import { mockConfig } from "../../shared/test/mock-config";
import { PoolClaimStatus, type PoolClaim } from "../types";
import { getPoolClaimQueryKey, getPoolClaimQueryOptions, type GetPoolClaimQueryKey } from "./pool-claim-query";

function interval(data: PoolClaim | undefined, error: unknown = null) {
  const { config } = mockConfig();
  const { refetchInterval } = getPoolClaimQueryOptions(config, { accessToken: "t", claimRequestId: "claim-1" });
  if (typeof refetchInterval !== "function") throw new Error("the factory polls through a function");
  return refetchInterval({ state: { data, error } } as unknown as Query<
    PoolClaim,
    Error,
    PoolClaim,
    GetPoolClaimQueryKey
  >);
}

describe("getPoolClaimQueryOptions", () => {
  it("keys on the claim, never on the token, and calls the action", async () => {
    const { config } = mockConfig();
    const getPoolClaim = vi.spyOn(await import("./get-pool-claim"), "getPoolClaim").mockResolvedValue({} as PoolClaim);

    const options = getPoolClaimQueryOptions(config, {
      accessToken: "secret",
      claimRequestId: "claim-1",
      userAddress: "0xA",
    });
    await options.queryFn();

    expect(getPoolClaimQueryKey({ accessToken: "secret", claimRequestId: "claim-1" })).toEqual([
      "getPoolClaim",
      { claimRequestId: "claim-1" },
    ]);
    expect(options.queryKey[1]).toMatchObject({ claimRequestId: "claim-1", userAddress: "0xA" });
    expect(getPoolClaim).toHaveBeenCalledWith(config, {
      chainId: undefined,
      accessToken: "secret",
      claimRequestId: "claim-1",
    });
    getPoolClaim.mockRestore();
  });

  it("stays off until there is a token and a claim", () => {
    const { config } = mockConfig();

    expect(getPoolClaimQueryOptions(config, { accessToken: "t", claimRequestId: "" }).enabled).toBe(false);
    expect(getPoolClaimQueryOptions(config, { accessToken: "", claimRequestId: "claim-1" }).enabled).toBe(false);
  });

  it.each([
    [PoolClaimStatus.PROCESSING, 5_000],
    [PoolClaimStatus.DELAYED, 60_000],
    [PoolClaimStatus.COMPLETED, false],
    [PoolClaimStatus.FAILED, false],
  ])("while %s, polls at %s", (status, expected) => {
    expect(interval({ status } as PoolClaim)).toBe(expected);
  });
});
