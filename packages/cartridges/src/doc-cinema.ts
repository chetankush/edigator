// Cinematic documentary shots, built in HTML and GSAP on the cinema stage: a title, a line graph that draws itself,
// a timeline rail, a statistic shown as people, a versus board, a newspaper front page, an archive photo given depth,
// a hero object with callouts and a route traced on a map. House rules: one idea per shot, elements revealed one after
// another, thin white leader lines to a bold label over a lighter line, text inside the frame for the whole move,
// widgets pop with a slight overshoot and shrink away before the cut. Every number shown is the one passed in.
import { z } from "zod";
import { type Ctx, esc, r2 } from "./util.ts";
import { ACC, INK, MONO, SANS, SERIF, calloutCss, cineKit, seeded } from "./cinema.ts";

const DIM = "color-mix(in srgb, var(--color-fg, #efe9da) 62%, transparent)";
const COOL = "var(--color-accent-2, #8fb8de)";
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const fmtNum = (v: number, dec = 0) => v.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec });

// ---- doc-title --------------------------------------------------------------------------------------------

const docTitle = {
  id: "doc-title", title: "Documentary: cinematic title",
  description: "A film or chapter title on the lit stage: a small kicker, the title in a light serif and a bold sans line beneath, revealed one after another.",
  props: z.object({ title: z.string().min(1).max(120), subtitle: z.string().max(80).default(""), kicker: z.string().max(24).default("") }),
  render(p: any, ctx: Ctx) {
    const k = cineKit(ctx), { s, px } = k;
    const len = p.title.length;
    const size = len > 60 ? (k.tall ? 64 : 84) : len > 28 ? (k.tall ? 78 : 104) : (k.tall ? 96 : 132);
    return k.build({
      css: `#${s}-box { position: absolute; left: 9%; right: 9%; top: 0; bottom: 0; display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; gap: ${px(28)}; }
#${s}-k { font-family: ${MONO}; font-size: ${px(30)}; letter-spacing: 0.32em; color: ${ACC}; }
#${s}-h { font-family: ${SERIF}; font-weight: 400; font-size: ${px(size)}; line-height: 1.04; text-shadow: 0 0 ${px(2)} rgba(255,255,255,0.18), 0 0 ${px(40)} color-mix(in srgb, ${ACC} 22%, transparent); overflow-wrap: break-word; }
#${s}-rule { width: ${px(160)}; height: ${px(2)}; background: linear-gradient(90deg, transparent, ${ACC}, transparent); }
#${s}-sub { font-weight: 800; font-size: ${px(34)}; letter-spacing: 0.2em; text-transform: uppercase; opacity: 0.9; }`,
      body: `<div id="${s}-box">${p.kicker ? `<p id="${s}-k">${esc(p.kicker)}</p>` : ""}<h2 id="${s}-h">${esc(p.title)}</h2><div id="${s}-rule"></div>${p.subtitle ? `<p id="${s}-sub">${esc(p.subtitle)}</p>` : ""}</div>`,
      script: [
        p.kicker ? k.rise(`#${s}-k`, 0.1) : "",
        `tl.fromTo("#${s}-h", { opacity: 0, y: ${k.n(24)}, scale: 0.985 }, { opacity: 1, y: 0, scale: 1, duration: 1.1, ease: "power2.out" }, ${k.t(0.3)});`,
        `tl.fromTo("#${s}-rule", { scaleX: 0 }, { scaleX: 1, duration: 0.6, ease: "power2.inOut" }, ${k.t(0.9)});`,
        p.subtitle ? k.rise(`#${s}-sub`, k.t(1.2)) : "",
      ].filter(Boolean),
    });
  },
};

// ---- doc-graph: a line graph that draws itself ------------------------------------------------------------

function niceStep(span: number) {
  const raw = span / 4, mag = 10 ** Math.floor(Math.log10(raw || 1));
  return ([1, 2, 2.5, 5, 10].find((m) => m * mag >= raw) ?? 10) * mag;
}

