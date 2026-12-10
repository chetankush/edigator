// Hosted mode (EDIGATOR_ACCOUNTS=1): sign-up, sessions, isolation between customers, API keys for agents,
// plan limits on export, and the public waitlist.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const home = mkdtempSync(join(tmpdir(), "edigator-accounts-"));
process.env.EDIGATOR_HOME = home;
process.env.EDIGATOR_ACCOUNTS = "1";
process.env.EDIGATOR_NO_TRANSCRIBE = "1";
const { startHttp } = await import("./server.ts");
const accounts = await import("./accounts.ts");
const { finishFilter } = await import("@editor/hyperframes-bridge/export");

const http = startHttp(0);
await new Promise((r) => http.once("listening", r));
const base = `http://127.0.0.1:${(http.address() as any).port}`;
test.after(() => http.close());

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
async function signup(email: string) {
  const r = await post("/api/auth/signup", { email, password: "correct horse battery" });
  assert.equal(r.status, 200, await r.clone().text());
  return { cookie: r.headers.get("set-cookie")!.split(";")[0], user: (await r.json()).user };
}

test("sign up, log in, log out; bad input and wrong passwords are refused", async () => {
  assert.equal((await post("/api/auth/signup", { email: "not-an-email", password: "longenough" })).status, 400);
  assert.equal((await post("/api/auth/signup", { email: "a@x.io", password: "short" })).status, 400);
  const { cookie } = await signup("ann@example.com");
  assert.equal((await post("/api/auth/signup", { email: "ANN@example.com", password: "another password" })).status, 409, "emails are case-insensitive");
  assert.match((await post("/api/auth/signup", { email: "zed@example.com", password: "correct horse battery" })).headers.get("set-cookie")!, /HttpOnly.*SameSite=Strict|SameSite=Strict.*HttpOnly/i);

  assert.equal((await fetch(`${base}/api/projects`)).status, 401, "no session, no API");
  assert.equal((await fetch(`${base}/mcp`, { method: "POST" })).status, 401);
  assert.equal((await fetch(`${base}/api/projects`, { headers: { cookie } })).status, 200);
  const s = await (await fetch(`${base}/api/session`, { headers: { cookie } })).json();
  assert.equal(s.user.email, "ann@example.com"); assert.equal(s.accounts, true);

  assert.equal((await post("/api/auth/login", { email: "ann@example.com", password: "wrong password" })).status, 401);
  const login = await post("/api/auth/login", { email: "ann@example.com", password: "correct horse battery" });
  assert.equal(login.status, 200);
  const c2 = login.headers.get("set-cookie")!.split(";")[0];
  await post("/api/auth/logout", {}, { cookie: c2 });
  assert.equal((await fetch(`${base}/api/projects`, { headers: { cookie: c2 } })).status, 401, "a logged-out session is dead");
  assert.equal((await fetch(`${base}/`)).status, 200, "the website is public");
  assert.equal((await fetch(`${base}/pricing`)).status, 200);
  assert.equal((await fetch(`${base}/app`)).status, 200);
  assert.equal((await fetch(`${base}/api/art-styles/paper-collage/library`, { headers: { cookie } })).status, 200, "style ids are not project ids");
});

