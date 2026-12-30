"use client";

import { ResultError, ResultNote, ResultWarning } from "@/components/result";
import { PoolClaimStatus, type PoolClaim } from "@symmio/trading-core";
import { isPoolClaimSettled, useClaimHistory } from "@symmio/trading-react";
import { Button } from "@symmio/ui/components/button";
import { DataTable, type DataTableColumn } from "@symmio/ui/components/data-table";
import { Pagination } from "@symmio/ui/components/pagination";
import { cn } from "@symmio/ui/lib/utils";
import { MethodCard } from "../inspector/method-card";
import { useSolverKindActive } from "../solvers/solver-target";
import { ClaimStatusBadge } from "./claim-status-display";
import { shortAddress, timestamp } from "./detail-tables/shared";
import { formatListingRewardAmount } from "./format-listing-value";
import { useListingAuth } from "./listing-auth-context";
import { usePoolScope } from "./pool-scope";
import { SignInNote } from "./sign-in-note";
import { useServerPage } from "./use-server-page";

const COLUMNS: DataTableColumn<PoolClaim>[] = [
  {
    id: "amount",
    header: "Before fee (USDC)",
    align: "start",
    cell: (row) => formatListingRewardAmount(row.amount),
    cellClassName: "text-foreground font-mono",
  },
  {
    id: "status",
    header: "Status",
    cell: (row) => <ClaimStatusBadge status={row.status} />,
  },
  {
    id: "account",
    header: "Pays to",
    cell: (row) => (
      <span className="text-muted-foreground font-mono" title={row.accountAddress}>
        {shortAddress(row.accountAddress)}
      </span>
    ),
  },
  {
    id: "tx",
    header: "Tx",
    cell: (row) =>
      row.transactionHash ? (
        <span className="text-muted-foreground font-mono" title={row.transactionHash}>
          {shortAddress(row.transactionHash)}
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    id: "time",
    header: "Time",
    align: "end",
    widthClassName: "min-w-36",
    cell: (row) => <span className="text-muted-foreground">{timestamp(row.time)}</span>,
  },
];

/**
 * Claim history — the signed-in user's pool-reward claims, newest first. Running and
 * failed claims are listed too, so each row carries its status.
 *
 * Authed and scoped to the caller: {@link useClaimHistory} only returns claims
 * the user owns, using the bearer token from the shared {@link useListingAuth}
 * session. When a pool is picked in the section's shared picker
 * ({@link usePoolScope}) the list narrows to that pool; otherwise it shows the
 * user's claims across every pool.
 *
 * Enigma-only: the listing backend lives on Arbitrum, so the card is gated on
 * Enigma being the active solver, mirroring the other Listing-session cards.
 */
export function ClaimHistoryCard() {
  const enigmaActive = useSolverKindActive("enigma");
  const { accessToken } = useListingAuth();
  const { contractAddress } = usePoolScope();

  return (
    <MethodCard
      testId="method-getClaimHistory"
      name="getClaimHistory"
      mutability="view"
      description="Claim history — your pool-reward claims and their status, newest first. Sign in once; pick a pool above to narrow it, or leave it to see every pool. Enigma-only."
      wide
    >
      {!enigmaActive ? (
        <ResultNote testId="claim-history-gate">Switch to Enigma (Arbitrum) to read your claim history.</ResultNote>
      ) : accessToken === null ? (
        <SignInNote testId="claim-history-idle" buttonTestId="claim-history-sign-in">
          Sign in to read your claim history.
        </SignInNote>
      ) : (
        <ClaimHistoryTable
          key={`${accessToken}:${contractAddress}`}
          accessToken={accessToken}
          tokenContractAddress={contractAddress.length > 0 ? contractAddress : undefined}
        />
      )}
    </MethodCard>
  );
}

/**
 * How long until the page is read again, or `false` when every claim on it is final. Nothing else follows
 * a claim from before a reload where the service has no claim summary. The pace is that of `usePoolClaim`:
 * slow for a claim in review and after a failed read.
 */
function historyPollDelay(claims: PoolClaim[], hasFailed: boolean): number | false {
  if (claims.every((claim) => isPoolClaimSettled(claim))) return false;
  const isMoving = claims.some(({ status }) => status === PoolClaimStatus.PROCESSING);
  return isMoving && !hasFailed ? 5_000 : 60_000;
}

interface Props {
  /** The listing session's bearer token. */
  accessToken: string;
  /** The picked pool's token contract address, or `undefined` for every pool. */
  tokenContractAddress?: string;
}

/**
 * The signed-in user's claims, paged on the server: each page is its own
 * request, and the footer counts the backend's `count` — every matching claim —
 * not the rows loaded. The backend caps a page at 150 rows, above every size the
 * footer offers. Keyed on the session and the pool, so either change opens on
 * page 1.
 */
function ClaimHistoryTable({ accessToken, tokenContractAddress }: Props) {
  const pager = useServerPage(10);
  const history = useClaimHistory({
    accessToken,
    tokenContractAddress,
    start: pager.start,
    size: pager.pageSize,
    query: {
      /** Keep the current page on screen, dimmed, while the next one loads. */
      placeholderData: (previous) => previous,
      refetchInterval: ({ state }) => historyPollDelay(state.data?.items ?? [], state.error !== null),
    },
  });

  if (history.error && history.data === undefined) {
    return <ResultError kind={history.error.kind} message={history.error.message} testId="claim-history-error" />;
  }

  const total = history.data?.count ?? 0;

  return (
    <div className="flex flex-col gap-3">
      {history.error ? (
        <ResultWarning testId="claim-history-stale">
          The claim history could not be refreshed, so a status can be old.{" "}
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={history.isFetching}
            onClick={() => void history.refetch()}
          >
            Try again
          </Button>
        </ResultWarning>
      ) : null}
      <DataTable
        testId="claim-history-table"
        columns={COLUMNS}
        data={history.data?.items ?? []}
        getRowId={(row) => row.claimRequestId}
        hidePagination
        className={cn("transition-opacity", history.isPlaceholderData && "opacity-50")}
        emptyMessage={history.isPending ? "Loading your claims…" : "No claims yet."}
      />
      {total > 0 ? (
        <Pagination
          page={pager.page}
          pageCount={pager.pageCount(total)}
          pageSize={pager.pageSize}
          total={total}
          onPageChange={pager.setPage}
          onPageSizeChange={pager.setPageSize}
          testId="claim-history-table-pagination"
        />
      ) : null}
    </div>
  );
}
