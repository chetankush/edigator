// One command, a whole documentary: script in, voice, beats, scenes, free pictures, music, checks and credits out.
// The heuristics below pick a scene for each beat; an agent can pass its own beat plan instead and they become the fallback.
import { execFile } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { snapshotFrames } from "@editor/hyperframes-bridge";
import { projectEndFrame } from "@editor/schema";
import { events, buildDir, load, projectDir, withProject } from "./store.ts";
import * as ops from "./ops.ts";
import * as find from "./finders.ts";

const run = promisify(execFile);

// ---- looks ----------------------------------------------------------------------------------------------

export type Scene = "counter" | "news" | "bars" | "timeline" | "satellite" | "record" | "evidence" | "title"
  | "graph" | "rail" | "crowd" | "versus" | "route" | "headline" | "photo" | "object";
export const CARTRIDGE: Record<Scene, string> = {
  counter: "doc-counter", news: "doc-news", bars: "doc-bars", timeline: "doc-timeline", satellite: "doc-satellite", record: "doc-record", evidence: "doc-evidence", title: "doc-title",
  graph: "doc-graph", rail: "doc-rail", crowd: "doc-crowd", versus: "doc-versus", route: "doc-route", headline: "doc-headline", photo: "doc-photo", object: "doc-object",
};
/** Scenes that show a found picture. */
const PICTURE = new Set<Scene>(["evidence", "photo", "object"]);

export interface Look {
  title: string; blurb: string; aspect: "16:9" | "9:16"; mood: find.Mood; tokens: Record<string, string>;
  /** how archive photos are shown, in turn (parallax: the photo given depth) */ photos: ("panel" | "full" | "cutout" | "parallax")[];
  /** a number with a before and after: the news board, or a counter */ change: "news" | "counter";
  ring: boolean; captions: boolean;
}
const DARK = { "color-bg": "#06070b", "color-surface": "#15161b", "color-fg": "#efe9da", "color-accent": "#e9b949", "font-body": "Inter", "font-display": "Inter" };
export const LOOKS: Record<string, Look> = {
  "documentary-gold": { title: "Documentary – dark gold", blurb: "Near-black, one gold accent, archive photos and rolling numbers. Calm and serious.", aspect: "16:9", mood: "dark", tokens: DARK, photos: ["parallax", "full", "parallax", "panel"], change: "news", ring: true, captions: false },
  "news-package": { title: "News package", blurb: "Broadcast boards: before and after cards, a yellow strap, one fact per screen.", aspect: "16:9", mood: "news", tokens: { ...DARK, "color-bg": "#121417", "color-accent": "#f2cf1d" }, photos: ["panel", "parallax", "full"], change: "news", ring: false, captions: false },
  "satellite-briefing": { title: "Satellite briefing", blurb: "Dives from orbit to the street through real satellite and aerial imagery, amber readings.", aspect: "16:9", mood: "tense", tokens: { ...DARK, "color-bg": "#05070a", "color-accent": "#ffbe55" }, photos: ["parallax", "full"], change: "counter", ring: false, captions: false },
  "archive-investigation": { title: "Archive investigation", blurb: "Greyscale evidence photos with a red ring, typeset records, timestamps.", aspect: "16:9", mood: "tense", tokens: { ...DARK, "color-bg": "#0b0c0e", "color-accent": "#ff4a2e" }, photos: ["panel", "parallax", "full"], change: "counter", ring: true, captions: false },
  "vox-explainer": { title: "Vox-style explainer", blurb: "Light paper, bold colour, cut-out photos and big clear numbers.", aspect: "16:9", mood: "light", tokens: { "color-bg": "#efe8da", "color-surface": "#ffffff", "color-fg": "#1d1b18", "color-accent": "#e8412c", "font-body": "Inter", "font-display": "Inter", "doc-vignette": "rgba(60,40,10,0.12)", "doc-dust": "rgba(90,60,20,0.25)", "doc-haze": "rgba(255,255,255,0.18)", "doc-key": "rgba(255,255,255,0.25)" }, photos: ["cutout"], change: "counter", ring: false, captions: false },
  "shorts-vertical": { title: "Shorts – documentary vertical", blurb: "9:16 for Shorts, Reels and TikTok: the dark gold look with word-by-word captions.", aspect: "9:16", mood: "dark", tokens: DARK, photos: ["parallax", "full", "parallax", "panel"], change: "news", ring: true, captions: true },
};

// ---- reading the narration ------------------------------------------------------------------------------

const WORD_NUM: Record<string, number> = Object.fromEntries([
  ..."zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ").map((w, i) => [w, i]),
  ..."twenty thirty forty fifty sixty seventy eighty ninety".split(" ").map((w, i) => [w, (i + 2) * 10]),
]);
const WORD_BIG: Record<string, number> = { hundred: 100, thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };
/**
 * Spelled-out numbers as digits, so the rules below read narration written for the ear: "three hundred to eight fifty"
 * gives "300 to 850", "one in five" gives "1 in 5", "three cents" gives "$0.03", "twelve dollars" gives "$12".
 * A lone "one" stays a word ("one number") unless a count follows it ("one in", "one percent").
 */
export function spelled(text: string): string {
  const toks = text.split(/(\s+|-)/);
  const out: string[] = [];
  for (let i = 0; i < toks.length;) {
    const w = toks[i].toLowerCase().replace(/[.,;:!?]$/, "");
    if (!(w in WORD_NUM)) { out.push(toks[i]); i++; continue; }
    let total = 0, cur = 0, j = i, last = i, words = 0;
    while (j < toks.length) {
      const x = toks[j].toLowerCase().replace(/[.,;:!?]$/, "");
      if (/^(\s+|-)$/.test(toks[j])) { j++; continue; } // "and" ends a number: "between three hundred and eight fifty"
      if (x in WORD_NUM) { const v = WORD_NUM[x]; cur = cur > 0 && cur < 10 && v >= 10 && words === 1 ? cur * 100 + v : cur + v; }
      else if (x === "hundred") cur = (cur || 1) * 100;
      else if (x in WORD_BIG) { total += (cur || 1) * WORD_BIG[x]; cur = 0; }
      else break;
      words++; last = j; j++;
      if (/[.,;:!?]$/.test(toks[last])) break;
    }
    const next = toks.slice(last + 1).join("").trim().toLowerCase();
    if (words === 1 && w === "one" && !/^(in|out|percent|cents?|dollars?)\b/.test(next)) { out.push(toks[i]); i++; continue; }
    out.push(String(total + cur) + (toks[last].match(/[.,;:!?]$/)?.[0] ?? ""));
    i = last + 1;
  }
  return out.join("").replace(/(?<![$\d.])(\d+) cents?\b(?!\s+(?:in|out of)\s)/gi, (_, n) => `$${(Number(n) / 100).toFixed(2)}`).replace(/(?<![$\d.,])(\d[\d,]*(?:\.\d+)?) dollars?\b(?!\s+(?:in|out of)\s)/gi, "$$$1")
    // 300000 reads as 300,000 on screen (5+ digits only, so years and 4-digit amounts stay as they are)
    .replace(/(?<![\d.,])\d{5,}(?![\d.,])/g, (n) => Number(n).toLocaleString("en-US"));
}

const SCALE: Record<string, number> = { thousand: 1e3, k: 1e3, million: 1e6, m: 1e6, billion: 1e9, b: 1e9, bn: 1e9, trillion: 1e12, t: 1e12 };
export interface Money { value: number; text: string }
/** Dollar amounts in a sentence: "$40.8 trillion", "$78,000", "$1.2B". */
export function moneyIn(text: string): Money[] {
  return [...text.matchAll(/\$\s?(\d[\d,]*(?:\.\d+)?)(?:\s*(thousand|million|billion|trillion|bn|[kmbt])\b)?/gi)].map((m) => ({
    value: Number(m[1].replace(/,/g, "")) * (SCALE[(m[2] ?? "").toLowerCase()] ?? 1), text: m[0].replace(/\s+/g, " "),
  }));
}
/** Shares: "81%", "19 percent", "one in five" / "1 in 5" (as a percentage). */
export function shareIn(text: string): number | null {
  const p = text.match(/(\d+(?:\.\d+)?)\s?(?:%|percent\b)/i);
  if (p) return Number(p[1]);
  const W: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  const o = text.match(/\b(one|two|three|\d+) (?:[a-z]+ )?(?:in|out of) (every )?(two|three|four|five|six|seven|eight|nine|ten|\d+)\b/i);
  if (!o) return null;
  const a = W[o[1].toLowerCase()] ?? Number(o[1]), b = W[o[3].toLowerCase()] ?? Number(o[3]);
  return b > a ? Math.round((a / b) * 1000) / 10 : null;
}
export const yearsIn = (text: string) => [...new Set([...text.matchAll(/\b(1[5-9]\d\d|20\d\d)s?\b/g)].map((m) => Number(m[1])))];
/** Plain numbers that aren't years or money: "from 300 to 850". */
export const numbersIn = (text: string) => [...text.replace(/\$\s?\d[\d,.]*/g, " ").matchAll(/(?<![\w.])(\d[\d,]*(?:\.\d+)?)(?![\w%])/g)].map((m) => Number(m[1].replace(/,/g, ""))).filter((n) => !(n >= 1500 && n <= 2099 && Number.isInteger(n)));

