import type { Config } from "../../core/config";
import { gaslessAbortedError } from "../abortable-sleep";
import { knownGaslessSuccess } from "../request-outcomes";
import { gaslessAcceptanceError } from "../terminal-error";
import { GaslessRequestStatus, type GaslessRequest } from "../types";
import { waitForGaslessRequest, type WaitForGaslessRequestParameters } from "./wait-for-gasless-request";

/** Once the write succeeded, read its final hash once and ignore stale or unavailable status data. @internal */
export async function waitForGaslessWriteStatus(
  config: Config,
  url: string,
  parameters: WaitForGaslessRequestParameters,
  succeeded = false,
): Promise<GaslessRequest> {
  const { signal, onUpdate } = parameters;
  if (signal?.aborted) throw gaslessAbortedError("the status wait");
  const chainId = config.getChainConfig(parameters.chainId).chainId;
  const lookup = () => knownGaslessSuccess(config, chainId, parameters.service ?? "operations", parameters.requestId);
  const known = lookup();
  const completed = succeeded || !!known;
  let observedSuccess = false;
  const report = (update: GaslessRequest) => {
    if (signal?.aborted) throw gaslessAbortedError("the status wait");
    if (update.status === GaslessRequestStatus.SUCCEEDED) observedSuccess = true;
    else if (completed) return;
    onUpdate?.(update);
  };
  if (known && known !== true && known.txHash) {
    report(known);
    return known;
  }

  let record: GaslessRequest | undefined;
  let failure: unknown;
  try {
    record = await waitForGaslessRequest(config, {
      ...parameters,
      ...(completed ? { until: "terminal" as const, transport: "poll" as const, timeoutMs: 0 } : {}),
      onUpdate: report,
    });
  } catch (cause) {
    failure = cause;
  }
  if (signal?.aborted) throw gaslessAbortedError("the status wait");

  // A concurrent observer can supply success when our own read failed or returned a stale record.
  const success = record?.status === GaslessRequestStatus.SUCCEEDED ? record : lookup();
  if (success && success !== true) {
    if (!observedSuccess) report(success);
    return success;
  }
  if (completed || success)
    throw gaslessAcceptanceError(url, parameters.requestId, GaslessRequestStatus.SUCCEEDED, failure);
  if (!record) throw failure;
  return record;
}
