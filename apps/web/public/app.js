// Edigator web editor: home (projects + combo builder) and the editor (preview, timeline, inspector).
// Plain ES modules, no build step. All DOM is built with el(), never innerHTML with data.
import { Timeline } from "/timeline.js";
import { artboard, styleDetails, styleGallery } from "/styles-gallery.js";
import { aiEditor } from "/ai-editor.js";
import { HELP, parseCommand } from "/graphics-chat.js";
import { SITE, checkoutUrl } from "/site-config.js";

// ---- tiny helpers -----------------------------------------------------------------------------------

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "class") n.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(n.style, v);
    else if (k in n && typeof v !== "string") n[k] = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat(Infinity)) if (k !== null && k !== undefined && k !== false) n.append(k instanceof Node ? k : String(k));
  return n;
}
const $ = (s, r = document) => r.querySelector(s);

async function api(method, path, body, raw) {
  const r = await fetch("/api" + path, {
    method,
    headers: body !== undefined && !raw ? { "content-type": "application/json" } : {},
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error ?? `HTTP ${r.status}`), { status: r.status });
  return j;
}

function toast(msg, kind = "") {
  const t = el("div", { class: `toast ${kind}` }, msg);
  $("#toasts").append(t);
  setTimeout(() => t.remove(), kind === "err" ? 7000 : 3500);
}

function modal(title, body, actions = []) {
  const d = $("#modal");
  d.replaceChildren(
    el("div", { class: "modal-head" }, el("h2", {}, title), el("button", { class: "btn ghost icon", "aria-label": "Close", onclick: () => d.close() }, "✕")),
    el("div", { class: "modal-body" }, body),
    ...(actions.length ? [el("div", { class: "modal-foot" }, actions)] : []),
  );
  if (!d.open) d.showModal();
  return d;
}

const fmt = (frames, fps) => {
  const s = frames / fps;
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(2).padStart(5, "0")}`;
};
const field = (label, input, hint) => el("label", { class: "field" }, el("span", {}, label), input, hint ? el("small", {}, hint) : null);
/** A still of a caption style: three words on a dark frame, the middle one being said. Same numbers the export uses. */
function captionSample(s) {
  const k = 0.3, shadow = [];
  if (s.stroke) for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; shadow.push(`${(Math.cos(a) * s.stroke * k).toFixed(1)}px ${(Math.sin(a) * s.stroke * k).toFixed(1)}px 0 #000`); }
  if (s.glow) shadow.push(`0 0 7px ${s.glow}`);
  shadow.push("0 1px 4px rgba(0,0,0,.6)");
  const words = (s.words === 1 ? ["money"] : s.words === 2 || s.upper ? ["your", "money"] : ["save", "your", "money"]).map((w) => (s.upper ? w.toUpperCase() : w));
  const on = s.words === 1 ? 0 : words.length - 2;
  return el("div", { class: "cap-sample", "aria-hidden": "true", style: { fontFamily: `${s.font}, sans-serif`, fontWeight: s.weight, fontSize: `${s.words === 1 ? 20 : s.upper ? 15 : 13}px`, textShadow: shadow.join(", ") } },
    el("span", { style: { background: s.box ?? "transparent", padding: s.box ? "2px 6px" : 0, borderRadius: "4px" } },
      words.map((w, i) => el("span", { style: { color: i === on ? s.active : i === words.length - 1 && s.keyword ? s.keyword : s.color, background: i === on && s.activeBox ? s.activeBox : "transparent", padding: "0 3px", borderRadius: "3px" } }, w))));
}
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

let catalog = null;
const getCatalog = async () => (catalog ??= await api("GET", "/catalog"));

// ---- icons (inline SVG, stroke = currentColor) -------------------------------------------------------

