// Động cơ tách/ghép khung hình FFmpeg cho quy trình "AI Dancing – Tách Ảnh FFmpeg (0 credit)".
// Tối ưu đầu ra 1080p Full HD (1080×1920 hoặc 1920×1080), mượt 30fps (Optical Flow MCI / Blend / Raw),
// giảm 4×–9× số lượt gọi Google Flow bằng lưới ảnh (2×2 mặc định, 3×3 nhanh, 1×1 cho đoạn rất ngắn).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import { probe, concatAudioSegments } from './ffmpeg.js';

export const GRID_LAYOUTS = {
  '2x2': { cols: 2, rows: 2, perGrid: 4, label: '2×2 (4 khung/ảnh · Khuyên dùng cho 1080p HD)' },
  '3x3': { cols: 3, rows: 3, perGrid: 9, label: '3×3 (9 khung/ảnh · Nhanh gấp đôi)' },
  '1x1': { cols: 1, rows: 1, perGrid: 1, label: '1×1 (1 khung/ảnh · Nét nhất 2K cho clip 2–3s)' },
};

export const SMOOTH_MODES = {
  mci: 'Mượt 30fps Optical Flow (Khuyên dùng — không giật lag)',
  blend: 'Mượt 30fps Pha khung nhanh (ít méo tay khi nhảy nhanh)',
  raw: 'Giữ nguyên FPS đã tách (sắc nét từng ảnh, ghép 1 giây)',
};

export const layoutSpec = (key) => GRID_LAYOUTS[key] || GRID_LAYOUTS['2x2'];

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
      code === 0 ? resolve({ out, err }) : reject(new Error(err.split('\n').slice(-8).join('\n') || `ffmpeg exit ${code}`)),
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

/**
 * Tách khung hình liên tục từ danh sách clips đã cắt theo `fps`, xuất:
 *  - `anchorFramePath`: 1 khung hình độ nét Full HD 1080p để tạo Ảnh Neo (0 credit)
 *  - `grids`: mảng `{ index, gridPath, validCount, startFrame, endFrame }` (ảnh lưới khít đúng 1080×1920 hoặc 1920×1080)
 */
