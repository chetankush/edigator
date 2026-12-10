// Word-synced captions as one HyperFrames scene, mounted over the whole film on the captions lane.
import type { CaptionTrack } from "@editor/schema";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const r = (n: number) => Math.round(n * 1000) / 1000;

type Word = CaptionTrack["words"][number];

/** Lines of words: a new line after `perLine` words, the end of a sentence, or a pause longer than 0.6 s. */
export function captionLines(words: Word[], perLine: number, fps: number): Word[][] {
  const lines: Word[][] = [];
  let cur: Word[] = [];
  for (const w of [...words].sort((a, b) => a.startFrame - b.startFrame)) {
    const last = cur[cur.length - 1];
    if (cur.length && (cur.length >= perLine || /[.?!]$/.test(last.text) || (w.startFrame - last.endFrame) / fps > 0.6)) { lines.push(cur); cur = []; }
    cur.push(w);
  }
  if (cur.length) lines.push(cur);
  return lines;
}

export interface CaptionStyle {
  title: string; note: string;
  words: number; // words on screen at once, when the style is picked
  font: string; weight: number; size: number; upper: boolean; // size: px at 1080 wide
  color: string; active: string; keyword: string | null; // keyword: colour for numbers and strong words
  stroke: number; glow: string | null; box: string | null; activeBox: string | null;
  pop: number; enter: "rise" | "pop";
}
const BASE = { font: "var(--font-body, Inter), Inter", weight: 800, upper: false, color: "var(--color-fg, #ffffff)", active: "var(--color-accent, #ffd400)", keyword: null, stroke: 0, glow: null, box: null, activeBox: null, pop: 1, enter: "rise" } as const;

/** Every caption look. The first three are the originals; the rest are the styles Shorts creators use. */
export const CAPTION_STYLES: Record<CaptionTrack["style"], CaptionStyle> = {
  karaoke: { ...BASE, title: "Karaoke", note: "A dark band; the word being said lights up", words: 4, size: 52, box: "rgba(0,0,0,0.55)" },
  pop: { ...BASE, title: "Pop", note: "The word being said lights up and bounces", words: 4, size: 64, pop: 1.18 },
  minimal: { ...BASE, title: "Minimal", note: "Plain words, no highlight", words: 4, size: 52, active: BASE.color },
  bold: { ...BASE, title: "Bold", note: "Big capitals with a black outline, the word being said in yellow", words: 2, font: "Montserrat", weight: 900, size: 92, upper: true, color: "#ffffff", active: "#ffe14d", keyword: "#4dff88", stroke: 7, pop: 1.08, enter: "pop" },
  boxed: { ...BASE, title: "Box", note: "The word being said sits on a coloured box", words: 3, font: "Montserrat", weight: 900, size: 80, upper: true, color: "#ffffff", active: "#ffffff", keyword: "#ffe14d", stroke: 5, activeBox: "#7b4dff", pop: 1.06, enter: "pop" },
  neon: { ...BASE, title: "Neon", note: "Glowing capitals; the word being said turns green", words: 2, font: "Poppins", weight: 800, size: 88, upper: true, color: "#ffffff", active: "#3dff8f", keyword: "#5ee7ff", stroke: 4, glow: "rgba(61,255,143,0.75)", pop: 1.08, enter: "pop" },
  clean: { ...BASE, title: "Clean", note: "Calm sentence case with a soft shadow; key words in your accent colour", words: 3, font: "Inter", size: 70, color: "#ffffff", active: "#ffffff", keyword: "var(--color-accent, #ffd400)", stroke: 4 },
  "one-word": { ...BASE, title: "One word", note: "One huge word at a time, popping in", words: 1, font: "Montserrat", weight: 900, size: 124, upper: true, color: "#ffffff", active: "#ffffff", keyword: "#ffe14d", stroke: 8, enter: "pop" },
};

const KEYWORD = /^[$€£₹]?\d|%$|^(never|always|nobody|everyone|secret|truth|mistake|money|free|best|worst|biggest|million|billion|trillion|thousand|hundred|percent|only|stop|must|love|rich|poor|debt|save|win|lose|fast|easy|first|last|every|nothing|everything|important|huge|massive|proven|instantly)$/i;
export const isKeyword = (text: string) => { const w = text.replace(/[^\p{L}\p{N}$€£₹%.,']/gu, "").replace(/[.,']+$/, ""); return KEYWORD.test(w) || w.replace(/[^\p{L}]/gu, "").length >= 9; };
const EMOJI: [RegExp, string][] = [[/^(money|cash|dollars?|pay|paid|rich|salary|income)$/i, "💰"], [/^(debt|loans?|broke|bills?)$/i, "💸"], [/^(love|loved|heart)$/i, "❤️"], [/^(brain|think|smart|learn|learned)$/i, "🧠"], [/^(time|hours?|minutes?|years?)$/i, "⏰"], [/^(idea|ideas|tip|secret)$/i, "💡"], [/^(win|won|winning|success|best)$/i, "🏆"], [/^(grow|growth|more|increase|up)$/i, "📈"], [/^(stop|never|mistake|wrong|worst)$/i, "❌"], [/^(fire|hot|crazy|insane)$/i, "🔥"], [/^(home|house|rent)$/i, "🏠"], [/^(family|kids|children)$/i, "👨‍👩‍👧"]];
const emojiFor = (text: string) => EMOJI.find(([re]) => re.test(text.replace(/[^\p{L}]/gu, "")))?.[1] ?? "";

