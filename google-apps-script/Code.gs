/**
 * Google Apps Script: Báo giá vàng XAU/USD mỗi 30 phút (07:00–23:59 VN) + Tin đỏ USD (07:00 VN & nhắc trước 30 phút)
 * Chạy 100% miễn phí trên máy chủ Google — không phụ thuộc cron GitHub Actions.
 *
 * Cài đặt nhanh:
 * 1. Vào Project Settings -> Script Properties, thêm 2 biến:
 *      - TELEGRAM_BOT_TOKEN
 *      - TELEGRAM_CHAT_ID
 *    (Tuỳ chọn: EXCLUDE_KEYWORDS = "Crude Oil", LOOKAHEAD_HOURS = "24")
 * 2. Chọn hàm testDryRun() -> Run để kiểm tra (không gửi Telegram).
 * 3. Chọn hàm setupTriggers() -> Run để tự tạo lịch chạy T2–T6 (07:00–23:59 giờ VN).
 */

var VN_TZ = "Asia/Ho_Chi_Minh";
var TRADINGVIEW_SCAN_URL = "https://scanner.tradingview.com/cfd/scan";
var GOLD_API_URL = "https://api.gold-api.com/price/XAU";
var CURRENCY_API_FALLBACK_URL =
  "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/xau.json";
var PRE_NEWS_WINDOW_MS = 31 * 60 * 1000; // Cửa sổ nhắc trước 30 phút (bù sai số trigger 5 phút)

var WEEKDAYS_VI = {
  Mon: "Thứ Hai",
  Tue: "Thứ Ba",
  Wed: "Thứ Tư",
  Thu: "Thứ Năm",
  Fri: "Thứ Sáu",
  Sat: "Thứ Bảy",
  Sun: "Chủ Nhật",
};

var ALWAYS_HIGH_KEYWORDS = [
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

// =============================================================================
// Entry points (chạy thủ công hoặc qua Trigger)
// =============================================================================

/**
 * Chạy tự động theo lịch (mỗi 5 phút) và chống gửi trùng theo khung 30 phút / theo ngày.
 * - Giá vàng XAU/USD: gửi mỗi 30 phút từ 07:00 đến 23:59 giờ VN (Thứ 2 – Thứ 6).
 * - Tin đỏ USD: gửi tổng hợp 1 lần mỗi sáng lúc 07:00 giờ VN (kể cả khi không có tin đỏ)
 *   và gửi thông báo ngắn gọn trước mỗi tin đỏ 30 phút.
 */
function runScheduled() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    Logger.log("Another scheduled execution is already running, skipping.");
    return;
  }

  try {
    var now = new Date();
    var dayShort = Utilities.formatDate(now, VN_TZ, "E"); // Mon..Sun
    var hourVn = Number(Utilities.formatDate(now, VN_TZ, "H"));
    var minuteVn = Number(Utilities.formatDate(now, VN_TZ, "m"));
    var dateKey = Utilities.formatDate(now, VN_TZ, "yyyy-MM-dd");
    var slotMinute = minuteVn < 30 ? "00" : "30";
    var goldSlotKey = dateKey + "-" + String(hourVn).padStart(2, "0") + "-" + slotMinute;
    var isWeekday = dayShort !== "Sat" && dayShort !== "Sun";
    var isActiveHours = isWeekday && hourVn >= 7 && hourVn <= 23;

    var props = PropertiesService.getScriptProperties();

    if (isActiveHours) {
      // 1. Báo giá vàng mỗi 30 phút (chống gửi trùng cùng khung :00 hoặc :30)
      if (props.getProperty("LAST_GOLD_SLOT") !== goldSlotKey) {
        try {
          var goldResult = runGoldPriceCheck_(false, now);
          props.setProperty("LAST_GOLD_SLOT", goldSlotKey);
          Logger.log("Gold OK (" + goldSlotKey + "): " + JSON.stringify(goldResult));
        } catch (err) {
          Logger.log("Gold ERROR: " + err);
        }
      } else {
        Logger.log("Gold already sent for slot " + goldSlotKey + ", skipping duplicate.");
      }

      // 2. Kiểm tra tin đỏ USD đúng 1 lần mỗi sáng ở khung 07:00 VN
      if (hourVn === 7 && props.getProperty("LAST_USD_NEWS_DATE") !== dateKey) {
        try {
          var newsResult = runUsdNewsCheck_(false, null, now);
          props.setProperty("LAST_USD_NEWS_DATE", dateKey);
          Logger.log("USD News OK: " + JSON.stringify(newsResult));
        } catch (err) {
          Logger.log("USD News ERROR: " + err);
        }
      }
    } else {
      Logger.log("Outside active weekday hours (" + dayShort + " " + hourVn + "h VN), checking cached pre-news alerts only.");
    }

    // 3. Nhắc tin đỏ trước 30 phút (chạy cả ban đêm nếu đã cache sẵn tin Fed lúc 02:00 sáng)
    try {
      var preResult = runPreNewsAlerts_(false, now, isActiveHours);
      if (preResult.sentCount > 0) {
        Logger.log("Pre-news alert OK: " + JSON.stringify(preResult));
      }
    } catch (err) {
      Logger.log("Pre-news alert ERROR: " + err);
    }
  } finally {
    lock.releaseLock();
  }
}

