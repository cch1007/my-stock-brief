#!/usr/bin/env node
/**
 * 台股看盤ETF / 每日股市&ETF最新資訊 — 升級前固定回歸測試腳本 (v1.0)
 * 每次升級 worker.js / index.html / sw.js 前執行：node regression_test.mjs
 * 涵蓋 10 大高風險回歸情境：語法同步、大盤效能快取、個股證交所⇄富果雙向切換、
 * 跨來源防舊價覆蓋、ETF 淨值 0 耗富果、自訂急漲急跌 %、4 獨立技術面開關、
 * 60分KD盤中推播去重、經濟數據公布值、金鑰安全掃描。
 */
import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";

const BASE_DIR = process.cwd();
const WORKER_FILE = path.join(BASE_DIR, "worker.js");
const WORKER_TXT = path.join(BASE_DIR, "cloudflare_worker_v1.txt");
const INDEX_FILE = path.join(BASE_DIR, "index.html");
const SW_FILE = path.join(BASE_DIR, "sw.js");
const WRANGLER_FILE = path.join(BASE_DIR, "wrangler.jsonc");

let passed = 0;
async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`✅ [PASS] ${name}`);
  } catch (err) {
    console.error(`❌ [FAIL] ${name}\n   -> ${err.message}`);
    process.exitCode = 1;
    throw err;
  }
}

function makeKV(initial = {}) {
  const store = new Map(Object.entries(initial));
  const puts = [];
  return {
    store,
    puts,
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { puts.push({ k, v }); store.set(k, String(v)); },
    async delete(k) { store.delete(k); }
  };
}

function make60mChart(lastClosedTsSec, mode = "golden", includeForming = true) {
  const timestamps = [], high = [], low = [], close = [], open = [], volume = [];
  for (let i = 0; i < 25; i++) {
    timestamps.push(lastClosedTsSec - (25 - i) * 3600);
    const base = mode === "golden" ? (120 - i * 1.2) : (90 + i * 1.2);
    open.push(base); high.push(base + 1.2); low.push(base - 1.2);
    close.push(mode === "golden" ? base - 1.0 : base + 1.0);
    volume.push(10000);
  }
  timestamps.push(lastClosedTsSec);
  if (mode === "golden") { open.push(91); high.push(106); low.push(90); close.push(105); }
  else { open.push(119); high.push(120); low.push(104); close.push(105); }
  volume.push(20000);
  if (includeForming) {
    timestamps.push(lastClosedTsSec + 3600);
    const lc = close[close.length - 1];
    open.push(lc); high.push(lc + 0.5); low.push(lc - 0.5); close.push(lc); volume.push(500);
  }
  return { chart: { result: [{ timestamp: timestamps, indicators: { quote: [{ open, high, low, close, volume }] } }] } };
}

function makeDailyAll3Chart() {
  const timestamps = [], high = [], low = [], close = [], open = [], volume = [];
  const baseTs = Math.floor(Date.UTC(2026, 11, 16, 1, 0, 0) / 1000) - 69 * 86400;
  for (let i = 0; i < 70; i++) {
    timestamps.push(baseTs + i * 86400);
    const c = i < 55 ? 100 : (i < 69 ? 99 - (i - 54) * 0.6 : 108);
    open.push(c - 0.3); high.push(c + 0.8); low.push(c - 0.8); close.push(c); volume.push(100000);
  }
  return { chart: { result: [{ timestamp: timestamps, indicators: { quote: [{ open, high, low, close, volume }] } }] } };
}

// =========================================================================
// CHECK 1: 部署檔案完整性、版本一致、前後端全語法檢查
// =========================================================================
let workerSrc, indexSrc, swSrc, workerMod;
await runTest("1. 部署檔案同步、wrangler 入口與全語法檢查", async () => {
  workerSrc = fs.readFileSync(WORKER_FILE, "utf8");
  const txtSrc = fs.readFileSync(WORKER_TXT, "utf8");
  indexSrc = fs.readFileSync(INDEX_FILE, "utf8");
  swSrc = fs.readFileSync(SW_FILE, "utf8");
  const wrSrc = fs.readFileSync(WRANGLER_FILE, "utf8");

  assert.equal(workerSrc, txtSrc, "worker.js 與 cloudflare_worker_v1.txt 必須完全同步");
  assert.ok(wrSrc.includes('"main": "worker.js"'), "wrangler.jsonc 入口檔必須為 worker.js");

  const swVer = (swSrc.match(/stock-etf-hub-(v\d+\.\d+)/) || [])[1];
  assert.ok(swVer, "sw.js 必須包含版本號");
  assert.ok(indexSrc.includes(swVer), `index.html 應與 sw.js 版本 (${swVer}) 一致`);

  const tmpWorker = path.join(os.tmpdir(), "reg_worker_check.mjs");
  fs.writeFileSync(tmpWorker, workerSrc, "utf8");
  execFileSync("node", ["--check", tmpWorker]);
  execFileSync("node", ["--check", SW_FILE]);
  execFileSync("node", ["--check", path.join(BASE_DIR, "scripts", "scan_all_breakout.mjs")]);
  execFileSync("node", ["--check", path.join(BASE_DIR, "scripts", "fetch_sentiment_daily.mjs")]);
  execFileSync("node", ["--check", path.join(BASE_DIR, "scripts", "fetch_econ_calendar.mjs")]);
  execFileSync("node", ["--check", path.join(BASE_DIR, "scripts", "fetch_tech_trends.mjs")]);

  const scripts = [...indexSrc.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)];
  scripts.forEach((m, idx) => {
    const code = m[1].trim();
    if (!code) return;
    const tf = path.join(os.tmpdir(), `reg_idx_${idx}.js`);
    fs.writeFileSync(tf, code, "utf8");
    execFileSync("node", ["--check", tf]);
  });

  workerMod = (await import(tmpWorker + "?t=" + Date.now())).default;
});

// =========================================================================
// CHECK 10 (Static): 金鑰與敏感憑證外洩掃描
// =========================================================================
await runTest("2. 安全掃描（無硬編碼 Bot Token / API Key）", async () => {
  const tokenRe = /\b\d{8,12}:[A-Za-z0-9_-]{30,50}\b/;
  assert.ok(!tokenRe.test(workerSrc), "worker.js 不得含硬編碼 Telegram Bot Token");
  assert.ok(!tokenRe.test(indexSrc), "index.html 不得含硬編碼 Telegram Bot Token");
  assert.ok(!/discord\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]{20,}/.test(workerSrc), "worker.js 不得含硬編碼 Discord Webhook");
});

// =========================================================================
// 共用 Mock 環境
// =========================================================================
const origNow = Date.now;
const origFetch = globalThis.fetch;
let fakeNow = Date.UTC(2026, 11, 17, 1, 10, 0); // 2026-12-17 09:10:00 TW
let calledUrls = [];
let tgMessages = [];
let twseMode = "ok";
let failBinance = false;
let failTaifex = false;
let failCnbc = false;
let activeLastClosedTs = 0;
let pos2DtPhase = "buy";

