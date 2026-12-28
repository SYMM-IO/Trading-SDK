import { AxiosError, AxiosHeaders } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getChainConfig, SymmioSupportedChainId } from "../../core/chains";
import { SymmError } from "../../shared/errors/symm-error";
import { mockConfig } from "../../shared/test/mock-config";
import { ListingDepositChainId } from "../types";

const claimProfitV2ClaimPost = vi.hoisted(() => vi.fn());

vi.mock("../types/generated/listing-backend", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../types/generated/listing-backend")>();
  return {
    ...actual,
    claimProfitV2ClaimPost,
  };
});

import { claimProfit } from "./claim-profit";
import { isClaimFeeChangedError } from "./is-claim-fee-changed-error";
import { isClaimInProgressError } from "./is-claim-in-progress-error";

const LISTING_URL = getChainConfig(SymmioSupportedChainId.ARBITRUM).listing?.url;

const REQUIRED = {
  accessToken: "TOKEN123",
  tokenContractAddress: "0xToken",
  depositChain: ListingDepositChainId.HYPER_EVM,
  accountAddress: "0xSubAccount",
  amount: 5_300_000_000_000_000_000n,
} as const;

describe("claimProfit", () => {
  beforeEach(() => {
    claimProfitV2ClaimPost.mockReset();
  });

  it("posts the mapped body with the bearer token and returns the normalized receipt", async () => {
    const { config } = mockConfig();
    claimProfitV2ClaimPost.mockResolvedValue({
      data: {
        status: "processing",
        amount: "5300000000000000000",
        fee: "100000000000000000",
        net_amount: "5200000000000000000",
        claim_request_id: "claim-123",
        transaction_hash: null,
      },
    });

    await expect(claimProfit(config, { ...REQUIRED })).resolves.toEqual({
      status: "processing",
      amountClaimed: 5_300_000_000_000_000_000n,
      fee: 100_000_000_000_000_000n,
      netAmount: 5_200_000_000_000_000_000n,
      claimRequestId: "claim-123",
      transactionHash: null,
    });

    expect(claimProfitV2ClaimPost).toHaveBeenCalledWith(
      {
        amount: "5300000000000000000",
        token_contract_address: "0xToken",
        deposit_chain: ListingDepositChainId.HYPER_EVM,
        account_address: "0xSubAccount",
      },
      expect.objectContaining({
        baseURL: LISTING_URL,
        headers: { Authorization: "Bearer TOKEN123" },
      }),
    );
  });

  it("keeps the service's code, so a running claim and a changed fee can be told apart", async () => {
    const { config } = mockConfig();
    const refuse = (errorCode: number) =>
      new AxiosError("Refused", "ERR_BAD_REQUEST", undefined, undefined, {
        status: 409,
        statusText: "Conflict",
        data: { error_code: errorCode },
        headers: {},
        config: { headers: new AxiosHeaders() },
      });
    claimProfitV2ClaimPost.mockRejectedValueOnce(refuse(52)).mockRejectedValueOnce(refuse(64));

    const running: unknown = await claimProfit(config, { ...REQUIRED }).catch((error: unknown) => error);
    const feeChanged: unknown = await claimProfit(config, { ...REQUIRED }).catch((error: unknown) => error);

    expect(running).toMatchObject({ code: "CLAIM_PROFIT_FAILED", status: 409 });
    expect([isClaimInProgressError(running), isClaimFeeChangedError(running)]).toEqual([true, false]);
    expect([isClaimInProgressError(feeChanged), isClaimFeeChangedError(feeChanged)]).toEqual([false, true]);
  });

  it("throws LISTING_NOT_CONFIGURED before any request when the chain has no listing backend", async () => {
    const { config } = mockConfig();

    await expect(claimProfit(config, { ...REQUIRED, chainId: SymmioSupportedChainId.BASE })).rejects.toBeInstanceOf(
      SymmError,
    );
    await expect(claimProfit(config, { ...REQUIRED, chainId: SymmioSupportedChainId.BASE })).rejects.toMatchObject({
      code: "LISTING_NOT_CONFIGURED",
    });
    expect(claimProfitV2ClaimPost).not.toHaveBeenCalled();
  });
});
