// Dependency checks for the server: is everything Edigator needs installed? Read-only. Used by /healthz
// (cached for a minute, since the Python checks start an interpreter).
import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface Check { id: "node" | "ffmpeg" | "chrome" | "whisper" | "voice" | "ytdlp"; label: string; ok: boolean; optional?: boolean; detail: string }
export interface SetupEnv { env: NodeJS.ProcessEnv; home: string; nodeVersion: string; which: (bin: string) => Promise<string | null>; exists: (p: string) => boolean; python: (py: string, code: string) => Promise<boolean> }

const run = (bin: string, args: string[]) => new Promise<boolean>((res) => execFile(bin, args, { timeout: 20_000 }, (err) => res(!err)));

export const realSetupEnv = (): SetupEnv => ({
  env: process.env, home: homedir(), nodeVersion: process.versions.node, exists: existsSync,
  which: async (bin) => (process.env.PATH ?? "").split(":").map((d) => join(d, bin)).find((p) => existsSync(p)) ?? null,
  python: (py, code) => run(py, ["-c", code]),
});

const atLeast = (v: string, min: [number, number]) => { const [a, b] = v.split(".").map(Number); return a > min[0] || (a === min[0] && b >= min[1]); };

/** The Chrome the renderer will use, in HyperFrames' own order: env, its cache, Puppeteer's cache, system Chrome. */
export function findChrome(s: Pick<SetupEnv, "env" | "home" | "exists">): string | null {
  if (s.env.HYPERFRAMES_BROWSER_PATH && s.exists(s.env.HYPERFRAMES_BROWSER_PATH)) return s.env.HYPERFRAMES_BROWSER_PATH;
  const caches = [join(s.env.HYPERFRAMES_CACHE_DIR ?? join(s.home, ".cache", "hyperframes"), "chrome"), join(s.home, ".cache", "puppeteer", "chrome-headless-shell")];
  for (const c of caches) {
    if (!s.exists(c)) continue;
    try {
      for (const v of readdirSync(c, { recursive: true }) as string[]) if (v.endsWith("chrome-headless-shell") && s.exists(join(c, v))) return join(c, v);
    } catch {}
  }
  const sys = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium", "/usr/bin/google-chrome"].find((p) => s.exists(p));
  return sys ?? null;
}

export async function runChecks(s: SetupEnv = realSetupEnv()): Promise<Check[]> {
  const py = s.env.EDIGATOR_PYTHON ?? join(s.home, ".faceless-shorts/venv/bin/python");
  const kokoro = s.env.EDIGATOR_KOKORO ?? join(s.home, ".faceless-shorts/kokoro");
  const hfHub = join(s.env.HF_HOME ?? join(s.home, ".cache", "huggingface"), "hub");
  const model = s.env.EDIGATOR_WHISPER_MODEL ?? "small.en";
  const [ffmpeg, ffprobe, ytdlp] = await Promise.all(["ffmpeg", "ffprobe", "yt-dlp"].map(s.which));
  const chrome = findChrome(s);
  const hasPy = s.exists(py);
  const whisperLib = hasPy && await s.python(py, "import faster_whisper");
  const whisperModel = s.exists(join(hfHub, `models--Systran--faster-whisper-${model}`));
  const kokoroLib = hasPy && await s.python(py, "import kokoro_onnx");
  const kokoroFiles = ["kokoro-v1.0.onnx", "voices-v1.0.bin"].every((f) => s.exists(join(kokoro, f)));
  return [
    { id: "node", label: "Node.js", ok: atLeast(s.nodeVersion, [22, 19]), detail: `version ${s.nodeVersion}${atLeast(s.nodeVersion, [22, 19]) ? "" : " (needs 22.19 or newer)"}` },
    { id: "ffmpeg", label: "FFmpeg", ok: !!(ffmpeg && ffprobe), detail: ffmpeg && ffprobe ? ffmpeg : "ffmpeg and ffprobe not found" },
    { id: "chrome", label: "Chrome for rendering", ok: !!chrome, detail: chrome ?? "no Chrome found (set HYPERFRAMES_BROWSER_PATH)" },
    { id: "whisper", label: "Speech-to-text", ok: whisperLib && whisperModel, detail: !hasPy ? "Python not set up (EDIGATOR_PYTHON)" : !whisperLib ? "faster-whisper not installed" : whisperModel ? `model ${model}` : `model ${model} not downloaded` },
    { id: "voice", label: "AI voice (Kokoro)", ok: kokoroLib && kokoroFiles, detail: !hasPy ? "Python not set up (EDIGATOR_PYTHON)" : !kokoroLib ? "kokoro-onnx not installed" : kokoroFiles ? kokoro : "voice model files missing (EDIGATOR_KOKORO)" },
    { id: "ytdlp", label: "yt-dlp", ok: !!ytdlp, optional: true, detail: ytdlp ?? "optional, not installed" },
  ];
}

let cached: { at: number; checks: Promise<Check[]> } | null = null;
/** runChecks, reused for a minute. */
export function cachedChecks(): Promise<Check[]> {
  if (!cached || Date.now() - cached.at > 60_000) cached = { at: Date.now(), checks: runChecks() };
  return cached.checks;
}
