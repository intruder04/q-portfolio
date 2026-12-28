'use strict';
// The sell check: which shares can be sold at the long-term rate, what the tax would be, and
// the losses you could use. Runs on the site and, inlined, in a saved report.
(() => {
const S = window.Shared;
// text in the chosen language (i18n.js); `tr`, because `t` is a ticker everywhere below
const tr = S.t, plural = S.plural;
const stocksN = (n) => `${n} ${plural(n, 'stock', 'stocks', 'акция', 'акции', 'акций')}`;
const purchasesN = (n) => `${n} ${plural(n, 'purchase', 'purchases', 'покупка', 'покупки', 'покупок')}`;
// Say what went wrong instead of leaving the page half-drawn.
function showProblem(err) {
  const box = document.getElementById('problem');
  box.innerHTML = `<b class="neg">${tr('This page couldn\'t be drawn:')}</b> ${S.esc(String(err?.message || err))}. ` + tr('Try <b>Refresh prices</b>, or upload your file again.');
  box.hidden = false;
}
addEventListener('error', (e) => showProblem(e.error || e.message));
const D = JSON.parse(document.getElementById('data').textContent);
const { money, signed, compact, signedCompact, pct, num, fmtDate, esc, cls, clsUsd, niceStep, addDays } = S;
const el = S.svgEl;
const $ = (id) => document.getElementById(id);
const CLOSE = 0.90, NEAR = 0.80;               // verdict cutoffs (share of all-time high)
const asof = D.asof.slice(0, 10);
const ms = (iso) => Date.parse(iso + 'T00:00:00Z');
const yearAgo = ms(addDays(asof, -365));

// ---- notes about the data ----
const M = D.meta || {};
// The export's notes are kept in English ("AAPL Aug 2020", "AAPL: sold 2 more shares than
// bought on 2024-01-05"); they're shown in the page's language.
const MONTHS = 'JanFebMarAprMayJunJulAugSepOctNovDec';
const splitName = (s) => {
  const m = /^(.+) ([A-Z][a-z]{2}) (\d{4})$/.exec(s), i = m ? MONTHS.indexOf(m[2]) : -1;
  return i >= 0 && i % 3 === 0 ? `${m[1]} ${S.axisDate(new Date(Date.UTC(+m[3], i / 3, 1)), 'numeric')}` : s;
};
const warnName = (w) => {
  // results saved before December 2026 hold these as text
  const m = typeof w === 'string' && /^(.+): sold ([\d.]+) more shares than bought on (\d{4}-\d{2}-\d{2})$/.exec(w);
  const { kind, t: ticker, d, sh } = m ? { kind: 'oversold', t: m[1], sh: +m[2], d: m[3] } : w;
  const what = { ticker, n: num(sh, 4), date: fmtDate(d) };
  if (kind === 'estimated') return tr('{ticker}: {n} shares moved in on {date} without their cost or purchase date, so that date and that week\'s price are used', what);
  if (kind === 'nocost') return tr('{ticker}: {n} shares moved in on {date} without their cost, so all of their value counts as gain', what);
  return tr('{ticker}: sold {n} more shares than bought on {date}', what);
};
$('n-source').textContent =
  tr('Purchases come from your Quicken export. Every buy and sell was replayed') +
  (M.splits?.length ? tr(', including {splits} ({list})', {
    splits: M.splits.length === 1 ? tr('a split') : `${M.splits.length} ${plural(M.splits.length, 'split', 'splits', 'сплит', 'сплита', 'сплитов')}`,
    list: M.splits.map(splitName).join(', '),
  }) : '') + '. ' +
  (M.mismatches?.length ? tr('These stocks don\'t match the share count in the export: {list}.', { list: M.mismatches.join(', ') }) : tr('The result matches the share count in the export for every stock.'));
const unpriced = Object.keys(D.stocks).filter((t) => D.stocks[t].noPrice);
if (unpriced.length) {
  $('n-source').textContent += ' ' + tr(unpriced.length === 1 ? 'No price could be found for {list}, so it\'s valued at what you last paid.' : 'No price could be found for {list}, so they\'re valued at what you last paid.', { list: unpriced.join(', ') });
}
if (M.warnings?.length) {
  $('n-warn').hidden = false;
  $('n-warn').innerHTML = `<b>${tr('Check these against your broker:')}</b> ${M.warnings.map((w) => esc(warnName(w))).join('; ')}.` +
    (M.warnings.some((w) => (w.kind || 'oversold') === 'oversold') ? ' ' + tr('Shares may have come from a transfer the export doesn\'t show.') : '');
}
$('n-method').textContent = tr('The export doesn\'t say which purchase each past sale came from, so oldest-first is assumed (the IRS default).');
const wash = D.washSales || [];
const washTotal = wash.reduce((s, w) => s + w.disallowed, 0);
$('n-wash').innerHTML = wash.length
  ? tr('<b>Wash sales:</b> {sales} at a loss had the same stock bought within 30 days, so {amount} of losses couldn\'t be claimed then. That amount was added to the cost of the replacement shares, and their holding period starts earlier. Those purchases are marked <b>Wash sale</b>.', {
    sales: `${wash.length} ${plural(wash.length, 'sale', 'sales', 'продажа', 'продажи', 'продаж')}`, amount: money(washTotal),
  })
  : tr('<b>Wash sales:</b> none found. A sale at a loss with the same stock bought within 30 days before or after would have its loss moved into the new shares’ cost.');

// ---- your tax rates (kept in this browser) ----
const TAX_KEY = 'tlv-tax';
let tax = { ...S.DEFAULT_TAX };
try { tax = { ...tax, ...JSON.parse(localStorage.getItem(TAX_KEY) || '{}') }; } catch {}
let rates = S.taxRates(tax);
const taxIn = { ordinary: $('tx-ordinary'), longTerm: $('tx-long'), state: $('tx-state'), niit: $('tx-niit') };
taxIn.ordinary.value = tax.ordinary.toFixed(2);
taxIn.longTerm.value = tax.longTerm.toFixed(2);
taxIn.state.value = String(Math.round(tax.state * 1000) / 10);
taxIn.niit.checked = !!tax.niit;
function readTax() {
  const state = Number(taxIn.state.value);
  tax = {
    ordinary: Number(taxIn.ordinary.value), longTerm: Number(taxIn.longTerm.value),
    state: state >= 0 && state <= 20 ? state / 100 : 0, niit: taxIn.niit.checked,
  };
  rates = S.taxRates(tax);
  try { localStorage.setItem(TAX_KEY, JSON.stringify(tax)); } catch {}
  drawTaxParts();
}
Object.values(taxIn).forEach((i) => i.addEventListener('input', readTax));
const taxOf = (lg, sg) => S.estimateTax(lg, sg, rates);

// ---- per-lot and per-stock figures, as of the price snapshot ----
const stocks = Object.entries(D.stocks).map(([t, s]) => {
  const lots = s.lots.map((l) => {
    const basis = l.sh * l.c, val = l.sh * s.price;
    return { ...l, t, basis, val, gain: val - basis, gp: (s.price - l.c) / l.c, L: asof >= l.lt };
  });
  const lt = lots.filter((l) => l.L), st = lots.filter((l) => !l.L);
  const sum = (a, k) => a.reduce((x, l) => x + l[k], 0);
  const r = {
    t, name: s.name, price: s.price, ath: s.ath, athDate: s.athDate, series: s.series, lots, noPrice: !!s.noPrice,
    shares: sum(lots, 'sh'), ltSh: sum(lt, 'sh'), ltVal: sum(lt, 'val'), ltGain: sum(lt, 'gain'),
    stVal: sum(st, 'val'), stGain: sum(st, 'gain'), toAth: s.price / s.ath,
    next: st.length ? st.map((l) => l.lt).sort()[0] : null,
  };
  r.verdict = r.noPrice ? 'none' : r.ltSh < 1e-6 ? 'wait' : r.ltGain <= 0 ? 'loss' : r.toAth >= CLOSE ? 'go' : r.toAth >= NEAR ? 'near' : 'low';
  return r;
});
const order = { go: 0, near: 1, low: 2, loss: 3, wait: 4, none: 5 };
stocks.sort((a, b) => order[a.verdict] - order[b.verdict] || b.toAth - a.toAth);
const label = { go: tr('Sell candidate'), near: tr('Near high'), low: tr('Below high'), loss: tr('At a loss'), wait: tr('Not yet'), none: tr('No price') };
const best = stocks.filter((s) => s.verdict === 'go' || s.verdict === 'near');
const soonLots = stocks.flatMap((s) => s.lots.filter((l) => !l.L && l.lt <= addDays(asof, 90)).map((l) => ({ ...l, t: s.t })));
const in30 = soonLots.filter((l) => l.lt <= addDays(asof, 30));
const tot = (k) => stocks.reduce((x, s) => x + s[k], 0);
const big = (v) => (Math.abs(v) < 10000 ? money(v) : compact(v)); // tiles: exact under $10K
// every buy and sale, for the chart (a saved report carries them as D.trades), in today's
// shares: a split since then would otherwise put a sale far off its place on the price line
const trades = (D.trades || D.activity || []).filter((a) => (a.type === 'BUY' || a.type === 'SELL') && a.amount > 0)
  .map((a) => { const f = S.splitFactor(D.splitEvents, a.t, a.d, a.type === 'BUY'); return { ...a, sh: a.sh * f, price: a.price / f }; })
  .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
const savedByWaiting = (gain) => Math.max(0, gain) * (rates.short - rates.long);

$('asof').textContent = tr('Prices as of {date}, {time} New York time', { date: fmtDate(asof), time: D.asof.slice(11) }) +
  ` · ${stocksN(stocks.length)} · ${purchasesN(stocks.reduce((n, s) => n + s.lots.length, 0))}`;

// ---- best to sell now ----
function drawBest() {
  $('best-note').textContent = best.length
    ? tr('Long-term shares at a gain, trading within 20% of their all-time high, closest first. Sell up to the amount shown and all of the profit is long-term.')
    : tr('None of your long-term shares at a gain are near their all-time high right now.');
  $('best').innerHTML = best.map((s, i) => `
    <button class="best-card" type="button" data-t="${esc(s.t)}">
      <span class="top"><span class="rank">${i + 1}</span><span class="tkr">${S.logo(s.t, 24)}${esc(s.t)}</span><span class="nm">${esc(s.name)}</span><span class="pill p-${s.verdict}">${label[s.verdict]}</span></span>
      <dl>
        <div><dt>${tr('Price vs all-time high')}</dt><dd>${pct(s.toAth)}</dd></div>
        <div><dt>${tr('Sell up to (long-term)')}</dt><dd>${money(Math.floor(s.ltVal))}</dd></div>
        <div><dt>${tr('Long-term profit')}</dt><dd class="${clsUsd(s.ltGain)}">${signed(s.ltGain)}</dd></div>
        <div><dt>${tr('Estimated tax')}</dt><dd>${money(taxOf(s.ltGain, 0))}</dd></div>
      </dl>
    </button>`).join('');
}
$('best').addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) select(b.dataset.t, true); });

