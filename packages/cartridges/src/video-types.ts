/**
 * Video types: the first question when a video is made. Each type sets the format, the art styles
 * that suit it, how the script is written and which tools/skills the agent builds it with.
 */
import { ART_STYLES } from "./art-styles.ts";
import LEMO from "./lemo-styles.json" with { type: "json" };
import LIBRARY from "./style-library.json" with { type: "json" };

export type VideoType = {
  id: string;
  title: string;
  icon: string;
  blurb: string;
  blueprint: "documentary" | "short" | "product_ad" | "code_explainer";
  styles: string[]; // suggested art styles, best first
  script: string; // how to write the script for this type
  tools: string[]; // skills/tools the agent should reach for, most important first
};

export const VIDEO_TYPES: VideoType[] = [
  { id: "youtube", title: "YouTube video", icon: "▶️", blurb: "You on camera, edited like a big channel: cards, quotes, numbers, maps.",
    blueprint: "documentary", styles: ["creator-glass", "dark-documentary"],
    script: "Hook in the first 10 seconds with the payoff promised, then chapters of one point each with proof on screen; end on the one thing to do next. If there is footage, keep the speaker's own words.",
    tools: ["edigator rough cut", "yt-* graphics", "shot-director", "hyperframes"] },
  { id: "explainer", title: "Explainer", icon: "💡", blurb: "How something works, in plain words, with diagrams and motion.",
    blueprint: "short", styles: ["paper-collage", "flat-vector-science", "glowing-3d-explainer", "dark-data-grid", "whiteboard-doodle", "isometric-world"],
    script: "Hook question, then one idea per shot, each built on the last; end on the answer.",
    tools: ["hyperframes", "anidoodle", "huashu-art-motion"] },
  { id: "science-math", title: "Science & maths", icon: "🧮", blurb: "Physics, maths and space with exact animated diagrams.",
    blueprint: "short", styles: ["flat-vector-science", "chalkboard", "glowing-3d-explainer", "raymarched-scifi", "blueprint"],
    script: "Start from something the viewer can picture, then add one rule at a time. Show, then name.",
    tools: ["manim", "hyperframes", "anidoodle"] },
  { id: "what-if", title: "What-if short", icon: "❓", blurb: "Faceless 'what happens if…' short, step by step.",
    blueprint: "short", styles: ["what-if-3d", "glowing-3d-explainer", "cartoon-3d", "claymation"],
    script: "Open on the what-if in under 2 seconds, then a fast chain of consequences, each a new visual.",
    tools: ["faceless-shorts", "hyperframes", "anidoodle"] },
  { id: "history", title: "History & documentary", icon: "🏛️", blurb: "Stories from the past with maps, archive and paper.",
    blueprint: "documentary", styles: ["map-desk", "sumi-e-scroll", "papyrus-scroll", "woodblock-print", "paper-collage", "film-noir"],
    script: "Set the place and year first, then the turning point, then why it still matters.",
    tools: ["lemo-opuscar", "huashu-art-motion", "hyperframes"] },
  { id: "story", title: "Story / cartoon", icon: "🎭", blurb: "A short animated story with characters.",
    blueprint: "short", styles: ["construction-paper", "primetime-cartoon", "cel-classic", "anime-summer", "claymation", "comic-pop"],
    script: "Setup, a problem, a turn, a payoff. Short spoken lines a character could really say.",
    tools: ["anidoodle", "huashu-art-motion", "hyperframes"] },
  { id: "data", title: "Data & news", icon: "📊", blurb: "Charts, numbers and maps that explain a trend.",
    blueprint: "documentary", styles: ["dark-data-grid", "data-3d", "map-desk", "flat-minimal", "breaking-news"],
    script: "Lead with the one number that surprises, then show where it comes from, then what it means.",
    tools: ["hyperframes", "manim"] },
  { id: "product", title: "Product launch", icon: "🚀", blurb: "A launch or promo video for an app, site or product.",
    blueprint: "product_ad", styles: ["studio-product", "glass-ui", "holographic-3d", "flat-minimal", "neon-megacity"],
    script: "The problem in one line, the product solving it on screen, one memorable payoff, the call to action.",
    tools: ["brag", "hyperframes", "anidoodle"] },
  { id: "tutorial", title: "Screen tutorial", icon: "🖥️", blurb: "A screen recording turned into a clear demo or how-to.",
    blueprint: "code_explainer", styles: ["flat-minimal", "dark-data-grid", "studio-product"],
    script: "Say the goal, then each step as you do it, one action per sentence; recap at the end.",
    tools: ["openscreen", "hyperframes"] },
  { id: "talking-head", title: "Edit my footage", icon: "🎬", blurb: "Cut a recording: silences, filler words, captions, b-roll.",
    blueprint: "short", styles: ["flat-minimal", "paper-collage", "marker-crayon", "kinetic-type"],
    script: "Keep the speaker's own words; write only titles, captions and on-screen text.",
    tools: ["edigator rough cut", "hyperframes"] },
  { id: "remake", title: "Copy a video's style", icon: "🎞️", blurb: "Paste a reference video; the agent studies every shot and remakes the style for your idea.",
    blueprint: "short", styles: ["what-if-3d", "anime-history-short", "cartoon-3d", "painterly-concept"],
    script: "Study the reference's script shape (hook, beats, payoff, line length) and write yours to the same shape.",
    tools: ["watch", "rea-video", "shot-director", "threejs-fundamentals", "hyperframes"] },
  { id: "auto", title: "Idea → full video", icon: "✨", blurb: "Give an idea; the agent researches, writes and builds it all.",
    blueprint: "short", styles: ["paper-collage", "glowing-3d-explainer", "cartoon-3d"],
    script: "Research first, then a script with sources noted; every claim checkable.",
    tools: ["openmontage", "hyperframes", "anidoodle"] },
];

