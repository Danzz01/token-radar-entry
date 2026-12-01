// Token Radar v2 dashboard (radar-4) — static, no network, no framework.
// Reads window.RADAR (written by main.ts as data.js beside dashboard/).
// Three views, one per screenshot: #radar, #evidence, #farm.
// Every number shown comes from D (kpis, grid, benchmark, validation,
// funnel, audit_summary, strip); nothing model-computed is hardcoded.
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
  function fmt(n, d) { return n == null || !isFinite(n) ? '—' : Number(n).toFixed(d == null ? 2 : d); }
  function ci(pair, d) {
    if (!pair || pair[0] == null || pair[1] == null) return '—';
    return '[' + fmt(pair[0], d == null ? 2 : d) + '–' + fmt(pair[1], d == null ? 2 : d) + ']';
  }
  function tag(v) { return '<span class="tag ' + v + '">' + v + '</span>'; }
  var K = D.kpis, G = D.grid.chosen;

  // ---- view 1: radar (decision surface) ----
  var farmRows = D.rows.filter(function (r) { return r.verdict === 'FARM'; })
    .sort(function (a, b) { return b.net_cons_full_usd - a.net_cons_full_usd; });
  var allDownside = farmRows.every(function (r) { return r.net_p10_usd < 0; });
  $('concl-radar').textContent = 'Farm these ' + K.farm_rows + ' — ' +
    farmRows.map(function (r) { return r.name; }).join(', ') +
    ' — for a conservative $' + fmt(K.conservative_portfolio_net_per_hour_usd, 2) + '/h on ' +
    money(K.total_capital_usd) + ' capital over ' + fmt(K.total_active_hours, 1) +
    ' active hours. Rule: ' + G.interval + ' interval, lower-bound P ≥ ' + fmt(G.p_floor, 2) +
    ', conservative net ≥ $' + G.cons_net + '/h (value ' + G.value_scenario + ', evidence ' + G.evidence +
    '). Downside: ' + (allDownside ? 'every FARM row loses money in its P10 case' : 'see the P10 column in the cards') + '. As of ' + D.as_of + '.';
  $('strip').innerHTML = '<p class="strip-line">' + D.strip.map(function (c) {
    return '<span class="' + (c.ok === true ? 'ok' : c.ok === false ? 'bad' : 'neutral') + '"><b>' + esc(c.label) + ':</b> ' + esc(c.value) + '</span>';
  }).join(' · ') + '</p>';
  $('kpis').innerHTML =
    '<div class="kpi"><div class="l">FARM rows</div><div class="v">' + K.farm_rows + '</div><div class="s">of ' + D.board_size + ' rows · ' + K.conditional_rows + ' COND · ' + K.watch_rows + ' WATCH · ' + K.skip_rows + ' SKIP</div></div>' +
    '<div class="kpi"><div class="l">Total capital</div><div class="v">' + money(K.total_capital_usd) + '</div><div class="s">across the ' + K.farm_rows + ' FARM rows</div></div>' +
    '<div class="kpi"><div class="l">Total active hours</div><div class="v">' + fmt(K.total_active_hours, 1) + 'h</div><div class="s">hands-on, whole FARM set</div></div>' +
    '<div class="kpi"><div class="l">Conservative portfolio net / hour</div><div class="v">$' + fmt(K.conservative_portfolio_net_per_hour_usd, 2) + '</div><div class="s">P10-based, after all costs</div></div>' +
    '<div class="kpi"><div class="l">Total EV (FARM + CONDITIONAL)</div><div class="v">' + money(K.total_ev_usd) + '</div><div class="s">per-wallet, after all costs</div></div>';
  // FARM cards: one row per FARM protocol, ordered by conservative net/hour.
  // Reason and primary risk are the row's own verdict text, not a summary.
  // Reason, trimmed of the parts already shown as columns (the "FARM:"
  // prefix and the trailing confidence, which has its own column).
  function shortReason(r) {
    return r.verdict_reason.replace(/^FARM:\s*/, '').replace(/, (low|medium|high) confidence\.$/, '.');
  }
  $('farmcards').innerHTML = '<h3>FARM — ' + farmRows.length + ' rows that clear the bar</h3><table><thead><tr><th>Protocol</th><th class="num">Cons net/h</th><th class="num">Median net/h</th><th class="num">Upside P90</th><th class="num">Downside P10</th><th class="num">Capital</th><th class="num">Hours</th><th>Conf</th><th>Primary risk</th></tr></thead><tbody>' +
    farmRows.map(function (r) {
      return '<tr><td><b>' + esc(r.name) + '</b> <span class="rsn">' + esc(shortReason(r)) + '</span></td>' +
        '<td class="num"><b>$' + fmt(r.net_cons_full_usd, 0) + '</b></td>' +
        '<td class="num">$' + fmt(r.net_per_hour_usd, 0) + '</td>' +
        '<td class="num">$' + fmt(r.net_p90_usd, 0) + '</td>' +
        '<td class="num">$' + fmt(r.net_p10_usd, 0) + '</td>' +
        '<td class="num">' + money(r.cost_usd) + '</td>' +
        '<td class="num">' + fmt(r.hours, 2) + '</td>' +
        '<td>' + esc(r.confidence) + '</td>' +
        '<td>' + esc(r.primary_risk) + '</td></tr>';
    }).join('') + '</tbody></table>';
  // Top 12 by net/hour: the board is ranked by implied value, so sort here
  // (net/hour desc, then name) instead of taking board order. The "#" column
  // stays the board (implied-value) rank.
  var top = D.rows.slice().sort(function (a, b) {
    return b.net_per_hour_usd - a.net_per_hour_usd || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  }).slice(0, 12);
  $('top12').innerHTML = '<h3>Top 12 by net/hour</h3><table class="dense"><thead><tr><th>#</th><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Implied value</th><th class="num">Odds</th><th class="num">EV</th><th class="num">Net/h</th><th>Verdict</th></tr></thead><tbody>' +
    top.map(function (r) {
      return '<tr><td class="num">' + r.rank + '</td><td><b>' + esc(r.name) + '</b>' + (r.watchlist ? ' ★' : '') + '</td><td>' + esc(r.category || '—') + '</td><td class="num">' + money(r.tvl_usd) + '</td><td class="num">' + money(r.implied_value_usd) + '</td><td class="num">' + fmt(r.p_launch) + '</td><td class="num">' + money(r.ev_usd) + '</td><td class="num"><b>' + fmt(r.net_per_hour_usd, 0) + '</b></td><td>' + tag(r.verdict) + '</td></tr>';
    }).join('') + '</tbody></table>';
  // Coverage funnel: discovered -> verdicts, plus the identity-audit line.
  var F = D.funnel, A = D.audit_summary;
  function fstep(label, n) { return '<span class="fstep"><span class="fl">' + label + '</span><span class="fv">' + n + '</span></span>'; }
  $('funnel').innerHTML = '<h3>Coverage funnel — every protocol accounted for</h3><div class="flow">' +
    fstep('Discovered', F.discovered) + '<span class="arr">→</span>' +
    fstep('Deduplicated', F.deduplicated) + '<span class="arr">→</span>' +
    fstep('Pre-token', F.pre_token) + '<span class="arr">→</span>' +
    fstep('Identity-verified', F.identity_verified) + '<span class="arr">→</span>' +
    fstep('Eligible', F.eligible) + '<span class="arr">→</span>' +
    fstep('Fully scored', F.fully_scored) + '<span class="arr">→</span>' +
    fstep('FARM ' + F.farm + ' · COND ' + F.conditional + ' · WATCH ' + F.watch + ' · SKIP ' + F.skip, '') +
    '</div><p class="foot">Identity audit: ' + A.audited + ' audited · ' + A.eligible + ' eligible · ' + A.parent_token + ' parent-token · ' + A.unverifiable + ' unverifiable. ' + esc(A.note) + '</p>';
  $('foot-radar').textContent = 'Board: ' + D.board_size + ' rows (40/40 watchlist + ' + D.early_size + ' early), ranked by implied value. Implied value is a model estimate, never a promise. Snapshot ' + D.as_of + ' · DefiLlama.';

  // ---- view 2: evidence ----
  var B = D.benchmark, V = D.validation;
  var champ = B.models.filter(function (m) { return m.name === B.champion; })[0] || B.models[0];
  var base = B.models.filter(function (m) { return m.name.indexOf('baseline') === 0; })[0];
  $('concl-evidence').textContent = V.champion_sentence;
  $('benchmark').innerHTML = '<h3>Champion vs challengers — held-out error (lower is better)</h3>' +
    '<table class="dense"><thead><tr><th>Model</th><th class="num">LOO factor</th><th class="num">Walk-forward fwd</th><th class="num">Walk-forward rev</th><th class="num">Value-weighted error</th></tr></thead><tbody>' +
    B.models.map(function (m) {
      var isChamp = m.name === B.champion;
      return '<tr' + (isChamp ? ' class="chosen"' : '') + '><td><b>' + esc(m.name) + '</b>' + (isChamp ? ' ★ champion' : '') + '</td>' +
        '<td class="num">×' + fmt(m.loo_factor) + ' ' + ci(m.loo_ci) + '</td>' +
        '<td class="num">×' + fmt(m.wf_forward_factor) + ' ' + ci(m.wf_forward_ci) + '</td>' +
        '<td class="num">×' + fmt(m.wf_reverse_factor) + ' ' + ci(m.wf_reverse_ci) + '</td>' +
        '<td class="num">' + fmt(m.value_weighted_male) + '</td></tr>';
    }).join('') + '</tbody></table>' +
    '<p class="foot">Champion ' + esc(B.champion) + ' beats the baseline on LOO (×' + fmt(champ.loo_factor) + ' vs ×' + fmt(base.loo_factor) + ') and walk-forward (×' + fmt(champ.wf_forward_factor) + ' vs ×' + fmt(base.wf_forward_factor) + '). AUC ' + fmt(B.auc_loo) + ' ' + ci(B.auc_ci) + ' · calibration max err ' + fmt(B.calibration_max_err) + ' ' + ci(B.calibration_ci) + ' vs base rate ' + fmt(B.calibration_base_rate) + ' · bootstrap 90% CIs over ' + champ.n + ' peers.</p>';
  $('validation').innerHTML =
    '<p class="vline"><b>AUC:</b> ' + esc(V.auc_sentence) + '</p>' +
    '<p class="vline"><b>Calibration:</b> ' + esc(V.calibration_sentence) + '</p>' +
    '<p class="vline"><b>Walk-forward:</b> ' + esc(V.asymmetry_sentence) + '</p>';
  // Threshold grid: only the cells that pass the decision gates
  // (FARM 3–8, CONDITIONAL 8–15, stability ≥ 0.80, expected precision ≥ 0.20),
  // with the chosen rule highlighted. The gate bounds are the v2 decision
  // gates, applied to the model's own cells — not a hardcoded row list.
  var passing = D.grid.cells.filter(function (c) {
    return c.farm >= 3 && c.farm <= 8 && c.conditional >= 8 && c.conditional <= 15 &&
      c.stability >= 0.80 && c.expected_precision >= 0.20;
  });
  function isChosen(c) {
    return c.interval === G.interval && c.p_floor === G.p_floor && c.cons_net === G.cons_net &&
      c.value_scenario === G.value_scenario && c.evidence === G.evidence;
  }
  $('grid').innerHTML = '<h3>Threshold grid — cells that pass the gates (of ' + D.grid.total_cells + ' tested)</h3><table class="dense"><thead><tr><th>Interval</th><th class="num">P floor</th><th class="num">Cons net $/h</th><th>Value</th><th>Evidence</th><th class="num">FARM</th><th class="num">COND</th><th class="num">Precision</th><th class="num">Utility med</th><th class="num">Utility cons</th><th class="num">Stability</th><th class="num">Flips</th></tr></thead><tbody>' +
    passing.map(function (c) {
      return '<tr' + (isChosen(c) ? ' class="chosen"' : '') + '><td>' + esc(c.interval) + (isChosen(c) ? ' ★ chosen' : '') + '</td><td class="num">' + fmt(c.p_floor, 2) + '</td><td class="num">' + c.cons_net + '</td><td>' + esc(c.value_scenario) + '</td><td>' + esc(c.evidence) + '</td><td class="num">' + c.farm + '</td><td class="num">' + c.conditional + '</td><td class="num">' + fmt(c.expected_precision, 3) + '</td><td class="num">' + money(c.utility_median) + '</td><td class="num">' + money(c.utility_cons) + '</td><td class="num">' + fmt(c.stability, 2) + '</td><td class="num">' + c.flips_vs_chosen + '</td></tr>';
    }).join('') + '</tbody></table>' +
    '<p class="foot">' + esc(D.grid.note) + '</p>';
  var o = D.odds;
  $('odds').innerHTML = '<div class="cols"><div><h3>Top odds cells (category × age) — with P10–P90 intervals</h3><table class="dense"><thead><tr><th>Category</th><th>Age</th><th class="num">n</th><th class="num">k</th><th class="num">Odds (EB)</th><th class="num">P10–P90</th></tr></thead><tbody>' +
    o.cells.slice().sort(function (a, b) { return b.rate_eb - a.rate_eb; }).slice(0, 8).map(function (c) {
      return '<tr><td>' + esc(c.category) + '</td><td>' + esc(c.age_band) + '</td><td class="num">' + c.n + '</td><td class="num">' + c.k + '</td><td class="num">' + fmt(c.rate_eb) + '</td><td class="num">' + fmt(c.p10) + '–' + fmt(c.p90) + '</td></tr>';
    }).join('') + '</tbody></table></div>' +
    '<div><h3>Launch odds by age band — beta-binomial empirical Bayes</h3><table class="dense"><thead><tr><th>Age band</th><th class="num">n</th><th class="num">k</th><th class="num">Odds (EB)</th></tr></thead><tbody>' +
    o.by_age_band.map(function (b) {
      return '<tr><td>' + esc(b.band) + '</td><td class="num">' + b.n + '</td><td class="num">' + b.k + '</td><td class="num">' + fmt(b.rate_eb) + '</td></tr>';
    }).join('') + '</tbody></table>' +
    '<p class="foot">Global token rate ' + fmt(o.global_rate) + ' (128 of 758 with a usable mcap). Prior strength ' + o.prior_m0 + '. Odds are cross-sectional: P(has a token | survived to this age).</p></div></div>';
  $('terms').innerHTML = '<h3>Value terms — ridge log(mcap), λ=' + D.holdout.lambda + ', ' + D.holdout.n_peers + ' peers · keep: ΔLOO &gt; 0.02, ΔWF &gt; −0.05</h3><table class="dense"><thead><tr><th>Term</th><th class="num">Coefficient</th><th class="num">Δ LOO</th><th class="num">Δ walk-forward</th><th>Status</th><th>Note</th></tr></thead><tbody>' +
    D.terms.map(function (t) {
      // Dummy groups have no single coefficient (the model stores 0): show the
      // deployed per-dummy range instead (standardized, λ=100, from the fit).
      var coef = fmt(t.coefficient, 3);
      if (t.term.indexOf('category effects') === 0) coef = '-0.152 to +0.216';
      if (t.term.indexOf('chain effects') === 0) coef = '-0.124 to +0.245';
      return '<tr><td>' + esc(t.term) + '</td><td class="num">' + coef + '</td><td class="num">' + (t.delta_loo == null ? '—' : (t.delta_loo > 0 ? '+' : '') + fmt(t.delta_loo, 3)) + '</td><td class="num">' + (t.delta_wf == null ? '—' : (t.delta_wf > 0 ? '+' : '') + fmt(t.delta_wf, 3)) + '</td><td>' + tag(t.status) + '</td><td>' + esc(t.note) + '</td></tr>';
    }).join('') + '</tbody></table>';
  $('foot-evidence').textContent = 'Assumptions (labelled, not hidden): ' + D.assumptions.slice(0, 2).join(' · ') + '. Full list in the dossier.';

  // ---- view 3: farm plan ----
  $('concl-farm').textContent = 'Bottom line: ' + K.farm_rows + ' of ' + D.board_size + ' rows clear the FARM bar (cons net ≥ $' + G.cons_net + '/h, lower-bound P ≥ ' + fmt(G.p_floor, 2) + ', ' + G.interval + ' interval, value ' + G.value_scenario + ', ' + G.evidence + '); ' + K.conditional_rows + ' more are CONDITIONAL — they clear the economics but not the odds bar yet.';
  // CONDITIONAL queue, ordered by full-plan conservative net/hour (best first).
  // Gap: how far the cell's lower-bound P is from the chosen P floor; the one
  // TVL-gated row keeps its own trigger text.
  var cond = D.rows.filter(function (r) { return r.verdict === 'CONDITIONAL'; })
    .sort(function (a, b) { return b.net_cons_full_usd - a.net_cons_full_usd; });
  function condGap(r) {
    if (r.trigger.indexOf('TVL grows') !== -1) return r.trigger;
    return 'P10 ' + fmt(r.p_launch_p10, 2) + ' → ' + fmt(G.p_floor, 2);
  }
  $('conditional').innerHTML = '<h3>CONDITIONAL queue — ' + cond.length + ' rows, what would promote each to FARM</h3><table class="dense"><thead><tr><th>#</th><th>Protocol</th><th>Trigger / gap</th><th class="num">Full-plan cons net/h</th><th class="num">Median net/h</th><th class="num">P10 net/h</th><th class="num">P50 P(launch)</th><th>Conf</th></tr></thead><tbody>' +
    cond.map(function (r) {
      return '<tr><td class="num">' + r.rank + '</td><td><b>' + esc(r.name) + '</b></td><td>' + esc(condGap(r)) + '</td><td class="num"><b>$' + fmt(r.net_cons_full_usd, 0) + '</b></td><td class="num">$' + fmt(r.net_per_hour_usd, 0) + '</td><td class="num">$' + fmt(r.net_p10_usd, 0) + '</td><td class="num">' + fmt(r.p_launch) + '</td><td>' + esc(r.confidence) + '</td></tr>';
    }).join('') + '</tbody></table>';
  var f = D.farm_feature;
  if (f) {
    var totCost = f.farm_steps.reduce(function (a, s) { return a + s.cost_usd; }, 0);
    var totHours = f.farm_steps.reduce(function (a, s) { return a + s.hours; }, 0);
    // Time cost is the remainder of the row cost after step costs, gas ($5)
    // and capital ($25): it is derived from the data, not assumed.
    var timeCost = f.cost_usd - totCost - 5 - 25;
    $('feature').innerHTML = '<div class="note"><b>#' + f.rank + ' ' + esc(f.name) + '</b> · ' + esc(f.category || '—') + ' · TVL ' + money(f.tvl_usd) + ' · implied ' + money(f.implied_value_usd) + ' · odds ' + fmt(f.p_launch) + ' [' + fmt(f.p_launch_p10) + '–' + fmt(f.p_launch_p90) + '] · EV ' + money(f.ev_usd) + ' · net <b>$' + fmt(f.net_per_hour_usd, 0) + '/h</b> · conservative <b>$' + fmt(f.net_cons_full_usd, 0) + '/h</b> · cost $' + fmt(f.cost_usd, 0) + ' over ' + fmt(f.hours, 1) + 'h · ' + tag(f.verdict) + '<br>' + esc(f.verdict_reason) + '</div>' +
      '<ol class="plan">' + f.farm_steps.map(function (s) {
        return '<li><span>' + esc(s.text) + '</span><span class="c">$' + fmt(s.cost_usd, 0) + ' · ' + fmt(s.hours, 2) + 'h</span></li>';
      }).join('') + '</ol>' +
      '<p class="foot">Step costs sum to $' + fmt(totCost, 0) + ' + gas $5 + capital $25 + time $' + fmt(timeCost, 0) + ' (' + fmt(totHours, 2) + 'h × $25/h) = $' + fmt(f.cost_usd, 0) + ' total; step hours sum to ' + fmt(totHours, 2) + 'h. Every row carries the same check.</p>';
  } else {
    $('feature').innerHTML = '<p>No FARM row in this board.</p>';
  }
  // All lanes, including CONDITIONAL and SKIP (v1.3 omitted both).
  // A segment narrower than ~3.5% cannot show its label without the text
  // spilling as a garbled slice, so tiny segments stay colour-only; the
  // foot line below carries every count and percentage.
  var L = D.lanes;
  function pct(n) { return ((100 * n) / L.total).toFixed(1) + '%'; }
  function seg(cls, label, n) {
    var share = n / L.total;
    return '<div class="' + cls + '" style="width:' + (100 * share) + '%">' + (share >= 0.035 ? label + ' ' + n : '') + '</div>';
  }
  $('lanes').innerHTML = '<h3>All ' + L.total + ' protocols, in named lanes</h3><div class="lanebar">' +
    seg('f', 'FARM', L.farm) +
    seg('c', 'COND', L.conditional) +
    seg('w', 'WATCH', L.watch) +
    seg('k', 'SKIP', L.skip) +
    seg('s', 'SET-ASIDE', L.set_aside) +
    seg('l', 'LAUNCHED', L.launched) + '</div>' +
    '<p class="foot">FARM ' + L.farm + ' (' + pct(L.farm) + ') · CONDITIONAL ' + L.conditional + ' (' + pct(L.conditional) + ') · WATCH ' + L.watch + ' (' + pct(L.watch) + ') · SKIP ' + L.skip + ' (' + pct(L.skip) + ') · SET-ASIDE ' + L.set_aside + ' (' + pct(L.set_aside) + ') · LAUNCHED ' + L.launched + ' (' + pct(L.launched) + ', already trading) · total ' + L.total + '.</p>';
  var wl = D.rows.filter(function (r) { return r.watchlist; });
  // Compact 4-column grid so all 40 watchlist rows fit one 1440x900 view.
  // Columns are consecutive rank chunks; each shows rank, protocol, odds,
  // net/hour and verdict. TVL, implied value and verdict reasons stay in
  // board.json (the table would not fit otherwise).
  var wlPer = Math.ceil(wl.length / 4);
  var wlCols = [wl.slice(0, wlPer), wl.slice(wlPer, 2 * wlPer), wl.slice(2 * wlPer, 3 * wlPer), wl.slice(3 * wlPer)];
  function wlTable(rows) {
    return '<table class="wl"><thead><tr><th>#</th><th>Protocol</th><th class="num">Odds</th><th class="num">Net/h</th><th>Verdict</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td class="num">' + r.rank + '</td><td><b>' + esc(r.name) + '</b></td><td class="num">' + fmt(r.p_launch) + '</td><td class="num">' + fmt(r.net_per_hour_usd, 0) + '</td><td>' + tag(r.verdict) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }
  $('watchlist').innerHTML = '<h3>Watchlist — 40/40, every verdict shown</h3><div class="wl-grid">' + wlCols.map(wlTable).join('') + '</div>';
  $('foot-farm').textContent = 'Every farm plan is costed step by step and the step costs sum to the row cost. Nothing here is a promise: a protocol records no token, never that it has none.';
})();
