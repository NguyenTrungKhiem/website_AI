// Tự động chọn KOL (kol-nu / kol-nam) và xoay vòng bối cảnh tăng dần (1-2-3-4-5 -> 6-7-8 -> quay lại #1)
// riêng cho từng tab Nữ ('anh-model') và Nam ('anh-model-nam').
import fs from 'node:fs';
import path from 'node:path';
import { db, save, DIRS, newId } from './db.js';
import { isCleanedBackgroundAsset, sanitizeBgSlug } from './cleanedBackgrounds.js';
import { stripDiacritics } from './shopeeKeywordMap.js';

const MODEL_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.jfif', '.jif', '.jpe']);

function normalizedStem(nameOrPath) {
  const base = path.basename(String(nameOrPath || '')).trim();
  const stem = base.replace(/\.(png|jpe?g|webp|gif|bmp|jfif|jif|jpe)$/i, '');
  return stripDiacritics(stem).toLowerCase().replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
}

/**
 * Quét thư mục data/assets/ để tự đăng ký các file kol-nu.* / kol-nam.* (nếu người dùng chép thẳng vào thư mục thay vì tải qua web).
 */
export function syncDiskKols() {
  if (!fs.existsSync(DIRS.assets)) return [];
  const entries = fs.readdirSync(DIRS.assets, { withFileTypes: true });
  const registeredPaths = new Set(
    db.assets
      .filter((a) => a?.path)
      .map((a) => path.resolve(a.path).toLowerCase()),
  );

  const added = [];
  for (const ent of entries) {
    if (!ent.isFile()) continue;
    const ext = path.extname(ent.name).toLowerCase();
    if (!MODEL_EXTS.has(ext)) continue;
    const stem = normalizedStem(ent.name);
    if (!/^kol-(nu|nam)(?:$|[-0-9])/.test(stem)) continue;

    const fullPath = path.join(DIRS.assets, ent.name);
    const normPath = path.resolve(fullPath).toLowerCase();
    if (registeredPaths.has(normPath)) continue;

    let mtime = Date.now();
    try { mtime = Math.round(fs.statSync(fullPath).mtimeMs) || mtime; } catch {}

    const asset = {
      id: newId(),
      kind: 'model',
      name: ent.name,
      path: fullPath,
      createdAt: mtime,
    };
    db.assets.unshift(asset);
    registeredPaths.add(normPath);
    added.push(asset);
  }
  if (added.length) save();
  return added;
}

/**
 * Tự động tìm ảnh KOL mặc định theo giới tính: `kol-nu` (tab Nữ) hoặc `kol-nam` (tab Nam).
 */
export function resolveDefaultKol(gender = 'female') {
  syncDiskKols();
  const target = gender === 'male' ? 'kol-nam' : 'kol-nu';
  const candidates = db.assets.filter(
    (a) => a.kind === 'model' && !a.staging && a.path && fs.existsSync(a.path),
  );

  const exact = candidates.find((a) => normalizedStem(a.name) === target || normalizedStem(a.path) === target);
  const prefixed = exact || candidates.find((a) => normalizedStem(a.name).startsWith(target) || normalizedStem(a.path).startsWith(target));

  if (!prefixed) {
    return {
      asset: null,
      assetId: null,
      name: null,
      warning: `Chưa tìm thấy ảnh model tên "${target}" (hãy đặt file ${target}.jpg trong data/assets/ hoặc tải lên thư viện Model).`,
    };
  }
  return {
    asset: prefixed,
    assetId: prefixed.id,
    name: prefixed.name,
    warning: '',
  };
}

function bgGroupKey(asset, allById) {
  if (asset?.cleanedFromAssetId && allById?.has(asset.cleanedFromAssetId)) {
    const src = allById.get(asset.cleanedFromAssetId);
    return sanitizeBgSlug(src.name, src.id).replace(/_/g, '-');
  }
  const baseSlug = asset?.cleanedFromName || sanitizeBgSlug(asset?.name, asset?.id);
  return String(baseSlug || '').replace(/_/g, '-');
}

/**
 * Liệt kê danh sách bối cảnh duy nhất (khử trùng ảnh gốc + bản sạch cleaned_bg__* theo slug / cleanedFromAssetId, ưu tiên giữ bản đã sạch).
 * Thứ tự sắp xếp ổn định theo thời gian tạo gốc tăng dần: #1, #2, #3...
 */
export function listUniqueBackgrounds() {
  const rawList = db.assets.filter(
    (a) => a.kind === 'background' && !a.staging && a.path && fs.existsSync(a.path),
  );
  const allById = new Map(db.assets.map((a) => [a.id, a]));

  const groups = new Map();
  for (const a of rawList) {
    const slug = bgGroupKey(a, allById);
    if (!groups.has(slug)) groups.set(slug, []);
    groups.get(slug).push(a);
  }

  const normalized = [];
  for (const [slug, arr] of groups.entries()) {
    const cleaned = arr.find((a) => isCleanedBackgroundAsset(a));
    // Ưu tiên bản sạch để không tốn công/credit làm sạch lại; ưu tiên ảnh tạo mới nhất trong nhóm sạch
    const rep = cleaned || arr[0];
    const orderAt = Math.min(...arr.map((a) => Number(a.createdAt) || 0));
    normalized.push({
      slug,
      asset: rep,
      id: rep.id,
      name: rep.name,
      isCleaned: isCleanedBackgroundAsset(rep),
      orderAt,
    });
  }

  normalized.sort((a, b) => (a.orderAt - b.orderAt) || a.slug.localeCompare(b.slug));
  return normalized.map((item, i) => ({ ...item, index: i + 1 }));
}

