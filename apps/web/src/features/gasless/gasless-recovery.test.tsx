import { GaslessRequestStatus, type GaslessRequest } from "@symmio/trading-core";
import { SymmioRequestError } from "@symmio/trading-react";
import { TooltipProvider } from "@symmio/ui/components/tooltip";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { GaslessFailureNote } from "./gasless-failure-note";
import { GaslessRequestCard } from "./gasless-request-card";
import {
  gaslessRequestPersistence,
  parseGaslessRequests,
  readGaslessRequestsRaw,
  storeGaslessRequest,
  updateStoredGaslessRequestStatus,
} from "./gasless-request-storage";

const refetch = vi.hoisted(() => vi.fn());
const record = vi.hoisted(() => ({ status: "succeeded", txHash: null as string | null }));
vi.mock("@symmio/trading-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@symmio/trading-react")>()),
  useSymmioChainId: () => 42161,
  useSymmioConfig: () => ({ getChainConfig: () => ({ gasless: { protocolInstance: "test" } }) }),
  useGaslessRequest: ({ requestId, service }: { requestId: string; service: string }) => ({
    data: { requestId, service, ...record, walletIds: [] },
    stream: { live: false },
    refetch,
  }),
}));
vi.mock("./gasless-card", () => ({ GaslessCard: ({ children }: { children: ReactNode }) => children }));

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  record.status = "succeeded";
  record.txHash = null;
  vi.clearAllMocks();
});

it("offers the status card without a failure alert when a successful write has no hash", () => {
  const error = new SymmioRequestError({
    kind: "api",
    code: "GASLESS_SUCCEEDED_WITHOUT_TX",
    message: "Gasless request req-1 succeeded.",
    responseData: { request_id: "req-1", status: "succeeded" },
  });
  render(<GaslessFailureNote error={error} />);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText(error.message)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Check request status" }).getAttribute("href")).toBe(
    "/gasless#gasless-request",
  );
});

it("still displays an alert for a failed relay", () => {
  const error = new SymmioRequestError({
    kind: "api",
    code: "GASLESS_RELAY_FAILED",
    message: "Gasless request req-1 failed.",
    responseData: { request_id: "req-1", status: "failed" },
  });
  render(<GaslessFailureNote error={error} />);
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(screen.queryByRole("link")).toBeNull();
});

it("checks for the hash by refetching the selected request", () => {
  render(
    <TooltipProvider>
      <GaslessRequestCard />
    </TooltipProvider>,
  );
  fireEvent.change(screen.getByTestId("input-gasless-request-id"), { target: { value: "req-1" } });
  expect(screen.getByText("succeeded")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Check for hash" }));
  expect(refetch).toHaveBeenCalledTimes(1);
});

it("keeps a saved success visible after a reload when a stale read only has an attempt hash", () => {
  const callbacks = gaslessRequestPersistence(42161, "test", "example");
  callbacks.onAccepted?.({
    chainId: 42161,
    protocolInstance: "test",
    requestId: "req-1",
    service: "operations",
    status: GaslessRequestStatus.QUEUED,
    operationType: null,
    idempotencyKey: "key",
    owner: "0x0000000000000000000000000000000000000001",
    walletIds: [],
  });
  callbacks.onProgress?.({
    requestId: "req-1",
    service: "operations",
    status: GaslessRequestStatus.SUCCEEDED,
  } as GaslessRequest);
  record.status = "submitted";
  record.txHash = "0xabc";
  render(
    <TooltipProvider>
      <GaslessRequestCard />
    </TooltipProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /example/ }));
  expect(screen.getByText(/Showing the saved result/)).toBeTruthy();
  expect(screen.queryByText("submitted")).toBeNull();
  expect(screen.queryByText("0xabc")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Check for hash" }));
  expect(refetch).toHaveBeenCalledOnce();
});

it("preserves success across stale updates and isolates equal IDs on different services and instances", () => {
  const entry = { requestId: "req-1", operationType: "example", protocolInstance: "test", at: 1, lastStatus: "queued" };
  storeGaslessRequest(42161, { ...entry, service: "operations" });
  storeGaslessRequest(42161, { ...entry, service: "deposits" });
  storeGaslessRequest(42161, { ...entry, service: "operations", protocolInstance: "other" });
  updateStoredGaslessRequestStatus(42161, "test", "operations", "req-1", "succeeded");
  updateStoredGaslessRequestStatus(42161, "test", "operations", "req-1", "failed");
  storeGaslessRequest(42161, { ...entry, service: "operations" });
  expect(parseGaslessRequests(readGaslessRequestsRaw(42161))).toMatchObject([
    { service: "operations", lastStatus: "succeeded" },
    { service: "operations", protocolInstance: "other", lastStatus: "queued" },
    { service: "deposits", lastStatus: "queued" },
  ]);
});