// ---- totals ----
function drawTiles() {
  const ltv = tot('ltVal'), stv = tot('stVal'), ltg = tot('ltGain'), stg = tot('stGain');
  $('t-ltv').textContent = big(ltv);
  $('t-ltv-s').textContent = tr('{pct} of your stocks', { pct: pct(ltv / (ltv + stv || 1)) });
  $('t-ltg').textContent = Math.abs(ltg) < 10000 ? signed(ltg) : signedCompact(ltg);
  $('t-ltg').className = 'v ' + clsUsd(ltg);
  $('t-ltg-s').textContent = tr('At your long-term rate of {pct}', { pct: pct(rates.long) });
  $('t-tax').textContent = big(taxOf(ltg, 0));
  $('t-tax-s').textContent = tr('If you sold every long-term share today');
  $('t-stv').textContent = big(stv);
  $('t-stv-s').textContent = tr('Profit {gain}, taxed at {pct} if sold now', { gain: signed(stg), pct: pct(rates.short) });
  const v30 = in30.reduce((x, l) => x + l.val, 0), save30 = in30.reduce((x, l) => x + savedByWaiting(l.gain), 0);
  $('t-soon').textContent = big(v30);
  $('t-soon-s').textContent = in30.length
    ? `${[...new Set(in30.map((l) => l.t))].join(', ')} · ` + tr('waiting saves about {amount}', { amount: money(save30) })
    : tr('Nothing');
}

