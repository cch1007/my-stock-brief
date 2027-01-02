#!/usr/bin/env node
/**
 * Daily Full-Market Taiwan ETF Master Data Warehouse (TWSE + TPEx + TDCC + Yahoo + MoneyDJ)
 * Generates:
 *   - data/etf_master.json       (270+ ETFs: price, official NAV/AUM, 30d NAV hist, TDCC holders,
 *                                 10d chips + streaks, Yahoo total return/Sharpe/MDD/fill-days,
 *                                 52w weekly normalized TR series, upcoming ex-div calendar)
 *   - data/etf_holdings.json     (Real top holdings + sector breakdown + daily diff rebalance log)
 *   - data/tw_etf_dividends.ics  (Upcoming Taiwan ETF ex-dividend calendar for HA / mobile subscription)
 */

import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const DATA_DIR = path.join(ROOT, "data");
const OUT_MASTER = path.join(DATA_DIR, "etf_master.json");
const OUT_HOLDINGS = path.join(DATA_DIR, "etf_holdings.json");
const OUT_ICS = path.join(DATA_DIR, "tw_etf_dividends.ics");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const HEADERS = { "User-Agent": UA, Accept: "application/json,text/plain,*/*", "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8" };

const r2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);
const r3 = (n) => (Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null);
const r4 = (n) => (Number.isFinite(n) ? Math.round(n * 10000) / 10000 : null);
const num = (v) => {
  if (v === null || v === undefined || v === "") return NaN;
  const s = String(v).replace(/[,%+\s]/g, "");
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};

