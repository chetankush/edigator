// Text, screen and Vox-style editorial cartridges.
import { z } from "zod";
import { type Ctx, esc, exitAt, js, r2, scene } from "./util.ts";

const fg = "var(--color-fg, #f5f5f0)";
const bg = "var(--color-bg, #0f0f12)";
const accent = "var(--color-accent, #e8b04b)";

export const titleCard = {
  id: "title-card",
  title: "Title card",
  description: "Full-frame kinetic title: words rise in one by one, an accent rule draws, an optional subtitle fades in.",
  props: z.object({
    title: z.string().min(1).max(120),
    subtitle: z.string().max(200).default(""),
    align: z.enum(["center", "left"]).default("center"),
  }),
  render(p: { title: string; subtitle: string; align: "center" | "left" }, ctx: Ctx) {
    const s = ctx.shotId;
    const D = r2(ctx.durationSec);
    const words = p.title.split(/\s+/).filter(Boolean);
    const out = exitAt(ctx);
    const size = Math.round(ctx.width * (words.length > 6 ? 0.045 : 0.06));
    return scene(ctx, {
      css: `#root { background: ${bg}; }
#${s}-box { position: absolute; left: 10%; right: 10%; top: 0; bottom: 0; display: flex; flex-direction: column; justify-content: center; align-items: ${p.align === "center" ? "center" : "flex-start"}; text-align: ${p.align}; }
#${s}-h { margin: 0; color: ${fg}; font-weight: 800; font-size: ${size}px; line-height: 1.08; letter-spacing: -0.02em; }
.${s}-w { display: inline-block; margin-right: 0.25em; }
#${s}-rule { width: ${Math.round(ctx.width * 0.12)}px; height: ${Math.max(4, Math.round(ctx.height * 0.006))}px; background: ${accent}; margin: ${Math.round(ctx.height * 0.03)}px 0; }
#${s}-sub { margin: 0; color: ${fg}; opacity: 0.8; font-size: ${Math.round(size * 0.42)}px; font-weight: 400; }`,
      body: `<div id="${s}-box" class="clip" data-start="0" data-duration="${D}">
  <div id="${s}-inner">
    <h1 id="${s}-h">${words.map((w, i) => `<span id="${s}-w${i}" class="${s}-w">${esc(w)}</span>`).join("")}</h1>
    <div id="${s}-rule"></div>
    ${p.subtitle ? `<p id="${s}-sub">${esc(p.subtitle)}</p>` : ""}
  </div>
</div>`,
      script: `tl.fromTo(".${s}-w", { opacity: 0, y: 40 }, { opacity: 1, y: 0, duration: 0.5, ease: "power3.out", stagger: 0.08 }, 0.15);
tl.fromTo("#${s}-rule", { scaleX: 0, transformOrigin: "${p.align === "center" ? "50%" : "0%"} 50%" }, { scaleX: 1, duration: 0.5, ease: "power2.inOut" }, ${r2(0.3 + words.length * 0.08)});
${p.subtitle ? `tl.fromTo("#${s}-sub", { opacity: 0, y: 12 }, { opacity: 0.8, y: 0, duration: 0.5, ease: "power2.out" }, ${r2(0.5 + words.length * 0.08)});` : ""}
tl.fromTo("#${s}-inner", { opacity: 1 }, { opacity: 0, duration: 0.4, ease: "power1.in" }, ${out});`,
    });
  },
};

