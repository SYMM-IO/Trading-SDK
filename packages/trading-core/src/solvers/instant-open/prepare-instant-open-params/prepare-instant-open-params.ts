import { RoundingMode, toDecimal } from "@symmio/utils/decimal";
import { parseUnits, type Address, type Hex } from "viem";
import type { Config } from "../../../core/config";
import { SymmError } from "../../../shared/errors/symm-error";
import type { Compute, WriteSolverParameter } from "../../../shared/types/properties";
import { decimalPriceToWei } from "../../../shared/utils/price";
import { assertValidSlippage, toCheckedBoundPrice } from "../../../shared/utils/slippage-bounds";
import type { FeeForUser } from "../../../symmio-contracts/symmio/actions/get-fee-for-user";
import type { EnigmaSolverInfo } from "../../get-solver-info";
import type { InstantDelegationPreflightParameter } from "../../shared/instant-delegation-preflight";
import type { ApiLockedParamsBySymbolIdResponse } from "../../types/generated/enigma-solver";
import type { InstantOpenParameters } from "../instant-open/types";
import { resolveOpenEstimateSizing } from "../shared/funded-open-estimate";
import { assertOpenEstimateWithinSlippage, deriveAutoSlippage } from "../shared/open-estimate-guard";
import { assertUsableOpenReferencePrice } from "../shared/open-price";
import { resolveInstantOpenSizing, validateInstantOpenBalanceFunding } from "../shared/resolve-instant-open-sizing";
import { resolveOpenEstimate } from "../shared/resolve-open-estimate";
import { calculateTradeParams, toWeiBigInt } from "../shared/trade-math";
import { type InstantOpenEstimateMetadata, type InstantOpenMarketData, type PositionType } from "../shared/types";
import { resolveFeeRates, resolveLockedParams, resolveMarket, resolveMarkPrice, resolveSolverInfo } from "./resolvers";

/**
 * Default solver-fee rate cap when the market publishes none: `"0.01"` — 1% of
 * notional, as a decimal ratio. Applied per side before wei conversion.
 */
const DEFAULT_SOLVER_FEE_CAP = "0.01";

/**
 * Convert a market's solver-fee cap ratio string to its 18-decimal wei value.
 *
 * An absent cap falls back to {@link DEFAULT_SOLVER_FEE_CAP}; a present but
 * malformed string **throws** rather than silently signing zero caps — the caps
 * are immutable once `sendQuote` lands, so a bad vendor string must surface
 * before the signature, not after.
 *
 * @throws {SymmError} `INVALID_SOLVER_FEE_CAP` when the string does not parse.
 */
function solverFeeCapToWei(field: "minOpenSolverFeeCap" | "minCloseSolverFeeCap", value: string | undefined): bigint {
  const cap = decimalPriceToWei(value ?? DEFAULT_SOLVER_FEE_CAP);
  if (cap === undefined) {
    throw new SymmError(
      "validation",
      "INVALID_SOLVER_FEE_CAP",
      `prepareInstantOpenParams: market ${field} "${value}" is not a valid decimal ratio.`,
    );
  }
  return cap;
}

/**
 * Parameters for {@link prepareInstantOpenParams} and `instantOpenAuto`.
 *
 * Required = inputs only the caller can know (wallet, session key, trade
 * intent). Optional = anything derivable from solver / price-service / on-chain
 * reads. Pre-fill an optional field to skip its fetch.
 */
/**
 * Full-balance funding for a lowcap (Enigma) open — deploy the **entire**
 * selected collateral into the position's Virtual Account instead of typing an
 * initial margin.
 *
 * With a typed `initialMargin` the SubAccount keeps back whatever the position
 * did not need (locks + open fees), so a user who deposited `$100` and hit
 * "Max" saw a smaller spendable figure and left dust behind. In this mode the
 * whole balance moves to the VA and the SDK sizes the quantity **down** so its
 * locks + open fees fit inside it — nothing is stranded and the figure the
 * user deployed is the figure they picked. (Close fees are charged at close
 * from the position, so they are not sized in here.) A LONG is then re-sized
 * at the solver's estimated price, within the market's maximum leverage.
 *
 * Lowcap (Enigma) only: it relies on the per-position VA and the solver-fee
 * legs a majors (cross-margin) open does not have.
 */