// ---- ranked table ----
let current = 'ALL';                         // all stocks until you pick one
const rankBody = document.querySelector('#rank-table tbody');
function drawRank() {
  rankBody.innerHTML = stocks.map((s) => `
    <tr class="pick${s.t === current ? ' sel' : ''}" tabindex="0" data-t="${esc(s.t)}">
      <td class="l"><span class="stock">${S.logo(s.t, 26)}<span><span class="tkr">${esc(s.t)}</span><span class="nm" title="${esc(s.name)}">${esc(s.name)}</span></span></span></td>
      <td class="l"><span class="pill p-${s.verdict}">${label[s.verdict]}</span></td>
      <td class="l">${s.noPrice ? `<span class="note">${tr('No price found')}</span>` : `<span class="gauge" tabindex="0" data-t="${esc(s.t)}" aria-label="${esc(tr('{ticker} is at {pct} of its all-time high: {price} now, {ath} at its high.', { ticker: s.t, pct: pct(s.toAth), price: money(s.price, 2), ath: money(s.ath, 2) }))}"><span class="meter ${s.verdict === 'go' || s.verdict === 'near' ? 'hot' : ''}"><i style="width:${Math.max(1, s.toAth * 100)}%"></i><b style="left:${NEAR * 100}%"></b><b style="left:${CLOSE * 100}%"></b></span>${pct(s.toAth)}</span>`}</td>
      <td class="l mid-only"><span class="split"><i style="width:${(s.ltSh / s.shares) * 100}%"></i><u></u></span>${tr('{a} of {b}', { a: num(s.ltSh, 1), b: num(s.shares, 1) })}</td>
      <td>${s.ltSh ? money(Math.floor(s.ltVal)) : '—'}</td>
      <td class="${clsUsd(s.ltGain)}">${s.ltSh ? signed(s.ltGain) : '—'}</td>
      <td>${s.ltSh && s.ltGain > 0.5 ? money(taxOf(s.ltGain, 0)) : '—'}</td>
      <td class="mid-only ${clsUsd(s.stGain)}">${s.shares - s.ltSh > 1e-6 ? signed(s.stGain) : '—'}</td>
      <td class="mid-only">${s.next ? fmtDate(s.next) : tr('All long-term')}</td>
    </tr>`).join('');
}
rankBody.addEventListener('click', (e) => { if (e.target.closest('.gauge')) return; const tr = e.target.closest('tr[data-t]'); if (tr) select(tr.dataset.t, true); });
rankBody.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const tr = e.target.closest('tr[data-t]');
  if (tr && e.target === tr) { e.preventDefault(); select(tr.dataset.t, true); }
});

// ---- one tooltip for gauges and the chart ----
const { show: showTip, hide: hideTip } = S.tooltip($('tip'));
function gaugeTip(g) {
  const s = stocks.find((x) => x.t === g.dataset.t);
  if (!s) return;
  const r = g.getBoundingClientRect();
  showTip(`<div class="h">${esc(s.t)} · ${tr('{pct} of its all-time high', { pct: pct(s.toAth) })}</div>
    <div class="r"><span>${tr('Price now')}</span><b>${money(s.price, 2)}</b></div>
    <div class="r"><span>${tr('All-time high ({date})', { date: esc(s.athDate) })}</span><b>${money(s.ath, 2)}</b></div>`, r.left, r.bottom + 70);
}
document.addEventListener('pointerover', (e) => { const g = e.target.closest?.('.gauge'); if (g) gaugeTip(g); });
document.addEventListener('pointerout', (e) => { if (e.target.closest?.('.gauge') && !e.relatedTarget?.closest?.('.gauge')) hideTip(); });
document.addEventListener('focusin', (e) => { const g = e.target.closest?.('.gauge'); if (g) gaugeTip(g); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideTip(); });

// ---- stock picker ----
const chips = $('chips');
chips.innerHTML = `<button type="button" data-t="ALL" aria-pressed="false">${tr('All stocks')}</button>` +
  stocks.map((s) => `<button type="button" class="${s.ltSh ? '' : 'dim'}" data-t="${esc(s.t)}" aria-pressed="false">${esc(s.t)}</button>`).join('');
chips.addEventListener('click', (e) => { const b = e.target.closest('button[data-t]'); if (b) select(b.dataset.t); });

// ---- purchases table ----
let sortK = 'd', sortDir = 1;                  // oldest purchase first
document.querySelectorAll('#lot-table th').forEach((th) => th.querySelector('button').addEventListener('click', () => {
  const k = th.dataset.k;
  sortDir = sortK === k ? -sortDir : 1;
  sortK = k; drawLots();
}));
const groupBox = $('group');
try { groupBox.checked = localStorage.getItem('tlv-group') === '1'; } catch {}
groupBox.addEventListener('change', () => { try { localStorage.setItem('tlv-group', groupBox.checked ? '1' : '0'); } catch {} drawLots(); });
function lotRow(l, all, inGroup = false) {
  const washNote = l.wash ? tr('Cost includes {amount} a share of loss that couldn\'t be claimed on a sale on {date}; its holding period starts earlier.', { amount: money(l.wash.add, 2), date: fmtDate(l.wash.from) }) : '';
  return `<tr${inGroup ? ' class="in"' : ''}>
    ${all ? `<td class="l tkr">${S.logo(l.t, 18)}${esc(l.t)}</td>` : ''}<td class="l">${fmtDate(l.d)}</td><td>${num(l.sh, 4)}</td>
    <td${l.wash ? ` title="${esc(washNote)}"` : ''}>${money(l.c, 2)}</td><td class="mid-only">${money(l.basis, 2)}</td><td>${money(l.val, 2)}</td>
    <td class="${clsUsd(l.gain)}">${signed(l.gain)}</td><td class="mid-only ${cls(l.gp)}">${pct(l.gp)}</td>
    <td>${fmtDate(l.lt)}</td>
    <td class="l"><span class="pill ${l.L ? 'p-go' : 'p-st'}">${l.L ? tr('Long-term') : tr('Short-term')}</span>${l.wash ? ` <span class="pill p-wash" title="${esc(washNote)}">${tr('Wash sale')}</span>` : ''}</td>
  </tr>`;
}
// Grouped, each stock is one subtotal line; click it to show its purchases. Which stocks
// are open is kept in this browser.
const OPEN_KEY = 'tlv-open-groups';
let openGroups = new Set();
try { openGroups = new Set(JSON.parse(localStorage.getItem(OPEN_KEY) || '[]')); } catch {}
const saveOpen = () => { try { localStorage.setItem(OPEN_KEY, JSON.stringify([...openGroups])); } catch {} };
function toggleGroup(t) {
  if (openGroups.has(t)) openGroups.delete(t); else openGroups.add(t);
  saveOpen(); drawLots();
  document.querySelector(`#lot-table .grp-tog[data-t="${CSS.escape(t)}"]`)?.focus();
}
document.querySelector('#lot-table tbody').addEventListener('click', (e) => {
  const tr = e.target.closest('tr.grp');
  if (tr) toggleGroup(tr.dataset.t);
});
$('group-all').addEventListener('click', () => {
  const allOpen = stocks.every((s) => openGroups.has(s.t));
  openGroups = allOpen ? new Set() : new Set(stocks.map((s) => s.t));
  saveOpen(); drawLots();
});
// a stock's subtotal line when grouped
function groupRow(s) {
  const basis = s.lots.reduce((x, l) => x + l.basis, 0), val = s.ltVal + s.stVal, gain = val - basis;
  const open = openGroups.has(s.t);
  return `<tr class="grp" data-t="${esc(s.t)}">
    <td class="l tkr"><button class="grp-tog" type="button" data-t="${esc(s.t)}" aria-expanded="${open}" aria-label="${esc(tr(open ? 'Hide {ticker} purchases' : 'Show {ticker} purchases', { ticker: s.t }))}">${S.logo(s.t, 18)}${esc(s.t)}</button></td><td class="l">${purchasesN(s.lots.length)}</td><td>${num(s.shares, 4)}</td>
    <td>${money(basis / s.shares, 2)}</td><td class="mid-only">${money(basis, 2)}</td><td>${money(val, 2)}</td>
    <td class="${clsUsd(gain)}">${signed(gain)}</td><td class="mid-only ${cls(gain)}">${pct(gain / basis)}</td>
    <td>${s.next ? fmtDate(s.next) : ''}</td><td class="l">${tr('{a} of {b} long-term', { a: num(s.ltSh, 2), b: num(s.shares, 2) })}</td>
  </tr>`;
}
function drawLots() {
  const all = current === 'ALL';
  $('th-t').hidden = !all; $('group-wrap').hidden = !all;
  $('group-all').hidden = !all || !groupBox.checked;
  $('group-all').textContent = stocks.every((s) => openGroups.has(s.t)) ? tr('Collapse all') : tr('Expand all');
  document.querySelectorAll('#lot-table th').forEach((th) => th.setAttribute('aria-sort', th.dataset.k === sortK ? (sortDir > 0 ? 'ascending' : 'descending') : 'none'));
  const cmp = (a, b) => ((a[sortK] > b[sortK] ? 1 : a[sortK] < b[sortK] ? -1 : 0) * sortDir) || (a.d < b.d ? -1 : a.d > b.d ? 1 : 0);
  const body = document.querySelector('#lot-table tbody');
  if (!all) body.innerHTML = [...stocks.find((x) => x.t === current).lots].sort(cmp).map((l) => lotRow(l, false)).join('');
  else if (groupBox.checked) body.innerHTML = stocks.map((s) => groupRow(s) + (openGroups.has(s.t) ? [...s.lots].sort(cmp).map((l) => lotRow(l, true, true)).join('') : '')).join('');
  else body.innerHTML = stocks.flatMap((s) => s.lots).sort(cmp).map((l) => lotRow(l, true)).join('');
}

