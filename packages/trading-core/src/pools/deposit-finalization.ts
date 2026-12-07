/** Map the optional Listing history signal. Only JSON booleans and null are valid. */
export function toDepositFinalization(value: unknown): { depositFinalized?: boolean | null } {
  return typeof value === "boolean" || value === null ? { depositFinalized: value } : {};
}