export interface FullBalanceFunding {
  /** Discriminant selecting the full-balance sizing path. */
  mode: "full-balance";
  /** Fee-inclusive funding budget to move into the VA, in USD. */
  balance: string;
}

/**
 * Fields shared by every {@link PrepareInstantOpenParameters} funding mode.
 * `preflightDelegation` is forwarded to {@link InstantOpenParameters}.
 */
type PrepareInstantOpenBaseParameters = WriteSolverParameter &
  InstantDelegationPreflightParameter & {
    /** Sub-account / partyA address. */
    subAccountAddress: Address;
    /** Market identification + optional pre-fetched precision metadata. */
    market: InstantOpenMarketData;
    /** Trade side. */
    positionType: PositionType;
    /** Position leverage (integer ≥ 1). */
    leverage: number;
    /**
     * Slippage tolerance percent (e.g. `5` for 5%). **Required on majors
     * (non-lowcap) solvers.** On a lowcap solver it may be omitted to
     * auto-derive: the SDK dry-runs the sized order and sets the price bound
     * to the estimated fill price plus 4% headroom (falling back to a flat 4%
     * off mark when the estimate is unavailable).
     */
    slippage?: number;
    /** Pre-fetched mark price as decimal string. When omitted, fetched via Enigma price service. */
    markPrice?: string;
    /**
     * Pre-fetched solver estimated open (fill) price as decimal string —
     * **lowcap/Enigma only**; ignored on any other solver kind. When omitted
     * on a lowcap solver, fetched via `GET /estimated-price`. Pass `null` when
     * an estimate was attempted but unavailable to skip fetching and use the fallback.
     * Feeds the slippage gate, the size of a balance-funded LONG, and (when
     * `slippage` is omitted) the auto-slippage derivation.
     */
    estimatedOpenPrice?: string | null;
    /** Optional estimate arrival time in epoch milliseconds. Accepted for compatibility; core does not use it. */
    estimatedOpenPriceTimestamp?: number;
    /**
     * Pre-fetched solver locked params (matches `getLockedParams` return —
     * `ApiLockedParamsBySymbolIdResponse`). When supplied with all four
     * percent fields, the fetch is skipped.
     */
    lockedParamPercent?: ApiLockedParamsBySymbolIdResponse;
    /**
     * Pre-fetched on-chain fee rates (matches `getFeeForUser` return —
     * `FeeForUser`). When omitted, fetched via `getFeeForUser`.
     */
    feeRates?: FeeForUser;
    /**
     * Pre-fetched solver info (matches `getSolverInfo` return: the base static
     * fees and the per-chain `swapGasFees` rows) — **lowcap/Enigma only**;
     * ignored on any other solver kind. Pass the raw info: the SDK adds the
     * market's swap gas fee itself. When omitted on a lowcap solver the SDK
     * reads `/info` and reuses it for a short time. A failed read is an error,
     * not a zero fee (HTTP 404 — a solver without the endpoint — prices both
     * static legs at `"0"`). The flat USD legs ride the `addMargin` transfer
     * like the rate-based solver fees.
     */
    solverInfo?: EnigmaSolverInfo;
    /** Forwarded to {@link InstantOpenParameters}. */
    uuid?: string;
    /** Forwarded to {@link InstantOpenParameters}. */
    addMarginSalt?: Hex;
    /** Forwarded to {@link InstantOpenParameters}. */
    sendQuoteSalt?: Hex;
    /** Forwarded to {@link InstantOpenParameters}. */
    deadline?: bigint;
    /** Lowcap operation expiry, separate from quote expiry. Forwarded to instantOpen. */
    operationDeadline?: bigint;
  };

