---
"@symmio/trading-core": minor
"@symmio/trading-react": minor
---

Instant-open submits now have a time limit and a way to tell a refusal from an unknown outcome.

- `instantOpen`, `instantOpenAuto`, `prepareInstantOpenParams`, `submitPreparedInstantOpen`, `sendInstantOpen` and `sendRasaInstantOpen` accept `timeoutMs` (default 30 s; before, a submit could wait forever). A bad value throws `INVALID_TIMEOUT` before anything is signed. A timed-out submit throws the existing `SEND_INSTANT_OPEN_FAILED` / `SEND_RASA_INSTANT_OPEN_FAILED` with `status: 0`.
- New pure helper `classifyInstantOpenSubmitError(error)` (core, re-exported by react) returns `"notSent" | "rejected" | "unknown"`. Only a clear refusal is `"rejected"`; on `"unknown"` the order may exist, so look it up with `findInstantOpenByUuid` instead of resubmitting. It also reads a React hook's `SymmioRequestError` through its `cause`.
- `INSTANT_OPEN_INVALID_RESPONSE` (a reply without a temporary id) now says the outcome is unknown instead of "The solver did not accept the instant-open request." Error codes are unchanged.
