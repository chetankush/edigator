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

export const CAPTIONS_ID = "captions";

export function captionsScene(track: CaptionTrack, cfg: { fps: number; width: number; height: number }): string {
  const { fps, width, height } = cfg;
  const id = CAPTIONS_ID;
  const lines = captionLines(track.words, track.wordsPerLine, fps);
  const u = Math.min(width, height) / 1080;
  const size = Math.round((track.style === "pop" ? 64 : 52) * u);
  const body = lines.map((line, li) => {
    const start = line[0].startFrame / fps;
    const end = Math.max(line[line.length - 1].endFrame, line[0].startFrame + 1) / fps;
    // hold a line until the next one starts (max 0.5 s) so captions don't flicker between words
    const next = lines[li + 1]?.[0].startFrame;
    const hold = next !== undefined ? Math.min(next / fps, end + 0.5) : end + 0.5;
    const words = line.map((w, wi) => `<span id="${id}-w${li}-${wi}" class="${id}-w">${esc(w.text)}</span>`).join(" ");
    return `<div id="${id}-l${li}" class="clip ${id}-line" data-start="${r(start)}" data-duration="${r(Math.max(1 / fps, hold - start))}"><div id="${id}-in${li}" class="${id}-in">${words}</div></div>`;
  }).join("\n");

  const tweens = lines.flatMap((line, li) => {
    const t0 = line[0].startFrame / fps;
    const out = [`tl.fromTo("#${id}-in${li}", { opacity: 0, y: ${Math.round(14 * u)} }, { opacity: 1, y: 0, duration: 0.15, ease: "power2.out" }, ${r(t0)});`];
    if (track.style === "minimal") return out;
    line.forEach((w, wi) => {
      const sel = `#${id}-w${li}-${wi}`;
      const ws = r(w.startFrame / fps);
      const we = r(Math.max(w.endFrame, w.startFrame + 1) / fps);
      out.push(`tl.fromTo("${sel}", { color: "var(--color-fg, #ffffff)" }, { color: "var(--color-accent, #ffd400)", duration: 0.05, immediateRender: false }, ${ws});`);
      if (track.style === "pop") out.push(`tl.fromTo("${sel}", { scale: 1 }, { scale: 1.18, duration: 0.08, ease: "power2.out", yoyo: true, repeat: 1, immediateRender: false }, ${ws});`);
      out.push(`tl.fromTo("${sel}", { color: "var(--color-accent, #ffd400)" }, { color: "var(--color-fg, #ffffff)", duration: 0.05, immediateRender: false }, ${we});`);
    });
    return out;
  });

  return `<template>
<style>
#root { position: absolute; inset: 0; pointer-events: none; }
.${id}-line { position: absolute; left: 10%; right: 10%; bottom: ${height > width ? "22%" : "11%"}; text-align: center; }
.${id}-in { display: inline-block; padding: ${Math.round(10 * u)}px ${Math.round(22 * u)}px; border-radius: ${Math.round(14 * u)}px; background: ${track.style === "karaoke" ? "rgba(0,0,0,0.55)" : "transparent"}; font-family: var(--font-body, Inter), Inter, sans-serif; font-weight: 800; font-size: ${size}px; line-height: 1.2; color: var(--color-fg, #ffffff); text-shadow: 0 ${Math.round(3 * u)}px ${Math.round(10 * u)}px rgba(0,0,0,0.6); }
.${id}-w { display: inline-block; }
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
