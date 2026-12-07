import { PositionType } from "@symmio/trading-core";
import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockSymmioConfig, renderHookWithProviders } from "../test/test-utils";

const estimate = vi.hoisted(() => vi.fn().mockResolvedValue({ estimatedPrice: "100" }));
vi.mock("@symmio/trading-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@symmio/trading-core")>();
  return {
    ...actual,
    getEstimatedPriceQueryOptions: (...args: Parameters<typeof actual.getEstimatedPriceQueryOptions>) => ({
      ...actual.getEstimatedPriceQueryOptions(...args),
      queryFn: (context?: { signal?: AbortSignal }) => estimate(args[1], context?.signal),
    }),
  };
});

import { useEstimatedPrice } from "./use-estimated-price";

describe("useEstimatedPrice readiness", () => {
  beforeEach(() => {
    estimate.mockReset().mockResolvedValue({ estimatedPrice: "100" });
  });

  it("passes the query signal through and aborts when the last observer unmounts", async () => {
    estimate.mockImplementation(() => new Promise(() => {}));
    const { config } = createMockSymmioConfig();
    const { unmount } = renderHookWithProviders(() =>
      useEstimatedPrice({
        config,
        symbolId: 1,
        quantity: "1",
        price: "100",
        positionType: PositionType.LONG,
        entry: "open",
        debounceMs: 0,
      }),
    );
    await waitFor(() => expect(estimate).toHaveBeenCalledOnce());
    const signal = estimate.mock.calls[0]?.[1] as AbortSignal;
    expect(signal.aborted).toBe(false);
    unmount();
    expect(signal.aborted).toBe(true);
  });
  it("reports pending debounce even while the previous estimate is cached", async () => {
    const { config } = createMockSymmioConfig();
    const { result, rerender } = renderHookWithProviders(
      ({ quantity, price }) =>
        useEstimatedPrice({
          config,
          symbolId: 1,
          quantity,
          price,
          positionType: PositionType.LONG,
          entry: "open",
          debounceMs: 20,
        }),
      { initialProps: { quantity: "1", price: "100" } },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.isDebouncing).toBe(false);
    rerender({ quantity: "2", price: "101" });
    expect(result.current.isDebouncing).toBe(true);
    expect(result.current.data).toEqual({ estimatedPrice: "100" });
    await waitFor(() => expect(result.current.isDebouncing).toBe(false));
    await waitFor(() =>
      expect(estimate).toHaveBeenLastCalledWith(
        expect.objectContaining({ quantity: "2", price: "101" }),
        expect.any(AbortSignal),
      ),
    );
  });

  it("debounces markPrice and tolerance, and forwards them instead of a raw price", async () => {
    const { config } = createMockSymmioConfig();
    const { result, rerender } = renderHookWithProviders(
      ({ markPrice, tolerance }: { markPrice: string; tolerance?: number }) =>
        useEstimatedPrice({
          config,
          symbolId: 1,
          quantity: "1",
          markPrice,
          tolerance,
          positionType: PositionType.LONG,
          entry: "open",
          debounceMs: 20,
        }),
      { initialProps: { markPrice: "100", tolerance: undefined as number | undefined } },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(estimate).toHaveBeenLastCalledWith(
      expect.objectContaining({ markPrice: "100", tolerance: undefined }),
      expect.any(AbortSignal),
    );
    expect(estimate.mock.lastCall?.[0]).not.toHaveProperty("price");

    rerender({ markPrice: "101", tolerance: 80 });
    expect(result.current.isDebouncing).toBe(true);
    await waitFor(() => expect(result.current.isDebouncing).toBe(false));
    await waitFor(() =>
      expect(estimate).toHaveBeenLastCalledWith(
        expect.objectContaining({ markPrice: "101", tolerance: 80 }),
        expect.any(AbortSignal),
      ),
    );
  });

  it("stays disabled until the mark price is known", () => {
    const { config } = createMockSymmioConfig();
    renderHookWithProviders(() =>
      useEstimatedPrice({
        config,
        symbolId: 1,
        quantity: "1",
        markPrice: "",
        positionType: PositionType.LONG,
        entry: "open",
        debounceMs: 0,
      }),
    );
    expect(estimate).not.toHaveBeenCalled();
  });
});
