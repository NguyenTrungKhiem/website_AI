// Tự động hoá Playwright gom sản phẩm bán chạy nhất từ 1 Shop Shopee theo từ khoá bất kỳ,
// chống trùng tuyệt đối theo itemId (so với lịch sử đã gom + thư viện db.assets + db.runs),
// bóc tách sẵn ảnh/giá/hoa hồng Shopee Affiliate và nạp vào Khay Chờ Làm Sạch của Ảnh model mặc đồ.
//
// Nguyên tắc an toàn: KHÔNG vượt CAPTCHA / xác minh người dùng. Nếu Shopee yêu cầu đăng nhập hoặc verify/traffic,
// mở cửa sổ Chrome Shopee (data/shopee-chrome) để người dùng tự xử lý trực tiếp rồi thử lại.
import { db, save, newId } from './db.js';
import { getSharedShopeeContext, showAffiliateBrowser, NO_LAUNCH_MSG } from './shopeeAffiliate.js';
import { fetchProduct, resolveRedirects, parseProductIds, extractSlugFallback } from './productScraper.js';
import { parseShopeeMoney } from './shopeeOffer.js';
import { parseShopCommand } from './shopeeKeywordMap.js';
import { resolveDefaultKol, pickNextBackgrounds } from './lookbookAutoSetup.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shopeeImgUrl = (h) => (!h ? null : /^https?:\/\//i.test(h) ? String(h).trim().replace(/@[^/?#]*$/, '').replace(/_tn(?=\.[a-z]+(?:$|\?)|$)/i, '') : `https://down-vn.img.susercontent.com/file/${String(h).trim().replace(/@[^/?#]*$/, '').replace(/_tn(?=\.[a-z]+(?:$|\?)|$)/i, '')}`);
const isShopeeLoginUrl = (u) => /\/(login|signin|sign-in|register|buyer\/login)(\/|\?|$)|accounts\.shopee/i.test(String(u || ''));
const isShopeeTrafficUrl = (u) => /\/verify\/(traffic|captcha)|captcha|anti_bot/i.test(String(u || ''));

let crawlQueue = Promise.resolve();
let pendingShopContext = null;

/** Lưu ngữ cảnh `/shop` vừa mở trên Chrome thật để tiện ích biết cần lấy bao nhiêu mẫu, gán tab nào & có đang bù lô hay không. */
export function setPendingShopContext(ctx) {
  pendingShopContext = ctx ? { ...ctx, updatedAt: Date.now() } : null;
  return pendingShopContext;
}

export function clearPendingShopContext() {
  pendingShopContext = null;
  return { ok: true };
}

export function getPendingShopContext() {
  return pendingShopContext;
}

/** Trả về ngữ cảnh chờ + toàn bộ itemId đã dùng cho tiện ích Shopee Picker. */
export function getShopPickerContext() {
  return {
    pending: pendingShopContext,
    usedItemIds: [...collectUsedShopeeItemIds()],
  };
}

/**
 * Thu thập toàn bộ itemId Shopee đã từng gom / làm sạch / dùng / bỏ qua (kể cả trong các lô ở Khay chờ,
 * tránh tuyệt đối việc lấy trùng 1 sản phẩm bị lỗi hoặc đã làm).
 */
export function collectUsedShopeeItemIds() {
  const used = new Set();
  const addId = (id) => {
    const s = String(id || '').trim();
    if (/^\d{4,20}$/.test(s)) used.add(s);
  };

  for (const h of db.shopeeHistory || []) {
    addId(h?.itemId);
  }
  for (const b of db.shopBatches || []) {
    for (const it of b?.items || []) {
      addId(it?.itemId);
    }
  }
  for (const a of db.assets || []) {
    addId(a?.product?.itemId);
    if (a?.product?.url) addId(parseProductIds(a.product.url, 'shopee')?.itemId);
    if (a?.product?.affiliateUrl) addId(parseProductIds(a.product.affiliateUrl, 'shopee')?.itemId);
    if (a?.source) addId(parseProductIds(a.source, 'shopee')?.itemId);
  }
  for (const r of db.runs || []) {
    for (const p of Object.values(r?.products || {})) {
      addId(p?.itemId);
      if (p?.affiliateUrl) addId(parseProductIds(p.affiliateUrl, 'shopee')?.itemId);
    }
  }
  return used;
}

/**
 * Chuẩn hoá số lượt bán từ số nguyên hoặc chuỗi hiển thị Shopee ("Đã bán 1,4k+", "2,5tr", "350").
 */
export function parseSoldCount(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 0;
  const s = String(raw || '').toLowerCase().replace(/đã\s*bán|sold/gi, '').trim();
  if (!s) return 0;
  const m = s.match(/([\d.,]+)\s*(tr|m|triệu|trieu|k|nghìn|nghin)?/i);
  if (!m) return 0;
  const numPart = m[1];
  const unit = (m[2] || '').toLowerCase();
  if (unit === 'tr' || unit === 'm' || unit === 'triệu' || unit === 'trieu') {
    const v = parseFloat(numPart.replace(',', '.'));
    return Number.isFinite(v) ? Math.round(v * 1_000_000) : 0;
  }
  if (unit === 'k' || unit === 'nghìn' || unit === 'nghin') {
    const v = parseFloat(numPart.replace(',', '.'));
    return Number.isFinite(v) ? Math.round(v * 1_000) : 0;
  }
  const digits = numPart.replace(/[.,]/g, '');
  const v = Number(digits);
  return Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0;
}

/**
 * Rút trích danh sách sản phẩm chuẩn hoá từ JSON API nội bộ của Shopee (rcmd_items / search_items / units).
 */
export function extractShopItemsFromApiPayload(json, fallbackShopId = null) {
  if (!json || typeof json !== 'object') return [];
  const rawList = [
    ...(Array.isArray(json?.data?.items) ? json.data.items : []),
    ...(Array.isArray(json?.items) ? json.items : []),
    ...(Array.isArray(json?.data?.centralize_item_card?.item_cards) ? json.data.centralize_item_card.item_cards : []),
    ...(Array.isArray(json?.data?.units) ? json.data.units.map((u) => u?.item || u) : []),
  ];

  const out = [];
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue;
    const b = entry.item_basic || entry.item_data || entry;
    const card = entry.item_card_displayed_asset || b.item_card_displayed_asset || null;

    const itemId = String(b.itemid || b.item_id || entry.itemid || entry.item_id || '').trim();
    const shopId = String(b.shopid || b.shop_id || entry.shopid || entry.shop_id || fallbackShopId || '').trim();
    if (!/^\d{4,20}$/.test(itemId) || !/^\d{2,20}$/.test(shopId)) continue;

    const title = String(b.name || card?.name || entry.name || '').trim();
    const rawSold = b.historical_sold ?? b.sold ?? b.global_sold ?? card?.sold_count?.historical_sold ?? card?.sold_count?.text ?? entry.sold ?? 0;
    const sold = parseSoldCount(rawSold);
    const soldText = String(card?.sold_count?.text || (sold > 0 ? `Đã bán ${sold.toLocaleString('vi-VN')}` : '')).trim();

    const rawPrice = Number(b.price_min || b.price || entry.price_min || entry.price || 0);
    const price = rawPrice > 0 ? (rawPrice >= 10_000_000 ? Math.round(rawPrice / 100_000) : Math.round(rawPrice)) : null;

    const imgHashes = [
      ...(Array.isArray(b.images) ? b.images : []),
      b.image,
      card?.image,
      entry.image,
    ].filter(Boolean);
    const images = [...new Set(imgHashes.map(shopeeImgUrl).filter(Boolean))];

    out.push({
      itemId,
      shopId,
      title,
      sold,
      soldText,
      price,
      images,
      url: `https://shopee.vn/product/${shopId}/${itemId}`,
    });
  }
  return out;
}

