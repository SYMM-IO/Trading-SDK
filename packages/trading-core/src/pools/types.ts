import type { MarketStatus } from "./types/generated/listing-backend";

/**
 * Fixed-point scale of every money and rate field the listing service returns.
 *
 * The service reports these as decimal **strings** at 18 decimals, regardless of
 * the token's own decimals or the collateral's (`"1000000000000000000"` = `1`).
 * The SDK keeps them as `bigint` at this scale so nothing is lost; format with
 * `formatUnits(value, LISTING_VALUE_DECIMALS)` from `@symmio/utils/decimal` at
 * the display edge.
 *
 * **What the descaled number means differs by field.** For money fields it is a
 * USD amount (`1e18` = `$1`). For rate fields it is **already a percentage**
 * (`1e18` = `1%`), *not* a fraction — do **not** multiply by 100 to render one.
 *
 * Verified against the live service: a pool with `tvl` `177.78` and `reward_24h`
 * `0.0055` annualizes to `1.1295%`, and its `apr_24h` descales to exactly
 * `1.1295`.
 */
export const LISTING_VALUE_DECIMALS = 18;

/**
 * Lifecycle status of a market in the permissionless-listing service.
 *
 * The service — not the chain — owns this state machine. A market becomes
 * tradable only at {@link ListingMarketStatus.LISTED}; before that it has no
 * `symbolId` and no solver market behind it.
 *
 * - `WAITING_FOR_DEPOSIT` — application accepted, the listing deposit has not
 *   landed at the custodial address yet.
 * - `UNDER_REVIEW` — deposit received, awaiting the operator's decision.
 * - `REJECTED` — the operator declined the listing; the deposit is refundable.
 * - `LISTED` — live and tradable; `symbolId` is assigned.
 * - `DELISTED` — was live, has since been withdrawn from trading.
 */
export enum ListingMarketStatus {
  WAITING_FOR_DEPOSIT = "waiting_for_deposit",
  UNDER_REVIEW = "under_review",
  REJECTED = "rejected",
  LISTED = "listed",
  DELISTED = "delisted",
}

/**
 * Why the inventory service has locked a market's pool against new deposits.
 *
 * A lock blocks deposits only: trading, withdrawals, claims and every other
 * flow stay available. It is also orthogonal to {@link ListingMarketStatus}: a
 * `LISTED` market can be locked, and the lock lifts without the lifecycle
 * status moving. The catalogue
 * row carries only the flag ({@link ListingMarket.isLocked}); the reasons are on
 * the detail read ({@link ListingMarketDetail.lockReasons}).
 *
 * - `LIQUIDITY_EXPOSURE` — locked on the service's liquidity-exposure limit.
 * - `LOW_TVL` — the pool's TVL is below the service's threshold.
 * - `PRICE_UNAVAILABLE` — the service has no price for the token.
 * - `SHORT_CIRCUIT` — the service's short-circuit guard tripped.
 * - `MANUAL` — an operator locked the market by hand.
 * - `UNKNOWN` — a reason this SDK release does not recognize. The mapper folds
 *   every unrecognized wire value here rather than throwing, so a newer backend
 *   cannot break the read.
 */
export enum MarketLockReason {
  LIQUIDITY_EXPOSURE = "LIQUIDITY_EXPOSURE",
  LOW_TVL = "LOW_TVL",
  PRICE_UNAVAILABLE = "PRICE_UNAVAILABLE",
  SHORT_CIRCUIT = "SHORT_CIRCUIT",
  MANUAL = "MANUAL",
  UNKNOWN = "UNKNOWN",
}

/**
 * Chains the listing service accepts a listing deposit on.
 *
 * This is the chain the **token** lives on and where its listing collateral was
 * deposited — it is **not** the chain the resulting market trades on. A market
 * whose token is on Solana or BSC still trades on the SYMMIO deployment the
 * listing service is configured for.
 *
 * `SOLANA = 0` is a sentinel the service uses for its one non-EVM chain, not a
 * real chain id: a `ListingMarket` on it carries a base58 `contractAddress`, so
 * never feed one to an EVM address helper without checking `chainId` first.
 */
export enum ListingDepositChainId {
  /** Sentinel for Solana — not an EVM chain id. Addresses are base58. */
  SOLANA = 0,
  BSC = 56,
  BASE = 8453,
  SONIC = 146,
  ARBITRUM_ONE = 42161,
  ROBINHOOD = 4663,
  ARC = 5042,
  HYPER_EVM = 999,
}

/**
 * Chains the listing backend's token-price endpoint accepts, keyed by the
 * vendor's chain **name** — the `chain` input of `getTokenPrice`.
 *
 * This is a different key space from {@link ListingDepositChainId}: that enum
 * is numeric (an EVM chain id, or the `0` sentinel for Solana) and names where
 * a listing deposit lands; this one is a string name the price endpoint
 * understands, and two of its members (`ROBINHOOD`, `ARC`) have no numeric
 * twin at all. Do not cast between the two — pick the member explicitly.
 */
export enum TokenPriceChain {
  BASE = "BASE",
  SOLANA = "SOLANA",
  BSC = "BSC",
  ARBITRUM_ONE = "ARBITRUM_ONE",
  SONIC = "SONIC",
  ROBINHOOD = "ROBINHOOD",
  ARC = "ARC",
}

/**
 * The same metric measured over each trailing window the listing service
 * reports.
 *
 * Every entry is a `bigint` at {@link LISTING_VALUE_DECIMALS}, or `null` when
 * the service has no value for that window — a young market has no 30-day
 * figure, and `null` means *absent*, never zero.
 */
export interface ListingTrailingWindows {
  /** Trailing 1 hour. */
  h1: bigint | null;
  /** Trailing 6 hours. */
  h6: bigint | null;
  /** Trailing 24 hours. */
  h24: bigint | null;
  /** Trailing 30 days. */
  d30: bigint | null;
}

/**
 * A metric the service reports over the trailing windows **and** since listing.
 *
 * Only the two APY series carry a lifetime column; APR does not, which is why
 * `lifetime` lives here rather than on {@link ListingTrailingWindows}.
 */
export interface ListingApyWindows extends ListingTrailingWindows {
  /** Since the market was listed. */
  lifetime: bigint | null;
}

/**
 * One market in the permissionless-listing catalog — a row of the pools list.
 *
 * Money and rate fields are `bigint` at {@link LISTING_VALUE_DECIMALS}; `null`
 * means the service reported no value, which is distinct from zero.
 */
