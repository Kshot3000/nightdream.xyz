/* NightDream data snapshots — runs server-side on a schedule (docs/SNAPSHOTS.md).
 *
 * The site reads these files same-origin, so a page paints at once and does not
 * spend a visitor's small free CoinGecko allowance. Bulk Koios rankings are
 * only ever built here.
 *
 * Usage: node scripts/koios-snapshot.mjs
 * Optional env: COINGECKO_API_KEY (free demo key, stored as a repository secret)
 * Writes (a failed section keeps its previous file):
 *   data/snapshots/pools.json       top 150 stake pools by active stake
 *   data/snapshots/governance.json  proposals, tallies, DRep leaderboard
 *   data/snapshots/markets.json     CoinGecko rows for the tracked tokens
 *   data/snapshots/tokens.json      every other traded token (Minswap index)
 *   data/snapshots/dex.json         busiest Cardano DEX pools
 *   data/snapshots/trades.json      latest trades in the busiest pools
 *   data/snapshots/tvl.json         value locked, history and per app (DefiLlama)
 *   data/snapshots/assets.json      decimals, supply and fingerprint per token
 *   data/snapshots/midnight.json    frozen historic snapshot (not refreshed)
 */
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { writeFileSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { checkKey } from "./coingecko-key.mjs";
import { validateSnapshot } from "./snapshot-validate.mjs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const KOIOS = "https://api.koios.rest/api/v1";
const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "data", "snapshots");
const SLEEP_MS = 400;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function request(url, init, timeoutMs = 45000, tries = 3) {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) throw new Error(`HTTP ${r.status} ${new URL(url).pathname}`);
      return await r.json();
    } catch (e) {
      if (attempt >= tries) throw e;
      await sleep(3000 * attempt);
    }
  }
}
const getJSON = (url, timeoutMs) => request(url, {}, timeoutMs);
const postJSON = (url, body, timeoutMs) => request(url, {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
}, timeoutMs);

/* Koios returns at most 1,000 rows a call, and says nothing when it cuts a list
   short, so every list has to be walked to its end. */
async function getAll(url) {
  const out = [];
  for (let offset = 0; offset < 50000; offset += 1000) {
    const page = await getJSON(`${url}${url.includes("?") ? "&" : "?"}limit=1000&offset=${offset}`);
    if (!Array.isArray(page)) throw new Error("list endpoint did not return an array");
    out.push(...page);
    if (page.length < 1000) return out;
    await sleep(SLEEP_MS);
  }
  throw new Error("list did not end");
}

/* Free text from pool and proposal metadata: plain, short, single line. */
const clean = (v, max) => {
  const t = typeof v === "string" ? v
    : v && typeof v === "object" && typeof v["@value"] === "string" ? v["@value"] : "";
  return t.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max) || null;
};

function write(name, obj) {
  // Validate before touching a known-good snapshot. The stale snapshot stays
  // in place if the Koios response is empty, truncated or unexpectedly shaped.
  const dataset = name.replace(/\.json$/, "");
  validateSnapshot(dataset, obj);
  mkdirSync(OUT, { recursive: true });
  const destination = join(OUT, name);
  const temporary = join(OUT, `.${name}.${randomUUID()}.tmp`);
  const body = JSON.stringify(obj) + "\n";
  try {
    writeFileSync(temporary, body, { flag: "wx", mode: 0o644 });
    renameSync(temporary, destination);
    console.log(`refreshed ${name} (${(body.length / 1024).toFixed(0)} KB)`);
  } finally {
    rmSync(temporary, { force: true });
  }
}