/**
 * Khử trùng theo itemId, loại bỏ ID đã dùng, giữ nguyên thứ tự chọn (nếu `preserveOrder`) hoặc xếp theo lượt mua giảm dần.
 */
export function filterAndSortShopItems(rawItems = [], { excludeItemIds = new Set(), count = 5, preserveOrder = false } = {}) {
  const byId = new Map();
  let rank = 0;

  for (const it of rawItems || []) {
    const itemId = String(it?.itemId || '').trim();
    if (!/^\d{4,20}$/.test(itemId)) continue;
    const sold = Math.max(0, Number(it?.sold) || parseSoldCount(it?.soldText) || 0);
    const prev = byId.get(itemId);
    if (!prev) {
      byId.set(itemId, {
        ...it,
        itemId,
        sold,
        images: [...new Set((it.images || []).filter(Boolean))],
        rank: rank++,
      });
    } else {
      prev.sold = Math.max(prev.sold, sold);
      if (!prev.title && it.title) prev.title = it.title;
      if (!prev.soldText && it.soldText) prev.soldText = it.soldText;
      if (!prev.price && it.price) prev.price = it.price;
      prev.images = [...new Set([...prev.images, ...(it.images || [])].filter(Boolean))];
    }
  }

  const all = [...byId.values()];
  let skippedDuplicateCount = 0;
  const fresh = [];
  for (const item of all) {
    if (excludeItemIds?.has?.(item.itemId)) {
      skippedDuplicateCount++;
    } else {
      fresh.push(item);
    }
  }

  if (preserveOrder) {
    fresh.sort((a, b) => a.rank - b.rank);
  } else {
    fresh.sort((a, b) => (b.sold - a.sold) || (a.rank - b.rank));
  }
  return {
    selected: fresh.slice(0, Math.max(1, Number(count) || 5)),
    skippedDuplicateCount,
    totalFound: all.length,
  };
}

/**
 * Tách shopId hoặc username từ nhiều dạng link Shop / sản phẩm / mã số shop Shopee.
 */
export function parseShopIdentifier(urlStr) {
  const raw = String(urlStr || '').trim();
  if (!raw) return null;
  if (/^\d{4,20}$/.test(raw)) return { shopId: raw, username: null };
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!/shopee\./i.test(u.hostname)) return null;
    const p = decodeURIComponent(u.pathname).replace(/\/+$/, '');
    const mShop = p.match(/^\/shop\/(\d+)(?:\/|$)/i) || p.match(/\/shop\/(\d+)/i);
    if (mShop) return { shopId: mShop[1], username: null };
    const mProd = p.match(/-i\.(\d+)\.(\d+)/) || p.match(/\/product\/(\d+)\/(\d+)/) || p.match(/\/opaanlp\/(\d+)\/(\d+)/);
    if (mProd) return { shopId: mProd[1], username: null };
    const qShop = u.searchParams.get('shopid');
    if (qShop && /^\d+$/.test(qShop)) return { shopId: qShop, username: null };
    const firstSeg = p.split('/').filter(Boolean)[0] || '';
    if (firstSeg && !/^(search|verify|buyer|product|product-i\.|cart|checkout|user|mall|flash_sale|opaanlp)/i.test(firstSeg)) {
      return { shopId: null, username: firstSeg };
    }
    return null;
  } catch {
    return null;
  }
}

const VALID_SHOP_WORKFLOWS = new Set([
  'anh-model',
  'anh-model-nam',
  'fb-concept-nu',
  'fb-concept-nam',
  'bikini-concept',
  'video-thoi-trang-khong-voice',
  'video-thoi-trang-khong-voice-nam',
]);
const isFbConceptWorkflow = (wfId) => wfId === 'fb-concept-nu' || wfId === 'fb-concept-nam' || wfId === 'bikini-concept';
const skipsRotatedBackgrounds = (wfId) => isFbConceptWorkflow(wfId) || wfId === 'video-thoi-trang-khong-voice' || wfId === 'video-thoi-trang-khong-voice-nam';

function resolveTargetWorkflowId(reqWorkflowId, resolvedGender, fallbackWorkflowId = '') {
  const cand = VALID_SHOP_WORKFLOWS.has(reqWorkflowId)
    ? reqWorkflowId
    : VALID_SHOP_WORKFLOWS.has(fallbackWorkflowId)
      ? fallbackWorkflowId
      : '';
  if (cand === 'bikini-concept') return 'bikini-concept';
  if (cand === 'video-thoi-trang-khong-voice' || cand === 'video-thoi-trang-khong-voice-nam') {
    return resolvedGender === 'male' ? 'video-thoi-trang-khong-voice-nam' : 'video-thoi-trang-khong-voice';
  }
  if (cand && cand.startsWith('fb-concept')) {
    return resolvedGender === 'male' ? 'fb-concept-nam' : 'fb-concept-nu';
  }
  return resolvedGender === 'male' ? 'anh-model-nam' : 'anh-model';
}

/**
 * Chuẩn hoá tham số đầu vào từ lệnh `/shop ...` hoặc các field riêng lẻ.
 */
export function resolveShopRequestArgs({ command = '', shopUrl = '', keyword = '', gender = null, slot = '', count = null, workflowId: reqWorkflowId = '' } = {}) {
  const defaultGender = gender === 'male' ? 'male' : 'female';
  const parsed = command ? parseShopCommand(command, { defaultGender, defaultCount: count || 5 }) : null;
  const resolvedShopUrl = String(shopUrl || parsed?.shopUrl || '').trim();
  const resolvedGender = parsed?.hasExplicitGender
    ? parsed.gender
    : gender
      ? (gender === 'male' ? 'male' : 'female')
      : (parsed?.gender || 'female');
  const resolvedKeyword = String(keyword || parsed?.keyword || '').trim();
  const resolvedCount = Math.max(
    1,
    Math.min(20, Number(parsed?.hasExplicitCount ? parsed.count : (count ?? parsed?.count ?? 5)) || 5),
  );
  const resolvedSlot = String(
    parsed?.hasExplicitSlot ? parsed.slot : (slot || parsed?.slot || (resolvedGender === 'male' ? 'top' : 'dress')),
  ).trim();
  const workflowId = resolveTargetWorkflowId(reqWorkflowId, resolvedGender);
  return { resolvedShopUrl, resolvedGender, resolvedKeyword, resolvedCount, resolvedSlot, workflowId };
}

/**
 * Dựng URL trang "Bán chạy" trên Shopee thật để người dùng mở thẳng trong Chrome thường (không CAPTCHA).
 */
