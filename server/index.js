import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';
import { db, save, DIRS, DATA_DIR, newId, mediaUrl, updateSettings } from './db.js';
import { probe, cutClip, thumbnail, imageThumb, splitRanges, extractAudio, extractAudioMp3, attachAudioToVideo, filmstrip, removeWatermarkVideo, cropImage, concatRanges, concatAudioSegments } from './ffmpeg.js';
import { getYtDlpStatus, ensureYtDlp, extractAudioFromUrl, extractAudioUrlsFromText } from './audioExtractor.js';
import { cleanGeminiWatermarkImage } from './geminiWatermark.js';
import {
  createJob,
  createImportJob,
  retryJob,
  cancelJob,
  recoverJobs,
  pump,
  settledHooks,
  applyFlowVideoToJob,
  applyChatgptImageToJob,
  getJobManualInfo,
  prepareManualInputsDir,
  openFolderInExplorer,
  applyManualFileToJob,
  findLatestDownloadFile,
  findLatestDownloadForJob,
  markDownloadImported,
  updateRunBikiniModel,
} from './queue.js';
import { publish } from './social.js';
import * as zernio from './zernio.js';
import * as flow from './flow.js';
import * as shopee from './shopee.js';
import * as productScraper from './productScraper.js';
import { DEFAULT_MOTION_TEMPLATE, DEFAULT_BACKGROUND_TEMPLATE, DEFAULT_PRODUCT_CLEAN_PROMPT, DEFAULT_BACK_VIEW_PROMPT, DEFAULT_ITEM_BACK_VIEW_PROMPT, DEFAULT_BACK_CLEAN_PROMPT } from './prompts.js';
import { analyzeFashionGarment, generateFashionScenePrompts, DEFAULT_FASHION_SCENE1_TEMPLATE, DEFAULT_FASHION_SCENE2_TEMPLATE, DEFAULT_FASHION_AODAI_SCENE1_TEMPLATE, DEFAULT_FASHION_AODAI_SCENE2_TEMPLATE } from './geminiFashion.js';
import { createMerge, rangeOf } from './merge.js';
import { listWorkflows } from './workflows/index.js';
import { setWorkflowPrompts, listPromptVersions, rollbackPrompt, currentPrompt } from './promptVersions.js';
import { assignCode, codeOfAsset, normalizeCode, isValidCode, listCodes, exportText, importText, getCodeIndex } from './productCodes.js';
import { captionModeOf, cleanCaptionText } from './caption.js';
import { writeExercisePrompt, GYM_BASE_PROMPT, GYM_REWRITE_PROMPT } from './workflows/video-tap-gym.js';
import { lookPreviewSpec } from './workflows/video-thoi-trang-khong-voice-nam.js';
import { createSplitJobs, onSplitJobSettled } from './setSplit.js';
import { createRun, resumeRun, cancelRun, deleteRun, advanceAll, viewRun, replaceClipVideos, touchJob, importFlowVideoToRun, resyncRun, resyncRunAudio, syncRunMotion } from './workflows/runner.js';
import { buildProductRows, saveRunProducts, buildWorkbook, exportFilename, frameSizeOf, suggestProductCode, runHasProducts, productInputsOf, productMetaOf, badgePrefsOf, defaultBrandLogoPrefs, codedImagesOf, ensureCodedImages } from './productExport.js';
import { syncRunExportFolder } from './exportFolder.js';
import { createZipBuffer } from './zipPack.js';
import { fetchShopeeOffer, testAffiliateCookie, affiliateStatus, showAffiliateBrowser, closeAffiliateBrowser } from './shopeeAffiliate.js';
import { describeRates } from './shopeeOffer.js';
import { getLookbookAutoSetup, pickNextBackgrounds, resetBackgroundCursor, syncDiskKols } from './lookbookAutoSetup.js';
import {
  buildShopBestSellersUrl,
  buildManualRefillFallback,
  setPendingShopContext,
  clearPendingShopContext,
  getShopPickerContext,
  createShopBatch,
  createShopBatchFromItems,
  createShopBatchFromLinks,
  updateShopBatchItem,
  updateShopBatchItemImages,
  replaceShopBatchItem,
  listShopeeHistory,
  removeShopeeHistoryItem,
} from './shopeeShopCrawler.js';
import { closeGeminiBrowser, geminiWebStatus, showGeminiWindow, DEFAULT_GEMINI_WEB_URL } from './geminiWeb.js';
import {
  fillDancePatchPrompt,
  buildDanceDiffPrompt,
  parseDanceDiffJson,
  ensureSourceConcatVideo,
  buildCompareSheets,
  buildZoomCompareSheet,
  extractPatchGrids,
  stitchPatchedVideo,
} from './dancingPatch.js';
import {
  listVideoMotions,
  importVideoMotionsBatch,
  importVideoMotionFromFile,
  applyMotionAnalysisResult,
  recutMotionBackground,
  requestReanalyzeMotion,
  updateVideoMotion,
  deleteVideoMotion,
  previewMusePrompt,
} from './videoMotions.js';
import { chatgptWebStatus, showChatgptWindow, closeChatgptBrowser, DEFAULT_CHATGPT_WEB_URL } from './chatgptWeb.js';
import { museWebStatus, showMuseWindow, closeMuseBrowser, inspectMuseDom, validateMuseVideoProbe, DEFAULT_MUSE_WEB_URL } from './museWeb.js';
import { analyzeSunoAudioWithWeb, buildSunoVideoPrompt, checkLyricsCoverage, SUNO_AUDIO_ANALYSIS_PROMPT } from './sunoAnalyzer.js';
import { isCleanedBackgroundFilename, isCleanedBackgroundAsset, uniqueCleanedBgUploadPath } from './cleanedBackgrounds.js';
import { fbBrowserStatus, showFbBrowser, closeFbBrowser } from './facebookPostScraper.js';
import { listFbConcepts, importFbConcepts, updateFbConcept, reanalyzeFbConcept, deleteFbConcept, prepareManualConceptAnalysis, applyManualConceptAnalysis } from './facebookConcepts.js';
import { buildBikiniAnalysisPrompt } from './workflows/bikini-prompts.js';
import {
  buildPartQaBundle,
  requestPartQaReview,
  applyPartQaRetry,
  approvePartQa,
  listPendingPartQa,
} from './videoPartQa.js';

const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || '127.0.0.1';
const MAX_CLIP = 10; // Omni Flash chỉ nhận video đầu vào tối đa 10 giây

const LOG_FILE = path.join(DATA_DIR, 'server.log');
function logServer(...args) {
  const line = `[${new Date().toISOString()}] ${args.map(a => (a instanceof Error ? (a.stack || a.message) : typeof a === 'object' ? JSON.stringify(a) : a)).join(' ')}\n`;
  try { fs.appendFileSync(LOG_FILE, line); } catch {}
  console.log(...args);
}

process.on('uncaughtException', (err, origin) => {
  logServer('[UNCAUGHT EXCEPTION]', origin, err);
});
process.on('unhandledRejection', (reason) => {
  logServer('[UNHANDLED REJECTION]', reason);
});
process.on('exit', (code) => {
  logServer('[PROCESS EXIT] Code:', code);
});
// Tắt server → đóng Chrome riêng gọi Shopee, Gemini Web & Facebook (nếu đang mở) rồi thoát
const shutdown = (sig) => {
  logServer(`[SIGNAL] ${sig}`);
  Promise.race([Promise.allSettled([closeAffiliateBrowser(), closeGeminiBrowser(), closeFbBrowser()]), new Promise((r) => setTimeout(r, 1500))]).finally(() => process.exit(0));
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

const app = express();
app.use(express.json({ limit: '30mb' })); // PUT /api/runs/:id/products & tiện ích ChatGPT Helper gửi kèm ảnh base64
app.use('/media', express.static(DATA_DIR));

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, DIRS.tmp),
    filename: (req, file, cb) => {
      let ext = path.extname(file.originalname).toLowerCase();
      if (['.jfif', '.jif', '.jpe'].includes(ext)) ext = '.jpg';
      cb(null, newId() + ext);
    },
  }),
  limits: { fileSize: 2 * 1024 ** 3 },
});

const wrap = (fn) => (req, res) =>
  Promise.resolve(fn(req, res)).catch((e) => res.status(400).json({ error: e.message }));

const rm = (f) => f && fs.rm(f, { force: true }, () => {});

// Đảm bảo các ảnh mặt sau đã render không bị ẩn staging
for (const a of db.assets) {
  if (a.isBackView || a.name?.includes('Mặt sau Flow')) {
    a.staging = false;
  }
}

// ---------- Trạng thái tổng ----------
const bustMedia = (p, ts) => {
  const u = mediaUrl(p);
  return u && ts ? `${u}?v=${ts}` : u;
};

const viewJob = (j) => {
  let manual = { manualPrompt: j.prompt || '', hasInputs: false, inputCount: 0 };
  try {
    manual = getJobManualInfo(j);
  } catch {}
  return {
    ...j,
    range: rangeOf(j),
    videoUrl: mediaUrl(j.videoPath),
    imageUrls: (j.imagePaths || []).map(mediaUrl),
    outputUrl: bustMedia(j.outputPath, j.watermarkCleanedAt),
    thumbUrl: bustMedia(j.thumbPath, j.watermarkCleanedAt),
    manualPrompt: manual.manualPrompt,
    hasInputs: manual.hasInputs,
    inputCount: manual.inputCount,
    flowProjectUrl: db.settings.flowProjectUrl || '',
    attempts: j.attempts.map((a) => ({
      ...a,
      outputUrl: bustMedia(a.outputPath, j.watermarkCleanedAt),
      thumbUrl: bustMedia(a.thumbPath, j.watermarkCleanedAt),
    })),
  };
};

app.get('/api/state', (req, res) => {
  syncDiskKols();
  res.json({
    settings: db.settings,
    defaults: {
      motionTemplate: DEFAULT_MOTION_TEMPLATE,
      backgroundTemplate: DEFAULT_BACKGROUND_TEMPLATE,
      productCleanPrompt: DEFAULT_PRODUCT_CLEAN_PROMPT,
      backViewPrompt: DEFAULT_BACK_VIEW_PROMPT,
      itemBackViewPrompt: DEFAULT_ITEM_BACK_VIEW_PROMPT, // tạo mặt sau cho giày / túi
      backCleanPrompt: DEFAULT_BACK_CLEAN_PROMPT, // làm sạch ảnh mặt sau
    },
    sources: db.sources.map((s) => ({
      ...s,
      url: mediaUrl(s.path),
      thumbUrl: mediaUrl(s.thumbPath),
      filmstrip: s.filmstrip && { ...s.filmstrip, url: mediaUrl(s.filmstrip.path) },
      // video đã gộp lại từ các đoạn giữ (trang Cắt video → Gộp lại)
      merged: s.merged && { ...s.merged, url: mediaUrl(s.merged.path), thumbUrl: mediaUrl(s.merged.thumbPath) },
    })),
    clips: db.clips.map((c) => ({ ...c, url: mediaUrl(c.path), thumbUrl: mediaUrl(c.thumbPath) })),
    assets: db.assets.map((a) => ({ ...a, url: bustMedia(a.path, a.updatedAt) })),
    jobs: db.jobs.map(viewJob),
    audios: db.audios.map((a) => ({ ...a, url: mediaUrl(a.path) })),
    merges: db.merges.map((m) => ({
      ...m,
      url: bustMedia(m.outputPath, m.watermarkCleanedAt),
      thumbUrl: bustMedia(m.thumbPath, m.watermarkCleanedAt),
    })),
    runs: db.runs.map(viewRun),
    workflows: listWorkflows(),
    posts: db.posts,
    shopBatches: db.shopBatches || [],
    fbConcepts: listFbConcepts(),
    videoMotions: listVideoMotions(),
    chatgptExtensionPath: path.resolve(import.meta.dirname, '../extensions/chatgpt-helper'),
    bgRotation: db.bgRotation || {},
    shopeeHistoryCount: (db.shopeeHistory || []).length,
    codeIndex: getCodeIndex(),
  });
});

app.put('/api/settings', wrap(async (req, res) => {
  const patch = { ...(req.body || {}) };
  // Prompt gốc của quy trình: thay cả bản trong hệ thống, bản cũ được lưu ra file phiên bản (xem promptVersions.js).
  // `prompts` gửi lên là toàn bộ các bước đã sửa (thiếu / rỗng = về mặc định) nên không deep-merge như cài đặt khác.
  if (patch.workflows && typeof patch.workflows === 'object') {
    const rest = {};
    for (const [wfId, w] of Object.entries(patch.workflows)) {
      if (w && typeof w === 'object' && 'prompts' in w) {
        setWorkflowPrompts(wfId, w.prompts || {});
        const { prompts, ...other } = w;
        if (Object.keys(other).length) rest[wfId] = other;
      } else rest[wfId] = w;
    }
    if (Object.keys(rest).length) patch.workflows = rest;
    else delete patch.workflows;
  }
  const s = updateSettings(patch);
  pump();
  res.json(s);
}));
// Lịch sử prompt gốc của 1 bước + quay lại phiên bản cũ
app.get('/api/workflows/:id/prompts/:key/versions', wrap(async (req, res) => {
  res.json({ versions: listPromptVersions(req.params.id, req.params.key), current: currentPrompt(req.params.id, req.params.key) });
}));
app.post('/api/workflows/:id/prompts/:key/rollback', wrap(async (req, res) => {
  const text = rollbackPrompt(req.params.id, req.params.key, String(req.body?.file || ''));
  res.json({ text, versions: listPromptVersions(req.params.id, req.params.key) });
}));

// Video tập gym: viết prompt cho động tác người dùng nhập — Gemini viết lại phần động tác (Exercise / Camera / Form / mốc giây)
// của prompt gốc (bản người dùng đã sửa nếu có), góc quay theo nhóm cơ; các dòng còn lại giữ nguyên
app.post('/api/workflows/video-tap-gym/exercise-prompt', wrap(async (req, res) => {
  const apiKey = db.settings.geminiApiKey || process.env.GEMINI_API_KEY || '';
  if (!apiKey) throw new Error('Chưa cấu hình Gemini API Key trong Cài đặt');
  const saved = db.settings?.workflows?.['video-tap-gym']?.prompts || {};
  const out = await writeExercisePrompt({
    exercise: req.body?.exercise,
    base: (saved.base || '').trim() || GYM_BASE_PROMPT,
    rules: (saved.rewrite || '').trim() || GYM_REWRITE_PROMPT,
    apiKey,
    model: db.settings.geminiModel || 'gemini-2.5-flash',
  });
  res.json(out);
}));

// Nhạc Suno + Gemini Web (Playwright chạy ngầm, chỉ bung cửa sổ Chrome khi có lỗi hoặc người dùng bấm Mở để đăng nhập)
app.get('/api/gemini-web/status', (req, res) => {
  res.json(geminiWebStatus());
});
app.post('/api/gemini-web/open', wrap(async (req, res) => {
  res.json({ ok: true, ...(await showGeminiWindow(req.body?.url || db.settings.geminiWebUrl || DEFAULT_GEMINI_WEB_URL)) });
}));
// ChatGPT Web (Playwright trên profile riêng data/chatgpt-chrome, port 9337, KHÔNG dùng --headless=new)
app.get('/api/chatgpt-web/status', (req, res) => {
  res.json(chatgptWebStatus());
});
app.post('/api/chatgpt-web/open', wrap(async (req, res) => {
  res.json({ ok: true, ...(await showChatgptWindow(req.body?.url || db.settings.chatgptWebUrl || DEFAULT_CHATGPT_WEB_URL)) });
}));
app.post('/api/chatgpt-web/close', wrap(async (req, res) => {
  await closeChatgptBrowser();
  res.json({ ok: true, ...chatgptWebStatus() });
}));
// Muse AI: tracking trực tiếp trong tab https://muse.ai/ cá nhân (có VPN Mỹ) qua Chrome extension v1.3.0
const EXTENSION_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../extensions/chatgpt-helper');
let museHelperLastSeen = { ts: 0, url: '', autoTrack: false, version: '' };

function museExtensionStatus() {
  const connected = museHelperLastSeen.ts > 0 && (Date.now() - museHelperLastSeen.ts) < 15000;
  return {
    extensionConnected: connected,
    lastSeenAt: museHelperLastSeen.ts || null,
    tabUrl: museHelperLastSeen.url || '',
    autoTrack: !!museHelperLastSeen.autoTrack,
    extensionVersion: museHelperLastSeen.version || '',
    extensionPath: EXTENSION_DIR,
  };
}

app.get('/api/muse-web/status', (req, res) => {
  res.json({ ...museWebStatus(), ...museExtensionStatus() });
});
app.post('/api/muse-web/open', wrap(async (req, res) => {
  res.json({ ok: true, ...(await showMuseWindow(req.body?.url || db.settings.museWebUrl || DEFAULT_MUSE_WEB_URL)) });
}));
app.post('/api/muse-web/close', wrap(async (req, res) => {
  await closeMuseBrowser();
  res.json({ ok: true, ...museWebStatus() });
}));
app.post('/api/muse-web/inspect', wrap(async (req, res) => {
  res.json({ ok: true, ...(await inspectMuseDom()) });
}));
app.post('/api/workflows/nhac-suno/analyze-audio', wrap(async (req, res) => {
  const {
    audioId,
    startSec = 0,
    durationSec = 10,
    lyricsHint = '',
    micType = 'handheld',
    aspectRatio = '16:9',
    cameraPreset = 'star-multicam',
    lipSyncMode = 'spoken',
    modelName = 'Neon',
    thinkingLevel = 'Trung bình',
  } = req.body || {};
  const audio = db.audios.find((a) => a.id === audioId);
  if (!audio || !fs.existsSync(audio.path)) throw new Error('Không tìm thấy file nhạc Suno (.mp3) trong thư viện');
  const saved = db.settings?.workflows?.['nhac-suno']?.prompts || {};
  const out = await analyzeSunoAudioWithWeb({
    audioPath: audio.path,
    startSec,
    durationSec,
    lyricsHint,
    micType,
    aspectRatio,
    cameraPreset,
    lipSyncMode,
    modelName,
    thinkingLevel,
    url: db.settings.geminiWebUrl || DEFAULT_GEMINI_WEB_URL,
    analysisTemplate: (saved.analyze || '').trim() || SUNO_AUDIO_ANALYSIS_PROMPT,
  });
  res.json(out);
}));
app.post('/api/workflows/nhac-suno/rebuild-prompt', wrap(async (req, res) => {
  const {
    timeline = [],
    songMeta = {},
    cameraStyle = '',
    stageLighting = '',
    aspectRatio = '16:9',
    durationSec = 10,
    micType = 'handheld',
    cameraPreset = 'star-multicam',
    lipSyncMode = 'spoken',
    lyricsHint = '',
  } = req.body || {};
  const videoPrompt = buildSunoVideoPrompt({
    timeline,
    songMeta,
    cameraStyle,
    stageLighting,
    aspectRatio,
    durationSec,
    micType,
    cameraPreset,
    lipSyncMode,
  });
  const coverage = checkLyricsCoverage(lyricsHint, timeline, durationSec);
  res.json({ videoPrompt, coverage });
}));

