// One server for everything: the website and web editor (static), its REST API, project files, and the MCP endpoint.
// Local by default (127.0.0.1, no login). Two ways to serve others (set EDIGATOR_HOST, and EDIGATOR_ALLOWED_HOSTS for the domain):
//  - EDIGATOR_ACCOUNTS=1: customer accounts. Each user signs up, sees only their own projects and connects agents with personal API keys.
//  - EDIGATOR_TOKEN: one shared token for every request (a private editor).
import { timingSafeEqual } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import express, { type Request, type Response, type NextFunction } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { hostHeaderValidation, localhostHostValidation } from "@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js";
import { accountsOn, type Who } from "./access.ts";
import * as accounts from "./accounts.ts";
import { apiRouter } from "./api.ts";
import { createAiRouter } from "./ai-router.ts";
import { buildMcpServer } from "./mcp.ts";
import { resumeRuns } from "./autopilot.ts";
import { HOME } from "./store.ts";
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from "@modelcontextprotocol/sdk/server/auth/router.js";
import * as billing from "./billing.ts";
import { sendMail } from "./mailer.ts";
import * as oauth from "./oauth.ts";
import { cachedChecks } from "./setup.ts";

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
  const withAccounts = accountsOn();
  if (!local && !token && !withAccounts) throw new Error("refusing to listen beyond this machine without EDIGATOR_TOKEN or EDIGATOR_ACCOUNTS=1");
  // the address users and Claude reach the server at: links in emails, the OAuth issuer, the default allowed host
  const publicUrl = process.env.EDIGATOR_PUBLIC_URL?.replace(/\/$/, "");
  if (!local && withAccounts && !publicUrl) throw new Error("set EDIGATOR_PUBLIC_URL (e.g. https://edigator.example.com) when serving accounts beyond this machine");
  if (!local) process.env.EDIGATOR_REMOTE = "1"; // agents may then only add files from inside the projects folder

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", Number(process.env.EDIGATOR_TRUST_PROXY ?? 0)); // hops of reverse proxy in front (1 on Fly/Render/Railway), for req.ip
  // health check for the host's load balancer: before host validation, which would reject its internal Host header
  app.get("/healthz", async (_req, res) => {
    const checks = await cachedChecks();
    const ok = checks.every((c) => c.ok || c.optional);
    res.status(ok ? 200 : 503).json({ ok, checks: Object.fromEntries(checks.map((c) => [c.id, c.ok])) });
  });
  // DNS-rebinding protection, checked before any body is read
  const allowed = o.allowedHosts ?? process.env.EDIGATOR_ALLOWED_HOSTS?.split(",").filter(Boolean) ?? (publicUrl && !local ? [new URL(publicUrl).hostname] : undefined);
  app.use(allowed?.length ? hostHeaderValidation(allowed) : local ? localhostHostValidation() : (_q: Request, _s: Response, n: NextFunction) => n());
  app.use((_req, res, next) => {
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("referrer-policy", "same-origin");
    if (!local) res.setHeader("strict-transport-security", "max-age=31536000");
    next();
  });
  // CSRF: a browser request that changes something and carries our cookies must come from our own pages.
  // (Cookies are SameSite=Strict too; this also covers older browsers.) Agents use Bearer tokens and send no Origin.
  app.use((req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method) || !req.get("cookie")) return next();
    const origin = req.get("origin") ?? req.get("referer");
    let from = "";
    try { from = origin ? new URL(origin).host : req.get("host") ?? ""; } catch {} // "null" or junk: refused
    if (from !== req.get("host")) return res.status(403).json({ error: "cross-site request refused" });
    next();
  });

  const cookieOf = (req: Request, name: string) => {
    const v = req.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`))?.[1];
    return v ? decodeURIComponent(v) : undefined;
  };
  const bearer = (req: Request) => req.get("authorization")?.match(/^Bearer (.+)$/)?.[1];

  // Shared-token login (EDIGATOR_TOKEN): the token in the Authorization header (agents) or the session cookie (browser).
  app.post("/api/login", express.json(), (req, res) => {
    if (!token) return res.json({ ok: true, open: true });
    if (typeof req.body?.token !== "string" || !sameSecret(req.body.token, token)) return res.status(401).json({ error: "wrong token" });
    res.cookie("edigator", token, { httpOnly: true, sameSite: "strict", secure: !local, maxAge: 30 * 864e5 });
    res.json({ ok: true });
  });
  const tokenOk = (req: Request) => [bearer(req), cookieOf(req, "edigator")].some((t) => t && sameSecret(t, token));

  // Accounts (EDIGATOR_ACCOUNTS=1): a session cookie for the browser, a personal API key (edg_…) for agents.
  const SESSION = "edg_session";
  // browser session, a personal API key (edg_…), or an OAuth access token (edg_at_…) from a connector like claude.ai
  const userOf = (req: Request): accounts.User | null =>
    accounts.userBySession(cookieOf(req, SESSION)) ?? accounts.userByKey(bearer(req)) ?? oauth.userByAccessToken(bearer(req));
  const startSession = (res: Response, u: accounts.User) =>
    res.cookie(SESSION, accounts.createSession(u.id), { httpOnly: true, sameSite: "strict", secure: !local, maxAge: accounts.SESSION_DAYS * 864e5, path: "/" });
  const json = express.json({ limit: "16kb" });
  const send = (res: Response, e: any) => res.status(e?.status ?? 400).json({ error: e?.message ?? String(e) });
  app.post("/api/auth/signup", json, async (req, res) => {
    if (!withAccounts) return res.status(404).json({ error: "accounts are off" });
    try { const u = await accounts.signup(req.body?.email, req.body?.password); startSession(res, u); res.json({ user: u }); } catch (e) { send(res, e); }
  });
  app.post("/api/auth/login", json, async (req, res) => {
    if (!withAccounts) return res.status(404).json({ error: "accounts are off" });
    try { const u = await accounts.login(req.body?.email, req.body?.password, req.ip); startSession(res, u); res.json({ user: u }); } catch (e) { send(res, e); }
  });
  // Password reset: the same answer whether or not the email has an account, so it can't be used to find accounts.
  app.post("/api/auth/forgot", json, async (req, res) => {
    if (!withAccounts) return res.status(404).json({ error: "accounts are off" });
    try {
      accounts.throttle(`forgot-ip:${req.ip}`, 10);
      const r = accounts.createPasswordReset(req.body?.email);
      const base = publicUrl ?? `${req.protocol}://${req.get("host")}`; // without a public URL we're local-only (see above)
      if (r) await sendMail({ to: r.user.email, subject: "Reset your Edigator password",
        text: `Someone (hopefully you) asked to reset your Edigator password.\n\nChoose a new one here within ${accounts.RESET_MINUTES} minutes:\n${base}/app#/reset/${r.token}\n\nIf it wasn't you, ignore this email; your password stays the same.` });
      res.json({ ok: true });
    } catch (e) { send(res, e); }
  });
  app.post("/api/auth/reset", json, async (req, res) => {
    if (!withAccounts) return res.status(404).json({ error: "accounts are off" });
    try { const u = await accounts.resetPassword(req.body?.token, req.body?.password); startSession(res, u); res.json({ user: u }); } catch (e) { send(res, e); }
  });
  // Billing: the payment provider calls this when someone pays, renews or stops (see billing.ts).
  app.post("/api/billing/webhook", express.raw({ type: "*/*", limit: "1mb" }), (req, res) => {
    const r = billing.handleWebhook(req.body, req.get("x-signature"));
    res.status(r.status).json(r.body);
  });
  app.post("/api/auth/logout", (req, res) => {
    accounts.endSession(cookieOf(req, SESSION));
    res.clearCookie(SESSION, { path: "/" });
    res.json({ ok: true });
  });
  // Public: anyone can join a paid plan's waitlist from the pricing page.
  app.post("/api/waitlist", json, (req, res) => {
    try { accounts.joinWaitlist(req.body?.email, req.body?.plan); res.json({ ok: true }); } catch (e) { send(res, e); }
  });

  app.get("/api/session", (req, res) => {
    if (withAccounts) { const u = userOf(req); return res.json({ accounts: true, authRequired: true, ok: !!u, user: u }); }
    res.json({ accounts: false, authRequired: !!token, ok: !token || tokenOk(req), user: null });
  });
  /** Who is asking: res.locals.who is the user (accounts) or null (the local owner / shared-token holder). */
  const requireAuth = (req: Request, res: Response, next: NextFunction) => {
    if (withAccounts) {
      const u = userOf(req);
      if (!u) return res.status(401).json({ error: "login required" });
      res.locals.who = u satisfies Who;
      return next();
    }
    if (token && !tokenOk(req)) return res.status(401).json({ error: "login required" });
    res.locals.who = null;
    next();
  };
  // /files/<projectId>/…: only the owner's files
  const filesGuard = (req: Request, res: Response, next: NextFunction) => {
    const who: Who = res.locals.who;
    const pid = decodeURIComponent(req.path.split("/")[1] ?? "");
    if (who && !accounts.owns(who.id, pid)) return res.status(404).end();
    next();
  };

  const ai = createAiRouter(host === "127.0.0.1" && !withAccounts); // the ChatGPT sidebar is for the local owner only
  app.get(ai.callbackPath, ai.callback);
  app.use("/api/ai", requireAuth, express.json({ limit: "128kb" }), ai.router);
  app.use("/files", requireAuth, filesGuard, express.static(HOME, { dotfiles: "deny", index: false, fallthrough: false }));
  app.use("/api", requireAuth, express.json({ limit: "20mb" }), apiRouter(ai.brain));

  // OAuth 2.1 for MCP connectors (claude.ai "Add custom connector", Claude Desktop): /.well-known/*, /register, /authorize, /token
  const oauthOn = withAccounts && !!publicUrl;
  if (oauthOn) app.use(mcpAuthRouter({ provider: oauth.provider, issuerUrl: new URL(publicUrl), resourceServerUrl: new URL(`${publicUrl}/mcp`), resourceName: "Edigator" }));
  // an MCP client without a valid token is told where to sign in (RFC 9728)
  const mcpAuth = (req: Request, res: Response, next: NextFunction) => {
    if (oauthOn && !userOf(req)) res.setHeader("WWW-Authenticate", `Bearer resource_metadata="${getOAuthProtectedResourceMetadataUrl(new URL(`${publicUrl}/mcp`))}"`);
    requireAuth(req, res, next);
  };
  app.post("/mcp", mcpAuth, express.json({ limit: "20mb" }), async (req, res) => {
    // Stateless: a fresh server and transport per request.
    const server = buildMcpServer({ who: res.locals.who });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  for (const m of ["get", "delete"] as const) app[m]("/mcp", (_req, res) => res.status(405).json({ error: "use POST" }));

  app.use("/vendor/player", express.static(PLAYER, { index: false }));
  // the website (/, /pricing, /terms, /privacy) and the app (/app); "extensions" maps /pricing to pricing.html
  app.use(express.static(WEB, { extensions: ["html"], setHeaders: (res) => res.setHeader("Cache-Control", "no-cache") })); // always revalidate: it changes often
  return { app, host };
}

export function startHttp(port = Number(process.env.PORT ?? 7331), o: ServerOptions = {}) {
  const { app, host } = createApp(o);
  const server = app.listen(port, host);
  server.once("listening", () => {
    resumeRuns();
    const address = server.address();
    const boundPort = typeof address === "object" && address ? address.port : port;
    console.error(`edigator on http://${host === "::1" ? "[::1]" : host}:${boundPort}  (website: /, editor: /app, MCP: /mcp)${accountsOn() ? "  [accounts on]" : ""}`);
  });
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) { // pathToFileURL: paths with spaces
  startHttp().once("error", (error: NodeJS.ErrnoException) => {
    const hint = error.code === "EADDRINUSE" ? " Stop the process using that port before starting Edigator again." : "";
    console.error(`Edigator couldn’t start: ${error.message}.${hint}`);
    process.exitCode = 1;
  });
}
