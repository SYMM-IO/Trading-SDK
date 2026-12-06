import type { PublicClient } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SymmioSupportedChainId } from "../../../core/chains/supported-chains";
import { createConfig } from "../../../core/config";
import { PositionType } from "../../../symmio-contracts/symmio/types";

const resolveMarket = vi.hoisted(() => vi.fn());
const resolveMarkPrice = vi.hoisted(() => vi.fn());
const resolveLockedParams = vi.hoisted(() => vi.fn());
const resolveFeeRates = vi.hoisted(() => vi.fn());
const resolveSolverInfo = vi.hoisted(() => vi.fn());
const assertValidSlippage = vi.hoisted(() => vi.fn());
const assertOpenEstimateWithinSlippage = vi.hoisted(() => vi.fn());
const fetchOpenEstimatePrice = vi.hoisted(() => vi.fn());
const deriveAutoSlippage = vi.hoisted(() => vi.fn());

vi.mock("./resolvers", () => ({
  resolveMarket,
  resolveMarkPrice,
  resolveLockedParams,
  resolveFeeRates,
  resolveSolverInfo,
}));
vi.mock("../shared/open-estimate-guard", () => ({
  assertOpenEstimateWithinSlippage,
  fetchOpenEstimatePrice,
  deriveAutoSlippage,
}));
vi.mock("../../../shared/utils/slippage-bounds", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../shared/utils/slippage-bounds")>()),
  assertValidSlippage,
}));

import { prepareInstantOpenParams } from "./prepare-instant-open-params";

const AFFILIATE = "0x000000000000000000000000000000000000aFF1";
const FROM = "0x000000000000000000000000000000000000f200";
const SUB_ACCOUNT = "0x0000000000000000000000000000000000005Ab1";

const config = createConfig({
  getClient: () => ({}) as PublicClient,
  symmioConfig: {
    [SymmioSupportedChainId.BASE]: {
      addresses: { affiliatesAddress: AFFILIATE },
      defaultSolverId: "enigma",
      solvers: {
        enigma: {
          name: "Enigma",
          address: AFFILIATE,
          url: "https://enigma.test",
          notifications: { url: "wss://enigma.test/ws", protocol: "enigma", channel: "test" },
        },
        rasa: { name: "Rasa", address: AFFILIATE, url: "https://rasa.test" },
      },
    },
  },
});

const PARAMS = {
  chainId: SymmioSupportedChainId.BASE,
  from: FROM,
  subAccountAddress: SUB_ACCOUNT,
  market: { id: 1 },
  positionType: PositionType.LONG,
  initialMargin: "100",
  leverage: 2,
  slippage: 1,
} as const;

/** Same synthetic chain, restated as a v0.8.6 deployment via the override merge. */
const cappedConfig = createConfig({
  getClient: () => ({}) as PublicClient,
  symmioConfig: {
    [SymmioSupportedChainId.BASE]: {
      contractsVersion: "0.8.6",
      addresses: { affiliatesAddress: AFFILIATE },
      solvers: config.getChainConfig(SymmioSupportedChainId.BASE).solvers,
    },
  },
});

