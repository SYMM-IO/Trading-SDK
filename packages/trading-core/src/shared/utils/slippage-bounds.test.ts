import { describe, expect, it } from "vitest";
import { PositionType } from "../../symmio-contracts/symmio/types";
import { SymmError } from "../errors/symm-error";
import { assertValidSlippage, isValidSlippage, toBoundPrice, toCheckedBoundPrice } from "./slippage-bounds";

const LONG_OPEN = { positionType: PositionType.LONG, entry: "open" } as const;
const SHORT_OPEN = { positionType: PositionType.SHORT, entry: "open" } as const;
const LONG_CLOSE = { positionType: PositionType.LONG, entry: "close" } as const;
const SHORT_CLOSE = { positionType: PositionType.SHORT, entry: "close" } as const;

function codeOf(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    return error instanceof SymmError ? error.code : "not-a-symm-error";
  }
  return undefined;
}

describe("isValidSlippage", () => {
  it.each([0, 50, 99.99, 100, 150, 1000])("accepts %s on a buy-side limit (long open, short close)", (slippage) => {
    expect(isValidSlippage(slippage, LONG_OPEN)).toBe(true);
    expect(isValidSlippage(slippage, SHORT_CLOSE)).toBe(true);
  });

  it.each([0, 50, 99.99])("accepts %s on a sell-side limit (short open, long close)", (slippage) => {
    expect(isValidSlippage(slippage, SHORT_OPEN)).toBe(true);
    expect(isValidSlippage(slippage, LONG_CLOSE)).toBe(true);
  });

  it.each([100, 150])("rejects %s on a sell-side limit, where the price reaches zero", (slippage) => {
    expect(isValidSlippage(slippage, SHORT_OPEN)).toBe(false);
    expect(isValidSlippage(slippage, LONG_CLOSE)).toBe(false);
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])("rejects %s on every side", (slippage) => {
    for (const order of [LONG_OPEN, SHORT_OPEN, LONG_CLOSE, SHORT_CLOSE]) {
      expect(isValidSlippage(slippage, order)).toBe(false);
    }
  });
});

describe("assertValidSlippage", () => {
  it("throws INVALID_SLIPPAGE naming the order", () => {
    expect(() => assertValidSlippage(100, LONG_CLOSE)).toThrow(/Invalid slippage "100" for a long close: .*below 100/);
    expect(codeOf(() => assertValidSlippage(100, LONG_CLOSE))).toBe("INVALID_SLIPPAGE");
    expect(codeOf(() => assertValidSlippage(-1, LONG_OPEN))).toBe("INVALID_SLIPPAGE");
  });

  it("does not throw for a valid slippage", () => {
    expect(() => assertValidSlippage(150, LONG_OPEN)).not.toThrow();
  });
});

