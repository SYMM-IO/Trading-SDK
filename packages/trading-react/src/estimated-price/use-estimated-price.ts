"use client";

import {
  decimalPriceToWei,
  getEstimatedPriceQueryOptions,
  type ConfigParameter,
  type GetEstimatedPriceOptions,
  type GetEstimatedPriceReturnType,
} from "@symmio/trading-core";
import { useQuery, useQueryClient, type Query, type UseQueryResult } from "@tanstack/react-query";
import { normalizeSymmError } from "../errors/normalize-symm-error";
import type { SymmioRequestError } from "../errors/symmio-request-error";
import { useSymmioChainId } from "../provider/use-symmio-chain-id";
import { useSymmioConfig } from "../provider/use-symmio-config";
import { useDebouncedValue } from "./use-debounced-value";

// An observer may leave and return to this exact draft while another transport read fails.
// Tie the refusal to TanStack's query object so GC and a different client, account or quote isolate it.
const openRefusals = new WeakMap<Query, SymmioRequestError>();

/** Default debounce (ms) applied to the typed `quantity` / `markPrice` / `tolerance` / `price` inputs. */
const DEFAULT_DEBOUNCE_MS = 500;

/**
 * Parameters for {@link useEstimatedPrice}: the core query options (`symbolId`,
 * `quantity`, `positionType`, `entry`, `markPrice` + optional `tolerance` — or
 * the deprecated raw `price` — chain id, TanStack `query` overrides), an
 * optional `config`, and an optional `debounceMs`.
 */
export type UseEstimatedPriceParameters = GetEstimatedPriceOptions &
  ConfigParameter & {
    /**
     * Debounce (ms) applied to `quantity`, `markPrice`, `tolerance` and `price` so
     * one request fires once the user stops typing — not one per keystroke.
     * Defaults to {@link DEFAULT_DEBOUNCE_MS} (500); set `0` to disable.
     */
    debounceMs?: number;
  };

/** Return type of {@link useEstimatedPrice}. */
export type UseEstimatedPriceReturnType = UseQueryResult<GetEstimatedPriceReturnType, SymmioRequestError> & {
  /** True while an input is waiting for the debounce interval; cached data describes previous inputs. */
  isDebouncing: boolean;
  /** Last refusal for the current open, retained until a valid quote supersedes it. */
  openRefusal?: SymmioRequestError;
};

/**
 * Ask the solver what price an open or close would **fill at** — a read-only
 * simulation of the trade (`/estimated-price`; nothing is submitted). Use it to
 * preview the fill price, the price impact
 * ([`calculatePriceImpact`](../../core/solvers/estimated-price)) and — for a
 * close — an estimated PnL, before the user submits.
 *
 * Pass the live `markPrice`; the SDK builds the solver's price limit from it
 * (`tolerance` percent away from the mark — default and minimum 50, see
 * `getEstimatedPrice`). Raise `tolerance` to get an answer for a fill further
 * from the mark. The query is disabled until `quantity` and `markPrice` are
 * non-empty, so it doesn't fire on partial input. The inputs are **debounced
 * internally** (`debounceMs`, default 500) so typing an amount fires a single
 * request once the user settles — the caller passes the raw input, no external
 * debounce needed. Errors are normalized to {@link SymmioRequestError}.
 *
 * @example
 * ```tsx
 * const { data } = useEstimatedPrice({
 *   symbolId,
 *   quantity: tradeParams.quantity,
 *   positionType,
 *   entry: "open",
 *   markPrice, // the live mark
 *   tolerance: slippage, // optional; raised to 50
 * });
 * // data?.estimatedPrice
 * ```
 */
export function useEstimatedPrice(parameters: UseEstimatedPriceParameters): UseEstimatedPriceReturnType {
  const client = useQueryClient();
  const config = useSymmioConfig(parameters);
  const chainId = useSymmioChainId();

  // The amount, mark, tolerance and raw price change on every keystroke or tick;
  // debounce them so the solver is hit once the inputs settle, not once per
  // change. Market, side, and entry change discretely and pass through
  // untouched. `debounceMs` is pulled out so it never leaks into the query
  // options / cache key.
  const { debounceMs, ...queryParams } = parameters;
  const delay = debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const quantity = useDebouncedValue(parameters.quantity, delay);
  const markPrice = useDebouncedValue(parameters.markPrice, delay);
  const tolerance = useDebouncedValue(parameters.tolerance, delay);
  const price = useDebouncedValue(parameters.price, delay);

  const sharedOptions = { quantity, chainId: parameters.chainId ?? chainId };
  const options = getEstimatedPriceQueryOptions(
    config,
    queryParams.markPrice !== undefined
      ? { ...queryParams, ...sharedOptions, markPrice: markPrice ?? "", tolerance }
      : { ...queryParams, ...sharedOptions, price: price ?? "" },
  );
  const isDebouncing =
    quantity !== parameters.quantity ||
    markPrice !== parameters.markPrice ||
    tolerance !== parameters.tolerance ||
    price !== parameters.price;

  const query = useQuery({
    ...options,
    enabled: options.enabled && (!parameters.openFunding || !isDebouncing),
    queryFn: async (context) => {
      const entry =
        parameters.entry === "open"
          ? context.client.getQueryCache().find({ queryKey: context.queryKey, exact: true })
          : undefined;
      try {
        const result = await options.queryFn(context);
        if (entry && !context.signal.aborted && (decimalPriceToWei(result.estimatedPrice ?? "") ?? 0n) > 0n) {
          openRefusals.delete(entry);
        }
        return result;
      } catch (err) {
        const error = normalizeSymmError(err);
        if (entry && !context.signal.aborted && error.code === "OPEN_ESTIMATE_REJECTED") openRefusals.set(entry, error);
        throw error;
      }
    },
  }) as UseQueryResult<GetEstimatedPriceReturnType, SymmioRequestError>;
  const entry =
    parameters.entry === "open" && !isDebouncing
      ? client.getQueryCache().find({ queryKey: options.queryKey, exact: true })
      : undefined;
  const openRefusal = entry ? openRefusals.get(entry) : undefined;
  return { ...query, isDebouncing, openRefusal };
}
