// Art style gallery: artboard previews (a mini frame drawn in each style), the browsable gallery with
// filters and search, and a details sheet. DOM only via el()/svg(); never innerHTML with data.

export function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "class") n.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(n.style, v);
    else if (k in n && typeof v !== "string") n[k] = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat(Infinity)) if (k !== null && k !== undefined && k !== false) n.append(k instanceof Node ? k : String(k));
  return n;
}
function svg(tag, attrs = {}, ...kids) {
  const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  for (const k of kids.flat(Infinity)) if (k) n.append(k);
  return n;
}

// ---- motifs: one small drawing per style family, in a 100x100 box, coloured from the palette ----
const C = (cx, cy, r, fill, extra = {}) => svg("circle", { cx, cy, r, fill, ...extra });
const R = (x, y, w, h, fill, extra = {}) => svg("rect", { x, y, width: w, height: h, fill, ...extra });
const P = (d, fill, extra = {}) => svg("path", { d, fill, ...extra });
const L = (d, stroke, w = 2, extra = {}) => svg("path", { d, fill: "none", stroke, "stroke-width": w, "stroke-linecap": "round", "stroke-linejoin": "round", ...extra });

function motif(name, p, ink, acc) {
  const a = p[1] ?? acc, b = p[2] ?? acc, c = p[3] ?? ink, d = p[4] ?? a;
  switch (name) {
    case "planet": return [C(50, 52, 24, a), svg("ellipse", { cx: 50, cy: 52, rx: 40, ry: 9, fill: "none", stroke: acc, "stroke-width": 3, transform: "rotate(-18 50 52)" }), C(20, 20, 1.5, ink), C(82, 28, 1.2, ink), C(74, 84, 1.4, ink)];
    case "orbit": return [C(50, 50, 10, acc), svg("ellipse", { cx: 50, cy: 50, rx: 36, ry: 14, fill: "none", stroke: acc, "stroke-width": 1.5, "stroke-dasharray": "2 3" }), C(86, 50, 5, b), svg("ellipse", { cx: 50, cy: 50, rx: 22, ry: 34, fill: "none", stroke: b, "stroke-width": 1.2, "stroke-dasharray": "1 3" })];
    case "wave": return [C(76, 24, 10, acc), P("M0 70 C15 40 35 35 45 55 C50 65 40 70 34 62 C48 58 60 80 100 60 L100 100 L0 100Z", a), P("M0 85 C25 70 50 95 100 78 L100 100 L0 100Z", c), L("M40 52 C46 46 54 48 52 56", "#fff", 2)];
    case "city": return [R(8, 40, 14, 60, a), R(26, 22, 16, 78, c), R(46, 34, 12, 66, a), R(62, 12, 18, 88, c), R(84, 44, 12, 56, a), ...[30, 46, 60, 74].map((y) => R(66, y, 3, 4, acc)), ...[28, 40, 52].map((y) => R(30, y, 3, 4, b)), R(0, 96, 100, 4, acc, { opacity: 0.6 })];
    case "pixel": return [R(0, 70, 100, 30, c), ...[[20, 50], [30, 40], [40, 40], [50, 50], [30, 50], [40, 50]].map(([x, y]) => R(x, y, 10, 10, a)), R(34, 30, 8, 10, acc), R(70, 52, 10, 18, b), R(72, 44, 6, 8, acc), ...[[10, 12], [60, 18], [86, 10]].map(([x, y]) => R(x, y, 3, 3, ink))];
    case "ink": return [P("M50 12 C30 30 70 40 45 60 C25 75 60 90 50 100", "none", { stroke: ink, "stroke-width": 9, opacity: 0.85, "stroke-linecap": "round" }), P("M60 20 C80 35 55 55 72 72", "none", { stroke: a, "stroke-width": 6, opacity: 0.7, "stroke-linecap": "round" }), C(36, 40, 3, b)];
    case "collage": return [P("M8 18 L62 12 L66 58 L12 64Z", "#fff", { stroke: ink, "stroke-width": 0.6 }), ...Array.from({ length: 30 }, (_, i) => C(18 + (i % 6) * 8, 22 + Math.floor(i / 6) * 8, 1.2 + (i % 3) * 0.6, ink, { opacity: 0.7 })), P("M40 50 L92 46 L94 78 L44 84Z", b), R(14, 80, 56, 10, acc, { transform: "rotate(-3 40 85)" }), L("M70 20 C84 18 90 32 76 36 C66 38 64 24 72 22", acc, 2.5)];
    case "forest": return [C(78, 22, 12, b), P("M0 100 L0 60 C20 50 30 58 50 52 C70 46 80 56 100 50 L100 100Z", a), P("M18 100 L28 58 L38 100Z", c), P("M58 100 L70 50 L82 100Z", c), C(46, 72, 2, acc), C(52, 66, 1.6, acc), C(40, 80, 1.6, acc)];
    case "sky": return [C(72, 30, 14, "#fff", { opacity: 0.9 }), C(56, 34, 10, "#fff", { opacity: 0.9 }), C(84, 36, 9, "#fff", { opacity: 0.9 }), P("M0 74 L100 64 L100 100 L0 100Z", c), R(0, 78, 100, 3, ink, { opacity: 0.6 }), R(18, 56, 4, 22, ink), R(14, 54, 12, 4, acc)];
    case "halftone": return [...Array.from({ length: 64 }, (_, i) => C(8 + (i % 8) * 12, 8 + Math.floor(i / 8) * 12, 1 + ((i * 7) % 5) * 0.7, a, { opacity: 0.85 })), C(58, 48, 22, acc, { opacity: 0.8, style: "mix-blend-mode:multiply" }), C(44, 58, 18, b, { opacity: 0.8, style: "mix-blend-mode:multiply" })];
    case "lantern": return [...[[22, 30], [50, 18], [78, 34]].map(([x, y]) => [L(`M${x} 0 L${x} ${y - 8}`, c, 1), svg("ellipse", { cx: x, cy: y, rx: 8, ry: 10, fill: acc }), R(x - 4, y + 9, 8, 3, b)]), P("M0 100 L0 76 L30 70 L60 78 L100 70 L100 100Z", d)];
    case "ripples": return [...[10, 18, 26, 34].map((r) => svg("ellipse", { cx: 58, cy: 64, rx: r * 1.6, ry: r * 0.5, fill: "none", stroke: a, "stroke-width": 1.2 })), R(54, 36, 8, 26, acc, { rx: 3 }), C(58, 32, 4, c)];
    case "trees": return [...[12, 34, 56, 78].map((x, i) => P(`M${x} 90 C${x - 10} 60 ${x - 6} 20 ${x + 6} 8 C${x + 18} 20 ${x + 22} 60 ${x + 12} 90Z`, i % 2 ? a : b)), R(0, 90, 100, 10, c, { opacity: 0.3 }), C(46, 92, 2.5, acc)];
    case "portrait": return [P("M22 100 C24 70 76 70 78 100Z", a), C(50, 46, 18, b), P("M30 44 C30 18 72 14 72 44 C66 32 44 30 30 44Z", c), R(38, 42, 10, 5, acc, { rx: 2 }), R(53, 42, 10, 5, acc, { rx: 2 })];
    case "bricks": return [...[[18, 64, 0], [42, 64, 1], [66, 64, 2], [30, 46, 3], [54, 46, 0], [42, 28, 1]].map(([x, y, k]) => [R(x, y, 22, 16, [acc, a, b, c][k], { rx: 1.5, stroke: ink, "stroke-width": 0.6 }), C(x + 6, y - 1, 3, [acc, a, b, c][k], { stroke: ink, "stroke-width": 0.6 }), C(x + 16, y - 1, 3, [acc, a, b, c][k], { stroke: ink, "stroke-width": 0.6 })])];
    case "scribble": return [L("M20 70 C30 30 70 30 80 70", a, 3), P("M28 70 L72 70 L66 86 L34 86Z", acc, { opacity: 0.85 }), ...Array.from({ length: 8 }, (_, i) => L(`M${32 + i * 5} 72 L${28 + i * 5} 84`, b, 1.2)), C(50, 40, 10, "none", { stroke: a, "stroke-width": 3 })];
    case "grass": return [...Array.from({ length: 22 }, (_, i) => L(`M${4 + i * 4.4} 100 C${6 + i * 4.4} 80 ${10 + i * 4.4} 70 ${14 + i * 4.4} ${58 + (i % 5) * 4}`, acc, 1.6)), C(70, 46, 6, "none", { stroke: acc, "stroke-width": 2 }), L("M70 52 L68 76", acc, 2)];
    case "tower": return [C(80, 20, 9, "#fff", { opacity: 0.8 }), P("M0 82 L100 76 L100 100 L0 100Z", c), R(42, 20, 16, 62, "#fff", { stroke: ink, "stroke-width": 1.4, transform: "rotate(5 50 82)" }), ...[30, 42, 54, 66].map((y) => R(42, y, 16, 2, ink, { transform: "rotate(5 50 82)", opacity: 0.5 })), C(22, 76, 4, acc, { stroke: ink, "stroke-width": 1 })];
    case "gears": return [L("M10 30 L60 30 L60 70 L90 70", acc, 6), C(60, 30, 5, c), C(60, 70, 5, c), C(30, 70, 12, "none", { stroke: c, "stroke-width": 5, "stroke-dasharray": "4 3" }), R(80, 76, 14, 10, ink)];
    case "scroll": return [R(10, 22, 80, 56, a), R(4, 18, 8, 64, b, { rx: 3 }), R(88, 18, 8, 64, b, { rx: 3 }), L("M20 50 L80 50", acc, 3), ...[28, 44, 60, 74].map((x) => C(x, 50, 3, ink)), L("M24 34 C34 28 44 40 54 32", ink, 2.5)];
    case "voxel": { const cube = (x, y, col) => [P(`M${x} ${y} l10 -5 l10 5 l-10 5z`, col, { opacity: 0.95 }), P(`M${x} ${y} l10 5 l0 11 l-10 -5z`, col, { opacity: 0.75 }), P(`M${x + 20} ${y} l-10 5 l0 11 l10 -5z`, col, { opacity: 0.55 })]; return [...cube(20, 60, a), ...cube(40, 60, a), ...cube(60, 60, a), ...cube(30, 50, b), ...cube(50, 50, b), ...cube(40, 40, acc)]; }
    case "chalk": return [L("M18 76 L18 26 M18 76 L84 76", ink, 2.2), L("M22 70 C40 64 50 40 80 30", acc, 2.4), C(58, 48, 8, "none", { stroke: b, "stroke-width": 2 }), L("M70 60 l8 0 m-4 -4 l0 8", c, 2)];
    case "layers": return [P("M0 100 C20 60 40 70 60 50 C80 30 90 40 100 30 L100 100Z", a), P("M0 100 C30 80 50 85 70 70 C85 60 95 66 100 60 L100 100Z", c, { filter: "drop-shadow(0 -2px 2px rgba(0,0,0,.4))" }), C(30, 70, 9, acc), ...[22, 30, 38].map((x) => L(`M${x} 78 C${x - 2} 86 ${x + 2} 88 ${x} 94`, acc, 2.5))];
    case "lamp": return [L("M30 86 L46 50 L66 34", "#cfd2d8", 4), svg("ellipse", { cx: 72, cy: 32, rx: 12, ry: 6, fill: "#e6e8ec", transform: "rotate(30 72 32)" }), R(22, 84, 24, 6, "#cfd2d8", { rx: 2 }), C(34, 87, 1.6, acc), P("M78 38 L96 80 L60 80Z", "#fff", { opacity: 0.08 })];
    case "grid": return [...Array.from({ length: 100 }, (_, i) => C(5 + (i % 10) * 10, 5 + Math.floor(i / 10) * 10, 0.7, "#ffffff", { opacity: 0.12 })), R(14, 24, 72, 44, p[2] ?? "#141414", { stroke: p[3] ?? "#2a2a2a", "stroke-width": 1, rx: 3 }), ...[[22, 52, 10], [36, 44, 18], [50, 36, 26], [64, 30, 32]].map(([x, y, h]) => R(x, y, 9, h, x === 64 ? acc : "#5a5a5a"))];
    case "bars": return [P("M0 78 L100 66 L100 100 L0 100Z", p[1] ?? "#0a1124"), ...[[18, 50, b], [36, 36, acc], [54, 44, c], [72, 22, acc]].map(([x, h, col]) => [R(x, 74 - h, 12, h, col), P(`M${x} ${74 - h} l4 -3 l12 0 l-4 3z`, col, { opacity: 0.6 })])];
    case "mountains": return [P("M0 80 L22 40 L36 60 L54 26 L76 62 L88 48 L100 66 L100 100 L0 100Z", ink, { opacity: 0.85 }), P("M0 90 L30 66 L52 84 L74 70 L100 88 L100 100 L0 100Z", c, { opacity: 0.6 }), R(70, 14, 14, 14, acc, { rx: 1 })];
    case "map": return [P("M10 30 C30 20 40 40 60 30 C70 26 80 34 90 30 L88 80 C70 86 50 72 30 82 L12 80Z", a, { opacity: 0.5 }), L("M20 70 C34 50 52 64 76 36", acc, 2.4, { "stroke-dasharray": "4 3" }), C(20, 70, 3.4, acc), C(76, 36, 3.4, acc), R(58, 52, 20, 22, "#fff", { transform: "rotate(8 68 62)", stroke: ink, "stroke-width": 0.6 })];
    case "hud": return [L("M14 14 L14 26 M14 14 L26 14 M86 14 L86 26 M86 14 L74 14 M14 86 L14 74 M14 86 L26 86 M86 86 L86 74 M86 86 L74 86", acc, 1.5), C(50, 50, 20, "none", { stroke: acc, "stroke-width": 1.2 }), C(50, 50, 12, "none", { stroke: b, "stroke-width": 1, "stroke-dasharray": "2 2" }), L("M30 50 L70 50 M50 30 L50 70", acc, 0.8), C(78, 20, 2, "#ff2eba")];
    case "atom": return [C(50, 50, 6, acc), ...[0, 60, 120].map((r) => svg("ellipse", { cx: 50, cy: 50, rx: 34, ry: 11, fill: "none", stroke: a, "stroke-width": 2.4, transform: `rotate(${r} 50 50)` })), C(84, 50, 3, acc)];
    case "blob": return [P("M22 60 C16 34 44 20 60 28 C82 36 86 62 70 74 C52 88 28 82 22 60Z", acc), C(42, 48, 9, "#fff", { stroke: ink, "stroke-width": 1.5 }), C(62, 48, 9, "#fff", { stroke: ink, "stroke-width": 1.5 }), C(44, 50, 4, ink), C(60, 46, 4, ink), L("M44 66 C50 72 58 70 62 64", ink, 2.5)];
    default: return [C(50, 50, 20, acc)];
  }
}