const docGraph = {
  id: "doc-graph", title: "Documentary: line graph draws itself",
  description: "Real data points drawn left to right by a glowing line with a leading dot and a soft fill, over a faint grid. It slows at the first callout; at most two callouts (leader line to a bold label over a lighter line).",
  props: z.object({
    title: z.string().max(60).default("Balance over time"), sub: z.string().max(60).default(""),
    points: z.array(z.tuple([z.number(), z.number()])).min(2).max(60).default([[2019, 12], [2020, 18], [2021, 31], [2022, 24], [2023, 47], [2024, 82]]),
    prefix: z.string().max(3).default(""), suffix: z.string().max(8).default(""), decimals: z.number().int().min(0).max(2).default(0),
    callouts: z.array(z.object({ x: z.number(), label: z.string().max(28), sub: z.string().max(40).default("") })).max(2).default([]),
  }),
  render(p: any, ctx: Ctx) {
    const k = cineKit(ctx), { s, px, n, W, H, tall } = k;
    const pts = [...(p.points as [number, number][])].sort((a, b) => a[0] - b[0]);
    const X0 = W * (tall ? 0.1 : 0.1) + n(tall ? 120 : 150), X1 = W * (tall ? 0.9 : 0.93), Y0 = H * (tall ? 0.34 : 0.27), Y1 = H * (tall ? 0.72 : 0.83);
    const x0 = pts[0][0], x1 = pts.at(-1)![0] === x0 ? x0 + 1 : pts.at(-1)![0];
    // zero baseline unless the values sit in a narrow band far from zero (a score moving 688 to 716)
    const ys = pts.map((q) => q[1]), yMin = Math.min(...ys), hiRaw = Math.max(...ys);
    const zero = yMin <= 0 || yMin < 0.45 * hiRaw, step = niceStep(zero ? hiRaw - Math.min(0, yMin) : (hiRaw - yMin) * 1.6 || 1);
    const lo = zero ? Math.floor(Math.min(0, yMin) / step) * step : Math.floor((yMin - step * 0.5) / step) * step, hi = Math.ceil((hiRaw + step * 0.3) / step) * step;
    const X = (x: number) => r2(X0 + ((x - x0) / (x1 - x0)) * (X1 - X0)), Y = (y: number) => r2(Y1 - ((y - lo) / (hi - lo)) * (Y1 - Y0));
    const fmt = (v: number) => `${p.prefix}${fmtNum(v, p.decimals)}${p.suffix}`;
    const line = pts.map((q, i) => `${i ? "L" : "M"}${X(q[0])} ${Y(q[1])}`).join(" ");
    const area = `${line} L${X(x1)} ${Y(Math.max(lo, 0))} L${X(x0)} ${Y(Math.max(lo, 0))} Z`;
    const grid: string[] = [];
    for (let v = lo, i = 0; v <= hi + 1e-9 && i < 8; v += step, i++) grid.push(`<line x1="${r2(X0)}" x2="${r2(X1)}" y1="${Y(v)}" y2="${Y(v)}" stroke="#fff" stroke-opacity="${v === 0 ? 0.28 : 0.09}" stroke-width="${Math.max(1, n(1.4))}"/><text x="${r2(X0 - n(22))}" y="${r2(Y(v) + n(10))}" text-anchor="end" fill="${INK}" fill-opacity="0.55" font-size="${n(30)}">${esc(fmt(v))}</text>`);
    const every = Math.max(1, Math.ceil(pts.length / (tall ? 4 : 6)));
    const xl = pts.filter((q, i) => i === pts.length - 1 || (i % every === 0 && X(pts.at(-1)![0]) - X(q[0]) > n(130))).map((q) => `<text x="${X(q[0])}" y="${r2(Y1 + n(50))}" text-anchor="middle" fill="${INK}" fill-opacity="0.55" font-size="${n(30)}">${esc(String(q[0]))}</text>`);
    // the draw: quick through the steady part, slower around the first callout, quick again
    const run = r2(clamp(k.d * 0.62, 1, 6)), start = 0.5;
    const near = (x: number) => pts.reduce((a, q) => (Math.abs(q[0] - x) < Math.abs(a[0] - x) ? q : a), pts[0]);
    const f = p.callouts.length ? (near(p.callouts[0].x)[0] - x0) / (x1 - x0) : -1;
    const segs: [number, number, number, string][] = f > 0.08 && f < 0.98
      ? [[0, f - 0.06, run * 0.42, "none"], [f - 0.06, Math.min(1, f + 0.04), run * 0.33, "sine.inOut"], [Math.min(1, f + 0.04), 1, run * 0.25, "none"]]
      : [[0, 1, run, "power1.inOut"]];
    const timeAt = (frac: number) => { // when the dot reaches a share of the way across
      let t = start;
      for (const [a, b, dur] of segs) { if (frac <= b) return r2(t + (b > a ? ((frac - a) / (b - a)) * dur : 0)); t += dur; }
      return r2(t);
    };
    let at = start;
    const draw = segs.map(([a, b, dur, ease], i) => { const line = `tl.fromTo(o, { p: ${r2(a)} }, { p: ${r2(b)}, duration: ${r2(dur)}, ease: "${ease}", onUpdate: upd${i ? ", immediateRender: false" : ""} }, ${r2(at)});`; at += dur; return line; });
    let firstUp: boolean | null = null, prev: { x0: number; x1: number; y: number } | null = null;
    const calls = p.callouts.map((c: any, i: number) => {
      const q = near(c.x), cx = X(q[0]), cy = Y(q[1]);
      // the second label goes to the other side of the line, so two labels never stack
      const up = firstUp === null ? cy > (Y0 + Y1) / 2 : !firstUp;
      firstUp = up;
      let ly = r2(clamp(up ? cy - n(150) : cy + n(150), Y0 - n(60), Y1 - n(30)));
      const right = cx < X1 - n(440);
      const ex = r2(cx + (right ? n(46) : -n(46))), box = { x0: right ? ex : ex - n(400), x1: right ? ex + n(400) : ex, y: ly };
      if (prev && box.x0 < prev.x1 && box.x1 > prev.x0 && Math.abs(ly - prev.y) < n(100)) ly = box.y = r2(prev.y + (ly >= prev.y ? n(105) : -n(105)));
      prev = box;
      const label = `<div class="${s}-cl" id="${s}-c${i}" style="${right ? `left:${r2(ex + n(14))}px` : `right:${r2(W - ex + n(14))}px;text-align:right`};top:${r2(ly - n(36))}px"><b>${esc(c.label)}</b>${c.sub ? `<span>${esc(c.sub)}</span>` : ""}</div>`;
      const svg = `<g id="${s}-g${i}" opacity="0"><circle cx="${cx}" cy="${cy}" r="${n(15)}" fill="none" stroke="#fff" stroke-width="${Math.max(1.5, n(2))}"/><path id="${s}-ld${i}" d="M${cx} ${r2(cy + (up ? -n(15) : n(15)))} V${ly} H${ex}" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1" fill="none" stroke="#fff" stroke-width="${Math.max(1.5, n(2))}"/></g>`;
      const when = timeAt((q[0] - x0) / (x1 - x0));
      return { label, svg, script: [`tl.to("#${s}-g${i}", { opacity: 1, duration: 0.1 }, ${when});`, `tl.to("#${s}-ld${i}", { strokeDashoffset: 0, duration: 0.4, ease: "power2.out" }, ${when});`, k.rise(`#${s}-c${i}`, when + 0.25, 0.4)] };
    });
    const end = timeAt(1);
    return k.build({
      css: `#${s}-svg { position: absolute; left: 0; top: 0; width: ${W}px; height: ${H}px; overflow: visible; }
#${s}-tt { position: absolute; left: ${tall ? 8 : 7}%; right: 8%; top: ${tall ? 16 : 8}%; }
#${s}-tt h2 { font-family: ${SERIF}; font-weight: 400; font-size: ${px(tall ? 68 : 70)}; line-height: 1.05; }
#${s}-tt p { font-size: ${px(32)}; color: ${DIM}; margin-top: ${px(10)}; letter-spacing: 0.02em; }
${calloutCss(s, px)}`,
      body: `<div id="${s}-tt"><h2>${esc(p.title)}</h2>${p.sub ? `<p>${esc(p.sub)}</p>` : ""}</div>
<svg id="${s}-svg" viewBox="0 0 ${W} ${H}"><defs><linearGradient id="${s}-fg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--color-accent, #e9b949)" stop-opacity="0.32"/><stop offset="1" stop-color="var(--color-accent, #e9b949)" stop-opacity="0"/></linearGradient>
<clipPath id="${s}-clip"><rect id="${s}-cr" x="${r2(X0)}" y="0" width="0" height="${H}"/></clipPath><filter id="${s}-blur" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="${n(7)}"/></filter></defs>
<g id="${s}-grid">${grid.join("")}${xl.join("")}</g>
<path d="${area}" fill="url(#${s}-fg)" clip-path="url(#${s}-clip)"/>
<path id="${s}-glow" d="${line}" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1" fill="none" stroke="var(--color-accent, #e9b949)" stroke-opacity="0.45" stroke-width="${n(12)}" stroke-linejoin="round" stroke-linecap="round" filter="url(#${s}-blur)"/>
<path id="${s}-line" d="${line}" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1" fill="none" stroke="var(--color-accent, #e9b949)" stroke-width="${Math.max(2, n(4))}" stroke-linejoin="round" stroke-linecap="round"/>
<path d="${line}" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1" id="${s}-edge" fill="none" stroke="#fff" stroke-opacity="0.7" stroke-width="${Math.max(1, n(1.2))}" stroke-linejoin="round"/>
${calls.map((c: any) => c.svg).join("")}
<circle id="${s}-halo" cx="${X(pts[0][0])}" cy="${Y(pts[0][1])}" r="${n(22)}" fill="var(--color-accent, #e9b949)" fill-opacity="0.25" opacity="0"/><circle id="${s}-dot" cx="${X(pts[0][0])}" cy="${Y(pts[0][1])}" r="${n(9)}" fill="#fff" opacity="0"/></svg>
${calls.map((c: any) => c.label).join("")}`,
      script: [
        k.rise(`#${s}-tt`, 0.05),
        `tl.fromTo("#${s}-grid", { opacity: 0 }, { opacity: 1, duration: 0.5 }, 0.2);`,
        `const o = { p: 0 }, path = document.getElementById("${s}-line"), L = path.getTotalLength(), els = ["${s}-line", "${s}-glow", "${s}-edge"].map((id) => document.getElementById(id)), dot = document.getElementById("${s}-dot"), halo = document.getElementById("${s}-halo"), cr = document.getElementById("${s}-cr");`,
        `function upd() { const q = path.getPointAtLength(o.p * L); for (const e of els) e.style.strokeDashoffset = String(1 - o.p); dot.setAttribute("cx", q.x); dot.setAttribute("cy", q.y); halo.setAttribute("cx", q.x); halo.setAttribute("cy", q.y); cr.setAttribute("width", String(Math.max(0, q.x - ${r2(X0)} - ${n(30)}))); }`,
        `tl.fromTo([dot, halo], { opacity: 0 }, { opacity: 1, duration: 0.2 }, ${start});`,
        ...draw,
        `tl.to(cr, { attr: { width: ${r2(X1 - X0)} }, duration: 0.4 }, ${end});`,
        `tl.fromTo(halo, { attr: { r: ${n(22)} } }, { attr: { r: ${n(46)} }, opacity: 0, duration: 0.6, ease: "power2.out", immediateRender: false }, ${end});`,
        ...calls.flatMap((c: any) => c.script),
      ],
    });
  },
};

// ---- doc-rail: a timeline rail the camera travels along ---------------------------------------------------

