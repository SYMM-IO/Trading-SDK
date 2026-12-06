"use client";

import { Field } from "@/components/field";
import { ResultError, ResultNote, ResultSuccess } from "@/components/result";
import { parseSlippage, slippageHint } from "@/lib/slippage";
import type { SolverId } from "@symmio/trading-core";
import {
  calculateClosePrice,
  PositionType,
  SymmioRequestError,
  useInstantCloseAuto,
  useInstantCloseFees,
  useLimitCloseAuto,
  useMarkets,
  usePriceByName,
  useSupportsLimitOrder,
  useSymmioConfig,
  validateInstantCloseAgainstMarket,
  type CloseQuoteConstraintViolation,
} from "@symmio/trading-react";
import { Badge } from "@symmio/ui/components/badge";
import { Button } from "@symmio/ui/components/button";
import { Input } from "@symmio/ui/components/input";
import { Spinner } from "@symmio/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@symmio/ui/components/tooltip";
import { cn } from "@symmio/ui/lib/utils";
import { formatWithCommas } from "@symmio/utils";
import { useMemo, useState } from "react";
import { formatUnits, type Address } from "viem";
import { EstimatedPricePreview } from "./estimated-price-preview";

const WEI_DECIMALS = 18;

type Market = NonNullable<ReturnType<typeof useMarkets>["data"]>[number];

/**
 * Minimal subset of the on-chain `Quote` struct that {@link ClosePositionStep}
 * needs. Decoupled from the full SDK type so the component can be driven by
 * either a {@link useGetPartyAOpenPositions} result or any other source that
 * carries the same fields.
 */
export interface ClosablePosition {
  id: bigint;
  symbolId: bigint;
  positionType: PositionType;
  quantity: bigint;
  closedAmount: bigint;
  lockedValues: { cva: bigint; lf: bigint; partyAmm: bigint; partyBmm: bigint };
  /** Owner of the quote (the VA address). */
  partyA: Address;
  /** When the position opened (unix seconds) — drives the holding-time solver close fee. */
  createTimestamp?: bigint;
}

interface Props {
  /** PartyA that owns the position — the VA (enigma) or the sub-account (rasa cross-margin). */
  partyA: Address;
  /** Session-key address used to sign the operation (display-only). */
  sessionKey: Address;
  /** Target solver. Defaults to the chain's default solver. Routes the mark price + hedger endpoint. */
  solverId?: SolverId;
  /** Position the user is closing. */
  position: ClosablePosition;
  /**
   * Optional callback invoked by the in-form Refresh button to re-read the
   * position from chain. The parent owns the `usePartyAOpenPositions` query
   * (or equivalent), so the close form just triggers it; the markPrice +
   * feeRates queries owned by this component refetch in parallel.
   */
  onRefreshPosition?: () => void;
  /** Mirrors the parent position query's `isRefetching`. */
  isRefreshingPosition?: boolean;
  /** Test-id namespace; lets two mounts on the same page have distinct selectors. */
  idPrefix?: string;
}

/**
 * Instant-close form: position summary + quantity + slippage + submit.
 * Pre-fetches the market metadata and mark price; runs
 * {@link validateInstantCloseAgainstMarket} against the user's draft and
 * blocks submit on any violation. Used by both the Integration wizard and
 * the Solvers page card.
 */
