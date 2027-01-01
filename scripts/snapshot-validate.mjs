/* Guards the public, same-origin Cardano snapshots before publication.
 * These are integrity/shape checks, not proof that an upstream API is correct.
 * They prevent an error page, empty result, malformed timestamp or NaN
 * from silently replacing the previous known-good market dataset.
 */
const finiteNonNegative = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0;
const ageOk = (at, now) => Number.isSafeInteger(at)
  && at <= now + 5 * 60_000 && at >= now - 60 * 60_000;

const text = (v, max) => typeof v === "string" && v.length > 0 && v.length <= max;
const orNull = (v, test) => v == null || test(v);
const finite = (n) => typeof n === "number" && Number.isFinite(n);
function each(list, min, max, label, test) {
  if (!Array.isArray(list) || list.length < min || list.length > max) throw new Error(label + " list is empty, truncated or oversized");
  if (!list.every((x) => x && test(x))) throw new Error(label + " list contains invalid entries");
}
const priced = (r) => text(r.id, 130) && text(r.ticker, 24) && text(r.name, 90) && typeof r.unit === "string"
  && finite(r.price) && r.price > 0 && ["ch24", "ch7d"].every((k) => orNull(r[k], finite))
  && ["vol", "mcap", "liq"].every((k) => orNull(r[k], finiteNonNegative));
/* Datasets with a flat shape */
const CHECKS = {
  markets: (s) => {
    each(s.rows, 25, 400, "Market", (r) => priced(r) && Array.isArray(r.spark));
    if (!s.rows.some((r) => r.id === "ADA")) throw new Error("Market list has no ADA row");
  },
  history: (s) => {
    for (const id of ["cardano", "midnight-3"]) each(s.rows && s.rows[id], 20, 400, "Price history", (p) => Number.isSafeInteger(p[0]) && finite(p[1]) && p[1] > 0);
  },
  tokens: (s) => {
    each(s.rows, 50, 1000, "Token", (r) => priced(r) && /^[0-9a-f]{56,120}$/.test(r.unit) && typeof r.verified === "boolean");
    if (new Set(s.rows.map((r) => r.unit)).size !== s.rows.length) throw new Error("Token list contains duplicates");
  },
  dex: (s) => each(s.pairs, 5, 300, "Pool", (p) => text(p.dex, 40) && text(p.pair, 60) && finiteNonNegative(p.liq) && finiteNonNegative(p.vol24)),
  trades: (s) => each(s.rows, 1, 300, "Trade", (t) => Number.isSafeInteger(t.at) && /^[0-9a-f]{64}$/i.test(t.tx) && typeof t.buy === "boolean" && text(t.pair, 60) && finiteNonNegative(t.usd)),
  tvl: (s) => {
    each(s.history, 100, 10000, "TVL history", (p) => Number.isSafeInteger(p.t) && finiteNonNegative(p.v));
    each(s.protocols, 5, 100, "Protocol", (p) => text(p.name, 60) && finiteNonNegative(p.tvl));
  },
  assets: (s) => each(s.assets && Object.entries(s.assets), 10, 400, "Asset", ([unit, a]) => /^[0-9a-f]{56,120}$/.test(unit) && a && typeof a.total_supply === "string"),
};

export function validateSnapshot(name, snapshot, now = Date.now()) {
  if (!["pools", "governance", ...Object.keys(CHECKS)].includes(name)) {
    throw new Error("Only refreshable snapshot types may be published");
  }
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)
      || !ageOk(snapshot.fetchedAt, now)) {
    throw new Error(name + " snapshot has an invalid or non-current fetch timestamp");
  }
  if (CHECKS[name]) {
    CHECKS[name](snapshot);
  } else if (name === "pools") {
    if (!Array.isArray(snapshot.rows) || snapshot.rows.length < 25 || snapshot.rows.length > 150) {
      throw new Error("Pool snapshot is empty, truncated or oversized");
    }
    const seen = new Set();
    for (const row of snapshot.rows) {
      if (!row || typeof row.poolId !== "string" || !/^pool1[a-z0-9]{20,}$/.test(row.poolId)
          || seen.has(row.poolId) || !finiteNonNegative(row.activeStake)
          || (row.saturation !== null && !finiteNonNegative(row.saturation))
          || (row.margin !== null && !finiteNonNegative(row.margin))
          || (row.ticker !== null && typeof row.ticker !== "string")) {
        throw new Error("Pool snapshot contains missing/duplicate identities or invalid numbers");
      }
      seen.add(row.poolId);
    }
  } else {
    if (!Array.isArray(snapshot.proposals) || snapshot.proposals.length < 1
        || snapshot.proposals.length > 100
        || !Array.isArray(snapshot.dreps) || snapshot.dreps.length > 100
        || !Number.isSafeInteger(snapshot.drepCount) || snapshot.drepCount < snapshot.dreps.length) {
      throw new Error("Governance snapshot contains invalid proposal or DRep lists");
    }
    const seen = new Set();
    for (const proposal of snapshot.proposals) {
      if (!proposal || typeof proposal.id !== "string" || proposal.id.length < 20
          || seen.has(proposal.id) || !Number.isInteger(proposal.proposedEpoch)
          || !["Active", "Enacted", "Ratified", "Dropped", "Expired"].includes(proposal.status)
          || (proposal.tally !== null && (!proposal.tally
              || !["yes","no","abstain","total"].every(k => Number.isSafeInteger(proposal.tally[k]) && proposal.tally[k] >= 0)))) {
        throw new Error("Governance snapshot contains invalid or duplicate proposals");
      }
      seen.add(proposal.id);
    }
    for (const drep of snapshot.dreps) {
      if (!drep || typeof drep.id !== "string" || drep.id.length < 15
          || !finiteNonNegative(drep.power)) {
        throw new Error("Governance snapshot contains an invalid DRep entry");
      }
    }
  }
  return snapshot;
}

export function snapshotFreshness(snapshot, now = Date.now()) {
  if (!snapshot || !Number.isSafeInteger(snapshot.fetchedAt)) return "invalid";
  return now - snapshot.fetchedAt < 36 * 60 * 60_000 ? "fresh" : "stale";
}
