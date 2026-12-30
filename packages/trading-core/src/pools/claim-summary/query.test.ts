import { describe, expect, it, vi } from "vitest";
import { mockConfig } from "../../shared/test/mock-config";
import type { PoolClaimSummary } from "../types";
import { getClaimSummaryQueryKey, getClaimSummaryQueryOptions, type GetClaimSummaryOptions } from "./query";

describe("getClaimSummaryQueryKey", () => {
  it("drops the accessToken credential and separates pages", () => {
    const first = getClaimSummaryQueryKey({ accessToken: "secret", start: 0 });

    expect(first[0]).toBe("getClaimSummary");
    expect(JSON.stringify(first)).not.toContain("secret");
    expect(getClaimSummaryQueryKey({ accessToken: "secret", start: 100 })).not.toEqual(first);
  });

  it("separates wallets by userAddress", () => {
    const key = (userAddress?: string) => getClaimSummaryQueryKey({ accessToken: "t", userAddress });

    expect(key("0xA")).not.toEqual(key("0xB"));
    expect(key("0xA")).not.toEqual(key());
  });
});

describe("getClaimSummaryQueryOptions", () => {
  it("wires the queryFn to the action and stays off until there is a token", async () => {
    const { config } = mockConfig();
    const getClaimSummary = vi
      .spyOn(await import("./get-claim-summary"), "getClaimSummary")
      .mockResolvedValue({} as PoolClaimSummary);

    const options = getClaimSummaryQueryOptions(config, {
      accessToken: "t",
      userAddress: "0xA",
      start: 100,
      size: 50,
    });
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

  function retries(error: object, query?: GetClaimSummaryOptions["query"]) {
    const { retry } = getClaimSummaryQueryOptions(mockConfig().config, { accessToken: "t", query });
    return typeof retry === "function" ? retry(0, error as Error) : retry;
  }

  it.each([{ status: 404 }, { status: 422 }, { status: 401 }, { status: 429, retryAfterMs: 60_000 }])(
    "asks once when the service refuses with %o",
    (error) => expect(retries(error)).toBe(false),
  );

  it.each([{}, { status: 408 }, { status: 503 }])("asks again when no usable answer came back: %o", (error) =>
    expect(retries(error)).toBe(true),
  );

  it("leaves the retries to the app when it sets them", () => {
    expect(retries({ status: 503 }, { retry: false })).toBe(false);
    expect(retries({ status: 404 }, { retry: 2 })).toBe(2);
  });
});