/**
 * Chạy thử cả giá vàng, tin đỏ USD và mẫu nhắc trước 30 phút — KHÔNG gửi Telegram.
 */
function testDryRun() {
  var gold = runGoldPriceCheck_(true, new Date());
  Logger.log("=== GOLD PREVIEW ===\n" + gold.message);

  var news = runUsdNewsCheck_(true, "2026-12-30", new Date());
  Logger.log("=== USD NEWS PREVIEW (2026-12-30) ===\n" + news.message);

  var noNews = runUsdNewsCheck_(true, "2026-12-27", new Date());
  Logger.log("=== USD NEWS PREVIEW (2026-12-27 - NO RED NEWS) ===\n" + noNews.message);

  var sampleEvent = [{ timeMs: new Date("2026-12-30T14:45:00.000Z").getTime(), title: "Chicago PMI" }];
  Logger.log(
    "=== PRE-NEWS 30M PREVIEW ===\n" +
      buildPreNewsAlertMessage_(
        sampleEvent,
        new Date(sampleEvent[0].timeMs),
        new Date(sampleEvent[0].timeMs - 30 * 60000)
      )
  );
  Logger.log(
    "=== PRE-NEWS 10M PREVIEW ===\n" +
      buildPreNewsAlertMessage_(
        sampleEvent,
        new Date(sampleEvent[0].timeMs),
        new Date(sampleEvent[0].timeMs - 10 * 60000)
      )
  );
}

/**
 * Gửi thử ngay giá vàng thật về Telegram để kiểm tra token & chat ID.
 */
function testSendGoldNow() {
  var gold = runGoldPriceCheck_(false, new Date());
  Logger.log("Sent gold test: " + JSON.stringify(gold));
}

/**
 * Gửi thử ngay thông báo tin đỏ USD hôm nay về Telegram (kể cả khi không có tin đỏ).
 */
function testSendUsdNewsNow() {
  var news = runUsdNewsCheck_(false, null, new Date());
  Logger.log("Sent USD news test: " + JSON.stringify(news));
}

/**
 * Cài đặt lại Trigger tự động (chạy 1 lần duy nhất sau khi cập nhật code).
 * Dùng 1 trigger chạy mỗi 5 phút (vì Apps Script giới hạn tối đa 20 trigger/script)
 * kết hợp chống gửi trùng để gửi đều mỗi 30 phút (07:00–23:59 giờ VN).
 */
function setupTriggers() {
  var existing = ScriptApp.getProjectTriggers();
  for (var i = 0; i < existing.length; i++) {
    if (existing[i].getHandlerFunction() === "runScheduled") {
      ScriptApp.deleteTrigger(existing[i]);
    }
  }

  ScriptApp.newTrigger("runScheduled")
    .timeBased()
    .everyMinutes(5)
    .create();
  Logger.log("Created 5-minute trigger for 30-minute gold alerts (07:00–23:59 VN) and 07:00 USD news.");
}

/**
 * Xoá toàn bộ Trigger tự động của bot nếu muốn tạm dừng.
 */
function removeTriggers() {
  var existing = ScriptApp.getProjectTriggers();
  var removed = 0;
  for (var i = 0; i < existing.length; i++) {
    if (existing[i].getHandlerFunction() === "runScheduled") {
      ScriptApp.deleteTrigger(existing[i]);
      removed++;
    }
  }
  Logger.log("Removed " + removed + " trigger(s).");
}

// =============================================================================
// Helpers
// =============================================================================