export const lowerThird = {
  id: "lower-third",
  title: "Lower third",
  description: "Name and role card that slides in at the bottom left over footage, then slides out.",
  props: z.object({ name: z.string().min(1).max(60), role: z.string().max(80).default("") }),
  render(p: { name: string; role: string }, ctx: Ctx) {
    const s = ctx.shotId;
    const D = r2(ctx.durationSec);
    const out = exitAt(ctx);
    const u = ctx.height / 1080;
    return scene(ctx, {
      css: `#${s}-card { position: absolute; left: 7%; bottom: 12%; }
#${s}-panel { display: flex; align-items: stretch; }
#${s}-bar { width: ${Math.round(8 * u)}px; background: ${accent}; }
#${s}-text { background: ${bg}; padding: ${Math.round(18 * u)}px ${Math.round(30 * u)}px; }
#${s}-name { color: ${fg}; font-size: ${Math.round(46 * u)}px; font-weight: 700; margin: 0; }
#${s}-role { color: ${fg}; opacity: 0.75; font-size: ${Math.round(28 * u)}px; margin: ${Math.round(4 * u)}px 0 0; }`,
      body: `<div id="${s}-card" class="clip" data-start="0" data-duration="${D}">
  <div id="${s}-panel"><div id="${s}-bar"></div><div id="${s}-text">
    <p id="${s}-name">${esc(p.name)}</p>${p.role ? `<p id="${s}-role">${esc(p.role)}</p>` : ""}
  </div></div>
</div>`,
      script: `tl.fromTo("#${s}-panel", { x: -${Math.round(ctx.width * 0.4)}, opacity: 0 }, { x: 0, opacity: 1, duration: 0.6, ease: "expo.out" }, 0.1);
tl.fromTo("#${s}-panel", { x: 0, opacity: 1 }, { x: -${Math.round(ctx.width * 0.4)}, opacity: 0, duration: 0.45, ease: "expo.in", immediateRender: false }, ${out});`,
    });
  },
};

const Zoom = z.object({
  at: z.number().min(0).describe("seconds into the shot"),
  duration: z.number().positive().describe("how long to hold the zoom"),
  x: z.number().min(0).max(1).describe("focus point, 0 = left edge, 1 = right"),
  y: z.number().min(0).max(1).describe("focus point, 0 = top, 1 = bottom"),
  scale: z.number().min(1).max(4).default(2),
});

export const smartScreen = {
  id: "smart-screen",
  title: "Smart screen",
  description: "A screen recording in a rounded, shadowed frame with smooth zooms onto points of interest and an optional spotlight. " +
    "The recording plays muted; place its sound on the audio track if you need it.",
  props: z.object({
    assetId: z.string(),
    mediaStartSec: z.number().min(0).default(0),
    zooms: z.array(Zoom).default([]),
    spotlight: z.boolean().default(true),
  }),
  render(p: { assetId: string; mediaStartSec: number; zooms: z.infer<typeof Zoom>[]; spotlight: boolean }, ctx: Ctx) {
    const s = ctx.shotId;
    const D = r2(ctx.durationSec);
    const fw = Math.round(ctx.width * 0.84);
    const fh = Math.round(Math.min(ctx.height * 0.84, (fw * 9) / 16));
    const tweens = p.zooms.flatMap((z) => {
      const origin = `${r2(z.x * 100)}% ${r2(z.y * 100)}%`;
      const inAt = r2(z.at);
      const outAt = r2(Math.min(z.at + z.duration, ctx.durationSec - 0.7));
      // immediateRender:false on all: the resting state is scale 1 and no spotlight, and a later
      // fromTo must not stamp its start values onto earlier moments of the shot.
      const lines = [
        `tl.fromTo("#${s}-zoom", { scale: 1, transformOrigin: "${origin}" }, { scale: ${z.scale}, transformOrigin: "${origin}", duration: 0.7, ease: "expo.inOut", immediateRender: false }, ${inAt});`,
        `tl.fromTo("#${s}-zoom", { scale: ${z.scale}, transformOrigin: "${origin}" }, { scale: 1, transformOrigin: "${origin}", duration: 0.7, ease: "expo.inOut", immediateRender: false }, ${outAt});`,
      ];
      if (p.spotlight) {
        const spot = `radial-gradient(circle at ${origin}, transparent 18%, rgba(0,0,0,0.55) 42%)`;
        lines.push(
          `tl.fromTo("#${s}-spot", { opacity: 0, background: "${spot}" }, { opacity: 1, background: "${spot}", duration: 0.5, immediateRender: false }, ${r2(inAt + 0.4)});`,
          `tl.fromTo("#${s}-spot", { opacity: 1, background: "${spot}" }, { opacity: 0, background: "${spot}", duration: 0.4, immediateRender: false }, ${r2(outAt)});`,
        );
      }
      return lines;
    });
    return scene(ctx, {
      css: `#root { background: radial-gradient(ellipse at 50% 30%, var(--color-surface, #23232b), ${bg}); }
#${s}-frame { position: absolute; left: ${Math.round((ctx.width - fw) / 2)}px; top: ${Math.round((ctx.height - fh) / 2)}px; width: ${fw}px; height: ${fh}px; border-radius: ${Math.round(fh * 0.025)}px; overflow: hidden; box-shadow: 0 ${Math.round(fh * 0.04)}px ${Math.round(fh * 0.12)}px rgba(0,0,0,0.55); background: #000; }
#${s}-zoom { position: absolute; inset: 0; }
#${s}-vid { position: absolute; left: 0; top: 0; width: 100%; height: 100%; object-fit: cover; }
#${s}-spot { position: absolute; inset: 0; opacity: 0; pointer-events: none; }`,
      body: `<div id="${s}-frame" data-layout-allow-overflow>
  <div id="${s}-zoom">
    <video id="${s}-vid" class="clip" src="${esc(ctx.assetSrc(p.assetId))}" data-start="0" data-duration="${D}" data-media-start="${r2(p.mediaStartSec)}" muted playsinline></video>
  </div>
  <div id="${s}-spot"></div>
</div>`,
      script: tweens.join("\n"),
    });
  },
};

