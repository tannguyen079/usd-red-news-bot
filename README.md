# Bot cảnh báo tin đỏ USD & báo giá vàng XAU/USD (Google Apps Script + Telegram)

Tự động gửi thông báo qua Telegram **Thứ 2 – Thứ 6 (giờ Việt Nam, UTC+7)** hoàn toàn miễn phí trên **Google Apps Script**:

- **Cảnh báo tin đỏ USD (`07:00` sáng VN & nhắc trước 30 phút):** Kiểm tra lịch kinh tế 24 giờ tiếp theo (`07:00` sáng hôm nay → `07:00` sáng hôm sau, để không bỏ sót các tin Fed lúc `02:00` sáng).
  - Nếu **có tin đỏ**: liệt kê chi tiết thời gian VN, dự báo, kỳ trước (đã lọc bỏ tin dầu thô `Crude Oil` và tự nâng cấp các tin **FOMC / Fed / NFP / CPI / Core PCE / GDP / ISM** lên tin đỏ).
  - **Nhắc trước 30 phút:** Trước mỗi tin đỏ có giờ cố định trong vòng 30 phút (kể cả tin lúc `02:00` sáng), tự động gửi thông báo ngắn gọn **`Còn X phút nữa có tin đỏ`** theo số phút còn lại thực tế kèm giờ và tên sự kiện.
  - Nếu **không có tin đỏ**: vẫn gửi thông báo **`Ngày hôm nay không có tin đỏ USD`**.
  - Nguồn dữ liệu chính: `biquote.io` (dự phòng tự động: `showmytrades.com`).
- **Báo giá vàng XAU/USD (mỗi 30 phút, `07:00–23:59` VN):** Gửi đều đặn quanh mốc `:00` và `:30` mỗi giờ (ví dụ `07:01`, `07:30`, `08:01`, `08:30`, ..., `23:30`), kèm **chỉ số thay đổi giá trong ngày** (`+/-` và `%`) và **giá thấp nhất / cao nhất trong ngày** (`L` / `H`).
  - Tự động gắn nhãn theo giờ VN: **Phiên Á** (`07:00–13:59`), **Phiên Âu** (`14:00–18:59`), **Phiên Mỹ** (`19:00–23:59`).
  - Nguồn giá chính: `TradingView` (`OANDA:XAUUSD` / `TVC:GOLD` / `FX_IDC:XAUUSD`) — dự phòng tự động: `api.gold-api.com/price/XAU` và `fawazahmed0/currency-api` qua jsDelivr.

---

## Cấu trúc dự án

- [`google-apps-script/Code.gs`](google-apps-script/Code.gs): Mã nguồn Google Apps Script hoàn chỉnh (chạy tự động qua trigger + các hàm test).
- [`google-apps-script/README.md`](google-apps-script/README.md): Hướng dẫn cài đặt và quản lý chi tiết.

---

## Cài đặt nhanh (2 phút)

1. Tạo bot Telegram qua **`@BotFather`** để lấy `TELEGRAM_BOT_TOKEN` và lấy `TELEGRAM_CHAT_ID` qua **`@userinfobot`**.
2. Làm theo hướng dẫn từng bước tại [`google-apps-script/README.md`](google-apps-script/README.md) để dán [`Code.gs`](google-apps-script/Code.gs) vào [script.google.com](https://script.google.com), thêm 2 Script Properties và chạy `setupTriggers`.

