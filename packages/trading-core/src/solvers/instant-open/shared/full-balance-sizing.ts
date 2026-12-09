import { RoundingMode, toDecimal } from "@symmio/utils/decimal";
import { formatUnits, parseUnits } from "viem";
import { SymmError } from "../../../shared/errors/symm-error";
import { toUsableOpenPrice } from "./open-price";
import type { InstantOpenConstraintFields } from "./quote-constraints";
import { validateInstantOpenAgainstMarket } from "./quote-constraints";
import type {
  CalculateTradeParamsParameters,
  CalculateTradeParamsReturnType,
  ComputePlatformFeeRates,
} from "./trade-math";
import {
  calculateMargin,
  calculateSolverFees,
  calculateTradeParams,
  computePlatformFeeLegs,
  SHORT_FUNDING_BUFFER_PERCENT,
} from "./trade-math";
import { PositionType } from "./types";

/**
 * Hard cap on the invariant step-down loop in
 * {@link sizeFullBalanceInstantOpen}. The linear rescale can overshoot by at
 * most a few quantity quanta (probe-side rounding), so hitting this cap means
 * the inputs are degenerate, not that more iterations would help.
 */
const MAX_STEP_DOWN_ITERATIONS = 25;

/**
 * Relative headroom kept above the maximum-leverage floor of a LONG's lock
 * price ({@link resolveLongLockPrice}). Wei rounding in the signed locks and in
 * the contract's fill rescale then can never push `quantity × limit ÷ locks`
 * past the market's maximum leverage.
 */
const LOCK_PRICE_FLOOR_HEADROOM = "0.000001";

/**
 * Every **open-side** cost leg an instant open charges, plus the `addMargin`
 * amount that funds them. Close fees are not priced here — they are charged at
 * close from the position; preview them with `getInstantCloseFees`. All values
 * are decimal strings.
 */
export interface InstantOpenCostLegs {
  /** Platform open fee: `getFeeForUser.openFee × notional / 1e18`. */
  platformOpenFee: string;
  /** Solver open fee (`hedgerFeeOpen × notional`). `"0"` on non-lowcap solvers. */
  openSolverFee: string;
  /** Static solver fee charged per instant open — flat USD (solver `/info`). `"0"` on non-lowcap solvers or when unpublished. */
  staticSolverFeeOpen: string;
  /**
   * The `addMargin` amount the sized trade needs: locked margin (SHORT: at the
   * buffered mark basis) plus every open-side fee leg above.
   */
  marginAmount: string;
}

/**
 * Parameters for {@link computeInstantOpenCosts}.
 */
export interface ComputeInstantOpenCostsParameters {
  /** The sized trade the costs are computed for. */
  trade: CalculateTradeParamsReturnType;
  /** Position side. */
  positionType: CalculateTradeParamsParameters["positionType"];
  /** Mark price the order was sized at (decimal string). */
  markPrice: string;
  /** On-chain platform fee rates (`getFeeForUser`). */
  feeRates: ComputePlatformFeeRates;
  /** Lowcap adds the solver fee legs and the SHORT funding buffer; majors carry the platform leg only. */
  isLowcap: boolean;
  /** Solver open-fee rate (decimal fraction string). Lowcap only. */
  hedgerFeeOpen?: string;
  /** Static solver fee per instant open — flat USD, size-independent (solver `/info`). Lowcap only. */
  staticSolverFeeOpen?: string;
  /** Solver locked-param percents — needed for the SHORT buffered-basis recompute. */
  cvaPercent?: string;
  /** Solver locked-param percents. */
  lfPercent?: string;
  /** Solver locked-param percents. */
  partyAmmPercent?: string;
}

/**
 * Price every **open-side** cost leg of a sized instant open and the
 * `addMargin` amount that funds them — the one shared cost model behind
 * `prepareInstantOpenParams` and `getInstantOpenFees`, so the preview equals
 * what the open charges by construction. Close fees are charged at close from
 * the position and are priced by `getInstantCloseFees` in the close flow, not
 * here. Nothing is settled at open, so the fill price never enters the cost.
 *
 * Pure in `trade`: every size-dependent leg scales linearly with the sizing
 * input (rates × notional, percents × notionalBasic), which is what lets
 * {@link sizeFullBalanceInstantOpen} solve the full-balance factor in one pass.
 * The static open fee is the exception — a flat USD constant — so the sizing
 * carves it off the balance up front instead of scaling it.
 */
