# MCP-Native Web Video Editor — Architecture & Implementation Plan
**Core Engine:** HeyGen HyperFrames (`@hyperframes/core`, `@hyperframes/engine`, `@hyperframes/producer`, `@hyperframes/player`)  
**Architecture Style:** Local-First / Hybrid-Cloud Web NLE, Event-Driven, Zero-Lag Declarative State  
**Agent Protocol:** Remote MCP (Streamable HTTP + OAuth 2.1) for Claude Code, Codex, & Gemini CLI

---

## 1. Software Engineering Principles (SOLID, DRY & Zero-Lag)

To prevent the deadlocks, timeline lag, and bloated codebases common in browser video editors, enforce these rules from commit #1:

### SOLID Application
* **Single Responsibility (SRP):** Separate **State Mutation** (MCP Server / Store), **Preview Playback** (`@hyperframes/player`), **Media Processing** (FFmpeg Worker), and **Final Rendering** (`@hyperframes/producer`). Never let the UI thread run FFmpeg or heavy audio mixing.
* **Open/Closed Principle (OCP):** The timeline engine must be closed for modification when adding new animation styles (Vox, 2D Stickman, 3D Stickman, SmartScreen). Every style registers as a **Plugin Cartridge** implementing a single `SceneAdapter` interface.
* **Liskov Substitution (LSP):** Any clip on the Animation Track—whether a preset cartridge or a raw Claude-generated HyperFrames HTML shot—must obey the exact same deterministic `seekFrame(frame: number)` contract.
* **Interface Segregation (ISP):** Do not expose raw DOM/track math to AI agents. Expose small, semantic MCP tool interfaces (`TimelineTools`, `MotionTools`, `AudioTools`, `QATools`).
* **Dependency Inversion (DIP):** The core domain depends on abstract interfaces (`IRenderEngine`, `IStorageProvider`, `IAudioGenerator`), allowing you to swap Local Workers, AWS Lambda, or Cloudflare R2 without touching business logic.

### DRY (Don't Repeat Yourself)
* **Single Schema Source of Truth:** One shared `@editor/schema` package (Zod + TypeScript) generates:
  1. Database validation
  2. Web Timeline Zustand store types
  3. Remote MCP JSON-Schema tool inputs
  4. HyperFrames `meta.json` & `frame.md` style tokens
* **Composable 4-Layer Styling:** Define typography, colors, grain, and easing once in a `StylePack` token object that compiles into CSS variables injected into every HyperFrames sub-composition.

---

## 2. High-Level Design (HLD)

```text
┌─────────────────────────────────────────────────────────────────────────┐
│  CLIENT LAYER (Next.js App Router + React)                              │
│  ├── Combo Builder (Blueprint + Style Pack + Sound Palette)             │
│  ├── Virtualized Multi-Track Timeline (Canvas/DOM hybrid, 60fps scrub)  │
│  ├── Live Preview (@hyperframes/player + Sandboxed HTML Sub-Comps)      │
│  └── Realtime Sync Client (WebSockets / Supabase Realtime)              │
└───────────────────┬──────────────────────────────────▲──────────────────┘
                    │ HTTPS / Presigned Uploads        │ JSON Patch Stream
                    ▼                                  │
┌──────────────────────────────────────────────────────┴──────────────────┐
│  CONTROL PLANE (Node.js / TypeScript API + Remote MCP Server)           │
│  ├── /mcp Endpoint (Streamable HTTP + OAuth 2.1 for Claude/Codex/Gemini)│
│  ├── Command Bus & Atomic State Manager (Undo/Redo Snapshots)           │
│  ├── Postgres / Supabase (project.json, chapters, shot versions)        │
│  └── Redis + BullMQ (Distributed Job Queue for Ingest, QA, & Render)    │
└───────────┬──────────────────────────┬───────────────────────┬──────────┘
            │                          │                       │
            ▼                          ▼                       ▼
┌────────────────────┐    ┌────────────────────────┐   ┌──────────────────┐
│ INGEST WORKER      │    │ SHOT RENDER POOL       │   │ ASSET & STORAGE  │
│ • 720p Proxy Gen   │    │ • @hyperframes/engine  │   │ • Cloudflare R2  │
│ • Silence Detect   │    │   (Chrome BeginFrame)  │   │   ($0 egress)    │
│ • Word-Level STT   │    │ • Parallel Shot Chunks │   │ • ElevenLabs SFX │
│   (Deepgram/Groq)  │    │ • FFmpeg Stitcher +    │   │   Cache Layer    │
│ • Waveform Peaks   │    │   -14 LUFS Auto-Duck   │   │ • .glb / SVG CDN │
└────────────────────┘    └────────────────────────┘   └──────────────────┘
```