export const videoType = (id: string) => VIDEO_TYPES.find((t) => t.id === id);

/** The prompt library: for each art style, the sample films and the exact prompts that made them. */
export type LibraryFilm = { title: string; section: string; video: string | null; styleYourIdea: string; exact: string };
function lemoFilm(id: string): LibraryFilm[] | undefined {
  const s = LEMO.find((x) => `lemo-${x.slug}` === id);
  const ask = (idea: string) => `Make a video in the Lemo-Opuscar "${s!.title}" style (~/lemo-opuscar/styles/${s!.slug}/STYLE.md). Idea: ${idea}`;
  return s && [{ title: s.film, section: "Lemo-Opuscar", video: `https://lemomo-ai.github.io/lemo-opuscar-films/${s.slug}.mp4`, styleYourIdea: ask("[YOUR IDEA HERE]"), exact: ask(s.line) }];
}
export const styleLibrary = (id: string) => ({
  films: lemoFilm(id) ?? ((LIBRARY.styles as Record<string, LibraryFilm[]>)[id] ?? []).map((f) => ({ ...f, video: f.video ? LIBRARY.mediaBase + f.video : null })),
});
export const LIBRARY_GENERAL = LIBRARY.general;
export const LIBRARY_ENHANCE = LIBRARY.enhance.map((e) => ({ ...e, video: e.video ? LIBRARY.mediaBase + e.video : null }));
export const LIBRARY_SOURCE = LIBRARY.source;

/** Every script is written, then rewritten with the humanizer before anyone sees it. */
export const SCRIPT_RULE = "Plan the shots with the shot-director skill. Write the script for the video type, then rewrite it with the humanizer (the humanizer skill if you have it, otherwise the get_writing_guide tool) so it reads like a person wrote it. Show the user the script and wait for their OK before building.";

// every suggested style must exist
for (const t of VIDEO_TYPES) for (const s of t.styles) if (!ART_STYLES.some((a) => a.id === s)) throw new Error(`video type ${t.id}: unknown art style ${s}`);
