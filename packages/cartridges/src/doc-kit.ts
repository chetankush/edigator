// Documentary data kit: the scenes of a faceless money or economics explainer (a rolling counter, a scale of dots, a clock,
// a timeline, split bars, a line chart that draws itself, a tap filling a tub). Calm, near-black, one gold accent.
// Everything is deterministic: no Math.random, so a render never differs from its preview.
import { z } from "zod";
import { type Ctx, esc, r2, scene } from "./util.ts";

const display = "var(--font-display, var(--font-body, Inter)), Inter, sans-serif";
const bg = "var(--color-bg, #06070b)";
const ink = "var(--color-fg, #efe9da)";
const gold = "var(--color-accent, #e9b949)";
const dim = "color-mix(in srgb, var(--color-fg, #efe9da) 55%, transparent)";

function kit(ctx: Ctx) {
  const s = ctx.shotId, d = r2(ctx.durationSec), u = Math.min(ctx.width, ctx.height) / 1080;
  const px = (n: number) => `${Math.round(n * u)}px`;
  const n = (v: number) => Math.round(v * u); // a plain number, for use inside a tween
  const out = r2(Math.max(d * 0.6, d - 0.35));
  const t = (f: number) => r2(Math.min(f, d * 0.5)); // an entrance time that always fits the shot
  const build = (o: { css: string; body: string; script: string[] }) => scene(ctx, {
    css: `#${s}-all { position: absolute; inset: 0; color: ${ink}; background: ${FINISH}, ${bg}; overflow: hidden; font-family: ${display}; }
#${s}-all p, #${s}-all h2 { margin: 0; }
${o.css}`,
    body: `<div id="${s}-wrap" class="clip" data-start="0" data-duration="${d}" data-layout-allow-overlap data-layout-allow-overflow><div id="${s}-all">${o.body}</div></div>`,
    script: `${o.script.join("\n")}\ntl.fromTo("#${s}-all", { scale: 1 }, { scale: 1.035, duration: ${d}, ease: "none" }, 0);\ntl.fromTo("#${s}-all", { opacity: 1 }, { opacity: 0, duration: 0.3, ease: "power1.in", immediateRender: false }, ${out});`,
  });
  return { s, d, u, px, n, t, build, tall: ctx.height > ctx.width };
}
// The film finish: a darker edge and a faint accent glow, as background layers so they can never cover the text.
// No SVG feTurbulence grain: the renderer paints it as opaque black. A light look sets --doc-vignette to something faint.
const FINISH = `radial-gradient(ellipse 130% 95% at 50% 46%, transparent 50%, var(--doc-vignette, rgba(0,0,0,0.7)) 100%), radial-gradient(ellipse 58% 46% at 50% 44%, color-mix(in srgb, var(--color-accent, #e9b949) 13%, transparent), transparent 72%)`;
const comma = (v: number) => Math.round(v).toLocaleString("en-US");

// ---- doc-counter ------------------------------------------------------------------------------------

