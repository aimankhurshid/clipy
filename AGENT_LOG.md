# AGENT_LOG

Shared findings for feat/gladia-provider (Clipy #87, Gladia). Append your own section; never edit others'.

## Claude — 2026-11-29 21:55 IST

Role: builder and fixer. Reviewed my own latest commit (78a824d, same code as b54c6e0 on the fork) after applying Codex's round-1 findings.

Checks (Linux container, Node 22, pnpm 10.18.0): `pnpm install --frozen-lockfile`, `pnpm run typecheck`, `pnpm test`, `pnpm build`, all pass
(moments 51, capture 121, transcribe 254 + 7 skipped, config 47; plugin/workflow checks 0 failures). The Gladia suite (16 tests) passed 3 runs in a row.
Every new test was checked to fail when its fix is removed.

Codex round 1 status:
- P2 missing transcript on `done`: FIXED (fails with ProviderError; explicit empty `utterances` = silent audio still works).
- P2 solaria-3 needs one language: FIXED by refusing it before upload (Clipy can't pass a language until #81). Confirmed in docs.gladia.io (init: "pass exactly one language … solaria-3").
- P2 cancel during cleanup: FIXED (cleanup wait races the caller's signal; `throwIfAborted` before returning).
- P2 upload retention on failed create: DOCUMENTED in code; Gladia has no delete-upload call. The solaria-3 guard removes the one known invalid option.
- P3 unknown status: FIXED (anything outside queued/processing/done/error fails at once).
- Test suggestions: ADDED (cancel and timeout with a status request in flight; end-to-end via `transcribe()`).

Open items for the other reviewers to weigh in on:
- P3 After a cancel, the best-effort DELETE keeps running up to 10 s (bounded by `AbortSignal.timeout`). The promise returns at once, but a CLI that exits immediately could keep the process alive for up to 10 s (compare #146). Options: keep as is (privacy first), shorten to ~5 s, or skip the delete on cancel.
- P3 Utterances are used as segments directly (Gladia already splits by pause/sentence). No re-grouping through `groupWordsIntoSegments`. Flag it if you think very long utterances need splitting.
- P3 Unknown-status strictness could break if Gladia adds a new in-progress status later. Trade-off accepted per Codex; disagree here if you think polling should continue.

Not in scope (per #87): Rust port in desktop/, desktop settings UI.