async function snapshotPools() {
  // active_stake is stored as text, so Koios would sort "99" above "740":
  // read every pool and rank them here.
  const list = await getAll(
    `${KOIOS}/pool_list?select=pool_id_bech32,ticker,margin,active_stake,pool_status,retiring_epoch,pledge,fixed_cost` +
    `&pool_status=eq.registered&active_stake=not.is.null&order=pool_id_bech32`
  );
  const reg = list.filter((p) => p && !p.retiring_epoch).sort((a, b) => Number(b.active_stake) - Number(a.active_stake)).slice(0, 150);
  if (!reg.length) throw new Error("no registered pools");
  const byId = {};
  for (let i = 0; i < reg.length; i += 60) {
    const info = await postJSON(KOIOS + "/pool_info", {
      _pool_bech32_ids: reg.slice(i, i + 60).map((p) => p.pool_id_bech32),
    });
    (Array.isArray(info) ? info : []).forEach((p) => { if (p) byId[p.pool_id_bech32] = p; });
    await sleep(SLEEP_MS);
  }
  const rows = reg.map((p) => {
    const i = byId[p.pool_id_bech32] || {};
    const margin = p.margin != null ? Number(p.margin) : null;
    return {
      ticker: clean(p.ticker, 12) || clean(i.meta_json && i.meta_json.ticker, 12),
      name: clean(i.meta_json && i.meta_json.name, 80),
      poolId: p.pool_id_bech32,
      activeStake: Number(p.active_stake || 0),
      liveStake: Number(i.live_stake || 0) || Number(p.active_stake || 0),
      saturation: i.live_saturation != null ? Number(i.live_saturation) : null,
      margin: margin != null && !Number.isNaN(margin) ? margin : null,
      pledge: Number(p.pledge || 0),
      fixedCost: Number(p.fixed_cost || 0),
      delegators: i.live_delegators != null ? Number(i.live_delegators) : null,
      blocks: i.block_count != null ? Number(i.block_count) : null,
    };
  });
  write("pools.json", { rows, fetchedAt: Date.now() });
}

async function snapshotGovernance() {
  const list = await getJSON(
    `${KOIOS}/proposal_list?select=block_time,proposal_id,proposal_type,proposed_epoch,ratified_epoch,enacted_epoch,expired_epoch,dropped_epoch,expiration,deposit,meta_json&order=block_time.desc&limit=100`
  );
  if (!Array.isArray(list)) throw new Error("proposal_list not an array");
  const statusOf = (p) => p.enacted_epoch != null ? "Enacted"
    : p.ratified_epoch != null ? "Ratified"
    : p.dropped_epoch != null ? "Dropped"
    : p.expired_epoch != null ? "Expired" : "Active";
  const proposals = list.map((p) => ({
    id: p.proposal_id,
    title: clean(p.meta_json && p.meta_json.body && p.meta_json.body.title, 160),
    type: p.proposal_type, status: statusOf(p),
    proposedEpoch: p.proposed_epoch, expiration: p.expiration,
    deposit: p.deposit != null ? Number(p.deposit) : null, tally: null,
  })).sort((a, b) => b.proposedEpoch - a.proposedEpoch);
  const withTally = proposals.filter((p) => p.status === "Active")
    .concat(proposals.filter((p) => p.status !== "Active")).slice(0, 10);
  for (const p of withTally) {
    try {
      const v = await getAll(`${KOIOS}/proposal_votes?_proposal_id=${encodeURIComponent(p.id)}`);
      if (Array.isArray(v)) {
        const tally = { yes: 0, no: 0, abstain: 0, total: v.length };
        for (const x of v) {
          const vote = String(x.vote || "").toLowerCase();
          if (vote === "yes") tally.yes++;
          else if (vote === "no") tally.no++;
          else tally.abstain++;
        }
        p.tally = tally;
      }
    } catch { /* tally stays null — page renders "no votes yet" */ }
    await sleep(SLEEP_MS);
  }
  const dreps = await getAll(`${KOIOS}/drep_list?registered=eq.true`);
  let board = [];
  if (Array.isArray(dreps) && dreps.length) {
    const ids = dreps.map((d) => d.drep_id);
    const infos = [];
    for (let i = 0; i < ids.length; i += 50) {
      const r = await postJSON(KOIOS + "/drep_info", { _drep_ids: ids.slice(i, i + 50) });
      if (Array.isArray(r)) infos.push(...r);
      await sleep(SLEEP_MS);
    }
    board = infos
      .map((d) => ({ id: d.drep_id, power: d.amount != null ? Number(d.amount) : 0, active: d.active }))
      .filter((d) => d.power > 0)
      .sort((a, b) => b.power - a.power)
      .slice(0, 100);
    // names are a courtesy: a failure here must not lose the ranking
    try {
      const names = new Map();
      for (let i = 0; i < board.length; i += 50) {
        const r = await postJSON(KOIOS + "/drep_metadata", { _drep_ids: board.slice(i, i + 50).map((d) => d.id) });
        for (const m of Array.isArray(r) ? r : [])
          names.set(m.drep_id, clean(m.meta_json && m.meta_json.body && m.meta_json.body.givenName, 60));
      }
      board.forEach((d) => { d.name = names.get(d.id) || null; });
    } catch (e) { console.warn("DRep names unavailable:", e.message); }
  }
  write("governance.json", {
    proposals,
    dreps: board,
    drepCount: Array.isArray(dreps) ? dreps.length : 0,
    fetchedAt: Date.now(),
  });
}

