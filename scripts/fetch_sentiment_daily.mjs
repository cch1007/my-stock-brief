#!/usr/bin/env node
/**
 * 每日台股網路聲量 ＆ 市場多空情緒快照產生器 (v19.17)
 * 100% 免費官方公開資料：
 *   - 期交所 OpenAPI：選擇權 Put/Call Ratio、小台(MTX)/微台(TMF) 散戶多空比（含 FinMind 備援）
 *   - 證交所 MI_INDEX / STOCK_DAY_ALL：上市市場廣度（上漲/下跌/平盤/漲停/跌停/ADR%）
 *   - 證交所 MI_MARGN：上市融資維持率
 *   - PTT 股版（近 3 頁）＋ Google News 財經社群 RSS：否定反轉＋反話＋噓爆極性＋貝氏平滑＋淨化熱門話題
 *   - CNN 恐懼貪婪（含昨日／1週／1月變化）＋ Crypto 恐懼貪婪 24H ＋ Reddit ApeWisdom ＋ Stocktwits
 *   - 計算 0-100 台股綜合情緒溫度計與籌碼情緒背離警示，寫入 data/sentiment_daily.json（保留 60 日歷史）
 */
import fs from "node:fs";
import path from "node:path";

const OUT_PATH = path.resolve(process.cwd(), "data/sentiment_daily.json");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const BASE_HEADERS = { "User-Agent": UA, "Accept-Language": "zh-TW,zh;q=0.9,en-US;q=0.8" };

