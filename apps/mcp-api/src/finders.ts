// Free asset finders, no API keys: public-domain and Creative Commons pictures (Wikimedia Commons, Library of Congress,
// NASA), satellite plates for a place (NASA GIBS Blue Marble, USGS National Map) and Creative Commons music beds
// (Kevin MacLeod, CC BY 4.0). Every file is checked before use (it decodes, it isn't an error page) and its credit is
// written to the project's CREDITS.md.
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { promisify } from "node:util";
import { probe } from "@editor/ingest";
import { HOME, mediaDir, projectDir } from "./store.ts";
import { addAsset } from "./ops.ts";

const run = promisify(execFile);

/** The network seam: tests swap net.fetch for a stub. */
export const net = { fetch: (u: string, init?: RequestInit) => globalThis.fetch(u, init), sleep: (ms: number) => new Promise((r) => setTimeout(r, ms)) };

// A descriptive client name and nothing about the user, as the Wikimedia User-Agent policy asks.
const UA = "edigator-documentary/1.0 (local video editor; free-licence asset finder)";
const GAP: Record<string, number> = { "commons.wikimedia.org": 1500, "upload.wikimedia.org": 1500, "www.loc.gov": 1000 };
const last = new Map<string, number>();

/** GET with a polite pace per host and backoff on 429/503 (Wikimedia rate-limits fast clients). */
export async function politeFetch(url: string, tries = 5): Promise<Response> {
  const host = new URL(url).host;
  for (let n = 0; ; n++) {
    const wait = (last.get(host) ?? 0) + (GAP[host] ?? 400) - Date.now();
    if (wait > 0) await net.sleep(wait);
    last.set(host, Date.now());
    // a server that never answers must not stall a long build: give up after 45 s (the caller skips that picture)
    const r = await net.fetch(url, { headers: { "user-agent": UA, "api-user-agent": UA }, signal: AbortSignal.timeout(45_000) });
    if ((r.status !== 429 && r.status !== 503) || n >= tries - 1) return r;
    const after = Number(r.headers.get("retry-after"));
    // Wikimedia refuses some thumbnails for 10 minutes ("retry-after: 600"): waiting stalled long builds for minutes per
    // picture, so a long refusal is final and the caller moves on to the next picture
    if (after > 60) return r;
    await net.sleep(Number.isFinite(after) && after > 0 ? Math.min(after, 60) * 1000 : 4000 * 2 ** n);
  }
}
const getJson = async (url: string) => {
  const r = await politeFetch(url);
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
  return r.json() as Promise<any>;
};

// ---- pictures -----------------------------------------------------------------------------------------

export interface Found { source: "wikimedia" | "loc" | "nasa"; title: string; url: string; page: string; licence: string; author: string; credit: string; width?: number; height?: number }

/** Licences we may use in a monetised video with a credit: public domain, CC0, CC BY and CC BY-SA. Never NC or ND. */
export function freeLicence(name: string): boolean {
  const s = name.trim().toLowerCase();
  if (/\bnc\b|\bnd\b|non-?commercial|no ?deriv|fair use|copyright/.test(s)) return false;
  return /^(public domain|pd\b|pdm|cc0|cc[- ]zero|no restrictions|no known restrictions|cc[- ]by(-sa)?( \d(\.\d)?)?$|cc[- ]by(-sa)? \d)/.test(s);
}
const strip = (html: string) => html.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, " ").trim();

