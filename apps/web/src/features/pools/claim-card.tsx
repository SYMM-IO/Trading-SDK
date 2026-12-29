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
import { useClaimAttempt } from "./use-claim-attempt";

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
 * {@link usePoolClaim} until the service reports it paid or failed.
 *
 * The bearer token comes from the shared {@link useListingAuth} session, so the
 * user signs in **once** and this card reuses it. Enigma-only: the listing
 * backend lives on Arbitrum, so the card is gated on Enigma being the active
 * solver, mirroring the other Listing-session cards.
 */
export function ClaimCard() {
  const enigmaActive = useSolverKindActive("enigma");
  const { accessToken, signIn, isSigningIn } = useListingAuth();
  const { contractAddress: selectedContractAddress, market } = usePoolScope();

  const [accountAddress, setAccountAddress] = useState("");

  const profit = useUserProfit({
    accessToken: accessToken ?? "",
    tokenContractAddress: selectedContractAddress,
  });

  const config = useListingConfig();
  const claim = useClaimProfit();
  const attempt = useClaimAttempt();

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
  const receipt = sentHere ? claim.data : undefined;
  const claimError = sentHere ? claim.error : null;

  const followed = usePoolClaim({ accessToken: accessToken ?? "", claimRequestId: receipt?.claimRequestId ?? "" });
  const status = receipt ? (followed.data?.status ?? receipt.status) : undefined;
  const isRunning = status === PoolClaimStatus.PROCESSING || status === PoolClaimStatus.DELAYED;

  const accountValid = isAddress(accountAddress);
  const formReady =
    selectedContractAddress.length > 0 && depositChain !== undefined && claimableReward > 0n && accountValid;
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
    // No invalidation here: useClaimProfit and usePoolClaim refresh the claim reads
    // when the claim is accepted and when it settles.
    claim.mutate(
      {
        accessToken,
        tokenContractAddress: selectedContractAddress,
        depositChain,
        accountAddress,
        amount: claimableReward,
        // A service that reports no fee predates both fields.
        ...(claimFee === null
          ? {}
          : {
              expectedFee: claimFee,
              idempotencyKey: attempt.keyFor(
                selectedContractAddress,
                depositChain,
                accountAddress,
                claimableReward,
                claimFee,
              ),
            }),
      },
      { onSettled: (_receipt, error) => attempt.settle(error) },
    );
  }

  const claimableHint = !signedIn
    ? "Sign in and pick a pool to see your claimable rewards."
    : selectedContractAddress.length === 0
      ? "Pick a pool above to see your claimable rewards."
      : profit.isPending
        ? "Loading your claimable rewards…"
        : `Claimable: ${claimableLabel} USDC`;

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
            `The fee is now ${formatListingRewardAmount(claimFee)} USDC. Claim again to accept it.`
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
