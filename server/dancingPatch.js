// Động cơ "AI Dancing Smart Patch":
//   So sánh Video Gốc vs Video V2V đã render (qua Contact Sheet gửi Extension ChatGPT Helper — 0% API key),
//   gom CHỈ các đoạn còn sai thành lưới 2×2 (0 credit trên Google Flow), dùng chính khung V2V liền kề làm Ảnh Neo,
//   và nối lại bằng 4 lớp kỹ thuật triệt tiêu giật lag:
//     1. Boundary Optical Flow Bridge (kẹp preFrame & postFrame thật của V2V vào 2 đầu đoạn vá)
//     2. Auto Color Match (gọi colorMatchVideo theo lát V2V kề trước)
//     3. Micro-Crossfade xfade=fade 0.08–0.10s (bù chồng biên chính xác từng mili-giây, 0 lệch nhạc)
//     4. Chuẩn hoá stream đồng nhất (1080×1920, sar=1, fps, yuv420p, setpts=PTS-STARTPTS)
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import { probe, colorMatchVideo } from './ffmpeg.js';
import { layoutSpec, splitGridToFrames, assembleFramesToVideo } from './dancingFrames.js';
import { extractJsonObjectText } from './videoMotionAnalyzer.js';

export const DANCE_PATCH_GRID_PROMPT = `Exact {COLS}x{ROWS} photo grid dance-frame repair (matching surrounding V2V video seamlessly).
Inputs, in order:
- image 1 = a flush {COLS}x{ROWS} contact-sheet grid of {COUNT} sequential frames from the ORIGINAL reference dance video (left-to-right, top-to-bottom).
- image 2 = the APPROVED anchor frame taken directly from the V2V video immediately BEFORE this segment.
{PRODUCT_INPUT_LINE}
STRICT GRID LAYOUT LOCK (CRITICAL):
- Output ONE single flush {COLS}x{ROWS} grid containing EXACTLY {COUNT} equal-sized panels in the EXACT same row/column layout as image 1.
- NO outer borders, NO margins, NO white/black gaps, NO rounded corners, NO dividers, NO labels, NO numbers, NO text, NO watermarks.
- Keep each panel's EXACT body pose, arm/leg angles, hand position, head tilt, scale, camera framing, and background room layout from its matching panel in image 1.

SEAMLESS V2V IDENTITY & COLOR MATCH (CRITICAL):
- Replace the dancer in ALL {COUNT} panels with the EXACT person from image 2: identical face, eyes, nose, lips, hairstyle, skin tone, and 1:1 real KOL/KOC body proportions (never slim, flatten, shrink, or copy the original dancer's physique).
- Outfit: 100% identical to image 2{PRODUCT_REF} (exact color, fabric, sheen, cut, length, moving naturally with each pose).
- Room lighting, exposure, shadows, white balance and film grain MUST match image 2 identically across ALL {COUNT} panels so these repaired frames splice invisibly into the existing V2V video with ZERO flash or color jump.`;

const even = (n) => Math.max(2, Math.floor(Number(n) || 0) - (Math.floor(Number(n) || 0) % 2));

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, args, { windowsHide: true });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) =>
      code === 0 ? resolve({ out, err }) : reject(new Error(err.split('\n').slice(-10).join('\n') || `ffmpeg exit ${code}`)),
    );
  });
}

function buildXstackLayout(cols, rows) {
  const parts = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c === 0 ? '0' : Array.from({ length: c }, (_, k) => `w${k}`).join('+');
      const y = r === 0 ? '0' : Array.from({ length: r }, (_, k) => `h${k * cols}`).join('+');
      parts.push(`${x}_${y}`);
    }
  }
  return parts.join('|');
}

export function fillDancePatchPrompt(tpl, { cols, rows, count, hasProduct = false }) {
  return String(tpl || DANCE_PATCH_GRID_PROMPT)
    .replace(/\{COLS\}/g, String(cols))
    .replace(/\{ROWS\}/g, String(rows))
    .replace(/\{COUNT\}/g, String(count))
    .replace(/\{PRODUCT_INPUT_LINE\}/g, hasProduct ? '- image 3 = the exact outfit/product reference for fine fabric and neckline details.\n' : '')
    .replace(/\{PRODUCT_REF\}/g, hasProduct ? ' and image 3' : '');
}

/**
 * Chuẩn hoá, kẹp biên [0, durationSec] và gộp các đoạn lỗi chồng lấn / sát nhau.
 */
