#!/usr/bin/env node
/**
 * 起漲點自動模擬買賣引擎（sim-v3.0：台股實戰量化完整版）
 * 每日於 GitHub Actions 盤後掃描（scripts/scan_all_breakout.mjs）後自動執行。
 *
 * 核心特色：
 * 1) T 日盤後排單 pendingBuys（空位 + 3 檔備取）→ T+1 09:05 由 HA Green 以委賣一檔實價進場
 * 2) 除權息防誤殺＋股利自動入帳（串接證交所／櫃買官方除權息預告表，等額調整停損／高點並入帳現金）
 * 3) 時間停損／殭屍股換股（持有滿 10 交易日且報酬 < +3% 自動換股釋放資金）
 * 4) 大盤破月線自動收緊移動停利（-8% → -5%）＋ 單一產業最多 2 檔分散風控
 * 5) MFE／MAE 交易健檢（每筆持股與已實現交易追蹤最大順風浮盈與最大逆風回撤）
 */

import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const BREAKOUT_PATH = path.join(ROOT, "data", "breakout_all.json");
const PORTFOLIO_PATH = path.join(ROOT, "data", "sim_portfolio.json");
const UA = "Mozilla/5.0 (compatible; Google-Agent; +https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent)";

const DEFAULT_CONFIG = {
  unlimitedCapital: true,
  ignoreMarketFilter: true,
  fixedLotsPerTrade: 1,
  baseCapital: 0,
  lotSize: 1000,
  maxPositions: 0,
  positionPct: 0.20,
  singleLotMaxPct: 0,
  feeRate: 0.001425,
  feeDiscount: 0.28,
  minFee: 20,
  taxRate: 0.003,
  dayTradeTaxRate: 0.0015,
  minScore: 80,
  wave2MinScore: 75,
  hardStopPct: 0.07,
  minStopPct: 0.03,
  trailTriggerPct: 0.10,
  trailDropPct: 0.08,
  bearTrailDropPct: 0.05,
  entryMode: "intraday_breakout",
  maxGapUpPct: 0.04,
  maxGapDownPct: -0.05,
  backupSlots: 3,
  tPlusOneSellOnly: false,
  timeStopDays: 10,
  timeStopMinReturnPct: 3.0,
  maxPerIndustry: 0,
  intradayWatchlistSize: 35,
  intradayMinScore: 70,
  intradayWave2MinScore: 65,
  intradayMinEstVolRatio: 1.5,
  intradayMinCumVol: 50,
  intradayMinCumTurnover: 10000000,
  intradayMaxChasePct: 0.06,
  intradayEntryStart: 905,
  intradayEntryEnd: 1320,
};

const INDUSTRY_MAP = {
  "01": "水泥工業", "02": "食品工業", "03": "塑膠工業", "04": "紡織纖維",
  "05": "電機機械", "06": "電器電纜", "08": "玻璃陶瓷", "09": "造紙工業",
  "10": "鋼鐵工業", "11": "橡膠工業", "12": "汽車工業", "14": "建材營造",
  "15": "航運業", "16": "觀光餐旅", "17": "金融保險", "18": "貿易百貨",
  "20": "其他", "21": "化學工業", "22": "生技醫療", "23": "油電燃氣",
  "24": "半導體業", "25": "電腦及週邊", "26": "光電業", "27": "通信網路",
  "28": "電子零組件", "29": "電子通路", "30": "資訊服務", "31": "其他電子",
  "32": "文化創意", "33": "農業科技", "34": "電子商務", "35": "綠能環保",
  "36": "數位雲端", "37": "運動休閒", "38": "居家生活",
};

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function calcFee(amount, cfg) {
  return Math.max(cfg.minFee, Math.round(amount * cfg.feeRate * cfg.feeDiscount));
}

function calcTax(amount, cfg, isDayTrade = false) {
  const rate = isDayTrade ? (cfg.dayTradeTaxRate ?? 0.0015) : (cfg.taxRate ?? 0.003);
  return Math.round(amount * rate);
}

function rocToIsoDate(rocStr) {
  const s = String(rocStr || "").replace(/\D/g, "");
  if (s.length !== 7) return null;
  const y = Number(s.slice(0, 3)) + 1911;
  const m = s.slice(3, 5);
  const d = s.slice(5, 7);
  if (y < 2000 || y > 2100) return null;
  return `${y}-${m}-${d}`;
}

function getTaipeiDateFromIso(isoStr) {
  const d = isoStr ? new Date(isoStr) : new Date();
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const get = (t) => parts.find((x) => x.type === t)?.value || "00";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

async function fetchJsonSafe(url, timeoutMs = 8000) {
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  }
}