export async function searchWikimedia(query: string, limit = 8): Promise<Found[]> {
  const q = new URLSearchParams({
    action: "query", format: "json", generator: "search", gsrsearch: `filetype:bitmap ${query}`, gsrnamespace: "6", gsrlimit: String(Math.min(30, limit * 3)),
    prop: "imageinfo", iiprop: "url|size|extmetadata|mime", iiurlwidth: "1920", iiextmetadatafilter: "LicenseShortName|Artist|Credit|ObjectName",
  });
  const j = await getJson(`https://commons.wikimedia.org/w/api.php?${q}`);
  const pages = Object.values(j.query?.pages ?? {}).sort((a: any, b: any) => (a.index ?? 0) - (b.index ?? 0)) as any[];
  return pages.flatMap((p) => {
    const i = p.imageinfo?.[0], m = i?.extmetadata ?? {};
    const licence = strip(m.LicenseShortName?.value ?? "");
    if (!i || !/^image\/(jpeg|png)$/.test(i.mime ?? "") || !freeLicence(licence)) return [];
    const author = strip(m.Artist?.value ?? "") || "Unknown author";
    const title = p.title.replace(/^File:/, "").replace(/\.[a-z]+$/i, "");
    return [{ source: "wikimedia" as const, title, url: i.thumburl ?? i.url, page: i.descriptionurl, licence, author, width: i.width, height: i.height,
      credit: `"${title}" by ${author}, ${licence}, via Wikimedia Commons` }];
  }).slice(0, limit);
}

export async function searchLoc(query: string, limit = 8): Promise<Found[]> {
  const j = await getJson(`https://www.loc.gov/photos/?${new URLSearchParams({ q: query, fo: "json", c: String(limit * 2), fa: "online-format:image" })}`);
  return (j.results ?? []).flatMap((r: any) => {
    const rights = strip([r.rights_advisory, r.rights].flat().filter(Boolean).join(" "));
    if (r.access_restricted || !/no known restrictions|public domain/i.test(rights)) return [];
    const url = [...(r.image_url ?? [])].reverse().find((u: string) => /\.jpe?g/i.test(u))?.split("#")[0];
    if (!url) return [];
    const title = strip(String(r.title ?? "Untitled")).slice(0, 120);
    return [{ source: "loc" as const, title, url, page: r.url ?? r.id, licence: "No known restrictions (public domain)", author: "Library of Congress",
      credit: `"${title}", Library of Congress, Prints and Photographs Division (no known restrictions)` }];
  }).slice(0, limit);
}

export async function searchNasa(query: string, limit = 8): Promise<Found[]> {
  const j = await getJson(`https://images-api.nasa.gov/search?${new URLSearchParams({ q: query, media_type: "image", page_size: String(limit * 2) })}`);
  return (j.collection?.items ?? []).flatMap((it: any) => {
    const d = it.data?.[0];
    // NASA's own media is public domain; a few items carry someone else's copyright: skip those
    if (!d?.nasa_id || /©|copyright/i.test(`${d.description ?? ""} ${d.secondary_creator ?? ""} ${d.photographer ?? ""}`)) return [];
    const id = encodeURIComponent(d.nasa_id);
    return [{ source: "nasa" as const, title: strip(d.title ?? d.nasa_id).slice(0, 120), url: `https://images-assets.nasa.gov/image/${id}/${id}~large.jpg`,
      page: `https://images.nasa.gov/details/${id}`, licence: "Public domain (NASA)", author: `NASA${d.center ? ` ${d.center}` : ""}`,
      credit: `"${strip(d.title ?? d.nasa_id).slice(0, 80)}", NASA (public domain)` }];
  }).slice(0, limit);
}

const SEARCH = { wikimedia: searchWikimedia, loc: searchLoc, nasa: searchNasa };
export type Source = keyof typeof SEARCH;

/** Search the sources in order until enough pictures turn up. A source that is down or blocked is skipped. */
export async function findImages(query: string, o: { sources?: Source[]; limit?: number } = {}): Promise<{ results: Found[]; skipped: string[] }> {
  const results: Found[] = [], skipped: string[] = [];
  for (const s of o.sources ?? ["wikimedia", "loc", "nasa"]) {
    if (results.length >= (o.limit ?? 6)) break;
    try { results.push(...(await SEARCH[s](query, o.limit ?? 6))); } catch (e) { skipped.push(`${s}: ${e instanceof Error ? e.message : e}`); }
  }
  return { results: results.slice(0, o.limit ?? 6), skipped };
}