export function normalizePatchSegments(segments, durationSec = 10, { minLen = 0.3, mergeGap = 0.25 } = {}) {
  const dur = Math.max(0.5, Number(durationSec) || 10);
  const items = (Array.isArray(segments) ? segments : [])
    .filter((s) => s && s.enabled !== false)
    .map((s) => {
      const rawA = Number(s.startSec);
      const rawB = Number(s.endSec);
      if (!Number.isFinite(rawA) || !Number.isFinite(rawB)) return null;
      let a = Math.max(0, Math.min(dur - 0.1, rawA));
      let b = Math.max(a + minLen, Math.min(dur, rawB));
      if (b - a < minLen) a = Math.max(0, b - minLen);
      return {
        startSec: Math.round(a * 100) / 100,
        endSec: Math.round(b * 100) / 100,
        reason: String(s.reason || 'Lệch động tác / lỗi chi tiết so với video gốc').trim().slice(0, 180),
        severity: s.severity === 'high' ? 'high' : 'medium',
      };
    })
    .filter(Boolean)
    .sort((x, y) => x.startSec - y.startSec);

  const merged = [];
  for (const cur of items) {
    const prev = merged[merged.length - 1];
    if (prev && cur.startSec <= prev.endSec + mergeGap) {
      prev.endSec = Math.max(prev.endSec, cur.endSec);
      if (cur.reason && !prev.reason.includes(cur.reason)) {
        prev.reason = `${prev.reason}; ${cur.reason}`.slice(0, 220);
      }
      if (cur.severity === 'high') prev.severity = 'high';
    } else {
      merged.push({ ...cur });
    }
  }
  return merged;
}

/**
 * Sinh prompt so sánh song song [BÊN TRÁI: VIDEO GỐC | BÊN PHẢI: VIDEO V2V] gửi qua Extension ChatGPT Helper.
 */
export function buildDanceDiffPrompt({ durationSec = 10, sheetCount = 1, timestamps = [] } = {}) {
  const tsList = timestamps.map((t) => `${Number(t).toFixed(1)}s`).join(', ');
  return `Bạn là chuyên gia QA video AI Dancing. Tôi đính kèm ${sheetCount} ảnh Contact Sheet so sánh song song.
Mỗi ô vuông có 2 khung hình cạnh nhau tại CÙNG MỘT MỐC GIÂY (in chữ vàng phía trên):
- BÊN TRÁI = VIDEO GỐC (động tác chuẩn)
- BÊN PHẢI = VIDEO V2V AI VỪA RENDER (cần kiểm tra lỗi)

Tổng thời lượng video: ${Number(durationSec).toFixed(1)}s. Các mốc giây có trong ảnh: ${tsList}.

NHIỆM VỤ:
1. So sánh từng cặp [TRÁI vs PHẢI] theo đúng mốc giây.
2. **CHỈ đánh dấu những đoạn THẬT SỰ SAI RÕ RỆT** cần vá lại bằng AI ảnh:
   - Tay / chân / góc nghiêng người lệch hẳn so với video gốc (sai vũ đạo).
   - Bàn tay, ngón tay, cánh tay hoặc khuôn mặt bị méo / biến dạng / nhòe nặng.
   - Đột ngột đổi sang mặt người khác hoặc sai màu/form trang phục.
3. **BỎ QUA** các khác biệt nhỏ chấp nhận được (như thay đổi nhẹ về trang phục/khuôn mặt đúng mục tiêu V2V, ánh sáng chênh rất ít).
4. Gom các mốc sai liên tiếp thành 1 đoạn [startSec, endSec] (nới dư ±0.25s để phủ trọn động tác lỗi). Nếu cả video đều ổn thì trả mảng rỗng \`[]\`.

CHỈ TRẢ VỀ DUY NHẤT 1 BLOCK JSON HỢP LỆ:
\`\`\`json
{
  "summaryVi": "Tóm tắt ngắn gọn chất lượng video V2V (1–2 câu)",
  "badSegments": [
    {
      "startSec": 1.5,
      "endSec": 2.8,
      "severity": "high",
      "reason": "Tay trái bị lệch hướng / giơ sai so với video gốc"
    }
  ]
}
\`\`\``;
}

/**
 * Bóc tách JSON phân tích lỗi từ phản hồi ChatGPT Extension (hỗ trợ markdown fence lẫn text thừa).
 */
