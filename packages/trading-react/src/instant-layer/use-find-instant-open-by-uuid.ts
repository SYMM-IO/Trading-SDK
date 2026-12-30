"use client";

import {
  findInstantOpenByUuidQueryOptions,
  type ConfigParameter,
  type FindInstantOpenByUuidOptions,
  type FindInstantOpenByUuidReturnType,
} from "@symmio/trading-core";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { normalizeSymmError } from "../errors/normalize-symm-error";
import type { SymmioRequestError } from "../errors/symmio-request-error";
import { useSymmioChainId } from "../provider/use-symmio-chain-id";
import { useSymmioConfig } from "../provider/use-symmio-config";

/**
 * Parameters for {@link useFindInstantOpenByUuid}: the core query options
 * (sub-account `partyA`, the open's `uuid`, optional solver and chain id,
 * TanStack `query` overrides incl. `refetchInterval`) plus an optional `config`.
 */
export type UseFindInstantOpenByUuidParameters = FindInstantOpenByUuidOptions & ConfigParameter;

/** Return type of {@link useFindInstantOpenByUuid}. */
export type UseFindInstantOpenByUuidReturnType = UseQueryResult<FindInstantOpenByUuidReturnType, SymmioRequestError>;

/**
 * Look up an instant open by the uuid it was prepared with — for a submit whose
 * reply was lost. Resolves to `pending` (solver holds it), `opened` (on-chain)
 * or `notFound` with the subgraph's indexed time; a failed source with nothing
 * found is an error, never `notFound`. There is no default polling: pass
 * `query.refetchInterval` while the outcome is unknown. `chainId` defaults to
 * the connected chain. Errors are normalized to {@link SymmioRequestError}.
 *
 * @example
 * ```tsx
 * const { data } = useFindInstantOpenByUuid({
 *   partyA: subAccount,
 *   uuid,
 *   query: { enabled: replyLost, refetchInterval: 3_000 },
 * });
 * ```
 */
export function useFindInstantOpenByUuid(
  parameters: UseFindInstantOpenByUuidParameters,
): UseFindInstantOpenByUuidReturnType {
  const config = useSymmioConfig(parameters);
  const chainId = useSymmioChainId();
  const options = findInstantOpenByUuidQueryOptions(config, {
    ...parameters,
    chainId: parameters.chainId ?? chainId,
  });

  // `queryFn` only ever throws `normalizeSymmError(err)`, so the error is a
  // `SymmioRequestError`; the core options are typed with plain `Error`.
  return useQuery({
    ...options,
    queryFn: async () => {
      try {
        return await options.queryFn();
      } catch (err) {
        throw normalizeSymmError(err);
      }
    },
  }) as UseFindInstantOpenByUuidReturnType;
}