export function computeInstantOpenCosts(parameters: ComputeInstantOpenCostsParameters): InstantOpenCostLegs {
  const { trade, positionType, markPrice, feeRates, isLowcap } = parameters;

  const { platformOpenFee } = computePlatformFeeLegs(feeRates, trade.notional, trade.notional);
  const { openSolverFee, staticSolverFeeOpen } = isLowcap
    ? calculateSolverFees({
        notional: trade.notional,
        hedgerFeeOpen: parameters.hedgerFeeOpen,
        hedgerFeeClose: undefined,
        staticSolverFeeOpen: parameters.staticSolverFeeOpen,
      })
    : { openSolverFee: "0", staticSolverFeeOpen: "0" };
  const marginAmount = calculateMargin({
    positionType,
    markPrice,
    quantityBasic: trade.quantityBasic,
    cva: trade.cva,
    lf: trade.lf,
    partyAmm: trade.partyAmm,
    openSolverFee,
    staticSolverFeeOpen,
    platformFee: platformOpenFee,
    /** Lowcap SHORT: fund lock growth above the floor. Majors keep the classic basis. */
    shortFundingBufferPercent: isLowcap ? SHORT_FUNDING_BUFFER_PERCENT : 0,
    cvaPercent: parameters.cvaPercent,
    lfPercent: parameters.lfPercent,
    partyAmmPercent: parameters.partyAmmPercent,
  });

  return {
    platformOpenFee,
    openSolverFee,
    staticSolverFeeOpen,
    marginAmount,
  };
}

/**
 * Parameters for {@link sizeFullBalanceInstantOpen}.
 */
export interface SizeFullBalanceInstantOpenParameters {
  /** The entire collateral to deploy into the VA, as a USD decimal string. */
  balance: string;
  /**
   * Trade-calc input with the final `slippage` resolved. `userInput` /
   * `inputField` are overridden internally (the balance is the sizing probe).
   * The position side, leverage, precisions, and locked-param percents are
   * read from here.
   */
  calculationInput: CalculateTradeParamsParameters;
  /** On-chain platform fee rates (`getFeeForUser`). */
  feeRates: ComputePlatformFeeRates;
  /** Solver open-fee rate (decimal fraction string). */
  hedgerFeeOpen?: string;
  /**
   * Static solver fee per instant open — flat USD, size-independent (solver
   * `/info`). Carved off the balance before the linear solve.
   */
  staticSolverFeeOpen?: string;
  /**
   * Market quote constraints. The sized quantity is snapped down to the lot
   * grid and validated against every published constraint; unpublished
   * (`"0"` / `0`) fields skip their check.
   */
  constraints: InstantOpenConstraintFields;
  /**
   * Largest quantity to sign (decimal string), applied before the lot snap.
   * The auto-slippage path passes the quantity the solver priced; an automatic
   * fallback re-sized at the price passes the typed size.
   */
  quantityCap?: string;
  /**
   * LONG only: price the locks at this price instead of the signed limit
   * (decimal string, from {@link resolveLongLockPrice}). The signed limit and
   * the fee notional stay at the limit. Ignored for a SHORT.
   */
  lockPrice?: string;
}

/**
 * Return type of {@link sizeFullBalanceInstantOpen}.
 */
export interface SizeFullBalanceInstantOpenReturnType {
  /** The final sized trade — lot-snapped, invariant-checked. */
  trade: CalculateTradeParamsReturnType;
  /** Open-side cost legs of the final trade. `costs.marginAmount ≤ balance` is guaranteed. */
  costs: InstantOpenCostLegs;
}

