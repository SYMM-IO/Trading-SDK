import { createConfig, GaslessRequestStatus, type GaslessRequest, type GaslessService } from "@symmio/trading-core";
import { waitFor } from "@testing-library/react";
import type { PublicClient } from "viem";
import { arbitrum } from "viem/chains";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestQueryClient, renderHookWithProviders } from "../test/test-utils";
import { useGaslessRequest } from "./use-gasless-request";

const watchGaslessRequest = vi.hoisted(() => vi.fn());
const supportsGaslessStatusStream = vi.hoisted(() => vi.fn());
const invalidateAccountBalances = vi.hoisted(() => vi.fn());
vi.mock("../utils/invalidate-account-balances", () => ({ invalidateAccountBalances }));

vi.mock("@symmio/trading-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@symmio/trading-core")>();
  return {
    ...actual,
    watchGaslessRequest,
    supportsGaslessStatusStream,
    getGaslessRequestQueryOptions: (...args: Parameters<typeof actual.getGaslessRequestQueryOptions>) => ({
      ...actual.getGaslessRequestQueryOptions(...args),
      // Keep the first poll in flight until the test stream delivers a snapshot and cancels it.
      queryFn: () => new Promise<never>(() => {}),
    }),
  };
});

const GASLESS_LAYER = "0x000000000000000000000000000000000000ea51" as const;
const REQUEST_ID = "3f1d2c4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

function buildConfig(protocolInstance = "arbitrum-42161-test") {
  return createConfig({
    getClient: () => ({}) as unknown as PublicClient,
    symmioConfig: {
      [arbitrum.id]: {
        addresses: { affiliatesAddress: "0x000000000000000000000000000000000000aFF1" },
        gasless: {
          url: "https://gaslessq-staging.symmio.foundation",
          protocolInstance,
          gaslessLayerAddress: GASLESS_LAYER,
          statusStream: { enabled: true },
        },
      },
    },
  });
}

function record(status: GaslessRequestStatus): GaslessRequest {
  return {
    service: "operations",
    requestId: REQUEST_ID,
    status,
    txHash: null,
    errorCode: null,
    errorMessage: null,
    idempotencyKey: null,
    owner: null,
    walletIds: [],
    createdAt: null,
    updatedAt: null,
    operationType: "initiateWithdraw",
    accountId: null,
    feeAmountRaw: null,
  } as unknown as GaslessRequest;
}

/** Capture the stream handlers so a test can deliver frames itself. */
function captureStream() {
  const unwatch = vi.fn();
  const handle: {
    unwatch: typeof unwatch;
    emit: (request: GaslessRequest) => void;
    setLive: (live: boolean) => void;
  } = {
    unwatch,
    emit: () => {
      throw new Error("the stream has not been subscribed yet");
    },
    setLive: () => {
      throw new Error("the stream has not been subscribed yet");
    },
  };
  watchGaslessRequest.mockImplementation((_config: unknown, parameters: Record<string, never>) => {
    const params = parameters as unknown as {
      onUpdate: (update: { kind: "snapshot"; request: GaslessRequest; transactions: [] }) => void;
      onStatusChange?: (status: string, detail: null) => void;
    };
    handle.emit = (request) => params.onUpdate({ kind: "snapshot", request, transactions: [] });
    handle.setLive = (live) => params.onStatusChange?.(live ? "live" : "degraded", null);
    return unwatch;
  });
  return handle;
}

