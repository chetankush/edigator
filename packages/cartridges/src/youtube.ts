// YouTube graphics: the cards, quotes, numbers, maps and labels that go over (or between) a talking head.
// One engine draws them all, so a project's look (glass, documentary, solid) and animation
// (blur, rise, slide, pop, wipe, cut) can be changed for every graphic at once, or for one shot.
import { z } from "zod";
import { type Ctx, esc, js, r2, scene } from "./util.ts";

export const LOOKS = ["glass", "documentary", "solid"] as const;
export const MOTIONS = ["blur", "rise", "slide", "pop", "wipe", "cut"] as const;
export const GRAPHICS_FONTS = ["Inter", "Montserrat", "Outfit", "Oswald", "Poppins", "Roboto", "Lato", "Playfair Display", "Anton", "Bebas Neue", "JetBrains Mono"] as const;
export const isGraphic = (cartridgeId?: string) => !!cartridgeId?.startsWith("yt-");

const Common = {
  look: z.enum(["project", ...LOOKS]).default("project").describe("card style; project = same as the rest of the video"),
  motion: z.enum(["project", ...MOTIONS]).default("project").describe("how it animates in; project = same as the rest"),
};
const background = (d: "footage" | "full") => z.enum(["footage", "full"]).default(d).describe("footage = over the video, full = its own screen");
type Style = { look: string; motion: string };

const accent = "var(--color-accent, #4f8df7)";
const fg = "var(--color-fg, #ffffff)";
const bg = "var(--color-bg, #0a0d18)";
const display = "var(--font-display, var(--font-body, Outfit)), Inter, sans-serif";

function kit(p: Style, ctx: Ctx) {
  const look = p.look !== "project" ? p.look : ctx.graphics?.look ?? "solid";
  const motion = p.motion !== "project" ? p.motion : ctx.graphics?.motion ?? "rise";
  const speed = ctx.graphics?.speed ?? 1;
  const u = Math.min(ctx.width, ctx.height) / 1080;
  const px = (n: number) => `${Math.round(n * u)}px`;
  const tall = ctx.height > ctx.width;
  const t = (sec: number) => r2(sec / speed);
  const out = r2(Math.max(ctx.durationSec * 0.6, ctx.durationSec - 0.4));

  /** Tween `sel` in at `at` seconds, in the project's animation style. */
  const enter = (sel: string, at: number, o: { stagger?: number } = {}) => {
    const [from, to, dur, ease] = ({
      blur: [`opacity: 0, filter: "blur(${px(22)})", y: ${Math.round(16 * u)}`, `opacity: 1, filter: "blur(0px)", y: 0`, 0.6, "power2.out"],
      rise: [`opacity: 0, y: ${Math.round(70 * u)}`, "opacity: 1, y: 0", 0.6, "power3.out"],
      slide: [`opacity: 0, x: ${Math.round(-160 * u)}`, "opacity: 1, x: 0", 0.55, "expo.out"],
      pop: ["opacity: 0, scale: 0.5", "opacity: 1, scale: 1", 0.5, "back.out(1.8)"],
      wipe: [`clipPath: "inset(0% 100% 0% 0%)"`, `clipPath: "inset(0% 0% 0% 0%)"`, 0.6, "power3.inOut"],
      cut: ["opacity: 0", "opacity: 1", 0.03, "none"],
    } as Record<string, [string, string, number, string]>)[motion];
    return `tl.fromTo("${sel}", { ${from} }, { ${to}, duration: ${t(dur)}, ease: "${ease}"${o.stagger ? `, stagger: ${t(o.stagger)}` : ""}${motion === "wipe" ? `, clearProps: "clipPath"` : ""} }, ${t(at)});`;
  };

  const card = ({
    glass: `background: rgba(18, 24, 46, 0.5); backdrop-filter: blur(${px(26)}) saturate(1.25); border: ${px(2)} solid rgba(255,255,255,0.26); border-radius: ${px(34)}; box-shadow: 0 ${px(24)} ${px(70)} rgba(0,0,0,0.35); color: #fff;`,
    documentary: `background: rgba(8, 8, 10, 0.88); border-left: ${px(9)} solid ${accent}; border-radius: ${px(4)}; box-shadow: 0 ${px(16)} ${px(50)} rgba(0,0,0,0.6); color: #f6f3ec;`,
    solid: `background: var(--color-surface, #1b1e27); border-radius: ${px(22)}; box-shadow: 0 ${px(18)} ${px(50)} rgba(0,0,0,0.28); color: ${fg};`,
  } as Record<string, string>)[look];

  const tint = (pct: number, c = accent) => `color-mix(in srgb, ${c} ${pct}%, transparent)`;
  const screen = ({
    glass: `radial-gradient(60% 75% at 10% 5%, ${tint(70)}, transparent 72%), radial-gradient(46% 85% at 100% 45%, ${tint(80, "var(--color-accent-2, #8a5fd0)")}, transparent 74%), radial-gradient(70% 45% at 45% 112%, ${tint(75)}, transparent 75%), ${bg}`,
    documentary: `radial-gradient(110% 95% at 50% 42%, transparent 30%, rgba(0,0,0,0.85)), radial-gradient(55% 70% at 82% 12%, ${tint(34)}, transparent 75%), ${bg}`,
    solid: bg,
  } as Record<string, string>)[look];

  const s = ctx.shotId;
  const upper = look === "documentary" ? "text-transform: uppercase;" : "";
  /** The scene file: timed wrapper, optional full-screen backdrop, exit fade. `over` colour reads on footage. */
  const build = (o: { css: string; body: string; script: string[]; full?: boolean; shade?: string }) => scene(ctx, {
    css: `#${s}-all { position: absolute; inset: 0; color: ${o.full && look === "solid" ? fg : "#fff"}; ${o.full ? `background: ${screen};` : o.shade ? `background: ${o.shade};` : ""} }
#${s}-all p, #${s}-all h2 { margin: 0; }
#${s}-all h2, .${s}-d { font-family: ${display}; }
${o.css}`,
    body: `<div id="${s}-wrap" class="clip" data-start="0" data-duration="${r2(ctx.durationSec)}" data-layout-allow-overlap data-layout-allow-overflow><div id="${s}-all">${o.body}</div></div>`,
    script: `${o.full || o.shade ? `tl.fromTo("#${s}-all", { opacity: 0 }, { opacity: 1, duration: 0.25 }, 0);` : ""}
${o.script.join("\n")}
tl.fromTo("#${s}-all", { opacity: 1 }, { opacity: 0, duration: 0.35, ease: "power1.in", immediateRender: false }, ${out});`,
  });
  return { look, motion, s, u, px, tall, t, card, upper, enter, build };
}