describe("toBoundPrice", () => {
  it("moves the reference up for an order that buys and down for one that sells", () => {
    const at = { reference: "100", slippage: 5, pricePrecision: 2 };
    expect(toBoundPrice({ ...at, ...LONG_OPEN })).toBe("105.00");
    expect(toBoundPrice({ ...at, ...SHORT_CLOSE })).toBe("105.00");
    expect(toBoundPrice({ ...at, ...SHORT_OPEN })).toBe("95.00");
    expect(toBoundPrice({ ...at, ...LONG_CLOSE })).toBe("95.00");
  });

  it("allows a buy-side limit past 100%", () => {
    expect(toBoundPrice({ reference: "100", slippage: 150, pricePrecision: 2, ...LONG_OPEN })).toBe("250.00");
  });

  it("rounds down to the market's price precision", () => {
    expect(toBoundPrice({ reference: "1.2345", slippage: 1, pricePrecision: 2, ...LONG_OPEN })).toBe("1.24");
    expect(toBoundPrice({ reference: "1.2345", slippage: 1, pricePrecision: 2, ...SHORT_OPEN })).toBe("1.22");
  });

  it("computes the factor exactly, not in floating point", () => {
    // 1 − 99.99/100 in JS floating point is 0.00010000000000010001.
    expect(toBoundPrice({ reference: "1", slippage: 99.99, pricePrecision: 18, ...LONG_CLOSE })).toBe(
      "0.000100000000000000",
    );
  });

  it("signs one tick for a sell-side limit that falls below one tick", () => {
    // 0.08 × 0.0001 = 0.000008, below the 0.0001 tick at 4 decimals.
    const at = { reference: "0.08", slippage: 99.99, pricePrecision: 4 };
    expect(toBoundPrice({ ...at, ...LONG_CLOSE })).toBe("0.0001");
    expect(toBoundPrice({ ...at, ...SHORT_OPEN })).toBe("0.0001");
    // A long TP/SL leg at 90% on an 8-tick trigger: 0.0000008 → 0.000001.
    expect(toBoundPrice({ reference: "0.000008", slippage: 90, pricePrecision: 6, ...LONG_CLOSE })).toBe("0.000001");
  });

  it("keeps a sell-side limit of one tick or more as rounded down", () => {
    expect(toBoundPrice({ reference: "0.00001", slippage: 5, pricePrecision: 6, ...LONG_CLOSE })).toBe("0.000009");
    expect(toBoundPrice({ reference: "0.0000032", slippage: 5, pricePrecision: 6, ...LONG_CLOSE })).toBe("0.000003");
  });

  it("never signs one tick above the reference", () => {
    expect(toBoundPrice({ reference: "0.0001", slippage: 99.99, pricePrecision: 4, ...LONG_CLOSE })).toBe("0.0001");
    expect(toBoundPrice({ reference: "0.00009", slippage: 50, pricePrecision: 4, ...LONG_CLOSE })).toBe("0.0000");
  });

  it("does not lift a buy-side limit below one tick", () => {
    expect(toBoundPrice({ reference: "0.00004", slippage: 5, pricePrecision: 4, ...LONG_OPEN })).toBe("0.0000");
    expect(toBoundPrice({ reference: "0.00004", slippage: 5, pricePrecision: 4, ...SHORT_CLOSE })).toBe("0.0000");
  });

  it("does not lift a sell-side limit whose exact value is not above zero", () => {
    expect(toBoundPrice({ reference: "0.08", slippage: 100, pricePrecision: 4, ...LONG_CLOSE })).toBe("0.0000");
    expect(toBoundPrice({ reference: "0", slippage: 5, pricePrecision: 4, ...SHORT_OPEN })).toBe("0.0000");
  });
});

describe("toCheckedBoundPrice", () => {
  it("returns the rounded price when it is above zero", () => {
    expect(toCheckedBoundPrice({ reference: "0.08", slippage: 99.8, pricePrecision: 4, ...LONG_CLOSE })).toBe("0.0001");
  });

  it("signs one tick for a sell-side limit below one tick: mark 0.08, 99.99%, precision 4", () => {
    expect(toCheckedBoundPrice({ reference: "0.08", slippage: 99.99, pricePrecision: 4, ...LONG_CLOSE })).toBe(
      "0.0001",
    );
    expect(toCheckedBoundPrice({ reference: "0.08", slippage: 99.99, pricePrecision: 4, ...SHORT_OPEN })).toBe(
      "0.0001",
    );
  });

  it("rejects any limit when the reference is below one price tick", () => {
    const run = () => toCheckedBoundPrice({ reference: "0.00004", slippage: 5, pricePrecision: 4, ...LONG_OPEN });
    expect(codeOf(run)).toBe("PRICE_ROUNDS_TO_ZERO");
    expect(run).toThrow(
      /long open price rounds to 0 .*4-decimal.*the reference price 0\.00004 is below one price tick\./,
    );
    for (const order of [SHORT_CLOSE, SHORT_OPEN, LONG_CLOSE]) {
      expect(
        codeOf(() => toCheckedBoundPrice({ reference: "0.00004", slippage: 5, pricePrecision: 4, ...order })),
      ).toBe("PRICE_ROUNDS_TO_ZERO");
    }
  });

  it("prints a tiny reference in plain decimals, not exponent notation", () => {
    expect(() =>
      toCheckedBoundPrice({ reference: String(0.0000004), slippage: 5, pricePrecision: 6, ...LONG_OPEN }),
    ).toThrow(/the reference price 0\.0000004 is below one price tick/);
  });

  it("rejects an invalid slippage before pricing it", () => {
    expect(
      codeOf(() => toCheckedBoundPrice({ reference: "100", slippage: 100, pricePrecision: 2, ...LONG_CLOSE })),
    ).toBe("INVALID_SLIPPAGE");
  });

  it("names the caller's label in its errors", () => {
    expect(() =>
      toCheckedBoundPrice({
        reference: "0.00004",
        slippage: 5,
        pricePrecision: 4,
        ...LONG_CLOSE,
        label: "long TP/SL leg",
      }),
    ).toThrow(/The long TP\/SL leg price rounds to 0/);
  });
});