export function ClosePositionStep({
  partyA,
  sessionKey,
  solverId,
  position,
  onRefreshPosition,
  isRefreshingPosition = false,
  idPrefix = "instant-close",
}: Props) {
  const config = useSymmioConfig();
  const resolvedSolverId = solverId ?? config.getDefaultSolverId();
  const marketsQuery = useMarkets({ solverId: resolvedSolverId });
  const market = useMemo<Market | undefined>(
    () => marketsQuery.data?.find((m) => BigInt(m.symbolId ?? -1) === position.symbolId),
    [marketsQuery.data, position.symbolId],
  );
  const marketName = market?.name;

  // Provider-agnostic mark price: Enigma's service on lowcap chains, Binance on majors.
  const priceQuery = usePriceByName({
    name: marketName,
    solverId: resolvedSolverId,
    enabled: Boolean(marketName),
  });
  const [quantity, setQuantity] = useState("");
  const [slippage, setSlippage] = useState("5");

  // A rasa (majors) solver can close as a resting LIMIT order at a user-set
  // price; otherwise the close is always a market fill at mark ± slippage.
  const supportsLimit = useSupportsLimitOrder({ solverId: resolvedSolverId });
  const [orderType, setOrderType] = useState<"market" | "limit">("market");
  const [limitPrice, setLimitPrice] = useState("");
  const isLimit = supportsLimit && orderType === "limit";

  const validQuantity = parsePositiveNumber(quantity);
  // A long close sells, so its price limit reaches 0 at 100% slippage; a short close has no upper bound.
  const validSlippage = parseSlippage(slippage, { positionType: position.positionType, entry: "close" });
  const validLimitPrice = parsePositiveNumber(limitPrice);

  const cachedMarkPrice = priceQuery.markPrice ?? undefined;

  // SDK close-fee preview: platform close fee + (Enigma) the holding-time
  // solver close fee and the flat static leg — priced at close time, the
  // instant open did not pre-fund any of it.
  const closeFeesQuery = useInstantCloseFees({
    subAccountAddress: partyA,
    solverId: resolvedSolverId,
    market: { id: Number(position.symbolId) },
    quantity: validQuantity !== undefined ? String(validQuantity) : "",
    openedAt: position.createTimestamp,
    markPrice: cachedMarkPrice !== undefined ? String(cachedMarkPrice) : undefined,
  });
  const remainingQuantityDecimal = useMemo(() => {
    const remainingWei = position.quantity - position.closedAmount;
    return formatUnits(remainingWei, WEI_DECIMALS);
  }, [position.quantity, position.closedAmount]);

  // Slippage-adjusted close price (decimal string) — pure preview, no SDK call.
  const closePrice = useMemo(() => {
    if (market === undefined || cachedMarkPrice === undefined || validSlippage === undefined) return null;
    return calculateClosePrice({
      markPrice: String(cachedMarkPrice),
      slippage: validSlippage,
      positionType: position.positionType,
      pricePrecision: Number(market.pricePrecision ?? 0),
    });
  }, [market, cachedMarkPrice, validSlippage, position.positionType]);

  // With a valid slippage and a live mark, a null close price means the mark is
  // below one price tick, so the close price rounds to 0 at the market's
  // precision (a long close floor below one tick otherwise signs one tick). A
  // limit price below one tick rounds to 0 too.
  const closePriceRoundsToZero =
    !isLimit &&
    validSlippage !== undefined &&
    market !== undefined &&
    cachedMarkPrice !== undefined &&
    Number(cachedMarkPrice) > 0 &&
    closePrice === null;
  const limitPriceRoundsToZero =
    isLimit &&
    validLimitPrice !== undefined &&
    market !== undefined &&
    calculateClosePrice({
      markPrice: limitPrice,
      slippage: 0,
      positionType: position.positionType,
      pricePrecision: Number(market.pricePrecision ?? 0),
    }) === null;

  // Price the previews use: the user's resting price for a limit close, else the
  // slippage-adjusted market close price.
  const previewClosePrice = isLimit ? (validLimitPrice !== undefined ? limitPrice : null) : closePrice;

  const exceedsRemaining = validQuantity !== undefined && validQuantity > Number(remainingQuantityDecimal);

  // Close-side validator. Original cva/lf/partyAmm come from the on-chain
  // `Quote.lockedValues`; the validator scales them by remaining/original
  // for the post-close locked-margin floor check.
  const violations = useMemo<CloseQuoteConstraintViolation[]>(() => {
    if (market === undefined || cachedMarkPrice === undefined || validQuantity === undefined) return [];
    return validateInstantCloseAgainstMarket({
      market,
      originalQuantity: remainingQuantityDecimal,
      closeQuantity: String(validQuantity),
      cva: formatUnits(position.lockedValues.cva, WEI_DECIMALS),
      lf: formatUnits(position.lockedValues.lf, WEI_DECIMALS),
      partyAmm: formatUnits(position.lockedValues.partyAmm, WEI_DECIMALS),
    }).violations;
  }, [
    market,
    cachedMarkPrice,
    validQuantity,
    remainingQuantityDecimal,
    position.lockedValues.cva,
    position.lockedValues.lf,
    position.lockedValues.partyAmm,
  ]);

  const mutation = useInstantCloseAuto();
  const limitMutation = useLimitCloseAuto();
  const activeMutation = isLimit ? limitMutation : mutation;
  const priceReady = isLimit
    ? validLimitPrice !== undefined && !limitPriceRoundsToZero
    : validSlippage !== undefined && !closePriceRoundsToZero;
  const canSubmit = Boolean(
    market &&
    marketName &&
    validQuantity !== undefined &&
    priceReady &&
    !exceedsRemaining &&
    violations.length === 0 &&
    !activeMutation.isPending,
  );

  // The mark price streams off a live socket (no manual refetch); refresh the
  // query-backed reads only. Refetching the fee preview also re-stamps the
  // holding time, so the decaying solver close fee re-prices.
  const isRefreshing = isRefreshingPosition || marketsQuery.isRefetching || closeFeesQuery.isRefetching;

  function handleRefresh() {
    onRefreshPosition?.();
    void marketsQuery.refetch();
    void closeFeesQuery.refetch();
  }

  async function handleSubmit() {
    if (!canSubmit || !market || !marketName) return;
    const marketData = {
      id: Number(market.symbolId ?? 0),
      name: marketName,
      pricePrecision: Number(market.pricePrecision ?? 0),
      quantityPrecision: Number(market.quantityPrecision ?? 0),
    };
    if (isLimit) {
      // LIMIT (majors): user-set resting close price, no slippage.
      await limitMutation.mutateAsync({
        partyA,
        from: sessionKey,
        solverId: resolvedSolverId,
        market: marketData,
        positionType: position.positionType,
        quoteId: position.id,
        quantityToClose: quantity,
        price: limitPrice,
      });
      return;
    }
    await mutation.mutateAsync({
      partyA,
      from: sessionKey,
      solverId: resolvedSolverId,
      market: marketData,
      positionType: position.positionType,
      quoteId: position.id,
      quantityToClose: quantity,
      slippage: validSlippage!,
      markPrice: cachedMarkPrice !== undefined ? String(cachedMarkPrice) : undefined,
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <span className="text-muted-foreground text-xs">Quote data from on-chain + solver.</span>
        <button
          type="button"
          onClick={handleRefresh}
          disabled={isRefreshing}
          data-testid={`${idPrefix}-refresh`}
          className="text-foreground hover:bg-muted/60 ring-border/60 disabled:text-muted-foreground inline-flex items-center gap-1.5 rounded px-2 py-1 text-[0.7rem] font-medium tracking-wide uppercase ring-1 transition-colors disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isRefreshing ? <Spinner className="size-3" /> : null}
          {isRefreshing ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      <PositionSummary position={position} market={market} markPrice={cachedMarkPrice} idPrefix={idPrefix} />

      <Field
        label="quantity to close"
        htmlFor={`${idPrefix}-quantity`}
        action={
          <button
            type="button"
            onClick={() => setQuantity(remainingQuantityDecimal)}
            disabled={Number(remainingQuantityDecimal) === 0}
            data-testid={`${idPrefix}-max`}
            className="text-foreground hover:bg-muted/60 disabled:text-muted-foreground ring-border/60 rounded px-1.5 py-0.5 text-[0.65rem] font-medium tracking-wide uppercase ring-1 transition-colors disabled:cursor-not-allowed disabled:opacity-60"
          >
            Max
          </button>
        }
        hint={
          exceedsRemaining
            ? "Exceeds remaining quantity."
            : `Remaining: ${formatDecimalAmount(remainingQuantityDecimal)} (after past closes).`
        }
      >
        <Input
          id={`${idPrefix}-quantity`}
          value={quantity}
          onChange={(event) => setQuantity(event.target.value.replace(/[^\d.]/g, ""))}
          placeholder="0.00"
          inputMode="decimal"
          aria-invalid={(quantity.length > 0 && validQuantity === undefined) || exceedsRemaining}
          data-testid={`${idPrefix}-quantity`}
        />
      </Field>

      {supportsLimit ? (
        <Field label="order type" hint="Market fills at mark; limit rests at a price you set.">
          <div className="flex gap-2" data-testid={`${idPrefix}-order-type`}>
            {(["market", "limit"] as const).map((type) => (
              <Button
                key={type}
                type="button"
                size="sm"
                variant={orderType === type ? "default" : "outline"}
                onClick={() => setOrderType(type)}
                data-testid={`${idPrefix}-order-type-${type}`}
                className="flex-1 capitalize"
              >
                {type}
              </Button>
            ))}
          </div>
        </Field>
      ) : null}

      {isLimit ? (
        <Field
          label="close price"
          htmlFor={`${idPrefix}-limit-price`}
          action={
            <button
              type="button"
              disabled={cachedMarkPrice === undefined}
              onClick={() => {
                if (cachedMarkPrice !== undefined) setLimitPrice(String(cachedMarkPrice));
              }}
              data-testid={`${idPrefix}-limit-price-mark`}
              className="text-muted-foreground hover:text-foreground text-xs font-medium tracking-wide uppercase transition-colors disabled:opacity-50"
            >
              Mark
            </button>
          }
          hint={
            limitPriceRoundsToZero
              ? "This price rounds to 0 at the market's price precision — enter at least one price tick."
              : "The resting price the close order fills at — no slippage."
          }
        >
          <Input
            id={`${idPrefix}-limit-price`}
            value={limitPrice}
            onChange={(event) => setLimitPrice(event.target.value.replace(/[^\d.]/g, ""))}
            placeholder="0.00"
            inputMode="decimal"
            aria-invalid={(limitPrice.length > 0 && validLimitPrice === undefined) || limitPriceRoundsToZero}
            data-testid={`${idPrefix}-limit-price`}
          />
        </Field>
      ) : (
        <Field
          label="slippage (%)"
          htmlFor={`${idPrefix}-slippage`}
          hint={
            closePriceRoundsToZero
              ? "The mark price is below one price tick for this market — the close price rounds to 0."
              : slippageHint({ positionType: position.positionType, entry: "close" })
          }
        >
          <Input
            id={`${idPrefix}-slippage`}
            value={slippage}
            onChange={(event) => setSlippage(event.target.value.replace(/[^\d.]/g, ""))}
            placeholder="5"
            inputMode="decimal"
            min={0}
            aria-invalid={(slippage.length > 0 && validSlippage === undefined) || closePriceRoundsToZero}
            data-testid={`${idPrefix}-slippage`}
          />
        </Field>
      )}

      {previewClosePrice !== null ? (
        <ClosePreview
          closePrice={previewClosePrice}
          markPrice={cachedMarkPrice !== undefined ? String(cachedMarkPrice) : undefined}
          quantity={validQuantity !== undefined ? String(validQuantity) : undefined}
          fees={closeFeesQuery.data}
          idPrefix={idPrefix}
        />
      ) : null}

      {/* The estimate simulates an immediate fill; a resting limit close has none to show. */}
      {!isLimit ? (
        <EstimatedPricePreview
          symbolId={Number(position.symbolId)}
          quantity={validQuantity !== undefined ? String(validQuantity) : undefined}
          positionType={position.positionType}
          entry="close"
          tolerance={validSlippage}
          markPrice={cachedMarkPrice !== undefined ? String(cachedMarkPrice) : undefined}
          pricePrecision={Number(market?.pricePrecision ?? 2)}
          idPrefix={idPrefix}
        />
      ) : null}

      {violations.length > 0 ? <ViolationsPanel violations={violations} idPrefix={idPrefix} /> : null}

      <Button
        type="button"
        size="lg"
        disabled={!canSubmit}
        onClick={() => void handleSubmit()}
        data-testid={`${idPrefix}-submit`}
        className="w-full"
      >
        {activeMutation.isPending ? <Spinner className="size-4" /> : null}
        {activeMutation.isPending ? "Submitting…" : isLimit ? "Place limit close" : "Close position"}
      </Button>

      <SubmitStatus mutation={activeMutation} idPrefix={idPrefix} />
    </div>
  );
}

function PositionSummary({
  position,
  market,
  markPrice,
  idPrefix,
}: {
  position: ClosablePosition;
  market: Market | undefined;
  /** Live mark price as a decimal string (from the price socket), or undefined before the first tick. */
  markPrice: string | undefined;
  idPrefix: string;
}) {
  const sideLabel = position.positionType === PositionType.LONG ? "Long" : "Short";
  const sideVariant = position.positionType === PositionType.LONG ? "positive" : "destructive";
  const quantityDec = formatUnits(position.quantity, WEI_DECIMALS);
  const closedDec = formatUnits(position.closedAmount, WEI_DECIMALS);
  const pricePrecision = Number(market?.pricePrecision ?? 2);
  const quantityPrecision = Number(market?.quantityPrecision ?? 4);

  return (
    <div
      data-testid={`${idPrefix}-position-summary`}
      className="border-border/70 bg-muted/20 grid gap-2 rounded-xl border p-4 text-sm"
    >
      <div className="flex items-center justify-between gap-3">
        <span className="text-muted-foreground text-xs font-medium tracking-wide uppercase">Closing</span>
        <Badge variant={sideVariant}>{sideLabel}</Badge>
      </div>
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5">
        <PreviewRow label="Quote" value={`#${position.id.toString()}`} />
        <PreviewRow label="Market" value={market?.symbol ?? market?.name ?? `#${position.symbolId.toString()}`} />
        <PreviewRow
          label="Mark price"
          value={markPrice !== undefined ? formatPriceAt(String(markPrice), pricePrecision) : "—"}
        />
        <PreviewRow label="Total quantity" value={formatQuantityAt(quantityDec, quantityPrecision)} />
        <PreviewRow label="Already closed" value={formatQuantityAt(closedDec, quantityPrecision)} />
      </dl>
    </div>
  );
}

function ClosePreview({
  closePrice,
  markPrice,
  quantity,
  fees,
  idPrefix,
}: {
  closePrice: string;
  markPrice: string | undefined;
  quantity: string | undefined;
  /** SDK close-fee preview (`useInstantCloseFees`); undefined while its inputs load. */
  fees: ReturnType<typeof useInstantCloseFees>["data"];
  idPrefix: string;
}) {
  // Local fallback so the notional row renders before the fee query settles.
  const localNotional = useMemo(() => {
    if (markPrice === undefined || quantity === undefined) return undefined;
    return String(Number(markPrice) * Number(quantity));
  }, [markPrice, quantity]);
  const notional = fees?.notional ?? localNotional;

  return (
    <div
      data-testid={`${idPrefix}-preview`}
      className="border-border/70 bg-muted/20 grid gap-3 rounded-xl border p-4 text-sm"
    >
      <div className="text-muted-foreground text-xs font-medium tracking-wide uppercase">Close preview</div>
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5">
        <PreviewRow
          label="Request close price"
          value={formatDecimalUsd(closePrice)}
          testId={`${idPrefix}-preview-close-price`}
        />
        <PreviewRow
          label="Notional"
          hint="(quantity × markPrice)"
          value={notional !== undefined ? formatDecimalUsd(notional) : "—"}
          testId={`${idPrefix}-preview-notional`}
        />
        <PreviewRow
          label="Platform close fee"
          value={fees !== undefined ? formatDecimalUsd(fees.platformCloseFee) : "—"}
          testId={`${idPrefix}-preview-close-fee`}
        />
        {fees?.kind === "enigma" ? (
          <SolverCloseFeeRow rateFee={fees.closeSolverFee} staticFee={fees.staticSolverFeeClose} idPrefix={idPrefix} />
        ) : null}
        {fees !== undefined ? (
          <PreviewRow
            label="Total close fee"
            value={formatDecimalUsd(fees.totalFee)}
            testId={`${idPrefix}-preview-total-close-fee`}
          />
        ) : null}
      </dl>
      <p className="text-muted-foreground text-[0.7rem] leading-snug">
        Close fees are charged now from the position — the instant open did not pre-fund them.
      </p>
    </div>
  );
}

/**
 * "Solver close fee" preview row: shows the **total** the solver charges at
 * close — the holding-time rate fee plus the flat static close fee — with the
 * per-leg breakdown on hover.
 */
function SolverCloseFeeRow({ rateFee, staticFee, idPrefix }: { rateFee: string; staticFee: string; idPrefix: string }) {
  const total = String(Number(rateFee) + Number(staticFee));
  return (
    <>
      <dt className="text-muted-foreground inline-flex items-baseline gap-1.5">
        <span>Solver close fee</span>
        <span className="text-muted-foreground/70 text-[0.65rem]">(rate + static)</span>
      </dt>
      <dd className="text-foreground justify-self-end font-mono" data-testid={`${idPrefix}-preview-solver-close-fee`}>
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="cursor-help underline decoration-dotted underline-offset-2">
              {formatDecimalUsd(total)}
            </span>
          </TooltipTrigger>
          <TooltipContent className="w-60 p-3" sideOffset={6}>
            <div className="grid gap-1.5 text-xs" data-testid={`${idPrefix}-preview-solver-close-fee-tooltip`}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-muted-foreground">
                  Rate fee <span className="text-[0.65rem] opacity-70">at current holding time</span>
                </span>
                <span className="font-mono">{formatDecimalUsd(rateFee)}</span>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-muted-foreground">
                  Static fee <span className="text-[0.65rem] opacity-70">flat</span>
                </span>
                <span className="font-mono">{formatDecimalUsd(staticFee)}</span>
              </div>
            </div>
          </TooltipContent>
        </Tooltip>
      </dd>
    </>
  );
}

function ViolationsPanel({ violations, idPrefix }: { violations: CloseQuoteConstraintViolation[]; idPrefix: string }) {
  return (
    <div
      data-testid={`${idPrefix}-violations`}
      role="alert"
      className="border-destructive/30 bg-destructive/10 text-destructive flex flex-col gap-1.5 rounded-xl border px-3 py-2.5 text-sm"
    >
      <span className="text-foreground/90 font-medium">Close can&apos;t be sent yet:</span>
      <ul className="flex flex-col gap-1 pl-4 [&>li]:list-disc">
        {violations.map((violation, index) => (
          <li key={`${violation.kind}-${index}`} className="text-foreground/85 text-xs">
            {describeViolation(violation)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function describeViolation(violation: CloseQuoteConstraintViolation): string {
  switch (violation.kind) {
    case "CLOSE_QUANTITY_BELOW_LOT_SIZE":
      return `${capitalize(violation.side)} quantity ${formatDecimalAmount(violation.actualQuantity)} is below the market's minimum lot ${formatDecimalAmount(violation.lotSize)}.`;
    case "CLOSE_QUANTITY_NOT_LOT_MULTIPLE":
      return `${capitalize(violation.side)} quantity ${formatDecimalAmount(violation.actualQuantity)} must be an exact multiple of the lot size ${formatDecimalAmount(violation.lotSize)}.`;
    case "REMAINING_LOCKED_BELOW_MIN_QUOTE_VALUE":
      return `Remaining locked margin ${formatDecimalUsd(violation.remainingLockedSum)} (after close) is below the market minimum ${formatDecimalUsd(violation.minQuoteValue)}. Close more or close fully.`;
  }
}

function SubmitStatus({
  mutation,
  idPrefix,
}: {
  // Reads only `isPending` / `error` / `data` — accepts either the market or limit close mutation.
  mutation: Pick<ReturnType<typeof useInstantCloseAuto>, "isPending" | "error" | "data">;
  idPrefix: string;
}) {
  if (mutation.isPending) {
    return (
      <ResultNote testId={`${idPrefix}-loading`} loading>
        Signing close operation and submitting to the hedger…
      </ResultNote>
    );
  }
  if (mutation.error) {
    const solver = solverErrorOf(mutation.error);
    return (
      <ResultError
        testId={`${idPrefix}-error`}
        kind={solver?.category ?? mutation.error.kind}
        message={
          <span className="flex flex-col gap-0.5">
            <span>{solver?.message ?? mutation.error.message}</span>
            {solver?.code !== undefined ? (
              <span className="text-muted-foreground text-xs">code: {solver.code}</span>
            ) : null}
            {solver?.detail ? <span className="text-muted-foreground text-xs">{solver.detail}</span> : null}
          </span>
        }
      />
    );
  }
  if (mutation.data?.success) {
    return (
      <ResultSuccess testId={`${idPrefix}-success`}>
        <span className="text-foreground">Close request submitted to the hedger.</span>
      </ResultSuccess>
    );
  }
  return null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function PreviewRow({ label, hint, value, testId }: { label: string; hint?: string; value: string; testId?: string }) {
  return (
    <>
      <dt className="text-muted-foreground inline-flex items-baseline gap-1.5">
        <span>{label}</span>
        {hint ? <span className="text-muted-foreground/70 text-[0.65rem]">{hint}</span> : null}
      </dt>
      <dd className={cn("text-foreground justify-self-end font-mono")} data-testid={testId}>
        {value}
      </dd>
    </>
  );
}

function parsePositiveNumber(value: string): number | undefined {
  if (!value.trim()) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function formatDecimalUsd(value: string): string {
  return `$${formatDecimalAmount(value)}`;
}

function formatDecimalAmount(value: string): string {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return value;
  return parseFloat(parsed.toFixed(4)).toString();
}

/** A market price at the market's `price_precision` decimals (padded), with a `$`. */
function formatPriceAt(value: string, pricePrecision: number): string {
  if (!Number.isFinite(Number(value))) return value;
  return `$${formatWithCommas(value, { fixedDecimals: pricePrecision })}`;
}

/** A quantity / size at the market's `quantity_precision` decimals (padded). */
function formatQuantityAt(value: string, quantityPrecision: number): string {
  if (!Number.isFinite(Number(value))) return value;
  return formatWithCommas(value, { fixedDecimals: quantityPrecision });
}

function capitalize(value: string): string {
  return value.length === 0 ? value : `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}

interface SolverErrorBody {
  message?: string;
  code?: number;
  category?: string;
  detail?: string;
}

function solverErrorOf(error: unknown): SolverErrorBody | undefined {
  if (!(error instanceof SymmioRequestError) || error.kind !== "api") return undefined;
  const body = error.responseData;
  if (body === null || typeof body !== "object") return undefined;
  const data = body as Record<string, unknown>;
  const message = typeof data.error_message === "string" ? data.error_message : undefined;
  const code =
    typeof data.code === "number" ? data.code : typeof data.error_code === "number" ? data.error_code : undefined;
  const category = typeof data.error_category === "string" ? data.error_category : undefined;
  const detail = typeof data.error_detail === "string" ? data.error_detail : undefined;
  if (message === undefined && code === undefined && category === undefined && detail === undefined) return undefined;
  return { message, code, category, detail };
}