export interface ListingMarket {
  /** Rollout price, kept as a string because services used both plain and scaled units. */
  priceUsd?: string | null;
  /** Legacy headline APY, 18-decimal percentage. */
  apy24h?: bigint | null;
  /** Legacy 30-day APY, 18-decimal percentage. */
  apy30d?: bigint | null;
  /** Lifetime APY, 18-decimal percentage. */
  apyLifetime?: bigint | null;
  /** 30-day rewards in USD at 18 decimals. */
  reward30d?: bigint | null;
  /** Lifetime rewards in USD at 18 decimals. */
  rewardLifetime?: bigint | null;
  /** 24-hour solver revenue in USD at 18 decimals. */
  solverRevenue24h?: bigint | null;
  /** 30-day solver revenue in USD at 18 decimals. */
  solverRevenue30d?: bigint | null;
  /** Lifetime solver revenue in USD at 18 decimals. */
  solverRevenueLifetime?: bigint | null;
  /**
   * The listed token's contract address on {@link ListingMarket.chainId}.
   *
   * Typed as `string`, **not** viem's `Address`: Solana listings
   * (`chainId === ListingDepositChainId.SOLANA`) carry a base58 address that is
   * not 0x-prefixed. This is also the id used to address a single market in the
   * rest of the listing API.
   */
  contractAddress: string;
  /** Chain the token lives on and its listing deposit was made on. */
  chainId: ListingDepositChainId;
  /**
   * The solver market id this listing trades under, or `null` when it has none
   * yet. Assigned when the market reaches {@link ListingMarketStatus.LISTED};
   * everything downstream (prices, notional caps, quotes, subgraph rows) keys
   * off it, so a `null` here means the market is not tradable.
   */
  symbolId: number | null;
  /** Token ticker, e.g. `"SYMM"`. */
  tokenTicker: string;
  /** Token display name, e.g. `"Symmio"`. */
  tokenName: string;
  /** Maximum leverage the market allows, as a whole multiplier (`20` = 20x). */
  maxLeverage: number;
  /** Token market capitalization, in USD. */
  marketCap: bigint | null;
  /** Trailing 24-hour trading volume, in USD. */
  vol24h: bigint | null;
  /** Total value locked in the market's pool, in USD. */
  tvl: bigint | null;
  /** Notional the solver will still take on this market, in USD. */
  liquidity: bigint | null;
  /** Notional currently open on this market, in USD. */
  openInterest: bigint | null;
  /** LP rewards accrued over the trailing 24 hours, in USD. */
  reward24h: bigint | null;
  /** Headline APR: a percentage already (`1e18` = `1%`), not a fraction — render it without multiplying by 100. */
  apr: bigint | null;
  /**
   * APR broken out per trailing window, same units as {@link ListingMarket.apr}.
   * There is no lifetime APR — use {@link ListingMarket.apr} for the headline.
   */
  aprByWindow: ListingTrailingWindows;
  /** APY attributed to TVL growth, per window: a percentage already (`1e18` = `1%`), not a fraction — render it without multiplying by 100. */
  tvlDrivenApy: ListingApyWindows;
  /** APY attributed to token price movement, per window: a percentage already (`1e18` = `1%`), not a fraction — render it without multiplying by 100. */
  priceDrivenApy: ListingApyWindows;
  /** When the market went live, as a Unix timestamp in **seconds**. `null` before it is listed. */
  listingTime: number | null;
  /** Where the market sits in the listing lifecycle. */
  marketStatus: ListingMarketStatus;
  /**
   * Whether the inventory service currently has this market's pool locked
   * against new deposits. Only deposits are blocked; trading, withdrawals and
   * every other flow stay available. Independent of
   * {@link ListingMarket.marketStatus}: a `LISTED` market can be locked. The row
   * carries only the flag; the reasons are on
   * {@link ListingMarketDetail.lockReasons}.
   */
  isLocked: boolean;
}

/** One page of {@link ListingMarket} rows, with the totals needed to paginate. */
export interface ListingMarketPage {
  /** Total rows matching the query across all pages. */
  total: number;
  /** Page size the service applied. */
  limit: number;
  /** Row offset of this page. */
  offset: number;
  /** The rows themselves. */
  items: ListingMarket[];
}

/**
 * A {@link ListingMarket} enriched with the signed-in user's position in it — one
 * row of "Your Pools", the markets that generated a deposit address for the user.
 */
export interface UserListingMarket extends ListingMarket {
  /** The user's current deposit into this pool, in USD (18-dec bigint). `null` when the deposit address exists but nothing has been deposited yet. */
  userDeposit: bigint | null;
  /** The user's share in whole percent (not 18-dec scaled); null when absent or non-finite. */
  userSharePercentage: number | null;
  /** The user's accrued revenue from this pool, in USD (18-dec bigint), or `null` when absent. */
  userRevenue: bigint | null;
}

/** One page of {@link UserListingMarket} rows, with the totals needed to paginate. */
export interface UserListingMarketPage {
  /** Total rows matching the query across all pages. */
  total: number;
  /** Page size the service applied. */
  limit: number;
  /** Row offset of this page. */
  offset: number;
  /** The rows themselves. */
  items: UserListingMarket[];
}

/**
 * The signed-in user's LP position and profit in a single pool — the authed
 * per-token read behind a pool's "your position" panel.
 *
 * Every field is a `bigint` at {@link LISTING_VALUE_DECIMALS} (18), independent
 * of the token's or collateral's own decimals; format with
 * `formatUnits(value, LISTING_VALUE_DECIMALS)` at the display edge. An absent
 * figure is normalized to `0n`, not `null`.
 */
export interface UserPoolProfit {
  /** Legacy service pool snapshot; null when the newer profit endpoint omits it. */
  tvl?: bigint | null;
  /** Legacy 30-day APY snapshot, 18-decimal percent. */
  apy30d?: bigint | null;
  /** Legacy lifetime APY snapshot, 18-decimal percent. */
  apyLifetime?: bigint | null;
  /** Legacy whole-percent buyback setting. */
  buybackRatio?: number | null;
  /** Legacy active LP count. */
  activeLps?: number | null;
  /** Legacy pool age in seconds. */
  age?: number | null;
  /** Legacy long-side size at 18 decimals. */
  longPositionAmount?: bigint | null;
  /** Legacy long-side USD value at 18 decimals. */
  longPositionValue?: bigint | null;
  /** Legacy long-side average entry price at 18 decimals. */
  longPositionAvgOpenPrice?: bigint | null;
  /** Legacy long-side unrealized PnL at 18 decimals. */
  longPositionUpnl?: bigint | null;
  /** Legacy short-side size at 18 decimals. */
  shortPositionAmount?: bigint | null;
  /** Legacy short-side USD value at 18 decimals. */
  shortPositionValue?: bigint | null;
  /** Legacy short-side average entry price at 18 decimals. */
  shortPositionAvgOpenPrice?: bigint | null;
  /** Legacy short-side unrealized PnL at 18 decimals. */
  shortPositionUpnl?: bigint | null;
  /** Pool USDC total reported by older services; null when omitted. */
  totalUsdcInPool?: bigint | null;
  /** Pool token total at 18 decimals; null when omitted. */
  totalTokenInPool?: bigint | null;
  /** LP balance valued in the pool's token units, 18-dec bigint. */
  userBalanceInTokens: bigint;
  /** LP balance valued in USDC, 18-dec bigint USD. */
  userBalanceInUsdc: bigint;
  /**
   * Rewards the user can claim now, 18-dec bigint USD. A claim is rounded down to six decimals and
   * can be refused as too small, so above zero does not always mean claimable: see `claimProfit`.
   */
  claimableReward: bigint;
  /** Rewards already claimed, 18-dec bigint USD. */
  claimedReward: bigint;
  /** Token amount the user deposited, 18-dec bigint. */
  userDepositedTokenAmount: bigint;
  /** The user's LP shares, 18-dec bigint. */
  userLpAmount: bigint;
  /** LP shares queued for withdrawal (the pending-withdrawal amount), 18-dec bigint. */
  pendingWithdrawLpAmount: bigint;
  /**
   * LP shares free to withdraw right now — `userLpAmount − pendingWithdrawLpAmount`,
   * floored at `0n`. This is the ceiling a withdrawal (`withdrawLp`) may request;
   * the shares already counted in {@link UserPoolProfit.pendingWithdrawLpAmount}
   * are spoken for. Derived by the SDK, not a field the service returns. 18-dec
   * bigint.
   */
  availableLpAmount: bigint;
}

