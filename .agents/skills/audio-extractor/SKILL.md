---
name: audio-extractor
description: Use this skill whenever the user runs /audio with one or more YouTube, TikTok, or Facebook URLs (e.g. "/audio https://youtu.be/...", "/audio <url> --name \"Nhạc nền\""), or sends a video link asking Antigravity to extract its audio into Video Studio's Audio Library.
---

# Audio Extractor (`/audio`)

Bóc tách âm thanh MP3 (`192kbps`) + **tên âm thanh gốc** từ **YouTube / Shorts / YouTube Music, TikTok, Facebook Reels / Watch** và lưu thẳng vào **Kho Âm thanh (`db.audios`)** của Video Studio để cắt sóng âm & ghép vào video.

## Quy trình thực hiện

1. Chạy script CLI (tự ưu tiên gọi live server `http://127.0.0.1:3001/api/audios/extract-url` để cập nhật ngay trong bộ nhớ + giao diện, fallback chạy trực tiếp nếu server đang tắt):
   ```powershell
   node scripts/audio-extract-cli.mjs "<url1>" ["<url2>"] [--name "Tên tuỳ chọn"]
   ```
2. Đọc JSON kết quả in ra (`items`, `errors`).
3. Báo lại ngắn gọn bằng tiếng Việt cho người dùng:
   - Tên âm thanh đã lấy, nền tảng (`youtube` / `tiktok` / `facebook`), tác giả (nếu có), thời lượng (`s`).
   - Đường dẫn file MP3 dạng link clickable `file:///...`.
   - Nhắc người dùng có thể mở tab **🎵 Âm thanh** tại `http://localhost:5173/#audio` để nghe thử, cắt sóng âm và ghép thẳng vào video.
4. Nếu có lỗi Facebook yêu cầu đăng nhập/xác minh, báo rõ để người dùng bấm **Mở Chrome FB** trong tab **🎵 Âm thanh** tự đăng nhập rồi chạy lại (không vượt CAPTCHA/login wall).
