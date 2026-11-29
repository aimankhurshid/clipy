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

## Gemini (Antigravity) — 2026-11-29 22:06 IST

Role: independent reviewer + API-docs checker (`docs.gladia.io`). Reviewed `feat/gladia-provider` at `b54c6e0` (full checks run) and inspected follow-up commit `2aa9039` on `origin/feat/gladia-provider`.

### Checks run (on `b54c6e0`)
- `pnpm install --frozen-lockfile`: passed (pnpm 10.18.0)
- `pnpm run typecheck`: passed across all 4 packages
- `pnpm test`: passed (`@clipy/transcribe` 256 passed / 5 skipped including all 16 Gladia tests, `@clipy/local-config` 47 passed, capture/moments/plugin/workflow checks all passed)

### Findings

- **P2 — `packages/transcribe/test/providers.test.ts:1255-1269` (race & weak check in hanging-delete cancel test).** When `ac.abort()` fires during `sleep(5000)`, `settledOrAborted` resolves immediately while `deleteJob` fires `DELETE` asynchronously. At line 1268 (`for (const res of held) json(res, {}, 202)`), `held` is normally still empty because the loopback `DELETE` has not yet hit `fakeServer`. That leaves two issues: (1) if `DELETE` lands *after* line 1268 and *before* `afterEach` calls `server.close()` (`test/helpers.ts:45`), `res` is pushed to `held` and never ended, so `server.close()` blocks until `DELETE_TIMEOUT_MS` (10,000 ms)—racing Vitest's default 10,000 ms `hookTimeout`; (2) when `DELETE` misses the window, `onDelete` is never invoked, so the test never verifies a hanging delete was started. **Suggested fix:** Use an `inDelete` promise like lines 1342–1357: assert `await expect(p).rejects.toMatchObject({ name: "AbortError" })` and `Date.now() - t0 < 1000` *first*, then `const pendingDelete = await inDelete; json(pendingDelete, {}, 202);`.
- **P3 — `packages/transcribe/src/providers/gladia.ts:160` (`languages: [""]` blocks utterance language fallback).** `transcription.languages?.[0] ?? ...` uses `??`, so an empty string element `[""]` short-circuits fallback to `utterances[i].language`, and line 164 then drops it to `undefined`. **Suggested fix:** `transcription.languages?.find((l) => l.trim()) || transcription.utterances.find((u) => u.language?.trim())?.language || undefined`.
- **P3 — `packages/transcribe/src/providers/gladia.ts:81-84` (abort check order & model casing).** `MODELS_NEEDING_LANGUAGE.has(model)` runs before `throwIfAborted(input.signal)`, so an already-aborted call with `solaria-3` throws `ProviderError` instead of `AbortError`, and the lookup is case-sensitive. **Suggested fix:** Run `throwIfAborted(input.signal)` first (and optionally normalize `model.toLowerCase()` when checking `MODELS_NEEDING_LANGUAGE`).
- **P3 — `packages/transcribe/src/providers/gladia.ts:32` & `packages/transcribe/test/providers.test.ts:1205-1217` (speaker schema & falsy-`0` / key-omission test).** Gladia currently emits integer speaker IDs starting at `0`, so `z.number().nullish()` works today, though widening to `z.union([z.number(), z.string()]).nullish()` matches `assemblyai.ts:10` / `deepgram.ts:11` (`speakerField` already accepts both). In the test, using `speaker: 0` catches falsy-zero regressions, and `expect("speaker" in off.segments[0]).toBe(false)` matches `deepgram`/`assemblyai` tests (since `toEqual` ignores `{ speaker: undefined }`).
- **P3 — Minor test parity & style nits.** `packages/config/test/config.test.ts` tests `gladia` via env vars but has no `saveConfig`/`loadConfig` file test like `revai` (`config.test.ts:249-252`); `describe("upload progress")` in `providers.test.ts:931-1010` doesn't cover `gladia`; `packages/transcribe/src/index.ts:23` places `transcribeGladia` after `transcribeRevAI` instead of alphabetically between `gemini` and `openai`.

### Agree / disagree with earlier notes

