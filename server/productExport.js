// Mã sản phẩm trên ảnh kết quả & xuất Excel cho DiamondShop — quy trình chỉ làm ảnh "Ảnh model mặc đồ" (mode 'input'):
// mỗi ảnh trang phục trong ô "Ảnh trang phục (chọn nhiều)" là 1 sản phẩm = 1 dòng Excel.
// - productInputsOf(workflowId): quy trình nào có bảng "Mã & sản phẩm" (inputs có kind 'product' + multiple). Các quy trình
//   video (Thay trang phục, Video bán hàng thời trang…) KHÔNG đi qua đây — mã của chúng in vào video qua prompt (productCodes.js).
// - productItemsOf(run): danh sách mục sản phẩm của lần chạy (key = id ảnh trang phục) + job render ảnh model mặc bộ đó.
// - buildProductRows(run): mỗi mục -> 1 dòng (mã, tên, giá, mô tả, ảnh, link Shopee…), lấy từ run.products (người dùng đã sửa)
//   -> asset.product (metadata lúc bóc link; ảnh làm sạch bằng Flow / sao chép kế thừa từ ảnh gốc qua fromAssetId) -> asset.name.
// - Mã dùng CHUNG sổ mã với video thời trang (productCodes.js): dạng LOAI_SO (VAY_01…), lưu ở asset.productCode của ảnh trang
//   phục, ảnh sinh từ ảnh đó dùng lại mã. suggestProductCode(title) = số kế tiếp của tiền tố đoán theo tên.
// - saveRunProducts(run, products): lưu run.products + PNG khung mã (vẽ ở trình duyệt), cấp/đổi mã trên ảnh trang phục
//   (assignCode), ghi ngược metadata để ảnh tự mang đủ tên / giá / link.
// - codedImagesOf(run) / ensureCodedImages(run): in khung mã lên từng ảnh kết quả thành file riêng (ảnh gốc giữ nguyên) và biết
//   khi nào phải in lại (anh-model.js stage 'badge' + sync).
// - buildWorkbook(rows): workbook exceljs 6 cột (PRODUCT_COLUMNS): Mã sản phẩm · Giá (đ) · Tên sản phẩm · Ảnh (ĐÚNG 1 ảnh = ảnh model
//   đã render, bản có mã nếu đã in, nhúng vào ô + tên file) · Hoa hồng Shopee (đ) · Link Shopee Aff.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import { MODEL_OUTFIT_SLOTS, SLOT_ORDER } from './workflows/anh-model-schema.js';
import { db, save, DIRS, mediaUrl } from './db.js';
import { imageThumb, probe, overlayBadges } from './ffmpeg.js';
import { cleanGeminiWatermarkImage } from './geminiWatermark.js';
import { plainDescription } from './productScraper.js';
import { normalizeCode, isValidCode, prefixFor, nextCode, nextCodeForPrefix, normalizePrefix, codeOfAsset, assignCode } from './productCodes.js';
import { WORKFLOWS } from './workflows/index.js';

// ---------- File Excel: 6 cột, đúng thứ tự ----------
export const SHEET_NAME = 'San pham';
export const PRODUCT_COLUMNS = ['Mã sản phẩm', 'Giá (đ)', 'Tên sản phẩm', 'Ảnh', 'Hoa hồng Shopee (đ)', 'Link Shopee Aff'];
const COLUMN_WIDTHS = [14, 14, 48, 30, 20, 42];
const IMAGE_COL = PRODUCT_COLUMNS.indexOf('Ảnh'); // 0-based
const AFF_COL = PRODUCT_COLUMNS.indexOf('Link Shopee Aff'); // 0-based
const isHttp = (u) => typeof u === 'string' && /^https?:\/\/[^\s]+$/i.test(u.trim());
// Ảnh render dọc 9:16 nhúng trong ô "Ảnh": 108×192px; dòng cao 150pt (= 200px) để chứa
const IMAGE_EXT = { width: 108, height: 192 };
const ROW_HEIGHT_PT = 150;
// URL ảnh ghi trong ô khi không biết host (test); server truyền baseUrl theo request
export const DEFAULT_BASE_URL = 'http://localhost:3001';

// Vị trí mặc định của khung mã đơn lẻ: tâm khung ở giữa theo chiều ngang, 12% chiều cao tính từ trên (phía trên đầu nhân vật)
export const DEFAULT_BADGE = { x: 0.5, y: 0.12, scale: 1 };
// Logo thương hiệu đè góc phải dưới (che logo Gemini trên ảnh 2K)
export const DEFAULT_BRAND_LOGO = {
  enabled: false,
  type: 'image', // 'image' | 'text'
  assetId: null,
  text: '',
  x: 0.905,
  y: 0.95,
  scale: 1,
  opacity: 1,
  coverGemini: true,
  file: null,
  hash: null,
  frameWidth: null,
};
export const VALID_BADGE_STYLES = [
  'laurel_script',
  'great_vibes',
  'parisienne',
  'allura',
  'sacramento',
  'dancing_script',
  'cormorant',
  'cinzel',
  'boutique_female',
  'editorial_serif',
  'modern_male',
  'classic',
];
export const VALID_BADGE_FRAMES = ['none', 'laurel_wreath', 'botanical_corners', 'vine_arch', 'floral_oval', 'boutique_pill'];
export const VALID_BADGE_TONES = ['light', 'champagne', 'ink'];
const safeFilePart = (s) => String(s || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'item';
const clampNum = (v, lo, hi, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};

export function normalizeBrandLogo(raw, fallback = DEFAULT_BRAND_LOGO) {
  const f = fallback && typeof fallback === 'object' ? fallback : DEFAULT_BRAND_LOGO;
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : !!f.enabled,
    type: src.type === 'text' ? 'text' : src.type === 'image' ? 'image' : (f.type === 'text' ? 'text' : 'image'),
    assetId: src.assetId !== undefined ? (src.assetId ? String(src.assetId) : null) : (f.assetId || null),
    text: src.text !== undefined ? String(src.text || '').trim().slice(0, 80) : (f.text || ''),
    x: Math.round(clampNum(src.x, 0, 1, f.x ?? DEFAULT_BRAND_LOGO.x) * 1000) / 1000,
    y: Math.round(clampNum(src.y, 0, 1, f.y ?? DEFAULT_BRAND_LOGO.y) * 1000) / 1000,
    scale: Math.round(clampNum(src.scale, 0.3, 3, f.scale ?? 1) * 100) / 100,
    opacity: Math.round(clampNum(src.opacity, 0.2, 1, f.opacity ?? 1) * 100) / 100,
    coverGemini: typeof src.coverGemini === 'boolean' ? src.coverGemini : (f.coverGemini !== false),
    file: exists(src.file) ? src.file : exists(f.file) ? f.file : null,
    hash: src.hash || f.hash || null,
    frameWidth: Number(src.frameWidth) > 0 ? Math.round(Number(src.frameWidth)) : (Number(f.frameWidth) > 0 ? Math.round(Number(f.frameWidth)) : null),
  };
}

