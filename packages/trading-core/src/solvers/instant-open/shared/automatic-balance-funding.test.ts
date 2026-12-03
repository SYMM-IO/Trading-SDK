import { RoundingMode, toDecimal } from "@symmio/utils/decimal";
import { formatUnits, parseUnits, type PublicClient } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SymmioSupportedChainId } from "../../../core/chains/supported-chains";
import { createConfig } from "../../../core/config";
import { PositionType } from "../../../symmio-contracts/symmio/types";

const resolvers = vi.hoisted(() => ({
  resolveMarket: vi.fn(),
  resolveMarkPrice: vi.fn(),
  resolveLockedParams: vi.fn(),
  resolveFeeRates: vi.fn(),
  resolveSolverInfo: vi.fn(),
}));
const fetchOpenEstimatePrice = vi.hoisted(() => vi.fn());
vi.mock("../prepare-instant-open-params/resolvers", () => resolvers);
vi.mock("./open-estimate-guard", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchOpenEstimatePrice,
}));

import { getInstantOpenFees } from "../get-instant-open-fees/get-instant-open-fees";
import { getInstantOpenFeesQueryKey } from "../get-instant-open-fees/query";
import { prepareInstantOpenParams } from "../prepare-instant-open-params/prepare-instant-open-params";
import { getPrepareInstantOpenParamsQueryKey } from "../prepare-instant-open-params/query";

const ACCOUNT = "0x0000000000000000000000000000000000005Ab1";
const config = createConfig({
  getClient: () => ({}) as PublicClient,
  symmioConfig: {
    [SymmioSupportedChainId.BASE]: {
      addresses: { affiliatesAddress: ACCOUNT },
      defaultSolverId: "enigma",
      solvers: {
        enigma: {
          name: "Enigma",
          address: ACCOUNT,
          url: "https://enigma.test",
          notifications: { url: "wss://enigma.test/ws", protocol: "enigma", channel: "test" },
        },
        rasa: { name: "Rasa", address: ACCOUNT, url: "https://rasa.test" },
      },
    },
  },
});
const params = {
  chainId: SymmioSupportedChainId.BASE,
  subAccountAddress: ACCOUNT,
  market: { id: 1 },
  positionType: PositionType.LONG,
  initialMargin: "100",
  leverage: 2,
  slippage: 1,
  estimatedOpenPrice: "100.5",
} as const;
const market = {
  name: "TEST",
  pricePrecision: 2,
  quantityPrecision: 3,
  hedgerFeeOpen: "0.001",
  hedgerFeeClose: "0.002",
  minAcceptablePortionLf: "0",
  minAcceptableQuoteValue: "0",
  maxNotionalValue: 0,
  minNotionalValue: "0",
  maxQuantity: "0",
  lotSize: "0.01",
};

