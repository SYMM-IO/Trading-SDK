import { isAddressEqual, zeroAddress, type Address, type Hex } from "viem";
import type { Config } from "../../core/config";
import { assertGaslessGatewayCoherence } from "../../gasless/assert-gateway-coherence";
import type { ResolvedGaslessInstantEntry } from "../../gasless/batch/resolve-gasless-batch";
import { GASLESS_SIGNATURE_LIFETIME_SECONDS } from "../../gasless/constants";
import { getGaslessDeploymentKey } from "../../gasless/deployment-key";
import { formatGaslessOperation } from "../../gasless/format-gasless-operation";
import { getGaslessFeeQuote } from "../../gasless/get-gasless-fee-quote/get-gasless-fee-quote";
import { postGaslessSubmit, resolveGaslessHttp } from "../../gasless/http";
import { resolveGaslessIdempotencyKey } from "../../gasless/idempotency-key";
import {
  blocksGaslessNonceStream,
  gaslessInstantNonceStreamKey,
  getGaslessPendingAcceptance,
  readGaslessStreamNonce,
  submitOnGaslessNonceStreams,
  withGaslessNonceLocks,
} from "../../gasless/nonce-lock";
import { signGaslessBatchOperations } from "../../gasless/relay-gasless-batch/sign-gasless-batch";
import { resolveGaslessService } from "../../gasless/resolve-gasless";
import { toGaslessSubmitReceipt } from "../../gasless/to-gasless-submit-receipt";
import { toGaslessWalletIdWire } from "../../gasless/wallet-id";
import type { GaslessWireOperationAccepted, GaslessWireRelayInstantRequest } from "../../gasless/wire-types";
import { getDeallocateUpnlSig } from "../../muon/deallocate-upnl-sig/get-deallocate-upnl-sig";
import { SymmError } from "../../shared/errors/symm-error";
import { getInstantLayerEip712Domain, signSignedOperation } from "../../solvers/instant-open/shared/eip712";
import { buildSignedOperation } from "../../solvers/instant-open/shared/operations";
import { symmioAbi } from "../../symmio-contracts/abi/v0.8.6/symmio";
import type { SignedTimelockApproval } from "../../symmio-contracts/account-layer/types";
import { getInstantLayerNonce } from "../../symmio-contracts/instant-layer/actions/get-instant-layer-nonce";
import {
  createHttpTimelockApprovalProvider,
  requestTimelockApproval,
  type TimelockApprovalCapability,
  type TimelockApprovalProvider,
} from "../../timelock/approval";
import { resolveTimelockCapability } from "../../timelock/get-timelock-policy/get-timelock-policy";
import { resolveTargetSetup } from "./target-setup";
import {
  buildSubAccountTransferOperations,
  encodeDeallocate,
  encodeInternalTransfer,
  isFullTransferState,
  quoteSubAccountTransferFees,
  readSubAccountTransferState,
  SUB_ACCOUNT_TRANSFER_OPERATION_TYPE,
  subAccountTransferBlockers,
  subAccountTransferFees,
} from "./transfer-state";
import {
  SubAccountTransferBlockedError,
  type PreparedSubAccountTransfer,
  type SubAccountTransferTimelock,
  type TransferBetweenSubAccountsParameters,
  type TransferBetweenSubAccountsReturnType,
} from "./types";

/** Solver approval requests expire this long after the latest block, as the automatic timelock does. */
const APPROVAL_REQUEST_WINDOW_SECONDS = 300n;
/** MuonFunction.AccountManagement is the Core v0.8.6 category for deallocate. */
const ACCOUNT_MANAGEMENT = 1;
/** Leave time for relay simulation, queueing and execution after the last wallet prompt. */
const RELAY_WINDOW_SECONDS = 18n;

