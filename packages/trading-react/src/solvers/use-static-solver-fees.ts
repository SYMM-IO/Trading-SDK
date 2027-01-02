"use client";

import {
  getStaticSolverFeesQueryOptions,
  type ConfigParameter,
  type GetStaticSolverFeesData,
  type GetStaticSolverFeesOptions,
} from "@symmio/trading-core";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { normalizeSymmError } from "../errors/normalize-symm-error";
import type { SymmioRequestError } from "../errors/symmio-request-error";
import { useSymmioChainId } from "../provider/use-symmio-chain-id";
import { useSymmioConfig } from "../provider/use-symmio-config";

/**
 * Parameters for {@link useStaticSolverFees}: the `markets` to price, optional
 * chain/solver and pre-fetched `solverInfo`, TanStack `query` overrides, plus
 * an optional `config`.
 */
export type UseStaticSolverFeesParameters = GetStaticSolverFeesOptions & ConfigParameter;

/** Return type of {@link useStaticSolverFees}. */
export type UseStaticSolverFeesReturnType = UseQueryResult<GetStaticSolverFeesData, SymmioRequestError>;

/**
 * Read the final flat USD fee a lowcap (Enigma) solver charges per open and per
 * close on each given market: the solver's base static fee plus the swap gas
 * fee of the chain the market's token lives on.
 *
 * Use it where a screen shows the flat fee without a full open or close
 * preview — a fee row before an amount is typed, a close dialog, a bulk close
 * summary. It returns exactly what `useInstantOpenFees`,
 * `usePrepareInstantOpenParams` and `useInstantCloseFees` price.
 *
 * Pass only the market ids. The SDK reads the solver info and the market
 * chains itself and reuses them for a short time, so many markets cost one
 * solver-info read and at most one market-list read. A value you do pass
 * (`solverInfo`, a market's `chainId`) is used as given and not read again.
 *
 * A failed read is an `error`, never a zero fee. Keep `markets` referentially
 * stable or structurally equal between renders; the query is disabled while it
 * is empty. Fails with `UNSUPPORTED_BY_SOLVER` on a non-`enigma` solver.
 *
 * @example
 * ```tsx
 * const { data, error } = useStaticSolverFees({ markets: [{ id: symbolId }] });
 * const closeFee = data?.[0]?.staticSolverFeeClose; // e.g. "0.12"
 * ```
 */
export function useStaticSolverFees(parameters: UseStaticSolverFeesParameters): UseStaticSolverFeesReturnType {
  const config = useSymmioConfig(parameters);
  const chainId = useSymmioChainId();
  const options = getStaticSolverFeesQueryOptions(config, {
    ...parameters,
    chainId: parameters.chainId ?? chainId,
  });

  return useQuery({
    ...options,
    queryFn: async () => {
      try {
        return await options.queryFn();
      } catch (err) {
        throw normalizeSymmError(err);
      }
    },
  }) as UseStaticSolverFeesReturnType;
}
