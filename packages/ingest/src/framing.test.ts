import assert from "node:assert/strict";
import { test } from "node:test";
import { cropPath, subjectIn, type SubjectSample } from "./framing.ts";

const F = 0.32; // a 9:16 crop of a 16:9 picture
const at = (xs: (number | null)[]): SubjectSample[] => xs.map((x, i) => ({ t: i * 0.5, x, y: x === null ? null : 0.4, strength: 1 }));
const pos = (cx: number) => +((cx - F / 2) / (1 - F)).toFixed(3);

test("a steady speaker gets one locked crop, however much the detector wobbles", () => {
  const wobble = at(Array.from({ length: 40 }, (_, i) => 0.62 + (i % 2 ? 0.03 : -0.03)));
  const path = cropPath(wobble, F);
  assert.equal(path.length, 1);
  assert.ok(Math.abs(path[0][1] - pos(0.62)) < 0.06);
});

test("a speaker who moves gets exactly one smooth glide, not a jump per frame", () => {
  const path = cropPath(at([...Array(20).fill(0.3), ...Array(20).fill(0.7)]), F);
  assert.equal(path.length, 3); // start, glide from, glide to
  assert.equal(path[0][1], pos(0.3));
  assert.equal(path[1][1], pos(0.3));
  assert.equal(path[2][1], pos(0.7));
  assert.ok(path[2][0] - path[1][0] >= 0.5, "the glide takes time");
  assert.ok(path.every(([, x]) => x >= 0 && x <= 1));
});

test("one wrong detection, gaps and an empty picture don't move the crop", () => {
  assert.equal(cropPath(at([...Array(10).fill(0.5), 0.95, ...Array(10).fill(0.5)]), F).length, 1);
  assert.equal(cropPath(at([0.5, null, 0.5, null, 0.5, 0.5, null, 0.5]), F).length, 1);
  assert.deepEqual(cropPath(at([null, null, null, null]), F), [[0, 0.5]]);
  assert.deepEqual(cropPath(at([0.1, 0.1, 0.1]), 1), [[0, 0.5]]); // already tall: nothing to crop
  assert.equal(cropPath(at(Array(6).fill(0.02)), F)[0][1], 0, "kept inside the picture");
});

test("the subject is found where the moving skin is", () => {
  const w = 64, h = 36;
  const frame = (x0: number, shade: number) => {
    const f = new Uint8Array(w * h * 3).fill(60);
    for (let y = 6; y < 22; y++) for (let x = x0; x < x0 + 8; x++) f.set([200 + shade, 150 + shade, 120 + shade], (y * w + x) * 3);
    return f;
  };
  const s = subjectIn(frame(44, 10), frame(44, -20), w, h, F);
  assert.ok(Math.abs(s.x! - 48 / 64) < 0.03, `x was ${s.x}`);
  assert.ok(s.y! > 0.2 && s.y! < 0.5);
  assert.equal(subjectIn(new Uint8Array(w * h * 3).fill(60), null, w, h, F).x, null);
});