/** Cấu hình logo thương hiệu mặc định (ưu tiên bản người dùng lưu riêng cho lookbook, hoặc lấy từ Cài đặt chung). */
export function defaultBrandLogoPrefs() {
  const saved = db.settings?.lookbookBrandLogo;
  if (saved && typeof saved === 'object') {
    const norm = normalizeBrandLogo(saved, DEFAULT_BRAND_LOGO);
    if (norm.type === 'image' && norm.assetId && !db.assets.some((a) => a.id === norm.assetId)) {
      norm.assetId = null;
    }
    return norm;
  }
  const settingsAsset = db.settings?.watermarkImageId
    ? db.assets.find((a) => a.id === db.settings.watermarkImageId && exists(a.path))
    : null;
  const settingsText = String(db.settings?.watermarkText || '').trim().slice(0, 80);
  return {
    ...DEFAULT_BRAND_LOGO,
    enabled: false,
    type: settingsAsset ? 'image' : settingsText ? 'text' : 'image',
    assetId: settingsAsset?.id || null,
    text: settingsText,
  };
}

/**
 * Tuỳ chọn kiểu chữ / khung hoa lá / màu sắc / logo thương hiệu của 1 lần chạy.
 * Mặc định Nữ dùng font chữ ký Laurel + vòng lá nguyệt quế; Nam dùng Space Grotesk + khung tối giản.
 */
export function badgePrefsOf(run) {
  const isMale = run?.workflow === 'anh-model-nam' || run?.workflow === 'fb-concept-nam' || run?.workflow === 'anh-ngoai-nam';
  const dfltStyle = isMale ? 'modern_male' : 'laurel_script';
  const dfltFrame = isMale ? 'boutique_pill' : 'laurel_wreath';
  const style = VALID_BADGE_STYLES.includes(run?.badgePrefs?.style) ? run.badgePrefs.style : dfltStyle;
  const frame = VALID_BADGE_FRAMES.includes(run?.badgePrefs?.frame) ? run.badgePrefs.frame : dfltFrame;
  const tone = VALID_BADGE_TONES.includes(run?.badgePrefs?.tone) ? run.badgePrefs.tone : 'light';
  const dfltLogo = defaultBrandLogoPrefs();
  const brandLogo = run?.badgePrefs?.brandLogo && typeof run.badgePrefs.brandLogo === 'object'
    ? normalizeBrandLogo(run.badgePrefs.brandLogo, dfltLogo)
    : { ...dfltLogo, enabled: false };
  return {
    showCode: run?.badgePrefs?.showCode !== false,
    style,
    frame,
    tone,
    softCase: typeof run?.badgePrefs?.softCase === 'boolean' ? run.badgePrefs.softCase : !isMale,
    showSlotPrefix: run?.badgePrefs?.showSlotPrefix !== false,
    brandLogo,
  };
}

export function resolveBrandLogoOverlay(brandLogo) {
  if (!brandLogo?.enabled) return null;
  const x = r3(brandLogo.x, DEFAULT_BRAND_LOGO.x);
  const y = r3(brandLogo.y, DEFAULT_BRAND_LOGO.y);
  const scale = Math.round(clamp(num(brandLogo.scale, 1), 0.3, 3) * 100) / 100;
  const opacity = Math.round(clamp(num(brandLogo.opacity, 1), 0.2, 1) * 100) / 100;
  const coverGemini = brandLogo.coverGemini !== false;
  if (brandLogo.type === 'text') {
    if (!exists(brandLogo.file)) return null;
    return {
      kind: 'text',
      file: brandLogo.file,
      text: brandLogo.text || '',
      x,
      y,
      scale,
      opacity,
      coverGemini,
      frameWidth: brandLogo.frameWidth || null,
      hash: brandLogo.hash || path.basename(brandLogo.file),
    };
  }
  const asset = brandLogo.assetId ? db.assets.find((a) => a.id === brandLogo.assetId) : null;
  if (!asset || !exists(asset.path)) return null;
  let hash = asset.id;
  try {
    const st = fs.statSync(asset.path);
    hash = `${asset.id}-${st.size}-${Math.round(st.mtimeMs)}`;
  } catch {}
  return {
    kind: 'image',
    assetId: asset.id,
    file: asset.path,
    x,
    y,
    scale,
    opacity,
    coverGemini,
    hash,
  };
}

/**
 * Chia vị trí mặc định thông minh khi 1 ảnh render có 1..4+ mã sản phẩm:
 * - 1 món: giữa trên (50%, 11%)
 * - >= 2 món: Áo / Đồ bộ ở Trái trên (25%, 9%), Quần / Váy ở Phải trên (75%, 9%),
 *   Áo khoác & Túi ở tầng 2 hoặc góc đối xứng còn trống — không đè mặt, không đè nhau.
 */
export function defaultBadgeLayoutForOutfit(slotsPresent = []) {
  const list = (slotsPresent || []).filter(Boolean);
  if (!list.length) return {};
  if (list.length === 1) return { [list[0]]: { x: 0.5, y: 0.11, scale: 1 } };

  const anchors = {
    TL1: { x: 0.25, y: 0.09, scale: 0.72 },
    TR1: { x: 0.75, y: 0.09, scale: 0.72 },
    TL2: { x: 0.25, y: 0.16, scale: 0.72 },
    TR2: { x: 0.75, y: 0.16, scale: 0.72 },
  };
  const used = new Set();
  const take = (...order) => {
    for (const k of order) {
      if (!used.has(k)) { used.add(k); return { ...anchors[k] }; }
    }
    return { x: 0.5, y: 0.18, scale: 0.72 };
  };

  const out = {};
  if (list.includes('set')) out.set = take('TL1');
  if (list.includes('top')) out.top = take('TL1', 'TR1', 'TL2');
  if (list.includes('dress')) out.dress = take('TR1', 'TL1', 'TR2');
  if (list.includes('bottom')) out.bottom = take('TR1', 'TL1', 'TR2');
  if (list.includes('jacket')) out.jacket = take('TL1', 'TR1', 'TL2', 'TR2');
  if (list.includes('bag')) out.bag = take('TR1', 'TR2', 'TL2', 'TL1');
  for (const s of list) {
    if (!out[s]) out[s] = take('TL1', 'TR1', 'TL2', 'TR2');
  }
  return out;
}

