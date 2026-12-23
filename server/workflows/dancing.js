// Quy trình "AI Dancing" — Motion Control V2V 3 bước (an toàn chính sách, khớp góc camera, đồng màu đa đoạn):
//   Bước 1: Nhập video gốc (1+ đoạn) + Ảnh KOL/KOC (+ trang phục mặt trước/sau tuỳ chọn) (+ bối cảnh mới tuỳ chọn).
//   Bước 2 (0 credit · Nano Banana 3): Cắt khung hình đầu (0.1s của Đoạn 1) -> dựng 1 Ảnh chuẩn duy nhất
//           (KOL mặc đúng đồ, vóc dáng 1:1, góc camera & mặt sàn khớp 100% khung hình 0.1s; bỏ trống bối cảnh
//           thì giữ nguyên bối cảnh & bảng màu gốc của video) -> dừng duyệt miễn phí.
//   Bước 3: Render Video Motion Control 1 vòng duy nhất (gửi Ảnh Bước 2 + video mẫu; từ Đoạn 2 gửi thêm
//           khung hình cuối PNG RGB24 của đoạn trước để khoá màu & ánh sáng).
//   Bước 4: Cân màu FFmpeg liên hoàn (Y/U/V + Saturation) -> ghép + chèn âm thanh gốc -> xoá logo unblend.
import fs from 'node:fs';
import path from 'node:path';
import { DIRS, db, save } from '../db.js';
import { extractLastFrame, colorMatchVideo } from '../ffmpeg.js';

export const BANNED_DANCING_POLICY_RE = /\b(sexy|seductive|sultry|provocative|cleavage|bust|busty|curves|curvy|buttocks|booty|revealing|skimpy|lingerie|sensual|erotic|skin-baring|alluring|voluptuous|hourglass|g-string|thong|boobs|breasts|nude|naked|nsfw|fetish|intimate|tight|bare|undress|strip|underwear|twerk|jiggle|deepfake|face\s*swap)\b/i;

const KEYFRAME_PROMPT = `Photorealistic commercial fashion still photograph. Inputs, in exact order: {inputs}.

CAMERA, POSE & FRAMING LOCK (100% from image 1):
Keep the exact camera angle, lens focal length, camera height, horizon line, floor perspective, subject scale, and exact starting standing pose from image 1 (the opening frame of the reference video).

SUBJECT & NATURAL BUILD LOCK (1:1 from image 2):
Render the adult fashion model from image 2 with her exact natural facial features, eyes, eyebrows, nose, lips, skin tone, hairstyle, and exact 1:1 natural body build. Preserve her exact upper-torso fullness, defined waist, balanced lower-body and thigh proportions from image 2 — do NOT slim down, narrow, compress, or reshape her silhouette into a generic thin model.

{outfit_rule}

{background_rule}

Clean editorial still photograph with natural anatomy, crisp details, and zero text, logos, watermarks, extra people, or duplicated limbs.`;

const MOTION_PROMPT = `Commercial fashion lookbook motion-control video. Inputs, in exact order: {inputs}.

CHOREOGRAPHY LOCK (STRICT — NO INVENTED MOVES):
Follow the source video choreography frame by frame for its full duration — identical dance steps, arm and hand gestures, head tilts, turns, timing, speed, rhythm, and foot placement on the floor. Every output frame must match the source frame at that exact moment. Strictly DO NOT invent, add, extend, smooth away, slow down, speed up, or improvise any extra movements.

SUBJECT & WARDROBE LOCK:
The performer is the adult fashion model from image 1. Preserve her exact face, hairstyle, 1:1 natural body proportions (exact upper-torso fullness, defined waist, balanced lower-body build from image 1 — never slim or reshape), and complete outfit from image 1 in every frame. She stays fully dressed with anatomically natural hands and limbs. {back_rule}

CAMERA & RIGID BACKGROUND LOCK:
Match the exact camera framing, distance, focal length, and static or locked camera behavior of the source video and image 1. Keep the background architecture, walls, floor, and props from image 1 completely rigid and motionless — zero background warping, breathing, drifting, zooming, or temporal jitter.

COLOR & EXPOSURE LOCK:
{color_rule}

DO NOT: No added text, captions, logos, watermarks, props, or extra people. Ignore source audio (no lip-sync or speech).`;

