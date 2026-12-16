import type { Address } from "viem";
import type { Config } from "../../core/config";
import { SymmError } from "../../shared/errors/symm-error";
import type { ChainIdParameter, Compute } from "../../shared/types/properties";
import type { QuoteTpSlRow } from "../get-quote-tpsl";
import { rethrowTpSlError } from "../internal/axios";
import { resolveTpSlConfig } from "../internal/resolve-tpsl-config";
import { TpSlSearchOrderType } from "../types";
import {
  ConditionalOrdersState,
  searchConditionalOrdersV5ApiV5SearchPost,
  type ConditionalOrderSearchRequestSchemaV3,
  type ConditionalOrderType,
  type PriceActionType,
} from "../types/generated/tpsl-handler";

/**
 * The row states that represent an order the handler still holds.
 *
 * Exactly the set {@link QuoteTpSlRow} consumers treat as actionable —
 * `canceled` and `killed` are terminal and carry no live order. Passing this as
 * the search filter keeps "absent from the result" equivalent to "no live
 * order", which is what makes a cancel confirmable from a search response —
 * for an `account` search. Any search that carries `subAccount` can miss an
 * order the handler has not backfilled, and one that carries `quoteIds` can
 * miss an order still filed under a temporary id, so their absence proves
 * nothing.
 */
export const TPSL_LIVE_ORDER_STATES = [
  ConditionalOrdersState.pending,
  ConditionalOrdersState.new,
  ConditionalOrdersState.triggered,
  ConditionalOrdersState.triggered_pending,
] as const;

/** Default page size. The handler's own default is 100; a position's legs fit well inside this. */
const DEFAULT_SEARCH_SIZE = 200;

/** Parameters for {@link searchTpSlOrders}. */
export type SearchTpSlOrdersParameters = Compute<
  ChainIdParameter & {
    /**
     * Account whose conditional orders to search — the Virtual Account that
     * owns them, which is what the handler stores as `party_a_address`.
     *
     * **Omit (together with `subAccount`) to search across every account.** The handler treats the field as
     * an optional filter, so leaving it out returns all matching orders — which
     * is how a pool's own order book is read (`symbolId` + `conditionalOrderType`,
     * no account). Verified against the live handler.
     */
    account?: Address;
    /**
     * Parent SubAccount: matches the orders on **every** Virtual Account under
     * it, so one request replaces one search per Virtual Account. Sent as
     * `sub_account`. Combine with `account` to narrow to one of its Virtual
     * Accounts.
     *
     * Orders created before the handler stored the SubAccount match only once
     * the handler has backfilled them. A handler build that does not serve
     * this filter may ignore it and answer as if no filter were sent — every
     * account's orders — and the rows carry no SubAccount to check against, so
     * only pass it to a handler known to support it.
     */
    subAccount?: Address;
    /**
     * Quote ids whose orders to return: a row matches when its stored
     * `quote_id` is any of them — an on-chain quote id, or the temporary
     * (negative) id an instant open returned while its orders are not yet
     * moved to the on-chain id. Sent as `quote_ids`. Combines with the other
     * filters.
     *
     * An empty list matches nothing, so it returns an empty, complete page
     * without a request. Every id must be non-zero and within
     * `Number.MAX_SAFE_INTEGER` either way: the handler takes JSON integers.
     * The handler's API spec states that ids match as stored.
     *
     * A handler build that does not serve this filter may ignore it and
     * answer as if no filter were sent. Every row carries its `quote_id`, so
     * a caller that cannot rule that out keeps only rows on the ids it asked
     * for, and treats any other row as a sign the filter was not applied.
     */
    quoteIds?: readonly bigint[];
    /** Row states to include. Defaults to {@link TPSL_LIVE_ORDER_STATES}. */
    state?: readonly QuoteTpSlRowStateFilter[];
    /** Restrict to one market. */
    symbolId?: number;
    /** Restrict to one side. */
    conditionalOrderType?: TpSlSearchOrderType;
    /** Restrict to one trigger-price source. */
    conditionalPriceType?: PriceActionType;
    /** Page offset. Defaults to `0`. */
    start?: number;
    /** Page size. Defaults to `200`. */
    size?: number;
    /**
     * Abort the request after this many milliseconds. Unset means axios's
     * default of "wait forever" — pass one when the call is on a repeating
     * schedule, so a stalled connection fails the attempt instead of hanging it.
     */
    timeoutMs?: number;
  }
>;

/** A state accepted by the search filter. */
type QuoteTpSlRowStateFilter = ConditionalOrderSearchRequestSchemaV3["state"] extends
  | (infer TState)[]
  | null
  | undefined
  ? TState
  : never;

/** Return type of {@link searchTpSlOrders}. */
export interface SearchTpSlOrdersReturnType {
  /** The page's rows, in handler order. */
  orders: QuoteTpSlRow[];
  /** The handler's reported total for the filter. Advisory — see `isComplete`. */
  count: number;
  /**
   * `true` when this page provably exhausted the filtered result set, i.e.
   * fewer rows came back than were asked for.
   *
   * Derived from the page length rather than from `count`, whose meaning on
   * this endpoint is unverified and whose sibling `GET` already contradicts its
   * own spec. A caller may only read "this order is absent, therefore it is
   * gone" from a complete page; on an incomplete one, absence means nothing.
   *
   * Any search that carries `subAccount` is the exception: an order the
   * handler has not backfilled is missing from it even on a complete page.
   * Confirm a removal with an `account` search without `subAccount` or
   * `quoteIds` instead.
   * A `quoteIds` search has no backfill gap, but it matches the quote ids as
   * the handler stores them: an order still filed under an instant open's
   * temporary (negative) id is missing from a search by its on-chain id. Its
   * absence proves nothing either.
   */
  isComplete: boolean;
}

