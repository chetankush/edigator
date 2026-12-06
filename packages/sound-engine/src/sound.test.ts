import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProjectManifest } from "@editor/schema";
import { BUILTIN_SFX, builtinSfx, elevenLabsSfx, measureLufs, mixSoundtrack, resolveSfxHooks } from "./index.ts";

const dur = (f: string) => parseFloat(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString());
/** RMS (dB) of a frequency band in a time window (ffmpeg prints astats on stderr). */
const bandRms = (f: string, from: number, to: number, hz: number) => {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", f, "-af", `atrim=${from}:${to},bandpass=f=${hz}:width_type=h:w=80,astats=metadata=0`, "-f", "null", "-"], { encoding: "utf8" });
  return parseFloat(r.stderr.split("Overall")[1].match(/RMS level dB: (-?[\d.]+)/)![1]);
};

test("every built-in SFX synthesizes once and is cached", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sfx-"));
  for (const [name, s] of Object.entries(BUILTIN_SFX)) {
    const f = await builtinSfx(name, dir);
    assert.ok(Math.abs(dur(f) - s.dur) < 0.05, `${name}: ${dur(f)}`);
    assert.equal(await builtinSfx(name, dir), f);
  }
  await assert.rejects(builtinSfx("nope", dir), /unknown built-in/);
});

test("ElevenLabs: key in the header, one call per prompt, errors surface", async () => {
  const dir = mkdtempSync(join(tmpdir(), "el-"));
  const calls: any[] = [];
  const fake = (async (url: string, init: any) => {
    calls.push({ url, init });
    return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
  }) as unknown as typeof fetch;
  const a = await elevenLabsSfx("paper rustle", 1, { apiKey: "k-123", cacheDir: dir, fetch: fake });
  const b = await elevenLabsSfx("paper rustle", 1, { apiKey: "k-123", cacheDir: dir, fetch: fake });
  assert.equal(a, b);
  assert.equal(calls.length, 1, "second request comes from the cache");
  assert.equal(calls[0].url, "https://api.elevenlabs.io/v1/sound-generation");
  assert.equal(calls[0].init.headers["xi-api-key"], "k-123");
  assert.deepEqual(JSON.parse(calls[0].init.body), { text: "paper rustle", duration_seconds: 1 });
  const bad = (async () => new Response("quota", { status: 401 })) as unknown as typeof fetch;
  await assert.rejects(elevenLabsSfx("other", undefined, { apiKey: "x", cacheDir: dir, fetch: bad }), /HTTP 401/);
});

const project = (voice: string, music: string, palette = "subtle") => ProjectManifest.parse({
  id: "snd", version: 0,
  config: { fps: 30, width: 640, height: 360, blueprint: "documentary", stylePackId: "x", soundPaletteId: palette },
  assets: { vo: { id: "vo", kind: "audio", path: voice }, bed: { id: "bed", kind: "audio", path: music } },
  tracks: {
    animation: [{ id: "t", mode: "cartridge", cartridgeId: "title-card", startFrame: 30, durationFrames: 60, sfxHooks: [{ event: "onEnter", offsetFrames: 0, sfxTag: "transition" }, { event: "onExit", offsetFrames: -3, sfxTag: "pop" }] }],
    audio: [
      { id: "vo-1", assetId: "vo", startFrame: 0, durationFrames: 150, role: "voice" },
      { id: "bed-1", assetId: "bed", startFrame: 0, durationFrames: 150, role: "music", volume: 0.6 },
    ],
  },
});

test("sfxHooks resolve through the palette to placed sounds", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hooks-"));
  const placed = await resolveSfxHooks(project("/v", "/m"), dir);
  assert.deepEqual(placed.map((s) => [s.path.endsWith("builtin-whoosh.wav"), s.startSec]), [[true, 1], [false, 2.9]]);
  assert.ok(placed[1].path.endsWith("builtin-pop.wav"));
  assert.deepEqual(await resolveSfxHooks(project("/v", "/m", "none"), dir), []);
  const el = project("/v", "/m");
  el.tracks.animation[0].sfxHooks = [{ event: "onEnter", offsetFrames: 0, sfxTag: "el:thunder" }];
  await assert.rejects(resolveSfxHooks(el, dir), /needs an ElevenLabs API key/);
});

test("soundtrack: exact length, music ducks under voice, -14 LUFS", { timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "mix-"));
  const voice = join(dir, "voice.wav");
  const music = join(dir, "music.wav");
  // voice: 1 kHz from 0–1 s and 3–4 s; music: 300 Hz for 5 s
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=f=1000:d=1", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=2", "-f", "lavfi", "-i", "sine=f=1000:d=1",
    "-filter_complex", "[0:a]aresample=48000[a];[2:a]aresample=48000[c];[a][1:a][c]concat=n=3:v=0:a=1,volume=4", voice]);
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=f=300:d=5", "-af", "volume=4", music]);

  const p = project(voice, music, "none");
  const out = await mixSoundtrack(p, [], 5, join(dir, "mix.m4a"));
  assert.ok(Math.abs(dur(out) - 5) < 0.06, `length ${dur(out)}`);
  const lufs = await measureLufs(out);
  assert.ok(Math.abs(lufs + 14) < 1, `loudness ${lufs} LUFS`);

  const flat = await mixSoundtrack(p, [], 5, join(dir, "flat.m4a"), { duck: false });
  const duckDrop = bandRms(out, 1.6, 2.6, 300) - bandRms(out, 0.3, 0.8, 300);
  const flatDrop = bandRms(flat, 1.6, 2.6, 300) - bandRms(flat, 0.3, 0.8, 300);
  assert.ok(duckDrop > 6, `music is ${duckDrop.toFixed(1)} dB quieter under the voice (want > 6)`);
  assert.ok(Math.abs(flatDrop) < 2, `without ducking the music stays level (${flatDrop.toFixed(1)} dB)`);
});

test("a film with no sound still gets a silent track of the right length", async () => {
  const dir = mkdtempSync(join(tmpdir(), "quiet-"));
  const p = project("/v", "/m", "none");
  p.tracks.audio = [];
  const out = await mixSoundtrack(p, [], 2, join(dir, "q.m4a"));
  assert.ok(Math.abs(dur(out) - 2) < 0.06);
});
