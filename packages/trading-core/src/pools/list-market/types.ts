import type { ListingDepositChainId, ListingMarketStatus } from "../types";

// The accepted lists below come from the listing service's spec (the generated
// client's `SupportedDepositChains`, `AllKnownChains` and `KnowCEXs`).
// `to-list-market-request.test.ts` fails when they drift apart.

/**
 * A deposit chain the listing service accepts for {@link listMarket}: the
 * service's `SupportedDepositChains`. It is narrower than
 * {@link ListingDepositChainId}, which other pool reads share:
 * `ListingDepositChainId.HYPER_EVM` (`999`) is not accepted for a listing.
 * Narrow a plain chain id with {@link isListMarketDepositChain}.
 */
export type ListMarketDepositChain =
  | ListingDepositChainId.SOLANA
  | ListingDepositChainId.BSC
  | ListingDepositChainId.ROBINHOOD
  | ListingDepositChainId.ARC
  | ListingDepositChainId.BASE
  | ListingDepositChainId.ARBITRUM_ONE
  | ListingDepositChainId.SONIC;

/** The chain ids the listing service accepts in `additionalChains` (its `AllKnownChains`). */
export const LIST_MARKET_ADDITIONAL_CHAINS = [
  0, 1, 10, 25, 56, 137, 146, 4663, 5042, 8453, 42161, 43114, 59144,
] as const;

/** A chain id the listing service accepts in `additionalChains`. */
export type ListMarketAdditionalChain = (typeof LIST_MARKET_ADDITIONAL_CHAINS)[number];

/** The exchange names the listing service accepts in `cexList` (its `KnowCEXs`). */
export const LIST_MARKET_CEXS = [
  "Binance",
  "Coinbase",
  "Kraken",
  "OKX",
  "Huobi",
  "Bitfinex",
  "Bitstamp",
  "KuCoin",
  "BitMart",
  "Gate.io",
  "Bybit",
  "Gemini",
  "Crypto.com",
  "Bitget",
  "MEXC",
  "Phemex",
] as const;

/** An exchange name the listing service accepts in `cexList`. */
export type ListMarketCex = (typeof LIST_MARKET_CEXS)[number];

/**
 * A pool the listing service created for a newly listed or relisted token —
 * the normalized result of {@link listMarket}.
 *
 * The service both records the token's config and provisions a custodial
 * deposit wallet to seed the pool; this shape carries the config it echoed back
 * plus that wallet. Money/config fields are plain numbers as the service reports
 * them here (unlike the 18-decimal `bigint` scale of the catalog rows), because
 * `listMarket` returns the accepted application, not live pool metrics.
 */
export interface CreatedPool {
  /** Token transfer-tax flag, when reported. */
  isTax?: boolean | null;
  /** Whitelist status, when reported. */
  userWhitelistTax?: boolean | null;
  /** Other supported deposit chains. */
  additionalChains?: number[] | null;
  /** Exchange listings, when reported. */
  cexList?: string[] | null;
  /**
   * The submitted token's contract address on {@link CreatedPool.depositChain}.
   *
   * Typed as `string`, not viem's `Address`: a Solana listing
   * (`depositChain === ListingDepositChainId.SOLANA`) carries a base58 address
   * that is not 0x-prefixed.
   */
  tokenContractAddress: string;
  /**
   * The signed-in wallet that submitted the listing: the address behind the
   * `accessToken`. It is not the token contract's owner; anyone can list a token.
   */
  userAddress: string;
  /** Token display name the service resolved from the contract, e.g. `"Symmio"`. */
  tokenName: string;
  /** Token ticker the service resolved from the contract, e.g. `"SYMM"`. */
  tokenTicker: string;
  /** The token's on-chain decimals the service read from the contract. */
  tokenDecimal: number;
  /** Share of trading fees routed to buy-backs, `0`–`100`, as submitted. */
  buyBackRatio: number;
  /** Maximum leverage the market will allow, as a whole multiplier (`20` = 20x), as submitted. */
  maxLeverage: number;
  /** Chain the token lives on and its listing deposit must be made on. */
  depositChain: ListingDepositChainId;
  /** Where the new market sits in the listing lifecycle — a new listing and a relist both start at {@link ListingMarketStatus.WAITING_FOR_DEPOSIT}. */
  marketStatus: ListingMarketStatus;
  /** The custodial deposit wallet the service generated to seed the pool; `null` when the service did not return one. */
  walletPublicKey: string | null;
  /** The main pool address, or `null` when the service has not assigned one yet. */
  mainPool: string | null;
}