// The stock you're looking at and the amount typed survive a reload (this tab only), so an
// automatic price update doesn't send you back to the start.
const SEL = 'tlv-sel';
const remember = (amt = null) => { try { sessionStorage.setItem(SEL, JSON.stringify({ t: current, amt })); } catch {} };
function select(t, scroll) {
  current = t;
  remember();
  const all = t === 'ALL';
  rankBody.querySelectorAll('tr').forEach((tr) => tr.classList.toggle('sel', tr.dataset.t === t));
  chips.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.t === t)));
  $('legend-all').hidden = !all; $('legend-one').hidden = all; $('calc').hidden = all || S.hidden;          // its amount box would show dollars
  if (all) {
    const lots = stocks.flatMap((s) => s.lots), sum = (k) => lots.reduce((x, l) => x + l[k], 0);
    const ltv = tot('ltVal'), stv = tot('stVal');
    $('d-title').textContent = tr('All your purchases');
    $('d-facts').innerHTML = [
      [tr('Value now'), money(ltv + stv)], [tr('Cost basis'), money(sum('basis'))], [tr('Gain'), `<b class="${clsUsd(sum('gain'))}">${signed(sum('gain'))}</b>`],
      [tr('Long-term'), `${money(ltv)} · ${signed(tot('ltGain'))}`], [tr('Short-term'), `${money(stv)} · ${signed(tot('stGain'))}`],
      [tr('Buys and sales'), `${trades.filter((a) => a.type === 'BUY').length} · ${trades.filter((a) => a.type === 'SELL').length}`],
    ].map(([k, v]) => `<div><span>${k}</span> ${v}</div>`).join('');
    $('d-hint').textContent = tr('All {purchases} you still own, oldest first. Long-term rows can be sold at the lower rate.', { purchases: purchasesN(lots.length) });
  } else {
    const s = stocks.find((x) => x.t === t);
    $('d-title').textContent = tr('Every {ticker} buy', { ticker: s.t });
    const avg = s.lots.reduce((x, l) => x + l.basis, 0) / s.shares;
    $('d-facts').innerHTML = [
      [tr('Price'), money(s.price, 2)], [tr('All-time high'), `${money(s.ath, 2)} (${esc(s.athDate)})`], [tr('Price vs high'), pct(s.toAth)],
      [tr('Avg cost / share'), money(avg, 2)], [tr('Long-term'), `${num(s.ltSh, 2)} ${tr('sh')} · ${money(s.ltVal)} · ${signed(s.ltGain)}`],
      [tr('Short-term'), `${num(s.shares - s.ltSh, 2)} ${tr('sh')} · ${money(s.stVal)} · ${signed(s.stGain)}`],
    ].map(([k, v]) => `<div><span>${k}</span> ${v}</div>`).join('');
    $('d-hint').textContent = s.ltSh
      ? tr('Every purchase of {ticker}, with what you paid. Long-term rows can be sold at the lower rate.', { ticker: s.t })
      : tr('{ticker} has no long-term shares yet. The first ones qualify on {date}.', { ticker: s.t, date: fmtDate(s.next) });
    setCalc(s, Math.floor(s.ltVal));
  }
  drawLots(); drawChart();
  if (scroll) $('detail').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
}

