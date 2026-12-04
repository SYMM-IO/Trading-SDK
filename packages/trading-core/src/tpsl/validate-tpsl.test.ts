import { describe, expect, it } from "vitest";
import { PositionType } from "../symmio-contracts/symmio/types";
import type { TpSlConfig } from "./types";
import { validateTpSl } from "./validate-tpsl";

const CONFIG: TpSlConfig = {
  minPriceDistancePercent: 1,
  minProfitStopLossSpreadPercent: 2,
};

const BASE = {
  openPrice: "100",
  positionType: PositionType.LONG,
  pricePrecision: 2,
  config: CONFIG,
} as const;

describe("validateTpSl", () => {
  it("passes when only a TP is provided and it clears the sign + distance rules (LONG)", () => {
    expect(validateTpSl({ ...BASE, takeProfitPrice: "110" })).toEqual({ ok: true });
  });

  it("passes when only an SL is provided and it clears the rules (LONG)", () => {
    expect(validateTpSl({ ...BASE, stopLossPrice: "90" })).toEqual({ ok: true });
  });

  it("rejects a negative TP or SL", () => {
    const res = validateTpSl({ ...BASE, takeProfitPrice: "-5", stopLossPrice: "-1" });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.tpError).toContain("greater than 0");
      expect(res.slError).toContain("greater than 0");
    }
  });

  it("rejects a LONG TP below the open price (sign rule)", () => {
    const res = validateTpSl({ ...BASE, takeProfitPrice: "90" });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.tpError).toContain("above open price");
  });

  it("rejects a LONG SL above the open price (sign rule)", () => {
    const res = validateTpSl({ ...BASE, stopLossPrice: "110" });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.slError).toContain("below open price");
  });

  it("rejects a SHORT TP above the open price", () => {
    const res = validateTpSl({
      ...BASE,
      positionType: PositionType.SHORT,
      takeProfitPrice: "110",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.tpError).toContain("below open price");
  });

  it("rejects a SHORT SL below the open price", () => {
    const res = validateTpSl({
      ...BASE,
      positionType: PositionType.SHORT,
      stopLossPrice: "90",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.slError).toContain("above open price");
  });

  it("rejects a TP whose distance percent is under the minimum", () => {
    // 100.5 → 0.5 % < 1 % floor
    const res = validateTpSl({ ...BASE, takeProfitPrice: "100.5" });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.tpError).toContain("should be above");
  });

  it("uses `current price` in errors when isOpenPosition is true", () => {
    const res = validateTpSl({ ...BASE, takeProfitPrice: "90", isOpenPosition: true });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.tpError).toContain("current price");
  });

  it("enforces the min TP↔SL spread when both sides are set", () => {
    // TP 101, SL 99 → spread = |101-99|/99 * 100, just above the 2% floor.
    expect(
      validateTpSl({
        ...BASE,
        config: { ...CONFIG, minPriceDistancePercent: 0.5 },
        takeProfitPrice: "101",
        stopLossPrice: "99",
      }),
    ).toEqual({ ok: true });

    // Bump spread floor to 5 → now fails.
    const res = validateTpSl({
      ...BASE,
      config: { minPriceDistancePercent: 0.5, minProfitStopLossSpreadPercent: 5 },
      takeProfitPrice: "101",
      stopLossPrice: "99",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.tpError).toContain("further apart");
      expect(res.slError).toContain("further apart");
    }
  });

  it.each([
    { positionType: PositionType.LONG, takeProfitPrice: "105", stopLossPrice: "100" },
    { positionType: PositionType.SHORT, takeProfitPrice: "100", stopLossPrice: "105" },
  ])("accepts a pair exactly 5% apart relative to its smaller trigger ($positionType)", (pair) => {
    const config = { minPriceDistancePercent: 1, minProfitStopLossSpreadPercent: 5 };
    expect(validateTpSl({ ...BASE, ...pair, openPrice: "102.5", config })).toEqual({ ok: true });
    const below = pair.positionType === PositionType.LONG ? { takeProfitPrice: "104.99" } : { stopLossPrice: "104.99" };
    expect(validateTpSl({ ...BASE, ...pair, ...below, openPrice: "102.5", config })).toMatchObject({
      ok: false,
      tpError: expect.stringContaining("further apart"),
      slError: expect.stringContaining("further apart"),
    });
  });

  it("keeps a sub-tick shortfall below the distance floor even if it rounds to 1 in binary floating point", () => {
    expect(validateTpSl({ ...BASE, takeProfitPrice: "100.999999999999999999" })).toMatchObject({ ok: false });
    expect(validateTpSl({ ...BASE, takeProfitPrice: "101" })).toEqual({ ok: true });
    expect(validateTpSl({ ...BASE, openPrice: "1.1", takeProfitPrice: "1.111" })).toEqual({ ok: true });
  });

  it.each([
    { positionType: PositionType.LONG, takeProfitPrice: "101000" },
    { positionType: PositionType.SHORT, stopLossPrice: "101000" },
  ])("holds the upper 1% boundary at 18-decimal precision ($positionType)", (leg) => {
    expect(validateTpSl({ ...BASE, ...leg, openPrice: "100000.000000000000000001" }).ok).toBe(false);
    expect(validateTpSl({ ...BASE, ...leg, openPrice: "1e5" }).ok).toBe(true);
  });

  it.each([
    { positionType: PositionType.SHORT, takeProfitPrice: "99000" },
    { positionType: PositionType.LONG, stopLossPrice: "99000" },
  ])("holds the lower 1% boundary at 18-decimal precision ($positionType)", (leg) => {
    expect(validateTpSl({ ...BASE, ...leg, openPrice: "99999.999999999999999999" }).ok).toBe(false);
    expect(validateTpSl({ ...BASE, ...leg, openPrice: "1e5" }).ok).toBe(true);
  });

  it.each([PositionType.LONG, PositionType.SHORT])("keeps every digit at the 5% pair boundary (%s)", (side) => {
    const upper = "105000";
    for (const [lower, ok] of [
      ["100000.000000000000000001", false],
      ["1e5", true],
    ] as const) {
      const pair =
        side === PositionType.LONG
          ? { takeProfitPrice: upper, stopLossPrice: lower }
          : { takeProfitPrice: lower, stopLossPrice: upper };
      expect(
        validateTpSl({
          ...BASE,
          ...pair,
          positionType: side,
          openPrice: "102500",
          config: { minPriceDistancePercent: 1, minProfitStopLossSpreadPercent: 5 },
        }).ok,
      ).toBe(ok);
    }
  });

  it("rejects a zero reference for a supplied leg and a pair whose smaller trigger is zero", () => {
    const config = { minPriceDistancePercent: 0, minProfitStopLossSpreadPercent: 0 };
    expect(validateTpSl({ ...BASE, openPrice: "0", takeProfitPrice: "1", config })).toMatchObject({ ok: false });
    expect(validateTpSl({ ...BASE, takeProfitPrice: "101", stopLossPrice: "0", config })).toMatchObject({ ok: false });
  });

  it("returns ok:true when both sides are omitted", () => {
    expect(validateTpSl({ ...BASE })).toEqual({ ok: true });
  });
});