function twNow() {
  return new Date(Date.now() + 8 * 3600000);
}
function fmtYmd(d) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}
function fmtTwIso() {
  const d = twNow();
  return `${fmtYmd(d)} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}
function parseRocDate(s) {
  const str = String(s || "").replace(/[^0-9]/g, "");
  if (str.length === 7) {
    const y = Number(str.slice(0, 3)) + 1911;
    return `${y}-${str.slice(3, 5)}-${str.slice(5, 7)}`;
  }
  if (str.length === 8) return `${str.slice(0, 4)}-${str.slice(4, 6)}-${str.slice(6, 8)}`;
  return "";
}

async function fetchSafe(url, opts = {}, timeoutMs = 12000, retries = 1) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const tm = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { headers: HEADERS, ...opts, signal: ctrl.signal });
      clearTimeout(tm);
      if (res.ok) {
        const text = await res.text();
        return { ok: true, status: res.status, text };
      }
      if (attempt < retries && (res.status >= 500 || res.status === 429)) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
        continue;
      }
      return { ok: false, status: res.status, text: "" };
    } catch (_) {
      clearTimeout(tm);
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
        continue;
      }
      return { ok: false, status: 0, text: "" };
    }
  }
  return { ok: false, status: 0, text: "" };
}

async function mapPool(items, concurrency, fn) {
  const out = new Array(items.length);
  let idx = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (_) {}
  return fallback;
}

function inferIssuer(name) {
  const list = ["元大", "國泰", "富邦", "群益", "復華", "凱基", "中信", "統一", "永豐", "兆豐", "野村", "大華", "台新", "新光", "國票", "第一金", "期街口", "街口", "保德信", "聯博", "安聯", "主動", "摩根", "貝萊德", "合庫", "華南永昌"];
  for (const k of list) {
    if (name.includes(k)) return k === "期街口" ? "街口" : k;
  }
  return "其他";
}

// 1. Fetch Full TWSE + TPEx ETF List & Latest Close / Volume
async function fetchMasterList() {
  const [rTw, rOtc] = await Promise.all([
    fetchSafe("https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL", {}, 15000, 2),
    fetchSafe("https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes", {}, 15000, 2),
  ]);
  const map = new Map();
  let tradeDate = "";

  if (rTw.ok && rTw.text) {
    try {
      const arr = JSON.parse(rTw.text);
      for (const r of Array.isArray(arr) ? arr : []) {
        const code = String(r.Code || "").trim().toUpperCase();
        if (!/^00\d{2,4}[A-Z]?$/.test(code)) continue;
        const name = String(r.Name || "").trim();
        const close = num(r.ClosingPrice);
        const chg = num(r.Change);
        const open = num(r.OpeningPrice);
        const high = num(r.HighestPrice);
        const low = num(r.LowestPrice);
        const vol = Math.round((num(r.TradeVolume) || 0) / 1000);
        const dStr = parseRocDate(r.Date);
        if (dStr && dStr > tradeDate) tradeDate = dStr;
        const prev = Number.isFinite(close) && Number.isFinite(chg) ? close - chg : NaN;
        const pct = Number.isFinite(prev) && prev > 0 ? r2((chg / prev) * 100) : 0;
        map.set(code, {
          code, name, market: "上市", issuer: inferIssuer(name),
          price: Number.isFinite(close) && close > 0 ? r2(close) : 0,
          chgVal: Number.isFinite(chg) ? r2(chg) : 0,
          chgPct: pct || 0,
          open: Number.isFinite(open) ? r2(open) : null,
          high: Number.isFinite(high) ? r2(high) : null,
          low: Number.isFinite(low) ? r2(low) : null,
          vol: Number.isFinite(vol) ? vol : 0,
        });
      }
    } catch (_) {}
  }

  if (rOtc.ok && rOtc.text) {
    try {
      const arr = JSON.parse(rOtc.text);
      for (const r of Array.isArray(arr) ? arr : []) {
        const code = String(r.SecuritiesCompanyCode || "").trim().toUpperCase();
        if (!/^00\d{2,4}[A-Z]?$/.test(code)) continue;
        const name = String(r.CompanyName || "").trim();
        const close = num(r.Close);
        const chg = num(r.Change);
        const open = num(r.Open);
        const high = num(r.High);
        const low = num(r.Low);
        const vol = Math.round((num(r.TradingShares) || 0) / 1000);
        const dStr = parseRocDate(r.Date);
        if (dStr && dStr > tradeDate) tradeDate = dStr;
        const prev = Number.isFinite(close) && Number.isFinite(chg) ? close - chg : NaN;
        const pct = Number.isFinite(prev) && prev > 0 ? r2((chg / prev) * 100) : 0;
        map.set(code, {
          code, name, market: "上櫃", issuer: inferIssuer(name),
          price: Number.isFinite(close) && close > 0 ? r2(close) : 0,
          chgVal: Number.isFinite(chg) ? r2(chg) : 0,
          chgPct: pct || 0,
          open: Number.isFinite(open) ? r2(open) : null,
          high: Number.isFinite(high) ? r2(high) : null,
          low: Number.isFinite(low) ? r2(low) : null,
          vol: Number.isFinite(vol) ? vol : 0,
        });
      }
    } catch (_) {}
  }

  return { etfs: [...map.values()], tradeDate: tradeDate || fmtYmd(twNow()) };
}

// 2. Fetch Official NAV / IOPV / Issued Units -> True AUM (億元)
// all_etf.txt schema: a=code, b=name, c=issuedUnits, d=unitChg, e=price, f=estNav, g=premPct, h=prevNav, i=date(YYYYMMDD), j=time
async function fetchOfficialNavAum() {
  const out = {};
  const r = await fetchSafe("https://mis.twse.com.tw/stock/data/all_etf.txt?_=" + Date.now(), {
    headers: { ...HEADERS, Referer: "https://mis.twse.com.tw/stock/etf_nav.jsp?ex=tse" }
  }, 12000, 2);
  if (r.ok && r.text) {
    try {
      const j = JSON.parse(r.text);
      for (const grp of j.a1 || []) {
        for (const it of grp.msgArray || []) {
          const code = String(it.a || "").trim().toUpperCase();
          if (!code) continue;
          const fN = num(it.f), hN = num(it.h), gP = num(it.g), units = num(it.c), px = num(it.e);
          const nav = (Number.isFinite(fN) && fN > 0) ? fN : (Number.isFinite(hN) && hN > 0 ? hN : NaN);
          if (!Number.isFinite(nav) || nav <= 0) continue;
          const aumYi = (Number.isFinite(units) && units > 0) ? r2((nav * units) / 1e8) : null;
          const premPct = Number.isFinite(gP) ? r2(gP) : (Number.isFinite(px) && px > 0 ? r2(((px - nav) / nav) * 100) : null);
          out[code] = { nav: r2(nav), premPct, aumYi, units: Number.isFinite(units) ? Math.round(units) : null };
        }
      }
    } catch (_) {}
  }
  return out;
}

// 3. Fetch TDCC Official Weekly Shareholder Distribution (id=1-5: opendata.tdcc.com.tw primary, smart.tdcc.com.tw fallback)
async function fetchTdccHolders(etfCodesSet) {
  let r = await fetchSafe("https://opendata.tdcc.com.tw/getOD.ashx?id=1-5", {}, 25000, 2);
  if (!r.ok || !r.text || r.text.length < 500) {
    r = await fetchSafe("https://smart.tdcc.com.tw/opendata/getOD.ashx?id=1-5", {}, 25000, 2);
  }
  if (!r.ok || !r.text) {
    console.log("  [TDCC] fetch failed, status:", r.status);
    return { date: "", byCode: {} };
  }
  const lines = r.text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const byCode = {};
  let tdccDate = "";
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = line.split(",").map((c) => c.replace(/^"|"$/g, "").trim());
    if (cols.length < 6) continue;
    const dRaw = cols[0];
    const code = cols[1].toUpperCase();
    if (!etfCodesSet.has(code)) continue;
    if (dRaw.length === 8 && dRaw > tdccDate) tdccDate = dRaw;
    const lvl = Number(cols[2]);
    const people = num(cols[3]);
    const pct = num(cols[5]);
    if (!byCode[code]) byCode[code] = { p400: 0, p1000: 0, holders: 0 };
    if (lvl >= 12 && lvl <= 15 && Number.isFinite(pct)) {
      byCode[code].p400 += pct;
      if (lvl === 15) byCode[code].p1000 = pct;
    } else if (lvl === 17 && Number.isFinite(people)) {
      byCode[code].holders = Math.round(people);
    }
  }
  for (const c of Object.keys(byCode)) {
    byCode[c].p400 = r2(byCode[c].p400) || 0;
    byCode[c].p1000 = r2(byCode[c].p1000) || 0;
    byCode[c].retail = r2(Math.max(0, 100 - byCode[c].p400)) || 0;
  }
  const fmtD = tdccDate.length === 8 ? `${tdccDate.slice(0, 4)}-${tdccDate.slice(4, 6)}-${tdccDate.slice(6, 8)}` : "";
  return { date: fmtD, byCode };
}

// 4. Fetch 10 Trading Days Institutional Chips (TWSE T86 0099P + TPEx EE)
async function fetchInstitutionalChips(etfCodesSet) {
  const now = twNow();
  const candDates = [];
  for (let off = 0; off < 22 && candDates.length < 14; off++) {
    const d = new Date(now.getTime() - off * 86400000);
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(d.getUTCDate()).padStart(2, "0");
    candDates.push({ ymd: `${yyyy}${mm}${dd}`, tpexDate: `${yyyy}/${mm}/${dd}`, label: `${mm}-${dd}` });
  }

  // Fetch TWSE T86 (concurrency 3) & TPEx EE (concurrency 2 to avoid TPEx throttle)
  const twseDays = await mapPool(candDates, 3, async (dt) => {
    const r = await fetchSafe(`https://www.twse.com.tw/rwd/zh/fund/T86?date=${dt.ymd}&selectType=0099P&response=json`, {
      headers: { ...HEADERS, Referer: "https://www.twse.com.tw/" }
    }, 10000, 1);
    if (!r.ok || !r.text) return null;
    try {
      const j = JSON.parse(r.text);
      if (j.stat !== "OK" || !Array.isArray(j.data) || !j.data.length) return null;
      const dayMap = {};
      for (const row of j.data) {
        const sym = String(row[0] || "").trim().toUpperCase();
        if (!etfCodesSet.has(sym)) continue;
        const f1 = num(row[4]) || 0, f2 = num(row[7]) || 0;
        const tr = num(row[10]) || 0;
        const dl = num(row[11]) || 0;
        const tot = num(row[18]);
        const f = Math.round((f1 + f2) / 1000);
        const t = Math.round(tr / 1000);
        const dlL = Math.round(dl / 1000);
        const totL = Number.isFinite(tot) ? Math.round(tot / 1000) : (f + t + dlL);
        dayMap[sym] = { f, t, dl: dlL, tot: totL };
      }
      return { label: dt.label, ymd: dt.ymd, map: dayMap };
    } catch (_) { return null; }
  });

  const tpexDays = await mapPool(candDates, 2, async (dt) => {
    const r = await fetchSafe(`https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade?type=Daily&sect=EE&date=${encodeURIComponent(dt.tpexDate)}&response=json`, {
      headers: { ...HEADERS, Referer: "https://www.tpex.org.tw/" }
    }, 12000, 2);
    if (!r.ok || !r.text) return null;
    try {
      const j = JSON.parse(r.text);
      const tbl = j.tables && j.tables[0];
      const fields = Array.isArray(tbl?.fields) ? tbl.fields : [];
      const rows = Array.isArray(tbl?.data) ? tbl.data : (Array.isArray(j.aaData) ? j.aaData : []);
      if (!rows.length) return null;
      // Dynamically detect TPEx 24-column vs 19-column layout via headers
      const idxF = fields.findIndex((s) => /外資及陸資-買賣超股數/.test(s));
      const idxT = fields.findIndex((s) => /投信-買賣超股數/.test(s));
      const idxD = fields.findIndex((s) => /自營商-買賣超股數|自營商合計-買賣超股數/.test(s));
      const idxTot = fields.findIndex((s) => /三大法人買賣超股數合計/.test(s));
      const dayMap = {};
      for (const row of rows) {
        const sym = String(row[0] || "").trim().toUpperCase();
        if (!etfCodesSet.has(sym)) continue;
        let fSh, tSh, dSh, totSh;
        if (idxF >= 0 && idxT >= 0) {
          fSh = num(row[idxF]) || 0;
          tSh = num(row[idxT]) || 0;
          dSh = idxD >= 0 ? (num(row[idxD]) || 0) : ((num(row[16]) || 0) + (num(row[19]) || 0));
          totSh = idxTot >= 0 ? num(row[idxTot]) : NaN;
        } else if (row.length >= 24) {
          // Standard 24-column TPEx dailyTrade layout
          fSh = num(row[10]) || ((num(row[4]) || 0) + (num(row[7]) || 0));
          tSh = num(row[13]) || 0;
          dSh = num(row[22]) || ((num(row[16]) || 0) + (num(row[19]) || 0));
          totSh = num(row[23]);
        } else {
          fSh = (num(row[4]) || 0) + (num(row[7]) || 0);
          tSh = num(row[10]) || 0;
          dSh = num(row[11]) || 0;
          totSh = num(row[18]);
        }
        const f = Math.round(fSh / 1000);
        const t = Math.round(tSh / 1000);
        const dlL = Math.round(dSh / 1000);
        const totL = Number.isFinite(totSh) ? Math.round(totSh / 1000) : (f + t + dlL);
        dayMap[sym] = { f, t, dl: dlL, tot: totL };
      }
      return { label: dt.label, ymd: dt.ymd, map: dayMap };
    } catch (_) { return null; }
  });

  const validTwse = twseDays.filter(Boolean).slice(0, 10).reverse();
  const validTpex = tpexDays.filter(Boolean).slice(0, 10).reverse();
  const calcStreak = (arr, field) => {
    let s = 0;
    for (let i = arr.length - 1; i >= 0; i--) {
      const v = arr[i][field] || 0;
      if (i === arr.length - 1) {
        if (v > 0) s = 1;
        else if (v < 0) s = -1;
        else break;
      } else {
        if (s > 0 && v > 0) s++;
        else if (s < 0 && v < 0) s--;
        else break;
      }
    }
    return s;
  };

  return { validTwse, validTpex, calcStreak };
}

