// OAuth 2.1 for MCP clients (claude.ai custom connectors, Claude Desktop, Claude Code): dynamic client registration,
// authorization code + PKCE (S256), refresh tokens. The MCP SDK's mcpAuthRouter serves the endpoints and checks PKCE;
// this file stores clients, codes and tokens in the accounts database and sends the user to a consent page in the app.
// Tokens are stored hashed; an access token lasts an hour, a refresh token 30 days and rotates on use.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Response } from "express";
import type { OAuthServerProvider, AuthorizationParams } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { OAuthRegisteredClientsStore } from "@modelcontextprotocol/sdk/server/auth/clients.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { OAuthClientInformationFull, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { InvalidGrantError, InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import * as accounts from "./accounts.ts";

const ACCESS_SEC = 3600, REFRESH_SEC = 30 * 86400, CODE_SEC = 600, REQUEST_SEC = 900;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const now = () => Math.floor(Date.now() / 1000);

let ready = false;
function db() {
  const d = accounts.database();
  if (!ready) {
    d.exec(`CREATE TABLE IF NOT EXISTS oauth_clients (id TEXT PRIMARY KEY, info TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS oauth_requests (id TEXT PRIMARY KEY, client_id TEXT NOT NULL, params TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS oauth_codes (code TEXT PRIMARY KEY, client_id TEXT NOT NULL, user_id TEXT NOT NULL, challenge TEXT NOT NULL, redirect_uri TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS oauth_tokens (token TEXT PRIMARY KEY, kind TEXT NOT NULL, client_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);`);
    ready = true;
  }
  return d;
}

const clientsStore: OAuthRegisteredClientsStore = {
  getClient(id) {
    const r: any = db().prepare("SELECT info FROM oauth_clients WHERE id = ?").get(id);
    return r ? JSON.parse(r.info) : undefined;
  },
  registerClient(c) {
    const full = c as OAuthClientInformationFull; // the SDK has already set client_id
    db().prepare("INSERT INTO oauth_clients (id, info, created) VALUES (?, ?, ?)").run(full.client_id, JSON.stringify(full), Date.now());
    return full;
  },
};

function issue(clientId: string, userId: string): OAuthTokens {
  const access = `edg_at_${randomBytes(32).toString("base64url")}`, refresh = `edg_rt_${randomBytes(32).toString("base64url")}`;
  const put = db().prepare("INSERT INTO oauth_tokens (token, kind, client_id, user_id, expires) VALUES (?, ?, ?, ?, ?)");
  put.run(hash(access), "access", clientId, userId, now() + ACCESS_SEC);
  put.run(hash(refresh), "refresh", clientId, userId, now() + REFRESH_SEC);
  return { access_token: access, token_type: "Bearer", expires_in: ACCESS_SEC, refresh_token: refresh };
}

export const provider: OAuthServerProvider = {
  clientsStore,
  /** Park the request and send the browser to the consent page (which asks the user to log in first if needed). */
  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response) {
    const id = randomUUID();
    db().prepare("INSERT INTO oauth_requests (id, client_id, params, expires) VALUES (?, ?, ?, ?)").run(id, client.client_id, JSON.stringify(params), now() + REQUEST_SEC);
    res.redirect(302, `/app#/authorize/${id}`);
  },
  async challengeForAuthorizationCode(_client, code) {
    const r: any = db().prepare("SELECT challenge FROM oauth_codes WHERE code = ?").get(hash(code));
    if (!r) throw new InvalidGrantError("unknown authorization code");
    return r.challenge;
  },
  async exchangeAuthorizationCode(client, code, _verifier, redirectUri) {
    const d = db();
    const r: any = d.prepare("SELECT * FROM oauth_codes WHERE code = ?").get(hash(code));
    d.prepare("DELETE FROM oauth_codes WHERE code = ?").run(hash(code)); // single use, whatever happens next
    if (!r || r.client_id !== client.client_id || r.expires < now()) throw new InvalidGrantError("authorization code is invalid or expired");
    if (redirectUri && redirectUri !== r.redirect_uri) throw new InvalidGrantError("redirect_uri doesn't match");
    return issue(client.client_id, r.user_id);
  },
  async exchangeRefreshToken(client, refreshToken) {
    const d = db();
    const r: any = d.prepare("SELECT * FROM oauth_tokens WHERE token = ? AND kind = 'refresh'").get(hash(refreshToken));
    if (!r || r.client_id !== client.client_id || r.expires < now()) throw new InvalidGrantError("refresh token is invalid or expired");
    d.prepare("DELETE FROM oauth_tokens WHERE token = ?").run(hash(refreshToken)); // rotate
    return issue(client.client_id, r.user_id);
  },
  async verifyAccessToken(token) {
    const r: any = db().prepare("SELECT * FROM oauth_tokens WHERE token = ? AND kind = 'access' AND expires > ?").get(hash(token), now());
    if (!r) throw new InvalidTokenError("invalid or expired access token");
    return { token, clientId: r.client_id, scopes: [], expiresAt: r.expires, extra: { userId: r.user_id } } satisfies AuthInfo;
  },
  async revokeToken(client, { token }) {
    db().prepare("DELETE FROM oauth_tokens WHERE token = ? AND client_id = ?").run(hash(token), client.client_id);
  },
};

/** The user behind an OAuth access token, or null. */
export function userByAccessToken(token: string | undefined): accounts.User | null {
  if (!token?.startsWith("edg_at_")) return null;
  const r: any = db().prepare("SELECT user_id FROM oauth_tokens WHERE token = ? AND kind = 'access' AND expires > ?").get(hash(token), now());
  return r ? accounts.userById(r.user_id) : null;
}

/** What the consent page shows. */
export function pendingRequest(id: string) {
  const r: any = db().prepare("SELECT * FROM oauth_requests WHERE id = ? AND expires > ?").get(id, now());
  if (!r) return null;
  const client = clientsStore.getClient(r.client_id) as OAuthClientInformationFull | undefined;
  const p: AuthorizationParams = JSON.parse(r.params);
  return client ? { client, params: p, redirectHost: new URL(p.redirectUri).host } : null;
}

/** The signed-in user allowed (or denied) the request: where to send the browser next. */
export function decide(id: string, userId: string, allow: boolean): string {
  const req = pendingRequest(id);
  if (!req) throw Object.assign(new Error("This sign-in request has expired. Start connecting again from Claude."), { status: 400 });
  db().prepare("DELETE FROM oauth_requests WHERE id = ?").run(id);
  const to = new URL(req.params.redirectUri);
  if (req.params.state !== undefined) to.searchParams.set("state", req.params.state);
  if (!allow) { to.searchParams.set("error", "access_denied"); return to.href; }
  const code = randomBytes(32).toString("base64url");
  db().prepare("INSERT INTO oauth_codes (code, client_id, user_id, challenge, redirect_uri, expires) VALUES (?, ?, ?, ?, ?, ?)")
    .run(hash(code), req.client.client_id, userId, req.params.codeChallenge, req.params.redirectUri, now() + CODE_SEC);
  to.searchParams.set("code", code);
  return to.href;
}

/** Revoke every OAuth token a user has (shown in Settings as "Disconnect all apps"). */
export const revokeAll = (userId: string) => db().prepare("DELETE FROM oauth_tokens WHERE user_id = ?").run(userId).changes;