const docRail = {
  id: "doc-rail", title: "Documentary: timeline rail",
  description: "Dated milestones on frosted cards standing on a lit rail; the camera travels along the rail to the focus card, which lights up as it arrives (the rail fills with light behind it). Give 1 to 6 items; focus is the index this beat is about.",
  props: z.object({
    items: z.array(z.object({ year: z.string().max(12), title: z.string().max(60), sub: z.string().max(60).default("") })).min(1).max(6)
      .default([{ year: "1958", title: "The first credit scoring system", sub: "" }, { year: "1989", title: "The general-purpose FICO Score", sub: "" }]),
    focus: z.number().int().min(0).max(5).default(0),
    from: z.number().int().min(0).max(5).optional().describe("the card the camera starts at (default: the one before focus)"),
  }),
  render(p: any, ctx: Ctx) {
    const k = cineKit(ctx), { s, px, n, W, H, tall } = k;
    const items = p.items as { year: string; title: string; sub: string }[], last = items.length - 1;
    const focus = Math.min(p.focus, last), from = Math.min(p.from ?? Math.max(0, focus - 1), last);
    const sp = n(tall ? 600 : 720); // distance between cards
    // the camera's start and end, as a shift of the track; a single card still gets a short travel
    const endShift = -focus * sp, startShift = from === focus ? endShift + n(tall ? 220 : 280) : -from * sp;
    const travel = r2(clamp(k.d * 0.5, 1, 2.6)), arrive = r2(0.25 + travel);
    const ax = tall ? "y" : "x";
    const cardW = n(tall ? 720 : 600);
    const cards = items.map((it, i) => {
      const c = (tall ? H : W) / 2 + i * sp;
      const pos = tall ? `left:${r2(W * 0.25)}px;top:${r2(c - n(120))}px;width:${cardW}px` : `left:${r2(c - cardW / 2)}px;bottom:${r2(H * 0.34 + n(56))}px;width:${cardW}px`;
      const stem = tall ? `<i class="${s}-stem" style="left:${r2(W * 0.16)}px;top:${r2(c)}px;width:${r2(W * 0.09)}px;height:${Math.max(1, n(2))}px"></i>` : `<i class="${s}-stem" style="left:${r2(c)}px;top:${r2(H * 0.66 - n(56))}px;width:${Math.max(1, n(2))}px;height:${n(56)}px"></i>`;
      const node = `<i class="${s}-node${i === focus ? " on" : ""}" id="${s}-n${i}" style="left:${r2((tall ? W * 0.16 : c) - n(13))}px;top:${r2((tall ? c : H * 0.66) - n(13))}px"></i>`;
      return `${stem}${node}<div class="${s}-card" id="${s}-k${i}" style="${pos};opacity:${i === focus ? 0.5 : i < focus ? 0.62 : 0.4}"><p class="${s}-yr">${esc(it.year)}</p><h3 id="${s}-h${i}">${esc(it.title)}</h3>${it.sub ? `<p class="${s}-sb" id="${s}-s${i}">${esc(it.sub)}</p>` : ""}</div>`;
    }).join("");
    const span0 = (tall ? H : W) / 2 - sp, span1 = (tall ? H : W) / 2 + last * sp + sp;
    const rail = tall
      ? `<i id="${s}-rail" style="left:${r2(W * 0.16 - n(2))}px;top:${r2(span0)}px;width:${n(4)}px;height:${r2(span1 - span0)}px"></i><i id="${s}-fill" style="left:${r2(W * 0.16 - n(2))}px;top:${r2(span0)}px;width:${n(4)}px;height:${r2(H / 2 - span0 + from * sp)}px"></i>`
      : `<i id="${s}-rail" style="left:${r2(span0)}px;top:${r2(H * 0.66 - n(2))}px;width:${r2(span1 - span0)}px;height:${n(4)}px"></i><i id="${s}-fill" style="left:${r2(span0)}px;top:${r2(H * 0.66 - n(2))}px;width:${r2(W / 2 - span0 + from * sp)}px;height:${n(4)}px"></i>`;
    // big faint years far behind the rail move at under half the speed: depth
    const far = `<p class="${s}-far" style="${tall ? `left:${r2(W * 0.3)}px;top:${r2(H / 2 + focus * sp * 0.45 - n(560))}px` : `left:${r2(W / 2 + focus * sp * 0.45 - n(330))}px;top:${r2(H * 0.04)}px`}">${esc(items[focus].year)}</p>`;
    const fillTo = (tall ? H : W) / 2 - span0 + focus * sp;
    return k.build({
      css: `#${s}-trk, #${s}-farl { position: absolute; left: 0; top: 0; width: ${W}px; height: ${H}px; }
#${s}-rail { position: absolute; display: block; background: linear-gradient(${tall ? 90 : 180}deg, rgba(255,255,255,0.32), rgba(255,255,255,0.08)); border-radius: ${n(3)}px; }
#${s}-fill { position: absolute; display: block; background: ${ACC}; border-radius: ${n(3)}px; box-shadow: 0 0 ${n(3)}px #fff, 0 0 ${n(22)}px color-mix(in srgb, ${ACC} 70%, transparent); }
.${s}-stem { position: absolute; display: block; background: rgba(255,255,255,0.35); }
.${s}-node { position: absolute; display: block; width: ${n(26)}px; height: ${n(26)}px; box-sizing: border-box; border-radius: 50%; border: ${Math.max(2, n(3))}px solid rgba(255,255,255,0.5); background: var(--color-bg, #06070b); }
.${s}-node.on { border-color: ${ACC}; }
.${s}-card { position: absolute; box-sizing: border-box; padding: ${px(30)} ${px(36)}; border-radius: ${px(16)}; background: linear-gradient(160deg, rgba(255,255,255,0.11), rgba(255,255,255,0.03)); border: 1px solid rgba(255,255,255,0.16); box-shadow: inset 0 1px 0 rgba(255,255,255,0.28), 0 ${px(30)} ${px(60)} rgba(0,0,0,0.45); }
.${s}-yr { font-family: ${SERIF}; font-size: ${px(tall ? 88 : 96)}; line-height: 1; color: ${ACC}; }
.${s}-card h3 { font-size: ${px(tall ? 46 : 44)}; font-weight: 700; line-height: 1.15; margin: ${px(12)} 0 0; }
.${s}-sb { font-size: ${px(30)}; color: ${DIM}; margin-top: ${px(8)}; }
.${s}-far { position: absolute; font-family: ${SERIF}; font-size: ${px(tall ? 300 : 360)}; line-height: 1; color: #fff; opacity: 0.06; white-space: nowrap; }`,
      body: `<div id="${s}-farl">${far}</div><div id="${s}-trk">${rail}${cards}</div>`,
      script: [
        `tl.fromTo("#${s}-trk", { ${ax}: ${r2(startShift)} }, { ${ax}: ${r2(endShift)}, duration: ${travel}, ease: "power2.inOut" }, 0.25);`,
        `tl.fromTo("#${s}-farl", { ${ax}: ${r2(startShift * 0.45)} }, { ${ax}: ${r2(endShift * 0.45)}, duration: ${travel}, ease: "power2.inOut" }, 0.25);`,
        `tl.to("#${s}-fill", { ${tall ? "height" : "width"}: ${r2(fillTo)}, duration: ${travel}, ease: "power2.inOut" }, 0.25);`,
        `tl.to("#${s}-k${focus}", { opacity: 1, borderColor: "color-mix(in srgb, ${ACC} 70%, transparent)", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.4), 0 0 ${n(50)}px color-mix(in srgb, ${ACC} 22%, transparent), 0 ${n(30)}px ${n(60)}px rgba(0,0,0,0.45)", duration: 0.45, ease: "power2.out" }, ${r2(arrive - 0.2)});`,
        k.rise(`#${s}-h${focus}`, arrive - 0.1, 0.45),
        items[focus].sub ? k.rise(`#${s}-s${focus}`, arrive + 0.25, 0.45) : "",
        `tl.fromTo("#${s}-n${focus}", { scale: 1 }, { scale: 1.35, duration: 0.3, ease: "back.out(2)" }, ${r2(arrive - 0.15)});`,
        ...items.map((_, i) => (i === focus ? "" : `tl.to("#${s}-k${i}", { opacity: ${i < focus ? 0.5 : 0.32}, duration: 0.4 }, ${r2(arrive)});`)),
      ].filter(Boolean),
    });
  },
};

// ---- doc-crowd: a statistic shown as people ---------------------------------------------------------------

/** Which figures light up: spread over the grid (a rate, not a group), always exactly `count` of them. */
export function crowdLit(count: number, total: number, seed: string): number[] {
  const rnd = seeded(seed), out = new Set<number>(), gap = total / count;
  for (let i = 0; i < count; i++) {
    let at = clamp(Math.floor((i + 0.5) * gap + (rnd() - 0.5) * gap * 0.8), 0, total - 1);
    while (out.has(at)) at = (at + 1) % total;
    out.add(at);
  }
  return [...out];
}

