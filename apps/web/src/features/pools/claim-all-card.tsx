"use client";

import { ResultError, ResultNote, ResultSuccess, ResultWarning } from "@/components/result";
import {
  PoolClaimAllStatus,
  type PoolClaimAllItem,
  type PoolClaimAllOperation,
  type PoolClaimSummary,
} from "@symmio/trading-core";
import {
  isClaimFeeChangedError,
  isPoolClaimSettled,
  useClaimAllOperation,
  useClaimAllProfits,
  useClaimSummary,
  usePoolClaim,
} from "@symmio/trading-react";
import { Button } from "@symmio/ui/components/button";
import { DataTable, type DataTableColumn } from "@symmio/ui/components/data-table";
import { Pagination } from "@symmio/ui/components/pagination";
import { Spinner } from "@symmio/ui/components/spinner";
import { cn } from "@symmio/ui/lib/utils";
import { useState } from "react";
import { isAddress } from "viem";
import { MethodCard } from "../inspector/method-card";
import { SubAccountField } from "../inspector/subaccount-field";
import { useSolverKindActive } from "../solvers/solver-target";
import { claimReasonLabel, ClaimStatusBadge } from "./claim-status-display";
import { shortAddress, timestamp } from "./detail-tables/shared";
import { ABSENT, depositChainLabel, formatListingRewardAmount } from "./format-listing-value";
import { useListingAuth } from "./listing-auth-context";
import { SignInNote } from "./sign-in-note";
import { useClaimAttempt } from "./use-claim-attempt";
import { useClaimSummaryUnavailable } from "./use-claim-summary-unavailable";
import { useServerPage } from "./use-server-page";

const COLUMNS: DataTableColumn<PoolClaimAllItem>[] = [
  {
    id: "pool",
    header: "Pool",
    align: "start",
    cell: (row) => (
      <span className="flex flex-col leading-tight" title={row.tokenContractAddress}>
        <span className="text-foreground font-medium">{row.tokenTicker}</span>
        <span className="text-muted-foreground/80 text-[0.7rem]">{depositChainLabel(row.depositChain)}</span>
      </span>
    ),
  },
  {
    id: "status",
    header: "Status",
    cell: (row) => <ClaimStatusBadge status={row.status} />,
  },
  {
    id: "reason",
    header: "Reason",
    cell: (row) => (
      <span className="text-muted-foreground" title={row.errorMessage ?? undefined}>
        {row.reason ? claimReasonLabel(row.reason) : ABSENT}
      </span>
    ),
  },
  {
    id: "amount",
    header: "Before fee (USDC)",
    align: "end",
    cell: (row) => formatListingRewardAmount(row.amount),
    cellClassName: "text-foreground font-mono",
  },
];

/**
 * Claim All — claim the rewards of every eligible pool with one request and one payout to
 * a sub-account, then follow it pool by pool.
 *
 * An accepted request is not a payout: the card says "submitted" until the service reports
 * a final status. The claim summary names the latest operation and the ones still running,
 * so a reload picks them up.
 */
export function ClaimAllCard() {
  const enigmaActive = useSolverKindActive("enigma");
  const { accessToken } = useListingAuth();
  // Held here, because a sign-in that expires on the retry of a lost request must not lose its key.
  const attempt = useClaimAttempt();

  return (
    <MethodCard
      testId="method-claimAllProfits"
      name="claimAllProfits"
      mutability="nonpayable"
      description="Claim All — claim your rewards from every eligible pool with one payout to a sub-account, and follow the result pool by pool. Sign in once. Enigma-only."
      wide
    >
      {!enigmaActive ? (
        <ResultNote testId="claim-all-gate">Switch to Enigma (Arbitrum) to claim pool rewards.</ResultNote>
      ) : accessToken === null ? (
        <SignInNote testId="claim-all-idle" buttonTestId="claim-all-sign-in">
          Sign in to claim your rewards from every pool.
        </SignInNote>
      ) : (
        <ClaimAll key={accessToken} accessToken={accessToken} attempt={attempt} />
      )}
    </MethodCard>
  );
}

