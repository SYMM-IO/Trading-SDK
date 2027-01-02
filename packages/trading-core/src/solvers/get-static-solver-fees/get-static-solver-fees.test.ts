import type { PublicClient } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDefaultSolver, SymmioSupportedChainId } from "../../core/chains";
import { createConfig, type Config } from "../../core/config";

const getInfo = vi.hoisted(() => vi.fn());
const getContractSymbols = vi.hoisted(() => vi.fn());

vi.mock("../types/generated/enigma-solver", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../types/generated/enigma-solver")>();
  return { ...actual, getInfo, getContractSymbols };
});

import { getStaticSolverFees } from "./get-static-solver-fees";
import { getStaticSolverFeesQueryKey, getStaticSolverFeesQueryOptions } from "./query";

const ARBITRUM = SymmioSupportedChainId.ARBITRUM;
const BASE = SymmioSupportedChainId.BASE;

/** Solver reads are reused per config, so every test starts from its own. */
function newConfig(): Config {
  return createConfig({
    getClient: () => ({}) as PublicClient,
    symmioConfig: {
      [ARBITRUM]: { addresses: { affiliatesAddress: "0x000000000000000000000000000000000000aFF1" } },
    },
  });
}

/** The wire shape the staging solver serves: base 0.1 / 0.1 and 0.02 per listed chain. */
const WIRE_INFO = {
  static_solver_fee_open: "0.1",
  static_solver_fee_close: "0.1",
  swap_gas_fees: [
    { chain_id: 0, fee: "0.02" },
    { chain_id: 8453, fee: "0.02" },
  ],
};

function wireSymbol(symbolId: number, chainId: number | null) {
  return { symbol_id: symbolId, name: `M${symbolId}`, symbol: `M${symbolId}`, chain_id: chainId };
}

let config: Config;

beforeEach(() => {
  config = newConfig();
  getInfo.mockReset();
  getContractSymbols.mockReset();
});

describe("getStaticSolverFees", () => {
  it("returns the final open and close fee per market from one info read and one market-list read", async () => {
    getInfo.mockResolvedValue({ data: WIRE_INFO });
    getContractSymbols.mockResolvedValue({
      data: { symbols: [wireSymbol(1, 8453), wireSymbol(17, 0), wireSymbol(90, 42161), wireSymbol(5, null)] },
    });

    const fees = await getStaticSolverFees(config, {
      chainId: ARBITRUM,
      markets: [{ id: 1 }, { id: 17 }, { id: 90 }, { id: 5 }],
    });

    expect(fees).toEqual([
      { marketId: 1, staticSolverFeeOpen: "0.12", staticSolverFeeClose: "0.12" },
      { marketId: 17, staticSolverFeeOpen: "0.12", staticSolverFeeClose: "0.12" },
      // On a chain the solver lists no amount for, and with no chain at all: the base fee only.
      { marketId: 90, staticSolverFeeOpen: "0.1", staticSolverFeeClose: "0.1" },
      { marketId: 5, staticSolverFeeOpen: "0.1", staticSolverFeeClose: "0.1" },
    ]);
    expect(getInfo).toHaveBeenCalledTimes(1);
    expect(getInfo).toHaveBeenCalledWith({ baseURL: getDefaultSolver(ARBITRUM).url, signal: expect.any(AbortSignal) });
    expect(getContractSymbols).toHaveBeenCalledTimes(1);
  });

  it("reads nothing when solver info and every market chain are supplied", async () => {
    const fees = await getStaticSolverFees(config, {
      markets: [
        { id: 1, chainId: 8453 },
        { id: 2, chainId: null },
      ],
      solverInfo: {
        staticSolverFeeOpen: "0.1",
        staticSolverFeeClose: "0.2",
        swapGasFees: [{ chainId: 8453, fee: "0.05" }],
      },
    });

    expect(fees).toEqual([
      { marketId: 1, staticSolverFeeOpen: "0.15", staticSolverFeeClose: "0.25" },
      { marketId: 2, staticSolverFeeOpen: "0.1", staticSolverFeeClose: "0.2" },
    ]);
    expect(getInfo).not.toHaveBeenCalled();
    expect(getContractSymbols).not.toHaveBeenCalled();
  });

  it("returns the base fee and skips the market list when the solver publishes no per-chain rows", async () => {
    getInfo.mockResolvedValue({
      data: { static_solver_fee_open: "0.1", static_solver_fee_close: "0.1", swap_gas_fees: [] },
    });

    expect(await getStaticSolverFees(config, { markets: [{ id: 1 }] })).toEqual([
      { marketId: 1, staticSolverFeeOpen: "0.1", staticSolverFeeClose: "0.1" },
    ]);
    expect(getContractSymbols).not.toHaveBeenCalled();
  });

  it("rejects when the solver info cannot be read, instead of returning zero fees", async () => {
    getInfo.mockRejectedValue(new Error("solver down"));

    await expect(getStaticSolverFees(config, { markets: [{ id: 1 }] })).rejects.toMatchObject({
      code: "FETCH_SOLVER_INFO_FAILED",
    });
  });

  it("throws UNSUPPORTED_BY_SOLVER for a non-enigma solver before hitting the wire", async () => {
    await expect(
      getStaticSolverFees(config, { chainId: BASE, solverId: "rasa", markets: [{ id: 1 }] }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_BY_SOLVER" });
    expect(getInfo).not.toHaveBeenCalled();
  });
});

describe("getStaticSolverFeesQueryOptions", () => {
  it("keys the query by the markets and the chain config, and resolves the final fees", async () => {
    getInfo.mockResolvedValue({ data: WIRE_INFO });
    const markets = [{ id: 1, chainId: 8453 }];

    const options = getStaticSolverFeesQueryOptions(config, { chainId: ARBITRUM, markets });

    expect(options.queryKey).toEqual(
      getStaticSolverFeesQueryKey({ chainId: ARBITRUM, markets, configKey: config.getChainConfigKey(ARBITRUM) }),
    );
    expect(options.enabled).toBe(true);
    await expect(options.queryFn!({} as never)).resolves.toEqual([
      { marketId: 1, staticSolverFeeOpen: "0.12", staticSolverFeeClose: "0.12" },
    ]);
  });

  it("changes the key when a market or its chain changes", () => {
    const key = (markets: { id: number; chainId?: number | null }[]) =>
      getStaticSolverFeesQueryKey({ chainId: ARBITRUM, markets });

    expect(key([{ id: 1 }])).not.toEqual(key([{ id: 2 }]));
    expect(key([{ id: 1, chainId: 0 }])).not.toEqual(key([{ id: 1, chainId: null }]));
  });

  it("is disabled with no markets and honours a caller's enabled flag", () => {
    expect(getStaticSolverFeesQueryOptions(config, { markets: [] }).enabled).toBe(false);
    expect(getStaticSolverFeesQueryOptions(config, { markets: [{ id: 1 }], query: { enabled: false } }).enabled).toBe(
      false,
    );
  });
});