// Tab Nam – nút "Tạo ảnh outfit" trong thẻ outfit (trước khi chạy quy trình): job ảnh Flow (0 credit) KOL/KOC mặc đủ bộ.
// body = { model: id ảnh KOL/KOC, look: { items: { [ô]: { front, back } }, style } }. Prompt tự ghép từ món đã nhập, món AI tự
// phối và phong cách (mẫu `look`, bản người dùng đã sửa nếu có). Ảnh kết quả được hook bên dưới lưu vào thư viện kèm lookSig.
app.post('/api/workflows/video-thoi-trang-khong-voice-nam/look-preview', wrap(async (req, res) => {
  const saved = db.settings?.workflows?.['video-thoi-trang-khong-voice-nam']?.prompts || {};
  // motion = chuyển động đang chọn: chuyển động không túi thì ảnh outfit không có túi (ô Túi không dùng)
  const job = createJob(lookPreviewSpec({ model: req.body?.model, look: req.body?.look, template: saved.look, motion: req.body?.motion }));
  res.json(viewJob(job));
}));
// Tab Nam – nút "Lấy từ Flow" trong thẻ outfit: lấy ảnh MỚI NHẤT đã tạo xong trong dự án Flow về làm ảnh KOL/KOC mặc outfit này
// (khi Flow tạo xong mà web báo lỗi / tải về lỗi, hoặc người dùng tự tạo / chỉnh ảnh bằng tay trên Flow). body như look-preview.
// Ảnh được lưu như kết quả của "Tạo ảnh outfit": cùng chữ ký outfit (lookSig) nên lần chạy dùng đúng ảnh này.
app.post('/api/workflows/video-thoi-trang-khong-voice-nam/look-from-flow', wrap(async (req, res) => {
  const spec = lookPreviewSpec({ model: req.body?.model, look: req.body?.look, motion: req.body?.motion });
  const id = newId();
  const dest = path.join(DIRS.assets, `${id}.png`);
  const result = await flow.downloadLatestFromFlow(dest, 'image', () => {}, {
    imageQuality: flow.resolveDownloadImageQuality({ jobQuality: spec.meta.imageQuality || null }),
  });
  if (db.settings.autoCleanGeminiWatermark !== false) {
    await cleanGeminiWatermarkImage(dest, dest).catch(() => {});
  }
  const n = db.assets.filter((x) => x.lookSig === spec.meta.lookPreview).length + 1;
  const asset = {
    id,
    kind: 'lookbook',
    name: `${spec.videoLabel} (lấy từ Flow)${n > 1 ? ` #${n}` : ''}`,
    path: dest,
    createdAt: Date.now(),
    fromAssetId: spec.meta.lookModel || null,
    lookSig: spec.meta.lookPreview,
    flowTitle: result.title || null,
  };
  db.assets.unshift(asset);
  save();
  res.json({ ...asset, url: mediaUrl(dest) });
}));
settledHooks.push((job) => {
  if (job.type !== 'image' || job.status !== 'done' || !job.meta?.lookPreview || !job.outputPath) return;
  if (job.meta.assetFrom === job.outputPath) return; // đã lưu rồi
  const model = db.assets.find((x) => x.id === job.meta.lookModel);
  const id = newId();
  const dest = path.join(DIRS.assets, id + path.extname(job.outputPath));
  fs.copyFileSync(job.outputPath, dest);
  const n = db.assets.filter((x) => x.lookSig === job.meta.lookPreview).length + 1;
  db.assets.unshift({
    id,
    kind: 'lookbook',
    name: `${job.videoLabel}${n > 1 ? ` #${n}` : ''}`,
    path: dest,
    createdAt: Date.now(),
    fromJobId: job.id,
    fromAssetId: model?.id || null,
    lookSig: job.meta.lookPreview, // chữ ký outfit: lần chạy chỉ dùng lại ảnh này khi KOL/KOC + món + phong cách còn khớp
    flowTitle: job.attempts.find((a) => a.outputPath === job.outputPath)?.flowTitle || null,
  });
  job.meta.assetId = id;
  job.meta.assetFrom = job.outputPath;
  save();
});

// ---------- Google Flow (Playwright) ----------
app.get('/api/flow/status', wrap(async (req, res) => res.json(await flow.status())));
app.post('/api/flow/launch', wrap(async (req, res) => res.json(await flow.launchChrome())));
app.post('/api/flow/show', wrap(async (req, res) => res.json(await flow.showFlowWindow())));
app.post('/api/flow/preset', wrap(async (req, res) => res.json(await flow.preset(req.body))));

// ---------- Video gốc + cắt ----------
app.post('/api/sources', upload.single('file'), wrap(async (req, res) => {
  const id = newId();
  const dest = path.join(DIRS.sources, id + path.extname(req.file.filename));
  fs.renameSync(req.file.path, dest);
  const meta = await probe(dest);
  const thumbPath = path.join(DIRS.sources, id + '.jpg');
  await thumbnail(dest, thumbPath, Math.min(1, meta.duration / 2)).catch(() => {});
  const src = { id, name: req.file.originalname, path: dest, thumbPath, ...meta, createdAt: Date.now() };
  db.sources.unshift(src);
  await makeFilmstrip(src);
  // Tự tách âm thanh ngay khi tải lên để dùng lại lúc ghép video
  if (meta.hasAudio) await extractSourceAudio(src).catch((e) => console.error('Tách âm thanh lỗi:', e.message));
  save();
  res.json(src);
}));

async function makeFilmstrip(src) {
  try {
    const file = path.join(DIRS.sources, `${src.id}-strip.jpg`);
    src.filmstrip = { path: file, ...(await filmstrip(src.path, file, src)) };
    save();
  } catch (e) {
    console.error('Tạo filmstrip lỗi:', e.message);
  }
}

// Video gốc tải lên từ bản cũ: bổ sung fps + filmstrip cho timeline
async function backfillSources() {
  for (const src of db.sources) {
    if (!fs.existsSync(src.path)) continue;
    if (!src.fps) Object.assign(src, await probe(src.path));
    if (!src.filmstrip) await makeFilmstrip(src);
  }
  save();
}

async function extractSourceAudio(src) {
  const id = newId();
  const file = path.join(DIRS.audio, `${id}.m4a`);
  await extractAudio(src.path, file);
  const { duration } = await probe(file);
  const audio = { id, sourceId: src.id, name: `${path.parse(src.name).name} (âm thanh gốc)`, path: file, duration, createdAt: Date.now() };
  db.audios.unshift(audio);
  save();
  return audio;
}

app.post('/api/sources/:id/extract-audio', wrap(async (req, res) => {
  const src = db.sources.find((s) => s.id === req.params.id);
  if (!src) throw new Error('Không tìm thấy video gốc');
  if (!src.hasAudio && !(await probe(src.path)).hasAudio) throw new Error('Video gốc không có âm thanh');
  res.json(await extractSourceAudio(src));
}));

// Giải mã tên file UTF-8 bị trình duyệt/multer gửi nhầm dưới dạng Latin-1 (tránh lỗi mojibake tiếng Việt)
function decodeUploadName(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'audio';
  if (/[ÃÂÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞßàáâãäå]/.test(s)) {
    try {
      const decoded = Buffer.from(s, 'latin1').toString('utf8');
      if (decoded && !decoded.includes('\uFFFD')) return decoded;
    } catch {}
  }
  return s;
}

// ---------- Âm thanh: đã tách, tải lên, bóc từ YouTube/TikTok/FB hoặc ghép vào video ----------
app.get('/api/audios/extractor-status', wrap(async (_req, res) => {
  res.json({
    ytDlp: await getYtDlpStatus(),
    fb: fbBrowserStatus(),
  });
}));

app.post('/api/audios/update-ytdlp', wrap(async (_req, res) => {
  const status = await ensureYtDlp({ forceUpdate: true });
  res.json({ ok: true, ytDlp: status });
}));

// Bóc tách âm thanh từ 1 hoặc nhiều link YouTube / TikTok / Facebook
// body: { url?: string, urls?: string[] | string, customName?: string }
app.post('/api/audios/extract-url', wrap(async (req, res) => {
  const { url, urls, customName = '' } = req.body || {};
  const rawInput = Array.isArray(urls) ? urls.join('\n') : String(urls || url || '');
  const list = extractAudioUrlsFromText(rawInput);
  if (!list.length) {
    throw new Error('Không tìm thấy link YouTube, TikTok hoặc Facebook hợp lệ.');
  }
  if (list.length > 10) {
    throw new Error('Tối đa 10 link mỗi lần bóc tách.');
  }

  const items = [];
  const errors = [];
  for (const link of list) {
    try {
      const audio = await extractAudioFromUrl(link, {
        customName: list.length === 1 ? customName : '',
      });
      db.audios.unshift(audio);
      save();
      items.push({ ...audio, url: mediaUrl(audio.path) });
    } catch (e) {
      errors.push({ url: link, error: e.message || String(e) });
    }
  }

  if (items.length === 0 && errors.length > 0) {
    return res.status(400).json({ error: errors[0].error, items, errors });
  }
  res.json({ ok: true, items, errors });
}));

app.post('/api/audios', upload.single('file'), wrap(async (req, res) => {
  if (!req.file) throw new Error('Chưa chọn file âm thanh hoặc video');
  const id = newId();
  const origName = decodeUploadName(req.file.originalname);
  const ext = path.extname(req.file.filename).toLowerCase();
  const tmpPath = req.file.path;
  let dest = path.join(DIRS.audio, id + (ext || '.mp3'));
  let meta;
  try {
    meta = await probe(tmpPath);
    if (!meta.hasAudio) {
      rm(tmpPath);
      throw new Error('File không có âm thanh');
    }
    const isVideo = (meta.width > 0 && meta.height > 0) || ['.mp4', '.mov', '.webm', '.mkv', '.avi'].includes(ext);
    if (isVideo || !['.mp3', '.m4a', '.wav', '.aac', '.ogg'].includes(ext)) {
      dest = path.join(DIRS.audio, `${id}.mp3`);
      await extractAudioMp3(tmpPath, dest);
      rm(tmpPath);
      meta = await probe(dest);
    } else {
      fs.renameSync(tmpPath, dest);
    }
  } catch (e) {
    rm(tmpPath);
    throw e;
  }
  const cleanName = isVideoExt(origName) ? `${path.parse(origName).name} (âm thanh)` : origName;
  const audio = {
    id,
    sourceId: null,
    name: cleanName,
    path: dest,
    duration: meta.duration,
    platform: 'upload',
    createdAt: Date.now(),
  };
  db.audios.unshift(audio);
  save();
  res.json({ ...audio, url: mediaUrl(audio.path) });
}));

function isVideoExt(filename) {
  return ['.mp4', '.mov', '.webm', '.mkv', '.avi'].includes(path.extname(String(filename || '')).toLowerCase());
}

// Đổi tên âm thanh trong kho
app.patch('/api/audios/:id', wrap(async (req, res) => {
  const a = db.audios.find((x) => x.id === req.params.id);
  if (!a) throw new Error('Không tìm thấy file âm thanh');
  const nextName = String(req.body?.name || '').trim();
  if (!nextName) throw new Error('Tên âm thanh không được để trống');
  a.name = nextName.slice(0, 160);
  save();
  res.json({ ...a, url: mediaUrl(a.path) });
}));

// Ghép âm thanh vào 1 video hoàn chỉnh (-c:v copy siêu tốc) và lưu vào db.merges
async function runAttachAudioToMerge({
  videoPath,
  videoName,
  videoKind,
  videoId = null,
  audioId,
  audioStartSec = 0,
  audioEndSec = null,
  mode = 'replace',
  musicVolume = 1,
  originalVolume = 1,
  loopIfShorter = true,
  fadeInSec = 0,
  fadeOutSec = 1.5,
  name = '',
}) {
  if (!videoPath || !fs.existsSync(videoPath)) {
    throw new Error('Không tìm thấy file video nguồn');
  }
  const audio = db.audios.find((a) => a.id === audioId);
  if (!audio || !fs.existsSync(audio.path)) {
    throw new Error('Không tìm thấy file âm thanh trong kho');
  }

  const effectiveMode = mode === 'mix' ? 'mix' : 'replace';
  const id = newId();
  const dest = path.join(DIRS.merged, `${id}.mp4`);
  const thumbPath = path.join(DIRS.merged, `${id}.jpg`);
  const meta = await attachAudioToVideo({
    videoPath,
    audioPath: audio.path,
    dest,
    audioStartSec: Number(audioStartSec) || 0,
    audioEndSec: audioEndSec != null && audioEndSec !== '' ? Number(audioEndSec) : null,
    mode: effectiveMode,
    musicVolume: musicVolume != null && musicVolume !== '' ? Number(musicVolume) : 1,
    originalVolume: originalVolume != null && originalVolume !== '' ? Number(originalVolume) : 1,
    loopIfShorter: loopIfShorter !== false && loopIfShorter !== '0' && loopIfShorter !== 'false',
    fadeInSec: Number(fadeInSec) || 0,
    fadeOutSec: fadeOutSec != null && fadeOutSec !== '' ? Number(fadeOutSec) : 1.5,
  });
  await thumbnail(dest, thumbPath).catch(() => {});

  const defaultName = `${videoName || 'Video'} + ${audio.name}`.slice(0, 140);
  const merge = {
    id,
    name: String(name || '').trim() || defaultName,
    jobIds: videoKind === 'job' && videoId ? [videoId] : [],
    sourceVideoKind: videoKind,
    sourceVideoId: videoId || null,
    audioId: audio.id,
    audioName: audio.name,
    audioMode: 'continuous',
    audioMixMode: effectiveMode,
    offset: Number(audioStartSec) || 0,
    delayMs: 0,
    runId: null,
    watermarkMode: 'off',
    watermarkRemoved: false,
    keepOriginalAudio: effectiveMode === 'mix',
    status: 'done',
    error: null,
    outputPath: dest,
    thumbPath,
    duration: meta.duration,
    createdAt: Date.now(),
    finishedAt: Date.now(),
  };
  db.merges.unshift(merge);
  save();
  return { ...merge, url: mediaUrl(merge.outputPath), thumbUrl: mediaUrl(merge.thumbPath) };
}

app.post('/api/audios/attach', wrap(async (req, res) => {
  const {
    videoKind = 'merge',
    videoId,
    audioId,
    audioStartSec = 0,
    audioEndSec = null,
    mode = 'replace',
    musicVolume = 1,
    originalVolume = 1,
    loopIfShorter = true,
    fadeInSec = 0,
    fadeOutSec = 1.5,
    name = '',
  } = req.body || {};

  let videoPath = null;
  let videoName = 'Video';
  if (videoKind === 'merge') {
    const m = db.merges.find((x) => x.id === videoId);
    if (!m || m.status !== 'done' || !m.outputPath) throw new Error('Không tìm thấy video đã ghép');
    videoPath = m.outputPath;
    videoName = m.name || 'Video đã ghép';
  } else if (videoKind === 'job') {
    const j = db.jobs.find((x) => x.id === videoId);
    if (!j || j.status !== 'done' || !j.outputPath) throw new Error('Không tìm thấy video lẻ');
    videoPath = j.outputPath;
    videoName = j.videoLabel || 'Video';
  } else {
    throw new Error('Loại video nguồn không hợp lệ');
  }

  const out = await runAttachAudioToMerge({
    videoPath,
    videoName,
    videoKind,
    videoId,
    audioId,
    audioStartSec,
    audioEndSec,
    mode,
    musicVolume,
    originalVolume,
    loopIfShorter,
    fadeInSec,
    fadeOutSec,
    name,
  });
  res.json(out);
}));

app.post('/api/audios/attach-upload', upload.single('file'), wrap(async (req, res) => {
  if (!req.file) throw new Error('Chưa chọn file video tải lên');
  const tmpPath = req.file.path;
  try {
    const vMeta = await probe(tmpPath);
    if (!vMeta?.width || !vMeta?.height) {
      throw new Error('File tải lên không phải video hợp lệ');
    }
    const origName = decodeUploadName(req.file.originalname);
    const b = req.body || {};
    const out = await runAttachAudioToMerge({
      videoPath: tmpPath,
      videoName: path.parse(origName).name,
      videoKind: 'upload',
      videoId: null,
      audioId: b.audioId,
      audioStartSec: b.audioStartSec,
      audioEndSec: b.audioEndSec,
      mode: b.mode,
      musicVolume: b.musicVolume,
      originalVolume: b.originalVolume,
      loopIfShorter: b.loopIfShorter,
      fadeInSec: b.fadeInSec,
      fadeOutSec: b.fadeOutSec,
      name: b.name,
    });
    res.json(out);
  } finally {
    rm(tmpPath);
  }
}));

// Cắt bỏ dạo đầu / cắt nhiều đoạn / ghép nhiều file nhạc thành 1 file MP3 mới trong thư viện
// body: { segments: [{ audioId, start, end }], name?: string, fadeMs?: number }
app.post('/api/audios/concat', wrap(async (req, res) => {
  const { segments, name, fadeMs = 0 } = req.body || {};
  if (!Array.isArray(segments) || segments.length === 0 || segments.length > 50) {
    throw new Error('Cần từ 1 đến 50 đoạn âm thanh để cắt hoặc ghép');
  }

  const resolved = segments.map((seg, idx) => {
    const src = db.audios.find((a) => a.id === seg?.audioId);
    if (!src || !fs.existsSync(src.path)) {
      throw new Error(`Không tìm thấy file âm thanh ở đoạn #${idx + 1}`);
    }
    const s = Number(seg?.start);
    let e = Number(seg?.end);
    if (!Number.isFinite(s) || !Number.isFinite(e) || s < 0 || e <= s + 0.05) {
      throw new Error(`Khoảng thời gian đoạn #${idx + 1} không hợp lệ (${seg?.start}–${seg?.end}s)`);
    }
    if (Number.isFinite(src.duration) && src.duration > 0) {
      if (e > src.duration + 0.5) {
        throw new Error(`Đoạn #${idx + 1} vượt quá độ dài file gốc (${src.duration.toFixed(1)}s)`);
      }
      e = Math.min(e, src.duration);
      if (e <= s + 0.05) {
        throw new Error(`Đoạn #${idx + 1} quá ngắn sau khi giới hạn theo độ dài file`);
      }
    }
    return { file: src.path, start: s, end: e, srcName: src.name };
  });

  const totalDur = resolved.reduce((acc, x) => acc + (x.end - x.start), 0);
  if (totalDur < 0.1 || totalDur > 3600) {
    throw new Error(`Tổng thời lượng sau cắt/ghép không hợp lệ (${totalDur.toFixed(1)}s, cho phép 0.1s–3600s)`);
  }

  const base = path.parse(resolved[0].srcName).name;
  const defaultName = resolved.length === 1
    ? `${base} (cắt ${resolved[0].start.toFixed(1)}-${resolved[0].end.toFixed(1)}s)`
    : `${base} (ghép ${resolved.length} đoạn)`;
  const finalName = String(name || '').trim() || defaultName;

  const id = newId();
  const dest = path.join(DIRS.audio, `${id}.mp3`);
  await concatAudioSegments(resolved, dest, { fadeMs: Number(fadeMs) || 0 });

  let meta;
  try {
    meta = await probe(dest);
  } catch (e) {
    rm(dest);
    throw new Error(`Không đọc được file âm thanh sau xử lý: ${e.message}`);
  }
  if (!meta?.hasAudio) {
    rm(dest);
    throw new Error('File âm thanh xuất ra không hợp lệ');
  }

  const audio = { id, sourceId: null, name: finalName, path: dest, duration: meta.duration, createdAt: Date.now() };
  db.audios.unshift(audio);
  save();
  res.json({ ...audio, url: mediaUrl(audio.path) });
}));

app.delete('/api/audios/:id', (req, res) => {
  const a = db.audios.find((x) => x.id === req.params.id);
  if (a) {
    rm(a.path);
    db.audios = db.audios.filter((x) => x !== a);
    save();
  }
  res.json({ ok: true });
});

app.delete('/api/sources/:id', (req, res) => {
  const src = db.sources.find((s) => s.id === req.params.id);
  if (src) {
    rm(src.path); rm(src.thumbPath); rm(src.filmstrip?.path);
    db.sources = db.sources.filter((s) => s !== src);
    save();
  }
  res.json({ ok: true });
});

// body: { segment: 8 } để chia đều, hoặc { ranges: [[0, 5.5], [7, 12]] } để cắt tay
app.post('/api/sources/:id/cut', wrap(async (req, res) => {
  const src = db.sources.find((s) => s.id === req.params.id);
  if (!src) throw new Error('Không tìm thấy video gốc');
  const { segment, ranges: manual, mute = true } = req.body;
  // Không chỉ định -> chia theo "Thời lượng video" trong Cài đặt (video-to-video ra dài đúng bằng đoạn cắt)
  const defaultSeg = Math.min(MAX_CLIP, parseFloat(db.settings.flowDuration) || 10);
  let ranges = manual?.length ? manual.map(([a, b]) => [Number(a), Number(b)]) : splitRanges(src.duration, Number(segment) || defaultSeg);
  for (const [a, b] of ranges) {
    if (!(b > a) || a < 0 || b > src.duration + 0.1) throw new Error(`Đoạn ${a}–${b}s không hợp lệ`);
    if (b - a > MAX_CLIP + 0.01) throw new Error(`Đoạn ${a}–${b}s dài hơn ${MAX_CLIP}s (giới hạn của Omni Flash)`);
  }
  const existing = db.clips.filter((c) => c.sourceId === src.id).length;
  const created = [];
  for (const [i, [a, b]] of ranges.entries()) {
    const id = newId();
    const file = path.join(DIRS.clips, `${id}.mp4`);
    await cutClip(src.path, file, a, b, { mute, fps: src.fps || 30 });
    const thumbPath = path.join(DIRS.clips, `${id}.jpg`);
    await thumbnail(file, thumbPath, Math.min(0.5, (b - a) / 2)).catch(() => {});
    created.push({
      id, sourceId: src.id, name: `${path.parse(src.name).name} #${existing + i + 1}`,
      start: a, end: b, muted: mute, path: file, thumbPath, createdAt: Date.now(),
    });
  }
  db.clips.unshift(...created.reverse());
  save();
  res.json(created);
}));