// ---- sell calculator: the two orders a broker may use (see shared.js) ----
function simulate(s, dollars, method) {
  let need = Math.min(dollars / s.price, s.shares);
  const r = { sh: 0, ltSh: 0, stSh: 0, ltGain: 0, stGain: 0 };
  const takes = new Map();
  for (const l of S.sellOrder(s.lots, method, s.price, asof)) {
    if (need <= 1e-9) break;
    const take = Math.min(l.sh, need), gain = take * (s.price - l.c);
    need -= take; r.sh += take; takes.set(l, take);
    if (l.L) { r.ltSh += take; r.ltGain += gain; } else { r.stSh += take; r.stGain += gain; }
  }
  // losses in this sale, and the part a recent purchase would block (see shared.js)
  r.loss = S.lossSale(s.lots, s.lots.map((l) => takes.get(l) || 0), s.price, asof);
  const lossAll = r.loss.stLoss + r.loss.ltLoss, blocked = lossAll > 0 ? r.loss.washLoss / lossAll : 0;
  r.tax = taxOf(r.ltGain + r.loss.ltLoss * blocked, r.stGain + r.loss.stLoss * blocked);
  return r;
}
const calcAmt = $('calc-amt');
const calcBox = $('calc');                      // folded away until you open it; remembered in this browser
try { calcBox.open = localStorage.getItem('tlv-calc-open') === '1'; } catch {}
calcBox.addEventListener('toggle', () => { try { localStorage.setItem('tlv-calc-open', calcBox.open ? '1' : '0'); } catch {} });
function setCalc(s, dollars) {
  const safe = Math.floor(s.ltVal), all = Math.floor(s.ltVal + s.stVal);
  const safeBtn = $('calc-safe'), allBtn = $('calc-all');
  safeBtn.textContent = s.ltSh ? tr('All long-term: {amount}', { amount: money(safe) }) : tr('No long-term shares yet');
  safeBtn.disabled = !s.ltSh;
  safeBtn.onclick = () => { calcAmt.value = safe; drawCalc(); };
  allBtn.textContent = tr('Everything: {amount}', { amount: money(all) });
  allBtn.onclick = () => { calcAmt.value = all; drawCalc(); };
  calcAmt.max = all;
  calcAmt.value = dollars;
  drawCalc();
}
function drawCalc() {
  if (current === 'ALL') return;
  const s = stocks.find((x) => x.t === current);
  const dollars = Math.min(Math.floor(s.ltVal + s.stVal), Math.max(0, Number(calcAmt.value) || 0));   // no more than you have
  const a = simulate(s, dollars, 'FIFO'), b = simulate(s, dollars, 'TAXOPT');
  const row = (name, f) => `<tr><td class="l">${name}</td><td>${f(a)}</td><td>${f(b)}</td></tr>`;
  document.querySelector('#calc-table tbody').innerHTML = [
    row(tr('Shares sold'), (r) => num(r.sh, 3)),
    row(tr('From long-term shares'), (r) => num(r.ltSh, 3)),
    row(tr('From short-term shares'), (r) => num(r.stSh, 3)),
    row(tr('<b>Long-term profit</b> (lower rate)'), (r) => `<b class="${clsUsd(r.ltGain)}">${signed(r.ltGain)}</b>`),
    row(tr('<b>Short-term profit</b> (income rate)'), (r) => `<b class="${clsUsd(r.stGain)}">${signed(r.stGain)}</b>`),
    ...(a.loss.washLoss >= 0.5 || b.loss.washLoss >= 0.5 ? [row(tr('Loss blocked as a wash sale'), (r) => (r.loss.washLoss >= 0.5 ? money(r.loss.washLoss) : '—'))] : []),
    row(tr('<b>Estimated tax</b> at your rates'), (r) => `<b>${money(r.tax)}</b>`),
  ].join('');
  // wash sale check, for whichever order loses more to it
  const w = $('calc-wash');
  const worst = a.loss.washLoss >= b.loss.washLoss ? a.loss : b.loss;
  const anyLoss = Math.max(a.loss.stLoss + a.loss.ltLoss, b.loss.stLoss + b.loss.ltLoss);
  if (dollars && worst.washLoss >= 0.5) {
    w.hidden = false; w.className = 'verdict warn';
    w.textContent = tr('Wash sale: this sale includes shares sold at a loss, and you bought {ticker} on {bought}, within 30 days. About {amount} of the loss couldn\'t be claimed now; it would be added to the newer shares\' cost instead. To claim all of it, sell on or after {clear}.',
      { ticker: s.t, bought: fmtDate(worst.lastBuy), amount: money(worst.washLoss), clear: fmtDate(worst.clearOn) });
  } else if (dollars && anyLoss >= 0.5) {
    w.hidden = false; w.className = 'verdict';
    w.textContent = tr('This sale includes up to {amount} of losses. To keep them, don\'t buy {ticker} again before {date}: a purchase within 30 days after the sale blocks the loss.',
      { amount: money(anyLoss), ticker: s.t, date: fmtDate(addDays(asof, 31)) });
  } else w.hidden = true;
  const v = $('calc-verdict');
  const worstSt = Math.max(Math.round(a.stGain), Math.round(b.stGain));
  if (!dollars) { v.className = 'verdict'; v.textContent = ''; return; }
  if (worstSt <= 0) {
    v.className = 'verdict ok';
    v.textContent = tr('Selling {amount} of {ticker} creates no short-term profit either way, so all of the profit is taxed at the long-term rate: about {tax} in tax.',
      { amount: money(dollars), ticker: s.t, tax: money(Math.max(a.tax, b.tax)) });
  } else {
    v.className = 'verdict warn';
    v.textContent = tr('Selling {amount} of {ticker} could create up to {profit} of short-term profit, taxed at your income rate (about {tax} in tax).',
      { amount: money(dollars), ticker: s.t, profit: money(worstSt), tax: money(Math.max(a.tax, b.tax)) }) + ' ' +
      (s.ltSh ? tr('Sell {amount} or less to keep it all long-term.', { amount: money(Math.floor(s.ltVal)) }) : tr('{ticker} has no long-term shares until {date}.', { ticker: s.t, date: fmtDate(s.next) }));
  }
}
calcAmt.addEventListener('input', () => { drawCalc(); remember(calcAmt.value); });