async function fetchIndustryMap() {
  const map = new Map();
  const [twse, tpex] = await Promise.all([
    fetchJsonSafe("https://openapi.twse.com.tw/v1/opendata/t187ap03_L"),
    fetchJsonSafe("https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O"),
  ]);
  if (Array.isArray(twse)) {
    for (const r of twse) {
      const sym = String(r["公司代號"] || "").trim();
      const code = String(r["產業別"] || "").trim().padStart(2, "0");
      if (sym) map.set(sym, INDUSTRY_MAP[code] || `產業${code}`);
    }
  }
  if (Array.isArray(tpex)) {
    for (const r of tpex) {
      const sym = String(r["SecuritiesCompanyCode"] || "").trim();
      const code = String(r["SecuritiesIndustryCode"] || "").trim().padStart(2, "0");
      if (sym && !map.has(sym)) map.set(sym, INDUSTRY_MAP[code] || `產業${code}`);
    }
  }
  return map;
}

async function fetchExDividendMap(targetDate) {
  const map = new Map();
  const [twse, tpex] = await Promise.all([
    fetchJsonSafe("https://openapi.twse.com.tw/v1/exchangeReport/TWT48U_ALL"),
    fetchJsonSafe("https://www.tpex.org.tw/openapi/v1/tpex_exright_prepost"),
  ]);
  if (Array.isArray(twse)) {
    for (const r of twse) {
      const iso = rocToIsoDate(r.Date);
      if (iso !== targetDate) continue;
      const sym = String(r.Code || "").trim();
      const cashDiv = Number(r.CashDividend) || 0;
      const stockRatio = Number(r.StockDividendRatio) || 0;
      if (sym && (cashDiv > 0 || stockRatio > 0)) {
        map.set(sym, { date: iso, cashDiv: round2(cashDiv), stockRatio });
      }
    }
  }
  if (Array.isArray(tpex)) {
    for (const r of tpex) {
      const iso = rocToIsoDate(r.ExRrightsExDividendDate);
      if (iso !== targetDate) continue;
      const sym = String(r.SecuritiesCompanyCode || "").trim();
      const cashDiv = Number(r.CashDividend || r.CashDividendPerShare || 0) || 0;
      const stockRatio = Number(r.StockDividendRatio || 0) || 0;
      if (sym && (cashDiv > 0 || stockRatio > 0) && !map.has(sym)) {
        map.set(sym, { date: iso, cashDiv: round2(cashDiv), stockRatio });
      }
    }
  }
  return map;
}

