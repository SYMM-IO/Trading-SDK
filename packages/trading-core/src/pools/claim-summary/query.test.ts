import { describe, expect, it, vi } from "vitest";
import { mockConfig } from "../../shared/test/mock-config";
import type { PoolClaimSummary } from "../types";
import { getClaimSummaryQueryKey, getClaimSummaryQueryOptions } from "./query";

describe("getClaimSummaryQueryKey", () => {
  it("drops the accessToken credential and separates pages", () => {
    const first = getClaimSummaryQueryKey({ accessToken: "secret", start: 0 });

    expect(first[0]).toBe("getClaimSummary");
    expect(JSON.stringify(first)).not.toContain("secret");
    expect(getClaimSummaryQueryKey({ accessToken: "secret", start: 100 })).not.toEqual(first);
  });
});

describe("getClaimSummaryQueryOptions", () => {
  it("wires the queryFn to the action and stays off until there is a token", async () => {
    const { config } = mockConfig();
    const getClaimSummary = vi
      .spyOn(await import("./get-claim-summary"), "getClaimSummary")
      .mockResolvedValue({} as PoolClaimSummary);

    const options = getClaimSummaryQueryOptions(config, { accessToken: "t", start: 100, size: 50 });
    await options.queryFn();

    expect(getClaimSummary).toHaveBeenCalledWith(config, {
      chainId: undefined,
      accessToken: "t",
      start: 100,
      size: 50,
    });
    expect(options.enabled).toBe(true);
    expect(getClaimSummaryQueryOptions(config, { accessToken: "" }).enabled).toBe(false);
    expect(getClaimSummaryQueryOptions(config, { accessToken: "t", query: { enabled: false } }).enabled).toBe(false);
    getClaimSummary.mockRestore();
  });
});