/**
 * Move **free balance from one sub-account to another** of the same owner, as
 * one atomic gasless transaction.
 *
 * The batch has two transfer operations, each signed for its own account.
 * Optional targetSetup adds missing grants and fee approval before the release
 * and installs the receiver policy last. Pass expectedFees from preview.
 *
 * 1. the source runs Core `internalTransfer(target, amount − sourceFee)`, which
 *    lands in the target's **allocated** balance;
 * 2. the target runs Core `deallocate(amount − sourceFee, uPnL)`, which moves it
 *    to the target's **free** balance.
 *
 * Each runs as `executeTimelockOp(approvals, _call(account, [coreCall]))`, the
 * relayable route for these calls. A call whose selector is timelocked gets one
 * solver approval bound to its exact calldata; an unlocked call needs none. Each
 * account pays its own operational fee after the batch executes, so `amount` is
 * what leaves the source and the target gains `amount − sourceFee − targetFee`.
 * At the source's full free balance the source ends at zero.
 *
 * In order: inputs are validated and both accounts, fees and allowances are
 * checked (a problem throws {@link SubAccountTransferBlockedError} before any
 * signature). Under both nonce locks, sign any grant and request independent
 * approvals first. Fetch fresh uPnL for the receiving step and its approval,
 * verify the exact fees, sign the remaining operations and persist via
 * `onPrepared` before the single POST.
 *
 * Gasless only: there is no wallet fallback, because two wallet transactions
 * could not be atomic. `timelock` is optional — omitted, the capability comes
 * from the selected solver's `/info` and approvals are posted to that solver.
 *
 * Fire-and-forget like {@link relayInstantOperations}: persist the receipt, then
 * follow it with `confirmGaslessRequest` (or use the React hook, which confirms).
 * After a lost response, replay `prepared.submit` with `resubmitGaslessRequest`;
 * never prepare the transfer again under a new key.
 *
 * @param config - The SDK config (must have a `getWalletClient` resolver).
 * @param parameters - Source, target, amount (18-decimal), optional signer, key, timelock settings and hooks.
 * @returns The acceptance receipt and the prepared request.
 * @throws {SubAccountTransferBlockedError} `SUB_ACCOUNT_TRANSFER_BLOCKED` with every blocker, before anything is signed.
 * @throws {SymmError} `SUB_ACCOUNT_TRANSFER_AMOUNT_INVALID` / `GASLESS_BATCH_DEADLINE_INVALID` for invalid inputs.
 * @throws {SymmError} `SUB_ACCOUNT_TRANSFER_FEE_CHANGED` when the fee moved while preparing; nothing was signed.
 * @throws {SymmError} `TIMELOCK_NOT_SUPPORTED` / `TIMELOCK_UNLOCKER_MISMATCH` when a timelocked step cannot be approved.
 * @throws {SymmError} `GASLESS_NONCE_STREAM_BUSY` when an earlier relay on either account is unaccounted for.
 * @throws {SymmApiError} `GASLESS_SUBMIT_UNCONFIRMED` when the outcome is unknown — replay `prepared.submit`.
 * @throws Approval-provider and Muon errors, and the wallet's own error when a prompt is rejected.
 *
 * @example
 * ```ts
 * import { generateGaslessIdempotencyKey, transferBetweenSubAccounts } from "@symmio/trading-core";
 *
 * const receipt = await transferBetweenSubAccounts(config, {
 *   source,
 *   target,
 *   amount: 400_000000000000000000n,
 *   from: sessionKey,
 *   idempotencyKey: generateGaslessIdempotencyKey(),
 *   onPrepared: (prepared) => store.save(prepared),
 * });
 * ```
 */