export const voxHighlight = {
  id: "vox-highlight",
  title: "Vox highlight",
  description: "A newspaper clipping on paper that settles in; key phrases are swiped with a highlighter one after another.",
  props: z.object({
    headline: z.string().max(140).default(""),
    text: z.string().min(1).max(600),
    highlights: z.array(z.string().min(1)).max(6).default([]).describe("exact phrases from text to highlight, in order"),
    source: z.string().max(60).default(""),
  }),
  render(p: { headline: string; text: string; highlights: string[]; source: string }, ctx: Ctx) {
    const s = ctx.shotId;
    const D = r2(ctx.durationSec);
    // Find each phrase in the plain text (first unused, non-overlapping match), then build escaped HTML.
    const spans: { at: number; end: number; i: number }[] = [];
    const lower = p.text.toLowerCase();
    p.highlights.forEach((h, i) => {
      let at = lower.indexOf(h.toLowerCase());
      while (at >= 0 && spans.some((x) => at < x.end && at + h.length > x.at)) at = lower.indexOf(h.toLowerCase(), at + 1);
      if (at >= 0) spans.push({ at, end: at + h.length, i });
    });
    const used = spans.map((x) => x.i); // highlight order = order given
    let html = "";
    let pos = 0;
    for (const x of [...spans].sort((a, b) => a.at - b.at)) {
      html += esc(p.text.slice(pos, x.at)) +
        `<span id="${s}-hl${x.i}" class="${s}-hl"><span id="${s}-mk${x.i}" class="${s}-mk"></span><span class="${s}-ht">${esc(p.text.slice(x.at, x.end))}</span></span>`;
      pos = x.end;
    }
    html += esc(p.text.slice(pos));
    const u = ctx.height / 1080;
    const start = 0.9;
    return scene(ctx, {
      css: `#root { background: ${bg}; }
#${s}-paper { position: absolute; left: 50%; top: 50%; width: ${Math.round(ctx.width * 0.58)}px; margin-left: -${Math.round(ctx.width * 0.29)}px; margin-top: -${Math.round(ctx.height * 0.3)}px; background: #f2ede2; color: #1d1b18; padding: ${Math.round(48 * u)}px ${Math.round(56 * u)}px; box-shadow: 0 ${Math.round(20 * u)}px ${Math.round(60 * u)}px rgba(0,0,0,0.45); font-family: "EB Garamond", "Playfair Display", serif; }
#${s}-head { margin: 0 0 ${Math.round(18 * u)}px; font-family: "Playfair Display", serif; font-size: ${Math.round(52 * u)}px; line-height: 1.1; }
#${s}-body { margin: 0; font-size: ${Math.round(34 * u)}px; line-height: 1.45; }
#${s}-src { margin: ${Math.round(18 * u)}px 0 0; font-size: ${Math.round(22 * u)}px; letter-spacing: 0.12em; text-transform: uppercase; opacity: 0.6; font-family: Inter, sans-serif; }
.${s}-hl { position: relative; white-space: nowrap; }
.${s}-mk { position: absolute; left: -0.1em; right: -0.1em; top: 0.12em; bottom: 0.02em; background: ${accent}; opacity: 0.75; }
.${s}-ht { position: relative; }`,
      body: `<div id="${s}-wrap" class="clip" data-start="0" data-duration="${D}" data-layout-allow-overlap>
  <div id="${s}-paper">
    ${p.headline ? `<h2 id="${s}-head">${esc(p.headline)}</h2>` : ""}
    <p id="${s}-body">${html}</p>
    ${p.source ? `<p id="${s}-src">${esc(p.source)}</p>` : ""}
  </div>
</div>`,
      script: `tl.fromTo("#${s}-paper", { y: ${Math.round(ctx.height * 0.15)}, rotation: -4, opacity: 0 }, { y: 0, rotation: -1.2, opacity: 1, duration: 0.8, ease: "power3.out" }, 0.1);
${used.map((i, n) => `tl.fromTo("#${s}-mk${i}", { scaleX: 0, transformOrigin: "0% 50%" }, { scaleX: 1, duration: 0.45, ease: "power2.inOut" }, ${r2(start + n * 0.7)});`).join("\n")}
tl.fromTo("#${s}-paper", { scale: 1 }, { scale: 1.04, duration: ${r2(Math.max(0.5, ctx.durationSec - 0.2))}, ease: "none" }, 0.1);`,
    });
  },
};

