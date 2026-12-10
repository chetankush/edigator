// Text-based editing: cut a recording by its words. The timeline is the only state: a word is cut when the
// clip's pieces skip it, so undo, redo and every other edit stay in step with no extra bookkeeping.
import { FILLERS } from "@editor/ingest";
import { applyRoughCut, type ProjectManifest, type Transcript } from "@editor/schema";
import { retakeRanges } from "./agents.ts";

type Range = [number, number];
type Clip = { id: string; assetId: string; startFrame: number; durationFrames: number; mediaStartFrame: number; sourceWindow?: [number, number] };

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}']/gu, "");
const notFound = (m: string) => Object.assign(new Error(m), { status: 404 });

// ---- ranges (seconds, sorted, not overlapping) ------------------------------------------------------

export function merge(r: Range[]): Range[] {
  const out: Range[] = [];
  for (const [a, b] of [...r].filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + 1e-6) last[1] = Math.max(last[1], b); else out.push([a, b]);
  }
  return out;
}
export function subtract(keep: Range[], cuts: Range[]): Range[] {
  const cs = merge(cuts), out: Range[] = [];
  for (const [a, b] of keep) {
    let x = a;
    for (const [c, d] of cs) {
      if (d <= x || c >= b) continue;
      if (c > x) out.push([x, c]);
      x = Math.max(x, d);
    }
    if (x < b) out.push([x, b]);
  }
  return out;
}
const intersect = (r: Range[], [a, b]: Range) => r.map(([x, y]) => [Math.max(a, x), Math.min(b, y)] as Range).filter(([x, y]) => y > x);
/** The first range that ends after t (binary search). */
const after = (r: Range[], t: number) => {
  let lo = 0, hi = r.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (r[m][1] <= t) lo = m + 1; else hi = m; }
  return lo;
};
const inside = (r: Range[], t: number) => { const n = after(r, t); return n < r.length && r[n][0] <= t; };
const total = (r: Range[]) => r.reduce((n, [a, b]) => n + b - a, 0);

// ---- the recording a clip shows -----------------------------------------------------------------------

/** A clip and its back-to-back neighbours from the same recording (the pieces earlier cuts left): edited as one. */
export function speechGroup(p: ProjectManifest, clipId: string) {
  const track = (["video", "audio"] as const).find((k) => p.tracks[k].some((c) => c.id === clipId));
  if (!track) throw notFound(`no video or audio clip ${clipId}`);
  const list = p.tracks[track] as Clip[];
  const c = list.find((x) => x.id === clipId)!;
  const t = p.assets[c.assetId]?.transcript;
  if (!t?.length) throw new Error(`${c.assetId} has no transcript yet: wait for it to finish importing, or import one`);
  const end = (x: Clip) => x.startFrame + x.durationFrames, srcEnd = (x: Clip) => x.mediaStartFrame + x.durationFrames;
  const clips = [c];
  for (let x; (x = list.find((y) => y.assetId === c.assetId && end(y) === clips[0].startFrame && srcEnd(y) <= clips[0].mediaStartFrame));) clips.unshift(x);
  for (let x; (x = list.find((y) => y.assetId === c.assetId && y.startFrame === end(clips[clips.length - 1]) && y.mediaStartFrame >= srcEnd(clips[clips.length - 1])));) clips.push(x);
  const fps = p.config.fps;
  const keep = merge(clips.map((x) => [x.mediaStartFrame / fps, srcEnd(x) / fps]));
  // the span the clip had before any text edit, so words cut at its very start or end can come back
  const from = Math.min(...clips.map((x) => x.sourceWindow?.[0] ?? x.mediaStartFrame)) / fps;
  const to = Math.max(...clips.map((x) => x.sourceWindow?.[1] ?? srcEnd(x))) / fps;
  const words: number[] = []; // transcript indexes inside the clips' source window
  t.forEach((w, i) => { if (w.end > from && w.start < to) words.push(i); });
  const silences = p.assets[c.assetId].silences ?? [];
  return { track, clips, ids: clips.map((x) => x.id), t, from, to, keep, words, fps, silences };
}
type Group = ReturnType<typeof speechGroup>;

// A stretched word can hang over a cut: it counts as kept while its middle is.
const kept = (keep: Range[], w: Transcript[number]) => inside(keep, (w.start + w.end) / 2);
/**
 * A word's slot: from the middle of the pause before it to the middle of the pause after it. Slots tile the recording,
 * so a cut leaves a natural pause and restoring gives back exactly what was cut; the margin also catches speech models' late word starts.
 */
