# Data audit — token-radar-01 snapshot (2026-12-01)

Source: `input/snapshot.json`, as_of 2026-11-14, floor $50,000,000, 758 protocols, 40 watchlist.
Fetched once by the house from DefiLlama's public API; the file never changes.

## Fields (exactly ten per protocol)

| Field | Type | Nulls | Notes |
|---|---|---|---|
| slug | string | 0 | unique, ascending |
| name | string | 0 | DefiLlama spelling |
| category | string/null | 0 null in practice | 55 distinct values |
| chains | string[] | 0 empty | 0 protocols with 0 chains; 407 with 1, 351 with 2+ |
| tvl_usd | number | 0 | min $5,000,717 (snapshot floor is $5M); max $7.91B (WBTC) |
| change_7d | number/null | 4 null | PERCENT: min −72.7, max +4448.47, median −8.23; 15.0% positive |
| mcap_usd | number/null | 614 null | 144 non-null; 16 of those are 0 or −1 (dead/placeholder tokens) |
| listed_at | string/null | 113 null | known 645; median age 677 days; range 2–1851 days |
| gecko_id | string/null | null = no token recorded | — |
| symbol | string/null | null = no token recorded | DefiLlama `-` written as null |

## Populations (measured)

- Pre-token (mcap, gecko_id, symbol all null): 342.
- Early by the field guide's rule (pre-token, not versioned, not a wrapped/staked/bridged
  product): 198. All 40 watchlist slugs pass the rule.
- Board: 178 = 40 watchlist + 138 below-floor early. The 20 early protocols above the floor
  that are NOT on the watchlist are set aside as probable parent-products (parentProtocol is
  not one of the ten fields; the watchlist is the ground truth at >= floor).
- Launched (has a token field): 416. Of those, mcap > 0: 128 (clean peers for the value fit);
  mcap 0 or −1: 16; mcap null: 272 (token exists, no mcap — odds only, never value).
- 342 + 416 = 758. ✓

## Outliers and unit traps

- change_7d = 4448.4747% (one protocol). It is PERCENT: log1p(44.48) = 3.817. Winsorised at
  p1 (−28.98%) / p99 (+33.61%) before the log transform; never excluded, never multiplied by 4448.
- mcap_usd = −1 (autofinance) and 0 (15 protocols, incl. multichain, phemex): excluded from the
  peer fit (log of a non-positive number is undefined). These are dead/placeholder tokens.
- Prediction Market has one peer with mcap/TVL ≈ 400 (Rain token, $6.6M TVL vs $2.6B mcap):
  category medians are robust to it; no category is dropped for it.
- Top early by TVL are mostly Risk Curators / Onchain Capital Allocators (Sentora Curator
  $2.76B, Steakhouse Financial $2.75B, Gauntlet $1.58B, Veda $1.56B) — the model must not rank
  by TVL alone; odds and cost do the work.

## Fields that do not exist (terms dropped, never proxied)

- Funding / raise amount: not in the snapshot. No funding term.
- Points / airdrop-program flag: not in the snapshot. No program term.
- Token launch date / FDV: not in the snapshot. Walk-forward splits by listed_at; odds are
  cross-sectional; implied mcap is the value fit, labelled FDV proxy.