/** Where one claim stands. Only `COMPLETED` means the USDC reached the sub-account. */
export enum PoolClaimStatus {
  /** Accepted; the rewards are reserved and the payout is on its way. */
  PROCESSING = "processing",
  /** Paid. */
  COMPLETED = "completed",
  /** Not paid; the rewards are claimable again. */
  FAILED = "failed",
  /** Held for manual review by the service's team. Still running: do not claim again. */
  DELAYED = "delayed",
}

/** Why Claim All leaves a pool out. */
export enum PoolClaimSkipReason {
  /** Claims are paused, for the service or this pool. */
  OPERATION_PAUSED = "operation_paused",
  /** The pool is neither listed nor delisted, so it cannot pay rewards. */
  MARKET_NOT_LISTED = "market_not_listed",
  /** A claim for this pool is already running. */
  CLAIM_IN_PROGRESS = "claim_in_progress",
  /** Nothing to claim. */
  NO_CLAIMABLE_AMOUNT = "no_claimable_amount",
  /** The claimable reward is below the service's claim minimum. */
  CLAIM_BELOW_MINIMUM = "claim_below_minimum",
}

/** Why a pool that Claim All tried to claim was not paid. */
export enum PoolClaimFailureReason {
  /** The service could not reserve the pool's rewards; the pool was left out of the payout. */
  RESERVATION_FAILED = "reservation_failed",
  /** The shared payout failed. */
  PAYOUT_FAILED = "payout_failed",
}

/** Where a Claim All operation stands, across all of its pools. */
export enum PoolClaimAllStatus {
  /** At least one claim has no outcome yet, delayed ones included. */
  PROCESSING = "processing",
  /** The payout succeeded. */
  COMPLETED = "completed",
  /** Some claims were paid and some failed. */
  PARTIAL = "partial",
  /** Nothing was paid. */
  FAILED = "failed",
  /** No pool was eligible, so nothing was tried. */
  SKIPPED = "skipped",
}

/** The result of one pool in a Claim All operation: a {@link PoolClaimStatus}, or skipped. */
export enum PoolClaimAllItemStatus {
  PROCESSING = "processing",
  COMPLETED = "completed",
  FAILED = "failed",
  /** Held for manual review; the operation stays `processing`. */
  DELAYED = "delayed",
  /** Not eligible; see the item's `reason`. */
  SKIPPED = "skipped",
}

/**
 * The receipt returned by `claimProfit` — an **accepted** claim, not a paid one.
 *
 * The service reserves the rewards and pays later. Follow the claim by its
 * `claimRequestId` with `getPoolClaim` until its status is `completed` or `failed`.
 */
export interface PoolClaimResult {
  /** `processing` for every accepted claim. */
  status: PoolClaimStatus;
  /** The claimed USDC before the fee, rounded down to six decimals, 18-dec bigint USD. */
  amountClaimed: bigint;
  /** Fee kept from the payout, 18-dec bigint USD; `null` when the service does not report one. */
  fee: bigint | null;
  /** USDC the sub-account receives on success, 18-dec bigint USD; `null` when the service does not report it. */
  netAmount: bigint | null;
  /** Claim id — pass it to `getPoolClaim` to follow or restore the claim. */
  claimRequestId: string;
  /** Always `null` when a claim is accepted: there is no payout transaction yet. */
  transactionHash: string | null;
}

/** One position in a {@link PoolClaimSummary}: a pool the user holds or held LP shares in. */
export interface PoolClaimSummaryItem {
  /** Service wallet identity, one per user and pool. */
  walletId: string;
  /** Service market identity. */
  marketId: string;
  /** The pool's token contract address. A token can have a pool on more than one chain; match on `depositChain` too. */
  tokenContractAddress: string;
  /** The pool's ticker. */
  tokenTicker: string;
  /** The chain the pool's liquidity is deposited on. */
  depositChain: ListingDepositChainId;
  /** The running claim, otherwise the latest one, or `null` when there never was one. */
  claimRequestId: string | null;
  /** The Claim All operation that claim belongs to, or `null` for a single claim. */
  operationId: string | null;
  /** Status of the claim in `claimRequestId`. */
  claimStatus: PoolClaimStatus | null;
  /** Reward not paid out yet, the reserved part included, 18-dec bigint USD. */
  outstandingReward: bigint;
  /** Part of the reward held by a running claim, 18-dec bigint USD. */
  reservedReward: bigint;
  /** Reward free to claim, rounded down to USDC's 6 decimals, 18-dec bigint USD. */
  claimableReward: bigint;
  /** Whether Claim All would include this pool now. */
  eligible: boolean;
  /** Why it would not, or `null` when `eligible`. */
  reason: PoolClaimSkipReason | null;
  /** This pool's share of the single Claim All fee, 18-dec bigint USD. */
  fee: bigint;
  /** What this pool adds to the payout after its share of the fee, 18-dec bigint USD. */
  netAmount: bigint;
}

/**
 * What the signed-in user can claim, from `getClaimSummary`: totals across **every** pool
 * and one page of positions.
 */
export interface PoolClaimSummary {
  /** The user's most recent Claim All operation, running or finished; `null` when there is none. */
  latestOperationId: string | null;
  /** Smallest gross claim the service accepts per pool, 18-dec bigint USD. */
  minimumClaimUsdc: bigint;
  /** Current fee per payout, charged once for a Claim All, 18-dec bigint USD. Send it as `expectedFee`. */
  claimFeeUsdc: bigint;
  /** Reward not paid out yet, the reserved part included, 18-dec bigint USD. */
  totalOutstandingReward: bigint;
  /** Reward held by running claims, 18-dec bigint USD. */
  totalReservedReward: bigint;
  /** Reward free to claim, pools that are not eligible included, 18-dec bigint USD. */
  totalClaimableReward: bigint;
  /** What Claim All would claim now, before the fee, 18-dec bigint USD. */
  totalEligibleReward: bigint;
  /** The fee Claim All would charge now, 18-dec bigint USD. */
  totalFee: bigint;
  /** What Claim All would pay now, after the fee, 18-dec bigint USD. */
  totalNetAmount: bigint;
  /** Total positions across all pages — what a pager divides. */
  count: number;
  /** One page of positions, ordered by market. */
  items: PoolClaimSummaryItem[];
}

