// REST + server-sent events for the web editor. Same ops as the MCP tools.
import { Router, type Request, type Response, type NextFunction } from "express";
import { relative } from "node:path";
import { ZodError, z } from "zod";
import { ART_STYLES, LIBRARY_ENHANCE, LIBRARY_GENERAL, LIBRARY_SOURCE, artStyle, recommendArtStyles, styleLibrary, videoType } from "@editor/cartridges";
import * as access from "./access.ts";
import * as accounts from "./accounts.ts";
import * as auto from "./autopilot.ts";
import * as doc from "./documentary.ts";
import * as find from "./finders.ts";
import * as oauth from "./oauth.ts";
import type { Brain } from "./agents.ts";
import * as ops from "./ops.ts";
import { HOME, events, projectDir, readStacks } from "./store.ts";
import * as yt from "./youtube.ts";

type H = (req: Request, res: Response) => Promise<unknown>;
const wrap = (h: H) => (req: Request, res: Response, next: NextFunction) => h(req, res).then((v) => { if (!res.headersSent) res.json(v ?? { ok: true }); }).catch(next);
const by = "web";
const ver = (req: Request) => {
  const v = req.body?.expectedVersion ?? req.get("if-match");
  return v === undefined || v === null || v === "" ? undefined : Number(v);
};
const id = (req: Request) => { projectDir(String(req.params.id)); return String(req.params.id); }; // validates the id
const signedIn = (res: Response) => { const u = who(res); if (!u) throw new accounts.AuthError("sign in first"); return u; };
const fileUrl = (path: string) => `/files/${relative(HOME, path).split("/").map(encodeURIComponent).join("/")}`;

const who = (res: Response): access.Who => res.locals.who ?? null;

