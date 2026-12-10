// project.json on disk, one folder per project, with version snapshots for undo/redo
// and an event bus the web editor listens to. Writes to a project run one at a time.
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { ProjectManifest } from "@editor/schema";

export const HOME = resolve(process.env.EDIGATOR_HOME ?? new URL("../../../projects", import.meta.url).pathname);
const ID = /^[a-z][a-z0-9-]{0,47}$/;

export function projectDir(id: string): string {
  if (!ID.test(id)) throw new Error(`bad project id "${id}"`); // ids become folder names
  return join(HOME, id);
}
export const buildDir = (id: string) => join(projectDir(id), "hf");
export const mediaDir = (id: string) => join(projectDir(id), "media");
export const cacheDir = (id: string) => join(projectDir(id), "cache");
export const exportsDir = (id: string) => join(projectDir(id), "exports");

/** "project" {id, version, by}; "job" {…job} */
export const events = new EventEmitter();
events.setMaxListeners(0);

async function atomicWrite(path: string, data: string) {
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, path); // a crash never leaves half a file
}

export async function exists(id: string) {
  return existsSync(join(projectDir(id), "project.json"));
}

export async function load(id: string): Promise<ProjectManifest> {
  const raw = await readFile(join(projectDir(id), "project.json"), "utf8").catch(() => {
    throw new Error(`no project "${id}": call create_project first`);
  });
  return ProjectManifest.parse(JSON.parse(raw));
}

/** Save the project and a snapshot of this version (the undo history). */
export async function save(p: ProjectManifest, by = "system"): Promise<void> {
  const dir = projectDir(p.id);
  await mkdir(join(dir, "history"), { recursive: true });
  const json = JSON.stringify(p, null, 2);
  await atomicWrite(join(dir, "history", `${p.version}.json`), json);
  await atomicWrite(join(dir, "project.json"), json);
  events.emit("project", { id: p.id, version: p.version, by });
}

export async function loadVersion(id: string, version: number): Promise<ProjectManifest> {
  return ProjectManifest.parse(JSON.parse(await readFile(join(projectDir(id), "history", `${version}.json`), "utf8")));
}

interface Stacks { undo: number[]; redo: number[] }
const MAX_UNDO = 200;

export async function readStacks(id: string): Promise<Stacks> {
  try { return JSON.parse(await readFile(join(projectDir(id), "history", "stack.json"), "utf8")); }
  catch { return { undo: [], redo: [] }; }
}
export async function writeStacks(id: string, s: Stacks) {
  s.undo = s.undo.slice(-MAX_UNDO);
  await atomicWrite(join(projectDir(id), "history", "stack.json"), JSON.stringify(s));
}

export async function listProjects() {
  await mkdir(HOME, { recursive: true });
  const out: { id: string; version: number; blueprint: string; updated: number; artStyleId?: string; videoType?: string; width?: number; height?: number }[] = [];
  for (const d of await readdir(HOME, { withFileTypes: true })) {
    if (!d.isDirectory() || !ID.test(d.name)) continue;
    try {
      const raw = await readFile(join(HOME, d.name, "project.json"), "utf8");
      const p = JSON.parse(raw);
      const { mtimeMs } = await stat(join(HOME, d.name, "project.json"));
      out.push({ id: p.id, version: p.version, blueprint: p.config?.blueprint, updated: mtimeMs, artStyleId: p.config?.artStyleId, videoType: p.config?.videoType, width: p.config?.width, height: p.config?.height });
    } catch { /* not a project folder */ }
  }
  return out.sort((a, b) => b.updated - a.updated);
}

const queues = new Map<string, Promise<unknown>>();
/** Run fn after every earlier call for the same project has finished. */
export function withProject<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const next = (queues.get(id) ?? Promise.resolve()).catch(() => {}).then(fn);
  queues.set(id, next);
  return next;
}

/** Delete a project folder for good (after the queue drains, so no write lands in a deleted folder). */
export function removeProject(id: string) {
  return withProject(id, async () => {
    await rm(projectDir(id), { recursive: true, force: true });
    events.emit("project", { id, version: -1, by: "deleted" });
  });
}