export const shopeeProductUrl = (shopId, itemId) =>
  shopId && itemId && /^\d+$/.test(String(shopId)) && /^\d+$/.test(String(itemId)) ? `https://shopee.vn/product/${shopId}/${itemId}` : null;

const str = (v, max = 300) => (v == null ? '' : String(v).trim().slice(0, max));
// Số nguyên dương (> 0); chuỗi "224.640đ" / "224,640" -> 224640 (bỏ chấm/phẩy), 0 hoặc số âm -> null
export const posInt = (v) => {
  if (v === '' || v == null) return null;
  if (typeof v === 'number') {
    const n = Math.round(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  const raw = String(v).trim();
  if (!raw || raw.startsWith('-')) return null;
  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  const n = Number(digits);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const int = posInt;
const num = (v, dflt) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Number(v) : dflt);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r3 = (v, d) => Math.round((Number.isFinite(Number(v)) ? Number(v) : d) * 1000) / 1000;
const isHttps = (u) => typeof u === 'string' && /^https:\/\/[^\s]+$/i.test(u);
const uniq = (arr) => [...new Set(arr)];
const exists = (f) => !!f && fs.existsSync(f);
const rm = (f) => { if (exists(f)) fs.rmSync(f, { force: true }); };

// ---------- Mã sản phẩm (sổ mã chung productCodes.js) ----------
// Mã người dùng gõ / mã đã lưu -> dạng chuẩn LOAI_SO hoặc null nếu không hợp lệ (mã kiểu cũ "AO-1" cũng coi như chưa có)
export const sanitizeCode = (v) => {
  if (v == null || !String(v).trim()) return null;
  const c = normalizeCode(v);
  return isValidCode(c) ? c : null;
};
// VAY_03 -> VAY_04 (giữ số chữ số)
const bumpCode = (c) => c.replace(/(\d+)$/, (m) => String(Number(m) + 1).padStart(m.length, '0'));

/**
 * Gợi ý mã kế tiếp cho tên sản phẩm: tiền tố theo tên (váy/đầm -> VAY, áo -> AO… như video thời trang) + số lớn nhất đã dùng
 * trong sổ mã + 1; bỏ qua các mã trong `taken` (mã các dòng khác đang đặt trên giao diện, chưa lưu). KHÔNG ghi gì vào sổ —
 * mã chỉ được cấp cho ảnh khi lưu (saveRunProducts -> assignCode).
 */
export function suggestProductCode(title, { taken = new Set(), prefix = '', gender = null } = {}) {
  const p = normalizePrefix(prefix) || prefixFor(title, { gender });
  return nextCodeForPrefix(p, taken);
}

// ---------- Nguồn sản phẩm của quy trình ----------
/**
 * Quy trình có bảng "Mã & sản phẩm":
 * - Dạng mới (`wf.modelOutfits`): mỗi Bộ có 1..4+ sản phẩm (Áo, Quần, Váy, Đồ bộ, Áo khoác, Túi).
 * - Dạng cũ (`inputs` có `kind: 'product' && multiple`): mỗi ảnh trang phục là 1 sản phẩm.
 */
export function productInputsOf(workflowId) {
  const wf = WORKFLOWS[workflowId];
  if (!wf) return null;
  if (wf.modelOutfits) {
    return {
      mode: 'modelOutfits',
      key: wf.modelOutfits.key,
      gender: wf.modelOutfits.gender,
      slots: wf.modelOutfits.slots || MODEL_OUTFIT_SLOTS[wf.modelOutfits.gender] || [],
    };
  }
  const multi = (wf.inputs || []).find((i) => i.kind === 'product' && i.multiple);
  return multi ? { mode: 'input', primary: multi, extras: [] } : null;
}

export const runHasProducts = (run) => !!productInputsOf(run.workflow);

// Tên asset khi nhập từ link có dạng "Tên sản phẩm – ảnh 2" / "Tên.jpg" / "Tên (Flow) #2" -> lấy phần tên
const cleanAssetName = (name) =>
  String(name || '')
    .replace(/\s+[–-]\s+(ảnh|anh)\b.*$/i, '')
    .replace(/\.(jpe?g|png|webp|gif)$/i, '')
    .replace(/\s*\((Flow|Mặt sau Flow)\)(\s*#\d+)?$/, '')
    .trim();

// Chuỗi ảnh gốc: ảnh -> ảnh nó được làm sạch / sao chép / cắt từ (fromAssetId) -> … (tối đa 8 cấp, chặn vòng lặp)
function assetChain(asset) {
  const chain = [];
  const seen = new Set();
  let a = asset;
  while (a && !seen.has(a.id) && chain.length < 8) {
    chain.push(a);
    seen.add(a.id);
    a = a.fromAssetId ? db.assets.find((x) => x.id === a.fromAssetId) : null;
  }
  return chain;
}
const compact = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length)));

const isRealProductTitle = (t) => !!t && !/^Sản phẩm #\d+$/i.test(String(t).trim());

/**
 * Metadata sản phẩm của 1 ảnh: của chính nó, thiếu gì thì lấy từ ảnh gốc (ảnh làm sạch bằng Flow "làm mới ảnh", ảnh sao chép
 * giữ product của nguồn) — nếu vẫn thiếu hoặc title còn là placeholder, lấy thêm từ `db.shopBatches`. null = không có.
 */
export function productMetaOf(asset) {
  const chain = assetChain(asset);
  let meta = null;
  for (const a of chain) if (a?.product) meta = { ...a.product, ...compact(meta) };

  const chainIds = new Set(chain.map((a) => a.id));
  const wantItemId = meta?.itemId ? String(meta.itemId).trim() : '';
  let batchItem = null;
  for (const b of db.shopBatches || []) {
    for (const it of b?.items || []) {
      if ((it?.cleanedAssetId && chainIds.has(it.cleanedAssetId)) || (wantItemId && String(it?.itemId || '') === wantItemId)) {
        batchItem = it;
        break;
      }
    }
    if (batchItem) break;
  }

  if (batchItem) {
    const batchTitle = isRealProductTitle(batchItem.title) ? String(batchItem.title).trim() : '';
    const batchMeta = compact({
      title: batchTitle || undefined,
      rawTitle: isRealProductTitle(batchItem.rawTitle) ? String(batchItem.rawTitle).trim() : undefined,
      price: batchItem.price ?? undefined,
      url: batchItem.url || undefined,
      affiliateUrl: batchItem.affiliateUrl || undefined,
      platform: batchItem.platform || undefined,
      shopId: batchItem.shopId || undefined,
      itemId: batchItem.itemId || undefined,
      commission: batchItem.commission ?? undefined,
      commissionRateBps: batchItem.commissionRateBps ?? undefined,
      description: batchItem.description || undefined,
      features: Array.isArray(batchItem.features) && batchItem.features.length ? batchItem.features : undefined,
    });
    if (Object.keys(batchMeta).length) {
      meta = { ...batchMeta, ...compact(meta) };
      if (!isRealProductTitle(meta.title) && batchTitle) {
        meta.title = batchTitle;
      }
    }
  }
  return meta;
}
// URL ảnh gốc (CDN Shopee) mà ảnh này (hoặc ảnh nguồn của nó) được tải về từ đó
export function sourceUrlOf(asset) {
  return assetChain(asset).find((a) => isHttps(a.source))?.source || null;
}

/**
 * Các mục sản phẩm của lần chạy, theo thứ tự chọn:
 * - Dạng mới (`modelOutfits`): mỗi Bộ tách thành từng món đã nhập (1..4+ món), mỗi món có `key = "<outfitId>__<slot>"`,
 *   `outfitKey = outfitId`, `defaultBadge` chia vị trí thông minh Trái/Phải trên, cùng chung `outputJob`.
 * - Dạng cũ (`inputs.outfits`): mỗi ảnh là 1 Bộ = 1 mục (`key = outfitKey = assetId`).
 */
export function productItemsOf(run) {
  const pi = productInputsOf(run.workflow);
  if (!pi) return [];
  const jobsMap = run.stages?._jobs || {};
  const jobOf = (k) => db.jobs.find((j) => j.id === jobsMap[k]);

  if (pi.mode === 'modelOutfits' && Array.isArray(run.inputs?.modelOutfits) && run.inputs.modelOutfits.length) {
    const slotMetaByKey = Object.fromEntries((pi.slots || []).map((s) => [s.key, s]));
    const items = [];
    run.inputs.modelOutfits.forEach((outfit, pos) => {
      const outfitKey = outfit?.id || `o${pos + 1}`;
      const presentSlots = SLOT_ORDER.filter((s) => outfit?.items?.[s]);
      const layout = defaultBadgeLayoutForOutfit(presentSlots);
      const job = jobOf(`render:${pos}:${outfitKey}`) || (outfit.legacyAssetId ? jobOf(`render:${pos}:${outfit.legacyAssetId}`) : null);
      const outputJob = job?.status === 'done' && job.outputPath ? job : null;
      for (const slot of presentSlots) {
        const assetId = outfit.items[slot];
        const asset = db.assets.find((a) => a.id === assetId) || null;
        const slotMeta = slotMetaByKey[slot] || null;
        const key = `${outfitKey}__${slot}`;
        items.push({
          key,
          outfitKey,
          outfitIndex: pos + 1,
          outfitLabel: `Bộ ${pos + 1}`,
          outfitItemCount: presentSlots.length,
          slot,
          slotLabel: slotMeta?.label || slot,
          slotShort: slotMeta?.shortLabel || slot.toUpperCase(),
          defaultBadge: layout[slot] || DEFAULT_BADGE,
          index: items.length + 1,
          position: pos,
          label: `${slotMeta?.label ? `${slotMeta.label} · ` : ''}${cleanAssetName(asset?.name) || `Bộ ${pos + 1}`}`,
          assetId,
          outputJob,
          frameThumb: outputJob?.thumbPath || outputJob?.outputPath || null,
        });
      }
    });
    return items;
  }

  const primaryKey = pi.primary?.key || 'outfits';
  const ids = Array.isArray(run.inputs?.[primaryKey]) ? run.inputs[primaryKey] : [];
  const items = [];
  const seen = new Set();
  ids.forEach((assetId, pos) => {
    if (!assetId || seen.has(assetId)) return;
    seen.add(assetId);
    const asset = db.assets.find((a) => a.id === assetId) || null;
    const job = jobOf(`render:${pos}:${assetId}`);
    const outputJob = job?.status === 'done' && job.outputPath ? job : null;
    items.push({
      key: assetId,
      outfitKey: assetId,
      outfitIndex: pos + 1,
      outfitLabel: `Bộ ${pos + 1}`,
      outfitItemCount: 1,
      slot: null,
      slotLabel: null,
      slotShort: null,
      defaultBadge: DEFAULT_BADGE,
      index: items.length + 1,
      position: pos,
      label: cleanAssetName(asset?.name) || `Bộ ${pos + 1}`,
      assetId,
      outputJob,
      frameThumb: outputJob?.thumbPath || outputJob?.outputPath || null,
    });
  });
  return items;
}

/**
 * Dòng sản phẩm cho từng mục của lần chạy. `override` = { [key]: {...} } dữ liệu đang sửa trên giao diện (chưa lưu)
 * để xuất Excel thử mà không cần lưu / in lại.
 */
export function buildProductRows(run, { override = null } = {}) {
  const pi = productInputsOf(run.workflow);
  if (!pi) return [];
  const gender = (run.workflow === 'anh-model-nam' || run.workflow === 'fb-concept-nam' || run.workflow === 'anh-ngoai-nam')
    ? 'male'
    : (run.workflow === 'anh-model' || run.workflow === 'fb-concept-nu' || run.workflow === 'bikini-concept' || run.workflow === 'anh-ngoai-nu')
      ? 'female'
      : null;
  const wfName = WORKFLOWS[run.workflow]?.name || run.workflow;
  const modelAsset = run.inputs?.model ? db.assets.find((a) => a.id === run.inputs.model) : null;
  const modelName = cleanAssetName(modelAsset?.name) || 'model';
  const coded = Object.fromEntries(codedImagesOf(run).map((c) => [c.outfitKey, c]));
  const taken = new Set();
  const assetToCode = new Map();

  return productItemsOf(run).map((item) => {
    const asset = db.assets.find((a) => a.id === item.assetId) || null;
    const meta = asset ? productMetaOf(asset) : null;
    const savedRaw = run.products?.[item.key] || {};
    const s = { ...savedRaw, ...(override?.[item.key] || {}) };

    const name = str(s.name, 200) || str(meta?.title, 200) || cleanAssetName(asset?.name) || `Sản phẩm ${item.index}`;
    // Ảnh gốc Shopee (CDN) chỉ để hiện trên giao diện / tham khảo — Excel không còn xuất
    const images = uniq([asset && sourceUrlOf(asset), ...(meta?.images || [])].filter(isHttps)).slice(0, 6);

    // Mã: đã lưu cho dòng -> cùng asset đã chọn ở bộ trên (Mix & Match) -> mã trên ảnh -> metadata -> gợi ý
    const assetCode = asset ? codeOfAsset(asset.id) : null;
    const sharedCode = item.assetId ? assetToCode.get(item.assetId) : null;
    const savedCode = sanitizeCode(s.code) || assetCode || sanitizeCode(meta?.code) || sharedCode;
    const suggestedCode = savedCode || suggestProductCode(name, { taken, gender });
    const code = savedCode || suggestedCode;
    taken.add(code);
    if (item.assetId && code) assetToCode.set(item.assetId, code);

    const link = shopeeProductUrl(meta?.shopId, meta?.itemId);
    const badgeSaved = savedRaw.badge || {};
    const dfltBadge = item.defaultBadge || DEFAULT_BADGE;
    const badge = {
      x: clamp(num(s.badge?.x, num(badgeSaved.x, dfltBadge.x)), 0, 1),
      y: clamp(num(s.badge?.y, num(badgeSaved.y, dfltBadge.y)), 0, 1),
      scale: clamp(num(s.badge?.scale, num(badgeSaved.scale, dfltBadge.scale)), 0.3, 3),
      file: exists(badgeSaved.file) ? badgeSaved.file : null,
      hash: badgeSaved.hash || null,
      frameWidth: badgeSaved.frameWidth || null,
    };
    const out = item.outputJob;
    const cd = coded[item.outfitKey];
    const codedPath = cd?.current?.path || null;
    // Ảnh xuất Excel (cột "Ảnh", đúng 1 ảnh đã render): bản đã in mã -> ảnh kết quả; chưa render -> không có
    const renderPath = exists(codedPath) ? codedPath : exists(out?.outputPath) ? out.outputPath : null;
    // Hoa hồng: người dùng sửa trong bảng (null = chưa sửa) -> metadata lúc bóc link
    const commission = s.commission === undefined || s.commission === null ? posInt(meta?.commission) : posInt(s.commission);
    // Link Shopee Aff: đang sửa / đã lưu -> link Aff gốc gắn lúc bóc tách (kế thừa qua fromAssetId) -> link chuẩn / url gốc
    const affiliateUrl = s.affiliateUrl !== undefined && s.affiliateUrl !== null
      ? str(s.affiliateUrl, 2000)
      : (str(meta?.affiliateUrl, 2000) || link || str(meta?.url, 2000) || '');

    return {
      key: item.key,
      outfitKey: item.outfitKey,
      outfitIndex: item.outfitIndex,
      outfitLabel: item.outfitLabel,
      outfitItemCount: item.outfitItemCount,
      slot: item.slot,
      slotLabel: item.slotLabel,
      slotShort: item.slotShort,
      defaultBadge: dfltBadge,
      index: item.index,
      clipName: item.label,
      code,
      codeSaved: !!savedCode,
      suggestedCode,
      name,
      price: posInt(s.price) ?? posInt(meta?.price) ?? null,
      description: plainDescription(s.description ?? meta?.description ?? ''),
      commission,
      commissionRateBps: meta?.commissionRateBps ?? null,
      affiliateUrl: affiliateUrl || null,
      images,
      shopeeUrl: link || meta?.url || null,
      linkOk: !!link,
      platform: meta?.platform || null,
      shopId: meta?.shopId || null,
      itemId: meta?.itemId || null,
      note: `${wfName} – ${modelName} – ${item.outfitLabel}${item.slotLabel ? ` (${item.slotLabel})` : ''}`,
      badge,
      hasMeta: !!meta,
      renderPath,
      renderName: renderPath ? path.basename(renderPath) : null,
      renderUrl: renderPath ? mediaUrl(renderPath) : null,
      renderCoded: !!(renderPath && renderPath === codedPath),
      assetId: asset?.id || null,
      assetName: asset?.name || null,
      thumbUrl: asset ? mediaUrl(asset.path) : null,
      outputUrl: out ? mediaUrl(out.thumbPath) || mediaUrl(out.outputPath) : null,
      codedUrl: exists(codedPath) ? mediaUrl(codedPath) : null,
      codedStale: !!cd?.stale,
      frameUrl: mediaUrl(item.frameThumb) || null,
    };
  });
}

// Kích thước ảnh kết quả để trình duyệt vẽ PNG khung mã đúng độ phân giải: dò ảnh render đầu tiên đã xong;
// chưa có thì 720×1280 (ảnh của quy trình luôn dọc 9:16)
export async function frameSizeOf(run) {
  for (const item of productItemsOf(run)) {
    const f = item.outputJob?.outputPath;
    if (!exists(f)) continue;
    try {
      const p = await probe(f);
      if (p.width && p.height) return { width: p.width, height: p.height, probed: true };
    } catch {}
  }
  return { width: 720, height: 1280, probed: false };
}

// ---------- In mã lên ảnh kết quả (hỗ trợ 1 hoặc nhiều mã trên cùng 1 ảnh) ----------
/**
 * Gom các mục sản phẩm theo Bộ (`outfitKey`): mỗi Bộ tạo 1 ảnh "có mã" data/outputs/coded-<runId>-<outfitKey>.png
 * mang đồng thời tất cả khung mã (1..4+ mã) của các món đã đặt mã trong Bộ đó (ảnh render gốc giữ nguyên).
 */
export function codedImagesOf(run) {
  if (!productInputsOf(run.workflow)) return [];
  const prefs = badgePrefsOf(run);
  const showCode = prefs.showCode !== false;
  const brandLogo = resolveBrandLogoOverlay(prefs.brandLogo);
  const groups = new Map();
  for (const item of productItemsOf(run)) {
    const g = groups.get(item.outfitKey) || [];
    g.push(item);
    groups.set(item.outfitKey, g);
  }
  const result = [];
  for (const [outfitKey, groupItems] of groups.entries()) {
    const src = groupItems[0]?.outputJob?.outputPath || null;
    const isLegacySingle = groupItems.length === 1 && !groupItems[0].slot;
    const badges = [];
    const itemKeys = [];
    for (const item of groupItems) {
      itemKeys.push(item.key);
      if (!showCode) continue;
      const p = run.products?.[item.key];
      const b = p?.badge;
      const dflt = item.defaultBadge || DEFAULT_BADGE;
      if (p?.code && exists(b?.file)) {
        badges.push({
          key: item.key,
          code: p.code,
          slot: item.slot,
          file: b.file,
          x: r3(b.x, dflt.x),
          y: r3(b.y, dflt.y),
          hash: b.hash || path.basename(b.file),
          frameWidth: b.frameWidth || null,
        });
      }
    }
    const wanted = !!((badges.length || brandLogo) && exists(src));
    // Giữ nguyên định dạng sig cũ khi là run đơn giản 1 ảnh và không bật logo -> không làm các lần chạy cũ bị đánh dấu stale
    const sig = !wanted
      ? null
      : isLegacySingle && !brandLogo
        ? JSON.stringify({ c: badges[0].code, x: badges[0].x, y: badges[0].y, h: badges[0].hash, src })
        : JSON.stringify({
            src,
            badges: badges.map((b) => ({ k: b.key, c: b.code, x: b.x, y: b.y, h: b.hash })),
            ...(brandLogo
              ? {
                  logo: {
                    k: brandLogo.kind,
                    h: brandLogo.hash,
                    x: brandLogo.x,
                    y: brandLogo.y,
                    s: brandLogo.scale,
                    o: brandLogo.opacity,
                    cg: brandLogo.coverGemini,
                  },
                }
              : {}),
          });
    const cur = run.codedOutputs?.[outfitKey]
      || groupItems.map((it) => run.products?.[it.key]?.coded).find((c) => c?.path)
      || null;
    const have = !!(cur?.path && exists(cur.path));
    result.push({
      key: outfitKey,
      outfitKey,
      itemKeys,
      codes: badges.map((b) => b.code),
      code: badges.map((b) => b.code).join(' · ') || null,
      badges,
      brandLogo,
      hasLogo: !!brandLogo,
      src,
      wanted,
      sig,
      dest: path.join(DIRS.outputs, `coded-${run.id}-${safeFilePart(outfitKey)}.png`),
      current: have ? cur : null,
      stale: wanted ? !(have && cur.sig === sig) : have,
    });
  }
  return result;
}
export const codedImagesStale = (run) => codedImagesOf(run).some((c) => c.stale);

// In / in lại / dọn ảnh có mã & logo thương hiệu cho các Bộ stale. Trả về true nếu có gì đổi. (1 lệnh ffmpeg duy nhất)
export async function ensureCodedImages(run) {
  let changed = false;
  run.codedOutputs ||= {};
  for (const c of codedImagesOf(run)) {
    if (!c.stale) continue;
    if (!c.wanted) {
      if (run.codedOutputs[c.outfitKey]?.path) rm(run.codedOutputs[c.outfitKey].path);
      delete run.codedOutputs[c.outfitKey];
      for (const k of c.itemKeys) {
        const entry = run.products?.[k];
        if (entry?.coded?.path) rm(entry.coded.path);
        if (entry) entry.coded = null;
      }
      changed = true;
      continue;
    }
    const { width, height } = await probe(c.src).catch(() => ({ width: 0, height: 0 }));
    const overlays = [...c.badges];
    let delogoBox = null;
    if (c.brandLogo) {
      if (c.brandLogo.kind === 'image') {
        const targetWidth = Math.max(36, Math.round((width || 1080) * 0.14 * (c.brandLogo.scale || 1)));
        overlays.push({
          file: c.brandLogo.file,
          x: c.brandLogo.x,
          y: c.brandLogo.y,
          targetWidth,
          opacity: c.brandLogo.opacity,
        });
      } else {
        overlays.push({
          file: c.brandLogo.file,
          x: c.brandLogo.x,
          y: c.brandLogo.y,
          frameWidth: c.brandLogo.frameWidth,
          opacity: c.brandLogo.opacity,
        });
      }
    }
    // Tiền xử lý khử sạch ngôi sao Gemini không làm mờ bằng Reverse-Alpha trước khi in mã / logo shop
    let srcForOverlay = c.src;
    let cleanTmp = null;
    if (db.settings.autoCleanGeminiWatermark !== false || c.brandLogo?.coverGemini) {
      try {
        const ext = path.extname(c.src) || '.png';
        cleanTmp = path.join(DIRS.tmp, `coded-clean-${Date.now()}-${Math.random().toString(36).slice(2, 7)}${ext}`);
        const cleanRes = await cleanGeminiWatermarkImage(c.src, cleanTmp, { copyIfClean: false });
        if (cleanRes.applied && fs.existsSync(cleanTmp)) {
          srcForOverlay = cleanTmp;
        } else {
          cleanTmp = null;
        }
      } catch (e) {
        console.error('Tiền xử lý xoá sao Gemini trên ảnh mã lỗi:', e.message);
        cleanTmp = null;
      }
    }
    try {
      await overlayBadges({ src: srcForOverlay, badges: overlays, dest: c.dest, width, height, delogoBox });
    } finally {
      if (cleanTmp) rm(cleanTmp);
    }
    const record = { path: c.dest, sig: c.sig, codes: c.codes, hasLogo: !!c.brandLogo, at: Date.now() };
    run.codedOutputs[c.outfitKey] = record;
    for (const k of c.itemKeys) {
      if (run.products?.[k]) run.products[k].coded = record;
    }
    changed = true;
  }
  if (changed) save();
  return changed;
}

// ---------- Lưu ----------
const PNG_PREFIX = 'data:image/png;base64,';
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const MAX_PNG_BYTES = 4 * 1024 * 1024;

function decodePngDataUrl(dataUrl, destFile, { frameWidth = null, frameHeight = null, label = 'Ảnh khung mã' } = {}) {
  if (!String(dataUrl).startsWith(PNG_PREFIX)) throw new Error(`${label} phải là ảnh PNG (data URL)`);
  const buf = Buffer.from(String(dataUrl).slice(PNG_PREFIX.length), 'base64');
  if (!buf.length || buf.length > MAX_PNG_BYTES || !buf.subarray(0, 4).equals(PNG_MAGIC)) {
    throw new Error(`${label} không hợp lệ hoặc quá lớn`);
  }
  return {
    buf,
    file: destFile,
    hash: crypto.createHash('sha1').update(buf).digest('hex').slice(0, 10),
    frameWidth: int(frameWidth) || null,
    frameHeight: int(frameHeight) || null,
  };
}

/**
 * Lưu mã / tên / giá / mô tả / hoa hồng / khung mã cho từng mục + badgePrefs (style font, frame, tone, showSlotPrefix, brandLogo).
 * Cho phép dùng cùng 1 mã khi cùng 1 sản phẩm xuất hiện ở nhiều Bộ phối (Mix & Match), chỉ chặn trùng mã giữa 2 ảnh khác nhau.
 */
export function saveRunProducts(run, products, { badgePrefs = null, saveBrandLogoDefault = false } = {}) {
  if (!products || typeof products !== 'object' || Array.isArray(products)) throw new Error('Thiếu dữ liệu sản phẩm');
  if (!productInputsOf(run.workflow)) throw new Error('Quy trình này không có bảng Mã & sản phẩm');
  // Bước 1: kiểm tra & dựng toàn bộ dữ liệu mới trước, chưa ghi gì — một mục lỗi (mã trùng / PNG hỏng) thì không mục nào bị ghi dở
  const seenCodeOwner = new Map();
  const pending = [];
  for (const item of productItemsOf(run)) {
    const key = item.key;
    const p = products[key];
    if (!p || typeof p !== 'object') continue;
    const prev = run.products?.[key] || {};
    const raw = p.code == null ? '' : String(p.code).trim();
    const code = raw ? normalizeCode(raw) : null;
    if (raw && !isValidCode(code)) throw new Error(`Mã "${raw.slice(0, 40)}" không hợp lệ: cần dạng LOAI_SO, vd. VAY_01`);
    const assetOwner = item.assetId || key;
    if (code && seenCodeOwner.has(code) && seenCodeOwner.get(code) !== assetOwner) {
      throw new Error(`Mã ${code} đang được đặt cho 2 sản phẩm khác nhau — mỗi sản phẩm một mã`);
    }
    if (code) seenCodeOwner.set(code, assetOwner);
    if (code && item.assetId && codeOfAsset(item.assetId) !== code) {
      const owner = db.assets.find((a) => a.productCode === code && a.id !== item.assetId);
      if (owner) throw new Error(`Mã ${code} đã thuộc ảnh "${owner.name}"`);
    }

    const dflt = item.defaultBadge || DEFAULT_BADGE;
    const entry = {
      code: code || null,
      name: str(p.name, 200) || prev.name || null,
      price: p.price === undefined ? posInt(prev.price) : posInt(p.price),
      description: p.description === undefined ? prev.description ?? null : plainDescription(p.description),
      commission: p.commission === undefined ? posInt(prev.commission) : posInt(p.commission),
      affiliateUrl: p.affiliateUrl === undefined ? prev.affiliateUrl ?? null : (str(p.affiliateUrl, 2000) || ''),
      badge: { ...dflt, ...(prev.badge || {}) },
      coded: prev.coded || null,
      updatedAt: Date.now(),
    };
    const b = p.badge && typeof p.badge === 'object' ? p.badge : {};
    entry.badge.x = clamp(num(b.x, entry.badge.x), 0, 1);
    entry.badge.y = clamp(num(b.y, entry.badge.y), 0, 1);
    entry.badge.scale = clamp(num(b.scale, entry.badge.scale), 0.3, 3);
    let png = null;
    if (typeof b.png === 'string' && b.png.length) {
      png = decodePngDataUrl(b.png, path.join(DIRS.assets, `badge-${run.id}-${safeFilePart(key)}.png`), {
        frameWidth: b.frameWidth,
        frameHeight: b.frameHeight,
        label: 'Khung mã',
      });
    }
    pending.push({ item, key, code, entry, png });
  }

  let preparedBrandLogo = null;
  let brandLogoPng = null;
  if (badgePrefs && typeof badgePrefs === 'object' && badgePrefs.brandLogo && typeof badgePrefs.brandLogo === 'object') {
    const curLogo = badgePrefsOf(run).brandLogo || DEFAULT_BRAND_LOGO;
    const rawLogo = badgePrefs.brandLogo;
    preparedBrandLogo = normalizeBrandLogo(rawLogo, curLogo);
    if (typeof rawLogo.png === 'string' && rawLogo.png.length) {
      brandLogoPng = decodePngDataUrl(rawLogo.png, path.join(DIRS.assets, `badge-${run.id}-brandlogo.png`), {
        frameWidth: rawLogo.frameWidth,
        frameHeight: rawLogo.frameHeight,
        label: 'Logo thương hiệu',
      });
    } else if (curLogo.file && exists(curLogo.file)) {
      preparedBrandLogo.file = curLogo.file;
      preparedBrandLogo.hash = curLogo.hash;
      preparedBrandLogo.frameWidth = curLogo.frameWidth;
    } else {
      preparedBrandLogo.file = null;
      preparedBrandLogo.hash = null;
      preparedBrandLogo.frameWidth = null;
    }
  }

  // Bước 2: ghi
  if (badgePrefs && typeof badgePrefs === 'object') {
    const cur = badgePrefsOf(run);
    const showCode = typeof badgePrefs.showCode === 'boolean' ? badgePrefs.showCode : cur.showCode;
    const style = VALID_BADGE_STYLES.includes(badgePrefs.style) ? badgePrefs.style : cur.style;
    const frame = VALID_BADGE_FRAMES.includes(badgePrefs.frame) ? badgePrefs.frame : cur.frame;
    const tone = VALID_BADGE_TONES.includes(badgePrefs.tone) ? badgePrefs.tone : cur.tone;
    const softCase = typeof badgePrefs.softCase === 'boolean' ? badgePrefs.softCase : cur.softCase;
    const nextPrefs = { showCode, style, frame, tone, softCase, showSlotPrefix: badgePrefs.showSlotPrefix !== false };
    if (preparedBrandLogo) {
      if (brandLogoPng) {
        fs.writeFileSync(brandLogoPng.file, brandLogoPng.buf);
        preparedBrandLogo.file = brandLogoPng.file;
        preparedBrandLogo.hash = brandLogoPng.hash;
        preparedBrandLogo.frameWidth = brandLogoPng.frameWidth;
      }
      nextPrefs.brandLogo = preparedBrandLogo;
      if (saveBrandLogoDefault) {
        const defLogo = { ...preparedBrandLogo };
        if (defLogo.file && exists(defLogo.file)) {
          const defFile = path.join(DIRS.assets, 'brandlogo-default.png');
          if (defFile !== defLogo.file) fs.copyFileSync(defLogo.file, defFile);
          defLogo.file = defFile;
        }
        db.settings.lookbookBrandLogo = defLogo;
      }
    } else if (run.badgePrefs?.brandLogo) {
      nextPrefs.brandLogo = run.badgePrefs.brandLogo;
    }
    run.badgePrefs = nextPrefs;
  }
  run.products ||= {};
  for (const { item, key, code, entry, png } of pending) {
    if (png) {
      fs.writeFileSync(png.file, png.buf);
      entry.badge.file = png.file;
      entry.badge.hash = png.hash;
      entry.badge.frameWidth = png.frameWidth;
      entry.badge.frameHeight = png.frameHeight;
    }
    run.products[key] = entry;

    const asset = db.assets.find((a) => a.id === item.assetId);
    if (asset && code) {
      if (codeOfAsset(asset.id) !== code) assignCode(asset.id, code);
      asset.product = { ...(productMetaOf(asset) || {}), code };
    }
    if (asset && entry.name && entry.name !== (productMetaOf(asset)?.title || '')) {
      asset.product = { ...(productMetaOf(asset) || {}), title: entry.name };
    }
    if (asset && entry.commission != null && entry.commission !== productMetaOf(asset)?.commission) {
      asset.product = { ...(productMetaOf(asset) || {}), commission: entry.commission };
    }
    if (asset && entry.affiliateUrl !== null && entry.affiliateUrl !== undefined && entry.affiliateUrl !== (productMetaOf(asset)?.affiliateUrl || '')) {
      asset.product = { ...(productMetaOf(asset) || {}), affiliateUrl: entry.affiliateUrl };
    }
  }
  save();
  return buildProductRows(run);
}

// ---------- Excel ----------
// Thumbnail nhúng: đọc file local; file to hoặc không phải png/jpg (webp…) thì thu nhỏ bằng ffmpeg ra data/tmp
async function thumbImage(file) {
  if (!exists(file)) return null;
  const ext = path.extname(file).toLowerCase();
  const direct = ext === '.png' ? 'png' : ext === '.jpg' || ext === '.jpeg' ? 'jpeg' : ext === '.gif' ? 'gif' : null;
  try {
    if (direct && fs.statSync(file).size <= 250 * 1024) return { buffer: fs.readFileSync(file), extension: direct };
    const hash = crypto.createHash('md5').update(file + fs.statSync(file).mtimeMs).digest('hex').slice(0, 12);
    const dest = path.join(DIRS.tmp, `xlsx-thumb-${hash}.jpg`);
    if (!exists(dest)) await imageThumb(file, dest);
    return { buffer: fs.readFileSync(dest), extension: 'jpeg' };
  } catch {
    return direct ? { buffer: fs.readFileSync(file), extension: direct } : null;
  }
}

/**
 * Dựng workbook 6 cột (`PRODUCT_COLUMNS`: Mã sản phẩm · Giá (đ) · Tên sản phẩm · Ảnh · Hoa hồng Shopee (đ) · Link Shopee Aff).
 * Cột "Ảnh": ảnh render nhúng trong ô (108×192) + link tới URL media; cột "Link Shopee Aff": clickable hyperlink nếu là URL http/https.
 */
export async function buildWorkbook(rows, { thumbnails = true, baseUrl = DEFAULT_BASE_URL } = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'web-video';
  wb.created = new Date();
  const ws = wb.addWorksheet(SHEET_NAME, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = PRODUCT_COLUMNS.map((header, i) => ({ header, key: `c${i}`, width: COLUMN_WIDTHS[i] }));

  const head = ws.getRow(1);
  head.font = { bold: true };
  head.alignment = { vertical: 'middle', wrapText: true };
  head.height = 24;
  head.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8ECF4' } };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FF9AA3B5' } } };
  });

  const base = String(baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const exportedSku = new Set();
  for (const r of rows) {
    // Mix & Match: cùng 1 sản phẩm phối ở nhiều Bộ -> Excel chỉ xuất 1 dòng cho sản phẩm đó
    if (r.code && r.assetId) {
      const skuKey = `${r.code}::${r.assetId}`;
      if (exportedSku.has(skuKey)) continue;
      exportedSku.add(skuKey);
    }
    const renderName = r.renderName || (r.renderPath ? path.basename(r.renderPath) : '');
    const productName = str(r.name, 200);
    const affLink = str(r.affiliateUrl ?? r.shopeeUrl, 2000);
    const row = ws.addRow([r.code || '', posInt(r.price), productName, renderName, posInt(r.commission), affLink]);
    row.height = ROW_HEIGHT_PT;
    row.alignment = { vertical: 'top', wrapText: true };
    for (const col of [2, 5]) {
      const c = row.getCell(col);
      c.numFmt = '0';
      c.alignment = { vertical: 'top', horizontal: 'right' };
    }
    const imgCell = row.getCell(IMAGE_COL + 1);
    if (renderName && r.renderUrl) {
      imgCell.value = { text: renderName, hyperlink: `${base}${r.renderUrl}` };
      imgCell.font = { color: { argb: 'FF1F5BD6' }, underline: true, size: 9 };
    }
    // Ảnh nhúng nằm dưới dòng chữ tên file trong cùng ô
    imgCell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
    const affCell = row.getCell(AFF_COL + 1);
    if (isHttp(affLink)) {
      affCell.value = { text: affLink, hyperlink: affLink };
      affCell.font = { color: { argb: 'FF1F5BD6' }, underline: true, size: 10 };
    }
    affCell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
    if (thumbnails && r.renderPath) {
      const img = await thumbImage(r.renderPath);
      if (img) {
        const id = wb.addImage({ buffer: img.buffer, extension: img.extension });
        ws.addImage(id, { tl: { col: IMAGE_COL + 0.05, row: row.number - 1 + 0.08 }, ext: IMAGE_EXT, editAs: 'oneCell' });
      }
    }
  }
  return wb;
}

export function exportFilename(run, at = new Date()) {
  const ymd = `${at.getFullYear()}${String(at.getMonth() + 1).padStart(2, '0')}${String(at.getDate()).padStart(2, '0')}`;
  return `san-pham-${ymd}-${run.id}.xlsx`;
}
