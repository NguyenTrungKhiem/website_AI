// Quản lý Kho Concept bài đăng Facebook (lưu vào db.fbConcepts, tách biệt hoàn toàn giữa Nam và Nữ).
// Mỗi Concept giữ ảnh gốc đã tải về (data/fb-concepts/<id>/raw/01.jpg...), kết quả phân tích PhotoBlueprint,
// bộ đếm lượt dùng và liên kết cache bối cảnh đã xoá người (cleanedBgAssetId) để tái sử dụng 0 giây cho nhiều bộ đồ.
import fs from 'node:fs';
import path from 'node:path';
import { db, save, DIRS, newId, mediaUrl } from './db.js';
import { findExistingCleanedBackground } from './cleanedBackgrounds.js';
import { parseFbCommandInput, scrapeFacebookPost } from './facebookPostScraper.js';
import { analyzeFacebookConceptPhotos, defaultBlueprintForPhoto, normalizeBlueprint, parseConceptAnalysisJson, SCENE_TAGS } from './facebookConceptAnalyzer.js';
import { buildBikiniAnalysisPrompt, sanitizePolicySafeText } from './workflows/bikini-prompts.js';
import { openFolderInExplorer } from './queue.js';

export const normalizeFbGender = (g) => {
  const s = String(g || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  if (s === 'bikini' || s === 'do boi' || s === 'doboi' || s === 'swimwear') return 'bikini';
  if (s === 'male' || s === 'nam') return 'male';
  if (s === 'female' || s === 'nu') return 'female';
  return null;
};

/**
 * Đảm bảo ảnh gốc của 1 tấm trong Concept đã được đăng ký làm background asset (`staging: true`)
 * để stage 'background' và cache `cleanedBackgrounds.js` nhận diện tự động mà không làm rối thư viện bối cảnh chung.
 */
export function ensureConceptRawBgAsset(concept, photo) {
  if (!photo?.rawPath || !fs.existsSync(photo.rawPath)) return null;
  if (photo.rawBgAssetId) {
    const existing = db.assets.find((a) => a.id === photo.rawBgAssetId && fs.existsSync(a.path));
    if (existing) return existing;
  }
  const byPath = db.assets.find((a) => a.path && path.resolve(a.path) === path.resolve(photo.rawPath));
  if (byPath) {
    photo.rawBgAssetId = byPath.id;
    return byPath;
  }
  const asset = {
    id: newId(),
    kind: 'background',
    name: `fb_${concept.id}_${String(photo.index).padStart(2, '0')}`,
    path: photo.rawPath,
    createdAt: Date.now(),
    staging: true,
    isFbConceptBg: true,
    fbConceptId: concept.id,
    fbPhotoIndex: photo.index,
  };
  db.assets.push(asset);
  photo.rawBgAssetId = asset.id;
  return asset;
}

/** Chuyển đổi bản ghi Concept để gửi ra giao diện web (kèm URL ảnh gốc, ảnh nền sạch cache, đếm trạng thái). */
export function viewFbConcept(c) {
  const photos = (c?.photos || []).map((p) => {
    const rawBg = p.rawBgAssetId ? db.assets.find((a) => a.id === p.rawBgAssetId) : null;
    let cleaned = p.cleanedBgAssetId
      ? db.assets.find((a) => a.id === p.cleanedBgAssetId && a.path && fs.existsSync(a.path))
      : null;
    if (!cleaned && rawBg) {
      cleaned = findExistingCleanedBackground(rawBg)?.asset || null;
    }
    return {
      id: p.id,
      index: p.index,
      fbid: p.fbid || null,
      rawPath: p.rawPath,
      url: p.rawPath && fs.existsSync(p.rawPath) ? mediaUrl(p.rawPath) : null,
      width: p.width || 0,
      height: p.height || 0,
      rawBgAssetId: p.rawBgAssetId || null,
      cleanedBgAssetId: cleaned?.id || p.cleanedBgAssetId || null,
      cleanedUrl: cleaned?.path && fs.existsSync(cleaned.path) ? mediaUrl(cleaned.path) : null,
      hasCleanedBg: !!(cleaned?.path && fs.existsSync(cleaned.path)),
      selected: p.selected !== false,
      blueprint: normalizeBlueprint(p.blueprint, p.index),
    };
  });

  const selectedPhotos = photos.filter((p) => p.selected);
  const readyCleanedCount = selectedPhotos.filter((p) => p.hasCleanedBg).length;
  const poseTags = [...new Set(selectedPhotos.map((p) => p.blueprint?.postureType).filter(Boolean))];
  const shotTags = [...new Set(selectedPhotos.map((p) => p.blueprint?.shotType).filter(Boolean))];

  return {
    id: c.id,
    gender: c.gender === 'bikini' ? 'bikini' : (c.gender === 'male' ? 'male' : 'female'),
    postKey: c.postKey,
    sourceUrl: c.sourceUrl,
    canonicalUrl: c.canonicalUrl || c.sourceUrl,
    title: c.title || 'Concept Facebook',
    authorName: c.authorName || '',
    caption: c.caption || '',
    sceneTag: SCENE_TAGS.includes(c.sceneTag) ? c.sceneTag : 'other',
    favorite: !!c.favorite,
    usedCount: Number(c.usedCount) || 0,
    lastUsedAt: c.lastUsedAt || null,
    isPreview: !!c.isPreview,
    expectedCount: Number(c.expectedCount) || photos.length,
    analysisEngine: c.analysisEngine || photos.find((p) => p.blueprint?.analyzedBy && p.blueprint.analyzedBy !== 'default')?.blueprint?.analyzedBy || 'default',
    createdAt: c.createdAt,
    updatedAt: c.updatedAt || c.createdAt,
    totalPhotos: photos.length,
    selectedCount: selectedPhotos.length,
    usableCount: photos.filter((p) => p.blueprint?.usable !== false).length,
    readyCleanedCount,
    allCleaned: selectedPhotos.length > 0 && readyCleanedCount === selectedPhotos.length,
    poseTags,
    shotTags,
    photos,
  };
}

export function listFbConcepts({ gender = null } = {}) {
  const g = normalizeFbGender(gender);
  const items = Array.isArray(db.fbConcepts) ? db.fbConcepts : [];
  return (g ? items.filter((c) => c.gender === g) : items)
    .slice()
    .sort((a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0) || (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
    .map(viewFbConcept);
}

export function getFbConcept(id) {
  return (db.fbConcepts || []).find((c) => c.id === id) || null;
}

/** Tạo/lưu một Concept từ dữ liệu ảnh đã tải (tách riêng hàm thuần dùng chung cho import & test). */
export async function upsertAnalyzedFbConcept({
  gender,
  scraped,
  analysis = null,
  analyze = true,
  engine,
  modelName,
  thinkingLevel,
  manualSubmit = true,
}) {
  const resolvedGender = normalizeFbGender(gender);
  if (!resolvedGender) throw new Error('Thiếu giới tính Kho Concept (nam hoặc nữ)');

  db.fbConcepts ||= [];
  const existing = db.fbConcepts.find((c) => c.gender === resolvedGender && c.postKey === scraped.postKey);
  const conceptId = existing?.id || newId();
  const conceptDir = path.join(DIRS.fbConcepts, conceptId, 'raw');
  fs.mkdirSync(conceptDir, { recursive: true });

  // Nếu scraper lưu ở thư mục tạm khác -> dọn/chuyển vào conceptDir cố định
  const normalizedPhotos = [];
  for (let i = 0; i < (scraped.photos || []).length; i++) {
    const p = scraped.photos[i];
    let rawPath = p.rawPath;
    if (rawPath && fs.existsSync(rawPath)) {
      const targetPath = path.join(conceptDir, `${String(p.index || i + 1).padStart(2, '0')}${path.extname(rawPath) || '.jpg'}`);
      if (path.resolve(rawPath) !== path.resolve(targetPath)) {
        fs.copyFileSync(rawPath, targetPath);
        rawPath = targetPath;
      }
    }
    const existingPhoto = (existing?.photos || []).find((ep) => (p.fbid && ep.fbid === p.fbid) || ep.index === (p.index || i + 1));
    normalizedPhotos.push({
      id: existingPhoto?.id || newId(),
      index: p.index || i + 1,
      fbid: p.fbid || null,
      rawPath,
      width: p.width || 0,
      height: p.height || 0,
      sourceUrl: p.sourceUrl || null,
      cleanedBgAssetId: existingPhoto?.cleanedBgAssetId || null,
      rawBgAssetId: existingPhoto?.rawBgAssetId || null,
      prevSelected: existingPhoto?.selected,
      prevBlueprint: existingPhoto?.blueprint || null,
    });
  }

  const resolvedEngine = engine || (resolvedGender === 'bikini' ? 'chatgpt-manual' : 'gemini-web');
  const resolvedModel = modelName || (resolvedEngine === 'chatgpt-web' || resolvedEngine === 'chatgpt-manual' ? '6.3 Astra' : 'Neon');
  const resolvedThinking = thinkingLevel || (resolvedEngine === 'chatgpt-web' || resolvedEngine === 'chatgpt-manual' ? 'Medium' : 'Trung bình');
  const ai = analysis || (
    resolvedEngine === 'chatgpt-manual'
      ? {
          titleVi: scraped.authorName ? `${scraped.authorName} (${normalizedPhotos.length} ảnh)` : `Concept Bikini (${normalizedPhotos.length} ảnh)`,
          sceneTag: 'outdoor',
          blueprints: new Map(normalizedPhotos.map((p) => [p.index, defaultBlueprintForPhoto(p.index)])),
          analyzedBy: 'chatgpt-manual:pending',
        }
      : analyze
        ? await analyzeFacebookConceptPhotos({
            photos: normalizedPhotos,
            authorName: scraped.authorName,
            caption: scraped.caption,
            engine: resolvedEngine,
            modelName: resolvedModel,
            thinkingLevel: resolvedThinking,
            policySafe: resolvedGender === 'bikini',
            manualSubmit,
          })
        : { titleVi: scraped.authorName || `Concept (${normalizedPhotos.length} ảnh)`, sceneTag: 'other', blueprints: new Map(), analyzedBy: 'none' }
  );

  for (const p of normalizedPhotos) {
    const bp = normalizeBlueprint(ai.blueprints?.get?.(p.index), p.index);
    p.blueprint = (!bp.aiAnalyzed && p.prevBlueprint?.aiAnalyzed) ? p.prevBlueprint : bp;
    // Mặc định chọn trọn bộ 100% ảnh của bài viết (trừ khi người dùng từng chủ động bỏ tích trong modal)
    p.selected = typeof p.prevSelected === 'boolean' ? p.prevSelected : true;
    delete p.prevSelected;
    delete p.prevBlueprint;
  }
  if (!normalizedPhotos.some((p) => p.selected) && normalizedPhotos.length > 0) {
    normalizedPhotos[0].selected = true;
  }

  const now = Date.now();
  const record = existing || {
    id: conceptId,
    gender: resolvedGender,
    postKey: scraped.postKey,
    favorite: false,
    usedCount: 0,
    lastUsedAt: null,
    createdAt: now,
  };

  Object.assign(record, {
    gender: resolvedGender,
    sourceUrl: scraped.sourceUrl || scraped.canonicalUrl,
    canonicalUrl: scraped.canonicalUrl || scraped.sourceUrl,
    authorName: scraped.authorName || record.authorName || '',
    caption: scraped.caption || record.caption || '',
    title: existing?.titleEdited ? existing.title : (ai.titleVi || record.title || `Concept (${normalizedPhotos.length} ảnh)`),
    sceneTag: SCENE_TAGS.includes(ai.sceneTag) ? ai.sceneTag : (record.sceneTag || 'other'),
    expectedCount: scraped.expectedCount || normalizedPhotos.length,
    isPreview: !!scraped.isPreview,
    analysisEngine: ai.analyzedBy || record.analysisEngine || 'gemini-web:Neon',
    photos: normalizedPhotos,
    updatedAt: now,
  });

  for (const p of record.photos) {
    ensureConceptRawBgAsset(record, p);
  }

  if (!existing) {
    db.fbConcepts.unshift(record);
  }
  save();
  return viewFbConcept(record);
}

/**
 * Nạp 1 hoặc hàng loạt link bài đăng Facebook vào Kho Concept của Nam hoặc Nữ.
 */
export async function importFbConcepts({
  command = '',
  urls = [],
  gender = null,
  maxPhotos = 35,
  allowPreviewFallback = false,
  engine,
  modelName,
  thinkingLevel,
  manualSubmit = true,
} = {}) {
  const inputStr = command || (Array.isArray(urls) ? urls.join('\n') : String(urls || ''));
  const parsed = parseFbCommandInput(inputStr, normalizeFbGender(gender));
  const resolvedGender = parsed.gender || normalizeFbGender(gender);
  if (!resolvedGender) {
    throw new Error('Vui lòng chỉ rõ nạp vào Kho Nam, Kho Nữ hoặc Kho Bikini (ví dụ: "/fb nam <link>", "/fb nu <link>", hoặc "/fb bikini <link>").');
  }
  const effectiveEngine = engine || (resolvedGender === 'bikini' ? 'chatgpt-manual' : 'gemini-web');
  const effectiveModel = modelName || (effectiveEngine === 'chatgpt-web' || effectiveEngine === 'chatgpt-manual' ? '6.3 Astra' : 'Neon');
  const effectiveThinking = thinkingLevel || (effectiveEngine === 'chatgpt-web' || effectiveEngine === 'chatgpt-manual' ? 'Medium' : 'Trung bình');
  if (!parsed.urls.length) {
    throw new Error('Chưa tìm thấy đường dẫn bài viết Facebook hợp lệ nào.');
  }

  const imported = [];
  const errors = [];

  for (const url of parsed.urls) {
    const tmpId = `tmp_${newId()}`;
    const tmpDir = path.join(DIRS.fbConcepts, tmpId, 'raw');
    try {
      const scraped = await scrapeFacebookPost(url, { destDir: tmpDir, maxPhotos, allowPreviewFallback });
      if (!scraped.ok) {
        fs.rmSync(path.join(DIRS.fbConcepts, tmpId), { recursive: true, force: true });
        if (scraped.needLogin || scraped.needVerification) {
          return {
            ok: false,
            reason: scraped.reason,
            needLogin: !!scraped.needLogin,
            needVerification: !!scraped.needVerification,
            message: scraped.message,
            gender: resolvedGender,
            imported,
            errors,
            concepts: listFbConcepts({ gender: resolvedGender }),
          };
        }
        errors.push({ url, error: scraped.message || 'Không đọc được bài viết' });
        continue;
      }

      const view = await upsertAnalyzedFbConcept({
        gender: resolvedGender,
        scraped,
        engine: effectiveEngine,
        modelName: effectiveModel,
        thinkingLevel: effectiveThinking,
        manualSubmit,
      });
      fs.rmSync(path.join(DIRS.fbConcepts, tmpId), { recursive: true, force: true });
      imported.push(view);
    } catch (err) {
      fs.rmSync(path.join(DIRS.fbConcepts, tmpId), { recursive: true, force: true });
      const msg = String(err?.message || '');
      if (/Chưa đăng nhập ChatGPT|Cloudflare|xác minh/i.test(msg)) {
        return {
          ok: false,
          reason: /Cloudflare|xác minh/i.test(msg) ? 'chatgpt_cloudflare' : 'chatgpt_login',
          needChatgptLogin: true,
          message: msg,
          gender: resolvedGender,
          imported,
          errors,
          concepts: listFbConcepts({ gender: resolvedGender }),
        };
      }
      if (/Chưa đăng nhập Google|CAPTCHA|Không thấy model|Không tìm thấy Chrome/i.test(msg)) {
        return {
          ok: false,
          reason: /CAPTCHA/i.test(msg) ? 'gemini_captcha' : 'gemini_login',
          needGeminiLogin: true,
          message: msg,
          gender: resolvedGender,
          imported,
          errors,
          concepts: listFbConcepts({ gender: resolvedGender }),
        };
      }
      errors.push({ url, error: msg });
    }
  }

  if (!imported.length && errors.length) {
    throw new Error(errors[0].error || 'Không nạp được bài viết Facebook nào.');
  }

  return {
    ok: true,
    gender: resolvedGender,
    imported,
    errors,
    concepts: listFbConcepts({ gender: resolvedGender }),
  };
}

export function updateFbConcept(id, patch = {}) {
  const c = getFbConcept(id);
  if (!c) throw new Error('Không tìm thấy Concept Facebook này');

  if (typeof patch.title === 'string' && patch.title.trim()) {
    c.title = patch.title.trim().slice(0, 100);
    c.titleEdited = true;
  }
  if (typeof patch.favorite === 'boolean') c.favorite = patch.favorite;
  if (SCENE_TAGS.includes(patch.sceneTag)) c.sceneTag = patch.sceneTag;
  if (patch.gender) {
    const g = normalizeFbGender(patch.gender);
    if (g) c.gender = g;
  }

  if (Array.isArray(patch.photos)) {
    for (const upd of patch.photos) {
      const target = c.photos.find((p) => p.id === upd.id || (upd.index != null && p.index === Number(upd.index)));
      if (!target) continue;
      if (typeof upd.selected === 'boolean') target.selected = upd.selected;
      if (upd.blueprint && typeof upd.blueprint === 'object') {
        target.blueprint = normalizeBlueprint({ ...(target.blueprint || {}), ...upd.blueprint }, target.index);
      }
    }
  }

  // Bảo đảm luôn giữ ít nhất 1 ảnh được chọn
  if (c.photos.length && !c.photos.some((p) => p.selected !== false)) {
    c.photos[0].selected = true;
  }

  c.updatedAt = Date.now();
  save();
  return viewFbConcept(c);
}

export async function reanalyzeFbConcept(id, { engine, modelName, thinkingLevel, manualSubmit = true } = {}) {
  const c = getFbConcept(id);
  if (!c) throw new Error('Không tìm thấy Concept Facebook này');
  const effectiveEngine = engine || (c.gender === 'bikini' ? 'chatgpt-manual' : 'gemini-web');
  if (effectiveEngine === 'chatgpt-manual') {
    throw new Error('Concept Bikini đang dùng chế độ ChatGPT cá nhân — bấm "Mở thư mục ảnh + Copy Prompt" rồi dán kết quả JSON vào khung.');
  }
  const effectiveModel = modelName || (effectiveEngine === 'chatgpt-web' ? '6.3 Astra' : 'Neon');
  const effectiveThinking = thinkingLevel || (effectiveEngine === 'chatgpt-web' ? 'Medium' : 'Trung bình');
  const ai = await analyzeFacebookConceptPhotos({
    photos: c.photos,
    authorName: c.authorName,
    caption: c.caption,
    engine: effectiveEngine,
    modelName: effectiveModel,
    thinkingLevel: effectiveThinking,
    policySafe: c.gender === 'bikini',
    manualSubmit,
  });
  for (const p of c.photos) {
    const bp = normalizeBlueprint(ai.blueprints?.get?.(p.index), p.index);
    if (bp.aiAnalyzed || !p.blueprint?.aiAnalyzed) {
      p.blueprint = bp;
    }
    if (typeof p.selected !== 'boolean') p.selected = true;
  }
  if (!c.photos.some((p) => p.selected) && c.photos.length) c.photos[0].selected = true;
  if (!c.titleEdited && ai.titleVi) c.title = ai.titleVi;
  if (SCENE_TAGS.includes(ai.sceneTag)) c.sceneTag = ai.sceneTag;
  if (ai.analyzedBy) c.analysisEngine = ai.analyzedBy;
  c.updatedAt = Date.now();
  save();
  return viewFbConcept(c);
}

export function deleteFbConcept(id) {
  const idx = (db.fbConcepts || []).findIndex((c) => c.id === id);
  if (idx < 0) throw new Error('Không tìm thấy Concept Facebook này');
  const [removed] = db.fbConcepts.splice(idx, 1);

  const stagingBgIds = new Set((removed.photos || []).map((p) => p.rawBgAssetId).filter(Boolean));
  if (stagingBgIds.size) {
    db.assets = db.assets.filter((a) => !(stagingBgIds.has(a.id) && a.staging && a.isFbConceptBg));
  }
  fs.rmSync(path.join(DIRS.fbConcepts, removed.id), { recursive: true, force: true });
  save();
  return { ok: true, id: removed.id };
}

/**
 * Chuẩn bị thư mục ảnh đánh số 01..N + file 00_PROMPT_PHAN_TICH.txt (ngôn từ catalog mùa hè an toàn)
 * để người dùng kéo thả vào Chrome ChatGPT cá nhân (không bị Cloudflare) rồi dán JSON trả về.
 */
export function prepareManualConceptAnalysis(id, { openFolder = true } = {}) {
  const c = getFbConcept(id);
  if (!c) throw new Error('Không tìm thấy Concept Facebook này');
  const validPhotos = (c.photos || []).filter((p) => p?.rawPath && fs.existsSync(p.rawPath));
  if (!validPhotos.length) throw new Error('Concept này không còn ảnh nào trên đĩa');

  const safeId = String(c.id).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'concept';
  const folder = path.join(DIRS.tmp, `manual-concept-${safeId}`);
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });

  const prompt = buildBikiniAnalysisPrompt({
    authorName: c.authorName || '',
    caption: c.caption || '',
    batchIndexes: validPhotos.map((p) => p.index),
    includeConceptMeta: true,
  });

  const promptFile = path.join(folder, '00_PROMPT_PHAN_TICH.txt');
  fs.writeFileSync(promptFile, prompt + '\n', 'utf8');

  const files = ['00_PROMPT_PHAN_TICH.txt'];
  for (let i = 0; i < validPhotos.length; i++) {
    const p = validPhotos[i];
    const ext = path.extname(p.rawPath) || '.jpg';
    const fname = `${String(p.index || i + 1).padStart(2, '0')}${ext}`;
    fs.copyFileSync(p.rawPath, path.join(folder, fname));
    files.push(fname);
  }

  const opened = openFolder ? openFolderInExplorer(folder) : false;
  return {
    ok: true,
    opened,
    conceptId: c.id,
    folder,
    files,
    photoCount: validPhotos.length,
    prompt,
    chatgptUrl: 'https://chatgpt.com/',
  };
}

/**
 * Đọc JSON 6 lớp mà người dùng copy từ ChatGPT cá nhân, lọc sạch từ nhạy cảm & lưu vào Concept.
 */
export function applyManualConceptAnalysis(id, { rawText = '', modelLabel = '6.3 Astra' } = {}) {
  const c = getFbConcept(id);
  if (!c) throw new Error('Không tìm thấy Concept Facebook này');
  const text = String(rawText || '').trim();
  if (!text) throw new Error('Vui lòng dán câu trả lời JSON từ ChatGPT vào ô trước khi lưu.');

  const parsed = parseConceptAnalysisJson(text);
  if (!parsed || !Array.isArray(parsed.photos) || !parsed.photos.length) {
    throw new Error('Không đọc được JSON hợp lệ có mảng "photos". Hãy copy nguyên khối ```json ... ``` từ ChatGPT.');
  }

  const analyzedBy = `chatgpt-manual:${String(modelLabel || '6.3 Astra').trim()}`;
  const rows = parsed.photos;
  c.photos.forEach((p, pos) => {
    const matched = rows.find((r) => Number(r?.photoIndex) === p.index) || rows[pos] || null;
    if (!matched) return;
    const normalized = normalizeBlueprint({ ...matched, analyzedBy, aiAnalyzed: true }, p.index);
    for (const field of ['bottomCropBoundary', 'cameraPrompt', 'expressionPrompt', 'propsPrompt', 'lightingPrompt', 'posePrompt', 'sceneAnchor']) {
      if (normalized[field]) normalized[field] = sanitizePolicySafeText(normalized[field]);
    }
    p.blueprint = normalized;
    if (typeof p.selected !== 'boolean') p.selected = true;
  });

  if (!c.titleEdited && parsed.conceptTitleVi) {
    c.title = String(parsed.conceptTitleVi).trim().slice(0, 80);
  }
  if (SCENE_TAGS.includes(parsed.sceneTag)) {
    c.sceneTag = parsed.sceneTag;
  }
  c.analysisEngine = analyzedBy;
  c.updatedAt = Date.now();
  save();
  return viewFbConcept(c);
}
