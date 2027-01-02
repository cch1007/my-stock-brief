#!/usr/bin/env node
/**
 * 台股全市場（上市＋上櫃 ~1,850+ 檔）盤後地毯式起漲點掃描腳本 (v4.97)
 * - 不受 Cloudflare Worker 50 次連線限制，掃描所有符合基礎流動性與收紅條件的上市櫃個股
 * - 完全 0 耗富果額度（Yahoo Finance 1年日K + TWSE/TPEx 免費 OpenAPI + FinMind 合約負債）
 * - 輸出 data/breakout_all.json 供前端 GitHub Pages 0.1 秒秒開
 */
import fs from "node:fs";
import path from "node:path";

const UA = "Mozilla/5.0 (compatible; Google-Agent; +https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent)";
const HEADERS = { "User-Agent": UA, "Accept": "application/json,text/plain,*/*" };

async function fetchJson(url, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: HEADERS, signal: ctrl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const cleanNum = (s) => parseFloat(String(s || "").replace(/,/g, "").trim());
const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);

function extractBars(j) {
  try {
    const res = j && j.chart && j.chart.result && j.chart.result[0];
    const q = res && res.indicators && res.indicators.quote && res.indicators.quote[0];
    const ts = (res && res.timestamp) || [];
    const bars = [];
    for (let i = 0; i < ts.length; i++) {
      const o = q && q.open ? q.open[i] : null;
      const h = q && q.high ? q.high[i] : null;
      const l = q && q.low ? q.low[i] : null;
      const c = q && q.close ? q.close[i] : null;
      const v = q && q.volume ? q.volume[i] : 0;
      if (c != null && !Number.isNaN(c) && c > 0) {
        bars.push({
          t: ts[i],
          o: o != null && o > 0 ? o : c,
          h: h != null && h > 0 ? h : c,
          l: l != null && l > 0 ? l : c,
          c,
          v: v || 0,
        });
      }
    }
    return bars;
  } catch (_) {
    return [];
  }
}