describe("prepareInstantOpenParams", () => {
  beforeEach(() => {
    resolveMarket.mockReset().mockResolvedValue({ name: "BTCUSDT", pricePrecision: 2, quantityPrecision: 3 });
    resolveMarkPrice.mockReset().mockResolvedValue("64790.2");
    resolveLockedParams.mockReset().mockResolvedValue({ cva: "7", lf: "3", partyAmm: "90", partyBmm: "0" });
    resolveFeeRates.mockReset().mockResolvedValue({ openFee: 0n, closeFee: 0n });
    resolveSolverInfo.mockReset().mockResolvedValue({ staticSolverFeeOpen: "0", staticSolverFeeClose: "0" });
    assertValidSlippage.mockReset();
    assertOpenEstimateWithinSlippage.mockReset().mockResolvedValue(undefined);
    fetchOpenEstimatePrice.mockReset().mockResolvedValue(undefined);
    deriveAutoSlippage.mockReset().mockReturnValue(4);
  });

  it.each([Date.now() - 120_000, Date.now() + 120_000, Number.NaN])(
    "prepares the same order regardless of the estimate timestamp %s",
    async (estimatedOpenPriceTimestamp) => {
      resolveMarkPrice.mockResolvedValue("100");
      const inputs = { ...PARAMS, estimatedOpenPrice: "100" };
      const withoutTimestamp = await prepareInstantOpenParams(config, inputs);

      await expect(prepareInstantOpenParams(config, { ...inputs, estimatedOpenPriceTimestamp })).resolves.toEqual(
        withoutTimestamp,
      );
      expect(fetchOpenEstimatePrice).not.toHaveBeenCalled();
    },
  );

  /**
   * The defect this guards: every resolver feeds a value that is signed into the
   * EIP-712 payload, so a dropped `solverId` yields a quote priced and sized by
   * the wrong solver — with green types and no error.
   */
  it("forwards solverId to every solver-scoped resolver", async () => {
    await prepareInstantOpenParams(config, { ...PARAMS, solverId: "rasa" });

    expect(resolveMarket).toHaveBeenCalledWith(config, expect.objectContaining({ solverId: "rasa" }));
    expect(resolveMarkPrice).toHaveBeenCalledWith(config, expect.objectContaining({ solverId: "rasa" }));
    expect(resolveLockedParams).toHaveBeenCalledWith(config, expect.objectContaining({ solverId: "rasa" }));
  });

  /**
   * `instantOpen` resolves `partyBsWhiteList` from this field and signs it, so
   * losing it here would sign against the default solver's address.
   */
  it("carries solverId into the returned InstantOpenParameters", async () => {
    const result = await prepareInstantOpenParams(config, { ...PARAMS, solverId: "rasa" });

    expect(result.solverId).toBe("rasa");
  });

  it("preserves the published solver-fee caps even with variable and fixed opening fees", async () => {
    resolveMarket.mockResolvedValue({
      name: "BTCUSDT",
      pricePrecision: 2,
      quantityPrecision: 3,
      minOpenSolverFeeCap: "0.0005",
      minCloseSolverFeeCap: "0.0003",
      hedgerFeeOpen: "0.002",
    });
    resolveSolverInfo.mockResolvedValue({ staticSolverFeeOpen: "0.5", staticSolverFeeClose: "0" });

    const result = await prepareInstantOpenParams(cappedConfig, { ...PARAMS, solverId: "enigma" });

    expect(resolveMarket).toHaveBeenCalledWith(cappedConfig, expect.objectContaining({ includeSolverFeeCaps: true }));
    expect(result.solverFeeCaps).toEqual({ openRateCap: 500000000000000n, closeRateCap: 300000000000000n });
  });

  it("does not ask for the solver-fee caps on a v0.8.5 chain (no fetch to force for them)", async () => {
    await prepareInstantOpenParams(config, PARAMS);

    expect(resolveMarket).toHaveBeenCalledWith(config, expect.objectContaining({ includeSolverFeeCaps: false }));
  });

  it("forwards pre-filled solver-fee caps from the market data to resolveMarket", async () => {
    await prepareInstantOpenParams(config, {
      ...PARAMS,
      market: { id: 1, minOpenSolverFeeCap: "0.001", minCloseSolverFeeCap: "0.002" },
    });

    expect(resolveMarket).toHaveBeenCalledWith(
      config,
      expect.objectContaining({ minOpenSolverFeeCap: "0.001", minCloseSolverFeeCap: "0.002" }),
    );
  });

  it("omits solverFeeCaps entirely on a v0.8.5 chain", async () => {
    const result = await prepareInstantOpenParams(config, PARAMS);

    expect(result.solverFeeCaps).toBeUndefined();
  });

  it("falls back to the 1% default cap when a v0.8.6 resolver yields no cap strings", async () => {
    const result = await prepareInstantOpenParams(cappedConfig, PARAMS);

    /** 0.01 as an 18-decimal ratio. */
    expect(result.solverFeeCaps).toEqual({
      openRateCap: 10_000_000_000_000_000n,
      closeRateCap: 10_000_000_000_000_000n,
    });
  });

  it("throws INVALID_SOLVER_FEE_CAP on a malformed vendor cap string instead of signing zero caps", async () => {
    resolveMarket.mockResolvedValue({
      name: "BTCUSDT",
      pricePrecision: 2,
      quantityPrecision: 3,
      minOpenSolverFeeCap: "not-a-number",
      minCloseSolverFeeCap: "0.0003",
    });

    await expect(prepareInstantOpenParams(cappedConfig, PARAMS)).rejects.toThrow(
      /INVALID_SOLVER_FEE_CAP|not a valid decimal ratio/,
    );
  });

  it("leaves solverId undefined when the caller omits it, so the chain default applies", async () => {
    const result = await prepareInstantOpenParams(config, PARAMS);

    expect(result.solverId).toBeUndefined();
    expect(resolveMarket).toHaveBeenCalledWith(config, expect.objectContaining({ solverId: undefined }));
  });

  it("skips the mark-price fetch when the caller supplies markPrice", async () => {
    await prepareInstantOpenParams(config, { ...PARAMS, markPrice: "100" });

    expect(resolveMarkPrice).toHaveBeenCalledWith(config, expect.objectContaining({ markPrice: "100" }));
  });

  it("validates the user slippage and gates the estimate with the sized order", async () => {
    fetchOpenEstimatePrice.mockResolvedValue("65000");

    await prepareInstantOpenParams(config, PARAMS);

    expect(assertValidSlippage).toHaveBeenCalledWith(1, { positionType: PARAMS.positionType, entry: "open" });
    // margin 100 × leverage 2 / mark 64790.2 → leveraged quantity 0.002
    expect(assertOpenEstimateWithinSlippage).toHaveBeenCalledWith(
      config,
      expect.objectContaining({
        symbolId: 1,
        quantity: "0.002",
        markPrice: "64790.2",
        slippage: 1,
        expectedFillPrice: "65000",
      }),
    );
  });

  it("uses a caller-supplied estimatedOpenPrice without fetching", async () => {
    await prepareInstantOpenParams(config, { ...PARAMS, estimatedOpenPrice: "65000" });

    expect(fetchOpenEstimatePrice).not.toHaveBeenCalled();
    expect(assertOpenEstimateWithinSlippage).toHaveBeenCalledWith(
      config,
      expect.objectContaining({ expectedFillPrice: "65000" }),
    );
  });

  it("ignores estimatedOpenPrice and skips every estimate call on a non-lowcap solver", async () => {
    await prepareInstantOpenParams(config, { ...PARAMS, solverId: "rasa", estimatedOpenPrice: "65000" });

    expect(fetchOpenEstimatePrice).not.toHaveBeenCalled();
    expect(assertOpenEstimateWithinSlippage).not.toHaveBeenCalled();
  });

  it("requires slippage on a non-lowcap solver instead of auto-deriving", async () => {
    await expect(
      prepareInstantOpenParams(config, { ...PARAMS, solverId: "rasa", slippage: undefined }),
    ).rejects.toThrow(/SLIPPAGE_REQUIRED|slippage is required/);
    expect(deriveAutoSlippage).not.toHaveBeenCalled();
  });

  it("funds the flat static OPEN solver fee through the addMargin amount on lowcap", async () => {
    resolveSolverInfo.mockResolvedValue({ staticSolverFeeOpen: "0.5", staticSolverFeeClose: "0.25" });

    const result = await prepareInstantOpenParams(config, { ...PARAMS, estimatedOpenPrice: "64790.2" });

    // LONG locks at requested 65438.10 (percents sum 100%, price floored to
    // 2dp precision) = 65.4381, zero platform/solver rate fees → margin =
    // 65.4381 + 0.5 (static OPEN only). The static CLOSE fee (0.25) is charged
    // at close from the position, not funded here.
    expect(result.margin?.amount).toBe(65_938_100_000_000_000_000n);
  });

  it("skips the solver-info resolution on a non-lowcap solver", async () => {
    await prepareInstantOpenParams(config, { ...PARAMS, solverId: "rasa" });

    expect(resolveSolverInfo).not.toHaveBeenCalled();
  });

  it("funds a lowcap SHORT with the 1% funding buffer on the margin basis", async () => {
    const result = await prepareInstantOpenParams(config, {
      ...PARAMS,
      positionType: PositionType.SHORT,
      estimatedOpenPrice: "64790.2",
    });

    // basis = 64790.2 × 1.01 = 65438.102; notionalBasicMargin = 0.001 × basis;
    // locks percents sum to 100% → margin = 65.438102
    expect(result.margin?.amount).toBe(65_438_102_000_000_000_000n);
  });

  it("keeps the classic SHORT margin basis on majors — no funding buffer", async () => {
    const result = await prepareInstantOpenParams(config, {
      ...PARAMS,
      solverId: "rasa",
      positionType: PositionType.SHORT,
    });

    // basis = 64790.2 (unbuffered); margin = 0.001 × 64790.2 = 64.7902
    expect(result.margin?.amount).toBe(64_790_200_000_000_000_000n);
  });

  it("keeps majors margin at locks + platform fee — no solver fees, no hedger-fee resolution", async () => {
    resolveMarket.mockResolvedValue({
      name: "BTCUSDT",
      pricePrecision: 2,
      quantityPrecision: 3,
      hedgerFeeOpen: "0.001",
      hedgerFeeClose: "0.002",
    });

    const result = await prepareInstantOpenParams(config, { ...PARAMS, solverId: "rasa" });

    expect(resolveMarket).toHaveBeenCalledWith(config, expect.objectContaining({ includeHedgerFees: false }));
    // locks only (platform fee is 0n in the fixture): notionalBasic = 0.001 × 65438.10 = 65.4381
    expect(result.margin?.amount).toBe(65_438_100_000_000_000_000n);
  });

  it("skips the gate when no usable estimate exists, instead of re-fetching inside it", async () => {
    fetchOpenEstimatePrice.mockResolvedValue(undefined);

    await prepareInstantOpenParams(config, PARAMS);

    expect(assertOpenEstimateWithinSlippage).not.toHaveBeenCalled();
  });

  it("propagates a rejection from the estimate gate instead of submitting", async () => {
    fetchOpenEstimatePrice.mockResolvedValue("70000");
    assertOpenEstimateWithinSlippage.mockRejectedValue(new Error("SLIPPAGE_EXCEEDED"));

    await expect(prepareInstantOpenParams(config, PARAMS)).rejects.toThrow("SLIPPAGE_EXCEEDED");
  });

  it("auto-derives slippage from the dry-run estimate when the caller omits it", async () => {
    const noSlippage = { ...PARAMS, slippage: undefined };
    fetchOpenEstimatePrice.mockResolvedValue("66000");
    deriveAutoSlippage.mockReturnValue(10);

    const result = await prepareInstantOpenParams(config, noSlippage);

    // Sized at mark before the estimate: quantity is slippage-independent.
    expect(fetchOpenEstimatePrice).toHaveBeenCalledWith(
      config,
      expect.objectContaining({ symbolId: 1, quantity: "0.002", markPrice: "64790.2" }),
    );
    expect(deriveAutoSlippage).toHaveBeenCalledWith({
      markPrice: "64790.2",
      expectedFillPrice: "66000",
      positionType: PARAMS.positionType,
    });
    expect(assertValidSlippage).not.toHaveBeenCalled();
    // requestedOpenPrice = 64790.2 × 1.10 = 71269.22 at the derived 10%.
    expect(result.order.price).toBe(71_269_220_000_000_000_000_000n);
    // The gate reuses the already-fetched estimate at the derived tolerance.
    expect(assertOpenEstimateWithinSlippage).toHaveBeenCalledWith(
      config,
      expect.objectContaining({ slippage: 10, expectedFillPrice: "66000" }),
    );
  });

  it("fetches the estimate once for settlement provisioning when the caller supplies slippage", async () => {
    fetchOpenEstimatePrice.mockResolvedValue("65000");

    await prepareInstantOpenParams(config, PARAMS);

    expect(fetchOpenEstimatePrice).toHaveBeenCalledTimes(1);
    expect(deriveAutoSlippage).not.toHaveBeenCalled();
    expect(assertValidSlippage).toHaveBeenCalledWith(1, { positionType: PARAMS.positionType, entry: "open" });
  });

  describe("full-balance funding", () => {
    const PARAMS_NO_MARGIN = {
      chainId: PARAMS.chainId,
      from: PARAMS.from,
      subAccountAddress: PARAMS.subAccountAddress,
      market: PARAMS.market,
      positionType: PARAMS.positionType,
      leverage: PARAMS.leverage,
    } as const;

    it("moves the whole balance into the VA and shaves only the safety epsilon when there are no fees or settlement", async () => {
      resolveMarkPrice.mockResolvedValue("100");

      const result = await prepareInstantOpenParams(config, {
        ...PARAMS_NO_MARGIN,
        leverage: 1,
        slippage: 0,
        fund: { mode: "full-balance", balance: "100" },
      });

      // addMargin = the whole selected balance.
      expect(result.margin?.amount).toBe(100_000_000_000_000_000_000n);
      // No fees/settlement → sizing factor is just (1 − 0.1%): quantity 1 → 0.999.
      expect(result.order.quantity).toBe(999_000_000_000_000_000n);
    });

    it("still funds the whole balance but sizes the quantity down to make room for settlement", async () => {
      resolveMarkPrice.mockResolvedValue("100");
      // LONG fill 2% above mark → a settlement leg that scales with leverage.
      fetchOpenEstimatePrice.mockResolvedValue("102");

      const result = await prepareInstantOpenParams(config, {
        ...PARAMS_NO_MARGIN,
        leverage: 10,
        slippage: 4,
        fund: { mode: "full-balance", balance: "100" },
      });

      // addMargin is still the whole balance.
      expect(result.margin?.amount).toBe(100_000_000_000_000_000_000n);
      // Probe margin = locks 104 + settlement (2 × 10) 20 = 124, so the position
      // is rescaled by ~100/124 → quantity well below the naive 10 units.
      expect(result.order.price).toBe(104_000_000_000_000_000_000n);
      expect(result.order.quantity).toBe(8_050_000_000_000_000_000n);
    });

    it("keeps SHORT budget sizing at the buffered mark when the estimate is higher", async () => {
      resolveMarkPrice.mockResolvedValue("100");

      const result = await prepareInstantOpenParams(config, {
        ...PARAMS_NO_MARGIN,
        positionType: PositionType.SHORT,
        leverage: 10,
        slippage: 5,
        estimatedOpenPrice: "103",
        fund: { mode: "full-balance", balance: "100" },
      });

      // The original SHORT funding basis is mark × 1.01 = 101, so the
      // factor 100 / 101 × 0.999 sizes 9.89 units on this quantity grid.
      expect(result.margin?.amount).toBe(100_000_000_000_000_000_000n);
      expect(result.order.price).toBe(95_000_000_000_000_000_000n);
      expect(result.order.quantity).toBe(9_890_000_000_000_000_000n);
    });

    it("asks resolveMarket for the quote constraints only in full-balance mode", async () => {
      resolveMarkPrice.mockResolvedValue("100");

      await prepareInstantOpenParams(config, {
        ...PARAMS_NO_MARGIN,
        leverage: 1,
        slippage: 0,
        fund: { mode: "full-balance", balance: "100" },
      });
      expect(resolveMarket).toHaveBeenCalledWith(config, expect.objectContaining({ includeQuoteConstraints: true }));

      await prepareInstantOpenParams(config, PARAMS);
      expect(resolveMarket).toHaveBeenLastCalledWith(
        config,
        expect.objectContaining({ includeQuoteConstraints: false }),
      );
    });

    it("provisions settlement at the slippage bound when the estimate is unavailable", async () => {
      resolveMarkPrice.mockResolvedValue("100");
      fetchOpenEstimatePrice.mockResolvedValue(undefined);

      const result = await prepareInstantOpenParams(config, {
        ...PARAMS_NO_MARGIN,
        leverage: 10,
        slippage: 4,
        fund: { mode: "full-balance", balance: "100" },
      });

      // Worst allowed fill = requested 104 → probe margin = locks 104 +
      // settlement 40 = 144; factor 100/144 × 0.999 → quantity 6.93, well
      // below the estimate-present sizing (~8.05).
      expect(result.margin?.amount).toBe(100_000_000_000_000_000_000n);
      expect(result.order.quantity).toBe(6_930_000_000_000_000_000n);
    });

    it("steps the quantity down when a coarse quantity grid makes the linear factor overshoot", async () => {
      resolveMarket.mockResolvedValue({ name: "BTCUSDT", pricePrecision: 2, quantityPrecision: 0 });
      resolveMarkPrice.mockResolvedValue("100");

      const result = await prepareInstantOpenParams(config, {
        ...PARAMS_NO_MARGIN,
        leverage: 1,
        slippage: 0,
        fund: { mode: "full-balance", balance: "199" },
      });

      // Probe floors 1.99 units to 1 → naive factor would sign 3 units whose
      // locks (300) exceed the 199 balance; the invariant walks it back to 1.
      expect(result.margin?.amount).toBe(199_000_000_000_000_000_000n);
      expect(result.order.quantity).toBe(1_000_000_000_000_000_000n);
    });

    it("snaps the sized quantity down to the market's lot grid", async () => {
      resolveMarket.mockResolvedValue({ name: "BTCUSDT", pricePrecision: 2, quantityPrecision: 3, lotSize: "0.2" });
      resolveMarkPrice.mockResolvedValue("100");

      const result = await prepareInstantOpenParams(config, {
        ...PARAMS_NO_MARGIN,
        leverage: 10,
        slippage: 0,
        fund: { mode: "full-balance", balance: "100" },
      });

      // Unsnapped sizing would sign 9.99; the 0.2 lot grid floors it to 9.8.
      expect(result.order.quantity).toBe(9_800_000_000_000_000_000n);
    });

    it("rejects with QUOTE_CONSTRAINT_VIOLATED when the sized quantity misses a published floor", async () => {
      resolveMarket.mockResolvedValue({
        name: "BTCUSDT",
        pricePrecision: 2,
        quantityPrecision: 3,
        minNotionalValue: "2000",
      });
      resolveMarkPrice.mockResolvedValue("100");

      await expect(
        prepareInstantOpenParams(config, {
          ...PARAMS_NO_MARGIN,
          leverage: 10,
          slippage: 0,
          fund: { mode: "full-balance", balance: "100" },
        }),
      ).rejects.toThrow(/QUOTE_CONSTRAINT_VIOLATED|NOTIONAL_TOO_LOW/);
    });

    it("rejects passing both initialMargin and fund", async () => {
      await expect(
        prepareInstantOpenParams(config, {
          ...PARAMS,
          fund: { mode: "full-balance", balance: "100" },
        }),
      ).rejects.toThrow(/AMBIGUOUS_FUNDING|exactly one/);
    });

    it("rejects full-balance funding on a non-lowcap solver", async () => {
      await expect(
        prepareInstantOpenParams(config, {
          ...PARAMS_NO_MARGIN,
          solverId: "rasa",
          slippage: 1,
          fund: { mode: "full-balance", balance: "100" },
        }),
      ).rejects.toThrow(/FULL_BALANCE_UNSUPPORTED|lowcap/);
    });
  });

  it("funds solver fees and expected settlement loss through the addMargin amount", async () => {
    resolveMarket.mockResolvedValue({
      name: "BTCUSDT",
      pricePrecision: 2,
      quantityPrecision: 3,
      hedgerFeeOpen: "0.001",
      hedgerFeeClose: "0.002",
    });
    fetchOpenEstimatePrice.mockResolvedValue("65000");

    const result = await prepareInstantOpenParams(config, PARAMS);

    expect(resolveMarket).toHaveBeenCalledWith(config, expect.objectContaining({ includeHedgerFees: true }));
    // locks: notionalBasic = 0.001 × 65438.10 = 65.4381 → cva+lf+partyAmm = 65.4381
    // solver OPEN fee on notional 130.8762: 0.1308762 (the close fee 0.2617524 is
    // charged at close, not funded here)
    // settlement loss (LONG): (65000 − 64790.2) × 0.002 = 0.4196
    // margin = 65.4381 + 0.1308762 + 0.4196 = 65.9885762
    expect(result.margin?.amount).toBe(65_988_576_200_000_000_000n);
  });

  describe("slippage bounds", () => {
    it("asks the open estimate at the user's slippage, which the estimate raises to its 50% floor", async () => {
      await prepareInstantOpenParams(config, { ...PARAMS, slippage: 60 });

      expect(fetchOpenEstimatePrice).toHaveBeenCalledWith(config, expect.objectContaining({ slippage: 60 }));
    });

    it("signs a LONG open past 100% above mark", async () => {
      const result = await prepareInstantOpenParams(config, { ...PARAMS, slippage: 150 });

      // 64790.2 × 2.5 = 161975.5
      expect(result.order.price).toBe(161_975_500_000_000_000_000_000n);
    });

    it("signs one tick for a SHORT open whose floor falls below it (mark 0.08, 99.99%, precision 4)", async () => {
      resolveMarket.mockResolvedValue({ name: "LOWUSDT", pricePrecision: 4, quantityPrecision: 3 });
      resolveMarkPrice.mockResolvedValue("0.08");

      const result = await prepareInstantOpenParams(config, {
        ...PARAMS,
        positionType: PositionType.SHORT,
        slippage: 99.99,
      });

      expect(result.order.price).toBe(100_000_000_000_000n); // 0.0001
    });

    it("rejects a SHORT open when the mark is below one price tick, before the estimate", async () => {
      resolveMarket.mockResolvedValue({ name: "LOWUSDT", pricePrecision: 4, quantityPrecision: 3 });
      resolveMarkPrice.mockResolvedValue("0.00004");

      await expect(
        prepareInstantOpenParams(config, { ...PARAMS, positionType: PositionType.SHORT, slippage: 5 }),
      ).rejects.toMatchObject({ code: "PRICE_ROUNDS_TO_ZERO" });
      expect(fetchOpenEstimatePrice).not.toHaveBeenCalled();
    });

    it("rejects a LONG open when the mark is below one price tick", async () => {
      resolveMarket.mockResolvedValue({ name: "LOWUSDT", pricePrecision: 4, quantityPrecision: 3 });
      resolveMarkPrice.mockResolvedValue("0.00004");

      await expect(prepareInstantOpenParams(config, { ...PARAMS, slippage: 5 })).rejects.toMatchObject({
        code: "PRICE_ROUNDS_TO_ZERO",
      });
    });

    it("checks the derived auto slippage too", async () => {
      resolveMarket.mockResolvedValue({ name: "LOWUSDT", pricePrecision: 4, quantityPrecision: 3 });
      resolveMarkPrice.mockResolvedValue("0.08");
      fetchOpenEstimatePrice.mockResolvedValue("0.001");
      deriveAutoSlippage.mockReturnValue(100);

      await expect(
        prepareInstantOpenParams(config, { ...PARAMS, positionType: PositionType.SHORT, slippage: undefined }),
      ).rejects.toMatchObject({ code: "INVALID_SLIPPAGE" });
    });
  });
});
