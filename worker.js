// ============================================================================
// 每日股市&ETF最新資訊 — Cloudflare Workers 後端 v1 (100% 相容前端 v14c / GAS v14)
// 部署方式：Cloudflare Dashboard → Workers & Pages → Create Worker → 編輯程式碼 → 全選貼上 → Deploy
// 選用進階：綁定 KV Namespace (變數名：STOCK_KV) ＋ Cron Trigger (*/10 * * * 1-5) 啟用跨裝置同步與自動推播
// ============================================================================

const TW_HOLIDAYS = {
  "2026-12-25": "行憲紀念日",
  "2027-01-01": "開國紀念日",
  "2027-02-02": "春節前僅交割", "2027-02-03": "春節前僅交割",
  "2027-02-04": "農曆除夕及春節", "2027-02-05": "農曆春節", "2027-02-08": "農曆春節", "2027-02-09": "農曆春節補假", "2027-02-10": "農曆春節補假",
  "2027-03-01": "和平紀念日補假",
  "2027-04-05": "兒童節及清明節", "2027-04-06": "兒童節補假",
  "2027-04-30": "勞動節補假",
  "2027-06-09": "端午節",
  "2027-09-15": "中秋節",
  "2027-09-28": "教師節",
  "2027-10-11": "國慶日補假",
  "2027-10-25": "臺灣光復節",
  "2027-12-24": "行憲紀念日補假",
  "2027-12-31": "2028元旦補假"
};

const US_HOLIDAYS = {
  "2026-12-25": "Christmas Day",
  "2027-01-01": "New Year's Day",
  "2027-01-18": "MLK Jr. Day",
  "2027-02-15": "Presidents' Day",
  "2027-03-26": "Good Friday",
  "2027-05-31": "Memorial Day",
  "2027-06-18": "Juneteenth Observed",
  "2027-07-05": "Independence Day Observed",
  "2027-09-06": "Labor Day",
  "2027-11-25": "Thanksgiving Day",
  "2027-12-24": "Christmas Observed"
};

const EXT_SYMS_GLOBAL = { TSM: true, NVDA: true };
const INV_HK_URLS = {
  TSM: "https://hk.investing.com/equities/taiwan-semicond.manufacturing-co",
  NVDA: "https://hk.investing.com/equities/nvidia-corp"
};

const GF_EXCH = { TSM: "NYSE", "BRK.B": "NYSE", JPM: "NYSE", V: "NYSE", MA: "NYSE", KO: "NYSE" };

const CHU_HOT_TW_POOL = [
  { symbol: "2330", name: "台積電", market: "TW" },
  { symbol: "2317", name: "鴻海", market: "TW" },
  { symbol: "2454", name: "聯發科", market: "TW" },
  { symbol: "2308", name: "台達電", market: "TW" },
  { symbol: "2382", name: "廣達", market: "TW" },
  { symbol: "3231", name: "緯創", market: "TW" },
  { symbol: "2376", name: "技嘉", market: "TW" },
  { symbol: "6669", name: "緯穎", market: "TW" },
  { symbol: "3017", name: "奇鋐", market: "TW" },
  { symbol: "3324", name: "雙鴻", market: "TW" },
  { symbol: "2345", name: "智邦", market: "TW" },
  { symbol: "3661", name: "世芯-KY", market: "TW" },
  { symbol: "3034", name: "聯詠", market: "TW" },
  { symbol: "2303", name: "聯電", market: "TW" },
  { symbol: "3711", name: "日月光投控", market: "TW" },
  { symbol: "2357", name: "華碩", market: "TW" },
  { symbol: "2301", name: "光寶科", market: "TW" },
  { symbol: "2379", name: "瑞昱", market: "TW" },
  { symbol: "2412", name: "中華電", market: "TW" },
  { symbol: "2881", name: "富邦金", market: "TW" },
  { symbol: "2882", name: "國泰金", market: "TW" },
  { symbol: "2891", name: "中信金", market: "TW" },
  { symbol: "2603", name: "長榮", market: "TW" },
  { symbol: "1519", name: "華城", market: "TW" },
  { symbol: "1513", name: "中興電", market: "TW" },
  { symbol: "0050", name: "元大台灣50", market: "TW" }
];

const ALLOWED_ORIGINS = [
  "https://cch1007.github.io"
];

function _resolveCorsOrigin(request) {
  const origin = request && request.headers ? String(request.headers.get("Origin") || "").trim() : "";
  if (ALLOWED_ORIGINS.includes(origin)) return origin;
  if (/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/.test(origin)) return origin;
  return ALLOWED_ORIGINS[0];
}

function _buildSecurityHeaders(request) {
  return {
    "Access-Control-Allow-Origin": _resolveCorsOrigin(request),
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer"
  };
}

function _withSecurityHeaders(response, request) {
  const h = new Headers(response.headers);
  const sec = _buildSecurityHeaders(request);
  for (const [k, v] of Object.entries(sec)) h.set(k, v);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: h });
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGINS[0],
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Vary": "Origin",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer"
};

const BASE_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  "Accept-Language": "zh-TW,zh;q=0.9,en-US;q=0.8"
};

const NSQ_HEADERS = {
  "User-Agent": BASE_HEADERS["User-Agent"],
  "Accept": "application/json, text/plain, */*",
  "Origin": "https://www.nasdaq.com",
  "Referer": "https://www.nasdaq.com/"
};

const TAIFEX_HEADERS = {
  "User-Agent": BASE_HEADERS["User-Agent"],
  "Accept": "application/json, text/plain, */*",
  "Content-Type": "application/json",
  "Origin": "https://mis.taifex.com.tw",
  "Referer": "https://mis.taifex.com.tw/futures/RegularSession/EquityIndices/FuturesDomestic/"
};

const CNYES_HEADERS = {
  "User-Agent": BASE_HEADERS["User-Agent"],
  "Accept": "application/json, text/plain, */*",
  "Origin": "https://invest.cnyes.com",
  "Referer": "https://invest.cnyes.com/"
};

// 期交所自動熔斷器：若期交所對 Cloudflare 機房逾時／無回應，5 分鐘內自動改走鉅亨網秒回，絕不拖慢其他報價
let _taifexSkipUntil = 0;
let _taifexFailCount = 0;
let _fugleSkipUntil = 0;
let _finnhubSkipUntil = 0;

// 輕量記憶體快取（搭配 Cloudflare Edge Cache，避免同節點重複抓上游）
const MEM_CACHE = new Map();

function _memGet(key) {
  const hit = MEM_CACHE.get(key);
  if (!hit) return null;
  if (Date.now() > hit.exp) {
    MEM_CACHE.delete(key);
    return null;
  }
  return hit.val;
}

function _memSet(key, val, ttlSec) {
  if (MEM_CACHE.size > 120) {
    const firstKey = MEM_CACHE.keys().next().value;
    if (firstKey !== undefined) MEM_CACHE.delete(firstKey);
  }
  MEM_CACHE.set(key, { val, exp: Date.now() + ttlSec * 1000 });
}

async function _edgeCacheGet(key, bypass) {
  if (bypass) return null;
  const m = _memGet(key);
  if (m) return m;
  try {
    if (typeof caches !== "undefined" && caches.default) {
      const req = new Request("https://stock-hub-cache.internal/" + encodeURIComponent(key));
      const resp = await caches.default.match(req);
      if (resp) {
        const txt = await resp.text();
        if (txt) return txt;
      }
    }
  } catch (_) {}
  return null;
}

function _edgeCachePut(key, jsonStr, ttlSec, ctx) {
  if (!jsonStr || jsonStr.length > 500000) return;
  _memSet(key, jsonStr, ttlSec);
  try {
    if (typeof caches !== "undefined" && caches.default) {
      const req = new Request("https://stock-hub-cache.internal/" + encodeURIComponent(key));
      const resp = new Response(jsonStr, {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "public, max-age=" + ttlSec
        }
      });
      const p = caches.default.put(req, resp).catch(() => {});
      if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(p);
    }
  } catch (_) {}
}

function _jsonResponse(body, status = 200) {
  const str = typeof body === "string" ? body : JSON.stringify(body);
  return new Response(str, {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS
    }
  });
}

function _num(v) {
  if (typeof v === "number") return v;
  if (typeof v === "string") {
    const s = v.replace(/,/g, "").replace(/\+/g, "").trim();
    if (!s || s === "--" || s === "X0.00") return NaN;
    return parseFloat(s);
  }
  return NaN;
}

function _fmtYmdUtc(d) {
  if (!(d instanceof Date) || isNaN(d.getTime())) d = new Date(Date.now() + 8 * 3600000);
  return (
    d.getUTCFullYear() +
    "-" +
    String(d.getUTCMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getUTCDate()).padStart(2, "0")
  );
}

function _fmtTaipeiMdHm(dateObj) {
  const d = new Date((dateObj ? dateObj.getTime() : Date.now()) + 8 * 3600000);
  return (
    String(d.getUTCMonth() + 1).padStart(2, "0") +
    "/" +
    String(d.getUTCDate()).padStart(2, "0") +
    " " +
    String(d.getUTCHours()).padStart(2, "0") +
    ":" +
    String(d.getUTCMinutes()).padStart(2, "0")
  );
}

function _getMarketSessionFlags(forceAll) {
  const nowMs = Date.now();
  const twNow = new Date(nowMs + 8 * 3600000);
  const twDay = twNow.getUTCDay();
  const twMin = twNow.getUTCHours() * 60 + twNow.getUTCMinutes();
  const twYmd = _fmtYmdUtc(twNow);
  const prevYmd = _fmtYmdUtc(new Date(nowMs + 8 * 3600000 - 86400000));
  const twHoliday = !!TW_HOLIDAYS[twYmd];

  const usSessionYmd = twMin <= 545 ? prevYmd : twYmd;
  const usHoliday = !!US_HOLIDAYS[usSessionYmd];
  const txfNightYmd = twMin <= 305 ? prevYmd : twYmd;
  const txfNightHoliday = !!TW_HOLIDAYS[txfNightYmd];

  const isTwOpen = forceAll || (!twHoliday && twDay >= 1 && twDay <= 5 && twMin >= 535 && twMin <= 815);
  const isKrOpen = forceAll || (twDay >= 1 && twDay <= 5 && twMin >= 475 && twMin <= 875);
  const isTxfDay = !twHoliday && twDay >= 1 && twDay <= 5 && twMin >= 520 && twMin <= 830;
  const isTxfNight = !txfNightHoliday && ((twDay >= 1 && twDay <= 5 && twMin >= 895) || (twDay >= 2 && twDay <= 6 && twMin <= 305));
  const isTxfOpen = forceAll || isTxfDay || isTxfNight;
  // 精準美東時間（America/New_York，自動處理夏令 EDT / 冬令 EST）
  let usSession = "closed", etDay = 0, etMin = 0;
  try {
    const etParts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false
    }).formatToParts(new Date(nowMs));
    const wdMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    const wdStr = (etParts.find((p) => p.type === "weekday") || {}).value || "Sun";
    const hh = parseInt((etParts.find((p) => p.type === "hour") || {}).value || "0", 10) % 24;
    const mm = parseInt((etParts.find((p) => p.type === "minute") || {}).value || "0", 10);
    etDay = wdMap[wdStr] ?? 0;
    etMin = hh * 60 + mm;
    if (!usHoliday && etDay >= 1 && etDay <= 5) {
      if (etMin >= 240 && etMin < 570) usSession = "pre";
      else if (etMin >= 570 && etMin < 960) usSession = "regular";
      else if (etMin >= 960 && etMin < 1200) usSession = "post";
      else usSession = "overnight";
    }
  } catch (_) {}

  const isUsRegularOpen = forceAll || (!usHoliday && usSession === "regular");
  const isUsExtOpen = forceAll || (!usHoliday && ((etDay >= 1 && etDay <= 5) || (twDay >= 1 && twDay <= 5) || (twDay === 6 && twMin <= 545)));
  const isMacroOpen = forceAll || ((twDay >= 2 && twDay <= 5) || (twDay === 1 && twMin >= 360) || (twDay === 6 && twMin <= 305));

  return {
    isTwOpen, isKrOpen, isTxfDay, isTxfNight, isTxfOpen,
    isUsRegularOpen, isUsExtOpen, isMacroOpen, usSession,
    twHoliday: twHoliday ? TW_HOLIDAYS[twYmd] : "",
    usHoliday: usHoliday ? US_HOLIDAYS[usSessionYmd] : ""
  };
}

async function _sha256Hex(str) {
  const buf = new TextEncoder().encode(String(str || ""));
  const dig = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(dig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function _fetchSafe(url, opts = {}, timeoutMs = 8500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { ...opts, signal: controller.signal });
    const status = resp.status;
    let text = "";
    if (opts._decodeBig5) {
      const ab = await resp.arrayBuffer();
      const ct = String(resp.headers.get("content-type") || "").toLowerCase();
      if (ct.includes("utf-8") || ct.includes("utf8")) {
        text = new TextDecoder("utf-8").decode(ab);
      } else {
        try {
          const b5 = new TextDecoder("big5").decode(ab);
          text = /外資|期貨|臺股|台指/.test(b5) ? b5 : new TextDecoder("utf-8").decode(ab);
        } catch (_) {
          text = new TextDecoder("utf-8").decode(ab);
        }
      }
    } else {
      text = await resp.text();
    }
    return { ok: status >= 200 && status < 300, status, text };
  } catch (err) {
    return { ok: false, status: 0, text: "", error: String(err) };
  } finally {
    clearTimeout(timer);
  }
}

function _timingSafeEqual(a, b) {
  const sa = String(a || ""), sb = String(b || "");
  const len = Math.max(sa.length, sb.length);
  let diff = sa.length ^ sb.length;
  for (let i = 0; i < len; i++) {
    diff |= (sa.charCodeAt(i) || 0) ^ (sb.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function _sanitizeSym(raw) {
  return String(raw || "").trim().toUpperCase().replace(/[^A-Z0-9.^=_-]/g, "").slice(0, 16);
}

const _SYNC_FAIL_STATE = { count: 0, lockUntil: 0 };

async function _verifyOrInitSyncKey(env, syncKey) {
  if (!env || !env.STOCK_KV) return { ok: false, error: "kv_not_bound" };
  const now = Date.now();
  if (now < _SYNC_FAIL_STATE.lockUntil) {
    return { ok: false, error: "too_many_attempts_locked_10m" };
  }
  const k = String(syncKey || "").trim();
  if (k.length < 4 || k.length > 64) return { ok: false, error: "sync_key_length_4_to_64" };
  const stored = await env.STOCK_KV.get("v11_sync_key_hash");
  const hash = await _sha256Hex("stock-hub-v11:" + k);
  if (!stored) {
    await env.STOCK_KV.put("v11_sync_key_hash", hash);
    _SYNC_FAIL_STATE.count = 0;
    _SYNC_FAIL_STATE.lockUntil = 0;
    return { ok: true, initialized: true };
  }
  const matched = _timingSafeEqual(stored, hash);
  if (!matched) {
    _SYNC_FAIL_STATE.count += 1;
    if (_SYNC_FAIL_STATE.count >= 5) {
      _SYNC_FAIL_STATE.lockUntil = now + 10 * 60 * 1000;
      _SYNC_FAIL_STATE.count = 0;
      return { ok: false, error: "too_many_attempts_locked_10m" };
    }
    return { ok: false, error: "invalid_sync_key" };
  }
  _SYNC_FAIL_STATE.count = 0;
  _SYNC_FAIL_STATE.lockUntil = 0;
  return { ok: true, error: "" };
}

async function _sendPushNotification(cfg, message) {
  const sent = [];
  if (cfg && cfg.discordWebhook && /^https:\/\/(?:discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/.test(cfg.discordWebhook)) {
    const rD = await _fetchSafe(cfg.discordWebhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: message })
    });
    sent.push({ channel: "Discord", ok: rD.ok, code: rD.status });
  }
  if (
    cfg && cfg.telegramToken && cfg.telegramChatId &&
    /^\d{6,15}:[A-Za-z0-9_-]{20,60}$/.test(cfg.telegramToken) &&
    /^-?\d{5,20}$/.test(cfg.telegramChatId)
  ) {
    const rT = await _fetchSafe("https://api.telegram.org/bot" + cfg.telegramToken + "/sendMessage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: cfg.telegramChatId, text: message })
    });
    sent.push({ channel: "Telegram", ok: rT.ok, code: rT.status });
  }
  return sent;
}

// ==================== 朱家泓全市場多頭買進訊號引擎（飆股四大金剛） ====================

function _chuSma(arr, endIdx, period) {
  if (endIdx - period + 1 < 0) return null;
  let sum = 0;
  for (let i = endIdx - period + 1; i <= endIdx; i++) sum += arr[i];
  return sum / period;
}