export function getBackgroundCursor(workflowId = 'anh-model') {
  const raw = Number(db.bgRotation?.[workflowId]?.cursor || 0);
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 0;
}

/**
 * Lấy N bối cảnh kế tiếp từ con trỏ hiện tại của tab (`anh-model` hoặc `anh-model-nam`), tự quay vòng về #1 khi hết vòng.
 */
export function pickNextBackgrounds(workflowId = 'anh-model', count = 5, { commit = false } = {}) {
  const list = listUniqueBackgrounds();
  const total = list.length;
  if (!total) {
    return { ids: [], items: [], total: 0, cursor: 0, nextCursor: 0, startNumber: 0, endNumber: 0, wrapped: false };
  }

  const n = Math.max(1, Math.min(Number(count) || 1, total));
  const start = getBackgroundCursor(workflowId) % total;
  const items = [];
  for (let i = 0; i < n; i++) {
    items.push(list[(start + i) % total]);
  }
  const nextCursor = (start + n) % total;
  const wrapped = start + n > total;

  if (commit) {
    db.bgRotation ||= {};
    db.bgRotation[workflowId] = {
      cursor: nextCursor,
      lastPickedIds: items.map((x) => x.id),
      lastPickedSlugs: items.map((x) => x.slug),
      updatedAt: Date.now(),
    };
    save();
  }

  return {
    ids: items.map((x) => x.id),
    items: items.map(({ id, index, slug, name, isCleaned }) => ({ id, index, slug, name, isCleaned })),
    total,
    cursor: start,
    nextCursor,
    startNumber: items[0].index,
    endNumber: items.at(-1).index,
    wrapped,
  };
}

/**
 * Tiến con trỏ bối cảnh cho tab sau khi khởi tạo 1 lần chạy (createRun) để lần sau nối tiếp ngay bối cảnh kế tiếp.
 */
export function commitBackgroundUsage(workflowId, usedBgIds = []) {
  if (workflowId !== 'anh-model' && workflowId !== 'anh-model-nam') return null;
  const list = listUniqueBackgrounds();
  const total = list.length;
  if (!total || !Array.isArray(usedBgIds) || !usedBgIds.length) return null;

  const byId = new Map(list.map((it, idx) => [it.id, idx]));
  const bySlug = new Map(list.map((it, idx) => [it.slug, idx]));
  const allById = new Map(db.assets.map((a) => [a.id, a]));

  let lastIdx = -1;
  const usedSlugs = [];
  for (const bgId of usedBgIds) {
    let idx = byId.has(bgId) ? byId.get(bgId) : -1;
    let slug = null;
    if (idx >= 0) {
      slug = list[idx].slug;
    } else {
      const a = db.assets.find((x) => x.id === bgId);
      if (a) {
        slug = bgGroupKey(a, allById);
        if (bySlug.has(slug)) idx = bySlug.get(slug);
      }
    }
    if (idx >= 0) {
      lastIdx = idx;
      if (slug) usedSlugs.push(slug);
    }
  }

  if (lastIdx < 0) return null;
  const nextCursor = (lastIdx + 1) % total;
  db.bgRotation ||= {};
  db.bgRotation[workflowId] = {
    cursor: nextCursor,
    lastPickedIds: usedBgIds.slice(),
    lastPickedSlugs: usedSlugs,
    updatedAt: Date.now(),
  };
  save();
  return db.bgRotation[workflowId];
}

export function resetBackgroundCursor(workflowId = 'anh-model', cursor = 0) {
  const list = listUniqueBackgrounds();
  const safeCursor = list.length ? ((Math.max(0, Math.floor(Number(cursor) || 0))) % list.length) : 0;
  db.bgRotation ||= {};
  db.bgRotation[workflowId] = {
    ...(db.bgRotation[workflowId] || {}),
    cursor: safeCursor,
    updatedAt: Date.now(),
  };
  save();
  return getLookbookAutoSetup(workflowId);
}

export function getLookbookAutoSetup(workflowId = 'anh-model', count = 5) {
  const gender = (workflowId === 'anh-model-nam' || workflowId === 'fb-concept-nam' || workflowId === 'video-thoi-trang-khong-voice-nam') ? 'male' : 'female';
  const kol = resolveDefaultKol(gender);
  const backgrounds = pickNextBackgrounds(workflowId, count, { commit: false });
  return {
    workflowId,
    gender,
    kol: { assetId: kol.assetId, name: kol.name, warning: kol.warning },
    backgrounds,
    uniqueBackgroundCount: backgrounds.total,
    cursor: backgrounds.cursor,
  };
}
