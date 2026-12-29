#!/usr/bin/env python3
"""Fetch spot XAU/USD gold price and send a scheduled Telegram update.

Uses Python standard library only (no pip dependencies needed).
Primary source : api.gold-api.com/price/XAU (keyless spot XAU/USD JSON API)
Fallback source: fawazahmed0/currency-api via jsDelivr CDN (keyless spot XAU/USD)
"""

from __future__ import annotations

import argparse
import html
import json
import os
import sys
import time
import urllib.request
from datetime import datetime, timezone
from typing import Any
from zoneinfo import ZoneInfo

VN_TZ = ZoneInfo("Asia/Ho_Chi_Minh")

WEEKDAYS_VI = {
    0: "Thứ Hai",
    1: "Thứ Ba",
    2: "Thứ Tư",
    3: "Thứ Năm",
    4: "Thứ Sáu",
    5: "Thứ Bảy",
    6: "Chủ Nhật",
}

GOLD_API_URL = "https://api.gold-api.com/price/XAU"
CURRENCY_API_FALLBACK_URL = (
    "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/xau.json"
)


def http_get_json(url: str, timeout: int = 20, retries: int = 2) -> Any:
    last_exc: Exception | None = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(
                url,
                headers={
                    "User-Agent": "xauusd-price-alert/1.0 (+github-actions)",
                    "Accept": "application/json",
                },
            )
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as exc:
            last_exc = exc
            if attempt < retries:
                time.sleep(2 * (attempt + 1))
    assert last_exc is not None
    raise last_exc


def parse_iso_utc(raw: str) -> datetime:
    text = raw.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    dt = datetime.fromisoformat(text)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def format_vn_datetime(dt_utc: datetime) -> str:
    dt_vn = dt_utc.astimezone(VN_TZ)
    weekday = WEEKDAYS_VI[dt_vn.weekday()]
    return f"{dt_vn.strftime('%H:%M')} · {weekday}, {dt_vn.strftime('%d/%m/%Y')}"


def infer_session_label(now_vn: datetime, override: str | None = None) -> str:
    if override:
        return override.strip()
    hour = now_vn.hour
    if 7 <= hour < 14:
        return "Phiên Á"
    if 14 <= hour < 19:
        return "Phiên Âu"
    if 19 <= hour <= 23:
        return "Phiên Mỹ"
    return "Ngoài khung phiên"


def fetch_from_gold_api() -> dict[str, Any]:
    data = http_get_json(GOLD_API_URL)
    price = data.get("price")
    if price is None or float(price) <= 0:
        raise ValueError(f"Invalid price in gold-api.com response: {data}")
    updated_raw = data.get("updatedAt")
    updated_utc = parse_iso_utc(updated_raw) if updated_raw else datetime.now(timezone.utc)
    return {
        "price": float(price),
        "updated_label": f"{format_vn_datetime(updated_utc)} (giờ VN)",
        "source": "gold-api.com",
        "is_fallback": False,
    }


def fetch_from_currency_api() -> dict[str, Any]:
    data = http_get_json(CURRENCY_API_FALLBACK_URL)
    usd_rate = (data.get("xau") or {}).get("usd")
    if usd_rate is None or float(usd_rate) <= 0:
        raise ValueError(f"Invalid xau.usd in currency-api response: {data}")
    raw_date = str(data.get("date") or "").strip()
    if raw_date:
        try:
            dt = datetime.strptime(raw_date, "%Y-%m-%d")
            updated_label = f"Ngày {dt.strftime('%d/%m/%Y')} (nguồn dự phòng)"
        except ValueError:
            updated_label = f"{raw_date} (nguồn dự phòng)"
    else:
        updated_label = f"{format_vn_datetime(datetime.now(timezone.utc))} (giờ VN, nguồn dự phòng)"
    return {
        "price": float(usd_rate),
        "updated_label": updated_label,
        "source": "currency-api (jsDelivr)",
        "is_fallback": True,
    }


def build_telegram_message(quote: dict[str, Any], session_label: str) -> str:
    safe_session = html.escape(session_label)
    formatted_price = f"${quote['price']:,.2f}"
    safe_updated = html.escape(str(quote["updated_label"]))
    lines = [
        f"🥇 <b>GIÁ VÀNG XAU/USD · {safe_session}</b>",
        f"💵 Giá giao ngay: <b>{formatted_price} / oz</b>",
        f"⏰ Cập nhật: <code>{safe_updated}</code>",
    ]
    return "\n".join(lines)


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


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Fetch spot XAU/USD gold price and send a Telegram notification."
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Print message instead of sending to Telegram.",
    )
    parser.add_argument(
        "--session",
        default=os.environ.get("SESSION_LABEL", "").strip() or None,
        help="Optional session label (e.g. 'Phiên Á', 'Phiên Âu', 'Phiên Mỹ').",
    )
    parser.add_argument(
        "--only-active-hours",
        action="store_true",
        default=os.environ.get("ONLY_ACTIVE_HOURS", "").strip().lower() in ("1", "true", "yes"),
        help="Skip sending when Vietnam time is outside 07:00-23:59 (prevents delayed overnight cron spam).",
    )
    args = parser.parse_args()

    now_vn = datetime.now(VN_TZ)
    if args.only_active_hours and not (7 <= now_vn.hour <= 23):
        print(
            f"Skipping alert: {now_vn.strftime('%H:%M %d/%m/%Y')} (giờ VN) is outside 07:00–23:59."
        )
        return 0

    quote: dict[str, Any] | None = None
    errors: list[str] = []

    try:
        quote = fetch_from_gold_api()
    except Exception as exc:
        errors.append(f"gold-api.com failed: {exc}")

    if quote is None:
        try:
            quote = fetch_from_currency_api()
        except Exception as exc:
            errors.append(f"currency-api fallback failed: {exc}")

    if quote is None:
        print("ERROR: All gold price sources failed:\n" + "\n".join(errors), file=sys.stderr)
        return 1

    session_label = infer_session_label(now_vn, args.session)
    message = build_telegram_message(quote, session_label)

    print(f"Source used: {quote['source']}")
    if errors:
        print("Fallback notes: " + " | ".join(errors))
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
    print(f"Sent Telegram XAU/USD update ({session_label}): ${quote['price']:,.2f}/oz.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