/** Escaped text with the given phrases (first match of each) wrapped in <span class=cls>. */
function mark(text: string, phrases: string[], cls: string) {
  const hits: [number, number][] = [];
  for (const ph of phrases.filter(Boolean)) {
    const at = text.toLowerCase().indexOf(ph.toLowerCase());
    if (at >= 0 && !hits.some(([a, b]) => at < b && at + ph.length > a)) hits.push([at, at + ph.length]);
  }
  let html = "", pos = 0;
  for (const [a, b] of hits.sort((x, y) => x[0] - y[0])) {
    html += `${esc(text.slice(pos, a))}<span class="${cls}">${esc(text.slice(a, b))}</span>`;
    pos = b;
  }
  return { html: html + esc(text.slice(pos)), n: hits.length };
}

const Item = z.object({ text: z.string().min(1).max(80), mark: z.enum(["check", "cross", "dot"]).default("check") });
const ytList = {
  id: "yt-list", title: "YouTube: list or pros & cons",
  description: "A card beside the speaker whose points appear one by one. Fill title2 and items2 to put a second card on the other side (pros and cons).",
  props: z.object({
    title: z.string().max(40).default("What worked"),
    items: z.array(Item).min(1).max(6).default([{ text: "Saves hours every week", mark: "check" }, { text: "Easy to set up", mark: "check" }, { text: "Works with your tools", mark: "check" }]),
    title2: z.string().max(40).default(""), items2: z.array(Item).max(6).default([]),
    side: z.enum(["left", "right", "center"]).default("left"), background: background("footage"), ...Common,
  }),
  render(p: any, ctx: Ctx) {
    const k = kit(p, ctx), { s, px } = k;
    const lists = [{ title: p.title, items: p.items }, ...(p.items2.length ? [{ title: p.title2, items: p.items2 }] : [])] as { title: string; items: z.infer<typeof Item>[] }[];
    const glyph = { check: ["M5 12.5l4.5 4.5L19 7.5", accent], cross: ["M7 7l10 10M17 7L7 17", "#e5484d"], dot: ["M12 12h.01", accent] } as const;
    return k.build({
      full: p.background === "full",
      css: `#${s}-row { position: absolute; left: 5%; right: 5%; top: 6%; bottom: ${k.tall ? "26%" : "6%"}; display: flex; gap: ${px(28)}; ${k.tall ? "flex-direction: column; justify-content: flex-end;" : `align-items: center; justify-content: ${lists.length > 1 ? (p.background === "full" ? "center" : "space-between") : { left: "flex-start", right: "flex-end", center: "center" }[p.side as "left"]};`} }
.${s}-card { ${k.card} box-sizing: border-box; width: ${k.tall ? "100%" : p.background === "full" ? "44%" : "32%"}; padding: ${px(38)} ${px(40)}; }
.${s}-card h2 { font-size: ${px(46)}; line-height: 1.15; font-weight: 600; margin-bottom: ${px(22)} !important; ${k.upper} }
.${s}-it { display: flex; align-items: flex-start; gap: ${px(18)}; padding: ${px(11)} 0; font-size: ${px(37)}; line-height: 1.25; }
.${s}-ic { flex: none; width: ${px(40)}; height: ${px(40)}; border-radius: ${k.look === "documentary" ? px(4) : "50%"}; }
.${s}-ic svg { width: 100%; height: 100%; display: block; fill: none; stroke: #fff; stroke-width: 2.6; stroke-linecap: round; stroke-linejoin: round; }`,
      body: `<div id="${s}-row">${lists.map((l, li) => `<div id="${s}-c${li}" class="${s}-card">${l.title ? `<h2 id="${s}-h${li}">${esc(l.title)}</h2>` : ""}${l.items.map((it, i) =>
        `<div id="${s}-i${li}-${i}" class="${s}-it ${s}-l${li}"><span class="${s}-ic" style="background:${glyph[it.mark][1]}"><svg viewBox="0 0 24 24"><path d="${glyph[it.mark][0]}"/></svg></span><span>${esc(it.text)}</span></div>`).join("")}</div>`).join("")}</div>`,
      script: lists.flatMap((_, li) => [k.enter(`#${s}-c${li}`, 0.1 + li * 0.35), k.enter(`.${s}-l${li}`, 0.5 + li * 0.35, { stagger: 0.35 })]),
    });
  },
};

