// Quản lý Cổng duyệt & QA cho MỌI phân cảnh (Part 1, Part 2, Part 3 / Scene 1..3) + Đối chiếu điểm nối giữa 2 đoạn.
// Quy trình: Muse AI tải video từng phân cảnh về -> DỪNG tại qa_<partKey> để bạn xem ->
//   • Ổn: bấm "✅ Ổn rồi — Chạy tiếp ..." -> tự cắt khung cuối & chạy phân cảnh sau (hoặc Ghép video cuối).
//   • Chưa ổn: bấm "🔍 Nhờ Antigravity kiểm tra & sửa chạy lại" -> tự cắt Contact Sheet 0.5s/khung + khung cuối
//     + (với Part >= 2) ảnh so sánh điểm nối 2×3 `seam-compare.png`, copy lệnh `/qv <runId> <partKey>` ->
//     chính Antigravity soi ảnh đối chiếu gốc & điểm nối, sửa prompt (và duration nếu cần) & retry không giới hạn đến khi đạt.
import fs from 'node:fs';
import path from 'node:path';
import { db, save, DIRS, newId, mediaUrl } from './db.js';
import { probe, frameAt } from './ffmpeg.js';
import { retryJob, cancelJob, getJobManualInfo } from './queue.js';
import { buildSingleContactSheet, buildSeamCompareSheet } from './videoMotionScraper.js';
import { sanitizeFlowMotionText } from './videoMotionAnalyzer.js';
import { getVideoMotion } from './videoMotions.js';

function estimateTotalParts(run) {
  if (!run) return 2;
  const jobsMap = run.stages?._jobs || {};
  const isMale = run.workflow === 'video-thoi-trang-khong-voice-nam';
  if (isMale) {
    if (jobsMap['video:scene3'] || (run.stages?.scene3 && run.stages.scene3.status !== 'skipped')) return 3;
    if (jobsMap['video:scene2'] || (run.stages?.scene2 && run.stages.scene2.status !== 'skipped')) return 2;
    return 1;
  }
  if (jobsMap['video:part3'] || (run.stages?.part3 && run.stages.part3.status !== 'skipped')) return 3;
  if (jobsMap['video:part2'] || (run.stages?.part2 && run.stages.part2.status !== 'skipped')) return 2;
  if (run.stages?.last_frame && run.stages.last_frame.status !== 'skipped') return 2;
  return 1;
}

export function resolvePartSpec(run, rawPartKey = '') {
  const isMale = run?.workflow === 'video-thoi-trang-khong-voice-nam';
  const norm = String(rawPartKey || '').trim().toLowerCase();
  const m = norm.match(/^(?:qa_)?(?:part|scene)?([1-3])$/);
  const idx = m ? Number(m[1]) : 1;
  const totalParts = estimateTotalParts(run);
  const isLast = idx >= totalParts;

  if (isMale) {
    return {
      partIndex: idx,
      partKey: `scene${idx}`,
      jobKey: `video:scene${idx}`,
      prevPartKey: idx > 1 ? `scene${idx - 1}` : null,
      prevJobKey: idx > 1 ? `video:scene${idx - 1}` : null,
      videoStageId: `scene${idx}`,
      stageId: `qa_scene${idx}`,
      nextLabel: isLast ? 'Ghép video cuối' : `Phân cảnh ${idx + 1}`,
      label: `Phân cảnh ${idx}`,
      downstreamStages: idx === 1
        ? ['frame1', 'scene2', 'qa_scene2', 'frame2', 'scene3', 'qa_scene3', 'merge']
        : idx === 2
          ? ['frame2', 'scene3', 'qa_scene3', 'merge']
          : ['merge'],
      downstreamJobs: idx === 1
        ? ['video:scene2', 'video:scene3']
        : idx === 2
          ? ['video:scene3']
          : [],
    };
  }
  return {
    partIndex: idx,
    partKey: `part${idx}`,
    jobKey: `video:part${idx}`,
    prevPartKey: idx > 1 ? `part${idx - 1}` : null,
    prevJobKey: idx > 1 ? `video:part${idx - 1}` : null,
    videoStageId: `part${idx}`,
    stageId: `qa_part${idx}`,
    nextLabel: isLast ? 'Ghép video cuối' : `Part ${idx + 1}`,
    label: `Part ${idx}`,
    downstreamStages: idx === 1
      ? ['last_frame', 'part2', 'qa_part2', 'last_frame2', 'part3', 'qa_part3', 'merge']
      : idx === 2
        ? ['last_frame2', 'part3', 'qa_part3', 'merge']
        : ['merge'],
    downstreamJobs: idx === 1
      ? ['video:part2', 'video:part3']
      : idx === 2
        ? ['video:part3']
        : [],
  };
}

