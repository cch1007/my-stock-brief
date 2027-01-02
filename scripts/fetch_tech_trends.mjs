#!/usr/bin/env node
/**
 * 科技業產業趨勢與美台供應鏈連動引擎（v19.04 / tech-trends-v1.0）
 *
 * 1. 8 大科技次產業動能評分（美股領先 ↔ 台股供應鏈）＋ TSM ADR 溢價率 ＋ SOXX/IGV 軟硬體輪動
 * 2. 15 家美股科技巨頭最新談話／法說擷取 → 混合 AI（Gemini 2.5 Flash）或規則知識圖譜研判台股連動
 * 3. 台股科技龍頭官方月營收 YoY / MoM（TWSE + TPEx OpenAPI）
 * 4. 15 家美股巨頭財報／法說倒數雷達（Nasdaq Earnings Calendar）
 * 5. 輸出完整版 data/tech_trends.json（看盤網頁）與精簡版 data/tech_trends_ha.json（<14KB 給 HA Green）
 */
import fs from "node:fs";
import path from "node:path";

const UA = "Mozilla/5.0 (compatible; Google-Agent; +https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent)";
const ROOT = process.cwd();
const OUT_FULL = path.join(ROOT, "data", "tech_trends.json");
const OUT_HA = path.join(ROOT, "data", "tech_trends_ha.json");

const GIANTS_15 = {
  NVDA: { nameZh: "輝達 NVIDIA", ceo: "黃仁勳", sector: "ai_compute", twStocks: ["2330 台積電", "2382 廣達", "3231 緯創", "3017 奇鋐", "3711 日月光投控"], theme: "AI GPU、Blackwell/Rubin 平台、CoWoS 與液冷伺服器" },
  TSM:  { nameZh: "台積電 ADR", ceo: "魏哲家", sector: "ai_compute", twStocks: ["2330 台積電", "3131 弘塑", "3711 日月光投控", "3583 辛耘"], theme: "先進製程 2nm/N3、CoWoS 擴產與 AI 晶圓代工" },
  AVGO: { nameZh: "博通 Broadcom", ceo: "陳福陽", sector: "ai_compute", twStocks: ["2330 台積電", "2345 智邦", "3661 世芯-KY", "3711 日月光投控"], theme: "客製化 AI ASIC 晶片、高速乙太網交換器與光通訊" },
  AMD:  { nameZh: "超微 AMD", ceo: "蘇姿丰", sector: "ai_compute", twStocks: ["2330 台積電", "3231 緯創", "2356 英業達", "3653 健策"], theme: "MI 系列 AI 加速器、伺服器 CPU 與先進封裝" },
  ASML: { nameZh: "艾司摩爾 ASML", ceo: "Christophe Fouquet", sector: "ai_compute", twStocks: ["2330 台積電", "3680 家登", "3131 弘塑", "6196 帆宣"], theme: "EUV / High-NA 曝光機訂單與半導體設備資本支出" },
  MSFT: { nameZh: "微軟 Microsoft", ceo: "Satya Nadella", sector: "cloud_capex", twStocks: ["2382 廣達", "6669 緯穎", "2345 智邦", "2308 台達電"], theme: "Azure AI 雲端資本支出、自研 Maia 晶片與資料中心建置" },
  GOOGL:{ nameZh: "Alphabet (Google)", ceo: "Sundar Pichai", sector: "cloud_capex", twStocks: ["2330 台積電", "2382 廣達", "2345 智邦", "2383 台光電"], theme: "TPU 客製化晶片、AI 資料中心 CapEx 與高速交換器" },
  AMZN: { nameZh: "亞馬遜 Amazon", ceo: "Andy Jassy", sector: "cloud_capex", twStocks: ["6669 緯穎", "3661 世芯-KY", "2345 智邦", "2383 台光電"], theme: "AWS Trainium 自研 ASIC、雲端 AI 伺服器擴產" },
  META: { nameZh: "Meta", ceo: "Mark Zuckerberg", sector: "cloud_capex", twStocks: ["6669 緯穎", "2382 廣達", "3017 奇鋐", "2345 智邦"], theme: "大型 AI 訓練叢集、開源模型與高階伺服器資本支出" },
  TSLA: { nameZh: "特斯拉 Tesla", ceo: "Elon Musk", sector: "robotics_ev", twStocks: ["2308 台達電", "1536 和大", "2049 上銀", "2359 所羅門"], theme: "FSD 自駕、Optimus 人形機器人、Dojo 超算與儲能" },
  AAPL: { nameZh: "蘋果 Apple", ceo: "Tim Cook", sector: "edge_ai", twStocks: ["2330 台積電", "2317 鴻海", "3008 大立光", "2313 華通"], theme: "Apple Intelligence 邊緣 AI、iPhone 換機週期與自研晶片" },
  MU:   { nameZh: "美光 Micron", ceo: "Sanjay Mehrotra", sector: "memory_hbm", twStocks: ["2408 南亞科", "8299 群聯", "3260 威剛", "3711 日月光投控"], theme: "HBM3E / HBM4 高頻寬記憶體供需與 DRAM/NAND 報價" },
  MRVL: { nameZh: "邁威爾 Marvell", ceo: "Matt Murphy", sector: "cpo_network", twStocks: ["2330 台積電", "2345 智邦", "3163 波若威", "6442 光聖"], theme: "光電互連 DSP、矽光子 CPO 與客製化雲端晶片" },
  VRT:  { nameZh: "維諦 Vertiv", ceo: "Giordano Albertazzi", sector: "ai_server", twStocks: ["3017 奇鋐", "3324 雙鴻", "2308 台達電", "2301 光寶科"], theme: "AI 資料中心液冷散熱、高瓦數電源與機櫃熱管理" },
  SMCI: { nameZh: "美超微 Supermicro", ceo: "梁見後", sector: "ai_server", twStocks: ["2382 廣達", "3231 緯創", "3017 奇鋐", "2324 仁寶"], theme: "AI 液冷整機櫃出貨進度與伺服器毛利率風向" },
};

const SECTORS = [
  {
    id: "ai_compute", name: "AI 算力與先進製程", short: "AI算力",
    us: ["NVDA", "TSM", "AVGO", "AMD", "ASML"],
    tw: [{ sym: "2330.TW", code: "2330", name: "台積電" }, { sym: "3711.TW", code: "3711", name: "日月光投控" }, { sym: "3661.TW", code: "3661", name: "世芯-KY" }, { sym: "3443.TW", code: "3443", name: "創意" }],
  },
  {
    id: "cowos_equip", name: "CoWoS 先進封裝設備", short: "封裝設備",
    us: ["ASML", "AMAT", "LRCX", "KLAC"],
    tw: [{ sym: "3131.TWO", code: "3131", name: "弘塑" }, { sym: "3583.TW", code: "3583", name: "辛耘" }, { sym: "3680.TWO", code: "3680", name: "家登" }, { sym: "6187.TWO", code: "6187", name: "萬潤" }],
  },
  {
    id: "ai_server", name: "AI 伺服器與液冷散熱", short: "AI伺服器",
    us: ["VRT", "SMCI", "DELL"],
    tw: [{ sym: "2382.TW", code: "2382", name: "廣達" }, { sym: "3231.TW", code: "3231", name: "緯創" }, { sym: "6669.TW", code: "6669", name: "緯穎" }, { sym: "2317.TW", code: "2317", name: "鴻海" }, { sym: "3017.TW", code: "3017", name: "奇鋐" }, { sym: "3324.TWO", code: "3324", name: "雙鴻" }],
  },
  {
    id: "ai_power", name: "AI 電力與資料中心能源", short: "AI電力",
    us: ["CEG", "VST", "ETN"],
    tw: [{ sym: "2308.TW", code: "2308", name: "台達電" }, { sym: "1519.TW", code: "1519", name: "華城" }, { sym: "1513.TW", code: "1513", name: "中興電" }, { sym: "1503.TW", code: "1503", name: "士電" }],
  },
  {
    id: "memory_hbm", name: "HBM 與記憶體", short: "記憶體",
    us: ["MU", "WDC"],
    tw: [{ sym: "2408.TW", code: "2408", name: "南亞科" }, { sym: "2344.TW", code: "2344", name: "華邦電" }, { sym: "8299.TWO", code: "8299", name: "群聯" }, { sym: "3260.TWO", code: "3260", name: "威剛" }],
  },
  {
    id: "cpo_network", name: "矽光子 CPO 與高速網通", short: "矽光子CPO",
    us: ["MRVL", "ANET", "COHR"],
    tw: [{ sym: "2345.TW", code: "2345", name: "智邦" }, { sym: "2383.TW", code: "2383", name: "台光電" }, { sym: "3163.TWO", code: "3163", name: "波若威" }, { sym: "6442.TW", code: "6442", name: "光聖" }, { sym: "3363.TWO", code: "3363", name: "上詮" }],
  },
  {
    id: "cloud_capex", name: "四大雲端巨頭 CapEx", short: "雲端巨頭",
    us: ["MSFT", "GOOGL", "AMZN", "META"],
    tw: [{ sym: "2382.TW", code: "2382", name: "廣達" }, { sym: "6669.TW", code: "6669", name: "緯穎" }, { sym: "2345.TW", code: "2345", name: "智邦" }, { sym: "2383.TW", code: "2383", name: "台光電" }],
  },
  {
    id: "edge_ai", name: "消費電子與邊緣 AI", short: "邊緣AI",
    us: ["AAPL", "QCOM"],
    tw: [{ sym: "2454.TW", code: "2454", name: "聯發科" }, { sym: "2317.TW", code: "2317", name: "鴻海" }, { sym: "3008.TW", code: "3008", name: "大立光" }, { sym: "2379.TW", code: "2379", name: "瑞昱" }],
  },
  {
    id: "robotics_ev", name: "機器人與自駕", short: "機器人",
    us: ["TSLA", "ISRG"],
    tw: [{ sym: "2049.TW", code: "2049", name: "上銀" }, { sym: "2359.TW", code: "2359", name: "所羅門" }, { sym: "1590.TW", code: "1590", name: "亞德客-KY" }],
  },
  {
    id: "satellite", name: "低軌衛星與航太", short: "低軌衛星",
    us: ["RKLB", "ASTS"],
    tw: [{ sym: "2313.TW", code: "2313", name: "華通" }, { sym: "3491.TWO", code: "3491", name: "昇達科" }, { sym: "6285.TW", code: "6285", name: "啟碁" }],
  },
];

