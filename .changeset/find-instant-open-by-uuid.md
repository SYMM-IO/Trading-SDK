---
"@symmio/trading-core": minor
"@symmio/trading-react": minor
---

Add `findInstantOpenByUuid` (core) and `useFindInstantOpenByUuid` (react): look up an Enigma instant open by the uuid it was prepared with after its submit reply was lost. Reads the solver's pending list and the events subgraph's `SendQuote` events and returns `pending`, `opened` or `notFound` with the subgraph's indexed time. A `SendQuote` counts only when it belongs to `partyA` or one of its virtual accounts; each source gets `timeoutMs` (default 10 s); a failed or timed-out source with nothing found throws instead of reporting `notFound`.