const Bar = z.object({ label: z.string().min(1).max(40), value: z.number() });

export const voxChart = {
  id: "vox-chart",
  title: "Bar chart",
  description: "Horizontal bar chart: bars grow in one by one and their numbers count up. The largest value fills the width.",
  props: z.object({
    title: z.string().max(100).default(""),
    unit: z.string().max(12).default(""),
    bars: z.array(Bar).min(1).max(8),
    decimals: z.number().int().min(0).max(3).default(0),
  }),
  render(p: { title: string; unit: string; bars: z.infer<typeof Bar>[]; decimals: number }, ctx: Ctx) {
    const s = ctx.shotId;
    const D = r2(ctx.durationSec);
    const max = Math.max(...p.bars.map((b) => Math.abs(b.value)), 1e-9);
    const u = ctx.height / 1080;
    const rowH = Math.round(Math.min(110, 640 / p.bars.length) * u);
    return scene(ctx, {
      css: `#root { background: ${bg}; color: ${fg}; }
#${s}-box { position: absolute; left: 10%; right: 10%; top: 14%; }
#${s}-title { margin: 0 0 ${Math.round(40 * u)}px; font-size: ${Math.round(54 * u)}px; font-weight: 800; }
.${s}-row { display: flex; align-items: center; height: ${rowH}px; }
.${s}-lab { width: 24%; font-size: ${Math.round(Math.min(34 * u, rowH * 0.36))}px; opacity: 0.85; }
.${s}-track { flex: 1; height: ${Math.round(rowH * 0.56)}px; position: relative; }
.${s}-fill { position: absolute; left: 0; top: 0; bottom: 0; background: ${accent}; border-radius: ${Math.round(6 * u)}px; }
.${s}-val { width: 14%; text-align: right; font-size: ${Math.round(Math.min(36, rowH * 0.38))}px; font-weight: 700; font-variant-numeric: tabular-nums; }`,
      body: `<div id="${s}-box" class="clip" data-start="0" data-duration="${D}">
  ${p.title ? `<h2 id="${s}-title">${esc(p.title)}</h2>` : ""}
  ${p.bars.map((b, i) => `<div id="${s}-r${i}" class="${s}-row"><div class="${s}-lab">${esc(b.label)}</div><div class="${s}-track"><div id="${s}-f${i}" class="${s}-fill" style="width:${r2((Math.abs(b.value) / max) * 100)}%"></div></div><div id="${s}-v${i}" class="${s}-val">0${esc(p.unit)}</div></div>`).join("\n  ")}
</div>`,
      script: `const bars = ${js(p.bars.map((b) => b.value))};
const unit = ${js(p.unit)};
${p.title ? `tl.fromTo("#${s}-title", { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.5, ease: "power2.out" }, 0.1);` : ""}
bars.forEach(function (v, i) {
  const at = 0.4 + i * 0.25;
  const num = { v: 0 };
  const el = document.getElementById("${s}-v" + i);
  tl.fromTo("#${s}-r" + i, { opacity: 0, x: -30 }, { opacity: 1, x: 0, duration: 0.4, ease: "power2.out" }, at);
  tl.fromTo("#${s}-f" + i, { scaleX: 0, transformOrigin: "0% 50%" }, { scaleX: 1, duration: 0.9, ease: "power3.out" }, at + 0.1);
  tl.fromTo(num, { v: 0 }, { v: v, duration: 0.9, ease: "power3.out", onUpdate: function () { el.textContent = num.v.toFixed(${p.decimals}) + unit; } }, at + 0.1);
});`,
    });
  },
};

