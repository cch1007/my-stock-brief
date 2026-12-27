#!/usr/bin/env node
/**
 * 起漲點自動模擬買賣引擎（sim-v2.0：最貼近台股實戰版）
 * 每日於 GitHub Actions 盤後掃描（scripts/scan_all_breakout.mjs）後自動執行。
 *
 * 實戰規則：
 * - T 日 15:30 盤後：
 *   1) 更新既有持股收盤價、波段高點與移動停利線
 *   2) 盤後兜底出場：僅針對「前日以前買進（entryDate < tradeDate，符合台股 T+1 非當沖）」持股，
 *      若 HA Green 盤中因斷線漏掉出場，收盤仍會依紀律停損／移動停利
 *   3) 排定明日 09:05 買進候選清單 pendingBuys（剩餘空位 + 3 檔備取），當日不以收盤價提前成交
 * - T+1 日 09:04~09:20（由 Home Assistant Green 執行）：
 *   依 TWSE/TPEx MIS 最佳委賣一檔價（Ask 1）實價進場，自動跳過漲停鎖死、跳空 >+4% 或 <-5%、
 *   開盤破防守價之標的，並依備取順序遞補買進整張（1,000 股）
 * - T+1 日 09:06~13:30（由 Home Assistant Green 執行）：
 *   依最佳委買一檔價（Bid 1）盤中防守停損／移動停利（跌停鎖死不假成交，待打開才出場）
 */

import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const BREAKOUT_PATH = path.join(ROOT, "data", "breakout_all.json");
const PORTFOLIO_PATH = path.join(ROOT, "data", "sim_portfolio.json");

const DEFAULT_CONFIG = {
  baseCapital: 1000000,
  lotSize: 1000,
  maxPositions: 5,
  positionPct: 0.20,
  singleLotMaxPct: 0.25,
  feeRate: 0.001425,
  feeDiscount: 0.28,
  minFee: 20,
  taxRate: 0.003,
  minScore: 80,
  wave2MinScore: 75,
  hardStopPct: 0.07,
  minStopPct: 0.03,
  trailTriggerPct: 0.10,
  trailDropPct: 0.08,
  entryMode: "next_open_0905",
  maxGapUpPct: 0.04,
  maxGapDownPct: -0.05,
  backupSlots: 3,
  tPlusOneSellOnly: true,
};

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function calcFee(amount, cfg) {
  return Math.max(cfg.minFee, Math.round(amount * cfg.feeRate * cfg.feeDiscount));
}

