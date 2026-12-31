/* NightDream — shared state + formatters. Market data is LIVE (see live.js);
   ND.TOKENS is filled from saved files, then live feeds. No demo figures anywhere. */
window.ND = window.ND || {};

ND.META = {
  live: true,
  network: "Cardano mainnet",
  sources: ["CoinGecko", "Minswap", "GeckoTerminal", "DexScreener", "DefiLlama", "Koios"],
};

/* Midnight economics (documented concepts — model inputs, not market data) */
ND.MIDNIGHT = {
  dustPerNightMax: 5,
  /* Official ledger parameters:
     night_dust_ratio = 5_000_000_000 Specks/Star (5 DUST per NIGHT cap)
     generation_decay_rate = 8_267 Specks/Star/s
     time to cap = 604,815 seconds ≈ 7 days
     daily rate = 5 / (604815 / 86400) ≈ 0.7143 DUST per NIGHT per day
     Sources: https://docs.midnight.network/concepts/dust-architecture
              https://docs.midnight.network/guides/manage-dust
              https://midnight.network/blog/the-mechanics-of-dust-generation-and-decay
     Generation is linear to the cap, then the value stays there until the
     backing NIGHT is spent. */
  genFactor: 0.7143,
  timeToCapSeconds: 604815,
  generationNote: "Each NIGHT can generate up to 5 DUST. At the official rate (about 0.714 DUST per NIGHT per day) generation reaches that cap in about 7 days, then stays there until the backing NIGHT is spent.",
  bridgeNote: "Cardano hosts NIGHT (cNIGHT); registering it lets your Midnight address generate DUST, which pays for shielded transactions. Midnight is opening its token bridge in stages: Cardano to Midnight first, the way back later. Its November 2026 node release includes the first stage, but it stays off until Midnight's governance switches it on, so check midnight.network/faq before moving tokens.",
};

/* ——— Output safety ———
   Token names, tickers, NFT names, pair labels and wallet names come from
   third-party feeds and from on-chain metadata that anyone can mint, so every
   such string is escaped before it is placed into innerHTML, and every
   external link goes through safeUrl (http/https only). */
