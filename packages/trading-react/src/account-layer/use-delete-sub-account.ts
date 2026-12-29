"use client";

import {
  deleteSubAccountMutationOptions,
  getSubAccountsCountOfUserQueryKey,
  getUserSubAccountsAddressesQueryKey,
  getUserSubAccountsQueryKey,
  type DeleteSubAccountParameters,
} from "@symmio/trading-core";
import { useMutation, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import { useConnection } from "wagmi";
import { normalizeProtectedWriteError } from "../errors/normalize-protected-write-error";
import { normalizeSymmError } from "../errors/normalize-symm-error";
import type { SymmioRequestError } from "../errors/symmio-request-error";
import { useSymmioChainId } from "../provider/use-symmio-chain-id";
import { useSymmioConfig } from "../provider/use-symmio-config";
import { resolveWriteResult, type AutomaticTimelockWriteParameters, type WriteResult } from "../transactions";
import { shouldRefreshWriteReads } from "../transactions/should-refresh-write-reads";
import { predicateMatch } from "../utils";
import { useAutomaticTimelock } from "./use-automatic-timelock";

/**
 * Parameters for {@link useDeleteSubAccount}.
 */
export type UseDeleteSubAccountParameters = AutomaticTimelockWriteParameters;

/**
 * Result returned by the {@link useDeleteSubAccount} mutation.
 */
export type DeleteSubAccountResult = WriteResult;

/** Return type of {@link useDeleteSubAccount}. */
export type UseDeleteSubAccountReturnType = UseMutationResult<
  DeleteSubAccountResult,
  SymmioRequestError,
  DeleteSubAccountParameters
>;

/**
 * Submit a `deleteSubAccount` transaction. Deletion is irreversible and only
 * succeeds once the subaccount has no virtual accounts, zero balance, no open
 * positions, and no pending quotes (the call reverts otherwise). On success, the
 * connected user's `getUserSubAccounts`, `getUserSubAccountsAddresses`, and
 * `getSubAccountsCountOfUser` queries are invalidated so mounted lists refetch
 * without the removed subaccount.
 *
 * @example
 * ```tsx
 * const { mutate, status, error } = useDeleteSubAccount();
 * <button onClick={() => mutate({ subAccount: "0xsub…" })}>Delete</button>
 * ```
 */
export function useDeleteSubAccount(parameters: UseDeleteSubAccountParameters = {}): UseDeleteSubAccountReturnType {
  const config = useSymmioConfig(parameters);
  const chainId = useSymmioChainId();
  const { address } = useConnection();
  const queryClient = useQueryClient();
  const automaticTimelock = useAutomaticTimelock(config, parameters.automaticTimelock);

  const base = deleteSubAccountMutationOptions(config);

  return useMutation<DeleteSubAccountResult, SymmioRequestError, DeleteSubAccountParameters>({
    mutationKey: base.mutationKey,
    mutationFn: async (variables) => {
      let authorization = variables.timelock;
      try {
        const resolvedChainId = variables.chainId ?? chainId;
        authorization = await automaticTimelock(variables, {
          account: variables.subAccount,
          chainId: resolvedChainId,
          functionName: "deleteSubAccount",
          explicit: authorization,
        });
        const hash = await base.mutationFn({
          ...variables,
          chainId: resolvedChainId,
          ...(authorization ? { timelock: authorization } : {}),
        });
        const result = resolveWriteResult(config, hash, {
          chainId: resolvedChainId,
          waitForReceipt: parameters.waitForReceipt,
          confirmations: parameters.confirmations,
        });
        const settled = await result;
        automaticTimelock.finish(variables, settled);
        return settled;
      } catch (err) {
        automaticTimelock.fail(variables, err);
        throw authorization ? normalizeProtectedWriteError(err, authorization) : normalizeSymmError(err);
      }
    },
    onSettled: (_result, error) => {
      if (!shouldRefreshWriteReads(error)) return;
      const partial = address ? { user: address } : undefined;
      void queryClient.invalidateQueries({ predicate: predicateMatch(getUserSubAccountsQueryKey, partial) });
      void queryClient.invalidateQueries({ predicate: predicateMatch(getUserSubAccountsAddressesQueryKey, partial) });
      void queryClient.invalidateQueries({ predicate: predicateMatch(getSubAccountsCountOfUserQueryKey, partial) });
    },
  });
}
