// Giao diện Kho Concept bài đăng Facebook (tách biệt hoàn toàn Kho Nữ và Kho Nam):
// - Dán 1 hoặc hàng loạt link Facebook (/fb nam|nu <links...>) để tải ảnh gốc Full-HD & phân tích AI (Gemini Vision).
// - Xem trực quan từng Concept dưới dạng Thẻ Collage 4 ảnh + nhãn bối cảnh/dáng chụp để chọn dùng ngay (không cần mở lại link FB).
// - Bấm xem chi tiết Storyboard từng tấm ảnh (#1..#N), chuyển đổi xem ảnh gốc ↔ nền sạch, tích chọn/bỏ chọn tấm ảnh rác, đổi tên hoặc chuyển kho Nam ↔ Nữ.
import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useAction } from '../components.jsx';

const SCENE_LABELS = {
  all: 'Tất cả',
  cafe: '☕ Quán cafe',
  street: '🏙️ Đường phố',
  indoor: '🏠 Trong nhà',
  outdoor: '🌿 Ngoài trời',
  studio: '🏢 Studio / Shop',
  other: '📷 Khác',
};

const SHOT_LABELS = {
  full_body: '🧍 Toàn thân',
  three_quarter: '🎞️ Góc 3/4',
  waist_up: '👕 Bán thân',
  close_up: '🔍 Góc cận',
  mirror_selfie: '🪞 Selfie gương',
};

const POSTURE_LABELS = {
  standing: 'Đứng',
  sitting: 'Ngồi',
  walking: 'Bước đi',
  leaning: 'Tựa dáng',
  crouching: 'Ngồi xổm',
};

