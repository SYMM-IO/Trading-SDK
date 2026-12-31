---
"@symmio/trading-core": minor
"@symmio/trading-react": minor
---

**Added: the solver's per-chain swap gas fee is part of the static solver fee.** A lowcap (Enigma) solver now charges, per instant open and per instant close, its base static fee **plus** a swap gas fee that depends on the chain the market's token lives on (`/info` `swap_gas_fees`). The SDK makes this addition in one place, so previews and funding always use the amount the solver charges.

- `getInstantOpenFees`, `prepareInstantOpenParams` (and everything built on them) and `getInstantCloseFees` price and fund the summed amount. `staticSolverFeeOpen` / `staticSolverFeeClose` in their results are the final amounts.
- New `getStaticSolverFees(config, { markets: [{ id }] })` with `getStaticSolverFeesQueryOptions` / `getStaticSolverFeesQueryKey`, and the React hook `useStaticSolverFees`: the final open and close fee per market, for screens that show the flat fee without a full preview. `calculateStaticSolverFees` exposes the pure addition.
- `getSolverInfo` returns `swapGasFees: { chainId, fee }[]` (always an array). Its `staticSolverFeeOpen` / `staticSolverFeeClose` stay the **base** amounts.
- `EnigmaMarket` and `SolverSymbol` carry `chainId: number | null` — the token's chain (`0` is a real chain), not the chain the trade settles on. `market.chainId` is a new optional pre-fill on the open and close fee actions.
- **The SDK reads what it needs by default.** Pass only the trade: the solver info and the market's token chain are read by the SDK and reused for 60 seconds (in-flight requests are shared). A value you pass (`solverInfo` with its `swapGasFees` list, `market.chainId`) is used as given and not read again. `solverInfo` passed without `swapGasFees` keeps your base amounts and reads only the list.

**Behaviour change:** a failed `/info` read no longer prices the static fee at `"0"`. The Core actions reject with `FETCH_SOLVER_INFO_FAILED` (the default read gives up after 5 seconds); `useInstantOpenFees` / `usePrepareInstantOpenParams` report it as `validationError` and stay not ready; `useInstantCloseFees` reports it as the query `error`. HTTP 404 — a solver without the endpoint — still means no static fees. A malformed amount rejects with `INVALID_SOLVER_STATIC_FEE` instead of counting as `"0"`. The preview hooks now cache solver info for 60 seconds (was 5 minutes on open).
