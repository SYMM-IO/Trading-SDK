import { toDecimal } from "@symmio/utils/decimal";
import { formatUnits } from "viem";
import { describe, expect, it } from "vitest";
import {
  calculateAvailableInstantOpenMargin,
  calculateExpectedSettlementLoss,
  calculateMargin,
  calculateSolverFees,
  calculateTradeParams,
} from "./trade-math";
import { PositionType } from "./types";

const E18 = 10n ** 18n;

/**
 * Fixture: 1000 collateral, 0.1% open fee, 10x, 5% slippage. Both sides shave
 * the open fee; LONG divides by (1 + slippage), SHORT caps at (1 − slippage).
 * The close fee is not shaved — it is charged at close from the position, not
 * reserved from the open budget.
 */
const BASE = {
  balance: 1000n * E18,
  openFee: E18 / 1000n, // 0.1%
  slippageFractionWei: 5n * 10n ** 16n, // 5%
  leverage: 10,
};

/**
 * Fixture: 1000 USD collateral at mark 100, 10x, 5% slippage.
 * Quantity must come from the raw mark, never the slippage-adjusted bound.
 */
const TRADE = {
  markPrice: "100",
  slippage: 5,
  userInput: "1000",
  inputField: "PRICE" as const,
  leverage: 10,
  pricePrecision: 2,
  quantityPrecision: 3,
  cvaPercent: "2",
  lfPercent: "1",
  partyAmmPercent: "97",
  partyBmmPercent: "0",
};

describe("calculateTradeParams", () => {
  it("sizes quantity at the raw mark price, not the slippage-adjusted bound (LONG)", () => {
    const result = calculateTradeParams({ ...TRADE, positionType: PositionType.LONG });

    // 1000 / 100 = 10 base units, even though the price bound is 105.00
    expect(result?.quantityBasic).toBe("10.000");
    expect(result?.quantity).toBe("100.000");
    expect(result?.requestedOpenPrice).toBe("105.00");
  });

  it("gives LONG and SHORT the same size for the same margin", () => {
    const long = calculateTradeParams({ ...TRADE, positionType: PositionType.LONG });
    const short = calculateTradeParams({ ...TRADE, positionType: PositionType.SHORT });

    expect(short?.quantity).toBe(long?.quantity);
    expect(short?.requestedOpenPrice).toBe("95.00");
  });

  it("does not resize the position when slippage changes", () => {
    const tight = calculateTradeParams({ ...TRADE, slippage: 1, positionType: PositionType.LONG });
    const wide = calculateTradeParams({ ...TRADE, slippage: 20, positionType: PositionType.LONG });

    expect(tight?.quantity).toBe(wide?.quantity);
  });

  it("lets a LONG limit go past 100% above mark", () => {
    expect(calculateTradeParams({ ...TRADE, slippage: 150, positionType: PositionType.LONG })?.requestedOpenPrice).toBe(
      "250.00",
    );
  });

  it("returns null when a SHORT slippage would zero the price limit", () => {
    expect(calculateTradeParams({ ...TRADE, slippage: 100, positionType: PositionType.SHORT })).toBeNull();
  });

  it("signs one tick when a SHORT floor falls below it: mark 0.08, 99.99%, precision 4", () => {
    const belowOneTick = { ...TRADE, markPrice: "0.08", slippage: 99.99, pricePrecision: 4 };
    expect(calculateTradeParams({ ...belowOneTick, positionType: PositionType.SHORT })?.requestedOpenPrice).toBe(
      "0.0001",
    );
  });

  it("returns null when the mark is below one price tick, even for a LONG", () => {
    const belowTick = { ...TRADE, markPrice: "0.00004", slippage: 5, pricePrecision: 4 };
    expect(calculateTradeParams({ ...belowTick, positionType: PositionType.LONG })).toBeNull();
  });
});

