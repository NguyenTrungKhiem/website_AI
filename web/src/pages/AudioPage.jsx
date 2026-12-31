// Studio Âm thanh: bóc tách nhạc MP3 + tên gốc từ YouTube / TikTok / Facebook,
// quản lý & cắt sóng âm, và ghép âm thanh vào video hoàn chỉnh (-c:v copy siêu tốc).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { Badge, ConfirmButton, FileDrop, fmt, useAction } from '../components.jsx';
import AudioEditorModal from './AudioEditorModal.jsx';

const PLATFORM_META = {
  youtube: { label: 'YT', title: 'YouTube', color: '#dc2626' },
  tiktok: { label: 'TT', title: 'TikTok', color: '#111827' },
  facebook: { label: 'FB', title: 'Facebook', color: '#1d4ed8' },
  upload: { label: 'UP', title: 'Tải lên', color: '#374151' },
};

function audioCategory(a) {
  if (a.platform === 'youtube' || /youtube|youtu\.be/i.test(a.sourceUrl || '')) return 'youtube';
  if (a.platform === 'tiktok' || /tiktok/i.test(a.sourceUrl || '')) return 'tiktok';
  if (a.platform === 'facebook' || /facebook|fb\.watch|fb\.com/i.test(a.sourceUrl || '')) return 'facebook';
  return 'local';
}

function AudioBadge({ audio }) {
  const cat = audioCategory(audio);
  if (cat === 'youtube') return <span className="badge" style={{ background: '#991b1b', color: '#fff', fontSize: 11 }}>▶ YT</span>;
  if (cat === 'tiktok') return <span className="badge" style={{ background: '#0f172a', color: '#f8fafc', border: '1px solid #334155', fontSize: 11 }}>♪ TT</span>;
  if (cat === 'facebook') return <span className="badge" style={{ background: '#1d4ed8', color: '#fff', fontSize: 11 }}>f FB</span>;
  if (audio.sourceId) return <span className="badge" style={{ fontSize: 11 }}>🎬 Gốc</span>;
  if (/\(cắt |ghép \d+ đoạn\)/i.test(audio.name || '')) return <span className="badge purple" style={{ fontSize: 11 }}>✂️ Cắt</span>;
  return <span className="badge" style={{ fontSize: 11 }}>🎵 Nhạc</span>;
}

