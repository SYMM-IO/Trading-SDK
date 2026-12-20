import {
  encodeFunctionData,
  getAbiItem,
  isAddressEqual,
  toFunctionSelector,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import type { Config } from "../../core/config";
import { getCachedDelegatorAccount } from "../../gasless/delegation-preflight";
import { getGaslessFeeQuote } from "../../gasless/get-gasless-fee-quote/get-gasless-fee-quote";
import type { GaslessFeeQuote } from "../../gasless/types";
import { SymmError } from "../../shared/errors/symm-error";
import { buildSignedOperation, generateSalt } from "../../solvers/instant-open/shared/operations";
import type { SignedOperation } from "../../solvers/instant-open/shared/types";
import { accountLayerAbi } from "../../symmio-contracts/abi/v0.8.6/account-layer";
import { symmioAbi } from "../../symmio-contracts/abi/v0.8.6/symmio";
import { getAccountBalanceOf } from "../../symmio-contracts/account-layer/actions/get-account-balance-of";
import { getSubAccount } from "../../symmio-contracts/account-layer/actions/get-sub-account";
import { getSelectorTimelock } from "../../symmio-contracts/account-layer/get-selector-timelock";
import { resolveTimelockRootAccount } from "../../symmio-contracts/account-layer/resolve-timelock-root-account";
import type { SignedTimelockApproval, SingleUpnlSig } from "../../symmio-contracts/account-layer/types";
import { getIsDelegationActive } from "../../symmio-contracts/instant-layer/actions/get-is-delegation-active";
import { getOperationalFeeAllowance } from "../../symmio-contracts/symmio/actions/get-operational-fee-allowance";
import { encodeTimelockedCoreCall } from "../../timelock/approval";
import type { TargetSetup } from "./target-setup";
import { checkAllocation, readAllocationHeadroom } from "./transfer-allocation";
import type { SubAccountTransferBlocker, SubAccountTransferFees } from "./types";

/** The workflow label a transfer relays under by default. @internal */
export const SUB_ACCOUNT_TRANSFER_OPERATION_TYPE = "subAccountTransfer";

/** AccountLayer `_call`: the entry point a session key needs delegated for both steps. @internal */
export const ACCOUNT_LAYER_CALL_SELECTOR = toFunctionSelector(
  getAbiItem({ abi: accountLayerAbi, name: "_call" }),
).toLowerCase() as Hex;
/** Core `internalTransfer`, timelocked on the source's root when its policy locks it. @internal */
export const INTERNAL_TRANSFER_SELECTOR = toFunctionSelector(
  getAbiItem({ abi: symmioAbi, name: "internalTransfer" }),
).toLowerCase() as Hex;
/** Core `deallocate`, timelocked on the target's root when its policy locks it. @internal */
export const DEALLOCATE_SELECTOR = toFunctionSelector(
  getAbiItem({ abi: symmioAbi, name: "deallocate" }),
).toLowerCase() as Hex;

/** Stands in for the uPnL signature in fee quotes: `previewFeeQuote` prices calls by selector and never executes them. @internal */
export const PLACEHOLDER_UPNL_SIG: SingleUpnlSig = {
  reqId: "0x",
  timestamp: 0n,
  upnl: 0n,
  gatewaySignature: "0x",
  sigs: { signature: 0n, owner: zeroAddress, nonce: zeroAddress },
};

/** Core `internalTransfer(target, amount)`: source free balance → target allocated balance. @internal */
export function encodeInternalTransfer(target: Address, amount: bigint): Hex {
  return encodeFunctionData({ abi: symmioAbi, functionName: "internalTransfer", args: [target, amount] });
}

/** Core `deallocate(amount, upnlSig)`: target allocated balance → target free balance. @internal */
export function encodeDeallocate(amount: bigint, upnlSig: SingleUpnlSig): Hex {
  return encodeFunctionData({ abi: symmioAbi, functionName: "deallocate", args: [amount, upnlSig] });
}

/**
 * One transfer step as the relayer carries it:
 * `executeTimelockOp(approvals, _call(account, [coreCall]))`. The wrapper is the
 * only relayable route for these Core calls; an unlocked call passes with no
 * approvals.
 *
 * @internal
 */
export function encodeSubAccountTransferStep(
  account: Address,
  coreCallData: Hex,
  approvals: readonly SignedTimelockApproval[],
): Hex {
  return encodeFunctionData({
    abi: accountLayerAbi,
    functionName: "executeTimelockOp",
    args: [[...approvals], encodeTimelockedCoreCall(account, coreCallData)],
  });
}

/** What the chain says about the two accounts, read once per attempt. @internal */
export interface SubAccountTransferState {
  owner: Address;
  sourceRoot: Address;
  targetRoot: Address;
  /** Source free balance (Core `balanceOf`), 18-decimal. */
  freeBalance: bigint;
  /** Net of reserved opening fees. Absent on deployments without the view. */
  headroom: bigint | undefined;
  /** The unlocker of each step's Core selector; `zeroAddress` when unlocked. */
  unlockers: { source: Address; target: Address };
  /** Problems that make any amount fail, found by the reads. */
  blockers: SubAccountTransferBlocker[];
}

/**
 * Read both accounts and report the structural blockers: same account, missing
 * account, owner or core mismatch or a timelocked `_call`. Check the signer
 * only after resolving the actual calls and receiver grants.
 *
 * @internal
 */
export async function readSubAccountTransferState(
  config: Config,
  parameters: { chainId: number; source: Address; target: Address },
): Promise<SubAccountTransferState | { blockers: SubAccountTransferBlocker[]; owner?: undefined }> {
  const { chainId, source, target } = parameters;
  if (isAddressEqual(source, target)) return { blockers: [{ code: "SAME_ACCOUNT" }] };

  const chain = config.getChainConfig(chainId);
  const [sourceDetail, targetDetail] = await Promise.all([
    getSubAccount(config, { chainId, account: source }),
    getSubAccount(config, { chainId, account: target }),
  ]);
  const missing: SubAccountTransferBlocker[] = [];
  if (!sourceDetail.isExists) missing.push({ code: "ACCOUNT_NOT_FOUND", account: source });
  if (!targetDetail.isExists) missing.push({ code: "ACCOUNT_NOT_FOUND", account: target });
  if (missing.length > 0) return { blockers: missing };

  const blockers: SubAccountTransferBlocker[] = [];
  if (!isAddressEqual(sourceDetail.owner, targetDetail.owner)) blockers.push({ code: "OWNER_MISMATCH" });
  const core = chain.addresses.symmioAddress;
  if (!isAddressEqual(sourceDetail.symmioCore, core) || !isAddressEqual(targetDetail.symmioCore, core))
    blockers.push({ code: "CORE_MISMATCH" });
  if (blockers.length > 0) return { blockers };

  const owner = sourceDetail.owner;
  const [sourceRoot, targetRoot, freeBalance, headroom] = await Promise.all([
    resolveTimelockRootAccount(config, { chainId, account: source }),
    resolveTimelockRootAccount(config, { chainId, account: target }),
    getAccountBalanceOf(config, { chainId, account: source }),
    readAllocationHeadroom(config, chainId, target),
  ]);

  const [sourceLock, targetLock, sourceOuter, targetOuter] = await Promise.all([
    getSelectorTimelock(config, { chainId, account: sourceRoot, selector: INTERNAL_TRANSFER_SELECTOR }),
    getSelectorTimelock(config, { chainId, account: targetRoot, selector: DEALLOCATE_SELECTOR }),
    getSelectorTimelock(config, { chainId, account: sourceRoot, selector: ACCOUNT_LAYER_CALL_SELECTOR }),
    getSelectorTimelock(config, { chainId, account: targetRoot, selector: ACCOUNT_LAYER_CALL_SELECTOR }),
  ]);
  if (!isAddressEqual(sourceOuter.unlocker, zeroAddress))
    blockers.push({ code: "TIMELOCK_OUTER_CALL_LOCKED", account: source });
  if (!isAddressEqual(targetOuter.unlocker, zeroAddress))
    blockers.push({ code: "TIMELOCK_OUTER_CALL_LOCKED", account: target });

  return {
    owner,
    sourceRoot,
    targetRoot,
    freeBalance,
    headroom,
    unlockers: { source: sourceLock.unlocker, target: targetLock.unlocker },
    blockers,
  };
}

/** Whether {@link readSubAccountTransferState} could read the full state. @internal */
export function isFullTransferState(
  state: SubAccountTransferState | { blockers: SubAccountTransferBlocker[]; owner?: undefined },
): state is SubAccountTransferState {
  return state.owner !== undefined;
}

/**
 * Build both transfers and the optional receiver setup. Fee quotes use them with no approvals and the
 * placeholder uPnL signature; the transfer builds them again with the real ones.
 *
 * @internal
 */
export function buildSubAccountTransferOperations(parameters: {
  signer: Address;
  accountLayer: Address;
  source: Address;
  target: Address;
  setup?: TargetSetup;
  /** Reuse the exact owner-signed operation, including its random salt. Quotes omit it. */
  grantOperation?: SignedOperation;
  transferAmount: bigint;
  upnlSig: SingleUpnlSig;
  approvals: {
    source: readonly SignedTimelockApproval[];
    target: readonly SignedTimelockApproval[];
    fee?: readonly SignedTimelockApproval[];
  };
  deadline: bigint;
  nonces: { source: bigint; target: bigint };
}): SignedOperation[] {
  const { signer, accountLayer, source, target, transferAmount, upnlSig, approvals, deadline, nonces } = parameters;
  const step = (account: Address, coreCall: Hex, stepApprovals: readonly SignedTimelockApproval[], nonce: bigint) =>
    buildSignedOperation({
      signer,
      target: accountLayer,
      callData: encodeSubAccountTransferStep(account, coreCall, stepApprovals),
      signerAccount: account,
      deadline,
      nonce,
      salt: generateSalt(),
    });
  const setup = parameters.setup;
  const operations = [step(source, encodeInternalTransfer(target, transferAmount), approvals.source, nonces.source)];
  let nonce = nonces.target;
  const append = (entry: { signer: Address; target: Address; callData: Hex }) => {
    operations.push(buildSignedOperation({ ...entry, signerAccount: target, deadline, nonce: nonce++ }));
  };
  if (parameters.grantOperation) {
    operations.push(parameters.grantOperation);
    nonce++;
  } else if (setup?.grant) append(setup.grant);
  if (setup?.fee) {
    const fee = setup.fee;
    if (isAddressEqual(fee.unlocker, zeroAddress)) append({ signer, target: fee.target, callData: fee.callData });
    else operations.push(step(target, fee.callData, approvals.fee ?? [], nonce++));
  }
  operations.push(step(target, encodeDeallocate(transferAmount, upnlSig), approvals.target, nonce++));
  if (setup?.policy) append({ ...setup.policy, target: accountLayer });
  return operations;
}

/**
 * The fee each account pays for its step: every debit component a fee quote
 * names that payer for. A payer the quote does not name pays nothing.
 *
 * @internal
 */
export function subAccountTransferFees(
  quote: GaslessFeeQuote,
  accounts: { source: Address; target: Address; setup?: TargetSetup },
): SubAccountTransferFees {
  const debitOf = (payer: Address) =>
    quote.payments
      .filter((payment) => isAddressEqual(payment.payer, payer))
      .reduce(
        (sum, payment) =>
          sum +
          payment.operationalFee18 +
          payment.depositFee18 +
          payment.walletCreationFee18 +
          payment.nativeTopUpFee18 +
          payment.nativeGasCollateral18,
        0n,
      );
  const source = debitOf(accounts.source);
  const target = debitOf(accounts.target);
  const setup = accounts.setup;
  if (!setup) return { source, target, total: source + target };
  const releaseIndex = 1 + Number(!!setup.grant) + Number(!!setup.fee);
  const release = quote.payments[releaseIndex];
  if (
    !release ||
    quote.payments.length !== releaseIndex + 1 + Number(!!setup.policy) ||
    quote.payments.some((p, i) => !isAddressEqual(p.payer, i === 0 ? accounts.source : accounts.target))
  ) {
    throw new SymmError("validation", "SUB_ACCOUNT_TRANSFER_QUOTE_INVALID", "Unexpected transfer fee routes.");
  }
  return { source, target, total: source + target, setup: target - release.operationalFee18 };
}

/**
 * Quote all fees over the batch as it will be relayed. Selector fees and payer
 * multipliers do not depend on the amount, so a provisional amount prices it.
 *
 * @internal
 */
export async function quoteSubAccountTransferFees(
  config: Config,
  parameters: {
    chainId: number;
    signer: Address;
    source: Address;
    target: Address;
    setup?: TargetSetup;
    amount: bigint;
    deadline: bigint;
  },
): Promise<SubAccountTransferFees> {
  const { chainId, signer, source, target, amount, deadline } = parameters;
  const operations = buildSubAccountTransferOperations({
    signer,
    accountLayer: config.getChainConfig(chainId).addresses.accountLayerAddress,
    source,
    target,
    setup: parameters.setup,
    transferAmount: amount,
    upnlSig: PLACEHOLDER_UPNL_SIG,
    approvals: { source: [], target: [] },
    deadline,
    nonces: { source: 1n, target: 1n },
  });
  const quote = await getGaslessFeeQuote(config, {
    chainId,
    operations: operations.map((operation) => ({ operation })),
  });
  return subAccountTransferFees(quote, { source, target, setup: parameters.setup });
}

interface TransferChecks {
  chainId: number;
  source: Address;
  target: Address;
  signer: Address;
  state: SubAccountTransferState;
  setup?: TargetSetup;
  amount: bigint;
  fees: SubAccountTransferFees;
}

/** The owner signs the grant. Policy installation always has its own preceding, scoped grant.
 * InstantLayer unwraps executeTimelockOp to _call, but a direct Core call uses its own selector. */
async function delegationBlockers(
  config: Config,
  { chainId, source, target, signer, state, setup }: TransferChecks,
): Promise<SubAccountTransferBlocker[]> {
  if (isAddressEqual(signer, state.owner)) return [];
  const checks = await Promise.all(
    [source, target].map(async (account) => {
      const receiving = isAddressEqual(account, target);
      const required: Hex[] = [ACCOUNT_LAYER_CALL_SELECTOR];
      if (receiving && setup?.fee && isAddressEqual(setup.fee.unlocker, zeroAddress)) {
        required.push(setup.fee.callData.slice(0, 10) as Hex);
      }
      const outstanding = required.filter(
        (selector) =>
          !(receiving && setup?.sessionSelectors.some((grant) => grant.toLowerCase() === selector.toLowerCase())),
      );
      if (!outstanding.length) return [];
      const canonical = await getCachedDelegatorAccount(config, chainId, account);
      const active = await Promise.all(
        outstanding.map((selector) =>
          getIsDelegationActive(config, { chainId, account: canonical, delegate: signer, selector }),
        ),
      );
      const selectors = outstanding.filter((_, index) => !active[index]);
      return selectors.length ? [{ code: "SIGNER_NOT_DELEGATED" as const, account, selectors }] : [];
    }),
  );
  return checks.flat();
}

/** The preview and write share one check over the resolved setup, quote and signer. */
export async function subAccountTransferBlockers(
  config: Config,
  input: TransferChecks,
): Promise<SubAccountTransferBlocker[]> {
  const { state, fees, source, target, chainId, amount } = input;
  const amountErrors: SubAccountTransferBlocker[] = [];
  if (amount > state.freeBalance)
    amountErrors.push({ code: "INSUFFICIENT_FREE_BALANCE", freeBalance: state.freeBalance });
  if (amount <= fees.total) amountErrors.push({ code: "AMOUNT_NOT_ABOVE_FEES", minimumAmount: fees.total + 1n });
  const [delegation, allocation, allowance] = await Promise.all([
    delegationBlockers(config, input),
    amountErrors.length || state.blockers.length
      ? []
      : checkAllocation(config, chainId, source, target, amount - fees.source, state.headroom),
    subAccountTransferAllowanceBlockers(config, input),
  ]);
  return [...state.blockers, ...delegation, ...amountErrors, ...allocation, ...allowance];
}

/** Allowance checks: each payer must allow at least its own fee. @internal */
async function subAccountTransferAllowanceBlockers(
  config: Config,
  parameters: { chainId: number; source: Address; target: Address; fees: SubAccountTransferFees; setup?: TargetSetup },
): Promise<SubAccountTransferBlocker[]> {
  const { chainId, source, target, fees } = parameters;
  const checks = await Promise.all(
    (
      [
        [source, fees.source],
        [target, fees.target],
      ] as const
    ).map(async ([account, required]) => {
      if (required === 0n) return null;
      const allowance =
        account === target && parameters.setup?.fee
          ? parameters.setup.fee.allowance
          : (await getOperationalFeeAllowance(config, { chainId, payer: account })).allowance;
      return allowance < required ? ({ code: "FEE_ALLOWANCE_TOO_LOW", account, required, allowance } as const) : null;
    }),
  );
  return checks.filter((check): check is NonNullable<typeof check> => check !== null);
}