const ICONS = {
  back: "M15 5l-7 7 7 7", undo: "M9 6L4 11l5 5M4.5 11H15a5 5 0 010 10h-4", redo: "M15 6l5 5-5 5M19.5 11H9a5 5 0 000 10h4",
  play: "M7 4.5v15l12-7.5z", pause: "M8 5v14M16 5v14", prev: "M18 6l-8 6 8 6zM6 6v12", next: "M6 6l8 6-8 6zM18 6v12",
  split: "M6 4v16M18 4v16M6 12h12", trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13", plus: "M12 5v14M5 12h14",
  spark: "M12 3l2 5.5L19.5 10 14 12l-2 5.5L10 12l-5.5-2L10 8.5z", grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  palette: "M12 3a9 9 0 100 18c1.5 0 2-1 2-2s-1-1.5-1-2.5 1-1.5 2-1.5h2a4 4 0 004-4c0-4.5-4-8-9-8zM7.5 11h.01M10 7h.01M15 7h.01",
  settings: "M12 9a3 3 0 100 6 3 3 0 000-6zM4 12h2M18 12h2M12 4v2M12 18v2M6.3 6.3l1.4 1.4M16.3 16.3l1.4 1.4M6.3 17.7l1.4-1.4M16.3 7.7l1.4-1.4",
  plug: "M9 3v5M15 3v5M7 8h10v3a5 5 0 01-10 0zM12 16v5", logout: "M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10",
  search: "M11 4a7 7 0 100 14 7 7 0 000-14zM20 20l-4-4", check: "M5 12l5 5 9-10", download: "M12 4v11M7 10l5 5 5-5M5 20h14",
  target: "M12 3v4M12 17v4M3 12h4M17 12h4M12 9a3 3 0 100 6 3 3 0 000-6z", key: "M8 14a4 4 0 110-8 4 4 0 010 8zM11.5 10H21M18 10v3M21 10v2",
  film: "M4 5h16v14H4zM8 5v14M16 5v14M4 9h4M4 15h4M16 9h4M16 15h4",
};
function icon(name, size = 18) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  for (const [k, v] of Object.entries({ width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", ICONS[name]);
  if (name === "play") path.setAttribute("fill", "currentColor");
  svg.append(path);
  return svg;
}

const slug = (s) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+/, "").replace(/-+$/, "").slice(0, 36) || "video";
const ago = (t) => {
  const s = (Date.now() - t) / 1000;
  return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : s < 172800 ? "yesterday" : new Date(t).toLocaleDateString();
};

// ---- routing ----------------------------------------------------------------------------------------

/** accounts: hosted mode with sign-up; user: who is signed in (null locally). */
const session = { accounts: false, user: null };
let teardown = () => {};
async function route() {
  if ($("#modal").open) $("#modal").close(); // a dialog belongs to the page it was opened on
  teardown();
  teardown = () => {};
  // the landing page's idea box sends ?idea=…: keep it until the wizard can use it (even across sign-up)
  const url = new URL(location.href);
  const idea = url.searchParams.get("idea");
  if (idea !== null) {
    if (idea.trim()) sessionStorage.setItem("edg_idea", idea.trim().slice(0, 300));
    history.replaceState(null, "", `${url.pathname}${location.hash || "#/"}`);
  }
  const s = await api("GET", "/session").catch(() => ({ ok: true }));
  Object.assign(session, { accounts: !!s.accounts, user: s.user ?? null });
  const h = location.hash;
  const reset = h.match(/^#\/reset\/([\w-]+)/);
  if (s.accounts && reset) return resetView(reset[1]);
  if (s.accounts && h === "#/forgot") return forgotView();
  if (!s.ok) return s.accounts ? authView(h.startsWith("#/login") || h.startsWith("#/authorize") ? "login" : "signup") : loginView();
  if (h.startsWith("#/login") || h.startsWith("#/signup")) return location.replace("#/");
  const az = h.match(/^#\/authorize\/([\w-]+)/);
  if (az) return consentView(az[1]);
  const m = h.match(/^#\/p\/([a-z][a-z0-9-]*)/);
  if (m) return editorView(m[1]);
  const sm = h.match(/^#\/style\/([a-z0-9-]+)/);
  if (sm) return stylePreviewView(sm[1]);
  if (h === "#/settings") return settingsView();
  if (h === "#/styles") return stylesView();
  await homeView();
  const pendingIdea = sessionStorage.getItem("edg_idea");
  if (h === "#/new" || pendingIdea) {
    sessionStorage.removeItem("edg_idea");
    history.replaceState(null, "", "#/");
    comboBuilder(await getCatalog(), { topic: pendingIdea ?? "" });
  }
}
window.addEventListener("hashchange", route);
route();

// ---- sign in ----------------------------------------------------------------------------------------

const brandMark = () => el("a", { class: "brand", href: "/" }, el("i", { class: "logo", "aria-hidden": "true" }), "Edigator");

/** Shared-token mode (EDIGATOR_TOKEN): one password for a private editor. */
function loginView() {
  const input = el("input", { type: "password", placeholder: "Access token", autocomplete: "current-password", required: true });
  const form = el("form", { class: "auth-card", onsubmit: async (e) => {
    e.preventDefault();
    try { await api("POST", "/login", { token: input.value }); route(); } catch (err) { toast(err.message, "err"); }
  } },
  brandMark(), el("h1", {}, "Private editor"),
  field("Enter the token you were given.", input),
  el("button", { class: "btn primary lg", type: "submit" }, "Sign in"));
  $("#app").replaceChildren(authLayout(form));
  input.focus();
}

/** Sign-in pages: the form beside a full-height photo. */
const authLayout = (form) => el("div", { class: "auth" },
  el("div", { class: "auth-art", "aria-hidden": "true" }, el("img", { src: "/img/auth-studio.jpg", alt: "" }),
    el("div", { class: "auth-quote" }, el("b", {}, "Type an idea. Get a video."), el("span", {}, "50+ styles, a real timeline and your AI agent, in one editor."))),
  el("div", { class: "auth-side" }, form));

/** Accounts mode: sign up or log in with email and password. */
function authView(mode) {
  const signup = mode === "signup";
  const email = el("input", { type: "email", required: true, autocomplete: "email", placeholder: "you@example.com", maxlength: 254 });
  const pw = el("input", { type: "password", required: true, minlength: signup ? 8 : undefined, autocomplete: signup ? "new-password" : "current-password", placeholder: signup ? "At least 8 characters" : "" });
  const err = el("p", { class: "auth-err", role: "alert" });
  const go = el("button", { class: "btn primary lg", type: "submit" }, signup ? "Create account" : "Log in");
  const form = el("form", { class: "auth-card", novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = "";
    if (!email.checkValidity()) { err.textContent = "Enter a valid email address."; return email.focus(); }
    if (signup && pw.value.length < 8) { err.textContent = "Use a password of at least 8 characters."; return pw.focus(); }
    go.disabled = true; go.textContent = signup ? "Creating your account…" : "Logging in…";
    try {
      await api("POST", `/auth/${signup ? "signup" : "login"}`, { email: email.value, password: pw.value });
      location.hash === "#/" || location.hash.startsWith("#/authorize/") ? route() : (location.hash = "#/");
    } catch (x) { err.textContent = x.message; go.disabled = false; go.textContent = signup ? "Create account" : "Log in"; }
  } },
  brandMark(),
  el("h1", {}, signup ? "Create your account" : "Welcome back"),
  el("p", { class: "muted" }, signup ? "Free to start. 3 exports a month, no card needed." : "Log in to your videos."),
  field("Email", email), field("Password", pw), err, go,
  signup ? null : el("p", { class: "auth-switch" }, el("a", { href: "#/forgot" }, "Forgot your password?")),
  el("p", { class: "auth-switch" }, signup ? "Already have an account? " : "New to Edigator? ",
    el("a", { href: signup ? "#/login" : "#/signup" }, signup ? "Log in" : "Create an account")),
  signup ? el("p", { class: "auth-legal" }, "By signing up you agree to the ", el("a", { href: "/terms" }, "Terms"), " and ", el("a", { href: "/privacy" }, "Privacy Policy"), ".") : null);
  $("#app").replaceChildren(authLayout(form));
  email.focus();
}

/** Ask for a reset link. The answer is the same whether or not the email has an account. */
function forgotView() {
  const email = el("input", { type: "email", required: true, autocomplete: "email", placeholder: "you@example.com", maxlength: 254 });
  const msg = el("p", { class: "auth-err", role: "status" });
  const go = el("button", { class: "btn primary lg", type: "submit" }, "Email me a reset link");
  const form = el("form", { class: "auth-card", novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    if (!email.checkValidity()) { msg.textContent = "Enter a valid email address."; return email.focus(); }
    go.disabled = true;
    try { await api("POST", "/auth/forgot", { email: email.value }); msg.textContent = "If that email has an account, a reset link is on its way. It works for 30 minutes."; }
    catch (x) { msg.textContent = x.message; go.disabled = false; }
  } }, brandMark(), el("h1", {}, "Reset your password"), field("Email", email), msg, go,
  el("p", { class: "auth-switch" }, el("a", { href: "#/login" }, "Back to log in")));
  $("#app").replaceChildren(authLayout(form));
  email.focus();
}
function resetView(token) {
  const pw = el("input", { type: "password", required: true, minlength: 8, autocomplete: "new-password", placeholder: "At least 8 characters" });
  const err = el("p", { class: "auth-err", role: "alert" });
  const form = el("form", { class: "auth-card", novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    if (pw.value.length < 8) { err.textContent = "Use a password of at least 8 characters."; return pw.focus(); }
    try { await api("POST", "/auth/reset", { token, password: pw.value }); history.replaceState(null, "", "#/"); route(); toast("Password changed. You're logged in.", "ok"); }
    catch (x) { err.textContent = x.message; }
  } }, brandMark(), el("h1", {}, "Choose a new password"), field("New password", pw), err,
  el("button", { class: "btn primary lg", type: "submit" }, "Save and log in"));
  $("#app").replaceChildren(authLayout(form));
  pw.focus();
}
/** OAuth consent: an MCP client (claude.ai, Claude Desktop) asks to edit this user's projects. */
async function consentView(id) {
  let req;
  try { req = await api("GET", `/oauth/request/${id}`); } catch (e) {
    return shell("#/", el("div", { class: "empty-state" }, el("h1", {}, "Link expired"), el("p", { class: "muted" }, e.message), el("a", { class: "btn primary", href: "#/" }, "Go to my projects")));
  }
  const decide = async (allow) => {
    try { const r = await api("POST", "/oauth/decide", { id, allow }); location.href = r.redirect; } catch (e) { toast(e.message, "err"); }
  };
  shell("#/", el("div", { class: "empty-state" },
    el("h1", {}, `Connect ${req.clientName} to Edigator?`),
    el("p", { class: "muted" }, `${req.clientName} will be able to see, edit and export the projects in your account (${session.user?.email}). It will send you back to ${req.redirectHost}. You can disconnect it at any time in Settings.`),
    el("div", { class: "row" }, el("button", { class: "btn primary", onclick: () => decide(true) }, "Allow"), el("button", { class: "btn", onclick: () => decide(false) }, "Cancel"))));
}

async function signOut() {
  await api("POST", "/auth/logout").catch(() => {});
  location.href = "/";
}

// ---- app shell: sidebar + page -----------------------------------------------------------------------

function shell(active, ...content) {
  const nav = [["#/", "Projects", "grid"], ["#/styles", "Art styles", "palette"], ["#/settings", "Settings", "settings"]];
  const plan = el("div", { class: "plan-card" });
  if (session.accounts) {
    api("GET", "/me").then((me) => {
      const u = me.usage;
      plan.replaceChildren(
        el("div", { class: "row" }, el("b", {}, `${u.plan.title} plan`), el("span", { class: "muted grow", style: { textAlign: "right" } }, `${u.exportsUsed} of ${u.exportsLimit} exports`)),
        el("div", { class: "meter", role: "progressbar", "aria-label": "Exports used this month", "aria-valuemin": 0, "aria-valuemax": u.exportsLimit, "aria-valuenow": u.exportsUsed },
          el("i", { style: { width: `${Math.min(100, (u.exportsUsed / u.exportsLimit) * 100)}%` } })),
        u.plan.id === "free" ? el("a", { class: "btn primary", href: checkoutUrl(session.user) ?? "/pricing" }, "Upgrade") : null);
    }).catch(() => {});
  } else plan.replaceChildren(el("b", {}, "Local mode"), el("span", { class: "muted" }, "Everything stays on this computer."));
  const side = el("aside", { class: "side" },
    brandMark(),
    el("nav", { "aria-label": "App" }, nav.map(([href, label, ic]) => el("a", { href, class: "side-link", "aria-current": active === href ? "page" : null }, icon(ic), label))),
    el("div", { class: "grow" }),
    plan,
    session.user ? el("div", { class: "side-user" }, el("span", { class: "grow", title: session.user.email }, session.user.email),
      el("button", { class: "btn ghost icon", title: "Sign out", "aria-label": "Sign out", onclick: signOut }, icon("logout"))) : null);
  $("#app").replaceChildren(el("div", { class: "shell" }, side, el("main", { class: "shell-main" }, content)));
}

// ---- projects dashboard ------------------------------------------------------------------------------

const formatOf = (bp) => (bp.height > bp.width ? "vertical" : "wide");

async function homeView() {
  const [projects, cat] = await Promise.all([api("GET", "/projects"), getCatalog()]);
  const styleOf = (id) => cat.artStyles.find((s) => s.id === id);
  const thumb = (st, fmt) => st ? el("div", { class: "thumb-art" }, artboard(st, { format: fmt, size: "card" })) : el("div", { class: "thumb-art empty-thumb" }, icon("film", 28));
  const cards = projects.map((p) => {
    const fmt = (p.height ?? 1) > (p.width ?? 2) ? "vertical" : "wide";
    const st = styleOf(p.artStyleId);
    const card = el("div", { class: "proj", "data-q": `${p.title} ${p.id}`.toLowerCase() },
      el("a", { class: "proj-link", href: `#/p/${p.id}`, "aria-label": `Open ${p.title}` }, thumb(st && { ...st, sample: p.title }, fmt)), // the thumbnail shows this project's own title
      el("div", { class: "proj-meta" },
        el("div", { class: "grow" }, el("a", { class: "proj-title", href: `#/p/${p.id}` }, p.title),
          el("div", { class: "muted small" }, [st?.title, ago(p.updated)].filter(Boolean).join(" · "))),
        el("button", { class: "btn ghost icon", title: "Delete", "aria-label": `Delete ${p.title}`, onclick: () => deleteProject(p) }, icon("trash", 16))));
    return card;
  });
  const grid = el("div", { class: "proj-grid" }, cards);
  const search = el("input", { type: "search", placeholder: "Search projects", "aria-label": "Search projects", oninput: () => {
    const q = search.value.trim().toLowerCase();
    for (const c of cards) c.hidden = !!q && !c.dataset.q.includes(q);
  } });
  const typeCards = cat.videoTypes.slice(0, 4).map((t) => el("button", { type: "button", class: "type-tile", onclick: () => comboBuilder(cat, { videoType: t.id }) },
    thumb(styleOf(t.styles[0]), "wide"), el("b", {}, t.title), el("span", { class: "muted small" }, t.blurb)));
  typeCards.push(el("button", { type: "button", class: "type-tile more", onclick: () => comboBuilder(cat) }, el("div", { class: "thumb-art empty-thumb" }, icon("grid", 28)), el("b", {}, `All ${cat.videoTypes.length} types`), el("span", { class: "muted small" }, "Story, data, tutorial, remake…")));
  const pick = el("input", { type: "file", accept: "video/*", class: "sr-only", "aria-label": "Choose a video to edit", onchange: () => pick.files[0] && quickEdit(pick.files[0]) });
  const hero = el("section", { class: "quick", "aria-label": "Edit a video automatically",
    ondragover: (e) => { e.preventDefault(); hero.classList.add("over"); }, ondragleave: () => hero.classList.remove("over"),
    ondrop: (e) => { e.preventDefault(); hero.classList.remove("over"); const f = e.dataTransfer.files[0]; if (f) quickEdit(f); } },
  el("div", { class: "grow" }, el("h1", {}, "Drop in a raw video. Get it edited."),
    el("p", { class: "muted" }, "Pauses and mistakes cut. Captions, zooms and graphics added. Then change anything you like.")),
  el("button", { class: "btn primary lg", onclick: () => pick.click() }, icon("plus", 18), "Choose a video"), pick);
  shell("#/", hero,
    el("div", { class: "page-head" }, el("h2", {}, "Projects"), el("div", { class: "grow" }),
      projects.length ? el("label", { class: "search" }, icon("search", 16), search) : null,
      el("button", { class: "btn", onclick: () => documentaryDialog() }, icon("film", 16), "Make a documentary"),
      el("button", { class: "btn primary", onclick: () => comboBuilder(cat) }, icon("plus", 16), "New video")),
    el("h2", { class: "page-sub" }, projects.length ? "Start from a type" : "Make your first video"),
    el("div", { class: "type-row" }, typeCards),
    projects.length ? [el("h2", { class: "page-sub" }, "Recent"), grid] : el("p", { class: "muted", style: { marginTop: "28px" } }, "Pick a type above, or type an idea and your AI agent builds it with you."));
}

/** A script in, a documentary out: voice, shots, free pictures, music and credits, all made on this computer. */
async function documentaryDialog() {
  const looks = await api("GET", "/documentary/looks").catch((e) => { toast(e.message, "err"); return null; });
  if (!looks) return;
  const title = el("input", { type: "text", maxlength: 120, placeholder: "What is a credit score?" });
  const script = el("textarea", { rows: 9, maxlength: 20000, placeholder: "Paste the narration. Plain paragraphs work, or a script with NARRATOR blocks. Write numbers as digits ($40.8 trillion, 35%, 1946) so they become graphics." });
  const look = el("fieldset", { class: "choice" }, el("legend", {}, "Look"), looks.map((l, i) => el("label", {}, el("input", { type: "radio", name: "doc-look", value: l.id, checked: i === 0 }), el("span", {}, el("b", {}, l.title), el("small", {}, l.blurb)))));
  const shape = el("select", { "aria-label": "Shape" }, [["", "The look's shape"], ["16:9", "Wide 16:9 (YouTube)"], ["9:16", "Vertical 9:16 (Shorts)"]].map(([v, t]) => el("option", { value: v }, t)));
  const voice = el("select", { "aria-label": "Voice" }, [["am_michael", "Michael (calm, US)"], ["am_adam", "Adam (US)"], ["af_heart", "Heart (US)"], ["af_bella", "Bella (US)"], ["bm_george", "George (UK)"], ["bf_emma", "Emma (UK)"]].map(([v, t]) => el("option", { value: v }, t)));
  const channel = el("input", { type: "text", maxlength: 20, placeholder: "Optional" });
  const exp = el("input", { type: "checkbox" });
  const go = el("button", { class: "btn primary", onclick: async () => {
    if (!title.value.trim() || !script.value.trim()) return toast("Give it a title and a script", "err");
    go.disabled = true;
    try {
      const run = await api("POST", "/documentary", { title: title.value.trim(), script: script.value, look: look.querySelector("input:checked").value, voice: voice.value,
        ...(shape.value ? { aspect: shape.value } : {}), ...(channel.value.trim() ? { channel: channel.value.trim() } : {}), export: exp.checked });
      documentaryProgress(run);
    } catch (e) { go.disabled = false; toast(e.message, "err"); }
  } }, icon("spark", 16), "Make it");
  modal("Make a documentary from a script", el("div", {},
    field("Title", title), field("Script", script), look,
    el("div", { class: "pair" }, field("Shape", shape), field("Voice", voice)), field("Channel name", channel, "Shown on news boards and the closing card."),
    el("label", { class: "check" }, exp, "Make the MP4 when it's done (about 5 minutes per 40 seconds)"),
    el("p", { class: "muted small" }, "Pictures come from Wikimedia Commons, the Library of Congress and NASA; music is Creative Commons. Every source is listed in the project's CREDITS.md.")),
  [el("button", { class: "btn", onclick: () => $("#modal").close() }, "Cancel"), go]);
}
const DOC_STEPS = [["voice", "Recording the voice"], ["plan", "Planning a shot for every beat"], ["assets", "Finding free pictures and music"], ["shots", "Building the shots"], ["check", "Checking every shot"]];
async function documentaryProgress(run) {
  if (!$("#modal").open) return; // closed: it keeps working, the project appears in the list
  const at = DOC_STEPS.findIndex(([k]) => k === run.step);
  const done = run.state === "done";
  modal(done ? "Your documentary is ready" : run.state === "error" ? "The documentary stopped" : "Making your documentary…", el("div", { class: "auto" },
    el("ol", { class: "auto-steps", "aria-live": "polite" }, DOC_STEPS.map(([k, t], i) => {
      const s = done || i < at ? "done" : run.state === "error" && i === at ? "error" : i === at ? "running" : "wait";
      return el("li", { class: s }, el("i", { "aria-hidden": "true" }, s === "done" ? "✓" : s === "error" ? "!" : ""), el("span", { class: "grow" }, t), el("span", { class: "muted small" }, run.steps.find((x) => x.step === k)?.summary ?? ""));
    })),
    run.state === "error" ? el("p", { style: { color: "var(--danger)" } }, run.error) : null,
    done ? el("p", { class: "muted small" }, `${run.report.beats.length} shots, ${Math.round(run.report.durationSec)} seconds${run.report.selfCheck.some((s) => s.fixed) ? `; ${run.report.selfCheck.filter((s) => s.fixed).length} shots were fixed after the check` : ""}.${run.exportJobId ? " The MP4 is rendering: follow it in the project." : ""}`) : el("p", { class: "muted small" }, "This takes a few minutes. You can close this; it keeps working.")),
  done ? [el("a", { class: "btn primary", href: `#/p/${run.projectId}`, onclick: () => $("#modal").close() }, "Open the project")] : [el("button", { class: "btn", onclick: () => $("#modal").close() }, "Close")]);
  if (run.state === "running") setTimeout(async () => documentaryProgress(await api("GET", `/documentary/${run.id}`).catch(() => run)), 3000);
}

/** One video in, one edit out: ask two things, upload, and let the agents work. */
function quickEdit(file) {
  if (!/\.(mp4|mov|m4v|webm|mkv)$/i.test(file.name)) return toast("Choose a video file (MP4, MOV, WebM or MKV).", "err");
  // shortcut: the channel look is remembered in this browser only; move it to the account when sign-in is on
  const o = autoForm({ look: localStorage.getItem("edigator.look") || "creator-glass", export: !session.accounts });
  const bar = el("i"), note = el("p", { class: "muted", role: "status" });
  const go = el("button", { class: "btn primary", onclick: async () => {
    go.disabled = true;
    note.textContent = "Uploading…";
    try {
      const shape = await videoShape(file);
      const title = file.name.replace(/\.[^.]+$/, "").slice(0, 80);
      const opts = o.value();
      localStorage.setItem("edigator.look", opts.look);
      const projectId = `${slug(title)}-${Math.random().toString(36).slice(2, 6)}`;
      await api("POST", "/projects", { projectId, title, videoType: "youtube", artStyle: opts.look, ...shape });
      await new Promise((ok, no) => {
        const x = new XMLHttpRequest();
        x.open("POST", `/api/projects/${projectId}/upload?name=${encodeURIComponent(file.name)}`);
        x.upload.onprogress = (e) => e.lengthComputable && (bar.style.width = `${(e.loaded / e.total) * 100}%`);
        x.onload = () => { if (x.status < 300) return ok(); let m = "The upload failed."; try { m = JSON.parse(x.responseText).error; } catch {} no(new Error(m)); };
        x.onerror = () => no(new Error("The upload failed. Check your connection and try again."));
        x.send(file);
      });
      await api("POST", `/projects/${projectId}/auto`, { ...opts, look: "keep" });
      location.hash = `#/p/${projectId}`;
    } catch (e) { note.textContent = ""; bar.style.width = 0; go.disabled = false; toast(e.message, "err"); }
  } }, icon("spark", 16), "Edit my video");
  modal(`Edit “${file.name}”`, el("div", {}, o.form, el("div", { class: "progress" }, bar), note), [el("button", { class: "btn", onclick: () => $("#modal").close() }, "Cancel"), go]);
}

/** The video's own shape (wide, vertical or square), so nothing is letterboxed. */
const videoShape = (file) => new Promise((ok) => {
  const v = document.createElement("video"), url = URL.createObjectURL(file);
  const end = (s) => { URL.revokeObjectURL(url); ok(s); };
  v.onloadedmetadata = () => {
    const r = v.videoWidth / v.videoHeight;
    end(!(r > 0) ? {} : r < 0.8 ? { width: 1080, height: 1920 } : r < 1.2 ? { width: 1080, height: 1080 } : { width: 1920, height: 1080 });
  };
  v.onerror = () => end({});
  v.src = url;
});

/** The few choices auto edit needs. */
function autoForm(d = {}) {
  const radios = (name, label, opts, on) => {
    const set = el("fieldset", { class: "choice" }, el("legend", {}, label), opts.map(([v, t, hint]) => el("label", {}, el("input", { type: "radio", name, value: v, checked: v === on }), el("span", {}, el("b", {}, t), el("small", {}, hint)))));
    return { set, get: () => set.querySelector("input:checked").value };
  };
  const look = radios("au-look", "Style", [...(d.look === "keep" ? [["keep", "Keep mine", "The look it has now"]] : []), ["creator-glass", "Creator", "Clean, bright, modern"], ["dark-documentary", "Documentary", "Dark and serious"]], d.look ?? "creator-glass");
  const pace = radios("au-pace", "Pace", [["relaxed", "Relaxed", "Keeps natural pauses"], ["normal", "Normal", "Good for YouTube"], ["fast", "Fast", "Good for Shorts"]], "normal");
  const box = (t, on) => { const i = el("input", { type: "checkbox", checked: on }); return { row: el("label", { class: "check" }, i, t), get: () => i.checked }; };
  const captions = box("Captions", true), graphics = box("Graphics for numbers and key lines", true), exp = box("Make the MP4 when it's done", !!d.export), useAi = box("Use my ChatGPT plan for smarter cuts (sends the transcript to ChatGPT)", false);
  const ai = el("div", { class: "hidden" }, useAi.row);
  if (!session.accounts) api("GET", "/ai/status").then((s) => ai.classList.toggle("hidden", s.state !== "connected")).catch(() => {});
  return { form: el("div", {}, look.set, pace.set, captions.row, graphics.row, exp.row, ai, el("p", { class: "muted small" }, d.look === "keep" ? "Works with English speech for now." : ["Works with English speech for now. Your style is remembered for next time. ", el("a", { href: "#/styles", onclick: () => $("#modal").close() }, "Browse 150+ more styles"), " (most are built by your AI agent, so they take longer)."])),
    value: () => ({ look: look.get(), pace: pace.get(), captions: captions.get(), graphics: graphics.get(), export: exp.get(), useAi: useAi.get() }) };
}

function deleteProject(p) {
  modal(`Delete “${p.title}”?`, el("p", { style: { margin: 0 } }, "The project, its media and its exports are removed for good. This can't be undone."), [
    el("button", { class: "btn", onclick: () => $("#modal").close() }, "Cancel"),
    el("button", { class: "btn danger-fill", onclick: async () => {
      try { await api("DELETE", `/projects/${p.id}`); $("#modal").close(); toast("Project deleted", "ok"); route(); } catch (e) { toast(e.message, "err"); }
    } }, "Delete project"),
  ]);
}

// ---- settings: account, plan, agents -----------------------------------------------------------------

async function settingsView() {
  const me = await api("GET", "/me");
  const mcpUrl = `${location.origin}/mcp`;
  const sections = [];
  const card = (title, ...kids) => el("section", { class: "set-card" }, el("h2", {}, title), kids);

  if (me.user) {
    const u = me.usage;
    sections.push(card("Account",
      el("div", { class: "set-row" }, el("span", { class: "muted" }, "Email"), el("b", {}, me.user.email)),
      el("div", { class: "set-row" }, el("span", { class: "muted" }, "Member since"), el("span", {}, new Date(me.user.created).toLocaleDateString())),
      el("button", { class: "btn", onclick: signOut }, icon("logout", 16), "Sign out")));
    sections.push(card("Plan & usage",
      el("div", { class: "plan-big" }, el("b", {}, u.plan.title), el("span", { class: "muted" }, `${u.plan.maxHeight}p export${u.plan.watermark ? " · watermark" : " · no watermark"}`)),
      el("div", { class: "row" }, el("span", { class: "grow" }, "Exports this month"), el("b", {}, `${u.exportsUsed} / ${u.exportsLimit}`)),
      el("div", { class: "meter lg" }, el("i", { style: { width: `${Math.min(100, (u.exportsUsed / u.exportsLimit) * 100)}%` } })),
      el("div", { class: "row" }, el("span", { class: "grow" }, "Storage"), el("b", {}, `${(u.storageUsed / 1e9).toFixed(2)} of ${u.plan.storageMB / 1000} GB`)),
      el("p", { class: "muted small" }, `The export count resets on the 1st of each month. Uploads up to ${u.plan.maxUploadMB >= 1000 ? `${u.plan.maxUploadMB / 1000} GB` : `${u.plan.maxUploadMB} MB`} each.`),
      u.plan.id === "free" ? el("a", { class: "btn primary", href: checkoutUrl(me.user) ?? "/pricing" }, `Upgrade to Pro, $${SITE.priceMonthly}/month`) : el("a", { class: "btn", href: "/pricing" }, "Compare plans")));
  } else {
    sections.push(card("Local mode", el("p", { class: "muted", style: { margin: 0 } }, "Edigator is running on this computer, so there's no account and no limits. Projects live in the projects folder.")));
  }

  // agents
  const keysBox = el("div", { class: "keys" });
  const newKey = el("div");
  const cmd = (key) => `claude mcp add --transport http edigator ${mcpUrl}${key ? ` --header "Authorization: Bearer ${key}"` : ""}`;
  const copyBtn = (text, label = "Copy") => el("button", { type: "button", class: "btn sm", onclick: async (e) => { await navigator.clipboard.writeText(text); e.currentTarget.textContent = "Copied"; } }, label);
  async function drawKeys() {
    const keys = await api("GET", "/keys");
    keysBox.replaceChildren(keys.length ? el("ul", { class: "key-list" }, keys.map((k) => el("li", {},
      icon("key", 16), el("div", { class: "grow" }, el("b", {}, k.name), el("div", { class: "muted small mono" }, `${k.prefix}… · created ${new Date(k.created).toLocaleDateString()}${k.lastUsed ? ` · last used ${ago(k.lastUsed)}` : " · never used"}`)),
      el("button", { class: "btn sm danger", onclick: async () => { await api("DELETE", `/keys/${k.id}`); toast("Key revoked", "ok"); drawKeys(); } }, "Revoke"))))
      : el("p", { class: "muted small" }, "No keys yet."));
  }
  if (me.user) {
    const name = el("input", { type: "text", placeholder: "Key name, e.g. Claude Code on my laptop", maxlength: 60, "aria-label": "Key name" });
    sections.push(card("Connect Claude",
      el("p", { class: "muted" }, "Claude (claude.ai or Claude Desktop): Settings → Connectors → Add custom connector, and paste this URL. Claude asks you to sign in here and allow it."),
      el("div", { class: "row" }, el("pre", { class: "code grow" }, mcpUrl), copyBtn(mcpUrl)),
      el("button", { class: "btn", onclick: async () => { const r = await api("POST", "/oauth/revoke-all").catch((e) => toast(e.message, "err")); if (r) toast(`Disconnected ${r.revoked ? "all connected apps" : "nothing (no apps were connected)"}`, "ok"); } }, "Disconnect all connected apps")));
    sections.push(card("Personal keys (Claude Code and other agents)",
      el("p", { class: "muted" }, "Create a personal key, then add Edigator to your agent. The agent can only open your projects, and you can revoke the key at any time."),
      el("div", { class: "row" }, el("div", { class: "grow" }, name), el("button", { class: "btn primary", onclick: async () => {
        const k = await api("POST", "/keys", { name: name.value }).catch((e) => toast(e.message, "err"));
        if (!k) return;
        name.value = "";
        newKey.replaceChildren(el("div", { class: "key-new" },
          el("b", {}, "Copy this key now. It won't be shown again."),
          el("div", { class: "row" }, el("code", { class: "mono grow" }, k.key), copyBtn(k.key)),
          el("div", { class: "section-title", style: { marginTop: "12px" } }, "Claude Code"),
          el("div", { class: "row" }, el("pre", { class: "code grow" }, cmd(k.key)), copyBtn(cmd(k.key)))));
        drawKeys();
      } }, icon("plus", 16), "Create key")),
      newKey, keysBox));
    drawKeys();
  } else {
    sections.push(card("Connect an AI agent",
      el("p", { class: "muted" }, "Any MCP client (Claude Code, Codex, Cursor…) can edit your projects. Changes appear live, and you can undo them."),
      el("div", { class: "section-title" }, "Claude Code"),
      el("div", { class: "row" }, el("pre", { class: "code grow" }, cmd()), copyBtn(cmd())),
      el("div", { class: "section-title", style: { marginTop: "14px" } }, "Other clients (JSON)"),
      el("pre", { class: "code" }, JSON.stringify({ mcpServers: { edigator: { type: "http", url: mcpUrl } } }, null, 2))));
  }

  if (me.user) {
    const pw = el("input", { type: "password", autocomplete: "current-password", placeholder: "Your password", "aria-label": "Your password" });
    sections.push(el("section", { class: "set-card danger-zone" }, el("h2", {}, "Delete account"),
      el("p", { class: "muted" }, "Removes your account, every project, its media and exports, and your API keys. This can't be undone."),
      el("div", { class: "row" }, el("div", { class: "grow" }, pw), el("button", { class: "btn danger-fill", onclick: async () => {
        if (!pw.value) return pw.focus();
        try { await api("POST", "/me/delete", { password: pw.value }); location.href = "/"; } catch (e) { toast(e.message, "err"); }
      } }, "Delete my account"))));
  }
  shell("#/settings", el("div", { class: "page-head" }, el("h1", {}, "Settings")), el("div", { class: "set-grid" }, sections));
}

// ---- art styles browser ------------------------------------------------------------------------------

async function stylesView() {
  const cat = await getCatalog();
  let fmt = "wide", chosen = cat.artStyles.find((s) => s.formats.includes(fmt)).id;
  const board = el("div", { class: "ab-panel" });
  const host = el("div");
  const draw = () => board.replaceChildren(...stylePanel(cat.artStyles.find((x) => x.id === chosen), fmt, cat.artGroups));
  const build = () => {
    const gallery = styleGallery({ styles: cat.artStyles, groups: cat.artGroups, format: fmt, selected: chosen, onPick: (s) => { chosen = s.id; draw(); } });
    host.replaceChildren(el("div", { class: "ab-layout" }, gallery.node, board));
    draw();
  };
  const fmtBtn = (f, label) => el("button", { type: "button", class: "chip", "aria-pressed": String(f === fmt), onclick: (e) => {
    fmt = f;
    for (const b of e.currentTarget.parentNode.children) b.setAttribute("aria-pressed", String(b === e.currentTarget));
    if (!cat.artStyles.find((s) => s.id === chosen)?.formats.includes(f)) chosen = cat.artStyles.find((s) => s.formats.includes(f)).id;
    build();
  } }, label);
  shell("#/styles",
    el("div", { class: "page-head" }, el("h1", {}, "Art styles"), el("div", { class: "grow" }),
      el("div", { class: "sg-chips", role: "group", "aria-label": "Format" }, fmtBtn("wide", "16:9 wide"), fmtBtn("vertical", "9:16 vertical")),
      el("button", { class: "btn primary", onclick: () => comboBuilder(cat, { artStyle: chosen }) }, icon("plus", 16), "Use this style")),
    host);
  build();
}

const libCache = new Map();
const styleLib = (id) => { if (!libCache.has(id)) libCache.set(id, api("GET", `/art-styles/${id}/library`).catch(() => ({ films: [] }))); return libCache.get(id); };

/** One style, explained: its real sample film (from the prompt library) or the artboard, the details, and the prompts. */
function stylePanel(st, fmt, groups) {
  const frame = el("div", { class: "ab-frame" }, artboard(st, { format: fmt, size: "big" }));
  const prompts = el("div", { class: "sp-prompts" });
  styleLib(st.id).then((lib) => {
    const film = lib.films?.find((f) => f.video);
    if (film && frame.isConnected) {
      frame.replaceChildren(el("video", { class: "sp-film", src: film.video, autoplay: true, muted: true, loop: true, playsinline: true, preload: "auto", "aria-label": `Sample film: ${film.title}` }),
        el("span", { class: "sp-cap" }, `Sample film: “${film.title}”`));
      frame.querySelector("video").muted = true;
    }
    const copy = (text) => el("button", { type: "button", class: "btn sm", onclick: async (e) => { await navigator.clipboard.writeText(text); e.target.textContent = "Copied"; } }, "Copy");
    prompts.replaceChildren(...(lib.films ?? []).map((f) => el("details", { class: "sp-prompt" },
      el("summary", {}, el("b", {}, f.title), el("span", { class: "faint" }, f.video && st.group !== "lemo" ? " · the prompt behind this film" : " · prompts for this style")),
      el("div", { class: "sp-ph" }, el("span", {}, "Same style, your idea"), copy(f.styleYourIdea)), el("pre", {}, f.styleYourIdea),
      el("div", { class: "sp-ph" }, el("span", {}, "Exact prompt"), copy(f.exact)), el("pre", {}, f.exact))));
  });
  return [frame, styleDetails(st, groups), prompts];
}

/** New video, step by step: 1 what kind of video, 2 the art style (with a preview), 3 script and details. */
/** preset: { topic, videoType, artStyle } from the landing idea box, a type tile or the style browser. */
function comboBuilder(cat, preset = {}) {
  const pick = { videoType: "", blueprint: "short", artStyle: preset.artStyle ?? "paper-collage", soundPalette: "subtle", topic: preset.topic ?? "", script: "", name: "" };
  const typeById = (id) => cat.videoTypes.find((t) => t.id === id);
  const styleById = (id) => cat.artStyles.find((s) => s.id === id);
  const fmtNow = () => formatOf(cat.blueprints[pick.blueprint]);
  $("#modal").classList.add("wide");
  $("#modal").addEventListener("close", () => $("#modal").classList.remove("wide"), { once: true });
  const steps = (n) => el("ol", { class: "wiz-steps" }, ["Type of video", "Art style", "Script & details"].map((t, i) =>
    el("li", { class: i + 1 === n ? "now" : i + 1 < n ? "done" : "" }, el("b", {}, String(i + 1)), t)));
  const cancel = () => el("button", { class: "btn", onclick: () => $("#modal").close() }, "Cancel");
  const back = (to) => el("button", { class: "btn", onclick: to }, "← Back");

  function stepType() {
    modal("New video", el("div", {}, steps(1), el("h3", { class: "wiz-q" }, "What kind of video do you want to make?"),
      el("div", { class: "type-grid" }, cat.videoTypes.map((t) => el("button", { type: "button", class: "type-card", "aria-pressed": String(pick.videoType === t.id),
        onclick: () => {
          if (pick.videoType !== t.id) Object.assign(pick, { videoType: t.id, blueprint: t.blueprint, artStyle: preset.artStyle ?? t.styles[0] });
          stepStyle();
        } },
        el("div", { class: "thumb-art", "aria-hidden": "true" }, t.id === "talking-head" ? el("img", { class: "thumb-photo", src: "/img/footage-talk.jpg", alt: "" }) : artboard(styleById(t.styles[0]), { format: "wide", size: "card" })), el("b", {}, t.title), el("span", {}, t.blurb))))),
      [cancel()]);
  }

  function stepStyle() {
    const t = typeById(pick.videoType);
    const board = el("div", { class: "ab-panel" });
    const drawBoard = () => board.replaceChildren(...stylePanel(styleById(pick.artStyle), fmtNow(), cat.artGroups));
    const gallery = styleGallery({ styles: cat.artStyles, groups: cat.artGroups, format: fmtNow(), selected: pick.artStyle, suggested: t.styles,
      onPick: (s) => { pick.artStyle = s.id; drawBoard(); } });
    const topic = el("input", { type: "text", value: pick.topic, placeholder: "What is it about? e.g. the fourth dimension explained",
      oninput: () => { pick.topic = topic.value; }, onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); suggest(); } } });
    const suggest = async () => {
      if (!topic.value.trim()) return topic.focus();
      const recs = await api("POST", "/art-styles/recommend", { topic: topic.value, format: fmtNow(), videoType: pick.videoType, n: 3 }).catch((e) => toast(e.message, "err"));
      if (!recs?.length) return;
      gallery.setSuggested(recs.map((r) => r.id)); gallery.select(recs[0].id); pick.artStyle = recs[0].id; drawBoard();
      toast(`Best pick: ${recs[0].title} (${recs[0].why})`, "ok");
    };
    drawBoard();
    modal("New video", el("div", {}, steps(2),
      el("h3", { class: "wiz-q" }, `Which look for your ${t.title.toLowerCase()}?`),
      el("p", { class: "wiz-hint" }, "The suggested styles suit this type of video. Click any style to preview it on the right."),
      el("div", { class: "row", style: { marginBottom: "12px" } }, el("div", { class: "grow" }, topic),
        el("button", { type: "button", class: "btn", onclick: suggest }, "✦ Suggest for my topic")),
      el("div", { class: "ab-layout" }, gallery.node, board)),
      [back(stepType), el("div", { class: "grow" }), cancel(), el("button", { class: "btn primary", onclick: stepScript }, "Next: script →")]);
    topic.focus();
  }

  function stepScript() {
    const t = typeById(pick.videoType), st = styleById(pick.artStyle);
    const name = el("input", { type: "text", value: pick.name || pick.topic.slice(0, 60), placeholder: "My video", required: true, maxlength: 120, oninput: () => { pick.name = name.value; } });
    pick.name = name.value;
    const topic = el("input", { type: "text", value: pick.topic, placeholder: "What is it about?", oninput: () => { pick.topic = topic.value; } });
    const script = el("textarea", { rows: 8, placeholder: "Paste your script here, or leave it empty.", oninput: () => { pick.script = script.value; } });
    script.value = pick.script;
    const group = (key, entries, render) => {
      const box = el("div", { class: "options", role: "group" });
      const draw = () => box.replaceChildren(...entries.map(([id, v]) => el("button", { type: "button", class: "option", "aria-pressed": String(pick[key] === id),
        onclick: () => { pick[key] = id; draw(); } }, render(id, v))));
      draw();
      return box;
    };
    const body = el("form", { class: "combo", id: "combo", onsubmit: async (e) => {
      e.preventDefault();
      try {
        const { name: title, ...rest } = pick;
        if (!title.trim()) { toast("Give your video a name", "err"); return name.focus(); }
        const projectId = `${slug(title)}-${Math.random().toString(36).slice(2, 6)}`; // unique: the name is only a label
        await api("POST", "/projects", { projectId, title: title.trim(), ...rest, topic: rest.topic.trim(), script: rest.script.trim() });
        $("#modal").close();
        location.hash = `#/p/${projectId}`;
      } catch (err) { toast(err.message, "err"); }
    } },
    steps(3),
    el("div", { class: "wiz-summary" }, el("div", { class: "ab-mini" }, artboard(st, { format: fmtNow(), size: "card" })),
      el("div", {}, el("b", {}, `${t.icon} ${t.title} · ${st.title}`), el("p", {}, t.blurb), el("p", { class: "wiz-hint" }, `Built with: ${t.tools.join(", ")}`))),
    field("Name", name),
    field("Topic", topic),
    field("Script", script, "Empty? Your AI agent writes it for this type of video, runs it through the humanizer so it sounds like a person, and shows it to you before building."),
    el("div", {}, el("h4", {}, "Format"), group("blueprint", Object.entries(cat.blueprints), (id, b) => [
      el("div", { class: "aspect", style: { height: `${Math.round(28 * b.height / b.width)}px`, maxHeight: "50px", width: b.height > b.width ? `${Math.round(28 * b.width / b.height * 1.6)}px` : "28px" } }),
      el("b", {}, b.title), el("span", {}, `${b.width}×${b.height} · ${b.fps} fps${b.captions ? " · captions" : ""}`)])),
    el("div", {}, el("h4", {}, "Sound"), group("soundPalette", Object.entries(cat.soundPalettes), (id, s) => [
      el("b", {}, s.title), el("span", {}, s.tags.length ? s.tags.join(", ") : "no sound effects")])));
    modal("New video", body, [back(stepStyle), el("div", { class: "grow" }), cancel(), el("button", { class: "btn primary", type: "submit", form: "combo" }, "Create video")]);
    name.focus();
  }

  const vt = preset.videoType && typeById(preset.videoType);
  if (vt) { Object.assign(pick, { videoType: vt.id, blueprint: vt.blueprint, artStyle: preset.artStyle ?? vt.styles[0] }); stepStyle(); }
  else stepType();
}

