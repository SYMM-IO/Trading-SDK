import { describe, expect, it } from "vitest";
import { SymmError } from "../../shared/errors/symm-error";
import { PositionType } from "../../symmio-contracts/symmio/types";
import {
  ESTIMATED_PRICE_MIN_TOLERANCE,
  effectiveEstimateTolerance,
  toEstimateRequestPrice,
} from "./estimate-request-price";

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

describe("toEstimateRequestPrice", () => {
  it("defaults to a 50% limit, above mark for an order that buys and below for one that sells", () => {
    expect(ESTIMATED_PRICE_MIN_TOLERANCE).toBe(50);
    expect(toEstimateRequestPrice({ markPrice: "100", ...LONG_OPEN })).toBe("150");
    expect(toEstimateRequestPrice({ markPrice: "100", ...SHORT_CLOSE })).toBe("150");
    expect(toEstimateRequestPrice({ markPrice: "100", ...SHORT_OPEN })).toBe("50");
    expect(toEstimateRequestPrice({ markPrice: "100", ...LONG_CLOSE })).toBe("50");
  });

  it("raises a tolerance below 50 to 50 — the request the open flow sent before", () => {
    expect(toEstimateRequestPrice({ markPrice: "100", tolerance: 5, ...LONG_OPEN })).toBe("150");
    expect(toEstimateRequestPrice({ markPrice: "100", tolerance: 5, ...SHORT_OPEN })).toBe("50");
    expect(toEstimateRequestPrice({ markPrice: "100", tolerance: 0, ...LONG_OPEN })).toBe("150");
  });

  it("uses a tolerance above 50 as given", () => {
    expect(toEstimateRequestPrice({ markPrice: "100", tolerance: 60, ...LONG_OPEN })).toBe("160");
    expect(toEstimateRequestPrice({ markPrice: "100", tolerance: 60, ...SHORT_OPEN })).toBe("40");
    expect(toEstimateRequestPrice({ markPrice: "100", tolerance: 80, ...LONG_CLOSE })).toBe("20");
  });

  it("has no upper cap for an order that buys", () => {
    expect(toEstimateRequestPrice({ markPrice: "100", tolerance: 150, ...LONG_OPEN })).toBe("250");
    expect(toEstimateRequestPrice({ markPrice: "100", tolerance: 150, ...SHORT_CLOSE })).toBe("250");
  });

  it.each([100, 150])("rejects %s for an order that sells, where the limit reaches 0", (tolerance) => {
    expect(codeOf(() => toEstimateRequestPrice({ markPrice: "100", tolerance, ...SHORT_OPEN }))).toBe(
      "INVALID_TOLERANCE",
    );
    expect(codeOf(() => toEstimateRequestPrice({ markPrice: "100", tolerance, ...LONG_CLOSE }))).toBe(
      "INVALID_TOLERANCE",
    );
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])("rejects tolerance %s on every side", (tolerance) => {
    expect(codeOf(() => toEstimateRequestPrice({ markPrice: "100", tolerance, ...LONG_OPEN }))).toBe(
      "INVALID_TOLERANCE",
    );
  });

  it.each(["", "0", "-1", "abc"])("rejects mark price %j", (markPrice) => {
    expect(codeOf(() => toEstimateRequestPrice({ markPrice, ...LONG_OPEN }))).toBe("INVALID_MARK_PRICE");
  });

  it("writes a tiny price without exponent notation", () => {
    // Decimal#toString would give "6e-8".
    expect(toEstimateRequestPrice({ markPrice: "0.00000004", ...LONG_OPEN })).toBe("0.00000006");
  });
});

describe("effectiveEstimateTolerance", () => {
  it("raises a missing or low tolerance to 50 and keeps a higher one", () => {
    expect(effectiveEstimateTolerance(undefined)).toBe(50);
    expect(effectiveEstimateTolerance(5)).toBe(50);
    expect(effectiveEstimateTolerance(60)).toBe(60);
  });

  it("passes an unusable tolerance through so it still fails validation", () => {
    expect(effectiveEstimateTolerance(-1)).toBe(-1);
    expect(effectiveEstimateTolerance(Number.NaN)).toBeNaN();
  });
});
