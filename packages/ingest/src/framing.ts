// Smart vertical framing: where the person is in a wide shot, so a 9:16 crop can follow them.
// No face model: tiny frames from ffmpeg, skin tone weighted by movement (a talking face moves; a wooden
// desk doesn't), then a slow, steady crop path. Falls back to the centre when nobody is found.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface SubjectSample { t: number; x: number | null; y: number | null; strength: number }

const skin = (r: number, g: number, b: number) => {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return y > 35 && y < 245 && cb >= 77 && cb <= 127 && cr >= 135 && cr <= 173 && r > b;
};

/**
 * The subject in one small RGB frame: the window of width `cropFrac` holding the most moving skin,
 * and the centre of the skin inside it (x, y from 0 to 1). `prev` is the frame before, for movement.
 */
export function subjectIn(rgb: Uint8Array, prev: Uint8Array | null, w: number, h: number, cropFrac: number): Omit<SubjectSample, "t"> {
  const col = new Float64Array(w), cells = new Float64Array(w * h);
  let total = 0;
  for (let y = 0; y < h; y++) {
    const rowW = y < h * 0.75 ? 1 : 0.35; // faces sit high; hands and desks low
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      if (!skin(rgb[i], rgb[i + 1], rgb[i + 2])) continue;
      const moved = prev ? Math.min(1, (Math.abs(rgb[i] - prev[i]) + Math.abs(rgb[i + 1] - prev[i + 1]) + Math.abs(rgb[i + 2] - prev[i + 2])) / 60) : 0;
      const v = rowW * (0.35 + moved);
      cells[y * w + x] = v; col[x] += v; total += v;
    }
  }
  if (total < w * h * 0.004) return { x: null, y: null, strength: 0 };
  const cw = Math.max(1, Math.min(w, Math.round(cropFrac * w)));
  let sum = 0, best = -1, at = 0;
  for (let x = 0; x < w; x++) {
    sum += col[x] - (x >= cw ? col[x - cw] : 0);
    if (x >= cw - 1 && sum > best) { best = sum; at = x - cw + 1; }
  }
  let sx = 0, sy = 0, s = 0;
  for (let y = 0; y < h; y++) for (let x = at; x < at + cw; x++) { const v = cells[y * w + x]; sx += v * (x + 0.5); sy += v * (y + 0.5); s += v; }
  return { x: sx / s / w, y: sy / s / h, strength: best / total };
}

/** Sample the subject `perSec` times a second across [fromSec, toSec) of a video. */
export async function trackSubject(src: string, fromSec: number, toSec: number, o: { width: number; height: number; cropFrac: number; perSec?: number }): Promise<SubjectSample[]> {
  const perSec = o.perSec ?? 2;
  const w = 128, h = Math.max(8, Math.round((w * o.height) / o.width / 2) * 2);
  const { stdout } = await run("ffmpeg", ["-v", "error", "-ss", String(fromSec), "-t", String(Math.max(0.1, toSec - fromSec)), "-i", src,
    "-vf", `fps=${perSec},scale=${w}:${h}:flags=area`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { encoding: "buffer", maxBuffer: 1 << 30 });
  const size = w * h * 3, out: SubjectSample[] = [];
  let prev: Uint8Array | null = null;
  for (let i = 0; (i + 1) * size <= stdout.byteLength; i++) {
    const f = new Uint8Array(stdout.buffer, stdout.byteOffset + i * size, size);
    out.push({ t: +(fromSec + i / perSec).toFixed(3), ...subjectIn(f, prev, w, h, o.cropFrac) });
    prev = f;
  }
  return out;
}

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

/**
 * A steady crop path from subject samples: [seconds, object-position 0 to 1] keys.
 * Ignores small moves (deadzone), moves only when the subject has stayed elsewhere for `holdSec`,
 * and then glides there over `glideSec`, so the frame never jitters. All nulls: the centre.
 */
export function cropPath(samples: SubjectSample[], cropFrac: number, o: { deadzone?: number; holdSec?: number; glideSec?: number } = {}): [number, number][] {
  const { deadzone = 0.07, holdSec = 1.2, glideSec = 0.7 } = o;
  const known = samples.filter((s) => s.x !== null);
  if (!samples.length || known.length < samples.length * 0.3 || cropFrac >= 0.98) return [[samples[0]?.t ?? 0, 0.5]];
  // object-position p shows the window [p(1-f), p(1-f)+f]: centre it on the subject, kept inside the picture
  const pos = (cx: number) => Math.min(1, Math.max(0, (cx - cropFrac / 2) / (1 - cropFrac)));
  let last = known[0].x!;
  const xs = samples.map((s) => (last = s.x ?? last));
  const smooth = xs.map((_, i) => median(xs.slice(Math.max(0, i - 2), i + 3)));
  const dt = samples.length > 1 ? samples[1].t - samples[0].t : 0.5;
  const need = Math.max(1, Math.round(holdSec / dt));
  let cur = median(smooth.slice(0, need * 2));
  const keys: [number, number][] = [[samples[0].t, cur]];
  for (let i = 0; i + need <= smooth.length; i++) {
    const run = smooth.slice(i, i + need);
    if (run.every((x) => Math.abs(x - cur) > deadzone && Math.sign(x - cur) === Math.sign(run[0] - cur))) {
      const to = median(run);
      keys.push([samples[i].t, cur], [samples[i].t + glideSec, to]);
      cur = to;
      i += need - 1;
    }
  }
  return keys.map(([t, x]) => [+t.toFixed(2), +pos(x).toFixed(3)]);
}
