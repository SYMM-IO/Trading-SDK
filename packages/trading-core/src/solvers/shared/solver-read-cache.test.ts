import type { PublicClient } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SymmioSupportedChainId } from "../../core/chains";
import { createConfig } from "../../core/config";
import { readWithSolverCache, SOLVER_READ_CACHE_MS } from "./solver-read-cache";

function newConfig() {
  return createConfig({
    getClient: () => ({}) as PublicClient,
    symmioConfig: {
      [SymmioSupportedChainId.ARBITRUM]: {
        addresses: { affiliatesAddress: "0x000000000000000000000000000000000000aFF1" },
      },
    },
  });
}

describe("readWithSolverCache", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reuses a value until it is one cache period old, then reads again", async () => {
    const config = newConfig();
    const read = vi.fn().mockResolvedValueOnce("first").mockResolvedValueOnce("second");

    expect(await readWithSolverCache(config, "key", read)).toBe("first");
    vi.advanceTimersByTime(SOLVER_READ_CACHE_MS - 1);
    expect(await readWithSolverCache(config, "key", read)).toBe("first");
    expect(read).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    expect(await readWithSolverCache(config, "key", read)).toBe("second");
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("shares one in-flight read between concurrent callers", async () => {
    const config = newConfig();
    let resolve!: (value: string) => void;
    const read = vi.fn(() => new Promise<string>((done) => (resolve = done)));

    const both = Promise.all([readWithSolverCache(config, "key", read), readWithSolverCache(config, "key", read)]);
    resolve("value");

    expect(await both).toEqual(["value", "value"]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("does not keep a failed read", async () => {
    const config = newConfig();
    const read = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce("recovered");

    await expect(readWithSolverCache(config, "key", read)).rejects.toThrow("down");
    expect(await readWithSolverCache(config, "key", read)).toBe("recovered");
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("keeps keys and configs apart", async () => {
    const config = newConfig();
    const other = newConfig();
    const read = vi.fn().mockResolvedValueOnce("a").mockResolvedValueOnce("b").mockResolvedValueOnce("c");

    expect(await readWithSolverCache(config, "one", read)).toBe("a");
    expect(await readWithSolverCache(config, "two", read)).toBe("b");
    expect(await readWithSolverCache(other, "one", read)).toBe("c");
    expect(await readWithSolverCache(config, "one", read)).toBe("a");
  });

  it("reads again on request and keeps the new value", async () => {
    const config = newConfig();
    const read = vi.fn().mockResolvedValueOnce("old").mockResolvedValueOnce("new");

    expect(await readWithSolverCache(config, "key", read)).toBe("old");
    expect(await readWithSolverCache(config, "key", read, { fresh: true })).toBe("new");
    expect(await readWithSolverCache(config, "key", read)).toBe("new");
    expect(read).toHaveBeenCalledTimes(2);
  });
});
