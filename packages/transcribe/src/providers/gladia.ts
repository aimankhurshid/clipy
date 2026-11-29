/** Gladia pre-recorded v2: upload the audio, start a job, poll until it finishes, then delete the job. */
import { z } from "zod";
import { readFile } from "node:fs/promises";
import { throwIfAborted } from "../audio.js";
import { toTimeline } from "../chunking.js";
import { speakerField, uploadProgress, type AudioInput, type EngineOutput } from "./common.js";
import { joinUrl, ProviderError, request, requestJson, sleep } from "./http.js";

export const GLADIA_BASE_URL = "https://api.gladia.io";

/** How long the best-effort job deletion may take before it is abandoned. */
const DELETE_TIMEOUT_MS = 10_000;

/** Job statuses Gladia documents; anything else fails at once rather than polling until the timeout. */
const STATUSES = new Set(["queued", "processing", "done", "error"]);

/**
 * Models that need exactly one spoken language in `language_config`, which
 * Clipy cannot pass yet (#81). Refused before the upload, so no audio is sent
 * for a job Gladia would reject.
 */
const MODELS_NEEDING_LANGUAGE = new Set(["solaria-3"]);

const Upload = z.object({ audio_url: z.string().min(1) }).passthrough();
const Created = z.object({ id: z.string().min(1) }).passthrough();

const Utterance = z
  .object({
    start: z.number(),
    end: z.number(),
    text: z.string(),
    speaker: z.union([z.number(), z.string()]).nullish(),
    language: z.string().nullish(),
  })
  .passthrough();

const Job = z
  .object({
    id: z.string(),
    status: z.string(),
    result: z
      .object({
        transcription: z
          .object({
            languages: z.array(z.string()).nullish(),
            utterances: z.array(Utterance).nullish(),
          })
          .passthrough()
          .nullish(),
      })
      .passthrough()
      .nullish(),
  })
  .passthrough();

export interface GladiaLimits {
  pollIntervalMs?: number;
  /** Give up after this long; long recordings take a while to process. */
  timeoutMs?: number;
}

export async function transcribeGladia(
  input: AudioInput,
  config: { apiKey: string; model?: string; baseUrl?: string; diarize?: boolean },
  limits: GladiaLimits = {},
): Promise<EngineOutput> {
  const provider = "gladia";
  const base = config.baseUrl || GLADIA_BASE_URL;
  const model = config.model?.trim() || undefined;
  const auth = { "x-gladia-key": config.apiKey };
  const pollMs = limits.pollIntervalMs ?? 3000;
  const timeoutMs = limits.timeoutMs ?? 60 * 60 * 1000;
  let reported = 0;
  const report = (fraction: number) => {
    if (fraction > reported) {
      reported = fraction;
      input.onProgress?.(fraction);
    }
  };

  throwIfAborted(input.signal);
  if (model && MODELS_NEEDING_LANGUAGE.has(model.toLowerCase())) {
    throw new ProviderError(provider, undefined, `the ${model} model needs one fixed spoken language, which Clipy cannot set yet; use solaria-1 or no model`);
  }
  const audio = await readFile(input.wavPath);
  const form = new FormData();
  form.append("audio", new Blob([new Uint8Array(audio)], { type: "audio/wav" }), "audio.wav");
  const up = Upload.safeParse(
    await requestJson(
      provider,
      joinUrl(base, "v2/upload"),
      { method: "POST", headers: auth, body: form },
      input.signal,
      undefined,
      { onUploadProgress: uploadProgress(input.onProgress ? report : undefined, 0.2) },
    ),
  );
  if (!up.success) throw new ProviderError(provider, 200, "upload answer had no audio_url");
  report(0.2);

  // Gladia has no call to delete an upload on its own: if creating the job
  // fails from here on, the uploaded audio stays under Gladia's retention.
  const body: Record<string, unknown> = { audio_url: up.data.audio_url };
  if (model) body.model = model;
  if (config.diarize) body.diarization = true;
  const created = Created.safeParse(
    await requestJson(
      provider,
      joinUrl(base, "v2/pre-recorded"),
      { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(body) },
      input.signal,
    ),
  );
  if (!created.success) throw new ProviderError(provider, 200, "unexpected answer shape");

  // Polled by id on the configured base URL, never the answer's result_url,
  // so the key only ever goes to the host the user chose.
  const jobUrl = joinUrl(base, `v2/pre-recorded/${encodeURIComponent(created.data.id)}`);
  const started = Date.now();
  let job: z.infer<typeof Job> = { id: created.data.id, status: "queued" };
  const deadline = new AbortController();
  const timeoutError = new ProviderError(provider, undefined, "timed out waiting for the transcript");
  const pollSignal = input.signal ? AbortSignal.any([input.signal, deadline.signal]) : deadline.signal;
  const timer = setTimeout(() => deadline.abort(timeoutError), timeoutMs);
  try {
    while (job.status !== "done") {
      if (job.status === "error") throw new ProviderError(provider, undefined, "the provider reported an error for this audio");
      await sleep(pollMs, pollSignal);
      const next = Job.safeParse(await requestJson(provider, jobUrl, { headers: auth }, pollSignal));
      if (!next.success) throw new ProviderError(provider, 200, "unexpected answer shape");
      if (!STATUSES.has(next.data.status)) throw new ProviderError(provider, 200, "unknown job status");
      job = next.data;
      report(Math.min(0.95, 0.2 + (Date.now() - started) / Math.max(60_000, input.info.durationSec * 300)));
    }
  } catch (err) {
    if (pollSignal.reason === timeoutError) throw timeoutError;
    throw err;
  } finally {
    clearTimeout(timer);
    // The job holds the audio and the transcript on Gladia's side; delete it
    // whether it finished, failed, timed out or was cancelled. A cancel,
    // even one that arrives while the delete runs, returns at once and
    // leaves the delete running.
    await settledOrAborted(deleteJob(provider, jobUrl, auth), input.signal);
  }
  throwIfAborted(input.signal);

  // Times are seconds. A finished job always carries an utterance list (empty
  // for silent audio); one without it is a broken answer, not "no speech".
  const transcription = job.result?.transcription;
  if (!transcription || !Array.isArray(transcription.utterances)) {
    throw new ProviderError(provider, 200, "the answer had no transcript");
  }
  const segments = transcription.utterances.map((u) => ({
    start: u.start,
    end: u.end,
    text: u.text,
    ...speakerField(u.speaker, config.diarize),
  }));
  const language = transcription.languages?.find((l) => l.trim()) || transcription.utterances.find((u) => u.language?.trim())?.language;
  report(1);
  return {
    segments: toTimeline(segments, input.info.durationSec),
    language: language?.trim() || undefined,
    engine: `gladia${model ? `:${model}` : ""}`,
    gaps: [],
  };
}

/** Best effort: a failed or slow delete never hides the real outcome. */
async function deleteJob(provider: string, jobUrl: string, auth: Record<string, string>): Promise<void> {
  try {
    const res = await request(provider, jobUrl, { method: "DELETE", headers: auth }, AbortSignal.timeout(DELETE_TIMEOUT_MS));
    await res.body?.cancel().catch(() => undefined);
  } catch {
    // Ignored on purpose.
  }
}

/** Resolves when `p` settles or `signal` aborts, whichever comes first. */
function settledOrAborted(p: Promise<unknown>, signal?: AbortSignal): Promise<void> {
  if (!signal) return p.then(() => undefined);
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      signal.removeEventListener("abort", done);
      resolve();
    };
    signal.addEventListener("abort", done, { once: true });
    p.then(done, done);
  });
}
