// One server for everything: the web editor (static), its REST API, project files, and the MCP endpoint.
// Local by default (127.0.0.1, no login). To serve others set EDIGATOR_TOKEN and EDIGATOR_HOST
// (and EDIGATOR_ALLOWED_HOSTS for the domain): every request then needs the token.
import { timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import express, { type Request, type Response, type NextFunction } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { hostHeaderValidation, localhostHostValidation } from "@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js";
import { apiRouter } from "./api.ts";
import { createAiRouter } from "./ai-router.ts";
import { buildMcpServer } from "./mcp.ts";
import { HOME } from "./store.ts";

const WEB = fileURLToPath(new URL("../../web/public/", import.meta.url));
const PLAYER = fileURLToPath(new URL("../node_modules/@hyperframes/player/dist/", import.meta.url));

export interface ServerOptions { host?: string; token?: string; allowedHosts?: string[] }

function sameSecret(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function createApp(o: ServerOptions = {}) {
  const host = o.host ?? process.env.EDIGATOR_HOST ?? "127.0.0.1";
  const token = o.token ?? process.env.EDIGATOR_TOKEN ?? "";
  const local = ["127.0.0.1", "localhost", "::1"].includes(host);
  if (!local && !token) throw new Error("refusing to listen beyond this machine without EDIGATOR_TOKEN");
  if (!local) process.env.EDIGATOR_REMOTE = "1"; // agents may then only add files from inside the projects folder

  const app = express();
  app.disable("x-powered-by");
  // DNS-rebinding protection, checked before any body is read
  const allowed = o.allowedHosts ?? process.env.EDIGATOR_ALLOWED_HOSTS?.split(",").filter(Boolean);
  app.use(allowed?.length ? hostHeaderValidation(allowed) : local ? localhostHostValidation() : (_q: Request, _s: Response, n: NextFunction) => n());
  app.use((_req, res, next) => {
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("referrer-policy", "same-origin");
    next();
  });

  // Login: a token in the Authorization header (agents) or the session cookie (browser).
  app.post("/api/login", express.json(), (req, res) => {
    if (!token) return res.json({ ok: true, open: true });
    if (typeof req.body?.token !== "string" || !sameSecret(req.body.token, token)) return res.status(401).json({ error: "wrong token" });
    res.cookie("edigator", token, { httpOnly: true, sameSite: "strict", secure: !local, maxAge: 30 * 864e5 });
    res.json({ ok: true });
  });
  app.get("/api/session", (req, res) => res.json({ authRequired: !!token, ok: !token || authed(req) }));
  const authed = (req: Request) => {
    const bearer = req.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
    const cookie = req.get("cookie")?.match(/(?:^|;\s*)edigator=([^;]+)/)?.[1];
    return [bearer, cookie ? decodeURIComponent(cookie) : undefined].some((t) => t && sameSecret(t, token));
  };
  const requireAuth = (req: Request, res: Response, next: NextFunction) => (!token || authed(req) ? next() : res.status(401).json({ error: "login required" }));

  const ai = createAiRouter(host === "127.0.0.1");
  app.get(ai.callbackPath, ai.callback);
  app.use("/api/ai", requireAuth, express.json({ limit: "128kb" }), ai.router);
  app.use("/files", requireAuth, express.static(HOME, { dotfiles: "deny", index: false, fallthrough: false }));
  app.use("/api", requireAuth, express.json({ limit: "20mb" }), apiRouter());

  app.post("/mcp", requireAuth, express.json({ limit: "20mb" }), async (req, res) => {
    // Stateless: a fresh server and transport per request.
    const server = buildMcpServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  for (const m of ["get", "delete"] as const) app[m]("/mcp", (_req, res) => res.status(405).json({ error: "use POST" }));

  app.use("/vendor/player", express.static(PLAYER, { index: false }));
  app.use(express.static(WEB, { setHeaders: (res) => res.setHeader("Cache-Control", "no-cache") })); // always revalidate: the editor changes often
  return { app, host };
}

export function startHttp(port = Number(process.env.PORT ?? 7331), o: ServerOptions = {}) {
  const { app, host } = createApp(o);
  const server = app.listen(port, host);
  server.once("listening", () => {
    const address = server.address();
    const boundPort = typeof address === "object" && address ? address.port : port;
    console.error(`edigator on http://${host === "::1" ? "[::1]" : host}:${boundPort}  (editor: /, MCP: /mcp)`);
  });
  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startHttp().once("error", (error: NodeJS.ErrnoException) => {
    const hint = error.code === "EADDRINUSE" ? " Stop the process using that port before starting Edigator again." : "";
    console.error(`Edigator couldn’t start: ${error.message}.${hint}`);
    process.exitCode = 1;
  });
}
