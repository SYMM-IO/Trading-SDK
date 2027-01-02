import type { PublicClient } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SymmioSupportedChainId } from "../../../core/chains";
import { createConfig, type Config } from "../../../core/config";
import { SymmApiError, SymmError } from "../../../shared/errors/symm-error";
import { SOLVER_READ_CACHE_MS } from "../solver-read-cache";

const getSolverInfo = vi.hoisted(() => vi.fn());
const getMarkets = vi.hoisted(() => vi.fn());

vi.mock("../../get-solver-info", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../get-solver-info")>();
  return { ...actual, getSolverInfo };
});

vi.mock("../../markets/get-markets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../markets/get-markets")>();
  return { ...actual, getMarkets };
});

import { resolveSolverInfo, resolveSolverInfoForMarkets, SOLVER_INFO_READ_TIMEOUT_MS } from "./resolve-solver-info";

const ARBITRUM = SymmioSupportedChainId.ARBITRUM;
const AFFILIATE = "0x000000000000000000000000000000000000aFF1";

/** Solver reads are reused per config, so every test starts from its own. */
function newConfig(): Config {
  return createConfig({
    getClient: () => ({}) as PublicClient,
    symmioConfig: { [ARBITRUM]: { addresses: { affiliatesAddress: AFFILIATE } } },
  });
}

const SWAP_GAS_FEES = [
  { chainId: 0, fee: "0.03" },
  { chainId: 8453, fee: "0.02" },
];
const INFO = { staticSolverFeeOpen: "0.1", staticSolverFeeClose: "0.15", swapGasFees: SWAP_GAS_FEES };
const BASE_FEES = { staticSolverFeeOpen: "0.1", staticSolverFeeClose: "0.15" };

/** The slice of a listed market the resolver reads. */
function listed(symbolId: number, chainId: number | null) {
  return { kind: "enigma", symbolId, chainId };
}

function notFound(): SymmApiError {
  return new SymmApiError({
    code: "FETCH_SOLVER_INFO_FAILED",
    message: "not found",
    status: 404,
    statusText: "Not Found",
    url: "https://solver.test/info",
    method: "GET",
  });
}

let config: Config;

beforeEach(() => {
  config = newConfig();
  getSolverInfo.mockReset();
  getMarkets.mockReset();
});

describe("resolveSolverInfo — supplied values", () => {
  it("uses supplied solver info and market chain without reading anything", async () => {
    const resolved = await resolveSolverInfo(config, {
      chainId: ARBITRUM,
      solverInfo: INFO,
      marketId: 1,
      marketChainId: 8453,
    });

    expect(resolved).toEqual({ staticSolverFeeOpen: "0.12", staticSolverFeeClose: "0.17" });
    expect(getSolverInfo).not.toHaveBeenCalled();
    expect(getMarkets).not.toHaveBeenCalled();
  });

  it("treats a supplied chain 0 as a real chain", async () => {
    const resolved = await resolveSolverInfo(config, { solverInfo: INFO, marketId: 1, marketChainId: 0 });

    expect(resolved).toEqual({ staticSolverFeeOpen: "0.13", staticSolverFeeClose: "0.18" });
    expect(getMarkets).not.toHaveBeenCalled();
  });

  it("adds nothing for a supplied null chain and does not look the chain up", async () => {
    const resolved = await resolveSolverInfo(config, { solverInfo: INFO, marketId: 1, marketChainId: null });

    expect(resolved).toEqual(BASE_FEES);
    expect(getMarkets).not.toHaveBeenCalled();
  });

  it("does not read the market list when the supplied list is empty", async () => {
    const resolved = await resolveSolverInfo(config, { solverInfo: { ...BASE_FEES, swapGasFees: [] }, marketId: 1 });

    expect(resolved).toEqual(BASE_FEES);
    expect(getSolverInfo).not.toHaveBeenCalled();
    expect(getMarkets).not.toHaveBeenCalled();
  });

  it("looks the chain up by market id when only solver info is supplied", async () => {
    getMarkets.mockResolvedValue([listed(1, 8453), listed(2, null)]);

    const resolved = await resolveSolverInfo(config, { chainId: ARBITRUM, solverInfo: INFO, marketId: 1 });

    expect(resolved).toEqual({ staticSolverFeeOpen: "0.12", staticSolverFeeClose: "0.17" });
    expect(getSolverInfo).not.toHaveBeenCalled();
    expect(getMarkets).toHaveBeenCalledTimes(1);
    expect(getMarkets).toHaveBeenCalledWith(config, { chainId: ARBITRUM, solverId: undefined });
  });

  it("reads only the list when solver info is supplied without it, keeping the supplied base amounts", async () => {
    getSolverInfo.mockResolvedValue({
      staticSolverFeeOpen: "9",
      staticSolverFeeClose: "9",
      swapGasFees: SWAP_GAS_FEES,
    });

    const resolved = await resolveSolverInfo(config, { solverInfo: BASE_FEES, marketId: 1, marketChainId: 8453 });

    expect(resolved).toEqual({ staticSolverFeeOpen: "0.12", staticSolverFeeClose: "0.17" });
    expect(getSolverInfo).toHaveBeenCalledTimes(1);
  });
});

