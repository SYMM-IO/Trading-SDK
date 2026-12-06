import { PositionType, SubAccountIsolationType } from "@symmio/trading-core";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

/**
 * The reads are mocked (a VA sub-account holding 1000 with no open fee); core's
 * `calculateAvailableInstantOpenMargin` stays real, so this pins that the hook
 * forwards the slippage as given — past 100% included — into the shave.
 */
vi.mock("../provider/use-symmio-config", () => ({
  useSymmioConfig: () => ({ getSolver: () => ({ id: "enigma" }) }),
}));
vi.mock("../account-layer/use-sub-account", () => ({
  useSubAccount: () => ({ data: { isolationType: SubAccountIsolationType.POSITION } }),
}));
vi.mock("../account-layer/use-account-balance-of", () => ({
  useAccountBalanceOf: () => ({ data: 1000n * 10n ** 18n, isLoading: false, error: null, refetch: vi.fn() }),
}));
vi.mock("../fees/use-fee-for-user", () => ({
  useFeeForUser: () => ({ data: { openFee: 0n }, isLoading: false, error: null, refetch: vi.fn() }),
}));
vi.mock("../account-layer/use-account-balance-info", () => ({
  useAccountBalanceInfo: () => ({ data: undefined, isLoading: false, error: null, refetch: vi.fn() }),
}));
vi.mock("../quotes/use-account-upnl", () => ({
  useAccountUpnl: () => ({ upnl: undefined, isLoading: false, refetch: vi.fn() }),
}));

import { useAvailableInstantOpenMargin } from "./use-available-instant-open-margin";

const ACCOUNT = "0x0000000000000000000000000000000000005Ab1";

function renderMax(positionType: PositionType, slippage: number) {
  return renderHook(() =>
    useAvailableInstantOpenMargin({ account: ACCOUNT, symbolId: 1, leverage: 10, positionType, slippage }),
  ).result.current;
}

describe("useAvailableInstantOpenMargin — VA isolation", () => {
  it("divides a LONG's balance by (1 + slippage), past 100% included", () => {
    // 1000 / 2.5 — a LONG at 150% signs its locks at 2.5 × mark.
    expect(renderMax(PositionType.LONG, 150).availableMarginWei).toBe(400n * 10n ** 18n);
    expect(renderMax(PositionType.LONG, 0).availableMarginWei).toBe(1000n * 10n ** 18n);
  });

  it("caps a SHORT's balance at (1 − slippage)", () => {
    expect(renderMax(PositionType.SHORT, 50).availableMarginWei).toBe(500n * 10n ** 18n);
  });
});
