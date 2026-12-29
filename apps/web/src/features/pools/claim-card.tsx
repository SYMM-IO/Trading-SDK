"use client";

import { ResultError, ResultNote, ResultSuccess, ResultWarning } from "@/components/result";
import { PoolClaimStatus, type PoolClaimResult } from "@symmio/trading-core";
import {
  isClaimFeeChangedError,
  isClaimInProgressError,
  useClaimProfit,
  useListingConfig,
  usePoolClaim,
  useUserProfit,
  useWalletAccount,
  type ClaimProfitVariables,
} from "@symmio/trading-react";
import { Button } from "@symmio/ui/components/button";
import { Spinner } from "@symmio/ui/components/spinner";
import { useState } from "react";
import { isAddress } from "viem";
import { MethodCard } from "../inspector/method-card";
import { SubAccountField } from "../inspector/subaccount-field";
import { useSolverKindActive } from "../solvers/solver-target";
import { formatListingRewardAmount } from "./format-listing-value";
import { useListingAuth } from "./listing-auth-context";
import { usePoolScope } from "./pool-scope";
import { isClaimDecided, isClaimUnanswered } from "./use-claim-attempt";

/** A payout is made in whole units of USDC, which has six decimals: the service rounds a claim down to them. */
const USDC_UNIT = 10n ** 12n;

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

  /** The request belongs to the wallet and pool it was sent for, not to the ones picked since. */
  const sentHere =
    claim.variables !== undefined &&
    claim.variables.accessToken === accessToken &&
    claim.variables.tokenContractAddress === selectedContractAddress &&
    claim.variables.depositChain === depositChain;
  /**
   * The request without an answer, for each wallet and pool. It may have been accepted, and only the
   * service can tell. It outlives the session: the sign-in may expire before the user checks again.
   */
  const [unansweredClaims, setUnansweredClaims] = useState<Record<string, ClaimProfitVariables | undefined>>({});
  const claimScope = [wallet, selectedContractAddress, depositChain].join(":");
  const unanswered = unansweredClaims[claimScope];
  const receipt = sentHere ? claim.data : undefined;
  const claimError = sentHere ? claim.error : null;

  const followed = usePoolClaim({ accessToken: accessToken ?? "", claimRequestId: receipt?.claimRequestId ?? "" });
  const status = receipt ? (followed.data?.status ?? receipt.status) : undefined;
  const isRunning = status === PoolClaimStatus.PROCESSING || status === PoolClaimStatus.DELAYED;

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
  function send(request: ClaimProfitVariables) {
    claim.mutate(request, {
      onSettled: (_receipt, error) => {
        const isLost = error !== null && isClaimUnanswered(error);
        if (!isLost && !isClaimDecided(error)) return;
        setUnansweredClaims((claims) => ({ ...claims, [claimScope]: isLost ? request : undefined }));
      },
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
        <ResultWarning testId="claim-unanswered">
          The service did not confirm this claim, so it may have been accepted.
          {claimError ? ` Last error: ${claimError.message}.` : ""}{" "}
          {unanswered.idempotencyKey ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={claim.isPending || accessToken === null}
              onClick={() => accessToken !== null && send({ ...unanswered, accessToken })}
            >
              Check again
            </Button>
          ) : (
            "Look for it in the claim history before you claim again."
          )}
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
      ) : (
        <ResultNote testId="claim-idle">
          {signedIn
            ? "Pick a pool above, choose which sub-account receives the USDC, and claim your full claimable balance."
            : "Sign in to claim pool rewards."}
        </ResultNote>
      )}
    </MethodCard>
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