const ytQuote = {
  id: "yt-quote", title: "YouTube: quote or source",
  description: "Big words beside the speaker's face, or a cited source with its key phrases underlined as they are read. Highlights must be exact phrases from the text.",
  props: z.object({
    text: z.string().min(1).max(320).default("This one change saved us ten hours a week."),
    source: z.string().max(80).default(""), highlights: z.array(z.string()).max(4).default(["ten hours a week"]),
    side: z.enum(["left", "right", "bottom"]).default("left"), background: background("footage"), ...Common,
  }),
  render(p: any, ctx: Ctx) {
    const k = kit(p, ctx), { s, px } = k;
    const full = p.background === "full", low = k.tall || p.side === "bottom";
    const m = mark(p.text, p.highlights, `${s}-hl`);
    const size = (p.text.length > 160 ? 44 : p.text.length > 80 ? 56 : 76) * (k.look === "documentary" ? 0.82 : 1);
    const place = full ? "left: 14%; right: 14%; top: 0; bottom: 0; justify-content: center;" : low ? `left: 7%; right: 7%; bottom: ${k.tall ? "26%" : "8%"};` : `${p.side}: 6%; width: 40%; top: 0; bottom: 0; justify-content: center;`;
    return k.build({
      full,
      shade: `linear-gradient(${low ? "0deg" : p.side === "right" ? "270deg" : "90deg"}, rgba(0,0,0,0.78), rgba(0,0,0,0.45) 40%, rgba(0,0,0,0) 72%)`,
      css: `#${s}-box { position: absolute; display: flex; flex-direction: column; ${place} }
#${s}-q { ${k.look === "glass" ? "" : `${k.card} padding: ${px(30)} ${px(38)};`} font-family: ${display}; font-size: ${px(size)}; font-weight: 600; line-height: 1.28; }
#${s}-src { font-size: ${px(30)}; font-weight: 700; letter-spacing: 0.04em; margin-bottom: ${px(18)} !important; ${k.upper} }
.${s}-hl { background: linear-gradient(${accent}, ${accent}) 0 100% / 0% ${px(7)} no-repeat; padding-bottom: ${px(5)}; }`,
      body: `<div id="${s}-box">${p.source ? `<p id="${s}-src">${k.look === "documentary" ? "Source: " : ""}${esc(p.source)}</p>` : ""}<p id="${s}-q">${k.look === "glass" ? `“${m.html}”` : m.html}</p></div>`,
      script: [...(p.source ? [k.enter(`#${s}-src`, 0.1)] : []), k.enter(`#${s}-q`, 0.2),
        ...(m.n ? [`tl.fromTo(".${s}-hl", { backgroundSize: "0% ${px(7)}" }, { backgroundSize: "100% ${px(7)}", duration: ${k.t(0.7)}, ease: "power2.inOut", stagger: ${k.t(0.6)} }, ${k.t(0.9)});`] : [])],
    });
  },
};