const PERSON = `<circle cx="30" cy="17" r="13"/><path d="M8 100 V60 Q8 36 30 36 Q52 36 52 60 V100 Z"/>`;
const docCrowd = {
  id: "doc-crowd", title: "Documentary: statistic as people",
  description: "A crowd of small figures (2 to 100) where some light up one after another while a big number counts, e.g. 1 in 5, or 46 of 100. Exactly `count` light up, scattered so it reads as a rate.",
  props: z.object({
    count: z.number().int().min(1).max(100).default(1), total: z.number().int().min(2).max(100).default(5),
    big: z.string().max(16).default("").describe("the big text, e.g. '1 in 5' or '46%' (default: count in total)"),
    label: z.string().max(70).default("people"), source: z.string().max(60).default(""),
  }).refine((p) => p.count < p.total, "count must be less than total"),
  render(p: any, ctx: Ctx) {
    const k = cineKit(ctx), { s, px, n, W, H, tall } = k;
    const total = p.total, count = p.count, rnd = seeded(`${s}-crowd`);
    const cols = total <= 10 ? (tall ? Math.min(total, 5) : total) : total <= 30 ? (tall ? 6 : 10) : 10, rows = Math.ceil(total / cols);
    const area = tall ? { x: W * 0.08, y: H * 0.42, w: W * 0.84, h: H * 0.4 } : { x: W * 0.42, y: H * 0.12, w: W * 0.52, h: H * 0.76 };
    const cell = Math.min(area.w / cols, area.h / rows / 1.15), ih = cell * (total <= 10 ? 1.3 : 1.04), iw = ih * 0.6;
    const gx = area.x + (area.w - cols * cell) / 2, gy = area.y + (area.h - rows * cell * 1.15) / 2;
    const lit = crowdLit(count, total, s), order = [...lit].sort((a, b) => a - b);
    const ix = (i: number) => ({ x: r2(gx + (i % cols) * cell + (cell - iw) / 2), y: r2(gy + Math.floor(i / cols) * cell * 1.15) });
    const figs = Array.from({ length: total }, (_, i) => {
      const { x, y } = ix(i), z = 0.9 + rnd() * 0.12, dy = r2((rnd() - 0.5) * cell * 0.06);
      return `<svg class="${s}-f" viewBox="0 0 60 100" style="left:${x}px;top:${r2(y + dy + ih * (1 - z))}px;width:${r2(iw * z)}px;height:${r2(ih * z)}px">${PERSON}</svg>`;
    }).join("");
    const lights = order.map((i, j) => { const { x, y } = ix(i); return `<svg class="${s}-l" id="${s}-l${j}" viewBox="0 0 60 100" style="left:${x}px;top:${y}px;width:${r2(iw * 0.96)}px;height:${r2(ih * 0.96)}px;opacity:0">${PERSON}</svg>`; }).join("");
    const big = p.big || (total === 100 ? `${count}%` : `${count} in ${total}`);
    const span = Math.min(1.6, k.d * 0.35), stagger = r2(span / count), t0 = k.t(0.9);
    const shown = big.replace(/\d[\d,.]*/, "0");
    return k.build({
      css: `.${s}-f, .${s}-l { position: absolute; display: block; overflow: visible; }
.${s}-f { fill: rgba(255,255,255,0.2); }
.${s}-l { fill: ${ACC}; filter: drop-shadow(0 0 ${n(3)}px #fff) drop-shadow(0 0 ${n(16)}px color-mix(in srgb, ${ACC} 80%, transparent)); }
#${s}-txt { position: absolute; ${tall ? "left: 8%; right: 8%; top: 13%; text-align: center;" : "left: 6%; width: 33%; top: 50%; margin-top: " + px(-200) + ";"} }
#${s}-big { font-size: ${px(tall ? 160 : 170)}; font-weight: 800; line-height: 1; letter-spacing: -0.02em; color: ${ACC}; font-variant-numeric: tabular-nums; white-space: nowrap; text-shadow: 0 0 ${px(40)} color-mix(in srgb, ${ACC} 30%, transparent); }
#${s}-lab { font-family: ${SERIF}; font-size: ${px(tall ? 50 : 52)}; line-height: 1.15; margin-top: ${px(18)}; }
#${s}-src { font-family: ${MONO}; font-size: ${px(28)}; color: ${DIM}; margin-top: ${px(22)}; letter-spacing: 0.06em; }`,
      body: `<div id="${s}-crowd">${figs}${lights}</div><div id="${s}-txt"><p id="${s}-big">${esc(shown)}</p><p id="${s}-lab">${esc(p.label)}</p>${p.source ? `<p id="${s}-src">${esc(p.source)}</p>` : ""}</div>`,
      script: [
        `tl.fromTo("#${s}-crowd", { opacity: 0 }, { opacity: 1, duration: 0.6 }, 0.1);`,
        k.rise(`#${s}-big`, 0.3), k.rise(`#${s}-lab`, 0.55), p.source ? k.rise(`#${s}-src`, 0.8) : "",
        // each lit figure flickers on, then holds
        ...order.flatMap((_, j) => { const a = r2(t0 + j * stagger); return [`tl.fromTo("#${s}-l${j}", { opacity: 0 }, { opacity: 1, duration: 0.04 }, ${a});`, `tl.to("#${s}-l${j}", { opacity: 0.3, duration: 0.04 }, ${r2(a + 0.06)});`, `tl.to("#${s}-l${j}", { opacity: 1, duration: 0.05 }, ${r2(a + 0.12)});`]; }),
        `{ const c = { v: 0 }, el = document.getElementById("${s}-big"); tl.to(c, { v: ${count}, duration: ${r2(Math.max(0.1, (count - 1) * stagger + 0.12))}, ease: "none", onUpdate: function () { el.textContent = c.v >= ${count - 0.001} ? ${JSON.stringify(big)} : ${JSON.stringify(big)}.replace(/\\d[\\d,.]*/, String(Math.round(c.v))); } }, ${t0}); }`,
      ].filter(Boolean),
    });
  },
};

// ---- doc-versus: A against B ------------------------------------------------------------------------------

const Side = z.object({ name: z.string().max(24), note: z.string().max(40).default("") });
const docVersus = {
  id: "doc-versus", title: "Documentary: versus comparison",
  description: "Two sides mirrored about a line of light (cool left, warm right, otherwise lit the same), names on top, then up to three stat rows whose bars grow out from the centre in proportion to the values; the better value brightens.",
  props: z.object({
    title: z.string().max(60).default(""),
    a: Side.default({ name: "Score 760", note: "" }), b: Side.default({ name: "Score 620", note: "" }),
    rows: z.array(z.object({
      label: z.string().max(28), a: z.number(), b: z.number(), prefix: z.string().max(3).default(""), suffix: z.string().max(8).default(""),
      decimals: z.number().int().min(0).max(2).default(0), better: z.enum(["high", "low", "none"]).default("high"),
    })).min(1).max(3).default([{ label: "Interest rate", a: 6.5, b: 8.1, suffix: "%", decimals: 1, better: "low", prefix: "" }]),
  }),
  render(p: any, ctx: Ctx) {
    const k = cineKit(ctx), { s, px, n, W, H, tall } = k;
    const cx = W / 2, max = (tall ? W * 0.36 : W * 0.3), top = H * (tall ? 0.42 : 0.4), rh = n(tall ? 270 : 190);
    const rows = p.rows.map((r: any, i: number) => {
      const m = Math.max(Math.abs(r.a), Math.abs(r.b)) || 1, wa = r2((Math.abs(r.a) / m) * max), wb = r2((Math.abs(r.b) / m) * max);
      const win = r.better === "none" || r.a === r.b ? "" : (r.better === "high") === r.a > r.b ? "a" : "b";
      const y = r2(top + i * rh);
      const v = (x: number) => `${esc(r.prefix)}${fmtNum(x, r.decimals)}${esc(r.suffix)}`;
      return { win, wa, wb, html: `${r.label ? `<p class="${s}-rl" id="${s}-rl${i}" style="top:${y}px"><span>${esc(r.label)}</span></p>` : ""}
<p class="${s}-va" id="${s}-va${i}" style="right:${r2(W - cx + n(34))}px;top:${r2(y + n(44))}px;${win === "b" ? "opacity:0.55" : ""}">${v(r.a)}</p><p class="${s}-vb" id="${s}-vb${i}" style="left:${r2(cx + n(34))}px;top:${r2(y + n(44))}px;${win === "a" ? "opacity:0.55" : ""}">${v(r.b)}</p>
<i class="${s}-ba" id="${s}-ba${i}" style="right:${r2(W - cx + n(22))}px;top:${r2(y + n(140))}px;width:0;${win === "b" ? "opacity:0.45" : ""}"></i><i class="${s}-bb" id="${s}-bb${i}" style="left:${r2(cx + n(22))}px;top:${r2(y + n(140))}px;width:0;${win === "a" ? "opacity:0.45" : ""}"></i>`, r };
    });
    const t0 = k.t(1);
    const step = r2(Math.min(0.5, Math.max(0.2, (k.d - 2.2) / Math.max(1, rows.length))));
    const name = (side: "a" | "b", x: any) => `<div class="${s}-nm" id="${s}-${side}" style="${side === "a" ? `right:${r2(W - cx + n(50))}px;text-align:right` : `left:${r2(cx + n(50))}px`}"><h2>${esc(x.name)}</h2>${x.note ? `<p>${esc(x.note)}</p>` : ""}</div>`;
    return k.build({
      css: `#${s}-glA, #${s}-glB { position: absolute; top: 0; bottom: 0; width: 50%; }
#${s}-glA { left: 0; background: radial-gradient(ellipse 70% 55% at 62% 38%, color-mix(in srgb, ${COOL} 24%, transparent), transparent 72%); }
#${s}-glB { right: 0; background: radial-gradient(ellipse 70% 55% at 38% 38%, color-mix(in srgb, ${ACC} 24%, transparent), transparent 72%); }
#${s}-ln { position: absolute; left: ${r2(cx - 1)}px; top: 7%; bottom: 7%; width: ${Math.max(2, n(2))}px; background: #fff; box-shadow: 0 0 ${n(4)}px #fff, 0 0 ${n(24)}px rgba(255,255,255,0.45); transform-origin: 50% 0; }
#${s}-tt { position: absolute; left: 8%; right: 8%; top: ${tall ? 11 : 6}%; text-align: center; font-family: ${MONO}; font-size: ${px(30)}; letter-spacing: 0.2em; color: ${DIM}; }
.${s}-nm { position: absolute; top: ${tall ? 17 : 15}%; width: ${r2(W / 2 - n(80))}px; }
.${s}-nm h2 { font-size: ${px(tall ? 62 : 88)}; font-weight: 800; line-height: 1.05; letter-spacing: -0.01em; }
#${s}-a h2 { color: color-mix(in srgb, ${COOL} 55%, #fff); } #${s}-b h2 { color: color-mix(in srgb, ${ACC} 60%, #fff); }
.${s}-nm p { font-size: ${px(30)}; color: ${DIM}; margin-top: ${px(8)}; }
.${s}-rl { position: absolute; left: calc(50% - ${px(280)}); width: ${px(560)}; text-align: center; font-size: ${px(30)}; letter-spacing: 0.16em; text-transform: uppercase; color: ${DIM}; }
.${s}-rl span, #${s}-tt span { background: var(--color-bg, #06070b); padding: ${px(4)} ${px(16)}; border-radius: ${px(6)}; }
.${s}-va, .${s}-vb { position: absolute; font-size: ${px(tall ? 64 : 76)}; font-weight: 800; font-variant-numeric: tabular-nums; white-space: nowrap; }
.${s}-ba, .${s}-bb { position: absolute; display: block; height: ${n(14)}px; border-radius: ${n(7)}px; }
.${s}-ba { background: linear-gradient(270deg, color-mix(in srgb, ${COOL} 70%, #fff), ${COOL}); box-shadow: 0 0 ${n(18)}px color-mix(in srgb, ${COOL} 45%, transparent); }
.${s}-bb { background: linear-gradient(90deg, color-mix(in srgb, ${ACC} 70%, #fff), ${ACC}); box-shadow: 0 0 ${n(18)}px color-mix(in srgb, ${ACC} 45%, transparent); }`,
      body: `<div id="${s}-glA"></div><div id="${s}-glB"></div><i id="${s}-ln"></i>${p.title ? `<p id="${s}-tt"><span>${esc(p.title)}</span></p>` : ""}${name("a", p.a)}${name("b", p.b)}${rows.map((r: any) => r.html).join("")}`,
      script: [
        `tl.fromTo("#${s}-ln", { scaleY: 0 }, { scaleY: 1, duration: 0.55, ease: "power2.inOut" }, 0.05);`,
        `tl.fromTo(["#${s}-glA", "#${s}-glB"], { opacity: 0 }, { opacity: 1, duration: 0.8 }, 0.3);`,
        p.title ? k.rise(`#${s}-tt`, 0.2) : "",
        k.pop(`#${s}-a`, 0.5, 0.9), k.pop(`#${s}-b`, 0.5, 0.9),
        ...rows.flatMap((x: any, i: number) => {
          const at = r2(t0 + i * step), r = x.r;
          const count = (side: "a" | "b") => `{ const c = { v: 0 }, el = document.getElementById("${s}-v${side}${i}"); tl.to(c, { v: ${r[side]}, duration: 0.7, ease: "power2.out", onUpdate: function () { el.textContent = ${JSON.stringify(r.prefix)} + c.v.toLocaleString("en-US", { minimumFractionDigits: ${r.decimals}, maximumFractionDigits: ${r.decimals} }) + ${JSON.stringify(r.suffix)}; } }, ${at}); }`;
          return [r.label ? k.rise(`#${s}-rl${i}`, at - 0.1, 0.35) : "", `tl.fromTo(["#${s}-va${i}", "#${s}-vb${i}"], { opacity: 0 }, { opacity: (j) => j === 0 ? ${x.win === "b" ? 0.55 : 1} : ${x.win === "a" ? 0.55 : 1}, duration: 0.3 }, ${at});`,
            count("a"), count("b"),
            `tl.to("#${s}-ba${i}", { width: ${x.wa}, duration: 0.7, ease: "power3.out" }, ${at});`, `tl.to("#${s}-bb${i}", { width: ${x.wb}, duration: 0.7, ease: "power3.out" }, ${at});`,
            x.win ? `tl.fromTo("#${s}-v${x.win}${i}", { textShadow: "0 0 0px rgba(255,255,255,0)" }, { textShadow: "0 0 ${n(26)}px rgba(255,255,255,0.55)", duration: 0.3, immediateRender: false }, ${r2(at + 0.75)});` : ""];
        }),
      ].filter(Boolean),
    });
  },
};