const docCounter = {
  id: "doc-counter", title: "Documentary: rolling counter",
  description: "A huge number that rolls up to its final value, with a source line and an optional rate. For debts, populations, prices.",
  props: z.object({
    from: z.number().default(38377110471870), to: z.number().default(40826839250853), prefix: z.string().max(4).default("$"),
    label: z.string().max(80).default("U.S. Treasury, Debt to the Penny"), rate: z.string().max(60).default(""), note: z.string().max(140).default(""),
  }),
  render(p: any, ctx: Ctx) {
    const k = kit(ctx), { s, px } = k;
    const roll = r2(Math.max(0.8, k.d * 0.8));
    return k.build({
      css: `#${s}-num { position: absolute; left: 0; right: 0; top: ${k.tall ? 40 : 42}%; transform: translateY(-50%); text-align: center; font-size: ${px(k.tall ? 72 : 146)}; font-weight: 700; letter-spacing: -0.015em; font-variant-numeric: tabular-nums; }
#${s}-num b { color: ${gold}; font-weight: 800; }
#${s}-lab { position: absolute; left: 8%; right: 8%; top: ${k.tall ? 49 : 55}%; text-align: center; font-size: ${px(40)}; color: ${gold}; letter-spacing: 0.1em; }
#${s}-rate { position: absolute; left: 8%; right: 8%; top: ${k.tall ? 56 : 68}%; text-align: center; font-size: ${px(72)}; font-weight: 700; opacity: 0; }
#${s}-note { position: absolute; left: ${k.tall ? 10 : 6}%; right: ${k.tall ? 10 : 6}%; bottom: ${k.tall ? 22 : 8}%; font-size: ${px(28)}; color: ${dim}; opacity: 0; }`,
      body: `<p id="${s}-num">${esc(p.prefix)}<b>${comma(p.from).split(",")[0]}</b>${comma(p.from).slice(comma(p.from).indexOf(","))}</p><p id="${s}-lab">${esc(p.label)}</p>${p.rate ? `<p id="${s}-rate">${esc(p.rate)}</p>` : ""}${p.note ? `<p id="${s}-note">${esc(p.note)}</p>` : ""}`,
      script: [
        `const c = { v: ${p.from} }, num = document.getElementById("${s}-num");`,
        `tl.to(c, { v: ${p.to}, duration: ${roll}, ease: "power1.out", onUpdate: function () { const t = Math.round(c.v).toLocaleString("en-US"), i = t.indexOf(","); num.innerHTML = ${JSON.stringify(esc(p.prefix))} + "<b>" + t.slice(0, i) + "</b>" + t.slice(i); } }, 0.2);`,
        p.rate ? `tl.fromTo("#${s}-rate", { opacity: 0 }, { opacity: 1, duration: 0.6 }, ${k.t(1.8)});` : "",
        p.note ? `tl.fromTo("#${s}-note", { opacity: 0 }, { opacity: 1, duration: 0.6 }, ${k.t(2.4)});` : "",
      ].filter(Boolean),
    });
  },
};

// ---- doc-dots ---------------------------------------------------------------------------------------

const docDots = {
  id: "doc-dots", title: "Documentary: scale of dots",
  description: "One dot grows into a thousand, then into sand: shows how a thousand, a million and a billion differ.",
  props: z.object({ one: z.string().max(24).default("$1,000"), thousand: z.string().max(24).default("$1 million"), sand: z.string().max(24).default("$1 billion") }),
  render(p: any, ctx: Ctx) {
    const k = kit(ctx), { s, px } = k;
    const cols = k.tall ? 25 : 40, rows = 1000 / cols, cell = k.tall ? 30 : 25, top = k.tall ? 40 : 46;
    const dots = Array.from({ length: cols * rows }, (_, i) => `<i class="${s}-d" id="${s}-d${i}"></i>`).join("");
    const a = k.d / 3;
    return k.build({
      css: `#${s}-one { position: absolute; left: 50%; top: ${top}%; width: ${px(26)}; height: ${px(26)}; margin: ${px(-13)} 0 0 ${px(-13)}; border-radius: 50%; background: ${gold}; }
#${s}-grid { position: absolute; left: 50%; top: ${top}%; width: ${px(cols * cell)}; height: ${px(rows * cell)}; margin: ${px(-rows * cell / 2)} 0 0 ${px(-cols * cell / 2)}; display: grid; grid-template-columns: repeat(${cols}, 1fr); opacity: 0; }
.${s}-d { width: ${px(cell * 0.45)}; height: ${px(cell * 0.45)}; border-radius: 50%; background: ${gold}; place-self: center; display: block; opacity: 0; }
#${s}-sand { position: absolute; inset: 0; opacity: 0; background-image: radial-gradient(circle, ${gold} 0 ${px(1.6)}, transparent ${px(2)}); background-size: ${px(7)} ${px(7)}; }
.${s}-lab { position: absolute; left: 6%; right: 6%; bottom: ${k.tall ? 20 : 12}%; text-align: center; font-size: ${px(70)}; font-weight: 700; z-index: 3; text-shadow: 0 ${px(3)} ${px(24)} #000; opacity: 0; }`,
      body: `<div id="${s}-sand"></div><div id="${s}-one"></div><div id="${s}-grid">${dots}</div><p class="${s}-lab" id="${s}-l0">${esc(p.one)}</p><p class="${s}-lab" id="${s}-l1">${esc(p.thousand)}</p><p class="${s}-lab" id="${s}-l2">${esc(p.sand)}</p>`,
      script: [
        `tl.fromTo("#${s}-one", { opacity: 0 }, { opacity: 1, duration: 0.4 }, 0);`,
        `tl.fromTo("#${s}-l0", { opacity: 0 }, { opacity: 1, duration: 0.4 }, 0.2);`,
        // a thousand: the dot is replaced by a grid that fills in a wave
        `tl.to("#${s}-one", { opacity: 0, duration: 0.15 }, ${r2(a)});`,
        `tl.set("#${s}-grid", { opacity: 1 }, ${r2(a)});`,
        `tl.to("#${s}-l0", { opacity: 0, duration: 0.2 }, ${r2(a)});`,
        `tl.fromTo("#${s}-l1", { opacity: 0 }, { opacity: 1, duration: 0.3 }, ${r2(a + 0.1)});`,
        `tl.to(".${s}-d", { opacity: 1, duration: 0.2, stagger: ${r2(Math.min(0.0012, (a * 0.6) / (cols * rows)))} }, ${r2(a)});`,
        // a billion: the grid shrinks to a speck while the whole frame fills with dots
        `tl.to("#${s}-grid", { scale: 0.04, duration: ${r2(a * 0.6)}, ease: "power3.in" }, ${r2(a * 2)});`,
        `tl.to("#${s}-sand", { opacity: 0.9, duration: ${r2(a * 0.6)} }, ${r2(a * 2)});`,
        `tl.to("#${s}-l1", { opacity: 0, duration: 0.2 }, ${r2(a * 2)});`,
        `tl.fromTo("#${s}-l2", { opacity: 0 }, { opacity: 1, duration: 0.3 }, ${r2(a * 2 + 0.1)});`,
      ],
    });
  },
};

