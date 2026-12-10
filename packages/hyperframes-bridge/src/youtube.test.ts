import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CARTRIDGES, LOOKS, artStyle, isGraphic } from "@editor/cartridges";
import { check, snapshotShot, writeProject } from "./index.ts";

const ids = Object.keys(CARTRIDGES).filter(isGraphic);
const D = 120;
// Set KEEP_STILLS=<dir> (and SIZE=1080x1920) to keep stills for a visual review.
const [width, height] = (process.env.SIZE ?? "1920x1080").split("x").map(Number);

for (const [look, theme] of [["glass", "creator-glass"], ["documentary", "dark-documentary"], ["solid", "flat-minimal"]] as const) {
  test(`YouTube graphics pass the check in the ${look} look, over footage that punches in`, { timeout: 600_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), "yt-"));
    const cam = join(dir, "cam.jpg");
    if (process.env.CAM) execFileSync("cp", [process.env.CAM, cam]);
    else execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=0x6b7280:size=1280x720", "-frames:v", "1", cam]);
    const p = await writeProject({
      id: "yt", version: 0,
      config: { fps: 30, width, height, blueprint: "documentary", stylePackId: "a", soundPaletteId: "none", graphics: { look, motion: artStyle(theme)!.graphics?.motion ?? "pop", speed: 1 } },
      stylePacks: [{ id: "a", tokens: artStyle(theme)!.tokens }],
      assets: { cam: { id: "cam", kind: "image", path: cam } },
      tracks: {
        video: ids.map((_, i) => ({ id: `cam-${i}`, assetId: "cam", startFrame: i * D, durationFrames: D, ...(i % 2 ? { zoom: { scale: 1.3, move: i % 4 === 1 ? "slow" : "hold" } } : {}) })),
        animation: ids.map((id, i) => ({
          id: `s-${id}`, mode: "cartridge", cartridgeId: id, startFrame: i * D, durationFrames: D,
          props: id === "yt-media" ? { assetId: "cam", frame: look === "glass" ? "browser" : "full", grade: look === "documentary" ? "tint" : "none", caption: "Proof on screen" }
            : id === "yt-list" && look === "glass" ? { items2: [{ text: "Costs add up <fast>", mark: "cross" }], title2: "What didn't" }
            : id === "yt-quote" && look === "documentary" ? { source: "Example Report", side: "bottom" } : {},
        })),
      },
    }, join(dir, "hf"));
    const html = readFileSync(join(dir, "hf", "index.html"), "utf8");
    assert.match(html, /id="cam-3_zoom"[^>]*transform:scale\(1\.3\)/);
    assert.match(html, /tl\.fromTo\("#cam-1_zoom"/);
    const c = await check(join(dir, "hf"));
    assert.deepEqual(c.findings.filter((f) => f.severity === "error").map((f) => `${f.code} ${f.selector} ${f.message}`), []);
    if (process.env.KEEP_STILLS) for (const s of p.tracks.animation) {
      const out = join(process.env.KEEP_STILLS, look, s.id);
      mkdirSync(out, { recursive: true });
      await snapshotShot(join(dir, "hf"), p, s.id, out);
    }
  });
}

test("the same graphic draws differently per look and animation, and one shot can differ from the project", () => {
  const ctx = { shotId: "s", width: 1920, height: 1080, fps: 30, durationSec: 4, assetSrc: () => "" };
  const draw = (props: object, graphics?: object) => CARTRIDGES["yt-label"].render(CARTRIDGES["yt-label"].props.parse(props), { ...ctx, graphics });
  assert.equal(new Set(LOOKS.map((look) => draw({}, { look }))).size, LOOKS.length);
  assert.match(draw({}, { motion: "pop" }), /back\.out/);
  assert.equal(draw({ motion: "slide" }, { motion: "pop" }), draw({}, { motion: "slide" }));
  assert.ok(!draw({ text: "<script>x</script>" }).includes("<script>x"));
});
