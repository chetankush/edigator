// Chat commands for YouTube graphics that need no AI account: plain words in, editor requests out.
// parseCommand returns { requests: [{ method, path, body }], reply } or null when it doesn't understand.

const COLORS = { red: "#d5232b", orange: "#e8772e", amber: "#f0954a", yellow: "#f2c230", gold: "#d4a537", green: "#2fa866", teal: "#1a9e96", blue: "#3f7fd6", navy: "#14224a", purple: "#8a5fd0", violet: "#8a5fd0", pink: "#e0559c", white: "#ffffff", black: "#0a0a0c", grey: "#6b7280", gray: "#6b7280" };
const LOOK = [[/\bglass|frosted/, "glass"], [/\bdocumentary|investigat/, "documentary"], [/\bsolid\b|\bflat\b|\bplain cards?/, "solid"]];
const MOTION = [[/\bblur/, "blur"], [/\bris(e|es|ing)\b|\bfloat|\bslide up/, "rise"], [/\bslid(e|es|ing)\b/, "slide"], [/\bpop|\bbounc/, "pop"], [/\bwip(e|es|ing)\b/, "wipe"], [/\bno animations?\b|\b(remove|turn off|without) (the )?animations?|\binstant|\bhard cuts?\b/, "cut"]];
const THEME = { glass: ["creator-glass", "Creator glass"], documentary: ["dark-documentary", "Dark documentary"] };
const KIND = [[/\bpros\b|\blist\b|\bcheck ?list|\bpoints?\b/, "yt-list", "a list"], [/\bquote|\bsource\b/, "yt-quote", "a quote"], [/\bnumber|\bstat(istic)?\b|\bcounter/, "yt-number", "a big number"], [/\bcompar|\bbefore\b/, "yt-compare", "a comparison"],
  [/\bchapter|\blesson/, "yt-chapter", "a chapter"], [/\blabel|\btag\b/, "yt-label", "a label"], [/\bdate\b|\btimeline/, "yt-date", "a date line"], [/\bmap\b/, "yt-map", "a map"], [/\bpicture|\bphoto|\bimage|\bb-?roll/, "yt-media", "a picture"]];
const find = (table, t) => table.find(([re]) => re.test(t));

export const HELP = `Try one of these:
• Use the documentary theme
• Make the animations pop, and faster
• Change the accent to #ff5500
• Use the Poppins font
• Add a quote: Your words here
• Add a list: First, second, third
• Change this to a number: 250000
• Zoom in slowly
• Undo`;

/** The text after a colon, as the props of a graphic. */
function propsFor(kind, said) {
  if (!said) return {};
  const cut = (s, n) => s.slice(0, n);
  if (kind === "yt-list") return { title: "", items: said.split(/\s*[,;\n]\s*/).filter(Boolean).slice(0, 6).map((text) => ({ text: cut(text, 80) })) };
  if (kind === "yt-quote") return { text: cut(said, 320), highlights: [] };
  if (kind === "yt-chapter") return { title: cut(said, 70), kicker: "", number: "" };
  if (kind === "yt-label") return { text: cut(said, 50) };
  if (kind === "yt-date") { const y = Number(said.match(/\b(1\d{3}|20\d{2})\b/)?.[0]); return { date: cut(said, 24), ...(y ? { at: y + 0.5, from: y - 5, to: y + 5 } : {}) }; }
  if (kind === "yt-map" || kind === "yt-compare") return { title: cut(said, 40) };
  if (kind === "yt-media") return { caption: cut(said, 60) };
  const m = said.match(/^([^\d\s-]{0,4})\s*(-?[\d,]*\.?\d+)\s*(%|[kKmMbB]n?\b|x\b)?\s*(.*)$/s);
  if (!m) return { label: cut(said, 80) };
  return { prefix: m[1], value: Number(m[2].replace(/,/g, "")), suffix: m[3] ?? "", decimals: Math.min(2, m[2].split(".")[1]?.length ?? 0), label: cut(m[4], 80) };
}

