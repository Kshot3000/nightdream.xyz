// NightDream checks: run with `npm test` (Node 20+, no dependencies).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");

function loadND() {
  const ctx = { URL };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("js/data.js"), ctx);
  return ctx.ND;
}

test("every JS file parses", () => {
  const files = readdirSync(join(ROOT, "js")).filter((f) => f.endsWith(".js")).map((f) => join(ROOT, "js", f));
  files.push(join(ROOT, "scripts/koios-snapshot.mjs"));
  for (const f of files) execFileSync(process.execPath, ["--check", f]);
});

test("esc() neutralises HTML in feed and on-chain strings", () => {
  const ND = loadND();
  const evil = `<img src=x onerror="alert(1)">'\``;
  const out = ND.esc(evil);
  assert.ok(!/[<>"'`]/.test(out), out);
  assert.equal(ND.esc(null), "");
  assert.equal(ND.esc(42), "42");
});

test("safeUrl() only allows http(s)", () => {
  const ND = loadND();
  assert.equal(ND.safeUrl("javascript:alert(1)"), "");
  assert.equal(ND.safeUrl(" JaVaScRiPt:alert(1)"), "");
  assert.equal(ND.safeUrl("data:text/html,<script>"), "");
  assert.equal(ND.safeUrl("https://minswap.org/x"), "https://minswap.org/x");
  assert.equal(ND.safeUrl(undefined), "https://nightdream.xyz/");
});

test("safeImg() allows https and raster/svg data URIs only", () => {
  const ND = loadND();
  assert.equal(ND.safeImg("javascript:1"), "");
  assert.equal(ND.safeImg("http://insecure.example/a.png"), "");
  assert.equal(ND.safeImg("data:text/html;base64,AAAA"), "");
  assert.ok(ND.safeImg("data:image/png;base64,AAAA"));
  assert.ok(ND.safeImg("https://assets.coingecko.com/a.png"));
});

test("NIGHT redemption phases follow the published schedule", () => {
  const ND = loadND();
  // still thawing at the very end of Dec 4, 2026 UTC
  assert.equal(ND.redeemPhase(Date.UTC(2026, 11, 4, 23, 59)), "thaw");
  // 12:00 UTC on Dec 4 is 6:00 AM CST — still thawing
  assert.equal(ND.redeemPhase(Date.UTC(2026, 11, 4, 12)), "thaw");
  // 00:01 UTC on Dec 5 is 6:01 PM CST on Dec 4 — grace, because we flip at
  // end of Dec 4, 2026 UTC, not at local midnight in Chicago
  assert.equal(ND.redeemPhase(Date.UTC(2026, 11, 5, 0, 1)), "grace");
  assert.equal(ND.redeemPhase(Date.UTC(2027, 2, 4, 23)), "grace");
  assert.equal(ND.redeemPhase(Date.UTC(2027, 2, 5, 0, 1)), "ended");
  // grace period is 90 days after thawing ends
  assert.equal((ND.REDEEM.graceEnd - ND.REDEEM.thawEnd) / 86400000, 90);
  assert.equal(ND.REDEEM.windows[3][1], "Sep 6 – Dec 4, 2026");
});

test("thaw schedule: 4 × 25%, 90 days apart, last thaw by Dec 4, 2026", () => {
  const ND = loadND();
  const rows = ND.thawSchedule(1000, "2025-12-10");
  assert.equal(rows.length, 4);
  rows.forEach((r) => assert.equal(r.amount, 250));
  assert.equal((rows[1].at - rows[0].at) / 86400000, 90);
  // Day-90 schedule (latest first day, Mar 9, 2026) → day 360 = Dec 4, 2026
  const late = ND.thawSchedule(4, "2026-03-09");
  assert.equal(new Date(late[3].at).toISOString().slice(0, 10), "2026-12-04");
  assert.equal(ND.thawSchedule(0, "2026-01-01"), null);
  assert.equal(ND.thawSchedule(10, "not-a-date"), null);
});

test("local assets referenced by index.html exist", () => {
  const html = read("index.html");
  const refs = [...html.matchAll(/(?:src|href)="(\.?\/?(?:assets|css|js|data)\/[^"?#]+)"/g)].map((m) => m[1]);
  assert.ok(refs.length > 5);
  const OPTIONAL = new Set(["./js/config.local.js"]); // gitignored runtime config
  for (const r of refs) if (!OPTIONAL.has(r)) assert.ok(existsSync(join(ROOT, r.replace(/^\.?\//, ""))), `missing ${r}`);
  for (const f of ["CNAME", "ads.txt", ".nojekyll", "LICENSE"]) assert.ok(existsSync(join(ROOT, f)), f);
});

test("no links to retired endpoints or pages", () => {
  const all = ["index.html", "README.md", ...readdirSync(join(ROOT, "js")).map((f) => "js/" + f)].map(read).join("\n");
  assert.ok(!all.includes("nightforge.jp/api/docs"), "NightForge docs page is gone (410)");
  assert.ok(!all.includes("indexer.mainnet.midnight.network"), "Midnight-hosted mainnet indexer retired Oct 9, 2026");
  assert.ok(!all.includes("midnight.gd/how-to-get-night"), "use midnight.gd/redeem");
});

test("snapshot UI never calls stale Midnight data live", () => {
  const app = read("js/app.js");
  assert.ok(!/NightForge · live/.test(app));
  assert.ok(!/\$\{label\} · live/.test(app));
});

test("snapshots parse and carry fetchedAt", () => {
  for (const f of readdirSync(join(ROOT, "data/snapshots")).filter((x) => x.endsWith(".json")).map((x) => x.slice(0, -5))) {
    const j = JSON.parse(read(`data/snapshots/${f}.json`));
    assert.equal(typeof j.fetchedAt, "number", f);
  }
});

test("feed/on-chain strings are escaped before innerHTML (lint)", () => {
  const app = read("js/app.js");
  // Raw ${obj.field} for fields that come from feeds, wallets or chain metadata.
  const risky = /\$\{(?:t|p|n|x|d|w|r|best|worst)\.(?:name|ticker|pair|dex|label|addr|url|image|icon|type|status|error)\}/g;
  const hits = [...app.matchAll(risky)].map((m) => m[0]);
  // the command-palette label is built raw and escaped when rendered (${esc(i.label)})
  const allowed = new Set(["${t.ticker}", "${t.name}"]);
  const bad = hits.filter((h) => !allowed.has(h));
  assert.deepEqual(bad, []);
  assert.ok(!/onerror="/.test(app), "no inline onerror handlers with interpolated data");
  assert.ok(app.includes("${esc(i.label)}"));
});

test("wallet install links are https", () => {
  const w = read("js/wallet.js");
  const block = w.slice(w.indexOf("const INSTALL"), w.indexOf("};", w.indexOf("const INSTALL")));
  for (const m of block.matchAll(/"(https?:[^"]+)"/g)) assert.ok(m[1].startsWith("https://"), m[1]);
});

// ---- CoinGecko key handling (js/live.js) ----
function loadLive(config, respond) {
  const calls = [];
  const ctx = {
    URL, AbortController, setTimeout, clearTimeout, console,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: async (url) => {
      calls.push(String(url));
      const res = respond(String(url), calls.length);
      return { ok: res.status === 200, status: res.status, json: async () => res.body };
    },
  };
  ctx.window = ctx;
  if (config) ctx.ND_CONFIG = config;
  vm.createContext(ctx);
  vm.runInContext(read("js/live.js"), ctx);
  return { LIVE: ctx.LIVE, calls };
}
const cgOk = { status: 200, body: { cardano: { usd: 0.5, usd_24h_change: 1 } } };
const minswapDown = { status: 503, body: null };

test("no CoinGecko key is committed in js/", () => {
  for (const f of readdirSync(join(ROOT, "js")).filter((f) => f.endsWith(".js") && f !== "config.local.js")) {
    assert.ok(!/CG-[A-Za-z0-9]{12,}/.test(read("js/" + f)), `key-like string in js/${f}`);
  }
  assert.ok(!existsSync(join(ROOT, "js/config.local.js")) || read(".gitignore").includes("js/config.local.js"));
});

test("CoinGecko requests are keyless by default", async () => {
  const { LIVE, calls } = loadLive(null, (u) => (u.includes("coingecko") ? cgOk : minswapDown));
  assert.equal((await LIVE.adaPrice()).price, 0.5);
  const cg = calls.filter((u) => u.includes("coingecko"));
  assert.equal(cg.length, 1);
  assert.ok(!cg[0].includes("x_cg_demo_api_key"));
});

test("an optional runtime key is appended, and a refused key retries keyless", async () => {
  const key = "CG-abcdefghijklmnop";
  const ok = loadLive({ coingeckoDemoKey: key }, (u) => (u.includes("coingecko") ? cgOk : minswapDown));
  await ok.LIVE.adaPrice();
  assert.ok(ok.calls.some((u) => u.includes("x_cg_demo_api_key=" + key)));

  const bad = loadLive({ coingeckoDemoKey: key }, (u) =>
    !u.includes("coingecko") ? minswapDown : u.includes("x_cg_demo_api_key") ? { status: 401, body: null } : cgOk,
  );
  assert.equal((await bad.LIVE.adaPrice()).price, 0.5);
  const cg = bad.calls.filter((u) => u.includes("coingecko"));
  assert.equal(cg.length, 2);
  assert.ok(!cg[1].includes("x_cg_demo_api_key"));
});

test("a malformed runtime key is ignored", async () => {
  const { LIVE, calls } = loadLive({ coingeckoDemoKey: "x\"&evil=1" }, (u) => (u.includes("coingecko") ? cgOk : minswapDown));
  await LIVE.adaPrice();
  assert.ok(!calls.some((u) => u.includes("evil")));
});

test("numText() renders only finite numbers", () => {
  const ND = loadND();
  assert.equal(ND.numText(6), "6");
  assert.equal(ND.numText("18"), "18");
  assert.equal(ND.numText(0), "0");
  assert.equal(ND.numText(null), "\u2014");
  assert.equal(ND.numText(undefined), "\u2014");
  assert.equal(ND.numText("<img src=x onerror=alert(1)>"), "\u2014");
  assert.equal(ND.numText({ toString: () => "<b>" }), "\u2014");
  assert.equal(ND.numText(NaN), "\u2014");
  assert.equal(ND.numText(Infinity), "\u2014");
  assert.equal(ND.numText("", "n/a"), "n/a");
});

test("decimals and DexScreener txn counts never reach innerHTML raw (lint)", () => {
  const app = read("js/app.js");
  assert.ok(!/\$\{\s*meta\.decimals\b/.test(app) && !/\?\s*meta\.decimals\s*:/.test(app), "raw meta.decimals");
  assert.ok(!/(\$\{|\?|:)\s*p\.(buys|sells)24\b(?!\))/.test(app.replace(/numText\(p\.(buys|sells)24\)/g, "")), "raw buys24/sells24");
});

test("UI countdown labels use end of day UTC", () => {
  const app = read("js/app.js");
  const data = read("js/data.js");
  assert.ok(app.includes("end of Dec 4, 2026 UTC"));
  assert.ok(app.includes("end of Mar 4, 2027 UTC"));
  assert.ok(!data.includes("still Dec 4 somewhere"));
});

test("staking and governance footnotes use snapshot age, not a 6-hour refresh", () => {
  const html = read("index.html");
  const app = read("js/app.js");
  assert.ok(!html.includes("refreshed every 6 hours"));
  assert.ok(!app.includes("refreshed every 6 hours"));
  assert.ok(html.includes('id="stakSnapAge"'));
  assert.ok(html.includes('id="govSnapAge"'));
  assert.ok(app.includes('setSnapshotAge("stakSnapAge"'));
  assert.ok(app.includes('setSnapshotAge("govSnapAge"'));
  assert.ok(app.includes("taken ${fmt.timeAgo(ts)}"));
});

test("default DUST generation factor matches the official rate and cap", () => {
  const ND = loadND();
  const official = 5 / (604815 / 86400);
  assert.equal(ND.MIDNIGHT.dustPerNightMax, 5);
  assert.equal(ND.MIDNIGHT.timeToCapSeconds, 604815);
  assert.equal(ND.MIDNIGHT.genFactor, 0.7143);
  assert.ok(Math.abs(ND.MIDNIGHT.genFactor - official) < 1e-4, official);
  const html = read("index.html");
  assert.match(html, /id="genFactor"[^>]*value="0.7143"/);
  assert.ok(!html.includes("0.0146"));
  assert.ok(!read("js/app.js").includes("0.0146"));
  assert.match(ND.MIDNIGHT.generationNote, /5 DUST/);
  assert.match(ND.MIDNIGHT.generationNote, /about 7 days/);
  const app = read("js/app.js");
  assert.ok(app.includes("until the cap (~7 days)"));
  assert.ok(app.includes("Generation stops at 5 DUST per NIGHT after about 7 days"));
});

test("footer does not list NightForge as a live source", () => {
  const html = read("index.html");
  const footer = html.slice(html.indexOf('<footer'), html.indexOf("</footer>"));
  assert.ok(footer.includes("NightForge snapshot (not live)"));
  assert.ok(!/MinSwap · NightForge</.test(footer));
  assert.ok(!/· NightForge</.test(footer.replace("NightForge snapshot (not live)", "")));
});

test("every local script and stylesheet carries the same cache-bust version", () => {
  const html = read("index.html");
  const refs = [...html.matchAll(/(?:src|href)="\.?\/?((?:js|css)\/[^"?]+)(?:\?v=([^"]+))?"/g)].filter((m) => !m[1].includes("config.local"));
  assert.ok(refs.length >= 9);
  assert.equal(new Set(refs.map((m) => m[2])).size, 1, "one release, one version");
  assert.ok(refs[0][2]);
});

test("footer and README use Tip copy, never Donate, and only the confirmed tip addresses", () => {
  const html = read("index.html");
  const readme = read("README.md");
  const TIP_ADA = "addr1q8hnl6vl5a6k3rw3n5g3jtte696zcl76kfatzv7gpswa9r0dj7fma6klq55y4ffm7tf0em09udnyhuk4ah92pl5x9jpqjae44v";
  const TIP_BTC = "3GnR7TWBXAB3pPztBWpNF4LMNEX5yX8vZK";
  assert.ok(!/donat/i.test(html), "index.html must not say donate");
  assert.ok(!/donat/i.test(readme), "README.md must not say donate");
  assert.ok(html.includes("Tip in ADA"));
  assert.ok(html.includes("Tip in BTC"));
  assert.ok(html.includes('aria-label="Copy ADA tip address"'));
  assert.ok(html.includes('aria-label="Copy BTC tip address"'));
  assert.ok(readme.includes("Tip in ADA"));
  assert.ok(readme.includes("Tip in BTC"));
  const combined = html + "\n" + readme;
  const adaAddrs = combined.match(/addr1[a-z0-9]+/gi) || [];
  assert.ok(adaAddrs.length >= 2, "expected ADA tip address in index.html and README");
  for (const addr of adaAddrs) {
    assert.equal(addr, TIP_ADA, `unexpected ADA address: ${addr}`);
  }
  const btcRe = /\b(bc1[a-zA-Z0-9]{25,}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})\b/g;
  const btcAddrs = combined.match(btcRe) || [];
  assert.ok(btcAddrs.length >= 2, "expected BTC tip address in index.html and README");
  for (const addr of btcAddrs) {
    assert.equal(addr, TIP_BTC, `unexpected BTC address: ${addr}`);
  }
});

// ---- Charts, feeds and wallet decoding ----
function loadCharts() {
  const ctx = { matchMedia: () => ({ matches: true, addEventListener() {} }), addEventListener() {}, document: { addEventListener() {} } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("js/charts.js"), ctx);
  return ctx.NDCharts;
}
test("a chart range is cut by time, not by number of points", () => {
  const { sliceRange } = loadCharts();
  const end = Date.UTC(2026, 11, 31), hour = 3600e3;
  const pts = Array.from({ length: 24 * 30 + 1 }, (_, i) => ({ t: end - (24 * 30 - i) * hour, v: i }));
  const span = (r) => { const s = sliceRange(pts, r); return (s[s.length - 1].t - s[0].t) / hour; };
  assert.ok(Math.abs(span("24H") - 24) <= 1);
  assert.ok(Math.abs(span("7D") - 168) <= 4);
  assert.ok(Math.abs(span("30D") - 720) <= 1);
});
test("treemap tiles fill the box without overlapping", () => {
  const tiles = loadCharts().treemap([9, 5, 3, 2, 1, 1].map((size) => ({ size })), 300, 200);
  assert.ok(Math.abs(tiles.reduce((s, b) => s + b.w * b.h, 0) - 300 * 200) < 300 * 200 * 0.06);
  for (const a of tiles) for (const b of tiles) if (a !== b)
    assert.ok(a.x + a.w <= b.x + 0.01 || b.x + b.w <= a.x + 0.01 || a.y + a.h <= b.y + 0.01 || b.y + b.h <= a.y + 0.01);
});

function loadFull(respond) {
  const calls = [], store = new Map();
  const ctx = {
    URL, AbortController, setTimeout, clearTimeout, console,
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    fetch: async (url, init) => { calls.push(String(url)); const r = respond(String(url), init); return { ok: r.status === 200, status: r.status, json: async () => r.body }; },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ["js/tokens.js", "js/live.js", "js/data.js"]) vm.runInContext(read(f), ctx);
  return { ctx, calls };
}
test("a pool with a few dollars in it cannot claim a market cap", () => {
  const { ctx } = loadFull(() => ({ status: 500, body: null }));
  const row = (n, liq, mcap) => ({ id: n, unit: n, ticker: n, name: n, price: 1, liq, mcap, fdv: mcap });
  ctx.ND._min = [row("fake", 7, 5.8e9), row("thin", 1200, 5.8e9), row("real", 38000, 1.5e7)];
  ctx.ND.mergeTokens();
  assert.deepEqual([...ctx.ND.TOKENS.map((t) => t.mcap)], [null, null, 1.5e7]);
});
test("when CoinGecko refuses, DEX prices stand in for the saved ones", async () => {
  const { ctx } = loadFull((u) => {
    if (u.includes("dexscreener")) return { status: 200, body: decodeURIComponent(u).split("/").pop().split(",").map((address) => ({ baseToken: { address }, priceUsd: "0.05", liquidity: { usd: 5000 }, volume: { h24: 10 }, priceChange: { h24: 2 } })) };
    if (u.includes("ada-price")) return { status: 200, body: { value: { price: 0.2, change_24h: 1 } } };
    return { status: 500, body: null };
  });
  const night = ctx.NDU.TOKENS.find((t) => t.ticker === "NIGHT");
  ctx.ND._cg = [{ id: "ADA", unit: "lovelace", cg: "cardano", price: 0.1 }, { id: "NIGHT", unit: night.policy + night.asset, cg: night.cg, price: 0.04 }];
  ctx.ND._marketsAt = Date.now() - 3600e3;
  assert.equal(await ctx.ND.refreshQuotes(ctx.ND._cg), true);
  assert.equal(ctx.ND.getToken("NIGHT").price, 0.05);
  assert.equal(ctx.ND.getToken("ADA").price, 0.2);
  assert.ok(Date.now() - ctx.ND.priceAt(ctx.ND.getToken("ADA")) < 5000);
});
test("live pool figures replace saved ones by on-chain pool id, and nothing is counted twice", () => {
  const { overlay } = loadFull(() => ({ status: 500, body: null })).ctx.LIVE._;
  const out = overlay([{ pairAddress: "a", pair: "X/ADA", liq: 5, vol24: 1, apr: 3 }, { pairAddress: "b", pair: "Y/ADA", liq: 4, vol24: 2 }], [{ pairAddress: "a", pair: "X / ADA", liq: 9, vol24: 7 }]);
  assert.equal(out.length, 2);
  const sundae = overlay([{ pairAddress: "s1", dex: "SundaeSwap", pair: "NIGHT/ADA", liq: 377, vol24: 1 }], [{ pairAddress: "other", dex: "SundaeSwap", pair: "ADA/NIGHT", liq: 379, vol24: 2 }]);
  assert.equal(sundae.length, 1); assert.equal(sundae[0].vol24, 2);
  assert.equal(out[0].liq, 9); assert.equal(out[0].apr, 3); assert.equal(out[1].liq, 4);
});
test("wallet: the same account is never added up twice", async () => {
  const ctx = { TextDecoder, NDU: { byUnit: {} }, ND: { TOKENS: [], getToken: () => null }, LIVE: { adaPrice: async () => null, walletBalance: async () => ({ ada: 2, assets: [] }), quotes: async () => new Map() } };
  ctx.window = ctx;
  ctx.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  vm.createContext(ctx);
  vm.runInContext(read("js/wallet.js"), ctx);
  const W = ctx.WALLET, stake = "stake1u8ke0ya7at0s22z255al95huahj7xejt7t27mj4ql6rzeqsfy7dg5";
  const base = "addr1q8hnl6vl5a6k3rw3n5g3jtte696zcl76kfatzv7gpswa9r0dj7fma6klq55y4ffm7tf0em09udnyhuk4ah92pl5x9jpqjae44v"; // the site's public tip address
  await W.addWatchOnly(base);
  await W.addWatchOnly(stake);
  assert.equal(W.sources().length, 1);
  assert.equal(W.state.positions[0].qty, 2);
  await assert.rejects(W.addWatchOnly(stake.slice(0, -1) + "x"), /valid/);
  // CIP-30 balance: [2 ADA, { policy: { "AB": 7 } }]
  const bal = W.decodeBalance("821a001e8480a1581c" + "11".repeat(28) + "a142414207");
  assert.equal(bal.lovelace, 2e6);
  assert.equal(bal.units.get("11".repeat(28) + "4142").qty, 7);
});
test("tracked tokens carry their full on-chain name, so prices and pools can be found", () => {
  const { ctx } = loadFull(() => ({ status: 500, body: null }));
  // Optim's O and OADA really have empty names on-chain; Kinka's policy holds no live asset.
  const cut = ctx.NDU.TOKENS.filter((t) => t.policy && !t.asset && !["O", "OADA", "XNK"].includes(t.ticker)).map((t) => t.ticker);
  assert.deepEqual([...cut], []);
});
test("identical requests made together share one call, and a repeat comes from the cache", async () => {
  const { ctx, calls } = loadFull(() => ({ status: 200, body: [{ id: "cardano", name: "Cardano", symbol: "ada", current_price: 0.12 }] }));
  await Promise.all([ctx.LIVE.markets(), ctx.LIVE.markets(), ctx.LIVE.markets()]);
  await ctx.LIVE.markets();
  assert.equal(calls.filter((u) => u.includes("coingecko")).length, 1);
});
test("CoinGecko and GeckoTerminal together stay within five keyless calls a minute", async () => {
  const { ctx, calls } = loadFull(() => ({ status: 200, body: { data: [] } }));
  for (let i = 0; i < 9; i++) ctx.LIVE.trades({ pairAddress: "pool" + i, pair: "A/ADA", dex: "X" });
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(calls.length >= 1 && calls.length <= 5, `${calls.length} calls went out`);
  assert.ok(ctx.LIVE.geckoWait() > 0);
});
test("a copycat ticker never replaces the real token", () => {
  const { ctx } = loadFull(() => ({ status: 500, body: null }));
  const night = ctx.NDU.TOKENS.find((t) => t.ticker === "NIGHT"), unit = night.policy + night.asset;
  const row = (cs, tn, verified) => ctx.LIVE._.shapeMinswapAsset({ asset: { currency_symbol: cs, token_name: tn, is_verified: verified, metadata: { ticker: "NIGHT", name: "Midnight" } }, price: 1, liquidity: 5 });
  ctx.ND._cg = [{ id: "NIGHT", ticker: "NIGHT", name: "Midnight", unit, price: 0.04 }];
  ctx.ND._min = [row("ab".repeat(28), "4e49474854", false), row(night.policy, night.asset, true)];
  ctx.ND.mergeTokens();
  assert.equal(ctx.ND.TOKENS.length, 2);
  assert.equal(ctx.ND.getToken("NIGHT").price, 0.04);
  assert.equal(ctx.ND.getToken("NIGHT").liq, 5);
  assert.equal(ctx.ND.getToken("ab".repeat(28) + "4e49474854").verified, false);
});
test("small prices keep four significant digits", () => {
  const { usd } = loadND().fmt;
  assert.equal(usd(0.12345), "$0.1235");
  assert.equal(usd(0.00004031), "$0.00004031");
  assert.equal(usd(0.000000003329), "$0.0₈3329");
  assert.equal(usd(0), "$0.00");
});
test("app.js only looks up elements that exist", () => {
  const html = read("index.html"), app = read("js/app.js");
  const known = new Set([...(html + app).matchAll(/id="([A-Za-z][\w-]*)"/g)].map((m) => m[1]));
  const used = [...app.matchAll(/\$\$?\("#([A-Za-z][\w-]*)/g)].map((m) => m[1]).filter((id) => !id.endsWith("-"));
  assert.deepEqual([...new Set(used)].filter((id) => !known.has(id) && !/^(tokenRange|chartType|trackForm)/.test(id)), []);
});

/* ——— $ / ₳ switch ——— */
test("ADA mode converts prices, measures moves against ADA and leaves ADA in dollars", () => {
  const { ctx } = loadFull(() => ({ status: 429 }));
  vm.runInContext(`
    ND._cg = [
      { id: "ada", cg: "cardano", ticker: "ADA", unit: "lovelace", price: 0.5, ch1h: 0, ch24: 10, ch7d: 0, spark: [0.4, 0.5], mcap: 1e9, vol: 1e6 },
      { id: "x", cg: "x", ticker: "X", unit: "${"ab".repeat(30)}", price: 1, ch1h: 1, ch24: 10, ch7d: 50, spark: [0.8, 1], mcap: 1e6, vol: 1e3 },
    ]; ND._min = [];
    ND.setUnit("ada");`, ctx);
  const get = (code) => vm.runInContext(code, ctx);
  assert.equal(get("ND.fmt.usd(1)"), "₳2.00");
  assert.equal(get("ND.fmt.dollar(1)"), "$1.00");
  assert.equal(get('ND.fmt.price(ND.getToken("ada"))'), "$0.5000");
  const x = get('ND.getToken("x")');
  assert.ok(Math.abs(x.ch24) < 1e-9, "a token that rose exactly as much as ADA is flat in ADA");
  assert.ok(Math.abs(x.ch7d - 50) < 1e-9);
  assert.deepEqual([...x.spark], [2, 2]);
  get('ND.setUnit("usd")');
  assert.equal(get("ND.fmt.usd(1)"), "$1.00");
  assert.equal(get('ND.getToken("x").ch24'), 10, "switching back restores the stored figures");
});

test("ADA mode falls back to dollars while ADA has no price", () => {
  const { ctx } = loadFull(() => ({ status: 429 }));
  vm.runInContext("ND._cg = []; ND._min = []; ND.setUnit('ada');", ctx);
  assert.equal(vm.runInContext("ND.fmt.usd(3)", ctx), "$3.00");
});

test("the install manifest is valid and its icons exist at the stated size", () => {
  const m = JSON.parse(read("manifest.webmanifest"));
  assert.ok(m.name && m.short_name && m.start_url && m.display === "standalone");
  for (const i of m.icons) {
    const png = readFileSync(join(ROOT, i.src));
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, i.sizes, i.src);
  }
  assert.ok(m.icons.some((i) => i.purpose === "maskable"));
});

/* ——— The swarm behind the pages ——— */
function swarmCtx() {
  const ctx = { matchMedia: () => ({ matches: false }), performance: { now: () => 0 }, Float32Array };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("js/swarm.js"), ctx);
  return ctx.SWARM;
}
test("every page has a swarm shape, and it stays finite and on screen with or without data", () => {
  const S = swarmCtx(), routes = [...read("index.html").matchAll(/data-section="([a-z]+)"/g)].map((m) => m[1]);
  const data = {
    markets: [5, -3, 0, 900, -99], activity: { share: 1, beads: [{ y: 0, buy: true, w: 1 }] }, tvl: [3, 3, 3], dex: [9, 0, 1],
    staking: [{ s: 1, over: true }, { s: 0, over: false }], governance: { yes: 0, no: 4, abstain: 0 }, token: { v: [1, 1], up: true },
  };
  assert.ok(routes.length >= 11);
  for (const r of routes) for (const d of [undefined, null, data[r]]) {
    assert.ok(S.SHAPES[r], r);
    const make = S.SHAPES[r].make(d), R = S.rng(3);
    for (let i = 0; i < 1500; i++) {
      const p = make(R);
      assert.ok(p.length === 4 && p.slice(0, 3).every((v) => Number.isFinite(v) && Math.abs(v) < 2.7) && p[3].every((c) => c >= 0 && c < 2.5), `${r}: ${p}`);
    }
  }
});
test("the governance chamber is coloured by the real split of votes", () => {
  const S = swarmCtx(), make = S.SHAPES.governance.make({ yes: 80, no: 20, abstain: 0 }), R = S.rng(5);
  let yes = 0, no = 0;
  for (let i = 0; i < 6000; i++) { const c = make(R)[3]; if (c[1] > c[0] && c[1] > c[2]) yes++; else if (c[0] > c[1] * 1.6) no++; }
  assert.ok(Math.abs(yes / (yes + no) - 0.8) < 0.03, String(yes / (yes + no)));
});

/* ——— Wallet connection, with a simulated CIP-30 wallet ——— */
function walletCtx(wallet, balance) {
  const store = new Map();
  const ctx = { TextDecoder, setTimeout, clearTimeout, cardano: wallet, NDU: { byUnit: {} }, ND: { TOKENS: [], getToken: () => null, rel: (x) => x }, LIVE: { adaPrice: async () => ({ price: 0.5, ch24: 1 }), walletBalance: balance || (async () => ({ ada: 10, assets: [] })), quotes: async () => new Map() },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) } };
  ctx.window = ctx; vm.createContext(ctx); vm.runInContext(read("js/wallet.js"), ctx);
  return { W: ctx.WALLET, store };
}
function simWallet(over) {
  const pay = "01" + "ab".repeat(56), stake = "e1" + "ab".repeat(28), log = [];
  const api = { getNetworkId: async () => 1, getUsedAddresses: async () => [pay], getUnusedAddresses: async () => [], getRewardAddresses: async () => [stake], getBalance: async () => "1a000f4240",
    signTx: () => { throw new Error("asked to sign"); }, signData: () => { throw new Error("asked to sign"); } };
  return { log, sim: { name: "Sim", isEnabled: async () => true, enable: async () => { log.push("enable"); return api; }, ...over } };
}
test("wallet: connects read-only, asks once however often it is pressed, and disconnects clean", async () => {
  const s = simWallet(), { W, store } = walletCtx({ sim: s.sim, simlegacy: s.sim });
  assert.equal(W.providers().length, 1, "one wallet under two keys is listed once");
  await Promise.all([W.connect("sim"), W.connect("sim")]);
  assert.deepEqual(s.log, ["enable"]);
  assert.equal(W.state.totalUsd, 5);
  assert.match(W.state.address, /^addr1/); assert.match(W.state.stake, /^stake1/);
  W.disconnect();
  assert.equal(W.state.connected, false); assert.equal(W.state.totalUsd, 0); assert.equal(store.size, 0);
});
test("wallet: a refusal is explained in words, and nothing is left half connected", async () => {
  const { W } = walletCtx({ sim: simWallet({ enable: async () => { throw { code: -3, info: "User declined" }; } }).sim });
  await assert.rejects(W.connect("sim"), /declined/);
  assert.equal(W.state.connected, false); assert.equal(W.state.asking, null);
});
test("wallet: disconnecting while balances load leaves nothing behind", async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const { W } = walletCtx({ sim: simWallet().sim }, async () => { await gate; return { ada: 10, assets: [] }; });
  const p = W.connect("sim");
  while (!W.state.connected) await new Promise((r) => setTimeout(r, 1));
  W.disconnect(); release(); await p;
  assert.equal(W.state.positions.length, 0); assert.equal(W.state.updatedAt, 0); assert.equal(W.state.loading, false);
});

test("the moon names its phase and counts down to full", () => {
  const ctx = {}; ctx.window = ctx; vm.createContext(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/moon.js"), "utf8"), ctx);
  const { phaseAt, describe } = ctx.MOON;
  assert.equal(describe(0).name, "New moon"); assert.equal(describe(0.999).name, "New moon");
  assert.equal(describe(0.12).name, "Waxing crescent"); assert.equal(describe(0.37).name, "Waxing gibbous");
  assert.equal(describe(0.5).name, "Full moon"); assert.equal(describe(0.5).lit, 100);
  assert.equal(describe(0.76).name, "Last quarter"); assert.equal(describe(0.9).name, "Waning crescent");
  // full moon of 22 January 2027, 12:17 UTC; the average month can be out by up to about half a day
  assert.ok(Math.abs(phaseAt(Date.UTC(2027, 0, 22, 12, 17)) - 0.5) < 0.025);
  assert.ok(Math.abs(describe(phaseAt(Date.UTC(2027, 0, 1, 2))).full - 21) <= 1);
});

test("the flight leaves no dead scroll when motion is reduced", () => {
  const css = readFileSync(join(ROOT, "css/styles.css"), "utf8"), calm = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
  assert.match(calm, /\.sky-track, \.track \{ height: auto; \}/);
  assert.match(calm, /#chRain, #chTide, \.cue \{ display: none; \}/);
  const html = readFileSync(join(ROOT, "index.html"), "utf8");
  for (const id of ["night", "chOrbit", "orbits", "paths", "chRain", "rocks", "chTide", "tideVal", "tideDate", "tideCh"]) assert.ok(html.includes(`id="${id}"`), id);
});
