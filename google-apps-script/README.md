# Google Apps Script — Báo giá vàng mỗi 30 phút + Tin đỏ USD lúc 07:00 sáng

Chạy hoàn toàn miễn phí trên máy chủ Google (chỉ cần tài khoản Gmail/Google sẵn có), **không phụ thuộc cron GitHub Actions**, **không bị trễ 4–6 tiếng**, **không bị tạm dừng sau 60 ngày**, và có chống gửi trùng theo khung 30 phút / theo ngày.

- **Báo tin đỏ USD (`07:00` sáng VN, T2–T6):** Liệt kê các tin đỏ trong 24 giờ tới; nếu không có sự kiện nào, vẫn gửi thông báo **`Ngày hôm nay không có tin đỏ USD`**.
- **Nhắc tin đỏ trước 30 phút:** Trước mỗi sự kiện tin đỏ có giờ cố định trong vòng 30 phút (kể cả tin lúc `02:00` sáng), tự động gửi thông báo ngắn gọn **`Còn X phút nữa có tin đỏ`** theo số phút còn lại thực tế kèm giờ VN và tên tin.
- **Báo giá vàng XAU/USD (mỗi 30 phút, `07:00–23:59` VN, T2–T6):** Tự động gửi ở 2 khung `:00` và `:30` mỗi giờ (ví dụ `07:01`, `07:30`, `08:01`, `08:30`, ..., `23:30`), kèm **chỉ số thay đổi giá trong ngày** (`+/-` và `%`) và **giá thấp/cao trong ngày** (`L` / `H`).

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
   - Tiếp theo chọn hàm **`setupTriggers`** → bấm **Run** *(nếu bạn đã cài bản cũ trước đó, chạy lại `setupTriggers` sẽ tự xoá 17 trigger cũ theo giờ và chuyển sang trigger mới)*. Bot tạo 1 trigger chạy mỗi 5 phút kết hợp chống gửi trùng để gửi giá vàng đều mỗi 30 phút (`07:00–23:59` VN), tự bỏ qua Thứ 7/Chủ Nhật và chỉ kiểm tra tin đỏ USD 1 lần lúc `07:00` sáng.

---

## Quản lý nhanh
- **Test không gửi tin (chỉ xem log):** chạy hàm **`testDryRun`** → xem kết quả ở **Execution log** phía dưới (hàm này cố tình **không** gửi qua Telegram).
- **Test gửi tin thật về Telegram:** chạy **`testSendGoldNow`** (gửi giá vàng ngay) hoặc **`testSendUsdNewsNow`** (gửi tin đỏ USD hôm nay ngay).
- **Tạm dừng / gỡ lịch:** chạy hàm **`removeTriggers`**.
- **Lưu ý nhỏ:** Apps Script giới hạn tối đa 20 trigger/script, nên bot dùng 1 trigger `everyMinutes(5)` và chốt theo từng khung 30 phút (`:00` và `:30`). Nhờ vậy tin sẽ về đều quanh đầu giờ và nửa giờ (lệch tối đa ~0–4 phút, ví dụ `07:01`, `07:30`, `08:01`, `08:30`) mà không chạm giới hạn trigger.
