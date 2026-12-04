import axios, { AxiosError } from "axios";
import { afterEach, expect, it, vi } from "vitest";
import { mockConfig } from "../../../shared/test/mock-config";
import { getInstantOpenStatus } from "./get-instant-open-status";
import { getInstantOpenStatusQueryOptions } from "./query";

afterEach(() => vi.restoreAllMocks());

it.each([
  ["Pending", "pending"],
  ["Completed", "completed"],
  ["Failed", "failed"],
  ["Cancelled", "cancelled"],
  ["Canceled", "cancelled"],
  ["Expired", "expired"],
  ["Retrying", "unknown"],
  ["failure pending", "unknown"],
  [null, "unknown"],
  [undefined, "unknown"],
  [true, "unknown"],
])("normalizes the explicit solver state %s to %s", async (state, expected) => {
  const get = vi.spyOn(axios, "get").mockResolvedValue({ data: { state, error_code: 420 } });
  const { config } = mockConfig();
  const baseUrl = "https://solver.example";
  await expect(getInstantOpenStatus(config, { tempQuoteId: -2, baseUrl })).resolves.toBe(expected);
  expect(get).toHaveBeenCalledWith("/temp_quote_status/-2", { baseURL: baseUrl });
});

it("propagates HTTP failures to the caller", async () => {
  vi.spyOn(axios, "get").mockRejectedValue(new AxiosError("server unavailable"));
  const { config } = mockConfig();
  await expect(getInstantOpenStatus(config, { tempQuoteId: -2 })).rejects.toMatchObject({
    code: "GET_INSTANT_OPEN_STATUS_FAILED",
  });
});

it("keeps temp IDs distinct in query keys", () => {
  const { config } = mockConfig();
  expect(getInstantOpenStatusQueryOptions(config, { tempQuoteId: -2 }).queryKey).not.toEqual(
    getInstantOpenStatusQueryOptions(config, { tempQuoteId: -3 }).queryKey,
  );
});
