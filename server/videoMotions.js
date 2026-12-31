// Kho Chuyển Động Video Mẫu (TikTok / Facebook / MP4 local) tách biệt theo Nữ / Nam.
// Mọi bước phân tích ChatGPT đều đi qua hàng đợi Chrome Extension `extensions/chatgpt-helper` (0% Cloudflare).
import fs from 'node:fs';
import path from 'node:path';
import { db, save, DIRS, newId, mediaUrl } from './db.js';
import { findExistingCleanedBackground } from './cleanedBackgrounds.js';
import {
  detectVideoPlatform,
  extractVideoUrlsFromText,
  downloadTikTokVideo,
  downloadFacebookVideo,
  normalizeUploadedVideo,
  buildVideoMotionAssets,
  extractMotionFrameAt,
} from './videoMotionScraper.js';
import {
  buildMotionAnalysisPrompt,
  parseMotionAnalysisJson,
  sanitizeFlowMotionText,
  deriveMotionOptionProfile,
  splitMotionIntoParts,
  normalizePartPlan,
  compileMotionBeatsToPrompt,
  normalizeMotionBeat,
  fmtSec,
} from './videoMotionAnalyzer.js';

function ensureStore() {
  if (!Array.isArray(db.videoMotions)) db.videoMotions = [];
  return db.videoMotions;
}

function bustUrl(absPath, stamp) {
  const u = mediaUrl(absPath);
  if (!u) return null;
  return stamp ? `${u}?t=${stamp}` : u;
}

function resolveCleanedBgAsset(motion) {
  if (motion?.cleanedBgAssetId) {
    const byId = db.assets.find((a) => a.id === motion.cleanedBgAssetId && a.path && fs.existsSync(a.path));
    if (byId) return byId;
  }
  if (motion?.rawBgAssetId) {
    const raw = db.assets.find((a) => a.id === motion.rawBgAssetId);
    if (raw) {
      const found = findExistingCleanedBackground(raw);
      if (found?.asset) return found.asset;
    }
  }
  return null;
}

export function viewVideoMotion(m) {
  if (!m) return null;
  const cleaned = resolveCleanedBgAsset(m);
  const stamp = m.updatedAt || m.analyzedAt || m.createdAt || 0;
  const recommendedOptions = deriveMotionOptionProfile(m);
  return {
    ...m,
    introBaseOutfit: recommendedOptions.introBaseOutfit,
    holdProductIntro: recommendedOptions.holdProductIntro,
    startsFromBack: recommendedOptions.startsFromBack,
    refinedBy: m.refinedBy || null,
    refinedAt: m.refinedAt || null,
    recommendedOptions,
    videoUrl: bustUrl(m.videoPath, m.createdAt || 0),
    posterUrl: bustUrl(m.posterPath, stamp),
    rawBgUrl: bustUrl(m.rawBgPath, stamp),
    sheetUrls: (m.sheetPaths || []).map((p) => bustUrl(p, m.createdAt || 0)).filter(Boolean),
    cleanedBgUrl: cleaned ? bustUrl(cleaned.path, cleaned.createdAt || stamp) : null,
    cleanedBgAssetId: cleaned?.id || m.cleanedBgAssetId || null,
    hasCleanedBg: Boolean(cleaned),
    pendingExtension: m.analysisStatus === 'chatgpt-helper:pending',
    pendingAntigravity: m.analysisStatus === 'antigravity:pending',
    musePro: Boolean(
      m.refinedBy === 'Antigravity'
      && (m.museDirectivesEn || m.inSceneFramingEn || m.facialActingArcEn || (m.beats || []).some((b) => b.framing || b.handsProps || b.gazeExpression || b.facialArc || b.microExpressions)),
    ),
  };
}

export function listVideoMotions(gender = '') {
  const list = ensureStore();
  const filtered = gender ? list.filter((m) => m.gender === gender) : list;
  return filtered
    .slice()
    .sort((a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0) || (b.createdAt || 0) - (a.createdAt || 0))
    .map(viewVideoMotion);
}

export function getVideoMotion(id) {
  return ensureStore().find((m) => m.id === id) || null;
}

function defaultTitleForImport(platform, authorName, originalName = '') {
  if (originalName) {
    const stem = path.basename(originalName, path.extname(originalName)).replace(/[_-]+/g, ' ').trim();
    if (stem) return stem.slice(0, 60);
  }
  const src = platform === 'facebook' ? 'FB' : platform === 'tiktok' ? 'TikTok' : 'MP4';
  if (authorName) return `Chuyển động ${src} – ${authorName}`.slice(0, 60);
  return `Chuyển động ${src} mới`;
}

