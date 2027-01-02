/**
 * `@symmio/trading-core` — framework-agnostic SYMMIO SDK.
 *
 * a single immutable {@link Config} (created with
 * {@link createConfig}) is the first argument of every standalone action
 * (`getMarkets(config, params)`), and each read/write ships a matching TanStack
 * Query / Mutation options factory (`getMarketsQueryOptions(config, options)`).
 * `core` depends on viem for contracts, axios for REST APIs, and
 * `@tanstack/query-core` for query option types — no framework. Framework
 * layers (`@symmio/trading-react`, a future Vue layer) inject the viem-client
 * resolvers the config needs.
 *
 * @remarks
 * Every re-export below uses **explicit named exports**, not `export *`, so the
 * package root is the single curated public surface. Adding a symbol to a slice
 * barrel does not auto-publish it; it must be listed here.
 */

/**
 * ABI fragments
 * -------------
 * Raw viem-style `Abi` arrays for SYMMIO contracts, for consumers who call viem
 * directly (e.g. `readContract({ abi: accountLayerAbi })`). The GaslessLayer and
 * GaslessWallet ABIs are the multi-wallet generation, pinned to a perps-core
 * commit.
 */
export { accountLayerAbi } from "./symmio-contracts/abi/v0.8.6/account-layer";
export { gaslessLayerAbi } from "./symmio-contracts/abi/v0.8.6/gasless-layer";
export { gaslessWalletAbi } from "./symmio-contracts/abi/v0.8.6/gasless-wallet";
export { instantLayerAbi } from "./symmio-contracts/abi/v0.8.6/instant-layer";
export { symmioAbi } from "./symmio-contracts/abi/v0.8.6/symmio";
export {
  EarlyWithdrawExecutionError,
  INSTANT_OPEN_TIMELOCK_ACCOUNT_LAYER_FUNCTIONS,
  INSTANT_OPEN_TIMELOCK_CORE_FUNCTIONS,
  INSTANT_OPEN_TIMELOCK_SELECTORS,
  TIMELOCK_APPROVAL_REQUEST_TYPES,
  TimelockApprovalHttpError,
  TimelockBatchExecutionError,
  TimelockExecutionError,
  TimelockPolicyChangeAuthorizationError,
  TimelockSetupConfirmationError,
  TimelockSolverError,
  assertTimelockAuthorizationUnused,
  assertTimelockBatchUnused,
  assertTimelockPolicyChangeReady,
  createHttpTimelockApprovalProvider,
  earlyWithdraw,
  earlyWithdrawMutationOptions,
  encodeProtectedFunction,
  encodeTimelockedCoreCall,
  executeProtectedCall,
  executeProtectedCallMutationOptions,
  executeProtectedFunction,
  executeProtectedFunctionMutationOptions,
  getTimelockBatchRecovery,
  getTimelockExecutionRecovery,
  getTimelockPolicy,
  getTimelockPolicyChange,
  getTimelockPolicyQueryKey,
  getTimelockPolicyQueryOptions,
  getTimelockRecoveryTransactionHash,
  hasTimelockSubmissionEvidence,
  isDefiniteGaslessSimulationRejection,
  isDefiniteTimelockApprovalRejection,
  isTimelockPolicyConfigured,
  isUnsubmittedTimelockWalletRejection,
  matchesScheduledCall,
  parseTimelockErrorDetails,
  prepareTimelockApprovalRequest,
  requestTimelockApproval,
  requestTimelockApprovalMutationOptions,
  requiredTimelockDelay,
  resolveTimelockFamilyAccount,
  setupTimelockPolicy,
  setupTimelockPolicyMutationOptions,
  type EarlyWithdrawParameters,
  type EarlyWithdrawResult,
  type EarlyWithdrawalCall,
  type ExecuteProtectedCallParameters,
  type ExecuteProtectedFunctionParameters,
  type GetTimelockPolicyOptions,
  type GetTimelockPolicyParameters,
  type GetTimelockPolicyQueryKey,
  type PrepareTimelockApprovalRequestParameters,
  type PreparedTimelockApprovalRequest,
  type ProtectedFunctionCall,
  type RequestTimelockApprovalParameters,
  type SetupTimelockPolicyParameters,
  type TimelockApprovalCapability,
  type TimelockApprovalProvider,
  type TimelockApprovalRequestPayload,
  type TimelockApprovalResponse,
  type TimelockAuthorization,
  type TimelockBatchAuthorization,
  type TimelockErrorCode,
  type TimelockErrorDetails,
  type TimelockIndexingStatus,
  type TimelockPolicyChange,
  type TimelockPolicyIndexer,
  type TimelockPolicyReport,
  type TimelockSelectorStatus,
  type TimelockSetupResult,
  type ValidatedTimelockApproval,
} from "./timelock";

/**
 * Config
 * ------
 * `createConfig()` is the entry point. The returned `Config` resolves viem
 * clients (via injected resolvers) and the per-chain address/solver registry,
 * and is passed to every action and query factory.
 */
export {
  createConfig,
  type Config,
  type ConfigParameter,
  type CreateConfigParameters,
  type GetClientFn,
  type GetWalletClientFn,
  type SymmioChainConfigInput,
  type SymmioWalletClient,
} from "./core/config";
export type { WebSocketConstructor, WebSocketLike } from "./shared/types/websocket";

/**
 * AccountLayer slice
 * ------------------
 * Read/write actions for the AccountLayer contract plus their query/mutation
 * options factories.
 */
export {
  AffiliateState,
  SubAccountIsolationType,
  addMargin,
  addMarginMutationOptions,
  calculateAvailableForOrder,
  cancelRegistration,
  cancelRegistrationMutationOptions,
  cancelTimelockOp,
  cancelTimelockOpMutationOptions,
  clearTimelocks,
  clearTimelocksMutationOptions,
  createSubAccounts,
  createSubAccountsMutationOptions,
  deleteSubAccount,
  deleteSubAccountMutationOptions,
  depositAndAllocateForAccount,
  depositAndAllocateForAccountMutationOptions,
  depositForAccount,
  depositForAccountMutationOptions,
  editAccountName,
  editAccountNameMutationOptions,
  encodeSubAccountHookMetadata,
  executeTimelockOp,
  executeTimelockOpMutationOptions,
  generateAccountManagerAddress,
  generateAccountManagerAddressQueryKey,
  generateAccountManagerAddressQueryOptions,
  getAccountBalanceInfo,
  getAccountBalanceInfoQueryKey,
  getAccountBalanceInfoQueryOptions,
  getAccountBalanceOf,
  getAccountBalanceOfQueryKey,
  getAccountBalanceOfQueryOptions,
  getActiveVirtualAccountByKey,
  getActiveVirtualAccountByKeyQueryKey,
  getActiveVirtualAccountByKeyQueryOptions,
  getAffiliateState,
  getAffiliateStateQueryKey,
  getAffiliateStateQueryOptions,
  getMinTimelockDelay,
  getPredictedNextVirtualAccount,
  getPredictedNextVirtualAccountQueryKey,
  getPredictedNextVirtualAccountQueryOptions,
  getSelectorTimelock,
  getSelectorTimelockQueryKey,
  getSelectorTimelockQueryOptions,
  getSubAccount,
  getSubAccountQueryKey,
  getSubAccountQueryOptions,
  getSubAccountVirtualNonce,
  getSubAccountVirtualNonceQueryKey,
  getSubAccountVirtualNonceQueryOptions,
  getSubAccountsCountOfUser,
  getSubAccountsCountOfUserQueryKey,
  getSubAccountsCountOfUserQueryOptions,
  getTimelockSchedule,
  getTimelockScheduleGracePeriod,
  getTimelockScheduleState,
  getTimelockScheduleStateQueryKey,
  getTimelockScheduleStateQueryOptions,
  getUserSubAccounts,
  getUserSubAccountsAddresses,
  getUserSubAccountsAddressesQueryKey,
  getUserSubAccountsAddressesQueryOptions,
  getUserSubAccountsQueryKey,
  getUserSubAccountsQueryOptions,
  getVirtualAccount,
  getVirtualAccountQueryKey,
  getVirtualAccountQueryOptions,
  getVirtualAccountsAddressesOfSubAccount,
  getVirtualAccountsAddressesOfSubAccountQueryKey,
  getVirtualAccountsAddressesOfSubAccountQueryOptions,
  getVirtualAccountsCountOfSubAccount,
  getVirtualAccountsCountOfSubAccountQueryKey,
  getVirtualAccountsCountOfSubAccountQueryOptions,
  getVirtualAccountsOfSubAccount,
  getVirtualAccountsOfSubAccountQueryKey,
  getVirtualAccountsOfSubAccountQueryOptions,
  hashTimelockApproval,
  isTimelockApprovalUsed,
  removeMargin,
  removeMarginMutationOptions,
  requestToRegisterAffiliate,
  requestToRegisterAffiliateMutationOptions,
  resolveTimelockRootAccount,
  scheduleTimelockOp,
  scheduleTimelockOpMutationOptions,
  setupTimelocks,
  setupTimelocksMutationOptions,
  simulateAddMargin,
  simulateAddMarginMutationOptions,
  simulateCancelRegistration,
  simulateCancelRegistrationMutationOptions,
  simulateCreateSubAccounts,
  simulateCreateSubAccountsMutationOptions,
  simulateDeleteSubAccount,
  simulateDeleteSubAccountMutationOptions,
  simulateDepositAndAllocateForAccount,
  simulateDepositAndAllocateForAccountMutationOptions,
  simulateDepositForAccount,
  simulateDepositForAccountMutationOptions,
  simulateEditAccountName,
  simulateEditAccountNameMutationOptions,
  simulateRemoveMargin,
  simulateRemoveMarginMutationOptions,
  simulateRequestToRegisterAffiliate,
  simulateRequestToRegisterAffiliateMutationOptions,
  type AccountBalanceInfo,
  type AddMarginParameters,
  type AddMarginReturnType,
  type AffiliateRegistration,
  type CalculateAvailableForOrderParameters,
  type CancelRegistrationParameters,
  type CancelRegistrationReturnType,
  type CancelTimelockOpParameters,
  type ClearTimelocksParameters,
  type CreateSubAccountsParameters,
  type CreateSubAccountsReturnType,
  type DeleteSubAccountParameters,
  type DeleteSubAccountReturnType,
  type DepositAndAllocateForAccountParameters,
  type DepositAndAllocateForAccountReturnType,
  type DepositForAccountParameters,
  type DepositForAccountReturnType,
  type EditAccountNameParameters,
  type EditAccountNameReturnType,
  type ExecuteTimelockOpParameters,
  type GenerateAccountManagerAddressData,
  type GenerateAccountManagerAddressOptions,
  type GenerateAccountManagerAddressParameters,
  type GenerateAccountManagerAddressQueryKey,
  type GenerateAccountManagerAddressQueryOptions,
  type GenerateAccountManagerAddressReturnType,
  type GetAccountBalanceInfoData,
  type GetAccountBalanceInfoOptions,
  type GetAccountBalanceInfoParameters,
  type GetAccountBalanceInfoQueryKey,
  type GetAccountBalanceInfoQueryOptions,
  type GetAccountBalanceInfoReturnType,
  type GetAccountBalanceOfData,
  type GetAccountBalanceOfOptions,
  type GetAccountBalanceOfParameters,
  type GetAccountBalanceOfQueryKey,
  type GetAccountBalanceOfQueryOptions,
  type GetAccountBalanceOfReturnType,
  type GetActiveVirtualAccountByKeyData,
  type GetActiveVirtualAccountByKeyOptions,
  type GetActiveVirtualAccountByKeyParameters,
  type GetActiveVirtualAccountByKeyQueryKey,
  type GetActiveVirtualAccountByKeyQueryOptions,
  type GetActiveVirtualAccountByKeyReturnType,
  type GetAffiliateStateData,
  type GetAffiliateStateOptions,
  type GetAffiliateStateParameters,
  type GetAffiliateStateQueryKey,
  type GetAffiliateStateQueryOptions,
  type GetAffiliateStateReturnType,
  type GetPredictedNextVirtualAccountData,
  type GetPredictedNextVirtualAccountOptions,
  type GetPredictedNextVirtualAccountParameters,
  type GetPredictedNextVirtualAccountQueryKey,
  type GetPredictedNextVirtualAccountQueryOptions,
  type GetPredictedNextVirtualAccountReturnType,
  type GetSelectorTimelockOptions,
  type GetSelectorTimelockParameters,
  type GetSelectorTimelockQueryKey,
  type GetSelectorTimelockQueryOptions,
  type GetSubAccountData,
  type GetSubAccountOptions,
  type GetSubAccountParameters,
  type GetSubAccountQueryKey,
  type GetSubAccountQueryOptions,
  type GetSubAccountReturnType,
  type GetSubAccountVirtualNonceData,
  type GetSubAccountVirtualNonceOptions,
  type GetSubAccountVirtualNonceParameters,
  type GetSubAccountVirtualNonceQueryKey,
  type GetSubAccountVirtualNonceQueryOptions,
  type GetSubAccountVirtualNonceReturnType,
  type GetSubAccountsCountOfUserData,
  type GetSubAccountsCountOfUserOptions,
  type GetSubAccountsCountOfUserParameters,
  type GetSubAccountsCountOfUserQueryKey,
  type GetSubAccountsCountOfUserQueryOptions,
  type GetSubAccountsCountOfUserReturnType,
  type GetTimelockScheduleParameters,
  type GetTimelockScheduleStateOptions,
  type GetTimelockScheduleStateParameters,
  type GetTimelockScheduleStateQueryKey,
  type GetTimelockScheduleStateQueryOptions,
  type GetUserSubAccountsAddressesData,
  type GetUserSubAccountsAddressesOptions,
  type GetUserSubAccountsAddressesParameters,
  type GetUserSubAccountsAddressesQueryKey,
  type GetUserSubAccountsAddressesQueryOptions,
  type GetUserSubAccountsAddressesReturnType,
  type GetUserSubAccountsData,
  type GetUserSubAccountsOptions,
  type GetUserSubAccountsParameters,
  type GetUserSubAccountsQueryKey,
  type GetUserSubAccountsQueryOptions,
  type GetUserSubAccountsReturnType,
  type GetVirtualAccountData,
  type GetVirtualAccountOptions,
  type GetVirtualAccountParameters,
  type GetVirtualAccountQueryKey,
  type GetVirtualAccountQueryOptions,
  type GetVirtualAccountReturnType,
  type GetVirtualAccountsAddressesOfSubAccountData,
  type GetVirtualAccountsAddressesOfSubAccountOptions,
  type GetVirtualAccountsAddressesOfSubAccountParameters,
  type GetVirtualAccountsAddressesOfSubAccountQueryKey,
  type GetVirtualAccountsAddressesOfSubAccountQueryOptions,
  type GetVirtualAccountsAddressesOfSubAccountReturnType,
  type GetVirtualAccountsCountOfSubAccountData,
  type GetVirtualAccountsCountOfSubAccountOptions,
  type GetVirtualAccountsCountOfSubAccountParameters,
  type GetVirtualAccountsCountOfSubAccountQueryKey,
  type GetVirtualAccountsCountOfSubAccountQueryOptions,
  type GetVirtualAccountsCountOfSubAccountReturnType,
  type GetVirtualAccountsOfSubAccountData,
  type GetVirtualAccountsOfSubAccountOptions,
  type GetVirtualAccountsOfSubAccountParameters,
  type GetVirtualAccountsOfSubAccountQueryKey,
  type GetVirtualAccountsOfSubAccountQueryOptions,
  type GetVirtualAccountsOfSubAccountReturnType,
  type RemoveMarginParameters,
  type RemoveMarginReturnType,
  type RequestToRegisterAffiliateParameters,
  type RequestToRegisterAffiliateReturnType,
  type ScheduleTimelockOpParameters,
  type SchnorrSign,
  type SelectorTimelock,
  type SetupTimelocksParameters,
  type SignedTimelockApproval,
  type SimulateAddMarginParameters,
  type SimulateAddMarginReturnType,
  type SimulateCancelRegistrationParameters,
  type SimulateCancelRegistrationReturnType,
  type SimulateCreateSubAccountsParameters,
  type SimulateCreateSubAccountsReturnType,
  type SimulateDeleteSubAccountParameters,
  type SimulateDeleteSubAccountReturnType,
  type SimulateDepositAndAllocateForAccountParameters,
  type SimulateDepositAndAllocateForAccountReturnType,
  type SimulateDepositForAccountParameters,
  type SimulateDepositForAccountReturnType,
  type SimulateEditAccountNameParameters,
  type SimulateEditAccountNameReturnType,
  type SimulateRemoveMarginParameters,
  type SimulateRemoveMarginReturnType,
  type SimulateRequestToRegisterAffiliateParameters,
  type SimulateRequestToRegisterAffiliateReturnType,
  type SingleUpnlSig,
  type Stakeholder,
  type SubAccountCreationData,
  type SubAccountDetail,
  type SubAccountHookMetadataInput,
  type TimelockApproval,
  type TimelockSchedule,
  type TimelockScheduleState,
  type VirtualAccountDetail,
} from "./symmio-contracts/account-layer";

/**
 * Collateral slice
 * ----------------
 * ERC20 approval and balance reads for the chain's collateral token. Deposits
 * pull collateral from the user via the SYMMIO core, so `approveCollateral`
 * targets the core (`symmioAddress`).
 */
export {
  approveCollateral,
  approveCollateralMutationOptions,
  getCollateralAllowance,
  getCollateralAllowanceQueryKey,
  getCollateralAllowanceQueryOptions,
  getCollateralBalance,
  getCollateralBalanceQueryKey,
  getCollateralBalanceQueryOptions,
  simulateApproveCollateral,
  simulateApproveCollateralMutationOptions,
  type ApproveCollateralParameters,
  type ApproveCollateralReturnType,
  type GetCollateralAllowanceData,
  type GetCollateralAllowanceOptions,
  type GetCollateralAllowanceParameters,
  type GetCollateralAllowanceQueryKey,
  type GetCollateralAllowanceQueryOptions,
  type GetCollateralAllowanceReturnType,
  type GetCollateralBalanceData,
  type GetCollateralBalanceOptions,
  type GetCollateralBalanceParameters,
  type GetCollateralBalanceQueryKey,
  type GetCollateralBalanceQueryOptions,
  type GetCollateralBalanceReturnType,
  type SimulateApproveCollateralParameters,
  type SimulateApproveCollateralReturnType,
} from "./symmio-contracts/collateral";