export async function transferBetweenSubAccounts(
  config: Config,
  parameters: TransferBetweenSubAccountsParameters,
): Promise<TransferBetweenSubAccountsReturnType> {
  const { source, target, amount, from, metadata, signal } = parameters;

  /** Fixed when the call starts, before any lock wait or prompt. */
  const now = BigInt(Math.floor(Date.now() / 1000));
  const maximumDeadline = now + BigInt(GASLESS_SIGNATURE_LIFETIME_SECONDS);
  const deadline = parameters.deadline ?? maximumDeadline;
  if (typeof deadline !== "bigint" || deadline <= now || deadline > maximumDeadline) {
    throw new SymmError(
      "validation",
      "GASLESS_BATCH_DEADLINE_INVALID",
      "Transfer deadline must be a future Unix timestamp within 20 minutes of this call.",
    );
  }
  if (typeof amount !== "bigint" || amount <= 0n) {
    throw new SymmError(
      "validation",
      "SUB_ACCOUNT_TRANSFER_AMOUNT_INVALID",
      "The transfer amount must be a positive 18-decimal bigint.",
    );
  }
  const callerOwnedKey = parameters.idempotencyKey !== undefined;
  const idempotencyKey = resolveGaslessIdempotencyKey(parameters.idempotencyKey);
  const sameKey = callerOwnedKey ? idempotencyKey : undefined;

  const gasless = resolveGaslessService(config, { chainId: parameters.chainId });
  const chain = config.getChainConfig(parameters.chainId);
  const chainId = chain.chainId;
  const context = resolveGaslessHttp(config, { chainId, service: "operations" });
  const operationType = parameters.operationType ?? SUB_ACCOUNT_TRANSFER_OPERATION_TYPE;

  const sourceKey = gaslessInstantNonceStreamKey(chainId, source);
  const targetKey = gaslessInstantNonceStreamKey(chainId, target);

  /** This config already saw an attempt under the same key accepted: return it instead of signing again. */
  if (sameKey !== undefined) {
    const earlier = getGaslessPendingAcceptance(config, [sourceKey, targetKey], sameKey);
    if (earlier) return earlier;
  }

  await assertGaslessGatewayCoherence(config, chainId, gasless);
  const walletClient = await config.getWalletClient({ chainId, from });
  const signer = walletClient.account.address;
  if (from && !isAddressEqual(signer, from))
    throw new SymmError("validation", "SUB_ACCOUNT_TRANSFER_SIGNER_CHANGED", "Unexpected source signer.");

  const state = await readSubAccountTransferState(config, { chainId, source, target });
  if (!isFullTransferState(state)) throw new SubAccountTransferBlockedError(state.blockers);
  const setup = await resolveTargetSetup(config, {
    chainId,
    owner: state.owner,
    target,
    root: state.targetRoot,
    signer,
    deadline,
    setup: parameters.targetSetup,
  });
  const fees = await quoteSubAccountTransferFees(config, { chainId, signer, source, target, amount, deadline, setup });
  const expected = parameters.expectedFees;
  if (
    expected &&
    (expected.source !== fees.source || expected.target !== fees.target || expected.setup !== fees.setup)
  ) {
    throw new SymmError("validation", "SUB_ACCOUNT_TRANSFER_FEE_CHANGED", "Review the updated fees before signing.");
  }
  const blockers = await subAccountTransferBlockers(config, {
    chainId,
    source,
    target,
    signer,
    state,
    amount,
    fees,
    setup,
  });
  if (blockers.length > 0) throw new SubAccountTransferBlockedError(blockers);

  const transferAmount = amount - fees.source;
  const receivedAmount = amount - fees.total;
  const sourceLocked = !isAddressEqual(state.unlockers.source, zeroAddress);
  const targetLocked = !isAddressEqual(state.unlockers.target, zeroAddress);
  const feeUnlocker = setup?.fee?.unlocker ?? zeroAddress;
  const feeLocked = !isAddressEqual(feeUnlocker, zeroAddress);
  const approvalSource =
    sourceLocked || targetLocked || feeLocked
      ? await resolveApprovalSource(config, {
          chainId,
          account: source,
          timelock: parameters.timelock,
          unlockers: [
            ...(feeLocked ? [feeUnlocker] : []),
            ...(sourceLocked ? [state.unlockers.source] : []),
            ...(targetLocked ? [state.unlockers.target] : []),
          ],
        })
      : undefined;

  /**
   * The locks span read-sign-submit on both accounts' nonce streams; the short
   * uPnL signature and approvals are fetched inside them, right before signing.
   */
  return withGaslessNonceLocks(config, [sourceKey, targetKey], async () => {
    // A concurrent attempt may have been accepted while this one queued.
    if (sameKey !== undefined) {
      const earlier = getGaslessPendingAcceptance(config, [sourceKey, targetKey], sameKey);
      if (earlier) return earlier;
    }

    const [sourceNonce, targetNonce] = await Promise.all([
      readGaslessStreamNonce(
        config,
        sourceKey,
        () => getInstantLayerNonce(config, { chainId, account: source }),
        sameKey,
      ),
      readGaslessStreamNonce(
        config,
        targetKey,
        () => getInstantLayerNonce(config, { chainId, account: target }),
        sameKey,
      ),
    ]);

    signal?.throwIfAborted();
    const clientFor = async (address: Address) => {
      if (isAddressEqual(address, signer)) return walletClient;
      const client = await config.getWalletClient({ chainId, from: address });
      if (!isAddressEqual(client.account.address, address))
        throw new SymmError("validation", "SUB_ACCOUNT_TRANSFER_SIGNER_CHANGED", "Unexpected transfer signer.");
      return client;
    };
    // This grant is independent of the balance calls. Its signature stays in memory
    // until the entire batch is ready, and its nonce stays first on the target.
    const grantOperation = setup?.grant
      ? buildSignedOperation({
          ...setup.grant,
          signerAccount: target,
          deadline,
          nonce: targetNonce + 1n,
        })
      : undefined;
    let grantSignature: Hex | undefined;
    if (grantOperation) {
      const ownerClient = await clientFor(grantOperation.signer);
      signal?.throwIfAborted();
      assertRelayWindow(deadline);
      grantSignature = await signSignedOperation(
        grantOperation,
        getInstantLayerEip712Domain(config, { chainId }),
        ownerClient,
      );
      signal?.throwIfAborted();
    }
    let earliestExpiry = deadline;
    const assertFresh = () => assertRelayWindow(earliestExpiry);
    assertFresh();
    const approvals: {
      source: SignedTimelockApproval[];
      target: SignedTimelockApproval[];
      fee: SignedTimelockApproval[];
    } = {
      fee: [],
      source: [],
      target: [],
    };
    const approvalHashes: Hex[] = [];
    const block = approvalSource ? await config.getClient({ chainId }).getBlock({ blockTag: "latest" }) : undefined;
    const approve = async (kind: keyof typeof approvals, callData: Hex) => {
      if (!approvalSource || !block) throw new Error("Missing transfer approval provider.");
      signal?.throwIfAborted();
      assertFresh();
      const receiver = kind !== "source";
      const issued = await requestTimelockApproval(config, {
        chainId,
        account: receiver ? target : source,
        rootAccount: receiver ? state.targetRoot : state.sourceRoot,
        callData,
        capability: approvalSource.capability,
        provider: approvalSource.provider,
        deadline: block.timestamp + APPROVAL_REQUEST_WINDOW_SECONDS,
        // The grant is signed but will only take effect during batch execution.
        from:
          parameters.timelock?.approvalSigner ?? (receiver && setup?.sessionSelectors.length ? state.owner : signer),
        signal,
      });
      approvals[kind].push(issued.signedApproval);
      approvalHashes.push(issued.approvalHash);
      const expiry = issued.signedApproval.approval.deadline;
      if (expiry < earliestExpiry) earliestExpiry = expiry;
      await parameters.timelock?.onApproval?.(issued);
    };
    if (feeLocked && setup?.fee) await approve("fee", setup.fee.callData);
    if (sourceLocked) await approve("source", encodeInternalTransfer(target, transferAmount));

    // Only the deallocation approval binds the short-lived attestation.
    signal?.throwIfAborted();
    assertFresh();
    const [upnlSig, validity] = await Promise.all([
      getDeallocateUpnlSig(config, { virtualAccount: target, chainId }),
      config.getClient({ chainId }).readContract({
        address: chain.addresses.symmioAddress,
        abi: symmioAbi,
        functionName: "getMuonFunctionUpnlValidTime",
        args: [ACCOUNT_MANAGEMENT],
      }),
    ]);
    const attestationExpiry = upnlSig.timestamp + validity[0];
    if (attestationExpiry < earliestExpiry) earliestExpiry = attestationExpiry;
    assertFresh();
    if (targetLocked) await approve("target", encodeDeallocate(transferAmount, upnlSig));
    signal?.throwIfAborted();
    assertFresh();

    const operations = buildSubAccountTransferOperations({
      setup,
      grantOperation,
      signer,
      accountLayer: chain.addresses.accountLayerAddress,
      source,
      target,
      transferAmount,
      upnlSig,
      approvals,
      deadline,
      nonces: { source: sourceNonce + 1n, target: targetNonce + 1n },
    });

    /** The exact batch must price as previewed: the amounts were derived from those fees. */
    const finalFees = subAccountTransferFees(
      await getGaslessFeeQuote(config, { chainId, operations: operations.map((operation) => ({ operation })) }),
      { source, target, setup },
    );
    if (finalFees.source !== fees.source || finalFees.target !== fees.target || finalFees.setup !== fees.setup) {
      throw new SymmError(
        "validation",
        "SUB_ACCOUNT_TRANSFER_FEE_CHANGED",
        "The operational fee changed while the transfer was being prepared. Nothing was submitted. Preview it again.",
      );
    }

    const unsigned = operations.filter((operation) => operation !== grantOperation);
    assertFresh();
    signal?.throwIfAborted();
    const entries: ResolvedGaslessInstantEntry[] = unsigned.map((operation) => ({
      type: "instant",
      target: operation.target,
      callData: operation.callData,
      selector: operation.callData.slice(0, 10) as Hex,
      operationType,
    }));
    const walletClients = await Promise.all(unsigned.map((operation) => clientFor(operation.signer)));
    signal?.throwIfAborted();
    const signatures = await signGaslessBatchOperations(config, {
      chainId,
      walletClients,
      entries,
      operations: unsigned,
    });
    if (grantOperation && grantSignature) signatures.splice(operations.indexOf(grantOperation), 0, grantSignature);

    signal?.throwIfAborted();
    assertFresh();
    const walletIds = operations.map(() => 0n);
    const body: GaslessWireRelayInstantRequest = {
      idempotencyKey,
      userAddress: state.owner,
      accountId: source,
      operationType,
      signedOps: operations.map(formatGaslessOperation),
      signatures,
      walletIds: walletIds.map(toGaslessWalletIdWire),
      fills: operations.map(() => []),
      flexFillerSignatures: operations.map(() => []),
      ...(metadata !== undefined ? { metadata } : {}),
    };
    const prepared: PreparedSubAccountTransfer = {
      deploymentKey: getGaslessDeploymentKey(config, { chainId }),
      chainId,
      owner: state.owner,
      source,
      target,
      amount: amount.toString(),
      transferAmount: transferAmount.toString(),
      receivedAmount: receivedAmount.toString(),
      fees: { source: fees.source.toString(), target: fees.target.toString() },
      deadline: deadline.toString(),
      approvalHashes,
      submit: { chainId, service: "operations", path: "/gateway/relay-instant", body, idempotencyKey },
    };
    await parameters.onPrepared?.(prepared);

    const receipt = await submitOnGaslessNonceStreams(
      config,
      [
        { key: sourceKey, signedNonce: sourceNonce + 1n },
        { key: targetKey, signedNonce: targetNonce + BigInt(operations.length - 1) },
      ],
      { service: "operations", chainId, deadline, idempotencyKey, callerOwnedKey },
      async () => {
        assertFresh();
        const raw = await postGaslessSubmit<GaslessWireOperationAccepted>(
          context,
          "/gateway/relay-instant",
          body,
          idempotencyKey,
        );
        return toGaslessSubmitReceipt(raw, {
          owner: state.owner,
          walletIds,
          idempotencyKey,
          protocolInstance: context.protocolInstance,
        });
      },
      blocksGaslessNonceStream,
    );
    return { ...receipt, prepared };
  });
}

