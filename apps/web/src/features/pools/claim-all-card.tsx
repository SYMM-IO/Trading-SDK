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
  useClaimAllOperation,
  useClaimAllProfits,
  useClaimSummary,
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
import { isClaimSummaryUnavailable } from "./is-claim-summary-unavailable";
import { useListingAuth } from "./listing-auth-context";
import { SignInNote } from "./sign-in-note";
import { useClaimAttempt } from "./use-claim-attempt";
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
    header: "Amount (USDC)",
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
 * a final status. The latest operation comes back from the claim summary, so a reload picks
 * up a claim that is still running.
 */
export function ClaimAllCard() {
  const enigmaActive = useSolverKindActive("enigma");
  const { accessToken } = useListingAuth();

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
        <ClaimAll key={accessToken} accessToken={accessToken} />
      )}
    </MethodCard>
  );
}

interface ClaimAllProps {
  /** The listing session's bearer token. */
  accessToken: string;
}

/** Keyed on the session: another wallet starts without this one's request or result. */
function ClaimAll({ accessToken }: ClaimAllProps) {
  const summary = useClaimSummary({ accessToken });
  const claimAll = useClaimAllProfits();

  /** A failed refresh keeps the last summary, so a running claim stays on screen. */
  if (summary.data === undefined) {
    if (isClaimSummaryUnavailable(summary.error)) {
      return <ResultNote testId="claim-all-unavailable">This deployment does not offer Claim All yet.</ResultNote>;
    }
    return summary.error ? (
      <ResultError kind={summary.error.kind} message={summary.error.message} testId="claim-all-summary-error" />
    ) : (
      <ResultNote testId="claim-all-loading" loading>
        Loading what you can claim…
      </ResultNote>
    );
  }

  const operationId = claimAll.data?.operationId ?? summary.data.latestOperationId;

  return (
    <div className="flex flex-col gap-5">
      <ClaimAllForm
        accessToken={accessToken}
        claimAll={claimAll}
        summary={summary.data}
        isOutdated={summary.isFetching || summary.isError}
      />
      {operationId ? <ClaimAllResult key={operationId} accessToken={accessToken} operationId={operationId} /> : null}
    </div>
  );
}

interface ClaimAllFormProps {
  accessToken: string;
  claimAll: ReturnType<typeof useClaimAllProfits>;
  summary: PoolClaimSummary;
  /** Whether `summary` is being read again, or could not be: right after a claim it still shows the claimed rewards. */
  isOutdated: boolean;
}

function ClaimAllForm({ accessToken, claimAll, summary, isOutdated }: ClaimAllFormProps) {
  const [accountAddress, setAccountAddress] = useState("");
  const attempt = useClaimAttempt();

  const accountValid = isAddress(accountAddress);
  const hasEligible = summary.totalEligibleReward > 0n;
  const eligible = formatListingRewardAmount(summary.totalEligibleReward);

  function onSubmit() {
    const expectedFee = summary.claimFeeUsdc;
    claimAll.mutate(
      {
        accessToken,
        accountAddress,
        expectedFee,
        idempotencyKey: attempt.keyFor(accountAddress, expectedFee),
      },
      { onSettled: (_operation, error) => attempt.settle(error) },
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

      {isClaimFeeChangedError(claimAll.error) ? (
        <ResultWarning testId="claim-all-fee-changed">
          The claim fee changed, so nothing was claimed. Check the new amounts above and claim again.
        </ResultWarning>
      ) : claimAll.error ? (
        <ResultError kind={claimAll.error.kind} message={claimAll.error.message} testId="claim-all-error" />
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
}

/** Keyed on the operation, so its rows and page never carry over to the next one. */
function ClaimAllResult({ accessToken, operationId }: ClaimAllResultProps) {
  const pager = useServerPage(10);
  const { data, error, isPlaceholderData } = useClaimAllOperation({
    accessToken,
    operationId,
    start: pager.start,
    size: pager.pageSize,
    query: { placeholderData: (previous) => previous },
  });

  if (data === undefined) {
    return error ? (
      <ResultError kind={error.kind} message={error.message} testId="claim-all-status-error" />
    ) : (
      <ResultNote testId="claim-all-status-loading" loading>
        Reading your latest Claim All…
      </ResultNote>
    );
  }

  return (
    <div className="flex flex-col gap-3" data-testid="claim-all-result">
      <ClaimAllOutcome operation={data} />
      {error ? (
        <ResultNote testId="claim-all-status-stale">
          The latest status could not be read. This is the last known result.
        </ResultNote>
      ) : null}
      <p className="text-muted-foreground text-xs">
        Started {timestamp(data.time)}, paid to {shortAddress(data.accountAddress)}
        {data.transactionHash ? `, transaction ${shortAddress(data.transactionHash)}` : ""}
      </p>
      <DataTable
        testId="claim-all-table"
        columns={COLUMNS}
        data={data.items}
        getRowId={(row) => row.walletId}
        hidePagination
        className={cn("transition-opacity", isPlaceholderData && "opacity-50")}
        emptyMessage="This Claim All had no pools."
      />
      {data.count > 0 ? (
        <Pagination
          page={pager.page}
          pageCount={pager.pageCount(data.count)}
          pageSize={pager.pageSize}
          total={data.count}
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

function ClaimAllOutcome({ operation }: ClaimAllOutcomeProps) {
  const { status, processing, succeeded, failed, skipped } = operation;
  const net = `${formatListingRewardAmount(operation.totalNetAmount)} USDC`;

  switch (status) {
    case PoolClaimAllStatus.COMPLETED:
      return (
        <ResultSuccess testId="claim-all-completed">
          <span className="text-foreground/80 text-xs">
            Claimed {net} from {succeeded} pools{skipped > 0 ? `, ${skipped} skipped` : ""}.
          </span>
        </ResultSuccess>
      );
    case PoolClaimAllStatus.PARTIAL:
      return (
        <ResultWarning testId="claim-all-partial">
          Claimed {net} from {succeeded} pools. {failed} failed, and their rewards are claimable again.
        </ResultWarning>
      );
    case PoolClaimAllStatus.FAILED:
      return (
        <ResultError
          testId="claim-all-failed"
          message="Claim All failed. Nothing was paid, and your rewards are claimable again."
        />
      );
    case PoolClaimAllStatus.SKIPPED:
      return <ResultNote testId="claim-all-skipped">No pool was eligible, so nothing was claimed.</ResultNote>;
    default:
      return (
        <ResultNote testId="claim-all-processing" loading>
          Claim submitted. {processing} of {operation.count} pools are waiting for their payout.
        </ResultNote>
      );
  }
}