const slot = (g: Group, i: number): Range => {
  const t = g.t, a = i ? (t[i - 1].end + t[i].start) / 2 : g.from, b = i + 1 < t.length ? (t[i].end + t[i + 1].start) / 2 : g.to;
  return [Math.max(g.from, a), Math.min(g.to, b)];
};

/** Where in the film a source second plays now (a cut moment snaps to the next kept piece). */
function frameOf(g: Group, sec: number) {
  const f = Math.round(sec * g.fps);
  for (const c of g.clips) if (f < c.mediaStartFrame + c.durationFrames) return c.startFrame + Math.max(0, f - c.mediaStartFrame);
  const last = g.clips[g.clips.length - 1];
  return last.startFrame + last.durationFrames - 1;
}

/** Filler words among the given (kept) indexes. Aggressive adds "you know", "I mean" and "like", but only set off by a comma or a sentence end, so "I like it" stays. */
export function fillerWords(t: Transcript, idx: number[], aggressive = false): Set<number> {
  const out = new Set<number>(idx.filter((i) => FILLERS.has(norm(t[i].text).replace(/'/g, ""))));
  if (!aggressive) return out;
  for (const phrase of [["you", "know"], ["i", "mean"], ["like"]]) {
    for (let k = 0; k + phrase.length <= idx.length; k++) {
      if (!phrase.every((p, m) => norm(t[idx[k + m]].text) === p)) continue;
      const before = k ? t[idx[k - 1]].text : ".";
      const lastWord = t[idx[k + phrase.length - 1]].text;
      if (/[,.?!;:…-]$/.test(before) || /,$/.test(lastWord)) for (let m = 0; m < phrase.length; m++) out.add(idx[k + m]);
    }
  }
  return out;
}

// ---- reading ------------------------------------------------------------------------------------------

export function transcriptOf(p: ProjectManifest, clipId: string) {
  const g = speechGroup(p, clipId);
  const live = g.words.filter((i) => kept(g.keep, g.t[i]));
  const basic = fillerWords(g.t, g.words), soft = fillerWords(g.t, g.words, true);
  const words = g.words.map((i) => {
    const w = g.t[i];
    return { i, text: w.text, start: w.start, end: w.end, cut: !kept(g.keep, w), frame: frameOf(g, w.start),
      ...(basic.has(i) ? { filler: true } : soft.has(i) ? { maybeFiller: true } : {}) };
  });
  return { clipId: g.ids[0], clipIds: g.ids, track: g.track, assetId: g.clips[0].assetId, fps: g.fps, fromSec: g.from, toSec: g.to,
    keptSec: +total(g.keep).toFixed(2), cutWords: words.length - live.length, words };
}

// ---- editing (each mutates the project; callers save it through mutate) --------------------------------

function apply(p: ProjectManifest, g: Group, keep: Range[]) {
  keep = merge(keep);
  const same = keep.length === g.keep.length && keep.every(([a, b], n) => Math.abs(a - g.keep[n][0]) < 1e-6 && Math.abs(b - g.keep[n][1]) < 1e-6);
  if (same) return { clipId: g.ids[0], removedSec: 0 };
  for (const c of g.clips) c.sourceWindow = [Math.round(g.from * g.fps), Math.round(g.to * g.fps)]; // the new pieces inherit it
  const removed = applyRoughCut(p, g.ids, keep, [g.from, g.to]);
  const first = p.tracks[g.track].find((c) => c.startFrame === g.clips[0].startFrame && c.assetId === g.clips[0].assetId);
  return { clipId: first?.id ?? g.ids[0], removedSec: +(removed / g.fps).toFixed(2) };
}

/** Indexes from inclusive [from, to] ranges, limited to the clip's words. */
const pick = (g: Group, ranges: [number, number][]) => g.words.filter((i) => ranges.some(([a, b]) => i >= a && i <= b));

/** Kept words matching a phrase ("you know"), every time it is said. */
function matches(g: Group, text: string) {
  const want = text.split(/\s+/).map(norm).filter(Boolean);
  const live = g.words.filter((i) => kept(g.keep, g.t[i]));
  const out: number[] = [];
  if (!want.length) return out;
  for (let k = 0; k + want.length <= live.length; k++) {
    if (want.every((x, m) => norm(g.t[live[k + m]].text) === x)) { out.push(...live.slice(k, k + want.length)); k += want.length - 1; }
  }
  return out;
}

export function cutWords(p: ProjectManifest, clipId: string, a: { ranges?: [number, number][]; text?: string }) {
  const g = speechGroup(p, clipId);
  const idx = [...new Set([...pick(g, a.ranges ?? []), ...(a.text ? matches(g, a.text) : [])])].filter((i) => kept(g.keep, g.t[i]));
  if (!idx.length) throw new Error(a.text ? `"${a.text}" isn't said in the kept part of ${clipId}` : "those words are already cut");
  return { words: idx.length, ...apply(p, g, subtract(g.keep, idx.map((i) => slot(g, i)))) };
}

/** Bring words back (no ranges: the whole recording, pauses included). */
export function restoreWords(p: ProjectManifest, clipId: string, a: { ranges?: [number, number][] } = {}) {
  const g = speechGroup(p, clipId);
  const idx = a.ranges ? pick(g, a.ranges).filter((i) => !kept(g.keep, g.t[i])) : g.words.filter((i) => !kept(g.keep, g.t[i]));
  const keep = a.ranges ? [...g.keep, ...idx.map((i) => slot(g, i))] : [[g.from, g.to] as Range];
  return { words: idx.length, ...apply(p, g, keep) };
}

export interface Cleanup { fillers?: boolean; aggressive?: boolean; retakes?: boolean; maxPauseSec?: number }

/** One-click cleanup: filler words, false starts (retakes) and long pauses, in that order. */
export function cleanupSpeech(p: ProjectManifest, clipId: string, o: Cleanup = {}) {
  const g = speechGroup(p, clipId);
  const live = g.words.filter((i) => kept(g.keep, g.t[i]));
  const fill = o.fillers === false ? new Set<number>() : fillerWords(g.t, live, o.aggressive);
  // Retakes: a run of words said again in full right after a pause (agents.retakeRanges); the last take stays.
  // Fillers are left out while comparing, so "today I want, um, today I want to…" still matches.
  const plain = live.filter((i) => !FILLERS.has(norm(g.t[i].text)));
  const takes = o.retakes === false ? [] : retakeRanges(plain.map((i) => g.t[i]));
  const retake = live.filter((i) => takes.some(([a, b]) => g.t[i].start >= a && g.t[i].start < b));
  const gone = new Set([...fill, ...retake]);
  let keep = subtract(g.keep, [...gone].map((i) => slot(g, i)));

  let pauses = 0;
  if (o.maxPauseSec !== undefined) {
    const say = live.filter((i) => !gone.has(i)).map((i) => g.t[i]);
    const mids: Range[] = say.map((w) => [(w.start + w.end) / 2, (w.start + w.end) / 2]);
    // Quiet = gaps between words, plus measured silences that don't cover a word's middle (speech models stretch words into pauses).
    const gaps = subtract([[g.from, g.to]], say.map((w) => [w.start, w.end] as Range));
    const hushed = g.silences.filter(([x, y]) => { const n = after(mids, x); return n >= mids.length || mids[n][0] >= y; });
    const quiet = intersect(merge([...gaps, ...hushed]), [g.from, g.to]).flatMap((r) => intersect(keep, r));
    const talk = subtract(keep, quiet);
    // Walk the edit in order: quiet pieces with no speech between them play as one pause.
    const parts = [...quiet.map((r) => ({ r, q: true })), ...talk.map((r) => ({ r, q: false }))].sort((x, y) => x.r[0] - y.r[0]);
    const cuts: Range[] = [];
    const flush = (run: Range[]) => {
      const len = total(run), half = o.maxPauseSec! / 2;
      if (len <= o.maxPauseSec! + 0.02) return;
      pauses++;
      let at = 0; // keep `half` at each end of the pause, cut its middle
      for (const [a, b] of run) {
        const x = Math.max(at, half), y = Math.min(at + b - a, len - half);
        if (y > x) cuts.push([a + x - at, a + y - at]);
        at += b - a;
      }
    };
    let run: Range[] = [];
    for (const s of parts) if (s.q) run.push(s.r); else { flush(run); run = []; }
    flush(run);
    keep = subtract(keep, cuts);
  }
  const before = total(g.keep);
  const r = apply(p, g, keep);
  return { ...r, fillers: fill.size, retakes: takes.length, retakeWords: retake.length, pauses, wordsCut: gone.size,
    beforeSec: +before.toFixed(2), afterSec: +(before - r.removedSec).toFixed(2) };
}
