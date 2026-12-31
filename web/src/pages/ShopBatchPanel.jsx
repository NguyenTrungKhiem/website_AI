// Thanh lệnh /shop + Khay Chờ Làm Sạch + Wizard Bóc tách & Chọn ảnh tuần tự (1 -> N) cho module Ảnh model mặc đồ (Nữ & Nam).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { ExtractPopup, FileDrop, productMeta, useAction } from '../components.jsx';
import { emptyModelOutfit } from './ModelOutfitsEditor.jsx';

const QUICK_CHIPS = {
  female: [
    { tag: '/aodai', label: 'Áo dài' },
    { tag: '/vay', label: 'Váy' },
    { tag: '/dam-lua', label: 'Đầm lụa' },
    { tag: '/vay-ngu', label: 'Váy ngủ' },
    { tag: '/chan-vay', label: 'Chân váy' },
    { tag: '/do-bo', label: 'Đồ bộ' },
    { tag: '/ao', label: 'Áo' },
    { tag: '/quan', label: 'Quần' },
    { tag: '/ao-khoac', label: 'Áo khoác' },
  ],
  male: [
    { tag: '/ao-so-mi', label: 'Áo sơ mi' },
    { tag: '/ao-polo', label: 'Áo polo' },
    { tag: '/ao-thun', label: 'Áo thun' },
    { tag: '/quan-jean', label: 'Quần jean' },
    { tag: '/quan-tay', label: 'Quần tây' },
    { tag: '/quan-short', label: 'Quần short' },
    { tag: '/do-bo', label: 'Đồ bộ' },
    { tag: '/ao-khoac', label: 'Áo khoác' },
  ],
  bikini: [
    { tag: '/bikini', label: 'Bikini' },
    { tag: '/do-boi', label: 'Đồ bơi' },
    { tag: '/bikini-2-manh', label: 'Bikini 2 mảnh' },
    { tag: '/bikini-1-manh', label: 'Đồ bơi liền thân' },
    { tag: '/ao-khoac-bien', label: 'Áo khoác biển' },
    { tag: '/maxi-bien', label: 'Đầm biển' },
    { tag: '/kinh-ram', label: 'Kính râm' },
    { tag: '/mu-coi', label: 'Mũ cói' },
  ],
};

function applyTagToCommand(cur, tag) {
  const s = String(cur || '').trim();
  if (!s) return `/shop https://shopee.vn/ ${tag}`;
  const tokens = s.split(/\s+/);
  const tagIdx = tokens.findIndex((t, i) => i > 0 && t.startsWith('/'));
  if (tagIdx >= 0) {
    tokens[tagIdx] = tag;
    return tokens.join(' ');
  }
  const last = tokens[tokens.length - 1];
  if (/^\d{1,2}$/.test(last)) {
    tokens.splice(tokens.length - 1, 0, tag);
    return tokens.join(' ');
  }
  return `${s} ${tag}`;
}

function findNextPendingIndex(items = [], currentIdx = -1) {
  for (let i = currentIdx + 1; i < items.length; i++) {
    if (items[i]?.status === 'pending_clean') return i;
  }
  for (let i = 0; i < currentIdx; i++) {
    if (items[i]?.status === 'pending_clean') return i;
  }
  return -1;
}

const EXT_PATH = 'd:\\work\\website_ai\\extensions\\shopee-picker';
const fmtVnd = (n) => (n != null && n !== '' ? `${Number(n).toLocaleString('vi-VN')}đ` : '—');