interface ClaimAllProps {
  /** The listing session's bearer token. */
  accessToken: string;
  attempt: ReturnType<typeof useClaimAttempt>;
}

/** Keyed on the session: another wallet starts without this one's request or result. */
function ClaimAll({ accessToken, attempt }: ClaimAllProps) {
  const summary = useClaimSummary({ accessToken });
  const isUnavailable = useClaimSummaryUnavailable(summary);
  const claimAll = useClaimAllProfits();
  const operationIds = useFollowedOperations(summary.data, claimAll.data?.operationId);
  const poolClaimIds = useSeenRunning(runningPoolClaims(summary.data));

  if (isUnavailable) {
    return <ResultNote testId="claim-all-unavailable">This deployment does not offer Claim All yet.</ResultNote>;
  }
  // A failed refresh keeps the last summary, so a running claim stays on screen.
  if (summary.data === undefined) {
    return summary.error ? (
      <ResultError kind={summary.error.kind} message={summary.error.message} testId="claim-all-summary-error" />
    ) : (
      <ResultNote testId="claim-all-loading" loading>
        Loading what you can claim…
      </ResultNote>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <ClaimAllForm
        accessToken={accessToken}
        attempt={attempt}
        claimAll={claimAll}
        summary={summary.data}
        isRefreshing={summary.isFetching}
        refreshFailed={summary.isError}
        onRefresh={() => void summary.refetch()}
      />
      {operationIds.map((operationId) => (
        <ClaimAllResult
          key={operationId}
          accessToken={accessToken}
          operationId={operationId}
          accepted={claimAll.data?.operationId === operationId ? claimAll.data : undefined}
        />
      ))}
      {poolClaimIds.map((claimRequestId) => (
        <PoolClaimFollower key={claimRequestId} accessToken={accessToken} claimRequestId={claimRequestId} />
      ))}
    </div>
  );
}

/** The running claims of one pool each. The ones that belong to a Claim All are followed with it. */
function runningPoolClaims(summary: PoolClaimSummary | undefined): string[] {
  return (summary?.items ?? []).flatMap(({ claimRequestId, claimStatus, operationId }) =>
    claimRequestId !== null &&
    operationId === null &&
    claimStatus !== null &&
    !isPoolClaimSettled({ status: claimStatus })
      ? [claimRequestId]
      : [],
  );
}

interface PoolClaimFollowerProps {
  accessToken: string;
  claimRequestId: string;
}

/**
 * Shows nothing: {@link usePoolClaim} refreshes the amounts on the page when the claim ends. The Claim
 * card follows only the claim it shows, so not one of another pool, or one from before a reload.
 */
function PoolClaimFollower({ accessToken, claimRequestId }: PoolClaimFollowerProps) {
  usePoolClaim({ accessToken, claimRequestId });
  return null;
}

/**
 * The operation just started, the latest one, and every one still running. A later request,
 * from another tab for example, becomes the latest even when it skipped every pool, and
 * must not hide a claim whose payout is still on its way.
 */
function useFollowedOperations(summary: PoolClaimSummary | undefined, acceptedId: string | undefined): string[] {
  const running = (summary?.items ?? []).flatMap(({ claimStatus, operationId }) =>
    operationId !== null && claimStatus !== null && !isPoolClaimSettled({ status: claimStatus }) ? [operationId] : [],
  );
  const ids = [acceptedId, summary?.latestOperationId, ...useSeenRunning(running)];
  return [...new Set(ids.filter((id) => typeof id === "string"))];
}

/**
 * The ids that are running, and those that were while this card was open. The summary can report the end
 * first: a claim that left the list then would neither show its result nor refresh what it changed.
 */
function useSeenRunning(running: string[]): string[] {
  const [seen, setSeen] = useState<string[]>([]);
  const added = [...new Set(running)].filter((id) => !seen.includes(id));
  if (added.length > 0) setSeen([...added, ...seen]);
  return [...added, ...seen];
}

interface ClaimAllFormProps {
  accessToken: string;
  attempt: ReturnType<typeof useClaimAttempt>;
  claimAll: ReturnType<typeof useClaimAllProfits>;
  summary: PoolClaimSummary;
  /** `summary` is being read again: right after a claim it still shows the claimed rewards. */
  isRefreshing: boolean;
  /** The last read failed, so `summary` is an older answer. */
  refreshFailed: boolean;
  onRefresh: () => void;
}

function ClaimAllForm({
  accessToken,
  attempt,
  claimAll,
  summary,
  isRefreshing,
  refreshFailed,
  onRefresh,
}: ClaimAllFormProps) {
  const [accountAddress, setAccountAddress] = useState("");
  const [latestAtSubmit, setLatestAtSubmit] = useState(summary.latestOperationId);

  const accountValid = isAddress(accountAddress);
  const hasEligible = summary.totalEligibleReward > 0n;
  const eligible = formatListingRewardAmount(summary.totalEligibleReward);
  const isOutdated = isRefreshing || refreshFailed;
  // A newer operation means a request with a lost answer went through: its result replaces the error.
  const error = summary.latestOperationId === latestAtSubmit ? claimAll.error : null;

  function onSubmit() {
    const expectedFee = summary.claimFeeUsdc;
    setLatestAtSubmit(summary.latestOperationId);
    claimAll.mutate(
      {
        accessToken,
        accountAddress,
        expectedFee,
        // The key of a request that went through after all would only bring its operation back.
        idempotencyKey: attempt.keyFor(accountAddress, expectedFee, summary.latestOperationId ?? ""),
      },
      { onSettled: (_operation, refusal) => attempt.settle(refusal) },
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="border-border/60 flex flex-col gap-1 border-b pb-3 text-xs">
        <Row label="Eligible rewards" value={`${eligible} USDC`} testId="claim-all-eligible" />
        {summary.totalFee > 0n ? (
          <>
            <Row
              label="Claim fee"
              value={`${formatListingRewardAmount(summary.totalFee)} USDC`}
              testId="claim-all-fee"
            />
            <Row
              label="You receive"
              value={`${formatListingRewardAmount(summary.totalNetAmount)} USDC`}
              testId="claim-all-net"
            />
          </>
        ) : null}
      </div>

      <SubAccountField
        idPrefix="claim-all"
        label="account_address (receives USDC)"
        value={accountAddress}
        onValueChange={setAccountAddress}
        hint={hasEligible ? undefined : "No pool is eligible right now. The claim summary says why."}
        invalid={accountAddress.length > 0 && !accountValid}
      />

      <Button
        type="button"
        size="sm"
        disabled={!hasEligible || !accountValid || isOutdated || claimAll.isPending}
        onClick={onSubmit}
        data-testid="claim-all-submit"
      >
        {claimAll.isPending ? (
          <>
            <Spinner className="size-4" /> Submitting…
          </>
        ) : (
          "Claim All"
        )}
      </Button>

      {isClaimFeeChangedError(error) ? (
        <ResultWarning testId="claim-all-fee-changed">
          The claim fee changed, so nothing was claimed.{" "}
          {isOutdated ? "Wait for the new amounts, then claim again." : "Check the new amounts above and claim again."}
        </ResultWarning>
      ) : error ? (
        <ResultError kind={error.kind} message={error.message} testId="claim-all-error" />
      ) : null}
      {refreshFailed ? (
        <ResultWarning testId="claim-all-summary-stale">
          The amounts above could not be refreshed, so claiming is paused.{" "}
          <Button type="button" size="xs" variant="outline" disabled={isRefreshing} onClick={onRefresh}>
            Try again
          </Button>
        </ResultWarning>
      ) : null}
    </div>
  );
}

interface RowProps {
  label: string;
  value: string;
  testId: string;
}

function Row({ label, value, testId }: RowProps) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-mono text-sm" data-testid={testId}>
        {value}
      </span>
    </div>
  );
}

