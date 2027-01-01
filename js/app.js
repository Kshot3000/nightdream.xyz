/* NightDream — router and pages.
   Boot paints saved data at once, then swaps in live data. Feed and on-chain
   strings always pass through esc() / safeUrl() / safeImg() before innerHTML. */
(function () {
  "use strict";
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const fmt = ND.fmt, esc = ND.esc, safeUrl = ND.safeUrl, safeImg = ND.safeImg, numText = ND.numText;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  const chClass = (n) => (n > 0 ? "up" : n < 0 ? "down" : "flat");
  const tokenHref = (t) => "#token/" + encodeURIComponent(t.id);
  const ranges = { ovAdaRange: "7D", nightRange: "7D", tokenRange: "7D", tvlRange: "1Y" };
  let chartType = "line", currentToken = null, currentRoute = "";

  function stored(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; } catch (_) { return fallback; }
  }
  const savedWatch = stored("nd.watch", []);
  const watch = new Set(Array.isArray(savedWatch) ? savedWatch.filter((x) => typeof x === "string") : []);

  function toggleWatch(id) {
    if (watch.has(id)) watch.delete(id); else watch.add(id);
    try { localStorage.setItem("nd.watch", JSON.stringify([...watch])); } catch (_) {}
    $$("[data-star]").filter((b) => b.dataset.star === id).forEach((b) => {
      b.classList.toggle("on", watch.has(id));
      b.setAttribute("aria-pressed", String(watch.has(id)));
    });
    if (currentRoute === "watchlist") renderWatchlist();
    if (currentRoute === "overview") renderWatchPanel();
  }
  const star = (t) => `<button class="star-btn ${watch.has(t.id) ? "on" : ""}" data-star="${esc(t.id)}" type="button" aria-pressed="${watch.has(t.id)}" aria-label="Watch ${esc(t.ticker)}">★</button>`;

  function toast(msg) {
    const t = document.createElement("div");
    t.className = "toast"; t.textContent = msg;
    $("#toastHost").appendChild(t);
    setTimeout(() => t.remove(), 3200);
  }
  async function copy(text, done) {
    try { await navigator.clipboard.writeText(text); toast(done); } catch (_) { toast("Copy failed. Select the text instead."); }
  }

  /* ——— Small shared pieces ——— */
  const hue = (s) => [...String(s || "?")].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const letter = (ticker, cls) => `<span class="${esc(cls)} is-letter" style="--h:${hue(ticker)}">${esc(String(ticker || "?").replace(/^\$/, "").charAt(0).toUpperCase() || "?")}</span>`;
  /* Logos saved with the site load at once; the rest come from the feed. */
  let LOGOS = {};
  const logoSrc = (t) => (t.unit === "lovelace" ? "./assets/ecosystem/cardano.svg" : Object.hasOwn(LOGOS, t.unit || "") ? `./assets/logos/${t.unit}.webp` : safeImg(t.image));
  function icon(t, sm) {
    const cls = "token-avatar" + (sm ? " sm" : "");
    if (t.unit === "lovelace") return `<span class="${cls} ada"><img src="${logoSrc(t)}" alt=""></span>`;
    const src = logoSrc(t);
    /* No inline onerror: a broken image is swapped by the listener below, so no
       feed-supplied string ever lands inside JavaScript. */
    return src ? `<img class="${cls}" src="${esc(src)}" alt="" loading="lazy" decoding="async" data-fb-ticker="${esc(t.ticker)}">` : letter(t.ticker, cls);
  }
  document.addEventListener("error", (e) => {
    const img = e.target;
    if (img && img.tagName === "IMG" && img.dataset.fbTicker != null) img.outerHTML = letter(img.dataset.fbTicker, img.className);
  }, true);

  /* A card in the token's own logo colour, deepened until white text reads on it. */
  const light = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const SPARE = [[124, 58, 237], [0, 122, 110], [219, 39, 119], [11, 103, 205], [196, 62, 28]];
  function tint(t) {
    let c = t.unit === "lovelace" ? [11, 67, 224] : t.ticker === "NIGHT" && t.verified ? [43, 37, 104] : LOGOS[t.unit] || SPARE[hue(t.ticker) % SPARE.length];
    const bright = light(c) > 0.3;
    if (!bright) while (1.05 / (light(c) + 0.05) < 4.6) c = c.map((v) => v * 0.94);
    return { bg: `rgb(${c.map(Math.round).join(",")})`, ink: bright ? "#14121f" : "#fff" };
  }
  const tintStyle = (t) => { const c = tint(t); return `--t:${c.bg};--ti:${c.ink}`; };

  const DEX_LOGOS = { Minswap: "minswap.png", SundaeSwap: "sundaeswap.png", WingRiders: "wingriders.png", VyFi: "vyfi.png" };
  const dexCell = (name) => `<span class="dex-cell">${DEX_LOGOS[name] ? `<img src="./assets/ecosystem/${DEX_LOGOS[name]}" alt="" loading="lazy">` : ""}<span>${esc(name || "—")}</span></span>`;
  const bar = (share, cls, color) => `<div class="bar"><i class="${cls || ""}" style="--w:${Math.max(0, Math.min(100, share)).toFixed(1)}%${color ? ";--c:" + color : ""}"></i></div>`;
  const fig = (label, value, sub, ch) => `<div class="fig"><div class="l">${label}</div><div class="v">${value}</div><div class="s ${ch == null ? "muted" : chClass(ch)}">${sub || ""}</div></div>`;
  const pctCell = (v) => `<td class="num ${chClass(v)}">${fmt.pct(v)}</td>`;
  const skel = (n, h) => `<span class="skel" style="height:${h || 18}px"></span>`.repeat(n);
  const skelFigs = (n) => `<div class="fig">${skel(1, 13)}${skel(1, 28)}</div>`.repeat(n);
  const skelRow = (cols, n) => `<tr><td colspan="${cols}">${skel(n || 8, 24)}</td></tr>`;
  const out = (href, text) => `<a href="${esc(safeUrl(href))}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;
  const emptyBox = (title, text, retry) => `<div class="empty"><strong>${esc(title)}</strong>${esc(text || "")}${retry ? `<br><button class="btn btn-sm" type="button" data-retry="${retry}">Try again</button>` : ""}</div>`;
  const RETRY = {};
  document.addEventListener("click", (e) => {
    const r = e.target.closest("[data-retry]"), s = e.target.closest("[data-star]");
    if (s) { e.preventDefault(); toggleWatch(s.dataset.star); return; }
    if (r && RETRY[r.dataset.retry]) { r.disabled = true; r.textContent = "Trying…"; RETRY[r.dataset.retry](); }
  });

  /* Age label: only ever says "live" for data that is minutes old. */
  function fresh(at, saved) {
    if (!at) return `<span class="pulse old"></span>Connecting`;
    const live = !saved && Date.now() - at < 5 * 60e3; // a saved file never counts as live, however new
    return `<span class="pulse${live ? "" : " old"}"></span>${live ? "Live, updated" : "Saved"} ${fmt.timeAgo(at)}`;
  }
  function paintFresh() {
    const standIn = ND.coingeckoStale() && ND._standInAt > ND._marketsAt;
    const html = fresh(standIn ? ND._standInAt : ND._marketsAt, !standIn && LIVE.feed() === "snapshot");
    ["#dataFresh", "#marketsFresh"].forEach((s) => { const el = $(s); if (el) el.innerHTML = html; });
    const b = standIn || LIVE.feed() === "dexscreener" ? `<span class="tag">Prices from DexScreener while CoinGecko is unavailable</span>` : "";
    ["#feedBadgeSlot", "#ovFeedBadge"].forEach((s) => { const el = $(s); if (el) el.innerHTML = b; });
    if (Trades.at || Trades.savedAt) $("#actFresh").innerHTML = fresh(Trades.at || Trades.savedAt, !Trades.at);
  }

  /* Numbers roll to a new value instead of jumping. */
  const rolling = new WeakMap();
  function roll(el, to, format) {
    if (!el || !Number.isFinite(to)) return;
    const from = rolling.get(el);
    rolling.set(el, to);
    if (from == null || from === to || calm.matches || document.hidden) { el.textContent = format(to); return; }
    const t0 = performance.now();
    (function step(now) {
      if (rolling.get(el) !== to) return;
      const k = Math.min(1, (now - t0) / 700), e = 1 - Math.pow(1 - k, 3);
      el.textContent = format(from + (to - from) * e);
      if (k < 1) requestAnimationFrame(step);
    })(t0);
    el.classList.remove("flash-up", "flash-down"); void el.offsetWidth;
    el.classList.add(to > from ? "flash-up" : "flash-down");
  }
  function bigPrice(sel, t) {
    const el = $(sel);
    if (!el || !t) return;
    if (!el.firstChild) el.innerHTML = "<span></span><small></small>";
    roll(el.firstChild, t.price, (v) => fmt.price({ unit: t.unit, price: v }));
    el.lastChild.className = chClass(t.ch24);
    el.lastChild.textContent = fmt.pct(t.ch24) + (ND.inAda() && t.unit !== "lovelace" ? " vs ADA, 24h" : " in 24 hours");
  }
  /* Remembers the last painted price per token so table cells can flash. */
  const lastPrice = new Map();
  function flash(t) {
    const p = lastPrice.get(t.id);
    lastPrice.set(t.id, t.price);
    return p == null || p === t.price ? "" : t.price > p ? " flash-up" : " flash-down";
  }

  /* ——— Charts with loading, waiting and error states ——— */
  function chartNote(canvas, html, cls) {
    const wrap = canvas.parentElement;
    $$(".chart-load,.chart-error", wrap).forEach((x) => x.remove());
    if (!html) return;
    const d = document.createElement("div");
    d.className = cls; d.innerHTML = html;
    wrap.append(d);
  }
  const chartRun = new WeakMap();
  /* load() → series or null. A newer request for the same canvas wins. */
  async function chartInto(canvas, load, draw, retry) {
    if (!canvas) return;
    const run = {}; chartRun.set(canvas, run);
    chartNote(canvas, "<span>Loading prices</span>", "chart-load");
    const timer = setInterval(() => {
      const el = $(".chart-load span", canvas.parentElement), s = Math.ceil(LIVE.geckoWait() / 1000);
      if (el) el.textContent = s > 2 ? `CoinGecko's free limit is reached. Loading in about ${s} seconds.` : "Loading prices";
    }, 700);
    const data = await load().catch(() => null);
    clearInterval(timer);
    if (chartRun.get(canvas) !== run) return;
    if (data && data.length > 1) { chartNote(canvas); draw(data); return; }
    chartNote(canvas, emptyBox("Chart unavailable", "No price source answered."), "chart-error");
    const b = document.createElement("button");
    b.className = "btn btn-sm"; b.type = "button"; b.textContent = "Try again"; b.onclick = retry;
    $(".chart-error .empty", canvas.parentElement).append(document.createElement("br"), b);
  }
  async function history(t, range) {
    const viaUnit = async () => (t.unit && t.unit !== "lovelace" ? LIVE.unitChart(t.unit, range) : null);
    if (!t.cg) return viaUnit();
    // the 7-day line ships with the price table; otherwise prefer whichever source has room
    if (range !== "7D" && LIVE.geckoWait() > 0) { const s = await viaUnit(); if (s) return s; }
    return (await LIVE.chart(t.cg, range)) || viaUnit();
  }
  async function candles(t, range) {
    const own = t.unit && t.unit !== "lovelace" ? await LIVE.unitCandles(t.unit, range) : null;
    return own || (t.cg ? LIVE.ohlc(t.cg, range) : null);
  }
  /* A token's history in ADA: each point divided by ADA's price at that moment. */
  async function inUnit(t, range, load) {
    if (!ND.inAda() || t.unit === "lovelace") return load();
    const [data, ada] = await Promise.all([load(), history(ND.getToken("ADA"), range)]);
    if (!data || !ada || ada.length < 2) return null;
    let k = 0;
    return data.map((p) => {
      while (k < ada.length - 1 && Math.abs(ada[k + 1].t - p.t) <= Math.abs(ada[k].t - p.t)) k++;
      const q = { ...p };
      for (const f of ["v", "o", "h", "l", "c", "vol"]) if (q[f] != null) q[f] /= ada[k].v;
      return q;
    });
  }
  /* The picture on each page's card, made from that page's own figures. */
  const art = (route, html) => { const el = $("#art-" + route); if (el && el.dataset.v !== html) { el.dataset.v = html; el.innerHTML = html; } };
  const bit = (n, v, cls, text) => `<i class="${cls || ""}" style="--n:${n};--v:${v}">${text || ""}</i>`;
  function scene() {
    if (currentRoute === "markets") {
      const top = ND.TOKENS.filter((t) => t.verified && t.ch24 != null && t.cg).sort((a, b) => b.mcap - a.mcap).slice(0, innerWidth < 760 ? 34 : 60), max = Math.max(1, ...top.map((t) => Math.abs(t.ch24)));
      art("markets", top.map((t, i) => bit(i, (4 + 46 * Math.sqrt(Math.abs(t.ch24) / max)).toFixed(1) + "%", t.ch24 < 0 ? "d" : "")).join(""));
    } else if (currentRoute === "activity") {
      const L = Trades.list().slice(0, innerWidth < 760 ? 12 : 34), max = Math.log10(1 + Math.max(10, ...L.map((x) => x.usd)));
      art("activity", L.map((x, i) => bit(i, Math.round(18 + 78 * (Math.log10(1 + x.usd) / max) ** 2) + "px", x.buy ? "" : "d")).join(""));
    } else if (currentRoute === "tvl" && tvlShape) art("tvl", `<svg viewBox="0 0 100 50" preserveAspectRatio="none"><path d="${areaPath(tvlShape)}"/></svg>`);
    else if (currentRoute === "dex" && board) {
      const L = board.dexes.slice().sort((a, b) => b.liq - a.liq).slice(0, 6), tot = L.reduce((n, d) => n + d.liq, 0) || 1, wide = Math.min(innerWidth, 1400);
      art("dex", L.map((d, i) => { const k = (d.liq / tot) * 100; return bit(i, Math.max(2, k).toFixed(1), (i ? i > 2 ? "m" : "d" : "") + ((k / 100) * wide < d.name.length * 9 + 30 ? " nolabel" : ""), `${esc(d.name)}<b>${k.toFixed(0)}%</b>`); }).join(""));
    } else if (currentRoute === "staking" && stake) art("staking", stake.rows.slice(0, innerWidth < 760 ? 100 : 200).map((x, i) => bit(i, 1, x.saturation > 100 ? "d" : "")).join(""));
    else if (currentRoute === "governance" && gov) {
      const v = { yes: 0, no: 0, abstain: 0 };
      gov.proposals.filter((p) => p.status === "Active" && p.tally).forEach((p) => { v.yes += p.tally.yes; v.no += p.tally.no; v.abstain += p.tally.abstain; });
      art("governance", v.yes + v.no ? [["yes", ""], ["no", "d"], ["abstain", "m"]].filter(([k]) => v[k]).map(([k, c], i) => { const q = (v[k] / (v.yes + v.no + v.abstain)) * 100; return bit(i, Math.max(3, q).toFixed(1), c + (q < 14 ? " nolabel" : ""), `${k === "yes" ? "Yes" : k === "no" ? "No" : "Abstain"}<b>${v[k].toLocaleString()}</b>`); }).join("") : "");
    } else if (currentRoute === "midnight") art("midnight", `<i class="crescent"></i>`);
    else if (currentRoute === "watchlist") art("watchlist", [...watch].map(ND.getToken).filter(Boolean).slice(0, 14).map((t, i) => icon(t).replace('class="', `style="--n:${i}" class="`)).join(""));
  }
  /* A series as a filled shape 100 wide and 50 tall, standing on zero */
  function areaPath(values) {
    const step = Math.max(1, Math.floor(values.length / 90)), v = values.filter((_, i) => i % step === 0 || i === values.length - 1), max = Math.max(...v) || 1;
    return "M0 50" + v.map((y, i) => `L${((i / (v.length - 1)) * 100).toFixed(1)} ${(50 - (y / max) * 48).toFixed(1)}`).join("") + "L100 50Z";
  }
  let tvlShape = null;
  const symFor = (t) => (ND.inAda() && t.unit !== "lovelace" ? "₳" : "$");
  function drawPrice(sel, t, range, label) {
    const cv = $(sel);
    if (!t || !cv) return;
    const sym = symFor(t);
    chartInto(cv, () => inUnit(t, range, () => history(t, range)),
      (d) => NDCharts.drawLineChart(cv, d, { range, sym, chartLabel: label || `${t.ticker} price chart` }),
      () => drawPrice(sel, t, range, label));
  }

  /* ——— Router ——— */
  const ROUTES = {
    overview: ["Overview", renderOverview], markets: ["Tokens", renderMarkets], activity: ["Activity", renderActivity], tvl: ["Value locked", renderTvl],
    token: ["Token", () => renderToken(parseHash().param)], portfolio: ["Portfolio", () => WALLET_UI.render()], dex: ["DEX pools", renderDex],
    staking: ["Staking pools", renderStaking], governance: ["Governance", renderGovernance], midnight: ["Midnight", renderMidnight], watchlist: ["Watchlist", renderWatchlist],
  };
  function parseHash() {
    const h = location.hash.replace(/^#/, "") || "overview", i = h.indexOf("/");
    let param = i < 0 ? null : h.slice(i + 1);
    try { param = param && decodeURIComponent(param); } catch (_) {}
    return { route: i < 0 ? h : h.slice(0, i), param };
  }
  function navigate(hash) { if (location.hash === hash) render(); else location.hash = hash; }
  function show(route) {
    currentRoute = route;
    $$(".section").forEach((p) => p.classList.toggle("visible", p.dataset.section === route));
    $$(".nav-item,.dock a").forEach((a) => {
      const on = a.dataset.route === route || (route === "token" && a.dataset.route === "markets");
      a.classList.toggle("active", on);
      if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    document.title = (route === "overview" ? "NightDream.xyz: live Cardano analytics" : `${ROUTES[route][0]} | NightDream.xyz`);
    document.body.dataset.route = route;
    ROUTES[route][1]();
    syncToggleAria(); scene();
  }
  function render() {
    const { route } = parseHash(), next = ROUTES[route] ? route : route === "main" ? currentRoute || "overview" : "overview";
    closeSidebar();
    const moved = !!currentRoute;
    const go = () => { show(next); if (moved) window.scrollTo(0, 0); };
    if (moved && document.startViewTransition && !calm.matches && !document.hidden) document.startViewTransition(go); else go();
  }
  function syncToggleAria() {
    $$(".seg-btn,.tab").forEach((b) => b.setAttribute("aria-pressed", String(b.classList.contains("active"))));
  }

  /* ——— Price tape ——— */
  function paintTape() {
    const run = $("#tapeRun");
    const list = ND.TOKENS.filter((t) => t.cg && t.vol > 0).sort((a, b) => b.vol - a.vol).slice(0, 26);
    if (!list.length) return;
    const html = list.map((t) => `<a href="${tokenHref(t)}" tabindex="-1">${icon(t, 1)}<b>${esc(t.ticker)}</b><span>${fmt.price(t)}</span><span class="${chClass(t.ch24)}">${fmt.pct(t.ch24)}</span></a>`).join("");
    run.innerHTML = html + html; // the second copy makes the loop seamless
    run.style.setProperty("--dur", list.length * 4 + "s");
  }

  /* ——— Heatmap ——— */
  function heatColor(ch, full) {
    const k = Math.max(-1, Math.min(1, (ch || 0) / full)), m = 0.16 + 0.84 * Math.pow(Math.abs(k), 0.6);
    const [flat, up, down] = dark() ? [[46, 42, 64], [9, 138, 88], [206, 40, 72]] : [[236, 234, 243], [32, 205, 142], [255, 92, 116]];
    const to = k >= 0 ? up : down;
    return `rgb(${flat.map((b, i) => Math.round(b + (to[i] - b) * (k ? m : 0))).join(",")})`;
  }
  /* Tiles keep their element between updates, so they glide to a new size. */
  function paintHeat(sel, items, full) {
    const host = $(sel), W = host.clientWidth, H = host.clientHeight;
    if (!W || !items.length) return;
    const old = new Map([...host.children].map((n) => [n.dataset.k, n]));
    if (!host.dataset.k) { host.replaceChildren(); old.clear(); host.dataset.k = "1"; }
    NDCharts.treemap(items, W, H).forEach((b, i) => {
      const it = b.item;
      let n = old.get(it.key);
      if (!n) {
        n = document.createElement(it.href ? "a" : "div");
        n.className = "cell"; n.dataset.k = it.key; n.style.setProperty("--d", Math.min(i * 22, 900) + "ms");
        n.innerHTML = `<div class="in"><b></b><i></i></div>`;
        host.append(n);
      }
      old.delete(it.key);
      if (it.href) n.href = it.href;
      n.title = it.title; n.setAttribute("aria-label", it.title);
      Object.assign(n.style, { left: b.x + "px", top: b.y + "px", width: b.w + "px", height: b.h + "px" });
      const box = n.firstChild, fits = b.w > 38 && b.h > 26;
      box.style.setProperty("--c", heatColor(it.ch, full));
      box.style.fontSize = Math.max(12, Math.min(44, Math.sqrt(b.w * b.h) / 4.6, (b.w - 12) / (it.label.length * 0.62))) + "px";
      box.firstChild.textContent = fits ? it.label : ""; box.lastChild.textContent = fits && b.h > 46 && b.w > 50 ? fmt.pct(it.ch) : "";
    });
    old.forEach((n) => n.remove());
  }
  function paintTokenHeat() {
    paintHeat("#heat", ND.TOKENS.filter((t) => t.ticker !== "ADA" && t.verified && t.mcap > 0 && t.ch24 != null)
      .sort((a, b) => b.mcap - a.mcap).slice(0, innerWidth < 760 ? 24 : 60)
      .map((t) => ({ key: t.id, size: Math.pow(t.mcap, 0.62), ch: t.ch24, label: t.ticker, href: tokenHref(t), title: `${t.name}: ${fmt.usd(t.mcap)} market cap, ${fmt.pct(t.ch24)} in 24 hours` })), 12);
  }

  /* ——— Live trades ———
     GeckoTerminal answers one pool per call, so the busiest pools are read in
     turn, and only while a page showing trades is open. */
  const Trades = {
    pools: null, map: new Map(), at: 0, next: 0, timer: 0, failed: false, seen: new Set(),
    seed() {
      return (this.seeding = this.seeding || LIVE.savedTrades().then((s) => {
        if (!s) return;
        s.rows.forEach((x) => this.map.has(x.id) || this.map.set(x.id, x));
        this.savedAt = s.fetchedAt; paintTrades();
      }));
    },
    wanted: () => !document.hidden && (currentRoute === "overview" || currentRoute === "activity"),
    start() { if (!this.timer) this.tick(); },
    async tick() {
      this.timer = -1;
      let wait = 20e3;
      if (this.wanted()) {
        await this.seed();
        if (!this.pools || !this.pools.length) this.pools = await LIVE.tradePools();
        const p = this.pools[this.next % Math.max(1, Math.min(8, this.pools.length))];
        const got = p ? await LIVE.trades(p) : null;
        this.next++;
        if (got) {
          this.at = Date.now(); this.failed = false;
          got.slice(0, 120).forEach((x) => this.map.set(x.id, x));
          const keep = [...this.map.values()].sort((a, b) => b.at - a.at).slice(0, 700);
          this.map = new Map(keep.map((x) => [x.id, x]));
        } else this.failed = !this.map.size && this.next >= 3;
        if (this.next < 3) wait = 600; // fill the list quickly at first
        paintTrades();
      } else wait = 2500;
      this.timer = setTimeout(() => this.tick(), wait);
    },
    list() { return [...this.map.values()].sort((a, b) => b.at - a.at); },
  };
  RETRY.trades = () => { Trades.pools = null; Trades.next = 0; Trades.failed = false; clearTimeout(Trades.timer); Trades.timer = 0; paintTrades(); Trades.start(); };
  function paintTrades() {
    if (currentRoute === "overview") paintOverviewTrades();
    if (currentRoute === "activity") { paintActivity(); scene(); }
    if (currentRoute === "token" && currentToken) paintTokenTrades();
    paintFresh();
  }
  const qty = (n) => (n >= 1000 ? fmt.num(n) : Number(n).toLocaleString(undefined, { maximumSignificantDigits: 4 }));
  const tradeFail = () => emptyBox("Trades unavailable", "GeckoTerminal isn't answering right now.", "trades");
  const ofPair = (pair) => { const k = pair.split("/")[0]; return ND.TOKENS.find((t) => t.ticker === k && t.verified) || ND.TOKENS.find((t) => t.ticker === k) || { ticker: k, unit: "" }; };
  function paintOverviewTrades() {
    const host = $("#ovTrades"), list = Trades.list().filter((x) => x.usd >= 1).slice(0, 8);
    if (!list.length) { host.innerHTML = Trades.failed ? tradeFail() : skel(6, 62); return; }
    host.innerHTML = list.map((x) => { const t = ofPair(x.pair); return `<a class="${x.buy ? "buy" : "sell"}${Trades.seen.size && !Trades.seen.has(x.id) ? " is-new" : ""}" href="https://cardanoscan.io/transaction/${esc(x.tx)}" target="_blank" rel="noopener">
      ${icon(t)}<span><b>${x.buy ? "Bought" : "Sold"} ${fmt.usd(x.usd)} of ${esc(t.ticker)}</b><small>${fmt.timeAgo(x.at)} on ${esc(x.dex)}</small></span></a>`; }).join("");
    list.forEach((x) => Trades.seen.add(x.id));
  }

  /* ——— Overview ——— */
  function renderOverview() {
    if (!ND.TOKENS.length) {
      const bad = ND._marketsError;
      $("#ovRise").innerHTML = bad ? emptyBox("Prices couldn't load", "No price source answered. Check your connection.", "markets") : `<span class="tok" style="--t:var(--soft);--ti:var(--mut)"></span>`.repeat(4);
      $("#ovFall").innerHTML = ""; $("#ovTokens").innerHTML = bad ? emptyBox("No data yet") : skel(6, 60);
    } else updateOverview();
    renderWatchPanel(); renderPfMini(); paintOverviewTrades(); Trades.start();
    paintOverviewPools(); paintOverviewTvl();
  }
  /* The digits of the big price roll to their new value, like a counter. */
  function digits(el, text) {
    if (el.dataset.v === text) return;
    const num = (x) => [...(x || "")].filter((c) => /\d/.test(c)), was = num(el.dataset.v), now = num(text);
    el.dataset.v = text; el.setAttribute("aria-label", text);
    el.innerHTML = [...text].map((c) => (/\d/.test(c) ? `<i class="dg" aria-hidden="true"><b>${"0123456789".replace(/\d/g, "<u>$&</u>")}</b></i>` : `<i aria-hidden="true">${esc(c)}</i>`)).join("");
    const col = $$(".dg", el), widths = col.map((d, i) => { const q = document.createRange(); q.selectNodeContents(d.querySelectorAll("u")[now[i]]); return q.getBoundingClientRect().width; });
    col.forEach((d, i) => {
      if (widths[i]) d.style.width = widths[i] + "px"; // a 1 is narrower than an 8
      const b = d.firstChild; b.style.transform = `translateY(${-10 * (was[i] || 0)}%)`; b.offsetHeight;
      if (!calm.matches) b.style.transition = `transform ${0.9 + i * 0.07}s cubic-bezier(.2,.8,.2,1)`;
      b.style.transform = `translateY(${-10 * now[i]}%)`;
    });
  }
  /* ADA's price as a row of columns. Hold or hover one to read that moment. */
  const WHEN = { "24H": "The past day", "7D": "The past week", "30D": "The past month", "1Y": "The past year" };
  const hero = { pts: [], range: "", run: 0, held: false };
  function heroRest() {
    const a = ND.getToken("ADA");
    if (!a || hero.held) return;
    digits($("#heroPrice"), fmt.price(a));
    $("#heroCh").textContent = fmt.pct(a.ch24) + " today"; $("#heroCh").className = "pill " + chClass(a.ch24);
    // the feed's own change figures where it has them, so this line never disagrees with the rest of the page
    const p = hero.pts, own = hero.range === "24H" ? a.ch24 : hero.range === "7D" ? a.ch7d : null, d = own != null ? own : p.length ? (a.price / p[0].v - 1) * 100 : null;
    if (hero.miss) { $("#heroWhen").textContent = "That range isn't loading right now"; return; }
    $("#heroWhen").textContent = WHEN[hero.range || "7D"] + (d == null || !Number.isFinite(d) ? "" : ` ${fmt.pct(d)}`);
  }
  async function drawHero() {
    const a = ND.getToken("ADA"), range = ranges.ovAdaRange, run = ++hero.run, host = $("#heroBars");
    if (!a) return;
    host.classList.add("wait");
    // every range comes from data already here, so switching never waits on a rate limit
    const s = await (range.endsWith("H") || range === "7D" ? history(a, "7D") : LIVE.savedHistory(a.cg, range).then((x) => x || history(a, range))).catch(() => null);
    if (run !== hero.run) return;
    host.classList.remove("wait");
    if (!s || s.length < 3) { hero.miss = true; heroRest(); return; }
    hero.miss = false;
    const n = innerWidth < 760 ? 26 : 60, cut = NDCharts.sliceRange(s, range);
    hero.pts = Array.from({ length: n }, (_, i) => cut[Math.round((i / (n - 1)) * (cut.length - 1))]); hero.range = range;
    const v = hero.pts.map((p) => p.v), lo = Math.min(...v), hi = Math.max(...v), h = (x) => (18 + 80 * ((x - lo) / (hi - lo || 1))).toFixed(1) + "%";
    if (host.children.length !== n) host.innerHTML = v.map((x, i) => `<i style="--n:${i};--v:${h(x)}"></i>`).join("");
    else [...host.children].forEach((el, i) => el.style.setProperty("--v", h(v[i])));
    host.setAttribute("aria-label", `ADA price, ${WHEN[range].toLowerCase()}: low ${fmt.dollar(lo)}, high ${fmt.dollar(hi)}`);
    heroRest();
  }
  function bindHero() {
    const host = $("#heroBars");
    const at = (e) => {
      const b = host.getBoundingClientRect(), n = hero.pts.length, i = Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - b.left) / b.width) * n)));
      if (!n) return;
      hero.held = true; host.classList.add("held");
      [...host.children].forEach((c, k) => c.classList.toggle("on", k === i));
      const el = $("#heroPrice"); el.dataset.v = ""; el.textContent = fmt.dollar(hero.pts[i].v);
      $("#heroWhen").textContent = new Date(hero.pts[i].t).toLocaleString(undefined, hero.range === "24H" ? { hour: "numeric", minute: "2-digit" } : hero.range === "7D" ? { weekday: "long", hour: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
    };
    const off = () => { if (!hero.held) return; hero.held = false; host.classList.remove("held"); [...host.children].forEach((c) => c.classList.remove("on")); heroRest(); };
    host.addEventListener("pointerdown", at); host.addEventListener("pointermove", at);
    ["pointerleave", "pointerup", "pointercancel"].forEach((n) => host.addEventListener(n, off));
  }
  /* The parts that change on every refresh. */
  let railKey = "", heroAt = 0;
  function updateOverview() {
    const T = ND.TOKENS, ada = ND.getToken("ADA"), night = ND.getToken("NIGHT");
    const main = T.filter((t) => t.verified && t.ch24 != null), up = main.filter((t) => t.ch24 > 0).length;
    if (!hero.pts.length || hero.range !== ranges.ovAdaRange || Date.now() - heroAt > 5 * 60e3) { heroAt = Date.now(); drawHero(); }
    heroRest();
    if (night) { $("#ovNight").textContent = fmt.price(night); $("#ovNightCh").textContent = fmt.pct(night.ch24) + " today"; }
    $("#ovMood").textContent = `${up} of ${main.length} tokens are up today`;
    const share = Math.round((up / Math.max(1, main.length)) * 100), dots = $("#ovDots");
    if (dots.dataset.k !== String(share)) { dots.dataset.k = share; dots.innerHTML = Array.from({ length: 100 }, (_, i) => `<i class="${i < share ? "y" : ""}" style="--n:${i}"></i>`).join(""); }
    $("#overviewStats").innerHTML =
      (ada ? fig("ADA market cap", fmt.usd(ada.mcap), ada.rank ? "Rank " + ada.rank : "") + fig("ADA volume today", fmt.usd(ada.vol), "Across all exchanges") : "") +
      (night ? fig("NIGHT market cap", fmt.usd(night.mcap), night.rank ? "Rank " + night.rank : "") : "") +
      fig("Tokens tracked", T.length.toLocaleString(), ND.inAda() ? "Priced in ADA" : "Priced in US dollars");
    const moved = main.filter((t) => t.ticker !== "ADA" && (t.vol > 500 || t.cg) && (t.spark || []).length > 8).sort((a, b) => b.ch24 - a.ch24);
    const key = ND.unit + moved.map((t) => t.id + t.ch24.toFixed(1)).join();
    if (key !== railKey && !$("#ovRise").scrollLeft && !$("#ovFall").scrollLeft) { // never while someone is swiping through them
      railKey = key;
      const card = (t, i) => `<a class="tok" style="--i:${i};${tintStyle(t)}" href="${tokenHref(t)}">${icon(t)}<b>${(t.ch24 > 0 ? "+" : "") + t.ch24.toFixed(1)}%</b><strong>${esc(t.ticker)}</strong><small>${fmt.price(t)}</small>${NDCharts.spark(t.spark, 290, 90)}</a>`;
      const rise = moved.filter((t) => t.ch24 > 0).slice(0, 10), fall = moved.filter((t) => t.ch24 < 0).reverse().slice(0, 10);
      $("#ovRise").innerHTML = rise.map(card).join("") || emptyBox("Nothing is up right now", "Every token with a price chart fell or held still today.");
      $("#ovFall").innerHTML = fall.map(card).join("") || emptyBox("Nothing is down right now");
    }
    $("#ovTokens").innerHTML = main.filter((t) => t.mcap > 0).sort((a, b) => b.mcap - a.mcap).slice(0, 9).map((t) => `<a class="row-t" href="${tokenHref(t)}">${icon(t)}<span><b>${esc(t.ticker)}</b><small>${esc(t.name)}</small></span>${NDCharts.spark(t.spark, 84, 32) || "<span></span>"}<span><b class="${flash(t).trim()}">${fmt.price(t)}</b><em class="${chClass(t.ch24)}">${fmt.pct(t.ch24)}</em></span></a>`).join("");
    paintTokenHeat(); paintTape(); paintFresh();
  }
  const moveRow = (t) => `<a class="list-row" href="${tokenHref(t)}"><span class="token-cell">${icon(t, 1)}<span class="token-meta"><strong>${esc(t.ticker)}</strong><span>${fmt.price(t)}</span></span></span><span class="r ${chClass(t.ch24)}">${fmt.pct(t.ch24)}</span></a>`;
  function renderWatchPanel() {
    const items = [...watch].map(ND.getToken).filter(Boolean).slice(0, 5);
    $("#ovWatch").innerHTML = items.length ? items.map(moveRow).join("") : `<p class="muted">Star a token and it shows up here.</p>`;
  }
  function renderPfMini() {
    const s = WALLET.state;
    $("#ovPortfolio").innerHTML = s.positions.length
      ? `<div class="big">${fmt.usd(s.totalUsd)}</div>` + s.positions.slice(0, 3).map((p) => `<div class="list-row"><span class="token-cell">${icon(p, 1)}<strong>${esc(p.ticker)}</strong></span><span>${fmt.usd(p.value)}</span></div>`).join("")
      : `<p class="muted">See your net worth, tokens and NFTs. Nothing is signed.</p><p class="row-flex"><a class="btn btn-sm" href="#portfolio">Add a wallet or address</a></p>`;
  }
  async function paintOverviewPools() {
    const tb = $("#ovPools tbody");
    if (!board) tb.innerHTML = skelRow(4, 5);
    await loadBoard((b) => {
      if (currentRoute !== "overview") return;
      tb.innerHTML = b ? b.pairs.slice().sort((x, y) => y.liq - x.liq).slice(0, 7).map((p) =>
        `<tr><td><strong>${esc(p.pair)}</strong></td><td>${dexCell(p.dex)}</td><td class="num">${fmt.usd(p.liq)}</td><td class="num">${fmt.usd(p.vol24)}</td></tr>`).join("")
        : `<tr><td colspan="4">${emptyBox("Pools unavailable", "No DEX feed answered.", "board")}</td></tr>`;
    });
  }
  async function paintOverviewTvl() {
    const d = await loadTvl();
    if (!d) { $("#ovTvl").textContent = "—"; return; }
    const v = d.history.slice(-366).map((p) => p.v), last = v[v.length - 1];
    $("#ovTvl").textContent = fmt.dollar(last); $("#ovTvlCh").textContent = fmt.pct((last / v[0] - 1) * 100) + " in a year";
    $("#ovTvlPath").setAttribute("d", areaPath(v));
  }

  /* ——— Tokens ——— */
  let sort = { key: "mcap", dir: -1 }, shown = 100;
  const TABS = { top: ["mcap", -1], gainers: ["ch24", -1], losers: ["ch24", 1], volume: ["vol", -1], new: ["created", -1] };
  function sortRows(list, key, dir) {
    // missing values always go last, whichever way the column is sorted
    return list.sort((a, b) => {
      const x = a[key], y = b[key];
      if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1;
      return dir * (typeof x === "string" ? x.localeCompare(String(y)) : x - y);
    });
  }
  function filteredTokens() {
    const q = $("#marketSearch").value.toLowerCase().trim(), cat = $("#marketCat").value, tab = $("#marketTabs .active").dataset.mtab;
    let list = ND.TOKENS.filter((t) => (!cat || t.category === cat) && (!$("#watchOnly").checked || watch.has(t.id)) && (!$("#verifiedOnly").checked || t.verified) &&
      (!q || t.ticker.toLowerCase().includes(q) || t.name.toLowerCase().includes(q) || (q.length > 5 && t.unit.includes(q))));
    if (tab === "gainers" || tab === "losers") list = list.filter((t) => (tab === "gainers" ? t.ch24 > 0 : t.ch24 < 0) && (t.cg || t.vol > 500));
    if (tab === "new") list = list.filter((t) => t.created);
    return sortRows(list, sort.key, sort.dir);
  }
  function renderMarkets() {
    const sel = $("#marketCat"), cats = [...new Set(ND.TOKENS.map((t) => t.category))].sort();
    if (cats.length !== sel.options.length - 1) {
      const keep = sel.value;
      sel.innerHTML = `<option value="">All categories</option>` + cats.map((c) => `<option>${esc(c)}</option>`).join("");
      sel.value = keep;
    }
    paintTokens(); paintFresh();
  }
  const aged = (t) => Date.now() - ND.priceAt(t) > 15 * 60e3;
  function paintTokens() {
    const tb = $("#marketsTable tbody"), more = $("#marketMore");
    if (!ND.TOKENS.length) {
      tb.innerHTML = ND._marketsError ? `<tr><td colspan="11">${emptyBox("Prices couldn't load", "No price source answered. Check your connection.", "markets")}</td></tr>` : skelRow(11, 12);
      return;
    }
    const list = filteredTokens();
    ND.refreshQuotes(list.slice(0, shown)).then((did) => { if (did && currentRoute === "markets") paintTokens(); });
    $("#marketCount").textContent = `${list.length.toLocaleString()} tokens, refreshed every minute. A dimmed price is the last one saved.`;
    more.hidden = list.length <= shown;
    $$("#marketsTable th[data-sort]").forEach((x) => (x.dataset.sort === sort.key ? x.setAttribute("aria-sort", sort.dir === 1 ? "ascending" : "descending") : x.removeAttribute("aria-sort")));
    tb.innerHTML = list.slice(0, shown).map((t, i) => `<tr data-go="${tokenHref(t)}">
      <td>${star(t)}</td><td class="num muted">${i + 1}</td>
      <td><a class="token-cell" href="${tokenHref(t)}">${icon(t, 1)}<span class="token-meta"><strong>${esc(t.ticker)}${t.verified ? "" : ` <em class="unv">Unverified</em>`}</strong><span>${esc(t.name)}</span></span></a></td>
      <td class="num${flash(t)}${aged(t) ? " aged" : ""}"${aged(t) ? ` title="Saved ${fmt.timeAgo(ND.priceAt(t))}"` : ""}>${fmt.price(t)}</td>${pctCell(t.ch1h)}${pctCell(t.ch24)}${pctCell(t.ch7d)}
      <td class="num">${fmt.usd(t.vol)}</td><td class="num">${fmt.usd(t.liq)}</td><td class="num">${fmt.usd(t.mcap)}</td><td>${NDCharts.spark(t.spark)}</td></tr>`).join("")
      || `<tr><td colspan="11">${emptyBox("No tokens match", "Try another search, category, or include unverified tokens.")}</td></tr>`;
  }
  RETRY.markets = async () => { await ND.ensureMarkets(true); show(currentRoute); };

  /* ——— Activity ——— */
  function renderActivity() { Trades.start(); paintActivity(); Pulse.start(); }
  function paintActivity() {
    const all = Trades.list(), tb = $("#actTable tbody"), sel = $("#actPool");
    if (!all.length) {
      $("#actStats").innerHTML = Trades.failed ? "" : skelFigs(4);
      tb.innerHTML = Trades.failed ? `<tr><td colspan="9">${tradeFail()}</td></tr>` : skelRow(9, 10);
      return;
    }
    const pairs = [...new Set(all.map((x) => x.pair))].sort();
    if (pairs.length !== sel.options.length - 1) {
      const keep = sel.value;
      sel.innerHTML = `<option value="">All pairs</option>` + pairs.map((p) => `<option>${esc(p)}</option>`).join(""); sel.value = keep;
    }
    const min = Number($("#actSize").value), side = $("#actSide").value;
    const list = all.filter((x) => (!sel.value || x.pair === sel.value) && x.usd >= min && (!side || (side === "buy") === x.buy));
    const buy = list.filter((x) => x.buy).reduce((s, x) => s + x.usd, 0), tot = list.reduce((s, x) => s + x.usd, 0);
    const top = list.reduce((m, x) => (!m || x.usd > m.usd ? x : m), null), oldest = list.length ? list[list.length - 1].at : 0;
    $("#actStats").innerHTML = fig("Trades shown", list.length.toLocaleString(), oldest ? "Oldest " + fmt.timeAgo(oldest) : "") +
      fig("Value traded", fmt.usd(tot), pairs.length + (pairs.length === 1 ? " pair" : " pairs") + " followed") +
      fig("Bought", tot ? Math.round((buy / tot) * 100) + "%" : "—", fmt.usd(buy) + " in buys", buy * 2 - tot) +
      fig("Largest trade", top ? fmt.usd(top.usd) : "—", top ? `${top.buy ? "Buy" : "Sell"} ${esc(top.pair)}` : "");
    const most = Math.log10(1 + (top ? top.usd : 1));
    tb.innerHTML = list.slice(0, 120).map((x) => `<tr style="--w:${((Math.log10(1 + x.usd) / most) * 100).toFixed(0)}%" class="${x.buy ? "buy" : "sell"} ${Trades.seen.size && !Trades.seen.has(x.id) ? "is-new" : ""}">
      <td title="${esc(new Date(x.at).toLocaleString())}">${fmt.timeAgo(x.at)}</td><td class="${x.buy ? "up" : "down"}">${x.buy ? "Buy" : "Sell"}</td><td><a class="plain" href="https://cardanoscan.io/transaction/${esc(x.tx)}" target="_blank" rel="noopener"><strong>${esc(x.pair)}</strong></a></td>
      <td class="num">${fmt.usd(x.usd)}</td><td class="num">${qty(x.amount)}</td><td class="num">${fmt.usd(x.price)}</td><td>${dexCell(x.dex)}</td>
      <td>${/^addr1[a-z0-9]+$/.test(x.from) ? out("https://cardanoscan.io/address/" + x.from, fmt.hexShort(x.from, 8)) : "—"}</td>
      <td>${out("https://cardanoscan.io/transaction/" + x.tx, x.tx.slice(0, 10) + "…")}</td></tr>`).join("") || `<tr><td colspan="9">${emptyBox("No trades match", "Loosen the filters to see more.")}</td></tr>`;
    list.forEach((x) => Trades.seen.add(x.id));
    Pulse.data = list;
  }
  /* Trades as bubbles drifting left along a time axis */
  const Pulse = {
    data: [], raf: 0, last: 0, born: new Map(),
    start() { if (!this.raf) this.raf = requestAnimationFrame((n) => this.frame(n)); },
    frame(now) {
      this.raf = 0;
      if (currentRoute !== "activity") return;
      if (!calm.matches && !document.hidden) this.raf = requestAnimationFrame((n) => this.frame(n));
      else setTimeout(() => this.start(), 2000);
      if (now - this.last < 32) return;
      this.last = now;
      const cv = $("#actPulse"), w = cv.clientWidth, h = cv.clientHeight, d = Math.min(devicePixelRatio || 1, 2);
      if (!w) return;
      if (cv.width !== Math.round(w * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
      const c = cv.getContext("2d");
      c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, w, h);
      const small = w < 560, q = ND.inAda() ? 1 / ND._ada().price : 1, sym = q === 1 ? "$" : "₳"; // axis follows the unit switch
      const list = this.data.slice(0, small ? 90 : 260).map((x) => (q === 1 ? x : { ...x, usd: x.usd * q }));
      if (!list.length) return;
      const t = Date.now(), span = Math.max(20 * 60e3, t - list[Math.min(list.length - 1, small ? 70 : 180)].at);
      const top = Math.max(1000, ...list.map((x) => x.usd)), low = Math.log10(Math.max(1, Math.min(...list.map((x) => x.usd)))), high = Math.log10(top);
      const Y = (u) => h - 46 - Math.max(0, (Math.log10(Math.max(1, u)) - low) / Math.max(0.5, high - low)) * (h - 96);
      const P = NDCharts.COLORS; c.font = "600 14px Gabarito, system-ui, sans-serif"; c.textAlign = "left"; c.textBaseline = "alphabetic";
      for (const v of [1, 10, 100, 1000, 10000, 100000]) if (v <= top && Math.log10(v) >= low) {
        c.strokeStyle = P.grid; c.lineWidth = 1; c.beginPath(); c.moveTo(0, Y(v)); c.lineTo(w, Y(v)); c.stroke();
        c.fillStyle = P.text; c.fillText(sym + v.toLocaleString("en-US"), 0, Y(v) - 5);
      }
      const tags = [];
      for (const x of list) {
        const px = w - 26 - ((t - x.at) / span) * (w - 80);
        if (px < 40) continue;
        if (!this.born.has(x.id)) this.born.set(x.id, now);
        const age = calm.matches ? 1 : Math.min(1, (now - this.born.get(x.id)) / 900), grow = 1 - Math.pow(1 - age, 3);
        const r = (3 + (small ? 15 : 26) * Math.pow(x.usd / top, 0.42)) * grow, y = Y(x.usd), rgb = x.buy ? "25,197,144" : "255,75,102";
        if (age < 1) { c.strokeStyle = `rgba(${rgb},${1 - age})`; c.lineWidth = 2; c.beginPath(); c.arc(px, y, r + 42 * grow, 0, 7); c.stroke(); }
        c.fillStyle = `rgba(${rgb},.82)`; c.strokeStyle = P.hole; c.lineWidth = 2;
        c.beginPath(); c.arc(px, y, r, 0, 7); c.fill(); c.stroke();
        if (r > (small ? 12 : 18) && !tags.some((q) => Math.abs(q[0] - px) < 54 && Math.abs(q[1] - y) < 30)) tags.push([px, y, x.pair.split("/")[0].slice(0, 7)]);
      }
      c.textAlign = "center"; c.lineJoin = "round"; c.lineWidth = 5; c.strokeStyle = P.hole; c.fillStyle = P.ink; // names go on last, over every bubble
      for (const [px, y, name] of tags) { c.strokeText(name, px, y + 5); c.fillText(name, px, y + 5); }
      c.fillStyle = P.text; c.textAlign = "right"; c.fillText("Now", w, h - 6); c.textAlign = "left"; c.fillText(fmt.timeAgo(t - span), 40, h - 6);
      if (this.born.size > 2000) this.born.clear();
    },
  };

  /* ——— TVL ——— */
  let tvlData = null;
  async function loadTvl() {
    if (!tvlData) tvlData = LIVE.tvl().then((d) => (d && d.history && d.history.length > 1 ? d : null));
    const d = await tvlData;
    if (!d) tvlData = null;
    return d;
  }
  RETRY.tvl = () => { tvlData = null; show(currentRoute); };
  /* value roughly n days before the end of a daily series */
  function at(h, n) {
    const t = h[h.length - 1].t - n * 86400e3;
    return h.reduce((m, p) => (Math.abs(p.t - t) < Math.abs(m.t - t) ? p : m), h[0]).v;
  }
  function drawTvl(h) {
    const r = ranges.tvlRange;
    NDCharts.drawLineChart($("#tvlChart"), h, { range: r === "ALL" ? null : r, color: "blue", chartLabel: "Value locked on Cardano" });
  }
  async function renderTvl() {
    if (!$("#tvlTable tbody").children.length) { $("#tvlStats").innerHTML = skelFigs(5); $("#tvlTable tbody").innerHTML = skelRow(7, 10); }
    const d = await loadTvl();
    if (currentRoute !== "tvl") return;
    $$("#tvl .panel, #tvl .block, #tvl .table-wrap").forEach((n) => { n.hidden = !d; });
    if (!d) { $("#tvlStats").innerHTML = emptyBox("TVL unavailable", "DefiLlama isn't answering right now.", "tvl"); $("#tvlTable tbody").innerHTML = ""; return; }
    const h = d.history, last = h[h.length - 1].v, peak = h.reduce((m, p) => (p.v > m.v ? p : m), h[0]), ada = ND.getToken("ADA");
    const chg = (n) => (last / at(h, n) - 1) * 100;
    $("#tvlStats").innerHTML = fig("Value locked", fmt.dollar(last), fmt.pct(chg(1)) + " in 24 hours", chg(1)) + fig("7 days", fmt.pct(chg(7)), fmt.dollar(at(h, 7)) + " a week ago", chg(7)) +
      (d.dexVol24 ? fig("DEX volume 24h", fmt.dollar(d.dexVol24), d.dexVol7 ? fmt.dollar(d.dexVol7) + " in 7 days" : "") : "") +
      (d.stables ? fig("Stablecoins", fmt.dollar(d.stables), "Issued on Cardano") : "") +
      (ada && ada.mcap ? fig("Share of ADA's value", ((last / ada.mcap) * 100).toFixed(1) + "%", "TVL divided by market cap") : "") +
      fig("Peak", fmt.dollar(peak.v), fmt.date(peak.t));
    $("#tvlFresh").innerHTML = fresh(d.liveHistory ? Date.now() : d.fetchedAt, !d.liveHistory);
    drawTvl(h); tvlShape = h.map((p) => p.v); scene();
    const list = d.protocols || [], sum = list.reduce((s, p) => s + p.tvl, 0) || 1;
    paintHeat("#tvlHeat", list.slice(0, 26).map((p) => ({ key: p.name, size: p.tvl, ch: p.ch7d, label: p.name, href: safeUrl(p.url), title: p.name + `: ${fmt.dollar(p.tvl)}` + (p.ch7d == null ? "" : `, ${fmt.pct(p.ch7d)} in 7 days`) })), 20);
    $$("#tvlHeat a").forEach((a) => { a.target = "_blank"; a.rel = "noopener noreferrer"; });
    $("#tvlTable tbody").innerHTML = list.map((p, i) => `<tr><td class="num muted">${i + 1}</td>
      <td><a class="token-cell" href="${esc(safeUrl(p.url))}" target="_blank" rel="noopener noreferrer">${icon({ ticker: p.name, image: p.logo }, 1)}<strong>${esc(p.name)}</strong></a></td>
      <td class="muted">${esc(p.category === "Dexs" ? "DEX" : p.category)}</td><td class="num">${fmt.dollar(p.tvl)}</td>${pctCell(p.ch1d)}${pctCell(p.ch7d)}<td class="num">${((p.tvl / sum) * 100).toFixed(1)}%${bar((p.tvl / list[0].tvl) * 100, "", "#e0a800")}</td></tr>`).join("")
      || `<tr><td colspan="7">${emptyBox("Protocol list not saved yet", "It arrives with the next scheduled refresh.")}</td></tr>`;
  }

  /* ——— Token page ——— */
  function renderToken(id) {
    const host = $("#tokenPage"), t = ND.getToken(id || "ADA");
    if (!t) {
      currentToken = null;
      host.innerHTML = !ND._marketsTried ? skel(1, 90) + skel(1, 380) : ND._marketsError ? emptyBox("Prices couldn't load", "No price source answered.", "markets") : emptyBox("Token not found", "It may have too little liquidity to be listed.");
      return;
    }
    currentToken = t;
    document.title = `${t.ticker} ${fmt.price(t)} | NightDream.xyz`;
    const seg = (id2, items, on, attr) => `<div class="seg" id="${id2}">${items.map(([v, l]) => `<button class="seg-btn ${on === v ? "active" : ""}" data-${attr}="${v}" type="button">${l}</button>`).join("")}</div>`;
    host.innerHTML = `
      <div class="tinted" style="${tintStyle(t)}"><div class="token-banner">${icon(t)}<div class="mid"><h1 class="token-name">${esc(t.name)} ${star(t)}</h1>
        <div class="big" id="tkPrice"></div><div class="links-row" id="tokenLinks"></div></div>
        <div class="token-tools"><select id="tokenPicker" class="token-picker" aria-label="Choose token"></select><button class="btn" id="tokenShare" type="button"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 15V4m0 0L8 8m4-4 4 4M5 13v6h14v-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>Share</button></div></div><div class="figures" id="tokenStatRow"></div></div>
      ${t.verified ? "" : `<p class="warnline">This token isn't verified. Anyone can mint a token with any name, so check the policy ID with the project before you trade.</p>`}
      <section class="panel price-panel"><div class="panel-head"><h2>Price</h2><div class="row-flex" style="margin:0">${seg("chartType", [["line", "Line"], ["candle", "Candles"]], chartType, "ctype")}${seg("tokenRange", ["24H", "7D", "30D", "1Y"].map((r) => [r, r]), ranges.tokenRange, "range")}</div></div>
        <div class="chart-wrap xtall"><canvas id="tokenChart"></canvas></div></section>
      <div class="grid feed-grid">
        <section class="panel"><div class="panel-head"><h2>Buyers and sellers, 24 hours</h2></div><div id="buysSells">${skel(3)}</div></section>
        <section class="panel"><div class="panel-head"><h2>On-chain</h2></div><div id="tokenOnchain">${skel(5)}</div></section>
        <section class="panel"><div class="panel-head"><h2>About</h2></div><div id="tokenAbout">${skel(5)}</div></section></div>
      <section class="panel compare" id="tokenCompare" hidden><div class="panel-head"><h2>At another market cap</h2></div><div id="compareBody"></div></section>
      <section class="panel"><div class="panel-head"><h2>Latest trades</h2><a class="more" href="#activity">All activity</a></div><div id="tokenTrades">${skel(5, 30)}</div></section>
      <section class="panel"><div class="panel-head"><h2>Where it trades</h2></div><div class="table-wrap"><table class="data-table" id="tokenPairsTable">
        <thead><tr><th>DEX</th><th>Pair</th><th class="num">Price</th><th class="num">24h</th><th class="num">Volume 24h</th><th class="num">Liquidity</th><th class="num">Buys / sells</th><th></th></tr></thead><tbody>${skelRow(8, 4)}</tbody></table></div></section>`;
    const pick = ND.TOKENS.filter((x) => x.cg || x.id === t.id).sort((a, b) => a.ticker.localeCompare(b.ticker));
    $("#tokenPicker").innerHTML = pick.map((x) => `<option value="${esc(x.id)}"${x.id === t.id ? " selected" : ""}>${esc(x.ticker)}: ${esc(x.name)}</option>`).join("");
    $("#tokenPicker").addEventListener("change", (e) => { location.hash = "#token/" + encodeURIComponent(e.target.value); });
    $("#tokenShare").addEventListener("click", () => SHARE.open(currentToken, { ...tint(currentToken), logo: logoSrc(currentToken) }));
    setupCompare(t);
    ND.refreshQuotes([t]).then((did) => { if (did && currentToken && currentToken.id === t.id) updateToken(ND.getToken(t.id)); });
    updateToken(t); paintTokenTrades(); paintTokenChart(); paintAbout(t); paintOnchain(t); paintPairs(t);
  }
  /* "What if it were as big as…": the price a token would have at another one's market cap. */
  let rival = "";
  function setupCompare(t) {
    const list = ND.TOKENS.filter((x) => x.id !== t.id && x.verified && x.mcap > 0 && x.cg).sort((a, b) => b.mcap - a.mcap).slice(0, 40);
    if (!(t.mcap > 0) || !list.length) return;
    // start with the next size up, the nearest goal
    const on = list.find((x) => x.id === rival) || list.filter((x) => x.mcap > t.mcap * 1.2 && !/USD|DJED|EUR/i.test(x.ticker)).pop() || list[0];
    $("#tokenCompare").hidden = false;
    $("#compareBody").innerHTML = `<label class="compare-pick">If ${esc(t.ticker)} were as large as <select id="compareWith" class="token-picker">${list.map((x) => `<option value="${esc(x.id)}"${x === on ? " selected" : ""}>${esc(x.ticker)}, ${fmt.usd(x.mcap)}</option>`).join("")}</select></label><div id="compareOut"></div>`;
    const paint = () => {
      const a = ND.getToken(t.id) || t, b = ND.getToken($("#compareWith").value), k = b ? b.mcap / a.mcap : 0;
      if (!k) return;
      const times = k >= 1 ? `${k >= 100 ? Math.round(k).toLocaleString() : k.toFixed(k >= 10 ? 1 : 2)} times today's price` : `${fmt.pct((k - 1) * 100)} from today's price`;
      $("#compareOut").innerHTML = `<div class="big">${fmt.usd(a.price * k)}<small class="${k >= 1 ? "up" : "down"}">${times}</small></div><div class="weigh"><span>${esc(a.ticker)}</span><i style="width:${Math.max(0.6, 100 / Math.max(1, k))}%"></i><span>${esc(b.ticker)}</span><i style="width:${Math.max(0.6, 100 * Math.min(1, k))}%"></i></div><p class="note">One ${esc(a.ticker)} at ${esc(b.ticker)}'s market cap. The bars compare their sizes today. This is a comparison, not a forecast.</p>`;
    };
    $("#compareWith").addEventListener("change", (e) => { rival = e.target.value; paint(); });
    paint();
  }
  const poolLiq = new Map(); // token id → liquidity summed over every pool on its page
  function updateToken(t) {
    currentToken = t;
    const liq = Math.max(poolLiq.get(t.id) || 0, t.liq || 0);
    bigPrice("#tkPrice", t);
    $("#tokenStatRow").innerHTML = [["Market cap", fmt.usd(t.mcap), t.rank ? "Rank " + t.rank : ""], ["Fully diluted", fmt.usd(t.fdv), ""], ["Volume 24h", fmt.usd(t.vol), ""],
      ...(liq ? [["DEX liquidity", fmt.usd(liq), ""]] : []), ["7 days", fmt.pct(t.ch7d), "", t.ch7d], ...(t.ath ? [["All-time high", fmt.dollar(t.ath), fmt.pct((t.price / t.ath - 1) * 100) + " from it"]] : []),
      ...(t.circ ? [["Circulating", fmt.num(t.circ), t.total ? `of ${fmt.num(t.total)}` : ""]] : [])].map((a) => fig(...a)).join("");
  }
  function paintTokenChart() {
    const t = currentToken, r = ranges.tokenRange, cv = $("#tokenChart");
    if (!t || !cv) return;
    if (chartType === "line") { drawPrice("#tokenChart", t, r); return; }
    const sym = symFor(t);
    chartInto(cv, () => inUnit(t, r, () => candles(t, r)), (d) => NDCharts.drawCandles(cv, d, { range: r, sym, chartLabel: `${t.ticker} price chart` }), paintTokenChart);
  }
  async function paintAbout(t) {
    if (!t.cg) { $("#tokenAbout").innerHTML = `<div class="kv"><span>Category</span><span>${esc(t.category)}</span></div><p class="muted">CoinGecko doesn't list this token. Its price comes from Minswap's index of Cardano pools.</p>`; return; }
    const d = await LIVE.detail(t.cg), about = $("#tokenAbout");
    if (currentToken.id !== t.id || !about) return;
    if (!d) { about.innerHTML = emptyBox("Description unavailable", "CoinGecko isn't answering right now.", "about"); RETRY.about = () => paintAbout(t); return; }
    const L = d.links || {}, items = [];
    const hp = (L.homepage || []).filter(Boolean)[0];
    if (hp && safeUrl(hp)) items.push(out(hp, "Website"));
    if (/^[A-Za-z0-9_]{1,30}$/.test(L.twitter_screen_name || "")) items.push(out("https://x.com/" + L.twitter_screen_name, "X"));
    if (/^[A-Za-z0-9_+-]{1,64}$/.test(L.telegram_channel_identifier || "")) items.push(out("https://t.me/" + L.telegram_channel_identifier, "Telegram"));
    items.push(out("https://www.coingecko.com/en/coins/" + t.cg, "CoinGecko"));
    $("#tokenLinks").innerHTML = items.join("");
    const text = new DOMParser().parseFromString((d.description && d.description.en) || "", "text/html").body.textContent.replace(/\s+/g, " ").trim();
    const cut = (text.match(/^(?:[\s\S]*?[.!?](?=\s|$)\s*){1,3}/) || [text])[0].trim();
    about.innerHTML = `<div class="kv"><span>Category</span><span>${esc(t.category)}</span></div>` + (cut ? `<p style="margin-top:12px">${esc(cut)}</p><p class="note">Description by CoinGecko</p>` : `<p class="muted">No description available.</p>`);
  }
  async function paintOnchain(t) {
    const oc = $("#tokenOnchain");
    if (!t.policy && t.unit !== "lovelace") { oc.innerHTML = `<p class="muted">This project's Cardano policy ID isn't in our registry, so on-chain details aren't shown.</p>`; return; }
    if (!t.policy) { oc.innerHTML = `<div class="kv"><span>Type</span><span>Cardano's native currency</span></div><div class="kv"><span>Decimals</span><span>6</span></div><div class="kv"><span>Explorer</span>${out("https://cardanoscan.io", "Cardanoscan")}</div>`; return; }
    const info = await LIVE.assetInfo(t.unit);
    if (currentToken.id !== t.id || !$("#tokenOnchain")) return;
    const meta = (info && info.token_registry_metadata) || {}, dec = meta.decimals ?? t.decimals;
    const supply = info && dec != null ? Number(info.total_supply) / Math.pow(10, dec) : t.total;
    $("#tokenOnchain").innerHTML = `<div class="kv"><span>Policy ID</span><button class="asset-id" data-copy="${esc(t.policy)}" type="button" title="Copy policy ID">${esc(fmt.hexShort(t.policy, 9))}</button></div>
      ${info && info.fingerprint ? `<div class="kv"><span>Fingerprint</span><code>${esc(fmt.hexShort(String(info.fingerprint), 10))}</code></div>` : ""}
      <div class="kv"><span>Decimals</span><span>${numText(dec)}</span></div><div class="kv"><span>Total supply</span><span>${supply ? fmt.num(supply) : "—"}</span></div>
      <div class="kv"><span>Explorer</span>${out("https://cardanoscan.io/token/" + t.unit, "Cardanoscan")}</div>`;
    $("#tokenOnchain [data-copy]").addEventListener("click", (e) => copy(e.target.dataset.copy, "Policy ID copied"));
  }
  /* This token's own trades: its busiest pools, read in turn while the page is
     open, on top of whatever the main feed already holds. */
  const tokenTrades = { id: null, pools: [], next: 0, timer: 0, asked: false };
  function followTrades(t, pairs) {
    paintTokenTrades();
    if (tokenTrades.id === t.id && tokenTrades.pools.length) return;
    clearTimeout(tokenTrades.timer);
    // GeckoTerminal knows pools by the long on-chain id; the token must be the pair's first side to read buys the right way round
    const pools = pairs.filter((p) => /^[0-9a-f]{56,}$/.test(p.pairAddress || "") && p.pair.toUpperCase().startsWith(t.ticker.toUpperCase() + "/") && p.vol24 > 0)
      .sort((a, b) => (b.dex === "Minswap") - (a.dex === "Minswap") || b.vol24 - a.vol24).slice(0, 2);
    Object.assign(tokenTrades, { id: t.id, pools, next: 0, asked: !pools.length });
    const tick = async () => {
      if (currentRoute !== "token" || !currentToken || currentToken.id !== t.id || !pools.length) { tokenTrades.id = null; return; }
      if (!document.hidden) {
        const got = await LIVE.trades(pools[tokenTrades.next++ % pools.length]);
        tokenTrades.asked = true;
        if (got) got.slice(0, 40).forEach((x) => Trades.map.set(x.id, x));
        if (currentToken && currentToken.id === t.id) paintTokenTrades();
      }
      tokenTrades.timer = setTimeout(tick, 45e3);
    };
    tick(); paintTokenTrades();
  }
  function paintTokenTrades() {
    const host = $("#tokenTrades"), t = currentToken;
    if (!host || !t) return;
    const me = t.ticker.toUpperCase(), all = Trades.list().filter((x) => t.unit === "lovelace" || x.pair.toUpperCase().split("/")[0] === me).slice(0, 12);
    if (!all.length) { host.innerHTML = tokenTrades.asked ? emptyBox("No recent trades to show", "Trades appear here when this token's pools report them.") : skel(5, 30); return; }
    host.innerHTML = `<div class="table-wrap"><table class="data-table"><thead><tr><th>When</th><th>Side</th><th>Pair</th><th class="num">Value</th><th class="num">Amount</th><th class="num">Price</th><th>Tx</th></tr></thead><tbody>${all.map((x) => `<tr class="${Trades.seen.size && !Trades.seen.has(x.id) ? "is-new" : ""}">
      <td>${fmt.timeAgo(x.at)}</td><td class="${x.buy ? "up" : "down"}">${x.buy ? "Buy" : "Sell"}</td><td><strong>${esc(x.pair)}</strong></td><td class="num">${fmt.usd(x.usd)}</td><td class="num">${qty(x.amount)}</td><td class="num">${fmt.usd(x.price)}</td>
      <td>${out("https://cardanoscan.io/transaction/" + x.tx, "View")}</td></tr>`).join("")}</tbody></table></div>`;
    all.forEach((x) => Trades.seen.add(x.id));
  }
  async function paintPairs(t) {
    const quick = await LIVE.dexPairsAll(t.unit, true);
    if (quick) showPairs(t, quick);
    const full = await LIVE.dexPairsAll(t.unit);
    if (full || !quick) showPairs(t, full);
  }
  async function showPairs(t, d) {
    if (t.unit === "lovelace") {
      await loadBoard(() => {});
      const rows = board ? board.pairs.filter((p) => /(^|\/)ADA$/.test(p.pair)).slice(0, 12) : [];
      d = rows.length ? { pairs: rows, buys: 0, sells: 0 } : null;
    }
    const bs = $("#buysSells"), pt = $("#tokenPairsTable tbody"), isAda = t.unit === "lovelace";
    if (pt) pt.closest("table").classList.toggle("no-price", isAda); // these prices are the other token's
    if (!currentToken || currentToken.id !== t.id || !bs) return;
    if (!d) {
      const down = !LIVE.dexUp() && !LIVE.gtUp();
      followTrades(t, []);
      RETRY.pairs = () => paintPairs(t);
      bs.innerHTML = down ? emptyBox("DEX feeds unavailable", "Neither feed answered.", "pairs") : emptyBox("No recent trades found");
      pt.innerHTML = `<tr><td colspan="8">${down ? emptyBox("DEX feeds unavailable", "Neither feed answered.", "pairs") : emptyBox("No DEX pairs found for this token")}</td></tr>`;
      return;
    }
    followTrades(t, isAda ? [] : d.pairs);
    if (!isAda) { poolLiq.set(t.id, d.pairs.reduce((s, p) => s + (p.liq || 0), 0)); updateToken(currentToken); }
    const n = d.buys + d.sells, b = n ? (d.buys / n) * 100 : 0;
    bs.innerHTML = n ? `<div class="bs-bar"><span class="bs-buy" style="width:${b}%"></span><span class="bs-sell" style="width:${100 - b}%"></span></div>
      <div class="kv"><span>Buys</span><span class="up">${d.buys.toLocaleString()}</span></div><div class="kv"><span>Sells</span><span class="down">${d.sells.toLocaleString()}</span></div>
      <div class="kv"><span>Volume in pools listed</span><span>${fmt.usd(d.vol24)}</span></div>` : isAda ? `<p class="muted">Most Cardano tokens are priced in ADA, so a buy of one is a sale of ADA. See each token's page for its buyers and sellers.</p>` : emptyBox("No buy and sell counts", "The feeds don't report them for these pools.");
    pt.innerHTML = d.pairs.slice(0, 14).map((p) => `<tr><td>${dexCell(p.dex)}</td><td><strong>${esc(p.pair)}</strong></td><td class="num">${fmt.usd(p.priceUsd)}</td>${pctCell(ND.rel(p.ch24))}
      <td class="num">${fmt.usd(p.vol24)}</td><td class="num">${fmt.usd(p.liq)}</td><td class="num"><span class="up">${numText(p.buys24)}</span> / <span class="down">${numText(p.sells24)}</span></td><td>${p.url ? out(p.url, "View") : ""}</td></tr>`).join("");
  }

  /* ——— DEX pools ——— */
  let board = null, boardLoad = null, poolSort = { key: "liq", dir: -1 };
  /* Calls back with the saved board first, then the live one; null if neither. */
  async function loadBoard(cb) {
    if (board) cb(board);
    else { board = await LIVE.savedDexBoard(); if (board) cb(board); }
    if (!board || board.saved || Date.now() - board.fetchedAt > 5 * 60e3) {
      boardLoad = boardLoad || LIVE.dexBoard().finally(() => { boardLoad = null; });
      const b = await boardLoad;
      if (b) { board = b; cb(b); } else if (!board) cb(null);
    }
  }
  RETRY.board = () => show(currentRoute);
  function renderDex() {
    if (!board) { $("#dexPulse").innerHTML = skelFigs(4); $("#dexList").innerHTML = skel(5, 26); $("#poolsTable tbody").innerHTML = skelRow(6, 10); }
    loadBoard((b) => { if (currentRoute === "dex") paintDex(b); });
  }
  function paintDex(b) {
    if (!b) {
      $("#dexNote").textContent = "No DEX feed answered.";
      $("#dexPulse").innerHTML = emptyBox("Pools unavailable", "Minswap, GeckoTerminal and DexScreener didn't answer.", "board");
      $("#dexList").innerHTML = ""; $("#poolsTable tbody").innerHTML = ""; return;
    }
    const vol = b.dexes.reduce((s, d) => s + d.vol24, 0), liq = b.dexes.reduce((s, d) => s + d.liq, 0), top = b.dexes[0], C = NDCharts.PALETTE;
    $("#dexNote").textContent = `The ${b.pairs.length} deepest pools found by ${new Intl.ListFormat("en").format(b.sources)}. ${b.saved ? "Saved" : "Live figures for the busiest, updated"} ${fmt.timeAgo(b.fetchedAt)}${!b.saved && b.listAt ? `; the rest were saved ${fmt.timeAgo(b.listAt)}` : ""}.`;
    $("#dexPulse").innerHTML = fig("Volume 24h", fmt.usd(vol), "Across these pools") + fig("Liquidity", fmt.usd(liq), "Across these pools") + fig("Pools", b.pairs.length.toLocaleString(), b.dexes.length + " exchanges") + fig("Busiest DEX", esc(top.name), vol ? ((top.vol24 / vol) * 100).toFixed(0) + "% of volume" : "");
    $("#dexList").innerHTML = b.dexes.slice(0, 8).map((d, i) => `<div class="vol-row"><div>${dexCell(d.name)}<span>${fmt.usd(d.vol24)}</span></div>${bar((d.vol24 / (top.vol24 || 1)) * 100, "", C[Math.min(i, C.length - 1)])}</div>`).join("");
    const share = b.dexes.slice().sort((x, y) => y.liq - x.liq), head = share.slice(0, 7), rest = share.slice(7).reduce((s, d) => s + d.liq, 0);
    legend("#dexShareChart", "#dexShareLegend", head.map((d) => ({ label: d.name, v: d.liq })).concat(rest ? [{ label: "Others", v: rest }] : []), "DEX liquidity share");
    paintPools(); scene();
  }
  function legend(cv, el, items, label) {
    const tot = items.reduce((s, x) => s + x.v, 0) || 1;
    NDCharts.drawDonut($(cv), items.map((x) => ({ label: x.label, pct: (x.v / tot) * 100 })), { chartLabel: label });
    $(el).innerHTML = items.map((x, i) => `<span><span><i class="dot-swatch" style="background:${NDCharts.PALETTE[Math.min(i, 7)]}"></i>${esc(x.label)}</span><span>${((x.v / tot) * 100).toFixed(1)}%</span></span>`).join("");
  }
  function paintPools() {
    if (!board) return;
    const q = $("#poolSearch").value.trim().toLowerCase();
    const rows = sortRows(board.pairs.map((p) => ({ ...p, turn: p.liq ? p.vol24 / p.liq : null })).filter((p) => !q || p.pair.toLowerCase().includes(q) || p.dex.toLowerCase().includes(q)), poolSort.key, poolSort.dir);
    const max = Math.max(1, ...rows.map((p) => p.liq));
    ariaSort("#poolsTable", poolSort);
    $("#poolsTable tbody").innerHTML = rows.slice(0, 150).map((p) => `<tr><td><strong>${esc(p.pair)}</strong></td><td>${dexCell(p.dex)}</td><td class="num">${fmt.usd(p.liq)}${bar((p.liq / max) * 100)}</td><td class="num">${fmt.usd(p.vol24)}</td>
      <td class="num">${p.turn == null ? "—" : (p.turn * 100).toFixed(1) + "%"}</td><td class="num">${p.apr == null ? "—" : p.apr.toFixed(2) + "%"}</td></tr>`).join("") || `<tr><td colspan="6">${emptyBox("No pools match")}</td></tr>`;
  }
  function ariaSort(table, s) {
    $$(table + " th[data-sort]").forEach((x) => (x.dataset.sort === s.key ? x.setAttribute("aria-sort", s.dir === 1 ? "ascending" : "descending") : x.removeAttribute("aria-sort")));
  }

  /* ——— Staking ——— */
  let stake = null, stakeSort = { key: "activeStake", dir: -1 };
  const adaCell = (lovelace) => { const a = lovelace / 1e6; return `<span title="${a.toLocaleString()} ADA">₳${fmt.num(a)}</span>`; };
  function setSnapshotAge(id, ts, stale) {
    $("#" + id).textContent = ts ? `, taken ${fmt.timeAgo(ts)}${stale ? " (older than usual)" : ""}` : "";
  }
  RETRY.staking = renderStaking;
  async function renderStaking() {
    if (!stake) { $("#stakPulse").innerHTML = skelFigs(4); $("#stakePoolsTable tbody").innerHTML = skelRow(7, 12); }
    const res = stake || (await LIVE.koiosPools());
    if (currentRoute !== "staking") return;
    if (!res) { $("#stakPulse").innerHTML = emptyBox("Stake pools unavailable", "The saved ranking didn't load.", "staking"); $("#stakePoolsTable tbody").innerHTML = ""; return; }
    stake = res;
    $("#stakNote").textContent = `The ${res.rows.length} largest pools by active stake. Updated ${fmt.timeAgo(res.fetchedAt)}.`;
    setSnapshotAge("stakSnapAge", res.fetchedAt, res.stale);
    const R = res.rows, over = R.filter((r) => r.saturation > 100).length, m = R.map((r) => r.margin).filter((x) => x != null).sort((a, b) => a - b);
    $("#stakPulse").innerHTML = fig("Stake ranked", "₳" + fmt.num(R.reduce((s, r) => s + r.activeStake, 0) / 1e6), `In ${R.length} pools`) + fig("Oversaturated", String(over), "Rewards are capped", over ? -1 : null) +
      fig("Median margin", m.length ? (m[Math.floor(m.length / 2)] * 100).toFixed(1) + "%" : "—", "Operator's share") + fig("Delegators", fmt.num(R.reduce((s, r) => s + (r.delegators || 0), 0)), "In these pools");
    paintStaking(); scene();
  }
  function paintStaking() {
    if (!stake) return;
    const q = $("#stakeSearch").value.trim().toLowerCase();
    const rows = sortRows(stake.rows.filter((r) => !q || [r.ticker, r.name, r.poolId].some((x) => x && x.toLowerCase().includes(q))).map((r) => ({ ...r, pool: r.ticker || r.name || r.poolId })), stakeSort.key, stakeSort.dir);
    ariaSort("#stakePoolsTable", stakeSort);
    $("#stakePoolsTable tbody").innerHTML = rows.map((r) => `<tr><td><a class="token-cell" href="https://cardanoscan.io/pool/${esc(r.poolId)}" target="_blank" rel="noopener"><span class="token-meta"><strong>${esc(r.ticker || r.name || fmt.hexShort(r.poolId, 7))}</strong><span>${esc(r.ticker && r.name ? r.name : r.ticker || r.name ? fmt.hexShort(r.poolId, 9) : "No ticker published")}</span></span></a></td>
      <td>${adaCell(r.activeStake)}</td><td>${r.saturation == null ? "—" : `<span class="${r.saturation > 100 ? "down" : ""}">${r.saturation.toFixed(1)}%</span>${bar(r.saturation, "", r.saturation > 100 ? "var(--down)" : "var(--up)")}`}</td>
      <td>${r.margin != null ? (r.margin * 100).toFixed(1) + "%" : "—"}</td><td>${adaCell(r.pledge)}</td><td>${r.delegators != null ? r.delegators.toLocaleString() : "—"}</td><td>${r.blocks != null ? r.blocks.toLocaleString() : "—"}</td></tr>`).join("") || `<tr><td colspan="7">${emptyBox("No pools match")}</td></tr>`;
  }

  /* ——— Governance ——— */
  let gov = null;
  const words = (s) => String(s || "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase()).replace(/ [A-Z]/g, (c) => c.toLowerCase());
  const epochDate = (e) => fmt.date(Date.UTC(2020, 6, 29, 21, 44, 51) + (e - 208) * 5 * 86400e3); // epoch 208 began the Shelley era
  const statusCls = (s) => (s === "Enacted" || s === "Ratified" ? "up" : s === "Active" ? "" : "down");
  function tally(t) {
    if (!t || !t.total) return "";
    const w = (n) => ((n / t.total) * 100).toFixed(1) + "%";
    return `<div class="tally" role="img" aria-label="${t.yes} yes, ${t.no} no, ${t.abstain} abstain"><i style="width:${w(t.yes)};background:var(--up)"></i><i style="width:${w(t.no)};background:var(--down)"></i><i style="width:${w(t.abstain)};background:var(--mut)"></i></div>`;
  }
  RETRY.governance = renderGovernance;
  async function renderGovernance() {
    if (!gov) { $("#govPulse").innerHTML = skelFigs(4); $("#govActive").innerHTML = skel(2, 120); $("#govRecentTable tbody").innerHTML = skelRow(6); $("#govDrepTable tbody").innerHTML = skelRow(4); }
    const res = gov || (await LIVE.koiosGovernance());
    if (currentRoute !== "governance") return;
    if (!res) { $("#govPulse").innerHTML = emptyBox("Governance data unavailable", "The saved copy didn't load.", "governance"); $("#govActive").innerHTML = $("#govRecentTable tbody").innerHTML = $("#govDrepTable tbody").innerHTML = ""; return; }
    gov = res;
    $("#govNote").textContent = `Cardano's on-chain proposals and the representatives voting on them. Updated ${fmt.timeAgo(res.fetchedAt)}.`;
    setSnapshotAge("govSnapAge", res.fetchedAt, res.stale);
    paintGovernance(); scene();
  }
  function paintGovernance() {
    if (!gov) return;
    const q = $("#govSearch").value.trim().toLowerCase(), P = gov.proposals;
    const match = (p) => !q || [p.type, p.id, p.status, p.title].some((x) => x && x.toLowerCase().includes(q));
    const active = P.filter((p) => p.status === "Active"), power = gov.dreps.reduce((s, d) => s + d.power, 0);
    $("#govPulse").innerHTML = fig("Open for voting", String(active.length), "Governance actions") + fig("Recent proposals", String(P.length), "Listed here") + fig("Registered DReps", gov.drepCount.toLocaleString(), "Delegated representatives") + fig(`Top ${gov.dreps.length} DReps hold`, "₳" + fmt.num(power / 1e6), "In voting power");
    $("#govActive").innerHTML = active.filter(match).map((p) => `<article class="gov-card"><h3>${esc(p.title || words(p.type))}</h3><div class="muted">${p.title ? esc(words(p.type)) + ". " : ""}Closes ${epochDate(p.expiration + 1)}</div>
      ${tally(p.tally)}<div>${p.tally ? `<span class="up">${p.tally.yes} yes</span>, <span class="down">${p.tally.no} no</span>, ${p.tally.abstain} abstain` : "Votes not loaded"}</div>
      <a class="more" href="https://cardanoscan.io/govAction/${encodeURIComponent(p.id)}" target="_blank" rel="noopener">Read the proposal</a></article>`).join("") || emptyBox(q ? "No open actions match" : "Nothing is open for voting right now");
    $("#govRecentTable tbody").innerHTML = P.filter((p) => p.status !== "Active").filter(match).slice(0, 40).map((p) => `<tr><td style="white-space:normal;min-width:240px"><strong>${esc(p.title || words(p.type))}</strong>${p.title ? `<br><span class="muted">${esc(words(p.type))}</span>` : ""}</td>
      <td class="${statusCls(p.status)}">${esc(p.status)}</td><td>${epochDate(p.proposedEpoch)}</td><td>${p.deposit != null ? adaCell(p.deposit) : "—"}</td><td>${tally(p.tally) || "—"}</td><td class="muted">${p.tally ? `${p.tally.yes} yes, ${p.tally.no} no` : "—"}</td></tr>`).join("") || `<tr><td colspan="6">${emptyBox("No proposals match")}</td></tr>`;
    const top = gov.dreps[0] ? gov.dreps[0].power : 1;
    $("#govDrepTable tbody").innerHTML = gov.dreps.slice(0, 50).map((d, i) => `<tr><td class="muted">${i + 1}</td><td><a href="https://cardanoscan.io/drep/${encodeURIComponent(d.id)}" target="_blank" rel="noopener">${esc(d.name || fmt.hexShort(d.id, 11))}</a></td><td>${adaCell(d.power)}${bar((d.power / top) * 100)}</td><td>${d.active ? '<span class="up">Active</span>' : '<span class="muted">Inactive</span>'}</td></tr>`).join("");
  }

  /* ——— Midnight ——— */
  function renderMidnight() {
    updateMidnight(); updateDustCalc(); paintRedemption(); paintNetwork();
    $("#dustNote").textContent = ND.MIDNIGHT.generationNote; $("#bridgeNote").textContent = ND.MIDNIGHT.bridgeNote;
    drawPrice("#nightDeepChart", ND.getToken("NIGHT"), ranges.nightRange);
  }
  function updateMidnight() {
    const n = ND.getToken("NIGHT");
    $("#nightStats").innerHTML = n ? fig("NIGHT price", fmt.price(n), fmt.pct(n.ch24) + " in 24 hours", n.ch24) + fig("Market cap", fmt.usd(n.mcap), n.rank ? "Rank " + n.rank : "") + fig("Fully diluted", fmt.usd(n.fdv), "") + fig("Volume 24h", fmt.usd(n.vol), "") + fig("7 days", fmt.pct(n.ch7d), "", n.ch7d)
      : ND._marketsTried ? emptyBox("NIGHT price unavailable", "It is retried every minute.") : skelFigs(5);
  }
  async function paintNetwork() {
    const snap = await LIVE.midnightNetwork(), o = snap && snap.overview;
    if (!o) { $("#mnNetStats").innerHTML = emptyBox("No saved network figures"); return; }
    $("#mnNetSource").textContent = `Saved ${fmt.date(snap.fetchedAt)}, not live`;
    const n = (v) => (v == null ? "—" : fmt.num(Number(v)));
    $("#mnNetStats").innerHTML = fig("Blocks", n(o.blocks)) + fig("Transactions a second", o.tps != null ? Number(o.tps).toFixed(2) : "—") + fig("Shielded", o.shieldedRatio != null ? (o.shieldedRatio * 100).toFixed(0) + "%" : "—") + fig("Block time", o.avgBlockTime != null ? numText(o.avgBlockTime) + "s" : "—") + fig("Contract calls", n(o.contractCalls)) + fig("Committee", numText(o.committeeSize));
  }
  /* Dates and phase logic live in ND.REDEEM / ND.redeemPhase / ND.thawSchedule
     (js/data.js, unit-tested). The calculator only uses what the visitor types:
     there is no per-address claim API, and the page never pretends to one. */
  function paintRedemption() {
    const R = ND.REDEEM, now = Date.now(), ph = ND.redeemPhase(now), days = (t) => Math.max(0, Math.ceil((t - now) / 86400e3)) + " days";
    $("#redeemPhase").textContent = ph === "thaw" ? "Final thaw window, open to the end of Dec 4, 2026 UTC" : ph === "grace" ? "Grace period: the portal is open to the end of Mar 4, 2027 UTC" : "The portal's grace period has ended";
    $("#redeemStats").innerHTML = (ph === "thaw" ? fig("Thawing ends in", days(R.thawEnd), "At the end of Dec 4, 2026 UTC") : ph === "grace" ? fig("Time left to redeem", days(R.graceEnd), "To the end of Mar 4, 2027 UTC", -1) : fig("Portal", "Closed", "Check the official site for what follows")) +
      fig("Thaws finished", ph === "thaw" ? "3 of 4" : "4 of 4", "Each released 25%") + fig("Last thaw window", "Thaw 4", R.windows[3][1]);
    const a = $("#redeemAlloc"), f = $("#redeemFirst");
    try { a.value = a.value || localStorage.getItem("nd.redeem.alloc") || ""; f.value = f.value || localStorage.getItem("nd.redeem.first") || ""; } catch (_) {}
    paintRedeemTable();
  }
  function paintRedeemTable() {
    const rows = ND.thawSchedule(parseFloat($("#redeemAlloc").value), $("#redeemFirst").value), now = Date.now();
    $("#redeemTable tbody").innerHTML = rows ? rows.map((r) => `<tr><td>${r.n} of 4</td><td>${new Date(r.at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}</td><td>${(Math.round(r.amount * 100) / 100).toLocaleString()} NIGHT</td><td>${r.at <= now ? '<span class="up">Thawed</span>' : '<span class="muted">Upcoming</span>'}</td></tr>`).join("")
      : `<tr><td colspan="4">${emptyBox("Enter your allocation and first thaw date", "Your schedule appears here.")}</td></tr>`;
  }
  function updateDustCalc() {
    const held = Number($("#nightHoldings").value || 0), factor = Number(Number($("#genFactor").value || 0).toFixed(4)), el = $("#dustResult");
    if (!(held >= 0) || !(factor >= 0)) { el.textContent = "Enter a NIGHT amount and rate of zero or more."; return; }
    const n = (v) => v.toLocaleString(undefined, { maximumFractionDigits: 2 });
    el.innerHTML = `<strong>${n(held * ND.MIDNIGHT.dustPerNightMax)} DUST</strong> at most, 5 for each NIGHT<br><strong>${n(held * factor)} DUST</strong> a day until the cap (~7 days)<br><span class="muted">Generation stops at 5 DUST per NIGHT after about 7 days, then holds until the NIGHT is spent. The default rate follows Midnight's ledger parameters.</span>`;
  }

  /* ——— Watchlist ——— */
  function renderWatchlist() {
    const list = [...watch].map(ND.getToken).filter(Boolean);
    ND.refreshQuotes(list).then((did) => { if (did && currentRoute === "watchlist") renderWatchlist(); });
    scene();
    $("#watchEmpty").style.display = list.length ? "none" : "block";
    $("#watchTable").hidden = !list.length;
    $("#watchTable tbody").innerHTML = list.map((t) => `<tr data-go="${tokenHref(t)}"><td>${star(t)}</td><td><a class="token-cell" href="${tokenHref(t)}">${icon(t, 1)}<span class="token-meta"><strong>${esc(t.ticker)}</strong><span>${esc(t.name)}</span></span></a></td><td>${fmt.price(t)}</td><td class="${chClass(t.ch24)}">${fmt.pct(t.ch24)}</td><td>${fmt.usd(t.vol)}</td><td>${fmt.usd(t.mcap)}</td><td>${NDCharts.spark(t.spark)}</td></tr>`).join("");
  }

  /* ——— Portfolio ——— */
  const trackForm = (id, label) => `<form class="row-flex" id="${id}"><input class="input" name="addr" aria-label="Cardano address to track" placeholder="addr1… or stake1…" autocomplete="off" spellcheck="false" required><button class="btn" type="submit">${label}</button></form>`;
  function paintConnect() {
    const s = WALLET.state, b = $("#connectBtn");
    b.firstElementChild.innerHTML = s.connected ? esc(WALLET.shortAddr(s.address)) : "Connect<span> wallet</span>";
    b.setAttribute("aria-label", s.connected ? `${s.providerName} connected. Open your portfolio` : "Connect wallet");
  }
  const WALLET_UI = {
    render() {
      paintConnect();
      const s = WALLET.state, dash = $("#pfDash"), con = $("#pfConnect");
      const has = s.connected || s.watchOnly.length;
      this.watch();
      dash.style.display = has && !s.error && (s.updatedAt || s.loading) ? "block" : "none";
      con.innerHTML = "";
      if (!has) { this.connect(con); return; }
      if (s.loading) { $("#pfStats").innerHTML = skelFigs(4); $("#pf-tokens").innerHTML = skel(6, 34); return; }
      if (s.error) {
        con.innerHTML = `<div class="panel">${emptyBox("Balances couldn't load", s.error, "wallet")}</div><div class="panel"><div id="pfFix"></div></div>`;
        this.wallets($("#pfFix")); return;
      }
      if (!s.updatedAt) { RETRY.wallet(); return; }
      this.dash(s);
    },
    /* Wallets add themselves to the page late, so keep looking while the list is open. */
    watch() {
      clearTimeout(this.timer);
      const s = WALLET.state, seen = WALLET.providers().length;
      if (s.connected || s.asking) return;
      let left = 20;
      const look = () => {
        if (currentRoute !== "portfolio" || s.connected || s.asking) return;
        if (WALLET.providers().length !== seen) { if (!$("#pfConnect input:focus")) this.render(); return; }
        if (left--) this.timer = setTimeout(look, 500);
      };
      this.timer = setTimeout(look, 500);
    },
    async run(job, ok) {
      this.busy = true;
      try { const p = job(); this.render(); await p; if (ok && !WALLET.state.error) toast(ok); } catch (e) { toast((e && e.message) || "That didn't work"); }
      if (currentRoute === "portfolio") this.render(); else if (currentRoute === "overview") renderPfMini();
    },
    connect(con) {
      const provs = WALLET.providers(), asking = WALLET.state.asking, phone = matchMedia("(hover: none)").matches;
      con.innerHTML = `<div class="grid two"><section class="panel"><div class="panel-head"><h2>Connect a wallet</h2></div><p class="muted">NightDream only asks to see your public address. It never asks you to sign.</p>${provs.length ? `<div class="wallet-grid">${provs.map((p) => `<button class="wallet-card${asking === p.key ? " asking" : ""}" data-wallet="${esc(p.key)}" type="button"${asking ? " disabled" : ""}>${safeImg(p.icon) ? `<img src="${esc(safeImg(p.icon))}" alt="">` : letter(p.name, "token-avatar")}<strong>${esc(p.name)}</strong>${asking === p.key ? `<small>Approve in your wallet</small>` : ""}</button>`).join("")}</div>`
        : `<div class="empty"><strong>No Cardano wallet found in this browser</strong>${phone ? "On a phone, open nightdream.xyz inside your wallet app if it has a browser, or track an address." : "Install one, or track an address instead."}<div class="install-row">${Object.entries(WALLET.INSTALL).map(([k, u]) => out(u, k)).join("")}</div></div>`}</section>
        <section class="panel"><div class="panel-head"><h2>Track any address</h2></div><p class="muted">Paste an address to see its balance without connecting. It is saved only in this browser.</p>${trackForm("trackForm", "Track address")}</section></div>`;
    },
    wallets(el) {
      const s = WALLET.state;
      const more = !s.connected && WALLET.providers();
      el.innerHTML = (more && more.length ? `<div class="wallet-grid" style="margin:0 0 14px">${more.map((p) => `<button class="wallet-card" data-wallet="${esc(p.key)}" type="button"><strong>Connect ${esc(p.name)}</strong></button>`).join("")}</div>` : "") + (s.connected ? `<div class="list-row"><span><strong>${esc(s.providerName)}</strong><br><span class="muted">${esc(WALLET.shortAddr(s.address))}</span></span><button class="btn btn-sm" type="button" data-disconnect>Disconnect</button></div>` : "") +
        s.watchOnly.map((w) => `<div class="list-row"><span><strong>Tracked address</strong><br><span class="muted">${esc(WALLET.shortAddr(w))}</span></span><button class="btn btn-sm" type="button" data-untrack="${esc(w)}">Remove</button></div>`).join("") + trackForm("trackForm2", "Track another");
    },
    dash(s) {
      const moved = s.positions.filter((p) => p.ch24 != null && p.value > 0).sort((a, b) => b.ch24 - a.ch24), best = moved[0], worst = moved[moved.length - 1];
      const day = moved.reduce((sum, p) => sum + (p.value - p.value / (1 + p.ch24 / 100)), 0);
      $("#pfStats").innerHTML = fig("Net worth", fmt.usd(s.totalUsd), "Updated " + fmt.timeAgo(s.updatedAt)) + fig("Change 24h", (day < 0 ? "−" : "+") + fmt.usd(Math.abs(day)), "On tokens with a 24h price", day) + (best ? fig("Best today", esc(best.ticker), fmt.pct(best.ch24), best.ch24) : "") + (worst && worst !== best ? fig("Worst today", esc(worst.ticker), fmt.pct(worst.ch24), worst.ch24) : "") + fig("Holdings", `${s.positions.length} tokens`, `${s.nfts.length} NFTs`);
      const priced = s.positions.filter((p) => p.value > 0), rest = priced.slice(7).reduce((a, p) => a + p.value, 0);
      $("#pfAllocChart").closest("section, .panel").hidden = !priced.length; // an empty wallet has no split to draw
      requestAnimationFrame(() => legend("#pfAllocChart", "#pfAllocLegend", priced.slice(0, 7).map((p) => ({ label: p.ticker, v: p.value })).concat(rest ? [{ label: "Others", v: rest }] : []), "Portfolio allocation"));
      $("#pf-tokens").innerHTML = (s.source === "wallet" ? `<p class="note" style="margin:0 0 12px">The balance service didn't answer, so this comes straight from your wallet.</p>` : "") + `<div class="table-wrap"><table class="data-table"><thead><tr><th>Token</th><th class="num">Amount</th><th class="num">Price</th><th class="num">Value</th><th class="num">24h</th></tr></thead><tbody>${s.positions.map((p) => `<tr><td><span class="token-cell">${icon(p, 1)}<span class="token-meta"><strong>${esc(p.ticker)}</strong><span>${esc(p.name)}</span></span></span></td><td class="num">${p.qty.toLocaleString(undefined, { maximumFractionDigits: 4 })}</td><td class="num">${p.price ? fmt.usd(p.price) : "No price"}</td><td class="num">${p.value ? fmt.usd(p.value) : "—"}</td>${pctCell(p.ch24)}</tr>`).join("") || `<tr><td colspan="5">${emptyBox("This wallet is empty")}</td></tr>`}</tbody></table></div>`;
      $("#pf-nfts").innerHTML = s.nfts.length ? `<div class="nft-grid">${s.nfts.slice(0, 60).map((n) => `<div class="nft-card"><div class="nft-art">${esc((n.name || "?").charAt(0).toUpperCase())}</div><div class="nft-name" title="${esc(n.name)}">${esc(n.name)}</div></div>`).join("")}</div>${s.nfts.length > 60 ? `<p class="note">Showing 60 of ${s.nfts.length}.</p>` : ""}` : emptyBox("No NFTs found");
      this.wallets($("#pf-wallets"));
      this.activity();
    },
    /* No free history feed answers browsers, so this points to the explorer. */
    activity() {
      $("#pf-activity").innerHTML = `<p class="muted" style="margin-bottom:12px">Every transaction for these addresses, on Cardanoscan.</p>` + WALLET.sources().map((a) =>
        `<div class="list-row"><span>${esc(WALLET.shortAddr(a))}</span>${out(`https://cardanoscan.io/${a.startsWith("stake1") ? "stakekey" : "address"}/${a}`, "View transactions")}</div>`).join("");
    },
  };
  window.WALLET_UI = WALLET_UI;
  WALLET.state.onconnect = () => { if (currentRoute === "portfolio") WALLET_UI.render(); };
  RETRY.wallet = () => WALLET_UI.run(() => WALLET.refresh());

  /* ——— Search ——— */
  let opener = null;
  const cmdkOpen = () => $("#cmdk").classList.contains("open");
  function openCmdk() {
    if (cmdkOpen()) return;
    opener = document.activeElement;
    $("#cmdk").classList.add("open");
    $("#cmdkInput").value = ""; paintCmdk(""); $("#cmdkInput").focus();
  }
  function closeCmdk() {
    if (!cmdkOpen()) return;
    $("#cmdk").classList.remove("open");
    if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
  }
  function paintCmdk(raw) {
    const q = raw.toLowerCase().trim();
    const pages = $$(".nav-item").map((a) => ({ label: a.textContent, hint: "Page", hash: a.getAttribute("href") })).filter((p) => !q || p.label.toLowerCase().includes(q));
    const score = (t) => { const k = t.ticker.toLowerCase(); return (k === q ? 0 : k.startsWith(q) ? 1 : t.name.toLowerCase().startsWith(q) ? 2 : 3) + (t.verified ? 0 : 4); };
    const toks = ND.TOKENS.filter((t) => !q || t.ticker.toLowerCase().includes(q) || t.name.toLowerCase().includes(q) || (q.length > 5 && t.unit.includes(q)));
    if (q) toks.sort((a, b) => score(a) - score(b) || (b.mcap || 0) - (a.mcap || 0));
    const items = [...(q ? [] : pages), ...toks.slice(0, 24).map((t) => ({ label: `${t.ticker}: ${t.name}`, hint: t.verified ? fmt.price(t) : "Unverified", hash: tokenHref(t) })), ...(q ? pages : [])];
    $("#cmdkList").innerHTML = items.map((i, n) => `<div class="cmdk-item" role="option" id="cmdk-${n}" data-hash="${esc(i.hash)}"><span>${esc(i.label)}</span><span class="hint">${esc(i.hint)}</span></div>`).join("") || `<div class="cmdk-empty">Nothing matches</div>`;
    pickCmdk(0);
  }
  function pickCmdk(n) {
    const items = $$(".cmdk-item");
    items.forEach((x, i) => { x.classList.toggle("active", i === n); x.setAttribute("aria-selected", String(i === n)); });
    if (items[n]) { $("#cmdkInput").setAttribute("aria-activedescendant", "cmdk-" + n); items[n].scrollIntoView({ block: "nearest" }); } else $("#cmdkInput").removeAttribute("aria-activedescendant");
  }

  /* ——— Events ——— */
  function closeSidebar() {
    $("#sidebar").classList.remove("open"); $("#sidebarOverlay").classList.remove("show"); $("#menuBtn").setAttribute("aria-expanded", "false");
  }
  function sortable(table, state, paint, asc) {
    const head = $(table + " thead"), go = (e) => {
      const th = e.target.closest("[data-sort]");
      if (!th || (e.type === "keydown" && e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      const k = th.dataset.sort, s = state();
      s.dir = s.key === k ? -s.dir : asc.includes(k) ? 1 : -1; s.key = k;
      paint();
    };
    head.addEventListener("click", go); head.addEventListener("keydown", go);
  }
  function bind() {
    addEventListener("hashchange", () => { closeCmdk(); render(); });
    $("#menuBtn").addEventListener("click", () => {
      const open = $("#sidebar").classList.toggle("open");
      $("#sidebarOverlay").classList.toggle("show", open); $("#menuBtn").setAttribute("aria-expanded", String(open));
    });
    $("#sidebarOverlay").addEventListener("click", closeSidebar);
    $("#connectBtn").addEventListener("click", () => navigate("#portfolio"));
    $("#globalSearch").addEventListener("click", openCmdk); $("#homeSearch").addEventListener("click", openCmdk);
    $("#themeBtn").addEventListener("click", () => setTheme(!dark())); bindHero();
    $$("[data-unit]").forEach((b) => b.addEventListener("click", () => switchUnit(b.dataset.unit)));
    $("#moreBtn").addEventListener("click", () => $("#menuBtn").click());

    document.addEventListener("click", (e) => {
      const b = e.target.closest(".seg-btn"), row = e.target.closest("tr[data-go]");
      if (row && !e.target.closest("a,button")) { location.hash = row.dataset.go; return; }
      if (!b) return;
      const g = b.closest(".seg");
      $$(".seg-btn", g).forEach((x) => x.classList.toggle("active", x === b)); syncToggleAria();
      if (g.id === "chartType") { chartType = b.dataset.ctype; paintTokenChart(); return; }
      ranges[g.id] = b.dataset.range;
      if (g.id === "ovAdaRange") drawHero();
      if (g.id === "nightRange") drawPrice("#nightDeepChart", ND.getToken("NIGHT"), ranges.nightRange);
      if (g.id === "tokenRange") paintTokenChart();
      if (g.id === "tvlRange") loadTvl().then((d) => d && drawTvl(d.history));
    });

    // tokens page
    $("#marketTabs").addEventListener("click", (e) => {
      const tab = e.target.closest("[data-mtab]");
      if (!tab) return;
      $$("#marketTabs .tab").forEach((t) => t.classList.toggle("active", t === tab)); syncToggleAria();
      [sort.key, sort.dir] = TABS[tab.dataset.mtab]; shown = 100; paintTokens();
    });
    ["marketSearch", "marketCat", "watchOnly", "verifiedOnly"].forEach((id) => $("#" + id).addEventListener("input", () => { shown = 100; paintTokens(); }));
    $("#marketMore").addEventListener("click", () => { shown += 100; paintTokens(); });
    sortable("#marketsTable", () => sort, paintTokens, ["ticker"]);
    ["actPool", "actSize", "actSide"].forEach((id) => $("#" + id).addEventListener("change", paintActivity));
    $("#poolSearch").addEventListener("input", paintPools);
    sortable("#poolsTable", () => poolSort, paintPools, ["pair", "dex"]);
    $("#stakeSearch").addEventListener("input", paintStaking);
    sortable("#stakePoolsTable", () => stakeSort, paintStaking, ["pool"]);
    $("#govSearch").addEventListener("input", paintGovernance);

    // portfolio
    $("#pfTabs").addEventListener("click", (e) => {
      const tab = e.target.closest("[data-tab]");
      if (!tab) return;
      $$("#pfTabs .tab").forEach((t) => t.classList.toggle("active", t === tab));
      $$("#portfolio .tab-panel").forEach((p) => p.classList.toggle("active", p.id === "pf-" + tab.dataset.tab)); syncToggleAria();
    });
    $("#portfolio").addEventListener("submit", (e) => {
      e.preventDefault();
      const v = new FormData(e.target).get("addr");
      WALLET_UI.run(() => WALLET.addWatchOnly(v), "Address tracked");
    });
    $("#portfolio").addEventListener("click", (e) => {
      const w = e.target.closest("[data-wallet]"), u = e.target.closest("[data-untrack]");
      if (w) WALLET_UI.run(() => WALLET.connect(w.dataset.wallet), "Wallet connected");
      if (u) WALLET_UI.run(() => WALLET.removeWatchOnly(u.dataset.untrack));
      if (e.target.closest("[data-disconnect]")) WALLET_UI.run(async () => { WALLET.disconnect(); if (WALLET.state.watchOnly.length) await WALLET.refresh(); });
    });

    // Midnight calculators
    $("#nightHoldings").addEventListener("input", updateDustCalc); $("#genFactor").addEventListener("input", updateDustCalc);
    ["redeemAlloc", "redeemFirst"].forEach((id) => $("#" + id).addEventListener("input", () => {
      try { localStorage.setItem("nd.redeem.alloc", $("#redeemAlloc").value); localStorage.setItem("nd.redeem.first", $("#redeemFirst").value); } catch (_) {}
      paintRedeemTable();
    }));

    // search
    $("#cmdk").addEventListener("click", (e) => {
      const it = e.target.closest(".cmdk-item");
      if (it) { closeCmdk(); navigate(it.dataset.hash); } else if (e.target.id === "cmdk") closeCmdk();
    });
    $("#cmdkInput").addEventListener("input", (e) => paintCmdk(e.target.value));
    $("#cmdkInput").addEventListener("keydown", (e) => {
      const items = $$(".cmdk-item"), n = items.findIndex((x) => x.classList.contains("active"));
      if (e.key === "Tab") e.preventDefault(); // the input is the dialog's only stop
      if (e.key === "ArrowDown") { e.preventDefault(); pickCmdk(Math.min(items.length - 1, n + 1)); }
      if (e.key === "ArrowUp") { e.preventDefault(); pickCmdk(Math.max(0, n - 1)); }
      if (e.key === "Enter" && items[n]) { closeCmdk(); navigate(items[n].dataset.hash); }
    });
    addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); cmdkOpen() ? closeCmdk() : openCmdk(); }
      const el = document.activeElement, typing = el && (/^(input|textarea|select)$/i.test(el.tagName) || el.isContentEditable);
      if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); openCmdk(); }
      if (e.key === "Escape") { closeCmdk(); if ($("#sidebar").classList.contains("open")) { closeSidebar(); $("#menuBtn").focus(); } }
    });

    [["#copyTip", "#tipAddr", "ADA"], ["#copyTipBtc", "#tipAddrBtc", "BTC"]].forEach(([b, a, n]) => {
      const go = () => copy($(a).textContent.trim(), n + " tip address copied");
      $(b).addEventListener("click", go); $(a).addEventListener("click", go);
    });
    let rt = 0, lastWidth = innerWidth;
    addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => { if (innerWidth === lastWidth) return; lastWidth = innerWidth; // a phone hiding its address bar is not a resize
      if (currentRoute === "overview") { paintTokenHeat(); drawHero(); } if (currentRoute === "tvl") renderTvl(); }, 200); });
    setInterval(paintFresh, 10e3);
  }

  /* Repaint only what new prices touch, so charts, forms and scroll stay put. */
  function pricesChanged() {
    paintTape(); paintFresh(); scene();
    if (currentRoute === "overview") updateOverview();
    if (currentRoute === "markets") renderMarkets();
    if (currentRoute === "watchlist") renderWatchlist();
    if (currentRoute === "midnight") updateMidnight();
    if (currentRoute === "token" && currentToken) {
      const id = currentToken.id, t = ND.getToken(id);
      if (t) ND.refreshQuotes([t]).then(() => { if (currentRoute === "token" && currentToken && currentToken.id === id) updateToken(ND.getToken(id)); });
    }
  }

  /* ——— Dark mode ——— */
  function dark() { return document.documentElement.dataset.theme === "dark"; }
  function paintTheme() {
    const b = $("#themeBtn"); b.setAttribute("aria-pressed", String(dark())); b.setAttribute("aria-label", dark() ? "Switch to bright" : "Switch to dark");
    $("meta[name=theme-color]").content = dark() ? "#0e0c17" : "#ffffff";
    NDCharts.theme();
  }
  function setTheme(on) {
    try { localStorage.setItem("nd.theme", on ? "dark" : "light"); } catch (_) {}
    const go = () => { if (on) document.documentElement.dataset.theme = "dark"; else delete document.documentElement.dataset.theme; paintTheme(); show(currentRoute); };
    if (document.startViewTransition && !calm.matches) document.startViewTransition(go); else go();
  }
  function paintUnit() {
    $$("[data-unit]").forEach((b) => { const on = b.dataset.unit === ND.unit; b.classList.toggle("active", on); b.setAttribute("aria-pressed", String(on)); });
  }
  function switchUnit(unit) {
    if (unit === ND.unit) return;
    ND.setUnit(unit); paintUnit(); paintTape(); show(currentRoute);
    if (WALLET.state.updatedAt) WALLET.refresh().then(() => { if (currentRoute === "portfolio") WALLET_UI.render(); if (currentRoute === "overview") renderPfMini(); });
  }

  async function boot() {
    const logos = fetch("./assets/logos/colors.json").then((r) => r.json()).then((j) => { LOGOS = j; }).catch(() => {});
    bind(); paintUnit(); paintTheme();
    show(ROUTES[parseHash().route] ? parseHash().route : "overview");
    Trades.seed();
    await Promise.all([ND.loadSaved(), logos]);
    if (ND.TOKENS.length) { paintTape(); show(currentRoute); }
    const had = ND.TOKENS.length;
    /* CoinGecko may make us wait a minute or more. Don't: after three seconds
       the DEX feed supplies the prices, until CoinGecko answers again. */
    const standIn = () => { if (!document.hidden && ND._cg.length && ND.coingeckoStale()) ND.refreshQuotes(ND._cg).then((did) => did && pricesChanged()); };
    setTimeout(standIn, 3000); setInterval(standIn, 60e3);
    await ND.ensureMarkets();
    if (!had) show(currentRoute);
    pricesChanged();
    WALLET.resume().then((did) => { paintConnect(); if (did && currentRoute === "portfolio") WALLET_UI.render(); if (did && currentRoute === "overview") renderPfMini(); });
    let busy = false;
    const refresh = async () => {
      if (busy || document.hidden || Date.now() - ND._marketsAt < 55e3) return;
      busy = true;
      await ND.ensureMarkets(true).catch(() => {});
      busy = false; pricesChanged();
    };
    setInterval(refresh, 60e3);
    document.addEventListener("visibilitychange", refresh);
    // balances and their prices stay current while the portfolio is open
    setInterval(() => {
      const s = WALLET.state;
      if (document.hidden || s.loading || $("#portfolio input:focus") || !s.updatedAt || Date.now() - s.updatedAt < 55e3 || (currentRoute !== "portfolio" && currentRoute !== "overview")) return;
      WALLET.refresh().then(() => { if (currentRoute === "portfolio") WALLET_UI.render(); if (currentRoute === "overview") renderPfMini(); });
    }, 15e3);
  }
  boot();
})();