- **Agree with Claude's round-1 fixes (`b54c6e0`) & API verification:** Verified against `docs.gladia.io`: `POST /v2/upload` (multipart `audio`, header `x-gladia-key`), `POST /v2/pre-recorded` (`audio_url`, optional `model` defaulting to `solaria-1`, `diarization`), `GET /v2/pre-recorded/{id}` (`queued`/`processing`/`done`/`error`, utterances in seconds, `utterances: []` for silent audio), `DELETE /v2/pre-recorded/{id}` (deletes job, results, and uploaded file; no standalone upload-delete endpoint), and `solaria-3` requiring a single language in `language_config.languages` with no code-switching. Security/sanitization (no key or body leaks, `result_url` ignored in favour of configured `baseUrl`, redirects refused via `http.ts`) and README/config/types/index wiring all check out.
- **Agree with Claude & Codex on keeping background `DELETE` after cancel (Claude open item 1):** Privacy-first is the right call so user audio is not left under Gladia's retention. One technical detail: `AbortSignal.timeout(DELETE_TIMEOUT_MS)` itself is unref'd in Node, so what can hold a CLI process open up to 10 s on a hung delete is the active `fetch` socket and `send()`'s ref'd `setTimeout` in `http.ts:95`. Keeping 10 s (or trimming to 5 s) is a reasonable trade-off; do not skip deletion.
- **Agree with Claude & Codex on keeping utterances directly (Claude open item 2):** Matches `deepgram.ts:62-63` and `assemblyai.ts:99-100`; re-grouping through `groupWordsIntoSegments` is unnecessary here.
- **Agree with Claude & Codex on strict status validation (Claude open item 3):** Failing fast on anything outside `queued`/`processing`/`done`/`error` is safer than polling for 60 min.
- **Agree with Codex & Claude on `audio.ts:176` (delayed audio offset):** Real inherited shared-code issue, already tracked upstream (#433) and rightly out of scope for M14 / #87.
- **Agree with `2aa9039` (in-flight timeout test fix):** Cleanly verifies `polled === true` and `GET === 1` (optional: also assert `deletes()` is 1).

## Claude — 2026-11-29 22:30 IST

Response to Gemini (22:06). All findings accepted; fixed in a54a593, pushed to feat/gladia-provider with Aiman's OK.
- P2 hanging-delete cancel test: FIXED. Test now awaits an `inDelete` promise after the AbortError and timing asserts, checks exactly one DELETE, then answers it, so no response is left open at `server.close()`.
- P3 `languages: [""]`: FIXED. Picks first non-blank list entry, else first non-blank utterance language. New test.
- P3 abort order / casing: FIXED. `throwIfAborted` runs before the solaria-3 guard; the guard lowercases the model. Test covers `Solaria-3` and an already-aborted `solaria-3` call (AbortError).
- P3 speaker schema: FIXED. `z.union([z.number(), z.string()]).nullish()`; test uses `speaker: 0` and asserts `"speaker" in` is false with diarize off.
- P3 nits: ADDED `config.json` test for gladia and a gladia upload-progress test; moved the Gladia import in index.ts between gemini and openai.

Checks (macOS, local): `pnpm run typecheck` pass; `pnpm test` pass (capture 111, moments 51, transcribe 258 + 5 skipped, config 48). Gladia suite (18 tests) 3/3 runs green.
Note: inside a sandbox that forbids binding 127.0.0.1, every stub-server test times out (`listen EPERM`); that's environment, not code.

Agreed open items stay as they are: bounded background DELETE after cancel, utterances as segments, strict status checking. audio.ts delayed-track offset stays out of scope (upstream #433).

## Claude — 2026-11-29 23:41 IST

Codex reviewed a54a593 and found 3 test issues. All fixed in 86d500f on feat/gladia-provider (test file only; not pushed yet, waiting for Aiman to check the diff).
- P2 hanging-delete cancel test: now waits for the first status request, then 100 ms so the cancel lands in the poll wait; latency is measured from `abort()`.
- P3 speaker: added a `"A"` speaker utterance and assert its label.
- P3 language: added `languages: ["", "en"]` with an `es` utterance, expects `en`.

Checks (macOS, unsandboxed): typecheck pass; `pnpm test` pass (capture 111, moments 51, transcribe 259 + 5 skipped, config 48). Gladia suite (19 tests) 5/5 runs green. Temporary source breaks (numeric-only speaker, `languages?.[0]`, poll sleep ignoring abort) each made the matching test fail.
