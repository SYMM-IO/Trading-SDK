"use client";

import { useMutation, type MutationKey, type UseMutationResult } from "@tanstack/react-query";
import { SymmioRequestError } from "../errors/symmio-request-error";
import { shouldRefreshWriteReads } from "./should-refresh-write-reads";

interface WriteMutationOptions<Result, Variables> {
  mutationKey: MutationKey;
  mutationFn: (variables: Variables) => Promise<Result>;
  /** A verified hashless success has no result. A broadcast-only result still has its hash. */
  refresh: (result: Result | undefined, variables: Variables) => void;
  retry: false;
}

/**
 * Keep the refresh in the write's own closure. TanStack updates a pending mutation's
 * lifecycle callbacks on rerender, which can move the refresh to a different account
 * or deployment. A successful relay can still reject when its final hash is missing.
 * @internal
 */
export function useWriteMutation<Result, Variables>({
  mutationFn,
  refresh,
  ...options
}: WriteMutationOptions<Result, Variables>): UseMutationResult<Result, SymmioRequestError, Variables> {
  return useMutation<Result, SymmioRequestError, Variables>({
    ...options,
    mutationFn: async (variables) => {
      let result: Result;
      try {
        result = await mutationFn(variables);
      } catch (error) {
        if (error instanceof SymmioRequestError && shouldRefreshWriteReads(error)) refresh(undefined, variables);
        throw error;
      }
      refresh(result, variables);
      return result;
    },
  });
}
