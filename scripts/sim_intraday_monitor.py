#!/usr/bin/env python3
"""
起漲點自動模擬買賣倉 — HA Green 全即時盤監控與成交引擎（sim-v3.0）
特色：
1) 單次批次查詢證交所 MIS（tse_t00.tw 大盤 ＋ 持股 ＋ 排隊買單 ＋ 35 檔盤中突破觀察池），0 Cloudflare Worker 次數
2) 盤中即時大盤濾網（^TWII vs MA20 & MA60），盤中轉強即解鎖進場、跌破月線自動收緊移動停利至 -5%
3) 09:04–09:20 執行昨日排隊買單（Ask 1 實價）＋ 09:05–13:20 盤中即時突破＋預估量達標直接 Ask 1 進場
4) 支援 T+0 當沖停損（可由 config.tPlusOneSellOnly 切換；當日賣出自動套用台股 0.15% 當沖證交稅）
"""
import base64
import copy
import json
import time
import urllib.error
import urllib.request
import urllib.parse
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

REPO = "cch1007/my-stock-brief"
FILE_PATH = "data/sim_portfolio.json"
PORTFOLIO_URL = f"https://cch1007.github.io/my-stock-brief/{FILE_PATH}"
GH_API_URL = f"https://api.github.com/repos/{REPO}/contents/{FILE_PATH}"
GH_TOKEN_FILE = Path("/config/.sim_github_token")
LOCAL_LOG_FILE = Path("/config/sim_intraday_log.jsonl")
STATE_FILE = Path("/tmp/sim_intraday_state.json")
PORTFOLIO_CACHE_FILE = Path("/tmp/sim_portfolio_cache.json")
PORTFOLIO_CACHE_TTL = 600  # 10 分鐘本機快取，省下每次巡檢連 GitHub API 時間
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
TZ = ZoneInfo("Asia/Taipei")


def round2(n):
    return round(float(n or 0), 2)


def parse_float(v):
    try:
        if v is None or v == "" or v == "-":
            return None
        f = float(v)
        return f if f > 0 else None
    except Exception:
        return None


def first_book_price(book_str):
    if not book_str:
        return None
    for part in str(book_str).split("_"):
        val = parse_float(part.strip())
        if val is not None:
            return round2(val)
    return None


def calc_fee(amount, cfg):
    rate = float(cfg.get("feeRate", 0.001425))
    disc = float(cfg.get("feeDiscount", 0.28))
    min_fee = int(cfg.get("minFee", 20))
    return max(min_fee, round(amount * rate * disc))


def calc_tax(amount, cfg, is_day_trade=False):
    rate = float(cfg.get("dayTradeTaxRate", 0.0015)) if is_day_trade else float(cfg.get("taxRate", 0.003))
    return round(amount * rate)


def clamp_stop(entry_price, raw_stop, cfg):
    min_stop = round2(entry_price * (1 - float(cfg.get("hardStopPct", 0.07))))
    max_stop = round2(entry_price * (1 - float(cfg.get("minStopPct", 0.03))))
    cand = parse_float(raw_stop) or min_stop
    return round2(min(max_stop, max(min_stop, cand)))


