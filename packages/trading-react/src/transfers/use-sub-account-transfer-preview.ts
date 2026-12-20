"use client";

import {
  previewSubAccountTransferQueryOptions,
  type ConfigParameter,
  type PreviewSubAccountTransferData,
  type PreviewSubAccountTransferOptions,
} from "@symmio/trading-core";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type { Address } from "viem";
import { normalizeSymmError } from "../errors/normalize-symm-error";
import type { SymmioRequestError } from "../errors/symmio-request-error";
import { useSymmioChainId } from "../provider/use-symmio-chain-id";
import { useSymmioConfig } from "../provider/use-symmio-config";

/**
 * Parameters for {@link useSubAccountTransferPreview}. `source` and `target` may
 * be omitted while the user is still picking; the query stays disabled until both are set.
 */
export type UseSubAccountTransferPreviewParameters = Omit<PreviewSubAccountTransferOptions, "source" | "target"> &
  ConfigParameter & {
    /** The sub-account the amount leaves. */
    source?: Address;
    /** The sub-account that receives it. */
    target?: Address;
  };

/** Return type of {@link useSubAccountTransferPreview}. */
export type UseSubAccountTransferPreviewReturnType = UseQueryResult<PreviewSubAccountTransferData, SymmioRequestError>;

/**
 * Preview a transfer between two sub-accounts of the same owner: the Max, both
 * operational fees, what the target receives, and every blocker — see
 * `previewSubAccountTransfer`. Omit `amount` to preview Max.
 *
 * The fees are a quote and can change before execution; refetch shortly before
 * sending (`query.refetchInterval`), and treat a failed read as unknown, never as zero.
 *
 * @example
 * ```tsx
 * const preview = useSubAccountTransferPreview({ source, target, amount, from: sessionKey });
 * const canSend = preview.data?.blockers.length === 0;
 * ```
 */
export function useSubAccountTransferPreview(
  parameters: UseSubAccountTransferPreviewParameters = {},
): UseSubAccountTransferPreviewReturnType {
  const config = useSymmioConfig(parameters);
  const chainId = useSymmioChainId();
  const { source, target } = parameters;
  const ready = source !== undefined && target !== undefined;
  const options = previewSubAccountTransferQueryOptions(config, {
    ...parameters,
    chainId: parameters.chainId ?? chainId,
    source: source ?? "0x",
    target: target ?? "0x",
    query: { ...parameters.query, enabled: ready && (parameters.query?.enabled ?? true) },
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
  }) as UseSubAccountTransferPreviewReturnType;
}
