// Quy trình "AI Dancing" — Khôi phục luồng Video-to-Video gốc đã cho kết quả động tác 95–100%:
//   Gửi thẳng [Ảnh model, Ảnh sản phẩm] + Video gốc lên Google Flow (KHÔNG tạo ảnh toàn cảnh Bước 2,
//   KHÔNG đụng bối cảnh gốc). Cho phép chọn qua lại giữa 2 bản prompt cũ (26fdc9d mặc định & ca11089).
//   Giữ lại 3 nâng cấp quan trọng:
//     1. Tắt âm thanh AI mặc định (muteAiAudio = true -> -91 dB, chỉ gắn lại âm thanh gốc khi ghép).
//     2. Cân màu FFmpeg liên hoàn giữa các đoạn (colorMatchClips = true, đo mép trái/phải + đỉnh, cân Y/U/V + Saturation).
//     3. Xoá logo Gemini sắc nét (unblend thay cho delogo cũ).
import fs from 'node:fs';
import path from 'node:path';
import { DIRS, db, save } from '../db.js';
import { colorMatchVideo } from '../ffmpeg.js';

// Bản 1 (commit 26fdc9d — mặc định)
export const MOTION_PROMPT_V2 = `Video-to-video character and outfit replacement. Inputs, in order: image 1 = the model (face and identity), image 2 = the outfit (product), then the source video.

KEEP EXACTLY FROM THE SOURCE VIDEO, frame by frame, for its full duration:
- The same dance: every movement, pose, gesture, step, turn and hair flip, with identical timing, speed and rhythm. Each output frame must match the source frame at the same moment. Do not add, skip, smooth out, slow down or speed up any movement.
- The same body position and size in the frame, the same distance to the camera, and the same camera framing, angle, zoom and camera movement. If the camera is static in the source, keep it static.
- The same background, room, lighting direction and color temperature. Do not change or clean up the background.
- Do NOT copy the dancer's body build. Keep 1:1 the exact real body proportions, height, shoulders, bust/chest, waist, hips, thighs, build and head-to-body ratio of the KOL/KOC in image 1 in every frame; never slim, flatten, shrink, bulk up or reshape them.

REPLACE:
- The dancer's face, head and hair with the person in image 1. Match her face exactly: face shape, jawline, eyes, eyebrows, nose, lips, skin tone and hairstyle. Keep this same face consistent in every frame, including when she turns her head, moves fast or is partly in profile. The facial expression may follow the source naturally, but the identity must stay the same.
- The dancer's clothing with the garment in image 2. Reproduce it exactly: same color, pattern, print, fabric and sheen, neckline, straps, sleeves, length, fit and every detail. She wears only this garment as her outfit, and it moves, folds and stretches realistically with every dance movement.

DO NOT:
- Do not invent new moves, change the choreography, or change the camera.
- Do not add text, logos, watermarks, captions, extra people, accessories or props that are not in the inputs.
- Do not morph, flicker or drift the face, body or clothes between frames. Hands, fingers, arms and legs must stay natural and anatomically correct.
- Ignore the audio of the source video. No lip-sync or speech.

Output: a photorealistic video with the same duration, aspect ratio and framing as the source video, looking like the person in image 1 performed this exact dance wearing the garment from image 2.`;

// Bản 2 (commit ca11089)
export const MOTION_PROMPT_V1 = `[PROTOCOL: TOTAL_VISUAL_RECONSTRUCTION]
IDENTITY_FUSION (MULTI-VIEW): Using 3D skeletal motion transfer.
[CORE DIRECTIVE: SKELETAL_IDENTITY_ANCHORING]
1. KINETIC_PRIORITY: The rhythmic timing, speed, and spatial translation of the source video are SACROSANCT. Do not alter the dance path.
2. GEOMETRIC_RECONSTRUCTION: Sculpt the target face's bone structure (jawline, brow, eye sockets) EXACTLY as the reference photo.
3. MOTION_MAP: Anchor every facial pixel onto the source video's head-skeleton. The face must "slide" perfectly with the original dance movement.
4. IDENTITY_OVER_EXPRESSION: If there is a conflict, prioritize the static geometry of the reference face over the fluid expressions of the source.
5. SILENT_WORKFLOW: Ignore all audio data. No lip-sync or speech editing.
STRICT MOTION LOCK: Maintain 100% original skeletal movement. Zero spatial distortion. Keep limb and torso trajectories identical to source.
STRICT KOL/KOC BODY LOCK: Keep 1:1 the exact real body proportions, height, build, shoulders, bust/chest, waist, hips, thighs and head-to-body ratio of the KOL/KOC in image 1 in every frame; never slim, flatten, shrink, bulk up or copy the source dancer's physique.
FINAL_OBJECTIVE: Transfer only the source dance movement onto the exact face and real body of the KOL/KOC in image 1, wearing the reference outfit. The face, body proportions and outfit MUST match the reference photos while the dance MUST match the source video.`;

