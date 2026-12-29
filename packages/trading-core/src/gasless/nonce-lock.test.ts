import { afterEach, describe, expect, it, vi } from "vitest";
import { SymmioSupportedChainId } from "../core/chains";
import { SymmApiError, SymmError } from "../shared/errors/symm-error";
import { GASLESS_SIGNATURE_LIFETIME_SECONDS } from "./constants";
import { GaslessRequestStatus, type GaslessSubmitReceipt } from "./types";

const waitForGaslessRequest = vi.hoisted(() => vi.fn());

vi.mock("./wait-for-gasless-request/wait-for-gasless-request", () => ({ waitForGaslessRequest }));

import {
  blocksGaslessNonceStream,
  clearGaslessPendingNonce,
  gaslessInstantNonceStreamKey,
  gaslessWalletNonceStreamKey,
  getGaslessPendingAcceptance,
  readGaslessStreamNonce,
  submitOnGaslessNonceStream,
  submitOnGaslessNonceStreams,
  withGaslessNonceLock,
  withGaslessNonceLocks,
} from "./nonce-lock";
import { recordGaslessTerminal } from "./pending-nonces";
import { GASLESS_TEST_CHAIN, gaslessTestConfig, gaslessWriteTestConfig } from "./test/config";
import { operationRequestFixture } from "./test/records";
import { requireGaslessRequestId } from "./to-gasless-submit-receipt";
import { GASLESS_SUBMIT_UNCONFIRMED_CODE, type GaslessUnconfirmedSubmit } from "./unconfirmed-submit";

const ACCOUNT = "0x3333333333333333333333333333333333333333";
const OTHER_ACCOUNT = "0x4444444444444444444444444444444444444444";
const OWNER = "0x1111111111111111111111111111111111111111";
const OTHER_OWNER = "0x2222222222222222222222222222222222222222";
const STREAM = gaslessInstantNonceStreamKey(GASLESS_TEST_CHAIN, ACCOUNT);

/** A promise the test settles by hand, to hold a task inside the lock. */
function deferred<value = void>() {
  let resolve!: (result: value) => void;
  const promise = new Promise<value>((onResolve) => {
    resolve = onResolve;
  });
  return { promise, resolve };
}

/** Let every pending continuation run, so a task that could start has started. */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** A deadline `seconds` from now, in the `bigint` seconds the signed header carries. */
function deadlineIn(seconds: number): bigint {
  return BigInt(Math.floor(Date.now() / 1000) + seconds);
}

/** The acceptance receipt a relay returns for `requestId`. */
function receiptFor(requestId: string, idempotencyKey = "sdk-key"): GaslessSubmitReceipt {
  return {
    requestId,
    status: GaslessRequestStatus.QUEUED,
    paidFee: null,
    remainingFeeAllowance: null,
    idempotencyKey,
    protocolInstance: null,
    owner: OWNER,
    walletIds: [0n],
  };
}

/** What a submit records on its streams. An SDK-generated key unless the test names a caller-owned one. */
function streamSubmit(options: { deadline: bigint; callerKey?: string }) {
  return {
    service: "operations" as const,
    chainId: GASLESS_TEST_CHAIN,
    deadline: options.deadline,
    idempotencyKey: options.callerKey ?? "sdk-key",
    callerOwnedKey: options.callerKey !== undefined,
  };
}

describe("gasless nonce stream keys", () => {
  it("keys InstantLayer nonces per chain and signer account, case-insensitively", () => {
    expect(gaslessInstantNonceStreamKey(GASLESS_TEST_CHAIN, ACCOUNT.toUpperCase())).toBe(STREAM);
    expect(gaslessInstantNonceStreamKey(SymmioSupportedChainId.BASE, ACCOUNT)).not.toBe(STREAM);
    expect(gaslessInstantNonceStreamKey(GASLESS_TEST_CHAIN, OTHER_ACCOUNT)).not.toBe(STREAM);
  });

  it("keys wallet 0 on the signer account alone, and positive ids on the wallet too", () => {
    /** Wallet 0 counts in `_legacyWalletOperationNonces[signerAccount]` — one stream across every owner. */
    expect(gaslessWalletNonceStreamKey(GASLESS_TEST_CHAIN, 0n, OWNER, ACCOUNT)).toBe(
      gaslessWalletNonceStreamKey(GASLESS_TEST_CHAIN, 0n, OTHER_OWNER, ACCOUNT),
    );
    /** A positive id counts in `walletNonces[wallet][signerAccount]`, so the owner selects the wallet. */
    expect(gaslessWalletNonceStreamKey(GASLESS_TEST_CHAIN, 1n, OWNER, ACCOUNT)).not.toBe(
      gaslessWalletNonceStreamKey(GASLESS_TEST_CHAIN, 1n, OTHER_OWNER, ACCOUNT),
    );
    expect(gaslessWalletNonceStreamKey(GASLESS_TEST_CHAIN, 1n, OWNER, ACCOUNT)).not.toBe(
      gaslessWalletNonceStreamKey(GASLESS_TEST_CHAIN, 2n, OWNER, ACCOUNT),
    );
    /** The InstantLayer stream is never the wallet stream, however the ids line up. */
    expect(gaslessWalletNonceStreamKey(GASLESS_TEST_CHAIN, 0n, OWNER, ACCOUNT)).not.toBe(STREAM);
  });
});