describe("useGaslessRequest with the status stream", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps a successful stream result and accepts a missing hash from an older snapshot", async () => {
    supportsGaslessStatusStream.mockReturnValue(true);
    const stream = captureStream();
    const config = buildConfig();
    const { result } = renderHookWithProviders(() => useGaslessRequest({ config, requestId: REQUEST_ID }));
    await waitFor(() => expect(watchGaslessRequest).toHaveBeenCalled());
    const success = { ...record(GaslessRequestStatus.SUCCEEDED), updatedAt: "2026-09-18T00:00:02Z" };
    stream.emit(success);
    await waitFor(() => expect(result.current.data?.status).toBe("succeeded"));
    const txHash = `0x${"ab".repeat(32)}` as const;
    stream.emit({ ...success, txHash, updatedAt: "2026-09-18T00:00:01Z" });
    await waitFor(() => expect(result.current.data?.txHash).toBe(txHash));
    expect(invalidateAccountBalances).toHaveBeenCalledTimes(1);
  });

  it("waits for the new deployment's own success before refreshing balances", async () => {
    supportsGaslessStatusStream.mockReturnValue(true);
    const stream = captureStream();
    const first = buildConfig("first");
    const second = buildConfig("second");
    const { result, rerender } = renderHookWithProviders(
      (config: typeof first) =>
        useGaslessRequest({ config, requestId: REQUEST_ID, query: { placeholderData: (previous) => previous } }),
      { initialProps: first, queryClient: createTestQueryClient() },
    );
    await waitFor(() => expect(watchGaslessRequest).toHaveBeenCalledTimes(1));
    stream.emit(record(GaslessRequestStatus.SUCCEEDED));
    await waitFor(() => expect(invalidateAccountBalances).toHaveBeenCalledTimes(1));
    rerender(second);
    await waitFor(() => expect(watchGaslessRequest).toHaveBeenCalledTimes(2));
    expect(result.current.isPlaceholderData).toBe(true);
    expect(invalidateAccountBalances).toHaveBeenCalledTimes(1);
    stream.emit(record(GaslessRequestStatus.QUEUED));
    await waitFor(() => expect(result.current.data?.status).toBe("queued"));
    stream.emit(record(GaslessRequestStatus.SUCCEEDED));
    await waitFor(() => expect(invalidateAccountBalances).toHaveBeenCalledTimes(2));
  });

  it("refreshes both services when their request IDs coincide", async () => {
    supportsGaslessStatusStream.mockReturnValue(true);
    const stream = captureStream();
    const config = buildConfig();
    const { result, rerender } = renderHookWithProviders(
      (service: GaslessService) => useGaslessRequest({ config, service, requestId: REQUEST_ID }),
      { initialProps: "operations" as GaslessService, queryClient: createTestQueryClient() },
    );
    await waitFor(() => expect(watchGaslessRequest).toHaveBeenCalledTimes(1));
    stream.emit(record(GaslessRequestStatus.SUCCEEDED));
    await waitFor(() => expect(invalidateAccountBalances).toHaveBeenCalledTimes(1));
    rerender("deposits");
    await waitFor(() => expect(watchGaslessRequest).toHaveBeenCalledTimes(2));
    stream.emit({
      ...record(GaslessRequestStatus.SUCCEEDED),
      service: "deposits",
      depositAddress: null,
      walletId: 0n,
      accountName: null,
      amountRaw: null,
      feeRaw: null,
      creditedRaw: null,
    });
    await waitFor(() => expect(result.current.data?.service).toBe("deposits"));
    expect(invalidateAccountBalances).toHaveBeenCalledTimes(2);
  });

  it("renders records the stream delivered and reports the stream live", async () => {
    supportsGaslessStatusStream.mockReturnValue(true);
    const stream = captureStream();

    const config = buildConfig();
    const { result } = renderHookWithProviders(() => useGaslessRequest({ config, requestId: REQUEST_ID }));

    await waitFor(() => expect(watchGaslessRequest).toHaveBeenCalled());
    stream.setLive(true);
    stream.emit(record(GaslessRequestStatus.SUBMITTED));

    await waitFor(() => expect(result.current.data?.status).toBe(GaslessRequestStatus.SUBMITTED));
    expect(result.current.stream.live).toBe(true);
  });

  it("stays on polling, and never subscribes, when the deployment has no stream", async () => {
    supportsGaslessStatusStream.mockReturnValue(false);
    captureStream();

    const config = buildConfig();
    const { result } = renderHookWithProviders(() => useGaslessRequest({ config, requestId: REQUEST_ID }));

    /** Give the effect a tick; nothing should subscribe, and the hook stays on its poll. */
    await waitFor(() => expect(result.current.stream.status).toBe("idle"));
    expect(watchGaslessRequest).not.toHaveBeenCalled();
    expect(result.current.stream.live).toBe(false);
  });

  it("does not subscribe when the caller forces polling", async () => {
    supportsGaslessStatusStream.mockReturnValue(true);
    captureStream();

    const config = buildConfig();
    const { result } = renderHookWithProviders(() =>
      useGaslessRequest({ config, requestId: REQUEST_ID, transport: "poll" }),
    );

    await waitFor(() => expect(result.current.stream.status).toBe("idle"));
    expect(watchGaslessRequest).not.toHaveBeenCalled();
  });

  it("releases the subscription on unmount", async () => {
    supportsGaslessStatusStream.mockReturnValue(true);
    const stream = captureStream();

    const config = buildConfig();
    const { unmount } = renderHookWithProviders(() => useGaslessRequest({ config, requestId: REQUEST_ID }));
    await waitFor(() => expect(watchGaslessRequest).toHaveBeenCalled());
    unmount();

    expect(stream.unwatch).toHaveBeenCalled();
  });
});