/**
 * InstantLayer slice
 * ------------------
 * Delegated signer access on the Instant Layer contract. Reads expose the raw
 * mapping expiry, the contract's active status, and — via
 * `getActiveDelegations` — the canonicalizing multi-selector probe that
 * resolves a virtual account to its parent the way enforcement does. Writes
 * cover the full grant lifecycle: `grantDelegation` and the multi-delegate
 * `grantDelegations` (both relayable, so onboarding a session key costs no gas,
 * and one signature can authorize several delegates) and the two-step
 * `initiateRevokeDelegation` /
 * `finalizeRevokeDelegation`, which are wallet-only because the contract
 * accepts a self-targeted operation solely as a delegation grant. A revocation
 * in flight is visible only through `getPendingRevocationEtas` — the active
 * reads keep reporting the key as live for the whole cooldown, because it is.
 */
export {
  finalizeRevokeDelegation,
  finalizeRevokeDelegationMutationOptions,
  getActiveDelegations,
  getActiveDelegationsQueryKey,
  getActiveDelegationsQueryOptions,
  getDelegationExpiry,
  getDelegationExpiryQueryKey,
  getDelegationExpiryQueryOptions,
  getInstantLayerNonce,
  getInstantLayerNonceQueryKey,
  getInstantLayerNonceQueryOptions,
  getIsDelegationActive,
  getIsDelegationActiveQueryKey,
  getIsDelegationActiveQueryOptions,
  getPendingRevocationEtas,
  getPendingRevocationEtasQueryKey,
  getPendingRevocationEtasQueryOptions,
  getRevocationCooldown,
  getRevocationCooldownQueryKey,
  getRevocationCooldownQueryOptions,
  grantDelegation,
  grantDelegationMutationOptions,
  grantDelegations,
  grantDelegationsMutationOptions,
  initiateRevokeDelegation,
  initiateRevokeDelegationMutationOptions,
  simulateGrantDelegation,
  simulateGrantDelegationMutationOptions,
  simulateGrantDelegations,
  simulateGrantDelegationsMutationOptions,
  type ActiveDelegationInfo,
  type FinalizeRevokeDelegationParameters,
  type FinalizeRevokeDelegationReturnType,
  type GetActiveDelegationsData,
  type GetActiveDelegationsOptions,
  type GetActiveDelegationsParameters,
  type GetActiveDelegationsQueryKey,
  type GetActiveDelegationsQueryOptions,
  type GetActiveDelegationsReturnType,
  type GetDelegationExpiryData,
  type GetDelegationExpiryOptions,
  type GetDelegationExpiryParameters,
  type GetDelegationExpiryQueryKey,
  type GetDelegationExpiryQueryOptions,
  type GetDelegationExpiryReturnType,
  type GetInstantLayerNonceData,
  type GetInstantLayerNonceOptions,
  type GetInstantLayerNonceParameters,
  type GetInstantLayerNonceQueryKey,
  type GetInstantLayerNonceQueryOptions,
  type GetInstantLayerNonceReturnType,
  type GetIsDelegationActiveData,
  type GetIsDelegationActiveOptions,
  type GetIsDelegationActiveParameters,
  type GetIsDelegationActiveQueryKey,
  type GetIsDelegationActiveQueryOptions,
  type GetIsDelegationActiveReturnType,
  type GetPendingRevocationEtasData,
  type GetPendingRevocationEtasOptions,
  type GetPendingRevocationEtasParameters,
  type GetPendingRevocationEtasQueryKey,
  type GetPendingRevocationEtasQueryOptions,
  type GetPendingRevocationEtasReturnType,
  type GetRevocationCooldownData,
  type GetRevocationCooldownOptions,
  type GetRevocationCooldownParameters,
  type GetRevocationCooldownQueryKey,
  type GetRevocationCooldownQueryOptions,
  type GetRevocationCooldownReturnType,
  type GrantDelegationParameters,
  type GrantDelegationReturnType,
  type GrantDelegationsEntry,
  type GrantDelegationsParameters,
  type GrantDelegationsReturnType,
  type InitiateRevokeDelegationParameters,
  type InitiateRevokeDelegationReturnType,
  type InstantLayerAccount,
  type SimulateGrantDelegationParameters,
  type SimulateGrantDelegationReturnType,
  type SimulateGrantDelegationsParameters,
  type SimulateGrantDelegationsReturnType,
} from "./symmio-contracts/instant-layer";

/**
 * Gasless slice
 * -------------
 * Integration with the GaslessQ relayer: user-signed InstantLayer operations
 * are broadcast by a relayer that pays the gas, while the **GaslessLayer**
 * contract charges an operational fee from SYMMIO collateral in the same atomic
 * transaction. Chain-level and optional, like Pools: `resolveGaslessService`
 * returns the chain's `gasless` block (throws `GASLESS_NOT_CONFIGURED` /
 * `GASLESS_UNSUPPORTED_CONTRACTS_VERSION`); `supportsGaslessService` is its
 * non-throwing boolean twin for `enabled` / UI gates. Request-lifecycle types
 * (`GaslessRequestStatus`, terminal-set helpers) are shared by every gasless
 * workflow. `submitted` is not success — only `succeeded` is.
 */
export {
  GASLESS_GATEWAY_EIP712_DOMAIN_NAME,
  GASLESS_GATEWAY_EIP712_DOMAIN_VERSION,
  GASLESS_QUEUED_POLL_MS,
  GASLESS_RECEIPT_TIMEOUT_MS,
  GASLESS_RELAYABLE_FUNCTIONS,
  GASLESS_RELAYABLE_SELECTORS,
  GASLESS_SESSION_KEY_SELECTORS,
  GASLESS_SESSION_KEY_WITHDRAW_SELECTORS,
  GASLESS_SIGNATURE_LIFETIME_SECONDS,
  GASLESS_STREAM_SETTLE_MS,
  GASLESS_STREAM_STALE_MS,
  GASLESS_SUBMITTED_POLL_MS,
  GASLESS_TERMINAL_STATUSES,
  GASLESS_WAIT_TIMEOUT_MS,
  GASLESS_WALLET_EXECUTE_SELECTOR,
  GASLESS_WALLET_EXECUTION_SENTINEL_SELECTOR,
  GASLESS_WALLET_OPERATION_TYPES,
  GaslessFeeSource,
  GaslessRequestStatus,
  GaslessTransactionAttemptStatus,
  classifyGaslessFailure,
  confirmGaslessRequest,
  decodeGaslessOperationFailure,
  gaslessPollDelay,
  gaslessWalletExecute,
  gaslessWalletExecuteMutationOptions,
  generateGaslessIdempotencyKey,
  getGaslessBatchFeeQuote,
  getGaslessBatchFeeQuoteQueryKey,
  getGaslessBatchFeeQuoteQueryOptions,
  getGaslessBatchFunding,
  getGaslessBatchFundingQueryKey,
  getGaslessBatchFundingQueryOptions,
  getGaslessBatchSelectors,
  getGaslessDeploymentKey,
  getGaslessDepositPolicy,
  getGaslessDepositPolicyQueryKey,
  getGaslessDepositPolicyQueryOptions,
  getGaslessFeeQuote,
  getGaslessFeeQuoteQueryKey,
  getGaslessFeeQuoteQueryOptions,
  getGaslessGatewayEip712Domain,
  getGaslessMarginFunding,
  getGaslessMarginFundingQueryKey,
  getGaslessMarginFundingQueryOptions,
  getGaslessRequest,
  getGaslessRequestQueryKey,
  getGaslessRequestQueryOptions,
  getGaslessRequestTransactions,
  getGaslessRequestTransactionsQueryKey,
  getGaslessRequestTransactionsQueryOptions,
  getGaslessUnconfirmedSubmit,
  getGaslessWalletAddress,
  getGaslessWalletAddressQueryKey,
  getGaslessWalletAddressQueryOptions,
  getGaslessWalletCreationFee,
  getGaslessWalletCreationFeeQueryKey,
  getGaslessWalletCreationFeeQueryOptions,
  getGaslessWalletExecuteSelectors,
  getGaslessWalletNonce,
  getGaslessWalletNonceQueryKey,
  getGaslessWalletNonceQueryOptions,
  getGaslessWriteRequest,
  getSessionKeySelectors,
  isConfirmedGaslessFeeLimitError,
  isConfirmedGaslessRefusalError,
  isConfirmedGaslessUnavailableError,
  isGaslessFreeQuotaExhaustedError,
  isGaslessIdempotencyConflictError,
  isGaslessRelayableSelector,
  isGaslessRequestRejectedOrRevertedError,
  isGaslessRequestTerminal,
  isNewerGaslessRequest,
  parseGaslessErrorDetail,
  relayGaslessBatch,
  relayGaslessBatchMutationOptions,
  relayGrantDelegation,
  relayGrantDelegationMutationOptions,
  relayInstantOperations,
  relayInstantOperationsMutationOptions,
  resolveGaslessService,
  resubmitGaslessRequest,
  resubmitGaslessRequestMutationOptions,
  settleGaslessDepositExistingAccount,
  settleGaslessDepositExistingAccountMutationOptions,
  settleGaslessDepositNewAccount,
  settleGaslessDepositNewAccountMutationOptions,
  supportsGaslessService,
  waitForGaslessRequest,
  type ConfirmGaslessRequestParameters,
  type ConfirmGaslessRequestReturnType,
  type GaslessAcceptedRequest,
  type GaslessBatchCall,
  type GaslessBatchContractCall,
  type GaslessBatchFunding,
  type GaslessBatchRawCall,
  type GaslessBatchWalletExecute,
  type GaslessConfirmation,
  type GaslessConfirmedRequest,
  type GaslessContractRevert,
  type GaslessDecodedOperationFailure,
  type GaslessDepositAccountData,
  type GaslessDepositRequest,
  type GaslessDepositSubmitReceipt,
  type GaslessErrorDetail,
  type GaslessFailedOperation,
  type GaslessFailureReason,
  type GaslessFeePayment,
  type GaslessFeeQuote,
  type GaslessFeeQuoteOperation,
  type GaslessFundingBalanceChange,
  type GaslessFundingShortage,
  type GaslessMarginFunding,
  type GaslessOperationRequest,
  type GaslessPayerFunding,
  type GaslessRelayEvent,
  type GaslessRequest,
  type GaslessRequestBase,
  type GaslessRequestTransaction,
  type GaslessService,
  type GaslessSignedOperationInput,
  type GaslessSubmitPath,
  type GaslessSubmitReceipt,
  type GaslessUnconfirmedSubmit,
  type GaslessValidationIssue,
  type GaslessWalletCall,
  type GaslessWalletContractCall,
  type GaslessWalletExecuteParameters,
  type GaslessWalletExecuteReturnType,
  type GaslessWalletRawCall,
  type GaslessWriteRequest,
  type GetGaslessBatchFeeQuoteData,
  type GetGaslessBatchFeeQuoteOptions,
  type GetGaslessBatchFeeQuoteParameters,
  type GetGaslessBatchFeeQuoteQueryKey,
  type GetGaslessBatchFeeQuoteQueryOptions,
  type GetGaslessBatchFeeQuoteReturnType,
  type GetGaslessBatchFundingData,
  type GetGaslessBatchFundingOptions,
  type GetGaslessBatchFundingParameters,
  type GetGaslessBatchFundingQueryKey,
  type GetGaslessBatchFundingQueryOptions,
  type GetGaslessBatchFundingReturnType,
  type GetGaslessDeploymentKeyParameters,
  type GetGaslessDeploymentKeyReturnType,
  type GetGaslessDepositPolicyData,
  type GetGaslessDepositPolicyOptions,
  type GetGaslessDepositPolicyParameters,
  type GetGaslessDepositPolicyQueryKey,
  type GetGaslessDepositPolicyQueryOptions,
  type GetGaslessDepositPolicyReturnType,
  type GetGaslessFeeQuoteData,
  type GetGaslessFeeQuoteOptions,
  type GetGaslessFeeQuoteParameters,
  type GetGaslessFeeQuoteQueryKey,
  type GetGaslessFeeQuoteQueryOptions,
  type GetGaslessFeeQuoteReturnType,
  type GetGaslessMarginFundingData,
  type GetGaslessMarginFundingOptions,
  type GetGaslessMarginFundingParameters,
  type GetGaslessMarginFundingQueryKey,
  type GetGaslessMarginFundingQueryOptions,
  type GetGaslessMarginFundingReturnType,
  type GetGaslessRequestData,
  type GetGaslessRequestOptions,
  type GetGaslessRequestParameters,
  type GetGaslessRequestQueryKey,
  type GetGaslessRequestQueryOptions,
  type GetGaslessRequestReturnType,
  type GetGaslessRequestTransactionsData,
  type GetGaslessRequestTransactionsOptions,
  type GetGaslessRequestTransactionsParameters,
  type GetGaslessRequestTransactionsQueryKey,
  type GetGaslessRequestTransactionsQueryOptions,
  type GetGaslessRequestTransactionsReturnType,
  type GetGaslessWalletAddressData,
  type GetGaslessWalletAddressOptions,
  type GetGaslessWalletAddressParameters,
  type GetGaslessWalletAddressQueryKey,
  type GetGaslessWalletAddressQueryOptions,
  type GetGaslessWalletAddressReturnType,
  type GetGaslessWalletCreationFeeData,
  type GetGaslessWalletCreationFeeOptions,
  type GetGaslessWalletCreationFeeParameters,
  type GetGaslessWalletCreationFeeQueryKey,
  type GetGaslessWalletCreationFeeQueryOptions,
  type GetGaslessWalletCreationFeeReturnType,
  type GetGaslessWalletNonceData,
  type GetGaslessWalletNonceOptions,
  type GetGaslessWalletNonceParameters,
  type GetGaslessWalletNonceQueryKey,
  type GetGaslessWalletNonceQueryOptions,
  type GetGaslessWalletNonceReturnType,
  type GetSessionKeySelectorsParameters,
  type RelayGaslessBatchParameters,
  type RelayGaslessBatchReturnType,
  type RelayGrantDelegationParameters,
  type RelayGrantDelegationReturnType,
  type RelayInstantOperationsParameters,
  type RelayInstantOperationsReturnType,
  type ResolveGaslessServiceParameters,
  type ResubmitGaslessRequestParameters,
  type ResubmitGaslessRequestReturnType,
  type SessionKeySelectorScope,
  type SettleGaslessDepositExistingAccountParameters,
  type SettleGaslessDepositExistingAccountReturnType,
  type SettleGaslessDepositNewAccountParameters,
  type SettleGaslessDepositNewAccountReturnType,
  type WaitForGaslessRequestParameters,
  type WaitForGaslessRequestReturnType,
} from "./gasless";

/**
 * SYMMIO Core market reads
 * ------------------------
 * Direct on-chain contract-market reads from the SYMMIO core diamond.
 */
export {
  getOnchainContractMarkets,
  getOnchainContractMarketsQueryKey,
  getOnchainContractMarketsQueryOptions,
  type GetOnchainContractMarketsData,
  type GetOnchainContractMarketsOptions,
  type GetOnchainContractMarketsParameters,
  type GetOnchainContractMarketsQueryKey,
  type GetOnchainContractMarketsQueryOptions,
  type GetOnchainContractMarketsReturnType,
  type OnchainContractMarket,
} from "./symmio-contracts/symmio";

/**
 * SYMMIO Core funding reads
 * -------------------------
 * Direct on-chain reads of a solver's accumulated-funding state from the SYMMIO
 * core diamond. `getFundingFeesOfPartyB` returns the (symbol, partyB)
 * {@link FundingFee} struct verbatim — rates are raw and cost-positive. Per-quote
 * pending funding is `getQuotePendingFunding`.
 */
export {
  getFundingFeesOfPartyB,
  getFundingFeesOfPartyBQueryKey,
  getFundingFeesOfPartyBQueryOptions,
  type FundingFee,
  type GetFundingFeesOfPartyBData,
  type GetFundingFeesOfPartyBOptions,
  type GetFundingFeesOfPartyBParameters,
  type GetFundingFeesOfPartyBQueryKey,
  type GetFundingFeesOfPartyBQueryOptions,
  type GetFundingFeesOfPartyBReturnType,
} from "./symmio-contracts/symmio";

/**
 * SYMMIO Core quote reads
 * -----------------------
 * On-chain reads of quotes and open positions from the SYMMIO core diamond.
 * `getPartyAOpenPositions` returns full {@link Quote} structs;
 * `getPartyAOpenPositionsBatch` reads many partyAs in chunked multicalls (with the
 * optional `isPartyALiquidated` flag per account); `getPartyAPendingQuotes`
 * returns pending quote ids to hydrate one-by-one with `getQuote`.
 */
