# Cloudflare Worker — Báo giá vàng mỗi giờ + Tin đỏ USD lúc 07:00 sáng (đúng từng phút)

Đây là phương án **tối ưu nhất** thay cho cron GitHub Actions:
- **Chạy đúng giờ `07:00, 08:00, ..., 23:00` (giờ VN, Thứ 2 – Thứ 6)** — không còn trễ 4–6 tiếng hay rớt lượt chạy như GitHub Actions.
- **Miễn phí 100%** (gói Cloudflare Workers Free: 100.000 lượt/ngày, bot này chỉ dùng ~17 lượt/ngày).
- **Không bị tạm dừng sau 60 ngày** không có commit.
- **Gộp gọn 1 Worker duy nhất** (1 Cron Trigger `0 0-16 * * 1-5`):
  - Mỗi giờ **`07:00–23:00` VN**: gửi giá vàng **XAU/USD** (nhãn `Phiên Á` / `Phiên Âu` / `Phiên Mỹ`).
  - Đúng **`07:00` sáng VN**: kiểm tra thêm **tin đỏ USD** trong 24 giờ tới (đã bỏ dầu thô `Crude Oil`, bỏ giờ Mỹ, bỏ dòng nguồn cuối).

---

## Cách cài trên Cloudflare Dashboard (không cần cài code, mất ~2 phút)

1. Đăng ký / đăng nhập tài khoản miễn phí tại [dash.cloudflare.com](https://dash.cloudflare.com).
2. Vào menu trái: **Workers & Pages** → **Create** → **Create Worker**.
3. Đặt tên (ví dụ `usd-gold-telegram-alert`) → bấm **Deploy**.
4. Bấm **Edit code** → xoá hết code mẫu, dán toàn bộ nội dung file [`src/index.js`](src/index.js) vào → bấm **Deploy**.
5. Quay ra trang Worker → tab **Settings** → **Variables and Secrets** → thêm **2 Secrets** (chọn loại **Secret**):
   - `TELEGRAM_BOT_TOKEN` = token bot Telegram từ `@BotFather`
   - `TELEGRAM_CHAT_ID` = ID Telegram của bạn
   - *(Tuỳ chọn)* `TRIGGER_SECRET` = 1 chuỗi mật khẩu ngẫu nhiên nếu muốn test thủ công qua URL `/run?token=<SECRET>&target=both&dry_run=false`.
6. Trong tab **Settings** → **Trigger Events** → **Cron Triggers** → **Add Cron Trigger**:
   - Nhập đúng:
     ```text
     0 0-16 * * 1-5
     ```
   - Bấm **Add trigger**.
   *(Kiểm tra biến môi trường: `EXCLUDE_KEYWORDS = Crude Oil` và `LOOKAHEAD_HOURS = 24` đã được đặt sẵn mặc định trong code nếu bạn không thêm tay.)*

> **Hoặc deploy bằng CLI (nếu máy có Node.js):**
> ```bash
> cd cloudflare-worker
> npx wrangler login
> npx wrangler secret put TELEGRAM_BOT_TOKEN
> npx wrangler secret put TELEGRAM_CHAT_ID
> npx wrangler deploy
> ```

---

## Sau khi chạy ổn trên Cloudflare
Nhắn lại để tắt khối `schedule:` trong `.github/workflows/daily-usd-alert.yml` và `.github/workflows/hourly-gold-price.yml` (tránh nhận trùng 2 tin từ cả GitHub lẫn Cloudflare).
