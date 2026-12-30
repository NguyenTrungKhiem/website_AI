// Hàng đợi job tạo video/ảnh: chạy lần lượt từng job (Flow chỉ có 1 cửa sổ trình duyệt).
// Loại job: motion (thay người + sản phẩm), background (thay bối cảnh video), image (sinh ảnh, vd. bối cảnh mới).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { db, save, DIRS, newId } from './db.js';
import { buildMotionPrompt, buildBackgroundPrompt, ensureKolBodyLock, fillTemplate } from './prompts.js';
import * as flow from './flow.js';
import * as chatgptWeb from './chatgptWeb.js';
import * as museWeb from './museWeb.js';
import { thumbnail, imageThumb } from './ffmpeg.js';
import { cleanGeminiWatermarkImage } from './geminiWatermark.js';

async function maybeCleanGeminiImage(filePath, log = null) {
  if (db.settings.autoCleanGeminiWatermark === false) return { applied: false };
  try {
    if (log) log('✨ Đang xoá ngôi sao Gemini (không làm mờ)…');
    const r = await cleanGeminiWatermarkImage(filePath, filePath);
    if (r.applied && log) log(`✨ Đã xoá sạch ngôi sao Gemini (alpha ${(r.alpha * 100).toFixed(0)}%)`);
    return r;
  } catch (e) {
    console.error('Xoá watermark Gemini lỗi (giữ ảnh gốc):', e.message);
    return { applied: false, error: e.message };
  }
}

const running = new Set();
const importedDownloadFingerprints = new Set();
// Được gọi mỗi khi 1 job xong/lỗi (quy trình tự động dùng để chuyển bước)
export const settledHooks = [];

const assetOf = (id) => (id ? db.assets.find((a) => a.id === id) : null);
const assetPath = (id) => assetOf(id)?.path || null;
// Ảnh do Flow tạo (có flowTitle) -> { đường dẫn file: tên trên Flow } để flow.js dùng lại, không tải lên lại
const flowRefsOf = (...ids) => Object.fromEntries(ids.map(assetOf).filter((a) => a?.flowTitle).map((a) => [a.path, a.flowTitle]));

const isExternalWaitingJob = (meta) =>
  engineName() !== 'mock' && (meta?.imageEngine === 'chatgpt-manual' || meta?.videoEngine === 'muse');

export function createJob({
  type, batchId, videoPath, videoLabel, prompt = '', rawPrompt, assets = {}, parentJobId, sourceRange,
  template, imagePaths, runId, stage, meta,
}) {
  const isWaitingManual = isExternalWaitingJob(meta);
  const job = {
    id: newId(),
    type,
    batchId: batchId || null,
    runId: runId || null, // thuộc quy trình tự động nào (AI Dancing…)
    stage: stage || null,
    parentJobId: parentJobId || null,
    sourceRange: sourceRange || null, // { sourceId, start, end } — vị trí trong video gốc, dùng để khớp âm thanh khi ghép
    videoPath: videoPath || null,
    videoLabel,
    assets, // motion: { model, product } | background: { background }
    imagePaths: imagePaths || null, // image: các ảnh tham chiếu (đường dẫn file)
    template: template ?? null, // prompt mẫu riêng (quy trình); null = dùng prompt mẫu trong Cài đặt
    meta: meta || null, // thông tin thêm, vd. { cleanOf: assetId, kind } cho job tạo ảnh sản phẩm sạch
    prompt,
    rawPrompt: !!rawPrompt,
    status: isWaitingManual ? 'waiting_manual' : 'queued',
    error: null,
    attempts: [],
    outputPath: null,
    thumbPath: null,
    createdAt: Date.now(),
  };
  db.jobs.unshift(job);
  save();
  if (!isWaitingManual) pump();
  return job;
}

/**
 * Video nhập từ máy (không qua AI): tạo job đã "xong" để dùng như mọi video đã tạo
 * (ghép, thay bối cảnh, đăng). sourceRange = đoạn gốc tương ứng (để khớp âm thanh khi ghép), có thể null.
 */
export async function createImportJob({ file, name, sourceRange, runId, stage, videoLabel }) {
  const id = newId();
  const outputPath = path.join(DIRS.outputs, `import-${id}${path.extname(file).toLowerCase() || '.mp4'}`);
  fs.renameSync(file, outputPath);
  const thumbPath = outputPath.replace(/\.[^.]+$/, '.jpg');
  await thumbnail(outputPath, thumbPath).catch(() => {});
  const job = {
    id,
    type: 'import',
    batchId: null,
    runId: runId || null,
    stage: stage || null,
    parentJobId: null,
    sourceRange: sourceRange || null,
    videoPath: null,
    videoLabel: videoLabel || name,
    importedName: name,
    assets: {},
    imagePaths: null,
    template: null,
    prompt: '',
    rawPrompt: false,
    status: 'done',
    error: null,
    attempts: [{ n: 1, status: 'done', engine: 'import', outputPath, thumbPath, startedAt: Date.now(), finishedAt: Date.now(), note: `Nhập từ máy: ${name}` }],
    outputPath,
    thumbPath,
    createdAt: Date.now(),
  };
  db.jobs.unshift(job);
  save();
  return job;
}

