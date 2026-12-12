import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProjectManifest } from "@editor/schema";
import { measureLufs } from "@editor/sound-engine";
import { chunkBounds, exportFilm } from "./export.ts";

const cfg = { fps: 30, width: 640, height: 360, blueprint: "documentary", stylePackId: "s", soundPaletteId: "subtle" };

test("chunks follow clip boundaries, merge short pieces and split long ones", () => {
  const p = ProjectManifest.parse({
    id: "c", version: 0, config: cfg,
    assets: { a: { id: "a", kind: "video", path: "/a.mp4" } },
    tracks: {
      video: [{ id: "v1", assetId: "a", startFrame: 0, durationFrames: 900 }], // 30 s
      animation: [
        { id: "t1", mode: "cartridge", cartridgeId: "title-card", startFrame: 90, durationFrames: 15 }, // 0.5 s: too short alone
        { id: "t2", mode: "cartridge", cartridgeId: "title-card", startFrame: 300, durationFrames: 90 },
      ],
    },
  });
  const b = chunkBounds(p);
  assert.equal(b[0][0], 0);
  assert.equal(b[b.length - 1][1], 900);
  for (let i = 1; i < b.length; i++) assert.equal(b[i][0], b[i - 1][1], "chunks are contiguous");
  for (const [x, y] of b) assert.ok(y - x >= 60 && y - x <= 300, `chunk ${x}-${y} is 2–10 s`);
  assert.ok(b.some(([x]) => x === 300), "a shot boundary stays a chunk boundary");
});

test("a chunk's index keeps only the clips on screen in it", async () => {
  const { trimIndex, writeProject } = await import("./index.ts");
  const { readFileSync } = await import("node:fs");
  const shots = Array.from({ length: 50 }, (_, i) => ({ id: `s${i}`, mode: "cartridge", cartridgeId: "title-card", props: { title: `T${i}` }, startFrame: i * 90, durationFrames: 90 }));
  const p = ProjectManifest.parse({ id: "t", version: 0, config: cfg, assets: {}, tracks: { animation: shots } });
  const dir = mkdtempSync(join(tmpdir(), "trim-"));
  await writeProject(p, dir);
  const html = readFileSync(join(dir, "index.html"), "utf8");
  const kept = trimIndex(html, 30, 36); // seconds 30 to 36: shots 10 and 11 (and the edges)
  assert.deepEqual([...kept.matchAll(/data-composition-src="compositions\/(s\d+)\.html"/g)].map((m) => m[1]), ["s9", "s10", "s11", "s12"]);
  assert.match(kept, /data-composition-id="main"/);
  assert.match(kept, /window\.__timelines\["main"\]/);
});

test("export: exact frames, sound at -14 LUFS, and only edited chunks re-render", { timeout: 600_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "export-"));
  const cam = join(dir, "cam.mp4");
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=30:duration=3", "-f", "lavfi", "-i", "sine=f=800:d=3",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", cam]);
  const bed = join(dir, "bed.wav");
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=f=220:d=6", bed]);
  const p = ProjectManifest.parse({
    id: "e", version: 0, config: cfg,
    stylePacks: [{ id: "s", tokens: { "color-bg": "#101014", "color-fg": "#ffffff", "color-accent": "#ff5533" } }],
    assets: { cam: { id: "cam", kind: "video", path: cam }, bed: { id: "bed", kind: "audio", path: bed } },
    tracks: {
      video: [{ id: "cam-1", assetId: "cam", startFrame: 0, durationFrames: 90 }],
      animation: [
        { id: "name", mode: "cartridge", cartridgeId: "lower-third", props: { name: "Ada" }, startFrame: 15, durationFrames: 70 },
        { id: "title", mode: "cartridge", cartridgeId: "title-card", props: { title: "Chapter one" }, startFrame: 90, durationFrames: 90, sfxHooks: [{ event: "onEnter", offsetFrames: 0, sfxTag: "transition" }] },
      ],
      audio: [{ id: "bed-1", assetId: "bed", startFrame: 0, durationFrames: 180, role: "music", volume: 0.5 }],
      captions: { enabled: true, words: [{ text: "Hello", startFrame: 10, endFrame: 30 }, { text: "there", startFrame: 32, endFrame: 50 }] },
    },
  });
  const o = { cacheDir: join(dir, "cache") };
  const stages = new Set<string>();
  const first = await exportFilm(p, join(dir, "hf"), join(dir, "out1.mp4"), { ...o, onProgress: (x) => stages.add(x.stage) });
  assert.deepEqual([...stages], ["build", "picture", "sound", "mux", "done"]);
  assert.equal(first.cached, 0);
  assert.ok(first.chunks >= 2);

  const frames = parseInt(execFileSync("ffprobe", ["-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", first.file]).toString());
  assert.equal(frames, 180, "every frame exactly once across chunk joins");
  const streams = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", first.file]).toString().trim().split("\n");
  assert.deepEqual(streams.sort(), ["audio", "video"]);
  const lufs = await measureLufs(first.file);
  assert.ok(Math.abs(lufs + 14) < 1.5, `loudness ${lufs}`);

  const again = await exportFilm(p, join(dir, "hf"), join(dir, "out2.mp4"), o);
  assert.equal(again.rendered, 0, "nothing changed: every chunk from the cache");

  p.tracks.animation[1].props = { title: "Chapter two" };
  const edited = await exportFilm(p, join(dir, "hf"), join(dir, "out3.mp4"), o);
  assert.ok(edited.rendered >= 1 && edited.rendered < edited.chunks, `re-rendered ${edited.rendered} of ${edited.chunks}`);
});
