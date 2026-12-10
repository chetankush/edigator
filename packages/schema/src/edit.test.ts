import { test } from "node:test";
import assert from "node:assert/strict";
import { ProjectManifest, applyRoughCut, projectEndFrame } from "./index.ts";

const base = () => ProjectManifest.parse({
  id: "p", version: 0,
  config: { fps: 30, width: 1920, height: 1080, blueprint: "documentary", stylePackId: "s", soundPaletteId: "none" },
  assets: {
    cam: {
      id: "cam", kind: "video", path: "/x.mp4", durationSec: 10,
      transcript: [{ text: "Hello", start: 1, end: 1.5 }, { text: "um", start: 3.5, end: 3.8 }, { text: "world", start: 6, end: 6.5 }],
    },
    song: { id: "song", kind: "audio", path: "/m.mp3" },
  },
  tracks: {
    video: [{ id: "cam-1", assetId: "cam", startFrame: 0, durationFrames: 300 }],
    animation: [{ id: "title", mode: "cartridge", cartridgeId: "title-card", startFrame: 180, durationFrames: 60 }],
    audio: [{ id: "music", assetId: "song", startFrame: 300, durationFrames: 90, role: "music" }],
  },
});

test("a rough cut splits the clip, closes the gap and moves everything after it", () => {
  const p = base();
  const removed = applyRoughCut(p, "cam-1", [[0, 3], [5, 10]]);
  assert.equal(removed, 60);
  assert.deepEqual(p.tracks.video.map((c) => [c.id, c.startFrame, c.mediaStartFrame, c.durationFrames]), [
    ["cam-1-c1", 0, 0, 90],
    ["cam-1-c2", 90, 150, 150],
  ]);
  assert.equal(p.tracks.animation[0].startFrame, 120, "overlay at 6 s moves to 4 s with its footage");
  assert.equal(p.tracks.audio[0].startFrame, 240, "clips after the cut move 2 s earlier");
  assert.equal(projectEndFrame(p), 330);
  // "um" was inside the cut and is gone; "world" (6 s in the source) now plays at 4 s
  assert.deepEqual(p.tracks.captions.words.map((w) => [w.text, w.startFrame]), [["Hello", 30], ["world", 120]]);
});

test("a cut that keeps nothing is refused and changes nothing", () => {
  const p = base();
  assert.throws(() => applyRoughCut(p, "cam-1", [[20, 30]]), /remove all/);
  assert.equal(p.tracks.video[0].id, "cam-1");
});

test("a cut through a word's stretched times keeps its caption, once", () => {
  const p = base();
  p.assets.cam.transcript = [{ text: "We", start: 2, end: 3.2 }, { text: "go", start: 3.2, end: 3.5 }];
  applyRoughCut(p, "cam-1", [[0, 2.2], [3, 10]]); // the silence 2.2 to 3 sits inside "We"
  assert.deepEqual(p.tracks.captions.words.map((w) => w.text), ["We", "go"]);
});
