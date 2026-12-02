import { toFiniteNumber } from "@symmio/utils/number";
import { getNotionalCapSymbolId, type ApiNotionalCapBySymbolResponse } from "../../types/generated/enigma-solver";
import type { EnigmaNotionalCap } from "../types";

function isAvailableAmount(value: unknown): boolean {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0;
  if (typeof value !== "string" || !/^[+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) return false;
  return Number.isFinite(Number(value));
}

/**
 * Map a raw Enigma `/notional_cap/{symbolId}` response to {@link EnigmaNotionalCap}.
 * Numeric defaults preserve the response shape. An unusable directional pair
 * carries a row error, with an upstream error taking precedence. Also used by `getNotionalCapAll`
 * for its per-symbol rows.
 */
export function toEnigmaNotionalCap(raw: ApiNotionalCapBySymbolResponse): EnigmaNotionalCap {
  const r = raw as ApiNotionalCapBySymbolResponse & Record<string, unknown>;
  const validDirections = isAvailableAmount(r.available_to_long) && isAvailableAmount(r.available_to_short);
  const upstreamError = typeof r.error === "string" && r.error.length > 0 ? r.error : null;
  return {
    kind: "enigma",
    symbolId: toFiniteNumber(r.symbol_id),
    symbol: typeof r.symbol === "string" ? r.symbol : "",
    totalCap: toFiniteNumber(r.total_cap),
    used: toFiniteNumber(r.used),
    availableToLong: toFiniteNumber(r.available_to_long),
    availableToShort: toFiniteNumber(r.available_to_short),
    openInterest: toFiniteNumber(r.open_interest),
    price: toFiniteNumber(r.price),
    tokenBalance: toFiniteNumber(r.token_balance),
    usdcBalance: toFiniteNumber(r.usdc_balance),
    error: upstreamError ?? (validDirections ? null : "Directional capacity unavailable"),
  };
}

/**
 * Fetch and normalize one market's notional cap from an **Enigma** solver — the
 * generated Enigma client call plus mapping to {@link EnigmaNotionalCap}.
 *
 * @internal
 */
export async function fetchEnigmaNotionalCap(baseURL: string, symbolId: number): Promise<EnigmaNotionalCap> {
  const response = await getNotionalCapSymbolId(symbolId, { baseURL });
  return toEnigmaNotionalCap(response.data);
}