describe("withGaslessNonceLock", () => {
  it("runs one stream's tasks one at a time, in submission order", async () => {
    const { config } = gaslessTestConfig();
    const first = deferred<string>();
    const started: string[] = [];

    const a = withGaslessNonceLock(config, STREAM, () => {
      started.push("a");
      return first.promise;
    });
    const b = withGaslessNonceLock(config, STREAM, async () => {
      started.push("b");
      return "b";
    });
    const c = withGaslessNonceLock(config, STREAM, async () => {
      started.push("c");
      return "c";
    });

    await flush();
    /** `b` and `c` would read the nonce `a` is about to consume — neither may start while `a` holds the lock. */
    expect(started).toEqual(["a"]);

    first.resolve("a");
    await expect(Promise.all([a, b, c])).resolves.toEqual(["a", "b", "c"]);
    expect(started).toEqual(["a", "b", "c"]);
  });

  it("does not let a failed task block the next one", async () => {
    const { config } = gaslessTestConfig();
    const rejection = new Error("relay rejected");
    const thrown = new Error("signature refused");

    const rejected = withGaslessNonceLock(config, STREAM, () => Promise.reject(rejection));
    const threw = withGaslessNonceLock(config, STREAM, () => {
      throw thrown;
    });
    const next = withGaslessNonceLock(config, STREAM, async () => "next");

    /** Each caller still sees its own outcome. */
    await expect(rejected).rejects.toBe(rejection);
    await expect(threw).rejects.toBe(thrown);
    await expect(next).resolves.toBe("next");
  });

  it("keeps different streams and configs independent", async () => {
    const { config } = gaslessTestConfig();
    const { config: otherConfig } = gaslessTestConfig();
    const blocker = deferred();
    const started: string[] = [];

    const blocked = withGaslessNonceLock(config, STREAM, () => blocker.promise);
    const independent = [
      withGaslessNonceLock(config, gaslessInstantNonceStreamKey(GASLESS_TEST_CHAIN, OTHER_ACCOUNT), async () => {
        started.push("other account");
      }),
      withGaslessNonceLock(config, gaslessInstantNonceStreamKey(SymmioSupportedChainId.BASE, ACCOUNT), async () => {
        started.push("other chain");
      }),
      withGaslessNonceLock(config, gaslessWalletNonceStreamKey(GASLESS_TEST_CHAIN, 0n, OWNER, ACCOUNT), async () => {
        started.push("wallet stream");
      }),
      withGaslessNonceLock(otherConfig, STREAM, async () => {
        started.push("other config");
      }),
    ];

    await flush();
    /** None of these shares the held `(config, stream)` key, so none waits on it. */
    expect([...started].sort()).toEqual(["other account", "other chain", "other config", "wallet stream"]);

    blocker.resolve();
    await Promise.all([blocked, ...independent]);
  });

  it("queues behind a still-running task even after an earlier task has cleaned up", async () => {
    const { config } = gaslessTestConfig();
    const first = deferred();
    const second = deferred();
    const started: string[] = [];

    const a = withGaslessNonceLock(config, STREAM, () => {
      started.push("a");
      return first.promise;
    });
    const b = withGaslessNonceLock(config, STREAM, () => {
      started.push("b");
      return second.promise;
    });

    first.resolve();
    await a;
    await flush();
    expect(started).toEqual(["a", "b"]);

    /**
     * `a` has settled and run its cleanup while `b` still holds the lock. The
     * cleanup must not drop `b`'s queue entry, or `c` would run beside `b` and
     * sign the same nonce.
     */
    const c = withGaslessNonceLock(config, STREAM, async () => {
      started.push("c");
    });
    await flush();
    expect(started).toEqual(["a", "b"]);

    second.resolve();
    await Promise.all([b, c]);
    expect(started).toEqual(["a", "b", "c"]);
  });
});

describe("withGaslessNonceLocks", () => {
  const WALLET_STREAM = gaslessWalletNonceStreamKey(GASLESS_TEST_CHAIN, 2n, OWNER, ACCOUNT);

  it("holds every listed stream for the whole task", async () => {
    const { config } = gaslessTestConfig();
    const blocker = deferred();
    const started: string[] = [];

    const batch = withGaslessNonceLocks(config, [WALLET_STREAM, STREAM], async () => {
      started.push("batch");
      await blocker.promise;
    });
    const instant = withGaslessNonceLock(config, STREAM, async () => {
      started.push("instant");
    });
    const wallet = withGaslessNonceLock(config, WALLET_STREAM, async () => {
      started.push("wallet");
    });
    const unrelated = withGaslessNonceLock(
      config,
      gaslessInstantNonceStreamKey(GASLESS_TEST_CHAIN, OTHER_ACCOUNT),
      async () => {
        started.push("unrelated");
      },
    );

    await flush();
    /** The batch signs on both streams, so neither single-stream relay may read a nonce it is about to consume. */
    expect([...started].sort()).toEqual(["batch", "unrelated"]);

    blocker.resolve();
    await Promise.all([batch, instant, wallet, unrelated]);
    expect(started.slice(2).sort()).toEqual(["instant", "wallet"]);
  });

  it("cannot deadlock two batches that list shared streams in opposite orders", async () => {
    const { config } = gaslessTestConfig();
    const blocker = deferred();
    const started: string[] = [];

    const first = withGaslessNonceLocks(config, [STREAM, WALLET_STREAM], async () => {
      started.push("first");
      await blocker.promise;
    });
    /**
     * Taken one stream at a time in the listed order, this batch could hold the
     * wallet stream while the first held the InstantLayer one, each waiting on
     * the other forever. Joining every queue at once, it only waits on the
     * batch queued before it.
     */
    const second = withGaslessNonceLocks(config, [WALLET_STREAM, STREAM], async () => {
      started.push("second");
    });

    await flush();
    expect(started).toEqual(["first"]);

    blocker.resolve();
    await Promise.all([first, second]);
    expect(started).toEqual(["first", "second"]);
  });

  it("takes a stream listed twice only once", async () => {
    const { config } = gaslessTestConfig();
    await expect(withGaslessNonceLocks(config, [STREAM, STREAM], async () => "ran")).resolves.toBe("ran");
  });
});

