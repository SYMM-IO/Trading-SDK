"use client";

import { Field } from "@/components/field";
import { ResultError, ResultNote, ResultSuccess, ResultWarning } from "@/components/result";
import { Stat } from "@/components/stat";
import { ListingDepositChainId } from "@symmio/trading-core";
import {
  invalidateRefundReads,
  isRefundInProgressError,
  usePoolPosition,
  useRefundMarket,
  useSymmioChainId,
  type SymmioRequestError,
} from "@symmio/trading-react";
import { Button } from "@symmio/ui/components/button";
import { Input } from "@symmio/ui/components/input";
import { Spinner } from "@symmio/ui/components/spinner";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { isAddress } from "viem";
import { useAccount } from "wagmi";
import { MethodCard } from "../inspector/method-card";
import { useSolverKindActive } from "../solvers/solver-target";
import { formatListingAmount } from "./format-listing-value";
import { useListingAuth } from "./listing-auth-context";
import { usePoolScope } from "./pool-scope";

/** How often the history is reread while a refund is in progress. */
export const REFUND_POLL_MS = 15_000;
/** How long the card keeps rereading before it asks the user to check again. */
export const REFUND_WATCH_LIMIT_MS = 10 * 60_000;

/** A Solana address: base58, 32 to 44 characters. The service checks it too (error 62). */
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

type AttemptPhase = "sending" | "accepted" | "refunding" | "paid" | "failed" | "refused";

/** One refund request from this card, kept for the wallet, network, deposit chain and pool it was sent for. */
interface Attempt {
  id: number;
  scope: string;
  /** Refunded total when the request was sent. Always known: Refund needs known amounts. */
  startRefunded: bigint;
  phase: AttemptPhase;
  refundId?: string;
  alreadyInProgress?: boolean;
  error?: SymmioRequestError;
}

interface Watch {
  scope: string;
  /** The request this window follows; undefined when only the history shows a refund in progress. */
  attemptId: number | undefined;
  since: number;
}

const ACTIVE_PHASES: readonly AttemptPhase[] = ["sending", "accepted", "refunding"];

/**
 * Refund — reclaim the rejected deposits on a market.
 *
 * Operates on the market picked in the section's shared picker
 * ({@link usePoolScope}), whatever its `marketStatus`: a listed market can still
 * hold an older rejected deposit, and the service refuses a market with nothing
 * to refund. The deposit chain comes from the picked market. The recipient
 * defaults to the connected wallet on an EVM deposit chain and must be typed for
 * a Solana one. {@link useRefundMarket} POSTs the request and, once it is
 * accepted, invalidates the user's transaction and pools views. The payment is
 * sent later: the deposits show as `refunding`, then `refund` when paid (or
 * `rejected` again when the payment fails).
 *
 * The card reads the pool's position ({@link usePoolPosition}) and offers Refund
 * only when the amounts are known, something is refundable and nothing is being
 * refunded. It follows a request it sends until the history settles it:
 * - Refund stays disabled through stale or failed reads.
 * - The history is reread every {@link REFUND_POLL_MS} ms for up to
 *   {@link REFUND_WATCH_LIMIT_MS} ms.
 * - The other history views are refreshed once it is paid or failed
 *   ({@link invalidateRefundReads}).
 *
 * A request belongs to the wallet, network, deposit chain and pool it was sent
 * for. Switching any of them shows that selection's own state.
 *
 * The bearer token comes from the shared {@link useListingAuth} session, so the
 * user signs in **once**. Enigma-only, mirroring the other Listing-session cards.
 */
