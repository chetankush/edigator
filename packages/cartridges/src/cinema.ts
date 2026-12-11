// The cinema stage every documentary scene stands on, so a shot reads as filmed, not as a slide:
// a lit backdrop (one key light, a cool fill, haze), the scene itself on a middle plane, dust and haze on a front plane,
// and a slow camera that moves the three planes at different rates (parallax). A static lens vignette sits on top.
// No grain: an SVG feTurbulence grain renders as opaque black in HyperFrames, and the house look wants almost none anyway.
// Deterministic: positions come from a generator seeded with the shot id.
import { type Ctx, r2, scene } from "./util.ts";

/** A small seeded random generator (mulberry32 over an FNV hash of the seed). */
export function seeded(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), h | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const SERIF = `"EB Garamond", "Playfair Display", Georgia, serif`;
export const SANS = "var(--font-display, var(--font-body, Inter)), Inter, sans-serif";
export const MONO = `ui-monospace, "IBM Plex Mono", Menlo, monospace`;
export const ACC = "var(--color-accent, #e9b949)";
export const INK = "var(--color-fg, #efe9da)";

/** The stage's layers and camera for one shot. `push` is how far the scene plane moves in (0.04 = 4 %). */
export function stage(ctx: Ctx, o: { push?: number; dust?: number; haze?: boolean } = {}) {
  const s = ctx.shotId, d = r2(ctx.durationSec), u = Math.min(ctx.width, ctx.height) / 1080, rnd = seeded(s);
  const n = (v: number) => Math.round(v * u);
  const dir = rnd() < 0.5 ? -1 : 1; // the drift changes side from shot to shot
  const kx = dir < 0 ? 24 : 76, push = o.push ?? 0.04;
  const blobs = Array.from({ length: 3 }, (_, i) => {
    const w = 50 + rnd() * 40, h = 24 + rnd() * 20;
    return `<i class="${s}-hz" style="left:${r2(rnd() * 70 - 10)}%;top:${r2(12 + i * 26 + rnd() * 10)}%;width:${r2(w)}%;height:${r2(h)}%"></i>`;
  }).join("");
  const bokeh = Array.from({ length: 7 }, () => {
    const z = n(18 + rnd() * 46);
    return `<i class="${s}-bo" style="left:${r2(rnd() * 100)}%;top:${r2(rnd() * 100)}%;width:${z}px;height:${z}px;opacity:${r2(0.05 + rnd() * 0.08)}"></i>`;
  }).join("");
  const dust = Array.from({ length: o.dust ?? 26 }, () => {
    const z = Math.max(2, n(2 + rnd() * 3.5));
    return `<i class="${s}-mo" style="left:${r2(rnd() * 100)}%;top:${r2(rnd() * 100)}%;width:${z}px;height:${z}px;opacity:${r2(0.18 + rnd() * 0.4)}"></i>`;
  }).join("");
  const css = `#${s}-bk, #${s}-fr { position: absolute; left: -7%; top: -7%; width: 114%; height: 114%; pointer-events: none; }
#${s}-key { position: absolute; inset: 0; background: radial-gradient(ellipse 62% 58% at ${kx}% 16%, color-mix(in srgb, ${ACC} 15%, var(--doc-key, rgba(255,236,205,0.10))), transparent 72%),
  radial-gradient(ellipse 48% 42% at ${100 - kx}% 88%, var(--doc-fill, rgba(110,145,190,0.09)), transparent 72%),
  radial-gradient(ellipse 95% 26% at 50% 100%, var(--doc-floor, rgba(255,255,255,0.035)), transparent 72%); }
.${s}-hz { position: absolute; display: block; border-radius: 50%; background: radial-gradient(ellipse closest-side, var(--doc-haze, rgba(255,240,222,0.06)), transparent); }
.${s}-bo { position: absolute; display: block; border-radius: 50%; background: radial-gradient(circle closest-side, var(--doc-bokeh, rgba(255,232,200,0.9)), transparent); }
#${s}-mid { position: absolute; inset: 0; }
.${s}-mo { position: absolute; display: block; border-radius: 50%; background: var(--doc-dust, rgba(255,244,226,0.75)); box-shadow: 0 0 ${n(6)}px var(--doc-dust, rgba(255,244,226,0.5)); }
.${s}-st { position: absolute; display: block; left: -10%; width: 120%; border-radius: 50%; background: radial-gradient(ellipse closest-side, var(--doc-haze, rgba(255,240,222,0.06)), transparent); }
#${s}-vg { position: absolute; inset: 0; pointer-events: none; background: radial-gradient(ellipse 125% 105% at 50% 48%, transparent 56%, var(--doc-vignette, rgba(0,0,0,0.62)) 100%); }`;
  const back = `<div id="${s}-bk"><div id="${s}-key"></div>${blobs}${bokeh}</div>`;
  const front = `<div id="${s}-fr" data-layout-allow-occlusion>${o.haze === false ? "" : `<i class="${s}-st" style="top:58%;height:30%"></i><i class="${s}-st" style="top:8%;height:22%"></i>`}${dust}</div><div id="${s}-vg" data-layout-allow-occlusion></div>`;
  // near planes travel further than far ones: that difference is the parallax
  const script = [
    `tl.fromTo("#${s}-bk", { x: ${n(-14 * dir)}, scale: 1.02 }, { x: ${n(14 * dir)}, scale: 1.05, duration: ${d}, ease: "sine.inOut" }, 0);`,
    `tl.fromTo("#${s}-key", { opacity: 0.8 }, { opacity: 1, duration: ${d}, ease: "sine.inOut" }, 0);`,
    `tl.fromTo("#${s}-mid", { scale: 1, x: 0 }, { scale: ${r2(1 + push)}, x: ${n(-8 * dir)}, duration: ${d}, ease: "sine.inOut" }, 0);`,
    `tl.fromTo("#${s}-fr", { x: ${n(34 * dir)}, y: 0, scale: 1.03 }, { x: ${n(-46 * dir)}, y: ${n(-14)}, scale: 1.1, duration: ${d}, ease: "none" }, 0);`,
  ];
  return { css, back, front, script, dir };
}