const TW_REV_TARGETS = new Set([
  "2330", "2317", "2382", "3231", "6669", "3017", "3324", "2308", "2345", "2383",
  "2454", "3711", "3661", "3443", "2408", "2344", "3131", "3583", "3680", "6187",
  "8299", "3260", "3163", "3363", "6442", "3491", "1519", "1513", "2049", "2313",
]);

function round2(n) {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function taipeiNow() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return {
    date: d.toISOString().slice(0, 10),
    time: d.toISOString().slice(11, 16),
    iso: d.toISOString().replace("Z", "+08:00"),
  };
}

async function fetchWithTimeout(url, options = {}, ms = 12000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal, headers: { "User-Agent": UA, ...(options.headers || {}) } });
  } finally {
    clearTimeout(t);
  }
}

async function fetchYahooSeries(symbol) {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=4mo&interval=1d`;
    const r = await fetchWithTimeout(url);
    if (!r.ok) return null;
    const j = await r.json();
    const res = j?.chart?.result?.[0];
    const closes = (res?.indicators?.quote?.[0]?.close || []).filter((x) => typeof x === "number" && x > 0);
    if (closes.length < 6) return null;
    const last = closes[closes.length - 1];
    const pct = (days) => {
      const idx = Math.max(0, closes.length - 1 - days);
      const base = closes[idx];
      return base > 0 ? round2(((last - base) / base) * 100) : null;
    };
    return {
      symbol,
      price: round2(last),
      ret1d: pct(1),
      ret5d: pct(5),
      ret20d: pct(20),
      ret60d: pct(Math.min(60, closes.length - 1)),
    };
  } catch {
    return null;
  }
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}

function avg(arr) {
  const valid = arr.filter((x) => typeof x === "number" && Number.isFinite(x));
  return valid.length ? round2(valid.reduce((a, b) => a + b, 0) / valid.length) : null;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function decodeXml(str) {
  return String(str || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseRssItems(xml, defaultSource = "RSS") {
  const items = [];
  const blocks = String(xml || "").match(/<item\b[\s\S]*?<\/item>/gi) || [];
  for (const b of blocks) {
    const get = (tag) => {
      const m = b.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
      return m ? decodeXml(m[1]) : "";
    };
    const title = get("title");
    const link = get("link");
    const pubDate = get("pubDate");
    const desc = get("description");
    const source = get("source") || defaultSource;
    if (!title || !link) continue;
    const ts = Date.parse(pubDate);
    items.push({
      title,
      link,
      desc: desc.slice(0, 260),
      source,
      pubDate: Number.isFinite(ts) ? new Date(ts).toISOString().slice(0, 10) : "",
      ts: Number.isFinite(ts) ? ts : 0,
    });
  }
  return items;
}

function matchGiants(text) {
  const t = String(text || "");
  const patterns = [
    ["NVDA", /\b(NVDA|Nvidia|Jensen Huang|Blackwell|Rubin)\b|輝達|黃仁勳/i],
    ["TSM",  /\b(TSM|TSMC|Taiwan Semiconductor|CoWoS|C\.?C\.?\s*Wei)\b|台積電|魏哲家/i],
    ["AVGO", /\b(AVGO|Broadcom|Hock Tan)\b|博通/i],
    ["AMD",  /\b(AMD|Lisa Su|MI3[05]0|MI400)\b|超微|蘇姿丰/i],
    ["ASML", /\b(ASML|Christophe Fouquet|High-NA|EUV)\b|艾司摩爾/i],
    ["MSFT", /\b(MSFT|Microsoft|Satya Nadella|Azure)\b|微軟/i],
    ["GOOGL",/\b(GOOGL|GOOG|Alphabet|Google Cloud|Sundar Pichai|TPU)\b|谷歌/i],
    ["AMZN", /\b(AMZN|Amazon|AWS|Andy Jassy|Trainium)\b|亞馬遜/i],
    ["META", /\b(META|Meta Platforms|Zuckerberg|Llama)\b/i],
    ["TSLA", /\b(TSLA|Tesla|Elon Musk|Optimus|Robotaxi|FSD)\b|特斯拉|馬斯克/i],
    ["AAPL", /\b(AAPL|Apple|Tim Cook|iPhone|Apple Intelligence)\b|蘋果/i],
    ["MU",   /\b(MU|Micron|HBM3E|HBM4)\b|美光/i],
    ["MRVL", /\b(MRVL|Marvell|Matt Murphy)\b|邁威爾/i],
    ["VRT",  /\b(VRT|Vertiv|liquid cooling)\b|液冷|散熱/i],
    ["SMCI", /\b(SMCI|Super Micro|Supermicro|Charles Liang)\b|美超微/i],
  ];
  const matched = [];
  for (const [sym, re] of patterns) {
    if (re.test(t)) matched.push(sym);
  }
  return matched;
}

const CLICKBAIT_RE = /\b(3 stocks to buy|2 stocks to buy|billionaire|if you invested \$1,000|better buy|should you buy|looks like a bargain|motley fool|zacks rank|top dividend|wall street analysts think|county resident)\b/i;
const SIGNAL_RE = /\b(CEO|CFO|earnings|guidance|outlook|CapEx|capital expenditure|forecast|revenue|quarter|call|transcript|demand|capacity|CoWoS|HBM|Rubin|Blackwell|ASIC|AI server|liquid cooling|supply chain|foundry|tariff|export|margin|order|backlog|data center|chip|semiconductor|investment|billion)\b/i;

async function fetchGiantNews() {
  const tickerBatches = [
    "NVDA,TSM,AVGO,AMD,ASML",
    "MSFT,GOOGL,AMZN,META,TSLA",
    "AAPL,MU,MRVL,VRT,SMCI",
  ];
  const gnewsQueries = [
    '(Nvidia OR TSMC OR Broadcom OR AMD OR ASML) (CEO OR earnings OR CapEx OR guidance OR CoWoS) when:5d',
    '(Microsoft OR Alphabet OR Amazon OR Meta OR Tesla) (AI CapEx OR earnings OR CEO OR data center) when:5d',
    '(Apple OR Micron OR Marvell OR Vertiv OR Supermicro) (CEO OR earnings OR HBM OR "liquid cooling" OR guidance) when:5d',
  ];

  const twTechQuery = '(台積電 OR 輝達 OR CoWoS OR AI伺服器 OR 矽光子 OR HBM) (法說 OR 資本支出 OR 訂單 OR 產能 OR 營收) when:4d';

  const urls = [
    ...tickerBatches.map((s) => ({ src: "Yahoo Finance", url: `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${s}&region=US&lang=en-US` })),
    ...gnewsQueries.map((q) => ({ src: "Google News", url: `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en` })),
    { src: "台灣科技財經", url: `https://news.google.com/rss/search?q=${encodeURIComponent(twTechQuery)}&hl=zh-TW&gl=TW&ceid=TW:zh-Hant` },
  ];

  const rawLists = await mapLimit(urls, 4, async ({ src, url }) => {
    try {
      const r = await fetchWithTimeout(url, {}, 12000);
      if (!r.ok) return [];
      return parseRssItems(await r.text(), src);
    } catch {
      return [];
    }
  });

  const cutoff = Date.now() - 7 * 24 * 3600 * 1000;
  const seen = new Set();
  const candidates = [];

  for (const item of rawLists.flat()) {
    if (item.ts && item.ts < cutoff) continue;
    if (CLICKBAIT_RE.test(item.title)) continue;
    const norm = item.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 48);
    if (!norm || seen.has(norm)) continue;
    const companies = matchGiants(`${item.title} ${item.desc}`);
    if (!companies.length) continue;
    seen.add(norm);

    let priority = 0;
    if (SIGNAL_RE.test(item.title)) priority += 3;
    if (/\b(CEO|CFO|earnings|guidance|CapEx|outlook|says|warns|raises|cuts|expects)\b/i.test(item.title)) priority += 4;
    if (companies.length >= 2) priority += 1;
    if (item.ts && Date.now() - item.ts < 48 * 3600 * 1000) priority += 2;

    candidates.push({ ...item, companies, primaryCompany: companies[0], priority });
  }

  candidates.sort((a, b) => (b.priority - a.priority) || (b.ts - a.ts));
  // Ensure diversity: max 2 per primary company in top 15
  const picked = [];
  const count = {};
  for (const c of candidates) {
    const k = c.primaryCompany;
    if ((count[k] || 0) >= 2) continue;
    count[k] = (count[k] || 0) + 1;
    picked.push(c);
    if (picked.length >= 15) break;
  }
  return picked;
}

