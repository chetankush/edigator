// Auto edit: one run takes a raw talking video to a finished edit. LangGraph decides which agent works next;
// SQLite records every run and step (time, result, error), so progress is visible and a restart carries on.
//   listen → plan → apply → review ⇄ repair → export → verify
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import { HF_BIN_PATH, HF_ENV } from "@editor/hyperframes-bridge";
import { probe, transcribe } from "@editor/ingest";
import { applyRoughCut, projectEndFrame, rebuildCaptions, type ProjectManifest } from "@editor/schema";
import * as access from "./access.ts";
import * as accounts from "./accounts.ts";
import { camera, designer, soundMixer, storyEditor, toShot, type Brain, type CutPlan, type DesignPlan } from "./agents.ts";
import * as ops from "./ops.ts";
import { HOME, events } from "./store.ts";

const run = promisify(execFile);

export const AutoOptions = z.object({
  pace: z.enum(["relaxed", "normal", "fast"]).default("normal"),
  look: z.enum(["keep", "creator-glass", "dark-documentary"]).default("keep"),
  captions: z.boolean().default(true),
  graphics: z.boolean().default(true),
  export: z.boolean().default(false),
  useAi: z.boolean().default(false), // the owner's connected ChatGPT plan
});
export type AutoOptions = z.infer<typeof AutoOptions>;

const AGENTS = { listen: "Listener", plan: "Story editor & designer", apply: "Editor", review: "Reviewer", repair: "Fixer", export: "Exporter", verify: "Quality control" } as const;
type Step = keyof typeof AGENTS;

export interface Report {
  beforeSec?: number; afterSec?: number; pauses?: number; fillers?: number; retakes?: number; aiCuts?: number;
  captionWords?: number; graphics?: number; zooms?: number; music?: boolean; url?: string; loudness?: number; notes: string[];
}
interface Plan { version: number; cuts: Record<string, CutPlan>; design: DesignPlan }
const State = Annotation.Root({
  runId: Annotation<string>, projectId: Annotation<string>, userId: Annotation<string | null>, options: Annotation<AutoOptions>,
  resumeAt: Annotation<Step>, plan: Annotation<Plan | null>, findings: Annotation<string[]>, repairs: Annotation<number>,
  file: Annotation<string | null>, report: Annotation<Report>,
});
type S = typeof State.State;

// ---- the run log -------------------------------------------------------------------------------------

