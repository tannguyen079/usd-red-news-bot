/**
 * Cloudflare Worker: Daily USD Red News (07:00 ICT) + Hourly XAU/USD Gold Price (07:00–23:00 ICT)
 * Zero external dependencies — pure Web Fetch API.
 *
 * Single Cron Trigger (UTC): "0 0-16 * * 1-5"
 *   = 07:00, 08:00, ..., 23:00 Asia/Ho_Chi_Minh (UTC+7), Monday–Friday
 *   - Every run (07:00–23:00 ICT): sends spot XAU/USD update.
 *   - At 07:00 ICT (00:00 UTC): also checks next 24h for high-impact USD news (alerts only if found).
 *
 * Required encrypted Worker secrets:
 *   - TELEGRAM_BOT_TOKEN
 *   - TELEGRAM_CHAT_ID
 *
 * Optional Worker vars/secrets:
 *   - EXCLUDE_KEYWORDS   (comma-separated, default: "Crude Oil")
 *   - LOOKAHEAD_HOURS    (default: "24")
 *   - TRIGGER_SECRET     (if set, enables manual HTTP test endpoints with ?token=... or X-Trigger-Secret header)
 */

const VN_TZ = "Asia/Ho_Chi_Minh";
const GOLD_API_URL = "https://api.gold-api.com/price/XAU";
const CURRENCY_API_FALLBACK_URL =
  "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/xau.json";

const WEEKDAYS_VI = {
  Sun: "Chủ Nhật",
  Mon: "Thứ Hai",
  Tue: "Thứ Ba",
  Wed: "Thứ Tư",
  Thu: "Thứ Năm",
  Fri: "Thứ Sáu",
  Sat: "Thứ Bảy",
};

const ALWAYS_HIGH_KEYWORDS = [
  "fomc",
  "federal funds rate",
  "fed interest rate",
  "fed chair",
  "nonfarm payroll",
  "non-farm payroll",
  "consumer price index",
  "core cpi",
  "core pce",
  "pce price index",
  "gdp growth rate",
  "gross domestic product",
  "ism manufacturing pmi",
  "ism services pmi",
];

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getVnParts(date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: VN_TZ,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const map = {};
  for (const p of parts) {
    if (p.type !== "literal") map[p.type] = p.value;
  }
  const hourNum = Number(map.hour === "24" ? "0" : map.hour);
  return {
    weekdayVi: WEEKDAYS_VI[map.weekday] || map.weekday,
    day: map.day,
    month: map.month,
    year: map.year,
    hour: String(hourNum).padStart(2, "0"),
    hourNum,
    minute: map.minute,
  };
}

function formatVnDateTime(date) {
  const p = getVnParts(date);
  return `${p.hour}:${p.minute} · ${p.weekdayVi}, ${p.day}/${p.month}/${p.year}`;
}

function formatVnShort(date) {
  const p = getVnParts(date);
  return `${p.hour}:${p.minute} ${p.day}/${p.month}`;
}

function formatVnShortWithYear(date) {
  const p = getVnParts(date);
  return `${p.hour}:${p.minute} ${p.day}/${p.month}/${p.year}`;
}

function formatUtcDate(date) {
  return date.toISOString().slice(0, 10);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJsonWithRetry(url, timeoutMs = 15000, retries = 2) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        headers: {
          "User-Agent": "xauusd-usd-alert-worker/1.0 (+cloudflare-workers)",
          Accept: "application/json",
        },
        signal: controller.signal,
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} from ${url}`);
      }
      return await resp.json();
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await sleep(1500 * (attempt + 1));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

async function sendTelegramMessage(token, chatId, text) {
  const url = `https://api.telegram.org/bot${token}/sendMessage`;
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    }),
  });
  const body = await resp.json();
  if (!resp.ok || !body.ok) {
    throw new Error(`Telegram API error (${resp.status}): ${JSON.stringify(body)}`);
  }
}

// =============================================================================
// USD Red News
// =============================================================================

function formatBiquoteValue(value, unit, multiplier) {
  if (value === null || value === undefined || value === "") return "—";
  const numStr = typeof value === "number" ? String(Number(value.toPrecision(12))) : String(value);
  const suffixMap = {
    thousands: "K",
    millions: "M",
    billions: "B",
    trillions: "T",
  };
  const multSuffix = suffixMap[(multiplier || "").toLowerCase()] || "";
  const unitLower = (unit || "").toLowerCase();
  if (unitLower === "percent" || unitLower === "%") return `${numStr}%`;
  if (unitLower === "currency") return `$${numStr}${multSuffix}`;
  if (multSuffix) return `${numStr}${multSuffix}`;
  return numStr;
}