// ---- doc-clock --------------------------------------------------------------------------------------

const docClock = {
  id: "doc-clock", title: "Documentary: clock and time scale",
  description: "A ticking clock beside lines that turn a big count of seconds into days and years.",
  props: z.object({
    lines: z.array(z.object({ count: z.string().max(24), span: z.string().max(24) })).min(1).max(4)
      .default([{ count: "1 million seconds", span: "11½ days" }, { count: "1 billion seconds", span: "almost 32 years" }, { count: "1 trillion seconds", span: "31,700 years" }]),
  }),
  render(p: any, ctx: Ctx) {
    const k = kit(ctx), { s, px } = k;
    const ticks = Array.from({ length: 12 }, (_, i) => `<line x1="100" y1="12" x2="100" y2="${i % 3 === 0 ? 30 : 22}" stroke="${ink}" stroke-width="${i % 3 === 0 ? 4 : 2}" transform="rotate(${i * 30} 100 100)"/>`).join("");
    const rowsHtml = p.lines.map((l: any, i: number) => `<div class="${s}-row" id="${s}-r${i}"><b>${esc(l.count)}</b><span>${esc(l.span)}</span></div>`).join("");
    const step = r2((k.d * 0.7) / p.lines.length);
    return k.build({
      css: `#${s}-clock { position: absolute; left: ${k.tall ? 50 : 27}%; top: ${k.tall ? 28 : 50}%; width: ${px(k.tall ? 420 : 520)}; height: ${px(k.tall ? 420 : 520)}; margin: ${px(k.tall ? -210 : -260)} 0 0 ${px(k.tall ? -210 : -260)}; }
#${s}-rows { position: absolute; left: ${k.tall ? 10 : 48}%; right: ${k.tall ? 10 : 6}%; top: ${k.tall ? 50 : 50}%; transform: translateY(${k.tall ? "0" : "-50%"}); }
.${s}-row { margin: ${px(24)} 0; opacity: 0; } .${s}-row b { display: block; font-size: ${px(k.tall ? 52 : 56)}; font-weight: 600; } .${s}-row span { display: block; font-size: ${px(k.tall ? 70 : 84)}; font-weight: 800; color: ${gold}; }`,
      body: `<svg id="${s}-clock" viewBox="0 0 200 200"><circle cx="100" cy="100" r="92" fill="none" stroke="${ink}" stroke-width="4"/>${ticks}<line id="${s}-hand" x1="100" y1="108" x2="100" y2="22" stroke="${gold}" stroke-width="3" stroke-linecap="round"/><circle cx="100" cy="100" r="6" fill="${gold}"/></svg><div id="${s}-rows">${rowsHtml}</div>`,
      script: [
        `tl.fromTo("#${s}-clock", { opacity: 0 }, { opacity: 1, duration: 0.5 }, 0);`,
        `tl.to("#${s}-hand", { rotation: ${Math.round(k.d) * 360}, svgOrigin: "100 100", duration: ${k.d}, ease: "none" }, 0);`,
        ...p.lines.map((_: unknown, i: number) => `tl.fromTo("#${s}-r${i}", { opacity: 0 }, { opacity: 1, duration: 0.5 }, ${r2(0.5 + i * step)});`),
      ],
    });
  },
};

