---
name: motion-prompt-refiner
description: Use this skill whenever the user runs /cm (e.g. "/cm", "/cm pending", "/cm <motionId>", "/cm <tiktok/fb-url>", "/cm nam <url>"), or asks Antigravity to directly analyze a video motion into a Muse-Pro detailed prompt (without ChatGPT) or refine an existing motion prompt against HD contact sheets.
---

# Motion Prompt Refiner & Direct Analyzer (`/cm` — Chuẩn Muse Pro)

Skill này cho phép **chính Antigravity trực tiếp tải video, soi lưới HD `0.5s/khung` (từng tấm `4×3`), và viết kịch bản chuyển động chuẩn điện ảnh cho Muse AI** — **không cần mở ChatGPT**, vẫn giữ tương thích Google Flow.

## Các cú pháp hỗ trợ
- `/cm <link TikTok/FB>` (hoặc `/cm nam <link>`): tải video thẳng vào Kho Mẫu, cắt lưới HD `0.5s`, và phân tích từ đầu tới cuối **0% ChatGPT**.
- `/cm` hoặc `/cm pending`: tìm mẫu đang chờ Antigravity mới nhất trong kho để phân tích ngay.
- `/cm <motionId>`: soi lại & nâng cấp mẫu đã có lên chuẩn **Muse Pro**.

## Quy trình thực hiện (bắt buộc đúng thứ tự)

1. **Lấy / Nhập video & cắt lưới HD `4×3` (`0.5s/khung`)**
   - Nếu người dùng gửi link mới:
     ```powershell
     node scripts/motion-refine-cli.mjs import "<url>" --gender female
     ```
     (hoặc `--gender male` nếu là video nam)
   - Nếu phân tích mẫu đang chờ / đã có trong kho:
     ```powershell
     node scripts/motion-refine-cli.mjs inspect <id|pending|latest> --extract-fine --step 0.5
     ```
   - Liệt kê tất cả mẫu trong kho khi cần: `node scripts/motion-refine-cli.mjs list`.

2. **Soi trực tiếp TOÀN BỘ tấm lưới HD bằng `read_file`**
   - Mở HẾT tất cả đường dẫn trong `fineSheetPaths` (từng tấm `fine-sheet-01.jpg`, `fine-sheet-02.jpg`...) bằng `read_file`.
   - Đối chiếu chính xác **từng mốc `0.5s`**: điểm cắt cảnh thật (`jump-cut` vs `continuous` vs `match-cut`), cỡ cảnh, góc máy, vị trí đứng trong khung hình, tay trái/phải cầm gì, hướng nhìn, biểu cảm, trạng thái tóc/vải.

