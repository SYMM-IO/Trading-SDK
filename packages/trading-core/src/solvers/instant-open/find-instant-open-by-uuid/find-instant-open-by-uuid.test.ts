import axios from "axios";
import { getAddress, type PublicClient } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getChainConfig, SymmioSupportedChainId } from "../../../core/chains";
import { createConfig } from "../../../core/config";
import { SymmApiError } from "../../../shared/errors/symm-error";

const getInstantOpenAccountAddress = vi.hoisted(() => vi.fn());
const readContract = vi.hoisted(() => vi.fn());

vi.mock("../../types/generated/enigma-solver", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../types/generated/enigma-solver")>();
  return { ...actual, getInstantOpenAccountAddress };
});

import { findInstantOpenByUuid } from "./find-instant-open-by-uuid";

const EVENTS_URL = getChainConfig(SymmioSupportedChainId.ARBITRUM).subgraphs.events;
const config = createConfig({
  getClient: () => ({ readContract }) as unknown as PublicClient,
  symmioConfig: {
    [SymmioSupportedChainId.ARBITRUM]: {
      addresses: { affiliatesAddress: "0x000000000000000000000000000000000000aFF1" },
    },
  },
});

/** A real open: its uuid and the `SendQuote.data` bytes the events subgraph stored for it on-chain. */
const UUID = "b8e1fb0d-a6a8-466f-93f0-350105df0476";
const ON_CHAIN_DATA =
  "0x00000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000002462386531666230642d613661382d343636662d393366302d33353031303564663034373600000000000000000000000000000000000000000000000000000000";
const SUB_ACCOUNT = "0xF55534BBf9011ca7Ad84b804fdA9E7f4bE18Fe8A";
const VIRTUAL_ACCOUNT = "0x372b101cd685dcaca0544166d3f1d8c0e71b31c5";
const OTHER_ACCOUNT = "0x4AF4cd703760C4F018cEF5059a43b2624cdEB038";
const TX = "0x6670781914e50f20813266ca7b595444538510f559a10206e998feb29aec4c9d";

function pendingRow(overrides: Record<string, unknown> = {}) {
  return { temp_quote_id: -42, party_a_address: SUB_ACCOUNT.toLowerCase(), uuid: UUID, ...overrides };
}

function sendQuoteRow(overrides: Record<string, unknown> = {}) {
  return {
    quoteId: "9007199254740993",
    partyA: VIRTUAL_ACCOUNT,
    blockTimestamp: "1797244251",
    transactionHash: TX,
    ...overrides,
  };
}

function subgraphReply(sendQuotes: unknown[], indexedThrough: number | null = 1797250000) {
  return { data: { data: { sendQuotes, _meta: { block: { timestamp: indexedThrough } } } } };
}

/** `getVirtualAccount` reply: VIRTUAL_ACCOUNT belongs to SUB_ACCOUNT, any other address to OTHER_ACCOUNT. */
function virtualAccountOf(request: { args: readonly [string] }, overrides: Record<string, unknown> = {}) {
  const [account] = request.args;
  const parentAccount = account.toLowerCase() === VIRTUAL_ACCOUNT ? getAddress(SUB_ACCOUNT) : getAddress(OTHER_ACCOUNT);
  return {
    accountAddress: account,
    parentAccount,
    symbolId: 1n,
    isExists: true,
    metadata: "0x",
    isolationType: 1,
    ...overrides,
  };
}

const serverError = Object.assign(new Error("Request failed with status code 503"), {
  isAxiosError: true,
  response: { status: 503, statusText: "Service Unavailable", data: {} },
});