/** The result of one pool in a {@link PoolClaimAllOperation}. */
export interface PoolClaimAllItem {
  /** Service wallet identity, one per user and pool. */
  walletId: string;
  /** Service market identity. */
  marketId: string;
  /** The pool's token contract address. A token can have a pool on more than one chain; match on `depositChain` too. */
  tokenContractAddress: string;
  /** The pool's ticker. */
  tokenTicker: string;
  /** The chain the pool's liquidity is deposited on. */
  depositChain: ListingDepositChainId;
  /** The pool's claim, or `null` when it was skipped or never reserved. */
  claimRequestId: string | null;
  /** This pool's result. */
  status: PoolClaimAllItemStatus;
  /** Why the pool was skipped or failed, `null` otherwise. */
  reason: PoolClaimSkipReason | PoolClaimFailureReason | null;
  /** USDC claimed before the fee, 18-dec bigint USD. */
  amount: bigint;
  /** This pool's share of the fee, `0n` on failure, 18-dec bigint USD. */
  fee: bigint;
  /** What this pool adds to the payout after its share of the fee, 18-dec bigint USD. */
  netAmount: bigint;
  /** Hash of the payout transaction, or `null` when there is none yet. */
  transactionHash: string | null;
  /** The service's error code for a failed pool, when it sent one. */
  errorCode: number | null;
  /** The service's error text for a failed pool, when it sent one. */
  errorMessage: string | null;
}

/**
 * One Claim All: a single payout for every eligible pool, from `claimAllProfits` and
 * `getClaimAllOperation`. The status, totals and counters cover all pools; `items` is one
 * page of them.
 */
export interface PoolClaimAllOperation {
  /** The operation's id. */
  operationId: string;
  /** The claim that owns the shared payout, or `null` when there is no shared payout to follow. */
  payoutClaimId: string | null;
  /** Overall status; only `completed` means every accepted pool was paid. */
  status: PoolClaimAllStatus;
  /** Hash of the shared payout transaction, or `null` until it is final. */
  transactionHash: string | null;
  /** The sub-account that receives the USDC. */
  accountAddress: string;
  /** The fee confirmed for this operation, 18-dec bigint USD. */
  claimFeeUsdc: bigint;
  /** Fee charged, `0n` when nothing was paid, 18-dec bigint USD. */
  totalFee: bigint;
  /** Net payout accepted or completed, 18-dec bigint USD. */
  totalNetAmount: bigint;
  /** Pools without an outcome yet, delayed ones included. */
  processing: number;
  /** Pools paid. */
  succeeded: number;
  /** Pools that failed. */
  failed: number;
  /** Pools that were not eligible. */
  skipped: number;
  /** Total pools across all pages — what a pager divides. */
  count: number;
  /** When the operation was created, Unix **seconds**. */
  time: number;
  /** One page of pool results, ordered by market. */
  items: PoolClaimAllItem[];
}

/**
 * One pool-reward claim, from the user's claim history (`getClaimHistory`) or
 * `getPoolClaim`. Running and failed claims are included; check `status`.
 *
 * `walletId` and `marketId` are the service's internal ids. Use them to match rows, not to show them.
 */
export interface PoolClaim {
  /** Service wallet identity, retained for history correlation. */
  walletId?: string;
  /** Service market identity, retained for history correlation. */
  marketId?: string;
  /** Claim id — reference it to look the claim up in the service. */
  claimRequestId: string;
  /** Sub-account address the claim pays to. */
  accountAddress: string;
  /** Where the claim stands. A row is not a paid claim until this is `completed`. */
  status: PoolClaimStatus;
  /** USDC claimed before the fee, 18-dec bigint USD. */
  amount: bigint;
  /** Fee kept from the payout, `0n` on failure, 18-dec bigint USD; `null` when the service does not report one. */
  fee: bigint | null;
  /** USDC paid after the fee, `0n` on failure, 18-dec bigint USD; `null` when the service does not report it. */
  netAmount: bigint | null;
  /** On-chain hash of the claim transfer, or `null` until the payout is final. */
  transactionHash: string | null;
  /** When the claim was created, Unix **seconds**. */
  time: number;
}

/** One page of {@link PoolClaim} rows — the signed-in user's claim history. */
export interface PoolClaimHistoryPage {
  /** Total claims matching the query across all pages — what a pager divides. */
  count: number;
  /** The claims themselves, newest first. */
  items: PoolClaim[];
}

/**
 * The receipt returned by `cancelWithdraw` — the outcome of cancelling a queued
 * LP withdrawal.
 */
export interface PoolCancelWithdrawResult {
  /** The affected withdrawal's transaction id, echoed by the service. */
  transactionId: string;
  /**
   * The withdrawal's resulting status, e.g. `"canceled"`. Carried through as the
   * service's raw string — its enum (`canceled` | `pending` | `transferred` | …)
   * is a superset of {@link PoolTransactionStatus}, so it is not narrowed to it.
   */
  status: string;
}

/**
 * The receipt returned by `refundMarket` — an **accepted** refund request, not a
 * paid one.
 *
 * The service queues the refund and sends the payment later. Read the outcome
 * from the wallet's deposit history (rows move `rejected` → `refunding` →
 * `refund`, or back to `rejected` when the payment fails) or from the listing
 * notifications `refund_completed`, `refund_failed` and `refund_manual_review`,
 * which carry this `refundId`.
 */
export interface PoolRefundResult {
  /** Id of the accepted refund request; the refund notifications echo it as `refundId`. */
  refundId: string;
}

/**
 * The signed-in user's **retry allowance** for one rejected market
 * (`getRetryListingInfo`) — how many listing retries remain and the cooldown
 * before the next.
 */
export interface RetryListingInfo {
  /** Maximum retries allowed per market. */
  retryLimit: number;
  /** Retries the user has left for this market. */
  remainingRetries: number;
  /** Seconds until the next retry is allowed, or `null` when no cooldown is in effect. */
  remainingCooldownSeconds: number | null;
}

/**
 * The result of `retryListing` — the retry allowance left after re-submitting a
 * rejected market.
 */
export interface RetryListingResult {
  /** Maximum retries allowed per market. */
  retryLimit: number;
  /** Retries left after this one. */
  remainingRetries: number;
  /** Seconds before the next retry is allowed. */
  cooldownSeconds: number;
}

/**
 * The signed-in user's deposit wallet for one market — the get-or-create result
 * of the authed `/v2/market/deposit-address` endpoint. This is the address the
 * user sends funds to in order to deposit into the market's pool.
 */
