// Text-based editing through the REST API the web editor uses: read words, cut, clean up, restore, undo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "edigator-speech-"));
process.env.EDIGATOR_HOME = home;
process.env.EDIGATOR_NO_TRANSCRIBE = "1";
const { startHttp } = await import("./server.ts");

test("edit a talking clip by its words over REST", { timeout: 120_000 }, async () => {
  const http = startHttp(0);
  await new Promise((r) => http.once("listening", r));
  const base = `http://127.0.0.1:${(http.address() as any).port}/api/projects/talk`;
  const api = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...(await r.json()) };
  };
  try {
    const file = join(home, "talk.mp4");
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=30:duration=6", "-f", "lavfi", "-i", "sine=f=300:d=6",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", file]);
    await fetch(base.replace(/\/talk$/, ""), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ projectId: "talk", width: 320, height: 180 }) });
    const up = await fetch(`${base}/upload?name=talk.mp4`, { method: "POST", body: readFileSync(file) }).then((r) => r.json());
    const words = "so um today I want to today I want to show you this".split(" ").map((text, i) => ({ text, start: 0.2 + i * 0.4 + (i >= 6 ? 0.6 : 0), end: 0.5 + i * 0.4 + (i >= 6 ? 0.6 : 0) }));
    assert.equal((await api("POST", `/transcript/${up.assetId}`, { words })).status, 200);
    assert.equal((await api("POST", "/clips", { track: "video", clipId: "cam", assetId: up.assetId, startFrame: 0 })).status, 200);
    assert.equal((await api("POST", "/shots/cartridge", { shotId: "outro", cartridgeId: "title-card", startFrame: 180, durationFrames: 30, props: { title: "Bye" } })).status, 200);

    let t = await api("GET", "/clips/cam/transcript");
    assert.equal(t.words.length, 13);
    assert.equal(t.words[1].filler, true, "um is flagged");
    assert.equal(t.cutWords, 0);

    const cut = await api("POST", "/clips/cam/cut-words", { ranges: [[11, 12]] }); // "you this"
    assert.equal(cut.status, 200, JSON.stringify(cut));
    assert.equal(cut.words, 2);
    let doc = await api("GET", "");
    assert.equal(doc.project.tracks.animation[0].startFrame, 180 - Math.round(cut.removedSec * 30), "the outro moved up");

    const dry = await api("POST", `/clips/${cut.clipId}/cleanup`, { maxPauseSec: 0.5, dryRun: true });
    assert.equal(dry.dryRun, true); assert.equal(dry.fillers, 1); assert.ok(dry.removedSec > 0 && dry.afterSec < dry.beforeSec);
    assert.equal((await api("GET", "")).project.version, doc.project.version, "a dry run changes nothing");

    // YouTube tools on this film: chapters need more talk; retention names the words and shot at the drop
    assert.match((await api("GET", "/youtube/chapters")).error, /too few/);
    const ret = await api("POST", "/youtube/retention", { csv: Array.from({ length: 11 }, (_, i) => `${i * 10},${100 - i - (i >= 5 ? 20 : 0)}`).join("\n") });
    assert.equal(ret.status, 200, JSON.stringify(ret));
    assert.equal(ret.cliffs[0].from, 40); assert.ok(ret.cliffs[0].said.length > 0); assert.ok(ret.cliffs[0].shots[0].startsWith("cam"));
    const hook = await fetch(base.replace(/projects\/talk$/, "youtube/hook"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Why do your videos die at 30 seconds?" }) }).then((r) => r.json());
    assert.equal(hook.formula.name, "The Question");

    const clean = await api("POST", `/clips/${cut.clipId}/cleanup`, { fillers: true, retakes: true, maxPauseSec: 0.5 });
    assert.equal(clean.status, 200, JSON.stringify(clean));
    assert.equal(clean.fillers, 1);
    assert.equal(clean.retakes, 1);
    t = await api("GET", `/clips/${clean.clipId}/transcript`);
    assert.equal(t.words.filter((w: any) => !w.cut).map((w: any) => w.text).join(" "), "so today I want to show");

    assert.equal((await api("POST", `/clips/${clean.clipId}/cut-words`, { ranges: "all" })).status, 400, "input is validated");
    assert.equal((await api("POST", `/clips/${clean.clipId}/restore-words`, { ranges: [[11, 11]] })).words, 1);
    t = await api("GET", `/clips/${clean.clipId}/transcript`);
    assert.equal(t.words.filter((w: any) => !w.cut).map((w: any) => w.text).join(" "), "so today I want to show you");

    // every step is one undo
    await api("POST", "/undo"); await api("POST", "/undo");
    t = await api("GET", "/clips/cam-c1/transcript");
    assert.equal(t.cutWords, 2);
    await api("POST", "/undo");
    doc = await api("GET", "");
    assert.deepEqual(doc.project.tracks.video.map((c: any) => [c.id, c.durationFrames]), [["cam", 180]]);
    assert.equal(doc.project.tracks.animation[0].startFrame, 180);
  } finally {
    http.close();
  }
});
