"use client";

import { DataList, DataRow } from "@/components/data-list";
import { ResultError, ResultNote } from "@/components/result";
import { useFindInstantOpenByUuid } from "@symmio/trading-react";
import { Badge } from "@symmio/ui/components/badge";
import { Button } from "@symmio/ui/components/button";
import { Input } from "@symmio/ui/components/input";
import { Spinner } from "@symmio/ui/components/spinner";
import { useState } from "react";
import { isAddress } from "viem";
import { MethodCard } from "../inspector/method-card";
import { PartyAField } from "../inspector/party-a-field";
import { SolverTargetSelect, useSolverKindActive, useSolverTargetState } from "./solver-target";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as const;

/**
 * Solvers-page card for `findInstantOpenByUuid` — where an instant open went
 * after its submit reply was lost: still pending at the solver, opened on-chain,
 * or not found up to the events subgraph's indexed time. **Enigma-only**: only
 * Enigma opens carry a uuid, so the read stays idle on other chains.
 */
export function FindInstantOpenByUuidCard() {
  const { target, setTarget } = useSolverTargetState({ requireKind: "enigma" });
  const active = useSolverKindActive("enigma");
  const [partyAInput, setPartyAInput] = useState("");
  const [uuid, setUuid] = useState("");
  const partyA = isAddress(partyAInput) ? partyAInput : undefined;
  const ready = active && partyA !== undefined && uuid.trim() !== "";

  const query = useFindInstantOpenByUuid({
    chainId: target.chainId,
    solverId: "enigma",
    partyA: partyA ?? ZERO_ADDRESS,
    uuid,
    query: { enabled: false },
  });

  return (
    <MethodCard
      testId="method-findInstantOpenByUuid"
      name="findInstantOpenByUuid"
      mutability="view"
      description="Look up an instant open by the uuid it was prepared with, for a submit whose reply was lost. Checks the solver's pending list and the events subgraph's SendQuote events. Enigma-only."
      wide
    >
      <SolverTargetSelect
        value={target}
        onChange={setTarget}
        requireKind="enigma"
        testId="select-find-instant-open-solver"
      />
      <PartyAField
        idPrefix="find-instant-open-partya"
        label="partyA (subaccount the open was sent for)"
        value={partyAInput}
        onValueChange={setPartyAInput}
        invalid={partyAInput.length > 0 && !partyA}
      />
      <label className="flex flex-col gap-1.5 text-xs">
        <span className="text-muted-foreground font-medium">uuid</span>
        <Input
          value={uuid}
          onChange={(e) => setUuid(e.target.value)}
          placeholder="b8e1fb0d-a6a8-466f-93f0-350105df0476"
          data-testid="input-find-instant-open-uuid"
        />
      </label>
      <Button
        type="button"
        size="sm"
        disabled={!ready || query.isFetching}
        onClick={() => void query.refetch()}
        data-testid="button-find-instant-open"
      >
        {query.isFetching ? (
          <>
            <Spinner className="size-4" /> Looking up…
          </>
        ) : (
          "Find open"
        )}
      </Button>
      {active ? null : (
        <ResultNote testId="result-findInstantOpenByUuid-inactive">
          Switch to the Enigma chain (Arbitrum) to call this endpoint.
        </ResultNote>
      )}
      <ResultPanel query={query} />
    </MethodCard>
  );
}

function ResultPanel({ query }: { query: ReturnType<typeof useFindInstantOpenByUuid> }) {
  if (query.error) {
    return (
      <ResultError testId="result-findInstantOpenByUuid-error" kind={query.error.kind} message={query.error.message} />
    );
  }
  if (!query.data) {
    return (
      <ResultNote testId="result-findInstantOpenByUuid-idle">
        Enter the subaccount and the open&apos;s uuid to see where it went.
      </ResultNote>
    );
  }
  const data = query.data;
  return (
    <DataList data-testid="result-findInstantOpenByUuid">
      <DataRow
        label="status"
        value={<Badge variant={data.status === "notFound" ? "secondary" : "positive"}>{data.status}</Badge>}
      />
      {data.status === "pending" ? <DataRow label="tempQuoteId" mono value={String(data.tempQuoteId)} /> : null}
      {data.status === "opened" ? (
        <>
          <DataRow label="quoteId" mono value={data.quoteId.toString()} />
          <DataRow label="virtualAccount" mono value={data.virtualAccount} copyValue={data.virtualAccount} />
          <DataRow label="transactionHash" mono value={data.transactionHash} copyValue={data.transactionHash} />
          <DataRow label="blockTimestamp" mono value={data.blockTimestamp.toString()} />
        </>
      ) : null}
      {data.status === "notFound" ? (
        <DataRow label="indexedThrough" mono value={data.indexedThrough.toString()} />
      ) : null}
    </DataList>
  );
}