const SOURCES = ["U.S. Treasury", "Treasury", "Federal Reserve", "the Fed", "FICO", "VantageScore", "Experian", "Equifax", "TransUnion", "Census Bureau", "Congressional Budget Office", "CBO", "IRS", "Bureau of Labor Statistics", "BLS", "Social Security Administration", "FDIC", "Consumer Financial Protection Bureau", "CFPB", "Federal Trade Commission", "FTC", "World Bank", "IMF", "Congress"];
/** Who a figure comes from, when the narration says so. */
export function sourceIn(text: string): string | null {
  const said = text.match(/\b[Aa]ccording to (?:the )?([A-Z][\w.&'-]*(?: (?:of )?[A-Z][\w.&'-]*){0,4})/);
  if (said) return said[1].replace(/[.,;:]+$/, "");
  const hit = SOURCES.find((s) => new RegExp(`\\b${s.replace(/[.]/g, "\\.")}\\b`).test(text));
  return hit && /\b(says|said|reports?|data|figures?|publish(es|ed)?|count|records?|survey|estimates?|shows?|uses?|calculates?|counts?)\b/i.test(text) ? hit.replace(/^the /, "") : null;
}

/** A few places with coordinates for satellite dives (no geocoding service needed). An agent can pass any lat/lon. */
export const PLACES: Record<string, { name: string; lat: number; lon: number }> = {
  "treasury building": { name: "The Treasury Building", lat: 38.8985, lon: -77.0339 }, "white house": { name: "The White House", lat: 38.8977, lon: -77.0365 },
  "capitol": { name: "The U.S. Capitol", lat: 38.8899, lon: -77.0091 }, "congress": { name: "The U.S. Capitol", lat: 38.8899, lon: -77.0091 },
  "federal reserve": { name: "The Federal Reserve", lat: 38.8928, lon: -77.0458 }, "washington": { name: "Washington, D.C.", lat: 38.8951, lon: -77.0364 },
  "wall street": { name: "Wall Street", lat: 40.7064, lon: -74.0094 }, "new york": { name: "New York City", lat: 40.7128, lon: -74.006 },
  "fort knox": { name: "Fort Knox", lat: 37.8833, lon: -85.9653 }, "silicon valley": { name: "Silicon Valley", lat: 37.3875, lon: -122.0575 },
  "los angeles": { name: "Los Angeles", lat: 34.0522, lon: -118.2437 }, "chicago": { name: "Chicago", lat: 41.8781, lon: -87.6298 },
  "detroit": { name: "Detroit", lat: 42.3314, lon: -83.0458 }, "las vegas": { name: "Las Vegas", lat: 36.1699, lon: -115.1398 },
  "san francisco": { name: "San Francisco", lat: 37.7749, lon: -122.4194 }, "minneapolis": { name: "Minneapolis", lat: 44.9778, lon: -93.265 },
  "omaha": { name: "Omaha", lat: 41.2565, lon: -95.9345 }, "atlanta": { name: "Atlanta", lat: 33.749, lon: -84.388 }, "houston": { name: "Houston", lat: 29.7604, lon: -95.3698 },
};
export function placeIn(text: string) {
  const t = text.toLowerCase();
  const k = Object.keys(PLACES).sort((a, b) => b.length - a.length).find((p) => new RegExp(`\\b${p}\\b`).test(t));
  return k ? PLACES[k] : null;
}

