import { describe, expect, it } from "vitest";
import { calculateClosePrice } from "./close-math";
import { PositionType } from "./types";

describe("calculateClosePrice", () => {
  it("sells below mark for a LONG close and buys above mark for a SHORT close", () => {
    const at = { markPrice: "100", slippage: 5, pricePrecision: 2 };
    expect(calculateClosePrice({ ...at, positionType: PositionType.LONG })).toBe("95.00");
    expect(calculateClosePrice({ ...at, positionType: PositionType.SHORT })).toBe("105.00");
  });

  it("lets a SHORT close limit go past 100% above mark", () => {
    expect(
      calculateClosePrice({ markPrice: "100", slippage: 150, positionType: PositionType.SHORT, pricePrecision: 2 }),
    ).toBe("250.00");
  });

  it("returns null when a LONG close slippage would zero the price limit", () => {
    expect(
      calculateClosePrice({ markPrice: "100", slippage: 100, positionType: PositionType.LONG, pricePrecision: 2 }),
    ).toBeNull();
  });

  it("returns null when a LONG close rounds to 0: mark 0.08, 99.99%, precision 4", () => {
    // 0.08 × 0.0001 = 0.000008 → 0.0000 at 4 decimals; today's helper signed it.
    expect(
      calculateClosePrice({ markPrice: "0.08", slippage: 99.99, positionType: PositionType.LONG, pricePrecision: 4 }),
    ).toBeNull();
  });

  it("keeps the smallest positive tick: mark 0.08, 99.8%, precision 4", () => {
    expect(
      calculateClosePrice({ markPrice: "0.08", slippage: 99.8, positionType: PositionType.LONG, pricePrecision: 4 }),
    ).toBe("0.0001");
  });

  it("returns null when the mark is below one price tick, even for a SHORT close", () => {
    expect(
      calculateClosePrice({ markPrice: "0.00004", slippage: 5, positionType: PositionType.SHORT, pricePrecision: 4 }),
    ).toBeNull();
  });

  it("returns null for a zero mark", () => {
    expect(
      calculateClosePrice({ markPrice: "0", slippage: 5, positionType: PositionType.LONG, pricePrecision: 2 }),
    ).toBeNull();
  });
});