// 5. Fetch Official Upcoming Ex-Dividend Announcements (TWSE TWT48U + TPEx)
async function fetchUpcomingExDividends(etfMap) {
  const [rTw, rOtc] = await Promise.all([
    fetchSafe("https://openapi.twse.com.tw/v1/exchangeReport/TWT48U_ALL", {}, 12000, 2),
    fetchSafe("https://www.tpex.org.tw/openapi/v1/tpex_mainboard_exright_preannounce", {}, 12000, 2),
  ]);
  const todayStr = fmtYmd(twNow());
  const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
  const list = [];
  const seen = new Set();

  const ingest = (code, name, rawDate, rawCash) => {
    const c = String(code || "").trim().toUpperCase();
    if (!/^00\d{2,4}[A-Z]?$/.test(c)) return;
    const exDate = parseRocDate(rawDate);
    if (!exDate || exDate < todayStr) return;
    const cash = num(rawCash);
    const key = `${c}:${exDate}`;
    if (seen.has(key)) return;
    seen.add(key);
    const etf = etfMap.get(c);
    const px = etf && etf.price > 0 ? etf.price : 0;
    const daysLeft = Math.round((Date.parse(`${exDate}T00:00:00Z`) - todayMs) / 86400000);
    list.push({
      code: c,
      name: String(name || (etf ? etf.name : c)).trim(),
      exDate,
      daysLeft,
      cash: Number.isFinite(cash) && cash > 0 ? r4(cash) : null,
      singleYieldPct: (Number.isFinite(cash) && cash > 0 && px > 0) ? r2((cash / px) * 100) : null,
      price: px || null,
    });
  };

  if (rTw.ok && rTw.text) {
    try {
      for (const r of JSON.parse(rTw.text) || []) {
        ingest(
          r.Code || r["股票代號"],
          r.Name || r["名稱"],
          r.Date || r["除權息日期"],
          r.CashDividend ?? r["現金股利"]
        );
      }
    } catch (_) {}
  }
  if (rOtc.ok && rOtc.text) {
    try {
      for (const r of JSON.parse(rOtc.text) || []) {
        ingest(
          r.SecuritiesCompanyCode || r.Code || r["代號"],
          r.CompanyName || r.Name || r["名稱"],
          r.ExdividendDate || r.Date || r["除權息交易日"],
          r.CashDividend ?? r["現金股利"]
        );
      }
    } catch (_) {}
  }

  list.sort((a, b) => a.exDate.localeCompare(b.exDate) || a.code.localeCompare(b.code));
  return list;
}

