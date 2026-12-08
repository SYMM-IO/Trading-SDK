import { describe, expect, expectTypeOf, it } from "vitest";
import { SymmError } from "../../shared/errors/symm-error";
import { ListingDepositChainId } from "../types";
import { AllKnownChains, KnowCEXs, SupportedDepositChains } from "../types/generated/listing-backend";
import { isListMarketDepositChain, toListMarketRequest } from "./to-list-market-request";
import { LIST_MARKET_ADDITIONAL_CHAINS, LIST_MARKET_CEXS } from "./types";

const REQUIRED = {
  accessToken: "t",
  tokenContractAddress: "0xToken",
  buyBackRatio: 50,
  maxLeverage: 20,
  depositChain: ListingDepositChainId.BASE,
} as const;

/** Every numeric value of a TypeScript numeric enum, sorted. */
function numericEnumValues(enumObject: object): number[] {
  return Object.values(enumObject)
    .filter((value): value is number => typeof value === "number")
    .sort((a, b) => a - b);
}

/** Run `call` and return the `SymmError` it throws. */
function thrownSymmError(call: () => unknown): SymmError {
  try {
    call();
  } catch (err) {
    if (err instanceof SymmError) return err;
    throw err;
  }
  throw new Error("expected a SymmError, nothing was thrown");
}