export function parseDanceDiffJson(rawText, { durationSec = 10 } = {}) {
  const jsonText = extractJsonObjectText(rawText);
  let data;
  try {
    data = JSON.parse(jsonText);
  } catch (e) {
    throw new Error(`Không đọc được JSON phân tích đoạn sai: ${e.message}`);
  }
  const rawList = Array.isArray(data?.badSegments)
    ? data.badSegments
    : (Array.isArray(data?.segments) ? data.segments : []);
  const badSegments = normalizePatchSegments(rawList, durationSec, { minLen: 0.3, mergeGap: 0.25 });
  const summaryVi = String(data?.summaryVi || '').trim().slice(0, 320)
    || (badSegments.length ? `Phát hiện ${badSegments.length} đoạn cần vá lại.` : 'Video V2V khớp tốt với bản gốc, không thấy lỗi lớn.');
  return { summaryVi, badSegments };
}

/**
 * Ghép các clips đã cắt thành 1 video nguồn liền mạch để timeline khớp 1:1 với video V2V đã render.
 */
export async function ensureSourceConcatVideo({ clips, workDir }) {
  if (!Array.isArray(clips) || !clips.length) throw new Error('Thiếu clip video gốc để so sánh.');
  fs.mkdirSync(workDir, { recursive: true });
  const dest = path.join(workDir, 'source-concat.mp4');
  if (clips.length === 1) {
    fs.copyFileSync(clips[0].path, dest);
    return dest;
  }
  const first = await probe(clips[0].path);
  const w = even(first.width || 720);
  const h = even(first.height || 1280);
  const fps = Math.round(first.fps || 30) || 30;
  const inputArgs = clips.flatMap((c) => ['-i', c.path]);
  const parts = clips.map((_, i) => `[${i}:v]scale=${w}:${h}:flags=lanczos:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps},format=yuv420p,setpts=PTS-STARTPTS[v${i}]`);
  const labels = clips.map((_, i) => `[v${i}]`).join('');
  const filter = `${parts.join(';')};${labels}concat=n=${clips.length}:v=1:a=0[vout]`;
  await runFfmpeg([
    '-y', ...inputArgs,
    '-filter_complex', filter,
    '-map', '[vout]',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-an',
    dest,
  ]);
  return dest;
}

/**
 * Tạo tối đa 2 ảnh Contact Sheet so sánh song song [GỐC | V2V] theo bước `stepSec` (mặc định 0.5s).
 */
export async function buildCompareSheets({ sourceVideoPath, renderedVideoPath, workDir, stepSec = 0.5 }) {
  const [srcInfo, renInfo] = await Promise.all([probe(sourceVideoPath), probe(renderedVideoPath)]);
  const dur = Math.min(srcInfo.duration || 0, renInfo.duration || 0);
  if (dur < 0.2) throw new Error('Video quá ngắn để tạo ảnh so sánh.');

  const maxPairs = 32;
  const effStep = Math.max(Number(stepSec) || 0.5, dur / (maxPairs - 1));
  const timestamps = [];
  for (let t = 0; t <= dur - 0.05 && timestamps.length < maxPairs; t += effStep) {
    timestamps.push(Math.round(t * 10) / 10);
  }
  if (!timestamps.length) timestamps.push(0);

  const pairsDir = path.join(workDir, 'compare-pairs');
  const sheetsDir = path.join(workDir, 'compare-sheets');
  fs.rmSync(pairsDir, { recursive: true, force: true });
  fs.rmSync(sheetsDir, { recursive: true, force: true });
  fs.mkdirSync(pairsDir, { recursive: true });
  fs.mkdirSync(sheetsDir, { recursive: true });

  const isPortrait = !renInfo.width || !renInfo.height || renInfo.height >= renInfo.width;
  const halfW = isPortrait ? 156 : 224;
  const halfH = isPortrait ? 276 : 126;
  const headerH = 26;
  const pairFiles = [];

  for (let i = 0; i < timestamps.length; i++) {
    const t = timestamps[i];
    const pairOut = path.join(pairsDir, `pair_${String(i).padStart(3, '0')}.jpg`);
    const label = `${t.toFixed(1)}s  GOC | V2V`;
    const filter = [
      `[0:v]scale=${halfW}:${halfH}:force_original_aspect_ratio=decrease,pad=${halfW}:${halfH}:(ow-iw)/2:(oh-ih)/2,setsar=1[l]`,
      `[1:v]scale=${halfW}:${halfH}:force_original_aspect_ratio=decrease,pad=${halfW}:${halfH}:(ow-iw)/2:(oh-ih)/2,setsar=1[r]`,
      `[l][r]hstack=inputs=2,pad=${halfW * 2}:${halfH + headerH}:0:${headerH}:color=black,drawtext=text='${label}':fontcolor=yellow:fontsize=16:x=8:y=5[out]`,
    ].join(';');
    await runFfmpeg([
      '-y',
      '-ss', t.toFixed(3), '-i', sourceVideoPath,
      '-ss', t.toFixed(3), '-i', renderedVideoPath,
      '-filter_complex', filter,
      '-map', '[out]',
      '-frames:v', '1',
      '-q:v', '3',
      pairOut,
    ]);
    pairFiles.push(pairOut);
  }

  const sheetPaths = [];
  const perSheet = 16;
  const cols = 4;
  for (let s = 0; s < pairFiles.length; s += perSheet) {
    const chunk = pairFiles.slice(s, s + perSheet);
    const rows = Math.ceil(chunk.length / cols);
    const padded = [...chunk];
    while (padded.length < rows * cols) padded.push(chunk[chunk.length - 1]);
    const sheetPath = path.join(sheetsDir, `compare_sheet_${String(sheetPaths.length + 1).padStart(2, '0')}.jpg`);
    const inputArgs = padded.flatMap((fp) => ['-i', fp]);
    const xLayout = buildXstackLayout(cols, rows);
    const filter = `${padded.map((_, i) => `[${i}:v]`).join('')}xstack=inputs=${padded.length}:layout=${xLayout}:fill=black[out]`;
    await runFfmpeg([
      '-y',
      ...inputArgs,
      '-filter_complex', filter,
      '-map', '[out]',
      '-frames:v', '1',
      '-q:v', '3',
      sheetPath,
    ]);
    sheetPaths.push(sheetPath);
  }

  return { sheetPaths, timestamps, durationSec: Math.round(dur * 1000) / 1000 };
}