export function retryJob(job, { prompt, replaceTemplate = false } = {}) {
  if (job.status === 'running' || job.status === 'queued') return job;
  if (job.type === 'import') throw new Error('Video nhập từ máy không tạo lại được — nhập file khác nếu cần.');
  if (typeof prompt === 'string') {
    if (replaceTemplate) {
      job.template = prompt;
      job.prompt = '';
      job.rawPrompt = false;
      job.meta = { ...(job.meta || {}), qaRevision: (job.meta?.qaRevision || 0) + 1 };
    } else {
      job.prompt = prompt;
    }
  } else if (replaceTemplate) {
    job.meta = { ...(job.meta || {}), qaRevision: (job.meta?.qaRevision || 0) + 1 };
  }
  if (isExternalWaitingJob(job.meta)) {
    job.status = 'waiting_manual';
    job.error = null;
    save();
    return job;
  }
  job.status = 'queued';
  job.error = null;
  save();
  pump();
  return job;
}

const cancelledJobs = new Set();

export function cancelJob(jobId, reason = 'Đã huỷ') {
  const job = db.jobs.find((j) => j.id === jobId);
  if (!job) return null;
  cancelledJobs.add(jobId);
  job.status = 'failed';
  job.error = reason;
  const last = job.attempts.at(-1);
  if (last && last.status === 'running') {
    Object.assign(last, { status: 'failed', error: reason, finishedAt: Date.now() });
  }
  running.delete(job.id);
  save();
  pump();
  for (const h of settledHooks) Promise.resolve().then(() => h(job)).catch((err) => console.error(err));
  return job;
}

/**
 * Tải kết quả mới nhất từ Flow (video, hoặc ảnh với job ảnh) về và gán làm kết quả hoàn thành cho 1 job.
 * Dùng khi Flow đã render xong nhưng bước tải về bị lỗi, hoặc người dùng tự tạo bằng tay trong cửa sổ Chrome.
 */
export async function applyFlowVideoToJob(job) {
  if (running.has(job.id)) {
    running.delete(job.id);
  }
  cancelledJobs.delete(job.id);

  const isImage = job.type === 'image';
  const attemptN = Math.max(0, ...job.attempts.map((a) => a.n)) + 1;
  const outputFile = path.join(DIRS.outputs, `${job.type}-${job.id}-v${attemptN}.${isImage ? 'png' : 'mp4'}`);
  let flowSrc = null;
  const excludeFlowSrcs = (() => {
    if (!job.runId) return [];
    const run = (db.runs || []).find((r) => r.id === job.runId);
    const activeJobIds = run?.stages?._jobs ? new Set(Object.values(run.stages._jobs)) : null;
    return db.jobs
      .filter((j) => j.id !== job.id && j.runId === job.runId && j.outputPath && (!activeJobIds || activeJobIds.has(j.id)))
      .map((j) => (j.attempts || []).find((a) => a.outputPath === j.outputPath)?.flowSrc)
      .filter(Boolean);
  })();
  const res = await flow.downloadLatestFromFlow(outputFile, isImage ? 'image' : 'video', (src) => { flowSrc = src; }, {
    imageQuality: isImage ? flow.resolveDownloadImageQuality({ jobQuality: job.meta?.imageQuality || null }) : null,
    excludeFlowSrcs,
  });
  if (isImage) await maybeCleanGeminiImage(outputFile);
  const thumb = outputFile.replace(/\.[^.]+$/, '.jpg');
  await (isImage ? imageThumb(outputFile, thumb) : thumbnail(outputFile, thumb)).catch(() => {});

  const attempt = {
    n: attemptN,
    prompt: job.prompt || '',
    finalPrompt: job.prompt || '',
    engine: 'flow-import',
    status: 'done',
    startedAt: Date.now(),
    finishedAt: Date.now(),
    outputPath: outputFile,
    thumbPath: thumb,
    flowSrc,
    flowTitle: res.title,
    note: `Lấy trực tiếp từ Google Flow: ${res.title || (isImage ? 'ảnh mới nhất' : 'video mới nhất')}`
  };

  job.attempts.push(attempt);
  job.status = 'done';
  job.error = null;
  job.outputPath = outputFile;
  job.thumbPath = thumb;
  save();
  pump();

  for (const h of settledHooks) {
    Promise.resolve().then(() => h(job)).catch((err) => console.error(err));
  }
  return job;
}

