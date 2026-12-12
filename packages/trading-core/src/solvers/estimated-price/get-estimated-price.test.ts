import { AxiosError, AxiosHeaders } from "axios";
import type { PublicClient } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDefaultSolver, SymmioSupportedChainId } from "../../core/chains";
import { createConfig } from "../../core/config";
import { SymmError } from "../../shared/errors/symm-error";
import { PositionType } from "../../symmio-contracts/symmio/types";

const estimatedPriceRequest = vi.hoisted(() => vi.fn());

vi.mock("../types/generated/enigma-solver", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../types/generated/enigma-solver")>();
  return { ...actual, getEstimatedPrice: estimatedPriceRequest };
});

import { getEstimatedPrice } from "./get-estimated-price";

const SOLVER_URL = getDefaultSolver(SymmioSupportedChainId.ARBITRUM).url;
const config = createConfig({
  getClient: () => ({}) as PublicClient,
  symmioConfig: {
    [SymmioSupportedChainId.ARBITRUM]: {
      addresses: { affiliatesAddress: "0x000000000000000000000000000000000000aFF1" },
    },
  },
});

const OPEN_LONG = { symbolId: 1, quantity: "1", positionType: PositionType.LONG, entry: "open" as const, price: "1" };

function httpError(status: number, data: unknown) {
  return new AxiosError("request failed", "ERR_BAD_RESPONSE", undefined, undefined, {
    status,
    statusText: "Failure",
    data,
    headers: {},
    config: { headers: new AxiosHeaders() },
  });
}