Date.now = () => fakeNow;
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  calledUrls.push(u);
  if (u.includes("api.telegram.org")) {
    tgMessages.push(JSON.parse(opts.body).text);
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }
  if (u.includes("api.fugle.tw/marketdata/v1.0/stock/intraday/quote/")) {
    const sym = decodeURIComponent(u.match(/quote\/([^?]+)/)[1]);
    const map = { IX0001: 37900, "2330": 2080, "00685L": 7.46, "00631L": 23.06, "00663L": 64.70 };
    const p = map[sym] || 100;
    return new Response(JSON.stringify({
      symbol: sym, lastPrice: p, previousClose: p * 0.98,
      change: +(p * 0.02).toFixed(2), changePercent: 2.0,
      highPrice: p, lowPrice: p * 0.98, lastUpdated: fakeNow * 1000
    }), { status: 200 });
  }
  if (u.includes("mis.twse.com.tw/stock/data/all_etf.txt")) {
    return new Response(JSON.stringify({
      a1: [{ msgArray: [{ a: "00685L", f: "7.41", g: "0.67", h: "7.10", i: "500000" }] }]
    }), { status: 200 });
  }
  if (u.includes("getStockInfo.jsp?ex_ch=tse_t00.tw")) {
    return new Response(JSON.stringify({ msgArray: [{ c: "t00", v: "185000" }] }), { status: 200 });
  }
  if (u.includes("getStockInfo.jsp")) {
    if (twseMode === "empty") return new Response(JSON.stringify({ msgArray: [] }), { status: 200 });
    return new Response(JSON.stringify({
      msgArray: [{ c: "2330", z: "2075.00", y: "2020.00", h: "2080.00", l: "2050.00", tlong: String(fakeNow) }]
    }), { status: 200 });
  }
  if (u.includes("data-api.binance.vision")) {
    if (failBinance) return new Response("err", { status: 500 });
    return new Response(JSON.stringify({ lastPrice: "44600", priceChange: "400", priceChangePercent: "0.90", highPrice: "45000", lowPrice: "44000" }), { status: 200 });
  }
  if (u.includes("mis.taifex.com.tw/futures/api/getQuoteList")) {
    if (failTaifex) return new Response("err", { status: 500 });
    return new Response(JSON.stringify({
      RtData: {
        QuoteList: [
          { SymbolID: "TXFL6-F", CLastPrice: "39120", CRefPrice: "38537", CDiff: "583", CDiffRate: "1.51", CHighPrice: "39200", CLowPrice: "38600" }
        ]
      }
    }), { status: 200 });
  }
  if (u.includes("ws.api.cnyes.com/ws/api/v1/quote/quotes/")) {
    if (u.includes("TWF:TXF:FUTURES")) {
      return new Response(JSON.stringify({
        data: [{ "0": "TWF:TXF:FUTURES", "6": 39089, "21": 38537, "11": 552, "56": 1.43, "12": 39150, "13": 38533, "200007": Math.floor(fakeNow / 1000) - 60 }]
      }), { status: 200 });
    }
  }
  if (u.includes("quote.cnbc.com")) {
    if (failCnbc) return new Response("err", { status: 500 });
    return new Response(JSON.stringify({ FormattedQuoteResult: { FormattedQuote: [{ last: "4.250%", change: "+0.020", previous_day_closing: "4.230%" }] } }), { status: 200 });
  }
  if (u.includes("openapi.twse.com.tw/v1/opendata/t187ap05_L")) {
    return new Response(JSON.stringify([
      { "資料年月": "11511", "公司代號": "2330", "營業收入-去年同月增減(%)": "32.5", "營業收入-上月比較增減(%)": "5.2", "累計營業收入-前期比較增減(%)": "28.1" },
      { "資料年月": "11511", "公司代號": "2609", "營業收入-去年同月增減(%)": "-24.0", "營業收入-上月比較增減(%)": "-8.1", "累計營業收入-前期比較增減(%)": "-18.5" }
    ]), { status: 200 });
  }
  if (u.includes("tpex.org.tw/openapi/v1/mopsfin_t187ap05_O")) {
    return new Response(JSON.stringify([]), { status: 200 });
  }
  if (u.includes("api.finmindtrade.com/api/v4/data?dataset=TaiwanStockBalanceSheet")) {
    if (u.includes("data_id=2330")) {
      return new Response(JSON.stringify({
        status: 200,
        data: [
          { date: "2025-09-30", stock_id: "2330", type: "CurrentContractLiabilities", value: 12000000000 },
          { date: "2025-12-31", stock_id: "2330", type: "CurrentContractLiabilities", value: 13500000000 },
          { date: "2026-03-31", stock_id: "2330", type: "CurrentContractLiabilities", value: 14000000000 },
          { date: "2026-06-30", stock_id: "2330", type: "CurrentContractLiabilities", value: 15000000000 },
          { date: "2026-09-30", stock_id: "2330", type: "CurrentContractLiabilities", value: 19500000000 }
        ]
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ status: 200, data: [] }), { status: 200 });
  }
  if (u.includes("www.twse.com.tw/rwd/zh/fund/T86")) {
    return new Response(JSON.stringify({
      stat: "OK",
      date: "20261217",
      fields: ["證券代號", "證券名稱", "外陸資買賣超股數(不含外資自營商)", "投信買賣超股數", "三大法人買賣超股數"],
      data: [
        ["2330", "台積電", "5,000,000", "1,200,000", "6,200,000"],
        ["2609", "陽明", "-3,000,000", "-500,000", "-3,500,000"]
      ]
    }), { status: 200 });
  }
  if (u.includes("www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN")) {
    const rows = Array.from({ length: 55 }, (_, i) => [String(3000 + i), "測試股", "0", "0", "0", "1000", "1000", "10000"]);
    rows[0] = ["2330", "台積電", "100", "80", "0", "5000", "5050", "50000"];
    rows[1] = ["2609", "陽明", "500", "100", "0", "30000", "32000", "50000"];
    return new Response(JSON.stringify({
      stat: "OK",
      date: "20261217",
      tables: [{ title: "115年12月17日 融資融券彙總 (全部)", data: rows }]
    }), { status: 200 });
  }
  if (u.includes("query1.finance.yahoo.com/v8/finance/chart/%5ETWII") && u.includes("range=6mo")) {
    const ts = [], o = [], h = [], l = [], c = [], v = [];
    const base = Math.floor(fakeNow / 1000) - 130 * 86400;
    for (let i = 0; i < 130; i++) {
      ts.push(base + i * 86400);
      const px = 21000 + i * 20; // steady bull above MA20 & MA60
      o.push(px - 20); h.push(px + 30); l.push(px - 30); c.push(px); v.push(1000000);
    }
    return new Response(JSON.stringify({ chart: { result: [{ timestamp: ts, indicators: { quote: [{ open: o, high: h, low: l, close: c, volume: v }] } }] } }), { status: 200 });
  }
  if (u.includes("query1.finance.yahoo.com/v8/finance/chart/2330.TW") && u.includes("range=1y")) {
    const ts = [], o = [], h = [], l = [], c = [], v = [];
    const base = Math.floor(fakeNow / 1000) - 180 * 86400;
    for (let i = 0; i < 180; i++) {
      ts.push(base + i * 86400);
      let px;
      if (i < 165) px = 800 + i * 1.8; // steady Stage2 uptrend
      else if (i < 179) px = 1097 + ((i % 2 === 0) ? 0.5 : -0.5); // tight Squeeze consolidation
      else px = 1165; // breakout to 60D high with volume surge
      const vol = i === 179 ? 65000000 : 25000000;
      o.push(i === 179 ? 1105 : px - 1);
      h.push(i === 179 ? 1170 : px + 4);
      l.push(i === 179 ? 1102 : px - 4);
      c.push(px);
      v.push(vol);
    }
    return new Response(JSON.stringify({ chart: { result: [{ timestamp: ts, indicators: { quote: [{ open: o, high: h, low: l, close: c, volume: v }] } }] } }), { status: 200 });
  }
  if (u.includes("query1.finance.yahoo.com/v8/finance/chart/2609.TW") && u.includes("range=1y")) {
    const ts = [], o = [], h = [], l = [], c = [], v = [];
    const base = Math.floor(fakeNow / 1000) - 180 * 86400;
    for (let i = 0; i < 180; i++) {
      ts.push(base + i * 86400);
      const px = i === 179 ? 54 : (90 - i * 0.22); // downtrend below MA60 & MA120, 1-day bounce
      o.push(px - 0.5); h.push(px + 1); l.push(px - 1); c.push(px); v.push(i === 179 ? 20000000 : 12000000);
    }
    return new Response(JSON.stringify({ chart: { result: [{ timestamp: ts, indicators: { quote: [{ open: o, high: h, low: l, close: c, volume: v }] } }] } }), { status: 200 });
  }
  if (u.includes("query1.finance.yahoo.com/v8/finance/chart/")) {
    const sym = decodeURIComponent((u.match(/\/chart\/([^?]+)/) || [])[1] || "");
    if (u.includes("interval=5m")) {
      const ts = [], op = [], hi = [], lo = [], cl = [], vol = [];
      // Previous trading day 2026-12-15 (12 bars around 24.00)
      const prevStart = Math.floor(Date.UTC(2026, 11, 15, 4, 0, 0) / 1000);
      for (let i = 0; i < 12; i++) {
        ts.push(prevStart + i * 300);
        op.push(23.98); hi.push(24.05); lo.push(23.94); cl.push(24.00); vol.push(1000);
      }
      // Trading day 2026-12-16 TW 09:00 = 01:00 UTC
      const dayStart = Math.floor(Date.UTC(2026, 11, 16, 1, 0, 0) / 1000);
      const seq = [
        [24.00, 24.12, 23.96, 24.06, 1000], // 09:00 ORB
        [24.06, 24.15, 24.00, 24.10, 1000], // 09:05 ORB
        [24.10, 24.14, 24.02, 24.08, 1000], // 09:10 ORB -> orbHigh=24.15, orbLow=23.96
        [24.08, 24.16, 24.06, 24.14, 1000],
        [24.14, 24.22, 24.12, 24.20, 1000],
        [24.20, 24.26, 24.16, 24.24, 1000],
        [24.24, 24.28, 24.20, 24.25, 1000],
        [24.25, 24.27, 24.18, 24.20, 900],  // brief dip
        [24.20, 24.23, 24.15, 24.18, 900],  // brief dip -> primes KD
        [24.20, 24.48, 24.19, 24.46, 2400], // 09:45 strong breakout above ORB & VWAP
      ];
      if (pos2DtPhase === "tp_exit") {
        seq.push(
          [24.46, 24.78, 24.45, 24.75, 2000],
          [24.75, 24.98, 24.72, 24.95, 2200], // +2.0% peak
          [24.95, 24.96, 24.74, 24.76, 1900]  // -0.88% pullback from peak -> triggers SELL_TRAIL!
        );
      }
      for (let i = 0; i < seq.length; i++) {
        ts.push(dayStart + i * 300);
        op.push(seq[i][0]); hi.push(seq[i][1]); lo.push(seq[i][2]); cl.push(seq[i][3]); vol.push(seq[i][4]);
      }
      return new Response(JSON.stringify({
        chart: { result: [{ meta: { previousClose: 24.00 }, timestamp: ts, indicators: { quote: [{ open: op, high: hi, low: lo, close: cl, volume: vol }] } }] }
      }), { status: 200 });
    }
    if (u.includes("interval=60m")) {
      if (sym === "00631L.TW") {
        // 26 consecutive falling bars -> live K drops below 5 (< 10)
        const ts = [], hi = [], lo = [], cl = [], op = [], vol = [];
        for (let i = 0; i < 26; i++) {
          ts.push(activeLastClosedTs - (25 - i) * 3600);
          const b = 30 - i * 0.4;
          op.push(b + 0.1); hi.push(b + 0.2); lo.push(b - 0.3); cl.push(b - 0.3); vol.push(10000);
        }
        return new Response(JSON.stringify({ chart: { result: [{ timestamp: ts, indicators: { quote: [{ open: op, high: hi, low: lo, close: cl, volume: vol }] } }] } }), { status: 200 });
      }
      if (sym === "00663L.TW") {
        // 26 consecutive rising bars -> live K surges above 95 (> 90)
        const ts = [], hi = [], lo = [], cl = [], op = [], vol = [];
        for (let i = 0; i < 26; i++) {
          ts.push(activeLastClosedTs - (25 - i) * 3600);
          const b = 50 + i * 0.6;
          op.push(b - 0.1); hi.push(b + 0.3); lo.push(b - 0.2); cl.push(b + 0.3); vol.push(10000);
        }
        return new Response(JSON.stringify({ chart: { result: [{ timestamp: ts, indicators: { quote: [{ open: op, high: hi, low: lo, close: cl, volume: vol }] } }] } }), { status: 200 });
      }
      return new Response(JSON.stringify(make60mChart(activeLastClosedTs, "golden", true)), { status: 200 });
    }
    if (u.includes("interval=1d") && sym === "2330.TW") {
      return new Response(JSON.stringify(makeDailyAll3Chart()), { status: 200 });
    }
    if (sym === "2330.TW") {
      const yTs = Math.floor(Date.UTC(2026, 11, 16, 5, 30, 0) / 1000);
      return new Response(JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: 2020, chartPreviousClose: 2000, regularMarketTime: yTs } }] } }), { status: 200 });
    }
    if (sym === "BTC-USD") {
      return new Response(JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: 44550, previousClose: 44200, regularMarketTime: Math.floor(fakeNow / 1000) } }] } }), { status: 200 });
    }
    if (sym === "^TNX") {
      return new Response(JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: 4.245, previousClose: 4.230, regularMarketTime: Math.floor(fakeNow / 1000) } }] } }), { status: 200 });
    }
    if (sym === "NVDA") {
      return new Response(JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: 102.6, chartPreviousClose: 100, regularMarketTime: Math.floor(fakeNow / 1000) } }] } }), { status: 200 });
    }
    if (sym === "AAPL") {
      return new Response(JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: 102.1, chartPreviousClose: 100, regularMarketTime: Math.floor(fakeNow / 1000) } }] } }), { status: 200 });
    }
  }
  if (u.includes("openapi.taifex.com.tw/v1/PutCallRatio")) {
    return new Response(JSON.stringify([
      { Date: "20261216", PutCallRatio: "96.40" },
      { Date: "20261217", PutCallRatio: "88.50" }
    ]), { status: 200 });
  }
  if (u.includes("openapi.taifex.com.tw/v1/MarketDataOfMajorInstitutionalTradersDetailsOfFuturesContractsBytheDate")) {
    return new Response(JSON.stringify([
      { Date: "20261217", ContractCode: "小型臺指", Item: "外資", OpenInterestLongLot: "10000", OpenInterestShortLot: "18000", OpenInterestNetLot: "-8000" },
      { Date: "20261217", ContractCode: "微型臺指", Item: "外資", OpenInterestLongLot: "5000", OpenInterestShortLot: "11000", OpenInterestNetLot: "-6000" }
    ]), { status: 200 });
  }
  if (u.includes("openapi.taifex.com.tw/v1/DailyMarketReportFut")) {
    return new Response(JSON.stringify([
      { Contract: "MTX", ContractMonth: "202701", TradingSession: "一般", OpenInterest: "50000" },
      { Contract: "TMF", ContractMonth: "202701", TradingSession: "一般", OpenInterest: "40000" }
    ]), { status: 200 });
  }
  if (u.includes("openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL")) {
    const arr = [];
    for (let i = 0; i < 260; i++) {
      const code = String(1101 + i);
      const isUp = i < 80;
      const diff = i === 0 ? "10.00" : (i === 259 ? "-10.00" : (isUp ? "1.50" : "-1.50"));
      const closePx = i === 259 ? "90.00" : "100.00";
      arr.push({ Date: "1151217", Code: code, ClosingPrice: closePx, Change: diff });
    }
    return new Response(JSON.stringify(arr), { status: 200 });
  }
  if (u.includes("www.ptt.cc/bbs/Stock/index.html")) {
    return new Response([
      '<div class="r-ent"><div class="nrec"><span class="hl f1">爆</span></div><div class="title"><a href="/a">[心得] 不要抄底2330！反彈逃命啦</a></div></div>',
      '<div class="r-ent"><div class="nrec"><span class="hl f2">20</span></div><div class="title"><a href="/b">[新聞] 台積電與NVDA強勢噴出創高</a></div></div>',
      '<div class="r-ent"><div class="nrec"><span class="hl f3">XX</span></div><div class="title"><a href="/c">[標的] 輝達大漲利多歐印</a></div></div>',
      '<div class="r-ent"><div class="nrec"><span class="hl f2">15</span></div><div class="title"><a href="/d">[請益] 00981A 明天怎麼看？</a></div></div>',
      '<div class="r-ent"><div class="nrec"><span class="hl f2">10</span></div><div class="title"><a href="/e">[心得] 跌停打開空單回補不崩了</a></div></div>'
    ].join("\n"), { status: 200 });
  }
  if (u.includes("news.google.com/rss/search") && u.includes("Threads")) {
    return new Response(
      '<rss><channel><item><title>Threads熱議！Dcard網友喊2330台積電與記憶體拉尾翻紅 - 財經網</title></item></channel></rss>',
      { status: 200 }
    );
  }
  if (u.includes("production.dataviz.cnn.io/index/fearandgreed/graphdata")) {
    return new Response(JSON.stringify({
      fear_and_greed: { score: 42.4, rating: "fear", previous_close: 38.0, previous_1_week: 50.0, previous_1_month: 61.0 }
    }), { status: 200 });
  }
  if (u.includes("economic-calendar.tradingview.com/events")) {
    return new Response(JSON.stringify({
      result: [
        { country: "US", importance: 1, title: "Core PCE Price Index YoY", date: "2026-12-23T13:30:00Z", actual: 2.9, forecast: 2.8, previous: 2.8, unit: "%" },
        { country: "US", importance: 1, title: "PCE Price Index YoY", date: "2026-12-23T13:30:00Z", actual: 2.5, forecast: 2.5, previous: 2.4, unit: "%" },
        { country: "US", importance: 1, title: "GDP Growth Rate QoQ Adv", date: "2026-12-22T13:30:00Z", actual: 3.1, forecast: 2.6, previous: 2.8, unit: "%" },
        { country: "US", importance: 1, title: "ADP Employment Change", date: "2026-12-18T13:15:00Z", actual: 165, forecast: 150, previous: 140, scale: "K" },
        { country: "US", importance: 1, title: "Average Hourly Earnings MoM", date: "2026-12-04T13:30:00Z", actual: 0.2, forecast: 0.3, previous: 0.3, unit: "%" }
      ]
    }), { status: 200 });
  }
  if (u.includes("api.alternative.me/fng/")) {
    return new Response(JSON.stringify({
      data: [
        { value: "58", value_classification: "Greed" },
        { value: "52", value_classification: "Neutral" },
        { value: "50", value_classification: "Neutral" },
        { value: "48", value_classification: "Neutral" },
        { value: "47", value_classification: "Neutral" },
        { value: "46", value_classification: "Neutral" },
        { value: "45", value_classification: "Fear" }
      ]
    }), { status: 200 });
  }
  return new Response(JSON.stringify({}), { status: 200 });
};