/**
 * Parameters for {@link prepareInstantOpenParams} and `instantOpenAuto`.
 *
 * The funding source is a choice: pass a typed `initialMargin` (the classic
 * path, works on every solver), **or** `fund` with {@link FullBalanceFunding} to
 * deploy the whole balance on a lowcap (Enigma) solver. Provide **exactly one** —
 * passing both, or neither, throws. (Both are typed optional so the params
 * spread cleanly through wrapper flows; the one-of rule is enforced at runtime.)
 */
export type PrepareInstantOpenParameters = Compute<
  PrepareInstantOpenBaseParameters & {
    /** Collateral (USD) the user enters as initial margin. Decimal string. Provide this **or** `fund`. */
    initialMargin?: string;
    /**
     * Raw available collateral (USD decimal string). With initialMargin, automatically
     * use full-balance sizing when required funding exceeds this amount. Lowcap only;
     * must be positive and finite. initialMargin above this balance throws.
     * Omit to preserve typed sizing. Cannot accompany fund.
     */
    availableBalance?: string;
    /**
     * Deploy the entire collateral and size the quantity to fit it — lowcap
     * (Enigma) only. Provide this **or** `initialMargin`. See
     * {@link FullBalanceFunding}.
     */
    fund?: FullBalanceFunding;
  }
>;

/** Prepared order parameters plus effective funding mode and estimate metadata. Pass directly to instantOpen. */
export type PrepareInstantOpenParamsReturnType = InstantOpenParameters &
  InstantOpenEstimateMetadata & {
    /** Effective sizing mode, including automatic fallback from a typed initial margin. */
    fundingMode: "initial-margin" | "full-balance";
  };