describe("automatic balance funding", () => {
  beforeEach(() => {
    resolvers.resolveMarket.mockReset().mockResolvedValue(market);
    resolvers.resolveMarkPrice.mockReset().mockResolvedValue("100");
    resolvers.resolveLockedParams.mockReset().mockResolvedValue({ cva: "7", lf: "3", partyAmm: "90", partyBmm: "0" });
    resolvers.resolveFeeRates.mockReset().mockResolvedValue({ openFee: 10n ** 15n, closeFee: 5n * 10n ** 14n });
    resolvers.resolveSolverInfo
      .mockReset()
      .mockResolvedValue({ staticSolverFeeOpen: "0.5", staticSolverFeeClose: "5" });
    fetchOpenEstimatePrice.mockReset().mockResolvedValue(undefined);
  });

  it.each([PositionType.LONG, PositionType.SHORT])(
    "quotes the funded quantity inside capacity for %s",
    async (positionType) => {
      const inputs = {
        ...params,
        positionType,
        initialMargin: undefined,
        estimatedOpenPrice: undefined,
        fund: { mode: "full-balance" as const, balance: "20.01" },
        leverage: 10,
      };
      fetchOpenEstimatePrice.mockImplementation(async (_, { quantity }) => {
        if (toDecimal(quantity).gt("2")) throw new Error("3203: insufficient inventory");
        return positionType === PositionType.LONG ? "100.25" : "99.75";
      });
      const prepared = await prepareInstantOpenParams(config, inputs);
      const quantities = () => fetchOpenEstimatePrice.mock.calls.map(([, input]) => parseUnits(input.quantity, 18));
      expect(quantities().length).toBeGreaterThan(0);
      expect(quantities().at(-1)).toBe(prepared.order.quantity);
      expect(quantities().every((quantity) => quantity <= parseUnits("2", 18))).toBe(true);
      const previewReads = quantities();
      fetchOpenEstimatePrice.mockClear();
      const fees = await getInstantOpenFees(config, inputs);
      expect(parseUnits(fees.quantity, 18)).toBe(prepared.order.quantity);
      expect(quantities()).toEqual(previewReads);
    },
  );

  it.each([
    { minNotionalValue: "175", minAcceptableQuoteValue: "0", firstLot: "1.75" },
    { minNotionalValue: "0", minAcceptableQuoteValue: "18", firstLot: "1.79" },
  ])("prices the smallest admissible lot before enforcing a funded minimum ($firstLot)", async (floor) => {
    resolvers.resolveMarket.mockResolvedValue({ ...market, ...floor });
    fetchOpenEstimatePrice.mockResolvedValue("100");
    const inputs = {
      ...params,
      initialMargin: undefined,
      estimatedOpenPrice: undefined,
      fund: { mode: "full-balance" as const, balance: "20.01" },
      leverage: 10,
    };
    const prepared = await prepareInstantOpenParams(config, inputs);
    expect(prepared.order.quantity).toBe(parseUnits("1.89", 18));
    expect(fetchOpenEstimatePrice.mock.calls.map(([, p]) => p.quantity)).toEqual([floor.firstLot, "1.89"]);
    fetchOpenEstimatePrice.mockClear();
    expect((await getInstantOpenFees(config, inputs)).quantity).toBe("1.89");
    expect(fetchOpenEstimatePrice.mock.calls.map(([, p]) => p.quantity)).toEqual([floor.firstLot, "1.89"]);
  });

  it.each(["100", undefined])(
    "rejects a floor the balance cannot fund even after the price inquiry (%s)",
    async (price) => {
      resolvers.resolveMarket.mockResolvedValue({ ...market, minNotionalValue: "190" });
      fetchOpenEstimatePrice.mockResolvedValue(price);
      for (const action of [prepareInstantOpenParams, getInstantOpenFees]) {
        fetchOpenEstimatePrice.mockClear();
        await expect(
          action(config, {
            ...params,
            initialMargin: undefined,
            estimatedOpenPrice: undefined,
            fund: { mode: "full-balance", balance: "20.01" },
            leverage: 10,
          }),
        ).rejects.toMatchObject({ code: "QUOTE_CONSTRAINT_VIOLATED" });
        expect(fetchOpenEstimatePrice.mock.calls.map(([, p]) => p.quantity)).toEqual(["1.9"]);
      }
    },
  );

  it("funds a cycling fill at the price quoted for the larger lot", async () => {
    const inputs = {
      ...params,
      initialMargin: undefined,
      fund: { mode: "full-balance" as const, balance: "20.01" },
      leverage: 10,
      estimatedOpenPrice: undefined,
    };
    for (const action of [prepareInstantOpenParams, getInstantOpenFees]) {
      fetchOpenEstimatePrice.mockReset().mockResolvedValueOnce("100").mockResolvedValueOnce("101");
      const result = await action(config, inputs);
      const [first, second, ...rest] = fetchOpenEstimatePrice.mock.calls.map(([, input]) => input.quantity);
      expect(rest).toEqual([]);
      // The larger second lot quotes the fill that funds the first lot again, so it bounds that lot's fill.
      expect(toDecimal(second).gt(first)).toBe(true);
      expect(result.estimatedOpenPrice).toBe("101");
      const quantity = "order" in result ? formatUnits(result.order.quantity, 18) : result.quantity;
      expect(toDecimal(quantity).eq(first)).toBe(true);
    }
  });

  it("funds an unsettled fill at the latest qualifying price when fills worsen between requests", async () => {
    const inputs = {
      ...params,
      initialMargin: undefined,
      fund: { mode: "full-balance" as const, balance: "20.01" },
      leverage: 10,
      estimatedOpenPrice: undefined,
    };
    const replies = ["100.00", "100.20", "100.50", "100.45"];
    for (const action of [prepareInstantOpenParams, getInstantOpenFees]) {
      fetchOpenEstimatePrice.mockReset();
      for (const reply of replies) fetchOpenEstimatePrice.mockResolvedValueOnce(reply);
      const result = await action(config, inputs);
      const requested = fetchOpenEstimatePrice.mock.calls.map(([, input]) => input.quantity);
      expect(requested).toHaveLength(4);
      // Replies 2 and 3 both price a larger lot than they fund. Reply 2 funds the lot that reply 3
      // then quotes at a worse fill, so only the latest qualifying reply bounds the signed lot.
      expect(result.estimatedOpenPrice).toBe("100.50");
      const quantity = "order" in result ? formatUnits(result.order.quantity, 18) : result.quantity;
      expect(toDecimal(quantity).eq(requested[3]!)).toBe(true);
      expect(toDecimal(replies[3]).lte(result.estimatedOpenPrice!)).toBe(true);
    }
  });

  it("rejects an unsettled fill when no quote priced a larger lot than it funds", async () => {
    fetchOpenEstimatePrice
      .mockResolvedValueOnce("100.9")
      .mockResolvedValueOnce("100.6")
      .mockResolvedValueOnce("100.3")
      .mockResolvedValueOnce("100");
    await expect(
      prepareInstantOpenParams(config, {
        ...params,
        initialMargin: undefined,
        fund: { mode: "full-balance", balance: "20.01" },
        leverage: 10,
        estimatedOpenPrice: undefined,
      }),
    ).rejects.toMatchObject({ code: "OPEN_ESTIMATE_SIZE_UNSTABLE" });
    const requested = fetchOpenEstimatePrice.mock.calls.map(([, input]) => toDecimal(input.quantity));
    expect(requested).toHaveLength(4);
    expect(requested.every((quantity, index) => index === 0 || quantity.gt(requested[index - 1]!))).toBe(true);
  });

  it("never funds a lot against a fill better than its own on a size-dependent price curve", async () => {
    // LONG fills worsen with size and round up to the price tick, as a book walk would.
    function fill(quantity: string) {
      return toDecimal(100).times(toDecimal(quantity).times("0.004").plus(1)).toFixed(2, RoundingMode.ROUND_UP);
    }
    let fallbacks = 0;
    for (let cents = 1500; cents <= 3000; cents += 37) {
      const balance = toDecimal(cents).div(100).toFixed(2);
      fetchOpenEstimatePrice.mockReset().mockImplementation(async (_, { quantity }) => fill(quantity));
      const prepared = await prepareInstantOpenParams(config, {
        ...params,
        initialMargin: undefined,
        fund: { mode: "full-balance", balance },
        leverage: 10,
        slippage: 5,
        estimatedOpenPrice: undefined,
      });
      const quantity = formatUnits(prepared.order.quantity, 18);
      const requested = fetchOpenEstimatePrice.mock.calls.map(([, input]) => input.quantity);
      if (!toDecimal(requested.at(-1)).eq(quantity)) fallbacks++;
      expect(toDecimal(prepared.estimatedOpenPrice).gte(fill(quantity))).toBe(true);
      expect(prepared.margin!.amount).toBeLessThanOrEqual(parseUnits(balance, 18));
    }
    expect(fallbacks).toBeGreaterThan(0);
  });

  it("retains a funded quantity refusal without probing progressively smaller orders", async () => {
    const refusal = new Error("3203: insufficient inventory");
    fetchOpenEstimatePrice.mockRejectedValue(refusal);
    await expect(
      prepareInstantOpenParams(config, { ...params, estimatedOpenPrice: undefined, availableBalance: "100" }),
    ).rejects.toBe(refusal);
    expect(fetchOpenEstimatePrice).toHaveBeenCalledTimes(1);
  });

  it.each([0n, 1n])("preserves typed sizing at required funding plus %s wei", async (extra) => {
    const typed = await prepareInstantOpenParams(config, params);
    const availableBalance = formatUnits(typed.margin!.amount + extra, 18);
    const actual = await prepareInstantOpenParams(config, { ...params, availableBalance });
    const fees = await getInstantOpenFees(config, { ...params, availableBalance });
    expect(actual).toEqual(typed);
    expect(actual.fundingMode).toBe("initial-margin");
    expect(fees.fundingMode).toBe("initial-margin");
    expect(parseUnits(fees.quantity, 18)).toBe(actual.order.quantity);
  });

  it("falls back when funding exceeds balance by one wei", async () => {
    const typed = await prepareInstantOpenParams(config, params);
    const availableBalance = formatUnits(typed.margin!.amount - 1n, 18);
    const actual = await prepareInstantOpenParams(config, { ...params, availableBalance });
    expect(actual.fundingMode).toBe("full-balance");
    expect(actual.margin!.amount).toBe(typed.margin!.amount - 1n);
    expect(actual.order.quantity).toBeLessThan(typed.order.quantity);
  });

  it.each([
    [PositionType.LONG, "100.5"],
    [PositionType.SHORT, "99.5"],
    [PositionType.LONG, undefined],
    [PositionType.SHORT, undefined],
  ] as const)(
    "matches explicit full-balance sizing and fees for side %s, estimate %s",
    async (positionType, estimatedOpenPrice) => {
      const inputs = { ...params, positionType, estimatedOpenPrice };
      const automatic = { ...inputs, availableBalance: "100" };
      const explicit = { ...inputs, initialMargin: undefined, fund: { mode: "full-balance", balance: "100" } as const };
      const prepared = await prepareInstantOpenParams(config, automatic);
      const fees = await getInstantOpenFees(config, automatic);
      expect(prepared).toEqual(await prepareInstantOpenParams(config, explicit));
      expect(fees).toEqual(await getInstantOpenFees(config, explicit));
      expect(prepared.fundingMode).toBe("full-balance");
      expect(prepared.margin!.amount).toBe(parseUnits("100", 18));
      expect(parseUnits(fees.quantity, 18)).toBe(prepared.order.quantity);
      expect(toDecimal(fees.quantity).mod(market.lotSize).isZero()).toBe(true);
      const signedLocks = prepared.lockedParam.cva + prepared.lockedParam.lf + prepared.lockedParam.partyAmm;
      expect(signedLocks + parseUnits(fees.totalFee, 18)).toBeLessThanOrEqual(prepared.margin!.amount);
      expect(resolvers.resolveMarket).toHaveBeenCalledWith(
        config,
        expect.objectContaining({ includeQuoteConstraints: true }),
      );
    },
  );

  it.each(["100.000000000000000001", "101", "1000"])(
    "rejects typed margin %s above the balance before resolving trade inputs",
    async (initialMargin) => {
      for (const action of [prepareInstantOpenParams, getInstantOpenFees]) {
        await expect(action(config, { ...params, initialMargin, availableBalance: "100" })).rejects.toMatchObject({
          code: "INVALID_TRADE_PARAMETERS",
          message: "Initial margin exceeds available balance.",
        });
      }
      expect(resolvers.resolveMarket).not.toHaveBeenCalled();
      expect(fetchOpenEstimatePrice).not.toHaveBeenCalled();
    },
  );

  it("restores typed sizing after reducing an over-balance input", async () => {
    await expect(
      prepareInstantOpenParams(config, { ...params, initialMargin: "101", availableBalance: "100" }),
    ).rejects.toThrow("Initial margin exceeds available balance.");
    const under = await prepareInstantOpenParams(config, { ...params, initialMargin: "50", availableBalance: "100" });
    expect(under.fundingMode).toBe("initial-margin");
    expect(under.margin!.amount).toBeLessThan(parseUnits("100", 18));
  });

  it("rejects a typed margin above balance even when its calculated locks and fees would fit", async () => {
    resolvers.resolveLockedParams.mockResolvedValue({ cva: "7", lf: "3", partyAmm: "40", partyBmm: "0" });
    for (const action of [prepareInstantOpenParams, getInstantOpenFees]) {
      await expect(action(config, { ...params, initialMargin: "150", availableBalance: "100" })).rejects.toThrow(
        "Initial margin exceeds available balance.",
      );
    }
    expect(resolvers.resolveMarket).not.toHaveBeenCalled();
  });

  it("recalculates when only balance changes", async () => {
    const low = await prepareInstantOpenParams(config, { ...params, availableBalance: "100" });
    const high = await prepareInstantOpenParams(config, { ...params, availableBalance: "200" });
    expect(low.fundingMode).toBe("full-balance");
    expect(high.fundingMode).toBe("initial-margin");
    for (const key of [getPrepareInstantOpenParamsQueryKey, getInstantOpenFeesQueryKey]) {
      expect(key({ ...params, availableBalance: "100" })).not.toEqual(key({ ...params, availableBalance: "200" }));
    }
  });

  it("preserves the price-bound fallback for the legacy zero estimate sentinel", async () => {
    const fees = await getInstantOpenFees(config, { ...params, availableBalance: "100", estimatedOpenPrice: "0" });
    const withoutEstimate = await getInstantOpenFees(config, {
      ...params,
      availableBalance: "100",
      estimatedOpenPrice: undefined,
    });
    expect(fees).toEqual(withoutEstimate);
    expect(fees.kind === "enigma" && toDecimal(fees.expectedSettlementLoss).gt(0)).toBe(true);
  });

  it.each([1, undefined])("uses an explicitly unavailable estimate consistently, slippage=%s", async (slippage) => {
    const inputs = { ...params, availableBalance: "100", estimatedOpenPrice: null, slippage };
    const prepared = await prepareInstantOpenParams(config, inputs);
    const fees = await getInstantOpenFees(config, inputs);
    expect(fetchOpenEstimatePrice).not.toHaveBeenCalled();
    expect(prepared.fundingMode).toBe("full-balance");
    expect(fees.fundingMode).toBe(prepared.fundingMode);
    expect(parseUnits(fees.quantity, 18)).toBe(prepared.order.quantity);
    expect(fees.kind === "enigma" && toDecimal(fees.expectedSettlementLoss).gt(0)).toBe(true);
    expect(prepared.margin!.amount).toBe(parseUnits("100", 18));
  });

  it.each([prepareInstantOpenParams, getInstantOpenFees])(
    "attempts an omitted estimate only once during auto slippage",
    async (action) => {
      await action(config, { ...params, estimatedOpenPrice: undefined, slippage: undefined });
      expect(fetchOpenEstimatePrice).toHaveBeenCalledTimes(1);
    },
  );

  it("includes settlement in sizing even when excluded from the displayed fee total", async () => {
    const normal = await getInstantOpenFees(config, { ...params, availableBalance: "100" });
    const feesOnly = await getInstantOpenFees(config, {
      ...params,
      availableBalance: "100",
      includeSettlementInTotalFee: false,
    });
    expect(feesOnly.quantity).toBe(normal.quantity);
    expect(feesOnly.fundingMode).toBe(normal.fundingMode);
    expect(toDecimal(feesOnly.totalFee).lt(normal.totalFee)).toBe(true);
  });

  it.each(["0", "-1", "NaN", "Infinity", "invalid"])(
    "rejects invalid available balance %s",
    async (availableBalance) => {
      for (const action of [prepareInstantOpenParams, getInstantOpenFees]) {
        await expect(action(config, { ...params, availableBalance })).rejects.toMatchObject({
          code: "INVALID_TRADE_PARAMETERS",
        });
      }
      expect(resolvers.resolveMarket).not.toHaveBeenCalled();
    },
  );

  it("rejects unsupported and ambiguous funding", async () => {
    for (const action of [prepareInstantOpenParams, getInstantOpenFees]) {
      await expect(action(config, { ...params, availableBalance: "100", solverId: "rasa" })).rejects.toMatchObject({
        code: "FULL_BALANCE_UNSUPPORTED",
      });
      await expect(
        action(config, {
          ...params,
          initialMargin: undefined,
          availableBalance: "100",
          fund: { mode: "full-balance", balance: "100" },
        }),
      ).rejects.toMatchObject({ code: "AMBIGUOUS_FUNDING" });
    }
  });

  it("still rejects a balance that cannot cover the static open fee", async () => {
    for (const action of [prepareInstantOpenParams, getInstantOpenFees]) {
      await expect(action(config, { ...params, initialMargin: "0.5", availableBalance: "0.5" })).rejects.toMatchObject({
        code: "INVALID_TRADE_PARAMETERS",
      });
    }
  });

  it("still rejects a resized position below the market minimum", async () => {
    resolvers.resolveMarket.mockResolvedValue({ ...market, minNotionalValue: "500" });
    for (const action of [prepareInstantOpenParams, getInstantOpenFees]) {
      await expect(action(config, { ...params, availableBalance: "100" })).rejects.toMatchObject({
        code: "QUOTE_CONSTRAINT_VIOLATED",
      });
    }
  });
});