// ---- download, verify, cache --------------------------------------------------------------------------

const MAGIC: [RegExp, string][] = [[/^ffd8ff/, ".jpg"], [/^89504e47/, ".png"], [/^494433/, ".mp3"], [/^fff[2-9a-f]/, ".mp3"]];

/** Brightness of a picture, 0 to 255: mean and spread over a small grey thumbnail. A flat picture has almost no spread. */
export async function imageStats(path: string): Promise<{ mean: number; std: number }> {
  const { stdout } = await run("ffmpeg", ["-v", "error", "-i", path, "-vf", "scale=64:36,format=gray", "-frames:v", "1", "-f", "rawvideo", "-"], { encoding: "buffer", maxBuffer: 1 << 20 });
  const px = [...(stdout as unknown as Buffer)];
  const mean = px.reduce((a, b) => a + b, 0) / px.length;
  return { mean, std: Math.sqrt(px.reduce((a, b) => a + (b - mean) ** 2, 0) / px.length) };
}

/** Download once into the shared cache, then check it: right magic bytes (no HTML error page) and ffprobe can decode it. */
export async function fetchVerified(url: string, kind: "image" | "audio"): Promise<string> {
  const dir = join(HOME, ".cache", "finders");
  const key = createHash("sha1").update(url).digest("hex").slice(0, 16);
  for (const ext of [".jpg", ".png", ".mp3"]) if (existsSync(join(dir, key + ext))) return join(dir, key + ext);
  const r = await politeFetch(url);
  if (!r.ok) throw new Error(`download failed (${r.status}): ${url}`);
  const buf = Buffer.from(await r.arrayBuffer());
  const ext = MAGIC.find(([re]) => re.test(buf.subarray(0, 4).toString("hex")))?.[1];
  if (!ext || (kind === "audio") !== (ext === ".mp3")) throw new Error(`not a${kind === "image" ? "n image" : "n MP3"} (got ${r.headers.get("content-type") ?? "unknown"}): ${url}`);
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, `${key}.${randomUUID().slice(0, 6)}.tmp${ext}`);
  await writeFile(tmp, buf);
  try {
    const p = await probe(tmp);
    if (kind === "image" ? !(p.width && p.height) : !(p.durationSec > 1 && p.hasAudio)) throw new Error("it does not decode");
  } catch (e) { await rm(tmp, { force: true }); throw new Error(`bad file from ${url}: ${e instanceof Error ? e.message : e}`); }
  await rename(tmp, join(dir, key + ext));
  return join(dir, key + ext);
}

// ---- credits -------------------------------------------------------------------------------------------

export interface Credit { assetId: string; kind: "image" | "satellite" | "music" | "voice"; title: string; author: string; licence: string; source: string; credit: string }

/** Remember where a file came from; CREDITS.md in the project folder is rewritten from the list. */
export async function addCredits(projectId: string, items: Credit[]) {
  const file = join(projectDir(projectId), "credits.json");
  const old: Credit[] = existsSync(file) ? JSON.parse(await readFile(file, "utf8")) : [];
  const all = [...old.filter((c) => !items.some((i) => i.assetId === c.assetId)), ...items];
  await writeFile(file, JSON.stringify(all, null, 1));
  const group = (k: Credit["kind"], h: string) => {
    const xs = all.filter((c) => c.kind === k);
    return xs.length ? [`## ${h}`, ...xs.map((c) => `- ${c.credit}${c.source ? `\n  Source: ${c.source}` : ""}`), ""] : [];
  };
  await writeFile(join(projectDir(projectId), "CREDITS.md"), ["# Credits", "",
    ...group("voice", "Voice"), ...group("music", "Music"), ...group("image", "Pictures"), ...group("satellite", "Satellite and aerial imagery"),
    "Paste the music and picture credits into the video description. CC BY and CC BY-SA require it.", ""].join("\n"));
  return all;
}

