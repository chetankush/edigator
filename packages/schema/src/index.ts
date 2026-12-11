// Single source of truth for project.json (ARCHITECTURE_PLAN.md §4.2).
// Times are integer frames; the bridge converts to seconds for HyperFrames.
import { z } from "zod";

const Id = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/, "lowercase letters, digits and '-', starting with a letter");
const Frame = z.number().int().nonnegative();
const Frames = z.number().int().positive();

export const StylePack = z.object({
  id: Id,
  // CSS custom properties without the leading "--", e.g. { "color-bg": "#111" }
  // values are written into a <style> block, so they may not close it or open a new rule
  tokens: z.record(z.string().regex(/^[a-z][a-z0-9-]*$/), z.string().regex(/^[^<>{};]*$/, "no < > { } ; in token values")),
});

export const Transcript = z.array(z.object({ text: z.string(), start: z.number(), end: z.number() })); // seconds, in the source

export const MediaAsset = z.object({
  id: Id,
  kind: z.enum(["video", "audio", "image"]),
  path: z.string().min(1), // absolute path on this machine; the bridge copies it into assets/
  // filled by ingest:
  durationSec: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  hasAudio: z.boolean().optional(),
  proxyPath: z.string().optional(),
  peaksPath: z.string().optional(),
  silences: z.array(z.tuple([z.number(), z.number()])).optional(), // [start, end] seconds
  transcript: Transcript.optional(),
  beats: z.object({ bpm: z.number(), offsetSec: z.number() }).optional(), // music: a beat falls at offsetSec + n * 60 / bpm
});

const TimedClip = z.object({
  id: Id,
  startFrame: Frame,
  durationFrames: Frames,
});

// crop: fill the frame (instead of fitting the whole picture in), centred on x (0 to 1 across the picture); x2 drifts the crop there over the clip.
// path: [source second, x] keys that follow a person (smart framing): held between equal keys, glided between different ones.
// split: a screen recording in a tall frame, the picture on top and the face below (its centre fx, fy and width fw, 0 to 1 of the picture).
export const Crop = z.object({
  x: z.number().min(0).max(1), x2: z.number().min(0).max(1).optional(),
  path: z.array(z.tuple([z.number().min(0), z.number().min(0).max(1)])).max(600).optional(),
  split: z.object({ fx: z.number().min(0).max(1), fy: z.number().min(0).max(1), fw: z.number().min(0.05).max(1) }).optional(),
});

export const VideoClip = TimedClip.extend({
  assetId: Id,
  mediaStartFrame: Frame.default(0), // trim into the source
  sourceWindow: z.tuple([Frame, Frame]).optional(), // source frames that text edits (cut/restore words) can bring back
  hasAudio: z.boolean().default(true),
  // punch-in: hold = framed tighter for the whole clip, slow = pushes in across it; x,y = focus (0 to 1)
  crop: Crop.optional(),
  zoom: z.object({ scale: z.number().min(1).max(3), x: z.number().min(0).max(1).default(0.5), y: z.number().min(0).max(1).default(0.4), move: z.enum(["hold", "slow", "push"]).default("hold") }).optional(),
});

export const AudioClip = TimedClip.extend({
  assetId: Id,
  mediaStartFrame: Frame.default(0),
  sourceWindow: z.tuple([Frame, Frame]).optional(), // source frames that text edits (cut/restore words) can bring back
  volume: z.number().min(0).max(3.98).default(1),
  role: z.enum(["voice", "music", "sfx"]).default("voice"), // music ducks under voice in the final mix
});

export const SfxHook = z.object({
  event: z.enum(["onEnter", "onHighlight", "onExit"]),
  offsetFrames: z.number().int(),
  sfxTag: z.string(),
});

export const ShotClip = TimedClip.extend({
  mode: z.enum(["cartridge", "hyperframes_html"]),
  cartridgeId: z.string().optional(),
  props: z.record(z.string(), z.unknown()).optional(),
  htmlSource: z.string().optional(), // a full HyperFrames scene file: <template>…</template>
  sfxHooks: z.array(SfxHook).default([]),
  contentHash: z.string().optional(), // filled by the bridge
  styleId: z.string().optional(), // the art style this shot was built in; differs from config.artStyleId => needs a rebuild
}).refine((s) => (s.mode === "hyperframes_html" ? !!s.htmlSource : !!s.cartridgeId), {
  message: "hyperframes_html shots need htmlSource; cartridge shots need cartridgeId",
});

