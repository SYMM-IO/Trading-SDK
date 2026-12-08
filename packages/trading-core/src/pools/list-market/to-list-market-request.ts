import { SymmError } from "../../shared/errors/symm-error";
import { ListingDepositChainId } from "../types";
import {
  AllKnownChains,
  KnowCEXs,
  SupportedDepositChains,
  type AddMarketDepositRequestSchemaV2,
} from "../types/generated/listing-backend";
import type { ListMarketParameters } from "./list-market";
import type { ListMarketAdditionalChain, ListMarketCex, ListMarketDepositChain } from "./types";

// One entry per accepted value, mapping the SDK value to the generated wire enum.
// A value the generated client drops stops compiling here; the tests next to this
// file check every row and fail when the generated client adds a value.
const DEPOSIT_CHAINS: Record<ListMarketDepositChain, SupportedDepositChains> = {
  [ListingDepositChainId.SOLANA]: SupportedDepositChains.NUMBER_0,
  [ListingDepositChainId.BSC]: SupportedDepositChains.NUMBER_56,
  [ListingDepositChainId.ROBINHOOD]: SupportedDepositChains.NUMBER_4663,
  [ListingDepositChainId.ARC]: SupportedDepositChains.NUMBER_5042,
  [ListingDepositChainId.BASE]: SupportedDepositChains.NUMBER_8453,
  [ListingDepositChainId.ARBITRUM_ONE]: SupportedDepositChains.NUMBER_42161,
  [ListingDepositChainId.SONIC]: SupportedDepositChains.NUMBER_146,
};

const ADDITIONAL_CHAINS: Record<ListMarketAdditionalChain, AllKnownChains> = {
  0: AllKnownChains.NUMBER_0,
  1: AllKnownChains.NUMBER_1,
  10: AllKnownChains.NUMBER_10,
  25: AllKnownChains.NUMBER_25,
  56: AllKnownChains.NUMBER_56,
  137: AllKnownChains.NUMBER_137,
  146: AllKnownChains.NUMBER_146,
  4663: AllKnownChains.NUMBER_4663,
  5042: AllKnownChains.NUMBER_5042,
  8453: AllKnownChains.NUMBER_8453,
  42161: AllKnownChains.NUMBER_42161,
  43114: AllKnownChains.NUMBER_43114,
  59144: AllKnownChains.NUMBER_59144,
};

const CEXS: Record<ListMarketCex, KnowCEXs> = {
  Binance: KnowCEXs.Binance,
  Coinbase: KnowCEXs.Coinbase,
  Kraken: KnowCEXs.Kraken,
  OKX: KnowCEXs.OKX,
  Huobi: KnowCEXs.Huobi,
  Bitfinex: KnowCEXs.Bitfinex,
  Bitstamp: KnowCEXs.Bitstamp,
  KuCoin: KnowCEXs.KuCoin,
  BitMart: KnowCEXs.BitMart,
  "Gate.io": KnowCEXs.Gateio,
  Bybit: KnowCEXs.Bybit,
  Gemini: KnowCEXs.Gemini,
  "Crypto.com": KnowCEXs.Cryptocom,
  Bitget: KnowCEXs.Bitget,
  MEXC: KnowCEXs.MEXC,
  Phemex: KnowCEXs.Phemex,
};

/**
 * Whether a chain id is one the listing service accepts as a listing's deposit
 * chain ({@link ListMarketDepositChain}).
 *
 * Use it to narrow a plain number — a chain picked from `getListingConfig`'s
 * deposit chains, or an app's own chain id — before calling {@link listMarket}.
 * `ListingDepositChainId.HYPER_EVM` (`999`) is not accepted, and neither is a
 * chain id passed as a string (`"8453"`).
 *
 * @param chainId - A deposit chain id.
 * @returns `true` when `listMarket` accepts it.
 *
 * @example
 * ```ts
 * if (isListMarketDepositChain(chainId)) {
 *   await listMarket(config, { ...input, depositChain: chainId });
 * }
 * ```
 */
export function isListMarketDepositChain(chainId: number): chainId is ListMarketDepositChain {
  // `Object.hasOwn` turns the key into a string, so check the type first: a
  // string `"8453"` from untyped code is not a chain id.
  return typeof chainId === "number" && Object.hasOwn(DEPOSIT_CHAINS, chainId);
}

/**
 * Look a value up in one of the tables above. The types keep TypeScript callers
 * inside the table; this stops an untyped value (plain JavaScript, a cast, data
 * from elsewhere) before a request with a missing or `null` field goes out.
 */
function toWire<Key extends PropertyKey, Wire>(
  table: Record<Key, Wire>,
  value: Key,
  field: string,
  type: "number" | "string",
): Wire {
  // Check the type first: `Object.hasOwn` turns the key into a string, so a
  // string `"8453"` would otherwise match the number 8453.
  if (typeof value !== type || !Object.hasOwn(table, value)) {
    throw new SymmError(
      "validation",
      "LIST_MARKET_INVALID_INPUT",
      `${field} ${String(value)} is not accepted by the listing service.`,
    );
  }
  return table[value];
}

/**
 * Build the `/v2/market/list-market` request body from {@link ListMarketParameters}.
 *
 * The five required fields are always set. Every optional listing extra is
 * included **only when the caller defined it** — the SDK does not default the
 * extras, so an omitted one is absent from the body entirely. A value the caller
 * *did* provide is always sent, including `isTax: false` and an empty
 * `additionalChains: []`; only `undefined` is dropped.
 *
 * @param parameters - The create-pool inputs.
 * @returns The request body for `listMarketV2MarketListMarketPost`.
 * @throws {SymmError} `LIST_MARKET_INVALID_INPUT` (kind `validation`) when
 *   `depositChain`, an `additionalChains` entry or a `cexList` entry is not one
 *   the listing service accepts. Only an untyped value can reach this.
 */
export function toListMarketRequest(parameters: ListMarketParameters): AddMarketDepositRequestSchemaV2 {
  const body: AddMarketDepositRequestSchemaV2 = {
    token_contract_address: parameters.tokenContractAddress,
    buy_back_ratio: parameters.buyBackRatio,
    max_leverage: parameters.maxLeverage,
    deposit_chain: toWire(DEPOSIT_CHAINS, parameters.depositChain, "depositChain", "number"),
  };

  if (parameters.isTax !== undefined) {
    body.is_tax = parameters.isTax;
  }
  if (parameters.userWhitelistTax !== undefined) {
    body.user_whitelist_tax = parameters.userWhitelistTax;
  }
  if (parameters.additionalChains !== undefined) {
    body.additional_chains = parameters.additionalChains.map((chain) =>
      toWire(ADDITIONAL_CHAINS, chain, "additionalChains entry", "number"),
    );
  }
  if (parameters.poolAddress !== undefined) {
    body.pool_address = parameters.poolAddress;
  }
  if (parameters.cexList !== undefined) {
    body.cex_list = parameters.cexList.map((cex) => toWire(CEXS, cex, "cexList entry", "string"));
  }

  return body;
}
