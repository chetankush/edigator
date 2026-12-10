import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, snapshotShot, writeProject } from "./index.ts";

// Set KEEP_STILLS=<dir> to keep the stills for a visual review.
const out = process.env.KEEP_STILLS ?? mkdtempSync(join(tmpdir(), "cart-"));

const shots: [string, object][] = [
  ["title-card", { title: "The Printing Press", subtitle: "Mainz, 1440" }],
  ["lower-third", { name: "Ada Lovelace", role: "Historian" }],
  ["smart-screen", { assetId: "screen", zooms: [{ at: 0.6, duration: 1.4, x: 0.25, y: 0.3, scale: 2 }] }],
  ["vox-highlight", { headline: "A machine that spread ideas", text: "Within fifty years, presses in over two hundred cities had printed twenty million books across Europe.", highlights: ["two hundred cities", "twenty million books"], source: "The Economist" }],
  ["vox-chart", { title: "Books printed (millions)", bars: [{ label: "1450s", value: 0.1 }, { label: "1500s", value: 20 }, { label: "1550s", value: 150 }], decimals: 1 }],
  ["vox-timeline", { title: "Key dates", events: [{ year: "1440", label: "Gutenberg's press" }, { year: "1455", label: "The Bible" }, { year: "1517", label: "95 Theses spread" }] }],
  ["stickman-2d", { poses: [{ at: 0, pose: "stand" }, { at: 0.8, pose: "wave" }, { at: 2, pose: "think" }], expressions: [{ at: 0, expression: "happy" }, { at: 2, expression: "surprised" }], walks: [{ at: 0.2, duration: 0.6, toX: 0.4 }], bubbles: [{ at: 1, duration: 1.5, text: "What if books were cheap?" }] }],
  ["ui-words", { text: "What if it took one click?", glow: ["one", "click"] }],
  ["ui-glow", { prompt: "Edit my video", headline: "Drop it in. Get it edited." }],
  ["ui-device", { assetId: "shot", device: "window", badges: ["Pauses cut", "Captions", "Zooms"], headline: "See it all" }],
  ["ui-bubbles", { center: "Edigator" }],
  ["ui-blocks", {}],
  ["stickman-3d", { poses: [{ at: 0, pose: "stand" }, { at: 1, pose: "cheer" }], orbitDegrees: 30 }],
];

test("every cartridge passes the HyperFrames check, with captions on", { timeout: 600_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "cart-proj-"));
  const screen = join(dir, "screen.mp4");
  const shot = join(dir, "shot.png");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=1600x1000", "-frames:v", "1", shot]);
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=4", "-pix_fmt", "yuv420p", screen]);
  const D = 90; // 3 s each
  const p = await writeProject({
    id: "carts", version: 0,
    config: { fps: 30, width: 1280, height: 720, blueprint: "documentary", stylePackId: "noir", soundPaletteId: "none" },
    stylePacks: [{ id: "noir", tokens: { "color-bg": "#0f0f12", "color-fg": "#f5f5f0", "color-accent": "#e8b04b", "color-surface": "#23232b", "font-body": "Inter" } }],
    assets: { screen: { id: "screen", kind: "video", path: screen }, shot: { id: "shot", kind: "image", path: shot } },
    tracks: {
      animation: shots.map(([id, props], i) => ({ id: `s${i}-${id}`, mode: "cartridge", cartridgeId: id, props, startFrame: i * D, durationFrames: D })),
      captions: {
        enabled: true, style: "karaoke", wordsPerLine: 4,
        words: ["Gutenberg", "changed", "how", "ideas", "spread", "across", "Europe"].map((t, i) => ({ text: t, startFrame: 15 + i * 12, endFrame: 25 + i * 12 })),
      },
    },
  }, join(dir, "hf"));

  const c = await check(join(dir, "hf"));
  const errors = c.findings.filter((f: any) => f.severity === "error");
  assert.equal(errors.length, 0, JSON.stringify(errors, null, 2));
  if (!c.ok) console.log("check warnings:", JSON.stringify(c.findings, null, 2));
  assert.equal(c.ok, true);

  for (const shot of p.tracks.animation) {
    mkdirSync(join(out, shot.id), { recursive: true });
    const frames = await snapshotShot(join(dir, "hf"), p, shot.id, join(out, shot.id));
    assert.equal(frames.length, 4, shot.id);
  }
});
