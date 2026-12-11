// The YouTube tools give the same answers as the Python originals (youtube-agent-skill) on these inputs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ProjectManifest } from "@editor/schema";
import { chaptersFromTranscript, formatChapters, lintTitle, makeChapters, openingOf, projectRetention, rankOutliers, readRetention, scoreHook } from "./youtube.ts";

test("hook score: the five properties, the weakest-link verdict and the formula", () => {
  const good = scoreHook("97% of the people who start a channel quit before video 30. Here is what the other 3% do differently.");
  assert.deepEqual(good.properties, { SPECIFICITY: 96, ADDRESS: 26, STAKES: 88, CURIOSITY: 58, BREVITY: 100 });
  assert.equal(good.verdict, 55); assert.equal(good.band, "WORKABLE");
  assert.equal(good.formula?.name, "The Statistic");
  assert.match(good.fixes[0], /^ADDRESS \(26\): say 'you'/);
  const bad = scoreHook("Hey guys, welcome back to the channel, today we have an amazing video.");
  assert.equal(bad.verdict, 21); assert.equal(bad.band, "WEAK"); assert.equal(bad.formula, null);
  assert.match(bad.fixes.at(-1)!, /No hook formula matched/);
  // a whole script: only its opening is scored
  assert.equal(openingOf("# Intro\nYou are probably doing this wrong. Stop. Here is why it matters so much more than you think it does.\n\nPart two..."),
    "You are probably doing this wrong. Stop. Here is why it matters so much more than you think it does.", "the first paragraph, whole sentences");
  assert.equal(openingOf("One two three four five six seven eight nine ten. Eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty. And a few more words here."),
    "One two three four five six seven eight nine ten. Eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty.", "up to 24 words");
  assert.throws(() => scoreHook("  "), /no text/);
});

test("title lint: length, shouting, vague words, numbers and the thumbnail pairing", () => {
  const r = lintTitle("The ULTIMATE Guide To Growing Your INSANE YouTube Channel Fast In This Year", "YouTube growth");
  assert.equal(r.score, 34);
  assert.deepEqual(r.issues.map((i) => i.kind), ["length", "mobile", "vague", "no-number", "duplicate"]);
  assert.match(r.issues[1].message, /"The ULTIMATE Guide To Growing Your\.\.\."/);
  assert.match(r.issues[4].message, /on youtube/);
  const ok = lintTitle("I let an AI run my channel for 30 days", "IT FAILED");
  assert.equal(ok.score, 100); assert.equal(ok.issues.length, 0);
  assert.equal(lintTitle("WHY I QUIT EVERYTHING NOW").issues.find((i) => i.kind === "shouting")?.message, "4 all-caps words: two is the ceiling before it reads as spam");
});

// three topics, six lines each, a two-second pause between topics
const topics = ["coffee beans roast grind brewing espresso", "mountain hiking trail summit boots weather", "guitar chords strings practice rhythm melody"];
function lines() {
  const out: { start: number; end: number; text: string }[] = [];
  let t = 0;
  for (const words of topics) { for (let i = 0; i < 6; i++) { out.push({ start: t, end: t + 3, text: `${words} line.` }); t += 3.2; } t += 2; }
  return out;
}

test("chapters break where the speaker paused and the topic changed", () => {
  const ch = chaptersFromTranscript(lines(), 3);
  assert.deepEqual(ch.map((c) => [c.startSec, c.seconds]), [[0, 21.2], [21.2, 21.2], [42.4, 19]]);
  assert.match(ch[1].title, /Mountain|Hiking|Trail/);
  assert.equal(formatChapters([{ startSec: 0, title: "Intro" }, { startSec: 75, title: "Two" }, { startSec: 3725, title: "Late" }]), "0:00 Intro\n1:15 Two\n1:02:05 Late");
  assert.throws(() => chaptersFromTranscript(lines().slice(0, 5)), /too few/);
});

