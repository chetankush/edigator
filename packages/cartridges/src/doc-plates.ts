// Documentary picture scenes: real imagery you supply (satellite and aerial plates, archive photos, a record page) with the
// graphics drawn on top of it. Grammar borrowed from three Lemo-Opuscar styles: Satellite Briefing (a zoom from orbit to the
// ground with thin measurement lines), Visual Investigation (greyscale evidence with one red mark) and Broadcast News Package
// (one fact per screen under a strap). Deterministic: no Math.random.
import { z } from "zod";
import { type Ctx, esc, r2, scene } from "./util.ts";

const mono = `ui-monospace, "IBM Plex Mono", Menlo, monospace`;
const display = "var(--font-display, var(--font-body, Inter)), Inter, sans-serif";
const comma = (v: number) => Math.round(v).toLocaleString("en-US");

function kit(ctx: Ctx, bgc: string) {
  const s = ctx.shotId, d = r2(ctx.durationSec), u = Math.min(ctx.width, ctx.height) / 1080;
  const px = (n: number) => `${Math.round(n * u)}px`;
  const t = (f: number) => r2(Math.min(f, d * 0.5));
  const out = r2(Math.max(d * 0.6, d - 0.2));
  const build = (o: { css: string; body: string; script: string[] }) => scene(ctx, {
    css: `#${s}-all { position: absolute; inset: 0; background: ${bgc}; overflow: hidden; font-family: ${display}; color: #eceae4; }
#${s}-all p, #${s}-all h2 { margin: 0; }
${o.css}`,
    body: `<div id="${s}-wrap" class="clip" data-start="0" data-duration="${d}" data-layout-allow-overlap data-layout-allow-overflow><div id="${s}-all">${o.body}</div></div>`,
    script: `${o.script.join("\n")}\ntl.fromTo("#${s}-all", { opacity: 1 }, { opacity: 0, duration: 0.2, ease: "power1.in", immediateRender: false }, ${out});`,
  });
  return { s, d, u, px, t, build, W: ctx.width, H: ctx.height };
}
const flash = (s: string) => `tl.fromTo("#${s}-fl", { opacity: 0.85 }, { opacity: 0, duration: 0.14, ease: "power1.out" }, 0);`;

// ---- doc-satellite: Satellite Briefing ----------------------------------------------------------------