const Event = z.object({ year: z.string().min(1).max(12), label: z.string().min(1).max(60) });

export const voxTimeline = {
  id: "vox-timeline",
  title: "History timeline",
  description: "A line draws across the frame and dated events pop onto it one after another.",
  props: z.object({ title: z.string().max(100).default(""), events: z.array(Event).min(2).max(8) }),
  render(p: { title: string; events: z.infer<typeof Event>[] }, ctx: Ctx) {
    const s = ctx.shotId;
    const D = r2(ctx.durationSec);
    const u = ctx.height / 1080;
    const n = p.events.length;
    const step = Math.max(0.35, Math.min(0.9, (ctx.durationSec - 1.6) / n));
    return scene(ctx, {
      css: `#root { background: ${bg}; color: ${fg}; }
#${s}-title { position: absolute; left: 8%; top: 14%; margin: 0; font-size: ${Math.round(54 * u)}px; font-weight: 800; }
#${s}-line { position: absolute; left: 8%; right: 8%; top: 56%; height: ${Math.max(3, Math.round(4 * u))}px; background: ${fg}; opacity: 0.5; }
.${s}-ev { position: absolute; top: 56%; width: ${Math.round(220 * u)}px; margin-left: -${Math.round(110 * u)}px; text-align: center; }
.${s}-dot { width: ${Math.round(26 * u)}px; height: ${Math.round(26 * u)}px; border-radius: 50%; background: ${accent}; margin: -${Math.round(11 * u)}px auto 0; }
.${s}-yr { margin: ${Math.round(18 * u)}px 0 0; font-size: ${Math.round(40 * u)}px; font-weight: 800; color: ${accent}; }
.${s}-lb { margin: ${Math.round(6 * u)}px 0 0; font-size: ${Math.round(24 * u)}px; line-height: 1.25; opacity: 0.9; }`,
      body: `<div id="${s}-box" class="clip" data-start="0" data-duration="${D}">
  ${p.title ? `<h2 id="${s}-title">${esc(p.title)}</h2>` : ""}
  <div id="${s}-line"></div>
  ${p.events.map((e, i) => `<div id="${s}-e${i}" class="${s}-ev" style="left:${r2(8 + ((i + 0.5) * 84) / n)}%"><div id="${s}-d${i}" class="${s}-dot"></div><p id="${s}-y${i}" class="${s}-yr">${esc(e.year)}</p><p id="${s}-l${i}" class="${s}-lb">${esc(e.label)}</p></div>`).join("\n  ")}
</div>`,
      script: `${p.title ? `tl.fromTo("#${s}-title", { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.5, ease: "power2.out" }, 0.1);` : ""}
tl.fromTo("#${s}-line", { scaleX: 0, transformOrigin: "0% 50%" }, { scaleX: 1, duration: 0.9, ease: "power2.inOut" }, 0.3);
for (let i = 0; i < ${n}; i++) {
  const at = 1 + i * ${r2(step)};
  tl.fromTo("#${s}-d" + i, { scale: 0 }, { scale: 1, duration: 0.35, ease: "back.out(2.5)" }, at);
  tl.fromTo("#${s}-y" + i, { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: 0.35, ease: "power2.out" }, at + 0.1);
  tl.fromTo("#${s}-l" + i, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.35, ease: "power2.out" }, at + 0.2);
}`,
    });
  },
};