export async function applyChatgptImageToJob(job) {
  if (running.has(job.id)) running.delete(job.id);
  cancelledJobs.delete(job.id);

  const attemptN = Math.max(0, ...job.attempts.map((a) => a.n)) + 1;
  const outputFile = path.join(DIRS.outputs, `${job.type}-${job.id}-v${attemptN}.png`);
  let src = null;
  const res = await chatgptWeb.downloadLatestFromChatgpt(outputFile, (s) => { src = s; });
  const thumb = outputFile.replace(/\.[^.]+$/, '.jpg');
  await imageThumb(outputFile, thumb).catch(() => {});

  const attempt = {
    n: attemptN,
    prompt: job.prompt || '',
    finalPrompt: job.prompt || '',
    engine: 'chatgpt-import',
    status: 'done',
    startedAt: Date.now(),
    finishedAt: Date.now(),
    outputPath: outputFile,
    thumbPath: thumb,
    flowSrc: src,
    note: `Lấy trực tiếp từ ChatGPT: ${res.title || 'ảnh mới nhất'}`,
  };
  job.attempts.push(attempt);
  job.status = 'done';
  job.error = null;
  job.outputPath = outputFile;
  job.thumbPath = thumb;
  save();
  pump();
  for (const h of settledHooks) Promise.resolve().then(() => h(job)).catch((err) => console.error(err));
  return job;
}

export function engineName() {
  return db.settings.engine === 'mock' ? 'mock' : 'flow';
}

export function jobEngineBucket(job) {
  if (job?.meta?.imageEngine === 'chatgpt') return 'chatgpt';
  if (job?.meta?.videoEngine === 'muse') return 'muse';
  return 'flow';
}

export function pump() {
  // Mỗi trình duyệt (Google Flow & ChatGPT Web) chạy tuần tự 1 job riêng, không chặn lẫn nhau.
  const isMock = engineName() === 'mock';
  const activeBuckets = new Set();
  for (const jid of running) {
    const j = db.jobs.find((x) => x.id === jid);
    if (j) activeBuckets.add(jobEngineBucket(j));
  }
  for (const job of db.jobs.slice().reverse()) {
    if (job.status !== 'queued' || running.has(job.id)) continue;
    if (!isMock && (job.meta?.imageEngine === 'chatgpt-manual' || job.meta?.videoEngine === 'muse')) continue;
    const bucket = jobEngineBucket(job);
    if (activeBuckets.has(bucket)) continue;
    activeBuckets.add(bucket);
    run(job);
  }
}

const NON_PERSON_PROMPT_RE = /remove every person|remove all people|remove the human subject|show only the main product|show only the back view of the garment|show only the back view of the item/i;

function shouldApplyKolBodyLock(job, images, prompt) {
  if (!job || !prompt) return false;
  if (job.type === 'background') return false;
  const m = job.meta || {};
  if (m.cleanOf || m.backOf || m.renderBackOf || m.cleanBackOf || m.splitSet || m.stage === 'motion-bg-clean') return false;
  if (job.stage === 'background') return false;
  if (NON_PERSON_PROMPT_RE.test(prompt)) return false;
  if (job.type === 'motion' || job.type === 'video') return true;
  if (job.type === 'image') return Array.isArray(images) && images.length > 0;
  return false;
}

function withKolBodyLock(job, images, prompt) {
  if (!shouldApplyKolBodyLock(job, images, prompt)) return prompt;
  const m = job.meta || {};
  const isPolicySafe = m.imageEngine === 'chatgpt-manual' || m.imageEngine === 'chatgpt' || m.workflow === 'bikini-concept' || /bikini/i.test(job.videoLabel || '');
  return ensureKolBodyLock(prompt, {
    useAtImage1: /@Image1\b/i.test(prompt),
    policySafe: isPolicySafe,
  });
}

