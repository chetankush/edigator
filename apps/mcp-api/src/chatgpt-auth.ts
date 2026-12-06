import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createRemoteJWKSet, customFetch, jwtVerify } from "jose";
import { z } from "zod";

const ISSUER = "https://auth.openai.com";
export const CHATGPT_RESOURCE = "https://api.openai.com/v1";
const PLAN_SCOPE = "chatgpt.tokens.use.direct";
const SCOPES = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`;
const DYNAMIC_CLIENT = "dynamic_agent_client";
export const SIGN_IN_WINDOW = 10 * 60_000;

const accountSchema = z.object({
  clientId: z.string(), subject: z.string(), email: z.string().optional(), idToken: z.string(),
  accessToken: z.string(), refreshToken: z.string().optional(), expires: z.number(), scopes: z.array(z.string()),
});
const recordSchema = z.object({ hostId: z.string(), account: accountSchema.optional() });
const tokenSchema = z.object({
  access_token: z.string().min(1), id_token: z.string().min(1).optional(),
  refresh_token: z.string().min(1).optional(), expires_in: z.number().positive(), scope: z.string().optional(),
});
type Account = z.infer<typeof accountSchema>;
type AccountRecord = z.infer<typeof recordSchema>;
type TokenResponse = z.infer<typeof tokenSchema>;
type Attempt = { state: string; nonce: string; verifier: string; redirectUri: string; projectId: string; expires: number; previous?: Account };

export class AiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const tokenDetails = (tokens: TokenResponse, scopes: string[] = []) => ({
  accessToken: tokens.access_token,
  refreshToken: tokens.refresh_token,
  expires: Date.now() + tokens.expires_in * 1000,
  scopes: tokens.scope?.split(/\s+/).filter(Boolean) ?? scopes,
});

export function createChatGptAuth({ directory = join(homedir(), ".config", "edigator"), request = fetch } = {}) {
  const path = join(directory, "chatgpt.json");
  let pending: Attempt | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let discovery: Promise<{ jwks: ReturnType<typeof createRemoteJWKSet>; revokeUrl: string }> | undefined;

  function serialize<T>(fn: () => Promise<T>): Promise<T> {
    const task = queue.then(fn);
    queue = task.catch(() => {});
    return task;
  }

  async function read(): Promise<AccountRecord | undefined> {
    try { return recordSchema.parse(JSON.parse(await readFile(path, "utf8"))); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw new AiError("Edigator couldn’t read its saved ChatGPT connection.", 500);
    }
  }

  async function save(record: AccountRecord) {
    const temp = `${path}.${randomUUID()}.tmp`;
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await writeFile(temp, JSON.stringify(record), { mode: 0o600, flag: "wx" });
      await rename(temp, path);
    } catch {
      await rm(temp, { force: true }).catch(() => {});
      throw new AiError("Edigator couldn’t save its ChatGPT connection on this Mac.", 500);
    }
  }

  function metadata() {
    discovery ??= (async () => {
      const res = await request(`${ISSUER}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(15_000), redirect: "error" });
      if (!res.ok) throw new Error("OpenAI discovery failed");
      const { issuer, jwks_uri: jwks, revocation_endpoint: revokeUrl } = await res.json();
      if (issuer !== ISSUER || new URL(jwks).origin !== ISSUER || new URL(revokeUrl).origin !== ISSUER) throw new Error("Unexpected OpenAI metadata");
      return { jwks: createRemoteJWKSet(new URL(jwks), { [customFetch]: request }), revokeUrl };
    })().catch((error) => { discovery = undefined; throw error; });
    return discovery;
  }

  async function exchange(params: Record<string, string>) {
    const res = await request(`${ISSUER}/api/accounts/oauth/token`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
      body: new URLSearchParams({ ...params, resource: CHATGPT_RESOURCE }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (data.error === "invalid_grant") throw new AiError("Your ChatGPT sign-in expired. Connect again to continue.", 401);
      throw new AiError("ChatGPT couldn’t authorize Edigator. Try signing in again.", 502);
    }
    return tokenSchema.parse(data);
  }

  return {
    async status() {
      const { account } = await read() ?? {};
      const email = account?.email;
      if (!account) return { state: "disconnected" as const };
      if (!account.scopes.includes(PLAN_SCOPE)) return { state: "permission-required" as const, email };
      if (account.expires <= Date.now() && !account.refreshToken) return { state: "expired" as const, email };
      return { state: "connected" as const, email };
    },

    start(projectId: string, redirectUri: string) {
      return serialize(async () => {
        let record = await read();
        if (!record) {
          record = { hostId: `urn:uuid:${randomUUID()}` };
          await save(record);
        }
        const previous = record.account;
        const secret = () => randomBytes(32).toString("base64url");
        const attempt = { state: secret(), nonce: secret(), verifier: secret(), redirectUri, projectId, expires: Date.now() + SIGN_IN_WINDOW, previous };
        pending = attempt;
        const url = new URL(`${ISSUER}/api/accounts/authorize`);
        url.search = new URLSearchParams({
          client_id: previous?.clientId ?? DYNAMIC_CLIENT,
          ...(previous ? { id_token_hint: previous.idToken } : { agent_name_hint: "Edigator" }),
          ext_agent_host_id: record.hostId, response_type: "code", redirect_uri: redirectUri,
          scope: SCOPES, resource: CHATGPT_RESOURCE, state: attempt.state, nonce: attempt.nonce,
          code_challenge_method: "S256", code_challenge: createHash("sha256").update(attempt.verifier).digest("base64url"),
        }).toString();
        return { url: url.href, state: attempt.state };
      });
    },

    finish(callback: { state?: string; browserState?: string; code?: string; clientId?: string; error?: string }) {
      return serialize(async () => {
        const attempt = pending;
        if (!attempt || attempt.state !== callback.state || attempt.state !== callback.browserState || attempt.expires < Date.now()) return undefined;
        pending = undefined;
        const { projectId, previous } = attempt;
        if (callback.error) return { projectId, outcome: callback.error === "access_denied" ? "cancelled" : "failed" };
        const clientId = callback.clientId ?? previous?.clientId;
        if (!callback.code || !clientId || clientId === DYNAMIC_CLIENT || (previous && clientId !== previous.clientId)) return { projectId, outcome: "failed" };
        try {
          const tokens = await exchange({ grant_type: "authorization_code", client_id: clientId, code: callback.code, code_verifier: attempt.verifier, redirect_uri: attempt.redirectUri });
          if (!tokens.id_token) throw new Error("Missing ID token");
          const { jwks } = await metadata();
          const { payload } = await jwtVerify(tokens.id_token, jwks, { issuer: ISSUER, audience: clientId, requiredClaims: ["exp", "sub", "nonce"] });
          if (payload.nonce !== attempt.nonce || typeof payload.sub !== "string" || (previous && previous.subject !== payload.sub)) throw new Error("Unexpected account");
          const record = await read();
          if (!record) throw new Error("Missing registration host");
          const details = tokenDetails(tokens);
          const email = typeof payload.email === "string" ? payload.email : undefined;
          await save({ ...record, account: { clientId, subject: payload.sub, email, idToken: tokens.id_token, ...details } });
          const outcome = details.scopes.includes(PLAN_SCOPE) ? (previous ? "connected" : "first-connected") : "permission-required";
          return { projectId, outcome };
        } catch {
          return { projectId, outcome: "failed" };
        }
      });
    },

    accessToken() {
      return serialize(async () => {
        const record = await read();
        const account = record?.account;
        if (!record || !account) throw new AiError("Connect your ChatGPT account to use AI Editor.", 401);
        if (!account.scopes.includes(PLAN_SCOPE)) throw new AiError("Reconnect and allow Edigator to use your ChatGPT plan.", 403);
        if (account.expires > Date.now() + 60_000) return account.accessToken;
        if (!account.refreshToken) throw new AiError("Your ChatGPT sign-in expired. Connect again to continue.", 401);
        let tokens: TokenResponse;
        try {
          tokens = await exchange({ grant_type: "refresh_token", client_id: account.clientId, refresh_token: account.refreshToken });
        } catch (error) {
          if (error instanceof AiError && error.status === 401) await save({ ...record, account: { ...account, accessToken: "", refreshToken: undefined, expires: 0 } });
          throw error;
        }
        const details = tokenDetails(tokens, account.scopes);
        await save({ ...record, account: { ...account, ...details } });
        if (!details.scopes.includes(PLAN_SCOPE)) throw new AiError("Reconnect and allow Edigator to use your ChatGPT plan.", 403);
        return details.accessToken;
      });
    },

    disconnect() {
      return serialize(async () => {
        pending = undefined;
        const record = await read();
        const account = record?.account;
        if (!record || !account) return { revoked: true };
        let revoked = !account.refreshToken;
        if (account.refreshToken) {
          try {
            const { revokeUrl } = await metadata();
            const revoke = () => request(revokeUrl, {
              method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
              body: new URLSearchParams({ token: account.refreshToken!, token_type_hint: "refresh_token", client_id: account.clientId }),
            });
            const response = await revoke().catch(() => null);
            if (!response || response.status >= 500) {
              await new Promise((resolve) => setTimeout(resolve, 350));
              revoked = (await revoke()).ok;
            } else revoked = response.ok;
          } catch { /* report unconfirmed revocation while removing the local session */ }
        }
        await save({ hostId: record.hostId });
        return { revoked };
      });
    },
  };
}
