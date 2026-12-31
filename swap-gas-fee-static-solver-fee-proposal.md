### Design Proposal: Swap gas fee in the static solver fee

**Status**: approved by the user on 2026-12-31 and implemented on branch `feature/VIBE-2568/swap-gas-fee`. This file records the design as built.

**Goal**: the SDK prices and funds the lowcap solver's real flat fee — the base static fee plus the swap gas fee of the market's token chain — on open and on close, and reads what it needs by default.

**Background**: the lowcap solver (ticket VIBE-2568) now charges

```
open  static fee = static_solver_fee_open  + swap_gas_fees[market token chain]
close static fee = static_solver_fee_close + swap_gas_fees[market token chain]
```

on every open and every close, including partial closes. The chain is the chain the market's **token** lives on (`chain_id` on `/contract-symbols` and `/symbols`), not the chain the trade settles on. `chain_id: 0` is a real chain; a `null` chain, a chain with no row, and an empty list all add zero. There is no separate on-chain fee tag: the amount is taken inside the existing static solver fee.

**Reference**: the consumer app's own `/info` read and fee hooks (`lib/trading/vibecaps/api.ts`, `hooks/useVibecapsFees.ts`), which this change makes unnecessary.

**Design rules** (the user's SDK principle):

1. The SDK reads what it needs. A caller passes only the trade.
2. A value the caller passes is used as given and is not read again.
3. By default the SDK reads the value itself and reuses it for a short time.
4. The addition is made in one SDK function, used by open and close. Passed `solverInfo` is the raw `/info` data, never a pre-added amount.
5. Core and React follow the same rules.

**Public API**:

```ts
// @symmio/trading-core

/** One row of the solver's per-chain swap gas fees. */
export interface EnigmaSwapGasFee {
  chainId: number;
  fee: string;
}

export interface EnigmaSolverInfo {
  // ...existing fields; the two static fees stay the BASE amounts
  /** Always returned by getSolverInfo ([] when none). Omitted on a pre-fill = "list not supplied". */
  swapGasFees?: EnigmaSwapGasFee[];
}

// EnigmaMarket and SolverSymbol gain: chainId: number | null   (token chain)
// InstantOpenMarketData and InstantCloseFeesMarketData gain: chainId?: number | null   (pre-fill)

/** Final open and close fee per market, from one /info read and at most one market-list read. */
export function getStaticSolverFees(
  config: Config,
  parameters: {
    markets: readonly { id: number; chainId?: number | null }[];
    solverInfo?: EnigmaSolverInfo;
    chainId?: number;
    solverId?: SolverId;
  },
): Promise<{ marketId: number; staticSolverFeeOpen: string; staticSolverFeeClose: string }[]>;

export function getStaticSolverFeesQueryKey(options): readonly ["getStaticSolverFees", unknown];
export function getStaticSolverFeesQueryOptions(config, options): GetStaticSolverFeesQueryOptions;

/** The pure addition, exact at 18 decimals. Throws INVALID_SOLVER_STATIC_FEE on a malformed used amount. */
export function calculateStaticSolverFees(
  solverInfo: EnigmaSolverInfo,
  marketChainId: number | null,
): { staticSolverFeeOpen: string; staticSolverFeeClose: string };

// @symmio/trading-react
export function useStaticSolverFees(
  parameters: GetStaticSolverFeesOptions & ConfigParameter,
): UseQueryResult<GetStaticSolverFeesData, SymmioRequestError>;
```

No signature of an existing action or hook changes. `getInstantOpenFees`, `prepareInstantOpenParams` and `getInstantCloseFees` keep their parameters and now report and fund the summed amount.

**What "passed" means**:

| Caller passes                         | SDK does                                                       |
| ------------------------------------- | -------------------------------------------------------------- |
| no `solverInfo`                       | reads `/info`, reuses it for 60 s                              |
| `solverInfo` with `swapGasFees`       | no `/info` read                                                |
| `solverInfo` without `swapGasFees`    | keeps the base amounts, reads `/info` for the list only        |
| `swapGasFees: []`                     | adds zero, does not read the market list                       |
| no `market.chainId`                   | looks the chain up by market id (market list, reused for 60 s) |
| `market.chainId` = a number or `null` | no lookup; `null` adds zero, `0` is a real chain               |

**Behaviour change** (called out in the changeset): a failed `/info` read is an error, not a zero fee. Core rejects with `FETCH_SOLVER_INFO_FAILED` (the default read gives up after 5 s); the React open previews report it as `validationError` and stay not ready; `useInstantCloseFees` reports it as the query `error`. HTTP 404 — a solver without the endpoint — still means no static fees. A malformed amount rejects instead of counting as zero.

**Internal modules**:

- `solvers/shared/static-solver-fees.ts` — `calculateStaticSolverFees`: validation and the exact addition.
- `solvers/shared/solver-read-cache.ts` — per-`Config` 60 s reuse of a default solver read, shared in-flight request, failures not kept.
- `solvers/shared/resolvers/resolve-solver-info.ts` — reworked: the read rules above, for one market or many (`resolveSolverInfoForMarkets`).
- `solvers/shared/resolvers/resolve-market.ts` — carries the token chain (`marketChainId` in, `chainId` out) so an open that already read the market row needs no second read.
- `solvers/get-static-solver-fees/` — the new action and its query options.
- `solvers/get-solver-info`, `solvers/markets`, `solvers/symbols` — the new fields.
- `trading-react/src/instant-layer/use-static-solver-fee-inputs.ts` — shared static-fee inputs of the open and close preview hooks.
- `trading-react/src/solvers/use-static-solver-fees.ts` — the new hook.

**Package placement**: reads, rules, cache and math are framework-agnostic and live in `core`. `react` only wires its cached queries into the same pre-fills and calls core's pure addition for the balance-sized estimate; it holds no fee math and no module-level state.

**Docs impact** (`apps/docs`): updated `core/solvers` (solver info, new `getStaticSolverFees` section, market `chainId`), `core/solvers/instant-open`, `core/solvers/instant-close`, `react/solvers` (solver info, new `useStaticSolverFees` section), `react/solvers/instant-close`, `react/instant-layer`.

**Web app impact** (`apps/web`): the solver info card now shows the swap gas fee rows. The open and close fee previews need no change: they already show `staticSolverFeeOpen` / `staticSolverFeeClose`, which are now the final amounts. `apps/web` type-checks.

**Generated types**: `types/generated/enigma-solver.ts` carries only the three hunks the generator emits for this change (`chain_id` on `ApiContractSymbol` and `ApiSymbolResponse`, `ApiSwapGasFeeInfo`, `swap_gas_fees`). A full regeneration against the production Swagger also produces about 490 lines of unrelated drift, left for a separate change.

**Out of scope**:

- Moving the per-quote close-fee multiplication of the consumer app into the SDK.
- Any change to rate-based solver fees, fee caps, or the on-chain fee tags.
- A full regeneration of the Enigma solver types.

**Open questions** (for the solver team; none blocks this change):

1. Can a market's token chain change after listing? The SDK reuses the market list for 60 s.
2. Is the swap gas fee part of the signed fee cap check, or outside it?
3. Will production publish the list for all chains at once?
