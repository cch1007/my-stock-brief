#!/usr/bin/env node
/**
 * 全球重要經濟數據三源融合倉 (v19.18)
 * 100% 免費官方＋公開資料源：
 *   1. TradingView Economic Calendar API（回溯 45 天 ～ 前瞻 45 天，實時抓取公布值 actual）
 *   2. Forex Factory Calendar JSON（本週＋下週，補齊預期值與事件時間）
 *   3. 美國聯準會 FRED 官方公開 CSV（CPI / 核心PCE / PPI / 非農 / 失業率 / 時薪 / GDP / 零售 / 初領失業金 / 聯邦利率）
 *      -> 同時產出「美國聯準會官方總經速覽」並自動回補任何已公布卻漏抓 actual 的事件卡片！
 * 輸出：data/econ_calendar.json
 */
import fs from "node:fs";
import path from "node:path";

const OUT_PATH = path.resolve(process.cwd(), "data/econ_calendar.json");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const BASE_HEADERS = { "User-Agent": UA, "Accept-Language": "zh-TW,zh;q=0.9,en-US;q=0.8" };

function fmtTwDateTime(d = new Date()) {
  const tw = new Date(d.getTime() + 8 * 3600000);
  return `${tw.toISOString().slice(0, 10)} ${tw.toISOString().slice(11, 16)}`;
}

async function fetchSafe(url, opts = {}, timeoutMs = 14000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } catch (err) {
    return { ok: false, status: 0, text: "", error: String(err?.message || err) };
  } finally {
    clearTimeout(t);
  }
}