/**
 * Xác định phân cảnh thứ `partIndex` (1-based) có dừng lại chờ người dùng duyệt / QA trước khi chạy bước tiếp theo không.
 */
export function shouldPauseForPartReview(run, partIndex = 1) {
  const mode = run?.options?.partReviewMode || 'muse-all';
  if (mode === 'off') return false;
  if (mode === 'muse-all') {
    if (db.settings?.engine === 'mock') return false;
    return run?.options?.videoEngine === 'muse';
  }
  if (mode === 'muse-part1') {
    if (db.settings?.engine === 'mock') return false;
    return run?.options?.videoEngine === 'muse' && partIndex === 1;
  }
  if (mode === 'part1') return partIndex === 1;
  if (mode === 'all') return true;
  return false;
}

function getJobForSpec(run, spec) {
  const jid = run?.stages?._jobs?.[spec.jobKey];
  return jid ? db.jobs.find((j) => j.id === jid) || null : null;
}

function activeAttemptOf(job) {
  if (!job) return null;
  const match = (job.attempts || []).find((a) => a.outputPath && a.outputPath === job.outputPath);
  return match || (job.attempts || []).at(-1) || null;
}

function findActiveQaPartKey(run) {
  const candidates = run?.workflow === 'video-thoi-trang-khong-voice-nam'
    ? ['scene1', 'scene2', 'scene3']
    : ['part1', 'part2', 'part3'];
  if (!run) return candidates[0];
  const requested = candidates
    .map((k) => ({ k, st: run.stages?.[`qa_${k}`] }))
    .filter((x) => x.st?.requestedByUser)
    .sort((a, b) => (b.st.requestedAt || 0) - (a.st.requestedAt || 0));
  if (requested.length) return requested[0].k;
  const curStage = String(run.stage || '');
  if (curStage.startsWith('qa_')) return curStage.slice(3);
  for (const k of candidates) {
    if (run.stages?.[`qa_${k}`]?.status === 'paused') return k;
  }
  return candidates[0];
}

function buildTimestamps(durationSec, stepSec = 0.5, maxFrames = 32) {
  const dur = Math.max(0.5, Number(durationSec) || 10);
  const lastSec = Math.max(0.2, Math.round((dur - 0.08) * 100) / 100);
  let step = Math.max(0.25, Number(stepSec) || 0.5);
  if (Math.ceil(lastSec / step) + 1 > maxFrames) {
    step = lastSec / (maxFrames - 1);
  }
  const list = [];
  for (let t = 0; t < lastSec - 0.05; t += step) {
    list.push(Math.round(t * 100) / 100);
    if (list.length >= maxFrames - 1) break;
  }
  if (!list.length || Math.abs(list[list.length - 1] - lastSec) > 0.08) {
    list.push(lastSec);
  }
  return list;
}

/**
 * Cắt Contact Sheet độ nét cao (0.5s/khung, 4x4, timestamp vàng) + khung cuối gốc
 * + (với Part >= 2) ảnh so sánh điểm nối 2×3 `seam-compare.png` giữa cuối Part k-1 và đầu Part k.
 */