async function fetchYahooLatestClose(sym, market) {
  const suffixes = market === "上櫃" ? [".TWO", ".TW"] : [".TW", ".TWO"];
  for (const sfx of suffixes) {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym + sfx)}?range=5d&interval=1d`;
    const json = await fetchJsonSafe(url, 8000);
    const result = json?.chart?.result?.[0];
    const closes = (result?.indicators?.quote?.[0]?.close || []).filter((v) => typeof v === "number" && v > 0);
    if (closes.length > 0) return round2(closes[closes.length - 1]);
    const metaPrice = result?.meta?.regularMarketPrice;
    if (typeof metaPrice === "number" && metaPrice > 0) return round2(metaPrice);
  }
  return null;
}

function hasWarning(item) {
  if (!item) return true;
  if (item.warning) return true;
  const tags = Array.isArray(item.tags) ? item.tags : [];
  return tags.some((t) => String(t).includes("⚠"));
}

function clampStopLoss(entryPrice, rawStop, cfg) {
  const minStop = round2(entryPrice * (1 - cfg.hardStopPct));
  const maxStop = round2(entryPrice * (1 - cfg.minStopPct));
  const cand = Number(rawStop) > 0 ? Number(rawStop) : minStop;
  return round2(Math.min(maxStop, Math.max(minStop, cand)));
}

function loadOrInitPortfolio(tradeDate, twiiClose) {
  if (fs.existsSync(PORTFOLIO_PATH)) {
    try {
      const raw = JSON.parse(fs.readFileSync(PORTFOLIO_PATH, "utf8"));
      if (raw && raw.config && Array.isArray(raw.positions) && Array.isArray(raw.trades)) {
        const fromV2 = raw.version !== "sim-v3.0";
        const prevIgnore = raw.config.ignoreMarketFilter;
        const resolvedIgnore = prevIgnore !== undefined ? Boolean(prevIgnore) : Boolean(DEFAULT_CONFIG.ignoreMarketFilter);
        return {
          ...raw,
          version: "sim-v3.0",
          config: {
            ...DEFAULT_CONFIG,
            ...raw.config,
            ignoreMarketFilter: resolvedIgnore,
            entryMode: "intraday_breakout",
            tPlusOneSellOnly: fromV2 ? false : Boolean(raw.config.tPlusOneSellOnly),
          },
          pendingBuys: Array.isArray(raw.pendingBuys) ? raw.pendingBuys : [],
          intradayWatchlist: Array.isArray(raw.intradayWatchlist) ? raw.intradayWatchlist : [],
          skippedToday: Array.isArray(raw.skippedToday) ? raw.skippedToday : [],
          equityCurve: Array.isArray(raw.equityCurve) ? raw.equityCurve : [],
          _filterJustUnlocked: !prevIgnore && resolvedIgnore,
        };
      }
    } catch (err) {
      console.warn("[sim] 讀取既有 sim_portfolio.json 失敗，將重新初始化：", err.message);
    }
  }
  return {
    ok: true,
    version: "sim-v3.2",
    createdDate: tradeDate,
    lastRunDate: null,
    updated: new Date().toISOString(),
    baseTwii: twiiClose || null,
    config: { ...DEFAULT_CONFIG },
    cash: 0,
    peakInvested: 0,
    positions: [],
    pendingBuys: [],
    trades: [],
    skippedToday: [],
    equityCurve: [],
    summary: {},
    marketBull20: false,
    marketAllowNewBuy: false,
    marketStatusText: "",
  };
}

function computeSummary(portfolio, twiiClose) {
  const cfg = portfolio.config;
  const unlimited = Boolean(cfg.unlimitedCapital);
  const marketValue = portfolio.positions.reduce(
    (sum, p) => sum + (Number(p.currentPrice) || Number(p.entryPrice)) * (Number(p.shares) || 0),
    0
  );
  const investedCost = round2(
    portfolio.positions.reduce((sum, p) => sum + (Number(p.totalCost) || (Number(p.entryPrice) * Number(p.shares || 0))), 0)
  );
  const buyTrades = portfolio.trades.filter((t) => t.action === "BUY");
  const cumulativeInvested = round2(buyTrades.reduce((s, t) => s + (Number(t.netAmount) || 0), 0));
  const peakInvested = round2(Math.max(Number(portfolio.peakInvested) || 0, investedCost));
  portfolio.peakInvested = peakInvested;

  const sellTrades = portfolio.trades.filter((t) => t.action === "SELL");
  const divTrades = portfolio.trades.filter((t) => t.action === "DIVIDEND");
  const totalDividends = round2(divTrades.reduce((s, t) => s + (Number(t.netAmount) || 0), 0));
  const realizedPnl = round2(sellTrades.reduce((s, t) => s + (Number(t.pnl) || 0), 0) + totalDividends);
  const unrealizedPnl = round2(
    portfolio.positions.reduce((s, p) => s + (Number(p.unrealizedPnl) || 0), 0)
  );

  let totalEquity, totalPnl, totalReturnPct;
  if (unlimited) {
    totalEquity = round2(marketValue);
    totalPnl = round2(realizedPnl + unrealizedPnl);
    const returnBase = peakInvested > 0 ? peakInvested : (investedCost > 0 ? investedCost : cumulativeInvested);
    totalReturnPct = returnBase > 0 ? round2((totalPnl / returnBase) * 100) : 0;
  } else {
    totalEquity = round2(portfolio.cash + marketValue);
    totalPnl = round2(totalEquity - cfg.baseCapital);
    totalReturnPct = cfg.baseCapital > 0 ? round2((totalPnl / cfg.baseCapital) * 100) : 0;
  }

  const winCount = sellTrades.filter((t) => (Number(t.pnl) || 0) > 0).length;
  const lossCount = sellTrades.filter((t) => (Number(t.pnl) || 0) <= 0).length;
  const winRate = sellTrades.length > 0 ? round2((winCount / sellTrades.length) * 100) : null;

  const grossProfit = sellTrades.filter((t) => t.pnl > 0).reduce((s, t) => s + t.pnl, 0);
  const grossLoss = Math.abs(sellTrades.filter((t) => t.pnl <= 0).reduce((s, t) => s + t.pnl, 0));
  const profitFactor = grossLoss > 0 ? round2(grossProfit / grossLoss) : (grossProfit > 0 ? 99.99 : null);

  const mfeVals = sellTrades.map((t) => Number(t.mfePct)).filter((v) => Number.isFinite(v));
  const maeVals = sellTrades.map((t) => Number(t.maePct)).filter((v) => Number.isFinite(v));
  const avgMfePct = mfeVals.length ? round2(mfeVals.reduce((a, b) => a + b, 0) / mfeVals.length) : null;
  const avgMaePct = maeVals.length ? round2(maeVals.reduce((a, b) => a + b, 0) / maeVals.length) : null;

  let maxDd = 0;
  if (unlimited) {
    let peakNav = 100;
    for (const pt of portfolio.equityCurve) {
      const nav = 100 + (Number(pt.returnPct) || 0);
      if (nav > peakNav) peakNav = nav;
      if (peakNav > 0) {
        const dd = ((nav - peakNav) / peakNav) * 100;
        if (dd < maxDd) maxDd = dd;
      }
    }
  } else {
    let peak = cfg.baseCapital;
    for (const pt of portfolio.equityCurve) {
      if (pt.equity > peak) peak = pt.equity;
      if (peak > 0) {
        const dd = ((pt.equity - peak) / peak) * 100;
        if (dd < maxDd) maxDd = dd;
      }
    }
  }
  const twiiReturnPct =
    portfolio.baseTwii && twiiClose
      ? round2(((twiiClose - portfolio.baseTwii) / portfolio.baseTwii) * 100)
      : 0;

  const activeTrailDropPct = portfolio.marketBull20 === false ? cfg.bearTrailDropPct : cfg.trailDropPct;

  return {
    unlimitedCapital: unlimited,
    baseCapital: unlimited ? 0 : cfg.baseCapital,
    cash: unlimited ? 0 : round2(portfolio.cash),
    investedCost,
    peakInvested,
    cumulativeInvested,
    marketValue: round2(marketValue),
    totalEquity,
    totalPnl,
    totalReturnPct,
    realizedPnl,
    unrealizedPnl,
    totalDividends,
    positionCount: portfolio.positions.length,
    maxPositions: cfg.maxPositions,
    pendingBuyCount: (portfolio.pendingBuys || []).length,
    closedTrades: sellTrades.length,
    winCount,
    lossCount,
    winRate,
    profitFactor,
    avgMfePct,
    avgMaePct,
    activeTrailDropPct: round2(activeTrailDropPct * 100),
    maxDrawdownPct: round2(maxDd),
    twiiReturnPct,
  };
}

async function main() {
  if (!fs.existsSync(BREAKOUT_PATH)) {
    console.error("[sim] 找不到 data/breakout_all.json，跳過模擬交易。");
    process.exit(0);
  }

  const breakout = JSON.parse(fs.readFileSync(BREAKOUT_PATH, "utf8"));
  const items = Array.isArray(breakout.items) ? breakout.items : [];
  const rawTradeDate = (typeof breakout.tradeDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(breakout.tradeDate))
    ? breakout.tradeDate
    : getTaipeiDateFromIso(breakout.updated);
  const tradeDate = rawTradeDate;
  const twiiClose = Number(breakout.twiiClose) || null;
  const marketBull20 = breakout.marketBull20 !== false;

  const portfolio = loadOrInitPortfolio(tradeDate, twiiClose);
  const filterJustUnlocked = Boolean(portfolio._filterJustUnlocked);
  delete portfolio._filterJustUnlocked;
  if (!portfolio.baseTwii && twiiClose) portfolio.baseTwii = twiiClose;
  portfolio.twiiMa20 = Number(breakout.twiiMa20) || portfolio.twiiMa20 || null;
  portfolio.twiiMa60 = Number(breakout.twiiMa60) || portfolio.twiiMa60 || null;
  portfolio.marketBull20 = marketBull20;
  portfolio.marketBull60 = breakout.marketBull60 !== false;
  const cfg = portfolio.config;
  const ignoreMarketFilter = Boolean(cfg.ignoreMarketFilter);
  const marketAllowNewBuy = ignoreMarketFilter || (marketBull20 && breakout.marketBull60 !== false);
  const alreadyRanToday = portfolio.lastRunDate === tradeDate;
  const activeTrailDrop = marketBull20 ? cfg.trailDropPct : cfg.bearTrailDropPct;

  // 取得官方產業別與今日除權息資料（支援測試環境以 data/mock_exdiv.json 覆寫）
  const mockExPath = path.join(ROOT, "data", "mock_exdiv.json");
  const mockIndPath = path.join(ROOT, "data", "mock_industry.json");
  const [industryMap, exDivMap] = await Promise.all([
    fs.existsSync(mockIndPath)
      ? Promise.resolve(new Map(Object.entries(JSON.parse(fs.readFileSync(mockIndPath, "utf8")))))
      : fetchIndustryMap(),
    fs.existsSync(mockExPath)
      ? Promise.resolve(new Map(Object.entries(JSON.parse(fs.readFileSync(mockExPath, "utf8")))))
      : fetchExDividendMap(tradeDate),
  ]);

  const itemMap = new Map(items.map((it) => [String(it.sym), it]));

  // 1. 處理除權息還原 ＋ 更新所有持股收盤價、MFE/MAE、持有天數與防守線
  for (const pos of portfolio.positions) {
    const sym = String(pos.sym);
    if (!pos.industry) pos.industry = industryMap.get(sym) || "未分類";

    // 1A. 除權息防誤殺與現金股利自動入帳
    const ex = exDivMap.get(sym);
    pos.appliedExDates = Array.isArray(pos.appliedExDates) ? pos.appliedExDates : [];
    if (ex && (!ex.date || ex.date === tradeDate) && !pos.appliedExDates.includes(tradeDate) && (!pos.entryDate || pos.entryDate < tradeDate)) {
      pos.appliedExDates.push(tradeDate);
      if (ex.cashDiv > 0) {
        const divCash = Math.round(ex.cashDiv * pos.shares);
        portfolio.cash = round2(portfolio.cash + divCash);
        pos.dividendsReceived = round2((Number(pos.dividendsReceived) || 0) + divCash);
        pos.stopLoss = round2(Math.max(0.01, pos.stopLoss - ex.cashDiv));
        pos.highPrice = round2(Math.max(0.01, (Number(pos.highPrice) || pos.entryPrice) - ex.cashDiv));
        if (pos.lowPrice) pos.lowPrice = round2(Math.max(0.01, pos.lowPrice - ex.cashDiv));
        portfolio.trades.push({
          id: `${tradeDate}-DIV-${sym}`,
          date: tradeDate,
          time: "09:00:00",
          session: "除息入帳",
          action: "DIVIDEND",
          sym,
          name: pos.name,
          market: pos.market,
          price: ex.cashDiv,
          lots: pos.lots,
          shares: pos.shares,
          grossAmount: divCash,
          fee: 0,
          tax: 0,
          netAmount: divCash,
          pnl: divCash,
          reason: `除息入帳（每股配息 ${ex.cashDiv} 元，停損線同步下調防誤殺）`,
        });
        console.log(`[sim] DIVIDEND ${sym} ${pos.name} +$${divCash} (每股 ${ex.cashDiv} 元，防守價調整為 ${pos.stopLoss})`);
      }
      if (ex.stockRatio > 0) {
        const factor = 1 / (1 + ex.stockRatio);
        pos.stopLoss = round2(pos.stopLoss * factor);
        pos.highPrice = round2((Number(pos.highPrice) || pos.entryPrice) * factor);
        if (pos.lowPrice) pos.lowPrice = round2(pos.lowPrice * factor);
      }
    }

    // 1B. 更新收盤價、MFE/MAE 與動態移動停利
    const hit = itemMap.get(sym);
    let latestPrice = hit && Number(hit.price) > 0 ? round2(hit.price) : null;
    if (!latestPrice) {
      latestPrice = await fetchYahooLatestClose(sym, pos.market);
    }
    if (latestPrice && latestPrice > 0) {
      pos.currentPrice = latestPrice;
      pos.lastPriceDate = tradeDate;
    }

    const curPrice = pos.currentPrice || pos.entryPrice;
    pos.highPrice = round2(Math.max(Number(pos.highPrice) || pos.entryPrice, curPrice));
    pos.lowPrice = round2(Math.min(Number(pos.lowPrice) || pos.entryPrice, curPrice));
    pos.mfePct = round2(((pos.highPrice - pos.entryPrice) / pos.entryPrice) * 100);
    pos.maePct = round2(((pos.lowPrice - pos.entryPrice) / pos.entryPrice) * 100);

    if (!alreadyRanToday && pos.entryDate && pos.entryDate < tradeDate) {
      pos.holdDays = (Number(pos.holdDays) || 0) + 1;
    }

    const peakGainPct = (pos.highPrice - pos.entryPrice) / pos.entryPrice;
    if (peakGainPct >= cfg.trailTriggerPct) {
      pos.trailingActive = true;
      pos.trailingStop = round2(pos.highPrice * (1 - activeTrailDrop));
    }
    pos.activeStop = pos.trailingActive
      ? round2(Math.max(pos.stopLoss, pos.trailingStop || pos.stopLoss))
      : pos.stopLoss;

    const curVal = curPrice * pos.shares;
    const isSameDay = Boolean(pos.entryDate && pos.entryDate === tradeDate);
    const estExitCost = calcFee(curVal, cfg) + calcTax(curVal, cfg, isSameDay);
    pos.unrealizedPnl = round2(curVal - estExitCost - pos.totalCost);
    pos.unrealizedPct = round2((pos.unrealizedPnl / pos.totalCost) * 100);
  }

  // 2. 每日盤後兜底出場（含時間停損）＋ 排定明日 09:05 候選買單（含產業集中度上限）
  if (!alreadyRanToday) {
    const remaining = [];
    for (const pos of portfolio.positions) {
      const canSellToday = !cfg.tPlusOneSellOnly || !pos.entryDate || pos.entryDate < tradeDate;
      const price = pos.currentPrice || pos.entryPrice;
      let sellReason = null;
      let sessionTag = "盤後收盤";

      if (canSellToday) {
        if (pos.trailingActive && price <= pos.trailingStop) {
          const dropPctTxt = Math.round(activeTrailDrop * 100);
          sellReason = `盤後收盤｜移動停利（高點 ${pos.highPrice} 回落 -${dropPctTxt}%${marketBull20 ? "" : "・破月線收緊"}）`;
        } else if (price <= pos.stopLoss) {
          sellReason = `盤後收盤｜跌破停損防守價（${pos.stopLoss}）`;
        } else if ((Number(pos.holdDays) || 0) >= cfg.timeStopDays && pos.unrealizedPct < cfg.timeStopMinReturnPct) {
          sessionTag = "時間停損";
          sellReason = `時間停損｜持有滿 ${pos.holdDays} 交易日報酬率 ${pos.unrealizedPct >= 0 ? "+" : ""}${pos.unrealizedPct}% < +${cfg.timeStopMinReturnPct}%，換股釋放資金`;
        }
      }

      if (sellReason) {
        const gross = round2(price * pos.shares);
        const fee = calcFee(gross, cfg);
        const isDayTrade = Boolean(pos.entryDate && pos.entryDate === tradeDate);
        const tax = calcTax(gross, cfg, isDayTrade);
        const netProceeds = round2(gross - fee - tax);
        const pnl = round2(netProceeds - pos.totalCost);
        const pnlPct = round2((pnl / pos.totalCost) * 100);

        portfolio.cash = round2(portfolio.cash + netProceeds);
        portfolio.trades.push({
          id: `${tradeDate}-SELL-${pos.sym}-CLOSE`,
          date: tradeDate,
          time: "13:30:00",
          session: sessionTag,
          action: "SELL",
          sym: pos.sym,
          name: pos.name,
          market: pos.market,
          industry: pos.industry || "未分類",
          price,
          lots: pos.lots,
          shares: pos.shares,
          grossAmount: gross,
          fee,
          tax,
          netAmount: netProceeds,
          entryPrice: pos.entryPrice,
          entryDate: pos.entryDate,
          holdDays: pos.holdDays || 0,
          mfePct: pos.mfePct ?? 0,
          maePct: pos.maePct ?? 0,
          pnl,
          pnlPct,
          reason: sellReason,
        });
        console.log(`[sim] SELL(${sessionTag}) ${pos.sym} ${pos.name} ${pos.lots}張 @${price} | PnL ${pnl >= 0 ? "+" : ""}${pnl} (${pnlPct}%) | MFE ${pos.mfePct}% / MAE ${pos.maePct}%`);
      } else {
        remaining.push(pos);
      }
    }
    portfolio.positions = remaining;
  }

  // 2B. 產生明日 09:05 排隊買單 pendingBuys（無資金／檔數限制模式下全數收納達標標的）
  // 當剛解除大盤濾網（filterJustUnlocked）且尚未排隊時，即使當日已跑過也立即補排次交易日 09:05 名單
  if (!alreadyRanToday || (filterJustUnlocked && portfolio.pendingBuys.length === 0)) {
    portfolio.pendingBuys = [];
    const unlimited = Boolean(cfg.unlimitedCapital);
    const hasPosCap = Number(cfg.maxPositions) > 0;
    const openSlots = hasPosCap ? Math.max(0, cfg.maxPositions - portfolio.positions.length) : 999;

    if (marketAllowNewBuy && openSlots > 0) {
      const heldSet = new Set(portfolio.positions.map((p) => String(p.sym)));
      const indCount = new Map();
      for (const p of portfolio.positions) {
        const ind = p.industry || "未分類";
        if (ind !== "未分類") indCount.set(ind, (indCount.get(ind) || 0) + 1);
      }

      const currentMarketVal = portfolio.positions.reduce((s, p) => s + (p.currentPrice || p.entryPrice) * p.shares, 0);
      const totalEquityNow = portfolio.cash + currentMarketVal;
      const maxQueueCount = hasPosCap ? openSlots + (cfg.backupSlots || 3) : 999;
      const hasIndCap = Number(cfg.maxPerIndustry) > 0;

      const candidates = items
        .filter((it) => {
          if (!it || !it.sym || !(Number(it.price) > 0)) return false;
          if (heldSet.has(String(it.sym))) return false;
          if (hasWarning(it)) return false;
          const score = Number(it.score) || 0;
          return score >= cfg.minScore || (Boolean(it.isWave2Pullback) && score >= cfg.wave2MinScore);
        })
        .sort((a, b) => {
          const scoreDiff = (Number(b.score) || 0) - (Number(a.score) || 0);
          if (scoreDiff !== 0) return scoreDiff;
          if (Boolean(b.isWave2Pullback) !== Boolean(a.isWave2Pullback)) return b.isWave2Pullback ? 1 : -1;
          return (Number(b.rs60) || 0) - (Number(a.rs60) || 0);
        });

      const queueSkipped = [];
      for (const cand of candidates) {
        if (portfolio.pendingBuys.length >= maxQueueCount) break;
        const sym = String(cand.sym);
        const refClose = round2(cand.price);
        const oneLotAmt = refClose * cfg.lotSize;
        const ind = cand.industry || industryMap.get(sym) || "未分類";

        if (!unlimited) {
          if (cfg.singleLotMaxPct > 0 && cfg.singleLotMaxPct < 1 && oneLotAmt > totalEquityNow * cfg.singleLotMaxPct) {
            queueSkipped.push({
              date: tradeDate, sym, name: cand.name || sym, price: refClose, score: Number(cand.score) || 0,
              reason: `單張需 ${Math.round(oneLotAmt).toLocaleString()} 元，超出單檔上限`,
            });
            continue;
          }
          if (oneLotAmt > totalEquityNow) {
            queueSkipped.push({
              date: tradeDate, sym, name: cand.name || sym, price: refClose, score: Number(cand.score) || 0,
              reason: `單張需 ${Math.round(oneLotAmt).toLocaleString()} 元，超出總資產`,
            });
            continue;
          }
        }
        const rank = portfolio.pendingBuys.length + 1;
        const isBackup = hasPosCap && rank > openSlots;
        if (hasIndCap && !isBackup && ind !== "未分類" && (indCount.get(ind) || 0) >= cfg.maxPerIndustry) {
          queueSkipped.push({
            date: tradeDate, sym, name: cand.name || sym, price: refClose, score: Number(cand.score) || 0,
            reason: `同產業（${ind}）已達分散上限 ${cfg.maxPerIndustry} 檔`,
          });
          continue;
        }
        if (hasIndCap && !isBackup && ind !== "未分類") {
          indCount.set(ind, (indCount.get(ind) || 0) + 1);
        }

        portfolio.pendingBuys.push({
          rank,
          isBackup,
          signalDate: tradeDate,
          sym,
          name: cand.name || sym,
          market: cand.market || "上市",
          industry: ind,
          refClose,
          maxBuyPrice: round2(refClose * (1 + cfg.maxGapUpPct)),
          minBuyPrice: round2(refClose * (1 + cfg.maxGapDownPct)),
          stopLoss: clampStopLoss(refClose, cand.stopLoss, cfg),
          score: Number(cand.score) || 0,
          isWave2Pullback: Boolean(cand.isWave2Pullback),
          reason: cand.isWave2Pullback
            ? `🔄 第二波回後買（${cand.score}分）`
            : `強勢起漲雷達（${cand.score}分）`,
        });
      }
      if (queueSkipped.length > 0) portfolio.skippedToday = queueSkipped;
      console.log(`[sim] 排定明日 09:05 候選買單：${portfolio.pendingBuys.length} 檔（正取 ${Math.min(openSlots, portfolio.pendingBuys.length)} + 備取 ${Math.max(0, portfolio.pendingBuys.length - openSlots)}）`);
    }

    portfolio.lastRunDate = tradeDate;
  }

  // 2C. 建立盤中即時突破觀察池 intradayWatchlist（30~35 檔，不受前日盤後大盤濾網限制，盤中由 HA 即時判讀大盤與量價突破）
  {
    const poolSrc = Array.isArray(breakout.intradayCandidates) && breakout.intradayCandidates.length
      ? breakout.intradayCandidates
      : items;
    const heldSet = new Set(portfolio.positions.map((p) => String(p.sym)));
    const curMktVal = portfolio.positions.reduce((s, p) => s + (p.currentPrice || p.entryPrice) * p.shares, 0);
    const totalEqNow = portfolio.cash + curMktVal;
    const maxWatch = Number(cfg.intradayWatchlistSize) || 35;
    const minWatchScore = Number(cfg.intradayMinScore ?? 70);
    const minWatchW2 = Number(cfg.intradayWave2MinScore ?? 65);
    const maxChase = Number(cfg.intradayMaxChasePct) || 0.06;

    const watchCandidates = poolSrc
      .filter((it) => {
        if (!it || !it.sym || !(Number(it.price) > 0)) return false;
        if (heldSet.has(String(it.sym)) || hasWarning(it)) return false;
        const sc = Number(it.score) || 0;
        return sc >= minWatchScore || (Boolean(it.isWave2Pullback) && sc >= minWatchW2);
      })
      .sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0) || (Number(b.rs60) || 0) - (Number(a.rs60) || 0));

    const watchlist = [];
    const unlimitedCap = Boolean(cfg.unlimitedCapital);
    for (const cand of watchCandidates) {
      if (watchlist.length >= maxWatch) break;
      const sym = String(cand.sym);
      const refClose = round2(cand.price);
      const oneLotAmt = refClose * cfg.lotSize;
      if (!unlimitedCap) {
        if (cfg.singleLotMaxPct > 0 && cfg.singleLotMaxPct < 1 && oneLotAmt > totalEqNow * cfg.singleLotMaxPct) continue;
        if (oneLotAmt > totalEqNow) continue;
      }
      const ind = cand.industry || industryMap.get(sym) || "未分類";
      const h20 = Number(cand.high20) || 0;
      const triggerPrice = (h20 > refClose && h20 <= refClose * 1.045)
        ? round2(h20)
        : round2(refClose * 1.01);
      const maxBuyPrice = round2(refClose * (1 + maxChase));
      const stopLoss = clampStopLoss(triggerPrice, cand.stopLoss, cfg);
      watchlist.push({
        sym,
        name: cand.name || sym,
        market: cand.market || "上市",
        industry: ind,
        signalDate: tradeDate,
        score: Number(cand.score) || 0,
        prevClose: refClose,
        high20: h20 ? round2(h20) : null,
        triggerPrice,
        maxBuyPrice,
        stopLoss,
        avgVol5: Math.max(0, Math.round(Number(cand.avgVol5) || 0)),
        isWave2Pullback: Boolean(cand.isWave2Pullback),
        signal: cand.isWave2Pullback ? "第二波回後買" : "強勢起漲突破",
        reason: cand.isWave2Pullback
          ? `🔄 第二波回後買（${cand.score}分）`
          : `⚡ 盤中突破觀察（${cand.score}分）`,
      });
    }
    portfolio.intradayWatchlist = watchlist;
    console.log(`[sim] 已更新盤中即時觀察池 intradayWatchlist：${watchlist.length} 檔`);
  }

  // 3. 更新淨值曲線與總覽
  portfolio.marketAllowNewBuy = marketAllowNewBuy;
  const twiiTxt = twiiClose ? twiiClose.toLocaleString() : "--";
  const normTrailPct = Math.round(cfg.trailDropPct * 100);
  const bearTrailPct = Math.round(cfg.bearTrailDropPct * 100);
  if (ignoreMarketFilter) {
    const activeTrailPct = portfolio.marketBull20 ? normTrailPct : bearTrailPct;
    const maTag = (portfolio.marketBull20 && portfolio.marketBull60)
      ? "站上月季線"
      : (portfolio.marketBull20 ? "站上月線・低於季線" : "低於月線");
    portfolio.marketStatusText = `⚡ 全天候雷達直買模式（大盤 ${twiiTxt}｜${maTag}｜已解除大盤進場鎖，個股停損與移動停利 -${activeTrailPct}% 防守）`;
  } else if (marketAllowNewBuy) {
    portfolio.marketStatusText = `大盤（${twiiTxt}）站上月季線｜即時盤突破進場啟動（移動停利 -${normTrailPct}%）`;
  } else if (portfolio.marketBull20 && !portfolio.marketBull60) {
    portfolio.marketStatusText = `大盤（${twiiTxt}）站上月線但低於季線｜暫緩新進場・盤中轉強自動解鎖（移動停利 -${normTrailPct}%）`;
  } else if (!portfolio.marketBull20 && portfolio.marketBull60) {
    portfolio.marketStatusText = `大盤（${twiiTxt}）跌破月線｜暫緩新進場・盤中轉強自動解鎖（移動停利收緊至 -${bearTrailPct}%）`;
  } else {
    portfolio.marketStatusText = `大盤（${twiiTxt}）低於月／季線｜盤中即時監控大盤轉強即自動解鎖（移動停利收緊至 -${bearTrailPct}%）`;
  }
  portfolio.updated = new Date().toISOString();
  const preSum = computeSummary(portfolio, twiiClose);
  const curvePt = {
    date: tradeDate,
    equity: preSum.totalEquity,
    returnPct: preSum.totalReturnPct,
    twii: twiiClose,
    twiiReturnPct: preSum.twiiReturnPct,
    posCount: portfolio.positions.length,
  };
  const existingIdx = portfolio.equityCurve.findIndex((p) => p.date === tradeDate);
  if (existingIdx >= 0) portfolio.equityCurve[existingIdx] = curvePt;
  else portfolio.equityCurve.push(curvePt);

  portfolio.summary = computeSummary(portfolio, twiiClose);
  const posCapTxt = Number(cfg.maxPositions) > 0 ? `${portfolio.positions.length}/${cfg.maxPositions}` : `${portfolio.positions.length}(無上限)`;
  fs.mkdirSync(path.dirname(PORTFOLIO_PATH), { recursive: true });
  fs.writeFileSync(PORTFOLIO_PATH, JSON.stringify(portfolio, null, 2) + "\n", "utf8");
  console.log(`[sim] 完成 (${tradeDate})：總損益 ${portfolio.summary.totalPnl.toLocaleString()} 元 (${portfolio.summary.totalReturnPct}%)｜持股 ${posCapTxt} 檔｜待買 ${portfolio.pendingBuys.length} 檔｜投入成本 ${Math.round(portfolio.summary.investedCost || 0).toLocaleString()} 元`);
}

main().catch((err) => {
  console.error("[sim] 執行失敗：", err);
  process.exit(1);
});