// ---- doc-timeline -----------------------------------------------------------------------------------

const docTimeline = {
  id: "doc-timeline", title: "Documentary: timeline back through the ages",
  description: "A long axis scrolls back from today through labelled moments, with a live 'years ago' count, and stops far in the past.",
  props: z.object({
    span: z.number().min(10).default(31700),
    marks: z.array(z.object({ ago: z.number().min(0), label: z.string().max(28) })).max(8)
      .default([{ ago: 2000, label: "Roman Empire" }, { ago: 4500, label: "The pyramids" }, { ago: 5200, label: "First writing" }]),
    end: z.string().max(40).default("The Ice Age"),
  }),
  render(p: any, ctx: Ctx) {
    const k = kit(ctx), { s, px } = k;
    const widthPx = ctx.width * 6; // the axis is six screens long
    const at = (ago: number) => r2((ago / p.span) * 100);
    const marks = [...p.marks, { ago: p.span, label: p.end }].map((m: any, i: number) =>
      `<div class="${s}-m" style="left:${at(m.ago)}%"><i></i><span style="top:${i % 2 ? 22 : -62}px">${esc(m.label)}</span></div>`).join("");
    const travel = widthPx; // "today" starts at the centre and the last moment ends there, so the count is the share of the axis passed
    const run = r2(k.d * 0.82);
    return k.build({
      css: `#${s}-track { position: absolute; left: 50%; top: 54%; width: ${widthPx}px; height: ${px(4)}; background: ${ink}; }
.${s}-m { position: absolute; top: 0; } .${s}-m i { position: absolute; left: ${px(-2)}; top: ${px(-26)}; width: ${px(4)}; height: ${px(56)}; background: ${gold}; display: block; }
.${s}-m span { position: absolute; left: 0; white-space: nowrap; font-size: ${px(40)}; font-weight: 600; transform: translateX(-50%); }
#${s}-ago { position: absolute; left: 0; right: 0; top: ${k.tall ? 28 : 22}%; text-align: center; font-size: ${px(k.tall ? 96 : 120)}; font-weight: 800; font-variant-numeric: tabular-nums; color: ${gold}; }
#${s}-unit { position: absolute; left: 0; right: 0; top: ${k.tall ? 35 : 34}%; text-align: center; font-size: ${px(40)}; color: ${dim}; letter-spacing: 0.08em; }`,
      body: `<p id="${s}-ago">0</p><p id="${s}-unit">YEARS AGO</p><div id="${s}-track">${marks}</div>`,
      script: [
        `const c = { v: 0 }, ago = document.getElementById("${s}-ago");`,
        `tl.to("#${s}-track", { x: ${-Math.round(travel)}, duration: ${run}, ease: "power2.inOut" }, 0.2);`,
        // the count follows the axis: the left edge of the picture sits at (x / axis) of the span
        `tl.to(c, { v: ${p.span}, duration: ${run}, ease: "power2.inOut", onUpdate: function () { ago.textContent = Math.round(c.v).toLocaleString("en-US"); } }, 0.2);`,
      ],
    });
  },
};

