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
import { HOME, load, mediaDir, projectDir } from "./store.ts";
import { addAsset } from "./ops.ts";

const run = promisify(execFile);

/** The network seam: tests swap net.fetch for a stub, and net.media (what ffmpeg reads for a video URL) for a local file. */
export const net = { fetch: (u: string, init?: RequestInit) => globalThis.fetch(u, init), sleep: (ms: number) => new Promise((r) => setTimeout(r, ms)), media: (u: string) => u };

// A descriptive client name and nothing about the user, as the Wikimedia User-Agent policy asks.
const UA = "edigator-documentary/1.0 (local video editor; free-licence asset finder)";
const GAP: Record<string, number> = { "commons.wikimedia.org": 1500, "upload.wikimedia.org": 1500, "www.loc.gov": 1000, "archive.org": 1000 };
const last = new Map<string, number>();
/** Wait for this host's turn: a minimum gap since our last request to it. */
async function pace(host: string) {
  const wait = (last.get(host) ?? 0) + (GAP[host] ?? 400) - Date.now();
  if (wait > 0) await net.sleep(wait);
  last.set(host, Date.now());
}

/** GET with a polite pace per host and backoff on 429/503 (Wikimedia rate-limits fast clients). */
export async function politeFetch(url: string, tries = 5): Promise<Response> {
  const host = new URL(url).host;
  for (let n = 0; ; n++) {
    await pace(host);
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

export interface Credit { assetId: string; kind: "image" | "video" | "satellite" | "music" | "voice"; title: string; author: string; licence: string; source: string; credit: string }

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
    ...group("voice", "Voice"), ...group("music", "Music"), ...group("image", "Pictures"), ...group("video", "Video footage"), ...group("satellite", "Satellite and aerial imagery"),
    "Paste the music, picture and footage credits into the video description. CC BY and CC BY-SA require it.", ""].join("\n"));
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

// ---- moving footage -----------------------------------------------------------------------------------
// Archive film (Internet Archive's Prelinger collection, items with an explicit public domain or CC licence), Wikimedia
// Commons video (PD, CC0, CC BY, CC BY-SA) and NASA video (public domain). ffmpeg reads only the few seconds it needs
// (HTTP range requests), so a long film is never downloaded whole.

export interface FoundVideo {
  source: "archive" | "wikimedia" | "nasa"; title: string; url: string; page: string; licence: string; author: string; credit: string;
  durationSec?: number; width?: number; height?: number; /** subjects, keywords or categories */ about?: string; /** what the source says it shows */ description?: string; /** when it was filmed, if the source says */ year?: number;
}

/** A licence name from a Creative Commons URL (the Internet Archive's licenseurl); "" when it isn't one. */
export function licenceFromUrl(u: string): string {
  const m = String(u).match(/creativecommons\.org\/(licenses|publicdomain)\/([a-z-]+)(?:\/(\d(?:\.\d)?))?/i);
  if (!m) return "";
  const [, kind, name, v] = m;
  if (kind.toLowerCase() === "publicdomain" || name.toLowerCase() === "publicdomain") return name.toLowerCase() === "zero" ? `CC0${v ? ` ${v}` : ""}` : "Public domain";
  return `CC ${name.toUpperCase()}${v ? ` ${v}` : ""}`;
}
const yearOf = (s: unknown) => { const y = Number(String(s ?? "").match(/\b(1[89]\d\d|20\d\d)\b/)?.[1]); return y || undefined; };

const NOT_A_SUBJECT = new Set("the and are but for has had not was who you all any can did ago now new old out too how way get got say see use its own about after again also because before being between could during every first from have into just like made many more most much only other over same some still such than that their them then there these they this those though through under very were what when where which while will with would your even here once last later next back take going went came come make says each year years people time times zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen hundred thousand million billion trillion twenty thirty forty fifty sixty seventy eighty ninety dollar dollars".split(" "));
const subjectWords = (s: string) => s.toLowerCase().match(/[a-z]{3,}/g)?.filter((w) => !NOT_A_SUBJECT.has(w)) ?? [];
const stem = (w: string) => /^min(?:e[drs]?|ers|ing)$/.test(w) ? "mine" : w.replace(/(.{3})ies$/, "$1y").replace(/(sh|ch|ss)es$/, "$1").replace(/(.{3})(?<!s)s$/, "$1").replace(/(.{4})(?:ing|ed)$/, "$1");
const stems = (s: string) => [...new Set(subjectWords(s).map(stem))];