// ---- buy chart ----
const chartEl = $('chart');
const tri = (x, y, r) => `M${x - r},${y - r * 0.8}L${x + r},${y - r * 0.8}L${x},${y + r * 0.9}Z`; // a sale: downward triangle
function drawChart() {
  chartEl.querySelector('svg')?.remove();
  if (current === 'ALL') return drawTrades();
  const s = stocks.find((x) => x.t === current);
  if (!s.series?.length) return;
  const sells = trades.filter((a) => a.type === 'SELL' && a.t === s.t);
  const W = Math.max(320, chartEl.clientWidth), H = W < 560 ? 280 : 340;
  const m = { t: 16, r: 14, b: 26, l: 58 };
  const series = s.series.map(([d, c]) => [ms(d), c]);
  const x0 = Math.min(series[0][0], ms(s.lots[0].d), ...sells.map((a) => ms(a.d))), x1 = ms(asof);
  const vals = series.map((p) => p[1]).concat(s.lots.map((l) => l.c), sells.map((a) => a.price), [s.price]);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const athOn = s.ath <= hi * 1.6;               // keep a far-off old high from flattening the chart
  if (athOn) hi = Math.max(hi, s.ath);
  const pad = (hi - lo) * 0.08; lo = Math.max(0, lo - pad); hi += pad;
  const X = (t) => m.l + ((t - x0) / Math.max(1, x1 - x0)) * (W - m.l - m.r);
  const Y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * (H - m.t - m.b);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': tr('{ticker} purchase prices and weekly closes', { ticker: s.t }) });
  chartEl.appendChild(svg);

  const step = niceStep((hi - lo) / 5);
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    el('line', { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v), stroke: 'var(--grid)' }, svg);
    el('text', { x: m.l - 8, y: Y(v) + 4, 'text-anchor': 'end' }, svg).textContent = money(v, step < 1 ? 2 : 0);
  }
  const d = new Date(x0); d.setUTCDate(1); d.setUTCMonth(Math.floor(d.getUTCMonth() / 3) * 3 + 3);
  const every = W < 560 ? 6 : 3;
  for (; d.getTime() <= x1; d.setUTCMonth(d.getUTCMonth() + every)) {
    el('line', { x1: X(d.getTime()), x2: X(d.getTime()), y1: H - m.b, y2: H - m.b + 4, stroke: 'var(--line)' }, svg);
    el('text', { x: X(d.getTime()), y: H - 8, 'text-anchor': 'middle' }, svg).textContent = S.axisDate(d, '2-digit');
  }
  el('line', { x1: m.l, x2: W - m.r, y1: H - m.b, y2: H - m.b, stroke: 'var(--line)' }, svg);

  if (yearAgo > x0) {                           // labels sit at the bottom, clear of the all-time high line
    el('rect', { x: m.l, y: m.t, width: X(yearAgo) - m.l, height: H - m.t - m.b, fill: 'var(--lt-soft)', opacity: 0.45 }, svg);
    el('line', { x1: X(yearAgo), x2: X(yearAgo), y1: m.t, y2: H - m.b, stroke: 'var(--fg)', 'stroke-opacity': 0.45, 'stroke-width': 1.5 }, svg);
    el('text', { x: X(yearAgo) - 6, y: H - m.b - 8, 'text-anchor': 'end', style: 'fill:var(--lt);font-weight:600' }, svg).textContent = tr('← long-term');
    el('text', { x: X(yearAgo) + 6, y: H - m.b - 8, 'text-anchor': 'start' }, svg).textContent = tr('short-term →');
  }
  if (athOn) {
    el('line', { x1: m.l, x2: W - m.r, y1: Y(s.ath), y2: Y(s.ath), stroke: 'var(--ath)', 'stroke-width': 1.5, 'stroke-dasharray': '5 4' }, svg);
    el('text', { x: W - m.r, y: Y(s.ath) - 6, 'text-anchor': 'end', style: 'fill:var(--ath)' }, svg).textContent = tr('All-time high {price}', { price: money(s.ath, 2) });
  } else {
    el('text', { x: W - m.r, y: m.t + 12, 'text-anchor': 'end', style: 'fill:var(--ath)' }, svg).textContent = tr('All-time high {price} ({date}, off chart)', { price: money(s.ath, 2), date: s.athDate });
  }
  el('path', { d: series.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1)).join(''), fill: 'none', stroke: 'var(--price)', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', opacity: 0.8 }, svg);
  el('circle', { cx: X(x1), cy: Y(s.price), r: 4, fill: 'var(--price)', stroke: 'var(--panel)', 'stroke-width': 2 }, svg);

  // one dot per purchase day, area by shares
  const byDay = new Map();
  s.lots.forEach((l) => { const g = byDay.get(l.d) || { d: l.d, sh: 0, basis: 0, L: l.L, lt: l.lt, wash: false }; g.sh += l.sh; g.basis += l.basis; g.wash ||= !!l.wash; byDay.set(l.d, g); });
  const pts = [...byDay.values()].map((g) => ({ ...g, c: g.basis / g.sh, x: X(ms(g.d)) }));
  pts.forEach((p) => { p.y = Y(p.c); });
  const maxSh = Math.max(...pts.map((p) => p.sh));
  const sold = sells.map((a) => ({ ...a, sell: true, x: X(ms(a.d)), y: Y(a.price) }));
  const R = (sh) => 3 + 9 * Math.sqrt(sh / maxSh);
  const hl = el('circle', { r: 0, fill: 'none', stroke: 'var(--fg)', 'stroke-width': 2 }, svg);
  [...pts].sort((a, b) => b.sh - a.sh).forEach((p) => {
    el('circle', p.L
      ? { cx: p.x, cy: p.y, r: R(p.sh), fill: 'var(--lt)', 'fill-opacity': 0.85, stroke: 'var(--panel)', 'stroke-width': 1.5 }
      : { cx: p.x, cy: p.y, r: R(p.sh), fill: 'var(--panel)', stroke: 'var(--st)', 'stroke-width': 2 }, svg);
  });
  sold.forEach((p) => el('path', { d: tri(p.x, p.y, 6), fill: 'var(--warn)', stroke: 'var(--panel)', 'stroke-width': 1.5 }, svg));
  svg.appendChild(hl);

  svg.addEventListener('pointermove', (e) => {
    const rect = svg.getBoundingClientRect(), k = W / rect.width;
    const mx = (e.clientX - rect.left) * k, my = (e.clientY - rect.top) * k;
    let near = null, bd = 24 * 24;
    pts.concat(sold).forEach((p) => { const dd = (p.x - mx) ** 2 + (p.y - my) ** 2; if (dd < bd) { bd = dd; near = p; } });
    if (near?.sell) {
      showTip(tradeTip(near), e.clientX, e.clientY);
      hl.setAttribute('cx', near.x); hl.setAttribute('cy', near.y); hl.setAttribute('r', 10);
    } else if (near) {
      const g = near.sh * s.price - near.basis;
      showTip(`<div class="h">${tr('Bought {date}', { date: fmtDate(near.d) })}</div>
        <div class="r"><span>${tr('Shares')}</span><b>${num(near.sh, 4)}</b></div>
        <div class="r"><span>${tr('Cost / share')}</span><b>${money(near.c, 2)}</b></div>
        <div class="r"><span>${tr('Cost basis')}</span><b>${money(near.basis, 2)}</b></div>
        <div class="r"><span>${tr('Gain now')}</span><b class="${clsUsd(g)}">${signed(g)}</b></div>
        <div class="r"><span>${near.L ? tr('Long-term since') : tr('Long-term from')}</span><b>${fmtDate(near.lt)}</b></div>` +
        (near.wash ? `<div class="t">${tr('Wash sale: cost includes a loss that couldn’t be claimed earlier.')}</div>` : ''), e.clientX, e.clientY);
      hl.setAttribute('cx', near.x); hl.setAttribute('cy', near.y); hl.setAttribute('r', R(near.sh) + 3);
    } else if (mx >= m.l && mx <= W - m.r) {
      const t = x0 + ((mx - m.l) / (W - m.l - m.r)) * (x1 - x0);
      let q = series[0]; series.forEach((p) => { if (Math.abs(p[0] - t) < Math.abs(q[0] - t)) q = p; });
      showTip(`<div class="h">${tr('Week of {date}', { date: fmtDate(new Date(q[0]).toISOString().slice(0, 10)) })}</div><div class="r"><span>${tr('Closing price')}</span><b>${money(q[1], 2)}</b></div>`, e.clientX, e.clientY);
      hl.setAttribute('cx', X(q[0])); hl.setAttribute('cy', Y(q[1])); hl.setAttribute('r', 4);
    }
  });
  svg.addEventListener('pointerleave', () => { hideTip(); hl.setAttribute('r', 0); });
}