export {
  OrderType,
  PositionType,
  QuoteStatus,
  getCoolDownsOfMA,
  getCoolDownsOfMAQueryKey,
  getCoolDownsOfMAQueryOptions,
  getPartyAOpenPositions,
  getPartyAOpenPositionsBatch,
  getPartyAOpenPositionsBatchQueryKey,
  getPartyAOpenPositionsBatchQueryOptions,
  getPartyAOpenPositionsQueryKey,
  getPartyAOpenPositionsQueryOptions,
  getPartyAPendingQuotes,
  getPartyAPendingQuotesQueryKey,
  getPartyAPendingQuotesQueryOptions,
  getPendingQuotes,
  getPendingQuotesQueryKey,
  getPendingQuotesQueryOptions,
  getQuote,
  getQuoteQueryKey,
  getQuoteQueryOptions,
  isPartyALiquidated,
  isPartyALiquidatedQueryKey,
  isPartyALiquidatedQueryOptions,
  type GetCoolDownsOfMAData,
  type GetCoolDownsOfMAOptions,
  type GetCoolDownsOfMAParameters,
  type GetCoolDownsOfMAQueryKey,
  type GetCoolDownsOfMAQueryOptions,
  type GetCoolDownsOfMAReturnType,
  type GetPartyAOpenPositionsBatchData,
  type GetPartyAOpenPositionsBatchOptions,
  type GetPartyAOpenPositionsBatchParameters,
  type GetPartyAOpenPositionsBatchQueryKey,
  type GetPartyAOpenPositionsBatchQueryOptions,
  type GetPartyAOpenPositionsBatchReturnType,
  type GetPartyAOpenPositionsData,
  type GetPartyAOpenPositionsOptions,
  type GetPartyAOpenPositionsParameters,
  type GetPartyAOpenPositionsQueryKey,
  type GetPartyAOpenPositionsQueryOptions,
  type GetPartyAOpenPositionsReturnType,
  type GetPartyAPendingQuotesData,
  type GetPartyAPendingQuotesOptions,
  type GetPartyAPendingQuotesParameters,
  type GetPartyAPendingQuotesQueryKey,
  type GetPartyAPendingQuotesQueryOptions,
  type GetPartyAPendingQuotesReturnType,
  type GetPendingQuotesData,
  type GetPendingQuotesOptions,
  type GetPendingQuotesParameters,
  type GetPendingQuotesQueryKey,
  type GetPendingQuotesQueryOptions,
  type GetPendingQuotesReturnType,
  type GetQuoteData,
  type GetQuoteOptions,
  type GetQuoteParameters,
  type GetQuoteQueryKey,
  type GetQuoteQueryOptions,
  type GetQuoteReturnType,
  type IsPartyALiquidatedData,
  type IsPartyALiquidatedOptions,
  type IsPartyALiquidatedParameters,
  type IsPartyALiquidatedQueryKey,
  type IsPartyALiquidatedQueryOptions,
  type IsPartyALiquidatedReturnType,
  type LockedValues,
  type PartyAOpenPositionsBatchAccount,
  type PartyAOpenPositionsBatchFailure,
  type PartyAOpenPositionsBatchResult,
  type PartyAOpenPositionsBatchSuccess,
  type Quote,
} from "./symmio-contracts/symmio";

/**
 * Allocate / deallocate slice
 * ---------------------------
 * Move a subaccount's balance between its available and allocated (tradeable)
 * balances on the SYMMIO core. The write wrappers hide the AccountLayer `_call`
 * proxy so the core attributes the call to the subaccount. `deallocate` also
 * requires a fresh Muon uPnL signature ({@link getDeallocateUpnlSig}).
 */
export {
  allocate,
  allocateMutationOptions,
  deallocate,
  deallocateMutationOptions,
  simulateAllocate,
  simulateAllocateMutationOptions,
  simulateDeallocate,
  simulateDeallocateMutationOptions,
  type AllocateParameters,
  type AllocateReturnType,
  type DeallocateParameters,
  type DeallocateReturnType,
  type SimulateAllocateParameters,
  type SimulateAllocateReturnType,
  type SimulateDeallocateParameters,
  type SimulateDeallocateReturnType,
} from "./symmio-contracts/symmio";

/**
 * Withdraw slice
 * --------------
 * The request-based withdraw system on the SYMMIO core. The write wrappers hide
 * the AccountLayer `_call` proxying where the core attributes the call to the
 * subaccount (`initiateWithdraw`, `requestCancelWithdraw`);
 * `finalizeWithdrawRequest` is permissionless and calls the core directly.
 */
export {
  OPERATIONAL_FEE_LIST_PRICE_MULTIPLIER,
  WithdrawStatus,
  approveOperationalFee,
  approveOperationalFeeAllowance,
  approveOperationalFeeAllowanceMutationOptions,
  approveOperationalFeeMutationOptions,
  createClassicWithdrawPart,
  deallocateAndInitiateWithdraw,
  deallocateAndInitiateWithdrawMutationOptions,
  encodeInitiateWithdrawCall,
  finalizeWithdrawRequest,
  finalizeWithdrawRequestMutationOptions,
  forceCancelCloseRequest,
  forceCancelCloseRequestMutationOptions,
  forceCancelQuote,
  forceCancelQuoteMutationOptions,
  getFeeForUser,
  getFeeForUserQueryKey,
  getFeeForUserQueryOptions,
  getLastWithdrawRequestId,
  getLastWithdrawRequestIdQueryKey,
  getLastWithdrawRequestIdQueryOptions,
  getOperationalFeeAllowance,
  getOperationalFeeAllowanceQueryKey,
  getOperationalFeeAllowanceQueryOptions,
  getPendingWithdrawRequests,
  getPendingWithdrawRequestsBatch,
  getPendingWithdrawRequestsBatchQueryKey,
  getPendingWithdrawRequestsBatchQueryOptions,
  getPendingWithdrawRequestsQueryKey,
  getPendingWithdrawRequestsQueryOptions,
  getWithdrawRequests,
  getWithdrawRequestsQueryKey,
  getWithdrawRequestsQueryOptions,
  getWithdrawableTime,
  getWithdrawableTimeQueryKey,
  getWithdrawableTimeQueryOptions,
  initiateWithdraw,
  initiateWithdrawMutationOptions,
  requestCancelWithdraw,
  requestCancelWithdrawMutationOptions,
  requestToCancelCloseRequest,
  requestToCancelCloseRequestMutationOptions,
  requestToCancelQuote,
  requestToCancelQuoteMutationOptions,
  simulateDeallocateAndInitiateWithdraw,
  simulateDeallocateAndInitiateWithdrawMutationOptions,
  simulateFinalizeWithdrawRequest,
  simulateFinalizeWithdrawRequestMutationOptions,
  simulateInitiateWithdraw,
  simulateInitiateWithdrawMutationOptions,
  simulateRequestCancelWithdraw,
  simulateRequestCancelWithdrawMutationOptions,
  withdraw,
  withdrawAuto,
  withdrawAutoMutationOptions,
  withdrawMutationOptions,
  type ApproveOperationalFeeAllowanceParameters,
  type ApproveOperationalFeeAllowanceReturnType,
  type ApproveOperationalFeeParameters,
  type ApproveOperationalFeeReturnType,
  type DeallocateAndInitiateWithdrawParameters,
  type DeallocateAndInitiateWithdrawReturnType,
  type FeeForUser,
  type FinalizeWithdrawRequestParameters,
  type FinalizeWithdrawRequestReturnType,
  type ForceCancelCloseRequestParameters,
  type ForceCancelCloseRequestReturnType,
  type ForceCancelQuoteParameters,
  type ForceCancelQuoteReturnType,
  type GetFeeForUserData,
  type GetFeeForUserOptions,
  type GetFeeForUserParameters,
  type GetFeeForUserQueryKey,
  type GetFeeForUserQueryOptions,
  type GetFeeForUserReturnType,
  type GetLastWithdrawRequestIdData,
  type GetLastWithdrawRequestIdOptions,
  type GetLastWithdrawRequestIdParameters,
  type GetLastWithdrawRequestIdQueryKey,
  type GetLastWithdrawRequestIdQueryOptions,
  type GetLastWithdrawRequestIdReturnType,
  type GetOperationalFeeAllowanceData,
  type GetOperationalFeeAllowanceOptions,
  type GetOperationalFeeAllowanceParameters,
  type GetOperationalFeeAllowanceQueryKey,
  type GetOperationalFeeAllowanceQueryOptions,
  type GetOperationalFeeAllowanceReturnType,
  type GetPendingWithdrawRequestsBatchData,
  type GetPendingWithdrawRequestsBatchOptions,
  type GetPendingWithdrawRequestsBatchParameters,
  type GetPendingWithdrawRequestsBatchQueryKey,
  type GetPendingWithdrawRequestsBatchQueryOptions,
  type GetPendingWithdrawRequestsBatchReturnType,
  type GetPendingWithdrawRequestsData,
  type GetPendingWithdrawRequestsOptions,
  type GetPendingWithdrawRequestsParameters,
  type GetPendingWithdrawRequestsQueryKey,
  type GetPendingWithdrawRequestsQueryOptions,
  type GetPendingWithdrawRequestsReturnType,
  type GetWithdrawRequestsData,
  type GetWithdrawRequestsOptions,
  type GetWithdrawRequestsParameters,
  type GetWithdrawRequestsQueryKey,
  type GetWithdrawRequestsQueryOptions,
  type GetWithdrawRequestsReturnType,
  type GetWithdrawableTimeData,
  type GetWithdrawableTimeOptions,
  type GetWithdrawableTimeParameters,
  type GetWithdrawableTimeQueryKey,
  type GetWithdrawableTimeQueryOptions,
  type GetWithdrawableTimeReturnType,
  type InitiateWithdrawParameters,
  type InitiateWithdrawReturnType,
  type PendingWithdrawRequestsForUser,
  type RequestCancelWithdrawParameters,
  type RequestCancelWithdrawReturnType,
  type RequestToCancelCloseRequestParameters,
  type RequestToCancelCloseRequestReturnType,
  type RequestToCancelQuoteParameters,
  type RequestToCancelQuoteReturnType,
  type SimulateDeallocateAndInitiateWithdrawParameters,
  type SimulateDeallocateAndInitiateWithdrawReturnType,
  type SimulateFinalizeWithdrawRequestParameters,
  type SimulateFinalizeWithdrawRequestReturnType,
  type SimulateInitiateWithdrawParameters,
  type SimulateInitiateWithdrawReturnType,
  type SimulateRequestCancelWithdrawParameters,
  type SimulateRequestCancelWithdrawReturnType,
  type WithdrawAutoParameters,
  type WithdrawAutoReturnType,
  type WithdrawParameters,
  type WithdrawReceiverPart,
  type WithdrawRequest,
  type WithdrawReturnType,
} from "./symmio-contracts/symmio";

/**
 * Chain config registry
 * ---------------------
 * Built-in SYMMIO deployment configs (addresses, subgraphs, solver) keyed by
 * chain id. Used internally by `createConfig`; also exposed directly.
 */
export {
  SymmioSupportedChainId,
  getChainConfig,
  getDefaultSolver,
  isChainSupported,
  listSupportedChains,
  type GaslessExecutionConfig,
  type GaslessFallback,
  type GaslessRequestContext,
  type SolverId,
  type SymmioChainConfig,
  type SymmioContractAddresses,
  type SymmioContractsVersion,
  type SymmioEnigmaNotificationsConfig,
  type SymmioGaslessConfig,
  type SymmioGaslessStatusStreamConfig,
  type SymmioInventoryConfig,
  type SymmioListingConfig,
  type SymmioMuonConfig,
  type SymmioNotificationsConfig,
  type SymmioNotificationsProtocol,
  type SymmioPriceServiceConfig,
  type SymmioPriceServiceType,
  type SymmioRasaNotificationsConfig,
  type SymmioSolverConfig,
  type SymmioSolverKind,
  type SymmioSubgraphName,
  type SymmioSubgraphUrls,
  type SymmioTpSlConfig,
} from "./core/chains";

/**
 * Enigma price service
 * --------------------
 * REST reads for mark prices, symbol metadata, symbol listings, and health
 * from the chain's configured Enigma price-service endpoint.
 */
export {
  getEnigmaPriceServiceHealth,
  getEnigmaPriceServiceHealthQueryKey,
  getEnigmaPriceServiceHealthQueryOptions,
  getEnigmaPriceServiceMetadata,
  getEnigmaPriceServiceMetadataQueryKey,
  getEnigmaPriceServiceMetadataQueryOptions,
  getEnigmaPriceServicePricesByAddresses,
  getEnigmaPriceServicePricesByAddressesQueryKey,
  getEnigmaPriceServicePricesByAddressesQueryOptions,
  getEnigmaPriceServicePricesByNames,
  getEnigmaPriceServicePricesByNamesQueryKey,
  getEnigmaPriceServicePricesByNamesQueryOptions,
  getEnigmaPriceServiceSymbolsInfo,
  getEnigmaPriceServiceSymbolsInfoQueryKey,
  getEnigmaPriceServiceSymbolsInfoQueryOptions,
  type EnigmaMetadata,
  type EnigmaMetadataByAddress,
  type EnigmaPriceData,
  type EnigmaPriceServiceHealth,
  type EnigmaPricesByAddress,
  type EnigmaPricesByName,
  type EnigmaSymbolInfo,
  type GetEnigmaPriceServiceHealthData,
  type GetEnigmaPriceServiceHealthOptions,
  type GetEnigmaPriceServiceHealthParameters,
  type GetEnigmaPriceServiceHealthQueryKey,
  type GetEnigmaPriceServiceHealthQueryOptions,
  type GetEnigmaPriceServiceHealthReturnType,
  type GetEnigmaPriceServiceMetadataData,
  type GetEnigmaPriceServiceMetadataOptions,
  type GetEnigmaPriceServiceMetadataParameters,
  type GetEnigmaPriceServiceMetadataQueryKey,
  type GetEnigmaPriceServiceMetadataQueryOptions,
  type GetEnigmaPriceServiceMetadataReturnType,
  type GetEnigmaPriceServicePricesByAddressesData,
  type GetEnigmaPriceServicePricesByAddressesOptions,
  type GetEnigmaPriceServicePricesByAddressesParameters,
  type GetEnigmaPriceServicePricesByAddressesQueryKey,
  type GetEnigmaPriceServicePricesByAddressesQueryOptions,
  type GetEnigmaPriceServicePricesByAddressesReturnType,
  type GetEnigmaPriceServicePricesByNamesData,
  type GetEnigmaPriceServicePricesByNamesOptions,
  type GetEnigmaPriceServicePricesByNamesParameters,
  type GetEnigmaPriceServicePricesByNamesQueryKey,
  type GetEnigmaPriceServicePricesByNamesQueryOptions,
  type GetEnigmaPriceServicePricesByNamesReturnType,
  type GetEnigmaPriceServiceSymbolsInfoData,
  type GetEnigmaPriceServiceSymbolsInfoOptions,
  type GetEnigmaPriceServiceSymbolsInfoParameters,
  type GetEnigmaPriceServiceSymbolsInfoQueryKey,
  type GetEnigmaPriceServiceSymbolsInfoQueryOptions,
  type GetEnigmaPriceServiceSymbolsInfoReturnType,
} from "./price-service/enigma";

/**
 * Notifications stream
 * --------------------
 * `watchNotifications` subscribes to the chain's notifications WebSocket and
 * delivers normalized, classified position/quote state notifications. The
 * reconnecting-socket primitive underneath stays internal; `SocketStatus` is the
 * connection state it reports.
 */
export {
  ActionStatus,
  NotificationType,
  buildRasaSubscribeMessage,
  buildSubscribeMessage,
  classifyNotification,
  normalizeListingNotification,
  normalizeNotification,
  parseNotificationFrame,
  watchListingNotifications,
  watchNotificationEnvelopes,
  watchNotifications,
  type BuildSubscribeMessageParameters,
  type EnigmaNotificationEnvelope,
  type EnigmaNotificationFrame,
  type ListingNotification,
  type Notification,
  type NotificationEnvelopeSubscription,
  type RawEnigmaPositionNotification,
  type RawPositionNotification,
  type RawRasaPositionNotification,
  type Unwatch,
  type WatchListingNotificationsParameters,
  type WatchNotificationEnvelopesParameters,
  type WatchNotificationsParameters,
} from "./websocket/notifications";
export type { SocketStatus } from "./websocket/socket";

/**
 * Price-service stream
 * --------------------
 * `watchPrices` is the provider-agnostic entry point: it subscribes to whichever
 * live feed serves the resolved solver and delivers `MarkPriceTick` batches, so
 * a positions table or trade ticket never branches on provider.
 *
 * `watchEnigmaPrices` / `watchBinancePrices` are the provider-specific twins for
 * callers that already know their source. All are broadcast-only — no subscribe
 * message; watchers sharing the same `wsUrl` share one socket, and a per-watcher
 * `names` filter is applied after parsing so filters never starve siblings.
 */
/**
 * GasLessQ status stream
 *
 * `watchGaslessRequest` subscribes to one relayer workflow over the gateway's
 * status WebSocket: the subscribe snapshot, then every stored change, each
 * carrying complete state. It opens a socket and nothing else — the stream is
 * optional and off unless a deployment sets `gasless.statusStream.enabled`, so
 * pair it with the polling read (`getGaslessRequestQueryOptions`) and poll
 * whenever `onStatusChange` reports anything but `"live"`. Ask
 * `supportsGaslessStatusStream` first to skip the attempt entirely on a
 * deployment that cannot stream.
 */
export { type GaslessStatusTransport } from "./gasless/observe-gasless-request";
export {
  supportsGaslessStatusStream,
  watchGaslessRequest,
  type GaslessRequestStreamUpdate,
  type GaslessStreamStatus,
  type GaslessStreamStatusDetail,
  type UnwatchGaslessRequest,
  type WatchGaslessRequestParameters,
} from "./websocket/gasless";

export {
  parseBinancePriceFrame,
  parsePriceFrame,
  watchBinancePrices,
  watchEnigmaPrices,
  watchPrices,
  type EnigmaPriceTick,
  type RawEnigmaPriceFrame,
  type WatchBinancePricesParameters,
  type WatchEnigmaPricesParameters,
  type WatchPricesParameters,
} from "./websocket/prices";
/**
 * Mark prices
 * -----------
 * `getMarkPrices` reads a one-shot snapshot from whichever price provider serves
 * the resolved solver — Enigma's lowcap service, or Binance USD-M Futures for
 * major markets. The provider is derived from `{ chainId, solverId }` via
 * `solver.priceService ?? chain.priceService`; it is never selected per call.
 *
 * `MarkPriceTick` is a discriminated union on `provider`: read `name` /
 * `markPrice` without narrowing, and narrow to reach provider-specific fields
 * such as Binance's `indexPrice`.
 */
/**
 * Binance-only price reads
 * ------------------------
 * The provider-specific twins of the Enigma price-service family, for callers
 * that already know their source. Each throws `UNSUPPORTED_BY_PRICE_SERVICE`
 * when the resolved provider is not Binance.
 */
