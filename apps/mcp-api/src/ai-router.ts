import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { askChatGpt, promptSchema, runAiTurn } from "./ai-editor.ts";
import { AiError, createChatGptAuth, SIGN_IN_WINDOW } from "./chatgpt-auth.ts";
import type { Brain } from "./agents.ts";
import { NotFound } from "./ops.ts";

const CALLBACK = "/api/ai/auth/callback";
const COOKIE = "edigator_ai_state";
const ProjectId = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/);
const originOf = (req: Request) => `http://127.0.0.1:${req.socket.localPort}`;
const loopback = (req: Request) => req.get("host") === `127.0.0.1:${req.socket.localPort}`;
const cookie = { httpOnly: true, sameSite: "lax" as const, path: CALLBACK };
const str = (value: unknown) => typeof value === "string" ? value : undefined;
const publicError = (error: unknown) => {
  if (error instanceof AiError || error instanceof NotFound) return { status: error.status, error: error.message };
  if (error instanceof z.ZodError) return { status: 400, error: "The AI Editor request is invalid. Try a shorter message." };
  return { status: 502, error: "AI Editor couldn’t finish the request. Check the timeline before trying again." };
};

export function createAiRouter(enabled: boolean) {
  const auth = createChatGptAuth();
  const router = Router();
  const active = new Set<string>();
  router.use((_req, res, next) => { res.set("cache-control", "no-store"); next(); });

  router.get("/status", async (req, res) => {
    if (!enabled) { res.json({ state: "unavailable" }); return; }
    if (!loopback(req)) { res.json({ state: "use-loopback", origin: originOf(req) }); return; }
    res.json(await auth.status());
  });

  router.use((req, _res, next) => {
    if (!enabled || !loopback(req) || req.get("origin") !== originOf(req)) {
      next(new AiError("Open AI Editor from Edigator’s local address on your Mac.", 403));
      return;
    }
    next();
  });

  router.post("/auth/start", async (req, res) => {
    const projectId = ProjectId.parse(req.body?.projectId);
    const { url, state } = await auth.start(projectId, originOf(req) + CALLBACK);
    res.cookie(COOKIE, state, { ...cookie, maxAge: SIGN_IN_WINDOW });
    res.json({ url });
  });

  router.post("/auth/disconnect", async (_req, res) => { res.json(await auth.disconnect()); });

  router.post("/projects/:id/turn", async (req, res) => {
    const id = ProjectId.parse(req.params.id);
    const prompt = promptSchema.parse(req.body);
    if (active.has(id)) throw new AiError("AI Editor is already working on this project.", 409);

    active.add(id);
    const controller = new AbortController();
    const send = (type: string, data: object) => {
      if (!res.destroyed) res.write(`${JSON.stringify({ type, ...data })}\n`);
    };
    res.on("close", () => controller.abort());
    res.set({ "content-type": "application/x-ndjson; charset=utf-8", "x-accel-buffering": "no" });
    res.flushHeaders();
    const beat = setInterval(() => send("ping", {}), 15_000);
    try {
      send("action", { label: "Reading your request" });
      const answer = await runAiTurn(id, prompt, {
        accessToken: auth.accessToken, signal: controller.signal,
        onAction: (label) => send("action", { label }), onDownload: (url) => send("download", { url }),
      });
      send("done", answer);
    } catch (error) {
      send("error", publicError(error));
    } finally {
      clearInterval(beat);
      active.delete(id);
      res.end();
    }
  });

  router.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const { status, ...body } = publicError(error);
    res.status(status).json(body);
  });

  async function callback(req: Request, res: Response) {
    res.set({ "cache-control": "no-store", "referrer-policy": "no-referrer" });
    if (!enabled || !loopback(req)) { res.sendStatus(404); return; }
    const browserState = req.get("cookie")?.match(/(?:^|;\s*)edigator_ai_state=([A-Za-z0-9_-]+)/)?.[1];
    const result = await auth.finish({ state: str(req.query.state), browserState, code: str(req.query.code), clientId: str(req.query.client_id), error: str(req.query.error) });
    if (!result) {
      res.status(400).type("html").send('<!doctype html><title>Edigator sign-in</title><h1>This sign-in request expired</h1><p><a href="/app">Return to Edigator</a> and try again from AI Editor.</p>');
      return;
    }
    res.clearCookie(COOKIE, cookie);
    res.redirect(303, `/app?ai=${result.outcome}#/p/${result.projectId}`);
  }

  /** The owner's ChatGPT plan as a brain for auto edit, or null when it isn't connected. */
  const brain = async (): Promise<Brain | null> =>
    enabled && (await auth.status()).state === "connected" ? (instructions, input) => askChatGpt(instructions, input, { accessToken: auth.accessToken }) : null;

  return { router, callback, callbackPath: CALLBACK, brain };
}
