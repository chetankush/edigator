// The hosted app (EDIGATOR_ACCOUNTS=1): password reset, CSRF, billing webhook, upload limits, the fair export queue,
// isolation of rendering and MCP between users, and OAuth 2.1 (DCR + PKCE) for MCP connectors such as claude.ai.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const port = await new Promise<number>((r) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as any).port; s.close(() => r(p)); }); });
const base = `http://127.0.0.1:${port}`;
const home = mkdtempSync(join(tmpdir(), "edigator-hosted-"));
Object.assign(process.env, { EDIGATOR_HOME: home, EDIGATOR_ACCOUNTS: "1", EDIGATOR_NO_TRANSCRIBE: "1", EDIGATOR_PUBLIC_URL: base, EDIGATOR_WEBHOOK_SECRET: "test-secret-not-real" });
const { startHttp } = await import("./server.ts");
const accounts = await import("./accounts.ts");
const { setMailer } = await import("./mailer.ts");
const { FairQueue, exportQueue } = await import("./queue.ts");
const mail: { to: string; text: string }[] = [];
setMailer(async (m) => { mail.push(m); });

const http = startHttp(port);
await new Promise((r) => http.once("listening", r));
test.after(() => http.close());

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
async function signup(email: string) {
  const r = await post("/api/auth/signup", { email, password: "correct horse battery" });
  assert.equal(r.status, 200, await r.clone().text());
  return { cookie: r.headers.get("set-cookie")!.split(";")[0], user: (await r.json()).user };
}
const get = (path: string, cookie: string) => fetch(base + path, { headers: { cookie } });