export function buildKeyframePrompt(template = KEYFRAME_PROMPT, { hasProduct = false, hasBackground = false } = {}) {
  const inputParts = [
    'image 1 = opening frame of the source video (camera angle, horizon, floor plane, and starting pose reference)',
    'image 2 = adult fashion model reference (face, hairstyle, and 1:1 natural body build)',
  ];
  let n = 3;
  if (hasProduct) inputParts.push(`image ${n++} = target garment reference (front view)`);
  if (hasBackground) inputParts.push(`image ${n++} = desired background scene reference`);

  const outfitRule = hasProduct
    ? 'WARDROBE: Dress her fully in the exact outfit shown in the garment reference image (same color, print, fabric texture, neckline, sleeves, length, and cut). Remove all earlier clothing from image 2 so only the target outfit appears; she is fully dressed.'
    : 'WARDROBE: Keep the exact outfit she is already wearing in image 2 (same color, print, fabric texture, fit, and cut); she is fully dressed.';

  const backgroundRule = hasBackground
    ? 'BACKGROUND & PERSPECTIVE ALIGNMENT: Use the architecture, interior details, colors, and natural lighting of the background reference image, strictly re-projected to match the exact camera angle, horizon line, floor plane, and depth of image 1. Harmonize subject lighting and floor contact shadows naturally.'
    : 'BACKGROUND & ORIGINAL COLOR LOCK: Keep the exact background, room, objects, light direction, exposure, white balance, and original color palette of image 1 unchanged — do NOT recolor, brighten, add filters, or alter the room.';

  return String(template || KEYFRAME_PROMPT)
    .replace('{inputs}', inputParts.join('; '))
    .replace('{outfit_rule}', outfitRule)
    .replace('{background_rule}', backgroundRule);
}

export function buildMotionPrompt(template = MOTION_PROMPT, { hasAnchor = false, hasBack = false, hasCustomBackground = false } = {}) {
  const inputParts = [
    'image 1 = approved opening keyframe (performer identity, 1:1 natural build, outfit, background, and lighting reference)',
  ];
  let n = 2;
  if (hasAnchor) {
    inputParts.push(`image ${n++} = final frame of the previous clip (color grading, exposure, white balance, and continuity anchor)`);
  }
  if (hasBack) {
    inputParts.push(`image ${n++} = back view of the same outfit`);
  }
  inputParts.push('then the source video (exact choreography and camera timing to follow frame by frame)');

  const backRule = hasBack
    ? 'When she turns away from the camera, match the back view of the outfit shown in the back-view reference image exactly.'
    : 'When she turns away from the camera, keep the back of the outfit consistent with its front design, color, and fabric.';

  const colorRule = hasAnchor
    ? 'Match the exact color grading, exposure, contrast, white balance, skin tone, and lighting of BOTH image 1 and image 2 (the final frame of the previous clip) consistently from first frame to last frame so the two clips join seamlessly with zero color shift or flicker.'
    : hasCustomBackground
      ? 'Preserve the exact color palette, exposure, contrast, white balance, and lighting of image 1 consistently from the first frame to the last frame — do NOT revert to the source video old background colors, add filters, or shift brightness.'
      : 'Preserve the exact original color palette, exposure, contrast, white balance, and natural lighting of image 1 and the source video from start to finish — do NOT add color filters, regrade, brighten, darken, or flicker.';

  return String(template || MOTION_PROMPT)
    .replace('{inputs}', inputParts.join('; '))
    .replace('{back_rule}', backRule)
    .replace('{color_rule}', colorRule);
}

