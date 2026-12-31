// Trình chạy quy trình: lưu trạng thái từng bước vào db.runs, tiếp tục được sau khi server khởi động lại,
// dừng khi có job lỗi (người dùng bấm "Tiếp tục" để chạy lại job lỗi và đi tiếp).
import path from 'node:path';
import { db, save, DIRS, newId, mediaUrl } from '../db.js';
import { createJob, createImportJob, retryJob, cancelJob, applyFlowVideoToJob, settledHooks } from '../queue.js';
import { createMerge, mergeSettledHooks } from '../merge.js';
import { frameAt } from '../ffmpeg.js';
import { WORKFLOWS } from './index.js';
import { runHasProducts, productInputsOf, productItemsOf, codedImagesOf, badgePrefsOf, defaultBrandLogoPrefs } from '../productExport.js';
import { runExportFolderPath, syncRunExportFolder } from '../exportFolder.js';
import { commitBackgroundUsage } from '../lookbookAutoSetup.js';
import { getVideoMotion, snapshotVideoMotion } from '../videoMotions.js';
import fs from 'node:fs';

export function createRun({ workflowId, sourceId, clipIds = [], inputs = {}, clipInputs = {}, options = {}, prompts = {} }) {
  const wf = WORKFLOWS[workflowId];
  if (!wf) throw new Error('Không có quy trình ' + workflowId);
  // Quy trình chỉ làm ảnh (noVideo) không cần video gốc / đoạn cắt
  let source = null;
  let clips = [];
  if (!wf.noVideo) {
    source = db.sources.find((s) => s.id === sourceId);
    if (!source) throw new Error('Không tìm thấy video gốc');
    clips = clipIds.map((id) => db.clips.find((c) => c.id === id && c.sourceId === sourceId));
    if (!clips.length || clips.includes(undefined)) throw new Error('Chọn ít nhất 1 đoạn đã cắt của video gốc này');
  }
  const cleanInputs = {};
  for (const inp of wf.inputs) {
    const v = inputs[inp.key];
    if (inp.multiple) {
      const ids = (Array.isArray(v) ? v : v ? [v] : []).filter((id) => db.assets.find((a) => a.id === id));
      if (inp.required && !ids.length) throw new Error(`Thiếu ${inp.label}`);
      cleanInputs[inp.key] = ids;
    } else {
      if (inp.required && !v) throw new Error(`Thiếu ${inp.label}`);
      if (v && !db.assets.find((a) => a.id === v)) throw new Error(`${inp.label}: ảnh không còn trong thư viện`);
      cleanInputs[inp.key] = v || null;
    }
  }
  // Ảnh mặt sau người dùng chọn cho từng ảnh mặt trước (quy trình có backInput, vd. Video thời trang không voice):
  // { [ảnh mặt trước]: ảnh mặt sau } — chỉ giữ cặp mà cả 2 ảnh còn trong thư viện
  if (wf.backInput && inputs[wf.backInput] && typeof inputs[wf.backInput] === 'object') {
    const has = (id) => typeof id === 'string' && db.assets.some((a) => a.id === id);
    cleanInputs[wf.backInput] = Object.fromEntries(Object.entries(inputs[wf.backInput]).filter(([f, b]) => has(f) && has(b)));
  }
  // Đầu vào có cấu trúc riêng của quy trình (vd. tab Nam: danh sách outfit nhiều món) do quy trình tự kiểm tra / làm sạch
  if (wf.prepareInputs) Object.assign(cleanInputs, wf.prepareInputs(inputs, options));
  if (wf.sunoMode) {
    const aid = options?.audioId;
    if (!aid || !db.audios.find((a) => a.id === aid)) {
      throw new Error('Chưa chọn file nhạc Suno (.mp3)');
    }
  }
  // Ảnh riêng cho từng đoạn (vd. Thay trang phục: mỗi đoạn một bộ trang phục): { [clipId]: { [key]: assetId } }
  const perClip = {};
  for (const clip of clips) {
    const given = clipInputs[clip.id] || {};
    perClip[clip.id] = {};
    for (const inp of wf.perClipInputs || []) {
      const v = given[inp.key] || null;
      if (inp.required && !v) throw new Error(`Đoạn "${clip.name}": thiếu ${inp.label}`);
      if (v && !db.assets.find((a) => a.id === v)) throw new Error(`Đoạn "${clip.name}": ảnh ${inp.label} không còn trong thư viện`);
      perClip[clip.id][inp.key] = v;
    }
  }
  // Bảo toàn đầy đủ options được truyền vào (kể cả promptScene1, promptScene2, customPrompt)
  const opts = {
    ...options,
    ...Object.fromEntries(wf.options.map((o) => [o.key, options[o.key] ?? o.default])),
  };
  // Prompt dùng cho lần chạy này được "đóng băng" vào run để sửa prompt mẫu sau không ảnh hưởng run đang chạy
  const saved = db.settings.workflows?.[workflowId]?.prompts || {};
  const customPromptFor = (k) => {
    if (prompts[k]) return prompts[k];
    if (k === 'case2_scene1' && options.promptScene1) return options.promptScene1;
    if (k === 'case2_scene2' && options.promptScene2) return options.promptScene2;
    if (k === 'case1' && options.customPrompt) return options.customPrompt;
    return saved[k];
  };
  const frozen = Object.fromEntries(
    Object.entries(wf.prompts).map(([k, p]) => [k, (customPromptFor(k) ?? '').trim() || p.text])
  );

  const dfltLogo = productInputsOf(workflowId) ? defaultBrandLogoPrefs() : null;
  const run = {
    id: newId(),
    workflow: workflowId,
    sourceId: source?.id || null,
    clipIds: clips.map((c) => c.id),
    inputs: cleanInputs,
    clipInputs: perClip,
    options: opts,
    prompts: frozen,
    ...(dfltLogo?.enabled ? { badgePrefs: { brandLogo: dfltLogo } } : {}),
    status: 'running',
    stage: null,
    error: null,
    stages: {},
    createdAt: Date.now(),
    finishedAt: null,
  };
  db.runs.unshift(run);
  if (workflowId === 'anh-model' || workflowId === 'anh-model-nam') {
    commitBackgroundUsage(workflowId, cleanInputs.backgrounds || (cleanInputs.background ? [cleanInputs.background] : []));
  }
  save();
  advance(run);
  return run;
}

