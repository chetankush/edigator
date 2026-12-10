// UI-ad kit: the scenes of a product-launch reel (glowing search bar, floating feature chips, a device with your screenshot,
// colour-block cuts, kinetic headlines). Everything is deterministic: no Math.random, so a render never differs from its preview.
import { z } from "zod";
import { type Ctx, esc, r2, scene } from "./util.ts";

const COLORS = ["#4f8df7", "#a45bf0", "#ff5d8f", "#ffb347"];
const Colors = z.array(z.string().regex(/^#[0-9a-f]{6}$/i, "a colour like #3f7fd6")).min(2).max(6).default(COLORS);
const display = "var(--font-display, var(--font-body, Outfit)), Inter, sans-serif";
const fg = "var(--color-fg, #ffffff)";
const bg = "var(--color-bg, #07080f)";

const Theme = z.enum(["dark", "light", "clear"]).default("dark").describe("dark, light (white screen), or clear (text over your footage)");
function kit(ctx: Ctx, dark: string, theme: "dark" | "light" | "clear" = "dark") {
  const backdrop = theme === "clear" ? "transparent" : theme === "light" ? "radial-gradient(60% 40% at 50% 60%, rgba(164,91,240,0.16), transparent 75%), #f4f5fb" : dark;
  const ink = theme === "light" ? "#0b0c14" : fg;
  const s = ctx.shotId, d = r2(ctx.durationSec), u = Math.min(ctx.width, ctx.height) / 1080;
  const px = (n: number) => `${Math.round(n * u)}px`;
  const out = r2(Math.max(d * 0.6, d - 0.35));
  const build = (o: { css: string; body: string; script: string[] }) => scene(ctx, {
    css: `#${s}-all { position: absolute; inset: 0; color: ${ink}; background: ${backdrop}; overflow: hidden; font-family: ${display}; }
#${s}-all p, #${s}-all h2 { margin: 0; }
${o.css}`,
    body: `<div id="${s}-wrap" class="clip" data-start="0" data-duration="${d}" data-layout-allow-overlap data-layout-allow-overflow><div id="${s}-all">${o.body}</div></div>`,
    script: `${o.script.join("\n")}\ntl.fromTo("#${s}-all", { opacity: 1 }, { opacity: 0, duration: 0.3, ease: "power1.in", immediateRender: false }, ${out});`,
  });
  const n = (v: number) => Math.round(v * u); // a plain number, for use inside a tween
  return { s, d, u, px, n, build, theme, tall: ctx.height > ctx.width };
}
const grad = (cs: string[], deg = 90) => `linear-gradient(${deg}deg, ${cs.join(", ")})`;
/** Spread n points over a disc without randomness (golden angle). x, y in percent. */
const spread = (n: number, rx: number, ry: number) => Array.from({ length: n }, (_, i) => {
  const a = i * 2.399963, r = 0.5 + 0.5 * Math.sqrt(i / n); // never in the middle: that is where the centre word sits
  return { x: r2(50 + rx * r * Math.cos(a)), y: r2(50 + ry * r * Math.sin(a)) };
});

const uiGlow = {
  id: "ui-glow", title: "UI ad: glowing search bar",
  description: "A thin rainbow line draws across a dark screen, grows into a glowing pill and types a prompt into it; a headline lands underneath.",
  props: z.object({ prompt: z.string().min(1).max(40).default("Edit my video"), headline: z.string().max(60).default("Drop it in. Get it edited."), colors: Colors }),
  render(p: any, ctx: Ctx) {
    const k = kit(ctx, `radial-gradient(70% 45% at 50% 55%, color-mix(in srgb, ${p.colors[0]} 16%, transparent), transparent 70%), ${bg}`), { s, px } = k;
    const chars = [...p.prompt].map((c, i) => `<span class="${s}-c" id="${s}-c${i}">${c === " " ? "&nbsp;" : esc(c)}</span>`).join("");
    const type = Math.min(1.4, k.d * 0.3);
    return k.build({
      css: `#${s}-halo, #${s}-pill { position: absolute; left: 10%; right: 10%; top: ${k.tall ? 44 : 38}%; margin-top: ${px(-75)}; border-radius: 999px; background: ${grad(p.colors, 90)}; }
#${s}-halo { filter: blur(${px(34)}); opacity: 0.85; height: ${px(150)}; } #${s}-pill { height: ${px(150)}; display: grid; place-items: center; }
#${s}-in { position: absolute; inset: ${px(5)}; border-radius: 999px; background: #0b0c14; display: flex; align-items: center; padding: 0 ${px(48)}; font-size: ${px(54)}; font-weight: 600; opacity: 0; }
#${s}-plus { margin-right: ${px(26)}; font-size: ${px(68)}; font-weight: 300; opacity: 0.8; } .${s}-c { opacity: 0; }
#${s}-h { position: absolute; left: 15%; right: 15%; top: ${k.tall ? 55 : 62}%; text-align: center; font-size: ${px(76)}; font-weight: 800; line-height: 1.05; letter-spacing: -0.02em; }`,
      body: `<div id="${s}-halo"></div><div id="${s}-pill"><div id="${s}-in"><span id="${s}-plus">+</span><span>${chars}</span></div></div><h2 id="${s}-h">${esc(p.headline)}</h2>`,
      script: [
        `tl.fromTo(["#${s}-halo", "#${s}-pill"], { scaleX: 0, scaleY: 0.03 }, { scaleX: 1, duration: 0.6, ease: "power3.out" }, 0.05);`,
        `tl.to(["#${s}-halo", "#${s}-pill"], { scaleY: 1, duration: 0.55, ease: "back.out(1.6)" }, 0.55);`,
        `tl.to("#${s}-in", { opacity: 1, duration: 0.2 }, 0.9);`,
        `tl.to(".${s}-c", { opacity: 1, duration: 0.01, stagger: ${r2(type / Math.max(1, [...p.prompt].length))} }, 1.0);`,
        `tl.fromTo("#${s}-h", { opacity: 0, y: ${Math.round(60 * k.u)} }, { opacity: 1, y: 0, duration: 0.6, ease: "power3.out" }, ${r2(Math.min(1.9, k.d * 0.45))});`,
        `tl.to("#${s}-halo", { opacity: 0.45, duration: 0.9, yoyo: true, repeat: ${Math.ceil(k.d / 0.9)}, ease: "sine.inOut" }, 1.2);`,
      ],
    });
  },
};

const uiBubbles = {
  id: "ui-bubbles", title: "UI ad: floating feature chips",
  description: "A field of rounded chips pops in around a glowing centre word and drifts; shows how much a product can do at once.",
  props: z.object({ center: z.string().max(24).default("Edigator"), items: z.array(z.string().min(1).max(24)).min(3).max(14).default(["Cut pauses", "Captions", "Zooms", "Art styles", "Beat sync", "Music", "Graphics", "Export"]), colors: Colors }),
  render(p: any, ctx: Ctx) {
    const k = kit(ctx, bg), { s, px } = k;
    // tall frames have little width: stack the chips in two columns above and below the orb, inside the safe area
    const slots = [[33, 17], [67, 22], [50, 27], [33, 52], [67, 56], [33, 61], [67, 65], [33, 69]];
    const stacked = k.tall && p.items.length <= slots.length;
    const pts = stacked ? slots.map(([x, y]) => ({ x, y })) : spread(p.items.length, 40, 34);
    const oy = stacked ? 39 : 50; // the orb's centre, in percent
    const chips = p.items.map((t: string, i: number) => `<div class="${s}-chip" id="${s}-b${i}" style="left:${pts[i].x}%;top:${pts[i].y}%"><i style="background:${p.colors[i % p.colors.length]}"></i>${esc(t)}</div>`).join("");
    return k.build({
      css: `.${s}-chip { position: absolute; padding: ${px(18)} ${px(30)}; border-radius: 999px; background: rgba(255,255,255,0.09); border: ${px(2)} solid rgba(255,255,255,0.18); backdrop-filter: blur(${px(10)}); font-size: ${px(38)}; font-weight: 600; white-space: nowrap; display: flex; align-items: center; gap: ${px(16)}; }
.${s}-chip i { width: ${px(22)}; height: ${px(22)}; border-radius: 50%; display: block; }
#${s}-orb { position: absolute; left: 50%; top: ${oy}%; width: ${px(360)}; height: ${px(360)}; margin: ${px(-180)} 0 0 ${px(-180)}; border-radius: 50%; background: ${grad(p.colors, 135)}; filter: blur(${px(6)}); box-shadow: 0 0 ${px(160)} color-mix(in srgb, ${p.colors[0]} 70%, transparent); display: grid; place-items: center; }
#${s}-ct { z-index: 5; position: absolute; left: 0; right: 0; top: ${oy}%; transform: translateY(-50%); text-align: center; font-size: ${px(66)}; font-weight: 800; letter-spacing: -0.02em; text-shadow: 0 ${px(4)} ${px(24)} rgba(0,0,0,0.5); }`,
      body: `<div id="${s}-orb"></div><p id="${s}-ct">${esc(p.center)}</p>${chips}`,
      script: [
        `tl.set(".${s}-chip", { xPercent: -50, yPercent: -50 }, 0);`,
        `tl.fromTo("#${s}-orb", { scale: 0 }, { scale: 1, duration: 0.7, ease: "back.out(1.5)" }, 0.05);`,
        `tl.fromTo("#${s}-ct", { opacity: 0 }, { opacity: 1, duration: 0.4 }, 0.35);`,
        `tl.fromTo(".${s}-chip", { scale: 0, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.45, ease: "back.out(1.9)", stagger: ${r2(Math.min(0.28, (k.d - 1.2) / p.items.length))} }, 0.6);`,
        ...p.items.map((_: string, i: number) => `tl.to("#${s}-b${i}", { y: ${i % 2 ? k.n(-18) : k.n(18)}, duration: 1.1, yoyo: true, repeat: ${Math.ceil(k.d / 1.1)}, ease: "sine.inOut" }, ${r2(0.9 + i * 0.07)});`),
        `tl.to("#${s}-orb", { scale: 1.08, duration: 0.9, yoyo: true, repeat: ${Math.ceil(k.d / 0.9)}, ease: "sine.inOut" }, 0.8);`,
      ],
    });
  },
};

const uiDevice = {
  id: "ui-device", title: "UI ad: device with your screen",
  description: "A phone or a browser window showing one of your screenshots (assetId, a picture) swings in with a tilt and settles, with small floating badges around it.",
  props: z.object({
    assetId: z.string().default("").describe("id of a picture from Media"), device: z.enum(["window", "phone"]).default("window"),
    badges: z.array(z.string().min(1).max(24)).max(5).default([]), headline: z.string().max(60).default(""), focus: z.number().min(0).max(100).default(50).describe("which part of a wide screenshot to zoom into on a tall frame, 0 = left edge, 100 = right edge"), theme: Theme, colors: Colors,
  }),
  render(p: any, ctx: Ctx) {
    const k = kit(ctx, `radial-gradient(60% 40% at 50% 60%, color-mix(in srgb, ${p.colors[1]} 22%, transparent), transparent 75%), ${bg}`, p.theme), { s, px } = k;
    const src = p.assetId ? esc(ctx.assetSrc(p.assetId)) : "";
    const media = src ? `<img id="${s}-m" src="${src}" alt="">` : "";
    const phone = p.device === "phone", big = k.tall && !phone; // on a tall frame a window is made taller so the screen is big enough to read
    const w = phone ? 540 : big ? 980 : 960, h = phone ? 1080 : big ? 940 : 600;
    const spots = [[30, 28], [68, 33], [34, 60], [68, 56], [50, 64]];
    const badges = p.badges.map((t: string, i: number) => `<div class="${s}-bd" id="${s}-bd${i}" style="left:${spots[i][0]}%;top:${spots[i][1]}%">${esc(t)}</div>`).join("");
    return k.build({
      css: `#${s}-stage { position: absolute; left: 50%; top: ${p.headline ? 51 : 48}%; width: ${px(w)}; height: ${px(h)}; margin: ${px(-h / 2)} 0 0 ${px(-w / 2)}; perspective: ${px(1800)}; }
#${s}-dev { position: absolute; inset: 0; border-radius: ${px(phone ? 84 : 28)}; background: #101118; padding: ${px(phone ? 16 : 0)}; padding-top: ${px(phone ? 16 : 54)}; box-sizing: border-box; box-shadow: 0 ${px(50)} ${px(140)} color-mix(in srgb, ${p.colors[0]} 40%, transparent), 0 0 0 ${px(3)} rgba(255,255,255,0.16); transform-style: preserve-3d; }
#${s}-scr { position: relative; width: 100%; height: 100%; overflow: hidden; border-radius: ${px(phone ? 70 : 0)}; border-bottom-left-radius: ${px(phone ? 70 : 28)}; border-bottom-right-radius: ${px(phone ? 70 : 28)}; background: #1a1c26; }
#${s}-m { width: 100%; height: 100%; object-fit: cover; object-position: ${p.focus}% 0%; display: block; }
#${s}-bar { position: absolute; left: ${px(26)}; top: ${px(18)}; display: ${phone ? "none" : "flex"}; gap: ${px(12)}; } #${s}-bar i { width: ${px(18)}; height: ${px(18)}; border-radius: 50%; background: rgba(160,165,180,0.7); }
.${s}-bd { position: absolute; padding: ${px(18)} ${px(34)}; border-radius: ${px(24)}; background: #fff; color: #14183a; font-size: ${px(38)}; font-weight: 700; box-shadow: 0 ${px(18)} ${px(50)} rgba(0,0,0,0.45); white-space: nowrap; }
#${s}-h { position: absolute; left: 15%; right: 15%; top: ${k.tall ? 18 : 5}%; text-align: center; font-size: ${px(66)}; font-weight: 800; line-height: 1.05; letter-spacing: -0.02em; }`,
      body: `${p.headline ? `<h2 id="${s}-h">${esc(p.headline)}</h2>` : ""}<div id="${s}-stage"><div id="${s}-dev"><div id="${s}-bar"><i></i><i></i><i></i></div><div id="${s}-scr">${media}</div></div></div>${badges}`,
      script: [
        `tl.set(".${s}-bd", { xPercent: -50, yPercent: -50 }, 0);`,
        `tl.fromTo("#${s}-dev", { rotationY: -38, rotationX: 14, y: ${Math.round(260 * k.u)}, opacity: 0, scale: 0.8 }, { rotationY: -8, rotationX: 4, y: 0, opacity: 1, scale: 1, duration: 0.9, ease: "power3.out" }, 0.05);`,
        `tl.to("#${s}-dev", { rotationY: 6, rotationX: -2, duration: ${r2(Math.max(1, k.d - 1))}, ease: "sine.inOut" }, 0.95);`,
        `tl.fromTo("#${s}-m", { scale: 1.0 }, { scale: 1.08, transformOrigin: "50% 0%", duration: ${k.d}, ease: "none" }, 0);`,
        ...(p.headline ? [`tl.fromTo("#${s}-h", { opacity: 0, y: ${Math.round(50 * k.u)} }, { opacity: 1, y: 0, duration: 0.55, ease: "power3.out" }, 0.1);`] : []),
        ...(p.badges.length ? [`tl.fromTo(".${s}-bd", { scale: 0, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.45, ease: "back.out(2)", stagger: ${r2(Math.min(0.3, (k.d - 1.2) / p.badges.length))} }, 0.9);`,
          ...p.badges.map((_: string, i: number) => `tl.to("#${s}-bd${i}", { y: ${i % 2 ? k.n(-14) : k.n(14)}, duration: 1, yoyo: true, repeat: ${Math.ceil(k.d)}, ease: "sine.inOut" }, 1.4);`)] : []),
      ],
    });
  },
};

const uiBlocks = {
  id: "ui-blocks", title: "UI ad: colour-block cuts",
  description: "Full-screen colour cards that cut on the beat, one word each, each popping in with a squash. Use one card per beat or two.",
  props: z.object({ cards: z.array(z.object({ text: z.string().min(1).max(20), color: z.string().regex(/^#[0-9a-f]{6}$/i), ink: z.string().regex(/^#[0-9a-f]{6}$/i).default("#ffffff") })).min(2).max(8).default([
    { text: "Pauses cut", color: "#1d9bf0", ink: "#ffffff" }, { text: "Captions", color: "#ef3e55", ink: "#ffffff" }, { text: "Zooms", color: "#e48ac4", ink: "#2a0a20" }, { text: "Graphics", color: "#c7a6f5", ink: "#1b0a33" }]) }),
  render(p: any, ctx: Ctx) {
    const k = kit(ctx, "#000"), { s, px } = k, n = p.cards.length, each = r2(k.d / n);
    const cards = p.cards.map((c: any, i: number) => `<div class="${s}-k" id="${s}-k${i}" style="background:${c.color};color:${c.ink}"><p>${esc(c.text)}</p></div>`).join("");
    return k.build({
      css: `.${s}-k { position: absolute; inset: 0; display: grid; place-items: center; visibility: hidden; }
.${s}-k p { font-size: ${px(120)}; font-weight: 900; letter-spacing: -0.03em; text-align: center; padding: 0 15%; line-height: 1; }`,
      body: cards,
      script: p.cards.map((_: any, i: number) => `tl.set("#${s}-k${i}", { visibility: "visible" }, ${r2(i * each)});
tl.set("#${s}-k${i}", { visibility: "hidden" }, ${r2((i + 1) * each - 0.001)});
tl.fromTo("#${s}-k${i} p", { scale: 0.4, rotation: ${i % 2 ? 6 : -6}, opacity: 0 }, { scale: 1, rotation: 0, opacity: 1, duration: ${r2(Math.min(0.35, each * 0.7))}, ease: "back.out(2.2)" }, ${r2(i * each)});`),
    });
  },
};

const uiWords = {
  id: "ui-words", title: "UI ad: kinetic headline",
  description: "A big headline whose words rise in one by one on a dark screen; chosen words glow in the accent gradient.",
  props: z.object({ text: z.string().min(1).max(80).default("What if it took one click?"), glow: z.array(z.string()).max(4).default([]), theme: Theme, colors: Colors }),
  render(p: any, ctx: Ctx) {
    const k = kit(ctx, bg, p.theme), { s, px } = k;
    const hot = new Set(p.glow.map((g: string) => g.toLowerCase().replace(/[^a-z0-9]/g, "")));
    const words = p.text.split(/\s+/).map((w: string, i: number) => `<span class="${s}-w${hot.has(w.toLowerCase().replace(/[^a-z0-9]/g, "")) ? ` ${s}-hot` : ""}" id="${s}-w${i}">${esc(w)}</span>`).join(" ");
    const n = p.text.split(/\s+/).length;
    return k.build({
      css: `#${s}-t { position: absolute; left: ${k.tall ? 12 : 15}%; right: ${k.tall ? 20 : 15}%; top: 50%; transform: translateY(-50%); text-align: center; font-size: ${px(116)}; font-weight: 800; line-height: 1.08; letter-spacing: -0.03em; ${p.theme === "clear" ? `text-shadow: 0 4px 28px rgba(0,0,0,0.75); font-size: ${px(104)};` : ""} }
.${s}-w { display: inline-block; opacity: 0; } #${s}-w0 { opacity: 1; } .${s}-hot { ${p.theme === "clear" ? `color: #ffd23f;` : `background: ${grad(p.colors, 90)}; -webkit-background-clip: text; background-clip: text; color: transparent;`} }`,
      body: `<p id="${s}-t">${words}</p>`,
      script: [`tl.fromTo(".${s}-w:not(#${s}-w0)", { opacity: 0, y: ${Math.round(80 * k.u)}, filter: "blur(${k.n(14)}px)" }, { opacity: 1, y: 0, filter: "blur(0px)", duration: 0.5, ease: "power3.out", stagger: ${r2(Math.min(0.32, (k.d - 0.9) / n))} }, 0.1);`],
    });
  },
};

export const UI_AD = [uiWords, uiGlow, uiDevice, uiBubbles, uiBlocks];