/** #/style/<id>: one art style, full size, for preview links agents send. */
async function stylePreviewView(id) {
  const cat = await getCatalog();
  const st = cat.artStyles.find((s) => s.id === id);
  if (!st) return shell("#/styles", el("div", { class: "empty-state" }, el("h1", {}, "Style not found"), el("p", { class: "muted" }, `There's no art style called “${id}”.`), el("a", { class: "btn primary", href: "#/styles" }, "Browse all styles")));
  shell("#/styles",
    el("div", { class: "page-head" }, el("a", { class: "btn ghost icon", href: "#/styles", "aria-label": "All art styles", title: "All art styles" }, icon("back")), el("h1", {}, st.title), el("div", { class: "grow" }),
      el("button", { class: "btn primary", onclick: () => comboBuilder(cat, { artStyle: st.id }) }, icon("plus", 16), "Use this style")),
    el("div", { class: "style-page-grid" }, el("div", {}, ...stylePanel(st, st.formats[0], cat.artGroups)),
      el("div", { class: "style-page-boards" }, st.formats.map((f) => el("div", { class: "ab-frame" }, artboard(st, { format: f, size: "big" }))))));
}

// ---- schema-driven form (cartridge props) -----------------------------------------------------------

/** Simple values get inputs; lists and objects get a JSON box. Returns { node, read() }. */
function schemaForm(schema, values) {
  const rows = [];
  const node = el("div");
  for (const [key, s] of Object.entries(schema.properties ?? {})) {
    const v = values[key] ?? s.default;
    const label = s.description ? `${key} — ${s.description}` : key;
    let input, read;
    if (s.enum) {
      input = el("select", {}, s.enum.map((o) => el("option", { value: o, selected: o === v }, o)));
      read = () => input.value;
    } else if (s.type === "boolean") {
      input = el("input", { type: "checkbox", checked: !!v });
      node.append(el("label", { class: "check" }, input, key));
      rows.push([key, () => input.checked]);
      continue;
    } else if (s.type === "number" || s.type === "integer") {
      input = el("input", { type: "number", step: s.type === "integer" ? "1" : "any", min: s.minimum, max: s.maximum, value: v ?? "" });
      read = () => (input.value === "" ? undefined : Number(input.value));
    } else if (s.type === "string") {
      const long = (v ?? "").length > 60 || /text|body|subtitle/.test(key);
      input = long ? el("textarea", { rows: 3, style: { fontFamily: "var(--font)", fontSize: "13px" } }, v ?? "") : el("input", { type: "text", value: v ?? "" });
      read = () => input.value;
    } else {
      input = el("textarea", { rows: Math.min(10, 2 + JSON.stringify(v ?? null, null, 1).split("\n").length), spellcheck: false }, JSON.stringify(v ?? (s.type === "array" ? [] : {}), null, 2));
      read = () => { try { return JSON.parse(input.value); } catch { throw new Error(`${key}: not valid JSON`); } };
    }
    node.append(field(label, input));
    rows.push([key, read]);
  }
  return { node, read: () => Object.fromEntries(rows.map(([k, r]) => [k, r()]).filter(([, v]) => v !== undefined)) };
}

