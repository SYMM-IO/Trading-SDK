"use client";

import { ResultError, ResultNote, ResultSuccess, ResultWarning } from "@/components/result";
import { PoolClaimStatus, type PoolClaimResult } from "@symmio/trading-core";
import {
  isClaimFeeChangedError,
  isClaimInProgressError,
  isPoolClaimSettled,
  useClaimProfit,
  useListingConfig,
  usePoolClaim,
  useSymmioChainId,
  useUserProfit,
  useWalletAccount,
  type ClaimProfitVariables,
  type SymmioRequestError,
} from "@symmio/trading-react";
import { Button } from "@symmio/ui/components/button";
import { Spinner } from "@symmio/ui/components/spinner";
import { useState } from "react";
import { isAddress } from "viem";
import { MethodCard } from "../inspector/method-card";
import { SubAccountField } from "../inspector/subaccount-field";
import { useSolverKindActive } from "../solvers/solver-target";
import { shortAddress } from "./detail-tables/shared";
import { formatListingRewardAmount } from "./format-listing-value";
import { useListingAuth } from "./listing-auth-context";
import { usePoolScope } from "./pool-scope";
import { isClaimDecided, isClaimUnanswered } from "./use-claim-attempt";

/** A payout is made in whole units of USDC, which has six decimals: the service rounds a claim down to them. */
const USDC_UNIT = 10n ** 12n;

/** What this page did for one wallet and pool. */
interface PoolClaimState {
  /** The last request. It has neither a `receipt` nor an `error` while it is on its way. */
  request?: ClaimProfitVariables;
  /** The accepted claim. */
  receipt?: PoolClaimResult;
  /** Why there is no receipt. */
  error?: SymmioRequestError | null;
  /** The request that got no answer. It may have been accepted, and only the service can tell. */
  unanswered?: ClaimProfitVariables;
}

/**
 * Claim — move the signed-in user's accrued LP rewards from one pool to a
 * sub-account as USDC.
 *
 * The pool comes from the section's shared picker ({@link usePoolScope}), which
 * also carries the pool's `chainId` (its deposit chain). {@link useUserProfit}
 * reads the user's `claimableReward` — the whole claimable balance is claimed in
 * one shot, matching the listing service. The destination sub-account is chosen
 * through {@link SubAccountField} (the connected wallet's sub-accounts, by name),
 * so the user picks *which account* receives the USDC.
 *
 * An accepted claim is not a payout: the card says "submitted" and follows the claim with
 * {@link usePoolClaim} until the service reports it paid or failed. A lost answer is not a refusal
 * either: the card offers to send the same request again, which brings the original claim back.
 * It keeps both for every wallet and pool, so they are still there after another pool was picked or
 * the user signed in again.
 *
 * The bearer token comes from the shared {@link useListingAuth} session, so the
 * user signs in **once** and this card reuses it. Enigma-only: the listing
 * backend lives on Arbitrum, so the card is gated on Enigma being the active
 * solver, mirroring the other Listing-session cards.
 */