export default {
  id: 'dancing',
  name: 'AI Dancing',
  icon: '💃',
  description: 'Motion Control 3 bước: dựng 1 Ảnh chuẩn KOL mặc đồ khớp góc camera video (0 credit) -> duyệt miễn phí -> render video 1 vòng (khoá màu, cấm bịa động tác, chống giật nền) -> cân màu FFmpeg & ghép.',
  reviewNote: 'Ảnh Bước 2 (KOL mặc đồ khớp góc camera video) đã tạo xong (0 credit). So sánh với Khung hình gốc bên trên; chưa ưng thì bấm Thử lại / Sửa prompt miễn phí. Ưng rồi bấm ▶ Tiếp tục để render Video Motion Control.',
  resumeLabel: '▶ Tiếp tục: Render Video (Bước 3)',
  finalStageKey: () => 'motion',
  inputs: [
    { key: 'model', kind: 'model', label: 'Ảnh KOL/KOC (hoặc ảnh KOL đã mặc sẵn trang phục)', required: true },
    { key: 'product', kind: 'product', label: 'Ảnh trang phục – mặt trước (bỏ trống nếu KOL đã mặc sẵn)', required: false },
    { key: 'productBack', kind: 'product', label: 'Ảnh trang phục – mặt sau (khi xoay lưng, tuỳ chọn)', required: false },
    { key: 'background', kind: 'background', label: 'Ảnh bối cảnh mới (bỏ trống = giữ nguyên bối cảnh & màu gốc video)', required: false },
  ],
  // Khoá prompt dùng key 'keyframe' và 'motion' (KHÔNG dùng key 'replace' cũ để tránh bị bản sửa tay cũ trong db.json đè)
  prompts: {
    keyframe: { label: 'Bước 2: Tạo ảnh khung hình đầu khớp góc camera (0 credit · {inputs}, {outfit_rule}, {background_rule} điền tự động)', text: KEYFRAME_PROMPT },
    motion: { label: 'Bước 3: Render Video Motion Control ({inputs}, {back_rule}, {color_rule} điền tự động)', text: MOTION_PROMPT },
  },
  options: [
    { key: 'generateKeyframe', label: 'Bước 2: Tạo ảnh khung hình đầu khớp góc camera (0 credit · tắt nếu ảnh KOL đã đứng sẵn đúng bối cảnh & góc quay)', default: true },
    { key: 'reviewKeyframe', label: 'Dừng lại để duyệt Ảnh Bước 2 (0 credit) trước khi render video', default: true },
    { key: 'continuityAnchor', label: 'Khoá màu sắc & ánh sáng liên hoàn từ cuối đoạn trước sang đoạn sau (khi cắt ≥ 2 đoạn)', default: true },
    { key: 'colorMatchClips', label: 'Tự động cân màu FFmpeg giữa các đoạn trước khi ghép (0 credit)', default: true },
    { key: 'merge', label: 'Ghép các đoạn lại + chèn âm thanh gốc', default: true },
    { key: 'removeWatermark', label: 'Tự động xoá logo Gemini khi ghép', default: true },
    { key: 'autoPublish', label: 'Tự động chuyển sang Đăng video khi hoàn thành', default: true },
  ],

  stages: [
    {
      id: 'frame',
      label: 'Cắt ảnh đầu video (0.1s)',
      when: (run) => run.options.generateKeyframe !== false,
      async run(ctx) {
        const firstClip = ctx.clips[0];
        if (!firstClip) throw new Error('Không tìm thấy đoạn video đầu tiên');
        if (!ctx.state.path || ctx.state.fromClip !== firstClip.id || !fs.existsSync(ctx.state.path)) {
          ctx.state.path = await ctx.frameOf(firstClip.path, 0.1, 'first-frame');
          ctx.state.fromClip = firstClip.id;
        }
        return 'done';
      },
    },
    {
      id: 'keyframe',
      label: 'Tạo Ảnh Bước 2 (0 credit)',
      when: (run) => run.options.generateKeyframe !== false,
      async run(ctx) {
        const modelPath = ctx.assetPath(ctx.inputs.model);
        if (!modelPath) throw new Error('Ảnh KOL/KOC không còn trong thư viện');
        const productPath = ctx.assetPath(ctx.inputs.product);
        const bgPath = ctx.assetPath(ctx.inputs.background);
        const imagePaths = [ctx.stages.frame.path, modelPath, productPath, bgPath].filter(Boolean);
        const template = buildKeyframePrompt(ctx.prompt('keyframe'), {
          hasProduct: !!productPath,
          hasBackground: !!bgPath,
        });
        const job = ctx.ensureJob('keyframe:first', {
          type: 'image',
          imagePaths,
          template,
          videoLabel: `Ảnh Bước 2 – ${ctx.source.name}`,
        });
        if (job.status === 'failed') throw ctx.jobError(job);
        if (job.status !== 'done') return 'waiting';
        if (!ctx.state.assetId) {
          const att = job.attempts.find((a) => a.outputPath === job.outputPath);
          ctx.state.assetId = ctx.registerAsset('model', job.outputPath, `Ảnh Bước 2 – ${ctx.source.name}`, { flowTitle: att?.flowTitle || null }).id;
          ctx.state.assetFrom = job.outputPath;
        }
        return 'done';
      },
    },
    {
      id: 'review_keyframe',
      label: 'Duyệt Ảnh Bước 2 (0 credit)',
      when: (run) => run.options.generateKeyframe !== false && run.options.reviewKeyframe !== false,
      async run(ctx) {
        return ctx.state.approved ? 'done' : 'paused';
      },
    },
    {
      id: 'motion',
      label: 'Render Video Motion Control',
      async run(ctx) {
        const useKf = ctx.run.options.generateKeyframe !== false;
        const keyframePath = useKf
          ? (ctx.assetPath(ctx.stages.keyframe?.assetId) || ctx.job('keyframe:first')?.outputPath)
          : ctx.assetPath(ctx.inputs.model);
        if (!keyframePath || !fs.existsSync(keyframePath)) {
          throw new Error(useKf ? 'Chưa có Ảnh Bước 2 hợp lệ để render video' : 'Ảnh KOL/KOC không còn trong thư viện');
        }
        const productBackPath = ctx.assetPath(ctx.inputs.productBack);
        const hasCustomBackground = !!ctx.assetPath(ctx.inputs.background);

        const spec = (clip, anchorPath) => ({
          type: 'motion',
          videoPath: clip.path,
          videoLabel: clip.name,
          imagePaths: [keyframePath, anchorPath, productBackPath].filter(Boolean),
          template: buildMotionPrompt(ctx.prompt('motion'), {
            hasAnchor: !!anchorPath,
            hasBack: !!productBackPath,
            hasCustomBackground,
          }),
          sourceRange: { sourceId: clip.sourceId, start: clip.start, end: clip.end },
        });

        const useAnchor = ctx.run.options.continuityAnchor !== false && ctx.clips.length > 1;
        if (!useAnchor) {
          const jobs = ctx.clips.map((c) => ctx.ensureJob(`motion:${c.id}`, spec(c, null)));
          return ctx.waitAll(jobs);
        }

        const anchors = (ctx.state.anchors ||= {});
        for (let i = 0; i < ctx.clips.length; i++) {
          const clip = ctx.clips[i];
          let anchorPath = null;
          if (i > 0) {
            const prevClip = ctx.clips[i - 1];
            const prevJob = ctx.job(`motion:${prevClip.id}`);
            if (!prevJob || prevJob.status !== 'done' || !prevJob.outputPath) return 'waiting';
            const cached = anchors[prevClip.id];
            if (!cached || cached.from !== prevJob.outputPath || !fs.existsSync(cached.path)) {
              const dest = path.join(DIRS.assets, `anchor-${ctx.run.id}-${i}.png`);
              const p = await extractLastFrame(prevJob.outputPath, dest);
              anchors[prevClip.id] = { path: p, from: prevJob.outputPath };
              if (i === 1) ctx.state.anchorPath = p;
              save();
            }
            anchorPath = anchors[prevClip.id].path;
          }
          const job = ctx.ensureJob(`motion:${clip.id}`, spec(clip, anchorPath));
          if (job.status === 'failed') throw ctx.jobError(job);
          if (job.status !== 'done') return 'waiting';
        }
        return 'done';
      },
    },
    {
      id: 'merge',
      label: 'Cân màu, ghép video & xoá logo',
      when: (run) => run.options.merge,
      async run(ctx) {
        const jobs = ctx.clips.map((clip) => ctx.job(`motion:${clip.id}`));
        if (jobs.some((j) => !j?.outputPath || !fs.existsSync(j.outputPath))) {
          throw new Error('Thiếu video đoạn đã render để ghép');
        }
        const fileOverrides = {};
        if (ctx.run.options.colorMatchClips !== false && jobs.length > 1) {
          const cache = (ctx.state.colorMatches ||= {});
          let prevPath = jobs[0].outputPath;
          const notes = [];
          for (let i = 1; i < jobs.length; i++) {
            const job = jobs[i];
            let entry = cache[job.id];
            if (!entry || entry.ref !== prevPath || entry.from !== job.outputPath || (entry.applied && !fs.existsSync(entry.path))) {
              const out = path.join(DIRS.tmp, `colormatch-${ctx.run.id}-${job.id}-${Date.now()}.mp4`);
              try {
                const r = await colorMatchVideo(prevPath, job.outputPath, out, { includeTop: true, matchSaturation: true });
                entry = {
                  ref: prevPath,
                  from: job.outputPath,
                  path: r.applied ? out : null,
                  applied: r.applied,
                  ky: r.ky,
                  du: r.du,
                  dv: r.dv,
                  ksat: r.ksat,
                  reason: r.reason || null,
                };
              } catch (e) {
                console.error('Cân màu AI Dancing lỗi, giữ nguyên clip:', e.message);
                entry = { ref: prevPath, from: job.outputPath, path: null, applied: false, reason: String(e.message).slice(0, 200) };
              }
              cache[job.id] = entry;
              save();
            }
            if (entry.applied) {
              fileOverrides[job.id] = entry.path;
              prevPath = entry.path;
              const s = (n) => `${n >= 0 ? '+' : ''}${Number(n || 0).toFixed(1)}`;
              notes.push(`Đoạn ${i + 1}: sáng ×${Number(entry.ky || 1).toFixed(2)}, U${s(entry.du)}/V${s(entry.dv)}`);
            } else {
              prevPath = job.outputPath;
            }
          }
          ctx.state.note = notes.length
            ? `Đã cân màu liên hoàn (${notes.join('; ')})`
            : 'Màu giữa các đoạn đã đồng đều (không cần chỉnh)';
        }
        return ctx.ensureMerge({
          jobIds: jobs.map((j) => j.id),
          name: `${ctx.source.name.replace(/\.[^.]+$/, '')} – AI Dancing`,
          removeWatermark: ctx.run.options.removeWatermark ?? true,
          watermarkMode: db.settings.watermarkMode || 'unblend',
          fileOverrides,
        });
      },
    },
  ],

  sync(run) {
    const jobsMap = run.stages._jobs || {};
    const jobOf = (k) => (jobsMap[k] ? db.jobs.find((j) => j.id === jobsMap[k]) : null);
    let changed = false;
    const reset = (stageId) => {
      const st = run.stages[stageId];
      if (st && st.status !== 'skipped' && st.status !== 'pending') {
        st.status = 'pending';
        changed = true;
      }
    };

    // 1. Ảnh Bước 2 đổi kết quả -> cập nhật asset, duyệt lại, làm lại toàn bộ đoạn video & ghép
    const kfState = run.stages.keyframe;
    const kfJob = jobOf('keyframe:first');
    if (kfState?.assetId && kfJob?.outputPath && kfState.assetFrom && kfState.assetFrom !== kfJob.outputPath) {
      const a = db.assets.find((x) => x.id === kfState.assetId);
      if (a) {
        fs.copyFileSync(kfJob.outputPath, a.path);
        a.flowTitle = kfJob.attempts.find((x) => x.outputPath === kfJob.outputPath)?.flowTitle || null;
      }
      kfState.assetFrom = kfJob.outputPath;
      for (const cid of run.clipIds) delete jobsMap[`motion:${cid}`];
      if (run.stages.motion) {
        delete run.stages.motion.anchors;
        delete run.stages.motion.anchorPath;
      }
      if (run.stages.review_keyframe && run.stages.review_keyframe.status !== 'skipped') {
        run.stages.review_keyframe = { status: 'pending' };
      }
      if (run.stages.merge) {
        delete run.stages.merge.colorMatches;
        delete run.stages.merge.mergeId;
      }
      reset('motion');
      reset('merge');
      return true;
    }

    // 2. Khoá màu liên hoàn: Đoạn i đổi -> xoá neo & làm lại Đoạn i+1..N và ghép
    const anchors = run.stages.motion?.anchors;
    if (run.options.continuityAnchor !== false && run.clipIds.length > 1 && anchors) {
      for (let i = 0; i < run.clipIds.length - 1; i++) {
        const cid = run.clipIds[i];
        const mj = jobOf(`motion:${cid}`);
        const a = anchors[cid];
        if (mj?.outputPath && a?.from && a.from !== mj.outputPath) {
          for (let j = i; j < run.clipIds.length - 1; j++) {
            delete anchors[run.clipIds[j]];
            delete jobsMap[`motion:${run.clipIds[j + 1]}`];
          }
          if (i === 0) delete run.stages.motion.anchorPath;
          if (run.stages.merge) {
            delete run.stages.merge.colorMatches;
            delete run.stages.merge.mergeId;
          }
          reset('motion');
          reset('merge');
          changed = true;
          break;
        }
      }
    }

    // 3. Merge inputPaths cũ không khớp -> xoá cache cân màu & ghép lại
    const ms = run.stages.merge;
    const merge = ms?.mergeId && db.merges.find((m) => m.id === ms.mergeId);
    if (merge?.inputPaths) {
      const current = run.clipIds.map((cid) => jobOf(`motion:${cid}`)?.outputPath || null);
      if (current.every(Boolean) && current.some((p, i) => p !== merge.inputPaths[i])) {
        run.stages.merge = { status: 'pending' };
        changed = true;
      }
    }

    return changed;
  },
};
