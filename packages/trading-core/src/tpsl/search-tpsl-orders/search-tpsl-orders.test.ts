import axios, { AxiosError, type AxiosResponse } from "axios";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getChainConfig, SymmioSupportedChainId } from "../../core/chains";
import { SymmApiError } from "../../shared/errors/symm-error";
import { mockConfig, TEST_USER } from "../../shared/test/mock-config";
import { TpSlSearchOrderType } from "../types";
import {
  ConditionalOrdersState,
  ConditionalOrderType,
  OrderType,
  PositionType,
  PriceActionType,
  type ConditionalOrderResponseSchema,
  type ConditionalOrderSearchRequestSchemaV3,
} from "../types/generated/tpsl-handler";
import { searchTpSlOrders, TPSL_LIVE_ORDER_STATES } from "./search-tpsl-orders";

const TPSL = getChainConfig(SymmioSupportedChainId.ARBITRUM).solvers.enigma!.tpsl!;

/** A row in the live wire shape — verified against the running handler. */
function row(overrides: Partial<ConditionalOrderResponseSchema> = {}): ConditionalOrderResponseSchema {
  return {
    quote_id: 16611,
    coh_quote_id: "coh1223",
    party_a_address: TEST_USER,
    symbol_id: 1,
    conditional_order_type: ConditionalOrderType.take_profit,
    quantity: 136.291885,
    price: 0.095,
    conditional_order_price: 0.1,
    order_type: OrderType.NUMBER_1,
    state: ConditionalOrdersState.new,
    action_price_type: PriceActionType.last_close,
    close_status: null,
    position_type: PositionType.NUMBER_0,
    leverage: null,
    create_time: 1_786_655_595,
    modify_time: 1_786_655_595,
    ...overrides,
  };
}

function okResponse<T>(data: T): AxiosResponse<T> {
  return {
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config: { headers: {} } as AxiosResponse["config"],
  } as AxiosResponse<T>;
}

function axiosFailure(): AxiosError {
  return Object.assign(new AxiosError("Request failed with status code 500"), {
    isAxiosError: true,
    config: { url: "/api/v5/search/", method: "post" },
    response: { status: 500, statusText: "Internal Server Error", data: { detail: "handler exploded" } },
  }) as AxiosError;
}

/** The body recorded by the axios spy for call `index`. */
function recordedBody(post: ReturnType<typeof vi.spyOn>, index = 0): ConditionalOrderSearchRequestSchemaV3 {
  return post.mock.calls[index]![1] as ConditionalOrderSearchRequestSchemaV3;
}