const envBase = { FUGLE_API_KEY: "MOCK_KEY" };
const ctxBase = { waitUntil() {} };
async function runScheduled(env) {
  const pending = [];
  await workerMod.scheduled({ cron: "*/5 * * * *" }, env, { waitUntil(p) { pending.push(p); } });
  await Promise.all(pending);
}

// =========================================================================
// CHECK 3: 大盤專線效能快取 & BTC/^TNX 不雙發 Yahoo
// =========================================================================
await runTest("3. 大盤專線效能（TWSE_T00_VOL 20s快取、BTC/^TNX 單源主發與失敗備援）", async () => {
  calledUrls = [];
  const r1 = await workerMod.fetch(new Request("https://example.com/?lane=market&us=^TWII,BTC-USD,^TNX"), envBase, ctxBase);
  const j1 = await r1.json();
  assert.equal(j1.quotes["BTC-USD"].price, 44600);
  assert.equal(j1.quotes["^TNX"].price, 4.25);
  assert.ok(!calledUrls.some((u) => u.includes("yahoo.com") && (u.includes("BTC-USD") || u.includes("TNX"))), "主源成功時不應雙發 Yahoo");

  fakeNow += 5000;
  calledUrls = [];
  const r2 = await workerMod.fetch(new Request("https://example.com/?lane=market&us=^TWII,BTC-USD,^TNX"), envBase, ctxBase);
  const j2 = await r2.json();
  assert.ok(!calledUrls.some((u) => u.includes("tse_t00.tw")), "5秒後應命中 TWSE_T00_VOL 20秒快取");
  assert.ok(j2.quotes["^TWII"].volYi > 0);

  fakeNow += 65000;
  failBinance = true; failCnbc = true;
  const r3 = await workerMod.fetch(new Request("https://example.com/?lane=market&us=BTC-USD,^TNX"), envBase, ctxBase);
  const j3 = await r3.json();
  assert.equal(j3.quotes["BTC-USD"].price, 44550);
  assert.equal(j3.quotes["^TNX"].price, 4.245);
  failBinance = false; failCnbc = false;
});

