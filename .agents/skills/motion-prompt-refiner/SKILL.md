---
name: motion-prompt-refiner
description: Use this skill whenever the user runs /cm (e.g. "/cm", "/cm <motionId>", "/cm latest"), or asks Antigravity to review, QA, or rewrite a ChatGPT motion prompt against the original video contact sheet so actions match ~100% and multi-part splitting (<=10s per part) is crisp.
---

# Motion Prompt Refiner (`/cm`)

Skill này giúp **chính Antigravity** kiểm định và viết lại kịch bản chuyển động (`beats`) sau khi Extension ChatGPT Helper phân tích xong, để prompt render trên Google Flow / Muse AI bám sát **~100% từng động tác thật** của video gốc và tự tách gọn theo từng đoạn **≤ 10 giây**.

## Khi nào dùng
- Người dùng gõ `/cm`, `/cm <motionId>`, `/cm latest`.
- Người dùng phàn nàn prompt ChatGPT còn chung chung, bỏ sót động tác nhỏ (kéo khóa lưng, búi tóc, đánh phấn, chuốt mascara, đeo bông tai, cài vòng tay, nhấc vạt...).

## Quy trình thực hiện (bắt buộc đúng thứ tự)

1. **Lấy thông tin & đường dẫn Contact Sheet**
   ```powershell
   node scripts/motion-refine-cli.mjs inspect <id|latest>
   ```
   - Nếu video dài / có nhiều thao tác tay nhanh chưa rõ trên Contact Sheet mặc định, trích xuất thêm lưới dày `0.5s/khung`:
   ```powershell
   node scripts/motion-refine-cli.mjs inspect <id> --extract-fine --step 0.5
   ```
   - (Tuỳ chọn) Liệt kê tất cả mẫu trong kho: `node scripts/motion-refine-cli.mjs list`.

2. **Soi trực tiếp từng khung hình bằng `read_file`**
   - Mở TOÀN BỘ file ảnh trong `sheetPaths` (và `fineSheetPath` nếu đã tạo) bằng `read_file`.
   - Đối chiếu **từng mốc giây** với `beats` thô từ ChatGPT. Ghi nhận mọi động tác bị bỏ sót, gộp ẩu, sai thứ tự, hoặc diễn đạt quá mờ.

3. **Viết lại `beats` chuẩn ~100% (giữ đúng tinh thần trung tính trang phục nhưng CHI TIẾT hành động)**
   - **GIỮ NGUYÊN mốc giây THẬT** từ `0.0s` đến đúng `durationSec` (KHÔNG nén 16s / 25s / 30s xuống 15.0s).
   - **CHỈ trung tính hoá loại trang phục gốc** (`áo dài`, `dress`, `skirt`, `jeans` → `the outfit`, `lower side fabric of {OUTFIT}`, `back closure of {OUTFIT}`).
   - **GIỮ TRỌN 100% hành động tay / đạo cụ / biểu cảm**: kéo khóa lưng từ eo lên gáy, búi tóc cao, cầm hộp phấn cushion dặm má, chuốt mascara, gắn bông tai, cài vòng tay ngọc trai, cầm ví clutch, tựa tay vào tủ kính/lan can, nhấc nhẹ vạt bên hông khoe độ rủ, xoay nghiêng 90° ngoái nhìn.
   - **Cắt sạch ranh giới beat gần mốc `10.0s` (và `20.0s`)** để `splitMotionIntoParts` tự chia đẹp thành `10s + phần dư` (vd: `16.3s` → `10s + 6s`; `27.4s` → `10s + 10s + 7s`).
   - **Không lặp boilerplate** kiểu `"Silent, mouth closed, no dialogue, no lip-sync, no text overlay."` ở từng beat (hệ thống tự thêm chung 1 lần ở cuối prompt).
   - **Xác nhận chính xác bộ cờ tùy chọn**:
     - `introBaseOutfit`: `false` nếu mặc sẵn sản phẩm từ `0.0s`; `true` nếu mở đầu mặc đồ mặc định/thường rồi biến hình.
     - `holdProductIntro`: `true` CHỈ KHI mở đầu cầm/giơ sản phẩm rời lên trước khi biến hình.
     - `startsFromBack`: `true` nếu giây `0.0s` quay lưng về phía máy quay.
     - `hasBackView`: `true` nếu có cảnh lộ lưng / mặt sau.
     - `hasBag`: `true` nếu nhân vật có cầm túi/ví clutch trong video.

4. **Lưu file JSON tạm & đẩy vào Video Studio**
   - Ghi JSON đã tối ưu vào `<ArtifactDirectory>/scratch/motion-<id>-refined.json` với các trường:
     `title`, `summaryVi`, `vibe`, `settingType`, `hasBackView`, `hasBag`, `introBaseOutfit`, `holdProductIntro`, `startsFromBack`, `cameraStyle`, `backgroundDescriptionEn`, `beats`, `refinedBy: "Antigravity"`.
   - Áp dụng trực tiếp lên server đang chạy:
   ```powershell
   node scripts/motion-refine-cli.mjs apply <id> <path-to-json>
   ```

5. **Báo cáo ngắn gọn bằng tiếng Việt**
   - So sánh **Trước (ChatGPT)** vs **Sau (Antigravity)**: liệt kê các động tác đã được bổ sung/làm nét.
   - Hiển thị **kế hoạch tự tách đoạn ≤10s** (`splitSummary`, vd: `Đoạn 1: 10s (8 nhịp) | Đoạn 2: 6s (6 nhịp)`).
   - Nhắc người dùng làm mới tab kho mẫu hoặc chọn lại chuyển động để thấy badge `✨ Antigravity ✓`.
