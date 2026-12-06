// 2D (SVG) and 3D (Three.js) stickman cartridges. Every frame is computed from time alone:
// one full-length GSAP clock tween calls draw(t), and draw interpolates the pose keyframes itself.
import { z } from "zod";
import { type Ctx, esc, js, r2, scene } from "./util.ts";

// Joint angles in degrees. "Out" = away from the body; 0 = hanging straight down.
// [upperArmA, lowerArmA, upperArmB, lowerArmB, thighA, shinA, thighB, shinB, torsoLean, headTilt]
export const POSES: Record<string, number[]> = {
  stand: [12, 4, 12, 4, 6, -2, 6, -2, 0, 0],
  wave: [12, 4, 140, 40, 6, -2, 6, -2, 0, 4],
  point: [12, 4, 90, 0, 6, -2, 8, -2, 0, 0],
  cheer: [150, 15, 150, 15, 14, -4, 14, -4, 0, 0],
  think: [12, 4, 25, -150, 6, -2, 6, -2, 2, 8],
  shrug: [30, 70, 30, 70, 6, -2, 6, -2, 0, 6],
  facepalm: [12, 4, 20, -165, 6, -2, 6, -2, 4, -12],
  sad: [4, 0, 4, 0, 4, 0, 4, 0, 6, 16],
  power: [40, -120, 40, -120, 18, -2, 18, -2, 0, 0],
};
export const EXPRESSIONS = ["neutral", "happy", "sad", "surprised", "angry"] as const;

const Key = z.object({ at: z.number().min(0), pose: z.enum(Object.keys(POSES) as [string, ...string[]]) });
const Face = z.object({ at: z.number().min(0), expression: z.enum(EXPRESSIONS) });
const Walk = z.object({ at: z.number().min(0), duration: z.number().positive(), toX: z.number().min(0).max(1) });
const Bubble = z.object({ at: z.number().min(0), duration: z.number().positive(), text: z.string().min(1).max(120) });

const common = {
  poses: z.array(Key).default([{ at: 0, pose: "stand" }]).describe(`pose keyframes; poses: ${Object.keys(POSES).join(", ")}`),
  expressions: z.array(Face).default([{ at: 0, expression: "happy" }]),
  x: z.number().min(0).max(1).default(0.5).describe("start position across the frame"),
  walks: z.array(Walk).default([]).describe("walk to toX between at and at+duration"),
  bubbles: z.array(Bubble).default([]),
};
type Props = { poses: z.infer<typeof Key>[]; expressions: z.infer<typeof Face>[]; x: number; walks: z.infer<typeof Walk>[]; bubbles: z.infer<typeof Bubble>[] };

/** JS shared by both renderers: pose(t) → angles (deg), face(t), posX(t) in 0..1, walkPhase(t). */
function rigScript(p: Props) {
  const keys = [...p.poses].sort((a, b) => a.at - b.at);
  const faces = [...p.expressions].sort((a, b) => a.at - b.at);
  const walks = [...p.walks].sort((a, b) => a.at - b.at);
  return `const POSES = ${js(POSES)};
const KEYS = ${js(keys.length ? keys : [{ at: 0, pose: "stand" }])};
const FACES = ${js(faces)};
const WALKS = ${js(walks)};
const X0 = ${js(p.x)};
const ease = gsap.parseEase("power2.inOut");
const BLEND = 0.35;
function pose(t) {
  let prev = POSES[KEYS[0].pose], cur = prev, at = KEYS[0].at;
  for (const k of KEYS) { if (k.at <= t) { prev = cur; cur = POSES[k.pose]; at = k.at; } }
  const f = KEYS[0].at >= t ? 1 : ease(Math.min(1, Math.max(0, (t - at) / BLEND)));
  const a = cur.map((v, i) => prev[i] + (v - prev[i]) * f);
  const waving = KEYS.filter((k) => k.at <= t).slice(-1)[0];
  if (waving && waving.pose === "wave") a[3] += 22 * Math.sin((t - waving.at) * 9) * f;
  const w = walkPhase(t);
  if (w !== null) { const s = Math.sin(w); a[4] += 24 * s; a[6] -= 24 * s; a[5] -= 10 * Math.max(0, s); a[7] -= 10 * Math.max(0, -s); a[0] -= 16 * s; a[2] += 16 * s; }
  return a;
}
function face(t) { let e = "neutral"; for (const f of FACES) if (f.at <= t) e = f.expression; return e; }
function posX(t) {
  let x = X0;
  for (const w of WALKS) {
    if (t >= w.at + w.duration) x = w.toX;
    else if (t > w.at) return x + (w.toX - x) * ((t - w.at) / w.duration);
  }
  return x;
}
function walkPhase(t) { for (const w of WALKS) if (t > w.at && t < w.at + w.duration) return (t - w.at) * Math.PI * 3.2; return null; }
const clock = { t: 0 };`;
}

