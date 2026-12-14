// Bộ phân tích từ khoá & lệnh /shop cho tự động hoá gom sản phẩm Shopee (cả AI Agent Skill lẫn thanh lệnh UI).
// Hỗ trợ mọi slash-tag (/aodai, /vay, /dam-lua, /ao-so-mi, /quan, /do-bo...) và mọi từ khoá tiếng Việt/Anh tự do.

export function stripDiacritics(str) {
  return String(str || '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

const VALID_SLOTS = {
  female: ['dress', 'top', 'bottom', 'set', 'jacket', 'bag'],
  male: ['top', 'bottom', 'set', 'jacket'],
};

// Từ điển các tag thường dùng khi gõ `/aodai`, `/dam-lua`, `/ao-so-mi`...
export const KEYWORD_ALIASES = {
  // Nữ
  aodai: { query: 'áo dài', slot: 'dress', gender: 'female' },
  'ao-dai': { query: 'áo dài', slot: 'dress', gender: 'female' },
  vay: { query: 'váy', slot: 'dress', gender: 'female' },
  dam: { query: 'đầm', slot: 'dress', gender: 'female' },
  damlua: { query: 'đầm lụa', slot: 'dress', gender: 'female' },
  'dam-lua': { query: 'đầm lụa', slot: 'dress', gender: 'female' },
  vayngu: { query: 'váy ngủ', slot: 'dress', gender: 'female' },
  'vay-ngu': { query: 'váy ngủ', slot: 'dress', gender: 'female' },
  dongo: { query: 'đồ ngủ', slot: 'set', gender: 'female' },
  dongu: { query: 'đồ ngủ', slot: 'set', gender: 'female' },
  'do-ngu': { query: 'đồ ngủ', slot: 'set', gender: 'female' },
  chanvay: { query: 'chân váy', slot: 'dress', gender: 'female' },
  'chan-vay': { query: 'chân váy', slot: 'dress', gender: 'female' },
  tui: { query: 'túi xách', slot: 'bag', gender: 'female' },
  tuixach: { query: 'túi xách', slot: 'bag', gender: 'female' },
  'tui-xach': { query: 'túi xách', slot: 'bag', gender: 'female' },

  // Dùng chung (Nam / Nữ)
  dobo: { query: 'đồ bộ', slot: 'set' },
  'do-bo': { query: 'đồ bộ', slot: 'set' },
  set: { query: 'set đồ', slot: 'set' },
  setdo: { query: 'set đồ', slot: 'set' },
  'set-do': { query: 'set đồ', slot: 'set' },
  ao: { query: 'áo', slot: 'top' },
  quan: { query: 'quần', slot: 'bottom' },
  aokhoac: { query: 'áo khoác', slot: 'jacket' },
  'ao-khoac': { query: 'áo khoác', slot: 'jacket' },
  khoac: { query: 'áo khoác', slot: 'jacket' },
  hoodie: { query: 'áo hoodie', slot: 'jacket' },
  cardigan: { query: 'áo cardigan', slot: 'jacket' },
  blazer: { query: 'áo blazer', slot: 'jacket' },

  // Nam
  aosomi: { query: 'áo sơ mi', slot: 'top', gender: 'male' },
  'ao-so-mi': { query: 'áo sơ mi', slot: 'top', gender: 'male' },
  somi: { query: 'áo sơ mi', slot: 'top', gender: 'male' },
  aopolo: { query: 'áo polo', slot: 'top', gender: 'male' },
  'ao-polo': { query: 'áo polo', slot: 'top', gender: 'male' },
  polo: { query: 'áo polo', slot: 'top', gender: 'male' },
  aothun: { query: 'áo thun', slot: 'top' },
  'ao-thun': { query: 'áo thun', slot: 'top' },
  thun: { query: 'áo thun', slot: 'top' },
  quanjean: { query: 'quần jean', slot: 'bottom' },
  'quan-jean': { query: 'quần jean', slot: 'bottom' },
  quantay: { query: 'quần tây', slot: 'bottom', gender: 'male' },
  'quan-tay': { query: 'quần tây', slot: 'bottom', gender: 'male' },
  quankaki: { query: 'quần kaki', slot: 'bottom', gender: 'male' },
  'quan-kaki': { query: 'quần kaki', slot: 'bottom', gender: 'male' },
  quanshort: { query: 'quần short', slot: 'bottom' },
  'quan-short': { query: 'quần short', slot: 'bottom' },
};

export const QUICK_KEYWORD_CHIPS = {
  female: [
    { tag: '/aodai', label: 'Áo dài', slot: 'dress' },
    { tag: '/vay', label: 'Váy', slot: 'dress' },
    { tag: '/dam-lua', label: 'Đầm lụa', slot: 'dress' },
    { tag: '/vay-ngu', label: 'Váy ngủ', slot: 'dress' },
    { tag: '/chan-vay', label: 'Chân váy', slot: 'dress' },
    { tag: '/do-bo', label: 'Đồ bộ', slot: 'set' },
    { tag: '/ao', label: 'Áo', slot: 'top' },
    { tag: '/quan', label: 'Quần', slot: 'bottom' },
    { tag: '/ao-khoac', label: 'Áo khoác', slot: 'jacket' },
  ],
  male: [
    { tag: '/ao-so-mi', label: 'Áo sơ mi', slot: 'top' },
    { tag: '/ao-polo', label: 'Áo polo', slot: 'top' },
    { tag: '/ao-thun', label: 'Áo thun', slot: 'top' },
    { tag: '/quan-jean', label: 'Quần jean', slot: 'bottom' },
    { tag: '/quan-tay', label: 'Quần tây', slot: 'bottom' },
    { tag: '/quan-short', label: 'Quần short', slot: 'bottom' },
    { tag: '/do-bo', label: 'Đồ bộ', slot: 'set' },
    { tag: '/ao-khoac', label: 'Áo khoác', slot: 'jacket' },
  ],
};

function sanitizeSlotForGender(slot, gender = 'female') {
  const g = gender === 'male' ? 'male' : 'female';
  if (slot && VALID_SLOTS[g].includes(slot)) return slot;
  if (g === 'male' && (slot === 'dress' || slot === 'bag')) return 'top';
  return g === 'male' ? 'top' : 'dress';
}

export function inferSlotFromKeyword(keyword, gender = 'female') {
  const g = gender === 'male' ? 'male' : 'female';
  const norm = stripDiacritics(keyword).toLowerCase().replace(/[_-]+/g, ' ').trim();
  if (!norm) return g === 'male' ? 'top' : 'dress';

  if (/\b(ao\s*khoac|khoac|jacket|blazer|cardigan|hoodie|vest|mang\s*to)\b/.test(norm)) {
    return sanitizeSlotForGender('jacket', g);
  }
  if (/\b(do\s*bo|bo\s*do|do\s*ngu|pijama|pyjama|set)\b/.test(norm)) {
    return sanitizeSlotForGender('set', g);
  }
  if (/\b(tui|tui\s*xach|vi|bag)\b/.test(norm)) {
    return sanitizeSlotForGender('bag', g);
  }
  if (/\b(quan|jean|jeans|kaki|short|shorts|trouser|jogger|legging)\b/.test(norm)) {
    return sanitizeSlotForGender('bottom', g);
  }
  if (/\b(ao\s*dai|vay|dam|skirt|dress)\b/.test(norm)) {
    return sanitizeSlotForGender(g === 'female' ? 'dress' : 'top', g);
  }
  if (/\b(ao|somi|so\s*mi|polo|thun|tee|shirt|blouse|croptop|crop\s*top|len)\b/.test(norm)) {
    return 'top';
  }
  return sanitizeSlotForGender(null, g);
}

/**
 * Chuẩn hoá 1 chuỗi từ khoá (vd "/aodai", "/dam-lua", "áo sơ mi") thành { query, slot, genderHint }.
 */
export function resolveKeywordToken(rawToken) {
  const cleaned = String(rawToken || '').trim().replace(/^\/+/, '');
  if (!cleaned) return { query: '', slot: null, genderHint: null };
  const asciiKey = stripDiacritics(cleaned).toLowerCase().replace(/[\s_]+/g, '-');
  const compactKey = asciiKey.replace(/-/g, '');
  const hit = KEYWORD_ALIASES[asciiKey] || KEYWORD_ALIASES[compactKey] || null;
  if (hit) {
    return { query: hit.query, slot: hit.slot, genderHint: hit.gender || null };
  }
  const query = cleaned.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return { query, slot: null, genderHint: null };
}

function normalizeUrlToken(tok) {
  const s = String(tok || '').trim().replace(/^<|>$/g, '').replace(/[),;]+$/, '');
  if (/^https?:\/\//i.test(s)) return s;
  if (/^(?:shopee\.vn|s\.shopee\.vn|shope\.ee|shp\.ee)\/\S+/i.test(s)) return `https://${s}`;
  return null;
}

/**
 * Phân tích câu lệnh `/shop <link> /aodai [nam|nu] [so_luong]` hoặc tham số rời.
 */
export function parseShopCommand(input, { defaultGender = 'female', defaultCount = 5 } = {}) {
  const raw = String(input || '').trim();
  const tokens = raw.split(/\s+/).filter(Boolean);

  let shopUrl = '';
  let explicitGender = null;
  let explicitCount = null;
  let explicitSlot = null;
  const kwTokens = [];

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const low = tok.toLowerCase();

    if (i === 0 && (low === '/shop' || low === 'shop')) continue;

    if ((low === '--gender' || low === '-g') && tokens[i + 1]) {
      const gTok = stripDiacritics(tokens[++i]).toLowerCase();
      if (gTok === 'nam' || gTok === 'male') explicitGender = 'male';
      else if (gTok === 'nu' || gTok === 'female') explicitGender = 'female';
      continue;
    }
    if ((low === '--count' || low === '-n') && tokens[i + 1]) {
      const n = Number(tokens[++i]);
      if (Number.isInteger(n) && n >= 1 && n <= 20) explicitCount = n;
      continue;
    }
    if ((low === '--slot' || low === '-s') && tokens[i + 1]) {
      explicitSlot = tokens[++i].toLowerCase();
      continue;
    }

    const maybeUrl = normalizeUrlToken(tok);
    if (maybeUrl && !shopUrl) {
      shopUrl = maybeUrl;
      continue;
    }

    const plain = stripDiacritics(tok).toLowerCase().replace(/^\/+/, '');
    if (plain === 'nam' || plain === 'male') {
      explicitGender = 'male';
      continue;
    }
    if (plain === 'nu' || plain === 'female') {
      explicitGender = 'female';
      continue;
    }
    if (/^\d{1,2}$/.test(plain) && Number(plain) >= 1 && Number(plain) <= 20 && explicitCount == null) {
      explicitCount = Number(plain);
      continue;
    }

    kwTokens.push(tok);
  }

  let keyword = '';
  let aliasSlot = null;
  let aliasGender = null;

  if (kwTokens.length === 1) {
    const resolved = resolveKeywordToken(kwTokens[0]);
    keyword = resolved.query;
    aliasSlot = resolved.slot;
    aliasGender = resolved.genderHint;
  } else if (kwTokens.length > 1) {
    const joinedKey = kwTokens.map((t) => t.replace(/^\/+/, '')).join('-');
    const joinedResolved = resolveKeywordToken(joinedKey);
    if (joinedResolved.slot) {
      keyword = joinedResolved.query;
      aliasSlot = joinedResolved.slot;
      aliasGender = joinedResolved.genderHint;
    } else {
      keyword = kwTokens.map((t) => resolveKeywordToken(t).query).filter(Boolean).join(' ').trim();
    }
  }

  const gender = explicitGender || aliasGender || (defaultGender === 'male' ? 'male' : 'female');
  const count = Math.max(1, Math.min(20, Number(explicitCount || defaultCount) || 5));
  const slot = sanitizeSlotForGender(explicitSlot || aliasSlot || inferSlotFromKeyword(keyword, gender), gender);
  const workflowId = gender === 'male' ? 'anh-model-nam' : 'anh-model';

  return {
    raw,
    shopUrl,
    keyword,
    gender,
    workflowId,
    slot,
    count,
    hasExplicitCount: explicitCount != null,
    hasExplicitGender: explicitGender != null,
    hasExplicitSlot: explicitSlot != null,
  };
}
