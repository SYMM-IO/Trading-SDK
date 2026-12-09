import { toDecimal } from "@symmio/utils/decimal";
import { describe, expect, it } from "vitest";
import { computeInstantOpenCosts, resolveLongLockPrice, sizeFullBalanceInstantOpen } from "./full-balance-sizing";
import type { CalculateTradeParamsParameters, ComputePlatformFeeRates } from "./trade-math";
import { PositionType } from "./types";

/** Locks percents summing to 100% so `probe margin ≈ sizing input` when no fees exist. */
const BASE_INPUT: CalculateTradeParamsParameters = {
  markPrice: "100",
  slippage: 0,
  positionType: PositionType.LONG,
  userInput: "0",
  inputField: "PRICE",
  leverage: 1,
  pricePrecision: 2,
  quantityPrecision: 3,
  cvaPercent: "7",
  lfPercent: "3",
  partyAmmPercent: "90",
  partyBmmPercent: "0",
};

const ZERO_FEES = { openFee: 0n, closeFee: 0n };
/** 0.1% platform open fee in 18-decimal fixed point. */
const OPEN_FEE_0_1_PERCENT = { openFee: 10n ** 15n, closeFee: 0n };

function size(overrides: {
  balance?: string;
  calculationInput?: Partial<CalculateTradeParamsParameters>;
  constraints?: Parameters<typeof sizeFullBalanceInstantOpen>[0]["constraints"];
  staticSolverFeeOpen?: string;
  feeRates?: ComputePlatformFeeRates;
  quantityCap?: string;
  lockPrice?: string;
}) {
  return sizeFullBalanceInstantOpen({
    balance: overrides.balance ?? "100",
    calculationInput: { ...BASE_INPUT, ...overrides.calculationInput },
    feeRates: overrides.feeRates ?? ZERO_FEES,
    staticSolverFeeOpen: overrides.staticSolverFeeOpen,
    constraints: overrides.constraints ?? {},
    quantityCap: overrides.quantityCap,
    lockPrice: overrides.lockPrice,
  });
}

function lockSum(trade: { cva: string; lf: string; partyAmm: string }) {
  return toDecimal(trade.cva).plus(trade.lf).plus(trade.partyAmm);
}

