import type { Address, Hex } from "viem";
import type { GaslessSubmitReceipt } from "../../gasless/types";
import type { GaslessUnconfirmedSubmit } from "../../gasless/unconfirmed-submit";
import { SymmError } from "../../shared/errors/symm-error";
import type {
  ChainIdParameter,
  Compute,
  FromParameter,
  GaslessIdempotencyKeyParameter,
} from "../../shared/types/properties";
import type {
  TimelockApprovalCapability,
  TimelockApprovalProvider,
  ValidatedTimelockApproval,
} from "../../timelock/approval";

/**
 * Why a sub-account transfer cannot be sent right now. The preview returns every
 * reason it finds; the transfer throws {@link SubAccountTransferBlockedError}
 * with the same list before anything is signed.
 */
export type SubAccountTransferBlocker =
  /** `source` and `target` are the same account. */
  | { code: "SAME_ACCOUNT" }
  /** One of the accounts does not exist on the AccountLayer. */
  | { code: "ACCOUNT_NOT_FOUND"; account: Address }
  /** The accounts belong to different owners. */
  | { code: "OWNER_MISMATCH" }
  /** The accounts trade on different SYMMIO cores, or not on this chain's core. */
  | { code: "CORE_MISMATCH" }
  /** The amount does not cover both fees; `minimumAmount` is the smallest amount that would. */
  | { code: "AMOUNT_NOT_ABOVE_FEES"; minimumAmount: bigint }
  /** The amount is above the source's free balance. */
  | { code: "INSUFFICIENT_FREE_BALANCE"; freeBalance: bigint }
  /** Remaining allocation including reserved opening fees. Older diamonds can reject an amount without reporting the exact headroom. */
  | { code: "TARGET_ALLOCATION_LIMIT"; headroom?: bigint }
  /** Selectors still missing for this signer after accounting for earlier grants in the batch. */
  | { code: "SIGNER_NOT_DELEGATED"; account: Address; selectors: readonly Hex[] }
  /** The account's operational-fee allowance does not cover its fee. */
  | { code: "FEE_ALLOWANCE_TOO_LOW"; account: Address; required: bigint; allowance: bigint }
  /** The AccountLayer `_call` entry point is itself timelocked on `account`; the transfer cannot authorize it. */
  | { code: "TIMELOCK_OUTER_CALL_LOCKED"; account: Address };

/** Optional missing permissions to install atomically on the receiving account. */
export interface SubAccountTransferSetup {
  /** Grant missing session permissions. Both balance calls need _call. A direct fee approval also needs approveOperationalFee. */
  sessionGrant?: { selectors: readonly Hex[]; durationSeconds: number };
  /** Another delegate to authorize in the same owner-signed grant. */
  additionalGrant?: { delegate: Address; selectors: readonly Hex[]; durationSeconds: number };
  /** Replace the receiving account's operational allowance for the deployment gateway. */
  feeAllowance?: bigint;
  /** Preflighted setupTimelocks calldata. Submission requires a scoped signer and a five-minute deadline. */
  policy?: { callData: Hex; signer?: Address };
}

/** The operational fee each sub-account pays, 18-decimal. */
export interface SubAccountTransferFees {
  /** Charged to the source after its `internalTransfer`. */
  source: bigint;
  /** Charged to the target after its `deallocate`. */
  target: bigint;
  /** Portion of target charged for optional setup operations. */
  setup?: bigint;
  /** `source + target`. */
  total: bigint;
}

/**
 * How the transfer obtains solver approvals for timelocked calls. Every field is
 * optional: an omitted `capability` is read from the selected solver's `/info`,
 * and an omitted `provider` posts to that solver's `/timelock-approval`.
 */
export interface SubAccountTransferTimelock {
  /** The solver's approval capability. Omitted, it is read from the selected solver's `/info`. */
  capability?: TimelockApprovalCapability;
  /** The approval transport. Omitted, an HTTP provider at the selected solver's URL. */
  provider?: TimelockApprovalProvider;
  /** Who signs the approval requests. Defaults to the transfer's signer (`from`). */
  approvalSigner?: Address;
  /** Persist each issued approval before the batch is signed. Throwing stops the transfer before anything is submitted. */
  onApproval?: (approval: ValidatedTimelockApproval) => void | Promise<void>;
}

/** Parameters for {@link previewSubAccountTransfer}. */
export type PreviewSubAccountTransferParameters = Compute<
  ChainIdParameter &
    FromParameter & {
      /** Missing receiver permissions only. Omit for a plain transfer. */
      targetSetup?: SubAccountTransferSetup;
      /** The sub-account the amount leaves. */
      source: Address;
      /** The sub-account that receives it; same owner and core as `source`. */
      target: Address;
      /** 18-decimal amount that leaves the source. Omit to preview the source's full free balance (Max). */
      amount?: bigint;
    }