// ---- doc-headline: an original front page -----------------------------------------------------------------

const FILLER = "The council met on Tuesday evening to hear the treasurer read the accounts for the year. Members asked about the cost of the new road and the price of coal for the schools. A vote on the matter was put off until next month. In other business, the library will open two evenings a week from the first of the month, and the market hall roof is to be repaired before winter. Readers are reminded that letters to the editor must carry a name and address. ";

const docHeadline = {
  id: "doc-headline", title: "Documentary: newspaper headline",
  description: "An original, generic front page (invented masthead, never a real paper) dropping onto a stack on a lamp-lit counter; the camera pushes in to the headline and a red grease-pencil ring draws round a key phrase. Marked as a recreation.",
  props: z.object({
    masthead: z.string().min(1).max(32).default("THE MERIDIAN DISPATCH"), date: z.string().max(40).default(""), price: z.string().max(12).default(""),
    headline: z.string().min(1).max(90).default("A NEW NUMBER DECIDES WHO GETS CREDIT"), sub: z.string().max(120).default(""),
    circle: z.string().max(40).default("").describe("a phrase of the headline to ring in red"), assetId: z.string().default(""),
    note: z.string().max(40).default("RECREATED FRONT PAGE"),
  }),
  render(p: any, ctx: Ctx) {
    const k = cineKit(ctx, { bg: "#120d09", push: 0.02, dust: 30 }), { s, px, n, W, H, tall } = k;
    const pw = n(tall ? 980 : 1240), pad = n(tall ? 44 : 56), inner = pw - 2 * pad, left = r2((W - pw) / 2), top = r2(H * (tall ? 0.2 : 0.1));
    const mast = Math.round(Math.min(tall ? 84 : 96, inner / (p.masthead.length * 0.7)) / k.u);
    let hs = tall ? 104 : 120;
    while (hs > 52 && Math.ceil(p.headline.length / (inner / (hs * k.u * 0.56))) > 3) hs -= 4;
    const hl = esc(p.headline), at = p.circle ? p.headline.toLowerCase().indexOf(p.circle.toLowerCase()) : -1;
    const head = at < 0 ? hl : `${esc(p.headline.slice(0, at))}<span id="${s}-cw">${esc(p.headline.slice(at, at + p.circle.length))}<svg id="${s}-rs"><ellipse id="${s}-ring" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1"/></svg></span>${esc(p.headline.slice(at + p.circle.length))}`;
    const src = p.assetId ? esc(ctx.assetSrc(p.assetId)) : "";
    const body = `${src ? `<div id="${s}-ph"><img src="${src}" alt=""><i></i></div>` : ""}<p class="${s}-tx">${FILLER.repeat(4)}</p>`;
    const originX = r2(W / 2), originY = r2(top + pad + n(mast * 1.5) + n(hs * 1.2));
    return k.build({
      css: `#${s}-desk { position: absolute; inset: 0; background: radial-gradient(ellipse 60% 55% at ${k.dir < 0 ? 30 : 70}% 18%, rgba(255,196,120,0.22), transparent 70%), repeating-linear-gradient(${tall ? 92 : 2}deg, rgba(255,255,255,0.018) 0 ${n(3)}px, transparent ${n(3)}px ${n(17)}px), linear-gradient(180deg, #2a1d12, #120c07); }
#${s}-push { position: absolute; inset: 0; }
.${s}-sh { position: absolute; left: ${left}px; top: ${top}px; width: ${pw}px; height: ${n(1700)}px; background: #cfc9bb; box-shadow: 0 ${n(12)}px ${n(30)}px rgba(0,0,0,0.5); }
#${s}-pg { position: absolute; left: ${left}px; top: ${top}px; width: ${pw}px; height: ${n(1700)}px; box-sizing: border-box; padding: ${pad}px; color: #1c1a17;
  background: linear-gradient(${k.dir < 0 ? 120 : 240}deg, rgba(255,250,235,0.35), transparent 45%, rgba(40,30,10,0.12)), linear-gradient(180deg, transparent 47.6%, rgba(0,0,0,0.13) 48%, rgba(255,255,255,0.22) 48.3%, transparent 49%), #dcd6c8;
  box-shadow: 0 ${n(30)}px ${n(70)}px rgba(0,0,0,0.6), inset 0 0 ${n(60)}px rgba(90,70,40,0.18); }
#${s}-mh { font-family: ${SERIF}; font-weight: 800; font-size: ${px(mast)}; text-align: center; line-height: 1; letter-spacing: 0.02em; white-space: nowrap; text-shadow: 0 0 1px rgba(0,0,0,0.45); }
#${s}-dl { display: flex; justify-content: space-between; font-family: ${SERIF}; font-size: ${px(28)}; border-top: ${n(3)}px solid #1c1a17; border-bottom: 1px solid #1c1a17; padding: ${px(6)} 0; margin: ${px(16)} 0 ${px(22)}; letter-spacing: 0.08em; }
#${s}-hd { font-family: ${SERIF}; font-weight: 800; font-size: ${px(hs)}; line-height: 0.98; text-align: center; letter-spacing: -0.01em; text-transform: uppercase; text-shadow: 0 0 1px rgba(0,0,0,0.5); }
#${s}-cw { position: relative; white-space: nowrap; }
#${s}-cw svg { position: absolute; left: -7%; top: -16%; width: 114%; height: 132%; overflow: visible; }
#${s}-ring { fill: none; stroke: #c8261b; stroke-width: ${Math.max(3, n(7))}px; stroke-linecap: round; opacity: 0.88; }
#${s}-sb { font-family: ${SERIF}; font-style: italic; font-size: ${px(tall ? 40 : 42)}; text-align: center; margin: ${px(18)} 0 ${px(24)}; padding-bottom: ${px(18)}; border-bottom: 1px solid #1c1a17; }
#${s}-cols { column-count: 3; column-gap: ${px(28)}; column-rule: 1px solid rgba(0,0,0,0.25); }
#${s}-ph { position: relative; break-inside: avoid; margin-bottom: ${px(14)}; height: ${px(tall ? 300 : 360)}; overflow: hidden; column-span: all; }
#${s}-ph img { width: 100%; height: 100%; object-fit: cover; filter: grayscale(1) contrast(1.15) brightness(1.05); mix-blend-mode: multiply; }
#${s}-ph i { position: absolute; inset: 0; background: radial-gradient(circle, rgba(220,214,200,0.55) ${n(1.1)}px, transparent ${n(1.6)}px); background-size: ${n(5)}px ${n(5)}px; }
.${s}-tx { font-family: ${SERIF}; font-size: ${px(19)}; line-height: 1.35; text-align: justify; color: #34302a; margin: 0; }
#${s}-note { position: absolute; ${tall ? "left: 8%; top: 9%" : `left: 2.5%; bottom: 5%; width: ${r2((W - pw) / 2 - W * 0.04)}px`}; line-height: 1.4; font-family: ${MONO}; font-size: ${px(28)}; letter-spacing: 0.14em; color: rgba(255,236,210,0.7); }`,
      body: `<div id="${s}-desk"></div><div id="${s}-push"><div class="${s}-sh" style="transform:rotate(2.2deg) translate(${n(18)}px, ${n(10)}px)"></div><div class="${s}-sh" style="transform:rotate(-1.4deg) translate(${n(-10)}px, ${n(6)}px)"></div>
<div id="${s}-pg"><p id="${s}-mh">${esc(p.masthead)}</p><div id="${s}-dl"><span>${esc(p.date)}</span><span>${esc(p.price)}</span></div><h2 id="${s}-hd">${head}</h2>${p.sub ? `<p id="${s}-sb">${esc(p.sub)}</p>` : `<div style="height:${px(24)}"></div>`}<div id="${s}-cols">${body}</div></div></div>
${p.note ? `<p id="${s}-note">${esc(p.note)}</p>` : ""}`,
      script: [
        `tl.fromTo("#${s}-pg", { y: ${-n(170)}, rotation: -2.6, opacity: 0 }, { y: 0, rotation: -0.5, opacity: 1, duration: 0.75, ease: "back.out(1.3)" }, 0.05);`,
        `tl.fromTo("#${s}-push", { scale: 1, y: 0 }, { scale: ${tall ? 1.14 : 1.2}, y: ${n(tall ? 40 : 60)}, duration: ${r2(k.d * 0.9)}, ease: "sine.inOut", transformOrigin: "${originX}px ${originY}px" }, 0.2);`,
        `tl.fromTo("#${s}-hd", { filter: "blur(3px)" }, { filter: "blur(0px)", duration: 0.9, ease: "power1.out" }, 0.5);`,
        `tl.fromTo("#${s}-mh", { filter: "blur(0px)" }, { filter: "blur(1.5px)", duration: 0.9, ease: "power1.out" }, 0.5);`,
        at >= 0 ? `{ const w = document.getElementById("${s}-cw"), sv = document.getElementById("${s}-rs"), e = document.getElementById("${s}-ring"), W = w.offsetWidth * 1.14, H = w.offsetHeight * 1.32; sv.setAttribute("viewBox", "0 0 " + W + " " + H); e.setAttribute("cx", W / 2); e.setAttribute("cy", H * 0.52); e.setAttribute("rx", W * 0.48); e.setAttribute("ry", H * 0.44); e.setAttribute("transform", "rotate(-2 " + W / 2 + " " + H / 2 + ")"); }` : "",
        at >= 0 ? `tl.to("#${s}-ring", { strokeDashoffset: 0, duration: 0.7, ease: "power2.inOut" }, ${r2(clamp(k.d - 1.4, 1.1, k.d * 0.7))});` : "",
        p.note ? k.rise(`#${s}-note`, 0.6) : "",
      ].filter(Boolean),
    });
  },
};

