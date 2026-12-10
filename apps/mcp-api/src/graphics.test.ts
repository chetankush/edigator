import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const home = await mkdtemp(join(tmpdir(), "edigator-gfx-"));
process.env.EDIGATOR_HOME = home;
const ops = await import("./ops.ts");
const { GRAPHICS_FONTS } = await import("@editor/cartridges");
// @ts-ignore plain browser module
const { parseCommand } = await import("../../web/public/graphics-chat.js");
test.after(() => rm(home, { recursive: true, force: true }));

test("a YouTube theme sets the graphics; set_graphics changes them all and clears single-shot overrides", async () => {
  const id = "gfx";
  let p = await ops.createProject({ projectId: id, videoType: "youtube", artStyle: "creator-glass" }, "test");
  assert.deepEqual(p.config.graphics, { look: "glass", motion: "blur", speed: 1 });
  await ops.insertCartridge(id, { shotId: "q", cartridgeId: "yt-quote", startFrame: 0, durationFrames: 90, props: { text: "Hello", motion: "pop" } });
  p = await ops.setGraphics(id, { motion: "slide", accent: "#ff5500", font: "Poppins" });
  assert.equal(p.config.graphics!.motion, "slide");
  assert.equal(p.config.graphics!.look, "glass");
  assert.equal(p.tracks.animation[0].props!.motion, "project");
  assert.deepEqual([p.stylePacks[0].tokens["color-accent"], p.stylePacks[0].tokens["font-body"]], ["#ff5500", "Poppins"]);
  await assert.rejects(ops.setGraphics(id, { look: "nope" } as any));
  await assert.rejects(ops.setGraphics(id, { accent: "red;}" }));
  p = await ops.setStyle(id, { artStyle: "dark-documentary" });
  assert.equal(p.config.graphics!.look, "documentary");
  assert.deepEqual(ops.restylePending(p), [], "graphics restyle themselves");
  await assert.rejects(ops.updateClip(id, "q", { zoom: { scale: 1.3 } }), /not footage/);
  assert.equal((await ops.undo(id)).config.graphics!.look, "glass");
});

test("chat commands become editor requests", () => {
  const project = {
    config: { fps: 30, graphics: { look: "glass", motion: "blur", speed: 1 } },
    tracks: { captions: { words: [] }, audio: [], video: [{ id: "cam", startFrame: 0, durationFrames: 300 }], animation: [{ id: "q", cartridgeId: "yt-quote", startFrame: 30, durationFrames: 90, props: { text: "Old words" } }] },
  };
  const say = (text: string, selected: string | null = null) => parseCommand(text, { project, selected, frame: 60, fonts: GRAPHICS_FONTS, uniqueId: (b: string) => `${b}-1` });
  const req = (text: string, selected?: string) => say(text, selected)?.requests[0];
  assert.deepEqual(req("Make the animations pop, and faster").body, { motion: "pop", speed: 1.3 });
  assert.deepEqual(req("use frosted glass cards with a red accent").body, { look: "glass", accent: "#d5232b" });
  assert.deepEqual(req("change the background to #101820").body, { background: "#101820" });
  assert.deepEqual(req("use the Playfair Display font").body, { font: "Playfair Display" });
  assert.deepEqual(req("Use the documentary theme"), { method: "POST", path: "/style", body: { artStyle: "dark-documentary" } });
  assert.deepEqual(req("make this slide in", "q"), { method: "PATCH", path: "/clips/q", body: { props: { motion: "slide" } } });
  assert.deepEqual(req("zoom in slowly"), { method: "PATCH", path: "/clips/cam", body: { zoom: { scale: 1.3, move: "slow" } } });
  assert.equal(req("add a quote: Make it red and fast").body.props.text, "Make it red and fast", "the words are content, not commands");
  assert.deepEqual(req("add a list: One, Two").body.props.items, [{ text: "One" }, { text: "Two" }]);
  const n = req("change this to a number: $250,000 saved", "q").body;
  assert.deepEqual([n.shotId, n.cartridgeId, n.props.prefix, n.props.value, n.props.label], ["q", "yt-number", "$", 250000, "saved"]);
  assert.deepEqual(req("turn this into a label", "q").body.props.text, "Old words");
  assert.equal(say("turn this into a label").requests.length, 0, "nothing selected: asks");
  assert.deepEqual(req("captions off").body, { enabled: false });
  assert.equal(say("write me a poem"), null);
});