// ---- doc-bars ---------------------------------------------------------------------------------------

const docBars = {
  id: "doc-bars", title: "Documentary: split bar",
  description: "One long bar split into labelled parts that grow into place, each with its value and share.",
  props: z.object({
    title: z.string().max(60).default(""),
    parts: z.array(z.object({ label: z.string().max(40), value: z.string().max(24), pct: z.number().min(0.5).max(100) })).min(2).max(5)
      .default([{ label: "Held by the public", value: "$33.05 trillion", pct: 81 }, { label: "Owed to government trust funds", value: "$7.77 trillion", pct: 19 }]),
  }),
  render(p: any, ctx: Ctx) {
    const k = kit(ctx), { s, px } = k;
    const total = p.parts.reduce((a: number, x: any) => a + x.pct, 0);
    const shades = [gold, `color-mix(in srgb, ${ink} 70%, transparent)`, `color-mix(in srgb, ${gold} 50%, ${bg})`, `color-mix(in srgb, ${ink} 40%, ${bg})`, dim];
    const segs = p.parts.map((x: any, i: number) => `<div class="${s}-seg" id="${s}-s${i}" style="width:${r2((x.pct / total) * 100)}%;background:${shades[i]}"></div>`).join("");
    const legend = p.parts.map((x: any, i: number) => `<div class="${s}-leg" id="${s}-l${i}"><i style="background:${shades[i]}"></i><div><b>${esc(x.value)}</b><span>${esc(x.label)} (${Math.round((x.pct / total) * 100)}%)</span></div></div>`).join("");
    const step = r2(Math.min(0.5, k.d * 0.1)), lstep = r2(Math.min(step * 2, Math.max(0.1, (k.d - 1.6) / p.parts.length))); // every label shows before the cut
    return k.build({
      css: `#${s}-title { position: absolute; left: 8%; right: 8%; top: ${k.tall ? 24 : 22}%; text-align: center; font-size: ${px(54)}; font-weight: 700; }
#${s}-bar { position: absolute; left: 8%; right: 8%; top: ${k.tall ? 36 : 36}%; height: ${px(k.tall ? 120 : 150)}; display: flex; border-radius: ${px(10)}; overflow: hidden; background: rgba(255,255,255,0.06); }
.${s}-seg { height: 100%; flex: none; }
#${s}-legend { position: absolute; left: 8%; right: 8%; top: ${k.tall ? 50 : 56}%; display: flex; flex-direction: ${k.tall ? "column" : "row"}; gap: ${px(k.tall ? 30 : 60)}; flex-wrap: wrap; justify-content: center; }
.${s}-leg { display: flex; gap: ${px(20)}; align-items: center; opacity: 0; } .${s}-leg i { display: block; width: ${px(34)}; height: ${px(34)}; border-radius: 50%; flex: none; }
.${s}-leg b { display: block; font-size: ${px(k.tall ? 64 : 70)}; font-weight: 800; } .${s}-leg span { display: block; font-size: ${px(34)}; color: ${dim}; }`,
      body: `${p.title ? `<p id="${s}-title">${esc(p.title)}</p>` : ""}<div id="${s}-bar">${segs}</div><div id="${s}-legend">${legend}</div>`,
      script: [
        ...p.parts.map((x: any, i: number) => `tl.fromTo("#${s}-s${i}", { width: "0%" }, { width: "${r2((x.pct / total) * 100)}%", duration: 0.9, ease: "power3.out" }, ${r2(0.3 + i * step)});`),
        ...p.parts.map((_: unknown, i: number) => `tl.fromTo("#${s}-l${i}", { opacity: 0 }, { opacity: 1, duration: 0.5 }, ${r2(0.9 + i * lstep)});`),
        p.title ? `tl.fromTo("#${s}-title", { opacity: 0 }, { opacity: 1, duration: 0.5 }, 0);` : "",
      ].filter(Boolean),
    });
  },
};

