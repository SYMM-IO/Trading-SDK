import type { PublicClient } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SymmioSupportedChainId } from "../../../core/chains/supported-chains";
import { createConfig } from "../../../core/config";
import { PositionType } from "../../../symmio-contracts/symmio/types";

const resolveMarket = vi.hoisted(() => vi.fn());
const resolveMarkPrice = vi.hoisted(() => vi.fn());
const resolveFeeRates = vi.hoisted(() => vi.fn());
const resolveLockedParams = vi.hoisted(() => vi.fn());
const resolveSolverInfo = vi.hoisted(() => vi.fn());
const fetchOpenEstimatePrice = vi.hoisted(() => vi.fn());

vi.mock("../prepare-instant-open-params/resolvers", () => ({
  resolveMarket,
  resolveMarkPrice,
  resolveFeeRates,
  resolveLockedParams,
  resolveSolverInfo,
}));
vi.mock("../shared/open-estimate-guard", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchOpenEstimatePrice,
}));

import { getInstantOpenFees } from "./get-instant-open-fees";

const AFFILIATE = "0x000000000000000000000000000000000000aFF1";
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

/** Margin 100 × leverage 2 at mark 100 → quantity 2, notional (at 1% bound 101) = 202. */
const PARAMS = {
  chainId: SymmioSupportedChainId.BASE,
  subAccountAddress: SUB_ACCOUNT,
  market: { id: 1 },
  positionType: PositionType.LONG,
  initialMargin: "100",
  leverage: 2,
  slippage: 1,
} as const;

