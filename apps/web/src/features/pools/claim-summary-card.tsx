"use client";

import { ResultError, ResultNote, ResultWarning } from "@/components/result";
import { Stat } from "@/components/stat";
import type { PoolClaimSummaryItem } from "@symmio/trading-core";
import { useClaimSummary } from "@symmio/trading-react";
import { Badge } from "@symmio/ui/components/badge";
import { Button } from "@symmio/ui/components/button";
import { DataTable, type DataTableColumn } from "@symmio/ui/components/data-table";
import { Pagination } from "@symmio/ui/components/pagination";
import { cn } from "@symmio/ui/lib/utils";
import { useState } from "react";
import { MethodCard } from "../inspector/method-card";
import { useSolverKindActive } from "../solvers/solver-target";
import { claimReasonLabel, ClaimStatusBadge } from "./claim-status-display";
import { ABSENT, depositChainLabel, formatListingRewardAmount, formatListingRewardUsd } from "./format-listing-value";
import { useListingAuth } from "./listing-auth-context";
import { SignInNote } from "./sign-in-note";
import { useClaimSummaryUnavailable } from "./use-claim-summary-unavailable";
import { useServerPage } from "./use-server-page";

const COLUMNS: DataTableColumn<PoolClaimSummaryItem>[] = [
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
    id: "claimable",
    header: "Claimable (USDC)",
    cell: (row) => formatListingRewardAmount(row.claimableReward),
    cellClassName: "text-foreground font-mono",
  },
  {
    id: "reserved",
    header: "Reserved (USDC)",
    cell: (row) => formatListingRewardAmount(row.reservedReward),
    cellClassName: "font-mono",
  },
  {
    id: "eligible",
    header: "Claim All",
    cell: (row) =>
      row.eligible ? (
        <Badge variant="positive">Included</Badge>
      ) : (
        <span className="text-muted-foreground">{row.reason ? claimReasonLabel(row.reason) : "Not included"}</span>
      ),
  },
  {
    id: "claim",
    header: "Last claim",
    align: "end",
    cell: (row) =>
      row.claimStatus ? (
        <ClaimStatusBadge status={row.claimStatus} />
      ) : (
        <span className="text-muted-foreground">{ABSENT}</span>
      ),
  },
];

/**
 * Claim summary — what the signed-in user can claim across every pool: the totals, the
 * current fee, and for each pool whether Claim All includes it and why not.
 *
 * The service decides what is eligible, so the card shows its answer instead of comparing
 * balances with the claim minimum. A deployment without the endpoint reads as
 * "not available" and never as "nothing to claim".
 */
export function ClaimSummaryCard() {
  const enigmaActive = useSolverKindActive("enigma");
  const { accessToken } = useListingAuth();

  return (
    <MethodCard
      testId="method-getClaimSummary"
      name="getClaimSummary"
      mutability="view"
      description="Claim summary — what you can claim across every pool, the current fee, and why a pool would be left out of Claim All. Sign in once. Enigma-only."
      wide
    >
      {!enigmaActive ? (
        <ResultNote testId="claim-summary-gate">Switch to Enigma (Arbitrum) to read your claim summary.</ResultNote>
      ) : accessToken === null ? (
        <SignInNote testId="claim-summary-idle" buttonTestId="claim-summary-sign-in">
          Sign in to read your claim summary.
        </SignInNote>
      ) : (
        <ClaimSummary key={accessToken} accessToken={accessToken} />
      )}
    </MethodCard>
  );
}

interface Props {
  /** The listing session's bearer token. */
  accessToken: string;
}

function ClaimSummary({ accessToken }: Props) {
  const pager = useServerPage(10);
  const { data, error, isFetching, isPlaceholderData, refetch } = useClaimSummary({
    accessToken,
    start: pager.start,
    size: pager.pageSize,
    /** Keep the current page on screen, dimmed, while the next one loads. */
    query: { placeholderData: (previous) => previous },
  });
  const isUnavailable = useClaimSummaryUnavailable({ data, error });

  // Kept from the last page that was read, so a page that cannot be read leaves a way back.
  const [count, setCount] = useState(0);
  if (data !== undefined && data.count !== count) setCount(data.count);
  const pagination =
    count > 0 ? (
      <Pagination
        page={pager.page}
        pageCount={pager.pageCount(count)}
        pageSize={pager.pageSize}
        total={count}
        onPageChange={pager.setPage}
        onPageSizeChange={pager.setPageSize}
        testId="claim-summary-table-pagination"
      />
    ) : null;

  if (isUnavailable) {
    return (
      <ResultNote testId="claim-summary-unavailable">This deployment does not offer a claim summary yet.</ResultNote>
    );
  }
  if (error && data === undefined) {
    return (
      <div className="flex flex-col gap-5">
        <ResultError kind={error.kind} message={error.message} testId="claim-summary-error" />
        {pagination}
      </div>
    );
  }
  if (data === undefined) {
    return (
      <ResultNote testId="claim-summary-loading" loading>
        Loading your claim summary…
      </ResultNote>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {error ? (
        <ResultWarning testId="claim-summary-stale">
          The summary could not be refreshed. This is the last one that was read.{" "}
          <Button type="button" size="xs" variant="outline" disabled={isFetching} onClick={() => void refetch()}>
            Try again
          </Button>
        </ResultWarning>
      ) : null}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat
          size="sm"
          label="Claim All now"
          value={formatListingRewardUsd(data.totalEligibleReward)}
          hint="Eligible pools, before the fee"
          testId="claim-summary-eligible"
        />
        <Stat
          size="sm"
          label="Claimable"
          value={formatListingRewardUsd(data.totalClaimableReward)}
          hint="Every pool, eligible or not"
          testId="claim-summary-claimable"
        />
        <Stat
          size="sm"
          label="Reserved"
          value={formatListingRewardUsd(data.totalReservedReward)}
          hint="Held by running claims"
          testId="claim-summary-reserved"
        />
        <Stat
          size="sm"
          label="Fee"
          value={formatListingRewardUsd(data.claimFeeUsdc)}
          hint="Per payout, once for Claim All"
          testId="claim-summary-fee"
        />
      </div>
      <DataTable
        testId="claim-summary-table"
        columns={COLUMNS}
        data={data.items}
        getRowId={(row) => row.walletId}
        hidePagination
        className={cn("transition-opacity", isPlaceholderData && "opacity-50")}
        emptyMessage="You have no pool positions."
      />
      {pagination}
    </div>
  );
}
