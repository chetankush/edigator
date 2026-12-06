import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

const home = await mkdtemp(join(tmpdir(), "edigator-ai-"));
process.env.EDIGATOR_HOME = home;
const { createChatGptAuth } = await import("./chatgpt-auth.ts");
const { promptSchema, runAiTurn } = await import("./ai-editor.ts");
const { createProject, editShotCode, getProject, getShotCode, undo, upsertCodeScene } = await import("./ops.ts");

test.after(() => rm(home, { recursive: true, force: true }));

test("ChatGPT registers a public client, verifies OAuth, refreshes once and revokes on sign-out", async () => {
  const directory = join(home, "auth");
  const { privateKey, publicKey } = await generateKeyPair("RS256", { extractable: true });
  const jwk = { ...await exportJWK(publicKey), kid: "test", alg: "RS256" };
  const issuer = "https://auth.openai.com";
  const redirect = "http://127.0.0.1:7331/api/ai/auth/callback";
  const scope = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
  let params: URLSearchParams;
  let refreshes = 0;
  let revoked = false;

  const request: typeof fetch = async (input, options) => {
    const url = String(input);
    if (url === `${issuer}/.well-known/openid-configuration`) return Response.json({ issuer, jwks_uri: `${issuer}/keys`, revocation_endpoint: `${issuer}/revoke` });
    if (url === `${issuer}/keys`) return Response.json({ keys: [jwk] });
    const body = options?.body as URLSearchParams;
    assert.equal(body.get("client_id"), "oaiapp_test");
    if (url === `${issuer}/revoke`) {
      assert.equal(body.get("token"), "rotated-refresh");
      revoked = true;
      return new Response();
    }
    assert.equal(url, `${issuer}/api/accounts/oauth/token`);
    assert.equal(body.get("resource"), "https://api.openai.com/v1");
    if (body.get("grant_type") === "refresh_token") {
      assert.equal(body.get("refresh_token"), "first-refresh");
      refreshes++;
      return Response.json({ access_token: "refreshed", refresh_token: "rotated-refresh", expires_in: 3600 });
    }
    assert.equal(body.get("grant_type"), "authorization_code");
    assert.equal(body.get("redirect_uri"), redirect);
    assert.equal(createHash("sha256").update(body.get("code_verifier")!).digest("base64url"), params.get("code_challenge"));
    const token = await new SignJWT({ nonce: params.get("nonce"), email: "editor@example.test" })
      .setProtectedHeader({ alg: "RS256", kid: jwk.kid }).setSubject("account-id")
      .setIssuer(issuer).setAudience("oaiapp_test").setExpirationTime("5m").sign(privateKey);
    return Response.json({ access_token: "first", refresh_token: "first-refresh", expires_in: 1, scope, id_token: token });
  };

  const auth = createChatGptAuth({ directory, request });
  assert.deepEqual(await auth.status(), { state: "disconnected" });
  const started = await auth.start("demo", redirect);
  params = new URL(started.url).searchParams;
  assert.equal(params.get("client_id"), "dynamic_agent_client");
  assert.equal(params.get("agent_name_hint"), "Edigator");
  assert.equal(params.get("scope"), scope);
  assert.equal(params.get("redirect_uri"), redirect);
  assert.match(params.get("ext_agent_host_id")!, /^urn:uuid:/);
  const result = { state: started.state, code: "code", clientId: "oaiapp_test" };
  assert.equal(await auth.finish({ ...result, browserState: "other-browser" }), undefined);
  assert.deepEqual(await auth.finish({ ...result, browserState: started.state }), { projectId: "demo", outcome: "first-connected" });
  assert.equal(await auth.finish({ ...result, browserState: started.state }), undefined);
  assert.deepEqual(await auth.status(), { state: "connected", email: "editor@example.test" });
  assert.deepEqual(await Promise.all([auth.accessToken(), auth.accessToken()]), ["refreshed", "refreshed"]);
  assert.equal(refreshes, 1);
  assert.equal((await stat(join(directory, "chatgpt.json"))).mode & 0o777, 0o600);
  assert.deepEqual(await auth.disconnect(), { revoked: true });
  assert.equal(revoked, true);
  assert.deepEqual(Object.keys(JSON.parse(await readFile(join(directory, "chatgpt.json"), "utf8"))), ["hostId"]);
  assert.deepEqual(await auth.status(), { state: "disconnected" });
});

