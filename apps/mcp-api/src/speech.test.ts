import assert from "node:assert/strict";
import { test } from "node:test";
import { ProjectManifest, projectEndFrame } from "@editor/schema";
import { cleanupSpeech, cutWords, fillerWords, restoreWords, transcriptOf } from "./speech.ts";

/** "a b | c": words 0.3 s long with 0.05 s between them; each | is a second of silence. */
function say(text: string, at = 0) {
  const out: { text: string; start: number; end: number }[] = [];
  for (const w of text.split(" ")) { if (w === "|") at += 1; else { out.push({ text: w, start: at, end: at + 0.3 }); at += 0.35; } }
  return out;
}
function project(text: string) {
  const t = say(text);
  const dur = Math.ceil(t[t.length - 1].end + 1);
  return ProjectManifest.parse({
    id: "p", version: 0,
    config: { fps: 30, width: 1920, height: 1080, blueprint: "documentary", stylePackId: "s", soundPaletteId: "none" },
    assets: { cam: { id: "cam", kind: "video", path: "/x.mp4", durationSec: dur, transcript: t }, song: { id: "song", kind: "audio", path: "/m.mp3" } },
    tracks: {
      video: [{ id: "cam-1", assetId: "cam", startFrame: 0, durationFrames: dur * 30, mediaStartFrame: 0 }],
      animation: [{ id: "end-card", mode: "cartridge", cartridgeId: "title-card", props: {}, startFrame: dur * 30, durationFrames: 60 }],
      audio: [{ id: "music", assetId: "song", startFrame: dur * 30, durationFrames: 60 }],
    },
  });
}
const said = (p: ProjectManifest) => transcriptOf(p, p.tracks.video[0].id).words.filter((w) => !w.cut).map((w) => w.text).join(" ");

test("cutting words removes their time and pulls later clips in; restoring puts them back", () => {
  const p = project("hello there my old friend");
  const end = projectEndFrame(p);
  const r = cutWords(p, "cam-1", { ranges: [[1, 2]] });
  assert.equal(r.words, 2);
  assert.equal(said(p), "hello old friend");
  assert.ok(Math.abs(r.removedSec - 0.7) < 0.05, `removed ${r.removedSec}`);
  assert.equal(p.tracks.video.length, 2);
  const shift = Math.round(r.removedSec * 30);
  assert.equal(p.tracks.animation[0].startFrame, 3 * 30 - shift, "the clip after the footage moves up with it");
  assert.equal(p.tracks.audio[0].startFrame, 3 * 30 - shift);
  assert.equal(projectEndFrame(p), end - shift);
  // "old" plays right after "hello" now
  const t = transcriptOf(p, "cam-1-c2");
  assert.equal(t.clipIds.length, 2, "pieces of one recording read as one transcript");
  assert.ok(Math.abs(t.words[3].frame - 0.35 * 30) <= 1, `old plays at frame ${t.words[3].frame}`);

  // cut by text, then restore one word and then everything
  cutWords(p, r.clipId, { text: "friend" });
  assert.equal(said(p), "hello old");
  restoreWords(p, p.tracks.video[0].id, { ranges: [[2, 2]] });
  assert.equal(said(p), "hello my old");
  restoreWords(p, p.tracks.video[0].id);
  assert.equal(said(p), "hello there my old friend");
  assert.equal(p.tracks.video.length, 1);
  assert.equal(projectEndFrame(p), end, "everything is back where it was");
  assert.equal(p.tracks.audio[0].startFrame, 3 * 30);
});

test("text cuts refuse nonsense", () => {
  const p = project("hello there");
  assert.throws(() => cutWords(p, "cam-1", { text: "goodbye" }), /isn't said/);
  assert.throws(() => cutWords(p, "nope", { ranges: [[0, 0]] }), /no video or audio clip/);
  cutWords(p, "cam-1", { ranges: [[0, 0]] });
  assert.throws(() => cutWords(p, p.tracks.video[0].id, { ranges: [[0, 0]] }), /already cut/);
});

test("fillers: um and uh always, 'you know' / 'like' only when aggressive and set off by commas", () => {
  const t = say("um I like pizza, you know, it is, like, uh great");
  const all = t.map((_, i) => i);
  const words = (s: Set<number>) => [...s].sort((a, b) => a - b).map((i) => t[i].text).join(" ");
  assert.equal(words(fillerWords(t, all)), "um uh");
  assert.equal(words(fillerWords(t, all, true)), "um you know, like, uh");
});

test("cleanup cuts fillers, keeps the last take and shortens long pauses", () => {
  const p = project("so um today I want to | today I want to show you this | | | great uh thing");
  const before = projectEndFrame(p);
  const r = cleanupSpeech(p, "cam-1", { fillers: true, retakes: true, maxPauseSec: 0.5 });
  assert.equal(said(p), "so today I want to show you this great thing");
  assert.equal(r.fillers, 2);
  assert.equal(r.retakes, 1);
  assert.equal(r.pauses, 3, "the pause left by the false start, the three-second pause and the quiet end");
  assert.ok(r.removedSec > 4.5, `removed ${r.removedSec}`);
  assert.equal(projectEndFrame(p), before - Math.round(r.removedSec * 30));
  // nothing left to do: a second run changes nothing
  assert.equal(cleanupSpeech(p, p.tracks.video[0].id, { maxPauseSec: 0.5 }).removedSec, 0);
  // the longest silence left is about maxPauseSec
  const kept = transcriptOf(p, p.tracks.video[0].id).words.filter((w) => !w.cut);
  for (let i = 1; i < kept.length; i++) assert.ok((kept[i].frame - kept[i - 1].frame) / 30 < 0.35 + 0.5 + 0.05, `gap before ${kept[i].text}`);
  restoreWords(p, p.tracks.video[0].id);
  assert.equal(projectEndFrame(p), before, "restore all undoes the cleanup");
});

test("cleanup leaves deliberate repetition alone", () => {
  const p = project("yes we can | yes we can | yes we can");
  assert.equal(cleanupSpeech(p, "cam-1", { maxPauseSec: 2 }).removedSec, 0);
  assert.equal(said(p), "yes we can yes we can yes we can");
});