/**
 * Tạo ảnh Contact Sheet phóng to độ phân giải cao (mặc định bước 0.2s, tối đa 12 cặp) quanh 1 đoạn nghi ngờ
 * để Antigravity soi trực tiếp (`read_file`) và chốt ranh giới lỗi chính xác tới 0.1s.
 */
export async function buildZoomCompareSheet({
  sourceVideoPath,
  renderedVideoPath,
  startSec = 0,
  endSec = 1.5,
  workDir,
  stepSec = 0.2,
}) {
  const [srcInfo, renInfo] = await Promise.all([probe(sourceVideoPath), probe(renderedVideoPath)]);
  const dur = Math.min(srcInfo.duration || 0, renInfo.duration || 0);
  if (dur < 0.2) throw new Error('Video quá ngắn để tạo ảnh phóng to so sánh.');

  const a = Math.max(0, Math.min(dur - 0.2, Number(startSec) || 0));
  const b = Math.min(dur, Math.max(a + 0.4, Number(endSec) || a + 1.5));
  const span = Math.max(0.2, b - a);
  const effStep = Math.max(Number(stepSec) || 0.2, span / 11);

  const timestamps = [];
  for (let t = a; t <= b - 0.01 && timestamps.length < 12; t += effStep) {
    timestamps.push(Math.round(t * 100) / 100);
  }
  if (timestamps.length < 2) {
    timestamps.push(Math.round(Math.min(dur - 0.02, b) * 100) / 100);
  }

  const pairsDir = path.join(workDir, 'zoom-pairs');
  const sheetsDir = path.join(workDir, 'compare-sheets');
  fs.rmSync(pairsDir, { recursive: true, force: true });
  fs.mkdirSync(pairsDir, { recursive: true });
  fs.mkdirSync(sheetsDir, { recursive: true });

  const isPortrait = !renInfo.width || !renInfo.height || renInfo.height >= renInfo.width;
  const halfW = isPortrait ? 240 : 320;
  const halfH = isPortrait ? 426 : 180;
  const headerH = 30;
  const pairFiles = [];

  for (let i = 0; i < timestamps.length; i++) {
    const t = timestamps[i];
    const pairOut = path.join(pairsDir, `zpair_${String(i).padStart(3, '0')}.jpg`);
    const label = `${t.toFixed(2)}s  GOC | V2V`;
    const filter = [
      `[0:v]scale=${halfW}:${halfH}:force_original_aspect_ratio=decrease,pad=${halfW}:${halfH}:(ow-iw)/2:(oh-ih)/2,setsar=1[l]`,
      `[1:v]scale=${halfW}:${halfH}:force_original_aspect_ratio=decrease,pad=${halfW}:${halfH}:(ow-iw)/2:(oh-ih)/2,setsar=1[r]`,
      `[l][r]hstack=inputs=2,pad=${halfW * 2}:${halfH + headerH}:0:${headerH}:color=black,drawtext=text='${label}':fontcolor=yellow:fontsize=20:x=10:y=6[out]`,
    ].join(';');
    await runFfmpeg([
      '-y',
      '-ss', t.toFixed(3), '-i', sourceVideoPath,
      '-ss', t.toFixed(3), '-i', renderedVideoPath,
      '-filter_complex', filter,
      '-map', '[out]',
      '-frames:v', '1',
      '-q:v', '2',
      pairOut,
    ]);
    pairFiles.push(pairOut);
  }

  const cols = Math.min(4, pairFiles.length);
  const rows = Math.ceil(pairFiles.length / cols);
  const padded = [...pairFiles];
  while (padded.length < rows * cols) padded.push(pairFiles[pairFiles.length - 1]);
  const sheetPath = path.join(sheetsDir, `zoom_sheet_${a.toFixed(1)}_${b.toFixed(1)}.jpg`);
  const inputArgs = padded.flatMap((fp) => ['-i', fp]);
  const xLayout = buildXstackLayout(cols, rows);
  const filter = `${padded.map((_, i) => `[${i}:v]`).join('')}xstack=inputs=${padded.length}:layout=${xLayout}:fill=black[out]`;
  await runFfmpeg([
    '-y',
    ...inputArgs,
    '-filter_complex', filter,
    '-map', '[out]',
    '-frames:v', '1',
    '-q:v', '2',
    sheetPath,
  ]);

  return {
    sheetPath,
    timestamps,
    startSec: Math.round(a * 100) / 100,
    endSec: Math.round(b * 100) / 100,
    durationSec: Math.round(dur * 1000) / 1000,
  };
}