describe("sizeFullBalanceInstantOpen", () => {
  it("sizes the whole balance when there are no fees", () => {
    const { trade, costs } = size({});

    expect(trade.quantity).toBe("1");
    expect(costs.marginAmount).toBe("100");
  });

  it("rescales by the exact linear factor at the signed limit", () => {
    // Probe: 1 unit at leverage 10, locks priced at the 4% limit (104) → margin
    // 104 → factor 100/104 → 0.961 basic units (3 decimals, rounded down) → 9.61.
    const { trade, costs } = size({ calculationInput: { leverage: 10, slippage: 4 } });

    expect(trade.quantity).toBe("9.61");
    expect(costs.marginAmount).toBe("99.944");
  });

  it("steps the quantity down until the costs fit the balance on a coarse quantity grid", () => {
    // quantityPrecision 0: the probe floors 1.99 units to 1, understating the
    // margin-per-dollar, so the naive factor rescales UP to 3 units whose locks
    // (300) exceed the 199 balance. The invariant loop must walk it back down.
    const { trade, costs } = size({
      balance: "199",
      calculationInput: { quantityPrecision: 0 },
    });

    expect(trade.quantity).toBe("1");
    expect(toDecimal(costs.marginAmount).lte("199")).toBe(true);
  });

  it("snaps the sized quantity down to the market's lot grid", () => {
    const { trade, costs } = size({
      calculationInput: { leverage: 10 },
      constraints: { lotSize: "0.3" },
    });

    // Unsnapped sizing would yield 10; the lot grid floors it to 9.9.
    expect(trade.quantity).toBe("9.9");
    expect(toDecimal(trade.quantity).mod("0.3").isZero()).toBe(true);
    expect(toDecimal(costs.marginAmount).lte("100")).toBe(true);
  });

  it("keeps the SHORT funding buffer inside the sized margin", () => {
    // SHORT margin basis is mark × 1.01, so the factor must shrink past the
    // plain locks: 100/101 → 0.99 units.
    const { trade, costs } = size({ calculationInput: { positionType: PositionType.SHORT } });

    expect(trade.quantity).toBe("0.99");
    expect(costs.marginAmount).toBe("99.99");
  });

  it("upsizes past the probe when the locks percents sum under 100", () => {
    // Locks 50% at the 4% limit (104) → probe margin 52 → factor 100/52 → 1.923 units.
    const { trade, costs } = size({
      calculationInput: { slippage: 4, cvaPercent: "25", lfPercent: "25", partyAmmPercent: "0" },
    });

    expect(trade.quantity).toBe("1.923");
    expect(toDecimal(costs.marginAmount).lte("100")).toBe(true);
  });

  it("caps the quantity before the lot snap", () => {
    const { trade, costs } = size({
      calculationInput: { leverage: 10 },
      constraints: { lotSize: "0.5" },
      quantityCap: "7.77",
    });

    expect(trade.quantity).toBe("7.5");
    expect(toDecimal(costs.marginAmount).lte("100")).toBe(true);
  });

  it("prices a LONG's locks at lockPrice while the fees and the signed limit stay at the limit", () => {
    const atLimit = size({ calculationInput: { leverage: 10, slippage: 4 }, feeRates: OPEN_FEE_0_1_PERCENT });
    const atPrice = size({
      calculationInput: { leverage: 10, slippage: 4 },
      feeRates: OPEN_FEE_0_1_PERCENT,
      lockPrice: "102",
    });

    // One unit costs 10.4 locks + 0.104 fee at the limit, 10.2 + 0.104 at the price.
    expect(atLimit.trade.quantity).toBe("9.52");
    expect(atPrice.trade.quantity).toBe("9.7");
    expect(atPrice.trade.requestedOpenPrice).toBe("104.00");
    expect(atPrice.trade.notional).toBe("1008.8");
    expect(lockSum(atPrice.trade).toString()).toBe("98.94");
    expect(atPrice.costs.platformOpenFee).toBe("1.0088");
    expect(toDecimal(atPrice.costs.marginAmount).lte("100")).toBe(true);
    // The signed leverage the solver checks rises by limit ÷ lock price.
    expect(toDecimal(atPrice.trade.quantity).times(104).div(lockSum(atPrice.trade)).toFixed(4)).toBe("10.1961");
  });

  it("ignores lockPrice on a SHORT", () => {
    const shortInput = { positionType: PositionType.SHORT, leverage: 10, slippage: 4 };
    const plain = size({ calculationInput: shortInput });
    const withLockPrice = size({ calculationInput: shortInput, lockPrice: "90" });

    expect(withLockPrice).toEqual(plain);
  });

  it("throws QUOTE_CONSTRAINT_VIOLATED when the sized quantity misses a published floor", () => {
    expect(() =>
      size({
        calculationInput: { leverage: 10 },
        constraints: { minNotionalValue: "2000" },
      }),
    ).toThrow(/QUOTE_CONSTRAINT_VIOLATED|NOTIONAL_TOO_LOW/);
  });

  it("carves the flat static open fee off the balance before the linear solve", () => {
    // The static open fee (5) shrinks the sizing budget to 95: locks-only
    // market → the quantity sizes off 95 / 100 = 0.95, and the reported margin
    // re-adds the flat leg while staying inside the balance.
    const { trade, costs } = size({ staticSolverFeeOpen: "5" });

    expect(trade.quantity).toBe("0.95");
    expect(costs.staticSolverFeeOpen).toBe("5");
    expect(costs.marginAmount).toBe("100");
  });

  it("throws INVALID_TRADE_PARAMETERS when the balance cannot cover the static open fee", () => {
    expect(() => size({ balance: "5", staticSolverFeeOpen: "5" })).toThrow(/static open fee/);
  });

  it("throws INVALID_TRADE_PARAMETERS instead of dividing by a zero probe margin", () => {
    expect(() =>
      size({
        calculationInput: { cvaPercent: "0", lfPercent: "0", partyAmmPercent: "0" },
      }),
    ).toThrow(/INVALID_TRADE_PARAMETERS|probe margin is zero/);
  });
});

