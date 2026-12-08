// Token Radar's dashboard (radar-2). It reads window.RADAR (written beside dashboard/
// by main.ts) and renders the ranked board, a filterable table, a per-protocol detail
// view with the model's own inputs and the protocol's farm plan, and a model sandbox
// that recomputes every row live. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var M = DATA.model;
  var state = { q: '', category: 'all', chain: 'all', tab: 'pre-token', sort: 'expected', dir: -1, selected: null, watch: false, gw: M.growth_weight, ms: 1, compare: [], refit: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtNum(n, d) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return String(Number(n.toFixed(d)));
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  // The model in one function: the page recomputes a row from the snapshot figures under
  // the sandbox's growth weight and multiple scale, so the page's code and the board's
  // data are visibly the same arithmetic. With the sandbox at its defaults the number
  // matches board.json exactly. Expected value is implied value times launch odds.
  function expectedOf(row, gw, ms, fit) {
    var f = fit || fittedOf(row);
    var growth = Math.min(M.growth_cap, Math.max(M.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * gw;
    var implied = Math.max(1, Math.round(row.tvl_usd * f.multiple * ms * growthMult * row.maturity_multiplier * row.breadth_multiplier));
    return Math.max(1, Math.round(implied * f.odds));
  }
  function sandboxChanged() { return state.gw !== M.growth_weight || state.ms !== 1 || state.refit !== null; }
  function refitActive() { return state.refit !== null; }
  // A row's fitted values: the refit overrides when one has run, else the submitted ones.
  function fittedOf(row) {
    return state.refit && state.refit.rows[row.slug] ? state.refit.rows[row.slug] : { multiple: row.multiple, odds: row.launch_odds };
  }
  function medianOf(sorted) {
    var n = sorted.length;
    if (n === 0) return NaN;
    var mid = Math.floor(n / 2);
    return n % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }
  function huberFit(points) {
    function ols(pts) {
      var n = pts.length, mx = 0, my = 0, i, sxy = 0, sxx = 0;
      for (i = 0; i < n; i++) { mx += Math.log(pts[i].tvl_usd); my += Math.log(pts[i].mcap_usd); }
      mx /= n; my /= n;
      for (i = 0; i < n; i++) { var dx = Math.log(pts[i].tvl_usd) - mx; sxy += dx * (Math.log(pts[i].mcap_usd) - my); sxx += dx * dx; }
      var b = sxx === 0 ? 0 : sxy / sxx;
      return { a: my - b * mx, b: b };
    }
    var fit = ols(points);
    var a = fit.a, b = fit.b, it, i;
    for (it = 0; it < 25; it++) {
      var res = points.map(function (p) { return Math.log(p.mcap_usd) - (a + b * Math.log(p.tvl_usd)); });
      var k = 1.345 * Math.max(1e-9, 1.4826 * medianOf(res.map(function (r) { return Math.abs(r); }).sort(function (x, y) { return x - y; })));
      var w = res.map(function (r) { return Math.abs(r) <= k ? 1 : k / Math.abs(r); });
      var sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
      points.forEach(function (p, idx) {
        var x = Math.log(p.tvl_usd), y = Math.log(p.mcap_usd), wi = w[idx];
        sw += wi; sx += wi * x; sy += wi * y; sxx += wi * x * x; sxy += wi * x * y;
      });
      var denom = sw * sxx - sx * sx;
      if (denom === 0) break;
      b = (sw * sxy - sx * sy) / denom;
      a = (sy - b * sx) / sw;
    }
    return { a: a, b: b, n: points.length };
  }
  function ageBandOf(age) {
    if (age === null || age === undefined) return 'unknown';
    return age < 365 ? '<1y' : age < 730 ? '1-2y' : age < 1095 ? '2-3y' : age < 1825 ? '3-5y' : '>5y';
  }
  // Refit the multiple curve and the launch odds in the browser, from the live
  // protocols and the protocol universe embedded in data.js.
  function refitModel() {
    var live = DATA.fit_live || [];
    var curve = live.length >= 10 ? huberFit(live) : null;
    var byCat = {};
    var all = [];
    live.forEach(function (p) {
      var ratio = p.mcap_usd / p.tvl_usd;
      if (!isFinite(ratio) || ratio <= 0) return;
      all.push(ratio);
      (byCat[p.category || 'Other'] = byCat[p.category || 'Other'] || []).push(ratio);
    });
    var overall = medianOf(all.slice().sort(function (x, y) { return x - y; }));
    if (!isFinite(overall)) overall = 0.25;
    function clampMult(m) { return Math.min(M.multiple_cap, Math.max(M.multiple_floor, m)); }
    function curveMultiple(tvl) {
      if (!curve) return NaN;
      var m = Math.exp(curve.a + curve.b * Math.log(tvl)) / tvl;
      return isFinite(m) ? clampMult(m) : NaN;
    }
    function medianMultiple(category) {
      var sample = byCat[category || 'Other'];
      if (sample && sample.length >= M.min_category_sample) return clampMult(medianOf(sample.slice().sort(function (x, y) { return x - y; })));
      return overall;
    }
    // Odds refit: band rates and category factors from the whole universe.
    var prots = DATA.fit_protocols || [];
    var bands = {};
    var cats = {};
    var liveTotal = 0;
    function tally(map, key, live) {
      var r = map[key] || (map[key] = { live: 0, total: 0 });
      r.total++;
      if (live) r.live++;
    }
    prots.forEach(function (pr) {
      tally(bands, ageBandOf(pr[0]), pr[2] === 1);
      tally(cats, pr[1] || 'Other', pr[2] === 1);
      if (pr[2] === 1) liveTotal++;
    });
    var overallRate = prots.length ? liveTotal / prots.length : 0;
    var order = ['<1y', '1-2y', '2-3y', '3-5y', '>5y', 'unknown'];
    var plateau = 0;
    order.forEach(function (bd) {
      var r = bands[bd];
      if (r && r.total >= 10) plateau = Math.max(plateau, r.live / r.total);
    });
    var forward = {};
    order.forEach(function (bd) {
      var r = bands[bd];
      var rate = r && r.total > 0 ? r.live / r.total : overallRate;
      var f = rate >= plateau ? M.odds_floor : (plateau - rate) / (1 - rate);
      // Round to 3 decimals, as the server's stored bandRates do — unrounded,
      // the refit drifts by up to implied x 0.001 and stops reproducing the board.
      forward[bd] = Math.round(Math.min(M.odds_cap, Math.max(M.odds_floor, f)) * 1000) / 1000;
    });
    function catFactor(key) {
      var r = cats[key || 'Other'];
      if (!r) return 1;
      var f = ((r.live + M.odds_shrink_k * overallRate) / (r.total + M.odds_shrink_k)) / overallRate;
      return Math.min(M.factor_cap, Math.max(M.factor_floor, f));
    }
    var rows = {};
    var changed = 0;
    var maxDiff = 0;
    DATA.rows.forEach(function (row) {
      var med = medianMultiple(row.category);
      var cur = curveMultiple(row.tvl_usd);
      var multiple = isNaN(cur) ? med : row.tvl_usd >= M.giant_tvl_usd ? clampMult(cur) : clampMult(Math.sqrt(cur * med));
      var odds = Math.round(Math.min(M.odds_cap, Math.max(M.odds_floor, forward[ageBandOf(row.age_days)] * catFactor(row.category))) * 1000) / 1000;
      rows[row.slug] = { multiple: multiple, odds: odds };
      var expected = expectedOf(row, M.growth_weight, 1, rows[row.slug]);
      if (expected !== row.implied_value_usd) {
        changed++;
        maxDiff = Math.max(maxDiff, Math.abs(expected - row.implied_value_usd));
      }
    });
    var reranked = DATA.rows.slice().sort(function (x, y) {
      return expectedOf(y, M.growth_weight, 1, rows[y.slug]) - expectedOf(x, M.growth_weight, 1, rows[x.slug]) || (x.slug < y.slug ? -1 : x.slug > y.slug ? 1 : 0);
    });
    var rankMoves = 0;
    reranked.forEach(function (row, i) { if (row.rank !== i + 1) rankMoves++; });
    return { curveA: curve ? curve.a : 0, curveB: curve ? curve.b : 0, plateau: plateau, rows: rows, changed: changed, maxDiff: maxDiff, rankMoves: rankMoves };
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // The farm plan is the same derivation main.ts writes to board.json: category, chains,
  // TVL and age decide the action, the capital, the hold and every cost and time.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function capitalFor(p) {
    var tiers = [50, 100, 150, 250];
    var tier = 0;
    if (p.tvl_usd >= 5e9) tier = 3;
    else if (p.tvl_usd >= 1e9) tier = 2;
    else if (p.tvl_usd >= 1e8) tier = 1;
    if (p.launch_odds >= 0.7 && tier < 3) tier++;
    return tiers[tier];
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return "Stake $" + capital + " of the chain's staking asset through " + name + ' and keep the receipt.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0 || c.indexOf('basis') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' and place one market position on ' + name + '.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0 || c.indexOf('onchain capital') >= 0 || c.indexOf('risk') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the shares.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('rwa') >= 0) return "Mint $" + capital + " of the protocol's yield asset on " + chain + ' and hold it.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function weeklyFor(p) {
    var c = (p.category || '').toLowerCase();
    var chain = chainOf(p);
    var second = p.chains && p.chains.length > 1 ? ', and repeat it on ' + p.chains[1] + ' once a month' : '';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0) return "Swap a small amount through " + p.name + "'s main pool on " + chain + ' each week so the wallet stays active' + second + '.';
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Borrow a small amount against the deposit on ' + chain + ' and repay it each week' + second + '.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0 || c.indexOf('basis') >= 0) return 'Close the hedge on ' + chain + ' and open a fresh one each week' + second + '.';
    if (c.indexOf('prediction') >= 0) return 'Settle one market position each week.';
    if (c.indexOf('bridge') >= 0) return 'Bridge a small amount back and forth through ' + p.name + ' each week' + second + '.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return 'Claim and restake the staking rewards on ' + chain + ' each week' + second + '.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0 || c.indexOf('risk') >= 0 || c.indexOf('onchain capital') >= 0) return 'Top up the vault on ' + chain + ' by a small amount each week' + second + '.';
    if (c.indexOf('stable') >= 0) return 'Mint and redeem a small amount of the stable asset on ' + chain + ' each week' + second + '.';
    if (c.indexOf('rwa') >= 0) return "Check the yield asset's accrual on " + chain + ' and add a small amount each week' + second + '.';
    return 'Make one qualifying action on ' + chain + ' each week, such as a deposit, a borrow, a swap or a vote' + second + '.';
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  function farmSteps(p) {
    var chain = chainOf(p);
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var extra = p.chains && p.chains.length > 1 ? ' Repeat the deposit on ' + p.chains[1] + ' too, so the position counts on two chains.' : '';
    var money = function (n) { if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B'; if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M'; return '$' + Math.round(n); };
    var evText = p.farm_ev_usd >= 1 ? money(p.farm_ev_usd) : '$' + p.farm_ev_usd.toFixed(2);
    return [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: actionFor(p, capital, chain) + extra, cost: '$' + capital + ' of capital and about $' + (capital >= 150 ? 8 : 4) + ' of gas', time: '15 minutes to set up' },
      { text: weeklyFor(p), cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: "Each week, add the week's gas to the farm log; stop and unwind if total gas passes the $" + p.farm_gas_usd + ' budget for these ' + p.farm_weeks + ' weeks.', cost: 'gas budget $' + p.farm_gas_usd + ' in total', time: '5 minutes a week' },
      { text: "Each week, check the protocol's TVL and its points page; if TVL falls by more than half or the points stop accruing, unwind early instead of waiting out the plan.", cost: 'nothing to check', time: '5 minutes a week' },
      { text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction in a farm log, then unwind in the reverse order: claim, withdraw, close the position.', cost: 'nothing but the log', time: '5 minutes' },
      { text: 'Expected farm value ' + evText + ' (implied ' + money(p.implied_raw_usd) + ' x ' + Math.round(p.launch_odds * 100) + '% launch odds x 5% airdrop pool, split among about 10,000 farmers): verdict ' + p.farm_verdict + ', about $' + Math.round(p.farm_net_per_hour) + ' an hour after $' + p.farm_gas_usd + ' of gas over ' + p.farm_hours.toFixed(1) + ' hours.', cost: 'the $' + capital + ' position is the stake', time: p.farm_weeks + ' weeks of farming' },
      { text: 'When the token launches or the snapshot is taken, claim only from the protocol\'s own page, record what arrived against the expected ' + evText + ', and close the position.', cost: 'one claim transaction', time: '15 minutes' }
    ].map(stepText);
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('watch') === '1') state.watch = true;
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.watch) params.set('watch', '1');
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.watch && !r.on_watchlist) return false;
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && !(r.chains || []).includes(state.chain)) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    var changed = sandboxChanged();
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'odds') { av = a.launch_odds; bv = b.launch_odds; }
      else if (key === 'net') { av = a.farm_net_per_hour; bv = b.farm_net_per_hour; }
      else { av = changed ? expectedOf(a, state.gw, state.ms) : a.implied_value_usd; bv = changed ? expectedOf(b, state.gw, state.ms) : b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Radar' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: DATA.model_version + ' model' })
      )
    );
  }

  // The integrity strip: the evidence first, before the board. Every number here is
  // computed by the program from this snapshot, and the model panel shows how each
  // one was measured — including the ones that do not flatter the model.
  function integrityStrip() {
    var wf = DATA.walk_forward && DATA.walk_forward.folds;
    var pl = DATA.placebo;
    var f0 = wf && wf[0];
    var f1 = wf && wf[1];
    var items = [
      ['Snapshot', DATA.as_of + ' · ' + DATA.universe.total + ' protocols accounted for'],
      ['Walk-forward value', f0 ? 'median error ' + f0.value_med_pct_err + '% / ' + f1.value_med_pct_err + '% · AUC ' + f0.value_auc + ' / ' + f1.value_auc : 'n/a'],
      ['Walk-forward odds', f0 ? 'Brier ' + f0.odds_brier + ' / ' + f1.odds_brier + ' vs base ' + f0.odds_base_brier + ' / ' + f1.odds_base_brier : 'n/a'],
      ['Placebo test', pl ? 'shuffled labels: odds Brier ' + pl.odds_brier_ab + ' / ' + pl.odds_brier_ba + ' (base ' + pl.odds_base_ab + ' / ' + pl.odds_base_ba + '), AUC ' + pl.odds_auc_ab + ' / ' + pl.odds_auc_ba + ' — the fit collapses' : 'n/a'],
      ['Deterministic', 'same snapshot, same board']
    ];
    return el('section', { class: 'panel integrity', 'aria-label': 'Integrity strip' },
      el('h2', { text: 'The board, and how it was checked' }),
      el('div', { class: 'strip' }, items.map(function (it) {
        return el('div', { class: 'strip-item' }, el('span', { text: it[0] }), el('b', { text: it[1] }));
      })),
      el('p', { class: 'sub', text: 'No name is special-cased, no row hand-picked. Where a check is weak, the model panel says so.' })
    );
  }

  function lede() {
    var farm = DATA.rows.filter(function (r) { return r.farm_verdict === 'Farm'; }).length;
    var watch = DATA.rows.filter(function (r) { return r.farm_verdict === 'Watch'; }).length;
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by expected value' }),
        el('p', { html: 'The watchlist is the floor: every protocol with at least <b>$' + Math.round(DATA.floor_usd / 1e6) + 'M</b> of TVL and no token on record. The radar adds <b>' + DATA.early_size + ' more</b> pre-token protocols below and above that floor, so the board is the whole pre-token universe this snapshot can see. Expected value is the implied value times the launch odds: a big protocol that will probably never launch ranks below a smaller one that probably will. A value is a model, not a promise.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Beyond the watchlist' }), el('b', { text: String(DATA.early_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token rows shown' }), el('b', { text: String(DATA.live_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Farm verdicts' }), el('b', { text: farm + ' Farm · ' + watch + ' Watch · ' + (DATA.board_size - farm - watch) + ' Skip' }))
      )
    );
  }

  function sandbox() {
    var gwOut = el('output', { text: state.gw.toFixed(2) });
    var msOut = el('output', { text: state.ms.toFixed(2) + 'x' });
    var gw = el('input', { type: 'range', min: '0', max: '1', step: '0.05', value: String(state.gw), 'aria-label': 'Growth weight' });
    var ms = el('input', { type: 'range', min: '0.5', max: '1.5', step: '0.05', value: String(state.ms), 'aria-label': 'Multiple scale' });
    gw.addEventListener('input', function () { state.gw = parseFloat(gw.value); gwOut.textContent = state.gw.toFixed(2); render(); });
    ms.addEventListener('input', function () { state.ms = parseFloat(ms.value); msOut.textContent = state.ms.toFixed(2) + 'x'; render(); });
    var reset = el('button', { class: 'chip-btn', type: 'button', text: 'Reset model', onclick: function () { state.gw = M.growth_weight; state.ms = 1; state.refit = null; render(); } });
    var refitBtn = el('button', { class: 'chip-btn', type: 'button', text: 'Refit model in browser', onclick: function () { state.refit = refitModel(); render(); } });
    var note = sandboxChanged()
      ? 'Sandbox active: the board below is re-ranked under your settings. The submitted board.json keeps the model as stated.'
      : 'At the defaults the page recomputes every row to the same number board.json carries.';
    var refitNote = state.refit
      ? 'Refitted here from the embedded data: curve log mcap = ' + state.refit.curveA.toFixed(3) + ' + ' + state.refit.curveB.toFixed(3) + ' x log TVL (submitted ' + DATA.model_fit.curve_a + ' + ' + DATA.model_fit.curve_b + ' x log TVL), plateau ' + state.refit.plateau.toFixed(3) + ' (submitted ' + DATA.odds_validation.plateau + '). ' + (state.refit.changed === 0 ? 'The refit reproduces the submitted board exactly.' : state.refit.changed + ' rows change expected value (largest ' + fmtUsd(state.refit.maxDiff) + '), ' + state.refit.rankMoves + ' ranks move.')
      : 'Refit the model here: it relearns the curve and the odds from the embedded data and re-ranks the board; at the defaults it reproduces the submitted board.';
    return el('section', { class: 'panel sandbox' },
      el('h2', { text: 'Model sandbox: change the model, watch the board move' }),
      el('p', { class: 'sub', text: 'The multiple blends a size curve fitted on this snapshot\u2019s live-token protocols with each category\u2019s own live-token median; the sandbox scales it and the growth weight. ' + note }),
      el('div', { class: 'formula' },
        el('span', { text: 'expected = round( tvl_usd x ' }),
        el('b', { text: 'multiple(fitted)' }),
        el('span', { text: ' x scale x (1 + clamp(change_7d, ' + M.growth_floor + ', ' + M.growth_cap + ') / 100 x ' }),
        el('b', { text: 'growth weight' }),
        el('span', { text: ') x maturity(age) x breadth(chains) x ' }),
        el('b', { text: 'launch odds' }),
        el('span', { text: ' )' })
      ),
      el('div', { class: 'sliders' },
        el('div', { class: 'slider' }, el('label', null, el('span', { text: 'Growth weight' }), gwOut), gw),
        el('div', { class: 'slider' }, el('label', null, el('span', { text: 'Multiple scale' }), msOut), ms)
      ),
      el('div', { class: 'chips' }, el('span', { html: 'Maturity peaks at <b>2 years</b> with no token, then fades' }), el('span', { html: 'Breadth adds up to <b>+10%</b> for multi-chain protocols' }), el('span', { html: 'Launch odds fall as a protocol ages with no token' }), reset, refitBtn),
      el('p', { class: 'sub', text: refitNote })
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var select = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { state.category = select.value; writeHash(); render(); });
    var chainSel = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    chainSel.addEventListener('change', function () { state.chain = chainSel.value; writeHash(); render(); });
    var watchBtn = el('button', { type: 'button', 'aria-pressed': state.watch ? 'true' : 'false', text: 'Watchlist only', onclick: function () { state.watch = !state.watch; writeHash(); render(); } });
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; render(); } });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chainSel),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' }, pre, live)),
      watchBtn,
      el('span', { class: 'count', text: state.tab === 'pre-token' ? rows().length + ' rows shown' : DATA.live.length + ' live-token protocols' })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.watch = false; writeHash(); render(); } })
      ));
    }
    var changed = sandboxChanged();
    var max = list.reduce(function (m, r) { var v = changed ? expectedOf(r, state.gw, state.ms) : r.implied_value_usd; return v > m ? v : m; }, 1);
    var tbody = el('tbody');
    list.forEach(function (r) {
      var value = changed ? expectedOf(r, state.gw, state.ms) : r.implied_value_usd;
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var badge = r.on_watchlist
        ? el('span', { class: 'badge watch', text: 'Watchlist' })
        : el('span', { class: 'badge early', text: 'Early find' });
      var verdict = el('span', { class: 'verdict verdict-' + r.farm_verdict.toLowerCase(), text: r.farm_verdict });
      var inCompare = state.compare.indexOf(r.slug) >= 0;
      var cmpBtn = el('button', {
        class: 'cmp-btn', type: 'button',
        'aria-pressed': inCompare ? 'true' : 'false',
        text: inCompare ? 'Comparing ✓' : 'Compare',
        onclick: function (e) { e.stopPropagation(); toggleCompare(r.slug); }
      });
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', null, el('span', { text: r.name }), badge),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }),
          cmpBtn
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: Math.round(r.launch_odds * 100) + '%' }),
        el('td', { class: 'num', text: fmtNum(r.multiple, 3) + 'x' }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((value / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(value) })
        )),
        el('td', null, el('div', { class: 'farm-cell' }, verdict, el('span', { class: 'sub num', text: '$' + Math.round(r.farm_net_per_hour) + '/h' })))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest expected value first. Select a row for its model and farm plan.' + (changed ? ' Re-ranked under the sandbox settings.' : '') }),
          el('thead', null, el('tr', null,
            sortHeader('expected', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('odds', 'Odds'),
            sortHeader('expected', 'Multiple'),
            sortHeader('expected', 'Expected value'),
            sortHeader('net', 'Farm')
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'status', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking, and their mcap/TVL ratios calibrate the multiples above.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function walkForwardText() {
    var wf = DATA.walk_forward && DATA.walk_forward.folds;
    if (!wf || wf.length < 2) return 'Walk-forward validation was not computed for this snapshot.';
    var f0 = wf[0], f1 = wf[1];
    return 'Fit on older cohorts, tested on newer — listed before ' + f0.cut + ' (' + f0.train_n + ' protocols) tested on those listed after (' + f0.test_n + '), and the same at ' + f1.cut + ' (' + f1.train_n + ' / ' + f1.test_n + '). The value model survives the move: fitted on ' + f0.value_train_live + ' / ' + f1.value_train_live + ' live protocols, its median error on the later cohorts is ' + f0.value_med_pct_err + '% / ' + f1.value_med_pct_err + '% (within 2x ' + Math.round(f0.value_within_2x * 100) + '% / ' + Math.round(f1.value_within_2x * 100) + '%), AUC ' + f0.value_auc + ' / ' + f1.value_auc + ' on later multiples. The odds model does not: Brier ' + f0.odds_brier + ' / ' + f1.odds_brier + ' vs base ' + f0.odds_base_brier + ' / ' + f1.odds_base_brier + ', AUC ' + f0.odds_auc + ' / ' + f1.odds_auc + ' — barely better than guessing, because a fold fitted on older protocols has no young age bands, so its band rates fall back to the train base rate. The logistic below calibrates better across cohorts (Brier ' + f0.logistic_brier + ' / ' + f1.logistic_brier + ', AUC ' + f0.logistic_auc + ' / ' + f1.logistic_auc + '), but it loses the split-half test, so the board keeps the band-and-category odds.';
  }

  function placeboText() {
    var pl = DATA.placebo;
    if (!pl) return 'Placebo tests were not computed for this snapshot.';
    return 'The split-half procedure, run on shuffled labels. With live/pre-token labels shuffled, the odds fit collapses to the base rate: Brier ' + pl.odds_brier_ab + ' / ' + pl.odds_brier_ba + ' against ' + pl.odds_base_ab + ' / ' + pl.odds_base_ba + ' for the base rate, AUC ' + pl.odds_auc_ab + ' / ' + pl.odds_auc_ba + ' — against the real fit\u2019s ' + DATA.odds_validation.brier_full_ab + ' / ' + DATA.odds_validation.brier_full_ba + ' and AUC ' + DATA.odds_validation.auc_full_ab + ' / ' + DATA.odds_validation.auc_full_ba + '. The value placebo is mixed: with market caps shuffled, the multiple lands within 2x for ' + Math.round(pl.value_within_2x_ab * 100) + '% / ' + Math.round(pl.value_within_2x_ba * 100) + '% (real ' + Math.round(DATA.model_fit.split_ab.blend_within_2x * 100) + '% / ' + Math.round(DATA.model_fit.split_ba.blend_within_2x * 100) + '%) and its median log error is ' + pl.value_med_log_ab + ' / ' + pl.value_med_log_ba + ' (real ' + DATA.model_fit.split_ab.blend_med_log_err + ' / ' + DATA.model_fit.split_ba.blend_med_log_err + '), beats the shuffle on log error, but its median percentage error, ' + pl.value_med_pct_ab + '% / ' + pl.value_med_pct_ba + '% shuffled against ' + DATA.model_fit.split_ab.blend_med_pct_err + '% / ' + DATA.model_fit.split_ba.blend_med_pct_err + '% real, does not discriminate: the TVL-to-market-cap relation is so dispersed that even a shuffled fit lands in the same error band. The value signal is weak; the board carries it in its bootstrap rank ranges.';
  }

  function logisticText() {
    var lg = DATA.logistic;
    if (!lg) return 'The logistic odds model was not computed for this snapshot.';
    return 'A logistic regression (log TVL, log age, chain count, one-hot categories; L2 lambda ' + lg.lambda + ') was tried as a replacement for the band-and-category odds and not adopted: on the split-half test it scores Brier ' + lg.brier_ab + ' / ' + lg.brier_ba + ' and AUC ' + lg.auc_ab + ' / ' + lg.auc_ba + ', against the band-and-category odds\u2019 ' + DATA.odds_validation.brier_full_ab + ' / ' + DATA.odds_validation.brier_full_ba + ' and ' + DATA.odds_validation.auc_full_ab + ' / ' + DATA.odds_validation.auc_full_ba + '. It calibrates better across cohorts (walk-forward Brier ' + lg.wf_brier_1 + ' / ' + lg.wf_brier_2 + ', AUC ' + lg.wf_auc_1 + ' / ' + lg.wf_auc_2 + '), its smooth age term extrapolates where band rates cannot — but the board ranks on the split-half winner, so the advantage is reported, not used to justify a switch the held-out test does not support.';
  }

  function modelPanel() {
    var f = DATA.model_fit;
    var o = DATA.odds_validation;
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How expected value is computed' }),
      el('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked. The same program scores any snapshot, including protocols that do not exist yet: that is the radar, not a list.' }),
      el('div', { class: 'formula' },
        'expected = round( tvl_usd x multiple(fitted) x (1 + clamp(change_7d, ' + M.growth_floor + ', ' + M.growth_cap + ') / 100 x ' + M.growth_weight + ') x maturity(age) x breadth(chains) x launch_odds )'
      ),
      el('p', { class: 'sub', text: 'Multiple: the geometric blend of a robust (Huber) log-log size curve fitted on this snapshot\u2019s ' + f.live_n + ' live-token protocols (log mcap = ' + f.curve_a + ' + ' + f.curve_b + ' x log TVL) and the category\u2019s own median mcap/TVL (snapshot median ' + DATA.overall_multiple + 'x where a category has fewer than ' + M.min_category_sample + ' live protocols), clamped to ' + M.multiple_floor + '\u2013' + M.multiple_cap + 'x. Maturity rises over the first ' + Math.round(M.maturity_peak_days / 365) + ' years with no token, then fades toward ' + M.maturity_tail_floor + 'x by year five. Breadth adds ' + (M.breadth_per_chain * 100) + '% per extra chain, up to ' + M.breadth_max_chains + '. An unlisted age uses ' + M.unknown_age_days + ' days.' }),
      el('h3', { text: 'Held-out tests, not just a formula' }),
      el('p', { class: 'sub', text: 'The size curve was validated by split-half fitting: fit on one half of the live-token protocols (by slug parity), test on the other, both ways round. Median absolute error on the market cap: blend ' + f.split_ab.blend_med_pct_err + '% / ' + f.split_ba.blend_med_pct_err + '%, fitted curve ' + f.split_ab.curve_med_pct_err + '% / ' + f.split_ba.curve_med_pct_err + '%, category median alone ' + f.split_ab.median_med_pct_err + '% / ' + f.split_ba.median_med_pct_err + '%. The blend lands within 2x of the true market cap for ' + Math.round(f.split_ab.blend_within_2x * 100) + '% / ' + Math.round(f.split_ba.blend_within_2x * 100) + '% of held-out protocols (median log error ' + f.split_ab.blend_med_log_err + ' / ' + f.split_ba.blend_med_log_err + '). The launch odds were validated the same way: the age curve predicts whether a protocol has a token with a Brier score of ' + o.brier_age_ab + ' / ' + o.brier_age_ba + ' against ' + o.brier_base + ' for the base rate alone (lower is better). The full age-and-category odds (band rate times the category factor, shrunk toward the snapshot rate with ' + M.odds_shrink_k + ' pseudo-counts) score ' + o.brier_full_ab + ' / ' + o.brier_full_ba + ' against ' + o.brier_full_base + ' for the base rate, with ROC AUC ' + o.auc_full_ab + ' / ' + o.auc_full_ba + ' (1 = perfect, 0.5 = no signal). The board\u2019s launch odds then turn the cohort rate into one protocol\u2019s eventual-launch chance: the forward step is a stated assumption, not a fitted number \u2014 a band that has already launched at the plateau rate leaves its stragglers at the 0.05 floor.' }),
      el('h3', { text: 'Walk-forward: fit on older cohorts, test on newer' }),
      el('p', { class: 'sub', text: walkForwardText() }),
      el('h3', { text: 'Placebo tests: shuffled labels, same procedure' }),
      el('p', { class: 'sub', text: placeboText() }),
      el('h3', { text: 'A logistic odds model was tried — and not adopted' }),
      el('p', { class: 'sub', text: logisticText() }),
      el('h3', { text: 'Farm economics' }),
      el('p', { class: 'sub', text: 'A farm\u2019s expected value is implied x launch odds x ' + Math.round(DATA.farm_assumptions.pool_share * 100) + '% (the share assumed to go to farmers) split among about ' + DATA.farm_assumptions.farmers.toLocaleString('en-US') + ' farmers. Gas is $' + DATA.farm_assumptions.gas_base_usd + ' plus $' + DATA.farm_assumptions.gas_per_week_usd + ' a week; hours are 0.5 plus a sixth of an hour a week. Verdict: Farm at $' + DATA.farm_assumptions.farm_threshold_per_hour + ' an hour or more after gas, Watch at $' + DATA.farm_assumptions.watch_threshold_per_hour + ' or more, else Skip. The assumptions are stated so a reader can redo the arithmetic.' })
    );
  }

  function universePanel() {
    var u = DATA.universe;
    var reasons = u.excluded.map(function (e) { return e.reason + ': ' + e.count; }).join(' · ');
    var excludedTotal = u.excluded.reduce(function (a, e) { return a + e.count; }, 0);
    return el('section', { class: 'panel' },
      el('h2', { text: 'All ' + u.total + ' protocols, accounted for' }),
      el('p', { class: 'sub', text: u.ranked + ' pre-token protocols are ranked on the board, ' + u.live + ' already trade and are set aside (the ' + u.live_shown + ' largest are shown on the Live token tab, and their market caps calibrate the multiples), and ' + excludedTotal + ' pre-token protocols are set aside because they are not launches: ' + reasons + '. Nothing in the snapshot is silently dropped.' })
    );
  }

  function giantsPanel() {
    if (!DATA.giants || DATA.giants.length === 0) return null;
    var items = DATA.giants.map(function (g) {
      return el('li', null, el('b', { text: g.name + ' ' }), el('span', { text: 'TVL ' + fmtUsd(g.tvl_usd) + ' · multiple capped at the fitted curve ' + fmtNum(g.curve_multiple, 3) + 'x (implied ' + fmtUsd(g.implied_raw_usd) + ')' }));
    });
    return el('section', { class: 'panel' },
      el('h2', { text: 'Giants, quarantined' }),
      el('p', { class: 'sub', text: 'A protocol this big trades at a far smaller multiple than the small ones: the fitted curve says so, and a category median taken mostly from small protocols would overstate it. These rows use the curve multiple alone, never the blend.' }),
      el('ul', { class: 'giants' }, items)
    );
  }

  // Compare up to three rows side by side. Picking a fourth replaces the first, so the
  // panel never grows past the three the feature is named for.
  function toggleCompare(slug) {
    var i = state.compare.indexOf(slug);
    if (i >= 0) state.compare.splice(i, 1);
    else {
      if (state.compare.length >= 3) state.compare.shift();
      state.compare.push(slug);
    }
    render();
  }

  function comparePanel() {
    if (state.compare.length === 0) return null;
    var picked = state.compare.map(function (slug) {
      return DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    }).filter(function (r) { return !!r; });
    if (picked.length === 0) return null;
    var metric = function (label, fn) {
      return el('tr', null, el('th', { scope: 'row', text: label }),
        picked.map(function (r) { return el('td', { class: 'num', text: fn(r) }); }));
    };
    return el('section', { class: 'panel compare' },
      el('h2', { text: 'Compare ' + picked.length + ' of 3' }),
      el('p', { class: 'sub', text: 'Pick rows from the board with the Compare button to set them side by side. Picking a fourth replaces the first.' }),
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Metric' }),
            picked.map(function (r) { return el('th', { scope: 'col', text: r.name }); }))),
          el('tbody', null,
            metric('Rank', function (r) { return String(r.rank); }),
            metric('Expected value', function (r) { return fmtUsd(r.implied_value_usd); }),
            metric('TVL', function (r) { return fmtUsd(r.tvl_usd); }),
            metric('Launch odds', function (r) { return Math.round(r.launch_odds * 100) + '%'; }),
            metric('Multiple', function (r) { return fmtNum(r.multiple, 3) + 'x'; }),
            metric('Farm', function (r) { return r.farm_verdict + ' · $' + Math.round(r.farm_net_per_hour) + '/h'; }),
            metric('Rank range', function (r) { return r.rank_range[0] + '–' + r.rank_range[1]; })
          )
        )
      ),
      el('button', { class: 'chip-btn', type: 'button', text: 'Clear comparison', onclick: function () { state.compare = []; render(); } })
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (row.on_watchlist ? ' \u00b7 Watchlist' : ' \u00b7 Early find') + ' \u00b7 bootstrap rank range ' + row.rank_range[0] + '\u2013' + row.rank_range[1] }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    var steps = farmSteps(row);
    var fit = fittedOf(row);
    var recomputed = expectedOf(row, M.growth_weight, 1);
    var implied = Math.max(1, Math.round(row.tvl_usd * fit.multiple * (1 + (Math.min(M.growth_cap, Math.max(M.growth_floor, row.change_7d === null ? 0 : row.change_7d)) / 100) * M.growth_weight) * row.maturity_multiplier * row.breadth_multiplier));
    var recomputeNote = recomputed === row.implied_value_usd
      ? ' \u2014 the same number board.json carries.'
      : (refitActive()
        ? ' \u2014 the refitted value; board.json carries ' + fmtUsd(row.implied_value_usd) + '.'
        : ' \u2014 which differs from the board: the data would be stale.');
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Expected value' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Fitted multiple' }), el('b', { class: 'num', text: fmtNum(fit.multiple, 3) + 'x' })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Growth multiplier' }), el('b', { class: 'num', text: fmtNum(row.growth_multiplier, 4) })),
        el('div', null, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Maturity multiplier' }), el('b', { class: 'num', text: fmtNum(row.maturity_multiplier, 4) })),
        el('div', null, el('span', { text: 'Chains' }), el('b', { class: 'num', text: String((row.chains || []).length) })),
        el('div', null, el('span', { text: 'Breadth multiplier' }), el('b', { class: 'num', text: fmtNum(row.breadth_multiplier, 4) })),
        el('div', null, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(implied) })),
        el('div', null, el('span', { text: 'Launch odds' }), el('b', { class: 'num', text: Math.round(fit.odds * 100) + '%' })),
        el('div', { class: 'total' }, el('span', { text: 'Expected value' }), el('b', { class: 'num', text: fmtUsd(recomputed) }))
      ),
      el('p', { class: 'sub', text: 'Multiple: ' + row.multiple_source + '. Odds: ' + row.odds_source + '. Rank range ' + row.rank_range[0] + '\u2013' + row.rank_range[1] + ' (200 bootstrap resamples). Recomputes as ' + fmtUsd(recomputed) + recomputeNote })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm economics' }),
      el('p', { class: 'sub', html: 'Expected farm value <b>' + fmtUsd(row.farm_ev_usd) + '</b> · gas <b>$' + row.farm_gas_usd + '</b> · <b>' + row.farm_hours + ' hours</b> · net <b>$' + Math.round(row.farm_net_per_hour) + '/h · ' + row.farm_verdict + '</b>. Implied x odds x 5% pool, split among ~10,000 farmers. Farm at $10/h+, Watch at $0+, else Skip.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      })),
      el('div', { class: 'chips' },
        el('span', { html: 'Capital <b>$' + row.farm_capital_usd + '</b>' }),
        el('span', { html: 'Hold at least <b>' + row.farm_weeks + ' weeks</b>' }),
        el('span', { html: 'Weekly action: <b>10 min</b>' })
      )
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(integrityStrip());
    shell.appendChild(lede());
    shell.appendChild(sandbox());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') {
      var cmp = comparePanel();
      if (cmp) shell.appendChild(cmp);
      shell.appendChild(universePanel());
      var giants = giantsPanel();
      if (giants) shell.appendChild(giants);
      shell.appendChild(modelPanel());
    }
    shell.appendChild(el('footer', { class: 'foot' },
      el('p', null,
        el('b', { text: 'A note on what this is. ' }),
        el('span', { text: 'DefiLlama records no token for these protocols; that is a record, not proof one does not exist. The board ranks what a launch would be worth if the record stayed as it is. It does not predict whether or when a token is issued. Data: ' + DATA.source + '.' })
      )
    ));
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