export async function buildPartQaBundle(run, rawPartKey, { stepSec = 0.5, force = false } = {}) {
  if (!run) throw new Error('Không tìm thấy lần chạy');
  const spec = resolvePartSpec(run, rawPartKey || findActiveQaPartKey(run));
  const job = getJobForSpec(run, spec);
  if (!job) throw new Error(`Chưa có job video cho ${spec.label}`);
  if (!job.outputPath || !fs.existsSync(job.outputPath)) {
    throw new Error(`Chưa có file video kết quả cho ${spec.label}`);
  }

  const prevJob = spec.prevJobKey ? getJobForSpec(run, { jobKey: spec.prevJobKey }) : null;
  const hasPrevVideo = Boolean(prevJob?.outputPath && fs.existsSync(prevJob.outputPath));

  const st = ((run.stages ||= {})[spec.stageId] ||= { status: 'pending' });
  const att = activeAttemptOf(job);
  const attemptN = att?.n || (job.attempts || []).length || 1;
  const outDir = path.join(DIRS.tmp, 'qa', `${run.id}-${spec.partKey}-v${attemptN}`);
  fs.mkdirSync(outDir, { recursive: true });

  const sheetCacheValid = !force
    && st.forOutput === job.outputPath
    && Array.isArray(st.sheetPaths)
    && st.sheetPaths.length > 0
    && st.sheetPaths.every((p) => p && fs.existsSync(p))
    && st.lastFramePath
    && fs.existsSync(st.lastFramePath);

  let durationSec = Number(st.durationSec || 0);
  let width = Number(st.width || 0);
  let height = Number(st.height || 0);
  let sheetPaths = sheetCacheValid ? st.sheetPaths.slice() : [];
  let lastFramePath = sheetCacheValid ? st.lastFramePath : path.join(outDir, 'last-frame.png');
  let dirty = false;

  if (!sheetCacheValid) {
    const info = await probe(job.outputPath);
    durationSec = Math.round(Math.max(0.5, Number(info.duration || 0) || 10) * 100) / 100;
    width = Number(info.width || 0);
    height = Number(info.height || 0);

    const timestamps = buildTimestamps(durationSec, stepSec, 32);
    sheetPaths = [];
    for (let i = 0; i < timestamps.length; i += 16) {
      const slice = timestamps.slice(i, i + 16);
      const sheetIdx = Math.floor(i / 16) + 1;
      const outPng = path.join(outDir, `sheet-${String(sheetIdx).padStart(2, '0')}.png`);
      await buildSingleContactSheet(job.outputPath, slice, outPng, { tileW: 360, tileH: 640 });
      sheetPaths.push(outPng);
    }

    lastFramePath = path.join(outDir, 'last-frame.png');
    await frameAt(job.outputPath, lastFramePath, Math.max(0, durationSec - 0.08));

    st.forOutput = job.outputPath;
    st.attemptN = attemptN;
    st.sheetPaths = sheetPaths;
    st.lastFramePath = lastFramePath;
    st.durationSec = durationSec;
    st.width = width;
    st.height = height;
    st.updatedAt = Date.now();
    dirty = true;
  }

  let seam = null;
  if (hasPrevVideo) {
    const seamCacheValid = !force
      && st.forOutput === job.outputPath
      && st.prevForOutput === prevJob.outputPath
      && st.seamComparePath
      && fs.existsSync(st.seamComparePath)
      && st.prevEndFramePath
      && fs.existsSync(st.prevEndFramePath)
      && st.currStartFramePath
      && fs.existsSync(st.currStartFramePath);

    let prevDurationSec = Number(st.prevDurationSec || 0);
    let seamComparePath = seamCacheValid ? st.seamComparePath : path.join(outDir, 'seam-compare.png');
    let prevEndFramePath = seamCacheValid ? st.prevEndFramePath : path.join(outDir, 'prev-end.png');
    let currStartFramePath = seamCacheValid ? st.currStartFramePath : path.join(outDir, 'curr-start.png');

    if (!seamCacheValid) {
      const prevInfo = await probe(prevJob.outputPath);
      prevDurationSec = Math.round(Math.max(0.5, Number(prevInfo.duration || 0) || 10) * 100) / 100;
      const clampT = (t, dur) => Math.max(0, Math.min(Math.max(0, dur - 0.05), t));
      const pTag = `P${spec.partIndex - 1}`;
      const cTag = `P${spec.partIndex}`;

      await frameAt(prevJob.outputPath, prevEndFramePath, clampT(prevDurationSec - 0.15, prevDurationSec));
      await frameAt(job.outputPath, currStartFramePath, clampT(0.02, durationSec));
      await buildSeamCompareSheet({
        prevVideoPath: prevJob.outputPath,
        prevTimestamps: [
          clampT(prevDurationSec - 0.8, prevDurationSec),
          clampT(prevDurationSec - 0.4, prevDurationSec),
          clampT(prevDurationSec - 0.15, prevDurationSec),
        ],
        prevLabels: [`${pTag} -0.8s`, `${pTag} -0.4s`, `${pTag} END`],
        currVideoPath: job.outputPath,
        currTimestamps: [
          clampT(0.02, durationSec),
          clampT(0.4, durationSec),
          clampT(0.8, durationSec),
        ],
        currLabels: [`${cTag} 0.0s`, `${cTag} +0.4s`, `${cTag} +0.8s`],
        outPng: seamComparePath,
        tileW: 320,
        tileH: 568,
      });

      st.prevForOutput = prevJob.outputPath;
      st.prevDurationSec = prevDurationSec;
      st.seamComparePath = seamComparePath;
      st.prevEndFramePath = prevEndFramePath;
      st.currStartFramePath = currStartFramePath;
      st.updatedAt = Date.now();
      dirty = true;
    }

    const prevAtt = activeAttemptOf(prevJob);
    const prevPromptSent = prevAtt?.finalPrompt || (() => {
      try { return getJobManualInfo(prevJob).manualPrompt; } catch { return prevJob.template || prevJob.prompt || ''; }
    })();

    const sStamp = st.updatedAt || Date.now();
    const bustSeam = (p) => {
      const u = mediaUrl(p);
      return u ? `${u}?v=${sStamp}` : null;
    };

    seam = {
      prevPartKey: spec.prevPartKey,
      prevVideoPath: prevJob.outputPath,
      prevDurationSec,
      prevPromptSent,
      startFramePath: job.meta?.startFrame || null,
      seamComparePath,
      seamCompareUrl: bustSeam(seamComparePath),
      prevEndFramePath,
      prevEndFrameUrl: bustSeam(prevEndFramePath),
      currStartFramePath,
      currStartFrameUrl: bustSeam(currStartFramePath),
    };
  }

  if (dirty) save();

  const refImages = (job.imagePaths || [])
    .filter((p) => p && fs.existsSync(p))
    .map((p, idx) => {
      const asset = db.assets.find((a) => a.path === p);
      return {
        index: idx + 1,
        path: p,
        url: mediaUrl(p),
        name: asset?.name || path.basename(p),
      };
    });

  let motionSheetPaths = [];
  if (typeof run.options?.motion === 'string' && run.options.motion.startsWith('lib:')) {
    const motion = getVideoMotion(run.options.motion.slice(4));
    if (motion?.sheetPaths?.length) {
      motionSheetPaths = motion.sheetPaths.filter((p) => p && fs.existsSync(p));
    }
  }

  const promptSent = att?.finalPrompt || (() => {
    try { return getJobManualInfo(job).manualPrompt; } catch { return job.template || job.prompt || ''; }
  })();

  const stamp = st.updatedAt || Date.now();
  const bust = (p) => {
    const u = mediaUrl(p);
    return u ? `${u}?v=${stamp}` : null;
  };

  const command = `/qv ${run.id} ${spec.partKey}`;
  return {
    ok: true,
    runId: run.id,
    workflow: run.workflow,
    partKey: spec.partKey,
    stageId: spec.stageId,
    label: spec.label,
    nextLabel: spec.nextLabel,
    jobId: job.id,
    jobStatus: job.status,
    videoEngine: job.meta?.videoEngine || run.options?.videoEngine || 'flow',
    attemptN,
    attemptsCount: (job.attempts || []).length,
    videoPath: job.outputPath,
    videoUrl: bust(job.outputPath),
    durationSec,
    width,
    height,
    sheetPaths,
    sheetUrls: sheetPaths.map(bust).filter(Boolean),
    lastFramePath,
    lastFrameUrl: bust(lastFramePath),
    seam,
    refImages,
    motionSheetPaths,
    motionSheetUrls: motionSheetPaths.map((p) => mediaUrl(p)).filter(Boolean),
    promptSent,
    rawTemplate: job.template || job.prompt || '',
    userNote: st.userNote || '',
    requestedByUser: !!st.requestedByUser,
    requestedAt: st.requestedAt || null,
    history: Array.isArray(st.history) ? st.history : [],
    command,
  };
}

