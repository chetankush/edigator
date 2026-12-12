// Export: picture in cached, parallel chunks (plan §3 shot-level caching + fan-out), joined without
// re-encoding; the soundtrack is mixed separately (ducking, -14 LUFS) and muxed under it.
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { type ProjectManifest, projectEndFrame } from "@editor/schema";
import { mixSoundtrack, mux, resolveSfxHooks, type ElevenLabsOpts } from "@editor/sound-engine";
import { render, shotHtml, stylePackOf, trimIndex, writeProject } from "./index.ts";
import { captionsScene } from "./captions.ts";

const run = promisify(execFile);

export interface Chunk { startFrame: number; endFrame: number; hash: string }
export interface ExportProgress { stage: "build" | "picture" | "sound" | "mux" | "done"; done: number; total: number; message?: string }

/**
 * Split [0, end) at every picture clip boundary, then merge pieces shorter than `minSec`
 * and split pieces longer than `maxSec`, so an edit invalidates only the chunks it touches.
 */
export function chunkBounds(p: ProjectManifest, minSec = 2, maxSec = 10): [number, number][] {
  const end = projectEndFrame(p);
  const fps = p.config.fps;
  const cuts = new Set([0, end]);
  for (const c of [...p.tracks.video, ...p.tracks.animation]) {
    for (const f of [c.startFrame, c.startFrame + c.durationFrames]) if (f > 0 && f < end) cuts.add(f);
  }
  const sorted = [...cuts].sort((a, b) => a - b);
  const merged: [number, number][] = [];
  for (let i = 1; i < sorted.length; i++) {
    const last = merged[merged.length - 1];
    if (last && last[1] - last[0] < minSec * fps) last[1] = sorted[i];
    else merged.push([sorted[i - 1], sorted[i]]);
  }
  const tail = merged[merged.length - 1];
  if (merged.length > 1 && tail[1] - tail[0] < minSec * fps) { merged.pop(); merged[merged.length - 1][1] = tail[1]; }
  return merged.flatMap(([a, b]) => {
    const n = Math.ceil((b - a) / (maxSec * fps));
    return Array.from({ length: n }, (_, i) => [a + Math.round(((b - a) * i) / n), a + Math.round(((b - a) * (i + 1)) / n)] as [number, number]);
  });
}

async function fingerprint(path: string) {
  const s = await stat(path).catch(() => null);
  return s ? [path, s.size, Math.round(s.mtimeMs)] : [path, "missing"];
}

/** Everything that can change a chunk's pixels, relative to the chunk's start. */
export async function chunkHash(p: ProjectManifest, a: number, b: number, engineVersion: string): Promise<string> {
  const rel = (f: number) => f - a;
  const overlaps = (c: { startFrame: number; durationFrames: number }) => c.startFrame < b && c.startFrame + c.durationFrames > a;
  const video = await Promise.all(p.tracks.video.filter(overlaps).map(async (c) => {
    const asset = p.assets[c.assetId];
    return [rel(c.startFrame), c.durationFrames, c.mediaStartFrame, asset.kind, await fingerprint(asset.path), ...(c.zoom ? [c.zoom] : []), ...(c.crop ? [c.crop] : [])];
  }));
  const shots = await Promise.all(p.tracks.animation.filter(overlaps).map(async (c) => {
    const assetIds = JSON.stringify(c.props ?? {}).match(/"assetId":"([^"]+)"/g)?.map((m) => m.slice(11, -1)) ?? [];
    const media = await Promise.all(assetIds.filter((id) => p.assets[id]).map((id) => fingerprint(p.assets[id].path)));
    return [rel(c.startFrame), c.durationFrames, shotHtml(c, p).html, media];
  }));
  const fps = p.config.fps;
  const cap = p.tracks.captions;
  // the captions scene itself for the words near this chunk, so a change to how captions are drawn re-renders them too
  const near = cap.words.filter((w) => w.endFrame > a - 2 * fps && w.startFrame < b + fps).map((w) => ({ ...w, startFrame: rel(w.startFrame), endFrame: rel(w.endFrame) }));
  const captions = cap.enabled && near.length ? captionsScene({ ...cap, words: near }, { ...p.config, seam: p.tracks.video.some((c) => c.crop?.split) }) : null;
  return createHash("sha256").update(JSON.stringify([
    engineVersion, p.config.fps, p.config.width, p.config.height, stylePackOf(p)?.tokens ?? null,
    b - a, video, shots, captions,
  ])).digest("hex");
}

async function pool<T>(items: T[], limit: number, fn: (item: T, i: number) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; await fn(items[i], i); }
  }));
}