describe("resolveSolverInfo — default reads", () => {
  it("reads the solver info and the market chain when nothing is supplied", async () => {
    getSolverInfo.mockResolvedValue(INFO);
    getMarkets.mockResolvedValue([listed(1, 8453)]);

    const resolved = await resolveSolverInfo(config, { chainId: ARBITRUM, solverId: "enigma", marketId: 1 });

    expect(resolved).toEqual({ staticSolverFeeOpen: "0.12", staticSolverFeeClose: "0.17" });
    expect(getSolverInfo).toHaveBeenCalledWith(config, {
      chainId: ARBITRUM,
      solverId: "enigma",
      signal: expect.any(AbortSignal),
    });
  });

  it("resolves a listed market with no chain to the base amounts", async () => {
    getSolverInfo.mockResolvedValue(INFO);
    getMarkets.mockResolvedValue([listed(1, null)]);

    expect(await resolveSolverInfo(config, { marketId: 1 })).toEqual(BASE_FEES);
  });

  it("does not read the market list when the solver publishes no per-chain rows", async () => {
    getSolverInfo.mockResolvedValue({ ...BASE_FEES, swapGasFees: [] });

    expect(await resolveSolverInfo(config, { marketId: 1 })).toEqual(BASE_FEES);
    expect(getMarkets).not.toHaveBeenCalled();
  });

  it("defaults omitted base amounts to '0'", async () => {
    getSolverInfo.mockResolvedValue({ swapGasFees: [] });

    expect(await resolveSolverInfo(config, { marketId: 1 })).toEqual({
      staticSolverFeeOpen: "0",
      staticSolverFeeClose: "0",
    });
  });

  it("reuses both reads across calls and markets", async () => {
    getSolverInfo.mockResolvedValue(INFO);
    getMarkets.mockResolvedValue([listed(1, 8453), listed(2, 0)]);

    await resolveSolverInfo(config, { marketId: 1 });
    const second = await resolveSolverInfo(config, { marketId: 2 });

    expect(second).toEqual({ staticSolverFeeOpen: "0.13", staticSolverFeeClose: "0.18" });
    expect(getSolverInfo).toHaveBeenCalledTimes(1);
    expect(getMarkets).toHaveBeenCalledTimes(1);
  });

  it("shares one in-flight read between concurrent callers", async () => {
    getSolverInfo.mockResolvedValue(INFO);
    getMarkets.mockResolvedValue([listed(1, 8453)]);

    await Promise.all([
      resolveSolverInfo(config, { marketId: 1 }),
      resolveSolverInfo(config, { marketId: 1 }),
      resolveSolverInfo(config, { marketId: 1 }),
    ]);

    expect(getSolverInfo).toHaveBeenCalledTimes(1);
    expect(getMarkets).toHaveBeenCalledTimes(1);
  });

  it("keeps reads of different configs apart", async () => {
    getSolverInfo.mockResolvedValue({ ...BASE_FEES, swapGasFees: [] });

    await resolveSolverInfo(config, { marketId: 1 });
    await resolveSolverInfo(newConfig(), { marketId: 1 });

    expect(getSolverInfo).toHaveBeenCalledTimes(2);
  });
});

describe("resolveSolverInfo — time", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads the solver info again once the reused value is one cache period old", async () => {
    getSolverInfo.mockResolvedValueOnce({ ...BASE_FEES, swapGasFees: [] }).mockResolvedValueOnce({
      staticSolverFeeOpen: "0.2",
      staticSolverFeeClose: "0.2",
      swapGasFees: [],
    });

    await resolveSolverInfo(config, { marketId: 1 });
    vi.advanceTimersByTime(SOLVER_READ_CACHE_MS - 1);
    expect(await resolveSolverInfo(config, { marketId: 1 })).toEqual(BASE_FEES);

    vi.advanceTimersByTime(1);
    expect(await resolveSolverInfo(config, { marketId: 1 })).toEqual({
      staticSolverFeeOpen: "0.2",
      staticSolverFeeClose: "0.2",
    });
    expect(getSolverInfo).toHaveBeenCalledTimes(2);
  });

  it("gives up on a solver info read that takes too long", async () => {
    getSolverInfo.mockImplementation(
      (_config: Config, parameters: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          parameters.signal.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );

    const pending = resolveSolverInfo(config, { marketId: 1 });
    const outcome = expect(pending).rejects.toThrow("aborted");
    await vi.advanceTimersByTimeAsync(SOLVER_INFO_READ_TIMEOUT_MS);

    await outcome;
  });
});

