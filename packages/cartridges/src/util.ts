// Shared helpers for writing HyperFrames scene files safely.

export interface Ctx {
  shotId: string;
  width: number;
  height: number;
  durationSec: number;
  fps: number;
  /** Project-relative path of an asset, e.g. "assets/cam.mp4" (no leading slash). */
  assetSrc: (assetId: string) => string;
  /** The project's graphics look and animation (YouTube graphics follow it). */
  graphics?: { look?: string; motion?: string; speed?: number };
}

/** Escape user text for HTML element content and attribute values. */
export const esc = (s: string) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** JSON for embedding in an inline <script>: cannot close the script tag. */
export const js = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const r2 = (n: number) => Math.round(n * 1000) / 1000;

/** A whole scene file: one <template> with the root styled as #root and one registered paused timeline. */
export function scene(ctx: Ctx, parts: { css: string; body: string; script: string }): string {
  const { shotId: id, width, height } = ctx;
  return `<template>
<style>
#root { position: absolute; inset: 0; overflow: hidden; font-family: var(--font-body, Inter), Inter, sans-serif; }
${parts.css}
</style>
<div id="root" data-composition-id="${id}" data-width="${width}" data-height="${height}">
${parts.body}
</div>
<script>
(function () {
const tl = gsap.timeline({ paused: true });
${parts.script}
window.__timelines["${id}"] = tl;
})();
</script>
</template>`;
}

/** Time to start the exit animation: never before the entrance finishes. */
export const exitAt = (ctx: Ctx, len = 0.5) => r2(Math.max(ctx.durationSec - len - 1 / ctx.fps, Math.min(1.2, ctx.durationSec * 0.6)));
