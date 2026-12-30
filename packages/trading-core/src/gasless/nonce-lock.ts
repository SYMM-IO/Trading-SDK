import { keccak256, stringToHex, type Hash } from "viem";
import type { Config } from "../core/config";
import { SymmError } from "../shared/errors/symm-error";
import { GASLESS_SIGNATURE_LIFETIME_SECONDS } from "./constants";
import { isGaslessAcceptedInstanceMismatchError } from "./http";
import type { NonceReadBlock } from "./nonce-readers";
import { pendingFor, recordGaslessTerminal } from "./pending-nonces";
import { rememberGaslessAcceptance } from "./request-outcomes";
import { isGaslessAcceptanceInvalidError } from "./to-gasless-submit-receipt";
import {
  GaslessRequestStatus,
  isGaslessRequestTerminal,
  type GaslessService,
  type GaslessSubmitReceipt,
} from "./types";
import { getGaslessUnconfirmedSubmit, type GaslessUnconfirmedSubmit } from "./unconfirmed-submit";
import { waitForGaslessRequest } from "./wait-for-gasless-request/wait-for-gasless-request";

/**
 * Per-config serialization of gasless relays by **nonce stream**.
 *
 * Replay nonces are sequential and read fresh immediately before signing; two
 * concurrent relays built from the same read would sign the same nonce and one
 * would be rejected in simulation. This chains each stream's relays behind a
 * promise so the read-sign-submit critical section never overlaps. Keyed off
 * the `Config` object with a `WeakMap` so locks die with the config.
 *
 * @internal
 */
const locks = new WeakMap<Config, Map<string, Promise<unknown>>>();

/**
 * The lock/stream key of an account's **InstantLayer** operation nonces, which
 * the contract counts per `signerAccount`.
 *
 * @param chainId - The chain the operation relays on.
 * @param signerAccount - The operation's `signerAccount.addr`.
 * @returns The stream key.
 *
 * @internal
 */
export function gaslessInstantNonceStreamKey(chainId: number, signerAccount: string): string {
  return `${chainId}:instant:${signerAccount.toLowerCase()}`;
}

/**
 * The lock/stream key of a **gasless-wallet operation** nonce stream.
 *
 * The two shapes mirror the contract's own storage. Wallet `0` counts in
 * `_legacyWalletOperationNonces[signerAccount]`, one stream per signer account
 * across every owner, so its key deliberately omits the owner — keying it by
 * owner would let two owners' relays sign the same legacy nonce. Every positive
 * id counts in `walletNonces[wallet][signerAccount]`, so its key carries both
 * the id and the owner that derives the wallet.
 *
 * @param chainId - The chain the operation relays on.
 * @param walletId - The selected wallet id.
 * @param owner - The wallet's owner.
 * @param signerAccount - The operation's `signerAccount.addr`.
 * @returns The stream key.
 *
 * @internal
 */
export function gaslessWalletNonceStreamKey(
  chainId: number,
  walletId: bigint,
  owner: string,
  signerAccount: string,
): string {
  const signer = signerAccount.toLowerCase();
  return walletId === 0n
    ? `${chainId}:wallet:0:${signer}`
    : `${chainId}:wallet:${walletId}:${owner.toLowerCase()}:${signer}`;
}

/**
 * Run `task` exclusively for one nonce stream. Queued tasks run in FIFO order;
 * a failed task never blocks the next one, and the map entry is cleared once
 * the last queued task settles.
 *
 * @param config - The SDK config the locks belong to.
 * @param key - A stream key from {@link gaslessInstantNonceStreamKey} or {@link gaslessWalletNonceStreamKey}.
 * @param task - The read-sign-submit critical section.
 *
 * @internal
 */
export function withGaslessNonceLock<result>(
  config: Config,
  key: string,
  task: () => Promise<result>,
): Promise<result> {
  return withGaslessNonceLocks(config, [key], task);
}

/**
 * Run `task` exclusively for **several** nonce streams at once — a batch that
 * signs on more than one stream (an account's InstantLayer stream plus one
 * stream per GaslessWallet id). The single-stream {@link withGaslessNonceLock}
 * is the one-key case.
 *
 * The task joins every stream's queue in the same synchronous step and starts
 * once all of their earlier tasks have settled. A task therefore only ever
 * waits on tasks queued before it, so two batches that share streams — in any
 * order — can never each hold one stream while waiting for the other's.
 *
 * @param config - The SDK config the locks belong to.
 * @param keys - The stream keys the task signs on; duplicates are ignored.
 * @param task - The read-sign-submit critical section.
 *
 * @internal
 */