export function resumeRun(run) {
  if (run.status === 'done') return run;
  // Đang dừng chờ kiểm tra -> người dùng đã duyệt bước đó
  if (run.status === 'paused' && run.stage && run.stages[run.stage]) run.stages[run.stage].approved = true;
  run.status = 'running';
  run.error = null;
  // Chạy lại các job lỗi mà lần chạy đang dùng (job đã bị thay bằng video từ máy thì không còn trong danh sách)
  for (const id of Object.values(run.stages._jobs || {})) {
    const job = db.jobs.find((j) => j.id === id);
    if (job?.status === 'failed' && job.type !== 'import') retryJob(job);
  }
  save();
  advance(run);
  return run;
}

export function cancelRun(run) {
  run.status = 'cancelled';
  run.finishedAt = Date.now();
  // Cancel cả job queued lẫn job running thuộc quy trình này
  for (const j of db.jobs.filter((j) => j.runId === run.id)) {
    if (j.status === 'queued' || j.status === 'running') {
      cancelJob(j.id, 'Quy trình đã huỷ');
    }
  }
  for (const st of Object.values(run.stages || {})) {
    if (st && st.status === 'running') st.status = 'cancelled';
  }
  save();
  return run;
}

export function deleteRun(run, { withJobs = true } = {}) {
  if (withJobs) {
    for (const j of db.jobs.filter((j) => j.runId === run.id)) {
      if (j.status === 'running') {
        cancelJob(j.id, 'Xoá lần chạy');
      }
    }
    for (const j of db.jobs.filter((j) => j.runId === run.id)) {
      for (const a of j.attempts) { rm(a.outputPath); rm(a.thumbPath); }
    }
    db.jobs = db.jobs.filter((j) => j.runId !== run.id);
  }
  db.runs = db.runs.filter((r) => r.id !== run.id);
  save();
}

const rm = (f) => f && fs.rm(f, { force: true }, () => {});

/**
 * Thay video motion của 1 đoạn bằng video người dùng nhập từ máy, rồi làm lại các bước sau nó
 * (thay bối cảnh cho đoạn đó + ghép). files[i] ứng với đoạn thứ i tính từ clipId trong thứ tự của run.
 */
export async function replaceClipVideos(run, clipId, files) {
  const startIdx = run.clipIds.indexOf(clipId);
  if (startIdx < 0) throw new Error('Đoạn này không thuộc lần chạy');
  if (run.status === 'running' && run.stage && run.stage !== 'motion' && run.stage !== 'replace' && run.stage !== 'merge') {
    throw new Error('Chờ quy trình qua bước hiện tại rồi thay');
  }
  const jobsMap = (run.stages._jobs ||= {});
  const replaced = [];
  for (const [i, f] of files.entries()) {
    const cid = run.clipIds[startIdx + i];
    if (!cid) break; // thừa file thì bỏ qua
    const clip = db.clips.find((c) => c.id === cid);
    const job = await createImportJob({
      file: f.path,
      name: f.originalname,
      sourceRange: clip ? { sourceId: clip.sourceId, start: clip.start, end: clip.end } : null,
      runId: run.id,
      stage: 'motion',
      videoLabel: `${clip?.name || cid} (nhập từ máy)`,
    });
    jobsMap[`motion:${cid}`] = job.id;
    delete jobsMap[`replace:${cid}`]; // thay nền lại cho đoạn này
    replaced.push(cid);
  }
  // Các bước phía sau phải chạy lại (kể cả kiểm tra lại video)
  if (run.stages.review && run.stages.review.status !== 'skipped') run.stages.review = { status: 'pending' };
  if (run.stages.replace && run.stages.replace.status !== 'skipped') run.stages.replace.status = 'pending';
  if (run.stages.merge && run.stages.merge.status !== 'skipped') run.stages.merge = { status: 'pending' };
  if (run.status === 'done' || run.status === 'failed' || run.status === 'cancelled') {
    run.status = 'running';
    run.error = null;
    run.finishedAt = null;
  }
  save();
  advance(run);
  return replaced;
}

/**
 * Tải video mới nhất từ Flow về và gán trực tiếp cho bước/job đang cần trong run,
 * sau đó tự động kích hoạt advance(run) để chạy các bước tiếp theo.
 */