describe("calculateSolverFees", () => {
  it("charges both rate legs on the leveraged notional", () => {
    expect(calculateSolverFees({ notional: "1000", hedgerFeeOpen: "0.0004", hedgerFeeClose: "0.001" })).toEqual({
      openSolverFee: "0.4",
      closeSolverFee: "1",
      staticSolverFeeOpen: "0",
      staticSolverFeeClose: "0",
    });
  });

  it("treats absent, NaN, or negative rates as zero", () => {
    expect(calculateSolverFees({ notional: "1000", hedgerFeeOpen: undefined, hedgerFeeClose: "-0.1" })).toEqual({
      openSolverFee: "0",
      closeSolverFee: "0",
      staticSolverFeeOpen: "0",
      staticSolverFeeClose: "0",
    });
  });

  it("estimates the close fee at the standard (floor) rate, not the early rate", () => {
    expect(
      calculateSolverFees({
        notional: "1000",
        hedgerFeeOpen: "0.0004",
        hedgerFeeClose: "0.0006",
        hedgerFeeCloseEarlyRate: "0.0024",
        hedgerFeeCloseEarlyThreshold: 30,
        hedgerFeeCloseStandardThreshold: 180,
      }),
    ).toEqual({
      openSolverFee: "0.4",
      // Standard rate: schedule read at the standard threshold → hedgerFeeClose
      // (0.0006 × 1000), not the worst-case early 0.0024. The close fee is an
      // estimate charged at close, not funded at open.
      closeSolverFee: "0.6",
      staticSolverFeeOpen: "0",
      staticSolverFeeClose: "0",
    });
  });

  it("passes the flat static legs through without scaling them by the notional", () => {
    expect(
      calculateSolverFees({
        notional: "1000",
        hedgerFeeOpen: "0.0004",
        hedgerFeeClose: "0.001",
        staticSolverFeeOpen: "0.5",
        staticSolverFeeClose: "0.25",
      }),
    ).toEqual({
      openSolverFee: "0.4",
      closeSolverFee: "1",
      staticSolverFeeOpen: "0.5",
      staticSolverFeeClose: "0.25",
    });
  });

  it("treats NaN or negative statics as zero", () => {
    expect(
      calculateSolverFees({
        notional: "1000",
        hedgerFeeOpen: "0.0004",
        hedgerFeeClose: "0.001",
        staticSolverFeeOpen: "NaN",
        staticSolverFeeClose: "-1",
      }),
    ).toEqual({
      openSolverFee: "0.4",
      closeSolverFee: "1",
      staticSolverFeeOpen: "0",
      staticSolverFeeClose: "0",
    });
  });
});

describe("calculateExpectedSettlementLoss", () => {
  const BASE_LOSS = { markPrice: "100", quantity: "50" };

  it("LONG loses when the expected fill lands above mark", () => {
    expect(
      calculateExpectedSettlementLoss({ ...BASE_LOSS, positionType: PositionType.LONG, expectedFillPrice: "101" }),
    ).toBe("50");
  });

  it("SHORT loses when the expected fill lands below mark", () => {
    expect(
      calculateExpectedSettlementLoss({ ...BASE_LOSS, positionType: PositionType.SHORT, expectedFillPrice: "99" }),
    ).toBe("50");
  });

  it("clamps a favorable expected fill to zero", () => {
    expect(
      calculateExpectedSettlementLoss({ ...BASE_LOSS, positionType: PositionType.LONG, expectedFillPrice: "99" }),
    ).toBe("0");
  });

  it("returns zero without an estimate", () => {
    expect(
      calculateExpectedSettlementLoss({ ...BASE_LOSS, positionType: PositionType.LONG, expectedFillPrice: undefined }),
    ).toBe("0");
  });
});

describe("calculateMargin", () => {
  it("applies the short funding buffer to the SHORT margin basis", () => {
    const base = {
      positionType: PositionType.SHORT,
      markPrice: "100",
      quantityBasic: "1",
      cva: "0",
      lf: "0",
      partyAmm: "0",
      cvaPercent: "7",
      lfPercent: "3",
      partyAmmPercent: "90",
      platformFee: "0",
    };

    // locks percents sum to 100% of the (buffered) notional
    expect(calculateMargin(base)).toBe("100");
    expect(calculateMargin({ ...base, shortFundingBufferPercent: 1 })).toBe("101");
  });

  it("adds solver fees and expected settlement loss on top of locks and platform fee", () => {
    const margin = calculateMargin({
      positionType: PositionType.LONG,
      markPrice: "100",
      quantityBasic: "1",
      cva: "1",
      lf: "1",
      partyAmm: "1",
      platformFee: "0.5",
      openSolverFee: "0.1",
      closeSolverFee: "0.2",
      expectedSettlementLoss: "0.3",
    });

    expect(margin).toBe("4.1");
  });
});