/**
 * Everything a documentary cartridge needs: sizes, entrance times that fit the shot, and build(), which puts the scene's
 * own markup on the stage's middle plane and fades the whole shot out at its end.
 */
export function cineKit(ctx: Ctx, o: { bg?: string; color?: string; fade?: number; push?: number; dust?: number; haze?: boolean } = {}) {
  const s = ctx.shotId, d = r2(ctx.durationSec), u = Math.min(ctx.width, ctx.height) / 1080;
  const px = (v: number) => `${Math.round(v * u)}px`;
  const n = (v: number) => Math.round(v * u);
  const t = (f: number) => r2(Math.min(f, d * 0.5)); // an entrance time that always fits the shot
  const fade = o.fade ?? 0.3, out = r2(Math.max(d * 0.6, d - fade - 0.05));
  const st = stage(ctx, o);
  const build = (b: { css: string; body: string; script: string[] }) => scene(ctx, {
    css: `#${s}-all { position: absolute; inset: 0; color: ${o.color ?? INK}; background: ${o.bg ?? "var(--color-bg, #06070b)"}; overflow: hidden; font-family: ${SANS}; }
:where(#${s}-all) :where(p, h2, h3) { margin: 0; }
${st.css}
${b.css}`,
    // a scene with footage leaves the wrapper untimed: a timed <video> may not sit inside another timed element
    body: `<div id="${s}-wrap"${b.body.includes("<video") ? "" : ` class="clip" data-start="0" data-duration="${d}"`} data-layout-allow-overlap data-layout-allow-overflow><div id="${s}-all">${st.back}<div id="${s}-mid">${b.body}</div>${st.front}</div></div>`,
    script: [...b.script, ...st.script, `tl.fromTo("#${s}-all", { opacity: 1 }, { opacity: 0, duration: ${fade}, ease: "power1.in", immediateRender: false }, ${out});`].join("\n"),
  });
  /** A widget pops in with a slight overshoot. */
  const pop = (sel: string, at: number, from = 0.84, dur = 0.42) => `tl.fromTo("${sel}", { opacity: 0, scale: ${from} }, { opacity: 1, scale: 1, duration: ${dur}, ease: "back.out(1.7)" }, ${r2(at)});`;
  /** ...and shrinks away just before the cut. */
  const shrink = (sel: string) => `tl.to("${sel}", { opacity: 0, scale: 0.9, duration: 0.25, ease: "power2.in" }, ${r2(Math.max(d * 0.62, d - fade - 0.3))});`;
  /** Text fades up from slightly below. */
  const rise = (sel: string, at: number, dur = 0.5) => `tl.fromTo("${sel}", { opacity: 0, y: ${n(16)} }, { opacity: 1, y: 0, duration: ${dur}, ease: "power2.out" }, ${r2(at)});`;
  return { s, d, u, px, n, t, out, build, pop, shrink, rise, tall: ctx.height > ctx.width, W: ctx.width, H: ctx.height, dir: st.dir };
}

/** The callout label: a bold line with a lighter line beneath. */
export const calloutCss = (s: string, px: (v: number) => string) => `.${s}-cl { position: absolute; white-space: nowrap; }
.${s}-cl b { display: block; font-weight: 700; font-size: ${px(36)}; letter-spacing: 0.01em; color: #fff; text-shadow: 0 ${px(2)} ${px(14)} rgba(0,0,0,0.85); }
.${s}-cl span { display: block; font-weight: 400; font-size: ${px(28)}; color: rgba(255,255,255,0.74); margin-top: ${px(4)}; text-shadow: 0 ${px(2)} ${px(12)} rgba(0,0,0,0.85); }`;