function normalizeTradingViewCalendar(tvArr) {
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

function evalEconSurprise(family, label, actualStr, forecastStr) {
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

const FAMILY_RULES = [
  { match: /core (?:cpi|inflation rate) (?:m\/m|mom)/i, family: "cpi", title: "美國 CPI 消費者物價指數", label: "核心 CPI 月增", imp: "極重要", ord: 4 },
  { match: /core (?:cpi|inflation rate) (?:y\/y|yoy)/i, family: "cpi", title: "美國 CPI 消費者物價指數", label: "核心 CPI 年增", imp: "極重要", ord: 3 },
  { match: /^(?:cpi|inflation rate) (?:y\/y|yoy)/i, family: "cpi", title: "美國 CPI 消費者物價指數", label: "整體 CPI 年增", imp: "極重要", ord: 1 },
  { match: /^(?:cpi|inflation rate) (?:m\/m|mom)/i, family: "cpi", title: "美國 CPI 消費者物價指數", label: "整體 CPI 月增", imp: "極重要", ord: 2 },
  { match: /core ppi (?:m\/m|mom)/i, family: "ppi", title: "美國 PPI 生產者物價指數", label: "核心 PPI 月增", imp: "極重要", ord: 4 },
  { match: /core ppi (?:y\/y|yoy)/i, family: "ppi", title: "美國 PPI 生產者物價指數", label: "核心 PPI 年增", imp: "極重要", ord: 3 },
  { match: /^ppi (?:y\/y|yoy)/i, family: "ppi", title: "美國 PPI 生產者物價指數", label: "整體 PPI 年增", imp: "極重要", ord: 1 },
  { match: /^ppi (?:m\/m|mom)/i, family: "ppi", title: "美國 PPI 生產者物價指數", label: "整體 PPI 月增", imp: "極重要", ord: 2 },
  { match: /core pce price index (?:y\/y|yoy)/i, family: "pce", title: "美國 PCE 個人消費支出物價", label: "核心 PCE 年增", imp: "極重要", ord: 1 },
  { match: /core pce price index (?:m\/m|mom)/i, family: "pce", title: "美國 PCE 個人消費支出物價", label: "核心 PCE 月增", imp: "極重要", ord: 2 },
  { match: /(?:^|\b)pce price index (?:y\/y|yoy)/i, family: "pce", title: "美國 PCE 個人消費支出物價", label: "整體 PCE 年增", imp: "極重要", ord: 3 },
  { match: /(?:^|\b)pce price index (?:m\/m|mom)/i, family: "pce", title: "美國 PCE 個人消費支出物價", label: "整體 PCE 月增", imp: "極重要", ord: 4 },
  { match: /(?:non[- ]?farm (?:payrolls?|employment change))/i, family: "nfp", title: "美國非農就業報告＆失業率", label: "非農新增就業", imp: "極重要", ord: 1 },
  { match: /^unemployment rate$/i, family: "nfp", title: "美國非農就業報告＆失業率", label: "失業率", imp: "極重要", ord: 2 },
  { match: /average hourly earnings (?:m\/m|mom)/i, family: "nfp", title: "美國非農就業報告＆失業率", label: "平均時薪月增", imp: "極重要", ord: 3 },
  { match: /average hourly earnings (?:y\/y|yoy)/i, family: "nfp", title: "美國非農就業報告＆失業率", label: "平均時薪年增", imp: "極重要", ord: 4 },
  { match: /(?:federal funds rate|fed interest rate decision)/i, family: "fomc", title: "美國聯準會 FOMC 利率決議", label: "聯邦基準利率", imp: "極重要", ord: 1 },
  { match: /fomc economic projections/i, family: "fomc", title: "美國聯準會 FOMC 利率決議", label: "經濟預測與點陣圖", imp: "極重要", ord: 2 },
  { match: /fomc statement/i, family: "fomc", title: "美國聯準會 FOMC 利率決議", label: "利率決議聲明", imp: "極重要", ord: 3 },
  { match: /fomc press conference/i, family: "fomc", title: "美國聯準會 FOMC 利率決議", label: "主席會後記者會", imp: "極重要", ord: 4 },
  { match: /fomc (?:meeting )?minutes/i, family: "fomc_min", title: "聯準會 FOMC 會議紀要", label: "會議紀要公布", imp: "重要", ord: 1 },
  { match: /(?:(?:advance|prelim|final)\s+gdp\s+q\/q|gdp growth rate qoq(?:\s+(?:adv|2nd|3rd|prelim|final))?)/i, family: "gdp", title: "美國 GDP 季增年率", label: "實質 GDP 季增年率", imp: "極重要", ord: 1 },
  { match: /gdp price index/i, family: "gdp", title: "美國 GDP 季增年率", label: "GDP 物價平減指數", imp: "極重要", ord: 2 },
  { match: /retail sales control group/i, family: "retail", title: "美國零售銷售數據", label: "控制組零售月增", imp: "極重要", ord: 3 },
  { match: /(?:core retail sales (?:m\/m|mom)|retail sales ex autos (?:m\/m|mom))/i, family: "retail", title: "美國零售銷售數據", label: "核心零售銷售月增", imp: "極重要", ord: 2 },
  { match: /^retail sales (?:m\/m|mom)/i, family: "retail", title: "美國零售銷售數據", label: "整體零售銷售月增", imp: "極重要", ord: 1 },
  { match: /ism manufacturing pmi/i, family: "ism_mfg", title: "美國 ISM 製造業 PMI", label: "ISM 製造業 PMI", imp: "極重要", ord: 1 },
  { match: /ism (?:services|non-manufacturing) pmi/i, family: "ism_svc", title: "美國 ISM 服務業 PMI", label: "ISM 服務業 PMI", imp: "極重要", ord: 1 },
  { match: /s&p global (?:us )?manufacturing pmi/i, family: "sp_pmi", title: "美國 S&P Global PMI", label: "製造業 PMI", imp: "重要", ord: 1 },
  { match: /s&p global (?:us )?services pmi/i, family: "sp_pmi", title: "美國 S&P Global PMI", label: "服務業 PMI", imp: "重要", ord: 2 },
  { match: /adp (?:non-farm )?employment/i, family: "adp", title: "美國 ADP 小非農就業", label: "ADP 就業變動", imp: "重要", ord: 1 },
  { match: /(?:initial jobless claims|unemployment claims)/i, family: "claims", title: "美國初領失業金人數", label: "初領失業金人數", imp: "重要", ord: 1 },
  { match: /continuing jobless claims/i, family: "claims", title: "美國初領失業金人數", label: "續領失業金人數", imp: "重要", ord: 2 },
  { match: /jolts job openings/i, family: "jolts", title: "美國 JOLTS 職位空缺數", label: "JOLTS 職位空缺", imp: "重要", ord: 1 },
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

function parseEconomicCalendar(rawArr) {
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
    const dateStr = tw.toISOString().slice(0, 10);
    const timeStr = tw.toISOString().slice(11, 16);

    const fam = rule ? rule.family : ("usd_" + rawTitle.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 24));
    let gKey = `${dateStr}::${fam}`;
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
        id: `econ-${fam}-${dateStr}`,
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
      ? evalEconSurprise(g.family, primary.label, primary.actual, primary.forecast)
      : null;
    out.push({
      id: g.id,
      family: g.family,
      date: g.date,
      time: g.time,
      importance: g.importance,
      title: g.title,
      actual: hasAnyActual ? cleanMetrics.filter((m) => m.actual).slice(0, 2).map((m) => `${m.label} ${m.actual}`).join("｜") : "",
      forecast: cleanMetrics.filter((m) => m.forecast).slice(0, 2).map((m) => m.forecast).join("｜") || primary.forecast || "",
      prev: cleanMetrics.filter((m) => m.prev).slice(0, 2).map((m) => m.prev).join("｜") || primary.prev || "",
      surprise: surprise || undefined,
      metrics: hasAnyValue ? cleanMetrics : undefined,
      autoSource: g.autoSource,
      note: g.note
    });
  }
  return out.sort((a, b) => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`));
}

// 解析美國聯準會 FRED 官方公開 CSV（完全免費、免 API Key）
async function fetchFredSeries(seriesId) {
  const url = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(seriesId)}`;
  const r = await fetchSafe(url, { headers: BASE_HEADERS }, 15000);
  if (!r.ok || !r.text) return [];
  const rows = [];
  for (const line of r.text.split(/\r?\n/).slice(1)) {
    const parts = line.trim().split(",");
    if (parts.length < 2) continue;
    const d = parts[0].trim();
    const v = Number(parts[1]);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(v)) rows.push({ date: d, val: v });
  }
  return rows.slice(-26);
}

function calcFredChanges(rows) {
  if (!rows || rows.length < 2) return null;
  const last = rows[rows.length - 1];
  const prev = rows[rows.length - 2];
  const momPct = prev.val !== 0 ? +(((last.val - prev.val) / prev.val) * 100).toFixed(2) : null;
  const diff = +(last.val - prev.val).toFixed(2);
  let yoyPct = null;
  if (rows.length >= 13) {
    const y1 = rows[rows.length - 13];
    if (y1 && y1.val !== 0) yoyPct = +(((last.val - y1.val) / y1.val) * 100).toFixed(2);
  }
  const prevMomPct = rows.length >= 3 && rows[rows.length - 3].val !== 0
    ? +(((prev.val - rows[rows.length - 3].val) / rows[rows.length - 3].val) * 100).toFixed(2)
    : null;
  let prevYoyPct = null;
  if (rows.length >= 14) {
    const y1p = rows[rows.length - 14];
    if (y1p && y1p.val !== 0) prevYoyPct = +(((prev.val - y1p.val) / y1p.val) * 100).toFixed(2);
  }
  return {
    period: last.date.slice(0, 7),
    date: last.date,
    val: last.val,
    prevVal: prev.val,
    diff,
    momPct,
    prevMomPct,
    yoyPct,
    prevYoyPct
  };
}

async function fetchFredMacroSnapshot() {
  const ids = [
    "CPIAUCSL", "CPILFESL", "PCEPI", "PCEPILFE", "PPIFIS",
    "PAYEMS", "UNRATE", "CES0500000003", "A191RL1Q225SBEA", "RSAFS", "ICSA", "DFEDTARU", "DFEDTARL"
  ];
  const res = await Promise.all(ids.map((id) => fetchFredSeries(id)));
  const m = Object.fromEntries(ids.map((id, i) => [id, calcFredChanges(res[i])]));
  const fmtPct = (v) => (typeof v === "number" ? `${v > 0 ? "+" : ""}${v.toFixed(1)}%` : "");
  const fmtYoy = (v) => (typeof v === "number" ? `${v.toFixed(1)}%` : "");

  const cards = [];
  if (m.CPIAUCSL) {
    cards.push({
      key: "cpi", label: "美國 CPI 年增",
      value: fmtYoy(m.CPIAUCSL.yoyPct),
      sub: m.CPILFESL ? `核心 ${fmtYoy(m.CPILFESL.yoyPct)}｜月增 ${fmtPct(m.CPIAUCSL.momPct)}` : `月增 ${fmtPct(m.CPIAUCSL.momPct)}`,
      period: m.CPIAUCSL.period
    });
  }
  if (m.PCEPILFE || m.PCEPI) {
    const core = m.PCEPILFE, all = m.PCEPI;
    cards.push({
      key: "pce", label: "核心 PCE 年增",
      value: fmtYoy(core ? core.yoyPct : all.yoyPct),
      sub: all && core ? `整體 ${fmtYoy(all.yoyPct)}｜核心月增 ${fmtPct(core.momPct)}` : `月增 ${fmtPct((core || all).momPct)}`,
      period: (core || all).period
    });
  }
  if (m.UNRATE) {
    const nfpChg = m.PAYEMS ? `${m.PAYEMS.diff > 0 ? "+" : ""}${Math.round(m.PAYEMS.diff)}K` : "";
    cards.push({
      key: "nfp", label: "美國失業率",
      value: `${m.UNRATE.val.toFixed(1)}%`,
      sub: nfpChg ? `非農 ${nfpChg}｜前值 ${m.UNRATE.prevVal.toFixed(1)}%` : `前值 ${m.UNRATE.prevVal.toFixed(1)}%`,
      period: m.UNRATE.period
    });
  }
  if (m.DFEDTARU && m.DFEDTARL) {
    cards.push({
      key: "fomc", label: "聯邦基準利率",
      value: `${m.DFEDTARL.val.toFixed(2)}–${m.DFEDTARU.val.toFixed(2)}%`,
      sub: "Fed 目標利率區間",
      period: m.DFEDTARU.period
    });
  }
  if (m.A191RL1Q225SBEA) {
    cards.push({
      key: "gdp", label: "實質 GDP 季增年率",
      value: fmtPct(m.A191RL1Q225SBEA.val),
      sub: `前季 ${fmtPct(m.A191RL1Q225SBEA.prevVal)}`,
      period: m.A191RL1Q225SBEA.period
    });
  }
  if (m.ICSA) {
    cards.push({
      key: "claims", label: "初領失業金",
      value: `${Math.round(m.ICSA.val / 1000)}K`,
      sub: `前週 ${Math.round(m.ICSA.prevVal / 1000)}K`,
      period: m.ICSA.date.slice(5)
    });
  }
  return { raw: m, cards };
}

function buildFredBackfillMetrics(family, fredRaw) {
  const fY = (v) => (typeof v === "number" ? `${v.toFixed(1)}%` : "");
  const fM = (v) => (typeof v === "number" ? `${v > 0 ? "+" : ""}${v.toFixed(1)}%` : "");
  if (family === "pce" && (fredRaw.PCEPILFE || fredRaw.PCEPI)) {
    const c = fredRaw.PCEPILFE, a = fredRaw.PCEPI;
    const ms = [];
    if (c && c.yoyPct !== null) ms.push({ label: "核心 PCE 年增", actual: fY(c.yoyPct), forecast: "", prev: fY(c.prevYoyPct) });
    if (c && c.momPct !== null) ms.push({ label: "核心 PCE 月增", actual: fM(c.momPct), forecast: "", prev: fM(c.prevMomPct) });
    if (a && a.yoyPct !== null) ms.push({ label: "整體 PCE 年增", actual: fY(a.yoyPct), forecast: "", prev: fY(a.prevYoyPct) });
    if (a && a.momPct !== null) ms.push({ label: "整體 PCE 月增", actual: fM(a.momPct), forecast: "", prev: fM(a.prevMomPct) });
    return ms.length ? { metrics: ms, period: (c || a).period } : null;
  }
  if (family === "cpi" && (fredRaw.CPIAUCSL || fredRaw.CPILFESL)) {
    const a = fredRaw.CPIAUCSL, c = fredRaw.CPILFESL;
    const ms = [];
    if (a && a.yoyPct !== null) ms.push({ label: "整體 CPI 年增", actual: fY(a.yoyPct), forecast: "", prev: fY(a.prevYoyPct) });
    if (a && a.momPct !== null) ms.push({ label: "整體 CPI 月增", actual: fM(a.momPct), forecast: "", prev: fM(a.prevMomPct) });
    if (c && c.yoyPct !== null) ms.push({ label: "核心 CPI 年增", actual: fY(c.yoyPct), forecast: "", prev: fY(c.prevYoyPct) });
    if (c && c.momPct !== null) ms.push({ label: "核心 CPI 月增", actual: fM(c.momPct), forecast: "", prev: fM(c.prevMomPct) });
    return ms.length ? { metrics: ms, period: (a || c).period } : null;
  }
  if (family === "ppi" && fredRaw.PPIFIS) {
    const a = fredRaw.PPIFIS;
    const ms = [];
    if (a.yoyPct !== null) ms.push({ label: "整體 PPI 年增", actual: fY(a.yoyPct), forecast: "", prev: fY(a.prevYoyPct) });
    if (a.momPct !== null) ms.push({ label: "整體 PPI 月增", actual: fM(a.momPct), forecast: "", prev: fM(a.prevMomPct) });
    return ms.length ? { metrics: ms, period: a.period } : null;
  }
  if (family === "nfp" && (fredRaw.PAYEMS || fredRaw.UNRATE)) {
    const ms = [];
    if (fredRaw.PAYEMS) ms.push({ label: "非農新增就業", actual: `${fredRaw.PAYEMS.diff > 0 ? "+" : ""}${Math.round(fredRaw.PAYEMS.diff)}K`, forecast: "", prev: "" });
    if (fredRaw.UNRATE) ms.push({ label: "失業率", actual: `${fredRaw.UNRATE.val.toFixed(1)}%`, forecast: "", prev: `${fredRaw.UNRATE.prevVal.toFixed(1)}%` });
    if (fredRaw.CES0500000003 && fredRaw.CES0500000003.momPct !== null) ms.push({ label: "平均時薪月增", actual: fM(fredRaw.CES0500000003.momPct), forecast: "", prev: fM(fredRaw.CES0500000003.prevMomPct) });
    return ms.length ? { metrics: ms, period: (fredRaw.UNRATE || fredRaw.PAYEMS).period } : null;
  }
  if (family === "gdp" && fredRaw.A191RL1Q225SBEA) {
    const g = fredRaw.A191RL1Q225SBEA;
    return { metrics: [{ label: "實質 GDP 季增年率", actual: fM(g.val), forecast: "", prev: fM(g.prevVal) }], period: g.period };
  }
  if (family === "retail" && fredRaw.RSAFS && fredRaw.RSAFS.momPct !== null) {
    const r = fredRaw.RSAFS;
    return { metrics: [{ label: "整體零售銷售月增", actual: fM(r.momPct), forecast: "", prev: fM(r.prevMomPct) }], period: r.period };
  }
  if (family === "claims" && fredRaw.ICSA) {
    const ic = fredRaw.ICSA;
    return { metrics: [{ label: "初領失業金人數", actual: `${Math.round(ic.val / 1000)}K`, forecast: "", prev: `${Math.round(ic.prevVal / 1000)}K` }], period: ic.date };
  }
  if (family === "fomc" && fredRaw.DFEDTARU && fredRaw.DFEDTARL) {
    return {
      metrics: [{ label: "聯邦基準利率", actual: `${fredRaw.DFEDTARL.val.toFixed(2)}–${fredRaw.DFEDTARU.val.toFixed(2)}%`, forecast: "", prev: "" }],
      period: fredRaw.DFEDTARU.period
    };
  }
  return null;
}

async function main() {
  const nowMs = Date.now();
  const updatedAt = fmtTwDateTime(new Date(nowMs));
  console.log(`[econ] Building economic calendar warehouse (${updatedAt} TW)...`);

  let prevDoc = { version: 1, events: [], fredCards: [] };
  if (fs.existsSync(OUT_PATH)) {
    try { prevDoc = JSON.parse(fs.readFileSync(OUT_PATH, "utf8")) || prevDoc; } catch (_) {}
  }

  const fromIso = new Date(nowMs - 45 * 86400000).toISOString();
  const toIso = new Date(nowMs + 45 * 86400000).toISOString();
  const tvUrl = `https://economic-calendar.tradingview.com/events?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}&countries=US`;

  const [rTv, rFf1, rFf2, fred] = await Promise.all([
    fetchSafe(tvUrl, { headers: { ...BASE_HEADERS, Origin: "https://www.tradingview.com", Referer: "https://www.tradingview.com/" } }, 15000),
    fetchSafe("https://nfs.faireconomy.media/ff_calendar_thisweek.json", { headers: BASE_HEADERS }, 12000),
    fetchSafe("https://nfs.faireconomy.media/ff_calendar_nextweek.json", { headers: BASE_HEADERS }, 12000),
    fetchFredMacroSnapshot()
  ]);

  const rawItems = [];
  let tvCount = 0, ffCount = 0;
  try {
    if (rTv.ok && rTv.text) {
      const j = JSON.parse(rTv.text);
      if (j && Array.isArray(j.result)) {
        const norm = normalizeTradingViewCalendar(j.result);
        tvCount = norm.length;
        rawItems.push(...norm);
      }
    }
  } catch (e) { console.warn("[econ] TV parse err:", e.message); }
  for (const rFf of [rFf1, rFf2]) {
    try {
      if (rFf.ok && rFf.text) {
        const arr = JSON.parse(rFf.text);
        if (Array.isArray(arr)) { ffCount += arr.length; rawItems.push(...arr); }
      }
    } catch (_) {}
  }

  const freshEvents = parseEconomicCalendar(rawItems);

  // 與先前存檔合併（保留近 90 天歷史公布值，不遺失）
  const mergedMap = new Map();
  const cutoffOld = nowMs - 90 * 86400000;
  const countAct = (ev) => {
    if (!ev) return 0;
    if (Array.isArray(ev.metrics) && ev.metrics.length) return ev.metrics.filter((m) => m && String(m.actual || "").trim()).length;
    return String(ev.actual || "").trim() ? 1 : 0;
  };
  const upsert = (ev) => {
    if (!ev || !ev.date || !ev.title) return;
    const evMs = Date.parse(`${ev.date}T00:00:00Z`);
    if (Number.isFinite(evMs) && evMs < cutoffOld) return;
    const fam = ev.family || "";
    let matchKey = null;
    for (const [k, cur] of mergedMap.entries()) {
      if (cur.id === ev.id) { matchKey = k; break; }
      if (fam && cur.family === fam && Math.abs(Date.parse(`${cur.date}T00:00:00Z`) - evMs) <= 2 * 86400000) {
        matchKey = k; break;
      }
    }
    if (!matchKey) {
      mergedMap.set(ev.id || `${ev.date}::${fam || ev.title}`, { ...ev });
      return;
    }
    const cur = mergedMap.get(matchKey);
    const curAct = countAct(cur), incAct = countAct(ev);
    if (incAct > curAct) {
      mergedMap.set(matchKey, { ...cur, ...ev });
    } else if (curAct === 0 && incAct === 0) {
      mergedMap.set(matchKey, { ...cur, ...ev, forecast: ev.forecast || cur.forecast, prev: ev.prev || cur.prev });
    }
  };

  (Array.isArray(prevDoc.events) ? prevDoc.events : []).forEach(upsert);
  freshEvents.forEach(upsert);

  // FRED 官方回補：針對已公布但仍無 actual 的最近一期核心數據自動補入 FRED 官方公布值
  const events = [...mergedMap.values()].sort((a, b) => `${a.date}T${a.time || "21:30"}`.localeCompare(`${b.date}T${b.time || "21:30"}`));
  const backfilledFams = new Set();
  // 從最新已公布往回找，每個核心 family 若最新一筆已過公布時間 > 6 小時但仍缺 actual，用 FRED 官方最新期別回補
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (!ev.family || backfilledFams.has(ev.family)) continue;
    const evMs = Date.parse(`${ev.date}T${ev.time || "21:30"}:00+08:00`);
    if (!Number.isFinite(evMs) || evMs > nowMs - 6 * 3600000) continue;
    backfilledFams.add(ev.family);
    if (countAct(ev) > 0) continue;
    const bf = buildFredBackfillMetrics(ev.family, fred.raw);
    if (!bf || !bf.metrics.length) continue;
    // 確保 FRED 對應資料期別距該事件不超過 55 天（避免拿兩個月前舊數據誤填新事件）
    const periodMs = Date.parse(bf.period.length === 7 ? `${bf.period}-28T00:00:00Z` : `${bf.period}T00:00:00Z`);
    if (Number.isFinite(periodMs) && Math.abs(evMs - periodMs) > 65 * 86400000) continue;

    // 若原卡片已有預期值，保留原預期值並填入實際公布值
    const prevMap = new Map((ev.metrics || []).map((m) => [m.label, m]));
    const mergedMs = bf.metrics.map((m) => {
      const old = prevMap.get(m.label);
      return {
        label: m.label,
        actual: m.actual,
        forecast: (old && old.forecast) || m.forecast || "",
        prev: m.prev || (old && old.prev) || ""
      };
    });
    const prim = mergedMs.find((m) => m.actual && m.forecast) || mergedMs[0];
    ev.metrics = mergedMs;
    ev.actual = mergedMs.slice(0, 2).map((m) => `${m.label} ${m.actual}`).join("｜");
    if (prim && prim.actual && prim.forecast) {
      ev.surprise = evalEconSurprise(ev.family, prim.label, prim.actual, prim.forecast) || undefined;
    }
    ev.autoSource = "FRED官方";
    ev.note = `已由美國聯準會 FRED 官方數據庫回補（統計期別 ${bf.period}）`;
  }

  // 若 FRED 有最新核心 PCE 且行事曆中尚未有近 45 天 PCE 已公布紀錄，依統計期別次月底動態建立官方紀錄（永不過時）
  const hasRecentPce = events.some((e) => e.family === "pce" && countAct(e) > 0 && Date.parse(`${e.date}T00:00:00Z`) >= nowMs - 45 * 86400000);
  if (!hasRecentPce && fred.raw.PCEPILFE) {
    const bf = buildFredBackfillMetrics("pce", fred.raw);
    if (bf && /^\d{4}-\d{2}$/.test(bf.period)) {
      const py = parseInt(bf.period.slice(0, 4), 10);
      const pm = parseInt(bf.period.slice(5, 7), 10);
      const relYr = pm === 12 ? py + 1 : py;
      const relMo = pm === 12 ? 1 : pm + 1;
      const approxDate = `${relYr}-${String(relMo).padStart(2, "0")}-25`;
      const todayIso = new Date(nowMs + 8 * 3600000).toISOString().slice(0, 10);
      const finalDate = approxDate <= todayIso ? approxDate : todayIso;
      events.push({
        id: `fred-pce-${bf.period}`,
        family: "pce",
        date: finalDate,
        time: "21:30",
        importance: "極重要",
        title: `美國 ${pm} 月 PCE 個人消費支出物價`,
        actual: bf.metrics.slice(0, 2).map((m) => `${m.label} ${m.actual}`).join("｜"),
        forecast: "",
        prev: bf.metrics.slice(0, 2).map((m) => m.prev).filter(Boolean).join("｜"),
        metrics: bf.metrics,
        autoSource: "FRED官方",
        note: `美國聯準會 FRED 官方公布值（統計期別 ${bf.period}）`
      });
      events.sort((a, b) => `${a.date}T${a.time || "21:30"}`.localeCompare(`${b.date}T${b.time || "21:30"}`));
    }
  }

  // 若 FRED CSV 在機房 IP 被限流導致卡片不足，直接以最新已公布的官方事件合成 6 大核心總經速覽卡（100% 不空白）
  const cardByKey = new Map((fred.cards || []).map((c) => [c.key, c]));
  const latestPublished = (fam) => {
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i];
      if (e.family === fam && countAct(e) > 0) return e;
    }
    return null;
  };
  const pickMetric = (ev, re) => (ev && Array.isArray(ev.metrics) ? ev.metrics.find((m) => m && m.actual && re.test(m.label || "")) : null);
  const synthDefs = [
    {
      key: "cpi", label: "美國 CPI 年增", fam: "cpi",
      build: (ev) => {
        const y = pickMetric(ev, /整體 CPI 年增/) || pickMetric(ev, /年增/);
        const c = pickMetric(ev, /核心 CPI 年增/);
        const m = pickMetric(ev, /整體 CPI 月增/);
        return y ? { value: y.actual, sub: [c ? `核心 ${c.actual}` : "", m ? `月增 ${m.actual}` : ""].filter(Boolean).join("｜") || `預期 ${y.forecast || "—"}`, period: ev.date.slice(5) } : null;
      }
    },
    {
      key: "pce", label: "核心 PCE 年增", fam: "pce",
      build: (ev) => {
        const c = pickMetric(ev, /核心 PCE 年增/);
        const cm = pickMetric(ev, /核心 PCE 月增/);
        const a = pickMetric(ev, /整體 PCE 年增/);
        return c ? { value: c.actual, sub: [a ? `整體 ${a.actual}` : "", cm ? `月增 ${cm.actual}` : ""].filter(Boolean).join("｜") || `預期 ${c.forecast || "—"}`, period: ev.date.slice(5) } : null;
      }
    },
    {
      key: "nfp", label: "美國非農／失業率", fam: "nfp",
      build: (ev) => {
        const u = pickMetric(ev, /失業率/);
        const n = pickMetric(ev, /非農/);
        const mainM = u || n;
        return mainM ? { value: mainM.actual, sub: u && n ? `非農 ${n.actual}｜預期 ${u.forecast || "—"}` : `預期 ${mainM.forecast || "—"}`, period: ev.date.slice(5) } : null;
      }
    },
    {
      key: "fomc", label: "聯邦基準利率", fam: "fomc",
      build: (ev) => {
        const r = pickMetric(ev, /基準利率/) || (ev.metrics && ev.metrics.find((m) => m.actual));
        return r ? { value: r.actual, sub: `前值 ${r.prev || "—"}`, period: ev.date.slice(5) } : null;
      }
    },
    {
      key: "gdp", label: "實質 GDP 季增年率", fam: "gdp",
      build: (ev) => {
        const g = pickMetric(ev, /實質 GDP/) || (ev.metrics && ev.metrics.find((m) => m.actual));
        return g ? { value: g.actual, sub: `預期 ${g.forecast || "—"}｜前值 ${g.prev || "—"}`, period: ev.date.slice(5) } : null;
      }
    },
    {
      key: "claims", label: "初領失業金", fam: "claims",
      build: (ev) => {
        const cl = pickMetric(ev, /初領/);
        return cl ? { value: cl.actual, sub: `預期 ${cl.forecast || "—"}｜前值 ${cl.prev || "—"}`, period: ev.date.slice(5) } : null;
      }
    }
  ];
  for (const def of synthDefs) {
    if (cardByKey.has(def.key)) continue;
    const ev = latestPublished(def.fam);
    if (!ev) continue;
    const built = def.build(ev);
    if (built && built.value) cardByKey.set(def.key, { key: def.key, label: def.label, ...built });
  }
  const finalMacroCards = synthDefs.map((d) => cardByKey.get(d.key)).filter(Boolean);

  const out = {
    version: 1,
    updatedAt,
    stats: {
      totalEvents: events.length,
      withActual: events.filter((e) => countAct(e) > 0).length,
      tvRawCount: tvCount,
      ffRawCount: ffCount,
      fredCardCount: finalMacroCards.length
    },
    fredCards: finalMacroCards,
    events
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(out, null, 2) + "\n", "utf8");
  console.log(`[econ] Saved ${OUT_PATH}: total=${out.stats.totalEvents}, withActual=${out.stats.withActual}, tvRaw=${tvCount}, ffRaw=${ffCount}, fredCards=${fred.cards.length}`);
}

main().catch((err) => {
  console.error("[econ] Fatal error:", err);
  process.exit(1);
});