// Ghép prompt cuối cùng + danh sách ảnh (thứ tự cố định: model -> sản phẩm | bối cảnh)
// + flowRefs: ảnh nào do Flow tạo thì kèm tên trên Flow để dùng lại ngay trong dự án
function prepare(job) {
  const images = [];
  if (job.type === 'motion') {
    let flowRefs;
    if (job.imagePaths?.length) {
      // Quy trình đưa sẵn danh sách ảnh đúng thứ tự (vd. Thay trang phục: model, khung mặt khoá, trang phục trước/sau)
      for (const f of job.imagePaths) if (fs.existsSync(f)) images.push(f);
      flowRefs = Object.fromEntries(db.assets.filter((a) => a.flowTitle && images.includes(a.path)).map((a) => [a.path, a.flowTitle]));
    } else {
      const model = assetPath(job.assets.model);
      const product = assetPath(job.assets.product);
      if (model) images.push(model);
      if (product) images.push(product);
      flowRefs = flowRefsOf(job.assets.model, job.assets.product);
    }
    const prompt = withKolBodyLock(job, images, buildMotionPrompt({
      userPrompt: job.prompt, raw: job.rawPrompt,
      template: job.template || db.settings.motionTemplate,
    }));
    return { images, prompt, flowRefs };
  }
  if (job.type === 'background') {
    const bg = assetPath(job.assets.background);
    if (bg) images.push(bg);
    const prompt = buildBackgroundPrompt({
      userPrompt: job.prompt, raw: job.rawPrompt,
      template: job.template || db.settings.backgroundTemplate,
    });
    return { images, prompt, flowRefs: flowRefsOf(job.assets.background) };
  }
  // image
  for (const f of job.imagePaths || []) if (fs.existsSync(f)) images.push(f);
  const rawPrompt = job.rawPrompt || !job.template ? job.prompt : fillTemplate(job.template, job.prompt);
  const prompt = withKolBodyLock(job, images, rawPrompt);
  const flowRefs = Object.fromEntries(db.assets.filter((a) => a.flowTitle && images.includes(a.path)).map((a) => [a.path, a.flowTitle]));
  return { images, prompt, flowRefs };
}

async function run(job) {
  running.add(job.id);
  job.status = 'running';
  const engine = engineName();
  const { images, prompt: finalPrompt, flowRefs } = prepare(job);
  const isImage = job.type === 'image';
  const isChatgptJob = isImage && job.meta?.imageEngine === 'chatgpt';
  const isMuseVideoJob = !isImage && job.meta?.videoEngine === 'muse';
  const attempt = {
    n: Math.max(0, ...job.attempts.map((a) => a.n)) + 1, // không dùng length vì có thể đã xoá bớt lần tạo
    prompt: job.prompt,
    finalPrompt,
    engine: engine === 'mock' ? 'mock' : (isChatgptJob ? 'chatgpt' : (isMuseVideoJob ? 'muse' : engine)),
    status: 'running',
    startedAt: Date.now(),
  };
  job.attempts.push(attempt);
  save();

  const outputFile = path.join(DIRS.outputs, `${job.type}-${job.id}-v${attempt.n}.${isImage ? 'png' : 'mp4'}`);
  // Tiến trình từng bước (Flow) hiển thị trên thẻ video
  const log = (msg) => { attempt.progress = msg; save(); };
  // Flow: nhớ đường dẫn file kết quả ngay khi thấy, để nếu tải về lỗi thì lần Thử lại chỉ tải lại chứ không tạo mới
  // flowTitle = tên kết quả trên Flow: ảnh tạo ra có thể dùng lại làm nguyên liệu mà không tải lên lại
  const onResult = (src, info = {}) => { attempt.flowSrc = src; if (info.title) attempt.flowTitle = info.title; save(); };
  // meta: job ép tỉ lệ, model hoặc thời lượng riêng (vd. quy trình Ảnh model luôn 9:16, Thời trang dùng Omni Flash 10s) thay vì Cài đặt
  const settings = {
    ...db.settings,
    ...(job.meta?.aspectRatio ? { aspectRatio: job.meta.aspectRatio } : {}),
    ...(job.meta?.flowImageModel ? { flowImageModel: job.meta.flowImageModel } : {}),
    ...(job.meta?.flowImageQuality ? { flowImageQuality: job.meta.flowImageQuality } : {}),
    ...(job.meta?.flowVideoModel ? { flowVideoModel: job.meta.flowVideoModel } : {}),
    ...(job.meta?.flowDuration ? { flowDuration: job.meta.flowDuration } : {}),
    ...(job.meta?.flowResolution ? { flowResolution: job.meta.flowResolution } : {}),
    ...(job.meta?.flowVideoMode ? { flowVideoMode: job.meta.flowVideoMode } : {}),
    ...(job.meta?.flowVideoAudio ? { flowVideoAudio: job.meta.flowVideoAudio } : {}),
    ...(job.meta?.isFramesMode ? { isFramesMode: job.meta.isFramesMode } : {}),
  };
  const isCancelled = () => cancelledJobs.has(job.id);
  // Mọi job ảnh khi tải về đều ưu tiên chất lượng 2K (hoặc 4K nếu meta yêu cầu), bất kể dùng Nano Banana 3 hay Nano Banana 2.1
  const input = {
    settings,
    prompt: finalPrompt,
    video: job.videoPath,
    images,
    flowRefs,
    outputFile,
    log,
    onResult,
    isCancelled,
    imageQuality: isImage ? flow.resolveDownloadImageQuality({ jobQuality: job.meta?.imageQuality || null }) : null,
  };
  try {
    let result;
    const prev = job.attempts.filter((a) => a !== attempt).at(-1);
    if (engine === 'mock') result = await mockGenerate(input, isImage);
    else if (isChatgptJob) {
      result = await chatgptWeb.generateChatgptImage({
        images,
        prompt: finalPrompt,
        outputFile,
        modelName: job.meta?.chatgptModel || '6.3 Astra',
        thinkingLevel: job.meta?.chatgptEffort || 'Medium',
        url: db.settings.chatgptWebUrl || chatgptWeb.DEFAULT_CHATGPT_WEB_URL,
        log,
        onResult,
        isCancelled,
      });
    } else if (isMuseVideoJob) {
      result = await museWeb.generateMuseVideo({
        images,
        prompt: finalPrompt,
        duration: settings.flowDuration || '10s',
        aspectRatio: settings.aspectRatio || '9:16',
        url: db.settings.museWebUrl || museWeb.DEFAULT_MUSE_WEB_URL,
        outputFile,
        log,
        onResult,
        isCancelled,
      });
    } else if (prev?.flowSrc && !prev.outputPath && job.prompt === prev.prompt) {
      // Lần trước Flow đã tạo xong nhưng tải về lỗi -> lấy lại kết quả đó (không tốn credit)
      log('Lấy lại video đã tạo trên Flow ở lần trước (không tạo mới)');
      try {
        await flow.fetchToFile(prev.flowSrc, outputFile);
        attempt.flowSrc = prev.flowSrc;
        result = { id: 'flow-recovered', text: 'Google Flow · lấy lại kết quả lần ' + prev.n };
      } catch (e) {
        log('Không lấy lại được (' + e.message + ') -> tạo mới');
        result = isImage ? await flow.generateImage(input) : await flow.generateVideo(input);
      }
    } else result = isImage ? await flow.generateImage(input) : await flow.generateVideo(input);

    // Chỉ xoá ngôi sao Gemini cho ảnh từ Google Flow — KHÔNG chạy trên ảnh ChatGPT
    if (isImage && engine !== 'mock' && !isChatgptJob) await maybeCleanGeminiImage(outputFile, log);
    const thumb = outputFile.replace(/\.(mp4|png)$/, '.jpg');
    await (isImage ? imageThumb(outputFile, thumb) : thumbnail(outputFile, thumb)).catch(() => {});
    Object.assign(attempt, { status: 'done', outputPath: outputFile, thumbPath: thumb, interactionId: result.id, note: result.text });
    job.outputPath = outputFile;
    job.thumbPath = thumb;
    job.status = 'done';
  } catch (e) {
    Object.assign(attempt, { status: 'failed', error: e.message });
    job.status = 'failed';
    job.error = e.message;
  } finally {
    cancelledJobs.delete(job.id);
    attempt.finishedAt = Date.now();
    running.delete(job.id);
    save();
    pump();
    for (const h of settledHooks) Promise.resolve().then(() => h(job)).catch((err) => console.error(err));
  }
}

