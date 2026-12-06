import { PositionType } from "@symmio/trading-react";
import { describe, expect, it } from "vitest";
import { isSlippageBelow100Only, parseSlippage, slippageHint } from "./slippage";

const LONG_OPEN = { positionType: PositionType.LONG, entry: "open" } as const;
const SHORT_OPEN = { positionType: PositionType.SHORT, entry: "open" } as const;
const LONG_CLOSE = { positionType: PositionType.LONG, entry: "close" } as const;
const SHORT_CLOSE = { positionType: PositionType.SHORT, entry: "close" } as const;

describe("parseSlippage", () => {
  it("accepts 100 and above for an order that buys (long open, short close)", () => {
    expect(parseSlippage("150", LONG_OPEN)).toBe(150);
    expect(parseSlippage("100", SHORT_CLOSE)).toBe(100);
  });

  it("rejects 100 and above for an order that sells (short open, long close)", () => {
    expect(parseSlippage("100", SHORT_OPEN)).toBeUndefined();
    expect(parseSlippage("150", LONG_CLOSE)).toBeUndefined();
    expect(parseSlippage("99.99", LONG_CLOSE)).toBe(99.99);
  });

  it.each(["", " ", "0", "-1", "abc"])("rejects %j on every side", (value) => {
    for (const order of [LONG_OPEN, SHORT_OPEN, LONG_CLOSE, SHORT_CLOSE]) {
      expect(parseSlippage(value, order)).toBeUndefined();
    }
  });
});

describe("slippage bound copy", () => {
  it("names the 100 cap only for orders that sell", () => {
    expect(isSlippageBelow100Only(SHORT_OPEN)).toBe(true);
    expect(isSlippageBelow100Only(LONG_CLOSE)).toBe(true);
    expect(isSlippageBelow100Only(LONG_OPEN)).toBe(false);
    expect(slippageHint(SHORT_OPEN)).toMatch(/below 100/);
    expect(slippageHint(LONG_OPEN)).not.toMatch(/below 100/);
  });
});
