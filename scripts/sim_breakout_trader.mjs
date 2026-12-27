#!/usr/bin/env node
/**
 * 起漲點自動模擬買賣引擎（限買整張 1,000 股 · 基準 100 萬）
 * 每日於 GitHub Actions 盤後掃描（scripts/scan_all_breakout.mjs）後自動執行。
 *
 * 規則：
 * - 進場：大盤站上月線與季線（marketBull20 && marketBull60）、無 ⚠ 警示、
 *         評分 >= 80 分 或（🔄 第二波回後買 && 評分 >= 75 分），依分數由高到低進場
 * - 資金：基準 100 萬，最多 5 檔，每檔配置 20%（單張超過 20% 但 <= 25% 且現金足夠時允許買 1 張）
 * - 限買整張（1,000 股）
 * - 出場：
 *   1) 移動停利：帳面獲利曾達 +10% 後，收盤自波段最高價回落 -8% 出場
 *   2) 停損防守：收盤跌破進場時防守價 stopLoss（不鬆於 -7%、不緊於 -3%）出場
 * - 交易成本：買賣手續費 0.1425% × 2.8 折（最低 20 元），賣出證交稅 0.3%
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
      if (closes.length > 0) {
        return round2(closes[closes.length - 1]);
      }
      const metaPrice = result?.meta?.regularMarketPrice;
      if (typeof metaPrice === "number" && metaPrice > 0) {
        return round2(metaPrice);
      }
    } catch (_) {
      // try fallback suffix
    }
  }
  return null;
}

function hasWarning(item) {
  if (!item) return true;
  if (item.warning) return true;
  const tags = Array.isArray(item.tags) ? item.tags : [];
  return tags.some((t) => String(t).includes("⚠"));
}

function loadOrInitPortfolio(tradeDate, twiiClose) {
  if (fs.existsSync(PORTFOLIO_PATH)) {
    try {
      const raw = JSON.parse(fs.readFileSync(PORTFOLIO_PATH, "utf8"));
      if (raw && raw.config && Array.isArray(raw.positions) && Array.isArray(raw.trades)) {
        return {
          ...raw,
          config: { ...DEFAULT_CONFIG, ...raw.config },
        };
      }
    } catch (err) {
      console.warn("[sim] 讀取既有 sim_portfolio.json 失敗，將重新初始化：", err.message);
    }
  }
  return {
    ok: true,
    version: "sim-v1.0",
    createdDate: tradeDate,
    lastRunDate: null,
    updated: new Date().toISOString(),
    baseTwii: twiiClose || null,
    config: { ...DEFAULT_CONFIG },
    cash: DEFAULT_CONFIG.baseCapital,
    positions: [],
    trades: [],
    skippedToday: [],
    equityCurve: [],
    summary: {},
  };
}

function computeSummary(portfolio, twiiClose) {
  const cfg = portfolio.config;
  const marketValue = portfolio.positions.reduce(
    (sum, p) => sum + round2((p.currentPrice || p.entryPrice) * p.shares),
    0
  );
  const totalEquity = round2(portfolio.cash + marketValue);
  const totalPnl = round2(totalEquity - cfg.baseCapital);
  const totalReturnPct = round2((totalPnl / cfg.baseCapital) * 100);

  const sellTrades = portfolio.trades.filter((t) => t.action === "SELL");
  const realizedPnl = round2(sellTrades.reduce((sum, t) => sum + (Number(t.pnl) || 0), 0));
  const unrealizedPnl = round2(
    portfolio.positions.reduce((sum, p) => {
      const curVal = (p.currentPrice || p.entryPrice) * p.shares;
      const estSellFee = calcFee(curVal, cfg);
      const estSellTax = calcTax(curVal, cfg);
      return sum + (curVal - estSellFee - estSellTax - p.totalCost);
    }, 0)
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
  const alreadyTradedToday = portfolio.lastRunDate === tradeDate;

  const itemMap = new Map(items.map((it) => [String(it.sym), it]));

  // 1. 更新所有持股最新收盤價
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

  // 2. 若今日尚未執行過自動買賣，執行出場與進場判斷
  if (!alreadyTradedToday) {
    portfolio.skippedToday = [];

    // 2A. 檢查賣出（停損／移動停利）
    const remaining = [];
    for (const pos of portfolio.positions) {
      const price = pos.currentPrice || pos.entryPrice;
      let sellReason = null;
      if (pos.trailingActive && price <= pos.trailingStop) {
        sellReason = `移動停利（高點 ${pos.highPrice} 回落 -${Math.round(cfg.trailDropPct * 100)}%）`;
      } else if (price <= pos.stopLoss) {
        sellReason = `跌破停損防守價（${pos.stopLoss}）`;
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
          id: `${tradeDate}-SELL-${pos.sym}`,
          date: tradeDate,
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
        console.log(`[sim] SELL ${pos.sym} ${pos.name} ${pos.lots}張 @${price} | PnL ${pnl >= 0 ? "+" : ""}${pnl} (${pnlPct}%) | ${sellReason}`);
      } else {
        remaining.push(pos);
      }
    }
    portfolio.positions = remaining;

    // 2B. 檢查買進（限買整張 1,000 股）
    if (marketAllowNewBuy && portfolio.positions.length < cfg.maxPositions) {
      const heldSet = new Set(portfolio.positions.map((p) => String(p.sym)));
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

      for (const cand of candidates) {
        if (portfolio.positions.length >= cfg.maxPositions) break;

        const price = round2(cand.price);
        const currentMarketVal = portfolio.positions.reduce((s, p) => s + (p.currentPrice || p.entryPrice) * p.shares, 0);
        const totalEquityNow = portfolio.cash + currentMarketVal;
        const slotBudget = Math.min(portfolio.cash, totalEquityNow * cfg.positionPct);
        const oneLotAmount = price * cfg.lotSize;
        const oneLotTotal = oneLotAmount + calcFee(oneLotAmount, cfg);

        let lots = Math.floor(slotBudget / (oneLotAmount * (1 + cfg.feeRate * cfg.feeDiscount)));
        // 整張容錯：若 1 張略超過 20% 但在總資產 25% 內且現金足夠，允許買 1 張
        if (lots === 0 && oneLotAmount <= totalEquityNow * cfg.singleLotMaxPct && portfolio.cash >= oneLotTotal) {
          lots = 1;
        }

        if (lots <= 0) {
          portfolio.skippedToday.push({
            sym: cand.sym,
            name: cand.name,
            price,
            score: cand.score,
            reason: `單張需 ${Math.round(oneLotTotal).toLocaleString()} 元，超過單檔整張上限或餘額不足`,
          });
          continue;
        }

        const shares = lots * cfg.lotSize;
        const gross = round2(price * shares);
        const fee = calcFee(gross, cfg);
        const totalCost = round2(gross + fee);
        if (totalCost > portfolio.cash) {
          lots = Math.max(0, lots - 1);
          if (lots <= 0) continue;
        }

        const finalShares = lots * cfg.lotSize;
        const finalGross = round2(price * finalShares);
        const finalFee = calcFee(finalGross, cfg);
        const finalTotalCost = round2(finalGross + finalFee);

        const hardStop = round2(price * (1 - cfg.hardStopPct));
        const maxTightStop = round2(price * (1 - cfg.minStopPct));
        const radarStop = Number(cand.stopLoss) > 0 ? round2(cand.stopLoss) : hardStop;
        const stopLoss = round2(Math.max(hardStop, Math.min(radarStop, maxTightStop)));

        const buyReason = cand.isWave2Pullback
          ? `🔄 第二波回後買（${cand.score}分）`
          : `強勢起漲雷達（${cand.score}分）`;

        portfolio.cash = round2(portfolio.cash - finalTotalCost);
        portfolio.positions.push({
          sym: String(cand.sym),
          name: cand.name || String(cand.sym),
          market: cand.market || "上市",
          entryDate: tradeDate,
          entryPrice: price,
          currentPrice: price,
          lastPriceDate: tradeDate,
          highPrice: price,
          lots,
          shares: finalShares,
          buyFee: finalFee,
          totalCost: finalTotalCost,
          stopLoss,
          trailingActive: false,
          trailingStop: null,
          activeStop: stopLoss,
          entryScore: Number(cand.score) || 0,
          isWave2Pullback: Boolean(cand.isWave2Pullback),
          buyReason,
          unrealizedPnl: round2(-finalFee - calcFee(finalGross, cfg) - calcTax(finalGross, cfg)),
          unrealizedPct: round2(((-finalFee - calcFee(finalGross, cfg) - calcTax(finalGross, cfg)) / finalTotalCost) * 100),
        });

        portfolio.trades.push({
          id: `${tradeDate}-BUY-${cand.sym}`,
          date: tradeDate,
          action: "BUY",
          sym: String(cand.sym),
          name: cand.name || String(cand.sym),
          market: cand.market || "上市",
          price,
          lots,
          shares: finalShares,
          grossAmount: finalGross,
          fee: finalFee,
          tax: 0,
          netAmount: finalTotalCost,
          stopLoss,
          score: Number(cand.score) || 0,
          isWave2Pullback: Boolean(cand.isWave2Pullback),
          reason: buyReason,
        });

        heldSet.add(String(cand.sym));
        console.log(`[sim] BUY  ${cand.sym} ${cand.name} ${lots}張 @${price} (成本 ${finalTotalCost}) | 防守 ${stopLoss} | ${buyReason}`);
      }
    }

    portfolio.lastRunDate = tradeDate;
  }

  // 3. 更新每日淨值曲線與摘要
  portfolio.marketAllowNewBuy = marketAllowNewBuy;
  portfolio.marketStatusText = marketAllowNewBuy
    ? "大盤站上月線與季線｜自動買賣運作中"
    : `大盤（${twiiClose ? twiiClose.toLocaleString() : "--"}）低於月線／季線｜風控暫停開新倉（既有持股照紀律防守）`;
  portfolio.updated = new Date().toISOString();

  const summary = computeSummary(portfolio, twiiClose);
  const eqPoint = {
    date: tradeDate,
    equity: Math.round(summary.totalEquity),
    returnPct: summary.totalReturnPct,
    twii: twiiClose,
    twiiReturnPct: summary.twiiReturnPct,
    posCount: summary.positionCount,
  };
  const existingIdx = portfolio.equityCurve.findIndex((p) => p.date === tradeDate);
  if (existingIdx >= 0) {
    portfolio.equityCurve[existingIdx] = eqPoint;
  } else {
    portfolio.equityCurve.push(eqPoint);
  }
  // 最多保留 365 個交易日曲線
  if (portfolio.equityCurve.length > 365) {
    portfolio.equityCurve = portfolio.equityCurve.slice(-365);
  }
  // 重算含最新曲線的 maxDrawdown
  portfolio.summary = computeSummary(portfolio, twiiClose);

  fs.mkdirSync(path.dirname(PORTFOLIO_PATH), { recursive: true });
  fs.writeFileSync(PORTFOLIO_PATH, JSON.stringify(portfolio, null, 2), "utf8");
  console.log(
    `[sim] 完成 (${tradeDate})：總資產 ${portfolio.summary.totalEquity.toLocaleString()} 元｜持股 ${portfolio.summary.positionCount}/${cfg.maxPositions} 檔｜現金 ${portfolio.summary.cash.toLocaleString()} 元`
  );
}

main().catch((err) => {
  console.error("[sim] 執行失敗：", err);
  process.exit(1);
});
