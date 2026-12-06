import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectSilences, fillerRanges, keepRanges, makeProxy, parseSilences, parseTranscript, peaks, probe } from "./index.ts";

test("keepRanges cuts long silences (padded) and filler words, keeps short pauses", () => {
  const keep = keepRanges(10, [[0, 0.5], [3, 4], [6, 6.2], [9, 10]], { pad: 0.1, extraCuts: [[5, 5.4]] });
  assert.deepEqual(keep, [[0.4, 3.1], [3.9, 5], [5.4, 9.1]]);
});

test("keepRanges with no silences keeps the whole clip", () => {
  assert.deepEqual(keepRanges(4, []), [[0, 4]]);
});

test("parseSilences reads ffmpeg's log, including silence that runs to the end", () => {
  const log = "[silencedetect] silence_start: 1.0\n[silencedetect] silence_end: 2.5 | silence_duration: 1.5\n[silencedetect] silence_start: 7.2\n";
  assert.deepEqual(parseSilences(log, 8), [[1, 2.5], [7.2, 8]]);
});

test("transcripts in different shapes parse to words; fillers are found", () => {
  const t = parseTranscript({ segments: [{ words: [{ word: "Um,", start: 0, end: 0.3 }, { word: "hello", start: 0.4, end: 0.8 }] }] })!;
  assert.equal(t.length, 2);
  assert.deepEqual(fillerRanges(t), [[0, 0.3]]);
  assert.equal(parseTranscript({ ok: false, skipped: true }), null);
});

test("real media: probe, proxy, peaks and silences", { timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ingest-"));
  const src = join(dir, "talk.mp4");
  // 1 s tone, 1.5 s silence, 1 s tone, over a 640x360 test picture
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=30:duration=3.5",
    "-f", "lavfi", "-i", "sine=f=440:d=1", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono:d=1.5", "-f", "lavfi", "-i", "sine=f=440:d=1",
    "-filter_complex", "[1:a][2:a][3:a]concat=n=3:v=0:a=1[a]", "-map", "0:v", "-map", "[a]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", src]);

  const p = await probe(src);
  assert.ok(Math.abs(p.durationSec - 3.5) < 0.1);
  assert.equal(p.hasAudio, true);
  assert.equal(p.width, 640);

  const sil = await detectSilences(src);
  assert.equal(sil.length, 1, JSON.stringify(sil));
  assert.ok(Math.abs(sil[0][0] - 1) < 0.1 && Math.abs(sil[0][1] - 2.5) < 0.1, JSON.stringify(sil));

  const pk = await peaks(src, join(dir, "peaks.json"));
  assert.ok(pk.length >= 170 && pk.length <= 180, `${pk.length} peaks`);
  assert.ok(pk[25] > 0.08 && pk[90] < 0.01, "loud in the tone, quiet in the gap");

  const proxy = await makeProxy(src, join(dir, "proxy.mp4"));
  assert.ok(existsSync(proxy));
  assert.equal((await probe(proxy)).height, 360, "never upscales past the source");
});
