// Modal "So sánh & Vá đoạn sai (0 credit)" cho AI Dancing:
//  - Phát đôi đồng bộ [Video Gốc | Video V2V] với 1 thanh tua chung
//  - Tự tìm đoạn sai bằng Extension ChatGPT Helper (0% API key, không Cloudflare) + dán JSON thủ công
//  - Đánh dấu/sửa đoạn sai trực tiếp -> gom lưới 2×2 (0 credit) -> ghép mượt 4 lớp chống lag -> so sánh Trước/Sau
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { JobCard, useAction } from '../components.jsx';

const fmtSec = (s) => `${(Math.max(0, Number(s) || 0)).toFixed(2)}s`;

export default function DancingPatchModal({ run: runInfo, refresh, onClose }) {
  const [data, setData] = useState(null);
  const [segments, setSegments] = useState([]);
  const [playing, setPlaying] = useState(false);
  const [curTime, setCurTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [markStart, setMarkStart] = useState(null);
  const [layout, setLayout] = useState('2x2');
  const [fps, setFps] = useState('10');
  const [smoothMode, setSmoothMode] = useState('mci');
  const [fadeDur, setFadeDur] = useState('0.08');
  const [manualJsonOpen, setManualJsonOpen] = useState(false);
  const [manualJson, setManualJson] = useState('');
  const [note, setNote] = useState('');

  const srcRef = useRef(null);
  const renRef = useRef(null);
  const { busy, error, run, setError } = useAction();

  const applyData = (d, { syncSegs = false } = {}) => {
    setData(d);
    if (d?.durationSec > 0) setDuration(d.durationSec);
    if (syncSegs && Array.isArray(d?.badSegments)) {
      setSegments(d.badSegments.map((s, idx) => ({ ...s, id: s.id || `seg-${idx}-${Date.now()}`, enabled: s.enabled !== false })));
    }
  };

  useEffect(() => {
    let alive = true;
    api.getDancePatch(runInfo.id)
      .then((d) => alive && applyData(d, { syncSegs: true }))
      .catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [runInfo.id]);

  // Tự động hỏi lại khi đang chờ Antigravity / Extension ChatGPT trả JSON hoặc chờ các job lưới Flow hoàn thành
  const waitingExt = data?.analysisStatus === 'chatgpt-helper:pending';
  const waitingAgent = data?.analysisStatus === 'agent:analyzing';
  const waitingGrids = (data?.gridJobs || []).some((j) => j.status === 'queued' || j.status === 'running' || j.status === 'waiting_manual');
  useEffect(() => {
    if (!waitingExt && !waitingAgent && !waitingGrids) return;
    const id = setInterval(() => {
      api.getDancePatch(runInfo.id)
        .then((d) => {
          const prevStatus = data?.analysisStatus;
          const finishedAnalysis = (prevStatus === 'chatgpt-helper:pending' || prevStatus === 'agent:analyzing') && d.analysisStatus === 'done';
          applyData(d, { syncSegs: finishedAnalysis });
        })
        .catch(() => {});
    }, 3000);
    return () => clearInterval(id);
  }, [runInfo.id, waitingExt, waitingAgent, waitingGrids, data?.analysisStatus]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'INPUT') onClose(); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);

  const seekBoth = (t) => {
    const clamped = Math.max(0, Math.min(duration || 999, Number(t) || 0));
    setCurTime(clamped);
    if (srcRef.current && Math.abs(srcRef.current.currentTime - clamped) > 0.04) srcRef.current.currentTime = clamped;
    if (renRef.current && Math.abs(renRef.current.currentTime - clamped) > 0.04) renRef.current.currentTime = clamped;
  };

  const togglePlay = () => {
    const a = srcRef.current;
    const b = renRef.current;
    if (!a && !b) return;
    if (playing) {
      a?.pause();
      b?.pause();
      setPlaying(false);
    } else {
      if (a && b && Math.abs(a.currentTime - b.currentTime) > 0.08) b.currentTime = a.currentTime;
      a?.play?.().catch(() => {});
      b?.play?.().catch(() => {});
      setPlaying(true);
    }
  };

  const enabledSegs = useMemo(() => segments.filter((s) => s.enabled !== false && Number(s.endSec) > Number(s.startSec)), [segments]);
  const totalBadSec = useMemo(() => enabledSegs.reduce((sum, s) => sum + Math.max(0, Number(s.endSec) - Number(s.startSec)), 0), [enabledSegs]);
  const estGrids = useMemo(() => {
    const perGrid = layout === '3x3' ? 9 : (layout === '1x1' ? 1 : 4);
    const fpsN = Number(fps) || 10;
    const frames = enabledSegs.reduce((sum, s) => sum + Math.ceil((Math.max(0, Number(s.endSec) - Number(s.startSec)) + 0.16) * fpsN), 0);
    return Math.ceil(frames / perGrid);
  }, [enabledSegs, layout, fps]);

  const addSeg = (a, b, reason = 'Đánh dấu thủ công') => {
    const maxD = duration || 10;
    const s = Math.max(0, Math.min(maxD - 0.3, Math.round(a * 100) / 100));
    const e = Math.max(s + 0.3, Math.min(maxD, Math.round(b * 100) / 100));
    setSegments((list) => [...list, { id: `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, enabled: true, startSec: s, endSec: e, reason }]);
  };

  const copyAgentCmd = async () => {
    const cmd = `/va ${runInfo.id}`;
    try {
      await navigator.clipboard.writeText(cmd);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = cmd;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setNote(`✓ Đã copy "${cmd}" — dán thẳng vào khung chat Antigravity để tôi tự soi lỗi từng khung & điền danh sách đoạn sai vào đây!`);
  };

  const refreshPatch = () =>
    run(async () => {
      const d = await api.getDancePatch(runInfo.id);
      applyData(d, { syncSegs: true });
      setNote('Đã cập nhật dữ liệu mới nhất từ server.');
    });

  const doAnalyze = () =>
    run(async () => {
      setNote('');
      const d = await api.analyzeDancePatch(runInfo.id, { mode: 'chatgpt-extension', stepSec: 0.5 });
      applyData(d);
      setNote('Đã tạo ảnh so sánh Gốc | V2V và đưa vào hàng đợi Extension ChatGPT Helper. Mở tab chatgpt.com → bấm "Chạy tự động" trên khung Extension!');
    });

  const doApplyJson = () =>
    run(async () => {
      const res = await api.submitDancePatchResult(runInfo.id, manualJson);
      applyData(res.dancePatch, { syncSegs: true });
      setManualJson('');
      setManualJsonOpen(false);
      setNote('Đã nạp danh sách đoạn sai từ JSON.');
    });

  const doPrepareGrids = () =>
    run(async () => {
      if (!enabledSegs.length) throw new Error('Chọn hoặc đánh dấu ít nhất 1 đoạn sai trước khi tạo lưới vá.');
      setNote('');
      const d = await api.prepareDancePatch(runInfo.id, {
        segments: enabledSegs,
        layout,
        fps: Number(fps) || 10,
        fadeDur: Number(fadeDur) || 0.08,
      });
      applyData(d, { syncSegs: true });
      await refresh();
      setNote(`Đã tách ${d.patchPlan?.gridCount || 0} ảnh lưới vá (0 credit) và đẩy vào hàng đợi Google Flow!`);
    });

  const doStitch = () =>
    run(async () => {
      setNote('');
      const d = await api.stitchDancePatch(runInfo.id, { smoothMode, fadeDur: Number(fadeDur) || 0.08 });
      applyData(d);
      await refresh();
      setNote(d.lastStitchNote || 'Đã ghép video vá mượt không lag!');
    });

  const doToggleVersion = (usePatched) =>
    run(async () => {
      const d = await api.restoreDancePatch(runInfo.id, usePatched);
      applyData(d);
      await refresh();
      setNote(usePatched ? 'Đang dùng bản ĐÃ VÁ làm video chính.' : 'Đã quay về bản V2V gốc.');
    });

  return (
    <div className="lightbox" onClick={onClose} style={{ zIndex: 1200 }}>
      <div
        className="lightbox-body stack"
        onClick={(e) => e.stopPropagation()}
        style={{ width: 'min(1180px, 96vw)', maxHeight: '94vh', overflowY: 'auto', padding: 18, gap: 14, display: 'flex', flexDirection: 'column' }}
      >
        <div className="row between" style={{ alignItems: 'center', gap: 10 }}>
          <div>
            <b style={{ fontSize: 16 }}>🩹 So sánh &amp; Vá đoạn sai AI Dancing (0 credit)</b>
            <small className="muted" style={{ display: 'block' }}>
              Giữ nguyên 85–90% video V2V đúng · chỉ gom đúng đoạn sai ra lưới 2×2 sửa bằng AI ảnh (0 credit) · ghép mượt 4 lớp (Optical Flow bridge + Color Match + xfade 0.08s + nhạc gốc).
            </small>
          </div>
          <button type="button" className="lightbox-close" style={{ position: 'static' }} onClick={onClose}>×</button>
        </div>

        {error && <div className="err small" style={{ padding: '6px 10px', borderRadius: 8, background: 'rgba(239,68,68,.12)' }}>⚠ {error}</div>}
        {note && <div className="small" style={{ padding: '6px 10px', borderRadius: 8, background: 'rgba(34,197,94,.12)', color: '#86efac' }}>ℹ {note}</div>}

        {/* Trình phát đôi đồng bộ */}
        <div className="card stack" style={{ gap: 10 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="stack" style={{ gap: 4, alignItems: 'center' }}>
              <small className="muted"><b>🎬 VIDEO GỐC (động tác chuẩn)</b></small>
              {data?.sourceVideoUrl ? (
                <video
                  ref={srcRef}
                  src={data.sourceVideoUrl}
                  muted
                  playsInline
                  preload="metadata"
                  onLoadedMetadata={(e) => { if (!duration && e.currentTarget.duration) setDuration(e.currentTarget.duration); }}
                  onTimeUpdate={(e) => {
                    const t = e.currentTarget.currentTime;
                    setCurTime(t);
                    if (renRef.current && Math.abs(renRef.current.currentTime - t) > 0.12) renRef.current.currentTime = t;
                  }}
                  onEnded={() => setPlaying(false)}
                  style={{ width: '100%', maxHeight: 330, borderRadius: 8, background: '#000', objectFit: 'contain' }}
                />
              ) : <div className="muted small">Đang nạp video gốc…</div>}
            </div>
            <div className="stack" style={{ gap: 4, alignItems: 'center' }}>
              <small className="muted"><b>🤖 VIDEO V2V HIỆN TẠI (cần kiểm tra)</b></small>
              {data?.renderedVideoUrl ? (
                <video
                  ref={renRef}
                  src={data.renderedVideoUrl}
                  playsInline
                  preload="metadata"
                  onLoadedMetadata={(e) => { if (e.currentTarget.duration) setDuration(e.currentTarget.duration); }}
                  style={{ width: '100%', maxHeight: 330, borderRadius: 8, background: '#000', objectFit: 'contain' }}
                />
              ) : <div className="muted small">Chưa có video V2V.</div>}
            </div>
          </div>

          <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="small-btn primary" onClick={togglePlay}>{playing ? '⏸ Tạm dừng' : '▶ Phát đồng bộ'}</button>
            <button type="button" className="small-btn" onClick={() => seekBoth(curTime - 0.2)}>−0.2s</button>
            <button type="button" className="small-btn" onClick={() => seekBoth(curTime + 0.2)}>+0.2s</button>
            <input
              type="range"
              min={0}
              max={duration || 1}
              step={0.05}
              value={Math.min(curTime, duration || 1)}
              onChange={(e) => seekBoth(Number(e.target.value))}
              style={{ flex: 1, minWidth: 160 }}
            />
            <small className="mono">{fmtSec(curTime)} / {fmtSec(duration)}</small>
          </div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {markStart === null ? (
              <button type="button" className="small-btn" onClick={() => setMarkStart(curTime)}>📍 Đánh dấu điểm đầu ({fmtSec(curTime)})</button>
            ) : (
              <>
                <button
                  type="button"
                  className="small-btn primary"
                  onClick={() => {
                    const a = Math.min(markStart, curTime);
                    const b = Math.max(markStart, curTime);
                    addSeg(a, Math.max(a + 0.4, b), 'Đánh dấu tay khi so sánh đôi');
                    setMarkStart(null);
                  }}
                >
                  🏁 Chốt đoạn {fmtSec(markStart)} → {fmtSec(curTime)}
                </button>
                <button type="button" className="small-btn" onClick={() => setMarkStart(null)}>Huỷ mốc</button>
              </>
            )}
            <button type="button" className="small-btn" onClick={() => addSeg(curTime - 0.5, curTime + 0.5, 'Khoanh ±0.5s quanh vị trí đang xem')}>
              ➕ Thêm 1.0s quanh giây hiện tại
            </button>
          </div>
        </div>

        {/* Bước 1: Phân tích trực tiếp bằng Antigravity (/va) */}
        <div className="card stack" style={{ gap: 8 }}>
          <div className="row between" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <b>1. Phân tích tìm đoạn sai bằng Antigravity (chính tôi soi trực tiếp!)</b>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <button type="button" className="small-btn primary" onClick={copyAgentCmd}>
                📋 Copy lệnh gọi Antigravity (/va {runInfo.id})
              </button>
              <button type="button" className="small-btn" disabled={busy} onClick={refreshPatch}>
                ↻ Kiểm tra kết quả mới
              </button>
              <button type="button" className="small-btn" disabled={busy} onClick={doAnalyze} title="Phương án phụ: gửi ảnh so sánh qua Extension ChatGPT Helper">
                {waitingExt ? '⏳ Chờ Extension…' : '🤖 Dùng Extension ChatGPT'}
              </button>
              <button type="button" className="small-btn" onClick={() => setManualJsonOpen((v) => !v)}>📋 Dán JSON</button>
            </div>
          </div>
          <small className="muted">
            Bấm <b>Copy lệnh gọi Antigravity</b> rồi dán <code>/va {runInfo.id}</code> (hoặc <code>/va {runInfo.id} auto</code> để tự vá &amp; ghép luôn) vào khung chat — tôi sẽ tự soi 2 vòng (0.5s toàn cảnh + 0.2s phóng to chốt từng 0.1s) và đẩy danh sách đoạn sai thẳng về bảng này.
          </small>
          {data?.summaryVi && (
            <small style={{ color: '#86efac' }}>
              ✓ Đã phân tích bởi <b>{data.analysisModel || 'AI'}</b>: {data.summaryVi}
            </small>
          )}
          {waitingAgent && (
            <small className="warn-text">⏳ Antigravity đang soi ảnh so sánh… kết quả sẽ tự hiện ngay khi xong.</small>
          )}
          {waitingExt && (
            <small className="warn-text">
              Đã đưa ảnh so sánh vào hàng đợi Extension! Mở <b>chatgpt.com</b> trên Chrome cá nhân → nhấn nút <b>Chạy tự động</b> trên thanh Video Studio để gửi JSON kết quả về tự động.
            </small>
          )}
          {data?.compareSheetUrls?.length > 0 && (
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {data.compareSheetUrls.map((u, idx) => (
                <a key={idx} href={u} target="_blank" rel="noreferrer">
                  <img src={u} alt={`Compare sheet ${idx + 1}`} style={{ height: 110, borderRadius: 6, border: '1px solid rgba(255,255,255,0.2)' }} />
                </a>
              ))}
            </div>
          )}
          {manualJsonOpen && (
            <div className="stack" style={{ gap: 6 }}>
              <textarea
                rows={4}
                value={manualJson}
                onChange={(e) => setManualJson(e.target.value)}
                placeholder='{"summaryVi":"...","badSegments":[{"startSec":1.5,"endSec":2.8,"reason":"Tay lệch"}]}'
              />
              <button type="button" className="small-btn primary" disabled={busy || !manualJson.trim()} onClick={doApplyJson}>Áp dụng JSON</button>
            </div>
          )}
        </div>

        {/* Bước 2: Danh sách đoạn cần vá */}
        <div className="card stack" style={{ gap: 8 }}>
          <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <b>2. Các đoạn sẽ vá ({enabledSegs.length} đoạn · tổng {totalBadSec.toFixed(1)}s · dự kiến ~{estGrids} lưới 0 credit)</b>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <select value={layout} onChange={(e) => setLayout(e.target.value)} style={{ padding: '3px 6px', fontSize: 12 }}>
                <option value="2x2">Lưới 2×2 (Nét HD)</option>
                <option value="3x3">Lưới 3×3 (Nhanh)</option>
              </select>
              <select value={fps} onChange={(e) => setFps(e.target.value)} style={{ padding: '3px 6px', fontSize: 12 }}>
                <option value="10">10 fps (Khuyên dùng)</option>
                <option value="8">8 fps (Nhanh hơn)</option>
                <option value="12">12 fps (Rất mượt)</option>
              </select>
              <button type="button" className="small-btn primary" disabled={busy || !enabledSegs.length} onClick={doPrepareGrids}>
                🚀 Gom đoạn sai &amp; Tạo lưới vá (0 credit)
              </button>
            </div>
          </div>

          {segments.length === 0 ? (
            <small className="muted">Chưa có đoạn sai nào. Bấm "Tạo ảnh so sánh &amp; Gửi Extension ChatGPT" hoặc tự đánh dấu trực tiếp trên trình phát đôi bên trên.</small>
          ) : (
            <div className="stack" style={{ gap: 6 }}>
              {segments.map((s, idx) => (
                <div key={s.id} className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '6px 8px', borderRadius: 8, background: 'rgba(255,255,255,0.04)' }}>
                  <input
                    type="checkbox"
                    checked={s.enabled !== false}
                    onChange={(e) => setSegments((list) => list.map((x) => (x.id === s.id ? { ...x, enabled: e.target.checked } : x)))}
                  />
                  <small className="mono">#{idx + 1}</small>
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    max={duration || 999}
                    style={{ width: 68 }}
                    value={s.startSec}
                    onChange={(e) => setSegments((list) => list.map((x) => (x.id === s.id ? { ...x, startSec: Number(e.target.value) } : x)))}
                  />
                  <span>→</span>
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    max={duration || 999}
                    style={{ width: 68 }}
                    value={s.endSec}
                    onChange={(e) => setSegments((list) => list.map((x) => (x.id === s.id ? { ...x, endSec: Number(e.target.value) } : x)))}
                  />
                  <input
                    style={{ flex: 1, minWidth: 180 }}
                    value={s.reason || ''}
                    placeholder="Lý do lỗi"
                    onChange={(e) => setSegments((list) => list.map((x) => (x.id === s.id ? { ...x, reason: e.target.value } : x)))}
                  />
                  <button type="button" className="small-btn" onClick={() => seekBoth(s.startSec)}>👁 Xem</button>
                  <button type="button" className="small-btn" onClick={() => setSegments((list) => list.filter((x) => x.id !== s.id))}>✕</button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Bước 3: Lưới vá Google Flow (0 credit) & Ghép 4 lớp */}
        {(data?.gridJobs?.length > 0 || data?.patchedMergeUrl) && (
          <div className="card stack" style={{ gap: 10 }}>
            <div className="row between" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <b>3. Lưới ảnh vá (0 credit) &amp; Ghép mượt 4 lớp chống lag</b>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <select value={smoothMode} onChange={(e) => setSmoothMode(e.target.value)} style={{ padding: '3px 6px', fontSize: 12 }}>
                  <option value="mci">Optical Flow MCI 30fps (Mượt nhất)</option>
                  <option value="blend">Blend 30fps (Nhanh, ít méo tay)</option>
                </select>
                <select value={fadeDur} onChange={(e) => setFadeDur(e.target.value)} style={{ padding: '3px 6px', fontSize: 12 }}>
                  <option value="0.08">Crossfade 0.08s (Tự nhiên)</option>
                  <option value="0.10">Crossfade 0.10s (Mềm hơn)</option>
                </select>
                <button type="button" className="small-btn primary" disabled={busy || !data?.allGridsDone} onClick={doStitch}>
                  🎬 Ghép vá mượt không lag
                </button>
              </div>
            </div>

            {data?.gridJobs?.length > 0 && (
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {data.gridJobs.map((j) => (
                  <div key={j.id} className="stack" style={{ width: 210, gap: 4 }}>
                    <small className="muted">{j.videoLabel}</small>
                    <JobCard compact job={j} refresh={async () => { const d = await api.getDancePatch(runInfo.id); applyData(d); await refresh(); }} />
                  </div>
                ))}
              </div>
            )}

            {data?.patchedMergeUrl && (
              <div className="stack" style={{ gap: 8, paddingTop: 6, borderTop: '1px solid rgba(255,255,255,0.1)' }}>
                <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <b className="small">So sánh Trước / Sau khi vá:</b>
                  <div className="row" style={{ gap: 6 }}>
                    <button type="button" className={'small-btn' + (data.activePatched ? ' primary' : '')} disabled={busy} onClick={() => doToggleVersion(true)}>
                      ✓ Dùng bản ĐÃ VÁ làm video chính
                    </button>
                    <button type="button" className={'small-btn' + (!data.activePatched ? ' primary' : '')} disabled={busy} onClick={() => doToggleVersion(false)}>
                      ↩ Quay về bản V2V gốc
                    </button>
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <figure className="mini" style={{ margin: 0 }}>
                    <video src={data.originalMergeUrl} controls preload="metadata" style={{ width: '100%', maxHeight: 280, borderRadius: 8 }} />
                    <figcaption className="small muted">Trước vá (V2V gốc)</figcaption>
                  </figure>
                  <figure className="mini" style={{ margin: 0 }}>
                    <video src={data.patchedMergeUrl} controls preload="metadata" style={{ width: '100%', maxHeight: 280, borderRadius: 8 }} />
                    <figcaption className="small" style={{ color: '#86efac' }}>Sau vá (Đã nối mượt 4 lớp)</figcaption>
                  </figure>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
