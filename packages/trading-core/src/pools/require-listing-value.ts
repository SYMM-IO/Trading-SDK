import { SymmError } from "../shared/errors/symm-error";
import { toListingValue } from "./markets/to-listing-market";

/**
 * Read a money field the service always sends, as an 18-decimal `bigint`.
 *
 * A missing or malformed amount throws instead of becoming `0n`: on a claim, zero
 * would read as "nothing to pay" or "no fee" when the real figure is unknown.
 *
 * @param raw - The wire value, an integer string scaled by 1e18.
 * @param field - The wire field name, for the error message.
 * @param code - The error code of the calling action.
 * @returns The value at `LISTING_VALUE_DECIMALS`.
 * @throws {SymmError} `code` when the value is not a decimal string.
 *
 * @internal
 */
export function requireListingValue(raw: unknown, field: string, code: string): bigint {
  const value = typeof raw === "string" ? toListingValue(raw) : null;
  if (value === null) throw new SymmError("api", code, `The listing service returned no valid ${field}`);
  return value;
}