export function buildShopBestSellersUrl(opts = {}) {
  const args = resolveShopRequestArgs(opts);
  if (!args.resolvedShopUrl) {
    return { ok: false, reason: 'error', message: 'Thiếu link shop Shopee (vd: https://shopee.vn/shop/89827530 /aodai).' };
  }
  const parsedShop = parseShopIdentifier(args.resolvedShopUrl);
  if (!parsedShop) {
    return {
      ok: false,
      reason: 'error',
      message: 'Link không phải shop Shopee hợp lệ (vd: https://shopee.vn/shop/89827530 hoặc https://shopee.vn/ten_shop).',
    };
  }
  const qs = new URLSearchParams({ sortBy: 'sales', order: 'desc' });
  if (args.resolvedKeyword) qs.set('keyword', args.resolvedKeyword);

  const openUrl = parsedShop.shopId
    ? `https://shopee.vn/shop/${parsedShop.shopId}/search?${qs.toString()}`
    : `https://shopee.vn/${encodeURIComponent(parsedShop.username)}?${qs.toString()}`;
  const canonicalShopUrl = parsedShop.shopId
    ? `https://shopee.vn/shop/${parsedShop.shopId}`
    : `https://shopee.vn/${encodeURIComponent(parsedShop.username)}`;

  return {
    ok: true,
    openUrl,
    shopUrl: canonicalShopUrl,
    shopId: parsedShop.shopId,
    username: parsedShop.username,
    keyword: args.resolvedKeyword,
    gender: args.resolvedGender,
    slot: args.resolvedSlot,
    count: args.resolvedCount,
    workflowId: args.workflowId,
    rawCommand: opts.command || '',
  };
}