/* The browser's own row mapping (js/live.js) is reused, so a saved row and a
   live row can never drift apart. */
function loadLive(cg) {
  const root = join(OUT, "..", "..");
  const store = new Map();
  const ctx = {
    URL, AbortController, setTimeout, clearTimeout, fetch,
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
  };
  ctx.window = ctx;
  if (cg.plan) ctx.ND_CONFIG = { coingeckoDemoKey: cg.key, coingeckoPlan: cg.plan };
  vm.createContext(ctx);
  for (const f of ["js/tokens.js", "js/live.js"]) vm.runInContext(readFileSync(join(root, f), "utf8"), ctx);
  return ctx;
}
const cg = await checkKey(process.env.COINGECKO_API_KEY);
console.log((cg.ok ? "" : "::warning::") + cg.note);
const site = loadLive(cg);
const sig = (n) => (typeof n === "number" && Number.isFinite(n) ? Number(n.toPrecision(5)) : null);

async function snapshotMarkets() {
  const { marketsUrl, shapeMarket, jget } = site.LIVE._;
  const raw = await jget(marketsUrl(), 1);
  if (!Array.isArray(raw) || !raw.length) throw new Error("CoinGecko markets unavailable (rate limited or down)");
  const rows = raw.filter((r) => r.current_price > 0).map((r) => {
    const { category, ...row } = shapeMarket(r);
    row.spark = row.spark.map((v) => sig(v));
    return row;
  });
  write("markets.json", { rows, fetchedAt: Date.now() });
}

/* A year of daily prices for the two headline tokens, so the long chart ranges
   still draw when CoinGecko turns a visitor away. */
async function snapshotHistory() {
  const rows = {};
  for (const id of ["cardano", "midnight-3"]) {
    const s = await site.LIVE.chart(id, "1Y", { fresh: true });
    if (!s || s.length < 20) throw new Error("CoinGecko history unavailable for " + id);
    const day = new Map(s.map((p) => [Math.floor(p.t / 86400e3), [p.t, sig(p.v)]]));
    rows[id] = [...day.values()];
  }
  write("history.json", { rows, fetchedAt: Date.now() });
}

async function snapshotTokens() {
  const rows = await site.LIVE.minswapAssets(6);
  if (!rows.length) throw new Error("Minswap asset index unavailable");
  // empty fields and the split unit are left out; savedTokens() puts them back
  const slim = ({ policy, asset, src, ...r }) => Object.fromEntries(Object.entries({ ...r, price: sig(r.price) })
    .filter(([, v]) => v != null && !(Array.isArray(v) && !v.length)));
  write("tokens.json", { rows: rows.map(slim), fetchedAt: Date.now() });
}

async function snapshotDex() {
  const [pairs, tradePools] = [await site.LIVE._.fetchBoard(3), await site.LIVE.tradePools(true)];
  if (!pairs.length) throw new Error("no DEX feed answered");
  write("dex.json", {
    pairs: pairs.sort((a, b) => b.liq - a.liq).slice(0, 200),
    // the page follows trades in these pools when it can't fetch the list itself
    tradePools: tradePools.slice(0, 12).map(({ dex, pair, pairAddress }) => ({ dex, pair, pairAddress })),
    fetchedAt: Date.now(),
  });
}

/* A starting page of trades, so the activity feed is never empty while the
   visitor's own calls (one pool each, a few a minute) come in. */
async function snapshotTrades() {
  const pools = (await site.LIVE.tradePools(true)).slice(0, 8), rows = [];
  for (const p of pools) rows.push(...((await site.LIVE.trades(p)) || []).slice(0, 60));
  if (!rows.length) throw new Error("GeckoTerminal trades unavailable");
  rows.sort((a, b) => b.at - a.at);
  write("trades.json", { rows: rows.slice(0, 200), fetchedAt: Date.now() });
}

