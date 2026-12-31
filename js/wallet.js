/* NightDream — CIP-30 wallet connect + live portfolio.
   Discovery via window.cardano (Eternl, Lace, Flint, Vespr, …).
   Balances come from Minswap's aggregator by public address, or straight from
   the connected wallet when that is down. No private keys ever touched. */
window.WALLET = (function () {
  const INSTALL = {
    // nami omitted: namiwallet.io now serves the Lace site (Nami sunset into Lace) — covered below
    eternl: "https://eternl.io",
    lace: "https://www.lace.io",
    flint: "https://chromewebstore.google.com/detail/flint/hnhobjmcibchnmglfbldbfabcgaknlkj",
    vespr: "https://www.vespr.xyz",
    typhon: "https://typhonwallet.io",
    gero: "https://gerowallet.io",
  };

  const ADDR_RE = /^(addr1|stake1)[a-z0-9]{20,120}$/;
  let walletApi = null;

  const state = {
    connected: false, providerKey: null, providerName: null,
    address: null, stake: null, positions: [], nfts: [],
    totalUsd: 0, adaUsd: 0, updatedAt: 0, loading: false, error: null,
    watchOnly: [], // extra bech32 addresses tracked
  };

  /* ——— bech32 (encode only) ——— */
  const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
  function polymod(values) {
    const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
    let chk = 1;
    for (const v of values) {
      const b = chk >> 25;
      chk = ((chk & 0x1ffffff) << 5) ^ v;
      for (let i = 0; i < 5; i++) if ((b >> i) & 1) chk ^= GEN[i];
    }
    return chk;
  }
  function hrpExpand(hrp) {
    const out = [];
    for (const c of hrp) out.push(c.charCodeAt(0) >> 5);
    out.push(0);
    for (const c of hrp) out.push(c.charCodeAt(0) & 31);
    return out;
  }
  function convertBits(data, from, to, pad) {
    let acc = 0, bits = 0;
    const out = [];
    const maxv = (1 << to) - 1;
    for (const v of data) {
      acc = (acc << from) | v;
      bits += from;
      while (bits >= to) { bits -= to; out.push((acc >> bits) & maxv); }
    }
    if (pad) { if (bits > 0) out.push((acc << (to - bits)) & maxv); }
    else if (bits >= from || ((acc << (to - bits)) & maxv)) return null;
    return out;
  }
  function bech32Encode(hrp, hexBytes) {
    const bytes = [];
    for (let i = 0; i < hexBytes.length; i += 2) bytes.push(parseInt(hexBytes.slice(i, i + 2), 16));
    const data = convertBits(bytes, 8, 5, true);
    const chk = polymod(hrpExpand(hrp).concat(data).concat([0, 0, 0, 0, 0, 0])) ^ 1;
    let out = hrp + "1";
    for (const d of data.concat([0, 0, 0, 0, 0, 0].map((_, i) => (chk >> (5 * (5 - i))) & 31))) out += CHARSET[d];
    return out;
  }

  /* Checksum test: catches a mistyped or truncated address before any lookup. */
  function bech32Valid(addr) {
    const i = addr.lastIndexOf("1");
    const data = [...addr.slice(i + 1)].map((c) => CHARSET.indexOf(c));
    return data.length > 6 && !data.includes(-1) && polymod(hrpExpand(addr.slice(0, i)).concat(data)) === 1;
  }

  /* The part two addresses of one wallet share: the stake credential (hex), or
     the whole payload when there is none. */
  function accountKey(addr) {
    const data = [...addr.slice(addr.lastIndexOf("1") + 1, -6)].map((c) => CHARSET.indexOf(c));
    const bytes = convertBits(data, 5, 8, false);
    if (!bytes) return addr;
    const hex = bytes.map((b) => b.toString(16).padStart(2, "0")).join("");
    return bytes.length === 29 || bytes.length === 57 ? hex.slice(-56) : hex;
  }

  /* ——— discovery ——— */
  function providers() {
    const w = window.cardano || {};
    return Object.keys(w)
      .filter((k) => w[k] && typeof w[k].enable === "function")
      .map((k) => ({ key: k, name: w[k].name || k, icon: w[k].icon || null, api: w[k] }));
  }

  function shortAddr(a) {
    return a ? a.slice(0, 12) + "…" + a.slice(-8) : "—";
  }

  /* ——— connect ——— */
  async function connect(key) {
    const w = (window.cardano || {})[key];
    if (!w) throw new Error("not found");
    const api = await w.enable(); // triggers wallet permission popup
    const net = await api.getNetworkId();
    if (net !== 1) throw new Error("Please switch your wallet to Cardano mainnet");
    const used = await api.getUsedAddresses().catch(() => []);
    const unused = await api.getUnusedAddresses().catch(() => []);
    const reward = await api.getRewardAddresses().catch(() => []);
    const payHex = used[0] || unused[0];
    if (!payHex) throw new Error("No addresses returned by wallet");
    const address = bech32Encode("addr", payHex);
    const stake = reward[0] ? bech32Encode("stake", reward[0]) : null;
    walletApi = api;
    state.connected = true;
    state.providerKey = key;
    state.providerName = w.name || key;
    state.address = address;
    state.stake = stake;
    state.error = null;
    try { localStorage.setItem("nd.wallet.provider", key); } catch (_) {}
    await refresh();
    return state;
  }

  function disconnect() {
    walletApi = null; state.updatedAt = 0; state.error = null;
    state.connected = false; state.providerKey = null; state.address = null;
    state.stake = null; state.positions = []; state.nfts = []; state.totalUsd = 0;
    try { localStorage.removeItem("nd.wallet.provider"); } catch (_) {}
  }

  async function addWatchOnly(addr) {
    addr = (addr || "").trim();
    if (!ADDR_RE.test(addr) || !bech32Valid(addr)) throw new Error("Enter a valid addr1… or stake1… address");
    if (!state.watchOnly.includes(addr)) state.watchOnly.push(addr);
    saveWatchOnly();
    await refresh();
  }

  function saveWatchOnly() {
    try { localStorage.setItem("nd.wallet.watchonly", JSON.stringify(state.watchOnly)); } catch (_) {}
  }
  async function removeWatchOnly(addr) {
    state.watchOnly = state.watchOnly.filter((w) => w !== addr);
    saveWatchOnly();
    if (state.connected || state.watchOnly.length) await refresh();
    else { state.positions = []; state.nfts = []; state.totalUsd = 0; state.error = null; state.updatedAt = 0; }
  }

  /* ——— CBOR (decode only) ———
     CIP-30 getBalance() returns a CBOR `value`: either a coin, or
     [coin, { policy: { assetName: quantity } }]. Decoding it here means a
     connected wallet still shows its holdings when the balance feed is down. */
  function decodeBalance(hex) {
    const b = new Uint8Array((hex.match(/../g) || []).map((h) => parseInt(h, 16)));
    let p = 0;
    const toHex = (u) => [...u].map((x) => x.toString(16).padStart(2, "0")).join("");
    function read() {
      if (p >= b.length) throw new Error("truncated CBOR");
      const ib = b[p++], major = ib >> 5, info = ib & 31;
      let n = info, indef = false;
      if (info === 31) indef = true;
      else if (info >= 24) {
        const len = 1 << (info - 24);
        if (len > 8 || p + len > b.length) throw new Error("bad CBOR");
        n = 0;
        for (let i = 0; i < len; i++) n = n * 256 + b[p++];
      }
      const more = (i) => indef ? !(b[p] === 0xff && ++p) : i < n;
      if (major === 0) return n;
      if (major === 1) return -1 - n;
      if (major === 2 || major === 3) {
        if (indef) { let out = ""; while (more()) out += read(); return out; }
        if (p + n > b.length) throw new Error("truncated CBOR");
        const v = toHex(b.subarray(p, p + n)); p += n; return v;
      }
      if (major === 4) { const a = []; for (let i = 0; more(i); i++) a.push(read()); return a; }
      if (major === 5) { const m = []; for (let i = 0; more(i); i++) m.push([read(), read()]); return m; }
      if (major === 6) return read();
      throw new Error("unsupported CBOR");
    }
    const v = read();
    const units = new Map();
    if (typeof v === "number") return { lovelace: v, units };
    for (const [policy, names] of v[1] || [])
      for (const [name, qty] of names) units.set(policy + name, { qty, decimals: null });
    return { lovelace: v[0], units };
  }

  /* ——— portfolio build ——— */
  let refreshing = null;
  function refresh() {
    /* One build at a time; a second caller waits, then rebuilds with the
       current address list. */
    state.loading = true; // set now, so the page never sees a gap before build() starts
    const run = (refreshing || Promise.resolve()).then(build);
    refreshing = run;
    return run;
  }

  /* Accounts to add up. A tracked address that belongs to the connected wallet,
     or to another tracked stake account, is already in that total. */
  function sources() {
    const out = new Map();
    const own = state.stake || state.address;
    if (state.connected && own) out.set(accountKey(own), [own]);
    for (const w of [...state.watchOnly].sort((a, b) => (a.startsWith("stake1") ? 0 : 1) - (b.startsWith("stake1") ? 0 : 1))) {
      const k = accountKey(w), have = out.get(k);
      if (!have) out.set(k, [w]);
      else if (!have[0].startsWith("stake1") && !have.includes(w)) have.push(w); // two addresses of one account
    }
    return [...out.values()].flat();
  }

  async function build() {
    state.loading = true; state.error = null;
    try {
      const ada = await window.LIVE.adaPrice();
      state.adaUsd = ada ? ada.price : 0;
      state.adaCh24 = ada ? window.ND.rel(ada.ch24) : null;
      const list = sources();
      const got = await Promise.all(list.map((a) => window.LIVE.walletBalance(a)));
      const units = new Map(); // unit → { qty, known, … }
      const add = (a) => {
        const e = units.get(a.unit);
        if (e) e.qty += a.qty; else units.set(a.unit, { ...a });
      };
      let coins = 0;
      state.source = "feed";
      if (!got.includes(null)) {
        for (const b of got) { coins += b.ada; b.assets.forEach(add); }
      } else if (state.connected && walletApi && list.length === 1) {
        const bal = decodeBalance(await walletApi.getBalance());
        coins = bal.lovelace / 1e6;
        for (const [unit, v] of bal.units) {
          const info = await window.LIVE.assetInfo(unit), t = window.ND.getToken(unit);
          const dec = (info && info.token_registry_metadata.decimals) ?? (t ? t.decimals : null);
          add({ unit, qty: dec == null ? v.qty : v.qty / Math.pow(10, dec), known: dec != null });
        }
        state.source = "wallet";
      } else throw new Error("The balance service didn't answer. Try again in a moment.");
      await pricePositions(units, coins);
      state.updatedAt = Date.now();
    } catch (e) {
      state.error = (e && e.message) || "Failed to load portfolio";
    } finally {
      state.loading = false;
    }
  }

  /* Hex asset name → readable text, without the CIP-67 label prefix. */
  function assetLabel(unit) {
    let hex = unit.slice(56);
    if (/^0[0-9a-f]{6}0/.test(hex) && hex.length > 8) hex = hex.slice(8);
    try {
      const txt = new TextDecoder("utf-8", { fatal: true })
        .decode(new Uint8Array((hex.match(/../g) || []).map((h) => parseInt(h, 16))));
      if (txt && !/[\u0000-\u001f\u007f]/.test(txt)) return txt;
    } catch (_) {}
    return unit.slice(0, 12) + "…";
  }

  async function pricePositions(units, coins) {
    const positions = [], nfts = [], adaUsd = state.adaUsd;
    if (coins > 0) positions.push({
      unit: "lovelace", ticker: "ADA", name: "Cardano", qty: coins, price: adaUsd, value: coins * adaUsd, ch24: state.adaCh24,
      image: (window.ND.getToken("ADA") || {}).image || null,
    });
    const rows = [...units.values()].filter((v) => v.qty > 0);
    const row = (v) => window.ND.TOKENS.find((t) => t.unit === v.unit);
    const isNft = (v) => !v.known && v.qty === 1 && !window.NDU.byUnit[v.unit];
    /* Known decimals only: without them the amount, and any value, is a guess. */
    const ask = rows.filter((v) => v.known && !(row(v) || {}).cg).map((v) => v.unit).slice(0, 300);
    const live = ask.length ? await window.LIVE.quotes(ask) : new Map();
    for (const v of rows) {
      const t = row(v), uni = window.NDU.byUnit[v.unit], label = (uni && uni.name) || (t && t.name) || v.name || assetLabel(v.unit);
      const out = { unit: v.unit, ticker: (uni && uni.ticker) || (t && t.ticker) || v.ticker || label.slice(0, 12), name: label, qty: v.qty, image: (t && t.image) || v.image || null, ch24: null, price: 0, value: 0 };
      if (isNft(v)) { nfts.push(out); continue; }
      if (v.known) {
        const q = live.get(v.unit);
        /* A pool with almost no liquidity can quote any price, so it must not
           set the value of someone's holdings. */
        if (t && t.cg) { out.price = t.price; out.ch24 = t.ch24; }
        else if (q && q.liq >= 1000) { out.price = q.price; out.ch24 = window.ND.rel(q.ch24); }
        else if (t && t.liq >= 1000) { out.price = t.price; out.ch24 = t.ch24; }
        else if (v.price) out.price = v.price;
        out.value = out.qty * out.price;
      }
      positions.push(out);
    }
    positions.sort((a, b) => b.value - a.value);
    state.positions = positions;
    state.nfts = nfts;
    state.unpriced = positions.filter((p) => !p.price).length;
    state.totalUsd = positions.reduce((s, p) => s + p.value, 0);
  }

  function restore() {
    try {
      const w = JSON.parse(localStorage.getItem("nd.wallet.watchonly") || "[]");
      if (Array.isArray(w)) state.watchOnly = w.filter((a) => typeof a === "string" && ADDR_RE.test(a));
    } catch (_) {}
  }
  restore();

  /* Reload what the visitor had last time. A wallet reconnects only if it says
     this site is still authorised, so no permission popup appears on load. */
  async function resume() {
    let key = null;
    try { key = localStorage.getItem("nd.wallet.provider"); } catch (_) {}
    const w = key && (window.cardano || {})[key];
    if (w && !state.connected) {
      try { if (await w.isEnabled()) { await connect(key); return true; } } catch (_) {}
    }
    if (state.watchOnly.length && !state.updatedAt) { await refresh(); return true; }
    return false;
  }

  return {
    state, providers, connect, disconnect, refresh, addWatchOnly,
    removeWatchOnly, resume, sources, accountKey, decodeBalance, assetLabel, shortAddr, INSTALL,
  };
})();
