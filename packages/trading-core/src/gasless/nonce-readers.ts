import type { PublicClient } from "viem";
import type { Config } from "../core/config";
import { gaslessLayerAbi } from "../symmio-contracts/abi/v0.8.6/gasless-layer";
import { instantLayerAbi } from "../symmio-contracts/abi/v0.8.6/instant-layer";
import type { GetInstantLayerNonceParameters } from "../symmio-contracts/instant-layer/actions/get-instant-layer-nonce";
import type { GetGaslessWalletNonceParameters } from "./get-gasless-wallet-nonce/get-gasless-wallet-nonce";
import { resolveGaslessService } from "./resolve-gasless";
import { assertGaslessWalletId } from "./wallet-id";

/** Reconciliation reads must use the exact block whose timestamp was verified. @internal */
export interface NonceReadBlock {
  client: PublicClient;
  blockNumber: bigint;
}

/** The InstantLayer nonce, optionally pinned to a verified block. @internal */
export function readInstantLayerNonce(
  config: Config,
  parameters: GetInstantLayerNonceParameters,
  block?: NonceReadBlock,
) {
  const { chainId, account } = parameters;
  const { addresses } = config.getChainConfig(chainId);
  const client = block?.client ?? config.getClient({ chainId });
  return client.readContract({
    address: addresses.instantLayerAddress,
    abi: instantLayerAbi,
    functionName: "nonces",
    args: [account],
    ...(block && { blockNumber: block.blockNumber }),
  });
}

/** The wallet nonce, optionally pinned to a verified block. @internal */
export function readGaslessWalletNonce(
  config: Config,
  parameters: GetGaslessWalletNonceParameters,
  block?: NonceReadBlock,
) {
  const { chainId, owner, account } = parameters;
  const walletId = assertGaslessWalletId(parameters.walletId ?? 0n);
  const gasless = resolveGaslessService(config, { chainId });
  const client = block?.client ?? config.getClient({ chainId });
  return client.readContract({
    address: gasless.gaslessLayerAddress,
    abi: gaslessLayerAbi,
    functionName: "walletOperationNonces",
    args: [owner, walletId, account],
    ...(block && { blockNumber: block.blockNumber }),
  });
}
