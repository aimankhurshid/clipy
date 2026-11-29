# TASK: Gladia transcription provider (Clipy hiring task M14, issue #87)

Owner: Aiman Khurshid (BITCS screening PR, deadline 30 Nov 2026 ~7:50 PM IST).
Repo: this fork of clipy-recorder/clipy. Claim posted on issue #87 (Gladia).

## Status
The implementation is DONE on branch `feat/gladia-provider` (one commit). Your job is to REVIEW it,
not rewrite it, unless you find a real problem.

## What the task requires (#87)
- New provider `packages/transcribe/src/providers/gladia.ts`, following `assemblyai.ts`.
- Gladia pre-recorded v2: POST /v2/upload (multipart field `audio`, header `x-gladia-key`) ->
  POST /v2/pre-recorded {audio_url} -> poll GET /v2/pre-recorded/{id} until status `done` (`error` fails).
  Utterance start/end are in SECONDS. DELETE /v2/pre-recorded/{id} removes the job and audio.
- Segments in ms on the recording's timeline, clamped to the recording length.
- Errors through ProviderError with no API key and no response body.
- AbortSignal honoured during upload and polling.
- Wired into transcribe/src/index.ts (runEngine), types.ts, config/src/schema.ts (KEYED_TRANSCRIPTION_KINDS), README provider list + "Where your data goes" table.
- Stub-server tests (no real key): success, HTTP error, failed job, cancel, timeout.

## Repo rules (CONTRIBUTING.md)
One change per PR. Tests included. No new dependencies. No telemetry. Nothing new leaves the machine
unless the README data table says so. Match the existing code style exactly.

## How to check
pnpm install --frozen-lockfile && pnpm run typecheck && pnpm test   (all must pass)

## Review checklist
1. Is the Gladia API usage correct per docs.gladia.io (endpoints, fields, statuses, units)?
2. Any way the key or response body can leak into an error or log?
3. AbortSignal, timeout and the best-effort delete: any hang, leak or swallowed real error?
4. Edge cases: empty utterances, missing result, unknown status, segments past the end.
5. Test quality: do the tests check behaviour, and would they fail on a real bug?
6. Style: does it match assemblyai.ts / revai.ts and the repo's conventions?

Report: concrete problems first (file + line + why), then optional suggestions. Do not push to
`feat/gladia-provider`; put any proposed fix on your own branch (codex/... or gemini/...).