// ---- doc-line ---------------------------------------------------------------------------------------

const docLine = {
  id: "doc-line", title: "Documentary: line chart that draws itself",
  description: "A real data series drawn left to right with gold labels that pop at chosen moments (peaks, record lows, today).",
  props: z.object({
    title: z.string().max(80).default(""), unit: z.string().max(12).default("%"),
    points: z.array(z.tuple([z.number(), z.number()])).min(3).max(400)
      .default([[1940, 42], [1946, 106], [1974, 22], [2000, 55], [2020, 98], [2025, 98]]),
    marks: z.array(z.object({ x: z.number(), label: z.string().max(24) })).max(6).default([]),
    yMax: z.number().optional(),
  }),
  render(p: any, ctx: Ctx) {
    const k = kit(ctx), { s, px } = k;
    // tall frames get a narrower, taller chart so its axis labels still land at 28 px or more
    const W = k.tall ? 620 : 1000, H = k.tall ? 700 : 520, L = 60, B = 40;
    const xs = p.points.map((q: number[]) => q[0]), x0 = Math.min(...xs), x1 = Math.max(...xs);
    const yMax = p.yMax ?? Math.ceil(Math.max(...p.points.map((q: number[]) => q[1])) / 20) * 20;
    const X = (x: number) => r2(L + ((x - x0) / (x1 - x0)) * (W - L - 20)), Y = (y: number) => r2(H - B - (y / yMax) * (H - B - 20));
    const d = p.points.map((q: number[], i: number) => `${i ? "L" : "M"}${X(q[0])} ${Y(q[1])}`).join(" ");
    const grid = Array.from({ length: Math.floor(yMax / 20) + 1 }, (_, i) => `<line x1="${L}" x2="${W - 20}" y1="${Y(i * 20)}" y2="${Y(i * 20)}" stroke="${ink}" stroke-opacity="0.12"/><text x="${L - 10}" y="${Y(i * 20) + 6}" text-anchor="end" fill="${ink}" fill-opacity="0.5" font-size="18">${i * 20}</text>`).join("");
    const years = [];
    for (let y = Math.ceil(x0 / 20) * 20; y <= x1; y += 20) years.push(`<text x="${X(y)}" y="${H - 10}" text-anchor="middle" fill="${ink}" fill-opacity="0.5" font-size="18">${y}</text>`);
    const near = (x: number) => p.points.reduce((a: number[], q: number[]) => Math.abs(q[0] - x) < Math.abs(a[0] - x) ? q : a, p.points[0]);
    const run = r2(Math.max(1, k.d * 0.7));
    const marks = p.marks.map((m: any, i: number) => {
      const q = near(m.x);
      return `<g id="${s}-k${i}" opacity="0"><circle cx="${X(q[0])}" cy="${Y(q[1])}" r="9" fill="${gold}"/><text x="${X(q[0])}" y="${Y(q[1]) - 22}" text-anchor="middle" fill="${gold}" font-size="34" font-weight="800">${esc(m.label)}</text></g>`;
    }).join("");
    return k.build({
      css: `#${s}-title { position: absolute; left: 6%; right: 6%; top: ${k.tall ? 20 : 8}%; text-align: center; font-size: ${px(46)}; font-weight: 700; }
#${s}-svg { position: absolute; left: 5%; right: 5%; top: ${k.tall ? 30 : 18}%; width: 90%; height: auto; }`,
      body: `${p.title ? `<p id="${s}-title">${esc(p.title)}</p>` : ""}<svg id="${s}-svg" viewBox="0 0 ${W} ${H}">${grid}${years.join("")}<path id="${s}-path" d="${d}" pathLength="1" fill="none" stroke="${gold}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round" stroke-dasharray="1" stroke-dashoffset="1"/>${marks}</svg>`,
      script: [
        p.title ? `tl.fromTo("#${s}-title", { opacity: 0 }, { opacity: 1, duration: 0.5 }, 0);` : "",
        `tl.to("#${s}-path", { strokeDashoffset: 0, duration: ${run}, ease: "none" }, 0.4);`,
        ...p.marks.map((m: any, i: number) => `tl.fromTo("#${s}-k${i}", { opacity: 0 }, { opacity: 1, duration: 0.35 }, ${r2(0.4 + run * ((near(m.x)[0] - x0) / (x1 - x0)))});`),
      ].filter(Boolean),
    });
  },
};