/**
 * Short searches for a beat's footage: the topic word the script leans on most ("gold" in a Gold Rush film) with each of
 * the beat's two longest own words ("gold miners", "gold shovel"), then the topic itself. Long searches find nothing.
 */
export function footageQueries(topic: string, beat: string, script: string): string[] {
  const all = subjectWords(script).map(stem), tw = [...new Set(subjectWords(topic))];
  const key = tw.map((w) => [w, all.filter((x) => x === stem(w)).length] as const).sort((a, b) => b[1] - a[1])[0]?.[0];
  const bw = [...new Set(subjectWords(beat))].filter((w) => !tw.some((t) => stem(t) === stem(w))).sort((a, b) => b.length - a.length).slice(0, 2);
  return [...new Set([...(key ? bw.map((w) => `${key} ${w}`) : []), topic])];
}

/**
 * Match the documentary's subject and the beat to the video's title or subjects. Descriptions often mention incidental
 * things the shot never shows. For a dated beat, require a known film date within a decade of the event.
 */
export function footageFit(f: Pick<FoundVideo, "title" | "about" | "description" | "year">, o: { topic: string; beat: string; years?: number[] }): string | null {
  const tags = `${f.title} ${f.about ?? ""}`;
  const details = `${tags} ${f.description ?? ""}`;
  if (generated(f) || /\b(cartoons?|animated|animations?)\b/i.test(details)) return "generated or animated";
  if (/\b(feature films?|trailers?|comed(y|ies)|dramas?|musicals?|fiction|westerns?|reenactments?|re-enactments?)\b/i.test(details)) return "fiction";
  if (/\b(subtitled|(?:hardcoded|burned[- ]in) (?:captions?|subtitles?|text)|watermarked)\b/i.test(details)) return "text or logo in source metadata";
  const topic = stems(o.topic), beat = stems(o.beat), named = new Set(stems(tags));
  const topicHits = topic.filter((w) => named.has(w));
  const beatHits = beat.filter((w) => named.has(w));
  if (!topicHits.length) return "not about the film's topic";
  if (!beatHits.some((w) => !topicHits.includes(w)) && beatHits.length < 2) return "not about this beat";
  if (o.years?.length) {
    const year = f.year;
    if (!year) return "undated, for a dated beat";
    if (!o.years.some((event) => Math.abs(year - event) <= 10)) return "filmed outside the beat's era";
  }
  return null;
}

const seconds = (len: unknown) => String(len ?? "").split(":").reduce((a, x) => a * 60 + Number(x), 0) || undefined;
const one = (v: unknown) => strip(String([v].flat()[0] ?? ""));