function texture(st) {
  const t = `${st.texture} ${st.blurb}`.toLowerCase();
  if (/halftone|risograph/.test(t)) return "tx-halftone";
  if (/scan ?line|hud/.test(t)) return "tx-scan";
  if (/dot grid|grid/.test(t)) return "tx-dots";
  if (/paper|grain|papyrus|slate|clay|pastel|crayon|watercolour|wood/.test(t)) return "tx-grain";
  return "";
}

// ---- artboard: a mini frame in the style (bg, motif, headline in the display font, caption sample) ----
export function artboard(st, { format = "vertical", size = "card" } = {}) {
  if (st.poster) return el("div", { class: `artboard ab-poster ${format} ${size}`, "aria-hidden": "true" }, el("img", { src: st.poster, alt: "", loading: "lazy" }));
  const t = st.tokens;
  const words = (st.sample || st.title).split(" ");
  const hi = words.reduce((best, w) => (w.length > best.length ? w : best), "");
  return el("div", { class: `artboard ${format} ${size} ${texture(st)}`, style: { background: t["color-bg"], color: t["color-fg"] }, "aria-hidden": "true" },
    el("div", { class: "ab-stage" }, svg("svg", { viewBox: "0 0 100 100", class: "ab-motif", preserveAspectRatio: "xMidYMid meet" }, motif(st.motif, st.palette, t["color-fg"], t["color-accent"]))),
    el("div", { class: "ab-title", style: { fontFamily: `"${t["font-display"]}", serif` } }, st.sample || st.title),
    el("div", { class: "ab-cap", style: { fontFamily: `"${t["font-body"]}", sans-serif` } },
      words.map((w) => el("span", { style: w === hi ? { color: t["color-accent"] } : {} }, w, " "))));
}

