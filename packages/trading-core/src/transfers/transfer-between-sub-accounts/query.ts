import type { Config } from "../../core/config";
import type { Compute, ConfigKeyParameter } from "../../shared/types/properties";
import type { QueryParameter, SymmioQueryOptions } from "../../shared/types/query";
import { filterQueryOptions } from "../../shared/utils/query";
import { previewSubAccountTransfer } from "./preview-sub-account-transfer";
import { transferBetweenSubAccounts } from "./transfer-between-sub-accounts";
import type {
  PreviewSubAccountTransferParameters,
  PreviewSubAccountTransferReturnType,
  TransferBetweenSubAccountsParameters,
  TransferBetweenSubAccountsReturnType,
} from "./types";

/** Data returned by the {@link previewSubAccountTransfer} query. */
export type PreviewSubAccountTransferData = PreviewSubAccountTransferReturnType;

/**
 * Query key for {@link previewSubAccountTransfer}.
 *
 * @param options - The preview parameters, plus the chain-config fingerprint.
 * @returns A stable key; a key with only `configKey` matches every preview on that config.
 */
export function getPreviewSubAccountTransferQueryKey(
  options: Compute<Partial<PreviewSubAccountTransferParameters> & ConfigKeyParameter> = {},
) {
  return ["previewSubAccountTransfer", filterQueryOptions(options)] as const;
}

/** Query key type for {@link previewSubAccountTransfer}. */
export type PreviewSubAccountTransferQueryKey = ReturnType<typeof getPreviewSubAccountTransferQueryKey>;

/** Options accepted by {@link previewSubAccountTransferQueryOptions}. */
export type PreviewSubAccountTransferOptions = Compute<
  PreviewSubAccountTransferParameters &
    QueryParameter<
      PreviewSubAccountTransferData,
      Error,
      PreviewSubAccountTransferData,
      PreviewSubAccountTransferQueryKey
    >
>;

/** TanStack options returned by {@link previewSubAccountTransferQueryOptions}. */
export type PreviewSubAccountTransferQueryOptions = SymmioQueryOptions<
  PreviewSubAccountTransferData,
  Error,
  PreviewSubAccountTransferData,
  PreviewSubAccountTransferQueryKey
>;

/**
 * Build TanStack Query options for {@link previewSubAccountTransfer}.
 *
 * @param config - The SDK config.
 * @param options - Source, target, optional amount and signer, and query overrides.
 * @returns Options to pass to `useQuery`.
 */
export function previewSubAccountTransferQueryOptions(
  config: Config,
  options: PreviewSubAccountTransferOptions,
): PreviewSubAccountTransferQueryOptions {
  return {
    ...options.query,
    queryKey: getPreviewSubAccountTransferQueryKey({
      chainId: options.chainId,
      source: options.source,
      target: options.target,
      amount: options.amount,
      from: options.from,
      targetSetup: options.targetSetup,
      configKey: config.getChainConfigKey(options.chainId),
    }),
    enabled: options.query?.enabled ?? true,
    queryFn: () =>
      previewSubAccountTransfer(config, {
        chainId: options.chainId,
        source: options.source,
        target: options.target,
        amount: options.amount,
        from: options.from,
        targetSetup: options.targetSetup,
      }),
  };
}

/**
 * Build TanStack Mutation options for {@link transferBetweenSubAccounts}.
 * Retries are disabled: a retry would request new solver approvals and could
 * relay the transfer twice. Resume a lost response with `resubmitGaslessRequest`.
 *
 * @param config - The SDK config.
 * @returns Options to pass to `useMutation`.
 */
export function transferBetweenSubAccountsMutationOptions(config: Config) {
  return {
    mutationKey: ["transferBetweenSubAccounts"] as const,
    mutationFn: (variables: TransferBetweenSubAccountsParameters): Promise<TransferBetweenSubAccountsReturnType> =>
      transferBetweenSubAccounts(config, variables),
    retry: false as const,
  };
}
