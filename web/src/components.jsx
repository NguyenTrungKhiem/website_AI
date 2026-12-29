import React, { useEffect, useRef, useState } from 'react';
import { api } from './api.js';

export const fmt = (s) => `${Number(s).toFixed(1)}s`;

// Nút xoá bấm 2 lần (lần 1 hỏi lại ngay trên nút). Không dùng window.confirm vì
// khung trình duyệt trong app không hiện hộp thoại đó (luôn trả về "Không").
export function ConfirmButton({ onConfirm, children, armedText = 'Bấm lần nữa để xoá', className = 'danger', link, disabled, title }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  const click = (e) => {
    e.stopPropagation();
    if (!armed) return setArmed(true);
    setArmed(false);
    onConfirm();
  };
  const cls = (className || '') + (armed ? ' armed' : '');
  return link ? (
    <a className={cls} onClick={click} title={title}>{armed ? armedText : children}</a>
  ) : (
    <button className={cls} onClick={click} disabled={disabled} title={title}>{armed ? armedText : children}</button>
  );
}

const STATUS = {
  queued: ['Đang chờ', 'gray'],
  waiting_manual: ['🖐 Chờ ảnh ChatGPT', 'purple'],
  running: ['Đang tạo…', 'blue'],
  done: ['Xong', 'green'],
  failed: ['Lỗi', 'red'],
  scheduled: ['⏰ Đã lên lịch', 'purple'],
};
// Chữ in trên video thời trang (server/caption.js): mã sản phẩm / chữ tuỳ ý / không chữ
export const CAPTION_MODES = [
  { value: 'code', label: '🏷️ Mã sản phẩm', tip: 'In mã sản phẩm (VAY_01…) của ảnh mặt trước lên video' },
  { value: 'text', label: '✏️ Chữ tuỳ ý', tip: 'In chữ bạn tự nhập lên video (tối đa 40 ký tự)' },
  { value: 'none', label: '🚫 Không chữ', tip: 'Video không có chữ nào trên màn hình' },
];
export const CAPTION_FONTS = [
  { value: 'serif', label: 'Serif thanh lịch' },
  { value: 'sans', label: 'Sans-serif đậm rõ' },
  { value: 'script', label: 'Viết tay mềm mại' },
  { value: 'editorial', label: 'Editorial thời trang' },
];
export const CAPTION_COLORS = [
  { value: 'white', label: 'Trắng', swatch: '#ffffff' },
  { value: 'black', label: 'Đen', swatch: '#111827' },
  { value: 'cream', label: 'Kem ngà', swatch: '#fdf6e3' },
  { value: 'gold', label: 'Vàng champagne', swatch: '#e5c17b' },
  { value: 'red', label: 'Đỏ rượu', swatch: '#8b1e24' },
  { value: 'pink', label: 'Hồng phấn', swatch: '#f4b6c2' },
];
export const MAX_CAPTION_TEXT = 40;
export const cleanCaptionText = (v) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').replace(/["“”„«»`]/g, '').replace(/\s+/g, ' ').slice(0, MAX_CAPTION_TEXT);
export function CaptionModePicker({ value = 'code', onChange, disabled }) {
  return (
    <div className="tabs caption-modes" role="radiogroup" aria-label="Chữ trên video">
      {CAPTION_MODES.map((m) => (
        <button
          key={m.value}
          type="button"
          role="radio"
          aria-checked={value === m.value}
          className={value === m.value ? 'on' : ''}
          disabled={disabled}
          title={m.tip}
          onClick={() => onChange(m.value)}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}

export function Badge({ status }) {
  const [label, color] = STATUS[status] || [status, 'gray'];
  return <span className={`badge ${color}`}>{label}</span>;
}

// Mở cửa sổ phóng to từ bất kỳ đâu (ô chọn video không bắt click vì click = chọn): zoomMedia({ type, src, name })
export const zoomMedia = (detail) => window.dispatchEvent(new CustomEvent('vs-media-zoom', { detail }));

/**
 * Phóng to toàn cục: bấm vào BẤT KỲ <video> nào trong app -> mở to và phát ngay (thẻ video mới, tải lại từ đầu nên không
 * dính lỗi của thẻ cũ); bấm vào ảnh -> xem to. Gắn 1 lần ở App. Không can thiệp: trình cắt video (.editor), cửa sổ so
 * sánh (.compare), các popup sẵn có (.lightbox), và ảnh đã có hành vi bấm riêng (ô chọn .thumb, nút, link, con trỏ pointer).
 */
export function MediaLightbox() {
  const [media, setMedia] = useState(null); // { type: 'video' | 'image', src, poster, at, name }
  useEffect(() => {
    const onClick = (e) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const t = e.target;
      if (!(t instanceof Element)) return;
      if (t.closest('.lightbox, .editor, .compare, [data-no-zoom]')) return;
      const video = t.closest('video');
      if (video) {
        const src = video.currentSrc || video.getAttribute('src');
        if (!src) return;
        e.preventDefault();
        e.stopPropagation();
        const at = video.ended ? 0 : video.currentTime || 0;
        video.pause();
        setTimeout(() => video.pause(), 60); // nút play của thanh điều khiển có thể vẫn kịp phát
        setMedia({ type: 'video', src, poster: video.poster || undefined, at });
        return;
      }
      const img = t.closest('img');
      if (!img) return;
      if (img.closest('.thumb, .rthumb, .sheet, .lightbox-strip, .source, .tl-track, button, a, label')) return;
      const cur = getComputedStyle(img).cursor;
      if (cur === 'pointer' || cur === 'zoom-in') return; // ảnh đã có hành vi bấm riêng
      const src = img.currentSrc || img.src;
      if (!src || img.naturalWidth < 48) return;
      e.preventDefault();
      e.stopPropagation();
      setMedia({ type: 'image', src, name: img.alt || img.title || '' });
    };
    const onZoom = (e) => e.detail?.src && setMedia({ at: 0, ...e.detail });
    const onKey = (e) => e.key === 'Escape' && setMedia(null);
    document.addEventListener('click', onClick, true);
    window.addEventListener('vs-media-zoom', onZoom);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('vs-media-zoom', onZoom);
      window.removeEventListener('keydown', onKey);
    };
  }, []);
  if (!media) return null;
  const close = () => setMedia(null);
  return (
    <div className="lightbox media-lightbox" onClick={close}>
      <button className="lightbox-close" onClick={close} title="Đóng (Esc)">×</button>
      {media.type === 'video' ? (
        <video
          key={media.src}
          src={media.src}
          poster={media.poster}
          controls
          autoPlay
          playsInline
          onClick={(e) => e.stopPropagation()}
          onLoadedMetadata={(e) => { if (media.at > 0.2 && media.at < e.currentTarget.duration - 0.3) e.currentTarget.currentTime = media.at; }}
        />
      ) : (
        <img src={media.src} alt={media.name || ''} onClick={(e) => e.stopPropagation()} />
      )}
      <div className="media-bar" onClick={(e) => e.stopPropagation()}>
        {media.name && <span className="ellipsis">{media.name}</span>}
        <a href={media.src} download>⬇ Tải về</a>
      </div>
    </div>
  );
}

// Nút nhỏ phủ trên ô video (trang Ghép / Đăng video): ⬇ tải về (ghi nhận "đã tải"), ▶ xem to, × xoá video (bấm 2 lần),
// và dấu "⬇ Đã tải" cho video đã từng tải xuống. kind: 'merge' | 'job'.
export function VideoThumbActions({ kind, id, url, name, downloadedAt, refresh, onDeleted }) {
  const { run } = useAction();
  const mark = () => run(async () => { await api.markDownloaded(kind, id); await refresh(); });
  const del = () =>
    run(async () => {
      if (kind === 'merge') await api.deleteMerge(id);
      else await api.deleteJob(id);
      onDeleted?.(id);
      await refresh();
    });
  return (
    <>
      {url && (
        <a
          className="zoom-btn dl-btn"
          href={url}
          download={`${(name || 'video').replace(/[\\/:*?"<>|]+/g, '_')}.mp4`}
          title="Tải video về máy"
          onClick={(e) => { e.stopPropagation(); mark(); }}
        >
          ⬇
        </a>
      )}
      {url && (
        <button className="zoom-btn play-btn" title="Xem to và phát video" onClick={(e) => { e.stopPropagation(); zoomMedia({ type: 'video', src: url, name }); }}>▶</button>
      )}
      <ConfirmButton className="x" armedText="Xoá?" title="Xoá video này (xoá cả file)" onConfirm={del}>×</ConfirmButton>
      {downloadedAt && (
        <span className="dl-mark" title={`Đã tải xuống lúc ${new Date(downloadedAt).toLocaleString('vi-VN')}`}>⬇ Đã tải</span>
      )}
    </>
  );
}

export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}

export const FLOW_IMAGE_MODEL_OPTIONS = [
  'Nano Banana 3',
  'Nano Banana 2.1',
  'Nano Banana 3 Pro',
  'Nano Banana 2',
  'Nano Banana Pro',
  'Nano Banana',
];

export const supportsFlowImageQuality = (model = 'Nano Banana 3') =>
  /nano\s*banana\s*3(?:\.\d+)?\b/i.test(String(model || ''));

export function FlowImageModelBar({ state, refresh, compact = false }) {
  const currentModel = state?.settings?.flowImageModel || 'Nano Banana 3';
  const currentQuality = String(state?.settings?.flowImageQuality || '2K').toUpperCase() === '1K' ? '1K' : '2K';
  const hasQualityOpt = supportsFlowImageQuality(currentModel);
  const isPresetQuick = currentModel === 'Nano Banana 3' || currentModel === 'Nano Banana 2.1';
  const { busy, error, run } = useAction();

  const apply = (patch) =>
    run(async () => {
      await api.saveSettings(patch);
      await refresh?.();
    });

  return (
    <div className="row" style={{ flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: compact ? 4 : 10 }}>
      <span className="small muted">{compact ? '🍌' : '🍌 Model ảnh Flow:'}</span>
      {['Nano Banana 3', 'Nano Banana 2.1'].map((m) => (
        <button
          key={m}
          type="button"
          className={'small-btn' + (currentModel === m ? ' primary' : '')}
          disabled={busy}
          onClick={() => currentModel !== m && apply({ flowImageModel: m })}
          title={m === 'Nano Banana 3'
            ? 'Nano Banana 3 (có tuỳ chọn tạo 1K / 2K trên Flow, tải về bản 2K)'
            : 'Nano Banana 2.1 (không có tuỳ chọn 1K/2K trên Flow, tải về bản 2K)'}
        >
          {m}
        </button>
      ))}
      {!isPresetQuick && <span className="badge blue">{currentModel}</span>}
      {hasQualityOpt ? (
        <span className="row" style={{ gap: 4, alignItems: 'center', marginLeft: 4 }}>
          <span className="small muted">Tạo:</span>
          {['1K', '2K'].map((q) => (
            <button
              key={q}
              type="button"
              className={'small-btn' + (currentQuality === q ? ' primary-outline' : '')}
              style={currentQuality === q ? { fontWeight: 700, background: 'rgba(108, 140, 255, 0.16)' } : undefined}
              disabled={busy}
              onClick={() => currentQuality !== q && apply({ flowImageQuality: q })}
              title={`Chọn chất lượng ${q} khi tạo bằng ${currentModel} (ảnh tải về luôn là 2K)`}
            >
              {q}
            </button>
          ))}
        </span>
      ) : (
        <span
          className="small muted"
          title="Nano Banana 2.1 không có nút 1K/2K trên bảng cài đặt Flow; hệ thống vẫn tải ảnh bản 2K"
        >
          · tải 2K
        </span>
      )}
      {error && <span className="err small">{error}</span>}
    </div>
  );
}

export function FileDrop({ accept, multiple, onFiles, children }) {
  const ref = useRef();
  const [over, setOver] = useState(false);
  return (
    <div
      className={'drop' + (over ? ' over' : '')}
      onClick={() => ref.current.click()}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onFiles([...e.dataTransfer.files]);
      }}
    >
      <input
        ref={ref}
        type="file"
        hidden
        accept={accept}
        multiple={multiple}
        onChange={(e) => { onFiles([...e.target.files]); e.target.value = ''; }}
      />
      {children}
    </div>
  );
}

