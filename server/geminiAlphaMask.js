/**
 * Bản đồ Signed Distance Field (SDF) chuẩn hoá đối xứng 8 trục của ngôi sao 4 cánh Gemini / Google Flow.
 * Hiệu chuẩn thực nghiệm trực tiếp từ 33 mẫu ảnh 2K (1530×2720) của Google Flow (lưới gốc 112×112, đơn vị 0.01 px).
 * Lưu gọn 1/8 góc phần tư (octant) và tái dựng đầy đủ 112×112 trong <1ms khi khởi động — không cần file asset ngoài.
 */

export const STAR_REF_SIZE = 112;
const HALF = STAR_REF_SIZE >> 1;

const OCTANT_SDF_B64 =
  "KwrkCZ4JnglWCREJWgkRCckIgwgZCc0Igwg7CPYH2AiMCEAI9geuB2kHkghKCAAIswdpByEH2wZPCAUIvQdzByYH2waTBk4GDwjC" +
  "B3cHLwfmBpkGTgYGBsEF0QeCBzUH6gaiBlkGDAbBBXgFNAWXB0UH9QaoBl0GFQbMBX8FMwXrBKYEYAcMB7kGaQYbBtAFhwU+BfME" +
  "pgReBBkELQfWBoEGLgbdBY4FQgX6BLEEZgQZBNADjAP4BqUGTQb3BaMFUQUCBbUEbAQkBNoDjANDA/8CuQZrBh0GxQVuBRkFxgR1" +
  "BCgE3wOXA04D/wK1AnMCeAYtBt4FkwU+BeYEjwQ7BOkDmwNRAwoDwAJyAigC5wE5BusFnwVRBQUFtgRfBAcEsANdAw4DxAJ8AjMC" +
  "5gGaAVsB/QWtBV4FEgXFBHgELgTWA38DJwPSAoECNwLvAaUBWwENAdMAvwVwBSEF0QSFBDkE6wOiA08D9wKgAkgC9QGpAWIBGAHS" +
  "AIAARgB/BTMF4wSVBEUE+AOtA14DFAPIAm8CGALAAWoBHAHUAIoARwDy/7n/OgXxBKgEVwQKBLkDawMhA9EChwI8AusBkAE6AeEA" +
  "jgBHAP3/uf9l/yz/9wStBGQEHQTLA30DLQPeApQCRQL6AbABZAENAbAAYwABALn/cP8s/9z+nv63BGoEIATXA5IDPwPwAqICUQIG" +
  "ArkBbAElAdYAkQA7AND/dP8s/+L+nv5S/hH+fAQrBN0DkwNJAwYDtAJjAhgCxQF5AS4B3wCfAEkABAC5/2L/Af+e/lX+Ef7G/YP9" +
  "RwTyA58DUAMGA7wCeQIqAtcBiwE5AewApgBRABcAu/93/yz/3P6D/ib+x/2E/Tn99vwZBL8DaAMUA8QCeQIuAu0BowFMAf4AsgBe" +
  "ABgAxP+K/zf/6f6e/lL+/f2k/Uj99vyt/Gj88wOVAzoD4AKJAjcC6wGhAWIBIQHDAHAALADR/4v/N//8/q/+XP4R/sb9dP0e/cT8" +
  "afwg/Nv71AN1AxUDtwJaAgACqwFeARQB1ACVAEcA4/+d/0z//v6v/m/+I/7Q/YT9Of3p/JX8Pvzl+5L7TvubA0gD+QKaAjkC2QF7" +
  "ASEB0QCGAEcACAC5/2L/EP/D/nD+JP7h/Zf9Rv33/K38XvwM/Lb7X/sF+8D6awMSA70CbAIfAsQBYQH+AJ0AQwD5/7n/e/8s/9z+" +
  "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";

let _sdfCache = null;

/**
 * Tái dựng lưới SDF đầy đủ 112×112 (Float32Array, đơn vị pixel lưới gốc; >0 bên trong sao, <0 bên ngoài).
 */
export function getStarSdfGrid() {
  if (_sdfCache) return _sdfCache;
  const raw = Buffer.from(OCTANT_SDF_B64, 'base64');
  const i16 = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength >> 1);
  const grid = new Float32Array(STAR_REF_SIZE * STAR_REF_SIZE);
  let ptr = 0;
  for (let ix = 0; ix < HALF; ix++) {
    for (let iy = 0; iy <= ix; iy++) {
      const val = i16[ptr++] / 100;
      const coords = [
        [HALF + ix, HALF + iy],
        [HALF - 1 - ix, HALF + iy],
        [HALF + ix, HALF - 1 - iy],
        [HALF - 1 - ix, HALF - 1 - iy],
        [HALF + iy, HALF + ix],
        [HALF - 1 - iy, HALF + ix],
        [HALF + iy, HALF - 1 - ix],
        [HALF - 1 - iy, HALF - 1 - ix],
      ];
      for (const [x, y] of coords) {
        grid[y * STAR_REF_SIZE + x] = val;
      }
    }
  }
  _sdfCache = grid;
  return grid;
}

/**
 * Lấy mẫu SDF bằng nội suy song tuyến tại toạ độ (u, v) trên lưới gốc 112×112.
 */