export function withGaslessNonceLocks<result>(
  config: Config,
  keys: readonly string[],
  task: () => Promise<result>,
): Promise<result> {
  let byKey = locks.get(config);
  if (!byKey) {
    byKey = new Map();
    locks.set(config, byKey);
  }
  const queues = byKey;
  const streams = [...new Set(keys)];

  const previous = Promise.all(streams.map((key) => queues.get(key) ?? Promise.resolve()));
  const run = previous.then(task, task);

  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  for (const key of streams) queues.set(key, settled);
  void settled.then(() => {
    for (const key of streams) {
      if (queues.get(key) === settled) queues.delete(key);
    }
  });

  return run;
}

/**
 * The highest nonce a `succeeded` relay consumed, per stream, per config.
 *
 * `succeeded` is the relayer's node's view, and a public RPC can trail it by a
 * few blocks — long enough for the next write to read the old nonce and sign
 * it again. A consumed nonce stays consumed, so every read on the stream is
 * raised to this floor for as long as the config lives.
 *
 * @internal
 */
const consumedFloors = new WeakMap<Config, Map<string, bigint>>();

/** How long a new caller may wait for a pending signature to resolve, whatever its deadline says. */
const GASLESS_NONCE_STREAM_WAIT_MS = 120_000;
/** Cadence of the on-chain nonce re-read while waiting for an unconfirmed submit. */
const GASLESS_NONCE_STREAM_POLL_MS = 1_500;

/** Forget a stream's pending signature. @internal */
export function clearGaslessPendingNonce(config: Config, key: string): void {
  pendingFor(config).delete(key);
}

