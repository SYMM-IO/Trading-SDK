import type { Address, Hex } from "viem";
import type { InstantLayerAccount } from "../../../symmio-contracts/instant-layer/types";
import { PositionType, type SingleUpnlAndPriceSig } from "../../../symmio-contracts/symmio/types";

/**
 * Re-export the canonical trade-side enum (defined in
 * `symmio-contracts/symmio/types.ts`) so the instant-open slice has one place
 * to import it from. Numeric values match the on-chain enum: `LONG = 0`,
 * `SHORT = 1`.
 */
export { PositionType };

/** Whether the optional solver fill estimate is usable, unavailable, or unsupported by the solver. */
export type OpenEstimateStatus = "available" | "unavailable" | "unsupported";

/** Estimate information shared by instant-open preparation, fees, and automatic submission. */
export interface InstantOpenEstimateMetadata {
  /** Unavailable estimates use the reference mark while retaining the signed slippage bound. */
  openEstimateStatus: OpenEstimateStatus;
  /** Actual solver fill estimate as a decimal string; null when unavailable or unsupported. Never substitutes the mark. */
  estimatedOpenPrice: string | null;
}

/** Contract enum value for MARKET orders. */
export const ORDER_TYPE_MARKET = 1 as const;
/** Contract enum value for LIMIT orders (majors / rasa only). */
export const ORDER_TYPE_LIMIT = 0 as const;
/** Requested market or limit order. Close actions resolve the solver's contract order type before signing. */
export type SolverOrderType = typeof ORDER_TYPE_MARKET | typeof ORDER_TYPE_LIMIT;

/**
 * Virtual-account isolation type values used by `addMarginToNextVA`.
 *
 * Matches the on-chain `VirtualAccountIsolationType` enum.
 */
export const VIRTUAL_ACCOUNT_ISOLATION_TYPE = {
  POSITION: 0,
  MARKET: 1,
  MARKET_LONG: 2,
  MARKET_SHORT: 3,
} as const;

export type VirtualAccountIsolationType =
  (typeof VIRTUAL_ACCOUNT_ISOLATION_TYPE)[keyof typeof VIRTUAL_ACCOUNT_ISOLATION_TYPE];

/**
 * Map a trade side to the market-isolation type its Virtual Account is created
 * with. A `SHORT` lands in a `MARKET_SHORT` VA; everything else (i.e. `LONG`)
 * lands in a `MARKET_LONG` VA.
 *
 * This is the side ↔ isolation rule used both when opening (`addMarginToNextVA`)
 * and when predicting a not-yet-created VA's address
 * (`predictNextVirtualAccountAddress`). It lives next to
 * {@link VIRTUAL_ACCOUNT_ISOLATION_TYPE} so callers that only need the side
 * mapping (e.g. the quotes slice) can import it without pulling in the rest of
 * the instant-open flow.
 *
 * @param positionType - The trade side (`LONG` or `SHORT`).
 * @returns The matching {@link VirtualAccountIsolationType}
 *   (`MARKET_SHORT` for `SHORT`, otherwise `MARKET_LONG`).
 *
 * @example
 * ```ts
 * isolationTypeForSide(PositionType.SHORT); // VIRTUAL_ACCOUNT_ISOLATION_TYPE.MARKET_SHORT
 * isolationTypeForSide(PositionType.LONG); // VIRTUAL_ACCOUNT_ISOLATION_TYPE.MARKET_LONG
 * ```
 *
 * TODO: what happend if someone have different isolation type than the one we expect? like POSITION or MARKET?
 */
export function isolationTypeForSide(positionType: PositionType): VirtualAccountIsolationType {
  return positionType === PositionType.SHORT
    ? VIRTUAL_ACCOUNT_ISOLATION_TYPE.MARKET_SHORT
    : VIRTUAL_ACCOUNT_ISOLATION_TYPE.MARKET_LONG;
}