// ---- details sheet ----
export function styleDetails(st, groups) {
  const row = (k, v) => v && el("div", { class: "sd-row" }, el("b", {}, k), el("span", {}, v));
  return el("div", { class: "sd" },
    el("div", { class: "sd-head" }, el("h3", {}, st.title), el("span", { class: "pill" }, groups[st.group]), el("span", { class: "pill" }, st.engine.toUpperCase()),
      ...st.formats.map((f) => el("span", { class: "pill" }, f === "vertical" ? "9:16" : "16:9")), st.needsImage ? el("span", { class: "pill warn" }, "needs your image") : null),
    el("p", { class: "muted" }, st.blurb),
    el("div", { class: "sd-pal" }, st.palette.map((c) => el("div", { class: "sd-sw" }, el("i", { style: { background: c } }), el("code", {}, c)))),
    row("Type", st.tokens["font-display"] === st.tokens["font-body"] ? st.tokens["font-body"] : `${st.tokens["font-display"]} + ${st.tokens["font-body"]}`),
    row("Captions", st.captions), row("Texture", st.texture), row("Motion", st.motion), row("Sound", st.sound),
    row("Best for", st.suits.join(", ")),
    st.group === "lemo" && row("Credit", "Picture and sample film: Lemo-Opuscar by LemoLab, CC BY 4.0"));
}