describe("getEstimatedPrice", () => {
  beforeEach(() => {
    estimatedPriceRequest.mockReset();
  });

  it("sends symbol/quantity/side/entry/price to the solver and returns the estimated price", async () => {
    estimatedPriceRequest.mockResolvedValue({ data: { price: "0.0925" } });

    const result = await getEstimatedPrice(config, {
      symbolId: 1,
      quantity: "1000",
      positionType: PositionType.LONG,
      entry: "open",
      price: "0.09",
    });

    expect(estimatedPriceRequest).toHaveBeenCalledWith(
      { symbol_id: 1, quantity: "1000", position_type: "long", entry: "open", price: "0.09" },
      expect.objectContaining({ baseURL: SOLVER_URL }),
    );
    expect(result).toEqual({ estimatedPrice: "0.0925" });
  });

  it.each(["open", "close"] as const)(
    "returns the optional no-shadow price without replacing the %s fill",
    async (entry) => {
      estimatedPriceRequest.mockResolvedValue({
        data: { price: "2000.000000", price_without_shadow: "1900.123457" },
      });

      expect(await getEstimatedPrice(config, { ...OPEN_LONG, entry })).toEqual({
        estimatedPrice: "2000.000000",
        estimatedPriceWithoutShadow: "1900.123457",
      });
      expect(estimatedPriceRequest).toHaveBeenCalledTimes(1);
    },
  );

  it.each([undefined, null, "", 1900])("does not invent a no-shadow price for %s", async (priceWithoutShadow) => {
    estimatedPriceRequest.mockResolvedValue({ data: { price: "2000", price_without_shadow: priceWithoutShadow } });
    expect(await getEstimatedPrice(config, OPEN_LONG)).toEqual({ estimatedPrice: "2000" });
  });

  it("does not substitute the no-shadow price when the primary price is unavailable", async () => {
    estimatedPriceRequest.mockResolvedValue({ data: { price_without_shadow: "1900.123457" } });
    expect(await getEstimatedPrice(config, OPEN_LONG)).toEqual({
      estimatedPrice: "0",
      estimatedPriceWithoutShadow: "1900.123457",
    });
  });

  it.each(["open", "close"] as const)(
    "returns the optional no-movement-adjustment price without replacing the %s fill",
    async (entry) => {
      estimatedPriceRequest.mockResolvedValue({
        data: {
          price: "2000.000000",
          price_without_shadow: "1900.123457",
          price_without_movement_adjustment: "1950.123457",
        },
      });

      expect(await getEstimatedPrice(config, { ...OPEN_LONG, entry })).toEqual({
        estimatedPrice: "2000.000000",
        estimatedPriceWithoutShadow: "1900.123457",
        estimatedPriceWithoutMovementAdjustment: "1950.123457",
      });
      expect(estimatedPriceRequest).toHaveBeenCalledTimes(1);
    },
  );

  it.each([undefined, null, "", 1950])(
    "does not invent a no-movement-adjustment price for %s",
    async (priceWithoutMovementAdjustment) => {
      estimatedPriceRequest.mockResolvedValue({
        data: { price: "2000", price_without_movement_adjustment: priceWithoutMovementAdjustment },
      });
      expect(await getEstimatedPrice(config, OPEN_LONG)).toEqual({ estimatedPrice: "2000" });
    },
  );

  it("does not substitute the no-movement-adjustment price when the primary price is unavailable", async () => {
    estimatedPriceRequest.mockResolvedValue({ data: { price_without_movement_adjustment: "1950.123457" } });
    expect(await getEstimatedPrice(config, OPEN_LONG)).toEqual({
      estimatedPrice: "0",
      estimatedPriceWithoutMovementAdjustment: "1950.123457",
    });
  });

  it("encodes short + close on the wire", async () => {
    estimatedPriceRequest.mockResolvedValue({ data: { price: "1" } });
    await getEstimatedPrice(config, {
      symbolId: 2,
      quantity: "5",
      positionType: PositionType.SHORT,
      entry: "close",
      price: "1",
    });
    expect(estimatedPriceRequest).toHaveBeenCalledWith(
      expect.objectContaining({ position_type: "short", entry: "close" }),
      expect.anything(),
    );
  });

  it("defaults a missing price to '0'", async () => {
    estimatedPriceRequest.mockResolvedValue({ data: {} });
    expect(await getEstimatedPrice(config, OPEN_LONG)).toEqual({ estimatedPrice: "0" });
  });

  describe("markPrice + tolerance", () => {
    const AT_MARK = { symbolId: 1, quantity: "1", entry: "open" as const, markPrice: "100" };

    it("sends the mark moved by the default 50% in the order's direction", async () => {
      estimatedPriceRequest.mockResolvedValue({ data: { price: "101" } });

      await getEstimatedPrice(config, { ...AT_MARK, positionType: PositionType.LONG });
      expect(estimatedPriceRequest).toHaveBeenLastCalledWith(
        expect.objectContaining({ price: "150", position_type: "long", entry: "open" }),
        expect.anything(),
      );

      await getEstimatedPrice(config, { ...AT_MARK, positionType: PositionType.SHORT });
      expect(estimatedPriceRequest).toHaveBeenLastCalledWith(
        expect.objectContaining({ price: "50" }),
        expect.anything(),
      );
    });

    it("raises a tolerance below 50 and uses a higher one as given", async () => {
      estimatedPriceRequest.mockResolvedValue({ data: { price: "101" } });

      await getEstimatedPrice(config, { ...AT_MARK, positionType: PositionType.LONG, tolerance: 5 });
      expect(estimatedPriceRequest).toHaveBeenLastCalledWith(
        expect.objectContaining({ price: "150" }),
        expect.anything(),
      );

      await getEstimatedPrice(config, { ...AT_MARK, positionType: PositionType.SHORT, tolerance: 60 });
      expect(estimatedPriceRequest).toHaveBeenLastCalledWith(
        expect.objectContaining({ price: "40" }),
        expect.anything(),
      );

      await getEstimatedPrice(config, { ...AT_MARK, positionType: PositionType.LONG, tolerance: 150 });
      expect(estimatedPriceRequest).toHaveBeenLastCalledWith(
        expect.objectContaining({ price: "250" }),
        expect.anything(),
      );
    });

    it("prices a close in the close direction: a long close sells below mark", async () => {
      estimatedPriceRequest.mockResolvedValue({ data: { price: "99" } });

      await getEstimatedPrice(config, { ...AT_MARK, entry: "close", positionType: PositionType.LONG, tolerance: 80 });
      expect(estimatedPriceRequest).toHaveBeenLastCalledWith(
        expect.objectContaining({ price: "20", entry: "close" }),
        expect.anything(),
      );
    });

    it("rejects an invalid tolerance or mark before any request", async () => {
      await expect(
        getEstimatedPrice(config, { ...AT_MARK, positionType: PositionType.SHORT, tolerance: 100 }),
      ).rejects.toMatchObject({ code: "INVALID_TOLERANCE" });
      await expect(
        getEstimatedPrice(config, { ...AT_MARK, positionType: PositionType.LONG, markPrice: "0" }),
      ).rejects.toMatchObject({ code: "INVALID_MARK_PRICE" });
      expect(estimatedPriceRequest).not.toHaveBeenCalled();
    });

    it("keeps the deprecated raw price unchanged on the wire", async () => {
      estimatedPriceRequest.mockResolvedValue({ data: { price: "1" } });

      await getEstimatedPrice(config, { ...OPEN_LONG, price: "1.01" });
      expect(estimatedPriceRequest).toHaveBeenLastCalledWith(
        expect.objectContaining({ price: "1.01" }),
        expect.anything(),
      );
    });
  });

  it("throws a SymmError for an unsupported chain", async () => {
    await expect(getEstimatedPrice(config, { ...OPEN_LONG, chainId: 1 })).rejects.toBeInstanceOf(SymmError);
  });

  it.each([200, 400, 503])("preserves a coded solver refusal returned with HTTP %s", async (status) => {
    const data = { code: 3401, error_detail: "Slippage Too Low" };
    if (status === 200) estimatedPriceRequest.mockResolvedValue({ status, data });
    else estimatedPriceRequest.mockRejectedValue(httpError(status, data));
    await expect(getEstimatedPrice(config, OPEN_LONG)).rejects.toMatchObject({
      code: "OPEN_ESTIMATE_REJECTED",
      status,
      responseData: data,
    });
  });

  it.each([408, 429, 500, 503])("classifies an uncoded HTTP %s failure as unavailable", async (status) => {
    estimatedPriceRequest.mockRejectedValue(httpError(status, "upstream unavailable"));
    await expect(getEstimatedPrice(config, OPEN_LONG)).rejects.toMatchObject({ code: "OPEN_ESTIMATE_UNAVAILABLE" });
  });

  it.each([401, 403, 422])("preserves HTTP %s input and permission failures", async (status) => {
    estimatedPriceRequest.mockRejectedValue(httpError(status, {}));
    await expect(getEstimatedPrice(config, OPEN_LONG)).rejects.toMatchObject({ code: "OPEN_ESTIMATE_REJECTED" });
  });

  it.each([
    [404, { code: 404, error_category: "validation", error_detail: "/estimated-price" }, "OPEN_ESTIMATE_UNAVAILABLE"],
    [404, { code: 404, error_category: "validation", error_detail: "/contract-symbols" }, "OPEN_ESTIMATE_REJECTED"],
    [404, { code: 404, error_category: "not_found" }, "OPEN_ESTIMATE_REJECTED"],
    [404, {}, "OPEN_ESTIMATE_REJECTED"],
    [400, { code: 3105, error_category: "validation", error_message: "Market not found." }, "OPEN_ESTIMATE_REJECTED"],
    [500, { code: 3000, error_message: "Internal error" }, "OPEN_ESTIMATE_UNAVAILABLE"],
    [503, { error_code: "3201" }, "OPEN_ESTIMATE_UNAVAILABLE"],
    [500, { code: 3112, error_category: "validation" }, "OPEN_ESTIMATE_REJECTED"],
    [500, { code: 9999, error_message: "Unknown" }, "OPEN_ESTIMATE_REJECTED"],
    [401, { code: 3000 }, "OPEN_ESTIMATE_REJECTED"],
  ] as const)("classifies HTTP %i with %j as %s", async (status, data, code) => {
    estimatedPriceRequest.mockRejectedValue(httpError(status, data));
    await expect(getEstimatedPrice(config, OPEN_LONG)).rejects.toMatchObject({ code, status, responseData: data });
  });

  it.each([0, "0"])("accepts a usable price accompanied by the zero success code %j", async (code) => {
    estimatedPriceRequest.mockResolvedValue({ status: 200, data: { code, price: "100" } });
    await expect(getEstimatedPrice(config, OPEN_LONG)).resolves.toEqual({ estimatedPrice: "100" });
  });

  it.each(["internal", "unavailable", "timeout", "rate_limit"])(
    "recognizes the documented temporary category %s",
    async (error_category) => {
      estimatedPriceRequest.mockResolvedValue({
        status: 200,
        data: { code: 3000, error_category, error_message: "unavailable" },
      });
      await expect(getEstimatedPrice(config, OPEN_LONG)).rejects.toMatchObject({ code: "OPEN_ESTIMATE_UNAVAILABLE" });
    },
  );

  it("classifies network failures without treating cancellation as fallback", async () => {
    estimatedPriceRequest.mockRejectedValue(new AxiosError("network unavailable", "ERR_NETWORK"));
    await expect(getEstimatedPrice(config, OPEN_LONG)).rejects.toMatchObject({ code: "OPEN_ESTIMATE_UNAVAILABLE" });
    estimatedPriceRequest.mockRejectedValue(new AxiosError("cancelled", "ERR_CANCELED"));
    await expect(getEstimatedPrice(config, OPEN_LONG)).rejects.toMatchObject({ code: "ESTIMATED_PRICE_CANCELLED" });
    const controller = new AbortController();
    controller.abort();
    await expect(getEstimatedPrice(config, { ...OPEN_LONG, signal: controller.signal })).rejects.toMatchObject({
      code: "ESTIMATED_PRICE_CANCELLED",
    });
  });

  it("handles a timeout signal that expired before the call or while a non-cooperative adapter completed", async () => {
    const controller = new AbortController();
    estimatedPriceRequest.mockImplementation(() => {
      controller.abort(new DOMException("deadline", "TimeoutError"));
      return Promise.resolve({ data: { price: "100" } });
    });
    const parameters = { ...OPEN_LONG, signal: controller.signal };
    await expect(getEstimatedPrice(config, parameters)).rejects.toMatchObject({ code: "OPEN_ESTIMATE_UNAVAILABLE" });
    await expect(getEstimatedPrice(config, parameters)).rejects.toMatchObject({ code: "OPEN_ESTIMATE_UNAVAILABLE" });
    expect(estimatedPriceRequest).toHaveBeenCalledTimes(1);
  });

  it.each(["ERR_INVALID_URL", "ERR_BAD_OPTION", "ERR_BAD_OPTION_VALUE", "ERR_NOT_SUPPORT", undefined])(
    "does not turn a response-less adapter/configuration failure %s into fallback",
    async (code) => {
      estimatedPriceRequest.mockRejectedValue(new AxiosError("Invalid adapter configuration", code));
      await expect(getEstimatedPrice(config, OPEN_LONG)).rejects.toMatchObject({ code: "OPEN_ESTIMATE_REJECTED" });
    },
  );

  it("preserves the existing close-estimate response contract", async () => {
    estimatedPriceRequest.mockResolvedValue({ status: 200, data: { code: 3401, error_detail: "Slippage Too Low" } });
    await expect(getEstimatedPrice(config, { ...OPEN_LONG, entry: "close" })).resolves.toEqual({ estimatedPrice: "0" });
  });
});
