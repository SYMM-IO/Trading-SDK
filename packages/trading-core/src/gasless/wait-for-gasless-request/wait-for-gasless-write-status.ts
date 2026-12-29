import type { Config } from "../../core/config";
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
  const chainId = config.getChainConfig(parameters.chainId).chainId;
  const lookup = () => knownGaslessSuccess(config, chainId, parameters.service ?? "operations", parameters.requestId);
  const known = lookup();
  if (known && known !== true && known.txHash) {
    parameters.onUpdate?.(known);
    return known;
  }
  const completed = succeeded || !!known;
  let record: GaslessRequest;
  try {
    record = await waitForGaslessRequest(
      config,
      completed
        ? {
            ...parameters,
            until: "terminal",
            transport: "poll",
            timeoutMs: 0,
            onUpdate: (update) => {
              if (update.status === GaslessRequestStatus.SUCCEEDED) parameters.onUpdate?.(update);
            },
          }
        : parameters,
    );
  } catch (cause) {
    const latest = lookup();
    if (latest && latest !== true) return latest;
    if (!completed && !latest) throw cause;
    throw gaslessAcceptanceError(url, parameters.requestId, GaslessRequestStatus.SUCCEEDED, cause);
  }
  if (record.status === GaslessRequestStatus.SUCCEEDED) return record;
  const latest = lookup();
  if (latest && latest !== true) return latest;
  if (completed || latest) throw gaslessAcceptanceError(url, parameters.requestId, GaslessRequestStatus.SUCCEEDED);
  return record;
}