const docSatellite = {
  id: "doc-satellite", title: "Documentary: satellite dive",
  description: "A continuous zoom from orbit to the ground through real image plates (give them widest first), graded down to grey, with a lock-on reticle, an amber reading, an altitude readout and an imagery credit.",
  props: z.object({
    plates: z.array(z.string()).min(1).max(6).default([]).describe("asset ids of images, widest first"),
    place: z.string().max(40).default("WASHINGTON, D.C."), coords: z.string().max(40).default("38.8951° N   77.0364° W"),
    label: z.string().max(40).default("TOTAL PUBLIC DEBT OUTSTANDING"), reading: z.string().max(24).default("$40.83 trillion"), note: z.string().max(60).default("Treasury, Dec 7, 2026"),
    altFrom: z.number().default(35786), altTo: z.number().default(2), credit: z.string().max(80).default("Imagery: NASA Blue Marble · USGS National Map"),
    focusX: z.number().min(0).max(1).default(0.5), focusY: z.number().min(0).max(1).default(0.5),
  }),
  render(p: any, ctx: Ctx) {
    const k = kit(ctx, "#05070a"), { s, px, d } = k;
    const ids = p.plates as string[], n = ids.length;
    const seg = d / n;
    const fx = Math.round(p.focusX * 100), fy = Math.round(p.focusY * 100);
    const cx = Math.round(p.focusX * k.W), cy = Math.round(p.focusY * k.H);
    const layers = ids.map((id, i) => `<img class="${s}-pl" id="${s}-p${i}" src="${esc(ctx.assetSrc(id))}" alt="" style="filter:grayscale(${i === 0 ? 0.15 : i === 1 ? 0.55 : 0.92}) contrast(1.12) brightness(${i === 0 ? 1.1 : 0.9});">`).join("");
    const R = Math.round(110 * k.u), L = Math.round(34 * k.u);
    const br = (sx: number, sy: number) => `M${cx + sx * R} ${cy + sy * (R - L)}V${cy + sy * R}H${cx + sx * (R - L)}`;
    const script: string[] = [];
    ids.forEach((_, i) => {
      const a = r2(i * seg), b = r2((i + 1) * seg);
      // each plate grows while the next one opens through a feathered circle at the focus
      script.push(`tl.fromTo("#${s}-p${i}", { scale: 1 }, { scale: ${i === n - 1 ? 1.45 : 2.6}, duration: ${r2(i === n - 1 ? seg : seg * 1.12)}, ease: ${i === n - 1 ? '"none"' : '"power2.in"'}, transformOrigin: "${fx}% ${fy}%" }, ${a});`);
      if (i > 0) script.push(`{ const o = { r: 0 }, el = document.getElementById("${s}-p${i}"); tl.fromTo(o, { r: 0 }, { r: 120, duration: ${r2(seg * 0.5)}, ease: "power2.inOut", onUpdate: function () { const m = "radial-gradient(circle at ${fx}% ${fy}%, #000 " + (o.r * 0.7) + "%, transparent " + o.r + "%)"; el.style.webkitMaskImage = m; el.style.maskImage = m; } }, ${r2(a - seg * 0.35)}); tl.fromTo("#${s}-p${i}", { opacity: 0 }, { opacity: 1, duration: 0.01 }, ${r2(a - seg * 0.35)}); }`);
    });
    script.push(`{ const o = { v: ${p.altFrom} }, el = document.getElementById("${s}-alt"); tl.to(o, { v: ${p.altTo}, duration: ${r2(d * 0.92)}, ease: "power3.inOut", onUpdate: function () { const v = o.v; el.textContent = "ALT  " + (v >= 100 ? Math.round(v).toLocaleString("en-US") + " km" : v >= 1 ? v.toFixed(1) + " km" : Math.round(v * 1000) + " m"); } }, 0); }`);
    // The reading sits on the side away from the target (below it when tall), so it never covers the reticle,
    // and the place name and altitude stack on the left when tall so a long name can't run into the altitude.
    const tall = k.H > k.W, readLeft = !tall && p.focusX > 0.5;
    const ax = tall ? cx : Math.round(readLeft ? k.W * 0.38 : k.W * 0.62), ay = Math.round(k.H * (tall ? 0.6 : 0.54));
    const leader = tall ? `M${cx} ${cy + R + Math.round(14 * k.u)} V${ay}` : `M${cx + (readLeft ? -1 : 1) * (R + Math.round(14 * k.u))} ${cy} H${ax} V${ay}`;
    script.push(`tl.fromTo("#${s}-ret", { opacity: 0, scale: 1.7 }, { opacity: 1, scale: 1, duration: 0.3, ease: "back.out(2.2)", svgOrigin: "${cx} ${cy}" }, ${r2(d * 0.5)});`);
    script.push(`tl.fromTo("#${s}-leader", { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.5, ease: "power2.out" }, ${r2(d * 0.56)});`);
    script.push(`tl.fromTo("#${s}-read", { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.4, ease: "power2.out" }, ${r2(d * 0.6)});`);
    script.push(`tl.fromTo("#${s}-top", { opacity: 0 }, { opacity: 1, duration: 0.3 }, 0.1);`);
    return k.build({
      css: `.${s}-pl { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
#${s}-shade { position: absolute; inset: 0; background: radial-gradient(ellipse 120% 95% at 50% 48%, transparent 45%, rgba(0,0,0,0.72)), linear-gradient(90deg, rgba(0,0,0,0.42), transparent 45%, rgba(0,0,0,0.3)); }
#${s}-svg { position: absolute; inset: 0; width: 100%; height: 100%; }
#${s}-hud { position: absolute; left: ${px(72)}; right: ${px(72)}; top: ${px(tall ? 230 : 60)}; display: flex; flex-direction: ${tall ? "column" : "row"}; justify-content: space-between; align-items: flex-start; gap: ${px(tall ? 18 : 60)}; }
#${s}-top { font-family: ${mono}; font-size: ${px(30)}; letter-spacing: 0.12em; line-height: 1.5; text-shadow: 0 0 ${px(14)} #000; min-width: 0; }
#${s}-top b { display: block; font-size: ${px(40)}; letter-spacing: 0.08em; }
#${s}-alt { flex: none; font-family: ${mono}; font-size: ${px(32)}; letter-spacing: 0.1em; text-shadow: 0 0 ${px(14)} #000; margin-top: ${px(4)}; }
#${s}-read { position: absolute; ${tall ? `left: ${px(72)}; right: ${px(72)}` : readLeft ? `right: 62%; width: 34%` : `left: 62%; width: 34%`}; top: ${tall ? 60 : 54}%; box-sizing: border-box; text-align: left; opacity: 0; background: rgba(5,7,10,0.72); padding: ${px(26)} ${px(34)}; border-left: ${px(5)} solid #ffbe55; }
#${s}-read small { display: block; font-family: ${mono}; font-size: ${px(30)}; letter-spacing: 0.12em; color: #fff; text-shadow: 0 0 ${px(12)} #000; }
#${s}-read strong { display: block; font-size: ${px(112)}; font-weight: 300; line-height: 1.05; color: #ffbe55; margin: ${px(6)} 0; text-shadow: 0 0 ${px(26)} rgba(0,0,0,0.9); }
#${s}-read em { display: block; font-style: normal; font-family: ${mono}; font-size: ${px(30)}; color: #d8d6d0; text-shadow: 0 0 ${px(12)} #000; }
#${s}-cr { position: absolute; left: ${px(72)}; bottom: ${px(48)}; font-family: ${mono}; font-size: ${px(28)}; letter-spacing: 0.06em; color: #c9c7c1; text-shadow: 0 0 ${px(10)} #000; }`,
      body: `${layers}<div id="${s}-shade"></div>
<svg id="${s}-svg" viewBox="0 0 ${k.W} ${k.H}"><g id="${s}-ret" fill="none" stroke="#f2f5f6" stroke-width="${Math.max(2, Math.round(2.4 * k.u))}"><path d="${br(-1, -1)} ${br(1, -1)} ${br(-1, 1)} ${br(1, 1)}"/><circle cx="${cx}" cy="${cy}" r="${Math.round(7 * k.u)}" fill="#f2f5f6"/></g>
<path id="${s}-leader" d="${leader}" pathLength="1" stroke-dasharray="1" stroke="#f2f5f6" stroke-width="${Math.max(2, Math.round(2.2 * k.u))}" stroke-linecap="butt" fill="none"/></svg>
<div id="${s}-hud"><p id="${s}-top"><b>${esc(p.place)}</b>${esc(p.coords)}</p><p id="${s}-alt">ALT  ${comma(p.altFrom)} km</p></div>
<div id="${s}-read"><small>${esc(p.label)}</small><strong>${esc(p.reading)}</strong><em>${esc(p.note)}</em></div><p id="${s}-cr">${esc(p.credit)}</p>`,
      script,
    });
  },
};