3. **Danh sách 8 tiêu chí bắt buộc chuẩn Muse Pro**
   1. **Mốc giây thật & Chia hồi mượt thông minh (`partPlan` — KHÔNG cắt cứng `10s`):**
      - Giữ đúng `0.0s → durationSec` và **giữ tách riêng đầy đủ từng nhịp động tác** (KHÔNG gộp bớt nhịp làm mất chi tiết).
      - **KHÔNG** ép cứng Đoạn 1 = `10s` nếu mật độ nhịp quá dày! Hãy chọn ranh giới cắt tự nhiên theo **mạch truyện / điểm `jump-cut` / đổi cỡ cảnh** (ví dụ: hết hồi chuẩn bị cận gương sang toàn thân).
      - Bắt buộc xuất mảng **`partPlan`** trong JSON để khai báo từng hồi mượt:
        ```json
        "partPlan": [
          { "labelVi": "Hồi 1: ...", "beatRange": [0, 5], "museDurationSec": 9, "flowDurationSec": 8, "reasonVi": "..." },
          { "labelVi": "Hồi 2: ...", "beatRange": [5, 13], "museDurationSec": 12, "flowDurationSec": 10, "reasonVi": "..." }
        ]
        ```
      - **Trần thời lượng mỗi đoạn:** Muse AI tối đa **`12s/đoạn`**, Flow tối đa **`10s/đoạn`** — chọn sao cho **mỗi nhịp đều đạt `≥ 1.2s`** (hệ thống tự nắn nhẹ thời lượng các nhịp siêu ngắn `< 1s` lên `≥ 1.2s` mà không gộp nhịp).
   2. **`transition` rõ ràng trên từng beat:** `'continuous'` | `'jump-cut'` | `'match-cut'` (giúp Muse AI cắt cảnh dứt khoát thay vì tự zoom trượt giả).
   3. **`framing` + `inSceneFramingEn`:** tả rõ cỡ cảnh/góc máy ở từng beat, VÀ điền **`inSceneFramingEn`** ở cấp motion (độ cao camera, khoảng cách, tỉ lệ người trong khung 9:16, vị trí trái/giữa/phải, điểm cắt chân/đùi/toàn thân) để bước ghép ảnh KOL vào bối cảnh **khớp góc quay video gốc**.
   4. **`handsProps`:** tách rõ tay trái làm gì, tay phải làm gì, cầm đạo cụ gì & cầm ở đâu.
   5. **Diễn xuất khuôn mặt & Vi biểu cảm — Chống mặt đơ (BẮT BUỘC):**
      - **Luật vàng:** CẤM lặp lại cùng 1 kiểu *"soft smile"* qua quá 2 beat liên tiếp!
      - Phải có **`facialActingArcEn`** ở cấp motion (đường dây cảm xúc xuyên suốt cả video).
      - Trên từng beat thấy mặt, PHẢI điền rõ **`facialArc`** (trạng thái cảm xúc khớp hành động: tập trung tự nhiên/môi thả lỏng khi kéo khoá, búi tóc, dặm cushion, chuốt mascara, cài vòng tay → cười duyên/e ấp khi cài bông tai → ánh mắt ấm áp tự tin khi cầm ví nhìn máy / liếc qua vai) VÀ **`microExpressions`** (chớp mắt tự nhiên, độ thư giãn chân mày, khóe môi, độ ngẩng cằm, nghiêng đầu).
      - Chụp quay lưng hoặc cận thân cắt ngang cổ thì ghi rõ không thấy mặt.
   6. **`hairFabricPhysics`:** trạng thái tóc (gọn sau vai tránh che mặt trước, hay lúc búi tóc cao) & độ rủ/bề mặt vải (không tự bịa hoa văn trên vải trơn).
   7. **`pacing`:** nhịp độ rõ ràng (`calm unhurried motion`, `steady poised turn`, `relaxed natural pace`).
   8. **`museDirectivesEn` + `seamNotes` + `bestBackgroundSec`:** ghi rõ các lưu ý chống lỗi riêng cho Muse AI (giữ tóc nhất quán sau khi búi, không khói bụi phấn giả, **giữ 1:1 vóc dáng thật của người mẫu**), ghi neo nối `seamNotes` (cuối Part 1 → đầu Part 2), và chọn mốc `bestBackgroundSec` thoáng/dễ xoá người nhất.
   - **Trung tính hoá tên loại trang phục gốc** (`áo dài`, `dress`, `skirt` → `{OUTFIT}`, `back closure of {OUTFIT}`, `lower side fabric of {OUTFIT}`), **nhưng giữ 100% hành động tay & đạo cụ thật**.
   - **KHÔNG** lặp boilerplate `"Silent, mouth closed, no dialogue..."` ở từng beat.

4. **Lưu JSON & áp dụng trực tiếp lên Video Studio (`analysisStatus` tự chuyển `'done'`)**
   - Ghi JSON vào `<ArtifactDirectory>/scratch/motion-<id>-musepro.json` gồm:
     `title`, `summaryVi`, `vibe`, `settingType`, `bestBackgroundSec`, `hasBackView`, `hasBag`, `introBaseOutfit`, `holdProductIntro`, `startsFromBack`, `cameraStyle`, `backgroundDescriptionEn`, `inSceneFramingEn`, `facialActingArcEn`, `museDirectivesEn`, `seamNotes`, `partPlan`, `beats` (mỗi beat có `transition`, `framing`, `handsProps`, `facialArc`, `gazeExpression`, `microExpressions`, `hairFabricPhysics`, `pacing`).
   - Đẩy thẳng vào Video Studio:
     ```powershell
     node scripts/motion-refine-cli.mjs apply <id> <path-to-json>
     ```

5. **Báo cáo ngắn gọn bằng tiếng Việt**
   - Tóm tắt các nhịp chính + `inSceneFramingEn` + `seamNotes` + kế hoạch chia hồi mượt (`museSplitSummary` ≤12s/đoạn và `flowSplitSummary` ≤10s/đoạn, nêu rõ `minBeatSecActual`).
   - Nhắc người dùng làm mới tab Kho Chuyển Động để thấy badge **`✨ Antigravity · Muse Pro`** và nút **Xem trước Prompt gửi Muse AI**.