/**
 * Resolve every input the {@link InstantOpenParameters} primitive needs from a
 * minimal parameter set.
 *
 * The estimate-driven steps (auto slippage, dry-run gate, solver fees, the
 * LONG re-size) are **lowcap-only** — a majors (non-lowcap) prepare is
 * unchanged: `slippage` required, no estimate fetch, margin = locks +
 * platform fee. Nothing is settled at open, so the funding never depends on
 * the fill price.
 * A technically unavailable lowcap estimate retains the reference mark and
 * explicit slippage, keeps the worst-case size, and returns
 * `openEstimateStatus: "unavailable"`. Solver refusals and cancellation
 * propagate. The estimate request has no added timeout.
 *
 * Funding is a discriminated choice (see {@link PrepareInstantOpenParameters}):
 * a typed `initialMargin`, or `fund` ({@link FullBalanceFunding}, lowcap only)
 * to deploy the whole balance. In full-balance mode the balance is used as a
 * sizing probe: since the addMargin amount is linear in the sizing input, one
 * probe gives the exact factor that shrinks the quantity so its locks + open
 * fees fit the balance, and the transfer then funds the whole balance (any
 * remainder rides as free VA margin). The sized quantity is snapped down to
 * the market's lot grid, re-checked so its costs never exceed the balance
 * (precision rounding can overshoot the linear factor), and validated against
 * the market's published quote constraints — a size below a market minimum
 * fails before any solver call. The solver is then asked **once**, for exactly
 * that quantity. With an explicit slippage, a LONG is re-sized with its locks
 * priced at the solver's price instead of the signed limit, never past the
 * market's maximum leverage; the signed limit does not change. With auto
 * slippage, the final quantity never exceeds the one the solver priced.
 *
 * Pass `availableBalance` with `initialMargin` to automatically select full-balance
 * sizing when the typed position's required funding exceeds the raw balance.
 * An initialMargin above availableBalance throws before sizing. Otherwise, funding
 * equality preserves typed sizing. The returned `fundingMode` reports the choice.
 *
 * @param config - SDK configuration used to resolve market and account inputs.
 * @param parameters - Trade intent, optional balance budget, and prefetched inputs.
 * @returns Prepared order parameters, the effective funding mode, and estimate metadata.
 *
 * Steps:
 * 1. Validate the user's `slippage` for the side (`isValidSlippage`: a LONG
 *    accepts any value ≥ 0, a SHORT needs it below 100). On a lowcap solver it
 *    may be omitted and is auto-derived: dry-run the mark-sized order and set
 *    the price bound to the estimated fill plus 4% headroom
 *    ({@link deriveAutoSlippage}). On majors an omitted slippage throws
 *    `SLIPPAGE_REQUIRED`.
 * 2. Resolve market metadata, mark price, locked params, and fee rates —
 *    concurrent fetches with caller-supplied fields short-circuiting. Reject a
 *    mark below one price tick, whose requested price rounds to 0
 *    (`PRICE_ROUNDS_TO_ZERO`), checked again once auto slippage is derived. A
 *    SHORT floor that falls below one tick signs one tick instead.
 *    Limit opens reuse this function with the limit price as the mark.
 * 3. Run {@link calculateTradeParams} to derive `requestedOpenPrice`,
 *    `quantity`, `cva`, `lf`, `partyAmm`, `partyBmm`, `notional`.
 * 4. Dry-run the sized order and reject when the expected fill deviates from
 *    mark beyond the slippage tolerance
 *    ({@link assertOpenEstimateWithinSlippage}; skipped when the estimate is
 *    unavailable, reusing the caller-supplied `estimatedOpenPrice` or the
 *    auto-slippage estimate when one exists).
 * 5. Run {@link computePlatformFee} and {@link calculateSolverFees}, then
 *    {@link calculateMargin} to derive the `addMargin` amount. The open funds
 *    only the **open-side** legs from the VA, so the transfer funds
 *    `locks + platformOpenFee + openSolverFee + staticSolverFeeOpen` (the
 *    static open leg is a flat USD amount from the solver's `/info` config).
 *    The close-side legs (platform close, solver close, static close) are
 *    **charged at close** from the position — the contract collects them at
 *    close execution — so they are not pre-funded here; pre-funding them would
 *    strand collateral in the VA. In full-balance mode the quantity is
 *    rescaled to fit the balance — the static open leg is carved off the
 *    budget before the linear solve — and the `addMargin` amount is the whole
 *    balance instead.
 * 6. Convert all final values to 18-decimal-wei `bigint`.
 *
 * @throws {SymmError} `INVALID_SLIPPAGE` / `PRICE_ROUNDS_TO_ZERO` / `SLIPPAGE_REQUIRED` /
 *   `SLIPPAGE_EXCEEDED` / `AMBIGUOUS_FUNDING` / `FULL_BALANCE_UNSUPPORTED` /
 *   `INITIAL_MARGIN_REQUIRED` / `QUOTE_CONSTRAINT_VIOLATED` /
 *   `RESOLVE_MARKET_NOT_FOUND` /
 *   `RESOLVE_MARKET_METADATA_INCOMPLETE` /
 *   `RESOLVE_MARK_PRICE_NOT_FOUND` / `INVALID_TRADE_PARAMETERS` /
 *   `INVALID_SOLVER_FEE_CAP` for invalid inputs or an out-of-tolerance fill.
 */