// ---- doc-evidence: Visual Investigation ---------------------------------------------------------------

type Box = { x: number; y: number; w: number; h: number };
/** Where the photo and the text column sit, as fractions of the frame, for each layout and shape. */
export function evidenceBoxes(layout: "panel" | "full" | "cutout", left: boolean, tall: boolean): { photo: Box; col: Box } {
  if (tall) return {
    photo: layout === "full" ? { x: 0, y: 0, w: 1, h: 1 } : layout === "cutout" ? { x: 0.08, y: 0.17, w: 0.84, h: 0.38 } : { x: 0.06, y: 0.16, w: 0.88, h: 0.4 },
    col: { x: 0.07, y: layout === "full" ? 0.6 : 0.59, w: 0.86, h: 0.32 },
  };
  if (layout === "full") return { photo: { x: 0, y: 0, w: 1, h: 1 }, col: { x: left ? 0.06 : 0.56, y: 0.11, w: 0.38, h: 0.78 } };
  if (layout === "cutout") return { photo: { x: left ? 0.06 : 0.42, y: 0.14, w: 0.52, h: 0.72 }, col: { x: left ? 0.64 : 0.06, y: 0.11, w: 0.3, h: 0.78 } };
  return { photo: { x: left ? 0.045 : 0.395, y: 0.11, w: 0.56, h: 0.78 }, col: { x: left ? 0.645 : 0.045, y: 0.11, w: 0.31, h: 0.78 } };
}

/**
 * The red ring, in fractions of the photo: inside the photo, clear of the top tag strip, and never across the text
 * (full-bleed layouts put the text on the photo). rx is a share of the photo's width; ry makes it a circle on screen.
 */
