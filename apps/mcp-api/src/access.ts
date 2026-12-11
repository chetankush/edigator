// Who may touch which project, and plan limits on exports. One place, used by the REST API, /files and MCP.
// `who` is the signed-in user, or null for the local owner (accounts off: full access, no limits).
import { readdir, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import * as accounts from "./accounts.ts";
import * as ops from "./ops.ts";
import { exportQueue } from "./queue.ts";
import { projectDir, removeProject } from "./store.ts";

export type Who = accounts.User | null;
export const accountsOn = () => process.env.EDIGATOR_ACCOUNTS === "1";

/** 404, not 403: another user's project looks exactly like one that doesn't exist. */
export function assertOwns(who: Who, projectId: string) {
  if (who && !accounts.owns(who.id, projectId)) throw new ops.NotFound(`no project "${projectId}"`);
}

export async function listFor(who: Who) {
  const all = await ops.listProjects();
  if (!who) { const t = accounts.projectTitles(all.map((p) => p.id)); return all.map((p) => ({ ...p, title: t[p.id] ?? p.id })); }
  const mine = new Map(accounts.ownedProjects(who.id).map((p) => [p.id, p.title]));
  return all.filter((p) => mine.has(p.id)).map((p) => ({ ...p, title: mine.get(p.id)! }));
}

export async function createFor(who: Who, a: Parameters<typeof ops.createProject>[0] & { title?: string }, by: string) {
  const { title, ...args } = a;
  const p = await ops.createProject(args, by);
  if (who) accounts.claimProject(who.id, p.id, title);
  else if (title) accounts.claimProject("local", p.id, title); // locally the row only holds the title
  return p;
}

/** Start an export within the plan's limits, through the fair queue. It counts from the moment it's queued; a failed one doesn't. */
export function exportFor(who: Who, projectId: string, name?: string) {
  assertOwns(who, projectId);
  const finish = who ? accounts.exportAllowance(who) : undefined;
  const row = who ? accounts.recordExport(who.id, projectId) : 0;
  const started = ops.startExport(projectId, { name, finish, slot: () => exportQueue.slot(who?.id ?? "local") });
  const done = started.done.then((job) => {
    if (who && job.state !== "done") accounts.cancelExport(row);
    return job;
  });
  return { job: started.job, done };
}

/** Documentaries within the plan's length: Free makes short films (about 6 minutes), Pro and up long-form (about 30). */
export function assertDocLength(who: Who, chars: number) {
  if (!who) return;
  const plan = accounts.PLANS[who.plan] ?? accounts.PLANS.free;
  if (chars > plan.docMaxChars) throw new accounts.LimitError(`Documentaries on the ${plan.title} plan are up to about ${Math.round(plan.docMaxChars / 900)} minutes (${plan.docMaxChars.toLocaleString("en-US")} characters of script); this one has ${chars.toLocaleString("en-US")}. Upgrade for long-form films.`);
}

/** Make shorts from one of your projects: the new projects are yours too, titled by their clip. */
export async function makeShortsFor(who: Who, projectId: string, input: Parameters<typeof ops.makeShorts>[1], by: string) {
  assertOwns(who, projectId);
  const out = await ops.makeShorts(projectId, input, by);
  for (const s of out.shorts) accounts.claimProject(who?.id ?? "local", s.projectId, s.title);
  return out;
}

/** Export every short of a project (or the ones named), each within the plan's limits. */
export function exportShortsFor(who: Who, projectId: string, only?: string[]) {
  assertOwns(who, projectId);
  return ops.startShortsExport(projectId, (pid, name) => exportFor(who, pid, name), only);
}

/** Bytes this user keeps on the server (every project folder: media, cache, exports). */
export async function storageUsed(who: accounts.User) {
  let total = 0;
  for (const p of accounts.ownedProjects(who.id)) {
    const files = await readdir(projectDir(p.id), { recursive: true, withFileTypes: true }).catch(() => []);
    for (const f of files) if (f.isFile()) total += (await stat(join(f.parentPath, f.name)).catch(() => ({ size: 0 }))).size;
  }
  return total;
}
// shortcut: storage is summed from disk on each upload; cache it per user when accounts hold thousands of files.

/** How many bytes an upload may have: the plan's per-file cap, and what's left of its storage. Throws 413 when full. */
export async function uploadAllowance(who: Who): Promise<number> {
  if (!who) return Infinity;
  const plan = accounts.PLANS[who.plan] ?? accounts.PLANS.free;
  const left = plan.storageMB * 1e6 - (await storageUsed(who));
  if (left <= 0) throw Object.assign(new Error(`Your ${plan.title} storage (${plan.storageMB / 1000} GB) is full. Delete a project or upgrade.`), { status: 413 });
  return Math.min(plan.maxUploadMB * 1e6, left);
}

/** With accounts, agents may only add files that already sit inside one of the user's own projects. */
export function assertAssetPath(who: Who, path: string) {
  if (!who) return;
  const inside = accounts.ownedProjects(who.id).some((p) => !relative(projectDir(p.id), resolve(path)).startsWith(".."));
  if (!inside) throw new Error("files may only come from your own projects: upload them in the editor first");
}

export async function deleteFor(who: Who, projectId: string) {
  assertOwns(who, projectId);
  await ops.getProject(projectId); // 404 if it isn't there
  await removeProject(projectId);
  accounts.forgetProject(projectId);
}

export async function closeAccount(who: accounts.User, password: unknown) {
  for (const id of await accounts.deleteUser(who.id, password)) await removeProject(id);
}