interface ClaimAllResultProps {
  accessToken: string;
  operationId: string;
  /** The service's answer to the request that started it, when that happened on this page. */
  accepted?: PoolClaimAllOperation;
}

/** Keyed on the operation, so its rows and page never carry over to the next one. */
function ClaimAllResult({ accessToken, operationId, accepted }: ClaimAllResultProps) {
  const pager = useServerPage(10);
  const { data, dataUpdatedAt, error, isFetching, isPlaceholderData, refetch } = useClaimAllOperation({
    accessToken,
    operationId,
    start: pager.start,
    size: pager.pageSize,
    query: { placeholderData: (previous) => previous },
  });

  // Every page is a query of its own: one that cannot be read has no `data`, and one that was opened
  // before still has its old answer. The status covers every pool, so keep the newest answer of any page.
  const [newest, setNewest] = useState({ operation: data, readAt: dataUpdatedAt });
  if (dataUpdatedAt > newest.readAt) setNewest({ operation: data, readAt: dataUpdatedAt });
  const known = newest.operation;
  const operation = known ?? accepted;

  if (operation === undefined) {
    return error ? (
      <ResultError kind={error.kind} message={error.message} testId="claim-all-status-error" />
    ) : (
      <ResultNote testId="claim-all-status-loading" loading>
        Reading your last Claim All…
      </ResultNote>
    );
  }

  return (
    <div className="flex flex-col gap-3" data-testid="claim-all-result">
      <ClaimAllOutcome operation={operation} />
      {error ? (
        <ResultWarning testId="claim-all-status-stale">
          The latest status could not be read. This is the last known result.{" "}
          <Button type="button" size="xs" variant="outline" disabled={isFetching} onClick={() => void refetch()}>
            Check again
          </Button>
        </ResultWarning>
      ) : null}
      <p className="text-muted-foreground text-xs">
        Started {timestamp(operation.time)}, destination {shortAddress(operation.accountAddress)}
        {operation.transactionHash ? `, transaction ${shortAddress(operation.transactionHash)}` : ""}
      </p>
      {data ? (
        <DataTable
          testId="claim-all-table"
          columns={COLUMNS}
          data={data.items}
          getRowId={(row) => row.walletId}
          hidePagination
          className={cn("transition-opacity", isPlaceholderData && "opacity-50")}
          emptyMessage="This Claim All had no pools."
        />
      ) : null}
      {known && known.count > 0 ? (
        <Pagination
          page={pager.page}
          pageCount={pager.pageCount(known.count)}
          pageSize={pager.pageSize}
          total={known.count}
          onPageChange={pager.setPage}
          onPageSizeChange={pager.setPageSize}
          testId="claim-all-table-pagination"
        />
      ) : null}
    </div>
  );
}