// Engine giả để thử quy trình không tốn tiền: chép đầu vào ra đầu ra sau 2 giây (bật bằng settings.engine = "mock")
async function mockGenerate({ video, images, outputFile, log }, isImage) {
  log('Engine giả: đang chờ 2s');
  await new Promise((r) => setTimeout(r, 2000));
  const src = isImage ? images[0] : (video || images[0]);
  if (!src) throw new Error('Engine giả: thiếu đầu vào');
  if (!isImage && !video) {
    // Video từ ảnh (quy trình không có video gốc): dùng ffmpeg đóng gói sẵn (ffmpeg-static), không phụ thuộc PATH;
    // kích thước làm chẵn để libx264 không từ chối ảnh lẻ pixel
    const { spawn } = await import('node:child_process');
    const { default: ffmpegPath } = await import('ffmpeg-static');
    await new Promise((resolve, reject) => {
      const p = spawn(ffmpegPath, ['-y', '-loop', '1', '-i', src, '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=30', '-c:v', 'libx264', '-t', '2', '-pix_fmt', 'yuv420p', outputFile], { windowsHide: true });
      let err = '';
      p.stderr.on('data', (d) => (err += d));
      p.on('error', reject);
      p.on('close', (code) => (code === 0 ? resolve() : reject(new Error('Engine giả: ffmpeg lỗi ' + err.split('\n').slice(-3).join(' ')))));
    });
  } else {
    fs.copyFileSync(src, outputFile);
  }
  return { id: 'mock', text: 'mock' };
}