/** ctx: { project, selected (clip id or null), frame, fonts, uniqueId } */
export function parseCommand(text, { project, selected, frame, fonts, uniqueId }) {
  const colon = text.search(/:\s/);
  const said = colon > 0 ? text.slice(colon + 1).trim() : "";
  const t = (colon > 0 ? text.slice(0, colon) : text).toLowerCase().trim(); // what to do; never the words to show
  const shot = project.tracks.animation.find((c) => c.id === selected && c.cartridgeId?.startsWith("yt-"));
  const one = (method, path, body, reply) => ({ requests: [{ method, path, body }], reply });

  if (/^(undo|redo)\b/.test(t)) return one("POST", `/${t.slice(0, 4)}`, {}, t.startsWith("undo") ? "Undone." : "Redone.");

  if (/\bcaptions?\b|\bsubtitles?\b/.test(t)) {
    const style = t.match(/\b(pop|karaoke|minimal|bold|boxed|neon|clean|one-word)\b/)?.[1] ?? (/\bone word\b/.test(t) ? "one-word" : /\bbox\b/.test(t) ? "boxed" : undefined);
    const enabled = !/\b(off|no|hide|remove|without)\b/.test(t);
    return one("POST", "/captions", { enabled, ...(style && enabled ? { style } : {}) }, enabled ? `Captions on${style ? `, ${style} style` : ""}.${project.tracks.captions.words.length ? "" : " They need a transcript: import one in Media."}` : "Captions off.");
  }

  if (/\bzoom|\bpunch/.test(t)) {
    const clip = project.tracks.video.find((c) => c.id === selected) ?? project.tracks.video.find((c) => frame >= c.startFrame && frame < c.startFrame + c.durationFrames);
    if (!clip) return { requests: [], reply: "Select a video clip, or move the playhead over one, then ask again." };
    if (/\b(out|off|remove|no|reset)\b/.test(t)) return one("PATCH", `/clips/${clip.id}`, { zoom: null }, "Zoom removed.");
    const slow = /\bslow|\bpush/.test(t), scale = /\b(lot|tight|close|big|more)\b/.test(t) ? 1.6 : /\b(little|bit|slight|subtle)/.test(t) ? 1.12 : 1.3;
    return one("PATCH", `/clips/${clip.id}`, { zoom: { scale, move: slow ? "slow" : "hold" } }, slow ? "The shot now pushes in slowly." : "Punched in on this shot.");
  }

  const kind = find(KIND, t);
  if (kind && /\b(add|insert|put|show|create)\b/.test(t)) {
    const shotId = uniqueId(kind[1]);
    return { ...one("POST", "/shots/cartridge", { shotId, cartridgeId: kind[1], startFrame: frame, durationFrames: 5 * project.config.fps, props: propsFor(kind[1], said) }, `Added ${kind[2]} at the playhead.${said ? "" : " Edit its words on the right."}`), select: shotId };
  }
  if (kind && /\b(change|turn|switch|make|convert|replace)\b/.test(t) && /\b(to|into|with|it|this)\b/.test(t)) {
    if (!shot) return { requests: [], reply: "Select the graphic you want to change on the timeline first, then ask again." };
    const old = shot.props ?? {};
    const words = said || old.text || old.title || old.label || old.caption || old.items?.map((i) => i.text).join(", ") || "";
    return one("POST", "/shots/cartridge", { shotId: shot.id, cartridgeId: kind[1], startFrame: shot.startFrame, durationFrames: shot.durationFrames, sfxHooks: shot.sfxHooks, props: { ...propsFor(kind[1], words), look: old.look, motion: old.motion } }, `Changed it to ${kind[2]}.`);
  }

  const look = find(LOOK, t)?.[1], motion = find(MOTION, t)?.[1];
  if (look && THEME[look] && /\btheme|\bpreset|\bstyle of|\bwhole (video|film)/.test(t)) {
    return one("POST", "/style", { artStyle: THEME[look][0] }, `${THEME[look][1]} theme applied to the whole video.`);
  }
  // "this" with a graphic selected changes only that one
  if (shot && (look || motion) && /\b(this|selected|only)\b/.test(t)) {
    return one("PATCH", `/clips/${shot.id}`, { props: { ...(look && { look }), ...(motion && { motion }) } }, `Changed this one to ${[look, motion].filter(Boolean).join(", ")}.`);
  }

  const body = {}, did = [];
  if (look) { body.look = look; did.push(`${look} cards`); }
  if (motion) { body.motion = motion; did.push(motion === "cut" ? "no animation" : `${motion} animation`); }
  const step = /\b(fast|quick|snapp)/.test(t) ? 1.3 : /\bslow/.test(t) ? 1 / 1.3 : 0;
  if (step) { body.speed = Math.round(Math.min(2, Math.max(0.5, (project.config.graphics?.speed ?? 1) * step)) * 100) / 100; did.push(step > 1 ? "faster" : "slower"); }
  if (/\bnormal speed/.test(t)) { body.speed = 1; did.push("normal speed"); }
  const hex = t.match(/#[0-9a-f]{6}\b/)?.[0] ?? COLORS[t.match(new RegExp(`\\b(${Object.keys(COLORS).join("|")})\\b`))?.[1]];
  if (hex) { const part = /\bbackground|\bbackdrop/.test(t) ? "background" : /\btext\b|\bwords\b/.test(t) ? "text" : "accent"; body[part] = hex; did.push(`${part} ${hex}`); }
  const font = fonts.find((f) => new RegExp(`\\b${f.toLowerCase()}\\b`).test(t));
  if (font) { body.font = font; did.push(`${font} font`); }
  return did.length ? one("POST", "/graphics", body, `Done: ${did.join(", ")}.`) : null;
}