async function fetchNewsFromBiquote(startUtc, endUtc) {
  const dateFrom = formatUtcDate(new Date(startUtc.getTime() - 86400_000));
  const dateTo = formatUtcDate(new Date(endUtc.getTime() + 86400_000));
  const url = `https://biquote.io/api/calendar?countries=US&from=${dateFrom}&to=${dateTo}`;
  const rows = await fetchJsonWithRetry(url);
  if (!Array.isArray(rows)) {
    throw new Error("biquote.io returned unexpected payload");
  }
  const events = [];
  for (const row of rows) {
    if ((row.currency || "").toUpperCase() !== "USD") continue;
    if (!row.time) continue;
    const prevRaw =
      row.revisedPrevious !== null && row.revisedPrevious !== undefined
        ? row.revisedPrevious
        : row.previous;
    events.push({
      timeUtc: new Date(row.time),
      title: String(row.name || "").trim(),
      impact: String(row.importance || "").toLowerCase(),
      forecast: formatBiquoteValue(row.forecast, row.unit, row.multiplier),
      previous: formatBiquoteValue(prevRaw, row.unit, row.multiplier),
      timeMode: String(row.timeMode || "exact").toLowerCase(),
      source: "biquote.io",
    });
  }
  return events;
}

async function fetchNewsFromShowMyTrades(days = 3) {
  const safeDays = Math.max(1, Math.min(days, 30));
  const url = `https://showmytrades.com/api/public/calendar/v1?currency=USD&impact=all&days=${safeDays}`;
  const payload = await fetchJsonWithRetry(url);
  const rows = Array.isArray(payload.events) ? payload.events : [];
  const events = [];
  for (const row of rows) {
    if ((row.currency || "").toUpperCase() !== "USD") continue;
    if (!row.time) continue;
    const status = String(row.status || "").toLowerCase();
    events.push({
      timeUtc: new Date(row.time),
      title: String(row.title || "").trim(),
      impact: String(row.impact || "").toLowerCase(),
      forecast: row.forecast || "—",
      previous: row.previous || "—",
      timeMode: status === "tentative" ? "tentative" : "exact",
      source: "showmytrades.com",
    });
  }
  return events;
}

function classifyRedUsdEvent(ev, excludeKeywords) {
  const titleL = ev.title.toLowerCase();
  if (excludeKeywords.some((kw) => titleL.includes(kw))) {
    return { include: false, promoted: false };
  }
  if (ev.impact === "high") {
    return { include: true, promoted: false };
  }
  if (
    (ev.impact === "medium" || ev.impact === "low") &&
    ALWAYS_HIGH_KEYWORDS.some((kw) => titleL.includes(kw))
  ) {
    return { include: true, promoted: true };
  }
  return { include: false, promoted: false };
}

function filterAndDedupeNews(events, startUtc, endUtc, excludeKeywords) {
  const startMs = startUtc.getTime();
  const endMs = endUtc.getTime();
  const selected = new Map();
  for (const ev of events) {
    const ms = ev.timeUtc.getTime();
    if (Number.isNaN(ms) || ms < startMs || ms >= endMs) continue;
    const { include, promoted } = classifyRedUsdEvent(ev, excludeKeywords);
    if (!include) continue;
    const key = `${ev.title.toLowerCase()}|${ev.timeUtc.toISOString()}`;
    if (!selected.has(key)) {
      selected.set(key, { ...ev, promoted });
    }
  }
  return Array.from(selected.values()).sort(
    (a, b) => a.timeUtc.getTime() - b.timeUtc.getTime() || a.title.localeCompare(b.title)
  );
}