export async function searchArchive(query: string, limit = 6): Promise<FoundVideo[]> {
  const words = query.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 2 && !/^(the|and|for|with|from)$/.test(w)).slice(0, 5);
  if (!words.length) return [];
  // every word must be in what the film is about (its title, subjects or description), not only somewhere in a review
  // stems with a wildcard, so "miners" also finds "mining"
  const about = words.map((w) => {
    const root = stem(w);
    const term = root === "mine" ? "(mine* OR mining)" : root === w ? w : `${root}*`;
    return `(title:${term} OR subject:${term} OR description:${term})`;
  }).join(" AND ");
  const q = new URLSearchParams({ q: `collection:prelinger AND mediatype:movies AND licenseurl:* AND ${about}`, rows: String(limit * 2), output: "json" });
  q.append("fl[]", "identifier");
  const ids: string[] = ((await getJson(`https://archive.org/advancedsearch.php?${q}`)).response?.docs ?? []).map((d: any) => String(d.identifier)).filter((id: string) => /^[\w.-]+$/.test(id));
  const out: FoundVideo[] = [];
  for (const id of ids) {
    if (out.length >= limit) break;
    const j = await getJson(`https://archive.org/metadata/${id}`).catch(() => null);
    const m = j?.metadata ?? {};
    // the licence is read from the item's own record, not the search index, and must be a free one
    const licence = licenceFromUrl(m.licenseurl ?? "");
    if (!licence || !freeLicence(licence)) continue;
    const f = (j.files ?? []).filter((x: any) => /\.(mp4|ogv)$/i.test(x.name) && Number(x.height ?? 0) >= 240)
      .sort((a: any, b: any) => (/h\.264/i.test(b.format) ? 2 : /mpeg4/i.test(b.format) ? 1 : 0) - (/h\.264/i.test(a.format) ? 2 : /mpeg4/i.test(a.format) ? 1 : 0) || Number(b.height) - Number(a.height))[0];
    if (!f) continue;
    const title = one(m.title).slice(0, 120) || id, year = String(m.year ?? m.date ?? "").slice(0, 4), by = one(m.creator);
    out.push({ source: "archive", title, url: `https://archive.org/download/${id}/${encodeURIComponent(f.name)}`, page: `https://archive.org/details/${id}`, licence, author: by || "Unknown",
      durationSec: seconds(f.length), width: Number(f.width) || undefined, height: Number(f.height) || undefined, about: strip([m.subject].flat().filter(Boolean).join(" ")).slice(0, 300), description: strip([m.description].flat().filter(Boolean).join(" ")).slice(0, 400), year: yearOf(year),
      credit: `"${title}"${/^\d{4}$/.test(year) ? ` (${year})` : ""}${by ? ` by ${by}` : ""}, ${licence}, via Internet Archive (Prelinger Archives)` });
  }
  return out;
}

export async function searchWikimediaVideo(query: string, limit = 6): Promise<FoundVideo[]> {
  const q = new URLSearchParams({
    action: "query", format: "json", generator: "search", gsrsearch: `filetype:video ${query}`, gsrnamespace: "6", gsrlimit: String(Math.min(30, limit * 3)),
    prop: "videoinfo", viprop: "url|size|mime|extmetadata|derivatives", viextmetadatafilter: "LicenseShortName|Artist|Categories|ImageDescription|DateTimeOriginal",
  });
  const j = await getJson(`https://commons.wikimedia.org/w/api.php?${q}`);
  const pages = Object.values(j.query?.pages ?? {}).sort((a: any, b: any) => (a.index ?? 0) - (b.index ?? 0)) as any[];
  return pages.flatMap((p) => {
    const i = p.videoinfo?.[0], m = i?.extmetadata ?? {};
    const licence = strip(m.LicenseShortName?.value ?? "");
    if (!i || !/^(video\/(webm|ogg)|application\/ogg)/.test(i.mime ?? "") || !freeLicence(licence) || !(i.duration >= 3) || !i.width) return [];
    // a transcode up to 720p reads faster than the original
    const d = (i.derivatives ?? []).filter((x: any) => /^video\/webm/.test(x.type) && x.height <= 720).sort((a: any, b: any) => b.height - a.height)[0];
    const author = strip(m.Artist?.value ?? "") || "Unknown author";
    const title = p.title.replace(/^File:/, "").replace(/\.[a-z0-9]+$/i, "");
    return [{ source: "wikimedia" as const, title, url: d?.src ?? String(i.url).split("?")[0], page: i.descriptionurl, licence, author, durationSec: i.duration,
      width: d?.width ?? i.width, height: d?.height ?? i.height, about: strip(m.Categories?.value ?? "").replace(/\|/g, " ").slice(0, 300), description: strip(m.ImageDescription?.value ?? "").slice(0, 400), year: yearOf(strip(m.DateTimeOriginal?.value ?? "")),
      credit: `"${title}" by ${author}, ${licence}, via Wikimedia Commons` }];
  }).slice(0, limit);
}

