// MCP tool surface (plan §4.3): small, semantic tools over the same ops the web editor uses.
import { readFile } from "node:fs/promises";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ART_GROUPS, ART_STYLES, LIBRARY_GENERAL, SCRIPT_RULE, VIDEO_TYPES, artStyle, artStyleSummary, recommendArtStyles, styleLibrary, videoType } from "@editor/cartridges";
import * as access from "./access.ts";
import { AutoOptions, startAuto } from "./autopilot.ts";
import * as doc from "./documentary.ts";
import * as find from "./finders.ts";
import * as ops from "./ops.ts";
import { CAPTION_STYLES } from "@editor/hyperframes-bridge";
import { CAPTION_STYLE_IDS, Crop } from "@editor/schema";
import { events } from "./store.ts";
import * as yt from "./youtube.ts";

const Id = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/, "lowercase letters, digits and '-', starting with a letter");
const Frame = z.number().int().nonnegative();
const Frames = z.number().int().positive();
const Hook = z.object({ event: z.enum(["onEnter", "onHighlight", "onExit"]), offsetFrames: z.number().int().default(0), sfxTag: z.string() });
const Version = z.number().int().nonnegative().optional().describe("the version you last saw; the edit is refused if someone changed the project since");

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
const ok = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] as Content[] });
const fail = (e: unknown) => ({ content: [{ type: "text" as const, text: `Error: ${e instanceof Error ? e.message : String(e)}` }] as Content[], isError: true });
const short = (p: { version: number }) => ({ ok: true, version: p.version });

// How every shot is made, so a film reads as filmed and not as a slideshow (the house method for code scenes and cartridges).
export const CINEMA = `Cinema method, for every shot you build or plan:
- Write a shot brief first: Shot (name, seconds), Design (what is in frame, all on-screen text in quotes), Animation (each move with its time), Lighting (key direction, rim, haze), Finish (grade, vignette, almost no grain).
- One idea per shot; reveal elements one after another, never all at once. Widgets ~3 s, cinematic shots 4-6 s, slow reveals ~8 s (in a documentary the voice sets the length).
- The camera always moves, slowly: a push-in or drift with parallax (planes at different depths moving at different rates). Never a static slide. Ease every move; end on a moment of stillness.
- A lit backdrop with soft haze and one key light direction, never flat black; a rim on the subject; a gentle vignette; grain very low (no SVG feTurbulence grain: it renders opaque black). Bloom is a thin bright edge plus layered haze, never a flat glow.
- Callouts: a thin white leader line from a point on the subject to a bold label over a lighter sub-line. Widgets pop in with a slight overshoot and shrink away before the cut. Cards stay square to camera.
- Text stays readable and fully inside the frame at the first, middle and last frame. One palette and grade for the whole film. Every number on screen is the real one; mastheads, logos and names are original.
- One frame before the full render: render_shot_stills at the hero moment, compare it with the brief, fix, and only then export.
- The doc-* cartridges (doc-title, doc-graph, doc-rail, doc-crowd, doc-versus, doc-headline, doc-photo, doc-object, doc-route and the rest) already follow these rules: prefer them for documentary shots.`;

// Sent to every agent on connect: pick the look first, and let the user choose before building.
const INSTRUCTIONS = `Edigator is a video editor that a person and you edit together. Making a video is a step-by-step conversation; at each step ask one short question and wait for the answer.
1. Video type: call list_video_types and ask what kind of video they want (offer the types by title). Skip if they already said.
2. Art style: call recommend_art_style with the topic, format and videoType. Name YOUR best pick and why in one line, plus two runner-ups, each with its preview link (the editor's address + "preview", e.g. http://127.0.0.1:7331/app#/style/paper-collage, which plays the style's sample film). They can also browse all ${ART_STYLES.length} styles in the editor. Wait for their choice.
   For "Copy a video's style" (videoType remake): study the reference with the watch skill (every frame and the transcript) and rea-video (shot by shot), then write a detailed style prompt in Markdown: look, palette, lighting, characters, camera moves, scene direction, script shape and timing, so a remake is one-of-one. Save it with set_brief stylePrompt and show it to the user.
3. Script: ${SCRIPT_RULE}
4. Build: create_project with videoType, artStyle, topic and the approved script (or set_brief on an existing project). Call get_art_style: its "prompts" are the exact prompts that made the style's sample films. Use "styleYourIdea" with [YOUR IDEA HERE] replaced by the user's idea as the brief for the build, and the recipe, palette, captions, texture, motion and sound for the details; never mix looks in one film.
   Use the tools the video type lists (get_project_context shows them): shot-director to plan every shot and camera move; threejs-* skills for 3D styles; manim for exact maths/physics (render MP4, add as media); anidoodle or huashu-art-motion for drawn scenes; still-to-film for images and stills; brag for product launches; faceless-shorts for what-if shorts; OpenScreen recordings for tutorials; openmontage for a full idea-to-video run; everything else as hyperframes code scenes. Check the result with check_project and render_shot_stills before export.
If the project already has a video type, art style, style prompt or script (get_project_context), keep them unless the user asks to change them.
Changing the art style is a rebuild, not a recolour: when get_project_context shows "restyle", rebuild every pending shot from scratch in the new style (create_code_scene, same shotId and timing), one shot at a time, checking each with render_shot_stills, until nothing is pending.
${CINEMA}`;