---

## 3. Zero-Lag & Scalability Engineering

### Preventing Browser & Timeline Lag (60fps UI Guarantee)

1. **Proxy-First Playback:** Never stream raw 4K/60fps camera files into the browser timeline. On upload, immediately transcode a **720p H.264/WebCodecs-friendly proxy** (keyframe every 1s for instant seeking) + a pre-computed JSON waveform peaks array. Swap back to 4K originals *only* in the final cloud render worker.
2. **Off-Main-Thread State & Virtualization:**
   * Keep the playhead frame (`currentFrame`) in a mutable `Ref` / transient store—**never** trigger React re-renders on every frame tick.
   * Render timeline tracks and audio waveforms on an HTML5 `<canvas>` (or virtualized window) so a 20-minute documentary with 300+ shots and SFX clips scrolls at a locked 60fps.
3. **Sub-Composition Lazy Mounting:** In `@hyperframes/player`, only mount the active shot's HTML/Three.js `<iframe>` plus 1 pre-warmed lookahead shot (`currentShot + 1`). Unmount past shots immediately to prevent WebGL context exhaustion (browsers cap active WebGL contexts at ~8–16).

### Preventing Render Bottlenecks at Scale

1. **Shot-Level Caching & Dirty-Hash Splicing:**
   * Hash every shot's inputs: `SHA256(htmlCode + props + stylePackTokens + assetUrls)`.
   * Store rendered shot `.mp4` segments in Cloudflare R2 by hash. If a user tweaks Shot #42 in a 150-shot documentary, **only Shot #42 re-renders**; FFmpeg concat-demuxer stitches the cached segments in ~2 seconds.
2. **Horizontal Fan-Out Rendering:**
   * Split long-form videos into independent 5–15 second shot jobs in BullMQ.
   * Autoscale stateless `@hyperframes/producer` Docker containers (or AWS Lambda workers) to render 20–50 shots in parallel. A 15-minute documentary renders in under 90 seconds instead of 25 minutes.
3. **Zero Egress Storage:** Serve all proxies, `.glb` 3D models, ElevenLabs `.mp3` SFX, and final exports from **Cloudflare R2** behind a CDN to keep bandwidth costs near $0 at scale.

---

## 4. Low-Level Design (LLD)

### 4.1 Monorepo Structure (Turborepo / pnpm)

```text
studio-monorepo/
├── apps/
│   ├── web/                 # Next.js Studio UI (Timeline, Combo Builder, Player)
│   ├── mcp-api/             # Fastify/Node Remote MCP Server + OAuth 2.1 + WS
│   └── worker/              # BullMQ Workers (Ingest, Stills QA, HyperFrames Render)
└── packages/
    ├── schema/              # Zod schemas (Project, Tracks, Shots, Audio, StylePack)
    ├── hyperframes-bridge/  # Wraps @hyperframes/core, linter, & frame-adapter contract
    ├── cartridges/          # Pre-built HTML/GSAP/Three.js modules:
    │   ├── smart-screen/    # Spring-physics laptop screen zoom & cursor spotlight
    │   ├── vox-editorial/   # Maps, highlighter wipes, archival parallax, charts
    │   ├── stickman-2d/     # Deterministic SVG skeletal bone rig + expressions
    │   └── stickman-3d/     # Three.js .glb rig + Mixamo frame-accurate mixer
    └── sound-engine/        # ElevenLabs client, SFX cache, FFmpeg -14 LUFS mixer
```

### 4.2 Core Data Model (`project.json`)