export async function searchNasaVideo(query: string, limit = 6): Promise<FoundVideo[]> {
  const j = await getJson(`https://images-api.nasa.gov/search?${new URLSearchParams({ q: query, media_type: "video", page_size: String(limit * 2) })}`);
  const out: FoundVideo[] = [];
  for (const it of j.collection?.items ?? []) {
    if (out.length >= limit) break;
    const d = it.data?.[0];
    if (!d?.nasa_id || /©|copyright/i.test(`${d.description ?? ""} ${d.secondary_creator ?? ""} ${d.photographer ?? ""}`)) continue;
    const id = encodeURIComponent(d.nasa_id);
    const files: string[] = await getJson(`https://images-assets.nasa.gov/video/${id}/collection.json`).catch(() => []);
    const file = ["~medium.mp4", "~small.mp4", "~mobile.mp4", "~orig.mp4"].map((s) => files.find((f) => String(f).endsWith(s))).find(Boolean);
    if (!file) continue;
    const title = strip(d.title ?? d.nasa_id).slice(0, 120);
    out.push({ source: "nasa", title, url: encodeURI(decodeURI(file)).replace(/^http:/, "https:"), page: `https://images.nasa.gov/details/${id}`, licence: "Public domain (NASA)", author: `NASA${d.center ? ` ${d.center}` : ""}`,
      about: (d.keywords ?? []).join(" ").slice(0, 300), description: strip(d.description ?? "").slice(0, 400), year: yearOf(d.date_created), credit: `"${title.slice(0, 80)}", NASA (public domain)` });
  }
  return out;
}

/** Footage made by a generative model is not archive footage: it never goes in a documentary. */
export const generated = (f: Pick<FoundVideo, "title" | "about" | "description">) => /\b(sora|ai[- ]generated|generated (by|with) ai|artificial intelligence generated|midjourney|runway gen|veo ?\d|text[- ]to[- ]video|deepfake)\b/i.test(`${f.title} ${f.about ?? ""} ${f.description ?? ""}`);
const VIDEO_SEARCH = { archive: searchArchive, wikimedia: searchWikimediaVideo, nasa: searchNasaVideo };
export type VideoSource = keyof typeof VIDEO_SEARCH;

/** Search the video sources in order until enough turn up. A source that is down or blocked is skipped. */
export async function findVideos(query: string, o: { sources?: VideoSource[]; limit?: number } = {}): Promise<{ results: FoundVideo[]; skipped: string[] }> {
  const results: FoundVideo[] = [], skipped: string[] = [], limit = o.limit ?? 6;
  for (const s of o.sources ?? ["archive", "wikimedia", "nasa"]) {
    if (results.length >= limit) break;
    try { results.push(...(await VIDEO_SEARCH[s](query, limit)).filter((f) => !generated(f))); } catch (e) { skipped.push(`${s}: ${e instanceof Error ? e.message : e}`); }
  }
  return { results: results.slice(0, limit), skipped };
}

/** The longest clip taken from one video, in seconds. */
export const CLIP_SEC = 8;
// some static ffmpeg builds ship without CA certificates and fail every HTTPS read: point them at the system bundle
const CA = ["/etc/ssl/cert.pem", "/etc/ssl/certs/ca-certificates.crt", "/etc/pki/tls/certs/ca-bundle.crt"].find((f) => existsSync(f));
const remote = (input: string) => (/^https?:/.test(input) ? ["-user_agent", UA, "-rw_timeout", "30000000", ...(CA ? ["-ca_file", CA] : [])] : []);
const gray = async (file: string, t: number) => (await run("ffmpeg", ["-v", "error", "-ss", t.toFixed(2), "-i", file, "-vf", "scale=64:36,format=gray", "-frames:v", "1", "-f", "rawvideo", "-"], { encoding: "buffer", maxBuffer: 1 << 20 })).stdout as unknown as Buffer;
const spread = (px: Buffer) => { const m = px.reduce((a, b) => a + b, 0) / px.length; return Math.sqrt(px.reduce((a, b) => a + (b - m) ** 2, 0) / px.length); };