const STOP = new Set("a an the and or but of to in on at by for from with without about as is are was were be been being it its this that these those there their they them we you your our i he she his her my me us so if then than too very just only also not no yes do does did done can could will would should may might must have has had having into over under more most less least much many some any each every all both one two three what which who whom whose when where why how up down out off again further once here same own such few nor because until while during before after above below between through against among own say says said get gets got make makes made".split(" "));
/** Words worth searching an archive for: proper nouns first, then the longest content words. */
export function searchWords(text: string, n = 4): string {
  const words = text.replace(/[$%\d.,;:!?"“”()—–-]+/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w.toLowerCase()));
  const proper = words.filter((w, i) => /^[A-Z]/.test(w) && i > 0);
  const rest = words.filter((w) => !proper.includes(w)).sort((a, b) => b.length - a.length);
  return [...new Set([...proper, ...rest])].slice(0, n).join(" ");
}

/**
 * Archive searches that reliably find period photographs for money topics. Words from a sentence ("score", "number")
 * mostly find sports and signs, so a beat that mentions one of these ideas searches for its picture instead.
 */
export const CONCEPTS: [RegExp, string][] = [
  [/\b(mortgage|home ?loan|house|homes|housing)\b/i, "house construction 1940s photograph"],
  [/\b(lend|lender|lenders|loan|loans|borrow|borrowing)\b/i, "bank lobby customers"],
  [/\bcredit ?cards?\b/i, "credit card"],
  [/\b(bureau|bureaus|file|files|records?|information)\b/i, "accounting office 1950s"],
  [/\b(scor\w*|algorithm|formula|model|computer)\b/i, "IBM punched card machine operator"],
  [/\b(bank|banks|banking|deposit|savings)\b/i, "bank interior tellers 1920s"],
  [/\b(debt|deficit|treasury|government)\b/i, "United States Treasury Building"],
  [/\b(stock|stocks|market|shares|investor|wall street)\b/i, "New York Stock Exchange trading floor"],
  [/\b(pay|paid|payment|payments|bills?|on time)\b/i, "bookkeeping ledger"],
  [/\b(balance|balances|owe|owed|spend|spending)\b/i, "department store shoppers 1950s"],
  [/\b(dollar|dollars|cash|money|currency)\b/i, "Bureau of Engraving and Printing currency"],
  [/\b(income|wage|wages|salary|job|jobs|work)\b/i, "factory workers 1940s"],
  [/\b(old|age|history|years?|time|grow)\b/i, "old clock"],
];
export function pictureQuery(text: string, topic = ""): string {
  return (CONCEPTS.find(([re]) => re.test(text))?.[1] ?? CONCEPTS.find(([re]) => re.test(topic))?.[1]) || searchWords(text) || topic;
}

/** The line that goes on screen: the beat itself when short, else its strongest clause, at most about seven words. */
export function headline(text: string, max = 48): string {
  const t = text.trim().replace(/[.!?]+$/, "");
  if (t.length <= max) return t;
  const clauses = t.split(/(?:,(?!\d{3}\b)|[;:—–])\s*|\s-\s/).map((c) => c.trim()).filter((c) => c.split(/\s+/).length >= 2);
  const fit = clauses.filter((c) => c.length <= max).sort((a, b) => (/[$\d]/.test(b) ? 1 : 0) - (/[$\d]/.test(a) ? 1 : 0) || b.length - a.length)[0];
  if (fit) return fit.replace(/^(and|but|so|or)\s+/i, "").replace(/^./, (c) => c.toUpperCase());
  const words = t.split(/\s+/);
  let out = "";
  for (const w of words) { if ((out + " " + w).trim().length > max - 1) break; out = (out + " " + w).trim(); }
  return `${out}…`;
}
/** What a share is of: the words before it, without the verb ("Payment history counts for 35%" gives "Payment history"). */
export function shareLabel(text: string, fallback = "This share"): string {
  text = text.replace(/^according to [^,]*,\s*/i, "");
  const at = text.search(/\d+(?:\.\d+)?\s?(?:%|percent)|\b(?:one|two|three|\d+) (?:[a-z]+ )?(?:in|out of) /i);
  const words = text.slice(0, Math.max(0, at)).replace(SAYS, "").replace(/[^\w' -]/g, " ").trim().split(/\s+/).filter(Boolean);
  while (words.length && /^(about|around|nearly|almost|roughly|over|under|just|only|counts?|makes?|accounts?|is|are|was|were|for|of|up|holds?|owns?|takes?|gets?|pays?|goes|went|comes?|to|the|a|an|and|but|so)$/i.test(words.at(-1)!)) words.pop();
  const s = words.slice(-6).join(" ");
  if (s.split(" ").length >= 2) return s.replace(/^./, (c) => c.toUpperCase());
  // the share comes first ("90% of top lenders use it"): what follows it says what it is a share of
  const after = text.slice(Math.max(0, at)).replace(/^\S+\s?(?:%|percent)?\s*(?:of\s+)?/i, "").replace(/[.!?]+$/, "").trim();
  return /^\d+(?:\.\d+)?\s?(?:%|percent)/i.test(text.slice(Math.max(0, at))) && after.split(/\s+/).length >= 2 ? headline(after, 40).replace(/^./, (c) => c.toUpperCase()) : fallback;
}

/** A short caption for a figure: the beat without its amounts and filler openings ("This is", "It was"). */
const SAYS = /,?\s*(?:(?:according to|says|said|reports?|reported by)\b[^,.]*|(?:[A-Z][\w.]*\s)+(?:data|figures|numbers|records)\s(?:shows?|says?|suggests?))[.!?]?\s*$/;
export function labelOf(text: string, fallback = "", max = 56): string {
  const t = text.replace(SAYS, "").replace(/\$\s?\d[\d,]*(?:\.\d+)?(?:\s*(?:thousand|million|billion|trillion|bn|[kmbt])\b)?/gi, " ").replace(/\d[\d,]*(?:\.\d+)?\s?(%|percent)?/g, " ")
    .replace(/[.!?:;—–]+/g, " ").replace(/\s+,/g, ",").replace(/\s+/g, " ").trim()
    .replace(/^(?:(?:and|but|so|now|this|that|it|there|here|today)\s+)*(?:is|was|are|were|'s)?\s*/i, "").replace(/[\s,]+$/, "");
  const h = t.split(/\s+/).length >= 2 ? headline(t, max) : fallback;
  return h.replace(/,$/, "");
}
const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, "")}…`);

/** Dollar or plain values on a card: 40.83 + "T" for trillions, 78,000 for thousands. */
export function cardValue(v: number) {
  for (const [d, u] of [[1e12, "T"], [1e9, "B"], [1e6, "M"]] as const) if (Math.abs(v) >= d) return { value: Math.round((v / d) * 100) / 100, unit: u, decimals: 2 };
  return { value: v, unit: "", decimals: Number.isInteger(v) ? 0 : 2 };
}
const money = (v: number) => { const c = cardValue(v); return `$${c.value.toLocaleString("en-US", { minimumFractionDigits: c.unit ? 2 : 0, maximumFractionDigits: 2 })}${c.unit ? { T: " trillion", B: " billion", M: " million" }[c.unit] : ""}`; };

// ---- beats ----------------------------------------------------------------------------------------------

export interface Unit { text: string; start: number; end: number }
export interface Beat { text: string; start: number; end: number; sentence?: string; part?: number }
export interface Word { text: string; start: number; end: number }

/** Sentences of the narration, each spoken as its own line so its timing is exact. */
export const sentences = (script: string) => paragraphs(script).flat();
const paragraphs = (script: string) => ops.narrationOf(script).map((para) => para.split(/(?<=[.!?]["”’)]?)\s+(?=["“(]?[A-Z0-9$])/).map((s) => s.trim()).filter(Boolean));

/**
 * Cut the spoken units into beats of about 2.5 to 4 seconds: long units split at a comma (or between words) near
 * an even share of their time; a short unit joins its neighbour. Word timings, when there are any, place the cuts.
 */
export function splitBeats(units: Unit[], words: Word[] = [], o: { min?: number; max?: number } = {}): Beat[] {
  const min = o.min ?? 1.8, max = o.max ?? 4.5;
  const out: Beat[] = [];
  for (const u of units) {
    const dur = u.end - u.start;
    const n = dur > max ? Math.max(2, Math.round(dur / 3.3)) : 1;
    if (n === 1) { out.push({ ...u, sentence: u.text, part: 0 }); continue; }
    const toks = u.text.split(/\s+/);
    const inside = words.filter((w) => w.start >= u.start - 0.05 && w.end <= u.end + 0.05);
    let from = 0, t0 = u.start;
    for (let i = 1; i <= n; i++) {
      let to = toks.length;
      if (i < n) {
        const ideal = Math.round((toks.length * i) / n);
        // prefer a cut right after a comma within two words of the even split
        to = [0, 1, -1, 2, -2].map((d) => ideal + d).find((j) => j > from && j < toks.length && /[,;:—]$/.test(toks[j - 1])) ?? Math.max(from + 1, ideal);
      }
      const t1 = i === n ? u.end : inside.length ? inside[Math.min(inside.length - 1, Math.round((inside.length * to) / toks.length))].start
        : u.start + dur * (toks.slice(0, to).join(" ").length / u.text.length);
      out.push({ text: toks.slice(from, to).join(" "), start: t0, end: t1, sentence: u.text, part: i - 1 });
      from = to; t0 = t1;
    }
  }
  // a beat shorter than min joins the one before it (or the next one, for the first)
  for (let i = 0; i < out.length; i++) {
    if (out.length < 2 || out[i].end - out[i].start >= min) continue;
    // prefer a piece of the same sentence, so a beat rarely runs across a full stop
    const same = (k: number) => out[k] && out[k].sentence === out[i].sentence;
    const len = (k: number) => (out[k] ? out[k].end - out[k].start : Infinity); // otherwise the shorter neighbour, so merges stay near 4 s
    const j = i > 0 && same(i - 1) ? i - 1 : same(i + 1) ? i + 1 : len(i - 1) <= len(i + 1) ? i - 1 : i + 1, [a, b] = j < i ? [out[j], out[i]] : [out[i], out[j]];
    out.splice(Math.min(i, j), 2, { text: `${a.text} ${b.text}`, start: a.start, end: b.end, sentence: a.sentence === b.sentence ? a.sentence : `${a.sentence} ${b.sentence}`, part: a.part });
    i = Math.max(-1, Math.min(i, j) - 1);
  }
  return out;
}

// ---- scenes ---------------------------------------------------------------------------------------------

export interface PlannedBeat {
  scene: Scene; cartridgeId?: string; props: Record<string, unknown>;
  imageQuery?: string; imageAssetId?: string; place?: { name: string; lat: number; lon: number }; places?: { name: string; lat: number; lon: number }[];
  why: string;
}

/** An archive picture with the beat's headline: layouts and sides take turns so consecutive pictures differ. */
export function photoPlan(text: string, look: Look, index: number, topic?: string, why = "an archive picture", bare = false): PlannedBeat {
  const layout = look.photos[index % look.photos.length], years = yearsIn(text), src = sourceIn(text);
  const stamp = years[0] ? String(years[0]) : src ? cut(src.toUpperCase(), 40) : "";
  if (layout === "parallax") return { scene: "photo", why, imageQuery: pictureQuery(text, topic), props: {
    caption: bare ? "" : headline(text, 48), sub: bare ? "" : stamp, focusX: 0.5, focusY: 0.42 } };
  return { scene: "evidence", why, imageQuery: pictureQuery(text, topic), props: {
    heading: bare ? "" : headline(text, layout === "panel" ? 40 : 48), stamp: bare ? "" : stamp, sub: "",
    layout: bare ? "full" : layout, side: index % 4 < 2 ? "right" : "left", mark: !bare && look.ring && !!(years[0] || src), markX: 0.5, markY: 0.5, markR: 0.13, pan: index % 2 ? -0.4 : 0.4 } };
}

/** A dive from orbit onto a place, with the beat's figure (or the place's name) as the reading. */
export function satellitePlan(text: string, place: { name: string; lat: number; lon: number }): PlannedBeat {
  const m = moneyIn(spelled(text)), src = sourceIn(text);
  return { scene: "satellite", why: `names a place (${place.name})`, place, props: {
    place: cut(place.name.toUpperCase(), 40), coords: `${Math.abs(place.lat).toFixed(4)}° ${place.lat >= 0 ? "N" : "S"}   ${Math.abs(place.lon).toFixed(4)}° ${place.lon >= 0 ? "E" : "W"}`,
    label: cut((src ?? headline(text, 40)).toUpperCase(), 40), reading: cut(m[0] ? money(m[0].value) : place.name, 24), note: cut(src ? `Source: ${src}` : "", 60) } };
}

/** Every known place a sentence names, in the order it names them. */
export function placesIn(text: string) {
  const t = text.toLowerCase(), seen = new Set<string>();
  return Object.keys(PLACES).sort((a, b) => b.length - a.length).map((k) => ({ k, at: t.search(new RegExp(`\\b${k}\\b`)) })).filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at).map((x) => PLACES[x.k]).filter((p) => !seen.has(p.name) && !!seen.add(p.name));
}

/**
 * The map that frames a route: a lon/lat box around every stop with a margin, shaped like the frame (equirectangular,
 * so latitude is scaled by cos(lat)), and each stop as x, y shares of that map.
 */
export function routeFrame(stops: { lat: number; lon: number }[], W: number, H: number) {
  const lons = stops.map((s) => s.lon), lats = stops.map((s) => s.lat);
  const cLon = (Math.min(...lons) + Math.max(...lons)) / 2, cLat = (Math.min(...lats) + Math.max(...lats)) / 2, k = Math.cos((cLat * Math.PI) / 180);
  const spanLon = Math.max(8, (Math.max(...lons) - Math.min(...lons)) * 1.6, ((Math.max(...lats) - Math.min(...lats)) * 1.6 * W) / H / k);
  const spanLat = Math.min(170, (spanLon * H * k) / W);
  const box = { west: cLon - spanLon / 2, east: cLon + spanLon / 2, south: Math.max(-85, cLat - spanLat / 2), north: Math.min(85, cLat + spanLat / 2) };
  return { ...box, stops: stops.map((s) => ({ x: Math.round(((s.lon - box.west) / (box.east - box.west)) * 1000) / 1000, y: Math.round(((box.north - s.lat) / (box.north - box.south)) * 1000) / 1000 })) };
}

const PEOPLE = /\b(people|persons?|adults?|americans?|households?|families|consumers?|borrowers?|workers?|students?|users?|customers?|voters?|men|women|children|kids|teens?|parents?|homeowners?|renters?|employees?|applicants?|cardholders?|of us|retirees?|seniors?|residents?|citizens?|graduates?)\b/i;
const ROUTE = /\b(from|between|across|route|drove|flew|shipped|moved|travel\w*|journey|path|road)\b/i;
const NEWS = /\b(headlines?|announced|announcement|front page|made the news|newspapers?|reported that|press release)\b/i;
/** The clause of a sentence that carries a year, without the year: "built their first system in 1958" gives "Built their first system". */
export function dateLabel(text: string, year: number): string {
  const parts = text.split(/(?:,(?!\d{3}\b)|[;:])\s*|\s(?:and then|then|but)\s/i);
  const c = parts.find((x) => x.includes(String(year))) ?? text;
  const t = c.replace(new RegExp(`\\s*\\b(?:in|by|since|until|from|of|around|circa|back in)?\\s*${year}s?\\b`, "i"), "").replace(/[.!?]+$/, "").trim();
  return t.split(/\s+/).length >= 2 ? headline(t, 60).replace(/^./, (x) => x.toUpperCase()) : String(year);
}
/** Every dated moment in a script, oldest first: the cards of the timeline rail. */
export function datesIn(lines: string[]) {
  const out = new Map<number, string>();
  for (const l of lines) for (const y of yearsIn(l)) if (!out.has(y)) out.set(y, dateLabel(l, y));
  return [...out].sort((a, b) => a[0] - b[0]).map(([year, label]) => ({ year, label }));
}
/** The first value in a piece of text: money, a share or a plain number, with how to show it. */
function valueIn(t: string): { v: number; prefix: string; suffix: string; decimals: number } | null {
  const m = moneyIn(t)[0], p = t.match(/(\d+(?:\.\d+)?)\s?(?:%|percent\b)/i), n = numbersIn(t)[0];
  if (m) { const c = cardValue(m.value); return { v: c.value, prefix: "$", suffix: c.unit, decimals: c.unit ? 2 : Number.isInteger(c.value) ? 0 : 2 }; }
  if (p) return { v: Number(p[1]), prefix: "", suffix: "%", decimals: p[1].includes(".") ? 1 : 0 };
  if (n !== undefined) return { v: n, prefix: "", suffix: "", decimals: Number.isInteger(n) ? 0 : 1 };
  return null;
}

/** Pick a scene for a beat from what it says, and fill the scene's text from the beat. */
export function pickScene(text: string, ctx: { look: Look; prev?: Scene; topic?: string; year?: number; channel?: string; index?: number; dates?: { year: number; label: string }[] } = { look: LOOKS["documentary-gold"] }): PlannedBeat {
  const look = ctx.look;
  text = spelled(text);
  const m = moneyIn(text), share = shareIn(text), years = yearsIn(text), src = sourceIn(text), nums = numbersIn(text), place = placeIn(text.replace(/\baccording to [^,.]*/i, ""));
  const change = /\b(grew|grow|rose|rise|risen|jumped|fell|fall|dropped|from|up from|down from|ago|was|increase|decrease|doubled|went)\b/i.test(text);
  const photo = (why: string) => photoPlan(text, look, ctx.index ?? 0, ctx.topic, why);
  // places: two or more on a journey is a route on a map; one is a dive from orbit
  const places = placesIn(text.replace(/\baccording to [^,.]*/i, ""));
  if (places.length >= 2 && ROUTE.test(text)) return { scene: "route", why: `a route (${places.map((p) => p.name).join(" to ")})`, places, props: {
    title: cut(headline(text, 60), 60), stops: places.slice(0, 6).map((p) => ({ label: cut(p.name, 28), sub: "" })) } };
  if (place) return satellitePlan(text, place);
  // A against B: a value on each side of "vs", "compared with", "while"
  const vs = text.split(/\s(?:vs\.?|versus|compared (?:with|to)|while|whereas)\s/i);
  if (vs.length === 2) {
    const a = valueIn(vs[0]), b = valueIn(vs[1]);
    if (a && b && a.suffix === b.suffix) return { scene: "versus", why: "a comparison of two things", props: {
      title: cut((src ?? "").toUpperCase(), 60), a: { name: cut(labelOf(vs[0], "One side", 24), 24), note: "" }, b: { name: cut(labelOf(vs[1], "The other", 24), 24), note: "" },
      rows: [{ label: "", a: a.v, b: b.v, prefix: a.prefix, suffix: a.suffix, decimals: Math.max(a.decimals, b.decimals), better: "none" }] } };
  }
  // numbers over time: each year with its value is a point on a line graph
  const vals = m.length >= 2 ? m.map((x) => x.value) : nums;
  if (years.length >= 2 && vals.length === years.length) {
    const big = m.length >= 2 ? cardValue(Math.max(...vals)) : null, div = big?.unit ? { T: 1e12, B: 1e9, M: 1e6 }[big.unit as "T"] : 1;
    const pts = years.map((y, i) => [y, Math.round((vals[i] / div) * 100) / 100] as [number, number]);
    const last = pts.reduce((a, q) => (q[0] > a[0] ? q : a));
    const fmt = `${m.length >= 2 ? "$" : ""}${last[1].toLocaleString("en-US")}${big?.unit ? ` ${{ T: "trillion", B: "billion", M: "million" }[big.unit as "T"]}` : ""}`;
    const lead = text.slice(0, text.search(/[$\d]/)).replace(/[\s,]*\b(?:was|is|were|are|at|of|in|reached|hit|stood at|about|around|from)\s*$/i, "").trim();
    return { scene: "graph", why: "numbers over time", props: { title: cut(lead.length > 2 ? lead.replace(/^./, (c) => c.toUpperCase()) : ctx.topic ?? "Over time", 60), sub: src ? cut(`Source: ${src}`, 60) : "",
      points: pts, prefix: m.length >= 2 ? "$" : "", suffix: big?.unit ?? "", decimals: big?.unit ? 1 : 0, callouts: [{ x: last[0], label: cut(fmt, 28), sub: String(last[0]) }] } };
  }
  if (m.length >= 2 && change) {
    const [a, b] = m, ca = cardValue(a.value), cb = cardValue(b.value);
    // the older figure goes first: "a year ago it was X" usually comes second in the sentence
    const [x, y] = /\b(ago|was|from)\b/i.test(text.slice(text.indexOf(b.text))) && !/\bfrom\b/i.test(text.slice(0, text.indexOf(b.text))) ? [b, a] : [a, b];
    const [cx, cy] = x === a ? [ca, cb] : [cb, ca];
    const d = y.value - x.value, cd = cardValue(Math.abs(d));
    if (look.change === "news" && cx.unit === cy.unit) return { scene: "news", why: "a before-and-after amount", props: {
      tab: cut((ctx.topic ?? "THE NUMBER").toUpperCase(), 24), headline: cut(text.replace(/[.!?]+$/, ""), 80), sub: "",
      a: { label: years[0] ? String(years[0]) : "BEFORE", value: cx.value, prefix: "$", unit: cx.unit }, b: { label: years[1] ? String(years[1]) : "NOW", value: cy.value, prefix: "$", unit: cy.unit },
      decimals: cx.decimals, delta: cut(`${d >= 0 ? "+" : "−"} $${cd.value}${cd.unit}`, 20), source: src ? cut(`SOURCE: ${src.toUpperCase()}`, 46) : "", bug: cut((ctx.channel ?? "").toUpperCase(), 20) } };
    return { scene: "counter", why: "a before-and-after amount", props: { from: x.value, to: y.value, prefix: "$", label: cut((src ?? labelOf(text, ctx.topic)).toUpperCase(), 80), rate: cut(`${d >= 0 ? "+" : "−"} ${money(Math.abs(d))}`, 60), note: "" } };
  }
  const range = text.match(/\b(from )?(\d[\d,]*) to (\d[\d,]*)\b/i);
  if (range && !m.length && !yearsIn(`${range[2]} ${range[3]}`).length) {
    const a = Number(range[2].replace(/,/g, "")), b = Number(range[3].replace(/,/g, "")), full = !!range[1];
    return { scene: "news", why: "a range of values", props: { tab: cut((ctx.topic ?? "THE RANGE").toUpperCase(), 24), headline: cut(text.replace(/[.!?]+$/, ""), 80), sub: "",
      a: { label: full ? "LOWEST" : "FROM", value: a, prefix: "", unit: "" }, b: { label: full ? "HIGHEST" : "TO", value: b, prefix: "", unit: "" }, decimals: 0, delta: full ? cut(`${(b - a).toLocaleString("en-US")} POINTS`, 20) : "", source: src ? cut(`SOURCE: ${src.toUpperCase()}`, 46) : "", bug: cut((ctx.channel ?? "").toUpperCase(), 20) } };
  }
  // one share of people (a second one makes it a record of figures)
  const stats = text.match(/\d+(?:\.\d+)?\s?(?:%|percent)|\b\d+ (?:[a-z]+ )?(?:in|out of) (?:every )?\d+/gi)?.length ?? 0;
  if (share !== null && share > 0 && share < 100 && PEOPLE.test(text) && stats === 1) {
    // "1 in 5 Americans": a crowd of 5 (up to 20); a percentage: a crowd of 100
    const o = text.match(/\b(\d+) (?:[a-z]+ )?(?:in|out of) (?:every )?(\d+)\b/i), few = !!o && Number(o[2]) <= 20 && Number(o[1]) < Number(o[2]);
    const count = few ? Number(o![1]) : Math.max(1, Math.min(99, Math.round(share))), total = few ? Number(o![2]) : 100;
    const stat = few ? o![0] : text.match(/\d+(?:\.\d+)?\s?(?:%|percent)(?:\s+of)?/i)?.[0] ?? "";
    const after = text.slice(text.indexOf(stat) + stat.length).trim(), rest = (after.split(/\s+/).length >= 3 ? after : (src ? text.replace(SAYS, "") : text).replace(stat, "")).replace(/^[\s,]*(?:about|nearly|almost|roughly|over|under)?\s*/i, "").replace(/[.!?]+$/, "").trim();
    return { scene: "crowd", why: "a share of people", props: { count, total, big: cut(few ? `${count} in ${total}` : `${share}%`, 16),
      label: cut(rest.split(/\s+/).length >= 2 ? headline(rest, 70) : labelOf(text, "people", 70), 70), source: src ? cut(`Source: ${src}`, 60) : "" } };
  }
  if (src && nums.length + m.length >= 2 && ctx.prev !== "record") {
    const vals = [...m.map((x) => ({ v: x.text, at: text.indexOf(x.text) })), ...nums.map((n) => ({ v: n.toLocaleString("en-US"), at: text.search(new RegExp(`\\b${n.toLocaleString("en-US").replace(/[.,]/g, "\\$&")}\\b`)) }))].sort((a, b) => a.at - b.at).slice(0, 4);
    const rows = vals.map((x, i) => ({ k: cut(text.slice(i ? vals[i - 1].at + vals[i - 1].v.length : 0, x.at).replace(/^[\s,;:.]+|[\s,;:]+$/g, "").split(/\s+/).slice(-5).join(" ") || "Figure", 46), v: cut(x.v, 24) }));
    return { scene: "record", why: `a sourced figure (${src})`, props: { title: cut(src, 60), source: cut(`SOURCE · ${src.toUpperCase()}`, 70), date: years[0] ? `RECORD YEAR  ${years[0]}` : "", rows, highlight: rows.length - 1, foot: "Transcription of the published figures" } };
  }
  if (m.length && m[0].value >= 100) {
    if (ctx.prev === "counter" && look.photos.length) return photo("a second amount in a row: a picture instead");
    return { scene: "counter", why: "a dollar amount", props: { from: Math.round(m[0].value * 0.97), to: m[0].value, prefix: "$", label: cut(labelOf(text, ctx.topic).toUpperCase(), 80), rate: "", note: src ? cut(`Source: ${src}`, 140) : "" } };
  }
  if (share !== null && share > 0 && share < 100) return { scene: "bars", why: "a share of a whole", props: {
    title: cut(headline(text, 60), 60), parts: [{ label: cut(shareLabel(text, labelOf(text, "This share")), 40), value: `${share}%`, pct: share }, { label: "Everything else", value: `${Math.round((100 - share) * 10) / 10}%`, pct: 100 - share }] } };
  if (NEWS.test(text)) return { scene: "headline", why: "it made the news", props: {
    headline: cut(headline(text, 70), 90), date: years[0] ? String(years[0]) : "", circle: cut(text.match(/\$?\d+(?:[.,]\d+)*(?:\s?(?:%|percent|million|billion|trillion))?/i)?.[0] ?? "", 40) } };
  // dates: a rail of the film's dated moments that travels to this one
  const dates = ctx.dates && ctx.dates.length >= 2 && ctx.dates.some((x) => years.includes(x.year)) ? ctx.dates : years.length >= 2 ? years.map((y) => ({ year: y, label: dateLabel(text, y) })).sort((a, b) => a.year - b.year) : [];
  if (years.length && dates.some((x) => x.year === years.at(-1))) {
    const at = dates.findIndex((x) => x.year === years.at(-1)), lo = Math.max(0, Math.min(at - 2, dates.length - 6)), win = dates.slice(lo, lo + 6);
    const focus = at - lo, from = years.length >= 2 ? win.findIndex((x) => x.year === years[0]) : -1;
    return { scene: "rail", why: years.length >= 2 ? "several years" : "a dated moment", props: { items: win.map((x) => ({ year: String(x.year), title: cut(x.label, 60), sub: "" })), focus, ...(from >= 0 && from !== focus ? { from } : {}) } };
  }
  return photo(years.length ? "a moment in history" : "no number or place: an archive picture");
}

// ---- building ---------------------------------------------------------------------------------------------

export const voiceOk = (v: string) => /^[a-z]{2}_[a-z]+$/.test(v);
const SCENES = Object.keys(CARTRIDGE) as [Scene, ...Scene[]];
/** What make_documentary takes, for the REST route and the MCP tool alike. */
export const DocShape = z.object({
  title: z.string().min(1).max(120).describe("the film's title (also the closing card and the fallback picture search)"),
  script: z.string().max(20000).optional().describe("the narration: plain paragraphs, or a written script whose NARRATOR blocks are read"),
  beats: z.array(z.object({
    text: z.string().min(1).max(400).describe("words spoken in this beat (one or more whole sentences, or a clause ending at a comma)"),
    scene: z.enum(SCENES).optional(), cartridgeId: z.string().optional(), props: z.record(z.string(), z.unknown()).optional(),
    imageQuery: z.string().max(120).optional(), imageAssetId: z.string().optional(),
    place: z.object({ name: z.string().max(40), lat: z.number().min(-85).max(85), lon: z.number().min(-180).max(180) }).optional(),
  })).max(80).optional().describe("your own beat plan, spoken in order; replaces script. Leave scene out to let the built-in picker choose"),
  look: z.enum(Object.keys(LOOKS) as [string, ...string[]]).default("documentary-gold"),
  aspect: z.enum(["16:9", "9:16"]).optional().describe("defaults to the look's shape"),
  voice: z.string().regex(/^[a-z]{2}_[a-z]+$/).default("am_michael").describe("a local Kokoro voice: am_michael, am_adam, af_heart, af_bella, bm_george, bf_emma…"),
  speed: z.number().min(0.7).max(1.4).optional(), channel: z.string().max(20).optional().describe("channel name for the news bug and the closing card"),
  music: z.enum([...find.MUSIC_MOODS, "none"]).optional().describe("mood of the music bed (defaults to the look's)"), endCard: z.boolean().default(true),
  broll: z.enum(["mix", "video", "stills"]).default("mix").describe("picture beats: archive film clips where found (video), every other one (mix), or still photos only (stills)"),
});
export const DocArgs = DocShape.refine((a) => a.script?.trim() || a.beats?.length, "give a script or beats");
export interface DocInput {
  title: string; script?: string; voice?: string; speed?: number; look?: string; aspect?: "16:9" | "9:16"; channel?: string;
  /** your own beat plan: each beat is spoken in order; give scene or cartridgeId (+props) and optionally imageQuery, imageAssetId or place */
  beats?: { text: string; scene?: Scene; cartridgeId?: string; props?: Record<string, unknown>; imageQuery?: string; imageAssetId?: string; place?: { name: string; lat: number; lon: number } }[];
  music?: find.Mood | "none"; endCard?: boolean; broll?: "mix" | "video" | "stills";
}

/** Arguments for creating the project a documentary is built in. */
export function docProjectArgs(projectId: string, a: DocInput) {
  const look = LOOKS[a.look ?? "documentary-gold"];
  if (!look) throw new Error(`unknown look "${a.look}". Available: ${Object.keys(LOOKS).join(", ")}`);
  const tall = (a.aspect ?? look.aspect) === "9:16";
  return { projectId, title: a.title.slice(0, 80), blueprint: tall ? "short" as const : "documentary" as const, stylePack: "noir-doc", styleTokens: look.tokens, soundPalette: "none", topic: a.title.slice(0, 500), script: (a.script ?? a.beats?.map((b) => b.text).join("\n\n") ?? "").slice(0, 20000), ...(tall ? { width: 1080, height: 1920 } : {}) };
}

export interface DocReport {
  projectId: string; durationSec: number; look: string; voice: string;
  beats: { shotId: string; startSec: number; endSec: number; text: string; scene: Scene | string; cartridgeId: string; why: string }[];
  music?: { title: string; credit: string }; check: { ok: boolean; errors: string[] }; selfCheck: { shotId: string; ok: boolean; mean: number; std: number; fixed?: string }[];
  stills: string; credits: string; notes: string[];
}

type Step = (step: string, summary?: string) => void;
/** The voice seam: tests replace speak with a stub that writes a silent WAV. */
export const voice = { speak: undefined as undefined | ((lines: string[], out: string, o: object) => Promise<{ durationSec: number; lines?: [number, number][] } | null>) };

/** Build a documentary into an existing (empty) project. Steps report progress; the result says what was made and checked. */
export async function makeDocumentary(projectId: string, a: DocInput, o: { by?: string; step?: Step; selfCheck?: boolean } = {}): Promise<DocReport> {
  const by = o.by ?? "documentary", step = o.step ?? (() => {}), notes: string[] = [];
  const look = LOOKS[a.look ?? "documentary-gold"];
  if (!look) throw new Error(`unknown look "${a.look}"`);
  const vo = a.voice ?? "am_michael";
  if (!voiceOk(vo)) throw new Error(`"${vo}" is not a voice name (like am_michael or af_heart)`);
  const p0 = await load(projectId), fps = p0.config.fps, W = p0.config.width, H = p0.config.height;
  const lines = a.beats?.length ? a.beats.map((b) => b.text.trim()).filter(Boolean) : sentences(a.script ?? "");
  if (!lines.length) throw new Error("The script has nothing to say.");
  if (lines.join(" ").length > 20000) throw new Error("The script is too long for one film (20,000 characters at most).");

  // 1. voice: each sentence (or each beat of your plan) is its own line, so we know exactly when it is spoken
  step("voice", `${lines.length} lines`);
  // a short breath between sentences, a longer one between paragraphs; a plan's mid-sentence beats run on
  const gaps = a.beats?.length ? lines.map((l) => (/[.!?]["”’)]?$/.test(l) ? 0.35 : 0.12)) : paragraphs(a.script ?? "").flatMap((ps) => ps.map((_, j) => (j === ps.length - 1 ? 0.6 : 0.3)));
  const v = await ops.makeVoiceover(projectId, { script: "", lines, voice: vo, speed: a.speed, gaps, speak: voice.speak }, by);
  const LEAD = 0.5;
  await ops.updateClip(projectId, v.assetId, { startFrame: Math.round(LEAD * fps) }, { by, record: false });
  const spans = v.spans ?? spreadEvenly(lines, v.durationSec);
  const words = ((await load(projectId)).assets[v.assetId]?.transcript ?? []) as Word[];
  const units = lines.map((t, i) => ({ text: t, start: spans[i][0], end: spans[i][1] }));
  let beats: Beat[];
  if (a.beats?.length) beats = units.map((u) => ({ ...u }));
  else beats = splitBeats(units, words);
  // each beat runs from just before its first word to just before the next beat's first word
  const tEnd = LEAD + v.durationSec + 0.4;
  const starts = beats.map((b, i) => (i === 0 ? 0 : Math.max(0, LEAD + b.start - 0.12)));

  // 2. scenes
  step("plan", `${beats.length} beats`);
  const plans: PlannedBeat[] = [];
  const dates = datesIn(lines.map(spelled)); // every dated moment in the film: the timeline rail's cards
  beats.forEach((b, i) => {
    const mine = a.beats?.[i];
    const later = !mine && (b.part ?? 0) > 0;
    const auto = pickScene(later ? b.text : b.sentence ?? b.text, { look, prev: plans[i - 1]?.scene, topic: a.title, channel: a.channel, index: i, dates });
    if (later && (PICTURE.has(auto.scene) || auto.scene === plans[i - 1]?.scene)) {
      // the rest of a long sentence: a picture on its own, so the words on screen aren't a broken half-sentence
      plans.push(photoPlan(b.sentence ?? b.text, look, i, a.title, "the rest of a long sentence", true)); return;
    }
    const prev = plans[i - 1];
    // the rail again: the camera travels on from the card the last shot ended on
    if (auto.scene === "rail" && prev?.scene === "rail" && auto.props.from === undefined) {
      const was = (prev.props.items as { year: string }[])[prev.props.focus as number]?.year, at = (auto.props.items as { year: string }[]).findIndex((x) => x.year === was);
      if (at >= 0 && at !== auto.props.focus) auto.props.from = at;
    }
    if (!mine && auto.scene === "bars" && prev?.scene === "bars") {
      // shares in a row build one bar: each new share joins the parts already shown
      const shown = (prev.props.parts as { label: string; value: string; pct: number }[]).filter((x) => x.label !== "Everything else");
      const mineParts = (auto.props.parts as { label: string; value: string; pct: number }[]).slice(0, 1).flatMap((x) =>
        /\beach\b/i.test(b.text) && / and /.test(x.label) ? x.label.split(/ and | & /).map((l) => ({ ...x, label: cut(l.replace(/^(your|the) /i, "").replace(/^./, (c) => c.toUpperCase()), 40) })) : [x]);
      const parts = [...shown, ...mineParts], used = parts.reduce((s, x) => s + x.pct, 0);
      if (used <= 100.5 && parts.length <= 5 - (used < 99.5 ? 1 : 0)) {
        auto.props.parts = used < 99.5 ? [...parts, { label: "Everything else", value: `${Math.round((100 - used) * 10) / 10}%`, pct: 100 - used }] : parts;
        auto.why = "a share that adds to the bar before it";
      }
    }
    if (!mine) { plans.push(auto); return; }
    // what the plan asks for: a scene, a ready-made cartridge, a place (a satellite dive) or a picture
    const sceneOfCart = (Object.keys(CARTRIDGE) as Scene[]).find((k) => CARTRIDGE[k] === mine.cartridgeId);
    const want = mine.scene ?? sceneOfCart ?? (mine.place ? "satellite" : mine.imageQuery || mine.imageAssetId ? "evidence" : undefined);
    let base = auto;
    if (want && want !== auto.scene) {
      if (want === "evidence" && !PICTURE.has(auto.scene)) base = photoPlan(b.text, look, i, a.title, "your plan");
      else if (want === "evidence") base = auto;
      else if (want === "photo" && !mine.props) base = { ...photoPlan(b.text, { ...look, photos: ["parallax"] }, i, a.title, "your plan") };
      else if (want === "satellite" && mine.place) base = satellitePlan(b.text, mine.place);
      else if (want === "title") base = { scene: "title", props: { title: headline(b.text, 60), subtitle: "" }, why: "your plan" };
      else if (mine.props) base = { scene: want, props: {}, why: "your plan" };
      else notes.push(`beat ${i + 1}: a ${want} scene needs props; kept the ${auto.scene} scene`);
    }
    const custom = mine.cartridgeId && !sceneOfCart; // any other cartridge: only the plan's own props
    plans.push({ ...base, ...pick(mine), ...(mine.cartridgeId ? { cartridgeId: mine.cartridgeId } : {}),
      props: custom ? { ...(mine.props ?? {}) } : { ...base.props, ...(mine.props ?? {}) }, why: want || mine.props ? "your plan" : base.why });
  });

  // 3. pictures, plates and music
  step("assets", "finding free pictures");
  const used = new Set<string>(), queryCache = new Map<string, find.Found[]>(), plateCache = new Map<string, { assetId: string; source: string }[]>();
  const pictures: { assetId: string; tag: string }[] = []; // every picture in the film with its source tag, to fall back on
  const findPicture = async (query: string | undefined, skip = 0): Promise<{ assetId: string; tag: string } | null> => {
    for (const q of [...new Set([query, pictureQuery(a.title, ""), a.title].filter(Boolean))] as string[]) {
      if (!queryCache.has(q)) queryCache.set(q, await find.findImages(q, { limit: 10 }).then((r) => { if (r.skipped.length) notes.push(...r.skipped.map((s) => `image search: ${s}`)); return r.results; }).catch((e) => { notes.push(`image search failed: ${e.message}`); return []; }));
      // pictures whose title shares a word with the search come first: the rest only matched somewhere in a long description
      const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 3 && !/^\d+s?$/.test(w));
      const hits = (f: find.Found) => words.filter((w) => f.title.toLowerCase().includes(w)).length;
      const fits = (f: find.Found) => ((f.width ?? 16) > (f.height ?? 9)) === W > H ? 1 : 0; // a picture the frame's shape crops less
      const ok = queryCache.get(q)!.filter((f) => !used.has(f.url) && Math.max(f.width ?? 2000, f.height ?? 2000) >= 1000 && !/\.png/i.test(f.url) && hits(f) > 0)
        .sort((x, y) => hits(y) + fits(y) - hits(x) - fits(x));
      for (const f of ok.slice(skip)) {
        used.add(f.url);
        try {
          const r = await find.addFoundImage(projectId, f, by);
          pictures.push({ assetId: r.assetId, tag: cut(`PHOTO · ${{ wikimedia: "WIKIMEDIA COMMONS", loc: "LIBRARY OF CONGRESS", nasa: "NASA" }[f.source]}`, 48) });
          return pictures[pictures.length - 1];
        } catch (e) { notes.push(`skipped a picture: ${e instanceof Error ? e.message : e}`); }
      }
    }
    return null;
  };
  // moving footage for a picture beat that a clip can cover and clearly fits ("mix": never two in a row); null means a still
  const filmCache = new Map<string, find.FoundVideo[]>();
  let lastFilm = -2;
  const findFootage = async (i: number, q: PlannedBeat): Promise<{ assetId: string; tag: string } | null> => {
    const mode = a.broll ?? "mix", dur = (i + 1 < beats.length ? starts[i + 1] : tEnd) - starts[i], beat = beats[i].sentence ?? beats[i].text;
    if (mode === "stills" || q.scene === "object" || q.imageAssetId || (mode === "mix" && lastFilm === i - 1) || dur > find.CLIP_SEC - 0.2) return null;
    const years = yearsIn(spelled(beat)).length ? yearsIn(spelled(beat)) : dates.map((x) => x.year);
    for (const query of find.footageQueries(a.title, beat, lines.join(" "))) {
      if (!filmCache.has(query)) filmCache.set(query, await find.findVideos(query, { limit: 6 }).then((r) => { notes.push(...r.skipped.map((s) => `video search: ${s}`)); return r.results; }).catch(() => []));
      for (const f of filmCache.get(query)!.filter((f) => !used.has(f.url) && (f.durationSec ?? find.CLIP_SEC) >= dur && !find.footageFit(f, { topic: a.title, beat, years }))) {
        used.add(f.url);
        try {
          const r = await find.addFoundVideo(projectId, f, by);
          if (r.durationSec >= dur) { lastFilm = i; return { assetId: r.assetId, tag: `FILM · ${{ archive: "PRELINGER ARCHIVES", wikimedia: "WIKIMEDIA COMMONS", nasa: "NASA" }[f.source]}` }; }
        } catch (e) { notes.push(`skipped a video: ${e instanceof Error ? e.message.slice(-200) : e}`); }
      }
    }
    return null;
  };
  for (const [i, pl] of plans.entries()) {
    if (pl.scene === "satellite" && pl.place && !(pl.props.plates as string[] | undefined)?.length) {
      const key = `${pl.place.lat},${pl.place.lon}`;
      if (!plateCache.has(key)) {
        const r = await find.addSatellitePlates(projectId, { ...pl.place, width: W, height: H }, by);
        notes.push(...r.dropped.map((d) => `satellite: ${d}`));
        plateCache.set(key, r.plates);
      }
      const all = plateCache.get(key)!, dur = (i + 1 < beats.length ? starts[i + 1] : tEnd) - starts[i];
      if (all.length >= 2) {
        const n = Math.max(2, Math.min(all.length, Math.round(dur / 1.3)));
        // a second visit to the same place starts lower
        const from = [...plans.slice(0, i)].some((q) => q.place && `${q.place.lat},${q.place.lon}` === key) ? Math.max(0, all.length - n) : 0;
        const use = all.slice(from, from + n), ALT = [20000, 3000, 160, 22, 5];
        pl.props.plates = use.map((x) => x.assetId);
        pl.props.credit = `Imagery: ${[...new Set(use.map((x) => x.source.replace("NASA GIBS ", "NASA ")))].join(" · ")}`;
        pl.props.altFrom = ALT[from] ?? 20000; pl.props.altTo = Math.round((ALT[from + n - 1] ?? 5) * 0.6);
      } else plans[i] = photoPlan(beats[i].text, look, i, a.title, "no satellite imagery for this place: a picture instead");
    }
    if (pl.scene === "route" && pl.places && !pl.props.assetId) {
      // a real map under the route: one NASA Blue Marble plate framed round every stop
      const f = routeFrame(pl.places, W, H);
      try {
        const r = await find.addMapPlate(projectId, { ...f, width: W, height: H, name: pl.places.map((x) => x.name).join(" to ") }, by);
        pl.props.assetId = r.assetId; pl.props.credit = "Imagery: NASA Blue Marble";
      } catch (e) { notes.push(`route map: ${e instanceof Error ? e.message : e}`); }
      pl.props.stops = (pl.props.stops as { label: string; sub: string }[]).map((x, j) => ({ ...x, ...f.stops[j] }));
    }
    let q = plans[i];
    if (PICTURE.has(q.scene) && !q.props.assetId) {
      const film = await findFootage(i, q);
      // footage plays in the evidence frame, full bleed (the photo scene's depth layers are made for stills)
      if (film && q.scene === "photo") q = plans[i] = { ...q, scene: "evidence", props: { heading: q.props.caption, stamp: q.props.sub, sub: "", layout: "full", side: i % 4 < 2 ? "right" : "left", mark: false, pan: i % 2 ? -0.4 : 0.4 } };
      const got = film ?? (q.imageAssetId ? { assetId: q.imageAssetId, tag: "PHOTO" } : await findPicture(q.imageQuery));
      if (got) Object.assign(q.props, { assetId: got.assetId, tag: q.props.tag ?? got.tag });
    }
  }
  // a picture scene with no picture borrows one already in the film, or becomes a title card
  for (const [i, pl] of plans.entries()) if (PICTURE.has(pl.scene) && !pl.props.assetId) {
    if (pictures.length) Object.assign(pl.props, pictures[i % pictures.length]);
    else Object.assign(pl, { scene: "title", props: { title: headline(beats[i].text, 60), subtitle: "" }, why: "no picture found: a title card" });
  }
  let music: DocReport["music"];
  if (a.music !== "none") {
    try {
      const m = await find.addMusic(projectId, { mood: a.music ?? look.mood }, by);
      const len = Math.round(tEnd * fps) + (a.endCard === false ? 0 : 3 * fps), each = Math.max(fps, Math.floor(m.durationSec * fps) - fps);
      for (let at = 0, n = 1; at < len; at += each, n++) await ops.addMediaClip(projectId, { track: "audio", clipId: `music-bed-${n}`, assetId: m.assetId, startFrame: at, durationFrames: Math.min(each, len - at), volume: 0.5, role: "music" }, { by, record: false });
      music = { title: m.title, credit: m.credit };
    } catch (e) { notes.push(`no music: ${e instanceof Error ? e.message : e}`); }
  }
  await find.addCredits(projectId, [{ assetId: v.assetId, kind: "voice", title: "Narration", author: `Kokoro (${vo}), generated on this computer`, licence: "Apache-2.0 model", source: "", credit: `Narration: Kokoro text-to-speech, voice ${vo}, made locally` }]);

  // 4. shots
  step("shots", `${plans.length} shots`);
  const shotIds = plans.map((_, i) => `doc-${String(i + 1).padStart(2, "0")}`);
  const frameAt = (t: number) => Math.round(t * fps);
  for (const [i, pl] of plans.entries()) {
    const s = frameAt(starts[i]), e = frameAt(i + 1 < plans.length ? starts[i + 1] : tEnd);
    await insert(projectId, shotIds[i], pl, s, e - s, by);
  }
  if (a.endCard !== false) {
    shotIds.push("doc-end");
    plans.push({ scene: "title", props: { title: a.title.slice(0, 120), subtitle: a.channel ?? "" }, why: "closing title" });
    await insert(projectId, "doc-end", plans.at(-1)!, frameAt(tEnd), 3 * fps, by);
  }
  if (look.captions) await ops.setCaptions(projectId, { enabled: true, style: "pop", wordsPerLine: 3 }, { by, record: false });

  // 5. checks: the HyperFrames check, then stills of every shot measured for black or empty frames, with fixes
  step("check", "checking every shot");
  const c = await ops.checkProject(projectId);
  const errors = c.findings.filter((f: any) => f.severity === "error").map((f: any) => `${f.code ?? ""} ${f.message ?? ""} ${f.selector ?? ""}`.trim().slice(0, 240));
  const selfCheck: DocReport["selfCheck"] = [];
  let stills = "";
  if (o.selfCheck !== false) {
    const bad = new Set(shotIds.filter((id) => errors.some((e) => e.includes(`#${id}-`))));
    for (let round = 0; round < 3; round++) {
      const res = await measure(projectId, shotIds, tall(W, H));
      stills = res.sheet;
      for (const r of res.shots) if (!r.ok) bad.add(r.shotId);
      if (round === 0) selfCheck.push(...res.shots);
      else for (const r of res.shots) { const x = selfCheck.find((y) => y.shotId === r.shotId)!; if (x.fixed) Object.assign(x, { ok: r.ok, mean: r.mean, std: r.std }); }
      if (!bad.size || round === 2) break;
      // fix: a picture scene gets another picture; anything else becomes a picture scene; the last resort is a title card
      for (const id of bad) {
        const i = shotIds.indexOf(id), pl = plans[i], beat = beats[i] ?? { text: a.title };
        const next = round === 0 && pl.scene !== "title" ? await findPicture(pl.imageQuery ?? searchWords(beat.text)) : null;
        const fixed: PlannedBeat = next ? photoPlan(beat.text, look, i, a.title) : { scene: "title", props: { title: headline(beat.text, 60), subtitle: "" }, why: "" };
        if (next) Object.assign(fixed.props, { assetId: next.assetId, tag: next.tag });
        const m = selfCheck.find((x) => x.shotId === id);
        plans[i] = { ...fixed, why: `self-check: the ${pl.scene} shot looked ${m && m.mean < 12 ? "black" : m ? "empty" : "broken"}, swapped` };
        const sh = (await load(projectId)).tracks.animation.find((x) => x.id === id)!;
        await insert(projectId, id, plans[i], sh.startFrame, sh.durationFrames, by);
        const rec = selfCheck.find((x) => x.shotId === id);
        if (rec) rec.fixed = plans[i].scene === "title" ? "title card" : "new picture";
      }
      bad.clear();
    }
  }
  const after = errors.length ? await ops.checkProject(projectId) : c;
  const p = await load(projectId);
  step("done");
  return {
    projectId, durationSec: +(projectEndFrame(p) / fps).toFixed(2), look: a.look ?? "documentary-gold", voice: vo,
    beats: plans.map((pl, i) => ({ shotId: shotIds[i], startSec: +(p.tracks.animation.find((x) => x.id === shotIds[i])!.startFrame / fps).toFixed(2), endSec: +((p.tracks.animation.find((x) => x.id === shotIds[i])!.startFrame + p.tracks.animation.find((x) => x.id === shotIds[i])!.durationFrames) / fps).toFixed(2), text: beats[i]?.text ?? "", scene: pl.scene, cartridgeId: pl.cartridgeId ?? CARTRIDGE[pl.scene], why: pl.why })),
    music, check: { ok: after.ok, errors: after.findings.filter((f: any) => f.severity === "error").map((f: any) => `${f.code ?? ""} ${f.message ?? ""}`.slice(0, 240)) },
    selfCheck, stills, credits: join(projectDir(projectId), "CREDITS.md"), notes: [...new Set(notes)].slice(0, 30),
  };
}

const tall = (w: number, h: number) => h > w;
const pick = (b: NonNullable<DocInput["beats"]>[number]) => Object.fromEntries(Object.entries({ imageQuery: b.imageQuery, imageAssetId: b.imageAssetId, place: b.place }).filter(([, v]) => v !== undefined));
function spreadEvenly(lines: string[], total: number): [number, number][] {
  const chars = lines.reduce((s, l) => s + l.length, 0);
  let t = 0;
  return lines.map((l) => { const d = (total * l.length) / chars; const r: [number, number] = [t, t + d * 0.9]; t += d; return r; });
}

async function insert(projectId: string, shotId: string, pl: PlannedBeat, startFrame: number, durationFrames: number, by: string) {
  const cartridgeId = pl.cartridgeId ?? CARTRIDGE[pl.scene];
  const props = Object.fromEntries(Object.entries(pl.props).filter(([, v]) => v !== undefined));
  try { await ops.insertCartridge(projectId, { shotId, cartridgeId, startFrame, durationFrames, props }, { by, record: false }); }
  catch (e) {
    // props the cartridge refuses (too long, wrong shape): keep the beat on screen as a title card rather than fail the film
    await ops.insertCartridge(projectId, { shotId, cartridgeId: "doc-title", startFrame, durationFrames, props: { title: cut(String(props.heading || props.caption || props.title || props.headline || "…"), 120) || "…" } }, { by, record: false });
    pl.why += ` (${cartridgeId} refused its settings: ${e instanceof Error ? e.message.slice(0, 120) : e})`;
    pl.scene = "title"; delete pl.cartridgeId;
  }
}

/** Stills from the middle of every shot in one browser run; a frame is bad if it is near-black or nearly flat. */
async function measure(projectId: string, shotIds: string[], isTall: boolean) {
  const p = await load(projectId), fps = p.config.fps;
  const shots = shotIds.map((id) => p.tracks.animation.find((x) => x.id === id)!);
  const frames = shots.flatMap((s) => [0.4, 0.75].map((f) => s.startFrame + Math.round(f * s.durationFrames)));
  const out = join(projectDir(projectId), "stills", "documentary");
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const files = await withProject(projectId, () => snapshotFrames(buildDir(projectId), fps, frames, out));
  const stats = await Promise.all(files.map((f) => find.imageStats(f)));
  const res = shots.map((s, i) => {
    const two = stats.slice(i * 2, i * 2 + 2);
    const mean = Math.round(Math.min(...two.map((x) => x.mean))), std = Math.round(Math.min(...two.map((x) => x.std)));
    return { shotId: s.id, ok: !(mean < 12 && std < 10) && std >= 7, mean, std };
  });
  const sheet = join(projectDir(projectId), "stills", "documentary-sheet.jpg");
  const pick1 = files.filter((_, i) => i % 2 === 0);
  const cols = isTall ? 8 : 5, w = isTall ? 216 : 384, h = isTall ? 384 : 216;
  await run("ffmpeg", ["-v", "error", "-y", ...pick1.flatMap((f) => ["-i", f]), "-filter_complex",
    pick1.map((_, i) => `[${i}:v]scale=${w}:${h}[v${i}]`).join(";") + ";" + (pick1.length === 1 ? "[v0]null" : pick1.map((_, i) => `[v${i}]`).join("") + `xstack=inputs=${pick1.length}:layout=${pick1.map((_, i) => `${(i % cols) * w}_${Math.floor(i / cols) * h}`).join("|")}:fill=gray`), "-frames:v", "1", sheet]).catch(() => {});
  return { shots: res, sheet };
}

// ---- background runs for the web editor -------------------------------------------------------------------

export interface DocRun { id: string; projectId: string; kind: "documentary"; state: "running" | "done" | "error"; step: string; steps: { step: string; summary?: string }[]; report?: DocReport; error?: string; exportJobId?: string }
const runs = new Map<string, DocRun>();
export const getRun = (id: string) => runs.get(id);

/** Start a build in the background; the web editor follows it at GET /documentary/:runId. */
export function startDocumentary(projectId: string, a: DocInput, o: { by?: string; then?: (r: DocReport) => Promise<string | undefined> } = {}) {
  const r: DocRun = { id: `doc-${Math.random().toString(36).slice(2, 10)}`, projectId, kind: "documentary", state: "running", step: "voice", steps: [] };
  runs.set(r.id, r);
  const emit = () => events.emit("job", { ...r });
  const done = makeDocumentary(projectId, a, { by: o.by, step: (step, summary) => { r.step = step; r.steps.push({ step, summary }); emit(); } })
    .then(async (rep) => { r.report = rep; r.exportJobId = await o.then?.(rep); r.state = "done"; emit(); return r; })
    .catch((e) => { r.state = "error"; r.error = e instanceof Error ? e.message : String(e); emit(); return r; });
  return { run: r, done };
}
