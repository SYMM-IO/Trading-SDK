import {
  createConfig,
  SymmApiError,
  SymmError,
  SymmioSupportedChainId,
  type EnigmaSolverInfo,
  type GetInstantCloseFeesReturnType,
} from "@symmio/trading-core";
import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockSymmioConfig, renderHookWithProviders } from "../test/test-utils";

const closeFees = vi.hoisted(() => vi.fn());
const solverInfo = vi.hoisted(() => vi.fn());
const markets = vi.hoisted(() => vi.fn());
vi.mock("@symmio/trading-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@symmio/trading-core")>();
  return {
    ...actual,
    getInstantCloseFeesQueryOptions: (...args: Parameters<typeof actual.getInstantCloseFeesQueryOptions>) => ({
      ...actual.getInstantCloseFeesQueryOptions(...args),
      queryFn: () => closeFees(args[1]),
    }),
  };
});
vi.mock("../solvers/use-solver-info", () => ({ useSolverInfo: solverInfo }));
vi.mock("../markets/use-markets", () => ({ useMarkets: markets }));
vi.mock("../fees/use-fee-for-user", () => ({ useFeeForUser: () => ({}) }));
vi.mock("../price-service/use-price-by-name", () => ({ usePriceByName: () => ({}) }));

import { normalizeSymmError } from "../errors/normalize-symm-error";
import { useInstantCloseFees } from "./use-instant-close-fees";

const ACCOUNT = "0x0000000000000000000000000000000000005Ab1";
const params = {
  chainId: SymmioSupportedChainId.BASE,
  solverId: "enigma",
  subAccountAddress: ACCOUNT,
  market: { id: 1 },
  quantity: "2",
  markPrice: "100",
  feeRates: { openFee: 0n, closeFee: 0n, isSet: true },
} as const;

/** What `getSolverInfo` returns: base amounts and the per-chain rows, nothing added. */
const SOLVER_INFO: EnigmaSolverInfo = {
  staticSolverFeeOpen: "0.1",
  staticSolverFeeClose: "0.1",
  swapGasFees: [{ chainId: 8453, fee: "0.02" }],
};

const FEES: GetInstantCloseFeesReturnType = {
  kind: "enigma",
  platformCloseFee: "0.1",
  notional: "200",
  closeSolverFee: "0.12",
  closeSolverFeeRate: "0.0006",
  holdingSeconds: 180,
  staticSolverFeeClose: "0.12",
  totalFee: "0.34",
};

/** The slice of a listed lowcap market the hook reads. */
function listedMarket(chainId: number | null) {
  return {
    kind: "enigma",
    symbolId: 1,
    name: "TEST",
    pricePrecision: 2,
    quantityPrecision: 3,
    hedgerFeeOpen: "0.001",
    hedgerFeeClose: "0.0006",
    chainId,
  };
}

function createCloseConfig() {
  const { config } = createMockSymmioConfig();
  return createConfig({
    getClient: config.getClient,
    symmioConfig: {
      [SymmioSupportedChainId.BASE]: {
        addresses: { affiliatesAddress: ACCOUNT },
        defaultSolverId: "enigma",
        solvers: {
          enigma: {
            name: "Enigma",
            address: ACCOUNT,
            url: "https://enigma.test",
            notifications: { url: "wss://enigma.test/ws", protocol: "enigma", channel: "test" },
          },
        },
      },
    },
  });
}

describe("useInstantCloseFees — static close fee inputs", () => {
  beforeEach(() => {
    closeFees.mockReset().mockResolvedValue(FEES);
    solverInfo.mockReset().mockReturnValue({ data: SOLVER_INFO });
    markets.mockReset().mockReturnValue({ data: [listedMarket(8453)] });
  });

  it("reads the solver info and the market's token chain itself and passes them raw to core", async () => {
    const config = createCloseConfig();
    const { result } = renderHookWithProviders(() => useInstantCloseFees({ ...params, config }));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(FEES);
    // Core makes the addition: it gets the raw info plus the chain, not a summed amount.
    expect(closeFees).toHaveBeenLastCalledWith(
      expect.objectContaining({ solverInfo: SOLVER_INFO, market: expect.objectContaining({ chainId: 8453 }) }),
    );
    expect(solverInfo).toHaveBeenCalledWith(
      expect.objectContaining({ query: expect.objectContaining({ enabled: true, staleTime: 60_000 }) }),
    );
  });

  it.each([0, null])("uses a supplied market token chain %j instead of the listed one", async (chainId) => {
    const config = createCloseConfig();
    const { result } = renderHookWithProviders(() =>
      useInstantCloseFees({ ...params, config, market: { id: 1, chainId } }),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(closeFees).toHaveBeenLastCalledWith(
      expect.objectContaining({ market: expect.objectContaining({ chainId }) }),
    );
  });

  it("does not read solver info when it is supplied with its per-chain list", async () => {
    const config = createCloseConfig();
    solverInfo.mockReturnValue({});
    const supplied: EnigmaSolverInfo = { staticSolverFeeClose: "0.3", swapGasFees: [] };
    const { result } = renderHookWithProviders(() => useInstantCloseFees({ ...params, config, solverInfo: supplied }));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    for (const call of solverInfo.mock.calls) expect(call[0].query.enabled).toBe(false);
    expect(closeFees).toHaveBeenLastCalledWith(expect.objectContaining({ solverInfo: supplied }));
  });

  it("reports a failed solver info read as the query error instead of a zero static fee", async () => {
    const config = createCloseConfig();
    const failure = normalizeSymmError(new SymmError("api", "FETCH_SOLVER_INFO_FAILED", "solver down"));
    solverInfo.mockReturnValue({ isError: true, error: failure, errorUpdatedAt: 1 });
    const { result, rerender } = renderHookWithProviders(() => useInstantCloseFees({ ...params, config }));

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toMatchObject({ code: "FETCH_SOLVER_INFO_FAILED" });
    expect(result.current.data).toBeUndefined();
    expect(closeFees).not.toHaveBeenCalled();

    // The read recovers: the preview prices with the real fees and the error clears.
    solverInfo.mockReturnValue({ data: SOLVER_INFO });
    rerender();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.error).toBeNull();
    expect(closeFees).toHaveBeenLastCalledWith(expect.objectContaining({ solverInfo: SOLVER_INFO }));
  });

  it("treats a solver without the info endpoint (404) as having no static fees", async () => {
    const config = createCloseConfig();
    solverInfo.mockReturnValue({
      isError: true,
      error: normalizeSymmError(
        new SymmApiError({
          code: "FETCH_SOLVER_INFO_FAILED",
          message: "not found",
          status: 404,
          statusText: "Not Found",
          url: "https://enigma.test/info",
          method: "GET",
        }),
      ),
    });
    const { result } = renderHookWithProviders(() => useInstantCloseFees({ ...params, config }));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(closeFees).toHaveBeenLastCalledWith(expect.objectContaining({ solverInfo: { swapGasFees: [] } }));
  });

  it("waits while the solver info is still being read", () => {
    const config = createCloseConfig();
    solverInfo.mockReturnValue({ isFetching: true });
    const { result } = renderHookWithProviders(() => useInstantCloseFees({ ...params, config }));

    expect(result.current.fetchStatus).toBe("idle");
    expect(closeFees).not.toHaveBeenCalled();
  });
});