export {
  getBinanceHealth,
  getBinanceHealthQueryKey,
  getBinanceHealthQueryOptions,
  getBinancePremiumIndex,
  getBinancePremiumIndexQueryKey,
  getBinancePremiumIndexQueryOptions,
  getBinanceSymbolsInfo,
  getBinanceSymbolsInfoQueryKey,
  getBinanceSymbolsInfoQueryOptions,
} from "./price-service/binance";
export type {
  BinanceExchangeSymbol,
  GetBinanceHealthData,
  GetBinanceHealthOptions,
  GetBinanceHealthParameters,
  GetBinanceHealthQueryKey,
  GetBinanceHealthQueryOptions,
  GetBinanceHealthReturnType,
  GetBinancePremiumIndexData,
  GetBinancePremiumIndexOptions,
  GetBinancePremiumIndexParameters,
  GetBinancePremiumIndexQueryKey,
  GetBinancePremiumIndexQueryOptions,
  GetBinancePremiumIndexReturnType,
  GetBinanceSymbolsInfoData,
  GetBinanceSymbolsInfoOptions,
  GetBinanceSymbolsInfoParameters,
  GetBinanceSymbolsInfoQueryKey,
  GetBinanceSymbolsInfoQueryOptions,
  GetBinanceSymbolsInfoReturnType,
  RawBinanceExchangeInfo,
  RawBinanceMarkPriceFrame,
  RawBinancePremiumIndexRow,
} from "./price-service/binance";
export { getMarkPrices, getMarkPricesQueryKey, getMarkPricesQueryOptions } from "./price-service/get-mark-prices";
export type {
  GetMarkPricesData,
  GetMarkPricesOptions,
  GetMarkPricesParameters,
  GetMarkPricesQueryKey,
  GetMarkPricesQueryOptions,
  GetMarkPricesReturnType,
} from "./price-service/get-mark-prices";
export type {
  BinanceMarkPriceTick,
  EnigmaMarkPriceTick,
  MarkPriceTick,
  NormalizedMarkPriceByProvider,
} from "./price-service/types";
/**
 * Notifications search
 * --------------------
 * `searchNotifications` is one interface over both solver kinds, dispatched by
 * the resolved `solverId`: an **enigma** solver hits the notification service
 * (`POST /api/v1/search`, a free-form equality filter over stored documents),
 * while a **rasa** solver hits its own position-state endpoint. The result is a
 * per-kind union ({@link NotificationSearchResult}) — pass a literal `solverId`
 * to narrow it, or branch on the returned `kind`. The REST counterpart to the
 * live `watchNotifications` stream.
 */
export {
  searchNotifications,
  searchNotificationsQueryKey,
  searchNotificationsQueryOptions,
  type EnigmaNotificationSearchResult,
  type NotificationDocument,
  type NotificationQueryValue,
  type NotificationSearchField,
  type NotificationSearchFilter,
  type NotificationSearchResult,
  type NotificationSearchResultByKind,
  type RasaNotificationSearchResult,
  type SearchNotificationsData,
  type SearchNotificationsOptions,
  type SearchNotificationsParameters,
  type SearchNotificationsQueryKey,
  type SearchNotificationsQueryOptions,
  type SearchNotificationsReturnType,
} from "./notifications";

/**
 * Markets
 * -------
 * Fetch tradable markets from the chain's solver `/contract-symbols` endpoint.
 */
export {
  getMarkets,
  getMarketsQueryKey,
  getMarketsQueryOptions,
  type EnigmaMarket,
  type GetMarketsData,
  type GetMarketsOptions,
  type GetMarketsParameters,
  type GetMarketsQueryKey,
  type GetMarketsQueryOptions,
  type GetMarketsReturnType,
  type Market,
  type NormalizedMarketByKind,
  type RasaMarket,
} from "./solvers/markets";

export {
  getSolverCapabilities,
  supportsGroupClose,
  supportsLimitOrder,
  type SolverCapabilities,
} from "./solvers/capabilities";

export {
  limitOpenAuto,
  limitOpenAutoMutationOptions,
  prepareLimitOpenParams,
  type PrepareLimitOpenParameters,
} from "./solvers/limit-open";

export {
  limitCloseAuto,
  limitCloseAutoMutationOptions,
  prepareLimitCloseParams,
  type PrepareLimitCloseParameters,
} from "./solvers/limit-close";

export {
  checkForceCloseEligibility,
  checkForceClosePriceReached,
  findForceCloseWindow,
  forceCloseAuto,
  forceCloseAutoMutationOptions,
  forceClosePosition,
  forceClosePositionMutationOptions,
  getForceCloseParams,
  getForceCloseParamsQueryKey,
  getForceCloseParamsQueryOptions,
  previewForceClosePrice,
  type ForceCloseAutoParameters,
  type ForceCloseAutoReturnType,
  type ForceCloseEligibility,
  type ForceCloseIneligibleReason,
  type ForceCloseParams,
  type ForceClosePositionParameters,
  type ForceClosePositionReturnType,
  type ForceCloseWindow,
  type GetForceCloseParametersParameters,
  type GetForceCloseParametersReturnType,
  type GetForceCloseParamsData,
  type GetForceCloseParamsOptions,
  type GetForceCloseParamsQueryKey,
  type GetForceCloseParamsQueryOptions,
} from "./solvers/force-close";

/**
 * Funding info
 * ------------
 * Fetch per-market funding rates (next-epoch long/short), next funding time,
 * and epoch length from the chain's solver `/get_funding_info` endpoint. Rates
 * are plain per-epoch decimal fractions (×100 for a percentage); a positive
 * rate receives funding, a negative rate pays. {@link projectFundingRate}
 * extrapolates a per-epoch rate over a day window (linear, non-compounded).
 */
export {
  ESTIMATED_PRICE_MIN_TOLERANCE,
  calculatePriceImpact,
  getEstimatedPrice,
  getEstimatedPriceQueryKey,
  getEstimatedPriceQueryOptions,
  supportsEstimatedPrice,
  toEstimatedPrice,
  type CalculatePriceImpactParameters,
  type EstimatedPriceEntry,
  type GetEstimatedPriceData,
  type GetEstimatedPriceOptions,
  type GetEstimatedPriceParameters,
  type GetEstimatedPriceQueryKey,
  type GetEstimatedPriceQueryOptions,
  type GetEstimatedPriceReturnType,
  type SupportsEstimatedPriceParameters,
} from "./solvers/estimated-price";
export {
  getFundingInfo,
  getFundingInfoQueryKey,
  getFundingInfoQueryOptions,
  projectFundingRate,
  toMarketFundingInfo,
  type EnigmaMarketFundingInfo,
  type GetFundingInfoData,
  type GetFundingInfoOptions,
  type GetFundingInfoParameters,
  type GetFundingInfoQueryKey,
  type GetFundingInfoQueryOptions,
  type GetFundingInfoReturnType,
  type MarketFundingInfo,
  type NormalizedFundingInfoByKind,
  type ProjectFundingRateParameters,
  type RasaMarketFundingInfo,
} from "./solvers/funding-info";
export {
  getRevenueRecords,
  getRevenueRecordsQueryKey,
  getRevenueRecordsQueryOptions,
  toRevenueRecord,
  type GetRevenueRecordsData,
  type GetRevenueRecordsOptions,
  type GetRevenueRecordsParameters,
  type GetRevenueRecordsQueryKey,
  type GetRevenueRecordsQueryOptions,
  type GetRevenueRecordsReturnType,
  type SolverRevenueRecord,
} from "./solvers/revenue-records";
export {
  getSymbols,
  getSymbolsQueryKey,
  getSymbolsQueryOptions,
  toSolverSymbols,
  type GetSymbolsData,
  type GetSymbolsOptions,
  type GetSymbolsParameters,
  type GetSymbolsQueryKey,
  type GetSymbolsQueryOptions,
  type GetSymbolsReturnType,
  type SolverSymbol,
  type SymbolStateFilter,
  type SymbolValidityFilter,
} from "./solvers/symbols";
export {
  getTradeVolume,
  getTradeVolumeQueryKey,
  getTradeVolumeQueryOptions,
  toSolverDailyVolume,
  type GetTradeVolumeData,
  type GetTradeVolumeOptions,
  type GetTradeVolumeParameters,
  type GetTradeVolumeQueryKey,
  type GetTradeVolumeQueryOptions,
  type GetTradeVolumeReturnType,
  type SolverDailyVolume,
} from "./solvers/trade-volume";

/**
 * Rasa-only solver reads
 * ----------------------
 * Endpoints only the `rasa` solver kind exposes: solver-side balance info,
 * partyA uPnL, global open interest, symbol price range, position-state and
 * notification searches, single error-code lookup, and readiness. Each action
 * throws a typed `UNSUPPORTED_BY_SOLVER` `SymmError` when the resolved solver
 * is not a `rasa` solver.
 */
export {
  getErrorMessage,
  getErrorMessageQueryKey,
  getErrorMessageQueryOptions,
  type GetErrorMessageData,
  type GetErrorMessageOptions,
  type GetErrorMessageParameters,
  type GetErrorMessageQueryKey,
  type GetErrorMessageQueryOptions,
  type GetErrorMessageReturnType,
} from "./solvers/get-error-message";
export {
  getPartyAUpnl,
  getPartyAUpnlQueryKey,
  getPartyAUpnlQueryOptions,
  type GetPartyAUpnlData,
  type GetPartyAUpnlOptions,
  type GetPartyAUpnlParameters,
  type GetPartyAUpnlQueryKey,
  type GetPartyAUpnlQueryOptions,
  type GetPartyAUpnlReturnType,
} from "./solvers/get-party-a-upnl";
export {
  getSolverBalanceInfo,
  getSolverBalanceInfoQueryKey,
  getSolverBalanceInfoQueryOptions,
  type GetSolverBalanceInfoData,
  type GetSolverBalanceInfoOptions,
  type GetSolverBalanceInfoParameters,
  type GetSolverBalanceInfoQueryKey,
  type GetSolverBalanceInfoQueryOptions,
  type GetSolverBalanceInfoReturnType,
} from "./solvers/get-solver-balance-info";
export {
  getSolverInfo,
  getSolverInfoQueryKey,
  getSolverInfoQueryOptions,
  type EnigmaSolverInfo,
  type EnigmaSwapGasFee,
  type GetSolverInfoData,
  type GetSolverInfoOptions,
  type GetSolverInfoParameters,
  type GetSolverInfoQueryKey,
  type GetSolverInfoQueryOptions,
  type GetSolverInfoReturnType,
} from "./solvers/get-solver-info";
export {
  getSolverOpenInterest,
  getSolverOpenInterestQueryKey,
  getSolverOpenInterestQueryOptions,
  type GetSolverOpenInterestData,
  type GetSolverOpenInterestOptions,
  type GetSolverOpenInterestParameters,
  type GetSolverOpenInterestQueryKey,
  type GetSolverOpenInterestQueryOptions,
  type GetSolverOpenInterestReturnType,
} from "./solvers/get-solver-open-interest";
export {
  getSolverPriceRange,
  getSolverPriceRangeQueryKey,
  getSolverPriceRangeQueryOptions,
  type GetSolverPriceRangeData,
  type GetSolverPriceRangeOptions,
  type GetSolverPriceRangeParameters,
  type GetSolverPriceRangeQueryKey,
  type GetSolverPriceRangeQueryOptions,
  type GetSolverPriceRangeReturnType,
} from "./solvers/get-solver-price-range";
export {
  getSolverReadiness,
  getSolverReadinessQueryKey,
  getSolverReadinessQueryOptions,
  type GetSolverReadinessData,
  type GetSolverReadinessOptions,
  type GetSolverReadinessParameters,
  type GetSolverReadinessQueryKey,
  type GetSolverReadinessQueryOptions,
  type GetSolverReadinessReturnType,
} from "./solvers/get-solver-readiness";
export {
  getStaticSolverFees,
  getStaticSolverFeesQueryKey,
  getStaticSolverFeesQueryOptions,
  type GetStaticSolverFeesData,
  type GetStaticSolverFeesOptions,
  type GetStaticSolverFeesParameters,
  type GetStaticSolverFeesQueryKey,
  type GetStaticSolverFeesQueryOptions,
  type GetStaticSolverFeesReturnType,
  type MarketStaticSolverFees,
} from "./solvers/get-static-solver-fees";
export { type StaticSolverFeesMarket } from "./solvers/shared/resolvers/resolve-solver-info";
export { calculateStaticSolverFees, type StaticSolverFees } from "./solvers/shared/static-solver-fees";
export type {
  BalanceInfoResponseSchema,
  BothUpnlData,
  NotificationsSearchResponseSchema,
  OpenInterestResponseSchema,
  PositionStateResponseSchema,
  PositionsStateOutputSchema,
  ReadinessResponseSchema,
  StatusResponse,
  SymbolPriceRangeInputSchema,
  UpnlData,
} from "./solvers/types/generated/rasa-solver";

/**
 * Market info (solver)
 * --------------------
 * Per-market 24h trading volume and lifetime value from the chain's solver,
 * plus the aggregate totals across every market. Dollar amounts are plain
 * numbers as the solver reports them; no decimal scaling.
 */
export {
  getMarketInfo,
  getMarketInfoQueryKey,
  getMarketInfoQueryOptions,
  type EnigmaMarketInfo,
  type GetMarketInfoData,
  type GetMarketInfoOptions,
  type GetMarketInfoParameters,
  type GetMarketInfoQueryKey,
  type GetMarketInfoQueryOptions,
  type GetMarketInfoReturnType,
  type MarketInfo,
  type MarketVolume,
  type NormalizedMarketInfoByKind,
  type RasaMarketInfo,
  type RasaMarketInfoRow,
} from "./solvers/market-info";

/**
 * Locked params
 * -------------
 * Fetch solver lock percentages for a market/leverage pair.
 */
export {
  getLockedParams,
  getLockedParamsQueryKey,
  getLockedParamsQueryOptions,
  type GetLockedParamsData,
  type GetLockedParamsOptions,
  type GetLockedParamsParameters,
  type GetLockedParamsQueryKey,
  type GetLockedParamsQueryOptions,
  type GetLockedParamsReturnType,
  type SolverLockedParams,
} from "./solvers/locked-params";

/**
 * Notional cap (available liquidity)
 * ----------------------------------
 * Fetch the solver's per-market notional cap and remaining available liquidity
 * (`availableToLong`, `availableToShort`, …). Dollar amounts are surfaced as
 * plain numbers with no scaling. {@link checkNotionalCap} gates a candidate
 * open trade against the chosen side's available liquidity.
 */
export {
  checkNotionalCap,
  getNotionalCapAll,
  getNotionalCapAllQueryKey,
  getNotionalCapAllQueryOptions,
  getNotionalCapBySymbolId,
  getNotionalCapBySymbolIdQueryKey,
  getNotionalCapBySymbolIdQueryOptions,
  getNotionalCapPage,
  getNotionalCapPageQueryKey,
  getNotionalCapPageQueryOptions,
  getOpenInterestBySymbolId,
  getOpenInterestBySymbolIdQueryKey,
  getOpenInterestBySymbolIdQueryOptions,
  type CheckNotionalCapInputs,
  type CheckNotionalCapResult,
  type EnigmaNotionalCap,
  type GetNotionalCapAllData,
  type GetNotionalCapAllOptions,
  type GetNotionalCapAllParameters,
  type GetNotionalCapAllQueryKey,
  type GetNotionalCapAllQueryOptions,
  type GetNotionalCapAllReturnType,
  type GetNotionalCapBySymbolIdData,
  type GetNotionalCapBySymbolIdOptions,
  type GetNotionalCapBySymbolIdParameters,
  type GetNotionalCapBySymbolIdQueryKey,
  type GetNotionalCapBySymbolIdQueryOptions,
  type GetNotionalCapBySymbolIdReturnType,
  type GetNotionalCapPageData,
  type GetNotionalCapPageOptions,
  type GetNotionalCapPageParameters,
  type GetNotionalCapPageQueryKey,
  type GetNotionalCapPageQueryOptions,
  type GetNotionalCapPageReturnType,
  type GetOpenInterestBySymbolIdData,
  type GetOpenInterestBySymbolIdOptions,
  type GetOpenInterestBySymbolIdParameters,
  type GetOpenInterestBySymbolIdQueryKey,
  type GetOpenInterestBySymbolIdQueryOptions,
  type GetOpenInterestBySymbolIdReturnType,
  type MarketNotionalCap,
  type NormalizedNotionalCapByKind,
  type RasaNotionalCap,
} from "./solvers/notional-cap";

/**
 * Solver error codes
 * ------------------
 * Fetch the solver's `/error_codes` map to resolve the numeric `errorCode`
 * reported on a failed open/close notification to a human-readable message.
 */
export {
  getSolverErrorCodes,
  getSolverErrorCodesQueryKey,
  getSolverErrorCodesQueryOptions,
  type GetSolverErrorCodesData,
  type GetSolverErrorCodesOptions,
  type GetSolverErrorCodesParameters,
  type GetSolverErrorCodesQueryKey,
  type GetSolverErrorCodesQueryOptions,
  type GetSolverErrorCodesReturnType,
} from "./solvers/error-codes";

/**
 * Muon attestation structs mirrored from the SYMMIO diamond
 * ---------------------------------------------------------
 * The contract-ready tuples the Muon assemblers below produce.
 * {@link SingleUpnlSig} (uPnL only) is exported with the AccountLayer slice.
 */
export type { HighLowPriceSig, SingleUpnlAndPriceSig } from "./symmio-contracts/symmio";

/**
 * Muon oracle service
 * -------------------
 * Fetch the Muon attestations the contracts require, assembled into
 * contract-ready structs (`SingleUpnlSig` for `removeMargin`,
 * `SingleUpnlAndPriceSig` for `sendQuote`, `HighLowPriceSig` for force-close).
 * The gateway is a query-param REST endpoint with no OpenAPI spec, so its
 * request/response types are hand-written.
 */
