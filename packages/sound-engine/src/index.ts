// Sound design: built-in synthesized SFX, optional ElevenLabs SFX (bring your own key),
// sfxHooks → placed sounds, and the final soundtrack mix (music ducked under voice, -14 LUFS).
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import type { ProjectManifest } from "@editor/schema";

const run = promisify(execFile);
const ff = (args: string[], timeout = 0) => run("ffmpeg", ["-hide_banner", "-nostats", "-nostdin", "-y", ...args], { maxBuffer: 64 << 20, timeout, killSignal: "SIGKILL" });
// A bare `apad` (endless) into atrim made ffmpeg 9 spin forever now and then; the pad is finite now, and this cap + retry is the backstop.
const ffMix = (args: string[]) => ff(args, 180_000).catch((e) => (e.killed ? ff(args, 180_000) : Promise.reject(e)));

// ---- Built-in SFX: synthesized by ffmpeg, so they cost nothing and need no download --------------

export const BUILTIN_SFX: Record<string, { title: string; graph: string; dur: number }> = {
  whoosh: { title: "Whoosh", dur: 0.7, graph: "anoisesrc=d=0.7:c=pink:a=0.6,bandpass=f=1200:width_type=o:w=2,afade=t=in:d=0.35:curve=qsin,afade=t=out:st=0.35:d=0.35:curve=qsin" },
  pop: { title: "Pop", dur: 0.18, graph: "sine=f=620:d=0.18,volume=0.9,afade=t=out:st=0.02:d=0.16:curve=exp" },
  click: { title: "Click", dur: 0.05, graph: "anoisesrc=d=0.05:c=white:a=0.8,highpass=f=2500,afade=t=out:st=0.005:d=0.045:curve=exp" },
  riser: { title: "Riser", dur: 1.5, graph: "aevalsrc='0.4*sin(2*PI*(200+400*t)*t)':d=1.5,afade=t=in:d=1.4:curve=exp,afade=t=out:st=1.45:d=0.05" },
  impact: { title: "Impact", dur: 0.9, graph: "aevalsrc='0.9*sin(2*PI*55*t)*exp(-5*t)':d=0.9,lowpass=f=180" },
  ding: { title: "Ding", dur: 1.2, graph: "aevalsrc='0.5*sin(2*PI*1320*t)*exp(-4*t)+0.25*sin(2*PI*2640*t)*exp(-6*t)':d=1.2" },
};

/** Path to a built-in SFX, synthesized into the cache on first use. */
export async function builtinSfx(name: string, cacheDir: string): Promise<string> {
  const s = BUILTIN_SFX[name];
  if (!s) throw new Error(`unknown built-in sfx "${name}". Available: ${Object.keys(BUILTIN_SFX).join(", ")}`);
  const out = join(cacheDir, `builtin-${name}.wav`);
  if (!existsSync(out)) {
    await mkdir(cacheDir, { recursive: true });
    const tmp = `${out}.${process.pid}.tmp.wav`;
    await ff(["-f", "lavfi", "-i", s.graph, "-ar", "48000", "-ac", "2", tmp]);
    await rename(tmp, out);
  }
  return out;
}

// ---- ElevenLabs (bring your own key; cached by prompt) --------------------------------------------

export interface ElevenLabsOpts { apiKey: string; cacheDir: string; fetch?: typeof fetch; baseUrl?: string }

