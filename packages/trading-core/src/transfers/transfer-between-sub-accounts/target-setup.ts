import {
  decodeFunctionData,
  encodeFunctionData,
  getAbiItem,
  isAddressEqual,
  toFunctionSelector,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import type { Config } from "../../core/config";
import { resolveGaslessService } from "../../gasless/resolve-gasless";
import { SymmError } from "../../shared/errors/symm-error";
import { accountLayerAbi } from "../../symmio-contracts/abi/v0.8.6/account-layer";
import { instantLayerAbi } from "../../symmio-contracts/abi/v0.8.6/instant-layer";
import { symmioAbi } from "../../symmio-contracts/abi/v0.8.6/symmio";
import { getSelectorTimelock } from "../../symmio-contracts/account-layer/get-selector-timelock";
import type { SubAccountTransferSetup } from "./types";

const setupSelector = toFunctionSelector(getAbiItem({ abi: accountLayerAbi, name: "setupTimelocks" }));

/** Each optional write is encoded once and shared between both quotes and signing. */
export interface TargetSetup {
  grant?: { target: Address; signer: Address; callData: Hex };
  fee?: { target: Address; callData: Hex; unlocker: Address; allowance: bigint };
  policy?: { signer: Address; callData: Hex };
  /** Only selectors granted to the actual receiving signer, never a sibling delegate. */
  sessionSelectors: readonly Hex[];
}

function invalid(reason: string): never {
  throw new SymmError("validation", "SUB_ACCOUNT_TRANSFER_SETUP_INVALID", reason);
}

/** Resolve only the requested grants and approval. The setup signer is needed only for a write. */
export async function resolveTargetSetup(
  config: Config,
  input: {
    chainId: number;
    owner: Address;
    target: Address;
    root: Address;
    signer: Address;
    deadline: bigint;
    setup?: SubAccountTransferSetup;
    preview?: boolean;
  },
): Promise<TargetSetup | undefined> {
  const { setup, chainId, target, root, owner, signer, deadline } = input;
  if (!setup) return undefined;
  const { addresses } = config.getChainConfig(chainId);
  const account = { addr: target, isPartyB: false };
  const now = BigInt(Math.floor(Date.now() / 1000));
  const grants: {
    account: typeof account;
    delegatedSigner: Address;
    selectors: readonly Hex[];
    expiryTimestamp: bigint;
  }[] = [];
  // Use the same snapshot for grant encoding and preflight, even across asynchronous reads.
  const result: TargetSetup = { sessionSelectors: [...(setup.sessionGrant?.selectors ?? [])] };
  if (setup.sessionGrant) {
    if (isAddressEqual(signer, owner)) invalid("A session grant must name a delegate other than the owner.");
    grants.push({
      account,
      delegatedSigner: signer,
      selectors: result.sessionSelectors,
      expiryTimestamp: now + BigInt(setup.sessionGrant.durationSeconds),
    });
  }
  if (setup.additionalGrant) {
    const { delegate, selectors, durationSeconds } = setup.additionalGrant;
    if (isAddressEqual(delegate, signer)) invalid("Additional delegate must differ from the session key.");
    grants.push({ account, delegatedSigner: delegate, selectors, expiryTimestamp: now + BigInt(durationSeconds) });
  }
  if (setup.policy) {
    const { callData } = setup.policy;
    const decoded = decodeFunctionData({ abi: accountLayerAbi, data: callData });
    if (
      decoded.functionName !== "setupTimelocks" ||
      !isAddressEqual(root, target) ||
      !isAddressEqual(decoded.args[0], target) ||
      encodeFunctionData({ abi: accountLayerAbi, functionName: "setupTimelocks", args: decoded.args }) !== callData
    )
      invalid("The policy must configure the receiving root account.");
    // The preview prices only the selector and payer. Never create a key for a read.
    const temporary = setup.policy.signer ?? (input.preview ? target : undefined);
    if (!temporary || isAddressEqual(temporary, signer) || (!input.preview && deadline > now + 300n))
      invalid("Provide a distinct setup signer and a deadline within five minutes.");
    grants.push({ account, delegatedSigner: temporary, selectors: [setupSelector], expiryTimestamp: deadline });
    result.policy = { signer: temporary, callData };
  }
  if (grants.length) {
    const seen = new Set<string>();
    for (const grant of grants) {
      const delegate = grant.delegatedSigner.toLowerCase();
      if (
        seen.has(delegate) ||
        delegate === zeroAddress ||
        isAddressEqual(grant.delegatedSigner, owner) ||
        !grant.selectors.length ||
        grant.expiryTimestamp <= now
      )
        invalid("Each grant needs a distinct delegate, selectors and a future expiry.");
      seen.add(delegate);
    }
    const callData =
      grants.length === 1
        ? encodeFunctionData({ abi: instantLayerAbi, functionName: "grantDelegation", args: [grants[0]!] })
        : encodeFunctionData({ abi: instantLayerAbi, functionName: "grantDelegations", args: [grants] });
    result.grant = { signer: owner, target: addresses.instantLayerAddress, callData };
  }
  if (setup.feeAllowance !== undefined) {
    const gateway = resolveGaslessService(config, { chainId }).gaslessLayerAddress;
    const callData = encodeFunctionData({
      abi: symmioAbi,
      functionName: "approveOperationalFee",
      args: [[gateway], [setup.feeAllowance]],
    });
    const { unlocker } = await getSelectorTimelock(config, {
      chainId,
      account: root,
      selector: callData.slice(0, 10) as Hex,
    });
    result.fee = { callData, target: addresses.symmioAddress, unlocker, allowance: setup.feeAllowance };
  }
  return result;
}