/**
 * Người dùng bấm "🔍 Nhờ Antigravity kiểm tra & sửa chạy lại" trên giao diện (hỗ trợ MỌI phân cảnh, kể cả run đã done).
 * Cắt sẵn Contact Sheet + khung cuối (+ ảnh so sánh điểm nối nếu Part >= 2), lưu ghi chú và trả lệnh `/qv <runId> <partKey>`.
 */
export async function requestPartQaReview(run, rawPartKey, { userNote = '', stepSec = 0.5 } = {}) {
  const bundle = await buildPartQaBundle(run, rawPartKey, { stepSec });
  const st = run.stages[bundle.stageId];
  const noteText = String(userNote || '').trim();
  st.requestedByUser = true;
  st.requestedAt = Date.now();
  st.userNote = noteText;
  st.note = noteText
    ? `Chờ Antigravity kiểm tra (${bundle.label}): ${noteText}`
    : `Đã yêu cầu Antigravity kiểm tra ${bundle.label} — dán "${bundle.command}" vào khung chat.`;
  save();
  return {
    ...bundle,
    userNote: st.userNote,
    requestedByUser: true,
    requestedAt: st.requestedAt,
    note: st.note,
    command: bundle.command,
  };
}

/**
 * Antigravity đẩy prompt đã sửa lỗi (và thời lượng mới nếu cần) cho BẤT KỲ phân cảnh nào
 * và tự động đưa job quay lại Muse AI / Flow. Bật `forcePauseOnce` để bản retry chắc chắn dừng chờ duyệt lại kể cả ở run cũ.
 */
