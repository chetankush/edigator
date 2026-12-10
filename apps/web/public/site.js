// Website behaviour: theme, nav, reveal on scroll, and prices/links from site-config.js. No dependencies, no trackers.
import { SITE } from "/site-config.js";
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

// Prices and the support address come from one config file; checkout happens in the app (it needs your account)
for (const n of $$("[data-price]")) n.textContent = `$${SITE.priceMonthly}`;
const note = document.getElementById("checkout-note");
if (note && !SITE.checkoutMonthly) note.textContent = "Paid plans open soon. Start free now; your projects carry over when you upgrade.";
if (SITE.supportEmail) for (const a of $$("[data-support]")) a.href = `mailto:${SITE.supportEmail}`;
