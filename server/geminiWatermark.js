import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';
import { buildStarMaskAndSdf, buildVideoAlphaPatchRgb, buildVideoRimMaskRgb } from './geminiAlphaMask.js';

const ffprobePath = ffprobeStatic.path;

// ---------- Tiện ích chạy FFmpeg / đọc kích thước ảnh ----------

function runFfmpegBuffer(args, inputBuf = null) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, args, { windowsHide: true });
    const chunks = [];
    let err = '';
    p.stdout.on('data', (d) => chunks.push(d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(err.split('\n').slice(-6).join('\n') || `ffmpeg exit ${code}`));
    });
    if (inputBuf) {
      p.stdin.on('error', () => {});
      p.stdin.end(inputBuf);
    }
  });
}

function readDimensionsFromHeader(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const b = Buffer.alloc(64);
    const n = fs.readSync(fd, b, 0, 64, 0);
    if (n >= 24 && b.toString('hex', 0, 8) === '89504e470d0a1a0a') {
      return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), format: 'png' };
    }
    if (n >= 2 && b[0] === 0xff && b[1] === 0xd8) {
      fs.closeSync(fd);
      fd = null;
      const full = fs.readFileSync(filePath);
      let i = 2;
      while (i + 9 < full.length) {
        if (full[i] !== 0xff) break;
        const marker = full[i + 1];
        if (marker === 0xd9 || marker === 0xda) break;
        const len = full.readUInt16BE(i + 2);
        if (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf)
        ) {
          return { height: full.readUInt16BE(i + 5), width: full.readUInt16BE(i + 7), format: 'jpg' };
        }
        if (len < 2) break;
        i += 2 + len;
      }
      return null;
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd != null) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

export async function probeImageDimensions(filePath) {
  const fast = readDimensionsFromHeader(filePath);
  if (fast && fast.width > 0 && fast.height > 0) return fast;
  return new Promise((resolve, reject) => {
    const p = spawn(
      ffprobePath,
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', filePath],
      { windowsHide: true },
    );
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error(err || `ffprobe exit ${code}`));
      try {
        const s = JSON.parse(out).streams?.[0];
        if (!s?.width || !s?.height) return reject(new Error('Không đọc được kích thước ảnh'));
        const ext = path.extname(filePath).toLowerCase().replace('.', '');
        resolve({ width: Number(s.width), height: Number(s.height), format: ext || 'png' });
      } catch (e) {
        reject(e);
      }
    });
  });
}