test("customers never see each other's projects, files, jobs or keys", async () => {
  const a = await signup("alice@example.com");
  const b = await signup("bob@example.com");
  const mk = await post("/api/projects", { projectId: "alices-film", title: "Alice's film", width: 320, height: 180 }, { cookie: a.cookie });
  assert.equal(mk.status, 200, await mk.clone().text());

  const listA = await (await fetch(`${base}/api/projects`, { headers: { cookie: a.cookie } })).json();
  assert.deepEqual(listA.map((p: any) => [p.id, p.title]), [["alices-film", "Alice's film"]]);
  assert.deepEqual(await (await fetch(`${base}/api/projects`, { headers: { cookie: b.cookie } })).json(), []);
  for (const [method, path] of [["GET", "/api/projects/alices-film"], ["POST", "/api/projects/alices-film/undo"], ["POST", "/api/projects/alices-film/export"], ["GET", "/files/alices-film/project.json"], ["GET", "/api/projects/alices-film/events"]]) {
    const r = await fetch(base + path, { method, headers: { cookie: b.cookie, "content-type": "application/json" }, body: method === "POST" ? "{}" : undefined });
    assert.equal(r.status, 404, `${method} ${path} must look missing to Bob`);
  }
  assert.equal((await fetch(`${base}/files/alices-film/project.json`, { headers: { cookie: a.cookie } })).status, 200);
  assert.equal((await post("/api/projects", { projectId: "alices-film" }, { cookie: b.cookie })).status, 409, "no taking over a name");

  // API keys: shown once, work for MCP, scoped to their owner, revocable
  const key = await (await post("/api/keys", { name: "Claude Code" }, { cookie: b.cookie })).json();
  assert.match(key.key, /^edg_/);
  const keys = await (await fetch(`${base}/api/keys`, { headers: { cookie: b.cookie } })).json();
  assert.equal(keys.length, 1); assert.equal(keys[0].key, undefined, "the full key is never listed");
  assert.equal((await fetch(`${base}/api/keys/${key.id}`, { method: "DELETE", headers: { cookie: a.cookie } })).status, 404, "Alice can't revoke Bob's key");

  const client = new Client({ name: "test", version: "0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }));
  const call = async (name: string, args: object) => client.callTool({ name, arguments: args }) as Promise<any>;
  assert.equal((await call("create_project", { projectId: "bobs-cut", width: 320, height: 180 })).isError, undefined);
  assert.deepEqual(JSON.parse((await call("list_projects", {})).content[0].text).map((p: any) => p.id), ["bobs-cut"]);
  const peek = await call("get_project_context", { projectId: "alices-film" });
  assert.equal(peek.isError, true); assert.match(peek.content[0].text, /no project/);
  assert.equal((await call("undo", { projectId: "alices-film" })).isError, true);
  const steal = await call("add_asset", { projectId: "bobs-cut", assetId: "x", path: join(home, "alices-film", "project.json") });
  assert.equal(steal.isError, true, "no reading files out of someone else's project");
  await client.close();

  assert.equal((await fetch(`${base}/api/keys/${key.id}`, { method: "DELETE", headers: { cookie: b.cookie } })).status, 200);
  assert.equal((await fetch(`${base}/mcp`, { method: "POST", headers: { authorization: `Bearer ${key.key}` } })).status, 401, "a revoked key stops working");
});

test("the plan limits exports and shapes the picture", async () => {
  const c = await signup("carol@example.com");
  await post("/api/projects", { projectId: "carols", width: 320, height: 180 }, { cookie: c.cookie });
  const me = await (await fetch(`${base}/api/me`, { headers: { cookie: c.cookie } })).json();
  assert.equal(me.usage.plan.id, "free"); assert.equal(me.usage.exportsLimit, 3); assert.equal(me.usage.exportsUsed, 0);
  for (let i = 0; i < 3; i++) accounts.recordExport(c.user.id, "carols");
  const r = await post("/api/projects/carols/export", {}, { cookie: c.cookie });
  assert.equal(r.status, 402); assert.match((await r.json()).error, /Upgrade/);
  assert.ok(accounts.setPlan("carol@example.com", "pro"));
  assert.equal(accounts.exportAllowance({ ...c.user, plan: "pro" }).watermark, undefined);

  assert.equal(finishFilter(1080, { maxHeight: 720 }), "scale=-2:720");
  assert.equal(finishFilter(720, { maxHeight: 720 }), null, "never scales up or re-encodes for nothing");
  assert.match(finishFilter(720, { watermark: "Made with Edigator'; rm -rf /" })!, /^drawtext=text='Made with Edigator rm -rf ':/, "quotes and colons can't break out of the filter");
});

test("anyone can join a paid plan's waitlist, once per plan", async () => {
  assert.equal((await post("/api/waitlist", { email: "fan@example.com", plan: "pro" })).status, 200);
  assert.equal((await post("/api/waitlist", { email: "FAN@example.com", plan: "pro" })).status, 200);
  assert.equal((await post("/api/waitlist", { email: "fan@example.com", plan: "free" })).status, 400);
  assert.equal((await post("/api/waitlist", { email: "nope", plan: "team" })).status, 400);
  assert.deepEqual(accounts.waitlist().map((w: any) => [w.email, w.plan]), [["fan@example.com", "pro"]]);
});

test("deleting a project or closing an account removes everything, and only with the right password", async () => {
  const d = await signup("dana@example.com");
  for (const id of ["dana-one", "dana-two"]) assert.equal((await post("/api/projects", { projectId: id, width: 320, height: 180 }, { cookie: d.cookie })).status, 200);
  const other = await signup("eve@example.com");
  assert.equal((await fetch(`${base}/api/projects/dana-one`, { method: "DELETE", headers: { cookie: other.cookie } })).status, 404, "Eve can't delete Dana's project");
  assert.equal((await fetch(`${base}/api/projects/dana-one`, { method: "DELETE", headers: { cookie: d.cookie } })).status, 200);
  assert.equal((await fetch(`${base}/api/projects/dana-one`, { headers: { cookie: d.cookie } })).status, 404);
  assert.equal(existsSync(join(home, "dana-one")), false, "its folder is gone");

  assert.equal((await post("/api/me/delete", { password: "wrong" }, { cookie: d.cookie })).status, 401);
  assert.equal((await post("/api/me/delete", { password: "correct horse battery" }, { cookie: d.cookie })).status, 200);
  assert.equal(existsSync(join(home, "dana-two")), false);
  assert.equal((await fetch(`${base}/api/projects`, { headers: { cookie: d.cookie } })).status, 401, "the session died with the account");
  assert.equal((await post("/api/auth/login", { email: "dana@example.com", password: "correct horse battery" })).status, 401);
});
