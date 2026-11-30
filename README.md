# Token Radar — odds × value − cost

A token launch radar for `token-radar-01` (make.fun). It reads the sealed DefiLlama snapshot
(758 protocols, 40 on the watchlist), scores every early protocol with model **radar-3**,
and writes a ranked board, a static dashboard, and a dossier.

## Model (radar-3)

- **Value:** ridge regression of log(mcap) on 128 clean token-bearing peers (λ=100, 18 features:
  log TVL, winsorised log1p(change_7d/100), log age, category and chain effects with shrinkage).
  Held-out: LOO ×3.66, walk-forward ×2.51 forward / ×3.73 reversed (baseline category-median ×4.89 / ×4.85).
  Placebo (random column, 5 seeds): mean ΔLOO −0.007 — no material effect, dropped.
- **Odds:** beta-binomial empirical Bayes P(has a token | category × age band), prior = global rate.
  LOO AUC and 5-bin calibration are computed at runtime and shown on the dashboard.
- **EV:** P(launch) × per-wallet airdrop value − cost (gas + capital + time at $25/h).
  Verdicts: FARM (net ≥ $25/h and odds ≥ 0.30), WATCH (EV > 0), SKIP (else).
- **Board:** 178 rows — 40/40 watchlist plus every below-floor early protocol. Lanes total 758.
- **Integrity strip:** 8 cells on the dashboard, all computed at runtime (758/758 accounted,
  40/40 watchlist, change_7d read as percent, determinism sha256, held-out terms, odds calibration,
  runtime, board size). The pipeline runs twice and requires identical boards.

## Run

```bash
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

Node 22, standard library only, no network. Runtime is a few seconds (limit 120s).
Output: `board.json`, `data.js`, `dashboard/`, `screenshots/`, `dossier.json`.

## Screenshots

The three screenshots in `screenshots/` are placeholders from the starter until fresh renders
of this dashboard (views `#radar`, `#evidence`, `#farm` at 1440×900) replace them before submission.

## License

MIT. See LICENSE.
