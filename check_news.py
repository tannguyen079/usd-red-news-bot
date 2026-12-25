#!/usr/bin/env python3
"""Check economic calendar for high-impact (red) USD news and alert via Telegram.

Uses Python standard library only (no pip dependencies needed).
Primary source : biquote.io keyless JSON API
Fallback source: showmytrades.com keyless JSON API
"""

from __future__ import annotations

import argparse
import html
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

VN_TZ = ZoneInfo("Asia/Ho_Chi_Minh")
US_ET_TZ = ZoneInfo("America/New_York")

WEEKDAYS_VI = {
    0: "Thứ Hai",
    1: "Thứ Ba",
    2: "Thứ Tư",
    3: "Thứ Năm",
    4: "Thứ Sáu",
    5: "Thứ Bảy",
    6: "Chủ Nhật",
}

# Events that must always be treated as red (high impact) even if an API tags them "medium"
ALWAYS_HIGH_KEYWORDS = (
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
)


def http_get_json(url: str, timeout: int = 20) -> Any:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "usd-red-news-alert/1.0 (+github-actions)",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def parse_iso_utc(raw: str) -> datetime:
    text = raw.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    dt = datetime.fromisoformat(text)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def format_biquote_value(value: Any, unit: str | None, multiplier: str | None) -> str:
    if value is None or value == "":
        return "—"
    if isinstance(value, (int, float)):
        num_str = f"{value:g}"
    else:
        num_str = str(value)

    suffix_map = {
        "thousands": "K",
        "millions": "M",
        "billions": "B",
        "trillions": "T",
    }
    mult_suffix = suffix_map.get((multiplier or "").lower(), "")
    unit_lower = (unit or "").lower()
    if unit_lower in ("percent", "%"):
        return f"{num_str}%"
    if unit_lower == "currency":
        return f"${num_str}{mult_suffix}"
    if mult_suffix:
        return f"{num_str}{mult_suffix}"
    return num_str


def fetch_from_biquote(start_utc: datetime, end_utc: datetime) -> list[dict[str, Any]]:
    date_from = (start_utc - timedelta(days=1)).strftime("%Y-%m-%d")
    date_to = (end_utc + timedelta(days=1)).strftime("%Y-%m-%d")
    params = urllib.parse.urlencode(
        {"countries": "US", "from": date_from, "to": date_to}
    )
    url = f"https://biquote.io/api/calendar?{params}"
    rows = http_get_json(url)
    events: list[dict[str, Any]] = []
    for row in rows:
        if (row.get("currency") or "").upper() != "USD":
            continue
        raw_time = row.get("time")
        if not raw_time:
            continue
        unit = row.get("unit")
        mult = row.get("multiplier")
        events.append(
            {
                "time_utc": parse_iso_utc(raw_time),
                "title": (row.get("name") or "").strip(),
                "impact": (row.get("importance") or "").lower(),
                "forecast": format_biquote_value(row.get("forecast"), unit, mult),
                "previous": format_biquote_value(
                    row.get("revisedPrevious")
                    if row.get("revisedPrevious") is not None
                    else row.get("previous"),
                    unit,
                    mult,
                ),
                "time_mode": (row.get("timeMode") or "exact").lower(),
                "source": "biquote.io",
            }
        )
    return events


def fetch_from_showmytrades(days: int = 3) -> list[dict[str, Any]]:
    params = urllib.parse.urlencode(
        {"currency": "USD", "impact": "all", "days": str(max(1, min(days, 30)))}
    )
    url = f"https://showmytrades.com/api/public/calendar/v1?{params}"
    payload = http_get_json(url)
    rows = payload.get("events", [])
    events: list[dict[str, Any]] = []
    for row in rows:
        if (row.get("currency") or "").upper() != "USD":
            continue
        raw_time = row.get("time")
        if not raw_time:
            continue
        status = (row.get("status") or "").lower()
        events.append(
            {
                "time_utc": parse_iso_utc(raw_time),
                "title": (row.get("title") or "").strip(),
                "impact": (row.get("impact") or "").lower(),
                "forecast": row.get("forecast") or "—",
                "previous": row.get("previous") or "—",
                "time_mode": "tentative" if status == "tentative" else "exact",
                "source": "showmytrades.com",
            }
        )
    return events


def is_red_usd_event(
    event: dict[str, Any], exclude_keywords: list[str]
) -> tuple[bool, bool]:
    """Return (should_include, promoted_by_keyword)."""
    title_l = event["title"].lower()
    if any(kw in title_l for kw in exclude_keywords):
        return (False, False)

    impact = event["impact"]
    if impact == "high":
        return (True, False)
    if impact in ("medium", "low") and any(kw in title_l for kw in ALWAYS_HIGH_KEYWORDS):
        return (True, True)
    return (False, False)


def filter_and_dedupe(
    events: list[dict[str, Any]],
    start_utc: datetime,
    end_utc: datetime,
    exclude_keywords: list[str],
) -> list[dict[str, Any]]:
    selected: dict[tuple[str, str], dict[str, Any]] = {}
    for ev in events:
        t = ev["time_utc"]
        if not (start_utc <= t < end_utc):
            continue
        include, promoted = is_red_usd_event(ev, exclude_keywords)
        if not include:
            continue
        ev_copy = dict(ev)
        ev_copy["promoted"] = promoted
        key = (ev_copy["title"].lower(), t.isoformat())
        if key not in selected:
            selected[key] = ev_copy
    return sorted(selected.values(), key=lambda x: (x["time_utc"], x["title"]))