export {
  MUON_APP,
  MUON_METHOD_PARTY_A_OVERVIEW,
  MUON_METHOD_PRICE,
  MUON_METHOD_PRICE_RANGE,
  MUON_METHOD_SETTLE_UPNL,
  MUON_METHOD_UPNL_A,
  MUON_METHOD_UPNL_A_WITH_SYMBOL_PRICE,
  MUON_METHOD_UPNL_B,
  MUON_METHOD_UPNL_PAIR,
  MUON_METHOD_UPNL_WITH_SYMBOL_PRICE,
  // uPnl_A assembled into the contract-ready SingleUpnlSig (for removeMargin)
  getDeallocateUpnlSig,
  getDeallocateUpnlSigQueryKey,
  getDeallocateUpnlSigQueryOptions,
  // priceRange assembled into the contract-ready HighLowPriceSig (for force-close)
  getForceClosePriceSig,
  getForceClosePriceSigQueryKey,
  getForceClosePriceSigQueryOptions,
  getMuonPartyAOverview,
  getMuonPartyAOverviewQueryKey,
  getMuonPartyAOverviewQueryOptions,
  getMuonPrice,
  getMuonPriceQueryKey,
  getMuonPriceQueryOptions,
  getMuonPriceRange,
  getMuonPriceRangeQueryKey,
  getMuonPriceRangeQueryOptions,
  getMuonSettleUpnl,
  getMuonSettleUpnlQueryKey,
  getMuonSettleUpnlQueryOptions,
  getMuonUpnl,
  // Muon services — raw normalized attestations (one per documented method)
  getMuonUpnlA,
  getMuonUpnlAQueryKey,
  getMuonUpnlAQueryOptions,
  getMuonUpnlAWithSymbolPrice,
  getMuonUpnlAWithSymbolPriceQueryKey,
  getMuonUpnlAWithSymbolPriceQueryOptions,
  getMuonUpnlB,
  getMuonUpnlBQueryKey,
  getMuonUpnlBQueryOptions,
  getMuonUpnlQueryKey,
  getMuonUpnlQueryOptions,
  getMuonUpnlWithSymbolPrice,
  getMuonUpnlWithSymbolPriceQueryKey,
  getMuonUpnlWithSymbolPriceQueryOptions,
  // uPnl_A_withSymbolPrice assembled into the contract-ready SingleUpnlAndPriceSig (for sendQuote)
  getSendQuoteUpnlSig,
  getSendQuoteUpnlSigQueryKey,
  getSendQuoteUpnlSigQueryOptions,
  type GetDeallocateUpnlSigData,
  type GetDeallocateUpnlSigOptions,
  type GetDeallocateUpnlSigParameters,
  type GetDeallocateUpnlSigQueryKey,
  type GetDeallocateUpnlSigQueryOptions,
  type GetDeallocateUpnlSigReturnType,
  type GetForceClosePriceSigData,
  type GetForceClosePriceSigOptions,
  type GetForceClosePriceSigParameters,
  type GetForceClosePriceSigQueryKey,
  type GetForceClosePriceSigQueryOptions,
  type GetForceClosePriceSigReturnType,
  type GetMuonPartyAOverviewData,
  type GetMuonPartyAOverviewOptions,
  type GetMuonPartyAOverviewParameters,
  type GetMuonPartyAOverviewQueryKey,
  type GetMuonPartyAOverviewQueryOptions,
  type GetMuonPartyAOverviewReturnType,
  type GetMuonPriceData,
  type GetMuonPriceOptions,
  type GetMuonPriceParameters,
  type GetMuonPriceQueryKey,
  type GetMuonPriceQueryOptions,
  type GetMuonPriceRangeData,
  type GetMuonPriceRangeOptions,
  type GetMuonPriceRangeParameters,
  type GetMuonPriceRangeQueryKey,
  type GetMuonPriceRangeQueryOptions,
  type GetMuonPriceRangeReturnType,
  type GetMuonPriceReturnType,
  type GetMuonSettleUpnlData,
  type GetMuonSettleUpnlOptions,
  type GetMuonSettleUpnlParameters,
  type GetMuonSettleUpnlQueryKey,
  type GetMuonSettleUpnlQueryOptions,
  type GetMuonSettleUpnlReturnType,
  type GetMuonUpnlAData,
  type GetMuonUpnlAOptions,
  type GetMuonUpnlAParameters,
  type GetMuonUpnlAQueryKey,
  type GetMuonUpnlAQueryOptions,
  type GetMuonUpnlAReturnType,
  type GetMuonUpnlAWithSymbolPriceData,
  type GetMuonUpnlAWithSymbolPriceOptions,
  type GetMuonUpnlAWithSymbolPriceParameters,
  type GetMuonUpnlAWithSymbolPriceQueryKey,
  type GetMuonUpnlAWithSymbolPriceQueryOptions,
  type GetMuonUpnlAWithSymbolPriceReturnType,
  type GetMuonUpnlBData,
  type GetMuonUpnlBOptions,
  type GetMuonUpnlBParameters,
  type GetMuonUpnlBQueryKey,
  type GetMuonUpnlBQueryOptions,
  type GetMuonUpnlBReturnType,
  type GetMuonUpnlData,
  type GetMuonUpnlOptions,
  type GetMuonUpnlParameters,
  type GetMuonUpnlQueryKey,
  type GetMuonUpnlQueryOptions,
  type GetMuonUpnlReturnType,
  type GetMuonUpnlWithSymbolPriceData,
  type GetMuonUpnlWithSymbolPriceOptions,
  type GetMuonUpnlWithSymbolPriceParameters,
  type GetMuonUpnlWithSymbolPriceQueryKey,
  type GetMuonUpnlWithSymbolPriceQueryOptions,
  type GetMuonUpnlWithSymbolPriceReturnType,
  type GetSendQuoteUpnlSigData,
  type GetSendQuoteUpnlSigOptions,
  type GetSendQuoteUpnlSigParameters,
  type GetSendQuoteUpnlSigQueryKey,
  type GetSendQuoteUpnlSigQueryOptions,
  type GetSendQuoteUpnlSigReturnType,
  type MuonAttestationBase,
  type MuonRawResult,
  type MuonResponse,
} from "./muon";

/**
 * Shared types & query helpers
 * ----------------------------
 * Parameter-helper types (mirroring wagmi's conventions), the query-key filter
 * used by the options factories, and value helpers for prices, percents and
 * collateral ↔ 18-decimal Core unit conversion.
 */
export type {
  ChainIdParameter,
  Compute,
  ConfigKeyParameter,
  DeepPartial,
  ExactPartial,
  FromParameter,
  GaslessIdempotencyKeyParameter,
  GaslessWriteOptions,
  GaslessWriteParameter,
  ReadSolverParameter,
  SimulateBeforeWriteParameter,
  SolverIdParameter,
  WriteContractParameter,
  WriteSolverParameter,
} from "./shared/types/properties";
export type { QueryParameter, SymmioQueryOptions } from "./shared/types/query";
export { collateralToCore18, core18ToCollateral, type Core18ToCollateralOptions } from "./shared/utils/core-units";
export { sharePercent } from "./shared/utils/percent";
export { decimalPriceToWei } from "./shared/utils/price";
export { filterQueryOptions } from "./shared/utils/query";
export { shouldSimulateBeforeWrite } from "./shared/utils/simulate-before-write";
export { isValidSlippage, type IsValidSlippageParameters } from "./shared/utils/slippage-bounds";

/**
 * Errors
 * ------
 * `SymmError` is the base class for SDK-level failures (unknown chain, missing
 * wallet resolver, validation). On-chain failures surface as viem's native
 * errors and are not wrapped.
 */
export { SymmApiError, SymmError, type SymmErrorKind } from "./shared/errors/symm-error";

/**
 * InstantLayer v2 (lowcap) — Instant Open
 * ---------------------------------------
 * Lowcap instant-open flow: trade math, calldata encoders, EIP-712 signed
 * operations, hedger HTTP wrapper, and three action layers — pure primitive
 * (`instantOpen`), wizard (`prepareInstantOpenParams`), and auto convenience
 * (`instantOpenAuto`).
 */
export {
  // selectors
  ADD_MARGIN_TO_NEXT_VA_SELECTOR,
  // eip712
  INSTANT_LAYER_EIP712_DOMAIN_NAME,
  INSTANT_LAYER_EIP712_DOMAIN_VERSION,
  INSTANT_TRADE_REQUIRED_SELECTORS,
  LEGACY_INSTANT_TRADE_REQUIRED_SELECTORS,
  // trade math
  MARKET_ORDER_DEADLINE_SECONDS,
  // types / constants
  ORDER_TYPE_MARKET,
  REQUEST_TO_CLOSE_POSITION_SELECTOR,
  SEND_QUOTE_SELECTOR,
  SEND_QUOTE_WITH_AFFILIATE_AND_DATA_SELECTOR,
  SHORT_FUNDING_BUFFER_PERCENT,
  SIGNED_OPERATION_TYPES,
  VIRTUAL_ACCOUNT_ISOLATION_TYPE,
  // calldata
  ZERO_UPNL_SIG,
  buildQuoteMetadata,
  // operations
  buildSignedOperation,
  // trade math — spendable margin for the Max chip (fee + slippage shave)
  calculateAvailableInstantOpenMargin,
  calculateExpectedSettlementLoss,
  calculateMargin,
  calculateSolverFees,
  calculateTradeParams,
  computePlatformFee,
  computePlatformFeeLegs,
  deriveAutoSlippage,
  encodeAddMarginToNextVA,
  encodeSendQuote,
  encodeSendQuoteWithAffiliateAndData,
  formatSignedOperationPayload,
  generateSalt,
  getFakeSendQuoteMuonSignature,
  getInstantLayerEip712Domain,
  getInstantOpenFees,
  getInstantOpenFeesQueryKey,
  getInstantOpenFeesQueryOptions,
  // instant-open reads (off-chain hedger)
  getInstantOpenQuoteId,
  getInstantOpenQuoteIdQueryKey,
  getInstantOpenQuoteIdQueryOptions,
  getInstantOpenStatus,
  getInstantOpenStatusQueryKey,
  getInstantOpenStatusQueryOptions,
  getInstantOpens,
  getInstantOpensQueryKey,
  getInstantOpensQueryOptions,
  getInstantTradeRequiredSelectors,
  getMarketOrderDeadline,
  // instantOpen — wizard (auto-fetches missing inputs)
  getPrepareInstantOpenParamsQueryKey,
  // instantOpen — primitive (all inputs required, no fetching)
  instantOpen,
  instantOpenAuto,
  instantOpenAutoMutationOptions,
  instantOpenMutationOptions,
  isolationTypeForSide,
  prepareInstantOpen,
  prepareInstantOpenParams,
  prepareInstantOpenParamsQueryOptions,
  // resolvers (sub-units used by the wizard)
  resolveFeeRates,
  resolveLockedParams,
  resolveMarkPrice,
  resolveMarket,
  // hedger api
  sendInstantOpen,
  sendQuoteUpnlSigFlexRange,
  sendRasaInstantOpen,
  signAndFormatInstantOperation,
  signSignedOperation,
  submitPreparedInstantOpen,
  toWeiBigInt,
  // quote constraints — pre-submit validation against market caps/floors
  validateInstantOpenAgainstMarket,
  // instant-open fee-preview types
  type BaseInstantOpenFees,
  type BuildSignedOperationParameters,
  type CalculateAvailableInstantOpenMarginParameters,
  type CalculateMarginParameters,
  type CalculateTradeParamsParameters,
  type CalculateTradeParamsReturnType,
  type ComputePlatformFeeRates,
  type EncodeAddMarginToNextVAParameters,
  type EncodeSendQuoteParameters,
  type EncodeSendQuoteWithAffiliateAndDataParameters,
  type EnigmaInstantOpen,
  type EnigmaInstantOpenFees,
  type EnigmaInstantOpenResult,
  type FlexField,
  type FullBalanceFunding,
  type GetInstantOpenFeesData,
  type GetInstantOpenFeesOptions,
  type GetInstantOpenFeesParameters,
  type GetInstantOpenFeesQueryKey,
  type GetInstantOpenFeesQueryOptions,
  type GetInstantOpenFeesReturnType,
  // instant-open read types
  type GetInstantOpenQuoteIdData,
  type GetInstantOpenQuoteIdOptions,
  type GetInstantOpenQuoteIdParameters,
  type GetInstantOpenQuoteIdQueryKey,
  type GetInstantOpenQuoteIdQueryOptions,
  type GetInstantOpenQuoteIdReturnType,
  type GetInstantOpenStatusData,
  type GetInstantOpenStatusOptions,
  type GetInstantOpenStatusParameters,
  type GetInstantOpenStatusQueryKey,
  type GetInstantOpenStatusQueryOptions,
  type GetInstantOpenStatusReturnType,
  type GetInstantOpensData,
  type GetInstantOpensOptions,
  type GetInstantOpensParameters,
  type GetInstantOpensQueryKey,
  type GetInstantOpensQueryOptions,
  type GetInstantOpensReturnType,
  type InstantOpenAutoReturnType,
  type InstantOpenConstraintFields,
  type InstantOpenEstimateMetadata,
  type InstantOpenLockedParams,
  type InstantOpenMargin,
  type InstantOpenMarketData,
  type InstantOpenOrder,
  type InstantOpenParameters,
  type InstantOpenResultByKind,
  type InstantOpenReturnType,
  type InstantOpenSubmitGuard,
  type InstantOperationPayload,
  type NormalizedInstantOpenByKind,
  type OpenEstimateStatus,
  type PendingInstantOpen,
  type PlatformFeeLegs,
  type PrepareInstantOpenParameters,
  type PrepareInstantOpenParamsData,
  type PrepareInstantOpenParamsOptions,
  type PrepareInstantOpenParamsQueryKey,
  type PrepareInstantOpenParamsQueryOptions,
  type PrepareInstantOpenParamsReturnType,
  type PreparedInstantOpen,
  type QuoteConstraintViolation,
  type RasaInstantOpen,
  type RasaInstantOpenFees,
  type RasaInstantOpenResult,
  type ReplayAttackHeader,
  type ResolveFeeRatesParameters,
  type ResolveLockedParamsParameters,
  type ResolveMarkPriceParameters,
  type ResolveMarketParameters,
  type ResolvedLockedParams,
  type ResolvedMarket,
  type SendInstantOpenParameters,
  type SendInstantOpenReturnType,
  type SendQuoteUpnlSigFlexRange,
  type SendRasaInstantOpenParameters,
  type SendRasaInstantOpenReturnType,
  type SignAndFormatInstantOperationParameters,
  type SignedOperation,
  type SignedOperationPayload,
  type SolverFeeCaps,
  type SolverFees,
  type SubmitPreparedInstantOpenParameters,
  type UpnlSig,
  type ValidateInstantOpenAgainstMarketParameters,
  type ValidateInstantOpenAgainstMarketReturnType,
  type VirtualAccountIsolationType,
} from "./solvers/instant-open";

/**
 * Solver close fee (time-decaying)
 * --------------------------------
 * The solver charges more to close a freshly opened position; the rate decays
 * from `hedgerFeeCloseEarlyRate` to the standard `hedgerFeeClose` over the
 * market's thresholds. Those rates are flat fields on every `SolverSymbol`, so
 * a symbol satisfies `SolverCloseFeeRates` — pass it straight to
 * `getSolverCloseFeeRate` / `calculateSolverCloseFee` with a holding time.
 */
export {
  calculateSolverCloseFee,
  getSolverCloseFeeRate,
  toThresholdSeconds,
  type SolverCloseFeeRates,
} from "./solvers/shared/solver-close-fee";

/**
 * Instant-trade delegation check
 * ------------------------------
 * `instantOpen`, `instantClose` and `instantCloseBulk` (and the flows built on
 * them) check before signing that the signer holds the InstantLayer delegation
 * the operations need, and throw `INSTANT_SIGNER_NOT_DELEGATED` when it does
 * not. `preflightDelegation: false` skips the check per call.
 */
export { type InstantDelegationPreflightParameter } from "./solvers/shared/instant-delegation-preflight";

/**
 * InstantLayer v2 (lowcap) — Instant Close
 * ----------------------------------------
 * Lowcap instant-close flow: close-price math, calldata encoder for
 * `requestToClosePosition`, hedger HTTP wrapper, the close-side quote
 * constraint validator, and three action layers — pure primitive
 * (`instantClose`), wizard (`prepareInstantCloseParams`), and auto
 * convenience (`instantCloseAuto`).
 *
 * Lowcap only — Majors flows are out of scope. Reuses `buildSignedOperation`,
 * `signAndFormatInstantOperation`, the EIP-712 domain, `PositionType`, and
 * `ORDER_TYPE_MARKET` from the open slice (single source of truth — both
 * slices encode the same on-chain enums and share the InstantLayer signing
 * protocol). This block only adds close-specific symbols.
 */
export {
  MAX_INSTANT_CLOSE_BULK_ORDERS,
  calculateClosePrice,
  clampClosePrecision,
  encodeRequestToClosePosition,
  // close-fee preview — priced at close time from live notional + holding time
  getInstantCloseFees,
  getInstantCloseFeesQueryKey,
  getInstantCloseFeesQueryOptions,
  // instant-close reads (off-chain hedger)
  getInstantCloses,
  getInstantClosesQueryKey,
  getInstantClosesQueryOptions,
  instantClose,
  instantCloseAuto,
  instantCloseAutoMutationOptions,
  instantCloseBulk,
  instantCloseBulkAuto,
  instantCloseBulkAutoMutationOptions,
  instantCloseBulkMutationOptions,
  instantCloseMutationOptions,
  prepareInstantCloseParams,
  sendInstantClose,
  toPendingInstantClose,
  validateInstantCloseAgainstMarket,
  type BaseInstantCloseFees,
  type CalculateClosePriceParameters,
  type ClampClosePrecisionParameters,
  type CloseQuoteConstraintViolation,
  type EncodeRequestToClosePositionParameters,
  type EnigmaInstantCloseFees,
  // close-fee preview types
  type GetInstantCloseFeesData,
  type GetInstantCloseFeesOptions,
  type GetInstantCloseFeesParameters,
  type GetInstantCloseFeesQueryKey,
  type GetInstantCloseFeesQueryOptions,
  type GetInstantCloseFeesReturnType,
  // instant-close read types
  type GetInstantClosesData,
  type GetInstantClosesOptions,
  type GetInstantClosesParameters,
  type GetInstantClosesQueryKey,
  type GetInstantClosesQueryOptions,
  type GetInstantClosesReturnType,
  type InstantCloseBulkAutoOrder,
  type InstantCloseBulkAutoParameters,
  type InstantCloseBulkOrder,
  type InstantCloseBulkParameters,
  type InstantCloseBulkReturnType,
  type InstantCloseConstraintFields,
  type InstantCloseFeesMarketData,
  type InstantCloseMarketData,
  type InstantCloseOrder,
  type InstantCloseParameters,
  type InstantCloseReturnType,
  type PendingInstantClose,
  type PrepareInstantCloseParameters,
  type RasaInstantCloseFees,
  type SendInstantCloseParameters,
  type SendInstantCloseReturnType,
  type ValidateInstantCloseAgainstMarketParameters,
  type ValidateInstantCloseAgainstMarketReturnType,
} from "./solvers/instant-close";

