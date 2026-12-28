'use strict';
// "What you own" on the performance page: a treemap of your stocks by sector, colored by
// sector or gain, where a click changes a stock's sector. perf.js draws it.
window.Treemap = ({ getData, tip, setSeg, wireSeg }) => {
  const P = window.PerfCalc, { t: tr, pref, money, signed, pct, signedPct, num, esc } = window.Shared;
  const cls = window.Shared.clsUsd;
  const $ = (id) => document.getElementById(id);

  // Sector colors: the chart guide's validated 8-color palette, one fixed color per sector
  // (color follows the sector, never its size). Funds and the rarer sectors are neutral;
  // every group is labeled, so nothing depends on color alone.
  const SECTOR_SLOT = {
    Technology: 0, 'Communication Services': 1, 'Consumer Cyclical': 2, Industrials: 3,
    Healthcare: 4, 'Financial Services': 5, 'Consumer Defensive': 6, Energy: 7,
  };
  const PALETTE = {
    light: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'],
    dark: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'],
  };
  const NEUTRAL = { light: { funds: '#7d8590', other: '#b3b8bf' }, dark: { funds: '#5f6775', other: '#474e59' } };
  const scheme = () => {
    const t = (window.TLV_THEMES || []).find((x) => x.id === document.documentElement.getAttribute('data-theme'));
    return t ? t.scheme : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  };
  const sectorColor = (name) => {
    const s = scheme();
    if (name in SECTOR_SLOT) return PALETTE[s][SECTOR_SLOT[name]];
    return name === 'Funds (ETFs)' ? NEUTRAL[s].funds : NEUTRAL[s].other;
  };
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const lum = (hex) => {
    const [r, g, b] = rgb(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  // black or white text, whichever reads better on the tile
  const inkFor = (hex) => ((1.05) / (lum(hex) + 0.05) > (lum(hex) + 0.05) / 0.05 ? '#ffffff' : '#111111');
  const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const mixHex = (a, b, t) => '#' + rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * t).toString(16).padStart(2, '0')).join('');
  // gain view: neutral at cost, toward red below and green above, full color at ±50%
  const gainColor = (pct) => {
    const base = token('--neutral-bg');
    if (pct == null) return base;
    return mixHex(base, pct >= 0 ? token('--good') : token('--bad'), Math.min(1, Math.abs(pct) / 0.5));
  };

  let tmColor = pref.get('tlv-tm') === 'gain' ? 'gain' : 'sector';
  setSeg('tm-color', tmColor);
  wireSeg('tm-color', (v) => { tmColor = v; pref.set('tlv-tm', v); setSeg('tm-color', v); draw(); });

  const TM_NOTE = tr('Each tile is a stock, sized by its share of your portfolio and grouped by sector. Hover a tile for details; click one to change its sector. Holdings under 1.5% are drawn at 1.5% so they stay visible, with their real share on the label.');
  const sectorName = (name) => tr(name);          // sectors are kept in English, shown translated
  const MIN_SHARE = 0.015;

  // Sectors you've chosen yourself, kept in this browser: { TICKER: 'Sector' }.
  const SECTORS = ['Technology', 'Communication Services', 'Consumer Cyclical', 'Consumer Defensive', 'Healthcare',
    'Financial Services', 'Industrials', 'Energy', 'Utilities', 'Real Estate', 'Basic Materials', 'Funds (ETFs)'];
  const loadOverrides = () => { try { return JSON.parse(pref.get('tlv-sectors') || '{}') || {}; } catch { return {}; } };
  let overrides = loadOverrides();

  const pop = document.createElement('div');
  pop.className = 'tm-pop';
  pop.hidden = true;
  pop.setAttribute('role', 'dialog');
  document.body.append(pop);
  let popFor = null;
  function closePop(focusTile = true) {
    if (pop.hidden) return;
    pop.hidden = true;
    if (focusTile) document.querySelector(`.tm-tile[data-t="${CSS.escape(popFor)}"]`)?.focus();
    popFor = null;
  }
  function openPop(t, tile) {
    tip.hide();
    popFor = t.t;
    pop.setAttribute('aria-label', tr('Sector for {ticker}', { ticker: t.t }));
    const label = document.createElement('label');
    label.htmlFor = 'tm-pop-sel';
    label.innerHTML = tr('Sector for {ticker}', { ticker: `<b>${esc(t.t)}</b>` });
    const sel = document.createElement('select');
    sel.id = 'tm-pop-sel';
    sel.append(new Option(tr('As Yahoo lists it: {sector}', { sector: sectorName(t.yahooSector) }), ''), ...SECTORS.map((s) => new Option(sectorName(s), s)));
    sel.value = overrides[t.t] || '';
    sel.addEventListener('change', () => {
      if (sel.value) overrides[t.t] = sel.value; else delete overrides[t.t];
      pref.set('tlv-sectors', JSON.stringify(overrides));
      closePop(false);
      draw();
      document.querySelector(`.tm-tile[data-t="${CSS.escape(t.t)}"]`)?.focus();
    });
    const hint = document.createElement('p');
    hint.textContent = tr('Saved in this browser. Choose the first option to go back to Yahoo’s sector.');
    pop.replaceChildren(label, sel, hint);
    pop.hidden = false;
    const r = tile.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    pop.style.left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8)) + 'px';
    pop.style.top = (r.bottom + 8 + h < innerHeight ? r.bottom + 8 : Math.max(8, r.top - h - 8)) + 'px';
    sel.focus();
  }
  pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closePop(); } });
  document.addEventListener('pointerdown', (e) => {
    if (!pop.hidden && !pop.contains(e.target) && !e.target.closest('.tm-tile')) closePop(false);
  });
  addEventListener('scroll', () => closePop(false), { passive: true });

  function draw() {
    const box = $('treemap');
    box.replaceChildren();
    const comp = P.composition(getData(), { overrides, minShare: MIN_SHARE });
    const W = box.clientWidth;
    if (!W || !comp.total) return;
    const H = Math.round(Math.max(320, Math.min(640, W < 560 ? W * 1.2 : W * 0.48)));
    box.style.height = H + 'px';
    const gap = 6, header = 20;

    // laid out by drawing size (small holdings enlarged); labels show the real share
    const place = (list, x, y, w, h) => P.squarify(list.map((it) => ({ it, value: it.size })), x, y, w, h)
      .map((r) => Object.assign(Object.create(null), r.it, { x: r.x, y: r.y, w: r.w, h: r.h }));
    for (const g of place(comp.groups, 0, 0, W, H)) {
      const gx = g.x + gap / 2, gy = g.y + gap / 2, gw = g.w - gap, gh = g.h - gap;
      const color = sectorColor(g.name);
      const head = gh > 60 && gw > 64 ? header : 0;
      if (head) {
        const h = document.createElement('div');
        h.className = 'tm-group-h';
        Object.assign(h.style, { left: gx + 'px', top: gy + 'px', width: gw + 'px', height: head + 'px' });
        const chip = document.createElement('i');
        chip.style.background = color;
        const share = document.createElement('span');
        share.textContent = pct(g.share);
        h.append(chip, document.createTextNode(sectorName(g.name) + ' '), share);
        box.append(h);
      }
      for (const t of place(g.items, gx, gy + head, gw, gh - head)) {
        const x = t.x + 1, y = t.y + 1, w = t.w - 2, h = t.h - 2;
        if (w <= 0 || h <= 0) continue;
        const bg = tmColor === 'gain' ? gainColor(t.gainPct) : color;
        const tile = document.createElement('div');
        tile.className = 'tm-tile';
        tile.tabIndex = 0;
        tile.dataset.t = t.t;
        tile.setAttribute('role', 'listitem');
        tile.setAttribute('aria-haspopup', 'dialog');
        tile.setAttribute('aria-label', tr('{ticker}, {sector}, {share} of your stocks, {value}, {gain} on shares held. Press Enter to change its sector.', { ticker: t.t, sector: sectorName(g.name), share: pct(t.share), value: money(t.value), gain: signed(t.gain) }));
        Object.assign(tile.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px', background: bg, color: inkFor(bg) });
        const fs = Math.max(9, Math.min(34, w / (t.t.length * 0.66 + 0.6), h / 2.6));
        const label = tmColor === 'gain' ? signedPct(t.gainPct) : pct(t.share);
        if (w < 40 && h >= 48 && h > w * 1.6) {
          // a narrow strip: write the label along it
          const b = document.createElement('b');
          b.className = 'vert';
          b.style.fontSize = Math.max(10, Math.min(16, w * 0.62)) + 'px';
          b.textContent = h >= t.t.length * 11 + 60 ? `${t.t} ${label}` : t.t;
          tile.append(b);
        } else if (h < 26 && w >= 48 && w > h * 1.6) {
          // a flat strip: one line
          const b = document.createElement('b');
          b.style.fontSize = Math.max(9, Math.min(13, h * 0.62)) + 'px';
          b.textContent = w >= t.t.length * 9 + 50 ? `${t.t} ${label}` : t.t;
          tile.append(b);
        } else if (w >= 20 && h >= 14) {
          const b = document.createElement('b');
          // roomy tiles get the company logo beside the ticker
          const withLogo = w >= 72 && h >= 40;
          const size = withLogo ? Math.max(9, Math.min(30, w / (t.t.length * 0.66 + 2), h / 2.6)) : fs;
          if (withLogo) { b.className = 'with-logo'; b.innerHTML = window.Shared.logo(t.t, Math.round(size * 1.05)); }
          b.append(t.t);
          b.style.fontSize = size + 'px';
          tile.append(b);
          if (h >= size * 2.5 && w >= 38) {
            const sm = document.createElement('small');
            sm.textContent = label;
            sm.style.fontSize = Math.max(10, size * 0.5) + 'px';
            tile.append(sm);
          }
        }
        const show = (cx, cy) => tip.show(
          `<div class="h">${esc(t.t)} · ${esc(t.name)}</div>` +
          `<div class="r"><span>${esc(sectorName(g.name))}${overrides[t.t] ? ' ' + tr('(your choice)') : ''}</span><b>${esc(t.industry || '')}</b></div>` +
          `<div class="r"><span>${tr('Value')}</span><b>${money(t.value)}</b></div>` +
          `<div class="r"><span>${tr('Share of your stocks')}</span><b>${pct(t.share)}</b></div>` +
          `<div class="r"><span>${tr('Gain on shares held')}</span><b class="${cls(t.gain)}">${signed(t.gain)} (${signedPct(t.gainPct)})</b></div>` +
          `<div class="r"><span>${tr('Long-term shares')}</span><b>${tr('{a} of {b}', { a: num(t.longShares, 1), b: num(t.shares, 1) })}</b></div>`,
          cx, cy);
        tile.addEventListener('pointermove', (e) => show(e.clientX, e.clientY));
        tile.addEventListener('pointerleave', tip.hide);
        tile.addEventListener('focus', () => { const r = tile.getBoundingClientRect(); show(r.left + r.width / 2, r.top + 12); });
        tile.addEventListener('blur', tip.hide);
        tile.addEventListener('click', () => openPop(t, tile));
        tile.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPop(t, tile); } });
        box.append(tile);
      }
    }

    $('tm-legend').innerHTML = tmColor === 'gain'
      ? `<span>${tr('Below what you paid')}</span><span class="ramp" style="background:linear-gradient(90deg, ${token('--bad')}, ${token('--neutral-bg')}, ${token('--good')})"></span><span>${tr('Above · full color at ±50%')}</span>`
      : comp.groups.map((g) => `<span><i style="background:${sectorColor(g.name)}"></i>${esc(sectorName(g.name))} ${pct(g.share)}</span>`).join('');
  }

  // the line above the tiles: progress while sectors are looked up, else how to read them
  const note = (text = TM_NOTE) => { $('tm-note').textContent = text; };
  return { draw, note };
};