function ConceptDetailModal({ concept, modelName = 'Neon', onChangeModelName, thinkingLevel = 'Trung bình', onChangeThinkingLevel, onClose, onApply, onNeedGeminiLogin, onOpenGeminiLogin, refresh }) {
  const { busy, error, run } = useAction();
  const [title, setTitle] = useState(concept.title || '');
  const [showCleaned, setShowCleaned] = useState(false);
  const [localPhotos, setLocalPhotos] = useState(() => concept.photos || []);
  const [neonBanner, setNeonBanner] = useState('');

  useEffect(() => {
    setTitle(concept.title || '');
    setLocalPhotos(concept.photos || []);
  }, [concept.id]);

  const livePhotoMap = useMemo(
    () => new Map((concept.photos || []).map((p) => [p.id, p])),
    [concept.photos],
  );

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);

  const selectedCount = localPhotos.filter((p) => p.selected).length;

  const togglePhoto = (id) => {
    setLocalPhotos((prev) => prev.map((p) => (p.id === id ? { ...p, selected: !p.selected } : p)));
  };

  const selectAll = () => setLocalPhotos((prev) => prev.map((p) => ({ ...p, selected: true })));
  const clearAll = () => setLocalPhotos((prev) => prev.map((p) => ({ ...p, selected: false })));
  const selectUsableOnly = () => setLocalPhotos((prev) => {
    const next = prev.map((p) => ({ ...p, selected: p.blueprint?.usable !== false }));
    if (!next.some((p) => p.selected) && next.length) next[0].selected = true;
    return next;
  });

  const saveAndApply = () => run(async () => {
    const updated = await api.updateFbConcept(concept.id, {
      title: title.trim() || concept.title,
      photos: localPhotos.map((p) => ({ id: p.id, selected: !!p.selected })),
    });
    await refresh();
    onApply(updated);
    onClose();
  });

  const reanalyze = () => run(async () => {
    setNeonBanner('');
    try {
      const updated = await api.reanalyzeFbConcept(concept.id, {
        engine: 'gemini-web',
        modelName,
        thinkingLevel,
        manualSubmit: true,
      });
      setLocalPhotos(updated.photos || []);
      setTitle(updated.title || '');
      await refresh();
    } catch (err) {
      const msg = String(err?.message || '');
      if (/Chưa đăng nhập Google|CAPTCHA|Không thấy model/i.test(msg)) {
        setNeonBanner(msg);
        onNeedGeminiLogin?.(msg);
        return;
      }
      throw err;
    }
  });

  return (
    <div className="lightbox" onClick={onClose}>
      <div className="lightbox-body fb-modal-body stack" onClick={(e) => e.stopPropagation()}>
        <button className="lightbox-close" onClick={onClose} title="Đóng (Esc)">×</button>
        <div className="row between" style={{ flexWrap: 'wrap', gap: 10, paddingRight: 36 }}>
          <div className="stack" style={{ gap: 4, flex: '1 1 320px' }}>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Tên gợi nhớ Concept..."
              style={{ fontWeight: 700, fontSize: 16 }}
            />
            <div className="row small muted" style={{ gap: 10, flexWrap: 'wrap' }}>
              <span>{concept.gender === 'male' ? '👨 Kho Nam' : '👩 Kho Nữ'}</span>
              {concept.authorName && <span>Tác giả FB: <b>{concept.authorName}</b></span>}
              <span>{SCENE_LABELS[concept.sceneTag] || SCENE_LABELS.other}</span>
              {concept.sourceUrl && (
                <a href={concept.sourceUrl} target="_blank" rel="noreferrer">Mở bài gốc FB ↗</a>
              )}
            </div>
          </div>
          <div className="row gap-xs" style={{ flexWrap: 'wrap' }}>
            {concept.readyCleanedCount > 0 && (
              <button
                type="button"
                className={'small-btn' + (showCleaned ? ' on' : '')}
                onClick={() => setShowCleaned((v) => !v)}
              >
                {showCleaned ? '🖼️ Đang xem nền sạch' : '✨ Xem nền đã xoá người'}
              </button>
            )}
            {onChangeModelName && (
              <select
                className="small"
                style={{ padding: '4px 6px' }}
                disabled={busy}
                value={modelName}
                onChange={(e) => onChangeModelName(e.target.value)}
                title="Chọn model trên Gemini Web (Neon chuyên sâu hoặc Heli nhanh)"
              >
                <option value="Neon">Model: Neon</option>
                <option value="Heli">Model: Heli (Nhanh)</option>
              </select>
            )}
            {onChangeThinkingLevel && modelName === 'Neon' && (
              <select
                className="small"
                style={{ padding: '4px 6px' }}
                disabled={busy}
                value={thinkingLevel}
                onChange={(e) => onChangeThinkingLevel(e.target.value)}
                title="Chọn mức tư duy Neon (Trung bình hoặc Thấp trả lời nhanh hơn nhiều so với Cao)"
              >
                <option value="Trung bình">Tư duy: Trung bình (Nhanh)</option>
                <option value="Thấp">Tư duy: Thấp (Siêu nhanh)</option>
                <option value="Cao">Tư duy: Cao (Chuyên sâu)</option>
              </select>
            )}
            <button type="button" className="small-btn primary-outline" disabled={busy} onClick={reanalyze} title="Hệ thống tự gắn ảnh & dán sẵn prompt vào cửa sổ Chrome Gemini (5 ảnh/lô), bạn chỉ cần bấm nút Gửi (↑)">
              {busy ? '⏳ Chờ bạn bấm Gửi (↑) trên Chrome Gemini…' : `✨ Phân tích lại (${modelName}${modelName === 'Neon' ? ` · ${thinkingLevel}` : ''})`}
            </button>
          </div>
        </div>

        {busy && (
          <div className="merge-note busy small">
            🪟 <b>Chế độ bán tự động:</b> Hệ thống đang tự tải ảnh (tối đa 5 ảnh/lô) &amp; điền sẵn prompt vào cửa sổ <b>Chrome Gemini</b> — bạn chỉ cần <b>bấm nút Gửi (↑)</b> trên Chrome, app sẽ tự đọc kết quả JSON và lưu lại!
          </div>
        )}

        {neonBanner && (
          <div className="fb-login-alert stack">
            <div className="small"><b>🔐 Cần đăng nhập Google trên Chrome Gemini (<code>https://gemini.google.com/app</code>):</b> {neonBanner}</div>
            <div className="row gap-xs" style={{ flexWrap: 'wrap' }}>
              <button type="button" className="small-btn primary" disabled={busy} onClick={reanalyze}>
                🔄 Đã đăng nhập — Phân tích lại Neon
              </button>
              <button type="button" className="small-btn" disabled={busy} onClick={() => onOpenGeminiLogin?.()}>
                🪟 Hiện cửa sổ Chrome Gemini
              </button>
            </div>
          </div>
        )}

        {concept.caption && (
          <div className="small muted fb-caption-box">{concept.caption}</div>
        )}

        <div className="row between small" style={{ flexWrap: 'wrap', gap: 8, flexShrink: 0 }}>
          <span>Đã tích chọn <b>{selectedCount}/{localPhotos.length}</b> ảnh (sẽ tạo đúng <b>{selectedCount}</b> ảnh):</span>
          <div className="row gap-xs" style={{ flexWrap: 'wrap' }}>
            <button type="button" className="small-btn" onClick={selectAll}>☑ Chọn tất cả</button>
            <button type="button" className="small-btn" onClick={clearAll} title="Bỏ tích toàn bộ rồi tự chọn nhanh 1–2 ảnh muốn test">☐ Bỏ chọn tất cả</button>
            <button type="button" className="small-btn" onClick={selectUsableOnly}>👤 Chỉ chọn ảnh có người mẫu</button>
          </div>
        </div>

        {error && <div className="err">{error}</div>}

        <div className="fb-storyboard-scroll">
          <div className="fb-storyboard-grid">
            {localPhotos.map((p) => {
              const live = livePhotoMap.get(p.id) || p;
              const bp = live.blueprint || p.blueprint || {};
              const cleanedUrl = live.cleanedUrl || p.cleanedUrl;
              const rawUrl = live.url || p.url;
              const hasCleanedBg = live.hasCleanedBg ?? p.hasCleanedBg;
              const imgSrc = (showCleaned && cleanedUrl) ? cleanedUrl : rawUrl;
              return (
                <div
                  key={p.id}
                  className={'fb-story-card' + (p.selected ? ' selected' : ' dimmed')}
                  onClick={() => togglePhoto(p.id)}
                >
                  <div className="fb-story-thumb">
                    {imgSrc ? <img src={imgSrc} alt={`#${p.index}`} /> : <div className="muted">Thiếu ảnh</div>}
                    <span className="fb-idx-pill">#{p.index}</span>
                    <input
                      type="checkbox"
                      className="fb-check-pill"
                      checked={!!p.selected}
                      onChange={() => togglePhoto(p.id)}
                      onClick={(e) => e.stopPropagation()}
                    />
                    {hasCleanedBg && <span className="fb-clean-pill" title="Đã xoá người mẫu gốc sẵn sàng">✨ Sạch</span>}
                    {bp.usable === false && <span className="fb-skip-pill" title={bp.skipReason || 'Không có người'}>⚠️ Bỏ qua gợi ý</span>}
                  </div>
                  <div className="fb-story-meta">
                    <div className="row gap-xs" style={{ flexWrap: 'wrap' }}>
                      <span className="badge small">{SHOT_LABELS[bp.shotType] || bp.shotType || 'Toàn thân'}</span>
                      <span className="badge small">{POSTURE_LABELS[bp.postureType] || bp.postureType || 'Đứng'}</span>
                      {bp.propsVi && <span className="badge purple small" title={bp.propsPrompt}>🪭 {bp.propsVi}</span>}
                    </div>
                    <div className="small fb-summary-vi" title={bp.summaryVi}>{bp.summaryVi}</div>
                    {bp.usable === false && bp.skipReason && (
                      <div className="warn-text small">{bp.skipReason}</div>
                    )}
                    <details className="fb-neon-details" onClick={(e) => e.stopPropagation()}>
                      <summary>🔍 Xem 6 lớp thông số {bp.analyzedBy?.toLowerCase().includes('neon') ? 'Neon' : 'AI'}</summary>
                      <div className="fb-neon-layers">
                        <div><b>🎥 Góc máy &amp; Cắt khung:</b> {bp.cameraPrompt}{bp.bottomCropBoundary ? ` [Cắt đáy: ${bp.bottomCropBoundary}]` : ''}</div>
                        {bp.expressionPrompt && <div><b>😊 Biểu cảm &amp; Ánh mắt:</b> {bp.expressionPrompt}</div>}
                        <div><b>🪭 Đạo cụ &amp; Phụ kiện:</b> {bp.propsPrompt || 'Không có đạo cụ cầm tay (giữ tay trống tự nhiên)'}</div>
                        {bp.lightingPrompt && <div><b>💡 Ánh sáng &amp; Màu:</b> {bp.lightingPrompt}</div>}
                        <div><b>🧍 Giải phẫu Tư thế:</b> {bp.posePrompt}</div>
                        <div><b>🪑 Điểm tựa Bối cảnh:</b> {bp.sceneAnchor}</div>
                      </div>
                    </details>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="row between fb-modal-footer" style={{ flexWrap: 'wrap', gap: 8 }}>
          {selectedCount === 0
            ? <small className="err">⚠ Tích chọn ít nhất 1 ảnh ở trên rồi bấm Áp dụng.</small>
            : <small className="muted">Đang chọn <b>{selectedCount}/{localPhotos.length}</b> ảnh — bấm Áp dụng để lưu riêng các ảnh này khi chạy Flow.</small>}
          <div className="row gap-xs">
            <button type="button" onClick={onClose}>Đóng</button>
            <button type="button" className="primary" disabled={busy || selectedCount === 0} onClick={saveAndApply}>
              ✓ Áp dụng Concept này ({selectedCount} ảnh)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function FbConceptPanel({
  wfId,
  gender = 'female',
  state,
  refresh,
  inputs,
  setInputs,
  options,
  setOptions,
}) {
  const isFemale = gender === 'female';
  const { busy, error, run, setError } = useAction();
  const [fbStatus, setFbStatus] = useState(null);
  const [gemStatus, setGemStatus] = useState(null);
  const [modelName, setModelName] = useState(() => {
    try { return localStorage.getItem('wv_fb_gemini_model') || 'Neon'; } catch { return 'Neon'; }
  });
  const [thinkingLevel, setThinkingLevel] = useState(() => {
    try { return localStorage.getItem('wv_fb_neon_thinking') || 'Trung bình'; } catch { return 'Trung bình'; }
  });
  const [showImporter, setShowImporter] = useState(false);
  const [importText, setImportText] = useState('');
  const [needLoginMsg, setNeedLoginMsg] = useState('');
  const [needGeminiMsg, setNeedGeminiMsg] = useState('');
  const [importSuccess, setImportSuccess] = useState('');
  const [search, setSearch] = useState('');
  const [sceneFilter, setSceneFilter] = useState('all'); // all | cafe | street | indoor | outdoor | studio | fav | unused | cleaned
  const [detailId, setDetailId] = useState(null);

  const concepts = useMemo(
    () => (state?.fbConcepts || []).filter((c) => c.gender === gender),
    [state?.fbConcepts, gender],
  );

  const selectedConcept = useMemo(
    () => concepts.find((c) => c.id === inputs.fbConceptId) || null,
    [concepts, inputs.fbConceptId],
  );

  const detailConcept = useMemo(
    () => concepts.find((c) => c.id === detailId) || null,
    [concepts, detailId],
  );

  const refreshFbStatus = () => api.fbStatus().then(setFbStatus).catch(() => {});
  const refreshGemStatus = () => api.geminiWebStatus().then(setGemStatus).catch(() => {});
  useEffect(() => {
    refreshFbStatus();
    refreshGemStatus();
  }, [wfId]);

  const changeModelName = (val) => {
    setModelName(val);
    try { localStorage.setItem('wv_fb_gemini_model', val); } catch {}
  };
  const changeThinkingLevel = (val) => {
    setThinkingLevel(val);
    try { localStorage.setItem('wv_fb_neon_thinking', val); } catch {}
  };

  // Nếu chưa chọn Concept nào mà kho đã có sẵn -> tự chọn Concept mới nhất để tiện bấm Chạy ngay
  useEffect(() => {
    if (!concepts.length) return;
    if (!inputs.fbConceptId || !concepts.some((c) => c.id === inputs.fbConceptId)) {
      const first = concepts[0];
      setInputs((s) => ({
        ...s,
        fbConceptId: first.id,
        fbPhotoIds: first.photos.filter((p) => p.selected).map((p) => p.id),
      }));
    }
  }, [concepts, inputs.fbConceptId, setInputs]);

  const filteredConcepts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return concepts.filter((c) => {
      if (sceneFilter === 'fav' && !c.favorite) return false;
      if (sceneFilter === 'unused' && c.usedCount > 0) return false;
      if (sceneFilter === 'cleaned' && !c.allCleaned) return false;
      if (!['all', 'fav', 'unused', 'cleaned'].includes(sceneFilter) && c.sceneTag !== sceneFilter) return false;
      if (!q) return true;
      const hay = `${c.title} ${c.authorName} ${c.caption} ${c.photos.map((p) => p.blueprint?.summaryVi || '').join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [concepts, search, sceneFilter]);

  const selectConcept = (c) => {
    setInputs((s) => ({
      ...s,
      fbConceptId: c.id,
      fbPhotoIds: (c.photos || []).filter((p) => p.selected).map((p) => p.id),
    }));
  };

  const doImport = (allowPreviewFallback = false) => run(async () => {
    setNeedLoginMsg('');
    setNeedGeminiMsg('');
    setImportSuccess('');
    const res = await api.importFbConcepts({
      command: importText,
      gender,
      allowPreviewFallback,
      engine: 'gemini-web',
      modelName,
      thinkingLevel,
      manualSubmit: true,
    });
    if (!res.ok) {
      if (res.needGeminiLogin) {
        setNeedGeminiMsg(res.message || 'Vui lòng đăng nhập tài khoản Google tại https://gemini.google.com/app trong cửa sổ Chrome Gemini vừa mở rồi bấm Nạp lại.');
        await refreshGemStatus();
        return;
      }
      if (res.needLogin || res.needVerification) {
        setNeedLoginMsg(res.message || 'Vui lòng đăng nhập Facebook trong cửa sổ Chrome vừa mở rồi bấm Nạp lại.');
        await refreshFbStatus();
        return;
      }
      throw new Error(res.message || 'Không nạp được bài viết Facebook');
    }
    const last = res.imported?.at(-1);
    await refresh();
    await refreshFbStatus();
    await refreshGemStatus();
    if (last) selectConcept(last);
    setImportSuccess(`✓ Đã nạp & phân tích chuyên sâu bằng Gemini Neon xong ${res.imported?.length || 1} Concept vào Kho ${isFemale ? 'Nữ' : 'Nam'}${res.errors?.length ? ` (${res.errors.length} link lỗi)` : ''}.`);
    setImportText('');
    setShowImporter(false);
  });

  const openFbLogin = () => run(async () => {
    const res = await api.fbOpen();
    if (!res.ok) throw new Error(res.message || 'Không mở được Chrome Facebook');
    await refreshFbStatus();
  });

  const openGeminiLogin = () => run(async () => {
    await api.openGeminiWeb();
    await refreshGemStatus();
  });

  const toggleFav = (e, c) => {
    e.stopPropagation();
    run(async () => {
      await api.updateFbConcept(c.id, { favorite: !c.favorite });
      await refresh();
    });
  };

  const moveGender = (e, c) => {
    e.stopPropagation();
    const target = isFemale ? 'male' : 'female';
    run(async () => {
      await api.updateFbConcept(c.id, { gender: target });
      if (inputs.fbConceptId === c.id) {
        setInputs((s) => ({ ...s, fbConceptId: null, fbPhotoIds: [] }));
      }
      await refresh();
    });
  };

  const removeConcept = (e, c) => {
    e.stopPropagation();
    if (!confirm(`Xoá Concept "${c.title}" khỏi Kho ${isFemale ? 'Nữ' : 'Nam'}?`)) return;
    run(async () => {
      await api.deleteFbConcept(c.id);
      if (inputs.fbConceptId === c.id) {
        setInputs((s) => ({ ...s, fbConceptId: null, fbPhotoIds: [] }));
      }
      await refresh();
    });
  };

  const outfitMode = (inputs.fbOutfitMode || options?.outfitMode) === 'multi' ? 'multi' : 'single';
  const setOutfitMode = (mode) => {
    setInputs((s) => ({ ...s, fbOutfitMode: mode }));
    setOptions((o) => ({ ...o, outfitMode: mode }));
  };

  return (
    <div className="stack fb-concept-panel">
      <div className="row between" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <b>📚 Kho Concept Facebook – {isFemale ? 'Nữ' : 'Nam'} ({concepts.length} concept)</b>
          <span className={'fb-status-pill' + (fbStatus?.loggedIn ? ' ok' : '')}>
            {fbStatus?.loggedIn
              ? '🟢 Chrome FB đã đăng nhập'
              : fbStatus?.running
                ? '🟠 Chrome FB chưa đăng nhập'
                : '⚪ Chrome FB (mở ngầm khi cần)'}
          </span>
          <span className={'fb-status-pill' + (gemStatus?.profileExists ? ' ok' : '')} title="Playwright chạy ngầm https://gemini.google.com/app chọn Model Neon">
            {gemStatus?.profileExists ? '🟢 Gemini Neon (đã có hồ sơ)' : '⚪ Gemini Neon (chưa đăng nhập)'}
          </span>
        </div>
        <div className="row gap-xs" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
          <label className="row small" style={{ gap: 4, alignItems: 'center' }} title="Chọn model trên Gemini Web">
            <span className="muted">Model:</span>
            <select className="small" style={{ padding: '4px 6px' }} value={modelName} onChange={(e) => changeModelName(e.target.value)}>
              <option value="Neon">Neon</option>
              <option value="Heli">Heli (Nhanh)</option>
            </select>
          </label>
          {modelName === 'Neon' && (
            <label className="row small" style={{ gap: 4, alignItems: 'center' }} title="Mức độ tư duy của Model Neon khi phân tích góc máy, ánh sáng & tư thế">
              <span className="muted">Tư duy:</span>
              <select className="small" style={{ padding: '4px 6px' }} value={thinkingLevel} onChange={(e) => changeThinkingLevel(e.target.value)}>
                <option value="Trung bình">Trung bình (Nhanh · Khuyên dùng)</option>
                <option value="Thấp">Thấp (Siêu nhanh)</option>
                <option value="Cao">Cao (Chuyên sâu · Lâu hơn)</option>
              </select>
            </label>
          )}
          <button type="button" className="small-btn" disabled={busy} onClick={openGeminiLogin} title="Mở Chrome https://gemini.google.com/app (profile riêng data/gemini-chrome) để đăng nhập Google 1 lần dùng Model Neon">
            🧠 Mở Chrome Gemini (Neon)
          </button>
          <button type="button" className="small-btn" disabled={busy} onClick={openFbLogin} title="Mở cửa sổ Chrome Facebook (profile riêng data/fb-chrome) để đăng nhập 1 lần lấy đủ ảnh Full-HD">
            🔑 Mở Chrome FB đăng nhập
          </button>
          <button type="button" className={'small-btn primary'} onClick={() => setShowImporter((v) => !v)}>
            {showImporter ? '✕ Đóng khung nạp link' : `➕ Nạp link Facebook (${isFemale ? 'Nữ' : 'Nam'})`}
          </button>
        </div>
      </div>

      {importSuccess && <div className="ok small">{importSuccess}</div>}

      {(showImporter || concepts.length === 0) && (
        <div className="fb-importer stack">
          <div className="small">
            Dán <b>1 hoặc nhiều đường dẫn bài viết Facebook</b> (mỗi dòng 1 link, dạng <code>https://www.facebook.com/share/p/...</code> hoặc lệnh <code>/fb {isFemale ? 'nu' : 'nam'} &lt;link...&gt;</code>) để lưu vĩnh viễn vào <b>Kho Concept {isFemale ? 'Nữ' : 'Nam'}</b>:
          </div>
          <textarea
            rows={3}
            placeholder={`https://www.facebook.com/share/p/1D7VVBJTgr/\nhttps://www.facebook.com/...`}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
          />
          <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <small className="muted">
              Hệ thống tự tải trọn bộ ảnh Full-HD về máy &amp; dùng Playwright <b>Gemini Web · Model Neon (Tư duy {thinkingLevel})</b> phân tích chuyên sâu 4 lớp (góc máy, ánh sáng, giải phẫu tư thế, bối cảnh).
            </small>
            <button type="button" className="primary" disabled={busy || !importText.trim()} onClick={() => doImport(false)}>
              {busy ? '⏳ Đang bóc ảnh & phân tích Neon…' : `📥 Bóc tách vào Kho ${isFemale ? 'Nữ' : 'Nam'}`}
            </button>
          </div>
          {needGeminiMsg && (
            <div className="fb-login-alert stack">
              <div className="small"><b>🧠 Cần đăng nhập Google trên Chrome Gemini (<code>https://gemini.google.com/app</code>):</b> {needGeminiMsg}</div>
              <div className="row gap-xs" style={{ flexWrap: 'wrap' }}>
                <button type="button" className="small-btn primary" disabled={busy} onClick={() => doImport(false)}>
                  🔄 Đã đăng nhập Gemini — Phân tích lại ngay
                </button>
                <button type="button" className="small-btn" disabled={busy} onClick={openGeminiLogin}>
                  🪟 Hiện lại cửa sổ Chrome Gemini
                </button>
              </div>
            </div>
          )}
          {needLoginMsg && (
            <div className="fb-login-alert stack">
              <div className="small"><b>🔐 Cần đăng nhập Facebook 1 lần:</b> {needLoginMsg}</div>
              <div className="row gap-xs" style={{ flexWrap: 'wrap' }}>
                <button type="button" className="small-btn primary" disabled={busy} onClick={() => doImport(false)}>
                  🔄 Đã đăng nhập — Bấm nạp lại
                </button>
                <button type="button" className="small-btn" disabled={busy} onClick={openFbLogin}>
                  🪟 Hiện lại cửa sổ Chrome FB
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {error && <div className="err">{error}</div>}

      {concepts.length > 0 && (
        <>
          <div className="row between" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <div className="row gap-xs" style={{ flexWrap: 'wrap' }}>
              {[
                ['all', `Tất cả (${concepts.length})`],
                ['cafe', SCENE_LABELS.cafe],
                ['street', SCENE_LABELS.street],
                ['indoor', SCENE_LABELS.indoor],
                ['outdoor', SCENE_LABELS.outdoor],
                ['studio', SCENE_LABELS.studio],
                ['fav', '⭐ Yêu thích'],
                ['unused', '🆕 Chưa dùng'],
                ['cleaned', '✨ Có nền sạch sẵn'],
              ].map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  className={'small-btn' + (sceneFilter === k ? ' on' : '')}
                  onClick={() => setSceneFilter(k)}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <input
              style={{ width: 220, maxWidth: '100%' }}
              placeholder="🔍 Tìm tên concept / dáng..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="fb-concept-grid">
            {filteredConcepts.map((c) => {
              const isSelected = inputs.fbConceptId === c.id;
              const previewPhotos = (c.photos || []).filter((p) => p.selected).slice(0, 4);
              const displayPhotos = previewPhotos.length ? previewPhotos : (c.photos || []).slice(0, 4);
              const extraCount = Math.max(0, (c.photos?.length || 0) - 4);
              return (
                <div
                  key={c.id}
                  className={'fb-concept-card' + (isSelected ? ' selected' : '')}
                  onClick={() => selectConcept(c)}
                >
                  <div className="fb-collage-4" onClick={(e) => { e.stopPropagation(); setDetailId(c.id); }} title="Bấm để phóng to xem toàn bộ ảnh & chi tiết góc chụp">
                    {displayPhotos.map((p, idx) => (
                      <div key={p.id} className="fb-collage-cell">
                        {p.url ? <img src={p.url} alt="" /> : <div className="muted small">?</div>}
                        <span className="fb-mini-tag">{SHOT_LABELS[p.blueprint?.shotType]?.split(' ')[0] || '📷'} {POSTURE_LABELS[p.blueprint?.postureType] || ''}</span>
                        {idx === 3 && extraCount > 0 && <div className="fb-more-overlay">+{extraCount}</div>}
                      </div>
                    ))}
                  </div>
                  {(c.photos?.length || 0) > 4 && (
                    <div
                      className="fb-filmstrip"
                      onClick={(e) => { e.stopPropagation(); setDetailId(c.id); }}
                      title={`Đủ trọn bộ ${c.photos.length} ảnh (#1 → #${c.photos.length}) — bấm để xem lớn & tuỳ chỉnh`}
                    >
                      {c.photos.map((p) => (
                        <div key={p.id} className={'fb-film-item' + (!p.selected ? ' off' : '')}>
                          {p.url && <img src={p.url} alt={`#${p.index}`} loading="lazy" />}
                          <span className="fb-film-num">{p.index}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="fb-concept-info stack" style={{ gap: 6 }}>
                    <div className="row between" style={{ alignItems: 'flex-start', gap: 6 }}>
                      <b className="fb-concept-title" title={c.title}>{c.title}</b>
                      <button type="button" className="icon-btn" onClick={(e) => toggleFav(e, c)} title="Đánh dấu yêu thích">
                        {c.favorite ? '⭐' : '☆'}
                      </button>
                    </div>
                    <div className="row gap-xs small" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
                      <span className="badge small">{SCENE_LABELS[c.sceneTag] || SCENE_LABELS.other}</span>
                      <span className="badge blue small">📸 {c.selectedCount}/{c.totalPhotos} ảnh</span>
                      {c.analysisEngine?.toLowerCase().includes('neon') && <span className="badge purple small" title={`Phân tích 4 lớp bằng ${c.analysisEngine}`}>✨ Neon</span>}
                      {c.allCleaned && <span className="badge ok small">✨ Nền sạch sẵn</span>}
                      <span className="muted small">{c.usedCount > 0 ? `Đã dùng ${c.usedCount} lần` : '🆕 Mới'}</span>
                      {c.sourceUrl && (
                        <a
                          href={c.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="small"
                          onClick={(e) => e.stopPropagation()}
                          title={c.sourceUrl}
                        >
                          FB gốc ↗
                        </a>
                      )}
                    </div>
                    {displayPhotos[0]?.blueprint?.summaryVi && (
                      <small className="muted ellipsis" title={displayPhotos[0].blueprint.summaryVi}>
                        Mẫu #1: {displayPhotos[0].blueprint.summaryVi}
                      </small>
                    )}
                    <div className="row between" style={{ marginTop: 2, gap: 4, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className={'small-btn' + (isSelected ? ' primary' : '')}
                        onClick={(e) => { e.stopPropagation(); selectConcept(c); }}
                      >
                        {isSelected ? '✓ Đang chọn' : 'Chọn dùng'}
                      </button>
                      <div className="row gap-xs">
                        <button type="button" className="small-btn" onClick={(e) => { e.stopPropagation(); setDetailId(c.id); }}>
                          👁 Xem &amp; Chọn ảnh
                        </button>
                        <button type="button" className="small-btn" onClick={(e) => moveGender(e, c)} title={`Chuyển Concept này sang Kho ${isFemale ? 'Nam' : 'Nữ'}`}>
                          ↔ {isFemale ? 'Nam' : 'Nữ'}
                        </button>
                        <button type="button" className="small-btn" onClick={(e) => removeConcept(e, c)} title="Xoá khỏi Kho">
                          🗑
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {selectedConcept && (
        <div className="fb-selected-bar stack">
          <div className="row between" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span>✅ Đang dùng Concept: <b>{selectedConcept.title}</b></span>
              <span className="badge blue small">Sẽ tạo {selectedConcept.selectedCount} ảnh → {selectedConcept.selectedCount >= 2 ? `1 bài TikTok ${Math.min(35, selectedConcept.selectedCount)} slide` : '1 ảnh đơn'}</span>
            </div>
            <button type="button" className="small-btn" onClick={() => setDetailId(selectedConcept.id)}>
              👁 Tuỳ chỉnh ảnh trong Concept ({selectedConcept.selectedCount}/{selectedConcept.totalPhotos})
            </button>
          </div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="small"><b>Cách ghép trang phục:</b></span>
            <button
              type="button"
              className={'small-btn' + (outfitMode === 'single' ? ' primary' : '')}
              onClick={() => setOutfitMode('single')}
            >
              👗 1 Bộ đồ chụp trọn {selectedConcept.selectedCount} dáng của Concept FB
            </button>
            <button
              type="button"
              className={'small-btn' + (outfitMode === 'multi' ? ' primary' : '')}
              onClick={() => setOutfitMode('multi')}
            >
              🛍️ Nhiều bộ đồ (ghép lần lượt theo từng ảnh)
            </button>
          </div>
        </div>
      )}

      {detailConcept && (
        <ConceptDetailModal
          concept={detailConcept}
          modelName={modelName}
          onChangeModelName={changeModelName}
          thinkingLevel={thinkingLevel}
          onChangeThinkingLevel={changeThinkingLevel}
          onClose={() => setDetailId(null)}
          onApply={selectConcept}
          onNeedGeminiLogin={(msg) => setNeedGeminiMsg(msg)}
          onOpenGeminiLogin={openGeminiLogin}
          refresh={refresh}
        />
      )}
    </div>
  );
}