/**
 * Unified quotes
 * --------------
 * Pure reconciliation of every quote source — on-chain positions & pending
 * quotes, pending instant-opens & instant-closes, and notifications — into one
 * stable, de-duplicated, lifecycle-tagged {@link UnifiedQuote} list. The merge is
 * deterministic given an injected `now` and the previous result (the framework
 * layer drives the clock and polling cadence). `shouldAccelerateQuotePolling`
 * tells the consumer when to poll faster. The `aggregate*` folds roll a
 * {@link QuoteGroup}'s children into one figure — `aggregateGroupFunding`
 * reports settled-to-date funding with `netReceived = received − paid`, so a
 * **positive** value means the group **earned** funding, sharing the plain-trader
 * polarity of `aggregateGroupUpnl`, where a **positive** `upnl` means in profit.
 *
 * Grouping itself is a **`MARKET_DIRECTION`-only** feature: it is the one
 * isolation where a market + side cohort is a real on-chain unit (one Virtual
 * Account per market + direction), so `groupQuotes` accepts no other
 * {@link SubAccountIsolationType} and throws `UNSUPPORTED_GROUPING_ISOLATION`
 * otherwise. Check first with `supportsQuoteGrouping` (or fail loudly with
 * `assertQuoteGroupingSupported`), and fold on another dimension by passing an
 * explicit `{ keyOf }` — `keyQuoteByMarket` and `keyQuotePerQuote` cover the
 * market-wide and one-row-per-quote cases.
 */
export {
  QuoteLifecycle,
  aggregateGroupFunding,
  aggregateGroupMetrics,
  aggregateGroupUpnl,
  applyNotificationToQuotes,
  assertQuoteGroupingSupported,
  calculateClosePlatformFee,
  calculateLiquidationPrice,
  calculateOpenPlatformFee,
  calculateQuoteLeverage,
  calculateQuotePnl,
  calculateQuoteUpnl,
  calculateQuoteUpnlWei,
  classifyQuoteNotificationAction,
  fingerprintQuote,
  getSubAccountQuotes,
  getSubAccountQuotesQueryKey,
  getSubAccountQuotesQueryOptions,
  groupQuotes,
  isActivePosition,
  isActiveQuoteStatus,
  isCancelAction,
  isCloseFillAction,
  isOpenAnchorAction,
  isPendingOrder,
  keyQuoteByMarket,
  keyQuotePerQuote,
  lifecycleFromQuoteStatus,
  minRemainingQuantityOf,
  partitionQuotes,
  planGroupClose,
  reconcileQuotes,
  resolveQuoteAccounts,
  resolveQuoteGroupingStrategy,
  shouldAccelerateOnchainReads,
  shouldAccelerateQuotePolling,
  supportsQuoteGrouping,
  toGroupCloseCandidates,
  toUnifiedQuoteFromInstantClose,
  toUnifiedQuoteFromInstantOpen,
  toUnifiedQuoteFromOnchain,
  type AccountPosition,
  type CalculateClosePlatformFeeInputs,
  type CalculateLiquidationPriceInputs,
  type CalculateOpenPlatformFeeInputs,
  type CalculateQuoteLeverageParameters,
  type CalculateQuotePnlInputs,
  type CalculateQuotePnlReturnType,
  type CalculateQuoteUpnlInputs,
  type CalculateQuoteUpnlReturnType,
  type CalculateQuoteUpnlWeiParameters,
  type GetSubAccountQuotesData,
  type GetSubAccountQuotesOptions,
  type GetSubAccountQuotesParameters,
  type GetSubAccountQuotesQueryKey,
  type GetSubAccountQuotesQueryOptions,
  type GetSubAccountQuotesReturnType,
  type GroupCloseAllocation,
  type GroupCloseCandidate,
  type GroupQuotesOptions,
  type PartitionedQuotes,
  type PlanGroupCloseFailure,
  type PlanGroupCloseFailureReason,
  type PlanGroupCloseResult,
  type PlanGroupCloseSuccess,
  type QuoteGroup,
  type QuoteGroupBy,
  type QuoteGroupFunding,
  type QuoteGroupKey,
  type QuoteGroupKeyFn,
  type QuoteGroupMetrics,
  type QuoteGroupUpnl,
  type QuoteGroupingStrategy,
  type QuoteNotificationActionKind,
  type QuoteOrigin,
  type ReconcileQuotesInput,
  type ReconcileQuotesResult,
  type ResolveQuoteAccountsParameters,
  type ResolveQuoteAccountsResult,
  type ToUnifiedQuoteFromInstantCloseContext,
  type UnifiedQuote,
} from "./quotes";

/**
 * Margin & risk
 * -------------
 * `calculateMarginRisk` folds an account's `balanceInfoOfPartyA` fields and its
 * unrealized PnL into the figures a margin panel shows: total / maintenance /
 * initial margin, equity, the cushion left before liquidation, and how much of
 * that cushion is intact. `isLiquidatable` is bit-for-bit the protocol's own
 * solvency predicate, so a UI never has to approximate it.
 *
 * Every figure describes **one liquidation domain** — each Virtual Account is
 * liquidated independently, so never pass sums across accounts. The **price** at
 * which liquidation happens is `calculateLiquidationPrice` (exported with the
 * quotes above).
 */
export { calculateMarginRisk, type CalculateMarginRiskInputs, type MarginRiskMetrics } from "./margin";

/**
 * Subgraph layer (GraphQL)
 * ------------------------
 * Low-level escape hatch for running typed GraphQL documents against a chain's
 * configured subgraph (default `analytics`) over the SDK's axios transport.
 * Curated subgraph reads (e.g. `getQuoteHistory`) are built on this.
 */
export {
  getQuerySubgraphQueryKey,
  querySubgraph,
  querySubgraphQueryOptions,
  type QuerySubgraphOptions,
  type QuerySubgraphParameters,
  type QuerySubgraphQueryKey,
  type QuerySubgraphQueryOptions,
  type QuerySubgraphReturnType,
  type SubgraphDocument,
} from "./symmio-subgraph";

/**
 * Subgraph entity reads: shared paging
 * ------------------------------------
 * The entity reads (`getMarginTransfers`, `getLiquidationDetails`,
 * `getSubgraphQuotes`, `getQuoteFundingSettlements`, `getFundingIndexCheckpoints`)
 * take optional filters — each applied only when passed — plus these paging
 * parameters, and return one {@link SubgraphPage} per call.
 */
export { SUBGRAPH_MAX_PAGE_SIZE, type SubgraphPage, type SubgraphPageParameters } from "./symmio-subgraph";

/**
 * Quote history (subgraph)
 * ------------------------
 * `getQuoteHistory` reads a subaccount's closed/liquidated quotes from the
 * analytics subgraph's immutable `quoteEvents`, overlaying each event's frozen
 * metadata snapshot so multiple partial-close rows stay individually accurate.
 */
export {
  QuoteCloseEventType,
  QuoteCloseType,
  closeTypeToEventTypes,
  eventTypeToCloseType,
  eventTypeToQuoteStatus,
  getQuoteHistory,
  getQuoteHistoryQueryKey,
  getQuoteHistoryQueryOptions,
  toQuoteHistoryRow,
  type GetQuoteHistoryData,
  type GetQuoteHistoryOptions,
  type GetQuoteHistoryParameters,
  type GetQuoteHistoryQueryKey,
  type GetQuoteHistoryQueryOptions,
  type GetQuoteHistoryReturnType,
  type QuoteHistoryRow,
  type RawQuoteEventRow,
} from "./quotes";

/**
 * Quote events by type (subgraph)
 * -------------------------------
 * `getQuoteEventsByType` reads non-terminal `QuoteEvent`s (open-price recompute,
 * funding charges) from the analytics subgraph, filtered to the requested event
 * types. Decoded `metadata` fields are placed on a typed row alongside the
 * raw payload.
 */
export {
  DEFAULT_QUOTE_EVENTS_BY_TYPE_PAGE_SIZE,
  FUNDING_HISTORY_EVENT_TYPES,
  PRICE_HISTORY_EVENT_TYPES,
  QuoteEventType,
  getQuoteEventsByType,
  getQuoteEventsByTypeQueryKey,
  getQuoteEventsByTypeQueryOptions,
  toQuoteEventRow,
  type GetQuoteEventsByTypeData,
  type GetQuoteEventsByTypeOptions,
  type GetQuoteEventsByTypeParameters,
  type GetQuoteEventsByTypeQueryKey,
  type GetQuoteEventsByTypeQueryOptions,
  type GetQuoteEventsByTypeReturnType,
  type QuoteEventRow,
  type QuoteSubgraphEventType,
  type RawQuoteEventNode,
} from "./quotes";

/**
 * Quote events by type, batched (subgraph)
 * ----------------------------------------
 * `getQuotesEventsByType` is the many-quote sibling of `getQuoteEventsByType`:
 * one round-trip covers every quote in a position group, and the subgraph
 * returns the rows already interleaved and sorted by `timestamp`, with `first` /
 * `skip` paging the merged stream rather than each id. Pair it with
 * {@link FUNDING_HISTORY_EVENT_TYPES} for a group-wide funding timeline — those
 * are the charges **settled to date** (what the analytics subgraph indexed);
 * funding accrued since the last on-chain charge is not indexed by the subgraph
 * — read it with {@link getQuotePendingFunding}. Netting a row is
 * `net = fundingReceived − fundingPaid`, so a **positive** net means the
 * position **earned** funding on that tick, matching `QuoteFundingData.netReceived`.
 */
export {
  getQuotesEventsByType,
  getQuotesEventsByTypeQueryKey,
  getQuotesEventsByTypeQueryOptions,
  type GetQuotesEventsByTypeData,
  type GetQuotesEventsByTypeOptions,
  type GetQuotesEventsByTypeParameters,
  type GetQuotesEventsByTypeQueryKey,
  type GetQuotesEventsByTypeQueryOptions,
  type GetQuotesEventsByTypeReturnType,
} from "./quotes";

/**
 * Quote funding (subgraph)
 * ------------------------
 * `getQuoteFunding` reads `userPaidFunding` / `userReceivedFunding` for a batch
 * of on-chain quote ids from the analytics subgraph, chunked at
 * {@link QUOTES_FUNDING_MAX_IDS_PER_REQUEST} ids per request. Filters by the
 * protocol `quoteId` scalar so callers never need the diamond address. The rows
 * are funding **settled to date**; `netReceived = received − paid`, so a
 * **positive** value means the position **earned** funding. Funding accrued
 * since the last charge is not indexed by the subgraph — read it with
 * {@link getQuotePendingFunding}.
 */
export {
  QUOTES_FUNDING_MAX_IDS_PER_REQUEST,
  getQuoteFunding,
  getQuoteFundingQueryKey,
  getQuoteFundingQueryOptions,
  toQuoteFundingRow,
  type GetQuoteFundingData,
  type GetQuoteFundingOptions,
  type GetQuoteFundingParameters,
  type GetQuoteFundingQueryKey,
  type GetQuoteFundingQueryOptions,
  type GetQuoteFundingReturnType,
  type QuoteFundingData,
  type RawQuoteFundingRow,
} from "./quotes";

/**
 * Subgraph quotes
 * ---------------
 * `getSubgraphQuotes` reads the analytics subgraph's `Quote` entities as indexed
 * (funding index, settled funding totals, lifecycle timestamps) — not the live
 * on-chain struct, which `getQuote` reads.
 */
export {
  getSubgraphQuotes,
  getSubgraphQuotesQueryKey,
  getSubgraphQuotesQueryOptions,
  toSubgraphQuoteRow,
  type GetSubgraphQuotesData,
  type GetSubgraphQuotesOptions,
  type GetSubgraphQuotesParameters,
  type GetSubgraphQuotesQueryKey,
  type GetSubgraphQuotesQueryOptions,
  type GetSubgraphQuotesReturnType,
  type RawSubgraphQuoteRow,
  type SubgraphQuoteRow,
} from "./quotes";

/**
 * Funding settlements and index checkpoints (subgraph)
 * ----------------------------------------------------
 * `getQuoteFundingSettlements` reads each funding settlement of a quote;
 * `getFundingIndexCheckpoints` reads the funding-rate index of a market and
 * PartyB over time. Together they are the raw inputs of a per-epoch funding
 * timeline; building that timeline is the consumer's.
 */
export {
  getFundingIndexCheckpoints,
  getFundingIndexCheckpointsQueryKey,
  getFundingIndexCheckpointsQueryOptions,
  getQuoteFundingSettlements,
  getQuoteFundingSettlementsQueryKey,
  getQuoteFundingSettlementsQueryOptions,
  toFundingIndexCheckpointRow,
  toQuoteFundingSettlementRow,
  type FundingIndexCheckpointRow,
  type GetFundingIndexCheckpointsData,
  type GetFundingIndexCheckpointsOptions,
  type GetFundingIndexCheckpointsParameters,
  type GetFundingIndexCheckpointsQueryKey,
  type GetFundingIndexCheckpointsQueryOptions,
  type GetFundingIndexCheckpointsReturnType,
  type GetQuoteFundingSettlementsData,
  type GetQuoteFundingSettlementsOptions,
  type GetQuoteFundingSettlementsParameters,
  type GetQuoteFundingSettlementsQueryKey,
  type GetQuoteFundingSettlementsQueryOptions,
  type GetQuoteFundingSettlementsReturnType,
  type QuoteFundingSettlementRow,
  type RawFundingIndexCheckpointRow,
  type RawQuoteFundingSettlementRow,
} from "./funding";

/**
 * Margin transfers (subgraph)
 * ---------------------------
 * `getMarginTransfers` reads margin moved between a SubAccount and its Virtual
 * Accounts, typed by {@link MarginTransferType} (exported with balance history),
 * filterable by transaction, account, deployment and time.
 */
export {
  getMarginTransfers,
  getMarginTransfersQueryKey,
  getMarginTransfersQueryOptions,
  toMarginTransferRow,
  type GetMarginTransfersData,
  type GetMarginTransfersOptions,
  type GetMarginTransfersParameters,
  type GetMarginTransfersQueryKey,
  type GetMarginTransfersQueryOptions,
  type GetMarginTransfersReturnType,
  type MarginTransferRow,
  type RawMarginTransferRow,
} from "./margin";

/**
 * Liquidation details (subgraph)
 * ------------------------------
 * `getLiquidationDetails` reads one entity per PartyA liquidation: locked and
 * paid CVA/LF and the per-PartyB settlement amounts.
 */
export {
  getLiquidationDetails,
  getLiquidationDetailsQueryKey,
  getLiquidationDetailsQueryOptions,
  toLiquidationDetailRow,
  type GetLiquidationDetailsData,
  type GetLiquidationDetailsOptions,
  type GetLiquidationDetailsParameters,
  type GetLiquidationDetailsQueryKey,
  type GetLiquidationDetailsQueryOptions,
  type GetLiquidationDetailsReturnType,
  type LiquidationDetailRow,
  type RawLiquidationDetailRow,
} from "./liquidation";

/**
 * Quote pending funding (on-chain)
 * --------------------------------
 * `getQuotePendingFunding` reads the accumulated funding a batch of quotes has
 * accrued but not yet settled, from the SYMMIO core diamond's
 * `getQuoteFundingDebts` view. `pendingNetReceived` is income-positive like every
 * SDK funding amount — the negation of the cost-positive contract value. Pass
 * active positions only ({@link isActiveQuoteStatus}): the view does not check
 * quote status. Settled (subgraph) and pending (RPC) funding come from different
 * sources at different heights — do not add them into a lifetime total.
 */
export {
  getQuotePendingFunding,
  getQuotePendingFundingQueryKey,
  getQuotePendingFundingQueryOptions,
  type GetQuotePendingFundingData,
  type GetQuotePendingFundingOptions,
  type GetQuotePendingFundingParameters,
  type GetQuotePendingFundingQueryKey,
  type GetQuotePendingFundingQueryOptions,
  type GetQuotePendingFundingReturnType,
  type QuotePendingFunding,
} from "./quotes";

/**
 * TP/SL (conditional orders)
 * --------------------------
 * Phase 1 — on-chain enigma quotes only. Reads the handler's `/configs/` rules,
 * `/signing-spec`, current TP/SL per quote, and writes new TP/SL orders signed
 * with the session key against the handler's EIP-712 typed-data domain.
 */
export {
  DEFAULT_TPSL_SLIPPAGE_LOWCAPS,
  TPSL_LIVE_ORDER_STATES,
  TpSlSearchOrderType,
  ZERO_LEG,
  buildConditionalOrderLeg,
  buildConditionalOrderMessage,
  buildTpSlDeleteMessage,
  deleteQuoteTpSl,
  deleteQuoteTpSlMutationOptions,
  generateTpSlSalt,
  getQuoteTpSl,
  getQuoteTpSlQueryKey,
  getQuoteTpSlQueryOptions,
  getTpSlConfig,
  getTpSlConfigQueryKey,
  getTpSlConfigQueryOptions,
  getTpSlDeleteSigningSpec,
  getTpSlDeleteSigningSpecQueryKey,
  getTpSlDeleteSigningSpecQueryOptions,
  getTpSlSigningSpec,
  getTpSlSigningSpecQueryKey,
  getTpSlSigningSpecQueryOptions,
  priceSlippageCalculation,
  searchTpSlOrders,
  searchTpSlOrdersQueryKey,
  searchTpSlOrdersQueryOptions,
  setQuoteTpSl,
  setQuoteTpSlMutationOptions,
  signTpSlRequest,
  supportsTpSl,
  toSignableTpSlMessage,
  validateTpSl,
  type DeleteQuoteTpSlParameters,
  type DeleteQuoteTpSlReturnType,
  type GetQuoteTpSlData,
  type GetQuoteTpSlOptions,
  type GetQuoteTpSlParameters,
  type GetQuoteTpSlQueryKey,
  type GetQuoteTpSlQueryOptions,
  type GetQuoteTpSlReturnType,
  type GetTpSlConfigData,
  type GetTpSlConfigOptions,
  type GetTpSlConfigParameters,
  type GetTpSlConfigQueryKey,
  type GetTpSlConfigQueryOptions,
  type GetTpSlConfigReturnType,
  type GetTpSlDeleteSigningSpecData,
  type GetTpSlDeleteSigningSpecOptions,
  type GetTpSlDeleteSigningSpecParameters,
  type GetTpSlDeleteSigningSpecQueryKey,
  type GetTpSlDeleteSigningSpecQueryOptions,
  type GetTpSlDeleteSigningSpecReturnType,
  type GetTpSlSigningSpecData,
  type GetTpSlSigningSpecOptions,
  type GetTpSlSigningSpecParameters,
  type GetTpSlSigningSpecQueryKey,
  type GetTpSlSigningSpecQueryOptions,
  type GetTpSlSigningSpecReturnType,
  type QuoteTpSl,
  type QuoteTpSlActionPriceType,
  type QuoteTpSlConditionalOrderType,
  type QuoteTpSlRow,
  type QuoteTpSlRowState,
  type SearchTpSlOrdersData,
  type SearchTpSlOrdersOptions,
  type SearchTpSlOrdersParameters,
  type SearchTpSlOrdersQueryKey,
  type SearchTpSlOrdersQueryOptions,
  type SearchTpSlOrdersReturnType,
  type SetQuoteTpSlParameters,
  type SetQuoteTpSlReturnType,
  type SetTpSlSide,
  type TpSlConditionalOrderLeg,
  type TpSlConditionalOrderMessage,
  type TpSlConditionalOrderType,
  type TpSlConfig,
  type TpSlDeleteMessage,
  type TpSlInfoState,
  type TpSlPriceType,
  type TpSlSignedRequest,
  type TpSlSigningSpec,
  type TpSlValidation,
  type ValidateTpSlInputs,
} from "./tpsl";

