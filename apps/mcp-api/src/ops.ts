// Every edit the editor can make, shared by the MCP tools (agents) and the REST API (web editor):
// the two never drift apart because they are the same functions.
import { randomUUID } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { Transform, type Readable } from "node:stream";
import {
  CAPTION_STYLE_IDS, ProjectManifest, applyRoughCut, allClips, projectEndFrame, rebuildCaptions,
  type ShotClip, type Transcript,
} from "@editor/schema";
import {
  CAPTION_STYLES, HF_BIN_PATH, HF_ENV, check, hookCardScene, patchElement, snapshotShot, stylePackCss, stylePackOf, writeProject, type ElementPatch,
} from "@editor/hyperframes-bridge";
import { exportFilm, type ExportProgress } from "@editor/hyperframes-bridge/export";
import { ART_GROUPS, ART_STYLES, BLUEPRINTS, CARTRIDGES, GRAPHICS_FONTS, LOOKS, MOTIONS, STYLE_PACKS, VIDEO_TYPES, artStyle, videoType, cartridgeCatalog, cartridgeDefaults, isGraphic } from "@editor/cartridges";
import { BUILTIN_SFX, SOUND_PALETTES } from "@editor/sound-engine";
import { cropPath, detectBeats, detectSilences, fillerRanges, keepRanges, makeProxy, parseTranscript, peaks, probe, speak, trackSubject, transcribe } from "@editor/ingest";
import {
  HOME, buildDir, cacheDir, events, exists, exportsDir, listProjects, load, loadVersion, mediaDir, projectDir,
  readStacks, save, withProject, writeStacks,
} from "./store.ts";
import { cardText, findMoments, scoreClip, wordsBetween } from "./agents.ts";
import * as speech from "./speech.ts";