export function ClaimCard() {
  const enigmaActive = useSolverKindActive("enigma");
  const { accessToken, signIn, isSigningIn } = useListingAuth();
  const { address: wallet } = useWalletAccount();
  const chainId = useSymmioChainId();
  const { contractAddress: selectedContractAddress, market } = usePoolScope();

  const [accountAddress, setAccountAddress] = useState("");

  const profit = useUserProfit({
    accessToken: accessToken ?? "",
    tokenContractAddress: selectedContractAddress,
  });

  const config = useListingConfig();
  const claim = useClaimProfit();

  const signedIn = accessToken !== null;
  const depositChain = market?.chainId;
  const claimableReward = profit.data?.claimableReward ?? 0n;
  const claimableLabel = formatListingRewardAmount(claimableReward);
  const claimFee = config.data?.claimFeeUsdc ?? null;

  const [claims, setClaims] = useState<Record<string, PoolClaimState | undefined>>({});
  const claimScope = [chainId, wallet, selectedContractAddress, depositChain].join(":");
  const { request, unanswered, ...last } = claims[claimScope] ?? {};
  const receipt = signedIn ? last.receipt : undefined;
  // The notice about the unanswered request shows the error of that request.
  const isAboutUnanswered = isSameRequest(request, unanswered);
  // The sign-in that expired on a claim was replaced by a new one.
  const isSignInRenewed = signedIn && last.error?.status === 401;
  const claimError = isAboutUnanswered || isSignInRenewed ? null : (last.error ?? null);

  const followed = usePoolClaim({ accessToken: accessToken ?? "", claimRequestId: receipt?.claimRequestId ?? "" });
  const status = receipt ? (followed.data?.status ?? receipt.status) : undefined;
  const isRunning = status !== undefined && !isPoolClaimSettled({ status });

  const accountValid = isAddress(accountAddress);
  const tooSmall = tooSmallReason(claimableReward, config.data?.minimumClaimUsdc ?? null, claimFee);
  const formReady =
    selectedContractAddress.length > 0 && depositChain !== undefined && tooSmall === null && accountValid;
  const feeChanged = isClaimFeeChangedError(claimError);
  /**
   * A claim must confirm the current fee: wait until the config says whether there is one, and
   * after a refused fee until it was read again. Otherwise a failed refresh does not matter,
   * because the service refuses a fee that is no longer current.
   */
  const isNewFeeUnread = config.isError || claimFee === null;
  const isFeeUnknown = config.data === undefined || (feeChanged && (config.isFetching || isNewFeeUnread));
  const disabled =
    !enigmaActive || isSigningIn || claim.isPending || (signedIn && (!formReady || isRunning || isFeeUnknown));

  function onSubmit() {
    if (!signedIn) {
      signIn();
      return;
    }
    if (accessToken === null || depositChain === undefined || !accountValid) return;
    send({
      accessToken,
      tokenContractAddress: selectedContractAddress,
      depositChain,
      accountAddress,
      amount: claimableReward,
      // A service that reports no fee predates both fields.
      ...(claimFee === null ? {} : { expectedFee: claimFee, idempotencyKey: crypto.randomUUID() }),
    });
  }

  // No invalidation here: useClaimProfit and usePoolClaim refresh the claim reads
  // when the claim is accepted and when it settles.
  function send(next: ClaimProfitVariables) {
    const update = (change: (state: PoolClaimState | undefined) => PoolClaimState) =>
      setClaims((all) => ({ ...all, [claimScope]: change(all[claimScope]) }));

    // The last outcome is not the outcome of this request.
    update((state) => ({ request: next, unanswered: state?.unanswered }));
    claim.mutate(next, {
      onSettled: (accepted, error) =>
        update((state) => ({
          request: next,
          receipt: accepted,
          error,
          unanswered: stillUnanswered(next, error, state?.unanswered),
        })),
    });
  }

  const claimableHint = !signedIn
    ? "Sign in and pick a pool to see your claimable rewards."
    : selectedContractAddress.length === 0
      ? "Pick a pool above to see your claimable rewards."
      : profit.isPending
        ? "Loading your claimable rewards…"
        : profit.data === undefined
          ? "Your claimable rewards could not be read."
          : `Claimable: ${claimableLabel} USDC.${tooSmall === null ? "" : ` ${tooSmall}`}`;

  return (
    <MethodCard
      testId="method-claimProfit"
      name="claimProfit"
      mutability="nonpayable"
      description="Claim — move your accrued LP rewards from one pool to a sub-account as USDC. Sign in once, pick a pool, choose which sub-account receives the USDC, and claim your full claimable balance. Enigma-only."
    >
      <div className="border-border/60 flex items-center justify-between gap-2 border-b pb-3">
        <span className="text-muted-foreground text-xs">Claimable rewards</span>
        <span className="font-mono text-sm" data-testid="claim-claimable">
          {claimableLabel} USDC
        </span>
      </div>
      {claimFee !== null && claimFee > 0n ? (
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground text-xs">Claim fee</span>
          <span className="font-mono text-sm" data-testid="claim-fee">
            {formatListingRewardAmount(claimFee)} USDC
          </span>
        </div>
      ) : null}

      <SubAccountField
        idPrefix="claim"
        label="account_address (receives USDC)"
        value={accountAddress}
        onValueChange={setAccountAddress}
        hint={claimableHint}
        invalid={accountAddress.length > 0 && !accountValid}
      />

      <Button type="button" size="sm" disabled={disabled} onClick={onSubmit} data-testid="claim-submit">
        {claim.isPending ? (
          <>
            <Spinner className="size-4" /> Submitting…
          </>
        ) : isSigningIn ? (
          <>
            <Spinner className="size-4" /> Signing in…
          </>
        ) : isRunning ? (
          "Claim in progress"
        ) : signedIn ? (
          "Claim"
        ) : (
          "Sign in first"
        )}
      </Button>

      {!enigmaActive ? (
        <ResultNote testId="claim-gate">Switch to Enigma (Arbitrum) to claim pool rewards.</ResultNote>
      ) : unanswered ? (
        <UnansweredClaim
          request={unanswered}
          lastError={isAboutUnanswered ? (last.error?.message ?? null) : null}
          isDisabled={claim.isPending || accessToken === null}
          onSendAgain={() => accessToken !== null && send({ ...unanswered, accessToken })}
          onDismiss={() => setClaims((all) => ({ ...all, [claimScope]: undefined }))}
        />
      ) : null}

      {!enigmaActive ? null : claimError?.status === 401 ? (
        <ResultWarning testId="claim-expired">
          Your sign-in expired, so the claim was refused. Sign in and claim again.
        </ResultWarning>
      ) : isClaimInProgressError(claimError) ? (
        <ResultNote testId="claim-already-running">
          A claim for this pool is already running. The claim history shows its status.
        </ResultNote>
      ) : feeChanged ? (
        <ResultWarning testId="claim-fee-changed">
          The claim fee changed, so nothing was claimed.{" "}
          {config.isFetching ? (
            "Reading the new fee…"
          ) : isNewFeeUnread ? (
            <Button type="button" size="xs" variant="outline" onClick={() => void config.refetch()}>
              Read the new fee
            </Button>
          ) : (
            `The fee is now ${formatListingRewardAmount(claimFee)} USDC.${tooSmall === null ? " Claim again to accept it." : ""}`
          )}
        </ResultWarning>
      ) : claimError ? (
        <ResultError kind={claimError.kind} message={claimError.message} testId="claim-error" />
      ) : receipt && status ? (
        <>
          <ClaimOutcome receipt={receipt} status={status} />
          {isRunning && followed.error ? (
            <ResultWarning testId="claim-status-stale">
              The latest status could not be read.{" "}
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={followed.isFetching}
                onClick={() => void followed.refetch()}
              >
                Check again
              </Button>
            </ResultWarning>
          ) : null}
        </>
      ) : signedIn && config.data === undefined && config.error ? (
        <ResultError kind={config.error.kind} message={config.error.message} testId="claim-config-error" />
      ) : signedIn && selectedContractAddress.length > 0 && profit.error ? (
        <ResultError kind={profit.error.kind} message={profit.error.message} testId="claim-profit-error" />
      ) : unanswered ? null : (
        <ResultNote testId="claim-idle">
          {signedIn
            ? "Pick a pool above, choose which sub-account receives the USDC, and claim your full claimable balance."
            : "Sign in to claim pool rewards."}
        </ResultNote>
      )}
    </MethodCard>
  );
}