/**
 * Size a full-balance instant open: the largest quantity whose locked margin +
 * open fees fit inside `balance`, on the market's quantity grid. Close fees are
 * charged at close from the position, so they do not join the budget. Nothing
 * here depends on the fill price, so the size is known before any solver call.
 *
 * Steps:
 * 1. **Probe** — run {@link calculateTradeParams} with the whole balance as
 *    margin input and price its costs. Every leg is linear in the sizing input,
 *    so `balance / probeMargin` is the exact factor that makes the costs equal
 *    the balance.
 * 2. **Rescale** by that factor, then apply `quantityCap` when given.
 * 3. **Snap** the rescaled quantity **down** to the market's lot grid (when
 *    published), rebuilding the locked values from the exact snapped quantity.
 * 4. **Invariant** — recompute the costs and, while `marginAmount > balance`,
 *    step the quantity down one grid step. The linear model only mispredicts
 *    through precision rounding (worth at most a few quanta), so this loop is
 *    short and guarantees the funded VA is never smaller than what the signed
 *    quote locks.
 * 5. **Validate** the final quantity against the market's published quote
 *    constraints.
 *
 * The static open fee (flat USD, size-independent) would break the linear
 * factor solve, so it is carved off the balance first: the position is sized
 * against `balance − staticSolverFeeOpen`, which keeps the solve exact, and the
 * reported costs then re-add it — `marginAmount ≤ balance` still holds by
 * construction.
 *
 * With `lockPrice` (LONG only), the locks are priced at that price instead of
 * the signed limit, which sizes the order at the solver's price while the
 * signed limit stays the worst fill the order accepts.
 *
 * @throws {SymmError} `INVALID_TRADE_PARAMETERS` when the inputs cannot size a
 *   positive quantity whose costs fit the balance (including a balance that
 *   cannot even cover the static open fee);
 *   `QUOTE_CONSTRAINT_VIOLATED` when the sized quantity violates a published
 *   market constraint.
 */