function ruleBasedAnalyze(candidates, sectors, macro) {
  const BULL_RE = /\b(surge|soar|beat|raises|boost|expand|record|strong|boom|rally|upside|acceler|outperform|higher|increase|jump|upgrade|breakthrough|ramp|partnership|invests|billion)\b/i;
  const BEAR_RE = /\b(cut|miss|warn|slow|drop|fall|slump|curb|ban|tariff|delay|shortage|probe|lawsuit|downgrade|weak|plunge|risk|concern|pressure|layoff|headwind)\b/i;

  const insights = candidates.slice(0, 8).map((c) => {
    const g = GIANTS_15[c.primaryCompany] || GIANTS_15.NVDA;
    const txt = `${c.title} ${c.desc}`;
    const bull = BULL_RE.test(txt);
    const bear = BEAR_RE.test(txt);
    let sentiment = "neutral";
    let sentimentLabel = "🟡 中性觀察";
    if (bull && !bear) { sentiment = "bullish"; sentimentLabel = "🔴 明確利多"; }
    else if (bear && !bull) { sentiment = "bearish"; sentimentLabel = "🟢 潛在利空"; }

    const impactVerb = sentiment === "bullish"
      ? `強化${g.theme}需求能見度，直接支撐台股相關供應鏈訂單動能`
      : sentiment === "bearish"
        ? `短線恐壓抑${g.theme}市場情緒，須留意台股連動族群拉回風險`
        : `涉及${g.theme}最新進展，持續觀察對台股供應鏈後續拉貨節奏`;

    return {
      company: c.primaryCompany,
      companyZh: g.nameZh,
      speaker: `${g.ceo}／${c.primaryCompany}`,
      headlineZh: c.title,
      sentiment,
      sentimentLabel,
      twImpact: impactVerb,
      twStocks: g.twStocks.slice(0, 4),
      date: c.pubDate || taipeiNow().date,
      url: c.link,
      source: c.source,
    };
  });

  const topSector = [...sectors].sort((a, b) => b.score - a.score)[0];
  const weakSector = [...sectors].sort((a, b) => a.score - b.score)[0];
  const bullCount = insights.filter((x) => x.sentiment === "bullish").length;
  const bearCount = insights.filter((x) => x.sentiment === "bearish").length;

  const executiveSummary =
    `目前科技資金聚焦「${topSector?.name || "AI 算力"}」（動能 ${topSector?.score ?? "-"} 分），「${weakSector?.name || "弱勢族群"}」相對偏弱（${weakSector?.score ?? "-"} 分）；` +
    `近期 15 家美股科技巨頭焦點呈現 ${bullCount} 利多／${bearCount} 利空，` +
    (macro.tsmAdrPremiumPct !== null ? `台積電 ADR 溢價率 ${macro.tsmAdrPremiumPct >= 0 ? "+" : ""}${macro.tsmAdrPremiumPct}%，` : "") +
    `軟硬體輪動呈現「${macro.hwSwLabel}」。`;

  return { engine: "rule-fallback", executiveSummary, insights };
}

