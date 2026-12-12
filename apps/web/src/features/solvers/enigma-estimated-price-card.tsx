"use client";

import { ResultError } from "@/components/result";
import type { EstimatedPriceEntry } from "@symmio/trading-core";
import { calculatePriceImpact, PositionType, useEstimatedPrice } from "@symmio/trading-react";
import { Button } from "@symmio/ui/components/button";
import { Input } from "@symmio/ui/components/input";
import { Spinner } from "@symmio/ui/components/spinner";
import { cn } from "@symmio/ui/lib/utils";
import { formatPercentage } from "@symmio/utils";
import { useState } from "react";
import { MethodCard } from "../inspector/method-card";
import { useSolverKindActive } from "./solver-target";

/**
 * Solvers-page card for `GET /estimated-price` — simulate an open/close and get
 * the price the solver would fill it at (read-only, no order placed). Wire the
 * SDK's `useEstimatedPrice`
 * (side + entry + quantity + the mark price, plus an optional tolerance that the
 * SDK raises to 50%) and show the returned price plus the signed price impact vs
 * the mark via `calculatePriceImpact`. No wallet or subaccount needed — it's a
 * pure read.
 */
export function EnigmaEstimatedPriceCard() {
  const [symbolId, setSymbolId] = useState("1");
  const [quantity, setQuantity] = useState("1000");
  const [markPrice, setMarkPrice] = useState("");
  // Percent; the SDK raises anything below 50 to 50. Empty = the SDK default.
  const [tolerance, setTolerance] = useState("50");
  const [side, setSide] = useState<PositionType>(PositionType.LONG);
  const [entry, setEntry] = useState<EstimatedPriceEntry>("open");
  const active = useSolverKindActive("enigma");

  const parsedSymbolId = Number(symbolId);
  const query = useEstimatedPrice({
    symbolId: Number.isFinite(parsedSymbolId) ? parsedSymbolId : 0,
    quantity,
    positionType: side,
    entry,
    markPrice,
    tolerance: tolerance.trim() === "" ? undefined : Number(tolerance),
    query: {
      enabled: active && Number.isFinite(parsedSymbolId) && quantity.trim().length > 0 && markPrice.trim().length > 0,
    },
  });

  const isUpdating = query.isFetching || query.isDebouncing;
  const estimated = isUpdating ? undefined : query.data?.estimatedPrice;
  const withoutShadow = isUpdating ? undefined : query.data?.estimatedPriceWithoutShadow;
  const shadowGap = diagnosticGap(estimated, withoutShadow);
  const withoutMovementAdjustment = isUpdating ? undefined : query.data?.estimatedPriceWithoutMovementAdjustment;
  const movementAdjustmentGap = diagnosticGap(estimated, withoutMovementAdjustment);
  const impact =
    estimated && estimated !== "0"
      ? calculatePriceImpact({ estimatedPrice: estimated, referencePrice: markPrice })
      : undefined;

  return (
    <MethodCard
      testId="method-getEstimatedPrice"
      name="getEstimatedPrice"
      mutability="view"
      description="Simulate an open or close using the shadow-inclusive execution price. The optional no-shadow and no-movement-adjustment prices are diagnostic only. Each gap is measured relative to its own diagnostic price; price impact is relative to the mark. The SDK builds the solver's price limit from the mark and the tolerance (minimum 50%), so a wider tolerance only turns a refusal into an answer."
      wide
    >
      <div className="grid grid-cols-2 gap-3">
        <LabeledInput label="Symbol id" value={symbolId} onChange={setSymbolId} placeholder="1" />
        <LabeledInput label="Quantity" value={quantity} onChange={setQuantity} placeholder="1000" />
        <LabeledInput label="Mark price" value={markPrice} onChange={setMarkPrice} placeholder="0.09" />
        <LabeledInput label="Tolerance %" value={tolerance} onChange={setTolerance} placeholder="50" />
        <div className="flex flex-col gap-1.5">
          <span className="text-muted-foreground text-xs font-medium">Side · entry</span>
          <div className="flex gap-1.5">
            <Toggle active={side === PositionType.LONG} onClick={() => setSide(PositionType.LONG)}>
              Long
            </Toggle>
            <Toggle active={side === PositionType.SHORT} onClick={() => setSide(PositionType.SHORT)}>
              Short
            </Toggle>
            <span className="bg-border/70 w-px" aria-hidden />
            <Toggle active={entry === "open"} onClick={() => setEntry("open")}>
              Open
            </Toggle>
            <Toggle active={entry === "close"} onClick={() => setEntry("close")}>
              Close
            </Toggle>
          </div>
        </div>
      </div>

      <div
        role="group"
        aria-label="Estimated price result"
        className="border-border/60 bg-muted/30 rounded-xl border px-4 py-3"
      >
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground text-xs">Estimated price</span>
          {isUpdating ? (
            <Spinner className="size-4" />
          ) : estimated && estimated !== "0" ? (
            <span className="flex items-baseline gap-2 font-mono text-sm tabular-nums">
              {estimated}
              {impact !== undefined ? (
                <span className={impact >= 0 ? "text-warning text-xs" : "text-positive text-xs"}>
                  ({formatPercentage(impact, { maxDecimals: 3, withSign: true })})
                </span>
              ) : null}
            </span>
          ) : (
            <span className="text-muted-foreground font-mono text-sm">—</span>
          )}
        </div>

        <dl className="text-muted-foreground mt-3 grid grid-cols-2 gap-2 text-sm">
          <dt className="text-muted-foreground text-xs">Price without shadow</dt>
          <dd className="text-right font-mono text-xs tabular-nums" data-testid="estimated-price-without-shadow">
            {isUpdating ? (
              <Spinner className="ml-auto size-4" />
            ) : (
              (withoutShadow ?? (query.data ? "Not provided by solver" : "—"))
            )}
          </dd>
          <dt className="text-muted-foreground text-xs">Shadow gap</dt>
          <dd className="text-right font-mono text-xs tabular-nums" data-testid="estimated-price-shadow-gap">
            {isUpdating ? (
              <Spinner className="ml-auto size-4" />
            ) : shadowGap !== undefined ? (
              formatPercentage(shadowGap, { maxDecimals: 3, withSign: true })
            ) : (
              "—"
            )}
          </dd>
          <dt className="text-muted-foreground text-xs">Price without movement adjustment</dt>
          <dd
            className="text-right font-mono text-xs tabular-nums"
            data-testid="estimated-price-without-movement-adjustment"
          >
            {isUpdating ? (
              <Spinner className="ml-auto size-4" />
            ) : (
              (withoutMovementAdjustment ?? (query.data ? "Not provided by solver" : "—"))
            )}
          </dd>
          <dt className="text-muted-foreground text-xs">Movement adjustment gap</dt>
          <dd
            className="text-right font-mono text-xs tabular-nums"
            data-testid="estimated-price-movement-adjustment-gap"
          >
            {isUpdating ? (
              <Spinner className="ml-auto size-4" />
            ) : movementAdjustmentGap !== undefined ? (
              formatPercentage(movementAdjustmentGap, { maxDecimals: 3, withSign: true })
            ) : (
              "—"
            )}
          </dd>
        </dl>
      </div>

      {query.error ? (
        <ResultError testId="result-getEstimatedPrice" kind={query.error.kind} message={query.error.message} />
      ) : null}
    </MethodCard>
  );
}

/**
 * Signed gap of the execution price relative to a diagnostic price, or
 * `undefined` unless both are finite positive decimals.
 */
function diagnosticGap(estimated: string | undefined, reference: string | undefined): number | undefined {
  if (!estimated || !reference) return undefined;
  const values = [Number(estimated), Number(reference)];
  if (!values.every((value) => Number.isFinite(value) && value > 0)) return undefined;
  return calculatePriceImpact({ estimatedPrice: estimated, referencePrice: reference });
}

function LabeledInput({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-xs">
      <span className="text-muted-foreground font-medium">{label}</span>
      <Input inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </label>
  );
}

function Toggle({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Button
      type="button"
      size="sm"
      variant={active ? "default" : "outline"}
      className={cn("px-2.5", active && "shadow-sm")}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}
