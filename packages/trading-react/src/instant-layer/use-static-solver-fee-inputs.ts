"use client";

import {
  calculateStaticSolverFees,
  type ConfigParameter,
  type EnigmaSolverInfo,
  type GetSolverInfoOptions,
  type StaticSolverFees,
} from "@symmio/trading-core";
import { useMemo } from "react";
import { normalizeSymmError } from "../errors/normalize-symm-error";
import type { SymmioRequestError } from "../errors/symmio-request-error";
import { useSolverInfo } from "../solvers/use-solver-info";

/** How long a fee preview reuses the solver info it read itself, in ms. */
const SOLVER_INFO_STALE_TIME_MS = 60_000;

/** A solver without the `/info` endpoint publishes no static fees. */
const NO_STATIC_FEES: EnigmaSolverInfo = { swapGasFees: [] };

/** Parameters for {@link useStaticSolverFeeInputs}. */
export interface UseStaticSolverFeeInputsParameters extends ConfigParameter {
  /** Chain the solver is resolved on. */
  chainId: number;
  /** Target solver. */
  solverId: GetSolverInfoOptions["solverId"];
  /** Whether the preview wants the static fees at all (a lowcap solver and an active preview). */
  enabled: boolean;
  /** Solver info the caller supplied; used as given and not read again. */
  solverInfo: EnigmaSolverInfo | undefined;
  /** The market's token chain: a chain id, `null` for no chain, or `undefined` while it is not known yet. */
  marketChainId: number | null | undefined;
  /** Extra TanStack options for the solver-info read (retry and recovery behaviour). */
  query?: GetSolverInfoOptions["query"];
}

/** Return type of {@link useStaticSolverFeeInputs}. */
export interface UseStaticSolverFeeInputsReturnType {
  /** Raw solver info to pre-fill into core. `undefined` while it is being read, and when the read failed. */
  solverInfo: EnigmaSolverInfo | undefined;
  /** The final static fees of the market. `undefined` until the solver info and, when needed, the chain are known. */
  staticSolverFees: StaticSolverFees | undefined;
  /** Why the static fees are unavailable: a failed read or a malformed amount. Never a silent zero. */
  error: SymmioRequestError | undefined;
  /** When {@link error} was produced; `undefined` without an error. */
  errorUpdatedAt: number | undefined;
}

/**
 * Shared static-fee inputs of the lowcap open and close fee previews.
 *
 * Reads the solver info through `useSolverInfo` unless the caller supplied it
 * (with its `swapGasFees` list), and lets core add the swap gas fee of the
 * market's token chain. The addition itself stays in core.
 *
 * A failed read is reported as {@link UseStaticSolverFeeInputsReturnType.error}
 * and never turned into a zero fee. The one exception mirrors core: HTTP 404,
 * a solver without the endpoint, means there are no static fees.
 */
export function useStaticSolverFeeInputs(
  parameters: UseStaticSolverFeeInputsParameters,
): UseStaticSolverFeeInputsReturnType {
  const { enabled, marketChainId, solverInfo: supplied } = parameters;
  // Supplied without the per-chain list: only the list is read; the supplied base amounts stay.
  const needsRead = supplied?.swapGasFees === undefined;
  const query = useSolverInfo({
    config: parameters.config,
    chainId: parameters.chainId,
    solverId: parameters.solverId,
    query: { ...parameters.query, enabled: enabled && needsRead, staleTime: SOLVER_INFO_STALE_TIME_MS },
  });
  const noEndpoint = query.isError && query.error?.status === 404;
  const readError = enabled && needsRead && query.isError && !noEndpoint ? (query.error ?? undefined) : undefined;
  const read = noEndpoint ? NO_STATIC_FEES : readError ? undefined : query.data;

  const solverInfo = useMemo(() => {
    if (!enabled) return undefined;
    if (!needsRead) return supplied;
    if (read === undefined) return undefined;
    return supplied ? { ...supplied, swapGasFees: read.swapGasFees ?? [] } : read;
  }, [enabled, needsRead, supplied, read]);

  const priced = useMemo(() => {
    if (solverInfo === undefined) return undefined;
    // The chain only matters when a per-chain amount could apply.
    if (solverInfo.swapGasFees?.length && marketChainId === undefined) return undefined;
    try {
      return { fees: calculateStaticSolverFees(solverInfo, marketChainId ?? null) };
    } catch (error) {
      return { error: normalizeSymmError(error) };
    }
  }, [solverInfo, marketChainId]);

  const error = readError ?? priced?.error;
  return {
    solverInfo: error ? undefined : solverInfo,
    staticSolverFees: priced?.fees,
    error,
    errorUpdatedAt: readError ? query.errorUpdatedAt : priced?.error ? query.dataUpdatedAt : undefined,
  };
}