function _analyzeChuSignal(bars, meta) {
  if (!bars || bars.length < 35) return null;
  const n = bars.length;
  const closes = bars.map((b) => b.c);
  const vols = bars.map((b) => b.v || 0);
  const B = bars[n - 1], P = bars[n - 2];
  const ma5 = _chuSma(closes, n - 1, 5);
  const ma10 = _chuSma(closes, n - 1, 10);
  const ma20 = _chuSma(closes, n - 1, 20);
  const ma20Prev = _chuSma(closes, n - 6, 20);
  const ma60 = n >= 60 ? _chuSma(closes, n - 1, 60) : null;
  const ma60Prev = n >= 65 ? _chuSma(closes, n - 6, 60) : null;
  if (!ma5 || !ma10 || !ma20 || !ma20Prev) return null;

  const wLen = Math.min(20, Math.floor((n - 1) / 2));
  let hi1 = -Infinity, lo1 = Infinity, hi2 = -Infinity, lo2 = Infinity;
  for (let i1 = n - wLen * 2; i1 < n - wLen; i1++) {
    if (bars[i1].h > hi1) hi1 = bars[i1].h;
    if (bars[i1].l < lo1) lo1 = bars[i1].l;
  }
  for (let i2 = n - wLen; i2 < n; i2++) {
    if (bars[i2].h > hi2) hi2 = bars[i2].h;
    if (bars[i2].l < lo2) lo2 = bars[i2].l;
  }
  const higherHighLow = hi2 > hi1 && lo2 > lo1;
  const aboveMa20 = B.c > ma20;
  const ma20Up = ma20 > ma20Prev;

  const ma3Bull = ma5 > ma10 && ma10 > ma20 && ma20Up;
  const ma4Bull = ma3Bull && ma60 !== null && ma20 > ma60 && (ma60Prev === null || ma60 >= ma60Prev);

  const isRedK = B.c > B.o;
  const bodyPct = B.o > 0 ? ((B.c - B.o) / B.o) * 100 : 0;
  const chgPct = P.c > 0 ? ((B.c - P.c) / P.c) * 100 : 0;
  const breakPrevHigh = B.c > P.h;

  let recentPullback = false;
  for (let k = Math.max(0, n - 6); k < n - 1; k++) {
    const nearMa20 = Math.abs(bars[k].l - ma20) / ma20 <= 0.045;
    if (bars[k].c < bars[k].o || nearMa20) { recentPullback = true; break; }
  }

  let boxHi = -Infinity, boxLo = Infinity;
  for (let bIdx = Math.max(0, n - 16); bIdx < n - 1; bIdx++) {
    if (bars[bIdx].c > boxHi) boxHi = bars[bIdx].c;
    if (bars[bIdx].l < boxLo) boxLo = bars[bIdx].l;
  }
  const isBoxTight = boxLo > 0 && boxHi / boxLo <= 1.20;
  const isBreakout = isRedK && (bodyPct >= 0.8 || chgPct >= 1.5) && B.c > boxHi && isBoxTight;
  const isPullbackBuy = isRedK && (bodyPct >= 0.8 || chgPct >= 1.2) && breakPrevHigh && recentPullback && aboveMa20;

  let pattern = "多頭整理", patternScore = 0;
  if (isBreakout && isPullbackBuy) { pattern = "回後突破雙訊號"; patternScore = 25; }
  else if (isBreakout) { pattern = "多頭盤整突破"; patternScore = 25; }
  else if (isPullbackBuy) { pattern = "多頭回後買上漲"; patternScore = 25; }
  else if (isRedK && breakPrevHigh) { pattern = "紅K過前日高"; patternScore = 15; }
  else if (isRedK && chgPct > 0) { pattern = "多方紅K"; patternScore = 8; }

  const vol5 = _chuSma(vols, n - 2, 5) || 0;
  const volRatio = vol5 > 0 ? B.v / vol5 : 1;
  const volScore = volRatio >= 1.3 ? 15 : volRatio >= 1.05 ? 8 : 0;

  let kVal = 50, dVal = 50, prevK = 50, prevD = 50;
  for (let j = 8; j < n; j++) {
    let h9 = -Infinity, l9 = Infinity;
    for (let s = j - 8; s <= j; s++) {
      if (bars[s].h > h9) h9 = bars[s].h;
      if (bars[s].l < l9) l9 = bars[s].l;
    }
    const rsv = h9 === l9 ? 50 : ((bars[j].c - l9) / (h9 - l9)) * 100;
    prevK = kVal; prevD = dVal;
    kVal = (2 / 3) * kVal + (1 / 3) * rsv;
    dVal = (2 / 3) * dVal + (1 / 3) * kVal;
  }
  const kdGoldCross = prevK <= prevD && kVal > dVal && kVal < 80;
  const kdBull = kVal > dVal;
  const kdScore = kdGoldCross ? 15 : kdBull && kVal < 85 ? 12 : kdBull ? 8 : 0;

  let score = 0;
  if (higherHighLow && aboveMa20) score += 20;
  else if (aboveMa20 && lo2 > lo1) score += 12;
  if (ma4Bull) score += 25;
  else if (ma3Bull) score += 20;
  else if (aboveMa20 && ma20Up) score += 10;
  score += patternScore + volScore + kdScore;

  let signal = "HOLD";
  if (score >= 75 && aboveMa20 && ma20Up && isRedK) signal = "STRONG_BUY";
  else if (score >= 60 && aboveMa20 && ma20Up) signal = "WATCH_BUY";

  const tags = [];
  if (higherHighLow) tags.push("頭頭高底底高");
  if (ma4Bull) tags.push("四線多排");
  else if (ma3Bull) tags.push("三線多排");
  if (isBreakout) tags.push("盤整突破");
  else if (isPullbackBuy) tags.push("回後買上漲");
  if (volRatio >= 1.3) tags.push("放量" + volRatio.toFixed(1) + "x");
  if (kdGoldCross) tags.push("KD金叉");
  else if (kdBull) tags.push("KD多排");

  const stopLoss = +Math.min(B.l, ma20).toFixed(2);
  return {
    symbol: meta.symbol,
    name: meta.name || meta.symbol,
    market: meta.market || "TW",
    date: B.t,
    price: +B.c.toFixed(2),
    chgPct: +chgPct.toFixed(2),
    volRatio: +volRatio.toFixed(2),
    ma5: +ma5.toFixed(2),
    ma10: +ma10.toFixed(2),
    ma20: +ma20.toFixed(2),
    ma60: ma60 !== null ? +ma60.toFixed(2) : null,
    k9: +kVal.toFixed(1),
    d9: +dVal.toFixed(1),
    pattern,
    score,
    signal,
    tags,
    stopLoss,
    barLow: +B.l.toFixed(2)
  };
}

async function _fetchAllMarketCandidates(maxCandidates = 35) {
  const hdrs = { "User-Agent": BASE_HEADERS["User-Agent"], Accept: "application/json" };
  const [twRes, otcRes] = await Promise.all([
    _fetchSafe("https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL", { headers: hdrs }, 10000),
    _fetchSafe("https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes", { headers: hdrs }, 10000)
  ]);

  let universeCount = 0;
  const candidates = [];

  if (twRes.ok && twRes.text) {
    try {
      const twArr = JSON.parse(twRes.text);
      if (Array.isArray(twArr)) {
        for (const r of twArr) {
          const code = String(r.Code || "").trim();
          if (!/^[1-9][0-9]{3}$/.test(code)) continue;
          universeCount++;
          const closeP = _num(r.ClosingPrice);
          const openP = _num(r.OpeningPrice);
          const chg = _num(r.Change);
          const volShares = _num(r.TradeVolume);
          if (isNaN(closeP) || closeP < 15 || isNaN(openP) || openP <= 0 || isNaN(volShares) || volShares < 500000) continue;
          const prevClose = !isNaN(chg) ? closeP - chg : openP;
          const chgPct = prevClose > 0 ? ((closeP - prevClose) / prevClose) * 100 : 0;
          if (closeP > openP && chgPct >= 1.5) {
            const tradeVal = closeP * volShares;
            const rankScore = chgPct * Math.log(Math.max(tradeVal, 1e6));
            candidates.push({ symbol: code, name: String(r.Name || code).trim().slice(0, 20), market: "TW", ySuffix: ".TW", chgPct, rankScore });
          }
        }
      }
    } catch (_) {}
  }

  if (otcRes.ok && otcRes.text) {
    try {
      const otcArr = JSON.parse(otcRes.text);
      if (Array.isArray(otcArr)) {
        for (const o of otcArr) {
          const oCode = String(o.SecuritiesCompanyCode || "").trim();
          if (!/^[1-9][0-9]{3}$/.test(oCode)) continue;
          universeCount++;
          const oClose = _num(o.Close);
          const oOpen = _num(o.Open);
          const oChg = _num(o.Change);
          const oVol = _num(o.TradingShares);
          if (isNaN(oClose) || oClose < 15 || isNaN(oOpen) || oOpen <= 0 || isNaN(oVol) || oVol < 500000) continue;
          const oPrev = !isNaN(oChg) ? oClose - oChg : oOpen;
          const oPct = oPrev > 0 ? ((oClose - oPrev) / oPrev) * 100 : 0;
          if (oClose > oOpen && oPct >= 1.5) {
            const oVal = oClose * oVol;
            const oRank = oPct * Math.log(Math.max(oVal, 1e6));
            candidates.push({ symbol: oCode, name: String(o.CompanyName || oCode).trim().slice(0, 20), market: "TW", ySuffix: ".TWO", chgPct: oPct, rankScore: oRank });
          }
        }
      }
    } catch (_) {}
  }

  candidates.sort((a, b) => b.rankScore - a.rankScore);
  return { universeCount, candidates: candidates.slice(0, maxCandidates) };
}

function _parseYahooBars(resp) {
  if (!resp || !resp.ok || !resp.text) return null;
  try {
    const j = JSON.parse(resp.text);
    const r0 = ((j.chart || {}).result || [])[0];
    if (!r0 || !r0.timestamp || r0.timestamp.length < 35) return null;
    const q = (r0.indicators && r0.indicators.quote && r0.indicators.quote[0]) || {};
    const bMap = {};
    for (let i = 0; i < r0.timestamp.length; i++) {
      const c = q.close && q.close[i];
      if (typeof c !== "number" || isNaN(c) || c <= 0) continue;
      const o = q.open && typeof q.open[i] === "number" && q.open[i] > 0 ? q.open[i] : c;
      const hi = q.high && typeof q.high[i] === "number" && q.high[i] > 0 ? q.high[i] : Math.max(o, c);
      const lo = q.low && typeof q.low[i] === "number" && q.low[i] > 0 ? q.low[i] : Math.min(o, c);
      const v = q.volume && typeof q.volume[i] === "number" && q.volume[i] >= 0 ? Math.round(q.volume[i]) : 0;
      const ymd = _fmtYmdUtc(new Date(r0.timestamp[i] * 1000 + 8 * 3600000));
      bMap[ymd] = { t: ymd, o, h: Math.max(hi, o, c), l: Math.min(lo, o, c), c, v };
    }
    return Object.keys(bMap).sort().map((k) => bMap[k]);
  } catch (_) {
    return null;
  }
}

async function _runChuScan(extraList, skipCache, ctx, maxTargets = 40) {
  const extraSymsKey = Array.isArray(extraList)
    ? extraList.map((x) => String((x && x.symbol) || "").toUpperCase()).sort().join(",")
    : "";
  const cacheKey = "v14:chu_all:" + (await _sha256Hex(extraSymsKey || "all")).slice(0, 24);
  const hit = await _edgeCacheGet(cacheKey, skipCache);
  if (hit) {
    try { return JSON.parse(hit); } catch (_) {}
  }

  // Stage 1: 全市場上市櫃初篩（Cloudflare 免費版上限 50 subrequests，精算池嚴控 <= 40 檔）
  const mktRes = await _fetchAllMarketCandidates(Math.max(10, maxTargets - 5));
  let universeCount = mktRes.universeCount || 0;

  const poolMap = {};
  const targets = [];
  function addTarget(item) {
    if (!item || !item.symbol) return;
    const sym = String(item.symbol).trim().toUpperCase();
    if (!/^[A-Z0-9^.=_-]{1,12}$/.test(sym) || poolMap[sym]) return;
    const mkt = String(item.market || (/^[0-9]{4,6}[A-Z]?$/.test(sym) ? "TW" : "US")).toUpperCase();
    poolMap[sym] = true;
    targets.push({ symbol: sym, name: String(item.name || sym).slice(0, 24), market: mkt, ySuffix: item.ySuffix || "" });
  }

  if (mktRes.candidates && mktRes.candidates.length > 0) {
    mktRes.candidates.forEach(addTarget);
    if (Array.isArray(extraList)) extraList.slice(0, 8).forEach(addTarget);
  } else {
    if (Array.isArray(extraList)) extraList.forEach(addTarget);
    CHU_HOT_TW_POOL.forEach(addTarget);
    universeCount = targets.length;
  }
  const finalTargets = targets.slice(0, maxTargets);

  // Stage 2: 並行深度抓取 6 個月完整日 K（OHLCV）
  const responses = await Promise.all(
    finalTargets.map((t) => {
      let ySym = t.symbol;
      if (t.market === "TW" && !/\.TWO?$/.test(t.symbol)) ySym = t.symbol + (t.ySuffix || ".TW");
      return _fetchSafe(
        "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(ySym) + "?interval=1d&range=6mo",
        { headers: BASE_HEADERS },
        8000
      );
    })
  );

  const buySignals = [], watchSignals = [], otcPending = [];
  let deepScanned = 0;
  const maxOtcFallback = Math.max(0, 46 - 2 - finalTargets.length);

  for (let idx = 0; idx < finalTargets.length; idx++) {
    const t = finalTargets[idx];
    const resp0 = responses[idx];
    const bars = _parseYahooBars(resp0);
    if (bars) {
      deepScanned++;
      const sig = _analyzeChuSignal(bars, t);
      if (sig) {
        if (sig.signal === "STRONG_BUY") buySignals.push(sig);
        else if (sig.signal === "WATCH_BUY") watchSignals.push(sig);
      }
    } else if (
      t.market === "TW" && !t.ySuffix && !/\.TWO?$/.test(t.symbol) &&
      (!resp0 || resp0.status !== 429) && otcPending.length < maxOtcFallback
    ) {
      otcPending.push(t);
    }
  }

  if (otcPending.length) {
    const otcResps = await Promise.all(
      otcPending.map((t) =>
        _fetchSafe(
          "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(t.symbol + ".TWO") + "?interval=1d&range=6mo",
          { headers: BASE_HEADERS },
          8000
        )
      )
    );
    for (let oi = 0; oi < otcPending.length; oi++) {
      const oBars = _parseYahooBars(otcResps[oi]);
      if (!oBars) continue;
      deepScanned++;
      const oSig = _analyzeChuSignal(oBars, otcPending[oi]);
      if (oSig) {
        if (oSig.signal === "STRONG_BUY") buySignals.push(oSig);
        else if (oSig.signal === "WATCH_BUY") watchSignals.push(oSig);
      }
    }
  }

  buySignals.sort((a, b) => b.score - a.score || b.volRatio - a.volRatio || b.chgPct - a.chgPct);
  watchSignals.sort((a, b) => b.score - a.score || b.volRatio - a.volRatio || b.chgPct - a.chgPct);

  const topBuys = buySignals.slice(0, 10);
  const remainSlots = Math.max(0, 10 - topBuys.length);
  const topWatches = watchSignals.slice(0, remainSlots);

  const result = {
    ok: true,
    universeCount,
    scannedCount: universeCount || deepScanned,
    deepScannedCount: deepScanned,
    totalPool: finalTargets.length,
    buySignals: topBuys,
    watchSignals: topWatches,
    updatedAt: _fmtTaipeiMdHm(new Date())
  };
  _edgeCachePut(cacheKey, JSON.stringify(result), 600, ctx);
  return result;
}

