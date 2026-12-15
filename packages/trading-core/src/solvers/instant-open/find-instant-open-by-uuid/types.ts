import type { Address, Hex } from "viem";

/**
 * The solver's pending-open list for `partyA` still holds a row with this uuid.
 * Its state there is the solver's current view; follow it with
 * `getInstantOpenStatus` to see whether it completed, failed or expired.
 */
export interface InstantOpenLookupPending {
  status: "pending";
  /** Solver-local id of the pending open (see `getInstantOpens`). Never `0`. */
  tempQuoteId: number;
}

/**
 * The open reached the chain: a `SendQuote` event on `partyA` (or one of its
 * virtual accounts) carries its uuid. An Enigma instant open sends, locks and
 * opens the quote in one atomic batch that reverts as a whole, so the event
 * means the position was opened.
 */
export interface InstantOpenLookupOpened {
  status: "opened";
  /** On-chain quote id. */
  quoteId: bigint;
  /**
   * The quote's on-chain `partyA`: a virtual account of the sub-account under
   * virtual-account isolation, or the sub-account itself when there is none.
   */
  virtualAccount: Address;
  /** Transaction that emitted the `SendQuote` event. */
  transactionHash: Hex;
  /** Block time of that transaction (unix seconds). */
  blockTimestamp: bigint;
}

/**
 * Neither source knows the open. Only returned when **both** sources answered.
 *
 * The subgraph lags the chain, so this means "not seen up to
 * {@link InstantOpenLookupNotFound.indexedThrough}". Decide that an open will
 * never land only once `indexedThrough` is past the open's deadline (the
 * smaller of its quote `deadline` and `operationDeadline`) plus a margin.
 */
export interface InstantOpenLookupNotFound {
  status: "notFound";
  /** Block time (unix seconds) the events subgraph has indexed up to. */
  indexedThrough: bigint;
}

/** Result of `findInstantOpenByUuid`, discriminated on `status`. */
export type InstantOpenLookup = InstantOpenLookupPending | InstantOpenLookupOpened | InstantOpenLookupNotFound;