/** Where the figure stands at a moment, for placing speech bubbles (same rule as posX). */
function xAt(p: Props, t: number) {
  let x = p.x;
  for (const w of [...p.walks].sort((a, b) => a.at - b.at)) {
    if (t >= w.at + w.duration) x = w.toX;
    else if (t > w.at) return x + (w.toX - x) * ((t - w.at) / w.duration);
  }
  return x;
}

function bubbles(p: Props, ctx: Ctx, headTopPx: number) {
  const s = ctx.shotId;
  const u = ctx.height / 1080;
  return {
    css: `.${s}-bub { position: absolute; transform-origin: 0% 100%; }
.${s}-bin { background: #fff; color: #111; padding: ${Math.round(16 * u)}px ${Math.round(22 * u)}px; border-radius: ${Math.round(22 * u)}px; font-size: ${Math.round(32 * u)}px; font-weight: 600; max-width: ${Math.round(ctx.width * 0.3)}px; box-shadow: 0 ${Math.round(6 * u)}px ${Math.round(18 * u)}px rgba(0,0,0,0.25); }`,
    body: p.bubbles.map((b, i) => {
      const left = Math.round(Math.min(ctx.width * 0.68, xAt(p, b.at) * ctx.width + 40 * u));
      return `<div id="${s}-b${i}" class="clip ${s}-bub" data-start="${r2(b.at)}" data-duration="${r2(b.duration)}" style="left:${left}px; bottom:${Math.round(ctx.height - headTopPx + 10 * u)}px"><div id="${s}-bi${i}" class="${s}-bin">${esc(b.text)}</div></div>`;
    }).join("\n"),
    script: p.bubbles.map((b, i) => `tl.fromTo("#${s}-bi${i}", { scale: 0.4, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.3, ease: "back.out(2)" }, ${r2(b.at)});`).join("\n"),
  };
}