describe("gasless pending-nonce guard", () => {
  afterEach(() => {
    vi.useRealTimers();
    waitForGaslessRequest.mockReset();
  });

  /** Record a 202 on the stream, as a relay would after submitting. */
  async function submitAccepted(
    config: Parameters<typeof submitOnGaslessNonceStream>[0],
    options: { signedNonce: bigint; deadline: bigint; requestId?: string; callerKey?: string },
  ) {
    await submitOnGaslessNonceStream(
      config,
      STREAM,
      { signedNonce: options.signedNonce, ...streamSubmit(options) },
      async () => receiptFor(options.requestId ?? "req-1", options.callerKey),
      () => true,
    );
  }

  /** Record a submit whose outcome is unknown, as a relay would after an ambiguous failure. */
  async function submitUnconfirmed(
    config: Parameters<typeof submitOnGaslessNonceStream>[0],
    options: { signedNonce: bigint; deadline: bigint; callerKey?: string },
  ) {
    const rejection = new Error("socket hang up");
    await expect(
      submitOnGaslessNonceStream(
        config,
        STREAM,
        { signedNonce: options.signedNonce, ...streamSubmit(options) },
        () => Promise.reject(rejection),
        () => true,
      ),
    ).rejects.toBe(rejection);
  }

  it("reads the nonce straight through when nothing is pending", async () => {
    const { config } = gaslessTestConfig();
    await expect(readGaslessStreamNonce(config, STREAM, async () => 5n)).resolves.toBe(5n);
    expect(waitForGaslessRequest).not.toHaveBeenCalled();
  });

  it("waits for a pending request to finish, then re-reads the consumed nonce", async () => {
    const { config } = gaslessTestConfig();
    await submitAccepted(config, { signedNonce: 6n, deadline: deadlineIn(600) });
    waitForGaslessRequest.mockResolvedValue(operationRequestFixture({ status: GaslessRequestStatus.SUCCEEDED }));

    const reads = [5n, 6n];
    const nonce = await readGaslessStreamNonce(config, STREAM, async () => reads.shift() ?? 6n);

    expect(nonce).toBe(6n);
    expect(waitForGaslessRequest).toHaveBeenCalledWith(
      config,
      expect.objectContaining({ requestId: "req-1", service: "operations", until: "terminal" }),
    );
  });

  it("signs past a succeeded request while the RPC still reports the older nonce", async () => {
    const { config } = gaslessTestConfig();
    await submitAccepted(config, { signedNonce: 6n, deadline: deadlineIn(600) });
    waitForGaslessRequest.mockResolvedValue(operationRequestFixture({ status: GaslessRequestStatus.SUCCEEDED }));

    /** The relayer's node saw nonce 6 mine; this RPC has not caught up yet. */
    const reads = [5n, 5n, 6n];
    await expect(readGaslessStreamNonce(config, STREAM, async () => reads.shift() ?? 6n)).resolves.toBe(6n);
  });

  it("keeps a succeeded nonce as the stream's floor after a later submit records nothing", async () => {
    const { config } = gaslessTestConfig();
    await submitAccepted(config, { signedNonce: 6n, deadline: deadlineIn(600) });
    waitForGaslessRequest.mockResolvedValue(operationRequestFixture({ status: GaslessRequestStatus.SUCCEEDED }));
    await expect(readGaslessStreamNonce(config, STREAM, async () => 5n)).resolves.toBe(6n);

    /** The next relay signs 7 and is refused outright, so nothing is pending any more. */
    const rejection = new Error("422 schema");
    await expect(
      submitOnGaslessNonceStream(
        config,
        STREAM,
        { signedNonce: 7n, ...streamSubmit({ deadline: deadlineIn(600) }) },
        () => Promise.reject(rejection),
        () => false,
      ),
    ).rejects.toBe(rejection);

    /** The RPC still trails the relayer, but nonce 6 stays spent. */
    await expect(readGaslessStreamNonce(config, STREAM, async () => 5n)).resolves.toBe(6n);
    expect(waitForGaslessRequest).toHaveBeenCalledTimes(1);
  });

  it("keeps a succeeded nonce as the stream's floor when a later request fails", async () => {
    const { config } = gaslessTestConfig();
    await submitAccepted(config, { signedNonce: 6n, deadline: deadlineIn(600), requestId: "req-1" });
    waitForGaslessRequest.mockResolvedValueOnce(operationRequestFixture({ status: GaslessRequestStatus.SUCCEEDED }));
    await expect(readGaslessStreamNonce(config, STREAM, async () => 5n)).resolves.toBe(6n);

    await submitAccepted(config, { signedNonce: 7n, deadline: deadlineIn(600), requestId: "req-2" });
    waitForGaslessRequest.mockResolvedValueOnce(
      operationRequestFixture({ requestId: "req-2", status: GaslessRequestStatus.REJECTED }),
    );

    /** Request 2 consumed nothing, so 7 is free again — and 6 is still spent. */
    await expect(readGaslessStreamNonce(config, STREAM, async () => 5n)).resolves.toBe(6n);
    expect(waitForGaslessRequest).toHaveBeenLastCalledWith(config, expect.objectContaining({ requestId: "req-2" }));
  });

  it.each([GaslessRequestStatus.REJECTED, GaslessRequestStatus.REVERTED, GaslessRequestStatus.FAILED])(
    "clears the stream after a %s terminal, so the next relay signs the same nonce again",
    async (status) => {
      const { config } = gaslessTestConfig();
      await submitAccepted(config, { signedNonce: 6n, deadline: deadlineIn(600) });
      waitForGaslessRequest.mockResolvedValue(operationRequestFixture({ status }));

      /** No receipt says nonce 6 was consumed, and the RPC still reads 5. */
      await expect(readGaslessStreamNonce(config, STREAM, async () => 5n)).resolves.toBe(5n);
      await expect(readGaslessStreamNonce(config, STREAM, async () => 5n)).resolves.toBe(5n);
      expect(waitForGaslessRequest).toHaveBeenCalledTimes(1);
    },
  );

  it("does not wait when the pending nonce is already consumed on-chain", async () => {
    const { config } = gaslessTestConfig();
    await submitAccepted(config, { signedNonce: 6n, deadline: deadlineIn(600) });

    await expect(readGaslessStreamNonce(config, STREAM, async () => 6n)).resolves.toBe(6n);
    expect(waitForGaslessRequest).not.toHaveBeenCalled();
  });

  it("keeps an observed SDK-keyed success as a floor when the next RPC already sees its nonce", async () => {
    const { config } = gaslessTestConfig();
    await submitAccepted(config, { signedNonce: 6n, deadline: deadlineIn(600) });
    recordGaslessTerminal(
      config,
      GASLESS_TEST_CHAIN,
      operationRequestFixture({ status: GaslessRequestStatus.SUCCEEDED }),
    );

    await expect(readGaslessStreamNonce(config, STREAM, async () => 6n)).resolves.toBe(6n);
    // The next prompt was cancelled and a different node is behind.
    await expect(readGaslessStreamNonce(config, STREAM, async () => 5n)).resolves.toBe(6n);
  });

  it("prevents a late sibling of a failed batch read from clearing the next accepted signature", async () => {
    const { config } = gaslessTestConfig();
    await submitAccepted(config, { signedNonce: 6n, deadline: deadlineIn(600) });
    const slowRead = deferred<ReturnType<typeof operationRequestFixture>>();
    waitForGaslessRequest.mockReturnValueOnce(slowRead.promise);
    const abandoned = readGaslessStreamNonce(config, STREAM, async () => 5n);
    await flush();
    expect(waitForGaslessRequest).toHaveBeenCalledOnce();

    // A parallel RPC rejected and released the lock while the first status read was in flight.
    recordGaslessTerminal(
      config,
      GASLESS_TEST_CHAIN,
      operationRequestFixture({ status: GaslessRequestStatus.SUCCEEDED }),
    );
    await readGaslessStreamNonce(config, STREAM, async () => 6n);
    await submitAccepted(config, { signedNonce: 7n, deadline: deadlineIn(600), requestId: "req-2", callerKey: "new" });
    slowRead.resolve(operationRequestFixture({ status: GaslessRequestStatus.SUCCEEDED }));
    await abandoned;
    expect(getGaslessPendingAcceptance(config, [STREAM], "new")?.requestId).toBe("req-2");
  });

  it("frees the stream once the signed deadline has passed", async () => {
    const { config } = gaslessTestConfig();
    await submitAccepted(config, { signedNonce: 6n, deadline: deadlineIn(-1) });

    /** An expired signature can never land, so its nonce is available again. */
    await expect(readGaslessStreamNonce(config, STREAM, async () => 5n)).resolves.toBe(5n);
    expect(waitForGaslessRequest).not.toHaveBeenCalled();
  });

  it("records nothing when a submit fails definitively", async () => {
    const { config } = gaslessTestConfig();
    const rejection = new Error("422 schema");

    await expect(
      submitOnGaslessNonceStream(
        config,
        STREAM,
        { signedNonce: 6n, ...streamSubmit({ deadline: deadlineIn(600) }) },
        () => Promise.reject(rejection),
        () => false,
      ),
    ).rejects.toBe(rejection);

    await expect(readGaslessStreamNonce(config, STREAM, async () => 5n)).resolves.toBe(5n);
    expect(waitForGaslessRequest).not.toHaveBeenCalled();
  });

  it("blocks the stream when a 202 carried no request id", async () => {
    vi.useFakeTimers();
    const { config } = gaslessTestConfig();

    await expect(
      submitOnGaslessNonceStream(
        config,
        STREAM,
        { signedNonce: 6n, ...streamSubmit({ deadline: deadlineIn(3) }) },
        /** The acceptance parse runs inside the submit: a 202 without an id throws from here. */
        async () => receiptFor(requireGaslessRequestId(undefined)),
        blocksGaslessNonceStream,
      ),
    ).rejects.toMatchObject({ code: "GASLESS_ACCEPTANCE_INVALID" });

    /** Acceptance is certain, so the signed nonce is more likely consumed, not less. */
    const pending = readGaslessStreamNonce(config, STREAM, async () => 5n);
    const assertion = expect(pending).rejects.toMatchObject({ code: "GASLESS_NONCE_STREAM_BUSY" });
    await vi.advanceTimersByTimeAsync(5_000);
    await assertion;
    expect(waitForGaslessRequest).not.toHaveBeenCalled();

    clearGaslessPendingNonce(config, STREAM);
  });

  it("records one request on every stream a batch signed on, each with its own nonce", async () => {
    const { config } = gaslessTestConfig();
    const walletStream = gaslessWalletNonceStreamKey(GASLESS_TEST_CHAIN, 2n, OWNER, ACCOUNT);
    await submitOnGaslessNonceStreams(
      config,
      [
        { key: STREAM, signedNonce: 7n },
        { key: walletStream, signedNonce: 3n },
      ],
      streamSubmit({ deadline: deadlineIn(600) }),
      async () => receiptFor("req-batch"),
      () => true,
    );
    waitForGaslessRequest.mockResolvedValue(operationRequestFixture({ status: GaslessRequestStatus.SUCCEEDED }));

    /** The InstantLayer stream already consumed its signed nonce, so it reads straight through. */
    await expect(readGaslessStreamNonce(config, STREAM, async () => 7n)).resolves.toBe(7n);
    expect(waitForGaslessRequest).not.toHaveBeenCalled();

    /** The wallet stream has not, so it waits for the batch's one request before re-reading. */
    const walletReads = [2n, 3n];
    await expect(readGaslessStreamNonce(config, walletStream, async () => walletReads.shift() ?? 3n)).resolves.toBe(3n);
    expect(waitForGaslessRequest).toHaveBeenCalledWith(config, expect.objectContaining({ requestId: "req-batch" }));
  });

  it("blocks every stream a batch signed on when its outcome is unknown", async () => {
    vi.useFakeTimers();
    const { config } = gaslessTestConfig();
    const walletStream = gaslessWalletNonceStreamKey(GASLESS_TEST_CHAIN, 2n, OWNER, ACCOUNT);
    const rejection = new Error("socket hang up");

    await expect(
      submitOnGaslessNonceStreams(
        config,
        [
          { key: STREAM, signedNonce: 7n },
          { key: walletStream, signedNonce: 3n },
        ],
        streamSubmit({ deadline: deadlineIn(3) }),
        () => Promise.reject(rejection),
        () => true,
      ),
    ).rejects.toBe(rejection);

    const pending = Promise.all([
      readGaslessStreamNonce(config, STREAM, async () => 6n),
      readGaslessStreamNonce(config, walletStream, async () => 2n),
    ]);
    const assertion = expect(pending).rejects.toMatchObject({ code: "GASLESS_NONCE_STREAM_BUSY" });
    await vi.advanceTimersByTimeAsync(5_000);
    await assertion;

    clearGaslessPendingNonce(config, STREAM);
    clearGaslessPendingNonce(config, walletStream);
  });

  it("throws GASLESS_NONCE_STREAM_BUSY when an unconfirmed submit never lands", async () => {
    vi.useFakeTimers();
    const { config } = gaslessTestConfig();
    const rejection = new Error("socket hang up");

    await expect(
      submitOnGaslessNonceStream(
        config,
        STREAM,
        { signedNonce: 6n, ...streamSubmit({ deadline: deadlineIn(3) }) },
        () => Promise.reject(rejection),
        () => true,
      ),
    ).rejects.toBe(rejection);

    const pending = readGaslessStreamNonce(config, STREAM, async () => 5n);
    const assertion = expect(pending).rejects.toMatchObject({ code: "GASLESS_NONCE_STREAM_BUSY" });
    await vi.advanceTimersByTimeAsync(5_000);
    await assertion;
    /** An outcome-unknown submit has no request id to watch, so the nonce itself is the only evidence. */
    expect(waitForGaslessRequest).not.toHaveBeenCalled();

    clearGaslessPendingNonce(config, STREAM);
    await expect(readGaslessStreamNonce(config, STREAM, async () => 5n)).resolves.toBe(5n);
  });

  it("lets a retry under the same caller-owned key read at once, with no wait and no GASLESS_NONCE_STREAM_BUSY", async () => {
    vi.useFakeTimers();
    const { config } = gaslessTestConfig();
    await submitUnconfirmed(config, { signedNonce: 6n, deadline: deadlineIn(600), callerKey: "action-1" });

    /** The service accepts the key at most once, so the retry signs nonce 6 again and lets it decide. */
    await expect(readGaslessStreamNonce(config, STREAM, async () => 5n, "action-1")).resolves.toBe(5n);
    expect(waitForGaslessRequest).not.toHaveBeenCalled();

    clearGaslessPendingNonce(config, STREAM);
  });

  it("keeps serializing a different action on the same stream behind an unconfirmed submit", async () => {
    vi.useFakeTimers();
    const { config } = gaslessTestConfig();
    await submitUnconfirmed(config, { signedNonce: 6n, deadline: deadlineIn(3), callerKey: "action-1" });

    const pending = readGaslessStreamNonce(config, STREAM, async () => 5n, "action-2");
    const assertion = expect(pending).rejects.toMatchObject({ code: "GASLESS_NONCE_STREAM_BUSY" });
    await vi.advanceTimersByTimeAsync(5_000);
    await assertion;

    clearGaslessPendingNonce(config, STREAM);
  });

  it("returns an accepted submit's receipt to a retry under the same caller-owned key only", async () => {
    const { config } = gaslessTestConfig();
    await submitAccepted(config, { signedNonce: 6n, deadline: deadlineIn(600), callerKey: "action-1" });

    expect(getGaslessPendingAcceptance(config, [STREAM], "action-1")).toMatchObject({
      requestId: "req-1",
      idempotencyKey: "action-1",
    });
    expect(getGaslessPendingAcceptance(config, [STREAM], "action-2")).toBeNull();
    expect(
      getGaslessPendingAcceptance(
        config,
        [gaslessInstantNonceStreamKey(GASLESS_TEST_CHAIN, OTHER_ACCOUNT)],
        "action-1",
      ),
    ).toBeNull();

    clearGaslessPendingNonce(config, STREAM);
  });

  it("returns nothing for a same-key submit whose outcome is unknown", async () => {
    const { config } = gaslessTestConfig();
    await submitUnconfirmed(config, { signedNonce: 6n, deadline: deadlineIn(600), callerKey: "action-1" });

    expect(getGaslessPendingAcceptance(config, [STREAM], "action-1")).toBeNull();

    clearGaslessPendingNonce(config, STREAM);
  });

  it("does not raise the floor when a caller-keyed request succeeds, since it may be an earlier request for another nonce", async () => {
    const { config } = gaslessTestConfig();
    /** The retry signed nonce 7, but the service answered with the earlier request under the key, which used 6. */
    await submitAccepted(config, { signedNonce: 7n, deadline: deadlineIn(600), callerKey: "action-1" });
    waitForGaslessRequest.mockResolvedValue(
      operationRequestFixture({ status: GaslessRequestStatus.SUCCEEDED, txHash: "0xabc" }),
    );

    /** The stream re-reads the chain instead of assuming 7 was consumed. */
    await expect(readGaslessStreamNonce(config, STREAM, async () => 6n)).resolves.toBe(6n);
    await expect(readGaslessStreamNonce(config, STREAM, async () => 6n)).resolves.toBe(6n);
  });

  it("still raises the floor for an SDK-keyed success, so a lagging RPC never re-signs a spent nonce", async () => {
    const { config } = gaslessTestConfig();
    await submitAccepted(config, { signedNonce: 6n, deadline: deadlineIn(600) });
    waitForGaslessRequest.mockResolvedValue(operationRequestFixture({ status: GaslessRequestStatus.SUCCEEDED }));

    /** A different action reads through the lagging RPC and still signs past nonce 6. */
    await expect(readGaslessStreamNonce(config, STREAM, async () => 5n, "action-2")).resolves.toBe(6n);
    await expect(readGaslessStreamNonce(config, STREAM, async () => 5n)).resolves.toBe(6n);
  });

  describe("after a caller-keyed success", () => {
    const SUCCESS_TX = `0x${"ab".repeat(32)}` as const;
    const receipt = { status: "success", blockNumber: 40n, transactionHash: SUCCESS_TX };

    it("keeps a consumed nonce after an abandoned write and a regressing RPC", async () => {
      const { config } = gaslessTestConfig();
      await submitAccepted(config, { signedNonce: 6n, deadline: deadlineIn(600), callerKey: "action-1" });
      recordGaslessTerminal(
        config,
        GASLESS_TEST_CHAIN,
        operationRequestFixture({ status: GaslessRequestStatus.SUCCEEDED }),
      );
      await expect(readGaslessStreamNonce(config, STREAM, async () => 6n)).resolves.toBe(6n);
      await expect(readGaslessStreamNonce(config, STREAM, async () => 5n)).resolves.toBe(6n);
    });

    it("requires a matching successful receipt and reads its block before releasing the guard", async () => {
      const { config, getTransactionReceipt } = gaslessTestConfig();
      await submitAccepted(config, { signedNonce: 7n, deadline: deadlineIn(600), callerKey: "action-1" });
      recordGaslessTerminal(
        config,
        GASLESS_TEST_CHAIN,
        operationRequestFixture({ status: GaslessRequestStatus.SUCCEEDED, txHash: SUCCESS_TX }),
      );
      getTransactionReceipt
        .mockResolvedValueOnce({ ...receipt, status: "reverted" })
        .mockResolvedValueOnce({ ...receipt, transactionHash: "0xabc" })
        .mockResolvedValueOnce({ ...receipt, blockNumber: undefined })
        .mockResolvedValue(receipt);
      const pinned = vi.fn().mockRejectedValueOnce(new Error("state unavailable")).mockResolvedValueOnce(6n);
      const next = () => readGaslessStreamNonce(config, STREAM, async (block) => (block ? pinned(block) : 5n));
      for (let attempt = 0; attempt < 4; attempt++) {
        await expect(next()).rejects.toMatchObject({ code: "GASLESS_NONCE_STREAM_BUSY" });
        expect(getGaslessPendingAcceptance(config, [STREAM], "action-1")?.status).toBe("succeeded");
      }
      await expect(next()).resolves.toBe(6n);
      expect(pinned).toHaveBeenCalledTimes(2);
      expect(pinned).toHaveBeenLastCalledWith({
        client: config.getClient({ chainId: GASLESS_TEST_CHAIN }),
        blockNumber: 40n,
      });
      await expect(next()).resolves.toBe(6n);
    });

    it("retains a higher observed nonce when the matching receipt predates it", async () => {
      const { config } = gaslessTestConfig();
      await submitAccepted(config, { signedNonce: 8n, deadline: deadlineIn(600), callerKey: "action-1" });
      recordGaslessTerminal(
        config,
        GASLESS_TEST_CHAIN,
        operationRequestFixture({ status: GaslessRequestStatus.SUCCEEDED, txHash: SUCCESS_TX }),
      );
      await expect(readGaslessStreamNonce(config, STREAM, async (block) => (block ? 6n : 7n))).resolves.toBe(7n);
      await expect(readGaslessStreamNonce(config, STREAM, async () => 6n)).resolves.toBe(7n);
    });

    it.each(["receipt", "state"])(
      "requires independent post-expiry proof when the successful transaction's %s is pruned",
      async (pruned) => {
        vi.useFakeTimers();
        const { config, getTransactionReceipt, getBlock } = gaslessWriteTestConfig();
        const boundary = deadlineIn(GASLESS_SIGNATURE_LIFETIME_SECONDS + 60);
        await submitAccepted(config, { signedNonce: 7n, deadline: deadlineIn(600), callerKey: "action-1" });
        recordGaslessTerminal(
          config,
          GASLESS_TEST_CHAIN,
          operationRequestFixture({ status: GaslessRequestStatus.SUCCEEDED, txHash: SUCCESS_TX }),
        );
        if (pruned === "receipt") getTransactionReceipt.mockRejectedValue(new Error("pruned"));
        getBlock
          .mockResolvedValueOnce({ number: 41n, timestamp: boundary })
          .mockResolvedValue({ number: 42n, timestamp: boundary + 1n });
        vi.advanceTimersByTime(1_300_000);
        const next = () =>
          readGaslessStreamNonce(config, STREAM, async (block) => {
            if (block?.blockNumber === receipt.blockNumber) throw new Error("pruned");
            return block?.blockNumber === 42n ? 6n : 5n;
          });
        await expect(next()).rejects.toMatchObject({ code: "GASLESS_NONCE_STREAM_BUSY" });
        await expect(next()).resolves.toBe(6n);
        await expect(next()).resolves.toBe(6n);
      },
    );

    it("settles a replay after reload only with a positive pinned nonce beyond the full recovery window", async () => {
      vi.useFakeTimers();
      const { config, getBlock } = gaslessWriteTestConfig();
      const boundary = deadlineIn(GASLESS_SIGNATURE_LIFETIME_SECONDS + 60);
      // The service accepted nonce 6 before the reload. Only the retry at 7 is in memory.
      await submitAccepted(config, { signedNonce: 7n, deadline: deadlineIn(10), callerKey: "action-1" });
      recordGaslessTerminal(
        config,
        GASLESS_TEST_CHAIN,
        operationRequestFixture({ status: GaslessRequestStatus.SUCCEEDED }),
      );
      getBlock
        .mockResolvedValueOnce({ number: 41n, timestamp: boundary })
        .mockResolvedValue({ number: 42n, timestamp: boundary + 1n });
      const pinned = vi.fn().mockResolvedValueOnce(0n).mockResolvedValueOnce(5n).mockResolvedValueOnce(6n);
      const next = (nonce: bigint) =>
        readGaslessStreamNonce(config, STREAM, async (block) => (block ? pinned(block) : nonce));
      await expect(next(6n)).rejects.toMatchObject({ code: "GASLESS_NONCE_STREAM_BUSY" });
      expect(pinned).not.toHaveBeenCalled();
      await expect(next(0n)).rejects.toMatchObject({ code: "GASLESS_NONCE_STREAM_BUSY" });
      // Even if latest now says 5, a pinned 5 would regress behind the earlier observed 6.
      await expect(next(5n)).rejects.toMatchObject({ code: "GASLESS_NONCE_STREAM_BUSY" });
      await expect(next(5n)).resolves.toBe(6n);
      await expect(next(5n)).resolves.toBe(6n);
    });

    it("does not mistake two short retries after reload for the complete signing history", async () => {
      vi.useFakeTimers();
      const { config, getBlock } = gaslessWriteTestConfig();
      const retryDeadline = deadlineIn(120);
      const boundary = deadlineIn(GASLESS_SIGNATURE_LIFETIME_SECONDS + 60);
      // The service still holds an older attempt at 7, with a longer deadline than either local retry.
      await submitUnconfirmed(config, { signedNonce: 6n, deadline: retryDeadline, callerKey: "action-1" });
      await submitAccepted(config, { signedNonce: 7n, deadline: retryDeadline, callerKey: "action-1" });
      recordGaslessTerminal(
        config,
        GASLESS_TEST_CHAIN,
        operationRequestFixture({ status: GaslessRequestStatus.SUCCEEDED }),
      );
      getBlock
        .mockResolvedValueOnce({ number: 10n, timestamp: retryDeadline + 1n })
        .mockResolvedValueOnce({ number: 11n, timestamp: boundary + 1n });
      const next = () =>
        readGaslessStreamNonce(config, STREAM, async (block) => (block?.blockNumber === 11n ? 7n : 6n), "action-2");
      await expect(next()).rejects.toMatchObject({ code: "GASLESS_NONCE_STREAM_BUSY" });
      await expect(next()).resolves.toBe(7n);
    });

    it("keeps every attempt protected until both the block and its nonce can be verified", async () => {
      vi.useFakeTimers();
      const { config, getBlock } = gaslessWriteTestConfig();
      const deadline = deadlineIn(GASLESS_SIGNATURE_LIFETIME_SECONDS + 60);
      await submitUnconfirmed(config, { signedNonce: 6n, deadline, callerKey: "action-1" });
      await submitUnconfirmed(config, { signedNonce: 8n, deadline: deadlineIn(90), callerKey: "action-1" });
      await submitAccepted(config, { signedNonce: 7n, deadline: deadlineIn(60), callerKey: "action-1" });
      waitForGaslessRequest.mockResolvedValue(operationRequestFixture({ status: GaslessRequestStatus.SUCCEEDED }));

      const pinned = vi
        .fn()
        .mockRejectedValueOnce(new Error("state unavailable"))
        .mockResolvedValueOnce("7")
        .mockResolvedValueOnce(6n)
        .mockResolvedValueOnce(8n);
      const next = () =>
        readGaslessStreamNonce(config, STREAM, async (block) => (block ? pinned(block) : 7n), "action-2");
      getBlock
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValueOnce({ timestamp: deadline + 1n })
        .mockResolvedValueOnce({ number: 42n })
        .mockResolvedValueOnce({ number: 42n, timestamp: deadline })
        .mockResolvedValue({ number: 43n, timestamp: deadline + 1n });

      for (let attempt = 0; attempt < 4; attempt++) {
        await expect(next()).rejects.toMatchObject({ code: "GASLESS_NONCE_STREAM_BUSY" });
      }
      expect(pinned).not.toHaveBeenCalled();
      for (let attempt = 0; attempt < 3; attempt++) {
        await expect(next()).rejects.toMatchObject({ code: "GASLESS_NONCE_STREAM_BUSY" });
      }
      expect(getGaslessPendingAcceptance(config, [STREAM], "action-1")?.status).toBe("succeeded");
      await expect(next()).resolves.toBe(8n);
      expect(pinned).toHaveBeenLastCalledWith({
        client: config.getClient({ chainId: GASLESS_TEST_CHAIN }),
        blockNumber: 43n,
      });
      expect(getGaslessPendingAcceptance(config, [STREAM], "action-1")).toBeNull();
      await expect(readGaslessStreamNonce(config, STREAM, async () => 6n)).resolves.toBe(8n);
    });

    it("keeps a successful keyed request past expiry while the RPC nonce is stale and its hash is missing", async () => {
      vi.useFakeTimers();
      const { config, getTransactionReceipt } = gaslessTestConfig();
      await submitAccepted(config, { signedNonce: 7n, deadline: deadlineIn(60), callerKey: "action-1" });
      waitForGaslessRequest
        .mockResolvedValueOnce(operationRequestFixture({ status: GaslessRequestStatus.SUCCEEDED }))
        .mockResolvedValueOnce(operationRequestFixture({ status: GaslessRequestStatus.FAILED }))
        .mockResolvedValueOnce(operationRequestFixture({ status: GaslessRequestStatus.SUCCEEDED, txHash: SUCCESS_TX }));
      const next = () => readGaslessStreamNonce(config, STREAM, async () => 6n, "action-2");
      await expect(next()).rejects.toMatchObject({ code: "GASLESS_NONCE_STREAM_BUSY" });
      vi.advanceTimersByTime(61_000);
      await expect(next()).rejects.toMatchObject({ code: "GASLESS_NONCE_STREAM_BUSY" });
      expect(getGaslessPendingAcceptance(config, [STREAM], "action-1")?.status).toBe("succeeded");
      expect(getTransactionReceipt).not.toHaveBeenCalled();
      await expect(next()).resolves.toBe(6n);
      expect(getTransactionReceipt).toHaveBeenCalledWith({ hash: SUCCESS_TX });
    });

    it("waits for this RPC to see the transaction before another action reads the nonce", async () => {
      vi.useFakeTimers();
      const { config, getTransactionReceipt } = gaslessTestConfig();
      await submitAccepted(config, { signedNonce: 6n, deadline: deadlineIn(600), callerKey: "action-1" });
      waitForGaslessRequest.mockResolvedValue(
        operationRequestFixture({ status: GaslessRequestStatus.SUCCEEDED, txHash: SUCCESS_TX }),
      );
      /** The relayer's node has the block; this RPC still trails it. */
      let rpcNonce = 5n;
      getTransactionReceipt.mockRejectedValue(new Error("Transaction receipt could not be found"));

      let settled = false;
      const pending = readGaslessStreamNonce(config, STREAM, async () => rpcNonce, "action-2");
      const markSettled = () => {
        settled = true;
      };
      void pending.then(markSettled, markSettled);
      await vi.advanceTimersByTimeAsync(3_000);
      /** Not nonce 5: that would make the next action sign 6, which the success already spent. */
      expect(settled).toBe(false);
      expect(getTransactionReceipt).toHaveBeenCalledWith({ hash: SUCCESS_TX });

      /** The RPC catches up: the receipt and the consumed nonce arrive together. */
      rpcNonce = 6n;
      getTransactionReceipt.mockResolvedValue(receipt);
      await vi.advanceTimersByTimeAsync(1_500);

      /** The next action signs 7. */
      await expect(pending).resolves.toBe(6n);
    });

    it("throws GASLESS_NONCE_STREAM_BUSY, and keeps blocking, while this RPC never sees the transaction", async () => {
      vi.useFakeTimers();
      const { config, getTransactionReceipt } = gaslessTestConfig();
      await submitAccepted(config, { signedNonce: 6n, deadline: deadlineIn(600), callerKey: "action-1" });
      waitForGaslessRequest.mockResolvedValue(
        operationRequestFixture({ status: GaslessRequestStatus.SUCCEEDED, txHash: SUCCESS_TX }),
      );
      getTransactionReceipt.mockRejectedValue(new Error("Transaction receipt could not be found"));

      for (let attempt = 0; attempt < 2; attempt += 1) {
        const pending = readGaslessStreamNonce(config, STREAM, async () => 5n, "action-2");
        const assertion = expect(pending).rejects.toMatchObject({ code: "GASLESS_NONCE_STREAM_BUSY" });
        await vi.advanceTimersByTimeAsync(121_000);
        await assertion;
      }

      /** Once the RPC has the receipt, the stream is free again. */
      getTransactionReceipt.mockResolvedValue(receipt);
      await expect(readGaslessStreamNonce(config, STREAM, async () => 5n, "action-2")).resolves.toBe(5n);
    });
  });
});