export interface MarketDepositAddress {
  /** The market's token contract address (EVM 0x… or Solana base58). */
  tokenContractAddress: string;
  /** The signed-in user this deposit wallet belongs to. */
  userAddress: string;
  /** The market's deposit chain. */
  depositChain: ListingDepositChainId;
  /** The deposit address — where the user sends funds to deposit into this market. `null` when the service returned none. */
  depositAddress: string | null;
  /** The token's on-chain decimals. */
  tokenDecimal: number;
  /** The market's listing lifecycle status. */
  marketStatus: ListingMarketStatus;
}

/**
 * A pre-listing price **estimate** for one token — the normalized result of
 * the authed `/v2/market/token-price` endpoint, which asks the Price Service
 * for a token that is not (yet) listed.
 *
 * The backend caches the figure for about five minutes and rate-limits the
 * endpoint, so treat `price` as a display estimate, never as a mark or trade
 * price: render it with a `~`, and do not poll for a fresher one.
 */
export interface TokenPrice {
  /** USD per token, as the service reports it — a plain float, always `> 0`. */
  price: number;
}

/**
 * The listing-pipeline status of a single market — the normalized result of
 * `getListingStatus`, keyed by the market's token address and deposit chain.
 *
 * `marketStatus` is the overall lifecycle status (the same machine as
 * {@link ListingMarketStatus}); the remaining fields describe where the listing
 * is in the backend's step pipeline and whether the current step is retrying or
 * has errored.
 */
export interface ListingStatus {
  /** Overall lifecycle status of the market, mapped from the service's `market_status`. */
  marketStatus: ListingMarketStatus;
  /** The step the listing pipeline is currently on, or `null` when it is not in a step. */
  currentStep: string | null;
  /** The ordered pipeline steps the listing moves through. */
  steps: string[];
  /** Error code reported for the current step, or `null` when there is no error. */
  errorCode: number | null;
  /** Human-readable detail for the current step's error, or `null`. */
  errorDetail: string | null;
  /** How many times the current step has been retried. */
  retryCount: number;
  /** The maximum retries allowed for the current step. */
  retryLimit: number;
}

/**
 * The protocol's global new-market listing cap for the current rolling weekly
 * window — how many pools may still be listed across the protocol before the
 * window resets.
 */
export interface WeeklyListingLimit {
  /** Total new-market listings allowed per rolling weekly window. */
  limit: number;
  /** Listings still available in the current window — `0` means no more pools can be listed until reset. */
  remaining: number;
  /** When the window resets, as the Unix timestamp the service returns (`reset_at`). */
  resetAt: number;
}

/**
 * Server-side sort keys accepted by `getListingMarkets`.
 *
 * Mirrors the service's `sort_by` enum verbatim — snake_case, not the SDK's
 * camelCase field names — because the value is a wire literal, and translating
 * it would break silently the moment the service adds a key.
 *
 * Note the two bare keys: `tvl_driven_apy` and `price_driven_apy` have no
 * matching bare response field. They sort by the **lifetime** column
 * (`tvl_driven_apy_lifetime` / `price_driven_apy_lifetime`).
 */
export type ListingMarketSortField =
  | "liquidity"
  | "tvl"
  | "market_cap"
  | "vol24h"
  | "open_interest"
  | "apr_1h"
  | "apr_6h"
  | "apr_24h"
  | "apr_30d"
  | "reward_24h"
  | "apr"
  | "tvl_driven_apy_1h"
  | "tvl_driven_apy_6h"
  | "tvl_driven_apy_24h"
  | "tvl_driven_apy_30d"
  | "tvl_driven_apy"
  | "price_driven_apy_1h"
  | "price_driven_apy_6h"
  | "price_driven_apy_24h"
  | "price_driven_apy_30d"
  | "price_driven_apy"
  | "listing_time";

/** Sort direction. */
export type ListingSortDirection = "asc" | "desc";

/**
 * An inclusive `[min, max]` bound on one of the service's value fields. Either
 * end may be omitted for a one-sided bound.
 *
 * Bounds use the **same 18-decimal scale as the response**
 * ({@link LISTING_VALUE_DECIMALS}), not the human-readable figure. Filtering for
 * "market cap of at least one million USD" is
 * `{ min: parseUnits("1000000", LISTING_VALUE_DECIMALS) }`, not `{ min: 1_000_000 }`
 * — the latter is a bound of `0.000000000001` USD and silently matches nothing
 * useful. Verified against the live service.
 */
export interface ListingValueRange {
  /** Inclusive lower bound at 18 decimals (`__ge` on the wire). */
  min?: bigint;
  /** Inclusive upper bound at 18 decimals (`__le` on the wire). */
  max?: bigint;
}

/**
 * An inclusive `[min, max]` bound on a timestamp field, in Unix **seconds**
 * (not milliseconds, and not 18-decimal scaled).
 */
export interface ListingTimeRange {
  /** Inclusive lower bound, Unix seconds (`__ge` on the wire). */
  min?: number;
  /** Inclusive upper bound, Unix seconds (`__le` on the wire). */
  max?: number;
}

/**
 * Range filters `getListingMarkets` accepts. Every key is optional; omitted keys
 * are not sent.
 *
 * All {@link ListingValueRange} bounds are at {@link LISTING_VALUE_DECIMALS};
 * `listingTime` is the one exception and takes Unix seconds.
 */
export interface ListingMarketFilters {
  /** Token market capitalization, USD. */
  marketCap?: ListingValueRange;
  /** Trailing 24-hour volume, USD. */
  vol24h?: ListingValueRange;
  /** Total value locked, USD. */
  tvl?: ListingValueRange;
  /** Available notional, USD. */
  liquidity?: ListingValueRange;
  /** Open notional, USD. */
  openInterest?: ListingValueRange;
  /** Trailing 24-hour LP rewards, USD. */
  reward24h?: ListingValueRange;
  /** Headline APR bounds, at the field's own scale (`1e18` = `1%`). */
  apr?: ListingValueRange;
  /** APR over the trailing hour. */
  apr1h?: ListingValueRange;
  /** APR over the trailing 6 hours. */
  apr6h?: ListingValueRange;
  /** APR over the trailing 24 hours. */
  apr24h?: ListingValueRange;
  /** APR over the trailing 30 days. */
  apr30d?: ListingValueRange;
  /** TVL-driven APY over the trailing hour. */
  tvlDrivenApy1h?: ListingValueRange;
  /** TVL-driven APY over the trailing 6 hours. */
  tvlDrivenApy6h?: ListingValueRange;
  /** TVL-driven APY over the trailing 24 hours. */
  tvlDrivenApy24h?: ListingValueRange;
  /** TVL-driven APY over the trailing 30 days. */
  tvlDrivenApy30d?: ListingValueRange;
  /** TVL-driven APY over the market's lifetime. */
  tvlDrivenApy?: ListingValueRange;
  /** Price-driven APY over the trailing hour. */
  priceDrivenApy1h?: ListingValueRange;
  /** Price-driven APY over the trailing 6 hours. */
  priceDrivenApy6h?: ListingValueRange;
  /** Price-driven APY over the trailing 24 hours. */
  priceDrivenApy24h?: ListingValueRange;
  /** Price-driven APY over the trailing 30 days. */
  priceDrivenApy30d?: ListingValueRange;
  /** Price-driven APY over the market's lifetime. */
  priceDrivenApy?: ListingValueRange;
  /** Listing timestamp bounds, Unix seconds. */
  listingTime?: ListingTimeRange;
}