// =========================================================================
// CHECK 4 & 5: 個股證交所⇄富果雙向切換、60次/分自動切回、ETF 0耗富果淨值
// =========================================================================
await runTest("4. 台股個股雙向自動切換（證交所優先→空包秒切富果→近60/分切回＋LKG防降級）", async () => {
  calledUrls = []; twseMode = "ok";
  const r1 = await workerMod.fetch(new Request("https://example.com/?lane=watchlist&tw=2330,00685L,00631L,00663L"), envBase, ctxBase);
  const j1 = await r1.json();
  assert.equal(j1.quotes["2330"].twSrc, "twse");
  assert.ok(!calledUrls.some((u) => u.includes("quote/2330")), "證交所正常時個股應 0 耗富果");
  const misUrl = calledUrls.find((u) => u.includes("getStockInfo.jsp"));
  assert.ok(misUrl && misUrl.includes("2330") && !misUrl.includes("00685L"), "TWSE_BATCH 不應重複查富果 ETF");
  assert.equal(j1.quotes["00685L"].estNav, 7.41, "ETF 應自動帶入 TWSE 即時淨值");

  // 空包秒切富果
  fakeNow += 5000; calledUrls = []; twseMode = "empty";
  const r2 = await workerMod.fetch(new Request("https://example.com/?lane=watchlist&tw=2330&nocache=1"), envBase, ctxBase);
  const j2 = await r2.json();
  assert.equal(j2.quotes["2330"].price, 2080);
  assert.equal(j2.quotes["2330"].twSrc, "fugle");

  // 模擬富果用量逼近 60 次/分 -> 立即切回證交所且不降級為 Yahoo 2020
  for (let i = 0; i < 55; i++) {
    await workerMod.fetch(new Request("https://example.com/?lane=market&us=^TWII&nocache=1"), envBase, ctxBase);
  }
  fakeNow += 10000; calledUrls = []; twseMode = "empty";
  const r3 = await workerMod.fetch(new Request("https://example.com/?lane=watchlist&tw=2330&nocache=1"), envBase, ctxBase);
  const j3 = await r3.json();
  assert.ok(!calledUrls.some((u) => u.includes("quote/2330")), "富果逼近 60/分時個股必須立即停止走富果");
  assert.equal(j3.quotes["2330"].price, 2080, "LKG 快取應阻止 Yahoo 昨收 2020 覆蓋");
  twseMode = "ok";
});

// =========================================================================
// CHECK 6: 前端跨來源防舊價覆蓋與局部圖示重繪檢查
// =========================================================================
await runTest("5. 前端跨來源防舊價覆蓋鎖與局部 refreshIcons 檢查", async () => {
  assert.ok(indexSrc.includes("(stk._mktTs - q.mktTs) > 5"), "前端必須具備跨來源時間戳防覆蓋鎖");
  assert.ok(indexSrc.includes('refreshIcons(document.getElementById("market-indices-grid"))'), "大盤更新須用局部圖示重繪");
  assert.ok(indexSrc.includes('refreshIcons(document.getElementById("stocks-grid"))'), "自選更新須用局部圖示重繪");
  assert.ok(indexSrc.includes("alert-surge-input") && !indexSrc.includes("alert-surge-select"), "急漲急跌須為自訂數值輸入框");
  assert.ok(indexSrc.includes("function isProSpeedDevice()") && indexSrc.includes("Math.max(15, onOrSec)"), "須具備預設 15 秒親友節流／自用 5 秒極速分流機制");
  assert.ok(indexSrc.includes("const CAL_LIMIT = 4;") && indexSrc.includes('data-cal-toggle="upcoming"') && indexSrc.includes('data-cal-toggle="released"'), "經濟數據須預設各顯示 4 項並提供展開收合按鈕");
});

// =========================================================================
// CHECK 7: 盤中急漲急跌自訂 % 數與 4 項技術面獨立開關設定
// =========================================================================
await runTest("6. 自訂急漲急跌 %（0~50%）與 4 項技術面獨立開關 API", async () => {
  const kv = makeKV({});
  const env = { STOCK_KV: kv };
  const post = await workerMod.fetch(new Request("https://example.com/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mode: "alert_config", syncKey: "regkey1234",
      telegramToken: "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345", telegramChatId: "12345",
      surgePct: 2.5, techKd60m: true, techMa20: false, techMa60: true, techDailyKd: false
    })
  }), env, ctxBase);
  const j = await post.json();
  assert.equal(j.ok, true);
  assert.equal(j.surgePct, 2.5);
  assert.equal(j.techKd60m, true);
  assert.equal(j.techMa20, false);
  assert.equal(j.techMa60, true);
  assert.equal(j.techDailyKd, false);

  // 模擬美股開盤：NVDA +2.6% 觸發，AAPL +2.1% 不觸發
  tgMessages = [];
  fakeNow = Date.UTC(2026, 11, 16, 15, 32, 0);
  kv.store.set("v11_alert_cfg", JSON.stringify({
    telegramToken: "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345", telegramChatId: "12345",
    surgePct: 2.5, techKd60m: false, econAlert: false, dailyReport: false, quietEnabled: false
  }));
  kv.store.set("v11_cloud_state", JSON.stringify({
    stocks: [{ symbol: "NVDA", name: "NVIDIA", market: "US" }, { symbol: "AAPL", name: "Apple", market: "US" }]
  }));
  await runScheduled(env);
  assert.equal(tgMessages.length, 1);
  assert.ok(tgMessages[0].includes("NVDA") && !tgMessages[0].includes("AAPL"));
});

// =========================================================================
// CHECK 8: 60分KD 盤中推播（未收盤過濾、去重、0耗富果）與收盤獨立技術面推播
// =========================================================================
await runTest("7. 60分KD 盤中推播去重（0耗富果）與收盤月/季/日KD 獨立推播", async () => {
  tgMessages = []; calledUrls = [];
  fakeNow = Date.UTC(2026, 11, 16, 2, 2, 0); // 10:02 TW
  activeLastClosedTs = Math.floor(Date.UTC(2026, 11, 16, 1, 0, 0) / 1000);
  const kv = makeKV({
    v11_alert_cfg: JSON.stringify({
      telegramToken: "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345", telegramChatId: "12345",
      techKd60m: true, techMa20: false, techMa60: false, techDailyKd: false, quietEnabled: false
    }),
    v11_cloud_state: JSON.stringify({ stocks: [{ symbol: "2330", name: "台積電", market: "TW" }] })
  });
  await runScheduled({ STOCK_KV: kv });
  assert.equal(tgMessages.length, 1);
  assert.ok(tgMessages[0].includes("60分KD") && tgMessages[0].includes("2330"));
  assert.ok(!calledUrls.some((u) => u.includes("api.fugle.tw")), "60分KD 巡檢必須 0 耗富果");

  // 二次執行去重（0 重複推播、0 額外 KV 寫入）
  const putsBefore = kv.puts.filter((p) => p.k === "v11_kd60_alerted").length;
  fakeNow = Date.UTC(2026, 11, 16, 2, 17, 0);
  await runScheduled({ STOCK_KV: kv });
  assert.equal(tgMessages.length, 1, "同一根 60分K 不得重複推播");
  assert.equal(kv.puts.filter((p) => p.k === "v11_kd60_alerted").length, putsBefore);

  // 收盤僅開月線(20MA)（v4.99 收盤視窗調整為 13:45-14:15 TW）
  tgMessages = [];
  fakeNow = Date.UTC(2026, 11, 16, 5, 50, 0); // 13:50 TW
  const kvClose = makeKV({
    v11_alert_cfg: JSON.stringify({
      telegramToken: "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345", telegramChatId: "12345",
      dailyReport: false, techKd60m: false, techMa20: true, techMa60: false, techDailyKd: false
    }),
    v11_cloud_state: JSON.stringify({ stocks: [{ symbol: "2330", name: "台積電", market: "TW" }] })
  });
  await runScheduled({ STOCK_KV: kvClose });
  assert.equal(tgMessages.length, 1);
  assert.ok(tgMessages[0].includes("月線") && !tgMessages[0].includes("季線") && !tgMessages[0].includes("日KD"));
});