function registerRecord({ id, gender, platform, sourceUrl, canonicalUrl, authorName, caption, videoPath, assets, originalName = '', analyzer = 'antigravity' }) {
  const analysisPrompt = buildMotionAnalysisPrompt({
    gender,
    durationSec: assets.durationSec,
    platform,
    authorName,
    caption,
    sheetCount: assets.sheetPaths.length,
    frameTimestamps: assets.frameTimestamps,
  });

  const record = {
    id,
    gender: gender === 'male' ? 'male' : 'female',
    platform: platform || 'upload',
    sourceUrl: sourceUrl || '',
    canonicalUrl: canonicalUrl || sourceUrl || '',
    authorName: authorName || '',
    caption: caption || '',
    title: defaultTitleForImport(platform, authorName, originalName),
    summaryVi: '',
    vibe: '',
    settingType: 'indoor',
    durationSec: assets.durationSec,
    width: assets.width,
    height: assets.height,
    bestBackgroundSec: assets.defaultBgSec,
    rawBgSec: assets.defaultBgSec,
    recommendedDurationSec: assets.durationSec >= 12 ? 15 : 10,
    hasBackView: true,
    hasBag: false,
    cameraStyle: '',
    backgroundDescriptionEn: '',
    inSceneFramingEn: '',
    facialActingArcEn: '',
    museDirectivesEn: '',
    seamNotes: '',
    partPlan: null,
    beats: [],
    part1PromptEn: '',
    part2PromptEn: '',
    videoPath,
    posterPath: assets.posterPath,
    rawBgPath: assets.rawBgPath,
    sheetPaths: assets.sheetPaths,
    frameTimestamps: assets.frameTimestamps,
    rawBgAssetId: null,
    cleanedBgAssetId: null,
    analysisStatus: analyzer === 'chatgpt' ? 'chatgpt-helper:pending' : 'antigravity:pending',
    analysisModel: null,
    analysisPrompt,
    analysisError: null,
    rawAnalysisJson: '',
    favorite: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    analyzedAt: null,
  };

  ensureStore().unshift(record);
  save();
  return record;
}

/**
 * Tải 1 video từ link TikTok / Facebook, cắt Contact Sheet có mốc giây và đưa vào hàng đợi Antigravity (mặc định) hoặc ChatGPT Extension.
 */
export async function importVideoMotionFromUrl({ url, gender = 'female', analyzer = 'antigravity' }) {
  const platform = detectVideoPlatform(url);
  if (!platform) {
    throw new Error(`Link không được hỗ trợ (chỉ nhận TikTok hoặc Facebook): ${url}`);
  }
  const id = newId();
  const outDir = path.join(DIRS.videoMotions, id);
  fs.mkdirSync(outDir, { recursive: true });
  const videoPath = path.join(outDir, 'source.mp4');

  try {
    const dl = platform === 'tiktok'
      ? await downloadTikTokVideo(url, videoPath)
      : await downloadFacebookVideo(url, videoPath);
    const assets = await buildVideoMotionAssets(videoPath, outDir);
    const rec = registerRecord({
      id,
      gender,
      platform,
      sourceUrl: dl.sourceUrl || url,
      canonicalUrl: dl.canonicalUrl || url,
      authorName: dl.authorName || '',
      caption: dl.caption || '',
      videoPath,
      assets,
      analyzer,
    });
    return viewVideoMotion(rec);
  } catch (e) {
    fs.rmSync(outDir, { recursive: true, force: true });
    throw e;
  }
}

/**
 * Nhập hàng loạt nhiều link TikTok / Facebook.
 */
export async function importVideoMotionsBatch({ urls = [], rawText = '', gender = 'female', analyzer = 'antigravity' }) {
  const list = Array.isArray(urls) && urls.length
    ? urls.map((u) => String(u || '').trim()).filter(Boolean)
    : extractVideoUrlsFromText(rawText);
  if (!list.length) {
    throw new Error('Không tìm thấy link TikTok hoặc Facebook hợp lệ.');
  }
  const items = [];
  const errors = [];
  for (const url of list) {
    try {
      const item = await importVideoMotionFromUrl({ url, gender, analyzer });
      items.push(item);
    } catch (e) {
      errors.push({ url, error: e.message || String(e) });
    }
  }
  return { ok: items.length > 0, items, errors };
}