export default {
  id: 'dancing',
  name: 'AI Dancing',
  icon: '💃',
  tab: { group: 'dancing', label: '🎬 Flow V2V', title: 'AI Dancing' },
  description: 'Gửi thẳng [Ảnh model, Ảnh sản phẩm] + Video gốc lên Flow V2V (chọn qua lại 2 bản prompt cũ 26fdc9d / ca11089), tắt tiếng AI mặc định, cân màu FFmpeg liên hoàn & ghép âm thanh gốc.',
  finalStageKey: () => 'motion',
  inputs: [
    { key: 'model', kind: 'model', label: 'Ảnh model (KOL/KOC)', required: true },
    { key: 'product', kind: 'product', label: 'Ảnh sản phẩm / trang phục (tuỳ chọn)', required: false },
  ],
  prompts: {
    motion: { label: 'Bản 1 (26fdc9d · Mặc định): Thay nhân vật + sản phẩm (KEEP EXACTLY / REPLACE / DO NOT)', text: MOTION_PROMPT_V2 },
    motion_protocol: { label: 'Bản 2 (ca11089): PROTOCOL TOTAL_VISUAL_RECONSTRUCTION / 3D skeletal motion lock', text: MOTION_PROMPT_V1 },
  },
  options: [
    {
      key: 'promptPreset',
      label: 'Chọn bản prompt Motion',
      default: 'v2_clear',
      options: [
        { value: 'v2_clear', label: 'Bản 1 (26fdc9d · Mặc định) — KEEP EXACTLY / REPLACE / DO NOT' },
        { value: 'v1_protocol', label: 'Bản 2 (ca11089) — PROTOCOL TOTAL_VISUAL_RECONSTRUCTION' },
      ],
    },
    { key: 'muteAiAudio', label: 'Tắt âm thanh khi AI tạo video (chỉ gắn âm thanh gốc khi ghép)', default: true },
    { key: 'colorMatchClips', label: 'Tự động cân màu FFmpeg giữa các đoạn trước khi ghép (0 credit)', default: true },
    { key: 'merge', label: 'Ghép các đoạn lại + chèn âm thanh gốc', default: true },
    { key: 'removeWatermark', label: 'Tự động xoá logo Gemini khi ghép', default: true },
    { key: 'autoPublish', label: 'Tự động chuyển sang Đăng video khi hoàn thành', default: true },
  ],

  stages: [
    {
      id: 'motion',
      label: 'Thay nhân vật + sản phẩm',
      async run(ctx) {
        const promptKey = ctx.run.options.promptPreset === 'v1_protocol' ? 'motion_protocol' : 'motion';
        const muteAiAudio = ctx.run.options.muteAiAudio !== false;
        const jobs = ctx.clips.map((clip) =>
          ctx.ensureJob(`motion:${clip.id}`, {
            type: 'motion',
            videoPath: clip.path,
            videoLabel: clip.name,
            assets: { model: ctx.inputs.model || null, product: ctx.inputs.product || null },
            template: ctx.prompt(promptKey),
            ...(muteAiAudio ? { meta: { flowVideoAudio: 'mute' } } : {}),
            sourceRange: { sourceId: clip.sourceId, start: clip.start, end: clip.end },
          }),
        );
        return ctx.waitAll(jobs);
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
          keepOriginalAudio: ctx.run.options.muteAiAudio === false,
          fileOverrides,
        });
      },
    },
  ],

  sync(run) {
    const jobsMap = run.stages._jobs || {};
    const jobOf = (k) => (jobsMap[k] ? db.jobs.find((j) => j.id === jobsMap[k]) : null);
    const ms = run.stages.merge;
    const merge = ms?.mergeId && db.merges.find((m) => m.id === ms.mergeId);
    if (merge?.inputPaths) {
      const current = run.clipIds.map((cid) => jobOf(`motion:${cid}`)?.outputPath || null);
      if (current.every(Boolean) && current.some((p, i) => p !== merge.inputPaths[i])) {
        run.stages.merge = { status: 'pending' };
        return true;
      }
    }
    return false;
  },
};
