// Ingest: facts about a media file, a 720p proxy for smooth preview, waveform peaks,
// silences, and (when a local speech model is installed) a word-level transcript.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Transcript } from "@editor/schema";

const run = promisify(execFile);
type Range = [number, number]; // seconds

export interface Probe { durationSec: number; hasVideo: boolean; hasAudio: boolean; width?: number; height?: number }

export async function probe(path: string): Promise<Probe> {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "json", path]);
  const j = JSON.parse(stdout);
  const v = j.streams?.find((s: any) => s.codec_type === "video");
  return {
    durationSec: parseFloat(j.format?.duration ?? "0") || 0,
    hasVideo: !!v,
    hasAudio: !!j.streams?.some((s: any) => s.codec_type === "audio"),
    width: v?.width,
    height: v?.height,
  };
}

/** 720p H.264 proxy with a keyframe every second, so the timeline can seek instantly. */
export async function makeProxy(src: string, out: string, fps = 30): Promise<string> {
  await mkdir(dirname(out), { recursive: true });
  await run("ffmpeg", ["-v", "error", "-y", "-i", src, "-vf", "scale=-2:'min(720,ih)'", "-c:v", "libx264", "-preset", "veryfast", "-crf", "26",
    "-g", String(fps), "-keyint_min", String(fps), "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", out], { maxBuffer: 16 << 20 });
  return out;
}

/** Waveform peaks, `perSec` values per second, each 0..1. Written as JSON for the timeline. */
export async function peaks(src: string, out: string, perSec = 50): Promise<number[]> {
  const rate = 8000;
  const { stdout } = await run("ffmpeg", ["-v", "error", "-i", src, "-vn", "-ac", "1", "-ar", String(rate), "-f", "s16le", "-"], { encoding: "buffer", maxBuffer: 1 << 30 });
  const samples = new Int16Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.byteLength / 2));
  const step = Math.floor(rate / perSec);
  const result: number[] = [];
  for (let i = 0; i < samples.length; i += step) {
    let max = 0;
    for (let j = i; j < Math.min(i + step, samples.length); j++) max = Math.max(max, Math.abs(samples[j]));
    result.push(+(max / 32768).toFixed(3));
  }
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify(result));
  return result;
}

/** Silent stretches of at least `minSec` quieter than `noiseDb`. */
export async function detectSilences(src: string, noiseDb = -35, minSec = 0.3): Promise<Range[]> {
  const { stderr } = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", src, "-vn", "-af", `silencedetect=noise=${noiseDb}dB:d=${minSec}`, "-f", "null", "-"], { maxBuffer: 64 << 20 });
  return parseSilences(stderr, (await probe(src)).durationSec);
}

export function parseSilences(log: string, durationSec: number): Range[] {
  const out: Range[] = [];
  let start: number | null = null;
  for (const line of log.split("\n")) {
    const s = line.match(/silence_start: (-?[\d.]+)/);
    const e = line.match(/silence_end: ([\d.]+)/);
    if (s) start = Math.max(0, parseFloat(s[1]));
    if (e && start !== null) { out.push([start, parseFloat(e[1])]); start = null; }
  }
  if (start !== null) out.push([start, durationSec]); // silent to the end
  return out;
}

export const FILLERS = new Set(["um", "uh", "erm", "er", "ah", "hmm", "uhm", "mm"]);

/** Time ranges of filler words ("um", "uh"…) in a transcript. */
export function fillerRanges(t: Transcript): Range[] {
  return t.filter((w) => FILLERS.has(w.text.toLowerCase().replace(/[^a-z]/g, ""))).map((w) => [w.start, w.end] as Range);
}

/**
 * The parts of a clip to keep: everything except silences longer than `minSilence`
 * (each shrunk by `pad` so speech isn't clipped) and the given extra cuts (filler words).
 */
export function keepRanges(durationSec: number, silences: Range[], opts: { minSilence?: number; pad?: number; minKeep?: number; extraCuts?: Range[] } = {}): Range[] {
  const { minSilence = 0.3, pad = 0.08, minKeep = 0.1, extraCuts = [] } = opts;
  const cuts = [
    ...silences.filter(([a, b]) => b - a >= minSilence).map(([a, b]) => [a === 0 ? 0 : a + pad, b >= durationSec ? durationSec : b - pad] as Range),
    ...extraCuts,
  ].filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const keep: Range[] = [];
  let at = 0;
  for (const [a, b] of cuts) {
    if (a > at) keep.push([at, a]);
    at = Math.max(at, b);
  }
  if (at < durationSec) keep.push([at, durationSec]);
  return keep.filter(([a, b]) => b - a >= minKeep);
}