function buildUsdNewsMessage(events, startUtc, endUtc) {
  const lines = [
    `🔴 <b>CẢNH BÁO TIN ĐỎ USD (${events.length} sự kiện)</b>`,
    `🗓 Khung theo dõi: <code>${formatVnShort(startUtc)}</code> → <code>${formatVnShortWithYear(endUtc)}</code> (giờ VN)`,
    "",
  ];
  events.forEach((ev, i) => {
    const title = escapeHtml(ev.title);
    let timeVn = formatVnDateTime(ev.timeUtc);
    if (ev.timeMode !== "exact") {
      const datePart = timeVn.includes("· ") ? timeVn.split("· ").slice(1).join("· ") : timeVn;
      timeVn = `Chưa chốt giờ (${datePart})`;
    }
    const forecast = escapeHtml(ev.forecast);
    const previous = escapeHtml(ev.previous);
    const tag = ev.promoted ? " <i>(ưu tiên Fed/vĩ mô)</i>" : "";
    lines.push(`<b>${i + 1}. ${title}</b>${tag}`);
    lines.push(`   ⏰ <b>${timeVn}</b>`);
    lines.push(`   📊 Dự báo: <b>${forecast}</b> | Kỳ trước: <b>${previous}</b>`);
    lines.push("");
  });
  return lines.join("\n").trim();
}

function resolveNewsWindow(nowDate, testDateStr, lookaheadHours) {
  let startUtc;
  if (testDateStr) {
    // 07:00 ICT (UTC+7) == 00:00 UTC on YYYY-MM-DD
    startUtc = new Date(`${testDateStr}T00:00:00.000Z`);
    if (Number.isNaN(startUtc.getTime())) {
      throw new Error(`Invalid testDate: ${testDateStr} (expected YYYY-MM-DD)`);
    }
  } else {
    startUtc = new Date(nowDate.getTime());
    startUtc.setUTCMinutes(0, 0, 0);
  }
  const endUtc = new Date(startUtc.getTime() + lookaheadHours * 3600_000);
  return { startUtc, endUtc };
}

async function runUsdNewsCheck(env, { dryRun = false, testDate = null, nowDate = new Date() } = {}) {
  const excludeRaw = env.EXCLUDE_KEYWORDS !== undefined ? env.EXCLUDE_KEYWORDS : "Crude Oil";
  const excludeKeywords = excludeRaw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const lookaheadHours = Math.max(1, Number(env.LOOKAHEAD_HOURS || "24"));
  const { startUtc, endUtc } = resolveNewsWindow(nowDate, testDate, lookaheadHours);

  let events = [];
  let sourceUsed = "";
  const errors = [];

  try {
    events = await fetchNewsFromBiquote(startUtc, endUtc);
    sourceUsed = "biquote.io";
  } catch (err) {
    errors.push(`biquote.io failed: ${err.message}`);
  }

  if (!sourceUsed) {
    try {
      const daysNeeded = Math.max(2, Math.floor(lookaheadHours / 24) + 2);
      events = await fetchNewsFromShowMyTrades(daysNeeded);
      sourceUsed = "showmytrades.com";
    } catch (err) {
      errors.push(`showmytrades.com failed: ${err.message}`);
    }
  }

  if (!sourceUsed) {
    throw new Error(`All calendar sources failed: ${errors.join(" | ")}`);
  }

  const redEvents = filterAndDedupeNews(events, startUtc, endUtc, excludeKeywords);
  if (redEvents.length === 0) {
    return {
      task: "usd-news",
      source: sourceUsed,
      count: 0,
      sent: false,
      message: null,
      notes: errors,
    };
  }

  const message = buildUsdNewsMessage(redEvents, startUtc, endUtc);
  let sent = false;
  if (!dryRun) {
    if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
      throw new Error("Missing TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID secret");
    }
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_CHAT_ID, message);
    sent = true;
  }

  return {
    task: "usd-news",
    source: sourceUsed,
    count: redEvents.length,
    sent,
    message,
    notes: errors,
  };
}

// =============================================================================
// XAU/USD Gold Price
// =============================================================================

function inferSessionLabel(date, override = "") {
  if (override && override.trim()) return override.trim();
  const { hourNum } = getVnParts(date);
  if (hourNum >= 7 && hourNum < 14) return "Phiên Á";
  if (hourNum >= 14 && hourNum < 19) return "Phiên Âu";
  if (hourNum >= 19 && hourNum <= 23) return "Phiên Mỹ";
  return "Ngoài khung phiên";
}

async function fetchGoldFromGoldApi() {
  const data = await fetchJsonWithRetry(GOLD_API_URL);
  const price = Number(data && data.price);
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error(`Invalid price in gold-api.com response: ${JSON.stringify(data)}`);
  }
  const updated = data.updatedAt ? new Date(data.updatedAt) : new Date();
  return {
    price,
    updatedLabel: `${formatVnDateTime(updated)} (giờ VN)`,
    source: "gold-api.com",
  };
}