test("password reset: one-time emailed link, no account enumeration, old sessions end", async () => {
  const u = await signup("reset@example.com");
  assert.equal((await post("/api/auth/forgot", { email: "nobody@example.com" })).status, 200, "same answer for unknown emails");
  assert.equal(mail.length, 0);
  assert.equal((await post("/api/auth/forgot", { email: "reset@example.com" })).status, 200);
  assert.equal(mail.length, 1); assert.equal(mail[0].to, "reset@example.com");
  const token = mail[0].text.match(/#\/reset\/([\w-]+)/)![1];
  assert.ok(mail[0].text.includes(`${base}/app#/reset/`), "the link uses EDIGATOR_PUBLIC_URL");

  assert.equal((await post("/api/auth/reset", { token, password: "short" })).status, 400);
  const r = await post("/api/auth/reset", { token, password: "a brand new password" });
  assert.equal(r.status, 200);
  assert.equal((await get("/api/projects", u.cookie)).status, 401, "sessions from before the reset are logged out");
  assert.equal((await post("/api/auth/reset", { token, password: "another new password" })).status, 400, "the link works once");
  assert.equal((await post("/api/auth/login", { email: "reset@example.com", password: "a brand new password" })).status, 200);
  for (let i = 0; i < 3; i++) await post("/api/auth/forgot", { email: "reset@example.com" });
  assert.equal((await post("/api/auth/forgot", { email: "reset@example.com" })).status, 429, "reset emails are rate limited");
});

test("CSRF: cookie requests from another site are refused; agents with tokens are unaffected", async () => {
  const u = await signup("csrf@example.com");
  assert.equal((await post("/api/projects", { projectId: "csrf-a" }, { cookie: u.cookie, origin: "https://evil.example" })).status, 403);
  assert.equal((await post("/api/projects", { projectId: "csrf-a" }, { cookie: u.cookie, origin: "null" })).status, 403);
  assert.equal((await post("/api/projects", { projectId: "csrf-a" }, { cookie: u.cookie, origin: base })).status, 200);
});

test("billing webhook: signed events move the plan; bad signatures and replays do nothing", async () => {
  const u = await signup("payer@example.com");
  const send = (event: object, secret = "test-secret-not-real") => {
    const raw = JSON.stringify(event);
    return fetch(`${base}/api/billing/webhook`, { method: "POST", headers: { "content-type": "application/json", "x-signature": createHmac("sha256", secret).update(raw).digest("hex") }, body: raw });
  };
  const paid = { meta: { event_name: "subscription_created", custom_data: { user_id: u.user.id } }, data: { id: "sub_1", attributes: { status: "active", user_email: "payer@example.com", created_at: "2026-12-11T00:00:00Z" } } };
  assert.equal((await send(paid, "wrong-secret")).status, 401);
  assert.equal(accounts.userById(u.user.id)!.plan, "free");
  assert.equal((await send(paid)).status, 200);
  assert.equal(accounts.userById(u.user.id)!.plan, "pro");
  assert.deepEqual(await (await send(paid)).json(), { duplicate: true });
  const ended = { meta: { event_name: "subscription_expired", custom_data: { user_id: u.user.id } }, data: { id: "sub_1", attributes: { status: "expired", updated_at: "2027-01-11T00:00:00Z" } } };
  assert.equal((await send(ended)).status, 200);
  assert.equal(accounts.userById(u.user.id)!.plan, "free");
  assert.deepEqual(await (await send({ meta: { event_name: "license_key_created" }, data: {} })).json(), { ignored: "license_key_created" });
});

test("uploads: allowed types only, per-plan size cap, storage quota, nothing left behind", async () => {
  const u = await signup("uploader@example.com");
  await post("/api/projects", { projectId: "up-a", width: 320, height: 180 }, { cookie: u.cookie });
  const up = (name: string, bytes: number, headers: Record<string, string> = {}) =>
    fetch(`${base}/api/projects/up-a/upload?name=${encodeURIComponent(name)}`, { method: "POST", headers: { cookie: u.cookie, ...headers }, body: randomBytes(bytes) });
  const bad = await up("evil.sh", 10);
  assert.equal(bad.status, 400); assert.match((await bad.json()).error, /unsupported file type/);
  assert.equal((await up("../../escape.png", 10)).status, 200, "names are rewritten, never used as paths");

  const free = accounts.PLANS.free;
  const big = await fetch(`${base}/api/projects/up-a/upload?name=big.mp4`, { method: "POST", headers: { cookie: u.cookie, "content-length": String(free.maxUploadMB * 1e6 + 1) }, body: randomBytes(16), duplex: "half" } as any).catch(() => null);
  assert.ok(!big || big.status === 413, "a declared size over the cap is refused before reading");

  const old = { ...free };
  Object.assign(free, { maxUploadMB: 0.001 }); // 1 kB cap for the test
  try {
    assert.equal((await up("a.png", 2000)).status, 413, "the stream is counted too");
    const media = await import("node:fs").then((fs) => fs.readdirSync(join(home, "up-a", "media")));
    assert.deepEqual(media.filter((f) => f.startsWith("a-")), [], "the half-written file was removed");
    Object.assign(free, { maxUploadMB: 100, storageMB: 0.000001 });
    const full = await up("b.png", 10);
    assert.equal(full.status, 413); assert.match((await full.json()).error, /storage .* is full/);
  } finally { Object.assign(free, old); }
});

test("the export queue is fair: a global limit, one running job per user, arrival order otherwise", async () => {
  const q = new FairQueue(2);
  const order: string[] = [];
  const job = async (who: string, tag: string) => { const release = await q.slot(who); order.push(`start ${tag}`); await new Promise((r) => setTimeout(r, 5)); release(); };
  await Promise.all([job("ann", "a1"), job("ann", "a2"), job("ann", "a3"), job("bob", "b1"), job("cat", "c1")]);
  assert.deepEqual(order.slice(0, 3), ["start a1", "start b1", "start c1"], "Bob and Cat don't wait behind Ann's queue");
  assert.deepEqual(q.stats, { running: 0, waiting: 0 });
});

test("exports count when queued, so parallel requests can't beat the Free limit; others can't render your project", async () => {
  const a = await signup("racer@example.com");
  const b = await signup("snoop@example.com");
  await post("/api/projects", { projectId: "race", width: 320, height: 180 }, { cookie: a.cookie });
  const hold = await exportQueue.slot(a.user.id); // keep this user's exports queued while we count
  const codes = await Promise.all(Array.from({ length: 5 }, () => post("/api/projects/race/export", {}, { cookie: a.cookie }).then((r) => r.status)));
  assert.equal(codes.filter((c) => c === 200).length, accounts.PLANS.free.exportsPerMonth);
  assert.equal(codes.filter((c) => c === 402).length, 5 - accounts.PLANS.free.exportsPerMonth);
  assert.equal(accounts.exportsThisMonth(a.user.id), 3);
  hold();
  await new Promise((r) => setTimeout(r, 1500)); // the empty project's exports fail...
  assert.equal(accounts.exportsThisMonth(a.user.id), 0, "...and failed exports don't count");

  for (const [method, path] of [["POST", "/api/projects/race/shots/x/stills"], ["POST", "/api/projects/race/upload?name=a.png"], ["POST", "/api/projects/race/check"], ["GET", "/files/race/exports/"]])
    assert.equal((await fetch(base + path, { method, headers: { cookie: b.cookie } })).status, 404, `${method} ${path}`);
  const key = await (await post("/api/keys", { name: "t" }, { cookie: b.cookie })).json();
  const client = new Client({ name: "t", version: "0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }));
  for (const [name, args] of [["trigger_export", { projectId: "race" }], ["render_shot_stills", { projectId: "race", shotId: "x" }], ["check_project", { projectId: "race" }]] as const)
    assert.equal(((await client.callTool({ name, arguments: args })) as any).isError, true, name);
  await client.close();
});

test("OAuth 2.1 for MCP connectors: discovery, registration, consent, PKCE, tokens scoped to the user, refresh", async () => {
  const u = await signup("connector@example.com");
  await post("/api/projects", { projectId: "mine", width: 320, height: 180 }, { cookie: u.cookie });
  const other = await signup("stranger@example.com");
  await post("/api/projects", { projectId: "theirs", width: 320, height: 180 }, { cookie: other.cookie });

  const unauth = await fetch(`${base}/mcp`, { method: "POST" });
  assert.equal(unauth.status, 401);
  assert.match(unauth.headers.get("www-authenticate")!, /resource_metadata=".*\/\.well-known\/oauth-protected-resource\/mcp"/);
  const prm = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json();
  assert.equal(prm.resource, `${base}/mcp`);
  const meta = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
  assert.deepEqual(meta.code_challenge_methods_supported, ["S256"]);

  const redirect = "https://claude.ai/api/mcp/auth_callback";
  const reg = await (await post("/register", { client_name: "Claude", redirect_uris: [redirect], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] })).json();
  assert.ok(reg.client_id);

  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const q = new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: "S256", state: "xyz" });
  const auth = await fetch(`${base}/authorize?${q}`, { redirect: "manual" });
  assert.equal(auth.status, 302);
  const reqId = auth.headers.get("location")!.match(/#\/authorize\/([\w-]+)/)![1];
  assert.equal((await fetch(`${base}/authorize?${new URLSearchParams({ ...Object.fromEntries(q), redirect_uri: "https://evil.example/cb" })}`, { redirect: "manual" })).status, 400, "unregistered redirect URIs are refused");

  assert.equal((await get(`/api/oauth/request/${reqId}`, "")).status, 401, "consent needs a signed-in user");
  assert.equal((await (await get(`/api/oauth/request/${reqId}`, u.cookie)).json()).clientName, "Claude");
  const { redirect: back } = await (await post("/api/oauth/decide", { id: reqId, allow: true }, { cookie: u.cookie })).json();
  const cb = new URL(back);
  assert.equal(cb.origin + cb.pathname, redirect); assert.equal(cb.searchParams.get("state"), "xyz");
  const code = cb.searchParams.get("code")!;

  const token = (body: Record<string, string>) => fetch(`${base}/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) });
  assert.equal((await token({ grant_type: "authorization_code", code, code_verifier: "wrong-verifier-wrong-verifier-wrong-verifier", client_id: reg.client_id, redirect_uri: redirect })).status, 400, "PKCE: the wrong verifier fails");
  const t = await (await token({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: reg.client_id, redirect_uri: redirect })).json();
  // (the wrong verifier above was refused before the code was spent)
  assert.match(t.access_token, /^edg_at_/); assert.match(t.refresh_token, /^edg_rt_/);
  assert.equal((await token({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: reg.client_id, redirect_uri: redirect })).status, 400, "codes are single use");

  const mcp = async (accessToken: string) => {
    const c = new Client({ name: "claude.ai", version: "0" });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${accessToken}` } } }));
    return c;
  };
  const c = await mcp(t.access_token);
  assert.deepEqual(JSON.parse(((await c.callTool({ name: "list_projects", arguments: {} })) as any).content[0].text).map((p: any) => p.id), ["mine"]);
  assert.equal(((await c.callTool({ name: "get_project_context", arguments: { projectId: "theirs" } })) as any).isError, true);
  await c.close();

  const t2 = await (await token({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: reg.client_id })).json();
  assert.match(t2.access_token, /^edg_at_/);
  assert.equal((await token({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: reg.client_id })).status, 400, "refresh tokens rotate");

  assert.equal((await post("/api/oauth/revoke-all", {}, { cookie: u.cookie })).status, 200);
  assert.equal((await fetch(`${base}/mcp`, { method: "POST", headers: { authorization: `Bearer ${t2.access_token}` } })).status, 401, "revoked in Settings");

  // denying sends the user back with access_denied
  const auth2 = await fetch(`${base}/authorize?${q}`, { redirect: "manual" });
  const id2 = auth2.headers.get("location")!.match(/#\/authorize\/([\w-]+)/)![1];
  const denied = new URL((await (await post("/api/oauth/decide", { id: id2, allow: false }, { cookie: u.cookie })).json()).redirect);
  assert.equal(denied.searchParams.get("error"), "access_denied");
});

test("health endpoint answers without auth or a matching Host", async () => {
  const r = await fetch(`${base}/healthz`, { headers: { host: "10.0.0.5:8080" } });
  assert.ok([200, 503].includes(r.status));
  assert.equal(typeof (await r.json()).checks.ffmpeg, "boolean");
});