// ---- doc-photo: an archive photo given depth --------------------------------------------------------------

const docPhoto = {
  id: "doc-photo", title: "Documentary: archive photo with depth",
  description: "A still photograph brought to life: three soft-masked copies (background, subject, foreground) drift at different rates so the picture gains depth without changing what it shows, focus settles in the first second, dust drifts in front. Optional caption (bold line over a lighter line); print: true shows it as a bordered print in dark space.",
  props: z.object({
    assetId: z.string().default(""), caption: z.string().max(70).default(""), sub: z.string().max(90).default(""), tag: z.string().max(48).default(""),
    focusX: z.number().min(0).max(1).default(0.5), focusY: z.number().min(0).max(1).default(0.42),
    print: z.boolean().default(false), grade: z.enum(["natural", "mono", "warm"]).default("natural"),
  }),
  render(p: any, ctx: Ctx) {
    const k = cineKit(ctx, { bg: "#0a0908", push: 0.015, dust: 22, haze: p.print }), { s, px, n, W, H, tall } = k;
    const src = p.assetId ? esc(ctx.assetSrc(p.assetId)) : "";
    const fx = r2(p.focusX * 100), fy = r2(p.focusY * 100), dx = n(26) * k.dir;
    const grade = { natural: "contrast(1.05) saturate(0.92)", mono: "grayscale(1) contrast(1.1)", warm: "sepia(0.28) saturate(0.85) contrast(1.05)" }[p.grade as "natural"];
    const box = !p.print ? { x: 0, y: 0, w: 1, h: 1 } : tall ? { x: 0.08, y: 0.13, w: 0.84, h: 0.46 } : { x: 0.07, y: 0.12, w: 0.55, h: 0.76 };
    const plane = (i: number, mask: string) => `<div class="${s}-pl" id="${s}-p${i}"${mask ? ` style="-webkit-mask-image:${mask};mask-image:${mask}"` : ""}>${src ? `<img src="${src}" alt="">` : ""}</div>`;
    const capPos = !p.print ? (tall ? "left: 7%; right: 7%; bottom: 22%;" : "left: 6%; right: 30%; bottom: 9%;") : tall ? "left: 8%; right: 8%; top: 64%;" : "left: 67%; right: 5%; top: 50%; transform: translateY(-50%);";
    const capHtml = p.caption || p.sub ? `<div id="${s}-cap">${p.caption ? `<h2 id="${s}-c1">${esc(p.caption)}</h2>` : ""}${p.sub ? `<p id="${s}-c2">${esc(p.sub)}</p>` : ""}</div>` : "";
    return k.build({
      css: `#${s}-glow { position: absolute; inset: 0; background: radial-gradient(ellipse 50% 50% at ${r2((box.x + box.w / 2) * 100)}% ${r2((box.y + box.h / 2) * 100)}%, rgba(255,214,160,0.16), transparent 72%); }
#${s}-pr { position: absolute; left: ${r2(box.x * 100)}%; top: ${r2(box.y * 100)}%; width: ${r2(box.w * 100)}%; height: ${r2(box.h * 100)}%; box-sizing: border-box; ${p.print ? `padding: ${px(18)}; background: #f3efe6; box-shadow: 0 ${px(30)} ${px(80)} rgba(0,0,0,0.7), 0 0 0 1px rgba(255,255,255,0.15);` : ""} }
#${s}-ph { position: absolute; inset: ${p.print ? px(18) : "0"}; overflow: hidden; }
.${s}-pl { position: absolute; left: -5%; top: -5%; width: 110%; height: 110%; }
.${s}-pl img { width: 100%; height: 100%; object-fit: cover; object-position: ${fx}% ${fy}%; filter: ${grade}; display: block; }
#${s}-lt { position: absolute; inset: 0; background: radial-gradient(ellipse 70% 60% at ${k.dir < 0 ? 28 : 72}% 20%, rgba(255,226,180,0.22), transparent 70%); mix-blend-mode: soft-light; }
#${s}-sh { position: absolute; inset: 0; background: ${p.print ? "none" : tall ? "linear-gradient(0deg, rgba(0,0,0,0.78) 0%, rgba(0,0,0,0.45) 36%, transparent 58%)" : "linear-gradient(0deg, rgba(0,0,0,0.75) 0%, rgba(0,0,0,0.3) 32%, transparent 52%)"}; }
#${s}-cap { position: absolute; ${capPos} }
#${s}-c1 { font-size: ${px(tall ? 60 : 64)}; font-weight: 800; line-height: 1.08; letter-spacing: -0.01em; color: #fff; text-shadow: 0 ${px(2)} ${px(22)} rgba(0,0,0,0.75); overflow-wrap: break-word; }
#${s}-c2 { font-size: ${px(34)}; line-height: 1.3; color: rgba(255,255,255,0.78); margin-top: ${px(12)}; text-shadow: 0 ${px(2)} ${px(16)} rgba(0,0,0,0.8); }
#${s}-tag { position: absolute; left: ${tall ? 7 : 4.5}%; top: ${tall ? 12 : 6}%; font-family: ${MONO}; font-size: ${px(28)}; letter-spacing: 0.1em; color: rgba(255,255,255,0.82); text-shadow: 0 0 ${px(10)} #000; }`,
      body: `${p.print ? `<div id="${s}-glow"></div>` : ""}<div id="${s}-pr"><div id="${s}-ph">${plane(0, "")}${plane(1, `radial-gradient(ellipse 34% 40% at ${fx}% ${fy}%, #000 45%, transparent 100%)`)}${plane(2, "linear-gradient(0deg, #000 0%, #000 14%, transparent 34%)")}<div id="${s}-lt"></div><div id="${s}-sh"></div></div></div>${capHtml}${p.tag ? `<p id="${s}-tag">${esc(p.tag)}</p>` : ""}`,
      script: [
        `tl.fromTo("#${s}-ph", { filter: "blur(4px)" }, { filter: "blur(0px)", duration: 0.9, ease: "power2.out" }, 0);`,
        // layers start exactly on top of each other (the photo as it is), then separate a little
        `tl.fromTo("#${s}-p0", { x: 0, scale: 1 }, { x: ${r2(-dx * 0.35)}, scale: 1.03, duration: ${k.d}, ease: "sine.inOut", transformOrigin: "${fx}% ${fy}%" }, 0);`,
        `tl.fromTo("#${s}-p1", { x: 0, scale: 1 }, { x: ${r2(-dx * 0.85)}, scale: 1.07, duration: ${k.d}, ease: "sine.inOut", transformOrigin: "${fx}% ${fy}%" }, 0);`,
        `tl.fromTo("#${s}-p2", { x: 0, y: 0, scale: 1 }, { x: ${r2(-dx * 1.4)}, y: ${n(-5)}, scale: 1.1, duration: ${k.d}, ease: "sine.inOut", transformOrigin: "${fx}% ${fy}%" }, 0);`,
        `tl.fromTo("#${s}-lt", { opacity: 0.6 }, { opacity: 1, duration: ${r2(k.d / 2)}, ease: "sine.inOut" }, 0);`,
        p.caption ? k.rise(`#${s}-c1`, k.t(0.45)) : "", p.sub ? k.rise(`#${s}-c2`, k.t(0.8)) : "",
        p.tag ? `tl.fromTo("#${s}-tag", { opacity: 0 }, { opacity: 1, duration: 0.3 }, 0.15);` : "",
      ].filter(Boolean),
    });
  },
};

// ---- doc-object: a hero object with callouts --------------------------------------------------------------

const docObject = {
  id: "doc-object", title: "Documentary: labelled hero object",
  description: "One hero object (a photo of it) lit in dark haze, with thin white leader lines from points on it (x, y as shares of the picture) to labels in clear space: a bold line over a lighter line, one after another. A chapter title sits low: numeral, name, one narration line; an optional footer.",
  props: z.object({
    assetId: z.string().default(""), numeral: z.string().max(6).default(""), name: z.string().max(40).default(""), line: z.string().max(120).default(""), footer: z.string().max(60).default(""),
    labels: z.array(z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), title: z.string().max(32), sub: z.string().max(48).default("") })).max(4).default([]),
  }),
  render(p: any, ctx: Ctx) {
    const k = cineKit(ctx, { push: 0.035 }), { s, px, n, W, H, tall } = k;
    const box = tall ? { x: W * 0.08, y: H * 0.1, w: W * 0.84, h: H * 0.38 } : { x: W * 0.28, y: H * 0.07, w: W * 0.44, h: H * 0.66 };
    const src = p.assetId ? esc(ctx.assetSrc(p.assetId)) : "";
    const labs = (p.labels as { x: number; y: number; title: string; sub: string }[]).map((l, i) => ({ ...l, i, px: box.x + l.x * box.w, py: box.y + l.y * box.h, left: tall ? i % 2 === 0 : l.x < 0.5 }));
    // label rows: wide frames stack each side's labels by height; tall frames put them in two columns under the picture
    const gap = n(tall ? 150 : 128), lines: string[] = [], html: string[] = [];
    for (const side of [true, false]) {
      const col = labs.filter((l) => l.left === side).sort((a, b) => a.py - b.py);
      let prev = -Infinity;
      col.forEach((l, j) => {
        const ly = tall ? box.y + box.h + n(90) + j * gap : Math.max(l.py, prev + gap, H * 0.1);
        const y = r2(tall ? ly : Math.min(ly, H * 0.72 - (col.length - 1 - j) * gap)); prev = y;
        const edge = tall ? (side ? W * 0.07 : W * 0.93) : side ? box.x - n(36) : box.x + box.w + n(36);
        const elbow = tall ? `M${r2(l.px)} ${r2(l.py)} V${r2(y - n(16))} H${r2(side ? edge + n(300) : edge - n(300))}` : `M${r2(l.px)} ${r2(l.py)} L${r2(edge + (side ? n(40) : -n(40)))} ${y} H${r2(edge)}`;
        lines.push(`<g id="${s}-g${l.i}" opacity="0"><circle cx="${r2(l.px)}" cy="${r2(l.py)}" r="${n(6)}" fill="#fff"/><circle cx="${r2(l.px)}" cy="${r2(l.py)}" r="${n(15)}" fill="none" stroke="#fff" stroke-opacity="0.55" stroke-width="${Math.max(1, n(1.5))}"/><path id="${s}-ld${l.i}" d="${elbow}" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1" fill="none" stroke="#fff" stroke-width="${Math.max(1.2, n(1.8))}"/></g>`);
        const pos = tall ? `${side ? `left:${r2(edge)}px` : `right:${r2(W - edge)}px;text-align:right`};top:${r2(y)}px` : `${side ? `right:${r2(W - edge + n(14))}px;text-align:right` : `left:${r2(edge + n(14))}px`};top:${r2(y - n(36))}px`;
        html.push(`<div class="${s}-cl" id="${s}-c${l.i}" style="${pos}"><b>${esc(l.title)}</b>${l.sub ? `<span>${esc(l.sub)}</span>` : ""}</div>`);
      });
    }
    const step = r2(Math.min(0.6, Math.max(0.3, (k.d - 2) / Math.max(1, labs.length))));
    return k.build({
      css: `#${s}-obj { position: absolute; left: ${r2(box.x)}px; top: ${r2(box.y)}px; width: ${r2(box.w)}px; height: ${r2(box.h)}px; -webkit-mask-image: radial-gradient(ellipse 50% 50% at 50% 50%, #000 62%, transparent 100%); mask-image: radial-gradient(ellipse 50% 50% at 50% 50%, #000 62%, transparent 100%); }
#${s}-obj img { width: 100%; height: 100%; object-fit: cover; display: block; filter: contrast(1.08) saturate(0.9) brightness(0.92); }
#${s}-rim { position: absolute; inset: 0; background: linear-gradient(${k.dir < 0 ? 120 : 240}deg, rgba(255,236,205,0.2), transparent 40%, rgba(0,0,0,0.35)); }
#${s}-svg { position: absolute; left: 0; top: 0; width: ${W}px; height: ${H}px; overflow: visible; }
${calloutCss(s, px)}
#${s}-tb { position: absolute; left: ${tall ? 8 : 6}%; right: ${tall ? 8 : 40}%; ${tall ? "top: 76%" : "bottom: 7%"}; }
#${s}-num { font-family: ${SERIF}; font-size: ${px(40)}; color: ${ACC}; letter-spacing: 0.1em; }
#${s}-nm { font-family: ${SERIF}; font-weight: 400; font-size: ${px(tall ? 68 : 66)}; line-height: 1.05; margin: ${px(4)} 0 ${px(10)}; }
#${s}-ln { font-size: ${px(32)}; line-height: 1.32; color: ${DIM}; }
#${s}-ft { position: absolute; ${tall ? "left: 0; right: 0; top: 5%; text-align: center" : "right: 5%; bottom: 7%"}; font-family: ${MONO}; font-size: ${px(28)}; letter-spacing: 0.14em; color: ${DIM}; }`,
      body: `<div id="${s}-obj">${src ? `<img src="${src}" alt="">` : ""}<div id="${s}-rim"></div></div><svg id="${s}-svg" viewBox="0 0 ${W} ${H}">${lines.join("")}</svg>${html.join("")}
<div id="${s}-tb">${p.numeral ? `<p id="${s}-num">${esc(p.numeral)}</p>` : ""}${p.name ? `<h2 id="${s}-nm">${esc(p.name)}</h2>` : ""}${p.line ? `<p id="${s}-ln">${esc(p.line)}</p>` : ""}</div>${p.footer ? `<p id="${s}-ft">${esc(p.footer)}</p>` : ""}`,
      script: [
        `tl.fromTo("#${s}-obj", { opacity: 0, scale: 0.97 }, { opacity: 1, scale: 1, duration: 0.9, ease: "power2.out" }, 0);`,
        ...labs.flatMap((l, j) => { const a = r2(0.7 + j * step); return [`tl.to("#${s}-g${l.i}", { opacity: 1, duration: 0.12 }, ${a});`, `tl.to("#${s}-ld${l.i}", { strokeDashoffset: 0, duration: 0.45, ease: "power2.out" }, ${a});`, k.rise(`#${s}-c${l.i}`, a + 0.3, 0.4)]; }),
        p.numeral ? k.rise(`#${s}-num`, 0.3) : "", p.name ? k.rise(`#${s}-nm`, 0.45) : "", p.line ? k.rise(`#${s}-ln`, k.t(0.9)) : "",
        p.footer ? `tl.fromTo("#${s}-ft", { opacity: 0 }, { opacity: 1, duration: 0.4 }, 0.6);` : "",
      ].filter(Boolean),
    });
  },
};

