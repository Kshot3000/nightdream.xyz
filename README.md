# NightDream.xyz: the live Cardano token feed

Prices for every Cardano token that trades, live DEX trades, value locked, pools, staking, governance,
wallet portfolios and a Midnight (NIGHT/DUST) desk. One stop, free, no signup.

**Live site:** https://nightdream.xyz/

> **Unaudited, read-only analytics.** NightDream is not a wallet, exchange or redemption portal. It
> reads public market and on-chain data in your browser; wallet connect only asks for address access
> and never signs anything. It cannot see or claim your NIGHT allocation, prices and on-chain reads can
> be stale when an upstream feed fails, and the DUST calculator and thaw schedule are models, not
> promises of tokens or yield. The code has not had a security audit.

## What it does

- **Overview**: a moonlit sea drawn on the GPU where every light is a token (above the horizon it rose today, below it fell, further right is a larger market cap, and the moon is the real near side, lit at tonight's phase; tap it to run a whole month; shooting stars are real trades as they land: a buy climbs out of the sea to its token, a sale falls into it), then live ADA and NIGHT charts, a market heatmap, live trades, movers, TVL and pools
- **One living swarm**: thousands of particles sit behind every page and re-form as you move between them (`js/swarm.js`). Each shape is built from that page's figures: a crown with one beam per token, a double helix of buys and sales, a tide drawn from TVL history, rings sized by DEX liquidity, a globe with a flare per stake pool, a chamber coloured by votes. Scrolling lets them drift off as stars. It slows down for weaker phones and holds still for people who ask for less motion
- **Tokens**: 500+ tokens, with search by name, ticker, policy ID or asset unit, tabs for rising, falling, most traded and newest, and a verified filter
- **Activity**: DEX trades from the busiest pools with size, side and pair filters, plus a moving bubble timeline
- **$ / ₳ switch**: every price in dollars or ADA. In ADA, moves are measured against ADA itself and charts divide by ADA's price at each point in time. TVL history, all-time highs and ADA's own price stay in dollars
- **TVL**: Cardano's value locked over time, by protocol, with stablecoins and DEX volume
- **Token pages**: line and candle charts with volume (24H/7D/30D/1Y), market stats, the token's latest trades, buyers and sellers, every pool, on-chain facts
- **DEX pools**: 200 deepest pools across Cardano's exchanges, with turnover and fee APR
- **Staking pools** and **Governance**: the 150 largest pools by active stake; proposals with votes, and the top DReps by voting power
- **Midnight**: NIGHT chart, redemption countdown and thaw schedule, DUST calculator, bridge status, and a dated network snapshot
- **Portfolio**: connect a CIP-30 wallet (Eternl, Lace, Vespr, Typhon, Gero, Flint) or track any `addr1…`/`stake1…` address
- **On a phone**: a bottom menu, list-style tokens with 7-day lines, and an app icon through "Add to Home screen" (`manifest.webmanifest`). There is no service worker, so an installed copy always loads the current version
- **Watchlist** and search (press `/` or ⌘K)

## Data sources (no backend)

| Source | Used for | Read by |
|---|---|---|
| [CoinGecko](https://www.coingecko.com) | Prices, market caps, 7-day lines, charts, descriptions | browser and scheduled job |
| [DexScreener](https://dexscreener.com) | Live prices for tokens CoinGecko doesn't list, and for all tokens while CoinGecko is refusing; pairs, buys and sells | browser |
| [GeckoTerminal](https://www.geckoterminal.com) | Trades, pool data, candles for small tokens | browser and job |
| [Minswap](https://docs.minswap.org/developer) | List of every traded token and pool (job); wallet balances and ADA reference price (browser) | both |
| [DefiLlama](https://defillama.com) | TVL history (browser); per-protocol TVL, DEX volume, stablecoins (job) | both |
| [Koios](https://www.koios.rest) | Stake pools, governance, token supply and decimals | job only |
| NightForge (shut down) | Last saved Midnight network snapshot. Labelled with its date, **not live** | none |

**The CoinGecko limit.** Without a key, CoinGecko and GeckoTerminal share about five calls a minute per
visitor. The old site made about fifteen on every page load, so most were refused, and a refusal shows up in the
browser as a CORS error. Now:

1. Pages paint from saved files in `data/snapshots/` with no API call.
2. All CoinGecko and GeckoTerminal calls go through one queue that stays inside the limit, shared across tabs.
3. One call covers every tracked token, and its 7-day lines draw the 7D charts.
4. If CoinGecko still refuses, DexScreener supplies live prices within a few seconds.

Koios and Minswap's token index don't allow browser requests at all, so only the scheduled job reads them.

Each page says how old its data is. "Live" means under five minutes; a dimmed price is a saved one. No
placeholder figures are shown, and models (DUST, thaw schedule) are labelled as models.

Everything from feeds and on-chain metadata (token names, NFT names, pair labels, wallet names, links)
is HTML-escaped before it is rendered, and outbound links are limited to `http(s)`.

## Privacy

- Wallet connection is **read-only** via CIP-30 (`enable()` only requests address access). Nothing is ever signed.
- Balances are looked up by public address through Minswap's API, so Minswap sees the address you check. No keys or seed phrases are ever requested.
- The site loads Google AdSense (see `js/ads.js`, `docs/ADS.md`) and Google Fonts, which set their own cookies/requests; NightDream itself has no analytics.
- Watchlist and tracked addresses stay in your browser's localStorage.

## Run locally

```bash
git clone https://github.com/Kshot3000/nightdream.xyz
cd nightdream.xyz
python3 -m http.server 8000
# open http://localhost:8000/
```

No build step — static HTML/CSS/JS, deployable to any static host (GitHub Pages serves `main`).

## Tests

```bash
npm test          # Node 20+, no dependencies
```

Checks every script parses, the escaping/URL helpers, the NIGHT thaw/grace-period dates and the
thaw-schedule maths, that local assets referenced by `index.html` exist, that no retired endpoints are
linked, that snapshots parse, and a lint that feed/on-chain strings are escaped before `innerHTML`.

## Refreshing snapshots

```bash
npm run snapshots   # node scripts/koios-snapshot.mjs — writes data/snapshots/*.json
```

The [scheduled job](.github/workflows/refresh-snapshots.yml) runs every six hours, tests the files and commits them.
A section that fails keeps its previous file. See [docs/SNAPSHOTS.md](docs/SNAPSHOTS.md).

**Optional CoinGecko key.** A free demo key makes the job more reliable. Add it as the repository secret
`COINGECKO_API_KEY` (Settings, Secrets and variables, Actions). Never put it in `js/`: anything there is public.

## Project layout

```
index.html        app shell and all pages
css/styles.css    the whole look
js/sky.js         the moonlit sea (WebGL) and token lights
js/moon.js        the moon: real surface and relief maps, lit at tonight's phase
preview/         three draft homepage designs, removed once one is picked
assets/logos/    token logos from the Cardano token registry, by unit
js/swarm.js       particle shapes behind each page, the star field and meteors
js/flight.js      the homepage moon and token orbits (the page scrolls normally)
js/charts.js      canvas charts: line, candles, donut, treemap, sparklines
js/tokens.js      curated tokens (CoinGecko ids and on-chain units)
js/live.js        every feed: queue, cache, fallbacks, one row format
js/data.js        shared state, merging feeds, formatters, Midnight dates
js/wallet.js      CIP-30 wallets, address checks, portfolio
js/app.js         router and pages
js/share.js       a picture of any token, drawn in the browser
js/ads.js         AdSense slots
scripts/          snapshot job and its validator
tests/            node:test checks (npm test)
```

## Limitations

- Tokens too thin for any live feed show their last saved price, up to about six hours old, dimmed.
- Market caps are hidden when a pool is too small to support them. Anyone can mint a token and quote any price.
- Trades cover the eight busiest pools, read in turn, so a trade can take a couple of minutes to appear.
- Transaction history opens on Cardanoscan; no free history feed allows browser requests.
- NFT floor prices and LP position valuations are not currently sourced — NFTs list without prices.
- DUST generation figures on the Midnight page are a tunable model, not network data.
- The Midnight network strip is a dated snapshot. Live Midnight mainnet data now needs a Blockfrost
  project token (Midnight retired its own indexer on Oct 9, 2026); that token must stay server-side,
  so live stats need the snapshot job, not browser code.
- A demo key was committed in earlier history (commit `5a01cde`). It is removed from the code now,
  history is not rewritten, so that key should be rotated in the CoinGecko dashboard.

## Custom domain (DNS)

**Live since 2026-09-27** at https://nightdream.xyz/ — apex resolves, GitHub Pages
HTTPS certificate is issued and "Enforce HTTPS" is on. The working record set is
documented in **[docs/DNS.md](docs/DNS.md)**.

## Credits

The moon is drawn from Lunar Reconnaissance Orbiter data (surface mosaic: NASA/GSFC/Arizona State University;
elevation: NASA/GSFC), by way of the map files in the MIT-licensed [globe.gl](https://github.com/vasturiano/globe.gl)
examples. `assets/moon-color.webp` is the near side seen straight on; `assets/moon-relief.webp` holds how the ground
tilts east (left half) and north (right half). `assets/night-sky.webp` was computed for this site.

## License

[Apache-2.0](LICENSE), matching the Midnight ecosystem. Independent project — not affiliated with the
Cardano Foundation, Input Output, Intersect, or the Midnight Foundation.

## Attribution / branding

Built by [@kshot9000](https://x.com/kshot9000).

**Tip in ADA:**

```
addr1q8hnl6vl5a6k3rw3n5g3jtte696zcl76kfatzv7gpswa9r0dj7fma6klq55y4ffm7tf0em09udnyhuk4ah92pl5x9jpqjae44v
```

**Tip in BTC:**

```
3GnR7TWBXAB3pPztBWpNF4LMNEX5yX8vZK
```