/**
 * Grouped TP/SL
 * -------------
 * Pure helpers that fold the per-quote conditional orders of a grouped position
 * (`QuoteGroup`) into one state, and plan the writes needed to change it. The
 * handler has no bulk endpoint — one signed request per quote — so
 * `planGroupTpSl` diffs the desired state against what the handler already
 * holds and emits only the children that genuinely need a `set` or a `delete`.
 */
export {
  GROUP_TPSL_SIDES,
  childNotional,
  estimateGroupTpSlReturn,
  planGroupTpSl,
  planGroupTpSlDelete,
  resolveChildSide,
  summarizeQuoteGroupTpSl,
  toGroupTpSlChildren,
  toGroupTpSlOrders,
  triggerPriceToWei,
  type EstimateGroupTpSlReturnParameters,
  type GroupTpSlAction,
  type GroupTpSlChild,
  type GroupTpSlDeleteScope,
  type GroupTpSlDeleteSkip,
  type GroupTpSlDeleteTarget,
  type GroupTpSlDesiredMap,
  type GroupTpSlDesiredSide,
  type GroupTpSlDesiredSides,
  type GroupTpSlOrder,
  type GroupTpSlReturnEstimate,
  type GroupTpSlReturnLeg,
  type GroupTpSlSideDisplay,
  type GroupTpSlSideKey,
  type GroupTpSlSideSummary,
  type GroupTpSlSkipReason,
  type GroupTpSlSnapshotLookup,
  type PlanGroupTpSlDeleteResult,
  type PlanGroupTpSlParameters,
  type PlanGroupTpSlResult,
  type QuoteGroupTpSlSummary,
  type ResolvedChildSide,
  type SummarizeQuoteGroupTpSlOptions,
  type ToGroupTpSlOrdersOptions,
} from "./tpsl";

/**
 * TP/SL WebSocket
 * ---------------
 * Live notifications stream for conditional-order state transitions.
 */
export {
  parseTpSlFrame,
  watchTpSlNotifications,
  type RawTpSlNotification,
  type RawTpSlNotificationData,
  type RawTpSlNotificationDetails,
  type RawTpSlNotificationState,
  type TpSlNotification,
  type UnwatchTpSl,
  type WatchTpSlNotificationsParameters,
} from "./websocket/tpsl";

/**
 * Balance history (subgraph)
 * --------------------------
 * `getBalanceHistory` reads a sub-account's deposit / withdraw history from the
 * analytics subgraph's `balanceChanges` collection, filtered by movement type
 * (deposit / withdraw / bridge), time range, and pagination. Amounts are raw
 * `bigint` in collateral decimals.
 */
export {
  BalanceChangeType,
  BalanceHistoryFilter,
  MarginTransferType,
  balanceHistoryFilterToTypes,
  getBalanceHistory,
  getBalanceHistoryQueryKey,
  getBalanceHistoryQueryOptions,
  toBalanceHistoryRow,
  type BalanceHistoryRow,
  type GetBalanceHistoryData,
  type GetBalanceHistoryOptions,
  type GetBalanceHistoryParameters,
  type GetBalanceHistoryQueryKey,
  type GetBalanceHistoryQueryOptions,
  type GetBalanceHistoryReturnType,
  type InternalTransfersMode,
  type RawBalanceChangeRow,
} from "./balance-history";

/**
 * Transfer history (events subgraph)
 * ----------------------------------
 * `getTransferHistory` reads internal transfers (margin moves between SYMMIO
 * accounts) from the **events** subgraph's `internalTransfers` collection — the
 * source behind a "Transfer" view. Rows carry raw `from` / `to` endpoints, an
 * 18-decimal `amount`, and a `direction` relative to the queried accounts.
 */
export {
  getTransferHistory,
  getTransferHistoryQueryKey,
  getTransferHistoryQueryOptions,
  toTransferRow,
  type GetTransferHistoryData,
  type GetTransferHistoryOptions,
  type GetTransferHistoryParameters,
  type GetTransferHistoryQueryKey,
  type GetTransferHistoryQueryOptions,
  type GetTransferHistoryReturnType,
  type RawInternalTransferRow,
  type TransferDirection,
  type TransferRow,
  type TransferRowDirection,
} from "./transfers";

/**
 * Transfer between sub-accounts (gasless)
 * ---------------------------------------
 * `transferBetweenSubAccounts` moves free balance from one sub-account to another
 * of the same owner as one atomic gasless batch: the source's `internalTransfer`
 * and the target's `deallocate`, each wrapped in `executeTimelockOp` with a solver
 * approval when its selector is timelocked. `previewSubAccountTransfer` reports
 * the Max, both fees, the received amount and every blocker before anything is
 * signed. Resume a lost response with `resubmitGaslessRequest(config, prepared.submit)`.
 */
export {
  SubAccountTransferBlockedError,
  getPreviewSubAccountTransferQueryKey,
  previewSubAccountTransfer,
  previewSubAccountTransferQueryOptions,
  transferBetweenSubAccounts,
  transferBetweenSubAccountsMutationOptions,
  type PreparedSubAccountTransfer,
  type PreviewSubAccountTransferData,
  type PreviewSubAccountTransferOptions,
  type PreviewSubAccountTransferParameters,
  type PreviewSubAccountTransferQueryKey,
  type PreviewSubAccountTransferQueryOptions,
  type PreviewSubAccountTransferReturnType,
  type SubAccountTransferBlocker,
  type SubAccountTransferFees,
  type SubAccountTransferSetup,
  type SubAccountTransferTimelock,
  type TransferBetweenSubAccountsParameters,
  type TransferBetweenSubAccountsReturnType,
} from "./transfers";

/**
 * Candles slice
 * -------------
 * Chart data, decoupled from any chart library. A `CandleSource` supplies the
 * three things every charting library needs — symbol metadata, bars for a range,
 * and a live subscription — so adapters and hooks are written against that
 * interface rather than against a venue.
 *
 * `createBinanceCandleSource` is the reference source for major markets;
 * `toTradingViewDatafeed` adapts any source to TradingView's Charting Library
 * without the SDK depending on that licensed package. `priceBasis` on every
 * source states what its prices actually represent — a reference exchange is
 * not the solver mark a SYMMIO trade settles at.
 */
export {
  BINANCE_EXCHANGE_INFO_PATH,
  BINANCE_KLINES_PATH,
  BINANCE_MAX_LIMIT,
  BINANCE_REST_URL,
  BINANCE_WS_URL,
  CANDLE_RESOLUTION_MS,
  createBinanceCandleSource,
  createLowcapCandleSource,
  fromTradingViewResolution,
  getBinanceSupportedResolutions,
  getCandleHistoryQueryKey,
  getCandleHistoryQueryOptions,
  getCandlesQueryKey,
  getCandlesQueryOptions,
  parseBinanceKline,
  parseBinanceKlineEvent,
  refreshCandleHistory,
  resolutionToMs,
  toBinanceInterval,
  toTradingViewDatafeed,
  toTradingViewResolution,
  watchBinanceKlines,
  type BinanceCandleSourceParameters,
  type BinanceMarket,
  type Candle,
  type CandleHistoryData,
  type CandleHistoryPage,
  type CandleHistoryRange,
  type CandlePriceBasis,
  type CandleResolution,
  type CandleSource,
  type CandleSymbol,
  type CandleUpdateMeta,
  type GetCandleHistoryOptions,
  type GetCandleHistoryParameters,
  type GetCandleHistoryQueryKey,
  type GetCandleHistoryQueryKeyParameters,
  type GetCandleHistoryQueryOptions,
  type GetCandlesData,
  type GetCandlesOptions,
  type GetCandlesParameters,
  type GetCandlesQueryKey,
  type GetCandlesQueryOptions,
  type GetCandlesReturnType,
  type LowcapCandleSourceParameters,
  type RefreshCandleHistoryParameters,
  type ToTradingViewDatafeedOptions,
  type TradingViewBar,
  type TradingViewDatafeed,
  type TradingViewDatafeedConfiguration,
  type TradingViewHistoryMetadata,
  type TradingViewPeriodParams,
  type TradingViewSymbolInfo,
  type WatchBinanceKlinesParameters,
  type WatchCandlesParameters,
} from "./candles";

/**
 * Orderbook slice
 * ---------------
 * Market depth, decoupled from any venue. An `OrderbookSource` supplies the
 * three things every depth consumer needs — symbol metadata, a snapshot, and a
 * live subscription — so ladders, depth charts and impact estimates are all
 * written against that interface rather than against an exchange.
 *
 * `createBinanceOrderbookSource` is the reference source for major markets. Its
 * live book is not a stream of deltas applied on faith: it implements Binance's
 * documented local-order-book procedure, verifies that every update chains onto
 * the last, and rebuilds from a fresh snapshot the moment one does not — with
 * `onResync` telling the consumer it happened.
 *
 * The pure helpers on top (`groupOrderbook`, `accumulateOrderbook`,
 * `getOrderbookSpread`, `walkOrderbook`, `getOrderbookDepthWithin`) work on any
 * source's book. As with candles, `priceBasis` states what the depth actually
 * represents — a reference exchange's resting liquidity is not what a SYMMIO
 * trade executes against.
 */
export {
  BINANCE_DEPTH_DEFAULT_LEVELS,
  BINANCE_DEPTH_DEFAULT_LIMIT,
  BINANCE_DEPTH_DEFAULT_UPDATE_SPEED,
  BINANCE_DEPTH_LIMITS,
  BINANCE_DEPTH_MAX_BUFFERED_EVENTS,
  BINANCE_DEPTH_PATH,
  BINANCE_DEPTH_REST_URL,
  BINANCE_DEPTH_UPDATE_SPEEDS,
  BINANCE_DEPTH_WS_URL,
  BINANCE_ORDERBOOK_EXCHANGE_INFO_PATH,
  accumulateOrderbook,
  countTickDecimals,
  createBinanceOrderbookSource,
  fetchBinanceDepth,
  fetchBinanceSymbolFilters,
  getOrderbookDepthWithin,
  getOrderbookQueryKey,
  getOrderbookQueryOptions,
  getOrderbookSpread,
  groupOrderbook,
  parseBinanceDepthLevel,
  parseBinanceDepthLevels,
  roundToTick,
  suggestOrderbookTickSizes,
  walkOrderbook,
  watchBinanceDepth,
  type BinanceOrderbookMarket,
  type BinanceOrderbookSourceParameters,
  type BinanceSymbolFilters,
  type FetchBinanceDepthParameters,
  type GetOrderbookData,
  type GetOrderbookOptions,
  type GetOrderbookParameters,
  type GetOrderbookQueryKey,
  type GetOrderbookQueryOptions,
  type Orderbook,
  type OrderbookDepthLevel,
  type OrderbookDepthSummary,
  type OrderbookLevel,
  type OrderbookPriceBasis,
  type OrderbookResyncReason,
  type OrderbookSource,
  type OrderbookSpread,
  type OrderbookSymbol,
  type OrderbookWalk,
  type OrderbookWalkSide,
  type RawBinanceDepthEvent,
  type RawBinanceDepthLevel,
  type RawBinanceDepthSnapshot,
  type SuggestOrderbookTickSizesOptions,
  type TickRoundingMode,
  type WatchBinanceDepthParameters,
  type WatchOrderbookParameters,
} from "./orderbook";
/**
 * Pools (lowcap liquidity markets)
 * --------------------------------
 * The lowcap Pools flow, served by a per-chain **listing backend**
 * ({@link SymmioListingConfig}). Listing is chain-level: `resolveListingService`
 * returns the chain's backend (throws `LISTING_NOT_CONFIGURED` where the chain
 * has none); `supportsListingService` is its non-throwing boolean twin for
 * `enabled` / UI gates.
 *
 * `getListingMarkets` reads the pool catalogue — search, filter, sort and
 * pagination are all server-side. Every money and rate field on a row is a
 * `bigint` at `LISTING_VALUE_DECIMALS` (18), independent of the token's own
 * decimals; `null` means the backend reported no value, never zero. Pool writes
 * (create / deposit / withdraw / claim) land in later slices.
 */
export {
  LISTING_VALUE_DECIMALS,
  ListingDepositChainId,
  ListingMarketStatus,
  MarketLockReason,
  PoolClaimAllItemStatus,
  PoolClaimAllStatus,
  PoolClaimFailureReason,
  PoolClaimSkipReason,
  PoolClaimStatus,
  TokenPriceChain,
  authenticateListing,
  authenticateListingMutationOptions,
  cancelWithdraw,
  cancelWithdrawMutationOptions,
  claimAllProfits,
  claimAllProfitsMutationOptions,
  claimProfit,
  claimProfitMutationOptions,
  getClaimAllOperation,
  getClaimAllOperationQueryKey,
  getClaimAllOperationQueryOptions,
  getClaimHistory,
  getClaimHistoryQueryKey,
  getClaimHistoryQueryOptions,
  getClaimSummary,
  getClaimSummaryQueryKey,
  getClaimSummaryQueryOptions,
  getDepositAddress,
  getDepositAddressQueryKey,
  getDepositAddressQueryOptions,
  getListingConfig,
  getListingConfigQueryKey,
  getListingConfigQueryOptions,
  getListingMarkets,
  getListingMarketsQueryKey,
  getListingMarketsQueryOptions,
  getListingSignInMessage,
  getListingStatus,
  getListingStatusQueryKey,
  getListingStatusQueryOptions,
  getRetryListingInfo,
  getRetryListingInfoQueryKey,
  getRetryListingInfoQueryOptions,
  getTokenPrice,
  getTokenPriceQueryKey,
  getTokenPriceQueryOptions,
  getUserListingMarkets,
  getUserListingMarketsQueryKey,
  getUserListingMarketsQueryOptions,
  getUserProfit,
  getUserProfitQueryKey,
  getUserProfitQueryOptions,
  getUserTransactions,
  getUserTransactionsQueryKey,
  getUserTransactionsQueryOptions,
  getWeeklyListingLimit,
  getWeeklyListingLimitQueryKey,
  getWeeklyListingLimitQueryOptions,
  isClaimAllSettled,
  isClaimFeeChangedError,
  isClaimInProgressError,
  isListMarketDepositChain,
  isPoolClaimSettled,
  isRefundInProgressError,
  listMarket,
  listMarketMutationOptions,
  parseListingValue,
  refundMarket,
  refundMarketMutationOptions,
  resolveListingService,
  retryListing,
  retryListingMutationOptions,
  supportsListingService,
  toCancelWithdrawResult,
  toClaimRequest,
  toClaimResult,
  toCreatedPool,
  toListMarketRequest,
  toListingAuthToken,
  toListingConfig,
  toListingMarket,
  toListingMarketPage,
  toListingSignInMessage,
  toListingStatus,
  toListingValue,
  toMarketDepositAddress,
  toPoolClaim,
  toPoolClaimHistoryPage,
  toRefundRequest,
  toRefundResult,
  toRetryListingInfo,
  toRetryListingResult,
  toTokenPrice,
  toUserListingMarket,
  toUserListingMarketPage,
  toUserPoolProfit,
  toUserTransaction,
  toUserTransactionPage,
  toWeeklyListingLimit,
  toWithdrawRequest,
  withdrawLp,
  withdrawLpMutationOptions,
  type AuthenticateListingParameters,
  type AuthenticateListingReturnType,
  type CancelWithdrawParameters,
  type CancelWithdrawReturnType,
  type ClaimAllProfitsParameters,
  type ClaimAllProfitsReturnType,
  type ClaimProfitParameters,
  type ClaimProfitReturnType,
  type CreatedPool,
  type GetClaimAllOperationData,
  type GetClaimAllOperationOptions,
  type GetClaimAllOperationParameters,
  type GetClaimAllOperationQueryKey,
  type GetClaimAllOperationQueryOptions,
  type GetClaimAllOperationReturnType,
  type GetClaimHistoryData,
  type GetClaimHistoryOptions,
  type GetClaimHistoryParameters,
  type GetClaimHistoryQueryKey,
  type GetClaimHistoryQueryOptions,
  type GetClaimHistoryReturnType,
  type GetClaimSummaryData,
  type GetClaimSummaryOptions,
  type GetClaimSummaryParameters,
  type GetClaimSummaryQueryKey,
  type GetClaimSummaryQueryOptions,
  type GetClaimSummaryReturnType,
  type GetDepositAddressData,
  type GetDepositAddressOptions,
  type GetDepositAddressParameters,
  type GetDepositAddressQueryKey,
  type GetDepositAddressQueryOptions,
  type GetDepositAddressReturnType,
  type GetListingConfigData,
  type GetListingConfigOptions,
  type GetListingConfigParameters,
  type GetListingConfigQueryKey,
  type GetListingConfigQueryOptions,
  type GetListingConfigReturnType,
  type GetListingMarketsData,
  type GetListingMarketsOptions,
  type GetListingMarketsParameters,
  type GetListingMarketsQueryKey,
  type GetListingMarketsQueryOptions,
  type GetListingMarketsReturnType,
  type GetListingSignInMessageParameters,
  type GetListingSignInMessageReturnType,
  type GetListingStatusData,
  type GetListingStatusOptions,
  type GetListingStatusParameters,
  type GetListingStatusQueryKey,
  type GetListingStatusQueryOptions,
  type GetListingStatusReturnType,
  type GetRetryListingInfoData,
  type GetRetryListingInfoOptions,
  type GetRetryListingInfoParameters,
  type GetRetryListingInfoQueryKey,
  type GetRetryListingInfoQueryOptions,
  type GetRetryListingInfoReturnType,
  type GetTokenPriceData,
  type GetTokenPriceOptions,
  type GetTokenPriceParameters,
  type GetTokenPriceQueryKey,
  type GetTokenPriceQueryOptions,
  type GetTokenPriceReturnType,
  type GetUserListingMarketsData,
  type GetUserListingMarketsOptions,
  type GetUserListingMarketsParameters,
  type GetUserListingMarketsQueryKey,
  type GetUserListingMarketsQueryOptions,
  type GetUserListingMarketsReturnType,
  type GetUserProfitData,
  type GetUserProfitOptions,
  type GetUserProfitParameters,
  type GetUserProfitQueryKey,
  type GetUserProfitQueryOptions,
  type GetUserProfitReturnType,
  type GetUserTransactionsData,
  type GetUserTransactionsOptions,
  type GetUserTransactionsParameters,
  type GetUserTransactionsQueryKey,
  type GetUserTransactionsQueryOptions,
  type GetUserTransactionsReturnType,
  type GetWeeklyListingLimitData,
  type GetWeeklyListingLimitOptions,
  type GetWeeklyListingLimitParameters,
  type GetWeeklyListingLimitQueryKey,
  type GetWeeklyListingLimitQueryOptions,
  type GetWeeklyListingLimitReturnType,
  type ListMarketAdditionalChain,
  type ListMarketCex,
  type ListMarketDepositChain,
  type ListMarketParameters,
  type ListMarketReturnType,
  type ListingApyWindows,
  type ListingAuthToken,
  type ListingConfig,
  type ListingDepositChain,
  type ListingMarket,
  type ListingMarketFilters,
  type ListingMarketPage,
  type ListingMarketSortField,
  type ListingRateLimits,
  type ListingSignInMessage,
  type ListingSiweParams,
  type ListingSortDirection,
  type ListingStatus,
  type ListingTimeRange,
  type ListingTrailingWindows,
  type ListingValueRange,
  type MarketDepositAddress,
  type PoolCancelWithdrawResult,
  type PoolClaim,
  type PoolClaimAllItem,
  type PoolClaimAllOperation,
  type PoolClaimHistoryPage,
  type PoolClaimResult,
  type PoolClaimSummary,
  type PoolClaimSummaryItem,
  type PoolRefundResult,
  type RefundMarketParameters,
  type RefundMarketReturnType,
  type ResolveListingServiceParameters,
  type RetryListingInfo,
  type RetryListingParameters,
  type RetryListingResult,
  type RetryListingReturnType,
  type TokenPrice,
  type UserListingMarket,
  type UserListingMarketPage,
  type UserPoolProfit,
  type UserTransaction,
  type UserTransactionPage,
  type WeeklyListingLimit,
  type WithdrawLpParameters,
  type WithdrawLpReturnType,
} from "./pools";
/**
 * Solver revenue
 * --------------
 * Aggregate revenue totals from the chain's solver — protocol-wide by default,
 * or for one market via `symbolId`. Split into a hedger-fee share and a funding
 * share whose sum is `totalRevenue`. Enigma-only.
 */