/**
 * Which side of the pool's book a {@link PoolPosition} row describes.
 *
 * The pool's inventory is reported as two aggregates, not a list of individual
 * trades — the detail read gives one long total and one short total.
 */
export enum PoolPositionSide {
  LONG = "long",
  SHORT = "short",
}

/**
 * One side of a pool's aggregate position book.
 *
 * Every figure is a `bigint` at {@link LISTING_VALUE_DECIMALS}. `upnl` is signed
 * — a losing side reports a negative value — and is the only field here that
 * routinely is.
 */
export interface PoolPosition {
  /** Which side this row aggregates. */
  side: PoolPositionSide;
  /** Total size held on this side, in the pool token's units. */
  size: bigint;
  /** Notional value of the side, in USD. */
  value: bigint;
  /** Size-weighted average open price of the side, in USD. */
  avgOpenPrice: bigint;
  /** Unrealized PnL of the side, in USD. Signed. */
  upnl: bigint;
}

/**
 * A pool's public detail — the aggregate stats and inventory position behind a
 * pool page.
 *
 * Money and rate fields are `bigint` at {@link LISTING_VALUE_DECIMALS}; recall
 * that a descaled *rate* is already a percentage (`1e18` = `1%`) while a
 * descaled *money* field is USD (`1e18` = `$1`). `null` means the backend
 * reported no value, which is not zero.
 *
 * A **delisted** pool is a documented special case: the backend returns cached
 * remaining token and USDC balances with `tvl` fixed at zero.
 */
export interface ListingMarketDetail {
  /** Token amount reported by the backend, retaining missing versus zero. */
  reportedTotalTokenInPool?: bigint | null;
  /** Collateral amount reported by the backend, retaining missing versus zero. */
  reportedTotalUsdcInPool?: bigint | null;
  /** Maintenance amount reported by the backend, retaining missing versus zero. */
  reportedMaintenanceFees?: bigint | null;
  /** Legacy lifetime reward in plain USD; used only after current reward fields. */
  legacyLifetimeReward?: string | null;
  /** Whether the token has transfer tax; null when not reported. */
  isTax?: boolean | null;
  /** Whether the listing wallet is tax-whitelisted. */
  userWhitelistTax?: boolean | null;
  /** Other chains where the token is listed. */
  additionalChains?: number[] | null;
  /** Primary pool identifier when supplied. */
  mainPool?: string | null;
  /** Centralized exchange listings. */
  cexList?: string[] | null;
  /** The pool's token contract address — its id in the listing API. */
  tokenContractAddress: string;
  /** Chain the token lives on and its listing deposit was made on. */
  depositChain: ListingDepositChainId;
  /** Token display name. */
  tokenName: string;
  /** Token ticker, or `null` when the backend has none. */
  tokenTicker: string | null;
  /** Token decimals. */
  tokenDecimal: number;
  /** Solver market id, or `null` when the pool is not tradable yet. */
  symbolId: number | null;
  /** Where the pool sits in the listing lifecycle. */
  marketStatus: ListingMarketStatus;
  /**
   * Whether the inventory service currently has this pool locked against new
   * deposits. Only deposits are blocked; trading, withdrawals and every other
   * flow stay available. Independent of {@link ListingMarketDetail.marketStatus}.
   * `false` when the backend reports no lock state, as it does for a delisted
   * pool.
   */
  isLocked: boolean;
  /**
   * Why the pool is locked, one entry per active reason; empty when it is not
   * locked. A reason this SDK release does not recognize arrives as
   * {@link MarketLockReason.UNKNOWN}.
   */
  lockReasons: MarketLockReason[];
  /**
   * Why the pool was delisted, as free text written by an operator — not a code,
   * so wording varies between pools with the same cause. `null` when the backend
   * has no reason. It can be set before {@link ListingMarketDetail.marketStatus}
   * becomes `DELISTED`, while a delisting is in progress, so check the status
   * before presenting the pool as delisted.
   */
  delistReason: string | null;
  /** Maximum leverage the market allows, as a whole multiplier. */
  maxLeverage: number;
  /** Share of revenue routed to token buybacks, as a percentage (`50` = 50%). */
  buybackRatio: number;
  /** When the market went live, as a Unix timestamp in **seconds**. */
  listingTime: number | null;
  /** Pool age in **seconds**, or `null` before listing. */
  age: number | null;
  /** Number of distinct LPs in the pool. */
  activeLps: number;
  /** Total value locked in the pool, USD. `0` for a delisted pool by design. */
  tvl: bigint | null;
  /** Collateral held by the pool, USD. */
  totalUsdcInPool: bigint;
  /** Pool token held by the pool, in the token's own units. */
  totalTokenInPool: bigint;
  /** Accrued maintenance fees, USD. */
  maintenanceFees: bigint;
  /** LP rewards per window, USD. */
  rewards: ListingApyWindows;
  /** Solver revenue per window, USD. */
  solverRevenue: ListingApyWindows;
  /** Headline APY per window, as a percentage. */
  apy: ListingApyWindows;
  /** APY attributed to TVL growth, per window, as a percentage. */
  tvlDrivenApy: ListingApyWindows;
  /** APY attributed to token price movement, per window, as a percentage. */
  priceDrivenApy: ListingApyWindows;
  /** The pool's aggregate long side, or `null` when the backend reported none. */
  longPosition: PoolPosition | null;
  /** The pool's aggregate short side, or `null` when the backend reported none. */
  shortPosition: PoolPosition | null;
}

/** Whether a pool transaction is money going in or coming out. */
export enum PoolTransactionType {
  DEPOSIT = "deposit",
  WITHDRAW = "withdraw",
}

/**
 * Where a pool transaction sits in its lifecycle, as the backend reports it to
 * users.
 *
 * A deposit on a rejected market moves `REJECTED` → `REFUNDING` (a refund was
 * accepted and its payment is in flight) → `REFUND` (paid). When the payment
 * fails it returns to `REJECTED`.
 */
export enum PoolTransactionStatus {
  PENDING = "pending",
  SUCCESS = "success",
  REJECTED = "rejected",
  /** A refund was accepted for this rejected deposit and its payment is in flight. */
  REFUNDING = "refunding",
  REFUND = "refund",
  CANCELED = "canceled",
}

/**
 * One deposit or withdrawal against a pool.
 *
 * Each row names its own pool (`tokenAddress`, `chainId`), so a page read across
 * every pool stays attributable row by row. `amount`, `usdcAmount` and
 * `tokenAmount` are `bigint` at {@link LISTING_VALUE_DECIMALS}. The refund fields
 * are populated only for a refunded row.
 */
