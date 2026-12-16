---
"@symmio/trading-core": minor
"@symmio/trading-react": minor
---

`searchTpSlOrders` takes an optional `quoteIds`, sent to the TP/SL handler as `quote_ids`: one request returns the orders of every listed quote, on-chain or temporary (negative) ids as the handler stores them. An empty list returns an empty, complete page without a request; a `0`, fractional or unsafe id throws `INVALID_TPSL_QUOTE_ID`. `searchTpSlOrdersQueryOptions` treats it as a scope, and `useSearchTpSlOrders` accepts and forwards it.

A handler build that does not serve the filter may ignore it, so a caller that cannot rule that out keeps only rows on the ids it asked for.