export function placeMark(m: { x: number; y: number; r: number }, photo: Box, col: Box, W: number, H: number) {
  const asp = (photo.w * W) / (photo.h * H), pad = 0.03, top = photo.y === 0 ? 0.12 : pad;
  let rx = Math.min(m.r, 0.45, (0.9 - top) / 2 / asp), x = m.x, y = m.y;
  const onPhoto = col.x < photo.x + photo.w && col.x + col.w > photo.x && col.y < photo.y + photo.h && col.y + col.h > photo.y;
  if (onPhoto) {
    // the free part of the photo: beside the column when wide, above it when tall
    const c = { x: (col.x - photo.x) / photo.w, y: (col.y - photo.y) / photo.h, w: col.w / photo.w, h: col.h / photo.h };
    if (H > W) { rx = Math.min(rx, (c.y - pad - top) / 2 / asp); y = Math.min(y, c.y - pad - rx * asp); }
    else if (c.x > 0.5) { rx = Math.min(rx, (c.x - 2 * pad) / 2); x = Math.min(x, c.x - pad - rx); }
    else { const r = c.x + c.w; rx = Math.min(rx, (1 - r - 2 * pad) / 2); x = Math.max(x, r + pad + rx); }
  }
  const ry = rx * asp;
  x = Math.min(Math.max(x, rx + pad), 1 - rx - pad);
  y = Math.min(Math.max(y, ry + top), 1 - ry - pad);
  return { x: r2(x), y: r2(y), rx: r2(rx), ry: r2(ry) };
}