function escapeHtml_(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getWeekdayVi_(date) {
  var dayShort = Utilities.formatDate(date, VN_TZ, "E");
  return WEEKDAYS_VI[dayShort] || dayShort;
}

function formatVnDateTime_(date) {
  var hhmm = Utilities.formatDate(date, VN_TZ, "HH:mm");
  var dmy = Utilities.formatDate(date, VN_TZ, "dd/MM/yyyy");
  return hhmm + " · " + getWeekdayVi_(date) + ", " + dmy;
}

function formatGoldTimeLine_(date) {
  var hhmm = Utilities.formatDate(date, VN_TZ, "HH:mm");
  var dayShort = Utilities.formatDate(date, VN_TZ, "E");
  var dmy = Utilities.formatDate(date, VN_TZ, "dd/MM/yyyy");
  return hhmm + "  ·  " + dayShort + ", " + dmy;
}

function fetchJsonWithRetry_(url, retries, options) {
  var maxRetries = retries === undefined ? 2 : retries;
  var opts = options || {};
  var fetchParams = {
    method: opts.method || "get",
    muteHttpExceptions: true,
    headers: opts.headers || {
      "User-Agent": "xauusd-usd-alert-gas/1.0",
      Accept: "application/json",
    },
  };
  if (opts.contentType) {
    fetchParams.contentType = opts.contentType;
  }
  if (opts.payload !== undefined) {
    fetchParams.payload = opts.payload;
  }

  var lastErr = null;
  for (var attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      var resp = UrlFetchApp.fetch(url, fetchParams);
      var code = resp.getResponseCode();
      if (code < 200 || code >= 300) {
        throw new Error("HTTP " + code + " from " + url);
      }
      return JSON.parse(resp.getContentText());
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        Utilities.sleep(1500 * (attempt + 1));
      }
    }
  }
  throw lastErr;
}

function getTelegramConfig_() {
  var props = PropertiesService.getScriptProperties();
  var token = (props.getProperty("TELEGRAM_BOT_TOKEN") || "").trim();
  var chatId = (props.getProperty("TELEGRAM_CHAT_ID") || "").trim();
  if (!token || !chatId) {
    throw new Error("Missing TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID in Script Properties");
  }
  return { token: token, chatId: chatId };
}

function sendTelegramMessage_(text) {
  var cfg = getTelegramConfig_();
  var url = "https://api.telegram.org/bot" + cfg.token + "/sendMessage";
  var resp = UrlFetchApp.fetch(url, {
    method: "post",
    contentType: "application/json",
    muteHttpExceptions: true,
    payload: JSON.stringify({
      chat_id: cfg.chatId,
      text: text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    }),
  });
  var code = resp.getResponseCode();
  var body = JSON.parse(resp.getContentText());
  if (code < 200 || code >= 300 || !body.ok) {
    throw new Error("Telegram API error (" + code + "): " + JSON.stringify(body));
  }
}

function sendTelegramRichMessage_(richMessage, fallbackHtmlText) {
  var cfg = getTelegramConfig_();
  var url = "https://api.telegram.org/bot" + cfg.token + "/sendRichMessage";
  var resp = UrlFetchApp.fetch(url, {
    method: "post",
    contentType: "application/json",
    muteHttpExceptions: true,
    payload: JSON.stringify({
      chat_id: cfg.chatId,
      rich_message: richMessage,
    }),
  });
  var code = resp.getResponseCode();
  var rawText = resp.getContentText();
  var body = null;
  try {
    body = JSON.parse(rawText);
  } catch (err) {
    body = null;
  }

  if (code >= 200 && code < 300 && body && body.ok) {
    return;
  }

  // Fallback to classic sendMessage only on definite 4xx rejection (never on 429/5xx)
  if (code >= 400 && code < 500 && code !== 429 && fallbackHtmlText) {
    Logger.log("sendRichMessage rejected (" + code + "), falling back to sendMessage: " + rawText);
    sendTelegramMessage_(fallbackHtmlText);
    return;
  }

  throw new Error("Telegram sendRichMessage error (" + code + "): " + rawText);
}

// =============================================================================
// XAU/USD Gold Price
// =============================================================================

function inferSessionLabel_(date) {
  var hour = Number(Utilities.formatDate(date, VN_TZ, "H"));
  if (hour >= 7 && hour < 14) return "Phiên Á";
  if (hour >= 14 && hour < 19) return "Phiên Âu";
  if (hour >= 19 && hour <= 23) return "Phiên Mỹ";
  return "Ngoài khung phiên";
}