export function RefundCard() {
  const enigmaActive = useSolverKindActive("enigma");
  const { accessToken, signIn, isSigningIn } = useListingAuth();
  const { address: connectedAddress } = useAccount();
  const chainId = useSymmioChainId();
  const { contractAddress: selectedContractAddress, market } = usePoolScope();
  const queryClient = useQueryClient();
  const refund = useRefundMarket();

  const signedIn = accessToken !== null;
  const depositChain = market?.chainId;
  const isSolana = depositChain === ListingDepositChainId.SOLANA;
  const scope = [connectedAddress ?? "", chainId, depositChain ?? "", selectedContractAddress].join("|");

  // A typed recipient belongs to the selection it was typed for.
  const [recipientInput, setRecipientInput] = useState({ scope, value: "" });
  const typedRecipient = recipientInput.scope === scope ? recipientInput.value.trim() : "";
  const recipient = typedRecipient !== "" ? typedRecipient : isSolana ? "" : (connectedAddress ?? "");
  const recipientValid = isSolana ? SOLANA_ADDRESS.test(recipient) : isAddress(recipient);

  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const nextAttemptId = useRef(0);
  const current = attempt !== null && attempt.scope === scope ? attempt : null;
  const attemptActive = current !== null && ACTIVE_PHASES.includes(current.phase);

  const [watch, setWatch] = useState<Watch | null>(null);
  const [expiredWatch, setExpiredWatch] = useState<Watch | null>(null);
  const watchExpired = watch !== null && expiredWatch === watch;
  const polling = watch !== null && !watchExpired;

  const position = usePoolPosition({
    accessToken: accessToken ?? "",
    userAddress: connectedAddress ?? "",
    tokenContractAddress: selectedContractAddress,
    depositChain: depositChain ?? 0,
    enabled: enigmaActive && depositChain !== undefined,
    refetchInterval: polling ? REFUND_POLL_MS : false,
  });
  // An incomplete history leaves these unknown (null), never zero.
  const refundable = position.data?.refundableToken ?? null;
  const refunding = position.data?.refundingToken ?? null;
  const refunded = position.data?.refundedToken ?? null;
  const amountsKnown = refundable !== null && refunding !== null && refunded !== null;
  const inProgress = refunding !== null && refunding > 0n;
  const nothingToRefund = amountsKnown && refundable === 0n && !inProgress;

  // Reread while this card follows a request or the history shows a refund in progress.
  const needsWatch = attemptActive || inProgress;
  // Each request gets its own window, so a request sent after an expired one is followed too.
  const watchedAttemptId = attemptActive ? current.id : undefined;
  useEffect(() => {
    setWatch((prev) => {
      if (!needsWatch) return null;
      return prev !== null && prev.scope === scope && prev.attemptId === watchedAttemptId
        ? prev
        : { scope, attemptId: watchedAttemptId, since: Date.now() };
    });
  }, [needsWatch, scope, watchedAttemptId]);
  useEffect(() => {
    if (watch === null) return;
    const left = Math.max(0, watch.since + REFUND_WATCH_LIMIT_MS - Date.now());
    const timer = setTimeout(() => setExpiredWatch(watch), left);
    return () => clearTimeout(timer);
  }, [watch]);

  // Move the followed request on from known amounts only. An unchanged read right
  // after acceptance is stale, not a failure: failure needs `refunding` seen first.
  let nextPhase: AttemptPhase | null = null;
  if (current !== null && amountsKnown && (current.phase === "accepted" || current.phase === "refunding")) {
    if (refunding > 0n) nextPhase = current.phase === "refunding" ? null : "refunding";
    else if (refunded > current.startRefunded) nextPhase = "paid";
    else if (current.phase === "refunding") nextPhase = "failed";
  }
  const currentId = current?.id;
  useEffect(() => {
    if (nextPhase === null || currentId === undefined) return;
    setAttempt((prev) => (prev !== null && prev.id === currentId ? { ...prev, phase: nextPhase } : prev));
    // The position read alone moved on; bring the other history views with it once.
    if (nextPhase === "paid" || nextPhase === "failed") void invalidateRefundReads(queryClient);
  }, [nextPhase, currentId, queryClient]);

  const formReady = selectedContractAddress.length > 0 && depositChain !== undefined && recipientValid;
  // Once the watch window ends, the user may ask again; the service answers 54 if it is still running.
  const blockedByAttempt = attemptActive && !(watchExpired && !inProgress);
  const canRefund = formReady && amountsKnown && refundable > 0n && !inProgress && !blockedByAttempt;
  const disabled = !enigmaActive || isSigningIn || refund.isPending || (signedIn && !canRefund);

  function onSubmit() {
    if (!signedIn) {
      signIn();
      return;
    }
    if (accessToken === null || depositChain === undefined || !canRefund || refunded === null) return;
    const id = ++nextAttemptId.current;
    // A new request retires the previous one and its outcome.
    setAttempt({ id, scope, startRefunded: refunded, phase: "sending" });
    // A late answer only updates the request it belongs to.
    const update = (patch: Partial<Attempt>) =>
      setAttempt((prev) => (prev !== null && prev.id === id ? { ...prev, ...patch } : prev));
    refund.mutate(
      { accessToken, marketAddress: selectedContractAddress, depositChain, recipientAddress: recipient },
      {
        onSuccess: (data) => update({ phase: "accepted", refundId: data.refundId }),
        onError: (error) =>
          update(
            isRefundInProgressError(error)
              ? { phase: "accepted", alreadyInProgress: true }
              : { phase: "refused", error },
          ),
      },
    );
  }

  function checkAgain() {
    setWatch({ scope, attemptId: watchedAttemptId, since: Date.now() });
    void position.refetch();
  }

  const showAmounts = signedIn && selectedContractAddress.length > 0 && depositChain !== undefined;
  const readIncomplete = showAmounts && enigmaActive && !position.isLoading && !amountsKnown;

  const recipientHint = !signedIn
    ? "Sign in and pick a pool to refund your rejected deposits on it."
    : selectedContractAddress.length === 0
      ? "Pick a pool above."
      : isSolana
        ? "The Solana address to send the refunded deposit to. Required: the connected wallet is not a Solana wallet."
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
          value={recipientInput.scope === scope ? recipientInput.value : ""}
          onChange={(e) => setRecipientInput({ scope, value: e.target.value })}
          placeholder={isSolana ? "Solana base58 address" : (connectedAddress ?? "0x…")}
          className="font-mono"
          disabled={refund.isPending}
          aria-invalid={typedRecipient !== "" && !recipientValid}
        />
      </Field>

      {showAmounts ? (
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
            hint={polling ? `Checking every ${REFUND_POLL_MS / 1000} s` : undefined}
            testId="refund-refunding"
          />
          <Stat size="sm" label="Refunded" value={formatListingAmount(refunded)} testId="refund-refunded" />
        </div>
      ) : null}

      {readIncomplete ? (
        <ResultWarning testId="refund-read-incomplete">
          Your deposit history could not be read in full, so the amounts are unknown.{" "}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void position.refetch()}
            data-testid="refund-read-again"
          >
            Read again
          </Button>
        </ResultWarning>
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
        ) : signedIn && (inProgress || blockedByAttempt) ? (
          "Refund in progress"
        ) : signedIn ? (
          "Refund"
        ) : (
          "Sign in first"
        )}
      </Button>

      {!enigmaActive ? (
        <ResultNote testId="refund-gate">Switch to Enigma (Arbitrum) to refund rejected deposits.</ResultNote>
      ) : current?.phase === "refused" && current.error ? (
        <ResultError kind={current.error.kind} message={current.error.message} testId="refund-error" />
      ) : current?.phase === "paid" ? (
        <ResultSuccess testId="refund-paid">
          <span className="text-foreground/80 text-xs">Refund paid. The deposits now show as refund.</span>
        </ResultSuccess>
      ) : current?.phase === "failed" ? (
        <ResultWarning testId="refund-failed">
          The refund payment failed. The deposits are rejected again, so you can request the refund again.
        </ResultWarning>
      ) : needsWatch && watchExpired ? (
        <ResultWarning testId="refund-unresolved">
          Still in progress after {REFUND_WATCH_LIMIT_MS / 60_000} minutes, so the card stopped checking. A refund under
          operator review can take hours.{" "}
          <Button type="button" size="sm" variant="outline" onClick={checkAgain} data-testid="refund-check-again">
            Check again
          </Button>
        </ResultWarning>
      ) : current?.alreadyInProgress ? (
        <ResultSuccess testId="refund-in-progress">
          <span className="text-foreground/80 text-xs">
            A refund of these deposits is already in progress. They show as refunding until it is paid, and this card
            checks for it.
          </span>
        </ResultSuccess>
      ) : current?.refundId ? (
        <ResultSuccess testId="refund-success">
          <span className="text-foreground/80 text-xs">
            Refund requested. The payment is sent later; your deposits show as refunding until it is paid, and this card
            checks for it. Refund id: <span className="font-mono">{current.refundId}</span>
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
                : showAmounts && !amountsKnown
                  ? "Reading your deposits on this pool…"
                  : "Pick a pool above and choose where to send the refunded deposits."}
        </ResultNote>
      )}
    </MethodCard>
  );
}