async function geminiAnalyze(candidates, sectors, macro) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !candidates.length) return null;

  const supplyMap = Object.entries(GIANTS_15)
    .map(([k, v]) => `${k}(${v.nameZh}, ${v.ceo}): ${v.twStocks.join("、")}｜${v.theme}`)
    .join("\n");

  const newsBlock = candidates.map((c, idx) =>
    `[${idx + 1}] ${c.primaryCompany} (${c.pubDate}) | ${c.title} | ${c.desc} | SRC:${c.source}`
  ).join("\n");

  const sectorSnap = sectors.map((s) => `${s.name}:分數${s.score}(美20D:${s.usRet20d}%,台20D:${s.twRet20d}%)`).join("；");

  const prompt = `你是專業台美股科技產業分析師。請根據以下「15家美股科技巨頭最新新聞／談話／法說」與「美台供應鏈對照表」，以台灣繁體中文輸出嚴格 JSON：

【美台供應鏈對照表】
${supplyMap}

【今日次產業動能】
${sectorSnap}
台積電 ADR 溢價率：${macro.tsmAdrPremiumPct ?? "N/A"}%，軟硬體輪動：${macro.hwSwLabel}

【待研判最新美股科技消息】
${newsBlock}

請挑出最具實質產業趨勢與台股供應鏈連動意義的 6~8 則（優先挑選執行長談話、法說會財測、CapEx 資本支出、產能瓶頸、新品進度），輸出如下 JSON 格式（不要加 markdown 圍欄）：
{
  "executiveSummary": "2句話白話總結今日美股科技主軸與對台股供應鏈的影響（70~110字，繁體中文）",
  "insights": [
    {
      "idx": 1,
      "company": "NVDA",
      "speaker": "黃仁勳／NVDA 法說（或具體發言主體）",
      "headlineZh": "18~32字精準繁體中文重點標題",
      "sentiment": "bullish 或 neutral 或 bearish（注意反轉語氣：財報優於預期但財測下修屬 bearish）",
      "twImpact": "25~45字白話說明為何影響台股供應鏈與具體環節",
      "twStocks": ["2330 台積電", "2382 廣達", "3017 奇鋐"]
    }
  ]
}`;

  try {
    // 修復模型排序：明確優先選用 gemini-2.5-flash / gemini-2.5-pro / 非 lite 版本（不再因字母序挑中 flash-lite）
    let modelCandidates = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-flash-latest"];
    try {
      const lr = await fetchWithTimeout(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`, {}, 12000);
      if (lr.ok) {
        const lj = await lr.json();
        const avail = (lj.models || [])
          .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
          .map((m) => String(m.name || "").replace(/^models\//, ""))
          .filter((n) => /gemini/i.test(n) && !/embedding|imagen|veo|tts|audio|robotics|computer-use|image|preview-tts/i.test(n));
        const rankModel = (n) => {
          if (n === "gemini-2.5-flash") return 100;
          if (/^gemini-2\.5-flash(?!.*lite)/i.test(n)) return 92;
          if (n === "gemini-2.0-flash") return 88;
          if (n === "gemini-flash-latest") return 84;
          if (n === "gemini-2.5-flash-lite") return 76;
          if (n === "gemini-flash-lite-latest") return 72;
          if (/flash/i.test(n) && !/lite/i.test(n)) return 68;
          if (/flash.*lite/i.test(n)) return 64;
          if (n === "gemini-2.5-pro") return 50;
          if (/pro/i.test(n)) return 40;
          return 10;
        };
        const ranked = [...new Set(avail)].sort((a, b) => (rankModel(b) - rankModel(a)) || b.localeCompare(a));
        const guaranteed = ["gemini-2.5-flash", "gemini-flash-latest", "gemini-2.5-flash-lite", "gemini-flash-lite-latest"];
        const merged = [...new Set([...ranked.slice(0, 6), ...guaranteed.filter((g) => avail.includes(g))])];
        if (merged.length) modelCandidates = merged.slice(0, 8);
      }
    } catch {
      // fall back to static list
    }

    let j = null;
    let usedModel = null;
    for (const model of modelCandidates) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const r = await fetchWithTimeout(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
        }),
      }, 30000);
      if (r.ok) {
        j = await r.json();
        usedModel = model;
        break;
      }
      console.error(`Gemini API (${model}) status:`, r.status);
    }
    if (!j || !usedModel) return null;
    const rawText = j?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) return null;
    const parsed = JSON.parse(rawText);
    if (!Array.isArray(parsed?.insights) || !parsed.insights.length) return null;

    const labelMap = { bullish: "🔴 明確利多", neutral: "🟡 中性觀察", bearish: "🟢 潛在利空" };
    const insights = parsed.insights.slice(0, 8).map((it) => {
      const srcItem = candidates[(Number(it.idx) || 1) - 1] || candidates[0];
      const comp = GIANTS_15[it.company] ? it.company : srcItem.primaryCompany;
      const g = GIANTS_15[comp];
      const sent = ["bullish", "neutral", "bearish"].includes(it.sentiment) ? it.sentiment : "neutral";
      return {
        company: comp,
        companyZh: g.nameZh,
        speaker: it.speaker || `${g.ceo}／${comp}`,
        headlineZh: it.headlineZh || srcItem.title,
        sentiment: sent,
        sentimentLabel: labelMap[sent],
        twImpact: it.twImpact || "",
        twStocks: Array.isArray(it.twStocks) && it.twStocks.length ? it.twStocks.slice(0, 4) : g.twStocks.slice(0, 4),
        date: srcItem.pubDate || taipeiNow().date,
        url: srcItem.link,
        source: srcItem.source,
      };
    });

    return {
      engine: usedModel,
      executiveSummary: String(parsed.executiveSummary || "").trim(),
      insights,
    };
  } catch (e) {
    console.error("Gemini analyze failed, using rule fallback:", e.message);
    return null;
  }
}

async function fetchTwMonthlyRevenue() {
  const urls = [
    { market: "上市", url: "https://openapi.twse.com.tw/v1/opendata/t187ap05_L" },
    { market: "上櫃", url: "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap05_O" },
  ];
  const rows = [];
  for (const { market, url } of urls) {
    try {
      const r = await fetchWithTimeout(url, {}, 15000);
      if (!r.ok) continue;
      const arr = await r.json();
      if (!Array.isArray(arr)) continue;
      for (const x of arr) {
        const code = String(x["公司代號"] || "").trim();
        if (!TW_REV_TARGETS.has(code)) continue;
        const ymRaw = String(x["資料年月"] || "").trim();
        const ym = ymRaw.length >= 5
          ? `${Number(ymRaw.slice(0, ymRaw.length - 2)) + 1911}-${ymRaw.slice(-2)}`
          : ymRaw;
        const revK = Number(x["營業收入-當月營收"]);
        const mom = round2(Number(x["營業收入-上月比較增減(%)"]));
        const yoy = round2(Number(x["營業收入-去年同月增減(%)"]));
        const cumYoy = round2(Number(x["累計營業收入-前期比較增減(%)"]));
        rows.push({
          code,
          name: String(x["公司名稱"] || code).trim(),
          market,
          industry: String(x["產業別"] || "").trim(),
          ym,
          revBillion: Number.isFinite(revK) ? round2(revK / 100000) : null, // 億元
          momPct: mom,
          yoyPct: yoy,
          cumYoyPct: cumYoy,
          tag: (yoy !== null && yoy >= 25) ? "🔥 高成長" : (yoy > 0 && mom > 0 ? "📈 雙成長" : ""),
        });
      }
    } catch {
      // ignore individual endpoint error
    }
  }
  rows.sort((a, b) => (b.yoyPct ?? -999) - (a.yoyPct ?? -999));
  return rows;
}

async function fetchUpcomingEarnings(todayStr) {
  const targetSet = new Set(Object.keys(GIANTS_15));
  const dates = [];
  const start = new Date(`${todayStr}T00:00:00Z`);
  for (let d = 0; d <= 38; d++) {
    const dt = new Date(start.getTime() + d * 86400 * 1000);
    const dow = dt.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    dates.push({ date: dt.toISOString().slice(0, 10), daysLeft: d });
  }

  const found = new Map();
  await mapLimit(dates, 5, async ({ date, daysLeft }) => {
    try {
      const url = `https://api.nasdaq.com/api/calendar/earnings?date=${date}`;
      const r = await fetchWithTimeout(url, { headers: { Accept: "application/json" } }, 8000);
      if (!r.ok) return;
      const j = await r.json();
      const rows = j?.data?.rows || [];
      for (const row of rows) {
        const sym = String(row.symbol || "").trim().toUpperCase();
        if (!targetSet.has(sym) || found.has(sym)) continue;
        const g = GIANTS_15[sym];
        const rawTime = String(row.time || "");
        const session = rawTime.includes("pre") ? "盤前" : rawTime.includes("after") ? "盤後" : "待公布";
        found.set(sym, {
          sym,
          nameZh: g.nameZh,
          date,
          daysLeft,
          session,
          epsForecast: row.epsForecast || "-",
          twStocks: g.twStocks.slice(0, 3),
        });
      }
    } catch {
      // ignore
    }
  });

  const list = [...found.values()].sort((a, b) => a.daysLeft - b.daysLeft);
  if (list.length) return list;
  // Fallback: preserve still-upcoming earnings from previous JSON if runner IP is rate-limited
  try {
    if (fs.existsSync(OUT_FULL)) {
      const prev = JSON.parse(fs.readFileSync(OUT_FULL, "utf8"));
      const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
      return (prev.upcomingEarnings || [])
        .map((e) => ({ ...e, daysLeft: Math.round((Date.parse(`${e.date}T00:00:00Z`) - todayMs) / 86400000) }))
        .filter((e) => Number.isFinite(e.daysLeft) && e.daysLeft >= 0)
        .sort((a, b) => a.daysLeft - b.daysLeft);
    }
  } catch {}
  return [];
}


