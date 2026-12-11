import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { request } from "node:http";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const home = mkdtempSync(join(tmpdir(), "edigator-home-"));
process.env.EDIGATOR_HOME = home; // must be set before the store module loads
process.env.EDIGATOR_NO_TRANSCRIBE = "1";
const { startHttp } = await import("./server.ts");

const scene = `<template>
<style>#root{position:absolute;inset:0;background:var(--color-bg);} #intro-t{position:absolute;left:0;right:0;top:40%;text-align:center;color:var(--color-fg);font:700 48px Inter;}</style>
<div id="root" data-composition-id="intro" data-width="640" data-height="360">
  <h1 id="intro-t" class="clip" data-start="0" data-duration="2"><span id="intro-w">Chapter one</span></h1>
</div>
<script>
const tl = gsap.timeline({ paused: true });
tl.fromTo("#intro-w", { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.6 }, 0.1);
window.__timelines["intro"] = tl;
</script>
</template>`;

test("an agent builds, checks, inspects and exports a video over MCP", { timeout: 300_000 }, async () => {
  const http = startHttp(0);
  await new Promise((r) => http.once("listening", r));
  const port = (http.address() as any).port;
  const client = new Client({ name: "test", version: "0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
  const call = async (name: string, args: object) => {
    const r: any = await client.callTool({ name, arguments: args });
    return { ...r, json: () => JSON.parse(r.content[0].text) };
  };

  try {
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    assert.deepEqual(tools, ["add_asset", "add_found_image", "add_found_video", "add_media_clip", "add_music", "add_satellite_plates", "attach_sound_design", "auto_edit", "auto_rough_cut", "beat_edit", "check_project", "cleanup_speech", "create_code_scene", "create_project", "cut_words", "edit_shot_code", "export_shorts", "find_images", "find_videos", "get_art_style", "get_project_context", "get_shot_code", "get_transcript", "get_writing_guide", "import_transcript", "insert_cartridge_shot", "lint_title", "list_art_styles", "list_cartridges", "list_projects", "list_video_types", "make_chapters", "make_documentary", "make_shorts", "rank_outliers", "read_retention", "recommend_art_style", "redo", "remove_clip", "render_shot_stills", "restore_words", "score_hook", "set_brief", "set_captions", "set_chapters", "set_graphics", "set_style", "split_clip", "trigger_export", "undo", "update_clip"]);

    assert.equal((await call("score_hook", { text: "Hey guys, welcome back to the channel." })).json().band, "WEAK");
    assert.equal((await call("create_project", { projectId: "doc", width: 640, height: 360 })).isError, undefined);
    assert.equal((await call("create_project", { projectId: "doc" })).isError, true, "no overwriting a project");

    // art styles: agents are told to ask first, and a chosen style travels with the project
    assert.match(client.getInstructions() ?? "", /Video type: call list_video_types/);
    assert.match(client.getInstructions() ?? "", /humanizer/);
    assert.ok((await call("list_video_types", {})).json().some((t: any) => t.id === "science-math" && t.tools.includes("manim")));
    assert.match((await call("get_writing_guide", {})).content[0].text, /# Humanizer/);
    const typed = (await call("recommend_art_style", { topic: "anything", format: "vertical", videoType: "what-if", n: 1 })).json()[0];
    assert.equal(typed.id, "what-if-3d"); assert.equal(typed.preview, "/app#/style/what-if-3d");
    assert.equal((await call("create_project", { projectId: "typed", blueprint: "short", artStyle: "what-if-3d", videoType: "what-if", topic: "what if the moon vanished", script: "Hi." })).isError, undefined);
    assert.equal((await call("set_brief", { projectId: "typed", script: "A better script." })).isError, undefined);
    const tctx = (await call("get_project_context", { projectId: "typed" })).content[0].text;
    assert.match(tctx, /"videoType": "what-if"/); assert.match(tctx, /"script": "A better script."/); assert.match(tctx, /"topic": "what if the moon vanished"/);
    assert.equal((await call("create_project", { projectId: "badtype", videoType: "nope" })).isError, true);
    const gs = (await call("get_art_style", { id: "paper-collage" })).json();
    assert.match(gs.prompts[0].styleYourIdea, /\[YOUR IDEA HERE\]/); assert.match(gs.prompts[0].video, /^https:\/\/.+\.mp4$/);
    assert.equal((await call("set_brief", { projectId: "typed", reference: "https://youtu.be/x", stylePrompt: "# Style" })).isError, undefined);
    assert.match((await call("get_project_context", { projectId: "typed" })).content[0].text, /"stylePrompt": "# Style"/);
    // changing the art style flags every shot built in the old style for a rebuild; rebuilding the shot clears it
    const rscene = '<template><div id="root" data-composition-id="s1" data-width="1080" data-height="1920"><div id="s1-t" class="clip" data-start="0" data-duration="1">Hi</div></div><script>const tl=gsap.timeline({paused:true});tl.fromTo("#s1-t",{opacity:0},{opacity:1,duration:0.5});window.__timelines=window.__timelines||{};window.__timelines["s1"] = tl;</script></template>';
    const made = await call("create_code_scene", { projectId: "typed", shotId: "s1", startFrame: 0, durationFrames: 30, htmlSource: rscene });
    assert.equal(made.isError, undefined, made.content[0].text);
    assert.doesNotMatch((await call("get_project_context", { projectId: "typed" })).content[0].text, /"restyle"/);
    await call("set_style", { projectId: "typed", artStyle: "chalkboard" });
    assert.match((await call("get_project_context", { projectId: "typed" })).content[0].text, /"pending": \[\s*"s1"\s*\]/);
    await call("create_code_scene", { projectId: "typed", shotId: "s1", startFrame: 0, durationFrames: 30, htmlSource: rscene });
    assert.doesNotMatch((await call("get_project_context", { projectId: "typed" })).content[0].text, /"restyle"/);
    assert.equal((await call("recommend_art_style", { topic: "cyberpunk city at night", format: "wide", n: 1 })).json()[0].id, "neon-megacity");
    assert.equal((await call("create_project", { projectId: "styled", blueprint: "short", artStyle: "chalkboard" })).isError, undefined);
    const sctx = (await call("get_project_context", { projectId: "styled" })).content[0].text;
    assert.match(sctx, /"artStyleId": "chalkboard"/); assert.match(sctx, /--color-bg: #1f2b26/); assert.match(sctx, /"recipe":/);
    assert.equal((await call("set_style", { projectId: "styled", stylePack: "noir-doc" })).isError, undefined);
    assert.doesNotMatch((await call("get_project_context", { projectId: "styled" })).content[0].text, /artStyleId/, "a basic look drops the art style");
    assert.equal((await call("create_project", { projectId: "bad-style", artStyle: "nope" })).isError, true);

    const cam = join(home, "cam.mp4");
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=30:duration=2", "-pix_fmt", "yuv420p", cam]);
    const asset = (await call("add_asset", { projectId: "doc", assetId: "cam", kind: "video", path: cam })).json();
    assert.equal(asset.durationFrames, 60);
    assert.equal((await call("add_media_clip", { projectId: "doc", track: "video", clipId: "cam-1", assetId: "cam", startFrame: 0, durationFrames: 60, hasAudio: false })).isError, undefined);

    const bad = await call("create_code_scene", { projectId: "doc", shotId: "intro", startFrame: 60, durationFrames: 60, htmlSource: "<div>hi</div>" });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /__timelines\["intro"\]/, "the error tells the agent what to fix");

    const good = (await call("create_code_scene", { projectId: "doc", shotId: "intro", startFrame: 60, durationFrames: 60, htmlSource: scene })).json();
    assert.equal(good.checkOk, true, JSON.stringify(good.findings));

    const ctx = await call("get_project_context", { projectId: "doc" });
    assert.match(ctx.content[0].text, /--color-bg/);
    assert.doesNotMatch(ctx.content[0].text, /Chapter one/, "scene HTML is not echoed back into the agent's context");

    const stills: any = await call("render_shot_stills", { projectId: "doc", shotId: "intro" });
    assert.equal(stills.content[0].type, "image");
    assert.ok(stills.content[0].data.length > 1000);

    const exp = (await call("trigger_export", { projectId: "doc" })).json();
    assert.ok(existsSync(exp.file), exp.file);
    const dur = parseFloat(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", exp.file]).toString());
    assert.ok(Math.abs(dur - 4) < 0.1, `duration ${dur}`);

    // A web page using a rebinding domain must not reach the local server.
    // (fetch() silently drops a custom Host header, so use node:http)
    const status = await new Promise<number>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path: "/mcp", method: "POST", headers: { Host: "evil.example", "content-type": "application/json" } }, (res) => { res.resume(); resolve(res.statusCode!); });
      req.on("error", reject);
      req.end("{}");
    });
    assert.equal(status, 403);
  } finally {
    await client.close();
    http.close();
  }
});