function fmtTwDate(d = new Date()) {
  const tw = new Date(d.getTime() + 8 * 3600000);
  const y = tw.getUTCFullYear();
  const m = String(tw.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(tw.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

function fmtTwDateTime(d = new Date()) {
  const tw = new Date(d.getTime() + 8 * 3600000);
  const y = tw.getUTCFullYear();
  const m = String(tw.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(tw.getUTCDate()).padStart(2, "0");
  const hh = String(tw.getUTCHours()).padStart(2, "0");
  const mm = String(tw.getUTCMinutes()).padStart(2, "0");
  return `${y}-${m}-${dd} ${hh}:${mm}`;
}

function _num(v) {
  if (typeof v === "number") return v;
  const s = String(v ?? "").replace(/,/g, "").replace(/%/g, "").trim();
  if (!s || s === "-" || s === "--" || s === "N/A") return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

function _toYmdNum(raw) {
  const s = String(raw || "").trim();
  let m = s.match(/^(\d{4})[\/-]?(\d{1,2})[\/-]?(\d{1,2})/);
  if (m) return parseInt(m[1], 10) * 10000 + parseInt(m[2], 10) * 100 + parseInt(m[3], 10);
  m = s.match(/^(\d{3})[\/-]?(\d{2})[\/-]?(\d{2})$/);
  if (m) return (parseInt(m[1], 10) + 1911) * 10000 + parseInt(m[2], 10) * 100 + parseInt(m[3], 10);
  m = s.match(/(\d{3})[\/年](\d{1,2})[\/月](\d{1,2})/);
  if (m) return (parseInt(m[1], 10) + 1911) * 10000 + parseInt(m[2], 10) * 100 + parseInt(m[3], 10);
  return 0;
}

function _ymdToIso(ymd) {
  if (!ymd || ymd < 20000101) return "";
  const s = String(ymd);
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

async function fetchSafe(url, opts = {}, timeoutMs = 12000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } catch (err) {
    return { ok: false, status: 0, text: "", error: String(err && err.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

const TOPIC_RULES = [
  ["台積電", /台積電|台積|護國神山|\b2330\b|\bTSMC\b/i],
  ["輝達", /輝達|\bNVDA\b|\bNVIDIA\b|黃仁勳|老黃/i],
  ["鴻海", /鴻海|海公公|\b2317\b/i],
  ["聯發科", /聯發科|發哥|\b2454\b/i],
  ["廣達", /廣達|\b2382\b/i],
  ["緯創", /緯創|\b3231\b/i],
  ["台達電", /台達電|\b2308\b/i],
  ["奇鋐", /奇鋐|\b3017\b/i],
  ["聯電", /聯電|\b2303\b/i],
  ["長榮", /長榮|\b2603\b/i],
  ["AI", /(?:^|[^A-Za-z])AI(?:$|[^A-Za-z])|人工智慧/],
  ["記憶體", /記憶體|\bDRAM\b|\bHBM\b|南亞科|華邦電|美光/i],
  ["CPO", /(?:^|[^A-Za-z])CPO(?:$|[^A-Za-z])|矽光子/i],
  ["機器人", /機器人|人形機器人/],
  ["重電", /重電|華城|中興電|士電/],
  ["高股息", /高股息/],
  ["美債", /美債|\b00679B\b|\b00687B\b/i],
  ["正2", /正2|正二|\b00631L\b|\b00663L\b|\b00675L\b|\b00685L\b/i],
  ["台指期", /台指期|小台|微台|夜盤/],
  ["聯準會", /聯準會|\bFed\b|\bFOMC\b|鮑爾/i],
  ["關稅", /關稅|川普|貿易戰/],
  ["CPI", /(?:^|[^A-Za-z])CPI(?:$|[^A-Za-z])|通膨|\bPCE\b/i],
  ["降息", /降息/],
  ["升息", /升息/],
  ["航運", /航運|貨櫃|\bSCFI\b/i],
  ["金融股", /金融股|金控/],
  ["黃金", /黃金|金價/],
  ["比特幣", /比特幣|\bBTC\b/i]
];
const ALIASED_CODES = new Set(["2330", "2317", "2454", "2382", "3231", "2308", "3017", "2303", "2603", "00679B", "00687B", "00631L", "00663L", "00675L", "00685L"]);
const SKIP_NUMS = new Set(["1000", "1500", "2000", "2500", "3000", "3500", "4000", "5000", "6000", "7000", "8000", "9000"]);

function analyzeTwSocialSentiment(pttItems, socialItems) {
  const negToBearRe = /(?:不要|別再?|勿|沒|無|切忌|不敢|難以?|休想|千萬別|哪來|何來)(?:.{0,3}?)(?:抄底|追高|買超|加碼|做多|多頭|利多|反彈|創高|大漲|看好|進場|接刀|歐印|all\s*in)|(?:反彈|拉高|漲停)(?:.{0,2}?)(?:逃命|出貨|打開|翻黑|假突破)|利多出盡|山頂洗碗|多殺多|高檔套牢|誘多/gi;
  const negToBullRe = /(?:不要|別再?|勿|沒|無|不會|止住|不怕|別怕)(?:.{0,3}?)(?:恐慌|停損|看空|崩盤|崩跌|崩|大跌|殺盤|破底|重挫|套牢|逃命|斷頭)|(?:跌停|空單|空頭|賣壓)(?:.{0,2}?)(?:打開|回補|減輕|消化|軋空|嘎空)|利空出盡|空殺空|逢低布局|越跌越買/gi;
  const bullKwRe = /利多|大漲|漲停|噴出|噴射|噴發|狂噴|大噴|直噴|噴了|噴爆|飆漲|創高|新高|抄底|買超|加碼|突破|看好|營收創|轉盈|多頭|反彈|軋空|嘎空|歐印|all\s*in|起飛|紅盤|拉尾|強勢|封板|滿血|翻紅|大賺|數錢|太神|買爆/gi;
  const bearKwRe = /利空|大跌|跌停|崩盤|崩跌|血崩|大崩|崩了|崩潰|重挫|殺盤|套牢|出貨|賣超|熔斷|跳水|停損|空頭|腰斬|破底|看空|泡沫|畢業|睡公園|丸子|塊陶|斷頭|追繳|洗碗|割肉|翻黑|綠油油|人踩人|逃命|法會|倒貨|套爆|慘賠|抬轎/gi;
  const codeRe = /(?:^|[^0-9A-Za-z])(00\d{3}[A-Z]?|[1-9]\d{3})(?![0-9A-Za-z%點億元萬塊股張口倍])/g;

  let bullScore = 0, bearScore = 0, sampleCount = 0;
  let bullPosts = 0, bearPosts = 0, neutralCount = 0;
  const topicMap = {};

  const scoreOne = (title, baseWeight, nrecRaw) => {
    const clean = String(title || "").trim();
    if (!clean) return;
    sampleCount++;
    let nbCnt = 0, nsCnt = 0;
    let stripped = clean.replace(negToBearRe, () => { nsCnt += 1.4; return " "; });
    stripped = stripped.replace(negToBullRe, () => { nbCnt += 1.4; return " "; });
    const bCnt = nbCnt + (stripped.match(bullKwRe) || []).length;
    const sCnt = nsCnt + (stripped.match(bearKwRe) || []).length;

    let w = baseWeight;
    let flipPolarity = false;
    if (nrecRaw) {
      const rv = String(nrecRaw).trim();
      if (rv === "爆") w = 2.8;
      else if (/^\d+$/.test(rv)) w = Math.min(2.4, 1 + parseInt(rv, 10) / 50);
      else if (/^X([1-9]|X)$/i.test(rv)) {
        if (rv.toUpperCase() === "XX" || parseInt(rv.slice(1), 10) >= 5) {
          w = 0.65;
          flipPolarity = true;
        } else {
          w = 0.5;
        }
      }
    }

    const diff = bCnt - sCnt;
    if (Math.abs(diff) > 0.05) {
      const isBull = flipPolarity ? (diff < 0) : (diff > 0);
      if (isBull) { bullScore += w * Math.abs(diff); bullPosts++; }
      else { bearScore += w * Math.abs(diff); bearPosts++; }
    } else {
      neutralCount++;
    }

    const seenInTitle = new Set();
    for (const [tag, re] of TOPIC_RULES) {
      if (re.test(clean) && !seenInTitle.has(tag)) {
        seenInTitle.add(tag);
        topicMap[tag] = (topicMap[tag] || 0) + 1;
      }
    }
    let m;
    codeRe.lastIndex = 0;
    while ((m = codeRe.exec(clean)) !== null) {
      const code = String(m[1] || "").toUpperCase();
      if (!code || ALIASED_CODES.has(code) || SKIP_NUMS.has(code)) continue;
      if (/^20[23]\d$/.test(code)) continue;
      if (!seenInTitle.has(code)) {
        seenInTitle.add(code);
        topicMap[code] = (topicMap[code] || 0) + 1;
      }
    }
  };

  (pttItems || []).forEach((it) => scoreOne(it && it.title, 1, it && it.nrec));
  (socialItems || []).forEach((it) => scoreOne(it && it.title, 1.15, ""));

  const PRIOR = 3;
  const rawTotal = bullScore + bearScore;
  const bullPct = Math.round(((bullScore + PRIOR) / (rawTotal + PRIOR * 2)) * 100);
  const bearPct = 100 - bullPct;
  const rawBullPct = rawTotal > 0 ? Math.round((bullScore / rawTotal) * 100) : 50;
  const hotTopicStats = Object.entries(topicMap)
    .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
    .slice(0, 6)
    .map(([tag, count]) => ({ tag, count }));

  return {
    bullPct,
    bearPct,
    rawBullPct,
    sampleCount,
    matchedCount: bullPosts + bearPosts,
    bullPosts,
    bearPosts,
    neutralCount,
    hotTopics: hotTopicStats.map((x) => x.tag),
    hotTopicStats,
    sourceLabel: (pttItems.length && socialItems.length)
      ? "PTT股版＋財經社群"
      : (pttItems.length ? "PTT股版" : "台灣財經社群")
  };
}

function parseTwBreadth(miText, sdText) {
  const mkOut = (up, down, flat, limitUp, limitDown, dateStr, source) => {
    const total = up + down + flat;
    if (total < 200) return null;
    const active = up + down;
    const adrPct = active > 0 ? +((up / active) * 100).toFixed(1) : 50;
    const upDownRatio = +(up / Math.max(1, down)).toFixed(2);
    return { up, down, flat, limitUp, limitDown, total, adrPct, upDownRatio, date: dateStr || "", source };
  };
  try {
    const miRaw = JSON.parse(miText || "null");
    if (miRaw && Array.isArray(miRaw.tables)) {
      const miTbl = miRaw.tables.find((tb) => {
        const flds = Array.isArray(tb.fields) ? tb.fields : [];
        const rows = Array.isArray(tb.data) ? tb.data : [];
        return rows.length > 200 && flds.some((f) => String(f).includes("證券代號")) && flds.some((f) => String(f).includes("收盤價"));
      });
      if (miTbl) {
        const flds = miTbl.fields || [];
        const cIdx = flds.findIndex((f) => String(f).includes("收盤價"));
        const sIdx = flds.findIndex((f) => String(f).includes("漲跌(") || String(f) === "漲跌(+/-)");
        const dIdx = flds.findIndex((f) => String(f).includes("漲跌價差"));
        if (cIdx >= 0 && dIdx >= 0) {
          let up = 0, down = 0, flat = 0, limitUp = 0, limitDown = 0;
          (miTbl.data || []).forEach((row) => {
            const code = String(row[0] || "").trim();
            if (!/^[1-9]\d{3}$/.test(code)) return;
            const close = _num(row[cIdx]);
            if (isNaN(close) || close <= 0) return;
            const signRaw = sIdx >= 0 ? String(row[sIdx] || "").replace(/<[^>]+>/g, "").trim() : "";
            if (/X/i.test(signRaw)) return;
            const rawDiff = _num(row[dIdx]);
            if (isNaN(rawDiff)) return;
            const diff = signRaw.includes("-") ? -Math.abs(rawDiff) : (signRaw.includes("+") ? Math.abs(rawDiff) : rawDiff);
            if (diff > 0) up++;
            else if (diff < 0) down++;
            else flat++;
            const prev = close - diff;
            if (prev > 0) {
              const pct = (diff / prev) * 100;
              if (pct >= 9.5) limitUp++;
              else if (pct <= -9.5) limitDown++;
            }
          });
          const dt = _ymdToIso(_toYmdNum(miRaw.date || ""));
          const out = mkOut(up, down, flat, limitUp, limitDown, dt, "TWSE MI_INDEX");
          if (out) return out;
        }
      }
    }
  } catch (_) {}

  try {
    const sdRaw = JSON.parse(sdText || "null");
    if (Array.isArray(sdRaw) && sdRaw.length > 200) {
      let up = 0, down = 0, flat = 0, limitUp = 0, limitDown = 0, dt = "";
      sdRaw.forEach((row) => {
        const code = String(row.Code || "").trim();
        if (!/^[1-9]\d{3}$/.test(code)) return;
        const close = _num(row.ClosingPrice);
        const chgStr = String(row.Change || "").trim();
        if (isNaN(close) || close <= 0 || /X/i.test(chgStr)) return;
        const diff = _num(chgStr);
        if (isNaN(diff)) return;
        if (!dt && row.Date) dt = _ymdToIso(_toYmdNum(row.Date));
        if (diff > 0) up++;
        else if (diff < 0) down++;
        else flat++;
        const prev = close - diff;
        if (prev > 0) {
          const pct = (diff / prev) * 100;
          if (pct >= 9.5) limitUp++;
          else if (pct <= -9.5) limitDown++;
        }
      });
      const out = mkOut(up, down, flat, limitUp, limitDown, dt, "TWSE OpenAPI");
      if (out) return out;
    }
  } catch (_) {}
  return null;
}

function computeCompositeSentiment(st, ctx = {}) {
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const factors = [];
  const addF = (key, name, score, weight, raw) => {
    if (typeof score !== "number" || isNaN(score)) return;
    factors.push({ key, name, score: Math.round(clamp(score, 0, 100)), weight, raw });
  };

  const hasMtx = typeof st.retailRatio === "number" && !isNaN(st.retailRatio);
  const hasTmf = typeof st.microRetailRatio === "number" && !isNaN(st.microRetailRatio);
  const retailAvg = hasMtx && hasTmf ? (st.retailRatio + st.microRetailRatio) / 2 : (hasMtx ? st.retailRatio : (hasTmf ? st.microRetailRatio : null));
  if (retailAvg !== null) {
    addF("retail", "小台/微台散戶(反)", 50 + retailAvg * 1.8, 22, `${retailAvg > 0 ? "+" : ""}${retailAvg.toFixed(1)}%`);
  }
  if (typeof st.pcRatio === "number" && !isNaN(st.pcRatio)) {
    addF("pcRatio", "選擇權 P/C", 50 + (st.pcRatio - 100) * 1.0, 18, `${st.pcRatio.toFixed(1)}%`);
  }
  if (st.breadth && typeof st.breadth.adrPct === "number") {
    addF("breadth", "市場廣度(漲跌比)", st.breadth.adrPct, 16, `${st.breadth.adrPct.toFixed(0)}%`);
  }
  if (typeof ctx.maintRatio === "number" && ctx.maintRatio > 0) {
    addF("maintRatio", "融資維持率", 50 + (ctx.maintRatio - 160) * 1.75, 14, `${ctx.maintRatio.toFixed(1)}%`);
  }
  if (typeof st.cnnScore === "number" && !isNaN(st.cnnScore)) {
    addF("cnn", "CNN 恐懼貪婪", st.cnnScore, 12, `${Math.round(st.cnnScore)}`);
  }
  if (typeof ctx.vix === "number" && ctx.vix > 0) {
    addF("vix", "VIX 恐慌指數", 50 + (20 - ctx.vix) * 3.0, 10, `${ctx.vix.toFixed(2)}`);
  }
  if (typeof st.bullPct === "number" && !isNaN(st.bullPct) && (st.sampleCount || 0) > 0) {
    const pttW = (st.matchedCount || 0) >= 3 ? 8 : 3;
    addF("ptt", "PTT/社群聲量", st.bullPct, pttW, `${st.bullPct}%`);
  }
  if (factors.length < 4 && typeof st.cryptoScore === "number" && !isNaN(st.cryptoScore)) {
    addF("crypto", "Crypto 24H", st.cryptoScore, 8, `${Math.round(st.cryptoScore)}`);
  }
  if (!factors.length) return null;

  const totalW = factors.reduce((a, f) => a + f.weight, 0);
  const score = Math.round(factors.reduce((a, f) => a + f.score * f.weight, 0) / totalW);
  let level = "neutral", label = "情緒中性", tone = "amber", hint = "多空拉鋸・順勢區間觀察";
  if (score <= 20) { level = "extreme_fear"; label = "極度恐慌"; tone = "emerald"; hint = "情緒冰點・逆勢分批佈局區"; }
  else if (score <= 39) { level = "fear"; label = "情緒偏冷"; tone = "teal"; hint = "籌碼沉澱・伺機逢低承接"; }
  else if (score <= 60) { level = "neutral"; label = "情緒中性"; tone = "amber"; hint = "多空拉鋸・順勢區間觀察"; }
  else if (score <= 79) { level = "greed"; label = "情緒偏熱"; tone = "orange"; hint = "市場偏樂觀・嚴守移動停利"; }
  else { level = "extreme_greed"; label = "極度過熱"; tone = "red"; hint = "追價過熱・警戒反轉與降槓桿"; }

  const alerts = [];
  const retailHot = (retailAvg !== null && retailAvg >= 10) || ((st.matchedCount || 0) >= 4 && st.bullPct >= 68);
  const instWeak = (typeof st.pcRatio === "number" && st.pcRatio < 95) || (st.breadth && st.breadth.adrPct < 42);
  if (retailHot && instWeak) {
    alerts.push({
      type: "overheat_divergence",
      severity: "warn",
      title: "高檔誘多／散戶接刀警戒",
      detail: "散戶或網路聲量明顯偏多，但選擇權與盤面廣度未同步走強，慎防高檔震盪。"
    });
  }
  const retailShort = retailAvg !== null && retailAvg <= -10;
  const marketSupport = (typeof st.pcRatio === "number" && st.pcRatio >= 102) || (st.breadth && st.breadth.adrPct >= 52);
  if (retailShort && marketSupport) {
    alerts.push({
      type: "squeeze_opportunity",
      severity: "bull",
      title: "散戶偏空／軋空燃料充沛",
      detail: "散戶期貨明顯偏空且大盤籌碼／廣度有撐，具備軋空推升動能。"
    });
  }
  if (typeof ctx.twiiPct === "number" && ctx.twiiPct >= 0.35 && st.breadth && st.breadth.adrPct < 38) {
    alerts.push({
      type: "weighted_pull",
      severity: "info",
      title: "權值撐盤・中小偏弱",
      detail: `大盤漲 ${ctx.twiiPct.toFixed(2)}% 但上市上漲家數僅佔 ${st.breadth.adrPct.toFixed(0)}%，屬權值拉抬格局，追中小宜謹慎。`
    });
  }

  return { score, level, label, tone, hint, factorCount: factors.length, factors, alerts };
}

function calcMaintRatio(margnText, miText, sdText) {
  try {
    const mgObj = JSON.parse(margnText || "{}");
    const mgYmd = _toYmdNum(mgObj && mgObj.date ? mgObj.date : "");
    if (!mgYmd || !Array.isArray(mgObj.tables)) return null;
    const priceMap = {};
    try {
      const miRaw = JSON.parse(miText || "null");
      if (miRaw && _toYmdNum(miRaw.date || "") === mgYmd && Array.isArray(miRaw.tables)) {
        const tbl = miRaw.tables.find((tb) => Array.isArray(tb.data) && tb.data.length > 100 && Array.isArray(tb.fields) && tb.fields.some((f) => String(f).includes("證券代號")) && tb.fields.some((f) => String(f).includes("收盤價")));
        if (tbl) {
          const cIdx = tbl.fields.findIndex((f) => String(f).includes("收盤價"));
          tbl.data.forEach((r) => { const c = String(r[0] || "").trim(); const p = _num(r[cIdx]); if (c && p > 0) priceMap[c] = p; });
        }
      }
    } catch (_) {}
    if (Object.keys(priceMap).length < 100) {
      try {
        const sdArr = JSON.parse(sdText || "null");
        if (Array.isArray(sdArr) && sdArr.length > 100 && _toYmdNum(sdArr[0].Date || "") === mgYmd) {
          sdArr.forEach((r) => { const c = String(r.Code || "").trim(); const p = _num(r.ClosingPrice); if (c && p > 0) priceMap[c] = p; });
        }
      } catch (_) {}
    }
    if (Object.keys(priceMap).length < 100) return null;
    let totalMarginAmtK = 0, stockTbl = null;
    mgObj.tables.forEach((tb) => {
      (tb.data || []).forEach((row) => {
        if (String(row[0] || "").includes("融資金額")) {
          const v = _num(row[5]);
          if (v > 0) totalMarginAmtK = v;
        }
      });
      if ((tb.data || []).length > 100 && (tb.fields || []).some((f) => String(f).includes("代號"))) stockTbl = tb;
    });
    if (!totalMarginAmtK || !stockTbl) return null;
    let mBalIdx = (stockTbl.fields || []).findIndex((f) => String(f).includes("今日餘額"));
    if (mBalIdx < 0 || mBalIdx > 8) mBalIdx = 6;
    let totalMktValK = 0, totalLots = 0, matchedLots = 0, matchedCnt = 0;
    stockTbl.data.forEach((row) => {
      const code = String(row[0] || "").trim();
      const lots = _num(row[mBalIdx]);
      if (lots > 0) {
        totalLots += lots;
        const cp = priceMap[code];
        if (cp > 0) { totalMktValK += lots * cp; matchedLots += lots; matchedCnt++; }
      }
    });
    if (matchedCnt < 100 || totalMktValK <= 0) return null;
    const rawRatio = +((totalMktValK / totalMarginAmtK) * 100).toFixed(2);
    const cov = totalLots > 0 ? matchedLots / totalLots : 1;
    const adj = (cov >= 0.8 && cov < 0.99) ? +((totalMktValK / (totalMarginAmtK * cov)) * 100).toFixed(2) : rawRatio;
    const finalR = (adj >= 80 && adj <= 350) ? adj : rawRatio;
    return (finalR >= 80 && finalR <= 350) ? finalR : null;
  } catch (_) { return null; }
}

async function main() {
  const todayTw = fmtTwDate();
  const updatedAt = fmtTwDateTime();
  const fmStart = fmtTwDate(new Date(Date.now() - 20 * 86400000));

  let prevDoc = { version: 1, latest: {}, history: [] };
  if (fs.existsSync(OUT_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(OUT_PATH, "utf8"));
      if (parsed && typeof parsed === "object") prevDoc = parsed;
    } catch (_) {}
  }
  const prevLatest = (prevDoc && prevDoc.latest && typeof prevDoc.latest === "object") ? prevDoc.latest : {};

  console.log(`[sentiment] Fetching daily market sentiment (${updatedAt} TW)...`);
  const reqs = {
    taifexPcOa: fetchSafe("https://openapi.taifex.com.tw/v1/PutCallRatio", { headers: BASE_HEADERS }),
    fmTxoDaily: fetchSafe(`https://api.finmindtrade.com/api/v4/data?dataset=TaiwanOptionDaily&data_id=TXO&start_date=${fmtTwDate(new Date(Date.now() - 10 * 86400000))}`, { headers: BASE_HEADERS }, 15000),
    taifexOa: fetchSafe("https://openapi.taifex.com.tw/v1/MarketDataOfMajorInstitutionalTradersDetailsOfFuturesContractsBytheDate", { headers: BASE_HEADERS }),
    taifexFutDaily: fetchSafe("https://openapi.taifex.com.tw/v1/DailyMarketReportFut", { headers: BASE_HEADERS }),
    fmMtx: fetchSafe(`https://api.finmindtrade.com/api/v4/data?dataset=TaiwanFuturesInstitutionalInvestors&data_id=MTX&start_date=${fmStart}`, { headers: BASE_HEADERS }),
    fmTmf: fetchSafe(`https://api.finmindtrade.com/api/v4/data?dataset=TaiwanFuturesInstitutionalInvestors&data_id=TMF&start_date=${fmStart}`, { headers: BASE_HEADERS }),
    fmMtxDaily: fetchSafe(`https://api.finmindtrade.com/api/v4/data?dataset=TaiwanFuturesDaily&data_id=MTX&start_date=${fmStart}`, { headers: BASE_HEADERS }),
    fmTmfDaily: fetchSafe(`https://api.finmindtrade.com/api/v4/data?dataset=TaiwanFuturesDaily&data_id=TMF&start_date=${fmStart}`, { headers: BASE_HEADERS }),
    miIndexAll: fetchSafe("https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?response=json&type=ALLBUT0999", { headers: BASE_HEADERS }),
    stockDayAll: fetchSafe("https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL", { headers: BASE_HEADERS }),
    margn: fetchSafe("https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?selectType=ALL&response=json", { headers: BASE_HEADERS }),
    ptt: fetchSafe("https://www.ptt.cc/bbs/Stock/index.html", { headers: { "User-Agent": UA, Cookie: "over18=1" } }),
    pttAtom: fetchSafe("https://www.ptt.cc/atom/stock.xml", { headers: { "User-Agent": UA } }),
    socialRss: fetchSafe("https://news.google.com/rss/search?q=" + encodeURIComponent("台股 (Threads OR Dcard OR PTT OR 網友 OR 熱議) when:2d") + "&hl=zh-TW&gl=TW&ceid=TW:zh-Hant", { headers: BASE_HEADERS }),
    pttNewsRss: fetchSafe("https://news.google.com/rss/search?q=" + encodeURIComponent("PTT 股版 OR 批踢踢 台股 OR 鄉民 台股 when:3d") + "&hl=zh-TW&gl=TW&ceid=TW:zh-Hant", { headers: BASE_HEADERS }),
    cnn: fetchSafe("https://production.dataviz.cnn.io/index/fearandgreed/graphdata", { headers: { "User-Agent": UA, Accept: "application/json, text/plain, */*", Referer: "https://edition.cnn.com/", Origin: "https://edition.cnn.com" } }),
    cryptoFg: fetchSafe("https://api.alternative.me/fng/?limit=7", { headers: BASE_HEADERS }),
    apeReddit: fetchSafe("https://apewisdom.io/api/v1.0/filter/all-stocks/page/1", { headers: BASE_HEADERS }),
    stNvda: fetchSafe("https://api.stocktwits.com/api/2/streams/symbol/NVDA.json", { headers: BASE_HEADERS }),
    stTsm: fetchSafe("https://api.stocktwits.com/api/2/streams/symbol/TSM.json", { headers: BASE_HEADERS }),
    vix: fetchSafe("https://query1.finance.yahoo.com/v8/finance/chart/%5EVIX?interval=1d&range=5d", { headers: BASE_HEADERS }),
    twii: fetchSafe("https://query1.finance.yahoo.com/v8/finance/chart/%5ETWII?interval=1d&range=5d", { headers: BASE_HEADERS })
  };

  const keys = Object.keys(reqs);
  const resArr = await Promise.all(keys.map((k) => reqs[k]));
  const fMap = Object.fromEntries(keys.map((k, i) => [k, resArr[i]]));

  const st = {};

  // 1) MTX / TMF 散戶多空比（期交所 OpenAPI 優先 + FinMind 雙源備援與日變動）
  try {
    const oaArr = JSON.parse((fMap.taifexOa.ok && fMap.taifexOa.text) || "[]");
    const futDailyArr = JSON.parse((fMap.taifexFutDaily.ok && fMap.taifexFutDaily.text) || "[]");
    const totalOi = {};
    if (Array.isArray(futDailyArr)) {
      futDailyArr.forEach((r) => {
        const code = String(r.Contract || r["契約"] || "").trim().toUpperCase();
        if (code !== "MTX" && code !== "TMF") return;
        const cm = String(r["ContractMonth(Week)"] || r.ContractMonth || r["到期月份(週別)"] || "").trim();
        if (cm.includes("/")) return;
        const sess = String(r.TradingSession || r["交易時段"] || "");
        if (sess && /after|盤後/i.test(sess)) return;
        const oi = _num(r.OpenInterest ?? r["未沖銷契約數"]);
        if (!isNaN(oi) && oi > 0) totalOi[code] = (totalOi[code] || 0) + oi;
      });
    }
    const calcFm = (code, fmRes, fmDailyRes) => {
      try {
        const arr = JSON.parse((fmRes.ok && fmRes.text) || "{}").data || [];
        if (!arr.length) return null;
        const byDate = {};
        arr.forEach((r) => {
          const d = String(r.date || "").slice(0, 10);
          const l = _num(r.long_open_interest_balance_volume), s = _num(r.short_open_interest_balance_volume);
          if (d && !isNaN(l) && !isNaN(s)) {
            if (!byDate[d]) byDate[d] = { net: 0, gross: 0 };
            byDate[d].net += (l - s);
            byDate[d].gross += Math.abs(l) + Math.abs(s);
          }
        });
        const oiByDate = {};
        try {
          const dArr = JSON.parse((fmDailyRes.ok && fmDailyRes.text) || "{}").data || [];
          dArr.forEach((r) => {
            const sess = String(r.trading_session || "");
            if (sess && sess !== "position") return;
            if (String(r.contract_date || "").includes("/")) return;
            const d = String(r.date || "").slice(0, 10);
            const oi = _num(r.open_interest);
            if (d && oi > 0) oiByDate[d] = (oiByDate[d] || 0) + oi;
          });
        } catch (_) {}
        const dates = Object.keys(byDate).sort().reverse();
        if (!dates.length) return null;
        const evalD = (d) => {
          const mkt = oiByDate[d] || (d === dates[0] ? totalOi[code] : 0) || (byDate[d].gross * 0.65);
          if (!(mkt > 0)) return null;
          const r = +((-byDate[d].net / mkt) * 100).toFixed(2);
          return (r >= -100 && r <= 100) ? r : null;
        };
        const cur = evalD(dates[0]);
        if (cur === null) return null;
        const prev = dates.length >= 2 ? evalD(dates[1]) : null;
        return { ratio: cur, change: prev !== null ? +(cur - prev).toFixed(2) : null, date: dates[0] };
      } catch (_) { return null; }
    };
    const pickVal = (obj, keysList, re) => {
      for (const k of keysList) { if (obj[k] !== undefined && obj[k] !== "") { const v = _num(obj[k]); if (!isNaN(v)) return v; } }
      for (const k of Object.keys(obj)) { if (!/amount|value|金額|千元/i.test(k) && re.test(k)) { const v = _num(obj[k]); if (!isNaN(v)) return v; } }
      return NaN;
    };
    const calcOa = (code, nameRe) => {
      if (!Array.isArray(oaArr) || !oaArr.length) return null;
      const rows = oaArr.filter((r) => nameRe.test(String(r.ContractCode || r["商品名稱"] || "")) && /外資|投信|自營/.test(String(r.Item || r["身分別"] || r.Identity || "")));
      if (!rows.length) return null;
      let instNet = 0, instGross = 0, gotAny = false;
      rows.forEach((r) => {
        const l = pickVal(r, ["OpenInterestLongLot", "LongOpenInterest", "未平倉餘額多方口數"], /(?:open.*interest.*long|未平倉.*多方.*口)/i);
        const s = pickVal(r, ["OpenInterestShortLot", "ShortOpenInterest", "未平倉餘額空方口數"], /(?:open.*interest.*short|未平倉.*空方.*口)/i);
        let n = pickVal(r, ["OpenInterestNetLot", "NetOpenInterest", "未平倉餘額多空淨額口數"], /(?:open.*interest.*(?:net|diff)|未平倉.*淨額.*口)/i);
        if (isNaN(n) && !isNaN(l) && !isNaN(s)) n = l - s;
        if (!isNaN(n)) { instNet += n; gotAny = true; }
        if (!isNaN(l)) instGross += Math.abs(l);
        if (!isNaN(s)) instGross += Math.abs(s);
      });
      const mkt = totalOi[code] || (instGross * 0.65);
      if (!gotAny || !(mkt > 0)) return null;
      const ratio = +((-instNet / mkt) * 100).toFixed(2);
      return (ratio >= -100 && ratio <= 100) ? ratio : null;
    };

    const oaDate = Array.isArray(oaArr) && oaArr[0] ? _ymdToIso(_toYmdNum(oaArr[0].Date || oaArr[0]["日期"] || "")) : "";
    const oaMtx = calcOa("MTX", /小型臺指|MTX/i);
    const fmMtx = calcFm("MTX", fMap.fmMtx, fMap.fmMtxDaily);
    if (typeof oaMtx === "number") {
      st.retailRatio = oaMtx; st.retailSource = "期交所OpenAPI";
      if (oaDate) st.retailDate = oaDate;
      if (fmMtx && typeof fmMtx.change === "number") st.retailChange = fmMtx.change;
    } else if (fmMtx) {
      st.retailRatio = fmMtx.ratio; st.retailSource = "FinMind";
      if (fmMtx.date) st.retailDate = fmMtx.date;
      if (typeof fmMtx.change === "number") st.retailChange = fmMtx.change;
    }

    const oaTmf = calcOa("TMF", /微型臺指|TMF/i);
    const fmTmf = calcFm("TMF", fMap.fmTmf, fMap.fmTmfDaily);
    if (typeof oaTmf === "number") {
      st.microRetailRatio = oaTmf;
      if (!st.retailSource) st.retailSource = "期交所OpenAPI";
      if (!st.retailDate && oaDate) st.retailDate = oaDate;
      if (fmTmf && typeof fmTmf.change === "number") st.microRetailChange = fmTmf.change;
    } else if (fmTmf) {
      st.microRetailRatio = fmTmf.ratio;
      if (!st.retailSource) st.retailSource = "FinMind";
      if (!st.retailDate && fmTmf.date) st.retailDate = fmTmf.date;
      if (typeof fmTmf.change === "number") st.microRetailChange = fmTmf.change;
    }
  } catch (e) { console.warn("[sentiment] retail err:", e.message); }

  // 2) 選擇權 P/C Ratio（期交所 OpenAPI -> FinMind TXO 每日未平倉精算 -> 期交所 HTML）
  try {
    const pcArr = JSON.parse((fMap.taifexPcOa.ok && fMap.taifexPcOa.text) || "[]");
    if (Array.isArray(pcArr) && pcArr.length) {
      const rows = pcArr.map((r) => ({
        ymd: _toYmdNum(r.Date || r.trade_date || r["日期"] || ""),
        val: _num(r.PutCallRatio ?? r.PutCallOIRatio ?? r.put_call_oi_ratio ?? r["買賣權未平倉量比率%"])
      })).filter((x) => x.ymd > 0 && !isNaN(x.val) && x.val > 0 && x.val < 500).sort((a, b) => b.ymd - a.ymd);
      if (rows.length) {
        st.pcRatio = +rows[0].val.toFixed(2);
        st.pcDate = _ymdToIso(rows[0].ymd);
        st.pcSource = "期交所OpenAPI";
        if (rows.length >= 2) st.pcRatioChange = +(rows[0].val - rows[1].val).toFixed(2);
      }
    }
    if (typeof st.pcRatio !== "number") {
      try {
        const txoArr = JSON.parse((fMap.fmTxoDaily.ok && fMap.fmTxoDaily.text) || "{}").data || [];
        const byDate = {};
        txoArr.forEach((r) => {
          const sess = String(r.trading_session || "");
          if (sess && sess !== "position") return;
          const d = String(r.date || "").slice(0, 10);
          const cp = String(r.call_put || "").toLowerCase();
          const oi = _num(r.open_interest);
          if (!d || isNaN(oi) || oi <= 0) return;
          if (!byDate[d]) byDate[d] = { put: 0, call: 0 };
          if (cp === "put") byDate[d].put += oi;
          else if (cp === "call") byDate[d].call += oi;
        });
        const ds = Object.keys(byDate).filter((d) => byDate[d].put > 0 && byDate[d].call > 0).sort().reverse();
        if (ds.length) {
          const r0 = +((byDate[ds[0]].put / byDate[ds[0]].call) * 100).toFixed(2);
          if (r0 > 10 && r0 < 500) {
            st.pcRatio = r0;
            st.pcDate = ds[0];
            st.pcSource = "FinMind TXO精算";
            if (ds.length >= 2) {
              const r1 = (byDate[ds[1]].put / byDate[ds[1]].call) * 100;
              if (r1 > 10 && r1 < 500) st.pcRatioChange = +(r0 - r1).toFixed(2);
            }
          }
        }
      } catch (_) {}
    }
    if (typeof st.pcRatio !== "number") {
      const htmlRes = await fetchSafe("https://www.taifex.com.tw/cht/3/pcRatio", { headers: BASE_HEADERS });
      const trs = (htmlRes.text || "").match(/<tr[^>]*>\s*<td[^>]*>\s*20\d{2}\/\d{1,2}\/\d{1,2}[\s\S]*?<\/tr>/gi) || [];
      const vals = trs.slice(0, 2).map((tr) => {
        const dm = tr.match(/(20\d{2}\/\d{1,2}\/\d{1,2})/);
        const ns = (tr.replace(/<[^>]+>/g, " ").match(/\d[\d,]*\.\d+/g) || []).map((x) => parseFloat(x.replace(/,/g, "")));
        return { dt: dm ? _ymdToIso(_toYmdNum(dm[1])) : "", val: ns.length ? ns[ns.length - 1] : NaN };
      }).filter((x) => !isNaN(x.val) && x.val > 0);
      if (vals.length) {
        st.pcRatio = +vals[0].val.toFixed(2);
        st.pcDate = vals[0].dt;
        st.pcSource = "期交所HTML";
        if (vals.length >= 2) st.pcRatioChange = +(vals[0].val - vals[1].val).toFixed(2);
      }
    }
  } catch (e) { console.warn("[sentiment] pcRatio err:", e.message); }

  // 3) 台股市場廣度（MI_INDEX / STOCK_DAY_ALL）
  const breadth = parseTwBreadth(fMap.miIndexAll.text, fMap.stockDayAll.text);
  if (breadth) st.breadth = breadth;

  // 4) PTT 股版（抓最新 3 頁提高樣本代表性）＋ 台灣財經社群 RSS
  try {
    const pttPages = [];
    if (fMap.ptt.ok && fMap.ptt.text) {
      pttPages.push(fMap.ptt.text);
      let curHtml = fMap.ptt.text;
      for (let i = 0; i < 2; i++) {
        const pm = curHtml.match(/href="(\/bbs\/Stock\/index\d+\.html)"[^>]*>&lsaquo; 上頁/);
        if (!pm) break;
        const pNext = await fetchSafe("https://www.ptt.cc" + pm[1], { headers: { "User-Agent": UA, Cookie: "over18=1" } }, 8000);
        if (!pNext.ok || !pNext.text) break;
        pttPages.push(pNext.text);
        curHtml = pNext.text;
      }
    }
    const pttItems = [];
    pttPages.join("\n").split('<div class="r-ent">').slice(1).forEach((blk) => {
      const tm = blk.match(/<div class="title">[\s\S]*?<a[^>]*>([^<]+)<\/a>/);
      if (!tm) return;
      const title = tm[1].trim();
      if (/^\[公告\]/.test(title)) return;
      const nrecM = blk.match(/<div class="nrec">[^<]*<span[^>]*>([^<]+)<\/span>/);
      pttItems.push({ title, nrec: nrecM ? nrecM[1].trim() : "" });
    });
    // 備援：PTT 官方 Atom XML (https://www.ptt.cc/atom/stock.xml)
    if (!pttItems.length && fMap.pttAtom && fMap.pttAtom.ok && fMap.pttAtom.text) {
      fMap.pttAtom.text.split("<entry>").slice(1, 45).forEach((ent) => {
        const tm = ent.match(/<title[^>]*>([\s\S]*?)<\/title>/);
        if (!tm) return;
        const title = tm[1].replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
        if (title && !/^\[公告\]/.test(title)) pttItems.push({ title, nrec: "" });
      });
    }
    const socialItems = [];
    const seenSoc = new Set();
    const pushRss = (xml, limit = 25) => {
      String(xml || "").split("<item>").slice(1, limit + 1).forEach((blk) => {
        const tm = blk.match(/<title>([\s\S]*?)<\/title>/);
        if (!tm) return;
        const title = tm[1].replace(/<!\[CDATA\[|\]\]>/g, "").replace(/\s*-\s*[^-]+$/, "").trim();
        const k = title.slice(0, 18);
        if (title && !seenSoc.has(k)) { seenSoc.add(k); socialItems.push({ title }); }
      });
    };
    pushRss(fMap.socialRss && fMap.socialRss.ok && fMap.socialRss.text, 25);
    pushRss(fMap.pttNewsRss && fMap.pttNewsRss.ok && fMap.pttNewsRss.text, 25);
    if (pttItems.length || socialItems.length) {
      Object.assign(st, analyzeTwSocialSentiment(pttItems, socialItems));
    }
  } catch (e) { console.warn("[sentiment] ptt/social err:", e.message); }

  // 5) CNN 恐懼貪婪（含昨日／1週／1月對比）
  try {
    const fg = JSON.parse((fMap.cnn.ok && fMap.cnn.text) || "{}").fear_and_greed;
    if (fg && typeof fg.score === "number") {
      st.cnnScore = Math.round(fg.score);
      const rMap = { "extreme fear": "極度恐懼", fear: "恐懼", neutral: "中性", greed: "貪婪", "extreme greed": "極度貪婪" };
      st.cnnLabel = rMap[String(fg.rating || "").toLowerCase()] || fg.rating || "";
      if (typeof fg.previous_close === "number") {
        st.cnnPrevClose = Math.round(fg.previous_close);
        st.cnnDelta1d = +(fg.score - fg.previous_close).toFixed(1);
      }
      if (typeof fg.previous_1_week === "number") {
        st.cnnPrev1w = Math.round(fg.previous_1_week);
        st.cnnDelta1w = +(fg.score - fg.previous_1_week).toFixed(1);
      }
      if (typeof fg.previous_1_month === "number") st.cnnPrev1m = Math.round(fg.previous_1_month);
    }
  } catch (e) { console.warn("[sentiment] cnn err:", e.message); }

  // 6) Crypto 恐懼貪婪 24H
  try {
    const cArr = JSON.parse((fMap.cryptoFg.ok && fMap.cryptoFg.text) || "{}").data || [];
    if (cArr.length) {
      const cur = parseInt(cArr[0].value, 10);
      if (!isNaN(cur) && cur >= 0 && cur <= 100) {
        st.cryptoScore = cur;
        const cMap = { "extreme fear": "極度恐懼", fear: "恐懼", neutral: "中性", greed: "貪婪", "extreme greed": "極度貪婪" };
        st.cryptoLabel = cMap[String(cArr[0].value_classification || "").toLowerCase()] || String(cArr[0].value_classification || "");
        if (cArr.length >= 2) { const p1 = parseInt(cArr[1].value, 10); if (!isNaN(p1)) st.cryptoDelta1d = cur - p1; }
        if (cArr.length >= 7) { const p7 = parseInt(cArr[6].value, 10); if (!isNaN(p7)) st.cryptoDelta7d = cur - p7; }
      }
    }
  } catch (e) { console.warn("[sentiment] cryptoFg err:", e.message); }

  // 7) Reddit ApeWisdom Top 5 + Stocktwits
  try {
    const rows = JSON.parse((fMap.apeReddit.ok && fMap.apeReddit.text) || "{}").results || [];
    const top5 = rows.slice(0, 5).map((r) => ({
      rank: parseInt(r.rank, 10) || 0,
      ticker: String(r.ticker || "").trim(),
      mentions: parseInt(r.mentions, 10) || 0
    })).filter((r) => r.ticker);
    if (top5.length) st.redditTop = top5;
  } catch (_) {}

  try {
    const stOut = [];
    [["NVDA", fMap.stNvda], ["TSM", fMap.stTsm]].forEach(([sym, res]) => {
      if (!res || !res.ok || !res.text) return;
      const msgs = (JSON.parse(res.text) || {}).messages || [];
      let bull = 0, bear = 0;
      msgs.forEach((m) => {
        const b = m && m.entities && m.entities.sentiment && m.entities.sentiment.basic;
        if (b === "Bullish") bull++;
        else if (b === "Bearish") bear++;
      });
      if (bull + bear > 0) stOut.push({ sym, bullPct: Math.round((bull / (bull + bear)) * 100), bull, bear, total: msgs.length });
    });
    if (stOut.length) st.stocktwits = stOut;
  } catch (_) {}

  // 8) 輔助上下文：VIX、TWII 漲跌幅、上市融資維持率
  let vix = null, twiiPct = null;
  try {
    const r0 = ((JSON.parse((fMap.vix.ok && fMap.vix.text) || "{}").chart || {}).result || [])[0];
    const p = r0 && r0.meta && r0.meta.regularMarketPrice;
    if (typeof p === "number" && p > 0) vix = +p.toFixed(2);
  } catch (_) {}
  try {
    const r0 = ((JSON.parse((fMap.twii.ok && fMap.twii.text) || "{}").chart || {}).result || [])[0];
    const meta = r0 && r0.meta;
    if (meta && typeof meta.regularMarketPrice === "number" && typeof meta.chartPreviousClose === "number" && meta.chartPreviousClose > 0) {
      twiiPct = +(((meta.regularMarketPrice - meta.chartPreviousClose) / meta.chartPreviousClose) * 100).toFixed(2);
    }
  } catch (_) {}
  const maintRatio = calcMaintRatio(fMap.margn.text, fMap.miIndexAll.text, fMap.stockDayAll.text) ?? (typeof prevLatest.maintRatio === "number" ? prevLatest.maintRatio : null);

  // 休市或個別來源短暫異常時，保留前次有效交易日數值（避免空白）
  const preserveKeys = [
    "retailRatio", "retailChange", "retailDate", "retailSource",
    "microRetailRatio", "microRetailChange",
    "pcRatio", "pcRatioChange", "pcDate", "pcSource",
    "breadth", "cnnScore", "cnnLabel", "cnnPrevClose", "cnnPrev1w", "cnnPrev1m", "cnnDelta1d", "cnnDelta1w",
    "cryptoScore", "cryptoLabel", "cryptoDelta1d", "cryptoDelta7d",
    "stocktwits", "redditTop"
  ];
  for (const k of preserveKeys) {
    if (st[k] === undefined && prevLatest[k] !== undefined) st[k] = prevLatest[k];
  }
  if (typeof vix === "number") st.vix = vix;
  else if (typeof prevLatest.vix === "number") { st.vix = prevLatest.vix; vix = prevLatest.vix; }
  if (typeof maintRatio === "number") st.maintRatio = maintRatio;

  const comp = computeCompositeSentiment(st, { vix, maintRatio, twiiPct });
  if (comp) st.composite = comp;
  st.updatedAt = updatedAt;

  // 維護 60 日歷史序列（以台北日期 YYYY-MM-DD 為鍵）
  const histMap = new Map();
  (Array.isArray(prevDoc.history) ? prevDoc.history : []).forEach((row) => {
    if (row && row.date) histMap.set(row.date, row);
  });
  histMap.set(todayTw, {
    date: todayTw,
    compositeScore: st.composite ? st.composite.score : null,
    retailRatio: typeof st.retailRatio === "number" ? st.retailRatio : null,
    microRetailRatio: typeof st.microRetailRatio === "number" ? st.microRetailRatio : null,
    pcRatio: typeof st.pcRatio === "number" ? st.pcRatio : null,
    cnnScore: typeof st.cnnScore === "number" ? st.cnnScore : null,
    cryptoScore: typeof st.cryptoScore === "number" ? st.cryptoScore : null,
    bullPct: typeof st.bullPct === "number" ? st.bullPct : null,
    adrPct: st.breadth ? st.breadth.adrPct : null,
    vix: typeof st.vix === "number" ? st.vix : null,
    maintRatio: typeof st.maintRatio === "number" ? st.maintRatio : null
  });
  const history = [...histMap.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-60);

  const out = {
    version: 1,
    updatedAt,
    date: todayTw,
    latest: st,
    history
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(out, null, 2) + "\n", "utf8");
  console.log(
    `[sentiment] Saved ${OUT_PATH}: composite=${st.composite ? st.composite.score + "(" + st.composite.label + ")" : "n/a"}, ` +
    `retail=${st.retailRatio ?? "n/a"}%(${st.retailSource || "-"}), micro=${st.microRetailRatio ?? "n/a"}%, ` +
    `pc=${st.pcRatio ?? "n/a"}%(${st.pcSource || "-"}), breadth=${st.breadth ? st.breadth.up + "/" + st.breadth.down + " (" + st.breadth.adrPct + "%)" : "n/a"}, ` +
    `ptt=${st.bullPct ?? "n/a"}%(matched ${st.matchedCount ?? 0}/${st.sampleCount ?? 0}), cnn=${st.cnnScore ?? "n/a"}, crypto=${st.cryptoScore ?? "n/a"}, history=${history.length}d`
  );
}

main().catch((err) => {
  console.error("[sentiment] Fatal error:", err);
  process.exit(1);
});