export async function extractClipFramesAndGrids({ clips, workDir, fps = 10, layout = '2x2' }) {
  if (!Array.isArray(clips) || !clips.length) {
    throw new Error('Cần ít nhất 1 đoạn video đã cắt để tách khung hình.');
  }
  const spec = layoutSpec(layout);
  const extractFps = Math.max(4, Math.min(24, Number(fps) || 10));

  const firstInfo = await probe(clips[0].path);
  const isPortrait = !firstInfo.width || !firstInfo.height || firstInfo.height >= firstInfo.width;
  const aspectRatio = isPortrait ? '9:16' : '16:9';
  const outW = isPortrait ? 1080 : 1920;
  const outH = isPortrait ? 1920 : 1080;
  const cellW = even(outW / spec.cols);
  const cellH = even(outH / spec.rows);

  const rawDir = path.join(workDir, 'raw-frames');
  const gridsDir = path.join(workDir, 'grids');
  fs.rmSync(rawDir, { recursive: true, force: true });
  fs.rmSync(gridsDir, { recursive: true, force: true });
  fs.mkdirSync(rawDir, { recursive: true });
  fs.mkdirSync(gridsDir, { recursive: true });

  const rawFrames = [];
  let totalDuration = 0;

  for (let ci = 0; ci < clips.length; ci++) {
    const clip = clips[ci];
    const info = ci === 0 ? firstInfo : await probe(clip.path);
    totalDuration += Number(info.duration || 0);

    const tmpClipDir = path.join(workDir, `_clip_${ci}`);
    fs.rmSync(tmpClipDir, { recursive: true, force: true });
    fs.mkdirSync(tmpClipDir, { recursive: true });

    await runFfmpeg([
      '-y', '-i', clip.path,
      '-vf', `fps=${extractFps},scale=${cellW}:${cellH}:flags=lanczos:force_original_aspect_ratio=decrease,pad=${cellW}:${cellH}:(ow-iw)/2:(oh-ih)/2`,
      '-q:v', '1',
      path.join(tmpClipDir, 'f_%05d.png'),
    ]);

    const files = fs.readdirSync(tmpClipDir).filter((f) => /^f_\d+\.png$/i.test(f)).sort();
    for (const f of files) {
      const nextIdx = rawFrames.length + 1;
      const dest = path.join(rawDir, `raw_${String(nextIdx).padStart(5, '0')}.png`);
      fs.renameSync(path.join(tmpClipDir, f), dest);
      rawFrames.push(dest);
    }
    fs.rmSync(tmpClipDir, { recursive: true, force: true });
  }

  if (!rawFrames.length) {
    throw new Error('Không tách được khung hình nào từ video nguồn.');
  }

  // Xuất riêng 1 Ảnh Neo nguồn nét Full HD (1080×1920 hoặc 1920×1080) tại ~10% thời lượng clip đầu
  const anchorIdx = Math.min(rawFrames.length - 1, Math.max(0, Math.floor(rawFrames.length * 0.1)));
  const anchorFramePath = path.join(workDir, 'anchor-source.png');
  const firstDur = Number(firstInfo.duration || 0);
  const anchorSec = firstDur > 0.3 ? Math.min(firstDur - 0.1, Math.max(0.05, firstDur * 0.1)) : 0;
  await runFfmpeg([
    '-y',
    '-ss', anchorSec.toFixed(3),
    '-i', clips[0].path,
    '-frames:v', '1',
    '-vf', `scale=${outW}:${outH}:flags=lanczos:force_original_aspect_ratio=decrease,pad=${outW}:${outH}:(ow-iw)/2:(oh-ih)/2`,
    anchorFramePath,
  ]).catch(() => {
    fs.copyFileSync(rawFrames[anchorIdx], anchorFramePath);
  });

  // Đóng gói khung hình thành từng lưới khít 2×2 / 3×3 / 1×1
  const grids = [];
  const xstackLayout = spec.perGrid > 1 ? buildXstackLayout(spec.cols, spec.rows) : '';

  for (let start = 0; start < rawFrames.length; start += spec.perGrid) {
    const chunk = rawFrames.slice(start, start + spec.perGrid);
    const validCount = chunk.length;
    const gridIndex = grids.length;
    const gridPath = path.join(gridsDir, `grid_${String(gridIndex).padStart(3, '0')}.png`);

    if (spec.perGrid === 1) {
      fs.copyFileSync(chunk[0], gridPath);
    } else {
      const padded = [...chunk];
      while (padded.length < spec.perGrid) padded.push(chunk[chunk.length - 1]);
      const inputArgs = padded.flatMap((fp) => ['-i', fp]);
      const labels = padded.map((_, i) => `[${i}:v]`).join('');
      const filter = `${labels}xstack=inputs=${spec.perGrid}:layout=${xstackLayout}:fill=black[out]`;
      await runFfmpeg([
        '-y',
        ...inputArgs,
        '-filter_complex', filter,
        '-map', '[out]',
        '-frames:v', '1',
        gridPath,
      ]);
    }

    grids.push({
      index: gridIndex,
      gridPath,
      validCount,
      startFrame: start + 1,
      endFrame: start + validCount,
    });
  }

  return {
    aspectRatio,
    outW,
    outH,
    fps: extractFps,
    layout: GRID_LAYOUTS[layout] ? layout : '2x2',
    cols: spec.cols,
    rows: spec.rows,
    perGrid: spec.perGrid,
    totalFrames: rawFrames.length,
    totalDuration: Math.round(totalDuration * 1000) / 1000,
    anchorFramePath,
    grids,
  };
}

