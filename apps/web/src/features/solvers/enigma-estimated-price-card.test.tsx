import type { GetEstimatedPriceReturnType } from "@symmio/trading-core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { EnigmaEstimatedPriceCard } from "./enigma-estimated-price-card";

const mock = vi.hoisted(() => ({
  data: undefined as GetEstimatedPriceReturnType | undefined,
  isFetching: false,
  isDebouncing: false,
  calls: [] as unknown[],
}));
vi.mock("@symmio/trading-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@symmio/trading-react")>()),
  useEstimatedPrice: (parameters: unknown) => {
    mock.calls.push(parameters);
    return { data: mock.data, isFetching: mock.isFetching, isDebouncing: mock.isDebouncing };
  },
}));
vi.mock("./solver-target", () => ({ useSolverKindActive: () => true }));
vi.mock("../inspector/method-card", () => ({
  MethodCard: ({ children }: { children: ReactNode }) => <section>{children}</section>,
}));

beforeEach(() => {
  mock.data = { estimatedPrice: "110", estimatedPriceWithoutShadow: "100" };
  mock.isFetching = false;
  mock.isDebouncing = false;
  mock.calls = [];
});
afterEach(cleanup);

test("inspector asks with the mark and a tolerance, not a raw request price", () => {
  render(<EnigmaEstimatedPriceCard />);
  fireEvent.change(screen.getByPlaceholderText("0.09"), { target: { value: "2" } });

  const parameters = mock.calls.at(-1);
  expect(parameters).toMatchObject({ markPrice: "2", tolerance: 50 });
  expect(parameters).not.toHaveProperty("price");
});

test("inspector shows the primary price, optional no-shadow price and their relative gap", () => {
  render(<EnigmaEstimatedPriceCard />);
  expect(screen.getByText("110")).toBeDefined();
  expect(screen.getByTestId("estimated-price-without-shadow").textContent).toBe("100");
  expect(screen.getByTestId("estimated-price-shadow-gap").textContent).toBe("+10%");
});

test("inspector groups the execution price and diagnostics in one result section", () => {
  render(<EnigmaEstimatedPriceCard />);
  const result = screen.getByRole("group", { name: "Estimated price result" });
  expect(result.contains(screen.getByText("110"))).toBe(true);
  expect(result.contains(screen.getByTestId("estimated-price-without-shadow"))).toBe(true);
  expect(result.contains(screen.getByTestId("estimated-price-shadow-gap"))).toBe(true);
});

test("inspector does not invent the optional price or gap for an older response", () => {
  mock.data = { estimatedPrice: "110" };
  render(<EnigmaEstimatedPriceCard />);
  expect(screen.getByText("110")).toBeDefined();
  expect(screen.getByTestId("estimated-price-without-shadow").textContent).toBe("Not provided by solver");
  expect(screen.getByTestId("estimated-price-shadow-gap").textContent).toBe("—");
});

test.each(["0", "not-a-price"])("inspector does not present an invalid denominator %s as a zero gap", (value) => {
  mock.data = { estimatedPrice: "110", estimatedPriceWithoutShadow: value };
  render(<EnigmaEstimatedPriceCard />);
  expect(screen.getByTestId("estimated-price-shadow-gap").textContent).toBe("—");
});

test.each(["isFetching", "isDebouncing"] as const)("inspector hides previous prices while %s", (state) => {
  mock[state] = true;
  render(<EnigmaEstimatedPriceCard />);
  expect(screen.queryByText("110")).toBeNull();
  expect(screen.queryByText("100")).toBeNull();
  expect(screen.queryByText("+10%")).toBeNull();
});

test("inspector shows the optional no-movement-adjustment price and its relative gap", () => {
  mock.data = {
    estimatedPrice: "110",
    estimatedPriceWithoutShadow: "100",
    estimatedPriceWithoutMovementAdjustment: "104",
  };
  render(<EnigmaEstimatedPriceCard />);
  const result = screen.getByRole("group", { name: "Estimated price result" });
  expect(screen.getByTestId("estimated-price-without-movement-adjustment").textContent).toBe("104");
  expect(screen.getByTestId("estimated-price-movement-adjustment-gap").textContent).toBe("+5.769%");
  expect(result.contains(screen.getByTestId("estimated-price-movement-adjustment-gap"))).toBe(true);
  expect(screen.getByText("110")).toBeDefined();
});

test("inspector does not invent the no-movement-adjustment price or gap for an older response", () => {
  render(<EnigmaEstimatedPriceCard />);
  expect(screen.getByTestId("estimated-price-without-movement-adjustment").textContent).toBe("Not provided by solver");
  expect(screen.getByTestId("estimated-price-movement-adjustment-gap").textContent).toBe("—");
});

test.each(["0", "not-a-price"])("inspector does not present an invalid movement-adjustment denominator %s", (value) => {
  mock.data = { estimatedPrice: "110", estimatedPriceWithoutMovementAdjustment: value };
  render(<EnigmaEstimatedPriceCard />);
  expect(screen.getByTestId("estimated-price-movement-adjustment-gap").textContent).toBe("—");
});
