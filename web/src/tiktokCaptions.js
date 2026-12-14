// Nhận diện loại trang phục theo từng bài slide TikTok và sinh tiêu đề / caption ngắn (~60 ký tự)
// thu hút khách hàng, ăn khớp đúng loại sản phẩm kèm bộ hashtag chung.

export const DEFAULT_TIKTOK_HASHTAGS = '#thoitrang #outfit #trending #tet2027 #fyp';

export function stripDiacritics(str) {
  return String(str || '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export const CAPTION_CATEGORIES = [
  {
    id: 'aodai',
    label: 'Áo dài',
    templates: [
      '{n} mẫu áo dài diện Tết 2027 xinh xỉu, tôn dáng cực đỉnh ✨',
      'Áo dài dáng mềm tôn eo thon, chụp ảnh du xuân là mê ngay 🌸',
      'Gợi ý loạt áo dài mặc Tết sang dịu, ai nhìn cũng khen xinh ✨',
      'Tết 2027 mặc áo dài nào đẹp? Lướt xem ngay loạt mẫu hot này 🧧',
      'Áo dài nhẹ nhàng thướt tha, mặc đi chúc Tết bao nổi bật ✨',
    ],
  },
  {
    id: 'suonxam',
    label: 'Sườn xám',
    templates: [
      'Sườn xám cách tân ôm dáng quyến rũ, diện Tết cực cuốn ✨',
      'Mê mẩn {n} mẫu váy sườn xám tôn đường cong, lên ảnh bao sang 🌸',
      'Sườn xám dáng đẹp mặc gọn người, đi tiệc hay du xuân đều nổi ✨',
      'Gợi ý sườn xám xinh ngất ngây cho nàng diện Tết 2027 🧧',
    ],
  },
  {
    id: 'vay_dam',
    label: 'Váy / Đầm',
    templates: [
      '{n} mẫu váy xinh tôn dáng cực đỉnh, đi chơi hay tiệc đều mê ✨',
      'Đầm đẹp form chuẩn hack dáng gọn eo, lướt chọn ngay mẫu ưng 💃',
      'Gợi ý mấy mẫu váy mặc lên sang hẳn, chụp góc nào cũng xinh ✨',
      'Váy xinh đón Tết 2027 chuẩn gu nàng, nhìn là muốn rinh ngay 🌸',
      'Team mê váy không thể bỏ qua loạt mẫu tôn dáng siêu cuốn này ✨',
    ],
  },
  {
    id: 'chan_vay',
    label: 'Chân váy',
    templates: [
      'Chân váy hack chân dài miên man, phối áo gì cũng xinh hết nấc ✨',
      '{n} mẫu chân váy dáng chuẩn che khuyết điểm, mặc đâu cũng đẹp 💃',
      'Chân váy xinh dễ phối đồ, tủ nàng nhất định phải có vài em ✨',
      'Gợi ý chân váy cực tôn dáng, diện dạo phố hay đi chơi đều mê 🌸',
    ],
  },
  {
    id: 'do_bo',
    label: 'Đồ bộ / Set đồ',
    templates: [
      'Set đồ bộ mặc lên gọn dáng siêu xinh, chẳng cần nghĩ cách phối ✨',
      'Lười phối đồ cứ diện ngay {n} set đồ bộ xinh xỉu này nhé ✨',
      'Đồ bộ trẻ trung tôn dáng, mặc lên là có ngay outfit xịn sò 🌸',
      'Loạt set đồ bộ chuẩn form mặc cực êm, diện đi chơi bao đẹp 💃',
    ],
  },
  {
    id: 'ao_khoac',
    label: 'Áo khoác',
    templates: [
      'Áo khoác form đẹp khoác nhẹ là sang, cân mọi outfit cực đỉnh ✨',
      '{n} mẫu áo khoác cực chất mặc gọn dáng, phối đồ gì cũng mê 🔥',
      'Khoác em áo này lên là outfit thăng hạng ngay tức thì 🧥✨',
      'Gợi ý áo khoác xinh giữ ấm chuẩn gu, lướt xem ngay kẻo lỡ ✨',
    ],
  },
  {
    id: 'ao_somi',
    label: 'Áo sơ mi',
    templates: [
      'Áo sơ mi form chuẩn mặc lịch sự, đi làm hay đi chơi đều đẹp ✨',
      '{n} mẫu sơ mi tôn dáng không kén người mặc, phối gì cũng sang 👔',
      'Sơ mi thanh lịch diện Tết 2027 cực cuốn, lướt chọn mẫu ưng ✨',
      'Đổi gió với loạt áo sơ mi trẻ trung, mặc lên auto ghi điểm ✨',
    ],
  },
  {
    id: 'ao_polo_thun',
    label: 'Áo thun / Polo / Áo kiểu',
    templates: [
      '{n} mẫu áo mặc gọn dáng cực tôn da, phối đồ hằng ngày bao đẹp ✨',
      'Áo form đẹp chất mát, diện đi chơi hay dạo phố đều nổi bật 🔥',
      'Gợi ý mấy mẫu áo trẻ trung dễ phối, mặc kiểu nào cũng cuốn ✨',
      'Áo xinh giá mềm chuẩn gu, tủ đồ năm mới không thể thiếu nhé ✨',
    ],
  },
  {
    id: 'quan',
    label: 'Quần',
    templates: [
      'Quần form chuẩn hack chân dài tít tắp, mặc lên gọn dáng cực mê ✨',
      '{n} mẫu quần dáng đẹp dễ phối áo, đi làm hay dạo phố đều chuẩn 🔥',
      'Gợi ý mấy mẫu quần mặc siêu tôn dáng, lên ảnh góc nào cũng chất ✨',
      'Chân dài thêm mấy phân nhờ loạt quần form xịn này, xem ngay ✨',
    ],
  },
  {
    id: 'nam_outfit',
    label: 'Outfit Nam',
    templates: [
      'Gợi ý {n} outfit nam mặc Tết 2027 cực bảnh, phối sẵn chuẩn gu 🔥',
      'Loạt set đồ nam gọn dáng lịch lãm, mặc đi chơi auto ghi điểm ✨',
      'Nam mặc gì cho chất? Lướt ngay loạt outfit đơn giản cực cuốn 🔥',
      'Phối đồ nam chuẩn soái ca, lên dáng gọn gàng đi đâu cũng nổi ✨',
    ],
  },
  {
    id: 'general',
    label: 'Thời trang tổng hợp',
    templates: [
      'Gợi ý {n} outfit cực cuốn diện Tết 2027, lướt chọn mẫu ưng nhé ✨',
      'Loạt trang phục tôn dáng siêu xinh, mặc đi chơi hay tiệc đều mê 🔥',
      'Chưa biết mặc gì? Xem ngay loạt outfit chuẩn gu hot trend này ✨',
      'Outfit đẹp mặc lên sang hẳn, chụp ảnh góc nào cũng ưng ý ✨',
    ],
  },
];

const CATEGORY_MAP = new Map(CAPTION_CATEGORIES.map((c) => [c.id, c]));

const SLOT_PREFIX_RE = /\b(?:ĐỒ BỘ|VÁY|ÁO KHOÁC|ÁO|QUẦN|TÚI|SET|TOP|BOTTOM|DRESS|JACKET|BAG)\s*:\s*/gi;

function cleanSlideLabel(label) {
  return String(label || '')
    .replace(/^Bộ\s*\d+\s*:\s*/i, '')
    .replace(SLOT_PREFIX_RE, '')
    .trim();
}

export function classifyTextCategory(text, { codePrefixes = [], slotKeys = [], gender = 'female' } = {}) {
  const norm = stripDiacritics(text).toLowerCase().replace(/[_-]+/g, ' ').trim();
  const prefixes = (codePrefixes || []).map((p) => String(p || '').toUpperCase());

  if (/\b(ao\s*dai|aodai)\b/.test(norm) || prefixes.includes('AODAI')) return 'aodai';
  if (/\b(suon\s*xam|xuong\s*xam|cheongsam)\b/.test(norm)) return 'suonxam';
  if (/\b(chan\s*vay|skirt)\b/.test(norm) || prefixes.includes('CV')) return 'chan_vay';
  if (/\b(vay|dam|maxi|babydoll|dress)\b/.test(norm) || prefixes.includes('VAY')) return 'vay_dam';
  if (/\b(ao\s*khoac|khoac|blazer|cardigan|hoodie|mang\s*to|vest|jacket|tweed)\b/.test(norm) || prefixes.some((p) => p === 'AK' || p === 'KHOAC')) return 'ao_khoac';
  if (/\b(so\s*mi|somi|oxford)\b/.test(norm) || (/\bshirt\b/.test(norm) && !/\bt[\s-]?shirt\b/.test(norm))) return 'ao_somi';
  if (/\b(do\s*bo|set\s*do|bo\s*do|pijama|pyjama|do\s*ngu|bo\s*mac\s*nha)\b/.test(norm) || /\bset\b/.test(norm) || prefixes.some((p) => p === 'SET' || p === 'BO')) return 'do_bo';
  if (/\b(quan|jean|jeans|kaki|short|shorts|trouser|jogger|ong\s*rong|legging)\b/.test(norm) || prefixes.some((p) => p === 'QUAN' || p === 'QN')) return 'quan';
  if (/\b(polo|ao\s*thun|ao\s*kieu|ao\s*len|croptop|crop\s*top|t\s*shirt|tshirt|tee|blouse|ao)\b/.test(norm) || prefixes.includes('AO')) return 'ao_polo_thun';

  const nonBagSlots = (slotKeys || []).filter((k) => k && k !== 'bag');
  if (nonBagSlots.length === 1) {
    const s = nonBagSlots[0];
    if (s === 'dress') return 'vay_dam';
    if (s === 'jacket') return 'ao_khoac';
    if (s === 'bottom') return 'quan';
    if (s === 'top') return 'ao_polo_thun';
    if (s === 'set') return 'do_bo';
  }
  return gender === 'male' ? 'nam_outfit' : 'general';
}

export function detectPackCategory(pack = [], { assets = [], gender = 'female' } = {}) {
  const list = Array.isArray(pack) ? pack : [];
  if (!list.length) return gender === 'male' ? 'nam_outfit' : 'general';

  const assetById = new Map((assets || []).map((a) => [a.id, a]));
  const votes = {};

  for (const o of list) {
    const outfitItems = o?.outfitItems && typeof o.outfitItems === 'object' ? o.outfitItems : {};
    const slotKeys = Object.keys(outfitItems).filter((k) => outfitItems[k]);
    const itemTitles = [];
    for (const k of slotKeys) {
      const a = assetById.get(outfitItems[k]);
      const t = a?.product?.title || a?.name || '';
      if (t) itemTitles.push(t);
    }
    const slideText = itemTitles.length ? itemTitles.join(' ') : cleanSlideLabel(o?.label || '');
    const rawCodes = o?.codes?.length ? o.codes : o?.code ? [o.code] : [];
    const codePrefixes = rawCodes.map((c) => String(c || '').split('_')[0]).filter(Boolean);

    const catId = classifyTextCategory(slideText, { codePrefixes, slotKeys, gender });
    votes[catId] = (votes[catId] || 0) + 1;
  }

  const majority = Math.ceil(list.length * 0.5);
  let bestId = null;
  let bestCount = 0;
  for (const [id, cnt] of Object.entries(votes)) {
    if (id === 'general' || id === 'nam_outfit') continue;
    if (cnt > bestCount) {
      bestId = id;
      bestCount = cnt;
    }
  }
  if (bestId && bestCount >= majority) return bestId;

  const dressVotes = (votes.suonxam || 0) + (votes.vay_dam || 0);
  if (dressVotes >= majority) {
    return (votes.suonxam || 0) >= (votes.vay_dam || 0) ? 'suonxam' : 'vay_dam';
  }
  const shirtVotes = (votes.ao_somi || 0) + (votes.ao_polo_thun || 0);
  if (shirtVotes >= majority) {
    return (votes.ao_somi || 0) >= (votes.ao_polo_thun || 0) ? 'ao_somi' : 'ao_polo_thun';
  }
  return gender === 'male' ? 'nam_outfit' : 'general';
}

export function formatTemplateText(tpl, { count = 5 } = {}) {
  const n = Math.max(2, Number(count) || 5);
  return String(tpl || '').replace(/\{n\}/g, String(n));
}

export function packUniqueCodes(pack = []) {
  return [...new Set((pack || []).flatMap((o) => (o?.codes?.length ? o.codes : o?.code ? [o.code] : [])).filter(Boolean))];
}

export function composeSlideCaption(pack = [], { title = '', hashtags = DEFAULT_TIKTOK_HASHTAGS } = {}) {
  const codes = packUniqueCodes(pack);
  const codeLine = codes.length ? `🏷️ Mã sản phẩm: ${codes.join(' · ')}\n` : '';
  const cleanTitle = String(title || '').trim();
  const cleanTags = String(hashtags || '').trim();
  return [codeLine.trimEnd(), cleanTitle, cleanTags].filter(Boolean).join('\n');
}

export function buildSlidePostCopy(pack = [], {
  packIndex = 0,
  templateIndex = null,
  categoryId = null,
  hashtags = DEFAULT_TIKTOK_HASHTAGS,
  assets = [],
  gender = 'female',
} = {}) {
  const resolvedCatId = categoryId && CATEGORY_MAP.has(categoryId)
    ? categoryId
    : detectPackCategory(pack, { assets, gender });
  const cat = CATEGORY_MAP.get(resolvedCatId) || CATEGORY_MAP.get('general');
  const len = cat.templates.length;
  const tplIdx = templateIndex != null && Number.isFinite(Number(templateIndex))
    ? ((Math.trunc(Number(templateIndex)) % len) + len) % len
    : ((Math.trunc(Number(packIndex) || 0) % len) + len) % len;
  const title = formatTemplateText(cat.templates[tplIdx], { count: (pack || []).length });
  const caption = composeSlideCaption(pack, { title, hashtags });

  return {
    categoryId: cat.id,
    categoryLabel: cat.label,
    templateIndex: tplIdx,
    templateCount: len,
    title,
    caption,
  };
}