// Gộp lại các đoạn giữ của video gốc (bỏ các đoạn "Bỏ qua") thành 1 video để tải về. body: { ranges: [[a,b],...], mute }
// Mỗi video gốc giữ 1 bản gộp gần nhất (gộp lại thì thay bản cũ).
app.post('/api/sources/:id/merge', wrap(async (req, res) => {
  const src = db.sources.find((s) => s.id === req.params.id);
  if (!src) throw new Error('Không tìm thấy video gốc');
  const { ranges: raw, mute = false } = req.body || {};
  const ranges = (raw || []).map(([a, b]) => [Number(a), Number(b)]).sort((x, y) => x[0] - y[0]);
  if (!ranges.length) throw new Error('Chưa có đoạn nào để gộp');
  for (const [a, b] of ranges) {
    if (!(b > a) || a < 0 || b > src.duration + 0.1) throw new Error(`Đoạn ${a}–${b}s không hợp lệ`);
  }
  const id = newId();
  const file = path.join(DIRS.merged, `cut-${src.id}-${id}.mp4`);
  const hasAudio = src.hasAudio ?? (await probe(src.path)).hasAudio;
  await concatRanges(src.path, file, ranges, { mute: !!mute, fps: src.fps || 30, hasAudio });
  const thumbPath = file.replace(/\.mp4$/, '.jpg');
  await thumbnail(file, thumbPath, 0.5).catch(() => {});
  const meta = await probe(file).catch(() => ({ duration: ranges.reduce((s, [a, b]) => s + (b - a), 0) }));
  if (src.merged) { rm(src.merged.path); rm(src.merged.thumbPath); }
  src.merged = { id, path: file, thumbPath, duration: meta.duration, ranges, mute: !!mute, name: `${path.parse(src.name).name} – gộp.mp4`, createdAt: Date.now() };
  save();
  res.json({ ...src.merged, url: mediaUrl(file), thumbUrl: mediaUrl(thumbPath) });
}));

app.delete('/api/sources/:id/merge', (req, res) => {
  const src = db.sources.find((s) => s.id === req.params.id);
  if (src?.merged) {
    rm(src.merged.path); rm(src.merged.thumbPath);
    delete src.merged;
    save();
  }
  res.json({ ok: true });
});

app.delete('/api/clips/:id', (req, res) => {
  const c = db.clips.find((x) => x.id === req.params.id);
  if (c) {
    rm(c.path); rm(c.thumbPath);
    db.clips = db.clips.filter((x) => x !== c);
    save();
  }
  res.json({ ok: true });
});

// ---------- Ảnh: model / bikini-model / sản phẩm / bối cảnh ----------
app.post('/api/assets', upload.single('file'), wrap(async (req, res) => {
  const kind = req.body.kind;
  if (!['model', 'bikini-model', 'product', 'background', 'logo'].includes(kind)) throw new Error('kind không hợp lệ');
  const id = newId();
  let ext = path.extname(req.file.filename).toLowerCase();
  if (['.jfif', '.jif', '.jpe'].includes(ext)) ext = '.jpg';
  const isCleanedBg = kind === 'background' && isCleanedBackgroundFilename(req.file.originalname);
  let dest = path.join(DIRS.assets, id + ext);
  let assetName = req.file.originalname;
  if (isCleanedBg) {
    const target = uniqueCleanedBgUploadPath(req.file.originalname, ext);
    dest = target.filePath;
    assetName = target.fileName;
  }
  fs.renameSync(req.file.path, dest);
  const a = {
    id,
    kind,
    name: assetName,
    path: dest,
    createdAt: Date.now(),
    ...(isCleanedBg ? { isCleanedBackground: true } : {}),
  };
  // Ảnh MẶT SAU tải từ máy: backOf = id ảnh mặt trước (nếu có) -> gắn với ảnh đó và mang theo mã / metadata sản phẩm;
  // isBackView -> không hiện lẫn trong các ô chọn ảnh mặt trước
  const front = req.body.backOf ? db.assets.find((x) => x.id === req.body.backOf) : null;
  if (front || req.body.isBackView === '1' || req.body.isBackView === 'true') {
    a.isBackView = true;
    if (front) {
      a.fromAssetId = front.id;
      if (front.product) a.product = structuredClone(front.product);
    }
  }
  db.assets.unshift(a);
  save();
  res.json({ ...a, url: mediaUrl(dest) });
}));

