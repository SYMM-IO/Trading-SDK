import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Config } from "../../../core/config";
import { SymmError } from "../../../shared/errors/symm-error";
import { PositionType } from "./types";

const getEstimatedPrice = vi.hoisted(() => vi.fn());

vi.mock("../../estimated-price/get-estimated-price", () => ({ getEstimatedPrice }));

import { assertOpenEstimateWithinSlippage, deriveAutoSlippage, fetchOpenEstimatePrice } from "./open-estimate-guard";

const config = {} as Config;

/** Mark 100, 5% tolerance — the band is [95, 105]. */
const PARAMS = {
  symbolId: 1,
  positionType: PositionType.LONG,
  quantity: "10",
  markPrice: "100",
  slippage: 5,
};

describe("assertOpenEstimateWithinSlippage", () => {
  beforeEach(() => {
    getEstimatedPrice.mockReset();
  });

  it("passes when the expected fill sits inside the tolerance band", async () => {
    getEstimatedPrice.mockResolvedValue({ estimatedPrice: "104" });

    await expect(assertOpenEstimateWithinSlippage(config, PARAMS)).resolves.toBeUndefined();
  });

  it("passes on the exact tolerance boundary (epsilon guard)", async () => {
    getEstimatedPrice.mockResolvedValue({ estimatedPrice: "105" });

    await expect(assertOpenEstimateWithinSlippage(config, PARAMS)).resolves.toBeUndefined();
  });

  it("rejects with SLIPPAGE_EXCEEDED when the fill deviates above the band", async () => {
    getEstimatedPrice.mockResolvedValue({ estimatedPrice: "105.02" });

    await expect(assertOpenEstimateWithinSlippage(config, PARAMS)).rejects.toThrow(/slippage tolerance/);
  });

  it("rejects on deviation below mark too — the band is absolute", async () => {
    getEstimatedPrice.mockResolvedValue({ estimatedPrice: "94" });

    await expect(assertOpenEstimateWithinSlippage(config, PARAMS)).rejects.toThrow(/slippage tolerance/);
  });

  it("asks at the mark with the user's slippage as the tolerance, on either side", async () => {
    getEstimatedPrice.mockResolvedValue({ estimatedPrice: "100" });

    await assertOpenEstimateWithinSlippage(config, PARAMS);
    expect(getEstimatedPrice).toHaveBeenLastCalledWith(
      config,
      expect.objectContaining({ markPrice: "100", tolerance: 5, entry: "open", positionType: PositionType.LONG }),
    );
    expect(getEstimatedPrice.mock.lastCall?.[1]).not.toHaveProperty("price");

    await assertOpenEstimateWithinSlippage(config, { ...PARAMS, positionType: PositionType.SHORT, slippage: 60 });
    expect(getEstimatedPrice).toHaveBeenLastCalledWith(
      config,
      expect.objectContaining({ markPrice: "100", tolerance: 60, positionType: PositionType.SHORT }),
    );
  });

  it("skips the gate when the estimate request fails", async () => {
    getEstimatedPrice.mockRejectedValue(new SymmError("api", "OPEN_ESTIMATE_UNAVAILABLE", "solver down"));

    await expect(assertOpenEstimateWithinSlippage(config, PARAMS)).resolves.toBeUndefined();
  });

  it("skips the gate on a zero estimate", async () => {
    getEstimatedPrice.mockResolvedValue({ estimatedPrice: "0" });

    await expect(assertOpenEstimateWithinSlippage(config, PARAMS)).resolves.toBeUndefined();
  });

  it("skips the gate entirely on a zero mark price", async () => {
    await expect(assertOpenEstimateWithinSlippage(config, { ...PARAMS, markPrice: "0" })).resolves.toBeUndefined();
    expect(getEstimatedPrice).not.toHaveBeenCalled();
  });

  it("gates against a pre-fetched estimate without re-asking the solver", async () => {
    await expect(assertOpenEstimateWithinSlippage(config, { ...PARAMS, expectedFillPrice: "105.02" })).rejects.toThrow(
      /slippage tolerance/,
    );
    expect(getEstimatedPrice).not.toHaveBeenCalled();
  });
});