const ytNumber = {
  id: "yt-number", title: "YouTube: big number",
  description: "One huge number that counts up, with a short label under it.",
  props: z.object({
    prefix: z.string().max(4).default("$"), value: z.number().default(10000), suffix: z.string().max(8).default(""), decimals: z.number().int().min(0).max(2).default(0),
    label: z.string().max(80).default("saved every month"), background: background("full"), ...Common,
  }),
  render(p: any, ctx: Ctx) {
    const k = kit(p, ctx), { s, px } = k;
    const fmt = (n: number) => `${p.prefix}${n.toLocaleString("en-US", { minimumFractionDigits: p.decimals, maximumFractionDigits: p.decimals })}${p.suffix}`;
    const size = Math.min(230, (k.tall ? 1500 : 2700) / fmt(p.value).length);
    return k.build({
      full: p.background === "full", shade: "rgba(0,0,0,0.55)",
      css: `#${s}-box { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; }
#${s}-n { font-size: ${px(size)}; font-weight: 700; line-height: 1; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
#${s}-l { margin-top: ${px(30)} !important; max-width: 80%; font-size: ${px(48)}; line-height: 1.2; ${k.upper} }`,
      body: `<div id="${s}-box"><p id="${s}-n" class="${s}-d">${esc(fmt(p.value))}</p>${p.label ? `<p id="${s}-l">${esc(p.label)}</p>` : ""}</div>`,
      script: [k.enter(`#${s}-n`, 0.1),
        `const n = { v: 0 }, el = document.getElementById("${s}-n");
tl.fromTo(n, { v: 0 }, { v: ${p.value}, duration: ${k.t(1.2)}, ease: "power3.out", onUpdate: function () { el.textContent = ${js(p.prefix)} + n.v.toLocaleString("en-US", { minimumFractionDigits: ${p.decimals}, maximumFractionDigits: ${p.decimals} }) + ${js(p.suffix)}; } }, ${k.t(0.15)});`,
        ...(p.label ? [k.enter(`#${s}-l`, 0.6)] : [])],
    });
  },
};

const ytCompare = {
  id: "yt-compare", title: "YouTube: before and after",
  description: "Rows with growing bars that compare two to four things, like the old way and the new way.",
  props: z.object({
    title: z.string().max(60).default("Faster"),
    rows: z.array(z.object({ label: z.string().min(1).max(30), value: z.number().min(0), note: z.string().max(40).default("") })).min(2).max(4)
      .default([{ label: "The old way", value: 7, note: "About a week" }, { label: "With AI", value: 1, note: "Same day" }]),
    background: background("full"), ...Common,
  }),
  render(p: any, ctx: Ctx) {
    const k = kit(p, ctx), { s, px } = k;
    const rows = p.rows as { label: string; value: number; note: string }[];
    const max = Math.max(...rows.map((r) => r.value), 1e-9), n = rows.length;
    return k.build({
      full: p.background === "full", shade: "rgba(0,0,0,0.55)",
      css: `#${s}-box { position: absolute; left: 8%; right: 8%; top: 0; bottom: 0; display: flex; flex-direction: column; justify-content: center; gap: ${px(30)}; }
#${s}-h { font-size: ${px(68)}; font-weight: 600; margin-bottom: ${px(14)} !important; ${k.upper} }
.${s}-r { ${k.card} padding: ${px(n > 3 ? 24 : 34)} ${px(44)}; display: ${k.tall ? "block" : "flex"}; align-items: center; }
.${s}-lab { width: ${k.tall ? "auto" : "26%"}; font-size: ${px(40)}; font-weight: 600; }
.${s}-tr { flex: 1; } .${s}-bar { height: ${px(22)}; margin: ${px(10)} 0; border-radius: ${px(k.look === "documentary" ? 2 : 11)}; background: rgba(160,165,180,0.28); }
.${s}-f { height: 100%; border-radius: inherit; } .${s}-no { font-size: ${px(30)}; }`,
      body: `<div id="${s}-box">${p.title ? `<h2 id="${s}-h">${esc(p.title)}</h2>` : ""}${rows.map((r, i) =>
        `<div id="${s}-r${i}" class="${s}-r"><p class="${s}-lab">${esc(r.label)}</p><div class="${s}-tr"><div class="${s}-bar"><div id="${s}-f${i}" class="${s}-f" style="width:${r2(Math.max(1.5, (r.value / max) * 100))}%;background:${i === n - 1 ? accent : "#d4d7e0"}"></div></div>${r.note ? `<p class="${s}-no">${esc(r.note)}</p>` : ""}</div></div>`).join("")}</div>`,
      script: [...(p.title ? [k.enter(`#${s}-h`, 0.1)] : []), ...rows.flatMap((_, i) => [k.enter(`#${s}-r${i}`, 0.35 + i * 0.5),
        `tl.fromTo("#${s}-f${i}", { scaleX: 0, transformOrigin: "0% 50%" }, { scaleX: 1, duration: ${k.t(0.9)}, ease: "power3.out" }, ${k.t(0.6 + i * 0.5)});`])],
    });
  },
};

