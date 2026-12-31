import {
  createConfig,
  PositionType,
  SymmApiError,
  SymmError,
  SymmioSupportedChainId,
  type EnigmaSolverInfo,
  type GetInstantOpenFeesReturnType,
  type PrepareInstantOpenParamsReturnType,
} from "@symmio/trading-core";
import { focusManager, onlineManager, QueryClient } from "@tanstack/react-query";
import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockSymmioConfig, renderHookWithProviders } from "../test/test-utils";

const prepare = vi.hoisted(() => vi.fn());
const fees = vi.hoisted(() => vi.fn());
const estimate = vi.hoisted(() => vi.fn());
const fetchLocks = vi.hoisted(() => vi.fn());
const fetchEstimate = vi.hoisted(() => vi.fn());
const lockedParams = vi.hoisted(() => vi.fn());
const solverInfo = vi.hoisted(() => vi.fn());
vi.mock("@symmio/trading-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@symmio/trading-core")>();
  return {
    ...actual,
    getLockedParamsQueryOptions: (...args: Parameters<typeof actual.getLockedParamsQueryOptions>) => ({
      ...actual.getLockedParamsQueryOptions(...args),
      queryFn: () => fetchLocks(),
    }),
    prepareInstantOpenParamsQueryOptions: (
      ...args: Parameters<typeof actual.prepareInstantOpenParamsQueryOptions>
    ) => ({
      ...actual.prepareInstantOpenParamsQueryOptions(...args),
      queryFn: () => prepare(args[1]),
    }),
    getInstantOpenFeesQueryOptions: (...args: Parameters<typeof actual.getInstantOpenFeesQueryOptions>) => ({
      ...actual.getInstantOpenFeesQueryOptions(...args),
      queryFn: () => fees(args[1]),
    }),
    getEstimatedPriceQueryOptions: (...args: Parameters<typeof actual.getEstimatedPriceQueryOptions>) => ({
      ...actual.getEstimatedPriceQueryOptions(...args),
      queryFn: () => fetchEstimate(args[1]),
    }),
  };
});
vi.mock("../solvers/use-solver-info", () => ({ useSolverInfo: solverInfo }));
vi.mock("../estimated-price/use-estimated-price", () => ({ useEstimatedPrice: estimate }));
vi.mock("../locked-params/use-locked-params", () => ({ useLockedParams: lockedParams }));
vi.mock("../markets/use-markets", () => ({ useMarkets: () => ({}) }));
vi.mock("../fees/use-fee-for-user", () => ({ useFeeForUser: () => ({}) }));
vi.mock("../price-service/use-price-by-name", () => ({ usePriceByName: () => ({}) }));

import { normalizeSymmError } from "../errors/normalize-symm-error";
import { useInstantOpenFees } from "./use-instant-open-fees";
import { usePrepareInstantOpenParams } from "./use-prepare-instant-open-params";

const ACCOUNT = "0x0000000000000000000000000000000000005Ab1";
/** Supplied with its per-chain list, so the previews do not read solver info themselves. */
const SUPPLIED_SOLVER_INFO: EnigmaSolverInfo = { staticSolverFeeOpen: "0.5", swapGasFees: [] };
const params = {
  chainId: SymmioSupportedChainId.BASE,
  solverId: "enigma",
  subAccountAddress: ACCOUNT,
  market: {
    id: 1,
    name: "TEST",
    pricePrecision: 2,
    quantityPrecision: 3,
    minOpenSolverFeeCap: "0.01",
    minCloseSolverFeeCap: "0.01",
    hedgerFeeOpen: "0.001",
    hedgerFeeClose: "0.002",
    minAcceptablePortionLf: "0",
    minAcceptableQuoteValue: "0",
    minNotionalValue: "0",
    maxNotionalValue: 0,
    maxQuantity: "0",
    lotSize: "0.01",
    maxLeverage: 0,
  },
  positionType: PositionType.LONG,
  initialMargin: "100",
  availableBalance: "100",
  leverage: 2,
  slippage: 1,
  markPrice: "100",
  feeRates: { openFee: 0n, closeFee: 0n, isSet: true },
  solverInfo: SUPPLIED_SOLVER_INFO,
} as const;
const PREPARED: PrepareInstantOpenParamsReturnType = {
  openEstimateStatus: "available",
  estimatedOpenPrice: "100.5",
  fundingMode: "full-balance",
  subAccountAddress: ACCOUNT,
  marketId: 1,
  positionType: PositionType.LONG,
  order: { price: 101n, quantity: 190n },
  lockedParam: { cva: 7n, lf: 3n, partyAmm: 90n, partyBmm: 0n },
  margin: { amount: 100n },
};
const FEES: GetInstantOpenFeesReturnType = {
  openEstimateStatus: "available",
  estimatedOpenPrice: "100.5",
  kind: "enigma",
  fundingMode: "full-balance",
  platformOpenFee: "0.1",
  notional: "190",
  quantity: "1.9",
  openSolverFee: "0.1",
  staticSolverFeeOpen: "0.5",
  expectedSettlementLoss: "0",
  totalFee: "0.7",
};

