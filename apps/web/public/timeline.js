// Canvas timeline: tracks with lanes, ruler, waveforms, playhead; drag to move, drag edges to trim,
// snapping to clip edges and the playhead. The playhead is redrawn every animation frame without
// touching the DOM, so scrubbing stays smooth on long films.

const RULER_H = 26;
const LANE_H = 38;
const ROW_GAP = 6;
const LABEL_W = 86;
const EDGE = 7;
const SNAP_PX = 8;

const COLORS = {
  video: "#4f8cff", image: "#7d6bff", cartridge: "#a77bff", code: "#ff8a4c",
  voice: "#3fc5a0", music: "#ff6fb5", sfx: "#ffc24f", caption: "#8a8a9c",
};

function lanes(clips) {
  const sorted = [...clips].sort((a, b) => a.startFrame - b.startFrame);
  const ends = [];
  const out = new Map();
  for (const c of sorted) {
    let lane = ends.findIndex((e) => e <= c.startFrame);
    if (lane < 0) { lane = ends.length; ends.push(0); }
    ends[lane] = c.startFrame + c.durationFrames;
    out.set(c.id, lane);
  }
  return { map: out, count: Math.max(1, ends.length) };
}

export class Timeline {
  constructor(scroll, { onSeek, onSelect, onCommit, loadPeaks }) {
    this.scroll = scroll;
    this.canvas = scroll.querySelector("canvas");
    this.spacer = scroll.querySelector(".tl-spacer");
    this.ctx = this.canvas.getContext("2d");
    this.cb = { onSeek, onSelect, onCommit, loadPeaks };
    this.ppf = 4; // pixels per frame
    this.frame = 0;
    this.project = null;
    this.selected = null;
    this.drag = null;
    this.peaks = new Map();
    this.dirty = true;
    this.scroll.addEventListener("scroll", () => (this.dirty = true));
    new ResizeObserver(() => this.resize()).observe(scroll);
    this.canvas.addEventListener("pointerdown", (e) => this.down(e));
    this.canvas.addEventListener("pointermove", (e) => this.move(e));
    this.canvas.addEventListener("pointerup", (e) => this.up(e));
    this.canvas.addEventListener("pointercancel", () => { this.drag = null; this.dirty = true; });
    this.canvas.addEventListener("wheel", (e) => this.wheel(e), { passive: false });
    const loop = () => { if (this.dirty) this.draw(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  setProject(p) {
    this.project = p;
    for (const a of Object.values(p.assets)) {
      if (a.peaksUrl && !this.peaks.has(a.id)) {
        this.peaks.set(a.id, null);
        this.cb.loadPeaks(a.peaksUrl).then((pk) => { this.peaks.set(a.id, pk); this.dirty = true; }).catch(() => this.peaks.delete(a.id));
      }
    }
    this.layout();
  }
  setFrame(f) { if (f !== this.frame) { this.frame = f; this.dirty = true; this.follow(); } }
  select(id) { this.selected = id; this.dirty = true; }
  zoom(ppf, anchorX) {
    const old = this.ppf;
    this.ppf = Math.min(40, Math.max(0.15, ppf));
    const ax = anchorX ?? this.scroll.clientWidth / 2;
    const f = (this.scroll.scrollLeft + ax - LABEL_W) / old;
    this.layout();
    this.scroll.scrollLeft = Math.max(0, f * this.ppf - ax + LABEL_W);
  }
  fit() {
    const total = this.endFrame() || 1;
    this.zoom((this.scroll.clientWidth - LABEL_W - 40) / total, 0);
    this.scroll.scrollLeft = 0;
  }

  endFrame() {
    const t = this.project?.tracks;
    if (!t) return 0;
    return [...t.video, ...t.animation, ...t.audio].reduce((m, c) => Math.max(m, c.startFrame + c.durationFrames), 0);
  }

  /** Row geometry: which clips, which lane, at what y. */
  layout() {
    const t = this.project?.tracks;
    if (!t) return;
    const words = (t.captions?.words ?? []).map((w, i) => ({ id: `w${i}`, startFrame: w.startFrame, durationFrames: Math.max(1, w.endFrame - w.startFrame), text: w.text, kind: "caption" }));
    const defs = [
      { key: "video", label: "Video", clips: t.video },
      { key: "animation", label: "Shots", clips: t.animation },
      { key: "captions", label: t.captions?.enabled ? "Captions" : "Captions (off)", clips: words, readOnly: true },
      { key: "audio", label: "Audio", clips: t.audio },
    ];
    let y = RULER_H + 4;
    this.rows = defs.map((d) => {
      const l = d.key === "captions" ? { map: new Map(words.map((w) => [w.id, 0])), count: 1 } : lanes(d.clips);
      const row = { ...d, lanes: l, y, h: l.count * LANE_H };
      y += row.h + ROW_GAP;
      return row;
    });
    this.height = y + 4;
    const fps = this.project.config.fps;
    const total = Math.max(this.endFrame() + fps * 10, fps * 30);
    this.spacer.style.width = `${LABEL_W + total * this.ppf}px`;
    this.spacer.style.height = "1px";
    this.resize();
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const w = this.scroll.clientWidth;
    const h = Math.max(this.height ?? 0, this.scroll.clientHeight);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.spacer.style.marginTop = `-${h}px`; // spacer only drives horizontal scrolling
    this.dirty = true;
  }

  x(frame) { return LABEL_W + frame * this.ppf - this.scroll.scrollLeft; }
  frameAt(x) { return Math.max(0, Math.round((x - LABEL_W + this.scroll.scrollLeft) / this.ppf)); }

  follow() {
    // keep the playhead in view while playing
    const x = this.x(this.frame);
    const w = this.scroll.clientWidth;
    if (!this.drag && (x > w - 40 || x < LABEL_W)) this.scroll.scrollLeft = Math.max(0, this.frame * this.ppf - (w - LABEL_W) * 0.25);
  }

  clipColor(row, c) {
    if (row.key === "video") return this.project.assets[c.assetId]?.kind === "image" ? COLORS.image : COLORS.video;
    if (row.key === "animation") return c.mode === "cartridge" ? COLORS.cartridge : COLORS.code;
    if (row.key === "audio") return COLORS[c.role] ?? COLORS.voice;
    return COLORS.caption;
  }
  clipLabel(row, c) {
    if (row.key === "animation") return c.mode === "cartridge" ? `${c.id} · ${c.cartridgeId}` : `${c.id} · code`;
    if (row.key === "audio") return `${c.id} · ${c.role}`;
    if (row.key === "captions") return c.text;
    return c.id;
  }

  /** Current geometry of a clip, using the drag preview when it is being dragged. */
  view(c) { return this.drag && this.drag.id === c.id && this.drag.preview ? { ...c, ...this.drag.preview } : c; }

  draw() {
    this.dirty = false;
    const { ctx } = this;
    const W = this.scroll.clientWidth;
    const H = parseFloat(this.canvas.style.height);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#16161c";
    ctx.fillRect(0, 0, W, H);
    if (!this.project) return;
    const fps = this.project.config.fps;

    // ruler
    ctx.fillStyle = "#121217";
    ctx.fillRect(0, 0, W, RULER_H);
    const secPx = fps * this.ppf;
    const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s * secPx >= 70) ?? 600;
    const first = Math.floor((this.scroll.scrollLeft / secPx) / step) * step;
    ctx.font = "11px Inter, system-ui, sans-serif";
    ctx.textBaseline = "middle";
    for (let s = first; ; s += step) {
      const x = this.x(s * fps);
      if (x > W) break;
      if (x < LABEL_W - 1) continue;
      ctx.fillStyle = "#3a3a48";
      ctx.fillRect(Math.round(x), RULER_H - 8, 1, 8);
      ctx.fillStyle = "#8a8a9c";
      const m = Math.floor(s / 60);
      const sec = s - m * 60;
      ctx.fillText(`${m}:${(step < 1 ? sec.toFixed(2) : String(Math.round(sec))).padStart(step < 1 ? 5 : 2, "0")}`, x + 4, RULER_H / 2);
    }
    ctx.fillStyle = "#2a2a35";
    ctx.fillRect(0, RULER_H, W, 1);

    // rows
    for (const row of this.rows) {
      ctx.fillStyle = "#1a1a21";
      ctx.fillRect(LABEL_W, row.y, W, row.h);
      for (const c0 of row.clips) {
        const c = this.view(c0);
        const lane = row.lanes.map.get(c0.id) ?? 0;
        const x = this.x(c.startFrame);
        const w = Math.max(2, c.durationFrames * this.ppf);
        if (x + w < LABEL_W || x > W) continue;
        const y = row.y + lane * LANE_H + 3;
        const h = LANE_H - 6;
        const color = this.clipColor(row, c0);
        const sel = this.selected === c0.id;
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, row.key === "captions" ? 4 : 6);
        ctx.fillStyle = color + (row.key === "captions" ? "33" : "40");
        ctx.fill();
        ctx.clip();
        this.drawWave(row, c, x, y, w, h, color);
        ctx.fillStyle = color;
        ctx.fillRect(x, y, w, 3);
        if (w > 30) {
          ctx.fillStyle = "#ececf1";
          ctx.font = `${row.key === "captions" ? 11 : 12}px Inter, system-ui, sans-serif`;
          ctx.fillText(this.clipLabel(row, c0), x + 7, y + h / 2 + 1);
        }
        ctx.restore();
        if (sel) {
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.roundRect(x + 1, y + 1, w - 2, h - 2, 6);
          ctx.stroke();
          if (!row.readOnly) {
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(x + 1, y + 6, 3, h - 12);
            ctx.fillRect(x + w - 4, y + 6, 3, h - 12);
          }
        }
      }
    }

    // snap guide
    if (this.drag?.snapX !== undefined) {
      ctx.fillStyle = "rgba(246,180,124,.85)";
      ctx.fillRect(Math.round(this.drag.snapX), RULER_H, 1, H);
    }

    // playhead
    const px = this.x(this.frame);
    if (px >= LABEL_W) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(Math.round(px), 0, 2, H);
      ctx.beginPath();
      ctx.moveTo(px - 5, 0); ctx.lineTo(px + 7, 0); ctx.lineTo(px + 1, 8); ctx.closePath();
      ctx.fill();
    }

    // track labels on top
    ctx.fillStyle = "#16161c";
    ctx.fillRect(0, 0, LABEL_W, H);
    ctx.fillStyle = "#2a2a35";
    ctx.fillRect(LABEL_W - 1, 0, 1, H);
    ctx.font = "600 12px Inter, system-ui, sans-serif";
    for (const row of this.rows) {
      ctx.fillStyle = "#9a9aab";
      ctx.fillText(row.label, 12, row.y + Math.min(row.h, LANE_H) / 2);
    }
  }