async function mapPool(items, concurrency, fn) {
  const out = new Array(items.length);
  let idx = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const i = idx++;
      if (i >= items.length) break;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

async function main() {
  const t0 = Date.now();
  console.log("[1/5] Fetching TWSE + TPEx daily quotes, monthly revenue, T86, MI_MARGN, and ^TWII...");

  const [twseAll, tpexAll, revTwse, revTpex, t86Json, mgJson, twiiJson, fmtqikJson] = await Promise.all([
    fetchJson("https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL", 20000),
    fetchJson("https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes", 20000),
    fetchJson("https://openapi.twse.com.tw/v1/opendata/t187ap05_L", 20000),
    fetchJson("https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap05_O", 20000),
    fetchJson("https://www.twse.com.tw/rwd/zh/fund/T86?response=json&selectType=ALLBUT0999", 20000),
    fetchJson("https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?response=json&selectType=ALL", 20000),
    fetchJson("https://query1.finance.yahoo.com/v8/finance/chart/%5ETWII?interval=1d&range=6mo", 15000),
    fetchJson("https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK?response=json", 15000),
  ]);

  // 1. ^TWII market bull filter (with TWSE FMTQIK fallback when Yahoo returns null / drops a trading day)
  const rawTwiiBars = extractBars(twiiJson);
  const fmtTwDate = (sec) => {
    const p = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Taipei",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(sec * 1000));
    const y = p.find((x) => x.type === "year").value;
    const m = p.find((x) => x.type === "month").value;
    const d = p.find((x) => x.type === "day").value;
    return `${y}-${m}-${d}`;
  };
  const twiiMap = new Map();
  for (const b of rawTwiiBars) {
    const dStr = fmtTwDate(b.t);
    twiiMap.set(dStr, { d: dStr, c: b.c, src: "yahoo" });
  }
  const twiiFallbackDates = [];
  if (fmtqikJson && Array.isArray(fmtqikJson.data)) {
    for (const row of fmtqikJson.data) {
      const m = String(row[0] || "").trim().match(/^(\d{2,3})\/(\d{2})\/(\d{2})$/);
      if (!m) continue;
      const dStr = `${Number(m[1]) + 1911}-${m[2]}-${m[3]}`;
      const closeVal = cleanNum(row[4]);
      if (!(closeVal > 0)) continue;
      if (!twiiMap.has(dStr)) {
        twiiMap.set(dStr, { d: dStr, c: closeVal, src: "twse_fmtqik" });
        twiiFallbackDates.push(dStr);
      }
    }
  }
  const twiiBars = Array.from(twiiMap.values()).sort((a, b) => a.d.localeCompare(b.d));
  if (twiiFallbackDates.length > 0) {
    console.log(`[TWII] Filled ${twiiFallbackDates.length} missing Yahoo close(s) from TWSE FMTQIK: ${twiiFallbackDates.join(", ")}`);
  }
  let mktBull20 = false, mktBull60 = false;
  let mktClose = 0, mktMa20 = 0, mktMa60 = 0, twiiRet20 = 0, twiiRet60 = 0;
  let lastTradingDate = twiiBars.length ? twiiBars[twiiBars.length - 1].d : "";
  if (twiiBars.length >= 20) {
    const tc = twiiBars.map((b) => b.c);
    mktClose = +tc[tc.length - 1].toFixed(2);
    mktMa20 = +avg(tc.slice(-20)).toFixed(2);
    mktBull20 = mktClose >= mktMa20;
    const b20 = tc.length >= 21 ? tc[tc.length - 21] : tc[0];
    if (b20 > 0) twiiRet20 = ((mktClose - b20) / b20) * 100;
    if (tc.length >= 60) {
      mktMa60 = +avg(tc.slice(-60)).toFixed(2);
      const prev10 = tc.length >= 70 ? avg(tc.slice(-70, -10)) : mktMa60;
      mktBull60 = mktClose >= mktMa60 && mktMa60 >= prev10;
      const b60 = tc.length >= 61 ? tc[tc.length - 61] : tc[0];
      if (b60 > 0) twiiRet60 = ((mktClose - b60) / b60) * 100;
    } else {
      mktMa60 = mktMa20;
      mktBull60 = mktBull20;
      twiiRet60 = twiiRet20;
    }
  }

  // 2. Monthly Revenue map (TWSE + TPEx)
  const revMap = {};
  for (const arr of [revTwse, revTpex]) {
    if (!Array.isArray(arr)) continue;
    for (const row of arr) {
      const code = String(row["公司代號"] || "").trim();
      if (!/^[1-9][0-9]{3}$/.test(code)) continue;
      const yoy = cleanNum(row["營業收入-去年同月增減(%)"]);
      const mom = cleanNum(row["營業收入-上月比較增減(%)"]);
      const cumYoy = cleanNum(row["累計營業收入-前期比較增減(%)"]);
      if (!Number.isNaN(yoy)) {
        revMap[code] = {
          ym: String(row["資料年月"] || "").trim(),
          yoy: +yoy.toFixed(1),
          mom: !Number.isNaN(mom) ? +mom.toFixed(1) : null,
          cumYoy: !Number.isNaN(cumYoy) ? +cumYoy.toFixed(1) : null,
        };
      }
    }
  }

  // 3. T86 chips map
  const chipMap = {};
  let hasT86 = false, t86Date = "";
  if (t86Json && t86Json.stat === "OK" && Array.isArray(t86Json.data) && Array.isArray(t86Json.fields)) {
    hasT86 = true;
    t86Date = String(t86Json.date || "");
    const fi = t86Json.fields.findIndex((f) => String(f).includes("外陸資買賣超股數") || (String(f).includes("外資") && String(f).includes("買賣超")));
    const ii = t86Json.fields.findIndex((f) => String(f).includes("投信買賣超股數"));
    const toti = t86Json.fields.findIndex((f) => String(f).includes("三大法人買賣超股數"));
    for (const row of t86Json.data) {
      const code = String(row[0] || "").trim();
      if (!/^[1-9][0-9]{3}$/.test(code)) continue;
      const fLots = fi >= 0 ? Math.round((cleanNum(row[fi]) || 0) / 1000) : 0;
      const iLots = ii >= 0 ? Math.round((cleanNum(row[ii]) || 0) / 1000) : 0;
      const tLots = toti >= 0 ? Math.round((cleanNum(row[toti]) || 0) / 1000) : (fLots + iLots);
      chipMap[code] = { foreignLots: fLots, trustLots: iLots, totalLots: tLots };
    }
  }

  // 4. MI_MARGN map
  const mgMap = {};
  let hasMg = false, mgDate = "";
  const mgTbl = mgJson && Array.isArray(mgJson.tables)
    ? mgJson.tables.find((t) => Array.isArray(t.data) && t.data.length > 50 && String(t.title || "").includes("融資融券彙總"))
    : null;
  if (mgTbl) {
    hasMg = true;
    mgDate = String(mgJson.date || "");
    for (const row of mgTbl.data) {
      const code = String(row[0] || "").trim();
      if (!/^[1-9][0-9]{3}$/.test(code)) continue;
      const prevBal = cleanNum(row[5]);
      const curBal = cleanNum(row[6]);
      const limit = cleanNum(row[7]);
      if (!Number.isNaN(curBal) && !Number.isNaN(limit) && limit > 0) {
        mgMap[code] = {
          balLots: Math.round(curBal),
          chgLots: !Number.isNaN(prevBal) ? Math.round(curBal - prevBal) : 0,
          usagePct: +((curBal / limit) * 100).toFixed(1),
        };
      }
    }
  }

  // 5. Build FULL-MARKET universe (ALL TWSE + ALL TPEx 4-digit stocks)
  const allStocks = new Map();
  if (Array.isArray(twseAll)) {
    for (const row of twseAll) {
      const sym = String(row.Code || "").trim();
      if (!/^[1-9][0-9]{3}$/.test(sym)) continue;
      const p = cleanNum(row.ClosingPrice);
      const chg = cleanNum(row.Change);
      const op = cleanNum(row.OpeningPrice);
      const volLots = (cleanNum(row.TradeVolume) || 0) / 1000;
      allStocks.set(sym, { sym, name: String(row.Name || sym).trim(), market: "上市", p, chg, op, volLots });
    }
  }
  if (Array.isArray(tpexAll)) {
    for (const row of tpexAll) {
      const sym = String(row.SecuritiesCompanyCode || "").trim();
      if (!/^[1-9][0-9]{3}$/.test(sym) || allStocks.has(sym)) continue;
      const p = cleanNum(row.Close);
      const chg = cleanNum(row.Change);
      const op = cleanNum(row.Open);
      const volLots = (cleanNum(row.TradingShares) || 0) / 1000;
      allStocks.set(sym, { sym, name: String(row.CompanyName || sym).trim(), market: "上櫃", p, chg, op, volLots });
    }
  }

  const allMarketCount = allStocks.size;
  // Wide tradability filter (ALL qualifying stocks across TWSE + TPEx, no Top-25 cutoff!)
  const candidates = [];
  for (const s of allStocks.values()) {
    if (!(s.p >= 10) || !(s.volLots >= 300) || Number.isNaN(s.chg)) continue;
    const prevC = s.p - s.chg;
    if (!(prevC > 0)) continue;
    const chgPct = (s.chg / prevC) * 100;
    if (chgPct < 0.3 || chgPct > 9.95) continue;
    candidates.push(s);
  }
  console.log(`[2/5] Full market: ${allMarketCount} stocks (TWSE+TPEx) -> ${candidates.length} qualifying rising liquid stocks to scan in full!`);

  // 6. Fetch 1Y Yahoo daily K-lines for ALL qualifying stocks
  const klineRes = await mapPool(candidates, 12, async (s) => {
    const suffix = s.market === "上櫃" ? ".TWO" : ".TW";
    const j = await fetchJson(`https://query1.finance.yahoo.com/v8/finance/chart/${s.sym}${suffix}?interval=1d&range=1y`, 10000);
    return { ...s, bars: extractBars(j) };
  });

  console.log(`[3/5] Scoring ${klineRes.filter((x) => x && x.bars.length >= 25).length} stocks with v4.97 full model...`);

  const scored = [];
  for (const k of klineRes) {
    if (!k || !k.bars || k.bars.length < 25) continue;
    const bars = k.bars;
    const cur = bars[bars.length - 1];
    const prev = bars[bars.length - 2];
    const closes = bars.map((b) => b.c);
    const ma5 = avg(closes.slice(-5));
    const ma20 = avg(closes.slice(-20));
    const ma60 = closes.length >= 60 ? avg(closes.slice(-60)) : avg(closes);
    const ma120 = closes.length >= 120 ? avg(closes.slice(-120)) : ma60;
    const ma60Prev20 = closes.length >= 80 ? avg(closes.slice(-80, -20)) : ma60;
    const prevMa20 = avg(closes.slice(-21, -1));
    const prior20 = bars.slice(-21, -1);
    const high20 = Math.max(...prior20.map((b) => b.h));
    const prior60 = bars.length >= 61 ? bars.slice(-61, -1) : prior20;
    const high60 = Math.max(...prior60.map((b) => b.h));
    const avgVol5Prior = avg(bars.slice(-6, -1).map((b) => b.v));
    const volRatio = avgVol5Prior > 0 ? +(cur.v / avgVol5Prior).toFixed(2) : 1;
    const chgPct = prev.c > 0 ? +(((cur.c - prev.c) / prev.c) * 100).toFixed(2) : 0;
    const bias20 = ma20 > 0 ? +(((cur.c - ma20) / ma20) * 100).toFixed(2) : 0;
    const isRedK = cur.c > cur.o;
    const squeezePct = ma20 > 0 ? +(((Math.max(ma5, ma20, ma60) - Math.min(ma5, ma20, ma60)) / ma20) * 100).toFixed(1) : 99;
    const breakHigh20 = cur.c >= high20 * 0.995;
    const breakHigh60 = bars.length >= 61 ? cur.c >= high60 * 0.995 : false;
    const crossMa20 = prev.c <= prevMa20 && cur.c > ma20;
    const isStage2 = closes.length >= 120
      ? (cur.c > ma20 && ma20 > ma60 && ma60 > ma120 && ma60 >= ma60Prev20)
      : (closes.length >= 60 ? (cur.c > ma20 && ma20 > ma60 && ma60 >= ma60Prev20) : false);
    const isDowntrend = closes.length >= 60 && (cur.c < ma60 || ma60 < ma60Prev20 * 0.995);
    const stopLoss = +Math.min(cur.l, high20 * 0.97).toFixed(2);

    const isSqueezeAt = (endIdx) => {
      if (endIdx < 19) return false;
      const win = bars.slice(endIdx - 19, endIdx + 1);
      const wC = win.map((b) => b.c);
      const mean = avg(wC);
      const std = Math.sqrt(avg(wC.map((v) => (v - mean) * (v - mean))));
      let trSum = 0;
      for (let j = endIdx - 19; j <= endIdx; j++) {
        const b = bars[j];
        const pc = j > 0 ? bars[j - 1].c : b.c;
        trSum += Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
      }
      const atr20 = trSum / 20;
      return mean + 2 * std < mean + 1.5 * atr20 && mean - 2 * std > mean - 1.5 * atr20;
    };
    const isSqueezeNow = isSqueezeAt(bars.length - 1);
    let squeezeBars10 = 0, wasSqueezeRecent = false;
    for (let idx = Math.max(19, bars.length - 10); idx < bars.length; idx++) {
      if (isSqueezeAt(idx)) {
        squeezeBars10++;
        if (idx < bars.length - 1 && idx >= bars.length - 6) wasSqueezeRecent = true;
      }
    }
    const squeezeFire = wasSqueezeRecent && !isSqueezeNow && cur.c > ma20;
    const squeezeState = squeezeFire ? "fire" : (isSqueezeNow ? "on" : "off");

    const baseStock20 = bars.length >= 21 ? bars[bars.length - 21].c : bars[0].c;
    const rs20 = +(baseStock20 > 0 ? (((cur.c - baseStock20) / baseStock20) * 100 - twiiRet20) : 0).toFixed(2);
    const baseStock60 = bars.length >= 61 ? bars[bars.length - 61].c : baseStock20;
    const rs60 = +(baseStock60 > 0 ? (((cur.c - baseStock60) / baseStock60) * 100 - twiiRet60) : rs20).toFixed(2);

    // 合體 C+：第二波回後買（Stage2長多＋近3~15日創60日新高＋縮量回測5/10MA守月線＋紅K量增站回5MA＋乖離<=10%＋RS60>5%＋KD多頭）
    const smaAt = (arr, endIdx, n) => (endIdx >= n - 1 ? avg(arr.slice(endIdx - n + 1, endIdx + 1)) : null);
    const computeKdLast = (arr) => {
      let kv = 50, dv = 50;
      for (let idx = 0; idx < arr.length; idx++) {
        const win = arr.slice(Math.max(0, idx - 8), idx + 1);
        const lo = Math.min(...win.map((x) => x.l));
        const hi = Math.max(...win.map((x) => x.h));
        const rsv = hi === lo ? 50 : ((arr[idx].c - lo) / (hi - lo)) * 100;
        kv = (2 / 3) * kv + (1 / 3) * rsv;
        dv = (2 / 3) * dv + (1 / 3) * kv;
      }
      return { k: kv, d: dv };
    };
    const lastIdx = bars.length - 1;
    const vols = bars.map((b) => b.v);
    let recentHi60 = false;
    for (let j = Math.max(60, lastIdx - 15); j <= lastIdx - 2; j++) {
      const h60j = Math.max(...bars.slice(j - 60, j).map((b) => b.h));
      if (bars[j].c >= h60j * 0.995) { recentHi60 = true; break; }
    }
    let pulledBackW2 = false, shrunkVolW2 = false;
    for (let j = Math.max(20, lastIdx - 3); j <= lastIdx - 1; j++) {
      const m5j = smaAt(closes, j, 5), m10j = smaAt(closes, j, 10), m20j = smaAt(closes, j, 20);
      if (m5j && m10j && m20j && (bars[j].c < m5j || bars[j].l <= m10j * 1.005) && bars[j].c >= m20j * 0.99) pulledBackW2 = true;
      const vm20j = smaAt(vols, j, 20);
      if (vm20j && bars[j].v < vm20j) shrunkVolW2 = true;
    }
    const kdLast = computeKdLast(bars.slice(-60));
    const isWave2Pullback = Boolean(
      isStage2 && ma20 >= prevMa20 && recentHi60 && pulledBackW2 && shrunkVolW2 &&
      cur.c > ma5 && isRedK && cur.v > prev.v && bias20 <= 10 && rs60 > 5 && kdLast.k > kdLast.d
    );

    const sparkStart = Math.max(0, bars.length - 30);
    const spark = [];
    for (let i = sparkStart; i < bars.length; i++) {
      const b = bars[i];
      const m5 = i >= 4 ? +avg(closes.slice(i - 4, i + 1)).toFixed(2) : null;
      const m20 = i >= 19 ? +avg(closes.slice(i - 19, i + 1)).toFixed(2) : null;
      spark.push([+b.o.toFixed(2), +b.h.toFixed(2), +b.l.toFixed(2), +b.c.toFixed(2), m5, m20]);
    }

    let score = 0;
    const tags = [];
    if (breakHigh60) { score += 16; tags.push("創60日新高"); }
    else if (breakHigh20) { score += 10; tags.push("突破20日高"); }
    else if (crossMa20) { score += 7; tags.push("剛站上月線"); }
    else if (cur.c > ma20 && ma20 >= prevMa20) { score += 4; tags.push("月線上揚"); }
    if (isWave2Pullback) {
      if (!breakHigh60) score += 10;
      tags.push("🔄 第二波回後買");
    }

    if (isStage2) { score += 14; tags.push("Stage2長多"); }
    else if (cur.c > ma20 && ma5 >= ma20 * 0.99 && cur.c >= ma60) { score += 7; tags.push("站上季線"); }
    else if (isDowntrend) { score = Math.max(0, score - 8); tags.push("季線偏空"); }

    if (squeezeFire) { score += 15; tags.push("Squeeze能量釋放"); }
    else if (isSqueezeNow) { score += 11; tags.push(`Squeeze蓄勢(${squeezeBars10}日)`); }
    else if (squeezePct <= 6) { score += 8; tags.push("均線緊密糾結"); }
    else if (squeezePct <= 10) { score += 4; tags.push("均線整理"); }
    if (bias20 > 12) { score = Math.max(0, score - 10); tags.push("乖離偏大"); }

    if (volRatio >= 1.8 && isRedK) { score += 15; tags.push(`爆量紅K(${volRatio}x)`); }
    else if (volRatio >= 1.4 && isRedK) { score += 10; tags.push(`放量紅K(${volRatio}x)`); }
    else if (volRatio >= 1.2) { score += 6; tags.push(`量增(${volRatio}x)`); }

    if (rs60 >= 15 && rs20 >= 3) { score += 10; tags.push(`RS60強(+${rs60}%)`); }
    else if (rs60 >= 5 && rs20 >= 0) { score += 7; tags.push(`RS60領先(+${rs60}%)`); }
    else if (rs20 >= 5) { score += 5; tags.push(`RS強(+${rs20}%)`); }
    else if (rs20 >= 0) { score += 2; }

    const ch = chipMap[k.sym] || null;
    const mg = mgMap[k.sym] || null;
    if (ch) {
      if (ch.totalLots > 0) {
        score += 8;
        if (ch.foreignLots > 0 && ch.trustLots > 0) { score += 4; tags.push("外資投信同買"); }
        else if (ch.trustLots > 0) { score += 4; tags.push("投信買超"); }
        else { tags.push("法人買超"); }
      } else if (ch.totalLots < 0 && chgPct > 2) {
        tags.push("留意法人調節");
      }
    }
    if (mg) {
      if (mg.usagePct < 25 && mg.chgLots <= Math.max(300, Math.round(mg.balLots * 0.08))) {
        score += 8; tags.push("融資健康");
      } else if (mg.usagePct < 40) {
        score += 4;
      } else if (mg.usagePct >= 50) {
        tags.push(`融資偏高(${mg.usagePct}%)`);
      }
    }

    if (mktBull60) score += 10;
    else if (mktBull20) score += 4;

    const rv = revMap[k.sym] || null;
    if (rv) {
      const cumOk = rv.cumYoy == null ? true : rv.cumYoy > 0;
      const cumNeg = rv.cumYoy == null ? true : rv.cumYoy < 0;
      if (rv.yoy >= 20 && cumOk) { score += 6; tags.push(`營收年增+${Math.round(rv.yoy)}%`); }
      else if (rv.yoy >= 10 && (rv.cumYoy == null || rv.cumYoy >= 0)) { score += 3; tags.push(`營收成長+${Math.round(rv.yoy)}%`); }
      else if (rv.yoy <= -15 && cumNeg) { score = Math.max(0, score - 8); tags.push(`營收衰退(${Math.round(rv.yoy)}%)`); }
    }

    scored.push({
      sym: k.sym, name: k.name, market: k.market,
      price: +cur.c.toFixed(2), prevClose: +prev.c.toFixed(2), chgPct, volRatio, bias20,
      avgVol5: Math.round(avgVol5Prior / 1000), curVol: Math.round((cur.v || 0) / 1000),
      squeezePct, squeezeState, squeezeBars10, rs20, rs60, isStage2, breakHigh60, isWave2Pullback,
      high20: +high20.toFixed(2), high60: +high60.toFixed(2), ma60: +ma60.toFixed(2), ma120: +ma120.toFixed(2),
      stopLoss,
      revYm: rv ? rv.ym : null, revYoy: rv ? rv.yoy : null, revMom: rv ? rv.mom : null, cumRevYoy: rv ? rv.cumYoy : null,
      clDate: null, clYi: null, clQoq: null, clYoy: null, cl4qHigh: false,
      score: Math.max(0, Math.min(100, score)),
      grade: "", tags,
      instTotalLots: ch ? ch.totalLots : null, foreignLots: ch ? ch.foreignLots : null, trustLots: ch ? ch.trustLots : null,
      marginUsagePct: mg ? mg.usagePct : null, marginChgLots: mg ? mg.chgLots : null,
      spark,
    });
  }

  scored.sort((a, b) => (b.score - a.score) || (b.volRatio - a.volRatio));

  // 7. Fetch FinMind Contract Liabilities for Top 40 leaders
  const top40 = scored.slice(0, 40);
  const clStartDate = new Date(Date.now() - 550 * 86400000).toISOString().slice(0, 10);
  console.log(`[4/5] Fetching FinMind contract liabilities for Top ${top40.length} full-market leaders...`);
  let hasContractLiab = false;
  await mapPool(top40, 4, async (it) => {
    const bj = await fetchJson(
      `https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockBalanceSheet&data_id=${it.sym}&start_date=${clStartDate}`,
      12000
    );
    if (!bj || !Array.isArray(bj.data) || !bj.data.length) return;
    const byQ = {};
    for (const r of bj.data) {
      if (r.type !== "CurrentContractLiabilities" && r.type !== "NonCurrentContractLiabilities") continue;
      const v = Number(r.value);
      if (!Number.isNaN(v)) byQ[r.date] = (byQ[r.date] || 0) + v;
    }
    const dates = Object.keys(byQ).sort();
    if (!dates.length) return;
    hasContractLiab = true;
    const lastD = dates[dates.length - 1];
    const lastV = byQ[lastD];
    const prevV = dates.length >= 2 ? byQ[dates[dates.length - 2]] : null;
    const yoyV = dates.length >= 5 ? byQ[dates[dates.length - 5]] : null;
    const prior3 = dates.slice(Math.max(0, dates.length - 4), -1).map((d) => byQ[d]);
    const clYi = +(lastV / 1e8).toFixed(2);
    const qoq = prevV > 0 ? +(((lastV - prevV) / prevV) * 100).toFixed(1) : null;
    const yoy = yoyV > 0 ? +(((lastV - yoyV) / yoyV) * 100).toFixed(1) : null;
    const is4qHigh = clYi >= 1 && prior3.length >= 2 && lastV > Math.max(...prior3);
    it.clDate = lastD;
    it.clYi = clYi;
    it.clQoq = qoq;
    it.clYoy = yoy;
    it.cl4qHigh = is4qHigh;
    if (clYi >= 1) {
      if (is4qHigh) { it.score = Math.min(100, it.score + 5); it.tags.push("合約負債創高"); }
      else if (yoy != null && yoy >= 30) { it.score = Math.min(100, it.score + 5); it.tags.push(`合約負債年增+${Math.round(yoy)}%`); }
      else if (qoq != null && qoq >= 15) { it.score = Math.min(100, it.score + 4); it.tags.push(`合約負債季增+${Math.round(qoq)}%`); }
    }
  });

  top40.sort((a, b) => (b.score - a.score) || (b.volRatio - a.volRatio));
  const finalItems = top40.slice(0, 30).map((it) => ({
    ...it,
    grade: it.score >= 75 ? "強勢起漲候選" : (it.score >= 60 ? "突破觀察名單" : "盤整／未達標"),
    tags: it.tags.slice(0, 9),
  }));

  const out = {
    ok: true,
    version: "v5.00",
    scanScope: "full_market_all_twse_tpex",
    tradeDate: lastTradingDate || null,
    updated: new Date().toISOString(),
    marketBull: mktBull60,
    marketBull20: mktBull20,
    marketBull60: mktBull60,
    twiiClose: mktClose || null,
    twiiMa20: mktMa20 || null,
    twiiMa60: mktMa60 || null,
    hasChips: hasT86,
    hasMargin: hasMg,
    hasRevenue: Object.keys(revMap).length > 0,
    hasContractLiab,
    chipDate: t86Date || mgDate || "",
    allMarketCount,
    scannedCount: scored.length,
    items: finalItems,
    intradayCandidates: top40.slice(0, 40).map((it) => ({
      sym: it.sym, name: it.name, market: it.market,
      price: it.price, prevClose: it.prevClose, high20: it.high20, high60: it.high60,
      stopLoss: it.stopLoss, avgVol5: it.avgVol5 || 0, curVol: it.curVol || 0,
      score: it.score, isWave2Pullback: Boolean(it.isWave2Pullback),
      rs60: it.rs60, tags: (it.tags || []).slice(0, 6),
    })),
  };

  const outDir = path.join(process.cwd(), "data");
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, "breakout_all.json");
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2), "utf8");
  console.log(`[5/5] Done in ${((Date.now() - t0) / 1000).toFixed(1)}s! Saved ${finalItems.length} picks (from ${scored.length}/${allMarketCount} TWSE+TPEx) -> ${outPath}`);
  console.log("Top 10 Full-Market Picks:");
  for (const it of finalItems.slice(0, 10)) {
    console.log(`  ${it.sym} ${it.name} (${it.market}) | 分數 ${it.score} | 收 ${it.price} (${it.chgPct >= 0 ? "+" : ""}${it.chgPct}%) | ${it.tags.join(", ")}`);
  }
}

main().catch((err) => {
  console.error("Full-market scan failed:", err);
  process.exit(1);
});
