"use client";

import { Field } from "@/components/field";
import { ResultError, ResultNote, ResultSuccess, ResultWarning } from "@/components/result";
import { Stat } from "@/components/stat";
import { isRefundInProgressError } from "@symmio/trading-core";
import { usePoolPosition, useRefundMarket } from "@symmio/trading-react";
import { Button } from "@symmio/ui/components/button";
import { Input } from "@symmio/ui/components/input";
import { Spinner } from "@symmio/ui/components/spinner";
import { useEffect, useState } from "react";
import { isAddress } from "viem";
import { useAccount } from "wagmi";
import { MethodCard } from "../inspector/method-card";
import { useSolverKindActive } from "../solvers/solver-target";
import { formatListingAmount } from "./format-listing-value";
import { useListingAuth } from "./listing-auth-context";
import { usePoolScope } from "./pool-scope";

/**
 * Refund — reclaim the rejected deposits on a market.
 *
 * Operates on the market picked in the section's shared picker
 * ({@link usePoolScope}), whatever its `marketStatus`: a listed market can still
 * hold an older rejected deposit, and the service refuses a market with nothing
 * to refund. The deposit chain comes from the picked market; the recipient defaults to the connected wallet and is editable. {@link useRefundMarket} POSTs
 * the refund request and, once it is accepted, invalidates the user's transaction
 * and pools views. The payment is sent later: the deposits show as `refunding`,
 * then `refund` when paid (or `rejected` again when the payment fails).
 *
 * The card reads the pool's position ({@link usePoolPosition}) to show what is
 * refundable and what is being refunded. Refund is disabled while there is
 * nothing to refund or a refund is in progress, and the history is reread every
 * {@link REFUND_POLL_MS} ms while one is in progress, until it is paid or fails.
 *
 * The bearer token comes from the shared {@link useListingAuth} session, so the
 * user signs in **once**. Enigma-only, mirroring the other Listing-session cards.
 */
/** How often the history is reread while a refund is in progress. */
export const REFUND_POLL_MS = 15_000;

type RefundOutcome = "paid" | "failed";

