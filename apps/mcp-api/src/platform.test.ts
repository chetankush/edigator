// The whole platform through its public doors: the REST API the web editor uses and the MCP tools.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const home = mkdtempSync(join(tmpdir(), "edigator-platform-"));
process.env.EDIGATOR_HOME = home;
process.env.EDIGATOR_NO_TRANSCRIBE = "1";
const { startHttp, createApp } = await import("./server.ts");

const listen = async (o = {}) => {
  const http = startHttp(0, o);
  await new Promise((r) => http.once("listening", r));
  return { http, base: `http://127.0.0.1:${(http.address() as any).port}` };
};

test("web editor flow over REST: upload, rough cut, captions, cartridge, inspector, undo/redo, conflict, live events, export", { timeout: 600_000 }, async () => {
  const { http, base } = await listen();
  const api = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(base + "/api" + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json();
    return { status: r.status, ...j };
  };
  try {
    // 1 s tone, 1.2 s silence, 1 s tone, over a test picture
    const talk = join(home, "talk.mp4");
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=30:duration=3.2",
      "-f", "lavfi", "-i", "sine=f=500:d=1", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono:d=1.2", "-f", "lavfi", "-i", "sine=f=500:d=1",
      "-filter_complex", "[1:a][2:a][3:a]concat=n=3:v=0:a=1,volume=6[a]", "-map", "0:v", "-map", "[a]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", talk]);

    const cat = await api("GET", "/catalog");
    assert.equal(cat.cartridges.length, 42);
    assert.ok(cat.stylePacks["vox-paper"]);

    const created = await api("POST", "/projects", { projectId: "film", blueprint: "documentary", stylePack: "noir-doc", soundPalette: "subtle", width: 640, height: 360 });
    assert.equal(created.status, 200, JSON.stringify(created));
    assert.equal((await api("POST", "/projects", { projectId: "film" })).status, 409);
    assert.equal((await api("GET", "/projects/Bad..id")).status, 400, "ids are validated");

    // live events: collect what the editor would see
    const seen: string[] = [];
    const ac = new AbortController();
    const sse = fetch(`${base}/api/projects/film/events`, { signal: ac.signal }).then(async (r) => {
      const reader = r.body!.getReader();
      for (;;) { const { value, done } = await reader.read(); if (done) break; seen.push(new TextDecoder().decode(value)); }
    }).catch(() => {});

    const up = await fetch(`${base}/api/projects/film/upload?name=My Talk.mp4`, { method: "POST", body: readFileSync(talk) }).then((r) => r.json());
    assert.match(up.assetId, /^my-talk-[0-9a-f]{6}$/);
    assert.ok(Math.abs(up.durationSec - 3.2) < 0.1);
    const bad = await fetch(`${base}/api/projects/film/upload?name=evil.exe`, { method: "POST", body: "x" });
    assert.equal(bad.status, 400);

    assert.equal((await api("POST", "/projects/film/clips", { track: "video", clipId: "cam", assetId: up.assetId, startFrame: 0 })).status, 200);
    const cut = await api("POST", "/projects/film/clips/cam/rough-cut", { minSilenceSec: 0.5 });
    assert.equal(cut.status, 200, JSON.stringify(cut));
    assert.ok(cut.removedSec > 0.8 && cut.removedSec < 1.2, `removed ${cut.removedSec}s`);
    let doc = await api("GET", "/projects/film");
    assert.deepEqual(doc.project.tracks.video.map((c: any) => c.id), ["cam-c1", "cam-c2"]);
    assert.ok(doc.project.assets[up.assetId].peaksUrl, "ingest wrote waveform peaks");
    assert.ok(doc.project.assets[up.assetId].proxyUrl, "ingest wrote a proxy");
    const proxy = await fetch(base + doc.project.assets[up.assetId].proxyUrl, { headers: { range: "bytes=0-99" } });
    assert.equal(proxy.status, 206, "files support range requests for seeking");

    // transcript → captions on the cut timeline
    await api("POST", `/projects/film/transcript/${up.assetId}`, { words: [{ text: "Hello", start: 0.1, end: 0.6 }, { text: "um", start: 1.3, end: 1.6 }, { text: "world", start: 2.4, end: 2.9 }] });
    await api("POST", "/projects/film/captions", { enabled: true, style: "pop" });
    doc = await api("GET", "/projects/film");
    assert.deepEqual(doc.project.tracks.captions.words.map((w: any) => w.text), ["Hello", "world"], "the word inside the cut silence is gone");

    // cartridge with sound, then a bad prop
    const end = doc.project.tracks.video[1].startFrame + doc.project.tracks.video[1].durationFrames;
    const ins = await api("POST", "/projects/film/shots/cartridge", { shotId: "outro", cartridgeId: "title-card", startFrame: end, durationFrames: 60, props: { title: "The end" }, sfxHooks: [{ event: "onEnter", offsetFrames: 0, sfxTag: "transition" }] });
    assert.equal(ins.status, 200, JSON.stringify(ins));
    const badProp = await api("POST", "/projects/film/shots/cartridge", { shotId: "chart", cartridgeId: "vox-chart", startFrame: 0, durationFrames: 30, props: { bars: [] } });
    assert.equal(badProp.status, 400);
    assert.match(badProp.error, /bars/);

    // inspector on a code scene
    const scene = `<template><style>#root{position:absolute;inset:0}</style><div id="root" data-composition-id="note" data-width="640" data-height="360"><h1 id="note-t" class="clip" data-start="0" data-duration="1" style="color: white">Note</h1></div><script>const tl = gsap.timeline({ paused: true }); window.__timelines["note"] = tl;</script></template>`;
    const code = await api("POST", "/projects/film/shots/code", { shotId: "note", startFrame: 0, durationFrames: 30, htmlSource: scene });
    assert.equal(code.checkOk, true, JSON.stringify(code.findings));
    doc = await api("GET", "/projects/film");
    const v = doc.project.version;
    const patched = await api("PATCH", "/projects/film/shots/note/elements/note-t", { expectedVersion: v, patch: { style: { color: "#ff0000" }, text: "Edited by hand" } });
    assert.equal(patched.status, 200, JSON.stringify(patched));
    const stale = await api("PATCH", "/projects/film/shots/note/elements/note-t", { expectedVersion: v, patch: { style: { color: "blue" } } });
    assert.equal(stale.status, 409, "an edit based on an old version is refused");
    doc = await api("GET", "/projects/film");
    assert.match(doc.project.tracks.animation.find((s: any) => s.id === "note").htmlSource, /color: #ff0000[^>]*>Edited by hand/);

    // undo / redo
    const u = await api("POST", "/projects/film/undo");
    doc = await api("GET", "/projects/film");
    assert.doesNotMatch(doc.project.tracks.animation.find((s: any) => s.id === "note").htmlSource, /Edited by hand/);
    assert.ok(doc.canRedo);
    await api("POST", "/projects/film/redo");
    doc = await api("GET", "/projects/film");
    assert.match(doc.project.tracks.animation.find((s: any) => s.id === "note").htmlSource, /Edited by hand/);
    assert.ok(u.version < doc.project.version, "versions only ever go up");

    // stills, then export with progress
    const stills = await api("POST", "/projects/film/shots/outro/stills");
    assert.equal((await fetch(base + stills.sheetUrl)).status, 200);
    const job = await api("POST", "/projects/film/export", { name: "final cut" });
    let j = job;
    for (let i = 0; i < 600 && !["done", "error"].includes(j.state); i++) { await new Promise((r) => setTimeout(r, 500)); j = await api("GET", `/jobs/${job.id}`); }
    assert.equal(j.state, "done", j.error);
    assert.equal(j.url, "/files/film/exports/final-cut.mp4");
    assert.ok(existsSync(join(home, "film", "exports", "final-cut.mp4")));
    const mp4 = await fetch(base + j.url);
    assert.equal(mp4.status, 200);

    ac.abort();
    await sse;
    const stream = seen.join("");
    assert.match(stream, /event: project/);
    assert.match(stream, /event: job[\s\S]*"stage":"picture"/);
    assert.match(stream, /"by":"ingest"/, "background ingest announced its update");
  } finally {
    http.close();
  }
});