export function apiRouter(brain: () => Promise<Brain | null> = async () => null): Router {
  const r = Router();
  // every /projects/:id route: the project must be yours (404 otherwise)
  r.param("id", (_req, res, next, pid) => { try { access.assertOwns(who(res), String(pid)); next(); } catch (e) { next(e); } });

  r.get("/me", wrap(async (_req, res) => {
    const u = who(res);
    return { accounts: access.accountsOn(), user: u, usage: u ? { ...accounts.usage(u), storageUsed: await access.storageUsed(u) } : null, plans: accounts.PLANS };
  }));
  // OAuth consent (the page Claude sends the user to when adding Edigator as a connector)
  r.get("/oauth/request/:reqId", wrap(async (req, res) => {
    signedIn(res);
    const p = oauth.pendingRequest(String(req.params.reqId));
    if (!p) throw new ops.NotFound("This sign-in request has expired. Start connecting again from Claude.");
    return { clientName: p.client.client_name ?? "An app", redirectHost: p.redirectHost };
  }));
  r.post("/oauth/decide", wrap(async (req, res) => ({ redirect: oauth.decide(String(req.body?.id ?? ""), signedIn(res).id, req.body?.allow === true) })));
  r.post("/oauth/revoke-all", wrap(async (_req, res) => ({ revoked: oauth.revokeAll(signedIn(res).id) })));
  r.get("/keys", wrap(async (_req, res) => accounts.listKeys(signedIn(res).id)));
  r.post("/keys", wrap(async (req, res) => accounts.createKey(signedIn(res).id, req.body?.name)));
  r.delete("/keys/:keyId", wrap(async (req, res) => {
    if (!accounts.revokeKey(signedIn(res).id, String(req.params.keyId))) throw new ops.NotFound("no such key");
    return { ok: true };
  }));

  r.get("/catalog", wrap(async () => ops.catalog()));
  r.post("/art-styles/recommend", wrap(async (req) => recommendArtStyles({ topic: String(req.body?.topic ?? ""), format: req.body?.format === "wide" ? "wide" : req.body?.format === "vertical" ? "vertical" : undefined, n: Math.min(8, Math.max(1, Number(req.body?.n) || 3)), prefer: videoType(String(req.body?.videoType ?? ""))?.styles })));
  r.post("/projects/:id/brief", wrap(async (req) => ops.setBrief(id(req), req.body ?? {}, { expectedVersion: ver(req), by })));
  // one sample film per style, for galleries (the landing page's style wall)
  r.get("/art-styles/films", wrap(async () => Object.fromEntries(ART_STYLES.map((st) => [st.id, styleLibrary(st.id).films.find((f) => f.video)?.video ?? null]))));
  r.get("/art-styles/:styleId/library", wrap(async (req) => { // not :id, which means a project (ownership check above)
    if (!artStyle(String(req.params.styleId))) throw new ops.NotFound("unknown art style");
    return { source: LIBRARY_SOURCE, ...styleLibrary(String(req.params.styleId)), general: LIBRARY_GENERAL, enhance: LIBRARY_ENHANCE };
  }));
  r.get("/projects", wrap(async (_req, res) => access.listFor(who(res))));
  r.post("/projects", wrap(async (req, res) => access.createFor(who(res), req.body, by)));

  r.delete("/projects/:id", wrap(async (req, res) => { await access.deleteFor(who(res), id(req)); return { ok: true }; }));
  r.post("/me/delete", wrap(async (req, res) => { await access.closeAccount(signedIn(res), req.body?.password); res.clearCookie("edg_session", { path: "/" }); return { ok: true }; }));
  r.get("/projects/:id", wrap(async (req) => {
    const p = await ops.getProject(id(req));
    const s = await readStacks(p.id);
    const assets = Object.fromEntries(Object.entries(p.assets).map(([k, a]) => [k, {
      ...a, url: fileUrl(a.path), proxyUrl: a.proxyPath ? fileUrl(a.proxyPath) : undefined, peaksUrl: a.peaksPath ? fileUrl(a.peaksPath) : undefined,
    }]));
    return { project: { ...p, assets }, title: accounts.projectTitles([p.id])[p.id] ?? p.id, previewUrl: `/files/${p.id}/hf/index.html`, canUndo: s.undo.length > 0, canRedo: s.redo.length > 0, jobs: ops.projectJobs(p.id) };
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

  r.post("/projects/:id/upload", wrap(async (req, res) => {
    const name = String(req.query.name ?? "");
    if (!name) throw new Error("?name= is required");
    const max = await access.uploadAllowance(who(res));
    if (Number(req.get("content-length")) > max) throw Object.assign(new Error(`That file is larger than your plan allows here (${Math.floor(max / 1e6)} MB).`), { status: 413 });
    return ops.uploadAsset(id(req), name, req, by, max); // the stream is counted too: Content-Length can lie
  }));

  r.post("/projects/:id/clips", wrap(async (req) => ops.addMediaClip(id(req), req.body, { expectedVersion: ver(req), by })));
  r.patch("/projects/:id/clips/:clipId", wrap(async (req) => ops.updateClip(id(req), String(req.params.clipId), req.body, { expectedVersion: ver(req), by })));
  r.post("/projects/:id/clips/:clipId/split", wrap(async (req) => ops.splitClip(id(req), String(req.params.clipId), Number(req.body.atFrame), { expectedVersion: ver(req), by })));
  r.delete("/projects/:id/clips/:clipId", wrap(async (req) => ops.removeClip(id(req), String(req.params.clipId), { expectedVersion: ver(req), by })));
  r.post("/projects/:id/beat-edit", wrap(async (req) => ops.beatEdit(id(req), req.body, { expectedVersion: ver(req), by })));
  r.post("/projects/:id/clips/:clipId/rough-cut", wrap(async (req) => ops.roughCut(id(req), String(req.params.clipId), req.body ?? {}, { expectedVersion: ver(req), by })));

  r.get("/projects/:id/clips/:clipId/transcript", wrap(async (req) => ops.getTranscript(id(req), String(req.params.clipId))));
  r.post("/projects/:id/clips/:clipId/cut-words", wrap(async (req) => ops.cutWords(id(req), String(req.params.clipId), req.body ?? {}, { expectedVersion: ver(req), by })));
  r.post("/projects/:id/clips/:clipId/restore-words", wrap(async (req) => ops.restoreWords(id(req), String(req.params.clipId), req.body ?? {}, { expectedVersion: ver(req), by })));
  r.post("/projects/:id/clips/:clipId/cleanup", wrap(async (req) => ops.cleanupSpeech(id(req), String(req.params.clipId), req.body ?? {}, { expectedVersion: ver(req), by })));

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
  r.post("/projects/:id/graphics", wrap(async (req) => ops.setGraphics(id(req), req.body, { expectedVersion: ver(req), by })));
  r.post("/projects/:id/chapters", wrap(async (req) => ops.setChapters(id(req), req.body.chapters, { expectedVersion: ver(req), by })));
  // YouTube channel tools (youtube.ts): the same as the MCP tools score_hook, lint_title, make_chapters, read_retention, rank_outliers
  r.post("/youtube/hook", wrap(async (req) => yt.scoreHook(String(req.body?.text ?? ""))));
  r.post("/youtube/title", wrap(async (req) => yt.lintTitle(String(req.body?.title ?? ""), req.body?.thumb ? String(req.body.thumb) : undefined)));
  r.post("/youtube/outliers", wrap(async (req) => yt.rankOutliers(Array.isArray(req.body?.videos) ? req.body.videos : [], Number(req.body?.min) || undefined)));
  r.get("/projects/:id/youtube/chapters", wrap(async (req) => yt.makeChapters(await ops.getProject(id(req)), Math.min(20, Math.max(3, Number(req.query.target) || 7)))));
  r.post("/projects/:id/youtube/retention", wrap(async (req) => yt.projectRetention(await ops.getProject(id(req)), String(req.body?.csv ?? ""))));
  r.post("/projects/:id/undo", wrap(async (req) => ops.undo(id(req), by)));
  r.post("/projects/:id/redo", wrap(async (req) => ops.redo(id(req), by)));
  r.post("/projects/:id/check", wrap(async (req) => ops.checkProject(id(req))));

  r.post("/projects/:id/export", wrap(async (req, res) => access.exportFor(who(res), id(req), req.body?.name).job));
  r.post("/projects/:id/auto", wrap(async (req, res) =>
    (await auto.startAuto(id(req), req.body, { who: who(res), brain: req.body?.useAi === true ? await brain() : null })).run));
  r.get("/projects/:id/auto", wrap(async (req) => ({ run: auto.latestRun(id(req)) })));
  r.post("/projects/:id/shorts", wrap(async (req, res) => {
    const { autoEdit, ...opts } = req.body ?? {};
    const out = await access.makeShortsFor(who(res), id(req), opts, by);
    // each short gets the Auto edit (pauses, fillers, captions); runs go one at a time
    if (autoEdit !== false) for (const s of out.shorts) await auto.startAuto(s.projectId, { pace: "fast", graphics: false }, { who: who(res) });
    return out;
  }));
  r.get("/projects/:id/shorts", wrap(async (req) => ({ shorts: (await ops.shortsOf(id(req))).map((q) => ({ projectId: q.id, ...q.config.short })) })));
  r.post("/projects/:id/shorts/export", wrap(async (req, res) => access.exportShortsFor(who(res), id(req), Array.isArray(req.body?.projectIds) ? req.body.projectIds.map(String) : undefined)));
  r.post("/projects/:id/voiceover", wrap(async (req) => ops.makeVoiceover(id(req), { script: String(req.body?.script ?? ""), voice: req.body?.voice, speed: req.body?.speed, gapSec: req.body?.gapSec }, by)));
  // free archive footage: search, then cut a credited clip into a project (same checks as the MCP tools)
  r.post("/videos/find", wrap(async (req, res) => {
    if (access.accountsOn()) signedIn(res);
    const b = z.object({ query: z.string().min(2).max(120), sources: z.array(z.enum(["archive", "wikimedia", "nasa"])).optional(), limit: z.number().int().min(1).max(12).default(6) }).parse(req.body ?? {});
    return find.findVideos(b.query, b);
  }));
  r.post("/projects/:id/videos", wrap(async (req) => {
    const f = z.object({ source: z.enum(["archive", "wikimedia", "nasa"]), url: z.string().url(), title: z.string().max(200), page: z.string().max(400), licence: z.string().max(80), author: z.string().max(300), credit: z.string().max(500) }).parse(req.body ?? {});
    return find.addFoundVideo(id(req), f, by);
  }));
  // a whole documentary from a script, in a new project; follow it at GET /documentary/:runId
  r.get("/documentary/looks", wrap(async () => Object.entries(doc.LOOKS).map(([lookId, l]) => ({ id: lookId, title: l.title, blurb: l.blurb, aspect: l.aspect }))));
  r.post("/documentary", wrap(async (req, res) => {
    const a = doc.DocArgs.parse(req.body ?? {});
    access.assertDocLength(who(res), doc.docChars(a));
    const base = a.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 36) || "documentary";
    const p = await access.createFor(who(res), doc.docProjectArgs(`${base}-${Math.random().toString(36).slice(2, 6)}`, a), by);
    const exp = req.body?.export === true;
    return doc.startDocumentary(p.id, a, { by, then: exp ? async () => access.exportFor(who(res), p.id).job.id : undefined }).run;
  }));
  r.get("/documentary/:runId", wrap(async (_req, res) => {
    const run = doc.getRun(String(_req.params.runId));
    if (!run) throw new ops.NotFound("no such run");
    access.assertOwns(who(res), run.projectId);
    return run;
  }));
  r.get("/pipeline", wrap(async () => { if (access.accountsOn()) throw new ops.NotFound("not found"); return auto.stats(); })); // the local owner's view of every run

  r.get("/jobs/:jobId", wrap(async (req, res) => {
    const j = ops.getJob(String(req.params.jobId));
    if (!j) throw new ops.NotFound("no such job");
    access.assertOwns(who(res), j.projectId);
    return j;
  }));

  r.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err instanceof ZodError ? 400 : err?.status ?? (err?.type === "entity.too.large" ? 413 : 400);
    const message = err instanceof ZodError ? err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") : err?.message ?? String(err);
    res.status(status).json({ error: message });
  });
  return r;
}
