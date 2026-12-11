// YouTube channel tools: hook score, title/thumbnail lint, chapters, retention reading and outlier ranking.
// Ported from youtube-agent-skill by Jake Schincariol (MIT, see THIRD_PARTY_NOTICES.md): hookscore.py and hooks.json
// (yt-script), title.py (yt-package), chapters.py (yt-chapters), retention.py (yt-retention), swipe.py (yt-viral).
// Dead air (deadair.py) is not here: cleanup_speech already cuts it; its dryRun gives deadair's report.
import { clipWords, projectEndFrame, type ProjectManifest, type VideoClip } from "@editor/schema";
import HOOKS from "./youtube-hooks.json" with { type: "json" };

type Cue = { start: number; end: number; text: string }; // seconds
const count = (re: RegExp, t: string) => t.match(re)?.length ?? 0; // re must be /g
const clamp = (n: number) => Math.max(0, Math.min(100, n));
const r2 = (n: number) => Math.round(n * 100) / 100;
/** 75 → "1:15", 3725 → "1:02:05" (YouTube's chapter format). */
export function mmss(sec: number) {
  const t = Math.floor(sec), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

// ---- hook score (hookscore.py) ------------------------------------------------------------------------

export const HOOK_FORMULAS = HOOKS.hooks;
const HFILLER = new Set("basically actually literally just really very so kind sort like guys hey welcome today video subscribe channel".split(" "));
const HVAGUE = new Set("amazing incredible insane crazy huge massive game changer secret powerful ultimate best revolutionary mind blowing unbelievable".split(" "));
const CONCRETE = /\b(\d[\d,.]*\s?(%|k|m|x|s|m|h)?|\$\d|\d+\s?(second|minute|hour|day|week|month|year)s?)\b/gi;
const YOU = /\b(you|your|you're|youre|yourself)\b/gi;
const STAKE = /\b(lose|lost|wasting|waste|quit|fail|broke|cost|risk|before|stop|never|die|dying|dead)\b/gi;
const CURIOSITY = /\b(why|how|what|which|until|before|but|nobody|almost|except|reason|actually)\b/gi;
const hwords = (t: string) => t.toLowerCase().match(/[a-z0-9'%$.]+/g) ?? [];

const PROPS: Record<string, (t: string) => number> = {
  SPECIFICITY: (t) => {
    const w = hwords(t);
    if (!w.length) return 0;
    const named = t.trim().split(/\s+/).slice(1).filter((x) => /^[A-Z]/.test(x)).length; // capitals mid-sentence read as named things
    return clamp(34 + count(CONCRETE, t) * 22 - w.filter((x) => HVAGUE.has(x)).length * 16 - w.filter((x) => HFILLER.has(x)).length * 5 + Math.min(18, 6 * named));
  },
  ADDRESS: (t) => clamp(26 + count(YOU, t) * 20 + (count(YOU, t.trim().split(/\s+/).slice(0, 6).join(" ")) ? 30 : 0)),
  STAKES: (t) => clamp(22 + count(STAKE, t) * 26 + (count(CONCRETE, t) ? 14 : 0)),
  // a hook that answers itself has no gap left
  CURIOSITY: (t) => clamp(24 + count(CURIOSITY, t) * 17 + (t.trim().endsWith("?") ? 18 : 0) - (/\b(because|so that|which means)\b/i.test(t) ? 18 : 0)),
  // 9 to 24 words is what a spoken hook says in about 10 seconds at 150 wpm
  BREVITY: (t) => { const n = hwords(t).length; return !n ? 0 : n < 9 ? Math.max(30, 100 - (9 - n) * 11) : n <= 24 ? 100 : Math.max(10, 100 - (n - 24) * 7); },
};
const FIX: Record<string, string> = {
  SPECIFICITY: "swap one adjective for a number, a name or a date",
  ADDRESS: "say 'you' in the first six words",
  STAKES: "name what it costs them to keep doing it the current way",
  CURIOSITY: "cut the half of the sentence that answers itself",
  BREVITY: "9 to 24 words. Read it out loud and stop where you run out of breath",
};

/** The formula whose patterns match most (the first on a tie), or null. */
export function classifyHook(t: string) {
  let best: (typeof HOOK_FORMULAS)[number] | null = null, hits = 0;
  for (const f of HOOK_FORMULAS) {
    const n = f.match.filter((p) => new RegExp(p, "i").test(t)).length;
    if (n > hits) { best = f; hits = n; }
  }
  return { formula: best, hits };
}

/** A script's opening: whole sentences of its first paragraph up to 24 words (at least one sentence), headings skipped. */
export function openingOf(script: string) {
  let out = "";
  const para = script.replace(/^\s*#.*$/gm, "").trim().split(/\n\s*\n/)[0];
  for (const s of para.split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter(Boolean)) {
    if (out && hwords(`${out} ${s}`).length > 24) break;
    out = out ? `${out} ${s}` : s;
  }
  return out;
}

/** Score a hook (or a whole script's opening): five properties 0-100, a verdict weighted 60% mean / 40% weakest, the formula and fixes. */
export function scoreHook(text: string) {
  const hook = openingOf(text);
  if (!hook) throw new Error("there's no text to score");
  const properties = Object.fromEntries(Object.entries(PROPS).map(([k, fn]) => [k, fn(hook)]));
  const vals = Object.values(properties);
  const verdict = Math.round(0.6 * (vals.reduce((a, b) => a + b, 0) / vals.length) + 0.4 * Math.min(...vals));
  const { formula, hits } = classifyHook(hook);
  const weak = Object.entries(properties).filter(([, v]) => v < 72).sort((a, b) => a[1] - b[1]);
  const fixes = (weak.length ? weak : [Object.entries(properties).sort((a, b) => a[1] - b[1])[0]]).map(([k, v]) => `${k} (${v}): ${FIX[k]}`);
  fixes.push(formula ? `${formula.name}: ${formula.fails_when}` : `No hook formula matched: that is usually a summary, not a hook. Try a shape like The Mistake ("${HOOK_FORMULAS.find((f) => f.id === "the-mistake")!.example}").`);
  return {
    hook, properties, verdict, band: verdict >= 72 ? "STRONG" : verdict >= 55 ? "WORKABLE" : "WEAK",
    formula: formula && { id: formula.id, name: formula.name, shape: formula.shape, example: formula.example }, matched: hits, fixes,
    note: "A low score is a reason to look again; a high score is not a promise of views.",
  };
}

// ---- title + thumbnail lint (title.py) ------------------------------------------------------------------

const DESKTOP = 60, MOBILE = 40, HARD = 100;
const TVAGUE = new Set("amazing incredible insane crazy huge massive ultimate best powerful secret revolutionary mindblowing epic perfect complete everything".split(" "));
const TSTOP = new Set("the a an of for to in on and or is are with your you my i this that it how what why".split(" "));
const twords = (t: string) => t.toLowerCase().match(/[a-z0-9']+/g) ?? [];

/** Lint a title and (optionally) the words on its thumbnail: the pairing is the unit. */
export function lintTitle(title: string, thumb?: string) {
  const t = title.trim(), n = t.length;
  if (!t) throw new Error("there's no title to lint");
  const issues: { kind: string; message: string }[] = [], good: string[] = [];
  const bad = (kind: string, message: string) => issues.push({ kind, message });
  if (n > HARD) bad("length", `${n} characters: YouTube's hard limit is ${HARD}`);
  else if (n > DESKTOP) bad("length", `${n} characters: desktop search cuts near ${DESKTOP}`);
  else good.push(`${n} characters, inside the ${DESKTOP}-character desktop cut`);
  if (n > MOBILE) bad("mobile", `a mobile feed shows about "${t.slice(0, MOBILE).replace(/ [^ ]*$/, "")}...": check the subject survives`);
  const caps = t.split(/\s+/).filter((w) => w.length > 2 && w === w.toUpperCase() && w !== w.toLowerCase());
  if (caps.length > 2) bad("shouting", `${caps.length} all-caps words: two is the ceiling before it reads as spam`);
  else if (caps.length) good.push(`${caps.length} all-caps word${caps.length > 1 ? "s" : ""} for emphasis`);
  const vague = [...new Set(twords(t).filter((w) => TVAGUE.has(w)))].sort();
  if (vague.length) bad("vague", `${vague.join(", ")}: swap for a number, a name or a date`);
  const nums = t.match(/\d[\d,.]*%?/g);
  if (nums) good.push(`carries a concrete figure (${nums.slice(0, 3).join(", ")})`);
  else bad("no-number", "no number, date or name: the most reliable single fix");
  if (t.endsWith("?")) good.push("open question in the title");
  if (!twords(t).slice(0, 3).some((w) => !TSTOP.has(w))) bad("front-load", "the first three words are all filler: move the subject forward");
  if (thumb?.trim()) {
    const hw = new Set(twords(thumb).filter((w) => !TSTOP.has(w)));
    const shared = [...new Set(twords(t).filter((w) => !TSTOP.has(w) && hw.has(w)))].sort();
    if (shared.length) bad("duplicate", `thumbnail repeats the title on ${shared.join(", ")}: the thumbnail should say what the title does not`);
    else good.push("thumbnail and title carry different words");
    if (twords(thumb).length > 4) bad("thumb-length", `${twords(thumb).length} words on the thumbnail: three is the ceiling at feed size`);
  }
  return { title: t, chars: n, score: clamp(100 - 14 * issues.length + 4 * good.length), issues, good };
}

// ---- chapters (chapters.py) -----------------------------------------------------------------------------

const CSTOP = new Set(("the a an of for to in on and or is are was were be been with this that it as at by from you your i my we our they them he she " +
  "but so if then than there here what which who how when where why not no yes do does did just really very like about into over out up down " +
  "can could will would should have has had get got make made go going went one two").split(" "));
const keywords = (text: string) => new Set((text.toLowerCase().match(/[a-z']{4,}/g) ?? []).filter((w) => !CSTOP.has(w)));
const MIN_CHAPTER = 10; // YouTube ignores chapter lists with a chapter under 10 s

/** "0:00 Title" lines, ready to paste into a description. */
export const formatChapters = (items: { startSec: number; title: string }[]) => items.map((c) => `${mmss(c.startSec)} ${c.title}`).join("\n");

/** YouTube's rules: 3 or more, the first at 0:00, each at least 10 s. A list that breaks one silently isn't chapters. */
export const validChapters = (items: { startSec: number; seconds: number }[]) =>
  items.length >= 3 && items[0].startSec === 0 && items.every((c) => c.seconds >= MIN_CHAPTER);

/** Draft chapters from timed lines: breaks where the speaker paused and the vocabulary changes. Titles are topic words to retitle. */
export function chaptersFromTranscript(cues: Cue[], target = 7) {
  if (cues.length < 6) throw new Error("too few spoken lines to make chapters (6 or more needed)");
  const dur = cues[cues.length - 1].end;
  const text = (cs: Cue[]) => cs.map((c) => c.text).join(" ");
  const cand: { score: number; t: number }[] = [];
  for (let i = 1; i < cues.length; i++) {
    const kb = keywords(text(cues.slice(Math.max(0, i - 12), i))), ka = keywords(text(cues.slice(i, i + 12)));
    const all = new Set([...kb, ...ka]), both = [...kb].filter((w) => ka.has(w)).length;
    cand.push({ score: (cues[i].start - cues[i - 1].end) * 1.6 + (all.size ? 1 - both / all.size : 0) * 3.2, t: cues[i].start });
  }
  cand.sort((a, b) => b.score - a.score || b.t - a.t);
  const picked = [0];
  for (const { t } of cand) {
    if (picked.length >= target) break;
    if (picked.every((p) => Math.abs(t - p) >= MIN_CHAPTER) && dur - t >= MIN_CHAPTER) picked.push(t);
  }
  picked.sort((a, b) => a - b);
  return picked.map((t, n) => {
    const end = picked[n + 1] ?? dur, said = text(cues.filter((c) => c.start >= t && c.end <= end)).toLowerCase();
    const kw = [...keywords(said)].sort((a, b) => said.split(b).length - said.split(a).length).slice(0, 3);
    return { startSec: r2(t), title: kw.map((w) => w[0].toUpperCase() + w.slice(1)).join(" ") || "Section", seconds: r2(end - t) };
  });
}

/** Every spoken word on the film's timeline (video clips and voice tracks), in seconds of the film. */
export function timelineWords(p: ProjectManifest): Cue[] {
  const fps = p.config.fps;
  return [...p.tracks.video, ...p.tracks.audio.filter((c) => c.role === "voice")]
    .flatMap((c) => { const t = p.assets[c.assetId]?.transcript; return t ? clipWords(c as VideoClip, t, fps) : []; })
    .map((w) => ({ text: w.text, start: w.startFrame / fps, end: w.endFrame / fps }))
    .sort((a, b) => a.start - b.start);
}

// shortcut: words grouped into lines by pauses (>0.3 s), sentence ends and 12 words, not real subtitle cues; good enough to find breaks.
export function cuesOf(words: Cue[]): Cue[] {
  const out: (Cue & { n: number })[] = [];
  for (const w of words) {
    const cur = out[out.length - 1];
    if (!cur || w.start - cur.end > 0.3 || cur.n >= 12 || /[.?!]$/.test(cur.text)) out.push({ ...w, n: 1 });
    else { cur.end = w.end; cur.text += ` ${w.text}`; cur.n++; }
  }
  return out.map(({ n: _n, ...c }) => c);
}

/** YouTube chapters for a project: its own chapters when it has them, otherwise drafted from what is said. */
export function makeChapters(p: ProjectManifest, target = 7) {
  const fps = p.config.fps, dur = projectEndFrame(p) / fps;
  const own = p.chapters.length > 0;
  const chapters = own
    ? p.chapters.map((c) => ({ startSec: r2(c.startFrame / fps), title: c.title, seconds: r2((c.endFrame - c.startFrame) / fps) }))
    : chaptersFromTranscript(cuesOf(timelineWords(p)), target);
  if (!own && chapters.length) chapters[chapters.length - 1].seconds = r2(dur - chapters[chapters.length - 1].startSec);
  const valid = validChapters(chapters);
  return {
    source: own ? "project chapters" : "transcript", valid, chapters, text: formatChapters(chapters),
    note: [own ? "" : "Retitle every line before pasting: these are the topic words, not your words.",
      valid ? "" : "Not valid as YouTube chapters: they need 3 or more, the first at 0:00 and each at least 10 seconds."].filter(Boolean).join(" "),
  };
}

// ---- retention (retention.py) ---------------------------------------------------------------------------

/** [position, % still watching] rows from a YouTube Studio "Audience retention" export (CSV, or cells pasted from a sheet). */
export function parseRetentionCsv(csv: string): [number, number][] {
  const rows: [number, number][] = [];
  for (const line of csv.replace(/^﻿/, "").split(/\r?\n/)) {
    const cells = line.includes("\t") ? line.split("\t") : line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/);
    const nums = cells.map((c) => c.trim().replace(/^"|"$/g, "").replace(/[%,]/g, "").trim()).filter((c) => c !== "" && Number.isFinite(Number(c))).map(Number);
    if (nums.length >= 2) rows.push([nums[0], nums[1]]);
  }
  // some exports give fractions (0 to 1): read them as percentages
  const fx = Math.max(...rows.map((r) => r[0])) <= 1 ? 100 : 1, fy = Math.max(...rows.map((r) => r[1])) <= 2 ? 100 : 1;
  return rows.map(([x, y]) => [x * fx, y * fy]);
}

type Shot = { id: string; start: number; end: number }; // seconds of the film

/** Where viewers left (hook leak, cliffs, slide) and, given the film's words and shots, what was on screen then. */
export function readRetention(csv: string, o: { durationSec?: number; words?: Cue[]; shots?: Shot[] } = {}) {
  const rows = parseRetentionCsv(csv);
  if (rows.length < 8) throw new Error("couldn't read 8 or more data points: paste the \"Audience retention\" CSV from YouTube Studio");
  const xs = rows.map((r) => r[0]), ys = rows.map((r) => r[1]);
  const pct = Math.max(...xs) <= 100.5, dur = o.durationSec;
  const at = (x: number) => (pct ? (dur ? (x / 100) * dur : null) : x);
  const start = ys[0] || 100;
  // the hook: the first 30 seconds (or the first 10% when the axis is a percentage and the length is unknown)
  const cutoff = !pct ? 30 : dur ? (30 / dur) * 100 : 10;
  const hookLeak = r2(start - Math.min(start, ...rows.filter(([x]) => x <= cutoff).map(([, y]) => y)));
  const steps = rows.slice(1).map(([x, y], i) => ({ rate: (ys[i] - y) / (x - xs[i] || 1), from: xs[i], to: x, lost: ys[i] - y }));
  const cliffs = [...steps].sort((a, b) => b.rate - a.rate || b.from - a.from).slice(0, 5).filter((s) => s.lost > 0.8).map((s) => {
    const sec = at(s.from);
    const said = sec === null || !o.words ? undefined : o.words.filter((w) => w.start <= sec + 4 && w.end >= sec - 4).map((w) => w.text).join(" ").slice(0, 140);
    const shots = sec === null || !o.shots ? undefined : o.shots.filter((c) => c.start <= sec && c.end > sec).map((c) => c.id);
    return { from: r2(s.from), to: r2(s.to), lost: r2(s.lost), atSec: sec === null ? null : Math.round(sec * 10) / 10, ...(said !== undefined ? { said } : {}), ...(shots ? { shots } : {}) };
  });
  const mid = steps.filter((s) => s.from > cutoff).map((s) => s.rate);
  const slide = mid.length ? mid.reduce((a, b) => a + b, 0) / mid.length : 0;
  const hookVerdict = hookLeak < 25 ? "healthy" : hookLeak < 40 ? "leaking" : "severe";
  const unit = pct ? "1% of the video" : "second";
  const fixes: string[] = [];
  if (hookVerdict !== "healthy") fixes.push(`Hook: ${hookLeak}% gone in the opening (${hookVerdict}; under 25 is healthy). Fix the first 15 seconds of script before anything else: run score_hook on it.`);
  for (const c of cliffs) fixes.push(`${c.atSec === null ? `At ${c.from}%` : `At ${mmss(c.atSec)}`}: -${c.lost}%${c.said ? ` while saying "${c.said}"` : ""}${c.shots?.length ? ` (on ${c.shots.join(", ")})` : ""}. A cliff is a moment: an unsignposted topic change, a sponsor read or a long setup. Signpost it, bring the payoff forward, or cut it.`);
  fixes.push(`Slide: ${r2(slide)}% per ${unit} across the middle. A steady slide is pacing: cut the middle (cleanup_speech), don't rewrite it.`);
  if (hookVerdict === "healthy" && !cliffs.length) fixes.push("The hook holds and nothing falls off a cliff: the video is fine, so look at packaging (lint_title).");
  return { points: rows.length, start, end: ys[ys.length - 1], hookLeak, hookVerdict, cliffs, slidePerUnit: Math.round(slide * 1000) / 1000, unit, fixes };
}

/** readRetention against a project: its length, its words and the shots on screen at each cliff. */
export function projectRetention(p: ProjectManifest, csv: string) {
  const fps = p.config.fps;
  const shots = [...p.tracks.video, ...p.tracks.animation].map((c) => ({ id: c.id, start: c.startFrame / fps, end: (c.startFrame + c.durationFrames) / fps }));
  return readRetention(csv, { durationSec: projectEndFrame(p) / fps, words: timelineWords(p), shots });
}

// ---- outliers (swipe.py) ------------------------------------------------------------------------------------

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Videos the user collected, ranked by how far each beat its OWN channel's median views (4+ videos per channel), with the title's hook formula. */
export function rankOutliers(videos: { channel?: string; title?: string; views?: number; url?: string }[], min = 1.5) {
  const by = new Map<string, typeof videos>();
  for (const v of videos) by.set(v.channel ?? "?", [...(by.get(v.channel ?? "?") ?? []), v]);
  const outliers = [], thin: { channel: string; videos: number }[] = [];
  for (const [channel, vids] of by) {
    if (vids.length < 4) { thin.push({ channel, videos: vids.length }); continue; }
    const med = median(vids.map((v) => Number(v.views) || 0));
    for (const v of vids) {
      const multiple = med ? r2((Number(v.views) || 0) / med) : 0;
      if (multiple >= min) outliers.push({ channel, title: v.title ?? "", views: Math.trunc(Number(v.views) || 0), median: Math.trunc(med), multiple, formula: classifyHook(v.title ?? "").formula?.name ?? "Unclassified", url: v.url ?? "" });
    }
  }
  return { outliers: outliers.sort((a, b) => b.multiple - a.multiple), skippedThinChannels: thin };
}