export async function applyPartQaRetry(run, rawPartKey, { diagnosisVi = '', issues = [], revisedPrompt = '', duration = null, reviewer = 'Antigravity' } = {}) {
  if (!run) throw new Error('Không tìm thấy lần chạy');
  const spec = resolvePartSpec(run, rawPartKey || findActiveQaPartKey(run));
  const job = getJobForSpec(run, spec);
  if (!job) throw new Error(`Chưa có job video cho ${spec.label}`);
  const rawRevised = String(revisedPrompt || '').trim();
  if (!rawRevised) throw new Error('Thiếu prompt đã sửa (revisedPrompt)');

  const cleanDuration = duration && /^\d+s$/i.test(String(duration).trim())
    ? String(duration).trim().toLowerCase()
    : null;
  job.meta = { ...(job.meta || {}), qaUpdatedAt: Date.now() };
  if (cleanDuration) {
    job.meta.flowDuration = cleanDuration;
    job.videoLabel = String(job.videoLabel || '').replace(/\(\d+s\)/i, `(${cleanDuration})`);
  }

  // Tự động khôi phục khung hình cuối gốc nếu bản `-clean.png` bị kéo nhòe tóc/đầu ở chế độ không chữ
  if (run.options?.captionMode === 'none' && job.meta?.startFrame && /-clean\.png$/i.test(job.meta.startFrame)) {
    const rawCandidate = job.meta.startFrame.replace(/-clean\.png$/i, '.png');
    if (fs.existsSync(rawCandidate)) {
      const oldClean = job.meta.startFrame;
      job.meta.startFrame = rawCandidate;
      if (Array.isArray(job.imagePaths)) {
        job.imagePaths = job.imagePaths.map((p) => (p === oldClean ? rawCandidate : p));
      }
      const lfKey = spec.partIndex === 2 ? 'last_frame' : spec.partIndex === 3 ? 'last_frame2' : null;
      if (lfKey && run.stages?.[lfKey]?.path === oldClean) {
        run.stages[lfKey].path = rawCandidate;
      }
    }
  }

  const cleanPrompt = sanitizeFlowMotionText(rawRevised);
  const st = ((run.stages ||= {})[spec.stageId] ||= { status: 'pending' });
  const att = activeAttemptOf(job);
  const attemptN = att?.n || (job.attempts || []).length || 1;
  const history = Array.isArray(st.history) ? st.history : (st.history = []);

  history.push({
    id: newId(),
    attemptN,
    videoPath: job.outputPath || null,
    sheetPaths: Array.isArray(st.sheetPaths) ? st.sheetPaths.slice() : [],
    userNote: st.userNote || '',
    diagnosisVi: String(diagnosisVi || '').trim(),
    issues: Array.isArray(issues) ? issues.map((x) => String(x || '').trim()).filter(Boolean) : [],
    revisedPrompt: cleanPrompt,
    ...(cleanDuration ? { duration: cleanDuration } : {}),
    action: 'retry',
    reviewer: String(reviewer || 'Antigravity'),
    createdAt: Date.now(),
  });

  st.requestedByUser = false;
  st.userNote = '';
  st.approved = false;
  st.approvedFor = null;
  st.pausedFor = null;
  st.forcePauseOnce = true; // đảm bảo kể cả run cũ (`muse-part1`) vẫn dừng chờ bạn duyệt bản sửa mới
  st.status = 'pending';
  st.note = `${reviewer} đã sửa prompt ${spec.label} (lần sửa ${history.length}) — đang chạy lại trên ${job.meta?.videoEngine === 'muse' ? 'Muse AI' : 'Flow'}…`;

  // Đặt lại các bước phía sau (chưa duyệt) để đảm bảo cắt khung & ghép lại đúng thứ tự
  for (const ds of spec.downstreamStages) {
    const dst = run.stages[ds];
    if (dst && dst.status !== 'skipped') {
      run.stages[ds] = ds.startsWith('qa_')
        ? { status: 'pending', history: dst.history || [] }
        : { status: 'pending' };
    }
  }
  for (const dj of spec.downstreamJobs) {
    const oldJid = run.stages._jobs?.[dj];
    if (oldJid) {
      cancelJob(oldJid, 'Đã thay thế bằng phân cảnh mới');
      delete run.stages._jobs[dj];
    }
  }

  retryJob(job, { prompt: cleanPrompt, replaceTemplate: true });

  if (run.stages[spec.videoStageId]) {
    run.stages[spec.videoStageId].status = 'running';
  }
  run.status = 'running';
  run.stage = spec.videoStageId;
  run.error = null;
  run.finishedAt = null;
  save();

  const { advanceAll } = await import('./workflows/runner.js');
  advanceAll();

  return {
    ok: true,
    runId: run.id,
    partKey: spec.partKey,
    stageId: spec.stageId,
    jobId: job.id,
    jobStatus: job.status,
    qaRevision: job.meta?.qaRevision || 0,
    duration: job.meta?.flowDuration || job.meta?.duration || null,
    retryCount: history.filter((h) => h.action === 'retry').length,
    manualPrompt: (() => { try { return getJobManualInfo(job).manualPrompt; } catch { return cleanPrompt; } })(),
    note: st.note,
  };
}