export const stickman2d = {
  id: "stickman-2d",
  title: "Stickman 2D",
  description: "A rigged SVG stick figure that blends between poses, changes expression, walks, and talks in speech bubbles.",
  props: z.object({ ...common, color: z.string().regex(/^#[0-9a-fA-F]{3,8}$/).optional().describe("line colour; default: the style pack's foreground") }),
  render(p: Props & { color?: string }, ctx: Ctx) {
    const s = ctx.shotId;
    const D = r2(ctx.durationSec);
    const scale = ctx.height / 720; // figure is ~300 units tall: ~40% of the frame
    const groundY = Math.round(ctx.height * 0.8);
    const hipY = groundY - 122 * scale;
    const headTop = hipY - 178 * scale;
    const b = bubbles(p, ctx, headTop);
    const stroke = p.color ?? "var(--color-fg, #f5f5f0)";
    const limb = (id: string, y1: number, y2: number, child = "") =>
      `<g id="${s}-${id}"><line x1="0" y1="${y1}" x2="0" y2="${y2}"/>${child}</g>`;
    const arm = (side: string) => limb(`ua${side}`, -108, -53, limb(`la${side}`, -53, -3));
    const leg = (side: string) => limb(`ul${side}`, 0, 62, limb(`ll${side}`, 62, 122));
    return scene(ctx, {
      css: `#root { background: var(--color-bg, #0f0f12); }
#${s}-svg { position: absolute; left: 0; top: 0; width: ${ctx.width}px; height: ${ctx.height}px; }
#${s}-svg line { stroke: ${stroke}; stroke-width: 9; stroke-linecap: round; }
#${s}-svg .${s}-f { fill: none; stroke: ${stroke}; stroke-width: 5; stroke-linecap: round; }
#${s}-ground { stroke: ${stroke}; opacity: 0.25; }
${b.css}`,
      body: `<div id="${s}-stage" class="clip" data-start="0" data-duration="${D}" data-layout-allow-overflow>
<svg id="${s}-svg" viewBox="0 0 ${ctx.width} ${ctx.height}" xmlns="http://www.w3.org/2000/svg">
  <line id="${s}-ground" x1="0" y1="${groundY}" x2="${ctx.width}" y2="${groundY}" style="stroke-width:4"/>
  <g id="${s}-fig">
    ${leg("A")}${leg("B")}
    <g id="${s}-torso">
      <line x1="0" y1="0" x2="0" y2="-120"/>
      ${arm("A")}${arm("B")}
      <g id="${s}-head">
        <circle cx="0" cy="-150" r="28" fill="var(--color-bg, #0f0f12)" stroke="${stroke}" stroke-width="8"/>
        <circle id="${s}-eyeA" cx="-10" cy="-155" r="3.5" fill="${stroke}"/><circle id="${s}-eyeB" cx="10" cy="-155" r="3.5" fill="${stroke}"/>
        <path id="${s}-m-neutral" class="${s}-f" d="M -9 -138 L 9 -138"/>
        <path id="${s}-m-happy" class="${s}-f" d="M -11 -141 Q 0 -128 11 -141"/>
        <path id="${s}-m-sad" class="${s}-f" d="M -10 -134 Q 0 -144 10 -134"/>
        <circle id="${s}-m-surprised" class="${s}-f" cx="0" cy="-137" r="5"/>
        <path id="${s}-m-angry" class="${s}-f" d="M -10 -136 L 10 -138 M -16 -166 L -5 -161 M 16 -166 L 5 -161"/>
      </g>
    </g>
  </g>
</svg>
${b.body}
</div>`,
      script: `${rigScript(p)}
const W = ${ctx.width}, HIP_Y = ${r2(hipY)}, S = ${r2(scale)};
const $ = (id) => document.getElementById("${s}-" + id);
const set = (id, deg, oy) => $(id).setAttribute("transform", "rotate(" + deg.toFixed(2) + " 0 " + oy + ")");
const MOUTHS = ${js(EXPRESSIONS)};
function draw(t) {
  const a = pose(t);
  $("fig").setAttribute("transform", "translate(" + (posX(t) * W).toFixed(1) + " " + HIP_Y + ") scale(" + S + ")");
  set("torso", a[8], 0); set("head", a[9], -122);
  set("uaA", a[0], -108); set("laA", a[1], -53); set("uaB", -a[2], -108); set("laB", -a[3], -53);
  set("ulA", a[4], 0); set("llA", a[5], 62); set("ulB", -a[6], 0); set("llB", -a[7], 62);
  const e = face(t);
  for (const m of MOUTHS) $("m-" + m).style.opacity = m === e ? "1" : "0";
  const big = e === "surprised" ? 5.5 : 3.5;
  $("eyeA").setAttribute("r", big); $("eyeB").setAttribute("r", big);
}
draw(0);
tl.fromTo(clock, { t: 0 }, { t: ${D}, duration: ${D}, ease: "none", onUpdate: function () { draw(clock.t); } }, 0);
${b.script}`,
    });
  },
};

export const stickman3d = {
  id: "stickman-3d",
  title: "Stickman 3D",
  description: "A lit 3D mannequin on a stage (Three.js) with the same poses, walks and speech bubbles as the 2D stickman, and an optional slow camera orbit.",
  vendor: ["three"] as const,
  props: z.object({
    ...common,
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#e8b04b"),
    orbitDegrees: z.number().min(-180).max(180).default(20).describe("camera swing across the shot"),
  }),
  render(p: Props & { color: string; orbitDegrees: number }, ctx: Ctx) {
    const s = ctx.shotId;
    const D = r2(ctx.durationSec);
    const b = bubbles(p, ctx, ctx.height * 0.22);
    return scene(ctx, {
      css: `#root { background: radial-gradient(ellipse at 50% 35%, var(--color-surface, #2a2a33), var(--color-bg, #0f0f12)); }
#${s}-cv { position: absolute; left: 0; top: 0; width: ${ctx.width}px; height: ${ctx.height}px; }
${b.css}`,
      body: `<div id="${s}-stage" class="clip" data-start="0" data-duration="${D}" data-layout-allow-overflow>
<canvas id="${s}-cv" width="${ctx.width}" height="${ctx.height}"></canvas>
${b.body}
</div>`,
      script: `${rigScript(p)}
const R = new THREE.WebGLRenderer({ canvas: document.getElementById("${s}-cv"), antialias: true, alpha: true, preserveDrawingBuffer: true });
R.setPixelRatio(1); R.setSize(${ctx.width}, ${ctx.height}, false); R.shadowMap.enabled = true;
const scene3 = new THREE.Scene();
const cam = new THREE.PerspectiveCamera(32, ${ctx.width} / ${ctx.height}, 0.1, 100);
scene3.add(new THREE.HemisphereLight(0xffffff, 0x222233, 0.9));
const key = new THREE.DirectionalLight(0xffffff, 1.1); key.position.set(3, 6, 4); key.castShadow = true; key.shadow.mapSize.set(1024, 1024); scene3.add(key);
const floor = new THREE.Mesh(new THREE.CircleGeometry(6, 64), new THREE.MeshStandardMaterial({ color: 0x2b2b33, roughness: 0.95 }));
floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene3.add(floor);
const mat = new THREE.MeshStandardMaterial({ color: ${js(p.color)}, roughness: 0.45, metalness: 0.05 });
function bone(len, r) { const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 6, 12), mat); m.position.y = -len / 2; m.castShadow = true; return m; }
function joint(parent, x, y, len, r) { const j = new THREE.Object3D(); j.position.set(x, y, 0); j.add(bone(len, r)); parent.add(j); return j; }
const fig = new THREE.Object3D(); scene3.add(fig);
const hips = new THREE.Object3D(); hips.position.y = 1.02; fig.add(hips);
const torso = new THREE.Object3D(); hips.add(torso);
const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.55, 6, 12), mat); chest.position.y = 0.36; chest.castShadow = true; torso.add(chest);
const neck = new THREE.Object3D(); neck.position.y = 0.72; torso.add(neck);
const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 24, 16), mat); head.position.y = 0.2; head.castShadow = true; neck.add(head);
const uaA = joint(torso, -0.2, 0.66, 0.32, 0.055), laA = joint(uaA, 0, -0.38, 0.3, 0.05);
const uaB = joint(torso, 0.2, 0.66, 0.32, 0.055), laB = joint(uaB, 0, -0.38, 0.3, 0.05);
const ulA = joint(hips, -0.1, 0, 0.42, 0.07), llA = joint(ulA, 0, -0.5, 0.4, 0.06);
const ulB = joint(hips, 0.1, 0, 0.42, 0.07), llB = joint(ulB, 0, -0.5, 0.4, 0.06);
const D2R = Math.PI / 180, ORBIT = ${js(p.orbitDegrees)} * D2R;
function draw(t) {
  const a = pose(t);
  uaA.rotation.z = -a[0] * D2R; laA.rotation.z = -a[1] * D2R; uaB.rotation.z = a[2] * D2R; laB.rotation.z = a[3] * D2R;
  ulA.rotation.z = -a[4] * D2R; llA.rotation.z = -a[5] * D2R; ulB.rotation.z = a[6] * D2R; llB.rotation.z = a[7] * D2R;
  torso.rotation.z = -a[8] * D2R; neck.rotation.z = -a[9] * D2R;
  const w = walkPhase(t); hips.position.y = 1.02 + (w === null ? 0 : 0.03 * Math.abs(Math.sin(w)));
  fig.position.x = (posX(t) - 0.5) * 4;
  const yaw = -ORBIT / 2 + ORBIT * (t / ${D});
  cam.position.set(Math.sin(yaw) * 5.2, 1.5, Math.cos(yaw) * 5.2); cam.lookAt(0, 1.0, 0);
  R.render(scene3, cam);
}
draw(0);
tl.fromTo(clock, { t: 0 }, { t: ${D}, duration: ${D}, ease: "none", onUpdate: function () { draw(clock.t); } }, 0);
${b.script}`,
    });
  },
};
