/* Finds out which kind of CoinGecko key the job was given. Free demo keys and
 * paid keys look alike but answer at different addresses, and a refused key
 * would otherwise go unnoticed, because requests carry on without one.
 * The notes are printed in a public log, so they never include the key.
 */
export async function checkKey(raw, get = fetch, pause = 4000) {
  const key = String(raw || "").trim();
  if (!key) return { key: "", plan: null, ok: true, note: "CoinGecko key: none set, using the public limit" };
  if (!/^CG-[A-Za-z0-9]{8,64}$/.test(key)) return { key: "", plan: null, ok: false, note: "CoinGecko key: ignored, it does not look like a CoinGecko key (they start with CG-)" };
  const seen = [];
  for (const [plan, host] of [["demo", "api"], ["pro", "pro-api"]]) {
    for (let attempt = 0; attempt < 2; attempt++) {
      let status = 0;
      try { status = (await get(`https://${host}.coingecko.com/api/v3/ping`, { headers: { [`x-cg-${plan}-api-key`]: key }, signal: AbortSignal.timeout(15000) })).status; } catch (_) { /* no answer */ }
      if (status === 200) return { key, plan, ok: true, note: `CoinGecko key: accepted as a ${plan === "pro" ? "paid" : "free demo"} key` };
      if (status && status !== 429) { seen.push(`${plan} ${status}`); break; }
      if (attempt) seen.push(`${plan} ${status || "no answer"}`); else await new Promise((r) => setTimeout(r, pause));
    }
  }
  return { key: "", plan: null, ok: false, note: `CoinGecko key: not accepted (${seen.join(", ")}), using the public limit` };
}
