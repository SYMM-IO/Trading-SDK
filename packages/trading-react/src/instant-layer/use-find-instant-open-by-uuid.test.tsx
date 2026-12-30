import type { FindInstantOpenByUuidReturnType } from "@symmio/trading-core";
import { waitFor } from "@testing-library/react";
import { arbitrum, base } from "viem/chains";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockSymmioConfig, renderHookWithProviders } from "../test/test-utils";

const findInstantOpenByUuidQueryOptions = vi.hoisted(() => vi.fn());

vi.mock("@symmio/trading-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@symmio/trading-core")>();
  return { ...actual, findInstantOpenByUuidQueryOptions };
});

import { useFindInstantOpenByUuid } from "./use-find-instant-open-by-uuid";

const PARTY_A = "0x00000000000000000000000000000000000000a1" as const;
const UUID = "b8e1fb0d-a6a8-466f-93f0-350105df0476";
const RESULT: FindInstantOpenByUuidReturnType = { status: "pending", tempQuoteId: -42 };

describe("useFindInstantOpenByUuid", () => {
  afterEach(() => {
    findInstantOpenByUuidQueryOptions.mockReset();
  });

  it("wires partyA, uuid and the connected chain into the core query options", async () => {
    const { config } = createMockSymmioConfig();
    findInstantOpenByUuidQueryOptions.mockReturnValue({
      queryKey: ["findInstantOpenByUuid", { partyA: PARTY_A, uuid: UUID }],
      enabled: true,
      queryFn: vi.fn().mockResolvedValue(RESULT),
    });

    const { result } = renderHookWithProviders(() => useFindInstantOpenByUuid({ partyA: PARTY_A, uuid: UUID, config }));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(RESULT);
    expect(findInstantOpenByUuidQueryOptions).toHaveBeenCalledWith(
      config,
      expect.objectContaining({ partyA: PARTY_A, uuid: UUID, chainId: arbitrum.id }),
    );
  });

  it("lets an explicit chainId win over the connected chain", async () => {
    const { config } = createMockSymmioConfig();
    findInstantOpenByUuidQueryOptions.mockReturnValue({
      queryKey: ["findInstantOpenByUuid", { partyA: PARTY_A, uuid: UUID, chainId: base.id }],
      enabled: true,
      queryFn: vi.fn().mockResolvedValue(RESULT),
    });

    const { result } = renderHookWithProviders(() =>
      useFindInstantOpenByUuid({ partyA: PARTY_A, uuid: UUID, chainId: base.id, config }),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(findInstantOpenByUuidQueryOptions).toHaveBeenCalledWith(
      config,
      expect.objectContaining({ chainId: base.id }),
    );
  });

  it("normalizes a lookup failure to a SymmioRequestError", async () => {
    const { config } = createMockSymmioConfig();
    findInstantOpenByUuidQueryOptions.mockReturnValue({
      queryKey: ["findInstantOpenByUuid", { partyA: PARTY_A, uuid: UUID }],
      enabled: true,
      queryFn: vi.fn().mockRejectedValue(new Error("subgraph down")),
    });

    const { result } = renderHookWithProviders(() => useFindInstantOpenByUuid({ partyA: PARTY_A, uuid: UUID, config }));

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toHaveProperty("kind");
  });
});