async function fetchTwseMarketValuation() {
  try {
    const [r1, r2, r3] = await Promise.all([
      fetchWithTimeout("https://www.twse.com.tw/rwd/zh/afterTrading/BWIBBU_d?response=json&selectType=ALL", {}, 15000),
      fetchWithTimeout("https://openapi.twse.com.tw/v1/opendata/t187ap03_L", {}, 15000),
      fetchWithTimeout("https://openapi.twse.com.tw/v1/opendata/t187ap05_L", {}, 15000),
    ]);
    if (!r1.ok || !r2.ok) return null;
    const bw = await r1.json();
    const comp = await r2.json();
    const revArr = r3.ok ? await r3.json() : [];
    const sharesMap = {};
    for (const c of Array.isArray(comp) ? comp : []) {
      const code = String(c["公司代號"] || "").trim();
      const sh = Number(c["已發行普通股數或TDR原股發行股數"]);
      if (code && sh > 0) sharesMap[code] = sh;
    }
    const revYoyMap = {};
    for (const r of Array.isArray(revArr) ? revArr : []) {
      const code = String(r["公司代號"] || "").trim();
      const yoy = Number(String(r["營業收入-去年同月增減(%)"] || "").replace(/,/g, ""));
      if (code && Number.isFinite(yoy) && yoy > -80 && yoy < 300) revYoyMap[code] = yoy;
    }
    let capPe = 0, earnSum = 0, capPb = 0, bookSum = 0, capDy = 0, divSum = 0, capRev = 0, revWeighted = 0;
    let matched = 0, profitableStocks = 0, lossStocks = 0;
    for (const row of bw.data || []) {
      const code = String(row[0] || "").trim();
      const price = Number(String(row[2] || "").replace(/,/g, ""));
      const dy = Number(String(row[3] || "").replace(/,/g, ""));
      const pe = Number(String(row[5] || "").replace(/,/g, ""));
      const pb = Number(String(row[6] || "").replace(/,/g, ""));
      const sh = sharesMap[code];
      if (!sh || !(price > 0)) continue;
      const mcap = price * sh;
      matched++;
      if (pe > 0 && pe < 500) {
        capPe += mcap;
        earnSum += mcap / pe;
        profitableStocks++;
      } else {
        lossStocks++;
      }
      if (pb > 0 && pb < 100) { capPb += mcap; bookSum += mcap / pb; }
      if (dy >= 0 && dy < 50) { capDy += mcap; divSum += mcap * (dy / 100); }
      if (revYoyMap[code] !== undefined) {
        capRev += mcap;
        revWeighted += mcap * revYoyMap[code];
      }
    }
    if (!earnSum || !bookSum) return null;
    const dateRaw = String(bw.date || "");
    const dateFmt = dateRaw.length === 8 ? `${dateRaw.slice(0, 4)}-${dateRaw.slice(4, 6)}-${dateRaw.slice(6, 8)}` : dateRaw;
    const mktRevYoyPct = capRev > 0 ? round2(revWeighted / capRev) : null;
    return {
      date: dateFmt,
      matchedStocks: matched,
      profitableStocks,
      lossStocks,
      pe: round2(capPe / earnSum),
      pb: round2(capPb / bookSum),
      divYieldPct: capDy > 0 ? round2((divSum / capDy) * 100) : null,
      mktRevYoyPct,
    };
  } catch {
    return null;
  }
}

function fitLogRegChannel(closes, horizonDays) {
  const n = closes.length;
  if (n < 30) return null;
  let sumX = 0, sumY = 0, sumXX = 0, sumXY = 0;
  for (let i = 0; i < n; i++) {
    const y = Math.log(closes[i]);
    sumX += i;
    sumY += y;
    sumXX += i * i;
    sumXY += i * y;
  }
  const denom = n * sumXX - sumX * sumX;
  const rawB = denom > 0 ? (n * sumXY - sumX * sumY) / denom : 0;
  const a = (sumY - rawB * sumX) / n;
  let resSq = 0;
  for (let i = 0; i < n; i++) {
    const err = Math.log(closes[i]) - (a + rawB * i);
    resSq += err * err;
  }
  const sigma = Math.sqrt(resSq / n);
  // Clamp annualized log slope to [-18%, +26%] to prevent runaway extrapolation
  const clampedB = Math.max(-0.18 / 240, Math.min(0.24 / 240, rawB));
  const yNowFit = a + rawB * (n - 1);
  const yNowActual = Math.log(closes[n - 1]);
  const yBase = yNowFit * 0.5 + yNowActual * 0.5;
  const effSigma = Math.max(0.06, Math.min(0.30, sigma));
  // Bear: no bullish drift, mean-revert to lower channel (-1.5σ); Mid: damped drift; Bull: full upper channel
  return {
    annualSlopePct: round2(clampedB * 240 * 100),
    sigmaPct: round2(effSigma * 100),
    bear: Math.min(closes[n - 1] * 0.90, Math.exp(yBase - 1.5 * effSigma)),
    mid: Math.exp(yBase + clampedB * (horizonDays * 0.6)),
    bull: Math.exp(yBase + clampedB * horizonDays + 1.25 * effSigma),
  };
}

function ensureMonotonic(bear, mid, bull, minGapPct = 0.02, maxBear = null) {
  const m = Math.max(1, mid);
  let b = Math.min(bear, m * (1 - minGapPct));
  if (maxBear != null && Number.isFinite(maxBear)) b = Math.min(b, maxBear);
  const u = Math.max(bull, m * (1 + minGapPct));
  return { bear: Math.round(b), mid: Math.round(m), bull: Math.round(u) };
}

