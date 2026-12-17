import { isAddressEqual, zeroAddress } from "viem";
import type { Config } from "../../core/config";
import { GASLESS_SIGNATURE_LIFETIME_SECONDS } from "../../gasless/constants";
import { resolveTargetSetup } from "./target-setup";
import {
  isFullTransferState,
  quoteSubAccountTransferFees,
  readSubAccountTransferState,
  subAccountTransferBlockers,
} from "./transfer-state";
import type { PreviewSubAccountTransferParameters, PreviewSubAccountTransferReturnType } from "./types";

/**
 * Preview a transfer of free balance from one sub-account to another of the
 * same owner: the Max, both operational fees, what moves on-chain, what the
 * target receives, and every reason the transfer could not be sent now.
 *
 * Reads only — nothing is signed and no approval is requested. The fees come
 * from one `previewFeeQuote` of the batch {@link transferBetweenSubAccounts}
 * relays, so they apply payer multipliers and free quota; like every quote they
 * can change before execution. Allowance checks name the account that pays.
 *
 * Pass `from` (for example a session key) to check that it may sign for both
 * accounts; omitted, the owner is assumed and delegation is not checked.
 *
 * @param config - The SDK config.
 * @param parameters - Source, target, optional amount (omit for Max), signer and chain.
 * @returns The preview. A non-empty `blockers` means the transfer would be refused.
 * @throws {SymmError} `GASLESS_NOT_CONFIGURED` / `TIMELOCK_NOT_SUPPORTED`-class configuration errors.
 * @throws {SymmError} `GASLESS_FEE_QUOTE_REVERTED` / `GASLESS_FREE_QUOTA_EXHAUSTED` when the batch cannot be priced.
 * @throws Viem read errors, unchanged. A failed read is never reported as a zero.
 *
 * @example
 * ```ts
 * const preview = await previewSubAccountTransfer(config, { source, target });
 * if (preview.blockers.length === 0) {
 *   console.log(`Max ${preview.maxAmount}, receives ${preview.receivedAmount}`);
 * }
 * ```
 */
export async function previewSubAccountTransfer(
  config: Config,
  parameters: PreviewSubAccountTransferParameters,
): Promise<PreviewSubAccountTransferReturnType> {
  const chainId = config.getChainConfig(parameters.chainId).chainId;
  const { source, target, from } = parameters;

  const state = await readSubAccountTransferState(config, { chainId, source, target });
  if (!isFullTransferState(state)) {
    const amount = parameters.amount ?? 0n;
    const fees = { source: 0n, target: 0n, total: 0n };
    return {
      maxAmount: 0n,
      amount,
      fees,
      transferAmount: 0n,
      receivedAmount: 0n,
      protected: { source: false, target: false },
      blockers: state.blockers,
    };
  }

  const amount = parameters.amount ?? state.freeBalance;
  const deadline = BigInt(Math.floor(Date.now() / 1000) + GASLESS_SIGNATURE_LIFETIME_SECONDS);
  const setup = await resolveTargetSetup(config, {
    chainId,
    owner: state.owner,
    target,
    root: state.targetRoot,
    signer: from ?? state.owner,
    deadline,
    setup: parameters.targetSetup,
    preview: true,
  });
  const fees = await quoteSubAccountTransferFees(config, {
    setup,
    chainId,
    signer: from ?? state.owner,
    source,
    target,
    amount,
    deadline,
  });
  const blockers = await subAccountTransferBlockers(config, {
    chainId,
    source,
    target,
    signer: from ?? state.owner,
    state,
    amount,
    fees,
    setup,
  });

  return {
    maxAmount: state.freeBalance,
    amount,
    fees,
    transferAmount: amount > fees.source ? amount - fees.source : 0n,
    receivedAmount: amount > fees.total ? amount - fees.total : 0n,
    protected: {
      source: !isAddressEqual(state.unlockers.source, zeroAddress),
      target: !isAddressEqual(state.unlockers.target, zeroAddress),
    },
    blockers,
  };
}