export function sampleStarSdf(u, v) {
  const sdf = getStarSdfGrid();
  if (u < 0 || v < 0 || u >= STAR_REF_SIZE - 1 || v >= STAR_REF_SIZE - 1) return -20;
  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const fx = u - x0;
  const fy = v - y0;
  const i = y0 * STAR_REF_SIZE + x0;
  const a = sdf[i];
  const b = sdf[i + 1];
  const c = sdf[i + STAR_REF_SIZE];
  const d = sdf[i + STAR_REF_SIZE + 1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

/**
 * Dựng mặt nạ anti-aliased & bản đồ khoảng cách SDF cho kích thước sao bất kỳ (targetSize px).
 * - targetSize: kích thước tham chiếu (tương đương 112px ở ảnh 2K 1530×2720, ~56px ở ảnh 1K 768×1376).
 * - subDx, subDy: độ lệch tâm sub-pixel (-0.5..+0.5).
 * - aaPx: bề rộng khử răng cưa viền (pixel ảnh đích, mặc định 0.85px).
 */
export function buildStarMaskAndSdf(targetSize, subDx = 0, subDy = 0, aaPx = 0.85) {
  const M = Math.max(16, Math.ceil(targetSize) + 12);
  const mask = new Float32Array(M * M);
  const dist = new Float32Array(M * M);
  const scale = STAR_REF_SIZE / Math.max(8, targetSize);
  const halfM = (M - 1) / 2;
  const halfN = (STAR_REF_SIZE - 1) / 2;
  const inv2AA = 1 / (2 * Math.max(0.25, aaPx));

  for (let y = 0; y < M; y++) {
    const v = halfN + (y - halfM - subDy) * scale;
    const row = y * M;
    for (let x = 0; x < M; x++) {
      const u = halfN + (x - halfM - subDx) * scale;
      const dPx = sampleStarSdf(u, v) / scale;
      dist[row + x] = dPx;
      const t = Math.max(0, Math.min(1, (dPx + aaPx) * inv2AA));
      mask[row + x] = t * t * (3 - 2 * t);
    }
  }
  return { M, mask, dist };
}

/**
 * Sinh buffer RGB24 xám (R=G=B=round(255 * mask * alpha)) kích thước boxW×boxH
 * phục vụ bộ lọc FFmpeg lut2 khử trộn ngược Alpha cho video không làm mờ.
 */
export function buildVideoAlphaPatchRgb(boxW, boxH, { starSize, centerX, centerY, alpha = 0.34, aaPx = 1.0 } = {}) {
  const buf = Buffer.alloc(boxW * boxH * 3);
  const sz = starSize || Math.min(boxW, boxH) * 0.92;
  const cx = Number.isFinite(centerX) ? centerX : (boxW - 1) / 2;
  const cy = Number.isFinite(centerY) ? centerY : (boxH - 1) / 2;
  const scale = STAR_REF_SIZE / Math.max(8, sz);
  const halfN = (STAR_REF_SIZE - 1) / 2;
  const inv2AA = 1 / (2 * Math.max(0.25, aaPx));
  const clampedAlpha = Math.max(0.05, Math.min(0.85, alpha));

  for (let y = 0; y < boxH; y++) {
    const v = halfN + (y - cy) * scale;
    for (let x = 0; x < boxW; x++) {
      const u = halfN + (x - cx) * scale;
      const dPx = sampleStarSdf(u, v) / scale;
      const t = Math.max(0, Math.min(1, (dPx + aaPx) * inv2AA));
      const m = t * t * (3 - 2 * t);
      const val = Math.max(0, Math.min(240, Math.round(255 * m * clampedAlpha)));
      const p = (y * boxW + x) * 3;
      buf[p] = val;
      buf[p + 1] = val;
      buf[p + 2] = val;
    }
  }
  return buf;
}

/**
 * Sinh mặt nạ vòng viền siêu mảnh (chỉ quanh đúng đường biên ngôi sao |d| <= rimPx) dạng RGB24
 * dùng cho FFmpeg `maskedmerge` để triệt tiêu đường viền nén H.264 1px mà KHÔNG làm mờ lõi ngôi sao.
 */
export function buildVideoRimMaskRgb(boxW, boxH, { starSize, centerX, centerY, rimPx = 1.9 } = {}) {
  const buf = Buffer.alloc(boxW * boxH * 3);
  const sz = starSize || Math.min(boxW, boxH) * 0.92;
  const cx = Number.isFinite(centerX) ? centerX : (boxW - 1) / 2;
  const cy = Number.isFinite(centerY) ? centerY : (boxH - 1) / 2;
  const scale = STAR_REF_SIZE / Math.max(8, sz);
  const halfN = (STAR_REF_SIZE - 1) / 2;
  const rMax = Math.max(1.2, rimPx);

  for (let y = 0; y < boxH; y++) {
    const v = halfN + (y - cy) * scale;
    for (let x = 0; x < boxW; x++) {
      const u = halfN + (x - cx) * scale;
      const absD = Math.abs(sampleStarSdf(u, v) / scale);
      let m = 0;
      if (absD < rMax) {
        const t = 1 - absD / rMax;
        m = t * t * (3 - 2 * t); // đỉnh 1.0 ngay trên mép biên, giảm mượt về 0 ở ±rimPx
      }
      const val = Math.max(0, Math.min(255, Math.round(255 * m)));
      const p = (y * boxW + x) * 3;
      buf[p] = val;
      buf[p + 1] = val;
      buf[p + 2] = val;
    }
  }
  return buf;
}
