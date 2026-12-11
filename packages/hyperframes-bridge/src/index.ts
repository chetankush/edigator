// Turns a project.json into a HyperFrames project folder and drives the HyperFrames CLI
// (check, snapshot, render). The CLI is the engine; this file only writes HTML and runs it.
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { copyFile, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  ProjectManifest,
  duplicateClipIds,
  projectEndFrame,
  type ShotClip,
  type StylePack,
} from "@editor/schema";
import { VENDOR_FILES, renderCartridge } from "@editor/cartridges";
import { CAPTIONS_ID, captionsScene } from "./captions.ts";

const run = promisify(execFile);
const HF_BIN = fileURLToPath(new URL("../node_modules/.bin/hyperframes", import.meta.url));
// No telemetry, update checks or surprise installs from inside the editor.
export const HF_BIN_PATH = HF_BIN;
export const HF_ENV = {
  ...process.env,
  HYPERFRAMES_NO_TELEMETRY: "1",
  DO_NOT_TRACK: "1",
  HYPERFRAMES_NO_UPDATE_CHECK: "1",
  HYPERFRAMES_NO_AUTO_INSTALL: "1",
  HYPERFRAMES_NO_CAPTURE_DOTENV: "1",
};

const sec = (frames: number, fps: number) => +(frames / fps).toFixed(4);

/** A crop path's x at source second t: straight between keys, held before the first and after the last. */
export function pathAt(path: [number, number][], t: number): number {
  if (t <= path[0][0]) return path[0][1];
  for (let i = 1; i < path.length; i++) {
    const [t0, x0] = path[i - 1], [t1, x1] = path[i];
    if (t <= t1) return t1 === t0 ? x1 : x0 + ((x1 - x0) * (t - t0)) / (t1 - t0);
  }
  return path[path.length - 1][1];
}

export function stylePackOf(p: ProjectManifest): StylePack | undefined {
  return p.stylePacks.find((s) => s.id === p.config.stylePackId);
}

export function stylePackCss(pack: StylePack | undefined): string {
  if (!pack) return "";
  const vars = Object.entries(pack.tokens).map(([k, v]) => `--${k}: ${v};`).join(" ");
  return `:root { ${vars} }`;
}

/** Cache key for one shot's render (plan §3): same inputs, same pixels. */
export function shotHash(shot: ShotClip, p: ProjectManifest): string {
  const { fps, width, height } = p.config;
  return createHash("sha256")
    .update(JSON.stringify([
      shot.mode, shot.cartridgeId ?? null, shot.props ?? null, shot.htmlSource ?? null,
      shot.durationFrames, fps, width, height, stylePackOf(p)?.tokens ?? null, p.config.graphics ?? null,
    ]))
    .digest("hex");
}

/** Problems an agent can fix in its scene HTML, before we spend a Chrome run on it. */
export function sceneProblems(shot: ShotClip): string[] {
  if (shot.mode !== "hyperframes_html") return [];
  const html = shot.htmlSource ?? "";
  const out: string[] = [];
  if (!/^\s*<template>[\s\S]*<\/template>\s*$/.test(html)) out.push("the scene must be one <template>…</template> block");
  if (!html.includes(`data-composition-id="${shot.id}"`)) out.push(`the scene root needs id="root" and data-composition-id="${shot.id}"`);
  if (!html.includes(`__timelines["${shot.id}"]`)) out.push(`register the paused timeline as window.__timelines["${shot.id}"] = tl`);
  return out.map((m) => `shot ${shot.id}: ${m}`);
}

export function assetFile(id: string, path: string): string {
  const ext = extname(path).toLowerCase().replace(/[^.a-z0-9]/g, "");
  return `assets/${id}${ext}`;
}

const RESERVED_IDS = new Set(["main", "root", CAPTIONS_ID]);

/** The scene file for a shot: the agent's HTML, or the cartridge rendered from its props. */
export function shotHtml(shot: ShotClip, p: ProjectManifest): { html: string; vendor: readonly string[] } {
  if (shot.mode === "hyperframes_html") return { html: shot.htmlSource!, vendor: [] };
  const { fps, width, height } = p.config;
  return renderCartridge(shot.cartridgeId!, shot.props, {
    shotId: shot.id, width, height, fps, durationSec: shot.durationFrames / fps, graphics: p.config.graphics,
    assetSrc: (id) => {
      const a = p.assets[id];
      if (!a) throw new Error(`shot ${shot.id}: unknown asset ${id}`);
      return assetFile(a.id, a.path);
    },
  });
}

