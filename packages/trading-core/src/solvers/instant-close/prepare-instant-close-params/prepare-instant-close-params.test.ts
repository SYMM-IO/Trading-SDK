import type { PublicClient } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SymmioSupportedChainId } from "../../../core/chains/supported-chains";
import { createConfig } from "../../../core/config";
import { PositionType } from "../../../symmio-contracts/symmio/types";

const resolveMarket = vi.hoisted(() => vi.fn());
const resolveMarkPrice = vi.hoisted(() => vi.fn());

vi.mock("../../shared/resolvers", () => ({ resolveMarket, resolveMarkPrice }));

import { prepareInstantCloseParams } from "./prepare-instant-close-params";

const AFFILIATE = "0x000000000000000000000000000000000000aFF1";
const FROM = "0x000000000000000000000000000000000000f200";
const PARTY_A = "0x0000000000000000000000000000000000005Ab1";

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
  partyA: PARTY_A,
  quoteId: 42n,
  market: { id: 1 },
  positionType: PositionType.LONG,
  quantityToClose: "1",
  slippage: 1,
} as const;

describe("prepareInstantCloseParams", () => {
  beforeEach(() => {
    resolveMarket.mockReset().mockResolvedValue({ name: "BTCUSDT", pricePrecision: 2, quantityPrecision: 3 });
    resolveMarkPrice.mockReset().mockResolvedValue("64790.2");
  });

  it("forwards solverId to every solver-scoped resolver", async () => {
    await prepareInstantCloseParams(config, { ...PARAMS, solverId: "rasa" });

    expect(resolveMarket).toHaveBeenCalledWith(config, expect.objectContaining({ solverId: "rasa" }));
    expect(resolveMarkPrice).toHaveBeenCalledWith(config, expect.objectContaining({ solverId: "rasa" }));
  });

  /** `instantClose` resolves the submit URL from this field. */
  it("carries solverId into the returned InstantCloseParameters", async () => {
    const result = await prepareInstantCloseParams(config, { ...PARAMS, solverId: "rasa" });

    expect(result.solverId).toBe("rasa");
  });

  it("leaves solverId undefined when the caller omits it, so the chain default applies", async () => {
    const result = await prepareInstantCloseParams(config, PARAMS);

    expect(result.solverId).toBeUndefined();
  });

  /** `instantCloseAuto` and `limitCloseAuto` reach `instantClose` only through this result. */
  it("carries preflightDelegation into the returned InstantCloseParameters", async () => {
    const result = await prepareInstantCloseParams(config, { ...PARAMS, preflightDelegation: false });

    expect(result.preflightDelegation).toBe(false);
  });

  describe("slippage bounds", () => {
    it("rejects a LONG close at 100% with INVALID_SLIPPAGE before any network work", async () => {
      await expect(prepareInstantCloseParams(config, { ...PARAMS, slippage: 100 })).rejects.toMatchObject({
        code: "INVALID_SLIPPAGE",
      });
      expect(resolveMarket).not.toHaveBeenCalled();
      expect(resolveMarkPrice).not.toHaveBeenCalled();
    });

    it("accepts a SHORT close past 100% and signs the price above mark", async () => {
      const result = await prepareInstantCloseParams(config, {
        ...PARAMS,
        positionType: PositionType.SHORT,
        slippage: 150,
      });

      // 64790.2 × 2.5 = 161975.5
      expect(result.order.closePrice).toBe(161_975_500_000_000_000_000_000n);
    });

    it("signs one tick for a LONG close whose floor falls below it: mark 0.08, 99.99%, precision 4", async () => {
      resolveMarket.mockResolvedValue({ name: "LOWUSDT", pricePrecision: 4, quantityPrecision: 3 });
      resolveMarkPrice.mockResolvedValue("0.08");

      const result = await prepareInstantCloseParams(config, { ...PARAMS, slippage: 99.99 });

      expect(result.order.closePrice).toBe(100_000_000_000_000n); // 0.0001
    });

    it("rejects a LONG close when the mark is below one price tick", async () => {
      resolveMarket.mockResolvedValue({ name: "LOWUSDT", pricePrecision: 4, quantityPrecision: 3 });
      resolveMarkPrice.mockResolvedValue("0.00004");

      await expect(prepareInstantCloseParams(config, { ...PARAMS, slippage: 99 })).rejects.toMatchObject({
        code: "PRICE_ROUNDS_TO_ZERO",
      });
    });

    it("signs the smallest positive tick when it does not round to 0: mark 0.08, 99.8%", async () => {
      resolveMarket.mockResolvedValue({ name: "LOWUSDT", pricePrecision: 4, quantityPrecision: 3 });
      resolveMarkPrice.mockResolvedValue("0.08");

      const result = await prepareInstantCloseParams(config, { ...PARAMS, slippage: 99.8 });

      expect(result.order.closePrice).toBe(100_000_000_000_000n); // 0.0001
    });

    it("rejects a SHORT close when the mark is below one price tick", async () => {
      resolveMarket.mockResolvedValue({ name: "LOWUSDT", pricePrecision: 4, quantityPrecision: 3 });
      resolveMarkPrice.mockResolvedValue("0.00004");

      await expect(
        prepareInstantCloseParams(config, { ...PARAMS, positionType: PositionType.SHORT, slippage: 5 }),
      ).rejects.toMatchObject({ code: "PRICE_ROUNDS_TO_ZERO" });
    });

    it("keeps INSTANT_CLOSE_INVALID_PARAMETERS for a zero mark", async () => {
      resolveMarkPrice.mockResolvedValue("0");

      await expect(prepareInstantCloseParams(config, PARAMS)).rejects.toMatchObject({
        code: "INSTANT_CLOSE_INVALID_PARAMETERS",
      });
    });
  });
});
