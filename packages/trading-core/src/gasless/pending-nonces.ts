import type { Hash } from "viem";
import type { Config } from "../core/config";
import {
  GaslessRequestStatus,
  isGaslessRequestTerminal,
  type GaslessRequest,
  type GaslessService,
  type GaslessSubmitReceipt,
} from "./types";

/**
 * A signature that left this SDK on one nonce stream and has not been seen
 * consumed on-chain yet.
 *
 * @internal
 */
interface GaslessPendingNonce {
  /** Highest final nonce signed across attempts under this key on this stream. */
  signedNonce: bigint;
  /** The accepted request's id, or `null` when the submit's outcome is unknown. */
  requestId: string | null;
  /** Which service stores the request. */
  service: GaslessService;
  /** The chain the request was submitted on. */
  chainId: number;
  /** When the signature expires (ms since epoch) — after that it can never land. */
  expiresAtMs: number;
  /** Conservative end of any earlier SDK attempt when local history is incomplete. */
  recoveryEndsAtMs: number;
  /** The idempotency key the submit was sent under. */
  idempotencyKey: string;
  /**
   * Whether a `succeeded` outcome alone proves the locally signed nonce was spent.
   * `false` for a caller-owned key: the service may answer a repeat with the
   * earlier request under that key, whose nonce is not the one just signed.
   * The next read then waits for this RPC to see the transaction instead.
   */
  raisesFloor: boolean;
  /** The acceptance receipt, once the service accepted the submit. */
  accepted: GaslessSubmitReceipt | null;
  /** Retain the successful transaction during RPC lag, even after expiry. */
  successHash?: Hash;
  /** Strongest consumed nonce observed while reconciling this success. */
  observedNonce?: bigint;
  /** Every still-replayable ambiguous attempt on this stream under the same key. */
  replayDigests?: Set<Hash>;
}

/** The pending signature per stream, per config. @internal */
const pendingNonces = new WeakMap<Config, Map<string, GaslessPendingNonce>>();

/** Pending signatures indexed by stream for one config. @internal */
export function pendingFor(config: Config): Map<string, GaslessPendingNonce> {
  let byKey = pendingNonces.get(config);
  if (!byKey) {
    byKey = new Map();
    pendingNonces.set(config, byKey);
  }
  return byKey;
}

function matches(entry: GaslessPendingNonce, chainId: number, service: GaslessService, requestId: string): boolean {
  return entry.chainId === chainId && entry.service === service && entry.requestId === requestId;
}

/** A matching successful acceptance already establishes the outcome of this write. @internal */
export function hasGaslessSuccess(
  config: Config,
  chainId: number,
  service: GaslessService,
  requestId: string,
): boolean {
  const streams = pendingNonces.get(config);
  if (!streams) return false;
  for (const entry of streams.values()) {
    if (matches(entry, chainId, service, requestId) && entry.accepted?.status === GaslessRequestStatus.SUCCEEDED)
      return true;
  }
  return false;
}

/** Remember a terminal observation only on streams belonging to that request. @internal */
export function recordGaslessTerminal(
  config: Config,
  chainId: number,
  record: Pick<GaslessRequest, "service" | "requestId" | "status" | "txHash">,
): void {
  if (!isGaslessRequestTerminal(record.status)) return;
  const streams = pendingNonces.get(config);
  if (!streams) return;
  for (const pending of streams.values()) {
    if (!pending.accepted || !matches(pending, chainId, record.service, record.requestId)) continue;
    if (pending.accepted.status === GaslessRequestStatus.SUCCEEDED && record.status !== GaslessRequestStatus.SUCCEEDED)
      continue;
    pending.accepted = { ...pending.accepted, status: record.status };
    if (record.status === GaslessRequestStatus.SUCCEEDED && record.txHash) pending.successHash = record.txHash;
  }
}