describe("calculateAvailableInstantOpenMargin", () => {
  it("LONG divides by (1 + slippage) and shaves the open fee", () => {
    // 1000 / 1.05 × (1 − 10 × 0.001) ≈ 942.857
    const afterSlippage = (1000n * E18 * E18) / (E18 + 5n * 10n ** 16n);
    expect(calculateAvailableInstantOpenMargin({ ...BASE, positionType: PositionType.LONG })).toBe(
      (afterSlippage * (E18 - 10n ** 16n)) / E18,
    );
  });

  it("LONG past 100% slippage still funds its signed locks", () => {
    // 150% → divide by 2.5: 1000 / 2.5 × 0.99 = 396
    expect(
      calculateAvailableInstantOpenMargin({
        ...BASE,
        slippageFractionWei: 15n * 10n ** 17n,
        positionType: PositionType.LONG,
      }),
    ).toBe(396n * E18);
  });

  it("SHORT also applies the slippage cap", () => {
    // 1000 × (1 − 0.05) × 0.99 = 940.5
    expect(calculateAvailableInstantOpenMargin({ ...BASE, positionType: PositionType.SHORT })).toBe(9405n * 10n ** 17n);
  });

  it("returns 0n when slippage ≥ 100% on SHORT", () => {
    expect(
      calculateAvailableInstantOpenMargin({ ...BASE, slippageFractionWei: E18, positionType: PositionType.SHORT }),
    ).toBe(0n);
  });

  it("returns 0n when leverage × open fee ≥ 100%", () => {
    // 1000 × 0.001 = 1.0
    expect(calculateAvailableInstantOpenMargin({ ...BASE, leverage: 1000, positionType: PositionType.LONG })).toBe(0n);
  });

  it("ignores a deprecated closeFee — it is charged at close, not reserved at open", () => {
    // A caller still passing the old closeFee gets the same result as one that omits it.
    const withClose = calculateAvailableInstantOpenMargin({
      ...BASE,
      closeFee: 50n * E18,
      positionType: PositionType.LONG,
    });
    expect(withClose).toBe(calculateAvailableInstantOpenMargin({ ...BASE, positionType: PositionType.LONG }));
  });

  it("returns the full balance with no fees and no slippage (LONG)", () => {
    expect(
      calculateAvailableInstantOpenMargin({
        balance: 1000n * E18,
        openFee: 0n,
        slippageFractionWei: 0n,
        leverage: 10,
        positionType: PositionType.LONG,
      }),
    ).toBe(1000n * E18);
  });

  it.each([
    [PositionType.LONG, 5],
    [PositionType.LONG, 50],
    [PositionType.LONG, 99],
    [PositionType.LONG, 150],
    [PositionType.SHORT, 5],
    [PositionType.SHORT, 50],
    [PositionType.SHORT, 99],
  ])("an order sized at the max funds within the balance (side %s, %s%% slippage)", (positionType, slippage) => {
    const max = calculateAvailableInstantOpenMargin({
      ...BASE,
      slippageFractionWei: BigInt(slippage) * 10n ** 16n,
      positionType,
    });
    // Locked percents sum to 100% — the case the shave is sized for.
    const percents = { cvaPercent: "10", lfPercent: "10", partyAmmPercent: "80" };
    const trade = calculateTradeParams({
      ...percents,
      markPrice: "100",
      slippage,
      positionType,
      userInput: formatUnits(max, 18),
      inputField: "PRICE",
      leverage: BASE.leverage,
      pricePrecision: 6,
      quantityPrecision: 6,
      partyBmmPercent: "0",
    });
    expect(trade).not.toBeNull();
    // On-chain open fee for a MARKET order: quantity × mark × openFee.
    const platformFee = toDecimal(trade!.quantity).times(100).times("0.001").toString();
    const margin = calculateMargin({
      ...percents,
      positionType,
      markPrice: "100",
      quantityBasic: trade!.quantityBasic,
      cva: trade!.cva,
      lf: trade!.lf,
      partyAmm: trade!.partyAmm,
      platformFee,
    });
    expect(toDecimal(margin).lte(1000)).toBe(true);
  });
});