/**
 * Nhập video từ file MP4 / MOV / WEBM người dùng tải từ máy.
 */
export async function importVideoMotionFromFile({ tempPath, originalName = 'video.mp4', gender = 'female', sourceUrl = '', analyzer = 'antigravity' }) {
  if (!tempPath || !fs.existsSync(tempPath)) throw new Error('Không tìm thấy file video tải lên.');
  const id = newId();
  const outDir = path.join(DIRS.videoMotions, id);
  fs.mkdirSync(outDir, { recursive: true });
  const videoPath = path.join(outDir, 'source.mp4');

  try {
    await normalizeUploadedVideo(tempPath, videoPath);
    const assets = await buildVideoMotionAssets(videoPath, outDir);
    const rec = registerRecord({
      id,
      gender,
      platform: detectVideoPlatform(sourceUrl) || 'upload',
      sourceUrl: String(sourceUrl || '').trim(),
      canonicalUrl: String(sourceUrl || '').trim(),
      authorName: '',
      caption: '',
      videoPath,
      assets,
      originalName,
      analyzer,
    });
    return viewVideoMotion(rec);
  } catch (e) {
    fs.rmSync(outDir, { recursive: true, force: true });
    throw e;
  }
}

/**
 * Nhận kết quả JSON phân tích từ Chrome Extension ChatGPT Helper (hoặc dán JSON thủ công).
 */
export async function applyMotionAnalysisResult(id, { rawText, modelLabel = 'ChatGPT Extension' }) {
  const m = getVideoMotion(id);
  if (!m) throw new Error('Không tìm thấy mẫu chuyển động: ' + id);

  const parsed = parseMotionAnalysisJson(rawText, { durationSec: m.durationSec, gender: m.gender });

  m.title = parsed.title;
  m.summaryVi = parsed.summaryVi;
  m.vibe = parsed.vibe;
  m.settingType = parsed.settingType;
  m.bestBackgroundSec = parsed.bestBackgroundSec;
  m.recommendedDurationSec = parsed.recommendedDurationSec;
  m.hasBackView = parsed.hasBackView;
  m.hasBag = parsed.hasBag;
  m.introBaseOutfit = parsed.introBaseOutfit;
  m.holdProductIntro = parsed.holdProductIntro;
  m.startsFromBack = parsed.startsFromBack;
  m.cameraStyle = parsed.cameraStyle;
  m.backgroundDescriptionEn = parsed.backgroundDescriptionEn;
  m.inSceneFramingEn = parsed.inSceneFramingEn || '';
  m.facialActingArcEn = parsed.facialActingArcEn || '';
  m.museDirectivesEn = parsed.museDirectivesEn || '';
  m.seamNotes = parsed.seamNotes || '';
  m.partPlan = parsed.partPlan || null;
  m.beats = parsed.beats;
  m.part1PromptEn = parsed.part1PromptEn;
  m.part2PromptEn = parsed.part2PromptEn;
  m.rawAnalysisJson = String(rawText || '').trim();
  m.analysisModel = modelLabel || 'ChatGPT Extension';
  m.analysisStatus = 'done';
  m.analysisError = null;
  m.analyzedAt = Date.now();
  m.updatedAt = Date.now();

  // Nếu ChatGPT chọn mốc giây bối cảnh khác rõ so với ảnh cắt mặc định -> tự cắt lại raw-bg.png
  if (m.videoPath && fs.existsSync(m.videoPath) && Math.abs((m.rawBgSec ?? -1) - parsed.bestBackgroundSec) > 0.25) {
    try {
      await extractMotionFrameAt(m.videoPath, parsed.bestBackgroundSec, m.rawBgPath, { jpeg: false });
      m.rawBgSec = parsed.bestBackgroundSec;
      m.cleanedBgAssetId = null;
    } catch (e) {
      console.warn('[VideoMotion] Không cắt lại được bối cảnh:', e.message);
    }
  }

  save();
  return viewVideoMotion(m);
}

/**
 * Cắt lại ảnh bối cảnh `raw-bg.png` theo mốc giây người dùng chọn và xoá cache nền sạch cũ.
 */
export async function recutMotionBackground(id, sec) {
  const m = getVideoMotion(id);
  if (!m) throw new Error('Không tìm thấy mẫu chuyển động');
  if (!m.videoPath || !fs.existsSync(m.videoPath)) throw new Error('File video gốc không còn tồn tại');
  const clamped = Math.round(Math.max(0, Math.min(Math.max(0, (m.durationSec || 10) - 0.1), Number(sec) || 0)) * 10) / 10;
  await extractMotionFrameAt(m.videoPath, clamped, m.rawBgPath, { jpeg: false });
  m.bestBackgroundSec = clamped;
  m.rawBgSec = clamped;
  m.cleanedBgAssetId = null;
  m.updatedAt = Date.now();
  save();
  return viewVideoMotion(m);
}