  drawWave(row, c, x, y, w, h, color) {
    const assetId = c.assetId;
    const pk = assetId && this.peaks.get(assetId);
    if (!pk || row.key === "animation") return;
    const fps = this.project.config.fps;
    const mid = y + h / 2 + 2;
    const amp = (h - 10) / 2;
    this.ctx.fillStyle = color + "aa";
    const start = Math.max(0, Math.floor(LABEL_W - x));
    const end = Math.min(w, this.scroll.clientWidth - x);
    for (let i = start; i < end; i += 2) {
      const srcSec = (c.mediaStartFrame + i / this.ppf) / fps;
      const v = pk[Math.floor(srcSec * 50)] ?? 0;
      const a = Math.max(0.5, Math.min(1, v * 1.6) * amp);
      this.ctx.fillRect(x + i, mid - a, 1.2, a * 2);
    }
  }

  hit(x, y) {
    for (const row of this.rows) {
      if (y < row.y || y > row.y + row.h) continue;
      const lane = Math.floor((y - row.y) / LANE_H);
      for (const c of row.clips) {
        if ((row.lanes.map.get(c.id) ?? 0) !== lane) continue;
        const cx = this.x(c.startFrame);
        const cw = Math.max(2, c.durationFrames * this.ppf);
        if (x >= cx && x <= cx + cw) {
          const edge = row.readOnly ? "body" : x - cx < EDGE ? "start" : cx + cw - x < EDGE ? "end" : "body";
          return { row, clip: c, edge };
        }
      }
      return { row };
    }
    return null;
  }

