import { describe, expect, it } from "vitest";
import { PositionType } from "../symmio-contracts/symmio/types";
import { DEFAULT_TPSL_SLIPPAGE_LOWCAPS, priceSlippageCalculation } from "./slippage";

describe("priceSlippageCalculation", () => {
  it("defaults to 90 percent for lowcaps", () => {
    expect(DEFAULT_TPSL_SLIPPAGE_LOWCAPS).toBe(90);
  });

  it("shifts LONG trigger prices DOWN by (1 - slippage/100)", () => {
    // 100 * (1 - 0.9) = 10
    expect(priceSlippageCalculation("100", 90, PositionType.LONG, 4)).toBe("10.0000");
    // 100 * (1 - 0.1) = 90
    expect(priceSlippageCalculation("100", 10, PositionType.LONG, 2)).toBe("90.00");
  });

  it("shifts SHORT trigger prices UP by (1 + slippage/100)", () => {
    // 100 * (1 + 0.9) = 190
    expect(priceSlippageCalculation("100", 90, PositionType.SHORT, 4)).toBe("190.0000");
    // 100 * (1 + 0.1) = 110
    expect(priceSlippageCalculation("100", 10, PositionType.SHORT, 2)).toBe("110.00");
  });

  it("rounds down to pricePrecision decimals, whatever the global Decimal rounding", () => {
    // 1.2345 × 1.1 = 1.35795 → 1.3579 (the default half-up global rounding would give 1.3580)
    expect(priceSlippageCalculation("1.2345", 10, PositionType.SHORT, 4)).toBe("1.3579");
  });

  it("lets a SHORT leg shift past 100% above the trigger", () => {
    expect(priceSlippageCalculation("100", 150, PositionType.SHORT, 2)).toBe("250.00");
  });

  it("rejects 100 percent on a LONG with INVALID_SLIPPAGE instead of returning 0", () => {
    expect(() => priceSlippageCalculation("42.5", 100, PositionType.LONG, 2)).toThrow(
      expect.objectContaining({ code: "INVALID_SLIPPAGE" }),
    );
  });

  it("signs one tick for a LONG leg that falls below it", () => {
    expect(priceSlippageCalculation("0.08", 99.99, PositionType.LONG, 4)).toBe("0.0001");
    // The default 90% on an 8-tick trigger: 0.0000008 → 0.000001.
    expect(priceSlippageCalculation("0.000008", 90, PositionType.LONG, 6)).toBe("0.000001");
  });

  it("rejects a LONG leg when the trigger is below one price tick", () => {
    expect(() => priceSlippageCalculation("0.00004", 90, PositionType.LONG, 4)).toThrow(
      expect.objectContaining({ code: "PRICE_ROUNDS_TO_ZERO" }),
    );
    expect(() => priceSlippageCalculation("0.00004", 90, PositionType.LONG, 4)).toThrow(/long TP\/SL leg price/);
  });

  it("rejects a SHORT leg when the trigger is below one price tick", () => {
    expect(() => priceSlippageCalculation("0.00004", 5, PositionType.SHORT, 4)).toThrow(
      expect.objectContaining({ code: "PRICE_ROUNDS_TO_ZERO" }),
    );
  });

  it("passes trigger price through untouched when slippage is 0", () => {
    expect(priceSlippageCalculation("42.5", 0, PositionType.LONG, 4)).toBe("42.5000");
    expect(priceSlippageCalculation("42.5", 0, PositionType.SHORT, 4)).toBe("42.5000");
  });
});
