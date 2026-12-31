# Data snapshots

Some feeds refuse browser requests (Koios, Minswap's index) and CoinGecko allows only a few calls a minute.
`scripts/koios-snapshot.mjs` reads them on a schedule and writes `data/snapshots/`:

| File | Contents | Source |
|---|---|---|
| `markets.json` | prices and 7-day lines for tracked tokens | CoinGecko |
| `tokens.json` | every other token with real liquidity | Minswap |
| `dex.json` | 200 deepest pools, and the pools whose trades are followed | Minswap, GeckoTerminal |
| `trades.json` | latest trades in the busiest pools | GeckoTerminal |
| `tvl.json` | TVL history, protocols, DEX volume, stablecoins | DefiLlama |
| `assets.json` | decimals, supply, fingerprint per tracked token | Koios |
| `pools.json` | 150 largest stake pools by active stake | Koios |
| `governance.json` | proposals, vote tallies, top DReps | Koios |
| `midnight.json` | Midnight network overview | **frozen**: the NightForge API answers 410 Gone |

Pages paint from these files at once, then replace them with live data where a live feed exists.
Anything over 36 hours old is labelled as older than usual.

## Scheduled refresh and integrity guards

The repository contains two workflows:

- `.github/workflows/refresh-snapshots.yml`: every six hours (minute 17 UTC)
  and manual workflow dispatch, calls `scripts/koios-snapshot.mjs`, runs all
  tests, and commits **only** the data files it refreshed to
  `main`. The job needs `contents: write`; branch protection or repository
  policy can still block automatic pushes. GitHub cron scheduling is best-effort
  and may delay jobs — confirm real runs in the Actions tab.
- `.github/workflows/site-tests.yml`: read-only Node tests for source changes
  and pull requests, including snapshot validation.

The writer checks each result's shape, current timestamp, unique pool
and proposal IDs, reasonable bounds and numeric values before replacing a
known-good snapshot. Writes use a same-directory temporary file and atomic
rename. A failed section leaves its previous file unchanged and shows as a warning on
the run; if *every* section fails, the command returns a failing exit status.

The UI distinguishes snapshots over 36 hours old from fresh ones. These are
time labels, **not** proof of real-time chain finality or upstream accuracy.
No stale snapshot is silently relabeled as fresh.

To run a one-off refresh from an authorized development machine:

```bash
node scripts/koios-snapshot.mjs
npm test
```

Behind an HTTP proxy, add `NODE_USE_ENV_PROXY=1` (Node 22.21 or later).

If no files update, check Koios availability, quota, and the Actions logs.
Do not regenerate timestamp fields artificially.

## Live Midnight stats

The NightForge endpoint is retired and is no longer requested by the job. The retained
`midnight.json` is historical and shows its original October 2026 date.
A new live Midnight source must be approved and validated separately. Blockfrost
Midnight access requires a project token; it belongs in a protected repository
secret and server-side job, **never** in browser JavaScript or a public JSON file.
A new source must publish only real observed metrics and preserve the last
known-good timestamp on failure.