function fetchGoldFromTradingView_(nowDate) {
  var tickers = ["OANDA:XAUUSD", "TVC:GOLD", "FX_IDC:XAUUSD"];
  var payload = {
    symbols: { tickers: tickers },
    columns: ["name", "close", "change", "change_abs", "low", "high", "time"],
  };
  var data = fetchJsonWithRetry_(TRADINGVIEW_SCAN_URL, 2, {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify(payload),
  });

  var rows = data && Array.isArray(data.data) ? data.data : [];
  var bySymbol = {};
  for (var i = 0; i < rows.length; i++) {
    if (rows[i] && rows[i].s && Array.isArray(rows[i].d)) {
      bySymbol[rows[i].s] = rows[i].d;
    }
  }

  for (var j = 0; j < tickers.length; j++) {
    var ticker = tickers[j];
    var cols = bySymbol[ticker];
    if (!cols) continue;

    var price = Number(cols[1]);
    if (!isFinite(price) || price <= 0) continue;

    var changePct = cols[2] !== null && cols[2] !== undefined ? Number(cols[2]) : null;
    var changeAbs = cols[3] !== null && cols[3] !== undefined ? Number(cols[3]) : null;
    var low = cols[4] !== null && cols[4] !== undefined ? Number(cols[4]) : null;
    var high = cols[5] !== null && cols[5] !== undefined ? Number(cols[5]) : null;
    var barTime = cols[6] !== null && cols[6] !== undefined ? Number(cols[6]) : null;

    if (changeAbs !== null && !isFinite(changeAbs)) changeAbs = null;
    if (changePct !== null && !isFinite(changePct)) changePct = null;
    if (low !== null && (!isFinite(low) || low <= 0)) low = null;
    if (high !== null && (!isFinite(high) || high <= 0)) high = null;

    var prevClose = changeAbs !== null ? price - changeAbs : null;
    if (changePct === null && changeAbs !== null && prevClose > 0) {
      changePct = (changeAbs / prevClose) * 100;
    }

    return {
      price: price,
      changeAbs: changeAbs,
      changePct: changePct,
      low: low,
      high: high,
      prevClose: prevClose !== null && isFinite(prevClose) && prevClose > 0 ? prevClose : null,
      barTime: barTime !== null && isFinite(barTime) && barTime > 0 ? barTime : null,
      updatedLabel: formatGoldTimeLine_(nowDate || new Date()),
      source: "tradingview (" + ticker + ")",
    };
  }

  throw new Error("No valid XAU/USD quote in TradingView response");
}

function fetchGoldFromGoldApi_() {
  var data = fetchJsonWithRetry_(GOLD_API_URL, 2);
  var price = Number(data && data.price);
  if (!isFinite(price) || price <= 0) {
    throw new Error("Invalid price in gold-api.com response: " + JSON.stringify(data));
  }
  var updated = data.updatedAt ? new Date(data.updatedAt) : new Date();
  return {
    price: price,
    changeAbs: null,
    changePct: null,
    low: null,
    high: null,
    prevClose: null,
    barTime: null,
    updatedLabel: formatGoldTimeLine_(updated),
    source: "gold-api.com",
  };
}

function fetchGoldFromCurrencyApi_() {
  var data = fetchJsonWithRetry_(CURRENCY_API_FALLBACK_URL, 2);
  var price = Number(data && data.xau && data.xau.usd);
  if (!isFinite(price) || price <= 0) {
    throw new Error("Invalid xau.usd in currency-api response: " + JSON.stringify(data));
  }
  var rawDate = String((data && data.date) || "").trim();
  var updatedLabel;
  if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
    var parts = rawDate.split("-");
    updatedLabel = parts[2] + "/" + parts[1] + "/" + parts[0] + " (fallback)";
  } else {
    updatedLabel = formatGoldTimeLine_(new Date()) + " (fallback)";
  }
  return {
    price: price,
    changeAbs: null,
    changePct: null,
    low: null,
    high: null,
    prevClose: null,
    barTime: null,
    updatedLabel: updatedLabel,
    source: "currency-api (jsDelivr)",
  };
}

function saveGoldDailyRef_(prevClose, barTime, low, high, nowDate) {
  if (!isFinite(prevClose) || prevClose <= 0) return;
  var props = PropertiesService.getScriptProperties();
  props.setProperty(
    "GOLD_DAILY_REF",
    JSON.stringify({
      prevClose: prevClose,
      barTime: barTime || null,
      low: low !== null && isFinite(low) && low > 0 ? low : null,
      high: high !== null && isFinite(high) && high > 0 ? high : null,
      savedAtMs: (nowDate || new Date()).getTime(),
    })
  );
}

function applyCachedGoldDailyStats_(quote, nowDate, dryRun) {
  var needsChange = quote.changeAbs === null || quote.changeAbs === undefined;
  var needsRange = quote.low === null || quote.high === null;
  if (!needsChange && !needsRange) return;

  var props = PropertiesService.getScriptProperties();
  var raw = props.getProperty("GOLD_DAILY_REF");
  if (!raw) return;

  try {
    var ref = JSON.parse(raw);
    var nowMs = (nowDate || new Date()).getTime();
    var maxAgeMs = 24 * 3600000;
    if (!ref || !isFinite(ref.prevClose) || ref.prevClose <= 0) return;
    if (!isFinite(ref.savedAtMs) || nowMs - ref.savedAtMs >= maxAgeMs || nowMs < ref.savedAtMs) return;
    if (ref.barTime && isFinite(ref.barTime) && nowMs / 1000 - ref.barTime >= 24 * 3600) return;

    if (needsChange) {
      quote.changeAbs = quote.price - ref.prevClose;
      quote.changePct = (quote.changeAbs / ref.prevClose) * 100;
    }

    var rangeUpdated = false;
    if (quote.low === null && ref.low !== null && isFinite(ref.low) && ref.low > 0) {
      quote.low = Math.min(ref.low, quote.price);
      if (quote.low < ref.low) {
        ref.low = quote.low;
        rangeUpdated = true;
      }
    }
    if (quote.high === null && ref.high !== null && isFinite(ref.high) && ref.high > 0) {
      quote.high = Math.max(ref.high, quote.price);
      if (quote.high > ref.high) {
        ref.high = quote.high;
        rangeUpdated = true;
      }
    }
    if (rangeUpdated && !dryRun) {
      props.setProperty("GOLD_DAILY_REF", JSON.stringify(ref));
    }
  } catch (err) {
    // Ignore malformed cached reference
  }
}