/** Screen the framed clip for text-like bands and fixed, compact marks in the corners. */
export async function overlayIn(file: string, durationSec: number): Promise<string | null> {
  const W = 320, H = 180;
  const frames = await Promise.all([0.08, 0.29, 0.5, 0.71, 0.92].map(async (f) => (await run("ffmpeg", ["-v", "error", "-ss", (durationSec * f).toFixed(2), "-i", file, "-vf", `scale=${W}:${H},format=gray`, "-frames:v", "1", "-f", "rawvideo", "-"], { encoding: "buffer", maxBuffer: 1 << 20, timeout: 15_000 })).stdout as unknown as Buffer));
  if (frames.some((p) => p.length !== W * H)) return "could not screen for text or logos";
  const horizontal = frames.map((px) => Uint8Array.from(px, (v, i) => Number(i % W < W - 1 && Math.abs(v - px[i + 1]) > 45)));
  const density = (edges: Uint8Array, left: number, top: number, width: number, height: number) => {
    let count = 0;
    for (let y = top; y < top + height; y++) for (let x = left; x < left + width; x++) count += edges[y * W + x];
    return count / (width * height);
  };
  // Letter strokes cluster along a few rows. Use overlapping sections so short captions and lower thirds count too.
  const textBands = horizontal.map((edges) => [16, 88, 160].some((left) => {
    const above = density(edges, left, 25, 144, 75);
    for (let y = 106; y < H - 5; y += 2) {
      const band = density(edges, left, y, 144, 5);
      const nearby = density(edges, left, y - 12, 144, 5);
      if (band >= 0.08 && band >= 3 * (above + 0.01) && band >= 2 * (nearby + 0.01)) return true;
    }
    return false;
  }));
  if (textBands.filter(Boolean).length >= 2) return "text burned in";
  // A mark can be much smaller than a corner. Count stable horizontal and vertical edges in local patches.
  const persistent = Uint8Array.from(frames[0], (_, i) => Number(frames.every((px) =>
    (i % W < W - 1 && Math.abs(px[i] - px[i + 1]) > 32) || (i < W * (H - 1) && Math.abs(px[i] - px[i + W]) > 32))));
  const centre = density(persistent, 80, 45, 160, 90);
  for (const left of [0, W - 72]) for (const top of [0, H - 40]) {
    for (let y = top; y <= top + 24; y += 8) for (let x = left; x <= left + 48; x += 8) {
      const patch = density(persistent, x, y, 24, 16);
      if (patch >= 0.095 && patch >= 4 * (centre + 0.005)) return "a logo burned in";
    }
  }
  return null;
}

/**
 * A short silent H.264 clip from a found video, scaled and cropped to the frame, cached by URL and size. The source must
 * really be video; the clip must move and not be blank (old films open on title cards and leader), else a later window
 * is tried. Windows are fixed shares of the film, so the same URL always gives the same clip.
 */