// Khi khởi động lại server: job đang chạy dở coi như lỗi để người dùng bấm thử lại.
export function recoverJobs() {
  let changed = false;
  for (const job of db.jobs) {
    if (job.status === 'running') {
      job.status = 'failed';
      job.error = 'Server bị dừng khi đang xử lý — bấm Thử lại.';
      const last = job.attempts.at(-1);
      if (last?.status === 'running') Object.assign(last, { status: 'failed', error: job.error, finishedAt: Date.now() });
      changed = true;
    }
  }
  running.clear();
  cancelledJobs.clear();
  if (changed) {
    save();
    for (const job of db.jobs.filter((j) => j.status === 'failed' && j.runId)) {
      for (const h of settledHooks) Promise.resolve().then(() => h(job)).catch((err) => console.error(err));
    }
  }
  pump();
}

// ---------- Bộ công cụ hỗ trợ chạy tay sang trình duyệt / profile khác ----------

/**
 * Chuyển prompt chứa thẻ @Image1..N / <IMAGE_REF_n> / @tenanh sang prompt thuần "image 1..N"
 * kèm dòng khai báo thứ tự ảnh ở đầu để dán thẳng vào ô prompt của Google Flow mà không cần gắn thẻ @.
 */
export function buildManualFlowPrompt(rawPrompt, images = [], flowRefs = {}) {
  const base = String(rawPrompt || '').trim();
  if (!base) return '';

  let clean = base
    .replace(/\bth?@+Image(\d+)/gi, 'the @Image$1')
    .replace(/@+Image(\d+)/gi, '@Image$1');

  images.forEach((imgPath, idx) => {
    const refName = flowRefs?.[imgPath];
    if (refName) {
      const escaped = String(refName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      clean = clean.replace(new RegExp(`@+${escaped}`, 'gi'), `image ${idx + 1}`);
    }
  });

  clean = clean
    .replace(/<IMAGE_REF_(\d+)>/gi, 'image $1')
    .replace(/@+Image\s*(\d+)/gi, 'image $1')
    .replace(/[^\S\n]{2,}/g, ' ')
    .trim();

  const imageLabels = images.map((p, idx) => {
    const asset = db.assets.find((a) => a.path === p);
    const rawName = asset?.name || path.basename(p, path.extname(p));
    const shortName = String(rawName).replace(/\s+/g, ' ').trim();
    return `image ${idx + 1} = ${shortName}`;
  });

  if (imageLabels.length > 0 && !/^(Reference images attached in exact order:|I have a\b|Inputs in exact order:)/i.test(clean)) {
    clean = `Reference images attached in exact order: ${imageLabels.join('; ')}.\n\n${clean}`;
  }
  return clean;
}

/**
 * Lấy thông tin phục vụ chạy tay cho 1 job: prompt không @, danh sách ảnh/video đầu vào đúng thứ tự.
 */
export function getJobManualInfo(job) {
  if (!job) return { manualPrompt: '', rawPrompt: '', hasInputs: false, inputCount: 0, inputFiles: [] };
  let prep = { images: [], prompt: job.prompt || '', flowRefs: {} };
  try {
    prep = prepare(job);
  } catch {
    const imgs = (job.imagePaths || []).filter((f) => f && fs.existsSync(f));
    prep = { images: imgs, prompt: job.prompt || '', flowRefs: {} };
  }

  const files = [];
  for (const imgPath of prep.images || []) {
    const asset = db.assets.find((a) => a.path === imgPath);
    files.push({
      index: files.length + 1,
      kind: 'image',
      path: imgPath,
      label: asset?.name || path.basename(imgPath),
    });
  }
  if (job.videoPath && fs.existsSync(job.videoPath)) {
    files.push({
      index: files.length + 1,
      kind: 'video',
      path: job.videoPath,
      label: job.videoLabel || path.basename(job.videoPath),
    });
  }

  const useCurrentPrompt = job.status === 'waiting_manual' || job.status === 'queued';
  const basePrompt = useCurrentPrompt
    ? (prep.prompt || job.prompt || job.attempts?.at(-1)?.finalPrompt || '')
    : (job.attempts?.at(-1)?.finalPrompt || prep.prompt || job.prompt || '');
  const manualPrompt = job.meta?.videoEngine === 'muse'
    ? museWeb.adaptPromptForMuse(basePrompt, (prep.images || []).length, {
        duration: job.meta?.flowDuration || job.meta?.duration || db.settings.flowDuration || '10s',
        aspectRatio: job.meta?.aspectRatio || db.settings.aspectRatio || '9:16',
        silent: job.meta?.flowVideoAudio !== 'sound',
      })
    : buildManualFlowPrompt(basePrompt, prep.images || [], prep.flowRefs || {});
  return {
    manualPrompt,
    rawPrompt: basePrompt,
    hasInputs: files.length > 0,
    inputCount: files.length,
    inputFiles: files,
  };
}

function safeFileSlug(name, maxLen = 40) {
  const noDiacritics = String(name || 'file')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, (m) => (m === 'đ' ? 'd' : 'D'));
  const clean = noDiacritics
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+|[._]+$/g, '');
  return (clean || 'file').slice(0, maxLen);
}