const ytChapter = {
  id: "yt-chapter", title: "YouTube: chapter",
  description: "A full-screen chapter opener: a small line, a headline that arrives word by word, and a giant faint number behind it.",
  props: z.object({ kicker: z.string().max(40).default("Lesson"), number: z.string().max(3).default("1"), title: z.string().min(1).max(70).default("Start with one small task"), background: background("full"), ...Common }),
  render(p: any, ctx: Ctx) {
    const k = kit(p, ctx), { s, px } = k;
    return k.build({
      full: p.background === "full", shade: "rgba(0,0,0,0.6)",
      css: `#${s}-g { position: absolute; right: 4%; bottom: -8%; font-size: ${px(k.tall ? 800 : 980)}; font-weight: 700; line-height: 1; opacity: 0.1; }
#${s}-box { position: absolute; left: 9%; width: ${k.tall ? "82%" : "62%"}; top: 0; bottom: 0; display: flex; flex-direction: column; justify-content: center; }
#${s}-k { font-size: ${px(32)}; font-weight: 600; letter-spacing: 0.2em; text-transform: uppercase; margin-bottom: ${px(26)} !important; }
#${s}-t { font-size: ${px(108)}; font-weight: 700; line-height: 1.08; letter-spacing: -0.02em; ${k.upper} } .${s}-w { display: inline-block; margin-right: 0.24em; }`,
      body: `${p.number ? `<div id="${s}-g" class="${s}-d" aria-hidden="true" data-layout-ignore><span id="${s}-gn">${esc(p.number)}</span></div>` : ""}<div id="${s}-box"><p id="${s}-k">${esc([p.kicker, p.number].filter(Boolean).join(" "))}</p><h2 id="${s}-t">${p.title.split(/\s+/).map((w: string, i: number) => `<span id="${s}-w${i}" class="${s}-w">${esc(w)}</span>`).join("")}</h2></div>`,
      script: [k.enter(`#${s}-k`, 0.1), k.enter(`.${s}-w`, 0.3, { stagger: 0.1 }),
        ...(p.number ? [`tl.fromTo("#${s}-g", { y: ${Math.round(60 * k.u)} }, { y: 0, duration: ${r2(ctx.durationSec)}, ease: "none" }, 0);`] : [])],
    });
  },
};