function formatGoldPriceValue_(value) {
  return Number(value).toFixed(2);
}

function formatGoldChangeParts_(changeAbs, changePct) {
  if (changeAbs === null || changeAbs === undefined || !isFinite(changeAbs)) {
    return null;
  }
  var roundedUsd = Math.round(changeAbs * 100) / 100;
  if (roundedUsd === 0) roundedUsd = 0;
  var sign = roundedUsd > 0 ? "+" : roundedUsd < 0 ? "-" : "";
  var absNum = String(Number(Math.abs(roundedUsd).toFixed(2)));
  var usdText = sign + absNum;

  var pctText = null;
  if (changePct !== null && changePct !== undefined && isFinite(changePct)) {
    var roundedPct = Math.round(changePct * 100) / 100;
    if (roundedPct === 0) roundedPct = 0;
    var pctSign = roundedPct > 0 ? "+" : roundedPct < 0 ? "-" : "";
    pctText = "(" + pctSign + Math.abs(roundedPct).toFixed(2) + "%)";
  }
  return { usdText: usdText, pctText: pctText };
}

function runGoldPriceCheck_(dryRun, nowDate) {
  var now = nowDate || new Date();
  var quote = null;
  var errors = [];

  try {
    quote = fetchGoldFromTradingView_(now);
  } catch (err) {
    errors.push("tradingview: " + err.message);
  }

  if (!quote) {
    try {
      quote = fetchGoldFromGoldApi_();
    } catch (err) {
      errors.push("gold-api.com: " + err.message);
    }
  }

  if (!quote) {
    try {
      quote = fetchGoldFromCurrencyApi_();
    } catch (err) {
      errors.push("currency-api: " + err.message);
    }
  }

  if (!quote) {
    throw new Error("All gold sources failed: " + errors.join(" | "));
  }

  if (quote.prevClose !== null && !dryRun) {
    saveGoldDailyRef_(quote.prevClose, quote.barTime, quote.low, quote.high, now);
  }
  applyCachedGoldDailyStats_(quote, now, dryRun);

  var sessionLabel = inferSessionLabel_(now);
  var priceText = formatGoldPriceValue_(quote.price);
  var changeParts = formatGoldChangeParts_(quote.changeAbs, quote.changePct);
  var hasRange =
    quote.low !== null && isFinite(quote.low) && quote.high !== null && isFinite(quote.high);
  var lowText = hasRange ? formatGoldPriceValue_(quote.low) : null;
  var highText = hasRange ? formatGoldPriceValue_(quote.high) : null;

  var lineParts = ["<b>" + escapeHtml_(priceText) + "</b>"];
  var topRichParts = [{ type: "bold", text: priceText }];
  if (changeParts) {
    lineParts.push("<b>" + escapeHtml_(changeParts.usdText) + "</b>");
    topRichParts.push("  ·  ");
    topRichParts.push({ type: "bold", text: changeParts.usdText });
    if (changeParts.pctText) {
      lineParts.push("<b>" + escapeHtml_(changeParts.pctText) + "</b>");
      topRichParts.push("  ·  ");
      topRichParts.push({ type: "bold", text: changeParts.pctText });
    }
  }
  lineParts.push(escapeHtml_(sessionLabel));
  topRichParts.push("  ·  " + sessionLabel);

  var messageLines = [lineParts.join("  ·  ")];
  var footerRichParts = [];
  if (hasRange) {
    messageLines.push("L: " + escapeHtml_(lowText) + "   H: " + escapeHtml_(highText));
    footerRichParts.push("L: " + lowText + "   H: " + highText + "\n");
  }
  messageLines.push("<code>" + escapeHtml_(quote.updatedLabel) + "</code>");
  footerRichParts.push({ type: "code", text: quote.updatedLabel });

  var message = messageLines.join("\n");
  var richMessage = {
    skip_entity_detection: true,
    blocks: [
      { type: "paragraph", text: topRichParts },
      { type: "footer", text: footerRichParts },
    ],
  };

  if (!dryRun) {
    sendTelegramRichMessage_(richMessage, message);
  }

  return {
    source: quote.source,
    price: quote.price,
    changeAbs: quote.changeAbs,
    changePct: quote.changePct,
    low: quote.low,
    high: quote.high,
    session: sessionLabel,
    sent: !dryRun,
    message: message,
    richMessage: richMessage,
  };
}

