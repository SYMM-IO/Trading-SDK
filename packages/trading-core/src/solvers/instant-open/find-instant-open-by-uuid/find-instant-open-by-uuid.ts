import { getAddress, isAddress, isHex, type Address } from "viem";
import type { Config } from "../../../core/config";
import { SymmError } from "../../../shared/errors/symm-error";
import type { ChainIdParameter, Compute } from "../../../shared/types/properties";
import { getVirtualAccount } from "../../../symmio-contracts/account-layer/actions/get-virtual-account";
import { querySubgraph } from "../../../symmio-subgraph/query-subgraph";
import type { InstantOpenSendQuotesQuery } from "../../../symmio-subgraph/types/generated/events/graphql";
import { assertSolverKind } from "../../assert-solver-kind";
import { getInstantOpens } from "../get-instant-opens";
import { buildQuoteMetadata } from "../shared/calldata";
import { InstantOpenSendQuotesDocument } from "./query-document";
import type { InstantOpenLookup, InstantOpenLookupOpened } from "./types";

/** How many matching `SendQuote` rows to read, oldest first; only rows owned by `partyA` count. */
const SEND_QUOTE_MATCH_LIMIT = 20;
/** Default time each source gets to answer before it counts as failed. */
const DEFAULT_TIMEOUT_MS = 10_000;
/** Largest delay `setTimeout` honours; above it timers fire at once. */
const MAX_TIMEOUT_MS = 2_147_483_647;

/** Parameters for {@link findInstantOpenByUuid}. */
export type FindInstantOpenByUuidParameters = Compute<
  ChainIdParameter & {
    /**
     * Solver the open was sent to. Only `"enigma"` records a uuid; omitted, the
     * chain's default solver is used and must be an Enigma solver.
     */
    solverId?: "enigma";
    /** Sub-account the open was sent for (the open's `subAccountAddress`). */
    partyA: Address;
    /**
     * The exact `uuid` the open was prepared with. Pass your own fresh
     * `crypto.randomUUID()` to `prepareInstantOpen` / `instantOpen` and keep it:
     * the SDK does not return the one it generates when you omit it.
     */
    uuid: string;
    /** Optional `App-Name` header for the solver's pending-open list. */
    appName?: string;
    /**
     * How long each source (solver list, events subgraph, virtual-account reads)
     * may take before it counts as failed. @default 10_000
     */
    timeoutMs?: number;
  }
>;

/** Return type of {@link findInstantOpenByUuid}. */
export type FindInstantOpenByUuidReturnType = InstantOpenLookup;

type SendQuoteRow = InstantOpenSendQuotesQuery["sendQuotes"][number];

/**
 * Find out what happened to an instant open when its submit reply was lost
 * (timeout, dropped connection): look it up by the uuid it was prepared with.
 *
 * Reads two sources at the same time:
 * - the solver's pending-open list for `partyA` (`getInstantOpens`) → `"pending"`;
 * - the events subgraph's `SendQuote` events whose `data` equals
 *   `buildQuoteMetadata(uuid)` → `"opened"`. A row counts only when its quote
 *   belongs to `partyA` (the sub-account itself or one of its virtual
 *   accounts), so a reused or copied uuid on another account is ignored.
 *
 * Either source finding the open is enough (`"opened"` wins over `"pending"`).
 * `"notFound"` is returned only when **both** sources answered, and carries the
 * subgraph's indexed time so the caller can tell "not yet indexed" from "never
 * landed". If a source fails or times out and the other finds nothing, the
 * failure is thrown: an unknown outcome is never reported as `"notFound"`.
 *
 * Never send a new open because of a lost reply; poll this until it is found
 * or `indexedThrough` passes the open's deadline.
 *
 * @param config - The SDK config.
 * @param parameters - Chain id, solver, sub-account, the open's uuid and a per-source timeout.
 * @returns Where the open is: pending, opened, or not found up to a time.
 * @throws {SymmError} `INVALID_INSTANT_OPEN_UUID` for a blank uuid; `INVALID_TIMEOUT` for a non-positive timeout.
 * @throws {SymmError} `UNSUPPORTED_BY_SOLVER` when the solver is not an Enigma solver.
 * @throws {SymmError} `UNCONFIGURED_SUBGRAPH` when the chain has no events subgraph and the solver did not find the open.
 * @throws {SymmError} `INSTANT_OPEN_LOOKUP_TIMEOUT` when a source did not answer in time and the other did not find the open.
 * @throws {SymmError} `INSTANT_OPEN_LOOKUP_UNRESOLVED` when the solver lists the open without a usable temporary id, or a full page of `SendQuote` events with this uuid all belong to other accounts.
 * @throws {SymmApiError | SymmError} when a source fails and the other did not find the open.
 *
 * @example
 * ```ts
 * const uuid = crypto.randomUUID();
 * try {
 *   await instantOpen(config, { ...params, uuid });
 * } catch (error) {
 *   // Reply lost? Ask before telling the trader anything.
 *   const found = await findInstantOpenByUuid(config, { partyA: params.subAccountAddress, uuid });
 *   if (found.status !== "notFound") {
 *     // accepted: continue as a placed order
 *   }
 * }
 * ```
 */
