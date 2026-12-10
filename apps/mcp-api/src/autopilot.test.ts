import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const home = await mkdtemp(join(tmpdir(), "edigator-auto-"));
process.env.EDIGATOR_HOME = home;
process.env.EDIGATOR_NO_TRANSCRIBE = "1"; // the test brings its own words
const { designer, findMoments, numberAt, retakeRanges, storyEditor } = await import("./agents.ts");
const auto = await import("./autopilot.ts");
const ops = await import("./ops.ts");
test.after(() => { auto.closePipeline(); return rm(home, { recursive: true, force: true }); });

/** "a b | c": words 0.3 s long with 0.05 s between them; each | is a second of silence. */
function say(text: string, at = 0) {
  const out: { text: string; start: number; end: number }[] = [];
  for (const w of text.split(" ")) { if (w === "|") at += 1; else { out.push({ text: w, start: at, end: at + 0.3 }); at += 0.35; } }
  return out;
}

test("false starts are cut, deliberate repetition is kept", () => {
  assert.equal(retakeRanges(say("today I want to | today I want to show you this")).length, 1);
  assert.equal(retakeRanges(say("we shall fight on the beaches | we shall fight on the landing grounds")).length, 0);
  assert.equal(retakeRanges(say("yes we can | yes we can | yes we can")).length, 0);
});

test("numbers worth showing", () => {
  const n = (t: string, i: number) => numberAt(t.split(" ").map((text) => ({ text })), i);
  assert.deepEqual(n("saved $4,000 every month.", 1), { prefix: "$", value: 4000, suffix: "", decimals: 0, label: "every month" });
  assert.deepEqual(n("about 40 percent of people", 1), { prefix: "", value: 40, suffix: "%", decimals: 0, label: "of people" });
  assert.equal(n("back in 2019 we began", 2), null);
  assert.equal(n("the 3 of us", 1), null);
});

test("a quiet voice is never cut as silence", async () => {
  const t = say("one two three four five six");
  const r = await storyEditor({ transcript: t, silences: [[0, 2]], durationSec: 2.2, pace: "normal" });
  for (const w of t) assert.ok(r.keep.some(([a, b]) => a <= w.start + 0.01 && b >= w.end - 0.01), w.text);
});

test("the AI can't gut the video or invent words, and a broken AI falls back to the rules", async () => {
  const t = say("First line here. | Second line here. | Third line here.");
  const base = { transcript: t, silences: [], durationSec: 8, pace: "normal" as const };
  assert.equal((await storyEditor({ ...base, brain: async () => '{"drop":[1]}' })).aiCuts, 1);
  assert.equal((await storyEditor({ ...base, brain: async () => '{"drop":[0,1]}' })).aiCuts, 0);
  assert.ok((await storyEditor({ ...base, brain: async () => { throw new Error("down"); } })).note);
  const p: any = { config: { fps: 30 }, tracks: { animation: [], captions: { words: say("This is what I really said today. | And then I kept on talking for a while.").map((w) => ({ text: w.text, startFrame: Math.round(w.start * 30), endFrame: Math.round(w.end * 30) })) } } };
  const d = await designer(p, async () => JSON.stringify([{ kind: "quote", sentence: 0, text: "something never said" }, { kind: "quote", sentence: 0, text: "what I really said" }]));
  assert.deepEqual(d.graphics.map((g) => g.props.text), ["what I really said"]);
});

test("auto edit: raw video in, checked edit out, one undo back", { timeout: 240_000 }, async () => {
  const src = join(home, "raw.mp4");
  // 12 s: tone where there are words, silence elsewhere
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=12", "-f", "lavfi", "-i", "aevalsrc='if(lt(t,3)+between(t,6,9.5),0.3*sin(2*PI*220*t),0)':d=12", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", src]);
  await ops.createProject({ projectId: "raw", width: 640, height: 360, artStyle: "creator-glass", videoType: "youtube" });
  await assert.rejects(auto.startAuto("nope", {}));
  const empty = await (await auto.startAuto("raw", {})).done;
  assert.match(empty!.error!, /Upload a video/);
  await ops.addAsset("raw", { assetId: "cam", path: src });
  await ops.ingested("raw", "cam");
  await ops.importTranscript("raw", "cam", [...say("um we saved $4,000 every single month", 0.1), ...say("and that is the whole story today friends.", 6.1)]);

  const { run, done } = await auto.startAuto("raw", { look: "dark-documentary" });
  await assert.rejects(auto.startAuto("raw", {}), /already working/);
  const r = (await done)!;
  assert.equal(r.status, "done", r.error ?? "");
  assert.equal(r.id, run.id);
  assert.deepEqual(r.steps.map((s) => s.step).filter((s) => s !== "repair").slice(0, 4), ["listen", "plan", "apply", "review"]);
  assert.ok(r.report.afterSec! < 9 && r.report.afterSec! > 5, `${r.report.afterSec}`);
  assert.equal(r.report.fillers, 1);
  const p = await ops.getProject("raw");
  assert.equal(p.config.artStyleId, "dark-documentary");
  assert.ok(p.tracks.captions.enabled && p.tracks.captions.words.every((w) => w.text !== "um"));
  assert.deepEqual(p.tracks.animation.map((c) => c.cartridgeId), ["yt-number"]);
  const back = await ops.undo("raw");
  assert.deepEqual([back.tracks.video.length, back.tracks.animation.length, back.config.artStyleId], [1, 0, "creator-glass"]);
  assert.ok(auto.stats().steps.length >= 4);
});

test("clip finder picks a hook, skips context-dependent starts, never overlaps", () => {
  const talk = [
    say("so that is why it matters and we kept going for a while longer today."),
    say("Why do most videos get ignored? Because the first second is boring. Fix the first second and people stay. Then show the result straight away, with 3 clear steps and no waiting around at all.", 30),
    say("and then it went on and on without any real point to make for everyone in the room here today.", 60),
    say("Never edit without a plan. Cut every pause, add captions, and keep each sentence short and punchy so nobody swipes away from your clip.", 90),
  ].flat();
  const m = findMoments(talk, { count: 2, minSec: 8, maxSec: 30 });
  assert.equal(m.length, 2);
  assert.match(m[0].hook, /^Why do most videos/);
  assert.ok(m.every((x) => !/^(and|so) /i.test(x.hook)));
  assert.ok(m[0].end <= m[1].start);
  assert.deepEqual(findMoments(say("too short to clip"), {}), []);
});

test("narration is taken from a written script, not its stage directions", () => {
  const script = "# Part 1\n[PICTURE] Black.\n\nNARRATOR\nThis is the debt.\nIt is changing.\n\n[SOUND] Beat.\n\nNARRATOR\nOne trillion.\n\n## CHAPTER 2\n";
  assert.deepEqual(ops.narrationOf(script), ["This is the debt. It is changing.", "One trillion."]);
  assert.deepEqual(ops.narrationOf("First idea.\nStill first.\n\nSecond idea."), ["First idea. Still first.", "Second idea."]);
});