  snapEdges(exceptId) {
    const edges = [0, this.frame];
    for (const row of this.rows) {
      if (row.readOnly) continue;
      for (const c of row.clips) if (c.id !== exceptId) edges.push(c.startFrame, c.startFrame + c.durationFrames);
    }
    return edges;
  }
  snap(frame, edges) {
    let best = null;
    for (const e of edges) {
      const d = Math.abs((e - frame) * this.ppf);
      if (d <= SNAP_PX && (!best || d < best.d)) best = { e, d };
    }
    return best ? best.e : null;
  }

  pos(e) { const r = this.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }

  down(e) {
    if (e.button !== 0) return;
    const { x, y } = this.pos(e);
    this.canvas.setPointerCapture(e.pointerId);
    if (y < RULER_H || x < LABEL_W) {
      this.drag = { kind: "scrub" };
      this.cb.onSeek(this.frameAt(Math.max(LABEL_W, x)));
      return;
    }
    const h = this.hit(x, y);
    if (!h?.clip) {
      this.select(null);
      this.cb.onSelect(null);
      this.cb.onSeek(this.frameAt(x));
      this.drag = { kind: "scrub" };
      return;
    }
    const isWord = h.row.readOnly;
    if (!isWord) { this.select(h.clip.id); this.cb.onSelect(h.clip.id); }
    else this.cb.onSeek(h.clip.startFrame);
    if (isWord) return;
    this.drag = { kind: h.edge, id: h.clip.id, row: h.row, orig: { ...h.clip }, x0: x, edges: this.snapEdges(h.clip.id), moved: false };
  }