/** An outline drawn with text-shadow (works in every browser), plus a soft drop shadow. */
function outline(px: number, u: number, glow: string | null): string {
  const out: string[] = [];
  if (px > 0) for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; out.push(`${r(Math.cos(a) * px)}px ${r(Math.sin(a) * px)}px 0 #000`); }
  if (glow) out.push(`0 0 ${Math.round(22 * u)}px ${glow}`);
  out.push(`0 ${Math.round(4 * u)}px ${Math.round(14 * u)}px rgba(0,0,0,0.6)`);
  return out.join(", ");
}

export const CAPTIONS_ID = "captions";

/**
 * The captions scene. On a tall frame the lines stay out of the Shorts / Reels / TikTok buttons: above the bottom 27%
 * (title and description) and clear of the right edge (like, comment, share). Each line is sized to fit its box, and never
 * below 36 px at 1080 wide; a word that still can't fit wraps instead of being cut off. `seam`: the split layout's middle.
 */
export function captionsScene(track: CaptionTrack, cfg: { fps: number; width: number; height: number; seam?: boolean }): string {
  const { fps, width, height } = cfg;
  const id = CAPTIONS_ID;
  const st = CAPTION_STYLES[track.style] ?? CAPTION_STYLES.karaoke;
  const tall = height > width;
  const lines = captionLines(track.words, track.wordsPerLine, fps);
  const u = Math.min(width, height) / 1080;
  const [left, right] = tall ? [0.09, 0.15] : [0.1, 0.1];
  const pad = Math.round((st.box || st.activeBox ? 22 : 8) * u);
  const room = (width * (1 - left - right) - 2 * pad) / st.pop;
  const perChar = st.upper ? 0.66 : 0.56; // average glyph width of a heavy font, in em (Montserrat 900 capitals measure about 0.61)
  const sizeOf = (line: Word[]) => {
    const chars = line.reduce((n, w) => n + w.text.length + (track.emoji && emojiFor(w.text) ? 2 : 0), 0) + line.length * (st.activeBox ? 1.3 : st.pop > 1 ? 1.15 : 1) - 1; // spaces and word padding
    return Math.round(Math.max(36 * u, Math.min(st.size * u, room / (chars * perChar))));
  };
  const word = (w: Word) => esc(st.upper ? w.text.toUpperCase() : w.text) + (track.emoji && emojiFor(w.text) ? ` ${emojiFor(w.text)}` : "");
  const colorOf = (w: Word) => (st.keyword && isKeyword(w.text) ? st.keyword : st.color);
  const body = lines.map((line, li) => {
    const start = line[0].startFrame / fps;
    const end = Math.max(line[line.length - 1].endFrame, line[0].startFrame + 1) / fps;
    // hold a line until the next one starts (max 0.5 s) so captions don't flicker between words
    const next = lines[li + 1]?.[0].startFrame;
    const hold = next !== undefined ? Math.min(next / fps, end + 0.5) : end + 0.5;
    const words = line.map((w, wi) => `<span id="${id}-w${li}-${wi}" class="${id}-w" style="color:${colorOf(w)}">${word(w)}</span>`).join(" ");
    return `<div id="${id}-l${li}" class="clip ${id}-line" data-start="${r(start)}" data-duration="${r(Math.max(1 / fps, hold - start))}"><div id="${id}-in${li}" class="${id}-in" style="font-size:${sizeOf(line)}px">${words}</div></div>`;
  }).join("\n");

  const tweens = lines.flatMap((line, li) => {
    const t0 = line[0].startFrame / fps;
    const out = [st.enter === "pop"
      ? `tl.fromTo("#${id}-in${li}", { opacity: 0, scale: 0.7 }, { opacity: 1, scale: 1, duration: 0.16, ease: "back.out(2.5)" }, ${r(t0)});`
      : `tl.fromTo("#${id}-in${li}", { opacity: 0, y: ${Math.round(14 * u)} }, { opacity: 1, y: 0, duration: 0.15, ease: "power2.out" }, ${r(t0)});`];
    if (line.length === 1 && st.words === 1) return out; // one word at a time: the pop is the highlight
    line.forEach((w, wi) => {
      const sel = `#${id}-w${li}-${wi}`;
      const ws = r(w.startFrame / fps);
      const we = r(Math.max(w.endFrame, w.startFrame + 1) / fps);
      const base = colorOf(w);
      if (st.active !== base) {
        out.push(`tl.fromTo("${sel}", { color: "${base}" }, { color: "${st.active}", duration: 0.05, immediateRender: false }, ${ws});`);
        out.push(`tl.fromTo("${sel}", { color: "${st.active}" }, { color: "${base}", duration: 0.05, immediateRender: false }, ${we});`);
      }
      if (st.activeBox) {
        out.push(`tl.fromTo("${sel}", { backgroundColor: "rgba(0,0,0,0)" }, { backgroundColor: "${st.activeBox}", duration: 0.05, immediateRender: false }, ${ws});`);
        out.push(`tl.fromTo("${sel}", { backgroundColor: "${st.activeBox}" }, { backgroundColor: "rgba(0,0,0,0)", duration: 0.05, immediateRender: false }, ${we});`);
      }
      if (st.pop > 1) out.push(`tl.fromTo("${sel}", { scale: 1 }, { scale: ${st.pop}, duration: 0.08, ease: "power2.out", yoyo: true, repeat: 1, immediateRender: false }, ${ws});`);
    });
    return out;
  });

  const place = cfg.seam && tall ? "bottom: 46%" : tall ? "bottom: 27%" : "bottom: 11%";
  return `<template>
<style>
#root { position: absolute; inset: 0; pointer-events: none; }
.${id}-line { position: absolute; left: ${left * 100}%; right: ${right * 100}%; ${place}; text-align: center; }
.${id}-in { display: inline-block; max-width: 100%; box-sizing: border-box; padding: ${Math.round((st.box ? 10 : 4) * u)}px ${pad}px; border-radius: ${Math.round(14 * u)}px; background: ${st.box ?? "transparent"}; font-family: ${st.font}, sans-serif; font-weight: ${st.weight}; line-height: 1.15; letter-spacing: ${st.upper ? "0.01em" : "0"}; color: ${st.color}; text-shadow: ${outline(st.stroke * u, u, st.glow)}; overflow-wrap: anywhere; }
.${id}-w { display: inline-block; padding: 0 ${st.activeBox ? "0.12em" : st.pop > 1 ? "0.06em" : "0"}; border-radius: ${Math.round(12 * u)}px; }
</style>
<div id="root" data-composition-id="${id}" data-width="${width}" data-height="${height}">
${body}
</div>
<script>
(function () {
const tl = gsap.timeline({ paused: true });
${tweens.join("\n")}
window.__timelines["${id}"] = tl;
})();
</script>
</template>`;
}

