import { SymmApiError } from "../shared/errors/symm-error";
import { toGaslessRecordBody } from "./events";
import { GaslessRequestStatus, type GaslessRequest } from "./types";

function successMessage(requestId: string): string {
  return `Gasless: request ${requestId} succeeded. Retrieve its transaction hash by request ID. Do not submit the action again.`;
}

/** A replayed POST may return a terminal outcome with only a request ID. @internal */
export function gaslessAcceptanceError(
  url: string,
  requestId: string,
  status: GaslessRequestStatus.SUCCEEDED | GaslessRequestStatus.FAILED,
  cause?: unknown,
): SymmApiError {
  return new SymmApiError({
    code: terminalCodes[status],
    message:
      status === GaslessRequestStatus.SUCCEEDED ? successMessage(requestId) : `Gasless: request ${requestId} failed.`,
    status: 202,
    statusText: "Accepted",
    responseData: { request_id: requestId, status, tx_hash: null },
    url,
    method: "POST",
    cause: cause instanceof Error ? cause : undefined,
  });
}

/** Both confirmation and named writes require a hash. Keep the actual service verdict on the error. @internal */
export function gaslessTerminalError(url: string, record: GaslessRequest): SymmApiError {
  return new SymmApiError({
    code: terminalCodes[record.status],
    message:
      record.status === GaslessRequestStatus.SUCCEEDED
        ? successMessage(record.requestId)
        : `Gasless: request ${record.requestId} ended ${record.status}${record.errorMessage ? ` — ${record.errorMessage}` : ""}.`,
    status: 200,
    statusText: "OK",
    responseData: toGaslessRecordBody(record),
    url,
    method: "GET",
  });
}

const terminalCodes: Record<GaslessRequestStatus, string> = {
  [GaslessRequestStatus.SUCCEEDED]: "GASLESS_SUCCEEDED_WITHOUT_TX",
  [GaslessRequestStatus.REJECTED]: "GASLESS_RELAY_REJECTED",
  [GaslessRequestStatus.REVERTED]: "GASLESS_RELAY_REVERTED",
  [GaslessRequestStatus.FAILED]: "GASLESS_RELAY_FAILED",
  [GaslessRequestStatus.QUEUED]: "GASLESS_STATUS_UNKNOWN",
  [GaslessRequestStatus.SUBMITTED]: "GASLESS_STATUS_UNKNOWN",
};