const docEvidence = {
  id: "doc-evidence", title: "Documentary: archive photo as evidence",
  description: "An archive photograph with one red ring drawn on it, a source tag, a timestamp and one finding in large type. panel: greyscale photo beside the text; full: the photo fills the frame with the text over a dark side; cutout: a colour print with a white border on the page colour (light looks). The ring is kept clear of the text.",
  props: z.object({
    assetId: z.string().default(""), tag: z.string().max(48).default("PHOTO · LIBRARY OF CONGRESS"), stamp: z.string().max(40).default(""),
    heading: z.string().max(70).default("The finding"), sub: z.string().max(110).default(""),
    markX: z.number().min(0).max(1).default(0.5), markY: z.number().min(0).max(1).default(0.5), markR: z.number().min(0).max(0.4).default(0.12), mark: z.boolean().default(true),
    side: z.enum(["left", "right"]).default("left"), layout: z.enum(["panel", "full", "cutout"]).default("panel"), pan: z.number().min(-1).max(1).default(0.4),
  }),
  render(p: any, ctx: Ctx) {
    const cut = p.layout === "cutout", full = p.layout === "full";
    const k = kit(ctx, cut ? "var(--color-bg, #efe8da)" : "#0b0c0e"), { s, px, d } = k;
    const left = p.side === "left", tall = k.H > k.W;
    const src = p.assetId ? esc(ctx.assetSrc(p.assetId)) : "";
    const { photo, col } = evidenceBoxes(p.layout, left, tall);
    const m = placeMark({ x: p.markX, y: p.markY, r: p.markR }, photo, col, k.W, k.H);
    const pct = (v: number) => `${r2(v * 100)}%`;
    const fg = cut ? "var(--color-fg, #1d1b18)" : "#ecebe5", red = "#ff4a2e";
    const dim = tall ? "linear-gradient(0deg, rgba(5,6,8,0.94) 0%, rgba(5,6,8,0.7) 38%, transparent 62%)" : `linear-gradient(${left ? 90 : 270}deg, rgba(5,6,8,0.92) 0%, rgba(5,6,8,0.55) 38%, transparent 70%)`;
    return k.build({
      css: `#${s}-all { color: ${fg}; }
#${s}-dim { position: absolute; inset: 0; background: ${dim}, radial-gradient(ellipse 120% 100% at 50% 50%, transparent 55%, rgba(0,0,0,0.6)); }
#${s}-photo { position: absolute; left: ${pct(photo.x)}; top: ${pct(photo.y)}; width: ${pct(photo.w)}; height: ${pct(photo.h)}; box-sizing: border-box; background: ${cut ? "#fbfaf6" : "#141619"}; ${full ? "" : cut ? `box-shadow: 0 ${px(18)} ${px(44)} rgba(0,0,0,0.3); transform: rotate(${left ? -1.6 : 1.6}deg);` : "border: 1px solid #2e3238;"} }
#${s}-pin { position: absolute; inset: ${cut ? px(16) : "0"}; overflow: hidden; }
#${s}-img { position: absolute; inset: -4%; width: 108%; height: 108%; object-fit: cover; filter: ${cut ? "saturate(1.05) contrast(1.06)" : "grayscale(1) contrast(1.22) brightness(0.94)"}; }
#${s}-mk { position: absolute; inset: 0; width: 100%; height: 100%; }
#${s}-tag { position: absolute; ${tall ? "left: 7%; top: 12%" : `${left ? "left" : "right"}: ${full ? 6 : 4.5}%; top: ${full ? 7 : 5.6}%`}; z-index: 2; font-family: ${mono}; font-size: ${px(28)}; letter-spacing: 0.08em; color: ${fg}; display: flex; align-items: center; gap: ${px(14)}; ${full ? `text-shadow: 0 0 ${px(10)} #000;` : ""} }
#${s}-tag i { width: ${px(12)}; height: ${px(24)}; background: ${red}; display: block; }
#${s}-col { position: absolute; left: ${pct(col.x)}; top: ${pct(col.y)}; width: ${pct(col.w)}; height: ${pct(col.h)}; display: flex; flex-direction: column; justify-content: ${tall ? "flex-start" : "center"}; gap: ${px(26)}; }
#${s}-st { font-family: ${mono}; font-size: ${px(34)}; color: ${cut ? fg : red}; letter-spacing: 0.1em; ${cut ? `align-self: flex-start; background: var(--color-accent, #ffd400); padding: ${px(4)} ${px(12)};` : ""} }
#${s}-hd { font-size: ${px(tall ? 84 : full ? 96 : 76)}; font-weight: ${cut ? 800 : 700}; line-height: 1.06; letter-spacing: -0.01em; overflow-wrap: break-word; }
#${s}-sb { font-size: ${px(34)}; line-height: 1.3; color: ${cut ? "color-mix(in srgb, var(--color-fg, #1d1b18) 72%, transparent)" : "#a2a7ae"}; }
#${s}-fl { position: absolute; inset: 0; background: #fff; opacity: 0; }`,
      body: `<div id="${s}-photo"><div id="${s}-pin">${src ? `<img id="${s}-img" src="${src}" alt="">` : ""}${full ? `<div id="${s}-dim"></div>` : ""}
${p.mark ? `<svg id="${s}-mk" viewBox="0 0 1000 1000" preserveAspectRatio="none"><ellipse id="${s}-ring" cx="${Math.round(m.x * 1000)}" cy="${Math.round(m.y * 1000)}" rx="${Math.round(m.ry * 1000)}" ry="${Math.round(m.rx * 1000)}" pathLength="1" stroke-dasharray="1" fill="none" stroke="${red}" stroke-width="5" vector-effect="non-scaling-stroke" transform="rotate(-90 ${Math.round(m.x * 1000)} ${Math.round(m.y * 1000)})"/></svg>` : ""}</div></div>
<p id="${s}-tag"><i></i>${esc(p.tag)}</p>
<div id="${s}-col">${p.stamp ? `<p id="${s}-st">${esc(p.stamp)}</p>` : ""}<h2 id="${s}-hd">${esc(p.heading)}</h2>${p.sub ? `<p id="${s}-sb">${esc(p.sub)}</p>` : ""}</div><div id="${s}-fl"></div>`,
      script: [
        flash(s),
        `tl.fromTo("#${s}-img", { x: ${r2(p.pan * -30)}, scale: 1 }, { x: ${r2(p.pan * 30)}, scale: 1.06, duration: ${d}, ease: "none" }, 0);`,
        p.mark ? `tl.fromTo("#${s}-ring", { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.55, ease: "power3.out" }, ${k.t(0.7)});` : "",
        `tl.fromTo("#${s}-hd", { opacity: 0 }, { opacity: 1, duration: 0.1 }, ${k.t(0.25)});`,
        p.stamp ? `tl.fromTo("#${s}-st", { opacity: 0 }, { opacity: 1, duration: 0.1 }, 0.1);` : "",
        p.sub ? `tl.fromTo("#${s}-sb", { opacity: 0 }, { opacity: 1, duration: 0.1 }, ${k.t(0.55)});` : "",
        `tl.fromTo("#${s}-tag", { opacity: 0 }, { opacity: 1, duration: 0.1 }, 0.05);`,
      ].filter(Boolean),
    });
  },
};

