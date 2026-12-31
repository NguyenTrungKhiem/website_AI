// Kho Chuyển Động Video Mẫu (TikTok & Facebook) tách biệt theo Nữ / Nam.
// Hiển thị video gốc chuyển động thật ngay trên thẻ; phân tích 100% qua Chrome Extension ChatGPT Helper (0% Cloudflare).
import React, { useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { useAction } from '../components.jsx';

const PLATFORM_META = {
  tiktok: { label: 'TikTok', icon: '🎵', cls: 'tiktok' },
  facebook: { label: 'Facebook', icon: '📘', cls: 'facebook' },
  upload: { label: 'MP4', icon: '📁', cls: 'upload' },
};

function MotionCard({ motion, selected, videoEngine = 'flow', onSelect, onOpen, onToggleFav, onDelete }) {
  const videoRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [cmCopied, setCmCopied] = useState(false);
  const pm = PLATFORM_META[motion.platform] || PLATFORM_META.upload;
  const ready = motion.analysisStatus === 'done';
  const flowPlan = motion.recommendedOptions?.splitPlan || [];
  const musePlan = motion.recommendedOptions?.museSplitPlan || flowPlan;
  const useMuseBadge = videoEngine === 'muse' || Boolean(motion.musePro);
  const activePlan = useMuseBadge ? musePlan : flowPlan;
  const splitBadge = activePlan.length > 1
    ? `✂ ${useMuseBadge ? 'Muse ' : ''}${activePlan.length} đoạn (${activePlan.map((p) => p.duration).join(' + ')})`
    : null;
  const splitTooltip = [
    musePlan.length ? `Muse AI (≤12s): ${musePlan.map((p, i) => `P${i + 1} ${p.duration}/${p.beatCount} nhịp`).join(' + ')}` : '',
    flowPlan.length ? `Flow (≤10s): ${flowPlan.map((p, i) => `P${i + 1} ${p.duration}/${p.beatCount} nhịp`).join(' + ')}` : '',
  ].filter(Boolean).join('\n');
  const copyCm = (e) => {
    e.stopPropagation();
    navigator.clipboard?.writeText(`/cm ${motion.id}`).then(() => {
      setCmCopied(true);
      setTimeout(() => setCmCopied(false), 1800);
    }).catch(() => {});
  };

  const startPlay = () => {
    const v = videoRef.current;
    if (!v) return;
    v.play().then(() => setPlaying(true)).catch(() => {});
  };
  const stopPlay = () => {
    const v = videoRef.current;
    if (!v) return;
    v.pause();
    setPlaying(false);
  };
  const togglePlay = (e) => {
    e.stopPropagation();
    if (playing) stopPlay();
    else startPlay();
  };

  return (
    <div className={`motion-card ${selected ? 'selected' : ''}`}>
      <div
        className="motion-video-box"
        onMouseEnter={startPlay}
        onMouseLeave={stopPlay}
        onClick={onOpen}
        title="Di chuột để xem chuyển động · Bấm để xem chi tiết & sửa"
      >
        {motion.videoUrl ? (
          <video
            ref={videoRef}
            src={motion.videoUrl}
            poster={motion.posterUrl || undefined}
            muted
            loop
            playsInline
            preload="metadata"
          />
        ) : motion.posterUrl ? (
          <img src={motion.posterUrl} alt={motion.title} />
        ) : (
          <div className="motion-video-empty">Chưa có video</div>
        )}
        <div className="motion-badges-top">
          <span className={`motion-badge platform ${pm.cls}`}>{pm.icon} {pm.label}</span>
          <span className="motion-badge dur">{Number(motion.durationSec || 0).toFixed(1)}s</span>
        </div>
        <div className="motion-badges-bottom">
          {ready ? (
            <span className="motion-badge ok">✓ Sẵn sàng</span>
          ) : motion.analysisStatus === 'antigravity:pending' ? (
            <span className="motion-badge" style={{ background: 'rgba(168,85,247,0.88)', color: '#fff' }}>✨ Chờ Antigravity</span>
          ) : (
            <span className="motion-badge pending">⏳ Chờ Extension</span>
          )}
          {motion.hasCleanedBg && <span className="motion-badge clean">✨ Nền sạch</span>}
        </div>
        <button
          type="button"
          className="motion-play-btn"
          onClick={togglePlay}
          title={playing ? 'Tạm dừng' : 'Phát xem chuyển động'}
        >
          {playing ? '⏸' : '▶'}
        </button>
      </div>

      <div className="motion-card-body">
        <div className="motion-card-title-row">
          <b className="motion-card-title" title={motion.title}>{motion.title}</b>
          <button
            type="button"
            className={`motion-fav-btn ${motion.favorite ? 'on' : ''}`}
            onClick={(e) => { e.stopPropagation(); onToggleFav(motion); }}
            title="Yêu thích"
          >
            {motion.favorite ? '★' : '☆'}
          </button>
        </div>

        <p className="motion-summary">
          {ready
            ? (motion.summaryVi || `${(motion.beats || []).length} mốc chuyển động`)
            : motion.analysisStatus === 'antigravity:pending'
              ? `Gõ "/cm ${motion.id}" vào khung chat Antigravity để phân tích trực tiếp chuẩn Muse Pro (0% ChatGPT).`
              : 'Đã cắt Contact Sheet có mốc giây — mở chatgpt.com để Extension ChatGPT Helper phân tích.'}
        </p>

        <div className="motion-meta-row">
          {(motion.cleanedBgUrl || motion.rawBgUrl) && (
            <img
              className="motion-bg-mini"
              src={motion.cleanedBgUrl || motion.rawBgUrl}
              alt="Bối cảnh gốc"
              title={motion.hasCleanedBg ? 'Bối cảnh sạch đã cache (0s)' : `Bối cảnh cắt tại ${motion.rawBgSec ?? motion.bestBackgroundSec ?? 0}s`}
            />
          )}
          <div className="motion-tags">
            {motion.vibe && <span className="motion-chip">{motion.vibe}</span>}
            {motion.settingType && <span className="motion-chip">{motion.settingType}</span>}
            <span className="motion-chip">{motion.recommendedDurationSec || 10}s</span>
            {splitBadge && (
              <span
                className="motion-chip"
                title={splitTooltip}
                style={{ background: 'rgba(14,165,233,0.18)', borderColor: 'rgba(14,165,233,0.45)' }}
              >
                {splitBadge}
              </span>
            )}
            {motion.musePro ? (
              <span className="motion-chip" style={{ background: 'rgba(168,85,247,0.22)', borderColor: 'rgba(168,85,247,0.55)' }}>✨ Antigravity · Muse Pro</span>
            ) : motion.refinedBy === 'Antigravity' ? (
              <span className="motion-chip" style={{ background: 'rgba(234,179,8,0.18)', borderColor: 'rgba(234,179,8,0.45)' }}>✨ Antigravity ✓</span>
            ) : null}
            {motion.recommendedOptions?.introBaseOutfit ? (
              <span className="motion-chip" style={{ background: 'rgba(168,85,247,0.2)', borderColor: 'rgba(168,85,247,0.45)' }}>🪄 Biến hình</span>
            ) : (
              <span className="motion-chip" style={{ background: 'rgba(34,197,94,0.16)', borderColor: 'rgba(34,197,94,0.4)' }}>👗 Mặc sẵn 0s</span>
            )}
            {motion.recommendedOptions?.startsFromBack && <span className="motion-chip">🔄 Mở quay lưng</span>}
            {motion.hasBackView && <span className="motion-chip">Có quay lưng</span>}
            {motion.hasBag && <span className="motion-chip">Có túi</span>}
          </div>
        </div>

        <div className="motion-card-actions">
          <button
            type="button"
            className={selected ? 'small-btn primary-on' : 'small-btn primary-outline'}
            disabled={!ready}
            onClick={() => onSelect(motion)}
            title={ready ? 'Dùng chuyển động này (tự lấy bối cảnh từ video mẫu)' : 'Chờ Extension ChatGPT phân tích xong rồi chọn'}
          >
            {selected ? '✓ Đang chọn' : '✓ Chọn chuyển động này'}
          </button>
          <button type="button" className="small-btn" onClick={onOpen} title="Xem full video, timeline & bối cảnh">
            👁 Xem / Sửa
          </button>
          <button type="button" className="small-btn" onClick={copyCm} title="Copy lệnh gọi Antigravity tối ưu prompt (/cm)">
            {cmCopied ? '✓ /cm' : '✨ /cm'}
          </button>
          <button
            type="button"
            className="small-btn danger-ghost"
            onClick={() => {
              if (window.confirm(`Xoá chuyển động "${motion.title}" khỏi kho?`)) onDelete(motion);
            }}
            title="Xoá khỏi kho"
          >
            🗑
          </button>
        </div>
      </div>
    </div>
  );
}

function MotionDetailModal({ motion, onClose, refresh }) {
  const { busy, error, run, setError } = useAction();
  const [title, setTitle] = useState(motion.title || '');
  const [summaryVi, setSummaryVi] = useState(motion.summaryVi || '');
  const [hasBackView, setHasBackView] = useState(Boolean(motion.hasBackView));
  const [hasBag, setHasBag] = useState(Boolean(motion.hasBag));
  const [introBaseOutfit, setIntroBaseOutfit] = useState(Boolean(motion.recommendedOptions?.introBaseOutfit ?? motion.introBaseOutfit));
  const [holdProductIntro, setHoldProductIntro] = useState(Boolean(motion.recommendedOptions?.holdProductIntro ?? motion.holdProductIntro));
  const [startsFromBack, setStartsFromBack] = useState(Boolean(motion.recommendedOptions?.startsFromBack ?? motion.startsFromBack));
  const [recDur, setRecDur] = useState(motion.recommendedDurationSec || 10);
  const [bgSec, setBgSec] = useState(String(motion.rawBgSec ?? motion.bestBackgroundSec ?? 1.0));
  const [manualJson, setManualJson] = useState('');
  const [showManual, setShowManual] = useState(motion.analysisStatus === 'chatgpt-helper:pending');
  const [musePreview, setMusePreview] = useState(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [msg, setMsg] = useState('');

  const toggleMusePreview = async () => {
    if (musePreview) {
      setMusePreview(null);
      return;
    }
    setLoadingPreview(true);
    try {
      const data = await api.videoMotionMusePreview(motion.id);
      setMusePreview(data);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoadingPreview(false);
    }
  };

  const saveMeta = () => run(async () => {
    setMsg('');
    await api.updateVideoMotion(motion.id, {
      title,
      summaryVi,
      hasBackView,
      hasBag,
      introBaseOutfit,
      holdProductIntro: introBaseOutfit ? holdProductIntro : false,
      startsFromBack,
      recommendedDurationSec: Number(recDur) >= 12 ? 15 : 10,
    });
    await refresh();
    setMsg('✓ Đã lưu thay đổi.');
  });

  const recutBg = () => run(async () => {
    setMsg('');
    await api.recutVideoMotionBg(motion.id, Number(bgSec) || 0);
    await refresh();
    setMsg(`✓ Đã cắt lại bối cảnh tại ${Number(bgSec) || 0}s (cache nền sạch sẽ tự tạo lại ở lần chạy tới).`);
  });

  const reanalyze = () => run(async () => {
    setMsg('');
    await api.reanalyzeVideoMotion(motion.id);
    await refresh();
    setMsg('✓ Đã đưa lại vào hàng đợi Extension ChatGPT Helper. Hãy mở chatgpt.com để chạy!');
  });

  const applyJson = () => run(async () => {
    setMsg('');
    if (!manualJson.trim()) throw new Error('Hãy dán đoạn JSON trả về từ ChatGPT trước.');
    await api.applyVideoMotionJson(motion.id, manualJson);
    await refresh();
    setManualJson('');
    setShowManual(false);
    setMsg('✓ Đã lưu kịch bản chuyển động từ JSON!');
  });

  const copyPrompt = () => {
    if (!motion.analysisPrompt) return;
    navigator.clipboard?.writeText(motion.analysisPrompt).then(() => setMsg('✓ Đã copy prompt phân tích.')).catch(() => setError('Không copy được prompt.'));
  };

  const copyCmCmd = () => {
    navigator.clipboard?.writeText(`/cm ${motion.id}`).then(() => {
      setMsg(`✓ Đã copy lệnh "/cm ${motion.id}" — dán vào chat Antigravity để kiểm định & tối ưu sát 100% video gốc!`);
    }).catch(() => setError('Không copy được lệnh /cm.'));
  };

  const flowPlan = motion.recommendedOptions?.splitPlan || [];
  const musePlan = motion.recommendedOptions?.museSplitPlan || flowPlan;
  const planDiffers = JSON.stringify(musePlan.map((p) => [p.duration, p.beatCount])) !== JSON.stringify(flowPlan.map((p) => [p.duration, p.beatCount]));

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal motion-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <b>🎬 {motion.title}</b>
            <div className="small muted">
              {PLATFORM_META[motion.platform]?.label || motion.platform} · {Number(motion.durationSec || 0).toFixed(1)}s ·{' '}
              {motion.analysisStatus === 'done' ? '✓ Đã phân tích xong' : '⏳ Chờ Extension ChatGPT'}
              {motion.sourceUrl && (
                <>
                  {' · '}
                  <a href={motion.sourceUrl} target="_blank" rel="noreferrer">Mở video gốc ↗</a>
                </>
              )}
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>✕</button>
        </div>

        <div className="motion-modal-grid">
          <div className="stack" style={{ gap: 10 }}>
            {motion.videoUrl && (
              <video
                className="motion-modal-video"
                src={motion.videoUrl}
                poster={motion.posterUrl || undefined}
                controls
                loop
                muted
                playsInline
              />
            )}

            <div className="motion-bg-box">
              <div className="small"><b>🖼 Bối cảnh cắt từ video mẫu</b> {motion.hasCleanedBg && <span className="motion-badge clean">✨ Đã có nền sạch cache</span>}</div>
              <div className="row" style={{ gap: 10, alignItems: 'center', marginTop: 6 }}>
                {(motion.cleanedBgUrl || motion.rawBgUrl) && (
                  <img src={motion.cleanedBgUrl || motion.rawBgUrl} alt="Bối cảnh" className="motion-bg-preview" />
                )}
                <div className="stack" style={{ gap: 6, flex: 1 }}>
                  <label className="small">
                    Mốc giây cắt nền (0 – {Number(motion.durationSec || 10).toFixed(1)}s):
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max={Math.max(0, Number(motion.durationSec || 10) - 0.1)}
                      value={bgSec}
                      onChange={(e) => setBgSec(e.target.value)}
                      style={{ width: 90, marginLeft: 8 }}
                    />
                  </label>
                  <button type="button" className="small-btn" disabled={busy} onClick={recutBg}>
                    ✂ Cắt lại bối cảnh ở giây này
                  </button>
                  <small className="muted">Lần chạy đầu Google Flow tự xoá người cũ (0 credit) và lưu cache dùng lại 0 giây.</small>
                </div>
              </div>
            </div>

            {Array.isArray(motion.sheetUrls) && motion.sheetUrls.length > 0 && (
              <div className="stack" style={{ gap: 6 }}>
                <div className="small"><b>🧩 Ảnh Contact Sheet gửi cho ChatGPT ({motion.sheetUrls.length} tờ):</b></div>
                <div className="motion-sheets-row">
                  {motion.sheetUrls.map((u, i) => (
                    <a key={u} href={u} target="_blank" rel="noreferrer" title={`Mở Contact Sheet #${i + 1}`}>
                      <img src={u} alt={`Contact sheet ${i + 1}`} />
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="stack" style={{ gap: 10 }}>
            <label className="stack" style={{ gap: 4 }}>
              <span className="small">Tên chuyển động</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} />
            </label>
            <label className="stack" style={{ gap: 4 }}>
              <span className="small">Chuỗi chuyển động (tiếng Việt)</span>
              <textarea rows={2} value={summaryVi} onChange={(e) => setSummaryVi(e.target.value)} placeholder="VD: Cầm móc → bước tới → xoay lưng → kết dáng" />
            </label>
            <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
              <label className="check small">
                <input type="checkbox" checked={hasBackView} onChange={(e) => setHasBackView(e.target.checked)} />
                Có cảnh quay lưng (cần mặt sau)
              </label>
              <label className="check small">
                <input type="checkbox" checked={hasBag} onChange={(e) => setHasBag(e.target.checked)} />
                Có cầm túi xách
              </label>
              <label className="check small">
                <input
                  type="checkbox"
                  checked={introBaseOutfit}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setIntroBaseOutfit(next);
                    if (!next) setHoldProductIntro(false);
                  }}
                />
                Mở đầu mặc đồ mặc định (biến hình)
              </label>
              <label className="check small" style={{ opacity: introBaseOutfit ? 1 : 0.45 }}>
                <input
                  type="checkbox"
                  checked={introBaseOutfit && holdProductIntro}
                  disabled={!introBaseOutfit}
                  onChange={(e) => setHoldProductIntro(e.target.checked)}
                />
                Cầm sản phẩm rời ở đầu
              </label>
              <label className="check small">
                <input type="checkbox" checked={startsFromBack} onChange={(e) => setStartsFromBack(e.target.checked)} />
                Mở đầu từ góc quay lưng
              </label>
              <label className="small row" style={{ gap: 6, alignItems: 'center' }}>
                Thời lượng gợi ý:
                <select value={String(recDur)} onChange={(e) => setRecDur(Number(e.target.value))}>
                  <option value="10">10s</option>
                  <option value="15">15s</option>
                </select>
              </label>
            </div>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <button type="button" className="primary small-btn" disabled={busy} onClick={saveMeta}>💾 Lưu chỉnh sửa</button>
              <button type="button" className="small-btn primary-outline" onClick={copyCmCmd}>✨ Copy /cm {motion.id.slice(0, 6)} (Muse Pro)</button>
              <button type="button" className="small-btn" disabled={loadingPreview || !motion.beats?.length} onClick={toggleMusePreview}>
                {loadingPreview ? '⏳ Đang tạo…' : musePreview ? '▾ Ẩn Prompt Muse AI' : '👁 Xem Prompt Muse AI'}
              </button>
              <button type="button" className="small-btn" disabled={busy} onClick={reanalyze}>🔄 Gửi lại ChatGPT Ext</button>
              <button type="button" className="small-btn" onClick={copyPrompt}>📋 Copy prompt</button>
              <button type="button" className="small-btn" onClick={() => setShowManual((v) => !v)}>
                {showManual ? '▾ Ẩn dán JSON' : '▸ Dán JSON thủ công'}
              </button>
            </div>

            {(motion.inSceneFramingEn || motion.facialActingArcEn || motion.museDirectivesEn || motion.seamNotes) && (
              <div className="small stack" style={{ gap: 4, padding: '8px 10px', borderRadius: 8, background: 'rgba(168,85,247,0.1)', border: '1px solid rgba(168,85,247,0.32)' }}>
                {motion.inSceneFramingEn && <div><b>📐 Khớp góc quay ảnh bối cảnh:</b> <span className="muted">{motion.inSceneFramingEn}</span></div>}
                {motion.facialActingArcEn && <div><b>🎭 Đường dây biểu cảm:</b> <span className="muted">{motion.facialActingArcEn}</span></div>}
                {motion.museDirectivesEn && <div><b>🎥 Chỉ dẫn Muse AI:</b> <span className="muted">{motion.museDirectivesEn}</span></div>}
                {motion.seamNotes && <div><b>🔗 Neo nối P1→P2:</b> <span className="muted">{motion.seamNotes}</span></div>}
              </div>
            )}

            {musePreview && (
              <div className="stack" style={{ gap: 8, padding: '8px 10px', borderRadius: 8, background: 'var(--panel2)', border: '1px solid var(--line)' }}>
                <b className="small">👁 Prompt biên dịch chi tiết gửi Muse AI ({musePreview.partCount} đoạn):</b>
                {(musePreview.parts || []).map((p) => (
                  <div key={p.partNumber} className="stack" style={{ gap: 4 }}>
                    <small className="muted">
                      <b>Part {p.partNumber}{p.labelVi ? ` · ${p.labelVi}` : ''} ({p.duration} · {p.beatCount || 0} nhịp{p.minBeatSecActual != null ? ` · min ${p.minBeatSecActual}s/nhịp` : ''} · gốc {Number(p.origStartSec).toFixed(1)}–{Number(p.origEndSec).toFixed(1)}s)</b>
                      {p.reasonVi ? ` — ${p.reasonVi}` : ''}
                    </small>
                    <textarea readOnly rows={5} className="mono" value={p.prompt} />
                  </div>
                ))}
              </div>
            )}

            {showManual && (
              <div className="motion-manual-box stack" style={{ gap: 6 }}>
                <div className="small muted">Dự phòng nếu không dùng Extension: mở Contact Sheet ở bên trái + copy prompt dán vào ChatGPT, rồi dán JSON kết quả vào đây:</div>
                <textarea
                  rows={5}
                  value={manualJson}
                  onChange={(e) => setManualJson(e.target.value)}
                  placeholder='{"title": "...", "summaryVi": "...", "beats": [...]}'
                />
                <button type="button" className="small-btn primary-outline" disabled={busy} onClick={applyJson}>
                  ✓ Lưu JSON phân tích
                </button>
              </div>
            )}

            {msg && <div className="small ok-text">{msg}</div>}
            {error && <div className="small err">{error}</div>}

            <div className="stack" style={{ gap: 6 }}>
              <div className="small row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <b>⏱ Timeline chi tiết từng giây ({(motion.beats || []).length} nhịp):</b>
                {motion.refinedBy === 'Antigravity' && (
                  <span className="motion-chip" style={{ background: 'rgba(234,179,8,0.18)', borderColor: 'rgba(234,179,8,0.45)' }}>✨ Đã tối ưu bởi Antigravity</span>
                )}
              </div>
              {(musePlan.length > 1 || flowPlan.length > 1 || musePlan.some((p) => p.labelVi)) && (
                <div
                  className="small stack"
                  style={{
                    gap: 4,
                    padding: '6px 10px',
                    borderRadius: 8,
                    background: 'rgba(14,165,233,0.14)',
                    border: '1px solid rgba(14,165,233,0.38)',
                  }}
                >
                  <div>
                    ✂ <b>Chia hồi mượt Muse AI (≤12s/đoạn{motion.recommendedOptions?.splitSource === 'partPlan' ? ' · Antigravity thiết kế' : ''}):</b>{' '}
                    {musePlan.map((p, i) => `Đoạn ${i + 1}${p.labelVi ? ` [${p.labelVi}]` : ''}: ${p.duration} (${Number(p.origStartSec).toFixed(1)}–${Number(p.origEndSec).toFixed(1)}s · ${p.beatCount} nhịp${p.minBeatSecActual != null ? ` · min ${p.minBeatSecActual}s/nhịp` : ''})`).join(' → ')}
                  </div>
                  {musePlan.some((p) => p.reasonVi) && (
                    <div className="muted" style={{ fontSize: 11 }}>
                      {musePlan.filter((p) => p.reasonVi).map((p, i) => `• Đoạn ${i + 1}: ${p.reasonVi}`).join('  ')}
                    </div>
                  )}
                  {planDiffers && flowPlan.length > 0 && (
                    <div className="muted" style={{ fontSize: 11 }}>
                      🌊 <b>Flow (≤10s/đoạn):</b>{' '}
                      {flowPlan.map((p, i) => `Đoạn ${i + 1} (${p.duration} · ${Number(p.origStartSec).toFixed(1)}–${Number(p.origEndSec).toFixed(1)}s · ${p.beatCount} nhịp${p.minBeatSecActual != null ? ` · min ${p.minBeatSecActual}s` : ''})`).join(' → ')}
                    </div>
                  )}
                </div>
              )}
              {Array.isArray(motion.beats) && motion.beats.length > 0 ? (
                <div className="motion-beats-list">
                  {motion.beats.map((b, i) => (
                    <div key={i} className="motion-beat-item">
                      <div className="motion-beat-head">
                        <span className="motion-badge dur">{Number(b.startSec).toFixed(1)}–{Number(b.endSec).toFixed(1)}s</span>
                        {b.transition && <span className="motion-chip" style={{ background: b.transition === 'jump-cut' ? 'rgba(245,158,11,0.2)' : 'rgba(34,197,94,0.16)' }}>{b.transition}</span>}
                        <span className="motion-chip">{b.shot}</span>
                        <b>{b.actionVi}</b>
                      </div>
                      <div className="small muted">{b.promptEn}</div>
                      {(b.framing || b.handsProps || b.facialArc || b.gazeExpression || b.microExpressions || b.hairFabricPhysics || b.pacing) && (
                        <div className="small muted" style={{ marginTop: 2, fontSize: 11, opacity: 0.9 }}>
                          {b.framing && <div>📐 Framing: {b.framing}</div>}
                          {b.handsProps && <div>✋ Hands/props: {b.handsProps}</div>}
                          {b.facialArc && <div>🎭 Cảm xúc: {b.facialArc}</div>}
                          {b.gazeExpression && <div>👀 Gaze: {b.gazeExpression}</div>}
                          {b.microExpressions && <div>✨ Vi biểu cảm: {b.microExpressions}</div>}
                          {b.hairFabricPhysics && <div>💨 Hair/fabric: {b.hairFabricPhysics}</div>}
                          {b.pacing && <div>⏱ Pacing: {b.pacing}</div>}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="small muted">Chưa có nhịp nào — hãy mở chatgpt.com để Extension ChatGPT Helper phân tích tự động, hoặc dán JSON thủ công ở trên.</div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function VideoMotionLibraryPanel({ gender = 'female', state, refresh, options, setOptions, pinnedBackgroundId = null }) {
  const { busy, error, run, setError } = useAction();
  const [urlText, setUrlText] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all'); // all | tiktok | facebook | ready | pending | fav
  const [detailId, setDetailId] = useState(null);
  const [notice, setNotice] = useState('');
  const [extCopied, setExtCopied] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [analyzerMode, setAnalyzerMode] = useState('antigravity'); // 'antigravity' | 'chatgpt'
  const [showChatgptBar, setShowChatgptBar] = useState(false);
  const fileRef = useRef(null);

  const extPath = state?.chatgptExtensionPath || 'c:\\Work\\web-video\\extensions\\chatgpt-helper';
  const isMale = gender === 'male';
  const motions = useMemo(
    () => (state?.videoMotions || []).filter((m) => m.gender === gender),
    [state?.videoMotions, gender],
  );
  const pendingCount = useMemo(() => motions.filter((m) => m.analysisStatus === 'chatgpt-helper:pending').length, [motions]);
  const pendingAntigravityCount = useMemo(() => motions.filter((m) => m.analysisStatus === 'antigravity:pending').length, [motions]);
  const selectedId = typeof options?.motion === 'string' && options.motion.startsWith('lib:') ? options.motion.slice(4) : null;
  const selectedMotion = useMemo(() => motions.find((m) => m.id === selectedId) || null, [motions, selectedId]);
  const detailMotion = useMemo(() => motions.find((m) => m.id === detailId) || null, [motions, detailId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return motions.filter((m) => {
      if (filter === 'tiktok' && m.platform !== 'tiktok') return false;
      if (filter === 'facebook' && m.platform !== 'facebook') return false;
      if (filter === 'ready' && m.analysisStatus !== 'done') return false;
      if (filter === 'pending' && m.analysisStatus !== 'chatgpt-helper:pending' && m.analysisStatus !== 'antigravity:pending') return false;
      if (filter === 'fav' && !m.favorite) return false;
      if (q && !`${m.title} ${m.summaryVi} ${m.vibe} ${m.settingType} ${m.authorName}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [motions, filter, search]);

  const handleImportUrls = () => run(async () => {
    setNotice('');
    if (!urlText.trim()) throw new Error('Hãy dán ít nhất 1 link video TikTok hoặc Facebook.');
    const res = await api.importVideoMotions({ rawText: urlText, gender, analyzer: analyzerMode });
    await refresh();
    const okCount = res.items?.length || 0;
    const errList = res.errors || [];
    if (okCount > 0) setUrlText('');
    if (errList.length) {
      setError(`Đã tải ${okCount} video; lỗi ${errList.length} link: ${errList.map((e) => `${e.url} (${e.error})`).join(' · ')}`);
    }
    if (okCount > 0) {
      const firstId = res.items[0]?.id;
      setNotice(
        analyzerMode === 'antigravity'
          ? `✓ Đã tải ${okCount} video! Dán lệnh "/cm ${firstId || 'pending'}" vào khung chat Antigravity để phân tích trực tiếp chuẩn Muse Pro (KHÔNG cần ChatGPT).`
          : `✓ Đã tải ${okCount} video & cắt Contact Sheet! Mở chatgpt.com để Extension ChatGPT Helper phân tích.`,
      );
    }
  });

  const handleUploadFile = (file) => run(async () => {
    if (!file) return;
    setNotice('');
    const res = await api.uploadVideoMotion(file, gender, '', analyzerMode);
    await refresh();
    const id = res?.motion?.id;
    setNotice(
      analyzerMode === 'antigravity'
        ? `✓ Đã nạp "${file.name}"! Dán lệnh "/cm ${id || 'pending'}" vào chat Antigravity để phân tích chuẩn Muse Pro (0% ChatGPT).`
        : `✓ Đã nạp "${file.name}" & cắt Contact Sheet! Mở chatgpt.com để Extension ChatGPT Helper phân tích.`,
    );
  });

  const handleSelect = (m) => {
    const rec = m.recommendedOptions || {};
    setOptions((prev) => ({
      ...prev,
      motion: `lib:${m.id}`,
      useMotionBackground: pinnedBackgroundId ? false : (rec.useMotionBackground ?? (prev.useMotionBackground !== false)),
      autoSplitParts: rec.autoSplitParts ?? true,
      introBaseOutfit: Boolean(rec.introBaseOutfit),
      holdProductIntro: Boolean(rec.introBaseOutfit && rec.holdProductIntro),
      duration: rec.duration || `${m.recommendedDurationSec || 10}s`,
    }));
  };

  const clearSelection = () => {
    setOptions((prev) => ({
      ...prev,
      motion: isMale ? 'nam2' : 'motion1',
    }));
  };

  const copyExtPath = () => {
    navigator.clipboard?.writeText(extPath).then(() => {
      setExtCopied(true);
      setTimeout(() => setExtCopied(false), 2000);
    }).catch(() => {});
  };

  const openFbChrome = () => run(async () => {
    await api.fbOpen('https://www.facebook.com/');
    setNotice('Đã mở cửa sổ Chrome Facebook — đăng nhập nếu cần rồi quay lại dán link FB.');
  });

  return (
    <div className="card stack motion-lib-panel">
      <div className="motion-lib-head">
        <div>
          <b>🎬 Kho Chuyển Động Video Mẫu — {isMale ? 'Nam' : 'Nữ'} ({motions.length})</b>
          <div className="small muted">
            Dán link TikTok / Facebook → <b>Antigravity phân tích trực tiếp chuẩn Muse Pro</b> (lưới HD 0.5s, không cần ChatGPT) → tự khớp góc quay bối cảnh &amp; giữ 1:1 vóc dáng KOL.
          </div>
        </div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className="small-btn" onClick={() => refresh()}>↻ Làm mới</button>
          <button type="button" className="small-btn" onClick={openFbChrome} title="Mở Chrome FB khi cần đăng nhập tải Reel Facebook">📘 Mở Chrome FB</button>
        </div>
      </div>

      {/* Thanh chế độ phân tích (mặc định: Antigravity trực tiếp, KHÔNG cần ChatGPT) */}
      <div className="motion-ext-bar">
        <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <label className="check small">
            <input
              type="radio"
              checked={analyzerMode === 'antigravity'}
              onChange={() => setAnalyzerMode('antigravity')}
            />
            <span><b>✨ Antigravity phân tích trực tiếp</b> <small className="muted">(Chuẩn Muse Pro — 0% ChatGPT)</small></span>
          </label>
          <label className="check small">
            <input
              type="radio"
              checked={analyzerMode === 'chatgpt'}
              onChange={() => { setAnalyzerMode('chatgpt'); setShowChatgptBar(true); }}
            />
            <span>🔌 ChatGPT Extension <small className="muted">(tuỳ chọn phụ)</small></span>
          </label>
          {pendingAntigravityCount > 0 && (
            <span className="motion-badge" style={{ background: 'rgba(168,85,247,0.88)', color: '#fff' }}>
              ✨ {pendingAntigravityCount} video chờ /cm
            </span>
          )}
        </div>
        <button
          type="button"
          className="small-btn"
          onClick={() => setShowChatgptBar((v) => !v)}
        >
          {showChatgptBar || pendingCount > 0 ? '▾ Ẩn ChatGPT Ext' : `▸ ChatGPT Ext${pendingCount ? ` (${pendingCount})` : ''}`}
        </button>
      </div>

      {(showChatgptBar || pendingCount > 0 || analyzerMode === 'chatgpt') && (
        <div className="motion-ext-bar" style={{ opacity: 0.92 }}>
          <div className="small">
            <b>🔌 ChatGPT Extension:</b>{' '}
            {pendingCount > 0 ? (
              <span className="motion-badge pending">⏳ {pendingCount} video đang chờ phân tích</span>
            ) : (
              <span className="muted">Không có video chờ phân tích</span>
            )}
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <a className="small-btn primary-outline" href="https://chatgpt.com/" target="_blank" rel="noreferrer">
              🌐 Mở chatgpt.com
            </a>
            <button type="button" className="small-btn" onClick={copyExtPath}>
              {extCopied ? '✓ Đã copy đường dẫn' : '📋 Copy đường dẫn Extension'}
            </button>
            <button type="button" className="small-btn" onClick={() => setShowGuide((v) => !v)}>
              {showGuide ? '▾ Ẩn hướng dẫn' : '❓ Hướng dẫn nhanh'}
            </button>
          </div>
        </div>
      )}
      {showGuide && (
        <div className="motion-guide small muted">
          1. Mở <code>chrome://extensions</code> → bật Developer mode → bấm <b>Load unpacked</b> (hoặc <b>Reload</b> lên bản v1.1.0) thư mục <code>{extPath}</code>.<br />
          2. Mở <a href="https://chatgpt.com/" target="_blank" rel="noreferrer">chatgpt.com</a> trên Chrome cá nhân — góc phải trên hiện khung <b>🎬 Video Studio</b>.<br />
          3. Bấm <b>▶ Điền vào ChatGPT</b> (xong bấm <b>📤 Gửi JSON về Studio</b>) hoặc bấm <b>⚡ Chạy tự động tất cả</b> để Extension tự phân tích hết hàng đợi rồi đẩy JSON thẳng về đây.
        </div>
      )}

      {/* Thanh nhập link TikTok / Facebook + upload MP4 */}
      <div className="motion-import-row">
        <textarea
          rows={2}
          value={urlText}
          onChange={(e) => setUrlText(e.target.value)}
          placeholder="Dán 1 hoặc nhiều link video TikTok / Facebook Reel (mỗi link 1 dòng)…"
        />
        <div className="motion-import-actions">
          <button type="button" className="primary small-btn" disabled={busy} onClick={handleImportUrls}>
            {busy ? '⏳ Đang tải video…' : analyzerMode === 'antigravity' ? '📥 Tải video (phân tích bằng /cm)' : '📥 Lấy video & đưa vào Extension'}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="video/mp4,video/quicktime,video/webm"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) handleUploadFile(f);
            }}
          />
          <button type="button" className="small-btn" disabled={busy} onClick={() => fileRef.current?.click()}>
            📁 Tải MP4 từ máy
          </button>
        </div>
      </div>

      {notice && <div className="small ok-text">{notice}</div>}
      {error && <div className="small err">{error}</div>}

      {/* Banner chuyển động đang được chọn */}
      {selectedMotion && (
        <div className="motion-active-banner">
          <div className="row" style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            {(selectedMotion.cleanedBgUrl || selectedMotion.rawBgUrl) && (
              <img src={selectedMotion.cleanedBgUrl || selectedMotion.rawBgUrl} alt="Nền" className="motion-bg-mini" />
            )}
            <div className="stack" style={{ gap: 2 }}>
              <div className="small">
                <b>Đang dùng chuyển động từ kho:</b> {selectedMotion.title}
                {selectedMotion.analysisStatus !== 'done' && <span className="motion-badge pending" style={{ marginLeft: 6 }}>⏳ Chờ phân tích xong</span>}
              </div>
              <div className="small muted">{selectedMotion.summaryVi || 'Sẵn sàng render với Google Flow'}</div>
              <label className="check small" style={{ marginTop: 2 }}>
                <input
                  type="checkbox"
                  checked={options.useMotionBackground !== false}
                  onChange={(e) => setOptions((prev) => ({ ...prev, useMotionBackground: e.target.checked }))}
                />
                Tự lấy bối cảnh từ video mẫu (Flow xoá người 0 credit ở lần đầu, cache dùng lại 0 giây)
              </label>
            </div>
          </div>
          <button type="button" className="small-btn" onClick={clearSelection}>↩ Dùng chuyển động mặc định</button>
        </div>
      )}

      {/* Lọc & Tìm kiếm */}
      {motions.length > 0 && (
        <div className="motion-filter-row">
          <input
            type="search"
            placeholder="Tìm theo tên, mô tả động tác, vibe…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ maxWidth: 260 }}
          />
          <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
            {[
              ['all', 'Tất cả'],
              ['ready', 'Sẵn sàng'],
              ['pending', `Chờ Extension${pendingCount ? ` (${pendingCount})` : ''}`],
              ['tiktok', 'TikTok'],
              ['facebook', 'Facebook'],
              ['fav', '★ Yêu thích'],
            ].map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                className={`small-btn ${filter === k ? 'primary-on' : ''}`}
                onClick={() => setFilter(k)}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Lưới thẻ chuyển động */}
      {filtered.length === 0 ? (
        <p className="muted small" style={{ margin: '4px 0' }}>
          {motions.length === 0
            ? `Chưa có chuyển động mẫu nào trong kho ${isMale ? 'Nam' : 'Nữ'}. Dán link TikTok / Facebook hoặc tải MP4 ở trên để bắt đầu!`
            : 'Không có chuyển động nào khớp bộ lọc hiện tại.'}
        </p>
      ) : (
        <div className="motion-lib-grid">
          {filtered.map((m) => (
            <MotionCard
              key={m.id}
              motion={m}
              selected={m.id === selectedId}
              videoEngine={options?.videoEngine || 'flow'}
              onSelect={handleSelect}
              onOpen={() => setDetailId(m.id)}
              onToggleFav={(item) => run(async () => {
                await api.updateVideoMotion(item.id, { favorite: !item.favorite });
                await refresh();
              })}
              onDelete={(item) => run(async () => {
                await api.deleteVideoMotion(item.id);
                if (selectedId === item.id) clearSelection();
                await refresh();
              })}
            />
          ))}
        </div>
      )}

      {detailMotion && (
        <MotionDetailModal
          motion={detailMotion}
          onClose={() => setDetailId(null)}
          refresh={refresh}
        />
      )}
    </div>
  );
}