/**
 * Gom tất cả đoạn sai thành lưới 2×2 / 3×3 kèm `preFramePath` (làm Ảnh Neo @Image2 + cầu nối đầu)
 * và `postFramePath` (cầu nối cuối) trích từ chính Video V2V.
 */
export async function extractPatchGrids({
  sourceVideoPath,
  renderedVideoPath,
  segments,
  workDir,
  fps = 10,
  layout = '2x2',
  fadeDur = 0.08,
}) {
  const renInfo = await probe(renderedVideoPath);
  const duration = Number(renInfo.duration || 0);
  if (duration < 0.3) throw new Error('Video V2V không hợp lệ hoặc quá ngắn.');
  const effFade = Math.max(0.04, Math.min(0.15, Number(fadeDur) || 0.08));
  const mergeGap = effFade * 2 + 0.1;
  const normSegs = normalizePatchSegments(segments, duration, { minLen: 0.3, mergeGap });
  if (!normSegs.length) throw new Error('Chưa có đoạn sai nào được chọn để vá.');

  const spec = layoutSpec(layout);
  const extractFps = Math.max(6, Math.min(24, Number(fps) || 10));
  const isPortrait = !renInfo.width || !renInfo.height || renInfo.height >= renInfo.width;
  const aspectRatio = isPortrait ? '9:16' : '16:9';
  const outW = even(renInfo.width || (isPortrait ? 1080 : 1920));
  const outH = even(renInfo.height || (isPortrait ? 1920 : 1080));
  const targetFps = Math.round(renInfo.fps || 30) || 30;
  const cellW = even(outW / spec.cols);
  const cellH = even(outH / spec.rows);

  const patchDir = path.join(workDir, 'patch-grids');
  const bridgesDir = path.join(workDir, 'patch-bridges');
  fs.rmSync(patchDir, { recursive: true, force: true });
  fs.rmSync(bridgesDir, { recursive: true, force: true });
  fs.mkdirSync(patchDir, { recursive: true });
  fs.mkdirSync(bridgesDir, { recursive: true });

  const segmentPlans = [];
  const grids = [];
  const xstackLayout = spec.perGrid > 1 ? buildXstackLayout(spec.cols, spec.rows) : '';

  for (let segIdx = 0; segIdx < normSegs.length; segIdx++) {
    const seg = normSegs[segIdx];
    const startSec = seg.startSec;
    const endSec = seg.endSec;
    const padStart = startSec < effFade + 0.08 ? 0 : Math.max(0, startSec - effFade);
    const padEnd = duration - endSec < effFade + 0.08 ? duration : Math.min(duration, endSec + effFade);
    const padDur = Math.max(0.25, padEnd - padStart);

    const preAt = Math.max(0, padStart - 0.02);
    const postAt = Math.min(Math.max(0, duration - 0.03), padEnd + 0.02);
    const preFramePath = path.join(bridgesDir, `seg_${segIdx}_pre.png`);
    const postFramePath = path.join(bridgesDir, `seg_${segIdx}_post.png`);

    await runFfmpeg([
      '-y', '-ss', preAt.toFixed(3), '-i', renderedVideoPath,
      '-frames:v', '1',
      '-vf', `scale=${outW}:${outH}:flags=lanczos:force_original_aspect_ratio=decrease,pad=${outW}:${outH}:(ow-iw)/2:(oh-ih)/2`,
      preFramePath,
    ]);
    await runFfmpeg([
      '-y', '-ss', postAt.toFixed(3), '-i', renderedVideoPath,
      '-frames:v', '1',
      '-vf', `scale=${outW}:${outH}:flags=lanczos:force_original_aspect_ratio=decrease,pad=${outW}:${outH}:(ow-iw)/2:(oh-ih)/2`,
      postFramePath,
    ]);

    const rawSegDir = path.join(patchDir, `_seg_${segIdx}`);
    fs.mkdirSync(rawSegDir, { recursive: true });
    await runFfmpeg([
      '-y',
      '-ss', padStart.toFixed(3),
      '-t', padDur.toFixed(3),
      '-i', sourceVideoPath,
      '-vf', `fps=${extractFps},scale=${cellW}:${cellH}:flags=lanczos:force_original_aspect_ratio=decrease,pad=${cellW}:${cellH}:(ow-iw)/2:(oh-ih)/2`,
      '-q:v', '1',
      path.join(rawSegDir, 'f_%05d.png'),
    ]);

    const rawFiles = fs.readdirSync(rawSegDir).filter((f) => /^f_\d+\.png$/i.test(f)).sort().map((f) => path.join(rawSegDir, f));
    if (!rawFiles.length) throw new Error(`Không tách được khung hình ở đoạn ${startSec.toFixed(1)}–${endSec.toFixed(1)}s`);

    const segGridIndices = [];
    for (let s = 0; s < rawFiles.length; s += spec.perGrid) {
      const chunk = rawFiles.slice(s, s + spec.perGrid);
      const validCount = chunk.length;
      const gIdx = grids.length;
      const gridPath = path.join(patchDir, `seg${segIdx}_grid${gIdx}.png`);

      if (spec.perGrid === 1) {
        fs.copyFileSync(chunk[0], gridPath);
      } else {
        const padded = [...chunk];
        while (padded.length < spec.perGrid) padded.push(chunk[chunk.length - 1]);
        const inputArgs = padded.flatMap((fp) => ['-i', fp]);
        const labels = padded.map((_, i) => `[${i}:v]`).join('');
        const filter = `${labels}xstack=inputs=${spec.perGrid}:layout=${xstackLayout}:fill=black[out]`;
        await runFfmpeg([
          '-y', ...inputArgs,
          '-filter_complex', filter,
          '-map', '[out]',
          '-frames:v', '1',
          gridPath,
        ]);
      }

      grids.push({
        index: gIdx,
        segIdx,
        gridPath,
        preFramePath,
        postFramePath,
        validCount,
        startSec,
        endSec,
        padStart,
        padEnd,
        reason: seg.reason,
      });
      segGridIndices.push(gIdx);
    }

    segmentPlans.push({
      segIdx,
      startSec,
      endSec,
      padStart,
      padEnd,
      padDur,
      reason: seg.reason,
      preFramePath,
      postFramePath,
      gridIndices: segGridIndices,
    });
    fs.rmSync(rawSegDir, { recursive: true, force: true });
  }

  return {
    aspectRatio,
    outW,
    outH,
    targetFps,
    duration,
    fps: extractFps,
    layout: spec === layoutSpec('3x3') ? '3x3' : (spec === layoutSpec('1x1') ? '1x1' : '2x2'),
    cols: spec.cols,
    rows: spec.rows,
    perGrid: spec.perGrid,
    fadeDur: effFade,
    segmentPlans,
    grids,
  };
}