export async function importFlowVideoToRun(run, { stageId, clipId, key } = {}) {
  if (run.status === 'failed' || run.status === 'cancelled' || run.status === 'paused') {
    run.status = 'running';
    run.error = null;
    run.finishedAt = null;
  }

  const jobsMap = (run.stages._jobs ||= {});
  let targetKey = key || null;
  let targetStage = stageId || null;

  if (run.workflow === 'video-thoi-trang') {
    if (stageId === 'scene2' || (!stageId && run.stages.scene1?.status === 'done')) {
      targetStage = 'scene2';
      targetKey = 'video:scene2';
    } else {
      targetStage = 'scene1';
      targetKey = jobsMap['video:main'] ? 'video:main' : 'video:scene1';
    }
  } else {
    // Các quy trình khác (dancing, thay-trang-phuc, hat-nhep, fashion-v2v)
    if (clipId) {
      if (run.stages.replace && run.stages.motion?.status === 'done') {
        targetStage = 'replace';
        targetKey = `replace:${clipId}`;
      } else {
        targetStage = 'motion';
        targetKey = `motion:${clipId}`;
      }
    } else if (!targetKey) {
      // Tìm đoạn chưa xong
      for (const cid of run.clipIds || []) {
        const mj = jobsMap[`motion:${cid}`] && db.jobs.find((j) => j.id === jobsMap[`motion:${cid}`]);
        if (!mj || mj.status !== 'done') {
          targetStage = 'motion';
          targetKey = `motion:${cid}`;
          break;
        }
      }
      if (!targetKey && run.options?.replaceBackground) {
        for (const cid of run.clipIds || []) {
          const rj = jobsMap[`replace:${cid}`] && db.jobs.find((j) => j.id === jobsMap[`replace:${cid}`]);
          if (!rj || rj.status !== 'done') {
            targetStage = 'replace';
            targetKey = `replace:${cid}`;
            break;
          }
        }
      }
      if (!targetKey && run.clipIds?.[0]) {
        targetStage = 'motion';
        targetKey = `motion:${run.clipIds[0]}`;
      }
    }
  }
  // Quy trình có phân cảnh khai báo trong wf.sceneJobs (vd. tab Nam không voice: video:scene1..3): người dùng tự tạo video trên
  // Flow (vd. Flow báo "unusual activity") rồi tải về -> gán cho phân cảnh đầu tiên chưa có video xong, kể cả khi lần chạy còn
  // dừng ở bước duyệt / chưa tới bước video. Bước phân cảnh KHÔNG đánh dấu xong ở đây: lần chạy đi tiếp các bước còn lại, tới bước
  // phân cảnh thì ensureJob nhận lại job đã có video (ghi prompt / mã như bình thường) rồi ghép.
  let sceneImport = false;
  if (!targetKey && !clipId) {
    const wf = WORKFLOWS[run.workflow];
    for (const sj of wf?.sceneJobs || []) {
      const stage = sj.key.split(':')[1];
      // trạng thái bước có thể chưa được tạo (lần chạy chưa tới đó): dựa vào điều kiện `when` của bước
      const def = wf.stages.find((s) => s.id === stage);
      if (!def || run.stages[stage]?.status === 'skipped' || (def.when && !def.when(run))) continue;
      const j = jobsMap[sj.key] && db.jobs.find((x) => x.id === jobsMap[sj.key]);
      if (!j || j.status !== 'done') {
        targetKey = sj.key;
        targetStage = stage;
        sceneImport = true;
        break;
      }
    }
    if (sceneImport) {
      // Video đã tự tạo trên Flow = người dùng đã duyệt ảnh xem trước: bước đang dừng chờ duyệt coi như xong
      for (const s of wf.stages) {
        if (s.id === targetStage) break;
        const st = run.stages[s.id];
        if (st && (st.status === 'paused' || (s.id === 'review' && st.status !== 'done'))) Object.assign(st, { status: 'done', approved: true, error: null });
      }
      if (!jobsMap[targetKey] || !db.jobs.some((x) => x.id === jobsMap[targetKey] && x.status !== 'failed')) {
        // Job giữ chỗ KHÔNG xếp hàng (createJob sẽ xếp hàng và tự bấm tạo trên Flow): chỉ nhận video tải từ Flow
        const job = {
          id: newId(), type: 'video', batchId: null, runId: run.id, stage: targetStage, parentJobId: null, sourceRange: null,
          videoPath: null, videoLabel: `${wf.name} · ${targetStage} (tự tạo trên Flow)`, assets: {}, imagePaths: null, template: null,
          meta: null, prompt: '', rawPrompt: false, status: 'importing', error: null, attempts: [], outputPath: null, thumbPath: null,
          createdAt: Date.now(),
        };
        db.jobs.unshift(job);
        jobsMap[targetKey] = job.id;
      }
    }
  }

  if (!targetKey) {
    throw new Error('Không xác định được bước nào cần video để gán');
  }

  let job = jobsMap[targetKey] && db.jobs.find((j) => j.id === jobsMap[targetKey]);
  if (!job) {
    const wf = WORKFLOWS[run.workflow];
    const clip = clipId ? db.clips.find((c) => c.id === clipId) : null;
    job = createJob({
      type: 'video',
      runId: run.id,
      stage: targetStage,
      videoLabel: clip ? `${clip.name} (Flow)` : `${wf?.name || run.workflow} - ${targetStage}`,
    });
    jobsMap[targetKey] = job.id;
  }

  try {
    await applyFlowVideoToJob(job);
  } catch (e) {
    // job giữ chỗ không tải được video: để trạng thái lỗi (không treo ở "importing"), lần sau bấm tải lại sẽ tạo job giữ chỗ mới
    if (sceneImport && job.status === 'importing') { job.status = 'failed'; job.error = e.message; save(); }
    throw e;
  }

  if (sceneImport) {
    // bước phân cảnh chạy lại để nhận job đã có video (xem chú thích ở trên)
    const st = run.stages[targetStage];
    if (st && st.status !== 'pending') { st.status = 'pending'; st.error = null; }
  } else if (targetStage && run.stages[targetStage]) {
    run.stages[targetStage].status = 'done';
    run.stages[targetStage].error = null;
  }

  if (run.workflow === 'video-thoi-trang' && targetStage === 'scene1') {
    if (run.stages.last_frame) {
      run.stages.last_frame.status = 'pending';
      delete run.stages.last_frame.lastFramePath;
    }
    if (run.stages.scene2) run.stages.scene2.status = 'pending';
    if (run.stages.merge) run.stages.merge.status = 'pending';
  } else if (targetStage === 'motion') {
    if (run.stages.review && run.stages.review.status !== 'skipped') run.stages.review = { status: 'pending' };
    if (run.stages.replace && run.stages.replace.status !== 'skipped') run.stages.replace.status = 'pending';
    if (run.stages.merge && run.stages.merge.status !== 'skipped') run.stages.merge = { status: 'pending' };
  } else if (targetStage === 'replace') {
    if (run.stages.merge && run.stages.merge.status !== 'skipped') run.stages.merge = { status: 'pending' };
  }

  save();
  advance(run);
  return { run, job };
}

const locks = new Set();

/**
 * Đồng bộ khi người dùng đổi kết quả 1 bước (thử lại / chọn lần tạo khác / xoá lần tạo / thay video):
 * bước sau đang dùng đầu vào cũ thì bỏ để làm lại. Trả về true nếu có gì phải làm lại.
 */
