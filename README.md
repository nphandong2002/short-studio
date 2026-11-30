# Short Studio — Cắt Highlight Video Dài thành Short Viral 9:16

Ứng dụng desktop (Electron + React) tự động biến video dài thành short dọc 9:16 cho TikTok / YouTube Shorts / Facebook Reels.

## Chạy

```powershell
npm install
npm start          # build giao diện + mở app
npm run dev        # chế độ phát triển (hot reload giao diện)
npm run dist       # đóng gói bộ cài Windows (release/)
```

> Nếu `npm install` không tải Electron (npm đang tắt install scripts), chạy thêm: `node node_modules/electron/install.js`.

## Quy trình

1. **Cài đặt** → *Kiểm tra máy*: nhận diện GPU, test thật từng bộ mã hóa (NVENC / AMF / QSV / x264) và chọn cái nhanh nhất, tự lùi CPU khi lỗi.
2. **Cài đặt** → *Tải & Dùng* model Whisper (Base 57MB / Small 181MB / Large-v3 Turbo 547MB). Lõi `whisper.cpp` được tải tự động (bản CUDA nếu có card NVIDIA, ngược lại bản CPU). Có thể trỏ tới `whisper-cli.exe` tự build (Vulkan) ở mục Nâng cao.
3. **Gemini AI**: nhập 1 hoặc nhiều API key (tự xoay vòng khi hết hạn mức), chọn model. Không có key thì app dùng thuật toán dự phòng.
4. **Tạo Short**: dán link YouTube / TikTok / Facebook / Instagram (video hoặc playlist) hoặc chọn video / thư mục (hoặc kéo thả). Với link có 2 chế độ:
   - **Phân tích từ link** (mặc định): không tải cả video — AI đọc phụ đề YouTube (+ chat replay của stream nếu bật, + đỉnh "Most replayed"), video không có phụ đề thì Gemini xem trực tiếp qua link; sau đó chỉ tải đúng các đoạn được chọn (`--download-sections`) và Whisper chạy trên từng đoạn. Hợp với stream dài nhiều giờ.
   - **Tải cả video**: tải nguyên video về rồi xử lý như file thường.

   Sau đó chọn kiểu cắt, độ dài, số clip, ngôn ngữ tiêu đề, số luồng; chọn mẫu (24 mẫu + mẫu tự lưu) và tinh chỉnh Khung hình / Tiêu đề / Phụ đề / Âm thanh / Logo; kéo thả trực tiếp trên khung xem trước.
5. **Đầu ra**: xem, sửa nhanh tiêu đề / phụ đề / kiểu phụ đề và xuất lại (vài giây), copy caption + hashtag, mở thư mục, xóa (vào Thùng rác).

## Kiến trúc

| Phần | File |
|---|---|
| Cửa sổ, IPC, giao thức `media://` (stream video có Range) | `electron/main.cjs`, `electron/preload.cjs` |
| Cài đặt, log, chạy tiến trình, semaphore | `electron/lib/core.cjs` |
| Nhận diện GPU + test encoder | `electron/lib/system.cjs` |
| Whisper.cpp (tải model/lõi, lấy timestamp từng từ) | `electron/lib/whisper.cjs` |
| Gemini: chọn highlight / ghép kịch bản / chấm điểm / tiêu đề; nghe lời thoại dự phòng | `electron/lib/gemini.cjs` |
| 12 kiểu phụ đề động (ASS/libass) | `electron/lib/ass.cjs` |
| Dựng 9:16 bằng FFmpeg (nền mờ / full / nền màu, zoom, overlay, nhạc nền) | `electron/lib/render.cjs` |
| Pipeline đa luồng (cache lời thoại theo file) | `electron/lib/pipeline.cjs` |
| Quản lý đầu ra + xuất lại nhanh | `electron/lib/outputs.cjs` |
| Tải video từ link (yt-dlp, tự cài + cập nhật, cookie trình duyệt) | `electron/lib/ytdlp.cjs`, `src/components/LinkInput.jsx` |
| Phân tích từ link: phụ đề, chat replay, tải từng đoạn | `electron/lib/remote.cjs` (+ `processRemote` trong `pipeline.cjs`) |
| Mẫu giao diện + vẽ tiêu đề/logo (dùng chung cho preview & render → giống hệt) | `src/lib/design.js` |

Mỗi clip xuất ra có file `.json` đi kèm (đoạn cắt, lời thoại từng từ, thiết kế) để xuất lại không cần chạy AI.
Lời thoại được cache trong `%APPDATA%/Short Studio/cache`, chạy lại cùng video sẽ bỏ qua bước nhận diện.

**Key bản quyền** hiện chỉ lưu cục bộ (chưa kiểm tra với máy chủ) — gắn API xác thực của bạn vào `licenseKey` trong `electron/main.cjs` nếu cần.
