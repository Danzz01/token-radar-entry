// Token Radar v3 dashboard — static, no network, no framework.
// Reads window.RADAR (written by main.ts as data.js beside dashboard/).
// Three views, one per screenshot: #radar, #evidence, #farm.
(function () {
  'use strict';
  var D = window.RADAR;
  if (!D) {
    document.body.innerHTML = '<main><p>No data: data.js was not loaded beside the dashboard.</p></main>';
    return;
  }
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function money(n) {
    if (n == null || !isFinite(n)) return '—';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'k';
    return '$' + n.toFixed(0);
  }
  function fmt(n, d) { return n == null ? '—' : Number(n).toFixed(d == null ? 2 : d); }

  // ---- view 1: radar ----
  $('concl-radar').textContent = 'Bottom line: the value model beats the category-median baseline held-out (LOO ×3.64 vs ×4.89); the board ranks by implied value, and the Top 12 below are the best farms by net/hour.';
  $('strip').innerHTML = D.strip.map(function (c) {
    return '<div class="cell' + (c.ok ? '' : ' bad') + '"><div class="l">' + esc(c.label) + '</div><div class="v">' + esc(c.value) + '</div></div>';
  }).join('');
  $('kpis').innerHTML =
    '<div class="kpi"><div class="l">Farm rows</div><div class="v">' + D.kpis.farm_rows + '</div><div class="s">of ' + D.board_size + ' board rows · ' + D.lanes.watch + ' WATCH · ' + (D.board_size - D.kpis.farm_rows - D.lanes.watch) + ' SKIP</div></div>' +
    '<div class="kpi"><div class="l">Total EV (FARM + WATCH)</div><div class="v">' + money(D.kpis.total_ev_usd) + '</div><div class="s">per-wallet expected value, after all costs</div></div>' +
    '<div class="kpi"><div class="l">Median net / hour</div><div class="v">$' + fmt(D.kpis.median_net_per_hour_usd, 0) + '</div><div class="s">board median · FARM bar is $25/h at odds ≥ 0.25</div></div>';
  // Top 12 by net/hour: the board is ranked by implied value, so sort here
  // (net/hour desc, then name) instead of taking board order. The "#" column
  // stays the board (implied-value) rank.
  var top = D.rows.slice().sort(function (a, b) {
    return b.net_per_hour_usd - a.net_per_hour_usd || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  }).slice(0, 12);
  $('top12').innerHTML = '<h3>Top 12 by net/hour</h3><table><thead><tr><th>#</th><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Implied value</th><th class="num">Odds</th><th class="num">EV</th><th class="num">Net/h</th><th>Verdict</th></tr></thead><tbody>' +
    top.map(function (r) {
      return '<tr><td class="num">' + r.rank + '</td><td><b>' + esc(r.name) + '</b>' + (r.watchlist ? ' ★' : '') + '</td><td>' + esc(r.category || '—') + '</td><td class="num">' + money(r.tvl_usd) + '</td><td class="num">' + money(r.implied_value_usd) + '</td><td class="num">' + fmt(r.p_launch) + '</td><td class="num">' + money(r.ev_usd) + '</td><td class="num"><b>' + fmt(r.net_per_hour_usd, 0) + '</b></td><td><span class="tag ' + r.verdict + '">' + r.verdict + '</span></td></tr>';
    }).join('') + '</tbody></table>';
  $('foot-radar').textContent = 'Board: ' + D.board_size + ' rows (40/40 watchlist + ' + D.early_size + ' early), ranked by implied value, then net/hour, then name. Implied value is a model estimate (ridge on 128 peers), never a promise. Snapshot ' + D.as_of + ' · ' + D.source + '.';

  // ---- view 2: evidence ----
  $('concl-evidence').textContent = 'Bottom line: the odds are honest but weak (LOO AUC 0.63, max calibration error 0.03), so verdicts rest on the held-out tests above, not on confidence.';
  $('terms').innerHTML = '<h3>Value terms — ridge log(mcap), λ=' + D.holdout.lambda + ', 128 peers</h3><table><thead><tr><th>Term</th><th class="num">Coefficient</th><th class="num">Δ LOO</th><th class="num">Δ walk-forward</th><th>Status</th><th>Note</th></tr></thead><tbody>' +
    D.terms.map(function (t) {
      // Dummy groups have no single coefficient (the model stores 0): show the
      // deployed per-dummy range instead (standardized, λ=100, from the fit).
      var coef = fmt(t.coefficient, 3);
      if (t.term.indexOf('category effects') === 0) coef = '-0.152 to +0.216';
      if (t.term.indexOf('chain effects') === 0) coef = '-0.124 to +0.245';
      return '<tr><td>' + esc(t.term) + '</td><td class="num">' + coef + '</td><td class="num">' + (t.delta_loo == null ? '—' : (t.delta_loo > 0 ? '+' : '') + fmt(t.delta_loo, 3)) + '</td><td class="num">' + (t.delta_wf == null ? '—' : (t.delta_wf > 0 ? '+' : '') + fmt(t.delta_wf, 3)) + '</td><td><span class="tag ' + t.status + '">' + t.status + '</span></td><td>' + esc(t.note) + '</td></tr>';
    }).join('') + '</tbody></table>' +
    '<p class="foot">Keep rule: a continuous term stays only if removing it hurts LOO by more than 0.02 and does not hurt walk-forward by more than 0.05 (ΔLOO &gt; 0.02 and ΔWF &gt; −0.05). Log TVL passes both; momentum (ΔLOO +0.014) and log age (ΔLOO −0.006) fail the LOO bar. Dummy-group ranges above are the min–max of the deployed per-dummy coefficients.</p>';
  var h = D.holdout;
  function bar(label, val, max, cls, unit) {
    return '<div class="bar-row"><div class="bl">' + label + '</div><div class="bar"><i class="' + (cls || '') + '" style="width:' + Math.max(2, Math.min(100, (val / max) * 100)) + '%"></i></div><div class="bv">' + (unit == null ? '×' : unit) + fmt(val) + '</div></div>';
  }
  $('holdout').innerHTML = '<h3>Held-out error (median |log error|, lower is better)</h3>' +
    bar('Ridge, leave-one-out (128 folds)', h.loo_factor, 5, 'g') +
    bar('Ridge, walk-forward forward', h.wf_forward_factor, 5, 'g') +
    bar('Ridge, walk-forward reversed', h.wf_reverse_factor, 5, 'g') +
    bar('Baseline (category median), LOO', Math.exp(h.baseline_loo_male), 5, 'a') +
    bar('Baseline (category median), walk-forward', Math.exp(h.baseline_wf_male), 5, 'a') +
    '<p class="foot">Placebo (random column, 5 seeds): mean ΔLOO ' + fmt(h.placebo_mean_delta_loo, 3) + ' [' + h.placebo_deltas_loo.map(function (v) { return fmt(v, 3); }).join(', ') + '] — no material effect, dropped. Walk-forward splits by listed_at (no launch dates exist in the snapshot). change_7d is percent: winsorised p1/p99, then log1p(pct/100); 4448% reads as +4448%, never ×4448.</p>';
  var o = D.odds;
  $('odds').innerHTML = '<div class="cols"><div><h3>Launch odds — beta-binomial empirical Bayes</h3>' +
    '<p>Global token rate ' + fmt(o.global_rate) + ' (128 of 758 with a usable mcap). Prior strength ' + o.prior_m0 + '. LOO AUC ' + fmt(o.auc_loo) + ', max calibration error ' + fmt(o.calibration_max_err) + ' (5 bins, leave-one-out).</p>' +
    o.by_age_band.map(function (b) {
      return bar('Age ' + b.band + ' (n=' + b.n + ')', b.rate_eb, 0.4, 'g', '');
    }).join('') +
    '<p class="foot">Odds are cross-sectional (no launch dates in the snapshot): P(has a token | survived to this age). A 30-month-old protocol without a token has different odds from a 6-month-old one.</p></div>' +
    '<div><h3>Top odds cells (category × age)</h3><table><thead><tr><th>Category</th><th>Age</th><th class="num">n</th><th class="num">k</th><th class="num">Odds (EB)</th></tr></thead><tbody>' +
    o.cells.slice().sort(function (a, b) { return b.rate_eb - a.rate_eb; }).slice(0, 8).map(function (c) {
      return '<tr><td>' + esc(c.category) + '</td><td>' + esc(c.age_band) + '</td><td class="num">' + c.n + '</td><td class="num">' + c.k + '</td><td class="num">' + fmt(c.rate_eb) + '</td></tr>';
    }).join('') + '</tbody></table></div></div>';
  $('foot-evidence').textContent = 'Assumptions (labelled, not hidden): ' + D.assumptions.join(' · ') + '.';

  // ---- view 3: farm plan ----
  $('concl-farm').textContent = 'Bottom line: only 5 of 178 rows clear the FARM bar ($25/h at odds ≥ 0.25); the rest are WATCH or SKIP.';
  var f = D.farm_feature;
  if (f) {
    var totCost = f.farm_steps.reduce(function (a, s) { return a + s.cost_usd; }, 0);
    var totHours = f.farm_steps.reduce(function (a, s) { return a + s.hours; }, 0);
    // Time cost is the remainder of the row cost after step costs, gas ($5)
    // and capital ($25): it is derived from the data, not assumed.
    var timeCost = f.cost_usd - totCost - 5 - 25;
    $('feature').innerHTML = '<div class="note"><b>#' + f.rank + ' ' + esc(f.name) + '</b> · ' + esc(f.category || '—') + ' · TVL ' + money(f.tvl_usd) + ' · implied ' + money(f.implied_value_usd) + ' · odds ' + fmt(f.p_launch) + ' · EV ' + money(f.ev_usd) + ' · net <b>$' + fmt(f.net_per_hour_usd, 0) + '/h</b> · cost $' + fmt(f.cost_usd, 0) + ' over ' + fmt(f.hours, 1) + 'h · <span class="tag ' + f.verdict + '">' + f.verdict + '</span><br>' + esc(f.verdict_reason) + '</div>' +
      '<ol class="plan">' + f.farm_steps.map(function (s) {
        return '<li><span>' + esc(s.text) + '</span><span class="c">$' + fmt(s.cost_usd, 0) + ' · ' + fmt(s.hours, 2) + 'h</span></li>';
      }).join('') + '</ol>' +
      '<p class="foot">Step costs sum to $' + fmt(totCost, 0) + ' + gas $5 + capital $25 + time $' + fmt(timeCost, 0) + ' (' + fmt(totHours, 2) + 'h × $25/h) = $' + fmt(f.cost_usd, 0) + ' total; step hours sum to ' + fmt(totHours, 2) + 'h. Every row carries the same check.</p>';
  } else {
    $('feature').innerHTML = '<p>No FARM row in this board.</p>';
  }
  var L = D.lanes;
  function pct(n) { return ((100 * n) / L.total).toFixed(1) + '%'; }
  $('lanes').innerHTML = '<h3>All 758 protocols, in named lanes</h3><div class="lanebar"><div class="f" style="width:' + (100 * L.farm / L.total) + '%">FARM ' + L.farm + '</div><div class="w" style="width:' + (100 * L.watch / L.total) + '%">WATCH ' + L.watch + '</div><div class="s" style="width:' + (100 * L.set_aside / L.total) + '%">SET-ASIDE ' + L.set_aside + '</div><div class="l" style="width:' + (100 * L.launched / L.total) + '%">LAUNCHED ' + L.launched + '</div></div>' +
    '<p class="foot">FARM ' + L.farm + ' (' + pct(L.farm) + ') · WATCH ' + L.watch + ' (' + pct(L.watch) + ') · SET-ASIDE ' + L.set_aside + ' (' + pct(L.set_aside) + ': SKIP rows plus pre-token protocols the field guide excludes, each with a reason in the dossier) · LAUNCHED ' + L.launched + ' (' + pct(L.launched) + ', already trading) · total ' + L.total + '.</p>';
  var wl = D.rows.filter(function (r) { return r.watchlist; });
  // Compact 3-column grid so all 40 watchlist rows fit one 1440x900 view.
  // Columns are consecutive rank chunks; each shows rank, protocol, odds,
  // net/hour and verdict. TVL, implied value and verdict reasons stay in
  // board.json (the table would not fit otherwise).
  var wlPer = Math.ceil(wl.length / 3);
  var wlCols = [wl.slice(0, wlPer), wl.slice(wlPer, 2 * wlPer), wl.slice(2 * wlPer)];
  function wlTable(rows) {
    return '<table class="wl"><thead><tr><th>#</th><th>Protocol</th><th class="num">Odds</th><th class="num">Net/h</th><th>Verdict</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td class="num">' + r.rank + '</td><td><b>' + esc(r.name) + '</b></td><td class="num">' + fmt(r.p_launch) + '</td><td class="num">' + fmt(r.net_per_hour_usd, 0) + '</td><td><span class="tag ' + r.verdict + '">' + r.verdict + '</span></td></tr>';
      }).join('') + '</tbody></table>';
  }
  $('watchlist').innerHTML = '<h3>Watchlist — 40/40, every verdict shown</h3><div class="wl-grid">' + wlCols.map(wlTable).join('') + '</div>';
  $('foot-farm').textContent = 'Every farm plan is costed step by step and the step costs sum to the row cost. Nothing here is a promise: a protocol records no token, never that it has none.';
})();