function _formatChuPushMessage(scanRes) {
  const uCnt = scanRes.universeCount || scanRes.scannedCount || 0;
  const dCnt = scanRes.deepScannedCount || scanRes.totalPool || 0;
  const lines = ["🎯【朱家泓全市場多頭買進 Top 10】(" + scanRes.updatedAt + " 全市場掃描 " + uCnt + " 檔／精算 " + dCnt + " 檔)"];
  const list = scanRes.buySignals && scanRes.buySignals.length ? scanRes.buySignals.slice(0, 10) : [];
  if (!list.length) {
    lines.push("今日全市場暫無達 75 分以上強力買進標的（嚴守紀律、寧缺勿濫）。");
    if (scanRes.watchSignals && scanRes.watchSignals.length) {
      lines.push("👀 潛力觀察名單（前 " + scanRes.watchSignals.length + " 檔）：");
      scanRes.watchSignals.slice(0, 5).forEach((s) => {
        const cur = s.market === "US" ? "$" : "";
        lines.push("• " + s.name + "(" + s.symbol + ") " + cur + s.price + " (" + (s.chgPct >= 0 ? "+" : "") + s.chgPct + "%)｜" + s.pattern + "｜" + s.score + "分");
      });
    }
    return lines.join("\n");
  }
  list.forEach((s, i) => {
    const cur = s.market === "US" ? "$" : "";
    lines.push((i + 1) + ". ⭐ " + s.name + " (" + s.symbol + ") " + cur + s.price + " (" + (s.chgPct >= 0 ? "+" : "") + s.chgPct + "%)｜" + s.score + "分");
    lines.push("   型態：" + s.pattern + "｜" + s.tags.join("・"));
    lines.push("   紀律停損：" + cur + s.stopLoss + "（紅K低 " + cur + s.barLow + "／月線 " + cur + s.ma20 + "）｜5MA " + cur + s.ma5);
  });
  lines.push("⚠️ 僅供技術分析教學與篩選參考，進場前請確認大盤位階與資金控管。");
  return lines.join("\n");
}

// ==================== RSS XML 輕量解析器（Google News 財經快訊） ====================