function createPreviewConfig() {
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

describe("automatic balance previews", () => {
  beforeEach(() => {
    solverInfo.mockReset().mockReturnValue({});
    prepare.mockReset().mockResolvedValue(PREPARED);
    fees.mockReset().mockResolvedValue(FEES);
    fetchEstimate.mockReset().mockResolvedValue({
      estimatedPrice: "100.5",
      estimatedPriceWithoutShadow: "100.1",
      estimatedPriceWithoutMovementAdjustment: "100.3",
    });
    estimate.mockReset().mockReturnValue({
      data: {
        estimatedPrice: "100.5",
        estimatedPriceWithoutShadow: "100.1",
        estimatedPriceWithoutMovementAdjustment: "100.3",
      },
      isFetched: true,
      isFetching: false,
      isDebouncing: false,
    });
    lockedParams.mockReset().mockReturnValue({ data: { cva: "7", lf: "3", partyAmm: "90", partyBmm: "0" } });
  });

  afterEach(() => {
    onlineManager.setOnline(true);
    vi.useRealTimers();
  });

  it.each(["prepare", "fees"] as const)(
    "leaves polling to the frontend and refreshes the shared estimate through %s",
    async (preview) => {
      const actual = await vi.importActual<typeof import("../estimated-price/use-estimated-price")>(
        "../estimated-price/use-estimated-price",
      );
      estimate.mockImplementation(actual.useEstimatedPrice);
      // Keep query notifications on real time while advancing only polling timers.
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      const config = createPreviewConfig();
      const { result } = renderHookWithProviders(() => ({
        prepare: usePrepareInstantOpenParams({ ...params, config }),
        fees: useInstantOpenFees({ ...params, config }),
      }));
      await vi.waitFor(() => expect(result.current.prepare.isReady && result.current.fees.isReady).toBe(true));
      expect(fetchEstimate).toHaveBeenCalledTimes(1);

      await act(async () => vi.advanceTimersByTimeAsync(60_000));
      expect(fetchEstimate).toHaveBeenCalledTimes(1);

      expect(result.current.prepare.estimatedOpenPriceWithoutShadow).toBe("100.1");
      expect(result.current.prepare.estimatedOpenPriceWithoutMovementAdjustment).toBe("100.3");
      fetchEstimate.mockResolvedValueOnce({
        estimatedPrice: "100.8",
        estimatedPriceWithoutShadow: "100.2",
        estimatedPriceWithoutMovementAdjustment: "100.6",
      });
      await act(async () => {
        const refreshed = await result.current[preview].refetchEstimatedPrice({ throwOnError: true });
        expect(refreshed.data?.estimatedPrice).toBe("100.8");
      });
      expect(fetchEstimate).toHaveBeenCalledTimes(2);
      await vi.waitFor(() => {
        expect(result.current.prepare.isReady && result.current.fees.isReady).toBe(true);
        for (const action of [prepare, fees]) {
          expect(action).toHaveBeenLastCalledWith(expect.objectContaining({ estimatedOpenPrice: "100.8" }));
        }
      });
      expect(result.current.prepare.estimatedOpenPrice).toBe("100.8");
      expect(result.current.prepare.estimatedOpenPriceWithoutShadow).toBe("100.2");
      expect(result.current.prepare.estimatedOpenPriceWithoutMovementAdjustment).toBe("100.6");
      for (const action of [prepare, fees]) {
        expect(action.mock.lastCall?.[0]).not.toHaveProperty("estimatedOpenPriceWithoutShadow");
        expect(action.mock.lastCall?.[0]).not.toHaveProperty("estimatedOpenPriceWithoutMovementAdjustment");
      }
    },
  );

  it.each(["101", "100.5", null])("does not pair cached diagnostics with a supplied estimate %s", async (supplied) => {
    const config = createPreviewConfig();
    estimate.mockReturnValue({
      data: {
        estimatedPrice: "100.5",
        estimatedPriceWithoutShadow: "100.1",
        estimatedPriceWithoutMovementAdjustment: "100.3",
      },
      isFetched: true,
      isFetching: false,
      isDebouncing: false,
    });
    const { result } = renderHookWithProviders(() =>
      usePrepareInstantOpenParams({ ...params, config, estimatedOpenPrice: supplied }),
    );
    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(result.current.estimatedOpenPrice).toBe(supplied);
    expect(result.current.estimatedOpenPriceWithoutShadow).toBeUndefined();
    expect(result.current.estimatedOpenPriceWithoutMovementAdjustment).toBeUndefined();
  });

  it("keeps an active draft's estimate recovery separate from its fee observer and observes Retry-After", async () => {
    const config = createPreviewConfig();
    renderHookWithProviders(() =>
      usePrepareInstantOpenParams({ ...params, config, failedReadRefetchInterval: 15_000 }),
    );
    const options = estimate.mock.lastCall![0].query;
    expect(options.refetchInterval({ state: { status: "error", error: { retryAfterMs: 49_000 } } })).toBe(49_000);
    expect(options.refetchInterval({ state: { status: "error", error: {} } })).toBe(15_000);
    expect(
      options.refetchInterval({ state: { status: "success", error: null, data: { estimatedPrice: "100" } } }),
    ).toBe(false);
    expect(options.refetchInterval({ state: { status: "success", error: null, data: { estimatedPrice: "0" } } })).toBe(
      15_000,
    );
    expect(options.retry).toBe(false);
    expect(lockedParams.mock.lastCall![0].query.retry).toBe(false);
    expect(options.refetchOnWindowFocus).toBe(false);
    expect(options.refetchOnReconnect).toBe(false);
    expect(options.retryOnMount).toBe(false);
    expect(options.refetchOnMount({ state: { status: "error" } })).toBe(false);
    expect(estimate.mock.lastCall![0].openFunding.calculationInput.userInput).toBe("100");
  });

  it("lets a companion fee observer follow shared estimate and lock reads without starting its own requests", () => {
    const config = createPreviewConfig();
    renderHookWithProviders(() => useInstantOpenFees({ ...params, config, failedReadRefetchInterval: 0 }));
    expect(estimate.mock.lastCall![0].query.enabled).toBe(false);
    expect(lockedParams.mock.lastCall![0].query.enabled).toBe(false);
  });

  it("retains the shared cooldown on reconnect, focus and remount for an unchanged draft", async () => {
    const actual = await vi.importActual<typeof import("../estimated-price/use-estimated-price")>(
      "../estimated-price/use-estimated-price",
    );
    estimate.mockImplementation(actual.useEstimatedPrice);
    const config = createPreviewConfig();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, refetchOnReconnect: true, refetchOnWindowFocus: true } },
    });
    fetchEstimate.mockRejectedValueOnce(new SymmError("api", "OPEN_ESTIMATE_UNAVAILABLE", "Rate limited"));
    function mount() {
      return renderHookWithProviders(
        () => ({
          prepared: usePrepareInstantOpenParams({ ...params, config, failedReadRefetchInterval: 15_000 }),
          fees: useInstantOpenFees({ ...params, config, failedReadRefetchInterval: 0 }),
        }),
        { queryClient },
      );
    }
    const first = mount();
    await waitFor(() => expect(first.result.current.prepared.isReady).toBe(true));
    expect(fetchEstimate).toHaveBeenCalledTimes(1);
    first.unmount();
    const second = mount();
    await act(async () => {
      focusManager.setFocused(false);
      onlineManager.setOnline(false);
      focusManager.setFocused(true);
      onlineManager.setOnline(true);
    });
    await waitFor(() => expect(second.result.current.fees.isReady).toBe(true));
    expect(fetchEstimate).toHaveBeenCalledTimes(1);
    second.unmount();
    queryClient.clear();
    focusManager.setFocused(undefined);
  });

  it("keeps a solver refusal on both the active preview and its passive fee observer until a positive quote", async () => {
    const actual = await vi.importActual<typeof import("../estimated-price/use-estimated-price")>(
      "../estimated-price/use-estimated-price",
    );
    estimate.mockImplementation(actual.useEstimatedPrice);
    const config = createPreviewConfig();
    fetchEstimate.mockRejectedValueOnce(new SymmError("api", "OPEN_ESTIMATE_REJECTED", "Market paused"));
    const { result } = renderHookWithProviders(() => ({
      prepared: usePrepareInstantOpenParams({ ...params, config, failedReadRefetchInterval: 15_000 }),
      fees: useInstantOpenFees({ ...params, config, failedReadRefetchInterval: 0 }),
    }));
    const expectRefusal = () => {
      for (const preview of Object.values(result.current)) {
        expect(preview.error?.code).toBe("OPEN_ESTIMATE_REJECTED");
        expect(preview.isReady).toBe(false);
      }
    };
    await waitFor(expectRefusal);
    fetchEstimate.mockRejectedValueOnce(new SymmError("api", "OPEN_ESTIMATE_UNAVAILABLE", "Offline"));
    await act(async () => {
      await result.current.prepared.refetchEstimatedPrice();
    });
    await waitFor(expectRefusal);
    expect(prepare).not.toHaveBeenCalled();
    expect(fees).not.toHaveBeenCalled();
    await act(async () => {
      await result.current.prepared.refetchEstimatedPrice();
    });
    await waitFor(() => {
      for (const preview of Object.values(result.current)) {
        expect(preview.isReady).toBe(true);
        expect(preview.error).toBeNull();
      }
    });
    expect(fetchEstimate).toHaveBeenCalledTimes(3);
  });

  it("isolates account and side refusals across navigation and remount, until a positive quote or cache eviction", async () => {
    const actual = await vi.importActual<typeof import("../estimated-price/use-estimated-price")>(
      "../estimated-price/use-estimated-price",
    );
    estimate.mockImplementation(actual.useEstimatedPrice);
    const config = createPreviewConfig();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 60_000 } } });
    const reserve = "0x00000000000000000000000000000000000000ff" as const;
    let mode: "refusal" | "technical" | "invalid" | "healthy" = "refusal";
    fetchEstimate.mockImplementation(async (input) => {
      if (input.openAccount === reserve || input.positionType === PositionType.SHORT || mode === "healthy")
        return { estimatedPrice: "100.5" };
      if (mode === "invalid") return { estimatedPrice: "0" };
      throw new SymmError("api", mode === "refusal" ? "OPEN_ESTIMATE_REJECTED" : "OPEN_ESTIMATE_UNAVAILABLE", mode);
    });
    const initialProps = { subAccountAddress: ACCOUNT as `0x${string}`, positionType: PositionType.LONG };
    function mount() {
      return renderHookWithProviders(
        (selected: typeof initialProps) =>
          usePrepareInstantOpenParams({ ...params, config, ...selected, failedReadRefetchInterval: 15_000 }),
        { queryClient, initialProps },
      );
    }
    const first = mount();
    await waitFor(() => expect(first.result.current.error?.code).toBe("OPEN_ESTIMATE_REJECTED"));
    mode = "technical";
    await act(async () => {
      await first.result.current.refetchEstimatedPrice();
    });
    first.rerender({ ...initialProps, positionType: PositionType.SHORT });
    await waitFor(() => expect(first.result.current.estimatedOpenPrice).toBe("100.5"));
    first.rerender({ ...initialProps, subAccountAddress: reserve });
    await waitFor(() => expect(first.result.current.estimatedOpenPrice).toBe("100.5"));
    first.rerender(initialProps);
    await waitFor(() =>
      expect(first.result.current.validationError?.code ?? first.result.current.error?.code).toBe(
        "OPEN_ESTIMATE_REJECTED",
      ),
    );
    first.unmount();
    const second = mount();
    await waitFor(() =>
      expect(second.result.current.validationError?.code ?? second.result.current.error?.code).toBe(
        "OPEN_ESTIMATE_REJECTED",
      ),
    );
    mode = "invalid";
    await act(async () => {
      await second.result.current.refetchEstimatedPrice();
    });
    expect(second.result.current.isReady).toBe(false);
    mode = "healthy";
    await act(async () => {
      await second.result.current.refetchEstimatedPrice();
    });
    await waitFor(() => expect(second.result.current.isReady).toBe(true));
    expect(second.result.current.estimatedOpenPrice).toBe("100.5");
    mode = "refusal";
    await act(async () => {
      await second.result.current.refetchEstimatedPrice();
    });
    await waitFor(() =>
      expect(second.result.current.validationError?.code ?? second.result.current.error?.code).toBe(
        "OPEN_ESTIMATE_REJECTED",
      ),
    );
    second.unmount();
    queryClient.clear();
    mode = "technical";
    const fresh = mount();
    await waitFor(() => expect(fresh.result.current.isReady).toBe(true));
    expect(fresh.result.current.estimatedOpenPrice).toBeNull();
    fresh.unmount();
    queryClient.clear();
  });

  it("reports the active locking-parameter failure and clears it when the selected tier recovers", async () => {
    const config = createPreviewConfig();
    const error = normalizeSymmError(new Error("Locking parameters unavailable"));
    lockedParams.mockReturnValue({ isError: true, error });
    const { result, rerender } = renderHookWithProviders(() => usePrepareInstantOpenParams({ ...params, config }));
    expect(result.current.validationError).toBe(error);
    expect(result.current.isReady).toBe(false);
    expect(prepare).not.toHaveBeenCalled();
    lockedParams.mockReturnValue({ data: { cva: "7", lf: "3", partyAmm: "90", partyBmm: "0" } });
    rerender();
    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(result.current.validationError).toBeUndefined();
  });

  it("blocks both previews on a failed same-key lock refresh even when the previous data is cached", async () => {
    const actual = await vi.importActual<typeof import("../locked-params/use-locked-params")>(
      "../locked-params/use-locked-params",
    );
    lockedParams.mockImplementation(actual.useLockedParams);
    const config = createPreviewConfig();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 2 } } });
    const locks = { cva: "7", lf: "3", partyAmm: "90", partyBmm: "0" };
    fetchLocks
      .mockReset()
      .mockResolvedValueOnce(locks)
      .mockRejectedValueOnce(new Error("Locking parameters offline"))
      .mockResolvedValue(locks);
    const { result, rerender, unmount } = renderHookWithProviders(
      (prefill: boolean) => {
        const draft = { ...params, config, lockedParamPercent: prefill ? locks : undefined };
        return {
          prepared: usePrepareInstantOpenParams({ ...draft, failedReadRefetchInterval: 15_000 }),
          fees: useInstantOpenFees({ ...draft, failedReadRefetchInterval: 0 }),
        };
      },
      { initialProps: false, queryClient },
    );
    const expectReady = () => {
      expect(result.current.prepared.isReady).toBe(true);
      expect(result.current.fees.isReady).toBe(true);
    };
    await waitFor(expectReady);
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["getLockedParams"] });
    });
    await waitFor(() => {
      for (const preview of Object.values(result.current)) {
        expect(preview.isReady).toBe(false);
        expect(preview.validationError?.message).toContain("Locking parameters offline");
      }
    });
    expect(queryClient.getQueriesData({ queryKey: ["getLockedParams"] })[0]?.[1]).toEqual(locks);
    rerender(true);
    await waitFor(expectReady);
    expect(fetchLocks).toHaveBeenCalledTimes(2);
    rerender(false);
    await waitFor(expectReady);
    expect(fetchLocks).toHaveBeenCalledTimes(3);
    unmount();
    queryClient.clear();
  });

  it("drops diagnostics while inputs change, on errors and for older solvers", async () => {
    const config = createPreviewConfig();
    const settled = {
      data: {
        estimatedPrice: "100.5",
        estimatedPriceWithoutShadow: "100.1",
        estimatedPriceWithoutMovementAdjustment: "100.3",
      },
      isFetched: true,
      isFetching: false,
      isDebouncing: false,
    };
    estimate.mockReturnValue(settled);
    const { result, rerender } = renderHookWithProviders(() => usePrepareInstantOpenParams({ ...params, config }));
    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(result.current.estimatedOpenPriceWithoutShadow).toBe("100.1");
    expect(result.current.estimatedOpenPriceWithoutMovementAdjustment).toBe("100.3");

    for (const state of [
      { isDebouncing: true },
      { isFetching: true },
      { isPlaceholderData: true },
      { isError: true },
      {
        data: {
          estimatedPrice: "0",
          estimatedPriceWithoutShadow: "100.1",
          estimatedPriceWithoutMovementAdjustment: "100.3",
        },
      },
      { data: { estimatedPrice: "100.5" } },
    ]) {
      estimate.mockReturnValue({ ...settled, ...state });
      rerender();
      expect(result.current.estimatedOpenPriceWithoutShadow).toBeUndefined();
      expect(result.current.estimatedOpenPriceWithoutMovementAdjustment).toBeUndefined();
    }
  });

  it("does not expose cached diagnostics on a solver without that read", async () => {
    const config = createPreviewConfig();
    const { result } = renderHookWithProviders(() =>
      usePrepareInstantOpenParams({ ...params, config, solverId: "rasa", availableBalance: undefined }),
    );
    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(result.current.estimatedOpenPrice).toBeUndefined();
    expect(result.current.estimatedOpenPriceWithoutShadow).toBeUndefined();
    expect(result.current.estimatedOpenPriceWithoutMovementAdjustment).toBeUndefined();
  });

  it.each([true, false])("reports an over-balance margin synchronously, online=%s", (online) => {
    onlineManager.setOnline(online);
    const config = createPreviewConfig();
    estimate.mockReturnValue({ isFetched: false, isFetching: true, isDebouncing: true });
    lockedParams.mockReturnValue({});
    const { result } = renderHookWithProviders(() => {
      const inputs = {
        ...params,
        config,
        initialMargin: "101",
        market: { id: 1 },
        markPrice: undefined,
        feeRates: undefined,
        query: { retry: 3 },
      };
      return {
        prepare: usePrepareInstantOpenParams(inputs),
        fees: useInstantOpenFees(inputs),
      };
    });
    for (const query of [result.current.prepare, result.current.fees]) {
      expect(query.validationError).toMatchObject({
        code: "INVALID_TRADE_PARAMETERS",
        message: "Initial margin exceeds available balance.",
      });
      expect(query.data).toBeUndefined();
      expect(query.failureCount).toBe(0);
      expect(query.error).toBeNull();
      expect(query.fetchStatus).toBe("idle");
    }
    expect(result.current.prepare.isReady).toBe(false);
    expect(prepare).not.toHaveBeenCalled();
    expect(fees).not.toHaveBeenCalled();
    for (const call of estimate.mock.calls) {
      expect(call[0].query.enabled).toBe(false);
    }
    for (const call of lockedParams.mock.calls) {
      expect(call[0].query.enabled).toBe(false);
    }
  });

  it("removes a cached preview immediately for invalid input and recovers when corrected", async () => {
    const config = createPreviewConfig();
    const { result, rerender } = renderHookWithProviders(
      ({ margin }) => ({
        prepare: usePrepareInstantOpenParams({ ...params, config, initialMargin: margin }),
        fees: useInstantOpenFees({ ...params, config, initialMargin: margin }),
      }),
      { initialProps: { margin: "100" } },
    );
    await waitFor(() => expect(result.current.prepare.isReady).toBe(true));
    await waitFor(() => expect(result.current.fees.isSuccess).toBe(true));
    estimate.mockReturnValue({ isFetched: false, isFetching: true, isDebouncing: true });
    rerender({ margin: "101" });
    expect(result.current.prepare.data).toBeUndefined();
    expect(result.current.fees.data).toBeUndefined();
    expect(result.current.prepare.isReady).toBe(false);
    expect(result.current.prepare.validationError?.code).toBe("INVALID_TRADE_PARAMETERS");
    expect(result.current.fees.validationError?.code).toBe("INVALID_TRADE_PARAMETERS");
    expect(estimate).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: expect.objectContaining({ enabled: false }) }),
    );

    estimate.mockReturnValue({
      data: { estimatedPrice: "100.5" },
      isFetched: true,
      isFetching: false,
      isDebouncing: false,
    });
    rerender({ margin: "99" });
    await waitFor(() => expect(result.current.prepare.isReady).toBe(true));
    await waitFor(() => expect(result.current.fees.isSuccess).toBe(true));
    expect(result.current.prepare.error).toBeNull();
    expect(result.current.prepare.validationError).toBeUndefined();
    expect(result.current.fees.validationError).toBeUndefined();
    expect(prepare).toHaveBeenLastCalledWith(expect.objectContaining({ initialMargin: "99" }));
  });

  it("does not start validation or estimates when the caller disables the hooks", async () => {
    const config = createPreviewConfig();
    const inputs = { ...params, config, initialMargin: "101", query: { enabled: false } };
    const { result } = renderHookWithProviders(() => ({
      prepare: usePrepareInstantOpenParams(inputs),
      fees: useInstantOpenFees(inputs),
    }));
    expect(result.current.prepare.error).toBeNull();
    expect(result.current.prepare.validationError).toBeUndefined();
    expect(result.current.fees.validationError).toBeUndefined();
    expect(result.current.fees.error).toBeNull();
    expect(result.current.prepare.isReady).toBe(false);
    expect(prepare).not.toHaveBeenCalled();
    expect(fees).not.toHaveBeenCalled();
    for (const call of estimate.mock.calls) expect(call[0].query.enabled).toBe(false);
  });

  it("forwards the same balance, estimate, locks, and static fees to both core previews", async () => {
    const config = createPreviewConfig();
    const { result } = renderHookWithProviders(() => ({
      prepare: usePrepareInstantOpenParams({ ...params, config }),
      fees: useInstantOpenFees({ ...params, config }),
    }));
    await waitFor(() => expect(result.current.prepare.isReady).toBe(true));
    await waitFor(() => expect(result.current.fees.isSuccess).toBe(true));
    for (const action of [prepare, fees]) {
      expect(action).toHaveBeenCalledWith(
        expect.objectContaining({
          initialMargin: "100",
          availableBalance: "100",
          estimatedOpenPrice: "100.5",
          solverInfo: params.solverInfo,
          lockedParamPercent: { cva: "7", lf: "3", partyAmm: "90", partyBmm: "0" },
        }),
      );
    }
    expect(lockedParams).toHaveBeenCalledWith(
      expect.objectContaining({ query: expect.objectContaining({ enabled: true }) }),
    );
    expect(result.current.prepare.data?.fundingMode).toBe("full-balance");
    expect(result.current.fees.data?.fundingMode).toBe("full-balance");
  });

  it("waits for cached solver info and passes the same static fees to both previews", async () => {
    const config = createPreviewConfig();
    solverInfo.mockReturnValue({ isFetching: true });
    const { result, rerender } = renderHookWithProviders(() => ({
      prepare: usePrepareInstantOpenParams({ ...params, config, solverInfo: undefined }),
      fees: useInstantOpenFees({ ...params, config, solverInfo: undefined }),
    }));
    expect(prepare).not.toHaveBeenCalled();
    expect(fees).not.toHaveBeenCalled();
    solverInfo.mockReturnValue({ data: { staticSolverFeeOpen: "0.75" }, isFetching: false });
    rerender();
    await waitFor(() => expect(result.current.prepare.isReady && result.current.fees.isReady).toBe(true));
    for (const action of [prepare, fees]) {
      expect(action).toHaveBeenLastCalledWith(expect.objectContaining({ solverInfo: { staticSolverFeeOpen: "0.75" } }));
    }
  });

  it("settles unavailable inputs explicitly without putting fetches back inside core", async () => {
    const config = createPreviewConfig();
    // A solver without the info endpoint (404) publishes no static fees; that is not a failed read.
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
    estimate.mockReturnValue({ isFetched: true, isError: true, isFetching: false, isDebouncing: false });
    const { result } = renderHookWithProviders(() => ({
      prepare: usePrepareInstantOpenParams({ ...params, config, solverInfo: undefined }),
      fees: useInstantOpenFees({ ...params, config, solverInfo: undefined }),
    }));
    await waitFor(() => expect(result.current.prepare.isReady && result.current.fees.isReady).toBe(true));
    expect(result.current.prepare.estimatedOpenPrice).toBeNull();
    for (const action of [prepare, fees]) {
      expect(action).toHaveBeenLastCalledWith(
        expect.objectContaining({ solverInfo: { swapGasFees: [] }, estimatedOpenPrice: null }),
      );
    }
  });

  it("reports a failed solver info read as an input error instead of previewing a zero static fee", async () => {
    const config = createPreviewConfig();
    const failure = normalizeSymmError(new SymmError("api", "FETCH_SOLVER_INFO_FAILED", "solver down"));
    solverInfo.mockReturnValue({ isError: true, error: failure, errorUpdatedAt: 1 });
    const { result, rerender } = renderHookWithProviders(() => ({
      prepare: usePrepareInstantOpenParams({ ...params, config, solverInfo: undefined }),
      fees: useInstantOpenFees({ ...params, config, solverInfo: undefined }),
    }));

    await waitFor(() => expect(result.current.prepare.validationError).toBe(failure));
    expect(result.current.fees.validationError).toBe(failure);
    expect(result.current.prepare.isReady || result.current.fees.isReady).toBe(false);
    expect(prepare).not.toHaveBeenCalled();
    expect(fees).not.toHaveBeenCalled();

    // The read recovers: the previews run with the real fees and the error clears.
    solverInfo.mockReturnValue({ data: { staticSolverFeeOpen: "0.75", swapGasFees: [] } });
    rerender();
    await waitFor(() => expect(result.current.prepare.isReady && result.current.fees.isReady).toBe(true));
    expect(result.current.prepare.validationError).toBeUndefined();
    expect(fees).toHaveBeenLastCalledWith(
      expect.objectContaining({ solverInfo: { staticSolverFeeOpen: "0.75", swapGasFees: [] } }),
    );
  });

  it("does not read solver info when it is supplied with its per-chain list", () => {
    const config = createPreviewConfig();
    renderHookWithProviders(() => useInstantOpenFees({ ...params, config }));

    for (const call of solverInfo.mock.calls) expect(call[0].query.enabled).toBe(false);
  });

  it("reads only the per-chain list when solver info is supplied without it", async () => {
    const config = createPreviewConfig();
    const swapGasFees = [{ chainId: 8453, fee: "0.02" }];
    solverInfo.mockReturnValue({ data: { staticSolverFeeOpen: "9", swapGasFees } });
    const { result } = renderHookWithProviders(() =>
      useInstantOpenFees({ ...params, config, solverInfo: { staticSolverFeeOpen: "0.5" } }),
    );

    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(solverInfo).toHaveBeenCalledWith(
      expect.objectContaining({ query: expect.objectContaining({ enabled: true, staleTime: 60_000 }) }),
    );
    // The supplied base amount is kept; only the list comes from the read.
    expect(fees).toHaveBeenLastCalledWith(
      expect.objectContaining({ solverInfo: { staticSolverFeeOpen: "0.5", swapGasFees } }),
    );
  });

  it("passes the market's token chain to core and sizes a balance open with the summed static fee", async () => {
    const config = createPreviewConfig();
    const solverInfoWithGas = { staticSolverFeeOpen: "0.5", swapGasFees: [{ chainId: 8453, fee: "0.02" }] };
    const { result } = renderHookWithProviders(() => ({
      prepare: usePrepareInstantOpenParams({
        ...params,
        config,
        market: { ...params.market, chainId: 8453 },
        solverInfo: solverInfoWithGas,
      }),
      fees: useInstantOpenFees({
        ...params,
        config,
        market: { ...params.market, chainId: 8453 },
        solverInfo: solverInfoWithGas,
      }),
    }));

    await waitFor(() => expect(result.current.prepare.isReady && result.current.fees.isReady).toBe(true));
    // Core gets the raw solver info plus the chain and makes the addition itself.
    for (const action of [prepare, fees]) {
      expect(action).toHaveBeenLastCalledWith(
        expect.objectContaining({
          solverInfo: solverInfoWithGas,
          market: expect.objectContaining({ chainId: 8453 }),
        }),
      );
    }
    // The balance-sized estimate is asked with the amount the open will really fund: 0.5 + 0.02.
    expect(estimate).toHaveBeenLastCalledWith(
      expect.objectContaining({ openFunding: expect.objectContaining({ staticSolverFeeOpen: "0.52" }) }),
    );
  });

  it("holds a balance-sized estimate until the market's token chain is known", () => {
    const config = createPreviewConfig();
    const solverInfoWithGas = { staticSolverFeeOpen: "0.5", swapGasFees: [{ chainId: 8453, fee: "0.02" }] };
    renderHookWithProviders(() => useInstantOpenFees({ ...params, config, solverInfo: solverInfoWithGas }));

    // The market list is not loaded in this test, so the chain is unknown: no sizing with a guessed fee.
    for (const call of estimate.mock.calls) expect(call[0].openFunding).toBeUndefined();
  });

  it("reports a malformed static fee as an input error", async () => {
    const config = createPreviewConfig();
    const { result } = renderHookWithProviders(() =>
      useInstantOpenFees({ ...params, config, solverInfo: { staticSolverFeeOpen: "-1", swapGasFees: [] } }),
    );

    await waitFor(() => expect(result.current.validationError?.code).toBe("INVALID_SOLVER_STATIC_FEE"));
    expect(fees).not.toHaveBeenCalled();
  });

  it("accepts an explicitly unavailable estimate without waiting for the estimate hook", async () => {
    const config = createPreviewConfig();
    estimate.mockReturnValue({ isFetched: false, isFetching: true, isDebouncing: true });
    const { result } = renderHookWithProviders(() => ({
      prepare: usePrepareInstantOpenParams({ ...params, config, estimatedOpenPrice: null }),
      fees: useInstantOpenFees({ ...params, config, estimatedOpenPrice: null }),
    }));
    await waitFor(() => expect(result.current.prepare.isReady && result.current.fees.isReady).toBe(true));
    expect(result.current.prepare.estimatedOpenPrice).toBeNull();
    for (const call of estimate.mock.calls) expect(call[0].query.enabled).toBe(false);
    for (const action of [prepare, fees]) {
      expect(action).toHaveBeenLastCalledWith(expect.objectContaining({ estimatedOpenPrice: null }));
    }
  });

  it.each(["OPEN_ESTIMATE_REJECTED", "ESTIMATED_PRICE_CANCELLED"])(
    "surfaces %s instead of preparing a fallback from retained data",
    async (code) => {
      const config = createPreviewConfig();
      const error = normalizeSymmError(new SymmError("api", code, "estimate rejected"));
      estimate.mockReturnValue({
        data: { estimatedPrice: "100.5" },
        error,
        isError: true,
        isFetched: true,
        isFetching: false,
        isDebouncing: false,
      });
      const { result } = renderHookWithProviders(() => ({
        prepare: usePrepareInstantOpenParams({ ...params, config }),
        fees: useInstantOpenFees({ ...params, config }),
      }));
      await waitFor(() => expect(result.current.prepare.isError && result.current.fees.isError).toBe(true));
      expect(result.current.prepare.error?.code).toBe(code);
      expect(result.current.prepare.isReady || result.current.fees.isReady).toBe(false);
      expect(prepare).not.toHaveBeenCalled();
      expect(fees).not.toHaveBeenCalled();
    },
  );

  it("discards a retained estimate after a technical refetch failure", async () => {
    const config = createPreviewConfig();
    const error = normalizeSymmError(new SymmError("api", "OPEN_ESTIMATE_UNAVAILABLE", "network unavailable"));
    estimate.mockReturnValue({
      data: { estimatedPrice: "100.5" },
      error,
      isError: true,
      isFetched: true,
      isFetching: false,
      isDebouncing: false,
    });
    const { result } = renderHookWithProviders(() => usePrepareInstantOpenParams({ ...params, config }));
    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(result.current.estimatedOpenPrice).toBeNull();
    expect(prepare).toHaveBeenCalledWith(expect.objectContaining({ estimatedOpenPrice: null }));
  });

  it("surfaces the latest refusal when a refresh keeps the same error code and message", async () => {
    const config = createPreviewConfig();
    const first = normalizeSymmError(
      new SymmError("api", "OPEN_ESTIMATE_REJECTED", "Solver refused", { cause: new Error("first refusal") }),
    );
    const second = normalizeSymmError(
      new SymmError("api", "OPEN_ESTIMATE_REJECTED", "Solver refused", { cause: new Error("latest refusal") }),
    );
    estimate.mockReturnValue({
      error: first,
      errorUpdatedAt: 1,
      isError: true,
      isFetched: true,
      isFetching: false,
      isDebouncing: false,
    });
    const { result, rerender } = renderHookWithProviders(() => ({
      prepare: usePrepareInstantOpenParams({ ...params, config }),
      fees: useInstantOpenFees({ ...params, config }),
    }));
    await waitFor(() => {
      expect(result.current.prepare.error).toBe(first);
      expect(result.current.fees.error).toBe(first);
    });
    estimate.mockReturnValue({
      error: second,
      errorUpdatedAt: 2,
      isError: true,
      isFetched: true,
      isFetching: false,
      isDebouncing: false,
    });
    rerender();
    await waitFor(() => {
      expect(result.current.prepare.error).toBe(second);
      expect(result.current.fees.error).toBe(second);
    });
    expect(result.current.prepare.isReady || result.current.fees.isReady).toBe(false);
    expect(prepare).not.toHaveBeenCalled();
    expect(fees).not.toHaveBeenCalled();
  });

  it("does not fetch locked parameters for a typed fee preview without a balance budget", async () => {
    const config = createPreviewConfig();
    lockedParams.mockReturnValue({});
    const { result } = renderHookWithProviders(() =>
      useInstantOpenFees({ ...params, config, availableBalance: undefined }),
    );
    await waitFor(() => expect(result.current.isReady).toBe(true));
    for (const call of lockedParams.mock.calls) expect(call[0].query.enabled).toBe(false);
  });

  it("keeps preparation failures in query.error instead of validationError", async () => {
    const config = createPreviewConfig();
    prepare.mockRejectedValue(new Error("Preparation failed"));
    const { result } = renderHookWithProviders(() => usePrepareInstantOpenParams({ ...params, config }));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.validationError).toBeUndefined();
    expect(result.current.isReady).toBe(false);
    expect(result.current.error?.message).toBe("Preparation failed");
  });

  it("blocks submission while a changed balance is being prepared, then restores typed mode", async () => {
    const config = createPreviewConfig();
    const { result, rerender } = renderHookWithProviders(
      ({ balance }) => usePrepareInstantOpenParams({ ...params, availableBalance: balance, config }),
      { initialProps: { balance: "100" } },
    );
    await waitFor(() => expect(result.current.isReady).toBe(true));
    let finish!: (value: PrepareInstantOpenParamsReturnType) => void;
    prepare.mockImplementationOnce(
      () =>
        new Promise<PrepareInstantOpenParamsReturnType>((resolve) => {
          finish = resolve;
        }),
    );
    rerender({ balance: "200" });
    expect(result.current.isReady).toBe(false);
    expect(result.current.isPlaceholderData).toBe(true);
    await act(async () => finish({ ...PREPARED, fundingMode: "initial-margin" }));
    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(result.current.data?.fundingMode).toBe("initial-margin");
    expect(prepare).toHaveBeenLastCalledWith(expect.objectContaining({ availableBalance: "200" }));
  });

  it("does not treat cached data as ready while the fill estimate is debouncing or fetching", async () => {
    const config = createPreviewConfig();
    const { result, rerender } = renderHookWithProviders(() => usePrepareInstantOpenParams({ ...params, config }));
    await waitFor(() => expect(result.current.isReady).toBe(true));
    estimate.mockReturnValue({
      data: { estimatedPrice: "100.5" },
      isFetched: true,
      isFetching: false,
      isDebouncing: true,
    });
    rerender();
    expect(result.current.isReady).toBe(false);
    estimate.mockReturnValue({
      data: { estimatedPrice: "100.5" },
      isFetched: true,
      isFetching: true,
      isDebouncing: false,
    });
    rerender();
    expect(result.current.isReady).toBe(false);
  });

  it("does not enable submission for a disabled preparation with cached data", async () => {
    const config = createPreviewConfig();
    const { result, rerender } = renderHookWithProviders(
      ({ enabled }) => usePrepareInstantOpenParams({ ...params, config, query: { enabled } }),
      { initialProps: { enabled: true } },
    );
    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(result.current.estimatedOpenPriceWithoutShadow).toBe("100.1");
    expect(result.current.estimatedOpenPriceWithoutMovementAdjustment).toBe("100.3");
    rerender({ enabled: false });
    expect(result.current.isReady).toBe(false);
    expect(result.current.estimatedOpenPriceWithoutShadow).toBeUndefined();
    expect(result.current.estimatedOpenPriceWithoutMovementAdjustment).toBeUndefined();
  });
});

describe("open estimate request", () => {
  beforeEach(() => {
    solverInfo.mockReset().mockReturnValue({});
    prepare.mockReset().mockResolvedValue(PREPARED);
    fees.mockReset().mockResolvedValue(FEES);
    lockedParams.mockReset().mockReturnValue({ data: { cva: "7", lf: "3", partyAmm: "90", partyBmm: "0" } });
    estimate.mockReset().mockReturnValue({
      data: { estimatedPrice: "100.5" },
      isFetched: true,
      isFetching: false,
      isDebouncing: false,
    });
  });

  it("asks at the mark with the user's slippage as the tolerance, not a raw request price", () => {
    const config = createPreviewConfig();
    renderHookWithProviders(() => usePrepareInstantOpenParams({ ...params, slippage: 60, config }));

    expect(estimate).toHaveBeenCalledWith(expect.objectContaining({ markPrice: "100", tolerance: 60, entry: "open" }));
    expect(estimate.mock.lastCall?.[0]).not.toHaveProperty("price");
  });
});
