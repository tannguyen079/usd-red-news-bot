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

Script [`check_gold.py`](check_gold.py) chạy **độc lập** với bot tin đỏ USD, tận dụng lại 2 secrets có sẵn (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`).

- **Nguồn giá chính:** `api.gold-api.com/price/XAU` (spot XAU/USD, miễn phí, không cần API key, tự retry khi lỗi tạm thời).
- **Nguồn dự phòng tự động:** `fawazahmed0/currency-api` (CDN jsDelivr, spot XAU/USD).
- **Nhãn Telegram tự động theo giờ Việt Nam:** **Phiên Á** (`07:00–13:59`), **Phiên Âu** (`14:00–18:59`), **Phiên Mỹ** (`19:00–23:59`).
- **Chặn gửi lúc nửa đêm khi GitHub xả job trễ:** Khi chạy theo `schedule`, workflow tự bật `ONLY_ACTIVE_HOURS=true` để bỏ qua nếu thời điểm thực thi rơi vào `00:00–06:59` giờ VN (như lần bị trễ tới `03:40` sáng).
- **Workflow cũ [`.github/workflows/daily-gold-price.yml`](.github/workflows/daily-gold-price.yml):** Đã tắt lịch tự động 3 phiên, chỉ giữ `workflow_dispatch` để chạy thủ công khi cần.
- **Test trên máy cá nhân:**
  ```bash
  python3 check_gold.py --dry-run
  ```

### Cập nhật giá vàng XAU/USD mỗi giờ

Workflow [`.github/workflows/hourly-gold-price.yml`](.github/workflows/hourly-gold-price.yml) chạy `check_gold.py`:

- **Lịch GitHub Actions mặc định:** `17 0-16 * * 1-5` (UTC) = `07:17, 08:17, ..., 23:17` giờ Việt Nam, Thứ 2 – Thứ 6 *(đặt ở phút 17 để tránh cao điểm `:00/:01`)*.
- **Chạy thủ công:** Tab **Actions** → **XAU/USD Hourly Gold Price Alert** → **Run workflow**. Mặc định `dry_run=true` để xem log; bỏ tick để gửi Telegram thật.

> **Quan trọng (vì sao GitHub Actions hay bỏ sót giờ):** Lịch `schedule` của GitHub Actions chỉ là *best-effort* — trên repo này đã thực tế bị trễ **4–6 tiếng** và rớt nhiều khung giờ liên tiếp. Nếu muốn **đúng giờ từng tiếng (`07:00, 08:00, ..., 23:00` VN)**, nên kích hoạt qua **cron-job.org (miễn phí)** gọi `workflow_dispatch` của GitHub:
>
> 1. Tạo GitHub Fine-grained Token (chỉ cấp cho repo `usd-red-news-bot`, quyền **Actions: Read and write**).
> 2. Trên `cron-job.org`, tạo job mới theo múi giờ **`Asia/Ho_Chi_Minh`**, Thứ 2–6, mỗi giờ `07:00–23:00`:
>    - **Method:** `POST`
>    - **URL:** `https://api.github.com/repos/tannguyen079/usd-red-news-bot/actions/workflows/hourly-gold-price.yml/dispatches`
>    - **Headers:**
>      - `Accept: application/vnd.github+json`
>      - `Authorization: Bearer <GITHUB_TOKEN>`
>      - `Content-Type: application/json`
>    - **Body:** `{"ref":"main","inputs":{"dry_run":false}}`
> 3. Khi đã dùng `cron-job.org`, nên xoá/tắt khối `schedule:` trong `.github/workflows/hourly-gold-price.yml` để tránh bị gửi trùng khi GitHub xả job cũ.
> *(Tương tự có thể tạo 1 job lúc `07:00` VN gọi `daily-usd-alert.yml/dispatches` với body `{"ref":"main","inputs":{"dry_run":false}}` để tin đỏ USD luôn về đúng `07:00`.)*

---

## Phương án tối ưu nhất: Cloudflare Workers hoặc Google Apps Script

- **Cloudflare Workers:** Xem [`cloudflare-worker/README.md`](cloudflare-worker/README.md) — chuẩn từng phút, miễn phí, không bị GitHub tạm dừng sau 60 ngày.
- **Google Apps Script (nếu không vào được Cloudflare):** Xem [`google-apps-script/README.md`](google-apps-script/README.md) — chạy thẳng trên tài khoản Google/Gmail sẵn có, miễn phí, ổn định ở Việt Nam, chống gửi trùng theo giờ/ngày.

