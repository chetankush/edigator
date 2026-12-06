// REST + server-sent events for the web editor. Same ops as the MCP tools.
import { Router, type Request, type Response, type NextFunction } from "express";
import { relative } from "node:path";
import { ZodError } from "zod";
import { ART_STYLES, LIBRARY_ENHANCE, LIBRARY_GENERAL, LIBRARY_SOURCE, artStyle, recommendArtStyles, styleLibrary, videoType } from "@editor/cartridges";
import * as ops from "./ops.ts";
import { HOME, events, projectDir, readStacks } from "./store.ts";

type H = (req: Request, res: Response) => Promise<unknown>;
const wrap = (h: H) => (req: Request, res: Response, next: NextFunction) => h(req, res).then((v) => { if (!res.headersSent) res.json(v ?? { ok: true }); }).catch(next);
const by = "web";
const ver = (req: Request) => {
  const v = req.body?.expectedVersion ?? req.get("if-match");
  return v === undefined || v === null || v === "" ? undefined : Number(v);
};
const id = (req: Request) => { projectDir(String(req.params.id)); return String(req.params.id); }; // validates the id
const fileUrl = (path: string) => `/files/${relative(HOME, path).split("/").map(encodeURIComponent).join("/")}`;

export function apiRouter(): Router {
  const r = Router();

  r.get("/catalog", wrap(async () => ops.catalog()));
  r.post("/art-styles/recommend", wrap(async (req) => recommendArtStyles({ topic: String(req.body?.topic ?? ""), format: req.body?.format === "wide" ? "wide" : req.body?.format === "vertical" ? "vertical" : undefined, n: Math.min(8, Math.max(1, Number(req.body?.n) || 3)), prefer: videoType(String(req.body?.videoType ?? ""))?.styles })));
  r.post("/projects/:id/brief", wrap(async (req) => ops.setBrief(id(req), req.body ?? {}, { expectedVersion: ver(req), by })));
  // one sample film per style, for galleries (the landing page's style wall)
  r.get("/art-styles/films", wrap(async () => Object.fromEntries(ART_STYLES.map((st) => [st.id, styleLibrary(st.id).films.find((f) => f.video)?.video ?? null]))));
  r.get("/art-styles/:id/library", wrap(async (req) => {
    if (!artStyle(String(req.params.id))) throw new ops.NotFound("unknown art style");
    return { source: LIBRARY_SOURCE, ...styleLibrary(String(req.params.id)), general: LIBRARY_GENERAL, enhance: LIBRARY_ENHANCE };
  }));
  r.get("/projects", wrap(async () => ops.listProjects()));
  r.post("/projects", wrap(async (req) => ops.createProject(req.body, by)));

  r.get("/projects/:id", wrap(async (req) => {
    const p = await ops.getProject(id(req));
    const s = await readStacks(p.id);
    const assets = Object.fromEntries(Object.entries(p.assets).map(([k, a]) => [k, {
      ...a, url: fileUrl(a.path), proxyUrl: a.proxyPath ? fileUrl(a.proxyPath) : undefined, peaksUrl: a.peaksPath ? fileUrl(a.peaksPath) : undefined,
    }]));
    return { project: { ...p, assets }, previewUrl: `/files/${p.id}/hf/index.html`, canUndo: s.undo.length > 0, canRedo: s.redo.length > 0, jobs: ops.projectJobs(p.id) };
  }));

  r.get("/projects/:id/events", (req, res) => {
    const pid = id(req);
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive", "x-accel-buffering": "no" });
    const send = (type: string) => (e: { id?: string; projectId?: string }) => {
      if ((type === "project" ? e.id : e.projectId) === pid) res.write(`event: ${type}\ndata: ${JSON.stringify(e)}\n\n`);
    };
    const onProject = send("project");
    const onJob = send("job");
    events.on("project", onProject);
    events.on("job", onJob);
    const beat = setInterval(() => res.write(": keep-alive\n\n"), 25_000);
    res.write(": connected\n\n");
    req.on("close", () => { clearInterval(beat); events.off("project", onProject); events.off("job", onJob); });
  });

  r.post("/projects/:id/upload", wrap(async (req) => {
    const name = String(req.query.name ?? "");
    if (!name) throw new Error("?name= is required");
    return ops.uploadAsset(id(req), name, req, by);
  }));

  r.post("/projects/:id/clips", wrap(async (req) => ops.addMediaClip(id(req), req.body, { expectedVersion: ver(req), by })));
  r.patch("/projects/:id/clips/:clipId", wrap(async (req) => ops.updateClip(id(req), String(req.params.clipId), req.body, { expectedVersion: ver(req), by })));
  r.post("/projects/:id/clips/:clipId/split", wrap(async (req) => ops.splitClip(id(req), String(req.params.clipId), Number(req.body.atFrame), { expectedVersion: ver(req), by })));
  r.delete("/projects/:id/clips/:clipId", wrap(async (req) => ops.removeClip(id(req), String(req.params.clipId), { expectedVersion: ver(req), by })));
  r.post("/projects/:id/clips/:clipId/rough-cut", wrap(async (req) => ops.roughCut(id(req), String(req.params.clipId), req.body ?? {}, { expectedVersion: ver(req), by })));

  r.post("/projects/:id/shots/cartridge", wrap(async (req) => ops.insertCartridge(id(req), req.body, { expectedVersion: ver(req), by })));
  r.post("/projects/:id/shots/code", wrap(async (req) => ops.upsertCodeScene(id(req), req.body, { expectedVersion: ver(req), by })));
  r.patch("/projects/:id/shots/:shotId/elements/:elementId", wrap(async (req) =>
    ops.patchSceneElement(id(req), String(req.params.shotId), String(req.params.elementId), req.body.patch ?? {}, { expectedVersion: ver(req), by })));
  r.post("/projects/:id/shots/:shotId/stills", wrap(async (req) => {
    const s = await ops.shotStills(id(req), String(req.params.shotId));
    const bust = `?t=${Date.now()}`;
    return { sheetUrl: fileUrl(s.sheet) + bust, frames: s.frames.map((f) => fileUrl(f) + bust) };
  }));

  r.post("/projects/:id/captions", wrap(async (req) => ops.setCaptions(id(req), req.body, { expectedVersion: ver(req), by })));
  r.post("/projects/:id/transcript/:assetId", wrap(async (req) => ops.importTranscript(id(req), String(req.params.assetId), req.body.words, { by })));
  r.post("/projects/:id/style", wrap(async (req) => ops.setStyle(id(req), req.body, { expectedVersion: ver(req), by })));
  r.post("/projects/:id/chapters", wrap(async (req) => ops.setChapters(id(req), req.body.chapters, { expectedVersion: ver(req), by })));
  r.post("/projects/:id/undo", wrap(async (req) => ops.undo(id(req), by)));
  r.post("/projects/:id/redo", wrap(async (req) => ops.redo(id(req), by)));
  r.post("/projects/:id/check", wrap(async (req) => ops.checkProject(id(req))));

  r.post("/projects/:id/export", wrap(async (req) => ops.startExport(id(req), { name: req.body?.name }).job));
  r.get("/jobs/:jobId", wrap(async (req) => {
    const j = ops.getJob(String(req.params.jobId));
    if (!j) throw new ops.NotFound("no such job");
    return j;
  }));

  r.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err instanceof ZodError ? 400 : err?.status ?? (err?.type === "entity.too.large" ? 413 : 400);
    const message = err instanceof ZodError ? err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") : err?.message ?? String(err);
    res.status(status).json({ error: message });
  });
  return r;
}
