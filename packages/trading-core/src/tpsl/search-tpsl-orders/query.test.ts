import axios, { type AxiosResponse } from "axios";
import { describe, expect, it, vi } from "vitest";
import { mockConfig, TEST_USER } from "../../shared/test/mock-config";
import { searchTpSlOrdersQueryKey, searchTpSlOrdersQueryOptions } from "./query";

function okResponse<T>(data: T): AxiosResponse<T> {
  return {
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config: { headers: {} } as AxiosResponse["config"],
  } as AxiosResponse<T>;
}

describe("searchTpSlOrdersQueryKey", () => {
  it("tags the key and carries the account so two accounts never share a cache entry", () => {
    const other = "0x00000000000000000000000000000000000000b2" as const;

    const key = searchTpSlOrdersQueryKey({ account: TEST_USER, configKey: "arbitrum" });
    const otherKey = searchTpSlOrdersQueryKey({ account: other, configKey: "arbitrum" });

    expect(key[0]).toBe("searchTpSlOrders");
    expect(key[1]).toMatchObject({ account: TEST_USER, configKey: "arbitrum" });
    expect(key).not.toEqual(otherKey);
  });

  it("carries the SubAccount so two SubAccounts never share a cache entry", () => {
    const first = searchTpSlOrdersQueryKey({
      subAccount: "0x00000000000000000000000000000000000000c3",
      configKey: "arbitrum",
    });
    const second = searchTpSlOrdersQueryKey({
      subAccount: "0x00000000000000000000000000000000000000c4",
      configKey: "arbitrum",
    });

    expect(first[1]).toMatchObject({ subAccount: "0x00000000000000000000000000000000000000c3" });
    expect(first).not.toEqual(second);
  });

  it("carries the quote ids so two quote sets never share a cache entry", () => {
    const first = searchTpSlOrdersQueryKey({ quoteIds: [1n, 2n], configKey: "arbitrum" });
    const second = searchTpSlOrdersQueryKey({ quoteIds: [1n, 3n], configKey: "arbitrum" });

    expect(first).not.toEqual(second);
    expect(first[1]).toMatchObject({ quoteIds: ["1", "2"] });
  });

  it("shares one cache entry for the same quotes in another order or with duplicates", () => {
    const ordered = searchTpSlOrdersQueryKey({ quoteIds: [-7n, 2n, 10n], configKey: "arbitrum" });
    const shuffled = searchTpSlOrdersQueryKey({ quoteIds: [10n, 2n, -7n, 2n], configKey: "arbitrum" });

    expect(shuffled).toEqual(ordered);
    expect(ordered[1]).toMatchObject({ quoteIds: ["-7", "2", "10"] });
  });

  it("separates entries that differ only by filter, so a narrowed search cannot serve a broad one", () => {
    const broad = searchTpSlOrdersQueryKey({ account: TEST_USER, configKey: "arbitrum" });
    const narrow = searchTpSlOrdersQueryKey({ account: TEST_USER, symbolId: 4, configKey: "arbitrum" });

    expect(broad).not.toEqual(narrow);
  });
});

describe("searchTpSlOrdersQueryOptions", () => {
  it("is disabled without an account — the filter is what scopes the sweep", () => {
    const { config } = mockConfig();

    const options = searchTpSlOrdersQueryOptions(config, { account: undefined as unknown as typeof TEST_USER });

    expect(options.enabled).toBe(false);
  });

  it("is enabled with an account and runs the action", async () => {
    const { config } = mockConfig();
    vi.spyOn(axios, "post").mockResolvedValue(okResponse({ data: [], count: 0 }));

    const options = searchTpSlOrdersQueryOptions(config, { account: TEST_USER });

    expect(options.enabled).toBe(true);
    await expect(options.queryFn()).resolves.toMatchObject({ orders: [], count: 0, isComplete: true });
    vi.restoreAllMocks();
  });

  it("honors an explicit `query.enabled: false`", () => {
    const { config } = mockConfig();

    const options = searchTpSlOrdersQueryOptions(config, { account: TEST_USER, query: { enabled: false } });

    expect(options.enabled).toBe(false);
  });

  it("enables an unaccounted search once a market scopes it", () => {
    const { config } = mockConfig();

    /** A pool's order book: scoped by market, deliberately across every trader. */
    const scoped = searchTpSlOrdersQueryOptions(config, { symbolId: 1 });
    expect(scoped.enabled).toBe(true);

    /** A SubAccount scopes it too: every Virtual Account under it. */
    const subAccountScoped = searchTpSlOrdersQueryOptions(config, {
      subAccount: "0x00000000000000000000000000000000000000c3",
    });
    expect(subAccountScoped.enabled).toBe(true);

    /** Quote ids scope it too: the orders of those quotes only. */
    const quoteScoped = searchTpSlOrdersQueryOptions(config, { quoteIds: [16611n] });
    expect(quoteScoped.enabled).toBe(true);
    /** An empty list is a scope too: it resolves to an empty page without a request, not a query stuck pending. */
    expect(searchTpSlOrdersQueryOptions(config, { quoteIds: [] }).enabled).toBe(true);

    /** Still disabled with no scope at all, which would sweep the whole handler. */
    const unscoped = searchTpSlOrdersQueryOptions(config, {});
    expect(unscoped.enabled).toBe(false);
  });
});