interface ClaimAllOutcomeProps {
  operation: PoolClaimAllOperation;
}

/** It can be an old operation, so it says what happened then, and not what can be claimed now. */
function ClaimAllOutcome({ operation }: ClaimAllOutcomeProps) {
  const { status, processing, succeeded, failed, skipped } = operation;
  const net = `${formatListingRewardAmount(operation.totalNetAmount)} USDC`;

  switch (status) {
    case PoolClaimAllStatus.COMPLETED:
      return (
        <ResultSuccess testId="claim-all-completed">
          <span className="text-foreground/80 text-xs">
            Claimed {net} from {poolCount(succeeded)}
            {skipped > 0 ? `, ${skipped} skipped` : ""}.
          </span>
        </ResultSuccess>
      );
    case PoolClaimAllStatus.PARTIAL:
      return (
        <ResultWarning testId="claim-all-partial">
          Claimed {net} from {poolCount(succeeded)}. The payout for {poolCount(failed)} failed, and those rewards were
          released.
        </ResultWarning>
      );
    case PoolClaimAllStatus.FAILED:
      return (
        <ResultError
          testId="claim-all-failed"
          message="Claim All failed. Nothing was paid, and the rewards were released."
        />
      );
    case PoolClaimAllStatus.SKIPPED:
      return <ResultNote testId="claim-all-skipped">No pool was eligible, so nothing was claimed.</ResultNote>;
    default:
      return (
        <ResultNote testId="claim-all-processing" loading>
          Claim submitted. {processing} of {poolCount(operation.count)} {processing === 1 ? "is" : "are"} waiting for
          the payout.
        </ResultNote>
      );
  }
}

function poolCount(count: number): string {
  return `${count} ${count === 1 ? "pool" : "pools"}`;
}