// ---- gallery: filter chips, search, suggested picks, artboard cards ----
export function styleGallery({ styles, groups, format, selected, suggested = [], onPick }) {
  let group = "all", q = "", fit = true;
  const grid = el("div", { class: "sg-grid", role: "listbox", "aria-label": "Art styles" });
  const chips = el("div", { class: "sg-chips" });
  const search = el("input", { type: "search", placeholder: "Search styles or topics (space, history, product…)", oninput: () => { q = search.value.toLowerCase(); draw(); } });
  const fitBox = el("input", { type: "checkbox", checked: true, onchange: () => { fit = fitBox.checked; draw(); } });
  function draw() {
    chips.replaceChildren(...[["all", "All"], ...Object.entries(groups)].map(([k, t]) =>
      el("button", { type: "button", class: "chip", "aria-pressed": String(group === k), onclick: () => { group = k; draw(); } }, t)));
    const list = styles.filter((s) => (group === "all" || s.group === group) && (!fit || !format || s.formats.includes(format))
      && (!q || `${s.title} ${s.blurb} ${s.suits.join(" ")}`.toLowerCase().includes(q)));
    list.sort((a, b) => (suggested.indexOf(b.id) >= 0) - (suggested.indexOf(a.id) >= 0) || (suggested.indexOf(a.id) - suggested.indexOf(b.id)));
    grid.replaceChildren(...(list.length ? list.map((s) => {
      const rank = suggested.indexOf(s.id);
      return el("button", { type: "button", class: "sg-card", role: "option", "aria-selected": String(s.id === selected), onclick: () => { selected = s.id; onPick(s); draw(); } },
        artboard(s, { format: format ?? "vertical" }),
        rank >= 0 ? el("span", { class: "sg-badge" }, rank === 0 ? "Best pick" : "Suggested") : null,
        el("b", {}, s.title), el("span", {}, s.blurb));
    }) : [el("p", { class: "muted" }, "No style matches. Clear the search or the format filter.")]));
  }
  const api = {
    node: el("div", { class: "sg" }, el("div", { class: "sg-bar" }, search, el("label", { class: "check" }, fitBox, "Fits this format")), chips, grid),
    setFormat(f) { format = f; draw(); },
    setSuggested(ids) { suggested = ids; draw(); },
    select(id) { selected = id; draw(); },
  };
  draw();
  return api;
}