def fetch_json(url, headers=None, timeout=6):
    req = urllib.request.Request(url, headers=headers or {"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def get_github_token():
    if GH_TOKEN_FILE.exists():
        tok = GH_TOKEN_FILE.read_text(encoding="utf-8").strip()
        if tok:
            return tok
    return None


def save_portfolio_cache(portfolio, sha):
    try:
        PORTFOLIO_CACHE_FILE.write_text(
            json.dumps({"ts": time.time(), "sha": sha, "portfolio": portfolio}, ensure_ascii=False),
            encoding="utf-8",
        )
    except Exception:
        pass


def load_portfolio(gh_token, force_refresh=False):
    if not force_refresh and PORTFOLIO_CACHE_FILE.exists():
        try:
            cached = json.loads(PORTFOLIO_CACHE_FILE.read_text(encoding="utf-8"))
            if (time.time() - float(cached.get("ts") or 0)) < PORTFOLIO_CACHE_TTL and cached.get("portfolio"):
                return cached["portfolio"], cached.get("sha")
        except Exception:
            pass
    if gh_token:
        hdr = {"Authorization": f"Bearer {gh_token}", "Accept": "application/vnd.github+json", "User-Agent": UA}
        meta = fetch_json(GH_API_URL, headers=hdr, timeout=6)
        raw = base64.b64decode(meta["content"]).decode("utf-8")
        port = json.loads(raw)
        sha = meta.get("sha")
        save_portfolio_cache(port, sha)
        return port, sha
    port = fetch_json(PORTFOLIO_URL, timeout=6)
    save_portfolio_cache(port, None)
    return port, None


def commit_portfolio(gh_token, portfolio, sha, message):
    payload = {
        "message": message,
        "content": base64.b64encode((json.dumps(portfolio, ensure_ascii=False, indent=2) + "\n").encode("utf-8")).decode("ascii"),
        "sha": sha,
    }
    hdr = {
        "Authorization": f"Bearer {gh_token}",
        "Accept": "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": UA,
    }
    req = urllib.request.Request(GH_API_URL, data=json.dumps(payload, ensure_ascii=False).encode("utf-8"), headers=hdr, method="PUT")
    with urllib.request.urlopen(req, timeout=10) as resp:
        res = json.loads(resp.read().decode("utf-8"))
        new_sha = (res.get("content") or {}).get("sha") or sha
        save_portfolio_cache(portfolio, new_sha)
        return resp.status


def fetch_twse_mis_quotes(items, include_twii=True):
    quotes = {}
    seen = set()
    channels = []
    if include_twii:
        channels.append("tse_t00.tw")
        seen.add("t00")
    for p in items:
        sym = str(p.get("sym", "")).strip()
        if not sym or sym in seen:
            continue
        seen.add(sym)
        prefix = "otc" if p.get("market") == "上櫃" else "tse"
        channels.append(f"{prefix}_{sym}.tw")
    if not channels:
        return quotes

    # Chunk by 45 channels per request to stay safely under TWSE MIS URL limits
    for i in range(0, len(channels), 45):
        chunk = channels[i:i + 45]
        url = f"https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch={'|'.join(chunk)}&json=1&delay=0"
        try:
            data = fetch_json(url, headers={"User-Agent": UA, "Referer": "https://mis.twse.com.tw/stock/fibest.jsp"}, timeout=5)
            for row in data.get("msgArray", []):
                sym = str(row.get("c", "")).strip()
                if not sym:
                    continue
                quotes[sym] = {
                    "last": parse_float(row.get("z")),
                    "open": parse_float(row.get("o")),
                    "high": parse_float(row.get("h")),
                    "low": parse_float(row.get("l")),
                    "ask1": first_book_price(row.get("a")),
                    "bid1": first_book_price(row.get("b")),
                    "vol": parse_float(row.get("v")) or 0.0,
                    "limit_up": parse_float(row.get("u")),
                    "limit_down": parse_float(row.get("w")),
                    "prev_close": parse_float(row.get("y")),
                }
        except Exception:
            pass
    return quotes


def fetch_yahoo_price(sym, market):
    for sfx in ([".TWO", ".TW"] if market == "上櫃" else [".TW", ".TWO"]):
        url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(sym + sfx)}?interval=5m&range=1d"
        try:
            data = fetch_json(url)
            meta = data.get("chart", {}).get("result", [{}])[0].get("meta", {})
            p = parse_float(meta.get("regularMarketPrice"))
            if p is not None:
                return round2(p)
        except Exception:
            continue
    return None


def load_state(today):
    if STATE_FILE.exists():
        try:
            st = json.loads(STATE_FILE.read_text(encoding="utf-8"))
            if st.get("date") == today:
                st.setdefault("highs", {})
                st.setdefault("lows", {})
                st.setdefault("bought_today", [])
                return st
        except Exception:
            pass
    return {"date": today, "highs": {}, "lows": {}, "bought_today": []}


def append_local_log(record, state):
    try:
        LOCAL_LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
        with LOCAL_LOG_FILE.open("a", encoding="utf-8") as f:
            f.write(json.dumps(record, ensure_ascii=False) + "\n")
    except Exception:
        pass


def recompute_summary(portfolio):
    cfg = portfolio.get("config") or {}
    unlimited = bool(cfg.get("unlimitedCapital", False))
    base_cap = float(cfg.get("baseCapital", 0 if unlimited else 1000000))
    positions = portfolio.get("positions") or []
    trades = portfolio.get("trades") or []

    market_val = sum((float(p.get("currentPrice") or p["entryPrice"]) * int(p.get("shares", 1000))) for p in positions)
    invested_cost = round2(sum(float(p.get("totalCost") or (float(p["entryPrice"]) * int(p.get("shares", 1000)))) for p in positions))
    buys = [t for t in trades if t.get("action") == "BUY"]
    cum_invested = round2(sum(float(t.get("netAmount") or 0) for t in buys))
    peak_invested = round2(max(float(portfolio.get("peakInvested") or 0), invested_cost))
    portfolio["peakInvested"] = peak_invested

    unrealized = round2(sum(float(p.get("unrealizedPnl") or 0) for p in positions))
    sells = [t for t in trades if t.get("action") == "SELL"]
    divs = [t for t in trades if t.get("action") == "DIVIDEND"]
    total_div = round2(sum(float(t.get("netAmount") or 0) for t in divs))
    realized = round2(sum(float(t.get("pnl") or 0) for t in sells) + total_div)

    if unlimited:
        total_equity = round2(market_val)
        total_pnl = round2(realized + unrealized)
        ret_base = peak_invested if peak_invested > 0 else (invested_cost if invested_cost > 0 else cum_invested)
        total_ret = round2((total_pnl / ret_base) * 100) if ret_base > 0 else 0.0
    else:
        total_equity = round2(float(portfolio.get("cash") or 0) + market_val)
        total_pnl = round2(total_equity - base_cap)
        total_ret = round2((total_pnl / base_cap) * 100) if base_cap > 0 else 0.0

    wins = [t for t in sells if float(t.get("pnl") or 0) > 0]
    losses = [t for t in sells if float(t.get("pnl") or 0) <= 0]
    win_rate = round2((len(wins) / len(sells)) * 100) if sells else None

    gross_win = sum(float(t.get("pnl") or 0) for t in wins)
    gross_loss = abs(sum(float(t.get("pnl") or 0) for t in losses))
    pf = round2(gross_win / gross_loss) if gross_loss > 0 else (99.0 if gross_win > 0 else None)

    mfe_vals = [float(t["mfePct"]) for t in sells if t.get("mfePct") is not None]
    mae_vals = [float(t["maePct"]) for t in sells if t.get("maePct") is not None]
    avg_mfe = round2(sum(mfe_vals) / len(mfe_vals)) if mfe_vals else None
    avg_mae = round2(sum(mae_vals) / len(mae_vals)) if mae_vals else None

    is_bear_20 = portfolio.get("marketBull20") is False
    eff_trail = float(cfg.get("bearTrailDropPct", 0.05)) if is_bear_20 else float(cfg.get("trailDropPct", 0.08))

    summary = dict(portfolio.get("summary") or {})
    summary.update({
        "unlimitedCapital": unlimited,
        "baseCapital": 0 if unlimited else base_cap,
        "cash": 0 if unlimited else round2(portfolio.get("cash") or 0),
        "investedCost": invested_cost,
        "peakInvested": peak_invested,
        "cumulativeInvested": cum_invested,
        "marketValue": round2(market_val),
        "totalEquity": total_equity,
        "totalPnl": total_pnl,
        "totalReturnPct": total_ret,
        "realizedPnl": realized,
        "unrealizedPnl": unrealized,
        "totalDividends": total_div,
        "positionCount": len(positions),
        "maxPositions": int(cfg.get("maxPositions", 0 if unlimited else 5)),
        "pendingBuyCount": len(portfolio.get("pendingBuys") or []),
        "watchlistCount": len(portfolio.get("intradayWatchlist") or []),
        "closedTrades": len(sells),
        "winCount": len(wins),
        "lossCount": len(losses),
        "winRate": win_rate,
        "profitFactor": pf,
        "avgMfePct": avg_mfe,
        "avgMaePct": avg_mae,
        "activeTrailDropPct": round(eff_trail * 100),
    })
    portfolio["summary"] = summary


def _execute_buy(portfolio, positions, held_syms, ind_counts, cand, buy_price, ref_close, today, ts_str, session_label, reason_text, trade_id_suffix, cfg, state):
    sym = str(cand["sym"])
    name = cand.get("name", sym)
    ind = cand.get("industry") or "未分類"
    lot_size = int(cfg.get("lotSize", 1000))
    unlimited = bool(cfg.get("unlimitedCapital", False))

    if unlimited:
        lots = max(1, int(cfg.get("fixedLotsPerTrade", 1)))
        shares = lots * lot_size
        gross = round2(buy_price * shares)
        fee = calc_fee(gross, cfg)
        total_cost = round2(gross + fee)
    else:
        pos_pct = float(cfg.get("positionPct", 0.20))
        raw_single_max = float(cfg.get("singleLotMaxPct", 1.0))
        single_max_pct = 1.0 if (raw_single_max <= 0 or raw_single_max >= 1.0) else raw_single_max

        cur_mkt = sum((float(p.get("currentPrice") or p["entryPrice"]) * int(p.get("shares", 1000))) for p in positions)
        cash = float(portfolio.get("cash") or 0)
        total_eq = cash + cur_mkt
        slot_budget = min(cash, total_eq * pos_pct)
        one_lot_amt = buy_price * lot_size
        one_lot_tot = one_lot_amt + calc_fee(one_lot_amt, cfg)

        fee_mult = 1 + float(cfg.get("feeRate", 0.001425)) * float(cfg.get("feeDiscount", 0.28))
        lots = int(slot_budget // (one_lot_amt * fee_mult))
        if lots == 0 and one_lot_amt <= total_eq * single_max_pct and cash >= one_lot_tot:
            lots = 1
        if lots <= 0:
            return None, f"單張需 {round(one_lot_amt):,} 元，超出資金上限"

        shares = lots * lot_size
        gross = round2(buy_price * shares)
        fee = calc_fee(gross, cfg)
        if gross + fee > cash:
            lots = max(0, lots - 1)
            if lots <= 0:
                return None, "現金不足 1 張"
            shares = lots * lot_size
            gross = round2(buy_price * shares)
            fee = calc_fee(gross, cfg)
        total_cost = round2(gross + fee)
        portfolio["cash"] = round2(cash - total_cost)

    stop_loss = clamp_stop(buy_price, cand.get("stopLoss"), cfg)

    pos_obj = {
        "sym": sym, "name": name, "market": cand.get("market", "上市"), "industry": ind,
        "entryDate": today, "entryPrice": buy_price, "currentPrice": buy_price,
        "lastPriceDate": today, "highPrice": buy_price, "lowPrice": buy_price,
        "mfePct": 0.0, "maePct": 0.0, "holdDays": 0,
        "dividendsReceived": 0, "appliedExDates": [],
        "lots": lots, "shares": shares,
        "buyFee": fee, "totalCost": total_cost, "stopLoss": stop_loss,
        "trailingActive": False, "trailingStop": None, "activeStop": stop_loss,
        "unrealizedPnl": -fee, "unrealizedPct": round2((-fee / total_cost) * 100),
        "buyScore": cand.get("score", 0), "buyReason": reason_text,
    }
    positions.append(pos_obj)
    if unlimited:
        cur_inv = sum(float(p.get("totalCost") or 0) for p in positions)
        portfolio["peakInvested"] = round2(max(float(portfolio.get("peakInvested") or 0), cur_inv))
    held_syms.add(sym)
    if ind not in ("其他", "未分類"):
        ind_counts[ind] = ind_counts.get(ind, 0) + 1

    trade = {
        "id": f"{today}-BUY-{sym}-{trade_id_suffix}", "date": today, "time": ts_str,
        "session": session_label, "action": "BUY",
        "sym": sym, "name": name, "market": cand.get("market", "上市"), "industry": ind,
        "price": buy_price, "lots": lots, "shares": shares,
        "grossAmount": gross, "fee": fee, "tax": 0, "netAmount": total_cost,
        "stopLoss": stop_loss, "refClose": ref_close,
        "reason": reason_text,
    }
    portfolio.setdefault("trades", []).append(trade)
    state.setdefault("bought_today", []).append(sym)
    append_local_log(trade, state)
    return trade, None


def process_tick(portfolio, quotes, now, state, yahoo_fetcher=fetch_yahoo_price):
    today = now.strftime("%Y-%m-%d")
    ts_str = now.strftime("%H:%M:%S")
    hhmm = now.hour * 100 + now.minute
    cfg = portfolio.get("config") or {}
    unlimited = bool(cfg.get("unlimitedCapital", False))
    max_pos = int(cfg.get("maxPositions", 0 if unlimited else 5))
    max_per_ind = int(cfg.get("maxPerIndustry", 0 if unlimited else 2))
    max_gap_up = float(cfg.get("maxGapUpPct", 0.04))
    max_gap_dn = float(cfg.get("maxGapDownPct", -0.05))
    trail_trigger = float(cfg.get("trailTriggerPct", 0.10))
    t_plus_one = bool(cfg.get("tPlusOneSellOnly", False))
    min_est_vol_ratio = float(cfg.get("intradayMinEstVolRatio", 1.5))
    min_cum_vol = int(cfg.get("intradayMinCumVol", 50))
    min_cum_turnover = float(cfg.get("intradayMinCumTurnover", 10000000))
    max_chase_pct = float(cfg.get("intradayMaxChasePct", 0.06))
    entry_start = int(cfg.get("intradayEntryStart", 905))
    entry_end = int(cfg.get("intradayEntryEnd", 1320))

    # 盤中即時大盤濾網判讀（tse_t00.tw vs twiiMa20 / twiiMa60；若 ignoreMarketFilter=True 則全天候解鎖進場）
    ignore_mkt_filter = bool(cfg.get("ignoreMarketFilter", False))
    twii_q = quotes.get("t00") or {}
    live_twii = twii_q.get("last")
    twii_ma20 = parse_float(portfolio.get("twiiMa20"))
    twii_ma60 = parse_float(portfolio.get("twiiMa60"))
    if live_twii and twii_ma20:
        live_bull20 = live_twii >= twii_ma20
    else:
        live_bull20 = portfolio.get("marketBull20") is not False
    if live_twii and twii_ma60:
        live_bull60 = live_twii >= twii_ma60
    else:
        live_bull60 = portfolio.get("marketBull60") is not False
    if ignore_mkt_filter:
        live_allow_new_buy = True
    else:
        live_allow_new_buy = bool(live_bull20 and live_bull60) if (live_twii and twii_ma20 and twii_ma60) else bool(portfolio.get("marketAllowNewBuy"))
    eff_trail_drop = float(cfg.get("bearTrailDropPct", 0.05)) if (not live_bull20) else float(cfg.get("trailDropPct", 0.08))

    positions = portfolio.get("positions") or []
    pending = portfolio.get("pendingBuys") or []
    watchlist = portfolio.get("intradayWatchlist") or []
    bought_now, sold_now, skipped_open = [], [], []
    mutated = False

    held_syms = {str(p["sym"]) for p in positions}
    bought_today_set = set(state.get("bought_today") or [])
    ind_counts = {}
    for p in positions:
        ind = p.get("industry") or "未分類"
        if ind not in ("其他", "未分類"):
            ind_counts[ind] = ind_counts.get(ind, 0) + 1

    # Phase A: 09:04~09:20 執行昨日盤後排隊買單（Ask 1 實價進場）
    due_pending = [b for b in pending if b.get("signalDate") and b["signalDate"] < today]
    if due_pending and (904 <= hhmm <= 920):
        for b in due_pending:
            if (max_pos > 0 and len(positions) >= max_pos) or not live_allow_new_buy:
                break
            sym = str(b["sym"])
            name = b.get("name", sym)
            ind = b.get("industry") or "未分類"
            if sym in held_syms or sym in bought_today_set:
                continue
            if max_per_ind > 0 and ind not in ("其他", "未分類") and ind_counts.get(ind, 0) >= max_per_ind:
                skipped_open.append({"date": today, "sym": sym, "name": name, "reason": f"同產業上限（{ind} 已達 {max_per_ind} 檔）"})
                continue

            q = quotes.get(sym) or {}
            ref_close = float(b.get("refClose") or q.get("prev_close") or 0)
            limit_up = q.get("limit_up")
            ask1 = q.get("ask1")
            last_p = q.get("last")

            if limit_up and ((ask1 is None and last_p and last_p >= limit_up) or (ask1 is not None and ask1 >= limit_up)):
                skipped_open.append({"date": today, "sym": sym, "name": name, "reason": f"開盤漲停鎖死（{limit_up}）買不到"})
                continue

            buy_price = ask1 or last_p or yahoo_fetcher(sym, b.get("market"))
            if not buy_price or buy_price <= 0:
                skipped_open.append({"date": today, "sym": sym, "name": name, "reason": "09:05 無有效開盤報價，跳過"})
                continue
            if limit_up and buy_price >= limit_up:
                skipped_open.append({"date": today, "sym": sym, "name": name, "reason": f"開盤觸及漲停（{limit_up}）不追"})
                continue
            if ref_close > 0:
                gap_pct = (buy_price - ref_close) / ref_close
                if gap_pct > max_gap_up:
                    skipped_open.append({"date": today, "sym": sym, "name": name, "price": buy_price, "reason": f"開盤跳空過高（+{gap_pct*100:.2f}%）不追"})
                    continue
                if gap_pct < max_gap_dn:
                    skipped_open.append({"date": today, "sym": sym, "name": name, "price": buy_price, "reason": f"開盤重挫（{gap_pct*100:.2f}%）取消"})
                    continue
            if buy_price <= float(b.get("stopLoss") or 0):
                skipped_open.append({"date": today, "sym": sym, "name": name, "price": buy_price, "reason": f"開盤價 {buy_price} 已跌破防守價 {b.get('stopLoss')}"})
                continue

            trade, err = _execute_buy(
                portfolio, positions, held_syms, ind_counts, b, buy_price, ref_close,
                today, ts_str, "09:05 開盤實價", f"09:05 實價進場｜{b.get('reason', '')}",
                "OPEN", cfg, state
            )
            if trade:
                bought_now.append(trade)
                bought_today_set.add(sym)
            elif err:
                skipped_open.append({"date": today, "sym": sym, "name": name, "price": buy_price, "reason": err})

        portfolio["pendingBuys"] = []
        if skipped_open:
            portfolio["skippedToday"] = skipped_open
        mutated = True

    # Phase A2: 09:05~13:20 盤中即時突破進場（觀察池 Ask 1 突破觸發價 ＋ 預估量 >= 1.5x 均量）
    if watchlist and live_allow_new_buy and (entry_start <= hhmm <= entry_end) and (max_pos <= 0 or len(positions) < max_pos):
        elapsed_mins = max(1, min(270, (now.hour * 60 + now.minute) - 540))
        vol_scale = 270.0 / max(15, elapsed_mins)
        remaining_watch = []
        for w in watchlist:
            sym = str(w.get("sym", "")).strip()
            if not sym or sym in held_syms or sym in bought_today_set or (max_pos > 0 and len(positions) >= max_pos):
                remaining_watch.append(w)
                continue
            ind = w.get("industry") or "未分類"
            if max_per_ind > 0 and ind not in ("其他", "未分類") and ind_counts.get(ind, 0) >= max_per_ind:
                remaining_watch.append(w)
                continue

            q = quotes.get(sym) or {}
            ask1 = q.get("ask1")
            last_p = q.get("last")
            open_p = q.get("open")
            high_p = q.get("high")
            low_p = q.get("low")
            limit_up = q.get("limit_up")
            cum_vol = float(q.get("vol") or 0)
            ref_close = float(w.get("prevClose") or q.get("prev_close") or 0)
            trigger_p = float(w.get("triggerPrice") or 0)
            max_buy_p = float(w.get("maxBuyPrice") or (ref_close * (1 + max_chase_pct) if ref_close > 0 else 0))
            stop_p = float(w.get("stopLoss") or 0)
            avg_vol5 = float(w.get("avgVol5") or 0)

            buy_price = ask1 or last_p
            if not buy_price or trigger_p <= 0:
                remaining_watch.append(w)
                continue
            if limit_up and ((ask1 is None and last_p and last_p >= limit_up) or buy_price >= limit_up):
                remaining_watch.append(w)
                continue
            if buy_price < trigger_p or (max_buy_p > 0 and buy_price > max_buy_p) or (stop_p > 0 and buy_price <= stop_p):
                remaining_watch.append(w)
                continue

            # 盤中 K 線防呆：必須維持紅 K（不接開高走低刀子），且不可自盤中最高點大幅回落（避開長上影線出貨）
            if open_p and buy_price < open_p:
                remaining_watch.append(w)
                continue
            if high_p and low_p and high_p > low_p:
                intraday_clv = (buy_price - low_p) / (high_p - low_p)
                pullback_from_high = (high_p - buy_price) / high_p
                if intraday_clv < 0.55 and pullback_from_high > 0.018:
                    remaining_watch.append(w)
                    continue

            # 開盤初段最低實量／成交額防呆（避免 09:05 18 倍放大被冷門十幾張小單誤觸）
            cum_turnover = cum_vol * buy_price * 1000
            if cum_vol < min_cum_vol and cum_turnover < min_cum_turnover:
                remaining_watch.append(w)
                continue

            est_vol_ratio = None
            if avg_vol5 > 0:
                if cum_vol <= 0:
                    remaining_watch.append(w)
                    continue
                est_vol_ratio = round2((cum_vol * vol_scale) / avg_vol5)
                if est_vol_ratio < min_est_vol_ratio:
                    remaining_watch.append(w)
                    continue

            vol_tag = f"・預估量 {est_vol_ratio}x" if est_vol_ratio is not None else ""
            reason_txt = f"盤中即時突破(賣一 {buy_price} ≥ 觸發 {trigger_p}{vol_tag})｜{w.get('reason', '')}"
            trade, _err = _execute_buy(
                portfolio, positions, held_syms, ind_counts, w, buy_price, ref_close,
                today, ts_str, "盤中即時突破", reason_txt,
                "INTRADAY", cfg, state
            )
            if trade:
                bought_now.append(trade)
                bought_today_set.add(sym)
                mutated = True
            else:
                remaining_watch.append(w)
        portfolio["intradayWatchlist"] = remaining_watch

    # Phase B: 既有持股盤中停損／動態移動停利防守（支援 T+0 當沖停損 0.15% 稅率 或 T+1 波段）
    just_bought_syms = {str(t["sym"]) for t in bought_now}
    remaining, live_rows, total_pnl = [], [], 0.0
    for p in positions:
        sym = str(p["sym"])
        name = p.get("name", sym)
        entry = float(p["entryPrice"])
        shares = int(p.get("shares", 1000))
        cost = float(p.get("totalCost", entry * shares))
        stop_loss = float(p["stopLoss"])
        q = quotes.get(sym) or {}

        last_p = q.get("last")
        bid1 = q.get("bid1")
        limit_dn = q.get("limit_down")
        mark_price = bid1 or last_p or yahoo_fetcher(sym, p.get("market")) or float(p.get("currentPrice") or entry)
        obs_price = last_p or mark_price

        prev_high = max(float(p.get("highPrice") or entry), float(state["highs"].get(sym, entry)), obs_price)
        prev_low = min(float(p.get("lowPrice") or entry), float(state["lows"].get(sym, entry)), obs_price)
        state["highs"][sym] = round2(prev_high)
        state["lows"][sym] = round2(prev_low)

        mfe_pct = round2(((prev_high - entry) / entry) * 100) if entry > 0 else 0.0
        mae_pct = round2(((prev_low - entry) / entry) * 100) if entry > 0 else 0.0

        trailing_active = bool(p.get("trailingActive")) or ((prev_high - entry) / entry >= trail_trigger)
        trailing_stop = round2(prev_high * (1 - eff_trail_drop)) if trailing_active else None
        active_stop = max(stop_loss, trailing_stop) if trailing_stop else stop_loss

        p["currentPrice"] = mark_price
        p["highPrice"] = round2(prev_high)
        p["lowPrice"] = round2(prev_low)
        p["mfePct"] = mfe_pct
        p["maePct"] = mae_pct
        p["trailingActive"] = trailing_active
        if trailing_stop:
            p["trailingStop"] = trailing_stop
        p["activeStop"] = active_stop

        is_same_day = bool(p.get("entryDate") and p["entryDate"] == today)
        gross = round2(mark_price * shares)
        fee = calc_fee(gross, cfg)
        tax = calc_tax(gross, cfg, is_day_trade=is_same_day)
        net = round2(gross - fee - tax)
        est_pnl = round2(net - cost)
        est_pct = round2((est_pnl / cost) * 100) if cost > 0 else 0.0

        can_sell_today = ((not t_plus_one) or (not is_same_day)) and (sym not in just_bought_syms)
        limit_down_locked = bool(limit_dn and bid1 is None and last_p and last_p <= limit_dn)

        reason = None
        if can_sell_today and not limit_down_locked:
            dt_tag = "當沖T+0" if is_same_day else "盤中觸價"
            if trailing_active and trailing_stop and mark_price <= trailing_stop:
                bear_tag = "｜大盤破月線收緊" if (not live_bull20) else ""
                reason = f"{dt_tag}(買一)｜移動停利（高點 {round2(prev_high)} 回落 -{round(eff_trail_drop*100)}%{bear_tag}）"
            elif mark_price <= stop_loss:
                reason = f"{dt_tag}(買一)｜跌破停損防守價（{stop_loss}）"

        if reason:
            trade = {
                "id": f"{today}-SELL-{sym}-{'DT' if is_same_day else 'INTRADAY'}",
                "date": today, "time": ts_str,
                "session": "盤中當沖停損" if is_same_day else "盤中觸價",
                "action": "SELL",
                "sym": sym, "name": name, "market": p.get("market", "上市"), "industry": p.get("industry", "未分類"),
                "price": mark_price, "lots": int(p.get("lots", shares // 1000)), "shares": shares,
                "grossAmount": gross, "fee": fee, "tax": tax, "netAmount": net,
                "entryPrice": entry, "entryDate": p.get("entryDate"),
                "holdDays": int(p.get("holdDays") or 0),
                "mfePct": mfe_pct, "maePct": mae_pct,
                "pnl": est_pnl, "pnlPct": est_pct, "reason": reason,
            }
            if not unlimited:
                portfolio["cash"] = round2(float(portfolio.get("cash") or 0) + net)
            portfolio.setdefault("trades", []).append(trade)
            sold_now.append(trade)
            append_local_log(trade, state)
            mutated = True
        else:
            p["unrealizedPnl"] = est_pnl
            p["unrealizedPct"] = est_pct
            total_pnl += est_pnl
            remaining.append(p)
            live_rows.append({
                "sym": sym, "name": name, "industry": p.get("industry", "未分類"),
                "price": mark_price, "active_stop": active_stop,
                "pnl": round(est_pnl), "pnl_pct": est_pct,
                "mfe_pct": mfe_pct, "mae_pct": mae_pct,
                "t_plus_one_locked": not can_sell_today,
                "limit_down_locked": limit_down_locked,
            })

    portfolio["positions"] = remaining
    if mutated:
        portfolio["marketBull20"] = live_bull20
        portfolio["marketBull60"] = live_bull60
        portfolio["marketAllowNewBuy"] = live_allow_new_buy
        portfolio["updated"] = now.isoformat()
        recompute_summary(portfolio)

    return mutated, bought_now, sold_now, skipped_open, live_rows, total_pnl, live_twii, live_allow_new_buy


def main():
    now = datetime.now(TZ)
    today = now.strftime("%Y-%m-%d")
    ts_str = now.strftime("%H:%M:%S")
    state = load_state(today)
    gh_token = get_github_token()

    try:
        portfolio, sha = load_portfolio(gh_token)
    except Exception as e:
        print(json.dumps({"status": "待同步模擬倉", "error": str(e), "updated": ts_str}, ensure_ascii=False))
        return

    positions = portfolio.get("positions") or []
    pending = portfolio.get("pendingBuys") or []
    watchlist = portfolio.get("intradayWatchlist") or []
    cfg = portfolio.get("config") or {}
    t_plus_one = bool(cfg.get("tPlusOneSellOnly", False))

    if not positions and not pending and not watchlist:
        print(json.dumps({
            "version": "sim-v3.0",
            "status": "空倉待命", "position_count": 0, "pending_count": 0, "watchlist_count": 0,
            "triggered_count": 0, "total_unrealized_pnl": 0, "t_plus_one": t_plus_one,
            "github_sync": bool(gh_token), "positions": [], "updated": ts_str,
        }, ensure_ascii=False))
        return

    quotes = fetch_twse_mis_quotes(positions + pending + watchlist, include_twii=True)
    state_attempt = copy.deepcopy(state)
    mutated, bought_now, sold_now, skipped_open, live_rows, total_pnl, live_twii, live_allow = process_tick(portfolio, quotes, now, state_attempt)

    sync_status = "無需寫回"
    if mutated:
        if gh_token and sha:
            parts = []
            if bought_now:
                parts.append("BUY:" + ",".join(t["sym"] for t in bought_now))
            if sold_now:
                parts.append("SELL:" + ",".join(t["sym"] for t in sold_now))
            if not parts:
                parts.append("QUEUE_CLEARED")
            msg = f"chore(sim): intraday {' '.join(parts)} ({today} {ts_str})"
            try:
                commit_portfolio(gh_token, portfolio, sha, msg)
                sync_status = f"已自動寫回 GitHub（{' '.join(parts)}）"
            except urllib.error.HTTPError as e:
                if e.code == 409:
                    try:
                        fresh_port, fresh_sha = load_portfolio(gh_token, force_refresh=True)
                        state_retry = copy.deepcopy(state)
                        mut2, b2, s2, sk2, lr2, tp2, lt2, la2 = process_tick(fresh_port, quotes, now, state_retry)
                        if mut2 and fresh_sha:
                            p2 = []
                            if b2:
                                p2.append("BUY:" + ",".join(t["sym"] for t in b2))
                            if s2:
                                p2.append("SELL:" + ",".join(t["sym"] for t in s2))
                            if not p2:
                                p2.append("QUEUE_CLEARED")
                            msg2 = f"chore(sim): intraday {' '.join(p2)} ({today} {ts_str})"
                            commit_portfolio(gh_token, fresh_port, fresh_sha, msg2)
                            portfolio, bought_now, sold_now, skipped_open, live_rows, total_pnl, live_twii, live_allow = fresh_port, b2, s2, sk2, lr2, tp2, lt2, la2
                            state_attempt = state_retry
                            sync_status = f"409 衝突已自動重拉重試並寫回 GitHub（{' '.join(p2)}）"
                        else:
                            portfolio, bought_now, sold_now, skipped_open, live_rows, total_pnl, live_twii, live_allow = fresh_port, b2, s2, sk2, lr2, tp2, lt2, la2
                            state_attempt = state_retry
                            sync_status = "409 衝突重拉後已無需寫回"
                    except Exception as e2:
                        sync_status = f"已寫入本地紀錄，409 重試寫回失敗：{e2}"
                else:
                    sync_status = f"已寫入本地紀錄，GitHub 寫回失敗：{e}"
            except Exception as e:
                sync_status = f"已寫入本地紀錄，GitHub 寫回失敗：{e}"
        else:
            sync_status = "已寫入 HA 本地紀錄（未設定 GitHub Token）"

    STATE_FILE.write_text(json.dumps(state_attempt, ensure_ascii=False), encoding="utf-8")

    is_bear_20 = portfolio.get("marketBull20") is False
    active_trail_pct = round((float(cfg.get("bearTrailDropPct", 0.05)) if is_bear_20 else float(cfg.get("trailDropPct", 0.08))) * 100)

    if bought_now or sold_now:
        status_txt = f"盤中成交(買{len(bought_now)}/賣{len(sold_now)})"
    elif live_rows:
        status_txt = f"即時監控中 ({len(live_rows)}檔)"
    elif portfolio.get("pendingBuys") and live_allow:
        status_txt = f"待開盤進場 ({len(portfolio['pendingBuys'])}檔排隊/{len(portfolio.get('intradayWatchlist') or [])}檔觀察)"
    elif portfolio.get("intradayWatchlist") and live_allow:
        status_txt = f"盯盤突破中 ({len(portfolio['intradayWatchlist'])}檔)"
    elif portfolio.get("intradayWatchlist"):
        status_txt = f"大盤風控待命 ({len(portfolio['intradayWatchlist'])}檔觀察)"
    else:
        status_txt = "空倉待命"

    print(json.dumps({
        "version": "sim-v3.0",
        "status": status_txt,
        "live_twii": live_twii,
        "live_allow_new_buy": live_allow,
        "ignore_market_filter": bool(cfg.get("ignoreMarketFilter", False)),
        "t_plus_one": t_plus_one,
        "position_count": len(live_rows),
        "pending_count": len(portfolio.get("pendingBuys") or []),
        "watchlist_count": len(portfolio.get("intradayWatchlist") or []),
        "triggered_count": len(bought_now) + len(sold_now),
        "total_unrealized_pnl": round(total_pnl),
        "active_trail_drop_pct": active_trail_pct,
        "github_sync": bool(gh_token),
        "last_sync": sync_status,
        "positions": live_rows,
        "updated": ts_str,
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
