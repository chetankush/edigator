// Who may touch which project, and plan limits on exports. One place, used by the REST API, /files and MCP.
// `who` is the signed-in user, or null for the local owner (accounts off: full access, no limits).
import { relative, resolve } from "node:path";
import * as accounts from "./accounts.ts";
import * as ops from "./ops.ts";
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

/** Start an export within the plan's limits; counts it once it succeeds. */
export function exportFor(who: Who, projectId: string, name?: string) {
  assertOwns(who, projectId);
  const finish = who ? accounts.exportAllowance(who) : undefined;
  const started = ops.startExport(projectId, { name, finish });
  const done = started.done.then((job) => {
    if (who && job.state === "done") accounts.recordExport(who.id, projectId);
    return job;
  });
  return { job: started.job, done };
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
