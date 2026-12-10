import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CAPTION_STYLE_IDS } from "@editor/schema";
import { CAPTION_STYLES, captionsScene, hookCardScene } from "./captions.ts";
import { pathAt, writeProject } from "./index.ts";

const words = (text: string) => text.split(" ").map((t, i) => ({ text: t, startFrame: i * 10, endFrame: i * 10 + 8 }));
const tall = { fps: 30, width: 1080, height: 1920 };
const track = (style: (typeof CAPTION_STYLE_IDS)[number], text: string, emoji = false) => ({ enabled: true, style, emoji, wordsPerLine: CAPTION_STYLES[style].words, words: words(text) });

test("every caption style has a preset, and text is never tiny however long the word", () => {
  for (const style of CAPTION_STYLE_IDS) {
    const html = captionsScene(track(style, "Supercalifragilisticexpialidocious internationalization money is the 40% answer"), tall);
    const sizes = [...html.matchAll(/font-size:(\d+)px/g)].map((m) => Number(m[1]));
    assert.ok(sizes.length > 0 && sizes.every((s) => s >= 36 && s <= CAPTION_STYLES[style].size), `${style}: ${sizes}`);
    assert.match(html, /overflow-wrap: anywhere/); // a word that still can't fit wraps rather than being cut off
  }
});

test("on a tall frame captions stay out of the Shorts buttons; emoji only when asked", () => {
  const html = captionsScene(track("bold", "Save your money now"), tall);
  assert.match(html, /left: 9%; right: 15%; bottom: 27%/);
  assert.match(html, /SAVE/); // bold is all capitals
  assert.doesNotMatch(html, /💰/);
  assert.match(captionsScene(track("bold", "Save your money now", true), tall), /MONEY 💰/);
  assert.match(captionsScene(track("bold", "Save your money now"), { ...tall, seam: true }), /bottom: 46%/);
  assert.match(captionsScene(track("clean", "it costs 40% more"), tall), /color:var\(--color-accent, #ffd400\)">40%/); // keywords stand out
});

test("the hook card is a valid scene for the first seconds", () => {
  const html = hookCardScene("hook", "Why do 9 out of 10 people <never> pay?", { width: 1080, height: 1920, durationSec: 1.5 });
  assert.match(html, /data-composition-id="hook"/);
  assert.match(html, /__timelines\["hook"\]/);
  assert.match(html, /&lt;never&gt;/);
});

test("a crop path becomes glides on the film's timeline, only inside the clip", async () => {
  assert.equal(pathAt([[10, 0.2], [20, 0.6]], 15), 0.4);
  assert.equal(pathAt([[10, 0.2], [20, 0.6]], 5), 0.2);
  assert.equal(pathAt([[10, 0.2], [20, 0.6]], 25), 0.6);
  const dir = mkdtempSync(join(tmpdir(), "edigator-crop-"));
  const video = join(dir, "talk.mp4");
  writeFileSync(video, "not really a video");
  await writeProject({
    id: "crop", version: 0, config: { fps: 30, width: 1080, height: 1920, blueprint: "short", stylePackId: "a", soundPaletteId: "none" },
    assets: { talk: { id: "talk", kind: "video", path: video, width: 1920, height: 1080 } },
    // source 100 s to 110 s: holds at 0.3, glides to 0.7 between 104 and 105, holds; the glide at 200 s is outside
    tracks: { video: [{ id: "c1", assetId: "talk", startFrame: 0, mediaStartFrame: 3000, durationFrames: 300, crop: { x: 0.3, path: [[90, 0.3], [104, 0.3], [105, 0.7], [200, 0.7], [201, 0.1]] } }] },
  }, dir);
  const index = readFileSync(join(dir, "index.html"), "utf8");
  assert.match(index, /object-position:30% 50%/);
  const glides = [...index.matchAll(/objectPosition: "([\d.]+)% 50%" }, \{ objectPosition: "([\d.]+)% 50%", duration: ([\d.]+), [^)]*\}, ([\d.]+)\)/g)];
  assert.deepEqual(glides.map((g) => g.slice(1).map(Number)), [[30, 70, 1, 4]]);
});