const assetSlug = (s: string, pre: string) => `${pre}-${s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28) || "x"}-${randomUUID().slice(0, 4)}`;

/** A copy in the project's own media folder, so the project stands alone (and leaves with it when deleted). */
async function intoProject(projectId: string, cached: string, assetId: string, by?: string, music = false) {
  await mkdir(mediaDir(projectId), { recursive: true });
  const path = join(mediaDir(projectId), assetId + extname(cached));
  await copyFile(cached, path);
  return addAsset(projectId, { assetId, path, music }, by);
}

/** Put a found picture into the project, credited. */
export async function addFoundImage(projectId: string, f: Found, by?: string) {
  const path = await fetchVerified(f.url, "image");
  const assetId = assetSlug(f.title, "img");
  await intoProject(projectId, path, assetId, by);
  await addCredits(projectId, [{ assetId, kind: "image", title: f.title, author: f.author, licence: f.licence, source: f.page, credit: f.credit }]);
  return { assetId, title: f.title, credit: f.credit };
}

// ---- satellite plates ---------------------------------------------------------------------------------

/** Half-widths in degrees of longitude, widest first: continent, region, city, district, block. */
export const ZOOM_STACK = [36, 6, 0.35, 0.05, 0.012];

/** Plate URLs centred on a point, framed for the project's shape (equirectangular, so latitude is scaled by cos(lat)). */
export function plateUrls(lat: number, lon: number, w: number, h: number, spans = ZOOM_STACK) {
  return spans.map((span) => {
    const dLat = Math.min(89, span * (h / w) * Math.cos((lat * Math.PI) / 180));
    const box = [lon - span, Math.max(-90, lat - dLat), lon + span, Math.min(90, lat + dLat)].map((v) => +v.toFixed(5));
    // Blue Marble is 500 m a pixel: fine from orbit, mush below a region. USGS aerials cover the United States up close.
    return span >= 2
      ? { span, source: "NASA GIBS Blue Marble", url: `https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&LAYERS=BlueMarble_NextGeneration&STYLES=&FORMAT=image/jpeg&SRS=EPSG:4326&BBOX=${box.join(",")}&WIDTH=${w}&HEIGHT=${h}` }
      : { span, source: "USGS National Map", url: `https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/export?bboxSR=4326&imageSR=4326&format=jpg&f=image&size=${w},${h}&bbox=${box.join(",")}` };
  });
}

/** Download the zoom stack for a place; plates that came back blank (no coverage there) are dropped. Widest first. */
export async function addSatellitePlates(projectId: string, a: { lat: number; lon: number; name?: string; width?: number; height?: number }, by?: string) {
  const w = a.width ?? 1920, h = a.height ?? 1080, out: { assetId: string; span: number; source: string }[] = [], dropped: string[] = [];
  for (const p of plateUrls(a.lat, a.lon, w, h)) {
    try {
      const path = await fetchVerified(p.url, "image");
      if ((await imageStats(path)).std < 6) { dropped.push(`${p.source} at ${p.span}°: blank (no imagery there)`); continue; }
      const assetId = assetSlug(`${a.name ?? "place"}-${String(p.span).replace(".", "p")}`, "sat");
      await intoProject(projectId, path, assetId, by);
      out.push({ assetId, span: p.span, source: p.source });
      await addCredits(projectId, [{ assetId, kind: "satellite", title: `${a.name ?? "Place"} (${a.lat.toFixed(3)}, ${a.lon.toFixed(3)})`, author: p.source.startsWith("NASA") ? "NASA" : "U.S. Geological Survey",
        licence: "Public domain", source: p.url.split("?")[0], credit: p.source.startsWith("NASA") ? "Imagery: NASA Blue Marble Next Generation, via NASA GIBS (public domain)" : "Imagery: USGS The National Map (public domain)" }]);
    } catch (e) { dropped.push(`${p.source} at ${p.span}°: ${e instanceof Error ? e.message : e}`); }
  }
  return { plates: out, dropped };
}