async function readCropRgb24(filePath, x, y, w, h, { frameTime = null } = {}) {
  const args = ['-hide_banner', '-loglevel', 'error'];
  if (frameTime != null) args.push('-ss', String(frameTime));
  args.push('-i', filePath);
  if (frameTime != null) args.push('-frames:v', '1');
  args.push('-vf', `crop=${w}:${h}:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-');
  const buf = await runFfmpegBuffer(args);
  if (buf.length < w * h * 3) {
    throw new Error(`Không trích được vùng ảnh ${w}x${h} (nhận ${buf.length} bytes)`);
  }
  return buf;
}

// ---------- Danh sách vị trí ứng viên ngôi sao Gemini / Google Flow ----------

/**
 * Trả về các vị trí ứng viên (toạ độ tâm cx, cy và kích thước tham chiếu size) nơi ngôi sao 4 cánh xuất hiện:
 * 1. Google Flow (Nano Banana 2.1 / 3 & Veo): vị trí tỷ lệ chuẩn (600/720, 1160/1280) dọc hoặc (1188/1280, 628/720) ngang.
 * 2. Gemini Web / Imagen chuẩn: 48×48 cách lề 32px (≤1024) hoặc 96×96 cách lề 64px (>1024).
 */
export function getCandidateAnchors(width, height) {
  const anchors = [];
  const isPortrait = height >= width;
  const minSide = Math.min(width, height);
  const ratio = width / Math.max(1, height);

  if (isPortrait) {
    anchors.push({
      name: 'flow-portrait',
      cx: (600 / 720) * width,
      cy: (1160 / 1280) * height,
      size: (112 / 1530) * width,
    });
  } else {
    anchors.push({
      name: 'flow-landscape',
      cx: (1188 / 1280) * width,
      cy: (628 / 720) * height,
      size: (112 / 1530) * height,
    });
  }

  // Ảnh vuông (1:1) do Flow tạo có thể đặt sao gần góc hơn một chút
  if (ratio >= 0.85 && ratio <= 1.18) {
    anchors.push({
      name: 'flow-square',
      cx: 0.885 * width,
      cy: 0.885 * height,
      size: (112 / 1530) * minSide,
    });
  }

  // Vị trí chuẩn của Gemini Web (gemini.google.com) / Imagen
  if (width > 1024 && height > 1024) {
    anchors.push({
      name: 'gemini-web-96',
      cx: width - 112,
      cy: height - 112,
      size: 105,
    });
  } else {
    anchors.push({
      name: 'gemini-web-48',
      cx: width - 56,
      cy: height - 56,
      size: 52.7,
    });
  }

  // Loại trùng các ứng viên nằm sát nhau (< 14px & chênh size < 15%)
  const deduped = [];
  for (const a of anchors) {
    if (a.size < 18 || a.cx < a.size * 0.5 || a.cy < a.size * 0.5) continue;
    const dup = deduped.some(
      (b) => Math.hypot(a.cx - b.cx, a.cy - b.cy) < 14 && Math.abs(a.size - b.size) / Math.max(1, b.size) < 0.15,
    );
    if (!dup) deduped.push(a);
  }
  return deduped;
}

// ---------- Bộ lõi: Tự động dò tâm/alpha chính xác & Khử trộn ngược + Viền vi điểm ----------

/**
 * Ước lượng độ đục alpha không thiên lệch (unbiased) từ các cặp pixel vuông góc biên sao:
 * pixel trong lõi (2.5 <= d <= 6.5) so với pixel ngoài nền (-7 <= d <= -2.5),
 * đồng thời kiểm tra tính nhất quán trên cả 4 góc phần tư để chống nhận nhầm nét vẽ/viền áo.
 */
function estimateAlphaAt(rgb, W, H, cx, cy, size) {
  const { M, dist } = buildStarMaskAndSdf(size, cx - Math.round(cx), cy - Math.round(cy));
  const x0 = Math.round(cx) - ((M - 1) >> 1);
  const y0 = Math.round(cy) - ((M - 1) >> 1);
  const halfM = (M - 1) * 0.5;
  const step = Math.max(4, Math.round(size * 0.08));
  const dirs = [
    [step, 0], [-step, 0], [0, step], [0, -step],
    [step, step], [-step, step], [step, -step], [-step, -step],
  ];

  const ratios = [];
  const quadRatios = [[], [], [], []];

  for (let y = step; y < M - step; y++) {
    const iy = y0 + y;
    if (iy < step || iy >= H - step) continue;
    for (let x = step; x < M - step; x++) {
      const ix = x0 + x;
      if (ix < step || ix >= W - step) continue;
      const dIn = dist[y * M + x];
      if (dIn < 2.5 || dIn > 6.5) continue;

      let bestOx = 0;
      let bestOy = 0;
      let minD = 0;
      for (let k = 0; k < dirs.length; k++) {
        const [ox, oy] = dirs[k];
        const dOut = dist[(y + oy) * M + (x + ox)];
        if (dOut < -2.5 && dOut < minD) {
          minD = dOut;
          bestOx = ox;
          bestOy = oy;
        }
      }
      if (!bestOx && !bestOy) continue;

      const pIn = (iy * W + ix) * 3;
      const pOut = ((iy + bestOy) * W + (ix + bestOx)) * 3;
      const qIdx = (y >= halfM ? 2 : 0) + (x >= halfM ? 1 : 0);

      for (let ch = 0; ch < 3; ch++) {
        const vIn = rgb[pIn + ch];
        const vOut = rgb[pOut + ch];
        if (vOut < 232 && vIn < 252) {
          const r = (vIn - vOut) / (255 - vOut);
          ratios.push(r);
          quadRatios[qIdx].push(r);
        }
      }
    }
  }

  if (ratios.length < 24) {
    return { alpha: 0, n: ratios.length, quadsPositive: 0, usableQuads: 0 };
  }

  ratios.sort((a, b) => a - b);
  const lo = Math.floor(ratios.length * 0.40);
  const hi = Math.max(lo + 1, Math.ceil(ratios.length * 0.60));
  let sum = 0;
  for (let i = lo; i < hi; i++) sum += ratios[i];
  const alpha = sum / (hi - lo);

  let usableQuads = 0;
  let quadsPositive = 0;
  for (let q = 0; q < 4; q++) {
    const arr = quadRatios[q];
    if (arr.length < 6) continue;
    usableQuads++;
    arr.sort((a, b) => a - b);
    const qMed = arr[arr.length >> 1];
    if (qMed > 0.08) quadsPositive++;
  }

  return { alpha, n: ratios.length, quadsPositive, usableQuads };
}

/**
 * Đo mức giảm độ gãy sáng tại biên ngôi sao sau khi khử trộn ngược với bộ tham số (cx, cy, size, alpha).
 * Không clamp về 0 trong phép đo để tránh thiên lệch trên nền đen.
 */
function evaluateBoundaryLoss(rgb, W, H, cx, cy, size, alpha) {
  const { M, mask, dist } = buildStarMaskAndSdf(size, cx - Math.round(cx), cy - Math.round(cy));
  const x0 = Math.round(cx) - ((M - 1) >> 1);
  const y0 = Math.round(cy) - ((M - 1) >> 1);
  let loss = 0;
  let rawLoss = 0;
  let cnt = 0;
  const dirs = [[1, 0], [0, 1], [3, 0], [0, 3]];

  for (let y = 3; y < M - 3; y++) {
    const iy = y0 + y;
    if (iy < 3 || iy >= H - 3) continue;
    for (let x = 3; x < M - 3; x++) {
      const ix = x0 + x;
      if (ix < 3 || ix >= W - 3) continue;
      const d = dist[y * M + x];
      if (Math.abs(d) > 3.5) continue;
      const a1 = mask[y * M + x] * alpha;
      const p1 = (iy * W + ix) * 3;

      for (let k = 0; k < dirs.length; k++) {
        const [ox, oy] = dirs[k];
        const a2 = mask[(y + oy) * M + (x + ox)] * alpha;
        if (Math.abs(a1 - a2) < 0.08) continue;
        const p2 = ((iy + oy) * W + (ix + ox)) * 3;
        const inv1 = 1 / (1 - a1);
        const inv2 = 1 / (1 - a2);
        // Quy đổi sai số về thang độ sáng gốc (forward-scale) để hệ số 1/(1-a) không khuếch đại nhiễu nền lá/vải khi alpha cao (0.5–0.75)
        const fwdScale = Math.sqrt((1 - a1) * (1 - a2));

        for (let ch = 0; ch < 3; ch++) {
          const v1 = rgb[p1 + ch];
          const v2 = rgb[p2 + ch];
          if (v1 >= 252 || v2 >= 252) continue;
          const u1 = (v1 - a1 * 255) * inv1;
          const u2 = (v2 - a2 * 255) * inv2;
          loss += Math.abs(u1 - u2) * fwdScale;
          rawLoss += Math.abs(v1 - v2);
          cnt++;
        }
      }
    }
  }

  if (cnt < 40) return { score: -1, loss: 1e9, rawLoss: 0, cnt };
  return {
    score: (rawLoss - loss) / Math.max(1, rawLoss),
    loss: loss / cnt,
    rawLoss: rawLoss / cnt,
    cnt,
    M,
    mask,
    dist,
    x0,
    y0,
  };
}

/**
 * Dò tìm và căn chỉnh sub-pixel ngôi sao 4 cánh trong vùng ROI rgb24.
 * Trả về { detected: false } nếu không thấy ngôi sao thật (đảm bảo idempotent — chạy nhiều lần không hỏng ảnh).
 */
export function detectStarInPatch(rgb, W, H, guessCx, guessCy, guessSize, { minScore = 0.28, minDrop = 3.2, searchRadius = 10, allowTexturedAnchor = true } = {}) {
  const initEst = estimateAlphaAt(rgb, W, H, guessCx, guessCy, guessSize);
  const initAlpha = initEst.alpha >= 0.10 && initEst.alpha <= 0.90 ? initEst.alpha : 0.32;

  // 1. Quét thô (bước 2px trong ±searchRadius)
  let best = { score: -1, cx: guessCx, cy: guessCy, size: guessSize, alpha: initAlpha };
  for (let dy = -searchRadius; dy <= searchRadius; dy += 2) {
    for (let dx = -searchRadius; dx <= searchRadius; dx += 2) {
      const r = evaluateBoundaryLoss(rgb, W, H, guessCx + dx, guessCy + dy, guessSize, initAlpha);
      if (r.score > best.score) {
        best = { ...r, cx: guessCx + dx, cy: guessCy + dy, size: guessSize, alpha: initAlpha };
      }
    }
  }

  // Ước lượng lại alpha không thiên lệch tại tâm thô
  const midEst = estimateAlphaAt(rgb, W, H, best.cx, best.cy, best.size);
  if (midEst.alpha < 0.09 || midEst.alpha > 0.93 || midEst.n < 24) {
    return { detected: false, reason: 'alpha-out-of-range', alpha: midEst.alpha, score: best.score };
  }
  const curAlpha = midEst.alpha;

  // 2. Căn chỉnh tinh (dx, dy bước 0.5px; size ±5%)
  const bcx = best.cx;
  const bcy = best.cy;
  best = { score: -1, cx: bcx, cy: bcy, size: guessSize, alpha: curAlpha };
  for (const sMult of [0.95, 0.975, 1.0, 1.025, 1.05]) {
    const sTry = guessSize * sMult;
    for (let dy = -2.5; dy <= 2.5; dy += 0.5) {
      for (let dx = -2.5; dx <= 2.5; dx += 0.5) {
        const r = evaluateBoundaryLoss(rgb, W, H, bcx + dx, bcy + dy, sTry, curAlpha);
        if (r.score > best.score) {
          best = { ...r, cx: bcx + dx, cy: bcy + dy, size: sTry, alpha: curAlpha };
        }
      }
    }
  }

  // 3. Ước lượng alpha chuẩn lần cuối & vi chỉnh sub-pixel 0.25px
  const exactEst = estimateAlphaAt(rgb, W, H, best.cx, best.cy, best.size);
  const refinedAlpha = exactEst.n >= 24 ? exactEst.alpha : curAlpha;
  const fcx = best.cx;
  const fcy = best.cy;
  const fsz = best.size;
  best = { ...evaluateBoundaryLoss(rgb, W, H, fcx, fcy, fsz, refinedAlpha), cx: fcx, cy: fcy, size: fsz, alpha: refinedAlpha };

  for (const dsz of [-1.0, -0.5, 0, 0.5, 1.0]) {
    for (let dy = -0.5; dy <= 0.5; dy += 0.25) {
      for (let dx = -0.5; dx <= 0.5; dx += 0.25) {
        const r = evaluateBoundaryLoss(rgb, W, H, fcx + dx, fcy + dy, fsz + dsz, refinedAlpha);
        if (r.score > best.score) {
          best = { ...r, cx: fcx + dx, cy: fcy + dy, size: fsz + dsz, alpha: refinedAlpha };
        }
      }
    }
  }

  // Chốt alpha cuối cùng ngay tại vị trí sub-pixel tối ưu
  const finalEst = estimateAlphaAt(rgb, W, H, best.cx, best.cy, best.size);
  if (finalEst.n >= 24) best.alpha = finalEst.alpha;

  // Kiểm tra chốt an toàn chống nhận nhầm (idempotency + 4-quadrant consistency)
  const drop = (best.rawLoss || 0) - (best.loss || 0);
  const anchorDist = Math.hypot(best.cx - guessCx, best.cy - guessCy);
  const minPositiveQuads = finalEst.usableQuads >= 4 ? 3 : Math.max(2, finalEst.usableQuads);
  const standardHit =
    best.alpha >= 0.11 &&
    best.alpha <= 0.92 &&
    best.score >= minScore &&
    drop >= minDrop &&
    finalEst.quadsPositive >= minPositiveQuads;
  // Nhánh phụ chặt chẽ cho sao nằm đúng vị trí chuẩn Flow/Gemini nhưng đè lên nền gạch lát / vỉa hè sáng nhiều vân
  const texturedAnchorHit =
    allowTexturedAnchor &&
    anchorDist <= 4.5 &&
    best.alpha >= 0.25 &&
    best.alpha <= 0.90 &&
    best.score >= 0.08 &&
    drop >= 1.8 &&
    finalEst.usableQuads >= 3 &&
    finalEst.quadsPositive === finalEst.usableQuads;
  const detected = standardHit || texturedAnchorHit;

  return {
    detected,
    cx: best.cx,
    cy: best.cy,
    size: best.size,
    alpha: best.alpha,
    score: best.score,
    rawLoss: best.rawLoss,
    afterLoss: best.loss,
    drop,
    quadsPositive: finalEst.quadsPositive,
    usableQuads: finalEst.usableQuads,
    M: best.M,
    mask: best.mask,
    dist: best.dist,
    x0: best.x0,
    y0: best.y0,
  };
}

/**
 * Khử trộn ngược Alpha + Vi-nội suy Laplace riêng cho đúng dải viền chống răng cưa (~1.5px) và điểm lóa trắng (≥253).
 * Giữ nguyên 100% vân vải / thớ gỗ / kẽ gạch bên trong lõi ngôi sao — 0% làm mờ.
 */
export function unblendAndPolishPatch(rgb, W, H, match) {
  const { M, mask, dist, x0, y0, alpha, size } = match;
  const out = new Float32Array(rgb.length);
  for (let i = 0; i < rgb.length; i++) out[i] = rgb[i];

  // Bề rộng viền siêu mảnh để triệt tiêu rung nén PNG/JPEG (1.35px ở 1K, ~1.95px ở 2K)
  const rimWidth = Math.max(1.35, Math.min(2.1, size * 0.0175));
  const inpaintMask = new Uint8Array(M * M);

  for (let y = 0; y < M; y++) {
    const iy = y0 + y;
    if (iy < 0 || iy >= H) continue;
    for (let x = 0; x < M; x++) {
      const ix = x0 + x;
      if (ix < 0 || ix >= W) continue;
      const m = mask[y * M + x];
      const d = dist[y * M + x];
      const a = m * alpha;
      const p = (iy * W + ix) * 3;

      if (a > 0.002) {
        let clipped = false;
        const inv = 1 / (1 - a);
        for (let ch = 0; ch < 3; ch++) {
          const v = rgb[p + ch];
          if (v >= 253 && a > 0.15) clipped = true;
          const u = (v - a * 255) * inv;
          out[p + ch] = u < 0 ? 0 : u > 255 ? 255 : u;
        }
        if (clipped) inpaintMask[y * M + x] = 2;
      }

      if (Math.abs(d) <= rimWidth && inpaintMask[y * M + x] === 0) {
        inpaintMask[y * M + x] = 1;
      }
    }
  }

  // Vi-nội suy Laplace hài hoà CHỈ trên dải viền 1.5–2px và pixel bão hoà trắng (flag > 0)
  const tmp = Float32Array.from(out);
  const iters = 12;
  for (let iter = 0; iter < iters; iter++) {
    for (let y = 1; y < M - 1; y++) {
      const iy = y0 + y;
      if (iy < 1 || iy >= H - 1) continue;
      for (let x = 1; x < M - 1; x++) {
        const flag = inpaintMask[y * M + x];
        if (!flag) continue;
        const ix = x0 + x;
        if (ix < 1 || ix >= W - 1) continue;
        const p = (iy * W + ix) * 3;

        for (let ch = 0; ch < 3; ch++) {
          let wsum = 0;
          let vsum = 0;
          for (let oy = -1; oy <= 1; oy++) {
            for (let ox = -1; ox <= 1; ox++) {
              if (!ox && !oy) continue;
              const nFlag = inpaintMask[(y + oy) * M + (x + ox)];
              const baseW = ox === 0 || oy === 0 ? 2.0 : 1.0;
              const w = iter < 3 && nFlag > 0 ? baseW * 0.15 : baseW;
              vsum += out[((iy + oy) * W + (ix + ox)) * 3 + ch] * w;
              wsum += w;
            }
          }
          const diffused = vsum / wsum;
          tmp[p + ch] = flag === 2 ? diffused : (iter === iters - 1 ? diffused * 0.85 + out[p + ch] * 0.15 : diffused);
        }
      }
    }

    for (let y = 1; y < M - 1; y++) {
      const iy = y0 + y;
      if (iy < 1 || iy >= H - 1) continue;
      for (let x = 1; x < M - 1; x++) {
        if (!inpaintMask[y * M + x]) continue;
        const ix = x0 + x;
        if (ix < 1 || ix >= W - 1) continue;
        const p = (iy * W + ix) * 3;
        out[p] = tmp[p];
        out[p + 1] = tmp[p + 1];
        out[p + 2] = tmp[p + 2];
      }
    }
  }

  const res = Buffer.alloc(rgb.length);
  for (let i = 0; i < res.length; i++) {
    const v = Math.round(out[i]);
    res[i] = v < 0 ? 0 : v > 255 ? 255 : v;
  }
  return res;
}

/**
 * Đo độ chênh sáng có dấu (lõi sao trừ vành ngoài) sau khi đã Reverse-Alpha.
 * - Ảnh 1 sao bán trong suốt bình thường: chênh sáng xấp xỉ 0 (±3).
 * - Ảnh bị Flow vẽ đè sao ĐỤC / đóng dấu KÉP 2 lớp (do ảnh nền đầu vào cũ còn sao): lõi vẫn sáng hơn nền rõ rệt (> 6.5).
 */
function measureResidualStarLuma(cleanedRgb, W, H, match) {
  const { M, dist, x0, y0 } = match;
  let inSum = 0;
  let inN = 0;
  let outSum = 0;
  let outN = 0;
  for (let y = 0; y < M; y++) {
    const iy = y0 + y;
    if (iy < 0 || iy >= H) continue;
    for (let x = 0; x < M; x++) {
      const ix = x0 + x;
      if (ix < 0 || ix >= W) continue;
      const d = dist[y * M + x];
      const p = (iy * W + ix) * 3;
      const luma = 0.299 * cleanedRgb[p] + 0.587 * cleanedRgb[p + 1] + 0.114 * cleanedRgb[p + 2];
      if (d >= 3) {
        inSum += luma;
        inN++;
      } else if (d <= -4 && d >= -9) {
        outSum += luma;
        outN++;
      }
    }
  }
  if (inN < 16 || outN < 16) return 0;
  return inSum / inN - outSum / outN;
}

/**
 * Phục hồi riêng theo đúng đường viền ngôi sao 4 cánh (KHÔNG làm mờ hình vuông như delogo) bằng:
 * 1. Khởi tạo nội suy khoảng cách ngược từ đúng vành biên ngôi sao (giãn +3.5..4.5px để bao cả bóng sao kép lệch 2px).
 * 2. Giải phương trình Laplace hài hoà SOR (60 vòng, C1 mượt tuyệt đối, <3ms).
 * 3. Ghép lại hạt nhiễu/vân nền vi mô (high-pass grain transfer) từ vùng sạch lân cận để không bị bệt nhựa.
 * Chỉ kích hoạt tự động khi phát hiện sao ĐỤC / đóng dấu KÉP mà Reverse-Alpha không thể nhìn xuyên qua.
 */
export function inpaintStarSilhouette(rgb, W, H, match) {
  const { M, dist, x0, y0, size } = match;
  const mask = new Uint8Array(W * H);
  const dilatePx = Math.max(3.5, Math.min(5.5, size * 0.068));

  for (let y = 0; y < M; y++) {
    const iy = y0 + y;
    if (iy < 2 || iy >= H - 2) continue;
    for (let x = 0; x < M; x++) {
      const ix = x0 + x;
      if (ix < 2 || ix >= W - 2) continue;
      if (dist[y * M + x] >= -dilatePx) mask[iy * W + ix] = 1;
    }
  }

  const out = new Float32Array(rgb.length);
  for (let i = 0; i < rgb.length; i++) out[i] = rgb[i];

  const ring = [];
  const maskedPts = [];
  for (let y = 2; y < H - 2; y++) {
    for (let x = 2; x < W - 2; x++) {
      const idx = y * W + x;
      if (mask[idx]) {
        maskedPts.push([x, y]);
      } else if (mask[idx - 1] || mask[idx + 1] || mask[idx - W] || mask[idx + W]) {
        const p = idx * 3;
        ring.push([x, y, rgb[p], rgb[p + 1], rgb[p + 2]]);
      }
    }
  }
  if (!maskedPts.length || !ring.length) return Buffer.from(rgb);

  // Bước 1: Khởi tạo nhanh theo trọng số khoảng cách ngược từ vành biên sạch
  for (let k = 0; k < maskedPts.length; k++) {
    const [x, y] = maskedPts[k];
    let wr = 0;
    let wg = 0;
    let wb = 0;
    let ws = 0;
    for (let j = 0; j < ring.length; j++) {
      const dx = x - ring[j][0];
      const dy = y - ring[j][1];
      const d2 = dx * dx + dy * dy;
      const w = 1 / (d2 * Math.sqrt(d2) + 0.5);
      wr += ring[j][2] * w;
      wg += ring[j][3] * w;
      wb += ring[j][4] * w;
      ws += w;
    }
    const p = (y * W + x) * 3;
    out[p] = wr / ws;
    out[p + 1] = wg / ws;
    out[p + 2] = wb / ws;
  }

  // Bước 2: Giải phương trình Laplace SOR (omega = 1.75) tạo mặt chuyển màu C1 liền mạch
  const omega = 1.75;
  const stride = W * 3;
  for (let iter = 0; iter < 60; iter++) {
    for (let k = 0; k < maskedPts.length; k++) {
      const [x, y] = maskedPts[k];
      const p = (y * W + x) * 3;
      for (let ch = 0; ch < 3; ch++) {
        const avg = 0.25 * (out[p - 3 + ch] + out[p + 3 + ch] + out[p - stride + ch] + out[p + stride + ch]);
        out[p + ch] = out[p + ch] + omega * (avg - out[p + ch]);
      }
    }
  }

  // Bước 3: Chuyển vân hạt vi mô (high-pass) từ vùng nền sạch kế cận
  const hp = new Float32Array(rgb.length);
  for (let y = 2; y < H - 2; y++) {
    for (let x = 2; x < W - 2; x++) {
      if (mask[y * W + x]) continue;
      const p = (y * W + x) * 3;
      for (let ch = 0; ch < 3; ch++) {
        const blur = (
          rgb[p - stride - 3 + ch] + rgb[p - stride + ch] + rgb[p - stride + 3 + ch] +
          rgb[p - 3 + ch] + rgb[p + ch] + rgb[p + 3 + ch] +
          rgb[p + stride - 3 + ch] + rgb[p + stride + ch] + rgb[p + stride + 3 + ch]
        ) / 9;
        hp[p + ch] = rgb[p + ch] - blur;
      }
    }
  }

  const shift = Math.ceil(size * 0.55) + 8;
  for (let k = 0; k < maskedPts.length; k++) {
    const [x, y] = maskedPts[k];
    let sx = x;
    let sy = y - shift;
    if (sy < 2 || mask[sy * W + sx]) sy = y + shift;
    if (sy >= H - 2 || mask[sy * W + sx]) {
      sy = y;
      sx = x - shift;
    }
    if (sx < 2 || mask[sy * W + sx]) {
      sx = x + shift;
    }
    if (sx >= W - 2 || mask[sy * W + sx]) continue;
    const p = (y * W + x) * 3;
    const ps = (sy * W + sx) * 3;
    for (let ch = 0; ch < 3; ch++) {
      out[p + ch] += hp[ps + ch] * 0.75;
    }
  }

  const res = Buffer.alloc(rgb.length);
  for (let i = 0; i < res.length; i++) {
    const v = Math.round(out[i]);
    res[i] = v < 0 ? 0 : v > 255 ? 255 : v;
  }
  return res;
}

// ---------- API chính cho ẢNH (giữ nguyên 99.7% pixel gốc ngoài vùng ngôi sao) ----------

/**
 * Tự động phát hiện và xoá sạch ngôi sao 4 cánh Gemini / Google Flow trên 1 file ảnh (PNG/JPG/WebP) không làm mờ.
 * - Hỗ trợ ghi đè an toàn (srcPath === destPath) qua file tạm cùng thư mục.
 * - Idempotent: ảnh sạch / ảnh Shopee / ảnh đã xoá sẽ không bị chạm vào (`applied: false`).
 * - Chỉ ghi đè đúng mảnh ROI nhỏ quanh ngôi sao nên 99.7% ảnh 2K còn lại giữ nguyên 100% pixel gốc.
 */
export async function cleanGeminiWatermarkImage(srcPath, destPath = srcPath, opts = {}) {
  const t0 = Date.now();
  if (!srcPath || !fs.existsSync(srcPath)) {
    throw new Error('Không tìm thấy file ảnh nguồn để xoá watermark');
  }

  const { width, height } = await probeImageDimensions(srcPath);
  if (width < 120 || height < 120) {
    if (destPath !== srcPath && opts.copyIfClean !== false) fs.copyFileSync(srcPath, destPath);
    return { applied: false, detected: false, reason: 'image-too-small', width, height, elapsedMs: Date.now() - t0 };
  }

  const anchors = getCandidateAnchors(width, height);
  let bestHit = null;

  for (const anchor of anchors) {
    const margin = Math.max(42, Math.round(anchor.size * 0.65));
    const halfRoi = Math.round(anchor.size * 0.5) + margin;
    const roiX = Math.max(0, Math.min(width - 32, Math.round(anchor.cx) - halfRoi));
    const roiY = Math.max(0, Math.min(height - 32, Math.round(anchor.cy) - halfRoi));
    const roiW = Math.min(width - roiX, halfRoi * 2);
    const roiH = Math.min(height - roiY, halfRoi * 2);
    if (roiW < 32 || roiH < 32) continue;

    const rgb = await readCropRgb24(srcPath, roiX, roiY, roiW, roiH);
    const searchRadius = Math.max(8, Math.min(14, Math.round(anchor.size * 0.12)));
    const match = detectStarInPatch(
      rgb,
      roiW,
      roiH,
      anchor.cx - roiX,
      anchor.cy - roiY,
      anchor.size,
      { minScore: opts.minScore ?? 0.28, searchRadius },
    );

    if (match.detected && (!bestHit || match.score > bestHit.match.score)) {
      bestHit = { anchor, roiX, roiY, roiW, roiH, rgb, match };
      // Nếu khớp rất chắc ở vị trí Flow đầu tiên thì chốt luôn cho nhanh
      if (match.score >= 0.55) break;
    }
  }

  if (!bestHit) {
    if (destPath !== srcPath && opts.copyIfClean !== false) {
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.copyFileSync(srcPath, destPath);
    }
    return { applied: false, detected: false, reason: 'no-star-detected', width, height, elapsedMs: Date.now() - t0 };
  }

  const { anchor, roiX, roiY, roiW, roiH, rgb, match } = bestHit;
  let cleanedRoi = unblendAndPolishPatch(rgb, roiW, roiH, match);
  let mode = 'reverse-alpha';
  let passes = 1;
  let unionMinX = Math.floor(match.x0);
  let unionMinY = Math.floor(match.y0);
  let unionMaxX = Math.ceil(match.x0 + match.M);
  let unionMaxY = Math.ceil(match.y0 + match.M);

  // Kiểm tra xem sau khi Reverse-Alpha có còn bóng sao ĐỤC / sao KÉP 2 lớp (vd. ảnh nền cũ còn sao rồi Flow vẽ đè sao mới) không:
  const residualLuma = measureResidualStarLuma(cleanedRoi, roiW, roiH, match);
  const isOpaqueOrDoubleStar = residualLuma >= 6.5 && (match.alpha >= 0.51 || match.score < 0.52);

  if (isOpaqueOrDoubleStar) {
    // Sao đục / đóng dấu kép 2 lớp -> không còn nền gốc bên dưới, chuyển sang phục hồi theo đúng hình ngôi sao 4 cánh + vân hạt nền
    cleanedRoi = inpaintStarSilhouette(rgb, roiW, roiH, match);
    mode = 'star-inpaint';
    unionMinX -= 6;
    unionMinY -= 6;
    unionMaxX += 6;
    unionMaxY += 6;
  } else if (opts.allowSecondPass !== false) {
    // Kiểm tra nhanh pass 2 cho trường hợp 2 sao bán trong suốt lệch nhau rõ
    const pass2 = detectStarInPatch(
      cleanedRoi,
      roiW,
      roiH,
      match.cx,
      match.cy,
      match.size,
      { minScore: Math.max(0.32, opts.minScore ?? 0.28), searchRadius: 8, allowTexturedAnchor: false },
    );
    if (pass2.detected && pass2.alpha >= 0.14) {
      cleanedRoi = unblendAndPolishPatch(cleanedRoi, roiW, roiH, pass2);
      passes = 2;
      unionMinX = Math.min(unionMinX, Math.floor(pass2.x0));
      unionMinY = Math.min(unionMinY, Math.floor(pass2.y0));
      unionMaxX = Math.max(unionMaxX, Math.ceil(pass2.x0 + pass2.M));
      unionMaxY = Math.max(unionMaxY, Math.ceil(pass2.y0 + pass2.M));
    }
  }

  // Chỉ cắt đúng hộp gọn chứa ngôi sao (+6px đệm) từ cleanedRoi để đè trả lên ảnh gốc
  const pad = 6;
  const subX = Math.max(0, unionMinX - pad);
  const subY = Math.max(0, unionMinY - pad);
  const subW = Math.min(roiW - subX, unionMaxX - unionMinX + pad * 2);
  const subH = Math.min(roiH - subY, unionMaxY - unionMinY + pad * 2);

  const patchBuf = Buffer.alloc(subW * subH * 3);
  for (let y = 0; y < subH; y++) {
    const srcOff = ((subY + y) * roiW + subX) * 3;
    cleanedRoi.copy(patchBuf, y * subW * 3, srcOff, srcOff + subW * 3);
  }

  const pasteX = roiX + subX;
  const pasteY = roiY + subY;

  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const ext = path.extname(destPath).toLowerCase() || '.png';
  const tmpOut = path.join(
    path.dirname(destPath),
    `.wmclean-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}${ext}`,
  );

  const encArgs = [];
  if (ext === '.jpg' || ext === '.jpeg') {
    encArgs.push('-q:v', '2');
  } else if (ext === '.webp') {
    encArgs.push('-quality', '95');
  } else {
    encArgs.push('-c:v', 'png', '-compression_level', '4');
  }

  try {
    await runFfmpegBuffer(
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        srcPath,
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-s',
        `${subW}x${subH}`,
        '-i',
        '-',
        '-filter_complex',
        `[0:v][1:v]overlay=x=${pasteX}:y=${pasteY}:format=auto[v]`,
        '-map',
        '[v]',
        '-frames:v',
        '1',
        ...encArgs,
        tmpOut,
      ],
      patchBuf,
    );
    fs.renameSync(tmpOut, destPath);
  } catch (e) {
    try { fs.unlinkSync(tmpOut); } catch {}
    throw e;
  }

  return {
    applied: true,
    detected: true,
    anchor: anchor.name,
    width,
    height,
    cx: +(roiX + match.cx).toFixed(2),
    cy: +(roiY + match.cy).toFixed(2),
    size: +match.size.toFixed(2),
    alpha: +match.alpha.toFixed(4),
    score: +match.score.toFixed(4),
    mode,
    passes,
    elapsedMs: Date.now() - t0,
  };
}

// ---------- API cho VIDEO (khử trộn ngược Alpha tốc độ cao bằng FFmpeg lut2) ----------

/**
 * Thử dò chính xác toạ độ + alpha của ngôi sao trên 1 khung hình video (mất ~25ms).
 * Nếu khung hình sáng/trắng không dò được, trả về tham số chuẩn hiệu chuẩn theo kích thước video.
 */
export async function detectVideoStarParams(videoPath, width, height) {
  const isPortrait = height >= width;
  const fallbackCx = isPortrait ? (600 / 720) * width : (1188 / 1280) * width;
  const fallbackCy = isPortrait ? (1160 / 1280) * height : (628 / 720) * height;
  const fallbackSize = (112 / 1530) * Math.min(width, height);
  const fallback = {
    detected: false,
    cx: fallbackCx,
    cy: fallbackCy,
    size: fallbackSize,
    alpha: 0.34,
  };

  if (!videoPath || !fs.existsSync(videoPath)) return fallback;

  // Thử 2 mốc thời gian (0.3s và 1.2s) để tránh khung fade-in đen hoặc khung quá trắng
  for (const t of [0.3, 1.2]) {
    try {
      const margin = Math.max(36, Math.round(fallbackSize * 0.65));
      const halfRoi = Math.round(fallbackSize * 0.5) + margin;
      const roiX = Math.max(0, Math.min(width - 32, Math.round(fallbackCx) - halfRoi));
      const roiY = Math.max(0, Math.min(height - 32, Math.round(fallbackCy) - halfRoi));
      const roiW = Math.min(width - roiX, halfRoi * 2);
      const roiH = Math.min(height - roiY, halfRoi * 2);
      const rgb = await readCropRgb24(videoPath, roiX, roiY, roiW, roiH, { frameTime: t });
      const match = detectStarInPatch(
        rgb,
        roiW,
        roiH,
        fallbackCx - roiX,
        fallbackCy - roiY,
        fallbackSize,
        { minScore: 0.25, searchRadius: 10 },
      );
      if (match.detected) {
        return {
          detected: true,
          cx: roiX + match.cx,
          cy: roiY + match.cy,
          size: match.size,
          alpha: match.alpha,
        };
      }
    } catch {
      // Bỏ qua nếu video ngắn hơn mốc t
    }
  }
  return fallback;
}

/**
 * Sinh file PNG mặt nạ Alpha (kích thước chẵn gọn quanh ngôi sao) cho bộ lọc FFmpeg lut2 khử ngược không làm mờ.
 * Trả về { maskPath, box: { x, y, w, h }, params }.
 */
export async function prepareVideoUnblendMask({ width, height, sampleVideoPath = null, tmpDir }) {
  const params = sampleVideoPath
    ? await detectVideoStarParams(sampleVideoPath, width, height)
    : await detectVideoStarParams(null, width, height);

  // Hộp chẵn 2px bao trọn ngôi sao + đệm 6px
  const pad = 6;
  const rawW = Math.ceil(params.size) + pad * 2;
  const boxW = Math.min(width - 2, Math.max(24, rawW + (rawW % 2)));
  const boxH = Math.min(height - 2, Math.max(24, rawW + (rawW % 2)));
  let boxX = Math.round(params.cx - boxW / 2);
  let boxY = Math.round(params.cy - boxH / 2);
  boxX = Math.max(0, Math.min(width - boxW, boxX - (boxX % 2)));
  boxY = Math.max(0, Math.min(height - boxH, boxY - (boxY % 2)));

  const localCx = params.cx - boxX;
  const localCy = params.cy - boxY;

  const dir = tmpDir || path.join(process.cwd(), 'data', 'tmp');
  fs.mkdirSync(dir, { recursive: true });
  const key = `star-mask-${width}x${height}-${boxX}_${boxY}_${boxW}x${boxH}-a${Math.round(params.alpha * 1000)}-s${Math.round(params.size * 10)}`;
  const maskPath = path.join(dir, `${key}.png`);
  const rimMaskPath = path.join(dir, `${key}-rim.png`);

  if (!fs.existsSync(maskPath)) {
    const rgb = buildVideoAlphaPatchRgb(boxW, boxH, {
      starSize: params.size,
      centerX: localCx,
      centerY: localCy,
      alpha: params.alpha,
      aaPx: 0.95,
    });
    await runFfmpegBuffer(
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-s',
        `${boxW}x${boxH}`,
        '-i',
        '-',
        '-frames:v',
        '1',
        '-c:v',
        'png',
        maskPath,
      ],
      rgb,
    );
  }

  if (!fs.existsSync(rimMaskPath)) {
    const rimRgb = buildVideoRimMaskRgb(boxW, boxH, {
      starSize: params.size,
      centerX: localCx,
      centerY: localCy,
      rimPx: Math.max(1.8, Math.min(2.6, params.size * 0.036)),
    });
    await runFfmpegBuffer(
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-s',
        `${boxW}x${boxH}`,
        '-i',
        '-',
        '-frames:v',
        '1',
        '-c:v',
        'png',
        rimMaskPath,
      ],
      rimRgb,
    );
  }

  return {
    maskPath,
    rimMaskPath,
    box: { x: boxX, y: boxY, w: boxW, h: boxH },
    params,
  };
}

/**
 * Tạo chuỗi filter FFmpeg `lut2` khử trộn ngược Alpha + `maskedmerge` làm mịn riêng đường viền 1.8px
 * cho luồng video [inTag] -> [outTag] (tốc độ >1000 fps, giữ lõi ngôi sao sắc nét 100%).
 */
export function buildVideoUnblendFilterChain(inTag, outTag, maskInputIdx, box, rimMaskInputIdx = -1) {
  const expr = "clip((x-y)*255/max(1,255-y),0,255)";
  if (rimMaskInputIdx >= 0) {
    return [
      `[${inTag}]split[wm_base][wm_src]`,
      `[wm_src]crop=${box.w}:${box.h}:${box.x}:${box.y},format=rgb24[wm_crop]`,
      `[${maskInputIdx}:v]format=rgb24[wm_mask]`,
      `[wm_crop][wm_mask]lut2=c0='${expr}':c1='${expr}':c2='${expr}':eof_action=repeat[wm_unblend]`,
      `[wm_unblend]split[wm_sharp][wm_for_blur]`,
      `[wm_for_blur]gblur=sigma=1.8[wm_soft]`,
      `[${rimMaskInputIdx}:v]format=rgb24[wm_rim]`,
      `[wm_sharp][wm_soft][wm_rim]maskedmerge[wm_clean]`,
      `[wm_base][wm_clean]overlay=x=${box.x}:y=${box.y}:format=auto[${outTag}]`,
    ];
  }
  return [
    `[${inTag}]split[wm_base][wm_src]`,
    `[wm_src]crop=${box.w}:${box.h}:${box.x}:${box.y},format=rgb24[wm_crop]`,
    `[${maskInputIdx}:v]format=rgb24[wm_mask]`,
    `[wm_crop][wm_mask]lut2=c0='${expr}':c1='${expr}':c2='${expr}':eof_action=repeat[wm_clean]`,
    `[wm_base][wm_clean]overlay=x=${box.x}:y=${box.y}:format=auto[${outTag}]`,
  ];
}