const Hex = z.string().regex(/^#[0-9a-f]{6}$/i, "a colour like #3f7fd6");

export class Conflict extends Error { status = 409; }
export class NotFound extends Error { status = 404; }

export const SCENE_RULES = `A code scene is one HyperFrames scene file: everything inside <template>…</template>.
- Root: <div id="root" data-composition-id="<shotId>" data-width=W data-height=H>, styled as #root { position:absolute; inset:0 }.
- Build ONE paused GSAP timeline and register it last: window.__timelines["<shotId>"] = tl. GSAP is already loaded.
- Every timed element: class="clip" data-start data-duration (seconds, local to the shot) and a unique id prefixed with the shot id.
- Use fromTo (not from). A second tween on the same element needs immediateRender:false. Never tween display/visibility on a .clip; animate a child. No CSS transform on GSAP-animated elements.
- Deterministic only: no Date.now(), unseeded Math.random(), fetch, timers or repeat:-1. Canvas/3D: draw from a GSAP tween's onUpdate.
- Use the style pack's CSS variables (var(--color-bg), var(--color-fg), var(--color-accent), var(--font-body)) so every shot matches.
- Media inside a scene: src="assets/<assetId>.<ext>" (no leading /). Put sound on the audio track, not inside scenes.
- Fonts that resolve by name: Inter, Montserrat, Outfit, Oswald, Poppins, Roboto, Lato, Playfair Display, EB Garamond, JetBrains Mono, and a few more.
Prefer a cartridge (list_cartridges) when one fits: it costs no tokens and is pre-checked.`;

// ---- core: change, validate by building, save, record undo ----------------------------------------

export interface MutateOpts { expectedVersion?: number; record?: boolean; by?: string }

export async function mutate(id: string, change: (p: ProjectManifest) => void | Promise<void>, o: MutateOpts = {}): Promise<ProjectManifest> {
  return withProject(id, async () => {
    const p = await load(id);
    if (o.expectedVersion !== undefined && o.expectedVersion !== p.version) {
      throw new Conflict(`project is at version ${p.version}, not ${o.expectedVersion}: reload and try again`);
    }
    const before = p.version;
    await change(p);
    p.version = before + 1;
    // Validate through the schema always; build HyperFrames files only once there is something to play.
    const built = projectEndFrame(p) > 0 ? await writeProject(p, buildDir(id)) : ProjectManifest.parse(p);
    await save(built, o.by);
    if (o.record !== false) {
      const s = await readStacks(id);
      s.undo.push(before);
      s.redo = [];
      await writeStacks(id, s);
    }
    return built;
  });
}

async function restore(id: string, from: "undo" | "redo", by?: string) {
  return withProject(id, async () => {
    const s = await readStacks(id);
    const target = s[from].pop();
    if (target === undefined) throw new Error(`nothing to ${from}`);
    const cur = await load(id);
    const p = await loadVersion(id, target);
    p.version = cur.version + 1;
    const built = projectEndFrame(p) > 0 ? await writeProject(p, buildDir(id)) : p;
    await save(built, by);
    (from === "undo" ? s.redo : s.undo).push(cur.version);
    await writeStacks(id, s);
    return built;
  });
}
export const undo = (id: string, by?: string) => restore(id, "undo", by);
export const redo = (id: string, by?: string) => restore(id, "redo", by);

// ---- projects ---------------------------------------------------------------------------------------

export function catalog() {
  return {
    blueprints: BLUEPRINTS,
    stylePacks: STYLE_PACKS,
    artStyles: ART_STYLES,
    artGroups: ART_GROUPS,
    videoTypes: VIDEO_TYPES,
    soundPalettes: Object.fromEntries(Object.entries(SOUND_PALETTES).map(([k, v]) => [k, { title: v.title, tags: Object.keys(v.sfx) }])),
    builtinSfx: Object.fromEntries(Object.entries(BUILTIN_SFX).map(([k, v]) => [k, v.title])),
    cartridges: cartridgeCatalog(),
    graphics: { looks: LOOKS, motions: MOTIONS, fonts: GRAPHICS_FONTS },
    captionStyles: CAPTION_STYLES,
  };
}

export async function createProject(a: { projectId: string; blueprint?: keyof typeof BLUEPRINTS; artStyle?: string; stylePack?: string; soundPalette?: string; styleTokens?: Record<string, string>; width?: number; height?: number; fps?: 30 | 60; videoType?: string; topic?: string; script?: string; reference?: string }, by?: string) {
  if (a.videoType && !videoType(a.videoType)) throw new Error(`unknown video type "${a.videoType}". Available: ${VIDEO_TYPES.map((t) => t.id).join(", ")}`);
  if (await exists(a.projectId)) throw new Conflict(`project "${a.projectId}" already exists`);
  const bp = BLUEPRINTS[a.blueprint ?? "documentary"];
  if (a.artStyle && !artStyle(a.artStyle)) throw new Error(`unknown art style "${a.artStyle}". Available: ${ART_STYLES.map((s) => s.id).join(", ")}`);
  const packId = a.artStyle ?? a.stylePack ?? "noir-doc";
  const pack = STYLE_PACKS[packId];
  if (!bp) throw new Error(`unknown blueprint`);
  if (!pack) throw new Error(`unknown style pack "${a.stylePack}". Available: ${Object.keys(STYLE_PACKS).join(", ")}`);
  if (a.soundPalette && !SOUND_PALETTES[a.soundPalette]) throw new Error(`unknown sound palette "${a.soundPalette}"`);
  const p = ProjectManifest.parse({
    id: a.projectId, version: 0,
    config: {
      fps: a.fps ?? bp.fps, width: a.width ?? bp.width, height: a.height ?? bp.height,
      blueprint: a.blueprint ?? "documentary", stylePackId: "active", soundPaletteId: a.soundPalette ?? "subtle",
      ...(artStyle(packId) ? { artStyleId: packId } : {}),
      ...(artStyle(packId)?.graphics ? { graphics: artStyle(packId)!.graphics } : {}),
      ...(a.videoType ? { videoType: a.videoType } : {}),
      ...(a.topic || a.script || a.reference ? { brief: { topic: a.topic ?? "", script: a.script ?? "", ...(a.reference ? { reference: a.reference } : {}) } } : {}),
    },
    stylePacks: [{ id: "active", tokens: { ...pack.tokens, ...(a.styleTokens ?? {}) } }],
    tracks: { captions: { enabled: bp.captions } },
  });
  await withProject(p.id, () => save(p, by));
  return p;
}

export { listProjects, load as getProject };

/** Shots built in another art style than the project's current one: they need rebuilding, not recolouring. */
export const restylePending = (p: ProjectManifest) =>
  p.config.artStyleId ? p.tracks.animation.filter((c) => c.styleId !== p.config.artStyleId).map((c) => c.id) : [];

export function summary(p: ProjectManifest, chapterId?: string) {
  const ch = chapterId ? p.chapters.find((c) => c.id === chapterId) : undefined;
  if (chapterId && !ch) throw new NotFound(`no chapter ${chapterId}`);
  const inRange = (c: { startFrame: number; durationFrames: number }) => !ch || (c.startFrame < ch.endFrame && c.startFrame + c.durationFrames > ch.startFrame);
  return {
    id: p.id, version: p.version, config: p.config, endFrame: projectEndFrame(p),
    styleCss: stylePackCss(stylePackOf(p)),
    ...(p.config.artStyleId && artStyle(p.config.artStyleId) ? { artStyle: artStyle(p.config.artStyleId) } : {}),
    ...(p.config.videoType && videoType(p.config.videoType) ? { videoType: videoType(p.config.videoType) } : {}),
    ...(restylePending(p).length ? { restyle: { artStyle: p.config.artStyleId, pending: restylePending(p),
      todo: "The user changed the art style. Rebuild each pending shot from scratch in the new style with create_code_scene (same shotId, start and duration): new drawing, characters, camera and motion from get_art_style, not a recolour. Keep what the shot says and its timing." } } : {}),
    chapters: p.chapters,
    ...(ch ? { chapter: ch } : {}),
    assets: Object.values(p.assets).map(({ id, kind, durationSec, hasAudio, transcript, silences }) => ({
      id, kind, durationSec, hasAudio, transcriptWords: transcript?.length ?? 0, silences: silences?.length,
    })),
    tracks: {
      video: p.tracks.video.filter(inRange),
      animation: p.tracks.animation.filter(inRange).map(({ htmlSource, ...rest }) => ({ ...rest, htmlChars: htmlSource?.length ?? 0 })),
      audio: p.tracks.audio.filter(inRange),
      captions: { enabled: p.tracks.captions.enabled, style: p.tracks.captions.style, words: p.tracks.captions.words.length },
    },
    transcript: p.tracks.captions.words
      .filter((w) => !ch || (w.startFrame >= ch.startFrame && w.startFrame < ch.endFrame))
      .map((w) => `${w.startFrame}:${w.text}`).join(" "),
  };
}

// ---- assets and ingest ------------------------------------------------------------------------------

const KIND_BY_EXT: Record<string, "video" | "audio" | "image"> = {
  ".mp4": "video", ".mov": "video", ".webm": "video", ".mkv": "video", ".m4v": "video",
  ".mp3": "audio", ".wav": "audio", ".m4a": "audio", ".aac": "audio", ".ogg": "audio", ".flac": "audio",
  ".png": "image", ".jpg": "image", ".jpeg": "image", ".webp": "image", ".gif": "image",
};
export const kindOf = (path: string) => KIND_BY_EXT[extname(path).toLowerCase()];

/** Agents may register files only from allowed folders (EDIGATOR_ASSET_ROOTS, ":"-separated). */
export function assetPathAllowed(path: string): boolean {
  const roots = (process.env.EDIGATOR_ASSET_ROOTS ?? "").split(":").filter(Boolean).map((r) => resolve(r));
  if (!roots.length) return process.env.EDIGATOR_REMOTE !== "1" || !relative(HOME, resolve(path)).startsWith("..");
  return roots.some((r) => !relative(r, resolve(path)).startsWith(".."));
}

export async function addAsset(id: string, a: { assetId: string; path: string; kind?: "video" | "audio" | "image"; music?: boolean; noTranscript?: boolean }, by?: string) {
  if (!isAbsolute(a.path) || !existsSync(a.path)) throw new Error(`no file at ${a.path} (give an absolute path)`);
  if (!assetPathAllowed(a.path)) throw new Error(`files may only come from the allowed asset folders`);
  const kind = a.kind ?? kindOf(a.path);
  if (!kind) throw new Error(`unsupported file type ${extname(a.path)}`);
  const facts = kind === "image" ? { durationSec: undefined, hasAudio: false, width: undefined, height: undefined } : await probe(a.path);
  const p = await mutate(id, (p) => {
    p.assets[a.assetId] = { id: a.assetId, kind, path: a.path, durationSec: facts.durationSec, hasAudio: facts.hasAudio, width: facts.width, height: facts.height };
  }, { by });
  // silent footage has no words to transcribe
  if (kind !== "image") void ingest(id, a.assetId, a.path, kind, a.music || a.noTranscript || !facts.hasAudio).catch((e) => events.emit("job", { id: `ingest-${a.assetId}`, projectId: id, kind: "ingest", state: "error", error: String(e) }));
  return { assetId: a.assetId, kind, durationSec: facts.durationSec, durationFrames: facts.durationSec ? Math.floor(facts.durationSec * p.config.fps) : null, version: p.version };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ingesting = new Map<string, Promise<void>>();

/** Background ingest: proxy, waveform, silences, and a transcript when a local model is installed. */
export function ingest(id: string, assetId: string, path: string, kind: "video" | "audio", music = false): Promise<void> {
  const key = `${id}/${assetId}`;
  const job = (async () => {
    const jobId = `ingest-${assetId}`;
    const emit = (state: string, extra = {}) => events.emit("job", { id: jobId, projectId: id, kind: "ingest", assetId, state, ...extra });
    emit("running", { step: "waveform" });
    const dir = mediaDir(id);
    const peaksPath = join(dir, "peaks", `${assetId}.json`);
    await peaks(path, peaksPath).catch(() => null);
    emit("running", { step: "silences" });
    const silences = await detectSilences(path).catch(() => []);
    let proxyPath: string | undefined;
    if (kind === "video") {
      emit("running", { step: "proxy" });
      proxyPath = await makeProxy(path, join(dir, "proxy", `${assetId}.mp4`)).catch(() => undefined);
    }
    const beats = kind === "audio" ? await detectBeats(path) : null;
    emit("running", { step: "transcript" });
    const transcript = process.env.EDIGATOR_NO_TRANSCRIBE === "1" || music ? null : await transcribe(path, HF_BIN_PATH, HF_ENV); // a music bed has no words to find
    await mutate(id, (p) => {
      const a = p.assets[assetId];
      if (!a || a.path !== path) return; // replaced or removed meanwhile
      Object.assign(a, { peaksPath: existsSync(peaksPath) ? peaksPath : undefined, silences, proxyPath, ...(beats ? { beats } : {}), ...(transcript ? { transcript } : {}) });
      if (transcript) rebuildCaptions(p);
    }, { record: false, by: "ingest" });
    emit("done", { transcriptWords: transcript?.length ?? 0 });
  })();
  ingesting.set(key, job);
  return job.finally(() => ingesting.delete(key));
}

/** Wait for a running ingest of this asset (rough cut needs its silences). */
export async function ingested(id: string, assetId: string) {
  await ingesting.get(`${id}/${assetId}`);
}

/** Save an uploaded stream into the project's media folder and register it. */
export async function uploadAsset(id: string, fileName: string, body: Readable, by?: string, maxBytes = Infinity) {
  await load(id); // 404 before writing anything
  const ext = extname(fileName).toLowerCase();
  if (!KIND_BY_EXT[ext]) throw new Error(`unsupported file type ${ext || "(none)"}`);
  const stem = basename(fileName, extname(fileName)).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "file";
  const assetId = `${/^[a-z]/.test(stem) ? "" : "a-"}${stem}-${randomUUID().slice(0, 6)}`;
  await mkdir(mediaDir(id), { recursive: true });
  const path = join(mediaDir(id), `${assetId}${ext}`);
  let bytes = 0;
  const limit = new Transform({ transform(chunk, _enc, cb) {
    bytes += chunk.length;
    cb(bytes > maxBytes ? Object.assign(new Error(`file is larger than ${Math.floor(maxBytes / 1e6)} MB`), { status: 413 }) : null, chunk);
  } });
  try {
    await pipeline(body, limit, createWriteStream(path));
    if ((await stat(path)).size === 0) throw new Error("empty upload");
  } catch (e) {
    await rm(path, { force: true }); // no half files left behind
    throw e;
  }
  return addAsset(id, { assetId, path }, by);
}

// ---- clips ------------------------------------------------------------------------------------------

function findClip(p: ProjectManifest, clipId: string) {
  for (const track of ["video", "animation", "audio"] as const) {
    const c = (p.tracks[track] as { id: string }[]).find((x) => x.id === clipId);
    if (c) return { track, clip: c as any };
  }
  throw new NotFound(`no clip ${clipId}`);
}

export async function addMediaClip(id: string, a: { track: "video" | "audio"; clipId: string; assetId: string; startFrame: number; durationFrames?: number; mediaStartFrame?: number; volume?: number; hasAudio?: boolean; role?: "voice" | "music" | "sfx" }, o: MutateOpts = {}) {
  return mutate(id, (p) => {
    const asset = p.assets[a.assetId];
    if (!asset) throw new NotFound(`no asset ${a.assetId}`);
    const media = a.mediaStartFrame ?? 0;
    const full = asset.durationSec ? Math.floor(asset.durationSec * p.config.fps) - media : 0;
    const durationFrames = a.durationFrames ?? (full > 0 ? full : 3 * p.config.fps);
    const base = { id: a.clipId, assetId: a.assetId, startFrame: a.startFrame, durationFrames, mediaStartFrame: media };
    if (a.track === "video") {
      if (asset.kind === "audio") throw new Error(`asset ${a.assetId} is audio: put it on the audio track`);
      p.tracks.video = [...p.tracks.video.filter((c) => c.id !== a.clipId), { ...base, hasAudio: a.hasAudio ?? true }];
    } else {
      if (asset.kind === "image") throw new Error(`asset ${a.assetId} is an image`);
      p.tracks.audio = [...p.tracks.audio.filter((c) => c.id !== a.clipId), { ...base, volume: a.volume ?? 1, role: a.role ?? "voice" }];
    }
    if (a.track === "video") rebuildCaptions(p);
  }, o);
}

export async function updateClip(id: string, clipId: string, ch: { startFrame?: number; durationFrames?: number; mediaStartFrame?: number; volume?: number; hasAudio?: boolean; role?: "voice" | "music" | "sfx"; props?: Record<string, unknown>; sfxHooks?: ShotClip["sfxHooks"]; zoom?: { scale: number; x?: number; y?: number; move?: "hold" | "slow" } | null; crop?: { x: number; x2?: number; path?: [number, number][]; split?: { fx: number; fy: number; fw: number } } | null }, o: MutateOpts = {}) {
  return mutate(id, (p) => {
    const { track, clip } = findClip(p, clipId);
    if (ch.crop !== undefined) {
      if (track !== "video") throw new Error(`${clipId} is not footage: only clips on the video track can be cropped`);
      if (ch.crop === null) delete clip.crop; else clip.crop = ch.crop;
    }
    if (ch.zoom !== undefined) {
      if (track !== "video") throw new Error(`${clipId} is not footage: only clips on the video track can zoom`);
      if (ch.zoom === null) delete clip.zoom; else clip.zoom = ch.zoom; // validated by the schema on save
    }
    for (const k of ["startFrame", "durationFrames", "mediaStartFrame", "volume", "hasAudio", "role", "sfxHooks"] as const) {
      if (ch[k] !== undefined) clip[k] = ch[k];
    }
    if (ch.props !== undefined) {
      if (track !== "animation" || clip.mode !== "cartridge") throw new Error(`${clipId} is not a cartridge shot`);
      clip.props = cartridgeDefaults(clip.cartridgeId, { ...clip.props, ...ch.props });
    }
    if (track === "video") rebuildCaptions(p);
  }, o);
}

/**
 * Cut footage to the beat of a music track. Each cut is `beats` beats long, laid back to back from frame 0;
 * the music starts at `musicStartSec` (moved to the next beat) so its beats land on the cuts. Returns the project.
 * Frame positions come from the beat count, not from rounding each cut, so they never drift off the grid.
 */
export async function beatEdit(id: string, a: {
  musicAssetId: string; musicStartSec?: number; replace?: boolean; musicVolume?: number;
  cuts: { assetId: string; startSec: number; beats: number; crop?: { x: number; x2?: number }; zoom?: { scale: number; x?: number; y?: number; move?: "hold" | "slow" } }[];
}, o: MutateOpts = {}) {
  return mutate(id, (p) => {
    const music = p.assets[a.musicAssetId];
    if (!music || music.kind !== "audio") throw new NotFound(`no audio asset ${a.musicAssetId}`);
    if (!music.beats) throw new Error(`${a.musicAssetId} has no beat grid yet: wait for its import to finish`);
    const { fps } = p.config;
    const beat = 60 / music.beats.bpm;
    const first = music.beats.offsetSec + Math.ceil(((a.musicStartSec ?? 0) - music.beats.offsetSec) / beat - 1e-6) * beat;
    const base = p.tracks.video.length && !a.replace ? Math.max(...p.tracks.video.map((c) => c.startFrame + c.durationFrames)) : 0;
    if (a.replace) p.tracks.video = [];
    let beats = 0;
    a.cuts.forEach((cut, i) => {
      const asset = p.assets[cut.assetId];
      if (!asset || asset.kind !== "video") throw new NotFound(`no video asset ${cut.assetId}`);
      const start = base + Math.round(beats * beat * fps);
      beats += cut.beats;
      const end = base + Math.round(beats * beat * fps);
      const clip = { id: `beat-${i + 1}`, assetId: cut.assetId, startFrame: start, durationFrames: end - start, mediaStartFrame: Math.round(cut.startSec * fps), hasAudio: false, ...(cut.crop ? { crop: cut.crop } : {}), ...(cut.zoom ? { zoom: { x: 0.5, y: 0.4, move: "hold" as const, ...cut.zoom } } : {}) };
      p.tracks.video = [...p.tracks.video.filter((c) => c.id !== clip.id), clip];
    });
    const total = Math.round(beats * beat * fps);
    p.tracks.audio = [...p.tracks.audio.filter((c) => c.id !== "beat-music"), { id: "beat-music", assetId: a.musicAssetId, startFrame: base, durationFrames: total, mediaStartFrame: Math.round(first * fps), volume: a.musicVolume ?? 1, role: "music" as const }];
    rebuildCaptions(p);
  }, o);
}

/** What the narrator says, from a script: the NARRATOR blocks of a written script, or else each paragraph. */
export function narrationOf(script: string): string[] {
  const blocks = /^NARRATOR\s*$/m.test(script)
    ? [...script.matchAll(/^NARRATOR\s*\n([\s\S]*?)(?=\n\s*\n|\n\[|\n#|(?![\s\S]))/gm)].map((m) => m[1])
    : script.split(/\n\s*\n/);
  return blocks.map((b) => b.replace(/\s*\n\s*/g, " ").trim()).filter(Boolean);
}

/** A voice for the film from its script, made on this computer (Kokoro; no keys). Lands on the audio track as the voice. */
export async function makeVoiceover(id: string, a: { script: string; voice?: string; speed?: number; gapSec?: number; lines?: string[]; gaps?: number[]; speak?: typeof speak; transcribe?: boolean }, by?: string) {
  await load(id);
  const lines = a.lines ?? narrationOf(a.script);
  if (!lines.length) throw new Error("The script has nothing to say.");
  await mkdir(mediaDir(id), { recursive: true });
  const assetId = `voiceover-${randomUUID().slice(0, 6)}`;
  const path = join(mediaDir(id), `${assetId}.wav`);
  const made = await (a.speak ?? speak)(lines, path, { voice: a.voice, speed: a.speed, gapSec: a.gapSec, gaps: a.gaps });
  if (!made) throw new Error("The local voice isn't installed. It needs Python with kokoro-onnx and the Kokoro model (see EDIGATOR_KOKORO).");
  // transcribe: false when the caller knows the words and only needs line timings (a long voice takes minutes to transcribe)
  await addAsset(id, { assetId, path, noTranscript: a.transcribe === false }, by);
  await ingested(id, assetId);
  const q = await addMediaClip(id, { track: "audio", clipId: assetId, assetId, startFrame: 0, role: "voice" }, { by });
  // spans: when each line is spoken, in seconds of the voice file
  return { assetId, durationSec: made.durationSec, lines: lines.length, spans: made.lines, words: q.assets[assetId]?.transcript?.length ?? 0, version: q.version };
}

export const ShortsOptions = z.object({
  assetId: z.string().optional(),
  count: z.number().int().min(1).max(20).default(5),
  minSec: z.number().min(5).max(120).default(20), maxSec: z.number().min(10).max(180).default(60),
  picks: z.array(z.object({ startSec: z.number().min(0), endSec: z.number().positive(), title: z.string().max(100).optional() })).max(20).optional()
    .describe("your own picks (seconds in the source); each is snapped to whole words and scored. Without picks the built-in finder chooses"),
  captionStyle: z.enum(CAPTION_STYLE_IDS).default("bold"),
  emoji: z.boolean().default(false),
  hookCard: z.boolean().default(true).describe("the title as a card over the first 1.5 s"),
  framing: z.enum(["auto", "center", "split"]).default("auto").describe("auto: follow the speaker; center: the middle; split: screen recording on top, face below"),
  stylePack: z.string().optional(),
});

/** Where to crop a wide shot for a tall frame: follow the speaker, the centre, or split screen and face. */
async function frameFor(path: string, src: { width?: number; height?: number }, startSec: number, endSec: number, framing: "auto" | "center" | "split", tall: number) {
  if (!src.width || !src.height || src.width / src.height <= tall) return { crop: undefined, framing: "whole picture" };
  const cropFrac = (src.height * tall) / src.width;
  if (framing === "center") return { crop: { x: 0.5 }, framing: "centre" };
  const samples = await trackSubject(path, startSec, endSec, { width: src.width, height: src.height, cropFrac: framing === "split" ? 0.28 : cropFrac }).catch(() => []);
  const found = samples.filter((s) => s.x !== null);
  if (framing === "split") {
    if (found.length < samples.length * 0.3) return { crop: { x: 0.5 }, framing: "centre (no face found for the split)" };
    const mid = (k: "x" | "y") => found.map((s) => s[k]!).sort((a, b) => a - b)[found.length >> 1];
    return { crop: { x: 0.5, split: { fx: +mid("x").toFixed(3), fy: +mid("y").toFixed(3), fw: 0.4 } }, framing: "split: screen on top, face below" };
  }
  const path2 = cropPath(samples, cropFrac);
  if (found.length < samples.length * 0.3) return { crop: { x: 0.5 }, framing: "centre (nobody found to follow)" };
  const moves = (path2.length - 1) / 2;
  return { crop: { x: path2[0][1], ...(moves ? { path: path2 } : {}) }, framing: moves ? `follows the speaker (${moves} move${moves === 1 ? "" : "s"})` : "locked on the speaker" };
}

/**
 * Clipping: make one vertical short project per moment of a long video, chosen by the caller (picks) or the built-in finder.
 * Each gets a crop that follows the speaker, Shorts captions, a hook card and a title, description and hashtags. Nothing is rendered yet.
 */
export async function makeShorts(id: string, input: z.input<typeof ShortsOptions> = {}, by?: string) {
  const a = ShortsOptions.parse(input);
  let p = await load(id);
  const asset = a.assetId ? p.assets[a.assetId] : Object.values(p.assets).find((x) => x.kind === "video" && x.hasAudio);
  if (!asset || asset.kind !== "video") throw new NotFound(a.assetId ? `no video ${a.assetId}` : "Upload a long video first.");
  await ingested(id, asset.id);
  if (!(await load(id)).assets[asset.id]?.transcript) {
    const t = process.env.EDIGATOR_NO_TRANSCRIBE === "1" ? null : await transcribe(asset.path, HF_BIN_PATH, HF_ENV);
    if (t) await importTranscript(id, asset.id, t, { record: false, by });
  }
  p = await load(id);
  const src = p.assets[asset.id], words = src.transcript;
  if (!words?.length) throw new Error("No speech was found. Clipping needs a video of someone talking in English.");
  const moments = a.picks?.length
    ? a.picks.map((pk, i) => {
      const r = wordsBetween(words, pk.startSec, pk.endSec);
      if (!r) throw new Error(`pick ${i + 1}: no words between ${pk.startSec} s and ${pk.endSec} s`);
      const m = scoreClip(words, ...r);
      return pk.title ? { ...m, title: pk.title } : m;
    })
    : findMoments(words, a);
  if (!moments.length) throw new Error("No good moments found. The video may be too short, or the talk too slow.");
  const shorts = [];
  for (let n = 1; shorts.length < moments.length; n++) {
    const m = moments[shorts.length], pid = `${id.slice(0, 38)}-clip-${n}`;
    if (await exists(pid)) continue;
    const q = await createProject({ projectId: pid, blueprint: "short", stylePack: a.stylePack ?? "creator-glass", soundPalette: "none" }, by);
    const { fps, width, height } = q.config;
    const frame = await frameFor(asset.path, asset, m.start, m.end, a.framing, width / height);
    const style = CAPTION_STYLES[a.captionStyle];
    await mutate(pid, (p) => {
      p.assets[asset.id] = structuredClone(src); // the long video's proxy, silences and words: nothing to listen to again
      p.tracks.video = [{ id: "clip-1", assetId: asset.id, startFrame: 0, mediaStartFrame: Math.round(m.start * fps), durationFrames: Math.round((m.end - m.start) * fps), hasAudio: true, ...(frame.crop ? { crop: frame.crop } : {}) }];
      p.tracks.captions = { ...p.tracks.captions, enabled: true, style: a.captionStyle, wordsPerLine: style.words, emoji: a.emoji };
      if (a.hookCard) p.tracks.animation = [{ id: "hook", mode: "hyperframes_html", startFrame: 0, durationFrames: Math.round(1.5 * fps), sfxHooks: [], htmlSource: hookCardScene("hook", cardText(m.title), { width, height, durationSec: 1.5 }), ...(p.config.artStyleId ? { styleId: p.config.artStyleId } : {}) }];
      p.config.short = { source: id, startSec: +m.start.toFixed(2), endSec: +m.end.toFixed(2), score: m.score, reason: m.reason, title: m.title, description: m.description, hashtags: m.hashtags };
      rebuildCaptions(p);
    }, { record: false, by });
    shorts.push({ projectId: pid, startSec: +m.start.toFixed(1), endSec: +m.end.toFixed(1), score: m.score, reason: m.reason, hook: m.hook, title: m.title, description: m.description, hashtags: m.hashtags, framing: frame.framing });
  }
  return { shorts };
}

/** The shorts made from a project, in the order they appear in the long video. */
export async function shortsOf(id: string) {
  const out: ProjectManifest[] = [];
  for (const x of await listProjects()) if (x.id.startsWith(`${id.slice(0, 38)}-clip-`)) { const q = await load(x.id); if (q.config.short?.source === id) out.push(q); }
  return out.sort((x, y) => x.config.short!.startSec - y.config.short!.startSec);
}

/**
 * Export every short of a project in one go, one after another, as one job with progress. Each file is named by its
 * title and copied, with a .txt of its title, description and hashtags, into the long video's exports/shorts folder.
 * `exportOne` is the export that applies the user's plan limits (access.exportFor).
 */
export function startShortsExport(id: string, exportOne: (projectId: string, name: string) => { job: Job; done: Promise<Job> }, only?: string[]): Job {
  const job: Job = { id: `shorts-${randomUUID().slice(0, 8)}`, projectId: id, kind: "shorts", state: "queued" };
  jobs.set(job.id, job);
  const emit = () => events.emit("job", { ...job });
  void (async () => {
    const all = await shortsOf(id), list = all.filter((q) => !only || only.includes(q.id));
    if (!list.length) throw new Error("There are no clips to export yet. Make clips first.");
    const dir = join(exportsDir(id), "shorts");
    await mkdir(dir, { recursive: true });
    const files: { projectId: string; title: string; file: string; url: string }[] = [];
    job.state = "running";
    for (const [i, q] of list.entries()) {
      const s = q.config.short!;
      const slug = s.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      const name = `${String(all.indexOf(q) + 1).padStart(2, "0")}-${(slug.length <= 60 ? slug : slug.slice(0, slug.lastIndexOf("-", 60))) || q.id}`; // cut on a word
      job.progress = { stage: "picture", done: i, total: list.length, message: s.title }; emit();
      const one = exportOne(q.id, name);
      const follow = (e: Job) => { if (e.id === one.job.id && e.progress?.total) { job.progress = { stage: "picture", done: i + (e.progress.stage === "done" ? 1 : 0.9 * (e.progress.done / e.progress.total)), total: list.length, message: s.title }; emit(); } };
      events.on("job", follow);
      const r = await one.done.finally(() => events.off("job", follow));
      if (r.state === "error") throw new Error(`"${s.title}": ${r.error}`);
      await copyFile(r.file!, join(dir, `${name}.mp4`));
      await writeFile(join(dir, `${name}.txt`), `${s.title}\n\n${s.description}\n\n${s.hashtags.join(" ")}\n`);
      files.push({ projectId: q.id, title: s.title, file: join(dir, `${name}.mp4`), url: `/files/${id}/exports/shorts/${name}.mp4` });
    }
    Object.assign(job, { state: "done", progress: { stage: "done", done: list.length, total: list.length }, result: { files, folder: dir } });
    emit();
  })().catch((e) => { Object.assign(job, { state: "error", error: e instanceof Error ? e.message : String(e) }); emit(); });
  return job;
}

export async function splitClip(id: string, clipId: string, atFrame: number, o: MutateOpts = {}) {
  return mutate(id, (p) => {
    const { track, clip } = findClip(p, clipId);
    if (track === "animation") throw new Error("shots can't be split; shorten one and add another");
    const cut = atFrame - clip.startFrame;
    if (cut <= 0 || cut >= clip.durationFrames) throw new Error(`frame ${atFrame} is not inside ${clipId}`);
    const taken = new Set(allClips(p).map((c) => c.id));
    let n = 2;
    while (taken.has(`${clipId.slice(0, 40)}-${n}`)) n++;
    const second = { ...clip, id: `${clipId.slice(0, 40)}-${n}`, startFrame: atFrame, durationFrames: clip.durationFrames - cut, mediaStartFrame: clip.mediaStartFrame + cut };
    clip.durationFrames = cut;
    (p.tracks[track] as any[]).push(second);
    if (track === "video") rebuildCaptions(p);
  }, o);
}

export async function removeClip(id: string, clipId: string, o: MutateOpts = {}) {
  return mutate(id, (p) => {
    const { track } = findClip(p, clipId);
    (p.tracks as any)[track] = (p.tracks[track] as { id: string }[]).filter((c) => c.id !== clipId);
    if (track === "video") rebuildCaptions(p);
  }, o);
}

/** A code scene's HTML, so an editor can read it before changing it. */
export async function getShotCode(id: string, shotId: string) {
  const shot = (await load(id)).tracks.animation.find((c) => c.id === shotId);
  if (!shot) throw new NotFound(`no shot "${shotId}"`);
  if (shot.mode !== "hyperframes_html") throw new Error(`shot "${shotId}" is a ready-made ${shot.mode} shot; change it with update_clip props`);
  return { shotId, startFrame: shot.startFrame, durationFrames: shot.durationFrames, htmlSource: shot.htmlSource };
}

/** Exact find-and-replace edits on a code scene, applied in order; each oldText must occur once. Then re-checks it. */
export async function editShotCode(id: string, shotId: string, edits: { oldText: string; newText: string }[], o: MutateOpts = {}) {
  const shot = await getShotCode(id, shotId);
  let html = shot.htmlSource;
  for (const [i, e] of edits.entries()) {
    const n = html.split(e.oldText).length - 1;
    if (n !== 1) throw new Error(`edit ${i + 1}: oldText occurs ${n} times; it must occur exactly once (add surrounding text)`);
    html = html.replace(e.oldText, () => e.newText);
  }
  return upsertCodeScene(id, { ...shot, htmlSource: html }, o);
}

export async function upsertCodeScene(id: string, a: { shotId: string; startFrame: number; durationFrames: number; htmlSource: string }, o: MutateOpts = {}) {
  const p = await mutate(id, (p) => {
    const old = p.tracks.animation.find((c) => c.id === a.shotId);
    p.tracks.animation = [
      ...p.tracks.animation.filter((c) => c.id !== a.shotId),
      { id: a.shotId, mode: "hyperframes_html", startFrame: a.startFrame, durationFrames: a.durationFrames, htmlSource: a.htmlSource, sfxHooks: old?.sfxHooks ?? [],
        ...(p.config.artStyleId ? { styleId: p.config.artStyleId } : {}) },
    ];
  }, o);
  const c = await withProject(id, () => check(buildDir(id)));
  return { checkOk: c.ok, findings: c.findings.slice(0, 20), version: p.version };
}

export async function insertCartridge(id: string, a: { shotId: string; cartridgeId: string; startFrame: number; durationFrames: number; props?: Record<string, unknown>; sfxHooks?: ShotClip["sfxHooks"] }, o: MutateOpts = {}) {
  if (!CARTRIDGES[a.cartridgeId]) throw new NotFound(`unknown cartridge "${a.cartridgeId}". Available: ${Object.keys(CARTRIDGES).join(", ")}`);
  const props = cartridgeDefaults(a.cartridgeId, a.props ?? {});
  return mutate(id, (p) => {
    p.tracks.animation = [
      ...p.tracks.animation.filter((c) => c.id !== a.shotId),
      { id: a.shotId, mode: "cartridge", cartridgeId: a.cartridgeId, props, startFrame: a.startFrame, durationFrames: a.durationFrames, sfxHooks: a.sfxHooks ?? [],
        ...(p.config.artStyleId ? { styleId: p.config.artStyleId } : {}) },
    ];
  }, o);
}

/** Inspector: change one element of a code scene by hand, with no tokens spent. */
export async function patchSceneElement(id: string, shotId: string, elementId: string, patch: ElementPatch, o: MutateOpts = {}) {
  return mutate(id, (p) => {
    const shot = p.tracks.animation.find((c) => c.id === shotId);
    if (!shot) throw new NotFound(`no shot ${shotId}`);
    if (shot.mode !== "hyperframes_html") throw new Error(`${shotId} is a cartridge: change its settings instead`);
    shot.htmlSource = patchElement(shot.htmlSource!, elementId, patch);
  }, o);
}

// ---- rough cut, transcripts, captions, sound, style, chapters --------------------------------------

export async function roughCut(id: string, clipId: string, a: { minSilenceSec?: number; padSec?: number; removeFillers?: boolean } = {}, o: MutateOpts = {}) {
  const before = await load(id);
  const clip = before.tracks.video.find((c) => c.id === clipId);
  if (!clip) throw new NotFound(`no video clip ${clipId}`);
  await ingested(id, clip.assetId);
  const asset = (await load(id)).assets[clip.assetId];
  const silences = asset.silences ?? (await detectSilences(asset.path));
  const duration = asset.durationSec ?? (await probe(asset.path)).durationSec;
  const fillers = a.removeFillers !== false && asset.transcript ? fillerRanges(asset.transcript) : [];
  const keep = keepRanges(duration, silences, { minSilence: a.minSilenceSec ?? 0.3, pad: a.padSec ?? 0.08, extraCuts: fillers });
  let removed = 0;
  const p = await mutate(id, (p) => { removed = applyRoughCut(p, clipId, keep); }, o);
  return { removedFrames: removed, removedSec: +(removed / p.config.fps).toFixed(2), pieces: keep.length, fillersRemoved: fillers.length, version: p.version };
}

// Text-based editing: the words of a clip's recording, and cuts made by deleting words (see speech.ts).
export const getTranscript = async (id: string, clipId: string) => speech.transcriptOf(await load(id), clipId);

async function speechEdit<T extends { removedSec: number }>(id: string, edit: (p: ProjectManifest) => T, o: MutateOpts) {
  let r!: T;
  const p = await mutate(id, (p) => { r = edit(p); }, o);
  return { ...r, version: p.version };
}
const WordRanges = z.array(z.tuple([z.number().int().min(0), z.number().int().min(0)])).max(20000)
  .describe("word indexes from get_transcript, as inclusive [from, to] pairs");
export const CutWordsInput = z.object({ ranges: WordRanges.optional(), text: z.string().max(500).optional().describe("cut every kept occurrence of this phrase") });
export const CleanupInput = z.object({
  fillers: z.boolean().optional().describe("cut um, uh, er, ah, hmm (default true)"),
  aggressive: z.boolean().optional().describe("also cut \"you know\", \"I mean\" and \"like\" when set off by commas"),
  retakes: z.boolean().optional().describe("cut false starts, keeping the last take (default true)"),
  maxPauseSec: z.number().min(0.1).max(5).optional().describe("shorten pauses longer than this to this length"),
  dryRun: z.boolean().optional().describe("only report what would be cut and the length you'd land on; change nothing"),
});
export const cutWords = (id: string, clipId: string, a: z.input<typeof CutWordsInput>, o: MutateOpts = {}) =>
  speechEdit(id, (p) => speech.cutWords(p, clipId, CutWordsInput.parse(a)), o);
export const restoreWords = (id: string, clipId: string, a: { ranges?: [number, number][] } = {}, o: MutateOpts = {}) =>
  speechEdit(id, (p) => speech.restoreWords(p, clipId, z.object({ ranges: WordRanges.optional() }).parse(a)), o);
export const cleanupSpeech = async (id: string, clipId: string, a: z.input<typeof CleanupInput> = {}, o: MutateOpts = {}) => a.dryRun
  ? { ...speech.cleanupSpeech(await load(id), clipId, CleanupInput.parse(a)), dryRun: true } // edits a fresh copy that is never saved
  : speechEdit(id, (p) => speech.cleanupSpeech(p, clipId, CleanupInput.parse(a)), o);

export async function importTranscript(id: string, assetId: string, words: unknown, o: MutateOpts = {}) {
  const t = parseTranscript(typeof words === "string" ? JSON.parse(await readFile(words, "utf8")) : words);
  if (!t) throw new Error("no words found in the transcript");
  return mutate(id, (p) => {
    if (!p.assets[assetId]) throw new NotFound(`no asset ${assetId}`);
    p.assets[assetId].transcript = t as Transcript;
    rebuildCaptions(p);
  }, o);
}

/** Captions on or off, and their look; a new style brings its own words-per-line unless one is given. */
export async function setCaptions(id: string, a: { enabled?: boolean; style?: (typeof CAPTION_STYLE_IDS)[number]; wordsPerLine?: number; emoji?: boolean }, o: MutateOpts = {}) {
  return mutate(id, (p) => {
    const words = a.style && a.style !== p.tracks.captions.style && a.wordsPerLine === undefined ? CAPTION_STYLES[a.style]?.words : undefined;
    Object.assign(p.tracks.captions, Object.fromEntries(Object.entries({ ...a, wordsPerLine: a.wordsPerLine ?? words }).filter(([, v]) => v !== undefined)));
    rebuildCaptions(p);
  }, o);
}

export async function setStyle(id: string, a: { artStyle?: string; stylePack?: string; tokens?: Record<string, string>; soundPalette?: string }, o: MutateOpts = {}) {
  if (a.artStyle && !artStyle(a.artStyle)) throw new Error(`unknown art style "${a.artStyle}". Available: ${ART_STYLES.map((s) => s.id).join(", ")}`);
  if (a.artStyle) a = { ...a, stylePack: a.artStyle };
  if (a.stylePack && !STYLE_PACKS[a.stylePack]) throw new Error(`unknown style pack "${a.stylePack}". Available: ${Object.keys(STYLE_PACKS).join(", ")}`);
  if (a.soundPalette && !SOUND_PALETTES[a.soundPalette]) throw new Error(`unknown sound palette "${a.soundPalette}". Available: ${Object.keys(SOUND_PALETTES).join(", ")}`);
  return mutate(id, (p) => applyStyle(p, a), o);
}

/** The style change itself, for edits that do more than one thing at once. */
export function applyStyle(p: ProjectManifest, a: { stylePack?: string; tokens?: Record<string, string>; soundPalette?: string }) {
  const active = stylePackOf(p) ?? { id: "active", tokens: {} };
  const tokens = { ...(a.stylePack ? STYLE_PACKS[a.stylePack].tokens : active.tokens), ...(a.tokens ?? {}) };
  p.stylePacks = [...p.stylePacks.filter((s) => s.id !== p.config.stylePackId), { id: p.config.stylePackId, tokens }];
  if (a.soundPalette) p.config.soundPaletteId = a.soundPalette;
  // picking a basic look drops the art style; picking an art style records it for agents and the gallery
  if (a.stylePack) { if (artStyle(a.stylePack)) p.config.artStyleId = a.stylePack; else delete p.config.artStyleId; }
  const st = a.stylePack ? artStyle(a.stylePack) : undefined;
  if (st?.graphics) p.config.graphics = { ...st.graphics };
  // YouTube graphics redraw themselves in the new look, so they never need a rebuild
  if (st) for (const c of p.tracks.animation) if (isGraphic(c.cartridgeId)) { c.styleId = st.id; Object.assign(c.props ?? {}, st.graphics ? { look: "project", motion: "project" } : {}); }
}

/** The look and animation of every YouTube graphic, plus colours and font. A new look or motion replaces single-shot overrides. */
export const GraphicsPatch = z.object({
  look: z.enum(LOOKS).optional(), motion: z.enum(MOTIONS).optional(), speed: z.number().min(0.5).max(2).optional(),
  accent: Hex.optional(), background: Hex.optional(), text: Hex.optional(), font: z.enum(GRAPHICS_FONTS).optional(),
});
export async function setGraphics(id: string, input: z.input<typeof GraphicsPatch>, o: MutateOpts = {}) {
  const { look, motion, speed, accent, background, text, font } = GraphicsPatch.parse(input);
  return mutate(id, (p) => {
    p.config.graphics = { ...p.config.graphics, ...(look && { look }), ...(motion && { motion }), ...(speed && { speed }) };
    for (const c of p.tracks.animation) if (isGraphic(c.cartridgeId)) Object.assign(c.props ?? {}, look && { look: "project" }, motion && { motion: "project" });
    const tokens = { ...stylePackOf(p)?.tokens, ...(accent && { "color-accent": accent }), ...(background && { "color-bg": background }), ...(text && { "color-fg": text }), ...(font && { "font-body": font, "font-display": font }) };
    p.stylePacks = [...p.stylePacks.filter((s) => s.id !== p.config.stylePackId), { id: p.config.stylePackId, tokens }];
  }, o);
}

/** The video's type, topic and (humanized) script, as the user approved them. */
export async function setBrief(id: string, a: { videoType?: string; topic?: string; script?: string; reference?: string; stylePrompt?: string }, o: MutateOpts = {}) {
  if (a.videoType && !videoType(a.videoType)) throw new Error(`unknown video type "${a.videoType}". Available: ${VIDEO_TYPES.map((t) => t.id).join(", ")}`);
  return mutate(id, (p) => {
    if (a.videoType) p.config.videoType = a.videoType;
    const b = p.config.brief ?? { topic: "", script: "" };
    p.config.brief = { ...b,
      ...(a.topic !== undefined ? { topic: a.topic.slice(0, 500) } : {}), ...(a.script !== undefined ? { script: a.script.slice(0, 20000) } : {}),
      ...(a.reference !== undefined ? { reference: a.reference.slice(0, 500) } : {}), ...(a.stylePrompt !== undefined ? { stylePrompt: a.stylePrompt.slice(0, 40000) } : {}) };
  }, o);
}

export async function setChapters(id: string, chapters: ProjectManifest["chapters"], o: MutateOpts = {}) {
  return mutate(id, (p) => { p.chapters = chapters; }, o);
}

// ---- QA and export ----------------------------------------------------------------------------------

export async function shotStills(id: string, shotId: string) {
  const out = join(projectDir(id), "stills", shotId);
  const frames = await withProject(id, async () => snapshotShot(buildDir(id), await load(id), shotId, out));
  return { frames, sheet: join(out, "contact-sheet.jpg") };
}

export async function checkProject(id: string) {
  return withProject(id, () => check(buildDir(id)));
}

export interface Job { id: string; projectId: string; kind: "export" | "shorts"; state: "queued" | "running" | "done" | "error"; progress?: ExportProgress; file?: string; url?: string; error?: string; result?: unknown }
const jobs = new Map<string, Job>();
export const getJob = (jobId: string) => jobs.get(jobId);
export const projectJobs = (id: string) => [...jobs.values()].filter((j) => j.projectId === id);

/** Start an export in the background; resolves when it finishes (await it, or follow its events). */
/** slot: wait for a place in a queue first (the job stays "queued"); its release runs when the export ends. */
export function startExport(id: string, a: { name?: string; finish?: { maxHeight?: number; watermark?: string }; slot?: () => Promise<() => void> } = {}): { job: Job; done: Promise<Job> } {
  const job: Job = { id: `export-${randomUUID().slice(0, 8)}`, projectId: id, kind: "export", state: "queued" };
  jobs.set(job.id, job);
  const emit = () => events.emit("job", { ...job });
  let release = () => {};
  const done = (a.slot ? a.slot() : Promise.resolve(release)).then((r) => { release = r; return withProject(id, () => load(id)); }).then(async (p) => {
    job.state = "running"; emit();
    const name = `${(a.name ?? `${p.id}-v${p.version}`).replace(/[^a-zA-Z0-9._-]+/g, "-")}.mp4`;
    const file = join(exportsDir(id), name);
    const key = process.env.ELEVENLABS_API_KEY; // bring your own key: only used when a hook asks for "el:…"
    const r = await exportFilm(p, join(cacheDir(id), "build"), file, {
      cacheDir: cacheDir(id),
      elevenLabs: key ? { apiKey: key } : undefined,
      onProgress: (pr) => { job.progress = pr; emit(); },
      finish: a.finish,
    });
    Object.assign(job, { state: "done", file, url: `/files/${id}/exports/${name}`, result: r });
    emit();
    return job;
  }).catch((e) => {
    Object.assign(job, { state: "error", error: e instanceof Error ? e.message : String(e) });
    emit();
    return job;
  }).finally(() => release());
  return { job, done };
}
