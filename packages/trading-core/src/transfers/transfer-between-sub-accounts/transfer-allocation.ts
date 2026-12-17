import type { Address } from "viem";
import type { Config } from "../../core/config";
import { symmioAbi } from "../../symmio-contracts/abi/v0.8.6/symmio";
import type { SubAccountTransferBlocker } from "./types";

function revertedWith(error: unknown, reason: string): boolean {
  // A client injected by the host can use a separate copy of viem. Compare
  // the typed revert and exact reason, never the outer transport message.
  const revert = error instanceof Error && error.name === "ContractFunctionExecutionError" ? error.cause : error;
  return (
    revert instanceof Error &&
    revert.name === "ContractFunctionRevertedError" &&
    "reason" in revert &&
    revert.reason === reason
  );
}

/** Read the same balance as Core.internalTransfer. An older diamond needs an amount-specific simulation. */
export async function readAllocationHeadroom(
  config: Config,
  chainId: number,
  target: Address,
): Promise<bigint | undefined> {
  const client = config.getClient({ chainId });
  const address = config.getChainConfig(chainId).addresses.symmioAddress;
  const [effective, limit] = await Promise.all([
    client
      .readContract({ address, abi: symmioAbi, functionName: "effectiveAllocatedBalance", args: [target] })
      .catch((error: unknown) => {
        if (revertedWith(error, "Diamond: Function does not exist")) return undefined;
        throw error;
      }),
    client.readContract({ address, abi: symmioAbi, functionName: "getBalanceLimitPerUser" }),
  ]);
  if (effective === undefined) return undefined;
  return limit > effective ? limit - effective : 0n;
}

/** An eth_call from the source reproduces Core's allocation check without a wallet or a signed operation. */
export async function checkAllocation(
  config: Config,
  chainId: number,
  source: Address,
  target: Address,
  amount: bigint,
  headroom: bigint | undefined,
): Promise<SubAccountTransferBlocker[]> {
  if (headroom !== undefined) return amount > headroom ? [{ code: "TARGET_ALLOCATION_LIMIT", headroom }] : [];
  try {
    await config.getClient({ chainId }).simulateContract({
      address: config.getChainConfig(chainId).addresses.symmioAddress,
      abi: symmioAbi,
      functionName: "internalTransfer",
      account: source,
      args: [target, amount],
    });
    return [];
  } catch (error) {
    if (revertedWith(error, "AccountFacet: Allocated balance limit reached"))
      return [{ code: "TARGET_ALLOCATION_LIMIT" }];
    throw error;
  }
}