>;

/** Return type of {@link previewSubAccountTransfer}. All amounts are 18-decimal. */
export interface PreviewSubAccountTransferReturnType {
  /** The source's free balance (Core `balanceOf`): the Max. */
  maxAmount: bigint;
  /** The previewed amount: `parameters.amount`, or `maxAmount` when it was omitted. */
  amount: bigint;
  /** Each account's operational fee, from one fee quote of the whole batch. */
  fees: SubAccountTransferFees;
  /** `amount − fees.source`: what `internalTransfer` and `deallocate` move, and the on-chain `InternalTransfer` amount. */
  transferAmount: bigint;
  /** `amount − fees.total`: what the target's free balance gains. */
  receivedAmount: bigint;
  /** Whether each account's call needs a solver approval (its selector is timelocked). */
  protected: { source: boolean; target: boolean };
  /** Empty when the transfer can be sent. */
  blockers: readonly SubAccountTransferBlocker[];
}

/**
 * A signed, ready-to-relay transfer. JSON-safe: amounts are decimal strings and
 * `submit` holds the exact relay body. Persist it in `onPrepared`; after a lost
 * response, resend it unchanged with `resubmitGaslessRequest(config, prepared.submit)`
 * and never prepare the transfer again.
 */
export interface PreparedSubAccountTransfer {
  /** The gasless deployment the request belongs to (`getGaslessDeploymentKey`). */
  deploymentKey: string;
  chainId: number;
  /** The accounts' owner; the request's tracking `userAddress`. */
  owner: Address;
  source: Address;
  target: Address;
  /** What leaves the source, 18-decimal. */
  amount: string;
  /** `amount − fees.source`, 18-decimal. */
  transferAmount: string;
  /** `amount − fees.source − fees.target`, 18-decimal. */
  receivedAmount: string;
  fees: { source: string; target: string };
  /** The operations' signature deadline, Unix seconds. */
  deadline: string;
  /** Hashes of the solver approvals the batch consumes. */
  approvalHashes: readonly Hex[];
  /** The exact request: replay it with `resubmitGaslessRequest`. */
  submit: GaslessUnconfirmedSubmit;
}

/** Parameters for {@link transferBetweenSubAccounts}. */
export type TransferBetweenSubAccountsParameters = Compute<
  ChainIdParameter &
    FromParameter &
    GaslessIdempotencyKeyParameter & {
      /** Missing receiver permissions only. Omit for a plain transfer. */
      targetSetup?: SubAccountTransferSetup;
      /** The sub-account the amount leaves. */
      source: Address;
      /** The sub-account that receives it; same owner and core as `source`. */
      target: Address;
      /** 18-decimal amount that leaves the source. Use the preview's `maxAmount` for Max. */
      amount: bigint;
      /** Reject a changed preview before any prompt. */
      expectedFees?: SubAccountTransferFees;
      /** Solver approval settings. Omit to read them from the selected solver. */
      timelock?: SubAccountTransferTimelock;
      /**
       * Absolute signature expiry in Unix seconds. Defaults to call time + 20 minutes,
       * which is also the maximum. Solver approvals and the uPnL signature expire sooner
       * on their own.
       */
      deadline?: bigint;
      /** Workflow label stored with the request. Defaults to `"subAccountTransfer"`. */
      operationType?: string;
      /** Non-secret client correlation data stored with the request. */
      metadata?: Record<string, unknown>;
      /** Persist the signed request before it is sent. Throwing stops the transfer before the POST. */
      onPrepared?: (prepared: PreparedSubAccountTransfer) => void | Promise<void>;
      /** Cancels pending approval requests. */
      signal?: AbortSignal;
    }
>;

/**
 * Return type of {@link transferBetweenSubAccounts}: the acceptance receipt, plus
 * the prepared request. `prepared` is absent only when an earlier submit under the
 * same caller-owned key was already accepted by this config and is returned as is.
 */
export type TransferBetweenSubAccountsReturnType = GaslessSubmitReceipt & {
  prepared?: PreparedSubAccountTransfer;
};

/**
 * Thrown before anything is signed when the transfer cannot be sent. `blockers`
 * lists every reason, as {@link previewSubAccountTransfer} reports them.
 */
export class SubAccountTransferBlockedError extends SymmError {
  override readonly name = "SubAccountTransferBlockedError";
  readonly blockers: readonly SubAccountTransferBlocker[];

  constructor(blockers: readonly SubAccountTransferBlocker[]) {
    super(
      "validation",
      "SUB_ACCOUNT_TRANSFER_BLOCKED",
      `Sub-account transfer cannot be sent: ${blockers.map((blocker) => blocker.code).join(", ")}. Nothing was signed.`,
    );
    this.blockers = blockers;
  }
}
