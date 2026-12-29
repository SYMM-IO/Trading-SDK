"use client";

import { ResultError, ResultNote, ResultSuccess } from "@/components/result";
import { ListSkeleton } from "@/components/skeletons";
import { TxReceipt } from "@/components/tx-result";
import { useGaslessWriteOption } from "@/features/gasless/gasless-write-mode-store";
import { formatUsd } from "@/lib/format";
import { encodeSubAccountHookMetadata } from "@symmio/trading-core";
import {
  SubAccountIsolationType,
  useAccountBalanceInfo,
  useAccountBalanceOf,
  useAccountUpnl,
  useCreateSubAccounts,
  useSymmioConfig,
  useUserSubAccounts,
} from "@symmio/trading-react";
import { Button } from "@symmio/ui/components/button";
import { Input } from "@symmio/ui/components/input";
import { Spinner } from "@symmio/ui/components/spinner";
import { cn } from "@symmio/ui/lib/utils";
import { shortenAddress } from "@symmio/utils";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { Address } from "viem";

interface Props {
  owner?: Address;
  selected?: Address;
  onSelect: (account: Address) => void;
}

/**
 * Wizard step for choosing a subaccount. The subaccount list is fetched here —
 * only while this step is mounted — rather than ahead of time, so data loads in
 * the step that needs it. Each card also surfaces the subaccount's available
 * balance so the user picks the right one at a glance.
 */