/**
 * Chuẩn bị thư mục tạm chứa ảnh/video đầu vào đánh số 01_, 02_, ... + file 00_PROMPT_DAN_THANG.txt
 * để người dùng kéo thả 1 phát vào trình duyệt Flow khác theo đúng thứ tự image 1, image 2...
 */
export function prepareManualInputsDir(job) {
  if (!job) throw new Error('Không tìm thấy job');
  const info = getJobManualInfo(job);
  const folder = path.join(DIRS.tmp, `manual-job-${safeFileSlug(job.id, 32)}`);
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });

  const promptFile = path.join(folder, '00_PROMPT_DAN_THANG.txt');
  fs.writeFileSync(promptFile, (info.manualPrompt || '') + '\n', 'utf8');

  const files = [promptFile];
  let imgIdx = 0;
  for (const item of info.inputFiles) {
    if (!item.path || !fs.existsSync(item.path)) continue;
    const ext = path.extname(item.path) || (item.kind === 'video' ? '.mp4' : '.png');
    const cleanLabel = String(item.label || '').replace(/\.(png|jpe?g|webp|gif|mp4|mov|webm)$/i, '');
    if (item.kind === 'video') {
      const dest = path.join(folder, `00_video_${safeFileSlug(cleanLabel)}${ext}`);
      fs.copyFileSync(item.path, dest);
      files.push(dest);
    } else {
      imgIdx += 1;
      const prefix = String(imgIdx).padStart(2, '0');
      const dest = path.join(folder, `${prefix}_${safeFileSlug(cleanLabel)}${ext}`);
      fs.copyFileSync(item.path, dest);
      files.push(dest);
    }
  }
  return { folder, files, manualPrompt: info.manualPrompt, inputCount: imgIdx };
}

