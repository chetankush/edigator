// Dependency checks behind /healthz, with every probe stubbed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runChecks, findChrome } from "./setup.ts";

test("each dependency is reported, from stubs", async () => {
  const home = "/home/test";
  const have = new Set(["/venv/py", "/kokoro/kokoro-v1.0.onnx", "/kokoro/voices-v1.0.bin", "/hf/hub/models--Systran--faster-whisper-small.en", "/usr/bin/chromium"]);
  const env = { EDIGATOR_PYTHON: "/venv/py", EDIGATOR_KOKORO: "/kokoro", HF_HOME: "/hf", HYPERFRAMES_BROWSER_PATH: "/usr/bin/chromium" };
  const base = { env, home, nodeVersion: "22.19.0", exists: (p: string) => have.has(p), which: async (b: string) => (b === "yt-dlp" ? null : `/usr/bin/${b}`), python: async () => true };
  const ok = Object.fromEntries((await runChecks(base)).map((c) => [c.id, c]));
  for (const id of ["node", "ffmpeg", "chrome", "whisper", "voice"]) assert.equal(ok[id].ok, true, id);
  assert.equal(ok.ytdlp.ok, false); assert.equal(ok.ytdlp.optional, true);

  const bad = Object.fromEntries((await runChecks({ ...base, nodeVersion: "20.11.0", env: {}, exists: () => false, which: async () => null, python: async () => false })).map((c) => [c.id, c]));
  for (const id of ["node", "ffmpeg", "chrome", "whisper", "voice"]) assert.equal(bad[id].ok, false, id);
  assert.match(bad.whisper.detail, /EDIGATOR_PYTHON/);
  assert.equal(findChrome({ env: {}, home, exists: (p) => p === "/usr/bin/chromium" }), "/usr/bin/chromium");
});