// ---- doc-route: a route traced on a real map --------------------------------------------------------------

const docRoute = {
  id: "doc-route", title: "Documentary: route traced on a map",
  description: "A thin glowing route drawn across a real map image (a NASA/USGS plate, or a dark graticule when none) from stop to stop; the camera starts close on the first stop and widens to the whole route, pins drop as the line reaches them, labels (bold place, lighter line) stay level and readable. Stops are x, y shares of the map image.",
  props: z.object({
    assetId: z.string().default(""), title: z.string().max(60).default(""), credit: z.string().max(80).default(""),
    stops: z.array(z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), label: z.string().max(28), sub: z.string().max(32).default("") })).min(2).max(6)
      .default([{ x: 0.22, y: 0.42, label: "Start", sub: "" }, { x: 0.74, y: 0.6, label: "End", sub: "" }]),
  }),
  render(p: any, ctx: Ctx) {
    const k = cineKit(ctx, { bg: "#070a0d", push: 0, dust: 16 }), { s, px, n, W, H, tall } = k;
    const P = (p.stops as { x: number; y: number }[]).map((q) => [r2(q.x * W), r2(q.y * H)] as const);
    // gentle curves between stops, bowing to alternate sides
    let d = `M${P[0][0]} ${P[0][1]}`;
    const lens = [0];
    for (let i = 1; i < P.length; i++) {
      const [ax, ay] = P[i - 1], [bx, by] = P[i], len = Math.hypot(bx - ax, by - ay), bow = (i % 2 ? 1 : -1) * 0.14 * len;
      d += ` Q${r2((ax + bx) / 2 - ((by - ay) / (len || 1)) * bow)} ${r2((ay + by) / 2 + ((bx - ax) / (len || 1)) * bow)} ${bx} ${by}`;
      lens.push(lens[i - 1] + len * 1.03);
    }
    const share = lens.map((l) => l / lens.at(-1)!);
    const S0 = 1.6, tx0 = r2(clamp(W / 2 - S0 * P[0][0], W - S0 * W, 0)), ty0 = r2(clamp(H / 2 - S0 * P[0][1], H - S0 * H, 0));
    const move = r2(k.d * 0.82), draw0 = 0.45, draw = r2(Math.max(0.8, k.d * 0.62));
    const src = p.assetId ? esc(ctx.assetSrc(p.assetId)) : "";
    const grat = [...Array.from({ length: 9 }, (_, i) => `<line x1="${r2((W * i) / 8)}" x2="${r2((W * i) / 8)}" y1="0" y2="${H}"/>`), ...Array.from({ length: 7 }, (_, i) => `<line y1="${r2((H * i) / 6)}" y2="${r2((H * i) / 6)}" x1="0" x2="${W}"/>`)].join("");
    const labels = (p.stops as any[]).map((q, i) => {
      const flip = q.x > 0.7 || (i > 0 && Math.abs(P[i][0] - P[i - 1][0]) < n(240) && Math.abs(P[i][1] - P[i - 1][1]) < n(120) && !(p.stops[i - 1].x > 0.7));
      return `<div class="${s}-pin" id="${s}-pn${i}"><i></i><u id="${s}-pu${i}"></u></div><div class="${s}-cl" id="${s}-c${i}" data-flip="${flip ? 1 : 0}"${flip ? ` style="text-align:right"` : ""}><b>${esc(q.label)}</b>${q.sub ? `<span>${esc(q.sub)}</span>` : ""}</div>`;
    }).join("");
    return k.build({
      css: `#${s}-map { position: absolute; left: 0; top: 0; width: ${W}px; height: ${H}px; transform-origin: 0 0; }
#${s}-map img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; filter: saturate(0.7) contrast(1.06) brightness(0.78) sepia(0.12); }
#${s}-rk { position: absolute; inset: 0; background: linear-gradient(${k.dir < 0 ? 125 : 235}deg, rgba(255,226,180,0.2), transparent 42%, rgba(0,0,0,0.42)); }
#${s}-svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
#${s}-svg .gr line { stroke: rgba(255,255,255,${src ? 0.07 : 0.12}); stroke-width: 1; }
#${s}-ov { position: absolute; inset: 0; }
.${s}-pin { position: absolute; width: 0; height: 0; opacity: 0; }
.${s}-pin i { position: absolute; left: ${-n(10)}px; top: ${-n(10)}px; width: ${n(20)}px; height: ${n(20)}px; border-radius: 50%; background: ${ACC}; box-shadow: 0 0 0 ${Math.max(2, n(3))}px #fff, 0 0 ${n(22)}px color-mix(in srgb, ${ACC} 80%, transparent); display: block; }
.${s}-pin u { position: absolute; left: ${-n(26)}px; top: ${-n(26)}px; width: ${n(52)}px; height: ${n(52)}px; border-radius: 50%; border: ${Math.max(1.5, n(2))}px solid #fff; display: block; opacity: 0; box-sizing: border-box; }
${calloutCss(s, px)}
.${s}-cl { opacity: 0; } .${s}-cl b { font-size: ${px(tall ? 40 : 38)}; }
#${s}-tt { position: absolute; left: ${tall ? 7 : 5}%; right: 7%; top: ${tall ? 12 : 7}%; font-family: ${SERIF}; font-size: ${px(tall ? 64 : 60)}; line-height: 1.05; text-shadow: 0 ${px(2)} ${px(20)} rgba(0,0,0,0.8); }
#${s}-cr { position: absolute; left: ${tall ? 7 : 4}%; bottom: ${tall ? 16 : 5}%; font-family: ${MONO}; font-size: ${px(28)}; letter-spacing: 0.06em; color: rgba(255,255,255,0.75); text-shadow: 0 0 ${px(10)} #000; }`,
      body: `<div id="${s}-map">${src ? `<img src="${src}" alt="">` : ""}<div id="${s}-rk"></div><svg id="${s}-svg" viewBox="0 0 ${W} ${H}"><g class="gr">${grat}</g>
<path id="${s}-glow" d="${d}" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1" fill="none" stroke="var(--color-accent, #e9b949)" stroke-opacity="0.35" stroke-width="${n(12)}" stroke-linecap="round"/>
<path id="${s}-rt" d="${d}" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1" fill="none" stroke="#fff" stroke-width="${Math.max(2, n(3.5))}" stroke-linecap="round"/></svg></div>
<div id="${s}-ov">${labels}</div>${p.title ? `<p id="${s}-tt">${esc(p.title)}</p>` : ""}${p.credit ? `<p id="${s}-cr">${esc(p.credit)}</p>` : ""}`,
      script: [
        `const P = ${JSON.stringify(P)}, map = document.getElementById("${s}-map"), rt = document.getElementById("${s}-rt"), gl = document.getElementById("${s}-glow"), pins = P.map((_, i) => document.getElementById("${s}-pn" + i)), labs = P.map((_, i) => document.getElementById("${s}-c" + i)), cam = { k: 0 }, line = { p: 0 };`,
        // the camera: from close on the first stop out to the whole route; pins and labels follow it but keep their size
        `function place() { const S = ${S0} + (1 - ${S0}) * cam.k, tx = ${tx0} * (1 - cam.k), ty = ${ty0} * (1 - cam.k); map.style.transform = "translate(" + tx + "px," + ty + "px) scale(" + S + ")"; rt.setAttribute("stroke-width", String(${Math.max(2, n(3.5))} / S)); gl.setAttribute("stroke-width", String(${n(12)} / S)); P.forEach(function (q, i) { const x = tx + S * q[0], y = ty + S * q[1]; pins[i].style.left = x + "px"; pins[i].style.top = y + "px"; const fl = labs[i].dataset.flip === "1"; labs[i].style.left = fl ? "auto" : (x + ${n(30)}) + "px"; labs[i].style.right = fl ? (${W} - x + ${n(30)}) + "px" : "auto"; labs[i].style.top = (y - ${n(36)}) + "px"; }); }`,
        `place();`,
        `tl.fromTo(cam, { k: 0 }, { k: 1, duration: ${move}, ease: "power2.inOut", onUpdate: place }, 0);`,
        `tl.fromTo(line, { p: 0 }, { p: 1, duration: ${draw}, ease: "none", onUpdate: function () { rt.style.strokeDashoffset = String(1 - line.p); gl.style.strokeDashoffset = String(1 - line.p); } }, ${draw0});`,
        ...share.flatMap((f, i) => { const a = r2(draw0 + f * draw); return [k.pop(`#${s}-pn${i}`, a - 0.08, 0.3, 0.35), `tl.to("#${s}-c${i}", { opacity: 1, duration: 0.35 }, ${r2(a + 0.12)});`]; }),
        `tl.fromTo("#${s}-pu${P.length - 1}", { opacity: 0.9, scale: 0.5 }, { opacity: 0, scale: 1.8, duration: 0.8, ease: "power2.out" }, ${r2(draw0 + draw + 0.15)});`,
        p.title ? k.rise(`#${s}-tt`, 0.1) : "", p.credit ? `tl.fromTo("#${s}-cr", { opacity: 0 }, { opacity: 1, duration: 0.4 }, 0.3);` : "",
      ].filter(Boolean),
    });
  },
};

export const DOC_CINEMA = [docTitle, docGraph, docRail, docCrowd, docVersus, docHeadline, docPhoto, docObject, docRoute];