// =========================================================================
// CHECK 9: 經濟數據 TradingView 公布值整合檢查
// =========================================================================
await runTest("8. 經濟數據 TradingView 即時公布值整合存在性檢查", async () => {
  assert.ok(workerSrc.includes("economic-calendar.tradingview.com/events"), "worker.js 必須保留 TradingView 經濟日曆來源");
});

// =========================================================================
// CHECK 9: 正2 ETF 60分K < 10 / > 90 即時極值推播（每5分巡檢、去重、0耗富果、前端勾選列）
// =========================================================================
await runTest("9. 正2 ETF 60分K<10 / >90 即時極值推播與 KD 彈窗勾選選單", async () => {
  assert.ok(indexSrc.includes("kd-stk-alert-low10") && indexSrc.includes("kd-stk-alert-high90") && indexSrc.includes("kd-stk-alert-cross"), "KD 彈窗須具備個股 60分KD 通知勾選選單");

  tgMessages = []; calledUrls = [];
  // 10:07 TW (curMin=7, NOT in 15-min crossover window -> tests immediate 5-min extreme monitoring!)
  fakeNow = Date.UTC(2026, 11, 16, 2, 7, 0);
  activeLastClosedTs = Math.floor(Date.UTC(2026, 11, 16, 2, 0, 0) / 1000);
  const kvExt = makeKV({
    v11_alert_cfg: JSON.stringify({
      telegramToken: "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345", telegramChatId: "12345",
      techKd60m: false, // 即使關閉全域交叉通知，個股勾選 <10/>90 仍須獨立即時推播
      quietEnabled: false
    }),
    v11_cloud_state: JSON.stringify({
      stocks: [
        { symbol: "00631L", name: "元大台灣50正2", market: "TW", kd60Low10: true, kd60High90: false },
        { symbol: "00663L", name: "國泰臺灣加權正2", market: "TW", kd60Low10: false, kd60High90: true }
      ]
    })
  });
  await runScheduled({ STOCK_KV: kvExt });
  assert.equal(tgMessages.length, 1, "應發送 60分K 極值即時推播");
  assert.ok(tgMessages[0].includes("00631L") && tgMessages[0].includes("低於10"), "00631L K<10 應觸發超賣通知");
  assert.ok(tgMessages[0].includes("00663L") && tgMessages[0].includes("高於90"), "00663L K>90 應觸發超買通知");
  assert.ok(!calledUrls.some((u) => u.includes("api.fugle.tw")), "60分K 極值監控必須 0 耗富果");

  // 5 分鐘後同一根 K 棒不重複推播
  fakeNow = Date.UTC(2026, 11, 16, 2, 12, 0);
  await runScheduled({ STOCK_KV: kvExt });
  assert.equal(tgMessages.length, 1, "同一根 60分K 極值不得重複推播");
  console.log("   Sample 60m Extreme TG msg:\n" + tgMessages[0].split("\n").map((l) => "   | " + l).join("\n"));
});

// =========================================================================
// CHECK 10: 全推播改為嚴格勾選才通知（取消內建預設通知）
// =========================================================================
await runTest("10. 取消所有 Telegram 內建通知（預設全關、僅勾選項目才通知）", async () => {
  // 1) 前端 HTML 預設不可勾選任何通知，且需有到價與朱家泓獨立勾選框
  assert.ok(indexSrc.includes('id="alert-price-toggle"'), "須具備到價／停損／移動停利獨立勾選框");
  assert.ok(indexSrc.includes('id="alert-chu-toggle"'), "須具備朱家泓盤後雷達獨立勾選框");
  assert.ok(indexSrc.includes('id="alert-surge-input"') && indexSrc.includes('value="0"'), "急漲急跌預設應為 0（關閉）");
  for (const id of [
    "alert-price-toggle", "alert-chu-toggle", "alert-daily-report-toggle",
    "alert-econ-toggle", "alert-tech-kd60-toggle", "alert-tech-ma20-toggle",
    "alert-tech-ma60-toggle", "alert-tech-kd-daily-toggle", "kd-stk-alert-cross"
  ]) {
    const m = indexSrc.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`));
    assert.ok(m, `找不到 #${id}`);
    assert.ok(!/\bchecked\b/.test(m[0]), `#${id} 預設不得加上 checked 屬性`);
  }

  // 2) 後端 alert_status 在僅綁定 Token/ChatId（未勾選任何項目）時，8 項全 false、surgePct = 0
  const kvOptIn = makeKV({
    v11_alert_cfg: JSON.stringify({
      telegramToken: "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345",
      telegramChatId: "12345"
    }),
    v11_cloud_state: JSON.stringify({
      stocks: [
        { symbol: "2330", name: "台積電", market: "TW", targetPrice: 100, stopPrice: 9999, trailPct: 1 }
      ]
    })
  });
  const envOpt = { STOCK_KV: kvOptIn };
  // 先寫入 syncKey 以便查詢 alert_status
  await workerMod.fetch(new Request("https://example.com/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "alert_config", syncKey: "optkey1234" })
  }), envOpt, ctxBase);
  const stRes = await workerMod.fetch(new Request("https://example.com/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "alert_status", syncKey: "optkey1234" })
  }), envOpt, ctxBase);
  const st = await stRes.json();
  assert.equal(st.ok, true);
  assert.equal(st.surgePct, 0);
  for (const k of ["priceAlert", "chuAlert", "dailyReport", "econAlert", "techKd60m", "techMa20", "techMa60", "techDailyKd"]) {
    assert.equal(st[k], false, `預設 ${k} 必須為 false`);
  }

  // 3) 橫跨盤中（到價+60分KD）、收盤（日報+月/季/日KD）、盤後（朱家泓）全時段均應 0 通知
  tgMessages = [];
  activeLastClosedTs = Math.floor(Date.UTC(2026, 11, 16, 1, 0, 0) / 1000);
  fakeNow = Date.UTC(2026, 11, 16, 2, 2, 0); // 10:02 TW (盤中)
  await runScheduled(envOpt);
  fakeNow = Date.UTC(2026, 11, 16, 5, 50, 0); // 13:50 TW (收盤日報/技術面)
  await runScheduled(envOpt);
  fakeNow = Date.UTC(2026, 11, 16, 6, 40, 0); // 14:40 TW (朱家泓盤後掃描)
  await runScheduled(envOpt);
  assert.equal(tgMessages.length, 0, "未勾選任何通知時，所有時段均須發送 0 則 Telegram 通知");

  // 4) 勾選 priceAlert 後，盤中到價通知立即生效
  tgMessages = [];
  fakeNow = Date.UTC(2026, 11, 16, 2, 2, 0);
  const cfgObj = JSON.parse(await kvOptIn.get("v11_alert_cfg"));
  cfgObj.priceAlert = true;
  await kvOptIn.put("v11_alert_cfg", JSON.stringify(cfgObj));
  await runScheduled(envOpt);
  assert.equal(tgMessages.length, 1, "勾選 priceAlert 後應觸發到價／停損通知");
  assert.ok(tgMessages[0].includes("2330"));

  // 5) 全域 techKd60m=false 時，若單獨在個股 KD 彈窗勾選 kd60Cross=true，仍應單獨通知該股
  tgMessages = [];
  const kvSingleCross = makeKV({
    v11_alert_cfg: JSON.stringify({
      telegramToken: "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345",
      telegramChatId: "12345",
      techKd60m: false
    }),
    v11_cloud_state: JSON.stringify({
      stocks: [
        { symbol: "00631L", name: "元大台灣50正2", market: "TW", kd60Cross: false },
        { symbol: "2330", name: "台積電", market: "TW", kd60Cross: true }
      ]
    })
  });
  fakeNow = Date.UTC(2026, 11, 16, 2, 2, 0);
  await runScheduled({ STOCK_KV: kvSingleCross });
  assert.equal(tgMessages.length, 1, "個股單獨勾選 60分KD 交叉時應只通知該標的");
  assert.ok(tgMessages[0].includes("2330") && !tgMessages[0].includes("00631L"));
});

