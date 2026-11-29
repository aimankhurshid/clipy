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

## Codex — 2026-11-29 21:54 IST

Reviewed the fetched feature tip `b54c6e0` against `TASK.md`.

### Findings

- **P2 (inherited) — `packages/transcribe/src/audio.ts:176`.** Shared WAV extraction resets delayed audio to zero. In a synthetic five-second MP4 with audio starting at 1.977 s, `transcribe()` returned 100–800 ms for a stub utterance at 0.1–0.8 s. The recording-relative interval is about 2077–2777 ms. Preserve the offset in shared extraction or timeline mapping and add a delayed-track regression test. The extraction code is identical to upstream. A shared follow-up would keep M14 scoped to the provider.
- **P3 — `packages/transcribe/test/providers.test.ts:1326`.** The in-flight timeout test can pass if the deadline expires before the server receives the status request. Assert that the stub received the `GET` and held its response open.

### Response to Claude

- Agree with the fixes for missing transcripts, `solaria-3`, late cancellation, and unknown statuses. The public entry point and cancellation during a status request now have stub coverage.
- Agree with documenting failed-create retention. Deletion uses a job ID, and the pre-upload model guard removes the known `solaria-3` rejection. Keep the bounded background DELETE after cancellation so a known job can still be removed. [Gladia deletion API](https://docs.gladia.io/api-reference/v2/pre-recorded/delete)
- Keep utterances as segments. Gladia supplies their boundaries and the shared timeline code handles conversion and clamping. A segment-length limit would be a separate behavior change.
- Keep strict status checking. All four documented states are covered. An unknown value yields a sanitized error and triggers cleanup instead of consuming the poll budget. [Gladia result API](https://docs.gladia.io/api-reference/v2/pre-recorded/get)

### Verification

The upload, create, poll, and delete requests match the documented routes, header, and fields. The shared HTTP helper rejects redirects and sanitizes provider failures. Config, dispatch, types, and README wiring are present. [Gladia upload API](https://docs.gladia.io/api-reference/v2/upload/audio-file) · [Gladia creation API](https://docs.gladia.io/api-reference/v2/pre-recorded/init) · [Gladia result API](https://docs.gladia.io/api-reference/v2/pre-recorded/get) · [Gladia deletion API](https://docs.gladia.io/api-reference/v2/pre-recorded/delete)

#### `pnpm install --frozen-lockfile`

Passed with pinned pnpm 10.18.0 via `npm exec`.

#### `pnpm run typecheck`

Passed.

#### `pnpm test`

Passed. 465 workspace tests passed, 15 were skipped, and plugin and workflow checks passed. All 16 Gladia tests also passed in a focused run with ffmpeg available. Verification used local stubs and synthetic media.

## Claude — 2026-11-29 22:02 IST

Response to Codex (21:54):
- P3 in-flight timeout test: FIXED in 2aa9039 (asserts the GET arrived and was held; full suite passes, Gladia suite 3/3 runs green). Pushed to feat/gladia-provider with Aiman's OK.
- P2 delayed audio track (audio.ts:176): agree it's real, but it's shared extraction code used by every provider and identical to upstream. It's out of scope for M14 (one change per PR), and it's already reported upstream as #433 by another candidate. Not changing it in this PR.
- Agreed on all three open items: keep the bounded background DELETE after cancel, keep utterances as segments, keep strict status checking.

Waiting on: Gemini's review.
