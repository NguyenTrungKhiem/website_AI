// Quy trình "AI Dancing – Tách Ảnh FFmpeg (0 credit)":
//   1. Tách chuỗi khung hình từ các đoạn clip đã cắt & đóng gói lưới 2×2 (mặc định Full HD 1080p) / 3×3 / 1×1.
//   2. Tạo 1 Ảnh Neo 2K (0 credit) thay mặt + vóc dáng 1:1 + trang phục ngay trên khung hình gốc, dừng duyệt.
//   3. Chuyển đổi từng ảnh lưới độc lập bằng Nano Banana (0 credit) bám sát Ảnh Neo.
//   4. Cắt ngược từng ô (tỉa biên chống lệch vạch), cân sáng nhẹ liên hoàn giữa các lưới.
//   5. Ghép thành video 1080p Full HD 30fps mượt mà (Optical Flow MCI / Blend / Raw) + âm thanh gốc 100%.
import fs from 'node:fs';
import path from 'node:path';
import { DIRS, db, save, newId } from '../db.js';
import { thumbnail } from '../ffmpeg.js';
import {
  GRID_LAYOUTS,
  SMOOTH_MODES,
  extractClipFramesAndGrids,
  measureImageLuma,
  splitGridToFrames,
  prepareAudioTrackForClips,
  assembleFramesToVideo,
} from '../dancingFrames.js';

export const ANCHOR_PROMPT = `Photorealistic fashion dance frame replacement.
Inputs, in order: image 1 = a single frame from the source dance video; image 2 = the target KOL/KOC person (identity and exact real body proportions); image 3 (optional) = the target outfit/product.
Keep 100% of image 1 EXACTLY unchanged: the exact same body pose, head angle, hand and finger positions, standing spot, camera framing, perspective, background room, furniture, shadows, lighting direction and color temperature.
Replace ONLY the dancer's face, hair, and clothing:
- Face & hair: exact match to image 2 (face shape, jawline, eyes, eyebrows, nose, lips, skin tone, hairstyle).
- HAIR PLACEMENT (STRICT — CLEAR FRONT OUTFIT VIEW): keep hair neatly draped behind her shoulders and back (or styled up) so it never obscures the front neckline or details of the outfit.
- STRICT KOL/KOC BODY LOCK: keep 1:1 the exact real body proportions, height, shoulders, bust/chest, waist, hips, thighs, arm fullness and head-to-body ratio of the person in image 2; never slim, flatten, shrink, bulk up, or copy the original dancer's build.
- Outfit: if image 3 is provided, wear the EXACT garment from image 3 (exact color, fabric, sheen, print, neckline, fit, length); otherwise keep the outfit from image 2.
Output ONE single crisp photorealistic photo matching the exact aspect ratio of image 1. No borders, no collage, no text, no logos, no watermarks.`;

export const GRID_PROMPT_TEMPLATE = `Exact {COLS}x{ROWS} photo grid frame-by-frame character replacement.
Inputs, in order: image 1 = a flush {COLS}x{ROWS} contact-sheet grid containing {COUNT} sequential dance video frames arranged left-to-right, top-to-bottom; image 2 = the APPROVED target anchor frame showing the exact person, face, 1:1 body proportions, outfit, room and lighting; image 3 (optional) = the target outfit/product reference for exact fabric and garment detail.

STRICT GRID LAYOUT LOCK (CRITICAL):
- Output ONE single flush {COLS}x{ROWS} grid image containing EXACTLY {COUNT} equal-sized panels in the EXACT same row/column positions as image 1.
- NO outer borders, NO white/black margins, NO rounded corners, NO gap lines or grid dividers, NO labels, NO numbers, NO text, NO watermarks.
- Every panel MUST align pixel-for-pixel with its matching panel in image 1: keep the exact same pose, arm/leg trajectory, hand/finger position, head tilt, body scale, camera framing, background room and lighting of that specific panel.

REPLACE THE DANCER IN ALL {COUNT} PANELS WITH THE EXACT SAME PERSON FROM image 2:
- Face & hair: 100% identical to image 2 in every panel (no identity drift between panels).
- STRICT KOL/KOC BODY LOCK: preserve 1:1 the exact real body proportions, shoulders, bust/chest, waist, hips, thighs and head-to-body ratio from image 2 in every panel; never slim, flatten, shrink, or copy the original dancer's body.
- Outfit: 100% identical to image 2{PRODUCT_REF} in every panel — same color, fabric, sheen, cut, length, moving naturally with each panel's pose.
- Lighting & color tone: identical warm/cool balance, exposure and room details across all {COUNT} panels with no flickering or color shift.`;

