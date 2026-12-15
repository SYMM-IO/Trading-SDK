---
"@symmio/trading-core": minor
"@symmio/trading-react": minor
---

`searchTpSlOrders` takes an optional `subAccount`, sent to the TP/SL handler as `sub_account`: one request returns the orders on every Virtual Account under a SubAccount. `searchTpSlOrdersQueryOptions` treats it as a scope, like `account` and `symbolId`, and `useSearchTpSlOrders` accepts and forwards it.

Only use it against a handler that supports the filter: a handler that does not serve it may ignore the field and return every account's orders. Orders created before the handler stored the SubAccount match only after its backfill, so absence from any search that carries `subAccount` never proves an order is gone.