/** Write <dir>/index.html, compositions/*.html and assets/. Throws on an invalid project. */
export async function writeProject(input: unknown, dir: string): Promise<ProjectManifest> {
  const p = ProjectManifest.parse(input);
  const dups = duplicateClipIds(p);
  if (dups.length) throw new Error(`clip ids must be unique across tracks: ${dups.join(", ")}`);
  const problems = p.tracks.animation.flatMap(sceneProblems);
  for (const c of [...p.tracks.video, ...p.tracks.animation, ...p.tracks.audio]) {
    if (RESERVED_IDS.has(c.id)) problems.push(`clip id "${c.id}" is reserved`);
  }
  for (const c of [...p.tracks.video, ...p.tracks.audio]) {
    if (!p.assets[c.assetId]) problems.push(`clip ${c.id}: unknown asset ${c.assetId}`);
  }
  if (problems.length) throw new Error(problems.join("\n"));

  const { fps, width, height } = p.config;
  const s = (f: number) => sec(f, fps);
  const end = projectEndFrame(p);
  if (end === 0) throw new Error("the project has no clips");

  // Render every scene first: a bad cartridge prop fails before anything is written.
  const scenes = p.tracks.animation.map((shot) => ({ shot, ...shotHtml(shot, p) }));
  const vendors = [...new Set(scenes.flatMap((x) => x.vendor))];
  const captionsOn = p.tracks.captions.enabled && p.tracks.captions.words.length > 0;

  await rm(join(dir, "compositions"), { recursive: true, force: true });
  await mkdir(join(dir, "compositions"), { recursive: true });
  await mkdir(join(dir, "assets", "vendor"), { recursive: true });

  for (const a of Object.values(p.assets)) {
    const dest = join(dir, assetFile(a.id, a.path));
    const [src, have] = await Promise.all([stat(a.path), stat(dest).catch(() => null)]);
    if (!have || have.size !== src.size || have.mtimeMs < src.mtimeMs) await copyFile(a.path, dest);
  }
  // gsap ships with every film (no CDN), so renders work offline and never depend on a third-party host
  for (const v of ["gsap", ...vendors]) await copyFile(VENDOR_FILES[v], join(dir, "assets", "vendor", `${v}.min.js`));

  const fill = `position:absolute;left:0;top:0;width:${width}px;height:${height}px`;
  const push: string[] = []; // slow punch-ins, on the film's own timeline
  // A zoomed clip sits in a scaled wrapper ("_" can't appear in a clip id, so its id is unique).
  const zoomed = (c: (typeof p.tracks.video)[number], media: string) => {
    if (!c.zoom || c.zoom.scale === 1) return media;
    const { scale, x, y, move } = c.zoom;
    // push: punched in from the first frame and still creeping closer (the camera never stops)
    if (move === "push") push.push(`tl.fromTo("#${c.id}_zoom", { scale: ${scale} }, { scale: ${+(scale * 1.045).toFixed(3)}, duration: ${s(c.durationFrames)}, ease: "none", immediateRender: false }, ${s(c.startFrame)});`);
    if (move === "slow") push.push(`tl.fromTo("#${c.id}_zoom", { scale: 1 }, { scale: ${scale}, duration: ${s(c.durationFrames)}, ease: "none", immediateRender: false }, ${s(c.startFrame)});`);
    return `<div id="${c.id}_zoom" data-layout-allow-overflow style="${fill};z-index:1;transform-origin:${+(x * 100).toFixed(2)}% ${+(y * 100).toFixed(2)}%${move === "hold" ? `;transform:scale(${scale})` : ""}">${media}</div>`;
  };
  const videos = p.tracks.video.map((c) => {
    const a = p.assets[c.assetId];
    const timing = `data-start="${s(c.startFrame)}" data-duration="${s(c.durationFrames)}" data-track-index="0"`;
    if (a.kind === "image") return zoomed(c, `<img id="${c.id}" class="clip" src="${assetFile(a.id, a.path)}" ${timing} alt="" style="${fill};object-fit:cover;z-index:1">`);
    const sound = c.hasAudio ? 'data-has-audio="true"' : "muted";
    const pct = (x: number) => `${+(x * 100).toFixed(2)}% 50%`;
    const pos = (from: number, to: number, dur: number, at: number) => push.push(`tl.fromTo("#${c.id}", { objectPosition: "${pct(from)}" }, { objectPosition: "${pct(to)}", duration: ${+dur.toFixed(4)}, ease: "none", immediateRender: false }, ${+at.toFixed(4)});`);
    const path = c.crop?.path?.length ? c.crop.path : null;
    const m0 = c.mediaStartFrame / fps, m1 = m0 + c.durationFrames / fps;
    const x0 = path ? pathAt(path, m0) : c.crop?.x ?? 0.5;
    if (path) for (let i = 1; i < path.length; i++) { // only the glides inside this clip's piece of the source
      const ta = Math.max(path[i - 1][0], m0), tb = Math.min(path[i][0], m1);
      if (tb > ta && path[i - 1][1] !== path[i][1]) pos(pathAt(path, ta), pathAt(path, tb), tb - ta, s(c.startFrame) + ta - m0);
    }
    else if (c.crop?.x2 !== undefined) pos(c.crop.x, c.crop.x2, s(c.durationFrames), s(c.startFrame));
    const src = `src="${assetFile(a.id, a.path)}" ${timing} data-media-start="${s(c.mediaStartFrame)}"`;
    const split = c.crop?.split && height > width && a.width && a.height ? c.crop.split : null;
    if (split) {
      // top half: the picture; bottom half: the same video again, scaled so the face fills it (muted, kept inside the frame)
      const half = Math.round(height / 2);
      const dw = Math.max(width / split.fw, (half * a.width!) / a.height!), dh = (dw * a.height!) / a.width!;
      const left = Math.min(0, Math.max(width - dw, width / 2 - split.fx * dw)), top = Math.min(0, Math.max(half - dh, half / 2 - split.fy * dh));
      return zoomed(c, `<video id="${c.id}" class="clip" ${src} ${sound} playsinline style="position:absolute;left:0;top:0;width:${width}px;height:${half}px;object-fit:cover;object-position:${pct(x0)};z-index:1"></video>`
        + `<div id="${c.id}_face" style="position:absolute;left:0;top:${half}px;width:${width}px;height:${height - half}px;overflow:hidden;z-index:1"><video id="${c.id}_cam" class="clip" ${src} muted playsinline style="position:absolute;left:${Math.round(left)}px;top:${Math.round(top)}px;width:${Math.round(dw)}px;height:${Math.round(dh)}px"></video></div>`);
    }
    const fit = c.crop ? `object-fit:cover;object-position:${pct(x0)}` : "object-fit:contain";
    return zoomed(c, `<video id="${c.id}" class="clip" ${src} ${sound} playsinline style="${fill};${fit};z-index:1"></video>`);
  });
  const shots = p.tracks.animation.map(
    (c, i) => `<div id="${c.id}" data-composition-id="${c.id}" data-composition-src="compositions/${c.id}.html" data-start="${s(c.startFrame)}" data-duration="${s(c.durationFrames)}" data-track-index="1" data-track-kind="graphics" data-width="${width}" data-height="${height}" style="z-index:${2 + i}"></div>`,
  );
  const captions = captionsOn
    ? [`<div id="${CAPTIONS_ID}" data-composition-id="${CAPTIONS_ID}" data-composition-src="compositions/${CAPTIONS_ID}.html" data-start="0" data-duration="${s(end)}" data-track-index="2" data-track-kind="captions" data-width="${width}" data-height="${height}" style="z-index:${3 + shots.length}"></div>`]
    : [];
  const lane = { voice: 3, music: 4, sfx: 5 } as const;
  const audios = p.tracks.audio.map(
    (c) => `<audio id="${c.id}" class="clip" src="${assetFile(c.assetId, p.assets[c.assetId].path)}" data-start="${s(c.startFrame)}" data-duration="${s(c.durationFrames)}" data-media-start="${s(c.mediaStartFrame)}" data-volume="${c.volume}" data-track-index="${lane[c.role]}"></audio>`,
  );

  const index = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<script src="assets/vendor/gsap.min.js"></script>
${vendors.map((v) => `<script src="assets/vendor/${v}.min.js"></script>`).join("\n")}
<style>${stylePackCss(stylePackOf(p))} html, body { margin: 0; background: var(--color-bg, #000); }</style>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${s(end)}" data-fps="${fps}" data-width="${width}" data-height="${height}">
${[...videos, ...shots, ...captions, ...audios].join("\n")}
</div>
<script>window.__timelines = window.__timelines || {}; (function () { const tl = gsap.timeline({ paused: true }); ${push.join(" ")} window.__timelines["main"] = tl; })();</script>
</body>
</html>
`;
  await writeFile(join(dir, "index.html"), index);
  for (const { shot, html } of scenes) {
    await writeFile(join(dir, "compositions", `${shot.id}.html`), html);
    shot.contentHash = shotHash(shot, p);
  }
  if (captionsOn) await writeFile(join(dir, "compositions", `${CAPTIONS_ID}.html`), captionsScene(p.tracks.captions, { ...p.config, seam: p.tracks.video.some((c) => c.crop?.split) }));
  return p;
}

/**
 * index.html cut down to the clips on screen between two seconds of the film (times unchanged), so rendering a short
 * piece of a long film loads a handful of scenes instead of hundreds. Sound is left out: the export mixes it separately,
 * and each render would otherwise spend half a minute mixing audio it throws away. Relies on one clip per line.
 */
export function trimIndex(index: string, fromSec: number, toSec: number): string {
  return index.split("\n").filter((line) => {
    const m = line.match(/^<(?:div|img|video|audio)\b[^>]*?data-start="([\d.]+)" data-duration="([\d.]+)"/) ?? line.match(/^<div id="[^"]+_zoom"[^>]*>.*?data-start="([\d.]+)" data-duration="([\d.]+)"/);
    if (line.startsWith("<audio")) return false;
    if (!m || line.startsWith('<div id="root"')) return true;
    const a = Number(m[1]), b = a + Number(m[2]);
    return a < toSec + 0.05 && b > fromSec - 0.05;
  }).join("\n");
}

async function hf(dir: string, args: string[], env: Record<string, string> = {}): Promise<any> {
  try {
    const { stdout } = await run(HF_BIN, [...args, "--json"], { cwd: dir, env: { ...HF_ENV, ...env }, maxBuffer: 64 << 20 });
    return stdout.trim() ? JSON.parse(stdout) : {}; // render --json prints nothing on success
  } catch (e: any) {
    // HyperFrames prints its JSON report on stdout even when it exits non-zero
    if (e.stdout) try { return JSON.parse(e.stdout); } catch {}
    throw new Error(`hyperframes ${args[0]} failed: ${(e.stderr || e.message).toString().slice(-2000)}`);
  }
}

export interface CheckFinding { severity?: string; code?: string; message?: string; fix?: string; [k: string]: unknown }

/** Lint + runtime + layout gate. Returns ok plus the findings an agent should fix. */
export async function check(dir: string): Promise<{ ok: boolean; findings: CheckFinding[] }> {
  const r = await hf(dir, ["check"]);
  // every section (lint, runtime, layout, contrast, craft, audio…) can fail the check; errors first
  const rank: Record<string, number> = { error: 0, warning: 1, info: 2 };
  const findings = Object.values(r).flatMap((v: any) => (Array.isArray(v?.findings) ? v.findings : []))
    .sort((a: CheckFinding, b: CheckFinding) => (rank[a.severity as string] ?? 3) - (rank[b.severity as string] ?? 3));
  return { ok: !!r.ok, findings };
}

/** Stills across one shot (start, early, late, last frame) for visual QA. */
export async function snapshotShot(dir: string, p: ProjectManifest, shotId: string, outDir: string): Promise<string[]> {
  const shot = p.tracks.animation.find((c) => c.id === shotId);
  if (!shot) throw new Error(`no shot ${shotId}`);
  const { fps } = p.config;
  const last = shot.startFrame + shot.durationFrames - 1;
  const at = [0.05, 0.35, 0.65].map((f) => shot.startFrame + Math.round(f * shot.durationFrames)).concat(last);
  const times = [...new Set(at)].map((f) => sec(f, fps)).join(",");
  const r = await hf(dir, ["snapshot", "--at", times, "--no-end", "-o", outDir]);
  if (!r.ok) throw new Error(`snapshot failed: ${JSON.stringify(r).slice(0, 1000)}`);
  return r.frames.map((f: { path: string }) => f.path);
}

/** Stills at any timeline frames in one browser run (cheaper than a snapshot per shot). */
export async function snapshotFrames(dir: string, fps: number, frames: number[], outDir: string): Promise<string[]> {
  const r = await hf(dir, ["snapshot", "--at", frames.map((f) => sec(f, fps)).join(","), "--no-end", "-o", outDir]);
  if (!r.ok) throw new Error(`snapshot failed: ${JSON.stringify(r).slice(0, 1000)}`);
  return r.frames.map((f: { path: string }) => f.path);
}

/** Render the whole project, or a frame range of it, to an MP4. */
export async function render(dir: string, out: string, range?: { startFrame: number; endFrame: number; fps: number }, env: Record<string, string> = {}, extra: string[] = []) {
  const args = ["render", "-o", out, ...extra];
  if (range) args.push("--start", String(sec(range.startFrame, range.fps)), "--end", String(sec(range.endFrame, range.fps)));
  const r = await hf(dir, args, env);
  if (r.ok === false) throw new Error(`render failed: ${JSON.stringify(r).slice(0, 1000)}`);
  await stat(out).catch(() => { throw new Error(`render exited cleanly but wrote no ${out}`); });
  return out;
}

export { patchElement, type ElementPatch } from "./patch.ts";
export { CAPTIONS_ID, CAPTION_STYLES, hookCardScene } from "./captions.ts";
