(() => {
  if (window.__wvShopeePickerLoaded) return;
  window.__wvShopeePickerLoaded = true;

  const ROOT_ID = 'wv-shopee-picker-root';
  const PAGE_STYLE_ID = 'wv-shopee-picker-page-style';
  const SKIP_PATH_RE = /\/(verify|buyer\/login|cart|checkout|user\/|account)/i;
  const PROD_HREF_RE = /-i\.(\d+)\.(\d+)|\/product\/(\d+)\/(\d+)|\/opaanlp\/(\d+)\/(\d+)/;
  const STORAGE_SELECTED_KEY = 'wv_selected_items_v1';
  const STORAGE_GENDER_KEY = 'wv_manual_gender_v1';
  const MAX_SELECTED = 20;

  let studioCtx = { pending: null, usedItemIds: [] };
  let studioOnline = null;
  let contextInvalidated = false;
  let collapsed = false;
  let customCount = null;
  let lastPendingKey = '';
  let statusMsg = null; // { ok, text }
  let busy = false;
  let lastUrl = location.href;
  let lastRenderSig = '';
  let selectedItems = []; // [{ itemId, shopId, url, title, priceText, soldText, sold, images }]
  let manualGender = null; // 'female' | 'male' | null
  let scannedItemsById = new Map();
  let syncTimer = null;

  const escHtml = (s) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  function cleanImageUrl(raw) {
    if (!raw || !/^https?:/i.test(raw)) return '';
    return String(raw)
      .trim()
      .replace(/@[^/?#]*$/, '')
      .replace(/_tn(?=\.[a-z]+(?:$|\?)|$)/i, '');
  }

  function parseSoldText(raw) {
    const s = String(raw || '').toLowerCase().replace(/đã\s*bán|sold/gi, '').trim();
    if (!s) return 0;
    const m = s.match(/([\d.,]+)\s*(tr|m|triệu|trieu|k|nghìn|nghin)?/i);
    if (!m) return 0;
    const num = m[1];
    const unit = (m[2] || '').toLowerCase();
    if (unit === 'tr' || unit === 'm' || unit === 'triệu' || unit === 'trieu') {
      const v = parseFloat(num.replace(',', '.'));
      return Number.isFinite(v) ? Math.round(v * 1_000_000) : 0;
    }
    if (unit === 'k' || unit === 'nghìn' || unit === 'nghin') {
      const v = parseFloat(num.replace(',', '.'));
      return Number.isFinite(v) ? Math.round(v * 1_000) : 0;
    }
    const v = Number(num.replace(/[.,]/g, ''));
    return Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0;
  }

  function parseShopIdsFromLocation() {
    const p = decodeURIComponent(location.pathname);
    const mProd = p.match(/-i\.(\d+)\.(\d+)/) || p.match(/\/product\/(\d+)\/(\d+)/) || p.match(/\/opaanlp\/(\d+)\/(\d+)/);
    if (mProd) return { isProduct: true, shopId: mProd[1], itemId: mProd[2] };
    const mShop = p.match(/^\/shop\/(\d+)/i);
    if (mShop) return { isProduct: false, shopId: mShop[1], username: null };
    const seg = p.split('/').filter(Boolean)[0] || '';
    if (seg && !/^(search|flash_sale|mall|daily_discover|opaanlp)/i.test(seg)) {
      return { isProduct: false, shopId: null, username: seg };
    }
    return { isProduct: false, shopId: null, username: null };
  }

  function detectShopName() {
    const h1 = document.querySelector('h1')?.textContent?.trim() || '';
    if (h1 && !parseShopIdsFromLocation().isProduct) return h1;
    return document.title
      .replace(/\s*[-|–]\s*Shopee.*$/i, '')
      .replace(/^Shopee Việt Nam\s*[-|–]?\s*/i, '')
      .trim();
  }

  function hasStorage() {
    try {
      return Boolean(chrome?.runtime?.id && chrome?.storage?.local);
    } catch {
      return false;
    }
  }

  function sanitizePlainItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const itemId = String(raw.itemId || '').trim();
    if (!/^\d{4,20}$/.test(itemId)) return null;
    const shopId = String(raw.shopId || '').trim();
    const images = [...new Set((Array.isArray(raw.images) ? raw.images : []).map(cleanImageUrl).filter(Boolean))].slice(0, 10);
    return {
      itemId,
      shopId,
      url: String(raw.url || (shopId ? `https://shopee.vn/product/${shopId}/${itemId}` : '')).trim(),
      title: String(raw.title || `Sản phẩm #${itemId}`).trim(),
      priceText: String(raw.priceText || '').trim(),
      soldText: String(raw.soldText || '').trim(),
      sold: Math.max(0, Number(raw.sold) || 0),
      images,
    };
  }

  function loadStoredState() {
    return new Promise((resolve) => {
      if (!hasStorage()) {
        resolve();
        return;
      }
      try {
        chrome.storage.local.get([STORAGE_SELECTED_KEY, STORAGE_GENDER_KEY], (data) => {
          if (chrome.runtime?.lastError) {
            resolve();
            return;
          }
          const rawList = Array.isArray(data?.[STORAGE_SELECTED_KEY]) ? data[STORAGE_SELECTED_KEY] : [];
          const seen = new Set();
          selectedItems = [];
          for (const entry of rawList) {
            const clean = sanitizePlainItem(entry);
            if (!clean || seen.has(clean.itemId)) continue;
            seen.add(clean.itemId);
            selectedItems.push(clean);
            if (selectedItems.length >= MAX_SELECTED) break;
          }
          const g = data?.[STORAGE_GENDER_KEY];
          manualGender = g === 'male' || g === 'female' ? g : null;
          resolve();
        });
      } catch {
        resolve();
      }
    });
  }

  function saveSelectedItems() {
    if (!hasStorage()) return Promise.resolve();
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [STORAGE_SELECTED_KEY]: selectedItems }, () => resolve());
      } catch {
        resolve();
      }
    });
  }

  function saveManualGender() {
    if (!hasStorage()) return Promise.resolve();
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [STORAGE_GENDER_KEY]: manualGender }, () => resolve());
      } catch {
        resolve();
      }
    });
  }

  function findSelectedIndex(itemId) {
    const id = String(itemId || '').trim();
    return selectedItems.findIndex((it) => it.itemId === id);
  }

  async function toggleSelectItem(rawItem) {
    const plain = sanitizePlainItem(rawItem);
    if (!plain) return;
    const idx = findSelectedIndex(plain.itemId);
    if (idx >= 0) {
      selectedItems = selectedItems.filter((it) => it.itemId !== plain.itemId);
      statusMsg = null;
    } else {
      if (selectedItems.length >= MAX_SELECTED) {
        statusMsg = { ok: false, text: `Chỉ chọn tối đa ${MAX_SELECTED} mẫu mỗi lần gửi — hãy gửi hoặc bỏ bớt mẫu cũ.` };
        render();
        return;
      }
      selectedItems = [...selectedItems, plain];
      statusMsg = null;
    }
    await saveSelectedItems();
    syncCardOverlays();
    render();
  }

  async function removeSelectedItem(itemId) {
    const id = String(itemId || '').trim();
    if (!id) return;
    selectedItems = selectedItems.filter((it) => it.itemId !== id);
    await saveSelectedItems();
    syncCardOverlays();
    render();
  }

  async function clearSelectedItems() {
    selectedItems = [];
    await saveSelectedItems();
    syncCardOverlays();
    render();
  }

  try {
    chrome?.storage?.onChanged?.addListener((changes, area) => {
      if (area !== 'local') return;
      let changed = false;
      if (changes[STORAGE_SELECTED_KEY]) {
        const rawList = Array.isArray(changes[STORAGE_SELECTED_KEY].newValue) ? changes[STORAGE_SELECTED_KEY].newValue : [];
        const seen = new Set();
        const next = [];
        for (const entry of rawList) {
          const clean = sanitizePlainItem(entry);
          if (!clean || seen.has(clean.itemId)) continue;
          seen.add(clean.itemId);
          next.push(clean);
          if (next.length >= MAX_SELECTED) break;
        }
        selectedItems = next;
        changed = true;
      }
      if (changes[STORAGE_GENDER_KEY]) {
        const g = changes[STORAGE_GENDER_KEY].newValue;
        manualGender = g === 'male' || g === 'female' ? g : null;
        changed = true;
      }
      if (changed) {
        syncCardOverlays();
        render();
      }
    });
  } catch {}

  function pickLargestProductImg(container) {
    const imgs = [...container.querySelectorAll('img')];
    let bestUrl = '';
    let bestScore = -1;
    let seenSusercontent = 0;

    for (let idx = 0; idx < imgs.length; idx++) {
      const im = imgs[idx];
      const src = im.currentSrc || im.getAttribute('src') || im.getAttribute('data-src') || '';
      if (!src || !/^https?:/i.test(src) || src.startsWith('data:')) continue;
      const meta = `${im.alt || ''} ${im.className || ''} ${im.parentElement?.className || ''}`;
      if (/badge|icon|flag|label|sticker|tag|ribbon|frame|overlay|promo|banner/i.test(meta)) continue;

      const w = Math.max(im.naturalWidth || 0, im.clientWidth || 0);
      const h = Math.max(im.naturalHeight || 0, im.clientHeight || 0);
      if (w > 0 && w < 48 && h > 0 && h < 48) continue;

      let style = null;
      try { style = window.getComputedStyle(im); } catch {}
      const pointerNone = style?.pointerEvents === 'none';
      const isSecondAbsOverlay = seenSusercontent > 0 && style?.position === 'absolute';
      if (pointerNone || isSecondAbsOverlay) continue;

      const isSusercontent = /susercontent\.com\/file\//i.test(src);
      const isPngOverlay = /\.png(?:$|\?)/i.test(src) && !(im.alt || '').trim();
      const cw = im.clientWidth || w;
      const ch = im.clientHeight || h;

      let score = 0;
      if (isSusercontent) {
        score += 100_000;
        if (seenSusercontent === 0) score += 25_000;
        seenSusercontent++;
      }
      if ((im.alt || '').trim().length >= 3) score += 20_000;
      if (!isPngOverlay) score += 40_000;
      score += Math.min(cw * ch, 160_000) / 100;

      if (score > bestScore) {
        bestScore = score;
        bestUrl = cleanImageUrl(src);
      }
    }
    return bestUrl;
  }

  function scanShopCards() {
    const locInfo = parseShopIdsFromLocation();
    const anchors = [...document.querySelectorAll('a[href*="-i."], a[href*="/product/"], a[href*="/opaanlp/"]')];
    const seen = new Set();
    const items = [];
    const cardMap = new Map();
    const nextById = new Map();

    for (const a of anchors) {
      const href = a.getAttribute('href') || '';
      const m = href.match(PROD_HREF_RE);
      if (!m) continue;
      const shopId = m[1] || m[3] || m[5] || locInfo.shopId || '';
      const itemId = m[2] || m[4] || m[6] || '';
      if (!itemId) continue;
      if (locInfo.isProduct && itemId === locInfo.itemId) continue;

      const card = a.closest('[data-sqe="item"], li, [class*="shop-search-result-view__item"], [class*="shopee-search-item-result__item"], [class*="item-card"], [class*="col-xs-2-4"]') || a;

      if (!seen.has(itemId)) {
        seen.add(itemId);

        const rawText = (card.innerText || a.innerText || '').trim();
        const lines = rawText.split('\n').map((s) => s.trim()).filter(Boolean);

        const soldLine = lines.find((l) => /đã\s*bán|sold/i.test(l)) || '';
        const sold = parseSoldText(soldLine);
        const priceLine = lines.find((l) => /(?:₫|đ)\s*[\d.,]+|[\d.,]+\s*(?:₫|đ)/i.test(l) && !/đã\s*bán|giảm/i.test(l)) || '';
        const imgUrl = pickLargestProductImg(card) || pickLargestProductImg(a);
        const imgAlt = (card.querySelector('img[alt]')?.getAttribute('alt') || '').trim();

        const titleLine =
          card.querySelector('[data-sqe="name"]')?.textContent?.trim() ||
          lines.find((l) => (
            l.length >= 6 &&
            !/^[₫đ\d.,\s%-]+$/.test(l) &&
            !/^[-+]?\d+%$/.test(l) &&
            !/đã\s*bán|sold|yêu thích|mall|rẻ vô địch|tặng quà|mua kèm|trả góp/i.test(l)
          )) ||
          (imgAlt.length >= 6 ? imgAlt : '');

        const fullUrl = href.startsWith('http') ? href : `https://shopee.vn${href.startsWith('/') ? '' : '/'}${href}`;
        const item = {
          itemId,
          shopId,
          url: fullUrl,
          title: titleLine,
          priceText: priceLine,
          soldText: soldLine,
          sold,
          images: imgUrl ? [imgUrl] : [],
        };
        items.push(item);
        nextById.set(itemId, item);
      }

      if (!cardMap.has(itemId)) {
        const item = nextById.get(itemId);
        const rect = card.getBoundingClientRect();
        const tooSmall = (rect.width > 0 && rect.width < 90) || (rect.height > 0 && rect.height < 90);
        const bareTextAnchor = !item?.images?.length && card === a;
        if (!tooSmall && !bareTextAnchor) {
          cardMap.set(itemId, { card, anchor: a, item });
        }
      }
    }

    scannedItemsById = nextById;
    return { locInfo, items, cardMap };
  }

  function scanSingleProductPage() {
    const locInfo = parseShopIdsFromLocation();
    if (!locInfo.isProduct) return null;

    const title =
      document.querySelector('h1')?.textContent?.trim() ||
      document.title.replace(/\s*\|\s*Shopee.*$/i, '').trim() ||
      `Sản phẩm #${locInfo.itemId}`;

    const bodyText = document.body?.innerText || '';
    const priceMatch = bodyText.match(/₫\s*([\d.]{3,12})/);
    const priceText = priceMatch ? priceMatch[0] : '';
    const soldMatch = bodyText.match(/(?:Đã bán|sold)\s*([\d.,]+\s*(?:tr|k|m)?\+?)/i);
    const soldText = soldMatch ? soldMatch[0] : '';

    const galleryImgs = [];
    const seenImgs = new Set();
    for (const im of document.querySelectorAll('img')) {
      const src = im.currentSrc || im.getAttribute('src') || '';
      if (!/susercontent\.com\/file\//i.test(src)) continue;
      const w = Math.max(im.naturalWidth || 0, im.clientWidth || 0);
      const h = Math.max(im.naturalHeight || 0, im.clientHeight || 0);
      if (w > 0 && w < 44 && h > 0 && h < 44) continue;
      if (/avatar/i.test((im.alt || '') + ' ' + (im.className || ''))) continue;
      const clean = cleanImageUrl(src);
      if (!clean || seenImgs.has(clean)) continue;
      seenImgs.add(clean);
      galleryImgs.push(clean);
      if (galleryImgs.length >= 10) break;
    }

    return {
      itemId: locInfo.itemId,
      shopId: locInfo.shopId,
      url: location.href,
      title,
      priceText,
      soldText,
      sold: parseSoldText(soldText),
      images: galleryImgs,
    };
  }

  function ensurePageOverlayStyle() {
    if (document.getElementById(PAGE_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = PAGE_STYLE_ID;
    style.textContent = `
      .wv-card-host { position: relative !important; }
      [data-wv-picked="1"] {
        outline: 3px solid #22c55e !important;
        outline-offset: -3px !important;
        border-radius: 6px !important;
      }
      .wv-pick-btn {
        position: absolute !important;
        top: 6px !important;
        left: 6px !important;
        z-index: 40 !important;
        padding: 3px 8px !important;
        border-radius: 999px !important;
        border: 1px solid rgba(255, 255, 255, .35) !important;
        background: rgba(15, 23, 42, .86) !important;
        color: #f8fafc !important;
        font: 600 11px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
        cursor: pointer !important;
        box-shadow: 0 2px 8px rgba(0, 0, 0, .4) !important;
        pointer-events: auto !important;
        user-select: none !important;
        transition: background .12s, transform .1s !important;
      }
      .wv-pick-btn:hover:not([data-used="1"]) {
        background: #ee4d2d !important;
        border-color: #ee4d2d !important;
        color: #fff !important;
      }
      .wv-pick-btn[data-picked="1"] {
        background: #16a34a !important;
        border-color: #22c55e !important;
        color: #fff !important;
      }
      .wv-pick-btn[data-picked="1"]:hover {
        background: #dc2626 !important;
        border-color: #ef4444 !important;
      }
      .wv-pick-btn[data-used="1"] {
        background: rgba(15, 23, 42, .78) !important;
        border-color: #64748b !important;
        color: #94a3b8 !important;
        cursor: not-allowed !important;
      }
      html.wv-picker-collapsed .wv-pick-btn { display: none !important; }
      html.wv-picker-collapsed [data-wv-picked="1"] { outline: none !important; }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function syncCardOverlays() {
    if (SKIP_PATH_RE.test(location.pathname) || collapsed || contextInvalidated) return;
    ensurePageOverlayStyle();
    const { cardMap } = scanShopCards();
    const usedSet = new Set(studioCtx.usedItemIds || []);
    const activeCards = new Set();

    for (const [itemId, { card }] of cardMap.entries()) {
      if (!card || !card.isConnected) continue;
      activeCards.add(card);

      let pos = '';
      try { pos = window.getComputedStyle(card).position; } catch {}
      if (pos === 'static') card.classList.add('wv-card-host');

      let btn = [...card.children].find((el) => el.classList?.contains('wv-pick-btn'));
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'wv-pick-btn';
        card.appendChild(btn);
      }

      btn.dataset.itemId = itemId;
      const selIdx = findSelectedIndex(itemId);
      const isUsed = usedSet.has(itemId);

      if (selIdx >= 0) {
        btn.dataset.picked = '1';
        btn.dataset.used = '0';
        btn.textContent = `✓ #${selIdx + 1}`;
        btn.title = 'Bấm để bỏ chọn khỏi giỏ Video Studio';
        card.setAttribute('data-wv-picked', '1');
      } else if (isUsed) {
        btn.dataset.picked = '0';
        btn.dataset.used = '1';
        btn.textContent = '✓ Đã dùng';
        btn.title = 'SP đã từng dùng trong Video Studio (chống trùng ID)';
        card.removeAttribute('data-wv-picked');
      } else {
        btn.dataset.picked = '0';
        btn.dataset.used = '0';
        btn.textContent = '+ Chọn';
        btn.title = 'Chọn sản phẩm này gửi về Video Studio';
        card.removeAttribute('data-wv-picked');
      }
    }

    for (const el of document.querySelectorAll('[data-wv-picked="1"]')) {
      if (!activeCards.has(el)) {
        const btn = [...el.children].find((c) => c.classList?.contains('wv-pick-btn'));
        if (!btn || findSelectedIndex(btn.dataset.itemId) < 0) {
          el.removeAttribute('data-wv-picked');
        }
      }
    }
  }

  function scheduleOverlaySync(delay = 250) {
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncTimer = null;
      syncCardOverlays();
    }, delay);
  }

  // Chặn hoàn toàn sự kiện điều hướng thẻ <a> của Shopee khi người dùng bấm nút "+ Chọn"
  for (const evtName of ['pointerdown', 'mousedown', 'mouseup']) {
    document.addEventListener(
      evtName,
      (e) => {
        if (e.target?.closest?.('.wv-pick-btn')) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
        }
      },
      true,
    );
  }

  document.addEventListener(
    'click',
    (e) => {
      const btn = e.target?.closest?.('.wv-pick-btn');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      const itemId = String(btn.dataset.itemId || '').trim();
      if (!itemId) return;
      if (btn.dataset.used === '1' && btn.dataset.picked !== '1') {
        statusMsg = { ok: false, text: `⚠ SP #${itemId} đã có trong lịch sử Video Studio (chống trùng ID).` };
        render();
        return;
      }

      const item = scannedItemsById.get(itemId) || selectedItems.find((it) => it.itemId === itemId);
      if (item) toggleSelectItem(item);
    },
    true,
  );

  function sendMessage(msg) {
    return new Promise((resolve) => {
      try {
        if (!chrome?.runtime?.id) {
          contextInvalidated = true;
          resolve({ ok: false, invalidated: true, error: 'Tiện ích vừa được tải lại — bấm F5 (tải lại trang Shopee) để kết nối lại.' });
          return;
        }
        chrome.runtime.sendMessage(msg, (resp) => {
          if (chrome.runtime.lastError) {
            const errMsg = chrome.runtime.lastError.message || '';
            const isInv = /context invalidated/i.test(errMsg);
            if (isInv) contextInvalidated = true;
            resolve({
              ok: false,
              invalidated: isInv,
              error: isInv ? 'Tiện ích vừa được tải lại — bấm F5 (tải lại trang Shopee) để kết nối lại.' : errMsg,
            });
          } else {
            contextInvalidated = false;
            resolve(resp || { ok: false, error: 'Không nhận được phản hồi từ extension.' });
          }
        });
      } catch (e) {
        const errMsg = e?.message || 'Extension context error';
        const isInv = /context invalidated/i.test(errMsg);
        if (isInv) contextInvalidated = true;
        resolve({
          ok: false,
          invalidated: isInv,
          error: isInv ? 'Tiện ích vừa được tải lại — bấm F5 (tải lại trang Shopee) để kết nối lại.' : errMsg,
        });
      }
    });
  }

  async function refreshContext() {
    const res = await sendMessage({ type: 'GET_CONTEXT' });
    if (res?.ok && res.data?.ok) {
      studioOnline = true;
      contextInvalidated = false;
      const nextPending = res.data.pending || null;
      const nextKey = `${nextPending?.targetBatchId || ''}:${nextPending?.count || ''}:${(nextPending?.replaceItemIds || []).join(',')}`;
      if (nextKey !== lastPendingKey) {
        lastPendingKey = nextKey;
        customCount = null;
      }
      studioCtx = {
        pending: nextPending,
        usedItemIds: Array.isArray(res.data.usedItemIds) ? res.data.usedItemIds : [],
      };
    } else {
      studioOnline = false;
      if (res?.invalidated) contextInvalidated = true;
    }
    render();
  }

  function ensureStyles(host) {
    if (host.shadowRoot) return host.shadowRoot;
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      :host { all: initial; }
      .box {
        position: fixed; right: 16px; bottom: 16px; z-index: 2147483647;
        width: 348px; max-width: calc(100vw - 24px);
        background: #141824; color: #f1f5f9; border: 1px solid #334155;
        border-radius: 12px; padding: 12px 14px;
        box-shadow: 0 12px 32px rgba(0, 0, 0, .45);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 13px; line-height: 1.4;
      }
      .box.mini { width: auto; padding: 8px 12px; }
      .row { display: flex; align-items: center; gap: 8px; }
      .between { justify-content: space-between; }
      .col { display: flex; flex-direction: column; gap: 8px; }
      .muted { color: #94a3b8; font-size: 12px; }
      .btn {
        cursor: pointer; border: 1px solid #475569; background: #1e293b; color: #f8fafc;
        border-radius: 8px; padding: 6px 10px; font-size: 12px; font-weight: 600;
      }
      .btn:hover:not(:disabled) { background: #334155; }
      .btn:disabled { opacity: .55; cursor: not-allowed; }
      .btn.primary { background: #ee4d2d; border-color: #ee4d2d; color: #fff; width: 100%; padding: 8px 12px; font-size: 13px; }
      .btn.primary:hover:not(:disabled) { background: #d73d1e; }
      .btn.secondary { width: 100%; background: #1e293b; border-color: #475569; color: #e2e8f0; }
      .btn.ghost { background: transparent; border: none; color: #94a3b8; padding: 2px 6px; font-size: 15px; }
      .input {
        width: 52px; padding: 4px 6px; border-radius: 6px;
        border: 1px solid #475569; background: #0f172a; color: #f8fafc; font-size: 12px;
      }
      .pill {
        display: inline-block; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: 600;
        background: #1e293b; color: #cbd5e1; border: 1px solid #334155; font-family: inherit;
      }
      .pill.green { background: rgba(34, 197, 94, .16); color: #86efac; border-color: rgba(34, 197, 94, .4); }
      .pill.amber { background: rgba(245, 158, 11, .16); color: #fcd34d; border-color: rgba(245, 158, 11, .4); }
      .pill.clickable { cursor: pointer; }
      .pill.clickable:hover { filter: brightness(1.15); }
      .msg {
        padding: 7px 9px; border-radius: 8px; font-size: 12px;
        background: rgba(245, 158, 11, .14); border: 1px solid rgba(245, 158, 11, .4); color: #fde68a;
      }
      .msg.ok { background: rgba(34, 197, 94, .16); border-color: rgba(34, 197, 94, .45); color: #bbf7d0; }
      .msg.err { background: rgba(239, 68, 68, .16); border-color: rgba(239, 68, 68, .45); color: #fecaca; }
      .basket {
        display: flex; flex-direction: column; gap: 5px; max-height: 150px; overflow-y: auto;
        padding: 6px; border-radius: 8px; background: #0f172a; border: 1px solid #334155;
      }
      .basket-row { display: flex; align-items: center; gap: 6px; font-size: 12px; }
      .basket-idx { color: #86efac; font-weight: 700; min-width: 22px; font-size: 11px; }
      .basket-thumb { width: 26px; height: 26px; border-radius: 4px; object-fit: cover; flex-shrink: 0; background: #1e293b; }
      .basket-title { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #e2e8f0; }
    `;
    const wrap = document.createElement('div');
    shadow.appendChild(style);
    shadow.appendChild(wrap);
    return shadow;
  }

  function renderBasketHtml() {
    if (!selectedItems.length) return '';
    return `
      <div class="col" style="gap:5px">
        <div class="row between">
          <span style="font-size:12px;font-weight:600;color:#86efac">🎯 Giỏ đã chọn (${selectedItems.length}/${MAX_SELECTED})</span>
          <button class="btn ghost" id="wv-clear-basket" type="button" style="font-size:11px;padding:1px 6px">Xoá hết</button>
        </div>
        <div class="basket">
          ${selectedItems.map((it, idx) => {
            const thumb = it.images?.[0] ? escHtml(it.images[0]) : '';
            return `
              <div class="basket-row">
                <span class="basket-idx">#${idx + 1}</span>
                ${thumb ? `<img class="basket-thumb" src="${thumb}" alt="" />` : '<div class="basket-thumb"></div>'}
                <span class="basket-title" title="${escHtml(it.title)}">${escHtml(it.title || `#${it.itemId}`)}</span>
                <button class="btn ghost wv-rm-item" type="button" data-rm-id="${escHtml(it.itemId)}" title="Bỏ mẫu này" style="font-size:13px;padding:0 4px">×</button>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  function bindBasketHandlers(wrap) {
    wrap.querySelector('#wv-clear-basket')?.addEventListener('click', () => clearSelectedItems());
    for (const btn of wrap.querySelectorAll('.wv-rm-item')) {
      btn.addEventListener('click', () => removeSelectedItem(btn.dataset.rmId));
    }
  }

  function getEffectiveGender(pending, isRefill) {
    if (isRefill) return pending?.gender === 'male' ? 'male' : 'female';
    if (manualGender === 'male' || manualGender === 'female') return manualGender;
    return pending?.gender === 'male' ? 'male' : 'female';
  }

  function bindGenderToggle(wrap, isRefill) {
    if (isRefill) return;
    wrap.querySelector('#wv-toggle-gender')?.addEventListener('click', async () => {
      const current = getEffectiveGender(studioCtx.pending, false);
      manualGender = current === 'male' ? 'female' : 'male';
      await saveManualGender();
      render();
    });
  }

  async function sendSelectedBasket() {
    if (!selectedItems.length || busy) return;
    busy = true;
    statusMsg = null;
    render();

    const locInfo = parseShopIdsFromLocation();
    const pending = studioCtx.pending;
    const isRefill = !!(pending?.targetBatchId);
    const refillName = escHtml(pending?.targetBatchName || 'hiện tại');
    const effectiveGender = getEffectiveGender(pending, isRefill);
    const kw = new URLSearchParams(location.search).get('keyword') || pending?.keyword || '';
    const uniqueShopIds = new Set(selectedItems.map((it) => it.shopId).filter(Boolean));
    const singleSameShop =
      !locInfo.isProduct &&
      (locInfo.shopId || locInfo.username) &&
      uniqueShopIds.size === 1 &&
      (!locInfo.shopId || uniqueShopIds.has(locInfo.shopId));
    const shopName = singleSameShop
      ? detectShopName()
      : kw
        ? `Chọn thủ công · ${kw}`
        : `Chọn thủ công (${selectedItems.length} SP)`;

    const payload = {
      items: selectedItems,
      shopId: uniqueShopIds.size === 1 ? [...uniqueShopIds][0] : null,
      shopUrl: location.href,
      shopName,
      keyword: kw,
      gender: effectiveGender,
      slot: isRefill ? (pending?.slot || '') : (effectiveGender === 'male' ? 'top' : 'dress'),
      count: selectedItems.length,
      preserveOrder: true,
      source: 'chrome_extension_manual',
      ...(isRefill ? { targetBatchId: pending.targetBatchId, replaceItemIds: pending.replaceItemIds || [] } : {}),
    };

    const res = await sendMessage({ type: 'IMPORT_ITEMS', payload });
    busy = false;
    if (res?.ok && res.data?.ok) {
      const b = res.data.batch;
      const skipped = res.data.skippedDuplicateCount || 0;
      await clearSelectedItems();
      if (res.data.mode === 'refilled') {
        const rem = res.data.remainingSkippedCount || 0;
        statusMsg = {
          ok: true,
          text: `✓ Đã bổ sung bù ${res.data.addedCount || 0} mẫu đã chọn vào lô "${escHtml(b.shopName)}"${skipped ? ` · bỏ qua ${skipped} trùng ID` : ''}${rem > 0 ? ` (còn thiếu ${rem} mẫu)` : ' — đã đủ bộ! Quay lại Studio để làm sạch.'}`,
        };
      } else {
        statusMsg = {
          ok: true,
          text: `✓ Đã gửi ${b.items.length} mẫu bạn chọn (${b.backgroundRange || 'đã gắn KOL'})${skipped ? ` · bỏ qua ${skipped} trùng ID` : ''}. Quay lại tab Video Studio để làm sạch ảnh!`,
        };
      }
      await refreshContext();
    } else {
      statusMsg = { ok: false, text: res?.data?.message || res?.error || 'Không gửi được danh sách sản phẩm đã chọn.' };
      render();
    }
  }

  function render() {
    const skippedPath = SKIP_PATH_RE.test(location.pathname);
    document.documentElement.classList.toggle('wv-picker-collapsed', collapsed || skippedPath || contextInvalidated);

    if (skippedPath) {
      document.getElementById(ROOT_ID)?.remove();
      return;
    }

    let host = document.getElementById(ROOT_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = ROOT_ID;
      document.documentElement.appendChild(host);
    }
    const shadow = ensureStyles(host);
    const wrap = shadow.lastElementChild;

    if (collapsed) {
      const badgeText = selectedItems.length > 0 ? ` (${selectedItems.length} đã chọn)` : '';
      wrap.innerHTML = `<div class="box mini row"><button class="btn" id="wv-expand">🛍️ Video Studio Picker${badgeText}</button></div>`;
      wrap.querySelector('#wv-expand').onclick = () => {
        collapsed = false;
        refreshContext();
      };
      return;
    }

    const locInfo = parseShopIdsFromLocation();
    const pending = studioCtx.pending;
    const isRefill = !!(pending?.targetBatchId);
    const refillName = escHtml(pending?.targetBatchName || 'hiện tại');
    const usedSet = new Set(studioCtx.usedItemIds || []);
    const targetCount = customCount ?? pending?.count ?? 5;
    const effectiveGender = getEffectiveGender(pending, isRefill);
    const genderLabel = effectiveGender === 'male' ? 'Nam (kol-nam)' : 'Nữ (kol-nu)';
    const genderPillHtml = studioOnline === false
      ? '<span class="pill amber">Studio tắt</span>'
      : isRefill
        ? `<span class="pill green">${genderLabel}</span>`
        : `<button class="pill green clickable" id="wv-toggle-gender" type="button" title="Bấm để đổi nhanh module đích: Nữ (kol-nu) ↔ Nam (kol-nam)">${genderLabel} ⇄</button>`;

    if (contextInvalidated) {
      wrap.innerHTML = `
        <div class="box col">
          <div class="row between">
            <b>🛍️ Video Studio Picker</b>
            <div class="row">
              <span class="pill amber">Cần tải lại tab</span>
              <button class="btn ghost" id="wv-close" title="Thu gọn">×</button>
            </div>
          </div>
          <div class="msg">Tiện ích vừa được tải lại trong Chrome nên tab Shopee này cần tải lại để kết nối tiếp.</div>
          <button class="btn primary" id="wv-reload-tab">🔄 Tải lại trang Shopee (F5)</button>
        </div>
      `;
      wrap.querySelector('#wv-close').onclick = () => { collapsed = true; render(); };
      wrap.querySelector('#wv-reload-tab').onclick = () => location.reload();
      return;
    }

    if (locInfo.isProduct) {
      const prod = scanSingleProductPage();
      const imgCount = prod?.images?.length || 0;
      const alreadyUsed = isRefill && usedSet.has(locInfo.itemId);
      const selIdx = findSelectedIndex(locInfo.itemId);
      const hasBasket = selectedItems.length > 0;

      wrap.innerHTML = `
        <div class="box col">
          <div class="row between">
            <b>🛍️ Video Studio Picker</b>
            <div class="row">
              ${isRefill ? '<span class="pill amber">Đang bù lô</span>' : genderPillHtml}
              <button class="btn ghost" id="wv-refresh" title="Quét lại ảnh">↻</button>
              <button class="btn ghost" id="wv-close" title="Thu gọn">×</button>
            </div>
          </div>
          ${isRefill ? `
            <div class="msg row between" style="padding:5px 8px">
              <span>🔄 Bù <b>${pending?.count || 1}</b> mẫu vào lô "<b>${refillName}</b>"</span>
              <button class="btn ghost" id="wv-cancel-refill" style="font-size:11px;padding:1px 5px">✕ Huỷ bù</button>
            </div>
          ` : ''}
          <div class="muted">Trang sản phẩm #<code>${locInfo.itemId}</code> · Đọc được <b>${imgCount}</b> ảnh gốc</div>
          ${alreadyUsed ? `<div class="msg err">⚠ SP #${locInfo.itemId} đã có trong lô hoặc bị bỏ qua trước đó — chọn mẫu khác để tránh trùng!</div>` : ''}
          <button class="btn primary" id="wv-send-prod" ${busy || imgCount === 0 || alreadyUsed ? 'disabled' : ''}>
            ${busy ? '⏳ Đang gửi…' : isRefill ? `➕ Gửi bù SP này (${imgCount} ảnh) vào lô` : `📸 Gửi bộ ${imgCount} ảnh SP này về Video Studio`}
          </button>
          <button class="btn secondary" id="wv-toggle-basket-prod" ${busy || (selIdx < 0 && (imgCount === 0 || usedSet.has(locInfo.itemId))) ? 'disabled' : ''}>
            ${selIdx >= 0 ? `✓ Đã trong giỏ chọn (#${selIdx + 1}) — Bỏ khỏi giỏ` : `➕ Thêm SP này vào giỏ chọn (${selectedItems.length})`}
          </button>
          ${hasBasket ? `
            ${renderBasketHtml()}
            <button class="btn primary" id="wv-send-basket-prod" ${busy ? 'disabled' : ''}>
              ${busy
                ? '⏳ Đang gửi về Studio…'
                : isRefill
                  ? `➕ Gửi bù ${selectedItems.length} mẫu đã chọn vào lô "${refillName}"`
                  : `🚀 Gửi ${selectedItems.length} mẫu đã chọn về Video Studio`}
            </button>
          ` : ''}
          ${statusMsg ? `<div class="msg ${statusMsg.ok ? 'ok' : 'err'}">${statusMsg.text}</div>` : ''}
        </div>
      `;
      wrap.querySelector('#wv-close').onclick = () => { collapsed = true; render(); };
      wrap.querySelector('#wv-refresh').onclick = () => refreshContext();
      bindGenderToggle(wrap, isRefill);
      bindBasketHandlers(wrap);
      wrap.querySelector('#wv-cancel-refill')?.addEventListener('click', async () => {
        await sendMessage({ type: 'CLEAR_CONTEXT' });
        statusMsg = null;
        await refreshContext();
      });
      wrap.querySelector('#wv-toggle-basket-prod').onclick = () => {
        if (selIdx >= 0) {
          removeSelectedItem(locInfo.itemId);
        } else {
          const freshProd = scanSingleProductPage();
          if (freshProd) toggleSelectItem(freshProd);
        }
      };
      wrap.querySelector('#wv-send-basket-prod')?.addEventListener('click', () => sendSelectedBasket());
      wrap.querySelector('#wv-send-prod').onclick = async () => {
        busy = true;
        statusMsg = null;
        render();
        const freshProd = scanSingleProductPage();
        const res = await sendMessage({
          type: 'IMPORT_PRODUCT_IMAGES',
          payload: {
            ...freshProd,
            ...(isRefill ? { targetBatchId: pending.targetBatchId, replaceItemIds: pending.replaceItemIds || [] } : {}),
          },
        });
        busy = false;
        if (res?.ok && res.data?.ok) {
          statusMsg = {
            ok: true,
            text: res.data.mode === 'updated'
              ? `✓ Đã nạp ${freshProd.images.length} ảnh nét vào sản phẩm #${freshProd.itemId} trong Khay Chờ!`
              : res.data.mode === 'refilled'
                ? `✓ Đã bổ sung bù sản phẩm #${freshProd.itemId} vào lô "${refillName}"!`
                : `✓ Đã gửi sản phẩm #${freshProd.itemId} (${freshProd.images.length} ảnh) về Video Studio!`,
          };
          await refreshContext();
        } else {
          statusMsg = { ok: false, text: res?.data?.message || res?.error || 'Không gửi được ảnh sản phẩm.' };
          render();
        }
      };
      syncCardOverlays();
      return;
    }

    const { items } = scanShopCards();
    const freshItems = items.filter((it) => !usedSet.has(it.itemId));
    const dupCount = items.length - freshItems.length;
    const isSortedSales = /sortBy=sales/i.test(location.search);
    const hasBasket = selectedItems.length > 0;

    wrap.innerHTML = `
      <div class="box col">
        <div class="row between">
          <b>🛍️ Video Studio Picker</b>
          <div class="row">
            ${genderPillHtml}
            <button class="btn ghost" id="wv-refresh" title="Quét lại trang">↻</button>
            <button class="btn ghost" id="wv-close" title="Thu gọn">×</button>
          </div>
        </div>
        ${isRefill ? `
          <div class="msg row between" style="padding:5px 8px">
            <span>🔄 Đang bù <b>${targetCount}</b> mẫu cho lô "<b>${refillName}</b>"</span>
            <button class="btn ghost" id="wv-cancel-refill" title="Huỷ chế độ bù, quay về tạo lô mới" style="font-size:11px;padding:1px 5px">✕ Huỷ bù</button>
          </div>
        ` : ''}
        <div class="muted">
          Thấy <b>${items.length}</b> SP trên màn hình ·
          <b style="color:#86efac">${freshItems.length} mới</b>
          ${dupCount > 0 ? ` · ${dupCount} đã dùng` : ''}
          ${pending?.keyword ? ` · Từ khoá: <b>${escHtml(pending.keyword)}</b>` : ''}
        </div>
        ${hasBasket ? renderBasketHtml() : ''}
        ${!hasBasket || (!isSortedSales && (locInfo.shopId || locInfo.username)) ? `
          <div class="row between">
            ${!hasBasket ? `
              <label class="row muted">
                <span>${isRefill ? 'Số mẫu bù:' : 'Số mẫu lấy:'}</span>
                <input class="input" id="wv-count" type="number" min="1" max="20" value="${targetCount}" />
              </label>
            ` : '<span></span>'}
            ${!isSortedSales && (locInfo.shopId || locInfo.username) ? `<button class="btn" id="wv-sort-sales">⇅ Xếp bán chạy</button>` : ''}
          </div>
        ` : ''}
        <button class="btn primary" id="wv-send-shop" ${busy ? 'disabled' : ''}>
          ${busy
            ? '⏳ Đang gửi về Studio…'
            : hasBasket
              ? (isRefill
                  ? `➕ Gửi bù ${selectedItems.length} mẫu đã chọn vào lô "${refillName}"`
                  : `🚀 Gửi ${selectedItems.length} mẫu đã chọn về Video Studio`)
              : (isRefill
                  ? `➕ Gửi bù ${targetCount} mẫu vào lô "${refillName}"`
                  : `🚀 Gửi ${targetCount} mẫu bán chạy về Video Studio`)}
        </button>
        ${statusMsg ? `<div class="msg ${statusMsg.ok ? 'ok' : 'err'}">${statusMsg.text}</div>` : ''}
        <div class="muted" style="font-size:11px">
          ${hasBasket
            ? 'Sẽ gửi đúng các mẫu trong giỏ theo thứ tự đã chọn (chống trùng ID, giữ nguyên khi đổi trang).'
            : '💡 Bấm "+ Chọn" góc trên-trái từng thẻ SP (ngoài shop hay trong shop) để chỉ gửi những mẫu ưng ý.'}
        </div>
      </div>
    `;

    wrap.querySelector('#wv-close').onclick = () => { collapsed = true; render(); };
    wrap.querySelector('#wv-refresh').onclick = () => {
      statusMsg = null;
      refreshContext();
    };
    bindGenderToggle(wrap, isRefill);
    bindBasketHandlers(wrap);
    wrap.querySelector('#wv-cancel-refill')?.addEventListener('click', async () => {
      await sendMessage({ type: 'CLEAR_CONTEXT' });
      statusMsg = null;
      await refreshContext();
    });
    const sortBtn = wrap.querySelector('#wv-sort-sales');
    if (sortBtn) {
      sortBtn.onclick = () => {
        const u = new URL(location.href);
        u.searchParams.set('sortBy', 'sales');
        u.searchParams.set('order', 'desc');
        location.href = u.toString();
      };
    }
    const countInput = wrap.querySelector('#wv-count');
    const sendBtn = wrap.querySelector('#wv-send-shop');
    if (countInput) {
      countInput.oninput = () => {
        const v = Math.max(1, Math.min(20, Number(countInput.value) || 5));
        customCount = v;
        if (!busy && !hasBasket) {
          sendBtn.textContent = isRefill
            ? `➕ Gửi bù ${v} mẫu vào lô "${pending?.targetBatchName || 'hiện tại'}"`
            : `🚀 Gửi ${v} mẫu bán chạy về Video Studio`;
        }
      };
      countInput.onblur = () => {
        customCount = Math.max(1, Math.min(20, Number(countInput.value) || 5));
        countInput.value = String(customCount);
      };
    }

    sendBtn.onclick = async () => {
      if (selectedItems.length > 0) {
        await sendSelectedBasket();
        return;
      }

      busy = true;
      statusMsg = null;
      render();

      const freshScan = scanShopCards();
      const chosenCount = Math.max(1, Math.min(20, Number(wrap.querySelector('#wv-count')?.value) || targetCount));
      const payload = {
        items: freshScan.items,
        shopId: freshScan.locInfo.shopId || pending?.shopId || null,
        shopUrl: location.href,
        shopName: detectShopName(),
        keyword: new URLSearchParams(location.search).get('keyword') || pending?.keyword || '',
        gender: effectiveGender,
        slot: isRefill ? (pending?.slot || '') : (manualGender ? (manualGender === 'male' ? 'top' : 'dress') : (pending?.slot || '')),
        count: chosenCount,
        ...(isRefill ? { targetBatchId: pending.targetBatchId, replaceItemIds: pending.replaceItemIds || [] } : {}),
      };
      const res = await sendMessage({ type: 'IMPORT_ITEMS', payload });
      busy = false;
      if (res?.ok && res.data?.ok) {
        const b = res.data.batch;
        const skipped = res.data.skippedDuplicateCount || 0;
        if (res.data.mode === 'refilled') {
          const rem = res.data.remainingSkippedCount || 0;
          statusMsg = {
            ok: true,
            text: `✓ Đã bổ sung bù ${res.data.addedCount || 0} mẫu mới vào lô "${escHtml(b.shopName)}"${skipped ? ` · bỏ qua ${skipped} trùng ID` : ''}${rem > 0 ? ` (còn thiếu ${rem} mẫu)` : ' — đã đủ bộ! Quay lại Studio để làm sạch.'}`,
          };
        } else {
          statusMsg = {
            ok: true,
            text: `✓ Đã gửi ${b.items.length} mẫu mới (${b.backgroundRange || 'đã gắn KOL'})${skipped ? ` · bỏ qua ${skipped} trùng ID` : ''}. Quay lại tab Video Studio để làm sạch ảnh!`,
          };
        }
        await refreshContext();
      } else {
        statusMsg = { ok: false, text: res?.data?.message || res?.error || 'Không gửi được danh sách sản phẩm.' };
        render();
      }
    };

    syncCardOverlays();
  }

  function domSignature() {
    const loc = parseShopIdsFromLocation();
    const selSig = selectedItems.map((x) => x.itemId).join(',');
    const genSig = manualGender || '';
    if (loc.isProduct) {
      return `prod:${loc.itemId}:${document.querySelectorAll('img').length}:${studioCtx.pending?.targetBatchId || ''}:${contextInvalidated}:${selSig}:${genSig}:${studioOnline}`;
    }
    const { items } = scanShopCards();
    const usedSet = new Set(studioCtx.usedItemIds || []);
    const freshCount = items.filter((it) => !usedSet.has(it.itemId)).length;
    return `shop:${loc.shopId || loc.username || ''}:${items.length}:${freshCount}:${studioOnline}:${studioCtx.pending?.targetBatchId || ''}:${contextInvalidated}:${location.search}:${selSig}:${genSig}`;
  }

  if (document.body) {
    const observer = new MutationObserver((mutations) => {
      if (collapsed || contextInvalidated || SKIP_PATH_RE.test(location.pathname)) return;
      for (const m of mutations) {
        const t = m.target;
        if (t?.closest?.(`#${ROOT_ID}`) || t?.classList?.contains?.('wv-pick-btn')) continue;
        if ([...(m.addedNodes || [])].some((n) => n?.nodeType === 1 && !n.classList?.contains?.('wv-pick-btn') && n.id !== ROOT_ID)) {
          scheduleOverlaySync(300);
          return;
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  window.addEventListener('scroll', () => {
    if (!collapsed && !contextInvalidated) scheduleOverlaySync(250);
  }, { passive: true });

  loadStoredState()
    .then(() => refreshContext())
    .then(() => { lastRenderSig = domSignature(); });

  window.addEventListener('focus', () => {
    if (!collapsed && !contextInvalidated) {
      loadStoredState().then(() => refreshContext());
    }
  });

  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      statusMsg = null;
      customCount = null;
      refreshContext().then(() => { lastRenderSig = domSignature(); });
      return;
    }
    const host = document.getElementById(ROOT_ID);
    if (collapsed || !host) return;
    if (host.shadowRoot?.activeElement) return;
    const sig = domSignature();
    if (sig !== lastRenderSig) {
      lastRenderSig = sig;
      render();
    } else {
      syncCardOverlays();
    }
  }, 1500);
})();