// ---- editor -----------------------------------------------------------------------------------------

async function editorView(pid) {
  const cat = await getCatalog();
  const st = { doc: null, p: null, sel: null, frame: 0, playing: false, selecting: false, jobs: new Map() };
  const fps = () => st.p.config.fps;

  // -- server calls: every edit goes through here
  const saveState = el("span", { class: "save-state" }, el("i"), el("span", {}, "Saved"));
  const stepsBar = el("nav", { class: "proj-steps", "aria-label": "Steps to finish this video" });
  let pending = 0;
  async function edit(method, path, body, okMsg) {
    pending++;
    saveState.className = "save-state busy";
    saveState.lastChild.textContent = "Saving…";
    try {
      const r = await api(method, `/projects/${pid}${path}`, body && method !== "DELETE" ? { expectedVersion: st.p.version, ...body } : body);
      await reload();
      if (okMsg) toast(okMsg, "ok");
      return r;
    } catch (e) {
      if (e.status === 409) { toast("Someone else changed the project. Showing the latest version.", "err"); await reload(); }
      else toast(e.message, "err");
      saveState.className = "save-state err";
      saveState.lastChild.textContent = "Not saved";
      throw e;
    } finally {
      if (--pending === 0 && saveState.className !== "save-state err") { saveState.className = "save-state"; saveState.lastChild.textContent = "Saved"; }
    }
  }
  const quiet = (pr) => pr.catch(() => {});

  // -- layout
  const player = el("hyperframes-player", { controls: false });
  player.addEventListener("ready", () => player.seek(st.frame / fps())); // each reload starts at 0: go back to the playhead
  const blank = el("div", { class: "blank" }, el("p", {}, "Drop a video, or add a shot from the Shots tab."));
  const overlay = el("div", { class: "select-overlay" });
  const pickLayer = el("div", { class: "pick-layer hidden", onclick: (e) => pickAt(e) });
  const viewer = el("div", { class: "viewer" }, player, blank, pickLayer, overlay);
  const timecode = el("span", { class: "timecode" }, "0:00.00");
  const playBtn = el("button", { class: "btn icon play", title: "Play (Space)", "aria-label": "Play", onclick: () => togglePlay() }, icon("play"));
  const selectBtn = el("button", { class: "btn sm tool-toggle", "aria-pressed": "false", title: "Click an element in the preview to edit it (code scenes)", onclick: () => setSelecting(!st.selecting) }, icon("target", 16), "Select element");
  const undoBtn = el("button", { class: "btn icon", title: "Undo (⌘Z)", "aria-label": "Undo", onclick: () => quiet(edit("POST", "/undo")) }, icon("undo"));
  const redoBtn = el("button", { class: "btn icon", title: "Redo (⇧⌘Z)", "aria-label": "Redo", onclick: () => quiet(edit("POST", "/redo")) }, icon("redo"));
  const verLabel = el("span", { class: "ver" });
  const titleEl = el("span", { class: "title" }, pid);
  const left = el("aside", { class: "left" });
  const right = el("aside", { class: "right", "aria-label": "Inspector" });
  const pageUrl = new URL(location.href);
  const aiOutcome = pageUrl.searchParams.get("ai");
  if (aiOutcome) { pageUrl.searchParams.delete("ai"); history.replaceState(null, "", pageUrl); }
  /** Built-in chat commands: run the edits, return what to say. */
  async function quickCommand(text) {
    const c = parseCommand(text, { project: st.p, selected: st.sel, frame: st.frame, fonts: cat.graphics.fonts, uniqueId });
    if (!c) return `I didn’t understand that.\n\n${HELP}`;
    for (const r of c.requests) await edit(r.method, r.path, r.body);
    if (c.select) select(c.select);
    // show the change: move the playhead into a graphic if it isn't on one
    const gfx = st.p.tracks.animation.filter((s) => s.cartridgeId?.startsWith("yt-"));
    const shot = gfx.find((s) => s.id === st.sel) ?? gfx.find((s) => st.frame >= s.startFrame && st.frame < s.startFrame + s.durationFrames) ?? gfx[0];
    if (shot && c.requests.some((r) => /^\/(style|graphics|shots|clips\/yt-)/.test(r.path))) {
      const into = st.frame - shot.startFrame;
      if (into < shot.durationFrames * 0.3 || into > shot.durationFrames * 0.85) seek(shot.startFrame + Math.round(shot.durationFrames * 0.6));
    }
    if (/^\/(style|graphics)$/.test(c.requests[0]?.path)) renderLeft();
    const shows = !c.requests.some((r) => r.path === "/graphics") || st.p.tracks.animation.some((s) => s.cartridgeId?.startsWith("yt-"));
    return c.reply + (shows ? "" : " You’ll see it once you add a graphic, for example: Add a quote: Your words here");
  }
  const ai = aiEditor({ el, api, projectId: pid, outcome: aiOutcome, quick: quickCommand,
    getSelection: () => ({ clipId: st.sel, frame: st.frame }), close: () => setAi(false, true) });
  const aiButton = el("button", { class: "btn tool-toggle", id: "ai-editor-toggle", type: "button", "aria-controls": "ai-editor", "aria-expanded": "false",
    onclick: () => setAi(ai.panel.classList.contains("hidden")) }, icon("spark", 16), "AI Editor");
  function setAi(open, refocus = false) {
    ai.panel.classList.toggle("hidden", !open);
    right.classList.toggle("hidden", open);
    aiButton.setAttribute("aria-expanded", String(open));
    aiButton.setAttribute("aria-pressed", String(open));
    if (open) ai.open();
    else if (refocus) aiButton.focus();
  }
  const tlScroll = el("div", { class: "tl-scroll" }, el("canvas"), el("div", { class: "tl-spacer" }));
  const root = el("div", { class: "editor" },
    el("header", { class: "top" },
      el("a", { class: "btn ghost icon", href: "#/", title: "All projects", "aria-label": "All projects" }, icon("back")),
      titleEl, verLabel, saveState, stepsBar,
      el("div", { class: "grow" }),
      undoBtn, redoBtn,
      el("button", { class: "btn", onclick: () => runCheck() }, "Check"),
      el("button", { class: "btn", onclick: () => mcpHelp() }, icon("plug", 16), "Connect agent"),
      el("button", { class: "btn", onclick: () => autoDialog() }, icon("spark", 16), "Auto edit"),
      el("button", { class: "btn", onclick: () => clipsDialog() }, icon("spark", 16), "Make clips"),
      aiButton,
      el("button", { class: "btn primary", onclick: () => exportDialog() }, icon("download", 16), "Export")),
    left,
    el("section", { class: "stage" }, viewer,
      el("div", { class: "transport" },
        el("button", { class: "btn icon", title: "Back one second", "aria-label": "Back one second", onclick: () => seek(st.frame - fps()) }, icon("prev")),
        playBtn,
        el("button", { class: "btn icon", title: "Forward one second", "aria-label": "Forward one second", onclick: () => seek(st.frame + fps()) }, icon("next")),
        timecode, el("div", { class: "grow" }), selectBtn)),
    right, ai.panel,
    el("section", { class: "tl", "aria-label": "Timeline" },
      el("div", { class: "tl-resize", onpointerdown: resizeTl }),
      el("div", { class: "tl-bar" },
        el("button", { class: "btn sm", title: "Split at playhead (S)", onclick: () => splitSel() }, icon("split", 14), "Split"),
        el("button", { class: "btn sm danger", title: "Delete (⌫)", onclick: () => deleteSel() }, icon("trash", 14), "Delete"),
        el("div", { class: "legend" }, [["Video", "--video"], ["Shot", "--shot"], ["Code", "--code"], ["Voice", "--voice"], ["Music", "--music"], ["SFX", "--sfx"]].map(([t, c]) => el("span", {}, el("i", { style: { background: `var(${c})` } }), t))),
        el("div", { class: "grow" }),
        el("button", { class: "btn sm", "aria-label": "Zoom out", onclick: () => tl.zoom(tl.ppf / 1.4) }, "−"),
        el("button", { class: "btn sm", onclick: () => tl.fit() }, "Fit"),
        el("button", { class: "btn sm", "aria-label": "Zoom in", onclick: () => tl.zoom(tl.ppf * 1.4) }, "+")),
      tlScroll));
  $("#app").replaceChildren(root);
  if (aiOutcome) setAi(true);

  function resizeTl(e) {
    const y0 = e.clientY;
    const h0 = root.querySelector(".tl").offsetHeight;
    const mv = (ev) => root.style.setProperty("--tl-h", `${Math.min(innerHeight - 260, Math.max(140, h0 - (ev.clientY - y0)))}px`);
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); };
    addEventListener("pointermove", mv);
    addEventListener("pointerup", up);
  }

  const tl = new Timeline(tlScroll, {
    onSeek: (f) => seek(f),
    onSelect: (id) => select(id),
    onCommit: (id, ch) => quiet(edit("PATCH", `/clips/${id}`, ch)),
    loadPeaks: (url) => fetch(url).then((r) => r.json()).then((j) => j.peaks ?? j),
  });

  // -- data
  let previewKey = "";
  let hadContent = false;
  async function reload() {
    st.doc = await api("GET", `/projects/${pid}`);
    st.p = st.doc.project;
    titleEl.textContent = st.doc.title ?? pid;
    document.title = `${titleEl.textContent} · Edigator`;
    drawSteps();
    verLabel.textContent = `v${st.p.version}`;
    undoBtn.disabled = !st.doc.canUndo;
    redoBtn.disabled = !st.doc.canRedo;
    for (const j of st.doc.jobs) st.jobs.set(j.id, j);
    tl.setProject(st.p);
    if (st.sel && !findClip(st.sel)) st.sel = null;
    tl.select(st.sel);
    const end = tl.endFrame();
    if (end > 0 && !hadContent) { hadContent = true; requestAnimationFrame(() => tl.fit()); }
    timecode.textContent = `${fmt(st.frame, fps())} / ${fmt(end, fps())}`;
    blank.classList.toggle("hidden", end > 0);
    player.classList.toggle("hidden", end === 0);
    // reload the preview only when the build changed
    const key = `${st.p.version}`;
    if (end > 0 && key !== previewKey) {
      previewKey = key;
      player.setAttribute("src", `${st.doc.previewUrl}?v=${st.p.version}`);
      loadPreviewFonts();
    }
    renderLeft();
    renderRight();
  }
  const findClip = (id) => {
    for (const k of ["video", "animation", "audio"]) {
      const c = st.p.tracks[k].find((x) => x.id === id);
      if (c) return { track: k, clip: c };
    }
    return null;
  };

  // -- playback
  function seek(f) {
    const end = tl.endFrame();
    st.frame = Math.max(0, Math.min(Math.round(f), Math.max(0, end - 1)));
    tl.setFrame(st.frame);
    timecode.textContent = `${fmt(st.frame, fps())} / ${fmt(end, fps())}`;
    if (end > 0 && player.ready) player.seek(st.frame / fps());
  }
  function togglePlay() {
    if (!player.ready || tl.endFrame() === 0) return;
    if (player.paused) { if (st.frame >= tl.endFrame() - 1) player.seek(0); player.play(); } else player.pause();
  }
  let raf = 0;
  const tick = () => {
    const playing = player.ready && !player.paused;
    if (playing !== st.playing) { st.playing = playing; playBtn.replaceChildren(icon(playing ? "pause" : "play")); playBtn.setAttribute("aria-label", playing ? "Pause" : "Play"); }
    if (playing) {
      st.frame = Math.round(player.currentTime * fps());
      tl.setFrame(st.frame);
      timecode.textContent = `${fmt(st.frame, fps())} / ${fmt(tl.endFrame(), fps())}`;
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);

  // -- element inspector: click inside the preview
  function setSelecting(on) {
    st.selecting = on;
    selectBtn.setAttribute("aria-pressed", String(on));
    if (on) player.pause();
    pickLayer.classList.toggle("hidden", !on);
    if (!on) overlay.style.display = "none";
  }
  /** Exports embed the theme's fonts; the live preview has to fetch them. */
  function loadPreviewFonts() {
    const frame = player.iframeElement;
    if (!frame || frame.dataset.fonts) return;
    frame.dataset.fonts = "1";
    frame.addEventListener("load", () => {
      const doc = frame.contentDocument;
      if (!doc?.head) return;
      const families = cat.graphics.fonts.map((f) => `family=${f.replace(/ /g, "+")}${/^(Anton|Bebas Neue)$/.test(f) ? "" : ":wght@400;700"}`).join("&");
      doc.head.append(Object.assign(doc.createElement("link"), { rel: "stylesheet", href: `https://fonts.googleapis.com/css2?${families}&display=swap` }));
    });
  }
  /** While selecting, a transparent layer over the preview takes the click (the player's own layer would
   *  otherwise swallow it) and we find the smallest visible scene element under the point. */
  function pickAt(e) {
    const frame = player.iframeElement;
    const doc = frame?.contentDocument;
    if (!doc) return;
    const fr = frame.getBoundingClientRect();
    const k = fr.width / (frame.offsetWidth || fr.width);
    const x = (e.clientX - fr.left) / k, y = (e.clientY - fr.top) / k;
    let best = null;
    for (const n of doc.querySelectorAll("[data-composition-id] [id]")) {
      const r = n.getBoundingClientRect();
      if (x < r.left || x > r.right || y < r.top || y > r.bottom || !r.width || !r.height) continue;
      const cs = frame.contentWindow.getComputedStyle(n);
      if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) === 0) continue;
      if (n.matches("[data-composition-id]")) continue;
      if (!best || r.width * r.height < best.area) best = { n, r, area: r.width * r.height };
    }
    const target = best?.n;
    const shotId = target?.closest("[data-composition-id]")?.getAttribute("data-composition-id");
    const shot = st.p.tracks.animation.find((s) => s.id === shotId);
    if (!target || !shot) return toast("Nothing editable there: pick an element of a code scene.");
    if (shot.mode !== "hyperframes_html") { setSelecting(false); select(shot.id); return toast("This is a ready-made shot: change it with the fields on the right."); }
    const vr = viewer.getBoundingClientRect();
    Object.assign(overlay.style, { display: "block", left: `${fr.left - vr.left + best.r.left * k}px`, top: `${fr.top - vr.top + best.r.top * k}px`, width: `${best.r.width * k}px`, height: `${best.r.height * k}px` });
    elementInspector(shot, target, frame.contentWindow.getComputedStyle(target));
  }

  // -- selection and inspector
  function select(id) {
    st.sel = id;
    tl.select(id);
    overlay.style.display = "none";
    renderRight();
  }

  function renderRight() {
    const hit = st.sel && findClip(st.sel);
    if (!hit) {
      right.replaceChildren(el("div", { class: "insp" },
        el("h3", {}, "Project"),
        el("div", { class: "sub" }, `${st.p.config.width}×${st.p.config.height} · ${st.p.config.fps} fps · ${cat.blueprints[st.p.config.blueprint]?.title ?? ""}`),
        el("p", { class: "muted" }, "Select a clip on the timeline to edit it. Drag clips to move them, drag their edges to trim."),
        el("hr"),
        el("div", { class: "section-title" }, "Shortcuts"),
        el("div", { class: "stage-list", style: { fontSize: "12px" } },
          [["Space", "play / pause"], ["S", "split at playhead"], ["⌫", "delete clip"], ["⌘Z / ⇧⌘Z", "undo / redo"], ["← →", "one frame (⇧: one second)"], ["⌘ + scroll", "zoom timeline"]]
            .map(([k, t]) => el("div", { class: "row" }, el("kbd", {}, k), el("span", { class: "muted" }, t))))));
      return;
    }
    const { track, clip } = hit;
    const num = (key, label, attrs = {}) => {
      const i = el("input", { type: "number", value: clip[key], step: "1", ...attrs });
      i.addEventListener("change", () => i.value !== "" && quiet(edit("PATCH", `/clips/${clip.id}`, { [key]: Number(i.value) })));
      return field(label, i);
    };
    const kids = [
      el("h3", {}, clip.id),
      el("div", { class: "sub" }, track === "animation" ? (clip.mode === "cartridge" ? cat.cartridges.find((c) => c.id === clip.cartridgeId)?.title ?? clip.cartridgeId : "Code scene") : `${track} · ${clip.assetId}`),
      el("div", { class: "pair" }, num("startFrame", "Start (frame)", { min: 0 }), num("durationFrames", "Length (frames)", { min: 1 })),
      el("div", { class: "faint", style: { fontSize: "12px", marginTop: "-4px", marginBottom: "10px" } }, `${fmt(clip.startFrame, fps())} → ${fmt(clip.startFrame + clip.durationFrames, fps())}`),
    ];
    if (track !== "animation") kids.push(num("mediaStartFrame", "Trim: source start (frame)", { min: 0 }));
    if (track === "audio") {
      const vol = el("input", { type: "range", min: 0, max: 2, step: 0.05, value: clip.volume });
      const out = el("span", { class: "mono" }, `${Math.round(clip.volume * 100)}%`);
      vol.addEventListener("input", () => (out.textContent = `${Math.round(vol.value * 100)}%`));
      vol.addEventListener("change", () => quiet(edit("PATCH", `/clips/${clip.id}`, { volume: Number(vol.value) })));
      const role = el("select", { onchange: () => quiet(edit("PATCH", `/clips/${clip.id}`, { role: role.value })) },
        [["voice", "Voice"], ["music", "Music (ducks under voice)"], ["sfx", "Sound effect"]].map(([v, t]) => el("option", { value: v, selected: clip.role === v }, t)));
      kids.push(field("Volume", el("div", { class: "row" }, vol, out)), field("Role", role));
    }
    if (track === "video") {
      const a = el("input", { type: "checkbox", checked: clip.hasAudio, onchange: () => quiet(edit("PATCH", `/clips/${clip.id}`, { hasAudio: a.checked })) });
      kids.push(el("label", { class: "check" }, a, "Keep this clip's sound"));
      const z = el("select", { onchange: () => quiet(edit("PATCH", `/clips/${clip.id}`, { zoom: z.value ? { scale: 1.3, ...clip.zoom, move: z.value } : null })) },
        [["", "None"], ["hold", "Punched in"], ["slow", "Slow push in"]].map(([v, t]) => el("option", { value: v, selected: v === (clip.zoom?.move ?? "") }, t)));
      kids.push(field("Zoom", z));
      kids.push(el("hr"), el("div", { class: "section-title" }, "Rough cut"),
        el("p", { class: "muted", style: { fontSize: "12px", marginTop: 0 } }, "Removes silences (and um/uh when there is a transcript), closes the gaps and pulls later clips in."),
        el("button", { class: "btn", onclick: () => roughCutDialog(clip) }, icon("split", 16), "Cut silences…"));
    }
    if (track !== "animation" && transcribed(clip)) {
      kids.push(el("hr"), el("div", { class: "section-title" }, "Edit by text"),
        el("p", { class: "muted", style: { fontSize: "12px", marginTop: 0 } }, "Delete words in the transcript and the video is cut to match."),
        el("button", { class: "btn", onclick: () => { tab = "text"; renderLeft(); } }, "Open transcript"));
    }
    if (track === "animation") {
      kids.push(el("hr"));
      if (clip.mode === "cartridge") {
        const c = cat.cartridges.find((x) => x.id === clip.cartridgeId);
        const form = schemaForm(c.props, clip.props ?? {});
        kids.push(el("div", { class: "section-title" }, "Settings"), form.node,
          el("button", { class: "btn primary", onclick: () => { try { quiet(edit("PATCH", `/clips/${clip.id}`, { props: form.read() }, "Shot updated")); } catch (e) { toast(e.message, "err"); } } }, "Apply"));
      } else {
        const src = el("textarea", { rows: 12, spellcheck: false }, clip.htmlSource ?? "");
        kids.push(el("div", { class: "section-title" }, "Scene code"), src,
          el("div", { class: "row", style: { marginTop: "8px" } },
            el("button", { class: "btn primary", onclick: () => saveCode(clip, src.value) }, "Save & check"),
            el("span", { class: "faint", style: { fontSize: "12px" } }, "or use Select element")));
      }
      kids.push(el("hr"), el("div", { class: "section-title" }, "Sound hooks"), sfxEditor(clip));
      const stills = el("div", { class: "stills" });
      kids.push(el("hr"), el("div", { class: "section-title" }, "Check the look"),
        el("button", { class: "btn", onclick: async (e) => {
          e.target.disabled = true; e.target.textContent = "Rendering stills…";
          try { const s = await api("POST", `/projects/${pid}/shots/${clip.id}/stills`); stills.replaceChildren(el("img", { src: s.sheetUrl, alt: `Four stills from ${clip.id}` })); }
          catch (err) { toast(err.message, "err"); }
          finally { e.target.disabled = false; e.target.textContent = "Render stills"; }
        } }, "Render stills"), stills);
    }
    kids.push(el("hr"), el("div", { class: "row" },
      track !== "animation" ? el("button", { class: "btn", onclick: () => splitSel() }, icon("split", 16), "Split at playhead") : null,
      el("button", { class: "btn danger", onclick: () => deleteSel() }, "Delete")));
    right.replaceChildren(el("div", { class: "insp" }, kids));
  }

  function sfxEditor(clip) {
    const tags = [...new Set([...Object.keys(cat.builtinSfx), ...(cat.soundPalettes[st.p.config.soundPaletteId]?.tags ?? [])])];
    const hooks = (clip.sfxHooks ?? []).map((h) => ({ ...h }));
    const box = el("div");
    const draw = () => box.replaceChildren(
      ...hooks.map((h, i) => el("div", { class: "arr-item" },
        el("div", { class: "pair" },
          field("When", el("select", { onchange: (e) => (h.event = e.target.value) }, ["onEnter", "onHighlight", "onExit"].map((v) => el("option", { value: v, selected: h.event === v }, v)))),
          field("Offset (frames)", el("input", { type: "number", value: h.offsetFrames, onchange: (e) => (h.offsetFrames = Number(e.target.value)) }))),
        el("div", { class: "row", style: { alignItems: "flex-end" } },
          el("div", { class: "grow" }, field("Sound", el("input", { type: "text", value: h.sfxTag, list: "sfx-tags", onchange: (e) => (h.sfxTag = e.target.value) }))),
          el("button", { class: "btn ghost icon", style: { marginBottom: "10px" }, "aria-label": "Remove sound", onclick: () => { hooks.splice(i, 1); draw(); } }, "✕")))),
      el("datalist", { id: "sfx-tags" }, tags.map((t) => el("option", { value: t }))),
      el("div", { class: "row" },
        el("button", { class: "btn sm", onclick: () => { hooks.push({ event: "onEnter", offsetFrames: 0, sfxTag: "whoosh" }); draw(); } }, "+ Sound"),
        el("button", { class: "btn sm primary", onclick: () => quiet(edit("PATCH", `/clips/${clip.id}`, { sfxHooks: hooks }, "Sounds saved")) }, "Save sounds")),
      el("small", { class: "faint" }, "Built-ins, palette tags, or el:<prompt> for ElevenLabs (needs the server's key)."));
    draw();
    return box;
  }

  function elementInspector(shot, target, cs) {
    const leaf = target.children.length === 0;
    const hex = (c) => { const m = c.match(/\d+(\.\d+)?/g); return m ? "#" + m.slice(0, 3).map((x) => Number(x).toString(16).padStart(2, "0")).join("") : "#000000"; };
    const text = leaf ? el("textarea", { rows: 3, style: { fontFamily: "var(--font)", fontSize: "13px" } }, target.textContent) : null;
    const color = el("input", { type: "color", value: hex(cs.color) });
    const bg = el("input", { type: "color", value: hex(cs.backgroundColor) });
    const useBg = el("input", { type: "checkbox", checked: !/rgba\(0, 0, 0, 0\)|transparent/.test(cs.backgroundColor) });
    const size = el("input", { type: "number", value: parseFloat(cs.fontSize), min: 4, max: 800 });
    const weight = el("select", {}, [300, 400, 500, 600, 700, 800, 900].map((w) => el("option", { value: w, selected: String(w) === cs.fontWeight }, w)));
    const opacity = el("input", { type: "range", min: 0, max: 1, step: 0.05, value: cs.opacity });
    const timed = target.classList.contains("clip");
    const start = timed ? el("input", { type: "number", step: "0.05", min: 0, value: target.getAttribute("data-start") }) : null;
    const dur = timed ? el("input", { type: "number", step: "0.05", min: 0.05, value: target.getAttribute("data-duration") }) : null;
    right.replaceChildren(el("div", { class: "insp" },
      el("h3", {}, `#${target.id}`),
      el("div", { class: "sub" }, `<${target.tagName.toLowerCase()}> in ${shot.id} · edits change the scene code, no AI needed`),
      text ? field("Text", text) : el("p", { class: "faint" }, "This element holds other elements; select one of them to edit its text."),
      el("div", { class: "pair" }, field("Text colour", color), field("Size (px)", size)),
      el("div", { class: "pair" }, field("Weight", weight), field("Opacity", opacity)),
      el("label", { class: "check" }, useBg, "Background", bg),
      timed ? el("div", { class: "pair" }, field("Appears at (s)", start), field("Lasts (s)", dur)) : null,
      el("div", { class: "row" },
        el("button", { class: "btn primary", onclick: async () => {
          const patch = { style: { color: color.value, "font-size": `${size.value}px`, "font-weight": weight.value, opacity: opacity.value, background: useBg.checked ? bg.value : null } };
          if (text && text.value !== target.textContent) patch.text = text.value;
          if (timed) { patch.start = Number(start.value); patch.duration = Number(dur.value); }
          await quiet(edit("PATCH", `/shots/${shot.id}/elements/${encodeURIComponent(target.id)}`, { patch }, "Element updated"));
          overlay.style.display = "none";
        } }, "Apply"),
        el("button", { class: "btn", onclick: () => select(shot.id) }, "Back to shot"))));
  }

  async function saveCode(clip, html) {
    const r = await edit("POST", "/shots/code", { shotId: clip.id, startFrame: clip.startFrame, durationFrames: clip.durationFrames, htmlSource: html }).catch(() => null);
    if (!r) return;
    if (r.checkOk) toast("Scene saved and passes the check", "ok");
    else modal("The scene saved, but the check found problems", el("pre", { class: "code" }, r.findings.map((f) => `${f.severity ?? ""} ${f.code ?? ""} ${f.message ?? JSON.stringify(f)}`).join("\n")));
  }

  // -- left panel: media / shots / style
  let tab = "media";
  /** Where this video is in the flow: type → style → script → build → export. Each step opens the place to do it. */
  const pendingRestyle = () => st.p.config.artStyleId ? st.p.tracks.animation.filter((s) => s.styleId !== st.p.config.artStyleId).sort((a, b) => a.startFrame - b.startFrame) : [];
  const styleTitle = (id) => cat.artStyles.find((s) => s.id === id)?.title ?? id;
  const restylePrompt = () => `Rebuild every shot of project "${pid}" in the ${styleTitle(st.p.config.artStyleId)} art style. This is a rebuild, not a recolour: for each shot that get_project_context lists under restyle.pending, call get_art_style and write a new scene from scratch with that style's drawing, characters, camera and motion (use its prompts and recipe), keeping what the shot says and its timing. Replace it with create_code_scene using the same shotId, check it with render_shot_stills, then do the next one.`;

  /** After an art style change: colours change at once; the drawings and animation need a rebuild by an AI agent. */
  function restyleDialog() {
    const n = pendingRestyle().length, name = styleTitle(st.p.config.artStyleId);
    const copyBtn = el("button", { class: "btn primary", onclick: async () => { await navigator.clipboard.writeText(restylePrompt()); copyBtn.textContent = "Copied: paste it to Claude"; } }, "Copy request for Claude");
    modal(`Rebuild the video as ${name}?`, el("div", { class: "restyle" },
      el("p", {}, `The colours and fonts are already ${name}. The ${n} shot${n === 1 ? "" : "s"} below were drawn in another style, so their pictures, characters and motion still look like the old one.`),
      el("p", {}, "Rebuilding redraws each shot from scratch in the new style, using the style's recipe and the prompts behind its sample film. The words and timing stay the same. Each shot is rebuilt and checked one at a time, and the list below updates as they finish."),
      el("p", { class: "faint" }, "Rebuilding writes new scene code, so it's done by Claude (or another agent) connected to Edigator. Copy the request and paste it to Claude. The built-in AI Editor can't write scene code."),
      el("ul", { class: "restyle-list" }, pendingRestyle().map((s) => el("li", {}, el("b", {}, s.id), el("span", { class: "faint" }, s.styleId ? ` · was ${styleTitle(s.styleId)}` : " · built before styles")))),
    ), [
      el("button", { class: "btn", onclick: () => $("#modal").close() }, "Not now"),
      copyBtn,
    ]);
  }

  function drawSteps() {
    const c = st.p.config, fmtNow = c.height > c.width ? "vertical" : "wide";
    const openLook = () => { tab = "look"; renderLeft(); };
    const steps = [
      ["Type", !!c.videoType, openLook, "Choose what kind of video this is"],
      ["Style", !!c.artStyleId, () => browseArtStyles(fmtNow, c.artStyleId), "Choose the art style"],
      ...(c.videoType === "youtube" && !c.brief?.script ? [] : [["Script", !!c.brief?.script, openLook, "Write or approve the script"]]),
      ["Build", (st.p.tracks.video.length + st.p.tracks.animation.length) > 0, () => setAi(true), "Build the shots (AI Editor or your agent)"],
      ...(c.artStyleId && st.p.tracks.animation.length ? [[pendingRestyle().length ? `Rebuild ${pendingRestyle().length} shots` : "In style", !pendingRestyle().length, restyleDialog, "Redraw every shot in the chosen art style"]] : []),
      ["Export", false, () => exportDialog(), "Render the MP4"],
    ];
    const next = steps.findIndex(([, done]) => !done);
    stepsBar.replaceChildren(...steps.map(([label, done, go, hint], i) => el("button", { type: "button", title: hint,
      class: `ps${done ? " done" : ""}${i === next ? " next" : ""}`, onclick: go }, el("b", {}, done ? "✓" : String(i + 1)), label)));
  }

  function renderLeft() {
    const tabs = el("div", { class: "tabs", role: "tablist" }, [["media", "Media"], ["text", "Transcript"], ["shots", "Shots"], ["look", "Style"], ["style", "Sound"], ["yt", "YouTube"]].map(([k, t]) =>
      el("button", { role: "tab", "aria-selected": String(tab === k), onclick: () => { tab = k; renderLeft(); } }, t)));
    const pane = el("div", { class: "pane", role: "tabpanel" });
    const parts = tab === "media" ? mediaPane() : tab === "text" ? transcriptPane() : tab === "shots" ? shotsPane() : tab === "look" ? artStylePane() : tab === "yt" ? youtubePane() : stylePane();
    pane.append(...parts.flat(Infinity).filter(Boolean));
    left.replaceChildren(tabs, pane);
  }

  // -- transcript: edit a clip by its words (cut, restore, clean up)
  const transcribed = (c) => c && st.p.assets[c.assetId]?.transcript?.length;
  /** The clip whose words show: the selected one, else the last one shown (found by where it starts, as cuts rename pieces), else the first. */
  function txClipId() {
    const hit = st.sel && findClip(st.sel);
    if (hit && hit.track !== "animation" && transcribed(hit.clip)) return hit.clip.id;
    const media = [...st.p.tracks.video, ...st.p.tracks.audio];
    const last = st.tx && (media.find((c) => c.id === st.tx.clipId) ?? media.find((c) => c.assetId === st.tx.assetId && c.startFrame === st.tx.startFrame));
    return (last ?? media.find(transcribed))?.id ?? null;
  }
  function transcriptPane() {
    const id = txClipId();
    if (!id) return [el("p", { class: "muted" }, "Select a video or voice clip that has words. Uploads are transcribed on this computer when a speech model is installed; otherwise import a transcript from the Media tab.")];
    const box = el("div", { class: "tx" }, el("p", { class: "faint" }, "Loading words…"));
    const scroll = left.scrollTop;
    api("GET", `/projects/${pid}/clips/${id}/transcript`).then((t) => { drawTranscript(box, t); left.scrollTop = scroll; })
      .catch((e) => box.replaceChildren(el("p", { class: "muted" }, e.message)));
    return [box];
  }
  let txCleanup = null;
  function drawTranscript(box, t) {
    st.tx = { clipId: t.clipId, assetId: t.assetId, startFrame: findClip(t.clipId)?.clip.startFrame };
    const W = t.words;
    let sel = null, anchor = -1, dragging = false;
    // 10k+ words: plain spans and listeners on the box only, no handler per word
    const words = el("div", { class: "tx-words", tabindex: 0, "aria-label": "Transcript. Click a word to jump to it, drag or shift-click to select words, Delete to cut them." });
    const frag = document.createDocumentFragment();
    W.forEach((w, k) => {
      const s = document.createElement("span");
      s.textContent = w.text;
      s.dataset.k = k;
      s.className = `w${w.cut ? " cut" : ""}${w.filler ? " filler" : w.maybeFiller ? " maybe" : ""}`;
      frag.append(s, " ");
    });
    words.append(frag);
    const spans = words.querySelectorAll(".w");
    const selInfo = el("span", { class: "faint" });
    const paint = (next) => {
      if (sel) for (let k = sel[0]; k <= sel[1]; k++) spans[k].classList.remove("sel");
      sel = next;
      if (sel) for (let k = sel[0]; k <= sel[1]; k++) spans[k].classList.add("sel");
      const n = sel ? sel[1] - sel[0] + 1 : 0;
      selInfo.textContent = n ? `${n} word${n === 1 ? "" : "s"} selected` : "Drag across words to select";
      cutBtn.disabled = restoreBtn.disabled = !n;
    };
    const kOf = (e) => e.target.dataset?.k === undefined ? -1 : Number(e.target.dataset.k);
    words.addEventListener("pointerdown", (e) => {
      const k = kOf(e);
      if (k < 0) return;
      words.focus();
      if (e.shiftKey && anchor >= 0) return paint([Math.min(anchor, k), Math.max(anchor, k)]);
      anchor = k; dragging = true; paint([k, k]);
    });
    words.addEventListener("pointerover", (e) => { const k = kOf(e); if (dragging && k >= 0) paint([Math.min(anchor, k), Math.max(anchor, k)]); });
    const up = (e) => {
      if (!dragging) return;
      dragging = false;
      if (sel && sel[0] === sel[1] && kOf(e) === sel[0]) seek(W[sel[0]].frame); // a click, not a drag: jump there
    };
    txCleanup?.();
    addEventListener("pointerup", up);
    txCleanup = () => removeEventListener("pointerup", up);
    const range = () => [[W[sel[0]].i, W[sel[1]].i]];
    const after = (r, verb) => { st.tx.clipId = r.clipId; toast(`${verb} ${r.words} word${r.words === 1 ? "" : "s"}${r.removedSec ? ` (${Math.abs(r.removedSec)}s)` : ""}. ⌘Z to undo.`, "ok"); };
    const cut = () => sel && quiet(edit("POST", `/clips/${t.clipId}/cut-words`, { ranges: range() }).then((r) => after(r, "Cut")));
    const restore = () => sel && quiet(edit("POST", `/clips/${t.clipId}/restore-words`, { ranges: range() }).then((r) => after(r, "Restored")));
    words.addEventListener("keydown", (e) => {
      if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault(); e.stopPropagation(); // not the timeline's "delete clip"
        if (sel) (W.slice(sel[0], sel[1] + 1).every((w) => w.cut) ? restore : cut)();
      } else if (e.key === "Escape") { e.stopPropagation(); paint(null); }
    });
    const cutBtn = el("button", { class: "btn sm", title: "Cut the selected words (Delete)", onclick: cut }, "Cut");
    const restoreBtn = el("button", { class: "btn sm", title: "Bring the selected words back", onclick: restore }, "Restore");
    const cutCount = W.filter((w) => w.cut).length;
    box.replaceChildren(
      el("div", { class: "tx-bar" },
        el("div", { class: "row" },
          el("button", { class: "btn sm primary", onclick: () => cleanupDialog(t) }, icon("spark", 14), "Clean up speech…"),
          el("div", { class: "grow" }),
          cutCount ? el("button", { class: "btn sm ghost", title: "Bring back every cut word and pause of this clip",
            onclick: () => quiet(edit("POST", `/clips/${t.clipId}/restore-words`, {}).then((r) => after(r, "Restored"))) }, "Restore all") : null),
        el("div", { class: "row" }, cutBtn, restoreBtn, selInfo),
        el("div", { class: "faint tx-sum" }, `${W.length} words${cutCount ? ` · ${cutCount} cut` : ""} · ${fmt(Math.round(t.keptSec * t.fps), t.fps)} kept`,
          W.some((w) => w.filler || w.maybeFiller) ? el("span", {}, " · ", el("mark", { class: "filler" }, "fillers"), " highlighted") : null)),
      words);
    paint(null);
  }
  function cleanupDialog(t) {
    const fillers = el("input", { type: "checkbox", checked: true });
    const aggressive = el("input", { type: "checkbox" });
    const retakes = el("input", { type: "checkbox", checked: true });
    const pauses = el("input", { type: "checkbox", checked: true });
    const maxPause = el("input", { type: "number", min: 0.1, max: 5, step: 0.1, value: 0.5 });
    modal("Clean up speech", el("div", {},
      el("p", { class: "muted", style: { marginTop: 0 } }, "Cuts what nobody needs to hear. Cut words stay in the transcript, struck through, so you can bring any of them back."),
      el("label", { class: "check" }, fillers, "Filler words: um, uh, er, ah, hmm"),
      el("label", { class: "check" }, aggressive, "Also “you know”, “I mean” and “like” when they’re just filler"),
      el("label", { class: "check" }, retakes, "False starts: when you said it twice, keep the last take"),
      el("label", { class: "check" }, pauses, "Shorten long pauses"),
      field("Longest pause to keep (seconds)", maxPause)), [
      el("button", { class: "btn", onclick: () => $("#modal").close() }, "Cancel"),
      el("button", { class: "btn primary", onclick: async (e) => {
        e.target.disabled = true; e.target.textContent = "Cleaning up…";
        const r = await edit("POST", `/clips/${t.clipId}/cleanup`, { fillers: fillers.checked, aggressive: aggressive.checked, retakes: retakes.checked,
          ...(pauses.checked ? { maxPauseSec: Number(maxPause.value) } : {}) }).catch(() => null);
        $("#modal").close();
        if (!r) return;
        st.tx.clipId = r.clipId;
        const what = [r.fillers && `${r.fillers} filler${r.fillers === 1 ? "" : "s"}`, r.retakes && `${r.retakes} false start${r.retakes === 1 ? "" : "s"}`, r.pauses && `${r.pauses} long pause${r.pauses === 1 ? "" : "s"}`].filter(Boolean);
        toast(what.length ? `Cleaned up ${what.join(", ")}: ${r.removedSec}s shorter. ⌘Z to undo.` : "Nothing to clean up: it already sounds tight.", "ok");
      } }, "Clean up"),
    ]);
  }

  function mediaPane() {
    const fileInput = el("input", { type: "file", multiple: true, accept: "video/*,audio/*,image/*", class: "sr-only", onchange: () => uploadFiles([...fileInput.files]) });
    const drop = el("div", { class: "drop", tabindex: 0, role: "button", onclick: () => fileInput.click(), onkeydown: (e) => (e.key === "Enter" || e.key === " ") && fileInput.click(),
      ondragover: (e) => { e.preventDefault(); drop.classList.add("over"); }, ondragleave: () => drop.classList.remove("over"),
      ondrop: (e) => { e.preventDefault(); drop.classList.remove("over"); uploadFiles([...e.dataTransfer.files]); } },
    el("b", {}, "Drop files or click to upload"), el("div", { style: { fontSize: "12px", marginTop: "4px" } }, "Video, audio or images"), fileInput);
    const assets = Object.values(st.p.assets);
    return [drop, uploads,
      el("div", { class: "section-title" }, `Media (${assets.length})`),
      assets.length ? assets.map((a) => {
        const job = [...st.jobs.values()].find((j) => j.kind === "ingest" && j.assetId === a.id && j.state === "running");
        return el("div", { class: "asset" },
          el("div", { class: `kind ${a.kind}` }, a.kind.slice(0, 3).toUpperCase()),
          el("div", { class: "grow" },
            el("div", { class: "name", title: a.id }, a.id),
            el("div", { class: "meta" }, [a.durationSec ? `${a.durationSec.toFixed(1)}s` : null, a.width ? `${a.width}×${a.height}` : null, a.transcript ? `${a.transcript.length} words` : null, job ? `preparing: ${job.step}…` : null].filter(Boolean).join(" · "))),
          el("div", { class: "row", style: { gap: "4px" } },
            a.kind !== "audio" ? el("button", { class: "btn sm", title: "Add to the end of the video track", onclick: () => addMedia(a, "video") }, "+ Video") : null,
            a.kind === "audio" ? el("button", { class: "btn sm", title: "Add at playhead as voice", onclick: () => addMedia(a, "audio", "voice") }, "+ Voice") : null,
            a.kind === "audio" ? el("button", { class: "btn sm", title: "Add at playhead as music", onclick: () => addMedia(a, "audio", "music") }, "+ Music") : null,
            a.kind !== "image" ? el("button", { class: "btn sm ghost", title: "Import a transcript (JSON words with start/end seconds)", "aria-label": `Transcript for ${a.id}`, onclick: () => transcriptDialog(a) }, "Tx") : null));
      }) : el("p", { class: "faint" }, "Nothing yet.")];
  }
  const uploads = el("div");
  function uploadFiles(files) {
    for (const f of files) {
      const bar = el("i");
      const row = el("div", { style: { marginBottom: "10px" } }, el("div", { class: "row", style: { fontSize: "12px", marginBottom: "4px" } }, el("span", { class: "grow name" }, f.name), el("span", { class: "muted" }, "uploading")), el("div", { class: "progress" }, bar));
      uploads.append(row);
      const x = new XMLHttpRequest();
      x.open("POST", `/api/projects/${pid}/upload?name=${encodeURIComponent(f.name)}`);
      x.upload.onprogress = (e) => e.lengthComputable && (bar.style.width = `${(e.loaded / e.total) * 100}%`);
      x.onload = async () => {
        row.remove();
        let j = {};
        try { j = JSON.parse(x.responseText); } catch {}
        if (x.status >= 300) return toast(`${f.name}: ${j.error ?? x.status}`, "err");
        toast(`${f.name} added`, "ok");
        await reload();
        if (tl.endFrame() === 0 && j.kind !== "audio") addMedia(st.p.assets[j.assetId], "video");
      };
      x.onerror = () => { row.remove(); toast(`${f.name}: upload failed`, "err"); };
      x.send(f);
    }
  }
  function uniqueId(base) {
    const taken = new Set([...st.p.tracks.video, ...st.p.tracks.animation, ...st.p.tracks.audio].map((c) => c.id));
    const b = base.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^[^a-z]+/, "").slice(0, 40) || "clip";
    let n = 1;
    while (taken.has(`${b}-${n}`)) n++;
    return `${b}-${n}`;
  }
  function addMedia(a, track, role) {
    const start = track === "video" ? st.p.tracks.video.reduce((m, c) => Math.max(m, c.startFrame + c.durationFrames), 0) : st.frame;
    const body = { track, clipId: uniqueId(track === "video" ? "clip" : role), assetId: a.id, startFrame: start };
    if (a.kind === "image") body.durationFrames = 5 * fps();
    if (role) body.role = role;
    if (role === "music") body.volume = 0.5;
    return quiet(edit("POST", "/clips", body));
  }

  function shotsPane() {
    const cur = st.p.config.artStyleId, pending = pendingRestyle();
    return [
      st.p.tracks.animation.length ? [
        el("div", { class: "section-title" }, "Shots in this video"),
        pending.length ? el("button", { class: "btn primary", style: { width: "100%", marginBottom: "8px", whiteSpace: "normal", lineHeight: "1.3" }, onclick: restyleDialog }, `Rebuild ${pending.length} shot${pending.length === 1 ? "" : "s"} in ${styleTitle(cur)}`) : null,
        el("ul", { class: "restyle-list" }, [...st.p.tracks.animation].sort((a, b) => a.startFrame - b.startFrame).map((s) => el("li", {},
          el("b", {}, s.id), cur ? el("span", { class: s.styleId === cur ? "ok" : "warn" }, s.styleId === cur ? " · in style" : " · old style, needs rebuild") : null))),
      ] : null,
      el("div", { class: "section-title" }, "Ready-made shots"),
      el("p", { class: "faint", style: { fontSize: "12px", marginTop: 0 } }, "Added at the playhead. Change their settings on the right."),
      cat.cartridges.map((c) => el("div", { class: "cart", tabindex: 0, role: "button", onclick: () => cartridgeDialog(c), onkeydown: (e) => e.key === "Enter" && cartridgeDialog(c) },
        el("b", {}, c.title), el("p", {}, c.description))),
      el("div", { class: "section-title", style: { marginTop: "18px" } }, "Bespoke"),
      el("div", { class: "cart", tabindex: 0, role: "button", onclick: () => codeDialog(), onkeydown: (e) => e.key === "Enter" && codeDialog() },
        el("b", {}, "Code scene"), el("p", {}, "Any HTML + GSAP animation. Usually written by an agent; edit it by hand with Select element.")),
    ];
  }
  function cartridgeDialog(c) {
    const form = schemaForm(c.props, {});
    const secs = el("input", { type: "number", min: 0.5, max: 600, step: 0.5, value: 4 });
    modal(`Add: ${c.title}`, el("div", {}, el("p", { class: "muted", style: { marginTop: 0 } }, c.description), field("Length (seconds)", secs), form.node), [
      el("button", { class: "btn", onclick: () => $("#modal").close() }, "Cancel"),
      el("button", { class: "btn primary", onclick: async () => {
        let props;
        try { props = form.read(); } catch (e) { return toast(e.message, "err"); }
        const id = uniqueId(c.id);
        const r = await edit("POST", "/shots/cartridge", { shotId: id, cartridgeId: c.id, startFrame: st.frame, durationFrames: Math.max(1, Math.round(Number(secs.value) * fps())), props }).catch(() => null);
        if (r) { $("#modal").close(); select(id); }
      } }, "Add shot"),
    ]);
  }
  function codeDialog() {
    const id = uniqueId("scene");
    const { width: W, height: H } = st.p.config;
    const starter = `<template>
<style>
  #root { position: absolute; inset: 0; display: grid; place-items: center; }
  #${id}-title { font: 800 ${Math.round(H / 10)}px var(--font-body), sans-serif; color: var(--color-fg); margin: 0; }
</style>
<div id="root" data-composition-id="${id}" data-width="${W}" data-height="${H}">
  <h1 id="${id}-title" class="clip" data-start="0" data-duration="3">Hello</h1>
</div>
<script>
  const tl = gsap.timeline({ paused: true });
  tl.fromTo("#${id}-title", { opacity: 0, y: 40 }, { opacity: 1, y: 0, duration: 0.6, ease: "power3.out" }, 0);
  window.__timelines["${id}"] = tl;
</script>
</template>`;
    const src = el("textarea", { rows: 18, spellcheck: false }, starter);
    const secs = el("input", { type: "number", min: 0.5, step: 0.5, value: 3 });
    modal("New code scene", el("div", {}, field("Length (seconds)", secs), field("Scene file", src, "Times inside are seconds from the start of the shot.")), [
      el("button", { class: "btn", onclick: () => $("#modal").close() }, "Cancel"),
      el("button", { class: "btn primary", onclick: async () => {
        $("#modal").close();
        await saveCode({ id, startFrame: st.frame, durationFrames: Math.max(1, Math.round(Number(secs.value) * fps())) }, src.value);
        select(id);
      } }, "Add & check"),
    ]);
  }

  // The film's art style: shown on an artboard; changing it restyles every shot and tells agents which recipe to follow.
  function artStylePane() {
    const fmt = st.p.config.height > st.p.config.width ? "vertical" : "wide";
    const cur = cat.artStyles.find((s) => s.id === st.p.config.artStyleId);
    return [
      el("div", { class: "section-title" }, "Art style"),
      cur ? [el("div", { class: "ab-frame in-pane" }, artboard(cur, { format: fmt, size: "big" })), styleDetails(cur, cat.artGroups)]
        : el("p", { class: "muted", style: { marginTop: 0 } }, "No art style yet. Pick one so every shot (and any agent) builds in the same look."),
      el("button", { class: "btn primary", style: { width: "100%", marginTop: "12px" }, onclick: () => browseArtStyles(fmt, cur?.id) }, cur ? "Change art style…" : "Choose an art style…"),
      el("small", { class: "faint", style: { display: "block", marginTop: "8px" } }, "Agents read this style from the project and build every new shot in it."),
      graphicsSection(),
      briefSection(),
    ];
  }

  /** The look and animation of every YouTube graphic. The chat changes the same settings. */
  function graphicsSection() {
    const g = { look: "solid", motion: "rise", speed: 1, ...st.p.config.graphics };
    const pick = (key, names) => { const s = el("select", { onchange: () => quiet(edit("POST", "/graphics", { [key]: s.value }).then(renderLeft)) }, Object.entries(names).map(([v, t]) => el("option", { value: v, selected: v === g[key] }, t))); return s; };
    const speed = el("input", { type: "range", min: 0.5, max: 2, step: 0.1, value: g.speed, onchange: () => quiet(edit("POST", "/graphics", { speed: Number(speed.value) })) });
    return [
      el("div", { class: "section-title", style: { marginTop: "22px" } }, "Graphics & animation"),
      field("Cards", pick("look", { glass: "Frosted glass", documentary: "Documentary", solid: "Solid" })),
      field("Animation", pick("motion", { blur: "Blur in", rise: "Rise up", slide: "Slide in", pop: "Pop", wipe: "Wipe", cut: "No animation" })),
      field("Animation speed", speed),
      el("small", { class: "faint" }, "For every YouTube graphic in this video. You can also ask the AI Editor chat."),
    ];
  }

  /** The video type, topic and script the agent builds from. */
  function briefSection() {
    const vt = cat.videoTypes.find((t) => t.id === st.p.config.videoType);
    const b = st.p.config.brief ?? { topic: "", script: "" };
    const type = el("select", {}, el("option", { value: "" }, "Choose…"), cat.videoTypes.map((t) => el("option", { value: t.id, selected: t.id === vt?.id }, `${t.icon} ${t.title}`)));
    const topic = el("input", { type: "text", value: b.topic, placeholder: "What is it about?" });
    const script = el("textarea", { rows: 10, placeholder: "No script yet. Ask your agent to write one: it uses the humanizer and checks with you first." });
    script.value = b.script;
    return [
      el("div", { class: "section-title", style: { marginTop: "22px" } }, "Video & script"),
      field("Type of video", type, vt ? `Built with: ${vt.tools.join(", ")}` : undefined),
      field("Topic", topic),
      field("Script", script),
      el("button", { class: "btn", style: { width: "100%" }, onclick: () => edit("POST", "/brief",
        { ...(type.value ? { videoType: type.value } : {}), topic: topic.value.trim(), script: script.value.trim() }, "Saved") }, "Save video & script"),
    ];
  }

  function browseArtStyles(fmt, currentId) {
    let chosen = currentId ?? cat.artStyles.find((s) => s.formats.includes(fmt)).id;
    const board = el("div", { class: "ab-panel" });
    const draw = () => board.replaceChildren(...stylePanel(cat.artStyles.find((x) => x.id === chosen), fmt, cat.artGroups));
    const gallery = styleGallery({ styles: cat.artStyles, groups: cat.artGroups, format: fmt, selected: chosen, onPick: (s) => { chosen = s.id; draw(); } });
    draw();
    const d = $("#modal");
    d.classList.add("wide");
    d.addEventListener("close", () => d.classList.remove("wide"), { once: true });
    modal("Art styles", el("div", { class: "ab-layout" }, gallery.node, board), [
      el("button", { class: "btn", onclick: () => d.close() }, "Cancel"),
      el("button", { class: "btn primary", onclick: async () => {
        const s = cat.artStyles.find((x) => x.id === chosen);
        d.close();
        await quiet(edit("POST", "/style", { artStyle: chosen }, `Colours and fonts: ${s.title}`));
        if (pendingRestyle().length) restyleDialog();
      } }, "Apply to every shot"),
    ]);
  }

  function stylePane() {
    const active = st.p.stylePacks.find((s) => s.id === st.p.config.stylePackId)?.tokens ?? {};
    const tokenInputs = Object.entries(active).map(([k, v]) => {
      const isColor = /^#[0-9a-f]{6}$/i.test(v);
      const i = el("input", { type: isColor ? "color" : "text", value: v, onchange: () => quiet(edit("POST", "/style", { tokens: { [k]: i.value } })) });
      return field(k.replace(/^color-/, "").replace(/-/g, " "), i);
    });
    const cap = st.p.tracks.captions;
    const capOn = el("input", { type: "checkbox", checked: cap.enabled, onchange: () => quiet(edit("POST", "/captions", { enabled: capOn.checked })) });
    const capStyles = el("div", { class: "options cap-options", role: "group", "aria-label": "Caption style" }, Object.entries(cat.captionStyles).map(([id, s]) =>
      el("button", { class: "option", "aria-pressed": String(cap.style === id), title: s.note, onclick: () => quiet(edit("POST", "/captions", { style: id, enabled: true }, `Captions: ${s.title}`)) }, captionSample(s), el("b", {}, s.title))));
    const capEmoji = el("input", { type: "checkbox", checked: cap.emoji, onchange: () => quiet(edit("POST", "/captions", { emoji: capEmoji.checked })) });
    const capWords = el("input", { type: "number", min: 1, max: 8, value: cap.wordsPerLine, onchange: () => quiet(edit("POST", "/captions", { wordsPerLine: Number(capWords.value) })) });
    return [
      el("div", { class: "section-title" }, "Basic looks"),
      el("div", { class: "options", style: { gridTemplateColumns: "1fr 1fr" } }, Object.entries(cat.stylePacks).filter(([id]) => !cat.artStyles.some((s) => s.id === id)).map(([id, s]) =>
        el("button", { class: "option", onclick: () => quiet(edit("POST", "/style", { stylePack: id }, `Look: ${s.title}`)) },
          el("div", { class: "swatches" }, ["color-bg", "color-fg", "color-accent"].map((k) => el("i", { style: { background: s.tokens[k] } }))), el("b", {}, s.title)))),
      el("div", { class: "section-title", style: { marginTop: "16px" } }, "Fine-tune"), tokenInputs,
      el("div", { class: "section-title", style: { marginTop: "16px" } }, "Captions"),
      el("label", { class: "check" }, capOn, "Word-synced captions"),
      capStyles,
      el("div", { class: "pair" }, field("Words at a time", capWords), el("label", { class: "check", style: { alignSelf: "end" } }, capEmoji, "Emoji on key words")),
      cap.words.length ? null : el("small", { class: "faint" }, "Captions need a transcript: import one in Media (Tx)."),
      el("div", { class: "section-title", style: { marginTop: "16px" } }, "Sound palette"),
      el("select", { onchange: (e) => quiet(edit("POST", "/style", { soundPalette: e.target.value })) },
        Object.entries(cat.soundPalettes).map(([id, s]) => el("option", { value: id, selected: st.p.config.soundPaletteId === id }, s.title))),
      el("small", { class: "faint", style: { display: "block", marginTop: "6px" } }, "Music ducks under voice and the export is normalised to −14 LUFS."),
    ];
  }

  // -- YouTube: hook score, title + thumbnail lint, chapters, retention (youtube.ts; the MCP tools do the same)
  const yt = {}; // inputs and last results, kept while switching tabs
  function ytSection(key, title, hint, inputs, label, go, draw) {
    const box = el("div", { class: "yt-out" }, yt[key] ? draw(yt[key]) : null);
    const btn = el("button", { class: "btn", style: { width: "100%" }, onclick: async () => {
      btn.disabled = true;
      try { yt[key] = await go(); box.replaceChildren(draw(yt[key])); } catch (e) { box.replaceChildren(el("p", { class: "muted" }, e.message)); } finally { btn.disabled = false; }
    } }, label);
    return el("div", { class: "yt-sec" }, el("div", { class: "section-title" }, title), el("small", { class: "faint yt-hint" }, hint), inputs, btn, box);
  }
  const ytKeep = (k, input) => { input.addEventListener("input", () => { yt[k] = input.value; }); return input; };
  const fixList = (fixes) => el("ul", { class: "yt-fixes" }, fixes.map((f) => el("li", {}, f)));
  function youtubePane() {
    const hookText = ytKeep("hookText", el("textarea", { rows: 4, placeholder: "Your opening line, or the whole script" }));
    hookText.value = yt.hookText ?? st.p.config.brief?.script ?? "";
    const title = ytKeep("titleText", el("input", { type: "text", placeholder: "Title", value: yt.titleText ?? "" }));
    const thumb = ytKeep("thumbText", el("input", { type: "text", placeholder: "Words on the thumbnail (optional)", value: yt.thumbText ?? "" }));
    const csvFile = el("input", { type: "file", accept: ".csv,text/csv" });
    const csvText = ytKeep("csvText", el("textarea", { rows: 3, placeholder: "…or paste the CSV here" }));
    csvText.value = yt.csvText ?? "";
    const toFrame = (sec) => Math.round(sec * fps());
    return [
      ytSection("hook", "Hook score", "The first 15 seconds decide who stays. Scores the opening against 21 hook formulas.", field("Opening", hookText), "Score hook",
        () => api("POST", "/youtube/hook", { text: hookText.value }),
        (r) => el("div", {},
          el("div", { class: "yt-score" }, el("b", {}, String(r.verdict)), ` ${r.band} · ${r.formula ? r.formula.name : "no formula"}`),
          el("ul", { class: "yt-bars" }, Object.entries(r.properties).map(([k, v]) => el("li", {}, el("span", {}, k.toLowerCase()), el("i", {}, el("i", { style: { width: `${v}%` } })), el("b", {}, String(v))))),
          fixList(r.fixes), el("small", { class: "faint" }, r.note))),
      ytSection("title", "Title + thumbnail", "Checked as a pair: the thumbnail should say what the title doesn't.", [field("Title", title), field("Thumbnail text", thumb)], "Check title",
        () => api("POST", "/youtube/title", { title: title.value, thumb: thumb.value }),
        (r) => el("div", {}, el("div", { class: "yt-score" }, el("b", {}, String(r.score)), " / 100"),
          el("ul", { class: "yt-fixes" }, r.issues.map((i) => el("li", { class: "bad" }, i.message)), r.good.map((g) => el("li", { class: "good" }, g))))),
      ytSection("chapters", "Chapters", "“0:00 Title” lines for the description, from this video's chapters or what is said.", null, "Make chapters",
        () => api("GET", `/projects/${pid}/youtube/chapters`),
        (r) => el("div", {}, el("pre", { class: "yt-chapters" }, r.text),
          el("button", { type: "button", class: "btn sm", onclick: async (e) => { await navigator.clipboard.writeText(r.text); e.currentTarget.textContent = "Copied"; } }, "Copy chapters"),
          r.note ? el("small", { class: "faint", style: { display: "block", marginTop: "6px" } }, r.note) : null)),
      ytSection("retention", "Retention", "YouTube Studio → Analytics → Engagement → audience retention → download. Shows what was on screen where viewers left.",
        [csvFile, csvText], "Read retention",
        async () => api("POST", `/projects/${pid}/youtube/retention`, { csv: csvFile.files[0] ? await csvFile.files[0].text() : csvText.value }),
        (r) => el("div", {}, el("div", { class: "yt-score" }, el("b", {}, `-${r.hookLeak}%`), ` in the opening (${r.hookVerdict})`),
          el("ul", { class: "yt-cliffs" }, r.cliffs.filter((c) => c.atSec !== null).map((c) => el("li", {},
            el("button", { type: "button", class: "btn sm", title: "Go there", onclick: () => seek(toFrame(c.atSec)) }, fmt(toFrame(c.atSec), fps()).replace(/\.\d+$/, "")),
            el("b", {}, ` -${c.lost}% `), c.said ? el("span", { class: "faint" }, `“${c.said}”`) : null))),
          fixList(r.fixes.filter((f) => !f.startsWith("At "))))), // the cliffs are listed above
    ];
  }

  // -- auto edit
  let autoRun = null;
  const AUTO_STAGES = [["listen", "Listening to every word"], ["plan", "Finding mistakes and key moments"], ["apply", "Editing"], ["review", "Checking the edit"], ["export", "Making the MP4"], ["verify", "Checking the finished video"]];
  function autoDialog() {
    if (autoRun && ["queued", "running"].includes(autoRun.status)) return autoProgress();
    if (!Object.values(st.p.assets).some((a) => a.kind === "video")) return toast("Upload a video first");
    const o = autoForm({ look: "keep" });
    modal("Edit this video automatically", el("div", {}, o.form, el("p", { class: "muted small" }, "Everything it does is one step: press Undo to go back.")), [
      el("button", { class: "btn", onclick: () => $("#modal").close() }, "Cancel"),
      el("button", { class: "btn primary", onclick: async (e) => {
        e.currentTarget.disabled = true;
        try { autoRun = await api("POST", `/projects/${pid}/auto`, o.value()); autoProgress(); } catch (err) { $("#modal").close(); toast(err.message, "err"); }
      } }, icon("spark", 16), "Start")]);
  }
  // -- clips: a long video in, short vertical clips out
  async function clipsDialog() {
    if (!Object.values(st.p.assets).some((a) => a.kind === "video")) return toast("Upload a long video first");
    const made = (await api("GET", `/projects/${pid}/shorts`).catch(() => ({ shorts: [] }))).shorts;
    const count = el("select", {}, [3, 5, 8].map((n) => el("option", { value: n, selected: n === 5 }, `${n} clips`)));
    let style = "bold";
    const styles = el("div", { class: "options cap-options", role: "group", "aria-label": "Caption style" }, Object.entries(cat.captionStyles).filter(([id]) => !["karaoke", "minimal"].includes(id)).map(([id, s]) =>
      el("button", { class: "option", type: "button", title: s.note, "aria-pressed": String(id === style), onclick: (e) => { style = id; styles.querySelectorAll(".option").forEach((b) => b.setAttribute("aria-pressed", String(b === e.currentTarget))); } }, captionSample(s), el("b", {}, s.title))));
    const framing = el("select", {}, [["auto", "Follow the speaker"], ["center", "Keep the middle"], ["split", "Screen on top, face below"]].map(([v, t]) => el("option", { value: v }, t)));
    const hook = el("input", { type: "checkbox", checked: true });
    modal("Turn this video into short clips", el("div", {}, el("p", { style: { marginTop: 0 } }, "Finds the best moments, cuts each one to a vertical short with captions, and tidies the pauses."),
      el("div", { class: "pair" }, field("How many", count), field("Framing", framing)),
      el("div", { class: "section-title" }, "Caption style"), styles,
      el("label", { class: "check" }, hook, "Show the title as a card for the first 1.5 seconds"),
      el("p", { class: "muted small" }, "Works with English speech. A long video takes a few minutes to listen to.")), [
      el("button", { class: "btn", onclick: () => $("#modal").close() }, "Cancel"),
      made.length ? el("button", { class: "btn", onclick: () => shortsList(made) }, `See the ${made.length} clips made before`) : null,
      el("button", { class: "btn primary", onclick: async (e) => {
        e.currentTarget.disabled = true;
        modal("Finding the best moments…", el("p", {}, "Listening to every word. You can keep this tab open and come back."));
        try {
          const { shorts } = await api("POST", `/projects/${pid}/shorts`, { count: Number(count.value), captionStyle: style, framing: framing.value, hookCard: hook.checked });
          shortsList(shorts);
        } catch (err) { $("#modal").close(); toast(err.message, "err"); }
      } }, icon("spark", 16), "Find clips")]);
  }
  /** The clips with their score, why, and what to post them with; export them all from here. */
  function shortsList(shorts) {
    modal(`${shorts.length} clips`, el("div", {},
      el("p", { class: "muted small", style: { marginTop: 0 } }, "The score is a rule of thumb (a complete thought, a strong first 3 seconds, no dead air, good pace and length), not a prediction of views."),
      el("ol", { class: "shorts-list" }, shorts.map((s) => el("li", {},
        el("div", { class: "row" }, el("b", { class: "score", title: "Out of 100" }, String(s.score)), el("a", { href: `#/p/${s.projectId}`, onclick: () => $("#modal").close() }, s.title), el("span", { class: "muted small", style: { whiteSpace: "nowrap" } }, `${Math.round(s.endSec - s.startSec)} s`)),
        el("div", { class: "muted small" }, s.reason, s.framing ? ` Framing: ${s.framing}.` : ""),
        el("div", { class: "small faint" }, s.hashtags.join(" ")))))), [
      el("button", { class: "btn", onclick: () => $("#modal").close() }, "Close"),
      el("button", { class: "btn primary", onclick: async (e) => {
        e.currentTarget.disabled = true;
        try { shortsJob = await api("POST", `/projects/${pid}/shorts/export`, {}); shortsProgress(); } catch (err) { toast(err.message, "err"); e.currentTarget.disabled = false; }
      } }, icon("download", 16), "Export all")]);
  }
  let shortsJob = null;
  function shortsProgress() {
    const j = shortsJob, p = j.progress;
    const pct = j.state === "done" ? 100 : p?.total ? (p.done / p.total) * 100 : 2;
    modal(j.state === "done" ? "Your clips are ready" : j.state === "error" ? "Export stopped" : "Exporting clips…", el("div", {},
      el("div", { class: "progress", role: "progressbar", "aria-valuenow": Math.round(pct), "aria-valuemin": 0, "aria-valuemax": 100 }, el("i", { style: { width: `${pct}%` } })),
      j.state === "running" || j.state === "queued" ? el("p", { class: "muted small" }, p?.message ? `${Math.floor(p.done) + 1} of ${p.total}: ${p.message}` : "Starting…") : null,
      j.state === "error" ? el("p", { style: { color: "var(--danger)" } }, j.error) : null,
      j.state === "done" ? el("ol", {}, j.result.files.map((f) => el("li", {}, el("a", { href: f.url, download: "" }, f.title)))) : null,
      j.state === "done" ? el("p", { class: "muted small" }, `Saved in ${j.result.folder}, each with a .txt of its title, description and hashtags.`) : null),
    [el("button", { class: "btn", onclick: () => $("#modal").close() }, "Close")]);
  }
  function autoProgress() {
    const r = autoRun, latest = Object.fromEntries(r.steps.map((s) => [s.step, s]));
    const mmss = (s) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, "0")}`;
    const rows = AUTO_STAGES.filter(([k]) => r.options.export || !["export", "verify"].includes(k)).map(([k, t]) => {
      const s = latest[k] ?? {};
      return el("li", { class: s.status ?? "wait" }, el("i", { "aria-hidden": "true" }, s.status === "done" ? "✓" : s.status === "error" ? "!" : ""), el("span", { class: "grow" }, t), el("span", { class: "muted small" }, s.status === "done" ? s.summary : ""));
    });
    const rep = r.report, stat = (n, t) => n ? el("div", {}, el("b", {}, String(n)), el("span", {}, t)) : null;
    const done = r.status === "done";
    const mistakes = (rep.fillers ?? 0) + (rep.retakes ?? 0) + (rep.aiCuts ?? 0);
    modal(done ? "Your video is edited" : r.status === "error" ? "Auto edit stopped" : "Editing your video…", el("div", { class: "auto" },
      done ? [rep.url ? el("video", { class: "result", src: rep.url, controls: true }) : null,
        el("div", { class: "auto-stats" },
          el("div", { class: "wide" }, el("b", {}, `${mmss(rep.beforeSec)} → ${mmss(rep.afterSec)}`), el("span", {}, "length")),
          stat(rep.pauses, "pauses cut"), stat(mistakes, "mistakes cut"), stat(rep.captionWords, "words captioned"), stat(rep.graphics, "graphics"), stat(rep.zooms, "zooms")),
        rep.notes.map((n) => el("p", { class: "muted small" }, n))]
      : [el("ol", { class: "auto-steps", "aria-live": "polite" }, rows), r.status === "error" ? el("p", { style: { color: "var(--danger)" } }, r.error) : el("p", { class: "muted small" }, r.status === "queued" ? "Waiting for another video to finish." : "You can close this. It keeps working.")]),
    done ? [el("button", { class: "btn", onclick: () => $("#modal").close() }, "Keep editing"), rep.url ? el("a", { class: "btn primary", href: rep.url, download: "" }, icon("download", 16), "Download MP4") : el("button", { class: "btn primary", onclick: () => exportDialog() }, "Export")]
      : [el("button", { class: "btn", onclick: () => $("#modal").close() }, "Close")]);
  }

  // -- dialogs
  function roughCutDialog(clip) {
    const min = el("input", { type: "number", min: 0.1, max: 5, step: 0.05, value: 0.4 });
    const pad = el("input", { type: "number", min: 0, max: 0.5, step: 0.02, value: 0.08 });
    const fill = el("input", { type: "checkbox", checked: true });
    modal(`Cut silences from ${clip.id}`, el("div", {},
      el("div", { class: "pair" }, field("Shortest pause to cut (s)", min), field("Breathing room (s)", pad)),
      el("label", { class: "check" }, fill, "Also cut um, uh and other fillers (needs a transcript)")), [
      el("button", { class: "btn", onclick: () => $("#modal").close() }, "Cancel"),
      el("button", { class: "btn primary", onclick: async (e) => {
        e.target.disabled = true; e.target.textContent = "Cutting…";
        const r = await edit("POST", `/clips/${clip.id}/rough-cut`, { minSilenceSec: Number(min.value), padSec: Number(pad.value), removeFillers: fill.checked }).catch(() => null);
        $("#modal").close();
        if (r) { toast(`Removed ${r.removedSec}s in ${r.pieces} pieces${r.fillersRemoved ? `, ${r.fillersRemoved} fillers` : ""}. Undo with ⌘Z.`, "ok"); select(null); }
      } }, "Cut"),
    ]);
  }
  function transcriptDialog(a) {
    const box = el("textarea", { rows: 10, spellcheck: false, placeholder: '[{"text":"Hello","start":0.1,"end":0.5}, …]' });
    const file = el("input", { type: "file", accept: ".json,application/json", onchange: async () => (box.value = await file.files[0].text()) });
    modal(`Transcript for ${a.id}`, el("div", {},
      el("p", { class: "muted", style: { marginTop: 0 } }, "Word timings in seconds of the source file. Whisper-style JSON (segments → words) also works."),
      field("JSON file", file), field("…or paste", box)), [
      el("button", { class: "btn", onclick: () => $("#modal").close() }, "Cancel"),
      el("button", { class: "btn primary", onclick: async () => {
        let words;
        try { words = JSON.parse(box.value); } catch { return toast("That is not valid JSON", "err"); }
        const r = await edit("POST", `/transcript/${a.id}`, { words }, "Transcript imported").catch(() => null);
        if (r) $("#modal").close();
      } }, "Import"),
    ]);
  }
  async function runCheck() {
    toast("Checking…");
    try {
      const c = await api("POST", `/projects/${pid}/check`);
      if (c.ok) toast("Everything passes the HyperFrames check", "ok");
      else modal("Check found problems", el("pre", { class: "code" }, c.findings.map((f) => `${f.severity ?? ""} ${f.code ?? ""} ${f.message ?? JSON.stringify(f)}`).join("\n")));
    } catch (e) { toast(e.message, "err"); }
  }
  function mcpHelp() {
    if (session.accounts) return modal("Let an AI agent edit this video", el("div", {},
      el("p", { style: { marginTop: 0 } }, "Create a personal API key in Settings and add Edigator to Claude Code, Codex or any MCP client. Your agent can open only your projects; changes appear here live and can be undone."),
      el("p", { class: "muted" }, "Then ask: ", el("i", {}, `“Open project ${pid}, cut the silences, add a title card and export.”`))), [
      el("button", { class: "btn", onclick: () => $("#modal").close() }, "Close"), el("a", { class: "btn primary", href: "#/settings" }, icon("key", 16), "Create a key")]);
    const cfg = JSON.stringify({ mcpServers: { edigator: { type: "http", url: `${location.origin}/mcp` } } }, null, 2);
    modal("Let an AI agent edit this video", el("div", {},
      el("p", { style: { marginTop: 0 } }, "Any MCP client (Claude Code, Claude Desktop, Cursor…) can edit this project. Changes appear here live, and you can undo them."),
      el("div", { class: "section-title" }, "Claude Code"),
      el("pre", { class: "code" }, `claude mcp add --transport http edigator ${location.origin}/mcp`),
      el("div", { class: "section-title", style: { marginTop: "14px" } }, "Other clients (JSON)"),
      el("pre", { class: "code" }, cfg),
      el("p", { class: "muted" }, "Then ask: ", el("i", {}, `“Open project ${pid}, cut the silences, add a title card and a lower third, and export.”`))));
  }

  // -- export
  let exportJob = null;
  function exportDialog() {
    if (tl.endFrame() === 0) return toast("Add something to the timeline first", "err");
    const name = el("input", { type: "text", value: `${slug(st.doc.title ?? pid)}-v${st.p.version}` });
    const note = el("div");
    if (session.accounts) api("GET", "/me").then(({ usage: u }) => note.replaceChildren(el("div", { class: "plan-note" },
      el("span", {}, `${u.plan.title} plan: ${Math.min(st.p.config.height, st.p.config.width, u.plan.maxHeight)}p${u.plan.watermark ? " with a watermark" : ""} · ${Math.max(0, u.exportsLimit - u.exportsUsed)} of ${u.exportsLimit} exports left this month`),
      u.plan.id === "free" ? el("a", { href: "/pricing" }, "Upgrade") : null))).catch(() => {});
    const body = el("div", {}, note, field("File name", name, "Unchanged parts come from the cache, so re-exports are fast."));
    modal("Export MP4", body, [
      el("button", { class: "btn", onclick: () => $("#modal").close() }, "Cancel"),
      el("button", { class: "btn primary", onclick: async () => {
        try { exportJob = await api("POST", `/projects/${pid}/export`, { name: name.value }); st.jobs.set(exportJob.id, exportJob); exportProgress(); }
        catch (e) {
          if (e.status !== 402) return toast(e.message, "err");
          modal("You're out of exports this month", el("p", { style: { margin: 0 } }, e.message), [
            el("button", { class: "btn", onclick: () => $("#modal").close() }, "Not now"), el("a", { class: "btn primary", href: "/pricing" }, "See plans")]);
        }
      } }, "Start export"),
    ]);
  }
  function exportProgress() {
    const j = st.jobs.get(exportJob.id) ?? exportJob;
    const stages = [["build", "Prepare"], ["picture", "Picture"], ["sound", "Sound"], ["mux", "Finish"]];
    const at = stages.findIndex(([k]) => k === j.progress?.stage);
    const row = ([k, t], i) => {
      const done = j.state === "done" || i < at;
      const pct = done ? 100 : i === at ? (k === "picture" && j.progress?.total ? (j.progress.done / j.progress.total) * 100 : 40) : 0;
      return el("div", { class: "stage-item" }, el("span", {}, t), el("div", { class: "progress" }, el("i", { style: { width: `${pct}%` } })),
        el("span", { class: "muted mono" }, k === "picture" && j.progress?.total ? `${j.progress.done}/${j.progress.total}` : done ? "✓" : ""));
    };
    const body = el("div", {},
      el("div", { class: "stage-list" }, stages.map(row)),
      j.state === "error" ? el("p", { style: { color: "var(--danger)" } }, j.error) : null,
      j.state === "done" ? el("div", {},
        el("video", { class: "result", src: j.url, controls: true }),
        el("p", { class: "muted" }, `${j.result?.chunks} chunks: ${j.result?.rendered} rendered, ${j.result?.cached} from cache.`)) : null);
    modal(j.state === "done" ? "Export ready" : j.state === "error" ? "Export failed" : "Exporting…", body,
      j.state === "done" ? [el("a", { class: "btn primary", href: j.url, download: "" }, "Download MP4")] : []);
  }

  // -- clip actions
  function splitSel() {
    const hit = st.sel && findClip(st.sel);
    if (!hit) return toast("Select a clip first");
    if (hit.track === "animation") return toast("Shots can't be split; shorten one and add another");
    quiet(edit("POST", `/clips/${st.sel}/split`, { atFrame: st.frame }));
  }
  function deleteSel() {
    if (!st.sel) return toast("Select a clip first");
    const id = st.sel;
    select(null);
    quiet(edit("DELETE", `/clips/${id}`, undefined, `Deleted ${id} — ⌘Z to undo`));
  }

  // -- keyboard
  const onKey = (e) => {
    if (e.target.closest?.("input, textarea, select, [contenteditable], #ai-editor, #ai-editor-toggle") || $("#modal").open) return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.code === "Space") { e.preventDefault(); togglePlay(); }
    else if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); quiet(edit("POST", e.shiftKey ? "/redo" : "/undo")); }
    else if (e.key === "s" && !mod) splitSel();
    else if ((e.key === "Backspace" || e.key === "Delete") && st.sel) { e.preventDefault(); deleteSel(); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); seek(st.frame - (e.shiftKey ? fps() : 1)); }
    else if (e.key === "ArrowRight") { e.preventDefault(); seek(st.frame + (e.shiftKey ? fps() : 1)); }
    else if (e.key === "Escape") { setSelecting(false); select(null); }
    else if (e.key === "=" || e.key === "+") tl.zoom(tl.ppf * 1.4);
    else if (e.key === "-") tl.zoom(tl.ppf / 1.4);
  };
  addEventListener("keydown", onKey);

  // -- live updates from agents, ingest and exports
  const es = new EventSource(`/api/projects/${pid}/events`);
  const refresh = debounce(() => reload().catch(() => {}), 150);
  es.addEventListener("project", (e) => {
    const m = JSON.parse(e.data);
    if (m.version > (st.p?.version ?? -1)) { refresh(); if (m.by === "agent") toast("An agent changed the project"); }
  });
  es.addEventListener("job", (e) => {
    const j = JSON.parse(e.data);
    st.jobs.set(j.id, { ...st.jobs.get(j.id), ...j });
    if (j.kind === "auto") {
      const showing = $("#modal").open && $("#modal .auto");
      autoRun = j.run;
      if (showing) autoProgress();
      else if (j.state === "done") toast("Your video is edited. Press Auto edit to run it again, or Undo to go back.", "ok");
      else if (j.state === "error") toast(j.run.error, "err");
    }
    if (j.kind === "ingest" && tab === "media") renderLeft();
    if (exportJob && j.id === exportJob.id && $("#modal").open) exportProgress();
    if (shortsJob && j.id === shortsJob.id) {
      shortsJob = { ...shortsJob, ...j };
      if ($("#modal").open) shortsProgress(); else if (j.state === "done") toast("Your clips are exported", "ok");
    }
    if (j.kind === "export" && j.state === "done" && !$("#modal").open) toast("Export ready", "ok");
  });

  teardown = () => { txCleanup?.(); ai.dispose(); es.close(); cancelAnimationFrame(raf); removeEventListener("keydown", onKey); };

  try { await reload(); }
  catch (e) { teardown(); shell("", el("div", { class: "empty-state" }, el("h1", {}, "Project not found"), el("p", { class: "muted" }, "It may have been deleted, or it belongs to another account."), el("a", { class: "btn primary", href: "#/" }, "Back to projects"))); return; }
  tl.fit();
  seek(0);
  const last = (await api("GET", `/projects/${pid}/auto`).catch(() => ({}))).run;
  if (last && ["queued", "running"].includes(last.status)) { autoRun ??= last; autoProgress(); }
}