/**
 * Word timings from a local speech model: the HyperFrames CLI's (Parakeet or whisper.cpp), else faster-whisper.
 * Returns null when no local model is installed or nobody speaks. Never uses the paid HeyGen engine.
 */
export async function transcribe(src: string, hfBin: string, env: NodeJS.ProcessEnv): Promise<Transcript | null> {
  try {
    const { stdout } = await run(hfBin, ["transcribe", src, "--engine", "auto", "--no-runtime-install", "--optional", "--json"], { env, maxBuffer: 64 << 20, timeout: 30 * 60_000 });
    const t = parseTranscript(JSON.parse(stdout));
    if (t) return t;
  } catch { /* not installed: try faster-whisper */ }
  // a Python with faster-whisper: EDIGATOR_PYTHON, or the one the faceless-shorts skill installs
  const python = process.env.EDIGATOR_PYTHON ?? join(homedir(), ".faceless-shorts/venv/bin/python");
  if (!existsSync(python)) return null;
  try {
    const { stdout } = await run(python, [fileURLToPath(new URL("./whisper.py", import.meta.url)), src, process.env.EDIGATOR_WHISPER_MODEL ?? "small.en"], { maxBuffer: 64 << 20, timeout: 60 * 60_000 });
    return parseTranscript(JSON.parse(stdout));
  } catch (e) {
    console.error(`transcription failed: ${e instanceof Error ? e.message.slice(-400) : e}`);
    return null;
  }
}

/** Tempo and beat phase of a music file (local, numpy only), or null when it can't be found. */
export async function detectBeats(src: string): Promise<{ bpm: number; offsetSec: number } | null> {
  const python = process.env.EDIGATOR_PYTHON ?? join(homedir(), ".faceless-shorts/venv/bin/python");
  if (!existsSync(python)) return null;
  try {
    const { stdout } = await run(python, [fileURLToPath(new URL("./beats.py", import.meta.url)), src], { timeout: 5 * 60_000 });
    return JSON.parse(stdout);
  } catch { return null; }
}

/** Speak lines with the local Kokoro voice into a WAV. null when the model or Python isn't installed. */
export async function speak(lines: string[], out: string, o: { voice?: string; speed?: number; gapSec?: number; gaps?: number[] } = {}): Promise<{ durationSec: number; lines?: [number, number][] } | null> {
  const python = process.env.EDIGATOR_PYTHON ?? join(homedir(), ".faceless-shorts/venv/bin/python");
  if (!existsSync(python)) return null;
  const spec = `${out}.json`;
  await writeFile(spec, JSON.stringify({ lines, ...o }));
  try {
    const { stdout } = await run(python, [fileURLToPath(new URL("./speak.py", import.meta.url)), spec, out], { maxBuffer: 8 << 20, timeout: 30 * 60_000 });
    return JSON.parse(stdout);
  } catch { return null; } finally { await rm(spec, { force: true }); }
}

/** Accept the shapes transcripts come in: {words:[…]}, {segments:[{words}]}, or a bare array. */
export function parseTranscript(j: any): Transcript | null {
  if (!j || j.skipped || j.ok === false) return null;
  const words: any[] = Array.isArray(j) ? j
    : j.words ?? j.transcript?.words ?? (j.segments ?? []).flatMap((s: any) => s.words ?? []);
  const out = words
    .map((w) => ({ text: String(w.text ?? w.word ?? "").trim(), start: Number(w.start), end: Number(w.end) }))
    .filter((w) => w.text && Number.isFinite(w.start) && Number.isFinite(w.end) && w.end >= w.start);
  return out.length ? out : null;
}

export async function readTranscriptFile(path: string): Promise<Transcript> {
  const t = parseTranscript(JSON.parse(await readFile(path, "utf8")));
  if (!t) throw new Error(`no words found in ${path}`);
  return t;
}
export * from "./framing.ts";