/** A hook card for the first seconds of a short: the opening line, big, in the top third (clear of the captions). */
export function hookCardScene(shotId: string, text: string, cfg: { width: number; height: number; durationSec: number }): string {
  const { width, height, durationSec } = cfg;
  const u = Math.min(width, height) / 1080;
  const t = esc(text);
  const size = Math.round((text.length <= 40 ? 72 : text.length <= 70 ? 60 : 50) * u);
  const out = Math.max(0.3, durationSec - 0.25);
  return `<template>
<style>
#root { position: absolute; inset: 0; pointer-events: none; }
#${shotId}-wrap { position: absolute; left: 8%; right: 14%; top: ${height > width ? "13%" : "8%"}; text-align: center; }
#${shotId}-card { display: inline-block; max-width: 100%; box-sizing: border-box; padding: ${Math.round(22 * u)}px ${Math.round(30 * u)}px; border-radius: ${Math.round(22 * u)}px; background: #ffffff; color: #111111; font-family: Montserrat, Inter, sans-serif; font-weight: 900; font-size: ${size}px; line-height: 1.12; box-shadow: 0 ${Math.round(10 * u)}px ${Math.round(40 * u)}px rgba(0,0,0,0.45); overflow-wrap: anywhere; }
</style>
<div id="root" data-composition-id="${shotId}" data-width="${width}" data-height="${height}">
<div id="${shotId}-wrap" class="clip" data-start="0" data-duration="${r(durationSec)}"><div id="${shotId}-card">${t}</div></div>
</div>
<script>
(function () {
const tl = gsap.timeline({ paused: true });
tl.fromTo("#${shotId}-card", { opacity: 0, scale: 0.8, y: ${Math.round(-30 * u)} }, { opacity: 1, scale: 1, y: 0, duration: 0.25, ease: "back.out(2)" }, 0);
tl.fromTo("#${shotId}-card", { opacity: 1 }, { opacity: 0, duration: 0.2, immediateRender: false }, ${r(out)});
window.__timelines["${shotId}"] = tl;
})();
</script>
</template>`;
}