function syncRun(run) {
  const jobsMap = run.stages._jobs || {};
  const get = (k) => db.jobs.find((j) => j.id === jobsMap[k]);
  let stale = false;
  const reset = (stageId) => {
    const st = run.stages[stageId];
    if (st && st.status !== 'skipped' && st.status !== 'pending') { st.status = 'pending'; stale = true; }
  };
  // Bối cảnh: job ảnh có kết quả mới -> lưu lại ảnh bối cảnh mới, mọi đoạn phải thay nền lại
  const bgState = run.stages.background;
  const bgJob = get('background:bg');
  if (bgState?.assetId && bgJob?.outputPath && bgState.assetFrom && bgState.assetFrom !== bgJob.outputPath) {
    const a = db.assets.find((x) => x.id === bgState.assetId);
    if (a) {
      fs.copyFileSync(bgJob.outputPath, a.path);
      a.flowTitle = bgJob.attempts.find((x) => x.outputPath === bgJob.outputPath)?.flowTitle || null; // ảnh mới trên Flow
    }
    bgState.assetFrom = bgJob.outputPath;
    for (const cid of run.clipIds) delete jobsMap[`replace:${cid}`];
    reset('replace');
    stale = true;
  }
  // Ảnh vóc dáng 16:9 (Fashion V2V) tạo lại -> cập nhật ảnh, kiểm tra lại, mọi đoạn phải tạo video lại
  const trState = run.stages.turnaround;
  const trJob = get('turnaround:sheet');
  if (trState?.assetId && trJob?.outputPath && trState.assetFrom && trState.assetFrom !== trJob.outputPath) {
    const a = db.assets.find((x) => x.id === trState.assetId);
    if (a) {
      fs.copyFileSync(trJob.outputPath, a.path);
      a.flowTitle = trJob.attempts.find((x) => x.outputPath === trJob.outputPath)?.flowTitle || null;
    }
    trState.assetFrom = trJob.outputPath;
    for (const cid of run.clipIds) delete jobsMap[`motion:${cid}`];
    if (run.stages.review && run.stages.review.status !== 'skipped') run.stages.review = { status: 'pending' };
    reset('motion');
    stale = true;
  }
  // Thay nền: đầu vào phải là video motion hiện tại của đoạn đó; video motion đổi -> kiểm tra lại trước khi thay nền
  for (const cid of run.clipIds) {
    const mj = get(`motion:${cid}`);
    const rj = get(`replace:${cid}`);
    if (rj && mj?.outputPath && rj.videoPath !== mj.outputPath) {
      delete jobsMap[`replace:${cid}`];
      if (run.stages.review && run.stages.review.status !== 'skipped') run.stages.review = { status: 'pending' };
      reset('replace');
      stale = true;
    }
  }
  // Ghép: các video nguồn phải đúng là kết quả hiện tại
  const wf = WORKFLOWS[run.workflow];
  const mergeState = run.stages.merge;
  const merge = mergeState?.mergeId && db.merges.find((m) => m.id === mergeState.mergeId);
  if (merge && !wf?.customMergeSync) {
    const finalKey = wf?.finalStageKey ? wf.finalStageKey(run) : (run.options.replaceBackground ? 'replace' : 'motion');
    const current = run.clipIds.map((cid) => get(`${finalKey}:${cid}`)?.outputPath || null);
    const same = merge.inputPaths && current.every((p, i) => p && p === merge.inputPaths[i]);
    if (!same) { run.stages.merge = { status: 'pending' }; stale = true; }
  }
  // Quy trình có luật phụ thuộc riêng (vd. Ảnh model mặc đồ: in lại mã khi mã / ảnh render đổi) tự đồng bộ thêm
  if (wf?.sync && wf.sync(run)) stale = true;
  if (stale) save();
  return stale;
}

// Đồng bộ lại lần chạy sau khi đầu vào của một bước đổi (kết quả job, mã sản phẩm / khung mã…): có bước phải làm lại
// mà lần chạy đã xong/lỗi thì chạy tiếp. Trả về true nếu có bước bị đặt lại.
export function resyncRun(run) {
  const stale = syncRun(run);
  if (stale && (run.status === 'done' || run.status === 'failed')) {
    run.status = 'running';
    run.error = null;
    run.finishedAt = null;
    save();
  }
  advance(run); // đang dừng chờ kiểm tra thì vẫn dừng (advance bỏ qua)
  return stale;
}

/**
 * Dịch khớp âm thanh MP3 Suno gốc (±ms) và chỉ chạy lại bước ghép FFmpeg (0 credit Flow).
 */
export function resyncRunAudio(run, syncOffsetMs = 0) {
  if (run.workflow !== 'nhac-suno') {
    throw new Error('Chỉ quy trình Nhạc Suno hỗ trợ dịch khớp MP3 nhanh');
  }
  const jId = run.stages?._jobs?.['video:part1'];
  const j = jId && db.jobs.find((x) => x.id === jId);
  if (!j?.outputPath || !fs.existsSync(j.outputPath)) {
    throw new Error('Chưa có video thô từ Omni Flash để ghép lại nhạc');
  }
  const clamped = Math.max(-1500, Math.min(1500, Math.round(Number(syncOffsetMs) || 0)));
  run.options = { ...(run.options || {}), syncOffsetMs: clamped };
  run.stages.merge = { status: 'pending' };
  run.status = 'running';
  run.error = null;
  run.finishedAt = null;
  save();
  advance(run);
  return run;
}

/**
 * Kéo bản phân tích & kế hoạch chia hồi (`partPlan`) mới nhất từ Kho Chuyển Động vào run đang chạy/chờ,
 * dựng lại các job video phân cảnh chưa xong (`waiting_manual` / `queued` / `failed`)
 * mà KHÔNG tạo lại ảnh nền / ảnh Look / ảnh xem trước đã xong.
 */