/**
 * Đưa mẫu chuyển động trở lại hàng đợi Extension ChatGPT Helper để phân tích lại.
 */
export function requestReanalyzeMotion(id) {
  const m = getVideoMotion(id);
  if (!m) throw new Error('Không tìm thấy mẫu chuyển động');
  m.analysisPrompt = buildMotionAnalysisPrompt({
    gender: m.gender,
    durationSec: m.durationSec,
    platform: m.platform,
    authorName: m.authorName,
    caption: m.caption,
    sheetCount: (m.sheetPaths || []).length || 1,
    frameTimestamps: m.frameTimestamps || [],
  });
  m.analysisStatus = 'chatgpt-helper:pending';
  m.analysisError = null;
  m.updatedAt = Date.now();
  save();
  return viewVideoMotion(m);
}

/**
 * Cập nhật thủ công thông tin chuyển động (tên, chuỗi mô tả, beats, yêu thích...).
 */
export async function updateVideoMotion(id, patch = {}) {
  const m = getVideoMotion(id);
  if (!m) throw new Error('Không tìm thấy mẫu chuyển động');
  if (typeof patch.title === 'string') m.title = patch.title.trim().slice(0, 80) || m.title;
  if (typeof patch.summaryVi === 'string') m.summaryVi = patch.summaryVi.trim().slice(0, 300);
  if (typeof patch.vibe === 'string') m.vibe = patch.vibe.trim().slice(0, 60);
  if (typeof patch.favorite === 'boolean') m.favorite = patch.favorite;
  if (typeof patch.hasBackView === 'boolean') m.hasBackView = patch.hasBackView;
  if (typeof patch.hasBag === 'boolean') m.hasBag = patch.hasBag;
  if (typeof patch.introBaseOutfit === 'boolean') {
    m.introBaseOutfit = patch.introBaseOutfit;
    if (!patch.introBaseOutfit) m.holdProductIntro = false;
  }
  if (typeof patch.holdProductIntro === 'boolean') {
    m.holdProductIntro = m.introBaseOutfit === false ? false : patch.holdProductIntro;
  }
  if (typeof patch.startsFromBack === 'boolean') m.startsFromBack = patch.startsFromBack;
  if (patch.recommendedDurationSec === 10 || patch.recommendedDurationSec === 15) {
    m.recommendedDurationSec = patch.recommendedDurationSec;
  }
  if (typeof patch.cameraStyle === 'string') m.cameraStyle = sanitizeFlowMotionText(patch.cameraStyle);
  if (typeof patch.backgroundDescriptionEn === 'string') m.backgroundDescriptionEn = sanitizeFlowMotionText(patch.backgroundDescriptionEn);
  if (typeof patch.inSceneFramingEn === 'string') m.inSceneFramingEn = sanitizeFlowMotionText(patch.inSceneFramingEn);
  if (typeof patch.facialActingArcEn === 'string') m.facialActingArcEn = sanitizeFlowMotionText(patch.facialActingArcEn).slice(0, 500);
  if (typeof patch.museDirectivesEn === 'string') m.museDirectivesEn = sanitizeFlowMotionText(patch.museDirectivesEn);
  if (typeof patch.seamNotes === 'string') m.seamNotes = patch.seamNotes.trim().slice(0, 600);
  if (typeof patch.settingType === 'string' && patch.settingType.trim()) m.settingType = patch.settingType.trim().toLowerCase().slice(0, 40);
  if (patch.refinedBy === null || typeof patch.refinedBy === 'string') {
    m.refinedBy = patch.refinedBy ? patch.refinedBy.trim().slice(0, 60) : null;
  }
  if (patch.refinedAt === null || Number.isFinite(Number(patch.refinedAt))) {
    m.refinedAt = patch.refinedAt == null ? null : Number(patch.refinedAt);
  }
  if (typeof patch.part1PromptEn === 'string') m.part1PromptEn = patch.part1PromptEn.trim();
  if (typeof patch.part2PromptEn === 'string') m.part2PromptEn = patch.part2PromptEn.trim();
  if (Array.isArray(patch.beats)) {
    m.beats = patch.beats
      .map((b, idx) => normalizeMotionBeat(b, idx))
      .filter(Boolean)
      .sort((a, b) => a.startSec - b.startSec);
  }
  if (patch.partPlan === null) {
    m.partPlan = null;
  } else if (Array.isArray(patch.partPlan)) {
    m.partPlan = normalizePartPlan(patch.partPlan, m.beats.length, { maxPartSec: 12 }) || null;
  } else if (Array.isArray(patch.beats) && m.partPlan) {
    // Đảm bảo partPlan cũ vẫn khớp độ dài m.beats mới
    m.partPlan = normalizePartPlan(m.partPlan, m.beats.length, { maxPartSec: 12 }) || null;
  }
  if (Array.isArray(patch.beats) || patch.partPlan !== undefined) {
    // Tự dựng lại part1PromptEn / part2PromptEn theo plan chia đoạn mượt nếu không truyền tay
    const split = splitMotionIntoParts(m, { engine: 'muse', maxPartSec: 12, maxParts: 3, minBeatSec: 1.2 });
    if (typeof patch.part1PromptEn !== 'string' && split.parts[0]?.beats?.length) {
      m.part1PromptEn = split.parts[0].beats.map((b) => `${fmtSec(b.startSec)}-${fmtSec(b.endSec)}s: ${b.promptEn}`).join('\n');
    }
    if (typeof patch.part2PromptEn !== 'string' && split.parts[1]?.beats?.length) {
      m.part2PromptEn = split.parts[1].beats.map((b) => `${fmtSec(b.startSec)}-${fmtSec(b.endSec)}s: ${b.promptEn}`).join('\n');
    }
  }
  // Hoàn tất trực tiếp khi Antigravity apply (không cần qua ChatGPT Extension)
  if (patch.analysisStatus === 'done' || (Array.isArray(patch.beats) && patch.beats.length > 0 && m.analysisStatus !== 'done')) {
    m.analysisStatus = 'done';
    m.analysisError = null;
    m.analyzedAt = m.analyzedAt || Date.now();
    m.analysisModel = patch.analysisModel || patch.refinedBy || 'Antigravity';
  }
  // Nếu cập nhật bestBackgroundSec khác rõ so với rawBgSec hiện tại -> tự cắt lại raw-bg.png
  if (patch.bestBackgroundSec != null && Number.isFinite(Number(patch.bestBackgroundSec))) {
    const clampedSec = Math.round(Math.max(0, Math.min(Math.max(0, (m.durationSec || 10) - 0.1), Number(patch.bestBackgroundSec))) * 10) / 10;
    if (m.videoPath && fs.existsSync(m.videoPath) && Math.abs((m.rawBgSec ?? -1) - clampedSec) > 0.25) {
      try {
        await extractMotionFrameAt(m.videoPath, clampedSec, m.rawBgPath, { jpeg: false });
        m.rawBgSec = clampedSec;
        m.cleanedBgAssetId = null;
      } catch (e) {
        console.warn('[VideoMotion] Không cắt lại được bối cảnh khi update:', e.message);
      }
    }
    m.bestBackgroundSec = clampedSec;
  }
  m.updatedAt = Date.now();
  save();
  return viewVideoMotion(m);
}

