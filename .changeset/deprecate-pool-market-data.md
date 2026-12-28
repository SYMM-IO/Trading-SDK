---
"@symmio/trading-core": minor
---

**Deprecated:** `getPoolMarketData`, `GetPoolMarketDataParameters` and `PoolMarketData`. The legacy `GET /v2/pools` endpoint behind them reports the pool's TVL as `marketCap`, and its `apr` is not reliable. Use `getListingMarkets`, whose rows carry the real `marketCap`, `tvl` and `apr`; it has no lookup by a list of addresses. Nothing changes at runtime: the function still works and will be removed in a later major release.