function _decodeXml(str) {
  return String(str || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .trim();
}

function _extractXmlTag(xml, tag) {
  const re = new RegExp("<" + tag + "(?:\\s[^>]*)?>([\\s\\S]*?)<\\/" + tag + ">", "i");
  const m = xml.match(re);
  return m ? _decodeXml(m[1]) : "";
}

function _parseGoogleNewsRss(rssXml) {
  const news = [];
  const items = String(rssXml || "").match(/<item>[\s\S]*?<\/item>/gi) || [];
  const bullN = /大漲|創高|漲停|利多|買超|回補|反彈|成長|優於預期|突破|看好/;
  const bearN = /大跌|重挫|跌停|利空|賣超|下修|通膨|升息|熔斷|崩|衰退|調查/;
  for (const rawItem of items.slice(0, 12)) {
    const rawTitle = _extractXmlTag(rawItem, "title");
    const link = _extractXmlTag(rawItem, "link");
    const src = _extractXmlTag(rawItem, "source") || "財經新聞";
    const pub = _extractXmlTag(rawItem, "pubDate");
    const cleanTitle = rawTitle.replace(/\s*-\s*[^-]+$/, "").trim();
    if (!cleanTitle) continue;
    const imp = bullN.test(cleanTitle) ? "利多" : bearN.test(cleanTitle) ? "利空" : "中性";
    const cat = /台積電|輝達|AI|晶片|科技/.test(cleanTitle)
      ? "科技"
      : /聯準會|CPI|利率|美元|非農/.test(cleanTitle)
      ? "總經"
      : "台股";
    const dt = pub ? new Date(pub) : new Date();
    const validDt = isNaN(dt.getTime()) ? new Date() : dt;
    const tStr = _fmtTaipeiMdHm(validDt);
    news.push({ title: cleanTitle, summary: "", category: cat, impact: imp, source: src, url: link, time: tStr, _ts: Math.floor(validDt.getTime() / 1000) });
  }
  return news;
}

function _parseCnyesNews(jsonText) {
  const news = [];
  const data = JSON.parse(jsonText || "{}");
  const list = (data && data.items && Array.isArray(data.items.data)) ? data.items.data : [];
  const bullN = /大漲|創高|漲停|利多|買超|回補|反彈|成長|優於預期|突破|看好/;
  const bearN = /大跌|重挫|跌停|利空|賣超|下修|通膨|升息|熔斷|崩|衰退|調查/;
  for (const it of list.slice(0, 15)) {
    const cleanTitle = _decodeXml(String(it.title || "").replace(/<[^>]+>/g, "").replace(/&nbsp;/gi, " ")).replace(/\s+/g, " ").trim();
    if (!cleanTitle) continue;
    const rawSum = _decodeXml(String(it.summary || "").replace(/<[^>]+>/g, "").replace(/&nbsp;/gi, " ")).replace(/\s+/g, " ").trim();
    const summary = rawSum.length > 90 ? rawSum.slice(0, 89) + "…" : rawSum;
    const imp = bullN.test(cleanTitle) ? "利多" : bearN.test(cleanTitle) ? "利空" : "中性";
    const catName = String(it.categoryName || "");
    const cat = /台積電|輝達|AI|晶片|科技|半導體/.test(cleanTitle)
      ? "科技"
      : /聯準會|Fed|CPI|利率|美元|非農|總經/.test(cleanTitle) || /國際政經/.test(catName)
      ? "總經"
      : /美股/.test(catName) || /美股|道瓊|那斯達克|標普|費半/.test(cleanTitle)
      ? "美股"
      : "台股";
    const pubSec = typeof it.publishAt === "number" && it.publishAt > 0 ? it.publishAt : Math.floor(Date.now() / 1000);
    const tStr = _fmtTaipeiMdHm(new Date(pubSec * 1000));
    const url = it.newsId ? "https://news.cnyes.com/news/id/" + encodeURIComponent(String(it.newsId)) : "https://news.cnyes.com/news/cat/headline";
    news.push({ title: cleanTitle, summary, category: cat, impact: imp, source: "鉅亨網", url, time: tStr, _ts: pubSec });
  }
  return news;
}

// ==================== 核心報價與完整資料處理 ====================

async function _handleQuotesAndFull(params, mode, ctx, env) {
  const tw = String(params.get("tw") || "")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter((s) => /^[0-9A-Z]{2,8}$/.test(s))
    .slice(0, 40);
  const us = String(params.get("us") || "")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter((s) => /^[A-Z0-9^.=_-]{1,12}$/.test(s))
    .slice(0, 20);

  const bypassCache = params.get("nocache") === "1";
  const wantDebug = params.get("debug") === "1";
  const forceAll = params.get("force") === "1" || mode === "full";
  const mf = _getMarketSessionFlags(forceAll);

  const ckRaw = (forceAll ? "F:" : "A:") + tw.join(",") + "|" + us.join(",");
  const ckPrefix = mode === "full" ? "v12:full" : "v12:q";
  const ckMain = ckPrefix + ":" + (ckRaw.length <= 180 ? ckRaw : (await _sha256Hex(ckRaw)).slice(0, 32));
  const hitMain = await _edgeCacheGet(ckMain, bypassCache);
  if (hitMain) return _jsonResponse(hitMain);

  const q = {}, chips = {}, tech = {}, sentiment = {};
  let news = [];

  const reqs = [], tags = [], twCh = [], cnyesSyms = [];
  if (mf.isTwOpen) {
    if (us.includes("^TWII")) {
      twCh.push("tse_t00.tw");
      cnyesSyms.push("TWS:TSE01:INDEX");
    }
    tw.forEach((s) => {
      twCh.push("tse_" + s + ".tw", "otc_" + s + ".tw");
      cnyesSyms.push("TWS:" + s + ":STOCK");
    });
  }
  if (mf.isTxfOpen && us.includes("TXF")) {
    cnyesSyms.push("TWF:TXF:FUTURES");
  }
  // 富果 Fugle MarketData v1.0 官方台股即時行情（需於 Cloudflare 變數與機密設定 FUGLE_API_KEY）
  // 免費基本方案額度 60 次/分鐘：每檔採 7 秒快取＋單次最多 6 檔，確保不觸發 429 限流
  const fugleKey = env && env.FUGLE_API_KEY ? String(env.FUGLE_API_KEY).trim() : "";
  const finnhubKey = env && env.FINNHUB_API_KEY ? String(env.FINNHUB_API_KEY).trim() : "";
  const fugleQ = {};
  if (fugleKey && mf.isTwOpen && Date.now() >= _fugleSkipUntil) {
    const fugleTargets = [];
    if (us.includes("^TWII")) fugleTargets.push({ key: "^TWII", fSym: "IX0001" });
    tw.slice(0, 5).forEach((s) => fugleTargets.push({ key: s, fSym: s }));
    fugleTargets.forEach((ft) => {
      const cachedF = !bypassCache ? _memGet("fugle:" + ft.key) : null;
      if (cachedF) {
        fugleQ[ft.key] = cachedF;
      } else {
        reqs.push({
          url: "https://api.fugle.tw/marketdata/v1.0/stock/intraday/quote/" + encodeURIComponent(ft.fSym),
          opts: { headers: { "X-API-KEY": fugleKey, "Accept": "application/json" } },
          timeoutMs: 2600
        });
        tags.push({ t: "FUGLE", key: ft.key });
      }
    });
  }

  // 鉅亨網單一高速批次請求（150ms 秒回，同時涵蓋加權指數＋台指期＋台股上市/ETF，徹底根治證交所/期交所限流卡頓）
  if (cnyesSyms.length) {
    reqs.push({
      url: "https://ws.api.cnyes.com/ws/api/v1/quote/quotes/" + cnyesSyms.join(","),
      opts: { headers: CNYES_HEADERS },
      timeoutMs: 2200
    });
    tags.push({ t: "CNYES_BATCH", syms: cnyesSyms.slice() });
  }
  if (twCh.length) {
    reqs.push({
      url: "https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=" + encodeURIComponent(twCh.join("|")) + "&json=1&delay=0",
      opts: { headers: BASE_HEADERS },
      timeoutMs: 1600
    });
    tags.push({ t: "TW" });
  }
  if (mf.isKrOpen && us.includes("^KS11")) {
    reqs.push({
      url: "https://polling.finance.naver.com/api/realtime/domestic/index/KOSPI",
      opts: { headers: BASE_HEADERS },
      timeoutMs: 1800
    });
    tags.push({ t: "KR" });
  }
  const liveFlags = _getMarketSessionFlags(false);
  // 台指期改以鉅亨網 TWF:TXF:FUTURES（約 150ms 秒回）為單一高速主來源，避免每次 5 秒輪詢都被期交所海外連線卡住 2-3 秒；
  // 僅在休市手動強制更新（forceAll）時才額外補抓期交所，開盤中只在鉅亨網失敗時才動態補查期交所。
  if (!liveFlags.isTxfOpen && forceAll && us.includes("TXF") && Date.now() >= _taifexSkipUntil) {
    const primaryMkt = mf.isTxfNight ? "1" : "0";
    reqs.push({
      url: "https://mis.taifex.com.tw/futures/api/getQuoteList",
      opts: {
        method: "POST",
        headers: TAIFEX_HEADERS,
        body: JSON.stringify({ MarketType: primaryMkt, SymbolType: "F", KindID: "1", CID: "TXF", ExpireMonth: "", RowSize: "全部", PageNo: "", SortColumn: "", AscDesc: "A" })
      },
      timeoutMs: 2200
    });
    tags.push({ t: "TXF", prio: 1, sessionTag: mf.isTxfNight ? "夜盤" : "日盤" });
  }
  us.forEach((s) => {
    if (s === "^TWII" || s === "^KS11" || s === "TXF" || /\.TWO?$/.test(s)) return;
    const isM = s === "TWD=X" || s === "^TNX" || s === "^VIX";
    const wantExt = !isM;
    if (isM) {
      if (!mf.isMacroOpen) return;
      // 總經指標（匯率/美債/VIX）改為 4 秒短快取，支援前端每 5 秒即時連動更新
      const cachedMacro = !bypassCache ? _memGet("macro:" + s) : null;
      if (cachedMacro) { q[s] = cachedMacro; return; }
    } else {
      const usIsLiveNow = wantExt ? liveFlags.isUsExtOpen : liveFlags.isUsRegularOpen;
      if (!mf.isUsExtOpen && wantExt) return;
      if (!mf.isUsRegularOpen && !wantExt) return;
      // 快慢分流：台股盤中美股休市時，美股報價讀 60 秒快取；美股開盤時讀 4 秒短快取，不拖慢 5 秒極速更新
      const cachedUs = !bypassCache ? _memGet("usq:" + s) : null;
      if (cachedUs && (!usIsLiveNow || !forceAll)) { q[s] = cachedUs; return; }
    }
    const qs = isM || !wantExt ? "interval=1d&range=5d" : "interval=1m&range=1d&includePrePost=true";
    reqs.push({
      url: "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(s) + "?" + qs + "&_t=" + Math.floor(Date.now() / 4000),
      opts: { headers: BASE_HEADERS },
      timeoutMs: 2800
    });
    tags.push({ t: "US", s, isM, wantExt });
    if (!isM && wantExt) {
      // Finnhub 免費端點僅供美股正規盤中加速，盤前／盤後不抓以免混入正規收盤價
      if (liveFlags.usSession === "regular" && finnhubKey && Date.now() >= _finnhubSkipUntil) {
        reqs.push({
          url: "https://finnhub.io/api/v1/quote?symbol=" + encodeURIComponent(s) + "&token=" + encodeURIComponent(finnhubKey),
          opts: { headers: { Accept: "application/json" } },
          timeoutMs: 1800
        });
        tags.push({ t: "US_FH", s });
      }
      // Nasdaq API 作為 Yahoo 盤前／盤後失效時的官方 JSON 備援
      reqs.push({
        url: "https://api.nasdaq.com/api/quote/" + encodeURIComponent(s) + "/info?assetclass=stocks",
        opts: { headers: NSQ_HEADERS },
        timeoutMs: 3000
      });
      tags.push({ t: "US_NSQ", s });
      // Google Finance HTML 僅於美股 24h 夜盤（overnight）啟用，避免盤前／盤後與官方 JSON 互相覆蓋跳價
      if (liveFlags.usSession === "overnight") {
        const ex = GF_EXCH[s] || "NASDAQ";
        reqs.push({
          url: "https://www.google.com/finance/quote/" + encodeURIComponent(s) + ":" + ex,
          opts: { headers: BASE_HEADERS },
          timeoutMs: 2500
        });
        tags.push({ t: "US_GF", s });
      }
    }
  });

  if (!reqs.length && Object.keys(q).length === 0 && mode !== "full") {
    return _jsonResponse({ quotes: {}, marketClosed: true, twHoliday: mf.twHoliday, usHoliday: mf.usHoliday });
  }

  const resList = reqs.length ? await Promise.all(reqs.map((r) => _fetchSafe(r.url, r.opts, r.timeoutMs || 3200))) : [];
  let usedSubreqs = reqs.length;
  const nsqPri = {}, nsqExt = {}, gfExt = {}, invExt = {}, fhQ = {}, txfParsed = {}, cnyesQ = {}, twseQ = {}, twseFallbackQ = {};

  for (let i = 0; i < resList.length; i++) {
    try {
      const txt = resList[i].text || "";
      const tg = tags[i];
      if (!txt) continue;

      if (tg.t === "FUGLE") {
        if (resList[i].status === 429) {
          _fugleSkipUntil = Date.now() + 60000;
          continue;
        }
        const fj = JSON.parse(txt);
        const fp = _num(fj.lastPrice ?? fj.closePrice ?? (fj.lastTrade && fj.lastTrade.price));
        if (!isNaN(fp) && fp > 0) {
          const prevF = _num(fj.previousClose ?? fj.referencePrice);
          let fc = _num(fj.change);
          let fpct = _num(fj.changePercent);
          if (isNaN(fc) && !isNaN(prevF) && prevF > 0) fc = fp - prevF;
          if (isNaN(fpct) && !isNaN(fc) && !isNaN(prevF) && prevF > 0) fpct = (fc / prevF) * 100;
          const fVol = fj.total && typeof fj.total.tradeVolume === "number" ? Math.round(fj.total.tradeVolume) : undefined;
          const fItem = {
            price: +fp.toFixed(2),
            change: isNaN(fc) ? 0 : +fc.toFixed(2),
            pct: isNaN(fpct) ? 0 : +fpct.toFixed(2),
            high: +(_num(fj.highPrice) || fp).toFixed(2),
            low: +(_num(fj.lowPrice) || fp).toFixed(2),
            vol: fVol,
            twSrc: "fugle"
          };
          fugleQ[tg.key] = fItem;
          _memSet("fugle:" + tg.key, fItem, 7);
        }
      } else if (tg.t === "TW") {
        (JSON.parse(txt).msgArray || []).forEach((it) => {
          const c0 = (it.c || "").toUpperCase();
          const key = c0 === "T00" ? "^TWII" : c0;
          if (!key) return;
          const pv = _num(it.y);
          const tradeP = _num(it.z);
          const isRealTrade = !isNaN(tradeP) && tradeP > 0;
          let pr = tradeP;
          if (!isRealTrade && it.b) pr = _num(String(it.b).split("_")[0]);
          if ((isNaN(pr) || pr <= 0) && it.a) pr = _num(String(it.a).split("_")[0]);
          if ((isNaN(pr) || pr <= 0) && !isNaN(pv) && pv > 0) pr = pv;
          if (!isNaN(pr) && pr > 0) {
            const chg = !isNaN(pv) ? +(pr - pv).toFixed(2) : 0;
            const vol = _num(it.v);
            const item = {
              price: +pr.toFixed(2),
              change: chg,
              pct: !isNaN(pv) && pv > 0 ? +((chg / pv) * 100).toFixed(2) : 0,
              high: _num(it.h) || pr,
              low: _num(it.l) || pr,
              vol: isNaN(vol) ? undefined : Math.round(vol),
              twSrc: "twse"
            };
            if (isRealTrade && !twseQ[key]) twseQ[key] = item;
            else if (!twseFallbackQ[key]) twseFallbackQ[key] = item;
          }
        });
      } else if (tg.t === "KR") {
        const kd = (JSON.parse(txt).datas || [])[0];
        if (kd) {
          const kp = _num(kd.closePrice), kc = _num(kd.compareToPreviousClosePrice), kpct = _num(kd.fluctuationsRatio);
          if (!isNaN(kp) && kp > 0) {
            q["^KS11"] = {
              price: +kp.toFixed(2),
              change: isNaN(kc) ? 0 : +kc.toFixed(2),
              pct: isNaN(kpct) ? 0 : +kpct.toFixed(2),
              high: _num(kd.highPrice) || kp,
              low: _num(kd.lowPrice) || kp
            };
          }
        }
      } else if (tg.t === "CNYES_BATCH") {
        const cList = JSON.parse(txt).data || [];
        cList.forEach((cData, idx) => {
          if (!cData || typeof cData !== "object") return;
          const rawId = String(cData["0"] || (tg.syms && tg.syms[idx]) || cData["200010"] || "").trim().toUpperCase();
          const cp = _num(cData["6"]);
          if (isNaN(cp) || cp <= 0) return;
          const prevC = _num(cData["21"]);
          let cc = _num(cData["11"]);
          let cpct = _num(cData["56"]);
          if (isNaN(cc) && !isNaN(prevC) && prevC > 0) cc = cp - prevC;
          if (isNaN(cpct) && !isNaN(cc) && !isNaN(prevC) && prevC > 0) cpct = (cc / prevC) * 100;
          const hi = _num(cData["12"]) || cp;
          const lo = _num(cData["13"]) || cp;
          if (rawId === "TWF:TXF:FUTURES" || rawId.includes(":TXF:")) {
            txfParsed[3] = {
              price: Math.round(cp),
              change: isNaN(cc) ? 0 : Math.round(cc),
              pct: isNaN(cpct) ? 0 : +cpct.toFixed(2),
              high: Math.round(hi),
              low: Math.round(lo),
              sessionTag: mf.isTxfNight ? "夜盤" : "日盤",
              txfSrc: "cnyes"
            };
          } else if (rawId === "TWS:TSE01:INDEX" || rawId.includes(":TSE01:")) {
            cnyesQ["^TWII"] = { price: +cp.toFixed(2), change: isNaN(cc) ? 0 : +cc.toFixed(2), pct: isNaN(cpct) ? 0 : +cpct.toFixed(2), high: +hi.toFixed(2), low: +lo.toFixed(2), twSrc: "cnyes" };
          } else {
            const mSym = rawId.match(/^TWS:([0-9A-Z]{2,8}):/);
            if (mSym) {
              cnyesQ[mSym[1]] = { price: +cp.toFixed(2), change: isNaN(cc) ? 0 : +cc.toFixed(2), pct: isNaN(cpct) ? 0 : +cpct.toFixed(2), high: +hi.toFixed(2), low: +lo.toFixed(2), twSrc: "cnyes" };
            }
          }
        });
      } else if (tg.t === "TXF") {
        const tlist = ((JSON.parse(txt).RtData || {}).QuoteList) || [];
        const txfCands = tlist.filter((r) => {
          const sid = String(r.SymbolID || "").trim();
          return /^TXF[A-Z]\d(?:-[FM])?$/.test(sid) && (_num(r.CLastPrice) > 0 || _num(r.CRefPrice) > 0);
        });
        const near = txfCands.find((r) => _num(r.CLastPrice) > 0) || txfCands[0];
        if (near) {
          let tp = _num(near.CLastPrice);
          if (isNaN(tp) || tp <= 0) tp = _num(near.CRefPrice);
          let tc = _num(near.CDiff), tpct = _num(near.CDiffRate);
          const refP = _num(near.CRefPrice);
          if (isNaN(tc) && !isNaN(refP) && refP > 0) tc = tp - refP;
          if (isNaN(tpct) && !isNaN(refP) && refP > 0) tpct = (tc / refP) * 100;
          if (!isNaN(tp) && tp > 0) {
            txfParsed[tg.prio] = {
              price: Math.round(tp),
              change: isNaN(tc) ? 0 : Math.round(tc),
              pct: isNaN(tpct) ? 0 : +tpct.toFixed(2),
              high: Math.round(_num(near.CHighPrice) || tp),
              low: Math.round(_num(near.CLowPrice) || tp),
              sessionTag: tg.sessionTag || "",
              txfSrc: "taifex"
            };
          }
        }
      } else if (tg.t === "TXF_YAHOO") {
        // 解析 Yahoo 奇摩股市 WTX& 頁面內嵌即時報價 JSON
        const mYp = txt.match(/"symbol":"WTX&"[\s\S]{0,1200}?"price":\{"raw":([\d.]+)/) ||
                    txt.match(/"regularMarketPrice":\{"raw":([\d.]+)/);
        const mYc = txt.match(/"symbol":"WTX&"[\s\S]{0,1200}?"change":\{"raw":(-?[\d.]+)/) ||
                    txt.match(/"regularMarketChange":\{"raw":(-?[\d.]+)/);
        const mYpct = txt.match(/"symbol":"WTX&"[\s\S]{0,1200}?"changePercent":\{"raw":(-?[\d.]+)/) ||
                      txt.match(/"regularMarketChangePercent":\{"raw":(-?[\d.]+)/);
        const mYhi = txt.match(/"regularMarketDayHigh":\{"raw":([\d.]+)/);
        const mYlo = txt.match(/"regularMarketDayLow":\{"raw":([\d.]+)/);
        if (mYp) {
          const yp = _num(mYp[1]);
          if (!isNaN(yp) && yp > 1000) {
            const yc = mYc ? _num(mYc[1]) : 0;
            const ypct = mYpct ? _num(mYpct[1]) : 0;
            txfParsed[4] = {
              price: Math.round(yp),
              change: isNaN(yc) ? 0 : Math.round(yc),
              pct: isNaN(ypct) ? 0 : +ypct.toFixed(2),
              high: mYhi && _num(mYhi[1]) > 1000 ? Math.round(_num(mYhi[1])) : Math.round(yp),
              low: mYlo && _num(mYlo[1]) > 1000 ? Math.round(_num(mYlo[1])) : Math.round(yp),
              sessionTag: tg.sessionTag || ""
            };
          }
        }
      } else if (tg.t === "US") {
        const resObj = ((JSON.parse(txt).chart || {}).result || [])[0] || {};
        const meta = resObj.meta;
        if (meta && typeof meta.regularMarketPrice === "number") {
          const up = meta.regularMarketPrice;
          let pv2 = meta.previousClose || meta.chartPreviousClose || up;
          if (tg.isM) {
            const mCloses = ((((resObj.indicators || {}).quote || [])[0] || {}).close || []).filter((v) => typeof v === "number" && !isNaN(v) && v > 0);
            if (mCloses.length >= 2) {
              const lastC = mCloses[mCloses.length - 1], prevC = mCloses[mCloses.length - 2];
              if (Math.abs(up - lastC) < 0.0005 || up === prevC) pv2 = prevC;
              else pv2 = lastC;
            }
          }
          const uc = +(up - pv2).toFixed(3);
          const upct = pv2 ? +((uc / pv2) * 100).toFixed(2) : 0;
          const dec = tg.s === "TWD=X" ? 3 : 2;
          const item = {
            price: +up.toFixed(dec),
            change: +uc.toFixed(dec),
            pct: upct,
            high: meta.regularMarketDayHigh || up,
            low: meta.regularMarketDayLow || up
          };
          if (!tg.isM && tg.wantExt) {
            const curSess = liveFlags.usSession;
            let extPrice = 0, extTs = 0, extLabel = curSess === "pre" ? "盤前" : "盤後";
            const ts = resObj.timestamp || [];
            const closes = (((resObj.indicators || {}).quote || [])[0] || {}).close || [];
            const ctp = meta.currentTradingPeriod || {};
            const postP = ctp.post || {}, preP = ctp.pre || {};
            if (curSess === "pre") {
              // 優先採用 Yahoo Consolidated Tape 即時盤前報價與時間戳，無值時才退回最新 1 分 K
              if (typeof meta.preMarketPrice === "number" && meta.preMarketPrice > 0) {
                extPrice = meta.preMarketPrice;
                extTs = typeof meta.preMarketTime === "number" ? meta.preMarketTime : 0;
                extLabel = "盤前";
              }
              if (extPrice <= 0) {
                for (let k = ts.length - 1; k >= 0; k--) {
                  const cv = closes[k];
                  if (typeof cv !== "number" || isNaN(cv) || cv <= 0) continue;
                  if (preP.start && preP.end && ts[k] >= preP.start && ts[k] <= preP.end) { extPrice = cv; extTs = ts[k] || 0; extLabel = "盤前"; break; }
                }
              }
            } else if (curSess !== "regular") {
              // 美股 24h 夜盤（09:00-17:00 台北時間）優先讀取 Yahoo Blue Ocean 即時夜盤價 overnightMarketPrice
              if (curSess === "overnight" && typeof meta.overnightMarketPrice === "number" && meta.overnightMarketPrice > 0) {
                extPrice = meta.overnightMarketPrice;
                extTs = typeof meta.overnightMarketTime === "number" ? meta.overnightMarketTime : 0;
                extLabel = "夜盤";
              }
              // 盤後或無夜盤資料時，採用 Yahoo Consolidated Tape 即時盤後報價與時間戳（涵蓋 NYSE TSM 與 NASDAQ NVDA）
              if (extPrice <= 0 && typeof meta.postMarketPrice === "number" && meta.postMarketPrice > 0) {
                extPrice = meta.postMarketPrice;
                extTs = typeof meta.postMarketTime === "number" ? meta.postMarketTime : 0;
                extLabel = "盤後";
              }
              if (extPrice <= 0) {
                for (let k = ts.length - 1; k >= 0; k--) {
                  const cv = closes[k];
                  if (typeof cv !== "number" || isNaN(cv) || cv <= 0) continue;
                  if (postP.start && postP.end && ts[k] >= postP.start && ts[k] <= postP.end) { extPrice = cv; extTs = ts[k] || 0; extLabel = "盤後"; break; }
                }
              }
            }
            if (extPrice > 0) {
              const ec = +(extPrice - up).toFixed(2);
              item.extPrice = +extPrice.toFixed(2);
              item.extChange = ec;
              item.extPct = up > 0 ? +((ec / up) * 100).toFixed(2) : 0;
              item.extLabel = extLabel;
              item.extTs = extTs;
              item.extSrc = "yahoo";
            } else {
              item.extPrice = 0;
              item.extLabel = "";
              item.extTs = 0;
              item.extSrc = "";
            }
          }
          q[tg.s] = item;
          if (tg.isM) _memSet("macro:" + tg.s, item, 4);
        }
      } else if (tg.t === "US_FH") {
        if (resList[i].status === 429) { _finnhubSkipUntil = Date.now() + 60000; continue; }
        const fh = JSON.parse(txt) || {};
        if (typeof fh.c === "number" && fh.c > 0) {
          fhQ[tg.s] = {
            price: +fh.c.toFixed(2),
            change: typeof fh.d === "number" ? +fh.d.toFixed(2) : 0,
            pct: typeof fh.dp === "number" ? +fh.dp.toFixed(2) : 0,
            high: typeof fh.h === "number" && fh.h > 0 ? +fh.h.toFixed(2) : +fh.c.toFixed(2),
            low: typeof fh.l === "number" && fh.l > 0 ? +fh.l.toFixed(2) : +fh.c.toFixed(2)
          };
        }
      } else if (tg.t === "US_NSQ") {
        const nd = (JSON.parse(txt) || {}).data || {};
        const sec = nd.secondaryData || {};
        const pri = nd.primaryData || {};
        const mStat = String(nd.marketStatus || "").toLowerCase();
        const secP = _num(String(sec.lastSalePrice || "").replace(/\$/g, ""));
        const priP = _num(String(pri.lastSalePrice || "").replace(/\$/g, ""));
        if (!isNaN(priP) && priP > 0) {
          const priChg = _num(String(pri.netChange || "").replace(/\$/g, ""));
          const priPct = _num(String(pri.percentageChange || "").replace(/%/g, ""));
          nsqPri[tg.s] = {
            price: +priP.toFixed(2),
            change: !isNaN(priChg) ? +priChg.toFixed(2) : 0,
            pct: !isNaN(priPct) ? +priPct.toFixed(2) : 0,
            high: +priP.toFixed(2),
            low: +priP.toFixed(2)
          };
        }
        if (!isNaN(secP) && secP > 0) {
          const isPreN = mStat.includes("pre") || /pre/i.test(String(sec.lastTradeTimestamp || ""));
          const secChg = _num(String(sec.netChange || "").replace(/\$/g, ""));
          const secPct = _num(String(sec.percentageChange || "").replace(/%/g, ""));
          nsqExt[tg.s] = {
            price: secP,
            change: !isNaN(secChg) ? secChg : !isNaN(priP) && priP > 0 ? +(secP - priP).toFixed(2) : NaN,
            pct: !isNaN(secPct) ? secPct : NaN,
            label: isPreN ? "盤前" : "盤後"
          };
        }
      } else if (tg.t === "US_GF") {
        const mGf = txt.match(/(After\s*hours|Pre-market|Overnight|盤後|盤前|夜盤)[\s\S]{0,350}?\$([\d,]+\.\d{2})/i);
        if (mGf) {
          const isPreG = /pre|盤前/i.test(mGf[1]);
          const isOvG = /overnight|夜盤/i.test(mGf[1]);
          const gp = _num(mGf[2]);
          if (!isNaN(gp) && gp > 0) gfExt[tg.s] = { price: gp, label: isOvG ? "夜盤" : (isPreG ? "盤前" : "盤後") };
        }
      } else if (tg.t === "US_INV") {
        const mInv =
          txt.match(/data-test="(after-hours-price|pre-market-price)"[^>]*>\s*([\d,]+\.\d{2})/i) ||
          txt.match(/(收市後|盤前|盤後|After\s*hours|Pre-market)[\s\S]{0,220}?([\d,]+\.\d{2})/i);
        if (mInv) {
          const isPreI = /pre|盤前/i.test(mInv[1]);
          const ip = _num(mInv[2]);
          if (!isNaN(ip) && ip > 0) invExt[tg.s] = { price: ip, label: isPreI ? "盤前" : "盤後" };
        }
      }
    } catch (_) {}
  }

  // 台指期單一高速主來源：優先採用鉅亨網 TWF:TXF:FUTURES（約 150ms 秒回、零卡頓），僅在鉅亨網無值時才退回期交所或短暫快取
  const prevTxf = _memGet("txf_last");
  let chosenTxf = null, txfIsFresh = false;
  if (txfParsed[3]) {
    chosenTxf = txfParsed[3];
    txfIsFresh = true;
  } else if (txfParsed[1]) {
    chosenTxf = txfParsed[1];
    txfIsFresh = true;
  } else if (mf.isTxfOpen && us.includes("TXF") && Date.now() >= _taifexSkipUntil) {
    // 鉅亨網真的無值時才動態補查一次期交所（不拖慢平時 5 秒輪詢）
    try {
      const fbRes = await _fetchSafe("https://mis.taifex.com.tw/futures/api/getQuoteList", {
        method: "POST",
        headers: TAIFEX_HEADERS,
        body: JSON.stringify({ MarketType: mf.isTxfNight ? "1" : "0", SymbolType: "F", KindID: "1", CID: "TXF", ExpireMonth: "", RowSize: "全部", PageNo: "", SortColumn: "", AscDesc: "A" })
      }, 2000);
      if (fbRes.ok && fbRes.text) {
        const tlist = ((JSON.parse(fbRes.text).RtData || {}).QuoteList) || [];
        const txfCands = tlist.filter((r) => /^TXF[A-Z]\d(?:-[FM])?$/.test(String(r.SymbolID || "").trim()) && (_num(r.CLastPrice) > 0 || _num(r.CRefPrice) > 0));
        const near = txfCands.find((r) => _num(r.CLastPrice) > 0) || txfCands[0];
        if (near) {
          let tp = _num(near.CLastPrice); if (isNaN(tp) || tp <= 0) tp = _num(near.CRefPrice);
          const refP = _num(near.CRefPrice);
          let tc = _num(near.CDiff), tpct = _num(near.CDiffRate);
          if (isNaN(tc) && !isNaN(refP) && refP > 0) tc = tp - refP;
          if (isNaN(tpct) && !isNaN(refP) && refP > 0) tpct = (tc / refP) * 100;
          if (!isNaN(tp) && tp > 0) {
            chosenTxf = { price: Math.round(tp), change: isNaN(tc) ? 0 : Math.round(tc), pct: isNaN(tpct) ? 0 : +tpct.toFixed(2), high: Math.round(_num(near.CHighPrice) || tp), low: Math.round(_num(near.CLowPrice) || tp), sessionTag: mf.isTxfNight ? "夜盤" : "日盤", txfSrc: "taifex" };
            txfIsFresh = true;
          }
        }
      } else {
        _taifexSkipUntil = Date.now() + 180000;
      }
    } catch (_) {}
  }
  if (!chosenTxf && prevTxf && (Date.now() - prevTxf.savedAt) < 30000 && prevTxf.sessionTag === (mf.isTxfNight ? "夜盤" : "日盤")) {
    chosenTxf = { price: prevTxf.price, change: prevTxf.change, pct: prevTxf.pct, high: prevTxf.high, low: prevTxf.low, sessionTag: prevTxf.sessionTag, txfSrc: prevTxf.txfSrc };
  }
  if (chosenTxf) {
    q["TXF"] = chosenTxf;
    if (txfIsFresh) _memSet("txf_last", Object.assign({ savedAt: Date.now() }, chosenTxf), 60);
  }

  // 台股與加權指數單一主來源鎖定（防跨源覆蓋跳價）：
  // 優先順序：1. 富果官方即時 (fugle) -> 2. 鉅亨網高速批次 (cnyes) -> 3. 證交所真實成交價 (twse) -> 4. 證交所委買賣備援
  // 若富果在 25 秒內剛提供有效報價且未觸發 429 限流，單次逾時先保留富果價不跳回延遲備援源
  const twAllSyms = new Set([...Object.keys(fugleQ), ...Object.keys(cnyesQ), ...Object.keys(twseQ), ...Object.keys(twseFallbackQ)]);
  twAllSyms.forEach((sym) => {
    const prevTw = _memGet("tw_last:" + sym);
    const prevFugleFresh = prevTw && prevTw.twSrc === "fugle" && (Date.now() - prevTw.savedAt) < 25000 && Date.now() >= _fugleSkipUntil;
    let chosen = null;
    if (fugleQ[sym] && fugleQ[sym].price > 0) {
      chosen = fugleQ[sym];
    } else if (prevFugleFresh) {
      chosen = {
        price: prevTw.price, change: prevTw.change, pct: prevTw.pct,
        high: prevTw.high, low: prevTw.low, vol: prevTw.vol, twSrc: "fugle"
      };
    } else if (cnyesQ[sym] && cnyesQ[sym].price > 0) {
      chosen = cnyesQ[sym];
    } else if (twseQ[sym] && twseQ[sym].price > 0) {
      chosen = twseQ[sym];
    } else if (twseFallbackQ[sym] && twseFallbackQ[sym].price > 0) {
      chosen = twseFallbackQ[sym];
    }
    if (chosen) {
      q[sym] = chosen;
      const isFreshTw = !(prevFugleFresh && !(fugleQ[sym] && fugleQ[sym].price > 0));
      if (isFreshTw) _memSet("tw_last:" + sym, Object.assign({ savedAt: Date.now() }, chosen), 60);
    }
  });

  Object.keys(nsqPri).forEach((sym) => {
    if (!q[sym] && nsqPri[sym] && nsqPri[sym].price > 0) q[sym] = nsqPri[sym];
  });

  Object.keys(fhQ).forEach((sym) => {
    if (!q[sym] && fhQ[sym] && fhQ[sym].price > 0) q[sym] = Object.assign({}, fhQ[sym]);
    else if (liveFlags.usSession === "regular" && fhQ[sym] && fhQ[sym].price > 0 && q[sym]) {
      q[sym].price = fhQ[sym].price;
      q[sym].change = fhQ[sym].change;
      q[sym].pct = fhQ[sym].pct;
    }
  });

  Object.keys(q).forEach((sym) => {
    const curSess = liveFlags.usSession;
    const isExtAllowed = (src) => {
      if (!src || !(src.price > 0)) return false;
      if (curSess === "pre") return src.label === "盤前";
      if (curSess === "post") return src.label === "盤後";
      if (curSess === "overnight") return src.label === "夜盤" || src.label === "盤後";
      return false;
    };
    if (q[sym] && q[sym].price > 0 && curSess !== "regular") {
      // 單一主來源鎖定（防止不同資料源互相覆蓋跳價）：
      // 盤前／盤後統一以 Yahoo Consolidated Tape（涵蓋 NYSE 與 NASDAQ 全市場）為單一主來源，僅在 Yahoo 無值時才退回 Nasdaq API；
      // 24h 夜盤（overnight）優先取 Google Finance 夜盤，無值再退回 Yahoo／Nasdaq 收盤後最後價。
      const yahooExt = (q[sym].extPrice > 0)
        ? { price: q[sym].extPrice, label: q[sym].extLabel || (curSess === "pre" ? "盤前" : "盤後"), ts: q[sym].extTs || 0, src: "yahoo" }
        : null;
      const nsqCand = nsqExt[sym] ? Object.assign({ ts: 0, src: "nsq" }, nsqExt[sym]) : null;
      const gfCand = gfExt[sym] ? Object.assign({ ts: 0, src: "gf" }, gfExt[sym]) : null;
      let bestExt = null;
      if (curSess === "overnight") {
        // 夜盤時段（09:00-17:00 台北時間）：優先取即時夜盤（Yahoo overnightMarketPrice 或 Google Finance 夜盤），皆無時才顯示 09:00 收盤之盤後價
        bestExt =
          (yahooExt && yahooExt.label === "夜盤" && yahooExt) ||
          (gfCand && gfCand.label === "夜盤" && gfCand) ||
          (isExtAllowed(yahooExt) && yahooExt) ||
          (isExtAllowed(gfCand) && gfCand) ||
          (isExtAllowed(nsqCand) && nsqCand) ||
          null;
      } else {
        bestExt =
          (isExtAllowed(yahooExt) && yahooExt) ||
          (isExtAllowed(nsqCand) && nsqCand) ||
          null;
      }
      // 單調時間戳與主來源鎖定保護：僅在真的取得新報價時才刷新 savedAt，絕不永久鎖死舊價
      const prevExt = _memGet("usq_ext:" + sym);
      let usedCachedExt = false;
      if (bestExt && prevExt && prevExt.label === bestExt.label) {
        const prevFresh = (Date.now() - prevExt.savedAt) < 25000;
        if (bestExt.ts > 0 && prevExt.ts > 0 && bestExt.ts < prevExt.ts) {
          bestExt = prevExt;
          usedCachedExt = true;
        } else if (prevExt.src === "yahoo" && bestExt.src !== "yahoo" && prevFresh) {
          bestExt = prevExt;
          usedCachedExt = true;
        }
      } else if (!bestExt && prevExt && isExtAllowed(prevExt) && (Date.now() - prevExt.savedAt) < 25000) {
        bestExt = prevExt;
        usedCachedExt = true;
      }
      if (bestExt) {
        const ep = bestExt.price;
        const ec = +(ep - q[sym].price).toFixed(2);
        const epct = +((ec / q[sym].price) * 100).toFixed(2);
        q[sym].extPrice = +ep.toFixed(2);
        q[sym].extChange = ec;
        q[sym].extPct = epct;
        q[sym].extLabel = bestExt.label;
        q[sym].extTs = bestExt.ts || 0;
        q[sym].extSrc = bestExt.src || "";
        if (!usedCachedExt) {
          _memSet("usq_ext:" + sym, {
            price: q[sym].extPrice,
            label: q[sym].extLabel,
            ts: q[sym].extTs,
            src: q[sym].extSrc,
            savedAt: Date.now()
          }, 120);
        }
      }
    }
    if (q[sym] && q[sym].price > 0 && us.includes(sym) && sym !== "^TWII" && sym !== "^KS11" && sym !== "TXF" && sym !== "TWD=X" && sym !== "^TNX" && sym !== "^VIX") {
      const isLiveUs = liveFlags.isUsExtOpen;
      _memSet("usq:" + sym, q[sym], isLiveUs ? 4 : 60);
    }
  });

  // 2. Mode: full -> 三大法人＋融資＋期貨未平倉＋多空情緒＋Google News＋技術指標
  if (mode === "full") {
    try {
      const fmStart = _fmtYmdUtc(new Date(Date.now() + 8 * 3600000 - 12 * 86400000));
      // v3.6：17 路並行抓取（含鉅亨網即時快訊與已驗證籌碼／維持率來源，已移除 4 個無效 SPA 頁）
      const fullReqEntries = [
        ["bfi", { url: "https://www.twse.com.tw/rwd/zh/fund/BFI82U?response=json", opts: { headers: BASE_HEADERS } }],
        ["margn", { url: "https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?response=json", opts: { headers: BASE_HEADERS } }],
        ["moneydj", { url: "https://kgieworld.moneydj.com/z/ze/zej/zej.djhtm", opts: { headers: BASE_HEADERS, _decodeBig5: true } }],
        ["taifexFut", { url: "https://www.taifex.com.tw/cht/3/futContractsDate", opts: { headers: BASE_HEADERS } }],
        ["taifexPc", { url: "https://www.taifex.com.tw/cht/3/pcRatio", opts: { headers: BASE_HEADERS } }],
        ["ptt", { url: "https://www.ptt.cc/bbs/Stock/index.html", opts: { headers: { "User-Agent": "Mozilla/5.0", Cookie: "over18=1" } } }],
        ["cnn", { url: "https://production.dataviz.cnn.io/index/fearandgreed/graphdata", opts: { headers: { "User-Agent": BASE_HEADERS["User-Agent"], Accept: "application/json, text/plain, */*", Referer: "https://edition.cnn.com/", Origin: "https://edition.cnn.com" } } }],
        ["gnews", { url: "https://news.google.com/rss/search?q=" + encodeURIComponent("台股 OR 台積電 OR 聯準會 OR 輝達 when:2d") + "&hl=zh-TW&gl=TW&ceid=TW:zh-Hant", opts: { headers: BASE_HEADERS } }],
        ["wgRetail", { url: "https://www.wantgoo.com/futures/retail-indicator/wmt&", opts: { headers: BASE_HEADERS } }],
        ["wearn", { url: "https://stock.wearn.com/taifexphoto.asp", opts: { headers: BASE_HEADERS, _decodeBig5: true } }],
        ["taifexOa", { url: "https://openapi.taifex.com.tw/v1/MarketDataOfMajorInstitutionalTradersDetailsOfFuturesContractsBytheDate", opts: { headers: BASE_HEADERS } }],
        ["finmind", { url: "https://api.finmindtrade.com/api/v4/data?dataset=TaiwanFuturesInstitutionalInvestors&data_id=TX&start_date=" + fmStart, opts: { headers: BASE_HEADERS } }],
        ["histock", { url: "https://histock.tw/stock/three.aspx?m=mg", opts: { headers: BASE_HEADERS } }],
        ["opop", { url: "https://opop.tw/margin-maintenance-ratio/", opts: { headers: BASE_HEADERS } }],
        ["blave", { url: "https://blave.org/studio/twstock/zh/market/margin", opts: { headers: BASE_HEADERS } }],
        ["socialRss", { url: "https://news.google.com/rss/search?q=" + encodeURIComponent("台股 (Threads OR Dcard OR PTT OR 網友 OR 熱議) when:2d") + "&hl=zh-TW&gl=TW&ceid=TW:zh-Hant", opts: { headers: BASE_HEADERS } }],
        ["cnyesNews", { url: "https://api.cnyes.com/media/api/v1/newslist/category/headline?page=1&limit=15", opts: { headers: BASE_HEADERS } }]
      ];
      const fArr = await Promise.all(fullReqEntries.map(([, r]) => _fetchSafe(r.url, r.opts, 6500)));
      const fMap = Object.fromEntries(fullReqEntries.map(([k], idx) => [k, fArr[idx]]));
      usedSubreqs += fullReqEntries.length;

      // (A) 證交所三大法人買賣超
      try {
        const bfi = JSON.parse(fMap.bfi.text);
        if (bfi && Array.isArray(bfi.data)) {
          let dSum = 0, fSum = 0;
          bfi.data.forEach((row) => {
            const nm = String(row[0] || ""), net = _num(row[3]);
            if (isNaN(net)) return;
            if (nm.includes("外資及陸資") || nm.includes("外資自營商")) fSum += net;
            else if (nm.includes("投信")) chips.instTrust = +(net / 1e8).toFixed(2);
            else if (nm.includes("自營商")) dSum += net;
          });
          if (fSum !== 0) chips.instForeign = +(fSum / 1e8).toFixed(2);
          if (dSum !== 0) chips.instDealer = +(dSum / 1e8).toFixed(2);
        }
      } catch (_) {}

      // 日期轉 YYYYMMDD 數值共用工具
      const _toYmdNum = (s) => {
        const str = String(s || "").trim();
        const m8 = str.match(/(20\d{2})[\/-]?(\d{1,2})[\/-]?(\d{1,2})/);
        if (m8) return parseInt(m8[1] + m8[2].padStart(2, "0") + m8[3].padStart(2, "0"), 10);
        const mRoc = str.match(/^(\d{3})[\/-](\d{1,2})[\/-](\d{1,2})$/);
        if (mRoc) return parseInt(String(parseInt(mRoc[1], 10) + 1911) + mRoc[2].padStart(2, "0") + mRoc[3].padStart(2, "0"), 10);
        const mMd = str.match(/^(\d{1,2})\/(\d{1,2})$/);
        if (mMd) {
          const yr = new Date(Date.now() + 8 * 3600000).getUTCFullYear();
          return parseInt(String(yr) + mMd[1].padStart(2, "0") + mMd[2].padStart(2, "0"), 10);
        }
        return 0;
      };

      // (B) 上市融資餘額＆增減（依資料日期取最新：證交所 MI_MARGN / HiStock / 玉山 / 凱基）
      const marginCands = [];
      try {
        const mg = JSON.parse(fMap.margn.text);
        const mgYmd = _toYmdNum(mg && mg.date ? mg.date : "");
        const tbls = mg && mg.tables ? mg.tables : [];
        tbls.forEach((tb) => {
          (tb.data || []).forEach((row) => {
            if (String(row[0] || "").includes("融資金額")) {
              const prevM = _num(row[4]), curM = _num(row[5]);
              if (!isNaN(curM) && curM > 0) {
                marginCands.push({
                  ymd: mgYmd, prio: 4,
                  bal: +(curM / 1e5).toFixed(2),
                  chg: (!isNaN(prevM) && prevM > 0) ? +((curM - prevM) / 1e5).toFixed(2) : undefined,
                  src: "TWSE"
                });
              }
            }
          });
        });
      } catch (_) {}

      try {
        const hsText = (fMap.histock && fMap.histock.text ? fMap.histock.text : "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ");
        const hsM = hsText.match(/(\d{1,2}\/\d{1,2})\s+([\d,]+(?:\.\d+)?)\s+([+-]?[\d,]+(?:\.\d+)?)\s+[\d,]+\s+[+-]?[\d,]+\s+[\d,]+\.\d{2}\s+[+-]?\d+\.\d+%?/);
        if (hsM) {
          const hb = _num(hsM[2]), hc = _num(hsM[3]);
          if (!isNaN(hb) && hb > 0) {
            marginCands.push({ ymd: _toYmdNum(hsM[1]), prio: 3, bal: +hb.toFixed(2), chg: !isNaN(hc) ? +hc.toFixed(2) : undefined, src: "HiStock" });
          }
        }
      } catch (_) {}

      // (B2) 大盤融資餘額結算＆維持率（依日期取最新：Blave / OP投資）
      try {
        if (marginCands.length > 0) {
          marginCands.sort((a, b) => (b.ymd - a.ymd) || (b.prio - a.prio));
          chips.marginBalance = marginCands[0].bal;
          if (typeof marginCands[0].chg === "number") chips.marginChange = marginCands[0].chg;
        }
        const maintCands = [];
        try {
          const opText = (fMap.opop && fMap.opop.text ? fMap.opop.text : "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ");
          const opM = opText.match(/(20\d{2}\/\d{1,2}\/\d{1,2})\s+大盤融資維持率\s+(\d{2,3}\.\d{1,2})\s*%/);
          if (opM) {
            const omr = parseFloat(opM[2]);
            if (!isNaN(omr) && omr >= 80 && omr <= 350) {
              maintCands.push({ ymd: _toYmdNum(opM[1]), prio: 4, ratio: +omr.toFixed(2), src: "OP投資" });
            }
          }
        } catch (_) {}
        try {
          const blText = (fMap.blave && fMap.blave.text ? fMap.blave.text : "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ");
          const blM = blText.match(/(20\d{2}-\d{1,2}-\d{1,2})[\s\S]{0,60}?(\d{2,3}\.\d{1,2})\s*%/);
          if (blM) {
            const bmr = parseFloat(blM[2]);
            if (!isNaN(bmr) && bmr >= 80 && bmr <= 350) {
              maintCands.push({ ymd: _toYmdNum(blM[1]), prio: 4, ratio: +bmr.toFixed(2), src: "Blave" });
            }
          }
        } catch (_) {}
        if (maintCands.length > 0) {
          maintCands.sort((a, b) => (b.ymd - a.ymd) || (b.prio - a.prio));
          chips.maintRatio = maintCands[0].ratio;
        }
        if (wantDebug) {
          chips.marginDebug = {
            twseStatus: fMap.margn ? fMap.margn.status : 0,
            hsStatus: fMap.histock ? fMap.histock.status : 0,
            opopStatus: fMap.opop ? fMap.opop.status : 0,
            blaveStatus: fMap.blave ? fMap.blave.status : 0,
            marginCands: marginCands.map((c) => `${c.src}:${c.ymd}:${c.bal}`),
            maintCands: maintCands.map((c) => `${c.src}:${c.ymd}:${c.ratio}`)
          };
        }
      } catch (_) {}

      // (C) 期交所外資台指期未平倉（依資料日期取最新：期交所 / OpenAPI / 聚財網 / 凱基證券）＋散戶多空比
      try {
        const oiCands = [];


        const tfHtml = fMap.taifexFut.text || "";
        const mTf = tfHtml.match(/臺股期貨[\s\S]{0,2500}?外資[\s\S]{0,1200}?<\/tr>/i);
        if (mTf) {
          const tfNums = (mTf[0].replace(/<[^>]+>/g, " ").match(/-?\d[\d,]*/g) || []).map((x) => parseInt(x.replace(/,/g, ""), 10));
          if (tfNums.length >= 12 && Math.abs(tfNums[10]) <= 350000) {
            const tfDateM = tfHtml.match(/日期[：:\s]*(20\d{2}\/\d{1,2}\/\d{1,2})/);
            oiCands.push({
              ymd: tfDateM ? _toYmdNum(tfDateM[1]) : 0, prio: 4,
              net: tfNums[10], chg: Math.abs(tfNums[4]) <= 200000 ? tfNums[4] : 0, src: "臺灣期交所"
            });
          }
        }

        // FinMind 官方期貨三大法人 JSON API（純 JSON、免爬蟲、16:30 後更新）
        try {
          const fmJson = JSON.parse((fMap.finmind && fMap.finmind.text) || "{}");
          const fmArr = Array.isArray(fmJson.data) ? fmJson.data : [];
          const fmByDate = {};
          for (const r of fmArr) {
            const inv = String(r.institutional_investors || "");
            if (!/外資|Foreign/i.test(inv)) continue;
            const dt = String(r.date || "").slice(0, 10);
            const ymd = _toYmdNum(dt);
            if (!ymd) continue;
            const lOi = _num(r.long_open_interest_balance_volume);
            const sOi = _num(r.short_open_interest_balance_volume);
            if (!isNaN(lOi) && !isNaN(sOi)) {
              fmByDate[ymd] = (fmByDate[ymd] || 0) + Math.round(lOi - sOi);
            }
          }
          const fmDates = Object.keys(fmByDate).map(Number).sort((a, b) => b - a);
          if (fmDates.length > 0 && Math.abs(fmByDate[fmDates[0]]) <= 350000) {
            const net0 = fmByDate[fmDates[0]];
            const chg0 = fmDates.length >= 2 ? (net0 - fmByDate[fmDates[1]]) : 0;
            oiCands.push({
              ymd: fmDates[0], prio: 6,
              net: net0, chg: Math.abs(chg0) <= 200000 ? chg0 : 0, src: "FinMind"
            });
          }
        } catch (_) {}

        // 聚財網外資台指期未平倉（含民國日期，自動計算當日與前日差額）
        try {
          const wHtml = fMap.wearn && fMap.wearn.text ? fMap.wearn.text : "";
          const trMatches = wHtml.split(/<tr[^>]*>/i);
          const wearnRows = [];
          for (const rawTr of trMatches) {
            const tr = rawTr.split(/<\/tr>/i)[0] || "";
            if (!/\d{3}\/\d{1,2}\/\d{1,2}/.test(tr)) continue;
            const clean = tr.replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim();
            const dm = clean.match(/^(\d{3}\/\d{1,2}\/\d{1,2})\s+(.+)$/);
            if (!dm) continue;
            const nums = (dm[2].match(/-?\d[\d,]*/g) || []).map((x) => parseInt(x.replace(/,/g, ""), 10));
            if (nums.length >= 6 && !isNaN(nums[4]) && Math.abs(nums[4]) <= 350000) {
              wearnRows.push({ ymd: _toYmdNum(dm[1]), net: nums[4] });
              if (wearnRows.length >= 2) break;
            }
          }
          if (wearnRows.length > 0) {
            const diff = wearnRows.length >= 2 ? (wearnRows[0].net - wearnRows[1].net) : 0;
            oiCands.push({
              ymd: wearnRows[0].ymd, prio: 3,
              net: wearnRows[0].net, chg: Math.abs(diff) <= 200000 ? diff : 0, src: "聚財網"
            });
          }
        } catch (_) {}

        // 期交所 OpenAPI JSON（已並行抓取於 fMap.taifexOa）
        try {
          const oaArr = JSON.parse((fMap.taifexOa && fMap.taifexOa.text) || "[]");
          if (Array.isArray(oaArr)) {
            const row = oaArr.find((r) => /臺股期貨|TXF/.test(String(r["商品名稱"] || r.ContractCode || "")) && /外資/.test(String(r["身分別"] || r.Identity || "")));
            if (row) {
              const netV = _num(row["未平倉餘額多空淨額口數"] ?? row["多空未平倉淨額口數"] ?? row.NetOpenInterest);
              const chgV = _num(row["多空交易淨額口數"] ?? row.NetTradingVolume ?? 0);
              if (!isNaN(netV) && Math.abs(netV) <= 350000) {
                oiCands.push({
                  ymd: _toYmdNum(row["日期"] || row.Date || ""), prio: 2,
                  net: Math.round(netV), chg: !isNaN(chgV) && Math.abs(chgV) <= 200000 ? Math.round(chgV) : 0, src: "期交所 OpenAPI"
                });
              }
            }
          }
        } catch (_) {}

        if (wantDebug) {
          chips.foreignOiDebug = {
            wearnStatus: fMap.wearn ? fMap.wearn.status : 0,
            tfStatus: fMap.taifexFut ? fMap.taifexFut.status : 0,
            oaStatus: fMap.taifexOa ? fMap.taifexOa.status : 0,
            fmStatus: fMap.finmind ? fMap.finmind.status : 0,
            cands: oiCands.map((c) => `${c.src}:${c.ymd}:${c.net}`)
          };
        }

        // 凱基證券備援
        if (oiCands.length === 0) {
          const html0 = fMap.moneydj.text || "";
          const mRow = html0.match(/臺股期貨[\s\S]{0,1200}?外資[\s\S]{0,600}?<\/tr>/i) || html0.match(/台指期[\s\S]{0,1200}?外資[\s\S]{0,600}?<\/tr>/i);
          if (mRow) {
            const nums = (mRow[0].replace(/<[^>]+>/g, " ").match(/-?\d[\d,]*/g) || []).map((x) => parseInt(x.replace(/,/g, ""), 10));
            const candNet = nums.length >= 12 ? nums[10] : (nums.length >= 6 ? nums[nums.length - 2] : NaN);
            const candChg = nums.length >= 12 ? nums[4] : (nums.length >= 8 ? nums[nums.length - 4] : 0);
            if (!isNaN(candNet) && Math.abs(candNet) <= 350000) {
              oiCands.push({ ymd: 0, prio: 1, net: candNet, chg: Math.abs(candChg) <= 200000 ? candChg : 0, src: "凱基證券" });
            }
          }
        }

        if (oiCands.length > 0) {
          oiCands.sort((a, b) => (b.ymd - a.ymd) || (b.prio - a.prio));
          chips.foreignOiNet = oiCands[0].net;
          chips.foreignOiChange = oiCands[0].chg;
          chips.foreignOiSource = oiCands[0].src;
        }
        try {
          const wgHtml = fMap.wgRetail.text || "";
          const wgM = wgHtml.match(/20\d{2}\/\d{1,2}\/\d{1,2}[\s\S]{0,400}?(-?\d{1,2}\.\d{1,2})\s*%/);
          if (wgM) {
            const wr = parseFloat(wgM[1]);
            if (!isNaN(wr) && wr >= -100 && wr <= 100) sentiment.retailRatio = +wr.toFixed(2);
          }
        } catch (_) {}
        if (typeof sentiment.retailRatio !== "number") {
          const mtxM = tfHtml.match(/小型臺指期貨[\s\S]{0,4500}/i);
          if (mtxM) {
            const instRows = mtxM[0].match(/(?:自營商|投信|外資)[\s\S]{0,800}?<\/tr>/gi) || [];
            let netSum = 0, oiGross = 0;
            instRows.slice(0, 3).forEach((rw) => {
              const ns = (rw.replace(/<[^>]+>/g, " ").match(/-?\d[\d,]*/g) || []).map((x) => parseInt(x.replace(/,/g, ""), 10));
              if (ns.length >= 12) { netSum += ns[10]; oiGross += Math.abs(ns[6]) + Math.abs(ns[8]); }
            });
            if (oiGross > 0) sentiment.retailRatio = +((-netSum / (oiGross * 0.65)) * 100).toFixed(2);
          }
        }
      } catch (_) {}

      // (D) 選擇權 P/C Ratio
      try {
        const pcHtml = fMap.taifexPc.text || "";
        const trM = pcHtml.match(/<tr[^>]*>\s*<td[^>]*>\s*20\d{2}\/\d{1,2}\/\d{1,2}[\s\S]*?<\/tr>/i);
        if (trM) {
          const pcNums = (trM[0].replace(/<[^>]+>/g, " ").match(/\d[\d,]*\.\d+/g) || []).map((x) => parseFloat(x.replace(/,/g, "")));
          if (pcNums.length) sentiment.pcRatio = pcNums[pcNums.length - 1];
        }
      } catch (_) {}

      // (E) PTT 股版多空聲量＋熱門話題
      try {
        const pttHtml = fMap.ptt.text || "";
        const prevM = pttHtml.match(/href="(\/bbs\/Stock\/index\d+\.html)"[^>]*>&lsaquo; 上頁/);
        let allPttHtml = pttHtml;
        if (prevM && usedSubreqs < 47) {
          const p2 = await _fetchSafe("https://www.ptt.cc" + prevM[1], { headers: { "User-Agent": "Mozilla/5.0", Cookie: "over18=1" } }, 5000);
          usedSubreqs++;
          if (p2.ok && p2.text) allPttHtml += "\n" + p2.text;
        }
        const bullKw = /利多|大漲|漲停|噴|創高|抄底|回補|買超|加碼|突破|看好|營收創|轉盈|多頭|反彈|軋空/g;
        const bearKw = /利空|大跌|跌停|崩|重挫|殺盤|套牢|出貨|賣超|熔斷|跳水|停損|空頭|腰斬|破底|看空|泡沫/g;
        let bullScore = 0, bearScore = 0, sampleCount = 0;
        const topicMap = {};
        allPttHtml.split('<div class="r-ent">').slice(1).forEach((blk) => {
          const tm = blk.match(/<div class="title">[\s\S]*?<a[^>]*>([^<]+)<\/a>/);
          if (!tm) return;
          const title = tm[1].trim();
          if (/^\[公告\]/.test(title)) return;
          const nrecM = blk.match(/<div class="nrec">[^<]*<span[^>]*>([^<]+)<\/span>/);
          let w = 1;
          if (nrecM) {
            const rv = nrecM[1].trim();
            if (rv === "爆") w = 3;
            else if (/^\d+$/.test(rv)) w = Math.min(2.5, 1 + parseInt(rv, 10) / 50);
          }
          const bCnt = (title.match(bullKw) || []).length;
          const sCnt = (title.match(bearKw) || []).length;
          if (bCnt > sCnt) bullScore += w * (bCnt - sCnt);
          else if (sCnt > bCnt) bearScore += w * (sCnt - bCnt);
          sampleCount++;
          (title.match(/(?:台積電|輝達|NVDA|鴻海|聯發科|美債|高股息|正2|0050|0056|00878|00919|00663L|2330|AI|聯準會|CPI|降息|升息)/gi) || []).forEach((k) => {
            const key = k.toUpperCase();
            topicMap[key] = (topicMap[key] || 0) + 1;
          });
        });
        // 疊加台灣財經社群熱議新聞流（Threads / Dcard / PTT / 網友熱議）擴大樣本數
        try {
          const socXml = (fMap.socialRss && fMap.socialRss.text) || "";
          const socItems = socXml.split("<item>").slice(1, 16);
          socItems.forEach((blk) => {
            const titleM = blk.match(/<title>([\s\S]*?)<\/title>/);
            if (!titleM) return;
            const title = titleM[1].replace(/<!\[CDATA\[|\]\]>/g, "").replace(/\s*-\s*[^-]+$/, "").trim();
            if (!title) return;
            const bCnt = (title.match(bullKw) || []).length;
            const sCnt = (title.match(bearKw) || []).length;
            if (bCnt > sCnt) bullScore += 1.2 * (bCnt - sCnt);
            else if (sCnt > bCnt) bearScore += 1.2 * (sCnt - bCnt);
            sampleCount++;
            (title.match(/(?:台積電|輝達|NVDA|鴻海|聯發科|美債|高股息|正2|0050|0056|00878|00919|00663L|2330|AI|聯準會|CPI|降息|升息|Threads|Dcard)/gi) || []).forEach((k) => {
              const key = k.toUpperCase();
              topicMap[key] = (topicMap[key] || 0) + 1;
            });
          });
        } catch (_) {}

        sentiment.bullPct = bullScore + bearScore > 0 ? Math.round((bullScore / (bullScore + bearScore)) * 100) : 50;
        sentiment.bearPct = 100 - sentiment.bullPct;
        sentiment.sampleCount = sampleCount;
        sentiment.hotTopics = Object.keys(topicMap).sort((a, b) => topicMap[b] - topicMap[a]).slice(0, 5);
      } catch (_) {}

      // (F) CNN 恐懼貪婪指數
      try {
        const fg = JSON.parse(fMap.cnn.text).fear_and_greed;
        if (fg && typeof fg.score === "number") {
          sentiment.cnnScore = Math.round(fg.score);
          const rMap = { "extreme fear": "極度恐懼", fear: "恐懼", neutral: "中性", greed: "貪婪", "extreme greed": "極度貪婪" };
          sentiment.cnnLabel = rMap[String(fg.rating || "").toLowerCase()] || fg.rating || "";
        }
      } catch (_) {}

      // (G) Google News 財經快訊
      try {
        const mergedNews = [];
        try {
          if (fMap.cnyesNews && fMap.cnyesNews.ok && fMap.cnyesNews.text) {
            mergedNews.push(..._parseCnyesNews(fMap.cnyesNews.text));
          }
        } catch (_) {}
        try {
          if (fMap.gnews && fMap.gnews.ok && fMap.gnews.text) {
            mergedNews.push(..._parseGoogleNewsRss(fMap.gnews.text));
          }
        } catch (_) {}
        mergedNews.sort((a, b) => (b._ts || 0) - (a._ts || 0));
        const seenNews = new Set();
        news = [];
        for (const n of mergedNews) {
          const key = String(n.title || "").replace(/[^一-龥a-zA-Z0-9]/g, "").slice(0, 14).toLowerCase();
          if (!key || seenNews.has(key)) continue;
          seenNews.add(key);
          const { _ts, ...cleanItem } = n;
          news.push(cleanItem);
          if (news.length >= 20) break;
        }
      } catch (_) {}

      // (H) 自選股真實技術指標（嚴格遵守免費版 subrequest 上限 <= 48）
      const techTargets = [];
      tw.slice(0, 12).forEach((s) => techTargets.push({ sym: s, ySym: s + ".TW" }));
      us.forEach((s) => {
        if (s !== "^TWII" && s !== "^KS11" && s !== "TXF" && s !== "TWD=X" && s !== "^TNX" && s !== "^VIX" && !/\.TWO?$/.test(s)) {
          techTargets.push({ sym: s, ySym: s });
        }
      });
      const techBudget = Math.max(0, 48 - usedSubreqs);
      const boundedTech = techTargets.slice(0, techBudget);
      if (boundedTech.length) {
        const tRes = await Promise.all(
          boundedTech.map((t) =>
            _fetchSafe(
              "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(t.ySym) + "?interval=1d&range=4mo",
              { headers: BASE_HEADERS },
              8000
            )
          )
        );
        for (let ti = 0; ti < tRes.length; ti++) {
          try {
            if (!tRes[ti].ok || !tRes[ti].text) continue;
            const r0 = ((JSON.parse(tRes[ti].text).chart || {}).result || [])[0];
            if (!r0 || !r0.timestamp) continue;
            const q0 = (r0.indicators && r0.indicators.quote && r0.indicators.quote[0]) || {};
            const bars = [];
            for (let bi = 0; bi < r0.timestamp.length; bi++) {
              const cl = q0.close && q0.close[bi];
              if (typeof cl === "number" && !isNaN(cl) && cl > 0) {
                const hi = q0.high && q0.high[bi], lo = q0.low && q0.low[bi], op = q0.open && q0.open[bi], vo = q0.volume && q0.volume[bi];
                const bd = new Date(r0.timestamp[bi] * 1000 + 8 * 3600000);
                const oNum = typeof op === "number" && op > 0 ? op : cl;
                const hNum = Math.max(typeof hi === "number" && hi > 0 ? hi : cl, oNum, cl);
                const lNum = Math.min(typeof lo === "number" && lo > 0 ? lo : cl, oNum, cl);
                bars.push({
                  t: _fmtYmdUtc(bd),
                  d: String(bd.getUTCMonth() + 1).padStart(2, "0") + "/" + String(bd.getUTCDate()).padStart(2, "0"),
                  o: +oNum.toFixed(2), h: +hNum.toFixed(2), l: +lNum.toFixed(2), c: +cl.toFixed(2),
                  v: typeof vo === "number" && vo >= 0 ? Math.round(vo) : 0
                });
              }
            }
            if (bars.length < 10) continue;
            const sma = (arr, len) => {
              if (arr.length < len) return 0;
              let s = 0;
              for (let j = arr.length - len; j < arr.length; j++) s += arr[j].c;
              return +(s / len).toFixed(2);
            };
            let gains = 0, losses = 0;
            const rLen = Math.min(14, bars.length - 1);
            for (let ri = bars.length - rLen; ri < bars.length; ri++) {
              const df = bars[ri].c - bars[ri - 1].c;
              if (df > 0) gains += df;
              else losses -= df;
            }
            const rsi14 = losses === 0 ? 100 : +(100 - 100 / (1 + gains / losses)).toFixed(1);
            let kVal = 50, dVal = 50;
            const labels = [], closes = [], kArr = [], dArr = [];
            for (let ki = 0; ki < bars.length; ki++) {
              const st = Math.max(0, ki - 8);
              let hi9 = -1e9, lo9 = 1e9;
              for (let kj = st; kj <= ki; kj++) {
                if (bars[kj].h > hi9) hi9 = bars[kj].h;
                if (bars[kj].l < lo9) lo9 = bars[kj].l;
              }
              const rsv = hi9 > lo9 ? ((bars[ki].c - lo9) / (hi9 - lo9)) * 100 : 50;
              kVal = (2 / 3) * kVal + (1 / 3) * rsv;
              dVal = (2 / 3) * dVal + (1 / 3) * kVal;
              if (ki >= bars.length - 20) {
                labels.push(bars[ki].d);
                closes.push(+bars[ki].c.toFixed(2));
                kArr.push(+kVal.toFixed(1));
                dArr.push(+dVal.toFixed(1));
              }
            }
            tech[boundedTech[ti].sym] = {
              ma5: sma(bars, 5), ma20: sma(bars, 20), ma60: sma(bars, 60),
              rsi14, k9: +kVal.toFixed(1), d9: +dVal.toFixed(1),
              history: { labels, closes, kArr, dArr, bars: bars.slice(-60) }
            };
          } catch (_) {}
        }
      }
    } catch (_) {}
  }

  const outMain = JSON.stringify({ quotes: q, chips, tech, news, sentiment });
  if (Object.keys(q).length > 0 || Object.keys(chips).length > 0) {
    _edgeCachePut(ckMain, outMain, mode === "full" ? 180 : 2, ctx);
  }
  return _jsonResponse(outMain);
}

// ==================== GET 路由 ====================

async function _handleGet(request, env, ctx) {
  const url = new URL(request.url);
  const params = url.searchParams;
  const mode = String(params.get("mode") || "").toLowerCase();
  const bypassCache = params.get("nocache") === "1";

  // 直接在瀏覽器開啟 Worker 網址時的狀態提示
  if (!mode && !params.get("tw") && !params.get("us")) {
    return _jsonResponse({
      ok: true,
      service: "每日股市&ETF Cloudflare Worker v3.9",
      status: "ready",
      taipeiDate: _fmtYmdUtc(new Date(Date.now() + 8 * 3600000)),
      kvBound: !!(env && env.STOCK_KV),
      fugleEnabled: !!(env && env.FUGLE_API_KEY),
      finnhubEnabled: !!(env && env.FINNHUB_API_KEY),
      quotes: {}
    });
  }

  // Mode: health -> 核心上游資料源連線檢測（含富果／Finnhub／Blave／鉅亨網即時快訊）
  if (mode === "health") {
    const t0 = Date.now();
    const hFugleKey = env && env.FUGLE_API_KEY ? String(env.FUGLE_API_KEY).trim() : "";
    const hFinnhubKey = env && env.FINNHUB_API_KEY ? String(env.FINNHUB_API_KEY).trim() : "";
    const probes = [
      { id: "twse", name: "證交所即時報價 (TWSE)", url: "https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=tse_t00.tw&json=1&delay=0", opts: { headers: BASE_HEADERS } },
      { id: "kr", name: "韓國 KOSPI (Naver)", url: "https://polling.finance.naver.com/api/realtime/domestic/index/KOSPI", opts: { headers: BASE_HEADERS } },
      { id: "txf", name: "期交所台指期 (TAIFEX)", url: "https://mis.taifex.com.tw/futures/api/getQuoteList", opts: { method: "POST", headers: TAIFEX_HEADERS, body: JSON.stringify({ MarketType: "0", SymbolType: "F", KindID: "1", CID: "TXF", ExpireMonth: "", RowSize: "全部", PageNo: "", SortColumn: "", AscDesc: "A" }) }, timeoutMs: 3500 },
      { id: "cnyes_txf", name: "鉅亨網台指期備援 (Cnyes)", url: "https://ws.api.cnyes.com/ws/api/v1/quote/quotes/TWF:TXF:FUTURES", opts: { headers: CNYES_HEADERS }, timeoutMs: 3500 },
      { id: "nsq", name: "Nasdaq 官方美股 API (TSM)", url: "https://api.nasdaq.com/api/quote/TSM/info?assetclass=stocks", opts: { headers: NSQ_HEADERS } },
      { id: "yahoo", name: "Yahoo Finance 美股 (TSM)", url: "https://query1.finance.yahoo.com/v8/finance/chart/TSM?interval=1m&range=1d&includePrePost=true", opts: { headers: BASE_HEADERS } },
      { id: "bfi", name: "證交所三大法人 (BFI82U)", url: "https://www.twse.com.tw/rwd/zh/fund/BFI82U?response=json", opts: { headers: BASE_HEADERS } },
      { id: "blave", name: "Blave 融資維持率", url: "https://blave.org/studio/twstock/zh/market/margin", opts: { headers: BASE_HEADERS } },
      { id: "cnyes_news", name: "鉅亨網即時快訊 (Cnyes)", url: "https://api.cnyes.com/media/api/v1/newslist/category/headline?page=1&limit=3", opts: { headers: CNYES_HEADERS }, timeoutMs: 3500 },
      { id: "cnn", name: "CNN 恐懼貪婪指數", url: "https://production.dataviz.cnn.io/index/fearandgreed/graphdata", opts: { headers: { "User-Agent": BASE_HEADERS["User-Agent"], Accept: "application/json, text/plain, */*", Referer: "https://edition.cnn.com/", Origin: "https://edition.cnn.com" } } },
      { id: "wantgoo", name: "玩股網小台散戶多空比", url: "https://www.wantgoo.com/futures/retail-indicator/wmt&", opts: { headers: BASE_HEADERS } }
    ];
    if (hFugleKey) {
      probes.splice(1, 0, { id: "fugle", name: "富果官方台股行情 (Fugle)", url: "https://api.fugle.tw/marketdata/v1.0/stock/intraday/quote/0050", opts: { headers: { "X-API-KEY": hFugleKey, Accept: "application/json" } }, timeoutMs: 3500 });
    }
    if (hFinnhubKey) {
      probes.push({ id: "finnhub", name: "Finnhub 美股加速 (NVDA)", url: "https://finnhub.io/api/v1/quote?symbol=NVDA&token=" + encodeURIComponent(hFinnhubKey), opts: { headers: { Accept: "application/json" } }, timeoutMs: 3500 });
    }
    const hRes = await Promise.all(
      probes.map(async (pr) => {
        const s0 = Date.now();
        const r = await _fetchSafe(pr.url, pr.opts, pr.timeoutMs || 5500);
        r.ms = Date.now() - s0;
        return r;
      })
    );
    const totalMs = Date.now() - t0;
    const results = probes.map((pr, idx) => {
      let ok = false, detail = "";
      const code = hRes[idx].status || 0;
      const body = hRes[idx].text || "";
      const msTag = " (" + (hRes[idx].ms || 0) + "ms)";
      try {
        if (code >= 200 && code < 300 && body.length > 20) {
          if (pr.id === "twse") { const j0 = JSON.parse(body); ok = !!(j0 && j0.msgArray && j0.msgArray.length); detail = ok ? "回傳 " + j0.msgArray.length + " 筆" : "無資料"; }
          else if (pr.id === "fugle") { const jf = JSON.parse(body); const fp = _num(jf.lastPrice ?? jf.closePrice ?? (jf.lastTrade && jf.lastTrade.price)); ok = fp > 0; detail = ok ? "0050 " + fp : "無資料"; }
          else if (pr.id === "kr") { const j1 = JSON.parse(body); ok = !!(j1 && j1.datas && j1.datas[0]); detail = ok ? "KOSPI " + j1.datas[0].closePrice : "無資料"; }
          else if (pr.id === "txf") { const j2 = JSON.parse(body); ok = !!(j2 && j2.RtData && j2.RtData.QuoteList); detail = ok ? "期貨報價正常" : "結構異常"; }
          else if (pr.id === "cnyes_txf") { const jC = JSON.parse(body); const dC = (jC && jC.data && jC.data[0]) || {}; ok = !!(_num(dC["6"]) > 0); detail = ok ? "台指期 " + Math.round(_num(dC["6"])) : "無資料"; }
          else if (pr.id === "nsq") { const j3 = JSON.parse(body); const d3 = j3 && j3.data; ok = !!(d3 && d3.primaryData); detail = ok ? ("TSM " + d3.primaryData.lastSalePrice + (d3.secondaryData && d3.secondaryData.lastSalePrice ? " / 盤後 " + d3.secondaryData.lastSalePrice : "")) : "無資料"; }
          else if (pr.id === "yahoo") { const j4 = JSON.parse(body); ok = !!(j4 && j4.chart && j4.chart.result && j4.chart.result[0]); detail = ok ? "收盤 $" + j4.chart.result[0].meta.regularMarketPrice : "限流或無資料"; }
          else if (pr.id === "bfi") { const j5 = JSON.parse(body); ok = !!(j5 && Array.isArray(j5.data)); detail = ok ? "法人列數 " + j5.data.length : "無資料"; }
          else if (pr.id === "blave") { const m6 = body.replace(/<[^>]+>/g, " ").match(/融資維持率[^\d]{0,40}(\d{2,3}\.\d{1,2})\s*%/); ok = !!m6; detail = ok ? "維持率 " + m6[1] + "%" : "未解析到百分比"; }
          else if (pr.id === "cnyes_news") { const jN = JSON.parse(body); const arr = (jN && jN.items && Array.isArray(jN.items.data)) ? jN.items.data : []; ok = arr.length > 0; detail = ok ? "快訊 " + arr.length + " 則" : "無資料"; }
          else if (pr.id === "cnn") { const j7 = JSON.parse(body); ok = !!(j7 && j7.fear_and_greed && typeof j7.fear_and_greed.score === "number"); detail = ok ? "CNN " + Math.round(j7.fear_and_greed.score) : "被擋或無資料"; }
          else if (pr.id === "wantgoo") { const m8 = body.match(/20\d{2}\/\d{1,2}\/\d{1,2}[\s\S]{0,400}?(-?\d{1,2}\.\d{1,2})\s*%/); ok = !!m8; detail = ok ? "多空比 " + m8[1] + "%" : "阻擋（自動退回期交所備援）"; }
          else if (pr.id === "finnhub") { const jFh = JSON.parse(body); ok = typeof jFh.c === "number" && jFh.c > 0; detail = ok ? "NVDA $" + jFh.c : "無資料"; }
        } else {
          detail = code ? "HTTP " + code : "連線逾時";
        }
      } catch (_) { detail = "解析失敗"; }
      return { name: pr.name, ok, status: code, detail: detail + msTag };
    });
    return _jsonResponse({ health: results, totalMs, checkedAt: new Date().toISOString(), marketFlags: _getMarketSessionFlags(false), kvBound: !!(env && env.STOCK_KV), fugleEnabled: !!hFugleKey, finnhubEnabled: !!hFinnhubKey });
  }

  // Mode: sync_get -> 跨裝置雲端讀取（需綁定 STOCK_KV）
  if (mode === "sync_get") {
    const authG = await _verifyOrInitSyncKey(env, params.get("syncKey"));
    if (!authG.ok) return _jsonResponse({ ok: false, error: authG.error });
    const rawSync = await env.STOCK_KV.get("v11_cloud_state");
    if (!rawSync) return _jsonResponse({ ok: true, data: null, updatedAt: "" });
    const updatedAt = (await env.STOCK_KV.get("v11_cloud_state_at")) || "";
    return _jsonResponse({ ok: true, data: JSON.parse(rawSync), updatedAt });
  }

  // Mode: chu_scan -> 朱家泓全市場多頭買進雷達 Top 10
  if (mode === "chu_scan") {
    const extraArr = [];
    const rawExtra = params.get("extra");
    if (rawExtra) {
      String(rawExtra).split(",").forEach((tok) => {
        const parts = tok.split(":");
        const sym = _sanitizeSym(parts[0]);
        const mkt = String(parts[1] || "").trim().toUpperCase();
        let nm = sym;
        if (parts[2]) { try { nm = decodeURIComponent(parts[2]); } catch (_) { nm = parts[2]; } }
        if (sym) extraArr.push({ symbol: sym, market: mkt || (/^[0-9]{4,6}[A-Z]?$/.test(sym) ? "TW" : "US"), name: nm });
      });
    }
    const scanOut = await _runChuScan(extraArr, bypassCache, ctx, 40);
    return _jsonResponse(scanOut);
  }

  // Mode: kline -> 專業 K 線完整 OHLCV
  if (mode === "kline" && params.get("sym")) {
    const kSym = String(params.get("sym") || "").trim().toUpperCase();
    const kMkt = String(params.get("market") || "").trim().toUpperCase();
    const kPer = String(params.get("period") || "1d").toLowerCase();
    if (!/^[A-Z0-9^.=_-]{1,12}$/.test(kSym)) return _jsonResponse({ ok: false, error: "invalid_sym" });
    const perCfg = { "1d": { iv: "1d", rg: "1y" }, "1wk": { iv: "1wk", rg: "3y" }, "1mo": { iv: "1mo", rg: "10y" } };
    const cfgP = perCfg[kPer] || perCfg["1d"];
    const ckKl = "v12:kline:" + kSym + ":" + kMkt + ":" + cfgP.iv;
    const hitKl = await _edgeCacheGet(ckKl, bypassCache);
    if (hitKl) return _jsonResponse(hitKl);

    const cands = kMkt === "TW" && !/\.TWO?$/.test(kSym) ? [kSym + ".TW", kSym + ".TWO"] : [kSym];
    let r0k = null;
    for (const cSym of cands) {
      const rK = await _fetchSafe(
        "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(cSym) + "?interval=" + cfgP.iv + "&range=" + cfgP.rg,
        { headers: BASE_HEADERS },
        8000
      );
      if (!rK.ok || !rK.text) continue;
      try {
        const jK = JSON.parse(rK.text);
        const cand0 = ((jK.chart || {}).result || [])[0];
        if (cand0 && cand0.timestamp && cand0.timestamp.length >= 5) { r0k = cand0; break; }
      } catch (_) {}
    }
    if (!r0k) return _jsonResponse({ ok: false, error: "no_kline_data" });

    const qK = (r0k.indicators && r0k.indicators.quote && r0k.indicators.quote[0]) || {};
    const barMap = {};
    for (let bi = 0; bi < r0k.timestamp.length; bi++) {
      const cV = qK.close && qK.close[bi];
      if (typeof cV !== "number" || isNaN(cV) || cV <= 0) continue;
      const oV = qK.open && typeof qK.open[bi] === "number" && qK.open[bi] > 0 ? qK.open[bi] : cV;
      let hV = qK.high && typeof qK.high[bi] === "number" && qK.high[bi] > 0 ? qK.high[bi] : Math.max(oV, cV);
      let lV = qK.low && typeof qK.low[bi] === "number" && qK.low[bi] > 0 ? qK.low[bi] : Math.min(oV, cV);
      if (hV < Math.max(oV, cV)) hV = Math.max(oV, cV);
      if (lV > Math.min(oV, cV)) lV = Math.min(oV, cV);
      const vV = qK.volume && typeof qK.volume[bi] === "number" && qK.volume[bi] >= 0 ? Math.round(qK.volume[bi]) : 0;
      const ymdB = _fmtYmdUtc(new Date(r0k.timestamp[bi] * 1000 + 8 * 3600000));
      barMap[ymdB] = { t: ymdB, o: +oV.toFixed(2), h: +hV.toFixed(2), l: +lV.toFixed(2), c: +cV.toFixed(2), v: vV };
    }
    const kBars = Object.keys(barMap).sort().map((k) => barMap[k]);
    const outKl = JSON.stringify({ ok: true, sym: kSym, period: cfgP.iv, bars: kBars });
    if (kBars.length >= 5) _edgeCachePut(ckKl, outKl, 300, ctx);
    return _jsonResponse(outKl);
  }

  // Mode: etf_list -> 上市與上櫃最新 ETF 清單
  if (mode === "etf_list") {
    const ckList = "v12:etf_list";
    const hitList = await _edgeCacheGet(ckList, bypassCache);
    if (hitList) return _jsonResponse(hitList);
    const [rTw, rOtc] = await Promise.all([
      _fetchSafe("https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL", { headers: BASE_HEADERS }, 10000),
      _fetchSafe("https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes", { headers: BASE_HEADERS }, 10000)
    ]);
    const etfList = [];
    try {
      (JSON.parse(rTw.text) || []).forEach((r) => {
        const c = String(r.Code || "").trim();
        if (/^00\d{2,4}[A-Z]?$/.test(c)) etfList.push({ code: c, name: String(r.Name || "").trim(), market: "上市", price: _num(r.ClosingPrice) || 0, vol: Math.round((_num(r.TradeVolume) || 0) / 1000) });
      });
    } catch (_) {}
    try {
      (JSON.parse(rOtc.text) || []).forEach((r) => {
        const c = String(r.SecuritiesCompanyCode || "").trim();
        if (/^00\d{2,4}[A-Z]?$/.test(c)) etfList.push({ code: c, name: String(r.CompanyName || "").trim(), market: "上櫃", price: _num(r.Close) || 0, vol: Math.round((_num(r.TradingShares) || 0) / 1000) });
      });
    } catch (_) {}
    const outList = JSON.stringify({ etfList, updated: new Date().toISOString() });
    if (etfList.length > 0) _edgeCachePut(ckList, outList, 300, ctx);
    return _jsonResponse(outList);
  }

  // Mode: etf_detail -> 單檔 ETF 近10日三大法人買賣超與配息（FinMind）
  if (mode === "etf_detail" && params.get("code")) {
    const code = String(params.get("code") || "").trim().toUpperCase();
    if (!/^[0-9A-Z]{2,8}$/.test(code)) return _jsonResponse({ etfDetail: null, error: "invalid_code" });
    const ckDet = "v12:etf_detail:" + code;
    const hitDet = await _edgeCacheGet(ckDet, bypassCache);
    if (hitDet) return _jsonResponse(hitDet);
    const sd30 = _fmtYmdUtc(new Date(Date.now() - 35 * 86400000));
    const sd2y = _fmtYmdUtc(new Date(Date.now() - 730 * 86400000));
    const [rInst, rDiv] = await Promise.all([
      _fetchSafe("https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockInstitutionalInvestorsBuySell&data_id=" + encodeURIComponent(code) + "&start_date=" + sd30, { headers: BASE_HEADERS }, 8000),
      _fetchSafe("https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockDividend&data_id=" + encodeURIComponent(code) + "&start_date=" + sd2y, { headers: BASE_HEADERS }, 8000)
    ]);
    const instMap = {}, divs = [];
    try {
      (JSON.parse(rInst.text).data || []).forEach((r) => {
        if (!instMap[r.date]) instMap[r.date] = { date: r.date.slice(5), foreign: 0, trust: 0, dealer: 0, total: 0 };
        const net = Math.round((_num(r.buy) - _num(r.sell)) / 1000);
        if (isNaN(net)) return;
        if (r.name === "Foreign_Investor" || r.name === "Foreign_Dealer_Self") instMap[r.date].foreign += net;
        else if (r.name === "Investment_Trust") instMap[r.date].trust += net;
        else if (r.name === "Dealer_self" || r.name === "Dealer_Hedging") instMap[r.date].dealer += net;
      });
    } catch (_) {}
    const instArr = Object.keys(instMap).sort().slice(-10).map((dt) => {
      const x = instMap[dt];
      x.total = x.foreign + x.trust + x.dealer;
      return x;
    });
    try {
      (JSON.parse(rDiv.text).data || []).reverse().slice(0, 12).forEach((r) => {
        const cash = _num(r.CashEarningsDistribution) + (_num(r.CashStatutorySurplus) || 0);
        if (!isNaN(cash) && cash > 0) divs.push({ exDate: r.CashExDividendTradingDate || r.date, payDate: r.CashDividendPaymentDate || "-", cash: +cash.toFixed(3) });
      });
    } catch (_) {}
    const outDet = JSON.stringify({ etfDetail: { code, chips: instArr, dividends: divs } });
    _edgeCachePut(ckDet, outDet, 300, ctx);
    return _jsonResponse(outDet);
  }

  return _handleQuotesAndFull(params, mode, ctx, env);
}

// ==================== POST 路由：跨裝置雲端儲存 ＆ 推播設定 ====================

async function _handlePost(request, env, ctx) {
  try {
    const rawBody = await request.text();
    if (rawBody.length > 180000) return _jsonResponse({ ok: false, error: "payload_too_large" });
    const body = JSON.parse(rawBody || "{}");
    const mode = String(body.mode || "").toLowerCase();
    const auth = await _verifyOrInitSyncKey(env, body.syncKey);
    if (!auth.ok) return _jsonResponse({ ok: false, error: auth.error });

    if (mode === "sync_get") {
      const rawSync = await env.STOCK_KV.get("v11_cloud_state");
      if (!rawSync) return _jsonResponse({ ok: true, data: null, updatedAt: "" });
      const updatedAt = (await env.STOCK_KV.get("v11_cloud_state_at")) || "";
      return _jsonResponse({ ok: true, data: JSON.parse(rawSync), updatedAt });
    }

    if (mode === "sync_set") {
      const dataObj = body.data;
      if (!dataObj || typeof dataObj !== "object") return _jsonResponse({ ok: false, error: "invalid_data" });
      const clean = {
        stocks: Array.isArray(dataObj.stocks) ? dataObj.stocks.slice(0, 60) : [],
        etfWatchlist: Array.isArray(dataObj.etfWatchlist) ? dataObj.etfWatchlist.slice(0, 120) : [],
        darkMode: Boolean(dataObj.darkMode)
      };
      const nowIso = new Date().toISOString();
      await env.STOCK_KV.put("v11_cloud_state", JSON.stringify(clean));
      await env.STOCK_KV.put("v11_cloud_state_at", nowIso);
      return _jsonResponse({ ok: true, updatedAt: nowIso, stocksCount: clean.stocks.length, etfCount: clean.etfWatchlist.length });
    }

    if (mode === "alert_config") {
      const dw = String(body.discordWebhook || "").trim();
      const tt = String(body.telegramToken || "").trim();
      const tc = String(body.telegramChatId || "").trim();
      if (dw && !/^https:\/\/(?:discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/.test(dw)) {
        return _jsonResponse({ ok: false, error: "invalid_discord_webhook" });
      }
      if ((tt || tc) && (!/^\d{6,15}:[A-Za-z0-9_-]{20,60}$/.test(tt) || !/^-?\d{5,20}$/.test(tc))) {
        return _jsonResponse({ ok: false, error: "invalid_telegram_config" });
      }
      await env.STOCK_KV.put("v11_alert_cfg", JSON.stringify({ discordWebhook: dw, telegramToken: tt, telegramChatId: tc }));
      return _jsonResponse({ ok: true, hasDiscord: !!dw, hasTelegram: !!(tt && tc) });
    }

    if (mode === "test_alert") {
      const cfgRaw = await env.STOCK_KV.get("v11_alert_cfg");
      const cfg = cfgRaw ? JSON.parse(cfgRaw) : {};
      const res = await _sendPushNotification(cfg, "🔔【每日股市&ETF 測試推播】Cloudflare Workers 連線成功！開盤期間將自動監控你的到價／停損警示。");
      if (!res.length) return _jsonResponse({ ok: false, error: "no_channel_configured" });
      return _jsonResponse({ ok: res.some((x) => x.ok), results: res });
    }

    if (mode === "test_chu_alert") {
      const cfgRawC = await env.STOCK_KV.get("v11_alert_cfg");
      const cfgC = cfgRawC ? JSON.parse(cfgRawC) : {};
      const extraC = Array.isArray(body.extra) ? body.extra : [];
      const scanC = await _runChuScan(extraC, true, ctx, 38);
      const msgC = _formatChuPushMessage(scanC);
      const resC = await _sendPushNotification(cfgC, msgC);
      if (!resC.length) return _jsonResponse({ ok: false, error: "no_channel_configured" });
      return _jsonResponse({ ok: resC.some((x) => x.ok), results: resC, buyCount: scanC.buySignals.length, scannedCount: scanC.scannedCount });
    }

    return _jsonResponse({ ok: false, error: "unknown_mode" });
  } catch (err) {
    return _jsonResponse({ ok: false, error: err instanceof SyntaxError ? "invalid_json" : "internal_error" });
  }
}

// ==================== Cron 排程：盤中到價推播 ＋ 盤後朱家泓每日掃描 ====================

async function _checkPriceAlerts(env, ctx) {
  if (!env || !env.STOCK_KV) return;
  const mf = _getMarketSessionFlags(false);
  if (!mf.isTwOpen && !mf.isUsRegularOpen && !mf.isUsExtOpen) return;

  const [cfgRaw, stateRaw] = await Promise.all([
    env.STOCK_KV.get("v11_alert_cfg"),
    env.STOCK_KV.get("v11_cloud_state")
  ]);
  if (!cfgRaw || !stateRaw) return;

  let cfg = null, cloud = null;
  try { cfg = JSON.parse(cfgRaw); cloud = JSON.parse(stateRaw); } catch (_) { return; }
  const stocks = Array.isArray(cloud.stocks) ? cloud.stocks : [];
  const twSyms = [], usSyms = [];
  stocks.forEach((s) => {
    const sym = String(s.symbol || "").trim().toUpperCase();
    const hasRule = Number(s.targetPrice) > 0 || Number(s.stopPrice) > 0;
    if (!sym || !hasRule) return;
    if (s.market === "TW" && mf.isTwOpen) twSyms.push(sym);
    else if (s.market === "US") {
      if (mf.isUsExtOpen) usSyms.push(sym);
    }
  });
  if (!twSyms.length && !usSyms.length) return;

  const qParams = new URLSearchParams({ tw: twSyms.join(","), us: usSyms.join(","), nocache: "1" });
  const qResp = await _handleQuotesAndFull(qParams, "", ctx);
  const resObj = await qResp.json();
  const quotes = resObj && resObj.quotes ? resObj.quotes : {};

  let coolMap = {};
  try { coolMap = JSON.parse((await env.STOCK_KV.get("v11_alert_cooldown")) || "{}"); } catch (_) {}
  const nowMs = Date.now(), alerts = [];

  stocks.forEach((s) => {
    const sym = String(s.symbol || "").trim().toUpperCase();
    const q = quotes[sym];
    if (!q || typeof q.price !== "number" || q.price <= 0) return;
    const activePrice = !mf.isUsRegularOpen && typeof q.extPrice === "number" && q.extPrice > 0 ? q.extPrice : q.price;
    const tag = !mf.isUsRegularOpen && typeof q.extPrice === "number" && q.extPrice > 0 ? "（" + (q.extLabel || "盤後") + "）" : "";
    const tp = Number(s.targetPrice) || 0, sp = Number(s.stopPrice) || 0;
    const cur = s.market === "US" ? "$" : "";

    if (tp > 0 && activePrice >= tp) {
      const kH = sym + ":HIGH";
      if (!coolMap[kH] || nowMs - coolMap[kH] > 3600000) {
        alerts.push("📈【達目標價】" + (s.name || sym) + " (" + sym + ") 現價 " + cur + activePrice.toFixed(2) + tag + " ≥ 目標 " + cur + tp);
        coolMap[kH] = nowMs;
      }
    }
    if (sp > 0 && activePrice <= sp) {
      const kL = sym + ":LOW";
      if (!coolMap[kL] || nowMs - coolMap[kL] > 3600000) {
        alerts.push("📉【觸及停損】" + (s.name || sym) + " (" + sym + ") 現價 " + cur + activePrice.toFixed(2) + tag + " ≤ 停損 " + cur + sp);
        coolMap[kL] = nowMs;
      }
    }
  });

  if (alerts.length) {
    await env.STOCK_KV.put("v11_alert_cooldown", JSON.stringify(coolMap));
    await _sendPushNotification(cfg, "🚨 每日股市到價提醒\n" + alerts.join("\n"));
  }
}

async function _checkChuBuySignals(env, ctx) {
  if (!env || !env.STOCK_KV) return;
  const nowTw = new Date(Date.now() + 8 * 3600000);
  const dow = nowTw.getUTCDay();
  const twMin = nowTw.getUTCHours() * 60 + nowTw.getUTCMinutes();
  const ymd = _fmtYmdUtc(nowTw);
  // 僅於台股交易日 14:30–15:59 自動執行一次盤後全市場掃描
  if (dow === 0 || dow === 6 || TW_HOLIDAYS[ymd] || twMin < 870 || twMin > 959) return;

  const lastSent = await env.STOCK_KV.get("v13_chu_sent_date");
  if (lastSent === ymd) return;

  const cfgRaw = await env.STOCK_KV.get("v11_alert_cfg");
  if (!cfgRaw) return;
  let cfg = null;
  try { cfg = JSON.parse(cfgRaw); } catch (_) { return; }
  if (!cfg || typeof cfg !== "object") return;

  let extra = [];
  const stateRaw = await env.STOCK_KV.get("v11_cloud_state");
  if (stateRaw) {
    try {
      const cloud = JSON.parse(stateRaw);
      if (Array.isArray(cloud.stocks)) extra = cloud.stocks;
    } catch (_) {}
  }

  const scanRes = await _runChuScan(extra, true, ctx, 38);
  if (!scanRes || !scanRes.ok) return;
  if (scanRes.buySignals.length > 0 || scanRes.watchSignals.length > 0) {
    const msg = _formatChuPushMessage(scanRes);
    const sent = await _sendPushNotification(cfg, msg);
    if (sent.some((x) => x.ok)) {
      await env.STOCK_KV.put("v13_chu_sent_date", ymd);
    }
  }
}

export default {
  async fetch(request, env, ctx) {
    try {
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: _buildSecurityHeaders(request) });
      }
      const resp = request.method === "POST"
        ? await _handlePost(request, env, ctx)
        : await _handleGet(request, env, ctx);
      return _withSecurityHeaders(resp, request);
    } catch (_) {
      return _withSecurityHeaders(_jsonResponse({ ok: false, error: "internal_error" }), request);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      (async () => {
        await _checkPriceAlerts(env, ctx);
        await _checkChuBuySignals(env, ctx);
      })()
    );
  }
};