// pop, karaoke, minimal: the first looks; the rest are Shorts looks (the bridge's CAPTION_STYLES)
export const CAPTION_STYLE_IDS = ["pop", "karaoke", "minimal", "bold", "boxed", "neon", "clean", "one-word"] as const;
export const CaptionWord = z.object({ text: z.string(), startFrame: Frame, endFrame: Frame });
export const CaptionTrack = z.object({
  enabled: z.boolean().default(false),
  style: z.enum(CAPTION_STYLE_IDS).default("karaoke"),
  emoji: z.boolean().default(false), // an emoji after a few keywords ("money" 💰)
  wordsPerLine: z.number().int().min(1).max(8).default(4),
  words: z.array(CaptionWord).default([]),
});

export const Chapter = z.object({ id: Id, title: z.string(), startFrame: Frame, endFrame: Frame });

export const ProjectManifest = z.object({
  id: Id,
  version: z.number().int().nonnegative(), // optimistic concurrency lock
  config: z.object({
    fps: z.union([z.literal(30), z.literal(60)]),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    blueprint: z.enum(["documentary", "short", "product_ad", "code_explainer"]),
    stylePackId: Id,
    soundPaletteId: z.string(),
    artStyleId: z.string().optional(), // the art style the film is built in (see @editor/cartridges ART_STYLES)
    graphics: z.object({ look: z.string(), motion: z.string(), speed: z.number().min(0.5).max(2) }).partial().optional(), // YouTube graphics (see @editor/cartridges LOOKS, MOTIONS)
    videoType: z.string().optional(), // what kind of video this is (see @editor/cartridges VIDEO_TYPES)
    // a short cut from a longer video (make_shorts): where from, how it scored, and what to post it with
    short: z.object({ source: z.string(), startSec: z.number(), endSec: z.number(), score: z.number(), reason: z.string(), title: z.string(), description: z.string(), hashtags: z.array(z.string()) }).optional(),
    brief: z.object({ topic: z.string().max(500).default(""), script: z.string().max(20000).default(""), reference: z.string().max(500).optional(), stylePrompt: z.string().max(40000).optional() }).optional(),
  }),
  stylePacks: z.array(StylePack).default([]),
  chapters: z.array(Chapter).default([]),
  assets: z.record(Id, MediaAsset).default({}),
  tracks: z.object({
    video: z.array(VideoClip).default([]),
    animation: z.array(ShotClip).default([]),
    captions: CaptionTrack.default({ enabled: false, style: "karaoke", emoji: false, wordsPerLine: 4, words: [] }),
    audio: z.array(AudioClip).default([]),
  }),
});

export type StylePack = z.infer<typeof StylePack>;
export type MediaAsset = z.infer<typeof MediaAsset>;
export type VideoClip = z.infer<typeof VideoClip>;
export type AudioClip = z.infer<typeof AudioClip>;
export type ShotClip = z.infer<typeof ShotClip>;
export type ProjectManifest = z.infer<typeof ProjectManifest>;
export type Transcript = z.infer<typeof Transcript>;
export type CaptionTrack = z.infer<typeof CaptionTrack>;

/** Frame after the last clip ends: the video's length. */
export function projectEndFrame(p: ProjectManifest): number {
  const all = [...p.tracks.video, ...p.tracks.animation, ...p.tracks.audio];
  return all.reduce((end, c) => Math.max(end, c.startFrame + c.durationFrames), 0);
}

/** Every clip id across tracks must be unique: they become DOM ids. */
export function duplicateClipIds(p: ProjectManifest): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const c of [...p.tracks.video, ...p.tracks.animation, ...p.tracks.audio]) {
    (seen.has(c.id) ? dup : seen).add(c.id);
  }
  return [...dup];
}

export * from "./edit.ts";