/* DefiLlama's protocol list is several megabytes, so only this job reads it. */
async function snapshotTvl() {
  const LLAMA = "https://api.llama.fi";
  const [hist, all, dex, stable] = await Promise.all([
    getJSON(`${LLAMA}/v2/historicalChainTvl/Cardano`),
    getJSON(`${LLAMA}/protocols`, 90000),
    getJSON(`${LLAMA}/overview/dexs/Cardano?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true`).catch(() => null),
    getJSON("https://stablecoins.llama.fi/stablecoinchains").catch(() => null),
  ]);
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const https = (v) => (typeof v === "string" && /^https:\/\//.test(v) && v.length < 300 ? v : null);
  const protocols = all
    .filter((p) => p && p.category !== "CEX" && p.chainTvls && p.chainTvls.Cardano > 1000)
    .map((p) => {
      // DefiLlama's change figures cover every chain, so they only describe
      // Cardano when Cardano is the app's only chain.
      const only = Array.isArray(p.chains) && p.chains.length === 1;
      return {
        name: clean(p.name, 50), category: clean(p.category, 40), tvl: Math.round(p.chainTvls.Cardano),
        ch1d: only ? num(p.change_1d) : null, ch7d: only ? num(p.change_7d) : null, logo: https(p.logo), url: https(p.url),
      };
    }).sort((a, b) => b.tvl - a.tvl).slice(0, 80);
  const st = Array.isArray(stable) ? stable.find((c) => c.name === "Cardano") : null;
  write("tvl.json", {
    history: hist.filter((p) => p && p.date > 0 && p.tvl >= 0).map((p) => ({ t: p.date * 1000, v: Math.round(p.tvl) })),
    protocols, dexVol24: num(dex && dex.total24h), dexVol7: num(dex && dex.total7d),
    stables: st && st.totalCirculatingUSD ? Math.round(Object.values(st.totalCirculatingUSD).reduce((a, b) => a + (Number(b) || 0), 0)) : null,
    fetchedAt: Date.now(),
  });
}

async function snapshotAssets() {
  const list = site.NDU.TOKENS.filter((t) => t.policy);
  const assets = {};
  for (let i = 0; i < list.length; i += 25) {
    const info = await postJSON(KOIOS + "/asset_info", { _asset_list: list.slice(i, i + 25).map((t) => [t.policy, t.asset]) });
    for (const a of Array.isArray(info) ? info : []) {
      const reg = a.token_registry_metadata || {};
      assets[a.policy_id + (a.asset_name || "")] = {
        fingerprint: a.fingerprint || null,
        total_supply: String(a.total_supply ?? ""),
        token_registry_metadata: { decimals: Number.isInteger(reg.decimals) ? reg.decimals : null },
      };
    }
    await sleep(SLEEP_MS);
  }
  write("assets.json", { assets, fetchedAt: Date.now() });
}

// Midnight's retired NightForge indexer cannot produce fresh data.
// Preserve the dated October snapshot as a historical reference; never
// rewrite its fetchedAt or pretend that it is a live feed.
//
// Live Midnight snapshots require a separately authenticated server-side
// source with approved key management and their own validation rules.

const SECTIONS = {
  pools: snapshotPools, governance: snapshotGovernance, assets: snapshotAssets,
  markets: snapshotMarkets, history: snapshotHistory, tokens: snapshotTokens, dex: snapshotDex, trades: snapshotTrades, tvl: snapshotTvl,
};
const names = Object.keys(SECTIONS);
const results = await Promise.allSettled(names.map((n) => SECTIONS[n]()));
const ok = names.filter((_, i) => results[i].status === "fulfilled");
const errors = results.filter((r) => r.status === "rejected").map((r) => r.reason);
// ::warning:: shows up on the run's summary page in GitHub Actions
for (const e of errors) console.log(`::warning::snapshot section failed: ${e?.message || e}`);
console.log(`refreshed: ${ok.join(", ") || "none"}; failed: ${errors.length}`);
// Files already in the checkout are not evidence that THIS run worked.
if (ok.length === 0) {
  console.error("No snapshot was refreshed. Old files were preserved.");
  process.exitCode = 1;
}