function calcTax(amount, cfg) {
  return Math.round(amount * cfg.taxRate);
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

async function fetchYahooLatestClose(sym, market) {
  const suffixes = market === "上櫃" ? [".TWO", ".TW"] : [".TW", ".TWO"];
  for (const sfx of suffixes) {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym + sfx)}?range=5d&interval=1d`;
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; Google-Agent; +https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent)",
        },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) continue;
      const json = await res.json();
      const result = json?.chart?.result?.[0];
      const closes = (result?.indicators?.quote?.[0]?.close || []).filter((v) => typeof v === "number" && v > 0);
      if (closes.length > 0) return round2(closes[closes.length - 1]);
      const metaPrice = result?.meta?.regularMarketPrice;
      if (typeof metaPrice === "number" && metaPrice > 0) return round2(metaPrice);
    } catch (_) {}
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
        return {
          ...raw,
          version: "sim-v2.0",
          config: { ...DEFAULT_CONFIG, ...raw.config, entryMode: "next_open_0905" },
          pendingBuys: Array.isArray(raw.pendingBuys) ? raw.pendingBuys : [],
          skippedToday: Array.isArray(raw.skippedToday) ? raw.skippedToday : [],
          equityCurve: Array.isArray(raw.equityCurve) ? raw.equityCurve : [],
        };
      }
    } catch (err) {
      console.warn("[sim] 讀取既有 sim_portfolio.json 失敗，將重新初始化：", err.message);
    }
  }
  return {
    ok: true,
    version: "sim-v2.0",
    createdDate: tradeDate,
    lastRunDate: null,
    updated: new Date().toISOString(),
    baseTwii: twiiClose || null,
    config: { ...DEFAULT_CONFIG },
    cash: DEFAULT_CONFIG.baseCapital,
    positions: [],
    pendingBuys: [],
    trades: [],
    skippedToday: [],
    equityCurve: [],
    summary: {},
    marketAllowNewBuy: false,
    marketStatusText: "",
  };
}

function computeSummary(portfolio, twiiClose) {
  const cfg = portfolio.config;
  const marketValue = portfolio.positions.reduce(
    (sum, p) => sum + (Number(p.currentPrice) || Number(p.entryPrice)) * (Number(p.shares) || 0),
    0
  );
  const totalEquity = round2(portfolio.cash + marketValue);
  const totalPnl = round2(totalEquity - cfg.baseCapital);
  const totalReturnPct = round2((totalPnl / cfg.baseCapital) * 100);

  const sellTrades = portfolio.trades.filter((t) => t.action === "SELL");
  const realizedPnl = round2(sellTrades.reduce((s, t) => s + (Number(t.pnl) || 0), 0));
  const unrealizedPnl = round2(
    portfolio.positions.reduce((s, p) => s + (Number(p.unrealizedPnl) || 0), 0)
  );

  const winCount = sellTrades.filter((t) => (Number(t.pnl) || 0) > 0).length;
  const lossCount = sellTrades.filter((t) => (Number(t.pnl) || 0) <= 0).length;
  const winRate = sellTrades.length > 0 ? round2((winCount / sellTrades.length) * 100) : null;

  const grossProfit = sellTrades.filter((t) => t.pnl > 0).reduce((s, t) => s + t.pnl, 0);
  const grossLoss = Math.abs(sellTrades.filter((t) => t.pnl <= 0).reduce((s, t) => s + t.pnl, 0));
  const profitFactor = grossLoss > 0 ? round2(grossProfit / grossLoss) : (grossProfit > 0 ? 99.99 : null);

  let peak = cfg.baseCapital;
  let maxDd = 0;
  for (const pt of portfolio.equityCurve) {
    if (pt.equity > peak) peak = pt.equity;
    if (peak > 0) {
      const dd = ((pt.equity - peak) / peak) * 100;
      if (dd < maxDd) maxDd = dd;
    }
  }
  const twiiReturnPct =
    portfolio.baseTwii && twiiClose
      ? round2(((twiiClose - portfolio.baseTwii) / portfolio.baseTwii) * 100)
      : 0;

  return {
    baseCapital: cfg.baseCapital,
    cash: round2(portfolio.cash),
    marketValue: round2(marketValue),
    totalEquity,
    totalPnl,
    totalReturnPct,
    realizedPnl,
    unrealizedPnl,
    positionCount: portfolio.positions.length,
    maxPositions: cfg.maxPositions,
    pendingBuyCount: (portfolio.pendingBuys || []).length,
    closedTrades: sellTrades.length,
    winCount,
    lossCount,
    winRate,
    profitFactor,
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
  const tradeDate = getTaipeiDateFromIso(breakout.updated);
  const twiiClose = Number(breakout.twiiClose) || null;
  const marketAllowNewBuy = breakout.marketBull20 !== false && breakout.marketBull60 !== false;

  const portfolio = loadOrInitPortfolio(tradeDate, twiiClose);
  if (!portfolio.baseTwii && twiiClose) portfolio.baseTwii = twiiClose;
  const cfg = portfolio.config;
  const alreadyRanToday = portfolio.lastRunDate === tradeDate;

  const itemMap = new Map(items.map((it) => [String(it.sym), it]));

  // 1. 更新所有持股最新收盤價與防守線
  for (const pos of portfolio.positions) {
    const hit = itemMap.get(String(pos.sym));
    let latestPrice = hit && Number(hit.price) > 0 ? round2(hit.price) : null;
    if (!latestPrice) {
      latestPrice = await fetchYahooLatestClose(pos.sym, pos.market);
    }
    if (latestPrice && latestPrice > 0) {
      pos.currentPrice = latestPrice;
      pos.lastPriceDate = tradeDate;
    }
    pos.highPrice = round2(Math.max(Number(pos.highPrice) || pos.entryPrice, pos.currentPrice || pos.entryPrice));
    const peakGainPct = (pos.highPrice - pos.entryPrice) / pos.entryPrice;
    if (peakGainPct >= cfg.trailTriggerPct) {
      pos.trailingActive = true;
      pos.trailingStop = round2(pos.highPrice * (1 - cfg.trailDropPct));
    }
    pos.activeStop = pos.trailingActive
      ? round2(Math.max(pos.stopLoss, pos.trailingStop || pos.stopLoss))
      : pos.stopLoss;
    const curVal = (pos.currentPrice || pos.entryPrice) * pos.shares;
    const estExitCost = calcFee(curVal, cfg) + calcTax(curVal, cfg);
    pos.unrealizedPnl = round2(curVal - estExitCost - pos.totalCost);
    pos.unrealizedPct = round2((pos.unrealizedPnl / pos.totalCost) * 100);
  }

  // 2. 每日盤後兜底出場（T+1 非當沖）＋ 排定明日 09:05 候選買單
  if (!alreadyRanToday) {
    // 2A. 盤後兜底出場（僅針對 entryDate < tradeDate 的前日持股）
    const remaining = [];
    for (const pos of portfolio.positions) {
      const canSellToday = !cfg.tPlusOneSellOnly || !pos.entryDate || pos.entryDate < tradeDate;
      const price = pos.currentPrice || pos.entryPrice;
      let sellReason = null;
      if (canSellToday) {
        if (pos.trailingActive && price <= pos.trailingStop) {
          sellReason = `盤後收盤｜移動停利（高點 ${pos.highPrice} 回落 -${Math.round(cfg.trailDropPct * 100)}%）`;
        } else if (price <= pos.stopLoss) {
          sellReason = `盤後收盤｜跌破停損防守價（${pos.stopLoss}）`;
        }
      }

      if (sellReason) {
        const gross = round2(price * pos.shares);
        const fee = calcFee(gross, cfg);
        const tax = calcTax(gross, cfg);
        const netProceeds = round2(gross - fee - tax);
        const pnl = round2(netProceeds - pos.totalCost);
        const pnlPct = round2((pnl / pos.totalCost) * 100);

        portfolio.cash = round2(portfolio.cash + netProceeds);
        portfolio.trades.push({
          id: `${tradeDate}-SELL-${pos.sym}-CLOSE`,
          date: tradeDate,
          time: "13:30:00",
          session: "盤後收盤",
          action: "SELL",
          sym: pos.sym,
          name: pos.name,
          market: pos.market,
          price,
          lots: pos.lots,
          shares: pos.shares,
          grossAmount: gross,
          fee,
          tax,
          netAmount: netProceeds,
          entryPrice: pos.entryPrice,
          entryDate: pos.entryDate,
          pnl,
          pnlPct,
          reason: sellReason,
        });
        console.log(`[sim] SELL(盤後兜底) ${pos.sym} ${pos.name} ${pos.lots}張 @${price} | PnL ${pnl >= 0 ? "+" : ""}${pnl} (${pnlPct}%)`);
      } else {
        remaining.push(pos);
      }
    }
    portfolio.positions = remaining;

    // 2B. 產生明日 09:05 開盤實價候選名單 pendingBuys（空位 + 備取 3 檔，當日不提前成交）
    portfolio.pendingBuys = [];
    const openSlots = Math.max(0, cfg.maxPositions - portfolio.positions.length);

    if (marketAllowNewBuy && openSlots > 0) {
      const heldSet = new Set(portfolio.positions.map((p) => String(p.sym)));
      const currentMarketVal = portfolio.positions.reduce((s, p) => s + (p.currentPrice || p.entryPrice) * p.shares, 0);
      const totalEquityNow = portfolio.cash + currentMarketVal;
      const maxQueueCount = openSlots + (cfg.backupSlots || 3);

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
        const refClose = round2(cand.price);
        const oneLotAmt = refClose * cfg.lotSize;
        if (oneLotAmt > totalEquityNow * cfg.singleLotMaxPct) {
          queueSkipped.push({
            date: tradeDate,
            sym: String(cand.sym),
            name: cand.name || String(cand.sym),
            price: refClose,
            score: Number(cand.score) || 0,
            reason: `單張需 ${Math.round(oneLotAmt).toLocaleString()} 元，超出單檔上限`,
          });
          continue;
        }
        const rank = portfolio.pendingBuys.length + 1;
        portfolio.pendingBuys.push({
          rank,
          isBackup: rank > openSlots,
          signalDate: tradeDate,
          sym: String(cand.sym),
          name: cand.name || String(cand.sym),
          market: cand.market || "上市",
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
      if (queueSkipped.length > 0) {
        portfolio.skippedToday = queueSkipped;
      }
      console.log(`[sim] 排定明日 09:05 候選買單：${portfolio.pendingBuys.length} 檔（正取 ${Math.min(openSlots, portfolio.pendingBuys.length)} + 備取 ${Math.max(0, portfolio.pendingBuys.length - openSlots)}）`);
    }

    portfolio.lastRunDate = tradeDate;
  }

  // 3. 更新淨值曲線與總覽
  const marketValue = portfolio.positions.reduce(
    (s, p) => s + (Number(p.currentPrice) || Number(p.entryPrice)) * (Number(p.shares) || 0),
    0
  );
  const totalEquity = round2(portfolio.cash + marketValue);
  const returnPct = round2(((totalEquity - cfg.baseCapital) / cfg.baseCapital) * 100);
  const twiiReturnPct =
    portfolio.baseTwii && twiiClose
      ? round2(((twiiClose - portfolio.baseTwii) / portfolio.baseTwii) * 100)
      : 0;

  const curvePt = {
    date: tradeDate,
    equity: totalEquity,
    returnPct,
    twii: twiiClose,
    twiiReturnPct,
    posCount: portfolio.positions.length,
  };
  const existingIdx = portfolio.equityCurve.findIndex((p) => p.date === tradeDate);
  if (existingIdx >= 0) portfolio.equityCurve[existingIdx] = curvePt;
  else portfolio.equityCurve.push(curvePt);

  portfolio.marketAllowNewBuy = marketAllowNewBuy;
  portfolio.marketStatusText = marketAllowNewBuy
    ? `大盤（${twiiClose ? twiiClose.toLocaleString() : "--"}）站上月線與季線｜多頭啟用隔日 09:05 實價自動進場`
    : `大盤（${twiiClose ? twiiClose.toLocaleString() : "--"}）低於月線／季線｜風控暫停開新倉（既有持股照紀律防守）`;
  portfolio.updated = new Date().toISOString();
  portfolio.summary = computeSummary(portfolio, twiiClose);

  fs.mkdirSync(path.dirname(PORTFOLIO_PATH), { recursive: true });
  fs.writeFileSync(PORTFOLIO_PATH, JSON.stringify(portfolio, null, 2) + "\n", "utf8");
  console.log(`[sim] 完成 (${tradeDate})：總資產 ${totalEquity.toLocaleString()} 元｜持股 ${portfolio.positions.length}/${cfg.maxPositions} 檔｜待買排隊 ${portfolio.pendingBuys.length} 檔｜現金 ${Math.round(portfolio.cash).toLocaleString()} 元`);
}

main().catch((err) => {
  console.error("[sim] 執行失敗：", err);
  process.exit(1);
});