function tradeTip(a) {
  return `<div class="h">${esc(a.t)} · ${tr(a.type === 'SELL' ? 'Sold {date}' : 'Bought {date}', { date: fmtDate(a.d) })}</div>
    <div class="r"><span>${tr('Shares')}</span><b>${num(a.sh, 4)}</b></div>
    <div class="r"><span>${tr('Price')}</span><b>${money(a.price, 2)}</b></div>
    <div class="r"><span>${a.type === 'SELL' ? tr('Proceeds') : tr('Paid')}</span><b>${money(a.amount, 2)}</b></div>`;
}

// all stocks: every buy (above the line) and sale (below), by date and dollar amount
function drawTrades() {
  if (!trades.length) return;
  const W = Math.max(320, chartEl.clientWidth), H = W < 560 ? 340 : 440;
  const m = { t: 16, r: 14, b: 26, l: 64 };
  const x0 = ms(trades[0].d), x1 = ms(asof);
  // Log scale: each grid line is 10 times the one before, so a $50 buy and a $20K sale
  // both have room. Distance from the middle line grows with the amount, from FLOOR.
  const FLOOR = 10 ** Math.floor(Math.log10(Math.max(1, Math.min(...trades.map((a) => a.amount)))));
  const L = (v) => Math.log10(Math.max(v, FLOOR) / FLOOR);
  const maxOf = (type) => Math.max(0, ...trades.filter((a) => a.type === type).map((a) => a.amount));
  const hi = L(maxOf('BUY')) + 0.3 || 1, lo = maxOf('SELL') ? -(L(maxOf('SELL')) + 0.3) : 0; // room for the Bought / Sold labels
  const X = (t) => m.l + ((t - x0) / Math.max(1, x1 - x0)) * (W - m.l - m.r);
  const Y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * (H - m.t - m.b);   // v: signed log amount
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': tr('Every buy and sale by date and dollar amount') });
  chartEl.appendChild(svg);

  for (const side of [1, -1]) {
    for (let k = 1; k <= (side > 0 ? hi : -lo); k++) {
      el('line', { x1: m.l, x2: W - m.r, y1: Y(side * k), y2: Y(side * k), stroke: 'var(--grid)' }, svg);
      el('text', { x: m.l - 8, y: Y(side * k) + 4, 'text-anchor': 'end' }, svg).textContent = compact(FLOOR * 10 ** k);
    }
  }
  const d = new Date(x0); d.setUTCDate(1); d.setUTCMonth(Math.floor(d.getUTCMonth() / 3) * 3 + 3);
  const every = W < 560 ? 6 : 3;
  for (; d.getTime() <= x1; d.setUTCMonth(d.getUTCMonth() + every)) {
    el('line', { x1: X(d.getTime()), x2: X(d.getTime()), y1: H - m.b, y2: H - m.b + 4, stroke: 'var(--line)' }, svg);
    el('text', { x: X(d.getTime()), y: H - 8, 'text-anchor': 'middle' }, svg).textContent = S.axisDate(d, '2-digit');
  }
  el('line', { x1: m.l, x2: W - m.r, y1: H - m.b, y2: H - m.b, stroke: 'var(--line)' }, svg);
  if (yearAgo > x0) {
    el('rect', { x: m.l, y: m.t, width: X(yearAgo) - m.l, height: H - m.t - m.b, fill: 'var(--lt-soft)', opacity: 0.45 }, svg);
    el('line', { x1: X(yearAgo), x2: X(yearAgo), y1: m.t, y2: H - m.b, stroke: 'var(--fg)', 'stroke-opacity': 0.45, 'stroke-width': 1.5 }, svg);
  }
  el('line', { x1: m.l, x2: W - m.r, y1: Y(0), y2: Y(0), stroke: 'var(--muted)', 'stroke-width': 1.5 }, svg);
  el('text', { x: m.l + 6, y: m.t + 12, style: 'font-weight:600' }, svg).textContent = tr('↑ Bought');
  if (lo < 0) el('text', { x: m.l + 6, y: H - m.b - 8, style: 'font-weight:600' }, svg).textContent = tr('↓ Sold');

  const pts = trades.map((a) => ({ ...a, x: X(ms(a.d)), y: Y(a.type === 'SELL' ? -L(a.amount) : L(a.amount)) }));
  pts.forEach((p) => {
    if (p.type === 'SELL') el('path', { d: tri(p.x, p.y, 6), fill: 'var(--warn)', stroke: 'var(--panel)', 'stroke-width': 1.5 }, svg);
    else if (ms(p.d) < yearAgo) el('circle', { cx: p.x, cy: p.y, r: 4, fill: 'var(--lt)', 'fill-opacity': 0.85, stroke: 'var(--panel)', 'stroke-width': 1.5 }, svg);
    else el('circle', { cx: p.x, cy: p.y, r: 3.5, fill: 'var(--panel)', stroke: 'var(--st)', 'stroke-width': 1.5 }, svg);
  });
  const hl = el('circle', { r: 0, fill: 'none', stroke: 'var(--fg)', 'stroke-width': 2 }, svg);

  svg.addEventListener('pointermove', (e) => {
    const rect = svg.getBoundingClientRect(), k = W / rect.width;
    const mx = (e.clientX - rect.left) * k, my = (e.clientY - rect.top) * k;
    let near = null, bd = 24 * 24;
    pts.forEach((p) => { const dd = (p.x - mx) ** 2 + (p.y - my) ** 2; if (dd < bd) { bd = dd; near = p; } });
    if (!near) { hideTip(); hl.setAttribute('r', 0); return; }
    showTip(tradeTip(near), e.clientX, e.clientY);
    hl.setAttribute('cx', near.x); hl.setAttribute('cy', near.y); hl.setAttribute('r', 9);
  });
  svg.addEventListener('pointerleave', () => { hideTip(); hl.setAttribute('r', 0); });
}

// ---- turning long-term soon ----
function drawSoon() {
  const rows = new Map();
  soonLots.forEach((l) => {
    const key = l.lt + '|' + l.t;
    const g = rows.get(key) || { lt: l.lt, t: l.t, sh: 0, basis: 0, val: 0, gain: 0 };
    g.sh += l.sh; g.basis += l.basis; g.val += l.val; g.gain += l.gain;
    rows.set(key, g);
  });
  document.querySelector('#soon-table tbody').innerHTML = [...rows.values()]
    .sort((a, b) => (a.lt < b.lt ? -1 : a.lt > b.lt ? 1 : a.t < b.t ? -1 : 1))
    .map((g) => `<tr><td class="l">${fmtDate(g.lt)}</td><td class="l tkr">${S.logo(g.t, 18)}${esc(g.t)}</td><td>${num(g.sh, 3)}</td><td class="mid-only">${money(g.basis)}</td><td>${money(g.val)}</td>
      <td class="${clsUsd(g.gain)}">${signed(g.gain)}</td><td>${g.gain > 0.5 ? money(savedByWaiting(g.gain)) : '—'}</td></tr>`).join('')
    || `<tr><td class="l" colspan="7">${tr('Nothing turns long-term in the next 90 days.')}</td></tr>`;
}