// =========================================================================
// CHECK 11: 親友端 guest=1 0耗富果 & IX0001 大盤 4 秒共用快取
// =========================================================================
await runTest("11. 親友端 guest=1 完全 0 耗富果＋大盤 IX0001 4 秒共用快取", async () => {
  fakeNow = Date.UTC(2026, 11, 17, 1, 30, 0); // 09:30 TW
  // 1) guest=1 大盤與自選 ETF 必須 0 耗富果
  calledUrls = [];
  await workerMod.fetch(new Request("https://example.com/?lane=market&us=^TWII&guest=1&nocache=1"), envBase, ctxBase);
  await workerMod.fetch(new Request("https://example.com/?lane=watchlist&tw=2330,00631L,00685L&guest=1&nocache=1"), envBase, ctxBase);
  assert.ok(!calledUrls.some((u) => u.includes("api.fugle.tw")), "親友模式 guest=1 必須完全 0 消耗富果 API");

  // 2) 自用模式大盤 IX0001 在 4 秒內共用記憶體快取，不重複扣富果額度
  fakeNow += 10000;
  calledUrls = [];
  const m1 = await (await workerMod.fetch(new Request("https://example.com/?lane=market&us=^TWII"), envBase, ctxBase)).json();
  assert.equal(m1.quotes["^TWII"].price, 37900);
  const fugleHits1 = calledUrls.filter((u) => u.includes("quote/IX0001")).length;
  assert.equal(fugleHits1, 1, "首次查大盤應命中富果 IX0001 一次");

  fakeNow += 2000; // 2 秒後（在 4 秒快取內）
  calledUrls = [];
  const m2 = await (await workerMod.fetch(new Request("https://example.com/?lane=market&us=^TWII"), envBase, ctxBase)).json();
  assert.equal(m2.quotes["^TWII"].price, 37900);
  const fugleHits2 = calledUrls.filter((u) => u.includes("quote/IX0001")).length;
  assert.equal(fugleHits2, 0, "4 秒內第二台裝置查大盤必須命中記憶體快取（0 耗富果）");
});

// =========================================================================
// CHECK 12: 個股獨立推播頻率（僅一次 / 每日一次 / 重複冷卻）
// =========================================================================
await runTest("12. 個股獨立推播頻率（once 改價解鎖 / daily 跨日重置 / repeat 依冷卻）", async () => {
  const mkState = (tpA = 10) => ({
    stocks: [
      { symbol: "2330", name: "台積電", market: "TW", targetPrice: tpA, alertRepeat: "once" },
      { symbol: "00663L", name: "國泰臺灣加權正2", market: "TW", targetPrice: 10, alertRepeat: "daily" },
      { symbol: "00631L", name: "元大台灣50正2", market: "TW", targetPrice: 10, alertRepeat: "repeat" }
    ]
  });
  const kv12 = makeKV({
    v11_alert_cfg: JSON.stringify({
      telegramToken: "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345",
      telegramChatId: "12345",
      priceAlert: true,
      cooldownMin: 60
    }),
    v11_cloud_state: JSON.stringify(mkState(10))
  });
  // 第 1 次（2026-12-17 09:30 TW 週四）：三檔皆超過目標價 10，皆應觸發
  fakeNow = Date.UTC(2026, 11, 17, 1, 30, 0);
  tgMessages = [];
  await runScheduled({ ...envBase, STOCK_KV: kv12 });
  assert.equal(tgMessages.length, 1, "首次觸發應推播 1 則彙整通知");
  assert.ok(tgMessages[0].includes("2330") && tgMessages[0].includes("00663L") && tgMessages[0].includes("00631L"), "首次三檔都應出現在通知內");

  // 第 2 次（30 分鐘後，未滿 60 分冷卻）：三檔皆不應重複觸發
  fakeNow += 30 * 60000;
  tgMessages = [];
  await runScheduled({ ...envBase, STOCK_KV: kv12 });
  assert.equal(tgMessages.length, 0, "冷卻期間三檔皆不得重複推播");

  // 第 3 次（再過 40 分鐘，總計 70 分鐘 > 60 分冷卻，同一天）：只有 repeat (00631L) 應再次觸發
  fakeNow += 40 * 60000;
  tgMessages = [];
  await runScheduled({ ...envBase, STOCK_KV: kv12 });
  assert.equal(tgMessages.length, 1, "超過冷卻後應只有 repeat 標的再次推播");
  assert.ok(tgMessages[0].includes("00631L"), "repeat 模式 (00631L) 應重複推播");
  assert.ok(!tgMessages[0].includes("2330"), "once 模式 (2330) 不得重複推播");
  assert.ok(!tgMessages[0].includes("00663L"), "daily 模式 (00663L) 同一天不得重複推播");

  // 第 4 次（隔天 2026-12-18 09:30 TW 週五）：daily (00663L) 與 repeat (00631L) 應觸發，once (2330) 仍鎖定
  fakeNow = Date.UTC(2026, 11, 18, 1, 30, 0);
  tgMessages = [];
  await runScheduled({ ...envBase, STOCK_KV: kv12 });
  assert.equal(tgMessages.length, 1, "隔天應推播 daily 與 repeat 標的");
  assert.ok(tgMessages[0].includes("00663L") && tgMessages[0].includes("00631L"), "隔天 daily 與 repeat 應觸發");
  assert.ok(!tgMessages[0].includes("2330"), "隔天 once 未改價前仍應保持鎖定");

  // 第 5 次（使用者修改 2330 目標價為 15）：once (2330) 應自動解鎖並推播一次
  await kv12.put("v11_cloud_state", JSON.stringify(mkState(15)));
  fakeNow += 10 * 60000;
  tgMessages = [];
  await runScheduled({ ...envBase, STOCK_KV: kv12 });
  assert.equal(tgMessages.length, 1, "修改目標價後 once 應解鎖並推播一次");
  assert.ok(tgMessages[0].includes("2330"), "改價後 2330 應觸發");
});

// =========================================================================
// CHECK 13: 台指期近月改以期交所官方 MIS 優先（含 4 秒共用快取＋異常自動熔斷切鉅亨網）
// =========================================================================
await runTest("13. 台指期近月改走期交所 MIS 優先（0耗富果＋4秒快取＋失敗自動切鉅亨網）", async () => {
  fakeNow = Date.UTC(2026, 11, 18, 1, 20, 0); // 09:20 TW 日盤
  failTaifex = false;
  calledUrls = [];
  const r1 = await workerMod.fetch(new Request("https://example.com/?lane=market&us=TXF&nocache=1"), envBase, ctxBase);
  const j1 = await r1.json();
  assert.equal(j1.quotes.TXF.price, 39120, "應取得期交所 MIS 即時價");
  assert.equal(j1.quotes.TXF.txfSrc, "taifex", "台指期主來源必須為 taifex");
  assert.ok(calledUrls.some((u) => u.includes("mis.taifex.com.tw")), "應優先查詢期交所 MIS");
  assert.ok(!calledUrls.some((u) => u.includes("futopt/intraday/quote")), "不可再呼叫收費的富果期權端點");

  // 2 秒後再查（在 4 秒共用快取內）：0 外網請求
  fakeNow += 2000;
  calledUrls = [];
  const r2 = await workerMod.fetch(new Request("https://example.com/?lane=market&us=TXF"), envBase, ctxBase);
  const j2 = await r2.json();
  assert.equal(j2.quotes.TXF.price, 39120);
  assert.equal(j2.quotes.TXF.txfSrc, "taifex");
  assert.equal(calledUrls.filter((u) => u.includes("mis.taifex.com.tw")).length, 0, "4 秒內應命中記憶體快取（0 重複打期交所）");

  // 期交所異常時：同次請求自動無縫降級鉅亨網，且觸發 3 分鐘熔斷不再卡等
  fakeNow += 6000;
  failTaifex = true;
  calledUrls = [];
  const r3 = await workerMod.fetch(new Request("https://example.com/?lane=market&us=TXF"), envBase, ctxBase);
  const j3 = await r3.json();
  assert.equal(j3.quotes.TXF.price, 39089, "期交所異常時應同次請求無縫切鉅亨網");
  assert.equal(j3.quotes.TXF.txfSrc, "cnyes");

  assert.equal(calledUrls.filter((u) => u.includes("ws.api.cnyes.com")).length, 1, "應與期交所並行一次抓取鉅亨網，不可序列二次重打");

  // 10 分鐘後（仍在 30 分鐘熔斷內）：直接走鉅亨網，不再反覆卡等期交所
  fakeNow += 10 * 60000;
  calledUrls = [];
  const r4 = await workerMod.fetch(new Request("https://example.com/?lane=market&us=TXF"), envBase, ctxBase);
  const j4 = await r4.json();
  assert.equal(j4.quotes.TXF.txfSrc, "cnyes");
  assert.equal(calledUrls.filter((u) => u.includes("mis.taifex.com.tw")).length, 0, "30 分鐘熔斷期間應直接走鉅亨網不卡等");
  failTaifex = false;
});

