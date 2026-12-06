import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, render, sceneProblems, snapshotShot, writeProject } from "./index.ts";

const scene = (id: string) => `<template>
<style>#root{position:absolute;inset:0;} #${id}-bg{position:absolute;left:0;top:0;width:100%;height:50%;background:var(--color-accent);}
#${id}-t{position:absolute;left:0;right:0;top:60%;text-align:center;color:#fff;font:700 56px Inter;}</style>
<div id="root" data-composition-id="${id}" data-width="640" data-height="360">
  <div id="${id}-bg" class="clip" data-start="0" data-duration="2"></div>
  <h1 id="${id}-t" class="clip" data-start="0" data-duration="2"><span id="${id}-w">Shot one</span></h1>
</div>
<script>
const tl = gsap.timeline({ paused: true });
tl.fromTo("#${id}-w", { opacity: 0 }, { opacity: 1, duration: 0.5 }, 0.1);
window.__timelines["${id}"] = tl;
</script>
</template>`;

const project = (videoPath: string) => ({
  id: "demo",
  version: 0,
  config: { fps: 30, width: 640, height: 360, blueprint: "short", stylePackId: "base", soundPaletteId: "none" },
  stylePacks: [{ id: "base", tokens: { "color-accent": "#ff0000" } }],
  assets: { cam: { id: "cam", kind: "video", path: videoPath } },
  tracks: {
    video: [{ id: "cam-1", assetId: "cam", startFrame: 0, durationFrames: 60, hasAudio: false }],
    animation: [{ id: "shot-1", mode: "hyperframes_html", startFrame: 60, durationFrames: 60, htmlSource: scene("shot-1") }],
  },
});

test("sceneProblems names what the agent must fix", () => {
  const bad = { id: "s", mode: "hyperframes_html", startFrame: 0, durationFrames: 1, sfxHooks: [], htmlSource: "<div></div>" } as const;
  assert.equal(sceneProblems(bad).length, 3);
  assert.deepEqual(sceneProblems({ ...bad, id: "shot-1", htmlSource: scene("shot-1") }), []);
});

test("writeProject rejects bad input before touching Chrome", async () => {
  const dir = mkdtempSync(join(tmpdir(), "edigator-"));
  const p: any = project("/nope.mp4");
  p.tracks.animation[0].id = "cam-1"; // clashes with the video clip id
  await assert.rejects(writeProject(p, dir), /unique/);
  p.tracks.animation[0].id = "shot-1";
  p.stylePacks[0].tokens["color-accent"] = "red} body{display:none";
  await assert.rejects(writeProject(p, dir), /token values/);
});

test("project.json → check → stills → MP4, with the style pack applied", { timeout: 240_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "edigator-"));
  const cam = join(dir, "cam-src.mp4");
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=30:duration=2", "-pix_fmt", "yuv420p", cam]);

  const p = await writeProject(project(cam), join(dir, "hf"));
  assert.match(p.tracks.animation[0].contentHash!, /^[0-9a-f]{64}$/);

  const c = await check(join(dir, "hf"));
  assert.equal(c.ok, true, JSON.stringify(c.findings, null, 2));

  const stills = await snapshotShot(join(dir, "hf"), p, "shot-1", join(dir, "stills"));
  assert.equal(stills.length, 4);
  stills.forEach((s) => assert.ok(existsSync(s), s));

  const out = await render(join(dir, "hf"), join(dir, "out.mp4"));
  const dur = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out]).toString();
  assert.ok(Math.abs(parseFloat(dur) - 4) < 0.1, `duration ${dur}`);

  // One pixel from the top half of the shot at t=3s must be the style pack's red.
  const px = execFileSync("ffmpeg", ["-v", "error", "-ss", "3", "-i", out, "-frames:v", "1", "-vf", "crop=2:2:320:90", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  assert.ok(px[0] > 200 && px[1] < 60 && px[2] < 60, `pixel ${[...px]}`);
});