async function readDomShopItems(page, fallbackShopId = null) {
  return page.evaluate((fbShop) => {
    const anchors = [...document.querySelectorAll('a[href*="-i."], a[href*="/product/"]')];
    const items = [];
    const seen = new Set();
    for (const a of anchors) {
      const href = a.getAttribute('href') || '';
      const m = href.match(/-i\.(\d+)\.(\d+)/) || href.match(/\/product\/(\d+)\/(\d+)/);
      if (!m) continue;
      const shopId = m[1] || fbShop;
      const itemId = m[2];
      if (!itemId || seen.has(itemId)) continue;
      seen.add(itemId);
      const cardText = (a.innerText || '').trim();
      const lines = cardText.split('\n').map((l) => l.trim()).filter(Boolean);
      const soldLine = lines.find((l) => /đã\s*bán|sold/i.test(l)) || '';
      const img = a.querySelector('img')?.currentSrc || a.querySelector('img')?.getAttribute('src') || '';
      const titleLine = lines.find((l) => l.length > 6 && !/^₫|^đ|\d+\s*%/.test(l) && !/đã\s*bán|sold|yêu thích|mall/i.test(l)) || '';
      items.push({
        itemId,
        shopId,
        title: titleLine,
        soldText: soldLine,
        images: img && /^https?:/i.test(img) ? [img.replace(/@[^/?#]*$/, '').replace(/_tn$/, '')] : [],
        url: `https://shopee.vn/product/${shopId}/${itemId}`,
      });
    }
    return items;
  }, fallbackShopId).catch(() => []);
}

async function doCrawlShopBestSellers({ shopUrl, keyword = '', count = 5, maxPages = 5, excludeItemIds = null, context = null } = {}) {
  let targetUrl = String(shopUrl || '').trim();
  if (!targetUrl) return { ok: false, reason: 'error', message: 'Thiếu link shop Shopee.' };
  if (!/^https?:\/\//i.test(targetUrl)) targetUrl = 'https://' + targetUrl;

  if (/(shope\.ee|shp\.ee|s\.shopee\.vn)/i.test(targetUrl)) {
    try {
      const r = await resolveRedirects(targetUrl);
      if (r?.finalUrl) targetUrl = r.finalUrl;
    } catch {}
  }

  const parsedShop = parseShopIdentifier(targetUrl);
  if (!parsedShop) {
    return {
      ok: false,
      reason: 'error',
      message: 'Link không phải shop Shopee hợp lệ (vd: https://shopee.vn/ten_shop hoặc https://shopee.vn/shop/123456).',
    };
  }

  let ctx = context;
  if (!ctx) {
    try {
      ctx = await getSharedShopeeContext({ minimized: true });
    } catch (e) {
      return { ok: false, reason: 'noChrome', message: `${NO_LAUNCH_MSG} (${e.message})` };
    }
  }
  if (!ctx) return { ok: false, reason: 'noChrome', message: NO_LAUNCH_MSG };

  const usedSet = excludeItemIds instanceof Set ? excludeItemIds : collectUsedShopeeItemIds();
  let shopId = parsedShop.shopId;
  let shopName = parsedShop.username || (shopId ? `Shop #${shopId}` : 'Shop Shopee');
  const collected = [];

  const page = await ctx.newPage();
  let blockedKeepOpen = false;
  let lastPageHits = 0;

  const onResponse = async (res) => {
    const u = res.url();
    if (!/shopee\./i.test(u)) return;
    try {
      if (/\/api\/v4\/shop\/get_shop_(?:base|seo|detail)/i.test(u)) {
        const j = await res.json();
        const d = j?.data || j;
        if (d?.shopid && !shopId) shopId = String(d.shopid);
        if (d?.name) shopName = String(d.name).trim();
      } else if (/\/api\/v4\/(?:shop\/(?:rcmd_items|search_items)|search\/search_items|recommend\/recommend)/i.test(u)) {
        const j = await res.json();
        const parsed = extractShopItemsFromApiPayload(j, shopId);
        if (parsed.length) {
          lastPageHits += parsed.length;
          collected.push(...parsed);
        }
      }
    } catch {}
  };
  page.on('response', onResponse);

  const checkGate = async () => {
    const curUrl = page.url();
    if (isShopeeLoginUrl(curUrl)) {
      if (!context) await showAffiliateBrowser().catch(() => {});
      return {
        ok: false,
        reason: 'needLogin',
        message: 'Shopee yêu cầu đăng nhập trong cửa sổ Chrome Shopee — cửa sổ Chrome Shopee đã được mở, bạn tự đăng nhập (hoặc cập nhật cookie trong Cài đặt) rồi chạy lại.',
      };
    }
    if (isShopeeTrafficUrl(curUrl)) {
      blockedKeepOpen = true;
      if (!context) await showAffiliateBrowser().catch(() => {});
      return {
        ok: false,
        reason: 'needVerification',
        message: 'Shopee đang yêu cầu xác minh (CAPTCHA / verify traffic) — cửa sổ Chrome Shopee đã được mở để bạn tự xác minh trực tiếp rồi chạy lại.',
      };
    }
    return null;
  };

  try {
    // Nếu URL là shopee.vn/<username> và chưa biết shopId -> ghé trang shop 1 nhịp để lấy shopId
    if (!shopId && parsedShop.username) {
      await page.goto(`https://shopee.vn/${encodeURIComponent(parsedShop.username)}`, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
      await sleep(2200);
      const gate = await checkGate();
      if (gate) return gate;

      if (!shopId) {
        const domIds = await readDomShopItems(page, null);
        if (domIds[0]?.shopId) shopId = domIds[0].shopId;
      }
    }

    let pagesScanned = 0;
    for (let pageIdx = 0; pageIdx < maxPages; pageIdx++) {
      pagesScanned++;
      lastPageHits = 0;
      const qs = new URLSearchParams({ sortBy: 'sales', order: 'desc', page: String(pageIdx) });
      if (keyword && keyword.trim()) qs.set('keyword', keyword.trim());

      const searchUrl = shopId
        ? `https://shopee.vn/shop/${shopId}/search?${qs.toString()}`
        : `https://shopee.vn/${encodeURIComponent(parsedShop.username)}?${qs.toString()}`;

      await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
      const gate = await checkGate();
      if (gate) return gate;

      // Chờ API danh sách hoặc DOM card tải xong
      const deadline = Date.now() + 9000;
      while (Date.now() < deadline && lastPageHits === 0) {
        const cardCount = await page.locator('a[href*="-i."], a[href*="/product/"]').count().catch(() => 0);
        if (cardCount >= 3 && Date.now() > deadline - 5500) break;
        await sleep(450);
      }
      await page.evaluate(() => window.scrollBy(0, 500)).catch(() => {});
      await sleep(700);

      const gateAfter = await checkGate();
      if (gateAfter) return gateAfter;

      const domItems = await readDomShopItems(page, shopId);
      for (const d of domItems) {
        collected.push({ ...d, sold: parseSoldCount(d.soldText) });
      }

      const checkNow = filterAndSortShopItems(collected, { excludeItemIds: usedSet, count });
      if (checkNow.selected.length >= count) break;
      if (lastPageHits === 0 && domItems.length === 0) break;
    }

    const finalPick = filterAndSortShopItems(collected, { excludeItemIds: usedSet, count });
    return {
      ok: true,
      shopId: shopId || null,
      shopName,
      shopUrl: shopId ? `https://shopee.vn/shop/${shopId}` : targetUrl,
      keyword: keyword || '',
      items: finalPick.selected,
      skippedDuplicateCount: finalPick.skippedDuplicateCount,
      totalFound: finalPick.totalFound,
      pagesScanned,
    };
  } finally {
    page.off('response', onResponse);
    if (!blockedKeepOpen) await page.close().catch(() => {});
  }
}

export async function crawlShopBestSellers(opts = {}) {
  const job = crawlQueue.then(() => doCrawlShopBestSellers(opts));
  crawlQueue = job.then(() => {}, () => {});
  return job;
}

export function listShopeeHistory() {
  return [...(db.shopeeHistory || [])].sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
}

export function recordShopeeHistory(entries = []) {
  db.shopeeHistory ||= [];
  const now = Date.now();
  for (const e of entries) {
    const itemId = String(e?.itemId || '').trim();
    if (!/^\d{4,20}$/.test(itemId)) continue;
    const prev = db.shopeeHistory.find((x) => x.itemId === itemId);
    if (prev) {
      Object.assign(prev, {
        ...e,
        itemId,
        status: e.status || prev.status || 'staged',
        updatedAt: now,
      });
    } else {
      db.shopeeHistory.unshift({
        itemId,
        shopId: e.shopId || null,
        shopUrl: e.shopUrl || '',
        url: e.url || '',
        title: e.title || '',
        keyword: e.keyword || '',
        gender: e.gender || 'female',
        slot: e.slot || 'dress',
        sold: e.sold || 0,
        price: e.price ?? null,
        commission: e.commission ?? null,
        status: e.status || 'staged',
        createdAt: now,
        updatedAt: now,
      });
    }
  }
  if (db.shopeeHistory.length > 1000) db.shopeeHistory.length = 1000;
  save();
}

export function removeShopeeHistoryItem(itemId) {
  const id = String(itemId || '').trim();
  db.shopeeHistory = (db.shopeeHistory || []).filter((x) => x.itemId !== id);
  save();
  return listShopeeHistory();
}

async function enrichCrawledItem(rawItem, { keyword, gender, slot, fetcher = fetchProduct } = {}) {
  let fetched = null;
  try {
    fetched = await fetcher(rawItem.url, { browser: false, offer: false });
  } catch {}

  const rawImgs = Array.isArray(rawItem.images) ? rawItem.images.map((u, idx) => ({ id: u, url: u, name: `Ảnh ${idx + 1}`, isFallback: false, suggested: idx < 3 })) : [];
  const fetchedImgs = Array.isArray(fetched?.images) ? fetched.images : [];
  const images = fetchedImgs.length ? fetchedImgs : rawImgs;
  const canonicalUrl = `https://shopee.vn/product/${rawItem.shopId}/${rawItem.itemId}`;

  return {
    itemId: rawItem.itemId,
    shopId: rawItem.shopId,
    url: canonicalUrl,
    affiliateUrl: canonicalUrl,
    platform: 'shopee',
    title: fetched?.title || rawItem.title || `Sản phẩm #${rawItem.itemId}`,
    rawTitle: fetched?.rawTitle || rawItem.title || '',
    description: fetched?.description || '',
    features: fetched?.features || [],
    price: fetched?.price ?? rawItem.price ?? null,
    commission: fetched?.commission ?? null,
    commissionRateBps: fetched?.commissionRateBps ?? null,
    commissionRateText: fetched?.commissionRateText || '',
    commissionNote: fetched?.commissionNote || '',
    sold: rawItem.sold || 0,
    soldText: rawItem.soldText || (rawItem.sold ? `Đã bán ${rawItem.sold.toLocaleString('vi-VN')}` : ''),
    images,
    thumb: images[0]?.url || null,
    slot,
    gender,
    keyword,
    status: 'pending_clean',
    cleanedAssetId: null,
  };
}

function persistShopBatch({
  items,
  workflowId,
  gender,
  shopUrl,
  shopId,
  shopName,
  keyword,
  rawCommand,
  targetSlot,
  skippedDuplicateCount = 0,
  source = 'playwright',
}) {
  const kol = resolveDefaultKol(gender);
  const bgPlan = skipsRotatedBackgrounds(workflowId)
    ? { ids: [], total: 0, startNumber: 0, endNumber: 0 }
    : pickNextBackgrounds(workflowId, items.length, { commit: false });

  const batch = {
    id: 'sb_' + newId(),
    source,
    workflowId,
    gender,
    shopUrl,
    shopId,
    shopName,
    keyword,
    rawCommand,
    targetSlot,
    modelAssetId: kol.assetId,
    modelName: kol.name,
    modelWarning: kol.warning || '',
    backgroundIds: bgPlan.ids,
    backgroundRange: bgPlan.total ? `#${bgPlan.startNumber}–#${bgPlan.endNumber}/${bgPlan.total}` : '',
    skippedDuplicateCount,
    items,
    createdAt: Date.now(),
  };

  recordShopeeHistory(
    items.map((it) => ({
      itemId: it.itemId,
      shopId: it.shopId,
      shopUrl: it.shopId ? `https://shopee.vn/shop/${it.shopId}` : batch.shopUrl,
      url: it.url,
      title: it.title,
      keyword,
      gender,
      slot: it.slot,
      sold: it.sold,
      price: it.price,
      commission: it.commission,
      status: 'staged',
    })),
  );

  db.shopBatches ||= [];
  db.shopBatches.unshift(batch);
  if (db.shopBatches.length > 20) db.shopBatches.length = 20;
  save();
  return batch;
}

/**
 * Thực thi 1 lệnh `/shop <link> <từ khoá>`: gom N sản phẩm bán chạy nhất chưa trùng,
 * bóc tách ảnh/giá/hoa hồng, gắn sẵn KOL (`kol-nu` / `kol-nam`) + N bối cảnh xoay vòng tiếp theo,
 * lưu vào `db.shopBatches` & `db.shopeeHistory`.
 */
export async function createShopBatch({
  command = '',
  shopUrl = '',
  keyword = '',
  gender = null,
  slot = '',
  count = null,
  workflowId: reqWorkflowId = '',
  crawler = crawlShopBestSellers,
  fetcher = fetchProduct,
  context = null,
} = {}) {
  const {
    resolvedShopUrl,
    resolvedGender,
    resolvedKeyword,
    resolvedCount,
    resolvedSlot,
    workflowId,
  } = resolveShopRequestArgs({ command, shopUrl, keyword, gender, slot, count, workflowId: reqWorkflowId });

  if (!resolvedShopUrl) {
    return { ok: false, reason: 'error', message: 'Thiếu link shop Shopee (vd: /shop https://shopee.vn/ten_shop /aodai).' };
  }

  const usedIds = collectUsedShopeeItemIds();
  const crawlRes = await crawler({
    shopUrl: resolvedShopUrl,
    keyword: resolvedKeyword,
    count: resolvedCount,
    excludeItemIds: usedIds,
    context,
  });

  if (!crawlRes?.ok) return crawlRes;
  if (!crawlRes.items?.length) {
    return {
      ok: false,
      reason: 'empty',
      message: crawlRes.skippedDuplicateCount > 0
        ? `Đã quét ${crawlRes.pagesScanned} trang nhưng ${crawlRes.skippedDuplicateCount} sản phẩm bán chạy của "${resolvedKeyword || crawlRes.shopName}" đều đã dùng trước đây (trùng ID). Xoá bớt lịch sử ID hoặc đổi từ khoá khác.`
        : `Không tìm thấy sản phẩm nào khớp từ khoá "${resolvedKeyword || '(tất cả)'}" trong shop này.`,
    };
  }

  const items = [];
  for (const raw of crawlRes.items) {
    items.push(await enrichCrawledItem(raw, { keyword: resolvedKeyword, gender: resolvedGender, slot: resolvedSlot, fetcher }));
  }

  const batch = persistShopBatch({
    items,
    workflowId,
    gender: resolvedGender,
    shopUrl: crawlRes.shopUrl,
    shopId: crawlRes.shopId,
    shopName: crawlRes.shopName,
    keyword: resolvedKeyword,
    rawCommand: command || '',
    targetSlot: resolvedSlot,
    skippedDuplicateCount: crawlRes.skippedDuplicateCount || 0,
    source: 'playwright',
  });

  return { ok: true, batch };
}

function normalizeImageEntries(rawImages, fallbackTitle = '') {
  const seen = new Set();
  const out = [];
  for (const entry of rawImages || []) {
    const rawUrl = typeof entry === 'string' ? entry : entry?.url;
    const u = shopeeImgUrl(rawUrl);
    if (!u || seen.has(u)) continue;
    seen.add(u);
    const idx = out.length;
    out.push({
      id: u,
      url: u,
      name: (typeof entry === 'object' && entry?.name) || (fallbackTitle ? `${fallbackTitle.slice(0, 40)} #${idx + 1}` : `Ảnh ${idx + 1}`),
      isFallback: false,
      suggested: idx < 3,
    });
  }
  return out;
}

function normalizeIncomingPickerItems(rawItems = [], fallbackShopId = null) {
  const normalized = [];
  for (const raw of rawItems || []) {
    if (!raw || typeof raw !== 'object') continue;
    const urlStr = String(raw.url || raw.productUrl || '').trim();
    const parsedIds = urlStr ? parseProductIds(urlStr, 'shopee') : null;
    const itemId = String(raw.itemId || parsedIds?.itemId || '').trim();
    const shopId = String(raw.shopId || parsedIds?.shopId || fallbackShopId || '').trim();
    if (!/^\d{4,20}$/.test(itemId) || !/^\d{2,20}$/.test(shopId)) continue;

    const title = String(raw.title || raw.name || '').trim()
      || (urlStr ? extractSlugFallback(urlStr) : '')
      || `Sản phẩm #${itemId}`;
    const sold = Math.max(0, Number(raw.sold) || parseSoldCount(raw.soldText));
    const soldText = String(raw.soldText || (sold > 0 ? `Đã bán ${sold.toLocaleString('vi-VN')}` : '')).trim();
    const price = parseShopeeMoney(raw.price ?? raw.priceText);
    const imgCandidates = [
      ...(Array.isArray(raw.images) ? raw.images : []),
      ...(raw.image ? [raw.image] : []),
      ...(raw.thumb ? [raw.thumb] : []),
    ];
    const imgs = [...new Set(imgCandidates.map((x) => shopeeImgUrl(typeof x === 'string' ? x : x?.url)).filter(Boolean))];

    normalized.push({
      itemId,
      shopId,
      title,
      sold,
      soldText,
      price,
      images: imgs,
      url: `https://shopee.vn/product/${shopId}/${itemId}`,
    });
  }
  return normalized;
}

function buildBatchItemRecord(raw, { slot, gender, keyword, source }) {
  const imgs = normalizeImageEntries(raw.images, raw.title);
  const canonicalUrl = `https://shopee.vn/product/${raw.shopId}/${raw.itemId}`;
  return {
    itemId: raw.itemId,
    shopId: raw.shopId,
    url: canonicalUrl,
    affiliateUrl: canonicalUrl,
    platform: 'shopee',
    title: raw.title,
    rawTitle: raw.title,
    description: '',
    features: [],
    price: raw.price ?? null,
    commission: null,
    commissionRateBps: null,
    commissionRateText: '',
    commissionNote: '',
    sold: raw.sold || 0,
    soldText: raw.soldText || (raw.sold ? `Đã bán ${raw.sold.toLocaleString('vi-VN')}` : ''),
    images: imgs,
    thumb: imgs[0]?.url || null,
    slot,
    gender,
    keyword,
    status: 'pending_clean',
    cleanedAssetId: null,
    source,
  };
}

/**
 * Tạo ngữ cảnh fallback để mở lại trang Shopee khi bổ sung bù cho lô chọn thủ công ngoài shop (nhiều shop / trang tìm kiếm).
 */
export function buildManualRefillFallback(batch, { count = 1, slot = '', replaceItemIds = [] } = {}) {
  const rawUrl = String(batch?.shopUrl || '').trim();
  const kw = String(batch?.keyword || '').trim();
  const openUrl = /^https?:\/\/[^/]*shopee\.vn/i.test(rawUrl)
    ? rawUrl
    : kw
      ? `https://shopee.vn/search?keyword=${encodeURIComponent(kw)}`
      : 'https://shopee.vn/';
  const gender = batch?.gender === 'male' ? 'male' : 'female';
  const workflowId = batch?.workflowId || (gender === 'male' ? 'anh-model-nam' : 'anh-model');
  const resolvedSlot = String(slot || batch?.targetSlot || (gender === 'male' ? 'top' : 'dress')).trim();
  const resolvedCount = Math.max(1, Math.min(20, Number(count) || 1));
  return {
    ok: true,
    openUrl,
    shopUrl: openUrl,
    shopId: null,
    username: null,
    keyword: kw,
    gender,
    slot: resolvedSlot,
    count: resolvedCount,
    workflowId,
    rawCommand: '',
    replaceItemIds: Array.isArray(replaceItemIds) ? replaceItemIds.map((x) => String(x)).filter(Boolean) : [],
  };
}

/**
 * Nhận danh sách sản phẩm trực tiếp từ tiện ích Chrome thật (hoặc dán link), lọc trùng theo itemId,
 * xếp theo lượt bán giảm dần (hoặc giữ thứ tự đã chọn nếu `preserveOrder`), tạo lô mới HOẶC bổ sung bù trực tiếp vào các vị trí bị bỏ qua của `targetBatchId`.
 * KHÔNG dùng Playwright và KHÔNG gọi affiliate.shopee.vn.
 */
export function createShopBatchFromItems({
  items = [],
  shopUrl = '',
  shopId = null,
  shopName = '',
  keyword = '',
  gender = null,
  slot = '',
  count = null,
  workflowId: reqWorkflowId = '',
  rawCommand = '',
  source = 'chrome_extension',
  allowDuplicate = false,
  preserveOrder = false,
  targetBatchId = null,
  replaceItemIds = null,
} = {}) {
  const pending = pendingShopContext || {};
  const resolvedTargetBatchId = String(targetBatchId || pending.targetBatchId || '').trim() || null;
  const targetBatch = resolvedTargetBatchId
    ? (db.shopBatches || []).find((b) => b.id === resolvedTargetBatchId) || null
    : null;
  if (resolvedTargetBatchId && !targetBatch && pending.targetBatchId === resolvedTargetBatchId) {
    pendingShopContext = null;
  }

  const resolvedGender = gender === 'male'
    ? 'male'
    : gender === 'female'
      ? 'female'
      : targetBatch?.gender === 'male' || targetBatch?.gender === 'female'
        ? targetBatch.gender
        : (pending.gender === 'male' ? 'male' : 'female');
  const resolvedKeyword = String(keyword || targetBatch?.keyword || (source === 'chrome_extension_manual' && !targetBatch ? '' : pending.keyword) || '').trim();
  const resolvedSlot = String(
    slot || targetBatch?.targetSlot || pending.slot || (resolvedGender === 'male' ? 'top' : 'dress'),
  ).trim();
  const resolvedCount = Math.max(1, Math.min(20, Number(count ?? pending.count ?? 5) || 5));
  const resolvedShopUrl = String(shopUrl || pending.shopUrl || '').trim();
  const parsedShop = parseShopIdentifier(resolvedShopUrl);
  const hasExplicitMultiShop = shopId === null && source === 'chrome_extension_manual';
  const resolvedShopId = hasExplicitMultiShop
    ? null
    : (String(shopId || pending.shopId || parsedShop?.shopId || '').trim() || null);
  const resolvedShopName = String(
    shopName
    || pending.shopName
    || parsedShop?.username
    || (resolvedShopId ? `Shop #${resolvedShopId}` : (source === 'chrome_extension_manual' ? 'Chọn thủ công Shopee' : 'Shop Shopee')),
  ).trim();
  const workflowId = resolveTargetWorkflowId(reqWorkflowId, resolvedGender, targetBatch?.workflowId || pending.workflowId || '');

  const normalized = normalizeIncomingPickerItems(items, resolvedShopId);
  if (!normalized.length) {
    return {
      ok: false,
      reason: 'empty',
      skippedDuplicateCount: 0,
      totalFound: 0,
      message: 'Không tìm thấy link sản phẩm Shopee hợp lệ trên trang này — hãy cuộn trang để thẻ sản phẩm tải xong rồi thử lại.',
    };
  }

  // Nếu đang bổ sung bù vào lô có sẵn: khoá chắc mọi mẫu lỗi / bỏ qua của lô đó vào lịch sử trước khi lọc trùng
  const reqReplaceIds = Array.isArray(replaceItemIds) && replaceItemIds.length
    ? replaceItemIds.map((x) => String(x || '').trim()).filter(Boolean)
    : Array.isArray(pending.replaceItemIds)
      ? pending.replaceItemIds.map((x) => String(x || '').trim()).filter(Boolean)
      : [];

  if (targetBatch) {
    const locked = [];
    for (const it of targetBatch.items || []) {
      if (it.status === 'skipped' || reqReplaceIds.includes(it.itemId)) {
        it.status = 'skipped';
        locked.push({
          itemId: it.itemId,
          shopId: it.shopId,
          shopUrl: it.shopId ? `https://shopee.vn/shop/${it.shopId}` : targetBatch.shopUrl,
          url: it.url,
          title: it.title,
          keyword: it.keyword || targetBatch.keyword,
          gender: targetBatch.gender,
          slot: it.slot,
          sold: it.sold,
          price: it.price,
          status: 'skipped',
        });
      }
    }
    if (locked.length) recordShopeeHistory(locked);
  }

  const usedIds = allowDuplicate ? new Set() : collectUsedShopeeItemIds();
  const picked = filterAndSortShopItems(normalized, {
    excludeItemIds: usedIds,
    count: resolvedCount,
    preserveOrder: !!preserveOrder,
  });

  if (!picked.selected.length) {
    return {
      ok: false,
      reason: 'empty',
      skippedDuplicateCount: picked.skippedDuplicateCount,
      totalFound: picked.totalFound,
      message: picked.skippedDuplicateCount > 0
        ? `Cả ${picked.skippedDuplicateCount} sản phẩm đang hiển thị đều đã dùng hoặc bị bỏ qua trước đó (trùng ID) — hãy bấm sang Trang 2 / shop khác trên Shopee hoặc xoá bớt Lịch sử ID.`
        : 'Không có sản phẩm nào phù hợp để gom.',
    };
  }

  if (targetBatch) {
    const targetIndices = [];
    for (const rid of reqReplaceIds) {
      const i = (targetBatch.items || []).findIndex((it) => it.itemId === rid);
      if (i >= 0 && !targetIndices.includes(i)) targetIndices.push(i);
    }
    (targetBatch.items || []).forEach((it, i) => {
      if (it.status === 'skipped' && !targetIndices.includes(i)) targetIndices.push(i);
    });

    const addedItems = picked.selected.map((raw) => {
      const repIdx = targetIndices.shift();
      const repOld = repIdx !== undefined ? targetBatch.items[repIdx] : null;
      const itemSlot = (!slot && repOld?.slot) ? repOld.slot : resolvedSlot;
      const itemRecord = buildBatchItemRecord(raw, {
        slot: itemSlot,
        gender: resolvedGender,
        keyword: resolvedKeyword,
        source,
      });
      if (repIdx !== undefined) {
        targetBatch.items[repIdx] = itemRecord;
      } else {
        targetBatch.items.push(itemRecord);
      }
      return itemRecord;
    });

    recordShopeeHistory(
      addedItems.map((it) => ({
        itemId: it.itemId,
        shopId: it.shopId,
        shopUrl: it.shopId ? `https://shopee.vn/shop/${it.shopId}` : targetBatch.shopUrl,
        url: it.url,
        title: it.title,
        keyword: it.keyword,
        gender: targetBatch.gender,
        slot: it.slot,
        sold: it.sold,
        price: it.price,
        commission: it.commission,
        status: 'staged',
      })),
    );

    const activeCount = (targetBatch.items || []).filter((it) => it.status !== 'skipped').length;
    const bgPlan = skipsRotatedBackgrounds(targetBatch.workflowId)
      ? { ids: [], total: 0, startNumber: 0, endNumber: 0 }
      : pickNextBackgrounds(targetBatch.workflowId, Math.max(1, activeCount), { commit: false });
    targetBatch.backgroundIds = bgPlan.ids;
    targetBatch.backgroundRange = bgPlan.total ? `#${bgPlan.startNumber}–#${bgPlan.endNumber}/${bgPlan.total}` : '';
    targetBatch.skippedDuplicateCount = picked.skippedDuplicateCount;

    const remainingSkipped = (targetBatch.items || []).filter((it) => it.status === 'skipped');
    if (pendingShopContext?.targetBatchId === targetBatch.id) {
      if (remainingSkipped.length > 0 && (pendingShopContext.count || 0) > addedItems.length) {
        pendingShopContext.count = Math.min(remainingSkipped.length, (pendingShopContext.count || 0) - addedItems.length);
        pendingShopContext.replaceItemIds = remainingSkipped.map((it) => it.itemId);
        pendingShopContext.updatedAt = Date.now();
      } else {
        pendingShopContext = null;
      }
    }

    save();
    return {
      ok: true,
      mode: 'refilled',
      batch: targetBatch,
      addedItems,
      addedCount: addedItems.length,
      remainingSkippedCount: remainingSkipped.length,
      skippedDuplicateCount: picked.skippedDuplicateCount,
      totalFound: picked.totalFound,
    };
  }

  const uniqueShopIds = new Set(picked.selected.map((x) => x.shopId).filter(Boolean));
  const finalShopId = resolvedShopId || (uniqueShopIds.size === 1 ? [...uniqueShopIds][0] : null);
  const finalShopUrl = resolvedShopUrl || (finalShopId ? `https://shopee.vn/shop/${finalShopId}` : '');

  const batchItems = picked.selected.map((raw) =>
    buildBatchItemRecord(raw, {
      slot: resolvedSlot,
      gender: resolvedGender,
      keyword: resolvedKeyword,
      source,
    }),
  );

  const batch = persistShopBatch({
    items: batchItems,
    workflowId,
    gender: resolvedGender,
    shopUrl: finalShopUrl,
    shopId: finalShopId,
    shopName: resolvedShopName,
    keyword: resolvedKeyword,
    rawCommand: rawCommand || pending.rawCommand || '',
    targetSlot: resolvedSlot,
    skippedDuplicateCount: picked.skippedDuplicateCount,
    source,
  });

  return {
    ok: true,
    mode: 'created',
    batch,
    addedItems: batchItems,
    addedCount: batchItems.length,
    remainingSkippedCount: 0,
    skippedDuplicateCount: picked.skippedDuplicateCount,
    totalFound: picked.totalFound,
  };
}

/**
 * Tạo lô hoặc bổ sung bù mẫu vào lô đang có từ danh sách link sản phẩm người dùng dán thủ công.
 */
export async function createShopBatchFromLinks({
  linksText = '',
  links = [],
  shopUrl = '',
  keyword = '',
  gender = null,
  slot = '',
  count = null,
  workflowId = '',
  targetBatchId = null,
  replaceItemIds = null,
} = {}) {
  const rawTokens = Array.isArray(links) && links.length
    ? links
    : String(linksText || '').split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
  const urlTokens = [...new Set(rawTokens.filter((t) => /shopee\.|shope\.ee|shp\.ee|-i\.\d+\.\d+|\/product\/\d+\/\d+/i.test(t)))].slice(0, 20);
  if (!urlTokens.length) {
    return { ok: false, reason: 'error', message: 'Chưa có đường link sản phẩm Shopee nào hợp lệ.' };
  }

  const items = [];
  for (const raw of urlTokens) {
    let target = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    if (/(shope\.ee|shp\.ee|s\.shopee\.vn)/i.test(target)) {
      try {
        const r = await resolveRedirects(target);
        if (r?.finalUrl) target = r.finalUrl;
      } catch {}
    }
    const ids = parseProductIds(target, 'shopee');
    if (!ids?.itemId || !ids?.shopId) continue;

    let fetched = null;
    try {
      fetched = await fetchProduct(target, { browser: false, offer: false });
    } catch {}

    items.push({
      itemId: ids.itemId,
      shopId: ids.shopId,
      url: target,
      title: fetched?.title || extractSlugFallback(target) || `Sản phẩm #${ids.itemId}`,
      price: fetched?.price ?? null,
      images: Array.isArray(fetched?.images) ? fetched.images : [],
      sold: 0,
    });
  }

  return createShopBatchFromItems({
    items,
    shopUrl,
    keyword,
    gender,
    slot,
    count: count ?? items.length,
    workflowId,
    source: 'links_paste',
    targetBatchId,
    replaceItemIds,
  });
}

/**
 * Nhận bộ ảnh từ trang chi tiết 1 sản phẩm Shopee (trên Chrome thật): cập nhật item đang có trong Khay Chờ,
 * bổ sung bù vào lô `targetBatchId` nếu đang ở chế độ bù, hoặc tạo lô 1 mẫu mới.
 */
export function updateShopBatchItemImages({
  itemId = '',
  shopId = null,
  url = '',
  title = '',
  price = null,
  sold = null,
  soldText = '',
  images = [],
  targetBatchId = null,
  replaceItemIds = null,
} = {}) {
  const ids = url ? parseProductIds(url, 'shopee') : null;
  const resolvedItemId = String(itemId || ids?.itemId || '').trim();
  const resolvedShopId = String(shopId || ids?.shopId || '').trim();
  if (!/^\d{4,20}$/.test(resolvedItemId)) {
    return { ok: false, reason: 'error', message: 'Không tách được itemId sản phẩm Shopee.' };
  }

  const normalizedImgs = normalizeImageEntries(images, title);
  const parsedPrice = parseShopeeMoney(price);
  const parsedSold = Math.max(0, Number(sold) || parseSoldCount(soldText));

  for (const batch of db.shopBatches || []) {
    const item = (batch.items || []).find((it) => it.itemId === resolvedItemId);
    if (item && item.status !== 'skipped') {
      if (normalizedImgs.length) {
        item.images = normalizedImgs;
        item.thumb = normalizedImgs[0].url;
      }
      if (title && (!item.title || /^Sản phẩm #/.test(item.title))) item.title = String(title).trim();
      if (parsedPrice && !(item.price > 0)) item.price = parsedPrice;
      if (parsedSold > 0 && !(item.sold > 0)) {
        item.sold = parsedSold;
        item.soldText = soldText || `Đã bán ${parsedSold.toLocaleString('vi-VN')}`;
      }
      save();
      return { ok: true, mode: 'updated', batch, item };
    }
  }

  const resolvedTargetBatchId = String(targetBatchId || pendingShopContext?.targetBatchId || '').trim() || null;
  const hasTarget = resolvedTargetBatchId && (db.shopBatches || []).some((b) => b.id === resolvedTargetBatchId);

  const res = createShopBatchFromItems({
    items: [{
      itemId: resolvedItemId,
      shopId: resolvedShopId,
      url: url || (resolvedShopId ? `https://shopee.vn/product/${resolvedShopId}/${resolvedItemId}` : ''),
      title,
      price: parsedPrice,
      sold: parsedSold,
      soldText,
      images: normalizedImgs,
    }],
    shopId: resolvedShopId,
    count: 1,
    source: 'chrome_extension',
    allowDuplicate: !hasTarget,
    targetBatchId: resolvedTargetBatchId,
    replaceItemIds: replaceItemIds || pendingShopContext?.replaceItemIds || null,
  });
  return res.ok ? { ok: true, mode: res.mode || 'created', batch: res.batch, item: res.addedItems?.[0] || res.batch.items[0] } : res;
}

export function updateShopBatchItem(batchId, itemId, patch = {}) {
  const batch = (db.shopBatches || []).find((b) => b.id === batchId);
  if (!batch) throw new Error('Không tìm thấy lô sản phẩm này');
  const item = (batch.items || []).find((it) => it.itemId === String(itemId));
  if (!item) throw new Error('Không tìm thấy sản phẩm trong lô');

  if (patch.status && ['pending_clean', 'cleaned', 'skipped'].includes(patch.status)) {
    item.status = patch.status;
  }
  if ('cleanedAssetId' in patch) item.cleanedAssetId = patch.cleanedAssetId || null;
  if (patch.slot) item.slot = patch.slot;
  if ('affiliateUrl' in patch) item.affiliateUrl = String(patch.affiliateUrl || '').trim();
  if (typeof patch.title === 'string' && patch.title.trim()) item.title = patch.title.trim();
  if (typeof patch.rawTitle === 'string') item.rawTitle = patch.rawTitle.trim();
  if ('price' in patch) item.price = patch.price === null || patch.price === '' ? null : parseShopeeMoney(patch.price);
  if (Array.isArray(patch.features)) item.features = patch.features.map((x) => String(x)).filter(Boolean);
  if (typeof patch.description === 'string') item.description = patch.description;
  if (typeof patch.fetched === 'boolean') item.fetched = patch.fetched;
  if (typeof patch.fetchNote === 'string') item.fetchNote = patch.fetchNote;
  if (Array.isArray(patch.images) && patch.images.length) {
    item.images = normalizeImageEntries(patch.images, item.title);
    if (item.images[0]?.url) item.thumb = item.images[0].url;
  }

  if (item.cleanedAssetId) {
    const cleanedAsset = (db.assets || []).find((a) => a.id === item.cleanedAssetId);
    if (cleanedAsset) {
      const curProd = cleanedAsset.product && typeof cleanedAsset.product === 'object' ? { ...cleanedAsset.product } : {};
      const itemRealTitle = item.title && !/^Sản phẩm #\d+$/i.test(String(item.title).trim()) ? String(item.title).trim() : '';
      const curRealTitle = curProd.title && !/^Sản phẩm #\d+$/i.test(String(curProd.title).trim()) ? String(curProd.title).trim() : '';
      cleanedAsset.product = {
        ...curProd,
        ...(curRealTitle ? { title: curRealTitle } : itemRealTitle ? { title: itemRealTitle } : {}),
        ...(curProd.rawTitle ? {} : item.rawTitle ? { rawTitle: item.rawTitle } : {}),
        ...(curProd.price > 0 ? {} : item.price > 0 ? { price: item.price } : {}),
        ...(curProd.url ? {} : item.url ? { url: item.url } : {}),
        ...(curProd.affiliateUrl ? {} : item.affiliateUrl ? { affiliateUrl: item.affiliateUrl } : {}),
        ...(curProd.platform && curProd.platform !== 'unknown' ? {} : item.platform ? { platform: item.platform } : {}),
        ...(curProd.shopId ? {} : item.shopId ? { shopId: item.shopId } : {}),
        ...(curProd.itemId ? {} : item.itemId ? { itemId: item.itemId } : {}),
        ...(curProd.description ? {} : item.description ? { description: item.description } : {}),
        ...(Array.isArray(curProd.features) && curProd.features.length ? {} : Array.isArray(item.features) && item.features.length ? { features: [...item.features] } : {}),
      };
    }
  }

  if (item.status === 'cleaned' || item.status === 'skipped') {
    recordShopeeHistory([{
      itemId: item.itemId,
      title: item.title,
      price: item.price,
      status: item.status === 'cleaned' ? 'used' : 'skipped',
      slot: item.slot,
    }]);
  }
  save();
  return { ok: true, batch, item };
}

/**
 * Bỏ qua mẫu hiện tại (vẫn giữ ID trong lịch sử để không trùng) và lấy bù 1 mẫu bán chạy kế tiếp từ cùng shop & từ khoá.
 */
export async function replaceShopBatchItem(batchId, itemId, { crawler = crawlShopBestSellers, fetcher = fetchProduct } = {}) {
  const batch = (db.shopBatches || []).find((b) => b.id === batchId);
  if (!batch) throw new Error('Không tìm thấy lô sản phẩm này');
  const idx = (batch.items || []).findIndex((it) => it.itemId === String(itemId));
  if (idx < 0) throw new Error('Không tìm thấy sản phẩm cần đổi trong lô');

  if (crawler === crawlShopBestSellers && (batch.source === 'chrome_extension' || batch.source === 'chrome_extension_manual' || batch.source === 'links_paste')) {
    const old = batch.items[idx];
    old.status = 'skipped';
    recordShopeeHistory([{
      itemId: old.itemId,
      shopId: old.shopId,
      shopUrl: old.shopId ? `https://shopee.vn/shop/${old.shopId}` : batch.shopUrl,
      url: old.url,
      title: old.title,
      keyword: old.keyword || batch.keyword,
      gender: batch.gender,
      slot: old.slot,
      sold: old.sold,
      price: old.price,
      status: 'skipped',
    }]);
    save();
    const prep = buildShopBestSellersUrl({
      shopUrl: batch.shopUrl,
      keyword: batch.keyword,
      gender: batch.gender,
      slot: old?.slot || batch.targetSlot,
      count: 1,
      workflowId: batch.workflowId,
    });
    const resolvedPrep = prep.ok
      ? prep
      : buildManualRefillFallback(batch, {
          count: 1,
          slot: old?.slot || batch.targetSlot,
          replaceItemIds: [old.itemId],
        });
    setPendingShopContext({
      command: resolvedPrep.rawCommand,
      shopUrl: resolvedPrep.shopUrl,
      shopId: resolvedPrep.shopId,
      username: resolvedPrep.username,
      keyword: resolvedPrep.keyword,
      gender: resolvedPrep.gender,
      slot: resolvedPrep.slot,
      count: 1,
      workflowId: resolvedPrep.workflowId,
      openUrl: resolvedPrep.openUrl,
      targetBatchId: batch.id,
      targetBatchName: batch.shopName || 'Lô hiện tại',
      replaceItemIds: [old.itemId],
    });
    return {
      ok: false,
      reason: 'useExtension',
      targetBatchId: batch.id,
      openUrl: resolvedPrep.openUrl,
      message: `Đã khoá ID #${old.itemId} chống trùng và bật chế độ bù 1 mẫu cho "${batch.shopName || 'lô hiện tại'}" — bấm nút gửi bù ở góc dưới phải trang Shopee (hoặc chọn mẫu khác rồi gửi bù).`,
    };
  }

  const old = batch.items[idx];
  recordShopeeHistory([{ itemId: old.itemId, status: 'skipped' }]);

  const usedIds = collectUsedShopeeItemIds();
  const crawlRes = await crawler({
    shopUrl: batch.shopUrl,
    keyword: batch.keyword,
    count: 1,
    excludeItemIds: usedIds,
  });

  if (!crawlRes?.ok) return crawlRes;
  if (!crawlRes.items?.length) {
    old.status = 'skipped';
    save();
    return { ok: false, reason: 'empty', message: 'Không còn mẫu mới chưa trùng nào khác trong shop với từ khoá này.', batch };
  }

  const replacement = await enrichCrawledItem(crawlRes.items[0], {
    keyword: batch.keyword,
    gender: batch.gender,
    slot: old.slot || batch.targetSlot,
    fetcher,
  });

  recordShopeeHistory([{
    itemId: replacement.itemId,
    shopId: replacement.shopId,
    shopUrl: batch.shopUrl,
    url: replacement.url,
    title: replacement.title,
    keyword: batch.keyword,
    gender: batch.gender,
    slot: replacement.slot,
    sold: replacement.sold,
    price: replacement.price,
    commission: replacement.commission,
    status: 'staged',
  }]);

  batch.items[idx] = replacement;
  save();
  return { ok: true, batch, replacement };
}
