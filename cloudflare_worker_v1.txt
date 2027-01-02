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

// ==================== v5.01 網路聲量 ＆ 市場多空情緒分析引擎 ====================
const _SENT_TOPIC_RULES = [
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
const _SENT_ALIASED_CODES = new Set(["2330", "2317", "2454", "2382", "3231", "2308", "3017", "2303", "2603", "00679B", "00687B", "00631L", "00663L", "00675L", "00685L"]);
const _SENT_SKIP_NUMS = new Set(["1000", "1500", "2000", "2500", "3000", "3500", "4000", "5000", "6000", "7000", "8000", "9000"]);

function _analyzeTwSocialSentiment(pttItems, socialItems) {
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
    for (const [tag, re] of _SENT_TOPIC_RULES) {
      if (re.test(clean) && !seenInTitle.has(tag)) {
        seenInTitle.add(tag);
        topicMap[tag] = (topicMap[tag] || 0) + 1;
      }
    }
    let m;
    codeRe.lastIndex = 0;
    while ((m = codeRe.exec(clean)) !== null) {
      const code = String(m[1] || "").toUpperCase();
      if (!code || _SENT_ALIASED_CODES.has(code) || _SENT_SKIP_NUMS.has(code)) continue;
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
    sourceLabel: (pttItems && pttItems.length && socialItems && socialItems.length)
      ? "PTT股版＋財經社群"
      : ((pttItems && pttItems.length) ? "PTT股版" : "台灣財經社群")
  };
}

function _parseTwBreadth(miText, sdText) {
  const toIsoDate = (raw) => {
    const s = String(raw || "").trim();
    let m = s.match(/^(\d{4})[\/-]?(\d{1,2})[\/-]?(\d{1,2})/);
    if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
    m = s.match(/^(\d{3})[\/-]?(\d{2})[\/-]?(\d{2})$/);
    if (m) return `${parseInt(m[1], 10) + 1911}-${m[2]}-${m[3]}`;
    return "";
  };
  const mkOut = (up, down, flat, limitUp, limitDown, dateStr, source) => {
    const total = up + down + flat;
    if (total < 200) return null;
    const active = up + down;
    const adrPct = active > 0 ? +((up / active) * 100).toFixed(1) : 50;
    const upDownRatio = +(up / Math.max(1, down)).toFixed(2);
    return { up, down, flat, limitUp, limitDown, total, adrPct, upDownRatio, date: dateStr || "", source };
  };

  // 1) 優先：證交所 RWD MI_INDEX（同日收盤、含精確漲跌符號）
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
          const rawD = String(miRaw.date || "").trim();
          const dt = /^\d{8}$/.test(rawD) ? `${rawD.slice(0, 4)}-${rawD.slice(4, 6)}-${rawD.slice(6, 8)}` : "";
          const out = mkOut(up, down, flat, limitUp, limitDown, dt, "TWSE MI_INDEX");
          if (out) return out;
        }
      }
    }
  } catch (_) {}

  // 2) 備援：證交所 OpenAPI STOCK_DAY_ALL
  try {
    const sdRaw = JSON.parse(sdText || "null");
    if (Array.isArray(sdRaw) && sdRaw.length > 200) {
      let up = 0, down = 0, flat = 0, limitUp = 0, limitDown = 0;
      let dt = "";
      sdRaw.forEach((row) => {
        const code = String(row.Code || "").trim();
        if (!/^[1-9]\d{3}$/.test(code)) return;
        const close = _num(row.ClosingPrice);
        const chgStr = String(row.Change || "").trim();
        if (isNaN(close) || close <= 0 || /X/i.test(chgStr)) return;
        const diff = _num(chgStr);
        if (isNaN(diff)) return;
        if (!dt && row.Date) dt = toIsoDate(row.Date);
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

function _computeCompositeSentiment(st, chips, quotes) {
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
    // 散戶做多(+) = 情緒過熱高分(警戒)，散戶做空(-) = 情緒冰點低分(軋空佈局)
    addF("retail", "小台/微台散戶(反)", 50 + retailAvg * 1.8, 22, `${retailAvg > 0 ? "+" : ""}${retailAvg.toFixed(1)}%`);
  }
  if (typeof st.pcRatio === "number" && !isNaN(st.pcRatio)) {
    addF("pcRatio", "選擇權 P/C", 50 + (st.pcRatio - 100) * 1.0, 18, `${st.pcRatio.toFixed(1)}%`);
  }
  if (st.breadth && typeof st.breadth.adrPct === "number") {
    addF("breadth", "市場廣度(漲跌比)", st.breadth.adrPct, 16, `${st.breadth.adrPct.toFixed(0)}%`);
  }
  const maint = chips && typeof chips.maintRatio === "number" && chips.maintRatio > 0 ? chips.maintRatio : null;
  if (maint !== null) {
    addF("maintRatio", "融資維持率", 50 + (maint - 160) * 1.75, 14, `${maint.toFixed(1)}%`);
  }
  if (typeof st.cnnScore === "number" && !isNaN(st.cnnScore)) {
    addF("cnn", "CNN 恐懼貪婪", st.cnnScore, 12, `${Math.round(st.cnnScore)}`);
  }
  const vix = quotes && quotes["^VIX"] && typeof quotes["^VIX"].price === "number" && quotes["^VIX"].price > 0
    ? quotes["^VIX"].price
    : (chips && typeof chips.vixValue === "number" && chips.vixValue > 0 ? chips.vixValue : null);
  if (vix !== null) {
    addF("vix", "VIX 恐慌指數", 50 + (20 - vix) * 3.0, 10, `${vix.toFixed(2)}`);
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
  const oiChg = chips && typeof chips.foreignOiChange === "number" ? chips.foreignOiChange : null;
  const twiiPct = quotes && quotes["^TWII"] && typeof quotes["^TWII"].pct === "number" ? quotes["^TWII"].pct : null;

  const retailHot = (retailAvg !== null && retailAvg >= 10) || ((st.matchedCount || 0) >= 4 && st.bullPct >= 68);
  const instWeak = (typeof st.pcRatio === "number" && st.pcRatio < 95) || (st.breadth && st.breadth.adrPct < 42) || (oiChg !== null && oiChg <= -3000);
  if (retailHot && instWeak) {
    alerts.push({
      type: "overheat_divergence",
      severity: "warn",
      title: "高檔誘多／散戶接刀警戒",
      detail: "散戶或網路聲量明顯偏多，但選擇權／盤面廣度／外資期貨偏弱，慎防拉高震盪。"
    });
  }
  const retailShort = retailAvg !== null && retailAvg <= -10;
  const marketSupport = (typeof st.pcRatio === "number" && st.pcRatio >= 102) || (st.breadth && st.breadth.adrPct >= 52) || (oiChg !== null && oiChg >= 2000);
  if (retailShort && marketSupport) {
    alerts.push({
      type: "squeeze_opportunity",
      severity: "bull",
      title: "散戶偏空／軋空燃料充沛",
      detail: "散戶期貨明顯偏空且市場籌碼與廣度有撐，具備軋空推升動能。"
    });
  }
  if (twiiPct !== null && twiiPct >= 0.35 && st.breadth && st.breadth.adrPct < 38) {
    alerts.push({
      type: "weighted_pull",
      severity: "info",
      title: "權值撐盤・中小偏弱",
      detail: `大盤漲 ${twiiPct.toFixed(2)}% 但上市上漲家數僅佔 ${st.breadth.adrPct.toFixed(0)}%，屬權值拉抬格局，追中小宜謹慎。`
    });
  }

  return { score, level, label, tone, hint, factorCount: factors.length, factors, alerts };
}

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

const TWSE_HEADERS = {
  "User-Agent": BASE_HEADERS["User-Agent"],
  "Accept": "application/json, text/plain, */*",
  "Accept-Language": "zh-TW,zh;q=0.9",
  "Referer": "https://mis.twse.com.tw/stock/fibest.jsp"
};

// 期交所自動熔斷器：若期交所對 Cloudflare 機房逾時／無回應，5 分鐘內自動改走鉅亨網秒回，絕不拖慢其他報價
let _taifexSkipUntil = 0;
let _taifexStaleRetryUntil = 0;
let _fugleSkipUntil = 0;
let _fugleStockCooldownUntil = 0;
let _fugleCallTimes = [];
const FUGLE_STOCK_MAX_PER_MIN = 56;
let _twseSkipUntil = 0;
let _twseIopvSkipUntil = 0;
let _binanceSkipUntil = 0;

function _fugleUsedLastMin(nowMs = Date.now()) {
  const cutoff = nowMs - 60000;
  if (_fugleCallTimes.length && _fugleCallTimes[0] < cutoff) {
    _fugleCallTimes = _fugleCallTimes.filter((t) => t >= cutoff);
  }
  return _fugleCallTimes.length;
}

function _recordFugleCall(nowMs = Date.now()) {
  _fugleUsedLastMin(nowMs);
  _fugleCallTimes.push(nowMs);
}
let _twseFailCount = 0;
let _fugleFutUnsupported = false;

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
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "Pragma": "no-cache",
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
  // v4.22：精準對齊美東 24h 交易時段（美東週日 20:00 ～ 週五 20:05），自動適應夏/冬令並修正週一凌晨與週六上午誤判
  const isUsExtOpen = forceAll || (!usHoliday && ((etDay === 0 && etMin >= 1200) || (etDay >= 1 && etDay <= 4) || (etDay === 5 && etMin <= 1205)));
  const isMacroOpen = forceAll || ((twDay >= 2 && twDay <= 5) || (twDay === 1 && twMin >= 360) || (twDay === 6 && twMin <= 305));

  // v4.22：判斷台指期「最近期盤別」—— 05:05~08:40（夜盤收盤後、日盤開盤前）及週末一律對應「夜盤收盤」而非昨日日盤
  const isPostDayBreak = !twHoliday && twDay >= 1 && twDay <= 5 && twMin > 830 && twMin < 895;
  const txfUseNight = isTxfNight || (!isTxfDay && !isPostDayBreak);
  const txfSessionTag = isTxfNight ? "夜盤" : (isTxfDay ? "日盤" : (isPostDayBreak ? "日盤收盤" : "夜盤收盤"));

  return {
    isTwOpen, isKrOpen, isTxfDay, isTxfNight, isTxfOpen,
    txfUseNight, txfSessionTag,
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
  if (typeof url === "string" && url.includes("api.fugle.tw")) _recordFugleCall(Date.now());
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { ...opts, cf: { cacheTtl: 0, cacheEverything: false }, signal: controller.signal });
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
  const rawText = String(message || "").trim();
  if (!rawText) return sent;
  const _chunkText = (txt, maxLen) => {
    if (txt.length <= maxLen) return [txt];
    const chunks = [];
    let cur = "";
    for (const line of txt.split("\n")) {
      if ((cur.length + line.length + 1) > maxLen) {
        if (cur) chunks.push(cur);
        cur = line.length > maxLen ? line.slice(0, maxLen - 3) + "..." : line;
      } else {
        cur = cur ? (cur + "\n" + line) : line;
      }
    }
    if (cur) chunks.push(cur);
    return chunks.slice(0, 4);
  };

  if (cfg && cfg.discordWebhook && /^https:\/\/(?:discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/.test(cfg.discordWebhook)) {
    const dcChunks = _chunkText(rawText, 1950);
    let lastDc = { ok: false, status: 0 };
    for (const part of dcChunks) {
      lastDc = await _fetchSafe(cfg.discordWebhook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: part })
      }, 6000);
      if (!lastDc.ok) break;
    }
    sent.push({ channel: "Discord", ok: lastDc.ok, code: lastDc.status });
  }
  if (
    cfg && cfg.telegramToken && cfg.telegramChatId &&
    /^\d{6,15}:[A-Za-z0-9_-]{20,60}$/.test(cfg.telegramToken) &&
    /^-?\d{5,20}$/.test(cfg.telegramChatId)
  ) {
    // v5.11：Telegram 4096 字元自動分段 + 關閉網頁預覽 + 失敗重試 1 次，防止長訊息 HTTP 400 靜默漏發
    const tgChunks = _chunkText(rawText, 3900);
    let lastTg = { ok: false, status: 0 };
    for (const part of tgChunks) {
      for (let attempt = 0; attempt < 2; attempt++) {
        lastTg = await _fetchSafe("https://api.telegram.org/bot" + cfg.telegramToken + "/sendMessage", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: cfg.telegramChatId,
            text: part,
            disable_web_page_preview: true
          })
        }, 7000);
        if (lastTg.ok || (lastTg.status >= 400 && lastTg.status < 429)) break;
      }
      if (!lastTg.ok) break;
    }
    sent.push({ channel: "Telegram", ok: lastTg.ok, code: lastTg.status });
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

// v4.27：台灣加權指數成交金額單位正規化（轉為「億元」）與標準 U 型時間權重預估成交量
function _normTwValYi(raw) {
  const n = _num(raw);
  if (isNaN(n) || n <= 0) return 0;
  if (n >= 1e9) return +(n / 1e8).toFixed(1);     // 元 → 億元（富果 / 鉅亨網）
  if (n >= 10000) return +(n / 100).toFixed(1);   // 百萬元 → 億元（證交所 MIS tse_t00.tw 的 v 欄位）
  return +n.toFixed(1);                           // 已為億元
}

function _calcTwEstVolYi(volYi, liveFlags) {
  if (!volYi || volYi <= 0) return { volYi: 0, estVolYi: 0, volLabel: "" };
  const twNow = new Date(Date.now() + 8 * 3600000);
  const twMin = twNow.getUTCHours() * 60 + twNow.getUTCMinutes() + twNow.getUTCSeconds() / 60;
  const elapsed = twMin - 540; // 09:00 = 540
  if (liveFlags && liveFlags.isTwOpen && elapsed >= 0.5 && elapsed < 270) {
    // 台股標準 U 型分時累計成交量權重曲線（開盤 30 分鐘與尾盤 15 分鐘量能較集中）
    const pts = [
      [0, 0.02], [5, 0.055], [15, 0.135], [30, 0.230], [60, 0.380],
      [90, 0.495], [120, 0.595], [150, 0.680], [180, 0.755],
      [210, 0.830], [240, 0.905], [255, 0.945], [265, 0.975], [270, 1.000]
    ];
    let w = 1.0;
    for (let i = 1; i < pts.length; i++) {
      if (elapsed <= pts[i][0]) {
        const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
        const ratio = (elapsed - x0) / Math.max(0.01, x1 - x0);
        w = y0 + (y1 - y0) * ratio;
        break;
      }
    }
    const safeW = Math.max(0.025, Math.min(1, w));
    const est = Math.round(volYi / safeW);
    return { volYi: Math.round(volYi), estVolYi: est, volLabel: "預估量" };
  }
  return { volYi: Math.round(volYi), estVolYi: Math.round(volYi), volLabel: "成交量" };
}

// ==================== 核心報價與完整資料處理 ====================

function _resolveHaEntityUrl(env, entityId) {
  const raw = env && env.HA_TXF_URL ? String(env.HA_TXF_URL).trim() : "";
  const tok = env && env.HA_TOKEN ? String(env.HA_TOKEN).trim() : "";
  if (!raw || !tok) return null;
  const clean = raw.replace(/\/+$/, "");
  const base = clean.replace(/\/api\/states\/[^/?#]+$/i, "");
  return { url: `${base}/api/states/${entityId}`, token: tok };
}

function _resolveHaTxfUrl(env) {
  return _resolveHaEntityUrl(env, "sensor.taifex_txf");
}

async function _fetchHaEtfIopv(env, isTwOpen) {
  const haCfg = _resolveHaEntityUrl(env, "sensor.twse_etf_iopv");
  if (!haCfg) return null;
  try {
    const res = await _fetchSafe(
      haCfg.url,
      { headers: { Authorization: "Bearer " + haCfg.token, Accept: "application/json", "User-Agent": BASE_HEADERS["User-Agent"] } },
      2200
    );
    if (!res || !res.ok || !res.text) return null;
    const hd = JSON.parse(res.text);
    const attr = (hd && hd.attributes && typeof hd.attributes === "object") ? hd.attributes : {};
    const rawMap = attr.map;
    if (!rawMap || typeof rawMap !== "object") return null;
    if (isTwOpen) {
      let updMs = Number(attr.updatedAt || 0);
      if (!(updMs > 1e12) && hd && hd.last_updated) {
        const parsedLu = Date.parse(hd.last_updated);
        if (!isNaN(parsedLu)) updMs = parsedLu;
      }
      if (updMs > 0 && (Date.now() - updMs) > 900000) return null;
    }
    const out = {};
    for (const [code, pair] of Object.entries(rawMap)) {
      if (Array.isArray(pair) && Number(pair[0]) > 0) {
        out[code] = { estNav: +Number(pair[0]).toFixed(2), premPct: isNaN(Number(pair[1])) ? 0 : +Number(pair[1]).toFixed(2) };
      }
    }
    if (Object.keys(out).length) {
      _memSet("twse:etf_iopv", out, isTwOpen ? 30 : 300);
      return out;
    }
  } catch (_) {}
  return null;
}

async function _fetchHaChips(env) {
  const cached = _memGet("ha:chips_pull");
  if (cached) return cached;
  const haCfg = _resolveHaEntityUrl(env, "sensor.twse_chips");
  if (!haCfg) return null;
  try {
    const res = await _fetchSafe(
      haCfg.url,
      { headers: { Authorization: "Bearer " + haCfg.token, Accept: "application/json", "User-Agent": BASE_HEADERS["User-Agent"] } },
      2200
    );
    if (!res || !res.ok || !res.text) return null;
    const hd = JSON.parse(res.text);
    const attr = (hd && hd.attributes && typeof hd.attributes === "object") ? hd.attributes : {};
    const out = {};
    if (typeof attr.instForeign === "number" && !isNaN(attr.instForeign)) out.instForeign = +attr.instForeign.toFixed(2);
    if (typeof attr.instTrust === "number" && !isNaN(attr.instTrust)) out.instTrust = +attr.instTrust.toFixed(2);
    if (typeof attr.instDealer === "number" && !isNaN(attr.instDealer)) out.instDealer = +attr.instDealer.toFixed(2);
    if (attr.instDate) out.instDate = String(attr.instDate);
    if (typeof attr.foreignOiNet === "number" && !isNaN(attr.foreignOiNet)) out.foreignOiNet = Math.round(attr.foreignOiNet);
    if (typeof attr.foreignOiChange === "number" && !isNaN(attr.foreignOiChange)) out.foreignOiChange = Math.round(attr.foreignOiChange);
    if (attr.foreignOiDate) out.foreignOiDate = String(attr.foreignOiDate);
    if (Object.keys(out).length) {
      _memSet("ha:chips_pull", out, 300);
      return out;
    }
  } catch (_) {}
  return null;
}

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
  if (mode === "full") {
    const hitMain = await _edgeCacheGet(ckMain, bypassCache);
    if (hitMain) return _jsonResponse(hitMain);
  }

  const q = {}, chips = {}, tech = {}, sentiment = {};
  let news = [];
  let calendar = [];

  const lane = String(params.get("lane") || "").trim().toLowerCase(); // "market" | "watchlist" | "etf" | ""
  const fugleKey = env && env.FUGLE_API_KEY ? String(env.FUGLE_API_KEY).trim() : "";
  const isGuestReq = params.get("guest") === "1";
  const canUseFugle = !isGuestReq && Boolean(fugleKey) && Date.now() >= _fugleSkipUntil;
  const liveFlags = _getMarketSessionFlags(false);

  const reqs = [], tags = [], cnyesSyms = [];
  const fugleStockKeys = [], needFugleTxf = [];
  const usEquitySyms = [];

  // v4.7 方案 B 三專線極速分流（含 Nasdaq 美股盤後備援）（含富果期貨夜盤 session=afterhours）（零跨源打架、零單節點快取、交易所成交時間 mktTs 保護）：
  // 專線 1 (lane=market): 台灣加權(^TWII) + 台指期(TXF1!) 純走富果 (5s)，韓股走 Naver，總經走 Yahoo
  // 專線 2 (lane=watchlist): 台股自選純走鉅亨網批次 (5s 極速，0 耗富果額度)，美股自選純走 Yahoo
  // 專線 3 (lane=etf): ETF 圖鑑純走鉅亨網批次 (0 消耗富果額度)
  if (lane === "market") {
    if (mf.isTwOpen && us.includes("^TWII")) {
      const cachedFugleTwii = _memGet("fugle:ix0001");
      let pushedTwseT00 = false;
      if (canUseFugle) {
        if (cachedFugleTwii && !bypassCache && !forceAll) {
          q["^TWII"] = { ...cachedFugleTwii, fetchedAt: Date.now() };
        } else {
          reqs.push({
            url: "https://api.fugle.tw/marketdata/v1.0/stock/intraday/quote/IX0001?_=" + Date.now(),
            opts: { headers: { "X-API-KEY": fugleKey, Accept: "application/json" } },
            timeoutMs: 2400
          });
          tags.push({ t: "FUGLE_STK", key: "^TWII" });
          fugleStockKeys.push("^TWII");
        }
      } else {
        // v4.57/v4.61：親友端 0 耗富果極速升級：優先共用 4 秒熱快取 → 證交所官方 MIS 5 秒即時價 → HA 家用 IP 備援快取 → 鉅亨網備援
        const cachedTwseIdx = (!bypassCache && !forceAll) ? (_memGet("twse:t00_quote") || _memGet("ha:twii_pull")) : null;
        if (cachedFugleTwii && !bypassCache && !forceAll) {
          q["^TWII"] = { ...cachedFugleTwii, fetchedAt: Date.now() };
        } else if (cachedTwseIdx) {
          q["^TWII"] = { ...cachedTwseIdx, fetchedAt: Date.now() };
        } else {
          if (Date.now() >= _twseSkipUntil) {
            reqs.push({
              url: "https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=tse_t00.tw&json=1&delay=0&_=" + Date.now(),
              opts: { headers: TWSE_HEADERS },
              timeoutMs: 900
            });
            tags.push({ t: "TWSE_T00_VOL", wantQuote: true });
            pushedTwseT00 = true;
          }
          cnyesSyms.push("TWS:TSE01:INDEX");
        }
      }
      // v4.57：證交所 tse_t00.tw 累計成交金額縮短為 10 秒快取，逾時維持 900ms 避免拖慢大盤專線
      if (!pushedTwseT00 && Date.now() >= _twseSkipUntil && !_memGet("twse:t00_vol")) {
        reqs.push({
          url: "https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=tse_t00.tw&json=1&delay=0&_=" + Date.now(),
          opts: { headers: TWSE_HEADERS },
          timeoutMs: 900
        });
        tags.push({ t: "TWSE_T00_VOL" });
      }
    }
    if (mf.isTxfOpen && us.includes("TXF")) {
      const haCfg = _resolveHaTxfUrl(env);
      const cachedHaPull = (!bypassCache && haCfg) ? _memGet("ha:txf_pull") : null;
      if (cachedHaPull) {
        q["TXF"] = { ...cachedHaPull, fetchedAt: Date.now() };
      } else if (haCfg) {
        // v4.56：直接拉取 Home Assistant 感測器（Nabu Casa），徹底解決 workers.dev 多節點快取不一致問題
        reqs.push({
          url: haCfg.url,
          opts: { headers: { Authorization: "Bearer " + haCfg.token, Accept: "application/json", "User-Agent": BASE_HEADERS["User-Agent"] } },
          timeoutMs: 2800
        });
        tags.push({ t: "HA_SENSOR_TXF", sessionTag: liveFlags.txfSessionTag });
        needFugleTxf.push("TXF");
      } else {
        let haTxf = null;
        try {
          const rawHa = await _edgeCacheGet("v12:ha:txf", false);
          if (rawHa) {
            const parsedHa = typeof rawHa === "string" ? JSON.parse(rawHa) : rawHa;
            if (parsedHa && Number(parsedHa.price) > 1000 && (Date.now() - Number(parsedHa.fetchedAt || 0)) <= 30000) {
              haTxf = parsedHa;
            }
          }
        } catch (_) {}
        const cachedTxf = !bypassCache ? _memGet("taifex:txf") : null;
        if (haTxf) {
          q["TXF"] = { ...haTxf };
        } else if (cachedTxf) {
          q["TXF"] = { ...cachedTxf, fetchedAt: Date.now() };
        } else {
          // v4.54：期交所 MIS（900ms 快速搶答）與鉅亨網並行發出，完全消除序列卡等；若期交所被 Cloudflare 節點阻擋則熔斷 30 分鐘
          if (Date.now() >= _taifexSkipUntil) {
            reqs.push({
              url: "https://mis.taifex.com.tw/futures/api/getQuoteList",
              opts: {
                method: "POST",
                headers: TAIFEX_HEADERS,
                body: JSON.stringify({ MarketType: liveFlags.txfUseNight ? "1" : "0", SymbolType: "F", KindID: "1", CID: "TXF", ExpireMonth: "", RowSize: "全部", PageNo: "", SortColumn: "", AscDesc: "A" })
              },
              timeoutMs: 4200
            });
            tags.push({ t: "TXF", prio: 0, sessionTag: liveFlags.txfSessionTag });
          }
          cnyesSyms.push("TWF:TXF:FUTURES");
        }
      }
    }
    if (mf.isKrOpen && us.includes("^KS11")) {
      const cachedKr = (!bypassCache && !forceAll) ? _memGet("market:kr") : null;
      if (cachedKr) {
        q["^KS11"] = { ...cachedKr, fetchedAt: Date.now() };
      } else {
        reqs.push({
          url: "https://polling.finance.naver.com/api/realtime/domestic/index/KOSPI?_=" + Date.now(),
          opts: { headers: BASE_HEADERS },
          timeoutMs: 1400
        });
        tags.push({ t: "KR" });
      }
    }
    if (us.includes("BTC-USD")) {
      const cachedBtc = (!bypassCache && !forceAll) ? _memGet("market:btc") : null;
      if (cachedBtc) {
        q["BTC-USD"] = { ...cachedBtc, fetchedAt: Date.now() };
      } else {
        // v4.94：BTC 10 秒快取＋Binance 10 分鐘熔斷（若 Cloudflare 節點被擋則免等 1.5s 直接走 Yahoo）
        if (Date.now() >= _binanceSkipUntil) {
          reqs.push({
            url: "https://data-api.binance.vision/api/v3/ticker/24hr?symbol=BTCUSDT",
            opts: { headers: BASE_HEADERS },
            timeoutMs: 1200
          });
          tags.push({ t: "BTC_BINANCE", s: "BTC-USD" });
        }
      }
    }
    us.forEach((s) => {
      if (s === "TWD=X" || s === "^TNX" || s === "^VIX") {
        if (!mf.isMacroOpen) return;
        const cachedMacro = (!bypassCache && !forceAll) ? _memGet("macro:" + s) : null;
        if (cachedMacro) {
          q[s] = { ...cachedMacro, fetchedAt: Date.now() };
          return;
        }
        if (s === "^TNX") {
          // v4.56：總經 30 秒快取，^TNX 優先純走 CNBC，僅失敗時才於下方補查 Yahoo
          reqs.push({
            url: "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=US10Y&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&_t=" + Date.now(),
            opts: { headers: BASE_HEADERS },
            timeoutMs: 1800
          });
          tags.push({ t: "CNBC_US10Y", s: "^TNX" });
          return;
        }
        reqs.push({
          url: "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(s) + "?interval=1d&range=5d&_t=" + Date.now(),
          opts: { headers: BASE_HEADERS },
          timeoutMs: 1800
        });
        tags.push({ t: "US", s, isM: true, wantExt: false });
      }
    });
  } else if (lane === "watchlist") {
    // 專線 2（v4.28 零延遲去鉅亨網版）：台股自選完全移除延遲嚴重的鉅亨網，改走「富果官方即時逐筆（9 秒微快取防 429）」＋「證交所官方即時 MIS（5 秒並行）」
    if (tw.some((s) => /^00/.test(s)) && Date.now() >= _twseSkipUntil && Date.now() >= _twseIopvSkipUntil && !_memGet("twse:etf_iopv")) {
      reqs.push({
        url: "https://mis.twse.com.tw/stock/data/all_etf.txt?_=" + Date.now(),
        opts: { headers: TWSE_HEADERS },
        timeoutMs: 1200
      });
      tags.push({ t: "TWSE_ETF_IOPV" });
    }
    if (mf.isTwOpen && tw.length) {
      let fugleSet = new Set();
      if (canUseFugle) {
        // v4.51 雙向動態分流（第 1 層）：台股自選 ETF（00 開頭）常駐富果自適應即時池；個股（如 2330）優先走證交所 MIS（0 耗富果額度）
        // 已排進富果批次的 ETF 不再重複塞進證交所 MIS，縮短查詢清單並降低延遲
        const twEtfs = tw.filter((s) => /^00/.test(s));
        let fugleBatch = [];
        let fugleTtlSec = 8;
        if (twEtfs.length <= 2) {
          fugleBatch = twEtfs;
          fugleTtlSec = 4;
        } else if (twEtfs.length <= 4) {
          fugleBatch = twEtfs;
          fugleTtlSec = 8;
        } else {
          const pool = twEtfs.slice(0, 8);
          const half = Math.ceil(pool.length / 2);
          const phase = Math.floor(Date.now() / 10000) % 2;
          fugleBatch = phase === 0 ? pool.slice(0, half) : pool.slice(half);
          fugleTtlSec = 8;
        }
        fugleSet = new Set(fugleBatch);
        fugleBatch.forEach((s) => {
          const cachedF = _memGet("fugle:wl:" + s);
          if (cachedF && !bypassCache && !forceAll) {
            q[s] = { ...cachedF, fetchedAt: Date.now() };
          } else {
            reqs.push({
              url: "https://api.fugle.tw/marketdata/v1.0/stock/intraday/quote/" + encodeURIComponent(s) + "?_=" + Date.now(),
              opts: { headers: { "X-API-KEY": fugleKey, Accept: "application/json" } },
              timeoutMs: 2400
            });
            tags.push({ t: "FUGLE_STK", key: s, isWatchlist: true, ttlSec: fugleTtlSec });
          }
        });
      }

      if (Date.now() >= _twseSkipUntil) {
        const twCh = [];
        tw.forEach((s) => {
          if (!fugleSet.has(s)) twCh.push("tse_" + s + ".tw", "otc_" + s + ".tw");
        });
        if (twCh.length) {
          reqs.push({
            url: "https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=" + encodeURIComponent(twCh.join("|")) + "&json=1&delay=0&_=" + Date.now(),
            opts: { headers: TWSE_HEADERS },
            timeoutMs: 2600
          });
          tags.push({ t: "TWSE_BATCH" });
        }
      }
    }
    us.forEach((s) => {
      if (s === "^TWII" || s === "^KS11" || s === "TXF" || s === "TWD=X" || s === "^TNX" || s === "^VIX" || /\.TWO?$/.test(s)) return;
      if (/-USD$/.test(s)) {
        if (s === "BTC-USD") {
          reqs.push({ url: "https://data-api.binance.vision/api/v3/ticker/24hr?symbol=BTCUSDT", opts: { headers: BASE_HEADERS }, timeoutMs: 2000 });
          tags.push({ t: "BTC_BINANCE", s: "BTC-USD" });
          return;
        }
        reqs.push({ url: "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(s) + "?interval=1d&range=5d&_t=" + Date.now(), opts: { headers: BASE_HEADERS }, timeoutMs: 2400 });
        tags.push({ t: "US", s, isM: true, wantExt: false });
        return;
      }
      if (!mf.isUsExtOpen) return;
      usEquitySyms.push(s);
      reqs.push({
        url: "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(s) + "?interval=1m&range=1d&includePrePost=true&_t=" + Date.now(),
        opts: { headers: BASE_HEADERS },
        timeoutMs: 2800
      });
      tags.push({ t: "US", s, isM: false, wantExt: true });
    });
  } else if (lane === "etf") {
    // 專線 3：ETF 圖鑑一律純走鉅亨網單一批次＋證交所 all_etf.txt 即時/收盤淨值，0 消耗富果額度
    if ((mf.isTwOpen || forceAll) && tw.length) {
      if (tw.some((s) => /^00/.test(s)) && Date.now() >= _twseSkipUntil && !_memGet("twse:etf_iopv")) {
        reqs.push({
          url: "https://mis.twse.com.tw/stock/data/all_etf.txt?_=" + Date.now(),
          opts: { headers: TWSE_HEADERS },
          timeoutMs: 2200
        });
        tags.push({ t: "TWSE_ETF_IOPV" });
      }
      tw.forEach((s) => cnyesSyms.push("TWS:" + s + ":STOCK"));
    }
  } else {
    // v4.15：mode=full（全量同步）無論盤中或盤後一律抓取 ^TWII、台股自選與 ^KS11 最新官方收盤價
    if (mode === "full" || mf.isTwOpen) {
      if (us.includes("^TWII")) {
        cnyesSyms.push("TWS:TSE01:INDEX");
        reqs.push({
          url: "https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=tse_t00.tw&json=1&delay=0&_=" + Date.now(),
          opts: { headers: TWSE_HEADERS },
          timeoutMs: 1800
        });
        tags.push({ t: "TWSE_T00_VOL" });
      }
      if (tw.some((s) => /^00/.test(s)) && Date.now() >= _twseSkipUntil && !_memGet("twse:etf_iopv")) {
        reqs.push({
          url: "https://mis.twse.com.tw/stock/data/all_etf.txt?_=" + Date.now(),
          opts: { headers: TWSE_HEADERS },
          timeoutMs: 2200
        });
        tags.push({ t: "TWSE_ETF_IOPV" });
      }
      tw.forEach((s) => cnyesSyms.push("TWS:" + s + ":STOCK"));
    }
    if ((mode === "full" || mf.isTxfOpen) && us.includes("TXF")) {
      const haCfg = _resolveHaTxfUrl(env);
      const cachedHaPull = (!bypassCache && !forceAll && haCfg) ? _memGet("ha:txf_pull") : null;
      if (cachedHaPull) {
        q["TXF"] = { ...cachedHaPull, fetchedAt: Date.now() };
      } else if (haCfg) {
        reqs.push({
          url: haCfg.url,
          opts: { headers: { Authorization: "Bearer " + haCfg.token, Accept: "application/json", "User-Agent": BASE_HEADERS["User-Agent"] } },
          timeoutMs: 2800
        });
        tags.push({ t: "HA_SENSOR_TXF", sessionTag: liveFlags.txfSessionTag });
        needFugleTxf.push("TXF");
      } else {
        let haTxf = null;
        try {
          const rawHa = await _edgeCacheGet("v12:ha:txf", false);
          if (rawHa) {
            const parsedHa = typeof rawHa === "string" ? JSON.parse(rawHa) : rawHa;
            if (parsedHa && Number(parsedHa.price) > 1000 && (Date.now() - Number(parsedHa.fetchedAt || 0)) <= 30000) {
              haTxf = parsedHa;
            }
          }
        } catch (_) {}
        const cachedTxf = (!bypassCache && !forceAll) ? _memGet("taifex:txf") : null;
        if (haTxf) {
          q["TXF"] = { ...haTxf };
        } else if (cachedTxf) {
          q["TXF"] = { ...cachedTxf, fetchedAt: Date.now() };
        } else {
          if (Date.now() >= _taifexSkipUntil) {
            reqs.push({
              url: "https://mis.taifex.com.tw/futures/api/getQuoteList",
              opts: {
                method: "POST",
                headers: TAIFEX_HEADERS,
                body: JSON.stringify({ MarketType: liveFlags.txfUseNight ? "1" : "0", SymbolType: "F", KindID: "1", CID: "TXF", ExpireMonth: "", RowSize: "全部", PageNo: "", SortColumn: "", AscDesc: "A" })
              },
              timeoutMs: 4200
            });
            tags.push({ t: "TXF", prio: 0, sessionTag: liveFlags.txfSessionTag });
          }
          cnyesSyms.push("TWF:TXF:FUTURES");
        }
      }
    }
    if ((mode === "full" || mf.isKrOpen) && us.includes("^KS11")) {
      reqs.push({
        url: "https://polling.finance.naver.com/api/realtime/domestic/index/KOSPI?_=" + Date.now(),
        opts: { headers: BASE_HEADERS },
        timeoutMs: 1800
      });
      tags.push({ t: "KR" });
    }
    if (us.includes("BTC-USD")) {
      reqs.push({
        url: "https://data-api.binance.vision/api/v3/ticker/24hr?symbol=BTCUSDT",
        opts: { headers: BASE_HEADERS },
        timeoutMs: 2000
      });
      tags.push({ t: "BTC_BINANCE", s: "BTC-USD" });
      reqs.push({
        url: "https://query1.finance.yahoo.com/v8/finance/chart/BTC-USD?interval=1d&range=5d&_t=" + Date.now(),
        opts: { headers: BASE_HEADERS },
        timeoutMs: 2400
      });
      tags.push({ t: "US", s: "BTC-USD", isM: true, wantExt: false });
    }
    us.forEach((s) => {
      if (s === "^TWII" || s === "^KS11" || s === "TXF" || s === "BTC-USD" || /\.TWO?$/.test(s)) return;
      const isM = s === "TWD=X" || s === "^TNX" || s === "^VIX";
      const wantExt = !isM;
      if (isM) { if (!mf.isMacroOpen) return; }
      else {
        if (!mf.isUsExtOpen && wantExt) return;
        if (!mf.isUsRegularOpen && !wantExt) return;
        usEquitySyms.push(s);
      }
      const qs = isM || !wantExt ? "interval=1d&range=5d" : "interval=1m&range=1d&includePrePost=true";
      reqs.push({
        url: "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(s) + "?" + qs + "&_t=" + Date.now(),
        opts: { headers: BASE_HEADERS },
        timeoutMs: 2800
      });
      tags.push({ t: "US", s, isM, wantExt });
    });
  }

  if (cnyesSyms.length) {
    reqs.push({
      url: "https://ws.api.cnyes.com/ws/api/v1/quote/quotes/" + cnyesSyms.join(",") + "?_=" + Date.now(),
      opts: { headers: CNYES_HEADERS },
      timeoutMs: 2400
    });
    tags.push({ t: "CNYES_BATCH", syms: cnyesSyms.slice() });
  }

  // 休市手動強制更新（forceAll）時才額外補抓期交所參考價
  if ((lane === "market" || lane === "") && !liveFlags.isTxfOpen && forceAll && us.includes("TXF") && Date.now() >= _taifexSkipUntil) {
    const primaryMkt = liveFlags.txfUseNight ? "1" : "0";
    reqs.push({
      url: "https://mis.taifex.com.tw/futures/api/getQuoteList",
      opts: {
        method: "POST",
        headers: TAIFEX_HEADERS,
        body: JSON.stringify({ MarketType: primaryMkt, SymbolType: "F", KindID: "1", CID: "TXF", ExpireMonth: "", RowSize: "全部", PageNo: "", SortColumn: "", AscDesc: "A" })
      },
      timeoutMs: 2200
    });
    tags.push({ t: "TXF", prio: 1, sessionTag: liveFlags.txfSessionTag });
  }

  const hasPendingTwYahoo = mf.isTwOpen && lane === "watchlist" && tw.length > 0;
  if (!reqs.length && Object.keys(q).length === 0 && mode !== "full" && !hasPendingTwYahoo) {
    return _jsonResponse({ quotes: {}, lane, marketClosed: true, twHoliday: mf.twHoliday, usHoliday: mf.usHoliday });
  }

  const resList = reqs.length ? await Promise.all(reqs.map((r) => _fetchSafe(r.url, r.opts, r.timeoutMs || 3000))) : [];
  let usedSubreqs = reqs.length;
  const txfParsed = {}, cnyesQ = {};
  let twseT00VolYi = _memGet("twse:t00_vol") || 0;

  const _parseFugleTs = (fj) => {
    const rawT = _num((fj.lastTrade && fj.lastTrade.time) || fj.closeTime || fj.lastUpdated);
    if (isNaN(rawT) || rawT <= 0) return 0;
    if (rawT > 1e14) return Math.floor(rawT / 1e6);
    if (rawT > 1e11) return Math.floor(rawT / 1e3);
    return Math.floor(rawT);
  };

  for (let i = 0; i < resList.length; i++) {
    try {
      const resItem = resList[i];
      const txt = resItem.text || "";
      const tg = tags[i];
      if (tg.t === "FUGLE_STK") {
        if (resItem.status === 429) { _fugleSkipUntil = Date.now() + 60000; _fugleStockCooldownUntil = Date.now() + 60000; continue; }
        if (!resItem.ok || !txt) continue;
        const fj = JSON.parse(txt);
        const fp = _num(fj.lastPrice ?? fj.closePrice ?? (fj.lastTrade && fj.lastTrade.price));
        if (!isNaN(fp) && fp > 0) {
          const prevF = _num(fj.previousClose ?? fj.referencePrice);
          let fc = _num(fj.change), fpct = _num(fj.changePercent);
          if (isNaN(fc) && !isNaN(prevF) && prevF > 0) fc = fp - prevF;
          if (isNaN(fpct) && !isNaN(fc) && !isNaN(prevF) && prevF > 0) fpct = (fc / prevF) * 100;
          const fVol = fj.total && typeof fj.total.tradeVolume === "number" ? Math.round(fj.total.tradeVolume) : undefined;
          const fValYi = (tg.key === "^TWII" && fj.total) ? _normTwValYi(fj.total.tradeValue) : 0;
          q[tg.key] = {
            price: +fp.toFixed(2),
            change: isNaN(fc) ? 0 : +fc.toFixed(2),
            pct: isNaN(fpct) ? 0 : +fpct.toFixed(2),
            high: +(_num(fj.highPrice) || fp).toFixed(2),
            low: +(_num(fj.lowPrice) || fp).toFixed(2),
            vol: fVol,
            ...(fValYi > 0 ? { volYi: fValYi } : {}),
            twSrc: "fugle",
            mktTs: _parseFugleTs(fj),
            fetchedAt: Date.now()
          };
          if (tg.key === "^TWII") { _memSet("fugle:ix0001", q[tg.key], 4); }
          if (tg.isWatchlist) { _memSet("fugle:wl:" + tg.key, q[tg.key], tg.ttlSec || 8); _memSet("tw:lkg:" + tg.key, q[tg.key], 180); }
        }
      } else if (tg.t === "FUGLE_TXF") {
        if (resItem.status === 429) { _fugleSkipUntil = Date.now() + 60000; _fugleStockCooldownUntil = Date.now() + 60000; continue; }
        if (resItem.status === 401 || resItem.status === 403) {
          _fugleFutUnsupported = true;
          continue;
        }
        if (resItem.status === 404) continue;
        if (!resItem.ok || !txt) continue;
        const fj = JSON.parse(txt);
        const fp = _num(fj.lastPrice ?? fj.closePrice ?? (fj.lastTrade && fj.lastTrade.price));
        if (!isNaN(fp) && fp > 1000) {
          const prevF = _num(fj.previousClose ?? fj.referencePrice);
          let fc = _num(fj.change), fpct = _num(fj.changePercent);
          if (isNaN(fc) && !isNaN(prevF) && prevF > 0) fc = fp - prevF;
          if (isNaN(fpct) && !isNaN(fc) && !isNaN(prevF) && prevF > 0) fpct = (fc / prevF) * 100;
          txfParsed[0] = {
            price: Math.round(fp),
            change: isNaN(fc) ? 0 : Math.round(fc),
            pct: isNaN(fpct) ? 0 : +fpct.toFixed(2),
            high: Math.round(_num(fj.highPrice) || fp),
            low: Math.round(_num(fj.lowPrice) || fp),
            sessionTag: tg.sessionTag || "",
            txfSrc: "fugle",
            mktTs: _parseFugleTs(fj),
            fetchedAt: Date.now()
          };
        }
      } else if (tg.t === "TWSE_T00_VOL") {
        if (!resItem.ok || !txt) continue;
        const t00 = ((JSON.parse(txt).msgArray || [])[0]) || null;
        if (t00) {
          if (t00.v) {
            const vYi = _normTwValYi(t00.v);
            if (vYi > 0) { twseT00VolYi = vYi; _memSet("twse:t00_vol", vYi, 10); }
          }
          const tp = _num(t00.z);
          if (!isNaN(tp) && tp > 0) {
            const pv = _num(t00.y);
            const chg = !isNaN(pv) && pv > 0 ? +(tp - pv).toFixed(2) : 0;
            const pct = !isNaN(pv) && pv > 0 ? +((chg / pv) * 100).toFixed(2) : 0;
            const rawTlong = _num(t00.tlong);
            const mktTs = (!isNaN(rawTlong) && rawTlong > 1e12) ? Math.floor(rawTlong / 1000) : 0;
            const twseIdx = {
              price: +tp.toFixed(2),
              change: chg,
              pct,
              high: _num(t00.h) || +tp.toFixed(2),
              low: _num(t00.l) || +tp.toFixed(2),
              ...(twseT00VolYi > 0 ? { volYi: twseT00VolYi } : {}),
              twSrc: "twse",
              _hasTrade: true,
              mktTs,
              fetchedAt: Date.now()
            };
            _memSet("twse:t00_quote", twseIdx, 5);
            if (tg.wantQuote && !q["^TWII"]) q["^TWII"] = twseIdx;
          }
        }
      } else if (tg.t === "TWSE_ETF_IOPV") {
        if (!resItem.ok || !txt) {
          _twseIopvSkipUntil = Date.now() + 600000;
        } else {
          const jIopv = JSON.parse(txt);
          const iopvMap = {};
          (jIopv.a1 || []).forEach((grp) => {
            (grp.msgArray || []).forEach((it) => {
              const code = String(it.a || "").trim().toUpperCase();
              const fNav = _num(it.f);
              const hNav = _num(it.h);
              const nav = (!isNaN(fNav) && fNav > 0) ? fNav : (!isNaN(hNav) && hNav > 0 ? hNav : NaN);
              const gPrem = _num(it.g);
              if (code && !isNaN(nav) && nav > 0) {
                iopvMap[code] = { estNav: +nav.toFixed(2), premPct: isNaN(gPrem) ? 0 : +gPrem.toFixed(2) };
              }
            });
          });
          if (Object.keys(iopvMap).length) _memSet("twse:etf_iopv", iopvMap, mf.isTwOpen ? 12 : 300);
        }
      } else if (tg.t === "TWSE_BATCH") {
        if (!resItem.ok || !txt) {
          _twseFailCount++;
          if (_twseFailCount >= 2) { _twseSkipUntil = Date.now() + 60000; _twseFailCount = 0; }
          continue;
        }
        const twseParsed = JSON.parse(txt);
        _twseFailCount = 0;
        (twseParsed.msgArray || []).forEach((it) => {
          const sym = String(it.c || "").trim().toUpperCase();
          if (!sym) return;
          const pv = _num(it.y);
          const tradeP = _num(it.z);
          const hasTrade = !isNaN(tradeP) && tradeP > 0;
          let pr = hasTrade ? tradeP : NaN;
          if (!hasTrade && it.b) pr = _num(String(it.b).split("_")[0]);
          if ((isNaN(pr) || pr <= 0) && it.a) pr = _num(String(it.a).split("_")[0]);
          // v4.37：盤中若 z/b/a 皆空（空包或無委買賣），不退回昨收 pv，交由 Yahoo Finance 第 3 層備援補即時價
          if ((isNaN(pr) || pr <= 0) && !mf.isTwOpen && !isNaN(pv) && pv > 0) pr = pv;
          if (!isNaN(pr) && pr > 0) {
            const chg = !isNaN(pv) && pv > 0 ? +(pr - pv).toFixed(2) : 0;
            const pct = !isNaN(pv) && pv > 0 ? +((chg / pv) * 100).toFixed(2) : 0;
            const rawTlong = _num(it.tlong);
            const mktTs = (!isNaN(rawTlong) && rawTlong > 1e12) ? Math.floor(rawTlong / 1000) : 0;
            // v4.28：若已有富果即時報價，僅在證交所 MIS 有真實成交價 z 且時間戳更新時才覆寫，確保始終取最新一筆成交
            const existingQ = q[sym];
            const twseNewerThanFugle = !existingQ || existingQ.twSrc !== "fugle" || (hasTrade && mktTs > 0 && (!existingQ.mktTs || mktTs > existingQ.mktTs));
            if ((!existingQ || hasTrade) && twseNewerThanFugle) {
              q[sym] = {
                price: +pr.toFixed(2),
                change: chg,
                pct,
                high: _num(it.h) || +pr.toFixed(2),
                low: _num(it.l) || +pr.toFixed(2),
                twSrc: "twse",
                _hasTrade: hasTrade,
                mktTs,
                fetchedAt: Date.now()
              };
              if (hasTrade) _memSet("tw:lkg:" + sym, q[sym], 180);
            }
          }
        });
      } else if (tg.t === "HA_SENSOR_TXF") {
        if (!resItem.ok || !txt) continue;
        const hd = JSON.parse(txt);
        const attr = (hd && hd.attributes && typeof hd.attributes === "object") ? hd.attributes : {};
        const hp = _num(hd && hd.state);
        if (!isNaN(hp) && hp > 1000) {
          let updMs = Number(attr.updatedAt || 0);
          if (!(updMs > 1e12) && Number(attr.mktTs) > 1500000000) updMs = Number(attr.mktTs) * 1000;
          if (!(updMs > 1e12) && hd && hd.last_updated) {
            const parsedLu = Date.parse(hd.last_updated);
            if (!isNaN(parsedLu)) updMs = parsedLu;
          }
          if (updMs > 0 && (Date.now() - updMs) <= 35000) {
            const hc = _num(attr.change), hpct = _num(attr.pct);
            const hhi = _num(attr.high), hlo = _num(attr.low);
            txfParsed[0] = {
              price: Math.round(hp),
              change: isNaN(hc) ? 0 : Math.round(hc),
              pct: isNaN(hpct) ? 0 : +hpct.toFixed(2),
              high: (!isNaN(hhi) && hhi > 0) ? Math.round(hhi) : Math.round(hp),
              low: (!isNaN(hlo) && hlo > 0) ? Math.round(hlo) : Math.round(hp),
              sessionTag: String(attr.sessionTag || tg.sessionTag || ""),
              txfSrc: "taifex_ha",
              mktTs: Number(attr.mktTs) > 1500000000 ? Math.floor(Number(attr.mktTs)) : Math.floor(updMs / 1000),
              fetchedAt: Date.now()
            };
            _memSet("ha:txf_pull", txfParsed[0], 2);
          }
        }
      } else if (tg.t === "KR") {
        if (!txt) continue;
        const kd = (JSON.parse(txt).datas || [])[0];
        if (kd) {
          const kp = _num(kd.closePrice), kc = _num(kd.compareToPreviousClosePrice), kpct = _num(kd.fluctuationsRatio);
          if (!isNaN(kp) && kp > 0) {
            q["^KS11"] = {
              price: +kp.toFixed(2),
              change: isNaN(kc) ? 0 : +kc.toFixed(2),
              pct: isNaN(kpct) ? 0 : +kpct.toFixed(2),
              high: _num(kd.highPrice) || kp,
              low: _num(kd.lowPrice) || kp,
              fetchedAt: Date.now()
            };
            _memSet("market:kr", q["^KS11"], 10);
          }
        }
      } else if (tg.t === "CNYES_BATCH") {
        if (!txt) continue;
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
          const rawTs = _num(cData["200007"]);
          const mktTs = (!isNaN(rawTs) && rawTs > 1500000000) ? Math.floor(rawTs) : 0;
          if (rawId === "TWF:TXF:FUTURES" || rawId.includes(":TXF:")) {
            txfParsed[3] = {
              price: Math.round(cp),
              change: isNaN(cc) ? 0 : Math.round(cc),
              pct: isNaN(cpct) ? 0 : +cpct.toFixed(2),
              high: Math.round(hi),
              low: Math.round(lo),
              sessionTag: liveFlags.txfSessionTag,
              txfSrc: "cnyes",
              mktTs,
              fetchedAt: Date.now()
            };
          } else if (rawId === "TWS:TSE01:INDEX" || rawId.includes(":TSE01:")) {
            const cValYi = _normTwValYi(cData["800001"]); cnyesQ["^TWII"] = { price: +cp.toFixed(2), change: isNaN(cc) ? 0 : +cc.toFixed(2), pct: isNaN(cpct) ? 0 : +cpct.toFixed(2), high: +hi.toFixed(2), low: +lo.toFixed(2), ...(cValYi > 0 ? { volYi: cValYi } : {}), twSrc: "cnyes", mktTs, fetchedAt: Date.now() };
          } else {
            const mSym = rawId.match(/^TWS:([0-9A-Z]{2,8}):/);
            if (mSym) {
              cnyesQ[mSym[1]] = { price: +cp.toFixed(2), change: isNaN(cc) ? 0 : +cc.toFixed(2), pct: isNaN(cpct) ? 0 : +cpct.toFixed(2), high: +hi.toFixed(2), low: +lo.toFixed(2), twSrc: "cnyes", mktTs, fetchedAt: Date.now() };
            }
          }
        });
      } else if (tg.t === "TXF") {
        if (!resItem.ok || !txt) {
          _taifexSkipUntil = Date.now() + 1800000;
          continue;
        }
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
              txfSrc: "taifex",
              fetchedAt: Date.now()
            };
            _memSet("taifex:txf", txfParsed[tg.prio], 4);
          }
        } else {
          _taifexSkipUntil = Date.now() + 1800000;
        }
      } else if (tg.t === "CNBC_US10Y") {
        if (!txt) continue;
        const fqr = (JSON.parse(txt).FormattedQuoteResult || {}).FormattedQuote;
        const fq = Array.isArray(fqr) ? fqr[0] : fqr;
        if (fq && fq.last) {
          const lp = _num(String(fq.last).replace(/[%,$]/g, ""));
          if (!isNaN(lp) && lp > 0 && lp < 25) {
            let lc = _num(String(fq.change || "").replace(/[+%,$]/g, ""));
            const lpv = _num(String(fq.previous_day_closing || "").replace(/[%,$]/g, ""));
            if (isNaN(lc) && !isNaN(lpv) && lpv > 0) lc = lp - lpv;
            const lpct = !isNaN(lpv) && lpv > 0 && !isNaN(lc) ? +((lc / lpv) * 100).toFixed(2) : 0;
            q["^TNX"] = {
              price: +lp.toFixed(3),
              change: isNaN(lc) ? 0 : +lc.toFixed(3),
              pct: lpct,
              high: _num(String(fq.high || "").replace(/[%,$]/g, "")) || +lp.toFixed(3),
              low: _num(String(fq.low || "").replace(/[%,$]/g, "")) || +lp.toFixed(3),
              src: "cnbc",
              fetchedAt: Date.now()
            };
            _memSet("macro:^TNX", q["^TNX"], 30);
          }
        }
      } else if (tg.t === "BTC_BINANCE") {
        if (!resItem.ok || !txt) { _binanceSkipUntil = Date.now() + 600000; continue; }
        const bd = JSON.parse(txt);
        const lp = _num(bd && bd.lastPrice);
        if (isNaN(lp) || lp <= 0) { _binanceSkipUntil = Date.now() + 600000; continue; }
        const pc = _num(bd && bd.priceChange);
        const pp = _num(bd && bd.priceChangePercent);
        const hi = _num(bd && bd.highPrice);
        const lo = _num(bd && bd.lowPrice);
        if (!isNaN(lp) && lp > 0) {
          q[tg.s] = {
            price: +lp.toFixed(2),
            change: isNaN(pc) ? 0 : +pc.toFixed(2),
            pct: isNaN(pp) ? 0 : +pp.toFixed(2),
            high: (!isNaN(hi) && hi > 0) ? +hi.toFixed(2) : +lp.toFixed(2),
            low: (!isNaN(lo) && lo > 0) ? +lo.toFixed(2) : +lp.toFixed(2),
            src: "binance",
            fetchedAt: Date.now()
          };
          _memSet("market:btc", q[tg.s], 10);
        }
      } else if (tg.t === "US") {
        if (tg.s === "^TNX" && q["^TNX"] && q["^TNX"].src === "cnbc") continue;
        if (tg.s === "BTC-USD" && q["BTC-USD"] && q["BTC-USD"].src === "binance") continue;
        if (!txt) continue;
        const resObj = ((JSON.parse(txt).chart || {}).result || [])[0] || {};
        const meta = resObj.meta;
        if (meta && typeof meta.regularMarketPrice === "number") {
          const up = meta.regularMarketPrice;
          let pv2 = meta.previousClose || meta.chartPreviousClose || up;
          if (tg.isM) {
            const mCloses = ((((resObj.indicators || {}).quote || [])[0] || {}).close || []).filter((v) => typeof v === "number" && !isNaN(v) && v > 0);
            if (mCloses.length >= 2) {
              const lastC = mCloses[mCloses.length - 1], prevC = mCloses[mCloses.length - 2];
              // v4.22：BTC-USD 為 24H 連續報價，最後一根即為當日即時 K 棒，前收一律取倒數第二根 prevC
              if (tg.s === "BTC-USD" || Math.abs(up - lastC) < 0.0005 || up === prevC) pv2 = prevC;
              else pv2 = lastC;
            }
          }
          const uc = +(up - pv2).toFixed(3);
          const upct = pv2 ? +((uc / pv2) * 100).toFixed(2) : 0;
          const dec = (tg.s === "TWD=X" || tg.s === "^TNX") ? 3 : 2;
          const mktTs = typeof meta.regularMarketTime === "number" && meta.regularMarketTime > 0 ? Math.floor(meta.regularMarketTime) : 0;
          const item = {
            price: +up.toFixed(dec),
            change: +uc.toFixed(dec),
            pct: upct,
            high: meta.regularMarketDayHigh || up,
            low: meta.regularMarketDayLow || up,
            mktTs,
            fetchedAt: Date.now()
          };
          if (!tg.isM && tg.wantExt) {
            const curSess = liveFlags.usSession;
            let extPrice = 0, extTs = 0, extLabel = curSess === "pre" ? "盤前" : "盤後";
            const ts = resObj.timestamp || [];
            const closes = (((resObj.indicators || {}).quote || [])[0] || {}).close || [];
            const ctp = meta.currentTradingPeriod || {};
            const postP = ctp.post || {}, preP = ctp.pre || {};
            // v4.58：防呆鎖 — 盤前／盤後／夜盤時間戳不可早於正規盤收盤時間 (mktTs - 60)，徹底過濾 Yahoo 殘留的前一日舊盤後價
            const _isFreshExtTs = (tSec) => !(tSec > 0 && mktTs > 0 && tSec < mktTs - 60);
            if (curSess === "pre") {
              const preT = typeof meta.preMarketTime === "number" ? meta.preMarketTime : 0;
              if (typeof meta.preMarketPrice === "number" && meta.preMarketPrice > 0 && _isFreshExtTs(preT)) {
                extPrice = meta.preMarketPrice;
                extTs = preT;
                extLabel = "盤前";
              }
              if (extPrice <= 0) {
                for (let k = ts.length - 1; k >= 0; k--) {
                  const cv = closes[k];
                  if (typeof cv !== "number" || isNaN(cv) || cv <= 0) continue;
                  if (preP.start && preP.end && ts[k] >= preP.start && ts[k] <= preP.end && _isFreshExtTs(ts[k])) { extPrice = cv; extTs = ts[k] || 0; extLabel = "盤前"; break; }
                }
              }
            } else if (curSess !== "regular") {
              const ovnT = typeof meta.overnightMarketTime === "number" ? meta.overnightMarketTime : 0;
              if (curSess === "overnight" && typeof meta.overnightMarketPrice === "number" && meta.overnightMarketPrice > 0 && _isFreshExtTs(ovnT)) {
                extPrice = meta.overnightMarketPrice;
                extTs = ovnT;
                extLabel = "夜盤";
              }
              const postT = typeof meta.postMarketTime === "number" ? meta.postMarketTime : 0;
              if (extPrice <= 0 && typeof meta.postMarketPrice === "number" && meta.postMarketPrice > 0 && _isFreshExtTs(postT)) {
                extPrice = meta.postMarketPrice;
                extTs = postT;
                extLabel = "盤後";
              }
              if (extPrice <= 0) {
                for (let k = ts.length - 1; k >= 0; k--) {
                  const cv = closes[k];
                  if (typeof cv !== "number" || isNaN(cv) || cv <= 0) continue;
                  if (postP.start && postP.end && ts[k] >= postP.start && ts[k] <= postP.end && _isFreshExtTs(ts[k])) { extPrice = cv; extTs = ts[k] || 0; extLabel = "盤後"; break; }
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
            } else if (curSess === "regular") {
              item.extPrice = 0;
              item.extLabel = "";
              item.extTs = 0;
              item.extSrc = "";
            }
          }
          q[tg.s] = item;
          if (tg.isM && (tg.s === "TWD=X" || tg.s === "^TNX" || tg.s === "^VIX")) {
            _memSet("macro:" + tg.s, item, 30);
          }
        }
      }
    } catch (_) {}
  }

  // 合併鉅亨網結果（僅填入尚未有富果價的項目）
  Object.keys(cnyesQ).forEach((sym) => {
    const cq = cnyesQ[sym];
    if (!cq || !(cq.price > 0)) return;
    const cur = q[sym];
    if (!cur) {
      q[sym] = cq;
    } else if (cur.twSrc === "twse") {
      // v4.26 防閃崩回跳鎖：證交所 MIS 瞬間無成交價 z（僅委買委賣）時，僅在鉅亨網同樣新鮮（落後 <= 15 秒）才補位；若鉅亨網已延遲卡舊價，絕不覆蓋證交所即時委買委賣
      const cnyesMuchNewer = cq.mktTs > 0 && cur.mktTs > 0 && (cq.mktTs - cur.mktTs) > 15;
      const cnyesNotStale = !(cq.mktTs > 0 && cur.mktTs > 0 && (cur.mktTs - cq.mktTs) > 15);
      if ((!cur._hasTrade && cnyesNotStale) || cnyesMuchNewer) q[sym] = cq;
    }
  });
  Object.keys(q).forEach((sym) => { if (q[sym] && "_hasTrade" in q[sym]) delete q[sym]._hasTrade; });
  // v4.61：若盤中證交所直連失敗／逾時（無成交額或親友端退回鉅亨網），由 HA 台灣家用 IP 感測器 sensor.twse_twii 接力補上官方價與成交額（0 耗富果、平時 0 延遲）
  if (lane === "market" && mf.isTwOpen && us.includes("^TWII")) {
    const needHaQuote = !q["^TWII"] || q["^TWII"].twSrc === "cnyes";
    const needHaVol = !(twseT00VolYi > 0);
    if (needHaQuote || needHaVol) {
      let haTwii = (!bypassCache && !forceAll) ? _memGet("ha:twii_pull") : null;
      if (!haTwii) {
        const haTwiiCfg = _resolveHaEntityUrl(env, "sensor.twse_twii");
        if (haTwiiCfg) {
          try {
            const haRes = await _fetchSafe(
              haTwiiCfg.url,
              { headers: { Authorization: "Bearer " + haTwiiCfg.token, Accept: "application/json", "User-Agent": BASE_HEADERS["User-Agent"] } },
              2000
            );
            if (haRes && haRes.ok && haRes.text) {
              const hd = JSON.parse(haRes.text);
              const attr = (hd && hd.attributes && typeof hd.attributes === "object") ? hd.attributes : {};
              const hp = _num(hd && hd.state);
              if (!isNaN(hp) && hp > 1000) {
                let updMs = Number(attr.updatedAt || 0);
                if (!(updMs > 1e12) && Number(attr.mktTs) > 1500000000) updMs = Number(attr.mktTs) * 1000;
                if (!(updMs > 1e12) && hd && hd.last_updated) {
                  const parsedLu = Date.parse(hd.last_updated);
                  if (!isNaN(parsedLu)) updMs = parsedLu;
                }
                if (updMs > 0 && (Date.now() - updMs) <= 45000) {
                  const hc = _num(attr.change), hpct = _num(attr.pct);
                  const hhi = _num(attr.high), hlo = _num(attr.low);
                  const hVol = _num(attr.volYi);
                  haTwii = {
                    price: +hp.toFixed(2),
                    change: isNaN(hc) ? 0 : +hc.toFixed(2),
                    pct: isNaN(hpct) ? 0 : +hpct.toFixed(2),
                    high: (!isNaN(hhi) && hhi > 0) ? +hhi.toFixed(2) : +hp.toFixed(2),
                    low: (!isNaN(hlo) && hlo > 0) ? +hlo.toFixed(2) : +hp.toFixed(2),
                    ...(hVol > 0 ? { volYi: +hVol.toFixed(1) } : {}),
                    twSrc: "twse_ha",
                    mktTs: Number(attr.mktTs) > 1500000000 ? Math.floor(Number(attr.mktTs)) : Math.floor(updMs / 1000),
                    fetchedAt: Date.now()
                  };
                  _memSet("ha:twii_pull", haTwii, 5);
                }
              }
            }
          } catch (_) {}
        }
      }
      if (haTwii) {
        if (needHaQuote) q["^TWII"] = { ...haTwii, fetchedAt: Date.now() };
        if (needHaVol && haTwii.volYi > 0) {
          twseT00VolYi = haTwii.volYi;
          _memSet("twse:t00_vol", haTwii.volYi, 10);
        }
      }
    }
  }
  if (q["^TWII"]) {
    // v4.94 台灣加權單調時間戳防倒退鎖（twii:lkg）：攔截鉅亨網／Yahoo 舊包與跨源降級覆蓋
    const lkgTwii = _memGet("twii:lkg");
    if (lkgTwii && lkgTwii.price > 1000) {
      const curT = q["^TWII"];
      const hasBothTs = Number(curT.mktTs) > 0 && Number(lkgTwii.mktTs) > 0;
      const sameSrc = !curT.twSrc || !lkgTwii.twSrc || curT.twSrc === lkgTwii.twSrc;
      const isDowngrade = (curT.twSrc === "cnyes" || curT.twSrc === "yahoo") && (lkgTwii.twSrc === "fugle" || lkgTwii.twSrc === "twse" || lkgTwii.twSrc === "twse_ha");
      const lkgRecent = (Date.now() - Number(lkgTwii.fetchedAt || 0)) < 20000;
      if ((sameSrc && hasBothTs && Number(curT.mktTs) < Number(lkgTwii.mktTs)) || (isDowngrade && (lkgRecent || (hasBothTs && Number(curT.mktTs) < Number(lkgTwii.mktTs))))) {
        q["^TWII"] = { ...lkgTwii };
      } else {
        _memSet("twii:lkg", curT, 120);
      }
    } else {
      _memSet("twii:lkg", q["^TWII"], 120);
    }
    const bestVolYi = twseT00VolYi > 0 ? twseT00VolYi : (q["^TWII"].volYi || 0);
    if (bestVolYi > 0) {
      const estObj = _calcTwEstVolYi(bestVolYi, liveFlags);
      q["^TWII"].volYi = estObj.volYi;
      q["^TWII"].estVolYi = estObj.estVolYi;
      q["^TWII"].volLabel = estObj.volLabel;
    }
  }

  // v4.59：美股盤前／盤後 Nasdaq 官方 API 備援（嚴格驗證時間戳，杜絕 secondaryData 帶入前一日舊盤前／盤後價）
  const _parseNasdaqEtTs = (tsStr) => {
    const m = String(tsStr || "").match(/([A-Za-z]{3})\s+(\d{1,2}),\s*(\d{4})(?:\s+(\d{1,2}):(\d{2})\s*(AM|PM))?/i);
    if (!m || !m[4]) return 0;
    const isEdt = /EDT/i.test(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "short" }).format(new Date()));
    const tzOff = isEdt ? "-0400" : "-0500";
    const parsed = Date.parse(`${m[1]} ${m[2]}, ${m[3]} ${m[4]}:${m[5]} ${m[6]} GMT${tzOff}`);
    return !isNaN(parsed) && parsed > 1500000000000 ? Math.floor(parsed / 1000) : 0;
  };
  if (liveFlags.usSession !== "regular" && usEquitySyms.length) {
    const needNasdaq = usEquitySyms.filter((s) => q[s] && (!q[s].extPrice || q[s].extPrice <= 0)).slice(0, 6);
    if (needNasdaq.length) {
      const nasdaqHeaders = {
        "User-Agent": BASE_HEADERS["User-Agent"],
        Accept: "application/json, text/plain, */*",
        Origin: "https://www.nasdaq.com",
        Referer: "https://www.nasdaq.com/"
      };
      const nResList = await Promise.all(
        needNasdaq.map((s) =>
          _fetchSafe("https://api.nasdaq.com/api/quote/" + encodeURIComponent(s) + "/info?assetclass=stocks", { headers: nasdaqHeaders }, 2500)
        )
      );
      usedSubreqs += needNasdaq.length;
      nResList.forEach((nRes, idx) => {
        if (!nRes || !nRes.ok || !nRes.text) return;
        try {
          const sym = needNasdaq[idx];
          const nd = JSON.parse(nRes.text).data;
          if (!nd || typeof nd !== "object") return;
          const ms = String(nd.marketStatus || "");
          let extObj = null, extLbl = liveFlags.usSession === "pre" ? "盤前" : "盤後";
          if (/pre/i.test(ms) && nd.primaryData && nd.primaryData.lastSalePrice) {
            extObj = nd.primaryData;
            extLbl = "盤前";
          } else if (/after/i.test(ms) && nd.primaryData && nd.primaryData.lastSalePrice) {
            extObj = nd.primaryData;
            extLbl = "盤後";
          } else if (nd.secondaryData && nd.secondaryData.lastSalePrice) {
            const secTsStr = String(nd.secondaryData.lastTradeTimestamp || "");
            const secTs = _parseNasdaqEtTs(secTsStr);
            const regTs = Number(q[sym] && q[sym].mktTs) || 0;
            // v4.59：secondaryData 必須具備明確時間戳且晚於最新正規盤收盤時間，否則一律視為過期舊價丟棄
            if (secTs > 0 && (regTs <= 0 || secTs >= regTs - 60)) {
              extObj = nd.secondaryData;
              extLbl = /pre|AM/i.test(secTsStr) && !/PM/i.test(secTsStr) ? "盤前" : "盤後";
            }
          }
          if (!extObj) return;
          const parsedExtTs = _parseNasdaqEtTs(extObj.lastTradeTimestamp);
          const regTs = Number(q[sym] && q[sym].mktTs) || 0;
          if (parsedExtTs > 0 && regTs > 0 && parsedExtTs < regTs - 60) return;
          const np = _num(String(extObj.lastSalePrice || "").replace(/[$,]/g, ""));
          if (isNaN(np) || np <= 0) return;
          const baseP = q[sym] && q[sym].price > 0 ? q[sym].price : 0;
          const ec = baseP > 0 ? +(np - baseP).toFixed(2) : (_num(String(extObj.netChange || "").replace(/[+$,]/g, "")) || 0);
          const ep = baseP > 0 ? +((ec / baseP) * 100).toFixed(2) : (_num(String(extObj.percentageChange || "").replace(/[+%,]/g, "")) || 0);
          q[sym].extPrice = +np.toFixed(2);
          q[sym].extChange = ec;
          q[sym].extPct = ep;
          q[sym].extLabel = extLbl;
          q[sym].extTs = parsedExtTs > 0 ? parsedExtTs : Math.floor(Date.now() / 1000);
          q[sym].extSrc = "nasdaq";
        } catch (_) {}
      });
    }
    // v4.59：若 Yahoo 與 Nasdaq 皆無有效新鮮盤外價，明確回傳 extPrice: 0 通知前端清除瀏覽器快取的舊盤後價
    usEquitySyms.forEach((s) => {
      if (q[s] && (!q[s].extPrice || q[s].extPrice <= 0)) {
        q[s].extPrice = 0;
        q[s].extLabel = "";
        q[s].extTs = 0;
        q[s].extSrc = "";
      }
    });
  }

  // 富果單次補查備援：若富果某檔（含 ^TWII 或 TXF1!）逾時、429 或無期權權限，僅對缺漏標的補查一次鉅亨網
  const fbCnyesSyms = [];
  fugleStockKeys.forEach((k) => {
    if (!q[k]) fbCnyesSyms.push(k === "^TWII" ? "TWS:TSE01:INDEX" : "TWS:" + k + ":STOCK");
  });
  if (needFugleTxf.length && !txfParsed[0] && !txfParsed[3]) {
    fbCnyesSyms.push("TWF:TXF:FUTURES");
  }
  if (fbCnyesSyms.length) {
    try {
      const fbC = await _fetchSafe("https://ws.api.cnyes.com/ws/api/v1/quote/quotes/" + fbCnyesSyms.join(",") + "?_=" + Date.now(), { headers: CNYES_HEADERS }, 2200);
      usedSubreqs++;
      if (fbC.ok && fbC.text) {
        (JSON.parse(fbC.text).data || []).forEach((cData, idx) => {
          if (!cData || typeof cData !== "object") return;
          const rawId = String(cData["0"] || fbCnyesSyms[idx] || cData["200010"] || "").trim().toUpperCase();
          const cp = _num(cData["6"]);
          if (isNaN(cp) || cp <= 0) return;
          const prevC = _num(cData["21"]);
          let cc = _num(cData["11"]), cpct = _num(cData["56"]);
          if (isNaN(cc) && !isNaN(prevC) && prevC > 0) cc = cp - prevC;
          if (isNaN(cpct) && !isNaN(cc) && !isNaN(prevC) && prevC > 0) cpct = (cc / prevC) * 100;
          const hi = _num(cData["12"]) || cp, lo = _num(cData["13"]) || cp;
          const rawTs = _num(cData["200007"]);
          const mktTs = (!isNaN(rawTs) && rawTs > 1500000000) ? Math.floor(rawTs) : 0;
          if (rawId === "TWF:TXF:FUTURES" || rawId.includes(":TXF:")) {
            if (!txfParsed[0]) txfParsed[3] = { price: Math.round(cp), change: isNaN(cc) ? 0 : Math.round(cc), pct: isNaN(cpct) ? 0 : +cpct.toFixed(2), high: Math.round(hi), low: Math.round(lo), sessionTag: liveFlags.txfSessionTag, txfSrc: "cnyes", mktTs, fetchedAt: Date.now() };
          } else if (rawId === "TWS:TSE01:INDEX" || rawId.includes(":TSE01:")) {
            if (!q["^TWII"]) q["^TWII"] = { price: +cp.toFixed(2), change: isNaN(cc) ? 0 : +cc.toFixed(2), pct: isNaN(cpct) ? 0 : +cpct.toFixed(2), high: +hi.toFixed(2), low: +lo.toFixed(2), twSrc: "cnyes", mktTs, fetchedAt: Date.now() };
          } else {
            const mSym = rawId.match(/^TWS:([0-9A-Z]{2,8}):/);
            if (mSym && !q[mSym[1]]) q[mSym[1]] = { price: +cp.toFixed(2), change: isNaN(cc) ? 0 : +cc.toFixed(2), pct: isNaN(cpct) ? 0 : +cpct.toFixed(2), high: +hi.toFixed(2), low: +lo.toFixed(2), twSrc: "cnyes", mktTs, fetchedAt: Date.now() };
          }
        });
      }
    } catch (_) {}
  }

  // v4.53 台指期最終選定：期交所官方 MIS (0/1) > 鉅亨網 (3)
  let chosenTxf = q["TXF"] || txfParsed[0] || txfParsed[1] || txfParsed[3] || null;
  // v4.94：若鉅亨網夜盤／日盤報價停滯逾 90 秒（如 TWF:TXF:FUTURES 卡住不動），主動以期交所官方 MIS 覆蓋，避免價格停滯偏離
  const isCnyesTxfStale = Boolean(
    chosenTxf &&
    chosenTxf.txfSrc === "cnyes" &&
    mf.isTxfOpen &&
    Number(chosenTxf.mktTs) > 1500000000 &&
    (Date.now() - Number(chosenTxf.mktTs) * 1000) > 90000
  );
  if (((!chosenTxf && Date.now() >= _taifexSkipUntil) || (isCnyesTxfStale && Date.now() >= _taifexStaleRetryUntil)) && (lane === "market" || lane === "") && mf.isTxfOpen && us.includes("TXF")) {
    try {
      const fbRes = await _fetchSafe("https://mis.taifex.com.tw/futures/api/getQuoteList", {
        method: "POST",
        headers: TAIFEX_HEADERS,
        body: JSON.stringify({ MarketType: liveFlags.txfUseNight ? "1" : "0", SymbolType: "F", KindID: "1", CID: "TXF", ExpireMonth: "", RowSize: "全部", PageNo: "", SortColumn: "", AscDesc: "A" })
      }, 4200);
      usedSubreqs++;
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
            chosenTxf = { price: Math.round(tp), change: isNaN(tc) ? 0 : Math.round(tc), pct: isNaN(tpct) ? 0 : +tpct.toFixed(2), high: Math.round(_num(near.CHighPrice) || tp), low: Math.round(_num(near.CLowPrice) || tp), sessionTag: liveFlags.txfSessionTag, txfSrc: "taifex", mktTs: Math.floor(Date.now() / 1000), fetchedAt: Date.now() };
            _memSet("taifex:txf", chosenTxf, 4);
          }
        }
      } else {
        if (isCnyesTxfStale) _taifexStaleRetryUntil = Date.now() + 60000;
        else _taifexSkipUntil = Date.now() + 1800000;
      }
    } catch (_) {}
  }
  if (chosenTxf) {
    // v4.94 台指期單調時間戳防倒退鎖：攔截鉅亨網多節點舊包（差 60s+）與 20 秒內跨源降級覆蓋
    const lkgTxf = _memGet("txf:lkg");
    if (lkgTxf && lkgTxf.price > 1000 && (!chosenTxf.sessionTag || !lkgTxf.sessionTag || chosenTxf.sessionTag === lkgTxf.sessionTag)) {
      const hasBothTs = Number(chosenTxf.mktTs) > 0 && Number(lkgTxf.mktTs) > 0;
      const sameTxfSrc = !chosenTxf.txfSrc || !lkgTxf.txfSrc || chosenTxf.txfSrc === lkgTxf.txfSrc;
      const isOlderTs = sameTxfSrc && hasBothTs && Number(chosenTxf.mktTs) < Number(lkgTxf.mktTs);
      if (isOlderTs) {
        chosenTxf = { ...lkgTxf };
      } else {
        _memSet("txf:lkg", chosenTxf, 120);
      }
    } else {
      _memSet("txf:lkg", chosenTxf, 120);
    }
    q["TXF"] = chosenTxf;
  }

  // 台股冷門代號最後備援（僅在富果與鉅亨網皆無值時才補查證交所 MIS）
  if (mf.isTwOpen && (lane === "etf" || lane === "")) {
    const missingTwCh = [];
    if (lane === "" && us.includes("^TWII") && !q["^TWII"]) missingTwCh.push("tse_t00.tw");
    tw.forEach((s) => {
      if (!q[s]) missingTwCh.push("tse_" + s + ".tw", "otc_" + s + ".tw");
    });
    if (missingTwCh.length) {
      try {
        const fbTw = await _fetchSafe("https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=" + encodeURIComponent(missingTwCh.join("|")) + "&json=1&delay=0&_=" + Date.now(), { headers: TWSE_HEADERS }, 2000);
        usedSubreqs++;
        if (fbTw.ok && fbTw.text) {
          (JSON.parse(fbTw.text).msgArray || []).forEach((it) => {
            const c0 = (it.c || "").toUpperCase();
            const key = c0 === "T00" ? "^TWII" : c0;
            if (!key || q[key]) return;
            const pv = _num(it.y);
            const tradeP = _num(it.z);
            let pr = !isNaN(tradeP) && tradeP > 0 ? tradeP : NaN;
            if ((isNaN(pr) || pr <= 0) && it.b) pr = _num(String(it.b).split("_")[0]);
            if ((isNaN(pr) || pr <= 0) && it.a) pr = _num(String(it.a).split("_")[0]);
            if ((isNaN(pr) || pr <= 0) && !isNaN(pv) && pv > 0) pr = pv;
            if (!isNaN(pr) && pr > 0) {
              const chg = !isNaN(pv) ? +(pr - pv).toFixed(2) : 0;
              q[key] = {
                price: +pr.toFixed(2),
                change: chg,
                pct: !isNaN(pv) && pv > 0 ? +((chg / pv) * 100).toFixed(2) : 0,
                high: _num(it.h) || pr,
                low: _num(it.l) || pr,
                twSrc: "twse",
                fetchedAt: Date.now()
              };
            }
          });
        }
      } catch (_) {}
    }
  }

  // v4.51：僅當主源 Binance (BTC-USD) 或 CNBC (^TNX) 失敗漏值時才補查 Yahoo，平常 0 耗請求
  const needYahooMacroFb = [];
  if (us.includes("BTC-USD") && !q["BTC-USD"]) needYahooMacroFb.push("BTC-USD");
  if (lane === "market" && mf.isMacroOpen && us.includes("^TNX") && !q["^TNX"]) needYahooMacroFb.push("^TNX");
  if (needYahooMacroFb.length) {
    const fbYRes = await Promise.all(
      needYahooMacroFb.map((s) => _fetchSafe("https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(s) + "?interval=1d&range=5d&_t=" + Date.now(), { headers: BASE_HEADERS }, 2200))
    );
    usedSubreqs += needYahooMacroFb.length;
    fbYRes.forEach((resItem, idx) => {
      const sym = needYahooMacroFb[idx];
      if (!resItem || !resItem.ok || !resItem.text) return;
      try {
        const resObj = ((JSON.parse(resItem.text).chart || {}).result || [])[0] || {};
        const meta = resObj.meta;
        if (meta && typeof meta.regularMarketPrice === "number") {
          const up = meta.regularMarketPrice;
          let pv2 = meta.previousClose || meta.chartPreviousClose || up;
          const mCloses = ((((resObj.indicators || {}).quote || [])[0] || {}).close || []).filter((v) => typeof v === "number" && !isNaN(v) && v > 0);
          if (mCloses.length >= 2) {
            const lastC = mCloses[mCloses.length - 1], prevC = mCloses[mCloses.length - 2];
            pv2 = (sym === "BTC-USD" || Math.abs(up - lastC) < 0.0005 || up === prevC) ? prevC : lastC;
          }
          const dec = sym === "^TNX" ? 3 : 2;
          const uc = +(up - pv2).toFixed(dec);
          const upct = pv2 ? +((uc / pv2) * 100).toFixed(2) : 0;
          q[sym] = {
            price: +up.toFixed(dec), change: uc, pct: upct,
            high: meta.regularMarketDayHigh || up, low: meta.regularMarketDayLow || up,
            mktTs: typeof meta.regularMarketTime === "number" && meta.regularMarketTime > 0 ? Math.floor(meta.regularMarketTime) : 0,
            fetchedAt: Date.now()
          };
          if (sym === "^TNX") _memSet("macro:^TNX", q[sym], 30);
          if (sym === "BTC-USD") _memSet("market:btc", q[sym], 10);
        }
      } catch (_) {}
    });
  }

  // v4.51 個股動態雙向切換（第 2 層）：個股平常純走證交所 MIS；若開盤尖峰逾時或回傳空包，立刻自動切換至富果補即時價；
  // 若近 60 秒富果用量逼近 60 次/分（>=56）或觸發 429，立即把個股切回證交所（停止個股走富果），優先保住大盤/期貨/ETF 額度
  if (mf.isTwOpen && lane === "watchlist" && canUseFugle && Date.now() >= _fugleStockCooldownUntil) {
    const missingTwStocks = tw.filter((s) => !/^00/.test(s) && (!q[s] || !(q[s].price > 0))).slice(0, 8);
    if (missingTwStocks.length) {
      const toFetchFugleStk = [];
      missingTwStocks.forEach((s) => {
        const cachedF = _memGet("fugle:wl:" + s);
        if (cachedF && !bypassCache && !forceAll) {
          q[s] = { ...cachedF, fetchedAt: Date.now() };
        } else {
          toFetchFugleStk.push(s);
        }
      });
      if (toFetchFugleStk.length) {
        const nowF = Date.now();
        const budgetLeft = Math.max(0, FUGLE_STOCK_MAX_PER_MIN - _fugleUsedLastMin(nowF));
        if (budgetLeft <= 0) {
          _fugleStockCooldownUntil = nowF + 15000;
        } else {
          const batchF = toFetchFugleStk.slice(0, budgetLeft);
          const fStkRes = await Promise.all(
            batchF.map((s) => _fetchSafe(
              "https://api.fugle.tw/marketdata/v1.0/stock/intraday/quote/" + encodeURIComponent(s) + "?_=" + Date.now(),
              { headers: { "X-API-KEY": fugleKey, Accept: "application/json" } },
              2200
            ))
          );
          usedSubreqs += batchF.length;
          fStkRes.forEach((resItem, idx) => {
            const sym = batchF[idx];
            if (!resItem) return;
            if (resItem.status === 429) {
              _fugleStockCooldownUntil = Date.now() + 60000;
              _fugleSkipUntil = Date.now() + 60000;
              return;
            }
            if (!resItem.ok || !resItem.text) return;
            try {
              const fj = JSON.parse(resItem.text);
              const fp = _num(fj.lastPrice ?? fj.closePrice ?? (fj.lastTrade && fj.lastTrade.price));
              if (!isNaN(fp) && fp > 0) {
                const prevF = _num(fj.previousClose ?? fj.referencePrice);
                let fc = _num(fj.change), fpct = _num(fj.changePercent);
                if (isNaN(fc) && !isNaN(prevF) && prevF > 0) fc = fp - prevF;
                if (isNaN(fpct) && !isNaN(fc) && !isNaN(prevF) && prevF > 0) fpct = (fc / prevF) * 100;
                const fVol = fj.total && typeof fj.total.tradeVolume === "number" ? Math.round(fj.total.tradeVolume) : undefined;
                q[sym] = {
                  price: +fp.toFixed(2),
                  change: isNaN(fc) ? 0 : +fc.toFixed(2),
                  pct: isNaN(fpct) ? 0 : +fpct.toFixed(2),
                  high: +(_num(fj.highPrice) || fp).toFixed(2),
                  low: +(_num(fj.lowPrice) || fp).toFixed(2),
                  vol: fVol,
                  twSrc: "fugle",
                  mktTs: _parseFugleTs(fj),
                  fetchedAt: Date.now()
                };
                _memSet("fugle:wl:" + sym, q[sym], 8);
                _memSet("tw:lkg:" + sym, q[sym], 180);
              }
            } catch (_) {}
          });
        }
      }
    }
  }

  // v4.37 台股第 3 層備援（Yahoo Finance .TW / .TWO）：僅當富果與證交所 MIS 雙雙逾時或漏值時才動態觸發，平常 0 耗請求，且絕不回退鉅亨網
  if (mf.isTwOpen && lane === "watchlist" && tw.length) {
    const missingTwYahoo = tw.filter((s) => !q[s] || !(q[s].price > 0)).slice(0, 12);
    if (missingTwYahoo.length) {
      const _parseYahooTw = (txt) => {
        try {
          const yj = JSON.parse(txt); const r = (yj && yj.chart && yj.chart.result && yj.chart.result[0]) || null;
          if (!r || !r.meta) return null;
          const m = r.meta;
          const p = _num(m.regularMarketPrice);
          if (isNaN(p) || p <= 0) return null;
          const prev = _num(m.chartPreviousClose ?? m.previousClose);
          const chg = !isNaN(prev) && prev > 0 ? +(p - prev).toFixed(2) : 0;
          const pct = !isNaN(prev) && prev > 0 ? +((chg / prev) * 100).toFixed(2) : 0;
          const hi = _num(m.regularMarketDayHigh) || p;
          const lo = _num(m.regularMarketDayLow) || p;
          const mktTs = _num(m.regularMarketTime);
          return {
            price: +p.toFixed(2),
            change: chg,
            pct,
            high: +hi.toFixed(2),
            low: +lo.toFixed(2),
            twSrc: "yahoo",
            mktTs: (!isNaN(mktTs) && mktTs > 1500000000) ? Math.floor(mktTs) : 0,
            fetchedAt: Date.now()
          };
        } catch (_) { return null; }
      };
      const yTwRes = await Promise.all(
        missingTwYahoo.map((s) => _fetchSafe("https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(s + ".TW") + "?interval=1m&range=1d&_t=" + Date.now(), { headers: BASE_HEADERS }, 2400))
      );
      usedSubreqs += missingTwYahoo.length;
      const stillMissingOtc = [];
      yTwRes.forEach((resItem, idx) => {
        const sym = missingTwYahoo[idx];
        const parsed = (resItem && resItem.ok && resItem.text) ? _parseYahooTw(resItem.text) : null;
        const lkg = _memGet("tw:lkg:" + sym);
        if (lkg && lkg.price > 0 && (!parsed || (lkg.mktTs > 0 && (!parsed.mktTs || parsed.mktTs < lkg.mktTs)))) {
          q[sym] = { ...lkg, fetchedAt: Date.now() };
        } else if (parsed) {
          q[sym] = parsed;
        } else {
          stillMissingOtc.push(sym);
        }
      });
      // 上櫃標的自動再補查 .TWO
      if (stillMissingOtc.length) {
        const yOtcRes = await Promise.all(
          stillMissingOtc.slice(0, 6).map((s) => _fetchSafe("https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(s + ".TWO") + "?interval=1m&range=1d&_t=" + Date.now(), { headers: BASE_HEADERS }, 2200))
        );
        usedSubreqs += Math.min(6, stillMissingOtc.length);
        yOtcRes.forEach((resItem, idx) => {
          const sym = stillMissingOtc[idx];
          const parsed = (resItem && resItem.ok && resItem.text) ? _parseYahooTw(resItem.text) : null;
          const lkg = _memGet("tw:lkg:" + sym);
          if (lkg && lkg.price > 0 && (!parsed || (lkg.mktTs > 0 && (!parsed.mktTs || parsed.mktTs < lkg.mktTs)))) {
            q[sym] = { ...lkg, fetchedAt: Date.now() };
          } else if (parsed) {
            q[sym] = parsed;
          }
        });
      }
    }
  }

  // v5.11：專線 3 (lane=etf) 鉅亨網缺漏時自動補打證交所官方 MIS 批次（1 請求最多 35 檔、0 耗富果額度）
  if (lane === "etf" && tw.length && Date.now() >= _twseSkipUntil) {
    const missingEtfs = tw.filter((s) => !q[s] || !(q[s].price > 0)).slice(0, 35);
    if (missingEtfs.length) {
      const chList = [];
      missingEtfs.forEach((s) => chList.push("tse_" + s + ".tw", "otc_" + s + ".tw"));
      const rMisEtf = await _fetchSafe(
        "https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=" + encodeURIComponent(chList.join("|")) + "&json=1&delay=0&_=" + Date.now(),
        { headers: TWSE_HEADERS },
        2800
      );
      usedSubreqs++;
      if (rMisEtf.ok && rMisEtf.text) {
        try {
          const jM = JSON.parse(rMisEtf.text);
          (jM.msgArray || []).forEach((it) => {
            const c = String(it.c || "").trim().toUpperCase();
            if (!c || (q[c] && q[c].price > 0)) return;
            const z = _num(it.z), y = _num(it.y);
            const bid1 = _num(String(it.b || "").split("_")[0]);
            const ask1 = _num(String(it.a || "").split("_")[0]);
            const p = !isNaN(z) && z > 0 ? z : (!isNaN(bid1) && bid1 > 0 ? bid1 : (!isNaN(ask1) && ask1 > 0 ? ask1 : (!isNaN(y) && y > 0 ? y : NaN)));
            if (!isNaN(p) && p > 0) {
              const chg = !isNaN(y) && y > 0 ? +(p - y).toFixed(2) : 0;
              const pct = !isNaN(y) && y > 0 ? +((chg / y) * 100).toFixed(2) : 0;
              const v = _num(it.v);
              q[c] = {
                price: +p.toFixed(2),
                change: chg,
                pct,
                high: _num(it.h) > 0 ? +_num(it.h).toFixed(2) : +p.toFixed(2),
                low: _num(it.l) > 0 ? +_num(it.l).toFixed(2) : +p.toFixed(2),
                vol: !isNaN(v) && v >= 0 ? Math.round(v) : 0,
                twSrc: "twse_mis_etf_fb",
                fetchedAt: Date.now()
              };
            }
          });
        } catch (_) {}
      }
    }
  }

  // v4.39/v4.62：將即時/收盤預估淨值 (IOPV/NAV) 與折溢價幅度附加到台股 ETF 報價上；若證交所直連失敗則自動改拉 HA 家用 IP 中繼
  if ((lane === "watchlist" || lane === "etf" || mode === "full") && tw.some((s) => /^00/.test(s))) {
    let iopvMap = _memGet("twse:etf_iopv");
    if (!iopvMap) iopvMap = await _fetchHaEtfIopv(env, mf.isTwOpen);
    if (iopvMap) {
      tw.forEach((s) => {
        if (/^00/.test(s) && q[s] && q[s].price > 0 && iopvMap[s] && iopvMap[s].estNav > 0) {
          q[s].estNav = iopvMap[s].estNav;
          q[s].premPct = +(((q[s].price - iopvMap[s].estNav) / iopvMap[s].estNav) * 100).toFixed(2);
        }
      });
    }
  }

  // 美股備援：僅在 Yahoo 失敗時才動態補查 Nasdaq
  const missingUs = usEquitySyms.filter((s) => !q[s] || !(q[s].price > 0));
  if (missingUs.length) {
    const fbUsList = await Promise.all(
      missingUs.map((s) => _fetchSafe("https://api.nasdaq.com/api/quote/" + encodeURIComponent(s) + "/info?assetclass=stocks&_=" + Date.now(), { headers: NSQ_HEADERS }, 2500))
    );
    usedSubreqs += missingUs.length;
    fbUsList.forEach((r, idx) => {
      try {
        if (!r.ok || !r.text) return;
        const sym = missingUs[idx];
        const nd = (JSON.parse(r.text) || {}).data || {};
        const pri = nd.primaryData || {};
        const priP = _num(String(pri.lastSalePrice || "").replace(/\$/g, ""));
        if (!isNaN(priP) && priP > 0) {
          const priChg = _num(String(pri.netChange || "").replace(/\$/g, ""));
          const priPct = _num(String(pri.percentageChange || "").replace(/%/g, ""));
          q[sym] = {
            price: +priP.toFixed(2),
            change: !isNaN(priChg) ? +priChg.toFixed(2) : 0,
            pct: !isNaN(priPct) ? +priPct.toFixed(2) : 0,
            high: +priP.toFixed(2),
            low: +priP.toFixed(2),
            fetchedAt: Date.now()
          };
        }
      } catch (_) {}
    });
  }

  // 2. Mode: full -> 三大法人＋融資＋期貨未平倉＋多空情緒＋Google News＋技術指標
  if (mode === "full") {
    try {
      const fmStart = _fmtYmdUtc(new Date(Date.now() + 8 * 3600000 - 20 * 86400000));
      // v3.6：17 路並行抓取（含鉅亨網即時快訊與已驗證籌碼／維持率來源，已移除 4 個無效 SPA 頁）
      const fullReqEntries = [
        ["bfi", { url: "https://www.twse.com.tw/rwd/zh/fund/BFI82U?response=json", opts: { headers: BASE_HEADERS } }],
        ["margn", { url: "https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?selectType=ALL&response=json", opts: { headers: BASE_HEADERS } }],
        ["moneydj", { url: "https://kgieworld.moneydj.com/z/ze/zej/zej.djhtm", opts: { headers: BASE_HEADERS, _decodeBig5: true } }],
        ["taifexFut", { url: "https://www.taifex.com.tw/cht/3/futContractsDate", opts: { headers: BASE_HEADERS } }],
        ["taifexPcOa", { url: "https://openapi.taifex.com.tw/v1/PutCallRatio", opts: { headers: BASE_HEADERS } }],
        ["ptt", { url: "https://www.ptt.cc/bbs/Stock/index.html", opts: { headers: { "User-Agent": "Mozilla/5.0", Cookie: "over18=1" } } }],
        ["cnn", { url: "https://production.dataviz.cnn.io/index/fearandgreed/graphdata", opts: { headers: { "User-Agent": BASE_HEADERS["User-Agent"], Accept: "application/json, text/plain, */*", Referer: "https://edition.cnn.com/", Origin: "https://edition.cnn.com" } } }],
        ["cryptoFg", { url: "https://api.alternative.me/fng/?limit=7", opts: { headers: BASE_HEADERS } }],
        ["gnews", { url: "https://news.google.com/rss/search?q=" + encodeURIComponent("台股 OR 台積電 OR 聯準會 OR 輝達 when:2d") + "&hl=zh-TW&gl=TW&ceid=TW:zh-Hant", opts: { headers: BASE_HEADERS } }],
        ["wgRetail", { url: "https://www.wantgoo.com/futures/retail-indicator/wmt&", opts: { headers: BASE_HEADERS } }],
        ["wearn", { url: "https://stock.wearn.com/taifexphoto.asp", opts: { headers: BASE_HEADERS, _decodeBig5: true } }],
        ["taifexOa", { url: "https://openapi.taifex.com.tw/v1/MarketDataOfMajorInstitutionalTradersDetailsOfFuturesContractsBytheDate", opts: { headers: BASE_HEADERS } }],
        ["taifexFutDaily", { url: "https://openapi.taifex.com.tw/v1/DailyMarketReportFut", opts: { headers: BASE_HEADERS } }],
        ["finmind", { url: "https://api.finmindtrade.com/api/v4/data?dataset=TaiwanFuturesInstitutionalInvestors&data_id=TX&start_date=" + fmStart, opts: { headers: BASE_HEADERS } }],
        ["fmMtx", { url: "https://api.finmindtrade.com/api/v4/data?dataset=TaiwanFuturesInstitutionalInvestors&data_id=MTX&start_date=" + fmStart, opts: { headers: BASE_HEADERS } }],
        ["fmTmf", { url: "https://api.finmindtrade.com/api/v4/data?dataset=TaiwanFuturesInstitutionalInvestors&data_id=TMF&start_date=" + fmStart, opts: { headers: BASE_HEADERS } }],
        ["fmMtxDaily", { url: "https://api.finmindtrade.com/api/v4/data?dataset=TaiwanFuturesDaily&data_id=MTX&start_date=" + fmStart, opts: { headers: BASE_HEADERS } }],
        ["fmTmfDaily", { url: "https://api.finmindtrade.com/api/v4/data?dataset=TaiwanFuturesDaily&data_id=TMF&start_date=" + fmStart, opts: { headers: BASE_HEADERS } }],
        ["histock", { url: "https://histock.tw/stock/three.aspx?m=mg", opts: { headers: BASE_HEADERS } }],
        ["opop", { url: "https://opop.tw/margin-maintenance-ratio/", opts: { headers: BASE_HEADERS } }],
        ["blave", { url: "https://blave.org/studio/twstock/zh/market/margin", opts: { headers: BASE_HEADERS } }],
        ["miIndexAll", { url: "https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?response=json&type=ALLBUT0999", opts: { headers: BASE_HEADERS } }],
        ["stockDayAll", { url: "https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL", opts: { headers: BASE_HEADERS } }],
        ["socialRss", { url: "https://news.google.com/rss/search?q=" + encodeURIComponent("台股 (Threads OR Dcard OR PTT OR 網友 OR 熱議) when:2d") + "&hl=zh-TW&gl=TW&ceid=TW:zh-Hant", opts: { headers: BASE_HEADERS } }],
        ["cnyesNews", { url: "https://api.cnyes.com/media/api/v1/newslist/category/headline?page=1&limit=15", opts: { headers: BASE_HEADERS } }],
        ["wgMicroRetail", { url: "https://www.wantgoo.com/futures/retail-indicator/wtm&", opts: { headers: BASE_HEADERS } }],
        ["stNvda", { url: "https://api.stocktwits.com/api/2/streams/symbol/NVDA.json", opts: { headers: BASE_HEADERS } }],
        ["stTsm", { url: "https://api.stocktwits.com/api/2/streams/symbol/TSM.json", opts: { headers: BASE_HEADERS } }],
        ["apeReddit", { url: "https://apewisdom.io/api/v1.0/filter/all-stocks/page/1", opts: { headers: BASE_HEADERS } }],
        ["tvCal", { url: "https://economic-calendar.tradingview.com/events?from=" + encodeURIComponent(new Date(Date.now() - 35 * 86400000).toISOString()) + "&to=" + encodeURIComponent(new Date(Date.now() + 35 * 86400000).toISOString()) + "&countries=US", opts: { headers: { ...BASE_HEADERS, Origin: "https://www.tradingview.com", Referer: "https://www.tradingview.com/" } } }],
        ["ffCalThis", { url: "https://nfs.faireconomy.media/ff_calendar_thisweek.json", opts: { headers: BASE_HEADERS } }],
        ["ffCalNext", { url: "https://nfs.faireconomy.media/ff_calendar_nextweek.json", opts: { headers: BASE_HEADERS } }]
      ];
      const fArr = await Promise.all(fullReqEntries.map(([, r]) => _fetchSafe(r.url, r.opts, 6500)));
      const fMap = Object.fromEntries(fullReqEntries.map(([k], idx) => [k, fArr[idx]]));
      usedSubreqs += fullReqEntries.length;

      // (A) 證交所三大法人買賣超（v4.6：附帶官方資料日期 instDate，供前端比對今日避免盤中誤填昨日數值）
      try {
        const bfi = JSON.parse(fMap.bfi.text);
        if (bfi && Array.isArray(bfi.data) && bfi.data.length > 0) {
          let bfiDateStr = "";
          const rawDate = String(bfi.date || "").trim();
          const m8 = rawDate.match(/^(\d{4})[\/-]?(\d{2})[\/-]?(\d{2})$/);
          if (m8) {
            bfiDateStr = `${m8[1]}-${m8[2]}-${m8[3]}`;
          } else {
            const mRoc = String(bfi.title || "").match(/(\d{3})年(\d{1,2})月(\d{1,2})日/);
            if (mRoc) bfiDateStr = `${parseInt(mRoc[1], 10) + 1911}-${mRoc[2].padStart(2, "0")}-${mRoc[3].padStart(2, "0")}`;
          }
          let dSum = 0, fSum = 0, hasF = false, hasD = false;
          bfi.data.forEach((row) => {
            const nm = String(row[0] || ""), net = _num(row[3]);
            if (isNaN(net)) return;
            if (nm.includes("外資及陸資") || nm.includes("外資自營商")) { fSum += net; hasF = true; }
            else if (nm.includes("投信")) chips.instTrust = +(net / 1e8).toFixed(2);
            else if (nm.includes("自營商")) { dSum += net; hasD = true; }
          });
          if (hasF) chips.instForeign = +(fSum / 1e8).toFixed(2);
          if (hasD) chips.instDealer = +(dSum / 1e8).toFixed(2);
          if (bfiDateStr) chips.instDate = bfiDateStr;
        }
      } catch (_) {}

      // 日期轉 YYYYMMDD 數值共用工具
      const _toYmdNum = (s) => {
        const str = String(s || "").trim();
        const m8 = str.match(/(20\d{2})[\/-]?(\d{1,2})[\/-]?(\d{1,2})/);
        if (m8) return parseInt(m8[1] + m8[2].padStart(2, "0") + m8[3].padStart(2, "0"), 10);
        const mRoc = str.match(/^(\d{3})[\/-](\d{1,2})[\/-](\d{1,2})$/);
        if (mRoc) return parseInt(String(parseInt(mRoc[1], 10) + 1911) + mRoc[2].padStart(2, "0") + mRoc[3].padStart(2, "0"), 10);
        const mRoc7 = str.match(/^(\d{3})(\d{2})(\d{2})$/);
        if (mRoc7) return parseInt(String(parseInt(mRoc7[1], 10) + 1911) + mRoc7[2] + mRoc7[3], 10);
        const mMd = str.match(/^(\d{1,2})\/(\d{1,2})$/);
        if (mMd) {
          const twNow = new Date(Date.now() + 8 * 3600000);
          let yr = twNow.getUTCFullYear();
          const mm = parseInt(mMd[1], 10);
          // v4.22 跨年防呆：1~2 月讀到 11~12 月 MM/DD 自動歸屬前一年，防止產生未來日期鎖死全年
          if (twNow.getUTCMonth() + 1 <= 2 && mm >= 11) yr -= 1;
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

      // (B2) v4.94 大盤融資 3 合 1 同源原子打包（餘額＋增減＋維持率必須同來源同日期）
      // 依序備援：凱基證券(10) → 玉山證券(9) → 永豐金證券(8) → 統一綜合證券(7) → 證交所官方同日精算(6) → 獨立保底備援
      try {
        const marginBundleCands = [];
        const maintCands = [];

        const _cleanBrokerText = (rawHtml) => String(rawHtml || "")
          .replace(/<!--([\s\S]*?)-->/g, " ")
          .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
          .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
          .replace(/<[^>]+>/g, " ")
          .replace(/&nbsp;|&#160;/gi, " ")
          .replace(/\s+/g, " ");

        const _snipBroker = (rawHtml) => {
          const s = _cleanBrokerText(rawHtml);
          const idx = s.indexOf("融資維持率");
          const start = idx >= 0 ? Math.max(0, idx - 30) : 0;
          return { len: String(rawHtml || "").length, txtLen: s.length, snip: s.slice(start, start + 140) };
        };

        const _parseSysjustMargin = (rawHtml, srcName, prio) => {
          try {
            const txt = _cleanBrokerText(rawHtml);
            const rowM = txt.match(/(20\d{2})\s+(\d{1,2}\/\d{1,2})\s+([+-]?[\d.,]+)\s+([\d.,]+)\s+[+-]?[\d.,]+\s+[\d.,]+\s+(\d{2,3}\.\d{1,2})/);
            if (rowM) {
              const ymd = _toYmdNum(rowM[1] + "/" + rowM[2]);
              const chg = _num(rowM[3]);
              const bal = _num(rowM[4]);
              const ratio = parseFloat(rowM[5]);
              if (ymd > 0 && !isNaN(bal) && bal > 0 && !isNaN(ratio) && ratio >= 80 && ratio <= 350) {
                marginBundleCands.push({
                  ymd, prio,
                  bal: +bal.toFixed(2),
                  chg: !isNaN(chg) ? +chg.toFixed(2) : undefined,
                  ratio: +ratio.toFixed(2),
                  src: srcName
                });
                return true;
              }
            }
            // 備援：若年份與 MM/DD 分離在不同區塊，先找標題處年份或今年，再抓取「融資維持率(%)」表頭後的第一筆資料列
            const tblIdx = txt.indexOf("融資維持率(%)");
            if (tblIdx >= 0) {
              const sub = txt.slice(tblIdx, tblIdx + 400);
              const yrM = sub.match(/(20\d{2})/);
              const yr = yrM ? yrM[1] : String(new Date().getFullYear());
              const mdM = sub.match(/\b(\d{1,2}\/\d{1,2})\s+([+-]?[\d.,]+)\s+([\d.,]+)\s+[+-]?[\d.,]+\s+[\d.,]+\s+(\d{2,3}\.\d{1,2})/);
              if (mdM) {
                const ymd = _toYmdNum(yr + "/" + mdM[1]);
                const chg = _num(mdM[2]);
                const bal = _num(mdM[3]);
                const ratio = parseFloat(mdM[4]);
                if (ymd > 0 && !isNaN(bal) && bal > 0 && !isNaN(ratio) && ratio >= 80 && ratio <= 350) {
                  marginBundleCands.push({
                    ymd, prio,
                    bal: +bal.toFixed(2),
                    chg: !isNaN(chg) ? +chg.toFixed(2) : undefined,
                    ratio: +ratio.toFixed(2),
                    src: srcName
                  });
                  return true;
                }
              }
            }
            const sumM = txt.match(/(20\d{2}\/\d{1,2}\/\d{1,2})[\s\S]{0,20}?融資維持率[\s:：]*(\d{2,3}\.\d{1,2})\s*%/);
            if (sumM) {
              const mr = parseFloat(sumM[2]);
              if (!isNaN(mr) && mr >= 80 && mr <= 350) {
                maintCands.push({ ymd: _toYmdNum(sumM[1]), prio, ratio: +mr.toFixed(2), src: srcName });
              }
            }
          } catch (_) {}
          return false;
        };

        const _parseSinoMargin = (rawHtml, srcName, prio) => {
          try {
            const txt = _cleanBrokerText(rawHtml);
            // 欄位：YYYY/MM/DD 融資增減(億) 融資餘額(億) 融資維持率(%) 融券增減(張) 融券餘額(張)
            const rowM = txt.match(/(20\d{2}\/\d{1,2}\/\d{1,2})\s+([+-]?[\d.,]+)\s+([\d.,]+)\s+(\d{2,3}(?:\.\d{1,2})?)\s+[+-]?[\d.,]+\s+[\d.,]+/);
            if (rowM) {
              const ymd = _toYmdNum(rowM[1]);
              const chg = _num(rowM[2]);
              const bal = _num(rowM[3]);
              const ratio = parseFloat(rowM[4]);
              if (ymd > 0 && !isNaN(bal) && bal > 0 && !isNaN(ratio) && ratio >= 80 && ratio <= 350) {
                marginBundleCands.push({
                  ymd, prio,
                  bal: +bal.toFixed(2),
                  chg: !isNaN(chg) ? +chg.toFixed(2) : undefined,
                  ratio: +ratio.toFixed(2),
                  src: srcName
                });
                return true;
              }
            }
          } catch (_) {}
          return false;
        };

        // v4.94 已移除所有券商 MoneyDJ 私有 JSON 介面，全面改用官方公開資料（證交所 OpenAPI STOCK_DAY_ALL + MI_MARGN 精算；備援：OP投資 / Blave）
        const _xdjSamples = {};
        const _brokerStatuses = {};
        const _marginCacheMode = "official_open_data";

        // 第 1 順位（官方公開資料・原子 3 合 1）：證交所官方 MI_MARGN（餘額＋增減）＋嚴格同日收盤價（MI_INDEX 優先、OpenAPI STOCK_DAY_ALL 備援）精算維持率
        try {
          const mgObj = JSON.parse((fMap.margn && fMap.margn.text) || "{}");
          const mgYmd2 = _toYmdNum(mgObj && mgObj.date ? mgObj.date : "");
          const priceMap = {};
          let sdMatched = false;
          let priceSrc = "";
          let priceYmd = 0;

          // 優先使用證交所 RWD MI_INDEX（盤後即刻更新、附 8 碼精確日期），避免 OpenAPI STOCK_DAY_ALL 跨日延遲造成昨日收盤價錯配
          try {
            const miRaw = JSON.parse((fMap.miIndexAll && fMap.miIndexAll.text) || "null");
            const miYmd = _toYmdNum(miRaw && miRaw.date ? miRaw.date : "");
            if (mgYmd2 > 0 && miYmd === mgYmd2 && Array.isArray(miRaw.tables)) {
              const miTbl = miRaw.tables.find((tb) => {
                const flds = Array.isArray(tb.fields) ? tb.fields : [];
                const rows = Array.isArray(tb.data) ? tb.data : [];
                return rows.length > 100 && flds.some((f) => String(f).includes("證券代號")) && flds.some((f) => String(f).includes("收盤價"));
              });
              if (miTbl) {
                const cIdx = miTbl.fields.findIndex((f) => String(f).includes("收盤價"));
                (miTbl.data || []).forEach((row) => {
                  const code = String(row[0] || "").trim();
                  const cp = _num(row[cIdx]);
                  if (code && !isNaN(cp) && cp > 0) priceMap[code] = cp;
                });
                if (Object.keys(priceMap).length > 100) {
                  sdMatched = true;
                  priceSrc = "MI_INDEX";
                  priceYmd = miYmd;
                }
              }
            }
          } catch (_) {}

          // 備援：證交所 OpenAPI STOCK_DAY_ALL（嚴格比對 7 碼民國日期 === MI_MARGN 日期，絕不混用前一日收盤價）
          if (!sdMatched && mgYmd2 > 0) {
            const sdRaw = JSON.parse((fMap.stockDayAll && fMap.stockDayAll.text) || "null");
            if (Array.isArray(sdRaw) && sdRaw.length > 100) {
              const firstDt = sdRaw[0] && sdRaw[0].Date ? _toYmdNum(sdRaw[0].Date) : 0;
              if (firstDt > 0 && firstDt === mgYmd2) {
                sdRaw.forEach((row) => {
                  const code = String(row.Code || "").trim();
                  const cp = _num(row.ClosingPrice);
                  if (code && !isNaN(cp) && cp > 0) priceMap[code] = cp;
                });
                if (Object.keys(priceMap).length > 100) {
                  sdMatched = true;
                  priceSrc = "STOCK_DAY_ALL";
                  priceYmd = firstDt;
                }
              }
            } else if (sdRaw && typeof sdRaw === "object") {
              const sdYmd = _toYmdNum(sdRaw.date || "");
              const sdRows = Array.isArray(sdRaw.data) ? sdRaw.data : (Array.isArray(sdRaw.tables) && sdRaw.tables[0] && Array.isArray(sdRaw.tables[0].data) ? sdRaw.tables[0].data : null);
              const sdFields = Array.isArray(sdRaw.fields) ? sdRaw.fields : (Array.isArray(sdRaw.tables) && sdRaw.tables[0] && Array.isArray(sdRaw.tables[0].fields) ? sdRaw.tables[0].fields : []);
              if (sdYmd > 0 && sdYmd === mgYmd2 && Array.isArray(sdRows)) {
                const closeIdx = sdFields.findIndex((f) => String(f).includes("收盤價"));
                const cIdx = closeIdx >= 0 ? closeIdx : 7;
                sdRows.forEach((row) => {
                  const code = String(row[0] || "").trim();
                  const cp = _num(row[cIdx]);
                  if (code && !isNaN(cp) && cp > 0) priceMap[code] = cp;
                });
                if (Object.keys(priceMap).length > 100) {
                  sdMatched = true;
                  priceSrc = "STOCK_DAY_ALL";
                  priceYmd = sdYmd;
                }
              }
            }
          }
          if (mgYmd2 > 0 && sdMatched && Array.isArray(mgObj.tables)) {
            let totalMarginAmtK = 0, prevMarginAmtK = 0;
            let stockTbl = null;
            mgObj.tables.forEach((tb) => {
              const rows = Array.isArray(tb.data) ? tb.data : [];
              rows.forEach((row) => {
                if (String(row[0] || "").includes("融資金額")) {
                  const pv = _num(row[4]), v = _num(row[5]);
                  if (!isNaN(v) && v > 0) { totalMarginAmtK = v; if (!isNaN(pv) && pv > 0) prevMarginAmtK = pv; }
                }
              });
              if (rows.length > 100 && Array.isArray(tb.fields) && tb.fields.some((f) => String(f).includes("代號"))) {
                stockTbl = tb;
              }
            });
            if (totalMarginAmtK > 0 && stockTbl) {
              const flds = stockTbl.fields || [];
              let mBalIdx = flds.findIndex((f) => String(f).includes("今日餘額"));
              if (mBalIdx < 0 || mBalIdx > 8) mBalIdx = 6;
              let totalMktValK = 0, matchedCnt = 0, unmatchedCnt = 0;
              let totalLots = 0, matchedLots = 0;
              const unmatchedSample = [];
              (stockTbl.data || []).forEach((row) => {
                const code = String(row[0] || "").trim();
                const lots = _num(row[mBalIdx]);
                if (lots > 0) {
                  totalLots += lots;
                  const cp = priceMap[code];
                  if (cp > 0) {
                    totalMktValK += lots * cp;
                    matchedLots += lots;
                    matchedCnt++;
                  } else {
                    unmatchedCnt++;
                    if (unmatchedSample.length < 8) unmatchedSample.push(`${code}:${lots}`);
                  }
                }
              });
              if (matchedCnt > 100 && totalMktValK > 0) {
                const rawRatio = +((totalMktValK / totalMarginAmtK) * 100).toFixed(2);
                const lotCov = totalLots > 0 ? (matchedLots / totalLots) : 1;
                // 正常全市場覆蓋率 >= 99% 時直接採用業界標準公式（Σ個股融資張數×當日收盤價 ÷ 全市場融資金額餘額）；僅異常缺漏（80%~99%）才做張數覆蓋率對齊
                const adjRatio = (lotCov >= 0.80 && lotCov < 0.99)
                  ? +((totalMktValK / (totalMarginAmtK * lotCov)) * 100).toFixed(2)
                  : rawRatio;
                const finalRatio = (adjRatio >= 80 && adjRatio <= 350) ? adjRatio : rawRatio;
                if (wantDebug) {
                  chips._twseCalcDebug = {
                    priceSrc,
                    priceYmd,
                    mgYmd: mgYmd2,
                    rawRatio,
                    adjRatio,
                    lotCoveragePct: +(lotCov * 100).toFixed(2),
                    matchedCnt,
                    unmatchedCnt,
                    totalLots: Math.round(totalLots),
                    matchedLots: Math.round(matchedLots),
                    totalMktValYi: +(totalMktValK / 1e5).toFixed(2),
                    totalMarginYi: +(totalMarginAmtK / 1e5).toFixed(2),
                    unmatchedSample
                  };
                }
                if (finalRatio >= 80 && finalRatio <= 350) {
                  marginBundleCands.push({
                    ymd: mgYmd2, prio: 10,
                    bal: +(totalMarginAmtK / 1e5).toFixed(2),
                    chg: prevMarginAmtK > 0 ? +((totalMarginAmtK - prevMarginAmtK) / 1e5).toFixed(2) : undefined,
                    ratio: finalRatio,
                    src: "證交所精算"
                  });
                }
              }
            }
          }
        } catch (_) {}

        // 第 3 順位（僅當第 1、2 順位原子 3 合 1 皆無資料時才啟用獨立備援：OP投資 / Blave）
        if (marginBundleCands.length > 0) {
          marginBundleCands.sort((a, b) => (b.ymd - a.ymd) || (b.prio - a.prio));
          const best = marginBundleCands[0];
          chips.marginBalance = best.bal;
          if (typeof best.chg === "number") chips.marginChange = best.chg;
          chips.maintRatio = best.ratio;
          chips.maintSource = best.src;
          if (best.ymd >= 20000101) {
            const ys = String(best.ymd);
            chips.maintDate = `${ys.slice(0, 4)}-${ys.slice(4, 6)}-${ys.slice(6, 8)}`;
          }
        } else {
          if (marginCands.length > 0) {
            marginCands.sort((a, b) => (b.ymd - a.ymd) || (b.prio - a.prio));
            chips.marginBalance = marginCands[0].bal;
            if (typeof marginCands[0].chg === "number") chips.marginChange = marginCands[0].chg;
          }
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
            chips.maintSource = maintCands[0].src;
            if (maintCands[0].ymd >= 20000101) {
              const ys = String(maintCands[0].ymd);
              chips.maintDate = `${ys.slice(0, 4)}-${ys.slice(4, 6)}-${ys.slice(6, 8)}`;
            }
          }
        }
        if (wantDebug) {
          chips.marginDebug = {
            twseStatus: fMap.margn ? fMap.margn.status : 0,
            hsStatus: fMap.histock ? fMap.histock.status : 0,
            opopStatus: fMap.opop ? fMap.opop.status : 0,
            kgiMaintStatus: _brokerStatuses.kgiMaint || 0,
            marginCacheMode: _marginCacheMode,
            esunMaintStatus: _brokerStatuses.esunMaint || 0,
            pscMaintStatus: _brokerStatuses.pscMaint || 0,
            blaveStatus: fMap.blave ? fMap.blave.status : 0,
            stockDayStatus: fMap.stockDayAll ? fMap.stockDayAll.status : 0,
            twseCalc: (() => { const d = chips._twseCalcDebug || null; delete chips._twseCalcDebug; return d; })(),
            marginCands: marginCands.map((c) => `${c.src}:${c.ymd}:${c.bal}`),
            marginBundleCands: marginBundleCands.map((c) => `${c.src}:${c.ymd}:${c.bal}/${c.chg}/${c.ratio}`),
            maintCands: maintCands.map((c) => `${c.src}:${c.ymd}:${c.ratio}`),
            kgiInfo: _snipBroker(fMap.kgiMaint && fMap.kgiMaint.text),
            esunInfo: _snipBroker(fMap.esunMaint && fMap.esunMaint.text),
            sinoInfo: _snipBroker(fMap.sinoMaint && fMap.sinoMaint.text),
            pscInfo: _snipBroker(fMap.pscMaint && fMap.pscMaint.text),
            xdjSamples: _xdjSamples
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
            const row = oaArr.find((r) => /臺股期貨|TXF/.test(String(r["商品名稱"] || r.ContractCode || "")) && /外資/.test(String(r.Item || r["身分別"] || r.Identity || "")));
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
        // v4.62：若證交所三大法人或期交所外資未平倉直連被限流，自動由 HA 台灣家用 IP 感測器 sensor.twse_chips 補齊
        if (chips.instForeign === undefined || chips.foreignOiNet === undefined) {
          const haChips = await _fetchHaChips(env);
          if (haChips) {
            if (chips.instForeign === undefined && typeof haChips.instForeign === "number") {
              chips.instForeign = haChips.instForeign;
              if (typeof haChips.instTrust === "number") chips.instTrust = haChips.instTrust;
              if (typeof haChips.instDealer === "number") chips.instDealer = haChips.instDealer;
              if (haChips.instDate) chips.instDate = haChips.instDate;
              chips.instSource = "twse_ha";
            }
            if (chips.foreignOiNet === undefined && typeof haChips.foreignOiNet === "number") {
              chips.foreignOiNet = haChips.foreignOiNet;
              chips.foreignOiChange = typeof haChips.foreignOiChange === "number" ? haChips.foreignOiChange : 0;
              chips.foreignOiSource = "taifex_ha";
            }
          }
        }
        // v4.11：精算小台(MTX)與微台(TMF)散戶多空比（各資料源獨立 try/catch + FinMind 法人/日成交雙源為主 + 期交所 OpenAPI）
        let oaArr2 = [], futDailyArr = [];
        try { const parsed = JSON.parse((fMap.taifexOa && fMap.taifexOa.text) || "[]"); if (Array.isArray(parsed)) oaArr2 = parsed; } catch (_) {}
        try { const parsed = JSON.parse((fMap.taifexFutDaily && fMap.taifexFutDaily.text) || "[]"); if (Array.isArray(parsed)) futDailyArr = parsed; } catch (_) {}

        const totalOiByCode = {};
        try {
          futDailyArr.forEach((r) => {
            const code = String(r.Contract || r["契約"] || "").trim().toUpperCase();
            if (code !== "MTX" && code !== "TMF") return;
            const cm = String(r["ContractMonth(Week)"] || r.ContractMonth || r["到期月份(週別)"] || "").trim();
            if (cm.includes("/")) return;
            const sess = String(r.TradingSession || r["交易時段"] || "");
            if (sess && /after|盤後/i.test(sess)) return;
            const oi = _num(r.OpenInterest ?? r["未沖銷契約數"]);
            if (!isNaN(oi) && oi > 0) totalOiByCode[code] = (totalOiByCode[code] || 0) + oi;
          });
        } catch (_) {}

        const _sumFmDailyOi = (fmDailyRes) => {
          try {
            const dj = JSON.parse((fmDailyRes && fmDailyRes.text) || "{}");
            const arr = Array.isArray(dj.data) ? dj.data : [];
            if (!arr.length) return 0;
            let latestD = "";
            arr.forEach((r) => {
              const sess = String(r.trading_session || "");
              if (sess && sess !== "position") return;
              const d = String(r.date || "").slice(0, 10);
              if (d > latestD) latestD = d;
            });
            if (!latestD) return 0;
            let sumOi = 0;
            arr.forEach((r) => {
              if (String(r.date || "").slice(0, 10) !== latestD) return;
              const sess = String(r.trading_session || "");
              if (sess && sess !== "position") return;
              if (String(r.contract_date || "").includes("/")) return;
              const oi = _num(r.open_interest);
              if (!isNaN(oi) && oi > 0) sumOi += oi;
            });
            return sumOi;
          } catch (_) { return 0; }
        };
        if (!totalOiByCode.MTX) {
          const fmMtxOi = _sumFmDailyOi(fMap.fmMtxDaily);
          if (fmMtxOi > 0) totalOiByCode.MTX = fmMtxOi;
        }
        if (!totalOiByCode.TMF) {
          const fmTmfOi = _sumFmDailyOi(fMap.fmTmfDaily);
          if (fmTmfOi > 0) totalOiByCode.TMF = fmTmfOi;
        }

        const _pickVal = (obj, exactKeys, regex) => {
          for (const k of exactKeys) {
            if (obj[k] !== undefined && obj[k] !== "") {
              const v = _num(obj[k]);
              if (!isNaN(v)) return v;
            }
          }
          for (const k of Object.keys(obj)) {
            if (/amount|value|金額|千元/i.test(k)) continue;
            if (regex.test(k)) {
              const v = _num(obj[k]);
              if (!isNaN(v)) return v;
            }
          }
          return NaN;
        };
        const _calcOaRetail = (code, nameRe) => {
          try {
            if (!oaArr2.length) return null;
            const rows = oaArr2.filter((r) => nameRe.test(String(r.ContractCode || r["商品名稱"] || "")) && /外資|投信|自營/.test(String(r.Item || r["身分別"] || r.Identity || "")));
            if (!rows.length) return null;
            let instNet = 0, instGross = 0, gotAny = false;
            rows.forEach((r) => {
              const longV = _pickVal(r, ["OpenInterestLongLot", "LongOpenInterest", "未平倉餘額多方口數", "多方未平倉口數"], /(?:open.*interest.*long|long.*open.*interest|未平倉.*多方.*口)/i);
              const shortV = _pickVal(r, ["OpenInterestShortLot", "ShortOpenInterest", "未平倉餘額空方口數", "空方未平倉口數"], /(?:open.*interest.*short|short.*open.*interest|未平倉.*空方.*口)/i);
              let netV = _pickVal(r, ["OpenInterestNetLot", "NetOpenInterest", "OpenInterestDiffLot", "未平倉餘額多空淨額口數", "多空未平倉淨額口數"], /(?:open.*interest.*(?:net|diff)|(?:net|diff).*open.*interest|未平倉.*淨額.*口)/i);
              if (isNaN(netV) && !isNaN(longV) && !isNaN(shortV)) netV = longV - shortV;
              if (!isNaN(netV)) { instNet += netV; gotAny = true; }
              if (!isNaN(longV)) instGross += Math.abs(longV);
              if (!isNaN(shortV)) instGross += Math.abs(shortV);
            });
            if (!gotAny) return null;
            const mktOi = totalOiByCode[code] || (instGross > 0 ? instGross * 0.65 : 0);
            if (mktOi <= 0) return null;
            const ratio = +((-instNet / mktOi) * 100).toFixed(2);
            return (ratio >= -100 && ratio <= 100) ? ratio : null;
          } catch (_) { return null; }
        };
        const _calcFmRetail = (code, fmRes) => {
          try {
            const fmJ = JSON.parse((fmRes && fmRes.text) || "{}");
            const arr = Array.isArray(fmJ.data) ? fmJ.data : [];
            if (!arr.length) return null;
            let latestDate = "";
            arr.forEach((r) => { const d = String(r.date || "").slice(0, 10); if (d > latestDate) latestDate = d; });
            if (!latestDate) return null;
            let instNet = 0, instGross = 0, gotAny = false;
            arr.filter((r) => String(r.date || "").slice(0, 10) === latestDate).forEach((r) => {
              const lOi = _num(r.long_open_interest_balance_volume);
              const sOi = _num(r.short_open_interest_balance_volume);
              if (!isNaN(lOi) && !isNaN(sOi)) {
                instNet += (lOi - sOi);
                instGross += Math.abs(lOi) + Math.abs(sOi);
                gotAny = true;
              }
            });
            if (!gotAny) return null;
            const mktOi = totalOiByCode[code] || (instGross > 0 ? instGross * 0.65 : 0);
            if (mktOi <= 0) return null;
            const ratio = +((-instNet / mktOi) * 100).toFixed(2);
            return (ratio >= -100 && ratio <= 100) ? ratio : null;
          } catch (_) { return null; }
        };

        const _fmtDate8 = (raw) => {
          const s = String(raw || "").trim();
          const m8 = s.match(/^(\d{4})[\/-]?(\d{1,2})[\/-]?(\d{1,2})/);
          if (m8) return `${m8[1]}-${m8[2].padStart(2, "0")}-${m8[3].padStart(2, "0")}`;
          const ymd = _toYmdNum(s);
          if (ymd >= 20000101) { const y = String(ymd); return `${y.slice(0, 4)}-${y.slice(4, 6)}-${y.slice(6, 8)}`; }
          return "";
        };
        const oaDateStr = oaArr2[0] ? _fmtDate8(oaArr2[0].Date || oaArr2[0]["日期"] || "") : "";
        const _calcFmRetailMeta = (code, fmRes, fmDailyRes) => {
          try {
            const fmJ = JSON.parse((fmRes && fmRes.text) || "{}");
            const arr = Array.isArray(fmJ.data) ? fmJ.data : [];
            if (!arr.length) return null;
            const byDate = {};
            arr.forEach((r) => {
              const d = String(r.date || "").slice(0, 10);
              if (!d) return;
              const lOi = _num(r.long_open_interest_balance_volume);
              const sOi = _num(r.short_open_interest_balance_volume);
              if (!isNaN(lOi) && !isNaN(sOi)) {
                if (!byDate[d]) byDate[d] = { net: 0, gross: 0 };
                byDate[d].net += (lOi - sOi);
                byDate[d].gross += Math.abs(lOi) + Math.abs(sOi);
              }
            });
            const oiByDate = {};
            try {
              const dj = JSON.parse((fmDailyRes && fmDailyRes.text) || "{}");
              (Array.isArray(dj.data) ? dj.data : []).forEach((r) => {
                const sess = String(r.trading_session || "");
                if (sess && sess !== "position") return;
                if (String(r.contract_date || "").includes("/")) return;
                const d = String(r.date || "").slice(0, 10);
                const oi = _num(r.open_interest);
                if (d && !isNaN(oi) && oi > 0) oiByDate[d] = (oiByDate[d] || 0) + oi;
              });
            } catch (_) {}
            const dates = Object.keys(byDate).sort().reverse();
            if (!dates.length) return null;
            const calcDay = (d) => {
              const mktOi = oiByDate[d] || (d === dates[0] ? totalOiByCode[code] : 0) || (byDate[d].gross > 0 ? byDate[d].gross * 0.65 : 0);
              if (mktOi <= 0) return null;
              const ratio = +((-byDate[d].net / mktOi) * 100).toFixed(2);
              return (ratio >= -100 && ratio <= 100) ? ratio : null;
            };
            const cur = calcDay(dates[0]);
            if (cur === null) return null;
            const prev = dates.length >= 2 ? calcDay(dates[1]) : null;
            return { ratio: cur, change: prev !== null ? +(cur - prev).toFixed(2) : null, date: dates[0] };
          } catch (_) { return null; }
        };

        const oaMtx = _calcOaRetail("MTX", /小型臺指|MTX/i);
        const fmMtxMeta = _calcFmRetailMeta("MTX", fMap.fmMtx, fMap.fmMtxDaily);
        const fmMtxV = fmMtxMeta ? fmMtxMeta.ratio : _calcFmRetail("MTX", fMap.fmMtx);
        if (typeof oaMtx === "number") {
          sentiment.retailRatio = oaMtx;
          sentiment.retailSource = "期交所OpenAPI";
          if (oaDateStr) sentiment.retailDate = oaDateStr;
          if (fmMtxMeta && typeof fmMtxMeta.change === "number") sentiment.retailChange = fmMtxMeta.change;
        } else if (typeof fmMtxV === "number") {
          sentiment.retailRatio = fmMtxV;
          sentiment.retailSource = "FinMind";
          if (fmMtxMeta && fmMtxMeta.date) sentiment.retailDate = fmMtxMeta.date;
          if (fmMtxMeta && typeof fmMtxMeta.change === "number") sentiment.retailChange = fmMtxMeta.change;
        }

        const oaTmf = _calcOaRetail("TMF", /微型臺指|TMF/i);
        const fmTmfMeta = _calcFmRetailMeta("TMF", fMap.fmTmf, fMap.fmTmfDaily);
        const fmTmfV = fmTmfMeta ? fmTmfMeta.ratio : _calcFmRetail("TMF", fMap.fmTmf);
        if (typeof oaTmf === "number") {
          sentiment.microRetailRatio = oaTmf;
          if (!sentiment.retailSource) sentiment.retailSource = "期交所OpenAPI";
          if (!sentiment.retailDate && oaDateStr) sentiment.retailDate = oaDateStr;
          if (fmTmfMeta && typeof fmTmfMeta.change === "number") sentiment.microRetailChange = fmTmfMeta.change;
        } else if (typeof fmTmfV === "number") {
          sentiment.microRetailRatio = fmTmfV;
          if (!sentiment.retailSource) sentiment.retailSource = "FinMind";
          if (!sentiment.retailDate && fmTmfMeta && fmTmfMeta.date) sentiment.retailDate = fmTmfMeta.date;
          if (fmTmfMeta && typeof fmTmfMeta.change === "number") sentiment.microRetailChange = fmTmfMeta.change;
        }

        if (wantDebug) {
          sentiment.retailDebug = {
            oaLen: oaArr2.length,
            oaKeys: oaArr2[0] ? Object.keys(oaArr2[0]) : [],
            futDailyLen: futDailyArr.length,
            totalOiByCode,
            oaMtx, fmMtxV, oaTmf, fmTmfV,
            fmMtxStatus: fMap.fmMtx ? fMap.fmMtx.status : 0,
            fmTmfStatus: fMap.fmTmf ? fMap.fmTmf.status : 0
          };
        }

        // 備援 2：玩股網 HTML + 期交所 HTML
        if (typeof sentiment.retailRatio !== "number") {
          try {
            const wgHtml = (fMap.wgRetail && fMap.wgRetail.text) || "";
            const wgM = wgHtml.match(/(20\d{2}\/\d{1,2}\/\d{1,2})[\s\S]{0,400}?(-?\d{1,2}\.\d{1,2})\s*%/);
            if (wgM) {
              const wr = parseFloat(wgM[2]);
              if (!isNaN(wr) && wr >= -100 && wr <= 100) {
                sentiment.retailRatio = +wr.toFixed(2);
                sentiment.retailSource = "玩股網";
                sentiment.retailDate = _fmtDate8(wgM[1]);
              }
            }
          } catch (_) {}
        }
        if (typeof sentiment.retailRatio !== "number") {
          const mtxM = tfHtml.match(/小型臺指期貨[\s\S]{0,4500}/i);
          if (mtxM) {
            const instRows = mtxM[0].match(/(?:自營商|投信|外資)[\s\S]{0,800}?<\/tr>/gi) || [];
            let netSum = 0, oiGross = 0;
            instRows.slice(0, 3).forEach((rw) => {
              const ns = (rw.replace(/<[^>]+>/g, " ").match(/-?\d[\d,]*/g) || []).map((x) => parseInt(x.replace(/,/g, ""), 10));
              if (ns.length >= 12) { netSum += ns[10]; oiGross += Math.abs(ns[6]) + Math.abs(ns[8]); }
            });
            if (oiGross > 0) {
              sentiment.retailRatio = +((-netSum / (oiGross * 0.65)) * 100).toFixed(2);
              sentiment.retailSource = "期交所HTML估算";
            }
          }
        }
        if (typeof sentiment.microRetailRatio !== "number") {
          try {
            const wgMicroHtml = (fMap.wgMicroRetail && fMap.wgMicroRetail.text) || "";
            const wgMM = wgMicroHtml.match(/20\d{2}\/\d{1,2}\/\d{1,2}[\s\S]{0,400}?(-?\d{1,2}\.\d{1,2})\s*%/);
            if (wgMM) {
              const mr = parseFloat(wgMM[1]);
              if (!isNaN(mr) && mr >= -100 && mr <= 100) sentiment.microRetailRatio = +mr.toFixed(2);
            }
          } catch (_) {}
        }
        if (typeof sentiment.microRetailRatio !== "number") {
          const tmfM = tfHtml.match(/微型臺指期貨[\s\S]{0,4500}/i);
          if (tmfM) {
            const instRows = tmfM[0].match(/(?:自營商|投信|外資)[\s\S]{0,800}?<\/tr>/gi) || [];
            let netSum = 0, oiGross = 0;
            instRows.slice(0, 3).forEach((rw) => {
              const ns = (rw.replace(/<[^>]+>/g, " ").match(/-?\d[\d,]*/g) || []).map((x) => parseInt(x.replace(/,/g, ""), 10));
              if (ns.length >= 12) { netSum += ns[10]; oiGross += Math.abs(ns[6]) + Math.abs(ns[8]); }
            });
            if (oiGross > 0) sentiment.microRetailRatio = +((-netSum / (oiGross * 0.65)) * 100).toFixed(2);
          }
        }
      } catch (_) {}

      // (D) 選擇權 P/C Ratio（優先期交所 OpenAPI -> FinMind TXO 每日未平倉精算 -> 期交所 HTML）
      try {
        const pcArr = JSON.parse((fMap.taifexPcOa && fMap.taifexPcOa.ok && fMap.taifexPcOa.text) || "[]");
        if (Array.isArray(pcArr) && pcArr.length) {
          const parsedPc = pcArr.map((r) => {
            const rawD = String(r.Date || r.trade_date || r["日期"] || "").trim();
            const ymd = _toYmdNum(rawD);
            const val = _num(r.PutCallRatio ?? r.PutCallOIRatio ?? r.put_call_oi_ratio ?? r["買賣權未平倉量比率%"]);
            return { ymd, rawD, val };
          }).filter((x) => x.ymd > 0 && !isNaN(x.val) && x.val > 0 && x.val < 500)
            .sort((a, b) => b.ymd - a.ymd);
          if (parsedPc.length) {
            sentiment.pcRatio = +parsedPc[0].val.toFixed(2);
            const ys = String(parsedPc[0].ymd);
            sentiment.pcDate = `${ys.slice(0, 4)}-${ys.slice(4, 6)}-${ys.slice(6, 8)}`;
            sentiment.pcSource = "期交所OpenAPI";
            if (parsedPc.length >= 2) {
              sentiment.pcRatioChange = +(parsedPc[0].val - parsedPc[1].val).toFixed(2);
            }
          }
        }
        if (typeof sentiment.pcRatio !== "number" && usedSubreqs < 47) {
          const txoStart = _fmtYmdUtc(new Date(Date.now() + 8 * 3600000 - 10 * 86400000));
          const fmOptRes = await _fetchSafe("https://api.finmindtrade.com/api/v4/data?dataset=TaiwanOptionDaily&data_id=TXO&start_date=" + txoStart, { headers: BASE_HEADERS }, 6000);
          usedSubreqs++;
          const txoArr = (fmOptRes && fmOptRes.ok && fmOptRes.text) ? (JSON.parse(fmOptRes.text).data || []) : [];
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
              sentiment.pcRatio = r0;
              sentiment.pcDate = ds[0];
              sentiment.pcSource = "FinMind TXO精算";
              if (ds.length >= 2) {
                const r1 = (byDate[ds[1]].put / byDate[ds[1]].call) * 100;
                if (r1 > 10 && r1 < 500) sentiment.pcRatioChange = +(r0 - r1).toFixed(2);
              }
            }
          }
        }
        if (typeof sentiment.pcRatio !== "number" && usedSubreqs < 47) {
          const pcRes = await _fetchSafe("https://www.taifex.com.tw/cht/3/pcRatio", { headers: BASE_HEADERS }, 5000);
          usedSubreqs++;
          const pcHtml = (pcRes && pcRes.text) || "";
          const trMatches = pcHtml.match(/<tr[^>]*>\s*<td[^>]*>\s*20\d{2}\/\d{1,2}\/\d{1,2}[\s\S]*?<\/tr>/gi) || [];
          const vals = trMatches.slice(0, 2).map((tr) => {
            const dm = tr.match(/(20\d{2}\/\d{1,2}\/\d{1,2})/);
            const pcNums = (tr.replace(/<[^>]+>/g, " ").match(/\d[\d,]*\.\d+/g) || []).map((x) => parseFloat(x.replace(/,/g, "")));
            return { dt: dm ? dm[1] : "", val: pcNums.length ? pcNums[pcNums.length - 1] : NaN };
          }).filter((x) => !isNaN(x.val) && x.val > 0);
          if (vals.length) {
            sentiment.pcRatio = +vals[0].val.toFixed(2);
            sentiment.pcSource = "期交所HTML";
            const ymd = _toYmdNum(vals[0].dt);
            if (ymd >= 20000101) { const ys = String(ymd); sentiment.pcDate = `${ys.slice(0, 4)}-${ys.slice(4, 6)}-${ys.slice(6, 8)}`; }
            if (vals.length >= 2) sentiment.pcRatioChange = +(vals[0].val - vals[1].val).toFixed(2);
          }
        }
      } catch (_) {}

      // (D2) 台股上市市場廣度（0 額外請求，直接由既有 MI_INDEX / STOCK_DAY_ALL 計算漲跌與漲跌停家數）
      try {
        const br = _parseTwBreadth(fMap.miIndexAll && fMap.miIndexAll.text, fMap.stockDayAll && fMap.stockDayAll.text);
        if (br) sentiment.breadth = br;
      } catch (_) {}

      // (E) PTT 股版＋台灣財經社群多空聲量（否定反轉＋台股反話＋噓爆極性＋貝氏平滑＋淨化熱門標籤）
      try {
        const pttHtml = (fMap.ptt && fMap.ptt.text) || "";
        const prevM = pttHtml.match(/href="(\/bbs\/Stock\/index\d+\.html)"[^>]*>&lsaquo; 上頁/);
        let allPttHtml = pttHtml;
        if (prevM && usedSubreqs < 47) {
          const p2 = await _fetchSafe("https://www.ptt.cc" + prevM[1], { headers: { "User-Agent": "Mozilla/5.0", Cookie: "over18=1" } }, 5000);
          usedSubreqs++;
          if (p2.ok && p2.text) allPttHtml += "\n" + p2.text;
        }
        const pttItems = [];
        allPttHtml.split('<div class="r-ent">').slice(1).forEach((blk) => {
          const tm = blk.match(/<div class="title">[\s\S]*?<a[^>]*>([^<]+)<\/a>/);
          if (!tm) return;
          const title = tm[1].trim();
          if (/^\[公告\]/.test(title)) return;
          const nrecM = blk.match(/<div class="nrec">[^<]*<span[^>]*>([^<]+)<\/span>/);
          pttItems.push({ title, nrec: nrecM ? nrecM[1].trim() : "" });
        });
        if (!pttItems.length && usedSubreqs < 47) {
          const atomRes = await _fetchSafe("https://www.ptt.cc/atom/stock.xml", { headers: { "User-Agent": "Mozilla/5.0" } }, 4000);
          usedSubreqs++;
          if (atomRes.ok && atomRes.text) {
            atomRes.text.split("<entry>").slice(1, 35).forEach((ent) => {
              const tm = ent.match(/<title[^>]*>([\s\S]*?)<\/title>/);
              if (!tm) return;
              const title = tm[1].replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").trim();
              if (title && !/^\[公告\]/.test(title)) pttItems.push({ title, nrec: "" });
            });
          }
        }
        const socialItems = [];
        try {
          const socXml = (fMap.socialRss && fMap.socialRss.text) || "";
          socXml.split("<item>").slice(1, 20).forEach((blk) => {
            const titleM = blk.match(/<title>([\s\S]*?)<\/title>/);
            if (!titleM) return;
            const title = titleM[1].replace(/<!\[CDATA\[|\]\]>/g, "").replace(/\s*-\s*[^-]+$/, "").trim();
            if (title) socialItems.push({ title });
          });
        } catch (_) {}

        const socialRes = _analyzeTwSocialSentiment(pttItems, socialItems);
        Object.assign(sentiment, socialRes);

        // v4.8：Stocktwits 美股散戶多空比（NVDA / TSM）
        try {
          const stOut = [];
          [["NVDA", fMap.stNvda], ["TSM", fMap.stTsm]].forEach(([sym, res]) => {
            if (!res || !res.ok || !res.text) return;
            const sj = JSON.parse(res.text);
            const msgs = Array.isArray(sj.messages) ? sj.messages : [];
            let bull = 0, bear = 0;
            msgs.forEach((m) => {
              const b = m && m.entities && m.entities.sentiment && m.entities.sentiment.basic;
              if (b === "Bullish") bull++;
              else if (b === "Bearish") bear++;
            });
            const labeled = bull + bear;
            if (labeled > 0) {
              stOut.push({ sym, bullPct: Math.round((bull / labeled) * 100), bull, bear, total: msgs.length });
            }
          });
          if (stOut.length) sentiment.stocktwits = stOut;
        } catch (_) {}

        // v4.8：Reddit 美股散戶熱議排行（ApeWisdom）
        try {
          const apeTxt = (fMap.apeReddit && fMap.apeReddit.ok && fMap.apeReddit.text) || "";
          if (apeTxt) {
            const aj = JSON.parse(apeTxt);
            const rows = Array.isArray(aj.results) ? aj.results : [];
            const top5 = rows.slice(0, 5).map((r) => ({
              rank: parseInt(r.rank, 10) || 0,
              ticker: String(r.ticker || "").trim(),
              mentions: parseInt(r.mentions, 10) || 0
            })).filter((r) => r.ticker);
            if (top5.length) sentiment.redditTop = top5;
          }
        } catch (_) {}
      } catch (_) {}

      // (F) CNN 恐懼貪婪指數（含昨日／1週／1月歷史對比）
      try {
        const fg = JSON.parse((fMap.cnn && fMap.cnn.text) || "{}").fear_and_greed;
        if (fg && typeof fg.score === "number") {
          sentiment.cnnScore = Math.round(fg.score);
          const rMap = { "extreme fear": "極度恐懼", fear: "恐懼", neutral: "中性", greed: "貪婪", "extreme greed": "極度貪婪" };
          sentiment.cnnLabel = rMap[String(fg.rating || "").toLowerCase()] || fg.rating || "";
          if (typeof fg.previous_close === "number") {
            sentiment.cnnPrevClose = Math.round(fg.previous_close);
            sentiment.cnnDelta1d = +(fg.score - fg.previous_close).toFixed(1);
          }
          if (typeof fg.previous_1_week === "number") {
            sentiment.cnnPrev1w = Math.round(fg.previous_1_week);
            sentiment.cnnDelta1w = +(fg.score - fg.previous_1_week).toFixed(1);
          }
          if (typeof fg.previous_1_month === "number") {
            sentiment.cnnPrev1m = Math.round(fg.previous_1_month);
          }
        }
      } catch (_) {}

      // (F2) 24/7 Crypto 恐懼貪婪指數（免費穩定全球風險偏好溫度計）
      try {
        const cfgJ = JSON.parse((fMap.cryptoFg && fMap.cryptoFg.ok && fMap.cryptoFg.text) || "{}");
        const cArr = Array.isArray(cfgJ.data) ? cfgJ.data : [];
        if (cArr.length) {
          const cur = parseInt(cArr[0].value, 10);
          if (!isNaN(cur) && cur >= 0 && cur <= 100) {
            sentiment.cryptoScore = cur;
            const cMap = { "extreme fear": "極度恐懼", fear: "恐懼", neutral: "中性", greed: "貪婪", "extreme greed": "極度貪婪" };
            sentiment.cryptoLabel = cMap[String(cArr[0].value_classification || "").toLowerCase()] || String(cArr[0].value_classification || "");
            if (cArr.length >= 2) {
              const prev1 = parseInt(cArr[1].value, 10);
              if (!isNaN(prev1)) sentiment.cryptoDelta1d = cur - prev1;
            }
            if (cArr.length >= 7) {
              const prev7 = parseInt(cArr[6].value, 10);
              if (!isNaN(prev7)) sentiment.cryptoDelta7d = cur - prev7;
            }
          }
        }
      } catch (_) {}

      // (F3) 台股綜合市場情緒溫度計 (0-100) ＋ 籌碼情緒背離警示
      try {
        const comp = _computeCompositeSentiment(sentiment, chips, q);
        if (comp) sentiment.composite = comp;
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
      // (J) v4.23：重要經濟數據行事曆自動抓取（Forex Factory 本週＋下週高影響力美國經濟指標）
      try {
        const rawCal = [];
        if (fMap.tvCal && fMap.tvCal.ok && fMap.tvCal.text) {
          const tvObj = JSON.parse(fMap.tvCal.text);
          if (tvObj && Array.isArray(tvObj.result)) rawCal.push(..._normalizeTradingViewCalendar(tvObj.result));
        }
        if (fMap.ffCalThis && fMap.ffCalThis.ok && fMap.ffCalThis.text) {
          const a1 = JSON.parse(fMap.ffCalThis.text);
          if (Array.isArray(a1)) rawCal.push(...a1);
        }
        if (fMap.ffCalNext && fMap.ffCalNext.ok && fMap.ffCalNext.text) {
          const a2 = JSON.parse(fMap.ffCalNext.text);
          if (Array.isArray(a2)) rawCal.push(...a2);
        }
        if (rawCal.length) calendar = _parseEconomicCalendar(rawCal);
      } catch (_) {}
    } catch (_) {}
  }

  // v4.65：自動補齊個股與 ETF 中文名稱（優先讀記憶體／全市場收盤總表快取，0 額外外部請求）
  try {
    const qKeys = Object.keys(q || {});
    if (qKeys.length > 0) {
      const hasTwKey = qKeys.some((k) => /^[0-9]{4,6}[A-Z]?$/.test(k));
      let twNames = (hasTwKey && !bypassCache) ? _memGet("v12:tw_name_map") : null;
      if (hasTwKey && !twNames) {
        let rawSnap = await _edgeCacheGet("v12:tw_all_daily", bypassCache);
        if (!rawSnap && env && env.STOCK_KV) {
          try { rawSnap = await env.STOCK_KV.get("tw_all_daily_snap"); } catch (_) {}
        }
        if (rawSnap) {
          try {
            const parsedSnap = JSON.parse(rawSnap);
            if (parsedSnap && parsedSnap.stocks) {
              const nm = {};
              Object.entries(parsedSnap.stocks).forEach(([code, row]) => {
                if (Array.isArray(row) && row[0]) nm[code] = String(row[0]).trim();
              });
              twNames = nm;
              _memSet("v12:tw_name_map", nm, 21600000);
            }
          } catch (_) {}
        }
      }
      const US_NAMES = {
        NVDA: "NVIDIA 輝達", TSM: "台積電 ADR", AAPL: "Apple 蘋果", MSFT: "Microsoft 微軟",
        AMZN: "Amazon 亞馬遜", GOOGL: "Alphabet", META: "Meta Platforms", TSLA: "Tesla 特斯拉",
        AMD: "AMD 超微", AVGO: "Broadcom 博通", NFLX: "Netflix", PLTR: "Palantir",
        INTC: "Intel 英特爾", MU: "Micron 美光", ARM: "Arm Holdings", QQQ: "Nasdaq 100 ETF",
        SPY: "S&P 500 ETF", VOO: "Vanguard S&P 500", SOXX: "費城半導體 ETF", SMH: "VanEck 半導體 ETF"
      };
      qKeys.forEach((k) => {
        const item = q[k];
        if (!item || typeof item !== "object" || item.name) return;
        const cleanK = String(k).replace(/\.TW$/i, "").toUpperCase();
        if (twNames && twNames[cleanK]) item.name = twNames[cleanK];
        else if (US_NAMES[cleanK]) item.name = US_NAMES[cleanK];
      });
    }
  } catch (_) {}

  const outMain = JSON.stringify({ quotes: q, chips, tech, news, sentiment, calendar });
  if (Object.keys(q).length > 0 || Object.keys(chips).length > 0) {
    if (mode === "full") _edgeCachePut(ckMain, outMain, 180, ctx);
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
  if (!mode && !params.get("lane") && !params.get("tw") && !params.get("us")) {
    return _jsonResponse({
      ok: true,
      service: "每日股市&ETF Cloudflare Worker v5.03",
      status: "ready",
      taipeiDate: _fmtYmdUtc(new Date(Date.now() + 8 * 3600000)),
      kvBound: !!(env && env.STOCK_KV),
      fugleEnabled: !!(env && env.FUGLE_API_KEY),
      finnhubEnabled: !!(env && env.FINNHUB_API_KEY),
      quotes: {}
    });
  }


  // Mode: sim_quotes (v5.00) -> 模擬倉盤中即時報價（TWSE/TPEx MIS 單次批次，5秒邊緣快取）
  if (mode === "sim_quotes") {
    const rawSyms = String(params.get("syms") || "").trim();
    if (!rawSyms) return _jsonResponse({ ok: true, ts: Date.now(), quotes: {} });
    const parts = rawSyms.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 60);
    const channels = [];
    const seen = new Set();
    for (const p of parts) {
      const [symRaw, mktRaw] = p.split(":");
      const sym = String(symRaw || "").trim();
      if (!sym || !/^[0-9A-Za-z]{2,8}$/.test(sym) || seen.has(sym)) continue;
      seen.add(sym);
      const pref = mktRaw === "otc" ? "otc" : "tse";
      channels.push(`${pref}_${sym}.tw`);
    }
    if (!channels.length) return _jsonResponse({ ok: true, ts: Date.now(), quotes: {} });
    const cacheKey = `v500_simq_${channels.join("|").slice(0, 180)}`;
    const hit = await _edgeCacheGet(cacheKey, bypassCache);
    if (hit) return _jsonResponse(hit);

    const parseNum = (v) => {
      if (v === null || v === undefined || v === "" || v === "-") return null;
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
    };
    const firstBook = (s) => {
      if (!s) return null;
      for (const tok of String(s).split("_")) {
        const n = parseNum(tok.trim());
        if (n !== null) return n;
      }
      return null;
    };

    const quotes = {};
    for (let i = 0; i < channels.length; i += 45) {
      const chunk = channels.slice(i, i + 45);
      try {
        const misUrl = `https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=${encodeURIComponent(chunk.join("|"))}&json=1&delay=0`;
        const resp = await fetch(misUrl, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            "Referer": "https://mis.twse.com.tw/stock/fibest.jsp",
          },
          signal: AbortSignal.timeout(6000),
        });
        if (resp.ok) {
          const j = await resp.json();
          for (const row of (j.msgArray || [])) {
            const c = String(row.c || "").trim();
            if (!c) continue;
            const last = parseNum(row.z);
            const prevClose = parseNum(row.y);
            const ask1 = firstBook(row.a);
            const bid1 = firstBook(row.b);
            const refP = last || ask1 || bid1 || prevClose;
            const chgPct = (refP && prevClose) ? Math.round(((refP - prevClose) / prevClose) * 10000) / 100 : null;
            quotes[c] = {
              last,
              ask1,
              bid1,
              vol: parseNum(row.v) || 0,
              prevClose,
              chgPct,
              limitUp: parseNum(row.u),
              limitDown: parseNum(row.w),
              time: row.t || "",
            };
          }
        }
      } catch (_) {}
    }
    const payload = { ok: true, ts: Date.now(), count: Object.keys(quotes).length, quotes };
    await _edgeCachePut(cacheKey, payload, 5);
    return _jsonResponse(payload);
  }


  // Mode: pos2_daytrade (v5.03) -> 正2 高勝率當沖戰情引擎（5分K VWAP × ORB × EMA/KD/RSI × 折溢價防呆 × 台指期領先 × 近5日回測）
  if (mode === "pos2_daytrade") {
    const rawSyms = String(params.get("syms") || "").trim();
    const reqSyms = rawSyms
      ? _sanitizePos2DtSyms(rawSyms.split(","))
      : POS2_DT_UNIVERSE.map((x) => x.sym);
    const data = await _computePos2DayTradeAll(env, ctx, { syms: reqSyms, bypassCache });
    return _jsonResponse(data);
  }

  // Mode: valuation (v5.10) -> 任意台股個股／ETF 即時三維共振雙軌估值（Yahoo 2年日K ＋ 5年真實歷史 PE/PB 分位數河流 ＋ 2年對數回歸通道）
  if (mode === "valuation") {
    const rawSym = String(params.get("sym") || "").trim().toUpperCase().replace(/\.(TW|TWO)$/i, "");
    if (!rawSym || !/^[0-9A-Z]{4,6}$/.test(rawSym)) {
      return _jsonResponse({ ok: false, error: "invalid_symbol", message: "請輸入正確的台股代碼（例如 2330、3017、00663L）" }, 400);
    }
    const cacheKey = `v511_valuation_${rawSym}`;
    const hit = await _edgeCacheGet(cacheKey, bypassCache);
    if (hit) return _jsonResponse(hit);

    const r2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);
    const fmtTwDate = (sec) => {
      const p = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit",
      }).formatToParts(new Date(sec * 1000));
      return `${p.find((x) => x.type === "year").value}-${p.find((x) => x.type === "month").value}-${p.find((x) => x.type === "day").value}`;
    };
    const fmtRocDate = (s) => {
      const str = String(s || "").trim();
      if (str.length === 7) return `${Number(str.slice(0, 3)) + 1911}-${str.slice(3, 5)}-${str.slice(5, 7)}`;
      if (str.length === 8) return `${str.slice(0, 4)}-${str.slice(4, 6)}-${str.slice(6, 8)}`;
      return str;
    };
    const quantile = (sorted, qv) => {
      if (!sorted.length) return null;
      const pos = (sorted.length - 1) * qv;
      const lo = Math.floor(pos), hi = Math.ceil(pos);
      return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
    };
    const pctRank = (sorted, val) => {
      if (!sorted.length || !Number.isFinite(val)) return null;
      let below = 0;
      for (const x of sorted) if (x <= val) below++;
      return Math.round((below / sorted.length) * 100);
    };

    // 1. Fetch 2y daily OHLC (try .TW then .TWO)
    let chartRes = null, usedSuffix = ".TW";
    for (const sfx of [".TW", ".TWO"]) {
      try {
        const yUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(rawSym + sfx)}?range=2y&interval=1d`;
        const yr = await _fetchSafe(yUrl, { headers: BASE_HEADERS }, 9000);
        if (yr.ok && yr.text) {
          const yj = JSON.parse(yr.text);
          const res0 = yj?.chart?.result?.[0];
          const closes = (res0?.indicators?.quote?.[0]?.close || []).filter((x) => typeof x === "number" && x > 0);
          if (closes.length >= 30) {
            chartRes = res0;
            usedSuffix = sfx;
            break;
          }
        }
      } catch (_) {}
    }
    if (!chartRes) {
      return _jsonResponse({ ok: false, error: "not_found", message: `找不到代碼 ${rawSym} 的日K線資料，請確認代碼是否正確` }, 404);
    }

    const q = chartRes.indicators?.quote?.[0] || {};
    const ts = chartRes.timestamp || [];
    const rows = [];
    for (let i = 0; i < ts.length; i++) {
      if (q.close?.[i] > 0 && q.high?.[i] > 0 && q.low?.[i] > 0 && q.open?.[i] > 0) {
        rows.push({
          d: fmtTwDate(ts[i]),
          o: r2(q.open[i]), h: r2(q.high[i]), l: r2(q.low[i]), c: r2(q.close[i]),
        });
      }
    }
    if (rows.length < 30) {
      return _jsonResponse({ ok: false, error: "insufficient_history", message: `${rawSym} 歷史交易日不足 30 日` }, 404);
    }

    // 2. Fetch official TWSE/TPEx PE/PB table (6h edge cache)
    const fetchFundMap = async () => {
      const fk = "v499b_tw_pepb_map";
      const cached = await _edgeCacheGet(fk, false);
      if (cached) {
        try { return JSON.parse(cached); } catch (_) {}
      }
      const map = {};
      try {
        const [rTwse, rTpex, rTwseAll, rTpexAll] = await Promise.all([
          _fetchSafe("https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL", { headers: BASE_HEADERS }, 10000),
          _fetchSafe("https://www.tpex.org.tw/openapi/v1/tpex_mainboard_peratio_analysis", { headers: BASE_HEADERS }, 10000),
          _fetchSafe("https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL", { headers: BASE_HEADERS }, 10000),
          _fetchSafe("https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes", { headers: BASE_HEADERS }, 10000),
        ]);
        if (rTwse.ok && rTwse.text) {
          const arr = JSON.parse(rTwse.text);
          for (const x of Array.isArray(arr) ? arr : []) {
            const c = String(x.Code || "").trim().toUpperCase();
            if (!c) continue;
            map[c] = {
              name: String(x.Name || c).trim(),
              market: "上市",
              date: fmtRocDate(x.Date),
              pe: Number(x.PEratio) > 0 ? r2(Number(x.PEratio)) : null,
              pb: Number(x.PBratio) > 0 ? r2(Number(x.PBratio)) : null,
              divYieldPct: Number(x.DividendYield) >= 0 && x.DividendYield !== "" ? r2(Number(x.DividendYield)) : null,
            };
          }
        }
        if (rTpex.ok && rTpex.text) {
          const arr = JSON.parse(rTpex.text);
          for (const x of Array.isArray(arr) ? arr : []) {
            const c = String(x.SecuritiesCompanyCode || "").trim().toUpperCase();
            if (!c || map[c]) continue;
            map[c] = {
              name: String(x.CompanyName || c).trim(),
              market: "上櫃",
              date: fmtRocDate(x.Date),
              pe: Number(x.PriceEarningRatio) > 0 ? r2(Number(x.PriceEarningRatio)) : null,
              pb: Number(x.PriceBookRatio) > 0 ? r2(Number(x.PriceBookRatio)) : null,
              divYieldPct: Number(x.YieldRatio) >= 0 && x.YieldRatio !== "" ? r2(Number(x.YieldRatio)) : null,
            };
          }
        }
        if (rTwseAll.ok && rTwseAll.text) {
          const arr = JSON.parse(rTwseAll.text);
          for (const x of Array.isArray(arr) ? arr : []) {
            const c = String(x.Code || "").trim().toUpperCase();
            const nm = String(x.Name || "").trim();
            if (!c || !nm) continue;
            if (!map[c]) map[c] = { name: nm, market: "上市", date: fmtRocDate(x.Date), pe: null, pb: null, divYieldPct: null };
            else if (!map[c].name || map[c].name === c) map[c].name = nm;
          }
        }
        if (rTpexAll.ok && rTpexAll.text) {
          const arr = JSON.parse(rTpexAll.text);
          for (const x of Array.isArray(arr) ? arr : []) {
            const c = String(x.SecuritiesCompanyCode || "").trim().toUpperCase();
            const nm = String(x.CompanyName || "").trim();
            if (!c || !nm) continue;
            if (!map[c]) map[c] = { name: nm, market: "上櫃", date: fmtRocDate(x.Date), pe: null, pb: null, divYieldPct: null };
            else if (!map[c].name || map[c].name === c) map[c].name = nm;
          }
        }
      } catch (_) {}
      if (Object.keys(map).length > 500) {
        _edgeCachePut(fk, JSON.stringify(map), 21600, ctx);
      }
      return map;
    };

    const fetchBrokerConsensus = async (sym) => {
      if (/^00/.test(sym)) return null;
      try {
        const body = JSON.stringify({
          symbols: { tickers: [`TWSE:${sym}`, `TPEX:${sym}`] },
          columns: ["price_target_median", "price_target_average", "price_target_high", "price_target_low"]
        });
        const rTv = await _fetchSafe("https://scanner.tradingview.com/taiwan/scan", {
          method: "POST",
          headers: { ...BASE_HEADERS, "Content-Type": "application/json" },
          body
        }, 4500);
        if (rTv.ok && rTv.text) {
          const j = JSON.parse(rTv.text);
          const rowsTv = Array.isArray(j.data) ? j.data : [];
          for (const row of rowsTv) {
            const d = Array.isArray(row.d) ? row.d : [];
            const med = Number(d[0]);
            const avg = Number(d[1]);
            const hi = Number(d[2]);
            const lo = Number(d[3]);
            if (med > 0 || avg > 0) {
              const targetMed = med > 0 ? r2(med) : r2(avg);
              return {
                median: targetMed,
                mean: avg > 0 ? r2(avg) : targetMed,
                high: hi > 0 ? r2(hi) : null,
                low: lo > 0 ? r2(lo) : null,
                source: "券商分析師共識 (TradingView)"
              };
            }
          }
        }
      } catch (_) {}
      return null;
    };

    const fetchHistPer = async (sym) => {
      if (/^00/.test(sym)) return null;
      const hk = `v510_hist_per_${sym}`;
      const hitMem = _memGet(hk);
      if (hitMem !== null) return hitMem;
      if (env && env.STOCK_KV) {
        try {
          const hitKv = await env.STOCK_KV.get(hk);
          if (hitKv) {
            const parsed = JSON.parse(hitKv);
            _memSet(hk, parsed, 21600000);
            return parsed;
          }
        } catch (_) {}
      }
      try {
        const start5y = new Date(Date.now() - 1825 * 86400000).toISOString().slice(0, 10);
        const rFm = await _fetchSafe(
          `https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockPER&data_id=${encodeURIComponent(sym)}&start_date=${start5y}`,
          { headers: BASE_HEADERS },
          5500
        );
        if (rFm.ok && rFm.text) {
          const fj = JSON.parse(rFm.text);
          const arr = Array.isArray(fj.data) ? fj.data : [];
          const pers = arr.map((x) => Number(x.PER)).filter((v) => Number.isFinite(v) && v > 0 && v < 200).sort((a, b) => a - b);
          const pbrs = arr.map((x) => Number(x.PBR)).filter((v) => Number.isFinite(v) && v > 0 && v < 50).sort((a, b) => a - b);
          const resObj = {
            peQ: pers.length >= 30 ? [quantile(pers, 0.15), quantile(pers, 0.40), quantile(pers, 0.65), quantile(pers, 0.85)].map((v) => r2(v)) : null,
            pbQ: pbrs.length >= 30 ? [quantile(pbrs, 0.15), quantile(pbrs, 0.40), quantile(pbrs, 0.65), quantile(pbrs, 0.85)].map((v) => r2(v)) : null,
            peSample: pers,
            pbSample: pbrs,
            years: arr.length ? Math.max(1, Math.round(arr.length / 240)) : 0,
          };
          const compact = {
            peQ: resObj.peQ,
            pbQ: resObj.pbQ,
            peCount: pers.length,
            pbCount: pbrs.length,
            // Store decile breakpoints (0..100 step 5) for fast percentile rank without bloating KV
            peGrid: pers.length >= 30 ? Array.from({ length: 21 }, (_, idx) => r2(quantile(pers, idx / 20))) : null,
            pbGrid: pbrs.length >= 30 ? Array.from({ length: 21 }, (_, idx) => r2(quantile(pbrs, idx / 20))) : null,
            years: resObj.years,
          };
          _memSet(hk, compact, 21600000);
          if (env && env.STOCK_KV) {
            try { await env.STOCK_KV.put(hk, JSON.stringify(compact), { expirationTtl: 604800 }); } catch (_) {}
          }
          return compact;
        }
      } catch (_) {}
      return null;
    };

    const [fundMap, brokerRaw, histPer] = await Promise.all([fetchFundMap(), fetchBrokerConsensus(rawSym), fetchHistPer(rawSym)]);
    const fRec = fundMap[rawSym] || null;
    const isEtf = /^00/.test(rawSym);
    const metaName = fRec?.name || chartRes.meta?.shortName || rawSym;
    const marketLabel = fRec?.market || (usedSuffix === ".TWO" ? "上櫃" : "上市");

    const n = rows.length;
    const last = rows[n - 1];
    const closes = rows.map((r) => r.c);
    const smaAt = (idx, k) => {
      const st = Math.max(0, idx - k + 1);
      let s = 0;
      for (let i = st; i <= idx; i++) s += rows[i].c;
      return s / (idx - st + 1);
    };
    const stdAt = (idx, k) => {
      const m = smaAt(idx, k);
      const st = Math.max(0, idx - k + 1);
      let s = 0;
      for (let i = st; i <= idx; i++) s += (rows[i].c - m) ** 2;
      return Math.sqrt(s / (idx - st + 1));
    };

    const ma5 = r2(smaAt(n - 1, 5));
    const ma20 = r2(smaAt(n - 1, 20));
    const ma60 = r2(smaAt(n - 1, Math.min(60, n)));
    const ma120 = r2(smaAt(n - 1, Math.min(120, n)));
    const ma240 = r2(smaAt(n - 1, Math.min(240, n)));
    const sd20 = stdAt(n - 1, 20);
    const bbUpper = r2(ma20 + 2 * sd20);
    const bbLower = r2(Math.max(0.01, ma20 - 2 * sd20));

    let atrSum = 0;
    const atrLen = Math.min(14, n - 1);
    for (let i = n - atrLen; i < n; i++) {
      const pc = rows[i - 1].c;
      atrSum += Math.max(rows[i].h - rows[i].l, Math.abs(rows[i].h - pc), Math.abs(rows[i].l - pc));
    }
    const atr14 = r2(atrSum / atrLen);

    // 60-day daily log-return volatility cone
    const retWin = Math.min(60, n - 1);
    const logRets = [];
    for (let i = n - retWin; i < n; i++) {
      if (rows[i - 1].c > 0 && rows[i].c > 0) logRets.push(Math.log(rows[i].c / rows[i - 1].c));
    }
    const retMean = logRets.length ? logRets.reduce((a, b) => a + b, 0) / logRets.length : 0;
    const sigmaD = logRets.length > 5
      ? Math.sqrt(logRets.reduce((a, r) => a + (r - retMean) ** 2, 0) / logRets.length)
      : (atr14 / Math.max(0.01, last.c)) * 0.7;

    // 2-Year Log-Linear Regression Channel (樂活五線譜原理)
    let regLong = null;
    if (n >= 30) {
      let sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (let i = 0; i < n; i++) {
        const y = Math.log(closes[i]);
        sx += i; sy += y; sxx += i * i; sxy += i * y;
      }
      const denom = n * sxx - sx * sx;
      const rawB = denom > 0 ? (n * sxy - sx * sy) / denom : 0;
      const a = (sy - rawB * sx) / n;
      let resSq = 0;
      for (let i = 0; i < n; i++) {
        const err = Math.log(closes[i]) - (a + rawB * i);
        resSq += err * err;
      }
      const regSigma = Math.max(0.08, Math.min(0.35, Math.sqrt(resSq / n)));
      const clampedB = Math.max(-0.20 / 240, Math.min(0.28 / 240, rawB));
      const yBase = (a + rawB * (n - 1)) * 0.5 + Math.log(closes[n - 1]) * 0.5;
      regLong = {
        annualSlopePct: r2(clampedB * 240 * 100),
        bear: Math.max(0.01, Math.min(closes[n - 1] * 0.88, Math.exp(yBase - 1.5 * regSigma))),
        mid: Math.max(0.01, Math.exp(yBase + clampedB * 108)),
        bull: Math.max(0.01, Math.exp(yBase + clampedB * 180 + 1.25 * regSigma)),
      };
    }

    const ensureMono = (b, m, u, gap = 0.02, maxBear = null) => {
      const mm = Math.max(0.01, m);
      let bb = Math.max(0.01, Math.min(b, mm * (1 - gap)));
      if (maxBear != null && Number.isFinite(maxBear)) bb = Math.max(0.01, Math.min(bb, maxBear));
      return { bear: r2(bb), mid: r2(mm), bull: r2(Math.max(u, mm * (1 + gap))) };
    };

    const s60 = rows.slice(-Math.min(60, n));
    const hi60 = Math.max(...s60.map((x) => x.h));
    const lo60 = Math.min(...s60.map((x) => x.l));
    const span60 = Math.max(0.01, hi60 - lo60);
    const s250 = rows.slice(-Math.min(250, n));
    const hi250 = r2(Math.max(...s250.map((x) => x.h)));
    const lo250 = r2(Math.min(...s250.map((x) => x.l)));
    const dd52wPct = hi250 > 0 ? r2(Math.max(0, ((hi250 - last.c) / hi250) * 100)) : 0;

    // Short-term (1-2w, T=10): Dynamic mean-reversion + Volatility Cone + Bollinger/ATR
    const cone10 = last.c * sigmaD * Math.sqrt(10);
    const shortMidRaw = last.c * 0.65 + ma20 * 0.35;
    const shortBearRaw = Math.max(0.01, Math.min(bbLower, shortMidRaw - Math.max(1.15 * cone10, 1.8 * atr14)));
    const shortBullRaw = Math.max(bbUpper, shortMidRaw + Math.max(1.15 * cone10, 2.0 * atr14));
    const shortH = ensureMono(shortBearRaw, shortMidRaw, shortBullRaw, 0.015);

    // Official PE / PB Historical Quantile River (Real 5Y P15/P40/P65/P85 via FinMind, fallback only for brand-new IPOs)
    const pe = (!isEtf && fRec?.pe > 0 && fRec.pe < 300) ? fRec.pe : null;
    const pb = (!isEtf && fRec?.pb > 0 && fRec.pb < 50) ? fRec.pb : null;
    const impliedEps = pe ? r2(last.c / pe) : null;
    const impliedBvps = pb ? r2(last.c / pb) : null;
    const impliedRoePct = (pe && pb) ? r2((pb / pe) * 100) : null;

    const gridPctRank = (grid, val) => {
      if (!Array.isArray(grid) || !grid.length || !Number.isFinite(val)) return null;
      let idx = 0;
      while (idx < grid.length && grid[idx] <= val) idx++;
      return Math.min(99, Math.max(1, Math.round((idx / grid.length) * 100)));
    };

    let peBands = null;
    const peIsHist = Boolean(histPer && Array.isArray(histPer.peQ) && histPer.peQ.length === 4);
    const pePercentile = (pe && peIsHist) ? gridPctRank(histPer.peGrid, pe) : null;
    if (impliedEps && impliedEps > 0) {
      let m1, m2, m3, m4;
      if (peIsHist) {
        [m1, m2, m3, m4] = histPer.peQ.map((v) => Math.max(4, r2(v)));
        if (m2 <= m1) m2 = r2(m1 * 1.15);
        if (m3 <= m2) m3 = r2(m2 * 1.15);
        if (m4 <= m3) m4 = r2(m3 * 1.15);
      } else {
        m1 = Math.max(6, Math.round(pe * 0.78));
        m2 = Math.max(m1 + 2, Math.round(pe * 0.96));
        m3 = Math.max(m2 + 2, Math.round(pe * 1.12));
        m4 = Math.max(m3 + 2, Math.round(pe * 1.30));
      }
      peBands = {
        isHistorical: peIsHist,
        years: peIsHist ? histPer.years : 0,
        levels: [
          { label: `PE ${m1}x`, mult: m1, val: r2(impliedEps * m1) },
          { label: `PE ${m2}x`, mult: m2, val: r2(impliedEps * m2) },
          { label: `PE ${m3}x`, mult: m3, val: r2(impliedEps * m3) },
          { label: `PE ${m4}x`, mult: m4, val: r2(impliedEps * m4) },
        ],
        fwd12mBear: r2(impliedEps * m1),
        fwd12mMid: r2(impliedEps * 1.06 * ((m2 + m3) / 2)),
        fwd12mBull: r2(impliedEps * 1.06 * m4),
      };
    }

    let pbBands = null;
    const pbIsHist = Boolean(histPer && Array.isArray(histPer.pbQ) && histPer.pbQ.length === 4);
    const pbPercentile = (pb && pbIsHist) ? gridPctRank(histPer.pbGrid, pb) : null;
    if (impliedBvps && impliedBvps > 0) {
      let b1, b2, b3, b4;
      if (pbIsHist) {
        [b1, b2, b3, b4] = histPer.pbQ.map((v) => Math.max(0.4, r2(v)));
        if (b2 <= b1) b2 = r2(b1 + 0.2);
        if (b3 <= b2) b3 = r2(b2 + 0.2);
        if (b4 <= b3) b4 = r2(b3 + 0.2);
      } else {
        b1 = Math.max(0.6, Math.round(pb * 7.5) / 10);
        b2 = Math.max(b1 + 0.2, Math.round(pb * 9.5) / 10);
        b3 = Math.max(b2 + 0.2, Math.round(pb * 11.5) / 10);
        b4 = Math.max(b3 + 0.2, Math.round(pb * 13.5) / 10);
      }
      pbBands = {
        isHistorical: pbIsHist,
        years: pbIsHist ? histPer.years : 0,
        levels: [
          { label: `PB ${b1.toFixed(1)}x`, mult: b1, val: r2(impliedBvps * b1) },
          { label: `PB ${b2.toFixed(1)}x`, mult: b2, val: r2(impliedBvps * b2) },
          { label: `PB ${b3.toFixed(1)}x`, mult: b3, val: r2(impliedBvps * b3) },
          { label: `PB ${b4.toFixed(1)}x`, mult: b4, val: r2(impliedBvps * b4) },
        ],
        fwd12mBear: r2(impliedBvps * b1),
        fwd12mMid: r2(impliedBvps * ((b2 + b3) / 2)),
        fwd12mBull: r2(impliedBvps * b4),
      };
    }

    // Medium-term (1-3m, T=45): Smooth MA60 momentum blend (no cliff) + Fib + Vol Cone + Historical PE/PB anchor
    const fib382 = lo60 + span60 * 0.382;
    const fib500 = lo60 + span60 * 0.5;
    const fib618 = lo60 + span60 * 0.618;
    const alpha60 = Math.max(0, Math.min(1, ((last.c - ma60) / (ma60 * 0.14)) * 0.5 + 0.5));
    const techMedMid = (1 - alpha60) * fib382 + alpha60 * Math.max(ma60, last.c * 1.05);
    const techMedBull = (1 - alpha60) * ((fib500 + fib618) / 2) + alpha60 * (hi60 + span60 * 0.25);
    const cone45 = last.c * sigmaD * Math.sqrt(45);
    const techMedBear = Math.max(0.01, Math.min(lo60, last.c - 1.1 * cone45));

    const medFundMid = peBands ? ((peBands.levels[1].val + peBands.levels[2].val) / 2) : (pbBands ? pbBands.fwd12mMid : null);
    const medFundBull = peBands ? peBands.levels[3].val : (pbBands ? pbBands.fwd12mBull : null);
    const medFundBear = peBands ? peBands.levels[0].val : (pbBands ? pbBands.fwd12mBear : null);
    const medH = ensureMono(
      medFundBear ? (techMedBear * 0.75 + medFundBear * 0.25) : techMedBear,
      medFundMid  ? (techMedMid  * 0.70 + medFundMid  * 0.30) : techMedMid,
      medFundBull ? (techMedBull * 0.70 + medFundBull * 0.30) : techMedBull,
      0.03
    );

    // Long-term (6-12m): 2Y Log Regression Channel + Real Historical PE/PB Dual Track
    const techLongBear = regLong ? regLong.bear : ma240 * 0.82;
    const techLongMid = regLong ? regLong.mid : ma240 * 1.10;
    const techLongBull = regLong ? regLong.bull : ma240 * 1.30;

    let longBearRaw = techLongBear, longMidRaw = techLongMid, longBullRaw = techLongBull;
    if (peBands && pbBands) {
      longBearRaw = techLongBear * 0.35 + peBands.fwd12mBear * 0.45 + pbBands.fwd12mBear * 0.20;
      longMidRaw  = techLongMid  * 0.35 + peBands.fwd12mMid  * 0.45 + pbBands.fwd12mMid  * 0.20;
      longBullRaw = techLongBull * 0.35 + peBands.fwd12mBull * 0.45 + pbBands.fwd12mBull * 0.20;
    } else if (peBands) {
      longBearRaw = techLongBear * 0.45 + peBands.fwd12mBear * 0.55;
      longMidRaw  = techLongMid  * 0.45 + peBands.fwd12mMid  * 0.55;
      longBullRaw = techLongBull * 0.45 + peBands.fwd12mBull * 0.55;
    } else if (pbBands) {
      longBearRaw = techLongBear * 0.50 + pbBands.fwd12mBear * 0.50;
      longMidRaw  = techLongMid  * 0.50 + pbBands.fwd12mMid  * 0.50;
      longBullRaw = techLongBull * 0.50 + pbBands.fwd12mBull * 0.50;
    }
    const longH = ensureMono(longBearRaw, longMidRaw, longBullRaw, 0.05, last.c * 0.94);

    const ma240BiasPct = r2(((last.c - ma240) / ma240) * 100);
    let stance = "⚖️ 合理區間整理";
    if (pePercentile !== null && pePercentile >= 82) stance = `⚠️ 估值處近${histPer.years}年高檔 (P${pePercentile})`;
    else if (pePercentile !== null && pePercentile <= 25 && last.c < ma60) stance = `💎 歷史低估值觀察區 (P${pePercentile})`;
    else if (last.c > ma20 && last.c > ma60 && ma240BiasPct <= 30) stance = "🔥 多頭共振順風";
    else if (last.c > ma20 && ma240BiasPct > 30) stance = "⚠️ 多頭但正乖離偏高";
    else if (last.c < ma240) stance = "💎 跌破年線・價值觀察區";
    else if (last.c < ma20 && last.c < ma60) stance = "🛡️ 空方修正・防守觀察";

    const startIdx = Math.max(0, n - 90);
    const chartSeries = [];
    for (let i = startIdx; i < n; i++) {
      const m20 = r2(smaAt(i, 20));
      const sd = stdAt(i, 20);
      chartSeries.push({
        d: rows[i].d, o: rows[i].o, h: rows[i].h, l: rows[i].l, c: rows[i].c,
        ma20: m20,
        ma60: r2(smaAt(i, Math.min(60, i + 1))),
        ma240: r2(smaAt(i, Math.min(240, i + 1))),
        bbU: r2(m20 + 2 * sd),
        bbL: r2(Math.max(0.01, m20 - 2 * sd)),
      });
    }

    const longMethod = (peBands && pbBands)
      ? (peIsHist ? "2年對數回歸 × 歷史5年 PE/PB 雙軌" : "2年對數回歸 × 官方 PE/PB 雙軌")
      : (peBands ? "2年對數回歸 × 歷史 PE 軌" : (pbBands ? "2年對數回歸 × 歷史 PB 軌" : "2年對數回歸通道（樂活五線譜）"));

    const payload = {
      ok: true,
      sym: rawSym,
      name: metaName,
      market: marketLabel,
      isEtf,
      date: last.d,
      close: last.c,
      stance,
      technicals: {
        ma5, ma20, ma60, ma120, ma240, ma240BiasPct, atr14, bbUpper, bbLower, hi60, lo60,
        hi250, lo250, dd52wPct,
        logRegSlopePct: regLong ? regLong.annualSlopePct : null,
      },
      brokerConsensus: brokerRaw ? {
        ...brokerRaw,
        upsidePct: r2(((brokerRaw.median - last.c) / last.c) * 100),
      } : null,
      fundamental: (pe || pb) ? {
        date: fRec?.date || last.d,
        pe, pb,
        pePercentile,
        pbPercentile,
        histYears: (peIsHist || pbIsHist) ? histPer.years : 0,
        impliedRoePct,
        divYieldPct: fRec?.divYieldPct ?? null,
        impliedEps, impliedBvps,
        peBands, pbBands,
      } : null,
      horizons: {
        short:  { label: "短線 (1～2 週)", bear: shortH.bear, mid: shortH.mid, bull: shortH.bull, method: "均值回歸 × 波動率錐 × 布林/ATR" },
        medium: { label: "中線 (1～3 月)", bear: medH.bear,   mid: medH.mid,   bull: medH.bull,   method: (peBands || pbBands) ? "平滑季線動能 × 費波那契 × 估值錨" : "平滑季線動能 × 費波那契（純技術）" },
        long:   { label: "長線 (6～12 月)", bear: longH.bear,  mid: longH.mid,  bull: longH.bull,  method: longMethod },
      },
      chartSeries,
    };

    _edgeCachePut(cacheKey, JSON.stringify(payload), 600, ctx);
    return _jsonResponse(payload);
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

  // Lane: etf_detail -> 真實 ETF 詳情資料（Yahoo 2年歷史K線/配息 + 證交所 all_etf.txt + 證交所 T86 / 櫃買中心三大法人近10日，0 耗富果、0 KV 寫入）
  if (String(params.get("lane") || "").trim().toLowerCase() === "etf_detail" && params.get("code")) {
    const dCode = String(params.get("code") || "").trim().toUpperCase();
    const dMkt = String(params.get("market") || "").trim();
    if (!/^[A-Z0-9]{4,8}$/.test(dCode)) return _jsonResponse({ ok: false, error: "invalid_code" });
    const isOtc = dMkt === "上櫃" || dMkt.toUpperCase() === "OTC" || /B$/.test(dCode);
    const ckDet = "v12:etf_detail:" + dCode + ":" + (isOtc ? "OTC" : "TSE");
    const hitDet = await _edgeCacheGet(ckDet, bypassCache);
    if (hitDet) return _jsonResponse(hitDet);

    // 1. Yahoo Finance 2 年日線 + 真實配息紀錄
    const yCands = isOtc ? [dCode + ".TWO", dCode + ".TW"] : [dCode + ".TW", dCode + ".TWO"];
    let yJson = null;
    for (const yc of yCands) {
      const yRes = await _fetchSafe(
        "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(yc) + "?range=2y&interval=1d&events=div&_=" + Date.now(),
        { headers: BASE_HEADERS },
        5000
      );
      if (yRes.ok && yRes.text) {
        try {
          const pj = JSON.parse(yRes.text);
          if (pj && pj.chart && pj.chart.result && pj.chart.result[0] && (pj.chart.result[0].timestamp || []).length > 0) {
            yJson = pj.chart.result[0];
            break;
          }
        } catch (_) {}
      }
    }

    const priceHistory = [];
    let m1 = null, m3 = null, y1 = null, tr1m = null, tr3m = null, tr1y = null, latestClose = 0;
    let volAnn = null, sharpe = null, mdd1y = null, hi52w = null, lo52w = null, pos52wPct = null;
    const dividends = [];
    let trailing12mCash = 0, realYieldPct = null, avgFillDays = null, fillRatePct = null;
    if (yJson) {
      const tsArr = yJson.timestamp || [];
      const q0 = (yJson.indicators && yJson.indicators.quote && yJson.indicators.quote[0]) || {};
      const clsArr = q0.close || [];
      const hiArr = q0.high || [];
      const loArr = q0.low || [];
      const adjArr = ((yJson.indicators && yJson.indicators.adjclose && yJson.indicators.adjclose[0]) || {}).adjclose || [];
      const bars = [];
      for (let i = 0; i < tsArr.length; i++) {
        const c = Number(clsArr[i]);
        if (c > 0 && Number.isFinite(c)) {
          const h = Number(hiArr[i]) > 0 ? Number(hiArr[i]) : c;
          const l = Number(loArr[i]) > 0 ? Number(loArr[i]) : c;
          const adj = Number(adjArr[i]) > 0 ? Number(adjArr[i]) : c;
          const dt = new Date(tsArr[i] * 1000 + 8 * 3600000);
          const ds = dt.getUTCFullYear() + "-" + String(dt.getUTCMonth() + 1).padStart(2, "0") + "-" + String(dt.getUTCDate()).padStart(2, "0");
          bars.push({ date: ds, close: +c.toFixed(2), high: +h.toFixed(2), low: +l.toFixed(2), adj });
        }
      }
      if (bars.length) {
        latestClose = bars[bars.length - 1].close;
        bars.slice(-30).forEach((b) => priceHistory.push({ date: b.date, close: b.close }));
        const pctDiff = (field, daysBack) => {
          if (bars.length <= daysBack) return null;
          const prev = bars[bars.length - 1 - daysBack][field];
          const cur = bars[bars.length - 1][field];
          return prev > 0 ? +(((cur - prev) / prev) * 100).toFixed(2) : null;
        };
        m1 = pctDiff("close", 21);
        m3 = pctDiff("close", 63);
        y1 = pctDiff("close", Math.min(248, bars.length - 1));
        tr1m = pctDiff("adj", 21);
        tr3m = pctDiff("adj", 63);
        tr1y = pctDiff("adj", Math.min(248, bars.length - 1));

        // 1Y 風險量化指標（含息年化波動、夏普值、最大回撤、52週高低）
        const win = bars.slice(-Math.min(250, bars.length));
        let peakA = win[0].adj, mdd = 0, h52 = win[0].high, l52 = win[0].low;
        const dRets = [];
        for (let wi = 0; wi < win.length; wi++) {
          if (win[wi].high > h52) h52 = win[wi].high;
          if (win[wi].low < l52) l52 = win[wi].low;
          if (win[wi].adj > peakA) peakA = win[wi].adj;
          const dd = peakA > 0 ? ((peakA - win[wi].adj) / peakA) * 100 : 0;
          if (dd > mdd) mdd = dd;
          if (wi > 0 && win[wi - 1].adj > 0) dRets.push((win[wi].adj - win[wi - 1].adj) / win[wi - 1].adj);
        }
        hi52w = +h52.toFixed(2);
        lo52w = +l52.toFixed(2);
        mdd1y = +mdd.toFixed(2);
        pos52wPct = h52 > l52 ? +(((latestClose - l52) / (h52 - l52)) * 100).toFixed(1) : 50;
        if (dRets.length >= 20) {
          const mean = dRets.reduce((a, b) => a + b, 0) / dRets.length;
          const vari = dRets.reduce((a, r) => a + (r - mean) * (r - mean), 0) / (dRets.length - 1);
          const sd = Math.sqrt(vari);
          volAnn = +(sd * Math.sqrt(250) * 100).toFixed(2);
          sharpe = sd > 0 ? +((mean * 250 - 0.015) / (sd * Math.sqrt(250))).toFixed(2) : null;
        }
      }
      const divObj = ((yJson.events || {}).dividends) || {};
      const nowSec = Math.floor(Date.now() / 1000);
      const oneYrAgo = nowSec - 366 * 86400;
      Object.values(divObj).sort((a, b) => (b.date || 0) - (a.date || 0)).forEach((dv) => {
        const amt = Number(dv.amount);
        const dtSec = Number(dv.date);
        if (!(amt > 0) || !(dtSec > 0)) return;
        const dt = new Date(dtSec * 1000 + 8 * 3600000);
        const exDate = dt.getUTCFullYear() + "-" + String(dt.getUTCMonth() + 1).padStart(2, "0") + "-" + String(dt.getUTCDate()).padStart(2, "0");
        if (dtSec >= oneYrAgo) trailing12mCash += amt;
        // v5.11：真實填息天數（除息日後掃描盤中最高價 >= 除息前收盤價之交易日數）
        let fillDays = null, fillGapPct = null;
        const exIdx = bars.findIndex((b) => b.date >= exDate);
        if (exIdx > 0) {
          const targetPx = bars[exIdx - 1].close;
          for (let k = exIdx; k < bars.length; k++) {
            if (bars[k].high >= targetPx - 0.001) {
              fillDays = k - exIdx + 1;
              break;
            }
          }
          if (fillDays === null && targetPx > 0) {
            fillGapPct = +(((latestClose - targetPx) / targetPx) * 100).toFixed(2);
          }
        }
        dividends.push({
          exDate,
          payDate: "-",
          cash: +amt.toFixed(4),
          singleYield: latestClose > 0 ? +((amt / latestClose) * 100).toFixed(2) : 0,
          fillDays,
          ...(fillGapPct !== null ? { fillGapPct } : {})
        });
      });
      trailing12mCash = +trailing12mCash.toFixed(4);
      if (latestClose > 0 && trailing12mCash > 0) {
        realYieldPct = +((trailing12mCash / latestClose) * 100).toFixed(2);
      }
      const evalDivs = dividends.slice(0, 12);
      const filled = evalDivs.filter((d) => typeof d.fillDays === "number");
      if (evalDivs.length) fillRatePct = Math.round((filled.length / evalDivs.length) * 100);
      if (filled.length) avgFillDays = +(filled.reduce((s, d) => s + d.fillDays, 0) / filled.length).toFixed(1);
    }

    // 2. 證交所 all_etf.txt 官方最新淨值與發行規模（c=已發行受益權單位數, f=預估淨值, h=前日淨值, i=日期）
    let iopvMap = _memGet("twse:etf_iopv");
    if (!iopvMap && Date.now() >= _twseSkipUntil) {
      const rIopv = await _fetchSafe("https://mis.twse.com.tw/stock/data/all_etf.txt?_=" + Date.now(), { headers: TWSE_HEADERS }, 2500);
      if (rIopv.ok && rIopv.text) {
        try {
          const jIopv = JSON.parse(rIopv.text);
          const m = {};
          (jIopv.a1 || []).forEach((grp) => {
            (grp.msgArray || []).forEach((it) => {
              const c = String(it.a || "").trim().toUpperCase();
              const fN = _num(it.f), hN = _num(it.h);
              const nav = (!isNaN(fN) && fN > 0) ? fN : (!isNaN(hN) && hN > 0 ? hN : NaN);
              const gP = _num(it.g);
              const units = _num(it.c);
              if (c && !isNaN(nav) && nav > 0) {
                const aumYi = (!isNaN(units) && units > 0) ? +((nav * units) / 1e8).toFixed(1) : null;
                m[c] = { estNav: +nav.toFixed(2), premPct: isNaN(gP) ? 0 : +gP.toFixed(2), aumYi };
              }
            });
          });
          if (Object.keys(m).length) { iopvMap = m; _memSet("twse:etf_iopv", m, 300); }
        } catch (_) {}
      }
    }
    if (!iopvMap) iopvMap = await _fetchHaEtfIopv(env, false);
    const etfInfo = (iopvMap && iopvMap[dCode]) ? iopvMap[dCode] : null;

    // 3. 近 10 個交易日三大法人真實買賣超（上市：TWSE T86 selectType=0099P；上櫃：TPEx dailyTrade sect=EE 動態表頭解析）
    const twNow = new Date(Date.now() + 8 * 3600000);
    const candDates = [];
    for (let off = 0; off < 18 && candDates.length < 12; off++) {
      const d = new Date(twNow.getTime() - off * 86400000);
      const dow = d.getUTCDay();
      if (dow === 0 || dow === 6) continue;
      if (off === 0 && twNow.getUTCHours() < 15) continue;
      const yyyy = d.getUTCFullYear();
      const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
      const dd = String(d.getUTCDate()).padStart(2, "0");
      candDates.push({ ymd: yyyy + mm + dd, tpexDate: yyyy + "/" + mm + "/" + dd, label: mm + "-" + dd });
    }

    const instResults = await Promise.all(candDates.map(async (dt) => {
      const cacheKey = (isOtc ? "tpex_etf_v2:" : "t86_etf:") + dt.ymd;
      let dayMap = _memGet(cacheKey);
      if (!dayMap) {
        if (isOtc) {
          const r = await _fetchSafe("https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade?type=Daily&sect=EE&date=" + encodeURIComponent(dt.tpexDate) + "&response=json", { headers: TWSE_HEADERS }, 3500);
          if (r.ok && r.text) {
            try {
              const j = JSON.parse(r.text);
              const tbl = j.tables && j.tables[0];
              const fields = Array.isArray(tbl && tbl.fields) ? tbl.fields : [];
              const rows = (tbl && Array.isArray(tbl.data)) ? tbl.data : (Array.isArray(j.aaData) ? j.aaData : []);
              if (rows.length) {
                const idxF = fields.findIndex((s) => /外資及陸資-買賣超股數/.test(s));
                const idxT = fields.findIndex((s) => /投信-買賣超股數/.test(s));
                const idxD = fields.findIndex((s) => /自營商-買賣超股數|自營商合計-買賣超股數/.test(s));
                const idxTot = fields.findIndex((s) => /三大法人買賣超股數合計/.test(s));
                const dm = {};
                rows.forEach((row) => {
                  const sym = String(row[0] || "").trim().toUpperCase();
                  if (!sym) return;
                  let fSh, tSh, dSh, totSh;
                  if (idxF >= 0 && idxT >= 0) {
                    fSh = _num(row[idxF]) || 0;
                    tSh = _num(row[idxT]) || 0;
                    dSh = idxD >= 0 ? (_num(row[idxD]) || 0) : ((_num(row[16]) || 0) + (_num(row[19]) || 0));
                    totSh = idxTot >= 0 ? _num(row[idxTot]) : NaN;
                  } else if (row.length >= 24) {
                    fSh = _num(row[10]) || ((_num(row[4]) || 0) + (_num(row[7]) || 0));
                    tSh = _num(row[13]) || 0;
                    dSh = _num(row[22]) || ((_num(row[16]) || 0) + (_num(row[19]) || 0));
                    totSh = _num(row[23]);
                  } else {
                    fSh = (_num(row[4]) || 0) + (_num(row[7]) || 0);
                    tSh = _num(row[10]) || 0;
                    dSh = _num(row[11]) || 0;
                    totSh = _num(row[18]);
                  }
                  const foreign = Math.round(fSh / 1000);
                  const trust = Math.round(tSh / 1000);
                  const dealer = Math.round(dSh / 1000);
                  const total = !isNaN(totSh) ? Math.round(totSh / 1000) : (foreign + trust + dealer);
                  dm[sym] = { foreign, trust, dealer, total };
                });
                dayMap = dm;
                _memSet(cacheKey, dm, 3600);
              }
            } catch (_) {}
          }
        } else {
          const r = await _fetchSafe("https://www.twse.com.tw/rwd/zh/fund/T86?date=" + dt.ymd + "&selectType=0099P&response=json", { headers: TWSE_HEADERS }, 3500);
          if (r.ok && r.text) {
            try {
              const j = JSON.parse(r.text);
              if (j.stat === "OK" && Array.isArray(j.data) && j.data.length) {
                const dm = {};
                j.data.forEach((row) => {
                  const sym = String(row[0] || "").trim().toUpperCase();
                  if (!sym) return;
                  const f1 = _num(row[4]) || 0, f2 = _num(row[7]) || 0;
                  const tr = _num(row[10]) || 0;
                  const dl = _num(row[11]) || 0;
                  const tot = _num(row[18]);
                  const foreign = Math.round((f1 + f2) / 1000);
                  const trust = Math.round(tr / 1000);
                  const dealer = Math.round(dl / 1000);
                  const total = !isNaN(tot) ? Math.round(tot / 1000) : (foreign + trust + dealer);
                  dm[sym] = { foreign, trust, dealer, total };
                });
                dayMap = dm;
                _memSet(cacheKey, dm, 3600);
              }
            } catch (_) {}
          }
        }
      }
      if (!dayMap) return null;
      const item = dayMap[dCode] || { foreign: 0, trust: 0, dealer: 0, total: 0 };
      return { date: dt.label, ...item };
    }));

    const chips = instResults.filter(Boolean).slice(0, 10).reverse();
    const outDet = {
      ok: true,
      code: dCode,
      price: latestClose || null,
      estNav: etfInfo ? etfInfo.estNav : null,
      premPct: etfInfo ? etfInfo.premPct : null,
      aumYi: etfInfo ? etfInfo.aumYi : null,
      m1, m3, y1, tr1m, tr3m, tr1y,
      volAnn, sharpe, mdd1y, hi52w, lo52w, pos52wPct,
      priceHistory,
      chips,
      dividends: dividends.slice(0, 24),
      trailing12mCash,
      yieldPct: realYieldPct,
      avgFillDays,
      fillRatePct,
      fetchedAt: Date.now()
    };
    const detTtl = _getMarketSessionFlags(false).isTwOpen ? 900 : 46800;
    await _edgeCachePut(ckDet, outDet, detTtl, ctx);
    return _jsonResponse(outDet);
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
    const klFlags = _getMarketSessionFlags(false);
    const klTtl = kMkt === "TW" ? (klFlags.isTwOpen ? 300 : 46800) : (klFlags.usSession === "regular" ? 300 : 14400);
    if (kBars.length >= 5) _edgeCachePut(ckKl, outKl, klTtl, ctx);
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
    const listTtl = _getMarketSessionFlags(false).isTwOpen ? 300 : 46800;
    if (etfList.length > 0) _edgeCachePut(ckList, outList, listTtl, ctx);
    return _jsonResponse(outList);
  }

  // Helper (v4.64): 取得或建立全市場 1,850+ 檔台股每日收盤總表（上市+上櫃+本益比/殖利率，打包存單一 KV 鍵，每日僅 1 次 KV 寫入）
  const _getOrBuildTwAllDaily = async (forceRefresh = false) => {
    const ckAll = "v12:tw_all_daily";
    const twDate = _fmtYmdUtc(new Date(Date.now() + 8 * 3600000));
    if (!forceRefresh) {
      const hitEdge = await _edgeCacheGet(ckAll, false);
      if (hitEdge) {
        try { return JSON.parse(hitEdge); } catch (_) {}
      }
      if (env && env.STOCK_KV) {
        try {
          const hitKv = await env.STOCK_KV.get("tw_all_daily_snap");
          if (hitKv) {
            const kvObj = JSON.parse(hitKv);
            if (kvObj && kvObj.count > 0) {
              const ttl = _getMarketSessionFlags(false).isTwOpen ? 300 : 46800;
              _edgeCachePut(ckAll, hitKv, ttl, ctx);
              return kvObj;
            }
          }
        } catch (_) {}
      }
    }
    const [rTw, rOtc, rVal] = await Promise.all([
      _fetchSafe("https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL", { headers: BASE_HEADERS }, 10000),
      _fetchSafe("https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes", { headers: BASE_HEADERS }, 10000),
      _fetchSafe("https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL", { headers: BASE_HEADERS }, 10000)
    ]);
    const valMap = {};
    try {
      (JSON.parse(rVal.text) || []).forEach((r) => {
        const c = String(r.Code || "").trim();
        if (c) valMap[c] = [_num(r.PEratio), _num(r.DividendYield), _num(r.PBratio)];
      });
    } catch (_) {}
    const stocksMap = {};
    const turnoverRank = [];
    const _cleanN = (v) => (isNaN(v) ? null : +Number(v).toFixed(2));
    try {
      (JSON.parse(rTw.text) || []).forEach((r) => {
        const c = String(r.Code || "").trim();
        if (!/^[0-9]{4,6}[A-Z]?$/.test(c)) return;
        const p = _num(r.ClosingPrice);
        if (isNaN(p) || p <= 0) return;
        const chg = _num(r.Change);
        const op = _num(r.OpeningPrice), hi = _num(r.HighestPrice), lo = _num(r.LowestPrice);
        const volLots = Math.round((_num(r.TradeVolume) || 0) / 1000);
        const vArr = valMap[c] || [NaN, NaN, NaN];
        stocksMap[c] = [String(r.Name || c).trim().slice(0, 16), "上市", _cleanN(p), _cleanN(chg), _cleanN(op), _cleanN(hi), _cleanN(lo), volLots, _cleanN(vArr[0]), _cleanN(vArr[1]), _cleanN(vArr[2])];
        if (/^[1-9][0-9]{3}$/.test(c) && volLots > 0) turnoverRank.push({ sym: c, market: "TW", tv: p * volLots });
      });
    } catch (_) {}
    try {
      (JSON.parse(rOtc.text) || []).forEach((r) => {
        const c = String(r.SecuritiesCompanyCode || "").trim();
        if (!/^[0-9]{4,6}[A-Z]?$/.test(c) || stocksMap[c]) return;
        const p = _num(r.Close);
        if (isNaN(p) || p <= 0) return;
        const chg = _num(r.Change);
        const op = _num(r.Open), hi = _num(r.High), lo = _num(r.Low);
        const volLots = Math.round((_num(r.TradingShares) || 0) / 1000);
        stocksMap[c] = [String(r.CompanyName || c).trim().slice(0, 16), "上櫃", _cleanN(p), _cleanN(chg), _cleanN(op), _cleanN(hi), _cleanN(lo), volLots, null, null, null];
        if (/^[1-9][0-9]{3}$/.test(c) && volLots > 0) turnoverRank.push({ sym: c, market: "TW", tv: p * volLots });
      });
    } catch (_) {}
    turnoverRank.sort((a, b) => b.tv - a.tv);
    const hot150 = turnoverRank.slice(0, 150).map((x) => ({ sym: x.sym, market: x.market }));
    const count = Object.keys(stocksMap).length;
    const snap = { ok: true, date: twDate, updated: new Date().toISOString(), count, hot150, stocks: stocksMap };
    if (count > 0) {
      const snapStr = JSON.stringify(snap);
      const ttl = _getMarketSessionFlags(false).isTwOpen ? 300 : 46800;
      _edgeCachePut(ckAll, snapStr, ttl, ctx);
      if (env && env.STOCK_KV) {
        try { await env.STOCK_KV.put("tw_all_daily_snap", snapStr); } catch (_) {}
      }
    }
    return snap;
  };

  // Mode: tw_all_daily (v4.64) -> 全市場 ~1,850+ 檔台股每日收盤總表（上市+上櫃+估值，1 次 KV 寫入）
  if (mode === "tw_all_daily") {
    const forceRef = params.get("refresh") === "1" || bypassCache;
    const snap = await _getOrBuildTwAllDaily(forceRef);
    const qSym = String(params.get("sym") || "").trim().toUpperCase();
    if (qSym) {
      const row = snap && snap.stocks ? snap.stocks[qSym] : null;
      if (!row) return _jsonResponse({ ok: false, sym: qSym, error: "not_found", date: snap ? snap.date : "" });
      return _jsonResponse({
        ok: true,
        sym: qSym,
        date: snap.date,
        updated: snap.updated,
        data: { name: row[0], market: row[1], price: row[2], change: row[3], open: row[4], high: row[5], low: row[6], volLots: row[7], pe: row[8], dy: row[9], pb: row[10] }
      });
    }
    if (params.get("summary") === "1") {
      return _jsonResponse({ ok: true, date: snap.date, updated: snap.updated, count: snap.count, hot150Count: (snap.hot150 || []).length });
    }
    return _jsonResponse(snap);
  }

  // Mode: breakout_scan (v4.98) -> 起漲點推薦雷達（1年日K＋大盤季線多頭＋Stage2長多＋創60日高＋Squeeze＋RS60＋籌碼＋月營收YoY＋合約負債，0耗富果）
  if (mode === "breakout_scan") {
    const forceScan = params.get("refresh") === "1" || bypassCache;
    const customSyms = String(params.get("syms") || "").split(",").map((s) => s.trim().toUpperCase().replace(/\.TWO?$/, "")).filter((s) => /^[1-9][0-9]{3}$/.test(s)).slice(0, 20);
    const isCustom = customSyms.length > 0;
    const ckScan = isCustom ? `v15:bscan:c:${customSyms.join("_")}` : "v15:bscan:allmkt25";
    if (!forceScan) {
      const hitEdge = await _edgeCacheGet(ckScan, false);
      if (hitEdge) return _jsonResponse(hitEdge);
      if (!isCustom && env && env.STOCK_KV) {
        try {
          const hitKv = await env.STOCK_KV.get("breakout_scan_v4");
          if (hitKv) {
            const kvObj = JSON.parse(hitKv);
            if (kvObj && kvObj.ok && Array.isArray(kvObj.items) && kvObj.items.length > 0) {
              const ttl = _getMarketSessionFlags(false).isTwOpen ? 300 : 1800;
              _edgeCachePut(ckScan, hitKv, ttl, ctx);
              return _jsonResponse(kvObj);
            }
          }
        } catch (_) {}
      }
    }

    // v4.98：先抓全市場月營收（12小時快取，僅 2 支官方免費 API），讓第一階段初篩就能優先選出營收成長的中小型潛力股
    const _cleanNumPre = (s) => parseFloat(String(s || "").replace(/,/g, "").trim());
    const cachedRevMap = _memGet("bscan:rev_all");
    const revMap = cachedRevMap ? { ...cachedRevMap } : {};
    if (!cachedRevMap) {
      const [rRevTwsePre, rRevTpexPre] = await Promise.all([
        _fetchSafe("https://openapi.twse.com.tw/v1/opendata/t187ap05_L", { headers: BASE_HEADERS }, 6500),
        _fetchSafe("https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap05_O", { headers: BASE_HEADERS }, 6500),
      ]);
      const _ingestRevPre = (raw) => {
        try {
          const arr = JSON.parse(raw || "[]");
          if (!Array.isArray(arr)) return;
          for (const row of arr) {
            const code = String(row["公司代號"] || "").trim();
            if (!/^[1-9][0-9]{3}$/.test(code)) continue;
            const yoy = _cleanNumPre(row["營業收入-去年同月增減(%)"]);
            const mom = _cleanNumPre(row["營業收入-上月比較增減(%)"]);
            const cumYoy = _cleanNumPre(row["累計營業收入-前期比較增減(%)"]);
            if (!isNaN(yoy)) {
              revMap[code] = {
                ym: String(row["資料年月"] || "").trim(),
                yoy: +yoy.toFixed(1),
                mom: !isNaN(mom) ? +mom.toFixed(1) : null,
                cumYoy: !isNaN(cumYoy) ? +cumYoy.toFixed(1) : null,
              };
            }
          }
        } catch (_) {}
      };
      _ingestRevPre(rRevTwsePre && rRevTwsePre.text);
      _ingestRevPre(rRevTpexPre && rRevTpexPre.text);
      if (Object.keys(revMap).length > 50) _memSet("bscan:rev_all", revMap, 43200000);
    }
    const hasRevenue = Object.keys(revMap).length > 0;

    const snap = await _getOrBuildTwAllDaily(false);
    const stocksMeta = (snap && snap.stocks) ? snap.stocks : {};
    const allMarketCount = Object.keys(stocksMeta).length;
    let candidates = [];
    if (isCustom) {
      candidates = customSyms;
    } else {
      // v4.96 全市場上市＋上櫃兩階段初篩（從 ~1,850+ 檔中挑出流動性足、收紅強勢、未過熱漲停的 Top 25 進入 1 年日 K 精算）
      const preList = [];
      for (const [sym, row] of Object.entries(stocksMeta)) {
        if (!/^[1-9][0-9]{3}$/.test(sym) || !Array.isArray(row)) continue;
        const p = Number(row[2]);
        const chg = Number(row[3]);
        const op = Number(row[4]);
        const hi = Number(row[5]);
        const lo = Number(row[6]);
        const volLots = Number(row[7]);
        if (!(p >= 10) || !(volLots >= 300) || isNaN(chg)) continue;
        if (p * volLots * 1000 < 30000000) continue;
        const prevC = p - chg;
        if (!(prevC > 0)) continue;
        const chgPct = (chg / prevC) * 100;
        if (chgPct < 0.2 || chgPct > 9.5) continue;
        const isRedK = (op > 0) ? (p >= op) : true;
        const range = (hi > lo) ? (hi - lo) : 0;
        const closeNearHigh = range > 0 ? ((p - lo) / range) : 0.5;
        let preScore = 0;
        if (isRedK) preScore += 18;
        preScore += closeNearHigh * 18;
        if (chgPct >= 1.5 && chgPct <= 7.5) preScore += 20;
        else if (chgPct > 7.5) preScore += 10;
        else preScore += 8;
        // v4.98：降低成交值偏重（20→8），並把全市場月營收 YoY 拉進初篩，讓中小型成長股與上櫃股更容易出線
        preScore += Math.min(8, Math.log10(Math.max(1000, p * volLots)) * 1.6);
        const rvPre = revMap[sym];
        if (rvPre) {
          if (rvPre.yoy >= 20 && (rvPre.cumYoy == null || rvPre.cumYoy > 0)) preScore += 18;
          else if (rvPre.yoy >= 10 && (rvPre.cumYoy == null || rvPre.cumYoy >= 0)) preScore += 10;
          else if (rvPre.yoy <= -15 && (rvPre.cumYoy == null || rvPre.cumYoy < 0)) preScore -= 12;
        }
        preList.push({ sym, preScore });
      }
      preList.sort((a, b) => b.preScore - a.preScore);
      candidates = preList.slice(0, 20).map((x) => x.sym);
      if (candidates.length === 0 && Array.isArray(snap && snap.hot150)) {
        candidates = snap.hot150.map((h) => String(h.sym || "").trim()).filter((s) => /^[1-9][0-9]{3}$/.test(s)).slice(0, 20);
      }
    }

    // 並行抓取：大盤 ^TWII（6個月日K）、上市櫃三大法人（T86 + TPEx）、上市櫃融資（MI_MARGN + TPEx）
    const [rTwii, rT86, rTpexChips, rMg, rTpexMg] = await Promise.all([
      _fetchSafe("https://query1.finance.yahoo.com/v8/finance/chart/%5ETWII?interval=1d&range=6mo", { headers: BASE_HEADERS }, 6000),
      _fetchSafe("https://www.twse.com.tw/rwd/zh/fund/T86?response=json&selectType=ALLBUT0999", { headers: BASE_HEADERS }, 7000),
      _fetchSafe("https://www.tpex.org.tw/openapi/v1/tpex_3insti_daily_trading", { headers: BASE_HEADERS }, 7000),
      _fetchSafe("https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?response=json&selectType=ALL", { headers: BASE_HEADERS }, 7000),
      _fetchSafe("https://www.tpex.org.tw/openapi/v1/tpex_mainboard_margin_balance", { headers: BASE_HEADERS }, 7000),
    ]);

    const _extractCloses = (raw) => {
      try {
        const j = JSON.parse(raw || "{}");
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
          if (c != null && !isNaN(c) && c > 0) {
            bars.push({ t: ts[i], o: (o != null && o > 0) ? o : c, h: (h != null && h > 0) ? h : c, l: (l != null && l > 0) ? l : c, c, v: v || 0 });
          }
        }
        return bars;
      } catch (_) { return []; }
    };

    const _avg = (arr) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
    const _cleanNum = (s) => parseFloat(String(s || "").replace(/,/g, "").trim());

    // 1. 大盤中期多空濾網（站上季線 MA60 且季線上揚）＋大盤 20/60 日報酬率
    const twiiBars = _extractCloses(rTwii && rTwii.text);
    let mktBull = false, mktBull20 = false, mktBull60 = false;
    let mktClose = 0, mktMa20 = 0, mktMa60 = 0, twiiRet20 = 0, twiiRet60 = 0;
    if (twiiBars.length >= 20) {
      const twiiCloses = twiiBars.map((b) => b.c);
      mktClose = +twiiCloses[twiiCloses.length - 1].toFixed(2);
      mktMa20 = +_avg(twiiCloses.slice(-20)).toFixed(2);
      mktBull20 = mktClose >= mktMa20;
      const baseTwii20 = twiiCloses.length >= 21 ? twiiCloses[twiiCloses.length - 21] : twiiCloses[0];
      if (baseTwii20 > 0) twiiRet20 = ((mktClose - baseTwii20) / baseTwii20) * 100;
      if (twiiCloses.length >= 60) {
        mktMa60 = +_avg(twiiCloses.slice(-60)).toFixed(2);
        const mktMa60Prev10 = twiiCloses.length >= 70 ? _avg(twiiCloses.slice(-70, -10)) : mktMa60;
        mktBull60 = mktClose >= mktMa60 && mktMa60 >= mktMa60Prev10;
        const baseTwii60 = twiiCloses.length >= 61 ? twiiCloses[twiiCloses.length - 61] : twiiCloses[0];
        if (baseTwii60 > 0) twiiRet60 = ((mktClose - baseTwii60) / baseTwii60) * 100;
      } else {
        mktMa60 = mktMa20;
        mktBull60 = mktBull20;
        twiiRet60 = twiiRet20;
      }
      mktBull = mktBull60;
    }

    // 2. 三大法人個股買賣超（T86）
    const chipMap = {};
    let hasT86 = false, t86Date = "";
    try {
      const tj = JSON.parse((rT86 && rT86.text) || "{}");
      if (tj && tj.stat === "OK" && Array.isArray(tj.data) && Array.isArray(tj.fields)) {
        hasT86 = true;
        t86Date = String(tj.date || "");
        const fi = tj.fields.findIndex((f) => String(f).includes("外陸資買賣超股數") || (String(f).includes("外資") && String(f).includes("買賣超")));
        const ii = tj.fields.findIndex((f) => String(f).includes("投信買賣超股數"));
        const toti = tj.fields.findIndex((f) => String(f).includes("三大法人買賣超股數"));
        for (const row of tj.data) {
          const code = String(row[0] || "").trim();
          if (!/^[1-9][0-9]{3}$/.test(code)) continue;
          const fLots = fi >= 0 ? Math.round((_cleanNum(row[fi]) || 0) / 1000) : 0;
          const iLots = ii >= 0 ? Math.round((_cleanNum(row[ii]) || 0) / 1000) : 0;
          const tLots = toti >= 0 ? Math.round((_cleanNum(row[toti]) || 0) / 1000) : (fLots + iLots);
          chipMap[code] = { foreignLots: fLots, trustLots: iLots, totalLots: tLots };
        }
      }
    } catch (_) {}
    try {
      const tpChips = JSON.parse((rTpexChips && rTpexChips.text) || "[]");
      if (Array.isArray(tpChips) && tpChips.length > 0) {
        hasT86 = true;
        for (const row of tpChips) {
          const code = String(row.SecuritiesCompanyCode || "").trim();
          if (!/^[1-9][0-9]{3}$/.test(code) || chipMap[code]) continue;
          const fRaw = row["ForeignInvestorsInclude MainlandAreaInvestors-Difference"]
            ?? row["ForeignInvestorsIncludeMainlandAreaInvestors-Difference"]
            ?? row["Foreign Investors include Mainland Area Investors (Foreign Dealers excluded)-Difference"];
          const fLots = Math.round((_cleanNum(fRaw) || 0) / 1000);
          const iLots = Math.round((_cleanNum(row["SecuritiesInvestmentTrustCompanies-Difference"]) || 0) / 1000);
          const tNum = _cleanNum(row["TotalDifference"]);
          const tLots = !isNaN(tNum) ? Math.round(tNum / 1000) : (fLots + iLots);
          chipMap[code] = { foreignLots: fLots, trustLots: iLots, totalLots: tLots };
        }
      }
    } catch (_) {}

    // 3. 個股融資水位與使用率（上市 MI_MARGN + 上櫃 TPEx）
    const mgMap = {};
    let hasMg = false, mgDate = "";
    try {
      const mj = JSON.parse((rMg && rMg.text) || "{}");
      const tbl = mj && Array.isArray(mj.tables) ? mj.tables.find((t) => Array.isArray(t.data) && t.data.length > 50 && String(t.title || "").includes("融資融券彙總")) : null;
      if (tbl) {
        hasMg = true;
        mgDate = String(mj.date || "");
        for (const row of tbl.data) {
          const code = String(row[0] || "").trim();
          if (!/^[1-9][0-9]{3}$/.test(code)) continue;
          const prevBal = _cleanNum(row[5]);
          const curBal = _cleanNum(row[6]);
          const limit = _cleanNum(row[7]);
          if (!isNaN(curBal) && !isNaN(limit) && limit > 0) {
            mgMap[code] = {
              balLots: Math.round(curBal),
              chgLots: !isNaN(prevBal) ? Math.round(curBal - prevBal) : 0,
              usagePct: +((curBal / limit) * 100).toFixed(1)
            };
          }
        }
      }
    } catch (_) {}
    try {
      const tpMg = JSON.parse((rTpexMg && rTpexMg.text) || "[]");
      if (Array.isArray(tpMg) && tpMg.length > 0) {
        hasMg = true;
        for (const row of tpMg) {
          const code = String(row.SecuritiesCompanyCode || "").trim();
          if (!/^[1-9][0-9]{3}$/.test(code) || mgMap[code]) continue;
          const prevBal = _cleanNum(row.MarginPurchaseBalancePreviousDay);
          const curBal = _cleanNum(row.MarginPurchaseBalance);
          const limit = _cleanNum(row.MarginPurchaseQuota);
          const utilRate = _cleanNum(row.MarginPurchaseUtilizationRate);
          if (!isNaN(curBal) && ((!isNaN(limit) && limit > 0) || !isNaN(utilRate))) {
            mgMap[code] = {
              balLots: Math.round(curBal),
              chgLots: !isNaN(prevBal) ? Math.round(curBal - prevBal) : 0,
              usagePct: !isNaN(utilRate) ? +utilRate.toFixed(1) : +((curBal / limit) * 100).toFixed(1)
            };
          }
        }
      }
    } catch (_) {}

    // 4. 並行抓取候選股 1 年日 K（Yahoo Finance）＋合約負債（FinMind 7天KV快取，0耗富果）
    const clStartDate = new Date(Date.now() - 550 * 86400000).toISOString().slice(0, 10);
    const _fetchContractLiab = async (sym) => {
      const mk = `bscan:cl:${sym}`;
      const hitMem = _memGet(mk);
      if (hitMem !== null) return hitMem;
      if (env && env.STOCK_KV) {
        try {
          const hitKv = await env.STOCK_KV.get(mk);
          if (hitKv) {
            const parsed = JSON.parse(hitKv);
            _memSet(mk, parsed, 21600000);
            return parsed;
          }
        } catch (_) {}
      }
      try {
        const rb = await _fetchSafe(
          `https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockBalanceSheet&data_id=${sym}&start_date=${clStartDate}`,
          { headers: BASE_HEADERS },
          4500
        );
        const bj = JSON.parse((rb && rb.text) || "{}");
        if (!bj || !Array.isArray(bj.data) || bj.data.length === 0) return null;
        const byQ = {};
        for (const r of bj.data) {
          const tp = String(r.type || "");
          if (tp !== "CurrentContractLiabilities" && tp !== "NonCurrentContractLiabilities") continue;
          const v = Number(r.value);
          if (isNaN(v)) continue;
          byQ[r.date] = (byQ[r.date] || 0) + v;
        }
        const dates = Object.keys(byQ).sort();
        if (dates.length === 0) return null;
        const lastD = dates[dates.length - 1];
        const lastV = byQ[lastD];
        const prevV = dates.length >= 2 ? byQ[dates[dates.length - 2]] : null;
        const yoyV = dates.length >= 5 ? byQ[dates[dates.length - 5]] : null;
        const prior3 = dates.slice(Math.max(0, dates.length - 4), -1).map((d) => byQ[d]);
        const clYi = +(lastV / 1e8).toFixed(2);
        const qoq = (prevV != null && prevV > 0) ? +(((lastV - prevV) / prevV) * 100).toFixed(1) : null;
        const yoy = (yoyV != null && yoyV > 0) ? +(((lastV - yoyV) / yoyV) * 100).toFixed(1) : null;
        const is4qHigh = clYi >= 1 && prior3.length >= 2 && lastV > Math.max(...prior3);
        const resObj = { date: lastD, yi: clYi, qoq, yoy, is4qHigh };
        _memSet(mk, resObj, 21600000);
        if (env && env.STOCK_KV) {
          try { await env.STOCK_KV.put(mk, JSON.stringify(resObj), { expirationTtl: 604800 }); } catch (_) {}
        }
        return resObj;
      } catch (_) { return null; }
    };

    const klineRes = await Promise.all(candidates.map(async (sym) => {
      const meta = stocksMeta[sym] || [];
      const isOtc = meta[1] === "上櫃";
      const suffix = isOtc ? ".TWO" : ".TW";
      const [rk, cl] = await Promise.all([
        _fetchSafe(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}${suffix}?interval=1d&range=1y`, { headers: BASE_HEADERS }, 5500),
        _fetchContractLiab(sym),
      ]);
      return { sym, name: meta[0] || sym, market: meta[1] || "上市", bars: _extractCloses(rk && rk.text), cl };
    }));

    let hasContractLiab = false;
    const items = [];
    for (const k of klineRes) {
      const bars = k.bars;
      if (!bars || bars.length < 25) continue;
      if (k.cl) hasContractLiab = true;
      const cur = bars[bars.length - 1];
      const prev = bars[bars.length - 2];
      const closes = bars.map((b) => b.c);
      const ma5 = _avg(closes.slice(-5));
      const ma20 = _avg(closes.slice(-20));
      const ma60 = closes.length >= 60 ? _avg(closes.slice(-60)) : _avg(closes);
      const ma120 = closes.length >= 120 ? _avg(closes.slice(-120)) : ma60;
      const ma60Prev20 = closes.length >= 80 ? _avg(closes.slice(-80, -20)) : ma60;
      const prevMa20 = _avg(closes.slice(-21, -1));
      const prior20 = bars.slice(-21, -1);
      const high20 = Math.max(...prior20.map((b) => b.h));
      const prior60 = bars.length >= 61 ? bars.slice(-61, -1) : prior20;
      const high60 = Math.max(...prior60.map((b) => b.h));
      const avgVol5Prior = _avg(bars.slice(-6, -1).map((b) => b.v));
      const avgVol20Prior = _avg(bars.slice(-21, -1).map((b) => b.v));
      const curVolLots = Math.round((cur.v || 0) / 1000);
      const turnoverYi = +((cur.c * (cur.v || 0)) / 1e8).toFixed(2);
      const volRatio = avgVol5Prior > 0 ? +(cur.v / avgVol5Prior).toFixed(2) : 1;
      const dryUpRatio = avgVol20Prior > 0 ? +(avgVol5Prior / avgVol20Prior).toFixed(2) : 1;
      const isVolDryUp = dryUpRatio <= 0.85;
      const chgPct = prev.c > 0 ? +(((cur.c - prev.c) / prev.c) * 100).toFixed(2) : 0;
      const bias20 = ma20 > 0 ? +(((cur.c - ma20) / ma20) * 100).toFixed(2) : 0;
      const dayRange = cur.h - cur.l;
      const clv = dayRange > 0 ? +((cur.c - cur.l) / dayRange).toFixed(2) : 0.5;
      const upperShadowRatio = dayRange > 0 ? +((cur.h - Math.max(cur.o, cur.c)) / dayRange).toFixed(2) : 0;
      const bodyPct = cur.o > 0 ? +(((cur.c - cur.o) / cur.o) * 100).toFixed(2) : 0;
      const isRedK = cur.c > cur.o;
      const isStrongRedK = isRedK && clv >= 0.6 && (chgPct >= 1.2 || bodyPct >= 1.0);
      const isHeavyUpperShadow = dayRange > 0 && upperShadowRatio >= 0.45 && clv < 0.48 && volRatio >= 1.6;
      const squeezePct = ma20 > 0 ? +(((Math.max(ma5, ma20, ma60) - Math.min(ma5, ma20, ma60)) / ma20) * 100).toFixed(1) : 99;
      const breakHigh20 = cur.c >= high20 * 0.995;
      const breakHigh60 = bars.length >= 61 ? (cur.c >= high60 * 0.995) : false;
      const crossMa20 = prev.c <= prevMa20 && cur.c > ma20;
      const isStage2 = closes.length >= 120
        ? (cur.c > ma20 && ma20 > ma60 && ma60 > ma120 && ma60 >= ma60Prev20)
        : (closes.length >= 60 ? (cur.c > ma20 && ma20 > ma60 && ma60 >= ma60Prev20) : false);
      const isDowntrend = closes.length >= 60 && (cur.c < ma60 || ma60 < ma60Prev20 * 0.995);
      const stopLoss = +Math.min(cur.l, high20 * 0.97).toFixed(2);
      const riskPct = cur.c > 0 ? +(((cur.c - stopLoss) / cur.c) * 100).toFixed(2) : 99;

      // Squeeze 能量壓縮指標
      const _isSqueezeAt = (endIdx) => {
        if (endIdx < 19) return false;
        const win = bars.slice(endIdx - 19, endIdx + 1);
        const wC = win.map((b) => b.c);
        const mean = _avg(wC);
        const variance = _avg(wC.map((v) => (v - mean) * (v - mean)));
        const std = Math.sqrt(variance);
        let trSum = 0;
        for (let j = endIdx - 19; j <= endIdx; j++) {
          const b = bars[j];
          const pc = j > 0 ? bars[j - 1].c : b.c;
          trSum += Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
        }
        const atr20 = trSum / 20;
        const bbUp = mean + 2 * std, bbLo = mean - 2 * std;
        const kcUp = mean + 1.5 * atr20, kcLo = mean - 1.5 * atr20;
        return bbUp < kcUp && bbLo > kcLo;
      };
      const isSqueezeNow = _isSqueezeAt(bars.length - 1);
      let squeezeBars10 = 0, wasSqueezeRecent = false;
      for (let idx = Math.max(19, bars.length - 10); idx < bars.length; idx++) {
        if (_isSqueezeAt(idx)) {
          squeezeBars10++;
          if (idx < bars.length - 1 && idx >= bars.length - 6) wasSqueezeRecent = true;
        }
      }
      const squeezeFire = wasSqueezeRecent && !isSqueezeNow && cur.c > ma20;
      const squeezeState = squeezeFire ? "fire" : (isSqueezeNow ? "on" : "off");

      // RS 相對大盤強度（20日＋60日雙週期）
      const baseStock20 = bars.length >= 21 ? bars[bars.length - 21].c : bars[0].c;
      const stockRet20 = baseStock20 > 0 ? ((cur.c - baseStock20) / baseStock20) * 100 : 0;
      const rs20 = +(stockRet20 - twiiRet20).toFixed(2);
      const baseStock60 = bars.length >= 61 ? bars[bars.length - 61].c : baseStock20;
      const stockRet60 = baseStock60 > 0 ? ((cur.c - baseStock60) / baseStock60) * 100 : stockRet20;
      const rs60 = +(stockRet60 - twiiRet60).toFixed(2);

      // 第二波回後買（v5.10 優化：與 scan_all_breakout.mjs 同步，回測窗 5 日＋收盤強度 CLV >= 0.55）
      const _smaAt = (arr, endIdx, n) => (endIdx >= n - 1 ? _avg(arr.slice(endIdx - n + 1, endIdx + 1)) : null);
      const lastIdx = bars.length - 1;
      const vols = bars.map((b) => b.v);
      let recentHi60 = false;
      for (let j = Math.max(60, lastIdx - 18); j <= lastIdx - 2; j++) {
        const h60j = Math.max(...bars.slice(j - 60, j).map((b) => b.h));
        if (bars[j].c >= h60j * 0.99) { recentHi60 = true; break; }
      }
      let pulledBackW2 = false, shrunkVolW2 = false;
      for (let j = Math.max(20, lastIdx - 5); j <= lastIdx - 1; j++) {
        const m5j = _smaAt(closes, j, 5), m10j = _smaAt(closes, j, 10), m20j = _smaAt(closes, j, 20);
        if (m5j && m10j && m20j && (bars[j].c < m5j || bars[j].l <= m10j * 1.008) && bars[j].c >= m20j * 0.985) pulledBackW2 = true;
        const vm20j = _smaAt(vols, j, 20);
        if (vm20j && bars[j].v < vm20j) shrunkVolW2 = true;
      }
      const isWave2Pullback = Boolean(
        isStage2 && ma20 >= prevMa20 && recentHi60 && pulledBackW2 && shrunkVolW2 &&
        cur.c > ma5 && isRedK && clv >= 0.55 && cur.v > prev.v && bias20 <= 10 && rs60 > 3
      );

      // 近 30 日 K 線與 MA5/MA20
      const sparkStart = Math.max(0, bars.length - 30);
      const spark = [];
      for (let i = sparkStart; i < bars.length; i++) {
        const b = bars[i];
        const m5 = i >= 4 ? +_avg(closes.slice(i - 4, i + 1)).toFixed(2) : null;
        const m20 = i >= 19 ? +_avg(closes.slice(i - 19, i + 1)).toFixed(2) : null;
        spark.push([+b.o.toFixed(2), +b.h.toFixed(2), +b.l.toFixed(2), +b.c.toFixed(2), m5, m20]);
      }

      let score = 0;
      let warning = false;
      const tags = [];
      // v5.10 純個股品質評分模型（與 scan_all_breakout.mjs 對齊，獨立於大盤常數）
      if (breakHigh60) { score += 14; tags.push("創60日新高"); }
      else if (breakHigh20) { score += 10; tags.push("突破20日高"); }
      else if (crossMa20) { score += 7; tags.push("剛站上月線"); }
      else if (cur.c > ma20 && ma20 >= prevMa20) { score += 4; tags.push("月線上揚"); }
      if (isWave2Pullback) {
        if (!breakHigh60) score += 10;
        tags.push("🔄 第二波回後買");
      }

      if (isStage2) { score += 16; tags.push("Stage2長多"); }
      else if (cur.c > ma20 && ma5 >= ma20 * 0.99 && cur.c >= ma60) { score += 8; tags.push("站上季線"); }
      else if (isDowntrend) { score -= 10; tags.push("季線偏空"); }

      if (squeezeFire) { score += 14; tags.push("Squeeze能量釋放"); }
      else if (isSqueezeNow) { score += 10; tags.push(`Squeeze蓄勢(${squeezeBars10}日)`); }
      else if (squeezePct <= 6) { score += 8; tags.push("均線緊密糾結"); }
      else if (squeezePct <= 10) { score += 4; tags.push("均線整理"); }
      if (isVolDryUp && volRatio >= 1.3 && !isHeavyUpperShadow) { score += 4; tags.push("量縮後出量"); }
      if (riskPct <= 6.5 && bias20 <= 8) { score += 4; tags.push("低風險起漲點"); }
      else if (riskPct > 11) { score -= 6; }
      if (bias20 > 18) { score -= 20; warning = true; tags.push(`⚠ 乖離過大(+${Math.round(bias20)}%)`); }
      else if (bias20 > 12) { score -= 12; tags.push(`乖離偏大(+${Math.round(bias20)}%)`); }

      // 量價品質與 K 線強度（16 分）
      if (isHeavyUpperShadow) { score -= 10; warning = true; tags.push("⚠ 長上影賣壓"); }
      else if (volRatio >= 1.8 && isStrongRedK) { score += 16; tags.push(`帶量實紅K(${volRatio}x)`); }
      else if (volRatio >= 1.35 && isStrongRedK) { score += 12; tags.push(`放量紅K(${volRatio}x)`); }
      else if (volRatio >= 1.2 && isRedK && clv >= 0.5) { score += 7; tags.push(`量增收紅(${volRatio}x)`); }
      else if (volRatio >= 1.6 && !isRedK) { score -= 4; }

      // RS 相對大盤強度（10 分）
      if (rs60 >= 15 && rs20 >= 3) { score += 10; tags.push(`RS60強(+${rs60}%)`); }
      else if (rs60 >= 5 && rs20 >= 0) { score += 7; tags.push(`RS60領先(+${rs60}%)`); }
      else if (rs20 >= 5) { score += 5; tags.push(`RS強(+${rs20}%)`); }
      else if (rs20 >= 0) { score += 2; }

      // 籌碼確認（上市＋上櫃雙軌平權，18 分）
      const ch = chipMap[k.sym] || null;
      const mg = mgMap[k.sym] || null;
      if (ch) {
        const instRatio = curVolLots > 0 ? (ch.totalLots / curVolLots) : 0;
        const instAmtWan = (ch.totalLots * cur.c) / 10;
        if (ch.totalLots > 0) {
          if (instRatio >= 0.05 || instAmtWan >= 1500) {
            score += 8;
            if (ch.foreignLots > 0 && ch.trustLots > 0) { score += 4; tags.push("外資投信同買"); }
            else if (ch.trustLots > 0) { score += 4; tags.push("投信買超"); }
            else { tags.push("法人買超"); }
          } else {
            score += 4;
            if (ch.trustLots > 0) { score += 2; tags.push("投信小買"); }
            else { tags.push("法人小買"); }
          }
        } else if (ch.totalLots < 0 && (instRatio <= -0.05 || instAmtWan <= -2000) && chgPct > 1.5) {
          score -= 10;
          if (volRatio >= 2.0) { warning = true; tags.push("⚠ 爆量法人調節"); }
          else { tags.push("留意法人調節"); }
        }
      }
      if (mg) {
        const mgVolRatio = curVolLots > 0 ? (mg.chgLots / curVolLots) : 0;
        if (mg.usagePct < 25 && mg.chgLots <= 0) { score += 6; tags.push("資減價漲"); }
        else if (mg.usagePct < 30 && mgVolRatio < 0.08) { score += 4; tags.push("融資安定"); }
        else if (mg.usagePct >= 55 || mgVolRatio >= 0.25) { score -= 8; warning = true; tags.push(`⚠ 融資過熱(${mg.usagePct}%)`); }
        else if (mg.usagePct >= 45 || mgVolRatio >= 0.15) { score -= 4; tags.push(`融資偏高(${mg.usagePct}%)`); }
      }

      // 基本面確認（月營收 YoY 加減分 ＋ 合約負債純加分 Bonus）
      const rv = revMap[k.sym] || null;
      if (rv) {
        const cumOk = rv.cumYoy == null ? true : rv.cumYoy > 0;
        const cumNeg = rv.cumYoy == null ? true : rv.cumYoy < 0;
        if (rv.yoy >= 20 && cumOk) {
          score += 6; tags.push(`營收年增+${Math.round(rv.yoy)}%`);
        } else if (rv.yoy >= 10 && (rv.cumYoy == null || rv.cumYoy >= 0)) {
          score += 3; tags.push(`營收成長+${Math.round(rv.yoy)}%`);
        } else if (rv.yoy <= -15 && cumNeg) {
          score -= 8; tags.push(`營收衰退(${Math.round(rv.yoy)}%)`);
        }
      }
      const cl = k.cl || null;
      if (cl && cl.yi >= 1 && !warning) {
        if (cl.is4qHigh) {
          score += 5; tags.push("合約負債創高");
        } else if (cl.yoy != null && cl.yoy >= 30) {
          score += 5; tags.push(`合約負債年增+${Math.round(cl.yoy)}%`);
        } else if (cl.qoq != null && cl.qoq >= 15) {
          score += 4; tags.push(`合約負債季增+${Math.round(cl.qoq)}%`);
        }
      }
      score = Math.max(0, Math.min(100, score));

      const grade = warning
        ? "警示觀察（高風險）"
        : (score >= 75 ? "強勢起漲候選" : (score >= 60 ? "突破觀察名單" : "盤整／未達標"));
      items.push({
        sym: k.sym,
        name: k.name,
        market: k.market,
        price: +cur.c.toFixed(2),
        prevClose: +prev.c.toFixed(2),
        chgPct,
        volRatio,
        bias20,
        clv,
        riskPct,
        turnoverYi,
        warning,
        squeezePct,
        squeezeState,
        squeezeBars10,
        rs20,
        rs60,
        isStage2,
        breakHigh60,
        isWave2Pullback,
        high20: +high20.toFixed(2),
        high60: +high60.toFixed(2),
        ma60: +ma60.toFixed(2),
        ma120: +ma120.toFixed(2),
        stopLoss,
        revYm: rv ? rv.ym : null,
        revYoy: rv ? rv.yoy : null,
        revMom: rv ? rv.mom : null,
        cumRevYoy: rv ? rv.cumYoy : null,
        clDate: cl ? cl.date : null,
        clYi: cl ? cl.yi : null,
        clQoq: cl ? cl.qoq : null,
        clYoy: cl ? cl.yoy : null,
        cl4qHigh: cl ? !!cl.is4qHigh : false,
        score,
        grade,
        tags: tags.slice(0, 9),
        instTotalLots: ch ? ch.totalLots : null,
        foreignLots: ch ? ch.foreignLots : null,
        trustLots: ch ? ch.trustLots : null,
        marginUsagePct: mg ? mg.usagePct : null,
        marginChgLots: mg ? mg.chgLots : null,
        spark,
      });
    }

    items.sort((a, b) => (Number(a.warning) - Number(b.warning)) || (b.score - a.score) || (b.volRatio - a.volRatio));
    const outScan = {
      ok: true,
      version: "v5.10",
      scanScope: isCustom ? "custom_watchlist" : "intraday_fair_top25",
      updated: new Date().toISOString(),
      marketBull: mktBull60,
      marketBull20: mktBull20,
      marketBull60: mktBull60,
      twiiClose: mktClose || null,
      twiiMa20: mktMa20 || null,
      twiiMa60: mktMa60 || null,
      hasChips: hasT86,
      hasMargin: hasMg,
      hasRevenue,
      hasContractLiab,
      chipDate: t86Date || mgDate || "",
      allMarketCount,
      scannedCount: items.length,
      items: items.slice(0, 12),
    };
    const outStr = JSON.stringify(outScan);
    const ttl = _getMarketSessionFlags(false).isTwOpen ? 300 : 1800;
    _edgeCachePut(ckScan, outStr, ttl, ctx);
    if (!isCustom && env && env.STOCK_KV && items.length > 0) {
      try { await env.STOCK_KV.put("breakout_scan_v4", outStr, { expirationTtl: 43200 }); } catch (_) {}
    }
    return _jsonResponse(outScan);
  }

  // Mode: macro_signal (v4.66) -> 大盤三態預警訊號（短逃＋60日恐慌見底正2加速）
  if (mode === "macro_signal") {
    const forceRef = params.get("refresh") === "1" || bypassCache;
    const sigRes = await _computeMacroSignal3State(env, forceRef);
    return _jsonResponse(sigRes);
  }

  // Mode: warm_targets (v4.64 / v4.99.1 強制 syncKey 驗證) -> 供 HA 每日 21:00 預載：自選股(日/週/月K) + 台股前150熱門股(日K) + 全市場ETF詳情
  if (mode === "warm_targets") {
    const authW = await _verifyOrInitSyncKey(env, params.get("syncKey") || request.headers.get("X-Sync-Key"));
    if (!authW.ok) return _jsonResponse({ ok: false, error: authW.error }, 401);
    const stocks = [];
    const seenStk = new Set();
    try {
      if (env && env.STOCK_KV) {
        const rawSt = await env.STOCK_KV.get("v11_cloud_state");
        const stObj = rawSt ? JSON.parse(rawSt) : null;
        if (stObj && Array.isArray(stObj.stocks)) {
          stObj.stocks.forEach((it) => {
            const sym = String(it && it.symbol || "").trim().toUpperCase();
            const mkt = String(it && it.market || (/^[0-9]{4,6}[A-Z]?$/.test(sym) ? "TW" : "US")).trim().toUpperCase();
            if (sym && !seenStk.has(sym)) { seenStk.add(sym); stocks.push({ sym, market: mkt }); }
          });
        }
      }
    } catch (_) {}
    let hotStocks = [];
    let allMarketCount = 0;
    let etfs = [];
    try {
      const snap = await _getOrBuildTwAllDaily(false);
      if (snap && snap.count > 0) {
        allMarketCount = snap.count;
        hotStocks = (snap.hot150 || []).filter((h) => h && h.sym && !seenStk.has(h.sym));
        const seenE = new Set();
        Object.entries(snap.stocks || {}).forEach(([c, row]) => {
          if (/^00\d{2,4}[A-Z]?$/.test(c) && !seenE.has(c)) {
            seenE.add(c);
            etfs.push({ code: c, market: (row && row[1]) || "上市" });
          }
        });
      }
    } catch (_) {}
    if (!etfs.length) {
      try {
        const hitList = await _edgeCacheGet("v12:etf_list", false);
        const listObj = hitList ? JSON.parse(hitList) : null;
        if (listObj && Array.isArray(listObj.etfList) && listObj.etfList.length) {
          etfs = listObj.etfList.map((e) => ({ code: e.code, market: e.market || "上市" }));
        }
      } catch (_) {}
    }
    return _jsonResponse({ ok: true, stocks, hotStocks, etfs, allMarketCount });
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

// v5.02：強化 TradingView + Forex Factory 經濟行事曆解析（全覆蓋 PCE/GDP/ADP/時薪/ISM/消費信心/耐用品，並附高於/低於預期偏鷹偏鴿判讀）
function _normalizeTradingViewCalendar(tvArr) {
  if (!Array.isArray(tvArr)) return [];
  const fmtVal = (v, unit, scale) => {
    if (v === null || v === undefined || v === "") return "";
    const n = Number(v);
    if (!Number.isFinite(n)) return String(v).trim();
    const u = String(unit || "").trim();
    const sc = String(scale || "").trim().toUpperCase();
    const rounded = Math.abs(n) >= 100 ? +n.toFixed(1) : +n.toFixed(2);
    if (u === "%") return `${rounded}%`;
    if (sc === "K" || sc === "M" || sc === "B" || sc === "T") return `${rounded}${sc}`;
    return u ? `${rounded}${u}` : String(rounded);
  };
  return tvArr.map((it) => {
    if (!it || typeof it !== "object") return null;
    const impNum = Number(it.importance);
    const impact = impNum >= 1 ? "High" : impNum === 0 ? "Medium" : "Low";
    const ctry = String(it.country || "US").toUpperCase();
    return {
      country: ctry === "US" ? "USD" : ctry,
      impact,
      title: String(it.title || it.indicator || "").trim(),
      date: it.date,
      actual: fmtVal(it.actual, it.unit, it.scale),
      forecast: fmtVal(it.forecast, it.unit, it.scale),
      previous: fmtVal(it.previous, it.unit, it.scale),
      _src: "TradingView"
    };
  }).filter((x) => x && x.title && x.date);
}

function _evalEconSurprise(family, label, actualStr, forecastStr) {
  const parseE = (s) => {
    const str = String(s || "").trim();
    if (!str) return null;
    const m = str.match(/(-?\d+(?:\.\d+)?)\s*([KMBT%])?/i);
    if (!m) return null;
    let v = parseFloat(m[1]);
    const u = (m[2] || "").toUpperCase();
    if (u === "K") v *= 1e3;
    else if (u === "M") v *= 1e6;
    else if (u === "B") v *= 1e9;
    return Number.isFinite(v) ? v : null;
  };
  const a = parseE(actualStr), f = parseE(forecastStr);
  if (a === null || f === null) return null;
  const diff = a - f;
  const tol = Math.max(Math.abs(f) * 0.005, 0.01);
  if (Math.abs(diff) <= tol) return { dir: "inline", tag: "符合預期", tone: "neutral" };
  const isInflation = /^(cpi|ppi|pce|fomc)$/.test(family) || /時薪|inflation|price/i.test(label || "");
  const isInverseLabor = /^claims$/.test(family) || /失業率|unemployment/i.test(label || "");
  if (diff > 0) {
    if (isInflation) return { dir: "above", tag: "高於預期・偏鷹", tone: "hawkish" };
    if (isInverseLabor) return { dir: "above", tag: "高於預期・勞動轉弱", tone: "dovish" };
    return { dir: "above", tag: "優於預期・景氣強韌", tone: "bull" };
  }
  if (isInflation) return { dir: "below", tag: "低於預期・偏鴿利多", tone: "dovish" };
  if (isInverseLabor) return { dir: "below", tag: "低於預期・就業偏緊", tone: "hawkish" };
  return { dir: "below", tag: "低於預期・動能降溫", tone: "cool" };
}

function _parseEconomicCalendar(rawArr) {
  if (!Array.isArray(rawArr) || !rawArr.length) return [];
  const FAMILY_RULES = [
    // CPI
    { match: /core (?:cpi|inflation rate) (?:m\/m|mom)/i, family: "cpi", title: "美國 CPI 消費者物價指數", label: "核心 CPI 月增", imp: "極重要", ord: 4 },
    { match: /core (?:cpi|inflation rate) (?:y\/y|yoy)/i, family: "cpi", title: "美國 CPI 消費者物價指數", label: "核心 CPI 年增", imp: "極重要", ord: 3 },
    { match: /^(?:cpi|inflation rate) (?:y\/y|yoy)/i, family: "cpi", title: "美國 CPI 消費者物價指數", label: "整體 CPI 年增", imp: "極重要", ord: 1 },
    { match: /^(?:cpi|inflation rate) (?:m\/m|mom)/i, family: "cpi", title: "美國 CPI 消費者物價指數", label: "整體 CPI 月增", imp: "極重要", ord: 2 },
    // PPI
    { match: /core ppi (?:m\/m|mom)/i, family: "ppi", title: "美國 PPI 生產者物價指數", label: "核心 PPI 月增", imp: "極重要", ord: 4 },
    { match: /core ppi (?:y\/y|yoy)/i, family: "ppi", title: "美國 PPI 生產者物價指數", label: "核心 PPI 年增", imp: "極重要", ord: 3 },
    { match: /^ppi (?:y\/y|yoy)/i, family: "ppi", title: "美國 PPI 生產者物價指數", label: "整體 PPI 年增", imp: "極重要", ord: 1 },
    { match: /^ppi (?:m\/m|mom)/i, family: "ppi", title: "美國 PPI 生產者物價指數", label: "整體 PPI 月增", imp: "極重要", ord: 2 },
    // PCE（同時支援斜線 m/m 與無斜線 MoM）
    { match: /core pce price index (?:y\/y|yoy)/i, family: "pce", title: "美國 PCE 個人消費支出物價", label: "核心 PCE 年增", imp: "極重要", ord: 1 },
    { match: /core pce price index (?:m\/m|mom)/i, family: "pce", title: "美國 PCE 個人消費支出物價", label: "核心 PCE 月增", imp: "極重要", ord: 2 },
    { match: /(?:^|\b)pce price index (?:y\/y|yoy)/i, family: "pce", title: "美國 PCE 個人消費支出物價", label: "整體 PCE 年增", imp: "極重要", ord: 3 },
    { match: /(?:^|\b)pce price index (?:m\/m|mom)/i, family: "pce", title: "美國 PCE 個人消費支出物價", label: "整體 PCE 月增", imp: "極重要", ord: 4 },
    // NFP 非農與就業
    { match: /(?:non[- ]?farm (?:payrolls?|employment change))/i, family: "nfp", title: "美國非農就業報告＆失業率", label: "非農新增就業", imp: "極重要", ord: 1 },
    { match: /^unemployment rate$/i, family: "nfp", title: "美國非農就業報告＆失業率", label: "失業率", imp: "極重要", ord: 2 },
    { match: /average hourly earnings (?:m\/m|mom)/i, family: "nfp", title: "美國非農就業報告＆失業率", label: "平均時薪月增", imp: "極重要", ord: 3 },
    { match: /average hourly earnings (?:y\/y|yoy)/i, family: "nfp", title: "美國非農就業報告＆失業率", label: "平均時薪年增", imp: "極重要", ord: 4 },
    // FOMC
    { match: /(?:federal funds rate|fed interest rate decision)/i, family: "fomc", title: "美國聯準會 FOMC 利率決議", label: "聯邦基準利率", imp: "極重要", ord: 1 },
    { match: /fomc economic projections/i, family: "fomc", title: "美國聯準會 FOMC 利率決議", label: "經濟預測與點陣圖", imp: "極重要", ord: 2 },
    { match: /fomc statement/i, family: "fomc", title: "美國聯準會 FOMC 利率決議", label: "利率決議聲明", imp: "極重要", ord: 3 },
    { match: /fomc press conference/i, family: "fomc", title: "美國聯準會 FOMC 利率決議", label: "主席會後記者會", imp: "極重要", ord: 4 },
    { match: /fomc (?:meeting )?minutes/i, family: "fomc_min", title: "聯準會 FOMC 會議紀要", label: "會議紀要公布", imp: "重要", ord: 1 },
    // GDP（支援 TradingView GDP Growth Rate QoQ Adv/2nd/3rd/Final 與 FF Advance/Prelim/Final GDP）
    { match: /(?:(?:advance|prelim|final)\s+gdp\s+q\/q|gdp growth rate qoq(?:\s+(?:adv|2nd|3rd|prelim|final))?)/i, family: "gdp", title: "美國 GDP 季增年率", label: "實質 GDP 季增年率", imp: "極重要", ord: 1 },
    { match: /gdp price index/i, family: "gdp", title: "美國 GDP 季增年率", label: "GDP 物價平減指數", imp: "極重要", ord: 2 },
    // 零售銷售
    { match: /retail sales control group/i, family: "retail", title: "美國零售銷售數據", label: "控制組零售月增", imp: "極重要", ord: 3 },
    { match: /(?:core retail sales (?:m\/m|mom)|retail sales ex autos (?:m\/m|mom))/i, family: "retail", title: "美國零售銷售數據", label: "核心零售銷售月增", imp: "極重要", ord: 2 },
    { match: /^retail sales (?:m\/m|mom)/i, family: "retail", title: "美國零售銷售數據", label: "整體零售銷售月增", imp: "極重要", ord: 1 },
    // PMI / ISM
    { match: /ism manufacturing pmi/i, family: "ism_mfg", title: "美國 ISM 製造業 PMI", label: "ISM 製造業 PMI", imp: "極重要", ord: 1 },
    { match: /ism (?:services|non-manufacturing) pmi/i, family: "ism_svc", title: "美國 ISM 服務業 PMI", label: "ISM 服務業 PMI", imp: "極重要", ord: 1 },
    { match: /s&p global (?:us )?manufacturing pmi/i, family: "sp_pmi", title: "美國 S&P Global PMI", label: "製造業 PMI", imp: "重要", ord: 1 },
    { match: /s&p global (?:us )?services pmi/i, family: "sp_pmi", title: "美國 S&P Global PMI", label: "服務業 PMI", imp: "重要", ord: 2 },
    // ADP / 失業金 / JOLTS
    { match: /adp (?:non-farm )?employment/i, family: "adp", title: "美國 ADP 小非農就業", label: "ADP 就業變動", imp: "重要", ord: 1 },
    { match: /(?:initial jobless claims|unemployment claims)/i, family: "claims", title: "美國初領失業金人數", label: "初領失業金人數", imp: "重要", ord: 1 },
    { match: /continuing jobless claims/i, family: "claims", title: "美國初領失業金人數", label: "續領失業金人數", imp: "重要", ord: 2 },
    { match: /jolts job openings/i, family: "jolts", title: "美國 JOLTS 職位空缺數", label: "JOLTS 職位空缺", imp: "重要", ord: 1 },
    // 消費信心 / 耐用品 / 個人收支 / 房市 / 聯準會主席
    { match: /michigan consumer sentiment/i, family: "umich", title: "美國密大消費者信心指數", label: "密大消費信心", imp: "重要", ord: 1 },
    { match: /cb consumer confidence/i, family: "cb_conf", title: "美國 CB 諮商會消費信心", label: "CB 消費信心", imp: "重要", ord: 1 },
    { match: /durable goods orders ex trans|core durable goods/i, family: "durable", title: "美國耐用品訂單月增", label: "核心耐用品月增", imp: "重要", ord: 2 },
    { match: /durable goods orders (?:m\/m|mom)/i, family: "durable", title: "美國耐用品訂單月增", label: "耐用品訂單月增", imp: "重要", ord: 1 },
    { match: /personal spending (?:m\/m|mom)/i, family: "pce", title: "美國 PCE 個人消費支出物價", label: "個人支出月增", imp: "重要", ord: 5 },
    { match: /personal income (?:m\/m|mom)/i, family: "pce", title: "美國 PCE 個人消費支出物價", label: "個人所得月增", imp: "重要", ord: 6 },
    { match: /building permits/i, family: "housing", title: "美國房市開工＆營建許可", label: "營建許可", imp: "重要", ord: 1 },
    { match: /housing starts/i, family: "housing", title: "美國房市開工＆營建許可", label: "新屋開工", imp: "重要", ord: 2 },
    { match: /new home sales/i, family: "home_sales", title: "美國新屋／成屋銷售", label: "新屋銷售", imp: "重要", ord: 1 },
    { match: /existing home sales/i, family: "home_sales", title: "美國新屋／成屋銷售", label: "成屋銷售", imp: "重要", ord: 2 },
    { match: /philly fed manufacturing|philadelphia fed manufacturing/i, family: "fed_mfg", title: "美國地區聯儲製造業指數", label: "費城聯儲製造業", imp: "重要", ord: 1 },
    { match: /ny empire state manufacturing/i, family: "fed_mfg", title: "美國地區聯儲製造業指數", label: "紐約聯儲製造業", imp: "重要", ord: 2 },
    { match: /fed chair powell speaks/i, family: "powell", title: "聯準會主席鮑爾公開談話", label: "主席談話", imp: "極重要", ord: 1 }
  ];

  const groups = new Map();
  for (const item of rawArr) {
    if (!item || typeof item !== "object") continue;
    const country = String(item.country || "").toUpperCase();
    const impact = String(item.impact || "");
    if (country !== "USD") continue;
    const rawTitle = String(item.title || "").trim();
    if (!rawTitle) continue;
    let rule = null;
    for (const r of FAMILY_RULES) {
      if (r.match.test(rawTitle)) { rule = r; break; }
    }
    if (!rule && impact !== "High") continue;

    const ms = Date.parse(item.date);
    if (!Number.isFinite(ms)) continue;
    const tw = new Date(ms + 8 * 3600000);
    const yyyy = tw.getUTCFullYear();
    const mm = String(tw.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(tw.getUTCDate()).padStart(2, "0");
    const hh = String(tw.getUTCHours()).padStart(2, "0");
    const mi = String(tw.getUTCMinutes()).padStart(2, "0");
    const dateStr = `${yyyy}-${mm}-${dd}`;
    const timeStr = `${hh}:${mi}`;

    const fam = rule ? rule.family : ("usd_" + rawTitle.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 24));
    let gKey = `${dateStr}::${fam}`;
    // 跨來源時差保護：同 family 若相差 <= 1 天自動併入同一張卡片
    if (rule && !groups.has(gKey)) {
      const curDayMs = Date.parse(`${dateStr}T00:00:00Z`);
      for (const [ek, eg] of groups.entries()) {
        if (eg.family === fam && Math.abs(Date.parse(`${eg.date}T00:00:00Z`) - curDayMs) <= 86400000) {
          gKey = ek;
          break;
        }
      }
    }
    if (!groups.has(gKey)) {
      groups.set(gKey, {
        id: `ff-${fam}-${dateStr}`,
        family: fam,
        date: dateStr,
        time: timeStr,
        importance: rule ? rule.imp : "重要",
        title: rule ? rule.title : `美國 ${rawTitle}`,
        metrics: [],
        autoSource: item._src || "ForexFactory",
        note: "自動同步自全球財經行事曆（台灣時間）"
      });
    }
    const g = groups.get(gKey);
    if (timeStr < g.time) g.time = timeStr;
    const act = String(item.actual || "").trim();
    const fc = String(item.forecast || "").trim();
    const pv = String(item.previous || "").trim();
    if (act && item._src === "TradingView") g.autoSource = "TradingView";
    const lbl = rule ? rule.label : rawTitle;
    const existingM = g.metrics.find((m) => m.label === lbl);
    if (!existingM) {
      g.metrics.push({ label: lbl, actual: act, forecast: fc, prev: pv, _ord: rule ? rule.ord : 99 });
    } else {
      if (!existingM.actual && act) existingM.actual = act;
      if (!existingM.forecast && fc) existingM.forecast = fc;
      if (!existingM.prev && pv) existingM.prev = pv;
    }
  }

  const out = [];
  for (const g of groups.values()) {
    g.metrics.sort((a, b) => a._ord - b._ord);
    const cleanMetrics = g.metrics.map(({ label, actual, forecast, prev }) => ({ label, actual, forecast, prev }));
    const hasAnyActual = cleanMetrics.some((m) => m.actual);
    const hasAnyValue = cleanMetrics.some((m) => m.actual || m.forecast || m.prev);
    const primary = cleanMetrics.find((m) => m.actual && m.forecast) || cleanMetrics[0] || {};
    const surprise = primary.actual && primary.forecast
      ? _evalEconSurprise(g.family, primary.label, primary.actual, primary.forecast)
      : null;
    const actualSummary = hasAnyActual
      ? cleanMetrics.filter((m) => m.actual).slice(0, 2).map((m) => `${m.label} ${m.actual}`).join("｜")
      : "";
    const forecastSummary = cleanMetrics.filter((m) => m.forecast).slice(0, 2).map((m) => m.forecast).join("｜");
    const prevSummary = cleanMetrics.filter((m) => m.prev).slice(0, 2).map((m) => m.prev).join("｜");
    out.push({
      id: g.id,
      family: g.family,
      date: g.date,
      time: g.time,
      importance: g.importance,
      title: g.title,
      actual: actualSummary,
      forecast: forecastSummary || primary.forecast || "",
      prev: prevSummary || primary.prev || "",
      surprise: surprise || undefined,
      metrics: hasAnyValue ? cleanMetrics : undefined,
      autoSource: g.autoSource,
      note: g.note
    });
  }
  return out.sort((a, b) => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`));
}

// v4.23：跨裝置無衝突雙向合併（依 _cfgUpdatedAt 保留較新設定，並以 30 天刪除墓碑同步移除動作）
function _mergeCloudState(cloudObj, incomingObj) {
  const now = Date.now();
  const TOMBSTONE_TTL = 30 * 86400000;
  const c = (cloudObj && typeof cloudObj === "object") ? cloudObj : {};
  const inc = (incomingObj && typeof incomingObj === "object") ? incomingObj : {};

  const mergeMapTs = (m1, m2) => {
    const out = {};
    for (const srcMap of [m1, m2]) {
      if (!srcMap || typeof srcMap !== "object") continue;
      for (const [k, v] of Object.entries(srcMap)) {
        const key = String(k || "").trim().toUpperCase();
        const ts = Number(v) || 0;
        if (!key || ts <= 0 || now - ts > TOMBSTONE_TTL) continue;
        if (!out[key] || ts > out[key]) out[key] = ts;
      }
    }
    return out;
  };

  const deletedSymbols = mergeMapTs(c.deletedSymbols, inc.deletedSymbols);
  const deletedEtfs = mergeMapTs(c.deletedEtfs, inc.deletedEtfs);
  const etfAddedAt = mergeMapTs(c.etfAddedAt, inc.etfAddedAt);

  // 1. 自選股依代號合併
  const stockMap = new Map();
  const ingestStock = (s, isIncoming) => {
    if (!s || !s.symbol) return;
    const sym = String(s.symbol).trim().toUpperCase();
    if (!sym) return;
    const ts = Number(s._cfgUpdatedAt) || 0;
    const prev = stockMap.get(sym);
    if (!prev) {
      stockMap.set(sym, { ...s, symbol: sym, _cfgUpdatedAt: ts });
      return;
    }
    const prevTs = Number(prev._cfgUpdatedAt) || 0;
    if (ts > prevTs || (ts === prevTs && isIncoming)) {
      stockMap.set(sym, {
        ...prev,
        ...s,
        symbol: sym,
        price: (Number(s.price) > 0) ? s.price : prev.price,
        _cfgUpdatedAt: ts
      });
    }
  };
  (Array.isArray(c.stocks) ? c.stocks : []).forEach((s) => ingestStock(s, false));
  (Array.isArray(inc.stocks) ? inc.stocks : []).forEach((s) => ingestStock(s, true));

  const mergedStocks = [];
  for (const [sym, stk] of stockMap.entries()) {
    // v4.37：雙向墓碑聯動，避免自選股與 ETF 收藏互相復活已刪除標的
    const delTs = Math.max(deletedSymbols[sym] || 0, deletedEtfs[sym] || 0);
    const cfgTs = Number(stk._cfgUpdatedAt) || 0;
    if (delTs > 0 && delTs > cfgTs) {
      deletedSymbols[sym] = Math.max(deletedSymbols[sym] || 0, delTs);
      continue;
    }
    if (delTs > 0 && cfgTs >= delTs) {
      delete deletedSymbols[sym];
      delete deletedEtfs[sym];
    }
    mergedStocks.push(stk);
  }

  // 2. ETF 自選清單合併（同樣受 deletedSymbols 墓碑保護）
  const etfSet = new Set();
  for (const code of [...(Array.isArray(c.etfWatchlist) ? c.etfWatchlist : []), ...(Array.isArray(inc.etfWatchlist) ? inc.etfWatchlist : [])]) {
    const k = String(code || "").trim().toUpperCase();
    if (!k) continue;
    const delTs = Math.max(deletedEtfs[k] || 0, deletedSymbols[k] || 0);
    const addTs = etfAddedAt[k] || 0;
    if (delTs > 0 && delTs > addTs) {
      deletedEtfs[k] = Math.max(deletedEtfs[k] || 0, delTs);
      continue;
    }
    if (delTs > 0 && addTs >= delTs) {
      delete deletedEtfs[k];
      delete deletedSymbols[k];
    }
    etfSet.add(k);
  }

  // 3. 使用者自訂經濟行事曆事件合併
  const deletedCalIds = {};
  for (const srcMap of [c.deletedCalIds, inc.deletedCalIds]) {
    if (!srcMap || typeof srcMap !== "object") continue;
    for (const [k, v] of Object.entries(srcMap)) {
      const ts = Number(v) || 0;
      if (k && ts > 0 && now - ts <= TOMBSTONE_TTL) {
        if (!deletedCalIds[k] || ts > deletedCalIds[k]) deletedCalIds[k] = ts;
      }
    }
  }
  const calMap = new Map();
  for (const ev of [...(Array.isArray(c.customCalendar) ? c.customCalendar : []), ...(Array.isArray(inc.customCalendar) ? inc.customCalendar : [])]) {
    if (!ev || !ev.id || !ev.date || !ev.title) continue;
    if (deletedCalIds[ev.id]) continue;
    calMap.set(ev.id, ev);
  }

  const cDmTs = Number(c.darkModeUpdatedAt) || 0;
  const incDmTs = Number(inc.darkModeUpdatedAt) || 0;
  const darkMode = incDmTs >= cDmTs && typeof inc.darkMode === "boolean"
    ? inc.darkMode
    : (typeof c.darkMode === "boolean" ? c.darkMode : Boolean(inc.darkMode));
  const darkModeUpdatedAt = Math.max(cDmTs, incDmTs);

  // 4. 大仁哥正2 再平衡設定與紀錄合併（逐檔依 updatedAt 最新勝出）
  const _sanitizeDarenRec = (r) => {
    if (!r || typeof r !== "object") return null;
    const hist = Array.isArray(r.history) ? r.history.slice(0, 40) : [];
    return { ...r, history: hist, updatedAt: Number(r.updatedAt) || 0 };
  };
  let darenRebalance = null;
  const cDr = (c.darenRebalance && typeof c.darenRebalance === "object") ? c.darenRebalance : null;
  const incDr = (inc.darenRebalance && typeof inc.darenRebalance === "object") ? inc.darenRebalance : null;
  if (cDr || incDr) {
    const mergedBySym = {};
    const cMap = (cDr && cDr.bySym && typeof cDr.bySym === "object") ? cDr.bySym : {};
    const iMap = (incDr && incDr.bySym && typeof incDr.bySym === "object") ? incDr.bySym : {};
    const allSyms = new Set([...Object.keys(cMap), ...Object.keys(iMap)]);
    for (const sym of allSyms) {
      if (!/^[0-9A-Z]{4,8}$/.test(sym)) continue;
      const cr = _sanitizeDarenRec(cMap[sym]);
      const ir = _sanitizeDarenRec(iMap[sym]);
      if (cr && ir) {
        mergedBySym[sym] = (ir.updatedAt >= cr.updatedAt) ? ir : cr;
      } else if (ir) {
        mergedBySym[sym] = ir;
      } else if (cr) {
        mergedBySym[sym] = cr;
      }
    }
    const cDrTs = Number(cDr && cDr.updatedAt) || 0;
    const incDrTs = Number(incDr && incDr.updatedAt) || 0;
    darenRebalance = {
      activeSym: (incDrTs >= cDrTs && incDr && incDr.activeSym) ? String(incDr.activeSym) : String((cDr && cDr.activeSym) || (incDr && incDr.activeSym) || "00631L"),
      updatedAt: Math.max(cDrTs, incDrTs),
      bySym: mergedBySym
    };
  }

  return {
    stocks: mergedStocks.slice(0, 60),
    etfWatchlist: [...etfSet].slice(0, 120),
    customCalendar: [...calMap.values()].slice(0, 80),
    deletedSymbols,
    deletedEtfs,
    etfAddedAt,
    deletedCalIds,
    darkMode,
    darkModeUpdatedAt,
    ...(darenRebalance ? { darenRebalance } : {})
  };
}

async function _handlePost(request, env, ctx) {
  try {
    const rawBody = await request.text();
    if (rawBody.length > 180000) return _jsonResponse({ ok: false, error: "payload_too_large" });
    const body = JSON.parse(rawBody || "{}");
    const mode = String(body.mode || "").toLowerCase();
    const auth = await _verifyOrInitSyncKey(env, body.syncKey);
    if (!auth.ok) return _jsonResponse({ ok: false, error: auth.error });

    if (mode === "txf_ha_push") {
      const p = _num(body.price);
      if (isNaN(p) || p <= 1000) return _jsonResponse({ ok: false, error: "invalid_price" });
      const chg = _num(body.change);
      const pct = _num(body.pct);
      const hi = _num(body.high);
      const lo = _num(body.low);
      const nowMs = Date.now();
      const txfObj = {
        price: Math.round(p),
        change: isNaN(chg) ? 0 : Math.round(chg),
        pct: isNaN(pct) ? 0 : +pct.toFixed(2),
        high: (!isNaN(hi) && hi > 0) ? Math.round(hi) : Math.round(p),
        low: (!isNaN(lo) && lo > 0) ? Math.round(lo) : Math.round(p),
        sessionTag: String(body.sessionTag || "").slice(0, 12),
        txfSrc: "taifex_ha",
        mktTs: Number(body.mktTs) > 1500000000 ? Math.floor(Number(body.mktTs)) : Math.floor(nowMs / 1000),
        fetchedAt: nowMs
      };
      // 0 KV 寫入：存於 Worker 記憶體與 Cloudflare Edge Cache（35 秒 TTL）
      _edgeCachePut("v12:ha:txf", JSON.stringify(txfObj), 35, ctx);
      return _jsonResponse({ ok: true, price: txfObj.price, sessionTag: txfObj.sessionTag, txfSrc: "taifex_ha", storedAt: nowMs });
    }

    if (mode === "sync_get") {
      const rawSync = await env.STOCK_KV.get("v11_cloud_state");
      if (!rawSync) return _jsonResponse({ ok: true, data: null, updatedAt: "" });
      const parsedSync = JSON.parse(rawSync);
      const updatedAt = (parsedSync && parsedSync._updatedAt) || (await env.STOCK_KV.get("v11_cloud_state_at")) || "";
      return _jsonResponse({ ok: true, data: parsedSync, updatedAt });
    }

    if (mode === "sync_set") {
      const dataObj = body.data;
      if (!dataObj || typeof dataObj !== "object") return _jsonResponse({ ok: false, error: "invalid_data" });
      const clean = {
        stocks: Array.isArray(dataObj.stocks) ? dataObj.stocks.slice(0, 60) : [],
        etfWatchlist: Array.isArray(dataObj.etfWatchlist) ? dataObj.etfWatchlist.slice(0, 120) : [],
        customCalendar: Array.isArray(dataObj.customCalendar) ? dataObj.customCalendar.slice(0, 80) : [],
        deletedSymbols: (dataObj.deletedSymbols && typeof dataObj.deletedSymbols === "object") ? dataObj.deletedSymbols : {},
        deletedEtfs: (dataObj.deletedEtfs && typeof dataObj.deletedEtfs === "object") ? dataObj.deletedEtfs : {},
        etfAddedAt: (dataObj.etfAddedAt && typeof dataObj.etfAddedAt === "object") ? dataObj.etfAddedAt : {},
        deletedCalIds: (dataObj.deletedCalIds && typeof dataObj.deletedCalIds === "object") ? dataObj.deletedCalIds : {},
        darkMode: Boolean(dataObj.darkMode),
        darkModeUpdatedAt: Number(dataObj.darkModeUpdatedAt) || Date.now(),
        ...(dataObj.darenRebalance && typeof dataObj.darenRebalance === "object" ? { darenRebalance: dataObj.darenRebalance } : {})
      };
      const nowIso = new Date().toISOString();
      clean._updatedAt = nowIso;
      await env.STOCK_KV.put("v11_cloud_state", JSON.stringify(clean));
      return _jsonResponse({ ok: true, updatedAt: nowIso, stocksCount: clean.stocks.length, etfCount: clean.etfWatchlist.length });
    }

    if (mode === "sync_merge") {
      const dataObj = body.data;
      if (!dataObj || typeof dataObj !== "object") return _jsonResponse({ ok: false, error: "invalid_data" });
      let existing = null;
      try {
        const rawSync = await env.STOCK_KV.get("v11_cloud_state");
        if (rawSync) existing = JSON.parse(rawSync);
      } catch (_) {}
      const merged = _mergeCloudState(existing, dataObj);
      const _stripSyncMeta = (obj) => {
        if (!obj || typeof obj !== "object") return "";
        const { _updatedAt, darkModeUpdatedAt, ...rest } = obj;
        return JSON.stringify(rest);
      };
      const isUnchanged = Boolean(existing) && _stripSyncMeta(existing) === _stripSyncMeta(merged);
      const nowIso = isUnchanged && existing._updatedAt ? existing._updatedAt : new Date().toISOString();
      if (!isUnchanged) {
        merged._updatedAt = nowIso;
        await env.STOCK_KV.put("v11_cloud_state", JSON.stringify(merged));
      }
      return _jsonResponse({
        ok: true,
        unchanged: isUnchanged,
        data: merged,
        updatedAt: nowIso,
        stocksCount: merged.stocks.length,
        etfCount: merged.etfWatchlist.length,
        customCalCount: merged.customCalendar.length
      });
    }

    if (mode === "alert_config") {
      let existingCfg = {};
      try {
        const rawC = await env.STOCK_KV.get("v11_alert_cfg");
        if (rawC) existingCfg = JSON.parse(rawC) || {};
      } catch (_) {}
      const clearAll = Boolean(body.clearChannels);
      const dwIn = String(body.discordWebhook || "").trim();
      const ttIn = String(body.telegramToken || "").trim();
      const tcIn = String(body.telegramChatId || "").trim();
      const dw = clearAll ? "" : (dwIn || existingCfg.discordWebhook || "");
      const tt = clearAll ? "" : (ttIn || existingCfg.telegramToken || "");
      const tc = clearAll ? "" : (tcIn || existingCfg.telegramChatId || "");
      const cdMinRaw = Number(body.cooldownMin);
      const cooldownMin = (Number.isFinite(cdMinRaw) && cdMinRaw >= 5 && cdMinRaw <= 1440)
        ? Math.round(cdMinRaw)
        : (Number(existingCfg.cooldownMin) || 60);
      const surgeRaw = body.surgePct !== undefined ? Number(body.surgePct) : (existingCfg.surgePct !== undefined ? Number(existingCfg.surgePct) : 0);
      const surgePct = (Number.isFinite(surgeRaw) && surgeRaw >= 0 && surgeRaw <= 50) ? +surgeRaw.toFixed(1) : 0;
      const priceAlert = body.priceAlert !== undefined ? Boolean(body.priceAlert) : Boolean(existingCfg.priceAlert);
      const chuAlert = body.chuAlert !== undefined ? Boolean(body.chuAlert) : Boolean(existingCfg.chuAlert);
      const macroSignalAlert = body.macroSignalAlert !== undefined ? Boolean(body.macroSignalAlert) : Boolean(existingCfg.macroSignalAlert);
      const validMacroFreqs = new Set(["switch_only", "daily", "repeat"]);
      const macroSignalFreq = validMacroFreqs.has(String(body.macroSignalFreq || ""))
        ? String(body.macroSignalFreq)
        : (validMacroFreqs.has(String(existingCfg.macroSignalFreq || "")) ? String(existingCfg.macroSignalFreq) : "switch_only");
      const dailyReport = body.dailyReport !== undefined ? Boolean(body.dailyReport) : Boolean(existingCfg.dailyReport);
      const econAlert = body.econAlert !== undefined ? Boolean(body.econAlert) : Boolean(existingCfg.econAlert);
      const techKd60m = body.techKd60m !== undefined ? Boolean(body.techKd60m) : Boolean(existingCfg.techKd60m);
      const techMa20 = body.techMa20 !== undefined ? Boolean(body.techMa20) : Boolean(existingCfg.techMa20);
      const techMa60 = body.techMa60 !== undefined ? Boolean(body.techMa60) : Boolean(existingCfg.techMa60);
      const techDailyKd = body.techDailyKd !== undefined ? Boolean(body.techDailyKd) : Boolean(existingCfg.techDailyKd);
      const etfPremAlert = body.etfPremAlert !== undefined ? Boolean(body.etfPremAlert) : Boolean(existingCfg.etfPremAlert);
      const etfExDivAlert = body.etfExDivAlert !== undefined ? Boolean(body.etfExDivAlert) : Boolean(existingCfg.etfExDivAlert);
      const darenRebalAlert = body.darenRebalAlert !== undefined ? Boolean(body.darenRebalAlert) : Boolean(existingCfg.darenRebalAlert);
      const pos2DayTradeAlert = body.pos2DayTradeAlert !== undefined ? Boolean(body.pos2DayTradeAlert) : Boolean(existingCfg.pos2DayTradeAlert);
      const pos2DayTradeSyms = body.pos2DayTradeSyms !== undefined
        ? _sanitizePos2DtSyms(body.pos2DayTradeSyms)
        : _sanitizePos2DtSyms(existingCfg.pos2DayTradeSyms);
      const quietEnabled = body.quietEnabled !== undefined
        ? Boolean(body.quietEnabled)
        : Boolean(existingCfg.quietEnabled);
      const hmRe = /^([01]\d|2[0-3]):[0-5]\d$/;
      const quietStart = hmRe.test(String(body.quietStart || "")) ? String(body.quietStart) : (existingCfg.quietStart || "00:30");
      const quietEnd = hmRe.test(String(body.quietEnd || "")) ? String(body.quietEnd) : (existingCfg.quietEnd || "07:30");
      const quietAllowStop = body.quietAllowStop !== undefined
        ? Boolean(body.quietAllowStop)
        : (existingCfg.quietAllowStop !== undefined ? Boolean(existingCfg.quietAllowStop) : true);

      if (dw && !/^https:\/\/(?:discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/.test(dw)) {
        return _jsonResponse({ ok: false, error: "invalid_discord_webhook" });
      }
      if ((ttIn || tcIn) && (!/^\d{6,15}:[A-Za-z0-9_-]{20,60}$/.test(tt) || !/^-?\d{5,20}$/.test(tc))) {
        return _jsonResponse({ ok: false, error: "invalid_telegram_config" });
      }
      await env.STOCK_KV.put("v11_alert_cfg", JSON.stringify({
        discordWebhook: dw, telegramToken: tt, telegramChatId: tc,
        cooldownMin, surgePct, priceAlert, chuAlert, macroSignalAlert, macroSignalFreq, dailyReport, econAlert, techKd60m, techMa20, techMa60, techDailyKd, etfPremAlert, etfExDivAlert, darenRebalAlert, pos2DayTradeAlert, pos2DayTradeSyms, quietEnabled, quietStart, quietEnd, quietAllowStop
      }));
      return _jsonResponse({
        ok: true, hasDiscord: !!dw, hasTelegram: !!(tt && tc),
        cooldownMin, surgePct, priceAlert, chuAlert, macroSignalAlert, macroSignalFreq, dailyReport, econAlert, techKd60m, techMa20, techMa60, techDailyKd, etfPremAlert, etfExDivAlert, darenRebalAlert, pos2DayTradeAlert, pos2DayTradeSyms, quietEnabled, quietStart, quietEnd, quietAllowStop
      });
    }

    if (mode === "alert_status") {
      const [cfgRaw, stateRaw, cronRaw] = await Promise.all([
        env.STOCK_KV.get("v11_alert_cfg"),
        env.STOCK_KV.get("v11_cloud_state"),
        env.STOCK_KV.get("v11_cron_status")
      ]);
      let cfg = {}, cloud = {}, cronStatus = null;
      try { if (cfgRaw) cfg = JSON.parse(cfgRaw) || {}; } catch (_) {}
      try { if (stateRaw) cloud = JSON.parse(stateRaw) || {}; } catch (_) {}
      try { if (cronRaw) cronStatus = JSON.parse(cronRaw) || null; } catch (_) {}
      const stocks = Array.isArray(cloud.stocks) ? cloud.stocks : [];
      const monitored = stocks
        .filter((s) => s && s.symbol && (Number(s.targetPrice) > 0 || Number(s.stopPrice) > 0 || Number(s.trailPct) > 0))
        .map((s) => ({
          symbol: String(s.symbol).toUpperCase(),
          name: s.name || s.symbol,
          market: s.market || "TW",
          targetPrice: Number(s.targetPrice) || 0,
          stopPrice: Number(s.stopPrice) || 0,
          trailPct: Number(s.trailPct) || 0,
          alertRepeat: (s.alertRepeat === "once" || s.alertRepeat === "daily") ? s.alertRepeat : "repeat"
        }));
      const rawChat = String(cfg.telegramChatId || "");
      const maskedChatId = rawChat.length > 4 ? (rawChat.slice(0, 2) + "***" + rawChat.slice(-2)) : (rawChat ? "***" : "");
      return _jsonResponse({
        ok: true,
        hasDiscord: !!cfg.discordWebhook,
        hasTelegram: !!(cfg.telegramToken && cfg.telegramChatId),
        maskedChatId,
        cooldownMin: Number(cfg.cooldownMin) || 60,
        surgePct: cfg.surgePct !== undefined ? Number(cfg.surgePct) : 0,
        priceAlert: Boolean(cfg.priceAlert),
        chuAlert: Boolean(cfg.chuAlert),
        macroSignalAlert: Boolean(cfg.macroSignalAlert),
        macroSignalFreq: ["switch_only", "daily", "repeat"].includes(String(cfg.macroSignalFreq || "")) ? String(cfg.macroSignalFreq) : "switch_only",
        dailyReport: Boolean(cfg.dailyReport),
        econAlert: Boolean(cfg.econAlert),
        techKd60m: Boolean(cfg.techKd60m),
        techMa20: Boolean(cfg.techMa20),
        techMa60: Boolean(cfg.techMa60),
        techDailyKd: Boolean(cfg.techDailyKd),
        etfPremAlert: Boolean(cfg.etfPremAlert),
        etfExDivAlert: Boolean(cfg.etfExDivAlert),
        darenRebalAlert: Boolean(cfg.darenRebalAlert),
        pos2DayTradeAlert: Boolean(cfg.pos2DayTradeAlert),
        pos2DayTradeSyms: _sanitizePos2DtSyms(cfg.pos2DayTradeSyms),
        quietEnabled: Boolean(cfg.quietEnabled),
        quietStart: cfg.quietStart || "00:30",
        quietEnd: cfg.quietEnd || "07:30",
        quietAllowStop: cfg.quietAllowStop !== undefined ? Boolean(cfg.quietAllowStop) : true,
        monitoredCount: monitored.length,
        monitoredStocks: monitored,
        cronStatus
      });
    }

    if (mode === "run_price_alert_now") {
      const runRes = await _checkPriceAlerts(env, ctx, { force: true, bypassCooldown: Boolean(body.bypassCooldown), source: "manual" });
      return _jsonResponse(runRes);
    }

    if (mode === "test_alert") {
      const cfgRaw = await env.STOCK_KV.get("v11_alert_cfg");
      const cfg = cfgRaw ? JSON.parse(cfgRaw) : {};
      const res = await _sendPushNotification(cfg, "🔔【每日股市&ETF 測試推播】Cloudflare Workers 連線成功！離線關掉網頁後，系統每 5 分鐘將自動巡檢你的目標價與停損價並推播通知。");
      if (!res.length) return _jsonResponse({ ok: false, error: "no_channel_configured" });
      return _jsonResponse({ ok: res.some((x) => x.ok), results: res });
    }


    if (mode === "test_pos2_daytrade_alert") {
      const cfgRawP = await env.STOCK_KV.get("v11_alert_cfg");
      const cfgP = cfgRawP ? JSON.parse(cfgRawP) : {};
      const reqSyms = Array.isArray(body.syms) && body.syms.length
        ? _sanitizePos2DtSyms(body.syms)
        : _sanitizePos2DtSyms(cfgP.pos2DayTradeSyms);
      const targetSyms = reqSyms.length ? reqSyms : POS2_DT_UNIVERSE.map((x) => x.sym);
      const scanP = await _computePos2DayTradeAll(env, ctx, { syms: targetSyms, bypassCache: true });
      const msgP = _formatPos2DtTestMessage(scanP, reqSyms);
      const resP = await _sendPushNotification(cfgP, msgP);
      if (!resP.length) return _jsonResponse({ ok: false, error: "no_channel_configured" });
      return _jsonResponse({ ok: resP.some((x) => x.ok), results: resP, preview: msgP, itemsCount: (scanP.items || []).length });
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

    if (mode === "test_macro_signal") {
      const cfgRawM = await env.STOCK_KV.get("v11_alert_cfg");
      const cfgM = cfgRawM ? JSON.parse(cfgRawM) : {};
      const sigM = await _computeMacroSignal3State(env, true);
      const msgM = _formatMacroSignalPushMessage(sigM, false);
      const resM = await _sendPushNotification(cfgM, msgM);
      if (!resM.length) return _jsonResponse({ ok: false, error: "no_channel_configured" });
      return _jsonResponse({ ok: resM.some((x) => x.ok), results: resM, signal: sigM });
    }

    return _jsonResponse({ ok: false, error: "unknown_mode" });
  } catch (err) {
    return _jsonResponse({ ok: false, error: err instanceof SyntaxError ? "invalid_json" : "internal_error" });
  }
}

// ==================== Cron 排程：盤中到價推播 ＋ 盤後朱家泓每日掃描 ====================

async function _checkPriceAlerts(env, ctx, opts = {}) {
  const nowIso = new Date().toISOString();
  if (!env || !env.STOCK_KV) return { ok: false, error: "kv_not_bound" };
  const force = Boolean(opts.force);
  const bypassCooldown = Boolean(opts.bypassCooldown);
  const source = opts.source || "cron";
  const mf = _getMarketSessionFlags(false);

  const [cfgRaw, stateRaw, prevCronRaw] = await Promise.all([
    env.STOCK_KV.get("v11_alert_cfg"),
    env.STOCK_KV.get("v11_cloud_state"),
    env.STOCK_KV.get("v11_cron_status")
  ]);
  let prevCron = {};
  try { if (prevCronRaw) prevCron = JSON.parse(prevCronRaw) || {}; } catch (_) {}

  const saveCronStatus = async (checkedCount, triggeredAlerts) => {
    const prevRec = Array.isArray(prevCron.recentAlerts) ? prevCron.recentAlerts : [];
    const nextRec = triggeredAlerts.length
      ? [...triggeredAlerts.map((text) => ({ at: nowIso, text })), ...prevRec].slice(0, 10)
      : prevRec;
    const statusObj = {
      lastRunAt: nowIso,
      source,
      twOpen: !!mf.isTwOpen,
      usOpen: !!mf.isUsRegularOpen,
      usExtOpen: !!mf.isUsExtOpen,
      checkedCount,
      triggeredCount: triggeredAlerts.length,
      lastTriggeredAt: triggeredAlerts.length ? nowIso : (prevCron.lastTriggeredAt || ""),
      recentAlerts: nextRec
    };
    const prevRunMs = prevCron.lastRunAt ? Date.parse(prevCron.lastRunAt) : 0;
    const anyMarketOpen = Boolean(mf.isTwOpen || mf.isUsExtOpen);
    const prevAnyOpen = Boolean(prevCron.twOpen || prevCron.usExtOpen);
    const shouldPersistStatus =
      triggeredAlerts.length > 0 ||
      source === "manual" ||
      !prevRunMs ||
      anyMarketOpen !== prevAnyOpen ||
      (anyMarketOpen && (Date.now() - prevRunMs) >= 30 * 60 * 1000);
    if (shouldPersistStatus) {
      try { await env.STOCK_KV.put("v11_cron_status", JSON.stringify(statusObj)); } catch (_) {}
    }
    return statusObj;
  };

  if (!cfgRaw || !stateRaw) {
    await saveCronStatus(0, []);
    return { ok: false, error: !cfgRaw ? "no_channel_configured" : "no_cloud_state" };
  }

  let cfg = null, cloud = null;
  try { cfg = JSON.parse(cfgRaw); cloud = JSON.parse(stateRaw); } catch (_) {
    await saveCronStatus(0, []);
    return { ok: false, error: "invalid_kv_state" };
  }
  const hasChannel = !!(cfg.discordWebhook || (cfg.telegramToken && cfg.telegramChatId));
  const stocks = Array.isArray(cloud.stocks) ? cloud.stocks : [];
  const surgePct = cfg.surgePct !== undefined ? Number(cfg.surgePct) : 0;
  const wantPriceAlert = force || Boolean(cfg.priceAlert);
  const activeSymSet = new Set();
  const twSyms = [], usSyms = [];
  stocks.forEach((s) => {
    const sym = String(s.symbol || "").trim().toUpperCase();
    if (!sym) return;
    activeSymSet.add(sym);
    const hasRule = (wantPriceAlert && (Number(s.targetPrice) > 0 || Number(s.stopPrice) > 0 || Number(s.trailPct) > 0)) || surgePct > 0;
    if (!hasRule) return;
    const isCrypto = /-USD$/.test(sym);
    if (s.market === "TW") {
      if (force || mf.isTwOpen) twSyms.push(sym);
    } else {
      if (force || isCrypto || mf.isUsRegularOpen || mf.isUsExtOpen) usSyms.push(sym);
    }
  });

  if (!twSyms.length && !usSyms.length) {
    await saveCronStatus(0, []);
    return { ok: true, checkedCount: 0, triggeredCount: 0, alerts: [], checkedAt: nowIso, note: "no_active_market_or_rules" };
  }

  // v4.37：Cron 巡檢改帶入 lane=watchlist，同步使用 ETF 富果＋個股證交所 MIS＋Yahoo 零延遲專線
  const qParams = new URLSearchParams({ lane: "watchlist", tw: twSyms.join(","), us: usSyms.join(","), nocache: "1" });
  const qResp = await _handleQuotesAndFull(qParams, "", ctx, env);
  const resObj = await qResp.json();
  const quotes = resObj && resObj.quotes ? resObj.quotes : {};

  let coolMap = {};
  try { coolMap = JSON.parse((await env.STOCK_KV.get("v11_alert_cooldown")) || "{}"); } catch (_) {}
  const nowMs = Date.now();
  // v4.52：自動清理已移除標的或過期冷卻紀錄（:ONCE: 保留 180 天，:PEAK 隨標的保留）
  const twYmd = new Date(nowMs + 8 * 3600000).toISOString().slice(0, 10);
  for (const [ck, cTs] of Object.entries(coolMap)) {
    const baseSym = ck.split(":")[0];
    if (baseSym && !activeSymSet.has(baseSym)) {
      delete coolMap[ck];
      continue;
    }
    if (ck.endsWith(":PEAK")) {
      if (!(Number(cTs) > 0)) delete coolMap[ck];
      continue;
    }
    const maxAgeMs = ck.includes(":ONCE:") ? (180 * 86400000) : (7 * 86400000);
    if (!Number(cTs) || (nowMs - Number(cTs)) > maxAgeMs) {
      delete coolMap[ck];
    }
  }
  const cooldownMs = Math.max(5, Number(cfg.cooldownMin) || 60) * 60000;
  const _inQuietHours = (() => {
    if (!cfg.quietEnabled || force) return false;
    const twNow = new Date(nowMs + 8 * 3600000);
    const curM = twNow.getUTCHours() * 60 + twNow.getUTCMinutes();
    const toM = (str, def) => {
      const m = String(str || "").match(/^(\d{2}):(\d{2})$/);
      return m ? (Number(m[1]) * 60 + Number(m[2])) : def;
    };
    const sM = toM(cfg.quietStart, 30);
    const eM = toM(cfg.quietEnd, 450);
    return sM <= eM ? (curM >= sM && curM <= eM) : (curM >= sM || curM <= eM);
  })();
  const quietAllowStop = cfg.quietAllowStop !== undefined ? Boolean(cfg.quietAllowStop) : true;

  const alerts = [];
  const skippedByCooldown = [];
  let coolDirty = false;

  const _checkNotifyGate = (baseKey, repeatMode, thresholdSig, minCooldownMs) => {
    if (bypassCooldown) {
      const lk = repeatMode === "once" ? (baseKey + ":ONCE:" + thresholdSig) : repeatMode === "daily" ? (baseKey + ":DAY:" + twYmd) : baseKey;
      return { ok: true, lockKey: lk };
    }
    if (repeatMode === "once") {
      const onceKey = baseKey + ":ONCE:" + thresholdSig;
      if (coolMap[onceKey]) return { ok: false, reason: "已通知一次", lockKey: onceKey };
      return { ok: true, lockKey: onceKey };
    }
    if (repeatMode === "daily") {
      const dayKey = baseKey + ":DAY:" + twYmd;
      if (coolMap[dayKey]) return { ok: false, reason: "今日已通知", lockKey: dayKey };
      return { ok: true, lockKey: dayKey };
    }
    if (!coolMap[baseKey] || nowMs - coolMap[baseKey] >= minCooldownMs) {
      return { ok: true, lockKey: baseKey };
    }
    return { ok: false, reason: "冷卻中", lockKey: baseKey };
  };
  const _recordNotified = (baseKey, lockKey) => {
    coolMap[baseKey] = nowMs;
    if (lockKey && lockKey !== baseKey) {
      if (lockKey.includes(":ONCE:")) {
        const prefix = baseKey + ":ONCE:";
        for (const ck of Object.keys(coolMap)) {
          if (ck.startsWith(prefix) && ck !== lockKey) delete coolMap[ck];
        }
      }
      coolMap[lockKey] = nowMs;
    }
    coolDirty = true;
  };

  stocks.forEach((s) => {
    const sym = String(s.symbol || "").trim().toUpperCase();
    const q = quotes[sym];
    if (!q || typeof q.price !== "number" || q.price <= 0) return;
    const isUsLike = s.market === "US" || /-USD$/.test(sym);
    const extFreshVsReg = !(Number(q.extTs) > 0 && Number(q.mktTs) > 0 && Number(q.extTs) < Number(q.mktTs) - 60);
    const extRecentForAlert = !(Number(q.extTs) > 0 && (Math.floor(nowMs / 1000) - Number(q.extTs)) > 3600);
    const useExt = isUsLike && !mf.isUsRegularOpen && typeof q.extPrice === "number" && q.extPrice > 0 && extFreshVsReg && extRecentForAlert;
    const activePrice = useExt ? q.extPrice : q.price;
    const activePct = useExt && typeof q.extPct === "number" ? q.extPct : Number(q.pct);
    const tag = useExt ? "（" + (q.extLabel || "盤後") + "）" : "";
    const tp = Number(s.targetPrice) || 0, sp = Number(s.stopPrice) || 0, trPct = Number(s.trailPct) || 0;
    const repeatMode = (s.alertRepeat === "once" || s.alertRepeat === "daily") ? s.alertRepeat : "repeat";
    const cur = isUsLike ? "$" : "";
    const navTag = (!isUsLike && /^00/.test(sym) && typeof q.estNav === "number" && q.estNav > 0 && typeof q.premPct === "number")
      ? `｜淨值 ${q.estNav.toFixed(2)} (${q.premPct >= 0 ? "+" : ""}${q.premPct.toFixed(2)}%)`
      : "";

    if (wantPriceAlert && tp > 0 && activePrice >= tp && !_inQuietHours) {
      const kH = sym + ":HIGH";
      const gate = _checkNotifyGate(kH, repeatMode, String(tp), cooldownMs);
      if (gate.ok) {
        alerts.push("📈【達目標價】" + (s.name || sym) + " (" + sym + ") 現價 " + cur + activePrice.toFixed(2) + tag + " ≥ 目標 " + cur + tp + navTag);
        _recordNotified(kH, gate.lockKey);
      } else {
        skippedByCooldown.push(sym + " 達目標價（" + gate.reason + "）");
      }
    }
    if (wantPriceAlert && sp > 0 && activePrice <= sp && (!_inQuietHours || quietAllowStop)) {
      const kL = sym + ":LOW";
      const gate = _checkNotifyGate(kL, repeatMode, String(sp), cooldownMs);
      if (gate.ok) {
        alerts.push("📉【觸及停損】" + (s.name || sym) + " (" + sym + ") 現價 " + cur + activePrice.toFixed(2) + tag + " ≤ 停損 " + cur + sp + navTag);
        _recordNotified(kL, gate.lockKey);
      } else {
        skippedByCooldown.push(sym + " 觸及停損（" + gate.reason + "）");
      }
    }
    if (wantPriceAlert && trPct > 0) {
      const kP = sym + ":PEAK";
      const prevPeak = Math.max(Number(s.trailPeak) || 0, Number(coolMap[kP]) || 0);
      const peak = Math.max(prevPeak, activePrice);
      if (prevPeak <= 0 || activePrice >= prevPeak * 1.015) {
        coolMap[kP] = +activePrice.toFixed(2);
        coolDirty = true;
      }
      if (peak > 0 && activePrice <= peak * (1 - trPct / 100) && (!_inQuietHours || quietAllowStop)) {
        const kT = sym + ":TRAIL";
        const dropPct = (((peak - activePrice) / peak) * 100).toFixed(2);
        const gate = _checkNotifyGate(kT, repeatMode, String(trPct), cooldownMs);
        if (gate.ok) {
          alerts.push("🔻【移動停利】" + (s.name || sym) + " (" + sym + ") 自高點 " + cur + peak.toFixed(2) + " 回落 " + dropPct + "% → 現價 " + cur + activePrice.toFixed(2) + tag + navTag);
          _recordNotified(kT, gate.lockKey);
        } else {
          skippedByCooldown.push(sym + " 移動停利（" + gate.reason + "）");
        }
      }
    }
    if (surgePct > 0 && Number.isFinite(activePct) && Math.abs(activePct) >= surgePct && !_inQuietHours) {
      const dir = activePct >= 0 ? "UP" : "DN";
      const kS = sym + ":SURGE:" + dir;
      const gate = _checkNotifyGate(kS, repeatMode, twYmd, Math.max(cooldownMs, 4 * 3600000));
      if (gate.ok) {
        const icon = activePct >= 0 ? "🚀【盤中急漲】" : "⚡【盤中急跌】";
        alerts.push(icon + (s.name || sym) + " (" + sym + ") " + (activePct >= 0 ? "+" : "") + activePct.toFixed(2) + "% 現價 " + cur + activePrice.toFixed(2) + tag + navTag);
        _recordNotified(kS, gate.lockKey);
      } else {
        skippedByCooldown.push(sym + " 盤中急漲急跌（" + gate.reason + "）");
      }
    }
  });

  let pushResults = [];
  if (coolDirty && (alerts.length || hasChannel)) {
    await env.STOCK_KV.put("v11_alert_cooldown", JSON.stringify(coolMap));
  }
  if (alerts.length && hasChannel) {
    pushResults = await _sendPushNotification(cfg, "🚨 每日股市離線到價提醒\n" + alerts.join("\n"));
  }
  const checkedCount = twSyms.length + usSyms.length;
  await saveCronStatus(checkedCount, alerts);
  return {
    ok: true,
    checkedCount,
    triggeredCount: alerts.length,
    alerts,
    skippedByCooldown,
    pushResults,
    checkedAt: nowIso
  };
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
  if (!cfg || typeof cfg !== "object" || !cfg.chuAlert) return;
  if (!(cfg.discordWebhook || (cfg.telegramToken && cfg.telegramChatId))) return;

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


async function _detectCloseTechSignals(sym, market, opts = {}, liveCloseObj = null) {
  const cands = market === "TW" && !/\.TWO?$/.test(sym) ? [sym + ".TW", sym + ".TWO"] : [sym];
  let bars = null;
  for (const cSym of cands) {
    const r = await _fetchSafe(
      "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(cSym) + "?interval=1d&range=6mo&_t=" + Date.now(),
      { headers: BASE_HEADERS },
      3500
    );
    if (!r.ok || !r.text) continue;
    try {
      const r0 = ((JSON.parse(r.text).chart || {}).result || [])[0];
      if (!r0 || !Array.isArray(r0.timestamp)) continue;
      const q0 = ((r0.indicators || {}).quote || [])[0] || {};
      const tmp = [];
      for (let i = 0; i < r0.timestamp.length; i++) {
        const cl = q0.close && q0.close[i];
        if (typeof cl === "number" && !isNaN(cl) && cl > 0) {
          const hi = q0.high && q0.high[i], lo = q0.low && q0.low[i];
          const dt = new Date(r0.timestamp[i] * 1000 + (market === "TW" ? 8 * 3600000 : -5 * 3600000));
          const ymd = dt.toISOString().slice(0, 10);
          tmp.push({
            d: ymd,
            h: Math.max(typeof hi === "number" && hi > 0 ? hi : cl, cl),
            l: Math.min(typeof lo === "number" && lo > 0 ? lo : cl, cl),
            c: cl
          });
        }
      }
      if (tmp.length >= 21) { bars = tmp; break; }
    } catch (_) {}
  }
  if (!bars || bars.length < 21) return [];
  // v5.11：若 Yahoo 尚未補上當日收盤棒，自動補入官方收盤價（含分割/單位異常比例保護），確保月線／季線／日KD 判定精準對齊當日收盤
  if (liveCloseObj && liveCloseObj.price > 0 && liveCloseObj.ymd) {
    const lastBar = bars[bars.length - 1];
    const ratio = lastBar && lastBar.c > 0 ? (liveCloseObj.price / lastBar.c) : 1;
    if (ratio > 0.4 && ratio < 2.5) {
      if (lastBar.d < liveCloseObj.ymd) {
        bars.push({
          d: liveCloseObj.ymd,
          h: Math.max(liveCloseObj.high || liveCloseObj.price, liveCloseObj.price),
          l: Math.min(liveCloseObj.low || liveCloseObj.price, liveCloseObj.price),
          c: liveCloseObj.price
        });
      } else if (lastBar.d === liveCloseObj.ymd) {
        lastBar.c = liveCloseObj.price;
        if (liveCloseObj.high > 0) lastBar.h = Math.max(lastBar.h, liveCloseObj.high);
        if (liveCloseObj.low > 0) lastBar.l = Math.min(lastBar.l, liveCloseObj.low);
      }
    }
  }

  const n = bars.length;
  const smaAt = (endIdx, len) => {
    if (endIdx + 1 < len) return null;
    let s = 0;
    for (let j = endIdx - len + 1; j <= endIdx; j++) s += bars[j].c;
    return +(s / len).toFixed(2);
  };
  const close = bars[n - 1].c, prevClose = bars[n - 2].c;
  const ma20 = smaAt(n - 1, 20), prevMa20 = smaAt(n - 2, 20);
  const ma60 = smaAt(n - 1, 60), prevMa60 = smaAt(n - 2, 60);

  let kVal = 50, dVal = 50, prevK = 50, prevD = 50;
  for (let ki = 0; ki < n; ki++) {
    const st = Math.max(0, ki - 8);
    let hi9 = -1e9, lo9 = 1e9;
    for (let kj = st; kj <= ki; kj++) {
      if (bars[kj].h > hi9) hi9 = bars[kj].h;
      if (bars[kj].l < lo9) lo9 = bars[kj].l;
    }
    const rsv = hi9 > lo9 ? ((bars[ki].c - lo9) / (hi9 - lo9)) * 100 : 50;
    if (ki === n - 1) { prevK = kVal; prevD = dVal; }
    kVal = (2 / 3) * kVal + (1 / 3) * rsv;
    dVal = (2 / 3) * dVal + (1 / 3) * kVal;
  }
  const k9 = +kVal.toFixed(1), d9 = +dVal.toFixed(1);
  const pk9 = +prevK.toFixed(1), pd9 = +prevD.toFixed(1);

  const chkMa20 = opts.ma20 !== false;
  const chkMa60 = opts.ma60 !== false;
  const chkKd = opts.dailyKd !== false;
  const signals = [];
  if (chkMa20 && ma20 && prevMa20) {
    if (prevClose >= prevMa20 && close < ma20) signals.push(`⚠️ 跌破月線(20MA ${ma20})`);
    else if (prevClose <= prevMa20 && close > ma20) signals.push(`✅ 站回月線(20MA ${ma20})`);
  }
  if (chkMa60 && ma60 && prevMa60) {
    if (prevClose >= prevMa60 && close < ma60) signals.push(`🚨 跌破季線(60MA ${ma60})`);
    else if (prevClose <= prevMa60 && close > ma60) signals.push(`🚀 站回季線(60MA ${ma60})`);
  }
  if (chkKd) {
    if (pk9 <= pd9 && k9 > d9) {
      signals.push(k9 <= 35 ? `✨ 日KD低檔黃金交叉(${k9}/${d9})` : `📈 日KD黃金交叉(${k9}/${d9})`);
    } else if (pk9 >= pd9 && k9 < d9) {
      signals.push(k9 >= 70 ? `🔻 日KD高檔死亡交叉(${k9}/${d9})` : `📉 日KD死亡交叉(${k9}/${d9})`);
    }
  }
  return signals;
}

async function _checkDailyCloseReport(env, ctx) {
  if (!env || !env.STOCK_KV) return;
  const nowMs = Date.now();
  const twNow = new Date(nowMs + 8 * 3600000);
  const twDow = twNow.getUTCDay();
  const twMin = twNow.getUTCHours() * 60 + twNow.getUTCMinutes();
  const twYmd = _fmtYmdUtc(twNow);

  const isTwWindow = twDow >= 1 && twDow <= 5 && !TW_HOLIDAYS[twYmd] && twMin >= 825 && twMin <= 855; // 13:45-14:15 TW（收盤撮合與淨值穩定後）

  let etDay = 0, etMin = 0, etYmd = "";
  try {
    const etParts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false
    }).formatToParts(new Date(nowMs));
    const wdMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    const gv = (t) => (etParts.find((p) => p.type === t) || {}).value || "";
    etDay = wdMap[gv("weekday")] ?? 0;
    etMin = (parseInt(gv("hour") || "0", 10) % 24) * 60 + parseInt(gv("minute") || "0", 10);
    etYmd = gv("year") + "-" + gv("month") + "-" + gv("day");
  } catch (_) {}
  const isUsWindow = etDay >= 1 && etDay <= 5 && !US_HOLIDAYS[etYmd] && etMin >= 965 && etMin <= 985; // 16:05-16:25 ET

  if (!isTwWindow && !isUsWindow) return;
  const targetMkt = isTwWindow ? "TW" : "US";
  const reportKey = targetMkt + ":" + (isTwWindow ? twYmd : etYmd);

  const [cfgRaw, stateRaw, sentRaw] = await Promise.all([
    env.STOCK_KV.get("v11_alert_cfg"),
    env.STOCK_KV.get("v11_cloud_state"),
    env.STOCK_KV.get("v11_daily_report_at")
  ]);
  if (!cfgRaw || !stateRaw || sentRaw === reportKey) return;
  let cfg = null, cloud = null;
  try { cfg = JSON.parse(cfgRaw); cloud = JSON.parse(stateRaw); } catch (_) { return; }
  const wantDaily = Boolean(cfg && cfg.dailyReport);
  const wantMa20 = Boolean(cfg && cfg.techMa20);
  const wantMa60 = Boolean(cfg && cfg.techMa60);
  const wantDailyKd = Boolean(cfg && cfg.techDailyKd);
  const wantTech = wantMa20 || wantMa60 || wantDailyKd;
  if (!cfg || (!wantDaily && !wantTech)) return;
  if (!(cfg.discordWebhook || (cfg.telegramToken && cfg.telegramChatId))) return;

  const list = (Array.isArray(cloud.stocks) ? cloud.stocks : []).filter((s) => s && s.symbol && s.market === targetMkt);
  if (!list.length) return;

  const syms = list.map((s) => String(s.symbol).trim().toUpperCase());
  const ymdLbl = isTwWindow ? twYmd : etYmd;
  // v5.11：台股收盤日報改走 lane=watchlist（官方 MIS＋富果＋即時淨值/折溢價），並把真實收盤價注入技術面異動計算
  const resObj = (wantDaily || wantTech)
    ? await _handleQuotesAndFull(new URLSearchParams(targetMkt === "TW" ? { lane: "watchlist", tw: syms.join(","), force: "1", nocache: "1" } : { lane: "watchlist", us: syms.join(","), force: "1", nocache: "1" }), "", ctx, env).then((r) => r.json())
    : { quotes: {} };
  const quotes = resObj && resObj.quotes ? resObj.quotes : {};
  const techSigArr = wantTech
    ? await Promise.all(list.slice(0, 12).map(async (s) => {
        const sym = String(s.symbol).trim().toUpperCase();
        const q = quotes[sym];
        const liveCloseObj = (q && q.price > 0) ? { ymd: ymdLbl, price: q.price, high: q.high, low: q.low } : null;
        const sigs = await _detectCloseTechSignals(sym, targetMkt, { ma20: wantMa20, ma60: wantMa60, dailyKd: wantDailyKd }, liveCloseObj);
        return sigs.length ? `• ${s.name && s.name !== sym ? s.name + " (" + sym + ")" : sym}：${sigs.join("、")}` : null;
      }))
    : [];
  const techLines = (techSigArr || []).filter(Boolean);

  const cur = targetMkt === "US" ? "$" : "";
  const dec = targetMkt === "US" ? 2 : 0;
  let totalCost = 0, totalVal = 0;
  const lines = [];
  if (wantDaily) {
    list.slice(0, 15).forEach((s) => {
      const sym = String(s.symbol).trim().toUpperCase();
      const q = quotes[sym];
      if (!q || !(q.price > 0)) return;
      const pct = Number(q.pct) || 0;
      const icon = pct > 0 ? "🔺" : pct < 0 ? "💚" : "➖";
      let line = `${icon} ${s.name || sym} (${sym}) ${cur}${Number(q.price).toFixed(2)} (${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%)`;
      if (targetMkt === "TW" && /^00/.test(sym) && typeof q.estNav === "number" && q.estNav > 0 && typeof q.premPct === "number") {
        line += `｜淨值 ${q.estNav.toFixed(2)} (${q.premPct >= 0 ? "+" : ""}${q.premPct.toFixed(2)}%)`;
      }
      const sh = Number(s.shares) || 0, ac = Number(s.avgCost) || 0;
      if (sh > 0 && ac > 0) {
        const pnl = (q.price - ac) * sh;
        totalCost += ac * sh;
        totalVal += q.price * sh;
        const pnlFmt = targetMkt === "US"
          ? pnl.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
          : Math.round(pnl).toLocaleString("en-US");
        line += `｜損益 ${pnl >= 0 ? "+" : ""}${cur}${pnlFmt}`;
      }
      lines.push(line);
    });
  }
  if (!lines.length && !techLines.length) return;

  const header = wantDaily
    ? (targetMkt === "TW" ? `📊【台股收盤日報 ${ymdLbl}】` : `🌙【美股收盤日報 ${ymdLbl}】`)
    : (targetMkt === "TW" ? `🔔【台股收盤技術面異動 ${ymdLbl}】` : `🔔【美股收盤技術面異動 ${ymdLbl}】`);
  if (wantDaily && totalCost > 0) {
    const net = totalVal - totalCost;
    const roi = (net / totalCost) * 100;
    lines.push(`\n💼 持倉總市值 ${cur}${totalVal.toLocaleString("en-US", { maximumFractionDigits: dec })}｜總損益 ${net >= 0 ? "+" : ""}${cur}${net.toLocaleString("en-US", { maximumFractionDigits: dec })} (${roi >= 0 ? "+" : ""}${roi.toFixed(2)}%)`);
  }
  if (techLines.length) {
    lines.push((lines.length ? "\n" : "") + "📐【收盤技術面異動】\n" + techLines.join("\n"));
  }
  const sent = await _sendPushNotification(cfg, header + "\n" + lines.join("\n"));
  if (sent.some((x) => x.ok)) {
    await env.STOCK_KV.put("v11_daily_report_at", reportKey);
  }
}


async function _checkEconAlerts(env, ctx) {
  if (!env || !env.STOCK_KV) return;
  const [cfgRaw, sentRaw] = await Promise.all([
    env.STOCK_KV.get("v11_alert_cfg"),
    env.STOCK_KV.get("v11_econ_alerted")
  ]);
  if (!cfgRaw) return;
  let cfg = null;
  try { cfg = JSON.parse(cfgRaw); } catch (_) { return; }
  if (!cfg || !cfg.econAlert) return;
  if (!(cfg.discordWebhook || (cfg.telegramToken && cfg.telegramChatId))) return;

  // 夜間靜音時段不發經濟數據預告（僅開盤/一般時段提醒）
  const nowMs = Date.now();
  if (cfg.quietEnabled) {
    const twNow = new Date(nowMs + 8 * 3600000);
    const curM = twNow.getUTCHours() * 60 + twNow.getUTCMinutes();
    const toM = (str, def) => { const m = String(str || "").match(/^(\d{2}):(\d{2})$/); return m ? Number(m[1]) * 60 + Number(m[2]) : def; };
    const sM = toM(cfg.quietStart, 30), eM = toM(cfg.quietEnd, 450);
    const inQ = sM <= eM ? (curM >= sM && curM <= eM) : (curM >= sM || curM <= eM);
    if (inQ) return;
  }

  let sentList = [];
  try { if (sentRaw) sentList = JSON.parse(sentRaw) || []; } catch (_) {}
  const sentSet = new Set(Array.isArray(sentList) ? sentList : []);

  let events = _memGet("econ:cal:list");
  if (!events) {
    const tvUrl = "https://economic-calendar.tradingview.com/events?from=" + encodeURIComponent(new Date(nowMs - 2 * 86400000).toISOString()) + "&to=" + encodeURIComponent(new Date(nowMs + 7 * 86400000).toISOString()) + "&countries=US";
    const [rTv, r1, r2] = await Promise.all([
      _fetchSafe(tvUrl, { headers: { ...BASE_HEADERS, Origin: "https://www.tradingview.com", Referer: "https://www.tradingview.com/" } }, 2800),
      _fetchSafe("https://nfs.faireconomy.media/ff_calendar_thisweek.json", { headers: BASE_HEADERS }, 2800),
      _fetchSafe("https://nfs.faireconomy.media/ff_calendar_nextweek.json", { headers: BASE_HEADERS }, 2800)
    ]);
    let tvArr = [], rawArr1 = [], rawArr2 = [];
    try { if (rTv.ok && rTv.text) { const j = JSON.parse(rTv.text); if (j && Array.isArray(j.result)) tvArr = _normalizeTradingViewCalendar(j.result); } } catch (_) {}
    try { if (r1.ok && r1.text) rawArr1 = JSON.parse(r1.text) || []; } catch (_) {}
    try { if (r2.ok && r2.text) rawArr2 = JSON.parse(r2.text) || []; } catch (_) {}
    events = _parseEconomicCalendar([...tvArr, ...(Array.isArray(rawArr1) ? rawArr1 : []), ...(Array.isArray(rawArr2) ? rawArr2 : [])]);
    if (events.length) _memSet("econ:cal:list", events, 300);
  }
  if (!events || !events.length) return;

  const msgs = [];
  events.forEach((ev) => {
    if (!ev || !ev.id || !ev.date || !ev.time) return;
    const evMs = Date.parse(`${ev.date}T${ev.time}:00+08:00`);
    if (isNaN(evMs)) return;
    const diffMin = (evMs - nowMs) / 60000;
    const preKey = ev.id + ":PRE";
    const postKey = ev.id + ":POST";
    const actTxt = String(ev.actualSummary || ev.actual || "").trim();
    const fcTxt = String(ev.forecastSummary || ev.forecast || "").trim();
    const pvTxt = String(ev.prevSummary || ev.prev || "").trim();
    if (diffMin >= 15 && diffMin <= 35 && !sentSet.has(preKey)) {
      msgs.push(`⏰【經濟數據預告】${ev.time} 即將公布「${ev.title}」（預期：${fcTxt || "—"}｜前值：${pvTxt || "—"}）`);
      sentSet.add(preKey);
    } else if (diffMin <= 0 && diffMin >= -45 && actTxt && !sentSet.has(postKey)) {
      msgs.push(`📢【經濟數據公布】「${ev.title}」實際：${actTxt}｜預期：${fcTxt || "—"}｜前值：${pvTxt || "—"}`);
      sentSet.add(postKey);
    }
  });

  if (msgs.length) {
    const sent = await _sendPushNotification(cfg, msgs.join("\n"));
    if (sent.some((x) => x.ok)) {
      await env.STOCK_KV.put("v11_econ_alerted", JSON.stringify([...sentSet].slice(-40)));
    }
  }
}

async function _detect60mKdSignal(sym, market, nowMs, opts = {}) {
  const wantCross = opts.wantCross !== false;
  const wantLow10 = Boolean(opts.wantLow10);
  const wantHigh90 = Boolean(opts.wantHigh90);
  if (!wantCross && !wantLow10 && !wantHigh90) return [];

  const cands = market === "TW" && !/\.TWO?$/.test(sym) ? [sym + ".TW", sym + ".TWO"] : [sym];
  let bars = null;
  for (const cSym of cands) {
    const r = await _fetchSafe(
      "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(cSym) + "?interval=60m&range=1mo&_t=" + nowMs,
      { headers: BASE_HEADERS },
      3500
    );
    if (!r.ok || !r.text) continue;
    try {
      const yj = JSON.parse(r.text);
      const r0 = ((yj.chart || {}).result || [])[0];
      if (!r0 || !Array.isArray(r0.timestamp)) continue;
      const q0 = ((r0.indicators || {}).quote || [])[0] || {};
      const tmp = [];
      for (let i = 0; i < r0.timestamp.length; i++) {
        const cl = q0.close && q0.close[i];
        if (typeof cl === "number" && !isNaN(cl) && cl > 0) {
          const tsVal = r0.timestamp[i];
          const hi = q0.high && q0.high[i], lo = q0.low && q0.low[i];
          const barH = Math.max(typeof hi === "number" && hi > 0 ? hi : cl, cl);
          const barL = Math.min(typeof lo === "number" && lo > 0 ? lo : cl, cl);
          // v4.94 修復 Yahoo 60分K 同小時重複棒（盤中如 12:00+12:35 或收盤 13:00+13:30）導致 KD 重複平滑誤報 >90 / <10
          const hourBucket = Math.floor(tsVal / 3600);
          const prevBar = tmp.length ? tmp[tmp.length - 1] : null;
          if (prevBar && Math.floor(prevBar.ts / 3600) === hourBucket) {
            prevBar.h = Math.max(prevBar.h, barH);
            prevBar.l = Math.min(prevBar.l, barL);
            prevBar.c = cl;
          } else {
            tmp.push({ ts: tsVal, h: barH, l: barL, c: cl });
          }
        }
      }
      if (tmp.length >= 12) { bars = tmp; break; }
    } catch (_) {}
  }
  if (!bars || bars.length < 12) return [];

  // 一次計算完整 60分K 的 KD(9,3,3) 序列，同時支援「已收盤交叉」與「即時極端值 K<10 / K>90」
  const kdSeries = [];
  let kVal = 50, dVal = 50;
  for (let ki = 0; ki < bars.length; ki++) {
    const st = Math.max(0, ki - 8);
    let hi9 = -1e9, lo9 = 1e9;
    for (let kj = st; kj <= ki; kj++) {
      if (bars[kj].h > hi9) hi9 = bars[kj].h;
      if (bars[kj].l < lo9) lo9 = bars[kj].l;
    }
    const rsv = hi9 > lo9 ? ((bars[ki].c - lo9) / (hi9 - lo9)) * 100 : 50;
    const prevK = kVal, prevD = dVal;
    kVal = (2 / 3) * kVal + (1 / 3) * rsv;
    dVal = (2 / 3) * dVal + (1 / 3) * kVal;
    kdSeries.push({ k: kVal, d: dVal, pk: prevK, pd: prevD });
  }

  const alerts = [];

  // 1) 即時極端值（60分K < 10 超賣 / 60分K > 90 超買）：採用最新即時 60分K，觸及當下立即通知
  if (wantLow10 || wantHigh90) {
    const liveIdx = bars.length - 1;
    const liveTs = bars[liveIdx].ts;
    if ((nowMs / 1000 - liveTs) <= 10800) {
      const liveK = +kdSeries[liveIdx].k.toFixed(1);
      const liveD = +kdSeries[liveIdx].d.toFixed(1);
      const livePrice = +bars[liveIdx].c.toFixed(2);
      if (wantLow10 && liveK < 10) {
        alerts.push({
          kind: "LOW10",
          barTs: liveTs,
          price: livePrice,
          label: `🟢 60分K低於10超賣(K=${liveK}/D=${liveD})`
        });
      }
      if (wantHigh90 && liveK > 90) {
        alerts.push({
          kind: "HIGH90",
          barTs: liveTs,
          price: livePrice,
          label: `🔴 60分K高於90超買(K=${liveK}/D=${liveD})`
        });
      }
    }
  }

  // 2) 60分KD 黃金／死亡交叉：若最後一根未滿 55 分鐘則改判剛收盤的前一根，避免盤中假交叉
  if (wantCross) {
    let endIdx = bars.length - 1;
    if ((nowMs / 1000 - bars[endIdx].ts) < 3300 && endIdx >= 11) {
      endIdx = bars.length - 2;
    }
    const barTs = bars[endIdx].ts;
    if ((nowMs / 1000 - barTs) <= 10800) {
      const k9 = +kdSeries[endIdx].k.toFixed(1), d9 = +kdSeries[endIdx].d.toFixed(1);
      const pk9 = +kdSeries[endIdx].pk.toFixed(1), pd9 = +kdSeries[endIdx].pd.toFixed(1);
      const price = +bars[endIdx].c.toFixed(2);
      if (pk9 <= pd9 && k9 > d9) {
        alerts.push({
          kind: "CROSS",
          barTs,
          price,
          label: k9 <= 35 ? `✨ 60分KD低檔黃金交叉(${k9}/${d9})` : `📈 60分KD黃金交叉(${k9}/${d9})`
        });
      } else if (pk9 >= pd9 && k9 < d9) {
        alerts.push({
          kind: "CROSS",
          barTs,
          price,
          label: k9 >= 70 ? `🔻 60分KD高檔死亡交叉(${k9}/${d9})` : `📉 60分KD死亡交叉(${k9}/${d9})`
        });
      }
    }
  }

  return alerts;
}

async function _checkKd60mAlerts(env, ctx) {
  if (!env || !env.STOCK_KV) return;
  const nowMs = Date.now();
  const mf = _getMarketSessionFlags(false);
  if (!mf.isTwOpen && !mf.isUsRegularOpen) return;

  const [cfgRaw, stateRaw, alertedRaw] = await Promise.all([
    env.STOCK_KV.get("v11_alert_cfg"),
    env.STOCK_KV.get("v11_cloud_state"),
    env.STOCK_KV.get("v11_kd60_alerted")
  ]);
  if (!cfgRaw || !stateRaw) return;
  let cfg = null, cloud = null;
  try { cfg = JSON.parse(cfgRaw); cloud = JSON.parse(stateRaw); } catch (_) { return; }
  if (!(cfg.discordWebhook || (cfg.telegramToken && cfg.telegramChatId))) return;

  const globalCross = Boolean(cfg && cfg.techKd60m);
  const curMin = new Date(nowMs).getUTCMinutes();
  const isCrossWindow = (curMin % 15) < 5;

  // 夜間靜音時段跳過 60 分 KD 通知
  if (cfg.quietEnabled) {
    const twNow = new Date(nowMs + 8 * 3600000);
    const cm = twNow.getUTCHours() * 60 + twNow.getUTCMinutes();
    const toM = (str, def) => { const m = String(str || "").match(/^(\d{2}):(\d{2})$/); return m ? Number(m[1]) * 60 + Number(m[2]) : def; };
    const sM = toM(cfg.quietStart, 30), eM = toM(cfg.quietEnd, 450);
    const inQ = sM <= eM ? (cm >= sM && cm <= eM) : (cm >= sM || cm <= eM);
    if (inQ) return;
  }

  // 極端值（K<10 / K>90）每 5 分鐘即時巡檢；一般交叉每 15 分鐘巡檢一次
  const candidates = (Array.isArray(cloud.stocks) ? cloud.stocks : []).filter((s) => {
    if (!s || !s.symbol) return false;
    const isOpen = (s.market === "TW" && mf.isTwOpen) || (s.market === "US" && mf.isUsRegularOpen);
    if (!isOpen) return false;
    const wantLow10 = Boolean(s.kd60Low10);
    const wantHigh90 = Boolean(s.kd60High90);
    const wantCross = isCrossWindow && ((globalCross && s.kd60Cross !== false) || Boolean(s.kd60Cross));
    return wantLow10 || wantHigh90 || wantCross;
  }).slice(0, 12);
  if (!candidates.length) return;

  let alertedMap = {};
  try { if (alertedRaw) alertedMap = JSON.parse(alertedRaw) || {}; } catch (_) {}
  const cutoff = Math.floor(nowMs / 1000) - 3 * 86400;
  for (const k of Object.keys(alertedMap)) {
    if (!(Number(alertedMap[k]) > cutoff)) delete alertedMap[k];
  }

  const results = await Promise.all(candidates.map(async (s) => {
    const sym = String(s.symbol).trim().toUpperCase();
    const wantLow10 = Boolean(s.kd60Low10);
    const wantHigh90 = Boolean(s.kd60High90);
    const wantCross = isCrossWindow && ((globalCross && s.kd60Cross !== false) || Boolean(s.kd60Cross));
    const sigs = await _detect60mKdSignal(sym, s.market, nowMs, { wantCross, wantLow10, wantHigh90 });
    return sigs.length ? { s, sym, sigs } : null;
  }));

  const hits = [];
  let mapDirty = false;
  for (const r of results) {
    if (!r) continue;
    const cur = r.s.market === "US" ? "$" : "";
    const nm = r.s.name && r.s.name !== r.sym ? `${r.s.name} (${r.sym})` : r.sym;
    for (const sig of r.sigs) {
      const dedupKey = sig.kind === "CROSS" ? `${r.sym}:${sig.barTs}` : `${r.sym}:${sig.kind}:${sig.barTs}`;
      if (alertedMap[dedupKey]) continue;
      alertedMap[dedupKey] = sig.barTs;
      mapDirty = true;
      hits.push(`• ${nm} ${cur}${sig.price}｜${sig.label}`);
    }
  }
  if (!hits.length) return;

  const twNow = new Date(nowMs + 8 * 3600000);
  const hhmm = String(twNow.getUTCHours()).padStart(2, "0") + ":" + String(twNow.getUTCMinutes()).padStart(2, "0");
  const hasExtreme = hits.some((h) => h.includes("低於10") || h.includes("高於90"));
  const title = hasExtreme ? `⏱️【60分K KD 即時極值／交叉快訊 ${hhmm}】` : `⏱️【60分K KD 交叉快訊 ${hhmm}】`;
  const msg = title + "\n" + hits.join("\n");
  const sent = await _sendPushNotification(cfg, msg);
  if (sent.some((x) => x.ok) && mapDirty) {
    await env.STOCK_KV.put("v11_kd60_alerted", JSON.stringify(alertedMap));
  }
}

// ==================== 大盤三態預警訊號引擎 v4.66（短逃＋60日恐慌見底正2加速） ====================

function _msSma(arr, n) {
  if (!arr || arr.length < n) return null;
  let s = 0;
  for (let i = arr.length - n; i < arr.length; i++) s += arr[i];
  return s / n;
}

async function _fetchMacroYahooSeries(sym) {
  const urls = [
    `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=6mo&interval=1d`,
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=6mo&interval=1d`
  ];
  for (const url of urls) {
    try {
      const r = await _fetchSafe(url, { headers: { "User-Agent": "Mozilla/5.0" } }, 9000);
      if (!r.ok || !r.text) continue;
      const j = JSON.parse(r.text);
      const res = j && j.chart && j.chart.result && j.chart.result[0];
      if (!res || !res.timestamp || !res.indicators || !res.indicators.quote || !res.indicators.quote[0]) continue;
      const ts = res.timestamp;
      const cl = res.indicators.quote[0].close || [];
      const out = [];
      for (let i = 0; i < ts.length; i++) {
        const v = cl[i];
        if (typeof v === "number" && Number.isFinite(v) && v > 0) {
          const tzOff = sym === "^TWII" ? 8 * 3600000 : 0;
          const d = new Date(ts[i] * 1000 + tzOff).toISOString().slice(0, 10);
          out.push({ date: d, close: v });
        }
      }
      if (out.length >= 20) return out;
    } catch (_) {}
  }
  return [];
}

async function _fetchMacroFinMind(dataset, dataId, startDate) {
  try {
    const qs = new URLSearchParams({ dataset, start_date: startDate });
    if (dataId) qs.set("data_id", dataId);
    const url = "https://api.finmindtrade.com/api/v4/data?" + qs.toString();
    const r = await _fetchSafe(url, { headers: { "Accept": "application/json" } }, 9000);
    if (!r.ok || !r.text) return [];
    const j = JSON.parse(r.text);
    return Array.isArray(j && j.data) ? j.data : [];
  } catch (_) {
    return [];
  }
}

function _evaluateMacroScoreAndState(inputs, prevState) {
  const factors = [];
  let score = 0;

  // 1. 台股中期趨勢 (TWII vs 60MA: +/-15)
  const twTrendPts = (inputs.tw != null && inputs.twMa60 != null) ? (inputs.tw > inputs.twMa60 ? 15 : -15) : 0;
  score += twTrendPts;
  factors.push({
    key: "tw_trend", label: "加權季線", pts: twTrendPts,
    val: inputs.tw != null ? `${Math.round(inputs.tw).toLocaleString()} (季線 ${inputs.twMa60 != null ? Math.round(inputs.twMa60).toLocaleString() : "--"})` : "--",
    desc: twTrendPts > 0 ? "站上季線" : twTrendPts < 0 ? "跌破季線" : "資料不足"
  });

  // 2. 費半領先確認 (SOX vs 60MA: +/-15)
  const soxTrendPts = (inputs.sox != null && inputs.soxMa60 != null) ? (inputs.sox > inputs.soxMa60 ? 15 : -15) : 0;
  score += soxTrendPts;
  factors.push({
    key: "sox_trend", label: "費半季線", pts: soxTrendPts,
    val: inputs.sox != null ? `${inputs.sox.toFixed(0)} (季線 ${inputs.soxMa60 != null ? inputs.soxMa60.toFixed(0) : "--"})` : "--",
    desc: soxTrendPts > 0 ? "半導體多頭" : soxTrendPts < 0 ? "半導體轉弱" : "資料不足"
  });

  // 3. VIX 恐慌與反轉 (+30 / -25 / +10 / 0)
  const vixStress = inputs.vix != null && inputs.vixMa20 != null && inputs.vix > 22 && inputs.vix > inputs.vixMa20 * 1.12;
  const vixBottom = inputs.vix != null && inputs.vixHi5 != null && inputs.vixHi5 > 25 && inputs.vix < inputs.vixHi5 * 0.90;
  const vixPts = vixBottom ? 30 : (vixStress ? -25 : (inputs.vix != null && inputs.vix < 18 ? 10 : 0));
  score += vixPts;
  factors.push({
    key: "vix_regime", label: "VIX恐慌", pts: vixPts,
    val: inputs.vix != null ? `${inputs.vix.toFixed(2)} (5日高 ${inputs.vixHi5 != null ? inputs.vixHi5.toFixed(2) : "--"})` : "--",
    desc: vixBottom ? "恐慌見底反轉" : vixStress ? "風險急升警戒" : (vixPts > 0 ? "平穩低波動" : "中性觀望")
  });

  // 4. 匯率資金流 (USDTWD vs 20MA: +/-10)
  const fxPts = (inputs.fx != null && inputs.fxMa20 != null) ? (inputs.fx < inputs.fxMa20 ? 10 : -10) : 0;
  score += fxPts;
  factors.push({
    key: "fx_flow", label: "台幣匯率", pts: fxPts,
    val: inputs.fx != null ? `${inputs.fx.toFixed(2)} (月線 ${inputs.fxMa20 != null ? inputs.fxMa20.toFixed(2) : "--"})` : "--",
    desc: fxPts > 0 ? "台幣偏升(匯入)" : fxPts < 0 ? "台幣偏貶(流出)" : "資料不足"
  });

  // 5. 比特幣流動性 (BTC vs 60MA & 20d ret: +10 / -10 / 0)
  let btcPts = 0;
  if (inputs.btc != null && inputs.btcMa60 != null) {
    if (inputs.btc > inputs.btcMa60) btcPts = 10;
    else if (inputs.btcR20 != null && inputs.btcR20 < -0.10) btcPts = -10;
  }
  score += btcPts;
  factors.push({
    key: "btc_risk", label: "BTC流動性", pts: btcPts,
    val: inputs.btc != null ? `$${Math.round(inputs.btc).toLocaleString()} (20日 ${inputs.btcR20 != null ? (inputs.btcR20 * 100).toFixed(1) + "%" : "--"})` : "--",
    desc: btcPts > 0 ? "風險偏好佳" : btcPts < 0 ? "流動性收縮" : "低檔盤整"
  });

  // 6. 外資現貨力道 (+12 / -12 / 0)
  let instPts = 0;
  if (inputs.instF5 != null) {
    if ((inputs.instF1 != null && inputs.instF1 > 300) || inputs.instF5 > 400) instPts = 12;
    else if (inputs.instF5 < -600) instPts = -12;
  }
  score += instPts;
  factors.push({
    key: "inst_cash", label: "外資現貨", pts: instPts,
    val: inputs.instF5 != null ? `近5日 ${inputs.instF5 >= 0 ? "+" : ""}${Math.round(inputs.instF5)}億` : "待公布",
    desc: instPts > 0 ? "大舉回補" : instPts < 0 ? "連續重賣" : "中性進出"
  });

  // 7. 外資台指期 5 日增減 (+8 / -8 / 0)
  let txPts = 0;
  if (inputs.txOiChg5 != null) {
    if (inputs.txOiChg5 > 6000) txPts = 8;
    else if (inputs.txOiChg5 < -6000) txPts = -8;
  }
  score += txPts;
  factors.push({
    key: "tx_chg5", label: "外資期貨5日", pts: txPts,
    val: inputs.txOiChg5 != null ? `${inputs.txOiChg5 >= 0 ? "+" : ""}${Math.round(inputs.txOiChg5).toLocaleString()}口` : "待公布",
    desc: txPts > 0 ? "空單回補/加多" : txPts < 0 ? "避險加空" : "變動平緩"
  });

  // 8. 散戶小台反指標 (+10 / -10 / 0)
  let retailPts = 0;
  if (inputs.retailMtx != null) {
    if (inputs.retailMtx < -10) retailPts = 10;
    else if (inputs.retailMtx > 18 && inputs.tw != null && inputs.twMa20 != null && inputs.tw < inputs.twMa20) retailPts = -10;
  }
  score += retailPts;
  factors.push({
    key: "retail_mtx", label: "散戶小台", pts: retailPts,
    val: inputs.retailMtx != null ? `${inputs.retailMtx >= 0 ? "+" : ""}${inputs.retailMtx.toFixed(1)}%` : "待公布",
    desc: retailPts > 0 ? "散戶偏空(軋空燃料)" : retailPts < 0 ? "散戶套牢過熱" : "籌碼中性"
  });

  score = Math.max(-100, Math.min(100, Math.round(score)));

  // Plan B 正2專屬空手避險狀態機：BUY (100% 正2) / SELL (0% 現金空手)，門檻 ±30 分，無冷卻期
  const dataDate = inputs.dataDate || new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const hasPrev = prevState && (prevState.state === "BUY" || prevState.state === "SELL");
  let state = hasPrev ? prevState.state : (score <= -30 ? "SELL" : "BUY");
  const prevEffective = state;

  if (state === "BUY" && score <= -30) {
    state = "SELL";
  } else if (state === "SELL" && score >= 30) {
    state = "BUY";
  }

  const stateChanged = hasPrev && state !== prevEffective;
  const targetExposure = state === "BUY" ? 100 : 0;
  const signalLight = state; // "BUY" (紅燈：買進/續抱正2) | "SELL" (綠燈：賣出/空手避險)
  const stateLabel = state === "BUY" ? "建議買進／續抱正2 (100%)" : "建議賣出／空手避險 (0%)";
  const actionTag = stateChanged
    ? (state === "BUY" ? "🚨 今日觸發：建議買進正2 (100%)" : "🚨 今日觸發：建議賣出清空 (0%)")
    : stateLabel;
  const allocationHint = state === "BUY"
    ? "100% 正2 持股（00663L / 00631L）"
    : "0% 正2（全數轉現金空手避險，切斷下跌耗損）";
  const nextTriggerHint = state === "SELL"
    ? "目前亮「賣出／空手綠燈」，分數回升至 +30 分以上即轉「買進紅燈」買回 100% 正2。"
    : "目前亮「買進／續抱紅燈」，分數跌破 -30 分即轉「賣出綠燈」立刻清空轉現金。";

  const nextStateObj = {
    state,
    targetExposure,
    lastDate: dataDate,
    lastSwitchDate: stateChanged ? dataDate : ((prevState && prevState.lastSwitchDate) || dataDate),
    lastSwitchFrom: stateChanged ? prevEffective : ((prevState && prevState.lastSwitchFrom) || null),
    lastSwitchTo: stateChanged ? state : ((prevState && prevState.lastSwitchTo) || state),
    lastSwitchScore: stateChanged ? score : ((prevState && prevState.lastSwitchScore) ?? score),
    lastSwitchTwii: stateChanged ? inputs.tw : ((prevState && prevState.lastSwitchTwii) ?? inputs.tw)
  };

  return {
    ok: true,
    version: "v4.67",
    model: "etf2x_plan_b_100_0",
    dataDate,
    updatedAt: new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 19).replace("T", " "),
    score,
    state,
    signalLight,
    stateLabel,
    actionTag,
    targetExposure,
    vixBottomNow: vixBottom,
    stateChanged,
    prevState: prevEffective,
    allocationHint,
    nextTriggerHint,
    lastSwitchDate: nextStateObj.lastSwitchDate,
    factors,
    nextStateObj
  };
}

async function _computeMacroSignal3State(env, forceRefresh = false) {
  const cacheKey = "v18_macro_signal_planb_cache";
  const stateKey = "v18_macro_signal_planb_state";
  if (!forceRefresh && env && env.STOCK_KV) {
    try {
      const cachedRaw = await env.STOCK_KV.get(cacheKey);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw);
        if (cached && cached.ok && cached._ts && (Date.now() - cached._ts) < 7200 * 1000) {
          return cached;
        }
      }
    } catch (_) {}
  }

  const start25 = new Date(Date.now() - 25 * 86400000).toISOString().slice(0, 10);
  const [twArr, soxArr, vixArr, fxArr, btcArr, instRaw, txRaw, mtxInstRaw, mtxDailyRaw] = await Promise.all([
    _fetchMacroYahooSeries("^TWII"),
    _fetchMacroYahooSeries("^SOX"),
    _fetchMacroYahooSeries("^VIX"),
    _fetchMacroYahooSeries("TWD=X"),
    _fetchMacroYahooSeries("BTC-USD"),
    _fetchMacroFinMind("TaiwanStockTotalInstitutionalInvestors", null, start25),
    _fetchMacroFinMind("TaiwanFuturesInstitutionalInvestors", "TX", start25),
    _fetchMacroFinMind("TaiwanFuturesInstitutionalInvestors", "MTX", start25),
    _fetchMacroFinMind("TaiwanFuturesDaily", "MTX", start25)
  ]);

  const twCl = twArr.map((x) => x.close);
  const soxCl = soxArr.map((x) => x.close);
  const vixCl = vixArr.map((x) => x.close);
  const fxCl = fxArr.map((x) => x.close);
  const btcCl = btcArr.map((x) => x.close);

  // Foreign cash 1d & 5d net buy (in 億 TWD)
  const instByDate = {};
  for (const row of instRaw) {
    if (String(row.name || "").includes("Foreign")) {
      const d = row.date;
      instByDate[d] = (instByDate[d] || 0) + ((Number(row.buy) || 0) - (Number(row.sell) || 0)) / 1e8;
    }
  }
  const instDates = Object.keys(instByDate).sort();
  const instF1 = instDates.length >= 1 ? instByDate[instDates[instDates.length - 1]] : null;
  const instF5 = instDates.length >= 5 ? instDates.slice(-5).reduce((a, d) => a + instByDate[d], 0) : null;

  // Foreign TX net OI 5d change（修復：同時相容 FinMind 英文 Foreign_Investor 與中文 外資）
  const txByDate = {};
  for (const row of txRaw) {
    if (/外資|Foreign/i.test(String(row.institutional_investors || ""))) {
      const d = row.date;
      txByDate[d] = (txByDate[d] || 0) + ((Number(row.long_open_interest_balance_volume) || 0) - (Number(row.short_open_interest_balance_volume) || 0));
    }
  }
  const txDates = Object.keys(txByDate).sort();
  const txOiChg5 = txDates.length >= 6 ? (txByDate[txDates[txDates.length - 1]] - txByDate[txDates[txDates.length - 6]]) : null;

  // Retail MTX long/short ratio (%)
  const mtxInstByDate = {};
  for (const row of mtxInstRaw) {
    const d = row.date;
    mtxInstByDate[d] = (mtxInstByDate[d] || 0) + ((Number(row.long_open_interest_balance_volume) || 0) - (Number(row.short_open_interest_balance_volume) || 0));
  }
  const mtxTotByDate = {};
  for (const row of mtxDailyRaw) {
    if (row.trading_session === "position" && !String(row.contract_date || "").includes("/")) {
      const d = row.date;
      mtxTotByDate[d] = (mtxTotByDate[d] || 0) + (Number(row.open_interest) || 0);
    }
  }
  const mtxDates = Object.keys(mtxInstByDate).filter((d) => mtxTotByDate[d] > 0).sort();
  let retailMtx = null;
  if (mtxDates.length >= 1) {
    const ld = mtxDates[mtxDates.length - 1];
    retailMtx = (-mtxInstByDate[ld] / mtxTotByDate[ld]) * 100;
  }

  const inputs = {
    dataDate: twArr.length ? twArr[twArr.length - 1].date : new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10),
    tw: twCl.length ? twCl[twCl.length - 1] : null,
    twMa20: _msSma(twCl, 20),
    twMa60: _msSma(twCl, 60),
    sox: soxCl.length ? soxCl[soxCl.length - 1] : null,
    soxMa60: _msSma(soxCl, 60),
    vix: vixCl.length ? vixCl[vixCl.length - 1] : null,
    vixMa20: _msSma(vixCl, 20),
    vixHi5: vixCl.length >= 5 ? Math.max(...vixCl.slice(-5)) : (vixCl.length ? Math.max(...vixCl) : null),
    fx: fxCl.length ? fxCl[fxCl.length - 1] : null,
    fxMa20: _msSma(fxCl, 20),
    btc: btcCl.length ? btcCl[btcCl.length - 1] : null,
    btcMa60: _msSma(btcCl, 60),
    btcR20: btcCl.length >= 21 ? (btcCl[btcCl.length - 1] / btcCl[btcCl.length - 21] - 1) : null,
    instF1, instF5, txOiChg5, retailMtx
  };

  let prevState = null;
  if (env && env.STOCK_KV) {
    try {
      const rawS = await env.STOCK_KV.get(stateKey);
      if (rawS) prevState = JSON.parse(rawS);
    } catch (_) {}
  }

  const result = _evaluateMacroScoreAndState(inputs, prevState);
  const { nextStateObj, ...publicRes } = result;
  publicRes._ts = Date.now();

  if (env && env.STOCK_KV) {
    try {
      const stateChangedOrNewDay = !prevState || result.stateChanged || prevState.lastDate !== nextStateObj.lastDate;
      if (stateChangedOrNewDay) {
        await env.STOCK_KV.put(stateKey, JSON.stringify(nextStateObj));
      }
      await env.STOCK_KV.put(cacheKey, JSON.stringify(publicRes), { expirationTtl: 14400 });
    } catch (_) {}
  }
  return publicRes;
}

function _formatMacroSignalPushMessage(sig, isTransition) {
  const icon = sig.state === "BUY" ? "🔴" : "🟢";
  const title = isTransition
    ? `${icon}【正2 預警燈號切換通知】${sig.actionTag}`
    : `${icon}【正2 預警燈號快報】${sig.stateLabel}`;
  const lines = [
    title,
    `資料日期：${sig.dataDate}｜綜合分數：${sig.score >= 0 ? "+" : ""}${sig.score} 分`,
    `建議倉位：${sig.allocationHint}`,
    "",
    "📊 8 因子明細："
  ];
  for (const f of (sig.factors || [])) {
    const ps = f.pts > 0 ? `+${f.pts}` : `${f.pts}`;
    lines.push(`• ${f.label} (${ps})：${f.val}｜${f.desc}`);
  }
  lines.push("", `💡 下一步觀察：${sig.nextTriggerHint}`);
  return lines.join("\n");
}

async function _checkMacroSignalAlert(env, ctx) {
  if (!env || !env.STOCK_KV) return;
  const cfgRaw = await env.STOCK_KV.get("v11_alert_cfg");
  if (!cfgRaw) return;
  let cfg = null;
  try { cfg = JSON.parse(cfgRaw); } catch (_) { return; }
  // 嚴格遵守預設全關原則：僅使用者明確勾選 macroSignalAlert 時才推播
  if (!cfg || !cfg.macroSignalAlert) return;
  if (!(cfg.discordWebhook || (cfg.telegramToken && cfg.telegramChatId))) return;

  const freq = ["switch_only", "daily", "repeat"].includes(String(cfg.macroSignalFreq || ""))
    ? String(cfg.macroSignalFreq)
    : "switch_only";

  const nowTw = new Date(Date.now() + 8 * 3600000);
  const dow = nowTw.getUTCDay();
  const twMin = nowTw.getUTCHours() * 60 + nowTw.getUTCMinutes();
  const ymd = _fmtYmdUtc(nowTw);
  if (dow === 0 || dow === 6 || TW_HOLIDAYS[ymd]) return;

  if (freq === "repeat") {
    // 盤中＋盤後（09:05–18:00）依冷卻時間重複提醒，每日上限 6 次
    if (twMin < 545 || twMin > 1080) return;
    const cdMs = Math.max(15, Number(cfg.cooldownMin) || 60) * 60000;
    let meta = { date: ymd, count: 0, lastSentTs: 0 };
    try {
      const mRaw = await env.STOCK_KV.get("v18_macro_signal_repeat_meta");
      if (mRaw) {
        const parsed = JSON.parse(mRaw);
        if (parsed && parsed.date === ymd) meta = parsed;
      }
    } catch (_) {}
    if (meta.count >= 6 || (Date.now() - Number(meta.lastSentTs || 0)) < cdMs) return;

    const sig = await _computeMacroSignal3State(env, true);
    if (!sig || !sig.ok) return;
    const msg = _formatMacroSignalPushMessage(sig, Boolean(sig.stateChanged));
    const sent = await _sendPushNotification(cfg, msg);
    if (sent.some((x) => x.ok)) {
      meta.count = (meta.count || 0) + 1;
      meta.lastSentTs = Date.now();
      await env.STOCK_KV.put("v18_macro_signal_repeat_meta", JSON.stringify(meta), { expirationTtl: 172800 });
    }
    return;
  }

  // switch_only / daily：台股交易日 16:45–18:30（待 FinMind 16:30 外資期貨／散戶小台籌碼收齊後）自動巡檢一次
  if (twMin < 1005 || twMin > 1110) return;
  const checkedDate = await env.STOCK_KV.get("v18_macro_signal_checked_date");
  if (checkedDate === ymd) return;

  const sig = await _computeMacroSignal3State(env, true);
  if (!sig || !sig.ok) return;
  await env.STOCK_KV.put("v18_macro_signal_checked_date", ymd, { expirationTtl: 172800 });

  if (freq === "switch_only" && !sig.stateChanged) return;
  const msg = _formatMacroSignalPushMessage(sig, Boolean(sig.stateChanged));
  await _sendPushNotification(cfg, msg);
}

// ==================== v5.11 ETF 專屬專業推播（預設全關，僅勾選才觸發） ====================

async function _checkEtfProAlerts(env, ctx) {
  if (!env || !env.STOCK_KV) return;
  const [cfgRaw, stateRaw] = await Promise.all([
    env.STOCK_KV.get("v11_alert_cfg"),
    env.STOCK_KV.get("v11_cloud_state")
  ]);
  if (!cfgRaw || !stateRaw) return;
  let cfg = null, cloud = null;
  try { cfg = JSON.parse(cfgRaw); cloud = JSON.parse(stateRaw); } catch (_) { return; }
  if (!cfg || !(cfg.discordWebhook || (cfg.telegramToken && cfg.telegramChatId))) return;

  const wantPrem = Boolean(cfg.etfPremAlert);
  const wantExDiv = Boolean(cfg.etfExDivAlert);
  const wantDaren = Boolean(cfg.darenRebalAlert);
  if (!wantPrem && !wantExDiv && !wantDaren) return;

  const nowMs = Date.now();
  const twNow = new Date(nowMs + 8 * 3600000);
  const dow = twNow.getUTCDay();
  const twMin = twNow.getUTCHours() * 60 + twNow.getUTCMinutes();
  const ymd = _fmtYmdUtc(twNow);
  if (dow === 0 || dow === 6 || TW_HOLIDAYS[ymd]) return;

  const mf = _getMarketSessionFlags(false);
  let sentMap = {};
  try { sentMap = JSON.parse((await env.STOCK_KV.get("v19_etf_pro_alerted")) || "{}") || {}; } catch (_) {}
  for (const [k, dStr] of Object.entries(sentMap)) {
    if (String(dStr || "") < ymd) delete sentMap[k];
  }
  let dirty = false;

  // 收集使用者關注的所有台股 ETF（自選股 + ETF 收藏）
  const etfSet = new Set();
  const nameMap = {};
  (Array.isArray(cloud.stocks) ? cloud.stocks : []).forEach((s) => {
    const c = String(s && s.symbol || "").trim().toUpperCase();
    if (/^00\d{2,4}[A-Z]?$/.test(c)) { etfSet.add(c); if (s.name) nameMap[c] = s.name; }
  });
  (Array.isArray(cloud.etfWatchlist) ? cloud.etfWatchlist : []).forEach((code) => {
    const c = String(code || "").trim().toUpperCase();
    if (/^00\d{2,4}[A-Z]?$/.test(c)) etfSet.add(c);
  });

  // 1) 自選 ETF 盤中折溢價異常警戒（溢價 >= +1.5% / 折價 <= -1.0%）
  if (wantPrem && mf.isTwOpen && etfSet.size > 0) {
    const syms = [...etfSet].slice(0, 20);
    const qResp = await _handleQuotesAndFull(new URLSearchParams({ lane: "watchlist", tw: syms.join(","), nocache: "1" }), "", ctx, env);
    const qObj = await qResp.json().catch(() => ({}));
    const quotes = (qObj && qObj.quotes) || {};
    const premLines = [];
    for (const c of syms) {
      const q = quotes[c];
      if (!q || !(q.price > 0) || !(q.estNav > 0) || typeof q.premPct !== "number") continue;
      if (q.premPct >= 1.5) {
        const dk = `PREM_HI:${c}`;
        if (!sentMap[dk]) {
          premLines.push(`⚠️【高溢價警戒】${nameMap[c] || c} (${c}) 市價 ${q.price.toFixed(2)}｜淨值 ${q.estNav.toFixed(2)}（溢價 +${q.premPct.toFixed(2)}%，留意追高風險）`);
          sentMap[dk] = ymd; dirty = true;
        }
      } else if (q.premPct <= -1.0) {
        const dk = `PREM_LO:${c}`;
        if (!sentMap[dk]) {
          premLines.push(`💎【深度折價機會】${nameMap[c] || c} (${c}) 市價 ${q.price.toFixed(2)}｜淨值 ${q.estNav.toFixed(2)}（折價 ${q.premPct.toFixed(2)}%）`);
          sentMap[dk] = ymd; dirty = true;
        }
      }
    }
    if (premLines.length) {
      await _sendPushNotification(cfg, `🧭【自選 ETF 即時折溢價異常警戒 ${ymd}】\n` + premLines.join("\n"));
    }
  }

  // 2) 自選 ETF 除息前 1～2 日提醒（09:05–10:30 或 16:00–17:30 巡檢一次，讀免費 GitHub Pages JSON）
  if (wantExDiv && etfSet.size > 0 && ((twMin >= 545 && twMin <= 630) || (twMin >= 960 && twMin <= 1050))) {
    const ck = "v19_etf_master_exdiv";
    let upcoming = await _edgeCacheGet(ck, false);
    if (!upcoming) {
      const rM = await _fetchSafe("https://cch1007.github.io/my-stock-brief/data/etf_master.json", { headers: BASE_HEADERS }, 6000);
      if (rM.ok && rM.text) {
        try {
          const mj = JSON.parse(rM.text);
          if (Array.isArray(mj && mj.upcomingExDivs)) {
            upcoming = mj.upcomingExDivs;
            _edgeCachePut(ck, JSON.stringify(upcoming), 14400, ctx);
          }
        } catch (_) {}
      }
    } else if (typeof upcoming === "string") {
      try { upcoming = JSON.parse(upcoming); } catch (_) { upcoming = []; }
    }
    if (Array.isArray(upcoming) && upcoming.length) {
      const exLines = [];
      const todayMs = Date.parse(`${ymd}T00:00:00Z`);
      for (const item of upcoming) {
        const c = String(item.code || "").toUpperCase();
        if (!etfSet.has(c) || !item.exDate) continue;
        const dLeft = Math.round((Date.parse(`${item.exDate}T00:00:00Z`) - todayMs) / 86400000);
        if (dLeft >= 1 && dLeft <= 2) {
          const dk = `EXDIV:${c}:${item.exDate}`;
          if (!sentMap[dk]) {
            const cashTxt = item.cash != null ? `每股配 ${item.cash} 元` : "配息待公告";
            const yTxt = item.singleYieldPct != null ? `（單次殖利率 ${item.singleYieldPct}%）` : "";
            exLines.push(`💰 ${item.name || c} (${c}) 將於 ${item.exDate}（${dLeft} 天後）除息｜${cashTxt}${yTxt}`);
            sentMap[dk] = ymd; dirty = true;
          }
        }
      }
      if (exLines.length) {
        await _sendPushNotification(cfg, `📅【自選 ETF 除息最後買進提醒】\n` + exLines.join("\n") + "\n💡 提醒：欲參與配息須於除息前一個交易日收盤前持有。");
      }
    }
  }

  // 3) 大仁哥正2 再平衡盤中觸發提醒（讀取雲端 darenRebalance.bySym）
  if (wantDaren && mf.isTwOpen && cloud.darenRebalance && cloud.darenRebalance.bySym) {
    const bySym = cloud.darenRebalance.bySym;
    const heldCodes = Object.keys(bySym).filter((c) => Number(bySym[c] && bySym[c].shares) > 0);
    if (heldCodes.length) {
      const qResp = await _handleQuotesAndFull(new URLSearchParams({ lane: "watchlist", tw: heldCodes.join(","), nocache: "1" }), "", ctx, env);
      const qObj = await qResp.json().catch(() => ({}));
      const quotes = (qObj && qObj.quotes) || {};
      const rebalLines = [];
      for (const c of heldCodes) {
        const rec = bySym[c];
        const q = quotes[c];
        if (!q || !(q.price > 0)) continue;
        const p = q.price;
        const sh = Number(rec.shares) || 0;
        const targetPct = Math.max(10, Math.min(90, Number(rec.ratio) || 50)) / 100;
        const stockVal = sh * p;
        const cost = Number(rec.cost) || 0;
        const budget = Number(rec.budget) || 1000000;
        const cashVal = (rec.cash !== "" && rec.cash != null && !isNaN(Number(rec.cash)))
          ? Math.max(0, Number(rec.cash))
          : (cost > 0 ? Math.max(0, budget - sh * cost) : Math.max(0, budget * (1 - targetPct)));
        const tot = stockVal + cashVal;
        if (!(tot > 0)) continue;
        const actualPct = (stockVal / tot) * 100;
        const eqStock = cashVal > 0 ? cashVal * (targetPct / (1 - targetPct)) : 0;
        const relPct = cashVal === 0 ? Infinity : (eqStock > 0 ? ((stockVal - eqStock) / eqStock) * 100 : 0);
        const mode = rec.mode === "band" ? "band" : "rel";
        const bandPct = Math.max(3, Math.min(30, Number(rec.bandPct) || 10));
        const thUp = Math.max(5, Math.min(300, Number(rec.thUp) || 50));
        const thDn = Math.max(5, Math.min(95, Number(rec.thDown) || 50));
        const minTrade = Math.max(0, Number(rec.minTradeAmt) || 10000);
        const diff = tot * targetPct - stockVal;
        if (Math.abs(diff) < minTrade) continue;

        const hitSell = mode === "band" ? (actualPct >= (targetPct * 100 + bandPct)) : (relPct >= thUp);
        const hitBuy = mode === "band" ? (actualPct <= (targetPct * 100 - bandPct)) : (relPct <= -thDn);
        if (!hitSell && !hitBuy) continue;

        const dir = hitSell ? "SELL" : "BUY";
        const dk = `DAREN:${c}:${dir}`;
        if (sentMap[dk]) continue;
        const estSh = Math.round(Math.abs(diff) / p);
        const navTxt = (q.estNav > 0 && typeof q.premPct === "number")
          ? `｜淨值 ${q.estNav.toFixed(2)} (${q.premPct >= 0 ? "+" : ""}${q.premPct.toFixed(2)}%${((hitBuy && q.premPct >= 1.0) || (hitSell && q.premPct <= -1.0)) ? " ⚠️折溢價偏大" : ""})`
          : "";
        rebalLines.push(
          `${hitSell ? "🔴【賣出再平衡】" : "🟢【買進再平衡】"}${c} 現價 ${p.toFixed(2)}（占比 ${actualPct.toFixed(1)}% / 目標 ${Math.round(targetPct * 100)}%）建議${hitSell ? "賣出" : "買進"}約 ${estSh.toLocaleString("en-US")} 股（約 ${Math.round(Math.abs(diff)).toLocaleString("en-US")} 元）${navTxt}`
        );
        sentMap[dk] = ymd; dirty = true;
      }
      if (rebalLines.length) {
        await _sendPushNotification(cfg, `⚖️【大仁哥正2 再平衡觸發提醒】\n` + rebalLines.join("\n"));
      }
    }
  }

  if (dirty) {
    await env.STOCK_KV.put("v19_etf_pro_alerted", JSON.stringify(sentMap), { expirationTtl: 604800 });
  }
}


// ==================== v5.03 正2 高勝率當沖引擎與逐檔即時 Telegram 買賣推播 ====================

const POS2_DT_UNIVERSE = [
  { sym: "00631L", name: "元大台灣50正2", short: "台灣50正2", market: "TW" },
  { sym: "00663L", name: "國泰臺灣加權正2", short: "國泰加權正2", market: "TW" },
  { sym: "00675L", name: "富邦臺灣加權正2", short: "富邦加權正2", market: "TW" },
  { sym: "00685L", name: "群益臺灣加權正2", short: "群益加權正2", market: "TW" }
];
const POS2_DT_MAP = Object.fromEntries(POS2_DT_UNIVERSE.map((x) => [x.sym, x]));
const POS2_DT_VALID_SET = new Set(POS2_DT_UNIVERSE.map((x) => x.sym));
const POS2_DT_COST_PCT = 0.18; // 台股 ETF 當沖雙邊成本（ETF 證交稅 0.1% + 手續費 2.8 折×2 ≈ 0.18%）

function _sanitizePos2DtSyms(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const x of raw) {
    const c = String(x || "").trim().toUpperCase();
    if (POS2_DT_VALID_SET.has(c) && !seen.has(c)) {
      seen.add(c);
      out.push(c);
    }
  }
  return out;
}

function _p2Round(n, d = 2) {
  const f = Math.pow(10, d);
  return Number.isFinite(Number(n)) ? Math.round(Number(n) * f) / f : null;
}

async function _fetchPos2FiveMinBars(sym, nowMs) {
  const hosts = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];
  for (const host of hosts) {
    const url = `https://${host}/v8/finance/chart/${encodeURIComponent(sym + ".TW")}?interval=5m&range=5d&_t=${nowMs}`;
    const r = await _fetchSafe(url, { headers: BASE_HEADERS }, 4500);
    if (!r || !r.ok || !r.text) continue;
    try {
      const yj = JSON.parse(r.text);
      const r0 = ((yj.chart || {}).result || [])[0];
      if (!r0 || !Array.isArray(r0.timestamp)) continue;
      const q0 = ((r0.indicators || {}).quote || [])[0] || {};
      const meta = r0.meta || {};
      const bars = [];
      for (let i = 0; i < r0.timestamp.length; i++) {
        const cl = q0.close && q0.close[i];
        if (typeof cl !== "number" || !Number.isFinite(cl) || cl <= 0) continue;
        const ts = Number(r0.timestamp[i]);
        const op = (q0.open && typeof q0.open[i] === "number" && q0.open[i] > 0) ? q0.open[i] : cl;
        const hiRaw = (q0.high && typeof q0.high[i] === "number" && q0.high[i] > 0) ? q0.high[i] : cl;
        const loRaw = (q0.low && typeof q0.low[i] === "number" && q0.low[i] > 0) ? q0.low[i] : cl;
        const hi = Math.max(hiRaw, op, cl);
        const lo = Math.min(loRaw, op, cl);
        const vol = (q0.volume && typeof q0.volume[i] === "number" && q0.volume[i] >= 0) ? q0.volume[i] : 0;
        const bucket = Math.floor(ts / 300);
        const twDate = new Date(ts * 1000 + 8 * 3600000);
        const ymd = _fmtYmdUtc(twDate);
        const twMin = twDate.getUTCHours() * 60 + twDate.getUTCMinutes();
        const prev = bars.length ? bars[bars.length - 1] : null;
        if (prev && Math.floor(prev.ts / 300) === bucket) {
          prev.h = Math.max(prev.h, hi);
          prev.l = Math.min(prev.l, lo);
          prev.c = cl;
          prev.v = Math.max(prev.v, vol);
        } else {
          bars.push({ ts, ymd, twMin, o: op, h: hi, l: lo, c: cl, v: vol });
        }
      }
      if (bars.length >= 6) {
        return {
          bars,
          prevClose: Number(meta.previousClose || meta.chartPreviousClose) || null
        };
      }
    } catch (_) {}
  }
  return { bars: [], prevClose: null };
}

function _computePos2Indicators(allBars, curYmd) {
  const n = allBars.length;
  if (!n) return [];
  const out = new Array(n);
  let ema9 = allBars[0].c;
  let ema21 = allBars[0].c;
  let kVal = 50, dVal = 50;
  let avgGain = 0, avgLoss = 0;
  let atr = Math.max(0.01, allBars[0].h - allBars[0].l);
  let curDay = "";
  let cumPV = 0, cumV = 0, cumTp = 0, dayCnt = 0;
  let orbHigh = 0, orbLow = 0;

  for (let i = 0; i < n; i++) {
    const b = allBars[i];
    if (b.ymd !== curDay) {
      curDay = b.ymd;
      cumPV = 0; cumV = 0; cumTp = 0; dayCnt = 0;
      orbHigh = 0; orbLow = 0;
    }
    dayCnt++;
    const tp = (b.h + b.l + b.c) / 3;
    cumTp += tp;
    if (b.v > 0) { cumPV += tp * b.v; cumV += b.v; }
    const vwap = cumV > 0 ? (cumPV / cumV) : (cumTp / dayCnt);

    // 開盤前 15 分鐘區間（ORB：09:00–09:14 或該日最初 3 根 5 分 K）
    if (dayCnt <= 3 || b.twMin < 555) {
      orbHigh = orbHigh > 0 ? Math.max(orbHigh, b.h) : b.h;
      orbLow = orbLow > 0 ? Math.min(orbLow, b.l) : b.l;
    }

    const prevEma9 = ema9;
    const prevEma21 = ema21;
    if (i > 0) {
      ema9 = b.c * (2 / 10) + ema9 * (8 / 10);
      ema21 = b.c * (2 / 22) + ema21 * (20 / 22);
    }

    // 5 分 K 9-KD(9,3,3)
    const st = Math.max(0, i - 8);
    let hi9 = -1e9, lo9 = 1e9;
    for (let j = st; j <= i; j++) {
      if (allBars[j].h > hi9) hi9 = allBars[j].h;
      if (allBars[j].l < lo9) lo9 = allBars[j].l;
    }
    const rsv = hi9 > lo9 ? ((b.c - lo9) / (hi9 - lo9)) * 100 : 50;
    const prevK = kVal, prevD = dVal;
    kVal = (2 / 3) * kVal + (1 / 3) * rsv;
    dVal = (2 / 3) * dVal + (1 / 3) * kVal;

    // 5 分 K RSI(14)
    let rsi = 50;
    if (i > 0) {
      const chg = b.c - allBars[i - 1].c;
      const gain = chg > 0 ? chg : 0;
      const loss = chg < 0 ? -chg : 0;
      if (i <= 14) {
        avgGain += gain / 14;
        avgLoss += loss / 14;
      } else {
        avgGain = (avgGain * 13 + gain) / 14;
        avgLoss = (avgLoss * 13 + loss) / 14;
      }
      rsi = avgLoss > 0 ? (100 - 100 / (1 + avgGain / avgLoss)) : (avgGain > 0 ? 100 : 50);
    }

    // 5 分 K ATR(10)
    if (i > 0) {
      const pc = allBars[i - 1].c;
      const tr = Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
      atr = (atr * 9 + tr) / 10;
    }

    // 當日最近 5 根均量比
    let vSum = 0, vCnt = 0;
    for (let j = Math.max(0, i - 5); j < i; j++) {
      if (allBars[j].ymd === curDay && allBars[j].v > 0) {
        vSum += allBars[j].v;
        vCnt++;
      }
    }
    const avgV5 = vCnt > 0 ? (vSum / vCnt) : 0;
    const volRatio = (avgV5 > 0 && b.v > 0) ? Math.min(9.9, b.v / avgV5) : 1.0;
    const clv = b.h > b.l ? ((b.c - b.l) / (b.h - b.l)) : 0.5;
    const vwapDistPct = vwap > 0 ? ((b.c - vwap) / vwap) * 100 : 0;

    out[i] = {
      ...b,
      dayCnt,
      vwap,
      orbHigh: orbHigh || b.h,
      orbLow: orbLow || b.l,
      ema9,
      ema21,
      prevEma9,
      prevEma21,
      k: kVal,
      d: dVal,
      prevK,
      prevD,
      rsi,
      atr,
      volRatio,
      clv,
      vwapDistPct
    };
  }
  return out;
}

function _scorePos2Bar(pt, opts = {}) {
  const premPct = (typeof opts.premPct === "number" && Number.isFinite(opts.premPct)) ? opts.premPct : null;
  const txfPct = (typeof opts.txfPct === "number" && Number.isFinite(opts.txfPct)) ? opts.txfPct : null;
  const price = pt.c;
  const premVeto = premPct !== null && premPct >= 0.80;

  // 戰法 A：順勢突破（VWAP 之上 × ORB 高點突破或回踩均線 × EMA9>EMA21 × 5m KD/RSI 強勢 × 折溢價防呆）
  let scoreA = 0;
  const reasonsA = [];
  if (price >= pt.vwap) { scoreA += 20; reasonsA.push("站上VWAP均價線"); }
  if (pt.dayCnt >= 4 && price > pt.orbHigh) {
    scoreA += 22; reasonsA.push("突破開盤15分ORB高點");
  } else if (pt.dayCnt >= 4 && pt.l <= pt.vwap * 1.003 && price > pt.ema9 && price >= pt.vwap) {
    scoreA += 18; reasonsA.push("回踩VWAP支撐站回EMA9");
  }
  if (pt.ema9 > pt.ema21 && pt.ema9 >= pt.prevEma9) { scoreA += 16; reasonsA.push("5分EMA9>EMA21多頭發散"); }
  if (pt.k > pt.d && pt.k < 78) {
    scoreA += 14;
    if (pt.prevK <= pt.prevD) { scoreA += 6; reasonsA.push("5分KD黃金交叉"); }
    else reasonsA.push("5分KD偏多不鈍化");
  }
  if (pt.rsi >= 52 && pt.rsi <= 74) { scoreA += 10; reasonsA.push("RSI強勢健康區"); }
  if (pt.volRatio >= 1.25) { scoreA += 10; reasonsA.push(`量比${pt.volRatio.toFixed(1)}x放量`); }
  if (pt.clv >= 0.55 && pt.c >= pt.o) { scoreA += 8; reasonsA.push("實體紅K強勢收高"); }

  // 戰法 B：急殺折價反彈（VWAP 負乖離 / RSI 超跌 × 5m KD 低檔金叉 × 止跌下影紅K）
  let scoreB = 0;
  const reasonsB = [];
  if (pt.vwapDistPct <= -0.55) { scoreB += 22; reasonsB.push(`負乖離VWAP ${pt.vwapDistPct.toFixed(2)}%`); }
  if (pt.rsi <= 35) { scoreB += 18; reasonsB.push(`5分RSI超跌(${pt.rsi.toFixed(0)})`); }
  if (pt.prevK <= pt.prevD && pt.k > pt.d && pt.k <= 36) { scoreB += 28; reasonsB.push("5分KD低檔黃金交叉"); }
  else if (pt.k > pt.d && pt.k <= 28) { scoreB += 18; reasonsB.push("5分KD低檔翻揚"); }
  if (pt.c >= pt.o || pt.clv >= 0.55) { scoreB += 14; reasonsB.push("止跌紅K/下影承接"); }
  if (pt.volRatio >= 1.15) { scoreB += 10; reasonsB.push(`承接量比${pt.volRatio.toFixed(1)}x`); }

  // 淨值折溢價邊界加扣分（正2專屬優勢）
  if (premPct !== null) {
    if (premPct <= -0.10) { scoreA += 8; scoreB += 10; reasonsA.push(`折價${premPct.toFixed(2)}%撿便宜`); reasonsB.push(`折價${premPct.toFixed(2)}%護體`); }
    else if (premPct <= 0.35) { scoreA += 4; scoreB += 6; }
    else if (premPct >= 0.55 && premPct < 0.80) { scoreA -= 10; scoreB -= 15; reasonsA.push(`溢價+${premPct.toFixed(2)}%偏高`); }
    else if (premPct >= 0.80) { scoreA = Math.min(scoreA, 55); scoreB = Math.min(scoreB, 50); reasonsA.push(`⚠️高溢價+${premPct.toFixed(2)}%禁止追買`); }
  }
  // 台指期領先共振
  if (txfPct !== null) {
    if (txfPct >= 0.20) { scoreA += 5; reasonsA.push(`台指期+${txfPct.toFixed(2)}%共振`); }
    else if (txfPct <= -0.35) { scoreA -= 18; reasonsA.push(`⚠️台指期${txfPct.toFixed(2)}%轉弱背離`); }
  }

  scoreA = Math.max(0, Math.min(100, Math.round(scoreA)));
  scoreB = Math.max(0, Math.min(100, Math.round(scoreB)));

  const useB = scoreB > scoreA && scoreB >= 60;
  const bestScore = useB ? scoreB : scoreA;
  const strategyCode = useB ? "BUY_OVERSOLD" : "BUY_ORB_VWAP";
  const strategyLabel = useB ? "急殺折價反彈" : "VWAP×ORB順勢突破";
  const reasons = (useB ? reasonsB : reasonsA).slice(0, 4);

  // 獨立賣出／過熱警戒（供空手或既有庫存參考）
  const kdDeadHigh = pt.prevK >= pt.prevD && pt.k < pt.d && pt.k >= 76 && price <= pt.ema9 * 1.001;
  const premOverheat = premPct !== null && premPct >= 0.75 && pt.k >= 72 && pt.k < pt.d;
  const orbBreakdown = pt.dayCnt >= 4 && price < pt.orbLow && price < pt.vwap && pt.ema9 < pt.ema21 && pt.rsi <= 44;
  let sellTrigger = null;
  if (premOverheat) sellTrigger = { code: "SELL_OVERHEAT", label: `高溢價(+${premPct.toFixed(2)}%)＋5分KD高檔死叉` };
  else if (kdDeadHigh) sellTrigger = { code: "SELL_OVERHEAT", label: `5分KD高檔死叉(K=${pt.k.toFixed(0)})且跌破EMA9` };
  else if (orbBreakdown) sellTrigger = { code: "SELL_OVERHEAT", label: "跌破開盤ORB低點與VWAP轉空" };

  // 動態停損／停利目標價位（配合正2雙倍波動特性）
  const atrPct = price > 0 ? (pt.atr / price) : 0.005;
  const stopDist = Math.min(0.010, Math.max(0.006, atrPct * 1.5));
  const rawStop = Math.min(pt.vwap * 0.9965, price * (1 - stopDist));
  const stopLoss = _p2Round(Math.max(price * 0.990, Math.min(price * 0.994, rawStop)));
  const tp1 = _p2Round(price * 1.009);
  const tp2 = _p2Round(price * 1.0145);
  const trailStart = _p2Round(price * 1.0085);

  const inBuyWindow = pt.twMin >= 555 && pt.twMin <= 765; // 09:15 ~ 12:45
  let signal = "WAIT";
  let signalLabel = "盤整觀望";
  if (bestScore >= 75 && !premVeto && inBuyWindow) {
    signal = "BUY";
    signalLabel = `建議買進｜${strategyLabel}`;
  } else if (sellTrigger) {
    signal = "SELL";
    signalLabel = `高檔／破線賣出警戒`;
  } else if (bestScore >= 62 && !premVeto) {
    signal = "WATCH";
    signalLabel = `蓄勢觀察｜${strategyLabel}`;
  } else if (premVeto) {
    signal = "WAIT";
    signalLabel = "高溢價防呆・不追高";
  }

  return {
    score: bestScore,
    scoreOrb: scoreA,
    scoreRebound: scoreB,
    strategyCode,
    strategyLabel,
    reasons,
    premVeto,
    sellTrigger,
    signal,
    signalLabel,
    stopLoss,
    tp1,
    tp2,
    trailStart
  };
}

function _backtestPos2Indicators(indBars, sym, shortName) {
  if (!indBars.length) {
    return { days: 0, trades: 0, wins: 0, losses: 0, winRatePct: null, totalPnlPct: 0, avgPnlPct: 0, profitFactor: null, recentTrades: [] };
  }
  const daySet = new Set(indBars.map((b) => b.ymd));
  const trades = [];
  let pos = null;
  let dayCountMap = {};

  for (let i = 0; i < indBars.length; i++) {
    const pt = indBars[i];
    const d = pt.ymd;
    if (pos && pos.ymd !== d) {
      // 跨日保護（理論上 13:15 已平倉）
      const prevBar = indBars[i - 1];
      const net = ((prevBar.c - pos.entry) / pos.entry) * 100 - POS2_DT_COST_PCT;
      trades.push({ sym, shortName, date: pos.ymd, strategy: pos.strategyLabel, entry: _p2Round(pos.entry), exit: _p2Round(prevBar.c), netPnlPct: _p2Round(net), reason: "收盤平倉" });
      pos = null;
    }

    if (pos) {
      if (pt.h > pos.high) pos.high = pt.h;
      const rawPct = ((pt.c - pos.entry) / pos.entry) * 100;
      const peakPct = ((pos.high - pos.entry) / pos.entry) * 100;
      const pbPct = pos.high > 0 ? ((pos.high - pt.c) / pos.high) * 100 : 0;
      let exitReason = null;
      let exitPrice = pt.c;

      if (pt.twMin >= 795) {
        exitReason = "13:15 尾盤平倉";
      } else if (pt.l <= pos.stopLoss) {
        exitPrice = Math.min(pt.c, pos.stopLoss);
        exitReason = "觸及停損線";
      } else if (peakPct >= 0.85 && pbPct >= 0.40) {
        exitReason = "移動停利鎖利";
      } else if (rawPct >= 1.10 && pt.k >= 74 && pt.k < pt.d) {
        exitReason = "達標KD高檔停利";
      } else if (pt.c < pt.vwap && pt.ema9 < pt.ema21 && rawPct <= -0.45) {
        exitReason = "跌破VWAP止血";
      }

      if (exitReason) {
        const net = ((exitPrice - pos.entry) / pos.entry) * 100 - POS2_DT_COST_PCT;
        trades.push({
          sym,
          shortName,
          date: d,
          strategy: pos.strategyLabel,
          entry: _p2Round(pos.entry),
          exit: _p2Round(exitPrice),
          netPnlPct: _p2Round(net),
          reason: exitReason
        });
        pos = null;
      }
      continue;
    }

    // 開倉掃描（09:15–12:45，每檔每日最多 2 趟）
    if (pt.twMin >= 555 && pt.twMin <= 765 && (dayCountMap[d] || 0) < 2) {
      const ev = _scorePos2Bar(pt, {});
      if (ev.signal === "BUY") {
        pos = {
          ymd: d,
          entry: pt.c,
          high: pt.c,
          stopLoss: ev.stopLoss,
          strategyLabel: ev.strategyLabel
        };
        dayCountMap[d] = (dayCountMap[d] || 0) + 1;
      }
    }
  }

  const wins = trades.filter((t) => t.netPnlPct > 0);
  const losses = trades.filter((t) => t.netPnlPct <= 0);
  const totalPnlPct = _p2Round(trades.reduce((s, t) => s + t.netPnlPct, 0));
  const avgPnlPct = trades.length ? _p2Round(totalPnlPct / trades.length) : 0;
  const winRatePct = trades.length ? _p2Round((wins.length / trades.length) * 100, 1) : null;
  const grossWin = wins.reduce((s, t) => s + t.netPnlPct, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.netPnlPct, 0));
  const profitFactor = grossLoss > 0 ? _p2Round(grossWin / grossLoss) : (grossWin > 0 ? 9.99 : null);

  return {
    days: daySet.size,
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct,
    totalPnlPct,
    avgPnlPct,
    profitFactor,
    recentTrades: trades.slice(-8).reverse()
  };
}

async function _fetchTxfLeadInfo(env) {
  try {
    const cachedRaw = _memGet("txf:ha_push") || (await _edgeCacheGet("v500_txf_ha_push", false));
    const cached = typeof cachedRaw === "string" ? JSON.parse(cachedRaw) : cachedRaw;
    if (cached && Number(cached.price) > 1000 && typeof cached.pct === "number") {
      return { price: cached.price, pct: cached.pct, src: cached.txfSrc || "taifex_ha" };
    }
    const r = await _fetchSafe(
      "https://mis.taifex.com.tw/futures/api/getQuoteList",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": BASE_HEADERS["User-Agent"] },
        body: JSON.stringify({ MarketType: "0", SymbolType: "F", KindID: "1", CID: "TXF", ExpireMonth: "", RowSize: "全部", PageNo: "", SortColumn: "", AscDesc: "A" })
      },
      2500
    );
    if (r && r.ok && r.text) {
      const j = JSON.parse(r.text);
      const list = (j && j.RtData && Array.isArray(j.RtData.QuoteList)) ? j.RtData.QuoteList : [];
      const row = list.find((q) => /^TXF[A-Z]\d-F$/i.test(String(q.SymbolID || "")) && Number(q.CLastPrice) > 1000);
      if (row) {
        return {
          price: Math.round(Number(row.CLastPrice)),
          pct: _p2Round(Number(row.CDiffRate)),
          src: "taifex_mis"
        };
      }
    }
  } catch (_) {}
  return null;
}

async function _computePos2DayTradeAll(env, ctx, opts = {}) {
  const syms = (Array.isArray(opts.syms) && opts.syms.length)
    ? _sanitizePos2DtSyms(opts.syms)
    : POS2_DT_UNIVERSE.map((x) => x.sym);
  const bypassCache = Boolean(opts.bypassCache);
  const mf = _getMarketSessionFlags(false);
  const cacheKey = `v503_pos2_dt_${syms.join("_")}`;
  if (!bypassCache) {
    const hit = await _edgeCacheGet(cacheKey, false);
    if (hit) {
      try { return typeof hit === "string" ? JSON.parse(hit) : hit; } catch (_) {}
    }
  }

  const nowMs = Date.now();
  const twNow = new Date(nowMs + 8 * 3600000);
  const todayYmd = _fmtYmdUtc(twNow);
  const nowTwMin = twNow.getUTCHours() * 60 + twNow.getUTCMinutes();

  // 0 耗富果：同時抓取 TWSE MIS＋即時淨值/折溢價（lane=watchlist）、台指期領先指標、與各檔 5 分 K（5日）
  const [qObj, txfLead, ...barsList] = await Promise.all([
    _handleQuotesAndFull(new URLSearchParams({ lane: "watchlist", tw: syms.join(","), nocache: "1" }), "", ctx, env)
      .then((r) => r.json())
      .catch(() => ({})),
    _fetchTxfLeadInfo(env),
    ...syms.map((s) => _fetchPos2FiveMinBars(s, nowMs))
  ]);
  const liveQuotes = (qObj && qObj.quotes) || {};

  // 讀取今日雲端狀態（標示哪些檔目前有進行中的當沖推播多單）
  let kvState = {};
  if (env && env.STOCK_KV) {
    try {
      const rawS = await env.STOCK_KV.get("v20_pos2_dt_state");
      if (rawS) kvState = JSON.parse(rawS) || {};
    } catch (_) {}
  }

  const items = [];
  let aggTrades = 0, aggWins = 0, aggPnl = 0;

  for (let idx = 0; idx < syms.length; idx++) {
    const sym = syms[idx];
    const meta = POS2_DT_MAP[sym] || { sym, name: sym, short: sym };
    const { bars, prevClose: yahooPrev } = barsList[idx] || { bars: [], prevClose: null };
    const lq = liveQuotes[sym] || {};
    const premPct = (typeof lq.premPct === "number" && Number.isFinite(lq.premPct)) ? _p2Round(lq.premPct) : null;
    const estNav = (Number(lq.estNav) > 0) ? _p2Round(lq.estNav) : null;

    if (!bars.length) {
      items.push({
        sym,
        name: meta.name,
        short: meta.short,
        price: Number(lq.price) > 0 ? _p2Round(lq.price) : null,
        chgPct: typeof lq.chgPct === "number" ? _p2Round(lq.chgPct) : null,
        estNav,
        premPct,
        signal: "WAIT",
        signalLabel: "暫無5分K資料",
        score: 0,
        reasons: ["等待開盤 5 分 K 累積"],
        backtest: { days: 0, trades: 0, wins: 0, losses: 0, winRatePct: null, totalPnlPct: 0, recentTrades: [] }
      });
      continue;
    }

    const workBars = bars.map((b) => ({ ...b }));
    const lastBar = workBars[workBars.length - 1];
    // 盤中將最新官方即時成交價注入最後一根 5 分 K，確保 VWAP / KD / RSI 零延遲
    if (mf.isTwOpen && lastBar.ymd === todayYmd && Number(lq.price) > 0) {
      lastBar.c = Number(lq.price);
      lastBar.h = Math.max(lastBar.h, lastBar.c);
      lastBar.l = Math.min(lastBar.l, lastBar.c);
    }

    const indBars = _computePos2Indicators(workBars, lastBar.ymd);
    const curPt = indBars[indBars.length - 1];
    const evalRes = _scorePos2Bar(curPt, { premPct, txfPct: txfLead ? txfLead.pct : null });
    const bt = _backtestPos2Indicators(indBars, sym, meta.short);
    aggTrades += bt.trades;
    aggWins += bt.wins;
    aggPnl += bt.totalPnlPct || 0;

    const prevClose = Number(lq.prevClose) > 0 ? Number(lq.prevClose) : (yahooPrev || null);
    const price = _p2Round(curPt.c);
    const chgPct = (typeof lq.chgPct === "number" && Number.isFinite(lq.chgPct))
      ? _p2Round(lq.chgPct)
      : (prevClose && price ? _p2Round(((price - prevClose) / prevClose) * 100) : null);

    const activePos = (kvState._ymd === todayYmd && kvState[sym] && kvState[sym].status === "LONG")
      ? {
          status: "LONG",
          entryPrice: kvState[sym].entryPrice,
          entryTime: kvState[sym].entryTime,
          entryType: kvState[sym].entryType,
          highPrice: kvState[sym].highPrice,
          stopLoss: kvState[sym].stopLoss,
          tp1: kvState[sym].tp1,
          unrealizedNetPct: price && kvState[sym].entryPrice
            ? _p2Round(((price - kvState[sym].entryPrice) / kvState[sym].entryPrice) * 100 - POS2_DT_COST_PCT)
            : 0
        }
      : null;

    items.push({
      sym,
      name: meta.name,
      short: meta.short,
      sessionDate: curPt.ymd,
      barTs: curPt.ts,
      twMin: curPt.twMin,
      price,
      prevClose: prevClose ? _p2Round(prevClose) : null,
      chgPct,
      estNav,
      premPct,
      vwap: _p2Round(curPt.vwap),
      vwapDistPct: _p2Round(curPt.vwapDistPct),
      orbHigh: _p2Round(curPt.orbHigh),
      orbLow: _p2Round(curPt.orbLow),
      ema9: _p2Round(curPt.ema9),
      ema21: _p2Round(curPt.ema21),
      kdK: _p2Round(curPt.k, 1),
      kdD: _p2Round(curPt.d, 1),
      rsi14: _p2Round(curPt.rsi, 1),
      volRatio: _p2Round(curPt.volRatio),
      score: evalRes.score,
      scoreOrb: evalRes.scoreOrb,
      scoreRebound: evalRes.scoreRebound,
      strategyCode: evalRes.strategyCode,
      strategyLabel: evalRes.strategyLabel,
      signal: evalRes.signal,
      signalLabel: evalRes.signalLabel,
      premVeto: evalRes.premVeto,
      sellTrigger: evalRes.sellTrigger,
      reasons: evalRes.reasons,
      stopLoss: evalRes.stopLoss,
      tp1: evalRes.tp1,
      tp2: evalRes.tp2,
      trailStart: evalRes.trailStart,
      activePos,
      backtest: bt
    });
  }

  const payload = {
    ok: true,
    version: "pos2-dt-v1.0",
    updatedAt: new Date(nowMs).toISOString(),
    taipeiDate: todayYmd,
    taipeiMin: nowTwMin,
    isTwOpen: mf.isTwOpen,
    costPct: POS2_DT_COST_PCT,
    txfLead,
    summary: {
      count: items.length,
      buyCount: items.filter((x) => x.signal === "BUY").length,
      sellCount: items.filter((x) => x.signal === "SELL").length,
      watchCount: items.filter((x) => x.signal === "WATCH").length,
      btTrades: aggTrades,
      btWins: aggWins,
      btWinRatePct: aggTrades > 0 ? _p2Round((aggWins / aggTrades) * 100, 1) : null,
      btTotalPnlPct: _p2Round(aggPnl)
    },
    items
  };
  _edgeCachePut(cacheKey, JSON.stringify(payload), mf.isTwOpen ? 30 : 300, ctx);
  return payload;
}

function _formatPos2DtTestMessage(scan, selectedSyms) {
  const twNow = new Date(Date.now() + 8 * 3600000);
  const hhmm = String(twNow.getUTCHours()).padStart(2, "0") + ":" + String(twNow.getUTCMinutes()).padStart(2, "0");
  const selTxt = selectedSyms && selectedSyms.length ? selectedSyms.join("、") : "全部 4 檔（預覽）";
  const txfTxt = scan.txfLead ? `｜台指期 ${scan.txfLead.price} (${scan.txfLead.pct >= 0 ? "+" : ""}${scan.txfLead.pct}%)` : "";
  const lines = [
    `⚡【正2 當沖買賣即時通知｜測試快訊 ${hhmm}】`,
    `📌 已訂閱標的：${selTxt}${txfTxt}`
  ];
  for (const it of (scan.items || [])) {
    const ico = it.signal === "BUY" ? "🟢" : (it.signal === "SELL" ? "🔴" : (it.signal === "WATCH" ? "🟡" : "⚪"));
    const prem = it.premPct !== null ? `｜折溢價 ${it.premPct >= 0 ? "+" : ""}${it.premPct}%` : "";
    const bt = it.backtest && it.backtest.trades > 0 ? `｜5日勝率 ${it.backtest.winRatePct}% (${it.backtest.wins}/${it.backtest.trades})` : "";
    lines.push(`${ico} ${it.sym} ${it.short} ${it.price ?? "--"}｜${it.signalLabel}（${it.score}分）${prem}${bt}`);
  }
  lines.push("💡 盤中 09:15–13:29 每 5 分鐘自動巡檢，達買進（≥75分）或停利／移動停利／停損／13:15尾盤平倉將即時推播。");
  return lines.join("\n");
}

async function _checkPos2DayTradeAlerts(env, ctx) {
  if (!env || !env.STOCK_KV) return;
  const nowMs = Date.now();
  const twNow = new Date(nowMs + 8 * 3600000);
  const dow = twNow.getUTCDay();
  const ymd = _fmtYmdUtc(twNow);
  const twMin = twNow.getUTCHours() * 60 + twNow.getUTCMinutes();
  // 僅於台灣交易日 09:15–13:29 巡檢（避開前 15 分鐘洗盤與盤後）
  if (dow === 0 || dow === 6 || TW_HOLIDAYS[ymd]) return;
  if (twMin < 555 || twMin > 809) return;

  const [cfgRaw, stateRaw] = await Promise.all([
    env.STOCK_KV.get("v11_alert_cfg"),
    env.STOCK_KV.get("v20_pos2_dt_state")
  ]);
  if (!cfgRaw) return;
  let cfg = null;
  try { cfg = JSON.parse(cfgRaw); } catch (_) { return; }
  if (!cfg || !(cfg.discordWebhook || (cfg.telegramToken && cfg.telegramChatId))) return;
  if (!cfg.pos2DayTradeAlert) return;

  const selectedSyms = _sanitizePos2DtSyms(cfg.pos2DayTradeSyms);
  if (!selectedSyms.length) return;

  // 夜間靜音檢查
  let inQuiet = false;
  if (cfg.quietEnabled) {
    const toM = (str, def) => { const m = String(str || "").match(/^(\d{2}):(\d{2})$/); return m ? Number(m[1]) * 60 + Number(m[2]) : def; };
    const sM = toM(cfg.quietStart, 30), eM = toM(cfg.quietEnd, 450);
    inQuiet = sM <= eM ? (twMin >= sM && twMin <= eM) : (twMin >= sM || twMin <= eM);
  }
  const allowStopInQuiet = cfg.quietAllowStop !== false;

  let stMap = {};
  try { if (stateRaw) stMap = JSON.parse(stateRaw) || {}; } catch (_) {}
  if (stMap._ymd !== ymd) stMap = { _ymd: ymd };

  const scan = await _computePos2DayTradeAll(env, ctx, { syms: selectedSyms, bypassCache: true });
  const hhmm = String(twNow.getUTCHours()).padStart(2, "0") + ":" + String(twNow.getUTCMinutes()).padStart(2, "0");
  const txfTxt = scan.txfLead ? `｜台指期 ${scan.txfLead.price} (${scan.txfLead.pct >= 0 ? "+" : ""}${scan.txfLead.pct}%)` : "";
  const buyMsgs = [];
  const sellMsgs = [];
  let dirty = false;

  for (const item of (scan.items || [])) {
    if (!item || !item.sym || !(item.price > 0)) continue;
    if (item.sessionDate && item.sessionDate !== ymd) continue;
    const sym = item.sym;
    const st = (stMap[sym] && typeof stMap[sym] === "object")
      ? stMap[sym]
      : { status: "FLAT", dayTrades: 0, lastBuyAt: 0, lastSellAt: 0, lastOverheatSellAt: 0 };
    stMap[sym] = st;

    const premTxt = item.premPct !== null
      ? `｜淨值 ${item.estNav ?? "--"} (${item.premPct >= 0 ? "+" : ""}${item.premPct}%)`
      : "";

    if (st.status === "LONG" && st.entryPrice > 0) {
      if (item.price > (st.highPrice || st.entryPrice)) {
        st.highPrice = item.price;
        dirty = true;
      }
      const rawPct = ((item.price - st.entryPrice) / st.entryPrice) * 100;
      const netPct = _p2Round(rawPct - POS2_DT_COST_PCT);
      const peakPct = ((st.highPrice - st.entryPrice) / st.entryPrice) * 100;
      const pbPct = st.highPrice > 0 ? ((st.highPrice - item.price) / st.highPrice) * 100 : 0;

      let exitTag = null;
      let isUrgentStop = false;
      if (twMin >= 795) {
        exitTag = "⏰ 13:15 尾盤當沖平倉（落實不留倉紀律）";
        isUrgentStop = true;
      } else if (item.price <= st.entryPrice * 0.990) {
        exitTag = `🛡️ 觸及硬停損線（-1.0%）果斷止血`;
        isUrgentStop = true;
      } else if (item.price <= st.stopLoss || (item.price < item.vwap && item.ema9 < item.ema21 && rawPct <= -0.45)) {
        exitTag = `🛡️ 跌破動態防守價(${st.stopLoss})／VWAP 轉弱出場`;
        isUrgentStop = true;
      } else if (peakPct >= 0.85 && pbPct >= 0.40) {
        exitTag = `🟠 移動停利鎖利（高點 ${st.highPrice} 回落 -${pbPct.toFixed(2)}%）`;
      } else if ((rawPct >= 1.10 && item.kdK >= 74 && item.kdK < item.kdD) || (rawPct >= 0.80 && item.premPct !== null && item.premPct >= 0.85)) {
        exitTag = `🎯 達標停利落袋（5分K高檔死叉／高溢價）`;
      }

      if (exitTag && (!inQuiet || (isUrgentStop && allowStopInQuiet))) {
        st.status = "FLAT";
        st.lastSellAt = nowMs;
        st.dayTrades = (Number(st.dayTrades) || 0) + 1;
        dirty = true;
        const pnlSign = netPct >= 0 ? "+" : "";
        sellMsgs.push(
          `🔴 ${sym} ${item.short}｜現價 ${item.price}${premTxt}\n` +
          `   出場理由：${exitTag}\n` +
          `   進場 ${st.entryPrice} (${st.entryTime || "--"}) → 出場 ${item.price}｜預估淨損益 ${pnlSign}${netPct}%（已扣 0.18% ETF 稅費）`
        );
      }
      continue;
    }

    // FLAT 狀態：檢查 09:15–12:45 買進訊號（每檔每日最多 3 趟、同向冷卻 25 分鐘）
    if (
      !inQuiet &&
      twMin >= 555 && twMin <= 765 &&
      (Number(st.dayTrades) || 0) < 3 &&
      (nowMs - (Number(st.lastBuyAt) || 0)) >= 25 * 60000 &&
      item.signal === "BUY" &&
      !item.premVeto
    ) {
      st.status = "LONG";
      st.entryPrice = item.price;
      st.entryTime = hhmm;
      st.entryType = item.strategyLabel;
      st.highPrice = item.price;
      st.stopLoss = item.stopLoss;
      st.tp1 = item.tp1;
      st.tp2 = item.tp2;
      st.lastBuyAt = nowMs;
      dirty = true;
      buyMsgs.push(
        `🟢 ${sym} ${item.short}｜現價 ${item.price}${premTxt}\n` +
        `   戰法：${item.strategyLabel}（綜合勝率評分 ${item.score} 分）\n` +
        `   指標：VWAP ${item.vwap}｜5分KD ${item.kdK}/${item.kdD}｜RSI ${item.rsi14}｜量比 ${item.volRatio}x\n` +
        `   依據：${(item.reasons || []).join("、")}\n` +
        `   紀律：停損 ${item.stopLoss}｜停利一 ${item.tp1}｜移動停利啟動 ${item.trailStart}（回落-0.4%出）｜13:15前平倉`
      );
      continue;
    }

    // FLAT 狀態：高檔過熱／破線轉空賣出警戒（供既有庫存沖銷／避險參考，冷卻 45 分鐘）
    if (
      !inQuiet &&
      twMin >= 565 && twMin <= 790 &&
      (nowMs - (Number(st.lastOverheatSellAt) || 0)) >= 45 * 60000 &&
      item.signal === "SELL" &&
      item.sellTrigger
    ) {
      st.lastOverheatSellAt = nowMs;
      dirty = true;
      sellMsgs.push(
        `🟠 ${sym} ${item.short}｜現價 ${item.price}${premTxt}\n` +
        `   高檔／轉弱賣出警戒：${item.sellTrigger.label}\n` +
        `   指標：VWAP ${item.vwap}｜5分KD ${item.kdK}/${item.kdD}｜RSI ${item.rsi14}（供高檔當沖減碼／先賣參考）`
      );
    }
  }

  let sentOk = false;
  if (buyMsgs.length) {
    const resB = await _sendPushNotification(cfg, `⚡🟢【正2 當沖買進訊號 ${hhmm}】${txfTxt}\n` + buyMsgs.join("\n\n"));
    if (resB.some((x) => x.ok)) sentOk = true;
  }
  if (sellMsgs.length) {
    const resS = await _sendPushNotification(cfg, `⚡🔴【正2 當沖賣出訊號 ${hhmm}】${txfTxt}\n` + sellMsgs.join("\n\n"));
    if (resS.some((x) => x.ok)) sentOk = true;
  }
  if (dirty || sentOk) {
    await env.STOCK_KV.put("v20_pos2_dt_state", JSON.stringify(stMap), { expirationTtl: 172800 });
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
        await _checkEconAlerts(env, ctx);
        await _checkKd60mAlerts(env, ctx);
        await _checkDailyCloseReport(env, ctx);
        await _checkChuBuySignals(env, ctx);
        await _checkMacroSignalAlert(env, ctx);
        await _checkEtfProAlerts(env, ctx);
        await _checkPos2DayTradeAlerts(env, ctx);
      })()
    );
  }
};