// ---- losses you could use ----
// every stock's shares below cost, as if all were sold today (see shared.js)
const lossRows = stocks.map((s) => ({ s, h: S.harvest(s.lots, s.price, asof) }))
  .filter((r) => r.h.stLoss + r.h.ltLoss >= 0.5)
  .sort((a, b) => (b.h.stLoss + b.h.ltLoss) - (a.h.stLoss + a.h.ltLoss));
function drawLosses() {
  const safeBy = fmtDate(addDays(asof, 31));
  document.querySelector('#loss-table tbody').innerHTML = lossRows.map(({ s, h }) => `
    <tr class="pick" tabindex="0" data-t="${esc(s.t)}">
      <td class="l"><span class="stock">${S.logo(s.t, 26)}<span><span class="tkr">${esc(s.t)}</span><span class="nm" title="${esc(s.name)}">${esc(s.name)}</span></span></span></td>
      <td>${num(h.sh, 3)}</td>
      <td class="${h.stLoss >= 0.5 ? 'neg' : ''}">${h.stLoss >= 0.5 ? signed(-h.stLoss) : '—'}</td>
      <td class="${h.ltLoss >= 0.5 ? 'neg' : ''}">${h.ltLoss >= 0.5 ? signed(-h.ltLoss) : '—'}</td>
      <td>${money(h.stLoss * rates.short + h.ltLoss * rates.long)}</td>
      <td class="l" style="white-space:normal">${h.washLoss >= 0.5
        ? `<span class="pill p-wash">${tr('Wait until {date}', { date: fmtDate(h.clearOn) })}</span> ${tr('You bought more on {date}; selling now would block about {amount} of the loss.', { date: fmtDate(h.lastBuy), amount: money(h.washLoss) })}`
        : `<span class="pill p-go">${tr('Clear to sell')}</span> ${tr('Don\'t buy it again before {date}.', { date: safeBy })}`}</td>
    </tr>`).join('');
  document.getElementById('loss-table').hidden = !lossRows.length;
  $('loss-none').hidden = !!lossRows.length;
}
const pickRow = (e) => { const tr = e.target.closest('tr[data-t]'); if (tr && (e.type === 'click' || (e.target === tr && (e.key === 'Enter' || e.key === ' ')))) { e.preventDefault(); select(tr.dataset.t, true); } };
document.querySelector('#loss-table tbody').addEventListener('click', pickRow);
document.querySelector('#loss-table tbody').addEventListener('keydown', pickRow);

// ---- your sales by tax year ----
function drawYears() {
  const years = S.realizedByYear(D.realized);
  const tiles = $('year-tiles'), body = document.querySelector('#year-table tbody');
  if (!years || !years.length) {
    tiles.innerHTML = '';
    $('years-note').textContent = years ? tr('You haven\'t sold anything yet, so there are no gains to report.') : tr('This result was saved before sales were split by tax year. Upload your file again to see them.');
    body.innerHTML = '';
    document.getElementById('year-table').hidden = true;
    return;
  }
  const thisYear = asof.slice(0, 4);
  const cur = years.find((y) => y.year === thisYear) || { st: 0, lt: 0, sales: 0 };
  $('years-note').textContent = tr('Gains and losses from the sales in your export. The estimated tax uses your rates at the top; dividends and other accounts aren\'t included.');
  // losses you could still take today, leaving out what a wash sale would block
  let availSt = 0, availLt = 0;
  for (const { h } of lossRows) {
    const keep = 1 - h.washLoss / (h.stLoss + h.ltLoss);
    availSt += h.stLoss * keep; availLt += h.ltLoss * keep;
  }
  const taxNow = taxOf(cur.lt, cur.st), taxAfter = taxOf(cur.lt - availLt, cur.st - availSt);
  const net = cur.st + cur.lt;
  const tile = (k, v, c, sub) => `<div class="tile"><div class="k">${k}</div><div class="v ${c}">${v}</div><div class="s">${sub}</div></div>`;
  tiles.innerHTML =
    tile(tr('{year} short-term gain so far', { year: thisYear }), signed(cur.st), clsUsd(cur.st), tr('Taxed at {pct}', { pct: pct(rates.short) })) +
    tile(tr('{year} long-term gain so far', { year: thisYear }), signed(cur.lt), clsUsd(cur.lt), tr('Taxed at {pct}', { pct: pct(rates.long) })) +
    tile(tr('Estimated tax on {year} sales', { year: thisYear }), money(taxNow), '', net < -0.5 ? tr('A net loss: up to $3,000 offsets other income, the rest carries forward')
      : tr('{sales} this year', { sales: `${cur.sales} ${plural(cur.sales, 'sale', 'sales', 'продажа', 'продажи', 'продаж')}` })) +
    tile(tr('Losses you could still use'), money(availSt + availLt), '', availSt + availLt < 0.5 ? tr('Nothing is below cost')
      : taxNow - taxAfter >= 0.5 ? tr('Selling them would cut this year\'s tax by about {amount}', { amount: money(taxNow - taxAfter) }) : tr('No gains to offset yet this year'));
  document.getElementById('year-table').hidden = false;
  body.innerHTML = years.map((y) => `<tr>
      <td class="l tkr">${y.year}</td><td>${y.sales}</td><td class="mid-only">${money(y.proceeds)}</td>
      <td class="${clsUsd(y.st)}">${signed(y.st)}</td><td class="${clsUsd(y.lt)}">${signed(y.lt)}</td>
      <td class="mid-only">${y.wash >= 0.5 ? money(y.wash) : '—'}</td><td>${money(taxOf(y.lt, y.st))}</td>
    </tr>`).join('');
}

// everything that depends on your tax rates
function drawTaxParts() { drawBest(); drawTiles(); drawRank(); drawCalc(); drawSoon(); drawLosses(); drawYears(); }

drawBest(); drawTiles(); drawRank(); drawSoon(); drawLosses(); drawYears();
// come back to the stock and amount you had before a reload
let was = null;
try { was = JSON.parse(sessionStorage.getItem(SEL) || 'null'); } catch {}
if (was && stocks.some((s) => s.t === was.t)) current = was.t;
select(current);
if (was?.amt != null && current === was.t && current !== 'ALL') { calcAmt.value = was.amt; drawCalc(); remember(was.amt); }
let rz;
new ResizeObserver(() => { clearTimeout(rz); rz = setTimeout(drawChart, 80); }).observe(chartEl);
})();