export async function findInstantOpenByUuid(
  config: Config,
  parameters: FindInstantOpenByUuidParameters,
): Promise<FindInstantOpenByUuidReturnType> {
  const { chainId, solverId, partyA, uuid, appName, timeoutMs = DEFAULT_TIMEOUT_MS } = parameters;
  if (uuid.trim() === "") {
    // The solver reports a missing uuid as "", so a blank uuid would match untagged rows.
    throw new SymmError("validation", "INVALID_INSTANT_OPEN_UUID", "findInstantOpenByUuid: uuid must not be blank.");
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new SymmError(
      "validation",
      "INVALID_TIMEOUT",
      `findInstantOpenByUuid: timeoutMs must be a positive number up to ${MAX_TIMEOUT_MS}.`,
    );
  }
  const solver = config.getSolver({ chainId, solverId });
  assertSolverKind(solver, "enigma", "findInstantOpenByUuid");

  const [pending, events] = await Promise.allSettled([
    withTimeout(getInstantOpens(config, { chainId, solverId: "enigma", partyA, appName }), timeoutMs, "the solver"),
    withTimeout(
      querySubgraph(config, {
        chainId,
        subgraph: "events",
        document: InstantOpenSendQuotesDocument,
        variables: { data: buildQuoteMetadata(uuid), first: SEND_QUOTE_MATCH_LIMIT },
      }),
      timeoutMs,
      "the events subgraph",
    ),
  ]);

  // Pending: the list is already scoped to partyA, so match on the uuid alone.
  const record = pending.status === "fulfilled" ? pending.value.find((item) => item.uuid === uuid) : undefined;
  const pendingResult =
    record && Number.isSafeInteger(record.tempQuoteId) && record.tempQuoteId !== 0
      ? ({ status: "pending", tempQuoteId: record.tempQuoteId } as const)
      : undefined;

  let ownershipError: unknown;
  let truncated = false;
  if (events.status === "fulfilled") {
    const rows = events.value.sendQuotes ?? [];
    if (rows.length > 0) {
      try {
        const opened = await findOwnedSendQuote(config, { chainId, partyA, rows, timeoutMs });
        if (opened) return opened;
        // A full page of rows owned by other accounts may hide this account's row.
        truncated = rows.length >= SEND_QUOTE_MATCH_LIMIT;
      } catch (err) {
        ownershipError = err;
      }
    }
  }

  if (pendingResult) return pendingResult;
  if (record) {
    throw new SymmError(
      "api",
      "INSTANT_OPEN_LOOKUP_UNRESOLVED",
      `findInstantOpenByUuid: the solver lists this open without a usable temporary id (${String(record.tempQuoteId)}); its outcome is still unknown.`,
    );
  }
  if (pending.status === "rejected") throw pending.reason;
  if (events.status === "rejected") throw events.reason;
  if (ownershipError !== undefined) throw ownershipError;
  if (truncated) {
    throw new SymmError(
      "api",
      "INSTANT_OPEN_LOOKUP_UNRESOLVED",
      `findInstantOpenByUuid: the first ${SEND_QUOTE_MATCH_LIMIT} SendQuote events with this uuid belong to other accounts; its outcome is still unknown.`,
    );
  }

  const indexedThrough = events.value._meta?.block.timestamp;
  if (indexedThrough == null) {
    throw new SymmError(
      "api",
      "SUBGRAPH_QUERY_FAILED",
      "findInstantOpenByUuid: the events subgraph did not report how far it has indexed.",
    );
  }
  return { status: "notFound", indexedThrough: BigInt(indexedThrough) };
}

/**
 * The oldest row whose quote belongs to `partyA`: the sub-account itself (no
 * virtual-account isolation) or a virtual account whose parent is `partyA`.
 * The parent is read per address with `getVirtualAccount`, which keeps
 * `parentAccount` after the virtual account is deleted (its position fully
 * closed), so an open that has since closed still counts.
 */
async function findOwnedSendQuote(
  config: Config,
  parameters: { chainId: number | undefined; partyA: Address; rows: readonly SendQuoteRow[]; timeoutMs: number },
): Promise<InstantOpenLookupOpened | undefined> {
  const { chainId, partyA, rows, timeoutMs } = parameters;
  const subAccount = partyA.toLowerCase();
  const others = [...new Set(rows.map((row) => row.partyA.toLowerCase()).filter((address) => address !== subAccount))];
  const owned = new Set([subAccount]);
  await Promise.all(
    others.map(async (address) => {
      if (!isAddress(address, { strict: false })) return;
      const account = await withTimeout(
        getVirtualAccount(config, { chainId, account: address }),
        timeoutMs,
        "the virtual-account read",
      );
      if (account.parentAccount.toLowerCase() === subAccount) owned.add(address);
    }),
  );
  const row = rows.find((candidate) => owned.has(candidate.partyA.toLowerCase()));
  return row ? toOpened(row) : undefined;
}

// "opened" = position opened: an Enigma instant open sends, locks and opens in
// one atomic batch (source: SYMMIO KB `flow:perps-core/instant-open`, reviewed).
function toOpened(row: SendQuoteRow): InstantOpenLookupOpened {
  if (!isHex(row.transactionHash) || !isAddress(row.partyA, { strict: false })) {
    throw new SymmError(
      "api",
      "SUBGRAPH_QUERY_FAILED",
      `findInstantOpenByUuid: the events subgraph returned a malformed SendQuote row (quote ${row.quoteId}).`,
    );
  }
  return {
    status: "opened",
    quoteId: BigInt(row.quoteId),
    virtualAccount: getAddress(row.partyA),
    transactionHash: row.transactionHash,
    blockTimestamp: BigInt(row.blockTimestamp),
  };
}

/** Reject with `INSTANT_OPEN_LOOKUP_TIMEOUT` when `promise` takes longer than `ms`. */
async function withTimeout<T>(promise: Promise<T>, ms: number, source: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new SymmError(
            "api",
            "INSTANT_OPEN_LOOKUP_TIMEOUT",
            `findInstantOpenByUuid: ${source} did not answer within ${ms} ms.`,
          ),
        ),
      ms,
    );
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