describe("toListMarketRequest", () => {
  it("always maps the required fields and the deposit chain", () => {
    const body = toListMarketRequest({ ...REQUIRED });

    expect(body.token_contract_address).toBe("0xToken");
    expect(body.buy_back_ratio).toBe(50);
    expect(body.max_leverage).toBe(20);
    expect(body.deposit_chain).toBe(SupportedDepositChains.NUMBER_8453);
    expect(Number(body.deposit_chain)).toBe(8453);
  });

  describe("accepted values match the listing service (drift checks against the generated client)", () => {
    it("deposit chains", () => {
      const accepted = numericEnumValues(ListingDepositChainId).filter(isListMarketDepositChain);

      expect(accepted).toEqual(numericEnumValues(SupportedDepositChains));
    });

    it("additional chains", () => {
      expect([...LIST_MARKET_ADDITIONAL_CHAINS].sort((a, b) => a - b)).toEqual(numericEnumValues(AllKnownChains));
    });

    it("exchange names", () => {
      expect([...LIST_MARKET_CEXS].sort()).toEqual(Object.values(KnowCEXs).sort());
    });
  });

  describe("every accepted value is sent as itself", () => {
    it.each(numericEnumValues(ListingDepositChainId).filter(isListMarketDepositChain))(
      "deposit chain %i",
      (depositChain) => {
        expect(Number(toListMarketRequest({ ...REQUIRED, depositChain }).deposit_chain)).toBe(depositChain);
      },
    );

    it.each(LIST_MARKET_ADDITIONAL_CHAINS)("additional chain %i", (chain) => {
      expect(toListMarketRequest({ ...REQUIRED, additionalChains: [chain] }).additional_chains?.map(Number)).toEqual([
        chain,
      ]);
    });

    it.each(LIST_MARKET_CEXS)("exchange %s", (cex) => {
      expect(toListMarketRequest({ ...REQUIRED, cexList: [cex] }).cex_list).toEqual([cex]);
    });
  });

  it("does not accept HyperEVM (999) or an unknown chain id as a deposit chain", () => {
    expect(isListMarketDepositChain(ListingDepositChainId.HYPER_EVM)).toBe(false);
    expect(isListMarketDepositChain(1)).toBe(false);
    expect(isListMarketDepositChain(ListingDepositChainId.SOLANA)).toBe(true);
    expect(isListMarketDepositChain(ListingDepositChainId.ARBITRUM_ONE)).toBe(true);
  });

  it("rejects HyperEVM and unknown extras at compile time", () => {
    expectTypeOf(() =>
      // @ts-expect-error HyperEVM (999) is not a deposit chain the listing service accepts.
      toListMarketRequest({ ...REQUIRED, depositChain: ListingDepositChainId.HYPER_EVM }),
    );
    expectTypeOf(() =>
      // @ts-expect-error 999 is not one of the service's known chains.
      toListMarketRequest({ ...REQUIRED, additionalChains: [999] }),
    );
    expectTypeOf(() =>
      // @ts-expect-error "Foo" is not one of the service's known exchanges.
      toListMarketRequest({ ...REQUIRED, cexList: ["Foo"] }),
    );
  });

  it("throws LIST_MARKET_INVALID_INPUT for an untyped value outside the accepted lists, naming it", () => {
    const depositChain = thrownSymmError(() =>
      // @ts-expect-error A plain-JavaScript caller can still pass 999.
      toListMarketRequest({ ...REQUIRED, depositChain: ListingDepositChainId.HYPER_EVM }),
    );
    expect(depositChain.kind).toBe("validation");
    expect(depositChain.code).toBe("LIST_MARKET_INVALID_INPUT");
    expect(depositChain.message).toContain("depositChain 999");

    // @ts-expect-error A plain-JavaScript caller can still pass 999.
    const chain = thrownSymmError(() => toListMarketRequest({ ...REQUIRED, additionalChains: [56, 999] }));
    expect(chain.code).toBe("LIST_MARKET_INVALID_INPUT");
    expect(chain.message).toContain("999");

    // @ts-expect-error Built-in object names are not exchanges.
    const cex = thrownSymmError(() => toListMarketRequest({ ...REQUIRED, cexList: ["constructor"] }));
    expect(cex.code).toBe("LIST_MARKET_INVALID_INPUT");
    expect(cex.message).toContain("constructor");
  });

  it("does not accept a chain id passed as a string", () => {
    // @ts-expect-error A plain-JavaScript caller can pass "8453"; it is not a chain id.
    expect(isListMarketDepositChain("8453")).toBe(false);

    const depositChain = thrownSymmError(() =>
      // @ts-expect-error A plain-JavaScript caller can pass "8453".
      toListMarketRequest({ ...REQUIRED, depositChain: "8453" }),
    );
    expect(depositChain.code).toBe("LIST_MARKET_INVALID_INPUT");
    expect(depositChain.message).toContain("depositChain 8453");

    // @ts-expect-error A plain-JavaScript caller can pass "56".
    const chain = thrownSymmError(() => toListMarketRequest({ ...REQUIRED, additionalChains: ["56"] }));
    expect(chain.code).toBe("LIST_MARKET_INVALID_INPUT");
  });

  it("sends a defined `isTax: false` as `is_tax: false`", () => {
    const body = toListMarketRequest({ ...REQUIRED, isTax: false });

    expect(body).toHaveProperty("is_tax", false);
  });

  it("sends a defined empty `additionalChains: []` as `additional_chains: []`", () => {
    const body = toListMarketRequest({ ...REQUIRED, additionalChains: [] });

    expect(body).toHaveProperty("additional_chains");
    expect(body.additional_chains).toEqual([]);
  });

  it("maps every defined extra to its wire key", () => {
    const body = toListMarketRequest({
      ...REQUIRED,
      isTax: true,
      userWhitelistTax: true,
      additionalChains: [56, 42161],
      poolAddress: "0xPool",
      cexList: ["Binance"],
    });

    expect(body.is_tax).toBe(true);
    expect(body.user_whitelist_tax).toBe(true);
    expect(body.additional_chains).toEqual([56, 42161]);
    expect(body.pool_address).toBe("0xPool");
    expect(body.cex_list).toEqual(["Binance"]);
  });

  it("omits every extra left undefined", () => {
    const body = toListMarketRequest({ ...REQUIRED });

    expect(body).not.toHaveProperty("is_tax");
    expect(body).not.toHaveProperty("user_whitelist_tax");
    expect(body).not.toHaveProperty("additional_chains");
    expect(body).not.toHaveProperty("pool_address");
    expect(body).not.toHaveProperty("cex_list");
  });
});