describe("blocksGaslessNonceStream", () => {
  const SUBMIT: GaslessUnconfirmedSubmit = {
    chainId: GASLESS_TEST_CHAIN,
    service: "operations",
    path: "/gateway/relay-instant",
    body: {},
    idempotencyKey: "key-1",
  };

  function apiError(code: string, status: number, responseData?: unknown): SymmApiError {
    return new SymmApiError({
      code,
      message: "failed",
      status,
      statusText: "",
      responseData,
      url: "https://gasless.test/gateway/relay-instant",
      method: "POST",
    });
  }

  it.each([
    { label: "an unconfirmed submit", err: apiError(GASLESS_SUBMIT_UNCONFIRMED_CODE, 0, SUBMIT), blocks: true },
    {
      label: "a 202 with no request id",
      err: new SymmError("api", "GASLESS_ACCEPTANCE_INVALID", "no request_id"),
      blocks: true,
    },
    {
      label: "a 202 from the wrong protocol instance",
      err: apiError("GASLESS_INSTANCE_MISMATCH", 202, { request_id: "req-1" }),
      blocks: true,
    },
    { label: "a rate limit the gateway dropped", err: apiError("GASLESS_RELAY_SUBMIT_FAILED", 429), blocks: false },
    { label: "a service rejection", err: apiError("GASLESS_RELAY_SUBMIT_FAILED", 400), blocks: false },
    {
      label: "an instance mismatch on a status read",
      err: new SymmError("api", "GASLESS_INSTANCE_MISMATCH", "wrong instance"),
      blocks: false,
    },
    { label: "a plain error", err: new Error("boom"), blocks: false },
  ])("answers $blocks for $label", ({ err, blocks }) => {
    expect(blocksGaslessNonceStream(err)).toBe(blocks);
  });
});
