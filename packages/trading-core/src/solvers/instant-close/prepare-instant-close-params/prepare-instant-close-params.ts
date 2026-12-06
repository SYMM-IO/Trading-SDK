import { toDecimal } from "@symmio/utils/decimal";
import type { Address, Hex } from "viem";
import type { Config } from "../../../core/config";
import { SymmError } from "../../../shared/errors/symm-error";
import type { Compute, WriteSolverParameter } from "../../../shared/types/properties";
import { assertValidSlippage, toCheckedBoundPrice } from "../../../shared/utils/slippage-bounds";
import { toWeiBigInt } from "../../instant-open/shared/trade-math";
import type { InstantDelegationPreflightParameter } from "../../shared/instant-delegation-preflight";
import { resolveMarket, resolveMarkPrice } from "../../shared/resolvers";
import type { InstantCloseParameters } from "../instant-close/instant-close";
import { calculateClosePrice, clampClosePrecision } from "../shared/close-math";
import { type InstantCloseMarketData, type PositionType } from "../shared/types";

/**
 * Parameters for {@link prepareInstantCloseParams} and `instantCloseAuto`.
 *
 * Required = inputs only the caller can know (PartyA, quote id, trade
 * intent). Optional = anything derivable from solver / price-service reads.
 * Pre-fill an optional field to skip its fetch. `preflightDelegation` is
 * forwarded to {@link InstantCloseParameters}.
 */
export type PrepareInstantCloseParameters = Compute<
  WriteSolverParameter &
    InstantDelegationPreflightParameter & {
      /** PartyA — the VA address that owns the position. */
      partyA: Address;
      /** Market identification + optional pre-fetched precision metadata. */
      market: InstantCloseMarketData;
      /** Side of the position being closed (LONG = sell, SHORT = buy). */
      positionType: PositionType;
      /** Quote id of the position. */
      quoteId: bigint;
      /** Quantity to close as decimal string (base-token units). */
      quantityToClose: string;
      /** Slippage tolerance percent (e.g. `5` for 5%). */
      slippage: number;
      /** Pre-fetched mark price as decimal string. When omitted, fetched via Enigma price service. */
      markPrice?: string;
      /** Forwarded to {@link InstantCloseParameters}. */
      salt?: Hex;
      /** Forwarded to {@link InstantCloseParameters}. */
      deadline?: bigint;
    }
>;

/**
 * Resolve every input the {@link InstantCloseParameters} primitive needs from
 * a minimal parameter set.
 *
 * Steps:
 * 1. Reject a slippage that cannot form a close limit for the side, before any
 *    network work (a LONG close needs it below 100).
 * 2. Resolve market metadata + mark price (caller-supplied values
 *    short-circuit the fetches).
 * 3. Compute the slippage-adjusted close price via {@link calculateClosePrice}.
 *    A LONG close floor below one price tick signs one tick; a mark below one
 *    tick is rejected, since its price rounds to 0 at the market's precision.
 * 4. Clamp `quantityToClose` to the market's `quantityPrecision`.
 * 5. Convert decimal strings to 18-decimal-wei `bigint`.
 *
 * @throws {SymmError} `INVALID_SLIPPAGE` when the slippage is not a valid close
 *   limit for the side; `PRICE_ROUNDS_TO_ZERO` when the mark is below one price
 *   tick, so the close price rounds to 0; `INSTANT_CLOSE_INVALID_PARAMETERS`
 *   when the mark price is zero/NaN or `quantityToClose` is non-positive.
 */
export async function prepareInstantCloseParams(
  config: Config,
  parameters: PrepareInstantCloseParameters,
): Promise<InstantCloseParameters> {
  const order = { positionType: parameters.positionType, entry: "close" } as const;
  assertValidSlippage(parameters.slippage, order);

  const market = await resolveMarket(config, {
    chainId: parameters.chainId,
    solverId: parameters.solverId,
    marketId: parameters.market.id,
    marketName: parameters.market.name,
    pricePrecision: parameters.market.pricePrecision,
    quantityPrecision: parameters.market.quantityPrecision,
  });
  const markPrice = await resolveMarkPrice(config, {
    chainId: parameters.chainId,
    solverId: parameters.solverId,
    marketName: market.name,
    markPrice: parameters.markPrice,
  });

  // A valid slippage can still round the signed close price to 0 at the
  // market's precision. Reject that here; an unusable mark keeps its own error.
  if (toDecimal(markPrice).gt(0)) {
    toCheckedBoundPrice({
      ...order,
      reference: markPrice,
      slippage: parameters.slippage,
      pricePrecision: market.pricePrecision,
    });
  }

  const closePrice = calculateClosePrice({
    markPrice,
    slippage: parameters.slippage,
    positionType: parameters.positionType,
    pricePrecision: market.pricePrecision,
  });
  const clampedQuantity = clampClosePrecision({
    quantityToClose: parameters.quantityToClose,
    quantityPrecision: market.quantityPrecision,
  });
  if (closePrice === null || clampedQuantity === null) {
    throw new SymmError(
      "validation",
      "INSTANT_CLOSE_INVALID_PARAMETERS",
      "Invalid instant-close parameters: markPrice or quantityToClose is zero/NaN.",
    );
  }

  return {
    chainId: parameters.chainId,
    /**
     * Carried through deliberately: `instantClose` resolves the solver from it to
     * pick the submit URL, so dropping it would send a quote priced for one
     * solver to another.
     */
    solverId: parameters.solverId,
    from: parameters.from,
    partyA: parameters.partyA,
    order: {
      quoteId: parameters.quoteId,
      closePrice: toWeiBigInt(closePrice),
      quantityToClose: toWeiBigInt(clampedQuantity),
    },
    salt: parameters.salt,
    deadline: parameters.deadline,
    preflightDelegation: parameters.preflightDelegation,
  };
}