  move(e) {
    const { x, y } = this.pos(e);
    if (!this.drag) {
      const h = y >= RULER_H && x >= LABEL_W ? this.hit(x, y) : null;
      this.canvas.style.cursor = !h?.clip ? "default" : h.edge === "body" ? (h.row.readOnly ? "pointer" : "grab") : "ew-resize";
      return;
    }
    if (this.drag.kind === "scrub") { this.cb.onSeek(this.frameAt(Math.max(LABEL_W, x))); return; }
    const d = this.drag;
    const delta = Math.round((x - d.x0) / this.ppf);
    if (!d.moved && Math.abs(x - d.x0) < 3) return;
    d.moved = true;
    const o = d.orig;
    const end = o.startFrame + o.durationFrames;
    const asset = o.assetId ? this.project.assets[o.assetId] : null;
    const fps = this.project.config.fps;
    const srcFrames = asset?.durationSec && asset.kind !== "image" ? Math.floor(asset.durationSec * fps) : Infinity;
    const media = d.row.key === "video" || d.row.key === "audio";
    let p;
    d.snapX = undefined;
    if (d.kind === "body") {
      let s = Math.max(0, o.startFrame + delta);
      const sa = this.snap(s, d.edges);
      const sb = this.snap(s + o.durationFrames, d.edges);
      if (sa !== null) s = sa; else if (sb !== null) s = sb - o.durationFrames;
      if (sa !== null || sb !== null) d.snapX = this.x(sa ?? sb);
      p = { startFrame: Math.max(0, s) };
      this.canvas.style.cursor = "grabbing";
    } else if (d.kind === "start") {
      const min = media ? Math.max(0, o.startFrame - (o.mediaStartFrame ?? 0)) : 0;
      let s = Math.min(end - 1, Math.max(min, o.startFrame + delta));
      const sn = this.snap(s, d.edges);
      if (sn !== null && sn >= min && sn < end) { s = sn; d.snapX = this.x(sn); }
      p = { startFrame: s, durationFrames: end - s };
      if (media) p.mediaStartFrame = (o.mediaStartFrame ?? 0) + (s - o.startFrame);
    } else {
      let e2 = Math.max(o.startFrame + 1, end + delta);
      if (media) e2 = Math.min(e2, o.startFrame + srcFrames - (o.mediaStartFrame ?? 0));
      const sn = this.snap(e2, d.edges);
      if (sn !== null && sn > o.startFrame) { e2 = sn; d.snapX = this.x(sn); }
      p = { durationFrames: e2 - o.startFrame };
    }
    d.preview = p;
    this.dirty = true;
  }

  up(e) {
    const d = this.drag;
    this.drag = null;
    this.dirty = true;
    try { this.canvas.releasePointerCapture(e.pointerId); } catch {}
    if (!d || d.kind === "scrub" || !d.moved || !d.preview) return;
    const changed = Object.entries(d.preview).filter(([k, v]) => d.orig[k] !== v);
    if (!changed.length) return;
    // show the result right away; the server's answer replaces it
    const list = this.project.tracks[d.row.key];
    const i = list.findIndex((c) => c.id === d.id);
    if (i >= 0) list[i] = { ...list[i], ...d.preview };
    this.layout();
    this.cb.onCommit(d.id, Object.fromEntries(changed));
  }

  wheel(e) {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      this.zoom(this.ppf * (e.deltaY < 0 ? 1.15 : 1 / 1.15), this.pos(e).x);
    }
  }
}