/**
 * Người dùng (hoặc Antigravity khi được giao) duyệt bản hiện tại -> tự cắt khung hình cuối sạch & chạy tiếp phân cảnh sau (hoặc Ghép video cuối).
 */
export async function approvePartQa(run, rawPartKey, { selectAttemptN = null, note = '', reviewer = 'User' } = {}) {
  if (!run) throw new Error('Không tìm thấy lần chạy');
  const spec = resolvePartSpec(run, rawPartKey || findActiveQaPartKey(run));
  const job = getJobForSpec(run, spec);
  if (!job) throw new Error(`Chưa có job video cho ${spec.label}`);

  if (selectAttemptN != null) {
    const n = Number(selectAttemptN);
    const picked = (job.attempts || []).find((a) => a.n === n && a.outputPath && fs.existsSync(a.outputPath));
    if (!picked) throw new Error(`Không tìm thấy bản v${n} hợp lệ cho ${spec.label}`);
    job.outputPath = picked.outputPath;
    job.thumbPath = picked.thumbPath || job.thumbPath;
    job.status = 'done';
  }

  if (!job.outputPath || !fs.existsSync(job.outputPath)) {
    throw new Error(`Chưa có video kết quả để duyệt cho ${spec.label}`);
  }

  const att = activeAttemptOf(job);
  const attemptN = att?.n || (job.attempts || []).length || 1;
  const st = ((run.stages ||= {})[spec.stageId] ||= { status: 'pending' });
  st.approved = true;
  st.approvedFor = job.outputPath;
  st.pausedFor = job.outputPath;
  st.requestedByUser = false;
  st.forcePauseOnce = false;
  st.approvedBy = String(reviewer || 'User');
  st.approvedAt = Date.now();
  st.note = String(note || '').trim() || `Đã duyệt bản v${attemptN} — tiếp tục ${spec.nextLabel}`;

  const history = Array.isArray(st.history) ? st.history : (st.history = []);
  history.push({
    id: newId(),
    attemptN,
    videoPath: job.outputPath,
    action: 'approve',
    diagnosisVi: st.note,
    reviewer: st.approvedBy,
    createdAt: st.approvedAt,
  });

  run.stage = spec.stageId;
  save();

  const { resumeRun } = await import('./workflows/runner.js');
  resumeRun(run);

  return {
    ok: true,
    runId: run.id,
    partKey: spec.partKey,
    stageId: spec.stageId,
    approvedAttemptN: attemptN,
    note: st.note,
  };
}