// =========================================================================
// CHECK 14: Home Assistant 期交所推送（txf_ha_push）0 KV 寫入＋30 秒新鮮度與逾時自動降級
// =========================================================================
await runTest("14. Home Assistant 期交所推送（txf_ha_push）0 KV 寫入＋新鮮度驗證與斷線自動備援", async () => {
  fakeNow = Date.UTC(2026, 11, 18, 2, 0, 0); // 10:00 TW 日盤
  let kvPutCount = 0;
  const kvHa = makeKV({});
  const origPut = kvHa.put.bind(kvHa);
  kvHa.put = async (k, v) => { if (k !== "v11_sync_key_hash") kvPutCount++; return origPut(k, v); };
  const envHa = { ...envBase, STOCK_KV: kvHa };

  // 1) 首次以正確 syncKey 推送 HA 期交所報價
  const pushReq = new Request("https://example.com/", {
    method: "POST",
    body: JSON.stringify({
      mode: "txf_ha_push",
      syncKey: "my-secret-sync-key",
      price: 39250,
      change: 713,
      pct: 1.85,
      high: 39300,
      low: 38600,
      sessionTag: "日盤",
      mktTs: Math.floor(fakeNow / 1000)
    })
  });
  const pushResp = await (await workerMod.fetch(pushReq, envHa, ctxBase)).json();
  assert.equal(pushResp.ok, true, "正確 syncKey 應接受 HA 推送");
  assert.equal(pushResp.txfSrc, "taifex_ha");
  assert.equal(kvPutCount, 0, "HA 推送必須 0 KV 寫入（避免超過免費 1,000 次/天額度）");

  // 2) 錯誤 syncKey 必須被拒絕
  const badReq = new Request("https://example.com/", {
    method: "POST",
    body: JSON.stringify({ mode: "txf_ha_push", syncKey: "wrong-key", price: 12345 })
  });
  const badResp = await (await workerMod.fetch(badReq, envHa, ctxBase)).json();
  assert.equal(badResp.ok, false, "錯誤 syncKey 必須拒絕寫入");

  // 3) 10 秒內查詢 lane=market&us=TXF 應直接回傳 taifex_ha（0 外網請求）
  fakeNow += 10000;
  calledUrls = [];
  const q1 = await (await workerMod.fetch(new Request("https://example.com/?lane=market&us=TXF&nocache=1"), envHa, ctxBase)).json();
  assert.equal(q1.quotes.TXF.price, 39250, "應優先採用 HA 推送的期交所秒級價");
  assert.equal(q1.quotes.TXF.txfSrc, "taifex_ha");
  assert.equal(calledUrls.length, 0, "命中新鮮 HA 報價時應 0 外網請求");

  // 4) 超過 30 秒未更新（模擬家裡斷線）：自動無縫退回原本備援不卡住
  fakeNow += 30000;
  failTaifex = true;
  calledUrls = [];
  const q2 = await (await workerMod.fetch(new Request("https://example.com/?lane=market&us=TXF"), envHa, ctxBase)).json();
  assert.equal(q2.quotes.TXF.txfSrc, "cnyes", "HA 超過 30 秒無更新應自動降級鉅亨網");
  failTaifex = false;
});


// =========================================================================
// CHECK 15: 起漲點推薦雷達 v5.10（1年日K＋季線多頭＋Stage2＋60日新高＋月營收YoY＋合約負債）
// =========================================================================
await runTest("15. 起漲點推薦雷達 v5.10（Stage 2＋60日新高＋月營收YoY＋合約負債創高＋空頭衰退懲罰）", async () => {
  calledUrls = [];
  const r = await workerMod.fetch(new Request("https://example.com/?mode=breakout_scan&syms=2330,2609&refresh=1"), envBase, ctxBase);
  const j = await r.json();
  assert.equal(j.ok, true);
  assert.equal(j.version, "v5.10");
  assert.equal(j.marketBull60, true, "大盤站上季線且上揚應判定 marketBull60=true");
  assert.equal(j.hasRevenue, true, "應成功載入全市場月營收 YoY");
  assert.equal(j.hasContractLiab, true, "應成功載入 FinMind 合約負債");
  assert.ok(!calledUrls.some((u) => u.includes("api.fugle.tw")), "起漲點雷達必須 0 耗富果");

  const s2330 = j.items.find((x) => x.sym === "2330");
  const s2609 = j.items.find((x) => x.sym === "2609");
  assert.ok(s2330 && s2609, "應同時回傳 2330 與 2609");
  assert.equal(s2330.isStage2, true);
  assert.equal(s2330.breakHigh60, true);
  assert.equal(s2330.revYoy, 32.5);
  assert.equal(s2330.cl4qHigh, true, "2330 合約負債應判定創近 4 季新高");
  assert.ok(s2330.tags.some((t) => t.includes("營收年增")), "2330 應含營收年增標籤");
  assert.ok(s2330.tags.includes("合約負債創高"), "2330 應含合約負債創高標籤");
  assert.ok(s2330.score >= 85, `2330 疊加基本面後應達高分 (>=85)，實際=${s2330.score}`);

  assert.equal(s2609.isStage2, false);
  assert.equal(s2609.revYoy, -24.0);
  assert.equal(s2609.cl4qHigh, false, "無合約負債資料時不應誤判");
  assert.ok(s2609.tags.includes("季線偏空") && s2609.tags.some((t) => t.includes("營收衰退")), "2609 應同時標註季線偏空與營收衰退");
  assert.ok(s2609.score < 50 && s2330.score - s2609.score >= 45, `基本面衰退＋空頭反彈分數應遠低於真起漲股（2330=${s2330.score}, 2609=${s2609.score}）`);
});

// =========================================================================
// CHECK 16: 網路聲量 ＆ 市場多空情緒引擎 v5.01（否定反轉＋噓爆＋貝氏平滑＋淨化話題＋官方PC＋廣度＋綜合溫度計）
// =========================================================================
await runTest("16. 網路聲量＆市場多空情緒引擎 v5.01（否定反轉／貝氏平滑／官方P/C／市場廣度／綜合溫度計／背離警戒）", async () => {
  const r = await workerMod.fetch(new Request("https://example.com/?mode=full&nocache=1"), envBase, ctxBase);
  const j = await r.json();
  const st = j.sentiment;
  assert.ok(st && typeof st === "object", "應回傳 sentiment 物件");

  // 1) PTT＋社群：過濾 #THREADS/#DCARD、歸併 2330->台積電 / NVDA->輝達、抓取 00981A 與記憶體、貝氏平滑無極端 0%/100%
  assert.ok(!st.hotTopics.includes("THREADS") && !st.hotTopics.includes("DCARD"), "熱門話題不得包含 THREADS/DCARD 雜詞");
  assert.ok(st.hotTopics.includes("台積電"), "2330 與台積電應歸併為台積電");
  assert.ok(st.hotTopics.includes("輝達"), "NVDA 與輝達應歸併為輝達");
  assert.ok(st.hotTopics.includes("00981A") || st.hotTopics.includes("記憶體"), "應能動態捕捉 00981A 或記憶體等新主題");
  assert.equal(st.sampleCount, 6, "應統計 5 篇 PTT + 1 篇社群 RSS = 6 篇");
  assert.ok(st.matchedCount >= 4 && st.neutralCount >= 1, `應正確拆出命中(${st.matchedCount})與中性(${st.neutralCount})篇數`);
  assert.ok(st.bullPct > 10 && st.bullPct < 90, `貝氏平滑＋否定反轉＋噓爆後不應落入極端 0/100（實際=${st.bullPct}%）`);

  // 2) 期交所官方 OpenAPI P/C Ratio（含日增減與日期）
  assert.equal(st.pcRatio, 88.5);
  assert.equal(st.pcRatioChange, -7.9);
  assert.equal(st.pcDate, "2026-12-17");
  assert.equal(st.pcSource, "期交所OpenAPI");

  // 3) 小台/微台散戶多空比（含日期與來源）
  assert.equal(st.retailRatio, 16);
  assert.equal(st.microRetailRatio, 15);
  assert.equal(st.retailSource, "期交所OpenAPI");

  // 4) 台股市場廣度（0 額外請求）
  assert.ok(st.breadth && st.breadth.up === 80 && st.breadth.down === 180, "市場廣度應正確統計 80 漲 / 180 跌");
  assert.equal(st.breadth.limitUp, 1);
  assert.equal(st.breadth.limitDown, 1);

  // 5) CNN 歷史變化＋Crypto 24H
  assert.equal(st.cnnScore, 42);
  assert.equal(st.cnnPrevClose, 38);
  assert.equal(st.cnnDelta1d, 4.4);
  assert.equal(st.cnnDelta1w, -7.6);
  assert.equal(st.cryptoScore, 58);
  assert.equal(st.cryptoDelta1d, 6);
  assert.equal(st.cryptoDelta7d, 13);

  // 6) 綜合情緒溫度計＋高檔誘多背離警戒（散戶 +15.5% 追多但 P/C 88.5% 且廣度 30.8% 偏弱）
  assert.ok(st.composite && typeof st.composite.score === "number" && st.composite.factors.length >= 5, "應產出 5+ 因子綜合情緒溫度計");
  assert.ok(st.composite.alerts.some((a) => a.type === "overheat_divergence"), "散戶大追多但 P/C 與廣度偏弱時應觸發高檔誘多背離警戒");

  // 7) 前端應含反指標徽章、綜合溫度計、4 顆情緒歷史圖頁籤與每日快照載入器
  assert.ok(indexSrc.includes("反指標") && indexSrc.includes("台股綜合情緒溫度計") && indexSrc.includes("loadSentimentDailySnapshot"), "index.html 須包含新版情緒 UI 與快照載入器");
  assert.ok(indexSrc.includes('data-chart-metric="sentimentComposite"') && indexSrc.includes('data-chart-metric="pcRatio"'), "趨勢圖須新增情緒歷史頁籤");
});