export function sizeFullBalanceInstantOpen(
  parameters: SizeFullBalanceInstantOpenParameters,
): SizeFullBalanceInstantOpenReturnType {
  const { balance, calculationInput, feeRates, constraints, quantityCap } = parameters;
  // A SHORT funds its locks at the buffered mark basis, so only a LONG prices them off the limit.
  const lockPrice = calculationInput.positionType === PositionType.LONG ? parameters.lockPrice : undefined;

  // Flat leg off the top: the linear solve below only holds for costs that
  // scale with the sizing input, so the size-independent static open fee
  // shrinks the budget instead of joining the solve.
  const staticSolverFeeOpen = parameters.staticSolverFeeOpen ?? "0";
  const balanceDec = toDecimal(balance);
  const staticDec = toDecimal(staticSolverFeeOpen);
  // Subtract in wei: Decimal arithmetic keeps 20 significant digits, which can
  // round a wei-precise budget up and let a size that lands exactly on it
  // overspend the balance by a wei.
  const effectiveBalanceWei =
    balanceDec.isFinite() && staticDec.isFinite()
      ? parseUnits(balanceDec.toFixed(18, RoundingMode.ROUND_DOWN), 18) -
        parseUnits(staticDec.toFixed(18, RoundingMode.ROUND_UP), 18)
      : 0n;
  if (effectiveBalanceWei <= 0n) {
    throw new SymmError(
      "validation",
      "INVALID_TRADE_PARAMETERS",
      "sizeFullBalanceInstantOpen: the balance cannot cover the solver's static open fee.",
    );
  }
  const effectiveBalance = formatUnits(effectiveBalanceWei, 18);

  const probe = calculateTradeParams({ ...calculationInput, userInput: effectiveBalance, inputField: "PRICE" });
  if (!probe) {
    throw new SymmError(
      "validation",
      "INVALID_TRADE_PARAMETERS",
      "Invalid trade parameters: markPrice or balance is zero/NaN.",
    );
  }

  // Deliberately WITHOUT the static open leg: every cost this context prices is
  // linear in the sizing input, and the solve runs against `effectiveBalance`.
  const costsContext = {
    positionType: calculationInput.positionType,
    markPrice: calculationInput.markPrice,
    feeRates,
    isLowcap: true,
    hedgerFeeOpen: parameters.hedgerFeeOpen,
    cvaPercent: calculationInput.cvaPercent,
    lfPercent: calculationInput.lfPercent,
    partyAmmPercent: calculationInput.partyAmmPercent,
  } as const;

  const probeTrade =
    lockPrice === undefined ? probe : { ...probe, ...lockedLegs(probe.quantityBasic, lockPrice, calculationInput) };
  const probeMargin = toDecimal(computeInstantOpenCosts({ ...costsContext, trade: probeTrade }).marginAmount);
  // `Decimal(0).isPositive()` is true (zero carries a positive sign), so an
  // explicit lte(0) is required to keep a cost-free market from dividing to
  // Infinity below.
  if (probeMargin.isNaN() || probeMargin.lte(0)) {
    throw new SymmError(
      "validation",
      "INVALID_TRADE_PARAMETERS",
      "sizeFullBalanceInstantOpen: could not size the full-balance open — the probe margin is zero or invalid.",
    );
  }

  const sizingFactor = toDecimal(effectiveBalance).div(probeMargin);
  const rescaled = calculateTradeParams({
    ...calculationInput,
    userInput: toDecimal(effectiveBalance).times(sizingFactor).toString(),
    inputField: "PRICE",
  });
  if (!rescaled) {
    throw new SymmError(
      "validation",
      "INVALID_TRADE_PARAMETERS",
      "sizeFullBalanceInstantOpen: the rescaled sizing input is zero/NaN — the balance is too small to open.",
    );
  }

  // Quantity grid: the lot size when the market publishes one, else the
  // quantity-precision quantum. Snap down — less quantity always needs less
  // margin, so down is the safe direction.
  const lotSize = toDecimal(constraints.lotSize);
  const hasLotGrid = !lotSize.isNaN() && lotSize.gt(0);
  const step = hasLotGrid ? lotSize : toDecimal(`1e-${calculationInput.quantityPrecision}`);

  let quantity = toDecimal(rescaled.quantity);
  if (quantityCap !== undefined && quantity.gt(quantityCap)) quantity = toDecimal(quantityCap);
  if (hasLotGrid) quantity = quantity.minus(quantity.mod(lotSize));

  let trade = buildTradeFromQuantity(quantity.toString(), calculationInput, probe.requestedOpenPrice, lockPrice);
  let costs = computeInstantOpenCosts({ ...costsContext, trade });

  // Invariant: the funded VA must cover everything the signed quote locks. The
  // linear factor is exact up to precision rounding, so at most a few steps.
  // Compared against the static-open-fee-reduced budget — the static open fee
  // was carved off up front and rejoins the reported costs below.
  for (let iteration = 0; toDecimal(costs.marginAmount).gt(effectiveBalance); iteration++) {
    quantity = quantity.minus(step);
    if (quantity.lte(0) || iteration >= MAX_STEP_DOWN_ITERATIONS) {
      throw new SymmError(
        "validation",
        "INVALID_TRADE_PARAMETERS",
        "sizeFullBalanceInstantOpen: the balance cannot fund even the smallest quantity step on this market.",
      );
    }
    trade = buildTradeFromQuantity(quantity.toString(), calculationInput, probe.requestedOpenPrice, lockPrice);
    costs = computeInstantOpenCosts({ ...costsContext, trade });
  }

  const { ok, violations } = validateInstantOpenAgainstMarket({
    market: constraints,
    quantity: trade.quantity,
    markPrice: calculationInput.markPrice,
    cva: trade.cva,
    lf: trade.lf,
    partyAmm: trade.partyAmm,
  });
  if (!ok) {
    const summary = violations.map((violation) => violation.kind).join(", ");
    throw new SymmError(
      "validation",
      "QUOTE_CONSTRAINT_VIOLATED",
      `sizeFullBalanceInstantOpen: the sized quantity ${trade.quantity} violates market constraints: ${summary}.`,
    );
  }

  // Reported costs carry the static open leg the solve carved off the budget:
  // marginAmount = linear open costs (≤ effectiveBalance) + static open fee ≤ balance.
  costs = computeInstantOpenCosts({ ...costsContext, staticSolverFeeOpen, trade });

  return { trade, costs };
}

