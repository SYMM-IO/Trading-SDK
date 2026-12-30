import type { PublicClient } from "viem";
import { describe, expect, it, vi } from "vitest";
import { SymmioSupportedChainId } from "../../../core/chains";
import { createConfig } from "../../../core/config";

const findInstantOpenByUuid = vi.hoisted(() => vi.fn());

vi.mock("./find-instant-open-by-uuid", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./find-instant-open-by-uuid")>();
  return { ...actual, findInstantOpenByUuid };
});

import { findInstantOpenByUuidQueryOptions, getFindInstantOpenByUuidQueryKey } from "./query";

const config = createConfig({
  getClient: () => ({}) as PublicClient,
  symmioConfig: {
    [SymmioSupportedChainId.ARBITRUM]: {
      addresses: { affiliatesAddress: "0x000000000000000000000000000000000000aFF1" },
    },
  },
});
const SUB = "0xF55534BBf9011ca7Ad84b804fdA9E7f4bE18Fe8A";
const UUID = "b8e1fb0d-a6a8-466f-93f0-350105df0476";

describe("findInstantOpenByUuidQueryOptions", () => {
  it("keys on every input that changes the answer, plus the config key", () => {
    const options = findInstantOpenByUuidQueryOptions(config, {
      chainId: SymmioSupportedChainId.ARBITRUM,
      solverId: "enigma",
      partyA: SUB,
      uuid: UUID,
      appName: "LOWCAP",
    });
    expect(options.queryKey).toEqual(
      getFindInstantOpenByUuidQueryKey({
        chainId: SymmioSupportedChainId.ARBITRUM,
        solverId: "enigma",
        partyA: SUB,
        uuid: UUID,
        appName: "LOWCAP",
        configKey: config.getChainConfigKey(SymmioSupportedChainId.ARBITRUM),
      }),
    );
    expect(options.queryKey[0]).toBe("findInstantOpenByUuid");
  });

  it("gives different uuids different keys", () => {
    const a = findInstantOpenByUuidQueryOptions(config, { partyA: SUB, uuid: UUID }).queryKey;
    const b = findInstantOpenByUuidQueryOptions(config, { partyA: SUB, uuid: "another" }).queryKey;
    expect(a).not.toEqual(b);
  });

  it("is enabled and does not poll by default", () => {
    const options = findInstantOpenByUuidQueryOptions(config, { partyA: SUB, uuid: UUID });
    expect(options.enabled).toBe(true);
    expect(options.refetchInterval).toBeUndefined();
  });

  it("calls the action with every input", async () => {
    findInstantOpenByUuid.mockResolvedValue({ status: "notFound", indexedThrough: 1n });
    const options = findInstantOpenByUuidQueryOptions(config, {
      chainId: SymmioSupportedChainId.ARBITRUM,
      solverId: "enigma",
      partyA: SUB,
      uuid: UUID,
      appName: "LOWCAP",
      timeoutMs: 5_000,
    });

    await expect(options.queryFn()).resolves.toEqual({ status: "notFound", indexedThrough: 1n });
    expect(findInstantOpenByUuid).toHaveBeenCalledWith(config, {
      chainId: SymmioSupportedChainId.ARBITRUM,
      solverId: "enigma",
      partyA: SUB,
      uuid: UUID,
      appName: "LOWCAP",
      timeoutMs: 5_000,
    });
  });

  it("passes TanStack overrides through", () => {
    const options = findInstantOpenByUuidQueryOptions(config, {
      partyA: SUB,
      uuid: UUID,
      query: { enabled: false, refetchInterval: 3_000 },
    });
    expect(options.enabled).toBe(false);
    expect(options.refetchInterval).toBe(3_000);
  });
});