export function previewMusePrompt(id) {
  const m = getVideoMotion(id);
  if (!m) throw new Error('Không tìm thấy mẫu chuyển động');
  const split = splitMotionIntoParts(m, { engine: 'muse', maxPartSec: 12, maxParts: 3, minBeatSec: 1.2 });
  const vars = {
    MODEL: m.gender === 'male' ? 'the man' : 'the woman',
    OUTFIT: '@Image1',
    BACK: '@Image2',
    BG: 'the exact room in @Image1',
    CODE: '',
  };
  const parts = split.parts.map((p, idx) => ({
    partNumber: idx + 1,
    duration: p.duration,
    durationSec: p.durationSec,
    origStartSec: p.origStartSec,
    origEndSec: p.origEndSec,
    beatCount: p.beats.length,
    minBeatSecActual: p.minBeatSecActual,
    avgSecPerBeat: p.avgSecPerBeat,
    labelVi: p.labelVi || '',
    reasonVi: p.reasonVi || '',
    prompt: compileMotionBeatsToPrompt({
      motion: m,
      targetSec: p.durationSec,
      inScene: true,
      gender: m.gender,
      customBeats: p.beats,
      engine: 'muse',
      vars,
    }),
  }));
  return {
    id: m.id,
    title: m.title,
    partCount: parts.length,
    splitSource: split.source || 'auto',
    maxPartSec: split.maxPartSec || 12,
    seamNotes: m.seamNotes || '',
    inSceneFramingEn: m.inSceneFramingEn || '',
    facialActingArcEn: m.facialActingArcEn || '',
    museDirectivesEn: m.museDirectivesEn || '',
    parts,
  };
}