```ts
export interface ProjectManifest {
  id: string;
  version: number; // Optimistic concurrency lock for human + MCP co-editing
  config: {
    fps: 30 | 60;
    width: number;
    height: number;
    blueprint: "documentary" | "short" | "product_ad" | "code_explainer";
    stylePackId: string;
    soundPaletteId: string;
  };
  assets: Record<string, MediaAsset>; // Raw, 720p proxy, waveform peaks, transcript
  tracks: {
    video: VideoClip[];       // Raw cuts, speed ramps, SmartScreen zoom keyframes
    animation: ShotClip[];    // Preset Cartridges OR raw HyperFrames HTML sub-comps
    captions: CaptionTrack;   // Word-level synced captions
    audio: AudioClip[];       // Voiceover, hook-triggered ElevenLabs SFX, music bed
  };
}

export interface ShotClip {
  id: string;
  startFrame: number;
  durationFrames: number;
  mode: "cartridge" | "hyperframes_html";
  cartridgeId?: string;       // e.g. "vox-map-flyover" | "stickman-2d"
  props?: Record<string, unknown>;
  htmlSource?: string;        // Self-contained seekable HTML/GSAP/Three.js
  sfxHooks: Array<{ event: "onEnter" | "onHighlight" | "onExit"; offsetFrames: number; sfxTag: string }>;
  contentHash: string;        // Used for shot-level render caching
}
```

### 4.3 Remote MCP Tool Surface (Semantic, Not Low-Level)

Expose high-level, deterministic tools over `/mcp` so Claude Code, Codex, and Gemini CLI never break track math:

| Tool Name | Responsibility |
| --- | --- |
| `get_project_context` | Returns `combo_config`, active `StylePack` CSS tokens, and compact word-level transcript. |
| `auto_rough_cut` | Removes silences (`>0.3s`), filler words, and bad takes deterministically via FFmpeg/transcript. |
| `add_smart_screen_zoom` | Adds a spring-animated zoom/spotlight region `(x, y, scale, duration)` to a screen recording clip. |
| `insert_cartridge_shot` | Mounts a pre-built Vox, 2D/3D Stickman, or Product Ad cartridge with Zod-validated props. |
| `create_code_scene` | Accepts raw HyperFrames HTML/GSAP/Three.js, runs `@hyperframes/core` linter, injects StylePack CSS, and mounts it. |
| `attach_sound_design` | Resolves `sfxHooks` via ElevenLabs cache (or generates new SFX), snaps to exact frames, and applies `-14 LUFS` ducking. |
| `render_shot_stills` | Captures 3–4 PNG keyframes of a shot via headless Chrome and returns them to the agent for **visual self-QA**. |
| `trigger_export` | Enqueues parallel shot renders + FFmpeg splice and returns a live progress stream URL. |

---

## 5. Phased Implementation Roadmap

### Phase 1: Foundation & HyperFrames Bridge (Weeks 1–2)

**Goal:** Headless end-to-end pipeline where Claude Code can ingest a raw video and output a cut, animated MP4.

* [ ] Initialize Turborepo with `@editor/schema` and `@editor/hyperframes-bridge` wrapping `@hyperframes/core` and `@hyperframes/producer`.
* [ ] Set up Cloudflare R2 + Supabase (Postgres) + BullMQ/Redis.
* [ ] Build the **Ingest Worker**: 720p proxy transcoding, waveform peak extraction, silence detection, and fast word-level transcription (Deepgram/Groq Whisper).
* [ ] Build the **Remote MCP Server** (Streamable HTTP + OAuth 2.1) with `get_project_context`, `auto_rough_cut`, `create_code_scene`, and `render_shot_stills`.
* [ ] **Exit Criteria:** Connect Claude Code via `claude mcp add`, upload a raw clip, and produce a linted, rendered MP4 with 1 custom HyperFrames HTML overlay.

### Phase 2: Zero-Lag Web NLE & SmartScreen + Sound Engine (Weeks 3–5)

**Goal:** Replace your $300 workflow with a fast, browser-based editor + built-in sound design.

* [ ] Build the Next.js Studio UI with `@hyperframes/player` and a **Canvas-backed virtualized timeline** (60fps scrubbing on 720p proxies).
* [ ] Wire WebSockets/Realtime so MCP edits appear live on the browser timeline with optimistic locking + Undo/Redo history.
* [ ] Build the **`SmartScreen` Cartridge** (smooth laptop screen zooms, rounded frames, shadows).
* [ ] Build the **Sound Design Engine**: ElevenLabs API integration (BYOK + shared SFX cache), lifecycle `sfxHooks`, and FFmpeg `-14 LUFS` auto-ducking mix.
* [ ] **Exit Criteria:** Upload a raw talking-head + screen recording, let Claude auto-cut, zoom, add overlays + ElevenLabs SFX, tweak a clip on the web timeline, and export.

### Phase 3: Composable 4-Layer Templates, Vox & 2D Stickman (Weeks 6–8)

**Goal:** Unlock non-editor mix-and-match creation for Shorts, YouTube, and Product Ads.