// Chọn 1 ảnh (model / sản phẩm / bối cảnh) từ thư viện hoặc tải ảnh mới.
// state (tuỳ chọn) = state toàn app, để popup xem ảnh to biết job/cài đặt/prompt mặc định.
// multiple = chọn nhiều ảnh: value là mảng id (theo thứ tự chọn), bấm ảnh để thêm/bỏ, có số thứ tự trên ảnh.
// storageKey = khoá lưu kết quả bóc tách link (mặc định theo kind); ô nào cần kết quả riêng (vd. từng ô món của tab Nam) thì truyền khoá riêng.
export function AssetPicker({ kind, label, assets, value, onChange, refresh, state, multiple = false, hide = null, storageKey = null, workflowId = null, pinnedIds = null }) {
  // Ảnh nháp (bóc tách / kết quả làm sạch chưa bấm Dùng) không hiện trong thư viện; hide(a) = ẩn thêm theo quy trình
  // onlyForWorkflows: ảnh chỉ hiện ở đúng quy trình/tab đã gắn (vd. bối cảnh ghim riêng Tab Nữ)
  const pinnedSet = new Set(Array.isArray(pinnedIds) ? pinnedIds.filter(Boolean) : []);
  const rawList = assets.filter((a) => {
    if (a.kind !== kind || a.staging) return false;
    if (hide && hide(a)) return false;
    if (Array.isArray(a.onlyForWorkflows) && a.onlyForWorkflows.length && (!workflowId || !a.onlyForWorkflows.includes(workflowId))) {
      return false;
    }
    return true;
  });
  const sortedList = pinnedSet.size
    ? rawList.slice().sort((a, b) => (pinnedSet.has(b.id) ? 1 : 0) - (pinnedSet.has(a.id) ? 1 : 0))
    : rawList;
  const pinnedItems = pinnedSet.size ? sortedList.filter((a) => pinnedSet.has(a.id)) : [];
  const [showOtherBgs, setShowOtherBgs] = useState(false);
  const list = pinnedItems.length && !showOtherBgs ? pinnedItems : sortedList;
  const otherCount = pinnedItems.length ? Math.max(0, sortedList.length - pinnedItems.length) : 0;
  const { busy, error, run } = useAction();
  const [viewing, setViewing] = useState(null); // id ảnh đang phóng to
  
  // Lưu kết quả bóc tách sản phẩm theo kind vào localStorage để không bị mất khi chuyển qua Cài đặt hoặc module khác
  const [found, setFound] = useState(() => {
    try {
      const raw = localStorage.getItem(`last_scraped_product_${storageKey || kind}`);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      if (found) {
        localStorage.setItem(`last_scraped_product_${storageKey || kind}`, JSON.stringify(found));
      } else {
        localStorage.removeItem(`last_scraped_product_${storageKey || kind}`);
      }
    } catch {}
  }, [found, kind, storageKey]);

  const [slider, setSlider] = useState(null); // { images, startIdx } popup trượt + làm sạch
  const viewingAsset = list.find((a) => a.id === viewing);
  const selectedIds = multiple ? (Array.isArray(value) ? value : []) : value ? [value] : [];
  const isSelected = (id) => selectedIds.includes(id);
  // Chọn 1 ảnh: đơn -> đặt/bỏ; nhiều -> thêm vào cuối / bỏ khỏi danh sách
  const pick = (id) => {
    if (!multiple) return onChange(value === id ? null : id);
    onChange(isSelected(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id]);
  };
  const addSelected = (id) => (multiple ? onChange(isSelected(id) ? selectedIds : [...selectedIds, id]) : onChange(id));
  const removeSelected = (id) => (multiple ? onChange(selectedIds.filter((x) => x !== id)) : value === id && onChange(null));
  const upload = (files) =>
    run(async () => {
      const added = [];
      for (const f of files) added.push(await api.uploadAsset(kind, f));
      await refresh();
      if (!added.length) return;
      if (multiple) onChange([...selectedIds, ...added.map((a) => a.id)]);
      else onChange(added.at(-1).id);
    });
  // Mở popup trượt: ưu tiên các ảnh vừa bóc tách; chưa bóc tách thì trượt qua ảnh sản phẩm trong thư viện
  const openSlider = (startId) => {
    const images = found?.images?.length ? found.images : list.map((a) => ({ id: a.id, url: a.url, name: a.name, assetId: a.id }));
    const src = assets.find((a) => a.id === startId)?.source;
    const i = images.findIndex((im) => im.id === startId || im.assetId === startId || (src && im.url === src));
    setSlider({ images, startIdx: Math.max(0, i) });
    setViewing(null);
  };
  // Dùng 1 ảnh (gốc hoặc kết quả làm sạch): đưa vào thư viện rồi chọn cho bước này; giao diện bóc tách giữ nguyên
  const use = (id) =>
    run(async () => {
      await api.useAsset(id);
      await refresh();
      addSelected(id);
      setSlider(null);
    });
  const isBikiniModel = kind === 'bikini-model';
  const importBikiniFromDownloads = () =>
    run(async () => {
      const added = await api.importAssetFromDownloads('bikini-model');
      await refresh();
      if (added?.id) onChange(added.id);
    });
  const selectedBikiniAsset = isBikiniModel && selectedIds[0] ? list.find((a) => a.id === selectedIds[0]) : null;
  return (
    <div className="picker">
      <div className="picker-head">
        <b>{label}{multiple && selectedIds.length > 0 ? ` (${selectedIds.length} đã chọn)` : ''}</b>
        <span className="row gap-xs">
          {multiple && list.length > selectedIds.length && <a onClick={() => onChange(list.map((a) => a.id))}>Chọn tất cả</a>}
          {selectedIds.length > 0 && <a onClick={() => onChange(multiple ? [] : null)}>Bỏ chọn</a>}
        </span>
      </div>
      {isBikiniModel && (
        <div
          className="stack"
          style={{
            gap: 8,
            padding: '10px 12px',
            borderRadius: 10,
            background: 'rgba(236, 72, 153, 0.08)',
            border: '1px dashed rgba(244, 114, 182, 0.55)',
          }}
        >
          <div className="row" style={{ gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            {selectedBikiniAsset ? (
              <img
                src={selectedBikiniAsset.url}
                alt={selectedBikiniAsset.name}
                style={{ width: 64, height: 84, objectFit: 'cover', borderRadius: 8, border: '2px solid #f472b6', flexShrink: 0 }}
              />
            ) : (
              <div
                className="muted small"
                style={{
                  width: 64,
                  height: 84,
                  borderRadius: 8,
                  border: '1px dashed rgba(255,255,255,0.25)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  textAlign: 'center',
                  fontSize: 11,
                  padding: 4,
                  flexShrink: 0,
                }}
              >
                Chưa có ảnh
              </div>
            )}
            <div className="stack" style={{ gap: 6, flex: '1 1 200px', minWidth: 0 }}>
              <small>
                {selectedBikiniAsset
                  ? <>✓ Đang chọn làm <b>Ảnh #1</b>: <b>{selectedBikiniAsset.name}</b></>
                  : <><b>Đưa Ảnh KOL đã mặc sẵn Bikini (vừa tạo trên ChatGPT) vào đây</b> — kho riêng, không lẫn với <code>kol-nu.png</code> gốc.</>}
              </small>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <FileDrop accept="image/*" onFiles={upload}>
                  <button type="button" className="small-btn primary" disabled={busy}>
                    {busy ? '⏳ Đang tải…' : '📤 Chọn / Kéo thả ảnh từ máy'}
                  </button>
                </FileDrop>
                <button type="button" className="small-btn" disabled={busy} onClick={importBikiniFromDownloads}>
                  📥 Lấy ảnh mới nhất từ Downloads
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      <div className="thumbs">
        <FileDrop accept="image/*" multiple onFiles={upload}>
          <div className="thumb add">{busy ? '…' : '+ Tải ảnh'}</div>
        </FileDrop>
        {isBikiniModel && list.length === 0 && (
          <small className="muted" style={{ alignSelf: 'center', padding: '0 8px' }}>
            Chưa có ảnh KOL mặc Bikini nào — bấm nút tải ở trên để thêm.
          </small>
        )}
        {list.map((a) => (
          <div
            key={a.id}
            className={'thumb' + (isSelected(a.id) ? ' selected' : '')}
            onClick={() => pick(a.id)}
            title={a.name}
          >
            <img src={a.url} alt={a.name} />
            {multiple && isSelected(a.id) && <span className="order-badge">{selectedIds.indexOf(a.id) + 1}</span>}
            {pinnedSet.has(a.id) && (
              <span
                className="clean-bg-mark"
                style={{ top: 4, left: 4, right: 'auto', bottom: 'auto', background: 'rgba(16, 185, 129, 0.92)' }}
                title="Bối cảnh đã ghim cố định cho tab này"
              >
                📌 Ghim
              </span>
            )}
            {a.fromJobId && <span className="flow-mark" title="Ảnh do Flow tạo lại">✨</span>}
            {a.kind === 'background' && (a.isCleanedBackground || /^cleaned_bg__|^b[oố]i\s*c[aả]nh\s*s[aạ]ch/i.test(a.name || '')) && (
              <span className="clean-bg-mark" title={`Bối cảnh đã làm sạch (${a.name}) — dùng lại không cần làm sạch nữa`}>✓ Sạch</span>
            )}
            {a.productCode && <span className="code-mark" title={`Mã sản phẩm: ${a.productCode}`}>{a.productCode}</span>}
            <button className="zoom-btn" title="Xem ảnh to" onClick={(e) => { e.stopPropagation(); setViewing(a.id); }}>🔍</button>
            <ConfirmButton
              className="x"
              armedText="Xoá?"
              title="Xoá ảnh"
              onConfirm={() => run(async () => { await api.deleteAsset(a.id); removeSelected(a.id); await refresh(); })}
            >
              ×
            </ConfirmButton>
          </div>
        ))}
        {otherCount > 0 && (
          <button
            type="button"
            className="small-btn"
            style={{ alignSelf: 'center', marginLeft: 4 }}
            onClick={() => setShowOtherBgs((v) => !v)}
          >
            {showOtherBgs ? 'Thu gọn chỉ hiện ảnh ghim' : `Hiện thêm bối cảnh khác (${otherCount})`}
          </button>
        )}
      </div>
      {error && <div className="err">{error}</div>}
      {viewingAsset && (
        <Lightbox
          asset={viewingAsset}
          selected={isSelected(viewingAsset.id)}
          onSelect={(id) => addSelected(id)}
          onClose={() => setViewing(null)}
          onTryOther={kind === 'product' ? () => openSlider(viewingAsset.id) : null}
        />
      )}
      {kind === 'product' && <ProductImport kind={kind} found={found} setFound={setFound} onOpen={(i) => setSlider({ images: found.images, startIdx: i })} />}
      {slider && (
        <ExtractPopup
          images={slider.images}
          startIdx={slider.startIdx}
          kind={kind}
          state={state}
          refresh={refresh}
          busyOuter={busy}
          onUse={use}
          onClose={() => setSlider(null)}
          product={found && slider.images === found.images ? productMeta(found) : null}
        />
      )}
    </div>
  );
}

// Ảnh MẶT SAU của 1 món / 1 bộ trang phục (dùng chung: Video thời trang không voice Nữ / Nam, Video tập gym).
// frontId = ảnh mặt trước (tab Nam có thể chưa có) · backId = ảnh mặt sau người dùng đã chọn (null = chưa chọn) ·
// auto = chưa chọn thì tự lấy ảnh mặt sau mới nhất đã tạo từ ảnh mặt trước (giống server) · onChange(id | null).
// Nguồn ảnh mặt sau: chọn trong thư viện · 📁 tải từ máy · ✨ AI tạo từ mặt trước (Flow, 0 credit) · 🧹 AI làm sạch ảnh mặt sau
// đang chọn (bỏ người / tay / móc, giữ đúng góc mặt sau; Flow, 0 credit) · 📥 lấy ảnh mới nhất đã xong trên Flow.
export function BackViewControl({ frontId, backId, auto = false, onChange, state, refresh, backPrompt, label = 'Mặt sau:', allowClear = false }) {
  const { busy, error, run } = useAction();
  const [pending, setPending] = useState(null); // { jobId, what: 'create' | 'clean' } job Flow đang chạy
  const [failMsg, setFailMsg] = useState('');
  const assetOf = (id) => state.assets.find((a) => a.id === id);
  const isBack = (a) => a.isBackView || /Mặt sau Flow/.test(a.name || '');
  const generated = frontId ? state.assets.filter((a) => a.fromAssetId === frontId && isBack(a) && !a.staging) : [];
  const effectiveId = (backId && assetOf(backId) ? backId : null) || (auto ? generated[0]?.id : null) || null;
  const back = effectiveId && assetOf(effectiveId);
  const others = state.assets.filter((a) => a.kind === 'product' && !a.staging && a.id !== frontId && !generated.includes(a));
  const choices = [...generated, ...others.filter(isBack), ...others.filter((a) => !isBack(a))];
  const job = pending && state.jobs?.find((j) => j.id === pending.jobId);

  // Job Flow xong -> gắn luôn ảnh mới làm mặt sau
  useEffect(() => {
    if (!pending) return;
    const j = state.jobs?.find((x) => x.id === pending.jobId);
    if (!j || j.status === 'running' || j.status === 'queued') return;
    const a = state.assets.find((x) => x.fromJobId === pending.jobId) || (j.meta?.assetId && assetOf(j.meta.assetId));
    if (a) onChange(a.id);
    else if (j.status === 'failed') setFailMsg(j.error || 'Flow lỗi');
    setPending(null);
  }, [state.jobs, state.assets]);
  // Đang tạo thì làm mới nhanh để thấy tiến trình
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(refresh, 1500);
    return () => clearInterval(t);
  }, [pending?.jobId, refresh]);

  const start = (what, call) =>
    run(async () => {
      setFailMsg('');
      const res = await call();
      setPending({ jobId: res.id, what });
      await refresh();
    });
  const upload = (files) =>
    run(async () => {
      if (!files[0]) return;
      setFailMsg('');
      const a = await api.uploadAsset('product', files[0], frontId ? { backOf: frontId } : { isBackView: '1' });
      await refresh();
      onChange(a.id);
    });
  // Ảnh mới nhất đã xong trên Flow -> lưu làm mặt sau (khi Flow tạo xong mà tải về lỗi, hoặc tự tạo bằng tay)
  const fromFlow = () =>
    run(async () => {
      setFailMsg('');
      const a = await api.backFromFlow(frontId);
      onChange(a.id);
      await refresh();
    });
  const progress = job?.attempts?.at(-1)?.progress || 'Đang chạy…';

  return (
    <div className="row back-view" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
      {label && <span className="small muted">{label}</span>}
      {back ? <img src={back.url} alt="" className="mini-thumb" title={back.name} /> : <span className="mini-thumb placeholder-thumb" title="Chưa có ảnh mặt sau">?</span>}
      <select
        value={effectiveId || ''}
        onChange={(e) => onChange(e.target.value || null)}
        title="Chọn ảnh mặt sau trong thư viện (ảnh tạo từ mặt trước được xếp đầu, rồi tới các ảnh mặt sau khác)"
        style={{ maxWidth: 170 }}
      >
        <option value="">— chọn ảnh mặt sau —</option>
        {choices.map((p) => (
          <option key={p.id} value={p.id}>{(isBack(p) ? '↩ ' : '') + p.name.slice(0, 40)}</option>
        ))}
      </select>
      <FileDrop accept="image/*" onFiles={upload}>
        <button type="button" className="small-btn" disabled={busy} title="Tải ảnh mặt sau từ máy lên (kéo thả ảnh vào nút cũng được)">📁 Tải từ máy</button>
      </FileDrop>
      <button type="button" className="small-btn" disabled={busy || !!pending || !frontId} onClick={() => start('create', () => api.renderBackAsset(frontId, backPrompt))} title={frontId ? 'AI tạo ảnh mặt sau từ ảnh mặt trước bằng Flow (Nano Banana 3, 0 credit)' : 'Cần có ảnh mặt trước để AI tạo mặt sau'}>
        {pending?.what === 'create' ? `⏳ ${progress}` : '✨ AI tạo mặt sau'}
      </button>
      <button type="button" className="small-btn" disabled={busy || !!pending || !effectiveId} onClick={() => start('clean', () => api.cleanBackAsset(effectiveId, frontId))} title={effectiveId ? 'AI làm sạch ảnh mặt sau đang chọn: bỏ người / tay / móc / chữ, giữ đúng góc mặt sau (Flow, 0 credit)' : 'Chọn hoặc tải ảnh mặt sau trước'}>
        {pending?.what === 'clean' ? `⏳ ${progress}` : '🧹 AI làm sạch'}
      </button>
      <button type="button" className="small-btn" disabled={busy || !frontId} onClick={fromFlow} title="Lấy ảnh mới nhất đã render xong trong cửa sổ Chrome Google Flow về làm mặt sau (khi Flow tạo xong mà tải về lỗi, hoặc bạn tự tạo bằng tay)">
        📥 Lấy từ Flow
      </button>
      {allowClear && backId && <a onClick={() => onChange(null)} title="Bỏ ảnh mặt sau này">Bỏ</a>}
      {(error || failMsg) && <span className="err small">{error || failMsg}</span>}
    </div>
  );
}

// Cửa sổ so sánh: video gốc (trái) và video kết quả (phải) phát đồng bộ; đổi giữa các lần tạo,
// chọn bản dùng, thử lại — để quyết định lấy hay làm lại.
export function CompareModal({ job, refresh, onClose }) {
  const attempts = job.attempts.filter((a) => a.outputUrl);
  const current = attempts.find((a) => a.outputUrl === job.outputUrl) || attempts.at(-1);
  const [n, setN] = useState(current?.n);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const [loop, setLoop] = useState(true);
  const [sound, setSound] = useState(false);
  const [rate, setRate] = useState(1);
  const [editing, setEditing] = useState(false);
  const [prompt, setPrompt] = useState(job.prompt);
  const left = useRef();
  const right = useRef();
  const { busy, error, run } = useAction();
  const att = attempts.find((a) => a.n === n) || current;
  const isActive = att && att.outputUrl === job.outputUrl;
  const vids = () => [left.current, right.current].filter(Boolean);

  // Đồng bộ: video phải làm chủ, video trái bám theo
  useEffect(() => {
    const r = right.current;
    const l = left.current;
    if (!r) return;
    const onTime = () => {
      setT(r.currentTime);
      if (l && Math.abs(l.currentTime - r.currentTime) > 0.12) l.currentTime = r.currentTime;
    };
    const onMeta = () => setDur(Math.max(r.duration || 0, l?.duration || 0));
    const onEnd = () => { if (loop) { for (const v of vids()) { v.currentTime = 0; v.play().catch(() => {}); } } else setPlaying(false); };
    r.addEventListener('timeupdate', onTime);
    r.addEventListener('loadedmetadata', onMeta);
    r.addEventListener('ended', onEnd);
    return () => { r.removeEventListener('timeupdate', onTime); r.removeEventListener('loadedmetadata', onMeta); r.removeEventListener('ended', onEnd); };
  }, [att?.outputUrl, loop]);

  useEffect(() => { for (const v of vids()) v.playbackRate = rate; }, [rate, att?.outputUrl]);
  useEffect(() => {
    const onKey = (e) => {
      if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return;
      if (e.key === 'Escape') onClose();
      if (e.key === ' ') { e.preventDefault(); toggle(); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1 / 30); }
      if (e.key === 'ArrowRight') { e.preventDefault(); step(1 / 30); }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  const toggle = () => {
    const r = right.current;
    if (!r) return;
    if (r.paused) { for (const v of vids()) { v.currentTime = r.currentTime; v.play().catch(() => {}); } setPlaying(true); }
    else { for (const v of vids()) v.pause(); setPlaying(false); }
  };
  const seek = (sec) => { for (const v of vids()) v.currentTime = Math.max(0, Math.min(dur || 1e9, sec)); setT(sec); };
  const step = (d) => { for (const v of vids()) v.pause(); setPlaying(false); seek((right.current?.currentTime || 0) + d); };
  const fmtT = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}.${String(Math.floor((s % 1) * 100)).padStart(2, '0')}`;

  const use = () => run(async () => { await api.selectAttempt(job.id, att.n); await refresh(); });
  const retry = () => run(async () => { await api.retry(job.id, prompt); setEditing(false); await refresh(); onClose(); });

  return (
    <div className="lightbox" onClick={onClose}>
      <div className="compare" onClick={(e) => e.stopPropagation()}>
        <div className="row between compare-head">
          <b>⇄ So sánh — {job.videoLabel}</b>
          <button className="lightbox-close static" onClick={onClose} title="Đóng (Esc)">×</button>
        </div>
        <div className="compare-videos">
          <figure>
            <video ref={left} src={job.videoUrl} muted playsInline preload="auto" onClick={toggle} />
            <figcaption>Video gốc (đầu vào)</figcaption>
          </figure>
          <figure>
            {att ? (
              <video key={att.outputUrl} ref={right} src={att.outputUrl} muted={!sound} playsInline preload="auto" onClick={toggle} />
            ) : (
              <div className="placeholder">Chưa có kết quả</div>
            )}
            <figcaption>
              Kết quả — lần {att?.n} {isActive ? '(đang dùng)' : ''}
            </figcaption>
          </figure>
        </div>

        <div className="compare-controls">
          <button onClick={() => step(-1 / 30)} title="Lùi 1 khung (←)">◀︎|</button>
          <button className="play" onClick={toggle} title="Phát / dừng (Space)">{playing ? '❚❚' : '▶'}</button>
          <button onClick={() => step(1 / 30)} title="Tới 1 khung (→)">|▶︎</button>
          <input type="range" min={0} max={dur || 0} step={0.01} value={Math.min(t, dur || 0)} onChange={(e) => seek(Number(e.target.value))} className="grow" />
          <span className="tc small">{fmtT(t)} / {fmtT(dur)}</span>
          <select value={rate} onChange={(e) => setRate(Number(e.target.value))} title="Tốc độ">
            {[0.25, 0.5, 1].map((r) => <option key={r} value={r}>{r}×</option>)}
          </select>
          <label className="check small"><input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} /> Lặp</label>
          <label className="check small"><input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} /> Tiếng kết quả</label>
        </div>

        {attempts.length > 1 && (
          <div className="row attempts">
            Lần tạo:
            {attempts.map((a) => (
              <button key={a.n} className={'chip' + (a.n === att?.n ? ' on' : '')} onClick={() => setN(a.n)} title={a.prompt}>
                {a.outputUrl === job.outputUrl ? '★ ' : ''}{a.n}
              </button>
            ))}
            <small className="muted">★ = bản đang dùng</small>
          </div>
        )}

        {editing ? (
          <div className="stack">
            <textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
            <div className="row">
              <button className="primary" disabled={busy} onClick={retry}>Tạo lại với prompt này</button>
              <button onClick={() => setEditing(false)}>Huỷ</button>
            </div>
          </div>
        ) : (
          <div className="row">
            <button className="primary" disabled={busy || !att || isActive} onClick={use}>
              {isActive ? '✓ Đang dùng bản này' : `✓ Dùng lần ${att?.n}`}
            </button>
            <button disabled={busy || job.status === 'running' || job.status === 'queued'} onClick={() => { setPrompt(job.prompt); retry(); }}>🔄 Thử lại</button>
            <button disabled={job.status === 'running' || job.status === 'queued'} onClick={() => { setPrompt(job.prompt); setEditing(true); }}>✏️ Sửa prompt rồi thử lại</button>
            {att && attempts.length > 1 && (
              <ConfirmButton
                link
                className=""
                armedText={`Xoá lần ${att.n}?`}
                onConfirm={() => run(async () => { await api.deleteAttempt(job.id, att.n); setN(null); await refresh(); })}
              >
                Xoá lần {att.n}
              </ConfirmButton>
            )}
            <span className="grow" />
            <small className="muted">Space: phát/dừng · ←/→: từng khung · bấm vào video để phát</small>
          </div>
        )}
        {error && <div className="err">{error}</div>}
      </div>
    </div>
  );
}

// Phóng to 1 ảnh trong thư viện: chỉ ảnh + nút Dùng / "Thử ảnh khác" (mở popup trượt để chọn ảnh khác và làm sạch lại).
// Phóng to 1 ảnh bất kỳ (ảnh kết quả của quy trình…): url + tên, nút tải về; Esc / bấm nền để đóng
export function ImageZoom({ url, name, downloadUrl, onClose, children }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="lightbox" onClick={onClose}>
      <div className="zoom-body" onClick={(e) => e.stopPropagation()}>
        <button className="lightbox-close" onClick={onClose} title="Đóng (Esc)">×</button>
        <img src={url} alt={name || ''} />
        <div className="zoom-bar">
          <span className="zoom-name" title={name}>{name}</span>
          <span className="grow" />
          {children}
          {downloadUrl && <a className="small" href={downloadUrl} download>⬇ Tải về</a>}
        </div>
      </div>
    </div>
  );
}

function Lightbox({ asset, selected, onSelect, onClose, onTryOther }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="lightbox" onClick={onClose}>
      <div className="zoom-body" onClick={(e) => e.stopPropagation()}>
        <button className="lightbox-close" onClick={onClose} title="Đóng (Esc)">×</button>
        <img src={asset.url} alt={asset.name} />
        <div className="zoom-bar">
          <span className="zoom-name" title={asset.name}>{asset.fromJobId && '✨ '}{asset.name}</span>
          {(asset.product?.affiliateUrl || asset.product?.url) && (
            <a
              className="small"
              href={asset.product.affiliateUrl || asset.product.url}
              target="_blank"
              rel="noreferrer"
              title={`Link Shopee Aff: ${asset.product.affiliateUrl || asset.product.url}`}
              onClick={(e) => e.stopPropagation()}
            >
              🔗 Link SP ↗
            </a>
          )}
          <span className="grow" />
          <a className="small" href={asset.url} download={asset.name} onClick={(e) => e.stopPropagation()} title={`Tải về: ${asset.name}`}>⬇ Tải file</a>
          {selected ? <span className="ok">✓ Đang dùng</span> : <button onClick={() => onSelect(asset.id)}>✓ Dùng ảnh này</button>}
          {onTryOther && <button className="primary" onClick={onTryOther} title="Trượt qua các ảnh khác và làm sạch lại">🔄 Thử ảnh khác</button>}
        </div>
      </div>
    </div>
  );
}

// Metadata sản phẩm gửi kèm khi tải ảnh về thư viện (server lưu vào asset.product -> bảng "Mã & sản phẩm" / Excel cho
// DiamondShop của quy trình Ảnh model mặc đồ): bỏ danh sách ảnh đầy đủ, chỉ giữ URL
export const productMeta = (found) =>
  found
    ? {
        title: found.title,
        rawTitle: found.rawTitle,
        description: found.description,
        features: found.features,
        price: found.price,
        // hoa hồng Shopee (đọc từ affiliate.shopee.vn hoặc nhập tay) + tổng tỷ lệ bps → cột "Hoa hồng Shopee (đ)" trong Excel
        commission: found.commission,
        commissionRateBps: found.commissionRateBps,
        url: found.url,
        affiliateUrl: found.affiliateUrl || '',
        platform: found.platform,
        shopId: found.shopId ?? found.rawId?.shopId ?? null,
        itemId: found.itemId ?? found.rawId?.itemId ?? found.rawId?.productId ?? null,
        images: (found.images || []).map((im) => im.url).slice(0, 12),
      }
    : null;

// Bóc tách dữ liệu & ảnh sản phẩm đa sàn (Shopee, Lazada, TikTok Shop) với AI làm sạch và Fallback tìm kiếm ảnh.
// Kết quả bóc tách (found) do AssetPicker giữ, nên vẫn còn sau khi chọn ảnh. Chế độ 1 ảnh (AI Dancing): bấm 1 ảnh
// -> onOpen(i) mở popup trượt (xem to, làm sạch bằng Flow, chọn dùng). Module nào cần nhiều ảnh thì truyền
// multiple (chọn nhiều rồi thêm thẳng vào thư viện).
export function ProductImport({ kind, found, setFound, onOpen, refresh, onImported, multiple = false }) {
  const [url, setUrl] = useState('');
  const [picked, setPicked] = useState([]);
  const [showRawTitle, setShowRawTitle] = useState(false);
  const { busy, error, run } = useAction();

  const fetchProductData = () =>
    run(async () => {
      const r = await api.fetchProduct(url);
      setFound(r);
      const suggested = r.images.filter((im) => im.suggested).map((im) => im.id);
      setPicked(multiple ? suggested : suggested.slice(0, 1));
    });

  const toggle = (id) =>
    setPicked((s) => (s.includes(id) ? s.filter((x) => x !== id) : multiple ? [...s, id] : [id]));

  // Chế độ nhiều ảnh: chỉ thêm vào thư viện (kèm metadata sản phẩm để xuất Excel cho DiamondShop sau này)
  const importPicked = () =>
    run(async () => {
      const images = found.images
        .filter((im) => picked.includes(im.id))
        .map((im) => ({ url: im.url, name: `${found.title} – ${im.name || 'ảnh'}` }));
      const added = await api.importProduct(kind, images, false, productMeta(found));
      await refresh?.();
      setFound(null);
      setUrl('');
      onImported?.(added);
    });

  return (
    <div className="stack product-import">
      <div className="row">
        <input
          placeholder="Dán link Shopee, Lazada hoặc TikTok Shop (kể cả link rút gọn) để lấy ảnh sản phẩm"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && url.trim() && fetchProductData()}
        />
        <button disabled={busy || !url.trim()} onClick={fetchProductData}>
          {busy ? '… Đang xử lý' : '🛒 Bóc tách & Lấy ảnh'}
        </button>
      </div>

      {found && (
        <div className="card product-card stack">
          <div className="product-header">
            <div className="row wrap gap-sm">
              <span className={`platform-pill platform-${found.platform}`}>
                {found.platform === 'shopee' ? '🛒 Shopee' : found.platform === 'lazada' ? '🛍️ Lazada' : found.platform === 'tiktok' ? '🎵 TikTok Shop' : '📦 TMĐT'}
              </span>
              <span className="badge ai-pill" title={found.usedGemini ? 'Đã làm sạch bằng Gemini AI' : 'Đã làm sạch bằng Heuristic Regex'}>
                {found.usedGemini ? '✨ Gemini AI' : '⚡ Heuristic'}
              </span>
              {found.usedFallbackImage && (
                <span className="badge fallback-pill" title="Ảnh bổ sung từ DuckDuckGo do sàn chặn/thiếu ảnh — có thể KHÔNG đúng sản phẩm">
                  🔍 Tìm ảnh ngoài (có thể sai sản phẩm)
                </span>
              )}
              {/* Giá: lấy tự động (trang sản phẩm / Chrome của Flow), sửa được; sàn không trả giá thì nhập tay.
                  Giá đi theo ảnh (asset.product.price) → bảng Mã & sản phẩm + cột "Giá (đ)" trong Excel DiamondShop. */}
              <label
                className="product-price-edit"
                title={found.priceSource === 'browser' ? 'Giá đọc qua Chrome của Flow' : found.priceSource === 'html' ? 'Giá lấy từ trang sản phẩm' : found.priceSource === 'manual' ? 'Giá nhập tay' : 'Sàn không trả giá — nhập tay'}
              >
                <span>Giá</span>
                <input
                  type="number"
                  min="0"
                  step="1000"
                  value={found.price ?? ''}
                  placeholder="nhập giá"
                  onChange={(e) => {
                    const n = e.target.value === '' ? null : Math.max(0, Math.round(Number(e.target.value)));
                    setFound({ ...found, price: n, priceFormatted: n ? `${n.toLocaleString('vi-VN')}đ` : '', priceSource: n ? 'manual' : null });
                  }}
                />
                <span>đ{found.priceSource === 'browser' ? ' · Chrome' : found.priceSource === 'html' ? ' · trang SP' : found.priceSource === 'affiliate' ? ' · Affiliate' : ''}</span>
              </label>
              {/* Hoa hồng Shopee: đọc từ affiliate.shopee.vn (tab đã đăng nhập trong Chrome của Flow), sửa được / nhập tay.
                  Đi theo ảnh (asset.product.commission) → bảng Mã & sản phẩm + cột "Hoa hồng Shopee (đ)" trong Excel. */}
              {found.platform === 'shopee' && (
                <label
                  className="product-price-edit product-commission-edit"
                  style={{ marginLeft: 0 }}
                  title={found.commissionSource === 'shopee' ? `Hoa hồng Shopee ước tính${found.commissionRateText ? ` (${found.commissionRateText})` : ''}` : found.commissionSource === 'manual' ? 'Hoa hồng nhập tay' : found.commissionNote || 'Chưa có hoa hồng — nhập tay'}
                >
                  <span>Hoa hồng</span>
                  <input
                    type="number"
                    min="0"
                    step="100"
                    value={found.commission ?? ''}
                    placeholder="nhập hoa hồng"
                    onChange={(e) => {
                      const n = e.target.value === '' ? null : Math.max(0, Math.round(Number(e.target.value)));
                      setFound({ ...found, commission: n, commissionSource: n ? 'manual' : null });
                    }}
                  />
                  <span>đ{found.commissionSource === 'shopee' ? ` · Shopee${found.commissionRateText ? ` ${found.commissionRateText}` : ''}` : ''}</span>
                </label>
              )}
              <button
                type="button"
                className="btn-link small"
                style={{ marginLeft: 'auto', color: 'var(--muted)', cursor: 'pointer' }}
                onClick={() => setFound(null)}
                title="Đóng kết quả bóc tách này"
              >
                ✕ Đóng kết quả
              </button>
            </div>

            {!(found.price > 0) && found.priceNote && <small className="warn-text">⚠ Chưa có giá: {found.priceNote}</small>}
            {found.platform === 'shopee' && !(found.commission > 0) && found.commissionNote && <small className="warn-text">⚠ Chưa có hoa hồng: {found.commissionNote}</small>}

            <div className="row gap-xs" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <span className="small muted" style={{ whiteSpace: 'nowrap' }}>🔗 Link Shopee Aff:</span>
              <input
                type="url"
                style={{ flex: '1 1 240px', minWidth: 0, fontSize: 12 }}
                value={found.affiliateUrl ?? ''}
                placeholder="Link Shopee Aff đi kèm theo ảnh sản phẩm..."
                onChange={(e) => setFound({ ...found, affiliateUrl: e.target.value.trim() })}
                title="Link này đi liền với ảnh trong thư viện và tự xuất ra cột Link Shopee Aff trong Excel"
              />
              {/^https?:\/\//i.test(found.affiliateUrl || '') && (
                <a className="small" href={found.affiliateUrl} target="_blank" rel="noreferrer">Mở ↗</a>
              )}
            </div>

            <div className="product-title-block">
              <div className="product-title">
                <b>{found.title}</b>
                {found.rawTitle && found.rawTitle !== found.title && (
                  <button className="btn-link small" onClick={() => setShowRawTitle(!showRawTitle)}>
                    {showRawTitle ? 'Ẩn tên gốc' : 'Xem tên gốc'}
                  </button>
                )}
              </div>
              {showRawTitle && found.rawTitle && (
                <small className="muted raw-title">Tên gốc trên sàn: {found.rawTitle}</small>
              )}
            </div>

            {found.features && found.features.length > 0 && (
              <div className="product-features">
                <small className="muted"><b>Đặc điểm nổi bật (kịch bản video):</b></small>
                <div className="row wrap gap-xs">
                  {found.features.map((f, idx) => (
                    <span key={idx} className="feature-chip">✓ {f}</span>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="thumbs-info">
            <small className="muted">
              Tìm thấy {found.images.length} ảnh.{' '}
              {!found.images.length
                ? 'Không tìm thấy ảnh.'
                : multiple
                  ? 'Bấm ảnh để chọn / bỏ chọn (3 ảnh đầu chọn sẵn):'
                  : 'Bấm 1 ảnh để xem to, trượt qua các ảnh, làm sạch bằng Flow rồi chọn ảnh dùng:'}
            </small>
            {found.note && <div className={found.images.length ? 'muted small' : 'err small'}>{found.note}</div>}
          </div>

          <div className="thumbs">
            {found.images.map((im, i) => (
              <div
                key={im.id}
                className={'thumb' + (picked.includes(im.id) ? ' selected' : '')}
                onClick={() => (multiple ? toggle(im.id) : (setPicked([im.id]), onOpen(i)))}
                title={im.name || ''}
              >
                <img src={im.url} alt="" loading="lazy" />
                {im.isFallback ? (
                  <span className="cap">🔍 Tìm kiếm ngoài</span>
                ) : im.name ? (
                  <span className="cap">{im.name}</span>
                ) : null}
              </div>
            ))}
          </div>

          <div className="row">
            {multiple && (
              <button className="primary" disabled={busy || !picked.length} onClick={importPicked}>
                Thêm {picked.length} ảnh vào thư viện
              </button>
            )}
            <button onClick={() => setFound(null)}>Đóng</button>
          </div>
        </div>
      )}

      {error && <div className="err">{error}</div>}
    </div>
  );
}

export const ShopeeImport = ProductImport;

// Popup trượt + làm sạch. images = ảnh vừa bóc tách ({ id, url, name }) hoặc ảnh trong thư viện (có assetId).
// - Trái: ảnh đang xem, trượt ◀ ▶ / ←/→ / dải ảnh nhỏ. Phải: prompt + "Làm sạch ảnh này" (ảnh gốc được tải về
//   thư viện dưới dạng nháp rồi chạy Flow, 0 credit) + "Chọn ảnh này" (dùng nguyên ảnh).
// - Dưới: mọi kết quả đã làm sạch của các ảnh này, xếp cạnh nhau theo thứ tự tạo. Kết quả nằm trên server
//   (ảnh nháp, nhận lại theo URL ảnh gốc) nên đóng/mở lại popup, bóc tách lại hay khởi động lại server vẫn còn.
//   Rê chuột vào kết quả: 👁 Xem to · 🔄 Thử lại · ✓ Dùng · 🗑 Xoá (bấm 2 lần).
export function ExtractPopup({ images, startIdx, kind, state, refresh, busyOuter, onUse, onClose, product = null }) {
  const defaults = state?.defaults || {};
  const settings = state?.settings || {};
  const [idx, setIdx] = useState(startIdx);
  const [viewId, setViewId] = useState(null); // kết quả đang xem to (null = ảnh gốc)
  const [prompt, setPrompt] = useState(settings.productCleanPrompt || defaults.productCleanPrompt || '');
  const [armed, setArmed] = useState(null); // kết quả đang chờ bấm lần 2 để xoá
  const { busy: busyIn, error, run } = useAction();
  const busy = busyIn || busyOuter;
  const assets = state?.assets || [];
  const jobs = state?.jobs || [];

  const cur = images[idx];
  const go = (d) => { setIdx((i) => (i + d + images.length) % images.length); setViewId(null); };
  // Ảnh bóc tách <-> ảnh trong thư viện: theo assetId (ảnh thư viện) hoặc URL ảnh gốc (đã tải về trước đó)
  const assetIdOf = (im) => im.assetId || assets.find((a) => a.source === im.url)?.id || null;
  const ensureAsset = async (im) => {
    const have = assetIdOf(im);
    if (have) return have;
    const [added] = await api.importProduct(kind, [{ url: im.url, name: im.name || 'Ảnh sản phẩm' }], true, product);
    await refresh();
    return added.id;
  };
  // id thư viện -> số thứ tự ảnh (để ghi "#n" lên kết quả)
  const srcNo = {};
  images.forEach((im, i) => { const id = assetIdOf(im); if (id) srcNo[id] = i + 1; });
  const results = assets.filter((a) => srcNo[a.fromAssetId]).sort((a, b) => a.createdAt - b.createdAt);
  const jobOf = (assetId) => jobs.filter((j) => j.meta?.cleanOf === assetId).sort((a, b) => b.createdAt - a.createdAt)[0];
  const [manualMsg, setManualMsg] = useState('');
  const isWorking = (j) => j && (j.status === 'running' || j.status === 'queued' || j.status === 'waiting_manual');
  const curAssetId = assetIdOf(cur);
  const curJob = curAssetId ? jobOf(curAssetId) : null;
  const blockingJob = curJob?.status === 'queued' ? jobs.find((j) => j.status === 'running' && j.id !== curJob.id) : null;
  const pending = Object.keys(srcNo).map((aId) => ({ aId, job: jobOf(aId) })).filter(({ job }) => isWorking(job));
  const viewing = viewId ? results.find((r) => r.id === viewId) : null;

  useEffect(() => {
    const onKey = (e) => {
      if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return;
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') go(-1);
      if (e.key === 'ArrowRight') go(1);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  const clean = (im, extra = {}) => run(async () => { await api.cleanAsset(await ensureAsset(im), prompt, extra); await refresh(); });
  const retry = (r) => run(async () => { await api.cleanAsset(r.fromAssetId, prompt); await refresh(); });
  const importFromFlow = (sourceAssetId) => run(async () => {
    const aId = sourceAssetId || await ensureAsset(cur);
    const added = await api.cleanFromFlow(aId);
    if (added?.id) setViewId(added.id);
    await refresh();
  });
  const pickSource = () => run(async () => onUse(await ensureAsset(cur)));
  const remove = (r) => {
    if (armed !== r.id) { setArmed(r.id); setTimeout(() => setArmed((a) => (a === r.id ? null : a)), 3000); return; }
    setArmed(null);
    run(async () => { await api.deleteAsset(r.id); if (viewId === r.id) setViewId(null); await refresh(); });
  };
  const engine = settings.engine;

  return (
    <div className="lightbox" onClick={onClose}>
      <div className="lightbox-body extract-body" onClick={(e) => e.stopPropagation()}>
        <button className="lightbox-close" onClick={onClose} title="Đóng (Esc)">×</button>

        <div className="lightbox-left">
          <div className="lightbox-img">
            {images.length > 1 && <button className="slide-nav prev" onClick={() => go(-1)} title="Ảnh trước (←)">‹</button>}
            <img key={viewing?.id || cur.id} src={viewing ? viewing.url : cur.url} alt="" />
            {images.length > 1 && <button className="slide-nav next" onClick={() => go(1)} title="Ảnh sau (→)">›</button>}
            <div className="img-label">
              {viewing ? (
                <>✨ Kết quả của ảnh #{srcNo[viewing.fromAssetId]} · <a onClick={() => setViewId(null)}>về ảnh gốc</a></>
              ) : (
                <>{idx + 1} / {images.length}{cur.name ? ` · ${cur.name}` : ''}</>
              )}
            </div>
          </div>
          {images.length > 1 && (
            <div className="lightbox-strip">
              {images.map((im, i) => (
                <img key={im.id} src={im.url} alt="" title={im.name || ''} className={i === idx ? 'on' : ''} onClick={() => { setIdx(i); setViewId(null); }} />
              ))}
            </div>
          )}
        </div>

        <div className="lightbox-side stack">
          <div>
            <b>{viewing ? `Kết quả sạch của ảnh #${srcNo[viewing.fromAssetId]}` : `Ảnh #${idx + 1}`}</b>
            <div className="small muted">{viewing ? viewing.name : cur.name || 'Ảnh sản phẩm'}</div>
          </div>
          {engine !== 'mock' && <FlowImageModelBar state={state} refresh={refresh} compact />}
          {viewing ? (
            <div className="row" style={{ flexWrap: 'wrap', gap: '8px' }}>
              <button className="primary" disabled={busy} onClick={() => onUse(viewing.id)}>✓ Dùng ảnh này</button>
              <button disabled={busy} onClick={() => retry(viewing)} title="Tạo bản sạch khác từ cùng ảnh gốc">🔄 Thử lại</button>
              <button disabled={busy} onClick={() => importFromFlow(viewing.fromAssetId)} title="Tải ảnh mới nhất đã render xong trong cửa sổ Chrome Google Flow về làm ảnh sạch cho bộ này">
                📥 Tải ảnh từ Flow
              </button>
              <button className={armed === viewing.id ? 'armed' : ''} disabled={busy} onClick={() => remove(viewing)}>
                {armed === viewing.id ? 'Bấm lần nữa để xoá' : '🗑 Xoá'}
              </button>
            </div>
          ) : (
            <div className="row" style={{ flexWrap: 'wrap', gap: '8px' }}>
              <button className="primary" disabled={busy || isWorking(curJob) || !prompt.trim()} onClick={() => clean(cur)}>
                ✨ Làm sạch ảnh này {engine === 'mock' ? '(engine giả)' : '(Flow, 0 credit)'}
              </button>
              <button disabled={busy || isWorking(curJob) || !prompt.trim()} onClick={() => clean(cur, { engine: 'chatgpt' })} title="Gửi ảnh sản phẩm sang ChatGPT Web (6.3 Astra) để làm sạch — dùng khi ảnh đồ bơi/bikini bị Google Flow chặn">
                🤖 Làm sạch bằng ChatGPT
              </button>
              <button disabled={busy} onClick={() => importFromFlow()} title="Tải ảnh mới nhất vừa render xong trong cửa sổ Chrome của Google Flow về làm ảnh sạch cho ảnh này (dùng khi bạn tự render bằng tay trên Flow hoặc Flow tải về bị lỗi)">
                📥 Tải ảnh từ Flow
              </button>
              <button disabled={busy} onClick={pickSource} title="Dùng nguyên ảnh này, không làm sạch">✓ Chọn ảnh này</button>
            </div>
          )}
          {isWorking(curJob) && curJob.meta?.imageEngine === 'chatgpt-manual' && curJob.status === 'waiting_manual' && (
            <div className="stack" style={{ gap: 6, padding: '8px 10px', borderRadius: 8, background: 'rgba(139, 92, 246, 0.12)', border: '1px solid rgba(139, 92, 246, 0.35)' }}>
              <small><b>🖐 Chờ bạn tạo ảnh sạch trên ChatGPT cá nhân</b> (0% Cloudflare):</small>
              <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                <button
                  type="button"
                  className="small-btn primary"
                  disabled={busy}
                  onClick={() => run(async () => {
                    const res = await api.openJobInputs(curJob.id);
                    if (res.manualPrompt) await navigator.clipboard?.writeText(res.manualPrompt).catch(() => {});
                    setManualMsg('✓ Đã mở ảnh + copy prompt! Dán sang ChatGPT cá nhân rồi tải ảnh về.');
                  })}
                >
                  📂 Mở ảnh + 📋 Copy Prompt
                </button>
                <button
                  type="button"
                  className="small-btn"
                  onClick={() => window.open('https://chatgpt.com/', '_blank', 'noopener,noreferrer')}
                >
                  🌐 Mở chatgpt.com ↗
                </button>
                <button
                  type="button"
                  className="small-btn"
                  disabled={busy}
                  onClick={() => run(async () => {
                    const res = await api.importJobFromDownloads(curJob.id);
                    setManualMsg(`✓ Đã lấy ảnh từ Downloads: ${res.importedFile}`);
                    await refresh();
                  })}
                >
                  📥 Lấy từ Downloads
                </button>
                <FileDrop accept="image/*" onFiles={(files) => files?.[0] && run(async () => {
                  await api.uploadJobResult(curJob.id, files[0]);
                  setManualMsg(`✓ Đã nạp ảnh: ${files[0].name}`);
                  await refresh();
                })}>
                  <button type="button" className="small-btn" disabled={busy}>📁 Nạp ảnh từ máy</button>
                </FileDrop>
                <button
                  type="button"
                  className="small-btn"
                  disabled={busy}
                  onClick={() => run(async () => { await api.cancelJob(curJob.id); await refresh(); })}
                >
                  ✕ Huỷ
                </button>
              </div>
              {manualMsg && <small style={{ color: '#86efac' }}>{manualMsg}</small>}
            </div>
          )}
          {isWorking(curJob) && !(curJob.meta?.imageEngine === 'chatgpt-manual' && curJob.status === 'waiting_manual') && (
            <div className="row between" style={{ alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
              <small className="muted">
                ⏳ {curJob.attempts?.at(-1)?.progress || (blockingJob ? `Đang chờ đến lượt (đang chạy: ${blockingJob.videoLabel})…` : 'Đang chờ đến lượt…')}
              </small>
              <div className="row" style={{ gap: '6px' }}>
                <button className="small-btn" disabled={busy} onClick={() => importFromFlow()} title="Lấy ngay kết quả Flow đã tạo về">
                  📥 Lấy từ Flow
                </button>
                {blockingJob && (
                  <button
                    className="small-btn"
                    disabled={busy}
                    onClick={() => run(async () => { await api.cancelJob(blockingJob.id); await refresh(); })}
                    title={`Huỷ job đang kẹt trước đó (${blockingJob.videoLabel}) để đẩy job này chạy ngay`}
                  >
                    ✕ Huỷ job đang kẹt
                  </button>
                )}
                <button
                  className="small-btn"
                  disabled={busy}
                  onClick={() => run(async () => { await api.cancelJob(curJob.id); await refresh(); })}
                  title="Huỷ job đang chạy / chờ này"
                >
                  ✕ Huỷ
                </button>
              </div>
            </div>
          )}
          {curJob?.status === 'failed' && !isWorking(curJob) && (
            <div className="stack" style={{ gap: '6px' }}>
              <div className="err small">{curJob.error}</div>
              <div>
                <button className="small-btn" disabled={busy} onClick={() => importFromFlow()} title="Nếu bạn đã render bằng tay trong Chrome Flow, bấm vào đây để tải ảnh về">
                  📥 Tải ảnh từ Flow
                </button>
              </div>
            </div>
          )}

          <label>
            <div className="row between" style={{ alignItems: 'center' }}>
              <span>Prompt làm sạch (tiếng Anh)</span>
              {prompt !== (settings.productCleanPrompt || defaults.productCleanPrompt || '') && (
                <a
                  className="small"
                  onClick={() => setPrompt(settings.productCleanPrompt || defaults.productCleanPrompt || '')}
                  style={{ cursor: 'pointer' }}
                  title="Khôi phục prompt làm sạch về mẫu gốc"
                >
                  🔄 Reset về prompt gốc
                </a>
              )}
            </div>
            <textarea rows={6} className="mono" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
          </label>
          <small className="muted">
            Trượt ◀ ▶ (←/→) tới ảnh muốn làm sạch rồi bấm Làm sạch; làm sạch được nhiều ảnh, kết quả xếp cạnh nhau bên dưới
            và vẫn còn khi mở lại. Chỉ ảnh bạn bấm Dùng mới hiện trong thư viện.
          </small>
          {error && <div className="err">{error}</div>}
        </div>

        {(results.length > 0 || pending.length > 0) && (
          <div className="extract-results">
            <small className="muted">Kết quả đã làm sạch ({results.length}) — bấm để xem to, rê chuột để thao tác:</small>
            <div className="result-strip">
              {results.map((r) => (
                <div key={r.id} className={'rthumb' + (viewId === r.id ? ' on' : '')} onClick={() => setViewId(r.id)}>
                  <img src={r.url} alt="" />
                  <span className="src-no">#{srcNo[r.fromAssetId]}</span>
                  <div className="acts" onClick={(e) => e.stopPropagation()}>
                    <button className="icon-btn" data-tip="Xem to" onClick={() => setViewId(r.id)}>👁</button>
                    <button className="icon-btn" data-tip="Thử lại" disabled={busy} onClick={() => retry(r)}>🔄</button>
                    <button className="icon-btn" data-tip="Dùng ảnh này" disabled={busy} onClick={() => onUse(r.id)}>✓</button>
                    <button className={'icon-btn' + (armed === r.id ? ' danger' : '')} data-tip={armed === r.id ? 'Bấm lần nữa để xoá' : 'Xoá'} disabled={busy} onClick={() => remove(r)}>🗑</button>
                  </div>
                </div>
              ))}
              {pending.map(({ aId, job }) => (
                <div key={aId} className="rthumb pending" title={job.attempts?.at(-1)?.progress || ''}>
                  <span>⏳ #{srcNo[aId]}<br />{job.attempts?.at(-1)?.progress || 'Đang chờ…'}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// Thẻ 1 job: xem trước/sau, lịch sử các lần tạo, nút Thử lại (có thể sửa prompt).
// compact = chỉ video kết quả + các lần tạo + nút (dùng trong bảng từng đoạn của quy trình)
export function JobCard({ job, refresh, selectable, selected, onToggle, compact }) {
  const [editing, setEditing] = useState(false);
  const [prompt, setPrompt] = useState(job.prompt);
  const [showPrompt, setShowPrompt] = useState(false);
  const [promptMode, setPromptMode] = useState('manual');
  const [compare, setCompare] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [manualMsg, setManualMsg] = useState('');
  const { busy, error, run } = useAction();
  const active = job.attempts.find((a) => a.outputPath === job.outputPath);

  const retry = () =>
    run(async () => {
      await api.retry(job.id, prompt);
      setEditing(false);
      await refresh();
    });

  const manualText = job.manualPrompt || job.attempts.at(-1)?.finalPrompt || job.prompt || '';

  const copyManualPrompt = () => {
    if (!manualText) return;
    navigator.clipboard?.writeText(manualText);
    setManualMsg('✓ Đã copy prompt không @ (dán thẳng vào Flow)');
    setTimeout(() => setManualMsg(''), 2500);
  };

  const isManualChatgpt = job.meta?.imageEngine === 'chatgpt-manual';
  const isManualMuse = job.meta?.videoEngine === 'muse';

  const openInputsAndCopy = () =>
    run(async () => {
      const res = await api.openJobInputs(job.id);
      const textToCopy = res.manualPrompt || manualText;
      if (textToCopy) await navigator.clipboard?.writeText(textToCopy).catch(() => {});
      setManualMsg(
        res.inputCount > 0
          ? `✓ Đã mở ${res.inputCount} ảnh (01..${String(res.inputCount).padStart(2, '0')}) & copy prompt! Dán sang ${isManualMuse ? 'tab Muse AI cá nhân' : 'ChatGPT cá nhân'}.`
          : '✓ Đã mở thư mục & copy prompt!'
      );
    });

  const openInputs = () =>
    run(async () => {
      const res = await api.openJobInputs(job.id);
      setManualMsg(
        res.inputCount > 0
          ? `📂 Đã mở thư mục ${res.inputCount} ảnh (01..${String(res.inputCount).padStart(2, '0')}) + prompt`
          : '📂 Đã mở thư mục chứa file 00_PROMPT_DAN_THANG.txt'
      );
    });

  const importDownloads = () =>
    run(async () => {
      const res = await api.importJobFromDownloads(job.id);
      setManualMsg(`📥 Đã nạp từ Downloads: ${res.importedFile}`);
      await refresh();
    });

  const handleManualUpload = (file) => {
    if (!file) return;
    run(async () => {
      await api.uploadJobResult(job.id, file);
      setManualMsg(`📤 Đã nạp kết quả: ${file.name}`);
      await refresh();
    });
  };

  return (
    <div
      className={'job' + (selected ? ' selected' : '') + (compact ? ' compact' : '')}
      style={dragOver ? { outline: '2px dashed #38bdf8', background: 'rgba(56, 189, 248, 0.08)' } : undefined}
      onDragOver={(e) => {
        if (job.status === 'running' || job.type === 'import') return;
        e.preventDefault();
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        if (job.status === 'running' || job.type === 'import') return;
        e.preventDefault();
        setDragOver(false);
        const file = e.dataTransfer?.files?.[0];
        if (file) handleManualUpload(file);
      }}
    >
      {!compact && (
        <div className="job-head">
          {selectable && job.status === 'done' && (
            <input type="checkbox" checked={!!selected} onChange={onToggle} />
          )}
          <b className="grow">{job.videoLabel}</b>
          <Badge status={job.status} />
        </div>
      )}
      <div className="job-media">
        {!compact && <figure>
          {job.videoUrl ? (
            <video src={job.videoUrl} muted controls preload="metadata" />
          ) : job.imageUrls?.[0] ? (
            <img src={job.imageUrls[0]} alt="" />
          ) : (
            <div className="placeholder">–</div>
          )}
          <figcaption>Đầu vào</figcaption>
        </figure>}
        <figure>
          {job.outputUrl && job.type === 'image' ? (
            <img key={job.outputUrl} src={job.outputUrl} alt="" />
          ) : job.outputUrl ? (
            <video key={job.outputUrl} src={job.outputUrl} controls preload="metadata" poster={job.thumbUrl || undefined} />
          ) : (
            <div className="placeholder">{job.status === 'failed' ? '⚠️' : job.status === 'waiting_manual' ? '🖐' : '⏳'}</div>
          )}
          <figcaption>
            {compact ? <Badge status={job.status} /> : 'Kết quả'} {active ? `(lần ${active.n})` : ''}
          </figcaption>
        </figure>
      </div>
      {job.status === 'waiting_manual' && isManualMuse && (
        <div className="stack" style={{ gap: 6, padding: '8px 10px', borderRadius: 8, background: 'rgba(56, 189, 248, 0.12)', border: '1px solid rgba(56, 189, 248, 0.35)' }}>
          <small><b>🎬 Chờ tab Muse AI cá nhân (VPN Mỹ)</b> — Extension <code>Video Studio Helper</code> sẽ tự nhận job ngay trong tab <code>muse.ai</code> bạn đang mở (không mở tab mới). Hoặc nạp file MP4 tải về:</small>
          <div className="row" style={{ flexWrap: 'wrap', gap: 5 }}>
            <button type="button" className="small-btn primary" disabled={busy} onClick={openInputsAndCopy}>
              📂 Mở ảnh + 📋 Copy Prompt
            </button>
            <button type="button" className="small-btn" disabled={busy} onClick={importDownloads}>
              📥 Lấy từ Downloads
            </button>
          </div>
        </div>
      )}
      {job.status === 'waiting_manual' && !isManualMuse && (
        <div className="stack" style={{ gap: 6, padding: '8px 10px', borderRadius: 8, background: 'rgba(139, 92, 246, 0.12)', border: '1px solid rgba(139, 92, 246, 0.35)' }}>
          <small><b>🖐 Tạo ảnh trên Chrome ChatGPT cá nhân</b> (kéo ảnh <code>01..{String(job.inputCount || 2).padStart(2, '0')}</code> + dán prompt → tải ảnh về → bấm Lấy từ Downloads):</small>
          <div className="row" style={{ flexWrap: 'wrap', gap: 5 }}>
            <button type="button" className="small-btn primary" disabled={busy} onClick={openInputsAndCopy}>
              📂 Mở ảnh + 📋 Copy Prompt
            </button>
            <button type="button" className="small-btn" onClick={() => window.open('https://chatgpt.com/', '_blank', 'noopener,noreferrer')}>
              🌐 Mở chatgpt.com ↗
            </button>
            <button type="button" className="small-btn" disabled={busy} onClick={importDownloads}>
              📥 Lấy từ Downloads
            </button>
          </div>
        </div>
      )}
      {job.status === 'running' && job.attempts.at(-1)?.progress && (
        <small className="muted">⏳ {job.attempts.at(-1).progress}</small>
      )}
      {job.status === 'failed' && <div className="err">{job.error}</div>}
      {job.attempts.length > 1 && (
        <div className="attempts">
          Các lần tạo:
          {job.attempts.map((a) => (
            <button
              key={a.n}
              disabled={!a.outputPath || busy}
              className={'chip' + (a.outputPath && a.outputPath === job.outputPath ? ' on' : '')}
              title={a.error || a.prompt}
              onClick={() => run(async () => { await api.selectAttempt(job.id, a.n); await refresh(); })}
            >
              {a.status === 'failed' ? '✕' : a.status === 'running' ? '…' : '✓'} {a.n}
            </button>
          ))}
          {active && (
            <ConfirmButton
              link
              armedText={`Bấm lần nữa để xoá lần ${active.n}`}
              onConfirm={() => run(async () => { await api.deleteAttempt(job.id, active.n); await refresh(); })}
            >
              Xoá lần {active.n}
            </ConfirmButton>
          )}
        </div>
      )}
      {editing ? (
        <div className="stack">
          <textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
          <div className="row">
            <button className="primary" disabled={busy} onClick={retry}>Tạo lại với prompt này</button>
            <button onClick={() => setEditing(false)}>Huỷ</button>
          </div>
        </div>
      ) : job.type === 'import' ? (
        <div className="row">
          <small className="muted">📥 Nhập từ máy: {job.importedName}</small>
          <span className="grow" />
          <ConfirmButton armedText="Xoá video này?" onConfirm={() => run(async () => { await api.deleteJob(job.id); await refresh(); })}>Xoá</ConfirmButton>
        </div>
      ) : (
        <div className="stack" style={{ gap: 6 }}>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <button
              disabled={busy || job.status === 'running' || job.status === 'queued'}
              onClick={retry}
            >
              🔄 Thử lại
            </button>
            {(job.status === 'running' || job.status === 'queued') && (
              <button
                disabled={busy}
                onClick={() => run(async () => { await api.cancelJob(job.id); await refresh(); })}
                title="Huỷ job đang chạy / chờ để tránh kẹt hàng đợi"
              >
                ✕ Huỷ
              </button>
            )}
            {isManualChatgpt ? null : job.meta?.imageEngine === 'chatgpt' ? (
              <button
                disabled={busy || job.status === 'running' || job.status === 'queued'}
                title="Tải ảnh mới nhất vừa render xong trong cửa sổ Chrome ChatGPT gán cho job này"
                onClick={() => run(async () => {
                  await api.importChatgptJob(job.id);
                  await refresh();
                })}
              >
                📥 Lấy ảnh từ ChatGPT
              </button>
            ) : (
              <button
                disabled={busy || job.status === 'running' || job.status === 'queued'}
                title={job.type === 'image'
                  ? 'Tải ảnh mới nhất đã render xong trong cửa sổ Chrome Google Flow (ô đầu lưới) gán cho ảnh này — dùng khi Flow đã tạo xong mà tải về lỗi'
                  : 'Tải video mới nhất vừa render xong trong cửa sổ Chrome Google Flow gán cho video này'}
                onClick={() => run(async () => {
                  await api.importFlowJob(job.id);
                  await refresh();
                })}
              >
                📥 Lấy từ Flow
              </button>
            )}
            <button
              disabled={job.status === 'running' || job.status === 'queued'}
              onClick={() => { setPrompt(job.prompt); setEditing(true); }}
            >
              ✏️ Sửa prompt
            </button>
            {job.videoUrl && job.outputUrl && job.type !== 'image' && (
              <button className="primary-outline" onClick={() => setCompare(true)} title="Xem video gốc và kết quả cạnh nhau, phát đồng bộ">
                ⇄ So sánh
              </button>
            )}
            <button className="link" onClick={() => setShowPrompt(!showPrompt)}>
              {showPrompt ? 'Ẩn prompt' : 'Xem prompt'}
            </button>
            <span className="grow" />
            {!compact && (
              <ConfirmButton
                disabled={job.status === 'running'}
                armedText="Xoá cả video này?"
                title="Xoá video và mọi lần tạo của nó"
                onConfirm={() => run(async () => { await api.deleteJob(job.id); await refresh(); })}
              >
                Xoá
              </ConfirmButton>
            )}
          </div>
          <div className="row" style={{ flexWrap: 'wrap', gap: 5, paddingTop: 6, borderTop: '1px dashed rgba(255,255,255,0.12)' }}>
            <button
              type="button"
              disabled={!manualText}
              onClick={copyManualPrompt}
              title="Copy prompt đã bỏ thẻ @Image (thay bằng image 1, image 2... + thứ tự ảnh) để dán thẳng vào trình duyệt Flow khác"
            >
              📋 Copy prompt (không @)
            </button>
            {job.hasInputs && (
              <button
                type="button"
                disabled={busy}
                onClick={openInputs}
                title="Mở thư mục tạm chứa ảnh đánh số 01, 02... để kéo thả đúng thứ tự vào Flow khác"
              >
                📂 Mở ảnh 01..{job.inputCount}
              </button>
            )}
            <button
              type="button"
              disabled={busy || job.status === 'running'}
              onClick={importDownloads}
              title="Tự tìm file ảnh/video mới nhất trong thư mục Downloads (15 phút gần nhất, chưa nạp) và gán cho job này"
            >
              📥 Lấy từ Downloads
            </button>
            <button
              type="button"
              disabled={busy || job.status === 'running'}
              onClick={() => document.getElementById(`manual-upload-${job.id}`)?.click()}
              title="Chọn file từ máy (hoặc kéo thả file ảnh/video kết quả trực tiếp vào thẻ này)"
            >
              📤 Nạp file
            </button>
            <input
              id={`manual-upload-${job.id}`}
              type="file"
              accept={job.type === 'image' ? 'image/*' : 'video/*'}
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) handleManualUpload(file);
              }}
            />
          </div>
        </div>
      )}
      {manualMsg && <small style={{ color: '#86efac' }}>{manualMsg}</small>}
      {showPrompt && (() => {
        const rawP = job.attempts.at(-1)?.finalPrompt || job.prompt || '';
        const showingManual = promptMode !== 'raw';
        return (
          <div className="stack" style={{ gap: 6 }}>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <button type="button" className={'small' + (showingManual ? ' primary' : '')} onClick={() => setPromptMode('manual')}>
                Prompt dán thẳng (không @)
              </button>
              <button type="button" className={'small' + (!showingManual ? ' primary' : '')} onClick={() => setPromptMode('raw')}>
                Prompt gốc (có @Image)
              </button>
              <button type="button" className="small" onClick={copyManualPrompt}>
                📋 Copy bản không @
              </button>
            </div>
            <pre className="prompt">{showingManual ? (manualText || rawP) : rawP}</pre>
          </div>
        );
      })()}
      {compare && <CompareModal job={job} refresh={refresh} onClose={() => setCompare(false)} />}
      {error && <div className="err">{error}</div>}
    </div>
  );
}

// Danh sách job + chọn nhiều để chuyển bước
export function JobList({ jobs, refresh, selected, setSelected }) {
  const done = jobs.filter((j) => j.status === 'done');
  const toggle = (id) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  if (!jobs.length) return <p className="muted">Chưa có video nào.</p>;
  return (
    <>
      {setSelected && done.length > 0 && (
        <div className="row">
          <a onClick={() => setSelected(done.map((j) => j.id))}>Chọn tất cả video xong ({done.length})</a>
          {selected.length > 0 && <a onClick={() => setSelected([])}>Bỏ chọn</a>}
        </div>
      )}
      <div className="jobs">
        {jobs.map((j) => (
          <JobCard
            key={j.id}
            job={j}
            refresh={refresh}
            selectable={!!setSelected}
            selected={selected?.includes(j.id)}
            onToggle={() => toggle(j.id)}
          />
        ))}
      </div>
    </>
  );
}

// Chọn phiên bản cũ của prompt gốc để quay lại (rollback). Mỗi lần "Lưu lại prompt gốc", bản đang dùng được
// server lưu thành version_old_<ngày giờ>; chọn 1 bản rồi bấm Khôi phục -> bản đó thành prompt gốc, bản hiện tại
// lại được lưu thành phiên bản mới. `reload` đổi -> tải lại danh sách (vd. sau khi lưu).
export function PromptVersionPicker({ wfId, promptKey, reload, onRestored }) {
  const [versions, setVersions] = useState([]);
  const [sel, setSel] = useState('');
  const { busy, error, run } = useAction();
  const load = () => api.promptVersions(wfId, promptKey).then((r) => setVersions(r.versions || [])).catch(() => setVersions([]));
  useEffect(() => { load(); }, [wfId, promptKey, reload]);
  if (!versions.length) return null;
  const chosen = versions.find((v) => v.file === sel);
  const restore = () =>
    run(async () => {
      const r = await api.rollbackPrompt(wfId, promptKey, sel);
      setSel('');
      setVersions(r.versions || []);
      onRestored?.(r.text);
    });
  return (
    <span className="row prompt-versions" style={{ gap: 6 }}>
      <select value={sel} onChange={(e) => setSel(e.target.value)} title="Các bản prompt gốc trước đây (mới nhất trước)" style={{ fontSize: 11, padding: '3px 6px' }}>
        <option value="">⏪ Rollback về bản cũ… ({versions.length})</option>
        {versions.map((v) => <option key={v.file} value={v.file}>{v.label} · {v.preview.slice(0, 40)}…</option>)}
      </select>
      {chosen && (
        <button type="button" className="small" disabled={busy} onClick={restore} style={{ padding: '3px 8px', fontSize: 11 }} title={`Thay prompt gốc bằng bản ${chosen.label} (bản hiện tại được lưu lại thành phiên bản mới)`}>
          ↩ Khôi phục bản {chosen.label}
        </button>
      )}
      {error && <span className="err small">{error}</span>}
    </span>
  );
}

// ---------- Bộ nhập Mã sản phẩm thông minh: chọn danh mục (Nữ / Nam / Chung) tự gắn số +1 & gợi ý khi gõ tiền tố ----------
export const normalizeCodeInput = (v) =>
  String(v || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'D')
    .toUpperCase()
    .replace(/[\s.]+/g, '_')
    .replace(/[^A-Z0-9_-]/g, '');

export const isValidCode = (c) => /^[A-Z0-9]+(?:_[A-Z0-9-]+)+$/.test(c || '');

export const extractPrefixFromInput = (raw) =>
  normalizeCodeInput(raw).replace(/_\d+$/, '').replace(/^_+|_+$/g, '');

export function computeNextForPrefix(prefix, codeIndex, takenSet = null) {
  const cleanPrefix = extractPrefixFromInput(prefix);
  if (!cleanPrefix) return { prefix: '', nextCode: '', latestCode: null, count: 0 };
  const owners = codeIndex?.codeOwners || {};
  const list = codeIndex?.catalog?.length ? codeIndex.catalog : (codeIndex?.prefixes || []);
  const entry = list.find((p) => p.prefix === cleanPrefix)
    || (codeIndex?.prefixes || []).find((p) => p.prefix === cleanPrefix);
  let max = entry?.max || 0;
  let pad = entry?.pad || 2;
  let latestCode = entry?.latestCode || null;
  const count = entry?.count || 0;

  for (const c of takenSet || []) {
    const m = String(c).match(/^(.+)_(\d+)$/);
    if (m && m[1] === cleanPrefix) {
      const n = Number(m[2]);
      if (n >= max) {
        max = n;
        latestCode = c;
      }
      pad = Math.max(pad, m[2].length);
    }
  }
  let nextNum = max + 1;
  while (true) {
    const cand = `${cleanPrefix}_${String(nextNum).padStart(pad, '0')}`;
    if (!Object.prototype.hasOwnProperty.call(owners, cand) && !(takenSet && takenSet.has(cand))) {
      return { prefix: cleanPrefix, nextCode: cand, latestCode, count };
    }
    nextNum += 1;
  }
}

export function catalogGroupsForGender(codeIndex, gender = 'female', takenSet = null, currentCode = '') {
  const wantGender = gender === 'male' ? 'male' : 'female';
  const catalog = codeIndex?.catalog || [];
  const allPrefixes = codeIndex?.prefixes || [];
  const enrich = (item) => ({ ...item, ...computeNextForPrefix(item.prefix, codeIndex, takenSet) });

  const primary = catalog.filter((c) => c.gender === wantGender).map(enrich);
  const general = catalog.filter((c) => c.gender === 'general').map(enrich);
  const knownSet = new Set([...primary, ...general].map((c) => c.prefix));

  const extraMap = new Map();
  for (const p of allPrefixes) {
    if (p.gender === 'extra' && !knownSet.has(p.prefix)) {
      extraMap.set(p.prefix, enrich(p));
    }
  }
  const curPrefix = extractPrefixFromInput(currentCode || '');
  if (curPrefix && !knownSet.has(curPrefix) && !extraMap.has(curPrefix)) {
    const fromAll = allPrefixes.find((p) => p.prefix === curPrefix);
    extraMap.set(
      curPrefix,
      enrich(fromAll || { prefix: curPrefix, label: curPrefix, category: curPrefix, gender: 'extra' }),
    );
  }
  const extra = [...extraMap.values()];
  return { primary, general, extra, all: [...primary, ...general, ...extra] };
}

export function buildCodeSuggestions(value, codeIndex, gender = 'female', takenSet = null) {
  const groups = catalogGroupsForGender(codeIndex, gender, takenSet, value);
  const rawNorm = normalizeCodeInput(value || '').replace(/^_+|_+$/g, '');
  const typedPrefix = extractPrefixFromInput(value || '');
  const isComplete = isValidCode(rawNorm);

  let ordered = [];
  if (!typedPrefix || isComplete) {
    const current = groups.all.filter((p) => p.prefix === typedPrefix);
    const others = groups.all.filter((p) => p.prefix !== typedPrefix);
    ordered = [...current, ...others];
  } else {
    const exact = groups.all.filter((p) => p.prefix === typedPrefix);
    const starts = groups.all.filter((p) => p.prefix !== typedPrefix && p.prefix.startsWith(typedPrefix));
    const contains = groups.all.filter(
      (p) => p.prefix !== typedPrefix && !p.prefix.startsWith(typedPrefix) && p.prefix.includes(typedPrefix),
    );
    ordered = [...exact, ...starts, ...contains];
    if (typedPrefix.length >= 2 && !exact.length) {
      ordered.unshift({
        prefix: typedPrefix,
        label: 'Tiền tố mới',
        ...computeNextForPrefix(typedPrefix, codeIndex, takenSet),
        isNew: true,
      });
    }
  }
  return ordered.slice(0, 12);
}

/**
 * Ô nhập Mã sản phẩm kèm `<select>` chọn danh mục (chia Nam / Nữ + Chung) tự tính số +1 mới nhất,
 * và dropdown gợi ý tức thì khi gõ tiền tố (vd. gõ `AO_` khi đã có `AO_10` -> gợi ý `AO_11`).
 */
export function SmartProductCodeField({
  value = '',
  onChange,
  onCommit,
  gender = 'female',
  codeIndex = null,
  takenCodes = null,
  initialSavedCode = null,
  assetId = null,
  placeholder = '',
  disabled = false,
  compact = false,
  rightSlot = null,
  dupInBatch = false,
  onFocus,
}) {
  const [open, setOpen] = useState(false);
  const [suggestIdx, setSuggestIdx] = useState(0);
  const lastNavigatedRef = useRef(false);

  const cleanVal = normalizeCodeInput(value || '').replace(/^_+|_+$/g, '');
  const typedPrefix = extractPrefixFromInput(value || '');
  const valid = isValidCode(cleanVal);
  const groups = catalogGroupsForGender(codeIndex, gender, takenCodes, value);
  const suggestions = open ? buildCodeSuggestions(value, codeIndex, gender, takenCodes) : [];
  const quickNext = computeNextForPrefix(typedPrefix || placeholder || 'SP', codeIndex, takenCodes);
  const selectedCategoryPrefix = groups.all.some((g) => g.prefix === typedPrefix) ? typedPrefix : '';

  const owners = codeIndex?.codeOwners || {};
  const isDbAssetConflict = !!(
    cleanVal &&
    valid &&
    cleanVal !== initialSavedCode &&
    owners[cleanVal] &&
    (!assetId || owners[cleanVal] !== assetId)
  );
  const isImportedWarn = !!(
    cleanVal &&
    valid &&
    cleanVal !== initialSavedCode &&
    !isDbAssetConflict &&
    Object.prototype.hasOwnProperty.call(owners, cleanVal)
  );
  const isBad = !!(cleanVal && (!valid || dupInBatch || isDbAssetConflict));

  const pickCode = (nextCode, shouldCommit = true) => {
    if (!nextCode) return;
    onChange?.(nextCode);
    if (shouldCommit) onCommit?.(nextCode);
    setOpen(false);
    setSuggestIdx(0);
    lastNavigatedRef.current = false;
  };

  return (
    <div className={'code-field' + (compact ? ' compact' : '')}>
      <div className="code-cat-row">
        <select
          className="code-cat-select"
          disabled={disabled}
          value={selectedCategoryPrefix}
          onChange={(e) => {
            const p = e.target.value;
            if (!p) return;
            const picked = computeNextForPrefix(p, codeIndex, takenCodes);
            if (picked.nextCode) pickCode(picked.nextCode, true);
          }}
          title={gender === 'male'
            ? 'Chọn danh mục Nam để tự gắn mã +1 mới nhất'
            : 'Chọn danh mục Nữ để tự gắn mã +1 mới nhất'}
        >
          <option value="">-- Chọn danh mục ({gender === 'male' ? 'Nam' : 'Nữ'}) --</option>
          <optgroup label={gender === 'male' ? '👨 Danh mục Nam' : '👩 Danh mục Nữ'}>
            {groups.primary.map((c) => (
              <option key={c.prefix} value={c.prefix}>
                {c.label} ({c.prefix}_) → {c.nextCode}
              </option>
            ))}
          </optgroup>
          <optgroup label="📦 Danh mục chung">
            {groups.general.map((c) => (
              <option key={c.prefix} value={c.prefix}>
                {c.label} ({c.prefix}_) → {c.nextCode}
              </option>
            ))}
          </optgroup>
          {groups.extra.length > 0 && (
            <optgroup label="🏷️ Tiền tố khác trong sổ">
              {groups.extra.map((c) => (
                <option key={c.prefix} value={c.prefix}>
                  {c.label} ({c.prefix}_) → {c.nextCode}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </div>

      <div className="code-row">
        <input
          className={'code-input' + (isBad ? ' bad' : '')}
          value={value || ''}
          placeholder={placeholder || quickNext.nextCode || (gender === 'male' ? 'AOM_01' : 'VAY_01')}
          disabled={disabled}
          autoComplete="off"
          onFocus={(e) => {
            onFocus?.(e);
            setOpen(true);
            setSuggestIdx(0);
            lastNavigatedRef.current = false;
          }}
          onBlur={() => {
            setOpen(false);
            if (onCommit && cleanVal && valid && cleanVal !== (initialSavedCode || '')) {
              onCommit(cleanVal);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && suggestions.length) {
              e.preventDefault();
              setOpen(true);
              lastNavigatedRef.current = true;
              setSuggestIdx((i) => (i + 1) % suggestions.length);
            } else if (e.key === 'ArrowUp' && suggestions.length) {
              e.preventDefault();
              setOpen(true);
              lastNavigatedRef.current = true;
              setSuggestIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
            } else if (e.key === 'Enter') {
              if (open && suggestions.length && (!valid || lastNavigatedRef.current)) {
                e.preventDefault();
                const picked = suggestions[Math.min(suggestIdx, suggestions.length - 1)];
                if (picked?.nextCode) pickCode(picked.nextCode, true);
              } else if (onCommit) {
                e.currentTarget.blur();
              }
            } else if (e.key === 'Tab' && !e.shiftKey && value && !valid && suggestions.length) {
              const picked = suggestions[0];
              if (picked?.nextCode) pickCode(picked.nextCode, true);
            } else if (e.key === 'Escape') {
              setOpen(false);
            }
          }}
          onChange={(e) => {
            onChange?.(normalizeCodeInput(e.target.value));
            setOpen(true);
            setSuggestIdx(0);
            lastNavigatedRef.current = false;
          }}
          title="Chọn danh mục ở trên hoặc gõ tiền tố (vd. AO_) rồi nhấn Tab/Enter để tự gắn số +1"
        />
        {rightSlot}
      </div>

      {open && suggestions.length > 0 && (
        <div className="code-suggest-menu" role="listbox" aria-label="Gợi ý mã sản phẩm tiếp theo">
          {suggestions.map((sg, si) => (
            <button
              key={sg.prefix}
              type="button"
              className={'code-suggest-item' + (si === Math.min(suggestIdx, suggestions.length - 1) ? ' active' : '')}
              onMouseDown={(e) => {
                e.preventDefault();
                pickCode(sg.nextCode, true);
              }}
            >
              <span>
                <span className="code-suggest-code">{sg.nextCode}</span>
                {sg.label && sg.label !== sg.prefix && (
                  <span className="code-suggest-cat"> · {sg.label}</span>
                )}
              </span>
              <span className="code-suggest-meta">
                {sg.latestCode ? `sau ${sg.latestCode}` : sg.isNew ? 'tiền tố mới · từ 01' : 'chưa có · từ 01'}
              </span>
            </button>
          ))}
        </div>
      )}

      {isBad && (
        <div className="stack" style={{ gap: 2 }}>
          <span className="err small">
            {dupInBatch
              ? 'Mã trùng với sản phẩm khác trong bảng'
              : isDbAssetConflict
                ? `Mã ${cleanVal} đã thuộc ảnh khác trong sổ mã`
                : 'Cần dạng LOAI_SO, vd. AO_01 (hoặc chọn danh mục ở trên)'}
          </span>
          {quickNext.nextCode && (
            <div>
              <button
                type="button"
                className="code-quick-btn"
                onMouseDown={(e) => {
                  e.preventDefault();
                  pickCode(quickNext.nextCode, true);
                }}
              >
                → Dùng {quickNext.nextCode}
                {quickNext.latestCode ? ` (sau ${quickNext.latestCode})` : ''}
              </button>
            </div>
          )}
        </div>
      )}

      {isImportedWarn && quickNext.nextCode && (
        <div className="stack" style={{ gap: 2 }}>
          <span className="warn-text">Mã {cleanVal} đã có trong sổ mã nhập vào</span>
          <div>
            <button
              type="button"
              className="code-quick-btn"
              onMouseDown={(e) => {
                e.preventDefault();
                pickCode(quickNext.nextCode, true);
              }}
            >
              → Dùng {quickNext.nextCode}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