/**
 * Search conditional orders at the TP/SL handler.
 *
 * Hits `POST /api/v5/search/`. Unlike {@link getQuoteTpSl}, which reads one
 * quote, this returns every matching order in a single request — so a merged
 * position's legs cost one call rather than one call per leg.
 *
 * Every filter is optional, including `account`. Pass one to read a single
 * account's orders, `subAccount` to read every Virtual Account under a
 * SubAccount in one request, or `quoteIds` to read the orders of a known set
 * of quotes; omit them all to read **across accounts**, which is how a pool's
 * order book is read — filter by `symbolId` and
 * `conditionalOrderType: "send_quote"` and the rows come back for every trader
 * on that market.
 *
 * Returns the raw rows; framework layers fold them into UI-facing snapshots.
 *
 * @param config - The SDK config.
 * @param parameters - Optional account, filters and paging.
 * @returns The page's rows, the handler's count, and whether the page is complete.
 *
 * @throws {SymmError} when the chain has no `tpsl` config, or a quote id is
 *   `0n` or beyond `Number.MAX_SAFE_INTEGER` either way.
 * @throws {SymmApiError} when the HTTP request fails.
 *
 * @example
 * ```ts
 * // One account's live legs.
 * const { orders } = await searchTpSlOrders(config, { account: virtualAccount });
 *
 * // Every Virtual Account under a SubAccount, in one request.
 * const all = await searchTpSlOrders(config, { subAccount });
 *
 * // The live legs of known quotes, in one request.
 * const legs = await searchTpSlOrders(config, { quoteIds: [101n, 102n, 103n] });
 *
 * // A pool's pending trigger-to-open orders, across every trader.
 * const book = await searchTpSlOrders(config, {
 *   symbolId,
 *   conditionalOrderType: TpSlSearchOrderType.SEND_QUOTE,
 * });
 * ```
 */
export async function searchTpSlOrders(
  config: Config,
  parameters: SearchTpSlOrdersParameters,
): Promise<SearchTpSlOrdersReturnType> {
  const tpsl = resolveTpSlConfig(config, parameters.chainId);
  const size = parameters.size ?? DEFAULT_SEARCH_SIZE;
  const quoteIds = parameters.quoteIds === undefined ? undefined : toQuoteIdFilter(parameters.quoteIds);
  if (quoteIds?.length === 0) return { orders: [], count: 0, isComplete: true };
  const body: ConditionalOrderSearchRequestSchemaV3 = {
    /**
     * Omitted entirely when absent rather than sent as `undefined`: the handler
     * treats a present-but-empty filter differently from a missing one.
     */
    ...(parameters.account === undefined ? {} : { party_a_address: parameters.account }),
    ...(parameters.subAccount === undefined ? {} : { sub_account: parameters.subAccount }),
    ...(quoteIds === undefined ? {} : { quote_ids: quoteIds }),
    state: [...(parameters.state ?? TPSL_LIVE_ORDER_STATES)],
    start: parameters.start ?? 0,
    size,
  };
  if (parameters.symbolId !== undefined) body.symbol_id = parameters.symbolId;
  if (parameters.conditionalOrderType !== undefined) {
    /** Same string values as the generated enum; cast at the wire boundary so the generated type stays internal. */
    body.conditional_order_type = parameters.conditionalOrderType as unknown as ConditionalOrderType;
  }
  if (parameters.conditionalPriceType !== undefined) body.conditional_price_type = parameters.conditionalPriceType;

  try {
    const response = await searchConditionalOrdersV5ApiV5SearchPost(body, {
      baseURL: tpsl.url,
      headers: { "App-Name": tpsl.appName, "Content-Type": "application/json", Accept: "application/json" },
      ...(parameters.timeoutMs === undefined ? {} : { timeout: parameters.timeoutMs }),
    });
    return toSearchResult(response.data, size);
  } catch (err) {
    return rethrowTpSlError(err, { code: "SEARCH_TPSL_FAILED", baseURL: tpsl.url });
  }
}

/**
 * Check, de-duplicate and convert the quote-id filter to the handler's JSON
 * integers. `0n` is no quote: the handler rejects it on writes, and a lone `0`
 * must not reach the handler as a filter it might drop. An id beyond
 * `Number.MAX_SAFE_INTEGER` cannot be sent without losing digits, so it throws.
 */
function toQuoteIdFilter(quoteIds: readonly bigint[]): number[] {
  const unique = [...new Set(quoteIds)];
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  const invalid = unique.find((id) => id === 0n || id > max || id < -max);
  if (invalid !== undefined) {
    throw new SymmError(
      "validation",
      "INVALID_TPSL_QUOTE_ID",
      `Invalid quote id ${String(invalid)} in the search filter.`,
    );
  }
  return unique.map(Number);
}

/**
 * Normalize the response body.
 *
 * The live endpoint answers `{ data, count }`, but its sibling `GET` returns a
 * bare array against the same spec, so both shapes are accepted rather than
 * assumed — reading the wrong one would silently yield an empty page, which a
 * caller cannot distinguish from "this account has no orders".
 */
function toSearchResult(body: unknown, size: number): SearchTpSlOrdersReturnType {
  const rows: unknown = Array.isArray(body) ? body : (body as { data?: unknown })?.data;
  if (!Array.isArray(rows)) {
    throw new SymmError("api", "SEARCH_TPSL_INVALID_RESPONSE", "Handler returned an invalid conditional-order page.");
  }
  const orders = rows as QuoteTpSlRow[];
  const reported = Array.isArray(body) ? undefined : (body as { count?: unknown })?.count;
  return {
    orders,
    count: typeof reported === "number" ? reported : orders.length,
    isComplete: orders.length < size,
  };
}