* [ ] Implement the **Combo Builder UI** (Format Blueprint + Visual Style Pack + Sound Palette).
* [ ] Build the **Vox Editorial Cartridge Pack** (animated maps, newspaper highlighter wipes, kinetic charts, archival photo zoom).
* [ ] Build the **2D Rigged Stickman Cartridge** (parametric SVG skeletal rig with 20+ poses, 12+ expressions, and SVG prop resolver).
* [ ] Add a **Direct Canvas Inspector** so users can click text/elements in a code scene to nudge position/color without burning AI tokens.
* [ ] **Exit Criteria:** Produce a complete 60s Short and a 5-minute Vox/Stickman explainer purely from the web UI + MCP.

### Phase 4: Scale, Parallel Shot Rendering & 3D Stickman (Weeks 9–12)

**Goal:** Production scalability for 15–25 minute documentaries and heavy 3D scenes with zero lag.

* [ ] Implement **SHA-256 Shot-Level Caching** and parallel BullMQ fan-out rendering with FFmpeg concat-demuxer splicing.
* [ ] Build the **3D Stickman & 3D Stage Cartridges** (Three.js + pre-rigged `.glb` mannequin with Mixamo frame-accurate animation mixer + `.glb` prop library).
* [ ] Add **Chapter-Based Chunking** for long-form documentaries so agents process 2–3 minute chapters in parallel without context overflow.
* [ ] Launch multi-agent onboarding docs (1-click connect for Claude Code, Codex, and Gemini CLI) and usage/plan billing.

