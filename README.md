# Token Radar — odds × value − cost

A token launch radar for `token-radar-01` (make.fun). It reads the sealed DefiLlama snapshot
(758 protocols, 40 on the watchlist), scores every early protocol with model **radar-3**,
and writes a ranked board, a static dashboard, and a dossier.

## Model (radar-3)

- **Value:** ridge regression of log(mcap) on 128 clean token-bearing peers (λ=100).
  Continuous terms pass a two-test ablation (LOO + walk-forward) to stay in the deployed
  model: log TVL kept; momentum and log age dropped; category/chain dummies kept as shrunk
  groups; placebo dropped (mean ΔLOO −0.02, no material effect).
  Held-out (deployed): LOO ×3.64, walk-forward ×2.85 forward / ×3.55 reversed
  (baseline category-median ×4.89 / ×4.85).
- **Odds:** beta-binomial empirical Bayes P(has a token | category × age band), prior = global rate.
  LOO AUC 0.63, max calibration error 0.03 (5 bins).
- **EV:** P(launch) × per-wallet airdrop value − cost (gas + capital + time at $25/h).
  Verdicts: FARM (net ≥ $25/h and odds ≥ 0.25), WATCH (EV > 0 or odds ≥ 0.15), SKIP (else).
- **Board:** 178 rows — 40/40 watchlist plus every below-floor early protocol. Lanes total 758.
  Result: 5 FARM / 111 WATCH / 62 SKIP; median net/hour $9.66; total EV $9,715.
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

The three screenshots in `screenshots/` are real JPEG renders of this dashboard
(views `#radar`, `#evidence`, `#farm` at 1440×900, quality 65 — q70 pushed the
dossier over the 600 KB target; q65 keeps the text legible), shot headless
with `/tmp/radar-shots/shoot.mjs`. Re-shoot after any dashboard change, then
re-run `main.ts` so `dossier.json` stays current (target <600 KB for the
`artifact_bytes` tie-break; hard cap 1.5 MiB).

## Render check

Before screenshotting, run the automated render check against a generated
output dir — it fails on empty odds bars (`×–`), `NaN`, `undefined`, an empty
table, a zero-width bar, a cropped view, or a missing Top 12 / watchlist row:

```bash
node scripts/render-check.mjs out/dashboard/index.html
```

Exit code 0 = PASS, 1 = FAIL.

## License

MIT. See LICENSE.