export interface PoolTransaction {
  /** Whether Listing has recorded LP shares for this deposit. Null for withdrawals; older responses may omit it. */
  depositFinalized?: boolean | null;
  /** Backend id for the transaction. */
  transactionId: string;
  /** The pool's token contract address (EVM `0x…` or Solana base58) — the pool this row belongs to. */
  tokenAddress: string;
  /** The chain the pool's token lives on — not the chain the market trades on. */
  chainId: ListingDepositChainId;
  /** The wallet that made it. */
  walletAddress: string;
  /** Amount moved, in the transaction's own denomination. */
  amount: bigint;
  /** Collateral value moved, USD. */
  usdcAmount: bigint;
  /** Token amount moved, in the pool token's units. */
  tokenAmount: bigint;
  /** On-chain transaction hash or Solana signature, when known. */
  transactionHash: string | null;
  /** Address a refund was sent to, or `null` when this is not a refund. */
  refundAddress: string | null;
  /** Hash of the refund transaction, or `null` when this is not a refund. */
  refundTransactionHash: string | null;
  /** When the refund completed, Unix **seconds**; `null` when not a refund. */
  refundTime: number | null;
  /** Deposit or withdrawal. */
  type: PoolTransactionType;
  /** Lifecycle status. */
  status: PoolTransactionStatus;
  /** When the transaction happened, Unix **seconds**. */
  time: number;
}

/** One page of {@link PoolTransaction} rows — one pool's, or every pool's when the read is not narrowed to a token. */
export interface PoolTransactionPage {
  /**
   * The token address the page was narrowed to, echoed by the backend in its canonical form, or `null` when the page
   * spans every pool. Each row carries its own `tokenAddress` either way.
   */
  marketAddress: string | null;
  /** Total rows matching the query across all pages — what a pager divides, not `items.length`. */
  count: number;
  /** The rows themselves, newest first. */
  items: PoolTransaction[];
}

/**
 * One row of the signed-in user's transaction history (`getUserTransactions`) —
 * a deposit or withdrawal they made, on any pool.
 *
 * Unlike {@link PoolTransaction} (public, every LP), this is authed and scoped to
 * one user, every pool — and each row carries the token's display metadata
 * (`tokenName`, `tokenTicker`, `tokenDecimals`), not just its identity
 * (`tokenAddress`, `chainId`).
 */
export interface UserTransaction {
  /** Whether Listing has recorded LP shares for this deposit. Null for withdrawals; older responses may omit it. */
  depositFinalized?: boolean | null;
  /** Token payout when reported; absence is not a zero payout. */
  tokenAmount?: bigint | null;
  /** USDC payout when reported; absence is not a zero payout. */
  usdcAmount?: bigint | null;
  /** Hash of a separate refund leg, when reported. */
  refundTransactionHash?: string | null;
  /** Backend id for the transaction. */
  transactionId: string;
  /** Deposit or withdrawal. */
  type: PoolTransactionType;
  /** Lifecycle status. */
  status: PoolTransactionStatus;
  /** Amount moved, 18-dec bigint (a 1e18-scaled figure, like every listing value). */
  amount: bigint;
  /** The token's own decimals, as reported by the service — metadata, not the `amount` scale. */
  tokenDecimals: number;
  /** The pool's token contract address (EVM `0x…` or Solana base58). */
  tokenAddress: string;
  /** The token's name. */
  tokenName: string;
  /** The token's ticker. */
  tokenTicker: string;
  /** The chain the transaction's token lives on. */
  chainId: ListingDepositChainId;
  /** The temporary deposit wallet involved, or `null` when the service omits it. */
  wallet: string | null;
  /** Address a refund was sent to, or `null` when this is not a refund. */
  refundAddress: string | null;
  /** On-chain transaction hash or Solana signature, when known. */
  transactionHash: string | null;
  /** When the transaction happened, Unix **seconds**; `null` when the service omits it. */
  time: number | null;
}

/** One page of {@link UserTransaction} rows — the signed-in user's transaction history. */
export interface UserTransactionPage {
  /** Total rows matching the query across all pages — what a pager divides. */
  count: number;
  /** The rows themselves, newest first. */
  items: UserTransaction[];
}

/**
 * The generated `MarketStatus` enum and {@link ListingMarketStatus} carry the
 * same string values; this alias documents that the cast in the mapper is
 * value-preserving rather than a widening.
 *
 * @internal
 */
export type GeneratedMarketStatus = MarketStatus;

/**
 * One deposit chain a new listing may use, from the listing service's public
 * config ({@link ListingConfig.supportedDepositChains}).
 */
export interface ListingDepositChain {
  /** Numeric chain id to send with market/deposit requests. */
  chainId: ListingDepositChainId;
  /** Human-readable chain name, e.g. "HyperEVM". */
  chainName: string;
  /** USD quote token for this chain; absent when an older backend omits it. */
  usdToken?: {
    /** EVM contract or case-sensitive Solana mint address, preserved verbatim. */
    address: string;
    /** Native token precision, not the listing amounts' LISTING_VALUE_DECIMALS (18) scale. */
    decimals: number;
  };
}

/**
 * The client mutation limits the listing service enforces, from its public
 * config ({@link ListingConfig.rateLimits}).
 */
export interface ListingRateLimits {
  /** Max successful market-config updates per user+market in a rolling 24h window; null when unknown. */
  marketConfigUpdatesPerDay: number | null;
  /** Max successful profit claims per user+market in a rolling 24h window; null when unknown. */
  profitClaimsPerDay: number | null;
  /** Max Claim All operations per user in a rolling 24h window; null when the service does not offer Claim All or does not say. */
  claimAllPerDay: number | null;
}

/**
 * The listing service's public client configuration — the deposit guidance,
 * listing fee, supported deposit chains, rate limits, and protocol reward share
 * a create-listing flow needs.
 *
 * The USDC figures are `bigint` at {@link LISTING_VALUE_DECIMALS} (18),
 * independent of the collateral token's own decimals; format them with
 * `formatUnits(value, LISTING_VALUE_DECIMALS)` at the display edge.
 */
