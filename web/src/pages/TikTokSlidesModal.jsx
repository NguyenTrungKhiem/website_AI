// Hộp thoại Đăng / Lên lịch bài TikTok Photo Mode Carousel (mặc định 5 slide / bài) qua Zernio API.
// Cho phép chọn gửi vào Nháp TikTok (Draft — lên app chọn nhạc trend + gắn giỏ hàng Affiliate trong 5s)
// hoặc Đăng thẳng / Hẹn giờ rải đều tự động nhiều bài liên tiếp (tự gắn auto_add_music: true).
import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAction } from '../components.jsx';
import {
  CAPTION_CATEGORIES,
  DEFAULT_TIKTOK_HASHTAGS,
  buildSlidePostCopy,
  composeSlideCaption,
  formatTemplateText,
} from '../tiktokCaptions.js';

const HASHTAG_STORAGE_KEY = 'wv_tiktok_slide_hashtags';

function toLocalISO(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function TikTokSlidesModal({ run: r, packs = [], state, refresh, onClose, onOpenProducts = null }) {
  const { busy, error, run, setError } = useAction();
  const gender = (r?.workflow === 'anh-model-nam' || r?.workflow === 'fb-concept-nam' || r?.workflow === 'anh-ngoai-nam') ? 'male' : 'female';
  const assets = state?.assets || [];
  const [commonHashtags, setCommonHashtags] = useState(() => {
    try { return localStorage.getItem(HASHTAG_STORAGE_KEY) || DEFAULT_TIKTOK_HASHTAGS; } catch { return DEFAULT_TIKTOK_HASHTAGS; }
  });
  const [initialCopies] = useState(() =>
    packs.map((p, i) => buildSlidePostCopy(p, { packIndex: i, hashtags: commonHashtags, assets, gender })),
  );
  const [accounts, setAccounts] = useState([]);
  const [loadingAcc, setLoadingAcc] = useState(false);
  const [selectedAccIds, setSelectedAccIds] = useState([]);
  const [selectedPackIdx, setSelectedPackIdx] = useState(() => packs.filter((p) => p.length >= 2).map((_, i) => i));
  const [packMeta, setPackMeta] = useState(() =>
    Object.fromEntries(initialCopies.map((c, i) => [i, { categoryId: c.categoryId, templateIndex: c.templateIndex }])),
  );
  const [captions, setCaptions] = useState(() => Object.fromEntries(initialCopies.map((c, i) => [i, c.caption])));
  const [titles, setTitles] = useState(() => Object.fromEntries(initialCopies.map((c, i) => [i, c.title])));
  const [useCoded, setUseCoded] = useState(true);
  const [postMode, setPostMode] = useState('draft'); // 'draft' | 'direct'
  const [autoAddMusic, setAutoAddMusic] = useState(true);
  const [scheduleMode, setScheduleMode] = useState('now'); // 'now' | 'schedule'
  const [startAt, setStartAt] = useState(() => toLocalISO(new Date(Date.now() + 60 * 60 * 1000)));
  const [gapHours, setGapHours] = useState(4);
  const [doneCount, setDoneCount] = useState(null);

  const saveCommonHashtags = (next) => {
    setCommonHashtags(next);
    try { localStorage.setItem(HASHTAG_STORAGE_KEY, next); } catch {}
  };

  const applyTemplate = (packIdx, { categoryId, templateIndex, hashtagsOverride } = {}) => {
    const copy = buildSlidePostCopy(packs[packIdx] || [], {
      packIndex: packIdx,
      categoryId,
      templateIndex,
      hashtags: hashtagsOverride ?? commonHashtags,
      assets,
      gender,
    });
    setPackMeta((m) => ({ ...m, [packIdx]: { categoryId: copy.categoryId, templateIndex: copy.templateIndex } }));
    setTitles((t) => ({ ...t, [packIdx]: copy.title }));
    setCaptions((c) => ({ ...c, [packIdx]: copy.caption }));
  };

  const applyHashtagsToAll = (nextTags) => {
    saveCommonHashtags(nextTags);
    setCaptions((prev) => {
      const next = { ...prev };
      packs.forEach((p, i) => {
        next[i] = composeSlideCaption(p, { title: titles[i] || '', hashtags: nextTags });
      });
      return next;
    });
  };

  const hasZernioKey = !!state.settings?.zernioApiKey?.trim();

  useEffect(() => {
    if (!hasZernioKey) return;
    setLoadingAcc(true);
    api.zernioAccounts()
      .then((res) => {
        const list = res.accounts || [];
        const tiktokFirst = list.filter((a) => String(a.platform || '').toLowerCase().includes('tiktok'));
        const shown = tiktokFirst.length ? tiktokFirst : list;
        setAccounts(shown);
        setSelectedAccIds(tiktokFirst.length ? tiktokFirst.map((a) => a._id || a.id || a.accountId) : []);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoadingAcc(false));
  }, [hasZernioKey]);

  const togglePack = (i) => {
    setSelectedPackIdx((cur) => (cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i].sort((a, b) => a - b)));
  };

  const toggleAcc = (id) => {
    setSelectedAccIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  };

  const submit = () =>
    run(async () => {
      if (!hasZernioKey) throw new Error('Chưa nhập Zernio API Key trong Cài đặt');
      const targetAccs = accounts.filter((a) => selectedAccIds.includes(a._id || a.id || a.accountId));
      if (!targetAccs.length) throw new Error('Chọn ít nhất 1 tài khoản Zernio');
      if (!selectedPackIdx.length) throw new Error('Chọn ít nhất 1 bài có từ 2 ảnh trở lên');

      let baseTime = null;
      if (scheduleMode === 'schedule') {
        const d = new Date(startAt);
        if (isNaN(d.getTime()) || d.getTime() <= Date.now() + 60_000) {
          throw new Error('Thời gian hẹn giờ đầu tiên phải cách hiện tại ít nhất 2 phút');
        }
        baseTime = d.getTime();
      }

      const posts = selectedPackIdx.map((pi, order) => {
        const pack = packs[pi];
        const scheduledFor = baseTime ? new Date(baseTime + order * Math.max(0, Number(gapHours) || 0) * 3600_000).toISOString() : null;
        return {
          outputKeys: pack.map((o) => o.key),
          caption: captions[pi] || '',
          title: titles[pi] || '',
          scheduledFor,
        };
      });

      const res = await api.publishTiktokSlides(r.id, {
        posts,
        useCoded,
        zernioAccounts: targetAccs.map((a) => ({
          platform: a.platform,
          accountId: a._id || a.id || a.accountId,
          username: a.username || a.name || '',
        })),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Ho_Chi_Minh',
        tiktokSettings: {
          draft: postMode === 'draft',
          autoAddMusic,
        },
      });
      setDoneCount(Array.isArray(res) ? res.length : posts.length);
      await refresh();
    });

  return (
    <div className="lightbox" onClick={onClose}>
      <div className="products-sheet" style={{ width: 'min(920px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <button type="button" className="lightbox-close" onClick={onClose} title="Đóng">×</button>
        <h2>🎞️ Đăng / Lên lịch TikTok Photo Mode (Slide ảnh)</h2>
        <small className="muted">
          Tự động chuyển sang JPG chuẩn TikTok và đăng dưới dạng bài trượt nhiều ảnh (<code>media_type: "photo"</code>).
          Mỗi bài cần từ 2–35 ảnh.
        </small>

        {!hasZernioKey && (
          <div className="alert warn small">
            Chưa có <b>Zernio API Key</b> trong Cài đặt. Bạn vẫn có thể dùng nút <b>📦 Tải ZIP</b> để tải về đăng thủ công.
          </div>
        )}

        <div className="card stack">
          <b>1. Tài khoản Zernio nhận bài</b>
          {loadingAcc ? <small className="muted">Đang tải danh sách tài khoản…</small> : accounts.length === 0 ? (
            <small className="muted">Chưa có tài khoản nào trên Zernio.</small>
          ) : (
            <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
              {accounts.map((a) => {
                const aid = a._id || a.id || a.accountId;
                const on = selectedAccIds.includes(aid);
                return (
                  <label key={aid} className={'check small mo-acc-pill' + (on ? ' on' : '')}>
                    <input type="checkbox" checked={on} onChange={() => toggleAcc(aid)} />
                    <span>{a.platform} · <b>{a.username || a.name || aid}</b></span>
                  </label>
                );
              })}
            </div>
          )}

          <div className="row" style={{ gap: 16, flexWrap: 'wrap', marginTop: 4 }}>
            <label className="check small">
              <input type="checkbox" checked={useCoded} onChange={(e) => setUseCoded(e.target.checked)} />
              Ưu tiên dùng ảnh <b>đã in mã sản phẩm & logo</b> (thiếu thì dùng ảnh gốc)
            </label>
            <label className="check small">
              <input type="checkbox" checked={autoAddMusic} onChange={(e) => setAutoAddMusic(e.target.checked)} />
              🎵 Bật TikTok tự ghép nhạc xu hướng (<code>auto_add_music</code>)
            </label>
          </div>

          {(() => {
            const allSlides = packs.flat();
            const totalSlides = allSlides.length;
            const logoReadyCount = allSlides.filter((o) => o.codedUrl && !o.codedStale && o.codedHasLogo).length;
            const staleCount = allSlides.filter((o) => o.codedStale).length;
            if (!totalSlides) return null;
            if (useCoded && logoReadyCount === totalSlides && !staleCount) {
              return (
                <div className="merge-note ok">
                  ✓ Đã chèn logo thương hiệu che logo Gemini ở góc phải dưới trên cả {logoReadyCount}/{totalSlides} slide.
                </div>
              );
            }
            return (
              <div className="merge-note warn row between" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <span>
                  {!useCoded
                    ? '⚠ Đang tắt "Ưu tiên dùng ảnh đã in mã & logo" — slide sẽ dùng ảnh gốc chưa gắn logo.'
                    : staleCount > 0
                      ? '⚠ Logo hoặc mã sản phẩm vừa thay đổi nhưng chưa in lại bản mới.'
                      : logoReadyCount > 0
                        ? `⚠ Mới có ${logoReadyCount}/${totalSlides} slide được gắn logo che logo Gemini góc phải dưới.`
                        : '⚠ Các slide hiện chưa gắn logo thương hiệu che logo Gemini ở góc phải dưới.'}
                </span>
                {onOpenProducts && (
                  <button
                    type="button"
                    className="small-btn primary-outline"
                    onClick={() => { onClose(); onOpenProducts(); }}
                  >
                    🏷️ Mở Mã & sản phẩm để gắn logo
                  </button>
                )}
              </div>
            );
          })()}

          <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
            <label className="check small">
              <input type="radio" name="ttSlideMode" checked={postMode === 'draft'} onChange={() => setPostMode('draft')} />
              <b>📥 Gửi vào Nháp TikTok (Draft — khuyên dùng để tự chọn nhạc trend & ghim giỏ hàng)</b>
            </label>
            <label className="check small">
              <input type="radio" name="ttSlideMode" checked={postMode === 'direct'} onChange={() => setPostMode('direct')} />
              <b>🌐 Đăng công khai trực tiếp</b>
            </label>
          </div>

          <div className="row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <label className="check small">
              <input type="radio" name="ttSchedMode" checked={scheduleMode === 'now'} onChange={() => setScheduleMode('now')} />
              Gửi ngay bây giờ
            </label>
            <label className="check small">
              <input type="radio" name="ttSchedMode" checked={scheduleMode === 'schedule'} onChange={() => setScheduleMode('schedule')} />
              ⏰ Hẹn giờ rải đều
            </label>
            {scheduleMode === 'schedule' && (
              <>
                <input type="datetime-local" value={startAt} onChange={(e) => setStartAt(e.target.value)} />
                <label className="row small" style={{ gap: 6, alignItems: 'center' }}>
                  <span>Cách nhau:</span>
                  <input type="number" min={0} max={72} style={{ width: 64 }} value={gapHours} onChange={(e) => setGapHours(e.target.value)} />
                  <span>giờ/bài</span>
                </label>
              </>
            )}
          </div>
        </div>

        <div className="stack" style={{ gap: 8 }}>
          <b>2. Chọn bài &amp; chỉnh Caption ({selectedPackIdx.length}/{packs.length} bài được chọn)</b>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="small muted">Hashtag chung:</span>
            <input
              style={{ flex: '1 1 280px', minWidth: 200 }}
              value={commonHashtags}
              onChange={(e) => saveCommonHashtags(e.target.value)}
              placeholder={DEFAULT_TIKTOK_HASHTAGS}
            />
            <button
              type="button"
              className="small-btn"
              onClick={() => applyHashtagsToAll(commonHashtags)}
              title="Cập nhật hashtag chung vào caption của tất cả bài"
            >
              ↻ Áp dụng cho tất cả bài
            </button>
            {commonHashtags !== DEFAULT_TIKTOK_HASHTAGS && (
              <button
                type="button"
                className="small-btn"
                onClick={() => applyHashtagsToAll(DEFAULT_TIKTOK_HASHTAGS)}
                title="Khôi phục bộ hashtag mặc định"
              >
                Mặc định
              </button>
            )}
          </div>
          {packs.map((pack, i) => {
            const tooShort = pack.length < 2;
            const checked = !tooShort && selectedPackIdx.includes(i);
            const meta = packMeta[i] || { categoryId: 'general', templateIndex: 0 };
            const cat = CAPTION_CATEGORIES.find((c) => c.id === meta.categoryId) || CAPTION_CATEGORIES[CAPTION_CATEGORIES.length - 1];
            return (
              <div key={i} className="card stack" style={{ padding: 10 }}>
                <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <label className="check">
                    <input type="checkbox" disabled={tooShort} checked={checked} onChange={() => togglePack(i)} />
                    <b>Bài {i + 1} ({pack.length} slide)</b>
                    {tooShort && <span className="warn-text">Cần ít nhất 2 ảnh để tạo TikTok Carousel</span>}
                  </label>
                  <div className="row gap-xs">
                    {pack.map((o, s) => (
                      <img key={o.key} className="mini-thumb" src={(useCoded && o.codedUrl) || o.outputUrl} alt="" title={`Slide ${s + 1}: ${o.code || o.label}`} />
                    ))}
                  </div>
                </div>
                {checked && (
                  <div className="stack" style={{ gap: 6 }}>
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                      <span className="small muted">🏷️ Loại SP:</span>
                      <select
                        style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
                        value={meta.categoryId}
                        onChange={(e) => applyTemplate(i, { categoryId: e.target.value, templateIndex: i })}
                      >
                        {CAPTION_CATEGORIES.map((c) => (
                          <option key={c.id} value={c.id}>{c.label}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="small-btn"
                        onClick={() => applyTemplate(i, { categoryId: meta.categoryId, templateIndex: meta.templateIndex + 1 })}
                        title="Đổi sang mẫu tiêu đề khác cùng loại sản phẩm"
                      >
                        🎲 Đổi mẫu khác
                      </button>
                      {cat.templates.map((tpl, ti) => (
                        <button
                          key={ti}
                          type="button"
                          className={'small-btn' + (meta.templateIndex === ti ? ' primary-outline' : '')}
                          style={meta.templateIndex === ti ? { fontWeight: 700, background: 'rgba(108, 140, 255, 0.16)' } : undefined}
                          title={formatTemplateText(tpl, { count: pack.length })}
                          onClick={() => applyTemplate(i, { categoryId: meta.categoryId, templateIndex: ti })}
                        >
                          Mẫu {ti + 1}
                        </button>
                      ))}
                    </div>
                    <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                      <input
                        style={{ flex: 1 }}
                        value={titles[i] || ''}
                        onChange={(e) => setTitles((t) => ({ ...t, [i]: e.target.value }))}
                        placeholder="Tiêu đề ngắn (~60 ký tự)..."
                      />
                      <span className="small muted" style={{ whiteSpace: 'nowrap' }}>{(titles[i] || '').length} ký tự</span>
                    </div>
                    <textarea
                      rows={3}
                      value={captions[i] || ''}
                      onChange={(e) => setCaptions((c) => ({ ...c, [i]: e.target.value }))}
                      placeholder="Caption + mã sản phẩm + hashtag TikTok..."
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {doneCount != null && (
          <div className="merge-note ok">
            ✓ Đã đưa {doneCount} bài TikTok Photo Carousel vào hàng đợi Zernio! Xem tiến trình chi tiết ở mục <b>Đăng video</b>.
          </div>
        )}
        {error && <div className="err">{error}</div>}

        <div className="row">
          <button type="button" className="primary" disabled={busy || !hasZernioKey || !selectedPackIdx.length} onClick={submit}>
            {busy ? '⏳ Đang gửi lên Zernio…' : scheduleMode === 'schedule' ? `⏰ Lên lịch ${selectedPackIdx.length} bài TikTok Slide` : `🚀 Gửi ${selectedPackIdx.length} bài TikTok Slide`}
          </button>
          <span className="grow" />
          <button type="button" onClick={onClose}>Đóng</button>
        </div>
      </div>
    </div>
  );
}
