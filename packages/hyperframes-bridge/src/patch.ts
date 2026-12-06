// "Agent writes the code, you finish it by hand": change one element's inline style or timing
// inside a scene file, leaving every other byte of the file alone.

export interface ElementPatch {
  style?: Record<string, string | null>; // null removes a property
  start?: number; // seconds, data-start
  duration?: number; // seconds, data-duration
  text?: string; // replaces the element's text when it has no child elements
}

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const escText = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
const PROP = /^-?[a-z][a-z-]*$/;
const SAFE_VALUE = /^[^<>"{};\\]*$/; // stays inside style="…" and can't start a new rule

function parseStyle(s: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const part of s.split(";")) {
    const i = part.indexOf(":");
    if (i > 0) m.set(part.slice(0, i).trim().toLowerCase(), part.slice(i + 1).trim());
  }
  return m;
}

function setAttr(attrs: string, name: string, value: string | null): string {
  const re = new RegExp(`\\s${escRe(name)}="[^"]*"`);
  if (value === null) return attrs.replace(re, "");
  return re.test(attrs) ? attrs.replace(re, ` ${name}="${value}"`) : `${attrs} ${name}="${value}"`;
}

/** Apply a patch to the element with this id. Throws if the id is not found or a value is unsafe. */
export function patchElement(html: string, elementId: string, patch: ElementPatch): string {
  if (!/^[A-Za-z][\w-]*$/.test(elementId)) throw new Error(`bad element id "${elementId}"`);
  const open = new RegExp(`<([a-zA-Z][\\w-]*)((?:\\s[^>]*?)?)\\sid="${escRe(elementId)}"([^>]*?)(/?)>`);
  const m = open.exec(html);
  if (!m) throw new Error(`no element with id="${elementId}" in this scene`);
  const [whole, tag, before, after, selfClose] = m;
  let attrs = `${before} id="${elementId}"${after}`;

  if (patch.style) {
    const cur = parseStyle(/\sstyle="([^"]*)"/.exec(attrs)?.[1] ?? "");
    for (const [k, v] of Object.entries(patch.style)) {
      if (!PROP.test(k)) throw new Error(`bad CSS property "${k}"`);
      if (v === null) { cur.delete(k); continue; }
      if (!SAFE_VALUE.test(v)) throw new Error(`unsafe CSS value for ${k}`);
      cur.set(k, v);
    }
    attrs = setAttr(attrs, "style", cur.size ? [...cur].map(([k, v]) => `${k}: ${v}`).join("; ") : null);
  }
  for (const [key, attr] of [["start", "data-start"], ["duration", "data-duration"]] as const) {
    const v = patch[key];
    if (v === undefined) continue;
    if (!Number.isFinite(v) || v < 0) throw new Error(`${key} must be a number ≥ 0`);
    attrs = setAttr(attrs, attr, String(Math.round(v * 1000) / 1000));
  }

  let out = html.slice(0, m.index) + `<${tag}${attrs}${selfClose}>` + html.slice(m.index + whole.length);
  if (patch.text !== undefined) {
    const bodyStart = m.index + `<${tag}${attrs}${selfClose}>`.length;
    const close = out.indexOf(`</${tag}>`, bodyStart);
    const inner = close >= 0 ? out.slice(bodyStart, close) : "";
    if (close < 0 || /<[a-zA-Z]/.test(inner)) throw new Error(`element ${elementId} has child elements; edit a child instead`);
    out = out.slice(0, bodyStart) + escText(patch.text) + out.slice(close);
  }
  return out;
}