// =============================================================================
// USD Red News
// =============================================================================

function formatBiquoteValue_(value, unit, multiplier) {
  if (value === null || value === undefined || value === "") return "—";
  var numStr = typeof value === "number" ? String(Number(value.toPrecision(12))) : String(value);
  var suffixMap = { thousands: "K", millions: "M", billions: "B", trillions: "T" };
  var multSuffix = suffixMap[String(multiplier || "").toLowerCase()] || "";
  var unitLower = String(unit || "").toLowerCase();
  if (unitLower === "percent" || unitLower === "%") return numStr + "%";
  if (unitLower === "currency") return "$" + numStr + multSuffix;
  if (multSuffix) return numStr + multSuffix;
  return numStr;
}

function fetchNewsFromBiquote_(startUtc, endUtc) {
  var dateFrom = Utilities.formatDate(new Date(startUtc.getTime() - 86400000), "UTC", "yyyy-MM-dd");
  var dateTo = Utilities.formatDate(new Date(endUtc.getTime() + 86400000), "UTC", "yyyy-MM-dd");
  var url = "https://biquote.io/api/calendar?countries=US&from=" + dateFrom + "&to=" + dateTo;
  var rows = fetchJsonWithRetry_(url, 2);
  if (!Array.isArray(rows)) {
    throw new Error("biquote.io unexpected payload");
  }
  var events = [];
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (String(row.currency || "").toUpperCase() !== "USD" || !row.time) continue;
    var prevRaw =
      row.revisedPrevious !== null && row.revisedPrevious !== undefined
        ? row.revisedPrevious
        : row.previous;
    events.push({
      timeUtc: new Date(row.time),
      title: String(row.name || "").trim(),
      impact: String(row.importance || "").toLowerCase(),
      forecast: formatBiquoteValue_(row.forecast, row.unit, row.multiplier),
      previous: formatBiquoteValue_(prevRaw, row.unit, row.multiplier),
      timeMode: String(row.timeMode || "exact").toLowerCase(),
      source: "biquote.io",
    });
  }
  return events;
}

function fetchNewsFromShowMyTrades_(days) {
  var safeDays = Math.max(1, Math.min(days, 30));
  var url = "https://showmytrades.com/api/public/calendar/v1?currency=USD&impact=all&days=" + safeDays;
  var payload = fetchJsonWithRetry_(url, 2);
  var rows = payload && Array.isArray(payload.events) ? payload.events : [];
  var events = [];
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (String(row.currency || "").toUpperCase() !== "USD" || !row.time) continue;
    events.push({
      timeUtc: new Date(row.time),
      title: String(row.title || "").trim(),
      impact: String(row.impact || "").toLowerCase(),
      forecast: row.forecast || "—",
      previous: row.previous || "—",
      timeMode: String(row.status || "").toLowerCase() === "tentative" ? "tentative" : "exact",
      source: "showmytrades.com",
    });
  }
  return events;
}