async function computeIndexValuation() {
  try {
    const [rChart, rTnx, mktVal] = await Promise.all([
      fetchWithTimeout("https://query1.finance.yahoo.com/v8/finance/chart/%5ETWII?range=2y&interval=1d", {}, 15000),
      fetchWithTimeout("https://query1.finance.yahoo.com/v8/finance/chart/%5ETNX?range=5d&interval=1d", {}, 10000),
      fetchTwseMarketValuation(),
    ]);
    if (!rChart.ok) return null;
    const j = await rChart.json();
    const res = j?.chart?.result?.[0];
    const q = res?.indicators?.quote?.[0];
    const ts = res?.timestamp || [];
    const fmtTwDate = (sec) => {
      const p = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit",
      }).formatToParts(new Date(sec * 1000));
      return `${p.find((x) => x.type === "year").value}-${p.find((x) => x.type === "month").value}-${p.find((x) => x.type === "day").value}`;
    };
    const rows = [];
    for (let i = 0; i < ts.length; i++) {
      if (q?.close?.[i] != null && q?.high?.[i] != null && q?.low?.[i] != null && q?.open?.[i] != null) {
        rows.push({
          d: fmtTwDate(ts[i]),
          o: Math.round(q.open[i]),
          h: Math.round(q.high[i]),
          l: Math.round(q.low[i]),
          c: Math.round(q.close[i]),
        });
      }
    }
    if (rows.length < 60) return null;

    let us10yYieldPct = null;
    try {
      if (rTnx && rTnx.ok) {
        const tj = await rTnx.json();
        const tp = Number(tj?.chart?.result?.[0]?.meta?.regularMarketPrice);
        if (tp > 0 && tp < 20) us10yYieldPct = round2(tp);
      }
    } catch {}

    const n = rows.length;
    const last = rows[n - 1];
    const closes = rows.map((r) => r.c);

    const smaAt = (idx, k) => {
      const start = Math.max(0, idx - k + 1);
      let s = 0;
      for (let i = start; i <= idx; i++) s += rows[i].c;
      return s / (idx - start + 1);
    };
    const stdAt = (idx, k) => {
      const m = smaAt(idx, k);
      const start = Math.max(0, idx - k + 1);
      let s = 0;
      for (let i = start; i <= idx; i++) s += (rows[i].c - m) ** 2;
      return Math.sqrt(s / (idx - start + 1));
    };

    const ma5 = Math.round(smaAt(n - 1, 5));
    const ma20 = Math.round(smaAt(n - 1, 20));
    const ma60 = Math.round(smaAt(n - 1, 60));
    const ma120 = Math.round(smaAt(n - 1, 120));
    const ma240 = Math.round(smaAt(n - 1, Math.min(240, n)));
    const sd20 = stdAt(n - 1, 20);
    const bbUpper = Math.round(ma20 + 2 * sd20);
    const bbLower = Math.round(ma20 - 2 * sd20);

    // ATR 14 + 60-day daily log-return volatility cone
    let atrSum = 0;
    const atrLen = Math.min(14, n - 1);
    for (let i = n - atrLen; i < n; i++) {
      const pc = rows[i - 1].c;
      atrSum += Math.max(rows[i].h - rows[i].l, Math.abs(rows[i].h - pc), Math.abs(rows[i].l - pc));
    }
    const atr14 = Math.round(atrSum / atrLen);

    const retWin = Math.min(60, n - 1);
    const logRets = [];
    for (let i = n - retWin; i < n; i++) {
      if (rows[i - 1].c > 0 && rows[i].c > 0) logRets.push(Math.log(rows[i].c / rows[i - 1].c));
    }
    const retMean = logRets.length ? logRets.reduce((a, b) => a + b, 0) / logRets.length : 0;
    const sigmaD = logRets.length > 5
      ? Math.sqrt(logRets.reduce((a, r) => a + (r - retMean) ** 2, 0) / logRets.length)
      : (atr14 / Math.max(1, last.c)) * 0.7;

    const s60 = rows.slice(-60);
    const hi60 = Math.max(...s60.map((x) => x.h));
    const lo60 = Math.min(...s60.map((x) => x.l));
    const span60 = Math.max(1, hi60 - lo60);
    const s250 = rows.slice(-Math.min(250, n));
    const hi250 = Math.max(...s250.map((x) => x.h));
    const lo250 = Math.min(...s250.map((x) => x.l));
    const dd52wPct = hi250 > 0 ? round2(Math.max(0, ((hi250 - last.c) / hi250) * 100)) : 0;

    // 1. Short-term (1-2 weeks, T=10): Dynamic mean-reversion center + Volatility Cone & Bollinger/ATR
    const cone10 = last.c * sigmaD * Math.sqrt(10);
    const shortMidRaw = last.c * 0.65 + ma20 * 0.35;
    const shortBearRaw = Math.min(bbLower, shortMidRaw - Math.max(1.15 * cone10, 1.8 * atr14));
    const shortBullRaw = Math.max(bbUpper, shortMidRaw + Math.max(1.15 * cone10, 2.0 * atr14));
    const shortH = ensureMonotonic(shortBearRaw, shortMidRaw, shortBullRaw, 0.015);

    // 2. Official TWSE PE / PB Fundamental Track + Dynamic EPS Growth + ERP
    const pe = mktVal?.pe ?? null;
    const pb = mktVal?.pb ?? null;
    const impliedEps = pe ? last.c / pe : null;
    const impliedBvps = pb ? last.c / pb : null;
    const impliedRoePct = (pe && pb) ? round2((pb / pe) * 100) : null;
    const earningsYieldPct = pe ? round2(100 / pe) : null;
    const erpPct = (earningsYieldPct !== null && us10yYieldPct !== null)
      ? round2(earningsYieldPct - us10yYieldPct)
      : null;
    // Dynamic Forward 12m EPS growth derived from market-cap-weighted TWSE YoY revenue (damped 0.6x, clamped [-5%, +18%])
    const fwdEpsGrowthPct = mktVal?.mktRevYoyPct != null
      ? round2(Math.max(-5, Math.min(18, mktVal.mktRevYoyPct * 0.6)))
      : 8.0;
    const fwdMult = 1 + fwdEpsGrowthPct / 100;

    const peBands = impliedEps ? {
      pe15: Math.round(impliedEps * 15),
      pe18: Math.round(impliedEps * 18),
      pe20: Math.round(impliedEps * 20),
      pe22: Math.round(impliedEps * 22),
      fwd12mBear: Math.round(impliedEps * Math.min(1, fwdMult) * 15),
      fwd12mMid: Math.round(impliedEps * fwdMult * 18.5),
      fwd12mBull: Math.round(impliedEps * fwdMult * 22),
    } : null;

    const pbBands = impliedBvps ? {
      pb20: Math.round(impliedBvps * 2.0),
      pb25: Math.round(impliedBvps * 2.5),
      pb30: Math.round(impliedBvps * 3.0),
      pb35: Math.round(impliedBvps * 3.5),
      // ROE-calibrated PB track so PB actively anchors long-term valuation without penalizing high-ROE AI cycle
      fwd12mBear: Math.round(impliedBvps * Math.max(2.0, (impliedRoePct ? (impliedRoePct / 100) * 14.5 : 2.3))),
      fwd12mMid: Math.round(impliedBvps * (1 + Math.max(0, fwdEpsGrowthPct) / 200) * Math.max(2.5, (impliedRoePct ? (impliedRoePct / 100) * 18.0 : 2.9))),
      fwd12mBull: Math.round(impliedBvps * (1 + Math.max(0, fwdEpsGrowthPct) / 200) * Math.max(3.0, (impliedRoePct ? (impliedRoePct / 100) * 21.5 : 3.5))),
    } : null;

    // 3. Medium-term (1-3 months, T=45): Smooth MA60 momentum blend (no cliff jump) + Fib + Vol Cone + PE anchor
    const fib382 = lo60 + span60 * 0.382;
    const fib500 = lo60 + span60 * 0.5;
    const fib618 = lo60 + span60 * 0.618;
    const alpha60 = Math.max(0, Math.min(1, ((last.c - ma60) / (ma60 * 0.12)) * 0.5 + 0.5));
    const techMedMid = (1 - alpha60) * fib382 + alpha60 * Math.max(ma60, last.c * 1.04);
    const techMedBull = (1 - alpha60) * ((fib500 + fib618) / 2) + alpha60 * (hi60 + span60 * 0.25);
    const cone45 = last.c * sigmaD * Math.sqrt(45);
    const techMedBear = Math.min(lo60, last.c - 1.1 * cone45);

    const medMidRaw = peBands ? (techMedMid * 0.7 + peBands.pe18 * 0.3) : techMedMid;
    const medBullRaw = peBands ? (techMedBull * 0.7 + peBands.pe20 * 0.3) : techMedBull;
    const medBearRaw = peBands ? (techMedBear * 0.75 + peBands.pe15 * 0.25) : techMedBear;
    const medH = ensureMonotonic(medBearRaw, medMidRaw, medBullRaw, 0.03);

    // 4. Long-term (6-12 months): 2Y Log-Linear Regression Channel (40%) + Forward PE (40%) + ROE-PB (20%)
    const regLong = fitLogRegChannel(closes, 180);
    const techLongBear = regLong ? regLong.bear : ma240 * 0.85;
    const techLongMid = regLong ? regLong.mid : ma240 * 1.09;
    const techLongBull = regLong ? regLong.bull : ma240 * 1.26;

    let longBearRaw = techLongBear, longMidRaw = techLongMid, longBullRaw = techLongBull;
    if (peBands && pbBands) {
      longBearRaw = techLongBear * 0.40 + peBands.fwd12mBear * 0.40 + pbBands.fwd12mBear * 0.20;
      longMidRaw  = techLongMid  * 0.40 + peBands.fwd12mMid  * 0.40 + pbBands.fwd12mMid  * 0.20;
      longBullRaw = techLongBull * 0.40 + peBands.fwd12mBull * 0.40 + pbBands.fwd12mBull * 0.20;
    } else if (peBands) {
      longBearRaw = techLongBear * 0.50 + peBands.fwd12mBear * 0.50;
      longMidRaw  = techLongMid  * 0.50 + peBands.fwd12mMid  * 0.50;
      longBullRaw = techLongBull * 0.50 + peBands.fwd12mBull * 0.50;
    }
    const longH = ensureMonotonic(longBearRaw, longMidRaw, longBullRaw, 0.05, last.c * 0.94);

    const ma240BiasPct = round2(((last.c - ma240) / ma240) * 100);
    let stance = "⚖️ 合理區間整理";
    if (last.c > ma20 && last.c > ma60 && (pe === null || pe <= 21)) stance = "🔥 多頭共振順風";
    else if (last.c > ma20 && pe !== null && pe > 22) stance = "⚠️ 多頭但估值偏高";
    else if (last.c < ma240 && (pe === null || pe <= 18.5)) stance = "💎 跌破年線・價值打底區";
    else if (last.c < ma20 && last.c < ma60) stance = "🛡️ 空方修正・防守觀察";

    // Last 90 trading days for SVG Technical K-Line + MA + Bollinger chart
    const startIdx = Math.max(0, n - 90);
    const chartSeries = [];
    for (let i = startIdx; i < n; i++) {
      const m20 = Math.round(smaAt(i, 20));
      const sd = stdAt(i, 20);
      chartSeries.push({
        d: rows[i].d,
        o: rows[i].o,
        h: rows[i].h,
        l: rows[i].l,
        c: rows[i].c,
        ma20: m20,
        ma60: Math.round(smaAt(i, 60)),
        ma240: Math.round(smaAt(i, Math.min(240, i + 1))),
        bbU: Math.round(m20 + 2 * sd),
        bbL: Math.round(m20 - 2 * sd),
      });
    }

    return {
      date: last.d,
      close: last.c,
      stance,
      technicals: {
        ma5, ma20, ma60, ma120, ma240, ma240BiasPct, atr14, bbUpper, bbLower, hi60, lo60,
        hi250, lo250, dd52wPct,
        logRegSlopePct: regLong ? regLong.annualSlopePct : null,
      },
      fundamental: mktVal ? {
        ...mktVal,
        impliedEps: round2(impliedEps),
        impliedBvps: round2(impliedBvps),
        impliedRoePct,
        earningsYieldPct,
        us10yYieldPct,
        erpPct,
        fwdEpsGrowthPct,
        peBands,
        pbBands,
      } : null,
      horizons: {
        short:  { label: "短線 (1～2 週)", bear: shortH.bear, mid: shortH.mid, bull: shortH.bull, method: "均值回歸 × 波動率錐 × 布林/ATR" },
        medium: { label: "中線 (1～3 月)", bear: medH.bear,   mid: medH.mid,   bull: medH.bull,   method: "平滑季線動能 × 費波那契 × PE 錨" },
        long:   { label: "長線 (6～12 月)", bear: longH.bear,  mid: longH.mid,  bull: longH.bull,  method: `2年對數回歸 × 動態 PE/PB 真雙軌 (+${fwdEpsGrowthPct}%)` },
      },
      brokerConsensus: {
        year: 2027,
        asOf: "2026-12-27",
        count: 8,
        highMedian: 54500,
        highMin: 52000,
        highMax: 60000,
        lowMedian: 37000,
        lowMin: 32000,
        lowMax: 48000,
        midPoint: 45750,
        upsidePct: round2(((54500 - last.c) / last.c) * 100),
        source: "國內八大投顧 2027 台股展望統計",
        firms: [
          { name: "國泰證期", low: null, high: 60000 },
          { name: "中信投顧", low: 48000, high: 57000 },
          { name: "凱基投顧", low: null, high: 55000 },
          { name: "富邦投顧", low: 35000, high: 55000 },
          { name: "統一投顧", low: 37000, high: 54000 },
          { name: "永豐投顧", low: 37000, high: 53000 },
          { name: "群益投顧", low: 32000, high: 53000 },
          { name: "玉山投顧", low: null, high: 52000 },
        ],
      },
      chartSeries,
    };
  } catch (e) {
    console.error("computeIndexValuation error:", e.message);
    return null;
  }
}