export async function syncRunMotion(run) {
  const key = run?.options?.motion;
  if (typeof key !== 'string' || !key.startsWith('lib:')) {
    throw new Error('Lần chạy này không dùng chuyển động từ Kho Chuyển Động.');
  }
  const motionId = key.slice(4);
  const live = getVideoMotion(motionId);
  if (!live) {
    throw new Error(`Không tìm thấy chuyển động "${motionId}" trong kho.`);
  }
  if (live.analysisStatus !== 'done') {
    throw new Error('Chuyển động trong kho chưa phân tích xong.');
  }

  run.inputs = run.inputs || {};
  run.inputs.motionSnapshot = snapshotVideoMotion(live);

  const wf = WORKFLOWS[run.workflow];
  const jobsMap = (run.stages._jobs ||= {});
  const rebuiltStages = [];
  let earliestStageIdx = Infinity;

  for (const s of wf?.sceneJobs || []) {
    const stageId = s.key.includes(':') ? s.key.split(':')[1] : s.key;
    const jId = jobsMap[s.key];
    const jIdx = jId ? db.jobs.findIndex((x) => x.id === jId) : -1;
    const j = jIdx >= 0 ? db.jobs[jIdx] : null;
    if (!j || j.status !== 'done') {
      const hadStage = Boolean(j || (run.stages[stageId] && run.stages[stageId].status !== 'skipped'));
      if (j) {
        if (j.status === 'running') {
          cancelJob(j.id, 'Cập nhật phân tích chuyển động mới nhất');
        } else if (!j.outputPath && (!j.attempts?.length || j.attempts.every((a) => !a.outputPath))) {
          db.jobs.splice(jIdx, 1);
        }
        delete jobsMap[s.key];
      }
      if (hadStage) {
        run.stages[stageId] = { status: 'pending' };
        const qaKey = `qa_${stageId}`;
        if (run.stages[qaKey]) run.stages[qaKey] = { status: 'pending' };
        rebuiltStages.push(stageId);
        const stIdx = wf.stages.findIndex((st) => st.id === stageId);
        if (stIdx >= 0 && stIdx < earliestStageIdx) earliestStageIdx = stIdx;
      }
    }
  }

  if (run.workflow === 'video-thoi-trang-khong-voice-nam' && rebuiltStages.includes('scene1') && run.stages.motion_prompt) {
    run.stages.motion_prompt = { status: 'pending' };
  }

  if (Number.isFinite(earliestStageIdx)) {
    for (let i = earliestStageIdx + 1; i < wf.stages.length; i++) {
      const stId = wf.stages[i].id;
      const cur = run.stages[stId];
      if (!cur) continue;
      if (stId.startsWith('last_frame') || stId === 'merge' || stId.startsWith('qa_') || cur.status !== 'done') {
        run.stages[stId] = { status: 'pending' };
      }
    }
  }

  if (rebuiltStages.length > 0 && (run.status === 'failed' || run.status === 'done')) {
    run.status = 'running';
    run.error = null;
    run.finishedAt = null;
  }

  save();
  if (run.status === 'running') {
    await advance(run);
  }
  return { run, rebuiltStages, motionId };
}

// Gọi khi 1 job của quy trình đổi kết quả (xong sau khi thử lại, chọn lần tạo khác, xoá lần tạo)
export function touchJob(jobId) {
  const job = db.jobs.find((j) => j.id === jobId);
  const run = job?.runId && db.runs.find((r) => r.id === job.runId);
  if (!run) return;
  resyncRun(run);
}

// Chạy tiếp quy trình từ bước đang dở. Gọi lại bao nhiêu lần cũng được.
export async function advance(run) {
  if (run.status !== 'running' || locks.has(run.id)) return;
  locks.add(run.id);
  try {
    const wf = WORKFLOWS[run.workflow];
    const ctx = makeCtx(run, wf);
    syncRun(run);
    for (const stage of wf.stages) {
      const st = (run.stages[stage.id] ||= { status: 'pending' });
      if (stage.when && !stage.when(run)) { st.status = 'skipped'; continue; }
      if (st.status === 'done' || st.status === 'skipped') continue;
      run.stage = stage.id;
      ctx.state = st;
      st.status = 'running';
      save();
      const result = await stage.run(ctx);
      if (result === 'paused') { st.status = 'paused'; run.status = 'paused'; save(); return; } // chờ người dùng bấm Tiếp tục
      if (result !== 'done') { save(); return; } // 'waiting': chờ job xong rồi quay lại
      st.status = 'done';
      save();
    }
    run.status = 'done';
    run.stage = null;
    run.finishedAt = Date.now();
    save();
    if (wf?.noVideo) {
      syncRunExportFolder(run).catch((e) => console.error('Đồng bộ thư mục ảnh đăng lỗi:', e.message));
    }
  } catch (e) {
    run.status = 'failed';
    run.error = e.message;
    save();
  } finally {
    locks.delete(run.id);
  }
}

export function advanceAll() {
  for (const run of db.runs) if (run.status === 'running') advance(run);
}

