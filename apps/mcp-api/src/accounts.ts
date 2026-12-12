// Accounts, sessions, API keys, project ownership, plans and the waitlist, in one SQLite file
// (Node's built-in node:sqlite). Used when EDIGATOR_ACCOUNTS=1 (hosted); the waitlist always works.
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { HOME } from "./store.ts";

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export type PlanId = "free" | "pro" | "team" | "enterprise";
export interface Plan { id: PlanId; title: string; exportsPerMonth: number; maxHeight: number; watermark: boolean; maxUploadMB: number; storageMB: number; /** longest documentary script, in characters (about 900 make a minute of narration) */ docMaxChars: number }
// shortcut: Team/Enterprise limits (and all storage sizes) are placeholders until pricing is final; change them here.
export const PLANS: Record<PlanId, Plan> = {
  free: { id: "free", title: "Free", exportsPerMonth: 3, maxHeight: 720, watermark: true, maxUploadMB: 500, storageMB: 2_000, docMaxChars: 5_400 },
  pro: { id: "pro", title: "Pro", exportsPerMonth: 50, maxHeight: 1080, watermark: false, maxUploadMB: 4_000, storageMB: 50_000, docMaxChars: 30_000 },
  team: { id: "team", title: "Team", exportsPerMonth: 200, maxHeight: 2160, watermark: false, maxUploadMB: 4_000, storageMB: 200_000, docMaxChars: 30_000 },
  enterprise: { id: "enterprise", title: "Enterprise", exportsPerMonth: 100_000, maxHeight: 2160, watermark: false, maxUploadMB: 10_000, storageMB: 1_000_000, docMaxChars: 30_000 },
};

export interface User { id: string; email: string; plan: PlanId; created: number }
export class AuthError extends Error { status = 401; }
export class LimitError extends Error { status = 402; }

export const SESSION_DAYS = 30;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

