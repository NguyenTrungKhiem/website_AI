import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';

/**
 * Bảng tải trực tiếp ảnh ngoài (tạo từ ChatGPT / Midjourney / Canva / máy tính) không cần qua Google Flow.
 * Tải xong tạo bộ ảnh tức thì (0s) và tự mở ngay bảng "🏷️ Mã & sản phẩm" để gắn mã +1, lấy thông tin Shopee & xuất Excel 6 cột.
 */
export default function ExternalImagesPanel({ gender = 'female', state, refresh, onCreated }) {
  const isMale = gender === 'male';
  const [name, setName] = useState('');
  const [items, setItems] = useState([]); // [{ id, file, url, name }]
  const [defaultNoCode, setDefaultNoCode] = useState(true);
  const [linkedProductAssetId, setLinkedProductAssetId] = useState('');
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef(null);

  // Giải phóng blob URL khi unmount
  const urlsRef = useRef([]);
  useEffect(() => () => {
    for (const u of urlsRef.current) {
      try { URL.revokeObjectURL(u); } catch {}
    }
  }, []);

  // Danh sách sản phẩm đã có sẵn trong kho (có tên hoặc metadata Shopee) để người dùng có thể gắn chung cho cả bộ ảnh nếu muốn
  const libraryProducts = useMemo(() => {
    return (state?.assets || [])
      .filter((a) => a.kind === 'product' && !a.isBackView && !a.externalImport && !a.staging)
      .slice(0, 80);
  }, [state?.assets]);

  const addFiles = (fileList) => {
    const arr = Array.from(fileList || []).filter((f) => /^image\/(png|jpeg|jpg|webp)$/i.test(f.type) || /\.(png|jpe?g|webp)$/i.test(f.name || ''));
    if (!arr.length) return;
    setError('');
    setItems((prev) => {
      const next = [...prev];
      for (const f of arr) {
        if (next.length >= 50) break;
        const url = URL.createObjectURL(f);
        urlsRef.current.push(url);
        next.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          file: f,
          url,
          name: f.name || 'image.png',
        });
      }
      return next;
    });
  };

  const removeItem = (id) => {
    setItems((prev) => {
      const target = prev.find((x) => x.id === id);
      if (target?.url) {
        try { URL.revokeObjectURL(target.url); } catch {}
      }
      return prev.filter((x) => x.id !== id);
    });
  };

  const moveItem = (idx, delta) => {
    setItems((prev) => {
      const target = idx + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });
  };

  const clearAll = () => {
    for (const it of items) {
      try { URL.revokeObjectURL(it.url); } catch {}
    }
    setItems([]);
  };

  const submit = async () => {
    if (!items.length || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await api.createExternalImagesRun({
        files: items.map((x) => x.file),
        gender,
        name: name.trim(),
        linkedProductAssetId: linkedProductAssetId || '',
        defaultNoCode,
      });
      clearAll();
      setName('');
      setLinkedProductAssetId('');
      await refresh();
      if (res?.runId && onCreated) onCreated(res.runId);
    } catch (e) {
      setError(e.message || 'Tạo bộ ảnh thất bại');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card stack" style={{ gap: 12 }}>
      <div className="row between" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <div>
          <b>📤 Tải ảnh từ máy tính / ChatGPT ({isMale ? 'Kho Nam' : 'Kho Nữ'} · Không qua Google Flow)</b>
          <div className="muted small">
            Chọn hoặc kéo thả 1–50 ảnh PNG/JPG/WebP vừa tạo từ ChatGPT (hoặc nguồn ngoài) → tự tạo bộ ảnh ngay trong 0 giây và mở thẳng bảng <b>🏷️ Mã &amp; sản phẩm</b> để gắn mã +1, điền giá/hoa hồng/link Shopee &amp; xuất Excel 6 cột.
          </div>
        </div>
      </div>

      <div className="grid2" style={{ gap: 10 }}>
        <label className="stack" style={{ gap: 4 }}>
          <span className="small"><b>Tên bộ ảnh / Concept</b> <span className="muted">(tuỳ chọn — dùng đặt tên thư mục ảnh đăng)</span></span>
          <input
            value={name}
            placeholder={isMale ? 'VD: BST Áo Sơ Mi Nam ChatGPT Tết 2027' : 'VD: BST Sườn Xám ChatGPT Tết 2027'}
            maxLength={120}
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        <label className="stack" style={{ gap: 4 }}>
          <span className="small"><b>Liên kết sản phẩm có sẵn</b> <span className="muted">(tuỳ chọn — bỏ trống nếu mỗi ảnh là 1 SP khác nhau)</span></span>
          <select value={linkedProductAssetId} onChange={(e) => setLinkedProductAssetId(e.target.value)}>
            <option value="">— Mỗi ảnh là 1 sản phẩm riêng (điền trong bảng Mã &amp; SP) —</option>
            {libraryProducts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.productCode ? `[${a.productCode}] ` : ''}{a.product?.title || a.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Khu vực kéo thả / chọn nhiều ảnh */}
      <div
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
        }}
        onClick={() => !busy && inputRef.current?.click()}
        style={{
          border: `2px dashed ${dragging ? '#3b82f6' : 'var(--line)'}`,
          background: dragging ? 'rgba(59,130,246,0.10)' : 'var(--panel2)',
          borderRadius: 10,
          padding: items.length ? '12px 14px' : '26px 16px',
          textAlign: 'center',
          cursor: busy ? 'wait' : 'pointer',
          transition: 'border-color 0.15s, background 0.15s',
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          hidden
          disabled={busy}
          onChange={(e) => {
            if (e.target.files?.length) addFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <div style={{ fontSize: items.length ? 14 : 16, fontWeight: 600 }}>
          {items.length ? `+ Chọn thêm hoặc kéo thả thêm ảnh vào đây (đang có ${items.length} ảnh)` : '🖼️ Kéo thả nhiều ảnh ChatGPT vào đây hoặc bấm để chọn từ máy tính'}
        </div>
        <div className="muted small" style={{ marginTop: 4 }}>
          Hỗ trợ PNG, JPG, WebP · Tối đa 50 ảnh / bộ · Giữ nguyên độ phân giải gốc
        </div>
      </div>

      {items.length > 0 && (
        <div className="stack" style={{ gap: 8 }}>
          <div className="row between" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <small className="muted">Thứ tự ảnh sẽ là thứ tự dòng trong file Excel và thứ tự slide 01..{String(items.length).padStart(2, '0')} trong thư mục đăng:</small>
            <button type="button" className="small-btn" disabled={busy} onClick={clearAll}>🗑️ Xoá danh sách chọn</button>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(116px, 1fr))',
              gap: 8,
            }}
          >
            {items.map((it, idx) => (
              <div
                key={it.id}
                className="stack"
                style={{
                  background: 'var(--panel2)',
                  border: '1px solid var(--line)',
                  borderRadius: 8,
                  padding: 6,
                  gap: 4,
                }}
              >
                <div style={{ position: 'relative', width: '100%', aspectRatio: '3 / 4', overflow: 'hidden', borderRadius: 6, background: '#0e1015' }}>
                  <img src={it.url} alt={it.name} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                  <span style={{ position: 'absolute', top: 4, left: 4, background: 'rgba(0,0,0,0.72)', color: '#fff', fontSize: 11, fontWeight: 700, padding: '1px 6px', borderRadius: 4 }}>
                    #{idx + 1}
                  </span>
                </div>
                <small className="ellipsis" title={it.name} style={{ fontSize: 11 }}>{it.name}</small>
                <div className="row between" style={{ gap: 4 }}>
                  <div className="row" style={{ gap: 2 }}>
                    <button type="button" className="small-btn" style={{ padding: '1px 5px' }} disabled={idx === 0 || busy} onClick={() => moveItem(idx, -1)} title="Đẩy lên trước">◀</button>
                    <button type="button" className="small-btn" style={{ padding: '1px 5px' }} disabled={idx === items.length - 1 || busy} onClick={() => moveItem(idx, 1)} title="Đẩy ra sau">▶</button>
                  </div>
                  <button type="button" className="small-btn" style={{ padding: '1px 6px' }} disabled={busy} onClick={() => removeItem(it.id)} title="Bỏ ảnh này">×</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="row between" style={{ flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <label className="check small" title="Để nguyên ảnh gốc ChatGPT sạch chữ khi xuất Excel / thư mục đăng (vẫn bật lại Font chữ được bất cứ lúc nào trong bảng Mã & sản phẩm)">
          <input type="checkbox" checked={defaultNoCode} onChange={(e) => setDefaultNoCode(e.target.checked)} />
          <span>Mặc định <b>🚫 Không in mã lên ảnh</b> (giữ nguyên ảnh gốc sạch chữ)</span>
        </label>

        <button
          type="button"
          className="primary big"
          disabled={busy || !items.length}
          onClick={submit}
        >
          {busy ? '⏳ Đang nạp ảnh…' : `✨ Tạo bộ ảnh & mở bảng Mã / Excel (${items.length} ảnh)`}
        </button>
      </div>

      {error && <div className="err">{error}</div>}
    </div>
  );
}