/**
 * Liệt kê mọi phân cảnh đang chờ duyệt hoặc đang được người dùng bấm yêu cầu Antigravity kiểm tra
 * (kể cả trên các run đã `done` khi user bấm yêu cầu kiểm tra lại Part 2 / Part 3).
 */
export function listPendingPartQa() {
  const items = [];
  for (const run of db.runs || []) {
    if (!run || run.status === 'cancelled') continue;
    for (const [stageId, st] of Object.entries(run.stages || {})) {
      if (!stageId.startsWith('qa_') || !st || typeof st !== 'object') continue;
      const isRequested = !!st.requestedByUser;
      const isPausedHere = run.status !== 'done' && (st.status === 'paused' || (run.status === 'paused' && run.stage === stageId));
      if (!isRequested && !isPausedHere) continue;
      const partKey = stageId.slice(3);
      const spec = resolvePartSpec(run, partKey);
      const job = getJobForSpec(run, spec);
      const att = activeAttemptOf(job);
      items.push({
        runId: run.id,
        workflow: run.workflow,
        partKey: spec.partKey,
        stageId,
        label: spec.label,
        videoEngine: job?.meta?.videoEngine || run.options?.videoEngine || 'flow',
        attemptN: att?.n || st.attemptN || 1,
        requestedByUser: isRequested,
        requestedAt: st.requestedAt || null,
        userNote: st.userNote || '',
        note: st.note || '',
        historyCount: Array.isArray(st.history) ? st.history.length : 0,
        command: `/qv ${run.id} ${spec.partKey}`,
        createdAt: run.createdAt || 0,
      });
    }
  }
  items.sort((a, b) => {
    if (a.requestedByUser !== b.requestedByUser) return a.requestedByUser ? -1 : 1;
    return (b.requestedAt || b.createdAt) - (a.requestedAt || a.createdAt);
  });
  return items;
}