def format_vn_datetime(dt_utc: datetime) -> str:
    dt_vn = dt_utc.astimezone(VN_TZ)
    weekday = WEEKDAYS_VI[dt_vn.weekday()]
    return f"{dt_vn.strftime('%H:%M')} · {weekday}, {dt_vn.strftime('%d/%m/%Y')}"


def format_et_time(dt_utc: datetime) -> str:
    dt_et = dt_utc.astimezone(US_ET_TZ)
    tz_abbr = dt_et.tzname() or "ET"
    return f"{dt_et.strftime('%H:%M')} {tz_abbr} ({dt_et.strftime('%d/%m')})"


def build_telegram_message(
    events: list[dict[str, Any]],
    start_utc: datetime,
    end_utc: datetime,
    source_label: str,
) -> str:
    start_vn = start_utc.astimezone(VN_TZ)
    end_vn = end_utc.astimezone(VN_TZ)
    lines = [
        f"🔴 <b>CẢNH BÁO TIN ĐỎ USD ({len(events)} sự kiện)</b>",
        f"🗓 Khung theo dõi: <code>{start_vn.strftime('%H:%M %d/%m')}</code> → <code>{end_vn.strftime('%H:%M %d/%m/%Y')}</code> (giờ VN)",
        "",
    ]

    for idx, ev in enumerate(events, start=1):
        title = html.escape(ev["title"])
        time_vn = format_vn_datetime(ev["time_utc"])
        time_et = format_et_time(ev["time_utc"])
        if ev.get("time_mode") != "exact":
            time_vn = f"Chưa chốt giờ ({time_vn.split('· ', 1)[-1]})"
        forecast = html.escape(str(ev["forecast"]))
        previous = html.escape(str(ev["previous"]))
        tag = " <i>(ưu tiên Fed/vĩ mô)</i>" if ev.get("promoted") else ""

        lines.append(f"<b>{idx}. {title}</b>{tag}")
        lines.append(f"   ⏰ <b>{time_vn}</b> | <i>Mỹ: {time_et}</i>")
        lines.append(f"   📊 Dự báo: <b>{forecast}</b> | Kỳ trước: <b>{previous}</b>")
        lines.append("")

    lines.append(f"<i>Nguồn: {html.escape(source_label)} · Chú ý giãn spread & biến động mạnh quanh giờ ra tin.</i>")
    return "\n".join(lines).strip()


def send_telegram_message(token: str, chat_id: str, text: str) -> None:
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    payload = json.dumps(
        {
            "chat_id": chat_id,
            "text": text,
            "parse_mode": "HTML",
            "disable_web_page_preview": True,
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        body = json.loads(resp.read().decode("utf-8"))
        if not body.get("ok"):
            raise RuntimeError(f"Telegram API error: {body}")


def resolve_window(test_date: str | None, lookahead_hours: int) -> tuple[datetime, datetime]:
    if test_date:
        day = datetime.strptime(test_date, "%Y-%m-%d").replace(
            hour=7, minute=0, second=0, microsecond=0, tzinfo=VN_TZ
        )
        start_vn = day
    else:
        now_vn = datetime.now(VN_TZ)
        start_vn = now_vn.replace(minute=0, second=0, microsecond=0)
    end_vn = start_vn + timedelta(hours=lookahead_hours)
    return start_vn.astimezone(timezone.utc), end_vn.astimezone(timezone.utc)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Check USD high-impact economic news and notify via Telegram."
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Print message instead of sending to Telegram.",
    )
    parser.add_argument(
        "--test-date",
        default=os.environ.get("TEST_DATE", "").strip() or None,
        help="Simulate checking starting at 07:00 ICT on YYYY-MM-DD (e.g. 2026-12-30).",
    )
    parser.add_argument(
        "--hours",
        type=int,
        default=int(os.environ.get("LOOKAHEAD_HOURS", "24")),
        help="Lookahead window in hours from start time (default: 24).",
    )
    args = parser.parse_args()

    exclude_raw = os.environ.get("EXCLUDE_KEYWORDS", "")
    exclude_keywords = [k.strip().lower() for k in exclude_raw.split(",") if k.strip()]

    start_utc, end_utc = resolve_window(args.test_date, args.hours)
    print(
        f"Checking USD high-impact events: "
        f"{start_utc.astimezone(VN_TZ).isoformat()} -> {end_utc.astimezone(VN_TZ).isoformat()}"
    )

    events: list[dict[str, Any]] = []
    source_used = ""
    errors: list[str] = []

    try:
        events = fetch_from_biquote(start_utc, end_utc)
        source_used = "biquote.io"
    except Exception as exc:
        errors.append(f"biquote.io failed: {exc}")

    if not source_used:
        try:
            days_needed = max(2, (args.hours // 24) + 2)
            events = fetch_from_showmytrades(days=days_needed)
            source_used = "showmytrades.com"
        except Exception as exc:
            errors.append(f"showmytrades.com failed: {exc}")

    if not source_used:
        print("ERROR: All calendar sources failed:\n" + "\n".join(errors), file=sys.stderr)
        return 1

    red_events = filter_and_dedupe(events, start_utc, end_utc, exclude_keywords)
    if not red_events:
        print(f"No high-impact USD news found via {source_used}. Staying silent.")
        return 0

    message = build_telegram_message(red_events, start_utc, end_utc, source_used)
    print("--- MESSAGE PREVIEW ---")
    print(message)
    print("-----------------------")

    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = os.environ.get("TELEGRAM_CHAT_ID", "").strip()

    if args.dry_run or not token or not chat_id:
        if not args.dry_run:
            print("Missing TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID; skipped sending.")
        return 0

    send_telegram_message(token, chat_id, message)
    print(f"Sent Telegram alert for {len(red_events)} event(s).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
