/* Shared by the three design previews: the site's own live data, token logos,
   price history and a few small helpers. The previews are drafts and go away
   once a design is picked. */
window.KIT = (function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s), esc = (s) => ND.esc(s), F = ND.fmt;
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x)), mix = (a, b, k) => a + (b - a) * k;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const STABLE = /^(USD|DJED|IUSD|EUR|SUSD)|USD[A-Z]?$/i;
  let COLORS = {}, priceFns = [], tradeFns = [], latest = 0;
  const D = { all: [], tokens: [], ada: null, trades: [], tvl: null };

  function sort() {
    D.all = ND.TOKENS.filter((t) => t.verified && t.price > 0);
    D.ada = D.all.find((t) => t.unit === "lovelace");
    D.tokens = D.all.filter((t) => t !== D.ada && !STABLE.test(t.ticker) && t.ch24 != null);
  }
  const logo = (t) => t.unit === "lovelace" ? "" : t.unit in COLORS ? `assets/logos/${t.unit}.webp` : ND.safeImg(t.image);
  const ADA = `<svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="50" fill="#0a3fd4"/><image href="assets/ecosystem/cardano.svg" x="18" y="20" width="64" height="60"/></svg>`;
  function icon(t) {
    if (t.unit === "lovelace") return `<span class="ic">${ADA}</span>`;
    const u = logo(t);
    return `<span class="ic" data-l="${esc((t.ticker || "?").replace(/^\$/, "")[0])}">${u ? `<img src="${esc(u)}" alt="" loading="lazy" onerror="this.remove()">` : ""}</span>`;
  }
  const color = (t) => t.unit === "lovelace" ? [10, 63, 212] : COLORS[t.unit] || null;
  const byPair = (x) => { const k = x.pair.split("/")[0]; return D.all.find((t) => t.ticker === k) || ND.TOKENS.find((t) => t.ticker === k); };

  const hist = new Map();
  async function series(t, range) {
    if (range === "7D" && (t.spark || []).length > 8) { const s = t.spark, end = ND.priceAt(t); return s.map((v, i) => ({ v, t: end - (s.length - 1 - i) * 7 * 864e5 / (s.length - 1) })); }
    const k = t.unit + range; if (hist.has(k)) return hist.get(k);
    let r = t.cg ? await LIVE.chart(t.cg, range) : null;
    if (!r && t.unit !== "lovelace") r = await LIVE.unitChart(t.unit, range);
    if (r && r.length > 2) { hist.set(k, r); return r; }
    return null;
  }
  /* price text whose digits roll when they change */
  function roll(el, text) {
    if (el.dataset.v === text) return; const old = el.dataset.v || ""; el.dataset.v = text; el.setAttribute("aria-label", text);
    el.innerHTML = [...text].map((c, i) => /\d/.test(c) ? `<i class="dg" aria-hidden="true"><b>${"0123456789".split("").map((d) => `<u>${d}</u>`).join("")}</b></i>` : `<i aria-hidden="true">${esc(c)}</i>`).join("");
    const digits = [...text].filter((c) => /\d/.test(c)), was = [...old].filter((c) => /\d/.test(c));
    // each digit keeps its own width, so a 1 leaves no gap
    el.querySelectorAll(".dg").forEach((d, i) => { const r = document.createRange(); r.selectNodeContents(d.querySelectorAll("u")[digits[i]]); d.style.width = r.getBoundingClientRect().width + "px"; });
    el.querySelectorAll(".dg b").forEach((b, i) => { b.style.transform = `translateY(${-10 * (was[i] || 0)}%)`; b.offsetHeight; b.style.transition = calm ? "none" : `transform ${0.9 + i * 0.07}s cubic-bezier(.2,.8,.2,1)`; b.style.transform = `translateY(${-10 * digits[i]}%)`; });
  }
  function spark(vals, w, h, pad = 3) {
    if (!vals || vals.length < 2) return ""; const a = Math.min(...vals), b = Math.max(...vals), n = Math.min(48, vals.length);
    return Array.from({ length: n }, (_, i) => { const v = vals[Math.round(i / (n - 1) * (vals.length - 1))]; return `${i ? "L" : "M"}${(pad + i / (n - 1) * (w - 2 * pad)).toFixed(1)} ${(pad + (1 - (v - a) / (b - a || 1)) * (h - 2 * pad)).toFixed(1)}`; }).join("");
  }
  const sprung = (fn) => { let on = true; const go = (t) => { if (!document.hidden && on) fn(t); requestAnimationFrame(go); }; requestAnimationFrame(go); return (v) => (on = v); };
  const watch = (el, set) => new IntersectionObserver((e) => set(e[0].isIntersecting)).observe(el);

  async function start(cb) {
    COLORS = await fetch("assets/logos/colors.json").then((r) => r.json()).catch(() => ({}));
    const [, tr, tv] = await Promise.all([ND.loadSaved(), LIVE.savedTrades(), LIVE.tvl()]);
    sort(); D.trades = ((tr && tr.rows) || []).filter((x) => x.usd >= 5); D.tvl = tv; latest = D.trades.length ? D.trades[0].at : 0;
    cb(D);
    const fresh = async () => { const before = new Map(D.all.map((t) => [t.unit, t.price])); await ND.ensureMarkets().catch(() => 0); await ND.refreshQuotes(ND.TOKENS.filter((t) => t.verified).slice(0, 90)).catch(() => 0); sort(); priceFns.forEach((f) => f(D, before)); };
    fresh(); setInterval(() => document.hidden || fresh(), 60e3);
    const pools = await LIVE.tradePools().catch(() => []); let k = 0;
    const look = async () => {
      if (document.hidden || !pools.length) return; const got = await LIVE.trades(pools[k++ % Math.min(5, pools.length)]).catch(() => null);
      const news = (got || []).filter((x) => x.usd >= 1 && !D.trades.some((y) => y.id === x.id)); if (!news.length) return;
      D.trades = [...news, ...D.trades].sort((a, b) => b.at - a.at).slice(0, 200); news.slice(0, 6).reverse().forEach((x, i) => setTimeout(() => tradeFns.forEach((f) => f(x)), i * 900));
    };
    look(); setInterval(look, 20e3);
  }
  const n = +(location.pathname.match(/(\d)\.html/) || [])[1];
  if (n && !/shot/.test(location.search)) addEventListener("DOMContentLoaded", () => {
    const b = document.createElement("nav"); b.className = "kit-bar"; b.setAttribute("aria-label", "Design previews");
    b.innerHTML = [1, 2, 3].map((i) => `<a href="preview/${i}.html" ${i === n ? 'aria-current="page"' : ""}>Design ${i}</a>`).join(""); document.body.prepend(b);
  });
  return { $, esc, F, clamp, mix, calm, D, start, icon, logo, color, byPair, series, roll, spark, sprung, watch, href: (t) => "./#token/" + encodeURIComponent(t.id), onPrices: (f) => priceFns.push(f), onTrade: (f) => tradeFns.push(f) };
})();
