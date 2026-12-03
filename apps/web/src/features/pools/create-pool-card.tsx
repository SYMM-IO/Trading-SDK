"use client";

import { Field } from "@/components/field";
import { ResultError, ResultNote, ResultSuccess } from "@/components/result";
import { ListingDepositChainId, isListMarketDepositChain } from "@symmio/trading-core";
import { useListMarket, useWeeklyListingLimit } from "@symmio/trading-react";
import { Button } from "@symmio/ui/components/button";
import { CopyButton } from "@symmio/ui/components/copy-button";
import { Input } from "@symmio/ui/components/input";
import { Spinner } from "@symmio/ui/components/spinner";
import { useState } from "react";
import { MethodCard } from "../inspector/method-card";
import { useSolverKindActive } from "../solvers/solver-target";
import { DepositChainSelect } from "./deposit-chain-select";
import { formatResetAt } from "./format-listing-value";
import { useListingAuth } from "./listing-auth-context";

/**
 * Create pool — list a new token, or relist a delisted one, with the listing
 * backend.
 *
 * One form submits the token address and its pool economics (buy-back ratio,
 * max leverage) through `useListMarket`; on success the service returns the
 * created (or relisted) pool and the custodial **deposit wallet** to seed it.
 *
 * The bearer token comes from the shared {@link useListingAuth} session, so the
 * user signs in **once** (here or on the sign-in card) and this card reuses it.
 * Until signed in the submit button reads "Sign in first" and runs the SIWE
 * exchange instead.
 *
 * Enigma-only: the listing backend lives on Arbitrum, so the button is gated on
 * Enigma being the active solver, mirroring the other Listing-session cards.
 */