function collectRedUsdEvents_(startUtc, endUtc, lookaheadHours) {
  var props = PropertiesService.getScriptProperties();
  var excludeRaw = props.getProperty("EXCLUDE_KEYWORDS");
  if (excludeRaw === null) excludeRaw = "Crude Oil";
  var excludeKeywords = excludeRaw
    .split(",")
    .map(function (s) {
      return s.trim().toLowerCase();
    })
    .filter(Boolean);

  var events = [];
  var sourceUsed = "";
  var errors = [];

  try {
    events = fetchNewsFromBiquote_(startUtc, endUtc);
    sourceUsed = "biquote.io";
  } catch (err) {
    errors.push("biquote.io: " + err.message);
  }

  if (!sourceUsed) {
    try {
      events = fetchNewsFromShowMyTrades_(Math.max(2, Math.floor(lookaheadHours / 24) + 2));
      sourceUsed = "showmytrades.com";
    } catch (err) {
      errors.push("showmytrades.com: " + err.message);
    }
  }

  if (!sourceUsed) {
    throw new Error("All calendar sources failed: " + errors.join(" | "));
  }

  var selectedMap = {};
  var startMs = startUtc.getTime();
  var endMs = endUtc.getTime();

  for (var i = 0; i < events.length; i++) {
    var ev = events[i];
    var ms = ev.timeUtc.getTime();
    if (isNaN(ms) || ms < startMs || ms >= endMs) continue;
    var titleL = ev.title.toLowerCase();
    var excluded = excludeKeywords.some(function (kw) {
      return titleL.indexOf(kw) !== -1;
    });
    if (excluded) continue;

    var promoted = false;
    var include = ev.impact === "high";
    if (!include && (ev.impact === "medium" || ev.impact === "low")) {
      if (
        ALWAYS_HIGH_KEYWORDS.some(function (kw) {
          return titleL.indexOf(kw) !== -1;
        })
      ) {
        include = true;
        promoted = true;
      }
    }
    if (!include) continue;

    var key = titleL + "|" + ev.timeUtc.toISOString();
    if (!selectedMap[key]) {
      selectedMap[key] = {
        timeUtc: ev.timeUtc,
        title: ev.title,
        forecast: ev.forecast,
        previous: ev.previous,
        timeMode: ev.timeMode,
        promoted: promoted,
      };
    }
  }

  var selected = Object.keys(selectedMap)
    .map(function (k) {
      return selectedMap[k];
    })
    .sort(function (a, b) {
      return a.timeUtc.getTime() - b.timeUtc.getTime() || a.title.localeCompare(b.title);
    });

  return { sourceUsed: sourceUsed, selected: selected };
}

function saveUpcomingRedEvents_(selected, dateKey) {
  var props = PropertiesService.getScriptProperties();
  var compact = [];
  for (var i = 0; i < selected.length; i++) {
    if (selected[i].timeMode !== "exact") continue;
    compact.push({
      timeMs: selected[i].timeUtc.getTime(),
      title: selected[i].title,
    });
  }
  props.setProperty("UPCOMING_RED_EVENTS", JSON.stringify(compact));
  props.setProperty("UPCOMING_RED_EVENTS_FETCHED_DATE", dateKey);
}