/** Record that a stream has consumed at least `nonce`, whatever this config's RPC still reports. */
function raiseConsumedFloor(config: Config, key: string, nonce: bigint): void {
  let byKey = consumedFloors.get(config);
  if (!byKey) {
    byKey = new Map();
    consumedFloors.set(config, byKey);
  }
  const floor = byKey.get(key);
  if (floor === undefined || nonce > floor) byKey.set(key, nonce);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Wait until this config's RPC returns the receipt of a transaction the
 * relayer reported `succeeded`, so a nonce read after it reflects that block.
 * A failed receipt read counts as "not yet": the RPC is either behind or
 * briefly unreachable, and both are settled by looking again.
 *
 * @param config - The SDK config.
 * @param chainId - The chain the transaction mined on.
 * @param hash - The successful transaction.
 * @param budgetEndsAt - When to stop looking (ms since epoch).
 * @returns The successful receipt's block and client, or no proof if unavailable.
 */
async function waitForReceiptOnRpc(
  config: Config,
  chainId: number,
  hash: Hash,
  budgetEndsAt: number,
): Promise<NonceReadBlock | undefined> {
  const client = config.getClient({ chainId });
  for (;;) {
    try {
      const { status, transactionHash, blockNumber } = await client.getTransactionReceipt({ hash });
      if (status !== "success" || transactionHash?.toLowerCase() !== hash.toLowerCase()) return;
      if (typeof blockNumber !== "bigint" || blockNumber < 0n) return;
      return { client, blockNumber };
    } catch {
      /** Not visible on this RPC yet; poll again while the budget lasts. */
    }
    const remainingMs = budgetEndsAt - Date.now();
    if (remainingMs <= 0) return;
    await sleep(Math.min(GASLESS_NONCE_STREAM_POLL_MS, remainingMs));
  }
}

/**
 * Whether a thrown submit error leaves the stream's signed nonce **possibly or
 * certainly consumed**, so the next caller must wait for it instead of signing
 * it again.
 *
 * Three shapes qualify, and the submit path narrows every ambiguity down to
 * them before they get here:
 *
 * - `GASLESS_SUBMIT_UNCONFIRMED` — the transport failed ambiguously, or a
 *   `202` carried no `request_id`. Either way the batch may be executing.
 * - `GASLESS_ACCEPTANCE_INVALID` — the parser's own guard for that second case;
 *   acceptance is certain and only the handle was lost, which makes the nonce
 *   more likely to be consumed, not less.
 * - A `2xx` from the wrong protocol instance — accepted somewhere, so the
 *   signature must be treated as spent.
 *
 * Every other failure is a rejection that consumed nothing: the gateway refused
 * the request before the service saw it, or the service answered with a verdict.
 *
 * @param err - Anything caught from a gasless submit.
 * @returns `true` when the stream must stay blocked until the nonce moves or the signature expires.
 *
 * @internal
 */
export function blocksGaslessNonceStream(err: unknown): boolean {
  return (
    getGaslessUnconfirmedSubmit(err) !== null ||
    isGaslessAcceptanceInvalidError(err) ||
    isGaslessAcceptedInstanceMismatchError(err)
  );
}

/** Match a persisted replay without retaining the signed body in the nonce guard. @internal */
export function gaslessReplayDigest(submit: GaslessUnconfirmedSubmit): Hash | undefined {
  const { chainId, service, path, idempotencyKey, body } = submit;
  try {
    return keccak256(stringToHex(JSON.stringify([chainId, service, path, idempotencyKey, body])));
  } catch {
    // An unserializable payload must never mask the original submit error or unblock a nonce.
    return undefined;
  }
}

/** Attach a recovered request ID to the original unconfirmed operation on all of its streams. @internal */
export function linkGaslessNonceReplay(config: Config, digest: Hash | undefined, receipt: GaslessSubmitReceipt): void {
  if (!digest) return;
  for (const pending of pendingFor(config).values()) {
    if (pending.accepted || !pending.replayDigests?.has(digest)) continue;
    pending.requestId = receipt.requestId;
    pending.accepted = { ...receipt };
    pending.replayDigests = undefined;
  }
}

/**
 * Submit a relay while keeping the stream's pending-signature record honest.
 *
 * The lock only spans the submit, so the nonce a released lock leaves behind is
 * still unconsumed on-chain for as long as the relayer takes to broadcast. This
 * records what was signed so the **next** caller on the stream can wait for it
 * instead of signing the same nonce again.
 *
 * A blocking failure records `requestId: null`: the batch may have been
 * accepted (an ambiguous transport failure) or is known to have been accepted
 * without a trackable id, so the stream stays blocked until the nonce is seen
 * consumed or the signature expires. A definitive rejection records nothing —
 * nothing was accepted, so the nonce is free immediately.
 *
 * Every record carries the submit's idempotency key, so a later attempt under
 * the same key can recognize its own earlier submit (see
 * {@link readGaslessStreamNonce} and {@link getGaslessPendingAcceptance}).
 *
 * @param config - The SDK config.
 * @param key - The stream key the submit was signed on.
 * @param pending - What was signed: the highest nonce, the service, the chain, the signature deadline (seconds),
 *   the idempotency key, and whether that key is the caller's own.
 * @param submit - Performs the POST and returns the acceptance receipt.
 * @param blocksStream - Whether a thrown error leaves the signed nonce possibly or certainly consumed; pass {@link blocksGaslessNonceStream}.
 * @returns Whatever `submit` resolved with.
 *
 * @internal
 */
export function submitOnGaslessNonceStream<result extends GaslessSubmitReceipt>(
  config: Config,
  key: string,
  pending: GaslessStreamSubmit & { signedNonce: bigint },
  submit: () => Promise<result>,
  blocksStream: (err: unknown) => boolean,
): Promise<result> {
  return submitOnGaslessNonceStreams(
    config,
    [{ key, signedNonce: pending.signedNonce }],
    pending,
    submit,
    blocksStream,
  );
}

/**
 * {@link submitOnGaslessNonceStream} for a submit that signed on **several**
 * streams — one relay request carrying an InstantLayer operation and a
 * GaslessWallet operation, say. Every stream records the same request, because
 * one request consumes all of them or none; each keeps its own highest signed
 * nonce.
 *
 * @param config - The SDK config.
 * @param streams - Each stream the submit signed on, with the highest nonce it signed there.
 * @param pending - The service, the chain, the signature deadline (seconds), the idempotency key and whether that
 *   key is the caller's own, shared by every stream.
 * @param submit - Performs the POST and returns the acceptance receipt.
 * @param blocksStream - Whether a thrown error leaves the signed nonces possibly or certainly consumed; pass {@link blocksGaslessNonceStream}.
 * @returns Whatever `submit` resolved with.
 *
 * @internal
 */
export async function submitOnGaslessNonceStreams<result extends GaslessSubmitReceipt>(
  config: Config,
  streams: readonly { key: string; signedNonce: bigint }[],
  pending: GaslessStreamSubmit,
  submit: () => Promise<result>,
  blocksStream: (err: unknown) => boolean,
): Promise<result> {
  const expiresAtMs = Number(pending.deadline) * 1_000;
  // A prior attempt may predate this config. Submission starts after the SDK call, so
  // counting the maximum signature lifetime plus a minute from here is conservative.
  const recoveryEndsAtMs = Math.max(expiresAtMs, Date.now() + (GASLESS_SIGNATURE_LIFETIME_SECONDS + 60) * 1_000);
  const record = (accepted: result | null, replayDigest?: Hash) => {
    for (const stream of streams) {
      // Same-key retries may be signed against different RPC heads. Keep the highest nonce and
      // the last possible expiry, including when a later read went backwards.
      const previous = pendingFor(config).get(stream.key);
      const retry =
        pending.callerOwnedKey &&
        previous &&
        !previous.raisesFloor &&
        previous.idempotencyKey === pending.idempotencyKey &&
        previous.chainId === pending.chainId &&
        previous.service === pending.service;
      // An exact replay can recover the ID while a rebuilt retry is in flight.
      const recovered = retry ? previous.accepted : null;
      const receipt = recovered ?? accepted;
      let replayDigests = retry ? previous.replayDigests : undefined;
      if (!receipt && replayDigest) (replayDigests ??= new Set()).add(replayDigest);
      pendingFor(config).set(stream.key, {
        signedNonce: retry && previous.signedNonce > stream.signedNonce ? previous.signedNonce : stream.signedNonce,
        requestId: receipt?.requestId ?? null,
        service: pending.service,
        chainId: pending.chainId,
        expiresAtMs: retry ? Math.max(previous.expiresAtMs, expiresAtMs) : expiresAtMs,
        recoveryEndsAtMs: retry ? Math.max(previous.recoveryEndsAtMs, recoveryEndsAtMs) : recoveryEndsAtMs,
        idempotencyKey: pending.idempotencyKey,
        raisesFloor: !pending.callerOwnedKey,
        // Never allow a caller mutating the returned status to release a pending signature.
        accepted: receipt ? { ...receipt } : null,
        successHash: retry ? previous.successHash : undefined,
        observedNonce: retry ? previous.observedNonce : undefined,
        replayDigests: receipt ? undefined : replayDigests,
      });
    }
  };

  let receipt: result;
  try {
    receipt = await submit();
  } catch (err) {
    if (blocksStream(err)) {
      const lost = getGaslessUnconfirmedSubmit(err);
      record(null, lost ? gaslessReplayDigest(lost) : undefined);
    }
    throw err;
  }

  record(receipt);
  return rememberGaslessAcceptance(config, pending.chainId, pending.service, receipt);
}

/**
 * What every stream a submit signed on records about it.
 *
 * @internal
 */
export interface GaslessStreamSubmit {
  /** Which service stores the request. */
  service: GaslessService;
  /** The chain the request is submitted on. */
  chainId: number;
  /** The signature deadline, in seconds. */
  deadline: bigint;
  /** The idempotency key the submit is sent under. */
  idempotencyKey: string;
  /** Whether the key is the caller's own (`gasless.idempotencyKey`) rather than one the SDK generated. */
  callerOwnedKey: boolean;
}

/**
 * The acceptance of an earlier submit under the same caller-owned key, on any
 * of the given streams. An attempt that finds one returns it instead of
 * signing again: the service already holds a request for that key, and this
 * config saw it accepted.
 *
 * @param config - The SDK config.
 * @param keys - The stream keys the attempt would sign on.
 * @param idempotencyKey - The attempt's caller-owned key.
 * @returns The earlier acceptance receipt, or `null`.
 *
 * @internal
 */
export function getGaslessPendingAcceptance(
  config: Config,
  keys: readonly string[],
  idempotencyKey: string,
): GaslessSubmitReceipt | null {
  for (const key of keys) {
    const entry = pendingFor(config).get(key);
    if (entry?.accepted && entry.idempotencyKey === idempotencyKey) return { ...entry.accepted };
  }
  return null;
}

/**
 * Read a stream's consumed nonce, waiting first for anything this SDK already
 * signed on it and has not seen land.
 *
 * The relayer forwards signed nonces; it never reserves, replaces or repairs
 * them. So signing `consumed + 1` while an earlier signature for that same
 * nonce is still in flight guarantees that one of the two reverts. Rather than
 * hold the lock for the whole broadcast (which would stall every later write
 * behind a slow relay), the lock is released at the `202` and the wait happens
 * lazily here, only when a new caller actually needs the stream.
 *
 * Waiting ends as soon as the pending request reaches **any** terminal status —
 * a failed one frees the nonce, a successful one advances it — or as soon as
 * the nonce is observed to have moved past what was signed. Unconfirmed
 * signatures wait up to the earlier of their deadline and 120 s. A known
 * success still needs nonce reconciliation after the signature expires.
 *
 * A successful terminal advances the stream without waiting for this RPC to
 * see the block. `succeeded` is the relayer's node's view and a public RPC can
 * trail it, so the signed nonce becomes a floor under every later read on the
 * stream; the relayer simulates the next submit against its own node, which
 * already has the block. With a caller-owned key the service can return an
 * earlier request for a different nonce. Only an observed consumed nonce may
 * raise that floor. A read at the successful receipt's block, or at a block
 * after all possible signatures expired when receipt state is unavailable, can settle
 * which nonce was consumed. Otherwise the stream stays blocked.
 *
 * An attempt under the **same** caller-owned key as the pending submit does not
 * wait for it. Both carry one key, and the service accepts a key at most once,
 * so the retry signs from the consumed nonce and lets the service settle which
 * of the two stands. Different keys — different actions — still wait.
 *
 * @param config - The SDK config.
 * @param key - The stream key.
 * @param readConsumedNonce - Reads the stream's consumed nonce on-chain.
 * @param idempotencyKey - The attempt's caller-owned idempotency key, when it has one.
 * @returns The consumed nonce to sign from (sign `+ 1n`).
 * @throws {SymmError} `GASLESS_NONCE_STREAM_BUSY` when the budget runs out with a signature
 *   still unaccounted for — signing now would collide with it — or before this RPC has seen a
 *   caller-keyed success, whose spent nonce it would still report as free.
 *
 * @internal
 */
export async function readGaslessStreamNonce(
  config: Config,
  key: string,
  readConsumedNonce: (block?: NonceReadBlock) => Promise<bigint>,
  idempotencyKey?: string,
): Promise<bigint> {
  /** Every read is raised to the nonce a `succeeded` relay on this stream is known to have consumed. */
  const readFloored = async () => {
    const read = await readConsumedNonce();
    const floor = consumedFloors.get(config)?.get(key);
    return floor !== undefined && floor > read ? floor : read;
  };

  const consumed = await readFloored();
  const pending = pendingFor(config).get(key);
  if (!pending) return consumed;

  /** A retry of the same action: the service, not this stream, decides which attempt stands. */
  if (idempotencyKey !== undefined && pending.idempotencyKey === idempotencyKey) return consumed;

  // A sibling read can outlive a rejected Promise.all and finish after another relay owns the stream.
  const clearObserved = (observed?: bigint) => {
    if (pendingFor(config).get(key) !== pending) return;
    if (pending.accepted?.status === GaslessRequestStatus.SUCCEEDED) {
      const spent = pending.raisesFloor ? pending.signedNonce : observed;
      if (spent !== undefined) raiseConsumedFloor(config, key, spent);
    }
    clearGaslessPendingNonce(config, key);
  };
  const succeeded = pending.accepted?.status === GaslessRequestStatus.SUCCEEDED;
  const budgetEndsAt = Math.min(succeeded ? Infinity : pending.expiresAtMs, Date.now() + GASLESS_NONCE_STREAM_WAIT_MS);
  // Expiry only settles a possible future execution. An observed success already spent a nonce.
  if (pending.signedNonce <= consumed || budgetEndsAt <= Date.now()) {
    clearObserved(consumed);
    return consumed;
  }

  // A replay can recover the ID while we are polling the nonce of an unconfirmed submit.
  let checkedStatus = false;
  for (;;) {
    if (pending.requestId !== null && !checkedStatus) {
      checkedStatus = true;
      const status = pending.accepted?.status;
      const needsHash = status === GaslessRequestStatus.SUCCEEDED && !pending.raisesFloor && !pending.successHash;
      if (!status || !isGaslessRequestTerminal(status) || needsHash) {
        try {
          const terminal = await waitForGaslessRequest(config, {
            chainId: pending.chainId,
            requestId: pending.requestId,
            service: pending.service,
            until: "terminal",
            timeoutMs: needsHash ? 0 : budgetEndsAt - Date.now(),
            ...(needsHash ? { transport: "poll" as const } : {}),
          });
          recordGaslessTerminal(config, pending.chainId, terminal);
        } catch {
          // A failed read leaves the last observed outcome unchanged.
        }
      }
    }
    if (pending.accepted && isGaslessRequestTerminal(pending.accepted.status)) {
      if (pending.accepted.status === GaslessRequestStatus.SUCCEEDED && !pending.raisesFloor) {
        // Keep the strongest observation while blocked. A different node can
        // report a lower nonce on the next attempt to reconcile this success.
        if (pending.observedNonce === undefined || consumed > pending.observedNonce) pending.observedNonce = consumed;
        const { successHash } = pending;
        // A node may prune a successful transaction or its historical state.
        // Once the full recovery window passes, try the receipt once, then
        // require the same independent block proof as for a hashless success.
        const receiptBudget = Math.min(budgetEndsAt, pending.recoveryEndsAtMs);
        const receiptNonce = successHash
          ? await readPinnedNonce(
              await waitForReceiptOnRpc(config, pending.chainId, successHash, receiptBudget),
              readConsumedNonce,
            )
          : undefined;
        const observed = receiptNonce ?? (await readNonceAfterExpiry(config, pending, readConsumedNonce));
        // A receipt can predate our latest nonce read. A post-expiry head must not go backwards.
        if (observed !== undefined && (receiptNonce !== undefined || observed >= pending.observedNonce)) {
          const spent = observed > pending.observedNonce ? observed : pending.observedNonce;
          clearObserved(spent);
          return spent;
        }
        throw new SymmError(
          "api",
          "GASLESS_NONCE_STREAM_BUSY",
          `Gasless: request ${pending.requestId} succeeded. Wait for its transaction hash and receipt or an updated nonce before signing another action.`,
        );
      }
      clearObserved();
      return await readFloored();
    }

    if (Date.now() >= budgetEndsAt) break;
    await sleep(GASLESS_NONCE_STREAM_POLL_MS);
    const latest = await readFloored();
    if (latest >= pending.signedNonce) {
      clearObserved(latest);
      return latest;
    }
  }

  throw new SymmError(
    "api",
    "GASLESS_NONCE_STREAM_BUSY",
    `Gasless: nonce ${pending.signedNonce} was signed on this stream${pending.requestId ? ` for request ${pending.requestId}` : " for a submit that returned no trackable request id"} and has not landed yet. Signing now would collide with it — wait for that request to finish, or for its deadline to pass, before retrying.`,
  );
}

/** A successful operation always consumes a positive nonce. Missing pinned state proves nothing. */
async function readPinnedNonce(
  block: NonceReadBlock | undefined,
  readConsumedNonce: (block: NonceReadBlock) => Promise<bigint>,
): Promise<bigint | undefined> {
  if (!block) return;
  try {
    const nonce = await readConsumedNonce(block);
    return typeof nonce === "bigint" && nonce > 0n ? nonce : undefined;
  } catch {
    return undefined;
  }
}

/** Require a nonce from the same mined block that proves every signature has expired. */
async function readNonceAfterExpiry(
  config: Config,
  pending: { chainId: number; recoveryEndsAtMs: number },
  readConsumedNonce: (block: NonceReadBlock) => Promise<bigint>,
): Promise<bigint | undefined> {
  try {
    const client = config.getClient({ chainId: pending.chainId });
    const { timestamp, number } = await client.getBlock({ blockTag: "latest" });
    // Even multiple shorter retries may all postdate a reload. They cannot establish
    // the original signature's deadline, so require the full SDK recovery window.
    if (typeof timestamp !== "bigint" || timestamp * 1000n <= BigInt(pending.recoveryEndsAtMs)) return;
    if (typeof number !== "bigint" || number < 0n) return;
    return await readPinnedNonce({ client, blockNumber: number }, readConsumedNonce);
  } catch {
    // Unavailable block or pinned state: keep the original guard for the next attempt.
    return undefined;
  }
}