/**
 * Ghép các đoạn vá đã sửa bằng Flow (0 credit) trở lại Video V2V gốc bằng 4 lớp chống giật lag:
 *   1. Boundary Optical Flow Bridge (kẹp preFrame & postFrame thật của V2V vào 2 đầu chuỗi frame vá)
 *   2. Auto Color Match (colorMatchVideo theo đoạn V2V liền kề)
 *   3. Micro-Crossfade xfade=fade (0.08–0.10s) triệt tiêu ranh giới cứng, bù chính xác timestamp gốc
 *   4. Chuẩn hoá stream đồng nhất (sar=1, fps, yuv420p, setpts=PTS-STARTPTS) + giữ nguyên âm thanh gốc
 */
export async function stitchPatchedVideo({
  renderedVideoPath,
  patchPlan,
  gridImagePathsByIndex,
  workDir,
  smoothMode = 'mci',
  fadeDur = null,
  dest,
}) {
  const renInfo = await probe(renderedVideoPath);
  const outW = even(renInfo.width || patchPlan.outW || 1080);
  const outH = even(renInfo.height || patchPlan.outH || 1920);
  const targetFps = Math.round(renInfo.fps || patchPlan.targetFps || 30) || 30;
  const totalDur = Number(renInfo.duration || patchPlan.duration || 0);
  const effFade = Math.max(0.04, Math.min(0.15, Number(fadeDur ?? patchPlan.fadeDur) || 0.08));

  const stitchDir = path.join(workDir, 'stitch-tmp');
  fs.rmSync(stitchDir, { recursive: true, force: true });
  fs.mkdirSync(stitchDir, { recursive: true });

  const segClipMap = new Map();
  for (const seg of patchPlan.segmentPlans) {
    const segFramesDir = path.join(stitchDir, `seg_${seg.segIdx}_frames`);
    fs.mkdirSync(segFramesDir, { recursive: true });

    // Lớp 1: kẹp preFrame của V2V vào frame_00001
    fs.copyFileSync(seg.preFramePath, path.join(segFramesDir, 'frame_00001.png'));
    let cursor = 2;

    for (const gIdx of seg.gridIndices) {
      const gridPath = gridImagePathsByIndex[gIdx];
      const gridMeta = patchPlan.grids.find((g) => g.index === gIdx);
      if (!gridPath || !fs.existsSync(gridPath)) {
        throw new Error(`Thiếu ảnh lưới vá #${gIdx + 1} để ghép video.`);
      }
      const emitted = await splitGridToFrames({
        gridImagePath: gridPath,
        cols: patchPlan.cols,
        rows: patchPlan.rows,
        validCount: gridMeta?.validCount || patchPlan.perGrid,
        outDir: segFramesDir,
        startNumber: cursor,
        outW,
        outH,
        trimPct: 0.012,
      });
      cursor += emitted.length;
    }

    // Kẹp postFrame của V2V vào cuối chuỗi frame để Optical Flow bắt điểm hạ mượt về V2V
    fs.copyFileSync(seg.postFramePath, path.join(segFramesDir, `frame_${String(cursor).padStart(5, '0')}.png`));
    const totalSegFrames = cursor;

    const rawPatch = path.join(stitchDir, `seg_${seg.segIdx}_raw.mp4`);
    await assembleFramesToVideo({
      framesDir: segFramesDir,
      frameCount: totalSegFrames,
      extractFps: patchPlan.fps || 10,
      targetFps,
      smoothMode: smoothMode === 'blend' ? 'blend' : 'mci',
      targetDuration: seg.padDur,
      outW,
      outH,
      audioFile: null,
      dest: rawPatch,
    });

    // Lớp 2: Auto Color Match theo lát V2V kề trước (hoặc sau nếu vá từ giây 0)
    let finalPatch = rawPatch;
    const refStart = seg.padStart >= 0.4 ? seg.padStart - 0.5 : Math.min(totalDur - 0.2, seg.padEnd + 0.05);
    const refDur = Math.max(0.2, Math.min(0.6, totalDur - refStart));
    if (refDur >= 0.15) {
      const refSlice = path.join(stitchDir, `seg_${seg.segIdx}_ref.mp4`);
      const matchedPatch = path.join(stitchDir, `seg_${seg.segIdx}_matched.mp4`);
      try {
        await runFfmpeg([
          '-y', '-ss', refStart.toFixed(3), '-t', refDur.toFixed(3), '-i', renderedVideoPath,
          '-vf', `scale=${outW}:${outH}:flags=lanczos,setsar=1,fps=${targetFps},format=yuv420p`,
          '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-an',
          refSlice,
        ]);
        const cm = await colorMatchVideo(refSlice, rawPatch, matchedPatch, { includeTop: true, matchSaturation: true });
        if (cm?.applied && fs.existsSync(matchedPatch)) finalPatch = matchedPatch;
      } catch (e) {
        console.error(`Color match đoạn vá #${seg.segIdx + 1} bỏ qua:`, e.message);
      }
    }

    const pInfo = await probe(finalPatch);
    segClipMap.set(seg.segIdx, { file: finalPatch, duration: seg.padDur, rawDuration: pInfo.duration || seg.padDur, seg });
  }

  // Lớp 3 & 4: Dựng timeline nối liền [V2V giữ lại] <-> [Đoạn vá] với xfade=fade chính xác từng ms
  const pieces = [];
  let tCursor = 0;
  for (const seg of patchPlan.segmentPlans) {
    if (seg.padStart > 0 && seg.startSec - tCursor >= 0.08) {
      pieces.push({ kind: 'v2v', start: tCursor, end: seg.startSec, duration: seg.startSec - tCursor });
    }
    const patch = segClipMap.get(seg.segIdx);
    pieces.push({
      kind: 'patch',
      file: patch.file,
      duration: patch.duration,
      overlapLeft: seg.padStart > 0 && pieces.length > 0 ? Math.min(effFade, seg.startSec - seg.padStart) : 0,
    });
    tCursor = seg.endSec;
  }
  const lastSeg = patchPlan.segmentPlans[patchPlan.segmentPlans.length - 1];
  if (lastSeg.padEnd < totalDur && totalDur - tCursor >= 0.08) {
    pieces.push({
      kind: 'v2v',
      start: tCursor,
      end: totalDur,
      duration: totalDur - tCursor,
      overlapLeft: Math.min(effFade, lastSeg.padEnd - lastSeg.endSec),
    });
  }

  const inputArgs = ['-i', renderedVideoPath];
  const filterParts = [];
  const pieceLabels = [];
  let nextInputIdx = 1;

  for (let i = 0; i < pieces.length; i++) {
    const pc = pieces[i];
    const lbl = `[p${i}]`;
    if (pc.kind === 'v2v') {
      filterParts.push(
        `[0:v]trim=start=${pc.start.toFixed(4)}:end=${pc.end.toFixed(4)},setpts=PTS-STARTPTS,scale=${outW}:${outH}:flags=lanczos,setsar=1,fps=${targetFps},format=yuv420p${lbl}`,
      );
    } else {
      inputArgs.push('-i', pc.file);
      // Bù chính xác phần thiếu ~1 frame do minterpolate kết thúc ở frame cuối để khớp tuyệt đối timestamp âm thanh gốc
      filterParts.push(
        `[${nextInputIdx}:v]scale=${outW}:${outH}:flags=lanczos,setsar=1,fps=${targetFps},tpad=stop_mode=clone:stop_duration=0.5,trim=duration=${pc.duration.toFixed(4)},setpts=PTS-STARTPTS,format=yuv420p${lbl}`,
      );
      nextInputIdx++;
    }
    pieceLabels.push(lbl);
  }

  let finalLabel = pieceLabels[0];
  if (pieces.length > 1) {
    let runningDur = pieces[0].duration;
    for (let i = 1; i < pieces.length; i++) {
      const prevDur = pieces[i - 1].duration;
      const curDur = pieces[i].duration;
      const wanted = pieces[i].overlapLeft || effFade;
      const d = Math.max(0.03, Math.min(wanted, prevDur * 0.35, curDur * 0.35, runningDur * 0.5));
      const offset = Math.max(0, runningDur - d);
      const outLbl = i === pieces.length - 1 ? '[vout]' : `[x${i}]`;
      filterParts.push(`${finalLabel}${pieceLabels[i]}xfade=transition=fade:duration=${d.toFixed(4)}:offset=${offset.toFixed(4)}${outLbl}`);
      finalLabel = outLbl;
      runningDur = runningDur + curDur - d;
    }
  } else {
    finalLabel = pieceLabels[0];
  }

  await runFfmpeg([
    '-y',
    ...inputArgs,
    '-filter_complex', filterParts.join(';'),
    '-map', finalLabel,
    ...(renInfo.hasAudio ? ['-map', '0:a:0', '-c:a', 'aac', '-b:a', '192k', '-shortest'] : ['-an']),
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-crf', '17',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    dest,
  ]);

  const outInfo = await probe(dest);
  return {
    outputPath: dest,
    duration: outInfo.duration,
    width: outInfo.width,
    height: outInfo.height,
    fps: outInfo.fps,
    hasAudio: outInfo.hasAudio,
    patchedCount: patchPlan.segmentPlans.length,
  };
}
