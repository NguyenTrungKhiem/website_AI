---
name: muse-video-qa
description: Use this skill whenever the user runs /qv (e.g. "/qv", "/qv <runId>", "/qv <runId> part2", "/qv latest"), pastes a /qv command from Video Studio, or asks Antigravity to inspect a rendered Muse AI / Flow video part (including seam transitions between Part k-1 and Part k), fix defects in its prompt, and retry until the user approves.
---

# Muse Video Part QA, Seam Check & Prompt Fix (`/qv`)

Skill này để **chính Antigravity** soi từng khung hình của **MỌI phân cảnh** (`Part 1`, `Part 2`, `Part 3` / `Scene 1..3`), kiểm tra **điểm nối giữa 2 đoạn (`seam-compare.png`)**, đối chiếu ảnh tham chiếu gốc & ghi chú của người dùng, sửa prompt (và `duration` nếu nhịp quá nhanh) và đẩy chạy lại trên tab **Muse AI cá nhân (VPN Mỹ)** cho tới khi người dùng duyệt đạt.

## Quy trình thực hiện (bắt buộc đúng thứ tự)

1. **Lấy trọn gói dữ liệu kiểm định**
   ```powershell
   node scripts/muse-qa-cli.mjs inspect <runId|latest> [partKey]
   ```
   - Hỗ trợ chỉ định rõ phân cảnh: `/qv <runId> part2`, `/qv <runId> part3`, `/qv <runId> scene2`.
   - Nếu bỏ trống `partKey`, CLI tự ưu tiên phân cảnh người dùng vừa bấm nút **🔍 Nhờ Antigravity kiểm tra & sửa chạy lại**.
   - Đọc kỹ `userNote`, `promptSent`, `attemptN`, `history`, và `seam` (nếu là phân cảnh `>= 2`).

2. **Soi trực tiếp toàn bộ hình ảnh bằng `read_file`**
   - Mở TOÀN BỘ `sheetPaths` (Contact Sheet `0.5s`/khung có timestamp vàng).
   - Mở `lastFramePath` (khung cuối độ phân giải gốc).
   - **BẮT BUỘC khi `seam` tồn tại (`Part 2`, `Part 3`…):** mở **`seam.seamComparePath`** (lưới 2×3: hàng trên = 3 khung cuối phân cảnh trước `-0.8s | -0.4s | END`, hàng dưới = 3 khung đầu phân cảnh này `0.0s | +0.4s | +0.8s`), kèm `seam.prevEndFramePath` & `seam.currStartFramePath` nếu cần soi kỹ mặt/ví/áo!
   - Mở các ảnh tham chiếu gốc trong `refImages` và `motionSheetPaths` (nếu có).

3. **Chẩn đoán chính xác theo 8 tiêu chí**
   1. **Khuôn mặt & vóc dáng KOL 1:1** (không đổi mặt, không bóp dáng).
   2. **Trang phục chính xác** (màu, chất liệu, trơn/hoạ tiết — bắt chặt lỗi tự bịa hoa thêu, lệch cổ/tay/tà).
   3. **Bàn tay & giải phẫu tự nhiên** (đặc biệt lỗi tay kẹp/gập dị dạng, thừa ngón, vén tóc trước khi kéo khoá).
   4. **Đúng kịch bản động tác & nhịp độ mượt** (nếu dồn quá nhiều cảnh khiến video vội → nâng `"duration"` lên `12s`/`15s`).
   5. **Bối cảnh & sạch hình** (không giật nền, không chữ rác, không logo/mascot Muse AI, không vệt phấn/kem loang trên mặt).
   6. **Khung hình cuối (`lastFramePath`)** sạch, nét, đúng tư thế.
   7. **Điểm nối giữa 2 đoạn (`seam.seamComparePath` — bắt buộc cho Part ≥ 2):**
      - So **cỡ khung & headroom** (chống lỗi cuối Part 1 toàn thân → đầu Part 2 zoom sát cắt trán/đầu).
      - So **tính liên tục tư thế, tóc** (búi cao giữ nguyên không tự xõa lại), **đạo cụ** (ví clutch, vòng tay, bông tai không biến mất/tự mọc), **vị trí đứng & ánh sáng/tông màu tủ kính**.
      - Đối chiếu `motionSheetPaths`: nếu video mẫu nối **liền mạch**, ép `0.0s–0.4s` khớp tuyệt đối `startFrame` rồi mới chuyển động; nếu video mẫu có **cú cắt cảnh có chủ đích**, viết rõ **clean hard jump cut** giữ đủ headroom & nhất quán 100% tóc/đồ/phụ kiện/màu sắc.
   8. **Diễn xuất khuôn mặt & Chống mặt đơ (`Facial Acting & Natural Expression` — bắt buộc):**
      - Soi xem mặt nhân vật có bị **đơ cứng như tượng sáp**, **cười công nghiệp lặp lại 1 kiểu** suốt video, hay **cười sai tình huống** (VD đang chuốt mascara / cài vòng / cúi nhìn vẫn cười nhìn chằm chằm ống kính) không.
      - Kiểm tra ánh mắt có thần, có chuyển động đầu/mắt & nhịp chớp mắt tự nhiên khớp từng hành động; nếu đơ thì vá đích danh `Facial acting & gaze` + `Micro-expressions` cho từng mốc giây trong `revisedPrompt`.

4. **Viết `revisedPrompt` (+ `duration` tuỳ chọn) & đẩy chạy lại**
   - Giữ nguyên mọi phần đang làm tốt, vá đích danh lỗi theo mốc giây & điểm nối, tránh từ vi phạm policy.
   - Ghi JSON vào `<ArtifactDirectory>/scratch/qa-<runId>-<partKey>.json`:
     ```json
     {
       "diagnosisVi": "Tóm tắt ngắn gọn lỗi nội dung + lỗi điểm nối và hướng sửa...",
       "issues": [
         "Điểm nối P1→P2 (0.0s): bị zoom cận cắt trán, mất ví clutch trắng so với khung cuối P1",
         "..."
       ],
       "duration": "12s",
       "revisedPrompt": "Full clean revised prompt keeping exact @Image references...",
       "reviewer": "Antigravity"
     }
     ```
   - Đẩy job quay lại Muse AI / Flow:
     ```powershell
     node scripts/muse-qa-cli.mjs retry <runId> <partKey> <path-to-json>
     ```

5. **Báo cáo ngắn gọn bằng tiếng Việt**
   - Liệt kê các lỗi nội dung + điểm nối đã thấy (theo mốc giây) và cách đã vá.
   - Xác nhận job đã quay lại hàng đợi (`🔄 Lần N+1`) trên tab `muse.ai` cá nhân — sau khi tải xong, phân cảnh đó sẽ **tự dừng lại** để bạn duyệt lại (kèm nút **`🔗 Soi điểm nối`**).