async function main() {
  const now = taipeiNow();
  console.log(`[tech-trends] Start run at ${now.iso}`);

  // 1. Fetch all US + TW + 15 Giants + benchmark symbols + TW monthly revenues in parallel
  const symSet = new Set(["^GSPC", "^SOX", "SOXX", "IGV", "^TWII", "TWD=X", "TSM", "2330.TW", ...Object.keys(GIANTS_15)]);
  for (const s of SECTORS) {
    s.us.forEach((x) => symSet.add(x));
    s.tw.forEach((x) => symSet.add(x.sym));
  }
  const symList = [...symSet];
  const [seriesArr, candidates, twRevenues, upcomingEarnings, indexValuation] = await Promise.all([
    mapLimit(symList, 8, fetchYahooSeries),
    fetchGiantNews(),
    fetchTwMonthlyRevenue(),
    fetchUpcomingEarnings(now.date),
    computeIndexValuation(),
  ]);
  const priceMap = Object.fromEntries(symList.map((sym, i) => [sym, seriesArr[i]]));
  const revByCode = Object.fromEntries((twRevenues || []).map((r) => [r.code, r]));

  const gspc = priceMap["^GSPC"];
  const sox = priceMap["^SOX"];
  const soxx = priceMap["SOXX"];
  const igv = priceMap["IGV"];
  const twii = priceMap["^TWII"];
  const fx = priceMap["TWD=X"];
  const tsmAdr = priceMap["TSM"];
  const tw2330 = priceMap["2330.TW"];

  let tsmAdrPremiumPct = null;
  if (tsmAdr?.price && fx?.price && tw2330?.price) {
    const implied2330 = (tsmAdr.price / 5) * fx.price;
    tsmAdrPremiumPct = round2(((implied2330 - tw2330.price) / tw2330.price) * 100);
  }

  const hwSwSpread20d = (soxx?.ret20d !== null && soxx?.ret20d !== undefined && igv?.ret20d !== null && igv?.ret20d !== undefined)
    ? round2(soxx.ret20d - igv.ret20d)
    : null;
  const hwSwLabel = hwSwSpread20d === null
    ? "資料待更新"
    : hwSwSpread20d >= 3
      ? `硬體領漲 (+${hwSwSpread20d}%)`
      : hwSwSpread20d <= -3
        ? `軟體補漲 (${hwSwSpread20d}%)`
        : `軟硬均衡 (${hwSwSpread20d >= 0 ? "+" : ""}${hwSwSpread20d}%)`;

  const soxSpSpread20d = (sox?.ret20d !== null && sox?.ret20d !== undefined && gspc?.ret20d !== null && gspc?.ret20d !== undefined)
    ? round2(sox.ret20d - gspc.ret20d)
    : null;

  // 2. Score 10 tech sectors with US-TW spread, linkage signal & official TW monthly revenue YoY
  const sectors = SECTORS.map((s) => {
    const usItems = s.us.map((sym) => ({ sym, ...priceMap[sym] })).filter((x) => x.price);
    const twItems = s.tw.map((t) => ({ ...t, ...priceMap[t.sym], revYoy: revByCode[t.code]?.yoyPct ?? null })).filter((x) => x.price);

    const usRet5d = avg(usItems.map((x) => x.ret5d));
    const usRet20d = avg(usItems.map((x) => x.ret20d));
    const usRet60d = avg(usItems.map((x) => x.ret60d));
    const twRet5d = avg(twItems.map((x) => x.ret5d));
    const twRet20d = avg(twItems.map((x) => x.ret20d));
    const twRet60d = avg(twItems.map((x) => x.ret60d));
    const sectorRevYoy = avg(twItems.map((x) => x.revYoy).filter((v) => v !== null && v > -80 && v < 400));

    const rs20d = (usRet20d !== null && gspc?.ret20d !== null && gspc?.ret20d !== undefined)
      ? round2(usRet20d - gspc.ret20d)
      : 0;
    const twRs20d = (twRet20d !== null && twii?.ret20d !== null && twii?.ret20d !== undefined)
      ? round2(twRet20d - twii.ret20d)
      : 0;
    const usTwSpread20d = (usRet20d !== null && twRet20d !== null) ? round2(usRet20d - twRet20d) : null;

    // 修正重複計權並融合台股基本面月營收動能
    const revBonus = sectorRevYoy !== null ? clamp(sectorRevYoy * 0.12, -6, 10) : 0;
    const rawScore = 50
      + (usRet20d ?? 0) * 1.05
      + (usRet5d ?? 0) * 0.85
      + (twRet20d ?? 0) * 0.85
      + (twRet5d ?? 0) * 0.55
      + (rs20d ?? 0) * 0.55
      + (twRs20d ?? 0) * 0.40
      + ((usRet60d ?? 0) * 0.20)
      + revBonus;
    const score = Math.round(clamp(rawScore, 5, 99));

    const status = score >= 70 ? "🔥 主升強勢"
      : score >= 55 ? "🌱 剛轉強"
      : score >= 40 ? "⚖️ 整理觀望"
      : "❄️ 資金流出";

    let linkageSignal = "⚖️ 區間分化";
    let linkageTone = "neutral";
    if ((usRet20d ?? -99) >= 3 && (twRet20d ?? -99) >= 3) {
      linkageSignal = "⚡ 美台共振主升";
      linkageTone = "bull";
    } else if (usTwSpread20d !== null && usTwSpread20d >= 6 && (usRet20d ?? -99) >= -1) {
      linkageSignal = "🚀 美強台補漲潛力";
      linkageTone = "catchup";
    } else if (usTwSpread20d !== null && usTwSpread20d <= -10 && (usRet20d ?? 99) < 2) {
      linkageSignal = "⚠️ 台超漲留意拉回";
      linkageTone = "overheat";
    } else if ((usRet20d ?? 99) <= -3 && (twRet20d ?? 99) <= -3) {
      linkageSignal = "❄️ 美台同步轉弱";
      linkageTone = "bear";
    }

    const topUs = [...usItems].sort((a, b) => (b.ret20d ?? -999) - (a.ret20d ?? -999))[0];
    const topTw = [...twItems].sort((a, b) => (b.ret20d ?? -999) - (a.ret20d ?? -999))[0];

    return {
      id: s.id,
      name: s.name,
      short: s.short,
      score,
      status,
      linkageSignal,
      linkageTone,
      usRet5d, usRet20d, usRet60d,
      twRet5d, twRet20d, twRet60d,
      rs20d,
      twRs20d,
      usTwSpread20d,
      sectorRevYoy,
      topUs: topUs ? { sym: topUs.sym, ret20d: topUs.ret20d } : null,
      topTw: topTw ? { code: topTw.code, name: topTw.name, ret20d: topTw.ret20d } : null,
      usDetail: usItems.map((x) => ({ sym: x.sym, price: x.price, ret5d: x.ret5d, ret20d: x.ret20d })),
      twDetail: twItems.map((x) => ({ code: x.code, name: x.name, price: x.price, ret5d: x.ret5d, ret20d: x.ret20d, revYoy: x.revYoy })),
      twCodes: s.tw.map((x) => x.code),
    };
  }).sort((a, b) => b.score - a.score);

  const aiCycleScore = sectors.length ? Math.round(sectors.reduce((acc, s) => acc + s.score, 0) / sectors.length) : 50;
  const aiCycleLabel = aiCycleScore >= 68 ? "景氣擴張・強勢多頭"
    : aiCycleScore >= 54 ? "溫和偏多・輪動向上"
    : aiCycleScore >= 42 ? "高檔分化・選股重於指數"
    : "修正整理・保守防守";

  const macro = {
    soxPrice: sox?.price ?? null,
    soxRet5d: sox?.ret5d ?? null,
    soxRet20d: sox?.ret20d ?? null,
    gspcRet20d: gspc?.ret20d ?? null,
    soxSpSpread20d,
    twiiRet20d: twii?.ret20d ?? null,
    usdTwd: fx?.price ?? null,
    tsmAdrPrice: tsmAdr?.price ?? null,
    tw2330Price: tw2330?.price ?? null,
    tsmAdrPremiumPct,
    soxxRet20d: soxx?.ret20d ?? null,
    igvRet20d: igv?.ret20d ?? null,
    hwSwSpread20d,
    hwSwLabel,
    aiCycleScore,
    aiCycleLabel,
  };

  // 15 大美股巨頭即時漲跌矩陣（0 額外請求）
  const giantsBoard = Object.entries(GIANTS_15).map(([sym, g]) => {
    const p = priceMap[sym] || {};
    return {
      sym,
      nameZh: g.nameZh,
      ceo: g.ceo,
      sector: g.sector,
      price: p.price ?? null,
      ret1d: p.ret1d ?? null,
      ret5d: p.ret5d ?? null,
      ret20d: p.ret20d ?? null,
      twStocks: g.twStocks.slice(0, 4),
    };
  }).sort((a, b) => (b.ret20d ?? -999) - (a.ret20d ?? -999));

  // 3. Hybrid AI (Gemini 2.5 Flash) or Rule-Based supply-chain linkage analysis
  const aiRes = await geminiAnalyze(candidates, sectors, macro);
  const analysis = aiRes || ruleBasedAnalyze(candidates, sectors, macro);

  // 4. Build Taiwan stock cross-reference map for Breakout Radar badges!
  const twStockSignals = {};
  for (const sec of sectors) {
    for (const code of sec.twCodes) {
      if (!twStockSignals[code] || sec.score > twStockSignals[code].sectorScore) {
        twStockSignals[code] = {
          sectorName: sec.short,
          sectorStatus: sec.status,
          sectorScore: sec.score,
          linkageSignal: sec.linkageSignal,
          catalyst: null,
        };
      }
    }
  }
  for (const ins of analysis.insights) {
    for (const label of ins.twStocks || []) {
      const m = String(label).match(/^(\d{4})/);
      if (!m) continue;
      const code = m[1];
      if (!twStockSignals[code]) {
        twStockSignals[code] = { sectorName: ins.company, sectorStatus: ins.sentimentLabel, sectorScore: 60, catalyst: null };
      }
      if (!twStockSignals[code].catalyst) {
        twStockSignals[code].catalyst = `${ins.company} ${ins.sentiment === "bullish" ? "利多" : ins.sentiment === "bearish" ? "利空" : "關注"}`;
        twStockSignals[code].sentiment = ins.sentiment;
      }
    }
  }

  const fullPayload = {
    ok: true,
    version: "tech-trends-v2.0",
    updatedDate: now.date,
    updatedTime: now.time,
    updated: now.iso,
    engine: analysis.engine,
    trackedGiantsCount: Object.keys(GIANTS_15).length,
    executiveSummary: analysis.executiveSummary,
    macro,
    giantsBoard,
    sectors,
    insights: analysis.insights,
    twRevenues,
    upcomingEarnings,
    twStockSignals,
    indexValuation,
  };

  // Compact HA payload (< 14 KB guaranteed for HA 16 KB recorder attribute limit)
  const topLeader = sectors[0];
  const nextEarn = upcomingEarnings[0];
  const haPayload = {
    status: topLeader ? `${topLeader.short}領漲(${topLeader.score})` : "監控中",
    updated: `${now.date} ${now.time}`,
    engine: analysis.engine,
    ai_cycle: `${aiCycleScore}分(${aiCycleLabel})`,
    summary: analysis.executiveSummary.slice(0, 160),
    tsm_adr_premium: tsmAdrPremiumPct,
    hw_sw: hwSwLabel,
    sox_20d: macro.soxRet20d,
    next_earnings: nextEarn ? `${nextEarn.sym} ${nextEarn.date} (${nextEarn.daysLeft}天)` : "未來35日無",
    sectors: sectors.slice(0, 10).map((s) => ({
      name: s.short,
      score: s.score,
      status: s.status,
      link: s.linkageSignal,
      us20d: s.usRet20d,
      tw20d: s.twRet20d,
      top_tw: s.topTw ? `${s.topTw.code}${s.topTw.name}` : "-",
    })),
    insights: analysis.insights.slice(0, 5).map((x) => ({
      co: x.company,
      tag: x.sentimentLabel,
      title: x.headlineZh.slice(0, 65),
      impact: x.twImpact.slice(0, 70),
      tw: (x.twStocks || []).slice(0, 3).join("、"),
    })),
    top_revenues: twRevenues.slice(0, 5).map((r) => ({
      code: r.code,
      name: r.name,
      ym: r.ym,
      yoy: r.yoyPct,
      mom: r.momPct,
    })),
    valuation: indexValuation ? {
      close: indexValuation.close,
      stance: indexValuation.stance,
      pe: indexValuation.fundamental?.pe ?? null,
      pb: indexValuation.fundamental?.pb ?? null,
      dy: indexValuation.fundamental?.divYieldPct ?? null,
      short: `${indexValuation.horizons.short.bear}~${indexValuation.horizons.short.bull} (中樞 ${indexValuation.horizons.short.mid})`,
      medium: `${indexValuation.horizons.medium.bear}~${indexValuation.horizons.medium.bull} (中樞 ${indexValuation.horizons.medium.mid})`,
      long: `${indexValuation.horizons.long.bear}~${indexValuation.horizons.long.bull} (中樞 ${indexValuation.horizons.long.mid})`,
    } : null,
    earnings: upcomingEarnings.slice(0, 5).map((e) => ({
      sym: e.sym,
      date: e.date,
      days: e.daysLeft,
      session: e.session,
    })),
  };

  fs.mkdirSync(path.dirname(OUT_FULL), { recursive: true });
  fs.writeFileSync(OUT_FULL, JSON.stringify(fullPayload, null, 2) + "\n", "utf8");
  fs.writeFileSync(OUT_HA, JSON.stringify(haPayload, null, 2) + "\n", "utf8");

  const haBytes = Buffer.byteLength(JSON.stringify(haPayload), "utf8");
  console.log(`[tech-trends] Done! engine=${analysis.engine}, sectors=${sectors.length}, insights=${analysis.insights.length}, twRev=${twRevenues.length}, earnings=${upcomingEarnings.length}, haBytes=${haBytes}`);
}

main().catch((e) => {
  console.error("[tech-trends] Fatal:", e);
  process.exit(1);
});
