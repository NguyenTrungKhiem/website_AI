// Quản lý lưu trữ & tái sử dụng ảnh bối cảnh đã làm sạch bằng quy tắc tên file (cleaned_bg__<slug>.<ext>).
// Khi một bối cảnh đã được làm sạch, file được lưu vào data/cleaned-backgrounds/ với tiền tố cleaned_bg__.
// Lần sau chọn lại ảnh sạch (từ thư viện hoặc tải lại từ máy) hoặc chọn lại ảnh gốc tương ứng -> tự dùng lại, không tạo job Flow mới.
import fs from 'node:fs';
import path from 'node:path';
import { db, save, DIRS, newId } from './db.js';

export const CLEANED_BG_PREFIX = 'cleaned_bg__';
const CLEANED_BG_EXTS = ['.png', '.jpg', '.jpeg', '.webp'];

function stripVietnameseDiacritics(str) {
  return String(str || '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Chuẩn hoá tên file gốc thành slug an toàn cho Windows/URL để đặt tên file bối cảnh sạch.
 * Bỏ phần mở rộng, bỏ tiền tố sạch cũ ("cleaned_bg__", "Bối cảnh sạch (#N) – "), bỏ dấu tiếng Việt.
 */
export function sanitizeBgSlug(name, fallbackId = '') {
  let raw = String(name || '').trim();
  // Nếu truyền đường dẫn đầy đủ thì lấy basename
  raw = path.basename(raw);
  // Bỏ phần mở rộng nếu là ảnh
  raw = raw.replace(/\.(png|jpe?g|webp|gif|bmp|jfif|jif|jpe)$/i, '');
  // Bỏ tiền tố cũ để tránh lặp cleaned_bg__cleaned_bg__...
  raw = raw
    .replace(/^cleaned_bg__+/i, '')
    .replace(/^b[oố]i\s*c[aả]nh\s*s[aạ]ch(?:\s*#\d+)?\s*[–—-]\s*/i, '')
    .replace(/^b[oố]i\s*c[aả]nh\s*[–—-]\s*/i, '');

  const slug = stripVietnameseDiacritics(raw)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/[-_]{2,}/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 80);

  if (slug) return slug;
  const fb = String(fallbackId || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 16);
  return fb || 'bg';
}

/**
 * Tạo tên file chuẩn cho bối cảnh đã làm sạch: cleaned_bg__<slug><ext>
 */
export function cleanedBgFilename(originalName, ext = '.png', fallbackId = '') {
  let normExt = String(ext || '.png').toLowerCase();
  if (!normExt.startsWith('.')) normExt = '.' + normExt;
  if (['.jfif', '.jif', '.jpe'].includes(normExt)) normExt = '.jpg';
  if (!CLEANED_BG_EXTS.includes(normExt)) normExt = '.png';
  const slug = sanitizeBgSlug(originalName, fallbackId);
  return `${CLEANED_BG_PREFIX}${slug}${normExt}`;
}

/**
 * Kiểm tra tên file (hoặc đường dẫn) có phải ảnh bối cảnh đã làm sạch hay không.
 * Hỗ trợ chuẩn mới `cleaned_bg__*` và tương thích ngược `Bối cảnh sạch*`.
 */
export function isCleanedBackgroundFilename(nameOrPath) {
  if (!nameOrPath) return false;
  const base = path.basename(String(nameOrPath)).trim();
  if (!base) return false;
  if (/^cleaned_bg__/i.test(base)) return true;
  if (/^b[oố]i\s*c[aả]nh\s*s[aạ]ch/i.test(base)) return true;
  return false;
}

/**
 * Kiểm tra 1 bản ghi asset có phải là ảnh bối cảnh đã làm sạch hay không.
 */
export function isCleanedBackgroundAsset(asset) {
  if (!asset) return false;
  if (asset.isCleanedBackground === true) return true;
  if (asset.kind === 'background' && (isCleanedBackgroundFilename(asset.name) || isCleanedBackgroundFilename(asset.path))) {
    return true;
  }
  return false;
}

function fileExists(p) {
  return Boolean(p && fs.existsSync(p));
}

/**
 * Tạo đường dẫn lưu file không ghi đè khi người dùng upload trực tiếp 1 file cleaned_bg__... từ máy.
 */
export function uniqueCleanedBgUploadPath(originalName, fallbackExt = '.png') {
  fs.mkdirSync(DIRS.cleanedBackgrounds, { recursive: true });
  const baseName = cleanedBgFilename(originalName, path.extname(originalName) || fallbackExt);
  let candidate = path.join(DIRS.cleanedBackgrounds, baseName);
  if (!fs.existsSync(candidate)) return { fileName: baseName, filePath: candidate };
  const ext = path.extname(baseName);
  const stem = baseName.slice(0, -ext.length);
  const suffix = newId().slice(0, 6);
  const altName = `${stem}_${suffix}${ext}`;
  return { fileName: altName, filePath: path.join(DIRS.cleanedBackgrounds, altName) };
}

/**
 * Tra cứu ảnh bối cảnh đã làm sạch tương ứng với `rawAsset`:
 * 1. Chính `rawAsset` đã là bối cảnh sạch (theo cờ hoặc tên file `cleaned_bg__*` / `Bối cảnh sạch*`).
 * 2. Trong `db.assets` đã có bản sạch liên kết từ `rawAsset.id` hoặc trùng slug tên gốc.
 * 3. Trong thư mục `data/cleaned-backgrounds/` đã có sẵn file `cleaned_bg__<slug>.(png|jpg|jpeg|webp)`
 *    -> tự động đăng ký vào `db.assets` để tái sử dụng ngay.
 * Trả về `{ asset, reused: true, reason }` hoặc `null` nếu chưa có (cần gọi Flow làm sạch).
 */
export function findExistingCleanedBackground(rawAsset) {
  if (!rawAsset) return null;

  // 1. Bản thân ảnh đã chọn chính là ảnh bối cảnh đã làm sạch
  if (isCleanedBackgroundAsset(rawAsset) && fileExists(rawAsset.path)) {
    if (!rawAsset.isCleanedBackground) {
      rawAsset.isCleanedBackground = true;
      save();
    }
    return { asset: rawAsset, reused: true, reason: 'already_clean' };
  }

  const targetSlug = sanitizeBgSlug(rawAsset.name, rawAsset.id);

  // 2. Tìm trong db.assets các ảnh bối cảnh đã làm sạch khớp id nguồn hoặc slug tên file
  const bySourceId = db.assets.find(
    (a) => a.kind === 'background' && !a.staging && a.cleanedFromAssetId === rawAsset.id && fileExists(a.path),
  );
  if (bySourceId) {
    if (!bySourceId.isCleanedBackground) {
      bySourceId.isCleanedBackground = true;
      save();
    }
    return { asset: bySourceId, reused: true, reason: 'cached_asset' };
  }

  const bySlug = db.assets.find((a) => {
    if (a.kind !== 'background' || a.staging || !fileExists(a.path)) return false;
    if (!isCleanedBackgroundAsset(a)) return false;
    const cleanedSlug = a.cleanedFromName || sanitizeBgSlug(a.name, a.id);
    return cleanedSlug === targetSlug;
  });
  if (bySlug) {
    if (!bySlug.isCleanedBackground) {
      bySlug.isCleanedBackground = true;
      save();
    }
    return { asset: bySlug, reused: true, reason: 'cached_name' };
  }

  // 3. Quét trực tiếp thư mục data/cleaned-backgrounds/ theo quy tắc tên file cleaned_bg__<slug>.<ext>
  if (fs.existsSync(DIRS.cleanedBackgrounds)) {
    for (const ext of CLEANED_BG_EXTS) {
      const fileName = `${CLEANED_BG_PREFIX}${targetSlug}${ext}`;
      const diskPath = path.join(DIRS.cleanedBackgrounds, fileName);
      if (fs.existsSync(diskPath)) {
        // Kiểm tra xem path này đã nằm trong db.assets chưa
        let asset = db.assets.find((a) => a.path && path.resolve(a.path) === path.resolve(diskPath));
        if (!asset) {
          asset = {
            id: newId(),
            kind: 'background',
            name: fileName,
            path: diskPath,
            createdAt: Date.now(),
            isCleanedBackground: true,
            cleanedFromAssetId: rawAsset.id,
            cleanedFromName: targetSlug,
          };
          db.assets.unshift(asset);
          save();
        } else if (!asset.isCleanedBackground) {
          asset.isCleanedBackground = true;
          asset.staging = false;
          save();
        }
        return { asset, reused: true, reason: 'cached_file' };
      }
    }
  }

  return null;
}

/**
 * Lưu kết quả ảnh bối cảnh vừa làm sạch vào `data/cleaned-backgrounds/cleaned_bg__<slug><ext>`
 * và đăng ký (hoặc cập nhật) bản ghi trong `db.assets`.
 */
export function saveCleanedBackground({ sourceAsset, outputPath, flowTitle = null, runId = null }) {
  if (!outputPath || !fs.existsSync(outputPath)) {
    throw new Error('File kết quả bối cảnh sạch không tồn tại');
  }
  fs.mkdirSync(DIRS.cleanedBackgrounds, { recursive: true });
  const ext = path.extname(outputPath).toLowerCase() || '.png';
  const slug = sanitizeBgSlug(sourceAsset?.name, sourceAsset?.id || newId());
  const fileName = cleanedBgFilename(sourceAsset?.name || slug, ext, sourceAsset?.id);
  const dest = path.join(DIRS.cleanedBackgrounds, fileName);

  fs.copyFileSync(outputPath, dest);

  // Nếu đã có bản ghi cùng đường dẫn trên đĩa -> cập nhật thay vì nhân bản rác trong thư viện
  const existing = db.assets.find((a) => a.path && path.resolve(a.path) === path.resolve(dest));
  if (existing) {
    existing.kind = 'background';
    existing.name = fileName;
    existing.staging = false;
    existing.isCleanedBackground = true;
    existing.cleanedFromAssetId = sourceAsset?.id || existing.cleanedFromAssetId || null;
    existing.cleanedFromName = slug;
    existing.flowTitle = flowTitle || existing.flowTitle || null;
    existing.runId = runId || existing.runId || null;
    existing.updatedAt = Date.now();
    save();
    return existing;
  }

  const asset = {
    id: newId(),
    kind: 'background',
    name: fileName,
    path: dest,
    createdAt: Date.now(),
    isCleanedBackground: true,
    cleanedFromAssetId: sourceAsset?.id || null,
    cleanedFromName: slug,
    flowTitle: flowTitle || null,
    runId: runId || null,
  };
  db.assets.unshift(asset);
  save();
  return asset;
}