let db: DatabaseSync | null = null;
function open() {
  if (db) return db;
  mkdirSync(HOME, { recursive: true });
  db = new DatabaseSync(join(HOME, "pipeline.db"));
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, user_id TEXT, status TEXT NOT NULL, data TEXT NOT NULL, error TEXT, created INTEGER NOT NULL, finished INTEGER);
    CREATE INDEX IF NOT EXISTS runs_project ON runs (project_id, created);
    CREATE TABLE IF NOT EXISTS steps (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE, step TEXT NOT NULL, status TEXT NOT NULL, started INTEGER NOT NULL, ms INTEGER, summary TEXT, error TEXT);`);
  return db;
}
export function closePipeline() { db?.close(); db = null; } // for tests

export function getRun(runId: string) {
  const r: any = open().prepare("SELECT * FROM runs WHERE id = ?").get(runId);
  if (!r) throw new ops.NotFound("no such run");
  const s: S = JSON.parse(r.data);
  const steps = (open().prepare("SELECT step, status, ms, summary, error FROM steps WHERE run_id = ? ORDER BY id").all(runId) as any[]).map((x) => ({ ...x, agent: AGENTS[x.step as Step] }));
  return { id: r.id as string, projectId: r.project_id as string, status: r.status as "queued" | "running" | "done" | "error", error: r.error as string | null, options: s.options, report: s.report, steps };
}
export function latestRun(projectId: string) {
  const r: any = open().prepare("SELECT id FROM runs WHERE project_id = ? ORDER BY created DESC, rowid DESC LIMIT 1").get(projectId);
  return r ? getRun(r.id) : null;
}

/** How the pipeline is doing: success and time per step, across every run. */
export function stats() {
  const d = open();
  return {
    runs: d.prepare("SELECT status, COUNT(*) AS n FROM runs GROUP BY status").all(),
    steps: d.prepare("SELECT step, COUNT(*) AS n, SUM(status = 'error') AS failed, ROUND(AVG(ms)) AS avgMs, MAX(ms) AS maxMs FROM steps WHERE status != 'running' GROUP BY step").all(),
    recentErrors: d.prepare("SELECT r.project_id AS projectId, r.error, r.finished FROM runs r WHERE r.status = 'error' ORDER BY r.finished DESC LIMIT 10").all(),
  };
}

const tell = (runId: string) => { const r = getRun(runId); events.emit("job", { id: `auto-${runId}`, projectId: r.projectId, kind: "auto", state: r.status, run: r }); };
const store = (s: S) => void open().prepare("UPDATE runs SET data = ? WHERE id = ?").run(JSON.stringify(s), s.runId);

// a deleted project takes its run log with it
events.on("project", (e: { id: string; version: number }) => { if (e.version === -1) open().prepare("DELETE FROM runs WHERE project_id = ?").run(e.id); });

// ---- the agents' turns -------------------------------------------------------------------------------

type Turn = (s: S, brain: Brain | null) => Promise<{ out: Partial<S>; summary: string }>;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const onTimeline = (p: ProjectManifest) => [...new Set(p.tracks.video.map((c) => c.assetId))].map((a) => p.assets[a]).filter((a) => a?.kind === "video" && a.hasAudio);

const turns: Record<Step, Turn> = {
  async listen(s) {
    let p = await ops.getProject(s.projectId);
    if (!p.tracks.video.length) {
      let at = 0;
      for (const a of Object.values(p.assets).filter((a) => a.kind === "video")) {
        const q = await ops.addMediaClip(p.id, { track: "video", clipId: `clip-${randomUUID().slice(0, 6)}`, assetId: a.id, startFrame: at }, { by: "autopilot" });
        at = projectEndFrame(q);
      }
      p = await ops.getProject(s.projectId);
    }
    if (!p.tracks.video.length) throw new Error("Upload a video first.");
    for (const a of onTimeline(p)) {
      await ops.ingested(p.id, a.id);
      if ((await ops.getProject(p.id)).assets[a.id]?.transcript) continue;
      const t = process.env.EDIGATOR_NO_TRANSCRIBE === "1" ? null : await transcribe(a.path, HF_BIN_PATH, HF_ENV);
      if (t) await ops.importTranscript(p.id, a.id, t, { record: false, by: "autopilot" });
    }
    p = await ops.getProject(s.projectId);
    const words = onTimeline(p).reduce((n, a) => n + (a.transcript?.length ?? 0), 0);
    if (!words) throw new Error("No speech was found. Auto edit needs a video of someone talking in English.");
    return { out: {}, summary: `Heard ${plural(words, "word")}` };
  },

  async plan(s, brain) {
    const p = await ops.getProject(s.projectId);
    const cuts: Plan["cuts"] = {};
    for (const c of p.tracks.video) {
      const a = p.assets[c.assetId];
      if (!a.transcript?.length) continue; // b-roll stays whole
      const from = c.mediaStartFrame / p.config.fps, to = from + c.durationFrames / p.config.fps;
      const heard = a.transcript.filter((w) => w.end > from && w.start < to); // only what this clip plays
      if (heard.length) cuts[c.id] = await storyEditor({ transcript: heard, silences: (a.silences ?? []).filter(([x, y]) => y > from && x < to), durationSec: a.durationSec ?? to, pace: s.options.pace, brain });
    }
    const draft = structuredClone(p);
    for (const [id, cut] of Object.entries(cuts)) applyRoughCut(draft, id, cut.keep);
    rebuildCaptions(draft);
    const design = s.options.graphics ? await designer(draft, brain) : { graphics: [] };
    const sum = (k: "pauses" | "fillers" | "retakes" | "aiCuts") => Object.values(cuts).reduce((n, c) => n + c[k], 0);
    const notes = [...new Set([...Object.values(cuts).map((c) => c.note), design.note].filter((n): n is string => !!n))];
    const report: Report = { ...s.report, beforeSec: projectEndFrame(p) / p.config.fps, pauses: sum("pauses"), fillers: sum("fillers"), retakes: sum("retakes"), aiCuts: sum("aiCuts"), notes };
    return { out: { plan: { version: p.version, cuts, design }, report },
      summary: `${plural(report.pauses!, "pause")}, ${plural(report.fillers! + report.retakes! + report.aiCuts!, "mistake")} to cut; ${plural(design.graphics.length, "graphic")} to add` };
  },

  // One change to the project, so one Undo brings back the raw video.
  async apply(s) {
    const { cuts, design, version } = s.plan!;
    let zooms = 0, music = false;
    const p = await ops.mutate(s.projectId, (p) => {
      if (s.options.look !== "keep") ops.applyStyle(p, { stylePack: s.options.look });
      for (const [id, cut] of Object.entries(cuts)) applyRoughCut(p, id, cut.keep);
      zooms = camera(p);
      design.graphics.forEach((g, i) => p.tracks.animation.push(toShot(g, `auto-${s.runId}-${i + 1}`, p.config.artStyleId)));
      music = soundMixer(p, s.runId).music;
      p.tracks.captions.enabled = s.options.captions;
      rebuildCaptions(p);
    }, { expectedVersion: version, by: "autopilot" }).catch((e) => {
      throw e instanceof ops.Conflict ? new Error("The project changed while it was being edited. Nothing was lost: run Auto edit again.") : e;
    });
    const afterSec = projectEndFrame(p) / p.config.fps;
    return { out: { plan: null, report: { ...s.report, afterSec, zooms, music, graphics: design.graphics.length, captionWords: s.options.captions ? p.tracks.captions.words.length : 0 } },
      summary: `${Math.round(s.report.beforeSec ?? 0)}s → ${Math.round(afterSec)}s` };
  },

  async review(s) {
    const c = await ops.checkProject(s.projectId);
    const findings = c.findings.filter((f: any) => f.severity === "error").map((f) => JSON.stringify(f).slice(0, 600));
    return { out: { findings }, summary: findings.length ? `Found ${plural(findings.length, "problem")}` : "Everything passes" };
  },

  // Remove the graphics the review complains about; if it still complains after that, remove all that were added.
  async repair(s) {
    const mine = (id: string) => id.startsWith(`auto-${s.runId}-`);
    let removed = 0;
    await ops.mutate(s.projectId, (p) => {
      const bad = (id: string) => mine(id) && (s.repairs > 0 || s.findings.some((f) => new RegExp(`${id}(?!\\d)`).test(f)));
      const keep = p.tracks.animation.filter((c) => !bad(c.id));
      removed = p.tracks.animation.length - keep.length;
      p.tracks.animation = keep;
    }, { record: false, by: "autopilot" });
    return { out: { repairs: s.repairs + 1, report: { ...s.report, graphics: (s.report.graphics ?? 0) - removed } }, summary: `Removed ${plural(removed, "graphic")}` };
  },

  async export(s) {
    const who = s.userId ? accounts.userById(s.userId) : null;
    if (s.userId && !who) throw new Error("This account no longer exists.");
    const job = await access.exportFor(who, s.projectId, `${s.projectId}-auto-${s.runId}`).done;
    if (job.state === "error") throw new Error(job.error);
    return { out: { file: job.file!, report: { ...s.report, url: job.url } }, summary: "MP4 ready" };
  },

  async verify(s) {
    const notes = [...s.report.notes];
    const f = await probe(s.file!);
    if (!f.hasVideo || !f.hasAudio) throw new Error("The exported file has no picture or no sound.");
    if (Math.abs(f.durationSec - s.report.afterSec!) > 0.5) notes.push(`The file is ${f.durationSec.toFixed(1)}s but the timeline is ${s.report.afterSec!.toFixed(1)}s.`);
    const { stderr } = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", s.file!, "-vf", "blackdetect=d=0.5:pix_th=0.05", "-af", "ebur128", "-f", "null", "-"], { maxBuffer: 64 << 20 });
    const black = [...stderr.matchAll(/black_start:([\d.]+)/g)].map((m) => `${Number(m[1]).toFixed(1)}s`);
    if (black.length) notes.push(`Black picture at ${black.slice(0, 3).join(", ")}.`);
    const loudness = Number(stderr.match(/I:\s+(-?[\d.]+) LUFS(?![\s\S]*I:\s+-?[\d.]+ LUFS)/)?.[1]);
    if (!(loudness > -17 && loudness < -11)) notes.push(`Loudness is ${loudness} LUFS; YouTube likes about -14.`);
    return { out: { report: { ...s.report, loudness: Number.isFinite(loudness) ? loudness : undefined, notes } }, summary: notes.length === s.report.notes.length ? "Picture, sound and length are right" : notes.slice(s.report.notes.length).join(" ") };
  },
};

// ---- the graph ---------------------------------------------------------------------------------------

function buildGraph(brain: Brain | null) {
  const node = (step: Step) => async (s: S): Promise<Partial<S>> => {
    const d = open();
    store({ ...s, resumeAt: step }); // a restart begins again at this step
    const id = d.prepare("INSERT INTO steps (run_id, step, status, started) VALUES (?, ?, 'running', ?)").run(s.runId, step, Date.now()).lastInsertRowid;
    tell(s.runId);
    const t0 = Date.now();
    try {
      const { out, summary } = await turns[step](s, brain);
      store({ ...s, ...out, resumeAt: step });
      d.prepare("UPDATE steps SET status = 'done', ms = ?, summary = ? WHERE id = ?").run(Date.now() - t0, summary, id);
      tell(s.runId);
      return out;
    } catch (e) {
      d.prepare("UPDATE steps SET status = 'error', ms = ?, error = ? WHERE id = ?").run(Date.now() - t0, e instanceof Error ? e.message : String(e), id);
      throw e;
    }
  };
  const g = new StateGraph(State);
  const afterReview = (s: S) => {
    const ours = (s.report.graphics ?? 0) > 0;
    if (s.findings.length && ours && s.repairs < 2) return "n_repair";
    return s.options.export ? "n_export" : END;
  };
  // node names may not equal state keys (plan), hence the prefix
  return g.addNode("n_listen", node("listen")).addNode("n_plan", node("plan")).addNode("n_apply", node("apply")).addNode("n_review", node("review"))
    .addNode("n_repair", node("repair")).addNode("n_export", node("export")).addNode("n_verify", node("verify"))
    .addConditionalEdges(START, (s: S) => `n_${s.resumeAt}` as "n_listen", ["n_listen", "n_plan", "n_apply", "n_review", "n_repair", "n_export", "n_verify"])
    .addEdge("n_listen", "n_plan").addEdge("n_plan", "n_apply").addEdge("n_apply", "n_review")
    .addConditionalEdges("n_review", afterReview, ["n_repair", "n_export", END]).addEdge("n_repair", "n_review")
    .addEdge("n_export", "n_verify").addEdge("n_verify", END).compile();
}

// shortcut: one run at a time in this process, move to a job queue with workers when there are many users
let queue: Promise<unknown> = Promise.resolve();
const busy = new Set<string>();

function enqueue(s: S, brain: Brain | null) {
  busy.add(s.projectId);
  const done = queue.then(async () => {
    try {
      open().prepare("UPDATE runs SET status = 'running' WHERE id = ?").run(s.runId);
      const end = (await buildGraph(brain).invoke(s)) as S;
      if (end.findings.length) end.report = { ...end.report, notes: [...end.report.notes, `The check still reports ${plural(end.findings.length, "problem")}. Press Check to see ${end.findings.length === 1 ? "it" : "them"}.`] };
      store(end);
      open().prepare("UPDATE runs SET status = 'done', finished = ? WHERE id = ?").run(Date.now(), s.runId);
    } catch (e) {
      open().prepare("UPDATE runs SET status = 'error', error = ?, finished = ? WHERE id = ?").run(e instanceof Error ? e.message : String(e), Date.now(), s.runId);
    } finally {
      busy.delete(s.projectId);
    }
    try { tell(s.runId); return getRun(s.runId); } catch { return null; } // the project was deleted meanwhile
  });
  queue = done;
  return done;
}

/** Start an auto edit. `done` resolves with the finished (or failed) run. */
export async function startAuto(projectId: string, input: unknown, o: { who?: access.Who; brain?: Brain | null } = {}) {
  const options = AutoOptions.parse(input ?? {});
  await ops.getProject(projectId);
  if (busy.has(projectId)) throw new ops.Conflict("Auto edit is already working on this project.");
  if (options.export && o.who) accounts.exportAllowance(o.who); // say no now, not after minutes of work
  const s: S = { runId: randomUUID().slice(0, 6), projectId, userId: o.who?.id ?? null, options, resumeAt: "listen", plan: null, findings: [], repairs: 0, file: null, report: { notes: options.useAi && !o.brain ? ["ChatGPT isn't connected, so the built-in rules were used."] : [] } };
  open().prepare("INSERT INTO runs (id, project_id, user_id, status, data, created) VALUES (?, ?, ?, 'queued', ?, ?)").run(s.runId, projectId, s.userId, JSON.stringify(s), Date.now());
  const done = enqueue(s, o.brain ?? null);
  return { run: getRun(s.runId), done };
}

/** After a restart: carry on with every run that was cut off. */
export function resumeRuns() {
  return (open().prepare("SELECT data FROM runs WHERE status IN ('queued', 'running') ORDER BY created").all() as any[]).map((r) => {
    const s: S = JSON.parse(r.data);
    open().prepare("UPDATE steps SET status = 'error', error = 'interrupted' WHERE run_id = ? AND status = 'running'").run(s.runId);
    return enqueue(s, null); // rules only: no AI account is used without someone pressing the button
  });
}