export default function AudioPage({ state, refresh, go, handoff }) {
  const { busy, error, run } = useAction();
  const attachRef = useRef(null);

  // Khối 1: Bóc tách từ link
  const [urlText, setUrlText] = useState('');
  const [customName, setCustomName] = useState('');
  const [extractMsg, setExtractMsg] = useState('');
  const [extractErrors, setExtractErrors] = useState([]);
  const [extractorStatus, setExtractorStatus] = useState(null);
  const [updatingYtDlp, setUpdatingYtDlp] = useState(false);

  // Khối 2: Kho âm thanh & lọc / đổi tên / cắt
  const [search, setSearch] = useState('');
  const [filterCat, setFilterCat] = useState('all');
  const [selectedAudioId, setSelectedAudioId] = useState('');
  const [editingId, setEditingId] = useState('');
  const [editingName, setEditingName] = useState('');
  const [audioEditorOpen, setAudioEditorOpen] = useState(false);
  const [editorAudioId, setEditorAudioId] = useState('');

  // Khối 3: Ghép âm thanh vào video
  const [videoTab, setVideoTab] = useState('merge'); // 'merge' | 'job' | 'upload'
  const [selectedVideoId, setSelectedVideoId] = useState('');
  const [uploadedFile, setUploadedFile] = useState(null);
  const [uploadedPreviewUrl, setUploadedPreviewUrl] = useState('');
  const [uploadedDur, setUploadedDur] = useState(0);
  const [audioStartSec, setAudioStartSec] = useState(0);
  const [mixMode, setMixMode] = useState('replace'); // 'replace' | 'mix'
  const [musicVolumePct, setMusicVolumePct] = useState(100);
  const [originalVolumePct, setOriginalVolumePct] = useState(100);
  const [loopIfShorter, setLoopIfShorter] = useState(true);
  const [fadeOutSec, setFadeOutSec] = useState(1.5);
  const [outputName, setOutputName] = useState('');
  const [attachMsg, setAttachMsg] = useState('');
  const [lastCreatedId, setLastCreatedId] = useState('');

  const audios = state.audios || [];
  const doneMerges = useMemo(
    () => (state.merges || []).filter((m) => m.status === 'done' && m.url),
    [state.merges],
  );
  const doneJobs = useMemo(
    () => (state.jobs || []).filter((j) => j.status === 'done' && j.type !== 'image' && j.outputUrl),
    [state.jobs],
  );
  const attachedResults = useMemo(
    () => (state.merges || []).filter((m) => m.audioId || m.sourceVideoKind),
    [state.merges],
  );

  // Tải trạng thái yt-dlp / fb-chrome lần đầu
  useEffect(() => {
    api.audioExtractorStatus().then(setExtractorStatus).catch(() => {});
  }, []);

  // Nhận handoff từ MergePage / WorkflowPage: chọn sẵn video
  useEffect(() => {
    const h = handoff?.audio;
    if (!h?.id) return;
    setVideoTab(h.kind === 'job' ? 'job' : 'merge');
    setSelectedVideoId(h.id);
    setTimeout(() => attachRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
  }, [handoff?.audio?.kind, handoff?.audio?.id]);

  // Mặc định chọn bài nhạc đầu tiên nếu chưa chọn
  useEffect(() => {
    if (!selectedAudioId && audios.length > 0) {
      setSelectedAudioId(audios[0].id);
    }
  }, [audios, selectedAudioId]);

  // Mặc định chọn video mới nhất trong tab đang mở
  useEffect(() => {
    if (videoTab === 'merge' && !doneMerges.some((m) => m.id === selectedVideoId)) {
      setSelectedVideoId(doneMerges[0]?.id || '');
    } else if (videoTab === 'job' && !doneJobs.some((j) => j.id === selectedVideoId)) {
      setSelectedVideoId(doneJobs[0]?.id || '');
    }
  }, [videoTab, doneMerges, doneJobs, selectedVideoId]);

  // Quản lý object URL khi upload video từ máy
  useEffect(() => {
    if (!uploadedFile) {
      setUploadedPreviewUrl('');
      setUploadedDur(0);
      return;
    }
    const url = URL.createObjectURL(uploadedFile);
    setUploadedPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [uploadedFile]);

  const selectedAudio = audios.find((a) => a.id === selectedAudioId) || null;
  const selectedMerge = videoTab === 'merge' ? doneMerges.find((m) => m.id === selectedVideoId) || null : null;
  const selectedJob = videoTab === 'job' ? doneJobs.find((j) => j.id === selectedVideoId) || null : null;

  const selectedVideoDur = videoTab === 'merge'
    ? (Number(selectedMerge?.duration) || 0)
    : videoTab === 'job'
      ? (Number(selectedJob?.duration) || (selectedJob?.range ? selectedJob.range.end - selectedJob.range.start : 0))
      : uploadedDur;

  const selectedVideoName = videoTab === 'merge'
    ? (selectedMerge?.name || '')
    : videoTab === 'job'
      ? (selectedJob?.videoLabel || '')
      : (uploadedFile ? uploadedFile.name.replace(/\.[^.]+$/, '') : '');

  const selectedVideoUrl = videoTab === 'merge'
    ? selectedMerge?.url
    : videoTab === 'job'
      ? selectedJob?.outputUrl
      : uploadedPreviewUrl;

  const filteredAudios = useMemo(() => {
    const q = search.trim().toLowerCase();
    return audios.filter((a) => {
      if (filterCat !== 'all' && audioCategory(a) !== filterCat) return false;
      if (q && !(a.name || '').toLowerCase().includes(q) && !(a.author || '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [audios, search, filterCat]);

  const handleExtractUrls = () =>
    run(async () => {
      setExtractMsg('');
      setExtractErrors([]);
      const res = await api.extractAudioFromUrl({
        urls: urlText,
        customName: customName.trim(),
      });
      await refresh();
      const got = res.items || [];
      if (got.length > 0) {
        setSelectedAudioId(got[0].id);
        setExtractMsg(`✅ Đã lấy ${got.length} âm thanh: ${got.map((x) => `${x.name} (${fmt(x.duration)})`).join(', ')}`);
        if (!res.errors?.length) {
          setUrlText('');
          setCustomName('');
        }
      }
      if (res.errors?.length) setExtractErrors(res.errors);
      api.audioExtractorStatus().then(setExtractorStatus).catch(() => {});
    });

  const handleUpdateYtDlp = async () => {
    setUpdatingYtDlp(true);
    setExtractMsg('');
    try {
      const res = await api.updateYtDlp();
      setExtractorStatus((prev) => ({ ...(prev || {}), ytDlp: res.ytDlp }));
      setExtractMsg(`✅ Đã cập nhật yt-dlp bản ${res.ytDlp?.version || 'mới nhất'}`);
    } catch (e) {
      setExtractErrors([{ url: 'yt-dlp', error: e.message }]);
    } finally {
      setUpdatingYtDlp(false);
    }
  };

  const handleUploadFiles = (files) =>
    run(async () => {
      setExtractMsg('');
      let last;
      for (const f of files) {
        last = await api.uploadAudio(f);
      }
      await refresh();
      if (last?.id) {
        setSelectedAudioId(last.id);
        setExtractMsg(`✅ Đã thêm "${last.name}" (${fmt(last.duration)}) vào Kho Âm thanh`);
      }
    });

  const saveRename = (id) =>
    run(async () => {
      const trimmed = editingName.trim();
      if (!trimmed) return;
      await api.renameAudio(id, trimmed);
      setEditingId('');
      setEditingName('');
      await refresh();
    });

  const handleMixModeChange = (next) => {
    setMixMode(next);
    if (next === 'mix' && musicVolumePct === 100) setMusicVolumePct(35);
    if (next === 'replace' && musicVolumePct === 35) setMusicVolumePct(100);
  };

  const handleAttach = () =>
    run(async () => {
      setAttachMsg('');
      if (!selectedAudio) throw new Error('Hãy chọn 1 bài âm thanh trong kho');
      const common = {
        audioId: selectedAudio.id,
        audioStartSec: Number(audioStartSec) || 0,
        mode: mixMode,
        musicVolume: (Number(musicVolumePct) || 0) / 100,
        originalVolume: (Number(originalVolumePct) || 0) / 100,
        loopIfShorter,
        fadeOutSec: Number(fadeOutSec) || 0,
        name: outputName.trim(),
      };
      let created;
      if (videoTab === 'upload') {
        if (!uploadedFile) throw new Error('Hãy chọn 1 file video từ máy');
        created = await api.attachAudioToUploadedVideo(uploadedFile, common);
      } else {
        if (!selectedVideoId) throw new Error('Hãy chọn 1 video để ghép âm thanh');
        created = await api.attachAudioToVideo({
          ...common,
          videoKind: videoTab,
          videoId: selectedVideoId,
        });
      }
      await refresh();
      setLastCreatedId(created.id);
      setOutputName('');
      setAttachMsg(`✅ Đã ghép xong "${created.name}" (${fmt(created.duration)}) — giữ nguyên 100% chất lượng hình ảnh!`);
    });

  const canAttach = !busy && !!selectedAudio && (videoTab === 'upload' ? !!uploadedFile : !!selectedVideoId);
  const yt = extractorStatus?.ytDlp;

  return (
    <section>
      <h1>🎵 Studio Âm thanh</h1>
      <p className="muted">
        Bóc tách âm thanh từ <b>YouTube / TikTok / Facebook</b>, cắt &amp; ghép sóng âm trực quan, rồi gắn thẳng vào video đã tạo hoặc video từ máy (siêu tốc, không giảm nét).
      </p>

      {/* KHỐI 1: LẤY ÂM THANH TỪ LINK & TẢI TỪ MÁY */}
      <div className="card stack">
        <div className="row between">
          <b>1. Lấy âm thanh từ link (YouTube / TikTok / Facebook)</b>
          <div className="row" style={{ gap: 8 }}>
            <span className={`badge ${yt?.available ? 'green' : ''}`} style={{ fontSize: 11 }}>
              {yt?.available ? `✓ yt-dlp ${yt.version || ''}` : '⬇ yt-dlp tự tải khi bóc YouTube'}
            </span>
            <button type="button" className="small-btn" disabled={updatingYtDlp || busy} onClick={handleUpdateYtDlp}>
              {updatingYtDlp ? 'Đang tải…' : yt?.available ? 'Cập nhật yt-dlp' : 'Cài yt-dlp'}
            </button>
            <button
              type="button"
              className="small-btn"
              onClick={() => run(async () => { await api.fbOpen(); })}
              title="Mở Chrome FB nếu link Facebook Reels/Video yêu cầu đăng nhập"
            >
              Mở Chrome FB
            </button>
          </div>
        </div>

        <label>
          Dán 1 hoặc nhiều link (mỗi dòng 1 link: YouTube, Shorts, YouTube Music, TikTok, Facebook Reels / Watch)
          <textarea
            rows={2}
            value={urlText}
            onChange={(e) => setUrlText(e.target.value)}
            placeholder={'https://www.youtube.com/watch?v=...\nhttps://www.tiktok.com/@.../video/...\nhttps://www.facebook.com/reel/...'}
          />
        </label>

        <div className="row" style={{ alignItems: 'flex-end' }}>
          <label className="grow" style={{ minWidth: 220 }}>
            Tên âm thanh (tuỳ chọn — áp dụng khi dán 1 link)
            <input
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="Để trống = tự lấy tên âm thanh gốc của bài"
            />
          </label>
          <button
            type="button"
            className="primary"
            disabled={busy || !urlText.trim()}
            onClick={handleExtractUrls}
          >
            {busy ? '⏳ Đang bóc tách…' : '🎵 Bóc tách âm thanh'}
          </button>
        </div>

        {extractMsg && <div className="ok small">{extractMsg}</div>}
        {extractErrors.length > 0 && (
          <div className="stack" style={{ gap: 4 }}>
            {extractErrors.map((er, i) => (
              <div key={i} className="err small">⚠️ {er.url}: {er.error}</div>
            ))}
          </div>
        )}

        <FileDrop accept="audio/*,video/*" multiple onFiles={handleUploadFiles}>
          <div className="drop-inner small">+ Hoặc kéo-thả file nhạc (mp3, m4a, wav…) / video (mp4, mov…) từ máy để tự tách thành MP3</div>
        </FileDrop>
      </div>

      {/* KHỐI 2: KHO ÂM THANH & CẮT/GHÉP */}
      <div className="card stack">
        <div className="row between">
          <b>2. Kho Âm thanh ({filteredAudios.length}/{audios.length})</b>
          <div className="row" style={{ gap: 8 }}>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm tên bài hoặc tác giả…"
              style={{ width: 210, padding: '5px 10px' }}
            />
            <button
              type="button"
              className="small-btn"
              disabled={busy || audios.length === 0}
              onClick={() => {
                setEditorAudioId(selectedAudio?.id || audios[0]?.id || '');
                setAudioEditorOpen(true);
              }}
            >
              ✂️ Cắt / Ghép nhạc
            </button>
          </div>
        </div>

        <div className="tabs">
          {[
            ['all', 'Tất cả'],
            ['youtube', '▶ YouTube'],
            ['tiktok', '♪ TikTok'],
            ['facebook', 'f Facebook'],
            ['local', 'Tải lên / Cắt / Gốc'],
          ].map(([key, label]) => (
            <button key={key} type="button" className={filterCat === key ? 'on' : ''} onClick={() => setFilterCat(key)}>
              {label}
            </button>
          ))}
        </div>

        {filteredAudios.length === 0 ? (
          <p className="muted small">Chưa có âm thanh nào khớp bộ lọc. Hãy dán link ở trên để bóc tách ngay!</p>
        ) : (
          <div className="audios">
            {filteredAudios.map((a) => {
              const isEditing = editingId === a.id;
              return (
                <div
                  key={a.id}
                  className={'audio' + (selectedAudioId === a.id ? ' selected' : '')}
                  onClick={() => !isEditing && setSelectedAudioId(a.id)}
                  style={{ cursor: 'pointer' }}
                >
                  <input
                    type="radio"
                    checked={selectedAudioId === a.id}
                    onChange={() => setSelectedAudioId(a.id)}
                    onClick={(e) => e.stopPropagation()}
                  />
                  <AudioBadge audio={a} />
                  {isEditing ? (
                    <div className="row grow" style={{ gap: 6 }} onClick={(e) => e.stopPropagation()}>
                      <input
                        className="grow"
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') saveRename(a.id);
                          if (e.key === 'Escape') setEditingId('');
                        }}
                        autoFocus
                        style={{ padding: '4px 8px' }}
                      />
                      <button type="button" className="small-btn primary" onClick={() => saveRename(a.id)}>Lưu</button>
                      <button type="button" className="small-btn" onClick={() => setEditingId('')}>Huỷ</button>
                    </div>
                  ) : (
                    <span className="grow ellipsis" title={a.name}>
                      <b>{a.name}</b>{' '}
                      <small className="muted">({fmt(a.duration)}{a.author ? ` · ${a.author}` : ''})</small>
                    </span>
                  )}
                  <audio
                    src={a.url}
                    controls
                    preload="none"
                    onClick={(e) => e.stopPropagation()}
                    style={{ height: 32, maxWidth: 230 }}
                  />
                  {!isEditing && (
                    <button
                      type="button"
                      className="link"
                      title="Đổi tên âm thanh"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingId(a.id);
                        setEditingName(a.name || '');
                      }}
                    >
                      ✏️
                    </button>
                  )}
                  <button
                    type="button"
                    className="link"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditorAudioId(a.id);
                      setAudioEditorOpen(true);
                    }}
                  >
                    ✂️ Cắt &amp; Ghép video
                  </button>
                  <a href={a.url} download={`${a.name}.mp3`} onClick={(e) => e.stopPropagation()}>
                    Tải MP3
                  </a>
                  <span onClick={(e) => e.stopPropagation()}>
                    <ConfirmButton
                      link
                      className=""
                      armedText="Xoá?"
                      onConfirm={() => run(async () => {
                        await api.deleteAudio(a.id);
                        if (selectedAudioId === a.id) setSelectedAudioId('');
                        await refresh();
                      })}
                    >
                      Xoá
                    </ConfirmButton>
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* KHỐI 3: GHÉP ÂM THANH VÀO VIDEO */}
      <div className="card stack" ref={attachRef}>
        <div className="row between">
          <b>3. Ghép âm thanh vào video hoàn chỉnh</b>
          <div className="tabs">
            <button type="button" className={videoTab === 'merge' ? 'on' : ''} onClick={() => setVideoTab('merge')}>
              🎞️ Video đã ghép ({doneMerges.length})
            </button>
            <button type="button" className={videoTab === 'job' ? 'on' : ''} onClick={() => setVideoTab('job')}>
              🎬 Video lẻ ({doneJobs.length})
            </button>
            <button type="button" className={videoTab === 'upload' ? 'on' : ''} onClick={() => setVideoTab('upload')}>
              📥 Video từ máy
            </button>
          </div>
        </div>

        {videoTab === 'merge' && (
          doneMerges.length === 0 ? (
            <p className="muted small">Chưa có video đã ghép nào. Hãy chọn tab "Video lẻ" hoặc "Video từ máy".</p>
          ) : (
            <div className="thumbs">
              {doneMerges.map((m) => (
                <div
                  key={m.id}
                  className={'thumb wide' + (selectedVideoId === m.id ? ' selected' : '')}
                  onClick={() => setSelectedVideoId(m.id)}
                  title={`${m.name} (${fmt(m.duration)})`}
                >
                  {m.thumbUrl ? <img src={m.thumbUrl} alt="" /> : <div className="placeholder">🎞️</div>}
                  <span className="cap">{fmt(m.duration)} · {m.name}</span>
                </div>
              ))}
            </div>
          )
        )}

        {videoTab === 'job' && (
          doneJobs.length === 0 ? (
            <p className="muted small">Chưa có video lẻ nào hoàn thành.</p>
          ) : (
            <div className="thumbs">
              {doneJobs.map((j) => (
                <div
                  key={j.id}
                  className={'thumb wide' + (selectedVideoId === j.id ? ' selected' : '')}
                  onClick={() => setSelectedVideoId(j.id)}
                  title={j.videoLabel}
                >
                  {j.thumbUrl ? <img src={j.thumbUrl} alt="" /> : <div className="placeholder">🎬</div>}
                  <span className="cap">{j.videoLabel}</span>
                </div>
              ))}
            </div>
          )
        )}

        {videoTab === 'upload' && (
          <FileDrop accept="video/*" onFiles={(files) => files?.[0] && setUploadedFile(files[0])}>
            <div className="drop-inner small">
              {uploadedFile
                ? `✅ Đã chọn: ${uploadedFile.name}${uploadedDur ? ` (${fmt(uploadedDur)})` : ''} — bấm/kéo để đổi file khác`
                : '📥 Kéo-thả hoặc bấm chọn file video (.mp4, .mov, .webm…) từ máy tính'}
            </div>
          </FileDrop>
        )}

        {/* Xem trước video + nhạc đang chọn + cấu hình */}
        <div className="grid2" style={{ alignItems: 'start' }}>
          <div className="stack" style={{ background: 'var(--panel2)', padding: 12, borderRadius: 10 }}>
            <div className="row between">
              <small className="muted"><b>Video đang chọn:</b> {selectedVideoName || 'Chưa chọn'}</small>
              {selectedVideoDur > 0 && <span className="badge">{fmt(selectedVideoDur)}</span>}
            </div>
            {selectedVideoUrl ? (
              <video
                key={selectedVideoUrl}
                src={selectedVideoUrl}
                controls
                preload="metadata"
                onLoadedMetadata={(e) => {
                  if (videoTab === 'upload') setUploadedDur(e.currentTarget.duration || 0);
                }}
                style={{ width: '100%', maxHeight: 320, borderRadius: 8, background: '#000' }}
              />
            ) : (
              <div className="placeholder" style={{ height: 180 }}>Chọn 1 video ở trên để xem trước</div>
            )}
          </div>

          <div className="stack" style={{ background: 'var(--panel2)', padding: 12, borderRadius: 10 }}>
            <div className="row between">
              <small className="muted"><b>Âm thanh đang chọn:</b></small>
              {selectedAudio && (
                <button
                  type="button"
                  className="small-btn"
                  onClick={() => {
                    setEditorAudioId(selectedAudio.id);
                    setAudioEditorOpen(true);
                  }}
                >
                  ✂️ {selectedVideoDur > 0 ? `Cắt nhạc khớp ${selectedVideoDur.toFixed(1)}s` : 'Cắt nhạc'}
                </button>
              )}
            </div>
            {selectedAudio ? (
              <div className="row" style={{ gap: 8 }}>
                <AudioBadge audio={selectedAudio} />
                <b className="grow ellipsis" title={selectedAudio.name}>{selectedAudio.name}</b>
                <small className="muted">{fmt(selectedAudio.duration)}</small>
              </div>
            ) : (
              <small className="err">Chưa chọn bài nhạc nào ở Khối 2.</small>
            )}

            <div className="grid2" style={{ gap: 10 }}>
              <label>
                Bắt đầu nhạc từ giây
                <input
                  type="number"
                  min={0}
                  step={0.1}
                  value={audioStartSec}
                  onChange={(e) => setAudioStartSec(Number(e.target.value))}
                />
              </label>
              <label>
                Nhỏ dần cuối video (Fade-out, giây)
                <input
                  type="number"
                  min={0}
                  max={5}
                  step={0.5}
                  value={fadeOutSec}
                  onChange={(e) => setFadeOutSec(Number(e.target.value))}
                />
              </label>
            </div>

            <div className="stack" style={{ gap: 6 }}>
              <label className="check">
                <input type="radio" checked={mixMode === 'replace'} onChange={() => handleMixModeChange('replace')} />
                <span><b>Thay toàn bộ tiếng gốc</b> <small className="muted">(Khuyên dùng cho video không voice)</small></span>
              </label>
              <label className="check">
                <input type="radio" checked={mixMode === 'mix'} onChange={() => handleMixModeChange('mix')} />
                <span><b>Trộn thêm với tiếng gốc</b> <small className="muted">(Giữ giọng nói/âm thanh gốc + nhạc nền)</small></span>
              </label>
            </div>

            {mixMode === 'mix' && (
              <div className="grid2" style={{ gap: 10 }}>
                <label>
                  Âm lượng nhạc nền: <b>{musicVolumePct}%</b>
                  <input type="range" min={0} max={200} value={musicVolumePct} onChange={(e) => setMusicVolumePct(Number(e.target.value))} />
                </label>
                <label>
                  Âm lượng tiếng gốc: <b>{originalVolumePct}%</b>
                  <input type="range" min={0} max={200} value={originalVolumePct} onChange={(e) => setOriginalVolumePct(Number(e.target.value))} />
                </label>
              </div>
            )}

            <label className="check">
              <input type="checkbox" checked={loopIfShorter} onChange={(e) => setLoopIfShorter(e.target.checked)} />
              <span>Tự lặp mượt nếu âm thanh ngắn hơn video</span>
            </label>

            <label>
              Tên video xuất ra (tuỳ chọn)
              <input
                value={outputName}
                onChange={(e) => setOutputName(e.target.value)}
                placeholder={selectedVideoName && selectedAudio ? `${selectedVideoName} + ${selectedAudio.name}` : 'VD: Áo dài đỏ + Nhạc Tết'}
              />
            </label>

            <button type="button" className="primary" disabled={!canAttach} onClick={handleAttach}>
              {busy ? '⏳ Đang ghép…' : '✨ Ghép âm thanh & Xuất video'}
            </button>
            {attachMsg && <div className="ok small">{attachMsg}</div>}
            {error && <div className="err small">{error}</div>}
          </div>
        </div>
      </div>

      {/* DANH SÁCH VIDEO HOÀN CHỈNH ĐÃ GẮN ÂM THANH */}
      <div className="row between">
        <h2>Video hoàn chỉnh đã gắn âm thanh ({attachedResults.length})</h2>
      </div>
      {attachedResults.length === 0 ? (
        <p className="muted">Chưa có video nào được gắn âm thanh từ Studio Âm thanh.</p>
      ) : (
        <div className="clips">
          {attachedResults.map((m) => (
            <div key={m.id} className={'clip stack' + (lastCreatedId === m.id ? ' selected' : '')}>
              {m.url ? (
                <video src={m.url} controls preload="metadata" poster={m.thumbUrl} />
              ) : (
                <div className="placeholder">{m.status === 'failed' ? '⚠️' : '⏳'}</div>
              )}
              <div className="row">
                <small className="grow ellipsis" title={m.name}><b>{m.name}</b></small>
                <Badge status={m.status} />
              </div>
              <small className="muted ellipsis" title={m.audioName || ''}>
                {m.duration ? `${fmt(m.duration)} · ` : ''}
                {m.audioMixMode === 'mix' ? 'Trộn nhạc' : 'Thay nhạc'}
                {m.audioName ? `: ${m.audioName}` : ''}
              </small>
              <div className="row">
                {m.url && (
                  <a
                    href={m.url}
                    download={`${m.name}.mp4`}
                    onClick={() => run(async () => { await api.markDownloaded('merge', m.id); await refresh(); })}
                  >
                    Tải về
                  </a>
                )}
                {m.status === 'done' && (
                  <button className="primary small-btn" onClick={() => go('publish', [m.id])}>
                    🚀 Đăng video →
                  </button>
                )}
                <span className="grow" />
                <ConfirmButton
                  link
                  className=""
                  armedText="Xoá?"
                  onConfirm={() => run(async () => {
                    await api.deleteMerge(m.id);
                    await refresh();
                  })}
                >
                  Xoá
                </ConfirmButton>
              </div>
            </div>
          ))}
        </div>
      )}

      <AudioEditorModal
        open={audioEditorOpen}
        onClose={() => setAudioEditorOpen(false)}
        audios={audios}
        initialAudioId={editorAudioId || selectedAudio?.id || ''}
        defaultClipSec={selectedVideoDur > 0 ? Math.round(selectedVideoDur * 10) / 10 : null}
        refresh={refresh}
        onCreated={(created) => setSelectedAudioId(created.id)}
        merges={doneMerges}
        jobs={doneJobs}
        initialVideo={
          videoTab === 'upload'
            ? (uploadedFile ? { kind: 'upload', file: uploadedFile } : null)
            : (selectedVideoId ? { kind: videoTab, id: selectedVideoId } : null)
        }
        go={go}
        onVideoAttached={(created) => {
          setLastCreatedId(created.id);
          setAttachMsg(`✅ Đã ghép xong "${created.name}" (${fmt(created.duration)}) — giữ nguyên 100% chất lượng hình ảnh!`);
        }}
      />
    </section>
  );
}