/** The same request, or a repeat of it: that has the same key, but a newer token after another sign-in. */
function isSameRequest(a: ClaimProfitVariables | undefined, b: ClaimProfitVariables | undefined): boolean {
  if (a === undefined || b === undefined) return false;
  return a === b || (a.idempotencyKey !== undefined && a.idempotencyKey === b.idempotencyKey);
}

/** The request that still has no answer, after `request` ended with `error`, or was accepted (`null`). */
function stillUnanswered(
  request: ClaimProfitVariables,
  error: SymmioRequestError | null,
  unanswered: ClaimProfitVariables | undefined,
): ClaimProfitVariables | undefined {
  if (error !== null && isClaimUnanswered(error)) return request;
  // A pool has one claim at a time. So an accepted claim, or one already running, says what became of an earlier
  // request. Any other refusal says it only about its own request.
  const isAnswered =
    error === null || isClaimInProgressError(error) || (isSameRequest(request, unanswered) && isClaimDecided(error));
  return isAnswered ? undefined : unanswered;
}

interface UnansweredClaimProps {
  request: ClaimProfitVariables;
  /** Why the request, or its last repeat, got no answer. */
  lastError: string | null;
  isDisabled: boolean;
  onSendAgain: () => void;
  onDismiss: () => void;
}