test("MCP tools: cartridge, sound, rough cut and undo through an agent", { timeout: 300_000 }, async () => {
  const { http, base } = await listen();
  const client = new Client({ name: "agent", version: "0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
  const call = async (name: string, args: object) => {
    const r: any = await client.callTool({ name, arguments: args });
    if (r.isError) throw new Error(r.content[0].text);
    return r.content[0].type === "text" ? (() => { try { return JSON.parse(r.content[0].text); } catch { return r.content[0].text; } })() : r;
  };
  try {
    await call("create_project", { projectId: "agent", blueprint: "short", width: 360, height: 640 });
    const cat = await call("list_cartridges", {});
    assert.ok(cat.cartridges.find((c: any) => c.id === "stickman-2d").props.properties.poses);
    await call("insert_cartridge_shot", { projectId: "agent", shotId: "hello", cartridgeId: "stickman-2d", startFrame: 0, durationFrames: 60, props: { poses: [{ at: 0, pose: "wave" }], bubbles: [{ at: 0.2, duration: 1, text: "Hi!" }] } });
    await call("attach_sound_design", { projectId: "agent", shotId: "hello", sfxHooks: [{ event: "onEnter", offsetFrames: 0, sfxTag: "pop" }], soundPalette: "punchy" });
    await assert.rejects(call("insert_cartridge_shot", { projectId: "agent", shotId: "x", cartridgeId: "nope", startFrame: 0, durationFrames: 10 }), /unknown cartridge/);
    const ctx = await call("get_project_context", { projectId: "agent" });
    assert.match(ctx, /"soundPaletteId": "punchy"/);
    assert.match(ctx, /"sfxTag": "pop"/);
    await call("update_clip", { projectId: "agent", clipId: "hello", props: { bubbles: [{ at: 0.2, duration: 1, text: "Changed" }] } });
    await call("undo", { projectId: "agent" });
    assert.match(await call("get_project_context", { projectId: "agent" }), /Hi!/);
    const stale = await client.callTool({ name: "remove_clip", arguments: { projectId: "agent", clipId: "hello", expectedVersion: 0 } }) as any;
    assert.equal(stale.isError, true);
    assert.match(stale.content[0].text, /version/);
    const checked = await call("check_project", { projectId: "agent" });
    assert.equal(checked.ok, true, JSON.stringify(checked.findings));
  } finally {
    await client.close();
    http.close();
  }
});

test("with a token: everything needs it; the browser gets it as a cookie", async () => {
  const { http, base } = await listen({ token: "s3cret-token" });
  try {
    assert.equal((await fetch(`${base}/api/projects`)).status, 401);
    assert.equal((await fetch(`${base}/mcp`, { method: "POST" })).status, 401);
    assert.equal((await fetch(`${base}/files/x/project.json`)).status, 401);
    assert.equal((await fetch(`${base}/api/projects`, { headers: { authorization: "Bearer s3cret-token" } })).status, 200);
    assert.equal((await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: "wrong" }) })).status, 401);
    const login = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: "s3cret-token" }) });
    const cookie = login.headers.get("set-cookie")!;
    assert.match(cookie, /HttpOnly/i);
    assert.equal((await fetch(`${base}/api/projects`, { headers: { cookie: cookie.split(";")[0] } })).status, 200);
    assert.equal((await fetch(`${base}/`)).status, 200, "the login page itself is public");
  } finally {
    http.close();
  }
  assert.throws(() => createApp({ host: "0.0.0.0" }), /EDIGATOR_TOKEN/);
});

