import type { Config } from "../core/config";
import { isNewerGaslessRequest } from "./is-newer-gasless-request";
import { hasGaslessSuccess, recordGaslessTerminal } from "./pending-nonces";
import { gaslessAcceptanceError } from "./terminal-error";
import { GaslessRequestStatus, type GaslessRequest, type GaslessService } from "./types";

/** A POST can report completion without returning a full request record. */
type Success = true | GaslessRequest;
const successes = new WeakMap<Config, Map<string, Success>>();
const MAX_SUCCESSES = 64;

function copy(record: GaslessRequest): GaslessRequest {
  return { ...record, walletIds: [...record.walletIds] };
}

function remember(config: Config, key: string, value: Success): void {
  let entries = successes.get(config);
  if (!entries) {
    entries = new Map();
    successes.set(config, entries);
  }
  entries.delete(key);
  entries.set(key, value);
  if (entries.size > MAX_SUCCESSES) {
    const oldest = entries.keys().next();
    if (!oldest.done) entries.delete(oldest.value);
  }
}

/** Preserve success across concurrent reads, including after nonce cleanup. @internal */
export function knownGaslessSuccess(
  config: Config,
  chainId: number,
  service: GaslessService,
  requestId: string,
): Success | undefined {
  const known = successes.get(config)?.get(`${chainId}:${service}:${requestId}`);
  if (known) return known === true ? true : copy(known);
  return hasGaslessSuccess(config, chainId, service, requestId) || undefined;
}

/** A successful replay can precede both the status read and nonce registration. @internal */
export function rememberGaslessAcceptance<Receipt extends Pick<GaslessRequest, "requestId" | "status">>(
  config: Config,
  chainId: number,
  service: GaslessService,
  receipt: Receipt,
): Receipt {
  const { requestId } = receipt;
  const previous = knownGaslessSuccess(config, chainId, service, requestId);
  const status = previous ? GaslessRequestStatus.SUCCEEDED : receipt.status;
  if (status === GaslessRequestStatus.SUCCEEDED && (!previous || previous === true))
    remember(config, `${chainId}:${service}:${requestId}`, true);
  const txHash = previous && previous !== true ? previous.txHash : null;
  recordGaslessTerminal(config, chainId, { service, requestId, status, txHash });
  return status === receipt.status ? receipt : { ...receipt, status };
}

/** Only matching GET and stream records may enrich a successful POST. @internal */
export function reconcileGaslessRequest(
  config: Config,
  chainId: number,
  record: GaslessRequest,
  url: string,
): GaslessRequest {
  const { service, requestId, status } = record;
  const previous = knownGaslessSuccess(config, chainId, service, requestId);
  if (previous === true && status !== GaslessRequestStatus.SUCCEEDED)
    throw gaslessAcceptanceError(url, requestId, GaslessRequestStatus.SUCCEEDED);
  if (previous && previous !== true && !isNewerGaslessRequest(previous, record)) return previous;
  if (status === GaslessRequestStatus.SUCCEEDED) remember(config, `${chainId}:${service}:${requestId}`, copy(record));
  recordGaslessTerminal(config, chainId, record);
  return record;
}