/**
 * Muon oracle signature accepted by `sendQuoteWithAffiliateAndData`.
 *
 * For lowcap flows, pass `ZERO_UPNL_SIG` or build a placeholder with
 * `getFakeSendQuoteMuonSignature`. Solvers that enforce Muon verification
 * (Rasa / majors) need a live attestation from `getSendQuoteUpnlSig`.
 *
 * @deprecated Renamed to {@link SingleUpnlAndPriceSig} to match the on-chain
 * struct name. This alias is kept for one release and will be removed in the
 * next major.
 */
export type UpnlSig = SingleUpnlAndPriceSig;

/**
 * InstantLayer EIP-712 `ReplayAttackHeader` struct.
 */
export interface ReplayAttackHeader {
  /** Operation nonce (`0n` for single-use ops). */
  nonce: bigint;
  /** Unix-seconds deadline. */
  deadline: bigint;
  /** Random 32-byte salt. */
  salt: Hex;
}

/**
 * InstantLayer EIP-712 `FlexField` struct.
 */
export interface FlexField {
  /** Byte offset into `callData`. */
  offset: bigint;
  /** Byte length. */
  length: bigint;
  /** Address authorized to fill this slot. */
  authorizedFlexFiller: Address;
}

/**
 * InstantLayer EIP-712 `SignedOperation` struct.
 */
export interface SignedOperation {
  /** Session-key signer that produces the EIP-712 signature. */
  signer: Address;
  /** Target contract the operation calls. */
  target: Address;
  /** ABI-encoded calldata for the `target` call. */
  callData: Hex;
  /** Account whose authority the operation runs under. */
  signerAccount: InstantLayerAccount;
  /** Flex fields (empty for lowcap flows). */
  flexFields: FlexField[];
  /** Max number of times the operation may be executed. */
  maxUses: bigint;
  /** Replay-attack protection header. */
  replayAttackHeader: ReplayAttackHeader;
}

/**
 * Wire-format `SignedOperation` accepted by the hedger's `/instant_trade/*` REST API.
 *
 * Re-exports the orval-generated `Eip712SignedOperationJSON` shape; `bigint`s
 * are serialized as decimal strings to survive JSON.
 */
export type { Eip712SignedOperationJSON as SignedOperationPayload } from "../../types/generated/enigma-solver";

/**
 * Wire-format signed-and-signed-operation pair accepted by the hedger API.
 *
 * Re-exports the orval-generated `Eip712OperationWithSigJSON`.
 */
export type { Eip712OperationWithSigJSON as InstantOperationPayload } from "../../types/generated/enigma-solver";

/**
 * Locked-margin breakdown passed to `InstantOpenParameters`.
 *
 * All values are 18-decimal-wei `bigint` matching the contract argument order
 * of `sendQuoteWithAffiliateAndData`.
 */
export interface InstantOpenLockedParams {
  /** CVA locked margin (wei). */
  cva: bigint;
  /** LF locked margin (wei). */
  lf: bigint;
  /** PartyA maintenance margin (wei). */
  partyAmm: bigint;
  /** PartyB maintenance margin (wei). */
  partyBmm: bigint;
}

/**
 * Order-side trade values passed to `InstantOpenParameters`.
 *
 * All wei `bigint`s, final values (already through trade math + leverage).
 */
export interface InstantOpenOrder {
  /** Requested open price (wei). */
  price: bigint;
  /** Leveraged quantity (wei). */
  quantity: bigint;
}

/**
 * Market identification + precision metadata used by the wizard.
 *
 * Only `id` is required. `name`, `pricePrecision`, and `quantityPrecision` are
 * pre-fetched overrides; when omitted, the wizard resolves them from solver
 * `/contract-symbols` via `id`.
 */