let db: DatabaseSync | null = null;
function open(): DatabaseSync {
  if (db) return db;
  mkdirSync(HOME, { recursive: true });
  db = new DatabaseSync(process.env.EDIGATOR_DB ?? join(HOME, "edigator.db"));
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, pass TEXT NOT NULL, plan TEXT NOT NULL DEFAULT 'free', created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS api_keys (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, key TEXT NOT NULL UNIQUE, prefix TEXT NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL, last_used INTEGER);
    CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS exports (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, project_id TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS waitlist (email TEXT NOT NULL, plan TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (email, plan));
    CREATE TABLE IF NOT EXISTS password_resets (token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS billing_events (id TEXT PRIMARY KEY, at INTEGER NOT NULL);`);
  return db;
}
/** The shared database, for modules that keep their own tables in it (OAuth). */
export const database = () => open();
/** For tests: drop the open handle so a new EDIGATOR_DB is used. */
export function closeDb() { db?.close(); db = null; }

async function hashPassword(pw: string) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("hex")}$${(await scryptAsync(pw, salt, 64)).toString("hex")}`;
}
async function checkPassword(pw: string, stored: string) {
  const [, salt, want] = stored.split("$");
  const got = await scryptAsync(pw, Buffer.from(salt, "hex"), 64);
  return timingSafeEqual(got, Buffer.from(want, "hex"));
}
const toUser = (r: any): User => ({ id: r.id, email: r.email, plan: r.plan, created: r.created });

export function normEmail(email: unknown): string {
  const e = String(email ?? "").trim().toLowerCase();
  if (!EMAIL.test(e)) throw Object.assign(new Error("Enter a valid email address."), { status: 400 });
  return e;
}

export async function signup(email: unknown, password: unknown): Promise<User> {
  const e = normEmail(email);
  const pw = String(password ?? "");
  if (pw.length < 8 || pw.length > 200) throw Object.assign(new Error("Use a password of at least 8 characters."), { status: 400 });
  const d = open();
  if (d.prepare("SELECT 1 FROM users WHERE email = ?").get(e)) throw Object.assign(new Error("An account with this email already exists. Log in instead."), { status: 409 });
  const u = { id: `u_${randomUUID().replace(/-/g, "").slice(0, 16)}`, email: e, plan: "free" as PlanId, created: Date.now() };
  d.prepare("INSERT INTO users (id, email, pass, plan, created) VALUES (?, ?, ?, ?, ?)").run(u.id, u.email, await hashPassword(pw), u.plan, u.created);
  return u;
}

// shortcut: in-memory throttles (per email, per IP), fine for one server; move to the DB when running several.
const fails = new Map<string, { n: number; until: number }>();
const tooMany = () => Object.assign(new Error("Too many attempts. Try again in a few minutes."), { status: 429 });
/** Count one attempt against key; throws 429 once more than `max` fall inside the window. */
export function throttle(key: string, max: number, windowMs = 10 * 60_000) {
  const f = fails.get(key), now = Date.now();
  const live = f && f.until > now;
  const n = (live ? f.n : 0) + 1;
  fails.set(key, { n, until: live ? f.until : now + windowMs });
  if (n > max) throw tooMany();
}
export async function login(email: unknown, password: unknown, ip = ""): Promise<User> {
  const e = String(email ?? "").trim().toLowerCase();
  const f = fails.get(e);
  if (f && f.n >= 5 && f.until > Date.now()) throw tooMany();
  if (ip) throttle(`ip:${ip}`, 30); // one address trying many emails
  const r: any = open().prepare("SELECT * FROM users WHERE email = ?").get(e);
  const good = r ? await checkPassword(String(password ?? ""), r.pass) : (await hashPassword("x"), false); // same work either way
  if (!good) {
    const n = (f && f.until > Date.now() ? f.n : 0) + 1;
    fails.set(e, { n, until: Date.now() + 10 * 60_000 });
    throw new AuthError("That email and password don't match.");
  }
  fails.delete(e);
  return toUser(r);
}

export function createSession(userId: string): string {
  const token = randomBytes(32).toString("base64url");
  open().prepare("INSERT INTO sessions (token, user_id, expires) VALUES (?, ?, ?)").run(hash(token), userId, Date.now() + SESSION_DAYS * 864e5);
  return token;
}
export function userBySession(token: string | undefined): User | null {
  if (!token) return null;
  const r: any = open().prepare("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires > ?").get(hash(token), Date.now());
  return r ? toUser(r) : null;
}
export function userById(id: string): User | null {
  const r: any = open().prepare("SELECT * FROM users WHERE id = ?").get(id);
  return r ? toUser(r) : null;
}
export function endSession(token: string | undefined) {
  if (token) open().prepare("DELETE FROM sessions WHERE token = ?").run(hash(token));
}

// ---- password reset: a one-time link, valid 30 minutes ----
export const RESET_MINUTES = 30;
/** The raw token to email, or null when no account has this email (callers answer the same either way). */
export function createPasswordReset(email: unknown): { token: string; user: User } | null {
  const e = normEmail(email);
  throttle(`reset:${e}`, 3, 60 * 60_000);
  const r: any = open().prepare("SELECT * FROM users WHERE email = ?").get(e);
  if (!r) return null;
  const token = randomBytes(32).toString("base64url");
  open().prepare("INSERT INTO password_resets (token, user_id, expires) VALUES (?, ?, ?)").run(hash(token), r.id, Date.now() + RESET_MINUTES * 60_000);
  return { token, user: toUser(r) };
}
/** Set a new password with a reset token; every reset link and session of that user ends. */
export async function resetPassword(token: unknown, password: unknown): Promise<User> {
  const pw = String(password ?? "");
  if (pw.length < 8 || pw.length > 200) throw Object.assign(new Error("Use a password of at least 8 characters."), { status: 400 });
  const d = open();
  const r: any = d.prepare("SELECT u.* FROM password_resets p JOIN users u ON u.id = p.user_id WHERE p.token = ? AND p.expires > ?").get(hash(String(token ?? "")), Date.now());
  if (!r) throw Object.assign(new Error("This reset link has expired or was already used. Ask for a new one."), { status: 400 });
  d.prepare("UPDATE users SET pass = ? WHERE id = ?").run(await hashPassword(pw), r.id);
  d.prepare("DELETE FROM password_resets WHERE user_id = ?").run(r.id);
  d.prepare("DELETE FROM sessions WHERE user_id = ?").run(r.id);
  return toUser(r);
}

export function createKey(userId: string, name: unknown) {
  const label = String(name ?? "").trim().slice(0, 60) || "My agent";
  const key = `edg_${randomBytes(24).toString("base64url")}`;
  const row = { id: `k_${randomUUID().slice(0, 8)}`, prefix: key.slice(0, 10), name: label, created: Date.now() };
  open().prepare("INSERT INTO api_keys (id, user_id, key, prefix, name, created) VALUES (?, ?, ?, ?, ?, ?)").run(row.id, userId, hash(key), row.prefix, row.name, row.created);
  return { ...row, key }; // the only time the full key is shown
}
export const listKeys = (userId: string) =>
  open().prepare("SELECT id, prefix, name, created, last_used AS lastUsed FROM api_keys WHERE user_id = ? ORDER BY created DESC").all(userId);
export function revokeKey(userId: string, keyId: string) {
  return open().prepare("DELETE FROM api_keys WHERE id = ? AND user_id = ?").run(keyId, userId).changes > 0;
}
export function userByKey(key: string | undefined): User | null {
  if (!key?.startsWith("edg_")) return null;
  const d = open();
  const r: any = d.prepare("SELECT u.*, k.id AS kid FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.key = ?").get(hash(key));
  if (!r) return null;
  d.prepare("UPDATE api_keys SET last_used = ? WHERE id = ?").run(Date.now(), r.kid);
  return toUser(r);
}

export function setPlan(email: string, plan: PlanId) {
  if (!PLANS[plan]) throw new Error(`unknown plan "${plan}"`);
  return open().prepare("UPDATE users SET plan = ? WHERE email = ?").run(plan, normEmail(email)).changes > 0;
}
export function setPlanById(userId: string, plan: PlanId) {
  if (!PLANS[plan]) throw new Error(`unknown plan "${plan}"`);
  return open().prepare("UPDATE users SET plan = ? WHERE id = ?").run(plan, userId).changes > 0;
}
/** Billing webhooks can arrive more than once: true only the first time an event id is seen. */
export const firstBillingEvent = (id: string) => open().prepare("INSERT OR IGNORE INTO billing_events (id, at) VALUES (?, ?)").run(id, Date.now()).changes > 0;

// ---- project ownership ----
export const ownerOf = (projectId: string): string | null =>
  (open().prepare("SELECT user_id FROM projects WHERE id = ?").get(projectId) as any)?.user_id ?? null;
export const owns = (userId: string, projectId: string) => ownerOf(projectId) === userId;
export function claimProject(userId: string, projectId: string, title?: string) {
  open().prepare("INSERT OR REPLACE INTO projects (id, user_id, title, created) VALUES (?, ?, ?, ?)").run(projectId, userId, (title ?? projectId).slice(0, 120), Date.now());
}
export function forgetProject(projectId: string) { open().prepare("DELETE FROM projects WHERE id = ?").run(projectId); }
/** Close an account: the row (sessions and keys cascade) and its project rows. Returns the project ids to delete on disk. */
export async function deleteUser(userId: string, password: unknown): Promise<string[]> {
  const d = open();
  const r: any = d.prepare("SELECT * FROM users WHERE id = ?").get(userId);
  if (!r || !(await checkPassword(String(password ?? ""), r.pass))) throw new AuthError("That password is not right.");
  const ids = ownedProjects(userId).map((p) => p.id);
  d.prepare("DELETE FROM projects WHERE user_id = ?").run(userId);
  d.prepare("DELETE FROM exports WHERE user_id = ?").run(userId);
  d.prepare("DELETE FROM users WHERE id = ?").run(userId);
  return ids;
}
export const ownedProjects = (userId: string) =>
  open().prepare("SELECT id, title FROM projects WHERE user_id = ?").all(userId) as { id: string; title: string }[];
export function projectTitles(ids: string[]): Record<string, string> {
  if (!ids.length) return {};
  const rows = open().prepare(`SELECT id, title FROM projects WHERE id IN (${ids.map(() => "?").join(",")})`).all(...ids) as { id: string; title: string }[];
  return Object.fromEntries(rows.map((r) => [r.id, r.title]));
}

// ---- usage ----
const monthStart = (now = new Date()) => Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
export const exportsThisMonth = (userId: string) =>
  Number((open().prepare("SELECT COUNT(*) AS n FROM exports WHERE user_id = ? AND at >= ?").get(userId, monthStart()) as any).n);
export function usage(u: User) {
  const plan = PLANS[u.plan] ?? PLANS.free;
  return { plan, exportsUsed: exportsThisMonth(u.id), exportsLimit: plan.exportsPerMonth };
}
/** Throws when the plan has no exports left this month; returns what the export must apply. */
export function exportAllowance(u: User) {
  const { plan, exportsUsed } = usage(u);
  if (exportsUsed >= plan.exportsPerMonth) throw new LimitError(`You've used all ${plan.exportsPerMonth} exports on the ${plan.title} plan this month. Upgrade for more.`);
  return { maxHeight: plan.maxHeight, watermark: plan.watermark ? "Made with Edigator" : undefined };
}
/** Count an export. Done when it is queued, so parallel requests can't overshoot the plan; returns the row for cancelExport. */
export function recordExport(userId: string, projectId: string): number {
  return Number(open().prepare("INSERT INTO exports (user_id, project_id, at) VALUES (?, ?, ?)").run(userId, projectId, Date.now()).lastInsertRowid);
}
/** A failed export doesn't count. */
export function cancelExport(row: number) { open().prepare("DELETE FROM exports WHERE id = ?").run(row); }

// ---- waitlist (public) ----
export function joinWaitlist(email: unknown, plan: unknown) {
  const p = String(plan ?? "");
  if (!["pro", "team", "enterprise"].includes(p)) throw Object.assign(new Error("Unknown plan."), { status: 400 });
  open().prepare("INSERT OR IGNORE INTO waitlist (email, plan, at) VALUES (?, ?, ?)").run(normEmail(email), p, Date.now());
}
export const waitlist = () => open().prepare("SELECT email, plan, at FROM waitlist ORDER BY at").all();