/** A project whose one video clip says lines() (word by word), with a title card over the second topic. */
function project() {
  const transcript = lines().flatMap((c) => c.text.split(" ").map((text, i, a) => ({ text, start: c.start + (i * 3) / a.length, end: c.start + ((i + 1) * 3) / a.length - 0.05 })));
  return ProjectManifest.parse({
    id: "p", version: 0,
    config: { fps: 30, width: 1920, height: 1080, blueprint: "documentary", stylePackId: "s", soundPaletteId: "none" },
    assets: { cam: { id: "cam", kind: "video", path: "/x.mp4", durationSec: 62, transcript } },
    tracks: {
      video: [{ id: "cam-1", assetId: "cam", startFrame: 0, durationFrames: 61 * 30, mediaStartFrame: 0 }],
      animation: [{ id: "trail-card", mode: "cartridge", cartridgeId: "title-card", props: {}, startFrame: 22 * 30, durationFrames: 10 * 30 }],
    },
  });
}

test("chapters for a project: drafted from its words, or its own chapters", () => {
  const p = project();
  const r = makeChapters(p, 3);
  assert.equal(r.source, "transcript"); assert.equal(r.valid, true);
  assert.deepEqual(r.chapters.map((c) => c.startSec), [0, 21.2, 42.4]);
  assert.equal(r.chapters[2].seconds, 61 - 42.4, "the last chapter runs to the end of the film");
  assert.match(r.text, /^0:00 .+\n0:21 .+\n0:42 /);
  p.chapters = [{ id: "a", title: "Coffee", startFrame: 0, endFrame: 600 }, { id: "b", title: "Hiking", startFrame: 600, endFrame: 630 }];
  const own = makeChapters(p);
  assert.equal(own.text, "0:00 Coffee\n0:20 Hiking");
  assert.equal(own.valid, false); assert.match(own.note, /3 or more/);
});

const curve = (x: number) => (x <= 10 ? 100 - x * 2.5 : x < 50 ? 75 - (x - 10) * 0.2 : 60 - (x - 50) * 0.2);
const csv = "Video position (%),Absolute audience retention (%)\n" + Array.from({ length: 21 }, (_, i) => `${i * 5},${curve(i * 5).toFixed(1)}`).join("\n");

test("retention: hook leak, cliffs and slide, as retention.py reads them", () => {
  const r = readRetention(csv, { durationSec: 200 });
  assert.equal(r.points, 21); assert.equal(r.hookLeak, 26); assert.equal(r.hookVerdict, "leaking");
  assert.deepEqual(r.cliffs.map((c) => [c.from, c.lost, c.atSec]), [[5, 12.5, 10], [0, 12.5, 0], [45, 8, 90], [95, 1, 190], [90, 1, 180]]);
  assert.equal(r.slidePerUnit, 0.288);
  assert.match(r.fixes[0], /^Hook: 26% gone/);
  // the same curve as fractions, tab-separated (pasted from a sheet)
  const frac = csv.split("\n").slice(1).map((l) => l.split(",").map((v) => Number(v) / 100).join("\t")).join("\n");
  assert.equal(readRetention(frac, { durationSec: 200 }).hookLeak, 26);
  assert.throws(() => readRetention("a,b\n1,2"), /8 or more/);
});

test("retention on a project names the words and shot on screen at each cliff", () => {
  // the film is 61 s: a drop of 15 points between 35% and 40% lands at 21.3 s, the start of the second topic
  const rows = Array.from({ length: 21 }, (_, i) => `${i * 5},${100 - i - (i * 5 >= 40 ? 15 : 0)}`).join("\n");
  const r = projectRetention(project(), rows);
  const cliff = r.cliffs[0];
  assert.equal(cliff.atSec, 21.3);
  assert.match(cliff.said!, /mountain hiking/);
  assert.deepEqual(cliff.shots, ["cam-1"]);
  assert.match(r.fixes.find((f) => f.startsWith("At 0:21"))!, /mountain hiking.*\(on cam-1\)/);
});

test("outliers: each video against its own channel's median", () => {
  const vids = [
    ...[10, 12, 14, 60].map((k, i) => ({ channel: "Small", title: i === 3 ? "I tried 30 days of cold showers" : `Vlog ${i}`, views: k * 1000 })),
    ...[400, 410, 420, 430].map((k) => ({ channel: "Big", title: "Weekly news", views: k * 1000 })),
    { channel: "Thin", title: "one", views: 5 },
  ];
  const r = rankOutliers(vids);
  assert.deepEqual(r.outliers.map((o) => [o.channel, o.multiple, o.formula]), [["Small", 4.62, "I Tried It"]]);
  assert.deepEqual(r.skippedThinChannels, [{ channel: "Thin", videos: 1 }]);
});