// 6. Yahoo Finance 2Y Adjusted OHLC + Exact Fill-Dividend Days + Quant Metrics
async function fetchYahooQuantForEtf(etf) {
  const isOtc = etf.market === "上櫃" || /B$/.test(etf.code);
  const cands = isOtc ? [`${etf.code}.TWO`, `${etf.code}.TW`] : [`${etf.code}.TW`, `${etf.code}.TWO`];
  let res0 = null;
  for (const sym of cands) {
    const r = await fetchSafe(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=2y&interval=1d&events=div`,
      {}, 9000, 1
    );
    if (!r.ok || !r.text) continue;
    try {
      const j = JSON.parse(r.text);
      const cand = j?.chart?.result?.[0];
      if (cand && Array.isArray(cand.timestamp) && cand.timestamp.length >= 10) {
        res0 = cand;
        break;
      }
    } catch (_) {}
  }
  if (!res0) return null;

  const tsArr = res0.timestamp || [];
  const q = res0.indicators?.quote?.[0] || {};
  const adjArr = res0.indicators?.adjclose?.[0]?.adjclose || [];
  const bars = [];
  for (let i = 0; i < tsArr.length; i++) {
    const c = Number(q.close?.[i]);
    if (!(c > 0) || !Number.isFinite(c)) continue;
    const h = Number(q.high?.[i]) > 0 ? Number(q.high[i]) : c;
    const l = Number(q.low?.[i]) > 0 ? Number(q.low[i]) : c;
    const adj = Number(adjArr[i]) > 0 ? Number(adjArr[i]) : c;
    const dt = new Date(tsArr[i] * 1000 + 8 * 3600000);
    bars.push({ ts: tsArr[i], d: fmtYmd(dt), c: r2(c), h: r2(h), l: r2(l), adj });
  }
  if (bars.length < 5) return null;

  const n = bars.length;
  const last = bars[n - 1];
  const pctRet = (arr, field, daysBack) => {
    if (arr.length <= daysBack) return null;
    const prev = arr[arr.length - 1 - daysBack][field];
    const cur = arr[arr.length - 1][field];
    return prev > 0 ? r2(((cur - prev) / prev) * 100) : null;
  };

  // YTD total return (from first bar of latest calendar year or last bar of prior year)
  const curYear = last.d.slice(0, 4);
  let ytdBaseIdx = -1;
  for (let i = n - 1; i >= 0; i--) {
    if (bars[i].d.slice(0, 4) < curYear) { ytdBaseIdx = i; break; }
  }
  const trYtd = (ytdBaseIdx >= 0 && bars[ytdBaseIdx].adj > 0)
    ? r2(((last.adj - bars[ytdBaseIdx].adj) / bars[ytdBaseIdx].adj) * 100)
    : null;

  const m1 = pctRet(bars, "c", 21);
  const m3 = pctRet(bars, "c", 63);
  const y1 = pctRet(bars, "c", Math.min(248, n - 1));
  const tr1m = pctRet(bars, "adj", 21);
  const tr3m = pctRet(bars, "adj", 63);
  const tr6m = pctRet(bars, "adj", 125);
  const tr1y = pctRet(bars, "adj", Math.min(248, n - 1));
  const tr2y = n >= 380 ? pctRet(bars, "adj", n - 1) : null;

  // 1-year risk metrics on adjclose (last min(250, n) trading days)
  const win = bars.slice(-Math.min(250, n));
  const dailyRets = [];
  const dailyDateRets = new Map();
  let peakAdj = win[0].adj;
  let mdd = 0;
  let hi52w = win[0].h;
  let lo52w = win[0].l;
  for (let i = 0; i < win.length; i++) {
    if (win[i].h > hi52w) hi52w = win[i].h;
    if (win[i].l < lo52w) lo52w = win[i].l;
    if (win[i].adj > peakAdj) peakAdj = win[i].adj;
    const dd = peakAdj > 0 ? ((peakAdj - win[i].adj) / peakAdj) * 100 : 0;
    if (dd > mdd) mdd = dd;
    if (i > 0 && win[i - 1].adj > 0) {
      const r = (win[i].adj - win[i - 1].adj) / win[i - 1].adj;
      dailyRets.push(r);
      dailyDateRets.set(win[i].d, r);
    }
  }
  let volAnn = null, sharpe = null;
  if (dailyRets.length >= 20) {
    const mean = dailyRets.reduce((a, b) => a + b, 0) / dailyRets.length;
    const variance = dailyRets.reduce((a, x) => a + (x - mean) ** 2, 0) / (dailyRets.length - 1);
    const stdD = Math.sqrt(variance);
    volAnn = r2(stdD * Math.sqrt(250) * 100);
    const annRet = mean * 250; // simple annualized expected return
    const rf = 0.015; // Taiwan 1.5% risk-free benchmark
    sharpe = (stdD > 0) ? r2((annRet - rf) / (stdD * Math.sqrt(250))) : null;
  }

  const pos52wPct = (hi52w > lo52w) ? r2(((last.c - lo52w) / (hi52w - lo52w)) * 100) : 50;
  const dd52wPct = hi52w > 0 ? r2(Math.max(0, ((hi52w - last.c) / hi52w) * 100)) : 0;

  // Compact ~52-point weekly normalized total return series (base 100 at start of 1Y window)
  const trSeries = [];
  const baseAdj = win[0].adj > 0 ? win[0].adj : 1;
  const step = Math.max(1, Math.floor(win.length / 52));
  for (let i = 0; i < win.length; i += step) {
    trSeries.push([win[i].d.slice(2), r2((win[i].adj / baseAdj) * 100)]);
  }
  if (trSeries.length && trSeries[trSeries.length - 1][0] !== last.d.slice(2)) {
    trSeries.push([last.d.slice(2), r2((last.adj / baseAdj) * 100)]);
  }

  // Exact Dividend History + Fill-Dividend Days (填息天數)
  const divObj = res0.events?.dividends || {};
  const nowSec = Math.floor(Date.now() / 1000);
  const oneYrAgo = nowSec - 366 * 86400;
  const dividends = [];
  let trailing12mCash = 0;
  const monthCounts = new Set();

  const sortedDivs = Object.values(divObj).sort((a, b) => (b.date || 0) - (a.date || 0));
  for (const dv of sortedDivs) {
    const amt = Number(dv.amount);
    const dtSec = Number(dv.date);
    if (!(amt > 0) || !(dtSec > 0)) continue;
    const dt = new Date(dtSec * 1000 + 8 * 3600000);
    const exDate = fmtYmd(dt);
    const exMonth = dt.getUTCMonth() + 1;
    if (dtSec >= oneYrAgo) {
      trailing12mCash += amt;
      monthCounts.add(exMonth);
    }
    // Locate ex-date bar index in `bars`
    let exIdx = bars.findIndex((b) => b.d >= exDate);
    let fillDays = null;
    let fillGapPct = null;
    if (exIdx > 0) {
      const targetClose = bars[exIdx - 1].c;
      for (let k = exIdx; k < bars.length; k++) {
        if (bars[k].h >= targetClose - 0.001) {
          fillDays = k - exIdx + 1;
          break;
        }
      }
      if (fillDays === null && targetClose > 0) {
        fillGapPct = r2(((last.c - targetClose) / targetClose) * 100);
      }
    }
    dividends.push({
      exDate,
      cash: r4(amt),
      singleYield: last.c > 0 ? r2((amt / last.c) * 100) : 0,
      fillDays,
      ...(fillGapPct !== null ? { fillGapPct } : {}),
    });
  }
  trailing12mCash = r4(trailing12mCash) || 0;
  const yieldPct = (last.c > 0 && trailing12mCash > 0) ? r2((trailing12mCash / last.c) * 100) : 0;

  // Fill statistics across last 8 payouts (excluding brand new ex-div < 3 trading days ago if unfilled)
  const evalDivs = dividends.slice(0, 12);
  const filledOnly = evalDivs.filter((d) => typeof d.fillDays === "number");
  const avgFillDays = filledOnly.length ? r2(filledOnly.reduce((s, d) => s + d.fillDays, 0) / filledOnly.length) : null;
  const fillRatePct = evalDivs.length ? Math.round((filledOnly.length / evalDivs.length) * 100) : null;

  // Infer dividend frequency from last 12m payouts
  const recentDivCnt = dividends.filter((d) => {
    const ms = Date.parse(`${d.exDate}T00:00:00Z`);
    return (Date.now() - ms) <= 375 * 86400000;
  }).length;
  let freq = "不配息";
  if (recentDivCnt >= 10) freq = "月配";
  else if (recentDivCnt >= 5) freq = "雙月配";
  else if (recentDivCnt >= 3) freq = "季配";
  else if (recentDivCnt === 2) freq = "半年配";
  else if (recentDivCnt === 1) freq = "年配";

  return {
    latestClose: last.c,
    m1, m3, y1,
    tr1m, tr3m, tr6m, trYtd, tr1y, tr2y,
    volAnn, sharpe, mdd1y: r2(mdd),
    hi52w: r2(hi52w), lo52w: r2(lo52w), pos52wPct, dd52wPct,
    priceHistory30: bars.slice(-30).map((b) => ({ d: b.d, c: b.c })),
    trSeries,
    dividends: dividends.slice(0, 16),
    trailing12mCash,
    yieldPct,
    avgFillDays,
    fillRatePct,
    freq,
    divMonths: [...monthCounts].sort((a, b) => a - b),
    dailyDateRets,
  };
}

// 7. Fetch Real Top Holdings from MoneyDJ Public HTML (Flagship & Active ETFs, auto Big5/UTF-8)
async function fetchMoneyDjHoldings(code) {
  const url = `https://www.moneydj.com/ETF/X/Basic/Basic0007B.xdjhtm?etfid=${encodeURIComponent(code)}.TW`;
  let html = "";
  const ctrl = new AbortController();
  const tm = setTimeout(() => ctrl.abort(), 10000);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "text/html,*/*", Referer: "https://www.moneydj.com/ETF/" },
      signal: ctrl.signal,
    });
    clearTimeout(tm);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    const peek = new TextDecoder("latin1").decode(buf.slice(0, 1200)).toLowerCase();
    const useBig5 = ct.includes("big5") || peek.includes("charset=big5") || peek.includes('charset="big5"');
    html = new TextDecoder(useBig5 ? "big5" : "utf-8").decode(buf);
  } catch (_) {
    clearTimeout(tm);
    return null;
  }
  if (!html) return null;
  const holdings = [];
  const sectors = [];

  // Parse holdings table rows (look for stock code/name + weight % pairs in table cells)
  const trMatches = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
  for (const tr of trMatches) {
    const tds = (tr.match(/<td[\s\S]*?<\/td>/gi) || []).map((cell) =>
      cell.replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim()
    );
    if (tds.length < 2) continue;
    // MoneyDJ Basic0007B top holdings rows usually have: [Name or Code+Name, Weight%, Shares] or [Code, Name, Weight%]
    const wIdx = tds.findIndex((t, idx) => idx >= 1 && /^\d{1,2}\.\d{1,2}%?$/.test(t.replace(/,/g, "")));
    if (wIdx < 1) continue;
    const wVal = num(tds[wIdx]);
    if (!Number.isFinite(wVal) || wVal <= 0 || wVal > 85) continue;

    // Detect if this is a stock row vs sector row
    const col0 = tds[0];
    const hasLink = /etf\/x\/basic\/|stock|z\/zc\/|Basic0007/i.test(tr) || /[0-9]{4}[A-Z]?/.test(col0);
    // Extract stock code if present in href or text (e.g. "2330 台積電" or "台積電(2330)" or href="...a=2330")
    const hrefCodeM = tr.match(/(?:a=|stockid=|etfid=)([0-9A-Z]{2,6})/i);
    const txtCodeM = col0.match(/\b([0-9]{4,6}[A-Z]?)\b/);
    const symCode = (hrefCodeM && hrefCodeM[1]) || (txtCodeM && txtCodeM[1]) || "";

    if (symCode && holdings.length < 15) {
      const cleanName = col0
        .replace(symCode, "")
        .replace(/\.(TW|TWO|TF|US|JP|HK)\b/gi, "")
        .replace(/[()（）]/g, "")
        .trim() || col0;
      if (!holdings.some((h) => h.code === symCode)) {
        holdings.push({ code: symCode.toUpperCase(), name: cleanName.slice(0, 22), weight: r2(wVal) });
      }
    } else if (!hasLink && col0.length >= 2 && col0.length <= 20 && !/合計|小計|總計|其他資產|現金/.test(col0) && sectors.length < 12) {
      if (!sectors.some((s) => s.name === col0)) {
        sectors.push({ name: col0, pct: r2(wVal) });
      }
    }
  }

  if (holdings.length < 3) return null;
  const top10Pct = r2(holdings.slice(0, 10).reduce((s, h) => s + h.weight, 0));
  const tsmcRow = holdings.find((h) => h.code === "2330" || h.name.includes("台積電"));
  return {
    holdings: holdings.slice(0, 12),
    sectors: sectors.slice(0, 10),
    top10Pct,
    tsmcPct: tsmcRow ? tsmcRow.weight : 0,
  };
}