export function RefundCard() {
  const enigmaActive = useSolverKindActive("enigma");
  const { accessToken, signIn, isSigningIn } = useListingAuth();
  const { address: connectedAddress } = useAccount();
  const { contractAddress: selectedContractAddress, market } = usePoolScope();

  const [recipientInput, setRecipientInput] = useState("");

  const refund = useRefundMarket();

  const signedIn = accessToken !== null;
  const depositChain = market?.chainId;

  // Reread the history while a refund is in progress: notifications are best effort.
  const [polling, setPolling] = useState(false);
  const position = usePoolPosition({
    accessToken: accessToken ?? "",
    userAddress: connectedAddress ?? "",
    tokenContractAddress: selectedContractAddress,
    depositChain: depositChain ?? 0,
    enabled: enigmaActive && depositChain !== undefined,
    refetchInterval: polling ? REFUND_POLL_MS : false,
  });
  const refundable = position.data?.refundableToken ?? null;
  const refunding = position.data?.refundingToken ?? null;
  const refunded = position.data?.refundedToken ?? null;
  const inProgress = refunding !== null && refunding > 0n;
  useEffect(() => setPolling(inProgress), [inProgress]);

  // Follow a request sent from this card until the history settles it.
  const [watch, setWatch] = useState<{ pool: string; refunded: bigint; sawRefunding: boolean } | null>(null);
  useEffect(() => {
    if (watch && inProgress && !watch.sawRefunding) setWatch({ ...watch, sawRefunding: true });
  }, [watch, inProgress]);
  // Paid as soon as the refunded amount grows, even if the payment beat the first
  // refresh. Failed only after the deposits were seen refunding and went back.
  const settled = watch !== null && watch.pool === selectedContractAddress && refunding === 0n;
  const outcome: RefundOutcome | null = !settled
    ? null
    : (refunded ?? 0n) > watch.refunded
      ? "paid"
      : watch.sawRefunding && (refundable ?? 0n) > 0n
        ? "failed"
        : null;
  const nothingToRefund = refundable !== null && refundable === 0n && !inProgress;

  const recipient = recipientInput.trim() === "" ? (connectedAddress ?? "") : recipientInput.trim();
  const recipientValid = isAddress(recipient);
  const formReady = selectedContractAddress.length > 0 && depositChain !== undefined && recipientValid;
  const disabled =
    !enigmaActive || isSigningIn || refund.isPending || (signedIn && (!formReady || inProgress || nothingToRefund));

  function onSubmit() {
    if (!signedIn) {
      signIn();
      return;
    }
    if (accessToken === null || depositChain === undefined || !recipientValid) return;
    const follow = () => setWatch({ pool: selectedContractAddress, refunded: refunded ?? 0n, sawRefunding: false });
    refund.mutate(
      {
        accessToken,
        marketAddress: selectedContractAddress,
        depositChain,
        recipientAddress: recipient,
      },
      {
        onSuccess: follow,
        onError: (error) => {
          if (isRefundInProgressError(error)) follow();
        },
      },
    );
  }

  const recipientHint = !signedIn
    ? "Sign in and pick a pool to refund your rejected deposits on it."
    : selectedContractAddress.length === 0
      ? "Pick a pool above."
      : "Where the refunded deposit is sent. Defaults to your connected wallet.";

  return (
    <MethodCard
      testId="method-refundMarket"
      name="refundMarket"
      mutability="nonpayable"
      description="Refund — reclaim your rejected deposits on a market. Sign in once, pick a pool above, choose where to send the refund. Enigma-only."
    >
      <Field label="recipient_address (send to)" htmlFor="refund-recipient" hint={recipientHint}>
        <Input
          id="refund-recipient"
          data-testid="refund-recipient"
          value={recipientInput}
          onChange={(e) => setRecipientInput(e.target.value)}
          placeholder={connectedAddress ?? "0x…"}
          className="font-mono"
          disabled={refund.isPending}
          aria-invalid={recipientInput.trim() !== "" && !recipientValid}
        />
      </Field>

      {signedIn && selectedContractAddress.length > 0 && position.data ? (
        <div className="grid grid-cols-3 gap-3" data-testid="refund-position">
          <Stat
            size="sm"
            label="Refundable"
            value={formatListingAmount(refundable)}
            hint="Rejected deposits, before fees"
            testId="refund-refundable"
          />
          <Stat
            size="sm"
            label="Being refunded"
            value={formatListingAmount(refunding)}
            hint={inProgress ? `Checking every ${REFUND_POLL_MS / 1000} s` : undefined}
            testId="refund-refunding"
          />
          <Stat size="sm" label="Refunded" value={formatListingAmount(refunded)} testId="refund-refunded" />
        </div>
      ) : null}

      <Button type="button" size="sm" disabled={disabled} onClick={onSubmit} data-testid="refund-submit">
        {refund.isPending ? (
          <>
            <Spinner className="size-4" /> Refunding…
          </>
        ) : isSigningIn ? (
          <>
            <Spinner className="size-4" /> Signing in…
          </>
        ) : signedIn && inProgress ? (
          "Refund in progress"
        ) : signedIn ? (
          "Refund"
        ) : (
          "Sign in first"
        )}
      </Button>

      {!enigmaActive ? (
        <ResultNote testId="refund-gate">Switch to Enigma (Arbitrum) to refund rejected deposits.</ResultNote>
      ) : outcome === "paid" ? (
        <ResultSuccess testId="refund-paid">
          <span className="text-foreground/80 text-xs">Refund paid. The deposits now show as refund.</span>
        </ResultSuccess>
      ) : outcome === "failed" ? (
        <ResultWarning testId="refund-failed">
          The refund payment failed. The deposits are rejected again, so you can request the refund again.
        </ResultWarning>
      ) : isRefundInProgressError(refund.error) ? (
        <ResultSuccess testId="refund-in-progress">
          <span className="text-foreground/80 text-xs">
            A refund of these deposits is already in progress. They show as refunding until it is paid.
          </span>
        </ResultSuccess>
      ) : refund.error ? (
        <ResultError kind={refund.error.kind} message={refund.error.message} testId="refund-error" />
      ) : refund.isSuccess ? (
        <ResultSuccess testId="refund-success">
          <span className="text-foreground/80 text-xs">
            Refund requested. The payment is sent later; your deposits show as refunding until it is paid, and this card
            checks for it. Refund id: <span className="font-mono">{refund.data.refundId}</span>
          </span>
        </ResultSuccess>
      ) : (
        <ResultNote testId="refund-idle">
          {!signedIn
            ? "Sign in to refund your rejected deposits."
            : inProgress
              ? "A refund of this pool's deposits is in progress. This card checks for the payment."
              : nothingToRefund
                ? "This pool has no rejected deposit to refund."
                : "Pick a pool above and choose where to send the refunded deposits."}
        </ResultNote>
      )}
    </MethodCard>
  );
}