describe("fetchOpenEstimatePrice", () => {
  beforeEach(() => {
    getEstimatedPrice.mockReset();
  });

  it("returns the solver's estimate, requested at the mark with the slippage tolerance", async () => {
    getEstimatedPrice.mockResolvedValue({ estimatedPrice: "101.5" });

    await expect(fetchOpenEstimatePrice(config, PARAMS)).resolves.toBe("101.5");
    expect(getEstimatedPrice).toHaveBeenCalledWith(
      config,
      expect.objectContaining({ markPrice: "100", tolerance: 5, entry: "open" }),
    );
  });

  it("leaves the tolerance to its default when auto slippage has none yet", async () => {
    getEstimatedPrice.mockResolvedValue({ estimatedPrice: "101.5" });

    await fetchOpenEstimatePrice(config, { ...PARAMS, slippage: undefined });
    expect(getEstimatedPrice).toHaveBeenCalledWith(
      config,
      expect.objectContaining({ markPrice: "100", tolerance: undefined }),
    );
  });

  it("returns undefined on a request failure", async () => {
    getEstimatedPrice.mockRejectedValue(new SymmError("api", "OPEN_ESTIMATE_UNAVAILABLE", "solver down"));

    await expect(fetchOpenEstimatePrice(config, PARAMS)).resolves.toBeUndefined();
  });

  it("returns undefined on a zero estimate", async () => {
    getEstimatedPrice.mockResolvedValue({ estimatedPrice: "0" });

    await expect(fetchOpenEstimatePrice(config, PARAMS)).resolves.toBeUndefined();
  });

  it("returns undefined without asking on a zero mark price", async () => {
    await expect(fetchOpenEstimatePrice(config, { ...PARAMS, markPrice: "0" })).resolves.toBeUndefined();
    expect(getEstimatedPrice).not.toHaveBeenCalled();
  });

  it.each(["OPEN_ESTIMATE_REJECTED", "ESTIMATED_PRICE_CANCELLED", "UNSUPPORTED_CHAIN"])(
    "preserves %s instead of enabling fallback",
    async (code) => {
      const error = new SymmError("api", code, "rejected");
      getEstimatedPrice.mockRejectedValue(error);
      await expect(fetchOpenEstimatePrice(config, PARAMS)).rejects.toBe(error);
    },
  );

  it("preserves unexpected failures", async () => {
    const error = new TypeError("invalid adapter");
    getEstimatedPrice.mockRejectedValue(error);
    await expect(fetchOpenEstimatePrice(config, PARAMS)).rejects.toBe(error);
  });

  it.each(["-1", "NaN", "Infinity", "invalid", "", "0.00000000000000000001"])(
    "uses fallback for an unusable estimate %s",
    async (estimatedPrice) => {
      getEstimatedPrice.mockResolvedValue({ estimatedPrice });
      await expect(fetchOpenEstimatePrice(config, PARAMS)).resolves.toBeUndefined();
    },
  );

  it("keeps waiting for an estimate without imposing a timeout", async () => {
    vi.useFakeTimers();
    try {
      let resolve!: (result: { estimatedPrice: string }) => void;
      getEstimatedPrice.mockReturnValue(
        new Promise((done) => {
          resolve = done;
        }),
      );
      let settled = false;
      const pending = fetchOpenEstimatePrice(config, PARAMS).then((result) => {
        settled = true;
        return result;
      });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(settled).toBe(false);
      resolve({ estimatedPrice: "101" });
      await expect(pending).resolves.toBe("101");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("deriveAutoSlippage", () => {
  it("LONG: bound = estimate × 1.04, expressed as percent off mark", () => {
    // 102 × 1.04 / 100 − 1 = 6.08%
    expect(deriveAutoSlippage({ markPrice: "100", expectedFillPrice: "102", positionType: PositionType.LONG })).toBe(
      6.08,
    );
  });

  it("SHORT: bound = estimate × 0.96, expressed as percent off mark", () => {
    // 1 − 98 × 0.96 / 100 = 5.92%
    expect(deriveAutoSlippage({ markPrice: "100", expectedFillPrice: "98", positionType: PositionType.SHORT })).toBe(
      5.92,
    );
  });

  it("clamps to 0 when the bound lands inside the mark", () => {
    // 90 × 1.04 = 93.6 < mark → negative percent → 0
    expect(deriveAutoSlippage({ markPrice: "100", expectedFillPrice: "90", positionType: PositionType.LONG })).toBe(0);
  });

  it("falls back to a flat 4% when the estimate is unavailable", () => {
    expect(
      deriveAutoSlippage({ markPrice: "100", expectedFillPrice: undefined, positionType: PositionType.LONG }),
    ).toBe(4);
    expect(deriveAutoSlippage({ markPrice: "0", expectedFillPrice: "102", positionType: PositionType.LONG })).toBe(4);
  });
});