// ---- doc-record: a typeset record page with one highlighted line -----------------------------------

const docRecord = {
  id: "doc-record", title: "Documentary: record page, one line highlighted",
  description: "A typeset page of a public record (labelled as a transcription) with one line highlighted in red as if marked with a pen.",
  props: z.object({
    title: z.string().max(60).default("Debt to the Penny"), source: z.string().max(70).default("U.S. TREASURY · FISCAL DATA"), date: z.string().max(40).default("RECORD DATE  2026-12-07"),
    rows: z.array(z.object({ k: z.string().max(46), v: z.string().max(24) })).min(2).max(5).default([
      { k: "Debt held by the public", v: "33,054,156,790,911" }, { k: "Intragovernmental holdings", v: "7,772,682,459,943" }, { k: "Total public debt outstanding", v: "40,826,839,250,853" }]),
    highlight: z.number().int().min(0).max(4).default(2), foot: z.string().max(80).default("Transcription of the published table"),
  }),
  render(p: any, ctx: Ctx) {
    const k = kit(ctx, "#0b0c0e"), { s, px, d } = k;
    const tall = k.H > k.W;
    const rows = (p.rows as { k: string; v: string }[]).map((r, i) => `<div class="${s}-r${i === p.highlight ? " hot" : ""}" id="${s}-r${i}"><span>${esc(r.k)}</span><b>${esc(r.v)}</b>${i === p.highlight ? `<u id="${s}-hl"></u>` : ""}</div>`).join("");
    return k.build({
      // centred by a flex box, not a CSS transform, because GSAP moves the page
      css: `#${s}-ctr { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; }
#${s}-pg { position: relative; box-sizing: border-box; width: ${tall ? "88%" : px(1360)}; max-width: 92%; padding: ${px(tall ? 52 : 64)} ${px(tall ? 48 : 72)}; background: #e4e0d4; color: #1d1d1b; box-shadow: 0 ${px(30)} ${px(90)} rgba(0,0,0,0.65); }
#${s}-src { font-family: ${mono}; font-size: ${px(28)}; letter-spacing: 0.1em; color: #5b574c; }
#${s}-tt { font-size: ${px(tall ? 68 : 78)}; font-weight: 800; margin: ${px(8)} 0 ${px(6)}; letter-spacing: -0.01em; line-height: 1.05; }
#${s}-dt { font-family: ${mono}; font-size: ${px(30)}; letter-spacing: 0.08em; color: #3d3a32; padding-bottom: ${px(26)}; border-bottom: 2px solid #1d1d1b; margin-bottom: ${px(12)}; }
.${s}-r { position: relative; display: flex; ${tall ? "flex-direction: column; gap: " + px(6) + ";" : "justify-content: space-between; align-items: baseline; gap: " + px(30) + ";"} padding: ${px(20)} ${px(10)}; font-size: ${px(tall ? 38 : 44)}; border-bottom: 1px solid #b9b5a8; }
.${s}-r span, .${s}-r b { position: relative; z-index: 1; }
.${s}-r b { font-family: ${mono}; font-weight: 600; font-size: ${px(46)}; white-space: nowrap; }
.${s}-r u { position: absolute; left: ${px(-8)}; top: ${px(6)}; bottom: ${px(6)}; width: calc(100% + ${px(16)}); background: rgba(255,74,46,0.6); mix-blend-mode: multiply; transform-origin: 0 50%; text-decoration: none; }
#${s}-ft { margin-top: ${px(24)}; font-family: ${mono}; font-size: ${px(28)}; color: #5b574c; letter-spacing: 0.06em; }
#${s}-fl { position: absolute; inset: 0; background: #fff; opacity: 0; }`,
      body: `<div id="${s}-ctr"><div id="${s}-pg"><p id="${s}-src">${esc(p.source)}</p><h2 id="${s}-tt">${esc(p.title)}</h2><p id="${s}-dt">${esc(p.date)}</p>${rows}<p id="${s}-ft">${esc(p.foot)}</p></div></div><div id="${s}-fl"></div>`,
      script: [
        flash(s),
        `tl.fromTo("#${s}-pg", { y: 14, scale: 0.985 }, { y: 0, scale: 1.0, duration: 0.5, ease: "power2.out" }, 0);`,
        `tl.fromTo("#${s}-pg", { rotation: -0.4 }, { rotation: 0.4, duration: ${d}, ease: "none" }, 0);`,
        `tl.fromTo("#${s}-hl", { scaleX: 0 }, { scaleX: 1, duration: 0.55, ease: "power2.inOut" }, ${k.t(0.9)});`,
      ],
    });
  },
};

