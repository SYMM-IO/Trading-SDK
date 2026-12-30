import { describe, expect, it } from "vitest";
import { gaslessWalletExecuteMutationOptions } from "./gasless-wallet-execute/query";
import { relayGaslessBatchMutationOptions } from "./relay-gasless-batch/query";
import { relayGrantDelegationMutationOptions } from "./relay-grant-delegation/query";
import { relayInstantOperationsMutationOptions } from "./relay-instant-operations/query";
import { resubmitGaslessRequestMutationOptions } from "./resubmit-gasless-request/query";
import { settleGaslessDepositExistingAccountMutationOptions } from "./settle-gasless-deposit-existing-account/query";
import { settleGaslessDepositNewAccountMutationOptions } from "./settle-gasless-deposit-new-account/query";
import { gaslessTestConfig } from "./test/config";

describe("explicit relay mutations", () => {
  for (const options of [
    relayGaslessBatchMutationOptions,
    relayInstantOperationsMutationOptions,
    relayGrantDelegationMutationOptions,
    settleGaslessDepositNewAccountMutationOptions,
    settleGaslessDepositExistingAccountMutationOptions,
    gaslessWalletExecuteMutationOptions,
    resubmitGaslessRequestMutationOptions,
  ]) {
    it(`${options.name} prevents the query client from replaying a signed action`, () => {
      const { config } = gaslessTestConfig();
      expect(options(config)).toHaveProperty("retry", false);
    });
  }
});