describe("resolveSolverInfo — failures", () => {
  it("rejects when the solver info cannot be read, instead of pricing a zero fee", async () => {
    const failure = new SymmError("api", "FETCH_SOLVER_INFO_FAILED", "solver down");
    getSolverInfo.mockRejectedValue(failure);

    await expect(resolveSolverInfo(config, { marketId: 1 })).rejects.toBe(failure);
  });

  it("does not reuse a failed read", async () => {
    getSolverInfo
      .mockRejectedValueOnce(new Error("solver down"))
      .mockResolvedValueOnce({ ...BASE_FEES, swapGasFees: [] });

    await expect(resolveSolverInfo(config, { marketId: 1 })).rejects.toThrow("solver down");
    expect(await resolveSolverInfo(config, { marketId: 1 })).toEqual(BASE_FEES);
  });

  it("prices both legs at '0' when the solver has no info endpoint (404)", async () => {
    getSolverInfo.mockRejectedValue(notFound());

    expect(await resolveSolverInfo(config, { marketId: 1 })).toEqual({
      staticSolverFeeOpen: "0",
      staticSolverFeeClose: "0",
    });
    expect(getMarkets).not.toHaveBeenCalled();
  });

  it("still rejects when only the list was to be read and that read fails", async () => {
    getSolverInfo.mockRejectedValue(new Error("solver down"));

    await expect(
      resolveSolverInfo(config, { solverInfo: BASE_FEES, marketId: 1, marketChainId: 8453 }),
    ).rejects.toThrow("solver down");
  });

  it("rejects when the market list cannot be read", async () => {
    getSolverInfo.mockResolvedValue(INFO);
    getMarkets.mockRejectedValue(new Error("markets down"));

    await expect(resolveSolverInfo(config, { marketId: 1 })).rejects.toThrow("markets down");
  });

  it("reads the market list once more for a market missing from the reused list", async () => {
    getSolverInfo.mockResolvedValue(INFO);
    getMarkets.mockResolvedValueOnce([listed(1, 8453)]).mockResolvedValueOnce([listed(1, 8453), listed(7, 0)]);

    await resolveSolverInfo(config, { marketId: 1 });
    const resolved = await resolveSolverInfo(config, { marketId: 7 });

    expect(resolved).toEqual({ staticSolverFeeOpen: "0.13", staticSolverFeeClose: "0.18" });
    expect(getMarkets).toHaveBeenCalledTimes(2);
  });

  it("throws RESOLVE_MARKET_NOT_FOUND for a market the solver does not list", async () => {
    getSolverInfo.mockResolvedValue(INFO);
    getMarkets.mockResolvedValue([listed(1, 8453)]);

    await expect(resolveSolverInfo(config, { marketId: 999 })).rejects.toMatchObject({
      code: "RESOLVE_MARKET_NOT_FOUND",
    });
  });

  it("rejects a malformed amount instead of pricing it as zero", async () => {
    getSolverInfo.mockResolvedValue({ staticSolverFeeOpen: "-1", staticSolverFeeClose: "0.1", swapGasFees: [] });

    await expect(resolveSolverInfo(config, { marketId: 1 })).rejects.toMatchObject({
      code: "INVALID_SOLVER_STATIC_FEE",
    });
  });
});

describe("resolveSolverInfoForMarkets", () => {
  it("prices several markets from one info read and one market-list read, in request order", async () => {
    getSolverInfo.mockResolvedValue(INFO);
    getMarkets.mockResolvedValue([listed(1, 8453), listed(2, 0), listed(3, null), listed(4, 42161)]);

    const resolved = await resolveSolverInfoForMarkets(config, {
      markets: [{ id: 4 }, { id: 3 }, { id: 2 }, { id: 1 }],
    });

    expect(resolved).toEqual([
      BASE_FEES,
      BASE_FEES,
      { staticSolverFeeOpen: "0.13", staticSolverFeeClose: "0.18" },
      { staticSolverFeeOpen: "0.12", staticSolverFeeClose: "0.17" },
    ]);
    expect(getSolverInfo).toHaveBeenCalledTimes(1);
    expect(getMarkets).toHaveBeenCalledTimes(1);
  });

  it("uses a supplied chain over the listed one and looks up only the rest", async () => {
    getSolverInfo.mockResolvedValue(INFO);
    getMarkets.mockResolvedValue([listed(1, 8453), listed(2, 8453)]);

    const resolved = await resolveSolverInfoForMarkets(config, {
      markets: [{ id: 1, chainId: null }, { id: 2 }, { id: 99, chainId: 0 }],
    });

    expect(resolved).toEqual([
      BASE_FEES,
      { staticSolverFeeOpen: "0.12", staticSolverFeeClose: "0.17" },
      { staticSolverFeeOpen: "0.13", staticSolverFeeClose: "0.18" },
    ]);
  });

  it("does not read the market list when every market carries its chain", async () => {
    getSolverInfo.mockResolvedValue(INFO);

    await resolveSolverInfoForMarkets(config, {
      markets: [
        { id: 1, chainId: 8453 },
        { id: 2, chainId: null },
      ],
    });

    expect(getMarkets).not.toHaveBeenCalled();
  });

  it("returns no rows for no markets", async () => {
    getSolverInfo.mockResolvedValue(INFO);

    expect(await resolveSolverInfoForMarkets(config, { markets: [] })).toEqual([]);
  });
});