const ytLabel = {
  id: "yt-label", title: "YouTube: label",
  description: "A short pill or tag over the footage to name what is on screen. x and y place its centre (0 to 1).",
  props: z.object({ text: z.string().min(1).max(50).default("Custom sales pitches"), x: z.number().min(0.1).max(0.9).default(0.5), y: z.number().min(0.08).max(0.92).default(0.84), ...Common }),
  render(p: any, ctx: Ctx) {
    const k = kit(p, ctx), { s, px } = k;
    const skin = { glass: `background: #fff; color: #14183a; border-radius: ${px(16)};`, documentary: `background: ${accent}; color: #fff; border-radius: ${px(2)};`, solid: `background: var(--color-surface, #1b1e27); color: ${fg}; border-radius: ${px(40)};` }[k.look as "glass"];
    return k.build({
      css: `#${s}-at { position: absolute; left: ${r2(p.x * 100 - 45)}%; width: 90%; top: ${r2(p.y * 100 - 6)}%; height: 12%; display: flex; align-items: center; justify-content: center; }
#${s}-p { ${skin} font-family: ${display}; font-size: ${px(46)}; font-weight: 700; letter-spacing: 0.03em; line-height: 1.1; text-transform: uppercase; text-align: center; padding: ${px(16)} ${px(32)}; box-shadow: 0 ${px(10)} ${px(34)} rgba(0,0,0,0.35); }`,
      body: `<div id="${s}-at"><p id="${s}-p">${esc(p.text)}</p></div>`, script: [k.enter(`#${s}-p`, 0.05)],
    });
  },
};

const ytDate = {
  id: "yt-date", title: "YouTube: date line",
  description: "A year line along the bottom of the footage; a marker slides to the date being talked about.",
  props: z.object({ date: z.string().min(1).max(24).default("12 Oct 2023"), from: z.number().int().default(2018), to: z.number().int().default(2028), at: z.number().default(2023.8).describe("where the marker stops, as a year (2023.8 = October 2023)"), ...Common }),
  render(p: any, ctx: Ctx) {
    const k = kit(p, ctx), { s, px } = k;
    const span = Math.max(1, p.to - p.from), n = Math.min(k.tall ? 4 : 6, span + 1);
    const ticks = Array.from({ length: n }, (_, i) => Math.round(p.from + (span * i) / (n - 1 || 1)));
    const at = Math.max(0, Math.min(1, (p.at - p.from) / span));
    const end = r2(11 + at * 78);
    return k.build({
      shade: "linear-gradient(0deg, rgba(0,0,0,0.88), rgba(0,0,0,0.5) 20%, rgba(0,0,0,0) 38%)",
      css: `#${s}-line { position: absolute; left: 4%; right: 4%; bottom: ${px(110)}; height: ${px(4)}; background: rgba(255,255,255,0.8); }
.${s}-tk { position: absolute; bottom: ${px(48)}; width: ${px(140)}; margin-left: ${px(-70)}; text-align: center; font-size: ${px(28)}; font-weight: 600; }
#${s}-m { position: absolute; left: 11%; bottom: ${px(95)}; width: 0; height: ${px(34)}; }
#${s}-dot { position: absolute; left: ${px(-17)}; top: 0; width: ${px(34)}; height: ${px(34)}; border-radius: 50%; background: #fff; }
#${s}-dt { position: absolute; left: ${px(-220)}; width: ${px(440)}; bottom: ${px(60)}; display: flex; justify-content: center; }
#${s}-dt p { background: ${accent}; color: #fff; font-family: ${display}; font-weight: 700; font-size: ${px(50)}; line-height: 1.1; padding: ${px(8)} ${px(22)}; border-radius: ${px(k.look === "documentary" ? 2 : 16)}; white-space: nowrap; ${k.upper} }`,
      body: `<div id="${s}-line"></div>${ticks.map((y, i) => `<p id="${s}-k${i}" class="${s}-tk" style="left:${r2(11 + ((y - p.from) / span) * 78)}%">${y}</p>`).join("")}<div id="${s}-m"><div id="${s}-dot"></div><div id="${s}-dt"><p id="${s}-dp">${esc(p.date)}</p></div></div>`,
      script: [`tl.fromTo("#${s}-line", { scaleX: 0, transformOrigin: "0% 50%" }, { scaleX: 1, duration: ${k.t(0.6)}, ease: "power2.out" }, 0.05);`,
        `tl.fromTo("#${s}-m", { x: 0 }, { x: ${Math.round(((end - 11) / 100) * ctx.width)}, duration: ${k.t(1.1)}, ease: "power3.inOut" }, ${k.t(0.3)});`, k.enter(`#${s}-dp`, 0.9)],
    });
  },
};

