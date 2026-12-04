import axios, { AxiosError, type AxiosResponse } from "axios";
import type { PublicClient } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDefaultSolver, SymmioSupportedChainId } from "../../core/chains";
import { createConfig } from "../../core/config";
import { getTpSlConfig } from "./get-tpsl-config";

const TPSL = getDefaultSolver(SymmioSupportedChainId.ARBITRUM).tpsl!;
const config = createConfig({
  getClient: () => ({}) as PublicClient,
  symmioConfig: {
    [SymmioSupportedChainId.ARBITRUM]: {
      addresses: { affiliatesAddress: "0x000000000000000000000000000000000000aFF1" },
    },
  },
});

function okResponse<T>(data: T): AxiosResponse<T> {
  return {
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config: { headers: {} } as AxiosResponse["config"],
  } as AxiosResponse<T>;
}

describe("getTpSlConfig", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("hits `/api/v5/configs/` with the `App-Name` header and camel-cases the response", async () => {
    const get = vi.spyOn(axios, "get").mockResolvedValue(
      okResponse({
        MaxRequestTimeDeltaSeconds: 60,
        MinPriceDistancePercent: 1,
        MinProfitStopLossSpreadPercent: 2,
        MaxActiveOrdersPerUser: 20,
      }),
    );

    const result = await getTpSlConfig(config);

    expect(get).toHaveBeenCalledWith(
      "/api/v5/configs/",
      expect.objectContaining({
        baseURL: TPSL.url,
        headers: expect.objectContaining({ "App-Name": TPSL.appName }),
      }),
    );
    expect(result).toEqual({
      minPriceDistancePercent: 1,
      minProfitStopLossSpreadPercent: 2,
    });
  });

  it.each([undefined, null, false, "", " ", "bad", -1, "Infinity"])(
    "rejects a malformed price floor (%s) instead of disabling the rule",
    async (floor) => {
      vi.spyOn(axios, "get").mockResolvedValue(
        okResponse({ MinPriceDistancePercent: floor, MinProfitStopLossSpreadPercent: 0 }),
      );
      await expect(getTpSlConfig(config)).rejects.toMatchObject({ code: "FETCH_TPSL_CONFIG_FAILED" });
    },
  );

  it.each(["MinPriceDistancePercent", "MinProfitStopLossSpreadPercent"])(
    "checks decimal notation and underflow in %s",
    async (key) => {
      const get = vi.spyOn(axios, "get");
      for (const floor of ["0x0", "0b10", "0o10", "1e-999", "-1e-999"]) {
        get.mockResolvedValue(
          okResponse({ MinPriceDistancePercent: 0, MinProfitStopLossSpreadPercent: 0, [key]: floor }),
        );
        await expect(getTpSlConfig(config)).rejects.toMatchObject({ code: "FETCH_TPSL_CONFIG_FAILED" });
      }
    },
  );

  it("preserves an explicit zero and numeric decimal strings from the wire", async () => {
    vi.spyOn(axios, "get").mockResolvedValue(
      okResponse({ MinPriceDistancePercent: 0, MinProfitStopLossSpreadPercent: "4e-7" }),
    );
    expect(await getTpSlConfig(config)).toEqual({ minPriceDistancePercent: 0, minProfitStopLossSpreadPercent: 4e-7 });
  });

  it("wraps HTTP failures as SymmApiError via the SDK error hierarchy", async () => {
    const axiosErr = Object.assign(new AxiosError("boom"), { isAxiosError: true });
    vi.spyOn(axios, "get").mockRejectedValue(axiosErr);
    await expect(getTpSlConfig(config)).rejects.toMatchObject({
      code: "FETCH_TPSL_CONFIG_FAILED",
    });
  });
});
