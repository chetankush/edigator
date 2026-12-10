// Pure timeline edits shared by the MCP tools and the web editor. Each takes a project and returns nothing:
// callers clone, apply, then validate and save (see the server's mutate()).
import type { ProjectManifest, Transcript, VideoClip } from "./index.ts";

type Range = [number, number]; // seconds in the source

export function allClips(p: ProjectManifest) {
  return [...p.tracks.video, ...p.tracks.animation, ...p.tracks.audio];
}

/** Words of a transcript that fall inside a clip's source window, placed on the timeline. */
export function clipWords(clip: VideoClip, t: Transcript, fps: number) {
  const from = clip.mediaStartFrame / fps;
  const to = from + clip.durationFrames / fps;
  return t
    // Speech models stretch words into the pause beside them, so a cut can land inside a word's times: half a word counts as said.
    .filter((w) => Math.min(w.end, to) - Math.max(w.start, from) >= Math.min(0.12, (w.end - w.start) / 2) && w.end > from && w.start < to)
    .map((w) => ({
      text: w.text,
      src: w, // the transcript word itself
      startFrame: clip.startFrame + Math.max(0, Math.round((w.start - from) * fps)),
      endFrame: Math.min(clip.startFrame + clip.durationFrames, clip.startFrame + Math.round((w.end - from) * fps)),
    }));
}

/** Rebuild the caption words for every video clip whose asset has a transcript. */
export function rebuildCaptions(p: ProjectManifest) {
  const words = p.tracks.video.flatMap((c) => {
    const t = p.assets[c.assetId]?.transcript;
    return t ? clipWords(c, t, p.config.fps) : [];
  });
  words.sort((a, b) => a.startFrame - b.startFrame);
  // a word cut in two shows once; a word said twice has two times of its own
  p.tracks.captions.words = words.filter((w, i) => !(i && words[i - 1].src === w.src && w.startFrame - words[i - 1].startFrame < p.config.fps)).map(({ src: _src, ...w }) => w);
}

/**
 * Replace a video or audio clip (or a run of back-to-back pieces of one recording) by the parts of it to keep
 * (source seconds), back to back, and move everything after it by the time removed. Returns frames removed
 * (negative when parts come back). Keep ranges are clipped to the clips' own source span, or to `within` (seconds).
 */
export function applyRoughCut(p: ProjectManifest, clipId: string | string[], keep: Range[], within?: Range): number {
  const fps = p.config.fps;
  const ids = typeof clipId === "string" ? [clipId] : clipId;
  const track = (["video", "audio"] as const).find((k) => p.tracks[k].some((c) => c.id === ids[0]));
  if (!track) throw new Error(`no video clip ${ids[0]}`);
  const list = p.tracks[track] as VideoClip[]; // audio clips have the same timing fields
  const old = ids.map((id) => list.find((c) => c.id === id)!);
  const c = old[0];
  const srcFrom = within ? Math.round(within[0] * fps) : c.mediaStartFrame;
  const srcTo = within ? Math.round(within[1] * fps) : old[old.length - 1].mediaStartFrame + old[old.length - 1].durationFrames;
  const oldEnd = c.startFrame + old.reduce((n, x) => n + x.durationFrames, 0);

  // Kept source ranges inside these clips, in frames.
  const parts = keep
    .map(([a, b]) => [Math.max(srcFrom, Math.round(a * fps)), Math.min(srcTo, Math.round(b * fps))] as const)
    .filter(([a, b]) => b > a);
  if (!parts.length) throw new Error(`the cut would remove all of ${c.id}`);

  const taken = new Set(allClips(p).map((x) => x.id).filter((x) => !ids.includes(x)));
  const base = c.id.replace(/(-c\d+)+$/, "").slice(0, 40);
  let at = c.startFrame, n = 0;
  const pieces = parts.map(([a, b]) => {
    while (taken.has(`${base}-c${++n}`));
    // each piece keeps the settings (zoom, crop…) of the old piece its start came from
    const from = old.find((x) => a < x.mediaStartFrame + x.durationFrames) ?? old[old.length - 1];
    const piece = { ...from, id: `${base}-c${n}`, startFrame: at, mediaStartFrame: a, durationFrames: b - a };
    at += b - a;
    return piece;
  });
  const removed = oldEnd - at;

  // Where a timeline frame inside the old clips lands after the cut (removed time collapses).
  const mapFrame = (f: number) => {
    if (f < c.startFrame) return f;
    if (f >= oldEnd) return f - removed;
    const o = old.find((x) => f < x.startFrame + x.durationFrames) ?? c;
    const src = o.mediaStartFrame + (f - o.startFrame);
    for (const pc of pieces) {
      if (src < pc.mediaStartFrame) return pc.startFrame; // inside a cut: snap to the next kept part
      if (src < pc.mediaStartFrame + pc.durationFrames) return pc.startFrame + (src - pc.mediaStartFrame);
    }
    return at;
  };

  for (const other of allClips(p)) if (!old.includes(other as VideoClip)) other.startFrame = mapFrame(other.startFrame);
  for (const ch of p.chapters) { ch.startFrame = mapFrame(ch.startFrame); ch.endFrame = Math.max(ch.startFrame + 1, mapFrame(ch.endFrame)); }
  (p.tracks as any)[track] = list.flatMap((x) => x === c ? pieces : old.includes(x) ? [] : [x]);
  rebuildCaptions(p);
  return removed;
}

/** Move every clip that starts at or after `fromFrame` by `delta` frames (negative = earlier). */
export function ripple(p: ProjectManifest, fromFrame: number, delta: number, except?: string) {
  for (const c of allClips(p)) if (c.id !== except && c.startFrame >= fromFrame) c.startFrame = Math.max(0, c.startFrame + delta);
}
