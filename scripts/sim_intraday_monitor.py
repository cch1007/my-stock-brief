#!/usr/bin/env python3
import base64
import json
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


def calc_tax(amount, cfg):
    return round(amount * float(cfg.get("taxRate", 0.003)))


def clamp_stop(entry_price, raw_stop, cfg):
    min_stop = round2(entry_price * (1 - float(cfg.get("hardStopPct", 0.07))))
    max_stop = round2(entry_price * (1 - float(cfg.get("minStopPct", 0.03))))
    cand = parse_float(raw_stop) or min_stop
    return round2(min(max_stop, max(min_stop, cand)))


def fetch_json(url, headers=None, timeout=12):
    req = urllib.request.Request(url, headers=headers or {"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def get_github_token():
    if GH_TOKEN_FILE.exists():
        tok = GH_TOKEN_FILE.read_text(encoding="utf-8").strip()
        if tok:
            return tok
    return None


def load_portfolio(gh_token):
    if gh_token:
        hdr = {"Authorization": f"Bearer {gh_token}", "Accept": "application/vnd.github+json", "User-Agent": UA}
        meta = fetch_json(GH_API_URL, headers=hdr)
        raw = base64.b64decode(meta["content"]).decode("utf-8")
        return json.loads(raw), meta.get("sha")
    return fetch_json(PORTFOLIO_URL), None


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
    with urllib.request.urlopen(req, timeout=15) as resp:
        return resp.status


def fetch_twse_mis_quotes(items):
    quotes = {}
    seen = set()
    channels = []
    for p in items:
        sym = str(p["sym"])
        if sym in seen:
            continue
        seen.add(sym)
        prefix = "otc" if p.get("market") == "上櫃" else "tse"
        channels.append(f"{prefix}_{sym}.tw")
    if not channels:
        return quotes
    url = f"https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch={'|'.join(channels)}&json=1&delay=0"
    try:
        data = fetch_json(url, headers={"User-Agent": UA, "Referer": "https://mis.twse.com.tw/stock/fibest.jsp"})
        for row in data.get("msgArray", []):
            sym = str(row.get("c", "")).strip()
            if not sym:
                continue
            quotes[sym] = {
                "last": parse_float(row.get("z")),
                "ask1": first_book_price(row.get("a")),
                "bid1": first_book_price(row.get("b")),
                "limit_up": parse_float(row.get("u")),
                "limit_down": parse_float(row.get("w")),
                "prev_close": parse_float(row.get("y")),
            }
    except Exception:
        pass
    return quotes


def fetch_yahoo_price(sym, market):
    for sfx in ([".TWO", ".TW"] if market == "上櫃" else [".TW", ".TWO"]):
        url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(sym + sfx)}?range=1d&interval=1m"
        try:
            price = fetch_json(url)["chart"]["result"][0]["meta"].get("regularMarketPrice")
            if isinstance(price, (int, float)) and price > 0:
                return round2(float(price))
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
                st.setdefault("logged", [])
                return st
        except Exception:
            pass
    return {"date": today, "highs": {}, "lows": {}, "logged": []}


def append_local_log(entry, state):
    eid = entry.get("id")
    if eid and eid in state["logged"]:
        return
    if eid:
        state["logged"].append(eid)
    with LOCAL_LOG_FILE.open("a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")


def recompute_summary(portfolio):
    cfg = portfolio.get("config") or {}
    base_cap = float(cfg.get("baseCapital", 1000000))
    positions = portfolio.get("positions") or []
    trades = portfolio.get("trades") or []

    market_val = sum((float(p.get("currentPrice") or p["entryPrice"]) * int(p.get("shares", 1000))) for p in positions)
    unrealized = sum(float(p.get("unrealizedPnl") or 0) for p in positions)
    sells = [t for t in trades if t.get("action") == "SELL"]
    dividends = [t for t in trades if t.get("action") == "DIVIDEND"]
    realized = round2(sum(float(t.get("pnl") or 0) for t in sells))
    total_div = round2(sum(float(t.get("netAmount") or 0) for t in dividends))
    total_equity = round2(float(portfolio.get("cash") or 0) + market_val)
    total_pnl = round2(total_equity - base_cap)
    total_ret = round2((total_pnl / base_cap) * 100) if base_cap > 0 else 0.0

    wins = [t for t in sells if float(t.get("pnl") or 0) > 0]
    losses = [t for t in sells if float(t.get("pnl") or 0) <= 0]
    win_rate = round2((len(wins) / len(sells)) * 100) if sells else None
    gross_profit = sum(float(t.get("pnl") or 0) for t in wins)
    gross_loss = abs(sum(float(t.get("pnl") or 0) for t in losses))
    pf = round2(gross_profit / gross_loss) if gross_loss > 0 else (99.99 if gross_profit > 0 else None)

    mfe_vals = [float(t["mfePct"]) for t in sells if isinstance(t.get("mfePct"), (int, float))]
    mae_vals = [float(t["maePct"]) for t in sells if isinstance(t.get("maePct"), (int, float))]
    avg_mfe = round2(sum(mfe_vals) / len(mfe_vals)) if mfe_vals else None
    avg_mae = round2(sum(mae_vals) / len(mae_vals)) if mae_vals else None

    is_bear_20 = portfolio.get("marketBull20") is False
    eff_trail = float(cfg.get("bearTrailDropPct", 0.05)) if is_bear_20 else float(cfg.get("trailDropPct", 0.08))

    summary = dict(portfolio.get("summary") or {})
    summary.update({
        "baseCapital": base_cap,
        "cash": round2(portfolio.get("cash") or 0),
        "marketValue": round2(market_val),
        "totalEquity": total_equity,
        "totalPnl": total_pnl,
        "totalReturnPct": total_ret,
        "realizedPnl": realized,
        "unrealizedPnl": round2(unrealized),
        "totalDividends": total_div,
        "positionCount": len(positions),
        "maxPositions": int(cfg.get("maxPositions", 5)),
        "pendingBuyCount": len(portfolio.get("pendingBuys") or []),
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


def process_tick(portfolio, quotes, now, state, yahoo_fetcher=fetch_yahoo_price):
    today = now.strftime("%Y-%m-%d")
    ts_str = now.strftime("%H:%M:%S")
    hhmm = now.hour * 100 + now.minute
    cfg = portfolio.get("config") or {}
    lot_size = int(cfg.get("lotSize", 1000))
    max_pos = int(cfg.get("maxPositions", 5))
    max_per_ind = int(cfg.get("maxPerIndustry", 2))
    pos_pct = float(cfg.get("positionPct", 0.20))
    single_max_pct = float(cfg.get("singleLotMaxPct", 0.25))
    max_gap_up = float(cfg.get("maxGapUpPct", 0.04))
    max_gap_dn = float(cfg.get("maxGapDownPct", -0.05))
    trail_trigger = float(cfg.get("trailTriggerPct", 0.10))
    is_bear_20 = portfolio.get("marketBull20") is False
    eff_trail_drop = float(cfg.get("bearTrailDropPct", 0.05)) if is_bear_20 else float(cfg.get("trailDropPct", 0.08))
    t_plus_one = bool(cfg.get("tPlusOneSellOnly", True))

    positions = portfolio.get("positions") or []
    pending = portfolio.get("pendingBuys") or []
    bought_now, sold_now, skipped_open = [], [], []
    mutated = False

    # Phase A: 09:04~09:20 執行昨日盤後排隊買單（Ask 1 實價進場、漲停／跳空不追、產業上限、自動遞補備取）
    due_pending = [b for b in pending if b.get("signalDate") and b["signalDate"] < today]
    if due_pending and (904 <= hhmm <= 920):
        held_syms = {str(p["sym"]) for p in positions}
        ind_counts = {}
        for p in positions:
            ind = p.get("industry") or "其他"
            if ind != "其他":
                ind_counts[ind] = ind_counts.get(ind, 0) + 1

        for b in due_pending:
            if len(positions) >= max_pos:
                break
            sym = str(b["sym"])
            name = b.get("name", sym)
            ind = b.get("industry") or "其他"
            if sym in held_syms:
                continue
            if ind != "其他" and ind_counts.get(ind, 0) >= max_per_ind:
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
                    skipped_open.append({"date": today, "sym": sym, "name": name, "price": buy_price, "reason": f"開盤跳空過高（+{gap_pct*100:.2f}% > +{max_gap_up*100:.0f}%）不追"})
                    continue
                if gap_pct < max_gap_dn:
                    skipped_open.append({"date": today, "sym": sym, "name": name, "price": buy_price, "reason": f"開盤重挫（{gap_pct*100:.2f}%）破壞型態取消"})
                    continue

            if buy_price <= float(b.get("stopLoss") or 0):
                skipped_open.append({"date": today, "sym": sym, "name": name, "price": buy_price, "reason": f"開盤價 {buy_price} 已跌破防守價 {b.get('stopLoss')}"})
                continue

            cur_mkt = sum((float(p.get("currentPrice") or p["entryPrice"]) * int(p.get("shares", 1000))) for p in positions)
            total_eq = float(portfolio.get("cash") or 0) + cur_mkt
            cash = float(portfolio.get("cash") or 0)
            slot_budget = min(cash, total_eq * pos_pct)
            one_lot_amt = buy_price * lot_size
            one_lot_tot = one_lot_amt + calc_fee(one_lot_amt, cfg)

            fee_mult = 1 + float(cfg.get("feeRate", 0.001425)) * float(cfg.get("feeDiscount", 0.28))
            lots = int(slot_budget // (one_lot_amt * fee_mult))
            if lots == 0 and one_lot_amt <= total_eq * single_max_pct and cash >= one_lot_tot:
                lots = 1
            if lots <= 0:
                skipped_open.append({"date": today, "sym": sym, "name": name, "price": buy_price, "reason": f"單張需 {round(one_lot_amt):,} 元，超出資金上限"})
                continue

            shares = lots * lot_size
            gross = round2(buy_price * shares)
            fee = calc_fee(gross, cfg)
            if gross + fee > cash:
                lots = max(0, lots - 1)
                if lots <= 0:
                    continue
                shares = lots * lot_size
                gross = round2(buy_price * shares)
                fee = calc_fee(gross, cfg)

            total_cost = round2(gross + fee)
            portfolio["cash"] = round2(cash - total_cost)
            stop_loss = clamp_stop(buy_price, b.get("stopLoss"), cfg)

            pos_obj = {
                "sym": sym, "name": name, "market": b.get("market", "上市"), "industry": ind,
                "entryDate": today, "entryPrice": buy_price, "currentPrice": buy_price,
                "lastPriceDate": today, "highPrice": buy_price, "lowPrice": buy_price,
                "mfePct": 0.0, "maePct": 0.0, "holdDays": 0,
                "dividendsReceived": 0, "appliedExDates": [],
                "lots": lots, "shares": shares,
                "buyFee": fee, "totalCost": total_cost, "stopLoss": stop_loss,
                "trailingActive": False, "trailingStop": None, "activeStop": stop_loss,
                "unrealizedPnl": -fee, "unrealizedPct": round2((-fee / total_cost) * 100),
                "buyScore": b.get("score", 0), "buyReason": f"09:05 實價進場｜{b.get('reason', '')}",
            }
            positions.append(pos_obj)
            held_syms.add(sym)
            if ind != "其他":
                ind_counts[ind] = ind_counts.get(ind, 0) + 1

            trade = {
                "id": f"{today}-BUY-{sym}-OPEN", "date": today, "time": ts_str,
                "session": "09:05 開盤實價", "action": "BUY",
                "sym": sym, "name": name, "market": b.get("market", "上市"), "industry": ind,
                "price": buy_price, "lots": lots, "shares": shares,
                "grossAmount": gross, "fee": fee, "tax": 0, "netAmount": total_cost,
                "stopLoss": stop_loss, "refClose": ref_close,
                "reason": pos_obj["buyReason"],
            }
            portfolio.setdefault("trades", []).append(trade)
            bought_now.append(trade)
            append_local_log(trade, state)

        portfolio["pendingBuys"] = []
        if skipped_open:
            portfolio["skippedToday"] = skipped_open
        mutated = True

    # Phase B: 既有持股盤中停損／動態移動停利防守 ＋ MFE/MAE 追蹤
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

        gross = round2(mark_price * shares)
        fee = calc_fee(gross, cfg)
        tax = calc_tax(gross, cfg)
        net = round2(gross - fee - tax)
        est_pnl = round2(net - cost)
        est_pct = round2((est_pnl / cost) * 100) if cost > 0 else 0.0

        can_sell_today = (not t_plus_one) or (not p.get("entryDate")) or (p["entryDate"] < today)
        limit_down_locked = bool(limit_dn and bid1 is None and last_p and last_p <= limit_dn)

        reason = None
        if can_sell_today and not limit_down_locked:
            if trailing_active and trailing_stop and mark_price <= trailing_stop:
                bear_tag = "｜大盤破月線收緊" if is_bear_20 else ""
                reason = f"盤中觸價(買一)｜移動停利（高點 {round2(prev_high)} 回落 -{round(eff_trail_drop*100)}%{bear_tag}）"
            elif mark_price <= stop_loss:
                reason = f"盤中觸價(買一)｜跌破停損防守價（{stop_loss}）"

        if reason:
            trade = {
                "id": f"{today}-SELL-{sym}-INTRADAY", "date": today, "time": ts_str,
                "session": "盤中觸價", "action": "SELL",
                "sym": sym, "name": name, "market": p.get("market", "上市"), "industry": p.get("industry", "其他"),
                "price": mark_price, "lots": int(p.get("lots", shares // 1000)), "shares": shares,
                "grossAmount": gross, "fee": fee, "tax": tax, "netAmount": net,
                "entryPrice": entry, "entryDate": p.get("entryDate"),
                "holdDays": int(p.get("holdDays") or 0),
                "mfePct": mfe_pct, "maePct": mae_pct,
                "pnl": est_pnl, "pnlPct": est_pct, "reason": reason,
            }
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
                "sym": sym, "name": name, "industry": p.get("industry", "其他"),
                "price": mark_price, "active_stop": active_stop,
                "pnl": round(est_pnl), "pnl_pct": est_pct,
                "mfe_pct": mfe_pct, "mae_pct": mae_pct,
                "t_plus_one_locked": not can_sell_today,
                "limit_down_locked": limit_down_locked,
            })

    portfolio["positions"] = remaining
    if mutated:
        portfolio["updated"] = now.isoformat()
        recompute_summary(portfolio)

    return mutated, bought_now, sold_now, skipped_open, live_rows, total_pnl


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
    cfg = portfolio.get("config") or {}
    is_bear_20 = portfolio.get("marketBull20") is False
    active_trail_pct = round((float(cfg.get("bearTrailDropPct", 0.05)) if is_bear_20 else float(cfg.get("trailDropPct", 0.08))) * 100)

    if not positions and not pending:
        print(json.dumps({
            "status": "空倉待命", "position_count": 0, "pending_count": 0, "triggered_count": 0,
            "total_unrealized_pnl": 0, "active_trail_drop_pct": active_trail_pct,
            "github_sync": bool(gh_token), "positions": [], "updated": ts_str,
        }, ensure_ascii=False))
        return

    quotes = fetch_twse_mis_quotes(positions + pending)
    mutated, bought_now, sold_now, skipped_open, live_rows, total_pnl = process_tick(portfolio, quotes, now, state)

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
            except Exception as e:
                sync_status = f"已寫入本地紀錄，GitHub 寫回失敗：{e}"
        else:
            sync_status = "已寫入 HA 本地紀錄（未設定 GitHub Token）"

    STATE_FILE.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")

    if bought_now or sold_now:
        status_txt = f"盤中成交(買{len(bought_now)}/賣{len(sold_now)})"
    elif live_rows:
        status_txt = f"監控中 ({len(live_rows)}檔)"
    elif portfolio.get("pendingBuys"):
        status_txt = f"待09:05進場 ({len(portfolio['pendingBuys'])}檔)"
    else:
        status_txt = "空倉待命"

    print(json.dumps({
        "status": status_txt,
        "position_count": len(live_rows),
        "pending_count": len(portfolio.get("pendingBuys") or []),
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