export async function fetchVideoClip(url: string, o: { width: number; height: number; seconds?: number }): Promise<{ path: string; durationSec: number }> {
  const len = o.seconds ?? CLIP_SEC, W = o.width, H = o.height, dir = join(HOME, ".cache", "finders");
  // Only reuse clips that were cut and screened under these rules.
  const key = createHash("sha1").update(`screened-v1|${url}|${W}x${H}|${len}`).digest("hex").slice(0, 16), out = join(dir, `${key}.mp4`);
  if (existsSync(out)) return { path: out, durationSec: (await probe(out)).durationSec };
  const input = net.media(url), polite = async () => { if (/^https?:/.test(input)) await pace(new URL(input).host); };
  let info: any = null, err = "";
  // a host that is rate-limiting us fails the read outright: back off and try again
  for (let n = 0; n < 3 && !info; n++) {
    if (n) await net.sleep(6000 * n);
    await polite();
    info = await run("ffprobe", ["-v", "error", ...remote(input), "-show_entries", "format=duration,format_name:stream=codec_type,width,height", "-of", "json", input], { timeout: 60_000 })
      .then((r) => JSON.parse(r.stdout)).catch((e) => { err = String(e.stderr || e.message).trim().split("\n").at(-1)!.slice(0, 120); return null; });
    if (!/^https?:/.test(input)) break;
  }
  if (!info) throw new Error(`could not read ${url} (${err})`);
  const v = info?.streams?.find((s: any) => s.codec_type === "video"), dur = parseFloat(info?.format?.duration ?? "0");
  if (!v?.width || !v?.height || !(dur >= 2) || /image2|_pipe|gif|png|jpeg/.test(info.format?.format_name ?? "")) throw new Error(`not a video we can read: ${url}`);
  await mkdir(dir, { recursive: true });
  const why: string[] = [];
  // WebM/Ogg transcodes often have no seek index: a remote seek lands between keyframes and decodes garbage. Those are
  // read from the start and cut on the output instead, so their windows stay within the first three minutes (at 480p, about 20 MB read at most)
  const fromStart = /\.(webm|ogv|ogg)$/i.test(new URL(url).pathname);
  const span = fromStart ? Math.min(dur, 180) : dur;
  for (const at of [...new Set([0.3, 0.55, 0.15, 0.75].map((f) => +Math.max(0, Math.min(span * f, dur - len)).toFixed(2)))]) {
    const d = Math.min(len, dur - at), tmp = join(dir, `${key}.${randomUUID().slice(0, 6)}.tmp.mp4`);
    const cut = () => run("ffmpeg", ["-v", "error", "-y", ...remote(input), ...(fromStart ? ["-i", input, "-ss", String(at)] : ["-ss", String(at), "-i", input]), "-t", d.toFixed(2), "-an", "-sn", "-dn",
      "-vf", `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=30`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "21",
      "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-fs", String(80 << 20), tmp], { timeout: 180_000 });
    await polite();
    try {
      // ffmpeg's range requests can trip a host's rate limit mid-read: wait and read the window once more
      await cut().catch(async (e) => { if (!/429|Too Many|503|Input\/output|Server returned/i.test(String(e.stderr ?? e.message))) throw e; await net.sleep(15000); await polite(); return cut(); });
      const p = await probe(tmp);
      if (!p.hasVideo || p.durationSec < d - 0.6) { why.push(`${at}s: cut short`); continue; }
      const [a, b] = await Promise.all([gray(tmp, p.durationSec * 0.2), gray(tmp, p.durationSec * 0.8)]);
      if (spread(a) < 6 || spread(b) < 6) { why.push(`${at}s: blank`); continue; }
      if (a.reduce((s, x, i) => s + Math.abs(x - b[i]), 0) / a.length < 2.5) { why.push(`${at}s: does not move`); continue; }
      const over = await overlayIn(tmp, p.durationSec);
      if (over) { why.push(`${at}s: ${over}`); continue; }
      await rename(tmp, out);
      return { path: out, durationSec: p.durationSec };
    } catch (e: any) { why.push(`${at}s: ${String(e?.stderr || e?.message || e).trim().split("\n").at(-1)!.slice(0, 120)}`); }
    finally { await rm(tmp, { force: true }); }
  }
  throw new Error(`no usable footage in ${url} (${why.join("; ")})`);
}

const VIDEO_HOST = /^https:\/\/(upload\.wikimedia\.org|images-assets\.nasa\.gov|archive\.org|[a-z0-9-]+\.us\.archive\.org)\//;

/** Put a found video into the project as a short silent clip cut to the project's shape, credited. Free licences and the sources' own hosts only. */
export async function addFoundVideo(projectId: string, f: Omit<FoundVideo, "about">, by?: string) {
  if (!VIDEO_HOST.test(f.url)) throw new Error("that URL is not from the Internet Archive, Wikimedia Commons or NASA");
  if (!freeLicence(f.licence)) throw new Error(`"${f.licence}" is not a licence we can use (public domain, CC0, CC BY or CC BY-SA)`);
  const { width, height } = (await load(projectId)).config;
  const clip = await fetchVideoClip(f.url, { width, height });
  const assetId = assetSlug(f.title, "vid");
  await intoProject(projectId, clip.path, assetId, by);
  await addCredits(projectId, [{ assetId, kind: "video", title: f.title, author: f.author, licence: f.licence, source: f.page, credit: f.credit }]);
  return { assetId, title: f.title, credit: f.credit, durationSec: +clip.durationSec.toFixed(2) };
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
