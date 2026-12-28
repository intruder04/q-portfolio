'use strict';
// Prices come from this site's own /api/chart, which asks Yahoo Finance.
// The request carries only the ticker symbol.
(() => {
  const t = (s, v) => window.Shared.t(s, v);
  async function chart(symbol, range, interval) {
    const url = `/api/chart?symbol=${encodeURIComponent(symbol)}&range=${range}&interval=${interval}`;
    let last = t('no response');
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(url, { cache: 'no-store', credentials: 'same-origin', referrerPolicy: 'no-referrer' });
        const body = await res.json().catch(() => ({}));
        if (res.ok) return body;
        last = body.error || `HTTP ${res.status}`;
        if (res.status < 500) break; // a rejected request won't succeed on retry
      } catch {
        last = t('network error');
      }
      if (attempt < 2) await new Promise((ok) => setTimeout(ok, 1000 * (attempt + 1)));
    }
    throw new Error(t('Couldn\'t get prices for {symbol} ({reason}). Check your internet connection and try again.', { symbol, reason: last }));
  }

  // price times as New York dates, wherever the browser is
  const isoDay = (ts) => window.Shared.nyDay(ts * 1000);
  // weekly history: 5 years, or longer when the first purchase is older than that
  const weeklyRange = (sinceIso) => {
    const years = (Date.now() - Date.parse(sinceIso + 'T00:00:00Z')) / (365.25 * 864e5);
    return years < 4.9 ? '5y' : years < 9.9 ? '10y' : 'max';
  };

  const rounded = (v) => Math.round(v * 1e4) / 1e4;
  // [[day, close], ...] from an answer, oldest first, without the gaps. With `totalReturn`,
  // closes include reinvested dividends (Yahoo's adjusted close), fair for a market index.
  function closes(answer, totalReturn = false) {
    const values = (totalReturn && answer.indicators.adjclose?.[0]?.adjclose) || answer.indicators.quote[0].close;
    return answer.timestamp.map((ts, i) => [isoDay(ts), values[i]]).filter(([, c]) => c != null).map(([d, c]) => [d, rounded(c)]);
  }
  const closesSince = (answer, sinceIso, totalReturn) => closes(answer, totalReturn).filter(([d]) => d >= sinceIso);

  // { 2025: December 31's close, ... } from monthly bars, for the years that are over.
  // Weekly closes don't fall on it, and "this year" is measured from it.
  function yearEnds(monthly, sinceIso, totalReturn) {
    if (monthly.meta.dataGranularity !== '1mo') return {};    // a quarterly bar ends in February
    const thisYear = window.Shared.nyDay(Date.now()).slice(0, 4);
    return Object.fromEntries(closes(monthly, totalReturn)
      .filter(([d]) => d.slice(5, 7) === '12' && d.slice(0, 4) >= sinceIso.slice(0, 4) && d.slice(0, 4) < thisYear)
      .map(([d, c]) => [d.slice(0, 4), c]));
  }

  function currentPrice(answer, symbol) {
    const price = Number(answer.meta.regularMarketPrice);
    if (!Number.isFinite(price)) throw new Error(t('No current price for {symbol}.', { symbol }));
    return price;
  }

  // Everything about a stock you hold: price, all-time high, weekly and year-end closes.
  async function fetchQuote(symbol, sinceIso) {
    const [monthly, weekly] = await Promise.all([chart(symbol, 'max', '1mo'), chart(symbol, weeklyRange(sinceIso), '1wk')]);
    const price = currentPrice(monthly, symbol);
    let ath = -Infinity, athTs = 0;
    monthly.timestamp.forEach((ts, i) => { const h = monthly.indicators.quote[0].high[i]; if (h != null && h > ath) { ath = h; athTs = ts; } });
    return {
      prevClose: previousClose(monthly.meta, price),
      name: String(monthly.meta.longName || monthly.meta.shortName || symbol).slice(0, 120),
      price,
      ath: rounded(Math.max(ath, price)),
      athDate: isoDay(price > ath ? monthly.meta.regularMarketTime : athTs).slice(0, 7),
      series: closesSince(weekly, sinceIso),
      yearEnds: yearEnds(monthly, sinceIso),
      time: monthly.meta.regularMarketTime,
    };
  }

  // The last trading day's previous close, from the day's change Yahoo reports with the price.
  function previousClose(meta, price) {
    const prev = Number(meta.regularMarketPreviousClose);
    if (Number.isFinite(prev) && prev > 0) return prev;
    const change = Number(meta.regularMarketChangePercent);
    return Number.isFinite(change) ? rounded(price / (1 + change / 100)) : null;
  }

  // Weekly and year-end closes since `sinceIso`, and the last trading day's change: for a
  // market index (`totalReturn`) or a stock you no longer own.
  async function fetchSeries(symbol, sinceIso, totalReturn = false) {
    const [weekly, monthly] = await Promise.all([
      chart(symbol, weeklyRange(sinceIso), '1wk'),
      chart(symbol, 'max', '1mo').catch(() => null),         // only for the year-end closes
    ]);
    const series = closesSince(weekly, sinceIso, totalReturn);
    if (!series.length) throw new Error(t('No price history for {symbol}.', { symbol }));
    const price = Number(weekly.meta.regularMarketPrice), prev = previousClose(weekly.meta, price);
    return { series, yearEnds: monthly ? yearEnds(monthly, sinceIso, totalReturn) : {}, dayChange: prev ? price / prev - 1 : null };
  }

  // Today's price and the weekly history in one lookup: what an automatic update needs.
  async function fetchLatest(symbol, sinceIso) {
    const weekly = await chart(symbol, weeklyRange(sinceIso), '1wk');
    const price = currentPrice(weekly, symbol);
    return { price, prevClose: previousClose(weekly.meta, price), series: closesSince(weekly, sinceIso), time: weekly.meta.regularMarketTime };
  }

  // A stock's sector and industry (funds have none).
  async function fetchProfile(symbol) {
    const res = await fetch(`/api/profile?symbol=${encodeURIComponent(symbol)}`, { cache: 'no-store', credentials: 'same-origin', referrerPolicy: 'no-referrer' });
    if (res.status === 404) return { symbol, type: null, sector: null, industry: null };
    if (!res.ok) throw new Error(t('Couldn\'t get details for {symbol}.', { symbol }));
    return res.json();
  }

  window.Prices = { fetchQuote, fetchSeries, fetchLatest, fetchProfile };
})();