Reference: [HeyGen Hyperframes Beginner Guide](https://www.youtube.com/watch?v=IDkycf5vfhI)

---

## 6. Build Status (updated 2026-12-03)

### Done — the whole editor runs locally, end to end (`pnpm test`: all pass, real Chrome renders; web UI tested in Chrome)
* **`@editor/schema`:** project, tracks (video, shots, captions, audio), assets with ingest facts, chapters, sfx hooks. Pure edits: rough cut with ripple, caption rebuild.
* **`@editor/ingest`:** 720p proxy, waveform peaks, silence detection, filler-word ranges, keep ranges; transcript via `hyperframes transcribe` when a local model is installed (otherwise import a transcript JSON).
* **`@editor/cartridges`:** title card, lower third, smart screen (zoom/spotlight), Vox highlight / chart / timeline, 2D stickman, 3D stickman (three.js). Blueprints (documentary, short, product ad, code explainer) and four style packs.
* **YouTube editing (`packages/cartridges/src/youtube.ts`):** two themes (art styles `creator-glass`, `dark-documentary`), the `youtube` video type and nine `yt-*` graphics. All follow `config.graphics` {look, motion, speed}, so one change restyles every graphic; a shot can override look and motion in its props. Footage punch-ins are `VideoClip.zoom`. MCP `set_graphics`, REST `/projects/:id/graphics`. The editor chat works without ChatGPT through `apps/web/public/graphics-chat.js` (plain-word commands).
* **Art style library (`packages/cartridges/src/art-styles.ts`):** 43 whole-film looks in four groups (explainer looks, vertical shorts, cinematic films, illustration & print), each with palette, fonts, caption style, texture, motion, sound and a shot recipe for agents. Every style is also a selectable look (its tokens restyle every shot); the project remembers `config.artStyleId`. MCP: `list_art_styles`, `recommend_art_style`, `get_art_style`; the server's instructions tell agents to recommend a style, ask the user, then build from its recipe. Web: artboard gallery (filters, search, topic suggestions) in New video and an Art style tab in the editor.
* **Prompt library (`packages/cartridges/src/style-library.json`):** the 50 sample films and their exact prompts from the Claude Video Prompt Library artifact, mapped to the original 43 art styles (12 more Edigator originals have prompts but no sample film yet) (plus 3 start-here and 5 Seedance enhance prompts). `get_art_style` returns them; REST `/art-styles/:id/library` and `/art-styles/films`. Films stream from the artifact's host, not stored here. The wizard, the editor's style browser and `#/style/<id>` play the sample film and show both prompts with Copy buttons.
* **Landing page (`apps/web/public/welcome.html`):** hero timeline playing sample films, the four steps, the style wall (films load on scroll, play on hover) and agent setup; `#/new` opens the wizard.
* **Video types & guided start (`packages/cartridges/src/video-types.ts`):** 10 kinds of video (explainer, science & maths, what-if, history, story, data, product launch, tutorial, footage edit, idea → full video), each with a format, suggested styles, a script rule and the tools to build it with (manim, anidoodle, huashu-art-motion, brag, faceless-shorts, OpenScreen, OpenMontage, hyperframes). New video is a 3-step wizard (type → style with artboard preview → script & details); `config.videoType` and `config.brief` {topic, script} are saved on the project. Agents ask type → style (with `#/style/<id>` preview links) → script, humanized with the humanizer skill or `get_writing_guide` (vendored `apps/mcp-api/guides/humanizer.md`, MIT), and wait for the user's OK at each step.
* **`@editor/sound-engine`:** built-in SFX, sound palettes, ElevenLabs (bring your own key, `el:<prompt>`), voice/music/sfx buses, music ducked under voice, two-pass loudnorm to -14 LUFS.
* **`@editor/hyperframes-bridge`:** builds the HyperFrames project (shots, captions, audio lanes, vendored libs), `check` (all sections), stills, chunked export with a per-chunk hash cache and parallel renders, element patching for the inspector.
* **Server (`apps/mcp-api`)**, one process for everything:
  * `ops.ts`: every edit, shared by agents and the web editor; validation by building; undo/redo; optimistic version checks (409 on stale edits); background ingest and export jobs.
  * `mcp.ts`: 28 MCP tools (11 video types incl. "Copy a video's style": watch + rea-video write a Markdown style prompt saved as `brief.stylePrompt`) (art styles, create/list projects, context by chapter, cartridges, assets, clips, split, rough cut, transcript, captions, sound design, style, chapters, stills, check, undo/redo, export).
  * `api.ts`: REST + server-sent events for the web editor; raw-stream uploads.
  * `server.ts`: static web app, `/files` (range requests), `/vendor/player`, `/mcp`. Local by default; with `EDIGATOR_TOKEN` it requires a bearer token or login cookie and refuses to listen publicly without one.
* **Web editor (`apps/web/public`, no build step):** project list and Combo Builder (format × look × sound); upload with progress; HyperFrames player preview; canvas timeline (lanes, waveforms, drag/trim with snapping, zoom, scrub); inspector (clip timing, volume/role, cartridge settings from JSON Schema, sound hooks, scene code, stills); click-to-select element editing in code scenes; rough cut, transcript import, captions, style tokens, sound palette; export with stage progress, playback and download; keyboard shortcuts; live updates when an agent edits.

### Run it
```bash
pnpm install
pnpm --filter @editor/mcp-api start      # editor: http://127.0.0.1:7331/   MCP: http://127.0.0.1:7331/mcp
claude mcp add --transport http edigator http://127.0.0.1:7331/mcp
```
Projects live in `./projects/<id>/` (`project.json`, `history/`, `media/`, `hf/`, `stills/`, `exports/`, `cache/`); set `EDIGATOR_HOME` to move them.
To serve others: `EDIGATOR_HOST=0.0.0.0 EDIGATOR_TOKEN=<long random> EDIGATOR_ALLOWED_HOSTS=edit.example.com` behind HTTPS. Agents may then only add files from inside the projects folder (or `EDIGATOR_ASSET_ROOTS`).

### Deliberately deferred
* **Accounts, billing, OAuth 2.1:** one shared token for now. Multi-user selling needs per-user accounts and a billing provider.
* **Cloud storage and queue (R2, Supabase, Redis):** local folders and in-process jobs. Export jobs are kept in memory, so a restart forgets running jobs (the files stay).
* **Speech-to-text:** no local model is installed on this Mac (its download was declined), so transcripts are imported. `hyperframes transcribe` is used automatically once a model is present.

### Next
* Accounts + billing for selling; object storage for uploads.
* Install a local transcription model so captions and filler cuts work without importing.

### Auto edit (added 2026-12-07)
Raw talking video → finished edit. `apps/mcp-api/src/agents.ts`: the agents (story editor, designer, camera, sound), pure functions with an optional AI brain whose answers are checked against the transcript. `autopilot.ts`: the LangGraph run (listen → plan → apply → review ⇄ repair → export → verify), with every run and step in `projects/pipeline.db`; interrupted runs resume on start. Speech: local faster-whisper (`packages/ingest/src/whisper.py`; `EDIGATOR_PYTHON`, `EDIGATOR_WHISPER_MODEL`, English by default). REST: `POST|GET /api/projects/:id/auto`, `GET /api/pipeline` (local owner). MCP: `auto_edit`. The whole edit is one undo.
