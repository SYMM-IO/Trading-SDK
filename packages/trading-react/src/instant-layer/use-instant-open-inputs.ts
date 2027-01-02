"use client";

import {
  calculateTradeParams,
  decimalPriceToWei,
  type ConfigParameter,
  type GetInstantOpenFeesParameters,
} from "@symmio/trading-core";
import { useMemo } from "react";
import { useEstimatedPrice } from "../estimated-price/use-estimated-price";
import { useFeeForUser } from "../fees/use-fee-for-user";
import { useLockedParams } from "../locked-params/use-locked-params";
import { useMarkets } from "../markets/use-markets";
import { usePriceByName } from "../price-service/use-price-by-name";
import { useSymmioChainId } from "../provider/use-symmio-chain-id";
import { useSymmioConfig } from "../provider/use-symmio-config";
import { getInstantOpenFundingError } from "./get-instant-open-funding-error";
import { useStaticSolverFeeInputs } from "./use-static-solver-fee-inputs";

/** Shared input orchestration for preparation and fee previews; calculations stay in core. */
export function useInstantOpenInputs(
  parameters: GetInstantOpenFeesParameters & ConfigParameter,
  purpose: "prepare" | "fees",
  queryEnabled = true,
  recoveryInterval?: number,
) {
  const config = useSymmioConfig(parameters);
  const contextChainId = useSymmioChainId();
  const chainId = parameters.chainId ?? contextChainId;
  const { subAccountAddress, market, positionType, initialMargin, fund, leverage, solverId } = parameters;
  const isFullBalance = fund !== undefined;
  const canSizeFullBalance = isFullBalance || parameters.availableBalance !== undefined;
  const needsLockedParams = purpose === "prepare" || canSizeFullBalance;
  const needsSolverFeeCaps = purpose === "prepare" && config.getChainConfig(chainId).contractsVersion === "0.8.6";
  /** The amount driving the sizing math — the typed margin, or the whole balance in full-balance mode. */
  const sizingInput = isFullBalance ? fund.balance : (initialMargin ?? "");
  const requested = queryEnabled && sizingInput.length > 0;

  /** The dry-run estimate exists only on lowcap (Enigma) solvers. */
  const isLowcap = config.getSolver({ chainId, solverId }).id === "enigma";
  const validationError = requested ? getInstantOpenFundingError({ ...parameters, isLowcap }) : undefined;
  const enabled = requested && validationError === undefined;

  // A zero interval follows a companion observer of the same draft without starting reads.
  const ownsSharedReads = recoveryInterval !== 0;

  // A frontend can opt its active draft into recovery. TanStack suspends intervals
  // in hidden tabs; keep the provider's cooldown on both periodic and focus reads.
  const recoveryConfigured =
    recoveryInterval !== undefined && Number.isFinite(recoveryInterval) && recoveryInterval >= 0;
  const failedReadOptions =
    recoveryConfigured && recoveryInterval > 0
      ? {
          refetchInterval: (query: { state: { status: string; error: unknown } }) => {
            if (query.state.status !== "error") return false as const;
            const delay = (query.state.error as { retryAfterMs?: number } | null)?.retryAfterMs ?? 0;
            return Math.max(recoveryInterval, delay);
          },
          refetchOnWindowFocus: false,
          refetchOnReconnect: false,
          refetchOnMount: (query: { state: { status: string } }) => query.state.status !== "error",
          retryOnMount: false,
        }
      : {};

  // Market metadata — slow-moving; dedupes with any other useMarkets on the page.
  const marketsQuery = useMarkets({
    config: parameters.config,
    chainId,
    solverId,
    query: { enabled, staleTime: 300_000 },
  });
  const resolvedMarket = marketsQuery.data?.find((entry) => entry.symbolId === market.id);
  const marketName = market.name ?? resolvedMarket?.name;
  const pricePrecision = market.pricePrecision ?? resolvedMarket?.pricePrecision;
  const quantityPrecision = market.quantityPrecision ?? resolvedMarket?.quantityPrecision;
  const hedgerFeeOpen = market.hedgerFeeOpen ?? resolvedMarket?.hedgerFeeOpen;
  const hedgerFeeClose = market.hedgerFeeClose ?? resolvedMarket?.hedgerFeeClose;

  const minOpenSolverFeeCap =
    market.minOpenSolverFeeCap ??
    (resolvedMarket ? (resolvedMarket.kind === "enigma" ? resolvedMarket.minOpenSolverFeeCap : "0") : undefined);
  const minCloseSolverFeeCap =
    market.minCloseSolverFeeCap ??
    (resolvedMarket ? (resolvedMarket.kind === "enigma" ? resolvedMarket.minCloseSolverFeeCap : "0") : undefined);
  const capsReady = !needsSolverFeeCaps || (minOpenSolverFeeCap !== undefined && minCloseSolverFeeCap !== undefined);

  // Time-decaying close-fee rates ride the same `useMarkets` read — Enigma-only
  // fields on `EnigmaMarket`, so narrow on `kind` before reading.
  const resolvedEnigmaMarket = resolvedMarket?.kind === "enigma" ? resolvedMarket : undefined;
  const hedgerFeeCloseEarlyRate =
    market.hedgerFeeCloseEarlyRate ?? resolvedEnigmaMarket?.hedgerFeeCloseEarlyRate ?? hedgerFeeClose;
  const hedgerFeeCloseEarlyThreshold =
    market.hedgerFeeCloseEarlyThreshold ?? resolvedEnigmaMarket?.hedgerFeeCloseEarlyThreshold ?? 0;
  const hedgerFeeCloseStandardThreshold =
    market.hedgerFeeCloseStandardThreshold ?? resolvedEnigmaMarket?.hedgerFeeCloseStandardThreshold ?? 0;

  // Quote constraints — explicit or automatic full-balance sizing snaps to the lot grid and checks the
  // published floors, and a long sized at the solver's price stays within the maximum leverage; they
  // ride the same `useMarkets` read.
  const minAcceptablePortionLf = market.minAcceptablePortionLf ?? resolvedMarket?.minAcceptablePortionLf;
  const minAcceptableQuoteValue = market.minAcceptableQuoteValue ?? resolvedMarket?.minAcceptableQuoteValue;
  const maxNotionalValue = market.maxNotionalValue ?? resolvedMarket?.maxNotionalValue;
  const minNotionalValue = market.minNotionalValue ?? resolvedMarket?.minNotionalValue;
  const maxQuantity = market.maxQuantity ?? resolvedMarket?.maxQuantity;
  const lotSize = market.lotSize ?? resolvedMarket?.lotSize;
  const maxLeverage = market.maxLeverage ?? resolvedMarket?.maxLeverage;
  // Token chain of the market: selects the solver's per-chain swap gas fee. A caller's
  // `null` ("no chain") and `0` are real values, so only `undefined` falls back to the row.
  const marketChainId =
    market.chainId !== undefined
      ? market.chainId
      : resolvedMarket
        ? resolvedMarket.kind === "enigma"
          ? resolvedMarket.chainId
          : null
        : undefined;
  const constraintsReady =
    !canSizeFullBalance ||
    (minAcceptablePortionLf !== undefined &&
      minAcceptableQuoteValue !== undefined &&
      maxNotionalValue !== undefined &&
      minNotionalValue !== undefined &&
      maxQuantity !== undefined &&
      lotSize !== undefined &&
      maxLeverage !== undefined);

  // Preparation always needs locks; the fee preview needs them only for balance sizing.
  const locksPrefilled =
    parameters.lockedParamPercent?.cva !== undefined &&
    parameters.lockedParamPercent.lf !== undefined &&
    parameters.lockedParamPercent.partyAmm !== undefined &&
    parameters.lockedParamPercent.partyBmm !== undefined;
  const lockedParamsQuery = useLockedParams({
    config: parameters.config,
    chainId,
    solverId,
    symbol: marketName ?? "",
    leverage,
    query: {
      enabled: ownsSharedReads && enabled && needsLockedParams && !locksPrefilled && marketName !== undefined,
      staleTime: 300_000,
      // Invalidation can use either observer's options. The recovery interval owns retries for both.
      ...(recoveryConfigured && { retry: false }),
      ...failedReadOptions,
    },
  });
  const lockedParamPercent = locksPrefilled
    ? parameters.lockedParamPercent
    : !lockedParamsQuery.isError && !lockedParamsQuery.isPlaceholderData && lockedParamsQuery.data
      ? {
          // The resolver skips its fetch only when all four fields are present —
          // mirror its `"0"` defaults for fields the solver omits.
          cva: lockedParamsQuery.data.cva ?? "0",
          lf: lockedParamsQuery.data.lf ?? "0",
          partyAmm: lockedParamsQuery.data.partyAmm ?? "0",
          partyBmm: lockedParamsQuery.data.partyBmm ?? "0",
        }
      : undefined;
  const lockedParamsReady = !needsLockedParams || lockedParamPercent !== undefined;

  // Static solver fees follow the same cached input path as the other prefills. A failed
  // /info read is an input error: a zero static fee would under-fund the open.
  const staticFeeInputs = useStaticSolverFeeInputs({
    config: parameters.config,
    chainId,
    solverId,
    enabled: enabled && isLowcap,
    solverInfo: parameters.solverInfo,
    marketChainId,
    query: { retry: false, ...failedReadOptions },
  });
  const solverInfo = isLowcap ? staticFeeInputs.solverInfo : parameters.solverInfo;
  const solverInfoReady = !isLowcap || solverInfo !== undefined;

  // On-chain platform fee rates — contract state, changes rarely; cached hard.
  const feeQuery = useFeeForUser({
    config: parameters.config,
    chainId,
    user: subAccountAddress,
    symbolId: BigInt(market.id),
    query: { enabled: enabled && parameters.feeRates === undefined, staleTime: 300_000 },
  });
  const feeRates = parameters.feeRates ?? feeQuery.data;

  // Mark price — caller's cache-hot value wins; otherwise the shared stream.
  const priceQuery = usePriceByName({
    config: parameters.config,
    chainId,
    name: marketName,
    solverId,
    enabled: enabled && parameters.markPrice === undefined,
  });
  const markPrice = parameters.markPrice ?? priceQuery.markPrice ?? undefined;

  // Lowcap dry-run estimate: mark-sized quantity, asked at the user's slippage
  // (raised to 50% by the SDK) so the solver answers for every fill the order
  // would accept. Debounced internally.
  const estimateQuantity = useMemo(() => {
    if (!enabled || !isLowcap || markPrice === undefined) return "";
    if (pricePrecision === undefined || quantityPrecision === undefined) return "";
    const sized = calculateTradeParams({
      markPrice,
      slippage: 0,
      positionType,
      userInput: sizingInput,
      inputField: "PRICE",
      leverage,
      pricePrecision,
      quantityPrecision,
    });
    return sized?.quantity ?? "";
  }, [enabled, isLowcap, markPrice, pricePrecision, quantityPrecision, positionType, sizingInput, leverage]);
  const validMarkPrice = markPrice !== undefined && (decimalPriceToWei(markPrice) ?? 0n) > 0n;
  const openFunding =
    canSizeFullBalance &&
    markPrice !== undefined &&
    pricePrecision !== undefined &&
    quantityPrecision !== undefined &&
    feeRates &&
    lockedParamPercent &&
    constraintsReady &&
    (!isLowcap || staticFeeInputs.staticSolverFees !== undefined) &&
    hedgerFeeOpen !== undefined
      ? {
          calculationInput: {
            markPrice,
            positionType,
            userInput: sizingInput,
            inputField: "PRICE" as const,
            leverage,
            pricePrecision,
            quantityPrecision,
            cvaPercent: lockedParamPercent.cva,
            lfPercent: lockedParamPercent.lf,
            partyAmmPercent: lockedParamPercent.partyAmm,
            partyBmmPercent: lockedParamPercent.partyBmm,
          },
          slippage: parameters.slippage,
          fund,
          availableBalance: parameters.availableBalance,
          feeRates,
          hedgerFeeOpen,
          staticSolverFeeOpen: staticFeeInputs.staticSolverFees?.staticSolverFeeOpen,
          constraints: {
            minAcceptablePortionLf,
            minAcceptableQuoteValue,
            maxNotionalValue,
            minNotionalValue,
            maxQuantity,
            lotSize,
          },
        }
      : undefined;
  const estimateQuery = useEstimatedPrice({
    openAccount: subAccountAddress,
    openFunding,
    config: parameters.config,
    chainId,
    solverId,
    symbolId: market.id,
    quantity: estimateQuantity,
    positionType,
    entry: "open",
    // The SDK builds the solver's price limit from the mark: the user's
    // slippage, raised to 50% — the same request preparation makes.
    markPrice: validMarkPrice ? markPrice : "",
    tolerance: parameters.slippage,
    query: {
      enabled:
        ownsSharedReads &&
        enabled &&
        isLowcap &&
        parameters.estimatedOpenPrice === undefined &&
        estimateQuantity.length > 0 &&
        (!canSizeFullBalance || openFunding !== undefined),
      staleTime: 30_000,
      retry: false,
      ...failedReadOptions,
      ...(failedReadOptions.refetchInterval && {
        refetchInterval: (query) =>
          query.state.status === "success" && (decimalPriceToWei(query.state.data?.estimatedPrice ?? "") ?? 0n) <= 0n
            ? recoveryInterval!
            : failedReadOptions.refetchInterval!(query),
      }),
    },
  });
  // undefined = pending, string = available, null = settled but unavailable.
  // Pass null through to core so a failed cached request is not fetched again.
  const estimateUpdating =
    isLowcap && parameters.estimatedOpenPrice === undefined && (estimateQuery.isDebouncing || estimateQuery.isFetching);
  const estimateSettled =
    !isLowcap ||
    parameters.estimatedOpenPrice !== undefined ||
    (markPrice !== undefined && estimateQuantity.length === 0) ||
    (!estimateUpdating && !estimateQuery.isPlaceholderData && (estimateQuery.isFetched || estimateQuery.isError));
  const estimateError =
    (enabled && parameters.estimatedOpenPrice === undefined ? estimateQuery.openRefusal : undefined) ??
    (enabled &&
    isLowcap &&
    parameters.estimatedOpenPrice === undefined &&
    !estimateUpdating &&
    estimateQuery.isError &&
    estimateQuery.error?.code !== "OPEN_ESTIMATE_UNAVAILABLE"
      ? estimateQuery.error
      : undefined);
  const resolvedEstimate =
    parameters.estimatedOpenPrice !== undefined
      ? parameters.estimatedOpenPrice
      : estimateQuery.isError
        ? null
        : estimateQuery.data?.estimatedPrice;
  const estimatedOpenPrice =
    !isLowcap || !estimateSettled
      ? undefined
      : resolvedEstimate && (decimalPriceToWei(resolvedEstimate) ?? 0n) > 0n
        ? resolvedEstimate
        : null;
  // Only pair diagnostics with the settled SDK-managed estimate, never a
  // caller override or a cached response for inputs that are still changing.
  // One check gates every diagnostic so they always come from the same response.
  const diagnosticsSettled =
    enabled &&
    isLowcap &&
    parameters.estimatedOpenPrice === undefined &&
    estimatedOpenPrice != null &&
    !estimateUpdating &&
    !estimateQuery.isPlaceholderData &&
    !estimateQuery.isError;
  const estimatedOpenPriceWithoutShadow = diagnosticsSettled
    ? estimateQuery.data?.estimatedPriceWithoutShadow
    : undefined;
  const estimatedOpenPriceWithoutMovementAdjustment = diagnosticsSettled
    ? estimateQuery.data?.estimatedPriceWithoutMovementAdjustment
    : undefined;

  // Every prefill present → the query function is pure, zero fetches.
  const ready =
    enabled &&
    marketName !== undefined &&
    pricePrecision !== undefined &&
    quantityPrecision !== undefined &&
    feeRates !== undefined &&
    markPrice !== undefined &&
    lockedParamsReady &&
    (!isLowcap || (hedgerFeeOpen !== undefined && hedgerFeeClose !== undefined)) &&
    constraintsReady &&
    capsReady &&
    solverInfoReady &&
    estimateSettled;

  return {
    config,
    estimateError,
    estimateErrorUpdatedAt: estimateError ? estimateQuery.errorUpdatedAt : undefined,
    validationError:
      validationError ??
      (enabled && !lockedParamsReady && lockedParamsQuery.isError ? lockedParamsQuery.error : undefined) ??
      (enabled ? staticFeeInputs.error : undefined) ??
      (enabled && parameters.estimatedOpenPrice === undefined ? estimateQuery.openRefusal : undefined) ??
      (estimateUpdating ? estimateError : undefined),
    ready,
    refetchEstimatedPrice: estimateQuery.refetch,
    estimatedOpenPriceWithoutShadow,
    estimatedOpenPriceWithoutMovementAdjustment,
    estimatedOpenPriceTimestamp:
      enabled &&
      parameters.estimatedOpenPrice === undefined &&
      estimatedOpenPrice != null &&
      !estimateUpdating &&
      !estimateQuery.isPlaceholderData &&
      !estimateQuery.isError
        ? estimateQuery.dataUpdatedAt || undefined
        : undefined,
    prefills: {
      chainId,
      market: {
        id: market.id,
        name: marketName,
        pricePrecision,
        quantityPrecision,
        minOpenSolverFeeCap,
        minCloseSolverFeeCap,
        hedgerFeeOpen,
        hedgerFeeClose,
        hedgerFeeCloseEarlyRate,
        hedgerFeeCloseEarlyThreshold,
        hedgerFeeCloseStandardThreshold,
        minAcceptablePortionLf,
        minAcceptableQuoteValue,
        maxNotionalValue,
        minNotionalValue,
        maxQuantity,
        lotSize,
        maxLeverage,
        chainId: marketChainId,
      },
      markPrice,
      feeRates,
      lockedParamPercent,
      solverInfo,
      estimatedOpenPrice,
    },
  };
}