// ---- doc-tub ----------------------------------------------------------------------------------------

const docTub = {
  id: "doc-tub", title: "Documentary: the tap and the tub",
  description: "A tap drips into a tub whose water level rises: the tap is the yearly deficit, the water is the debt.",
  props: z.object({
    tap: z.string().max(30).default("Deficit"), tapValue: z.string().max(30).default("about $2 trillion a year"),
    tub: z.string().max(30).default("Debt"), tubValue: z.string().max(30).default("$40.8 trillion"),
  }),
  render(p: any, ctx: Ctx) {
    const k = kit(ctx), { s, px } = k;
    const run = r2(Math.max(1, k.d * 0.75));
    return k.build({
      css: `#${s}-svg { position: absolute; left: 50%; top: 50%; width: ${px(k.tall ? 760 : 900)}; height: auto; margin-left: ${px(k.tall ? -380 : -450)}; transform: translateY(-50%); }
.${s}-lab { position: absolute; font-weight: 800; opacity: 0; } .${s}-lab b { display: block; font-size: ${px(56)}; } .${s}-lab span { display: block; font-size: ${px(34)}; color: ${dim}; font-weight: 500; }
#${s}-tapl { left: ${k.tall ? 8 : 5}%; top: ${k.tall ? 22 : 24}%; } #${s}-tubl { right: ${k.tall ? 8 : 5}%; top: ${k.tall ? 74 : 62}%; text-align: right; }
#${s}-tapl b { color: ${gold}; }`,
      body: `<svg id="${s}-svg" viewBox="0 0 600 460">
<path d="M40 70 H250 V110" fill="none" stroke="${ink}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/><rect x="226" y="108" width="48" height="16" rx="4" fill="${ink}"/>
<line x1="250" y1="130" x2="250" y2="250" stroke="${gold}" stroke-width="7" stroke-linecap="round" stroke-dasharray="14 18" id="${s}-stream"/>
<clipPath id="${s}-clip"><path d="M110 240 H390 V380 Q390 410 360 410 H140 Q110 410 110 380 Z"/></clipPath>
<rect id="${s}-water" x="100" y="400" width="300" height="0" fill="${gold}" fill-opacity="0.55" clip-path="url(#${s}-clip)"/>
<path d="M110 240 V380 Q110 410 140 410 H360 Q390 410 390 380 V240" fill="none" stroke="${ink}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/></svg>
<div class="${s}-lab" id="${s}-tapl"><b>${esc(p.tap)}</b><span>${esc(p.tapValue)}</span></div><div class="${s}-lab" id="${s}-tubl"><b>${esc(p.tub)}</b><span>${esc(p.tubValue)}</span></div>`,
      script: [
        `tl.fromTo("#${s}-svg", { opacity: 0 }, { opacity: 1, duration: 0.5 }, 0);`,
        `tl.fromTo("#${s}-stream", { attr: { "stroke-dashoffset": 0 } }, { attr: { "stroke-dashoffset": -${Math.round(run * 60)} }, duration: ${run}, ease: "none" }, 0.4);`,
        `tl.fromTo("#${s}-water", { attr: { y: 400, height: 0 } }, { attr: { y: 262, height: 138 }, duration: ${run}, ease: "power1.inOut" }, 0.6);`,
        `tl.fromTo("#${s}-tapl", { opacity: 0 }, { opacity: 1, duration: 0.5 }, ${k.t(0.8)});`,
        `tl.fromTo("#${s}-tubl", { opacity: 0 }, { opacity: 1, duration: 0.5 }, ${k.t(1.6)});`,
      ],
    });
  },
};

export const DOC_KIT = [docCounter, docDots, docClock, docTimeline, docBars, docLine, docTub];