test("the sidebar applies an undoable title card in its project and rejects out-of-scope calls", async () => {
  const projectId = "sidebar-test";
  await createProject({ projectId, width: 640, height: 360 }, "test");
  await createProject({ projectId: "another", width: 640, height: 360 }, "test");
  let round = 0;
  const actions: string[] = [];
  const request: typeof fetch = async (input, options) => {
    assert.equal(new Headers(options?.headers).get("authorization"), "Bearer user-oauth-token");
    if (String(input).endsWith("/models")) return Response.json({ models: [{ visibility: "list", slug: "gpt-6.2-sol" }] });
    assert.equal(String(input), "https://api.openai.com/v1/responses");
    const payload = JSON.parse(String(options?.body));
    assert.equal(payload.store, false);
    assert.equal(payload.stream, true);
    assert.equal(payload.tools[0].type, "namespace");
    const exposed = payload.tools[0].tools;
    for (const name of ["create_code_scene", "get_shot_code", "edit_shot_code", "render_shot_stills", "undo"]) assert.ok(exposed.some((tool: { name: string }) => tool.name === name), name);
    assert.ok(exposed.every((tool: { parameters: { properties: object } }) => !Object.hasOwn(tool.parameters.properties, "projectId")));
    const base = { type: "function_call", namespace: "edigator" };
    const props = { shotId: "title", cartridgeId: "title-card", startFrame: 0, durationFrames: 90, props: { title: "Made in AI Editor" } };
    let output: object[];
    if (round++ === 0) {
      output = [
        { ...base, name: "insert_cartridge_shot", call_id: "bad", arguments: JSON.stringify({ ...props, projectId: "another" }) },
        { ...base, name: "delete_everything", call_id: "unavailable", arguments: "{}" },
        { ...base, name: "insert_cartridge_shot", call_id: "good", arguments: JSON.stringify(props) },
        { ...base, name: "insert_cartridge_shot", call_id: "good", arguments: JSON.stringify(props) },
      ];
    } else {
      const outputs = payload.input.filter((item: { type?: string }) => item.type === "function_call_output");
      assert.match(outputs.find((item: { call_id: string }) => item.call_id === "bad").output, /unexpected argument/i);
      assert.match(outputs.find((item: { call_id: string }) => item.call_id === "unavailable").output, /unavailable/i);
      assert.equal(JSON.parse(outputs.find((item: { call_id: string }) => item.call_id === "good").output).ok, true);
      output = [{ type: "message", content: [{ type: "output_text", text: "Added the title card." }] }];
    }
    const event = JSON.stringify({ type: "response.completed", response: { output } });
    return new Response(new ReadableStream({ start(controller) {
      const encoder = new TextEncoder();
      controller.enqueue(encoder.encode(`data: ${event.slice(0, 30)}`));
      controller.enqueue(encoder.encode(`${event.slice(30)}\r\n\r\n`));
      controller.close();
    } }));
  };
  const result = await runAiTurn(projectId, promptSchema.parse({ prompt: "Add a title card with Made in AI Editor" }), {
    request, accessToken: async () => "user-oauth-token", signal: new AbortController().signal,
    onAction: (label) => actions.push(label), onDownload: () => assert.fail("No export requested"),
  });
  assert.deepEqual(result, { text: "Added the title card." });
  assert.deepEqual(actions, ["Adding a shot"]);
  const edited = await getProject(projectId);
  assert.equal(edited.version, 1);
  assert.equal(edited.tracks.animation[0]?.props?.title, "Made in AI Editor");
  assert.equal((await getProject("another")).tracks.animation.length, 0);
  assert.equal((await undo(projectId, "test")).tracks.animation.length, 0);
});

test("shot code can be read and changed with exact find-and-replace edits", async () => {
  const projectId = "code-edit-test";
  await createProject({ projectId, width: 640, height: 360 }, "test");
  const htmlSource = `<template><div id="root" data-composition-id="s" data-width="640" data-height="360"><div id="bg" style="position:absolute;inset:0;background:radial-gradient(#ff2eba,#000)"></div></div><script>window.__timelines = window.__timelines || {}; window.__timelines["s"] = gsap.timeline({ paused: true });</script></template>`;
  await upsertCodeScene(projectId, { shotId: "s", startFrame: 0, durationFrames: 30, htmlSource });
  assert.equal((await getShotCode(projectId, "s")).htmlSource, htmlSource);
  await assert.rejects(editShotCode(projectId, "s", [{ oldText: "#000", newText: "#111" }, { oldText: "absolute", newText: "x" }, { oldText: "nope", newText: "" }]), /occurs 0 times/);
  assert.equal((await getShotCode(projectId, "s")).htmlSource, htmlSource, "a failed edit changes nothing");
  await editShotCode(projectId, "s", [{ oldText: "#ff2eba", newText: "#1b2a6b" }]);
  assert.match((await getShotCode(projectId, "s")).htmlSource, /radial-gradient\(#1b2a6b,#000\)/);
});