/**
 * Đo độ sáng trung bình (YAVG 0–255) của 1 ảnh để cân sáng nhẹ giữa các lưới liên tiếp.
 */
export async function measureImageLuma(imagePath) {
  try {
    const { err } = await runFfmpeg([
      '-hide_banner',
      '-i', imagePath,
      '-vf', 'signalstats,metadata=print',
      '-frames:v', '1',
      '-f', 'null',
      '-',
    ]);
    const m = err.match(/lavfi\.signalstats\.YAVG=([0-9.]+)/);
    const val = m ? Number(m[1]) : 128;
    return Number.isFinite(val) && val > 0 ? val : 128;
  } catch {
    return 128;
  }
}

/**
 * Cắt ngược 1 ảnh lưới đã chuyển đổi (từ Nano Banana 2K) thành từng khung hình Full HD 1080p.
 * Tự động tỉa an toàn mép biên `trimPct` (mặc định 1.2%) khi `cols > 1 || rows > 1` để tránh dính vạch chia ô.
 */
export async function splitGridToFrames({
  gridImagePath,
  cols = 2,
  rows = 2,
  validCount = cols * rows,
  outDir,
  startNumber = 1,
  outW = 1080,
  outH = 1920,
  trimPct = 0.012,
  eqFilter = '',
}) {
  fs.mkdirSync(outDir, { recursive: true });
  const count = Math.max(1, Math.min(cols * rows, Number(validCount) || cols * rows));
  const info = await probe(gridImagePath);
  const srcW = info.width || outW;
  const srcH = info.height || outH;

  const isSingle = cols <= 1 && rows <= 1;
  const effTrim = isSingle ? 0 : Math.max(0, Math.min(0.05, Number(trimPct) || 0));
  const rawCellW = srcW / cols;
  const rawCellH = srcH / rows;
  const padX = Math.round(rawCellW * effTrim);
  const padY = Math.round(rawCellH * effTrim);

  const emitted = [];
  const chains = [];
  const outputs = [];
  const splitLabels = Array.from({ length: count }, (_, i) => `[s${i}]`).join('');
  if (count > 1) chains.push(`[0:v]split=${count}${splitLabels}`);

  const eqPart = eqFilter ? `,${eqFilter}` : '';
  for (let i = 0; i < count; i++) {
    const c = i % cols;
    const r = Math.floor(i / cols);
    const cx = Math.max(0, Math.round(c * rawCellW) + padX);
    const cy = Math.max(0, Math.round(r * rawCellH) + padY);
    const maxW = srcW - cx;
    const maxH = srcH - cy;
    const cw = Math.min(even(maxW), even(rawCellW - padX * 2));
    const ch = Math.min(even(maxH), even(rawCellH - padY * 2));

    const inLabel = count > 1 ? `[s${i}]` : '[0:v]';
    const outLabel = `[o${i}]`;
    chains.push(
      `${inLabel}crop=${cw}:${ch}:${cx}:${cy},scale=${outW}:${outH}:flags=lanczos:force_original_aspect_ratio=decrease,pad=${outW}:${outH}:(ow-iw)/2:(oh-ih)/2,unsharp=5:5:0.45:5:5:0.0${eqPart}${outLabel}`,
    );

    const dest = path.join(outDir, `frame_${String(startNumber + i).padStart(5, '0')}.png`);
    outputs.push('-map', outLabel, '-frames:v', '1', dest);
    emitted.push(dest);
  }

  await runFfmpeg([
    '-y',
    '-i', gridImagePath,
    '-filter_complex', chains.join(';'),
    ...outputs,
  ]);

  return emitted;
}

/**
 * Chuẩn bị track âm thanh gốc khớp chính xác với các đoạn clip đã chọn.
 * Trả về đường dẫn file audio hoặc `null` nếu video gốc không có âm thanh.
 */