/** Generate a sound effect from a text prompt with ElevenLabs, or reuse the cached file. */
export async function elevenLabsSfx(prompt: string, durationSec: number | undefined, o: ElevenLabsOpts): Promise<string> {
  const key = createHash("sha256").update(JSON.stringify([prompt, durationSec ?? null])).digest("hex").slice(0, 24);
  const out = join(o.cacheDir, `el-${key}.mp3`);
  if (existsSync(out)) return out; // shared cache: the same prompt never costs twice
  const res = await (o.fetch ?? fetch)(`${o.baseUrl ?? "https://api.elevenlabs.io"}/v1/sound-generation`, {
    method: "POST",
    headers: { "xi-api-key": o.apiKey, "content-type": "application/json", accept: "audio/mpeg" },
    body: JSON.stringify({ text: prompt, ...(durationSec ? { duration_seconds: durationSec } : {}) }),
  });
  if (!res.ok) throw new Error(`ElevenLabs sound-generation failed: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  await mkdir(o.cacheDir, { recursive: true });
  await writeFile(`${out}.tmp`, Buffer.from(await res.arrayBuffer()));
  await rename(`${out}.tmp`, out);
  return out;
}

// ---- Sound palettes and hooks ----------------------------------------------------------------------

/** A palette maps the tags agents use on sfxHooks to concrete sounds and sets the mix. */
export const SOUND_PALETTES: Record<string, { title: string; sfx: Record<string, string>; sfxVolume: number; duck: boolean }> = {
  none: { title: "No sound design", sfx: {}, sfxVolume: 0, duck: true },
  subtle: { title: "Subtle", sfx: { transition: "whoosh", reveal: "pop", highlight: "click", build: "riser", hit: "impact", success: "ding" }, sfxVolume: 0.35, duck: true },
  punchy: { title: "Punchy", sfx: { transition: "whoosh", reveal: "pop", highlight: "pop", build: "riser", hit: "impact", success: "ding" }, sfxVolume: 0.7, duck: true },
};

export interface PlacedSound { path: string; startSec: number; volume: number }

/**
 * Turn every shot's sfxHooks into placed sounds. A tag is a palette tag ("transition"), a built-in
 * name ("whoosh"), or "el:<prompt>" for ElevenLabs (needs opts.elevenLabs).
 */
export async function resolveSfxHooks(p: ProjectManifest, cacheDir: string, opts: { elevenLabs?: Omit<ElevenLabsOpts, "cacheDir"> } = {}): Promise<PlacedSound[]> {
  const palette = SOUND_PALETTES[p.config.soundPaletteId] ?? SOUND_PALETTES.subtle;
  if (palette.sfxVolume === 0) return [];
  const fps = p.config.fps;
  const out: PlacedSound[] = [];
  for (const shot of p.tracks.animation) {
    for (const h of shot.sfxHooks) {
      const base = h.event === "onExit" ? shot.startFrame + shot.durationFrames : shot.startFrame;
      const startSec = Math.max(0, (base + h.offsetFrames) / fps);
      let path: string;
      if (h.sfxTag.startsWith("el:")) {
        if (!opts.elevenLabs) throw new Error(`shot ${shot.id}: "${h.sfxTag}" needs an ElevenLabs API key (Settings → Sound)`);
        path = await elevenLabsSfx(h.sfxTag.slice(3).trim(), undefined, { ...opts.elevenLabs, cacheDir });
      } else {
        path = await builtinSfx(palette.sfx[h.sfxTag] ?? h.sfxTag, cacheDir);
      }
      out.push({ path, startSec, volume: palette.sfxVolume });
    }
  }
  return out;
}

// ---- The final soundtrack ---------------------------------------------------------------------------

export async function hasAudioStream(path: string): Promise<boolean> {
  try {
    const { stdout } = await run("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", path]);
    return stdout.trim().length > 0;
  } catch { return false; }
}

interface Source { path: string; startSec: number; mediaStartSec: number; durationSec?: number; volume: number }

/** All the sound in the film, grouped into buses. */
export async function soundSources(p: ProjectManifest, sfx: PlacedSound[]) {
  const fps = p.config.fps;
  const voice: Source[] = [];
  const music: Source[] = [];
  const effects: Source[] = sfx.map((s) => ({ path: s.path, startSec: s.startSec, mediaStartSec: 0, volume: s.volume }));
  for (const c of p.tracks.video) {
    const a = p.assets[c.assetId];
    if (!c.hasAudio || !a || a.kind !== "video") continue;
    if (a.hasAudio === false || (a.hasAudio === undefined && !(await hasAudioStream(a.path)))) continue;
    voice.push({ path: a.path, startSec: c.startFrame / fps, mediaStartSec: c.mediaStartFrame / fps, durationSec: c.durationFrames / fps, volume: 1 });
  }
  for (const c of p.tracks.audio) {
    const a = p.assets[c.assetId];
    if (!a) continue;
    const src = { path: a.path, startSec: c.startFrame / fps, mediaStartSec: c.mediaStartFrame / fps, durationSec: c.durationFrames / fps, volume: c.volume };
    (c.role === "music" ? music : c.role === "sfx" ? effects : voice).push(src);
  }
  return { voice, music, effects };
}

/** One input → trimmed, placed, stereo 48 kHz stream labelled [label]. */
// Seek at the input, not with atrim: atrim decodes from 0, and many clips cut from one long file stalled the mix.
function input(s: Source): string[] {
  return ["-ss", String(s.mediaStartSec), ...(s.durationSec !== undefined ? ["-t", String(s.durationSec)] : []), "-vn", "-i", s.path];
}

function place(i: number, s: Source, label: string): string {
  const ms = Math.round(s.startSec * 1000);
  const d = s.durationSec ?? 0;
  const soft = d > 0.1 ? `afade=t=in:d=0.008,afade=t=out:st=${(d - 0.008).toFixed(4)}:d=0.008,` : ""; // no click at a cut
  return `[${i}:a]asetpts=PTS-STARTPTS,${soft}aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${s.volume},adelay=${ms}|${ms}[${label}]`;
}

function bus(labels: string[], name: string): string {
  if (labels.length === 1) return `[${labels[0]}]anull[${name}]`;
  return `${labels.map((l) => `[${l}]`).join("")}amix=inputs=${labels.length}:normalize=0:dropout_transition=0[${name}]`;
}

/**
 * Mix the film's soundtrack to `out` (AAC, 48 kHz stereo, exactly `durationSec` long):
 * voice + clip audio, sfx, and music that ducks under the voice, normalized to -14 LUFS (two-pass).
 */
export async function mixSoundtrack(p: ProjectManifest, sfx: PlacedSound[], durationSec: number, out: string, opts: { duck?: boolean } = {}): Promise<string> {
  const { voice, music, effects } = await soundSources(p, sfx);
  await mkdir(dirname(out), { recursive: true });
  const all = [...voice, ...effects, ...music];
  if (!all.length) {
    await ff(["-f", "lavfi", "-i", `anullsrc=r=48000:cl=stereo`, "-t", String(durationSec), "-c:a", "aac", "-b:a", "192k", out]);
    return out;
  }
  const inputs = all.flatMap(input);
  const parts: string[] = [];
  const vL = voice.map((s, i) => { parts.push(place(i, s, `v${i}`)); return `v${i}`; });
  const eL = effects.map((s, i) => { const n = voice.length + i; parts.push(place(n, s, `e${i}`)); return `e${i}`; });
  const mL = music.map((s, i) => { const n = voice.length + effects.length + i; parts.push(place(n, s, `m${i}`)); return `m${i}`; });

  const finals: string[] = [];
  if (vL.length) parts.push(bus(vL, "voice"));
  if (eL.length) { parts.push(bus(eL, "fx")); finals.push("fx"); }
  if (mL.length) parts.push(bus(mL, "music"));
  if (vL.length && mL.length && opts.duck !== false) {
    // music drops ~12 dB while anyone speaks, recovering over 0.4 s
    parts.push(`[voice]asplit=2[voiceOut][voiceKey]`, `[music][voiceKey]sidechaincompress=threshold=0.02:ratio=10:attack=15:release=400:makeup=1[ducked]`);
    finals.push("voiceOut", "ducked");
  } else {
    if (vL.length) finals.push("voice");
    if (mL.length) finals.push("music");
  }
  // a silent bed as long as the film: apad after amix left it short when a clip's sound ended before its picture
  parts.push(`anullsrc=r=48000:cl=stereo:d=${durationSec}[bed]`);
  parts.push(`[bed]${finals.map((l) => `[${l}]`).join("")}amix=inputs=${finals.length + 1}:normalize=0:dropout_transition=0,atrim=duration=${durationSec}[mix]`);
  const graph = parts.join(";");

  // Pass 1: measure loudness. Pass 2: normalize to -14 LUFS / -1 dBTP with the measured values.
  const { stderr } = await ffMix([...inputs, "-filter_complex", `${graph};[mix]loudnorm=I=-14:TP=-1:LRA=11:print_format=json[o]`, "-map", "[o]", "-f", "null", "-"]);
  const m = JSON.parse(stderr.slice(stderr.lastIndexOf("{"), stderr.lastIndexOf("}") + 1));
  const silent = !Number.isFinite(parseFloat(m.input_i)) || parseFloat(m.input_i) < -70;
  const norm = silent ? "anull" : `loudnorm=I=-14:TP=-1:LRA=11:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`;
  await ffMix([...inputs, "-filter_complex", `${graph};[mix]${norm},aresample=48000[o]`, "-map", "[o]", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", out]);
  return out;
}

/** Integrated loudness of a file in LUFS (for tests and the export report). */
export async function measureLufs(path: string): Promise<number> {
  const { stderr } = await ff(["-i", path, "-af", "loudnorm=print_format=json", "-f", "null", "-"]);
  return parseFloat(JSON.parse(stderr.slice(stderr.lastIndexOf("{"), stderr.lastIndexOf("}") + 1)).input_i);
}

/** Put a soundtrack under a silent picture, without re-encoding the picture. */
export async function mux(picture: string, audio: string, out: string): Promise<string> {
  await mkdir(dirname(out), { recursive: true });
  await ff(["-i", picture, "-i", audio, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "copy", "-shortest", "-movflags", "+faststart", out]);
  return out;
}