/**
 * Where approvals come from: the caller's capability and provider when given,
 * otherwise the selected solver's `/info` and its `/timelock-approval` endpoint.
 * The capability's unlocker must be the one each locked selector names.
 */
async function resolveApprovalSource(
  config: Config,
  parameters: {
    chainId: number;
    account: Address;
    timelock?: SubAccountTransferTimelock;
    unlockers: readonly Address[];
  },
): Promise<{ capability: TimelockApprovalCapability; provider: TimelockApprovalProvider }> {
  const { chainId, account, timelock, unlockers } = parameters;
  const solver =
    timelock?.capability !== undefined && timelock.provider !== undefined ? undefined : config.getSolver({ chainId });
  const capability =
    timelock?.capability ?? (await resolveTimelockCapability(config, { chainId, account, solverId: solver?.id }));
  for (const unlocker of unlockers) {
    if (!isAddressEqual(unlocker, capability.unlocker))
      throw new SymmError(
        "validation",
        "TIMELOCK_UNLOCKER_MISMATCH",
        "The account's timelock unlocker does not match the approval provider.",
      );
  }
  const provider = timelock?.provider ?? createHttpTimelockApprovalProvider({ baseUrl: solver!.url });
  return { capability, provider };
}

function assertRelayWindow(deadline: bigint): void {
  const remainingMs = deadline * 1000n - BigInt(Date.now());
  if (remainingMs <= 0n) {
    throw new SymmError(
      "validation",
      "GASLESS_BATCH_DEADLINE_EXPIRED",
      "Transfer authorization expired before submission; nothing was submitted by this attempt.",
    );
  }
  if (remainingMs < RELAY_WINDOW_SECONDS * 1000n) {
    throw new SymmError(
      "validation",
      "SUB_ACCOUNT_TRANSFER_WINDOW_TOO_SHORT",
      "Too little time remains to relay the transfer. Nothing was submitted.",
    );
  }
}