test("beat_edit lays cuts on the music's beat grid and fills a vertical frame", async () => {
  const ops = await import("./ops.ts"); const { mutate } = ops;
  const id = `beat-${Date.now().toString(36)}`;
  await ops.createProject({ projectId: id, width: 1080, height: 1920, fps: 30 }, "test");
  const dir = mkdtempSync(join(tmpdir(), "beat-")); // stand-in files: the edit only needs the paths to exist
  const { writeFileSync } = await import("node:fs");
  writeFileSync(join(dir, "a.mp4"), "x"); writeFileSync(join(dir, "s.wav"), "x");
  await mutate(id, (p) => {
    p.assets.clipa = { id: "clipa", kind: "video", path: join(dir, "a.mp4"), durationSec: 60 };
    p.assets.song = { id: "song", kind: "audio", path: join(dir, "s.wav"), durationSec: 90, beats: { bpm: 120, offsetSec: 0.1 } };
  });
  const p = await ops.beatEdit(id, { musicAssetId: "song", musicStartSec: 10, cuts: [{ assetId: "clipa", startSec: 5, beats: 2, crop: { x: 0.3 } }, { assetId: "clipa", startSec: 9, beats: 3 }] });
  assert.deepEqual(p.tracks.video.map((c) => [c.startFrame, c.durationFrames]), [[0, 30], [30, 45]]); // a beat is 0.5 s = 15 frames
  assert.equal(p.tracks.video[0].crop?.x, 0.3);
  const m = p.tracks.audio[0];
  assert.equal(m.role, "music");
  assert.equal(m.mediaStartFrame, Math.round(10.1 * 30)); // the next beat at or after 10 s
  await assert.rejects(ops.beatEdit(id, { musicAssetId: "clipa", cuts: [] }), /no audio asset/);
});