app.post('/api/assets/import-downloads', wrap(async (req, res) => {
  const kind = String(req.body?.kind || 'bikini-model').trim();
  if (!['model', 'bikini-model', 'product', 'background', 'logo'].includes(kind)) throw new Error('kind không hợp lệ');
  const maxAgeMs = Number(req.body?.maxAgeMs) || 30 * 60 * 1000;
  const found = findLatestDownloadFile({ type: 'image', maxAgeMs, ignoreUsed: true });
  if (!found) {
    throw new Error('Không thấy file ảnh mới nào (.png/.jpg/.webp) trong thư mục Downloads (30 phút gần nhất).');
  }
  const id = newId();
  let ext = path.extname(found.name).toLowerCase();
  if (['.jfif', '.jif', '.jpe'].includes(ext)) ext = '.jpg';
  if (!['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) ext = '.png';
  const dest = path.join(DIRS.assets, id + ext);
  fs.copyFileSync(found.path, dest);
  const a = { id, kind, name: found.name, path: dest, createdAt: Date.now() };
  db.assets.unshift(a);
  save();
  res.json({ ...a, url: mediaUrl(dest) });
}));

app.post('/api/runs/:id/bikini-model', upload.single('file'), wrap(async (req, res) => {
  const run = db.runs.find((r) => r.id === req.params.id);
  if (!run) throw new Error('Không tìm thấy lần chạy');
  if (run.workflow !== 'bikini-concept') throw new Error('Chỉ hỗ trợ đổi ảnh KOL trên quy trình Bikini Concept');

  let asset = null;
  try {
    if (req.file?.path) {
      const id = newId();
      let ext = path.extname(req.file.originalname || req.file.filename).toLowerCase();
      if (['.jfif', '.jif', '.jpe'].includes(ext)) ext = '.jpg';
      if (!['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) ext = '.png';
      const dest = path.join(DIRS.assets, id + ext);
      fs.renameSync(req.file.path, dest);
      asset = {
        id,
        kind: 'bikini-model',
        name: req.file.originalname || `kol-bikini-${id}${ext}`,
        path: dest,
        createdAt: Date.now(),
      };
      db.assets.unshift(asset);
    } else if (req.body?.fromDownloads === true || req.body?.fromDownloads === 'true') {
      const found = findLatestDownloadFile({ type: 'image', maxAgeMs: Number(req.body?.maxAgeMs) || 30 * 60 * 1000, ignoreUsed: true });
      if (!found) {
        throw new Error('Không thấy file ảnh mới nào (.png/.jpg/.webp) trong thư mục Downloads (30 phút gần nhất).');
      }
      const id = newId();
      let ext = path.extname(found.name).toLowerCase();
      if (['.jfif', '.jif', '.jpe'].includes(ext)) ext = '.jpg';
      if (!['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) ext = '.png';
      const dest = path.join(DIRS.assets, id + ext);
      fs.copyFileSync(found.path, dest);
      asset = { id, kind: 'bikini-model', name: found.name, path: dest, createdAt: Date.now() };
      db.assets.unshift(asset);
    } else if (req.body?.assetId) {
      asset = db.assets.find((a) => a.id === req.body.assetId);
      if (!asset) throw new Error('Không tìm thấy ảnh KOL mặc Bikini trong thư viện');
    } else {
      throw new Error('Thiếu ảnh KOL mặc Bikini (chọn file tải lên, lấy từ Downloads, hoặc truyền assetId)');
    }

    const { updatedJobsCount } = updateRunBikiniModel(run, asset);
    res.json({
      ok: true,
      asset: { ...asset, url: mediaUrl(asset.path) },
      updatedJobsCount,
      run: viewRun(run),
    });
  } catch (err) {
    if (req.file?.path) rm(req.file.path);
    throw err;
  }
}));

// Tạo lại ảnh "sạch" từ 1 ảnh trong thư viện (bỏ người/vật thể, chỉ giữ sản phẩm) bằng job sinh ảnh trên Flow.
// Khi job xong, ảnh kết quả được tự lưu thành ảnh mới cùng loại (xem hook bên dưới).
app.post('/api/assets/:id/clean', wrap(async (req, res) => {
  const a = db.assets.find((x) => x.id === req.params.id);
  if (!a) throw new Error('Không tìm thấy ảnh');
  const useChatgpt = req.body?.engine === 'chatgpt' || req.body?.engine === 'chatgpt-manual';
  const prompt = (req.body?.prompt || '').trim() || db.settings.productCleanPrompt || DEFAULT_PRODUCT_CLEAN_PROMPT;
  const job = createJob({
    type: 'image',
    imagePaths: [a.path],
    template: prompt,
    videoLabel: `Ảnh sạch (${useChatgpt ? 'ChatGPT cá nhân' : 'Flow'}) – ${a.name}`,
    meta: {
      cleanOf: a.id,
      kind: a.kind,
      ...(useChatgpt ? { imageEngine: 'chatgpt-manual', chatgptModel: req.body?.chatgptModel || '6.3 Astra', chatgptEffort: req.body?.chatgptEffort || 'Medium' } : {}),
    },
  });
  res.json(viewJob(job));
}));

// Lấy ảnh MỚI NHẤT đã render xong trên Flow về làm ảnh sạch cho ảnh :id (khi tạo ảnh sạch trên Flow bị lỗi,
// hoặc người dùng tự render ảnh sạch bằng tay trong cửa sổ Chrome).
app.post('/api/assets/:id/clean-from-flow', wrap(async (req, res) => {
  const a = db.assets.find((x) => x.id === req.params.id);
  if (!a) throw new Error('Không tìm thấy ảnh');
  const id = newId();
  const dest = path.join(DIRS.assets, `${id}.png`);
  let flowSrc = null;
  const result = await flow.downloadLatestFromFlow(dest, 'image', (src) => { flowSrc = src; }, {
    imageQuality: flow.resolveDownloadImageQuality(),
  });
  if (db.settings.autoCleanGeminiWatermark !== false) {
    await cleanGeminiWatermarkImage(dest, dest).catch(() => {});
  }
  const base = (a.name || 'ảnh').replace(/ \((Flow|Mặt sau Flow)\)( #\d+)?$/, '');
  const n = db.assets.filter((x) => x.fromAssetId === a.id).length + 1;
  const asset = {
    id,
    kind: a.kind || 'product',
    name: `${base} (Flow)${n > 1 ? ` #${n}` : ''}`,
    path: dest,
    createdAt: Date.now(),
    fromAssetId: a.id,
    staging: true,
    isBackView: false,
    flowTitle: result.title || null,
    flowSrc,
    product: a.product ? structuredClone(a.product) : undefined,
  };
  db.assets.unshift(asset);

  // Đánh dấu các job làm sạch liên quan đang chạy hoặc failed thành done
  for (const j of db.jobs.filter((j) => j.meta?.cleanOf === a.id && j.status !== 'done')) {
    j.status = 'done';
    j.outputPath = dest;
    j.thumbPath = dest;
    j.error = null;
    const lastAttempt = j.attempts.at(-1);
    if (lastAttempt && lastAttempt.status !== 'done') {
      lastAttempt.status = 'done';
      lastAttempt.outputPath = dest;
      lastAttempt.thumbPath = dest;
      lastAttempt.flowTitle = result.title;
      lastAttempt.finishedAt = Date.now();
    }
  }

  save();
  res.json({ ...asset, url: mediaUrl(dest) });
}));

// Tạo ảnh mặt sau của trang phục dựa trên ảnh mặt trước bằng Flow
app.post('/api/assets/:id/render-back', wrap(async (req, res) => {
  const a = db.assets.find((x) => x.id === req.params.id);
  if (!a) throw new Error('Không tìm thấy ảnh');
  const prompt = (req.body?.prompt || '').trim() || DEFAULT_BACK_VIEW_PROMPT;
  const job = createJob({
    type: 'image',
    imagePaths: [a.path],
    template: prompt,
    videoLabel: `Mặt sau – ${a.name}`,
    meta: { backOf: a.id, kind: 'product' },
  });
  res.json(viewJob(job));
}));

// AI làm sạch ảnh MẶT SAU :id (ảnh tải từ máy / lấy từ sàn còn dính người, tay, móc…): job ảnh Flow giữ đúng góc mặt sau.
// body.frontId = ảnh mặt trước của món đó (nếu có). Kết quả được hook bên dưới lưu thành ảnh mặt sau mới (isBackView,
// fromAssetId = ảnh mặt trước, hoặc chính ảnh mặt sau gốc khi món không có ảnh mặt trước).
app.post('/api/assets/:id/clean-back', wrap(async (req, res) => {
  const back = db.assets.find((x) => x.id === req.params.id);
  if (!back) throw new Error('Không tìm thấy ảnh mặt sau');
  const front = req.body?.frontId ? db.assets.find((x) => x.id === req.body.frontId) : null;
  const prompt = (req.body?.prompt || '').trim() || DEFAULT_BACK_CLEAN_PROMPT;
  const job = createJob({
    type: 'image',
    imagePaths: [back.path],
    template: prompt,
    videoLabel: `Mặt sau sạch – ${back.name}`,
    meta: { backOf: front?.id || back.id, cleanedBack: back.id, kind: back.kind || 'product' },
  });
  res.json(viewJob(job));
}));

// Lấy ảnh MỚI NHẤT đã render xong trên Flow về làm ảnh mặt sau của ảnh mặt trước :id (khi "Tạo mặt sau" đã xong trên Flow
// nhưng tải về lỗi, hoặc người dùng tự tạo mặt sau bằng tay trong cửa sổ Chrome). Ảnh được lưu như kết quả của render-back.
app.post('/api/assets/:id/back-from-flow', wrap(async (req, res) => {
  const a = db.assets.find((x) => x.id === req.params.id);
  if (!a) throw new Error('Không tìm thấy ảnh mặt trước');
  const id = newId();
  const dest = path.join(DIRS.assets, `${id}.png`);
  let flowSrc = null;
  const result = await flow.downloadLatestFromFlow(dest, 'image', (src) => { flowSrc = src; }, {
    imageQuality: flow.resolveDownloadImageQuality(),
  });
  if (db.settings.autoCleanGeminiWatermark !== false) {
    await cleanGeminiWatermarkImage(dest, dest).catch(() => {});
  }
  const base = a.name.replace(/ \((Flow|Mặt sau Flow)\)( #\d+)?$/, '');
  const n = db.assets.filter((x) => x.fromAssetId === a.id).length + 1;
  const asset = {
    id,
    kind: a.kind || 'product',
    name: `${base} (Mặt sau Flow)${n > 1 ? ` #${n}` : ''}`,
    path: dest,
    createdAt: Date.now(),
    fromAssetId: a.id,
    staging: false,
    isBackView: true,
    flowTitle: result.title || null,
    flowSrc,
    product: a.product ? structuredClone(a.product) : undefined,
  };
  db.assets.unshift(asset);
  save();
  res.json({ ...asset, url: mediaUrl(dest) });
}));

// Phân tích ảnh mặt trước & mặt sau bằng Gemini -> sinh Mô tả sản phẩm & 2 Prompt cho 2 Phân cảnh
app.post('/api/fashion/analyze-and-prompt', wrap(async (req, res) => {
  const { frontAssetId, backAssetId, basePromptScene1, basePromptScene2, caseMode } = req.body || {};
  const isAoDai = caseMode === 'case3'; // TH3 Áo dài: prompt gốc riêng
  if (!frontAssetId) throw new Error('Chưa chọn ảnh trang phục mặt trước');
  if (!backAssetId) throw new Error('Chưa chọn ảnh trang phục mặt sau');

  const frontAsset = db.assets.find((a) => a.id === frontAssetId);
  const backAsset = db.assets.find((a) => a.id === backAssetId);
  if (!frontAsset?.path || !fs.existsSync(frontAsset.path)) throw new Error('File ảnh mặt trước không tồn tại');
  if (!backAsset?.path || !fs.existsSync(backAsset.path)) throw new Error('File ảnh mặt sau không tồn tại');

  const apiKey = db.settings.geminiApiKey || process.env.GEMINI_API_KEY || '';
  if (!apiKey) throw new Error('Chưa cấu hình Gemini API Key trong Cài đặt');
  const model = db.settings.geminiModel || 'gemini-2.5-flash';

  // Bước 1: Phân tích 2 ảnh
  const productData = await analyzeFashionGarment({
    frontPath: frontAsset.path,
    backPath: backAsset.path,
    apiKey,
    model,
  });

  // Bước 2: Chỉ viết lại lời thoại Voice của 2 prompt gốc (phần tiếng Anh giữ nguyên) cho khớp sản phẩm
  const savedPrompts = db.settings?.workflows?.['video-thoi-trang']?.prompts || {};
  const scenePrompts = await generateFashionScenePrompts({
    productData,
    basePromptScene1: (basePromptScene1 || '').trim() || (isAoDai ? savedPrompts.case3_scene1 || DEFAULT_FASHION_AODAI_SCENE1_TEMPLATE : savedPrompts.case2_scene1 || DEFAULT_FASHION_SCENE1_TEMPLATE),
    basePromptScene2: (basePromptScene2 || '').trim() || (isAoDai ? savedPrompts.case3_scene2 || DEFAULT_FASHION_AODAI_SCENE2_TEMPLATE : savedPrompts.case2_scene2 || DEFAULT_FASHION_SCENE2_TEMPLATE),
    apiKey,
    model,
  });

  res.json({
    ok: true,
    productData,
    productDescription: productData.summary || '',
    promptScene1: scenePrompts.promptScene1 || '',
    promptScene2: scenePrompts.promptScene2 || '',
    voices: scenePrompts.voices,
  });
}));

// Cắt một vùng chữ nhật từ ảnh nguồn bằng FFmpeg và lưu thành asset mới
app.post('/api/assets/crop', wrap(async (req, res) => {
  const { assetId, x = 0, y = 0, width, height, name, kind = 'product' } = req.body || {};
  const src = db.assets.find((a) => a.id === assetId);
  if (!src || !fs.existsSync(src.path)) throw new Error('Không tìm thấy ảnh gốc để cắt');
  const w = Math.round(Number(width));
  const h = Math.round(Number(height));
  if (!w || !h || w <= 0 || h <= 0) throw new Error('Kích thước vùng cắt không hợp lệ');

  const id = newId();
  const dest = path.join(DIRS.assets, `${id}.png`);
  await cropImage(src.path, dest, { x, y, width: w, height: h });

  const newAsset = {
    id,
    kind,
    name: name?.trim() || `${src.name} (cắt)`,
    path: dest,
    createdAt: Date.now(),
    fromAssetId: src.id,
  };
  db.assets.unshift(newAsset);
  save();
  res.json({ ...newAsset, url: mediaUrl(dest) });
}));

// Tab Nữ – Chuyển động 5 (đồ bộ): AI tách 1 ảnh đồ bộ (có cả áo và quần / váy) thành ảnh ÁO và ảnh QUẦN hoặc VÁY riêng, cả mặt
// trước lẫn mặt sau (job ảnh Flow, 0 credit). body = { setId: ảnh đồ bộ mặt trước, backId?: ảnh đồ bộ mặt sau, bottomType:
// 'pants' | 'skirt' }. Ảnh kết quả mang asset.split.group = group trả về; giao diện theo dõi để tự điền ô Áo / Quần / Váy.
app.post('/api/workflows/video-thoi-trang-khong-voice/split-set', wrap(async (req, res) => {
  const out = createSplitJobs({ setId: req.body?.setId, backId: req.body?.backId || null, bottomType: req.body?.bottomType });
  res.json({ group: out.group, bottomType: out.bottomType, jobs: out.jobs.map(viewJob) });
}));
settledHooks.push(onSplitJobSettled);

settledHooks.push((job) => {
  if (job.type !== 'image' || job.status !== 'done' || (!job.meta?.cleanOf && !job.meta?.backOf) || !job.outputPath) return;
  const refId = job.meta.cleanOf || job.meta.backOf;
  if (job.meta.assetFrom === job.outputPath) return; // đã lưu rồi
  const src = db.assets.find((x) => x.id === refId);
  const id = newId();
  const dest = path.join(DIRS.assets, id + path.extname(job.outputPath));
  fs.copyFileSync(job.outputPath, dest);
  const isBack = !!job.meta.backOf;
  const base = (src?.name || 'ảnh').replace(/ \((Flow|Mặt sau Flow)\)( #\d+)?$/, '');
  const n = db.assets.filter((x) => x.fromAssetId === refId).length + 1;
  const flowTitle = job.attempts.find((a) => a.outputPath === job.outputPath)?.flowTitle || null;
  const suffix = isBack ? ' (Mặt sau Flow)' : ' (Flow)';
  // product = metadata sản phẩm (tên, giá, link Shopee…) đi theo ảnh gốc -> ảnh làm sạch / mặt sau vẫn xuất Excel được cho DiamondShop
  const product = src?.product ? structuredClone(src.product) : undefined;
  db.assets.unshift({
    id,
    kind: job.meta.kind || 'product',
    name: `${base}${suffix}${n > 1 ? ` #${n}` : ''}`,
    path: dest,
    createdAt: Date.now(),
    fromJobId: job.id,
    fromAssetId: refId,
    staging: isBack ? false : true,
    isBackView: isBack,
    flowTitle,
    product,
  });
  job.meta.assetId = id;
  job.meta.assetFrom = job.outputPath;
  save();
});

// Dùng 1 ảnh nháp (bóc tách / kết quả làm sạch) -> đưa vào thư viện
app.post('/api/assets/:id/use', wrap(async (req, res) => {
  const a = db.assets.find((x) => x.id === req.params.id);
  if (!a) throw new Error('Không tìm thấy ảnh');
  a.staging = false;
  save();
  res.json({ ...a, url: mediaUrl(a.path) });
}));

// ---------- Mã sản phẩm (in lên video thời trang thay "TODAY'S OUTFIT") ----------
// Cấp mã cho ảnh (tự động, dùng lại mã của ảnh gốc nếu là ảnh sạch/cắt/mặt sau) hoặc đổi sang mã gõ tay
app.post('/api/assets/:id/code', wrap(async (req, res) => {
  const a = assignCode(req.params.id, req.body?.code, { gender: req.body?.gender || null });
  res.json({ ...a, url: mediaUrl(a.path) });
}));
app.get('/api/codes', (req, res) => res.json(listCodes()));
// Xuất mọi mã đã dùng ra file .txt (cách nhau dấu ",") để máy khác nhập vào, tránh cấp trùng
app.get('/api/codes/export', (req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="ma-san-pham.txt"');
  res.send(exportText());
});
app.post('/api/codes/import', wrap(async (req, res) => res.json(importText(req.body?.text || ''))));

// Sao chép 1 ảnh sang loại khác (vd. ảnh kết quả "lookbook" -> ảnh model để dùng cho quy trình video)
app.post('/api/assets/:id/copy', wrap(async (req, res) => {
  const a = db.assets.find((x) => x.id === req.params.id);
  if (!a) throw new Error('Không tìm thấy ảnh');
  const kind = req.body?.kind;
  if (!['model', 'product', 'background'].includes(kind)) throw new Error('kind không hợp lệ');
  const id = newId();
  const dest = path.join(DIRS.assets, id + path.extname(a.path));
  fs.copyFileSync(a.path, dest);
  // Giữ metadata sản phẩm (nếu có) để ảnh sao chép vẫn mang tên / giá / link Shopee
  const isCleanedBg = kind === 'background' && isCleanedBackgroundAsset(a);
  const copy = {
    id,
    kind,
    name: a.name,
    path: dest,
    createdAt: Date.now(),
    fromAssetId: a.id,
    flowTitle: a.flowTitle || null,
    product: a.product ? structuredClone(a.product) : undefined,
    ...(isCleanedBg ? { isCleanedBackground: true, cleanedFromAssetId: a.cleanedFromAssetId || null, cleanedFromName: a.cleanedFromName || null } : {}),
  };
  db.assets.unshift(copy);
  save();
  res.json({ ...copy, url: mediaUrl(dest) });
}));

app.delete('/api/assets/:id', (req, res) => {
  const a = db.assets.find((x) => x.id === req.params.id);
  if (a) {
    rm(a.path);
    db.assets = db.assets.filter((x) => x !== a);
    save();
  }
  res.json({ ok: true });
});

// ---------- Dữ liệu & Ảnh sản phẩm từ link sàn TMĐT (Shopee, Lazada, TikTok Shop) ----------
app.post('/api/product/fetch', wrap(async (req, res) => {
  const opts = req.body?.offer === false ? { offer: false } : {};
  res.json(await productScraper.fetchProduct(req.body?.url || '', opts));
}));
// product = kết quả bóc tách (found) của sản phẩm chứa các ảnh -> lưu vào asset.product (tên, giá, mô tả, link, shopId/itemId)
app.post('/api/product/import', wrap(async (req, res) => {
  const { kind = 'product', images = [], staging = false, product = null } = req.body || {};
  if (!['model', 'product', 'background'].includes(kind)) throw new Error('kind không hợp lệ');
  if (!images.length) throw new Error('Chưa chọn ảnh');
  res.json(await productScraper.importImages(kind, images, { staging: !!staging, product }));
}));
// Tương thích ngược với các gọi cũ
app.post('/api/shopee/product', wrap(async (req, res) => res.json(await productScraper.fetchProduct(req.body?.url || ''))));
app.post('/api/shopee/import', wrap(async (req, res) => {
  const { kind = 'product', images = [], product = null } = req.body || {};
  if (!['model', 'product', 'background'].includes(kind)) throw new Error('kind không hợp lệ');
  if (!images.length) throw new Error('Chưa chọn ảnh');
  res.json(await productScraper.importImages(kind, images, { product }));
}));
// Thử cookie affiliate.shopee.vn (Cài đặt → Hoa hồng Shopee → Thử): body { cookie } = chuỗi đang gõ (chưa lưu), trống = cookie đã lưu
app.post('/api/shopee/affiliate/test', wrap(async (req, res) => {
  const cookie = typeof req.body?.cookie === 'string' && req.body.cookie.trim() ? req.body.cookie : db.settings.shopeeAffiliateCookie;
  // itemId (tuỳ chọn) = sản phẩm để thử thay cho item mẫu; link Shopee cũng được (tách itemId)
  const itemId = String(req.body?.itemId || '').match(/\d{6,20}/)?.[0] || undefined;
  res.json({ ...(await testAffiliateCookie(cookie, { itemId })), status: affiliateStatus() });
}));
app.post('/api/shopee/affiliate/show', wrap(async (req, res) => {
  res.json(await showAffiliateBrowser());
}));

// Cầu nối HTTP cục bộ (localhost/127.0.0.1 và tiện ích chrome-extension)
const makeCors = (originRe) => (req, res, next) => {
  const origin = String(req.headers.origin || '');
  if (originRe.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
};
const localCors = makeCors(/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i);
const extCors = makeCors(/^(https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?|chrome-extension:\/\/[a-z0-9_-]+)$/i);

app.options('/api/shopee/affiliate/status', localCors);
app.get('/api/shopee/affiliate/status', localCors, (req, res) => {
  res.json(affiliateStatus());
});

async function handleShopeeOffer(req, res) {
  const input = req.method === 'GET' ? req.query || {} : req.body || {};
  const rawItemId = String(input.item_id ?? input.itemId ?? '').trim();
  const rawUrl = String(input.url ?? '').trim();
  const force = input.force === true || input.force === '1' || input.force === 'true';
  const includeRaw = input.raw === true || input.raw === '1' || input.raw === 'true';

  let itemId = /^\d{1,20}$/.test(rawItemId) ? rawItemId : '';
  if (!itemId && rawUrl) {
    itemId = productScraper.parseProductIds(rawUrl, 'shopee')?.itemId || '';
    if (!itemId) {
      try {
        const { finalUrl } = await productScraper.resolveRedirects(rawUrl);
        itemId = productScraper.parseProductIds(finalUrl, 'shopee')?.itemId || '';
      } catch {}
    }
  }
  if (!itemId) {
    return res.status(400).json({ ok: false, reason: 'error', message: 'Thiếu item_id hoặc không tách được item_id từ url.' });
  }

  const r = await fetchShopeeOffer(itemId, { force });
  if (!r.ok) {
    return res.json({ ok: false, reason: r.reason, message: r.message, status: affiliateStatus() });
  }
  res.json({
    ok: true,
    cached: !!r.cached,
    offer: r.offer,
    commissionRateText: describeRates(r.offer),
    ...(includeRaw ? { raw: r.raw } : {}),
  });
}

app.options('/api/shopee/offer', localCors);
app.get('/api/shopee/offer', localCors, wrap(handleShopeeOffer));
app.post('/api/shopee/offer', localCors, wrap(handleShopeeOffer));
// Lấy (lại) hoa hồng Shopee cho 1 ảnh đã có itemId (metadata kế thừa theo chuỗi ảnh gốc) qua tab affiliate.shopee.vn của
// Chrome Flow; ghi vào asset.product.commission. Trả { ok, commission, commissionRateText, message }
app.post('/api/assets/:id/commission', wrap(async (req, res) => {
  const a = db.assets.find((x) => x.id === req.params.id);
  if (!a) throw new Error('Không tìm thấy ảnh');
  const meta = productMetaOf(a);
  if (!meta?.itemId || (meta.platform && meta.platform !== 'shopee')) throw new Error('Ảnh này không có itemId Shopee (không bóc từ link Shopee) — nhập hoa hồng tay.');
  const c = await productScraper.fetchCommission('shopee', meta.itemId, { offer: (id) => fetchShopeeOffer(id, { force: !!req.body?.force }) });
  if (c.commission == null) return res.json({ ok: false, message: c.commissionNote, commissionRateText: c.commissionRateText });
  const commissionInt = Math.round(Number(c.commission));
  const cleanCommission = Number.isFinite(commissionInt) && commissionInt > 0 ? commissionInt : null;
  a.product = { ...meta, commission: cleanCommission, commissionRateBps: c.commissionRateBps };
  save();
  res.json({ ok: true, commission: cleanCommission, commissionRateBps: c.commissionRateBps, commissionRateText: c.commissionRateText });
}));
// Gợi ý mã sản phẩm từ tên (hoặc tiền tố người dùng gõ) theo sổ mã chung (VAY_01…); taken = các mã đang đặt trên giao diện để không gợi ý trùng
app.get('/api/products/suggest-code', wrap(async (req, res) => {
  const taken = new Set(String(req.query.taken || '').split(',').map((s) => normalizeCode(s)).filter(Boolean));
  const prefix = String(req.query.prefix || '').trim();
  const gender = req.query.gender === 'male' ? 'male' : req.query.gender === 'female' ? 'female' : null;
  res.json({ code: suggestProductCode(String(req.query.title || ''), { taken, prefix, gender }) });
}));

// ---------- Tự động chọn KOL (kol-nu / kol-nam) + Xoay vòng bối cảnh + Gom sản phẩm Shop Shopee ----------
app.get('/api/lookbook/auto-setup', wrap(async (req, res) => {
  const workflowId = String(req.query.workflowId || 'anh-model');
  const count = Number(req.query.count || 5) || 5;
  res.json(getLookbookAutoSetup(workflowId, count));
}));
app.post('/api/lookbook/backgrounds/next', wrap(async (req, res) => {
  const { workflowId = 'anh-model', count = 5, commit = false } = req.body || {};
  res.json(pickNextBackgrounds(String(workflowId), Number(count) || 5, { commit: !!commit }));
}));
app.post('/api/lookbook/backgrounds/reset', wrap(async (req, res) => {
  const { workflowId = 'anh-model', cursor = 0 } = req.body || {};
  res.json(resetBackgroundCursor(String(workflowId), Number(cursor) || 0));
}));
app.post('/api/shop-batch/prepare', wrap(async (req, res) => {
  const { targetBatchId = null, replaceItemIds = null } = req.body || {};
  const targetBatch = targetBatchId ? (db.shopBatches || []).find((b) => b.id === targetBatchId) : null;
  const prep = buildShopBestSellersUrl({
    ...(req.body || {}),
    shopUrl: req.body?.shopUrl || targetBatch?.shopUrl || '',
    keyword: req.body?.keyword ?? targetBatch?.keyword ?? '',
    gender: req.body?.gender || targetBatch?.gender || null,
    slot: req.body?.slot || targetBatch?.targetSlot || '',
  });
  const resolvedPrep = prep.ok
    ? prep
    : targetBatch
      ? buildManualRefillFallback(targetBatch, {
          count: req.body?.count,
          slot: req.body?.slot,
          replaceItemIds,
        })
      : prep;
  if (!resolvedPrep.ok) return res.json(resolvedPrep);
  setPendingShopContext({
    command: resolvedPrep.rawCommand,
    shopUrl: resolvedPrep.shopUrl,
    shopId: resolvedPrep.shopId,
    username: resolvedPrep.username,
    keyword: resolvedPrep.keyword,
    gender: resolvedPrep.gender,
    slot: resolvedPrep.slot,
    count: resolvedPrep.count,
    workflowId: resolvedPrep.workflowId,
    openUrl: resolvedPrep.openUrl,
    ...(targetBatch
      ? {
          targetBatchId: targetBatch.id,
          targetBatchName: targetBatch.shopName || 'Lô hiện tại',
          replaceItemIds: Array.isArray(replaceItemIds) ? replaceItemIds.map((x) => String(x)).filter(Boolean) : [],
        }
      : {}),
  });
  res.json({ ...resolvedPrep, targetBatchId: targetBatch?.id || null });
}));
app.options('/api/shop-batch/clear-context', extCors);
app.post('/api/shop-batch/clear-context', extCors, wrap(async (_req, res) => {
  res.json(clearPendingShopContext());
}));
app.options('/api/shop-batch/context', extCors);
app.get('/api/shop-batch/context', extCors, wrap(async (req, res) => {
  res.json({ ok: true, ...getShopPickerContext() });
}));
app.options('/api/shop-batch/import-items', extCors);
app.post('/api/shop-batch/import-items', extCors, wrap(async (req, res) => {
  res.json(createShopBatchFromItems(req.body || {}));
}));
app.post('/api/shop-batch/import-links', wrap(async (req, res) => {
  res.json(await createShopBatchFromLinks(req.body || {}));
}));
app.options('/api/shop-batch/import-product-images', extCors);
app.post('/api/shop-batch/import-product-images', extCors, wrap(async (req, res) => {
  res.json(updateShopBatchItemImages(req.body || {}));
}));

// ---------- Tiện ích Chrome: Video Studio – ChatGPT Helper (bán tự động trên Chrome cá nhân, 0% Cloudflare) ----------
app.options('/api/chatgpt-helper/tasks', extCors);
app.get('/api/chatgpt-helper/tasks', extCors, wrap(async (_req, res) => {
  const jobs = db.jobs
    .filter((j) => j.status === 'waiting_manual' && j.meta?.videoEngine !== 'muse')
    .filter((j) => !(j.stage === 'tryon' && j.meta?.tryOnKey))
    .slice()
    .sort((a, b) => (a.meta?.outfitIndex ?? 999) - (b.meta?.outfitIndex ?? 999) || (a.createdAt || 0) - (b.createdAt || 0))
    .map((job) => {
      const info = getJobManualInfo(job);
      return {
        id: job.id,
        kind: 'image_job',
        label: job.videoLabel || job.id,
        runId: job.runId || null,
        stage: job.stage || null,
        prompt: info.manualPrompt,
        inputCount: info.inputFiles.length,
        files: info.inputFiles.map((f, idx) => {
          const cleanName = path.basename(f.path).replace(/\.(png|jpe?g|webp|gif)$/i, '');
          const ext = path.extname(f.path) || '.png';
          return {
            index: idx + 1,
            name: `${String(idx + 1).padStart(2, '0')}_${cleanName}${ext}`,
            url: mediaUrl(f.path),
          };
        }),
      };
    });

  const concepts = (db.fbConcepts || [])
    .filter((c) => c.gender === 'bikini' && c.analysisEngine === 'chatgpt-manual:pending')
    .slice()
    .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
    .map((c) => {
      const validPhotos = (c.photos || []).filter((p) => p?.rawPath && fs.existsSync(p.rawPath));
      if (!validPhotos.length) return null;
      return {
        id: c.id,
        kind: 'concept_analysis',
        label: `Phân tích Concept: ${c.title || c.id}`,
        prompt: buildBikiniAnalysisPrompt({
          authorName: c.authorName || '',
          caption: c.caption || '',
          batchIndexes: validPhotos.map((p) => p.index),
          includeConceptMeta: true,
        }),
        inputCount: validPhotos.length,
        files: validPhotos.map((p, idx) => ({
          index: idx + 1,
          name: `${String(p.index || idx + 1).padStart(2, '0')}${path.extname(p.rawPath) || '.jpg'}`,
          url: mediaUrl(p.rawPath),
        })),
      };
    })
    .filter(Boolean);

  const motions = (db.videoMotions || [])
    .filter((m) => m.analysisStatus === 'chatgpt-helper:pending')
    .slice()
    .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
    .map((m) => {
      const validSheets = (m.sheetPaths || []).filter((p) => p && fs.existsSync(p));
      if (!validSheets.length) return null;
      return {
        id: m.id,
        kind: 'video_motion_analysis',
        gender: m.gender,
        label: `Phân tích Chuyển động (${m.gender === 'male' ? 'Nam' : 'Nữ'}): ${m.title || m.id}`,
        prompt: m.analysisPrompt || '',
        inputCount: validSheets.length,
        files: validSheets.map((p, idx) => ({
          index: idx + 1,
          name: `contact_sheet_${String(idx + 1).padStart(2, '0')}.png`,
          url: mediaUrl(p),
        })),
      };
    })
    .filter(Boolean);

  const dancePatches = (db.runs || [])
    .filter((r) => r.dancePatch?.analysisStatus === 'chatgpt-helper:pending')
    .filter((r) => Array.isArray(r.dancePatch?.compareSheetPaths) && r.dancePatch.compareSheetPaths.some((p) => p && fs.existsSync(p)))
    .map((r) => {
      const validSheets = r.dancePatch.compareSheetPaths.filter((p) => p && fs.existsSync(p));
      const srcName = db.sources.find((s) => s.id === r.sourceId)?.name || r.id;
      return {
        id: r.id,
        kind: 'dance_patch_diff',
        label: `So sánh vá nhảy: ${srcName}`,
        prompt: r.dancePatch.analysisPrompt || '',
        inputCount: validSheets.length,
        files: validSheets.map((p, idx) => ({
          index: idx + 1,
          name: `compare_sheet_${String(idx + 1).padStart(2, '0')}.jpg`,
          url: mediaUrl(p),
        })),
      };
    });

  res.json({ ok: true, jobs, concepts, motions, dancePatches, totalPending: jobs.length + concepts.length + motions.length + dancePatches.length });
}));

app.options('/api/chatgpt-helper/jobs/:id/result', extCors);
app.post('/api/chatgpt-helper/jobs/:id/result', extCors, wrap(async (req, res) => {
  const job = db.jobs.find((j) => j.id === req.params.id);
  if (!job) throw new Error('Không tìm thấy job');
  const dataUrl = String(req.body?.dataUrl || '').trim();
  const m = dataUrl.match(/^data:image\/([a-zA-Z0-9.+-]+);base64,(.+)$/s);
  if (!m) throw new Error('Dữ liệu ảnh không hợp lệ (cần data:image/...;base64,...)');
  const subType = m[1].toLowerCase().replace('jpeg', 'jpg');
  const rawExt = ['png', 'jpg', 'webp'].includes(subType) ? `.${subType}` : '.png';
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 500) throw new Error(`Ảnh gửi về quá nhỏ (${buf.length} bytes), có thể bị lỗi.`);

  const rawTmp = path.join(DIRS.tmp, `cgpt-helper-${newId()}${rawExt}`);
  let finalTmp = rawTmp;
  fs.writeFileSync(rawTmp, buf);
  try {
    if (rawExt === '.webp') {
      const pngTmp = rawTmp.replace(/\.webp$/i, '.png');
      try {
        execFileSync('ffmpeg', ['-y', '-i', rawTmp, pngTmp], { stdio: 'ignore', windowsHide: true });
        if (fs.existsSync(pngTmp) && fs.statSync(pngTmp).size >= 500) finalTmp = pngTmp;
      } catch {
        /* giữ nguyên webp nếu ffmpeg không chạy được */
      }
    }
    const updated = await applyManualFileToJob(job, finalTmp, {
      note: String(req.body?.note || '').trim() || `Gửi từ ChatGPT Helper: ${req.body?.filename || 'chatgpt.png'}`,
      source: 'chatgpt-helper',
    });
    res.json({ ok: true, job: viewJob(updated) });
  } finally {
    rm(rawTmp);
    if (finalTmp !== rawTmp) rm(finalTmp);
  }
}));

app.options('/api/chatgpt-helper/concepts/:id/result', extCors);
app.post('/api/chatgpt-helper/concepts/:id/result', extCors, wrap(async (req, res) => {
  const concept = applyManualConceptAnalysis(req.params.id, {
    rawText: req.body?.rawText || '',
    modelLabel: req.body?.modelLabel || '6.3 Astra',
  });
  res.json({ ok: true, concept });
}));

// ---------- Tiện ích Chrome: Video Studio – Muse AI Helper (tracking trực tiếp tab muse.ai cá nhân có VPN Mỹ) ----------
app.options('/api/muse-helper/tasks', extCors);
app.get('/api/muse-helper/tasks', extCors, wrap(async (req, res) => {
  museHelperLastSeen = {
    ts: Date.now(),
    url: String(req.query?.url || '').slice(0, 300),
    autoTrack: req.query?.autoTrack === '1',
    version: String(req.query?.v || '').slice(0, 32),
  };
  const baseUrl = `http://127.0.0.1:${PORT}`;
  const tasks = db.jobs
    .filter((j) => {
      if (j.status !== 'waiting_manual' || j.meta?.videoEngine !== 'muse') return false;
      if (j.runId) {
        const r = db.runs.find((x) => x.id === j.runId);
        if (!r || r.status === 'cancelled' || r.status === 'done') return false;
        const activeIds = Object.values(r.stages?._jobs || {});
        if (activeIds.length > 0 && !activeIds.includes(j.id)) return false;
      }
      return true;
    })
    .slice()
    .sort((a, b) => {
      const aQa = (a.meta?.qaRevision || 0) > 0 ? 1 : 0;
      const bQa = (b.meta?.qaRevision || 0) > 0 ? 1 : 0;
      if (aQa !== bQa) return bQa - aQa;
      if (aQa) return (b.meta?.qaUpdatedAt || 0) - (a.meta?.qaUpdatedAt || 0);
      return (a.createdAt || 0) - (b.createdAt || 0);
    })
    .map((j) => {
      const info = getJobManualInfo(j);
      const imageFiles = info.inputFiles.filter((f) => f.kind === 'image');
      return {
        id: j.id,
        runId: j.runId || null,
        label: j.videoLabel || j.id,
        stage: j.stage || 'video',
        prompt: info.manualPrompt,
        duration: j.meta?.flowDuration || j.meta?.duration || db.settings.flowDuration || '10s',
        aspectRatio: j.meta?.aspectRatio || db.settings.aspectRatio || '9:16',
        attemptCount: (j.attempts || []).length,
        qaRevision: j.meta?.qaRevision || 0,
        createdAt: j.createdAt || 0,
        files: imageFiles.map((f, idx) => ({
          index: idx + 1,
          name: path.basename(f.path),
          label: f.label || path.basename(f.path),
          url: `${baseUrl}/api/muse-helper/jobs/${encodeURIComponent(j.id)}/file/${idx + 1}`,
        })),
      };
    });
  res.json({ ok: true, count: tasks.length, tasks });
}));

app.options('/api/muse-helper/jobs/:id/file/:idx', extCors);
app.get('/api/muse-helper/jobs/:id/file/:idx', extCors, wrap(async (req, res) => {
  const job = db.jobs.find((j) => j.id === req.params.id);
  if (!job) return res.status(404).json({ error: 'Không tìm thấy job' });
  const info = getJobManualInfo(job);
  const imageFiles = info.inputFiles.filter((f) => f.kind === 'image');
  const idx = Number(req.params.idx) - 1;
  const target = imageFiles[idx];
  if (!target || !target.path || !fs.existsSync(target.path)) {
    return res.status(404).json({ error: 'Không tìm thấy file ảnh đầu vào' });
  }
  res.sendFile(path.resolve(target.path));
}));

app.options('/api/muse-helper/jobs/:id/result', extCors);
app.post('/api/muse-helper/jobs/:id/result', extCors, upload.single('file'), wrap(async (req, res) => {
  const job = db.jobs.find((j) => j.id === req.params.id);
  if (!job) {
    if (req.file?.path) rm(req.file.path);
    return res.status(404).json({ error: 'Không tìm thấy job' });
  }
  const note = String(req.body?.note || '').trim() || 'Tự động lấy từ tab Muse AI (Extension)';
  let tmpPath = null;
  let shouldCleanup = false;
  try {
    if (req.file) {
      if (!req.file.size || req.file.size < 512) {
        rm(req.file.path);
        throw new Error(`Video gửi về quá nhỏ (${req.file.size || 0} bytes), có thể bị lỗi.`);
      }
      const origExt = path.extname(req.file.originalname || '').toLowerCase();
      const mime = String(req.file.mimetype || '').toLowerCase();
      let ext = ['.mp4', '.webm', '.mov'].includes(origExt) ? origExt : '';
      if (!ext) {
        if (mime.includes('webm')) ext = '.webm';
        else if (mime.includes('quicktime') || mime.includes('mov')) ext = '.mov';
        else ext = '.mp4';
      }
      if (path.extname(req.file.path).toLowerCase() === ext) {
        tmpPath = req.file.path;
      } else {
        tmpPath = `${req.file.path}${ext}`;
        fs.renameSync(req.file.path, tmpPath);
      }
      shouldCleanup = true;
    } else if (req.body?.dataUrl) {
      const dataUrl = String(req.body.dataUrl || '').trim();
      const m = dataUrl.match(/^data:(?:video|application)\/([a-zA-Z0-9.+-]+);base64,(.+)$/s);
      if (!m) throw new Error('Dữ liệu video không hợp lệ (cần multipart file hoặc data:video/...;base64,...)');
      const rawSub = m[1].toLowerCase();
      const ext = rawSub.includes('webm') ? '.webm' : rawSub.includes('quicktime') || rawSub.includes('mov') ? '.mov' : '.mp4';
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length < 512) throw new Error(`Video gửi về quá nhỏ (${buf.length} bytes), có thể bị lỗi.`);
      tmpPath = path.join(DIRS.tmp, `muse-helper-${newId()}${ext}`);
      fs.writeFileSync(tmpPath, buf);
      shouldCleanup = true;
    } else {
      throw new Error('Thiếu file video (gửi multipart field "file" hoặc JSON "dataUrl").');
    }

    const sizeBytes = fs.existsSync(tmpPath) ? fs.statSync(tmpPath).size : 0;
    let info = null;
    try { info = await probe(tmpPath); } catch {}
    if (info) {
      const check = validateMuseVideoProbe({
        width: info.width,
        height: info.height,
        duration: info.duration,
        sizeBytes,
        aspectRatio: job.meta?.aspectRatio || '9:16',
      });
      if (!check.ok) {
        return res.status(400).json({ error: check.reason });
      }
    }

    const updated = await applyManualFileToJob(job, tmpPath, { note, source: 'muse-helper' });
    res.json({ ok: true, job: viewJob(updated) });
  } finally {
    if (shouldCleanup && tmpPath) rm(tmpPath);
    if (req.file?.path && req.file.path !== tmpPath) rm(req.file.path);
  }
}));

app.options('/api/muse-helper/dom-snapshot', extCors);
app.post('/api/muse-helper/dom-snapshot', extCors, wrap(async (req, res) => {
  fs.mkdirSync(DIRS.tmp, { recursive: true });
  const snapshotPath = path.join(DIRS.tmp, 'muse-dom-snapshot.json');
  const payload = { savedAt: new Date().toISOString(), ...(req.body || {}) };
  fs.writeFileSync(snapshotPath, JSON.stringify(payload, null, 2), 'utf8');
  res.json({ ok: true, path: snapshotPath });
}));

// ---------- Duyệt & QA từng phân cảnh (Antigravity /qv + Duyệt tay trước khi chạy Part 2) ----------
app.get('/api/qa/pending', wrap(async (_req, res) => {
  res.json({ ok: true, items: listPendingPartQa() });
}));

app.post('/api/runs/:id/qa/:partKey/request', wrap(async (req, res) => {
  const run = findRun(req.params.id);
  const out = await requestPartQaReview(run, req.params.partKey, {
    userNote: req.body?.userNote || '',
    stepSec: Number(req.body?.stepSec) || 0.5,
  });
  res.json({ ...out, run: viewRun(run) });
}));

app.get('/api/runs/:id/qa/:partKey/inspect', wrap(async (req, res) => {
  const run = findRun(req.params.id);
  const out = await buildPartQaBundle(run, req.params.partKey, {
    stepSec: Number(req.query?.step) || 0.5,
    force: req.query?.force === '1',
  });
  res.json(out);
}));

app.post('/api/runs/:id/qa/:partKey/retry', wrap(async (req, res) => {
  const run = findRun(req.params.id);
  const out = await applyPartQaRetry(run, req.params.partKey, req.body || {});
  const job = db.jobs.find((j) => j.id === out.jobId);
  res.json({ ...out, run: viewRun(run), job: job ? viewJob(job) : null });
}));

app.post('/api/runs/:id/qa/:partKey/approve', wrap(async (req, res) => {
  const run = findRun(req.params.id);
  const out = await approvePartQa(run, req.params.partKey, req.body || {});
  res.json({ ...out, run: viewRun(run) });
}));

app.options('/api/chatgpt-helper/video-motions/:id/result', extCors);
app.post('/api/chatgpt-helper/video-motions/:id/result', extCors, wrap(async (req, res) => {
  const motion = await applyMotionAnalysisResult(req.params.id, {
    rawText: req.body?.rawText || '',
    modelLabel: req.body?.modelLabel || 'ChatGPT Extension',
  });
  res.json({ ok: true, motion });
}));

function viewDancePatch(run) {
  const dp = run.dancePatch || {};
  const activeMerge = run.stages?.merge?.mergeId ? db.merges.find((m) => m.id === run.stages.merge.mergeId) : null;
  const origMerge = dp.originalMergeId ? db.merges.find((m) => m.id === dp.originalMergeId) : activeMerge;
  const patchedMerge = dp.patchedMergeId ? db.merges.find((m) => m.id === dp.patchedMergeId) : null;
  const renderedMerge = origMerge || activeMerge;
  const gridJobs = (dp.gridJobIds || [])
    .map((jid, idx) => {
      const j = db.jobs.find((x) => x.id === jid);
      return j ? { index: idx, ...viewJob(j) } : null;
    })
    .filter(Boolean);
  return {
    runId: run.id,
    sourceVideoUrl: dp.sourceConcatPath && fs.existsSync(dp.sourceConcatPath) ? mediaUrl(dp.sourceConcatPath) : null,
    renderedVideoUrl: renderedMerge?.outputPath ? mediaUrl(renderedMerge.outputPath) : null,
    originalMergeUrl: origMerge?.outputPath ? mediaUrl(origMerge.outputPath) : null,
    patchedMergeUrl: patchedMerge?.outputPath ? mediaUrl(patchedMerge.outputPath) : null,
    activePatched: Boolean(patchedMerge && activeMerge?.id === patchedMerge.id),
    durationSec: dp.durationSec || renderedMerge?.duration || 0,
    analysisStatus: dp.analysisStatus || 'idle',
    analysisModel: dp.analysisModel || '',
    summaryVi: dp.summaryVi || '',
    compareSheetPaths: (dp.compareSheetPaths || []).filter((p) => p && fs.existsSync(p)),
    compareSheetUrls: (dp.compareSheetPaths || []).filter((p) => p && fs.existsSync(p)).map((p) => mediaUrl(p)),
    badSegments: Array.isArray(dp.badSegments) ? dp.badSegments : [],
    patchPlan: dp.patchPlan
      ? {
          layout: dp.patchPlan.layout,
          fps: dp.patchPlan.fps,
          fadeDur: dp.patchPlan.fadeDur,
          gridCount: dp.patchPlan.grids?.length || 0,
          segmentCount: dp.patchPlan.segmentPlans?.length || 0,
        }
      : null,
    gridJobs,
    allGridsDone: gridJobs.length > 0 && gridJobs.every((j) => j.status === 'done'),
    lastStitchNote: dp.lastStitchNote || '',
  };
}

function applyDancePatchJsonToRun(run, rawText, modelLabel = 'ChatGPT Extension') {
  const dp = (run.dancePatch ||= {});
  const parsed = parseDanceDiffJson(rawText, { durationSec: dp.durationSec || 10 });
  dp.badSegments = parsed.badSegments.map((s, i) => ({ id: `seg-${i}-${Date.now()}`, enabled: true, ...s }));
  dp.summaryVi = parsed.summaryVi;
  dp.analysisStatus = 'done';
  dp.analysisModel = modelLabel;
  dp.updatedAt = Date.now();
  save();
  return viewDancePatch(run);
}

app.options('/api/chatgpt-helper/dance-patches/:id/result', extCors);
app.post('/api/chatgpt-helper/dance-patches/:id/result', extCors, wrap(async (req, res) => {
  const run = findRun(req.params.id);
  const out = applyDancePatchJsonToRun(run, req.body?.rawText || '', req.body?.modelLabel || 'ChatGPT Extension');
  res.json({ ok: true, dancePatch: out });
}));

app.get('/api/runs/:id/dance-patch', wrap(async (req, res) => {
  const run = findRun(req.params.id);
  const dp = (run.dancePatch ||= {});
  const clips = (run.clipIds || []).map((id) => db.clips.find((c) => c.id === id)).filter(Boolean);
  if ((!dp.sourceConcatPath || !fs.existsSync(dp.sourceConcatPath)) && clips.length) {
    const workDir = path.join(DIRS.tmp, `dp-${run.id}`);
    dp.sourceConcatPath = await ensureSourceConcatVideo({ clips, workDir });
    save();
  }
  res.json(viewDancePatch(run));
}));

app.post('/api/runs/:id/dance-patch/analyze', wrap(async (req, res) => {
  const run = findRun(req.params.id);
  const dp = (run.dancePatch ||= {});
  const activeMerge = run.stages?.merge?.mergeId ? db.merges.find((m) => m.id === run.stages.merge.mergeId) : null;
  const origMerge = dp.originalMergeId ? db.merges.find((m) => m.id === dp.originalMergeId) : activeMerge;
  if (!origMerge?.outputPath || !fs.existsSync(origMerge.outputPath)) {
    throw new Error('Chưa có video V2V đã render để so sánh.');
  }
  const clips = (run.clipIds || []).map((id) => db.clips.find((c) => c.id === id)).filter(Boolean);
  if (!clips.length) throw new Error('Không tìm thấy clip video gốc của lần chạy này.');

  const workDir = path.join(DIRS.tmp, `dp-${run.id}`);
  const sourceConcatPath = await ensureSourceConcatVideo({ clips, workDir });
  const { sheetPaths, timestamps, durationSec } = await buildCompareSheets({
    sourceVideoPath: sourceConcatPath,
    renderedVideoPath: origMerge.outputPath,
    workDir,
    stepSec: Number(req.body?.stepSec) || 0.5,
  });

  const mode = req.body?.mode === 'agent' ? 'agent' : 'chatgpt-extension';
  if (!dp.originalMergeId && activeMerge?.id) dp.originalMergeId = activeMerge.id;
  dp.sourceConcatPath = sourceConcatPath;
  dp.compareSheetPaths = sheetPaths;
  dp.compareTimestamps = timestamps;
  dp.durationSec = durationSec;
  dp.analysisPrompt = buildDanceDiffPrompt({ durationSec, sheetCount: sheetPaths.length, timestamps });
  dp.analysisStatus = mode === 'agent' ? 'agent:analyzing' : 'chatgpt-helper:pending';
  dp.updatedAt = Date.now();
  save();
  res.json(viewDancePatch(run));
}));

app.post('/api/runs/:id/dance-patch/zoom', wrap(async (req, res) => {
  const run = findRun(req.params.id);
  const dp = (run.dancePatch ||= {});
  const activeMerge = run.stages?.merge?.mergeId ? db.merges.find((m) => m.id === run.stages.merge.mergeId) : null;
  const origMerge = dp.originalMergeId ? db.merges.find((m) => m.id === dp.originalMergeId) : activeMerge;
  if (!origMerge?.outputPath || !fs.existsSync(origMerge.outputPath)) {
    throw new Error('Chưa có video V2V đã render để phóng to so sánh.');
  }
  const clips = (run.clipIds || []).map((id) => db.clips.find((c) => c.id === id)).filter(Boolean);
  const workDir = path.join(DIRS.tmp, `dp-${run.id}`);
  if (!dp.sourceConcatPath || !fs.existsSync(dp.sourceConcatPath)) {
    dp.sourceConcatPath = await ensureSourceConcatVideo({ clips, workDir });
  }
  const out = await buildZoomCompareSheet({
    sourceVideoPath: dp.sourceConcatPath,
    renderedVideoPath: origMerge.outputPath,
    startSec: Number(req.body?.startSec) || 0,
    endSec: Number(req.body?.endSec) || 1.5,
    workDir,
    stepSec: Number(req.body?.stepSec) || 0.2,
  });
  res.json({ ok: true, ...out, sheetUrl: mediaUrl(out.sheetPath) });
}));

app.post('/api/runs/:id/dance-patch/result', wrap(async (req, res) => {
  const run = findRun(req.params.id);
  const out = applyDancePatchJsonToRun(run, req.body?.rawText || '', req.body?.modelLabel || 'Dán JSON thủ công');
  res.json({ ok: true, dancePatch: out });
}));

app.post('/api/runs/:id/dance-patch/prepare', wrap(async (req, res) => {
  const run = findRun(req.params.id);
  const dp = (run.dancePatch ||= {});
  const activeMerge = run.stages?.merge?.mergeId ? db.merges.find((m) => m.id === run.stages.merge.mergeId) : null;
  const origMerge = dp.originalMergeId ? db.merges.find((m) => m.id === dp.originalMergeId) : activeMerge;
  if (!origMerge?.outputPath || !fs.existsSync(origMerge.outputPath)) {
    throw new Error('Chưa có video V2V đã render.');
  }
  const clips = (run.clipIds || []).map((id) => db.clips.find((c) => c.id === id)).filter(Boolean);
  const workDir = path.join(DIRS.tmp, `dp-${run.id}`);
  if (!dp.sourceConcatPath || !fs.existsSync(dp.sourceConcatPath)) {
    dp.sourceConcatPath = await ensureSourceConcatVideo({ clips, workDir });
  }
  const segments = Array.isArray(req.body?.segments) ? req.body.segments : dp.badSegments;
  const layout = req.body?.layout || '2x2';
  const fps = Number(req.body?.fps) || 10;
  const fadeDur = Number(req.body?.fadeDur) || 0.08;

  const plan = await extractPatchGrids({
    sourceVideoPath: dp.sourceConcatPath,
    renderedVideoPath: origMerge.outputPath,
    segments,
    workDir,
    fps,
    layout,
    fadeDur,
  });

  if (!dp.originalMergeId && activeMerge?.id) dp.originalMergeId = activeMerge.id;
  dp.badSegments = plan.segmentPlans.map((s, i) => ({
    id: `seg-${i}-${Date.now()}`,
    enabled: true,
    startSec: s.startSec,
    endSec: s.endSec,
    reason: s.reason,
  }));
  dp.durationSec = plan.duration;
  dp.patchPlan = plan;

  const productAsset = run.inputs?.product ? db.assets.find((a) => a.id === run.inputs.product) : null;
  const productPath = productAsset?.path && fs.existsSync(productAsset.path) ? productAsset.path : null;
  const tpl = fillDancePatchPrompt(undefined, {
    cols: plan.cols,
    rows: plan.rows,
    count: plan.perGrid,
    hasProduct: Boolean(productPath),
  });

  const gridJobIds = plan.grids.map((g) => {
    const job = createJob({
      type: 'image',
      imagePaths: [g.gridPath, g.preFramePath, ...(productPath ? [productPath] : [])],
      template: tpl,
      prompt: tpl,
      videoLabel: `Vá nhảy lưới ${g.index + 1}/${plan.grids.length} (${g.startSec.toFixed(1)}–${g.endSec.toFixed(1)}s)`,
      runId: run.id,
      stage: 'dance-patch',
      meta: { aspectRatio: plan.aspectRatio, imageQuality: '2K', stage: 'dance-patch-grid', gridIndex: g.index },
    });
    return job.id;
  });

  dp.gridJobIds = gridJobIds;
  dp.updatedAt = Date.now();
  save();
  res.json(viewDancePatch(run));
}));

app.post('/api/runs/:id/dance-patch/stitch', wrap(async (req, res) => {
  const run = findRun(req.params.id);
  const dp = run.dancePatch;
  if (!dp?.patchPlan || !Array.isArray(dp.gridJobIds) || !dp.gridJobIds.length) {
    throw new Error('Chưa có lưới vá nào được tạo.');
  }
  const origMerge = db.merges.find((m) => m.id === (dp.originalMergeId || run.stages?.merge?.mergeId));
  if (!origMerge?.outputPath || !fs.existsSync(origMerge.outputPath)) {
    throw new Error('Không tìm thấy video V2V gốc để vá.');
  }

  const gridImagePathsByIndex = {};
  const gridJobIds = dp.gridJobIds;
  for (let i = 0; i < gridJobIds.length; i++) {
    const j = db.jobs.find((x) => x.id === gridJobIds[i]);
    if (!j || j.status !== 'done' || !j.outputPath || !fs.existsSync(j.outputPath)) {
      throw new Error(`Lưới vá #${i + 1} chưa hoàn thành — chờ hoặc thử lại trước khi ghép.`);
    }
    gridImagePathsByIndex[i] = j.outputPath;
  }

  const workDir = path.join(DIRS.tmp, `dp-${run.id}`);
  const newMergeId = newId();
  const dest = path.join(DIRS.merged, `${newMergeId}.mp4`);
  const smoothMode = req.body?.smoothMode === 'blend' ? 'blend' : 'mci';
  const fadeDur = Number(req.body?.fadeDur) || dp.patchPlan.fadeDur || 0.08;

  const stitched = await stitchPatchedVideo({
    renderedVideoPath: origMerge.outputPath,
    patchPlan: dp.patchPlan,
    gridImagePathsByIndex,
    workDir,
    smoothMode,
    fadeDur,
    dest,
  });

  const thumbPath = path.join(DIRS.merged, `${newMergeId}.jpg`);
  await thumbnail(dest, thumbPath).catch(() => {});

  const srcName = db.sources.find((s) => s.id === run.sourceId)?.name?.replace(/\.[^.]+$/, '') || 'AI Dancing';
  const patchedMerge = {
    id: newMergeId,
    name: `${srcName} – AI Dancing (Đã vá mượt ${stitched.patchedCount} đoạn)`,
    jobIds: gridJobIds,
    audioId: null,
    audioMode: null,
    offset: 0,
    delayMs: 0,
    runId: run.id,
    watermarkMode: 'unblend',
    watermarkRemoved: true,
    keepOriginalAudio: false,
    inputPaths: gridJobIds.map((_, i) => gridImagePathsByIndex[i]),
    status: 'done',
    error: null,
    outputPath: dest,
    thumbPath,
    duration: stitched.duration,
    createdAt: Date.now(),
    finishedAt: Date.now(),
  };
  db.merges.unshift(patchedMerge);
  if (!dp.originalMergeId) dp.originalMergeId = origMerge.id;
  dp.patchedMergeId = newMergeId;
  dp.lastStitchNote = `Đã vá mượt ${stitched.patchedCount} đoạn (${stitched.width}×${stitched.height} · ${stitched.fps}fps · ${smoothMode} · xfade ${fadeDur}s · ${stitched.duration.toFixed(1)}s).`;
  if (run.stages?.merge) run.stages.merge.mergeId = newMergeId;
  dp.updatedAt = Date.now();
  save();
  res.json(viewDancePatch(run));
}));

app.post('/api/runs/:id/dance-patch/restore', wrap(async (req, res) => {
  const run = findRun(req.params.id);
  const dp = run.dancePatch;
  if (!dp) throw new Error('Chưa có dữ liệu vá cho lần chạy này.');
  const usePatched = !!req.body?.usePatched;
  const targetId = usePatched ? dp.patchedMergeId : dp.originalMergeId;
  if (!targetId || !db.merges.some((m) => m.id === targetId)) {
    throw new Error(usePatched ? 'Chưa có bản đã vá.' : 'Không tìm thấy bản V2V gốc.');
  }
  if (run.stages?.merge) {
    run.stages.merge.mergeId = targetId;
    save();
  }
  res.json(viewDancePatch(run));
}));

// ---------- Kho Chuyển Động Video Mẫu (TikTok / Facebook / MP4 local) ----------
app.get('/api/video-motions', wrap(async (req, res) => {
  res.json({ items: listVideoMotions(String(req.query?.gender || '').trim()) });
}));
app.post('/api/video-motions/import', wrap(async (req, res) => {
  const out = await importVideoMotionsBatch({
    urls: Array.isArray(req.body?.urls) ? req.body.urls : (req.body?.url ? [req.body.url] : []),
    rawText: req.body?.rawText || '',
    gender: req.body?.gender === 'male' ? 'male' : 'female',
    analyzer: req.body?.analyzer === 'chatgpt' ? 'chatgpt' : 'antigravity',
  });
  res.json(out);
}));
app.post('/api/video-motions/upload', upload.single('file'), wrap(async (req, res) => {
  if (!req.file) throw new Error('Chưa chọn file video (.mp4 / .mov / .webm)');
  try {
    const motion = await importVideoMotionFromFile({
      tempPath: req.file.path,
      originalName: req.file.originalname || 'video.mp4',
      gender: req.body?.gender === 'male' ? 'male' : 'female',
      sourceUrl: req.body?.sourceUrl || '',
      analyzer: req.body?.analyzer === 'chatgpt' ? 'chatgpt' : 'antigravity',
    });
    res.json({ ok: true, motion });
  } finally {
    rm(req.file.path);
  }
}));
app.post('/api/video-motions/:id/reanalyze', wrap(async (req, res) => {
  res.json({ ok: true, motion: requestReanalyzeMotion(req.params.id) });
}));
app.get('/api/video-motions/:id/muse-preview', wrap(async (req, res) => {
  res.json({ ok: true, ...previewMusePrompt(req.params.id) });
}));
app.post('/api/video-motions/:id/manual-json', wrap(async (req, res) => {
  const motion = await applyMotionAnalysisResult(req.params.id, {
    rawText: req.body?.rawText || '',
    modelLabel: req.body?.modelLabel || 'ChatGPT (dán thủ công)',
  });
  res.json({ ok: true, motion });
}));
app.post('/api/video-motions/:id/recut-bg', wrap(async (req, res) => {
  const motion = await recutMotionBackground(req.params.id, req.body?.sec);
  res.json({ ok: true, motion });
}));
app.patch('/api/video-motions/:id', wrap(async (req, res) => {
  res.json({ ok: true, motion: await updateVideoMotion(req.params.id, req.body || {}) });
}));
app.delete('/api/video-motions/:id', wrap(async (req, res) => {
  res.json(deleteVideoMotion(req.params.id));
}));
app.post('/api/shop-batch/create', wrap(async (req, res) => {
  res.json(await createShopBatch(req.body || {}));
}));
app.get('/api/shop-batch', wrap(async (req, res) => {
  res.json({ batches: db.shopBatches || [], historyCount: (db.shopeeHistory || []).length });
}));
app.patch('/api/shop-batch/:batchId/items/:itemId', wrap(async (req, res) => {
  res.json(updateShopBatchItem(req.params.batchId, req.params.itemId, req.body || {}));
}));
app.post('/api/shop-batch/:batchId/items/:itemId/replace', wrap(async (req, res) => {
  res.json(await replaceShopBatchItem(req.params.batchId, req.params.itemId));
}));
app.delete('/api/shop-batch/:batchId', wrap(async (req, res) => {
  db.shopBatches = (db.shopBatches || []).filter((b) => b.id !== req.params.batchId);
  save();
  res.json({ ok: true });
}));
app.get('/api/shopee/history', wrap(async (req, res) => {
  res.json({ items: listShopeeHistory() });
}));
app.delete('/api/shopee/history/:itemId', wrap(async (req, res) => {
  res.json({ ok: true, items: removeShopeeHistoryItem(req.params.itemId) });
}));

// ---------- Kho Concept Facebook (tách biệt Nam / Nữ) ----------
app.get('/api/fb/status', wrap(async (_req, res) => {
  res.json(await fbBrowserStatus());
}));
app.post('/api/fb/open', wrap(async (req, res) => {
  res.json(await showFbBrowser(req.body?.url));
}));
app.get('/api/fb-concepts', wrap(async (req, res) => {
  res.json({ concepts: listFbConcepts({ gender: req.query.gender || null }) });
}));
app.post('/api/fb-concepts/import', wrap(async (req, res) => {
  res.json(await importFbConcepts(req.body || {}));
}));
app.patch('/api/fb-concepts/:id', wrap(async (req, res) => {
  res.json(updateFbConcept(req.params.id, req.body || {}));
}));
app.post('/api/fb-concepts/:id/reanalyze', wrap(async (req, res) => {
  res.json(await reanalyzeFbConcept(req.params.id, req.body || {}));
}));
app.post('/api/fb-concepts/:id/prepare-manual-analysis', wrap(async (req, res) => {
  res.json(prepareManualConceptAnalysis(req.params.id, req.body || {}));
}));
app.post('/api/fb-concepts/:id/apply-manual-analysis', wrap(async (req, res) => {
  res.json(applyManualConceptAnalysis(req.params.id, req.body || {}));
}));
app.delete('/api/fb-concepts/:id', wrap(async (req, res) => {
  res.json(deleteFbConcept(req.params.id));
}));

// ---------- Job tạo video ----------
// Motion control: 1 job cho mỗi clip được chọn (xử lý hàng loạt)
app.post('/api/jobs/motion', wrap(async (req, res) => {
  const { clipIds = [], modelAssetId, productAssetId, prompt = '', rawPrompt } = req.body;
  if (!clipIds.length) throw new Error('Chọn ít nhất 1 đoạn video');
  if (!modelAssetId && !productAssetId && !prompt) throw new Error('Cần ảnh model, ảnh sản phẩm hoặc prompt');
  const clips = clipIds.map((cid) => db.clips.find((c) => c.id === cid));
  if (clips.includes(undefined)) throw new Error('Có clip không còn tồn tại, tải lại trang');
  const batchId = newId();
  const jobs = clips.map((clip) => {
    return createJob({
      type: 'motion', batchId, videoPath: clip.path, videoLabel: clip.name, prompt, rawPrompt,
      sourceRange: { sourceId: clip.sourceId, start: clip.start, end: clip.end },
      assets: { model: modelAssetId || null, product: productAssetId || null },
    });
  });
  res.json(jobs.map(viewJob));
}));

// Thay bối cảnh: đầu vào là video kết quả của job motion control
app.post('/api/jobs/background', wrap(async (req, res) => {
  const { jobIds = [], backgroundAssetId, prompt = '', rawPrompt } = req.body;
  if (!jobIds.length) throw new Error('Chọn ít nhất 1 video đã tạo');
  if (!backgroundAssetId && !prompt) throw new Error('Cần ảnh bối cảnh hoặc prompt');
  const parents = jobIds.map((jid) => db.jobs.find((j) => j.id === jid));
  if (parents.some((p) => !p?.outputPath)) throw new Error('Có video chưa tạo xong hoặc đã bị xoá');
  const batchId = newId();
  const jobs = parents.map((parent) => {
    return createJob({
      type: 'background', batchId, parentJobId: parent.id, videoPath: parent.outputPath,
      sourceRange: rangeOf(parent),
      videoLabel: parent.videoLabel, prompt, rawPrompt, assets: { background: backgroundAssetId || null },
    });
  });
  res.json(jobs.map(viewJob));
}));

// Nhập video từ máy (nhiều file). clipId (tuỳ chọn) = đoạn gốc tương ứng để khớp âm thanh khi ghép;
// nhiều file + clipId thì file sau ứng với các đoạn kế tiếp của cùng video gốc.
app.post('/api/jobs/import', upload.array('files', 50), wrap(async (req, res) => {
  if (!req.files?.length) throw new Error('Chưa chọn file');
  const first = req.body.clipId ? db.clips.find((c) => c.id === req.body.clipId) : null;
  const siblings = first ? db.clips.filter((c) => c.sourceId === first.sourceId).sort((a, b) => a.start - b.start) : [];
  const startIdx = first ? siblings.indexOf(first) : -1;
  const jobs = [];
  for (const [i, f] of req.files.entries()) {
    const clip = startIdx >= 0 ? siblings[startIdx + i] : null;
    jobs.push(await createImportJob({
      file: f.path,
      name: f.originalname,
      sourceRange: clip ? { sourceId: clip.sourceId, start: clip.start, end: clip.end } : null,
      videoLabel: clip ? `${clip.name} (nhập từ máy)` : f.originalname,
    }));
  }
  res.json(jobs.map(viewJob));
}));

// Gán / bỏ gán đoạn gốc cho 1 video (để chế độ "khớp từng đoạn" khi ghép)
app.patch('/api/jobs/:id/range', wrap(async (req, res) => {
  const job = db.jobs.find((j) => j.id === req.params.id);
  if (!job) throw new Error('Không tìm thấy video');
  const clip = req.body.clipId ? db.clips.find((c) => c.id === req.body.clipId) : null;
  if (req.body.clipId && !clip) throw new Error('Không tìm thấy đoạn gốc');
  job.sourceRange = clip ? { sourceId: clip.sourceId, start: clip.start, end: clip.end } : null;
  if (clip && job.type === 'import') job.videoLabel = `${clip.name} (nhập từ máy)`;
  save();
  res.json(viewJob(job));
}));

app.post('/api/jobs/:id/retry', wrap(async (req, res) => {
  const job = db.jobs.find((j) => j.id === req.params.id);
  if (!job) throw new Error('Không tìm thấy job');
  res.json(viewJob(retryJob(job, req.body || {})));
}));

app.post('/api/jobs/:id/cancel', wrap(async (req, res) => {
  const job = cancelJob(req.params.id, String(req.body?.reason || '').trim() || 'Đã huỷ theo yêu cầu.');
  if (!job) throw new Error('Không tìm thấy job');
  res.json(viewJob(job));
}));

// Tải video mới nhất từ Flow về và gán hoàn thành cho job
app.post('/api/jobs/:id/import-flow', wrap(async (req, res) => {
  const job = db.jobs.find((j) => j.id === req.params.id);
  if (!job) throw new Error('Không tìm thấy job');
  const updated = await applyFlowVideoToJob(job);
  res.json(viewJob(updated));
}));
// Tải ảnh mới nhất từ cửa sổ Chrome ChatGPT về và gán hoàn thành cho job
app.post('/api/jobs/:id/from-chatgpt', wrap(async (req, res) => {
  const job = db.jobs.find((j) => j.id === req.params.id);
  if (!job) throw new Error('Không tìm thấy job');
  const updated = await applyChatgptImageToJob(job);
  res.json(viewJob(updated));
}));

// Mở thư mục tạm chứa ảnh đầu vào đánh số 01..N + file 00_PROMPT_DAN_THANG.txt trong Explorer
app.post('/api/jobs/:id/open-inputs', wrap(async (req, res) => {
  const job = db.jobs.find((j) => j.id === req.params.id);
  if (!job) throw new Error('Không tìm thấy job');
  const prep = prepareManualInputsDir(job);
  const opened = openFolderInExplorer(prep.folder);
  res.json({
    ok: true,
    opened,
    folder: prep.folder,
    files: prep.files.map((f) => path.basename(f)),
    inputCount: prep.inputCount,
    manualPrompt: prep.manualPrompt,
  });
}));

// Nạp trực tiếp file ảnh/video kết quả do người dùng tải hoặc kéo thả vào thẻ job
app.post('/api/jobs/:id/manual-result', upload.single('file'), wrap(async (req, res) => {
  const job = db.jobs.find((j) => j.id === req.params.id);
  if (!job) {
    rm(req.file?.path);
    throw new Error('Không tìm thấy job');
  }
  if (!req.file?.path) throw new Error('Vui lòng chọn hoặc kéo thả 1 file ảnh/video kết quả');
  try {
    const updated = await applyManualFileToJob(job, req.file.path, {
      note: `Nạp thủ công: ${req.file.originalname || path.basename(req.file.path)}`,
      source: 'manual-upload',
    });
    res.json(viewJob(updated));
  } finally {
    rm(req.file.path);
  }
}));

// Tự tìm file ảnh/video mới nhất trong thư mục Downloads (15 phút gần nhất, chưa từng nạp) và gán cho job
app.post('/api/jobs/:id/import-downloads', wrap(async (req, res) => {
  const job = db.jobs.find((j) => j.id === req.params.id);
  if (!job) throw new Error('Không tìm thấy job');
  const found = findLatestDownloadForJob(job, {
    maxAgeMs: Number(req.body?.maxAgeMs) || 15 * 60 * 1000,
  });
  if (!found) {
    const kindLabel = job.type === 'image' ? 'ảnh (.png/.jpg/.webp)' : 'video (.mp4/.mov/.webm)';
    throw new Error(`Không thấy file ${kindLabel} mới nào trong thư mục Downloads (15 phút gần đây) chưa được nạp.`);
  }
  const updated = await applyManualFileToJob(job, found.path, {
    note: `Lấy từ Downloads: ${found.name}`,
    source: 'manual-downloads',
  });
  markDownloadImported(found.fingerprint);
  res.json({
    job: viewJob(updated),
    importedFile: found.name,
  });
}));

// Chọn 1 trong các lần tạo làm kết quả chính của job
app.post('/api/jobs/:id/select', wrap(async (req, res) => {
  const job = db.jobs.find((j) => j.id === req.params.id);
  const a = job?.attempts.find((x) => x.n === Number(req.body.n));
  if (!a?.outputPath) throw new Error('Lần tạo này không có video');
  job.outputPath = a.outputPath;
  job.thumbPath = a.thumbPath;
  save();
  touchJob(job.id); // thuộc quy trình -> làm lại bước sau với kết quả mới chọn
  res.json(viewJob(job));
}));

// Xoá 1 lần tạo; nếu đó là kết quả đang chọn thì chuyển sang lần tạo thành công gần nhất còn lại
app.delete('/api/jobs/:id/attempts/:n', wrap(async (req, res) => {
  const job = db.jobs.find((j) => j.id === req.params.id);
  const a = job?.attempts.find((x) => x.n === Number(req.params.n));
  if (!a) throw new Error('Không tìm thấy lần tạo này');
  if (a.status === 'running') throw new Error('Lần tạo này đang chạy');
  rm(a.outputPath); rm(a.thumbPath);
  job.attempts = job.attempts.filter((x) => x !== a);
  if (job.outputPath === a.outputPath) {
    const keep = job.attempts.filter((x) => x.outputPath).at(-1);
    job.outputPath = keep?.outputPath || null;
    job.thumbPath = keep?.thumbPath || null;
    if (!keep && job.status === 'done') Object.assign(job, { status: 'failed', error: 'Đã xoá hết kết quả — bấm Thử lại để tạo mới.' });
  }
  save();
  touchJob(job.id);
  res.json(viewJob(job));
}));

app.delete('/api/jobs/:id', wrap(async (req, res) => {
  const job = db.jobs.find((j) => j.id === req.params.id);
  if (job?.status === 'running') throw new Error('Job đang chạy, chờ xong rồi xoá');
  if (job) {
    for (const a of job.attempts) { rm(a.outputPath); rm(a.thumbPath); }
    db.jobs = db.jobs.filter((j) => j !== job);
    save();
  }
  res.json({ ok: true });
}));

// Đánh dấu video (job lẻ hoặc video ghép) đã được người dùng tải xuống: lưu thời điểm tải gần nhất + số lần,
// để trang Ghép / Đăng video hiện dấu "đã tải" phân biệt với video chưa tải
const markDownloaded = (item) => {
  item.downloadedAt = Date.now();
  item.downloadCount = (item.downloadCount || 0) + 1;
  save();
  return { ok: true, downloadedAt: item.downloadedAt, downloadCount: item.downloadCount };
};
app.post('/api/jobs/:id/downloaded', wrap(async (req, res) => {
  const job = db.jobs.find((j) => j.id === req.params.id);
  if (!job) throw new Error('Không tìm thấy video');
  res.json(markDownloaded(job));
}));
app.post('/api/merges/:id/downloaded', wrap(async (req, res) => {
  const m = db.merges.find((x) => x.id === req.params.id);
  if (!m) throw new Error('Không tìm thấy video ghép');
  res.json(markDownloaded(m));
}));

// ---------- Ghép video + chèn âm thanh (logic trong merge.js) ----------
app.post('/api/merges', wrap(async (req, res) => {
  const { jobIds = [], audioId = null, audioMode = 'match', offset = 0, name, removeWatermark, watermarkMode, watermarkText, watermarkImageId, keepOriginalAudio = true } = req.body;
  res.json(createMerge({ jobIds, audioId, audioMode, offset, name, removeWatermark, watermarkMode, watermarkText, watermarkImageId, keepOriginalAudio }));
}));

app.post('/api/merges/:id/delogo', wrap(async (req, res) => {
  const m = db.merges.find((x) => x.id === req.params.id);
  if (!m) throw new Error('Không tìm thấy video ghép');
  if (m.status !== 'done' || !fs.existsSync(m.outputPath)) throw new Error('Video chưa ghép xong hoặc file không còn');

  const mode = req.body?.watermarkMode || db.settings.watermarkMode || 'unblend';
  const tmpOut = m.outputPath.replace(/\.mp4$/, '-delogo.mp4');
  let watermarkImagePath = null;
  if (db.settings.watermarkImageId) {
    const asset = db.assets.find((a) => a.id === db.settings.watermarkImageId);
    if (asset?.path && fs.existsSync(asset.path)) watermarkImagePath = asset.path;
  }
  await removeWatermarkVideo(m.outputPath, tmpOut, {
    watermarkMode: mode,
    watermarkText: db.settings.watermarkText || '',
    watermarkImagePath,
    watermarkFontSize: db.settings.watermarkFontSize || 20,
  });
  fs.renameSync(tmpOut, m.outputPath);
  m.watermarkRemoved = mode !== 'off';
  m.watermarkMode = mode;
  m.watermarkCleanedAt = Date.now();
  save();
  res.json({ ok: true, merge: m });
}));

// ---------- Xoá sạch watermark Gemini / Google Flow không làm mờ (Ảnh & Video cũ + Công cụ xoá ảnh lẻ) ----------

app.post('/api/jobs/:id/remove-watermark', wrap(async (req, res) => {
  const job = db.jobs.find((j) => j.id === req.params.id);
  if (!job) throw new Error('Không tìm thấy job');
  if (!job.outputPath || !fs.existsSync(job.outputPath)) throw new Error('Job chưa có file kết quả');

  const isImage = job.type === 'image';
  if (isImage) {
    const result = await cleanGeminiWatermarkImage(job.outputPath, job.outputPath);
    if (result.applied) {
      const thumb = job.thumbPath || job.outputPath.replace(/\.[^.]+$/, '.jpg');
      await imageThumb(job.outputPath, thumb).catch(() => {});
      job.thumbPath = thumb;
      job.watermarkCleanedAt = Date.now();
      if (job.meta?.assetId) {
        const regAsset = db.assets.find((a) => a.id === job.meta.assetId);
        if (regAsset?.path && path.resolve(regAsset.path) !== path.resolve(job.outputPath) && fs.existsSync(job.outputPath)) {
          fs.copyFileSync(job.outputPath, regAsset.path);
        }
      }
      // Nếu job thuộc 1 đợt chạy có ảnh đã in mã sản phẩm -> xoá cache cũ để in lại trên ảnh sạch
      if (job.runId) {
        const run = db.runs.find((r) => r.id === job.runId);
        if (run?.codedOutputs) {
          for (const [k, rec] of Object.entries(run.codedOutputs)) {
            if (rec?.path) rm(rec.path);
            delete run.codedOutputs[k];
          }
          await ensureCodedImages(run).catch(() => {});
        }
        if (run) await syncRunExportFolder(run).catch(() => {});
      }
      save();
    }
    res.json({ ok: true, isImage: true, ...result, job: viewJob(job) });
    return;
  }

  const mode = req.body?.watermarkMode || db.settings.watermarkMode || 'unblend';
  const tmpOut = job.outputPath.replace(/\.[^.]+$/, '-wmclean.mp4');
  let watermarkImagePath = null;
  if (db.settings.watermarkImageId) {
    const asset = db.assets.find((a) => a.id === db.settings.watermarkImageId);
    if (asset?.path && fs.existsSync(asset.path)) watermarkImagePath = asset.path;
  }
  await removeWatermarkVideo(job.outputPath, tmpOut, {
    watermarkMode: mode,
    watermarkText: db.settings.watermarkText || '',
    watermarkImagePath,
    watermarkFontSize: db.settings.watermarkFontSize || 20,
  });
  fs.renameSync(tmpOut, job.outputPath);
  const thumb = job.thumbPath || job.outputPath.replace(/\.[^.]+$/, '.jpg');
  await thumbnail(job.outputPath, thumb).catch(() => {});
  job.watermarkCleanedAt = Date.now();
  save();
  res.json({ ok: true, isImage: false, applied: true, mode, job: viewJob(job) });
}));

// Quét và xoá sạch ngôi sao Gemini hàng loạt cho tất cả ảnh kết quả trong 1 đợt chạy Lookbook / Concept FB cũ
app.post('/api/runs/:id/remove-watermark', wrap(async (req, res) => {
  const run = db.runs.find((r) => r.id === req.params.id);
  if (!run) throw new Error('Không tìm thấy đợt chạy');

  const imageJobs = db.jobs.filter(
    (j) => j.runId === run.id && j.type === 'image' && j.status === 'done' && j.outputPath && fs.existsSync(j.outputPath),
  );
  let cleaned = 0;
  let alreadyClean = 0;
  let failed = 0;
  const details = [];

  for (const job of imageJobs) {
    try {
      const r = await cleanGeminiWatermarkImage(job.outputPath, job.outputPath);
      if (r.applied) {
        cleaned++;
        const thumb = job.thumbPath || job.outputPath.replace(/\.[^.]+$/, '.jpg');
        await imageThumb(job.outputPath, thumb).catch(() => {});
        job.thumbPath = thumb;
        job.watermarkCleanedAt = Date.now();
        if (job.meta?.assetId) {
          const regAsset = db.assets.find((a) => a.id === job.meta.assetId);
          if (regAsset?.path && path.resolve(regAsset.path) !== path.resolve(job.outputPath) && fs.existsSync(job.outputPath)) {
            fs.copyFileSync(job.outputPath, regAsset.path);
          }
        }
      } else {
        alreadyClean++;
      }
      details.push({ jobId: job.id, applied: r.applied, alpha: r.alpha, score: r.score, elapsedMs: r.elapsedMs });
    } catch (e) {
      failed++;
      details.push({ jobId: job.id, applied: false, error: e.message });
    }
  }

  // Nếu có ảnh đã in mã sản phẩm -> làm mới lại trên ảnh vừa xoá sạch logo
  if (cleaned > 0 && run.codedOutputs) {
    for (const [k, rec] of Object.entries(run.codedOutputs)) {
      if (rec?.path) rm(rec.path);
      delete run.codedOutputs[k];
    }
    if (run.products) {
      for (const entry of Object.values(run.products)) {
        if (entry?.coded?.path) rm(entry.coded.path);
        if (entry) entry.coded = null;
      }
    }
    await ensureCodedImages(run).catch(() => {});
  }
  if (cleaned > 0) {
    await syncRunExportFolder(run).catch(() => {});
    save();
  }

  res.json({ ok: true, total: imageJobs.length, cleaned, alreadyClean, failed, details });
}));

// Công cụ độc lập kiểu BeautyPlus: tải lên ảnh Gemini/Flow bất kỳ -> xoá sạch không làm mờ -> trả link Trước/Sau
function pruneOldWatermarkTmpFiles() {
  try {
    const now = Date.now();
    for (const name of fs.readdirSync(DIRS.tmp)) {
      if (!name.startsWith('wm-tool-')) continue;
      const full = path.join(DIRS.tmp, name);
      const st = fs.statSync(full);
      if (now - st.mtimeMs > 2 * 60 * 60 * 1000) fs.unlinkSync(full);
    }
  } catch {}
}

app.post('/api/tools/remove-gemini-watermark', upload.single('file'), wrap(async (req, res) => {
  if (!req.file?.path) throw new Error('Chưa chọn file ảnh để xoá watermark');
  pruneOldWatermarkTmpFiles();
  const id = newId();
  let ext = path.extname(req.file.originalname || req.file.filename || '.png').toLowerCase();
  if (!['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) ext = '.png';

  const beforePath = path.join(DIRS.tmp, `wm-tool-${id}-before${ext}`);
  const afterPath = path.join(DIRS.tmp, `wm-tool-${id}-after${ext}`);
  fs.renameSync(req.file.path, beforePath);

  const result = await cleanGeminiWatermarkImage(beforePath, afterPath, { copyIfClean: true });
  const origBase = path.parse(req.file.originalname || 'image').name;
  res.json({
    ok: true,
    ...result,
    beforeUrl: mediaUrl(beforePath),
    afterUrl: mediaUrl(afterPath),
    downloadName: `${origBase}-clean${ext}`,
  });
}));

app.delete('/api/merges/:id', wrap(async (req, res) => {
  const m = db.merges.find((x) => x.id === req.params.id);
  if (m?.status === 'running') throw new Error('Đang ghép, chờ xong rồi xoá');
  if (m) {
    rm(m.outputPath); rm(m.thumbPath);
    db.merges = db.merges.filter((x) => x !== m);
    save();
  }
  res.json({ ok: true });
}));

// ---------- Quy trình tự động (AI Dancing…) — xem server/workflows ----------
const findRun = (id) => {
  const r = db.runs.find((x) => x.id === id);
  if (!r) throw new Error('Không tìm thấy quy trình');
  return r;
};
app.get('/api/workflows', (req, res) => res.json(listWorkflows()));
app.post('/api/runs', wrap(async (req, res) => {
  const body = req.body || {};
  // Video thời trang: chữ in lên video (thay "TODAY'S OUTFIT") theo options.captionMode —
  // 'code' (mặc định): cần mã sản phẩm, thiếu thì lấy/cấp theo ảnh mặt trước · 'text': cần chữ tuỳ ý · 'none': không chữ
  if (body.workflowId === 'video-thoi-trang') {
    const o = (body.options ||= {});
    o.captionMode = captionModeOf(o);
    const frontId = body.inputs?.outfitFront;
    if (o.captionMode === 'code') {
      let code = normalizeCode(o.productCode || '');
      if (!code && frontId) code = codeOfAsset(frontId) || assignCode(frontId).productCode;
      if (!isValidCode(code)) throw new Error('Chưa có mã sản phẩm hợp lệ để in lên video (dạng LOAI_SO, vd. VAY_01)');
      if (frontId && codeOfAsset(frontId) !== code) assignCode(frontId, code); // người dùng sửa mã trong ô -> lưu lên ảnh
      o.productCode = code;
    } else {
      // Không in mã: chỉ giữ mã sẵn có của ảnh để đặt tên video, không cấp mã mới
      o.productCode = (frontId && codeOfAsset(frontId)) || null;
      if (o.captionMode === 'text') {
        o.captionText = cleanCaptionText(o.captionText);
        if (!o.captionText) throw new Error('Chưa nhập chữ để in lên video (ô "Chữ trên video")');
      }
    }
  }
  res.json(viewRun(createRun(body)));
}));
app.post('/api/runs/:id/resume', wrap(async (req, res) => res.json(viewRun(resumeRun(findRun(req.params.id))))));
app.post('/api/runs/:id/cancel', wrap(async (req, res) => res.json(viewRun(cancelRun(findRun(req.params.id))))));
app.post('/api/runs/:id/resync-audio', wrap(async (req, res) => {
  const run = findRun(req.params.id);
  res.json(viewRun(resyncRunAudio(run, req.body?.syncOffsetMs ?? 0)));
}));
app.post('/api/runs/:id/sync-motion', wrap(async (req, res) => {
  const result = await syncRunMotion(findRun(req.params.id));
  res.json({ ok: true, rebuiltStages: result.rebuiltStages, run: viewRun(result.run) });
}));
// Thay video motion của đoạn clipId (và các đoạn kế tiếp nếu nhiều file) bằng video nhập từ máy
app.post('/api/runs/:id/replace', upload.array('files', 50), wrap(async (req, res) => {
  if (!req.files?.length) throw new Error('Chưa chọn file');
  const run = findRun(req.params.id);
  const replaced = await replaceClipVideos(run, req.body.clipId, req.files);
  res.json({ replaced, run: viewRun(run) });
}));

// Tải video mới nhất từ Google Flow về cho quy trình (để tiếp tục bước tiếp theo)
app.post('/api/runs/:id/import-flow', wrap(async (req, res) => {
  const run = findRun(req.params.id);
  const result = await importFlowVideoToRun(run, req.body || {});
  res.json({ ok: true, run: viewRun(result.run), job: result.job ? viewJob(result.job) : null });
}));

// Tải video mới nhất từ Google Flow về máy chủ (thủ công)
app.post('/api/flow/latest-video', wrap(async (req, res) => {
  const id = newId();
  const dest = path.join(DIRS.outputs, `flow-manual-${id}.mp4`);
  const result = await flow.downloadLatestVideoFromFlow(dest);
  const thumb = dest.replace(/\.[^.]+$/, '.jpg');
  await thumbnail(dest, thumb).catch(() => {});
  res.json({
    id,
    url: mediaUrl(dest),
    thumbUrl: mediaUrl(thumb),
    path: dest,
    title: result.title,
  });
}));

app.delete('/api/runs/:id', wrap(async (req, res) => {
  deleteRun(findRun(req.params.id), { withJobs: req.query.withJobs !== '0' });
  res.json({ ok: true });
}));

// ---------- Mã sản phẩm trên ảnh kết quả & Excel cho DiamondShop — Ảnh model mặc đồ (server/productExport.js) ----------
const findProductRun = (id) => {
  const run = findRun(id);
  if (!runHasProducts(run)) throw new Error('Quy trình này không có bảng Mã & sản phẩm');
  return run;
};
// Dòng sản phẩm từng ảnh trang phục + kích thước ảnh kết quả (để trình duyệt vẽ PNG khung mã đúng độ phân giải)
app.get('/api/runs/:id/products', wrap(async (req, res) => {
  const run = findProductRun(req.params.id);
  const dfltLogo = defaultBrandLogoPrefs();
  const gender = (run.workflow === 'anh-model-nam' || run.workflow === 'fb-concept-nam' || run.workflow === 'anh-ngoai-nam') ? 'male' : 'female';
  res.json({
    mode: productInputsOf(run.workflow).mode,
    rows: buildProductRows(run),
    frame: await frameSizeOf(run),
    products: run.products || {},
    badgePrefs: badgePrefsOf(run),
    brandLogoDefaultSaved: !!db.settings.lookbookBrandLogo,
    brandLogoDefaults: dfltLogo,
    codeIndex: getCodeIndex({ gender }),
  });
}));
// Lưu mã / tên / giá / mô tả / ảnh chính / khung mã / logo thương hiệu -> mã, vị trí hoặc logo đổi so với ảnh đã in thì in lại
// (anh-model.js stage 'badge'); remerge = true khi có bước phải làm lại
app.put('/api/runs/:id/products', wrap(async (req, res) => {
  const run = findProductRun(req.params.id);
  const gender = (run.workflow === 'anh-model-nam' || run.workflow === 'fb-concept-nam' || run.workflow === 'anh-ngoai-nam') ? 'male' : 'female';
  const rows = saveRunProducts(run, req.body?.products, {
    badgePrefs: req.body?.badgePrefs || null,
    saveBrandLogoDefault: !!req.body?.saveBrandLogoDefault,
  });
  const remerge = resyncRun(run);
  res.json({
    rows,
    remerge,
    badgePrefs: badgePrefsOf(run),
    brandLogoDefaultSaved: !!db.settings.lookbookBrandLogo,
    run: viewRun(run),
    codeIndex: getCodeIndex({ gender }),
  });
}));
// Excel theo hợp đồng DiamondShop; body { products } (tuỳ chọn) = dữ liệu đang sửa trên giao diện để xuất thử mà chưa lưu
app.post('/api/runs/:id/products.xlsx', wrap(async (req, res) => {
  const run = findProductRun(req.params.id);
  const override = req.body?.products && typeof req.body.products === 'object' ? req.body.products : null;
  const rows = buildProductRows(run, { override });
  // baseUrl theo request để link "Ảnh" trong Excel mở được ảnh render trên máy này
  const wb = await buildWorkbook(rows, { baseUrl: `${req.protocol}://${req.get('host')}` });
  res.attachment(exportFilename(run));
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  await wb.xlsx.write(res);
  res.end();
}));

// ---------- Gom bài TikTok Photo Mode (mặc định 5 slide/bài): Tải ZIP & Đăng Zernio Photo Carousel ----------
function runDoneOutputs(run, { useCoded = true } = {}) {
  const jobsMap = run.stages?._jobs || {};
  const codedMap = Object.fromEntries(codedImagesOf(run).map((c) => [c.outfitKey, c]));
  return Object.entries(jobsMap)
    .filter(([k]) => k.startsWith('render:'))
    .map(([key, jid]) => ({ key, job: db.jobs.find((j) => j.id === jid) }))
    .filter((x) => x.job?.status === 'done' && x.job.outputPath && fs.existsSync(x.job.outputPath))
    .sort((a, b) => (a.job.meta?.outfitIndex ?? 0) - (b.job.meta?.outfitIndex ?? 0) || a.key.localeCompare(b.key, undefined, { numeric: true }))
    .map(({ key, job }) => {
      const outfitId = job.meta?.outfitId;
      const coded = outfitId ? codedMap[outfitId] : null;
      const codedPath = useCoded && coded?.current?.path && fs.existsSync(coded.current.path) ? coded.current.path : null;
      return {
        key,
        outfitId,
        codes: coded?.codes || [],
        filePath: codedPath || job.outputPath,
        label: job.videoLabel || outfitId || 'slide',
      };
    });
}

// ---------- Nạp trực tiếp ảnh ngoài (ChatGPT / máy tính) -> tạo bộ ảnh 0s không qua Flow để gắn mã & xuất Excel ----------

function safeImageExt(originalname, fallbackPath) {
  let ext = path.extname(originalname || fallbackPath || '.png').toLowerCase();
  if (['.jfif', '.jif', '.jpe'].includes(ext)) ext = '.jpg';
  if (!['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) ext = '.png';
  return ext;
}

async function appendExternalFilesToRun(run, files, { linkedProductAssetId = null, isMale = false } = {}) {
  const slotKey = isMale ? 'set' : 'dress';
  const linkedAsset = linkedProductAssetId
    ? db.assets.find((a) => a.id === linkedProductAssetId && fs.existsSync(a.path))
    : null;

  run.inputs ||= {};
  run.inputs.modelOutfits = Array.isArray(run.inputs.modelOutfits) ? run.inputs.modelOutfits : [];
  run.stages ||= {};
  run.stages._jobs ||= {};

  const startPos = run.inputs.modelOutfits.length;
  const createdOutfits = [];

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (!f?.path || !fs.existsSync(f.path)) continue;
    const pos = startPos + createdOutfits.length;
    const ext = safeImageExt(f.originalname, f.path);
    const cleanTitle = path.parse(f.originalname || `Anh-${pos + 1}`).name.trim() || `Ảnh #${pos + 1}`;

    const jobId = newId();
    const outFile = path.join(DIRS.outputs, `image-${jobId}-v1${ext}`);
    fs.mkdirSync(DIRS.outputs, { recursive: true });
    fs.renameSync(f.path, outFile);

    const thumbFile = outFile.replace(/\.[^.]+$/, '.jpg');
    await imageThumb(outFile, thumbFile).catch(() => {});

    let productAssetId = linkedAsset?.id || null;
    if (!productAssetId) {
      const assetId = newId();
      const assetFile = path.join(DIRS.assets, `${assetId}${ext}`);
      fs.copyFileSync(outFile, assetFile);
      db.assets.unshift({
        id: assetId,
        kind: 'product',
        name: cleanTitle,
        path: assetFile,
        staging: true,
        externalImport: true,
        createdAt: Date.now(),
      });
      productAssetId = assetId;
    }

    const outfitId = `ext_${pos + 1}_${newId().slice(0, 4)}`;
    const now = Date.now();
    const job = {
      id: jobId,
      type: 'image',
      batchId: null,
      runId: run.id,
      stage: 'render',
      parentJobId: null,
      sourceRange: null,
      videoPath: null,
      videoLabel: linkedAsset ? `${linkedAsset.name} (#${pos + 1})` : cleanTitle,
      assets: {},
      imagePaths: null,
      template: null,
      meta: { outfitId, outfitIndex: pos, externalImport: true },
      prompt: '',
      rawPrompt: false,
      status: 'done',
      error: null,
      attempts: [{
        n: 1,
        status: 'done',
        engine: 'external-import',
        outputPath: outFile,
        thumbPath: fs.existsSync(thumbFile) ? thumbFile : outFile,
        startedAt: now,
        finishedAt: now,
        note: `Tải ảnh từ máy: ${f.originalname || cleanTitle}`,
      }],
      outputPath: outFile,
      thumbPath: fs.existsSync(thumbFile) ? thumbFile : outFile,
      createdAt: now,
    };
    db.jobs.unshift(job);

    const outfit = { id: outfitId, items: { [slotKey]: productAssetId }, style: '' };
    run.inputs.modelOutfits.push(outfit);
    run.stages._jobs[`render:${pos}:${outfitId}`] = jobId;
    createdOutfits.push(outfit);
  }

  return createdOutfits;
}

app.post('/api/workflows/external-images/create', upload.array('files', 50), wrap(async (req, res) => {
  const files = req.files || [];
  if (!files.length) throw new Error('Chưa chọn ảnh nào để tải lên');
  const isMale = String(req.body?.gender || '').toLowerCase() === 'male';
  const workflowId = isMale ? 'anh-ngoai-nam' : 'anh-ngoai-nu';
  const name = String(req.body?.name || '').trim().slice(0, 120);
  const linkedProductAssetId = String(req.body?.linkedProductAssetId || '').trim() || null;
  const defaultNoCode = req.body?.defaultNoCode !== '0' && req.body?.defaultNoCode !== 'false';

  const now = Date.now();
  const run = {
    id: newId(),
    workflow: workflowId,
    name: name || `Bộ ảnh ngoài (${files.length} ảnh)`,
    sourceId: null,
    clipIds: [],
    inputs: { modelOutfits: [] },
    clipInputs: {},
    options: {},
    prompts: {},
    status: 'done',
    stage: null,
    error: null,
    stages: {
      render: { status: 'done' },
      badge: { status: 'skipped' },
      _jobs: {},
    },
    products: {},
    codedOutputs: {},
    createdAt: now,
    finishedAt: now,
  };
  run.badgePrefs = {
    ...badgePrefsOf(run),
    showCode: !defaultNoCode,
  };

  try {
    const added = await appendExternalFilesToRun(run, files, { linkedProductAssetId, isMale });
    if (!added.length) throw new Error('Không nạp được file ảnh hợp lệ nào');
  } catch (e) {
    for (const f of files) {
      if (f?.path && fs.existsSync(f.path)) rm(f.path);
    }
    throw e;
  }

  db.runs.unshift(run);
  save();
  await syncRunExportFolder(run, { useCoded: true }).catch(() => {});
  res.json({ ok: true, runId: run.id, count: run.inputs.modelOutfits.length, run: viewRun(run) });
}));

app.post('/api/runs/:id/external-images/add', upload.array('files', 50), wrap(async (req, res) => {
  const run = findRun(req.params.id);
  if (run.workflow !== 'anh-ngoai-nu' && run.workflow !== 'anh-ngoai-nam') {
    throw new Error('Chỉ hỗ trợ thêm ảnh trực tiếp cho bộ "Ảnh ngoài & Excel"');
  }
  const files = req.files || [];
  if (!files.length) throw new Error('Chưa chọn ảnh nào để thêm');
  const isMale = run.workflow === 'anh-ngoai-nam';
  const linkedProductAssetId = String(req.body?.linkedProductAssetId || '').trim() || null;

  const added = await appendExternalFilesToRun(run, files, { linkedProductAssetId, isMale });
  save();
  await syncRunExportFolder(run, { useCoded: true }).catch(() => {});
  res.json({ ok: true, added: added.length, run: viewRun(run) });
}));

// Tạo / cập nhật thư mục ảnh đăng (.jpg 01..N) riêng cho đợt chạy / concept này
app.post('/api/runs/:id/export-folder', wrap(async (req, res) => {
  const run = findRun(req.params.id);
  const useCoded = req.body?.coded !== false;
  const format = req.body?.format === 'png' ? 'png' : 'jpg';
  const info = await syncRunExportFolder(run, { useCoded, format });
  res.json({ ok: true, ...info });
}));

// Đồng bộ ảnh mới nhất vào thư mục của đợt chạy / concept và mở ngay trong Windows Explorer
app.post('/api/runs/:id/open-export-folder', wrap(async (req, res) => {
  const run = findRun(req.params.id);
  const useCoded = req.body?.coded !== false;
  const format = req.body?.format === 'png' ? 'png' : 'jpg';
  const info = await syncRunExportFolder(run, { useCoded, format });
  if (!info.count) throw new Error('Chưa có ảnh kết quả nào hoàn thành để mở thư mục');
  openFolderInExplorer(info.dirPath);
  res.json({ ok: true, ...info });
}));

app.get('/api/runs/:id/tiktok-zip', wrap(async (req, res) => {
  const run = findRun(req.params.id);
  const perPost = Math.max(1, Math.min(35, Number(req.query.perPost) || 5));
  const useCoded = req.query.coded !== '0';
  const asJpg = req.query.format !== 'png';
  const postIndex = req.query.postIndex !== undefined && req.query.postIndex !== 'all' ? Number(req.query.postIndex) : null;

  const done = runDoneOutputs(run, { useCoded });
  if (!done.length) throw new Error('Chưa có ảnh kết quả nào hoàn thành để đóng gói ZIP');

  const chunks = [];
  for (let i = 0; i < done.length; i += perPost) chunks.push(done.slice(i, i + perPost));
  const selectedChunks = postIndex != null && Number.isFinite(postIndex)
    ? (chunks[postIndex] ? [[postIndex, chunks[postIndex]]] : [])
    : chunks.map((c, idx) => [idx, c]);
  if (!selectedChunks.length) throw new Error('Không tìm thấy cụm bài TikTok được chọn');

  const entries = [];
  for (const [idx, items] of selectedChunks) {
    const folder = `Bai-${String(idx + 1).padStart(2, '0')}`;
    for (let s = 0; s < items.length; s++) {
      const it = items[s];
      const src = asJpg ? await zernio.ensureTikTokJpeg(it.filePath) : it.filePath;
      const ext = path.extname(src).toLowerCase() || (asJpg ? '.jpg' : '.png');
      const codeTag = (it.codes.length ? it.codes.join('_') : it.outfitId || `bo_${s + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
      const slideName = `${String(s + 1).padStart(2, '0')}-${codeTag}${ext}`;
      entries.push({ name: `${folder}/${slideName}`, data: fs.readFileSync(src) });
    }
  }
  const zipBuf = createZipBuffer(entries);
  const suffix = postIndex != null && Number.isFinite(postIndex) ? `-bai-${postIndex + 1}` : '';
  res.set('Content-Type', 'application/zip');
  res.set('Content-Disposition', `attachment; filename="tiktok-slides-${run.id}${suffix}.zip"`);
  res.send(zipBuf);
}));

app.post('/api/runs/:id/publish-tiktok-slides', wrap(async (req, res) => {
  const run = findRun(req.params.id);
  const {
    posts = [],
    useCoded = true,
    zernioAccounts = [],
    timezone = 'Asia/Ho_Chi_Minh',
    tiktokSettings = null,
  } = req.body || {};
  if (!db.settings.zernioApiKey?.trim()) throw new Error('Chưa nhập Zernio API Key trong Cài đặt');
  if (!Array.isArray(zernioAccounts) || !zernioAccounts.length) throw new Error('Chưa chọn tài khoản Zernio để đăng');
  if (!Array.isArray(posts) || !posts.length) throw new Error('Chưa chọn bài TikTok Slide nào để đăng');

  const all = Object.fromEntries(runDoneOutputs(run, { useCoded }).map((o) => [o.key, o]));
  const created = [];
  for (let i = 0; i < posts.length; i++) {
    const p = posts[i];
    const keys = Array.isArray(p.outputKeys) ? p.outputKeys : [];
    const slides = keys.map((k) => all[k]).filter(Boolean);
    if (slides.length < 2) throw new Error(`Bài ${i + 1} cần ít nhất 2 ảnh đã render để đăng TikTok Photo Carousel`);
    if (slides.length > 35) throw new Error(`Bài ${i + 1} vượt quá tối đa 35 ảnh/bài của TikTok`);
    const imagePaths = slides.map((s) => s.filePath);
    const post = {
      id: newId(),
      runId: run.id,
      mediaType: 'photo_carousel',
      imagePaths,
      slideCount: imagePaths.length,
      filePath: imagePaths[0],
      videoLabel: p.title || `TikTok Photo Slide #${i + 1} (${imagePaths.length} ảnh)`,
      provider: 'zernio',
      platform: zernioAccounts.map((a) => a.platform).join(', '),
      zernioAccounts,
      caption: p.caption || '',
      title: p.title || '',
      tiktokSettings: tiktokSettings || { draft: true, autoAddMusic: true },
      scheduledFor: p.scheduledFor || null,
      timezone: timezone || 'Asia/Ho_Chi_Minh',
      status: 'queued',
      createdAt: Date.now(),
    };
    db.posts.unshift(post);
    created.push(post);
  }
  save();
  runZernioPosts(created);
  res.json(created);
}));

// ---------- Zernio API ----------
app.get('/api/zernio/accounts', wrap(async (req, res) => {
  const apiKey = req.query.apiKey || db.settings.zernioApiKey;
  if (!apiKey?.trim()) throw new Error('Chưa cấu hình Zernio API Key');
  const accounts = await zernio.getAccounts(apiKey);
  res.json({ accounts });
}));

app.post('/api/posts/sync-zernio', wrap(async (req, res) => {
  const apiKey = db.settings.zernioApiKey;
  if (!apiKey?.trim()) throw new Error('Chưa cấu hình Zernio API Key');
  const pendingPosts = db.posts.filter((p) => p.provider === 'zernio' && (p.status === 'scheduled' || p.status === 'queued') && p.zernioPostId);
  const updated = [];
  for (const p of pendingPosts) {
    try {
      const zPost = await zernio.getPost(apiKey, p.zernioPostId);
      if (zPost) {
        if (zPost.status === 'published') {
          p.status = 'done';
          p.finishedAt = Date.now();
          const pubUrl = zPost.platforms?.find((pl) => pl.platformPostUrl)?.platformPostUrl;
          if (pubUrl) p.result = { ...(p.result || {}), url: pubUrl };
          updated.push(p);
        } else if (zPost.status === 'failed') {
          p.status = 'failed';
          p.error = zPost.error || 'Đăng bài thất bại trên Zernio';
          p.finishedAt = Date.now();
          updated.push(p);
        }
      }
    } catch (e) {
      console.warn('Lỗi đồng bộ bài đăng Zernio:', p.zernioPostId, e.message);
    }
  }
  if (updated.length) save();
  res.json({ updatedCount: updated.length, posts: db.posts });
}));

// ---------- Đăng mạng xã hội ----------
app.post('/api/posts', wrap(async (req, res) => {
  const {
    jobIds = [],
    platforms = [],
    caption = '',
    title = '',
    useZernio = false,
    zernioAccounts = [],
    scheduledFor = null,
    timezone = 'Asia/Ho_Chi_Minh',
    tiktokShop = null,
    tiktokSettings = null,
  } = req.body;
  const { mergeIds = [] } = req.body;

  // Xử lý caption kèm link affiliate TikTok Shop nếu bật
  let finalCaption = caption || '';
  if (tiktokShop?.enabled && tiktokShop?.link?.trim() && tiktokShop?.autoAppendCaption !== false) {
    const cta = (tiktokShop.cta || '🛒 Xem ngay sản phẩm trong giỏ hàng hoặc tại:').trim();
    const link = tiktokShop.link.trim();
    if (!finalCaption.includes(link)) {
      finalCaption = finalCaption.trim() ? `${finalCaption.trim()}\n\n${cta} ${link}` : `${cta} ${link}`;
    }
  }

  // Cấu hình tiktokSettings
  let effectiveTiktokSettings = tiktokSettings || null;
  if (tiktokShop?.enabled) {
    effectiveTiktokSettings = {
      ...(effectiveTiktokSettings || {}),
      draft: tiktokShop.postMode === 'draft',
      commercialContentType: tiktokShop.commercialType || 'brand_organic',
      isBrandOrganicPost: true,
      brand_organic_toggle: true,
    };
  }

  // Đăng hoặc lên lịch qua Zernio
  if (useZernio || zernioAccounts.length > 0) {
    if (!db.settings.zernioApiKey) throw new Error('Chưa nhập Zernio API Key trong Cài đặt');
    if (!zernioAccounts.length) throw new Error('Chưa chọn tài khoản mạng xã hội Zernio');
    const videos = [
      ...jobIds.map((id) => db.jobs.find((j) => j.id === id)).map((j) => j && { label: j.videoLabel, file: j.outputPath, jobId: j.id }),
      ...mergeIds.map((id) => db.merges.find((m) => m.id === id)).map((m) => m && m.status === 'done' && { label: m.name, file: m.outputPath, mergeId: m.id }),
    ];
    if (!videos.length) throw new Error('Chưa chọn video để đăng');
    if (videos.some((v) => !v?.file)) throw new Error('Có video chưa xong hoặc đã bị xoá');

    const created = [];
    for (const v of videos) {
      const post = {
        id: newId(),
        jobId: v.jobId || null,
        mergeId: v.mergeId || null,
        filePath: v.file,
        videoLabel: v.label,
        provider: 'zernio',
        platform: zernioAccounts.map((a) => a.platform).join(', '),
        zernioAccounts,
        caption: finalCaption,
        title,
        tiktokShop: tiktokShop?.enabled ? tiktokShop : null,
        tiktokSettings: effectiveTiktokSettings,
        scheduledFor: scheduledFor || null,
        timezone: timezone || 'Asia/Ho_Chi_Minh',
        status: 'queued',
        createdAt: Date.now(),
      };
      db.posts.unshift(post);
      created.push(post);
    }
    save();
    runZernioPosts(created);
    return res.json(created);
  }

  // Đăng trực tiếp qua developer token cá nhân (cũ)
  if (!(jobIds.length + mergeIds.length) || !platforms.length) throw new Error('Chọn video và nền tảng');
  const videos = [
    ...jobIds.map((id) => db.jobs.find((j) => j.id === id)).map((j) => j && { label: j.videoLabel, file: j.outputPath, jobId: j.id }),
    ...mergeIds.map((id) => db.merges.find((m) => m.id === id)).map((m) => m && m.status === 'done' && { label: m.name, file: m.outputPath, mergeId: m.id }),
  ];
  if (videos.some((v) => !v?.file)) throw new Error('Có video chưa xong hoặc đã bị xoá');
  const created = [];
  for (const v of videos) {
    for (const platform of platforms) {
      const post = {
        id: newId(), jobId: v.jobId || null, mergeId: v.mergeId || null, filePath: v.file, videoLabel: v.label,
        platform, caption: finalCaption, title, tiktokShop: tiktokShop?.enabled ? tiktokShop : null, tiktokSettings: effectiveTiktokSettings, status: 'queued', createdAt: Date.now(),
      };
      db.posts.unshift(post);
      created.push(post);
    }
  }
  save();
  runPosts(created);
  res.json(created);
}));

// Đăng hoặc lên lịch bài qua Zernio
async function runZernioPosts(posts) {
  for (const post of posts) {
    post.status = 'running';
    save();
    try {
      const apiKey = db.settings.zernioApiKey;
      if (!apiKey) throw new Error('Chưa cấu hình Zernio API Key');

      let zRes;
      if (post.mediaType === 'photo_carousel') {
        const imgs = Array.isArray(post.imagePaths) ? post.imagePaths : [];
        if (imgs.length < 2 || imgs.some((f) => !fs.existsSync(f))) {
          throw new Error('Có ảnh trong bài TikTok Carousel không còn tồn tại');
        }
        zRes = await zernio.createOrSchedulePhotoCarousel(apiKey, {
          content: post.caption,
          title: post.title,
          imagePaths: imgs,
          platforms: post.zernioAccounts,
          scheduledFor: post.scheduledFor,
          timezone: post.timezone,
          publishNow: !post.scheduledFor,
          tiktokSettings: post.tiktokSettings,
        });
      } else {
        if (!fs.existsSync(post.filePath)) throw new Error('File video không còn tồn tại');
        zRes = await zernio.createOrSchedulePost(apiKey, {
          content: post.caption,
          title: post.title,
          filePath: post.filePath,
          platforms: post.zernioAccounts,
          scheduledFor: post.scheduledFor,
          timezone: post.timezone,
          publishNow: !post.scheduledFor,
          tiktokSettings: post.tiktokSettings,
        });
      }

      const zPost = zRes.post || zRes;
      post.zernioPostId = zPost._id || zPost.id;
      post.result = zRes;

      if (post.scheduledFor) {
        post.status = 'scheduled';
      } else {
        post.status = zPost.status === 'failed' ? 'failed' : 'done';
        const pubUrl = zPost.platforms?.find((pl) => pl.platformPostUrl)?.platformPostUrl;
        if (pubUrl) {
          post.result.url = pubUrl;
        }
      }
    } catch (e) {
      post.status = 'failed';
      post.error = e.message;
    }
    post.finishedAt = Date.now();
    save();
  }
}

// Đăng lần lượt để tránh bị nền tảng chặn vì spam
async function runPosts(posts) {
  for (const post of posts) {
    post.status = 'running';
    save();
    try {
      if (!fs.existsSync(post.filePath)) throw new Error('File video không còn tồn tại');
      const r = await publish(db.settings, post.platform, post.filePath, { caption: post.caption, title: post.title, tiktokSettings: post.tiktokSettings });
      Object.assign(post, { status: 'done', result: r });
    } catch (e) {
      Object.assign(post, { status: 'failed', error: e.message });
    }
    post.finishedAt = Date.now();
    save();
  }
}

// ---------- Frontend đã build ----------
const dist = path.join(import.meta.dirname, '../web/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { index: false }));
  // index.html không cache để luôn lấy bản build mới nhất
  app.get('*', (req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(dist, 'index.html')));
}

syncDiskKols();
recoverJobs();
setTimeout(advanceAll, 1000);
backfillSources().catch((e) => console.error(e));
for (const p of [...db.posts, ...db.merges]) {
  if ((p.status === 'running' || p.status === 'queued') && p.status !== 'scheduled') {
    Object.assign(p, { status: 'failed', error: 'Server bị dừng giữa chừng' });
  }
}
// Bài đăng cũ chưa lưu filePath
for (const p of db.posts) if (!p.filePath && p.jobId) p.filePath = db.jobs.find((j) => j.id === p.jobId)?.outputPath;
save();

app.listen(PORT, HOST, () => logServer(`Server: http://${HOST}:${PORT}`));