ND.esc = function (v) {
  return String(v == null ? "" : v)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/`/g, "&#96;");
};
/* Numeric feed field → safe display text: only a finite number is rendered,
   anything else (a string, an object, NaN) becomes the fallback. Keeps
   API-supplied fields like decimals or txn counts out of innerHTML as markup. */
ND.numText = function (v, fallback) {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? String(n) : fallback == null ? "\u2014" : String(fallback);
};
ND.safeUrl = function (u) {
  try {
    const url = new URL(String(u || ""), "https://nightdream.xyz/");
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
  } catch (_) { return ""; }
};
/* Image sources: https URLs and inline raster data: URIs only (wallet icons
   are usually data: URIs; SVG data URIs are allowed because <img> never runs
   their scripts). */
ND.safeImg = function (u) {
  const s = String(u || "");
  if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml)[;,]/i.test(s)) return s;
  const h = ND.safeUrl(s);
  return h.startsWith("https:") ? h : "";
};

/* NIGHT redemption schedule (midnight.gd/redeem, Midnight token guide).
   Thawing ends on Dec 4, 2026; the redemption portal stays open for a
   90-day grace period after that. Official sources give no time of day, so
   these timestamps mark the end of each calendar day in UTC
   (2026-12-05T00:00:00Z and 2027-03-05T00:00:00Z). After 18:00
   America/Chicago on Dec 4 (or Mar 4), a visitor still on that local date
   will already see the next phase. */
ND.REDEEM = {
  thawEnd: Date.UTC(2026, 11, 5),     // end of Dec 4, 2026 UTC
  graceEnd: Date.UTC(2027, 2, 5),     // end of Mar 4, 2027 UTC — 90 days after
  thawDays: 90,
  windows: [
    ["Thaw 1", "Dec 10, 2025 – Mar 9, 2026"],
    ["Thaw 2", "Mar 10 – Jun 7, 2026"],
    ["Thaw 3", "Jun 8 – Sep 5, 2026"],
    ["Thaw 4", "Sep 6 – Dec 4, 2026"],
  ],
};
/* Pure phase function (unit-tested in tests/). */
ND.redeemPhase = function (now) {
  const R = ND.REDEEM;
  if (now < R.thawEnd) return "thaw";
  if (now < R.graceEnd) return "grace";
  return "ended";
};
/* Pure schedule builder: 4 equal tranches, 90 days apart from the first
   thaw date the user reads off the official portal. */
ND.thawSchedule = function (alloc, firstIso) {
  if (!(alloc > 0) || !firstIso || !/^\d{4}-\d{2}-\d{2}$/.test(firstIso)) return null;
  const [y, m, d] = firstIso.split("-").map(Number);
  const t0 = Date.UTC(y, m - 1, d);
  if (Number.isNaN(t0)) return null;
  const out = [];
  for (let i = 0; i < 4; i++) {
    out.push({ n: i + 1, at: t0 + i * ND.REDEEM.thawDays * 86400000, amount: alloc / 4 });
  }
  return out;
};

/* Live token list: CoinGecko rows (curated, richer) first, then every other
   token Minswap indexes. Rows are keyed by on-chain unit, so a copycat with a
   famous ticker can never take over the real token's row. */
ND.TOKENS = [];
ND._marketsAt = 0;
ND._cg = []; ND._min = []; ND._minAt = 0;

ND.mergeTokens = function () {
  /* A thin pool can claim any market cap: one $7 pool priced a token at $5.8B.
     The figure is shown only when real liquidity stands behind it. */
  for (const r of ND._min) if (r.mcap && !(r.liq >= 1000 && r.mcap <= r.liq * 5000)) r.mcap = r.fdv = null;
  const byUnit = new Map(ND._min.map((r) => [r.unit, r]));
  const seen = new Set();
  let rows = ND._cg.map((r) => {
    seen.add(r.unit);
    const m = byUnit.get(r.unit);
    return { ...r, verified: true, liq: m ? m.liq : r.liq == null ? null : r.liq, decimals: m ? m.decimals : null };
  });
  for (const r of ND._min) if (!seen.has(r.unit)) rows.push(r);
  ND.TOKENS = rows = ND.inAda() ? rows.map(ND.versusAda) : rows;
  ND._byId = new Map(rows.map((t) => [t.id, t]));
  return rows;
};
/* Display unit. Every stored figure stays in dollars; fmt.usd() converts as it
   prints. A move "in ADA" is measured against ADA's own move, not relabelled. */
ND.unit = "usd";
try { if (localStorage.getItem("nd.unit") === "ada") ND.unit = "ada"; } catch (_) {}
ND._ada = () => ND._cg.find((r) => r.unit === "lovelace") || null;
ND.inAda = () => { const a = ND.unit === "ada" && ND._ada(); return !!(a && a.price > 0); };
ND.rel = function (ch, key) {
  if (ch == null || !ND.inAda()) return ch;
  const a = ND._ada()[key || "ch24"];
  return a == null ? null : ((1 + ch / 100) / (1 + a / 100) - 1) * 100;
};
ND.versusAda = function (r) {
  if (r.unit === "lovelace") return r;
  const s = ND._ada().spark || [], own = r.spark || [];
  return { ...r, ch1h: ND.rel(r.ch1h, "ch1h"), ch24: ND.rel(r.ch24, "ch24"), ch7d: ND.rel(r.ch7d, "ch7d"),
    spark: own.length > 1 && s.length > 1 ? own.map((v, i) => v / s[Math.round((i / (own.length - 1)) * (s.length - 1))]) : own };
};
ND.setUnit = function (unit) {
  ND.unit = unit === "ada" ? "ada" : "usd";
  try { localStorage.setItem("nd.unit", ND.unit); } catch (_) {}
  ND.mergeTokens();
};
/* Saved files first: they are same-origin, instant and cost no API call. */
ND.loadSaved = async function () {
  const [m, t] = await Promise.all([LIVE.savedMarkets(), LIVE.savedTokens()]);
  if (m && !ND._cg.length) { ND._cg = m; ND._marketsAt = LIVE.marketsAt(); }
  if (t && !ND._min.length) { ND._min = t.rows; ND._minAt = t.fetchedAt; }
  return ND.mergeTokens();
};
ND.ensureMarkets = async function (force) {
  const cg = await LIVE.markets(force);
  ND._marketsTried = true;
  if (cg && cg.length) { ND._cg = cg; ND._marketsAt = LIVE.marketsAt() || Date.now(); }
  ND.mergeTokens();
  ND._marketsError = !ND.TOKENS.length;
  return ND.TOKENS;
};
/* Live prices from the DEX feed: for rows CoinGecko doesn't cover, and for all
   of them while CoinGecko is refusing. Resolves to true when something changed. */
ND.coingeckoStale = () => Date.now() - ND._marketsAt > 5 * 60e3;
ND.refreshQuotes = async function (rows) {
  const now = Date.now(), standIn = ND.coingeckoStale();
  const due = rows.filter((t) => (!t.cg || standIn) && t.unit && !(now - ND._asked.get(t.unit) < 55e3));
  if (!due.length) return false;
  due.forEach((t) => ND._asked.set(t.unit, now));
  const [got, ada] = await Promise.all([
    LIVE.quotes(due.map((t) => t.unit).filter((u) => u !== "lovelace")),
    due.some((t) => t.unit === "lovelace") ? LIVE.adaPrice() : null,
  ]);
  if (!got.size && !ada) return false;
  const at = Date.now();
  const fill = (r) => {
    const q = got.get(r.unit);
    if (!q) return r;
    return { ...r, price: q.price, ch1h: q.ch1h, ch24: q.ch24 == null ? r.ch24 : q.ch24, vol: q.vol, liq: q.liq || r.liq, mcap: q.mcap || r.mcap, fdv: q.fdv || r.fdv, at };
  };
  ND._min = ND._min.map(fill);
  if (standIn && ND.coingeckoStale()) {
    ND._cg = ND._cg.map((r) => {
      if (r.unit === "lovelace") return ada ? { ...r, price: ada.price, ch24: ada.ch24, at } : r;
      const q = got.get(r.unit);
      // off-chain volume and supply figures stay CoinGecko's; a thin pool sets nothing
      return q && q.top >= 1000 ? { ...r, price: q.price, ch1h: q.ch1h, ch24: q.ch24 == null ? r.ch24 : q.ch24, at } : r;
    });
    ND._standInAt = at;
  }
  ND.mergeTokens();
  return true;
};
ND._standInAt = 0;
ND._asked = new Map();
/* When this row's price was read, whichever feed it came from */
ND.priceAt = (t) => Math.max(t.at || 0, t.cg ? ND._marketsAt : ND._minAt);
ND.getToken = function (id) {
  if (!id || !ND._byId) return null;
  const q = String(id);
  return ND._byId.get(q) || ND._byId.get(q.toUpperCase()) || ND.TOKENS.find((t) => t.unit === q || (t.cg && t.cg === q.toLowerCase())) || null;
};

ND.fmt = {
  /* a dollar figure, shown in the visitor's unit */
  usd(n, d) {
    if (n == null || Number.isNaN(n) || !ND.inAda()) return ND.fmt.dollar(n, d);
    return ND.fmt.dollar(n / ND._ada().price, d).replace("$", "₳");
  },
  /* ADA priced in ADA is always 1, so its own price stays in dollars */
  price(t) { return t.unit === "lovelace" ? this.dollar(t.price) : this.usd(t.price); },
  /* always dollars: past values, which today's ADA price would misstate */
  dollar(n, d = 2) {
    if (n == null || Number.isNaN(n)) return "—";
    if (n === 0) return "$0.00";
    if (Math.abs(n) >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
    if (Math.abs(n) >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
    if (Math.abs(n) >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
    if (Math.abs(n) < 1) { // four significant digits, however small the price
      const zeros = -Math.floor(Math.log10(Math.abs(n))) - 1;
      if (zeros < 5) return "$" + n.toFixed(zeros + 4);
      // $0.0₈3329 means eight zeros after the point, then 3329
      const digits = Math.round(Math.abs(n) * Math.pow(10, zeros + 4));
      return (n < 0 ? "-" : "") + "$0.0" + String(zeros).replace(/\d/g, (d) => "₀₁₂₃₄₅₆₇₈₉"[d]) + digits;
    }
    return "$" + Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: d });
  },
  ada(n) {
    if (n == null || Number.isNaN(n)) return "—";
    return Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 }) + " ₳";
  },
  pct(n) {
    if (n == null || Number.isNaN(n)) return "—";
    return (n >= 0 ? "+" : "") + n.toFixed(2) + "%";
  },
  num(n) {
    if (n == null) return "—";
    if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
    if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
    return Number(n).toLocaleString(undefined, { maximumFractionDigits: 0 });
  },
  exactUsd(n) {
    if (n == null || Number.isNaN(n)) return "—";
    return "$" + Number(n).toLocaleString(undefined, { maximumFractionDigits: 20 });
  },
  exactNum(n) {
    if (n == null || Number.isNaN(n)) return "—";
    return Number(n).toLocaleString(undefined, { maximumFractionDigits: 20 });
  },
  // Abbreviated number with the exact value in a title tooltip (no tooltip when identical).
  numx(n) {
    if (n == null || Number.isNaN(n)) return "—";
    const abbr = this.num(n), exact = this.exactNum(n);
    return exact === abbr ? abbr : `<span title="${exact}">${abbr}</span>`;
  },
  // Abbreviated USD with the exact value in a title tooltip (no tooltip when identical).
  usdx(n, d = 2) {
    if (n == null || Number.isNaN(n)) return "—";
    if (n === 0) return this.usd(0);
    const abbr = this.usd(n, d), exact = this.exactUsd(n);
    return exact === abbr ? abbr : `<span title="${exact}">${abbr}</span>`;
  },
  // Price with the exact value in a title tooltip (no tooltip when identical).
  prx(n, d = 4) {
    if (n == null || Number.isNaN(n)) return "—";
    if (n === 0) return this.usd(0);
    const abbr = this.usd(n, d), exact = this.exactUsd(n);
    return exact === abbr ? abbr : `<span title="${exact}">${abbr}</span>`;
  },
  // Estimated model figure (e.g. DUST calc): 2dp under 10K, abbreviated above,
  // exact value in a title tooltip (no tooltip when identical).
  estx(n, d = 2) {
    if (n == null || Number.isNaN(n)) return "—";
    const abbr = Math.abs(n) >= 10000 ? this.num(n)
      : Number(n).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
    const exact = this.exactNum(n);
    return exact === abbr ? abbr : `<span title="${exact}">${abbr}</span>`;
  },
  timeAgo(ts) {
    const t = typeof ts === "number" ? ts : new Date(ts).getTime();
    const d = (Date.now() - t) / 1000;
    if (d < 0) return "just now";
    if (d < 60) return Math.floor(d) + "s ago";
    if (d < 3600) return Math.floor(d / 60) + "m ago";
    if (d < 86400) return Math.floor(d / 3600) + "h ago";
    return Math.floor(d / 86400) + "d ago";
  },
  date(ts) {
    return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  },
  hexShort(h, n = 12) {
    if (!h) return "—";
    return h.length > n * 2 + 1 ? h.slice(0, n) + "…" + h.slice(-n) : h;
  },
};
