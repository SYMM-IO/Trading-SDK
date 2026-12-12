import type { ApiGetEstimatedPriceResponse } from "../types/generated/enigma-solver";
import type { GetEstimatedPriceReturnType } from "./get-estimated-price";

/**
 * Map the generated `ApiGetEstimatedPriceResponse` into the SDK's
 * {@link GetEstimatedPriceReturnType}. A missing / empty `price` defaults to
 * `"0"`. The optional no-shadow and no-movement-adjustment prices are
 * diagnostic data and are never invented or substituted for the execution price.
 */
export function toEstimatedPrice(raw: ApiGetEstimatedPriceResponse): GetEstimatedPriceReturnType {
  return {
    estimatedPrice: typeof raw.price === "string" && raw.price.length > 0 ? raw.price : "0",
    ...(typeof raw.price_without_shadow === "string" && raw.price_without_shadow.length > 0
      ? { estimatedPriceWithoutShadow: raw.price_without_shadow }
      : {}),
    ...(typeof raw.price_without_movement_adjustment === "string" && raw.price_without_movement_adjustment.length > 0
      ? { estimatedPriceWithoutMovementAdjustment: raw.price_without_movement_adjustment }
      : {}),
  };
}