describe("findInstantOpenByUuid", () => {
  beforeEach(() => {
    getInstantOpenAccountAddress.mockReset();
    readContract.mockReset();
    readContract.mockImplementation((request: { args: readonly [string] }) =>
      Promise.resolve(virtualAccountOf(request)),
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("filters SendQuote events by the exact on-chain metadata bytes of the uuid", async () => {
    getInstantOpenAccountAddress.mockResolvedValue({ data: [] });
    const post = vi.spyOn(axios, "post").mockResolvedValue(subgraphReply([]));

    await findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID });

    const [url, body] = post.mock.calls[0]! as [string, { query: string; variables: Record<string, unknown> }];
    expect(url).toBe(EVENTS_URL);
    expect(body.query).toContain("InstantOpenSendQuotes");
    expect(body.query).toMatch(/where:\s*\{\s*data:\s*\$data\s*\}/);
    expect(body.query).toMatch(/orderBy:\s*blockTimestamp/);
    expect(body.query).toMatch(/orderDirection:\s*asc/);
    expect(body.variables).toEqual({ data: ON_CHAIN_DATA, first: 20 });
    expect(getInstantOpenAccountAddress).toHaveBeenCalledWith(SUB_ACCOUNT, expect.anything());
  });

  it("reports a solver-held open as pending, whatever account the row names (the list is already scoped)", async () => {
    getInstantOpenAccountAddress.mockResolvedValue({ data: [pendingRow({ party_a_address: VIRTUAL_ACCOUNT })] });
    vi.spyOn(axios, "post").mockResolvedValue(subgraphReply([]));

    await expect(findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID })).resolves.toEqual({
      status: "pending",
      tempQuoteId: -42,
    });
  });

  it("reports an on-chain open on a virtual account whose parent is the sub-account", async () => {
    getInstantOpenAccountAddress.mockResolvedValue({ data: [] });
    vi.spyOn(axios, "post").mockResolvedValue(subgraphReply([sendQuoteRow()]));

    await expect(findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID })).resolves.toEqual({
      status: "opened",
      quoteId: 9007199254740993n,
      virtualAccount: getAddress(VIRTUAL_ACCOUNT),
      transactionHash: TX,
      blockTimestamp: 1797244251n,
    });
    expect(readContract).toHaveBeenCalledWith(
      expect.objectContaining({ functionName: "getVirtualAccount", args: [VIRTUAL_ACCOUNT] }),
    );
  });

  it("reports an open whose partyA is the sub-account itself without reading virtual accounts", async () => {
    getInstantOpenAccountAddress.mockResolvedValue({ data: [] });
    vi.spyOn(axios, "post").mockResolvedValue(subgraphReply([sendQuoteRow({ partyA: SUB_ACCOUNT.toLowerCase() })]));

    const result = await findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID });
    expect(result).toMatchObject({ status: "opened", virtualAccount: getAddress(SUB_ACCOUNT) });
    expect(readContract).not.toHaveBeenCalled();
  });

  it("ignores a SendQuote with the same uuid on another account", async () => {
    getInstantOpenAccountAddress.mockResolvedValue({ data: [] });
    vi.spyOn(axios, "post").mockResolvedValue(subgraphReply([sendQuoteRow({ partyA: OTHER_ACCOUNT })]));

    await expect(findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID })).resolves.toEqual({
      status: "notFound",
      indexedThrough: 1797250000n,
    });
  });

  it("takes the oldest row owned by partyA, skipping a foreign row before it", async () => {
    getInstantOpenAccountAddress.mockResolvedValue({ data: [pendingRow()] });
    vi.spyOn(axios, "post").mockResolvedValue(
      subgraphReply([
        sendQuoteRow({ quoteId: "470", partyA: OTHER_ACCOUNT }),
        sendQuoteRow({ quoteId: "471" }),
        sendQuoteRow({ quoteId: "472" }),
      ]),
    );

    const result = await findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID });
    expect(result).toMatchObject({ status: "opened", quoteId: 471n });
  });

  it("still counts an open whose virtual account was deleted after its position closed", async () => {
    readContract.mockImplementation((request: { args: readonly [string] }) =>
      Promise.resolve(virtualAccountOf(request, { isExists: false })),
    );
    getInstantOpenAccountAddress.mockResolvedValue({ data: [] });
    vi.spyOn(axios, "post").mockResolvedValue(subgraphReply([sendQuoteRow()]));

    const result = await findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID });
    expect(result).toMatchObject({ status: "opened", quoteId: 9007199254740993n });
  });

  it("reads each foreign address once", async () => {
    getInstantOpenAccountAddress.mockResolvedValue({ data: [] });
    vi.spyOn(axios, "post").mockResolvedValue(
      subgraphReply([
        sendQuoteRow({ quoteId: "1" }),
        sendQuoteRow({ quoteId: "2", partyA: VIRTUAL_ACCOUNT.toUpperCase().replace("0X", "0x") }),
      ]),
    );

    await findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID });
    expect(readContract).toHaveBeenCalledTimes(1);
  });

  it("still reports pending when the virtual-account read fails", async () => {
    readContract.mockRejectedValue(new Error("rpc down"));
    getInstantOpenAccountAddress.mockResolvedValue({ data: [pendingRow()] });
    vi.spyOn(axios, "post").mockResolvedValue(subgraphReply([sendQuoteRow()]));

    const result = await findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID });
    expect(result.status).toBe("pending");
  });

  it("throws instead of notFound when the virtual-account read fails and nothing else matched", async () => {
    readContract.mockRejectedValue(new Error("rpc down"));
    getInstantOpenAccountAddress.mockResolvedValue({ data: [] });
    vi.spyOn(axios, "post").mockResolvedValue(subgraphReply([sendQuoteRow()]));

    await expect(findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID })).rejects.toThrow("rpc down");
  });

  it("returns notFound with the indexed time only when both sources answered", async () => {
    getInstantOpenAccountAddress.mockResolvedValue({ data: [] });
    vi.spyOn(axios, "post").mockResolvedValue(subgraphReply([], 1797250000));

    await expect(findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID })).resolves.toEqual({
      status: "notFound",
      indexedThrough: 1797250000n,
    });
  });

  it("ignores pending rows for another uuid or without a uuid", async () => {
    getInstantOpenAccountAddress.mockResolvedValue({
      data: [pendingRow({ uuid: "another-uuid" }), pendingRow({ uuid: undefined })],
    });
    vi.spyOn(axios, "post").mockResolvedValue(subgraphReply([]));

    const result = await findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID });
    expect(result.status).toBe("notFound");
  });

  it.each([
    ["a zero temp id", { temp_quote_id: 0 }],
    ["no temp id", { temp_quote_id: undefined }],
  ])("throws instead of notFound when the solver lists the open with %s", async (_label, overrides) => {
    getInstantOpenAccountAddress.mockResolvedValue({ data: [pendingRow(overrides)] });
    vi.spyOn(axios, "post").mockResolvedValue(subgraphReply([]));

    await expect(findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID })).rejects.toMatchObject({
      code: "INSTANT_OPEN_LOOKUP_UNRESOLVED",
    });
  });

  it("still reports opened when the solver hangs", async () => {
    getInstantOpenAccountAddress.mockReturnValue(new Promise(() => {}));
    vi.spyOn(axios, "post").mockResolvedValue(subgraphReply([sendQuoteRow()]));

    const result = await findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID, timeoutMs: 20 });
    expect(result.status).toBe("opened");
  });

  it("throws a timeout instead of notFound when the subgraph hangs and the solver finds nothing", async () => {
    getInstantOpenAccountAddress.mockResolvedValue({ data: [] });
    vi.spyOn(axios, "post").mockReturnValue(new Promise(() => {}));

    await expect(
      findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID, timeoutMs: 20 }),
    ).rejects.toMatchObject({ code: "INSTANT_OPEN_LOOKUP_TIMEOUT" });
  });

  it("throws instead of notFound when a full page of rows belongs to other accounts", async () => {
    getInstantOpenAccountAddress.mockResolvedValue({ data: [] });
    vi.spyOn(axios, "post").mockResolvedValue(
      subgraphReply(
        Array.from({ length: 20 }, (_, i) => sendQuoteRow({ quoteId: String(i + 1), partyA: OTHER_ACCOUNT })),
      ),
    );

    await expect(findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID })).rejects.toMatchObject({
      code: "INSTANT_OPEN_LOOKUP_UNRESOLVED",
    });
  });

  it.each([0, -1, Number.NaN, 2_147_483_648])("rejects a timeout of %s before any request", async (timeoutMs) => {
    const post = vi.spyOn(axios, "post");

    await expect(findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID, timeoutMs })).rejects.toMatchObject({
      code: "INVALID_TIMEOUT",
    });
    expect(post).not.toHaveBeenCalled();
  });

  it("throws a timeout when the virtual-account read hangs and nothing else matched", async () => {
    readContract.mockReturnValue(new Promise(() => {}));
    getInstantOpenAccountAddress.mockResolvedValue({ data: [] });
    vi.spyOn(axios, "post").mockResolvedValue(subgraphReply([sendQuoteRow()]));

    await expect(
      findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID, timeoutMs: 20 }),
    ).rejects.toMatchObject({ code: "INSTANT_OPEN_LOOKUP_TIMEOUT" });
  });

  it("ignores a SendQuote row with a malformed partyA", async () => {
    getInstantOpenAccountAddress.mockResolvedValue({ data: [] });
    vi.spyOn(axios, "post").mockResolvedValue(subgraphReply([sendQuoteRow({ partyA: "not-an-address" })]));

    await expect(findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID })).resolves.toMatchObject({
      status: "notFound",
    });
    expect(readContract).not.toHaveBeenCalled();
  });

  it("sends an explicit chainId to every source, not the config default", async () => {
    const getClient = vi.fn(() => ({ readContract }) as unknown as PublicClient);
    const baseDefault = createConfig({
      getClient,
      defaultChainId: SymmioSupportedChainId.BASE,
      symmioConfig: {
        [SymmioSupportedChainId.ARBITRUM]: {
          addresses: { affiliatesAddress: "0x000000000000000000000000000000000000aFF1" },
        },
      },
    });
    getInstantOpenAccountAddress.mockResolvedValue({ data: [] });
    const post = vi.spyOn(axios, "post").mockResolvedValue(subgraphReply([sendQuoteRow()]));

    const result = await findInstantOpenByUuid(baseDefault, {
      chainId: SymmioSupportedChainId.ARBITRUM,
      partyA: SUB_ACCOUNT,
      uuid: UUID,
    });

    expect(result.status).toBe("opened");
    expect(post.mock.calls[0]![0]).toBe(EVENTS_URL);
    expect(getClient).toHaveBeenCalledWith(expect.objectContaining({ chainId: SymmioSupportedChainId.ARBITRUM }));
    expect(getClient).not.toHaveBeenCalledWith(expect.objectContaining({ chainId: SymmioSupportedChainId.BASE }));
    expect(readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: getChainConfig(SymmioSupportedChainId.ARBITRUM).addresses.accountLayerAddress,
      }),
    );
    expect(getInstantOpenAccountAddress).toHaveBeenCalledWith(
      SUB_ACCOUNT,
      expect.objectContaining({ baseURL: "https://solver.enigma.bz/api" }),
    );
  });

  it("throws when both sources fail", async () => {
    getInstantOpenAccountAddress.mockRejectedValue(serverError);
    vi.spyOn(axios, "post").mockRejectedValue(serverError);

    await expect(findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID })).rejects.toBeInstanceOf(
      SymmApiError,
    );
  });

  it("still reports opened when the solver is down", async () => {
    getInstantOpenAccountAddress.mockRejectedValue(serverError);
    vi.spyOn(axios, "post").mockResolvedValue(subgraphReply([sendQuoteRow()]));

    const result = await findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID });
    expect(result.status).toBe("opened");
  });

  it("still reports pending when the subgraph is down", async () => {
    getInstantOpenAccountAddress.mockResolvedValue({ data: [pendingRow()] });
    vi.spyOn(axios, "post").mockRejectedValue(serverError);

    const result = await findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID });
    expect(result.status).toBe("pending");
  });

  it("throws instead of notFound when the solver fails and the subgraph finds nothing", async () => {
    getInstantOpenAccountAddress.mockRejectedValue(serverError);
    vi.spyOn(axios, "post").mockResolvedValue(subgraphReply([]));

    await expect(findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID })).rejects.toBeInstanceOf(
      SymmApiError,
    );
  });

  it("throws instead of notFound when the subgraph fails and the solver finds nothing", async () => {
    getInstantOpenAccountAddress.mockResolvedValue({ data: [] });
    vi.spyOn(axios, "post").mockRejectedValue(serverError);

    await expect(findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID })).rejects.toMatchObject({
      code: "SUBGRAPH_QUERY_FAILED",
      status: 503,
    });
  });

  it.each([
    ["GraphQL errors", { data: { errors: [{ message: "indexing error" }] } }],
    ["no data", { data: {} }],
    ["no indexed block", subgraphReply([], null)],
    ["no _meta", { data: { data: { sendQuotes: [], _meta: null } } }],
  ])("throws instead of notFound when the subgraph reply has %s", async (_label, reply) => {
    getInstantOpenAccountAddress.mockResolvedValue({ data: [] });
    vi.spyOn(axios, "post").mockResolvedValue(reply);

    await expect(findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID })).rejects.toMatchObject({
      code: "SUBGRAPH_QUERY_FAILED",
    });
  });

  it("throws on a malformed SendQuote row instead of guessing", async () => {
    getInstantOpenAccountAddress.mockResolvedValue({ data: [] });
    vi.spyOn(axios, "post").mockResolvedValue(subgraphReply([sendQuoteRow({ transactionHash: "not-a-hash" })]));

    await expect(findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid: UUID })).rejects.toMatchObject({
      code: "SUBGRAPH_QUERY_FAILED",
    });
  });

  it.each(["", "   "])("rejects a blank uuid (%j) before any request", async (uuid) => {
    const post = vi.spyOn(axios, "post");

    await expect(findInstantOpenByUuid(config, { partyA: SUB_ACCOUNT, uuid })).rejects.toMatchObject({
      code: "INVALID_INSTANT_OPEN_UUID",
    });
    expect(post).not.toHaveBeenCalled();
    expect(getInstantOpenAccountAddress).not.toHaveBeenCalled();
  });

  it("rejects a non-Enigma solver before any request", async () => {
    const post = vi.spyOn(axios, "post");

    await expect(
      findInstantOpenByUuid(config, { chainId: SymmioSupportedChainId.BASE, partyA: SUB_ACCOUNT, uuid: UUID }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_BY_SOLVER" });
    expect(post).not.toHaveBeenCalled();
    expect(getInstantOpenAccountAddress).not.toHaveBeenCalled();
  });

  it("fails when the chain has no events subgraph", async () => {
    const noEvents = createConfig({
      getClient: () => ({ readContract }) as unknown as PublicClient,
      symmioConfig: {
        [SymmioSupportedChainId.ARBITRUM]: {
          addresses: { affiliatesAddress: "0x000000000000000000000000000000000000aFF1" },
          subgraphs: { events: "" },
        },
      },
    });
    getInstantOpenAccountAddress.mockResolvedValue({ data: [] });

    await expect(findInstantOpenByUuid(noEvents, { partyA: SUB_ACCOUNT, uuid: UUID })).rejects.toMatchObject({
      code: "UNCONFIGURED_SUBGRAPH",
    });
  });
});