export default function ShopBatchPanel({
  wfId,
  gender = 'female',
  slots = [],
  state,
  refresh,
  inputs,
  setInputs,
  modelOutfits = [],
  autoSetup,
  onRefreshAuto,
  onStartRun,
  isFbConcept = false,
  fbOutfitMode = 'single',
  onChangeFbOutfitMode = null,
  videoNoVoiceMode = null, // null | 'flat-outfits' | 'model-outfits' | 'male-looks'
  maxOutfits = 4,
  emptyLookFn = null,
}) {
  const isVideoNoVoice = Boolean(videoNoVoiceMode);
  const cmdKey = `wv_shop_cmd_${wfId}`;
  const autoRunKey = `wv_shop_autorun_${wfId}`;
  const [cmd, setCmd] = useState(() => {
    try { return localStorage.getItem(cmdKey) || ''; } catch { return ''; }
  });
  const [autoRunFlow, setAutoRunFlow] = useState(() => {
    try {
      const saved = localStorage.getItem(autoRunKey);
      return saved === null ? !isVideoNoVoice : saved === '1';
    } catch {
      return !isVideoNoVoice;
    }
  });
  const [count, setCount] = useState(() => ((isFbConcept && fbOutfitMode === 'single') || isVideoNoVoice ? 1 : 5));
  useEffect(() => {
    setCount((isFbConcept && fbOutfitMode === 'single') || isVideoNoVoice ? 1 : 5);
  }, [wfId, isFbConcept, fbOutfitMode, isVideoNoVoice]);
  const [notice, setNotice] = useState(null);
  const [extractCtx, setExtractCtx] = useState(null); // { batch, item, images, startIdx, product }
  const [wizard, setWizard] = useState(null); // { batchId, index }
  const [wizardLoading, setWizardLoading] = useState(false);
  const [wizardError, setWizardError] = useState('');
  const [wizardPriceInput, setWizardPriceInput] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyItems, setHistoryItems] = useState([]);
  const [loadingHist, setLoadingHist] = useState(false);
  const [showExtGuide, setShowExtGuide] = useState(false);
  const [showPasteLinks, setShowPasteLinks] = useState(false);
  const [linksText, setLinksText] = useState('');
  const [refillPasteBatchId, setRefillPasteBatchId] = useState(null);
  const [refillLinksText, setRefillLinksText] = useState('');
  const activeBatchRef = useRef(null);
  const lastSyncRef = useRef(0);
  const extractReqRef = useRef(0);
  const { busy, error, run } = useAction();

  // Tự tải lại danh sách khi người dùng bấm gửi từ tab Chrome Shopee rồi quay lại tab Video Studio
  useEffect(() => {
    const syncOnReturn = () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastSyncRef.current < 800) return;
      lastSyncRef.current = now;
      refresh?.().catch(() => {});
    };
    window.addEventListener('focus', syncOnReturn);
    document.addEventListener('visibilitychange', syncOnReturn);
    return () => {
      window.removeEventListener('focus', syncOnReturn);
      document.removeEventListener('visibilitychange', syncOnReturn);
    };
  }, [refresh]);

  const updateCmd = (next) => {
    setCmd(next);
    try { localStorage.setItem(cmdKey, next); } catch {}
  };

  const toggleAutoRunFlow = (checked) => {
    setAutoRunFlow(!!checked);
    try { localStorage.setItem(autoRunKey, checked ? '1' : '0'); } catch {}
  };

  const batches = useMemo(
    () => (state.shopBatches || []).filter((b) => {
      if (wfId === 'bikini-concept') return b.workflowId === 'bikini-concept';
      if (b.workflowId === 'bikini-concept') return false;
      return b.gender ? b.gender === gender : b.workflowId === wfId;
    }),
    [state.shopBatches, wfId, gender],
  );
  const chips = QUICK_CHIPS[wfId === 'bikini-concept' ? 'bikini' : gender] || QUICK_CHIPS.female;
  const assetById = (id) => (id ? state.assets.find((a) => a.id === id) : null);

  const wizardBatch = wizard ? batches.find((b) => b.id === wizard.batchId) || null : null;
  const wizardItem = wizardBatch?.items?.[wizard?.index ?? -1] || null;

  useEffect(() => {
    if (wizardItem) {
      setWizardPriceInput(wizardItem.price != null && wizardItem.price !== '' ? String(wizardItem.price) : '');
    }
  }, [wizard?.batchId, wizard?.index, wizardItem?.itemId]);

  const openShopInRealChrome = () =>
    run(async () => {
      setNotice(null);
      const raw = cmd.trim();
      if (!raw) throw new Error('Nhập link shop Shopee (vd: https://shopee.vn/shop/89827530 /aodai)');
      const normalizedCmd = raw.startsWith('/shop') || raw.startsWith('shop ') ? raw : `/shop ${raw}`;
      const res = await api.prepareShopBatch({ command: normalizedCmd, gender, count, workflowId: wfId });
      if (!res?.ok) {
        setNotice({ ok: false, reason: res?.reason || 'error', message: res?.message || 'Link shop Shopee không hợp lệ.' });
        return;
      }
      window.open(res.openUrl, '_blank', 'noopener');
      setNotice({
        ok: true,
        openUrl: res.openUrl,
        message: `Đã mở trang bán chạy của shop trên Chrome của bạn — bấm nút "🚀 Gửi ${res.count} mẫu bán chạy về Video Studio" ở góc dưới phải trang Shopee, danh sách sẽ tự hiện ở đây!`,
      });
    });

  const importPastedLinks = () =>
    run(async () => {
      setNotice(null);
      if (!linksText.trim()) throw new Error('Dán ít nhất 1 link sản phẩm Shopee (mỗi dòng 1 link).');
      const res = await api.importShopBatchLinks({ linksText, gender, count, workflowId: wfId });
      if (!res?.ok) {
        setNotice({ ok: false, message: res?.message || 'Không nhập được sản phẩm từ các link đã dán.' });
        return;
      }
      setLinksText('');
      setShowPasteLinks(false);
      setNotice({
        ok: true,
        message: `Đã gom ${res.batch.items.length} sản phẩm mới vào Khay Chờ Làm Sạch${res.skippedDuplicateCount ? ` (bỏ qua ${res.skippedDuplicateCount} mẫu trùng ID)` : ''}.`,
      });
      await refresh();
      onRefreshAuto?.(res.batch.items.length);
    });

  const copyBatchLinks = (batch) => {
    const urls = (batch.items || []).filter((it) => it.status !== 'skipped' && it.url).map((it) => it.url);
    if (!urls.length) return;
    navigator.clipboard?.writeText(urls.join('\n')).then(
      () => setNotice({ ok: true, message: `✓ Đã copy ${urls.length} link sản phẩm vào clipboard.` }),
      () => setNotice({ ok: false, message: 'Không copy tự động được — bạn có thể bấm Mở SP ↗ từng sản phẩm.' }),
    );
  };

  const openHistory = async () => {
    setHistoryOpen(true);
    setLoadingHist(true);
    try {
      const r = await api.shopeeHistory();
      setHistoryItems(r.items || []);
    } catch {}
    setLoadingHist(false);
  };

  const removeHistory = (itemId) =>
    run(async () => {
      const r = await api.deleteShopeeHistoryItem(itemId);
      setHistoryItems(r.items || []);
      await refresh();
    });

  // Bóc tách toàn bộ ảnh & thông tin chi tiết của 1 mẫu trong lô (y hệt nút "🛒 Bóc tách & Lấy ảnh", nhưng offer: false)
  const extractItemForWizard = async (batch, item, { force = false } = {}) => {
    if (!batch || !item) return null;
    if (!force && item.fetched && Array.isArray(item.images) && item.images.length > 1) {
      setWizardError('');
      return item;
    }
    const reqId = ++extractReqRef.current;
    setWizardLoading(true);
    setWizardError('');
    try {
      const r = await api.fetchProduct(item.url, { offer: false });
      if (extractReqRef.current !== reqId) return null;
      const existingRealImgs = (item.images || []).filter((im) => /susercontent\.com/i.test(im.url || ''));
      const fetchedImgs = Array.isArray(r?.images) ? r.images : [];
      const mergedImgs = fetchedImgs.length
        ? (r.usedFallbackImage && existingRealImgs.length ? [...existingRealImgs, ...fetchedImgs] : fetchedImgs)
        : (item.images || []);
      const patch = {
        images: mergedImgs,
        title: r?.title || item.title,
        rawTitle: r?.rawTitle || item.rawTitle || '',
        price: r?.price ?? item.price ?? null,
        features: Array.isArray(r?.features) ? r.features : (item.features || []),
        description: r?.description || item.description || '',
        fetched: true,
        fetchNote: r?.usedFallbackImage
          ? 'Shopee chưa trả đủ ảnh qua bóc tách tự động (có ảnh tìm kiếm ngoài). Bấm "Mở SP ↗" trên Chrome thật rồi bấm "📸 Gửi ảnh SP" để lấy đủ album gốc!'
          : r?.note || (!mergedImgs.length ? 'Shopee chưa trả ảnh — bấm Mở SP ↗ trên Chrome thật rồi bấm 📸 Gửi ảnh SP, hoặc tải ảnh từ máy.' : ''),
      };
      const upd = await api.updateShopBatchItem(batch.id, item.itemId, patch);
      await refresh();
      return upd?.item || { ...item, ...patch };
    } catch (e) {
      if (extractReqRef.current === reqId) {
        setWizardError(e?.message || 'Không bóc tách được link sản phẩm này.');
      }
      return null;
    } finally {
      if (extractReqRef.current === reqId) setWizardLoading(false);
    }
  };

  const startWizard = async (batch, explicitIdx = null) => {
    const items = batch.items || [];
    if (!items.length) return;
    let idx = explicitIdx;
    if (idx == null || idx < 0 || idx >= items.length) {
      idx = items.findIndex((it) => it.status === 'pending_clean');
      if (idx < 0) idx = items.findIndex((it) => it.status !== 'skipped');
      if (idx < 0) idx = 0;
    }
    setWizard({ batchId: batch.id, index: idx });
    setWizardError('');
    await extractItemForWizard(batch, items[idx]);
  };

  const jumpWizard = async (batch, idx) => {
    const items = batch.items || [];
    if (idx < 0 || idx >= items.length) return;
    setWizard({ batchId: batch.id, index: idx });
    setWizardError('');
    await extractItemForWizard(batch, items[idx]);
  };

  // Mở Shopee trên Chrome thật ở chế độ BỔ SUNG BÙ đúng số mẫu đang thiếu vào đúng lô hiện tại (chống trùng ID cũ)
  const openRefillOnShopee = (batch, { replaceIds = null, countOverride = null } = {}) =>
    run(async () => {
      setNotice(null);
      const skipped = (batch.items || []).filter((it) => it.status === 'skipped');
      const ids = Array.isArray(replaceIds) && replaceIds.length ? replaceIds : skipped.map((it) => it.itemId);
      const need = countOverride ?? Math.max(1, ids.length);
      const res = await api.prepareShopBatch({
        shopUrl: batch.shopUrl || cmd.trim(),
        keyword: batch.keyword || '',
        gender: batch.gender || gender,
        slot: batch.targetSlot || '',
        count: need,
        workflowId: wfId,
        targetBatchId: batch.id,
        replaceItemIds: ids,
      });
      if (!res?.ok) {
        setNotice({ ok: false, message: res?.message || 'Không chuẩn bị được đường link Shop Shopee để bù mẫu.' });
        return;
      }
      window.open(res.openUrl, '_blank', 'noopener');
      setNotice({
        ok: true,
        openUrl: res.openUrl,
        message: `🔄 Đã bật chế độ BÙ ${need} mẫu vào lô "${batch.shopName || 'hiện tại'}" (ID lỗi đã khoá chống trùng). Trên tab Shopee hãy bấm nút "➕ Gửi bù ${need} mẫu..." — hoặc mở bất kỳ shop / link SP Shopee nào khác trên Chrome rồi bấm gửi bù!`,
      });
    });

  // Dán link Shopee để bổ sung bù trực tiếp vào các vị trí bị bỏ qua của lô hiện tại
  const importRefillLinks = (batch) =>
    run(async () => {
      setNotice(null);
      if (!refillLinksText.trim()) throw new Error('Dán ít nhất 1 link sản phẩm Shopee để bù vào lô.');
      const skippedIds = (batch.items || []).filter((it) => it.status === 'skipped').map((it) => it.itemId);
      const res = await api.importShopBatchLinks({
        linksText: refillLinksText,
        gender: batch.gender || gender,
        slot: batch.targetSlot,
        count: Math.max(1, skippedIds.length || 5),
        workflowId: wfId,
        targetBatchId: batch.id,
        replaceItemIds: skippedIds,
      });
      if (!res?.ok) {
        setNotice({ ok: false, message: res?.message || 'Không bù được sản phẩm từ các link đã dán (có thể trùng ID cũ).' });
        return;
      }
      setRefillLinksText('');
      setRefillPasteBatchId(null);
      setNotice({
        ok: true,
        message: `✓ Đã bổ sung bù ${res.addedCount || 0} mẫu mới vào lô "${batch.shopName}"${res.skippedDuplicateCount ? ` (tự lọc ${res.skippedDuplicateCount} link trùng ID lỗi/đã dùng)` : ''}. Bấm "⚡ Bóc tách & chọn tiếp" để làm sạch mẫu vừa bù!`,
      });
      await refresh();
    });

  // Nạp tất cả mẫu đã làm sạch + KOL mặc định + bối cảnh xoay vòng, và tự bấm Chạy Flow nếu autoRunFlow bật
  const finalizeBatchToForm = async (batch, { triggerRun = false, forceRun = false } = {}) => {
    const cleanedItems = (batch.items || []).filter((it) => it.status === 'cleaned' && it.cleanedAssetId);
    if (!cleanedItems.length) {
      setNotice({ ok: false, message: 'Chưa có mẫu nào được làm sạch trong lô này — hãy chọn ảnh và làm sạch ít nhất 1 mẫu trước.' });
      return false;
    }

    let freshSetup = autoSetup;
    try {
      freshSetup = await api.lookbookAutoSetup(wfId, Math.max(1, cleanedItems.length));
    } catch {}

    const kolId = freshSetup?.kol?.assetId || batch.modelAssetId || inputs.model || '';

    // Chế độ riêng cho "Video bán hàng thời trang không voice" (Nữ & Nam)
    if (isVideoNoVoice) {
      const cap = Math.max(1, Number(maxOutfits) || 4);
      const picked = cleanedItems.slice(0, cap);
      const nextInputs = {
        ...(inputs || {}),
        ...(kolId && !inputs?.model ? { model: kolId } : {}),
      };
      if (videoNoVoiceMode === 'flat-outfits') {
        nextInputs.outfits = [...new Set(picked.map((it) => it.cleanedAssetId))].slice(0, cap);
      } else if (videoNoVoiceMode === 'model-outfits') {
        nextInputs.modelOutfits = picked.map((it) => ({
          ...emptyModelOutfit(),
          items: { [it.slot || batch.targetSlot || 'dress']: it.cleanedAssetId },
        }));
      } else if (videoNoVoiceMode === 'male-looks') {
        nextInputs.looks = picked.map((it) => {
          const base = emptyLookFn ? emptyLookFn() : { items: {}, style: '', main: null, text: '' };
          const slotKey = it.slot || batch.targetSlot || 'top';
          return { ...base, items: { [slotKey]: { front: it.cleanedAssetId, back: null } }, main: slotKey };
        });
      }
      setInputs(nextInputs);
      if (triggerRun && (autoRunFlow || forceRun) && onStartRun) {
        await onStartRun(nextInputs);
        setNotice({
          ok: true,
          message: `🚀 Đã nạp ${picked.length} trang phục sạch vào Video không voice và bắt đầu chạy!`,
        });
        return true;
      }
      setNotice({
        ok: true,
        message: `✓ Đã nạp ${picked.length} trang phục sạch${cleanedItems.length > cap ? ` (giới hạn ${cap} bộ cho chuyển động này)` : ''} vào form Video không voice bên dưới — chọn chuyển động / bối cảnh / Muse AI rồi bấm ▶ Chạy.`,
      });
      return true;
    }

    const rotatedBgs = !isFbConcept
      ? (freshSetup?.backgrounds?.ids?.length
          ? freshSetup.backgrounds.ids.slice(0, cleanedItems.length)
          : (batch.backgroundIds || inputs.backgrounds || []).slice(0, cleanedItems.length))
      : [];
    const outfitsPayload = cleanedItems.map((it) => ({
      ...emptyModelOutfit(),
      items: { [it.slot || batch.targetSlot || (gender === 'male' ? 'top' : 'dress')]: it.cleanedAssetId },
    }));

    const autoSwitchMulti = isFbConcept && outfitsPayload.length > 1 && fbOutfitMode !== 'multi';
    if (autoSwitchMulti) {
      onChangeFbOutfitMode?.('multi');
    }

    const nextInputs = {
      ...(inputs || {}),
      ...(kolId ? { model: kolId } : {}),
      ...(!isFbConcept && rotatedBgs.length ? { backgrounds: rotatedBgs } : {}),
      ...(isFbConcept && outfitsPayload.length > 1 ? { fbOutfitMode: 'multi' } : {}),
      modelOutfits: outfitsPayload,
    };
    setInputs(nextInputs);

    if (triggerRun && (autoRunFlow || forceRun) && onStartRun) {
      if (isFbConcept) {
        if (!kolId || !nextInputs.fbConceptId) {
          setNotice({
            ok: false,
            message: `✓ Đã nạp xong ${cleanedItems.length} trang phục sạch! Thiếu ${!kolId ? 'ảnh Model (KOL)' : 'Concept FB (hãy chọn 1 thẻ Concept phía trên)'} nên chưa tự chạy Flow — chọn bổ sung rồi bấm ▶ Chạy.`,
          });
          return false;
        }
        await onStartRun(nextInputs);
        setNotice({
          ok: true,
          message: `🚀 Đã chọn xong ${cleanedItems.length} trang phục sạch${outfitsPayload.length > 1 ? ' (chế độ Nhiều bộ đồ)' : ''} — đã tự gắn KOL + Concept FB và kích hoạt chạy Google Flow!`,
        });
        return true;
      }

      if (!kolId || !rotatedBgs.length) {
        setNotice({
          ok: false,
          message: `✓ Đã chọn xong ${cleanedItems.length} trang phục sạch! Thiếu ${!kolId ? 'ảnh Model (KOL)' : 'ảnh Bối cảnh'} nên chưa tự chạy Flow — chọn bổ sung bên dưới rồi bấm ▶ Chạy.`,
        });
        return false;
      }
      await onStartRun(nextInputs);
      onRefreshAuto?.(cleanedItems.length);
      setNotice({
        ok: true,
        message: `🚀 Đã chọn xong ${cleanedItems.length}/${cleanedItems.length} trang phục — đã tự gắn KOL + ${rotatedBgs.length} bối cảnh xoay vòng và kích hoạt chạy Google Flow!`,
      });
      return true;
    }

    setNotice({
      ok: true,
      message: isFbConcept
        ? `✓ Đã nạp KOL + ${cleanedItems.length} trang phục sạch${outfitsPayload.length > 1 ? ' (đã bật chế độ Nhiều bộ đồ)' : ' vào Bộ #1'} cho Concept FB bên dưới.`
        : `✓ Đã nạp KOL + ${cleanedItems.length} trang phục sạch + ${rotatedBgs.length} bối cảnh xoay vòng vào form bên dưới.`,
    });
    return true;
  };

  // Gán 1 ảnh vừa làm sạch từ Khay chờ lẻ (chế độ ngoài Wizard) vào Bộ trang phục
  const assignCleanedToOutfits = (batch, item, cleanedAssetId) => {
    const slotKey = item.slot || batch.targetSlot || (gender === 'male' ? 'top' : 'dress');
    const slotMeta = slots.find((s) => s.key === slotKey);
    const conflicts = slotMeta?.conflicts || [];
    const isNewBatchSwitch = activeBatchRef.current !== batch.id;
    activeBatchRef.current = batch.id;

    setInputs((prev) => {
      const next = { ...(prev || {}) };
      if (!next.model || isNewBatchSwitch) {
        const kolId = autoSetup?.kol?.assetId || batch.modelAssetId;
        if (kolId && state.assets.some((a) => a.id === kolId) && (!isVideoNoVoice || !next.model)) next.model = kolId;
      }

      if (isVideoNoVoice && videoNoVoiceMode === 'flat-outfits') {
        const cap = Math.max(1, Number(maxOutfits) || 4);
        const cur = isNewBatchSwitch ? [] : (Array.isArray(next.outfits) ? next.outfits.slice() : []);
        if (!cur.includes(cleanedAssetId)) cur.push(cleanedAssetId);
        next.outfits = cur.slice(0, cap);
        return next;
      }

      if (isVideoNoVoice && videoNoVoiceMode === 'male-looks') {
        const cap = Math.max(1, Number(maxOutfits) || 3);
        const list = Array.isArray(next.looks) && next.looks.length
          ? next.looks.map((o) => ({ ...o, items: { ...(o.items || {}) } }))
          : [emptyLookFn ? emptyLookFn() : { items: {}, style: '', main: null, text: '' }];
        const alreadyIdx = list.findIndex((o) => o.items?.[slotKey]?.front === cleanedAssetId);
        if (alreadyIdx >= 0) {
          next.looks = list;
          return next;
        }
        const targetIdx = list.findIndex((o) => !o.items?.[slotKey]?.front && !conflicts.some((c) => !!o.items?.[c]?.front));
        if (targetIdx >= 0) {
          list[targetIdx].items[slotKey] = { front: cleanedAssetId, back: null };
          if (!list[targetIdx].main) list[targetIdx].main = slotKey;
        } else if (list.length < cap) {
          const base = emptyLookFn ? emptyLookFn() : { items: {}, style: '', main: null, text: '' };
          list.push({ ...base, items: { [slotKey]: { front: cleanedAssetId, back: null } }, main: slotKey });
        }
        next.looks = list.slice(0, cap);
        return next;
      }

      if (!isFbConcept && !isVideoNoVoice && (isNewBatchSwitch || !Array.isArray(next.backgrounds) || !next.backgrounds.length) && (autoSetup?.backgrounds?.ids?.length || batch.backgroundIds?.length)) {
        next.backgrounds = (autoSetup?.backgrounds?.ids?.length ? autoSetup.backgrounds.ids : batch.backgroundIds).slice();
      }

      const list = Array.isArray(next.modelOutfits) && next.modelOutfits.length ? next.modelOutfits.map((o) => ({ ...o, items: { ...(o.items || {}) } })) : [emptyModelOutfit()];
      const alreadyIdx = list.findIndex((o) => o.items?.[slotKey] === cleanedAssetId);
      if (alreadyIdx >= 0) {
        next.modelOutfits = list;
        return next;
      }

      const targetIdx = list.findIndex((o) => !o.items?.[slotKey] && !conflicts.some((c) => !!o.items?.[c]));
      if (targetIdx >= 0) {
        list[targetIdx].items[slotKey] = cleanedAssetId;
      } else if (!isVideoNoVoice || list.length < maxOutfits) {
        list.push({ ...emptyModelOutfit(), items: { [slotKey]: cleanedAssetId } });
      }
      next.modelOutfits = isVideoNoVoice ? list.slice(0, Math.max(1, Number(maxOutfits) || 3)) : list;
      if (isFbConcept && list.length > 1 && fbOutfitMode !== 'multi') {
        next.fbOutfitMode = 'multi';
        setTimeout(() => onChangeFbOutfitMode?.('multi'), 0);
      }
      return next;
    });
  };

  const openCleanFor = (batch, item, startIdx = 0, fromWizard = false) => {
    const imgs = (item.images || []).length
      ? item.images
      : item.thumb
        ? [{ id: item.thumb, url: item.thumb, name: item.title, isFallback: false }]
        : [];
    if (!imgs.length) {
      setNotice({ ok: false, message: `Sản phẩm #${item.itemId} chưa có ảnh — bấm Mở SP ↗ để gửi ảnh hoặc tải ảnh từ máy.` });
      return;
    }
    setExtractCtx({ batchId: batch.id, itemId: item.itemId, images: imgs, startIdx, product: productMeta(item), fromWizard });
  };

  const uploadLocalForWizard = (batch, item, files) =>
    run(async () => {
      const file = files?.[0];
      if (!file) return;
      const uploaded = await api.uploadAsset('product', file);
      await refresh();
      const localImg = { id: uploaded.id, assetId: uploaded.id, url: uploaded.url, name: uploaded.name || item.title, isFallback: false };
      setExtractCtx({
        batchId: batch.id,
        itemId: item.itemId,
        images: [localImg, ...(item.images || [])],
        startIdx: 0,
        product: productMeta(item),
        fromWizard: true,
      });
    });

  const advanceWizardAfterBatchUpdate = async (updatedBatch, currentIdx) => {
    const items = updatedBatch?.items || [];
    const nextIdx = findNextPendingIndex(items, currentIdx);
    if (nextIdx >= 0) {
      setWizard({ batchId: updatedBatch.id, index: nextIdx });
      await extractItemForWizard(updatedBatch, items[nextIdx]);
      return;
    }
    setWizard(null);
    const skippedItems = items.filter((it) => it.status === 'skipped');
    const cleanedItems = items.filter((it) => it.status === 'cleaned' && it.cleanedAssetId);
    if (skippedItems.length > 0) {
      await finalizeBatchToForm(updatedBatch, { triggerRun: false });
      setNotice({
        ok: false,
        message: `⚠ Mới làm sạch ${cleanedItems.length}/${items.length} mẫu (còn ${skippedItems.length} mẫu bị bỏ qua đã khoá ID chống trùng). Chưa tự chạy Flow — bấm "➕ Bổ sung bù ${skippedItems.length} mẫu từ Shopee" hoặc "📋 Dán bù link SP" ngay trên thẻ lô để bù đủ bộ, hoặc bấm "🚀 Chạy Flow với ${cleanedItems.length} bộ hiện tại".`,
      });
    } else {
      await finalizeBatchToForm(updatedBatch, { triggerRun: true });
    }
  };

  const handleUseInPopup = (assetId) =>
    run(async () => {
      const ctx = extractCtx;
      if (!ctx) return;
      await api.useAsset(assetId);
      const upd = await api.updateShopBatchItem(ctx.batchId, ctx.itemId, {
        status: 'cleaned',
        cleanedAssetId: assetId,
      });
      const updatedBatch = upd?.batch || batches.find((b) => b.id === ctx.batchId);
      const updatedItem = upd?.item || updatedBatch?.items?.find((it) => it.itemId === ctx.itemId);
      const curIdx = updatedBatch?.items?.findIndex((it) => it.itemId === ctx.itemId) ?? -1;

      setExtractCtx(null);
      await refresh();

      if (updatedBatch && updatedItem) assignCleanedToOutfits(updatedBatch, updatedItem, assetId);
      if (ctx.fromWizard && updatedBatch) {
        await advanceWizardAfterBatchUpdate(updatedBatch, curIdx);
      }
    });

  const skipWizardItem = (batch, item, idx) =>
    run(async () => {
      const upd = await api.updateShopBatchItem(batch.id, item.itemId, { status: 'skipped' });
      await refresh();
      if (upd?.batch) await advanceWizardAfterBatchUpdate(upd.batch, idx);
    });

  const saveWizardPrice = async (batch, item) => {
    const val = wizardPriceInput.trim() === '' ? null : Math.max(0, Math.round(Number(wizardPriceInput) || 0));
    if (val === (item.price ?? null)) return;
    await api.updateShopBatchItem(batch.id, item.itemId, { price: val });
    await refresh();
  };

  const slotLabel = (key) => slots.find((s) => s.key === key)?.label || key;

  return (
    <div className="shop-batch-panel card stack">
      <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <b>🛍️ Gom sản phẩm bán chạy từ Shop Shopee (Chrome thật · Lệnh <code>/shop</code>)</b>
          <div className="small muted">
            Mở shop ngay trên Chrome bạn đang dùng (không bot checking / không đụng affiliate.shopee.vn), chọn top mẫu bán chạy chưa trùng <code>itemId</code>, bóc tách &amp; làm sạch lần lượt từng mẫu rồi tự chạy Flow.
          </div>
        </div>
        <div className="row wrap gap-xs">
          <button type="button" className="small-btn" onClick={() => setShowExtGuide((v) => !v)} title="Hướng dẫn cài tiện ích Video Studio – Shopee Picker (chỉ làm 1 lần)">
            🧩 Cài tiện ích (1 lần)
          </button>
          <button type="button" className="small-btn" onClick={() => setShowPasteLinks((v) => !v)} title="Hoặc dán trực tiếp 1–15 link sản phẩm Shopee">
            📋 Dán nhanh link SP
          </button>
          <button type="button" className="small-btn" onClick={openHistory} title="Xem danh sách itemId đã dùng để chống trùng (có thể xoá nếu muốn lấy lại)">
            📜 Lịch sử ID ({state.shopeeHistoryCount || 0})
          </button>
        </div>
      </div>

      {showExtGuide && (
        <div className="alert small stack" style={{ margin: 0, gap: 6, background: 'var(--panel2)', borderColor: 'var(--line)' }}>
          <div><b>🧩 Cài tiện ích Chrome 1 lần (không CAPTCHA, không Playwright):</b></div>
          <div>1. Mở tab mới gõ <code>chrome://extensions</code> → bật <b>Developer mode</b> (góc trên phải).</div>
          <div className="row wrap gap-xs" style={{ alignItems: 'center' }}>
            <span>2. Bấm <b>Load unpacked</b> và chọn thư mục:</span>
            <code>{EXT_PATH}</code>
            <button
              type="button"
              className="small-btn"
              onClick={() => navigator.clipboard?.writeText(EXT_PATH).then(() => setNotice({ ok: true, message: '✓ Đã copy đường dẫn thư mục extension.' }))}
            >
              📋 Copy đường dẫn
            </button>
          </div>
          <div>3. Sau đó mỗi lần bấm <b>🔗 Mở Shop bán chạy trên Chrome</b>, trang Shopee hiện nút <b>🚀 Gửi N mẫu bán chạy về Video Studio</b> ở góc dưới phải.</div>
          <div>4. Hoặc duyệt <b>Trang chủ / Tìm kiếm Shopee</b> bất kỳ (không cần vào Shop), bấm <b>+ Chọn</b> ở góc trên-trái các mẫu ưng ý rồi bấm <b>🚀 Gửi N mẫu đã chọn về Video Studio</b>.</div>
        </div>
      )}

      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <input
          style={{ flex: '1 1 380px', minWidth: 220 }}
          value={cmd}
          placeholder={gender === 'male' ? 'VD: https://shopee.vn/shop/89827530 /ao-so-mi 5' : 'VD: https://shopee.vn/shop/89827530 /aodai 5'}
          onChange={(e) => updateCmd(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !busy && openShopInRealChrome()}
        />
        <label className="row small" style={{ gap: 6, flexDirection: 'row', alignItems: 'center' }}>
          <span>Số mẫu:</span>
          <input
            type="number"
            min={1}
            max={15}
            style={{ width: 62 }}
            value={count}
            onChange={(e) => setCount(Math.max(1, Math.min(15, Number(e.target.value) || 5)))}
          />
        </label>
        <button type="button" className="primary" disabled={busy || !cmd.trim()} onClick={openShopInRealChrome}>
          {busy ? '⏳ Đang chuẩn bị…' : '🔗 Mở Shop bán chạy trên Chrome'}
        </button>
      </div>

      {showPasteLinks && (
        <div className="stack" style={{ gap: 6, background: 'var(--panel2)', padding: 10, borderRadius: 8, border: '1px solid var(--line)' }}>
          <div className="small muted">Dán danh sách link sản phẩm Shopee (mỗi dòng 1 link — vẫn tự lọc trùng <code>itemId</code>, gắn KOL &amp; bối cảnh xoay vòng):</div>
          <textarea
            rows={4}
            value={linksText}
            onChange={(e) => setLinksText(e.target.value)}
            placeholder={'https://shopee.vn/product/89827530/...\nhttps://shopee.vn/ao-dai-i.89827530....'}
          />
          <div className="row gap-xs">
            <button type="button" className="primary small-btn" disabled={busy || !linksText.trim()} onClick={importPastedLinks}>
              📥 Nhập danh sách link vào Khay chờ
            </button>
            <button type="button" className="small-btn" onClick={() => setShowPasteLinks(false)}>Đóng</button>
          </div>
        </div>
      )}

      <div className="row wrap gap-xs">
        <small className="muted" style={{ marginRight: 4 }}>Từ khoá nhanh:</small>
        {chips.map((c) => (
          <button
            key={c.tag}
            type="button"
            className="small-btn"
            onClick={() => updateCmd(applyTagToCommand(cmd, c.tag))}
            title={`Chèn ${c.tag} (${c.label})`}
          >
            {c.tag}
          </button>
        ))}
      </div>

      {notice && (
        <div className={`alert ${notice.ok ? 'ok' : 'warn'} small row between`} style={{ flexWrap: 'wrap', gap: 8, margin: 0, background: notice.ok ? '#173826' : undefined, borderColor: notice.ok ? 'var(--green)' : undefined }}>
          <span>{notice.message}</span>
          <div className="row gap-xs">
            {notice.openUrl && (
              <a className="small-btn" href={notice.openUrl} target="_blank" rel="noreferrer">
                ↗ Mở lại tab Shopee
              </a>
            )}
            <button type="button" className="small-btn" onClick={() => refresh()}>🔄 Tải lại Khay chờ</button>
          </div>
        </div>
      )}
      {error && <div className="err small">{error}</div>}

      {batches.map((batch) => {
        const cleanedCount = (batch.items || []).filter((it) => it.status === 'cleaned').length;
        const skippedCount = (batch.items || []).filter((it) => it.status === 'skipped').length;
        const activeCount = (batch.items || []).filter((it) => it.status !== 'skipped').length;
        const pendingCount = (batch.items || []).filter((it) => it.status === 'pending_clean').length;
        const totalCount = (batch.items || []).length;
        const skippedSlotNums = (batch.items || []).map((it, idx) => (it.status === 'skipped' ? `#${idx + 1}` : null)).filter(Boolean);
        const isWizardOpen = wizard?.batchId === batch.id && wizardItem;
        const isPasteOpen = refillPasteBatchId === batch.id;

        return (
          <div key={batch.id} className="shop-batch-card stack">
            <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div className="row wrap gap-sm">
                <b>📦 {batch.shopName || 'Shop Shopee'}</b>
                {batch.source === 'chrome_extension_manual' && (
                  <span className="badge blue">🎯 Chọn thủ công</span>
                )}
                {batch.keyword && <span className="badge blue">Từ khoá: {batch.keyword}</span>}
                <span className="badge green">{cleanedCount}/{skippedCount > 0 ? totalCount : activeCount} đã làm sạch</span>
                {skippedCount > 0 && (
                  <span className="badge amber">Thiếu {skippedCount} mẫu ({skippedSlotNums.join(', ')})</span>
                )}
                {batch.skippedDuplicateCount > 0 && (
                  <span className="badge gray">Đã lọc {batch.skippedDuplicateCount} mẫu trùng ID</span>
                )}
                {!isFbConcept && !isVideoNoVoice && batch.backgroundRange && (
                  <span className="badge purple">Bối cảnh xoay vòng: {batch.backgroundRange}</span>
                )}
              </div>
              <div className="row wrap gap-xs" style={{ alignItems: 'center' }}>
                <button
                  type="button"
                  className="small-btn primary"
                  disabled={busy || totalCount === 0}
                  onClick={() => startWizard(batch)}
                  title="Chạy bóc tách & lấy toàn bộ ảnh Shopee từng sản phẩm từ đầu đến cuối, chọn & làm sạch xong tự chuyển mẫu tiếp theo rồi tự chạy Flow"
                >
                  {isWizardOpen
                    ? `⚡ Đang ở Mẫu #${wizard.index + 1}/${totalCount}`
                    : pendingCount > 0 && cleanedCount > 0
                      ? `⚡ Bóc tách & chọn tiếp (${pendingCount} mẫu chờ)`
                      : pendingCount > 0
                        ? `⚡ Bóc tách & chọn ảnh lần lượt (1 → ${totalCount})`
                        : `⚡ Xem / chọn lại từng mẫu (1 → ${totalCount})`}
                </button>
                <label className="check small" style={{ margin: '0 4px' }} title="Khi đủ tất cả bộ sạch (không còn mẫu bỏ qua), tự động điền KOL + bối cảnh xoay vòng và bấm Chạy Google Flow luôn">
                  <input type="checkbox" checked={autoRunFlow} onChange={(e) => toggleAutoRunFlow(e.target.checked)} />
                  <span>Tự chạy Flow khi xong mẫu cuối</span>
                </label>
                <button
                  type="button"
                  className="small-btn"
                  disabled={busy || activeCount === 0}
                  onClick={() => copyBatchLinks(batch)}
                  title="Copy toàn bộ link sản phẩm trong lô (mỗi dòng 1 link) để bạn tự tạo link aff"
                >
                  📋 Copy {activeCount} link SP
                </button>
                <button
                  type="button"
                  className="small-btn primary-outline"
                  disabled={busy || cleanedCount === 0}
                  onClick={() => finalizeBatchToForm(batch, { triggerRun: false })}
                  title={isVideoNoVoice ? 'Điền ảnh trang phục đã làm sạch vào ô trang phục Video không voice bên dưới (chưa tự chạy)' : 'Điền KOL mặc định + bối cảnh xoay vòng + toàn bộ ảnh đã làm sạch vào form (chưa bấm Chạy)'}
                >
                  {isVideoNoVoice ? `📥 Nạp (${cleanedCount}) vào trang phục video` : `📥 Nạp (${cleanedCount}) bộ vào form`}
                </button>
                <button
                  type="button"
                  className="small-btn"
                  disabled={busy}
                  onClick={() => {
                    if (wizard?.batchId === batch.id) setWizard(null);
                    run(async () => { await api.deleteShopBatch(batch.id); await refresh(); });
                  }}
                  title="Đóng lô này khỏi khay chờ"
                >
                  ✕ Đóng lô
                </button>
              </div>
            </div>

            {skippedCount > 0 && (
              <div className="alert warn small stack" style={{ margin: 0, gap: 6 }}>
                <div className="row between" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  <span>
                    ⚠ Có <b>{skippedCount} mẫu bị bỏ qua</b> ({skippedSlotNums.join(', ')}) đã khoá ID chống trùng — giữ nguyên {cleanedCount} mẫu đã làm sạch.
                  </span>
                  <div className="row wrap gap-xs">
                    <button
                      type="button"
                      className="small-btn primary"
                      disabled={busy}
                      onClick={() => openRefillOnShopee(batch)}
                      title="Mở trang Shopee trên Chrome thật để gửi bù đúng số mẫu bị bỏ qua vào các ô trống của lô này (tự tránh trùng mọi ID cũ)"
                    >
                      ➕ Bổ sung bù {skippedCount} mẫu từ Shopee
                    </button>
                    <button
                      type="button"
                      className="small-btn"
                      disabled={busy}
                      onClick={() => {
                        setRefillPasteBatchId(isPasteOpen ? null : batch.id);
                        setRefillLinksText('');
                      }}
                      title="Hoặc dán trực tiếp link sản phẩm Shopee bất kỳ để thay vào các mẫu bị bỏ qua"
                    >
                      📋 Dán bù {skippedCount} link SP
                    </button>
                    {cleanedCount > 0 && pendingCount === 0 && (
                      <button
                        type="button"
                        className="small-btn primary-outline"
                        disabled={busy}
                        onClick={() => finalizeBatchToForm(batch, { triggerRun: true, forceRun: true })}
                        title={`Chạy ngay Google Flow với ${cleanedCount} bộ đã làm sạch hiện tại (bỏ qua ${skippedCount} mẫu lỗi)`}
                      >
                        🚀 Chạy Flow với {cleanedCount} bộ hiện tại
                      </button>
                    )}
                  </div>
                </div>
                {isPasteOpen && (
                  <div className="stack" style={{ gap: 6, background: 'var(--panel2)', padding: 8, borderRadius: 6, border: '1px solid var(--line)' }}>
                    <div className="small muted">Dán link sản phẩm Shopee mới để thế vào vị trí {skippedSlotNums.join(', ')} (tự lọc trùng ID lỗi/đã làm):</div>
                    <textarea
                      rows={3}
                      value={refillLinksText}
                      onChange={(e) => setRefillLinksText(e.target.value)}
                      placeholder={'https://shopee.vn/product/...\nhttps://shopee.vn/...-i.89827530....'}
                    />
                    <div className="row gap-xs">
                      <button type="button" className="small-btn primary" disabled={busy || !refillLinksText.trim()} onClick={() => importRefillLinks(batch)}>
                        ➕ Nhập bù vào lô này
                      </button>
                      <button type="button" className="small-btn" onClick={() => setRefillPasteBatchId(null)}>Đóng</button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {batch.modelWarning && <small className="warn-text">⚠ {batch.modelWarning}</small>}

            {isWizardOpen && (
              <div className="card stack" style={{ background: 'var(--panel2)', border: '1px solid var(--accent, #5b8cff)', padding: 12, gap: 10 }}>
                <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <div className="row wrap gap-xs" style={{ alignItems: 'center' }}>
                    <b className="small">🔄 Bóc tách lần lượt:</b>
                    {(batch.items || []).map((it, i) => {
                      const active = i === wizard.index;
                      const isDone = it.status === 'cleaned';
                      const isSkip = it.status === 'skipped';
                      return (
                        <button
                          key={it.itemId}
                          type="button"
                          className={`small-btn ${active ? 'primary' : ''}`}
                          style={{
                            borderColor: isDone && !active ? 'var(--green)' : undefined,
                            color: isDone && !active ? '#86efac' : isSkip && !active ? 'var(--muted)' : undefined,
                            opacity: isSkip && !active ? 0.6 : 1,
                          }}
                          onClick={() => jumpWizard(batch, i)}
                          title={`Mẫu #${i + 1}: ${it.title}`}
                        >
                          {isDone ? '✓ ' : active ? '● ' : isSkip ? '✕ ' : ''}{i + 1}
                        </button>
                      );
                    })}
                  </div>
                  <button type="button" className="small-btn" onClick={() => setWizard(null)}>✕ Thu gọn trình từng bước</button>
                </div>

                <div className="row between" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  <div className="stack" style={{ gap: 4, flex: '1 1 320px', minWidth: 0 }}>
                    <div className="row wrap gap-xs" style={{ alignItems: 'center' }}>
                      <span className="badge blue">Mẫu #{wizard.index + 1} / {batch.items.length}</span>
                      {wizardItem.sold > 0 && <span className="badge amber">🔥 {wizardItem.soldText || `Đã bán ${wizardItem.sold}`}</span>}
                      <code>ID: {wizardItem.itemId}</code>
                      {wizardItem.url && <a className="small" href={wizardItem.url} target="_blank" rel="noreferrer">Mở SP ↗</a>}
                    </div>
                    <b className="small">{wizardItem.title}</b>
                  </div>

                  <div className="row wrap gap-xs" style={{ alignItems: 'center' }}>
                    <label className="row small" style={{ gap: 4, alignItems: 'center', flexDirection: 'row' }}>
                      <span>Giá:</span>
                      <input
                        type="number"
                        min="0"
                        step="1000"
                        style={{ width: 96 }}
                        value={wizardPriceInput}
                        placeholder="nhập giá"
                        onChange={(e) => setWizardPriceInput(e.target.value)}
                        onBlur={() => saveWizardPrice(batch, wizardItem)}
                      />
                      <span>đ</span>
                    </label>
                    <select
                      className="small"
                      style={{ padding: '4px 6px', fontSize: 12 }}
                      value={wizardItem.slot || batch.targetSlot}
                      disabled={busy}
                      onChange={(e) => run(async () => {
                        await api.updateShopBatchItem(batch.id, wizardItem.itemId, { slot: e.target.value });
                        await refresh();
                      })}
                      title="Ô trang phục đích cho mẫu này"
                    >
                      {slots.map((sl) => (
                        <option key={sl.key} value={sl.key}>{sl.icon} {slotLabel(sl.key)}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="small-btn"
                      disabled={busy || wizardLoading}
                      onClick={() => extractItemForWizard(batch, wizardItem, { force: true })}
                      title="Gọi bóc tách & lấy lại bộ ảnh Shopee cho mẫu này"
                    >
                      🔄 Bóc tách lại
                    </button>
                    <FileDrop accept="image/*" onFiles={(files) => uploadLocalForWizard(batch, wizardItem, files)}>
                      <button type="button" className="small-btn" disabled={busy} title="Tải ảnh sản phẩm từ máy nếu muốn dùng ảnh riêng">
                        📁 Tải từ máy
                      </button>
                    </FileDrop>
                    <button
                      type="button"
                      className="small-btn"
                      disabled={busy || wizardLoading}
                      onClick={() => skipWizardItem(batch, wizardItem, wizard.index)}
                      title="Bỏ qua mẫu này (giữ ID chống trùng) và nhảy sang mẫu tiếp theo"
                    >
                      ⏭ Bỏ qua mẫu này
                    </button>
                  </div>
                </div>

                {wizardLoading ? (
                  <div className="muted small">⏳ Đang chạy bóc tách &amp; lấy toàn bộ ảnh Shopee cho Mẫu #{wizard.index + 1}…</div>
                ) : (
                  <>
                    {wizardError && <div className="err small">{wizardError}</div>}
                    {wizardItem.fetchNote && <small className="warn-text">⚠ {wizardItem.fetchNote}</small>}
                    {Array.isArray(wizardItem.features) && wizardItem.features.length > 0 && (
                      <div className="row wrap gap-xs">
                        {wizardItem.features.map((ft, idx) => (
                          <span key={idx} className="feature-chip">✓ {ft}</span>
                        ))}
                      </div>
                    )}
                    <div className="small muted">
                      Tìm thấy <b>{(wizardItem.images || []).length}</b> ảnh — bấm 1 ảnh phù hợp nhất để mở bảng làm sạch (chọn xong tự chuyển sang Mẫu kế tiếp):
                    </div>
                    <div className="thumbs">
                      {(wizardItem.images || []).map((im, i) => (
                        <div
                          key={im.id || im.url || i}
                          className="thumb"
                          onClick={() => openCleanFor(batch, wizardItem, i, true)}
                          title="Bấm để xem to, làm sạch bằng Flow (Nano Banana 3) rồi chọn dùng"
                        >
                          <img src={im.url} alt="" loading="lazy" />
                          {im.name && <span className="cap">{im.name}</span>}
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            <div className="shop-batch-grid">
              {(batch.items || []).map((item, idx) => {
                const cleanedAsset = item.cleanedAssetId ? assetById(item.cleanedAssetId) : null;
                const isSkipped = item.status === 'skipped';
                const isCleaned = item.status === 'cleaned' && !!cleanedAsset;
                const thumbSrc = cleanedAsset?.url || item.images?.[0]?.url || item.thumb;
                return (
                  <div key={item.itemId} className={`shop-batch-item stack ${isSkipped ? 'skipped' : isCleaned ? 'cleaned' : ''}`}>
                    <div className="row" style={{ gap: 10, alignItems: 'flex-start', flexWrap: 'nowrap' }}>
                      <img
                        className="shop-batch-thumb"
                        src={thumbSrc}
                        alt={item.title}
                        onClick={() => !isSkipped && jumpWizard(batch, idx)}
                        title="Bấm để mở bóc tách & chọn ảnh cho mẫu này"
                      />
                      <div className="stack" style={{ gap: 4, flex: 1, minWidth: 0 }}>
                        <div className="row between" style={{ gap: 4 }}>
                          <span className="small muted"><b>#{idx + 1}</b> · ID: <code>{item.itemId}</code></span>
                          {item.sold > 0 && <span className="badge amber">🔥 {item.soldText || `Đã bán ${item.sold}`}</span>}
                        </div>
                        <div className="small" style={{ fontWeight: 600, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }} title={item.title}>
                          {item.title}
                        </div>
                        <div className="row wrap gap-xs small">
                          <span style={{ color: '#4caf50', fontWeight: 600 }}>Giá: {fmtVnd(item.price)}</span>
                          {item.commission > 0 && <span style={{ color: '#ff9800' }}>· HH: {fmtVnd(item.commission)}</span>}
                          {(item.images?.length || 0) > 1 && <span className="muted">· {item.images.length} ảnh</span>}
                          {item.url && <a href={item.url} target="_blank" rel="noreferrer">Mở SP ↗</a>}
                        </div>
                      </div>
                    </div>

                    <div className="row between" style={{ flexWrap: 'wrap', gap: 6 }}>
                      <select
                        className="small"
                        style={{ padding: '3px 6px', fontSize: 12 }}
                        value={item.slot || batch.targetSlot}
                        disabled={busy || isSkipped}
                        onChange={(e) => run(async () => {
                          await api.updateShopBatchItem(batch.id, item.itemId, { slot: e.target.value });
                          await refresh();
                        })}
                        title="Ô trang phục đích khi làm sạch xong"
                      >
                        {slots.map((sl) => (
                          <option key={sl.key} value={sl.key}>{sl.icon} {slotLabel(sl.key)}</option>
                        ))}
                      </select>

                      <div className="row gap-xs">
                        {!isSkipped && (
                          <button
                            type="button"
                            className={`small-btn ${isCleaned ? '' : 'primary'}`}
                            disabled={busy}
                            onClick={() => (item.fetched && (item.images?.length || 0) > 0 ? openCleanFor(batch, item, 0, false) : jumpWizard(batch, idx))}
                          >
                            {isCleaned ? '✨ Làm sạch lại' : item.fetched ? `✨ Chọn & làm sạch (${item.images?.length || 0} ảnh)` : '🛒 Bóc tách & làm sạch'}
                          </button>
                        )}
                        <button
                          type="button"
                          className="small-btn"
                          disabled={busy}
                          onClick={() => run(async () => {
                            const r = await api.replaceShopBatchItem(batch.id, item.itemId);
                            if (!r?.ok) {
                              if (r?.reason === 'useExtension' && r.openUrl) {
                                window.open(r.openUrl, '_blank', 'noopener');
                              }
                              setNotice({ ok: r?.reason === 'useExtension', openUrl: r?.openUrl, message: r?.message || 'Không lấy được mẫu thay thế.' });
                            }
                            await refresh();
                          })}
                          title={batch.source === 'chrome_extension' || batch.source === 'links_paste' ? `Khoá ID #${item.itemId} chống trùng và mở Shopee để gửi bù 1 mẫu mới thế đúng vị trí #${idx + 1}` : 'Bỏ qua mẫu này và tự tìm 1 mẫu bán chạy khác trong shop'}
                        >
                          🔁 Đổi mẫu
                        </button>
                        {!isSkipped && (
                          <button
                            type="button"
                            className="small-btn"
                            disabled={busy}
                            onClick={() => run(async () => {
                              await api.updateShopBatchItem(batch.id, item.itemId, { status: 'skipped' });
                              await refresh();
                            })}
                            title="Bỏ qua mẫu này (giữ itemId trong lịch sử chống trùng)"
                          >
                            ✕ Bỏ
                          </button>
                        )}
                      </div>
                    </div>

                    {isCleaned && (
                      <small className="ok">✓ Đã làm sạch &amp; gắn vào ô {slotLabel(item.slot || batch.targetSlot)} ({cleanedAsset.name})</small>
                    )}
                    {isSkipped && <small className="muted">Đã bỏ qua (ID được giữ trong lịch sử chống trùng)</small>}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {extractCtx && (
        <ExtractPopup
          images={extractCtx.images}
          startIdx={extractCtx.startIdx || 0}
          kind="product"
          state={state}
          refresh={refresh}
          busyOuter={busy}
          product={extractCtx.product}
          onClose={() => setExtractCtx(null)}
          onUse={handleUseInPopup}
        />
      )}

      {historyOpen && (
        <div className="lightbox" onClick={() => setHistoryOpen(false)}>
          <div className="lightbox-body chooser" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="lightbox-close" onClick={() => setHistoryOpen(false)} title="Đóng">×</button>
            <div className="lightbox-side stack">
              <div>
                <b>📜 Lịch sử Item ID Shopee đã dùng ({historyItems.length})</b>
                <div className="small muted">
                  Hệ thống tự động bỏ qua mọi sản phẩm trong danh sách này (và ảnh sẵn có trong thư viện) khi chạy <code>/shop</code>. Nếu muốn lấy lại 1 sản phẩm cũ, bấm <b>🗑 Xoá</b> bên cạnh dòng đó.
                </div>
              </div>
              {loadingHist ? (
                <small className="muted">Đang tải…</small>
              ) : historyItems.length === 0 ? (
                <small className="muted">Chưa có sản phẩm nào trong lịch sử.</small>
              ) : (
                <div className="stack" style={{ gap: 6 }}>
                  {historyItems.map((it) => (
                    <div key={it.itemId} className="row between" style={{ background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px', gap: 8 }}>
                      <div className="stack" style={{ gap: 2, minWidth: 0, flex: 1 }}>
                        <div className="small" style={{ fontWeight: 600 }}>{it.title || `Sản phẩm #${it.itemId}`}</div>
                        <div className="small muted">
                          ID: <code>{it.itemId}</code> · {it.keyword || '—'} · {it.sold ? `Đã bán ${it.sold.toLocaleString('vi-VN')}` : '—'} · trạng thái: <b>{it.status}</b>
                          {it.url && <> · <a href={it.url} target="_blank" rel="noreferrer">Mở SP ↗</a></>}
                        </div>
                      </div>
                      <button type="button" className="small-btn danger" disabled={busy} onClick={() => removeHistory(it.itemId)}>
                        🗑 Xoá
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