function makeCtx(run, wf) {
  const source = db.sources.find((s) => s.id === run.sourceId);
  const clips = run.clipIds.map((id) => db.clips.find((c) => c.id === id)).filter(Boolean);
  const ctx = {
    run,
    source,
    clips,
    inputs: run.inputs,
    clipInputs: run.clipInputs || {}, // ảnh riêng từng đoạn: { [clipId]: { [key]: assetId } }
    stages: run.stages,
    state: null, // trạng thái riêng của bước đang chạy (được lưu)
    prompt: (key) => run.prompts[key] || wf.prompts[key]?.text || '',
    assetPath: (id) => (id ? db.assets.find((a) => a.id === id)?.path || null : null),
    asset: (id) => (id ? db.assets.find((a) => a.id === id) || null : null),

    // Lấy 1 khung hình của video gốc
    async frame(at) {
      if (!source) throw new Error('Quy trình này không có video gốc');
      const file = path.join(DIRS.assets, `frame-${run.id}.jpg`);
      await frameAt(source.path, file, at);
      return file;
    },
    // Tên ảnh trong thư viện (để đặt tên kết quả)
    assetName: (id) => (id ? db.assets.find((a) => a.id === id)?.name || '' : ''),
    // Lấy 1 khung hình của video bất kỳ (vd. video đã render) -> file ảnh đặt tên theo `name`
    async frameOf(videoPath, at, name) {
      const file = path.join(DIRS.assets, `frame-${run.id}-${name}.jpg`);
      await frameAt(videoPath, file, at);
      return file;
    },

    // Tạo job 1 lần duy nhất cho mỗi khoá; lần sau trả về job đã có
    ensureJob(key, spec) {
      const ids = (run.stages._jobs ||= {});
      let job = ids[key] && db.jobs.find((j) => j.id === ids[key]);
      if (!job) {
        job = createJob({ ...spec, runId: run.id, stage: run.stage });
        ids[key] = job.id;
        save();
      }
      return job;
    },
    job: (key) => db.jobs.find((j) => j.id === run.stages._jobs?.[key]),
    jobError: (job) => new Error(`"${job.videoLabel}" lỗi: ${job.error} — bấm Tiếp tục để chạy lại.`),

    // 'done' khi tất cả xong; ném lỗi khi có job lỗi và không còn job nào chạy; còn lại 'waiting'
    waitAll(jobs) {
      if (jobs.every((j) => j.status === 'done')) return 'done';
      const failed = jobs.filter((j) => j.status === 'failed');
      const active = jobs.some((j) => j.status === 'running' || j.status === 'queued' || j.status === 'waiting_manual');
      if (failed.length && !active) throw this.jobError(failed[0]);
      return 'waiting';
    },

    // Lưu file thành 1 ảnh trong thư viện (để dùng lại ở bước khác / quy trình khác)
    // extra: vd. { flowTitle } = tên ảnh trên Flow để dùng lại làm nguyên liệu mà không tải lên lại
    registerAsset(kind, file, name, extra = {}) {
      const id = newId();
      const dest = path.join(DIRS.assets, id + path.extname(file));
      fs.copyFileSync(file, dest);
      const a = { id, kind, name, path: dest, createdAt: Date.now(), runId: run.id, ...extra };
      db.assets.unshift(a);
      save();
      return a;
    },

    // Ghép các job theo thứ tự + âm thanh gốc (khớp từng đoạn) hoặc file âm thanh tuỳ chỉnh (vd. Nhạc Suno), tuỳ chọn xoá logo
    // fileOverrides = { [jobId]: file } ghép bằng file khác thay cho video của job (vd. phân cảnh 2 đã cân màu theo phân cảnh 1)
    ensureMerge({ jobIds, name, removeWatermark, watermarkMode, keepOriginalAudio, fileOverrides, audioId, audioMode, offset, delayMs }) {
      const st = this.state;
      let merge = st.mergeId && db.merges.find((m) => m.id === st.mergeId);
      if (!merge) {
        const useExplicitAudio = audioId !== undefined;
        const sourceAudio = !useExplicitAudio && source ? db.audios.find((a) => a.sourceId === source.id) : null;
        const resolvedAudioId = useExplicitAudio ? (audioId || null) : (sourceAudio?.id || null);
        const resolvedAudioMode = resolvedAudioId
          ? (audioMode || (useExplicitAudio ? 'continuous' : 'match'))
          : null;
        const shouldRemoveWatermark = removeWatermark ?? run.options.removeWatermark ?? db.settings.removeWatermark ?? true;
        const shouldKeepAudio = keepOriginalAudio ?? run.options.keepAudio !== false;
        merge = createMerge({
          jobIds,
          audioId: resolvedAudioId,
          audioMode: resolvedAudioMode,
          offset: Number(offset) || 0,
          delayMs: Number(delayMs) || 0,
          name,
          runId: run.id,
          removeWatermark: shouldRemoveWatermark,
          watermarkMode: watermarkMode || 'delogo',
          keepOriginalAudio: shouldKeepAudio,
          fileOverrides: fileOverrides || {},
        });
        st.mergeId = merge.id;
        save();
      }
      if (merge.status === 'failed') throw new Error('Ghép video lỗi: ' + merge.error);
      return merge.status === 'done' ? 'done' : 'waiting';
    },
  };
  return ctx;
}