export function SubaccountStep({ owner, selected, onSelect }: Props) {
  const subAccounts = useUserSubAccounts({ user: owner });
  const queryClient = useQueryClient();
  const items = subAccounts.data ?? [];

  /**
   * Re-read the subaccount list and invalidate every mounted
   * `useAccountBalanceOf` query so each row refetches its balance in lockstep.
   * Prefix-match on the `"getAccountBalanceOf"` query-key namespace covers
   * every account address the rows fan out to.
   */
  function refreshAll() {
    void subAccounts.refetch();
    void queryClient.invalidateQueries({ queryKey: ["getAccountBalanceOf"] });
    void queryClient.invalidateQueries({ queryKey: ["getAccountBalanceInfo"] });
  }

  if (!owner) {
    return <ResultNote testId="subaccount-step-disconnected">Connect a wallet to load your subaccounts.</ResultNote>;
  }
  if (subAccounts.isLoading) {
    return <ListSkeleton rows={4} testId="subaccount-step-loading" />;
  }
  if (subAccounts.error) {
    return (
      <div className="flex flex-col gap-2">
        <ResultError testId="subaccount-step-error" kind={subAccounts.error.kind} message={subAccounts.error.message} />
        <RefetchButton isRefetching={subAccounts.isRefetching} onClick={refreshAll} testId="subaccount-step-retry" />
      </div>
    );
  }
  if (items.length === 0) {
    return <CreateSubaccountInline owner={owner} onCreated={() => void subAccounts.refetch()} />;
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <span className="text-muted-foreground text-xs">
          {items.length} subaccount{items.length === 1 ? "" : "s"}
        </span>
        <RefetchButton isRefetching={subAccounts.isRefetching} onClick={refreshAll} testId="subaccount-step-retry" />
      </div>
      <div className="grid grid-cols-1 gap-2 @xl/console:grid-cols-2" data-testid="subaccount-step-list">
        {items.map((sub) => (
          <SubAccountOption
            key={sub.accountAddress}
            address={sub.accountAddress}
            name={sub.name}
            isolationType={sub.isolationType}
            active={sub.accountAddress === selected}
            onSelect={onSelect}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * Tiny refetch trigger used by the wizard steps. Shows a spinner while
 * refetching so the user gets feedback without a layout shift.
 */
function RefetchButton({
  isRefetching,
  onClick,
  testId,
}: {
  isRefetching: boolean;
  onClick: () => void;
  testId: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={isRefetching}
      data-testid={testId}
      className="text-foreground hover:bg-muted/60 ring-border/60 disabled:text-muted-foreground inline-flex items-center gap-1.5 rounded px-2 py-1 text-[0.7rem] font-medium tracking-wide uppercase ring-1 transition-colors disabled:cursor-not-allowed disabled:opacity-60"
    >
      {isRefetching ? <Spinner className="size-3" /> : null}
      {isRefetching ? "Refreshing…" : "Refresh"}
    </button>
  );
}

interface SubAccountOptionProps {
  address: Address;
  name?: string;
  /** The sub-account's isolation type — decides which balance the row shows. */
  isolationType: SubAccountIsolationType;
  active: boolean;
  onSelect: (account: Address) => void;
}

/**
 * One row in {@link SubaccountStep}. Wraps the per-row balance query so the
 * hook can be called once per item. The figure follows the sub-account's own
 * isolation type: a `CUSTOM` (cross-margin) sub-account shows its **allocated**
 * balance — the pool its trades spend — the VA isolations their **available**
 * balance.
 */
function SubAccountOption({ address, name, isolationType, active, onSelect }: SubAccountOptionProps) {
  const isCrossMargin = isolationType === SubAccountIsolationType.CUSTOM;
  const availableBalance = useAccountBalanceOf({ account: address, query: { enabled: !isCrossMargin } });
  const balanceInfo = useAccountBalanceInfo({ account: address, query: { enabled: isCrossMargin } });
  const balance = isCrossMargin
    ? { isLoading: balanceInfo.isLoading, error: balanceInfo.error, data: balanceInfo.data?.allocatedBalance }
    : { isLoading: availableBalance.isLoading, error: availableBalance.error, data: availableBalance.data };
  // Live uPnL across the sub-account's open positions (VAs included via the
  // managed pipeline); the row only renders it when open quotes exist.
  const accountUpnl = useAccountUpnl({ account: address });

  return (
    <button
      type="button"
      onClick={() => onSelect(address)}
      data-testid={`subaccount-${address}`}
      className={cn(
        "focus-visible:ring-ring/40 flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition-all outline-none focus-visible:ring-2",
        active
          ? "border-primary/40 bg-primary/5 ring-primary/20 ring-1"
          : "border-border/70 hover:border-border hover:bg-muted/40",
      )}
    >
      <span className="flex min-w-0 flex-col">
        <span className="text-foreground truncate text-sm leading-tight font-medium">{name || "Unnamed"}</span>
        <span className="text-muted-foreground font-mono text-[0.7rem] leading-tight">{shortenAddress(address)}</span>
      </span>
      <span className="flex flex-col items-end justify-between gap-1 self-stretch">
        <BalanceLabel balance={balance} testId={`subaccount-${address}-balance`} />
        {/* Pinned to the card's bottom-right corner. */}
        <UpnlLabel
          upnl={accountUpnl.upnl}
          openPositionCount={accountUpnl.openPositionCount}
          testId={`subaccount-${address}-upnl`}
        />
      </span>
    </button>
  );
}

/**
 * Signed live uPnL for a subaccount card. Rendered only when the account has
 * open positions and every one of them is priced (the hook holds `upnl` at
 * `undefined` until then).
 */
function UpnlLabel({
  upnl,
  openPositionCount,
  testId,
}: {
  upnl: bigint | undefined;
  openPositionCount: number;
  testId: string;
}) {
  if (openPositionCount === 0 || upnl === undefined) return null;
  const positive = upnl >= 0n;
  return (
    <span
      className={cn(
        "text-right font-mono text-[0.7rem] leading-tight",
        positive ? "text-positive" : "text-destructive",
      )}
      data-testid={testId}
    >
      uPnL {positive ? "+" : ""}
      {formatUsd(upnl)}
    </span>
  );
}

/**
 * Inline create-subaccount form shown when the connected wallet has zero
 * subaccounts. Defaults `affiliate` + `symmioCore` to the chain config and uses
 * MARKET_DIRECTION isolation with `singleVAMode` on — same defaults the
 * standalone Subaccounts page suggests.
 */
function CreateSubaccountInline({ owner, onCreated }: { owner: Address; onCreated: () => void }) {
  const chainConfig = useSymmioConfig().getChainConfig();
  const { addresses } = chainConfig;
  const partyBToBind = chainConfig.solvers[chainConfig.defaultSolverId]?.address;
  const [name, setName] = useState("");
  const mutation = useCreateSubAccounts();
  /**
   * This form only renders for a wallet with no sub-accounts, and a relayed
   * `createSubAccounts` must be billed to an existing one, so under the app's
   * `mode: "gasless"` default the relay could only fail with
   * `GASLESS_ACCOUNT_UNRESOLVED`. Pin the call to the wallet path, as the
   * Contracts page form does. A wallet with no gas bootstraps through the
   * gasless deposit settlement instead.
   */
  const write = useGaslessWriteOption("createSubAccounts", {
    blockedReason: "the relayer needs an existing sub-account to bill, and this wallet has none yet",
  });

  useEffect(() => {
    if (mutation.isSuccess) onCreated();
  }, [mutation.isSuccess, onCreated]);

  const trimmed = name.trim();
  const canSubmit = trimmed.length > 0 && !mutation.isPending;

  function handleCreate() {
    if (!canSubmit) return;
    mutation.mutate({
      affiliate: addresses.affiliatesAddress,
      accountsData: [
        {
          name: trimmed,
          /** The affiliate's `onAccountCreation` hook decodes this; `0x` reverts as `HookFailed`. */
          metadata: encodeSubAccountHookMetadata({ partyBToBind }),
          symmioCore: addresses.symmioAddress,
          isolationType: SubAccountIsolationType.MARKET_DIRECTION,
          singleVAMode: true,
        },
      ],
      ...write,
    });
  }

  return (
    <div
      className="border-border/70 bg-muted/20 flex flex-col gap-3 rounded-xl border p-4"
      data-testid="subaccount-step-create"
    >
      <div className="flex flex-col gap-1">
        <span className="text-foreground text-sm font-medium">No subaccounts yet</span>
        <span className="text-muted-foreground text-xs leading-5">
          Create one for {shortenAddress(owner)}. Defaults to MARKET_DIRECTION isolation with single-VA mode on — you
          can tune those later on the Subaccounts page.
        </span>
      </div>

      <div className="flex flex-col gap-2 @lg/console:flex-row">
        <Input
          id="subaccount-step-create-name"
          data-testid="subaccount-step-create-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="My Trading Account"
          maxLength={100}
          className="@lg/console:flex-1"
        />
        <Button type="button" onClick={handleCreate} disabled={!canSubmit} data-testid="subaccount-step-create-submit">
          {mutation.isPending ? <Spinner className="size-4" /> : null}
          {mutation.isPending ? "Creating…" : "Create subaccount"}
        </Button>
      </div>

      {mutation.error ? (
        <ResultError
          testId="subaccount-step-create-error"
          kind={mutation.error.kind}
          code={mutation.error.code}
          message={mutation.error.message}
        />
      ) : null}
      {mutation.isSuccess ? (
        <ResultSuccess testId="subaccount-step-create-success">
          <span className="text-foreground">Submitted. New subaccount appears once mined.</span>
          <TxReceipt
            hash={mutation.data.hash}
            receipt={
              mutation.data.receipt
                ? { blockNumber: mutation.data.receipt.blockNumber, status: String(mutation.data.receipt.status) }
                : undefined
            }
          />
        </ResultSuccess>
      ) : null}
    </div>
  );
}

function BalanceLabel({
  balance,
  testId,
}: {
  /** Kind-appropriate balance slice: allocated (rasa) or available (enigma). */
  balance: { isLoading: boolean; error: unknown; data: bigint | undefined };
  testId: string;
}) {
  if (balance.isLoading) {
    return (
      <span className="text-muted-foreground inline-flex items-center gap-1 text-xs" data-testid={`${testId}-loading`}>
        <Spinner className="size-3" />
      </span>
    );
  }
  if (balance.error) {
    return (
      <span className="text-destructive text-xs" data-testid={`${testId}-error`}>
        —
      </span>
    );
  }
  if (balance.data === undefined) {
    return (
      <span className="text-muted-foreground text-xs" data-testid={`${testId}-empty`}>
        —
      </span>
    );
  }
  return (
    <span className="text-foreground font-mono text-xs leading-tight" data-testid={`${testId}-data`}>
      {formatUsd(balance.data)}
    </span>
  );
}