function buildIcs(upcoming) {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//my-stock-brief//Taiwan ETF Ex-Dividend Calendar//ZH",
    "CALSCALE:GREGORIAN",
    "X-WR-CALNAME:台股 ETF 除息預告",
    "X-WR-TIMEZONE:Asia/Taipei",
  ];
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  for (const item of upcoming.slice(0, 120)) {
    const dtStart = item.exDate.replace(/-/g, "");
    const nextDay = fmtYmd(new Date(Date.parse(`${item.exDate}T00:00:00Z`) + 86400000)).replace(/-/g, "");
    const divTxt = item.cash != null ? `每股配 ${item.cash} 元` : "配息金額待公告";
    const yTxt = item.singleYieldPct != null ? `（單次殖利率 ${item.singleYieldPct}%）` : "";
    lines.push(
      "BEGIN:VEVENT",
      `UID:etf-exdiv-${item.code}-${dtStart}@my-stock-brief`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${dtStart}`,
      `DTEND;VALUE=DATE:${nextDay}`,
      `SUMMARY:💰 ${item.code} ${item.name} 除息（${divTxt}）`,
      `DESCRIPTION:${item.code} ${item.name} 除息交易日 ${item.exDate}，${divTxt}${yTxt}。欲參與配息須於除息前一個交易日收盤前持有。`,
      "END:VEVENT"
    );
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

async function main() {
  const t0 = Date.now();
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const prevMaster = readJsonSafe(OUT_MASTER, {});
  const prevEtfByCode = {};
  for (const e of (prevMaster.etfs || [])) prevEtfByCode[e.code] = e;
  const prevHoldingsDoc = readJsonSafe(OUT_HOLDINGS, { byCode: {} });
  const prevHoldByCode = prevHoldingsDoc.byCode || {};

  console.log("[1/6] Fetching full TWSE + TPEx ETF list...");
  const { etfs, tradeDate } = await fetchMasterList();
  console.log(`  -> Found ${etfs.length} ETFs (tradeDate=${tradeDate})`);
  if (etfs.length < 50) throw new Error(`Too few ETFs fetched: ${etfs.length}`);

  const etfMap = new Map(etfs.map((e) => [e.code, e]));
  const etfCodesSet = new Set(etfMap.keys());

  console.log("[2/6] Fetching official NAV/AUM, TDCC holders, and upcoming ex-dividends...");
  const [navMap, tdcc, upcomingExDivs] = await Promise.all([
    fetchOfficialNavAum(),
    fetchTdccHolders(etfCodesSet),
    fetchUpcomingExDividends(etfMap),
  ]);
  console.log(`  -> NAV/AUM: ${Object.keys(navMap).length}, TDCC(${tdcc.date}): ${Object.keys(tdcc.byCode).length}, UpcomingExDiv: ${upcomingExDivs.length}`);

  console.log("[3/6] Fetching 10-day institutional chips (TWSE T86 + TPEx EE)...");
  const { validTwse, validTpex, calcStreak } = await fetchInstitutionalChips(etfCodesSet);
  console.log(`  -> Chips days: TWSE=${validTwse.length}, TPEx=${validTpex.length}`);

  console.log(`[4/6] Fetching Yahoo 2Y adjusted OHLC & dividends for ${etfs.length} ETFs (pool=8)...`);
  const yahooResults = await mapPool(etfs, 8, (e) => fetchYahooQuantForEtf(e));
  const yahooByCode = new Map();
  let yahooOk = 0;
  etfs.forEach((e, i) => {
    if (yahooResults[i]) {
      yahooByCode.set(e.code, yahooResults[i]);
      yahooOk++;
    }
  });
  console.log(`  -> Yahoo Quant OK: ${yahooOk}/${etfs.length}`);

  // Compute Beta vs 0050 using aligned daily returns
  const ref0050 = yahooByCode.get("0050");
  const calcBeta0050 = (yObj) => {
    if (!ref0050 || !yObj || !yObj.dailyDateRets || yObj.dailyDateRets.size < 30) return null;
    const xs = [], ys = [];
    for (const [d, ry] of yObj.dailyDateRets.entries()) {
      const rx = ref0050.dailyDateRets.get(d);
      if (rx !== undefined) { xs.push(rx); ys.push(ry); }
    }
    if (xs.length < 30) return null;
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    let cov = 0, varX = 0;
    for (let i = 0; i < xs.length; i++) {
      cov += (xs[i] - mx) * (ys[i] - my);
      varX += (xs[i] - mx) ** 2;
    }
    return varX > 1e-12 ? r2(cov / varX) : null;
  };

  // Merge everything per ETF
  const upcomingByCode = new Map();
  for (const u of upcomingExDivs) {
    if (!upcomingByCode.has(u.code)) upcomingByCode.set(u.code, u);
  }

  const enriched = etfs.map((e) => {
    const prev = prevEtfByCode[e.code] || {};
    const navInfo = navMap[e.code] || null;
    const yq = yahooByCode.get(e.code) || null;
    const td = tdcc.byCode[e.code] || null;
    const upDiv = upcomingByCode.get(e.code) || null;

    const price = e.price > 0 ? e.price : (yq ? yq.latestClose : (prev.price || 0));
    const nav = navInfo ? navInfo.nav : (prev.nav || price);
    const premPct = (navInfo && navInfo.premPct !== null)
      ? navInfo.premPct
      : (nav > 0 && price > 0 ? r2(((price - nav) / nav) * 100) : 0);
    const aum = (navInfo && navInfo.aumYi > 0) ? navInfo.aumYi : (prev.aum || null);

    // Rolling 30d real NAV history
    let navHist = Array.isArray(prev.navHist) ? [...prev.navHist] : [];
    if (price > 0 && nav > 0 && navInfo) {
      const idx = navHist.findIndex((x) => x.d === tradeDate);
      const entry = { d: tradeDate, p: price, n: nav, prem: premPct };
      if (idx >= 0) navHist[idx] = entry;
      else navHist.push(entry);
      navHist = navHist.slice(-30);
    }

    // Rolling 8-week real TDCC holders history
    let holdersHist = Array.isArray(prev.holdersHist) ? [...prev.holdersHist] : [];
    let p400Diff = prev.p400Diff ?? null;
    let holdersDiff = prev.holdersDiff ?? null;
    if (td && tdcc.date) {
      const wLbl = `${Number(tdcc.date.slice(5, 7))}/${Number(tdcc.date.slice(8, 10))}`;
      const entry = { d: tdcc.date, w: wLbl, p400: td.p400, p1000: td.p1000, retail: td.retail, holders: td.holders };
      const idx = holdersHist.findIndex((x) => x.d === tdcc.date);
      if (idx >= 0) holdersHist[idx] = entry;
      else holdersHist.push(entry);
      holdersHist = holdersHist.slice(-8);
      if (holdersHist.length >= 2) {
        const curH = holdersHist[holdersHist.length - 1];
        const preH = holdersHist[holdersHist.length - 2];
        p400Diff = r2(curH.p400 - preH.p400);
        holdersDiff = curH.holders - preH.holders;
      }
    }

    // 10-day institutional chips
    const daySrc = e.market === "上櫃" ? validTpex : validTwse;
    const chips = daySrc.map((d) => {
      const it = d.map[e.code] || { f: 0, t: 0, dl: 0, tot: 0 };
      return { d: d.label, ...it };
    });
    const last5 = chips.slice(-5);
    const fSum5 = last5.reduce((s, x) => s + x.f, 0);
    const tSum5 = last5.reduce((s, x) => s + x.t, 0);
    const totSum5 = last5.reduce((s, x) => s + x.tot, 0);
    const fSum10 = chips.reduce((s, x) => s + x.f, 0);
    const tSum10 = chips.reduce((s, x) => s + x.t, 0);
    const totSum10 = chips.reduce((s, x) => s + x.tot, 0);
    const fStreak = calcStreak(chips, "f");
    const tStreak = calcStreak(chips, "t");

    return {
      code: e.code,
      name: e.name,
      market: e.market,
      issuer: e.issuer,
      price,
      chgVal: e.chgVal,
      chgPct: e.chgPct,
      vol: e.vol,
      nav,
      navReal: Boolean(navInfo),
      premPct,
      aum,
      m1: yq ? yq.m1 : (prev.m1 ?? null),
      m3: yq ? yq.m3 : (prev.m3 ?? null),
      y1: yq ? yq.y1 : (prev.y1 ?? null),
      tr1m: yq ? yq.tr1m : (prev.tr1m ?? null),
      tr3m: yq ? yq.tr3m : (prev.tr3m ?? null),
      tr6m: yq ? yq.tr6m : (prev.tr6m ?? null),
      trYtd: yq ? yq.trYtd : (prev.trYtd ?? null),
      tr1y: yq ? yq.tr1y : (prev.tr1y ?? null),
      tr2y: yq ? yq.tr2y : (prev.tr2y ?? null),
      volAnn: yq ? yq.volAnn : (prev.volAnn ?? null),
      sharpe: yq ? yq.sharpe : (prev.sharpe ?? null),
      mdd1y: yq ? yq.mdd1y : (prev.mdd1y ?? null),
      beta: yq ? calcBeta0050(yq) : (prev.beta ?? null),
      hi52w: yq ? yq.hi52w : (prev.hi52w ?? null),
      lo52w: yq ? yq.lo52w : (prev.lo52w ?? null),
      pos52wPct: yq ? yq.pos52wPct : (prev.pos52wPct ?? null),
      dd52wPct: yq ? yq.dd52wPct : (prev.dd52wPct ?? null),
      yieldPct: yq ? yq.yieldPct : (prev.yieldPct ?? 0),
      trailing12mCash: yq ? yq.trailing12mCash : (prev.trailing12mCash ?? 0),
      freq: yq && yq.trailing12mCash > 0 ? yq.freq : (prev.freq || "不配息"),
      divMonths: yq ? yq.divMonths : (prev.divMonths || []),
      avgFillDays: yq ? yq.avgFillDays : (prev.avgFillDays ?? null),
      fillRatePct: yq ? yq.fillRatePct : (prev.fillRatePct ?? null),
      nextExDiv: upDiv ? { exDate: upDiv.exDate, daysLeft: upDiv.daysLeft, cash: upDiv.cash, singleYieldPct: upDiv.singleYieldPct } : null,
      tdccDate: td ? tdcc.date : (prev.tdccDate || ""),
      p400: td ? td.p400 : (prev.p400 ?? null),
      p1000: td ? td.p1000 : (prev.p1000 ?? null),
      holders: td ? td.holders : (prev.holders ?? null),
      p400Diff,
      holdersDiff,
      holdersHist,
      fSum5, tSum5, totSum5, fSum10, tSum10, totSum10, fStreak, tStreak,
      chips,
      navHist,
      priceHistory30: yq ? yq.priceHistory30 : (prev.priceHistory30 || []),
      trSeries: yq ? yq.trSeries : (prev.trSeries || []),
      dividends: yq ? yq.dividends : (prev.dividends || []),
    };
  });

  // 5. Fetch real Top Holdings + compute daily rebalance diff for Top 85 ETFs (all active ETFs + top AUM/vol)
  const mustInclude = new Set(
    enriched
      .filter((e) => /A$/.test(e.code) || e.name.includes("主動") || ["0050","0056","00878","00919","00929","006208","00713","00940","00939","00881","00891","00900","00915","00918","00922","00923","00935","00631L","00663L","00675L","00685L"].includes(e.code))
      .map((e) => e.code)
  );
  const topByAumVol = [...enriched]
    .filter((e) => !/B$/.test(e.code) && !/L$|R$|U$/.test(e.code))
    .sort((a, b) => ((b.aum || 0) * 10 + (b.vol || 0) / 100) - ((a.aum || 0) * 10 + (a.vol || 0) / 100))
    .slice(0, 80)
    .map((e) => e.code);
  const holdTargets = [...new Set([...mustInclude, ...topByAumVol])].slice(0, 95);

  console.log(`[5/6] Fetching real holdings & computing daily rebalance diff for ${holdTargets.length} ETFs...`);
  const holdRes = await mapPool(holdTargets, 4, async (code) => ({ code, data: await fetchMoneyDjHoldings(code) }));
  const nextHoldByCode = { ...prevHoldByCode };
  let holdOk = 0;
  for (const { code, data } of holdRes) {
    if (!data) continue;
    holdOk++;
    const prevRec = prevHoldByCode[code] || null;
    const prevMap = new Map((prevRec?.holdings || []).map((h) => [h.code, h]));
    const curMap = new Map(data.holdings.map((h) => [h.code, h]));
    const newLogs = [];
    if (prevRec && prevRec.asOf && prevRec.asOf !== tradeDate && prevMap.size >= 3) {
      for (const h of data.holdings) {
        const old = prevMap.get(h.code);
        if (!old) {
          newLogs.push({ date: tradeDate, action: "納入", code: h.code, name: h.name, change: `+${h.weight.toFixed(2)}%`, reason: "每日揭露成分股比對新增" });
        } else if (Math.abs(h.weight - old.weight) >= 0.15) {
          const diff = h.weight - old.weight;
          newLogs.push({
            date: tradeDate,
            action: diff > 0 ? "調升" : "調降",
            code: h.code,
            name: h.name,
            change: `${diff > 0 ? "+" : ""}${diff.toFixed(2)}%`,
            reason: `權重 ${old.weight.toFixed(2)}% → ${h.weight.toFixed(2)}%`,
          });
        }
      }
      for (const old of prevRec.holdings) {
        if (!curMap.has(old.code)) {
          newLogs.push({ date: tradeDate, action: "剔除", code: old.code, name: old.name, change: `-${old.weight.toFixed(2)}%`, reason: "每日揭露成分股比對移出前12大" });
        }
      }
    }
    const prevLogs = Array.isArray(prevRec?.rebalances) ? prevRec.rebalances : [];
    const mergedLogs = [...newLogs, ...prevLogs.filter((x) => x.date !== tradeDate)].slice(0, 20);
    nextHoldByCode[code] = {
      asOf: tradeDate,
      source: "MoneyDJ",
      top10Pct: data.top10Pct,
      tsmcPct: data.tsmcPct,
      holdings: data.holdings,
      sectors: data.sectors,
      rebalances: mergedLogs,
    };
  }
  console.log(`  -> Real Holdings OK: ${holdOk}/${holdTargets.length}`);

  // Also attach top10Pct & tsmcPct summary onto master list when available
  for (const e of enriched) {
    const hr = nextHoldByCode[e.code];
    if (hr) {
      e.top10PctReal = hr.top10Pct;
      e.tsmcPctReal = hr.tsmcPct;
      e.hasRealHoldings = true;
    }
  }

  // 6. Write outputs
  console.log("[6/6] Writing data/etf_master.json, data/etf_holdings.json, data/tw_etf_dividends.ics...");
  const masterPayload = {
    version: "v1.0",
    updatedAt: fmtTwIso(),
    tradeDate,
    tdccDate: tdcc.date,
    count: enriched.length,
    stats: {
      twse: enriched.filter((e) => e.market === "上市").length,
      tpex: enriched.filter((e) => e.market === "上櫃").length,
      withNav: enriched.filter((e) => e.navReal).length,
      withTdcc: enriched.filter((e) => e.holders > 0).length,
      withQuant: enriched.filter((e) => e.sharpe !== null).length,
      withHoldings: Object.keys(nextHoldByCode).length,
      upcomingExDivs: upcomingExDivs.length,
    },
    upcomingExDivs,
    etfs: enriched,
  };

  fs.writeFileSync(OUT_MASTER, JSON.stringify(masterPayload), "utf8");
  fs.writeFileSync(OUT_HOLDINGS, JSON.stringify({
    version: "v1.0",
    updatedAt: fmtTwIso(),
    tradeDate,
    count: Object.keys(nextHoldByCode).length,
    byCode: nextHoldByCode,
  }), "utf8");
  fs.writeFileSync(OUT_ICS, buildIcs(upcomingExDivs), "utf8");

  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`DONE in ${elapsed}s | master=${(fs.statSync(OUT_MASTER).size / 1024).toFixed(1)}KB | holdings=${(fs.statSync(OUT_HOLDINGS).size / 1024).toFixed(1)}KB | stats=${JSON.stringify(masterPayload.stats)}`);
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