const Pt = { x: z.number().min(0).max(1), y: z.number().min(0).max(1) };
const ytMap = {
  id: "yt-map", title: "YouTube: map",
  description: "A tilted map the camera pushes into: pins drop and a route draws between them. Give assetId a map image you have the right to use; without one it draws a plain grid. Pin x and y are 0 to 1 on the map.",
  props: z.object({
    assetId: z.string().default(""), title: z.string().max(40).default("The route"),
    pins: z.array(z.object({ ...Pt, label: z.string().min(1).max(24) })).max(6).default([{ x: 0.25, y: 0.62, label: "Start" }, { x: 0.7, y: 0.4, label: "Finish" }]),
    route: z.boolean().default(true).describe("draw a line from pin to pin"), tilt: z.number().min(0).max(55).default(32), ...Common,
  }),
  render(p: any, ctx: Ctx) {
    const k = kit(p, ctx), { s, px } = k;
    const pins = p.pins as { x: number; y: number; label: string }[], W = ctx.width, H = ctx.height;
    const pts = pins.map((q) => [Math.round(q.x * W), Math.round(q.y * H)]);
    const d = pts.map(([x, y], i) => i ? `Q${Math.round((pts[i - 1][0] + x) / 2)} ${Math.round(Math.min(pts[i - 1][1], y) - H * 0.12)} ${x} ${y}` : `M${x} ${y}`).join(" ");
    const draw = p.route && pins.length > 1;
    return k.build({
      full: true,
      css: `#${s}-cam { position: absolute; inset: 0; perspective: ${Math.round(Math.max(W, H) * 1.1)}px; overflow: hidden; }
#${s}-pl { position: absolute; inset: 0; ${p.assetId ? `background: url("${esc(ctx.assetSrc(p.assetId))}") center / cover;` : `background: repeating-linear-gradient(0deg, rgba(255,255,255,0.14) 0 ${px(2)}, transparent ${px(2)} ${px(72)}), repeating-linear-gradient(90deg, rgba(255,255,255,0.14) 0 ${px(2)}, transparent ${px(2)} ${px(72)}), color-mix(in srgb, ${accent} 9%, #10121a);`} }
#${s}-pl svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.${s}-pin { position: absolute; width: ${px(320)}; margin-left: ${px(-160)}; margin-top: ${px(-92)}; display: flex; flex-direction: column; align-items: center; gap: ${px(12)}; }
.${s}-pin p { background: ${k.look === "glass" ? "#ffffff" : "#111114"}; color: ${k.look === "glass" ? "#14183a" : "#ffffff"}; font-size: ${px(34)}; font-weight: 700; line-height: 1.1; padding: ${px(9)} ${px(18)}; border-radius: ${px(k.look === "documentary" ? 2 : 12)}; ${k.upper} }
.${s}-pt { width: ${px(26)}; height: ${px(26)}; border-radius: 50%; background: ${accent}; border: ${px(5)} solid #fff; }
#${s}-v { position: absolute; inset: 0; background: radial-gradient(90% 85% at 50% 52%, transparent 45%, rgba(0,0,0,0.8)); }
#${s}-h { position: absolute; left: 6%; top: 7%; font-size: ${px(70)}; font-weight: 700; color: #fff; text-shadow: 0 ${px(4)} ${px(20)} rgba(0,0,0,0.8); ${k.upper} }`,
      body: `<div id="${s}-cam"><div id="${s}-pl"><div id="${s}-v"></div>${draw ? `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path id="${s}-rt" d="${d}" pathLength="1" fill="none" stroke="${accent}" stroke-width="${Math.round(9 * k.u)}" stroke-linecap="round" stroke-dasharray="1" /></svg>` : ""}${pins.map((q, i) => `<div class="${s}-pin" style="left:${r2(q.x * 100)}%;top:${r2(q.y * 100)}%"><p id="${s}-p${i}">${esc(q.label)}</p><div id="${s}-o${i}" class="${s}-pt"></div></div>`).join("")}</div></div>${p.title ? `<h2 id="${s}-h">${esc(p.title)}</h2>` : ""}`,
      script: [`tl.fromTo("#${s}-pl", { rotationX: ${k.tall ? r2(p.tilt * 0.5) : p.tilt}, scale: 1.36 }, { rotationX: ${k.tall ? r2(p.tilt * 0.5) : p.tilt}, scale: 1.5, duration: ${r2(ctx.durationSec)}, ease: "none" }, 0);`,
        ...(p.title ? [k.enter(`#${s}-h`, 0.1)] : []),
        ...(draw ? [`tl.fromTo("#${s}-rt", { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: ${k.t(1.4)}, ease: "power2.inOut" }, ${k.t(0.6)});`] : []),
        ...pins.flatMap((_, i) => { const at = 0.4 + (pins.length > 1 ? (i * 1.4) / (pins.length - 1) : 0); return [`tl.fromTo("#${s}-o${i}", { scale: 0 }, { scale: 1, duration: 0.35, ease: "back.out(2)" }, ${k.t(at)});`, k.enter(`#${s}-p${i}`, at + 0.1)]; })],
    });
  },
};

const ytMedia = {
  id: "yt-media", title: "YouTube: picture or clip",
  description: "One of your photos or clips as b-roll: full screen, on a floating card or in a browser window, with a slow push-in and an optional colour grade. Set assetId to an uploaded picture or video (its sound stays off).",
  props: z.object({
    assetId: z.string().default("").describe("id of a picture or video from Media"), frame: z.enum(["full", "card", "browser"]).default("card"),
    grade: z.enum(["none", "mono", "tint"]).default("none").describe("mono = black and white, tint = black and white in the accent colour"), caption: z.string().max(60).default(""), ...Common,
  }),
  render(p: any, ctx: Ctx) {
    const k = kit(p, ctx), { s, px } = k;
    const src = p.assetId ? esc(ctx.assetSrc(p.assetId)) : "", full = p.frame === "full";
    const filter = p.grade === "none" ? "" : "filter: grayscale(1) contrast(1.12);";
    const media = !src ? `<p id="${s}-e">Choose a picture or clip</p>` : /\.(mp4|mov|webm|mkv|m4v)$/i.test(src)
      ? `<video id="${s}-m" class="clip" src="${src}" data-start="0" data-duration="${r2(ctx.durationSec)}" muted playsinline></video>` : `<img id="${s}-m" src="${src}" alt="">`;
    return k.build({
      full: true,
      css: `#${s}-f { position: absolute; ${full ? "inset: 0;" : `left: ${k.tall ? 6 : 14}%; right: ${k.tall ? 6 : 14}%; top: ${k.tall ? 28 : 11}%; bottom: ${k.tall ? 36 : 17}%; ${k.card} padding: ${px(p.frame === "browser" ? 60 : 16)} ${px(16)} ${px(16)};`} box-sizing: border-box; }
#${s}-v { position: relative; width: 100%; height: 100%; overflow: hidden; border-radius: ${full ? 0 : px(k.look === "documentary" ? 2 : 20)}; background: #22252e; }
#${s}-z { position: absolute; inset: 0; display: grid; place-items: center; } #${s}-m { width: 100%; height: 100%; object-fit: cover; ${filter} }
#${s}-e { font-size: ${px(40)}; color: #fff; }
#${s}-tn { position: absolute; inset: 0; background: ${accent}; mix-blend-mode: multiply; opacity: 0.75; }
#${s}-vg { position: absolute; inset: 0; background: radial-gradient(90% 90% at 50% 50%, transparent 55%, rgba(0,0,0,0.6)); }
#${s}-bar { position: absolute; left: ${px(30)}; top: ${px(20)}; display: flex; gap: ${px(11)}; } #${s}-bar i { width: ${px(19)}; height: ${px(19)}; border-radius: 50%; background: rgba(150,155,170,0.8); }
#${s}-ca { position: absolute; left: 8%; right: 8%; bottom: ${k.tall ? "28%" : "5%"}; text-align: center; font-family: ${display}; font-weight: 700; font-size: ${px(44)}; text-shadow: 0 ${px(3)} ${px(18)} rgba(0,0,0,0.9); ${k.upper} }`,
      body: `<div id="${s}-f">${p.frame === "browser" ? `<div id="${s}-bar"><i></i><i></i><i></i></div>` : ""}<div id="${s}-v"><div id="${s}-z">${media}</div>${p.grade === "tint" ? `<div id="${s}-tn"></div>` : ""}${full && k.look === "documentary" ? `<div id="${s}-vg"></div>` : ""}</div></div>${p.caption ? `<p id="${s}-ca">${esc(p.caption)}</p>` : ""}`,
      script: [...(full ? [] : [k.enter(`#${s}-f`, 0.05)]), `tl.fromTo("#${s}-z", { scale: 1 }, { scale: 1.1, duration: ${r2(ctx.durationSec)}, ease: "none" }, 0);`, ...(p.caption ? [k.enter(`#${s}-ca`, 0.5)] : [])],
    });
  },
};

export const YOUTUBE_GRAPHICS = [ytList, ytQuote, ytNumber, ytCompare, ytChapter, ytLabel, ytDate, ytMap, ytMedia];