/**
 * Names the amount and the account of the request, because sending it again can start that claim,
 * whatever the form shows by now.
 */
function UnansweredClaim({ request, lastError, isDisabled, onSendAgain, onDismiss }: UnansweredClaimProps) {
  const claimed = `${formatListingRewardAmount(request.amount)} USDC to ${shortAddress(request.accountAddress)}`;

  return (
    <ResultWarning testId="claim-unanswered">
      The service did not confirm your claim of {claimed}, so it may have been accepted.
      {lastError ? ` Last error: ${lastError}.` : ""}{" "}
      {request.idempotencyKey ? (
        <>
          Sending it again cannot pay it twice.{" "}
          <Button type="button" size="xs" variant="outline" disabled={isDisabled} onClick={onSendAgain}>
            Send it again
          </Button>
        </>
      ) : (
        <>
          Look for it in the claim history before you claim again.{" "}
          <Button type="button" size="xs" variant="outline" onClick={onDismiss}>
            Dismiss
          </Button>
        </>
      )}
    </ResultWarning>
  );
}

/** Why the service would refuse to claim this reward, or `null` when it would not. */
function tooSmallReason(reward: bigint, minimum: bigint | null, fee: bigint | null): string | null {
  const payable = reward - (reward % USDC_UNIT);
  if (payable === 0n) return "There is nothing to claim now.";
  if (fee !== null && payable <= fee) {
    return `The claim fee is ${formatListingRewardAmount(fee)} USDC, so nothing would be left.`;
  }
  if (minimum !== null && payable < minimum) {
    return `The minimum claim is ${formatListingRewardAmount(minimum)} USDC.`;
  }
  return null;
}

interface ClaimOutcomeProps {
  receipt: PoolClaimResult;
  status: PoolClaimStatus;
}

function ClaimOutcome({ receipt, status }: ClaimOutcomeProps) {
  const amount = `${formatListingRewardAmount(receipt.netAmount ?? receipt.amountClaimed)} USDC`;

  switch (status) {
    case PoolClaimStatus.COMPLETED:
      return (
        <ResultSuccess testId="claim-success">
          <span className="text-foreground/80 text-xs">Claimed {amount} to the sub-account.</span>
        </ResultSuccess>
      );
    case PoolClaimStatus.FAILED:
      return (
        <ResultError
          testId="claim-failed"
          message="The claim failed. Nothing was paid, and your rewards are claimable again."
        />
      );
    case PoolClaimStatus.DELAYED:
      return (
        <ResultWarning testId="claim-delayed">
          The payout of {amount} is in manual review. Your rewards stay reserved until it is resolved.
        </ResultWarning>
      );
    default:
      return (
        <ResultNote testId="claim-submitted" loading>
          Claim submitted: {amount}. Waiting for the payout…
        </ResultNote>
      );
  }
}