/**
 * Lock price for a balance-funded LONG re-sized at the solver's estimated
 * price: the estimate, floored (plus a tiny headroom) at
 *
 * ```text
 * limit × leverage ÷ maxLeverage × 100 ÷ (cva% + lf% + partyAmm%)
 * ```
 *
 * The solver and the contract compare the signed `quantity × limit ÷ locks`
 * with the market maximum, where `locks = quantity ÷ leverage × lock price ×
 * (cva% + lf% + partyAmm%) ÷ 100`. Solving that check for the lock price gives
 * the floor, so every re-sized open stays inside the maximum. With the usual
 * split that adds up to 100%, the floor is `limit × leverage ÷ maxLeverage`.
 *
 * @returns The lock price as a decimal string, or `undefined` (no re-size) for
 *   a SHORT, without a usable estimate, without a published maximum leverage
 *   or lock percents, or when the lock price would not be below the limit.
 */
export function resolveLongLockPrice(parameters: {
  /** Position side. Only a LONG is re-sized. */
  positionType: PositionType;
  /** The signed limit (decimal string). */
  requestedOpenPrice: string;
  /** The solver's estimated fill price (decimal string), when available. */
  estimatedOpenPrice: string | undefined;
  /** Chosen leverage. */
  leverage: number;
  /** Market maximum leverage; `undefined` or `0` ⇒ unpublished. */
  maxLeverage: number | undefined;
  /**
   * Sum of the CVA, LF and party A maintenance-margin percents (decimal
   * string) — the locks the leverage check counts. Usually `"100"`.
   */
  lockedPercent: string | undefined;
}): string | undefined {
  const { positionType, leverage, maxLeverage } = parameters;
  if (positionType !== PositionType.LONG) return undefined;
  const estimate = toUsableOpenPrice(parameters.estimatedOpenPrice);
  if (estimate === undefined || maxLeverage === undefined || !Number.isFinite(maxLeverage) || maxLeverage <= 0) {
    return undefined;
  }
  const lockedPercent = parameters.lockedPercent === undefined ? undefined : toDecimal(parameters.lockedPercent);
  if (lockedPercent === undefined || !lockedPercent.isFinite() || lockedPercent.lte(0)) return undefined;
  const limit = toDecimal(parameters.requestedOpenPrice);
  const floor = limit
    .times(leverage)
    .times(100)
    .div(lockedPercent.times(maxLeverage))
    .times(toDecimal(1).plus(LOCK_PRICE_FLOOR_HEADROOM));
  const estimateDec = toDecimal(estimate);
  const lockPrice = estimateDec.gt(floor) ? estimateDec : floor;
  return lockPrice.lt(limit) ? lockPrice.toString() : undefined;
}

/** Locked values for `quantityBasic` priced at `price`, split by the solver's locked-param percents. */
function lockedLegs(quantityBasic: string, price: string, calculationInput: CalculateTradeParamsParameters) {
  const lockedNotionalBasic = toDecimal(quantityBasic).times(price);
  const percent = (value: string | undefined) => lockedNotionalBasic.times(toDecimal(value)).div(100).toString();
  return {
    cva: percent(calculationInput.cvaPercent),
    lf: percent(calculationInput.lfPercent),
    partyAmm: percent(calculationInput.partyAmmPercent),
    partyBmm: percent(calculationInput.partyBmmPercent),
  };
}

/**
 * Rebuild a full trade-params shape from an exact leveraged quantity.
 *
 * Unlike {@link calculateTradeParams} (which floors `quantityBasic` first and
 * multiplies up), this derives `quantityBasic = quantity / leverage` at full
 * precision so the locked values stay exactly proportional to the wire
 * quantity — the solver re-derives its locks from the quantity it receives, so
 * a floored intermediate would disagree with it. The notional (and so every
 * fee) stays at the signed limit; only the locks follow `lockPrice` when given.
 */
function buildTradeFromQuantity(
  quantity: string,
  calculationInput: CalculateTradeParamsParameters,
  requestedOpenPrice: string,
  lockPrice: string | undefined,
): CalculateTradeParamsReturnType {
  const quantityBasic = toDecimal(quantity).div(calculationInput.leverage).toString();
  const notionalBasic = toDecimal(quantityBasic).times(requestedOpenPrice).toString();
  return {
    requestedOpenPrice,
    quantityBasic,
    quantity,
    notionalBasic,
    notional: toDecimal(notionalBasic).times(calculationInput.leverage).toString(),
    ...lockedLegs(quantityBasic, lockPrice ?? requestedOpenPrice, calculationInput),
  };
}