export async function prepareAudioTrackForClips({ clips, sourceAudioPath = null, dest }) {
  if (sourceAudioPath && fs.existsSync(sourceAudioPath) && clips.every((c) => Number.isFinite(Number(c.start)) && Number.isFinite(Number(c.end)) && Number(c.end) > Number(c.start))) {
    const segs = clips.map((c) => ({ file: sourceAudioPath, start: Number(c.start), end: Number(c.end) }));
    await concatAudioSegments(segs, dest, { fadeMs: 12 });
    return dest;
  }

  const hasAudioFlags = await Promise.all(clips.map((c) => probe(c.path).then((p) => !!p.hasAudio).catch(() => false)));
  if (!hasAudioFlags.some(Boolean)) return null;

  const codecArgs = path.extname(dest).toLowerCase() === '.mp3'
    ? ['-c:a', 'libmp3lame', '-b:a', '192k']
    : ['-c:a', 'aac', '-b:a', '192k'];

  if (clips.length === 1 && hasAudioFlags[0]) {
    await runFfmpeg(['-y', '-i', clips[0].path, '-vn', ...codecArgs, dest]);
    return dest;
  }

  const valid = clips.filter((_, i) => hasAudioFlags[i]);
  if (!valid.length) return null;
  const inputArgs = valid.flatMap((c) => ['-i', c.path]);
  const filter = valid.map((_, i) => `[${i}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[a${i}]`).join(';')
    + ';' + valid.map((_, i) => `[a${i}]`).join('') + `concat=n=${valid.length}:v=0:a=1[aout]`;
  await runFfmpeg([
    '-y', ...inputArgs,
    '-filter_complex', filter,
    '-map', '[aout]',
    '-vn', ...codecArgs,
    dest,
  ]);
  return dest;
}

/**
 * Ghép chuỗi `frame_%05d.png` thành video Full HD 1080p mượt mà (30fps MCI Optical Flow / Blend / Raw),
 * kèm âm thanh gốc nếu có.
 */
export async function assembleFramesToVideo({
  framesDir,
  frameCount,
  extractFps = 10,
  targetFps = 30,
  smoothMode = 'mci',
  targetDuration = null,
  outW = 1080,
  outH = 1920,
  audioFile = null,
  dest,
}) {
  const effectiveFps = targetDuration && targetDuration > 0.2
    ? Math.max(4, Math.min(30, frameCount / targetDuration))
    : Math.max(4, Math.min(30, Number(extractFps) || 10));

  const mode = SMOOTH_MODES[smoothMode] ? smoothMode : 'mci';
  const w = even(outW);
  const h = even(outH);

  let vf;
  if (mode === 'mci') {
    vf = `scale=${w}:${h}:flags=lanczos,minterpolate=fps=${targetFps}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,format=yuv420p`;
  } else if (mode === 'blend') {
    vf = `scale=${w}:${h}:flags=lanczos,minterpolate=fps=${targetFps}:mi_mode=blend,format=yuv420p`;
  } else {
    vf = `scale=${w}:${h}:flags=lanczos,format=yuv420p`;
  }

  const hasAudio = Boolean(audioFile && fs.existsSync(audioFile));
  const args = [
    '-y',
    '-framerate', effectiveFps.toFixed(4),
    '-i', path.join(framesDir, 'frame_%05d.png'),
    ...(hasAudio ? ['-i', audioFile] : []),
    '-vf', vf,
    '-c:v', 'libx264',
    '-preset', mode === 'mci' ? 'medium' : 'veryfast',
    '-crf', '17',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    ...(hasAudio ? ['-map', '0:v:0', '-map', '1:a:0', '-c:a', 'aac', '-b:a', '192k', '-shortest'] : ['-an']),
    dest,
  ];

  await runFfmpeg(args);
  const info = await probe(dest);
  return {
    outputPath: dest,
    duration: info.duration,
    width: info.width,
    height: info.height,
    fps: info.fps,
    hasAudio: info.hasAudio,
    mode,
  };
}