/** One NASA Blue Marble plate of a lon/lat box (the map under a traced route), credited. */
export async function addMapPlate(projectId: string, a: { west: number; south: number; east: number; north: number; width?: number; height?: number; name?: string }, by?: string) {
  const w = a.width ?? 1920, h = a.height ?? 1080, box = [a.west, a.south, a.east, a.north].map((v) => +v.toFixed(5));
  const url = `https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&LAYERS=BlueMarble_NextGeneration&STYLES=&FORMAT=image/jpeg&SRS=EPSG:4326&BBOX=${box.join(",")}&WIDTH=${w}&HEIGHT=${h}`;
  const path = await fetchVerified(url, "image");
  if ((await imageStats(path)).std < 6) throw new Error("the map came back blank");
  const assetId = assetSlug(`${a.name ?? "route"}-map`, "map");
  await intoProject(projectId, path, assetId, by);
  await addCredits(projectId, [{ assetId, kind: "satellite", title: `Map: ${a.name ?? "route"}`, author: "NASA", licence: "Public domain", source: url.split("?")[0], credit: "Imagery: NASA Blue Marble Next Generation, via NASA GIBS (public domain)" }]);
  return { assetId };
}

// ---- music ---------------------------------------------------------------------------------------------

export const MUSIC_MOODS = ["dark", "tense", "news", "reflective", "light"] as const;
export type Mood = (typeof MUSIC_MOODS)[number];
/** Kevin MacLeod beds from incompetech.com, all CC BY 4.0 (credit required). */
export const MUSIC: { title: string; mood: Mood }[] = [
  { title: "Dark Fog", mood: "dark" }, { title: "Gathering Darkness", mood: "dark" }, { title: "Lightless Dawn", mood: "dark" },
  { title: "Ossuary 1 - A Beginning", mood: "tense" }, { title: "Hidden Agenda", mood: "tense" },
  { title: "Impact Moderato", mood: "news" }, { title: "Investigations", mood: "news" },
  { title: "Heart of Nowhere", mood: "reflective" }, { title: "Deliberate Thought", mood: "reflective" }, { title: "Ossuary 6 - Air", mood: "reflective" },
  { title: "Wallpaper", mood: "light" }, { title: "Carefree", mood: "light" },
];
export const musicUrl = (title: string) => `https://incompetech.com/music/royalty-free/mp3-royaltyfree/${encodeURIComponent(title)}.mp3`;
export const musicCredit = (title: string) => `"${title}" Kevin MacLeod (incompetech.com). Licensed under Creative Commons: By Attribution 4.0 License, http://creativecommons.org/licenses/by/4.0/`;

/** Download a bed into the project (cached), credited. By title, or the first track of a mood (skip picks the next one). */
export async function addMusic(projectId: string, a: { mood?: Mood; title?: string; skip?: number } = {}, by?: string) {
  const pool = a.title ? MUSIC.filter((m) => m.title.toLowerCase() === a.title!.toLowerCase()) : MUSIC.filter((m) => m.mood === (a.mood ?? "dark"));
  if (!pool.length) throw new Error(`no such track. Available: ${MUSIC.map((m) => `${m.title} (${m.mood})`).join(", ")}`);
  const m = pool[(a.skip ?? 0) % pool.length];
  const path = await fetchVerified(musicUrl(m.title), "audio");
  const assetId = assetSlug(m.title, "music");
  const r = await intoProject(projectId, path, assetId, by, true);
  await addCredits(projectId, [{ assetId, kind: "music", title: m.title, author: "Kevin MacLeod", licence: "CC BY 4.0", source: musicUrl(m.title), credit: musicCredit(m.title) }]);
  return { assetId, title: m.title, mood: m.mood, durationSec: r.durationSec ?? 0, credit: musicCredit(m.title) };
}
