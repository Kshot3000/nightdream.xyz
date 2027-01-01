/* NightDream — live data layer.
   Sources:
   - CoinGecko     /api/v3      → prices, mcap, volume, charts, OHLC, metadata
   - GeckoTerminal /api/v2      → DEX pools on Cardano
   - DexScreener                → DEX pairs with buy/sell counts
   - Koios         /api/v1      → on-chain balances, assets, pools, governance
   - MinSwap aggregator         → ADA/USD reference price

   CoinGecko and GeckoTerminal share ONE keyless allowance of roughly 5 calls
   a minute per IP address (docs.coingecko.com/docs/keyless-public-api), so:
   1. the scheduled job saves prices, DEX pools, token facts, stake pools and
      governance into data/snapshots/, which paint first and never cost a call;
   2. live calls go through one queue that stays inside the allowance and backs
      off when refused (a 429 reaches the browser as a network error, because
      it carries no CORS header);
   3. an expired response is kept and reused when a refresh fails.
   Every fetch fails soft → null, and everything keeps its real timestamp. */
window.LIVE = (function () {
  const PRO = !!(window.ND_CONFIG && window.ND_CONFIG.coingeckoPlan === "pro"); // only ever set by the scheduled job
  const CG = `https://${PRO ? "pro-api" : "api"}.coingecko.com/api/v3`;
  /* CoinGecko key: optional, never committed. Requests go keyless to the
     public API by default. A deployer who wants a CoinGecko demo key sets it
     at runtime in js/config.local.js (gitignored; copy js/config.example.js):
       window.ND_CONFIG = { coingeckoDemoKey: "CG-..." };
     It is sent as the x_cg_demo_api_key query param, not a header, because a
     custom header triggers a CORS preflight that CoinGecko's edge rejects.
     Anything served to browsers is public, so only use a free key with no
     billing attached. If a keyed request is refused (bad or revoked key) we
     retry once keyless, and if CoinGecko is unreachable the DexScreener
     fallback feed fills the table. */
  const cgKey = function () {
    const k = window.ND_CONFIG && window.ND_CONFIG.coingeckoDemoKey;
    return typeof k === "string" && /^CG-[A-Za-z0-9]{8,64}$/.test(k) ? k : "";
  };
  const withCgKey = function (url) {
    const k = cgKey();
    return k ? url + (url.indexOf("?") === -1 ? "?" : "&") + (PRO ? "x_cg_pro_api_key=" : "x_cg_demo_api_key=") + encodeURIComponent(k) : url;
  };
  const DEXS = "https://api.dexscreener.com";
  const GT = "https://api.geckoterminal.com/api/v2";
  /* GeckoTerminal reachability flag — same pattern as dexUp. Set by jget so
     the UI can tell a feed outage apart from a token that genuinely has no
     Minswap pools. Starts true so the first render doesn't mislabel a cold
     cache as down. */
  let gtUp = true;
  /* DexScreener reachability flag — set by jget so the UI can tell a feed
     outage apart from a token that genuinely has no pairs. Starts true so
     the first render doesn't mislabel a cold cache as down. */
  let dexUp = true;
  const MINAGG = "https://agg-api.minswap.org/aggregator";
  const MINAPI = "https://api-mainnet-prod.minswap.org/v1";
  const LLAMA = "https://api.llama.fi";
  const MIN1 = 60 * 1000;

  const mem = new Map();
  const LS_PREFIX = "nd.live.v2.";
  const KEEP = 24 * 3600 * 1000; // expired entries stay usable this long

  /* Drop entries past their keep date, and everything from the older cache
     format. Without this localStorage fills up and nothing new can be saved. */
  (function sweep() {
    try {
      const now = Date.now();
      Object.keys(localStorage).filter((k) => k.indexOf("nd.live.") === 0).forEach((k) => {
        let exp = 0;
        try { exp = JSON.parse(localStorage.getItem(k)).exp; } catch (_) {}
        if (k.indexOf(LS_PREFIX) !== 0 || !(exp + KEEP > now)) localStorage.removeItem(k);
      });
    } catch (_) {}
  })();
  function cacheEntry(key) {
    if (mem.has(key)) return mem.get(key);
    try {
      const o = JSON.parse(localStorage.getItem(LS_PREFIX + key));
      if (o && o.exp) { mem.set(key, o); return o; }
    } catch (_) {}
    return null;
  }
  function cacheGet(key) {
    const o = cacheEntry(key);
    return o && o.exp > Date.now() ? o.val : undefined;
  }
  function cacheSet(key, val, ttlMs, memoryOnly) {
    const o = { val, exp: Date.now() + ttlMs };
    mem.set(key, o);
    if (memoryOnly) return;
    try { localStorage.setItem(LS_PREFIX + key, JSON.stringify(o)); } catch (_) {}
  }

  /* ——— CoinGecko + GeckoTerminal allowance ———
     Call times are kept in localStorage so several open tabs share one budget.
     Newest request first: the page being looked at beats one already left. */
  const gecko = {
    queue: [], timer: null, holdUntil: 0,
    max: () => (cgKey() ? 60 : 5),
    times() {
      let t = [];
      try { t = JSON.parse(localStorage.getItem("nd.gecko.calls")) || []; } catch (_) {}
      if (!Array.isArray(t) || !t.length) t = this._t || [];
      return t.filter((x) => x > Date.now() - 60e3 && x <= Date.now());
    },
    wait() {
      const t = this.times();
      const budget = t.length < this.max() ? 0 : t[t.length - this.max()] + 60e3 - Date.now();
      return Math.max(0, budget, this.holdUntil - Date.now());
    },
    slot() {
      return new Promise((resolve) => { this.queue.push(resolve); this.pump(); });
    },
    pump() {
      clearTimeout(this.timer);
      while (this.queue.length) {
        const ms = this.wait();
        if (ms > 0) { this.timer = setTimeout(() => this.pump(), ms + 50); return; }
        this._t = [...this.times(), Date.now()];
        try { localStorage.setItem("nd.gecko.calls", JSON.stringify(this._t)); } catch (_) {}
        this.queue.pop()();
      }
    },
  };

  const inflight = new Map();
  /* Cached GET. Resolves to parsed JSON, or null when every attempt failed and
     no earlier response is still held. */
  function jget(url, ttlMs, opts) {
    const o = opts || {};
    const cached = o.fresh ? undefined : cacheGet(url);
    if (cached !== undefined) return Promise.resolve(cached);
    if (inflight.has(url)) return inflight.get(url);
    const p = load(url, ttlMs, o).finally(() => inflight.delete(url));
    inflight.set(url, p);
    return p;
  }
  async function fetchJson(url, timeout, init) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const r = await fetch(url, { ...init, signal: ctrl.signal });
      if (!r.ok) throw Object.assign(new Error("HTTP " + r.status), { status: r.status });
      return await r.json();
    } finally { clearTimeout(timer); }
  }
  async function load(url, ttlMs, o) {
    const isCg = url.indexOf(CG) === 0, isGt = url.indexOf(GT) === 0, isDs = url.indexOf(DEXS) === 0;
    const limited = isCg || isGt;
    let keyed = isCg && !!cgKey();
    for (let attempt = 0; attempt < (limited ? 3 : 1); attempt++) {
      try {
        if (limited) await gecko.slot();
        const j = await fetchJson(keyed ? withCgKey(url) : url, o.timeout || 20000);
        cacheSet(url, j, ttlMs, o.private);
        if (isDs) dexUp = true;
        if (isGt) gtUp = true;
        return j;
      } catch (e) {
        if (keyed) { keyed = false; continue; } // refused key: go on without it
        /* 429 arrives with no readable status. Any other status is final. */
        if (!limited || (e.status && e.status !== 429)) break;
        gecko.holdUntil = Math.max(gecko.holdUntil, Date.now() + 15e3 * Math.pow(2, attempt));
      }
    }
    if (isDs) dexUp = false;
    if (isGt) gtUp = false;
    const old = cacheEntry(url);
    return old && old.exp + KEEP > Date.now() ? old.val : null;
  }
  async function jpost(url, body, ttlMs) {
    const key = "POST " + url + " " + JSON.stringify(body);
    const cached = cacheGet(key);
    if (cached !== undefined) return cached;
    try {
      const j = await fetchJson(url, 30000, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      cacheSet(key, j, ttlMs);
      return j;
    } catch (e) {
      return null;
    }
  }

  const MIN5 = 5 * 60 * 1000, MIN30 = 30 * 60 * 1000, HOUR6 = 6 * 3600 * 1000;

  /* ——— Token markets (one batched CoinGecko call) ——— */
  let _feed = null; /* "coingecko" | "snapshot" | "dexscreener" */
  let _at = 0;      /* when the rows on screen were actually fetched */
  function marketsUrl() {
    const ids = [...new Set(window.NDU.TOKENS.map((t) => t.cg).concat("cardano"))].join(",");
    return `${CG}/coins/markets?vs_currency=usd&ids=${encodeURIComponent(ids)}` +
      `&order=market_cap_desc&per_page=250&page=1&sparkline=true&price_change_percentage=1h%2C24h%2C7d`;
  }
  function shapeMarket(r) {
    const uni = window.NDU.byCg[r.id];
    const ticker = r.id === "cardano" ? "ADA" : (uni ? uni.ticker : (r.symbol || "").toUpperCase());
    return {
      id: ticker, ticker, name: r.name, cg: r.id,
      policy: uni ? uni.policy : "", asset: uni ? uni.asset : "",
      unit: uni && uni.policy ? uni.policy + uni.asset : (r.id === "cardano" ? "lovelace" : ""),
      price: r.current_price, ch1h: r.price_change_percentage_1h_in_currency,
      ch24: r.price_change_percentage_24h, ch7d: r.price_change_percentage_7d_in_currency,
      mcap: r.market_cap, fdv: r.fully_diluted_valuation, vol: r.total_volume,
      image: r.image, spark: (r.sparkline_in_7d && r.sparkline_in_7d.price) || [],
      sparkEnd: Date.parse(r.last_updated) || null,
      rank: r.market_cap_rank, ath: r.ath, atl: r.atl,
      circ: r.circulating_supply, total: r.total_supply, max: r.max_supply,
      category: categoryFor(r.id),
    };
  }
  async function savedMarkets() {
    const s = await snapshot("data/snapshots/markets.json", { allowStale: true });
    if (!s || !Array.isArray(s.rows) || !s.rows.length) return null;
    _feed = "snapshot"; _at = s.fetchedAt;
    return s.rows.map((r) => ({ ...r, category: categoryFor(r.cg) }));
  }
  /* Live quotes for any on-chain tokens, 30 a call, from DexScreener. It is the
     one full-chain price feed that answers browsers and allows 300 calls a
     minute. The deepest pool sets the price; volume and liquidity are summed. */
  async function quotes(units) {
    const out = new Map(), jobs = [];
    for (let i = 0; i < units.length; i += 30) jobs.push(units.slice(i, i + 30));
    await Promise.all(jobs.map(async (group) => {
      const pairs = await jget(`${DEXS}/tokens/v1/cardano/${group.join(",")}`, MIN1 - 5000);
      const want = new Set(group);
      for (const p of Array.isArray(pairs) ? pairs : []) {
        const unit = p.baseToken && p.baseToken.address, liq = (p.liquidity && p.liquidity.usd) || 0, price = Number(p.priceUsd);
        if (!want.has(unit) || !(price > 0)) continue;
        const q = out.get(unit) || { top: -1, liq: 0, vol: 0 };
        q.liq += liq; q.vol += (p.volume && p.volume.h24) || 0;
        if (liq > q.top) {
          const ch = p.priceChange || {};
          Object.assign(q, {
            top: liq, price, ch1h: ch.h1 == null ? null : Number(ch.h1), ch24: ch.h24 == null ? null : Number(ch.h24),
            mcap: p.marketCap > 0 ? p.marketCap : null, fdv: p.fdv > 0 ? p.fdv : null,
          });
        }
        out.set(unit, q);
      }
    }));
    return out;
  }
  /* Last resort when neither CoinGecko nor a saved file is available. */
  async function dexQuotes() {
    const list = window.NDU.TOKENS.filter((u) => u.policy);
    const found = await quotes(list.map((u) => u.policy + u.asset));
    const blank = { ch1h: null, ch24: null, ch7d: null, mcap: null, fdv: null, vol: null, image: null, spark: [], rank: null, ath: null, atl: null };
    const rows = list.filter((u) => found.has(u.policy + u.asset)).map((u) => {
      const q = found.get(u.policy + u.asset);
      return {
        ...blank, id: u.ticker, ticker: u.ticker, name: u.name, cg: u.cg, policy: u.policy, asset: u.asset, unit: u.policy + u.asset,
        price: q.price, ch1h: q.ch1h, ch24: q.ch24, vol: q.vol, liq: q.liq, mcap: q.mcap, category: categoryFor(u.cg),
      };
    });
    const ada = rows.length ? await adaPrice() : null;
    if (ada) rows.unshift({
      ...blank, id: "ADA", ticker: "ADA", name: "Cardano", cg: "cardano", policy: "", asset: "", unit: "lovelace",
      price: ada.price, ch24: ada.ch24, category: "L1",
    });
    return rows;
  }
  /* Returns rows, or null when nothing newer than what is on screen exists. */
  async function markets(force) {
    const url = marketsUrl();
    const before = cacheEntry(url);
    const raw = await jget(url, MIN1, { fresh: force });
    const entry = cacheEntry(url);
    if (Array.isArray(raw) && raw.length) {
      _feed = "coingecko";
      _at = entry ? entry.exp - MIN1 : Date.now(); // the real fetch time, cached or not
      if (force && entry && before && entry.exp === before.exp) return null; // refresh failed
      return raw.filter((r) => r.current_price > 0).map(shapeMarket);
    }
    if (window.ND && window.ND.TOKENS && window.ND.TOKENS.length) return null;
    const saved = await savedMarkets();
    if (saved) return saved;
    const quotes = await dexQuotes();
    if (!quotes.length) { _feed = null; return null; }
    _feed = "dexscreener"; _at = Date.now();
    return quotes;
  }

  /* ——— Every other Cardano token (Minswap's asset index) ———
     CoinGecko lists under a hundred Cardano tokens; Minswap indexes everything
     that trades. Its API sends no CORS header, so browsers can't read it: the
     scheduled job saves the list, and quotes() above keeps the prices live.
     Anyone can mint a token called NIGHT, so these rows are keyed
     by on-chain unit, never by ticker, and carry Minswap's verified flag. */
  function shapeMinswapAsset(m) {
    const a = m.asset || {}, md = a.metadata || {};
    const unit = String(a.currency_symbol || "") + String(a.token_name || "");
    if (!/^[0-9a-f]{56,120}$/.test(unit) || !(m.price > 0)) return null;
    if (/_LP$|\bLP token\b/i.test(`${md.ticker || ""} ${md.name || ""}`.trim())) return null; // pool shares aren't tokens to list
    const uni = window.NDU.byUnit[unit];
    const num = (v) => (Number.isFinite(v) ? v : null);
    const text = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
    return {
      id: uni ? uni.ticker : unit, ticker: uni ? uni.ticker : text(md.ticker, 12) || text(md.name, 12) || unit.slice(56, 64) || "?",
      name: uni ? uni.name : text(md.name, 60) || text(md.ticker, 60) || "Unnamed token",
      cg: uni ? uni.cg : null, policy: unit.slice(0, 56), asset: unit.slice(56), unit,
      price: m.price, ch1h: num(m.price_change_1h), ch24: num(m.price_change_24h), ch7d: num(m.price_change_7d),
      vol: num(m.volume_24h), liq: num(m.liquidity), mcap: num(m.market_cap) || null, fdv: num(m.fully_diluted) || null,
      circ: num(m.circulating_supply) || null, total: num(m.total_supply) || null, decimals: num(md.decimals),
      image: /^https:\/\//.test(md.logo || "") && md.logo.length < 300 ? md.logo : null, spark: [], rank: null, ath: null, atl: null,
      verified: !!a.is_verified, created: m.created_at || null,
      category: uni ? categoryFor(uni.cg) : (Array.isArray(m.categories) && text(m.categories[0], 24)) || "Token", src: "Minswap",
    };
  }
  async function minswapAssets(pages) {
    const out = [];
    let after;
    for (let i = 0; i < pages; i++) {
      const j = await jpost(`${MINAPI}/assets/metrics`, {
        limit: 100, sort_field: "liquidity", sort_direction: "desc", currency: "usd", filter_small_liquidity: true,
        ...(after ? { search_after: after } : {}),
      }, MIN1);
      if (!j || !Array.isArray(j.asset_metrics)) break;
      out.push(...j.asset_metrics.map(shapeMinswapAsset).filter(Boolean));
      after = j.search_after;
      if (!after || j.asset_metrics.length < 100) break;
    }
    return out;
  }
  async function savedTokens() {
    const s = await snapshot("data/snapshots/tokens.json", { allowStale: true });
    if (!s || !Array.isArray(s.rows)) return null;
    const blank = { cg: null, ch1h: null, ch24: null, ch7d: null, vol: null, liq: null, mcap: null, fdv: null, image: null, spark: [], rank: null, ath: null, atl: null, created: null, decimals: null, src: "Minswap" };
    return { ...s, rows: s.rows.map((r) => ({ ...blank, policy: r.unit.slice(0, 56), asset: r.unit.slice(56), ...r })) };
  }

  const CATS = {
    cardano: "L1", "midnight-3": "Privacy", sundaeswap: "DEX", minswap: "DEX",
    wingriders: "DEX", "muesliswap-milk": "DEX", dexhunter: "DEX", cswap: "DEX",
    usd: "Stable", "usdm-2": "Stable", djed: "Stable", "anzens-usda": "Stable",
    "cicle-xreserve-bridged-usdc-cardano": "Stable", "wanchain-bridged-usdc-cardano": "Stable",
    snek: "Meme", hosky: "Meme", babysnek: "Meme", "charles-the-chad": "Meme", "ada-peepos": "Meme",
    "aada-finance": "Lending", "liqwid-finance": "Lending", "flow-lending": "Lending",
    "indigo-dao-governance-token": "DeFi", "optim-finance": "DeFi", fluidtokens: "DeFi",
    "world-mobile-token": "Infra", iagon: "Infra", "orcfax": "Infra", "nft-maker": "Infra",
    "jpg-store": "NFT", "clay-nation": "NFT",
    cornucopias: "Gaming", "palm-economy": "Gaming",
    "fetch-ai": "AI", "singularitynet": "AI", "rejuve-ai": "AI", talos: "AI", "cardanogpt": "AI", "nunet": "AI",
    "gold-fgld-finest-tokenized-gold": "RWA", "book-2": "RWA",
    meld: "DeFi", "paribus": "DeFi", "genius-yield": "DeFi",
  };
  function categoryFor(cgId) {
    return CATS[cgId] || "Token";
  }

  /* ——— Price charts ——— */
  /* Accepts a range label or a number of days. */
  function rangeDays(r) {
    const map = { "1H": 1, "24H": 1, "7D": 7, "30D": 30, "1Y": 365 };
    return map[r] || (Number(r) > 0 ? Number(r) : 7);
  }
  async function chart(cgId, days, opts = {}) {
    const d = rangeDays(days);
    /* The markets call already carries 7 days of hourly prices, so a 7D chart
       costs no extra call. */
    if (d === 7 && window.ND && window.ND._cg) {
      const t = window.ND._cg.find((x) => x.cg === cgId);
      if (t && t.spark && t.spark.length > 24) {
        const end = t.sparkEnd || _at, step = 7 * 86400e3 / (t.spark.length - 1);
        return t.spark.map((v, i) => ({ t: Math.round(end - (t.spark.length - 1 - i) * step), v }));
      }
    }
    if (d === 365 && !opts.fresh) { const s = await savedHistory(cgId, d); if (s) return s; } // the same daily prices, without a call
    const url = `${CG}/coins/${cgId}/market_chart?vs_currency=usd&days=${d}`;
    const j = await jget(url, MIN5);
    if (!j || !j.prices) return d >= 30 ? savedHistory(cgId, d) : null;
    return j.prices.map((p) => ({ t: p[0], v: p[1] }));
  }
  /* Daily prices the scheduled job saved, for when CoinGecko is turning us away. */
  async function savedHistory(cgId, range) {
    const d = rangeDays(range);
    const s = await snapshot("data/snapshots/history.json", { allowStale: true }), rows = s && s.rows && s.rows[cgId];
    if (!rows) return null;
    const from = Date.now() - (d + 1) * 86400e3, out = rows.filter((p) => p[0] > from).map((p) => ({ t: p[0], v: p[1] }));
    const now = window.ND && window.ND._cg && window.ND._cg.find((x) => x.cg === cgId);
    if (now && now.price) out.push({ t: Date.now(), v: now.price });
    return out.length > 2 ? out : null;
  }
  async function ohlc(cgId, days) {
    const d = rangeDays(days);
    const url = `${CG}/coins/${cgId}/ohlc?vs_currency=usd&days=${d}`;
    const j = await jget(url, MIN5);
    if (!j || !j.length) return null;
    return j.map((c) => ({ t: c[0], o: c[1], h: c[2], l: c[3], c: c[4] }));
  }

  /* Price history for a token CoinGecko does not list, or when it is refusing:
     GeckoTerminal's candles for the token's deepest pool. */
  async function bestPool(unit) {
    const ds = await jget(`${DEXS}/tokens/v1/cardano/${unit}`, MIN5);
    const rows = (Array.isArray(ds) ? ds : []).map((p) => shapeDs(p, unit)).sort((a, b) => b.liq - a.liq);
    if (rows.length) return rows[0].pairAddress;
    const s = await savedDex();
    const own = ((s && s.pairs) || []).filter((p) => p.units && p.units.includes(unit)).sort((a, b) => b.liq - a.liq);
    return own.length ? own[0].pairAddress : null;
  }
  async function unitCandles(unit, range) {
    const pool = await bestPool(unit);
    if (!pool) return null;
    const [frame, step, limit] = { "24H": ["minute", 15, 96], "7D": ["hour", 1, 168], "30D": ["hour", 4, 180], "1Y": ["day", 1, 365] }[range] || ["hour", 1, 168];
    const j = await jget(`${GT}/networks/cardano/pools/${pool}/ohlcv/${frame}?aggregate=${step}&limit=${limit}&currency=usd&token=${unit}`, MIN5);
    const list = j && j.data && j.data.attributes && j.data.attributes.ohlcv_list;
    if (!Array.isArray(list)) return null;
    // quiet pools skip empty candles, so the count alone can reach back too far
    const from = Date.now() - rangeDays(range) * 86400e3 * 1.02;
    const out = list.map((c) => ({ t: c[0] * 1000, o: +c[1], h: +c[2], l: +c[3], c: +c[4], vol: +c[5] || 0 })).filter((c) => c.t >= from && c.c > 0).sort((a, b) => a.t - b.t);
    return out.length > 1 ? out : null;
  }
  async function unitChart(unit, range) {
    const c = await unitCandles(unit, range);
    return c && c.map((x) => ({ t: x.t, v: x.c }));
  }

  /* ——— Coin detail (links, description, supplies) ——— */
  async function detail(cgId) {
    const url = `${CG}/coins/${cgId}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false&sparkline=false`;
    return jget(url, MIN30);
  }

  /* ——— DEX pairs ———
     Both feeds are shaped to one row format. priceUsd is the price of the
     token that was asked for, whichever side of the pair it sits on. */
  function pairSplit(vol, buys, sells) {
    const n = buys + sells;
    return n ? (vol * buys) / n : 0;
  }
  function shapeDs(p, unit) {
    const h24 = (p.txns && p.txns.h24) || {};
    const usd = Number(p.priceUsd), nat = Number(p.priceNative);
    const base = p.baseToken || {}, quote = p.quoteToken || {};
    const isQuote = !!unit && quote.address === unit && base.address !== unit;
    return {
      dex: venueName(p.dexId), pair: `${base.symbol || "?"}/${quote.symbol || "?"}`,
      priceUsd: !(usd > 0) ? null : !isQuote ? usd : nat > 0 ? usd / nat : null,
      liq: (p.liquidity && p.liquidity.usd) || 0, vol24: (p.volume && p.volume.h24) || 0,
      ch24: p.priceChange && p.priceChange.h24 != null ? Number(p.priceChange.h24) : null,
      buys24: h24.buys == null ? null : h24.buys, sells24: h24.sells == null ? null : h24.sells,
      url: p.url, pairAddress: p.pairAddress, src: "DexScreener",
    };
  }
  function shapeGt(p, unit) {
    const a = p.attributes || {}, rel = p.relationships || {};
    const id = (k) => (rel[k] && rel[k].data && rel[k].data.id) || "";
    const isQuote = !!unit && id("quote_token") === "cardano_" + unit;
    const px = Number(isQuote ? a.quote_token_price_usd : a.base_token_price_usd);
    const h24 = (a.transactions && a.transactions.h24) || {};
    const ch = a.price_change_percentage && a.price_change_percentage.h24;
    return {
      dex: venueName(id("dex")),
      pair: String(a.name || "—").replace(/\s*\/\s*/, "/"),
      priceUsd: px > 0 ? px : null,
      liq: Number(a.reserve_in_usd) || 0, vol24: Number(a.volume_usd && a.volume_usd.h24) || 0,
      ch24: ch == null ? null : Number(ch),
      buys24: h24.buys == null ? null : h24.buys, sells24: h24.sells == null ? null : h24.sells,
      url: a.address ? `https://www.geckoterminal.com/cardano/pools/${a.address}` : null,
      pairAddress: a.address || null, src: "GeckoTerminal",
    };
  }
  /* The feeds overlap and name pools differently, so adding them up would count
     a pool twice. Each venue is taken from one feed: whichever sees more
     liquidity there. */
  function mergeFeeds(a, b) {
    const liq = (rows, v) => rows.filter((r) => r.dex === v).reduce((s, r) => s + r.liq, 0);
    const out = [], seen = new Set();
    for (const v of new Set([...a, ...b].map((r) => r.dex))) {
      const from = liq(a, v) >= liq(b, v) ? a : b;
      for (const r of from) {
        const k = r.pairAddress || r.url || r.pair + r.dex;
        if (r.dex !== v || seen.has(k)) continue;
        seen.add(k); out.push(r);
      }
    }
    return out;
  }
  function pairTotals(rows) {
    let buys = 0, sells = 0, buyVol = 0, sellVol = 0, liquidity = 0, vol24 = 0;
    for (const r of rows) {
      liquidity += r.liq; vol24 += r.vol24;
      if (r.buys24 == null || r.sells24 == null) continue; // never invent a split
      const bv = pairSplit(r.vol24, r.buys24, r.sells24);
      buys += r.buys24; sells += r.sells24;
      if (r.buys24 + r.sells24) { buyVol += bv; sellVol += r.vol24 - bv; }
    }
    return { buys, sells, buyVol, sellVol, liquidity, vol24 };
  }
  /* quick: DexScreener alone, which answers at once. GeckoTerminal adds the
     pools it is missing, but may have to wait its turn. */
  async function dexPairsAll(unit, quick) {
    if (!unit || unit === "lovelace") return null;
    const [ds, gt] = await Promise.all([
      jget(`${DEXS}/tokens/v1/cardano/${unit}`, 2 * 60 * 1000),
      quick ? null : jget(`${GT}/networks/cardano/tokens/${unit}/pools`, MIN5),
    ]);
    const a = (Array.isArray(ds) ? ds : []).filter((p) => p.chainId === "cardano").map((p) => shapeDs(p, unit));
    const b = (gt && Array.isArray(gt.data) ? gt.data : []).map((p) => shapeGt(p, unit));
    /* Neither live feed lists every exchange, so start from the saved pools,
       lay live figures over them, and add any pool that is new since. */
    const s = await savedDex(), own = ((s && s.pairs) || []).filter((p) => p.units && p.units.includes(unit));
    const have = new Set(own.flatMap((p) => [p.pairAddress, pairKey(p)]));
    const pairs = overlay(own, [...b, ...a]).concat(mergeFeeds(a, b).filter((p) => !have.has(p.pairAddress) && !have.has(pairKey(p)))).sort((x, y) => y.liq - x.liq);
    return pairs.length ? { pairs, ...pairTotals(pairs) } : null;
  }

  /* DEX board: Minswap's index knows every Cardano pool but only answers the
     scheduled job. The page starts from that saved list and lays live
     DexScreener and GeckoTerminal figures over the pools they cover. */
  function shapeMinswapPool(p) {
    const sym = (a) => {
      if (!a || !a.currency_symbol) return "ADA";
      const uni = window.NDU.byUnit[a.currency_symbol + (a.token_name || "")];
      return uni ? uni.ticker : String((a.metadata && (a.metadata.ticker || a.metadata.name)) || "?").slice(0, 14);
    };
    const unitOf = (a) => (a && a.currency_symbol ? a.currency_symbol + (a.token_name || "") : "lovelace");
    const lp = p.lp_asset || {}, id = String(lp.currency_symbol || "") + String(lp.token_name || "");
    return {
      dex: venueName(p.type), pair: `${sym(p.asset_b)}/${sym(p.asset_a)}`, units: [unitOf(p.asset_a), unitOf(p.asset_b)],
      priceUsd: null, liq: Number(p.liquidity_currency) || 0, vol24: Number(p.volume_24h) || 0, ch24: null,
      apr: Number.isFinite(p.trading_fee_apr) ? p.trading_fee_apr : null, fees24: Number(p.trading_fee_24h) || 0,
      buys24: null, sells24: null, url: null, pairAddress: id || null, src: "Minswap",
    };
  }
  /* "SundaeSwapV3" and "sundaeswap-v3" are the same venue */
  const VENUES = [["minswap", "Minswap"], ["sundae", "SundaeSwap"], ["wingriders", "WingRiders"], ["splash", "Splash"],
    ["spectrum", "Spectrum"], ["vyfi", "VyFi"], ["muesli", "MuesliSwap"], ["cswap", "CSWAP"], ["djed", "Djed"], ["chakra", "Chakra"], ["danogo", "Danogo"]];
  function venueName(raw) {
    const k = String(raw || "").toLowerCase();
    const hit = VENUES.find(([m]) => k.includes(m));
    return hit ? hit[1] : String(raw || "Unknown").slice(0, 24);
  }
  async function minswapPools(pages) {
    const out = [];
    let after;
    for (let i = 0; i < pages; i++) {
      const j = await jpost(`${MINAPI}/pools/metrics`, {
        limit: 100, sort_field: "liquidity", sort_direction: "desc", currency: "usd", ...(after ? { search_after: after } : {}),
      }, MIN5);
      if (!j || !Array.isArray(j.pool_metrics)) break;
      out.push(...j.pool_metrics.map(shapeMinswapPool));
      after = j.search_after;
      if (!after || j.pool_metrics.length < 100) break;
    }
    return out;
  }
  const boardUrl = (page) => `${GT}/networks/cardano/pools?sort=h24_volume_usd_desc&page=${page}`;
  function boardOf(pairs, fetchedAt, saved) {
    const by = new Map();
    for (const p of pairs) {
      const e = by.get(p.dex) || { name: p.dex, vol24: 0, liq: 0, pairs: 0 };
      e.vol24 += p.vol24; e.liq += p.liq; e.pairs++;
      by.set(p.dex, e);
    }
    return {
      pairs: pairs.slice().sort((a, b) => b.vol24 - a.vol24),
      dexes: [...by.values()].sort((a, b) => b.vol24 - a.vol24),
      sources: [...new Set(pairs.map((p) => p.src))], fetchedAt, saved: !!saved,
    };
  }
  async function liveBoard(pages) {
    const units = window.NDU.TOKENS.filter((u) => u.policy).slice(0, 30).map((u) => u.policy + u.asset);
    const [ds, ...gts] = await Promise.all([
      jget(`${DEXS}/tokens/v1/cardano/${units.join(",")}`, MIN1),
      ...Array.from({ length: pages || 1 }, (_, i) => jget(boardUrl(i + 1), MIN5)),
    ]);
    return {
      ds: (Array.isArray(ds) ? ds : []).filter((p) => p.chainId === "cardano").map((p) => shapeDs(p)),
      gt: gts.flatMap((g) => (g && Array.isArray(g.data) ? g.data : [])).map((p) => shapeGt(p)),
    };
  }
  /* For the scheduled job only: a browser can't read Minswap's API. */
  async function fetchBoard(pages) {
    const own = await minswapPools(pages || 1);
    if (own.length) return own;
    const { ds, gt } = await liveBoard(pages);
    return mergeFeeds(ds, gt);
  }
  /* Feeds name most pools by the same on-chain id, but not SundaeSwap's: those
     are matched by exchange, pair and near-equal liquidity. */
  const pairKey = (p) => p.dex + "|" + p.pair.toUpperCase().split("/").map((x) => x.trim()).sort().join("/");
  function overlay(saved, live) {
    const by = new Map(live.filter((p) => p.pairAddress).map((p) => [p.pairAddress, p]));
    const ids = new Set(saved.map((p) => p.pairAddress)), loose = live.filter((p) => !ids.has(p.pairAddress));
    return saved.map((p) => {
      let l = by.get(p.pairAddress);
      if (!l) {
        const i = loose.findIndex((x) => pairKey(x) === pairKey(p) && Math.abs(x.liq - p.liq) < p.liq * 0.1);
        if (i >= 0) l = loose.splice(i, 1)[0];
      }
      return l ? { ...p, liq: l.liq || p.liq, vol24: l.vol24, ch24: l.ch24, buys24: l.buys24, sells24: l.sells24, priceUsd: l.priceUsd, url: l.url, src: l.src, live: true } : p;
    });
  }
  async function dexBoard() {
    const [{ ds, gt }, s] = await Promise.all([liveBoard(1), savedDex()]);
    if (!ds.length && !gt.length) return null;
    if (!s) return boardOf(mergeFeeds(ds, gt), Date.now(), false);
    return { ...boardOf(overlay(s.pairs, [...gt, ...ds]), Date.now(), false), listAt: s.fetchedAt };
  }
  let _dex = null, _dexAt = 0;
  async function savedDex() {
    if (!_dex || Date.now() - _dexAt > MIN5) { _dexAt = Date.now(); _dex = snapshot("data/snapshots/dex.json", { allowStale: true }); }
    const s = await _dex;
    if (!s) _dex = null;
    return s && Array.isArray(s.pairs) && s.pairs.length ? s : null;
  }
  async function savedDexBoard() {
    const s = await savedDex();
    return s ? { ...boardOf(s.pairs, s.fetchedAt, true), listAt: s.fetchedAt } : null;
  }

  /* ——— Live trades (GeckoTerminal) ———
     One call per pool, so the busiest pools are read in turn. */
  function shapeTrade(x, pool) {
    const a = (x && x.attributes) || {}, buy = a.kind === "buy";
    const at = Date.parse(a.block_timestamp);
    if (!at || !/^[0-9a-f]{64}$/i.test(a.tx_hash || "")) return null;
    return {
      id: x.id || a.tx_hash + a.kind + a.from_token_amount, at, buy, pair: pool.pair, dex: pool.dex, tx: a.tx_hash,
      usd: Number(a.volume_in_usd) || 0, amount: Number(buy ? a.to_token_amount : a.from_token_amount) || 0,
      price: Number(buy ? a.price_to_in_usd : a.price_from_in_usd) || null, from: String(a.tx_from_address || ""),
    };
  }
  async function trades(pool) {
    const j = await jget(`${GT}/networks/cardano/pools/${pool.pairAddress}/trades`, 45 * 1000);
    if (!j || !Array.isArray(j.data)) return null;
    return j.data.map((x) => shapeTrade(x, pool)).filter(Boolean).sort((a, b) => b.at - a.at);
  }
  async function savedTrades() {
    const s = await snapshot("data/snapshots/trades.json", { allowStale: true });
    return s && Array.isArray(s.rows) ? s : null;
  }
  /* The pools whose trades are worth following, busiest first. The saved list
     comes first: it leaves the whole call allowance for the trades. */
  async function tradePools(live) {
    const s = live ? null : await savedDex();
    if (s && s.tradePools && s.tradePools.length) return s.tradePools;
    const j = await jget(boardUrl(1), MIN30);
    return j && Array.isArray(j.data) ? j.data.map((p) => shapeGt(p)).filter((p) => p.pairAddress) : [];
  }

  /* ——— TVL (DefiLlama) ——— */
  async function tvl() {
    const saved = await snapshot("data/snapshots/tvl.json", { allowStale: true });
    const j = await jget(`${LLAMA}/v2/historicalChainTvl/Cardano`, MIN30);
    const history = Array.isArray(j) ? j.filter((p) => p && p.date && p.tvl >= 0).map((p) => ({ t: p.date * 1000, v: p.tvl })) : null;
    if (!history && !saved) return null;
    return { ...(saved || { protocols: [], fetchedAt: Date.now() }), history: history || saved.history, liveHistory: !!history };
  }

  /* ——— On-chain facts ———
     Koios sends no CORS header, so a browser can't read it. The scheduled job
     saves decimals, supply and fingerprint for every tracked token. */
  let _assets = null;
  async function assetInfo(unit) {
    if (!_assets) _assets = snapshot("data/snapshots/assets.json", { allowStale: true });
    const s = await _assets;
    if (!s) _assets = null;
    return (s && s.assets && s.assets[unit]) || null;
  }
  /* Everything held by an addr1… address or a whole stake1… account, from
     Minswap's aggregator, which does answer browsers. */
  async function walletBalance(address) {
    const j = await jget(`${MINAGG}/wallet?address=${encodeURIComponent(address)}&amount_in_decimal=true`, 30 * 1000, { private: true });
    if (!j || !Array.isArray(j.balance)) return null;
    const known = (a) => Number.isInteger(a.decimals);
    return {
      ada: Number(j.ada) || 0,
      assets: j.balance.filter((b) => b.asset && b.asset.token_id !== "lovelace").map((b) => ({
        unit: String(b.asset.token_id), qty: Number(b.amount) || 0, known: known(b.asset),
        ticker: b.asset.ticker || null, name: b.asset.project_name || null, image: b.asset.logo || null,
        price: b.asset.is_verified && b.asset.price_by_usd > 0 ? b.asset.price_by_usd : null,
      })),
    };
  }
  /* ——— Same-origin snapshots ———
     A scheduled job (scripts/koios-snapshot.mjs; docs/SNAPSHOTS.md) fetches the
     bulk datasets server-side into data/snapshots/. Past 36 hours a snapshot is
     returned with stale: true so the page can show its real age. */
  const SNAP_MAX_AGE = 36 * 3600 * 1000;
  async function snapshot(path, opts) {
    try {
      const r = await fetch(path, { cache: "no-store" });
      if (!r.ok) return null;
      const j = await r.json();
      if (!j || !j.fetchedAt) return null;
      const stale = Date.now() - j.fetchedAt > SNAP_MAX_AGE;
      if (stale && !(opts && opts.allowStale)) return null;
      return stale ? Object.assign({}, j, { stale: true }) : j;
    } catch { return null; }
  }

  /* ——— Stake pools + governance ———
     Snapshot only. Ranking these means walking every registered pool and DRep,
     which is dozens of Koios calls: right for a scheduled job, wrong for a page. */
  async function koiosPools() {
    const s = await snapshot("data/snapshots/pools.json", { allowStale: true });
    return s && Array.isArray(s.rows) && s.rows.length ? s : null;
  }
  async function koiosGovernance() {
    const s = await snapshot("data/snapshots/governance.json", { allowStale: true });
    return s && Array.isArray(s.proposals) && s.proposals.length ? s : null;
  }

  /* ——— ADA/USD reference ——— */
  async function adaPrice() {
    const row = window.ND && window.ND.getToken && window.ND.getToken("ADA");
    if (row && row.price && Date.now() - _at < 2 * MIN5) return { price: row.price, ch24: row.ch24 };
    const j = await jget(`${MINAGG}/ada-price?currency=usd`, MIN5);
    if (j && j.value && j.value.price) return { price: j.value.price, ch24: j.value.change_24h };
    const s = await jget(`${CG}/simple/price?ids=cardano&vs_currencies=usd&include_24hr_change=true`, MIN5);
    if (s && s.cardano) return { price: s.cardano.usd, ch24: s.cardano.usd_24h_change };
    return null;
  }

  /* ——— Midnight network ———
     Frozen Oct 2026 snapshot: the NightForge API it came from has shut down. */
  async function midnightNetwork() {
    const snap = await snapshot("data/snapshots/midnight.json", { allowStale: true });
    return snap && snap.overview ? snap : null;
  }

  return {
    markets, savedMarkets, marketsAt: () => _at, feed: () => _feed,
    chart, ohlc, detail, rangeDays, geckoWait: () => gecko.wait(),
    minswapAssets, savedTokens, quotes, unitChart, unitCandles, savedHistory, trades, savedTrades, tradePools, tvl,
    dexPairsAll, dexBoard, savedDexBoard, dexUp: () => dexUp, gtUp: () => gtUp,
    assetInfo, walletBalance, koiosPools, koiosGovernance, adaPrice, midnightNetwork,
    // used by scripts/koios-snapshot.mjs and the tests
    _: { marketsUrl, shapeMarket, shapeDs, shapeGt, shapeMinswapAsset, shapeMinswapPool, shapeTrade, mergeFeeds, overlay, fetchBoard, boardUrl, jget },
  };
})();