/** who: the signed-in user (accounts on: only their projects, plan limits on export) or null (the local owner). */
export function buildMcpServer({ by = "agent", who = null as access.Who } = {}): McpServer {
  const s = new McpServer({ name: "edigator", version: "1.0.0" }, { instructions: INSTRUCTIONS });
  const tool = <A extends z.ZodRawShape>(name: string, description: string, shape: A, fn: (a: z.infer<z.ZodObject<A>>) => Promise<any>) =>
    s.registerTool(name, { description, inputSchema: shape }, async (a: any) => {
      try {
        // every tool that names a project may only touch one of yours (create_project makes a new one)
        if (typeof a?.projectId === "string" && name !== "create_project") access.assertOwns(who, a.projectId);
        if (typeof a?.path === "string") access.assertAssetPath(who, a.path);
        return await fn(a);
      } catch (e) { return fail(e); }
    });

  tool("list_projects", "List projects, newest first.", {}, async () => ok(await access.listFor(who)));

  tool("list_video_types", "The kinds of video Edigator makes (explainer, what-if short, history, product launch, …): each with its format, suggested art styles, how to write its script and which tools to build it with. Ask the user which one first.", {},
    async () => ok(VIDEO_TYPES));

  tool("get_writing_guide", "The humanizer writing guide: rules for rewriting a script so it reads like a person wrote it. Apply it to every script before showing it to the user.", {},
    async () => ok(await readFile(new URL("../guides/humanizer.md", import.meta.url), "utf8")));

  tool("list_art_styles", "The art style library: every whole-film look (id, group, formats, what it suits). Filter by format: vertical (9:16 shorts) or wide (16:9).", {
    format: z.enum(["vertical", "wide"]).optional(),
  }, async ({ format }) => ok({ groups: ART_GROUPS, styles: ART_STYLES.filter((x) => !format || x.formats.includes(format)).map(artStyleSummary) }));

  tool("recommend_art_style", "Rank art styles for a video idea. Use the top pick as your recommendation, then ASK the user to confirm (or pick another) before building.", {
    topic: z.string().min(2).describe("what the video is about, in a few words"),
    format: z.enum(["vertical", "wide"]).optional(), mood: z.string().optional(), n: z.number().int().min(1).max(8).default(3),
    videoType: z.string().optional().describe("the video type id the user chose (list_video_types); its suggested styles rank first"),
  }, async ({ videoType: vt, ...a }) => ok(recommendArtStyles({ ...a, prefer: vt ? videoType(vt)?.styles : undefined }).map((r) => ({ ...r, preview: `/app#/style/${r.id}` }))));

  tool("get_art_style", "Everything needed to build in one art style: palette, tokens, captions, texture, motion, sound, the shot recipe and the exact prompts that made its sample films (fill [YOUR IDEA HERE]).", { id: z.string() },
    async ({ id }) => { const st = artStyle(id); if (!st) throw new Error(`unknown art style "${id}"`); return ok({ ...st, preview: `/app#/style/${id}`, prompts: styleLibrary(id).films, startHere: LIBRARY_GENERAL }); });

  tool("create_project", "Create an empty project. Only after the user has confirmed an art style (see recommend_art_style). Pick a blueprint (format) and artStyle; times everywhere are integer frames at the project's fps.", {
    projectId: Id,
    artStyle: z.string().optional().describe("art style id the user chose (list_art_styles); sets the look and is remembered on the project"),
    videoType: z.string().optional().describe("video type id the user chose (list_video_types)"),
    topic: z.string().max(500).optional().describe("what the video is about"),
    script: z.string().max(20000).optional().describe("the humanized script the user approved"),
    reference: z.string().max(500).optional().describe("reference video link, for videoType remake"),
    blueprint: z.enum(["documentary", "short", "product_ad", "code_explainer"]).default("documentary"),
    stylePack: z.string().default("noir-doc").describe("noir-doc, vox-paper, neon-tech, clean-light"),
    soundPalette: z.string().default("subtle").describe("none, subtle, punchy"),
    styleTokens: z.record(z.string(), z.string()).optional().describe("override style CSS variables (no leading --)"),
    width: z.number().int().min(16).max(7680).optional().describe("override the blueprint's size"),
    height: z.number().int().min(16).max(7680).optional(),
    fps: z.union([z.literal(30), z.literal(60)]).optional(),
  }, async (a) => ok(ops.summary(await access.createFor(who, a, by))));

  tool("get_project_context", "Settings, style CSS, assets, every clip (scene HTML omitted) and the transcript as frame:word, optionally for one chapter. Read this before editing.", {
    projectId: Id, chapterId: Id.optional(),
  }, async ({ projectId, chapterId }) => ok(JSON.stringify(ops.summary(await ops.getProject(projectId), chapterId), null, 2) + "\n\n" + ops.SCENE_RULES));

  tool("list_cartridges", "Ready-made shot types with their props (JSON Schema), plus style packs and sound palettes. Cartridges cost no tokens and are pre-checked.", {}, async () => ok(ops.catalog()));

  tool("add_asset", "Register a local media file (absolute path). Ingest (proxy, waveform, silences, transcript if a local model exists) runs in the background.", {
    projectId: Id, assetId: Id, path: z.string(), kind: z.enum(["video", "audio", "image"]).optional(),
  }, async ({ projectId, ...a }) => ok(await ops.addAsset(projectId, a, by)));

  tool("add_media_clip", "Place (or replace, by clipId) a clip from an asset. Omit durationFrames to use the whole file.", {
    projectId: Id, track: z.enum(["video", "audio"]), clipId: Id, assetId: Id, startFrame: Frame, durationFrames: Frames.optional(),
    mediaStartFrame: Frame.optional().describe("trim: where in the source to start"),
    volume: z.number().min(0).max(3.98).optional(), hasAudio: z.boolean().optional().describe("video: keep its sound"),
    role: z.enum(["voice", "music", "sfx"]).optional().describe("audio: music ducks under voice"), expectedVersion: Version,
  }, async ({ projectId, expectedVersion, ...a }) => ok(short(await ops.addMediaClip(projectId, a, { expectedVersion, by }))));

  tool("update_clip", "Move, trim or retune a clip; for cartridge shots, change props (merged) or sfxHooks.", {
    projectId: Id, clipId: Id, startFrame: Frame.optional(), durationFrames: Frames.optional(), mediaStartFrame: Frame.optional(),
    volume: z.number().min(0).max(3.98).optional(), hasAudio: z.boolean().optional(), role: z.enum(["voice", "music", "sfx"]).optional(),
    zoom: z.object({ scale: z.number().min(1).max(3), x: z.number().min(0).max(1).optional(), y: z.number().min(0).max(1).optional(), move: z.enum(["hold", "slow"]).optional() }).nullable().optional().describe("footage only: punch in. hold = tighter framing, slow = pushes in across the clip; x,y = focus 0 to 1; null removes it"),
    crop: Crop.nullable().optional().describe("footage only: fill the frame (a wide shot in a vertical video) centred on x, 0 to 1 across the picture; x2 drifts there over the clip; path [[source second, x], …] follows a person (make_shorts fills it); split {fx, fy, fw} puts the picture on top and that face below; null fits the whole picture back in"),
    props: z.record(z.string(), z.unknown()).optional(), sfxHooks: z.array(Hook).optional(), expectedVersion: Version,
  }, async ({ projectId, clipId, expectedVersion, ...ch }) => ok(short(await ops.updateClip(projectId, clipId, ch, { expectedVersion, by }))));

  tool("beat_edit", "Cut footage to the beat of a music track: each cut is a whole number of beats, laid back to back, with the music placed so its beats land on the cuts. The music asset must have finished importing (it then has a beat grid). crop fills a wide shot into a vertical frame around x.", {
    projectId: Id, musicAssetId: Id, musicStartSec: z.number().min(0).optional().describe("where in the track to start, e.g. just before its drop; moved to the next beat"),
    replace: z.boolean().optional().describe("clear the video track first"), musicVolume: z.number().min(0).max(3.98).optional(),
    cuts: z.array(z.object({ assetId: Id, startSec: z.number().min(0), beats: z.number().positive(), crop: z.object({ x: z.number().min(0).max(1), x2: z.number().min(0).max(1).optional() }).optional(), zoom: z.object({ scale: z.number().min(1).max(3), x: z.number().min(0).max(1).optional(), y: z.number().min(0).max(1).optional(), move: z.enum(["hold", "slow"]).optional() }).optional() })).min(1),
    expectedVersion: Version,
  }, async ({ projectId, expectedVersion, ...a }) => ok(short(await ops.beatEdit(projectId, a, { expectedVersion, by }))));

  tool("split_clip", "Split a video or audio clip in two at a timeline frame.", { projectId: Id, clipId: Id, atFrame: Frame, expectedVersion: Version },
    async ({ projectId, clipId, atFrame, expectedVersion }) => ok(short(await ops.splitClip(projectId, clipId, atFrame, { expectedVersion, by }))));

  tool("remove_clip", "Remove a clip from any track.", { projectId: Id, clipId: Id, expectedVersion: Version },
    async ({ projectId, clipId, expectedVersion }) => ok(short(await ops.removeClip(projectId, clipId, { expectedVersion, by }))));

  tool("insert_cartridge_shot", "Place (or replace, by shotId) a ready-made shot: title-card, lower-third, smart-screen, vox-highlight, vox-chart, vox-timeline, stickman-2d, stickman-3d, the YouTube graphics yt-list, yt-quote, yt-number, yt-compare, yt-chapter, yt-label, yt-date, yt-map, yt-media, and the cinematic documentary shots doc-title, doc-graph, doc-rail, doc-crowd, doc-versus, doc-headline, doc-photo, doc-object, doc-route, doc-counter, doc-bars, doc-news, doc-record, doc-evidence, doc-satellite. To turn a graphic into another kind, insert the new one with the same shotId and times. Props are validated; see list_cartridges.", {
    projectId: Id, shotId: Id, cartridgeId: z.string(), startFrame: Frame, durationFrames: Frames,
    props: z.record(z.string(), z.unknown()).default({}), sfxHooks: z.array(Hook).optional(), expectedVersion: Version,
  }, async ({ projectId, expectedVersion, ...a }) => ok(short(await ops.insertCartridge(projectId, a, { expectedVersion, by }))));

  tool("create_code_scene", "Create or replace (by shotId) a bespoke code scene, then run the HyperFrames check. Fix every error it reports, then call render_shot_stills and look.\n\n" + ops.SCENE_RULES + "\n\n" + CINEMA, {
    projectId: Id, shotId: Id, startFrame: Frame, durationFrames: Frames,
    htmlSource: z.string().min(1).describe("the full scene file: <template>…</template>"), expectedVersion: Version,
  }, async ({ projectId, expectedVersion, ...a }) => ok(await ops.upsertCodeScene(projectId, a, { expectedVersion, by })));

  tool("auto_rough_cut", "Cut silences (and filler words like um/uh when there is a transcript) out of a video clip, closing the gaps and moving later clips earlier.", {
    projectId: Id, clipId: Id, minSilenceSec: z.number().min(0.1).max(5).default(0.3), padSec: z.number().min(0).max(0.5).default(0.08),
    removeFillers: z.boolean().default(true), expectedVersion: Version,
  }, async ({ projectId, clipId, expectedVersion, ...a }) => ok(await ops.roughCut(projectId, clipId, a, { expectedVersion, by })));

  tool("get_transcript", "Read what is said in a video or audio clip, word by word: each word's index i, text, source times, whether it is cut, and its film frame. Fillers are flagged. Pieces of one recording left by earlier cuts are read (and edited) as one.", {
    projectId: Id, clipId: Id,
  }, async ({ projectId, clipId }) => {
    const t = await ops.getTranscript(projectId, clipId);
    return ok({ ...t, words: t.words.map((w) => `${w.i}${w.cut ? "x" : ""}${w.filler ? "*" : ""}:${w.text}`).join(" "),
      key: "index:word; x = cut, * = filler. Pass indexes to cut_words / restore_words." });
  });

  tool("cut_words", "Edit by text: cut words out of a clip (by index ranges from get_transcript, or every time a phrase is said). The video is cut there and later clips move up. Undo with undo.", {
    projectId: Id, clipId: Id, ...ops.CutWordsInput.shape, expectedVersion: Version,
  }, async ({ projectId, clipId, expectedVersion, ...a }) => ok(await ops.cutWords(projectId, clipId, a, { expectedVersion, by })));

  tool("restore_words", "Bring cut words back (by index ranges from get_transcript); no ranges brings back the whole recording.", {
    projectId: Id, clipId: Id, ranges: ops.CutWordsInput.shape.ranges, expectedVersion: Version,
  }, async ({ projectId, clipId, expectedVersion, ...a }) => ok(await ops.restoreWords(projectId, clipId, a, { expectedVersion, by })));

  tool("cleanup_speech", "One-click speech cleanup on a clip with a transcript: cut filler words, false starts (keeps the last take) and shorten long pauses. Returns what was cut and the seconds saved. dryRun: true only reports it (the dead air, fillers and false starts, and the length you would land on) and cuts nothing.", {
    projectId: Id, clipId: Id, ...ops.CleanupInput.shape, expectedVersion: Version,
  }, async ({ projectId, clipId, expectedVersion, ...a }) => ok(await ops.cleanupSpeech(projectId, clipId, a, { expectedVersion, by })));

  tool("import_transcript", "Attach word timings to an asset (when no local speech model is installed): [{text,start,end}] in seconds of the source.", {
    projectId: Id, assetId: Id, words: z.array(z.object({ text: z.string(), start: z.number(), end: z.number() })),
  }, async ({ projectId, assetId, words }) => ok(short(await ops.importTranscript(projectId, assetId, words, { by }))));

  tool("set_captions", `Turn word-synced captions on or off and pick their look: ${Object.entries(CAPTION_STYLES).map(([k, v]) => `${k} (${v.note})`).join("; ")}. A new style brings its own words per line unless you give one. On a tall video they stay clear of the Shorts buttons.`, {
    projectId: Id, enabled: z.boolean().optional(), style: z.enum(CAPTION_STYLE_IDS).optional(), wordsPerLine: z.number().int().min(1).max(8).optional(),
    emoji: z.boolean().optional().describe("an emoji after a few keywords; off unless the user wants it"), expectedVersion: Version,
  }, async ({ projectId, expectedVersion, ...a }) => ok(short(await ops.setCaptions(projectId, a, { expectedVersion, by }))));

  const { stylePack: _sp, ...shortsShape } = ops.ShortsOptions.shape;
  tool("make_shorts", "Cut a long talking video into vertical shorts, one new project per clip: the crop follows the speaker, Shorts captions, a hook card, and a suggested title, description and hashtags. Read the transcript (get_project_context) and pass your own picks (startSec, endSec, title) when you can judge the best moments: each should be one complete thought, 20 to 60 s, with a strong first 3 seconds. Without picks a built-in finder chooses. Every clip comes back with a 0-100 score and a one-line reason: a rule of thumb (complete thought, hook, dead air, pace, length), not a prediction of views; say so to the user. autoEdit (default on) then cuts pauses and fillers in each. Waits until done.", {
    projectId: Id, ...shortsShape, autoEdit: z.boolean().default(true),
  }, async ({ projectId, autoEdit, ...a }) => {
    const out = await access.makeShortsFor(who, projectId, a, by);
    if (autoEdit) for (const s of out.shorts) {
      const r = await (await startAuto(s.projectId, { pace: "fast", graphics: false }, { who })).done;
      if (r?.status === "error") Object.assign(s, { autoEditError: r.error });
    }
    return ok({ ...out, next: "Check a clip with render_shot_stills (shotId hook) or export them all with export_shorts." });
  });

  tool("export_shorts", "Render every short made from this project (or only projectIds) to MP4, one after another, named by title, with a .txt of title, description and hashtags beside each. Waits until done.", {
    projectId: Id, projectIds: z.array(Id).optional(),
  }, async ({ projectId, projectIds }) => {
    const job = access.exportShortsFor(who, projectId, projectIds);
    const end = await new Promise<ops.Job>((resolve) => { const on = (e: ops.Job) => { if (e.id === job.id && (e.state === "done" || e.state === "error")) { events.off("job", on); resolve(e); } }; events.on("job", on); });
    if (end.state === "error") throw new Error(end.error);
    return ok(end.result);
  });

  tool("attach_sound_design", "Set a shot's sound hooks. sfxTag: a palette tag (transition, reveal, highlight, build, hit, success), a built-in (whoosh, pop, click, riser, impact, ding), or \"el:<prompt>\" for ElevenLabs (server needs ELEVENLABS_API_KEY). Music ducks under voice and the mix is -14 LUFS automatically.", {
    projectId: Id, shotId: Id, sfxHooks: z.array(Hook), soundPalette: z.string().optional(),
  }, async ({ projectId, shotId, sfxHooks, soundPalette }) => {
    if (soundPalette) await ops.setStyle(projectId, { soundPalette }, { by });
    return ok(short(await ops.updateClip(projectId, shotId, { sfxHooks }, { by })));
  });

  tool("set_style", "Switch the art style (or a basic style pack) and/or override its CSS variables for every shot; optionally the sound palette. Ask the user before changing an art style they chose.", {
    projectId: Id, artStyle: z.string().optional(), stylePack: z.string().optional(), tokens: z.record(z.string(), z.string()).optional(), soundPalette: z.string().optional(), expectedVersion: Version,
  }, async ({ projectId, expectedVersion, ...a }) => ok(short(await ops.setStyle(projectId, a, { expectedVersion, by }))));

  tool("set_graphics", "Change every YouTube graphic (yt-* shots) at once: card look, animation style, speed, colours or font. For one shot only, use update_clip props { look, motion }.", {
    projectId: Id, ...ops.GraphicsPatch.shape, expectedVersion: Version,
  }, async ({ projectId, expectedVersion, ...a }) => ok(short(await ops.setGraphics(projectId, a, { expectedVersion, by }))));

  tool("set_brief", "Save the video type, topic and/or the approved (humanized) script on the project.", {
    projectId: Id, videoType: z.string().optional(), topic: z.string().max(500).optional(), script: z.string().max(20000).optional(),
    reference: z.string().max(500).optional().describe("link or path of a reference video to copy the style of"),
    stylePrompt: z.string().max(40000).optional().describe("the detailed Markdown style prompt written from the reference"), expectedVersion: Version,
  }, async ({ projectId, expectedVersion, ...a }) => ok(short(await ops.setBrief(projectId, a, { expectedVersion, by }))));

  tool("set_chapters", "Split a long film into chapters so work (and get_project_context) can go one chapter at a time.", {
    projectId: Id, chapters: z.array(z.object({ id: Id, title: z.string(), startFrame: Frame, endFrame: Frames })), expectedVersion: Version,
  }, async ({ projectId, chapters, expectedVersion }) => ok(short(await ops.setChapters(projectId, chapters, { expectedVersion, by }))));

  tool("get_shot_code", "Read a code scene's full HTML (the file create_code_scene takes). Read it before editing a shot.", {
    projectId: Id, shotId: Id,
  }, async ({ projectId, shotId }) => ok(JSON.stringify(await ops.getShotCode(projectId, shotId))));

  tool("edit_shot_code", "Change a code scene with exact find-and-replace edits (applied in order; each oldText must occur exactly once), then run the HyperFrames check. Read the code with get_shot_code first; look with render_shot_stills after.", {
    projectId: Id, shotId: Id, edits: z.array(z.object({ oldText: z.string().min(1), newText: z.string() })).min(1).max(40), expectedVersion: Version,
  }, async ({ projectId, shotId, edits, expectedVersion }) => ok(await ops.editShotCode(projectId, shotId, edits, { expectedVersion, by })));

  tool("render_shot_stills", "Four stills across one shot as a contact sheet, for visual QA: look for clipped or overlapping text, empty frames and dead stretches.", {
    projectId: Id, shotId: Id,
  }, async ({ projectId, shotId }) => {
    const r = await ops.shotStills(projectId, shotId);
    return { content: [{ type: "image" as const, data: (await readFile(r.sheet)).toString("base64"), mimeType: "image/jpeg" }, { type: "text" as const, text: `Full-size stills:\n${r.frames.join("\n")}` }] };
  });

  tool("check_project", "Run the HyperFrames lint, runtime and layout check on the whole project.", { projectId: Id },
    async ({ projectId }) => { const c = await ops.checkProject(projectId); return ok({ ok: c.ok, findings: c.findings.slice(0, 30) }); });

  const { useAi: _ai, ...autoShape } = AutoOptions.shape;
  tool("auto_edit", "Edit a raw talking video in one go: transcribe, cut pauses, fillers and false starts, punch in, add captions and graphics, check, and (export: true) render the MP4. Waits until done. One undo brings the raw video back.", { projectId: Id, ...autoShape },
    async ({ projectId, ...a }) => {
      const r = await (await startAuto(projectId, a, { who })).done;
      if (!r || r.status === "error") throw new Error(r?.error ?? "the project was deleted");
      return ok({ ...r.report, steps: r.steps });
    });

  tool("make_documentary", `Make a whole faceless documentary from a script in one go, in a new project: a local voice, a new shot every 2.5 to 4 seconds, a cinematic scene picked for each beat, every one on a lit stage with a slow parallax camera (an amount: counter or news board; values over years: line graph; dates: timeline rail; a share of people: crowd of figures; other shares: split bar; A vs B: versus board; two places on a journey: route on a map; one place: satellite dive; a sourced figure: record page; "announced"/"headline": newspaper front page; otherwise an archive photo given depth; spelled-out numbers count), free public-domain/CC pictures and satellite plates, a CC music bed under the voice, CREDITS.md, the HyperFrames check and a still of every shot measured for black or empty frames (bad shots are swapped). Long-form works: up to about 30 minutes of narration (Free plan about 6). Headings in the script ("## Chapter title" or "CHAPTER 2: Title" on its own line) start chapters: a chapter title card in a pause of the voice, and youtubeChapters in the result ready for the video description. Over a long film the scenes, pictures and camera moves are kept varied. A 10-minute film takes about 25 minutes to build. Pass beats to direct it yourself: each beat is spoken in order and can name a scene, a cartridge with props, a picture search, a picture asset or a place (lat/lon). Looks: ${Object.entries(doc.LOOKS).map(([k, l]) => `${k} (${l.title})`).join(", ")}. Look at the returned contact sheet (stills at each shot's hero moment) before exporting, then fix shots with update_clip or insert_cartridge_shot. Beats may name the scenes graph, rail, crowd, versus, route, headline, photo or object with their cartridge props.`, {
    ...doc.DocShape.shape, export: z.boolean().default(false).describe("also render the MP4 (about 5 minutes per 40 seconds of film)"),
  }, async ({ export: exp, ...input }) => {
    const a = doc.DocArgs.parse(input);
    access.assertDocLength(who, doc.docChars(a));
    const base = a.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 36) || "documentary";
    const p = await access.createFor(who, doc.docProjectArgs(`${base}-${Math.random().toString(36).slice(2, 6)}`, a), by);
    const r = await doc.makeDocumentary(p.id, a, { by });
    const job = exp ? await access.exportFor(who, p.id).done : undefined;
    const sheet = await readFile(r.stills).catch(() => null);
    return { content: [...(sheet ? [{ type: "image" as const, data: sheet.toString("base64"), mimeType: "image/jpeg" }] : []),
      { type: "text" as const, text: JSON.stringify({ ...r, ...(job ? { export: job.state === "done" ? { file: job.file, url: job.url } : { error: job.error } } : {}) }, null, 2) }] };
  });

  tool("find_images", "Search free pictures: Wikimedia Commons (public domain, CC0, CC BY, CC BY-SA only), the Library of Congress (no known restrictions) and NASA (public domain). Each result has its licence and the credit line to use. Add one with add_found_image.", {
    query: z.string().min(2).max(120), sources: z.array(z.enum(["wikimedia", "loc", "nasa"])).optional(), limit: z.number().int().min(1).max(20).default(6),
  }, async ({ query, sources, limit }) => ok(await find.findImages(query, { sources, limit })));

  tool("add_found_image", "Download a picture from find_images into the project (checked: it decodes and isn't an error page) and add its credit to CREDITS.md.", {
    projectId: Id, source: z.enum(["wikimedia", "loc", "nasa"]), url: z.string().url(), title: z.string().max(200), page: z.string().max(400), licence: z.string().max(80), author: z.string().max(300), credit: z.string().max(500),
  }, async ({ projectId, ...f }) => {
    // only the hosts these sources serve pictures from, and only free licences
    if (!/^https:\/\/(upload\.wikimedia\.org|tile\.loc\.gov|www\.loc\.gov|images-assets\.nasa\.gov)\//.test(f.url)) throw new Error("that URL is not from Wikimedia Commons, the Library of Congress or NASA");
    if (!find.freeLicence(f.licence) && !/^(no known restrictions|public domain)/i.test(f.licence)) throw new Error(`"${f.licence}" is not a licence we can use (public domain, CC0, CC BY or CC BY-SA)`);
    return ok(await find.addFoundImage(projectId, f, by));
  });

  tool("find_videos", "Search free moving footage: Internet Archive Prelinger films (only items whose record carries a public domain or CC BY / BY-SA licence), Wikimedia Commons video (public domain, CC0, CC BY, CC BY-SA) and NASA video (public domain). Each result has its licence, credit line, duration and size. Add one with add_found_video.", {
    query: z.string().min(2).max(120), sources: z.array(z.enum(["archive", "wikimedia", "nasa"])).optional(), limit: z.number().int().min(1).max(12).default(6),
  }, async ({ query, sources, limit }) => ok(await find.findVideos(query, { sources, limit })));

  tool("add_found_video", `Cut a silent ${find.CLIP_SEC}-second clip from a find_videos result (checked: it is video, it moves, it isn't blank), shaped to the project, add it as a video asset and its credit to CREDITS.md. Show it with the doc-evidence cartridge (assetId) or add_media_clip.`, {
    projectId: Id, source: z.enum(["archive", "wikimedia", "nasa"]), url: z.string().url(), title: z.string().max(200), page: z.string().max(400), licence: z.string().max(80), author: z.string().max(300), credit: z.string().max(500),
  }, async ({ projectId, ...f }) => ok(await find.addFoundVideo(projectId, f, by)));

  tool("add_satellite_plates", "Satellite and aerial pictures of a place, widest first, framed for the project (NASA Blue Marble from orbit, USGS aerials up close; USGS covers the United States only, so elsewhere only the wide plates come back). Use the asset ids as doc-satellite plates.", {
    projectId: Id, lat: z.number().min(-85).max(85), lon: z.number().min(-180).max(180), name: z.string().max(40).optional(),
  }, async ({ projectId, ...a }) => { const p = await ops.getProject(projectId); return ok(await find.addSatellitePlates(projectId, { ...a, width: p.config.width, height: p.config.height }, by)); });

  tool("add_music", `Add a Creative Commons music bed (Kevin MacLeod, CC BY 4.0, credited in CREDITS.md) to the project as an asset; place it with add_media_clip role "music" (it ducks under the voice). Tracks: ${find.MUSIC.map((m) => `${m.title} (${m.mood})`).join(", ")}.`, {
    projectId: Id, mood: z.enum(find.MUSIC_MOODS).optional(), title: z.string().max(60).optional(),
  }, async ({ projectId, ...a }) => ok(await find.addMusic(projectId, a, by)));

  // YouTube channel tools (ported from youtube-agent-skill, MIT): rules of thumb measured on real videos, not predictions of views.
  tool("score_hook", "Score a YouTube hook, or a script's opening (its first sentences up to 24 words): specificity, address, stakes, curiosity and brevity 0-100, a verdict (STRONG 72+, WORKABLE 55+, WEAK), which of 21 hook formulas it uses, and concrete fixes. A low score is a reason to look again, not a verdict on the video.", {
    text: z.string().min(1).max(20000),
  }, async ({ text }) => ok(yt.scoreHook(text)));
  tool("lint_title", "Lint a YouTube title and the words on its thumbnail as a pair: length (desktop 60, mobile 40 characters), shouting, vague words, no number, filler up front, thumbnail repeating the title. Returns a 0-100 score, issues and what is good.", {
    title: z.string().min(1).max(300), thumb: z.string().max(200).optional().describe("the words on the thumbnail"),
  }, async ({ title, thumb }) => ok(yt.lintTitle(title, thumb)));
  tool("make_chapters", "YouTube chapters (\"0:00 Title\" lines for the description) for the edited film: the project's own chapters when it has them, otherwise drafted from what is said (breaks at pauses where the topic changes; retitle them). Says whether YouTube will accept them (3+, first at 0:00, each 10 s+).", {
    projectId: Id, target: z.number().int().min(3).max(20).optional().describe("how many chapters to aim for (default 7)"),
  }, async ({ projectId, target }) => ok(yt.makeChapters(await ops.getProject(projectId), target)));
  tool("read_retention", "Read a YouTube Studio audience-retention export (the CSV text: Analytics > Engagement > audience retention > download) for this project's video: hook leak in the first 30 s, the cliffs where viewers left with what was said and which shots were on screen there, the slide across the middle, and the fixes.", {
    projectId: Id, csv: z.string().min(1).max(2_000_000),
  }, async ({ projectId, csv }) => ok(yt.projectRetention(await ops.getProject(projectId), csv)));
  tool("rank_outliers", "Rank videos the user collected (channel, title, views) by how far each beat its own channel's median views, with the hook formula its title uses. Needs 4+ videos per channel; offline, no YouTube API.", {
    videos: z.array(z.object({ channel: z.string(), title: z.string(), views: z.number().nonnegative(), url: z.string().optional() })).max(5000),
    min: z.number().positive().optional().describe("smallest multiple of the channel median to list (default 1.5)"),
  }, async ({ videos, min }) => ok(yt.rankOutliers(videos, min)));

  tool("undo", "Undo the last change to the project.", { projectId: Id }, async ({ projectId }) => ok(short(await ops.undo(projectId, by))));
  tool("redo", "Redo the last undone change.", { projectId: Id }, async ({ projectId }) => ok(short(await ops.redo(projectId, by))));

  tool("trigger_export", "Render the film to MP4: unchanged chunks come from the cache, the rest render in parallel; music is ducked and the mix normalized to -14 LUFS. Waits until done.", {
    projectId: Id, name: z.string().max(80).optional(),
  }, async ({ projectId, name }) => {
    const job = await access.exportFor(who, projectId, name).done;
    if (job.state === "error") throw new Error(job.error);
    return ok({ ok: true, file: job.file, url: job.url, ...(job.result as object) });
  });

  return s;
}