// Thông tin run cho giao diện
export function viewRun(run) {
  const wf = WORKFLOWS[run.workflow];
  const jobsMap = run.stages._jobs || {};
  const byKey = (k) => db.jobs.find((j) => j.id === jobsMap[k]);
  // Job "đang được dùng" của từng bước (job cũ bị thay thế không tính)
  const active = Object.fromEntries(Object.entries(jobsMap).map(([k, id]) => [k, db.jobs.find((j) => j.id === id)]).filter(([, j]) => j));
  const jobs = db.jobs.filter((j) => j.runId === run.id);
  const merge = run.stages.merge?.mergeId && db.merges.find((m) => m.id === run.stages.merge.mergeId);
  const bgAsset = run.stages.background?.assetId && db.assets.find((a) => a.id === run.stages.background.assetId);
  const bust = (p, ts) => {
    const u = mediaUrl(p);
    return u && ts ? `${u}?v=${ts}` : u;
  };
  const brief = (j) => j && {
    id: j.id,
    type: j.type,
    status: j.status,
    thumbUrl: bust(j.thumbPath, j.watermarkCleanedAt),
    outputUrl: bust(j.outputPath, j.watermarkCleanedAt),
    label: j.videoLabel,
    imported: j.type === 'import',
    watermarkCleanedAt: j.watermarkCleanedAt || null,
  };
  // Quy trình chỉ làm ảnh: ảnh có mã đã in cho từng ảnh trang phục (key = id ảnh trang phục), xem productExport.codedImagesOf
  const coded = Object.fromEntries(codedImagesOf(run).map((c) => [c.key, c]));
  return {
    ...run,
    workflowName: wf?.name || run.workflow,
    stageList: (wf?.stages || []).map((s) => {
      const st = run.stages[s.id] || { status: 'pending' };
      const sj = Object.entries(active).filter(([k]) => k.startsWith(s.id + ':') || k.endsWith(':' + s.id)).map(([, j]) => j);
      const computedStatus = (run.status === 'failed' && st.status === 'running')
        ? 'failed'
        : (run.status === 'cancelled' && st.status === 'running')
        ? 'cancelled'
        : st.status;
      // hidden: bước không áp dụng cho lần chạy này (vd. phân cảnh 2, 3 của chuyển động 1 phân cảnh) -> giao diện không vẽ
      const hidden = !!(s.hideWhenSkipped && s.when && !s.when(run));
      return { id: s.id, label: s.label, status: computedStatus, done: sj.filter((j) => j.status === 'done').length, total: sj.length, hidden, note: st.note || null };
    }),
    // Từng đoạn: video motion (hoặc video nhập thay thế), video đã thay nền, ảnh riêng của đoạn (nếu quy trình có)
    clipRows: run.clipIds.map((cid) => {
      const clip = db.clips.find((c) => c.id === cid);
      const inputs = Object.fromEntries(
        (wf?.perClipInputs || []).map((inp) => {
          const a = db.assets.find((x) => x.id === run.clipInputs?.[cid]?.[inp.key]);
          return [inp.key, a ? { id: a.id, url: mediaUrl(a.path), name: a.name } : null];
        }),
      );
      return { clipId: cid, name: clip?.name || cid, inputs, motion: brief(byKey(`motion:${cid}`)) || null, replace: brief(byKey(`replace:${cid}`)) || null };
    }),
    // Quy trình có bảng "Mã & sản phẩm" (Ảnh model mặc đồ: mỗi sản phẩm 1 dòng, xem productExport.js).
    hasProductInputs: runHasProducts(run),
    productMode: productInputsOf(run.workflow)?.mode || null,
    productItemCount: productItemsOf(run).filter((i) => i.assetId).length,
    productCount: Object.values(run.products || {}).filter((p) => p?.code).length,
    brandLogoEnabled: !!badgePrefsOf(run)?.brandLogo?.enabled,
    anchorUrl: mediaUrl(run.stages.motion?.anchorPath), // khung mặt đã render của đoạn 1 (Thay trang phục)
    // Ảnh kết quả của quy trình chỉ làm ảnh (key "render:…"): job + ảnh đã lưu vào thư viện (nếu có) + các mã sản phẩm của bộ
    // và bản đã in đủ mã / logo thương hiệu (codedUrl; codedStale = mã / vị trí / kiểu chữ / logo đổi, chưa in lại)
    outputs: Object.entries(active)
      .filter(([k]) => k.startsWith('render:'))
      .map(([k, j]) => {
        const a = j.meta?.assetId && db.assets.find((x) => x.id === j.meta.assetId);
        const c = coded[j.meta?.outfitId];
        return {
          key: k,
          ...brief(j),
          label: j.videoLabel,
          assetId: a?.id || null,
          assetUrl: a ? mediaUrl(a.path) : null,
          outfitId: j.meta?.outfitId || null,
          outfitIndex: j.meta?.outfitIndex ?? null,
          outfitItems: j.meta?.items || null,
          codes: c?.codes || [],
          code: c?.code || null,
          codedUrl: c?.current?.path ? mediaUrl(c.current.path) : null,
          codedHasLogo: !!c?.current?.hasLogo,
          codedWantedLogo: !!c?.hasLogo,
          codedStale: !!c?.stale,
        };
      }),
    // Quy trình khai báo sceneJobs (vd. Video thời trang không voice): job đang dùng của từng phân cảnh, để giao diện hiện
    // thẻ video với các lần tạo (Thử lại / chọn bản tốt nhất) ngay trong lần chạy
    scenes: (wf?.sceneJobs || []).map((s) => ({ ...s, job: brief(byKey(s.key)) || null })).filter((s) => s.job),
    // Quy trình khai báo previewJobs (vd. tab Nam: ảnh xem trước từng outfit): job đang dùng có khoá bắt đầu bằng prefix,
    // để giao diện hiện thẻ ảnh (Thử lại / Sửa prompt / chọn lần tạo) trước khi người dùng duyệt
    // wf.previewAssets(run) = ảnh có sẵn dùng thay cho job (vd. ảnh outfit người dùng tạo ở ô nhập trước khi chạy): hiện cùng
    // nhóm, đánh dấu preset (không có Thử lại)
    previews: (() => {
      const preset = (wf?.previewAssets?.(run) || [])
        .map((p) => {
          const a = db.assets.find((x) => x.id === p.assetId);
          return a && !active[p.key] ? [p.key, { id: null, type: 'image', status: 'done', thumbUrl: mediaUrl(a.path), outputUrl: mediaUrl(a.path), label: p.label, preset: true, assetId: a.id }] : null;
        })
        .filter(Boolean);
      return (wf?.previewJobs || []).flatMap((p) =>
        [...Object.entries(active).map(([k, j]) => [k, brief(j)]), ...preset]
          .filter(([k]) => k.startsWith(p.prefix))
          .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
          .map(([k, v]) => ({ key: k, group: p.label, ...v })),
      );
    })(),
    reviewNote: wf?.reviewNote || null, // câu nhắc khi lần chạy dừng chờ duyệt
    resumeLabel: wf?.resumeLabel || null, // chữ trên nút Tiếp tục khi đang dừng chờ duyệt
    ...(() => {
      const motionLibId = typeof run.options?.motion === 'string' && run.options.motion.startsWith('lib:')
        ? run.options.motion.slice(4)
        : null;
      const liveMotion = motionLibId ? getVideoMotion(motionLibId) : null;
      const snap = run.inputs?.motionSnapshot || null;
      const motionOutdated = Boolean(
        liveMotion
        && liveMotion.analysisStatus === 'done'
        && (
          (liveMotion.updatedAt || 0) > (snap?.updatedAt || snap?.refinedAt || 0)
          || JSON.stringify(liveMotion.partPlan || null) !== JSON.stringify(snap?.partPlan || null)
        ),
      );
      return { motionLibId, motionOutdated };
    })(),
    partQa: Object.fromEntries(
      Object.entries(run.stages || {})
        .filter(([k, st]) => k.startsWith('qa_') && st && typeof st === 'object')
        .map(([k, st]) => {
          const stamp = st.updatedAt || st.requestedAt || 0;
          const bustQa = (p) => {
            const u = mediaUrl(p);
            return u ? (stamp ? `${u}?v=${stamp}` : u) : null;
          };
          return [k, {
            partKey: k.slice(3),
            status: st.status || 'pending',
            pausedFor: st.pausedFor || null,
            approvedFor: st.approvedFor || null,
            requestedByUser: !!st.requestedByUser,
            requestedAt: st.requestedAt || null,
            userNote: st.userNote || '',
            attemptN: st.attemptN || null,
            sheetUrls: (st.sheetPaths || []).map(bustQa).filter(Boolean),
            lastFrameUrl: bustQa(st.lastFramePath),
            seamCompareUrl: bustQa(st.seamComparePath),
            prevEndFrameUrl: bustQa(st.prevEndFramePath),
            currStartFrameUrl: bustQa(st.currStartFramePath),
            note: st.note || null,
            history: (Array.isArray(st.history) ? st.history : []).map((h) => ({
              id: h.id,
              attemptN: h.attemptN,
              action: h.action,
              userNote: h.userNote || '',
              diagnosisVi: h.diagnosisVi || '',
              issues: h.issues || [],
              reviewer: h.reviewer || '',
              createdAt: h.createdAt || 0,
            })),
          }];
        })
    ),
    frameUrl: mediaUrl(run.stages.frame?.path),
    backgroundUrl: bgAsset ? mediaUrl(bgAsset.path) : null,
    background: brief(byKey('background:cgpt:0')) || brief(byKey('background:bg')) || brief(byKey('background:bg:0')) || null, // job sinh ảnh bối cảnh (ưu tiên fallback ChatGPT nếu có)
    // Danh sách tất cả bối cảnh sạch khi quy trình xoay vòng nhiều bối cảnh (gồm cả job vừa làm sạch lẫn ảnh sạch tái sử dụng)
    backgrounds: (() => {
      const bgStage = run.stages.background || {};
      const assetIds = Array.isArray(bgStage.assetIds) && bgStage.assetIds.length
        ? bgStage.assetIds
        : (bgStage.assetId ? [bgStage.assetId] : []);
      const reusedFlags = Array.isArray(bgStage.reused) ? bgStage.reused : [];
      const jobEntries = Object.entries(active)
        .filter(([k]) => k === 'background:bg' || k.startsWith('background:bg:') || k.startsWith('background:cgpt:'))
        .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));

      // Nếu có danh sách reused / assetIds theo chỉ mục -> gộp theo đúng thứ tự bối cảnh
      const rawBgList = Array.isArray(run.inputs?.backgrounds) && run.inputs.backgrounds.length
        ? run.inputs.backgrounds
        : (run.inputs?.background ? [run.inputs.background] : []);
      const hasCgptFallback = jobEntries.some(([k]) => k.startsWith('background:cgpt:'));
      const count = Math.max(assetIds.length, rawBgList.length, reusedFlags.length, jobEntries.length);
      if (count > 0 && (reusedFlags.some(Boolean) || hasCgptFallback)) {
        const items = [];
        for (let idx = 0; idx < count; idx++) {
          const cgptKey = `background:cgpt:${idx}`;
          const flowKey = rawBgList.length <= 1 && idx === 0 ? 'background:bg' : `background:bg:${idx}`;
          const j = active[cgptKey] || active[flowKey] || (idx === 0 ? active['background:bg'] : null);
          const key = active[cgptKey] ? cgptKey : flowKey;
          const a = assetIds[idx] ? db.assets.find((x) => x.id === assetIds[idx]) : null;
          if (j) {
            items.push({ key, index: idx + 1, reused: false, assetId: a?.id || null, name: a?.name || j.videoLabel, ...brief(j) });
          } else if (a) {
            items.push({
              key: `reused:${idx}`,
              index: idx + 1,
              reused: true,
              id: null,
              assetId: a.id,
              name: a.name,
              url: mediaUrl(a.path),
              thumbUrl: mediaUrl(a.path),
              status: 'done',
            });
          }
        }
        return items;
      }

      return jobEntries.map(([k, j], idx) => ({ key: k, index: idx + 1, reused: false, ...brief(j) }));
    })(),
    turnaround: brief(byKey('turnaround:sheet')) || null, // Fashion V2V: job sinh ảnh vóc dáng 16:9
    keyframe: brief(byKey('keyframe:first')) || null, // AI Dancing: job Ảnh Bước 2 khớp góc camera video
    jobIds: jobs.map((j) => j.id),
    exportFolder: wf?.noVideo
      ? {
          path: runExportFolderPath(run),
          count: run.exportFolder?.count || 0,
          updatedAt: run.exportFolder?.updatedAt || null,
        }
      : null,
    merge: merge ? { id: merge.id, status: merge.status, url: mediaUrl(merge.outputPath), thumbUrl: mediaUrl(merge.thumbPath), error: merge.error } : null,
    dancePatch: (run.dancePatch || run.workflow === 'dancing' || run.workflow === 'dancing-frames')
      ? {
          activePatched: Boolean(run.dancePatch?.patchedMergeId && merge?.id === run.dancePatch.patchedMergeId),
          hasOriginal: Boolean(run.dancePatch?.originalMergeId),
          hasPatched: Boolean(run.dancePatch?.patchedMergeId),
          segmentCount: Array.isArray(run.dancePatch?.badSegments) ? run.dancePatch.badSegments.length : 0,
          analysisStatus: run.dancePatch?.analysisStatus || null,
        }
      : null,
  };
}

// Job/merge xong -> chạy tiếp các quy trình đang chờ (và làm lại bước sau nếu kết quả đổi)
settledHooks.push((job) => {
  if (job?.runId) {
    touchJob(job.id);
    if (job.type === 'image' && job.status === 'done') {
      const r = db.runs.find((x) => x.id === job.runId);
      if (r && WORKFLOWS[r.workflow]?.noVideo) {
        syncRunExportFolder(r).catch(() => {});
      }
    }
  }
  advanceAll();
});
mergeSettledHooks.push(() => advanceAll());
setInterval(advanceAll, 15_000).unref();
