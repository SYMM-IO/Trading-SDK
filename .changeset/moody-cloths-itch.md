---
"@symmio/trading-core": minor
"@symmio/trading-react": minor
---

Expose the optional status on gasless acceptance events. A completed replay can succeed before a status read supplies its transaction hash. Hash-returning writes report `GASLESS_SUCCEEDED_WITHOUT_TX` with the successful request ID in that case. Follow that ID for the hash and avoid resubmitting the action.

Validate status records against the original request and service. A verified failed request frees its nonce stream for a new user action. React preserves successful relay progress and refreshes affected account reads even when the hash is unavailable.