export function CreatePoolCard() {
  const enigmaActive = useSolverKindActive("enigma");
  const { accessToken, signIn, isSigningIn } = useListingAuth();
  const create = useListMarket();

  // Weekly-listing gate. Public read of the protocol-global weekly cap — no token,
  // so it loads regardless of sign-in and blocks the create flow at `remaining <= 0`.
  const weekly = useWeeklyListingLimit();
  const limitReached = weekly.data ? weekly.data.remaining <= 0 : false;

  const [tokenContractAddress, setTokenContractAddress] = useState("");
  const [buyBackRatio, setBuyBackRatio] = useState("5");
  const [maxLeverage, setMaxLeverage] = useState("20");
  const [depositChain, setDepositChain] = useState<ListingDepositChainId>(ListingDepositChainId.ARBITRUM_ONE);

  const buyBack = Number(buyBackRatio);
  const leverage = Number(maxLeverage);
  // The picker lists the service's configured deposit chains; listMarket accepts
  // only the ones it can list on, so narrow before submitting.
  const listChain = isListMarketDepositChain(depositChain) ? depositChain : null;
  const validInputs =
    listChain !== null &&
    tokenContractAddress.trim().length > 0 &&
    buyBackRatio.trim().length > 0 &&
    Number.isFinite(buyBack) &&
    maxLeverage.trim().length > 0 &&
    Number.isFinite(leverage);

  const signedIn = accessToken !== null;
  const disabled = !enigmaActive || isSigningIn || create.isPending || limitReached || (signedIn && !validInputs);

  function onSubmit() {
    if (!signedIn) {
      signIn();
      return;
    }
    if (limitReached || listChain === null) return;
    create.mutate({
      accessToken,
      tokenContractAddress: tokenContractAddress.trim(),
      buyBackRatio: buyBack,
      maxLeverage: leverage,
      depositChain: listChain,
      // The endpoint's optional extras are defaulted here in the web layer, not
      // the SDK: an integrating app supplies its own defaults for these.
      isTax: false,
      userWhitelistTax: false,
      additionalChains: [],
      cexList: [],
    });
  }

  return (
    <MethodCard
      testId="method-listMarket"
      name="listMarket"
      mutability="nonpayable"
      description="Create pool — list a new token, or relist a delisted one, with the listing backend. Sign in once, submit the token and its pool economics, then seed the returned deposit wallet. Enigma-only."
    >
      <Field label="tokenContractAddress" htmlFor="create-pool-token-address">
        <Input
          id="create-pool-token-address"
          data-testid="create-pool-token-address"
          value={tokenContractAddress}
          onChange={(e) => setTokenContractAddress(e.target.value)}
          placeholder="0x…"
          className="font-mono"
          disabled={create.isPending}
        />
      </Field>

      <Field label="depositChain" htmlFor="create-pool-deposit-chain">
        <DepositChainSelect
          idPrefix="create-pool-deposit-chain"
          value={depositChain}
          onValueChange={setDepositChain}
          disabled={create.isPending}
        />
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="buyBackRatio (0–100)" htmlFor="create-pool-buyback">
          <Input
            id="create-pool-buyback"
            data-testid="create-pool-buyback"
            type="number"
            inputMode="decimal"
            min={0}
            max={100}
            value={buyBackRatio}
            onChange={(e) => setBuyBackRatio(e.target.value)}
            placeholder="5"
            className="font-mono"
            disabled={create.isPending}
            aria-invalid={buyBackRatio.trim().length > 0 && !Number.isFinite(buyBack)}
          />
        </Field>
        <Field label="maxLeverage" htmlFor="create-pool-leverage">
          <Input
            id="create-pool-leverage"
            data-testid="create-pool-leverage"
            type="number"
            inputMode="numeric"
            min={1}
            max={100}
            value={maxLeverage}
            onChange={(e) => setMaxLeverage(e.target.value)}
            placeholder="20"
            className="font-mono"
            disabled={create.isPending}
            aria-invalid={maxLeverage.trim().length > 0 && !Number.isFinite(leverage)}
          />
        </Field>
      </div>

      <Button type="button" size="sm" disabled={disabled} onClick={onSubmit} data-testid="create-pool-submit">
        {create.isPending ? (
          <>
            <Spinner className="size-4" /> Creating pool…
          </>
        ) : isSigningIn ? (
          <>
            <Spinner className="size-4" /> Signing in…
          </>
        ) : signedIn ? (
          "Create pool"
        ) : (
          "Sign in first"
        )}
      </Button>

      {signedIn && weekly.data ? (
        <span className="text-muted-foreground text-xs" data-testid="create-pool-weekly-status">
          {weekly.data.remaining} of {weekly.data.limit} listings left this week
        </span>
      ) : null}

      {signedIn && limitReached && weekly.data ? (
        <ResultNote testId="create-pool-weekly-limit">
          Weekly listing limit reached — no more pools can be listed until it resets (
          {formatResetAt(weekly.data.resetAt)}).
        </ResultNote>
      ) : null}

      <ResultNote testId="create-pool-note">
        Max leverage is fixed at 20 for now. The tax, whitelist, extra-chain and CEX options are sent as defaults (
        <code>false</code> / <code>[]</code>).
      </ResultNote>

      <ResultNote testId="create-pool-relist-note">
        A delisted token is relisted through the same call: it returns to <code>waiting_for_deposit</code> with a
        deposit wallet, and its original listing time is kept. A market that exists in any other status is rejected by
        the service.
      </ResultNote>

      {!enigmaActive ? (
        <ResultNote testId="create-pool-gate">Switch to Enigma (Arbitrum) to create a pool.</ResultNote>
      ) : create.error ? (
        <ResultError kind={create.error.kind} message={create.error.message} testId="create-pool-error" />
      ) : create.data ? (
        <ResultSuccess testId="create-pool-success">
          <span className="text-foreground/60 text-xs tracking-wide uppercase">
            {create.data.tokenTicker} · {create.data.tokenName} · {create.data.marketStatus}
          </span>
          <span className="text-foreground/70 text-xs">Send the listing deposit to seed the pool:</span>
          <div className="flex items-center gap-1.5">
            <span className="text-foreground max-w-[80%] truncate font-mono text-xs" data-testid="create-pool-wallet">
              {create.data.walletPublicKey ?? "—"}
            </span>
            {create.data.walletPublicKey ? (
              <CopyButton value={create.data.walletPublicKey} label="Copy deposit wallet" className="size-5" />
            ) : null}
          </div>
        </ResultSuccess>
      ) : (
        <ResultNote testId="create-pool-idle">
          {signedIn
            ? "Submit a token and its pool economics to open a listing application."
            : "Sign in to create a pool."}
        </ResultNote>
      )}
    </MethodCard>
  );
}