/**
 * Xoá 1 mẫu chuyển động khỏi kho và dọn thư mục file trên đĩa.
 */
export function deleteVideoMotion(id) {
  const list = ensureStore();
  const idx = list.findIndex((m) => m.id === id);
  if (idx < 0) return { ok: false };
  const [removed] = list.splice(idx, 1);
  if (removed?.videoPath) {
    const dir = path.dirname(removed.videoPath);
    if (dir && path.resolve(dir).startsWith(path.resolve(DIRS.videoMotions))) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  save();
  return { ok: true, id };
}

/**
 * Đảm bảo ảnh nền cắt từ video gốc (`raw-bg.png`) đã được đăng ký vào `db.assets` (staging = true
 * để không làm rác thư viện bối cảnh thường) và kiểm tra cache nền sạch trong `cleanedBackgrounds.js`.
 */
export function ensureMotionRawBgAsset(motion) {
  if (!motion || !motion.rawBgPath || !fs.existsSync(motion.rawBgPath)) {
    throw new Error('Không tìm thấy ảnh bối cảnh cắt từ video mẫu.');
  }
  const slugName = `motion_bg__${motion.id}_t${Math.round((motion.rawBgSec ?? motion.bestBackgroundSec ?? 0) * 10)}.png`;
  let rawAsset = motion.rawBgAssetId
    ? db.assets.find((a) => a.id === motion.rawBgAssetId && a.path === motion.rawBgPath && a.name === slugName)
    : null;
  if (!rawAsset) {
    rawAsset = db.assets.find((a) => a.kind === 'background' && a.name === slugName && a.path === motion.rawBgPath) || null;
  }
  if (!rawAsset) {
    rawAsset = {
      id: newId(),
      kind: 'background',
      name: slugName,
      path: motion.rawBgPath,
      staging: true,
      fromVideoMotionId: motion.id,
      createdAt: Date.now(),
    };
    db.assets.unshift(rawAsset);
  }
  motion.rawBgAssetId = rawAsset.id;

  const found = findExistingCleanedBackground(rawAsset);
  if (found?.asset) {
    motion.cleanedBgAssetId = found.asset.id;
    save();
    return { rawAsset, cleanedAsset: found.asset };
  }
  save();
  return { rawAsset, cleanedAsset: null };
}

/**
 * Đóng gói snapshot nhẹ của chuyển động để lưu vào `run.inputs.motionSnapshot`
 * (bảo toàn lịch sử chạy kể cả khi sau này sửa/xoá mẫu trong kho).
 */
export function snapshotVideoMotion(motion) {
  const profile = deriveMotionOptionProfile(motion);
  return {
    id: motion.id,
    gender: motion.gender,
    platform: motion.platform,
    title: motion.title,
    summaryVi: motion.summaryVi,
    vibe: motion.vibe,
    settingType: motion.settingType,
    durationSec: motion.durationSec,
    recommendedDurationSec: motion.recommendedDurationSec || 10,
    hasBackView: Boolean(motion.hasBackView),
    hasBag: Boolean(motion.hasBag),
    introBaseOutfit: profile.introBaseOutfit,
    holdProductIntro: profile.holdProductIntro,
    startsFromBack: profile.startsFromBack,
    refinedBy: motion.refinedBy || null,
    refinedAt: motion.refinedAt || null,
    updatedAt: motion.updatedAt || motion.refinedAt || motion.analyzedAt || Date.now(),
    cameraStyle: motion.cameraStyle || '',
    backgroundDescriptionEn: motion.backgroundDescriptionEn || '',
    inSceneFramingEn: motion.inSceneFramingEn || '',
    facialActingArcEn: motion.facialActingArcEn || '',
    museDirectivesEn: motion.museDirectivesEn || '',
    seamNotes: motion.seamNotes || '',
    partPlan: Array.isArray(motion.partPlan) ? motion.partPlan.map((p) => ({ ...p })) : null,
    beats: Array.isArray(motion.beats) ? motion.beats.map((b) => ({ ...b })) : [],
    part1PromptEn: motion.part1PromptEn || '',
    part2PromptEn: motion.part2PromptEn || '',
  };
}