// ---- doc-news: Broadcast News Package ---------------------------------------------------------------

const docNews = {
  id: "doc-news", title: "Documentary: news package board",
  description: "One fact per screen: two values on ink cards (before and after), a change badge, a lower-third strap with a category tab and a source line.",
  props: z.object({
    tab: z.string().max(24).default("THE NUMBER"), headline: z.string().max(80).default("The debt grew by $2.45 trillion in twelve months"), sub: z.string().max(90).default("An average of $78,000 every second"),
    a: z.object({ label: z.string().max(24), value: z.number(), prefix: z.string().max(3).default("$"), unit: z.string().max(12).default("T") }).default({ label: "DEC 2025", value: 38.38, prefix: "$", unit: "T" }),
    b: z.object({ label: z.string().max(24), value: z.number(), prefix: z.string().max(3).default("$"), unit: z.string().max(12).default("T") }).default({ label: "DEC 2026", value: 40.83, prefix: "$", unit: "T" }),
    decimals: z.number().int().min(0).max(3).default(2),
    delta: z.string().max(20).default("+ $2.45T"), deltaAt: z.number().min(0).max(20).default(1.7), source: z.string().max(46).default("SOURCE: U.S. TREASURY"), bug: z.string().max(20).default("COIN LESSONS"),
  }),
  render(p: any, ctx: Ctx) {
    const k = kit(ctx, "#121417"), { s, px, d } = k;
    const tall = k.H > k.W, acc = "#f2cf1d", gold = "#d4b064", paper = "#f4f1e8";
    const fmt = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: p.decimals, maximumFractionDigits: p.decimals });
    // the value shrinks to fit its card: a card holds about 7 characters at full size
    const len = Math.max(...[p.a, p.b].map((x: any) => `${x.prefix}${fmt(x.value)}`.length + x.unit.length * 0.5));
    const big = Math.round(190 * Math.min(1, 7 / len));
    const card = (x: any, id: string) => `<div class="${s}-card" id="${s}-${id}"><small>${esc(x.label)}</small><strong id="${s}-${id}v">${esc(x.prefix)}${fmt(x.value)}<i>${esc(x.unit)}</i></strong></div>`;
    const M = tall ? 72 : 96; // side margin
    return k.build({
      css: `#${s}-bg { position: absolute; inset: 0; background: radial-gradient(ellipse 70% 70% at 70% 20%, #22262c, transparent); }
#${s}-plate { position: absolute; right: ${px(72)}; top: ${px(tall ? 150 : 52)}; background: linear-gradient(100deg, ${acc}, #d8b30c); color: #121417; font-weight: 800; font-size: ${px(34)}; letter-spacing: 0.08em; padding: ${px(12)} ${px(34)} ${px(12)} ${px(44)}; transform: skewX(-14deg); }
#${s}-plate span { display: block; transform: skewX(14deg); }
#${s}-brd { position: absolute; left: ${px(M)}; right: ${px(M)}; top: ${px(tall ? 290 : 190)}; height: ${px(tall ? 820 : 420)}; display: flex; flex-direction: ${tall ? "column" : "row"}; align-items: stretch; justify-content: space-between; gap: ${px(40)}; }
.${s}-card { flex: 1; min-width: 0; background: #1b1e23; border-top: ${px(8)} solid ${acc}; padding: ${px(34)} ${px(46)}; display: flex; flex-direction: column; justify-content: space-between; }
.${s}-card small { font-family: ${mono}; font-size: ${px(34)}; letter-spacing: 0.14em; color: ${gold}; }
.${s}-card strong { font-size: ${px(big)}; font-weight: 800; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; line-height: 1; white-space: nowrap; }
.${s}-card i { font-style: normal; font-size: ${px(Math.round(big * 0.53))}; color: ${acc}; margin-left: ${px(8)}; }
#${s}-bd { position: absolute; left: 0; right: 0; top: ${px(tall ? 1150 : 655)}; text-align: center; }
#${s}-bd span { display: inline-block; transform: rotate(-6deg); background: #121417; border: ${px(5)} double ${acc}; color: ${acc}; font-size: ${px(78)}; font-weight: 800; padding: ${px(8)} ${px(34)}; letter-spacing: 0.03em; }
#${s}-low { position: absolute; left: ${px(M)}; right: ${px(M)}; ${tall ? `top: ${px(1340)}` : `bottom: ${px(60)}`}; }
#${s}-row { display: flex; justify-content: space-between; align-items: flex-end; gap: ${px(30)}; }
#${s}-tabw { background: ${acc}; color: #121417; font-weight: 800; font-size: ${px(32)}; letter-spacing: 0.1em; padding: ${px(6)} ${px(28)}; }
#${s}-strap { background: ${paper}; color: #121417; padding: ${px(20)} ${px(40)}; }
#${s}-strap h2 { font-size: ${px(52)}; font-weight: 800; line-height: 1.08; letter-spacing: -0.005em; }
#${s}-strap p { font-size: ${px(30)}; font-weight: 600; color: #6e5a1e; margin-top: ${px(4)}; }
#${s}-src { font-family: ${mono}; font-size: ${px(28)}; letter-spacing: 0.08em; color: ${gold}; opacity: 0; padding-bottom: ${px(6)}; }
#${s}-band { position: absolute; top: 0; bottom: 0; width: ${px(84)}; left: 0; background: ${acc}; box-shadow: ${px(30)} 0 0 #121417, ${px(44)} 0 0 ${gold}; }`,
      body: `<div id="${s}-bg"></div><p id="${s}-plate"><span>${esc(p.bug)}</span></p><div id="${s}-brd">${card(p.a, "a")}${card(p.b, "b")}</div>${p.delta ? `<p id="${s}-bd"><span>${esc(p.delta)}</span></p>` : ""}
<div id="${s}-low"><div id="${s}-row"><p id="${s}-tabw">${esc(p.tab)}</p><p id="${s}-src">${esc(p.source)}</p></div><div id="${s}-strap"><h2>${esc(p.headline)}</h2>${p.sub ? `<p>${esc(p.sub)}</p>` : ""}</div></div><div id="${s}-band"></div>`,
      script: [
        `tl.fromTo("#${s}-band", { x: ${-Math.round(140 * k.u)} }, { x: ${ctx.width + Math.round(140 * k.u)}, duration: 0.34, ease: "power2.inOut" }, 0);`,
        `tl.fromTo("#${s}-a", { y: 30, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4, ease: "back.out(1.6)" }, 0.2);`,
        `tl.fromTo("#${s}-b", { y: 30, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4, ease: "back.out(1.6)" }, ${k.t(0.5)});`,
        `{ const o = { v: ${p.a.value} }, el = document.getElementById("${s}-bv"); tl.to(o, { v: ${p.b.value}, duration: ${r2(Math.min(1.4, d * 0.5))}, ease: "power2.out", onUpdate: function () { el.innerHTML = ${JSON.stringify(esc(p.b.prefix))} + o.v.toLocaleString("en-US", { minimumFractionDigits: ${p.decimals}, maximumFractionDigits: ${p.decimals} }) + "<i>${esc(p.b.unit)}</i>"; } }, ${k.t(0.9)}); }`,
        p.delta ? `tl.fromTo("#${s}-bd", { opacity: 0, scale: 1.9 }, { opacity: 1, scale: 1, duration: 0.16, ease: "power3.in" }, ${r2(Math.min(p.deltaAt, d - 0.6))});` : "",
        `tl.fromTo("#${s}-strap", { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 0.3, ease: "power2.out" }, 0.3);`,
        `tl.fromTo("#${s}-brd", { scale: 1 }, { scale: 1.045, duration: ${d}, ease: "none" }, 0);`,
        `tl.fromTo("#${s}-tabw", { opacity: 0 }, { opacity: 1, duration: 0.2 }, 0.2);`,
        `tl.fromTo("#${s}-src", { opacity: 0 }, { opacity: 0.85, duration: 0.3 }, 0.5);`,
      ],
    });
  },
};

export const DOC_PLATES = [docSatellite, docEvidence, docRecord, docNews];