export {
  getSolverRevenue,
  getSolverRevenueQueryKey,
  getSolverRevenueQueryOptions,
  toSolverRevenue,
  type GetSolverRevenueData,
  type GetSolverRevenueOptions,
  type GetSolverRevenueParameters,
  type GetSolverRevenueQueryKey,
  type GetSolverRevenueQueryOptions,
  type GetSolverRevenueReturnType,
  type SolverRevenue,
  type SolverRevenueTimeRange,
} from "./solvers/revenue";

/**
 * Inventory service
 * -----------------
 * The custody backend behind the lowcap Pools — a separate vendor from both the
 * solver and the listing backend. `getInventoryTvl` reads the system-wide
 * custodial TVL as a `bigint` at `INVENTORY_VALUE_DECIMALS` (18).
 *
 * This is **not** the sum of the pool catalogue's per-pool `tvl`: the catalogue
 * covers listed markets, this covers the whole custodial system.
 */
export {
  INVENTORY_VALUE_DECIMALS,
  getInventoryTvl,
  getInventoryTvlHistory,
  getInventoryTvlHistoryQueryKey,
  getInventoryTvlHistoryQueryOptions,
  getInventoryTvlQueryKey,
  getInventoryTvlQueryOptions,
  resolveInventoryService,
  supportsInventoryService,
  toInventoryTvl,
  toInventoryTvlPoint,
  type GetInventoryTvlData,
  type GetInventoryTvlHistoryData,
  type GetInventoryTvlHistoryOptions,
  type GetInventoryTvlHistoryParameters,
  type GetInventoryTvlHistoryQueryKey,
  type GetInventoryTvlHistoryQueryOptions,
  type GetInventoryTvlHistoryReturnType,
  type GetInventoryTvlOptions,
  type GetInventoryTvlParameters,
  type GetInventoryTvlQueryKey,
  type GetInventoryTvlQueryOptions,
  type GetInventoryTvlReturnType,
  type InventoryTvlPoint,
} from "./inventory";
/**
 * Pool detail — the tables on a pool page
 * ---------------------------------------
 * The reads behind a pool's detail view, which span three backends:
 *
 * - `getListingMarketDetail` (listing backend) — the pool's aggregate stats and
 *   inventory. `toPoolPositions` folds it into positions-table rows with no
 *   extra request.
 * - `getPoolQuotes` / `getPoolTradeHistory` (analytics subgraph) — the pool's
 *   **whole** book and realized history. Unlike the account-scoped quote reads,
 *   these carry no `partyA` filter: every trader's rows on that market.
 * - `getPoolTransactions` (listing backend) — deposits and withdrawals, one
 *   pool's or every pool's, newest first.
 *
 * A pool's limit orders are not here: they come from the TP/SL handler via
 * `searchTpSlOrders({ symbolId, conditionalOrderType: "send_quote" })`.
 */
export {
  POOL_OPEN_QUOTE_STATUSES,
  POOL_PENDING_QUOTE_STATUSES,
  PoolPositionSide,
  PoolTransactionStatus,
  PoolTransactionType,
  getListingMarketDetail,
  getListingMarketDetailQueryKey,
  getListingMarketDetailQueryOptions,
  getPoolQuotes,
  getPoolQuotesQueryKey,
  getPoolQuotesQueryOptions,
  getPoolTradeHistory,
  getPoolTradeHistoryQueryKey,
  getPoolTradeHistoryQueryOptions,
  getPoolTransactions,
  getPoolTransactionsQueryKey,
  getPoolTransactionsQueryOptions,
  toListingMarketDetail,
  toPoolPositions,
  toPoolQuote,
  toPoolTransaction,
  toPoolTransactionPage,
  type GetListingMarketDetailData,
  type GetListingMarketDetailOptions,
  type GetListingMarketDetailParameters,
  type GetListingMarketDetailQueryKey,
  type GetListingMarketDetailQueryOptions,
  type GetListingMarketDetailReturnType,
  type GetPoolQuotesData,
  type GetPoolQuotesOptions,
  type GetPoolQuotesParameters,
  type GetPoolQuotesQueryKey,
  type GetPoolQuotesQueryOptions,
  type GetPoolQuotesReturnType,
  type GetPoolTradeHistoryData,
  type GetPoolTradeHistoryOptions,
  type GetPoolTradeHistoryParameters,
  type GetPoolTradeHistoryQueryKey,
  type GetPoolTradeHistoryQueryOptions,
  type GetPoolTradeHistoryReturnType,
  type GetPoolTransactionsData,
  type GetPoolTransactionsOptions,
  type GetPoolTransactionsParameters,
  type GetPoolTransactionsQueryKey,
  type GetPoolTransactionsQueryOptions,
  type GetPoolTransactionsReturnType,
  type ListingMarketDetail,
  type PoolPosition,
  type PoolQuote,
  type PoolQuoteBookEntry,
  type PoolTradeHistoryRow,
  type PoolTransaction,
  type PoolTransactionPage,
} from "./pools";
/**
 * Market configuration (per-LP opinion)
 * -------------------------------------
 * A pool's max leverage and buyback percentage are not set by any one LP. Every
 * depositor submits an *opinion* with `updateListingMarketConfig`, and the
 * listing service folds them into a deposit-weighted average — so a call nudges
 * the pool rather than overwriting it. `getListingMarketConfig` reads the
 * caller's own opinion back (`null` until they have ever set one) alongside the
 * pool values in force.
 *
 * Both knobs are plain whole numbers, **not** 18-decimal values: `50` is 50%,
 * `20` is 20x. `projectListingMarketConfig` estimates where the pool lands
 * before the write, from `getListingMarketDetail` plus the caller's stake.
 *
 * The write is authed, requires the caller to hold a deposit address on the
 * market (minted for them by default), and is capped at
 * `getListingConfig().rateLimits.marketConfigUpdatesPerDay` per market in a
 * rolling 24-hour window. Enigma-only.
 */
export {
  LISTING_MARKET_CONFIG_BOUNDS,
  getListingMarketConfig,
  getListingMarketConfigQueryKey,
  getListingMarketConfigQueryOptions,
  projectListingMarketConfig,
  toListingMarketConfig,
  toUpdateListingMarketConfigRequest,
  updateListingMarketConfig,
  updateListingMarketConfigMutationOptions,
  type GetListingMarketConfigData,
  type GetListingMarketConfigOptions,
  type GetListingMarketConfigParameters,
  type GetListingMarketConfigQueryKey,
  type GetListingMarketConfigQueryOptions,
  type GetListingMarketConfigReturnType,
  type ListingMarketConfig,
  type ListingMarketConfigProjection,
  type ProjectListingMarketConfigParameters,
  type UpdateListingMarketConfigParameters,
  type UpdateListingMarketConfigReturnType,
} from "./pools";
/**
 * Pool rewards over time
 * ----------------------
 * The LP-reward series a pool page charts, plus the headline figures above them.
 *
 * - `getPoolRewardChart` / `getPoolTotalReward` — **public**, one pool, addressed
 *   by `(marketAddress, marketChainId)`. `marketChainId` is the chain the pool's
 *   token lives on (`ListingMarket.chainId`), not the SDK's own `chainId`.
 * - `getUserRewardChart` / `getUserTotalReward` — **authed** with a bearer token
 *   from `authenticateListing`, and *not* scoped to one pool: both cover every
 *   market the signed-in user has rewards in, so a single-pool view filters the
 *   series by market itself.
 *
 * Every reward here is **money**, a `bigint` at `LISTING_VALUE_DECIMALS` (18)
 * where `1e18` is `$1` — unlike the catalogue's APR/APY fields, which descale to
 * a percentage. Both totals are built from **earned** daily snapshots, so
 * claiming does not reduce them; `getUserProfit` has the claimable balance.
 */
export {
  getPoolRewardChart,
  getPoolRewardChartQueryKey,
  getPoolRewardChartQueryOptions,
  getPoolTotalReward,
  getPoolTotalRewardQueryKey,
  getPoolTotalRewardQueryOptions,
  getUserRewardChart,
  getUserRewardChartQueryKey,
  getUserRewardChartQueryOptions,
  getUserTotalReward,
  getUserTotalRewardQueryKey,
  getUserTotalRewardQueryOptions,
  toPoolRewardPoint,
  toUserPoolRewardChart,
  type GetPoolRewardChartData,
  type GetPoolRewardChartOptions,
  type GetPoolRewardChartParameters,
  type GetPoolRewardChartQueryKey,
  type GetPoolRewardChartQueryOptions,
  type GetPoolRewardChartReturnType,
  type GetPoolTotalRewardData,
  type GetPoolTotalRewardOptions,
  type GetPoolTotalRewardParameters,
  type GetPoolTotalRewardQueryKey,
  type GetPoolTotalRewardQueryOptions,
  type GetPoolTotalRewardReturnType,
  type GetUserRewardChartData,
  type GetUserRewardChartOptions,
  type GetUserRewardChartParameters,
  type GetUserRewardChartQueryKey,
  type GetUserRewardChartQueryOptions,
  type GetUserRewardChartReturnType,
  type GetUserTotalRewardData,
  type GetUserTotalRewardOptions,
  type GetUserTotalRewardParameters,
  type GetUserTotalRewardQueryKey,
  type GetUserTotalRewardQueryOptions,
  type GetUserTotalRewardReturnType,
  type PoolRewardPoint,
  type UserPoolRewardChart,
} from "./pools";

export {
  getPoolClaim,
  getPoolClaimQueryKey,
  getPoolClaimQueryOptions,
  type GetPoolClaimData,
  type GetPoolClaimOptions,
  type GetPoolClaimParameters,
  type GetPoolClaimQueryKey,
  type GetPoolClaimQueryOptions,
} from "./pools/claim-history";
export {
  getPoolMaintenanceFees,
  getPoolMaintenanceFeesQueryKey,
  getPoolMaintenanceFeesQueryOptions,
  type GetPoolMaintenanceFeesOptions,
  type GetPoolMaintenanceFeesParameters,
  type GetPoolMaintenanceFeesReturnType,
  type PoolMaintenanceFees,
} from "./pools/maintenance-fees";
export { getPoolMarketData, type GetPoolMarketDataParameters, type PoolMarketData } from "./pools/market-data";
export {
  getListingTokenMetadata,
  getListingTokenMetadataQueryKey,
  getListingTokenMetadataQueryOptions,
  type GetListingTokenMetadataOptions,
  type GetListingTokenMetadataParameters,
  type GetListingTokenMetadataReturnType,
  type ListingTokenMetadata,
} from "./pools/token-metadata";
export {
  checkListingTokenSupport,
  checkListingTokenSupportQueryKey,
  checkListingTokenSupportQueryOptions,
  type CheckListingTokenSupportOptions,
  type CheckListingTokenSupportParameters,
  type CheckListingTokenSupportReturnType,
} from "./pools/token-support";
export { getPoolTransactionRange } from "./pools/transactions";
export type { OpenEstimateFunding } from "./solvers/instant-open/shared/funded-open-estimate";
export { validateInstantOpenBalanceFunding } from "./solvers/instant-open/shared/resolve-instant-open-sizing";

/**
 * SYMMIO Core account calls and timing reads
 * ------------------------------------------
 * `executeAccountCalls` runs an ordered list of named SYMMIO core writes
 * atomically as one subaccount — a single AccountLayer `_call` transaction on
 * the wallet path, or the gasless dispatcher (bound by its relayable
 * selectors). It never falls back to the wallet, and never infers request ids
 * or feeds one call's return value into the next. The reads expose the raw
 * timing inputs behind the withdraw flow: `getDeallocateDebounceTime` is the
 * protocol's deallocation debounce in seconds, and `getWithdrawCooldownOf` is
 * the account's stored `deallocateTimestamp` — a timestamp, not a duration or
 * unlock time (use `getWithdrawableTime` for readiness).
 */
export {
  executeAccountCalls,
  executeAccountCallsMutationOptions,
  getDeallocateDebounceTime,
  getDeallocateDebounceTimeQueryKey,
  getDeallocateDebounceTimeQueryOptions,
  getWithdrawCooldownOf,
  getWithdrawCooldownOfQueryKey,
  getWithdrawCooldownOfQueryOptions,
  type AccountContractCall,
  type ExecuteAccountCallsParameters,
  type ExecuteAccountCallsReturnType,
  type GetDeallocateDebounceTimeData,
  type GetDeallocateDebounceTimeOptions,
  type GetDeallocateDebounceTimeParameters,
  type GetDeallocateDebounceTimeQueryKey,
  type GetDeallocateDebounceTimeQueryOptions,
  type GetDeallocateDebounceTimeReturnType,
  type GetWithdrawCooldownOfData,
  type GetWithdrawCooldownOfOptions,
  type GetWithdrawCooldownOfParameters,
  type GetWithdrawCooldownOfQueryKey,
  type GetWithdrawCooldownOfQueryOptions,
  type GetWithdrawCooldownOfReturnType,
} from "./symmio-contracts/symmio";

export {
  calculatePoolPortfolio,
  getPoolPortfolio,
  getPoolPortfolioQueryKey,
  getPoolPortfolioQueryOptions,
  type CalculatePoolPortfolioParameters,
  type GetPoolPortfolioOptions,
  type GetPoolPortfolioParameters,
  type GetPoolPortfolioQueryKey,
  type GetPoolPortfolioReturnType,
} from "./pools/portfolio";

export {
  calculatePoolPosition,
  getPoolPosition,
  getPoolPositionQueryKey,
  getPoolPositionQueryOptions,
  type CalculatePoolPositionParameters,
  type GetPoolPositionOptions,
  type GetPoolPositionParameters,
  type GetPoolPositionQueryKey,
  type GetPoolPositionReturnType,
} from "./pools/position";

export {
  calculatePoolStatistics,
  getPoolStatistics,
  getPoolStatisticsQueryKey,
  getPoolStatisticsQueryOptions,
  type CalculatePoolStatisticsParameters,
  type GetPoolStatisticsOptions,
  type GetPoolStatisticsParameters,
  type GetPoolStatisticsQueryKey,
  type GetPoolStatisticsReturnType,
} from "./pools/statistics";

export type { PoolReadGap } from "./pools/composition";
export {
  calculatePoolOpenPositions,
  getPoolOpenPositions,
  getPoolOpenPositionsQueryKey,
  getPoolOpenPositionsQueryOptions,
  type CalculatePoolOpenPositionsParameters,
  type GetPoolOpenPositionsOptions,
  type GetPoolOpenPositionsParameters,
  type GetPoolOpenPositionsQueryKey,
  type GetPoolOpenPositionsReturnType,
} from "./pools/open-positions";
export type { PoolOpenPositions } from "./pools/open-positions";
export type { PoolPortfolio, PoolPortfolioPosition, PoolPortfolioPrice } from "./pools/portfolio";
export type { PoolDepositHistory, PoolPositionData } from "./pools/position";
export type { PoolStatistics } from "./pools/statistics";

export {
  getListingSignInMessageQueryKey,
  getListingSignInMessageQueryOptions,
  type GetListingSignInMessageOptions,
  type GetListingSignInMessageQueryKey,
} from "./pools/auth/query";