function parseJsonArrayProp_(raw) {
  if (!raw) return [];
  try {
    var parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

function buildPreNewsAlertMessage_(eventsAtTime, eventDate, nowDate) {
  var hhmm = Utilities.formatDate(eventDate, VN_TZ, "HH:mm");
  var nowMs = (nowDate || new Date()).getTime();
  var diffMs = eventDate.getTime() - nowMs;

  var leadText;
  if (diffMs <= 0) {
    leadText = "Đã đến giờ ra tin đỏ";
  } else if (diffMs < 60000) {
    leadText = "Còn dưới 1 phút nữa có tin đỏ";
  } else {
    var minutesLeft = Math.round(diffMs / 60000);
    leadText = "Còn " + minutesLeft + " phút nữa có tin đỏ";
  }

  var lines = ["⏰ <b>" + leadText + "</b> (" + hhmm + " giờ VN)"];
  for (var i = 0; i < eventsAtTime.length; i++) {
    lines.push("• <b>" + escapeHtml_(eventsAtTime[i].title) + "</b>");
  }
  return lines.join("\n");
}

function runPreNewsAlerts_(dryRun, nowDate, canRefreshCache) {
  var props = PropertiesService.getScriptProperties();
  var now = nowDate || new Date();
  var nowMs = now.getTime();
  var dateKey = Utilities.formatDate(now, VN_TZ, "yyyy-MM-dd");

  // Nếu bot mới được cài/cập nhật giữa ngày (sau 07:00 sáng), tải cache 1 lần để nhắc trước 30 phút trong ngày
  if (canRefreshCache && props.getProperty("UPCOMING_RED_EVENTS_FETCHED_DATE") !== dateKey) {
    var lookaheadHours = Math.max(1, Number(props.getProperty("LOOKAHEAD_HOURS") || "24"));
    var endUtc = new Date(nowMs + lookaheadHours * 3600000);
    var fetched = collectRedUsdEvents_(now, endUtc, lookaheadHours);
    saveUpcomingRedEvents_(fetched.selected, dateKey);
  }

  var cachedEvents = parseJsonArrayProp_(props.getProperty("UPCOMING_RED_EVENTS"));
  var sentTimestamps = parseJsonArrayProp_(props.getProperty("SENT_PRE_NEWS_TIMESTAMPS"));

  var activeEvents = [];
  for (var i = 0; i < cachedEvents.length; i++) {
    var item = cachedEvents[i];
    if (item && typeof item.timeMs === "number" && item.timeMs > nowMs) {
      activeEvents.push(item);
    }
  }
  if (activeEvents.length !== cachedEvents.length) {
    props.setProperty("UPCOMING_RED_EVENTS", JSON.stringify(activeEvents));
  }

  var recentSent = [];
  var sentMap = {};
  for (var j = 0; j < sentTimestamps.length; j++) {
    var ts = Number(sentTimestamps[j]);
    if (!isNaN(ts) && ts > nowMs - 2 * 3600000) {
      recentSent.push(ts);
      sentMap[String(ts)] = true;
    }
  }
  if (recentSent.length !== sentTimestamps.length) {
    props.setProperty("SENT_PRE_NEWS_TIMESTAMPS", JSON.stringify(recentSent));
  }

  var grouped = {};
  for (var k = 0; k < activeEvents.length; k++) {
    var ev = activeEvents[k];
    var diffMs = ev.timeMs - nowMs;
    if (diffMs > 0 && diffMs <= PRE_NEWS_WINDOW_MS && !sentMap[String(ev.timeMs)]) {
      var tsKey = String(ev.timeMs);
      if (!grouped[tsKey]) grouped[tsKey] = [];
      grouped[tsKey].push(ev);
    }
  }

  var dueTimestamps = Object.keys(grouped).sort(function (a, b) {
    return Number(a) - Number(b);
  });

  var messages = [];
  var sentCount = 0;

  for (var m = 0; m < dueTimestamps.length; m++) {
    var dueKey = dueTimestamps[m];
    var dueMs = Number(dueKey);
    var msg = buildPreNewsAlertMessage_(grouped[dueKey], new Date(dueMs), now);
    messages.push(msg);

    if (!dryRun) {
      sendTelegramMessage_(msg);
      recentSent.push(dueMs);
      sentMap[dueKey] = true;
      props.setProperty("SENT_PRE_NEWS_TIMESTAMPS", JSON.stringify(recentSent));
      sentCount++;
    }
  }

  return { sentCount: sentCount, messages: messages };
}

function runUsdNewsCheck_(dryRun, testDateStr, nowDate) {
  var props = PropertiesService.getScriptProperties();
  var lookaheadHours = Math.max(1, Number(props.getProperty("LOOKAHEAD_HOURS") || "24"));

  var startUtc;
  if (testDateStr) {
    startUtc = new Date(testDateStr + "T00:00:00.000Z"); // 07:00 ICT
  } else {
    startUtc = new Date((nowDate || new Date()).getTime());
    startUtc.setUTCMinutes(0, 0, 0);
  }
  var endUtc = new Date(startUtc.getTime() + lookaheadHours * 3600000);

  var collected = collectRedUsdEvents_(startUtc, endUtc, lookaheadHours);
  var sourceUsed = collected.sourceUsed;
  var selected = collected.selected;

  if (!dryRun && !testDateStr) {
    var cacheDateKey = Utilities.formatDate(nowDate || new Date(), VN_TZ, "yyyy-MM-dd");
    saveUpcomingRedEvents_(selected, cacheDateKey);
  }

  var windowLine =
    "🗓 Khung theo dõi: <code>" +
    Utilities.formatDate(startUtc, VN_TZ, "HH:mm dd/MM") +
    "</code> → <code>" +
    Utilities.formatDate(endUtc, VN_TZ, "HH:mm dd/MM/yyyy") +
    "</code> (giờ VN)";

  if (selected.length === 0) {
    var noNewsMessage = [
      "🟢 <b>Ngày hôm nay không có tin đỏ USD</b>",
      windowLine,
    ].join("\n");
    if (!dryRun) {
      sendTelegramMessage_(noNewsMessage);
    }
    return { source: sourceUsed, count: 0, sent: !dryRun, message: noNewsMessage };
  }

  var lines = [
    "🔴 <b>CẢNH BÁO TIN ĐỎ USD (" + selected.length + " sự kiện)</b>",
    windowLine,
    "",
  ];

  for (var j = 0; j < selected.length; j++) {
    var item = selected[j];
    var timeVn = formatVnDateTime_(item.timeUtc);
    if (item.timeMode !== "exact") {
      timeVn = "Chưa chốt giờ (" + Utilities.formatDate(item.timeUtc, VN_TZ, "dd/MM/yyyy") + ")";
    }
    var tag = item.promoted ? " <i>(ưu tiên Fed/vĩ mô)</i>" : "";
    lines.push("<b>" + (j + 1) + ". " + escapeHtml_(item.title) + "</b>" + tag);
    lines.push("   ⏰ <b>" + timeVn + "</b>");
    lines.push(
      "   📊 Dự báo: <b>" +
        escapeHtml_(item.forecast) +
        "</b> | Kỳ trước: <b>" +
        escapeHtml_(item.previous) +
        "</b>"
    );
    lines.push("");
  }

  var message = lines.join("\n").trim();
  if (!dryRun) {
    sendTelegramMessage_(message);
  }
  return { source: sourceUsed, count: selected.length, sent: !dryRun, message: message };
}