export interface InstantOpenMarketData {
  /** Market `symbol_id` from solver markets. */
  id: number;
  /** Pre-fetched market name. When omitted, resolved from solver markets. */
  name?: string;
  /** Pre-fetched market price precision. When omitted, resolved from solver markets. */
  pricePrecision?: number;
  /** Pre-fetched market quantity precision. When omitted, resolved from solver markets. */
  quantityPrecision?: number;
  /** Pre-fetched `minOpenSolverFeeCap` (decimal ratio string). When omitted, resolved from solver markets. */
  minOpenSolverFeeCap?: string;
  /** Pre-fetched `minCloseSolverFeeCap` (decimal ratio string). When omitted, resolved from solver markets. */
  minCloseSolverFeeCap?: string;
  /** Pre-fetched solver open-fee rate (decimal fraction string). When omitted, resolved from solver markets. */
  hedgerFeeOpen?: string;
  /** Pre-fetched solver close-fee rate (decimal fraction string). When omitted, resolved from solver markets. */
  hedgerFeeClose?: string;
  /**
   * Pre-fetched early (peak) close-fee rate. When omitted on a lowcap (Enigma)
   * solver, resolved from `/symbols`; the open provisions this worst-case rate.
   * Ignored on non-lowcap solvers.
   */
  hedgerFeeCloseEarlyRate?: string;
  /** Pre-fetched early-window length in seconds (paired with `hedgerFeeCloseEarlyRate`). */
  hedgerFeeCloseEarlyThreshold?: number;
  /** Pre-fetched standard-rate threshold in seconds (paired with `hedgerFeeCloseEarlyRate`). */
  hedgerFeeCloseStandardThreshold?: number;
  /**
   * Pre-fetched minimum `lf / (cva + lf + partyAmm)` portion (decimal
   * fraction). Only consulted by full-balance funding, which validates the
   * SDK-sized quantity against the market's quote constraints; when omitted
   * there, resolved from solver markets.
   */
  minAcceptablePortionLf?: string;
  /** Pre-fetched minimum locked-margin sum (decimal string). Full-balance funding only; see `minAcceptablePortionLf`. */
  minAcceptableQuoteValue?: string;
  /** Pre-fetched maximum notional position value; `0` ⇒ unpublished. Full-balance funding only. */
  maxNotionalValue?: number;
  /** Pre-fetched minimum notional position value (decimal string). Full-balance funding only. */
  minNotionalValue?: string;
  /** Pre-fetched maximum order quantity (decimal string); `"0"` ⇒ unpublished. Full-balance funding only. */
  maxQuantity?: string;
  /** Pre-fetched minimum tradable increment / lot size (decimal string). Full-balance funding only. */
  lotSize?: string;
  /**
   * Pre-fetched market maximum leverage (solver `max_leverage`); `0` ⇒
   * unpublished. Full-balance funding only: it lets a balance-funded LONG be
   * sized at the solver's estimated price while the signed
   * `quantity × limit ÷ locks` stays at or below this value, which is what the
   * solver and the contract check. When omitted there, resolved from solver
   * markets; without a published value, the LONG keeps the worst-case size.
   */
  maxLeverage?: number;
  /**
   * Pre-fetched token chain of the market (`Market.chainId`): a chain id (`0`
   * is real), or `null` for a market with no chain. **Lowcap/Enigma only.** It
   * selects the per-chain swap gas fee the solver adds to the static fee. When
   * omitted, the SDK looks the chain up by market id. This is not the chain the
   * trade settles on (`chainId` on the action).
   */
  chainId?: number | null;
}

/**
 * Solver-fee rate caps authorized on a quote, as 18-decimal fixed-point ratios
 * of quote notional (perps-core v0.8.6 solver fees).
 *
 * Both caps are set immutably at `sendQuote` time — the close-side cap cannot
 * be changed later in `requestToClosePosition`. On-chain the solver may charge
 * up to `notional * rateCap / 1e18` on each side.
 */
export interface SolverFeeCaps {
  /** Maximum open-side solver fee, as an 18-decimal ratio of open notional. */
  openRateCap: bigint;
  /** Maximum close-side solver fee, as an 18-decimal ratio of close notional. Immutable after `sendQuote`. */
  closeRateCap: bigint;
}

/**
 * Margin context passed to `InstantOpenParameters`.
 *
 * The single mark price for the trade lives in `order.price` (wei); it's
 * forwarded into the fake-Muon `upnlSig.price` field by the primitive.
 */
export interface InstantOpenMargin {
  /** Total margin amount for `addMarginToNextVA` (wei). */
  amount: bigint;
}
