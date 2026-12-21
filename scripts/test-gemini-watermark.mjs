import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import { buildStarMaskAndSdf } from '../server/geminiAlphaMask.js';
import { cleanGeminiWatermarkImage } from '../server/geminiWatermark.js';
import { removeWatermarkVideo, cutClip, probe } from '../server/ffmpeg.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-wm-test-'));

function rgbToPng(rgb, w, h, dest) {
  const r = spawnSync(
    ffmpegPath,
    ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${h}`, '-i', '-', '-frames:v', '1', '-c:v', 'png', dest],
    { input: rgb },
  );
  assert.equal(r.status, 0, 'ffmpeg png encode failed');
}

function pngToRgb(src) {
  const r = spawnSync(
    ffmpegPath,
    ['-hide_banner', '-loglevel', 'error', '-i', src, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  assert.equal(r.status, 0, 'ffmpeg png decode failed');
  return r.stdout;
}

function makeDetailedPattern(w, h) {
  const buf = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Rich woven textile + smooth wood gradient (high frequency + smooth shadows)
      const wave1 = Math.sin((x + y) * 0.14) * 24;
      const wave2 = Math.cos((x * 0.23 - y * 0.11)) * 18;
      const r = Math.max(15, Math.min(210, Math.round(75 + (x / w) * 60 + wave1)));
      const g = Math.max(15, Math.min(210, Math.round(58 + (y / h) * 55 + wave2)));
      const b = Math.max(15, Math.min(210, Math.round(48 + ((x + y) / (w + h)) * 50 + (wave1 - wave2) * 0.5)));
      const p = (y * w + x) * 3;
      buf[p] = r;
      buf[p + 1] = g;
      buf[p + 2] = b;
    }
  }
  return buf;
}

function overlaySyntheticStar(origRgb, w, h, cx, cy, size, alpha) {
  const out = Buffer.from(origRgb);
  const { M, mask } = buildStarMaskAndSdf(size, cx - Math.round(cx), cy - Math.round(cy));
  const x0 = Math.round(cx) - ((M - 1) >> 1);
  const y0 = Math.round(cy) - ((M - 1) >> 1);
  for (let y = 0; y < M; y++) {
    const iy = y0 + y;
    if (iy < 0 || iy >= h) continue;
    for (let x = 0; x < M; x++) {
      const ix = x0 + x;
      if (ix < 0 || ix >= w) continue;
      const a = mask[y * M + x] * alpha;
      if (a <= 0) continue;
      const p = (iy * w + ix) * 3;
      for (let ch = 0; ch < 3; ch++) {
        out[p + ch] = Math.round(a * 255 + (1 - a) * origRgb[p + ch]);
      }
    }
  }
  return { out, x0, y0, M };
}

try {
  // 1. Synthetic Flow Portrait (768x1376, alpha=0.35) -> exact pixel recovery & 100% untouched outside patch
  {
    const W = 768, H = 1376;
    const orig = makeDetailedPattern(W, H);
    const cx = (600 / 720) * W;
    const cy = (1160 / 1280) * H;
    const size = (112 / 1530) * W;
    const { out: wmBuf, x0, y0, M } = overlaySyntheticStar(orig, W, H, cx, cy, size, 0.35);

    const cleanOrigPath = path.join(tmpDir, 'synth-orig.png');
    const wmPath = path.join(tmpDir, 'synth-wm.png');
    const fixedPath = path.join(tmpDir, 'synth-fixed.png');
    rgbToPng(orig, W, H, cleanOrigPath);
    rgbToPng(wmBuf, W, H, wmPath);

    // Clean original image must NOT trigger detection
    const cleanCheck = await cleanGeminiWatermarkImage(cleanOrigPath, path.join(tmpDir, 'synth-orig-out.png'), { copyIfClean: false });
    assert.equal(cleanCheck.detected, false, 'Clean textured image should not trigger false positive');

    // Watermarked image MUST detect and recover accurately
    const res = await cleanGeminiWatermarkImage(wmPath, fixedPath);
    assert.equal(res.detected, true, 'Should detect synthetic Flow star');
    assert.equal(res.applied, true, 'Should apply Reverse-Alpha clean');
    assert.ok(Math.abs(res.alpha - 0.35) < 0.025, `Alpha should match 0.35 (got ${res.alpha})`);

    const fixedRgb = pngToRgb(fixedPath);
    let mseInside = 0, nInside = 0, outsideDiff = 0;
    const pad = 12;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const p = (y * W + x) * 3;
        const inBox = x >= x0 - pad && x <= x0 + M + pad && y >= y0 - pad && y <= y0 + M + pad;
        if (inBox) {
          for (let ch = 0; ch < 3; ch++) {
            const d = fixedRgb[p + ch] - orig[p + ch];
            mseInside += d * d;
            nInside++;
          }
        } else {
          if (fixedRgb[p] !== orig[p] || fixedRgb[p + 1] !== orig[p + 1] || fixedRgb[p + 2] !== orig[p + 2]) {
            outsideDiff++;
          }
        }
      }
    }
    const psnr = 10 * Math.log10((255 * 255) / Math.max(1e-6, mseInside / nInside));
    console.log(`PASS [1] Synthetic Flow 1K: alpha=${res.alpha}, PSNR=${psnr.toFixed(2)} dB, outsideDiff=${outsideDiff}px`);
    assert.ok(psnr > 38, `Expected high restoration PSNR > 38 dB, got ${psnr.toFixed(2)} dB`);
    assert.equal(outsideDiff, 0, 'Pixels outside watermark patch must be 100% bit-identical');

    // Idempotency: running a 2nd time must NOT touch the already cleaned image
    const res2 = await cleanGeminiWatermarkImage(fixedPath, fixedPath);
    assert.equal(res2.applied, false, 'Second pass must be idempotent');
    console.log('PASS [2] Idempotency on cleaned synthetic image');
  }

  // 2. Synthetic Gemini Web (1200x1200, 96x96 at 64px margin, alpha=0.60)
  {
    const W = 1200, H = 1200;
    const orig = makeDetailedPattern(W, H);
    const { out: wmBuf } = overlaySyntheticStar(orig, W, H, W - 112, H - 112, 105, 0.60);
    const wmPath = path.join(tmpDir, 'gemini-web-wm.png');
    const fixedPath = path.join(tmpDir, 'gemini-web-fixed.png');
    rgbToPng(wmBuf, W, H, wmPath);

    const res = await cleanGeminiWatermarkImage(wmPath, fixedPath);
    assert.equal(res.detected, true, 'Should detect standard Gemini Web 96x96 star');
    assert.equal(res.anchor, 'gemini-web-96', `Expected gemini-web-96 anchor, got ${res.anchor}`);
    assert.ok(Math.abs(res.alpha - 0.60) < 0.03, `Alpha should match 0.60 (got ${res.alpha})`);
    console.log(`PASS [3] Synthetic Gemini Web 96x96: anchor=${res.anchor}, alpha=${res.alpha}, score=${res.score}`);
  }

  // 3. Synthetic Opaque / Double-Stamped Star (like Flow copying an old uncleaned background star + stamping a new star offset by 2px)
  {
    const W = 768, H = 1376;
    const orig = makeDetailedPattern(W, H);
    const cx = (600 / 720) * W;
    const cy = (1160 / 1280) * H;
    const size = (112 / 1530) * W;
    // Layer 1: opaque off-white star painted by AI at (cx-2, cy) (not pure white L=255, so reverse-alpha cannot invert it!)
    const layer1 = Buffer.from(orig);
    const { M: m1, mask: mask1 } = buildStarMaskAndSdf(size, (cx - 2) - Math.round(cx - 2), cy - Math.round(cy));
    const lx0 = Math.round(cx - 2) - ((m1 - 1) >> 1);
    const ly0 = Math.round(cy) - ((m1 - 1) >> 1);
    const paintRgb = [218, 214, 198];
    for (let y = 0; y < m1; y++) {
      const iy = ly0 + y;
      if (iy < 0 || iy >= H) continue;
      for (let x = 0; x < m1; x++) {
        const ix = lx0 + x;
        if (ix < 0 || ix >= W) continue;
        const a = mask1[y * m1 + x] * 0.85;
        if (a <= 0) continue;
        const p = (iy * W + ix) * 3;
        for (let ch = 0; ch < 3; ch++) layer1[p + ch] = Math.round(a * paintRgb[ch] + (1 - a) * orig[p + ch]);
      }
    }
    // Layer 2: fresh semi-transparent Flow star at (cx, cy)
    const { out: layer2 } = overlaySyntheticStar(layer1, W, H, cx, cy, size, 0.35);
    const wmPath = path.join(tmpDir, 'double-star-wm.png');
    const fixedPath = path.join(tmpDir, 'double-star-fixed.png');
    rgbToPng(layer2, W, H, wmPath);

    const res = await cleanGeminiWatermarkImage(wmPath, fixedPath);
    assert.equal(res.detected, true, 'Should detect double-stamped opaque star');
    assert.equal(res.applied, true);
    assert.equal(res.mode, 'star-inpaint', `Expected star-inpaint fallback for opaque double star, got ${res.mode}`);
    const res2 = await cleanGeminiWatermarkImage(fixedPath, fixedPath);
    assert.equal(res2.applied, false, 'Cleaned double-star image must be idempotent');
    console.log(`PASS [4] Synthetic Double-Stamped Opaque Star: mode=${res.mode}, alpha=${res.alpha}, score=${res.score}`);
  }

  // 4. Real Flow PNGs (if present & uncleaned in data/outputs) -> clean & verify idempotency
  const real2k = path.resolve('data/outputs/image-dcd29db99247-v7.png');
  if (fs.existsSync(real2k)) {
    const out2 = path.join(tmpDir, 'real-2k.png');
    const r2 = await cleanGeminiWatermarkImage(real2k, out2);
    const r2b = await cleanGeminiWatermarkImage(out2, out2);
    assert.equal(r2b.applied, false, 'Real 2K cleaned PNG should be idempotent');
    console.log(`PASS [5] Real Flow 2K PNG: applied=${r2.applied}, mode=${r2.mode || 'already-clean'}, alpha=${r2.alpha || 0}, elapsed=${r2.elapsedMs}ms`);
  }

  // 4. Real Flow Video Reverse-Alpha (lut2 + maskedmerge) via removeWatermarkVideo
  const realVid = path.resolve('data/outputs/background-b2349d2da349-v1.mp4');
  if (fs.existsSync(realVid)) {
    const shortClip = path.join(tmpDir, 'short.mp4');
    const cleanVid = path.join(tmpDir, 'short-clean.mp4');
    await cutClip(realVid, shortClip, 0, 1.0, { mute: true });
    await removeWatermarkVideo(shortClip, cleanVid, { watermarkMode: 'unblend' });
    const meta = await probe(cleanVid);
    assert.ok(meta.width === 720 && meta.height === 1280 && meta.duration > 0.5, 'Cleaned video must remain valid 720x1280');
    console.log(`PASS [6] Real Flow Video unblend: ${meta.width}x${meta.height}, dur=${meta.duration.toFixed(2)}s`);
  }

  console.log('\nALL GEMINI WATERMARK TESTS PASSED!');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