describe("searchTpSlOrders", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("posts to `/api/v5/search/` with the handler baseURL and all three body-request headers", async () => {
    const { config } = mockConfig();
    const post = vi.spyOn(axios, "post").mockResolvedValue(okResponse({ data: [row()], count: 1 }));

    await searchTpSlOrders(config, { account: TEST_USER });

    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]![0]).toBe("/api/v5/search/");
    expect(post.mock.calls[0]![2]).toEqual({
      baseURL: TPSL.url,
      headers: { "App-Name": TPSL.appName, "Content-Type": "application/json", Accept: "application/json" },
    });
  });

  it("omits `party_a_address` entirely when no account is given, so the search spans every account", async () => {
    const { config } = mockConfig();
    const post = vi.spyOn(axios, "post").mockResolvedValue(okResponse({ data: [], count: 0 }));

    /** How a pool's own order book is read: filter by market and order kind, not by account. */
    await searchTpSlOrders(config, { symbolId: 1, conditionalOrderType: TpSlSearchOrderType.SEND_QUOTE });

    const body = recordedBody(post);
    /**
     * Absent, not `undefined`: the handler distinguishes a missing filter from
     * a present-but-empty one, and axios would serialize the key either way.
     */
    expect("party_a_address" in body).toBe(false);
    expect(body.symbol_id).toBe(1);
    expect(body.conditional_order_type).toBe(TpSlSearchOrderType.SEND_QUOTE);
  });

  it("sends `sub_account` when a SubAccount is given, so one request covers all of its Virtual Accounts", async () => {
    const { config } = mockConfig();
    const post = vi.spyOn(axios, "post").mockResolvedValue(okResponse({ data: [row()], count: 1 }));
    const subAccount = "0x00000000000000000000000000000000000000c3" as const;

    await searchTpSlOrders(config, { subAccount });

    const body = recordedBody(post);
    expect(body.sub_account).toBe(subAccount);
    expect("party_a_address" in body).toBe(false);
  });

  it("sends both filters when a Virtual Account is narrowed within its SubAccount", async () => {
    const { config } = mockConfig();
    const post = vi.spyOn(axios, "post").mockResolvedValue(okResponse({ data: [], count: 0 }));
    const subAccount = "0x00000000000000000000000000000000000000c3" as const;

    await searchTpSlOrders(config, { account: TEST_USER, subAccount });

    const body = recordedBody(post);
    expect(body.party_a_address).toBe(TEST_USER);
    expect(body.sub_account).toBe(subAccount);
  });

  it("omits `sub_account` entirely when no SubAccount is given", async () => {
    const { config } = mockConfig();
    const post = vi.spyOn(axios, "post").mockResolvedValue(okResponse({ data: [], count: 0 }));

    await searchTpSlOrders(config, { account: TEST_USER });

    expect("sub_account" in recordedBody(post)).toBe(false);
  });

  it("sends `quote_ids` when quote ids are given, de-duplicated, alongside the other filters", async () => {
    const { config } = mockConfig();
    const post = vi.spyOn(axios, "post").mockResolvedValue(okResponse({ data: [row()], count: 1 }));

    await searchTpSlOrders(config, {
      quoteIds: [16611n, -7n, 16611n],
      state: [ConditionalOrdersState.killed],
    });

    const body = recordedBody(post);
    /** A temporary (negative) id is a valid stored id; the duplicate goes. */
    expect(body.quote_ids).toEqual([16611, -7]);
    /** Plain JSON integers: a `bigint` would make the body unserializable. */
    expect((body.quote_ids as unknown[]).every((id) => typeof id === "number")).toBe(true);
    expect(body.state).toEqual([ConditionalOrdersState.killed]);
    expect("party_a_address" in body).toBe(false);
    expect("sub_account" in body).toBe(false);
  });

  it("omits `quote_ids` entirely when no quote ids are given", async () => {
    const { config } = mockConfig();
    const post = vi.spyOn(axios, "post").mockResolvedValue(okResponse({ data: [], count: 0 }));

    await searchTpSlOrders(config, { account: TEST_USER });

    expect("quote_ids" in recordedBody(post)).toBe(false);
  });

  it("accepts the largest ids that fit a JSON safe integer, either way", async () => {
    const { config } = mockConfig();
    const post = vi.spyOn(axios, "post").mockResolvedValue(okResponse({ data: [], count: 0 }));
    const max = BigInt(Number.MAX_SAFE_INTEGER);

    await searchTpSlOrders(config, { quoteIds: [max, -max] });

    expect(recordedBody(post).quote_ids).toEqual([Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER]);
  });

  it("answers an empty quote-id list with an empty, complete page and sends no request", async () => {
    const { config } = mockConfig();
    const post = vi.spyOn(axios, "post");

    /** An empty list must never reach the handler, which might read it as "no filter". */
    const result = await searchTpSlOrders(config, { quoteIds: [] });

    expect(post).not.toHaveBeenCalled();
    expect(result).toEqual({ orders: [], count: 0, isComplete: true });
  });

  it.each([0n, BigInt(Number.MAX_SAFE_INTEGER) + 1n, -BigInt(Number.MAX_SAFE_INTEGER) - 1n])(
    "rejects the quote id %s before any request",
    async (bad) => {
      const { config } = mockConfig();
      const post = vi.spyOn(axios, "post");

      await expect(searchTpSlOrders(config, { quoteIds: [16611n, bad] })).rejects.toMatchObject({
        code: "INVALID_TPSL_QUOTE_ID",
      });
      expect(post).not.toHaveBeenCalled();
    },
  );

  it("filters to the live order states by default, so absence means `no live order`", async () => {
    const { config } = mockConfig();
    const post = vi.spyOn(axios, "post").mockResolvedValue(okResponse({ data: [], count: 0 }));

    await searchTpSlOrders(config, { account: TEST_USER });

    const body = recordedBody(post);
    expect(body.party_a_address).toBe(TEST_USER);
    expect(body.state).toEqual([...TPSL_LIVE_ORDER_STATES]);
    // `triggered` states are in the filter: an order that fired between submit
    // and search must not read as "gone".
    expect(body.state).toContain(ConditionalOrdersState.triggered);
    expect(body.state).toContain(ConditionalOrdersState.triggered_pending);
    expect(body.state).not.toContain(ConditionalOrdersState.canceled);
    expect(body.start).toBe(0);
    expect(body.size).toBe(200);
  });

  it("omits optional filters entirely rather than sending nulls", async () => {
    const { config } = mockConfig();
    const post = vi.spyOn(axios, "post").mockResolvedValue(okResponse({ data: [], count: 0 }));

    await searchTpSlOrders(config, { account: TEST_USER });

    const body = recordedBody(post);
    expect("symbol_id" in body).toBe(false);
    expect("conditional_order_type" in body).toBe(false);
    expect("conditional_price_type" in body).toBe(false);
  });

  it("forwards the optional filters when given", async () => {
    const { config } = mockConfig();
    const post = vi.spyOn(axios, "post").mockResolvedValue(okResponse({ data: [], count: 0 }));

    await searchTpSlOrders(config, {
      account: TEST_USER,
      symbolId: 4,
      conditionalOrderType: TpSlSearchOrderType.STOP_LOSS,
      conditionalPriceType: PriceActionType.market,
      start: 200,
      size: 50,
    });

    expect(recordedBody(post)).toEqual({
      party_a_address: TEST_USER,
      state: [...TPSL_LIVE_ORDER_STATES],
      start: 200,
      size: 50,
      symbol_id: 4,
      conditional_order_type: TpSlSearchOrderType.STOP_LOSS,
      conditional_price_type: PriceActionType.market,
    });
  });

  it("unwraps the live `{ data, count }` envelope", async () => {
    const { config } = mockConfig();
    const rows = [row(), row({ quote_id: 16612, coh_quote_id: "coh1224" })];
    vi.spyOn(axios, "post").mockResolvedValue(okResponse({ data: rows, count: 2 }));

    const result = await searchTpSlOrders(config, { account: TEST_USER });

    expect(result.orders).toBe(rows);
    expect(result.count).toBe(2);
  });

  it("also accepts a bare array, the shape the sibling GET returns", async () => {
    const { config } = mockConfig();
    const rows = [row()];
    vi.spyOn(axios, "post").mockResolvedValue(okResponse(rows));

    const result = await searchTpSlOrders(config, { account: TEST_USER });

    expect(result.orders).toBe(rows);
    expect(result.count).toBe(1);
  });

  it("rejects a missing body rather than falsely confirming removal", async () => {
    const { config } = mockConfig();
    vi.spyOn(axios, "post").mockResolvedValue(okResponse(undefined));

    await expect(searchTpSlOrders(config, { account: TEST_USER })).rejects.toMatchObject({
      code: "SEARCH_TPSL_INVALID_RESPONSE",
    });
  });

  it("reports a short page as complete — absence may be trusted", async () => {
    const { config } = mockConfig();
    vi.spyOn(axios, "post").mockResolvedValue(okResponse({ data: [row()], count: 1 }));

    const result = await searchTpSlOrders(config, { account: TEST_USER, size: 10 });

    expect(result.isComplete).toBe(true);
  });

  it("reports a full page as incomplete, ignoring an agreeable `count`", async () => {
    const { config } = mockConfig();
    const rows = [row(), row({ quote_id: 2 })];
    // `count` says the page is the whole result set; the page length says it
    // may have been truncated. The page length wins — `count` is unverified on
    // this endpoint, and trusting it would falsely confirm cancels.
    vi.spyOn(axios, "post").mockResolvedValue(okResponse({ data: rows, count: 2 }));

    const result = await searchTpSlOrders(config, { account: TEST_USER, size: 2 });

    expect(result.isComplete).toBe(false);
    expect(result.count).toBe(2);
  });

  it("wraps a handler failure as a tagged SymmApiError", async () => {
    const { config } = mockConfig();
    vi.spyOn(axios, "post").mockRejectedValue(axiosFailure());

    const error = await searchTpSlOrders(config, { account: TEST_USER }).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(SymmApiError);
    expect(error).toMatchObject({
      kind: "api",
      code: "SEARCH_TPSL_FAILED",
      status: 500,
      method: "POST",
      url: `${TPSL.url}/api/v5/search/`,
      responseData: { detail: "handler exploded" },
    });
  });
});
