// Mã sản phẩm in lên video thời trang (thay chữ "TODAY'S OUTFIT"): dạng LOAI_SO, không dấu, in hoa (vd. VAY_01, AODAI_03).
// - Mỗi ảnh sản phẩm mặt trước có đúng 1 mã (ghi ở asset.productCode); ảnh làm sạch / cắt / sao chép / mặt sau sinh từ
//   ảnh đó (chuỗi fromAssetId) dùng lại mã của ảnh gốc. Ảnh mới -> cấp mã mới = số lớn nhất của tiền tố + 1.
// - db.codes là sổ mã đã dùng (cấp tự động, sửa tay, hoặc nhập từ file .txt của máy khác) để số mới không trùng.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, save } from './db.js';

const FALLBACK_CATALOG = [
  { category: 'Nữ > Áo dài nữ', prefix: 'AODAI_' },
  { category: 'Nữ > Váy & Đầm', prefix: 'VAY_' },
  { category: 'Nữ > Đồ bộ nữ', prefix: 'SETF_' },
  { category: 'Nữ > Áo thun & Áo kiểu', prefix: 'AO_' },
  { category: 'Nữ > Áo khoác nữ', prefix: 'AOKF_' },
  { category: 'Nữ > Áo lót / Áo trong', prefix: 'LOTF_' },
  { category: 'Nữ > Quần & Chân váy', prefix: 'QUANF_' },
  { category: 'Nữ > Giày dép nữ', prefix: 'GIAYF_' },
  { category: 'Nữ > Túi xách & Phụ kiện nữ', prefix: 'TUIF_' },
  { category: 'Nam > Áo dài nam', prefix: 'AODAIM_' },
  { category: 'Nam > Đồ bộ nam', prefix: 'SETM_' },
  { category: 'Nam > Áo thun & Polo', prefix: 'AOM_' },
  { category: 'Nam > Áo sơ mi & Áo trong', prefix: 'SOMIM_' },
  { category: 'Nam > Áo khoác nam', prefix: 'AOKM_' },
  { category: 'Nam > Đồ lót & Mặc nhà', prefix: 'LOTM_' },
  { category: 'Nam > Quần nam', prefix: 'QUANM_' },
  { category: 'Nam > Giày dép nam', prefix: 'GIAYM_' },
  { category: 'Nam > Balo & Phụ kiện nam', prefix: 'PKM_' },
  { category: 'Giày dép & Túi ví', prefix: 'GT_' },
  { category: 'Làm đẹp & Mỹ phẩm', prefix: 'MP_' },
  { category: 'Gia dụng & Đời sống', prefix: 'GD_' },
  { category: 'Điện tử & Phụ kiện', prefix: 'DT_' },
  { category: 'Danh mục khác', prefix: 'KHAC_' },
];