async function fetchGoldFromCurrencyApi() {
  const data = await fetchJsonWithRetry(CURRENCY_API_FALLBACK_URL);
  const price = Number(data && data.xau && data.xau.usd);
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error(`Invalid xau.usd in currency-api response: ${JSON.stringify(data)}`);
  }
  const rawDate = String((data && data.date) || "").trim();
  let updatedLabel;
  if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
    const [y, m, d] = rawDate.split("-");
    updatedLabel = `Ngày ${d}/${m}/${y} (nguồn dự phòng)`;
  } else {
    updatedLabel = `${formatVnDateTime(new Date())} (giờ VN, nguồn dự phòng)`;
  }
  return {
    price,
    updatedLabel,
    source: "currency-api (jsDelivr)",
  };
}

function buildGoldMessage(quote, sessionLabel) {
  const formattedPrice = `$${quote.price.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  return [
    `🥇 <b>GIÁ VÀNG XAU/USD · ${escapeHtml(sessionLabel)}</b>`,
    `💵 Giá giao ngay: <b>${formattedPrice} / oz</b>`,
    `⏰ Cập nhật: <code>${escapeHtml(quote.updatedLabel)}</code>`,
  ].join("\n");
}

async function runGoldPriceCheck(env, { dryRun = false, session = "", nowDate = new Date() } = {}) {
  let quote = null;
  const errors = [];

  try {
    quote = await fetchGoldFromGoldApi();
  } catch (err) {
    errors.push(`gold-api.com failed: ${err.message}`);
  }

  if (!quote) {
    try {
      quote = await fetchGoldFromCurrencyApi();
    } catch (err) {
      errors.push(`currency-api fallback failed: ${err.message}`);
    }
  }

  if (!quote) {
    throw new Error(`All gold price sources failed: ${errors.join(" | ")}`);
  }

  const sessionLabel = inferSessionLabel(nowDate, session);
  const message = buildGoldMessage(quote, sessionLabel);
  let sent = false;
  if (!dryRun) {
    if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
      throw new Error("Missing TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID secret");
    }
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_CHAT_ID, message);
    sent = true;
  }

  return {
    task: "gold",
    source: quote.source,
    price: quote.price,
    session: sessionLabel,
    sent,
    message,
    notes: errors,
  };
}

// =============================================================================
// Worker Entrypoint
// =============================================================================

function isAuthorized(request, url, env) {
  const expected = (env.TRIGGER_SECRET || "").trim();
  if (!expected) return false;
  const provided =
    request.headers.get("X-Trigger-Secret") || url.searchParams.get("token") || "";
  return provided === expected;
}

export default {
  async scheduled(controller, env, ctx) {
    const scheduledTime = new Date(controller.scheduledTime || Date.now());
    const { hourNum } = getVnParts(scheduledTime);
    const jobs = [runGoldPriceCheck(env, { dryRun: false, nowDate: scheduledTime })];

    // Run USD red news check once per morning at 07:00 ICT (00:00 UTC)
    if (hourNum === 7) {
      jobs.push(runUsdNewsCheck(env, { dryRun: false, nowDate: scheduledTime }));
    }

    ctx.waitUntil(
      Promise.allSettled(jobs).then((results) => {
        for (const r of results) {
          if (r.status === "fulfilled") {
            console.log(JSON.stringify({ ok: true, ...r.value, message: undefined }));
          } else {
            console.error(JSON.stringify({ ok: false, error: String(r.reason) }));
          }
        }
      })
    );
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return Response.json({ ok: true, service: "usd-red-news-and-gold-worker" });
    }

    if (url.pathname === "/run") {
      if (!isAuthorized(request, url, env)) {
        return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
      }
      const target = url.searchParams.get("target") || "both";
      const dryRun = url.searchParams.get("dry_run") !== "false";
      const testDate = url.searchParams.get("test_date") || null;

      try {
        const results = [];
        if (target === "gold" || target === "both") {
          results.push(await runGoldPriceCheck(env, { dryRun }));
        }
        if (target === "news" || target === "both") {
          results.push(await runUsdNewsCheck(env, { dryRun, testDate }));
        }
        return Response.json({ ok: true, dryRun, results });
      } catch (err) {
        return Response.json({ ok: false, error: String(err) }, { status: 500 });
      }
    }

    return new Response("Not found", { status: 404 });
  },
};

export { runUsdNewsCheck, runGoldPriceCheck, inferSessionLabel, getVnParts };