export interface ListingConfig {
  /** Actual server limit, retaining absence separately from the legacy zero default. */
  reportedMarketConfigUpdatesPerDay?: number | null;
  /** Actual server claim limit, retaining absence separately from zero. */
  reportedProfitClaimsPerDay?: number | null;
  /** Reported whole-percent revenue share, or null when unknown. */
  reportedProtocolRewardSharePercent?: number | null;
  /** Recommended deposit, or null when not reported (supports legacy config responses). */
  recommendedDepositUsdc?: bigint | null;
  /** Initial/deposit floor, distinct from the legacy universal top-up floor. */
  minimumDepositUsdc?: bigint | null;
  /** Older services' separate universal floor; null on the current schema. */
  legacyUniversalDepositFloorUsdc?: bigint | null;
  /** Fee without an invented zero when the service omitted it. */
  reportedListingFeeUsdc?: bigint | null;
  /** Inclusive accepted leverage range; null when missing or invalid. */
  maxLeverageBounds?: { minimum: number; maximum: number } | null;
  /**
   * Inclusive minimum for one profit claim (one `claimProfit` call), USD at
   * {@link LISTING_VALUE_DECIMALS} (18) as a bigint: the service rejects a
   * smaller claim amount. `null` when the service does not report it or the
   * value is not a decimal string (a JSON number, for example); any other
   * value (including `"0"`) is reported as sent. The SDK never invents a default here — choose your own fallback; the
   * service stays the final check.
   */
  minimumClaimUsdc?: bigint | null;
  /**
   * Fee per successful payout, charged once for a Claim All, USD at
   * {@link LISTING_VALUE_DECIMALS} (18) as a bigint. `null` when the service does not
   * report one (it predates claim fees) or the value is malformed; `0n` means claims are
   * free. Send it as `expectedFee` after the user confirmed it.
   */
  claimFeeUsdc?: bigint | null;
  /** Recommended initial USDC deposit to start a listing, USD at LISTING_VALUE_DECIMALS (18) as a bigint. */
  recommendedInitialDepositUsdc: bigint;
  /** Minimum accepted initial USDC deposit after slippage, USD 18-dec bigint. */
  minimumInitialDepositUsdc: bigint;
  /** Listing fee in USDC, USD 18-dec bigint. */
  listingFeeUsdc: bigint;
  /** Deposit chains new markets may use — the source of truth for a chain picker. */
  supportedDepositChains: ListingDepositChain[];
  /** Rolling-24h client mutation limits. */
  rateLimits: ListingRateLimits;
  /** Whole-percent of market revenue to the protocol before buyback/LP. */
  protocolRewardSharePercent: number;
}

/**
 * One quote in a pool's book, decoded from the analytics subgraph.
 *
 * A pool's book is **every trader's** quotes on that market, not one account's —
 * `partyA` differs from row to row. Amounts and prices are `bigint` at 18
 * decimals (the protocol's own scale, not the listing backend's), and `null`
 * means the subgraph had no value for that field.
 */
export interface PoolQuote {
  /** Subgraph row id (`{quoteId}-{source}`); stable, use as a table key. */
  id: string;
  /** Original submission timestamp in seconds, when indexed. */
  timestampSendQuote?: number | null;
  /** Opening fill timestamp in seconds, when indexed. */
  timestampOpenPosition?: number | null;
  /** Owner wallet of the subaccount, when indexed. */
  ownerAddress?: string | null;
  /** closedPrice: raw 18-decimal protocol value, null when not indexed. */
  closedPrice?: bigint | null;
  /** marketPrice: raw 18-decimal protocol value, null when not indexed. */
  marketPrice?: bigint | null;
  /** Open-fee rate at 18 decimals (1e18 = 100%), not a charged amount. Null when not indexed. */
  tradingFee?: bigint | null;
  /** Close-fee rate at 18 decimals (1e18 = 100%), not a charged amount. Null when not indexed. */
  closeFee?: bigint | null;
  /** leverage: raw 18-decimal protocol value, null when not indexed. */
  leverage?: bigint | null;
  /** initialCva: raw 18-decimal protocol value, null when not indexed. */
  initialCva?: bigint | null;
  /** initialPartyAmm: raw 18-decimal protocol value, null when not indexed. */
  initialPartyAmm?: bigint | null;
  /** initialLf: raw 18-decimal protocol value, null when not indexed. */
  initialLf?: bigint | null;
  /** userPaidFunding: raw 18-decimal protocol value, null when not indexed. */
  userPaidFunding?: bigint | null;
  /** userReceivedFunding: raw 18-decimal protocol value, null when not indexed. */
  userReceivedFunding?: bigint | null;
  /** Protocol quote id. */
  quoteId: bigint;
  /** Raw `QuoteStatus` ordinal as the subgraph reports it. */
  quoteStatus: number | null;
  /** Raw `PositionType` ordinal — `0` long, `1` short. */
  positionType: number | null;
  /** Raw `OrderType` ordinal of the open — `0` limit, `1` market. */
  orderTypeOpen: number | null;
  /** Market ticker, when the subgraph carries one. */
  symbol: string | null;
  /** Solver market id. */
  symbolId: number | null;
  /** The account that opened the quote. */
  partyA: string;
  /** The solver that took the other side. */
  partyB: string | null;
  /** Quote size. */
  quantity: bigint | null;
  /** How much of {@link PoolQuote.quantity} has been closed. */
  closedAmount: bigint | null;
  /** Size of an in-flight close request. */
  quantityToClose: bigint | null;
  /** Price the quote actually opened at. */
  openedPrice: bigint | null;
  /** Price the opener asked for. */
  requestedOpenPrice: bigint | null;
  /** Size-weighted average of the closes so far. */
  averageClosedPrice: bigint | null;
  /** Price of an in-flight close request. */
  closePrice: bigint | null;
  /** Open price before any modification. */
  initialOpenedPrice: bigint | null;
  /** Size liquidated, when the quote was liquidated. */
  liquidateAmount: bigint | null;
  /** Price the liquidation executed at. */
  liquidatePrice: bigint | null;
  /** Block timestamp of the quote's last update, Unix **seconds**. */
  timestamp: number;
  /** Block the quote was last updated in. */
  blockNumber: bigint;
}

/**
 * One day of LP reward for a pool.
 *
 * A series of these is what a pool page's rewards chart plots — the public
 * per-pool series from `getPoolRewardChart`, or one market's slice of the
 * signed-in user's {@link UserPoolRewardChart}.
 */
export interface PoolRewardPoint {
  /** Start of the reward day, unix **seconds**. */
  timestamp: number;
  /**
   * Reward earned that day, `bigint` at {@link LISTING_VALUE_DECIMALS} (18).
   *
   * A **money** field, so the descaled number is a USD amount (`1e18` = `$1`) —
   * unlike the catalog's rate fields, which are already percentages. A day the
   * service reports as absent collapses to `0n` rather than `null`: a missing
   * snapshot and a zero-reward day are the same point on a chart.
   */
  reward: bigint;
}

/**
 * The signed-in user's daily reward series for **one** market, as returned by
 * `getUserRewardChart` — which reports every market the user has rewards in,
 * one entry each.
 *
 * A market is addressed by the pair `(marketAddress, marketChainId)`, matching
 * {@link ListingMarket.contractAddress} and {@link ListingMarket.chainId}. Note
 * `marketChainId` is the chain the **token** lives on, not the SYMMIO chain the
 * market trades on.
 */
export interface UserPoolRewardChart {
  /** The pool's token contract address — matches {@link ListingMarket.contractAddress}. */
  marketAddress: string;
  /** Chain the token lives on — matches {@link ListingMarket.chainId}. */
  marketChainId: ListingDepositChainId;
  /** The user's daily rewards in this pool, in the order the service returns them. */
  rewards: PoolRewardPoint[];
}
