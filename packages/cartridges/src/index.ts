// Cartridge registry (plan §1 OCP: new styles register here; the timeline engine never changes)
// plus the presets the Combo Builder offers: format blueprints, visual style packs, sound palettes.
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { lowerThird, smartScreen, titleCard, voxChart, voxHighlight, voxTimeline } from "./editorial.ts";
import { stickman2d, stickman3d } from "./stickman.ts";
import { YOUTUBE_GRAPHICS } from "./youtube.ts";
import { UI_AD } from "./ui-ad.ts";
import { DOC_KIT } from "./doc-kit.ts";
import { DOC_PLATES } from "./doc-plates.ts";
import { DOC_CINEMA } from "./doc-cinema.ts";
import type { Ctx } from "./util.ts";
import { ART_STYLES } from "./art-styles.ts";

export * from "./art-styles.ts";
export * from "./video-types.ts";
export { GRAPHICS_FONTS, LOOKS, MOTIONS, isGraphic } from "./youtube.ts";
export { evidenceBoxes, placeMark } from "./doc-plates.ts";
export { crowdLit } from "./doc-cinema.ts";

export type { Ctx } from "./util.ts";

export interface Cartridge {
  id: string;
  title: string;
  description: string;
  props: z.ZodType;
  vendor?: readonly "three"[];
  render(props: any, ctx: Ctx): string;
}

export const CARTRIDGES: Record<string, Cartridge> = Object.fromEntries(
  [titleCard, lowerThird, smartScreen, voxHighlight, voxChart, voxTimeline, stickman2d, stickman3d, ...YOUTUBE_GRAPHICS, ...UI_AD, ...DOC_KIT, ...DOC_PLATES, ...DOC_CINEMA].map((c) => [c.id, c as Cartridge]),
);

/** Validate props and render the scene file. Throws a readable error for bad props. */
export function renderCartridge(id: string, props: unknown, ctx: Ctx): { html: string; vendor: readonly string[] } {
  const c = CARTRIDGES[id];
  if (!c) throw new Error(`unknown cartridge "${id}". Available: ${Object.keys(CARTRIDGES).join(", ")}`);
  const parsed = c.props.safeParse(props ?? {});
  if (!parsed.success) throw new Error(`cartridge ${id}: ${z.prettifyError(parsed.error)}`);
  return { html: c.render(parsed.data, ctx), vendor: c.vendor ?? [] };
}

/** Props with defaults filled in (what gets stored on the shot). */
export function cartridgeDefaults(id: string, props: unknown): Record<string, unknown> {
  return CARTRIDGES[id].props.parse(props ?? {}) as Record<string, unknown>;
}

/** For agents and the web UI: id, title, description and a JSON Schema of the props. */
export function cartridgeCatalog() {
  return Object.values(CARTRIDGES).map((c) => ({ id: c.id, title: c.title, description: c.description, props: z.toJSONSchema(c.props, { io: "input" }) }));
}

/** Absolute path of a vendored browser library a cartridge needs (three's "exports" hides its classic build). */
export const VENDOR_FILES: Record<string, string> = {
  three: fileURLToPath(new URL("../node_modules/three/build/three.min.js", import.meta.url)),
  gsap: fileURLToPath(new URL("../node_modules/gsap/dist/gsap.min.js", import.meta.url)),
};

// ---- Combo Builder presets -------------------------------------------------

export const BLUEPRINTS = {
  documentary: { title: "Documentary", width: 1920, height: 1080, fps: 30, captions: false },
  short: { title: "Short (9:16)", width: 1080, height: 1920, fps: 30, captions: true },
  product_ad: { title: "Product ad", width: 1920, height: 1080, fps: 60, captions: true },
  code_explainer: { title: "Code explainer", width: 1920, height: 1080, fps: 30, captions: false },
} as const;

export const STYLE_PACKS: Record<string, { title: string; tokens: Record<string, string> }> = {
  "noir-doc": { title: "Noir documentary", tokens: { "color-bg": "#0f0f12", "color-surface": "#23232b", "color-fg": "#f5f5f0", "color-accent": "#e8b04b", "font-body": "Inter" } },
  "vox-paper": { title: "Vox paper", tokens: { "color-bg": "#efe8da", "color-surface": "#ffffff", "color-fg": "#1d1b18", "color-accent": "#ffd400", "font-body": "Lato" } },
  "neon-tech": { title: "Neon tech", tokens: { "color-bg": "#07080f", "color-surface": "#141830", "color-fg": "#e6f1ff", "color-accent": "#38f9d7", "font-body": "JetBrains Mono" } },
  "clean-light": { title: "Clean light", tokens: { "color-bg": "#fafafa", "color-surface": "#ffffff", "color-fg": "#16161a", "color-accent": "#3f5efb", "font-body": "Poppins" } },
};
// Every art style is also a look: picking it restyles every shot with its tokens.
for (const s of ART_STYLES) STYLE_PACKS[s.id] = { title: s.title, tokens: { ...s.tokens } };