describe("getInstantOpenFees", () => {
  beforeEach(() => {
    resolveMarket.mockReset().mockResolvedValue({
      name: "TEST",
      pricePrecision: 2,
      quantityPrecision: 3,
      hedgerFeeOpen: "0.001",
      hedgerFeeClose: "0.002",
    });
    resolveMarkPrice.mockReset().mockResolvedValue("100");
    // 0.1% open / 0.05% close in 18-decimal fixed point.
    resolveFeeRates.mockReset().mockResolvedValue({ openFee: 10n ** 15n, closeFee: 5n * 10n ** 14n });
    resolveLockedParams.mockReset().mockResolvedValue({ cva: "7", lf: "3", partyAmm: "90", partyBmm: "0" });
    resolveSolverInfo.mockReset().mockResolvedValue({ staticSolverFeeOpen: "0", staticSolverFeeClose: "0" });
    fetchOpenEstimatePrice.mockReset().mockResolvedValue("101.5");
  });

  it("returns the full Enigma open-side breakdown and the total", async () => {
    const fees = await getInstantOpenFees(config, PARAMS);

    // quantity = 100×2/100 = 2; requestedOpenPrice = 101.00; notional = 2 × 101 = 202
    expect(fees).toEqual({
      openEstimateStatus: "available",
      estimatedOpenPrice: "101.5",
      fundingMode: "initial-margin",
      kind: "enigma",
      notional: "202",
      quantity: "2.000",
      platformOpenFee: "0.202", // 202 × 0.001
      openSolverFee: "0.202", // 202 × 0.001
      staticSolverFeeOpen: "0",
      expectedSettlementLoss: "0", // nothing is settled at open
      totalFee: "0.404", // open fee legs only
    });
  });

  it("ignores the deprecated includeSettlementInTotalFee flag", async () => {
    const withFlag = await getInstantOpenFees(config, { ...PARAMS, includeSettlementInTotalFee: true });
    const withoutFlag = await getInstantOpenFees(config, { ...PARAMS, includeSettlementInTotalFee: false });

    expect(withFlag.totalFee).toBe("0.404");
    expect(withoutFlag.totalFee).toBe("0.404");
  });

  it("adds the flat static open leg to the breakdown and the total", async () => {
    resolveSolverInfo.mockResolvedValue({ staticSolverFeeOpen: "0.5", staticSolverFeeClose: "0.25" });

    const fees = await getInstantOpenFees(config, { ...PARAMS, solverInfo: { staticSolverFeeOpen: "0.5" } });

    // Same rate legs as the base case + flat 0.5 → 0.404 + 0.5. The static
    // close leg is not part of the open preview — it is charged at close.
    expect(fees.kind === "enigma" && fees.staticSolverFeeOpen).toBe("0.5");
    expect(fees.totalFee).toBe("0.904");
    // The pre-fetched solverInfo is forwarded so the resolver can skip its fetch.
    expect(resolveSolverInfo).toHaveBeenCalledWith(
      config,
      expect.objectContaining({ solverInfo: { staticSolverFeeOpen: "0.5" } }),
    );
  });

  it("prices the static open leg for the market, on the token chain read with the market row", async () => {
    resolveMarket.mockResolvedValue({ ...(await resolveMarket()), chainId: 8453 });
    // base 0.1 + swap gas 0.02 of the market's token chain, added by the shared resolver.
    resolveSolverInfo.mockResolvedValue({ staticSolverFeeOpen: "0.12", staticSolverFeeClose: "0.12" });

    const fees = await getInstantOpenFees(config, PARAMS);

    expect(resolveSolverInfo).toHaveBeenCalledWith(
      config,
      expect.objectContaining({ marketId: PARAMS.market.id, marketChainId: 8453 }),
    );
    expect(fees.kind === "enigma" && fees.staticSolverFeeOpen).toBe("0.12");
    expect(fees.totalFee).toBe("0.524"); // 0.404 + 0.12
  });

  it.each([0, null])("forwards a pre-filled market token chain %j to the market resolver", async (chainId) => {
    await getInstantOpenFees(config, { ...PARAMS, market: { ...PARAMS.market, chainId } });

    expect(resolveMarket).toHaveBeenCalledWith(config, expect.objectContaining({ marketChainId: chainId }));
  });

  it("rejects when the static fees cannot be resolved, instead of previewing a zero static leg", async () => {
    resolveSolverInfo.mockRejectedValue(new Error("FETCH_SOLVER_INFO_FAILED"));

    await expect(getInstantOpenFees(config, PARAMS)).rejects.toThrow("FETCH_SOLVER_INFO_FAILED");
  });

  it("returns the platform open leg only on a majors solver — no estimate call", async () => {
    const fees = await getInstantOpenFees(config, { ...PARAMS, solverId: "rasa" });

    expect(fees).toEqual({
      openEstimateStatus: "unsupported",
      estimatedOpenPrice: null,
      fundingMode: "initial-margin",
      kind: "rasa",
      notional: "202",
      quantity: "2.000",
      platformOpenFee: "0.202",
      totalFee: "0.202",
    });
    expect(fetchOpenEstimatePrice).not.toHaveBeenCalled();
    expect(resolveMarket).toHaveBeenCalledWith(config, expect.objectContaining({ includeHedgerFees: false }));
    // The static open fee is a lowcap leg — the majors path never resolves it.
    expect(resolveSolverInfo).not.toHaveBeenCalled();
  });

  it("uses a caller-supplied estimatedOpenPrice without fetching", async () => {
    const fees = await getInstantOpenFees(config, { ...PARAMS, estimatedOpenPrice: "102" });

    expect(fetchOpenEstimatePrice).not.toHaveBeenCalled();
    expect(fees).toMatchObject({ estimatedOpenPrice: "102", expectedSettlementLoss: "0", totalFee: "0.404" });
  });

  it("reports the same fee legs when no estimate is available", async () => {
    fetchOpenEstimatePrice.mockResolvedValue(undefined);

    const fees = await getInstantOpenFees(config, PARAMS);

    expect(fees).toMatchObject({ openEstimateStatus: "unavailable", estimatedOpenPrice: null });
    expect(fees.kind === "enigma" && fees.expectedSettlementLoss).toBe("0");
    expect(fees.totalFee).toBe("0.404");
  });

  it("auto-derives slippage on lowcap when omitted, reusing one estimate fetch", async () => {
    const fees = await getInstantOpenFees(config, { ...PARAMS, slippage: undefined });

    expect(fetchOpenEstimatePrice).toHaveBeenCalledTimes(1);
    expect(fees.kind).toBe("enigma");
  });

  it("requires slippage on a majors solver", async () => {
    await expect(getInstantOpenFees(config, { ...PARAMS, solverId: "rasa", slippage: undefined })).rejects.toThrow(
      /SLIPPAGE_REQUIRED|slippage is required/,
    );
  });

  it("throws INVALID_SLIPPAGE on a malformed slippage before any fetch", async () => {
    await expect(getInstantOpenFees(config, { ...PARAMS, slippage: -1 })).rejects.toThrow(/Invalid slippage/);
    expect(resolveMarket).not.toHaveBeenCalled();
  });

  it("throws INVALID_SLIPPAGE for a SHORT at 100% before any fetch", async () => {
    await expect(
      getInstantOpenFees(config, { ...PARAMS, positionType: PositionType.SHORT, slippage: 100 }),
    ).rejects.toMatchObject({ code: "INVALID_SLIPPAGE" });
    expect(resolveMarket).not.toHaveBeenCalled();
  });

  it("asks the open estimate at the user's slippage", async () => {
    await getInstantOpenFees(config, { ...PARAMS, slippage: 60 });

    expect(fetchOpenEstimatePrice).toHaveBeenCalledWith(config, expect.objectContaining({ slippage: 60 }));
  });

  it("previews a LONG past 100% at its requested price", async () => {
    const fees = await getInstantOpenFees(config, { ...PARAMS, slippage: 150 });

    // quantity = 100×2/100 = 2; requestedOpenPrice = 250.00; notional = 2 × 250 = 500
    expect(fees.notional).toBe("500");
  });

  it("throws PRICE_ROUNDS_TO_ZERO for a SHORT when the mark is below one price tick", async () => {
    resolveMarket.mockResolvedValue({ name: "TEST", pricePrecision: 4, quantityPrecision: 3 });
    resolveMarkPrice.mockResolvedValue("0.00004");

    await expect(
      getInstantOpenFees(config, { ...PARAMS, positionType: PositionType.SHORT, slippage: 5 }),
    ).rejects.toMatchObject({ code: "PRICE_ROUNDS_TO_ZERO" });
    expect(fetchOpenEstimatePrice).not.toHaveBeenCalled();
  });

  it("prices a SHORT whose floor falls below one tick at one tick: mark 0.08, 99.99%, precision 4", async () => {
    resolveMarket.mockResolvedValue({ name: "TEST", pricePrecision: 4, quantityPrecision: 3 });
    resolveMarkPrice.mockResolvedValue("0.08");

    await expect(
      getInstantOpenFees(config, { ...PARAMS, positionType: PositionType.SHORT, slippage: 99.99 }),
    ).resolves.toBeDefined();
  });

  describe("full-balance funding", () => {
    const FUND_PARAMS = {
      chainId: PARAMS.chainId,
      subAccountAddress: PARAMS.subAccountAddress,
      market: PARAMS.market,
      positionType: PARAMS.positionType,
      leverage: PARAMS.leverage,
      slippage: PARAMS.slippage,
      fund: { mode: "full-balance", balance: "100" },
    } as const;

    it("previews the exact rescaled trade the open will submit", async () => {
      const fees = await getInstantOpenFees(config, FUND_PARAMS);

      // Probe at balance 100 funds open-side only: locks 101 (percents sum 100
      // at requested 101) + platform open 0.202 + solver open 0.202 = 101.404 →
      // factor 100/101.404 → quantity 1.972, notional 199.172; every leg is then
      // re-priced on the rescaled size. No published maximum leverage: no re-size.
      expect(fees).toEqual({
        openEstimateStatus: "available",
        estimatedOpenPrice: "101.5",
        fundingMode: "full-balance",
        kind: "enigma",
        notional: "199.172",
        quantity: "1.972",
        platformOpenFee: "0.199172",
        openSolverFee: "0.199172",
        staticSolverFeeOpen: "0",
        expectedSettlementLoss: "0",
        totalFee: "0.398344", // open fee legs only
      });
      // One solver call, for exactly the sized quantity.
      expect(fetchOpenEstimatePrice).toHaveBeenCalledTimes(1);
      expect(fetchOpenEstimatePrice).toHaveBeenCalledWith(config, expect.objectContaining({ quantity: "1.972" }));
      expect(resolveLockedParams).toHaveBeenCalledWith(
        config,
        expect.objectContaining({ marketName: "TEST", leverage: 2 }),
      );
      expect(resolveMarket).toHaveBeenCalledWith(config, expect.objectContaining({ includeQuoteConstraints: true }));
    });

    it("re-sizes a LONG at the solver's price, within the market's maximum leverage", async () => {
      resolveMarket.mockResolvedValue({
        name: "TEST",
        pricePrecision: 2,
        quantityPrecision: 3,
        hedgerFeeOpen: "0.001",
        hedgerFeeClose: "0.002",
        maxLeverage: 10,
      });
      fetchOpenEstimatePrice.mockResolvedValue("100.4");

      const fees = await getInstantOpenFees(config, FUND_PARAMS);

      // The price is asked for the first size (1.972, locks at the 101 limit);
      // the locks are then priced at 100.4: one unit costs 0.502 + fees → 1.984.
      expect(fetchOpenEstimatePrice).toHaveBeenCalledTimes(1);
      expect(fetchOpenEstimatePrice).toHaveBeenCalledWith(config, expect.objectContaining({ quantity: "1.972" }));
      expect(fees).toMatchObject({
        fundingMode: "full-balance",
        quantity: "1.984",
        notional: "200.384", // the fees stay on the signed limit
        totalFee: "0.400768",
      });
      expect(resolveMarket).toHaveBeenCalledWith(config, expect.objectContaining({ includeQuoteConstraints: true }));
    });

    it("carves the static open fee off the balance and reports it in the legs", async () => {
      // First preview prices the static leg; the second falls back to the
      // beforeEach zero-leg default for the comparison baseline.
      resolveSolverInfo.mockResolvedValueOnce({ staticSolverFeeOpen: "5", staticSolverFeeClose: "5" });

      const withStatics = await getInstantOpenFees(config, FUND_PARAMS);
      const withoutStatics = await getInstantOpenFees(config, FUND_PARAMS);

      if (withStatics.kind !== "enigma" || withoutStatics.kind !== "enigma") throw new Error("expected enigma fees");
      expect(withStatics.staticSolverFeeOpen).toBe("5");
      // The flat open leg shrinks the sizing budget, so the position gets smaller.
      expect(Number(withStatics.quantity)).toBeLessThan(Number(withoutStatics.quantity));
      // And the total carries the static leg on top of the rate legs.
      expect(Number(withStatics.totalFee)).toBeGreaterThan(Number(withoutStatics.totalFee));
    });

    it("does not resolve locked params for a typed-margin preview", async () => {
      await getInstantOpenFees(config, PARAMS);

      expect(resolveLockedParams).not.toHaveBeenCalled();
      expect(resolveMarket).toHaveBeenCalledWith(config, expect.objectContaining({ includeQuoteConstraints: false }));
    });

    it("rejects passing both initialMargin and fund", async () => {
      await expect(
        getInstantOpenFees(config, { ...PARAMS, fund: { mode: "full-balance", balance: "100" } }),
      ).rejects.toThrow(/AMBIGUOUS_FUNDING|exactly one/);
    });

    it("rejects full-balance funding on a non-lowcap solver", async () => {
      await expect(getInstantOpenFees(config, { ...FUND_PARAMS, solverId: "rasa" })).rejects.toThrow(
        /FULL_BALANCE_UNSUPPORTED|lowcap/,
      );
    });

    it("rejects when neither funding source is provided", async () => {
      await expect(getInstantOpenFees(config, { ...PARAMS, initialMargin: undefined })).rejects.toThrow(
        /INITIAL_MARGIN_REQUIRED|pass initialMargin/,
      );
    });
  });
});