function fillGridPrompt(tpl, { cols, rows, count, hasProduct }) {
  return String(tpl || GRID_PROMPT_TEMPLATE)
    .replace(/\{COLS\}/g, String(cols))
    .replace(/\{ROWS\}/g, String(rows))
    .replace(/\{COUNT\}/g, String(count))
    .replace(/\{PRODUCT_REF\}/g, hasProduct ? ' and image 3' : '');
}

export default {
  id: 'dancing-frames',
  name: 'AI Dancing – Tách Ảnh FFmpeg',
  icon: '🎞️',
  tab: { group: 'dancing', label: '🎞️ Tách Ảnh FFmpeg (0 credit)', title: 'AI Dancing' },
  customMergeSync: true,
  description: 'Tách khung hình bằng FFmpeg → gom lưới 2×2 (1080p HD) → tạo 1 Ảnh Neo 2K (0 credit) → đổi mặt, vóc dáng 1:1 & trang phục toàn bộ lưới (0 credit) → cắt ngược, cân sáng & ghép mượt 30fps Optical Flow kèm âm thanh gốc.',
  previewJobs: [
    { prefix: 'anchor:', label: 'Ảnh Neo trong bối cảnh nhảy (0 credit)' },
    { prefix: 'grid:', label: 'Các ảnh lưới khung hình (0 credit)' },
  ],
  reviewNote: 'Ảnh Neo (0 credit) đã tạo xong. Kiểm tra khuôn mặt, vóc dáng 1:1 và trang phục trên Ảnh Neo; chưa ưng thì Thử lại / Lấy từ Flow ngay trên thẻ ảnh. Ưng rồi bấm Tiếp tục để tự động chuyển đổi toàn bộ các lưới khung hình và ghép thành video 1080p 30fps mượt mà.',
  resumeLabel: '▶ Đã ưng Ảnh Neo: chạy lưới khung hình & ghép 1080p 30fps',
  runLabel: '▶ Tách khung hình & tạo Ảnh Neo (0 credit)',
  inputs: [
    { key: 'model', kind: 'model', label: 'Ảnh model (KOL/KOC)', required: true },
    { key: 'product', kind: 'product', label: 'Ảnh sản phẩm / trang phục (tuỳ chọn)', required: false },
  ],
  prompts: {
    anchor: { label: 'Bước 2 – Ảnh Neo 2K (thay mặt, vóc dáng 1:1 & đồ vào khung hình mẫu)', text: ANCHOR_PROMPT },
    grid: { label: 'Bước 3 – Chuyển đổi từng ảnh lưới ({COLS}, {ROWS}, {COUNT}, {PRODUCT_REF})', text: GRID_PROMPT_TEMPLATE },
  },
  options: [
    {
      key: 'layout',
      label: 'Bố cục lưới ảnh (càng ít ô/ảnh càng nét Full HD)',
      default: '2x2',
      options: Object.entries(GRID_LAYOUTS).map(([value, spec]) => ({ value, label: spec.label })),
    },
    {
      key: 'extractFps',
      label: 'Tốc độ tách khung hình (10fps × 3 = 30fps đều nhịp)',
      default: '10',
      options: [
        { value: '10', label: '10 fps (Khuyên dùng — khớp bội số 30fps, không giật nhịp)' },
        { value: '8', label: '8 fps (Nhanh hơn ~20%)' },
        { value: '12', label: '12 fps (Siêu mượt cho vũ đạo rất nhanh)' },
      ],
    },
    {
      key: 'smoothMode',
      label: 'Chế độ ghép làm mượt video 1080p',
      default: 'mci',
      options: Object.entries(SMOOTH_MODES).map(([value, label]) => ({ value, label })),
    },
    { key: 'reviewAnchor', label: 'Dừng duyệt Ảnh Neo (0 credit) trước khi chạy toàn bộ lưới', default: true },
    { key: 'colorMatchGrids', label: 'Cân sáng nhẹ giữa các lưới liên tiếp (tránh chớp sáng)', default: true },
    { key: 'autoPublish', label: 'Tự động chuyển sang Đăng video khi hoàn thành', default: true },
  ],

  stages: [
    {
      id: 'extract',
      label: 'Tách khung hình & đóng gói lưới FFmpeg',
      async run(ctx) {
        const layout = GRID_LAYOUTS[ctx.run.options.layout] ? ctx.run.options.layout : '2x2';
        const fps = Number(ctx.run.options.extractFps) || 10;
        const sig = [layout, fps, ...ctx.clips.map((c) => `${c.id}:${c.path}:${c.start}:${c.end}`)].join('|');
        const ready = ctx.state.sig === sig
          && Array.isArray(ctx.state.grids)
          && ctx.state.grids.length > 0
          && fs.existsSync(ctx.state.anchorFramePath || '')
          && ctx.state.grids.every((g) => fs.existsSync(g.gridPath));
        if (!ready) {
          const workDir = path.join(DIRS.tmp, `df-${ctx.run.id}`);
          const result = await extractClipFramesAndGrids({ clips: ctx.clips, workDir, fps, layout });
          Object.assign(ctx.state, result, { sig, workDir });
          ctx.state.note = `Đã tách ${result.totalFrames} khung (${result.fps}fps, ~${result.totalDuration.toFixed(1)}s) → ${result.grids.length} ảnh lưới ${result.cols}×${result.rows} (${result.outW}×${result.outH}).`;
        }
        return 'done';
      },
    },
    {
      id: 'anchor',
      label: 'Tạo Ảnh Neo 2K (0 credit)',
      async run(ctx) {
        const modelPath = ctx.assetPath(ctx.inputs.model);
        if (!modelPath) throw new Error('Ảnh model (KOL/KOC) không còn trong thư viện');
        const productPath = ctx.inputs.product ? ctx.assetPath(ctx.inputs.product) : null;
        const srcFrame = ctx.stages.extract?.anchorFramePath;
        if (!srcFrame || !fs.existsSync(srcFrame)) throw new Error('Chưa có khung hình mẫu để tạo Ảnh Neo');

        const aspectRatio = ctx.stages.extract?.aspectRatio || '9:16';
        const job = ctx.ensureJob('anchor:0', {
          type: 'image',
          imagePaths: [srcFrame, modelPath, ...(productPath ? [productPath] : [])],
          template: ctx.prompt('anchor'),
          videoLabel: `Ảnh Neo AI Dancing (0 credit) – ${ctx.assetName(ctx.inputs.model)}`,
          meta: { aspectRatio, imageQuality: '2K', kind: 'lookbook', stage: 'df-anchor' },
        });
        if (job.status === 'failed') throw ctx.jobError(job);
        if (job.status !== 'done') return 'waiting';
        if (ctx.state.from !== job.outputPath) {
          const att = (job.attempts || []).find((a) => a.outputPath === job.outputPath);
          const a = ctx.registerAsset('lookbook', job.outputPath, `Ảnh Neo AI Dancing – ${ctx.assetName(ctx.inputs.model)}`, {
            flowTitle: att?.flowTitle || null,
            fromJobId: job.id,
          });
          ctx.state.assetId = a.id;
          ctx.state.from = job.outputPath;
        }
        return 'done';
      },
    },
    {
      id: 'review_anchor',
      label: 'Duyệt Ảnh Neo',
      hideWhenSkipped: true,
      when: (run) => run.options.reviewAnchor !== false,
      async run(ctx) {
        return ctx.state.approved ? 'done' : 'paused';
      },
    },
    {
      id: 'grids',
      label: 'Chuyển đổi các ảnh lưới (0 credit)',
      async run(ctx) {
        const ext = ctx.stages.extract;
        if (!ext?.grids?.length) throw new Error('Chưa có danh sách ảnh lưới để chuyển đổi');
        const anchorPath = ctx.assetPath(ctx.stages.anchor?.assetId) || ctx.job('anchor:0')?.outputPath;
        if (!anchorPath || !fs.existsSync(anchorPath)) throw new Error('Chưa có Ảnh Neo đã duyệt');
        const productPath = ctx.inputs.product ? ctx.assetPath(ctx.inputs.product) : null;
        const tpl = fillGridPrompt(ctx.prompt('grid'), {
          cols: ext.cols,
          rows: ext.rows,
          count: ext.perGrid,
          hasProduct: Boolean(productPath),
        });
        const jobs = ext.grids.map((g) =>
          ctx.ensureJob(`grid:${g.index}`, {
            type: 'image',
            imagePaths: [g.gridPath, anchorPath, ...(productPath ? [productPath] : [])],
            template: tpl,
            videoLabel: `Lưới ${g.index + 1}/${ext.grids.length} (${ext.cols}×${ext.rows} · khung ${g.startFrame}–${g.endFrame})`,
            meta: {
              aspectRatio: ext.aspectRatio || '9:16',
              imageQuality: '2K',
              stage: 'df-grid',
              gridIndex: g.index,
            },
          }),
        );
        return ctx.waitAll(jobs);
      },
    },
    {
      id: 'merge',
      label: 'Cắt ngược lưới & ghép video 1080p 30fps',
      async run(ctx) {
        const ext = ctx.stages.extract;
        if (!ext?.grids?.length) throw new Error('Thiếu thông tin lưới đã tách');
        const gridJobs = ext.grids.map((g) => ctx.job(`grid:${g.index}`));
        if (gridJobs.some((j) => !j?.outputPath || !fs.existsSync(j.outputPath))) {
          throw new Error('Còn ảnh lưới chưa hoàn thành để cắt và ghép video');
        }

        const workDir = ext.workDir || path.join(DIRS.tmp, `df-${ctx.run.id}`);
        const outFramesDir = path.join(workDir, 'out-frames');
        fs.rmSync(outFramesDir, { recursive: true, force: true });
        fs.mkdirSync(outFramesDir, { recursive: true });

        const doColorMatch = ctx.run.options.colorMatchGrids !== false && gridJobs.length > 1;
        const refLuma = doColorMatch ? await measureImageLuma(gridJobs[0].outputPath) : 128;

        let cursor = 1;
        for (let i = 0; i < ext.grids.length; i++) {
          const g = ext.grids[i];
          const job = gridJobs[i];
          let eqFilter = '';
          if (doColorMatch && i > 0) {
            const lum = await measureImageLuma(job.outputPath);
            const delta = Math.max(-12.75, Math.min(12.75, refLuma - lum)); // giới hạn ±0.05 chuẩn ffmpeg eq brightness
            if (Math.abs(delta) >= 2.0) {
              eqFilter = `eq=brightness=${(delta / 255).toFixed(4)}`;
            }
          }
          const emitted = await splitGridToFrames({
            gridImagePath: job.outputPath,
            cols: ext.cols,
            rows: ext.rows,
            validCount: g.validCount,
            outDir: outFramesDir,
            startNumber: cursor,
            outW: ext.outW,
            outH: ext.outH,
            trimPct: 0.012,
            eqFilter,
          });
          cursor += emitted.length;
        }
        const totalEmitted = cursor - 1;

        const sourceAudio = ctx.source ? db.audios.find((a) => a.sourceId === ctx.source.id)?.path || null : null;
        const audioDest = path.join(workDir, sourceAudio ? 'synced-audio.mp3' : 'synced-audio.m4a');
        const audioFile = await prepareAudioTrackForClips({
          clips: ctx.clips,
          sourceAudioPath: sourceAudio,
          dest: audioDest,
        });

        const mergeId = newId();
        const dest = path.join(DIRS.merged, `${mergeId}.mp4`);
        const smoothMode = SMOOTH_MODES[ctx.run.options.smoothMode] ? ctx.run.options.smoothMode : 'mci';
        const assembled = await assembleFramesToVideo({
          framesDir: outFramesDir,
          frameCount: totalEmitted,
          extractFps: ext.fps,
          targetFps: 30,
          smoothMode,
          targetDuration: ext.totalDuration || null,
          outW: ext.outW,
          outH: ext.outH,
          audioFile,
          dest,
        });

        const thumbPath = path.join(DIRS.merged, `${mergeId}.jpg`);
        await thumbnail(dest, thumbPath).catch(() => {});

        const baseName = ctx.source?.name ? ctx.source.name.replace(/\.[^.]+$/, '') : 'AI Dancing';
        const merge = {
          id: mergeId,
          name: `${baseName} – AI Dancing FFmpeg 1080p`,
          jobIds: gridJobs.map((j) => j.id),
          audioId: null,
          audioMode: null,
          offset: 0,
          delayMs: 0,
          runId: ctx.run.id,
          watermarkMode: 'unblend',
          watermarkRemoved: true,
          keepOriginalAudio: false,
          inputPaths: gridJobs.map((j) => j.outputPath),
          status: 'done',
          error: null,
          outputPath: dest,
          thumbPath,
          duration: assembled.duration,
          createdAt: Date.now(),
          finishedAt: Date.now(),
        };
        db.merges.unshift(merge);
        ctx.state.mergeId = mergeId;
        ctx.state.note = `Đã ghép ${totalEmitted} khung → ${assembled.width}×${assembled.height} · ${assembled.fps}fps (${smoothMode}) · ${assembled.duration.toFixed(1)}s${audioFile ? ' + âm thanh gốc' : ''}.`;
        save();
        return 'done';
      },
    },
  ],

  sync(run) {
    const jobsMap = (run.stages._jobs ||= {});
    const jobOf = (k) => (jobsMap[k] ? db.jobs.find((j) => j.id === jobsMap[k]) : null);
    let changed = false;

    // Nếu Ảnh Neo đổi bản (Thử lại / Lấy từ Flow): cập nhật asset tại chỗ, KHÔNG xoá các lưới đã làm & KHÔNG tự unpause
    const jAnchor = jobOf('anchor:0');
    if (jAnchor?.outputPath && run.stages.anchor?.from && run.stages.anchor.from !== jAnchor.outputPath) {
      const existing = db.assets.find((a) => a.fromJobId === jAnchor.id && a.fromOutputPath === jAnchor.outputPath);
      if (existing) {
        run.stages.anchor.assetId = existing.id;
      } else {
        const assetId = newId();
        const ext = path.extname(jAnchor.outputPath) || '.png';
        let dest = jAnchor.outputPath;
        if (fs.existsSync(jAnchor.outputPath)) {
          dest = path.join(DIRS.assets, assetId + ext);
          fs.copyFileSync(jAnchor.outputPath, dest);
        }
        const att = (jAnchor.attempts || []).find((a) => a.outputPath === jAnchor.outputPath);
        const asset = {
          id: assetId,
          kind: 'lookbook',
          name: `Ảnh Neo AI Dancing`,
          path: dest,
          createdAt: Date.now(),
          runId: run.id,
          fromJobId: jAnchor.id,
          fromOutputPath: jAnchor.outputPath,
          flowTitle: att?.flowTitle || null,
        };
        db.assets.unshift(asset);
        run.stages.anchor.assetId = asset.id;
      }
      run.stages.anchor.from = jAnchor.outputPath;
      changed = true;
    }

    // Nếu bất kỳ ảnh lưới nào đổi bản sau khi đã ghép -> CHỈ đặt lại bước merge để FFmpeg ghép lại trong vài giây
    const ms = run.stages.merge;
    const merge = ms?.mergeId && db.merges.find((m) => m.id === ms.mergeId);
    const grids = run.stages.extract?.grids || [];
    if (merge?.inputPaths && grids.length) {
      const current = grids.map((g) => jobOf(`grid:${g.index}`)?.outputPath || null);
      if (current.every(Boolean) && current.some((p, i) => p !== merge.inputPaths[i])) {
        run.stages.merge = { status: 'pending' };
        changed = true;
      }
    }
    return changed;
  },
};