export async function prepareInstantOpenParams(
  config: Config,
  parameters: PrepareInstantOpenParameters,
): Promise<PrepareInstantOpenParamsReturnType> {
  // Reject a user slippage that cannot form this side's price limit before any
  // network work. An omitted slippage is auto-derived from the dry-run estimate
  // after sizing.
  const order = { positionType: parameters.positionType, entry: "open" } as const;
  if (parameters.slippage !== undefined) assertValidSlippage(parameters.slippage, order);

  /**
   * The estimate-driven behaviors — auto slippage, the dry-run gate, solver
   * fees, and the settlement provision — exist only on lowcap (Enigma)
   * solvers. On majors the flow is unchanged: slippage is required, no
   * estimate is fetched, and the margin carries locks + the platform open fee
   * only (the platform close fee is charged at close).
   */
  const isLowcap = config.getSolver({ chainId: parameters.chainId, solverId: parameters.solverId }).id === "enigma";
  if (parameters.slippage === undefined && !isLowcap) {
    throw new SymmError(
      "validation",
      "SLIPPAGE_REQUIRED",
      "prepareInstantOpenParams: slippage is required on this solver — auto-derived slippage is lowcap-only.",
    );
  }

  // Full-balance funding relies on the per-position VA plus the solver-fee and
  // settlement legs a majors open does not carry, so it is lowcap-only. When it
  // is off, a typed initialMargin is mandatory (the union guarantees this for TS
  // callers; this guard covers plain-JS ones).
  const isFullBalance = parameters.fund !== undefined;
  validateInstantOpenBalanceFunding({ ...parameters, isLowcap });
  const canSizeFullBalance = isFullBalance || parameters.availableBalance !== undefined;
  if (isFullBalance && parameters.initialMargin !== undefined) {
    throw new SymmError(
      "validation",
      "AMBIGUOUS_FUNDING",
      "prepareInstantOpenParams: pass exactly one of initialMargin or fund, not both.",
    );
  }
  if (isFullBalance && !isLowcap) {
    throw new SymmError(
      "validation",
      "FULL_BALANCE_UNSUPPORTED",
      "prepareInstantOpenParams: full-balance funding is lowcap (Enigma) only — pass initialMargin on this solver.",
    );
  }
  if (!isFullBalance && parameters.initialMargin === undefined) {
    throw new SymmError(
      "validation",
      "INITIAL_MARGIN_REQUIRED",
      "prepareInstantOpenParams: pass initialMargin, or fund: { mode: 'full-balance', balance } on a lowcap solver.",
    );
  }
  // The sizing input: the typed margin, or — in full-balance mode — the whole
  // balance used as a probe. The final quantity is rescaled from it below.
  const initialMargin = isFullBalance ? parameters.fund!.balance : parameters.initialMargin!;

  /** Fee caps only exist on the v0.8.6 quote API — don't force a market fetch for them on a legacy chain. */
  const needsSolverFeeCaps = config.getChainConfig(parameters.chainId).contractsVersion === "0.8.6";

  const market = await resolveMarket(config, {
    chainId: parameters.chainId,
    solverId: parameters.solverId,
    marketId: parameters.market.id,
    marketName: parameters.market.name,
    pricePrecision: parameters.market.pricePrecision,
    quantityPrecision: parameters.market.quantityPrecision,
    minOpenSolverFeeCap: parameters.market.minOpenSolverFeeCap,
    minCloseSolverFeeCap: parameters.market.minCloseSolverFeeCap,
    includeSolverFeeCaps: needsSolverFeeCaps,
    hedgerFeeOpen: parameters.market.hedgerFeeOpen,
    hedgerFeeClose: parameters.market.hedgerFeeClose,
    hedgerFeeCloseEarlyRate: parameters.market.hedgerFeeCloseEarlyRate,
    hedgerFeeCloseEarlyThreshold: parameters.market.hedgerFeeCloseEarlyThreshold,
    hedgerFeeCloseStandardThreshold: parameters.market.hedgerFeeCloseStandardThreshold,
    /** Lowcap only: the solver charges its fees from the VA, so `addMargin` must fund them. */
    includeHedgerFees: isLowcap,
    /** Explicit or automatic full-balance sizing needs the lot grid and published floors. */
    includeQuoteConstraints: canSizeFullBalance,
    minAcceptablePortionLf: parameters.market.minAcceptablePortionLf,
    minAcceptableQuoteValue: parameters.market.minAcceptableQuoteValue,
    maxNotionalValue: parameters.market.maxNotionalValue,
    minNotionalValue: parameters.market.minNotionalValue,
    maxQuantity: parameters.market.maxQuantity,
    lotSize: parameters.market.lotSize,
    maxLeverage: parameters.market.maxLeverage,
    marketChainId: parameters.market.chainId,
  });
  const [markPrice, lockedParams, feeRates, staticFees] = await Promise.all([
    resolveMarkPrice(config, {
      chainId: parameters.chainId,
      solverId: parameters.solverId,
      marketName: market.name,
      markPrice: parameters.markPrice,
    }),
    resolveLockedParams(config, {
      chainId: parameters.chainId,
      solverId: parameters.solverId,
      marketName: market.name,
      leverage: parameters.leverage,
      lockedParamPercent: parameters.lockedParamPercent,
    }),
    resolveFeeRates(config, {
      chainId: parameters.chainId,
      subAccountAddress: parameters.subAccountAddress,
      marketId: parameters.market.id,
      feeRates: parameters.feeRates,
    }),
    // Static solver fees are a lowcap leg — a majors open never fetches them.
    isLowcap
      ? resolveSolverInfo(config, {
          chainId: parameters.chainId,
          solverId: parameters.solverId,
          solverInfo: parameters.solverInfo,
          marketId: parameters.market.id,
          marketChainId: market.chainId,
        })
      : Promise.resolve({ staticSolverFeeOpen: "0", staticSolverFeeClose: "0" }),
  ]);
  assertUsableOpenReferencePrice(markPrice);
  // A mark below one tick rounds the signed price to 0 at any slippage (a sell
  // floor below one tick otherwise signs one tick). Check the rounded price
  // before sizing; auto slippage is checked again once derived.
  const boundPrice = { ...order, reference: markPrice, pricePrecision: market.pricePrecision };
  toCheckedBoundPrice({ ...boundPrice, slippage: parameters.slippage ?? 0 });

  const calculationInput = {
    markPrice,
    positionType: parameters.positionType,
    userInput: initialMargin,
    inputField: "PRICE" as const,
    leverage: parameters.leverage,
    pricePrecision: market.pricePrecision,
    quantityPrecision: market.quantityPrecision,
    cvaPercent: lockedParams.cva,
    lfPercent: lockedParams.lf,
    partyAmmPercent: lockedParams.partyAmm,
    partyBmmPercent: lockedParams.partyBmm,
  };

  // Quantity is mark-sized and independent of slippage. Resolve its estimate
  // once, then share that exact state with the gate, funding, and caller.
  const sized = calculateTradeParams({ ...calculationInput, slippage: 0 });
  if (!sized || toWeiBigInt(sized.quantity) <= 0n) {
    throw new SymmError("validation", "INVALID_TRADE_PARAMETERS", "Trade parameters must produce a positive quantity.");
  }
  const fundingInputs = {
    fund: parameters.fund,
    availableBalance: parameters.availableBalance,
    feeRates,
    hedgerFeeOpen: market.hedgerFeeOpen,
    staticSolverFeeOpen: staticFees.staticSolverFeeOpen,
    constraints: {
      minAcceptablePortionLf: market.minAcceptablePortionLf,
      minAcceptableQuoteValue: market.minAcceptableQuoteValue,
      maxNotionalValue: market.maxNotionalValue,
      minNotionalValue: market.minNotionalValue,
      maxQuantity: market.maxQuantity,
      lotSize: market.lotSize,
    },
  };
  // A balance-funded order is sized once with pure math; the solver prices exactly that quantity.
  const openFunding = canSizeFullBalance
    ? { ...fundingInputs, calculationInput, slippage: parameters.slippage }
    : undefined;
  const estimate = await resolveOpenEstimate(config, {
    openFunding,
    chainId: parameters.chainId,
    solverId: parameters.solverId,
    symbolId: parameters.market.id,
    positionType: parameters.positionType,
    quantity: sized.quantity,
    markPrice,
    // The estimate is asked at the user's slippage (raised to 50%), so it answers
    // for every fill the order would accept.
    slippage: parameters.slippage,
    isLowcap,
    estimatedOpenPrice: parameters.estimatedOpenPrice,
  });
  const expectedFillPrice = estimate.estimatedOpenPrice ?? undefined;
  const slippage =
    parameters.slippage ?? deriveAutoSlippage({ markPrice, expectedFillPrice, positionType: parameters.positionType });
  if (parameters.slippage === undefined) toCheckedBoundPrice({ ...boundPrice, slippage });

  const tradeCalc = calculateTradeParams({ ...calculationInput, slippage });
  if (!tradeCalc || toWeiBigInt(tradeCalc.requestedOpenPrice) <= 0n) {
    throw new SymmError(
      "validation",
      "INVALID_TRADE_PARAMETERS",
      "Invalid trade parameters: markPrice or initialMargin is zero/NaN.",
    );
  }

  // Dry-run gate: reject early when the expected fill deviates from mark
  // beyond the user's slippage — the solver would reject the quote anyway.
  // Technical unavailability skips this gate; explicit solver refusals already propagated.
  if (expectedFillPrice !== undefined) {
    await assertOpenEstimateWithinSlippage(config, {
      chainId: parameters.chainId,
      solverId: parameters.solverId,
      symbolId: parameters.market.id,
      positionType: parameters.positionType,
      quantity: tradeCalc.quantity,
      markPrice,
      slippage,
      expectedFillPrice,
    });
  }

  // The cost legs a sized order pays. The open funds the OPEN-side legs from the
  // VA (they ride the SubAccount → VA transfer); the close-side legs are charged
  // at close from the position, not funded here. Majors carry locks + the
  // platform open fee only. The shared cost model (`computeInstantOpenCosts`)
  // and the same price-driven sizing inputs are what `getInstantOpenFees`
  // prices, so the preview equals what the open charges by construction.
  const {
    trade: finalTrade,
    marginAmount,
    fundingMode,
  } = resolveInstantOpenSizing({
    trade: tradeCalc,
    calculationInput: { ...calculationInput, slippage },
    isLowcap,
    ...fundingInputs,
    ...resolveOpenEstimateSizing({
      openFunding,
      estimatedOpenPrice: expectedFillPrice,
      maxLeverage: market.maxLeverage,
    }),
  });

  return {
    ...estimate,
    fundingMode,
    chainId: parameters.chainId,
    /**
     * Carried through deliberately: `instantOpen` resolves the solver from it to
     * fill `partyBsWhiteList` — which is signed into the EIP-712 payload — and to
     * pick the submit URL. Dropping it here would sign against the default
     * solver's address while the quote was priced and sized for another.
     */
    solverId: parameters.solverId,
    from: parameters.from,
    subAccountAddress: parameters.subAccountAddress,
    marketId: parameters.market.id,
    positionType: parameters.positionType,
    markPrice: toWeiBigInt(markPrice),
    order: {
      price: toWeiBigInt(finalTrade.requestedOpenPrice),
      quantity: toWeiBigInt(finalTrade.quantity),
    },
    lockedParam: {
      cva: toWeiBigInt(finalTrade.cva),
      lf: toWeiBigInt(finalTrade.lf),
      partyAmm: toWeiBigInt(finalTrade.partyAmm),
      partyBmm: toWeiBigInt(finalTrade.partyBmm),
    },
    margin: {
      // Shift the decimal point without a Decimal multiplication, whose global
      // significant-digit precision can round a full balance up by one wei.
      amount: parseUnits(toDecimal(marginAmount).toFixed(18, RoundingMode.ROUND_DOWN), 18),
    },
    /** Only meaningful on a v0.8.6 chain — absent on v0.8.5, whose flow signs the legacy call. */
    ...(needsSolverFeeCaps
      ? {
          solverFeeCaps: {
            openRateCap: solverFeeCapToWei("minOpenSolverFeeCap", market.minOpenSolverFeeCap),
            closeRateCap: solverFeeCapToWei("minCloseSolverFeeCap", market.minCloseSolverFeeCap),
          },
        }
      : {}),
    uuid: parameters.uuid,
    addMarginSalt: parameters.addMarginSalt,
    sendQuoteSalt: parameters.sendQuoteSalt,
    deadline: parameters.deadline,
    operationDeadline: parameters.operationDeadline,
    preflightDelegation: parameters.preflightDelegation,
  };
}