describe("resolveLongLockPrice", () => {
  const base = {
    positionType: PositionType.LONG,
    requestedOpenPrice: "2.1",
    estimatedOpenPrice: "2.0188",
    leverage: 5,
    maxLeverage: 10,
    lockedPercent: "100",
  };

  it("uses the solver's price when it is above the maximum-leverage floor", () => {
    expect(resolveLongLockPrice(base)).toBe("2.0188");
  });

  it("floors the lock price so the signed leverage stays below the market maximum", () => {
    // Floor = 2.1 × 5 ÷ 5.5 ≈ 1.909, above the 1.5 estimate.
    const lockPrice = resolveLongLockPrice({ ...base, estimatedOpenPrice: "1.5", maxLeverage: 5.5 });

    expect(lockPrice).toBeDefined();
    const signedLeverage = toDecimal(2.1).times(5).div(lockPrice!);
    expect(signedLeverage.lt(5.5)).toBe(true);
    expect(signedLeverage.gt("5.4999")).toBe(true);
  });

  it("scales the floor by the lock percents the leverage check counts", () => {
    // Locks are 50% of quantity × price ÷ leverage: the floor doubles to 2.1 × 4 ÷ 10 × 2 = 1.68.
    const lockPrice = resolveLongLockPrice({ ...base, leverage: 4, estimatedOpenPrice: "1.5", lockedPercent: "50" });

    expect(lockPrice).toBeDefined();
    // quantity × limit ÷ locks = leverage × limit × 100 ÷ (lock price × 50) stays just under 10.
    const signedLeverage = toDecimal(4).times(2.1).times(100).div(toDecimal(lockPrice!).times(50));
    expect(signedLeverage.lt(10)).toBe(true);
    expect(signedLeverage.gt("9.9999")).toBe(true);
    // At 5x the 50% split already checks at 10x on the limit: no room to re-size.
    expect(resolveLongLockPrice({ ...base, lockedPercent: "50" })).toBeUndefined();
  });

  it("turns the re-size off without a usable price, a published maximum, or room below the limit", () => {
    expect(resolveLongLockPrice({ ...base, lockedPercent: undefined })).toBeUndefined();
    expect(resolveLongLockPrice({ ...base, lockedPercent: "0" })).toBeUndefined();
    expect(resolveLongLockPrice({ ...base, positionType: PositionType.SHORT })).toBeUndefined();
    expect(resolveLongLockPrice({ ...base, estimatedOpenPrice: undefined })).toBeUndefined();
    expect(resolveLongLockPrice({ ...base, estimatedOpenPrice: "0" })).toBeUndefined();
    expect(resolveLongLockPrice({ ...base, maxLeverage: undefined })).toBeUndefined();
    expect(resolveLongLockPrice({ ...base, maxLeverage: 0 })).toBeUndefined();
    // At the market maximum itself, the floor is the limit: nothing to gain.
    expect(resolveLongLockPrice({ ...base, maxLeverage: 5 })).toBeUndefined();
    expect(resolveLongLockPrice({ ...base, estimatedOpenPrice: "2.1" })).toBeUndefined();
  });
});

describe("computeInstantOpenCosts", () => {
  it("prices majors with platform legs only — no solver fees, no SHORT buffer", () => {
    const trade = {
      requestedOpenPrice: "100",
      quantityBasic: "1",
      quantity: "1",
      notionalBasic: "100",
      notional: "100",
      cva: "7",
      lf: "3",
      partyAmm: "90",
      partyBmm: "0",
    };

    const costs = computeInstantOpenCosts({
      trade,
      positionType: PositionType.SHORT,
      markPrice: "100",
      feeRates: ZERO_FEES,
      isLowcap: false,
      cvaPercent: "7",
      lfPercent: "3",
      partyAmmPercent: "90",
    });

    expect(costs.openSolverFee).toBe("0");
    // Unbuffered SHORT basis: locks recomputed at raw mark → exactly 100.
    expect(costs.marginAmount).toBe("100");
  });

  it("adds the solver fee legs on lowcap and nothing for the fill price", () => {
    const trade = {
      requestedOpenPrice: "100",
      quantityBasic: "1",
      quantity: "2",
      notionalBasic: "100",
      notional: "200",
      cva: "7",
      lf: "3",
      partyAmm: "90",
      partyBmm: "0",
    };

    const costs = computeInstantOpenCosts({
      trade,
      positionType: PositionType.LONG,
      markPrice: "100",
      feeRates: ZERO_FEES,
      isLowcap: true,
      hedgerFeeOpen: "0.001",
      cvaPercent: "7",
      lfPercent: "3",
      partyAmmPercent: "90",
    });

    // open 0.001 × 200 = 0.2.
    expect(costs.openSolverFee).toBe("0.2");
    // marginAmount = locks 100 + open 0.2 (close fees are charged at close and
    // never priced here; nothing is settled at open).
    expect(costs.marginAmount).toBe("100.2");
  });

  it("adds the flat static open leg on lowcap and zeroes it on majors", () => {
    const trade = {
      requestedOpenPrice: "100",
      quantityBasic: "1",
      quantity: "1",
      notionalBasic: "100",
      notional: "100",
      cva: "7",
      lf: "3",
      partyAmm: "90",
      partyBmm: "0",
    };
    const shared = {
      trade,
      positionType: PositionType.LONG,
      markPrice: "100",
      feeRates: ZERO_FEES,
      staticSolverFeeOpen: "0.5",
      cvaPercent: "7",
      lfPercent: "3",
      partyAmmPercent: "90",
    } as const;

    const lowcap = computeInstantOpenCosts({ ...shared, isLowcap: true });
    // Flat leg, no notional scaling: locks 100 + 0.5.
    expect(lowcap.staticSolverFeeOpen).toBe("0.5");
    expect(lowcap.marginAmount).toBe("100.5");

    const majors = computeInstantOpenCosts({ ...shared, isLowcap: false });
    expect(majors.staticSolverFeeOpen).toBe("0");
    expect(majors.marginAmount).toBe("100");
  });
});
