import assert from "node:assert/strict";
import { test } from "node:test";
import { ART_GROUPS, ART_STYLES, BLUEPRINTS, STYLE_PACKS, VIDEO_TYPES, recommendArtStyles, styleLibrary, videoType } from "./index.ts";

// fonts HyperFrames resolves by name (anything else silently falls back)
const FONTS = new Set(["Inter", "Montserrat", "Outfit", "Oswald", "Poppins", "Roboto", "Lato", "Playfair Display", "EB Garamond", "JetBrains Mono", "Lora", "Bebas Neue", "Anton", "Fira Code", "Permanent Marker", "Pacifico"]);

test("every art style is complete, valid and selectable as a look", () => {
  assert.equal(new Set(ART_STYLES.map((s) => s.id)).size, ART_STYLES.length, "ids are unique");
  for (const s of ART_STYLES) {
    assert.match(s.id, /^[a-z][a-z0-9-]{0,47}$/, s.id);
    assert.ok(ART_GROUPS[s.group], `${s.id} group`);
    assert.ok(s.formats.length && s.suits.length && s.recipe && s.palette.length, `${s.id} fields`);
    for (const c of [...s.palette, s.tokens["color-bg"], s.tokens["color-fg"], s.tokens["color-accent"], s.tokens["color-surface"]]) assert.match(c, /^#[0-9a-f]{6}$/i, `${s.id} ${c}`);
    assert.ok(FONTS.has(s.tokens["font-body"]) && FONTS.has(s.tokens["font-display"]), `${s.id} fonts resolve`);
    assert.deepEqual(STYLE_PACKS[s.id].tokens, s.tokens);
  }
});

test("recommendations respect the format and match the topic", () => {
  const recs = recommendArtStyles({ topic: "the fourth dimension, space and physics", format: "vertical" });
  assert.equal(recs.length, 3);
  for (const r of recs) assert.ok(ART_STYLES.find((s) => s.id === r.id)!.formats.includes("vertical"));
  assert.match(recs[0].why, /fits: .*(space|physics|dimensions)/);
  assert.ok(!recommendArtStyles({ topic: "explained simply" }).some((r) => /\bai\b/.test(r.why)), "no substring matches");
  const wide = recommendArtStyles({ topic: "cyberpunk city", format: "wide", n: 1 });
  assert.equal(wide[0].id, "neon-megacity");
});

test("video types point at real styles and a blueprint, and lead the recommendations", () => {
  assert.ok(VIDEO_TYPES.length >= 8);
  for (const t of VIDEO_TYPES) { assert.ok(BLUEPRINTS[t.blueprint], t.id); assert.ok(t.styles.length && t.tools.length, t.id); }
  assert.equal(recommendArtStyles({ topic: "rome", format: "wide", prefer: videoType("history")!.styles })[0].id, "map-desk");
});

test("every art style has a sample film and the prompts that made it", () => {
  for (const s of ART_STYLES) {
    const f = styleLibrary(s.id).films;
    assert.ok(f.length && f[0].video && f[0].styleYourIdea.includes("[YOUR IDEA HERE]") && f[0].exact, s.id);
  }
});
