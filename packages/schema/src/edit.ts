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
 * Replace a video clip by the parts of it to keep (source seconds), back to back,
 * and pull everything after it earlier by the time removed. Returns frames removed.
 */
export function applyRoughCut(p: ProjectManifest, clipId: string, keep: Range[]): number {
  const fps = p.config.fps;
  const i = p.tracks.video.findIndex((c) => c.id === clipId);
  if (i < 0) throw new Error(`no video clip ${clipId}`);
  const c = p.tracks.video[i];
  const srcFrom = c.mediaStartFrame;
  const srcTo = c.mediaStartFrame + c.durationFrames;

  // Kept source ranges inside this clip, in frames.
  const parts = keep
    .map(([a, b]) => [Math.max(srcFrom, Math.round(a * fps)), Math.min(srcTo, Math.round(b * fps))] as const)
    .filter(([a, b]) => b > a);
  if (!parts.length) throw new Error(`the cut would remove all of ${clipId}`);

  let at = c.startFrame;
  const pieces = parts.map(([a, b], n) => {
    const piece: VideoClip = { ...c, id: `${c.id.slice(0, 40)}-c${n + 1}`, startFrame: at, mediaStartFrame: a, durationFrames: b - a };
    at += b - a;
    return piece;
  });
  const removed = c.durationFrames - (at - c.startFrame);
  const oldEnd = c.startFrame + c.durationFrames;

  // Where a timeline frame inside the old clip lands after the cut (removed time collapses).
  const mapFrame = (f: number) => {
    if (f < c.startFrame) return f;
    if (f >= oldEnd) return f - removed;
    const src = srcFrom + (f - c.startFrame);
    for (const pc of pieces) {
      if (src < pc.mediaStartFrame) return pc.startFrame; // inside a cut: snap to the next kept part
      if (src < pc.mediaStartFrame + pc.durationFrames) return pc.startFrame + (src - pc.mediaStartFrame);
    }
    return at;
  };

  const taken = new Set(allClips(p).map((x) => x.id));
  for (const pc of pieces) if (taken.has(pc.id) && pc.id !== c.id) throw new Error(`clip id ${pc.id} already exists`);

  for (const other of allClips(p)) if (other !== c) other.startFrame = mapFrame(other.startFrame);
  for (const ch of p.chapters) { ch.startFrame = mapFrame(ch.startFrame); ch.endFrame = Math.max(ch.startFrame + 1, mapFrame(ch.endFrame)); }
  p.tracks.video.splice(i, 1, ...pieces);
  rebuildCaptions(p);
  return removed;
}

/** Move every clip that starts at or after `fromFrame` by `delta` frames (negative = earlier). */
export function ripple(p: ProjectManifest, fromFrame: number, delta: number, except?: string) {
  for (const c of allClips(p)) if (c.id !== except && c.startFrame >= fromFrame) c.startFrame = Math.max(0, c.startFrame + delta);
}
