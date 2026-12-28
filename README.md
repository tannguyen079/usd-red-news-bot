# Bot nhắc tin đỏ USD lúc 07:00 sáng (GitHub Actions + Telegram)

Tự động kiểm tra lịch kinh tế **mỗi sáng Thứ 2 – Thứ 6 lúc 07:00 giờ Việt Nam (UTC+7)** và **chỉ nhắn Telegram khi có tin đỏ (High Impact) về USD** trong 24 giờ tiếp theo (từ `07:00` sáng hôm nay đến `07:00` sáng hôm sau, để không bỏ sót các tin Fed lúc `02:00` sáng hôm sau).

- **Miễn phí hoàn toàn** (GitHub Actions + Telegram Bot + API không cần key).
- **Không cần cài thư viện ngoài** (chỉ dùng Python 3.12 chuẩn).
- **Nguồn chính:** `biquote.io` (keyless JSON API, không bị chặn Cloudflare).
- **Nguồn dự phòng tự động:** `showmytrades.com`.
- Có bổ sung quy tắc nâng cấp **FOMC / Fed Rate Decision / NFP / CPI / Core PCE / GDP / ISM** lên tin đỏ kể cả khi nguồn API gắn nhãn `medium` (ví dụ `FOMC Minutes`).

---

## Cách cài đặt (5 phút)

### Bước 1: Tạo Telegram Bot
1. Mở Telegram, tìm **`@BotFather`**.
2. Gửi lệnh `/newbot`, đặt tên bot và username (kết thúc bằng `bot`).
3. Lưu lại **`TELEGRAM_BOT_TOKEN`** mà BotFather gửi.
4. Mở bot vừa tạo, bấm **Start** (hoặc gửi tin `hi` để mở hội thoại).

### Bước 2: Lấy `TELEGRAM_CHAT_ID`
- Cách nhanh: tìm **`@userinfobot`** trên Telegram, bấm **Start** → copy dòng **`Id`** (ví dụ `123456789`).
- Hoặc mở trình duyệt: `https://api.telegram.org/bot<TOKEN_CUA_BAN>/getUpdates` → lấy số `"id"` trong `"chat": {"id": ...}`.

### Bước 3: Đưa code lên GitHub
1. Tạo 1 repository mới trên GitHub (để **Private** đều được, GitHub Actions vẫn miễn phí cho repo cá nhân với 2.000 phút/tháng — bot này chỉ tốn ~10–15 phút/tháng).
2. Upload toàn bộ cấu trúc thư mục này lên repo (đảm bảo đúng đường dẫn):
   - `check_news.py`
   - `.github/workflows/daily-usd-alert.yml`
   - `README.md`

### Bước 4: Thêm Secrets vào GitHub
Vào repo GitHub → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**, tạo 2 biến:
1. `TELEGRAM_BOT_TOKEN`: token từ BotFather.
2. `TELEGRAM_CHAT_ID`: ID Telegram của bạn.

### Bước 5: Chạy thử ngay
1. Vào tab **Actions** trên GitHub.
2. Chọn workflow **Daily USD Red News Alert** bên trái.
3. Bấm **Run workflow** → nhập `test_date`: `2026-12-30` → bấm **Run workflow**.
4. Nếu bạn nhận được tin nhắn Telegram liệt kê **Chicago PMI**, **EIA Crude Oil** và **FOMC Minutes** là thành công!

---

## Tuỳ chỉnh thêm
- **Bỏ qua tin dầu thô (EIA Crude Oil):** Mở `.github/workflows/daily-usd-alert.yml`, bỏ dấu `#` ở dòng `EXCLUDE_KEYWORDS: 'Crude Oil'`.
- **Lưu ý về độ trễ GitHub Actions:** Lịch `cron: '0 0 * * 1-5'` (`07:00` sáng VN) trên GitHub miễn phí đôi khi chạy trễ khoảng 5–20 phút vào giờ cao điểm đầu ngày UTC. Nếu muốn sát giờ `07:00` hơn, bạn có thể chỉnh về `'50 23 * * 0-4'` (`06:50` VN).
- **Nguồn dự phòng:** `biquote.io` và `showmytrades.com` là dịch vụ miễn phí; nếu sau này một trong hai đổi API, bot sẽ tự chuyển sang nguồn còn lại.
- **Test trên máy cá nhân:**
  ```bash
  python3 check_news.py --dry-run --test-date 2026-12-30
  ```

---

## Bot báo giá vàng XAU/USD (tách riêng)

Workflow [`.github/workflows/daily-gold-price.yml`](.github/workflows/daily-gold-price.yml) chạy script [`check_gold.py`](check_gold.py) **độc lập** với tin đỏ USD, tận dụng lại 2 secrets có sẵn (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`).

- **Lịch chạy mặc định (Thứ 2 – Thứ 6, giờ VN):**
  - `07:00` VN (`0 0 * * 1-5` UTC) — **Phiên Á**
  - `14:00` VN (`0 7 * * 1-5` UTC) — **Phiên Âu**
  - `20:00` VN (`0 13 * * 1-5` UTC) — **Phiên Mỹ**
- **Nguồn giá chính:** `api.gold-api.com/price/XAU` (spot XAU/USD, miễn phí, không cần API key).
- **Nguồn dự phòng tự động:** `fawazahmed0/currency-api` (CDN jsDelivr, spot XAU/USD).
- **Chỉ muốn báo 1 lần mỗi sáng `07:00`:** Mở `.github/workflows/daily-gold-price.yml` và thêm `#` trước 2 dòng cron `'0 7 * * 1-5'` và `'0 13 * * 1-5'`.
- **Chạy thử ngay trên GitHub:** Vào tab **Actions** → chọn **XAU/USD Gold Price Alert** → **Run workflow** (có thể tick `dry_run` để chỉ xem log).
- **Test trên máy cá nhân:**
  ```bash
  python3 check_gold.py --dry-run
  ```

### Cập nhật giá vàng XAU/USD mỗi giờ

Workflow mới [`.github/workflows/hourly-gold-price.yml`](.github/workflows/hourly-gold-price.yml) gửi giá XAU/USD lên Telegram **mỗi giờ từ 07:01 đến 23:01 giờ Việt Nam, Thứ Hai–Thứ Sáu** (GitHub Actions cron chạy ở phút 01 UTC 00–16). Workflow dùng lại `check_gold.py` và hai secrets Telegram hiện có; không thay đổi workflow giá vàng 3 phiên hoặc bot tin đỏ USD.

- Lịch: `1 0-16 * * 1-5` (UTC) = 07:01, 08:01, ... 23:01 (giờ Việt Nam).
- Nhãn Telegram tự động theo giờ Việt Nam: **Phiên Á** (07:00–13:59), **Phiên Âu** (14:00–18:59), **Phiên Mỹ** (19:00–23:59).
- Chạy thủ công: chọn workflow **XAU/USD Hourly Gold Price Alert** trong tab Actions. Mặc định `dry_run=true` để xem nội dung log mà không gửi tin; bỏ chọn để gửi Telegram thật.
- Lưu ý: lịch cũ 3 phiên vẫn giữ nguyên (07:00, 14:00, 20:00), nên sẽ có thêm bản tin theo lịch cũ và bản tin theo giờ sau đó 1 phút ở các mốc này.
- GitHub Actions có thể chạy cron trễ vài phút; mốc 07:01 là thời điểm lên lịch, không phải cam kết Telegram nhận đúng từng giây.