// =========================================================================
// CHECK 17: 重要經濟數據 v5.02（PCE/GDP/ADP/時薪全匹配＋驚喜判讀）＆ 科技供應鏈 v2.0 UI
// =========================================================================
await runTest("17. 重要經濟數據 v5.02（TradingView PCE/GDP/ADP/時薪公布值＋驚喜判讀）＆ 科技供應鏈 UI", async () => {
  const r = await workerMod.fetch(new Request("https://example.com/?mode=full&nocache=1"), envBase, ctxBase);
  const j = await r.json();
  const cal = j.calendar || [];
  assert.ok(cal.length >= 4, `應解析至少 4 組經濟數據，實際=${cal.length}`);

  const pce = cal.find((e) => e.family === "pce");
  assert.ok(pce, "應正確匹配 TradingView PCE (無斜線 YoY)");
  assert.ok(pce.metrics && pce.metrics.some((m) => m.label === "核心 PCE 年增" && m.actual === "2.9%"), "核心 PCE 年增應取得公布值 2.9%");
  assert.ok(pce.metrics.some((m) => m.label === "整體 PCE 年增" && m.actual === "2.5%"), "整體 PCE 年增應取得公布值 2.5%");
  assert.ok(pce.surprise && pce.surprise.tag.includes("偏鷹"), "核心 PCE 2.9% 高於預期 2.8% 應判定偏鷹");

  const gdp = cal.find((e) => e.family === "gdp");
  assert.ok(gdp && gdp.actual.includes("3.1%"), "應正確匹配 TradingView GDP Growth Rate QoQ Adv");
  assert.ok(gdp.surprise && gdp.surprise.tag.includes("優於預期"), "GDP 3.1% > 2.6% 應判定優於預期");

  const adp = cal.find((e) => e.family === "adp");
  assert.ok(adp && adp.actual.includes("165K"), "應正確匹配 TradingView ADP Employment Change");

  const nfp = cal.find((e) => e.family === "nfp");
  assert.ok(nfp && nfp.metrics && nfp.metrics.some((m) => m.label === "平均時薪月增" && m.actual === "0.2%"), "應正確匹配 TradingView Average Hourly Earnings MoM");

  assert.ok(indexSrc.includes("loadEconCalendarWarehouse") && indexSrc.includes("renderFredMacroBar") && indexSrc.includes("evalClientEconSurprise"), "index.html 須含 FRED 總經條與驚喜判讀");
  assert.ok(indexSrc.includes("data-tt-giant") && indexSrc.includes("data-tt-sec") && indexSrc.includes("data-tt-val"), "index.html 須含 15 巨頭快選、10 大次產業展開抽屜與一鍵估值連動");
});


// =========================================================================
// CHECK 18: 正2 高勝率當沖戰法 v5.03＋逐檔即時 Telegram 買賣通知＋趨勢＆估值獨立分頁 v19.20
// =========================================================================
await runTest("18. 正2 高勝率當沖引擎、逐檔即時TG買賣推播與趨勢＆估值獨立分頁 (v19.20 / v5.03)", async () => {
  // 1) 前端結構檢查：科技供應鏈與三維共振獨立分頁 (macro)，正2當沖戰情室在正2專區 (strategy) 且預設不勾選任何通知
  assert.ok(indexSrc.includes('id="sec-tech-trends" data-ws-group="macro"'), "科技業產業趨勢須移至獨立分頁 data-ws-group=macro");
  assert.ok(indexSrc.includes('id="sec-index-valuation" data-ws-group="macro"'), "三維共振估值須移至獨立分頁 data-ws-group=macro");
  assert.ok(indexSrc.includes('data-ws-tab="macro"') && indexSrc.includes("趨勢＆估值"), "頂部與底部導覽列須新增獨立「趨勢＆估值」分頁");
  assert.ok(indexSrc.includes('id="sec-pos2-daytrade" data-ws-group="strategy"'), "正2高勝率當沖戰情室須位於正2專區 (strategy)");
  for (const id of ["pos2-dt-alert-toggle", "pos2-dt-sym-00631L", "pos2-dt-sym-00663L", "pos2-dt-sym-00675L", "pos2-dt-sym-00685L", "alert-pos2-dt-toggle"]) {
    const m = indexSrc.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`));
    assert.ok(m, `找不到 #${id}`);
    assert.ok(!/\bchecked\b/.test(m[0]), `#${id} 預設不得勾選`);
  }

  // 2) GET ?mode=pos2_daytrade 應回傳 4 檔正2完整指標、評分、防守價位與近5日回測，且 0 耗富果
  pos2DtPhase = "buy";
  fakeNow = Date.UTC(2026, 11, 16, 1, 50, 0); // 09:50 TW
  const calledBefore = calledUrls.length;
  const rDt = await workerMod.fetch(new Request("https://example.com/?mode=pos2_daytrade&nocache=1"), envBase, ctxBase);
  const jDt = await rDt.json();
  assert.equal(jDt.ok, true, "pos2_daytrade 應回傳 ok=true");
  assert.equal(jDt.items.length, 4, "預設應回傳 4 檔正2 (00631L/00663L/00675L/00685L)");
  const it00631 = jDt.items.find((x) => x.sym === "00631L");
  assert.ok(it00631 && it00631.score >= 75 && it00631.signal === "BUY", `00631L 突破盤應判定 BUY (>=75分)，實際=${it00631 && it00631.signal}/${it00631 && it00631.score}`);
  assert.ok(it00631.vwap > 0 && it00631.orbHigh > 0 && it00631.stopLoss > 0 && it00631.tp1 > it00631.price, "應計算完整 VWAP/ORB/停損/停利價位");
  assert.ok(!calledUrls.slice(calledBefore).some((u) => u.includes("api.fugle.tw")), "正2當沖掃描須 0 耗富果額度");

  // 3) alert_config / alert_status 逐檔選擇持久化與白名單過濾
  const kvPos2 = makeKV({
    v11_alert_cfg: JSON.stringify({
      telegramToken: "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345",
      telegramChatId: "12345"
    })
  });
  const envPos2 = { STOCK_KV: kvPos2 };
  await workerMod.fetch(new Request("https://example.com/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mode: "alert_config",
      syncKey: "pos2key123",
      pos2DayTradeAlert: true,
      pos2DayTradeSyms: ["00631L", "INVALID999", "00631L"]
    })
  }), envPos2, ctxBase);
  const stResp = await workerMod.fetch(new Request("https://example.com/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "alert_status", syncKey: "pos2key123" })
  }), envPos2, ctxBase);
  const stJ = await stResp.json();
  assert.equal(stJ.pos2DayTradeAlert, true);
  assert.deepEqual(stJ.pos2DayTradeSyms, ["00631L"], "pos2DayTradeSyms 應過濾無效代碼並去重");

  // 4) 盤中 scheduled() 應僅對勾選的 00631L 發送買進通知（絕不通知未勾選的 00663L），隨後拉高回落觸發移動停利賣出通知
  tgMessages = [];
  pos2DtPhase = "buy";
  fakeNow = Date.UTC(2026, 11, 16, 1, 50, 0); // 09:50 TW
  await runScheduled(envPos2);
  const buyAlerts = tgMessages.filter((m) => m.includes("正2 當沖買進訊號"));
  assert.equal(buyAlerts.length, 1, "勾選 00631L 達買進條件時應推播 1 則正2當沖買進通知");
  assert.ok(buyAlerts[0].includes("00631L") && !buyAlerts[0].includes("00663L"), "僅可通知使用者勾選的 00631L，不可包含未勾選的 00663L");

  // 再次同一分鐘巡檢不重複洗版，切到 tp_exit 拉高回落後應觸發賣出通知
  tgMessages = [];
  pos2DtPhase = "tp_exit";
  fakeNow = Date.UTC(2026, 11, 16, 2, 10, 0); // 10:10 TW
  await runScheduled(envPos2);
  const sellAlerts = tgMessages.filter((m) => m.includes("正2 當沖賣出訊號"));
  assert.equal(sellAlerts.length, 1, "持有多單拉高後自高點回落應推播 1 則正2當沖賣出通知");
  assert.ok(sellAlerts[0].includes("00631L") && sellAlerts[0].includes("移動停利"), "賣出通知須註明 00631L 與移動停利鎖利");
});

Date.now = origNow;
globalThis.fetch = origFetch;
console.log(`\n🎉 回歸測試全數通過（${passed}/18 項）！可安心打包部署。`);