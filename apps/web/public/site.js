// Website behaviour: nav, reveal on scroll, example filters (landing), billing toggle and waitlist (pricing). No dependencies.
const $$ = (s) => [...document.querySelectorAll(s)];

// Light / dark: the head script already applied the saved choice or the system setting
const root = document.documentElement;
for (const b of $$(".theme")) b.addEventListener("click", () => {
  const next = root.dataset.theme === "dark" ? "light" : "dark";
  root.dataset.theme = next;
  try { localStorage.setItem("edg-theme", next); } catch {}
});
// follow the system setting live, until the visitor picks one
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (e) => {
  let saved = null; try { saved = localStorage.getItem("edg-theme"); } catch {}
  if (!saved) root.dataset.theme = e.matches ? "dark" : "light";
});

// Nav gets a hairline once the page scrolls
const nav = document.querySelector(".nav");
if (nav) { const set = () => nav.classList.toggle("scrolled", scrollY > 4); set(); addEventListener("scroll", set, { passive: true }); }

// Fade sections in as they arrive (the hidden state only applies while html has .js)
const io = "IntersectionObserver" in window && new IntersectionObserver((es) => {
  for (const e of es) if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
}, { rootMargin: "0px 0px -8% 0px" });
for (const n of $$(".rv")) io ? io.observe(n) : n.classList.add("in");

// Landing: filter the example tiles
for (const chip of $$("[data-filter]")) {
  chip.addEventListener("click", () => {
    for (const c of $$("[data-filter]")) c.setAttribute("aria-pressed", String(c === chip));
    const f = chip.dataset.filter;
    for (const t of $$(".gallery .tile")) t.hidden = f !== "all" && t.dataset.kind !== f;
  });
}

// Pricing: monthly / yearly
for (const b of $$("[data-period]")) {
  b.addEventListener("click", () => {
    for (const x of $$("[data-period]")) x.setAttribute("aria-pressed", String(x === b));
    for (const n of $$("[data-month]")) n.textContent = n.dataset[b.dataset.period];
  });
}

// Pricing: waitlist dialog
const dlg = document.getElementById("waitlist");
if (dlg) {
  const form = document.getElementById("wl-form"), email = document.getElementById("wl-email"), msg = document.getElementById("wl-msg"), go = document.getElementById("wl-go");
  const names = { pro: "Pro", team: "Team", enterprise: "Enterprise" };
  let plan = "pro";
  for (const b of $$("[data-waitlist]")) {
    b.addEventListener("click", () => {
      plan = b.dataset.waitlist;
      document.getElementById("wl-title").textContent = plan === "enterprise" ? "Talk to sales" : `Join the ${names[plan]} waitlist`;
      document.getElementById("wl-sub").textContent = plan === "enterprise" ? "Leave your email and we'll get in touch." : "We'll email you when this plan opens.";
      msg.textContent = ""; msg.className = "msg"; go.disabled = false; go.textContent = "Join";
      dlg.showModal(); email.focus();
    });
  }
  document.getElementById("wl-cancel").addEventListener("click", () => dlg.close());
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!email.checkValidity()) { msg.textContent = "Enter a valid email address."; msg.className = "msg err"; return email.focus(); }
    go.disabled = true; go.textContent = "Joining…";
    try {
      const r = await fetch("/api/waitlist", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: email.value, plan }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? "Something went wrong. Try again.");
      msg.textContent = "You're on the list. Thank you!"; msg.className = "msg";
      go.textContent = "Done";
      setTimeout(() => dlg.close(), 1400);
    } catch (err) {
      msg.textContent = err.message; msg.className = "msg err"; go.disabled = false; go.textContent = "Join";
    }
  });
}
