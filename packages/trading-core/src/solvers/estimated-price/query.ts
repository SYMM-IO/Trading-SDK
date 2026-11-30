import type { Address } from "viem";
import type { Config } from "../../core/config";
import type { Compute, ConfigKeyParameter } from "../../shared/types/properties";
import type { QueryParameter, SymmioQueryOptions } from "../../shared/types/query";
import { filterQueryOptions } from "../../shared/utils/query";
import { readFundedOpenEstimate, type OpenEstimateFunding } from "../instant-open/shared/funded-open-estimate";
import {
  getEstimatedPrice,
  type GetEstimatedPriceParameters,
  type GetEstimatedPriceReturnType,
} from "./get-estimated-price";

/** Data resolved by the {@link getEstimatedPriceQueryOptions} query. */
export type GetEstimatedPriceData = GetEstimatedPriceReturnType;

/** Build the TanStack Query key for {@link getEstimatedPriceQueryOptions}. */
export function getEstimatedPriceQueryKey(options: Compute<GetEstimatedPriceParameters & ConfigKeyParameter>) {
  return ["getEstimatedPrice", filterQueryOptions(options)] as const;
}

/** Query-key type produced by {@link getEstimatedPriceQueryKey}. */
export type GetEstimatedPriceQueryKey = ReturnType<typeof getEstimatedPriceQueryKey>;

/** Options accepted by {@link getEstimatedPriceQueryOptions}. */
export type GetEstimatedPriceOptions = Compute<
  Omit<GetEstimatedPriceParameters, "signal"> & {
    /** Account whose active open is being previewed. Scopes cached results and refusals without adding a wire parameter. */
    openAccount?: Address;
    /** Fee-inclusive funding context when an open preview must quote its final quantity. */
    openFunding?: OpenEstimateFunding;
  } & QueryParameter<GetEstimatedPriceData, Error, GetEstimatedPriceData, GetEstimatedPriceQueryKey>
>;

/** TanStack Query options returned by {@link getEstimatedPriceQueryOptions}. */
export type GetEstimatedPriceQueryOptions = Omit<
  SymmioQueryOptions<GetEstimatedPriceData, Error, GetEstimatedPriceData, GetEstimatedPriceQueryKey>,
  "queryFn"
> & {
  queryFn: (context?: { signal?: AbortSignal }) => Promise<GetEstimatedPriceData>;
};

/**
 * Build TanStack Query options for {@link getEstimatedPrice}. Disabled until
 * `quantity` and `price` are non-empty, so the estimate does not fire on partial
 * input.
 *
 * @example
 * ```ts
 * useQuery(getEstimatedPriceQueryOptions(config, { symbolId, quantity, positionType, entry: "open", price }));
 * ```
 */
export function getEstimatedPriceQueryOptions(
  config: Config,
  options: GetEstimatedPriceOptions,
): GetEstimatedPriceQueryOptions {
  function read(quantity: string, signal?: AbortSignal) {
    return getEstimatedPrice(config, {
      chainId: options.chainId,
      solverId: options.solverId,
      symbolId: options.symbolId,
      quantity,
      positionType: options.positionType,
      entry: options.entry,
      price: options.price,
      signal,
    });
  }
  return {
    ...options.query,
    queryKey: getEstimatedPriceQueryKey({
      ...options,
      ...(options.openAccount && { openAccount: options.openAccount.toLowerCase() }),
      configKey: config.getChainConfigKey(options.chainId),
    }),
    enabled: (options.query?.enabled ?? true) && options.quantity.length > 0 && options.price.length > 0,
    queryFn: (context) =>
      options.openFunding && options.entry === "open"
        ? readFundedOpenEstimate(
            options.openFunding,
            (quantity) => read(quantity, context?.signal),
            (quote) => quote.estimatedPrice,
          )
        : read(options.quantity, context?.signal),
  };
}