export interface ExportOptions {
  cacheDir: string;
  concurrency?: number;
  engineVersion?: string;
  elevenLabs?: Omit<ElevenLabsOpts, "cacheDir">;
  onProgress?: (p: ExportProgress) => void;
  /** Plan limits applied to the final picture: scale down to maxHeight and/or burn in a watermark. */
  finish?: { maxHeight?: number; watermark?: string };
}

const WATERMARK_FONTS = ["/System/Library/Fonts/Supplemental/Arial.ttf", "/System/Library/Fonts/Helvetica.ttc", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"];
/** ffmpeg -vf for the plan limits, or null when the picture can be copied as it is. */
/** "720p" means the short side, so a vertical 720p video is 720x1280. */
export function finishFilter(height: number, f: ExportOptions["finish"], width = Infinity): string | null {
  const parts: string[] = [];
  if (f?.maxHeight && Math.min(width, height) > f.maxHeight) parts.push(width < height ? `scale=${f.maxHeight}:-2` : `scale=-2:${f.maxHeight}`);
  if (f?.watermark) {
    const text = f.watermark.replace(/[^A-Za-z0-9 .\-]/g, "");
    // a named font file: static ffmpeg builds often ship fontconfig without a config, and drawtext then fails
    const font = WATERMARK_FONTS.find((f) => existsSync(f));
    parts.push(`drawtext=text='${text}':fontcolor=white@0.85:fontsize=min(w\\,h)/28:box=1:boxcolor=black@0.35:boxborderw=12:x=w-tw-h/30:y=h-th-h/30${font ? `:fontfile=${font}` : ""}`);
  }
  return parts.length ? parts.join(",") : null;
}

export async function exportFilm(input: ProjectManifest, buildDir: string, out: string, o: ExportOptions) {
  const report = o.onProgress ?? (() => {});
  report({ stage: "build", done: 0, total: 1 });
  const p = await writeProject(input, buildDir);
  const fps = p.config.fps;
  const end = projectEndFrame(p);
  const chunkDir = join(o.cacheDir, "chunks");
  await mkdir(chunkDir, { recursive: true });

  const chunks: Chunk[] = [];
  for (const [a, b] of chunkBounds(p)) chunks.push({ startFrame: a, endFrame: b, hash: await chunkHash(p, a, b, o.engineVersion ?? "hf-0.10.10") });
  const todo = chunks.filter((c) => !existsSync(join(chunkDir, `${c.hash}.mp4`)));
  let done = chunks.length - todo.length;
  report({ stage: "picture", done, total: chunks.length });

  // each chunk renders from an index of only the clips on screen in it, without sound: with the full index every chunk
  // compiled every scene of the film (35 s a chunk at 181 shots, against 6 s) and mixed audio it then threw away
  const index = await readFile(join(buildDir, "index.html"), "utf8");
  await pool(todo, o.concurrency ?? 3, async (c) => {
    const file = join(chunkDir, `${c.hash}.mp4`);
    const tmp = join(chunkDir, `${c.hash}.part.mp4`);
    const entry = `chunk-${c.hash.slice(0, 16)}.html`;
    await writeFile(join(buildDir, entry), trimIndex(index, c.startFrame / fps, c.endFrame / fps));
    try { await render(buildDir, tmp, { startFrame: c.startFrame, endFrame: c.endFrame, fps }, { HYPERFRAMES_RENDER_LOCK: "off" }, ["-c", entry]); }
    finally { await rm(join(buildDir, entry), { force: true }); }
    await rename(tmp, file);
    report({ stage: "picture", done: ++done, total: chunks.length });
  });

  const work = join(o.cacheDir, "work");
  await mkdir(work, { recursive: true });
  const list = join(work, "concat.txt");
  await writeFile(list, chunks.map((c) => `file '${join(chunkDir, `${c.hash}.mp4`).replace(/'/g, "'\\''")}'`).join("\n"));
  const picture = join(work, "picture.mp4");
  await run("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, "-map", "0:v:0", "-c", "copy", "-an", picture]);
  const vf = finishFilter(p.config.height, o.finish, p.config.width);
  if (vf) {
    const raw = join(work, "picture-raw.mp4");
    await rename(picture, raw);
    await run("ffmpeg", ["-v", "error", "-y", "-i", raw, "-vf", vf, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-an", picture]);
  }

  report({ stage: "sound", done: 0, total: 1 });
  const sfx = await resolveSfxHooks(p, join(o.cacheDir, "sfx"), { elevenLabs: o.elevenLabs });
  const soundtrack = await mixSoundtrack(p, sfx, end / fps, join(work, "soundtrack.m4a"));

  report({ stage: "mux", done: 0, total: 1 });
  await mux(picture, soundtrack, out);
  report({ stage: "done", done: 1, total: 1, message: out });
  return { file: out, chunks: chunks.length, rendered: todo.length, cached: chunks.length - todo.length, frames: end };
}
