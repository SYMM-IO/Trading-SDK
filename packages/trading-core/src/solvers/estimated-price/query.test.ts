import type { PublicClient } from "viem";
import { describe, expect, it } from "vitest";
import { SymmioSupportedChainId } from "../../core/chains";
import { createConfig } from "../../core/config";
import { PositionType } from "../../symmio-contracts/symmio/types";
import { getEstimatedPriceQueryOptions } from "./query";

const config = createConfig({
  getClient: () => ({}) as PublicClient,
  symmioConfig: {
    [SymmioSupportedChainId.ARBITRUM]: {
      addresses: { affiliatesAddress: "0x000000000000000000000000000000000000aFF1" },
    },
  },
});

const AT_MARK = {
  chainId: SymmioSupportedChainId.ARBITRUM,
  symbolId: 1,
  quantity: "1",
  positionType: PositionType.LONG,
  entry: "open" as const,
  markPrice: "100",
};

describe("getEstimatedPriceQueryOptions", () => {
  it("keys a tolerance at its effective value, so requests sending the same limit share one entry", () => {
    const key = (tolerance?: number) => getEstimatedPriceQueryOptions(config, { ...AT_MARK, tolerance }).queryKey;

    expect(key(5)).toEqual(key(50));
    expect(key(undefined)).toEqual(key(50));
    expect(key(60)).not.toEqual(key(50));
  });

  it("is disabled until the mark price is set", () => {
    expect(getEstimatedPriceQueryOptions(config, { ...AT_MARK, markPrice: "" }).enabled).toBe(false);
    expect(getEstimatedPriceQueryOptions(config, AT_MARK).enabled).toBe(true);
    expect(getEstimatedPriceQueryOptions(config, { ...AT_MARK, quantity: "" }).enabled).toBe(false);
  });

  it("keeps the deprecated raw price working, keyed on that price", () => {
    const { chainId, symbolId, quantity, positionType, entry } = AT_MARK;
    const options = getEstimatedPriceQueryOptions(config, {
      chainId,
      symbolId,
      quantity,
      positionType,
      entry,
      price: "150",
    });

    expect(options.enabled).toBe(true);
    expect(options.queryKey[1]).toMatchObject({ price: "150" });
    expect(options.queryKey[1]).not.toHaveProperty("markPrice");
  });
});
