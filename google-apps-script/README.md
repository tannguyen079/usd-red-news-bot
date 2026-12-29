# Google Apps Script — Báo giá vàng mỗi giờ + Tin đỏ USD lúc 07:00 sáng

**Khuyên dùng khi không vào được Cloudflare** — chạy hoàn toàn miễn phí trên máy chủ Google (chỉ cần tài khoản Gmail/Google sẵn có), **không phụ thuộc cron GitHub Actions**, **không bị trễ 4–6 tiếng**, **không bị tạm dừng sau 60 ngày**, và có chống gửi trùng theo giờ/ngày.

---

## Cách cài (2 phút, chỉ làm 1 lần)

1. Mở [script.google.com](https://script.google.com) → bấm **Dự án mới (New project)**.
2. Xoá hết code mẫu trong `Code.gs` → dán toàn bộ nội dung file [`Code.gs`](Code.gs) vào → bấm **Lưu** (`Ctrl+S`).
3. Vào biểu tượng **bánh răng (Project Settings)** bên trái → kéo xuống **Script Properties** → bấm **Add script property**, thêm 2 biến:
   - `TELEGRAM_BOT_TOKEN` = token bot từ `@BotFather`
   - `TELEGRAM_CHAT_ID` = ID Telegram của bạn
   *(Mặc định đã tự bỏ lọc dầu thô `Crude Oil`.)*
4. Quay lại biểu tượng **code (`<>` Editor)**:
   - Chọn hàm **`testSendGoldNow`** ở thanh trên → bấm **Run** → cấp quyền Google khi được hỏi (nếu hiện cảnh báo *Google hasn't verified this app*, bấm **Advanced → Go to ... (unsafe) → Allow** vì đây là script riêng của chính bạn). Kiểm tra Telegram nhận được giá vàng là OK!
   - Tiếp theo chọn hàm **`setupTriggers`** → bấm **Run**. Nó tự tạo **17 lịch chạy mỗi ngày (`07:00–23:00` giờ VN)**. Bot tự bỏ qua Thứ 7/Chủ Nhật và chỉ kiểm tra tin đỏ USD 1 lần lúc `07:00` sáng.

---

## Quản lý nhanh
- **Test không gửi tin:** chạy hàm **`testDryRun`** → xem log ở dưới.
- **Tạm dừng / gỡ lịch:** chạy hàm **`removeTriggers`**.
- **Lưu ý nhỏ:** Lịch `atHour(h).nearMinute(0)` của Google Apps Script sẽ chạy đều đặn mỗi khung giờ (có thể lệch tự nhiên vài phút quanh đầu giờ), ổn định hơn rất nhiều so với cron GitHub Actions.
- **Sau khi chạy ổn:** Nhắn lại để tắt khối `schedule:` trên GitHub Actions tránh nhận trùng tin.
