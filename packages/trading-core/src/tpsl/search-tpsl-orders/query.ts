import type { Config } from "../../core/config";
import { toQuoteIdKeyPart } from "../../quotes/quote-id-key-part";
import type { Compute, ConfigKeyParameter } from "../../shared/types/properties";
import type { QueryParameter, SymmioQueryOptions } from "../../shared/types/query";
import { filterQueryOptions } from "../../shared/utils/query";
import {
  searchTpSlOrders,
  type SearchTpSlOrdersParameters,
  type SearchTpSlOrdersReturnType,
} from "./search-tpsl-orders";

export type SearchTpSlOrdersData = SearchTpSlOrdersReturnType;

export function searchTpSlOrdersQueryKey(options: Compute<SearchTpSlOrdersParameters & ConfigKeyParameter>) {
  const filtered = filterQueryOptions(options);
  /** Sorted and de-duplicated, so the same quotes in another order share one cache entry. */
  if (options.quoteIds !== undefined) filtered.quoteIds = toQuoteIdKeyPart([...new Set(options.quoteIds)]);
  return ["searchTpSlOrders", filtered] as const;
}

export type SearchTpSlOrdersQueryKey = ReturnType<typeof searchTpSlOrdersQueryKey>;

export type SearchTpSlOrdersOptions = Compute<
  SearchTpSlOrdersParameters &
    QueryParameter<SearchTpSlOrdersData, Error, SearchTpSlOrdersData, SearchTpSlOrdersQueryKey>
>;

export type SearchTpSlOrdersQueryOptions = SymmioQueryOptions<
  SearchTpSlOrdersData,
  Error,
  SearchTpSlOrdersData,
  SearchTpSlOrdersQueryKey
>;

/**
 * Build TanStack Query options for {@link searchTpSlOrders}.
 *
 * Disabled until the search is scoped by **something** — an `account`, a
 * `subAccount`, `quoteIds` or a `symbolId`. Each is a legitimate scope: an account reads one
 * Virtual Account's legs, a `subAccount` reads every Virtual Account under it,
 * `quoteIds` reads the orders of those quotes (an empty list reads nothing), a
 * `symbolId` reads one market's book across every trader. What stays disabled is
 * the unscoped case, which would sweep every order the handler holds.
 */
export function searchTpSlOrdersQueryOptions(
  config: Config,
  options: SearchTpSlOrdersOptions,
): SearchTpSlOrdersQueryOptions {
  return {
    ...options.query,
    queryKey: searchTpSlOrdersQueryKey({ ...options, configKey: config.getChainConfigKey(options.chainId) }),
    enabled:
      (options.query?.enabled ?? true) &&
      (Boolean(options.account) ||
        Boolean(options.subAccount) ||
        options.quoteIds !== undefined ||
        options.symbolId !== undefined),
    queryFn: () => searchTpSlOrders(config, options),
  };
}