function loadCatalogCategories() {
  let raw = FALLBACK_CATALOG;
  try {
    const filePath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../catalog-categories-and-codes.json');
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (Array.isArray(parsed) && parsed.length) raw = parsed;
  } catch {}
  return raw
    .map((item) => {
      const category = String(item?.category || '').trim();
      const prefix = String(item?.prefix || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd').replace(/Đ/g, 'D')
        .toUpperCase()
        .replace(/[\s.]+/g, '_')
        .replace(/[^A-Z0-9_-]/g, '')
        .replace(/_+/g, '_')
        .replace(/_\d+$/, '')
        .replace(/^_+|_+$/g, '');
      if (!category || !prefix) return null;
      const gender = /^Nữ\s*>/i.test(category) ? 'female' : /^Nam\s*>/i.test(category) ? 'male' : 'general';
      const label = category.replace(/^(Nữ|Nam)\s*>\s*/i, '').trim();
      return {
        category,
        label,
        prefix,
        rawPrefix: `${prefix}_`,
        gender,
      };
    })
    .filter(Boolean);
}

export const CATALOG_CATEGORIES = loadCatalogCategories();

// LOAI_SO; cho phép nhiều đoạn (AO_SO_MI_09): tiền tố = phần trước dấu _ cuối, số = đoạn cuối
const CODE_RE = /^[A-Z0-9]+(?:_[A-Z0-9-]+)+$/;
export const STANDARD_PREFIXES = CATALOG_CATEGORIES.map((c) => c.prefix);

// Bỏ dấu tiếng Việt, in hoa, chỉ giữ A-Z 0-9 _ -
export function normalizeCode(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .toUpperCase()
    .replace(/[\s.]+/g, '_')
    .replace(/[^A-Z0-9_-]/g, '')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}
export function normalizePrefix(raw) {
  return normalizeCode(raw).replace(/_\d+$/, '').replace(/^_+|_+$/g, '');
}
export const isValidCode = (c) => CODE_RE.test(c || '');

// Tiền tố theo tên sản phẩm + giới tính tab (theo catalog-categories-and-codes.json)
export function prefixFor(name, { gender = null } = {}) {
  const n = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
  if (/\bao dai\b/.test(n)) return gender === 'male' ? 'AODAIM' : 'AODAI';
  if (/\bchan vay\b/.test(n)) return gender === 'female' ? 'QUANF' : gender === 'male' ? 'QUANM' : 'CHANVAY';
  if (!gender && /\bjumpsuit\b/.test(n)) return 'JUMPSUIT';
  if (/\b(vay|dam)\b/.test(n)) return 'VAY';
  if (/\b(do bo|set|bo)\b/.test(n)) return gender === 'male' ? 'SETM' : gender === 'female' ? 'SETF' : 'SET';
  if (gender === 'male' && /\b(so mi|somi)\b/.test(n)) return 'SOMIM';
  if (/\b(ao khoac|khoac|jacket|vest|blazer|cardigan)\b/.test(n)) return gender === 'male' ? 'AOKM' : gender === 'female' ? 'AOKF' : 'AO';
  if (/\b(ao lot|ao trong|do lot|mac nha|pijama|pyjama|bra|camisole)\b/.test(n)) return gender === 'male' ? 'LOTM' : gender === 'female' ? 'LOTF' : 'AO';
  if (/\bquan\b/.test(n)) return gender === 'male' ? 'QUANM' : gender === 'female' ? 'QUANF' : 'QUAN';
  if (gender && /\b(giay|dep|guoc|sneaker|sandal|boot)\b/.test(n)) return gender === 'male' ? 'GIAYM' : 'GIAYF';
  if (gender && /\b(balo|tui|vi|phu kien|mu|non)\b/.test(n)) return gender === 'male' ? 'PKM' : 'TUIF';
  if (/\b(ao|polo|thun|somi|so mi|sweater|hoodie|croptop|crop top)\b/.test(n)) return gender === 'male' ? 'AOM' : 'AO';
  return 'SP';
}

const allCodes = () => {
  const s = new Set(db.codes.map((c) => c.code));
  for (const a of db.assets) if (a.productCode) s.add(a.productCode);
  return s;
};

// Số tiếp theo của 1 tiền tố (có thể truyền thêm `taken` từ các dòng chưa lưu): lớn nhất hiện có + 1, tối thiểu 2 chữ số
export function nextCodeForPrefix(rawPrefix, taken = new Set()) {
  const prefix = normalizePrefix(rawPrefix);
  if (!prefix) return null;
  const have = allCodes();
  const takenSet = new Set();
  for (const item of taken || []) {
    const c = normalizeCode(item);
    if (c) takenSet.add(c);
  }
  let max = 0;
  let pad = 2;
  for (const c of [...have, ...takenSet]) {
    const m = c.match(/^(.+)_(\d+)$/);
    if (m && m[1] === prefix) {
      max = Math.max(max, Number(m[2]));
      pad = Math.max(pad, m[2].length);
    }
  }
  let n = max + 1;
  while (true) {
    const cand = `${prefix}_${String(n).padStart(pad, '0')}`;
    if (!have.has(cand) && !takenSet.has(cand)) return cand;
    n += 1;
  }
}

export function nextCode(prefix) {
  return nextCodeForPrefix(prefix) || `${prefix}_01`;
}

/**
 * Thống kê toàn bộ danh mục từ catalog-categories-and-codes.json + tiền tố đang có trong sổ mã
 * (kèm số lớn nhất, số kế tiếp +1) và bản đồ `codeOwners` (`{ [code]: assetId | null }`).
 */
export function getCodeIndex({ gender = null } = {}) {
  const codeOwners = {};
  for (const c of db.codes || []) {
    if (c?.code) codeOwners[c.code] = c.assetId || null;
  }
  for (const a of db.assets || []) {
    if (a?.productCode) codeOwners[a.productCode] = a.id;
  }

  const byPrefix = new Map();
  for (const code of Object.keys(codeOwners)) {
    const m = code.match(/^(.+)_(\d+)$/);
    if (!m) continue;
    const prefix = m[1];
    const numStr = m[2];
    const num = Number(numStr);
    const cur = byPrefix.get(prefix) || {
      prefix,
      max: 0,
      count: 0,
      pad: 2,
      latestCode: null,
    };
    cur.count += 1;
    cur.pad = Math.max(cur.pad, numStr.length);
    if (num >= cur.max) {
      cur.max = num;
      cur.latestCode = code;
    }
    byPrefix.set(prefix, cur);
  }

  const statFor = (prefix) => {
    const st = byPrefix.get(prefix);
    const max = st?.max || 0;
    const pad = st?.pad || 2;
    return {
      max,
      count: st?.count || 0,
      pad,
      latestCode: st?.latestCode || null,
      nextCode: `${prefix}_${String(max + 1).padStart(pad, '0')}`,
    };
  };

  const catalogSet = new Set(CATALOG_CATEGORIES.map((c) => c.prefix));
  const catalog = CATALOG_CATEGORIES.map((cat) => ({
    ...cat,
    ...statFor(cat.prefix),
  }));

  const extras = [...byPrefix.keys()]
    .filter((p) => !catalogSet.has(p))
    .sort()
    .map((prefix) => ({
      category: `Khác > ${prefix}`,
      label: prefix,
      prefix,
      rawPrefix: `${prefix}_`,
      gender: 'extra',
      ...statFor(prefix),
    }));

  const rankOf = (item) => {
    if (gender === 'male' || gender === 'female') {
      if (item.gender === gender) return 0;
      if (item.gender === 'general') return 1;
      if (item.gender === 'extra') return 2;
      return 3;
    }
    return item.gender === 'extra' ? 1 : 0;
  };

  const prefixes = [...catalog, ...extras].sort((a, b) => rankOf(a) - rankOf(b));

  return {
    catalog,
    prefixes,
    codeOwners,
  };
}

// Mã của ảnh: của chính nó, hoặc của ảnh gốc theo chuỗi fromAssetId (ảnh sạch / cắt / sao chép / mặt sau)
export function codeOfAsset(assetId) {
  const seen = new Set();
  let a = db.assets.find((x) => x.id === assetId);
  while (a && !seen.has(a.id)) {
    if (a.productCode) return a.productCode;
    seen.add(a.id);
    a = a.fromAssetId ? db.assets.find((x) => x.id === a.fromAssetId) : null;
  }
  return null;
}

const ownerOf = (code) => db.assets.find((a) => a.productCode === code);

// Cấp mã cho ảnh (dùng lại mã trong chuỗi nếu có), hoặc đổi sang mã người dùng gõ
export function assignCode(assetId, code, { gender = null } = {}) {
  const a = db.assets.find((x) => x.id === assetId);
  if (!a) throw new Error('Không tìm thấy ảnh');
  const wanted = code != null && String(code).trim() ? normalizeCode(code) : null;
  if (wanted) {
    if (!isValidCode(wanted)) throw new Error(`Mã "${wanted}" không hợp lệ: cần dạng LOAI_SO, vd. VAY_01`);
    const other = ownerOf(wanted);
    if (other && other.id !== a.id) throw new Error(`Mã ${wanted} đã thuộc ảnh "${other.name}"`);
    const old = a.productCode;
    a.productCode = wanted;
    const rec = old && db.codes.find((c) => c.code === old && c.assetId === a.id);
    if (rec) { rec.code = wanted; rec.source = 'manual'; rec.updatedAt = Date.now(); }
    else if (!db.codes.some((c) => c.code === wanted)) db.codes.push({ code: wanted, assetId: a.id, source: 'manual', createdAt: Date.now() });
    else { const r = db.codes.find((c) => c.code === wanted); if (!r.assetId) r.assetId = a.id; }
    save();
    return a;
  }
  const inherited = codeOfAsset(a.id);
  if (inherited) {
    if (a.productCode !== inherited) { a.productCode = inherited; save(); }
    return a;
  }
  const fresh = nextCode(prefixFor(a.name, { gender }));
  a.productCode = fresh;
  db.codes.push({ code: fresh, assetId: a.id, source: 'auto', createdAt: Date.now() });
  save();
  return a;
}

// Mọi mã đã dùng, cách nhau dấu "," (để xuất file .txt cho máy khác nhập)
export function exportText() {
  return [...allCodes()].sort(compareCodes).join(',');
}
function compareCodes(x, y) {
  const mx = x.match(/^(.*)_(\d+)$/), my = y.match(/^(.*)_(\d+)$/);
  if (mx && my && mx[1] === my[1]) return Number(mx[2]) - Number(my[2]);
  return x.localeCompare(y);
}

// Nhập mã từ file .txt (cách nhau "," / xuống dòng / khoảng trắng); mã đã có thì bỏ qua
export function importText(text) {
  const have = allCodes();
  let added = 0, skipped = 0, invalid = [];
  for (const raw of String(text || '').split(/[,\n\r;\t ]+/)) {
    if (!raw.trim()) continue;
    const c = normalizeCode(raw);
    if (!isValidCode(c)) { invalid.push(raw.trim()); continue; }
    if (have.has(c)) { skipped++; continue; }
    have.add(c);
    db.codes.push({ code: c, assetId: null, source: 'import', createdAt: Date.now() });
    added++;
  }
  if (added) save();
  return { added, skipped, invalid, total: have.size };
}

export const listCodes = () => ({
  codes: db.codes.map((c) => ({ ...c, assetName: c.assetId ? db.assets.find((a) => a.id === c.assetId)?.name || null : null })),
  text: exportText(),
});