export function openFolderInExplorer(folderPath) {
  if (!folderPath || !fs.existsSync(folderPath)) return false;
  if (process.platform === 'win32') {
    const child = spawn('explorer.exe', [path.resolve(folderPath)], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.unref();
    return true;
  }
  const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(cmd, [path.resolve(folderPath)], { detached: true, stdio: 'ignore' });
  child.unref();
  return true;
}

/**
 * Nạp file kết quả do người dùng tạo tay từ trình duyệt khác vào job và đánh dấu hoàn thành,
 * đồng thời kích hoạt settledHooks để quy trình tự động chạy tiếp các bước sau.
 */
export async function applyManualFileToJob(job, filePath, { note, source = 'manual-upload' } = {}) {
  if (!job) throw new Error('Không tìm thấy job');
  if (!filePath || !fs.existsSync(filePath)) throw new Error('Không tìm thấy file kết quả');
  const st = fs.statSync(filePath);
  if (!st.isFile() || st.size === 0) throw new Error('File kết quả rỗng hoặc không hợp lệ');

  if (running.has(job.id)) {
    running.delete(job.id);
  }
  cancelledJobs.delete(job.id);

  const isImage = job.type === 'image';
  const rawExt = path.extname(filePath).toLowerCase();
  const validExt = isImage
    ? (['.png', '.jpg', '.jpeg', '.webp'].includes(rawExt) ? rawExt : '.png')
    : (['.mp4', '.mov', '.webm'].includes(rawExt) ? rawExt : '.mp4');

  const attemptN = Math.max(0, ...job.attempts.map((a) => a.n)) + 1;
  const outputFile = path.join(DIRS.outputs, `${job.type}-${job.id}-v${attemptN}${validExt}`);
  fs.mkdirSync(DIRS.outputs, { recursive: true });
  fs.copyFileSync(filePath, outputFile);
  const isChatgptEngine = job.meta?.imageEngine === 'chatgpt' || job.meta?.imageEngine === 'chatgpt-manual';
  if (isImage && !isChatgptEngine) await maybeCleanGeminiImage(outputFile);

  const thumb = outputFile.replace(/\.[^.]+$/, '.jpg');
  await (isImage ? imageThumb(outputFile, thumb) : thumbnail(outputFile, thumb)).catch(() => {});

  const manualSnapshot = (() => {
    try { return getJobManualInfo(job); } catch { return { manualPrompt: job.prompt || '' }; }
  })();
  const now = Date.now();
  const attempt = {
    n: attemptN,
    prompt: job.prompt || '',
    finalPrompt: manualSnapshot.manualPrompt || job.prompt || '',
    engine: source,
    status: 'done',
    startedAt: now,
    finishedAt: now,
    outputPath: outputFile,
    thumbPath: fs.existsSync(thumb) ? thumb : (isImage ? outputFile : null),
    note: note || `Nạp thủ công: ${path.basename(filePath)}`,
  };

  job.attempts.push(attempt);
  job.status = 'done';
  job.error = null;
  job.outputPath = outputFile;
  job.thumbPath = attempt.thumbPath;
  save();
  pump();

  for (const h of settledHooks) {
    Promise.resolve().then(() => h(job)).catch((err) => console.error(err));
  }
  return job;
}

/**
 * Tìm file ảnh/video mới tải về gần nhất trong thư mục Downloads (mặc định trong 15 phút qua).
 */
export function findLatestDownloadFile({ type = 'image', maxAgeMs = 15 * 60 * 1000, downloadsDir, ignoreUsed = false } = {}) {
  const dir = downloadsDir || path.join(os.homedir(), 'Downloads');
  if (!fs.existsSync(dir)) return null;

  const isImage = type === 'image';
  const exts = isImage ? new Set(['.png', '.jpg', '.jpeg', '.webp']) : new Set(['.mp4', '.mov', '.webm']);
  const now = Date.now();
  const candidates = [];

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const lower = entry.name.toLowerCase();
    if (lower.startsWith('.') || lower.endsWith('.crdownload') || lower.endsWith('.tmp') || lower.endsWith('.part')) continue;
    const ext = path.extname(lower);
    if (!exts.has(ext)) continue;

    const fullPath = path.join(dir, entry.name);
    let st;
    try {
      st = fs.statSync(fullPath);
    } catch {
      continue;
    }
    if (!st.isFile() || st.size <= 0) continue;
    if (now - st.mtimeMs > maxAgeMs) continue;

    const fingerprint = `${fullPath}:${st.size}:${Math.floor(st.mtimeMs)}`;
    if (!ignoreUsed && importedDownloadFingerprints.has(fingerprint)) continue;

    candidates.push({
      path: fullPath,
      name: entry.name,
      size: st.size,
      mtimeMs: st.mtimeMs,
      fingerprint,
    });
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates[0] || null;
}

export function findLatestDownloadForJob(job, { maxAgeMs = 15 * 60 * 1000, downloadsDir } = {}) {
  if (!job) throw new Error('Không tìm thấy job');
  return findLatestDownloadFile({ type: job.type, maxAgeMs, downloadsDir, ignoreUsed: false });
}

export function markDownloadImported(fingerprint) {
  if (fingerprint) importedDownloadFingerprints.add(fingerprint);
}

/**
 * Thay ảnh #1 (KOL đã mặc sẵn Bikini) trên 1 đợt chạy `bikini-concept` đang có:
 * giữ nguyên toàn bộ ảnh bối cảnh sạch `imagePaths[1]` và metadata sản phẩm Shopee (nếu đã gắn).
 */
export function updateRunBikiniModel(run, asset) {
  if (!run || run.workflow !== 'bikini-concept') throw new Error('Chỉ hỗ trợ đổi ảnh KOL trên quy trình Bikini Concept');
  if (!asset || !asset.path || !fs.existsSync(asset.path)) throw new Error('Ảnh KOL mặc Bikini không tồn tại trên đĩa');

  const oldModelId = run.inputs?.model || null;
  const oldModelAsset = oldModelId ? db.assets.find((a) => a.id === oldModelId) : null;
  const hasSeparateProduct = Boolean(
    run.inputs?.product ||
    (Array.isArray(run.inputs?.modelOutfits) && run.inputs.modelOutfits.some((o) => {
      const sid = o?.items?.set;
      if (!sid) return false;
      const sa = db.assets.find((x) => x.id === sid);
      return sa && sa.kind === 'product';
    }))
  );

  run.inputs ||= {};
  run.inputs.model = asset.id;

  if (!hasSeparateProduct && Array.isArray(run.inputs.modelOutfits)) {
    for (const o of run.inputs.modelOutfits) {
      if (o?.items) o.items.set = asset.id;
    }
  }

  const jobsMap = run.stages?._jobs || {};
  let updatedJobsCount = 0;
  for (const [key, jid] of Object.entries(jobsMap)) {
    if (!key.startsWith('render:')) continue;
    const job = db.jobs.find((j) => j.id === jid);
    if (!job || job.status === 'done') continue;
    const rest = Array.isArray(job.imagePaths) ? job.imagePaths.slice(1) : [];
    job.imagePaths = [asset.path, ...rest];
    if (!hasSeparateProduct) {
      job.meta = { ...(job.meta || {}), mainAssetId: asset.id };
    }
    if (job.videoLabel) {
      if (!hasSeparateProduct && oldModelAsset?.name && job.videoLabel.includes(oldModelAsset.name)) {
        job.videoLabel = job.videoLabel.replace(oldModelAsset.name, asset.name);
      } else if (job.videoLabel.includes('kol-nu.png')) {
        job.videoLabel = job.videoLabel.replace('kol-nu.png', asset.name);
      }
    }
    updatedJobsCount += 1;
  }

  save();
  return { updatedJobsCount };
}
