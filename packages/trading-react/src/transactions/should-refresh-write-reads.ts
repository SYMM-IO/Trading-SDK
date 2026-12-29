import type { SymmioRequestError } from "../errors/symmio-request-error";

/** Hash-returning mutations can reject after the relay already changed the account. @internal */
export function shouldRefreshWriteReads(error: SymmioRequestError | null): boolean {
  if (!error) return true;
  if (error.code !== "GASLESS_SUCCEEDED_WITHOUT_TX") return false;
  const record = error.responseData as { request_id?: unknown; status?: unknown } | undefined;
  return record?.status === "succeeded" && typeof record.request_id === "string" && record.request_id.length > 0;
}
