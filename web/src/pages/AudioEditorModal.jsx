// Modal cắt bỏ dạo đầu, cắt nhiều đoạn, ghép nhiều file nhạc MP3
// VÀ chế độ Kéo Video trượt ngang trên dải sóng âm -> xem thử đồng bộ Hình+Nhạc -> ghép thẳng vào video.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { FileDrop, useAction } from '../components.jsx';

const fmtTime = (sec) => {
  const n = Math.max(0, Number(sec) || 0);
  const m = Math.floor(n / 60);
  const s = (n % 60).toFixed(1).padStart(4, '0');
  return `${m}:${s}`;
};

const round1 = (n) => Math.round(Math.max(0, Number(n) || 0) * 10) / 10;

const WAVE_BARS = 220;

function computePeaks(audioBuffer, barCount = WAVE_BARS) {
  const ch = audioBuffer.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(ch.length / barCount));
  const raw = new Array(barCount).fill(0);
  let max = 0;
  for (let i = 0; i < barCount; i++) {
    const start = i * blockSize;
    const end = Math.min(ch.length, start + blockSize);
    let peak = 0;
    const step = Math.max(1, Math.floor((end - start) / 64));
    for (let j = start; j < end; j += step) {
      const v = Math.abs(ch[j]);
      if (v > peak) peak = v;
    }
    raw[i] = peak;
    if (peak > max) max = peak;
  }
  const denom = max > 0 ? max : 1;
  return raw.map((v) => Math.max(0.06, v / denom));
}

export default function AudioEditorModal({
  open,
  onClose,
  audios = [],
  initialAudioId = '',
  defaultClipSec = null,
  refresh,
  onCreated,
  // Tuỳ chọn mới: kéo thả video trên dải sóng âm & ghép trực tiếp
  merges = [],
  jobs = [],
  initialVideo = null,
  go = null,
  onVideoAttached = null,
}) {
  const { busy, error, run } = useAction();
  const mainAudioRef = useRef(null);
  const segAudioRef = useRef(null);
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const stageRef = useRef(null);
  const confirmBoxRef = useRef(null);
  const peaksCacheRef = useRef(new Map());
  const nextKeyRef = useRef(1);
  const scrubbingRef = useRef(false);
  const pendingSegSeekRef = useRef(null);
  const segPlayRef = useRef(null); // { mode: 'single' | 'playlist', index: number }
  const dragRef = useRef(null); // { startClientX, startInSec, currentInSec }
  const syncedPlayingRef = useRef(false);

  const [srcAudioId, setSrcAudioId] = useState('');
  const [inSec, setInSec] = useState(0);
  const [outSec, setOutSec] = useState(0);
  const [curTime, setCurTime] = useState(0);
  const [metaDur, setMetaDur] = useState(0);
  const [mainPlaying, setMainPlaying] = useState(false);
  const [mainRangePreview, setMainRangePreview] = useState(false);
  const [peaks, setPeaks] = useState(null);
  const [waveLoading, setWaveLoading] = useState(false);

  const [segments, setSegments] = useState([]);
  const [segPlaying, setSegPlaying] = useState(null);
  const [outName, setOutName] = useState('');
  const [fadeMs, setFadeMs] = useState(150);
  const [localError, setLocalError] = useState('');

  // Trạng thái gắn Video trên dải sóng âm
  const [videoChoice, setVideoChoice] = useState(''); // '' | 'merge:<id>' | 'job:<id>' | 'upload'
  const [uploadedVideoFile, setUploadedVideoFile] = useState(null);
  const [uploadedVideoUrl, setUploadedVideoUrl] = useState('');
  const [videoMetaDur, setVideoMetaDur] = useState(0);
  const [isDraggingVideo, setIsDraggingVideo] = useState(false);
  const [autoPlayOnDrop, setAutoPlayOnDrop] = useState(true);
  const [syncedPlaying, setSyncedPlaying] = useState(false);

  // Xác nhận & kết quả ghép video
  const [confirmAttachOpen, setConfirmAttachOpen] = useState(false);
  const [attachMixMode, setAttachMixMode] = useState('replace'); // 'replace' | 'mix'
  const [attachMusicVolPct, setAttachMusicVolPct] = useState(100);
  const [attachOrigVolPct, setAttachOrigVolPct] = useState(100);
  const [attachLoop, setAttachLoop] = useState(true);
  const [attachFadeOut, setAttachFadeOut] = useState(1.5);
  const [attachOutName, setAttachOutName] = useState('');
  const [attachedResult, setAttachedResult] = useState(null);

  const hasVideoFeature = merges.length > 0 || jobs.length > 0 || !!initialVideo || !!go;

  const audiosById = useMemo(
    () => Object.fromEntries(audios.map((a) => [a.id, a])),
    [audios],
  );
  const srcAudio = audiosById[srcAudioId] || null;
  const dur = Math.max(0, Number(srcAudio?.duration) || metaDur || 0);

  // Quản lý object URL cho video upload từ máy
  useEffect(() => {
    if (!uploadedVideoFile) {
      setUploadedVideoUrl('');
      return;
    }
    const url = URL.createObjectURL(uploadedVideoFile);
    setUploadedVideoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [uploadedVideoFile]);

  const activeVideo = useMemo(() => {
    if (!videoChoice) return null;
    if (videoChoice === 'upload') {
      if (!uploadedVideoFile || !uploadedVideoUrl) return null;
      return {
        kind: 'upload',
        id: null,
        file: uploadedVideoFile,
        name: uploadedVideoFile.name.replace(/\.[^.]+$/, ''),
        url: uploadedVideoUrl,
        duration: videoMetaDur,
      };
    }
    if (videoChoice.startsWith('merge:')) {
      const id = videoChoice.slice(6);
      const m = merges.find((x) => x.id === id);
      if (!m?.url) return null;
      return {
        kind: 'merge',
        id: m.id,
        name: m.name || 'Video đã ghép',
        url: m.url,
        duration: Number(m.duration) || videoMetaDur || 0,
      };
    }
    if (videoChoice.startsWith('job:')) {
      const id = videoChoice.slice(4);
      const j = jobs.find((x) => x.id === id);
      if (!j?.outputUrl) return null;
      return {
        kind: 'job',
        id: j.id,
        name: j.videoLabel || 'Video lẻ',
        url: j.outputUrl,
        duration: Number(j.duration) || (j.range ? j.range.end - j.range.start : 0) || videoMetaDur || 0,
      };
    }
    return null;
  }, [videoChoice, merges, jobs, uploadedVideoFile, uploadedVideoUrl, videoMetaDur]);

  const videoDur = Math.max(0, Number(activeVideo?.duration) || Number(videoMetaDur) || 0);
  const windowSpan = activeVideo && dur > 0 ? Math.min(dur, videoDur > 0 ? videoDur : dur) : 0;
  const maxInSec = activeVideo && dur > 0 ? Math.max(0, round1(dur - windowSpan)) : round1(dur);
  const musicShorterThanVideo = !!activeVideo && dur > 0 && videoDur > dur + 0.05;

  const stopSyncedPreview = () => {
    syncedPlayingRef.current = false;
    setSyncedPlaying(false);
    setMainRangePreview(false);
    const aEl = mainAudioRef.current;
    if (aEl && !aEl.paused) aEl.pause();
    const vEl = videoRef.current;
    if (vEl && !vEl.paused) vEl.pause();
    setMainPlaying(false);
  };

  const stopMainAudio = () => {
    stopSyncedPreview();
  };

  const stopSegAudio = () => {
    const el = segAudioRef.current;
    if (el && !el.paused) el.pause();
    pendingSegSeekRef.current = null;
    segPlayRef.current = null;
    setSegPlaying(null);
  };

  const stopAllMedia = () => {
    stopSyncedPreview();
    stopSegAudio();
  };

  // Áp âm lượng / tắt tiếng trực tiếp khi đang xem thử đồng bộ
  useEffect(() => {
    const vEl = videoRef.current;
    const aEl = mainAudioRef.current;
    if (vEl) {
      vEl.muted = attachMixMode === 'replace';
      vEl.volume = attachMixMode === 'mix' ? Math.max(0, Math.min(1, attachOrigVolPct / 100)) : 0;
    }
    if (aEl) {
      aEl.volume = attachMixMode === 'mix' ? Math.max(0, Math.min(1, attachMusicVolPct / 100)) : 1;
    }
  }, [attachMixMode, attachMusicVolPct, attachOrigVolPct, activeVideo?.url]);

  // Phát thử đồng bộ Video (từ 0s) + Nhạc (từ startAtSec)
  const playSyncedPreview = (startAtSec = inSec) => {
    const aEl = mainAudioRef.current;
    const vEl = videoRef.current;
    if (!aEl || !vEl || !srcAudio || !activeVideo) return;
    stopSegAudio();
    setLocalError('');

    const start = Math.max(0, Math.min(maxInSec, Number(startAtSec) || 0));
    aEl.currentTime = start;
    aEl.volume = attachMixMode === 'mix' ? Math.max(0, Math.min(1, attachMusicVolPct / 100)) : 1;

    vEl.currentTime = 0;
    vEl.muted = attachMixMode === 'replace';
    vEl.volume = attachMixMode === 'mix' ? Math.max(0, Math.min(1, attachOrigVolPct / 100)) : 0;

    setCurTime(start);
    syncedPlayingRef.current = true;
    setSyncedPlaying(true);
    setMainRangePreview(true);
    setMainPlaying(true);

    aEl.play().catch(() => {});
    vEl.play().catch(() => {});
  };

  // Khởi tạo trạng thái mỗi lần mở modal
  useEffect(() => {
    if (!open) {
      stopAllMedia();
      return;
    }
    const targetId =
      (initialAudioId && audiosById[initialAudioId] ? initialAudioId : '') ||
      audios[0]?.id ||
      '';
    const picked = audiosById[targetId] || null;
    setSrcAudioId(targetId);
    setInSec(0);
    setOutSec(picked?.duration ? round1(picked.duration) : 0);
    setCurTime(0);
    setMetaDur(picked?.duration || 0);
    setSegments([]);
    setOutName('');
    setFadeMs(150);
    setLocalError('');
    setMainRangePreview(false);
    setSegPlaying(null);
    segPlayRef.current = null;

    setConfirmAttachOpen(false);
    setAttachedResult(null);
    setAttachMixMode('replace');
    setAttachMusicVolPct(100);
    setAttachOrigVolPct(100);
    setAttachLoop(true);
    setAttachFadeOut(1.5);
    setAttachOutName('');
    setAutoPlayOnDrop(true);
    setVideoMetaDur(0);

    if (initialVideo?.kind === 'merge' && initialVideo.id) {
      setVideoChoice(`merge:${initialVideo.id}`);
    } else if (initialVideo?.kind === 'job' && initialVideo.id) {
      setVideoChoice(`job:${initialVideo.id}`);
    } else if (initialVideo?.kind === 'upload' && initialVideo.file) {
      setUploadedVideoFile(initialVideo.file);
      setVideoChoice('upload');
    } else {
      setVideoChoice('');
    }
  }, [open, initialAudioId, initialVideo?.kind, initialVideo?.id, initialVideo?.file]);

  // Tự căn kích thước khung [inSec, outSec] khi chọn Video hoặc khi metadata độ dài tải xong
  useEffect(() => {
    if (!open || !activeVideo || dur <= 0 || videoDur <= 0) return;
    const span = Math.min(dur, videoDur);
    const maxStart = Math.max(0, round1(dur - span));
    setInSec((prev) => {
      const clamped = Math.min(Math.max(0, round1(prev)), maxStart);
      setOutSec(round1(Math.min(dur, clamped + span)));
      return clamped;
    });
  }, [open, activeVideo?.kind, activeVideo?.id, activeVideo?.url, dur, videoDur]);

  // Đóng bằng phím Escape khi không đang xuất
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape' && !busy) {
        stopAllMedia();
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);

  // Tải & giải mã waveform qua Web Audio API
  useEffect(() => {
    if (!open || !srcAudio?.url) {
      setPeaks(null);
      setWaveLoading(false);
      return;
    }
    const cached = peaksCacheRef.current.get(srcAudio.id);
    if (cached) {
      setPeaks(cached);
      setWaveLoading(false);
      return;
    }
    const ac = new AbortController();
    let cancelled = false;
    setPeaks(null);
    setWaveLoading(true);

    (async () => {
      let ctx = null;
      try {
        const res = await fetch(srcAudio.url, { signal: ac.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = await res.arrayBuffer();
        if (cancelled) return;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        ctx = new AudioCtx();
        const decoded = await ctx.decodeAudioData(buf);
        if (cancelled) return;
        const p = computePeaks(decoded, WAVE_BARS);
        peaksCacheRef.current.set(srcAudio.id, p);
        setPeaks(p);
      } catch {
        if (!cancelled) setPeaks(null);
      } finally {
        if (ctx) ctx.close().catch(() => {});
        if (!cancelled) setWaveLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      ac.abort();
    };
  }, [open, srcAudio?.id, srcAudio?.url]);

  // Vẽ canvas waveform + vùng chọn [inSec, outSec] + playhead
  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const draw = () => {
      const dpr = Math.max(1, window.devicePixelRatio || 1);
      const rectW = Math.max(240, canvas.clientWidth || 760);
      const rectH = Math.max(64, canvas.clientHeight || 78);
      if (canvas.width !== Math.round(rectW * dpr) || canvas.height !== Math.round(rectH * dpr)) {
        canvas.width = Math.round(rectW * dpr);
        canvas.height = Math.round(rectH * dpr);
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      ctx.fillStyle = '#0b0d11';
      ctx.fillRect(0, 0, rectW, rectH);

      const safeDur = Math.max(0.1, dur);
      const xIn = Math.max(0, Math.min(rectW, (inSec / safeDur) * rectW));
      const xOut = Math.max(xIn, Math.min(rectW, (outSec / safeDur) * rectW));

      // Vùng giữ [inSec, outSec]
      ctx.fillStyle = 'rgba(108, 140, 255, 0.16)';
      ctx.fillRect(xIn, 0, Math.max(1, xOut - xIn), rectH);

      const bars = peaks;
      if (bars && bars.length > 0) {
        const step = rectW / bars.length;
        const barW = Math.max(1.5, step * 0.68);
        const midY = rectH / 2;
        for (let i = 0; i < bars.length; i++) {
          const x = i * step + (step - barW) / 2;
          const h = Math.max(3, bars[i] * (rectH - 18));
          const inRange = x + barW >= xIn && x <= xOut;
          ctx.fillStyle = inRange ? '#829eff' : '#353b4a';
          ctx.fillRect(x, midY - h / 2, barW, h);
        }
      } else {
        ctx.fillStyle = '#2b3140';
        ctx.fillRect(0, rectH / 2 - 1, rectW, 2);
      }

      // Làm tối vùng cắt bỏ
      ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
      if (xIn > 0) ctx.fillRect(0, 0, xIn, rectH);
      if (xOut < rectW) ctx.fillRect(xOut, 0, rectW - xOut, rectH);

      // Mốc Đầu (IN) & Cuối (OUT) khi KHÔNG ở chế độ khối video
      if (!activeVideo) {
        ctx.fillStyle = '#3fbf7f';
        ctx.fillRect(Math.max(0, xIn - 1), 0, 2, rectH);
        ctx.fillRect(Math.min(rectW - 22, Math.max(0, xIn - 1)), 0, 22, 13);
        ctx.fillStyle = '#081a10';
        ctx.font = 'bold 9px ui-monospace, monospace';
        ctx.fillText('IN', Math.min(rectW - 18, Math.max(3, xIn + 3)), 10);

        ctx.fillStyle = '#e7b04a';
        ctx.fillRect(Math.min(rectW - 2, xOut - 1), 0, 2, rectH);
        const outBadgeX = Math.max(24, xOut - 25);
        ctx.fillRect(outBadgeX, 0, 25, 13);
        ctx.fillStyle = '#1f1504';
        ctx.fillText('OUT', outBadgeX + 3, 10);
      }

      // Playhead hiện tại
      const curNow = mainAudioRef.current ? mainAudioRef.current.currentTime : curTime;
      const xCur = Math.max(0, Math.min(rectW, (curNow / safeDur) * rectW));
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(xCur - 1, 0, 2, rectH);
    };

    draw();
    if (!mainPlaying && !syncedPlaying) return;

    let rafId = 0;
    const tick = () => {
      const aEl = mainAudioRef.current;
      const vEl = videoRef.current;
      if (aEl) {
        setCurTime(aEl.currentTime);
        if (syncedPlayingRef.current && vEl && activeVideo) {
          if (musicShorterThanVideo) {
            if (aEl.ended && !vEl.ended && attachLoop) {
              aEl.currentTime = 0;
              aEl.play().catch(() => {});
            }
          } else if (aEl.currentTime >= outSec - 0.03) {
            stopSyncedPreview();
            draw();
            return;
          }
          if (vEl.ended) {
            stopSyncedPreview();
            draw();
            return;
          }
        } else if (mainRangePreview && aEl.currentTime >= outSec - 0.02) {
          aEl.pause();
          setMainRangePreview(false);
          setMainPlaying(false);
          draw();
          return;
        }
      }
      draw();
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [open, peaks, inSec, outSec, curTime, dur, mainPlaying, mainRangePreview, syncedPlaying, activeVideo, musicShorterThanVideo, attachLoop]);

  const selectSourceAudio = (id) => {
    stopMainAudio();
    const picked = audiosById[id] || null;
    const nextDur = picked?.duration || 0;
    setSrcAudioId(id);
    setInSec(0);
    setOutSec(activeVideo && videoDur > 0 && nextDur > 0 ? round1(Math.min(nextDur, videoDur)) : round1(nextDur));
    setCurTime(0);
    setMetaDur(nextDur);
    setConfirmAttachOpen(false);
    setAttachedResult(null);
    setLocalError('');
  };

  const selectVideoChoice = (val) => {
    stopSyncedPreview();
    setConfirmAttachOpen(false);
    setAttachedResult(null);
    setVideoMetaDur(0);
    setVideoChoice(val);
    setLocalError('');
  };

  const handleUploadVideoFile = (files) => {
    const f = files?.[0];
    if (!f) return;
    stopSyncedPreview();
    setConfirmAttachOpen(false);
    setAttachedResult(null);
    setVideoMetaDur(0);
    setUploadedVideoFile(f);
    setVideoChoice('upload');
    setLocalError('');
  };

  // Di chuyển khối Video tới mốc giây mới
  const moveVideoWindowTo = (targetStartSec, { triggerPlay = false } = {}) => {
    if (!activeVideo || dur <= 0) return;
    const span = Math.min(dur, videoDur > 0 ? videoDur : dur);
    const maxStart = Math.max(0, round1(dur - span));
    const nextIn = round1(Math.max(0, Math.min(maxStart, targetStartSec)));
    const nextOut = round1(Math.min(dur, nextIn + span));
    setInSec(nextIn);
    setOutSec(nextOut);
    setCurTime(nextIn);
    setAttachedResult(null);
    if (mainAudioRef.current) mainAudioRef.current.currentTime = nextIn;
    if (videoRef.current) videoRef.current.currentTime = 0;
    if (triggerPlay && autoPlayOnDrop) {
      playSyncedPreview(nextIn);
    }
  };

  // Tua hoặc đặt khối Video khi bấm lên canvas sóng âm
  const seekFromPointer = (clientX, { triggerPlay = false } = {}) => {
    const canvas = canvasRef.current;
    const el = mainAudioRef.current;
    if (!canvas || dur <= 0) return;
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const nextT = ratio * dur;
    if (activeVideo) {
      moveVideoWindowTo(nextT, { triggerPlay });
    } else if (el) {
      el.currentTime = nextT;
      setCurTime(nextT);
    }
  };

  const handleUploadNew = (files) =>
    run(async () => {
      const f = files?.[0];
      if (!f) return;
      setLocalError('');
      const created = await api.uploadAudio(f);
      await refresh();
      setSrcAudioId(created.id);
      setInSec(0);
      setOutSec(activeVideo && videoDur > 0 ? round1(Math.min(created.duration || 0, videoDur)) : round1(created.duration || 0));
      setCurTime(0);
      setMetaDur(created.duration || 0);
      setConfirmAttachOpen(false);
      setAttachedResult(null);
    });

  // Thao tác nhanh cho chế độ cắt MP3 thuần
  const cutIntroFromHere = () => {
    const cur = round1(mainAudioRef.current?.currentTime ?? curTime);
    const maxIn = Math.max(0, round1(dur - 0.1));
    setInSec(Math.min(cur, maxIn));
    setOutSec(round1(dur));
    setLocalError('');
  };

  const takeFixedClipFromHere = () => {
    const clipLen = Number(defaultClipSec) || 10;
    const cur = round1(mainAudioRef.current?.currentTime ?? curTime);
    const maxStart = Math.max(0, round1(dur - clipLen));
    const s = Math.min(cur, maxStart);
    const e = round1(Math.min(dur, s + clipLen));
    setInSec(s);
    setOutSec(e);
    setLocalError('');
  };

  const markIn = () => {
    const cur = round1(mainAudioRef.current?.currentTime ?? curTime);
    const maxIn = Math.max(0, round1(dur - 0.1));
    const nextIn = Math.min(cur, maxIn);
    setInSec(nextIn);
    if (outSec <= nextIn + 0.1) setOutSec(round1(Math.max(dur, nextIn + 0.2)));
    setLocalError('');
  };

  const markOut = () => {
    const cur = round1(mainAudioRef.current?.currentTime ?? curTime);
    const minOut = round1(Math.min(dur || cur, inSec + 0.1));
    setOutSec(Math.max(minOut, Math.min(cur, round1(dur || cur))));
    setLocalError('');
  };

  const toggleMainRangePreview = () => {
    if (activeVideo) {
      if (syncedPlaying) stopSyncedPreview();
      else playSyncedPreview(inSec);
      return;
    }
    const el = mainAudioRef.current;
    if (!el || !srcAudio) return;
    if (mainRangePreview && !el.paused) {
      el.pause();
      setMainRangePreview(false);
      setMainPlaying(false);
      return;
    }
    if (outSec <= inSec + 0.05) {
      setLocalError('Khoảng chọn phải dài hơn 0.05 giây');
      return;
    }
    stopSegAudio();
    setLocalError('');
    el.currentTime = inSec;
    setCurTime(inSec);
    setMainRangePreview(true);
    el.play().catch(() => {});
  };

  const addSegment = () => {
    if (!srcAudio) return;
    const safeEnd = Math.min(dur || outSec, outSec);
    if (safeEnd <= inSec + 0.05) {
      setLocalError('Khoảng đang chọn quá ngắn (cần > 0.05s) để thêm vào danh sách ghép');
      return;
    }
    setLocalError('');
    setSegments((prev) => [
      ...prev,
      {
        key: nextKeyRef.current++,
        audioId: srcAudio.id,
        audioName: srcAudio.name,
        start: round1(inSec),
        end: round1(safeEnd),
      },
    ]);
  };

  const updateSegment = (idx, patch) => setSegments((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  const moveSegment = (idx, delta) => {
    setSegments((prev) => {
      const target = idx + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      [copy[idx], copy[target]] = [copy[target], copy[idx]];
      return copy;
    });
  };
  const removeSegment = (idx) => {
    stopSegAudio();
    setSegments((prev) => prev.filter((_, i) => i !== idx));
  };

  const playSegmentAt = (idx, mode) => {
    const el = segAudioRef.current;
    const seg = segments[idx];
    const audio = seg && audiosById[seg.audioId];
    if (!el || !audio?.url) {
      stopSegAudio();
      return;
    }
    if (seg.end <= seg.start + 0.05) {
      setLocalError(`Đoạn #${idx + 1} có khoảng thời gian không hợp lệ`);
      stopSegAudio();
      return;
    }
    stopMainAudio();
    setLocalError('');
    const nextState = { mode, index: idx };
    segPlayRef.current = nextState;
    setSegPlaying(nextState);

    const targetHref = new URL(audio.url, window.location.href).href;
    if (el.src !== targetHref) {
      pendingSegSeekRef.current = seg.start;
      el.src = audio.url;
      el.load();
    } else if (el.readyState >= 1) {
      pendingSegSeekRef.current = null;
      el.currentTime = seg.start;
      el.play().catch(() => {});
    } else {
      pendingSegSeekRef.current = seg.start;
    }
  };

  const togglePlaySegment = (idx) => {
    if (segPlaying?.mode === 'single' && segPlaying.index === idx) stopSegAudio();
    else playSegmentAt(idx, 'single');
  };
  const togglePlayPlaylist = () => {
    if (segPlaying?.mode === 'playlist') stopSegAudio();
    else if (segments.length > 0) playSegmentAt(0, 'playlist');
  };
  const handleSegLoadedMetadata = () => {
    const el = segAudioRef.current;
    if (!el || pendingSegSeekRef.current == null) return;
    el.currentTime = pendingSegSeekRef.current;
    pendingSegSeekRef.current = null;
    el.play().catch(() => {});
  };
  const handleSegTimeUpdate = () => {
    const el = segAudioRef.current;
    const st = segPlayRef.current;
    if (!el || !st) return;
    const seg = segments[st.index];
    if (!seg) return stopSegAudio();
    if (el.currentTime >= seg.end - 0.03) {
      if (st.mode === 'playlist' && st.index + 1 < segments.length) playSegmentAt(st.index + 1, 'playlist');
      else stopSegAudio();
    }
  };

  const totalSegDur = segments.reduce((acc, s) => acc + Math.max(0, Number(s.end) - Number(s.start)), 0);
  const singleValid = !!srcAudio && outSec > inSec + 0.05;
  const playlistValid =
    segments.length > 0 && segments.every((s) => Number(s.end) > Number(s.start) + 0.05 && audiosById[s.audioId]);
  const canExport = segments.length > 0 ? playlistValid : singleValid;

  const defaultPlaceholder = useMemo(() => {
    if (segments.length > 0) {
      const first = segments[0]?.audioName || 'nhac';
      return `${first.replace(/\.[^.]+$/, '')} (ghép ${segments.length} đoạn)`;
    }
    if (!srcAudio) return 'VD: Nhac (đã cắt dạo đầu)';
    return `${srcAudio.name.replace(/\.[^.]+$/, '')} (cắt ${round1(inSec)}-${round1(outSec)}s)`;
  }, [segments, srcAudio, inSec, outSec]);

  const handleExport = () =>
    run(async () => {
      setLocalError('');
      const payloadSegments =
        segments.length > 0
          ? segments.map((s) => ({ audioId: s.audioId, start: Number(s.start), end: Number(s.end) }))
          : [{ audioId: srcAudio.id, start: Number(inSec), end: Number(Math.min(dur || outSec, outSec)) }];

      const created = await api.editAudio({
        segments: payloadSegments,
        name: outName.trim(),
        fadeMs: Number(fadeMs) || 0,
      });
      stopAllMedia();
      await refresh();
      onCreated?.(created);
      onClose?.();
    });

  const handleConfirmAttachVideo = () =>
    run(async () => {
      setLocalError('');
      if (!srcAudio || !activeVideo) throw new Error('Thiếu video hoặc âm thanh');
      stopAllMedia();

      const common = {
        audioId: srcAudio.id,
        audioStartSec: Number(inSec),
        audioEndSec: Number(Math.min(dur || outSec, outSec)),
        mode: attachMixMode,
        musicVolume: (Number(attachMusicVolPct) || 0) / 100,
        originalVolume: (Number(attachOrigVolPct) || 0) / 100,
        loopIfShorter: attachLoop,
        fadeOutSec: Number(attachFadeOut) || 0,
        name: attachOutName.trim(),
      };

      const created = activeVideo.kind === 'upload'
        ? await api.attachAudioToUploadedVideo(activeVideo.file, common)
        : await api.attachAudioToVideo({ ...common, videoKind: activeVideo.kind, videoId: activeVideo.id });

      await refresh();
      onVideoAttached?.(created);
      setConfirmAttachOpen(false);
      setAttachedResult(created);
    });

  const handleMixModeSwitch = (next) => {
    setAttachMixMode(next);
    if (next === 'mix' && attachMusicVolPct === 100) setAttachMusicVolPct(35);
    if (next === 'replace' && attachMusicVolPct === 35) setAttachMusicVolPct(100);
  };

  if (!open) return null;

  const blockLeftPct = dur > 0 ? Math.max(0, Math.min(100, (inSec / dur) * 100)) : 0;
  const blockWidthPct = dur > 0
    ? Math.max(2, Math.min(100 - blockLeftPct, (Math.min(dur, Math.max(0.5, videoDur || (outSec - inSec))) / dur) * 100))
    : 100;

  return (
    <div
      className="lightbox"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) {
          stopAllMedia();
          onClose?.();
        }
      }}
    >
      <div
        className={'audio-editor-modal stack' + (activeVideo ? ' with-video' : '')}
        role="dialog"
        aria-modal="true"
        aria-label="Cắt và Ghép nhạc"
      >
        <div className="row between">
          <div className="row" style={{ gap: 8 }}>
            <b>{activeVideo ? '🎬 Đặt Video lên dải nhạc & Ghép thẳng' : '✂️ Cắt & Ghép nhạc (MP3)'}</b>
            <small className="muted">
              {activeVideo
                ? 'Kéo khối Video trượt ngang tới đoạn nhạc ưng ý → thả chuột để xem khớp hình & tiếng'
                : 'Cắt bỏ dạo đầu, trích nhiều khúc hay ghép nhiều bài thành 1 file mới'}
            </small>
          </div>
          <button
            type="button"
            className="small-btn"
            disabled={busy}
            onClick={() => {
              stopAllMedia();
              onClose?.();
            }}
          >
            ✕ Đóng
          </button>
        </div>

        {/* Hàng 1: Chọn bài nhạc + Tải thêm nhạc */}
        <div className="row" style={{ gap: 8 }}>
          <select
            style={{ flex: '1 1 280px', minWidth: 0 }}
            value={srcAudioId}
            disabled={busy}
            onChange={(e) => selectSourceAudio(e.target.value)}
          >
            {audios.length === 0 && <option value="">— Chưa có file nhạc trong thư viện —</option>}
            {audios.map((a) => (
              <option key={a.id} value={a.id}>
                {a.sourceId ? '🎬 ' : '🎵 '}{a.name} ({fmtTime(a.duration)})
              </option>
            ))}
          </select>
          <FileDrop accept="audio/*,.mp3,.wav,.m4a" onFiles={handleUploadNew}>
            <button type="button" disabled={busy}>+ Tải thêm nhạc</button>
          </FileDrop>
        </div>

        {/* Hàng 2: Chọn Video để kéo trực tiếp trên dải âm thanh */}
        {hasVideoFeature && (
          <div className="row" style={{ gap: 8, background: 'var(--panel2)', padding: '8px 10px', borderRadius: 8 }}>
            <span className="small muted"><b>🎬 Video:</b></span>
            <select
              style={{ flex: '1 1 260px', minWidth: 0 }}
              value={videoChoice}
              disabled={busy}
              onChange={(e) => selectVideoChoice(e.target.value)}
            >
              <option value="">— Chỉ cắt MP3 (chưa gắn video) —</option>
              {merges.length > 0 && (
                <optgroup label="🎞️ Video đã ghép xong">
                  {merges.map((m) => (
                    <option key={m.id} value={`merge:${m.id}`}>
                      {m.name}{m.duration ? ` (${fmtTime(m.duration)})` : ''}
                    </option>
                  ))}
                </optgroup>
              )}
              {jobs.length > 0 && (
                <optgroup label="🎬 Video lẻ đã tạo">
                  {jobs.map((j) => {
                    const jd = j.duration || (j.range ? j.range.end - j.range.start : 0);
                    return (
                      <option key={j.id} value={`job:${j.id}`}>
                        {j.videoLabel}{jd ? ` (${fmtTime(jd)})` : ''}
                      </option>
                    );
                  })}
                </optgroup>
              )}
              {uploadedVideoFile && (
                <optgroup label="📥 Video tải từ máy">
                  <option value="upload">
                    {uploadedVideoFile.name}{videoMetaDur ? ` (${fmtTime(videoMetaDur)})` : ''}
                  </option>
                </optgroup>
              )}
            </select>
            <FileDrop accept="video/*,.mp4,.mov,.webm" onFiles={handleUploadVideoFile}>
              <button type="button" className="small-btn" disabled={busy}>+ Video từ máy</button>
            </FileDrop>
            {activeVideo && (
              <button type="button" className="small-btn" disabled={busy} onClick={() => selectVideoChoice('')}>
                Bỏ video
              </button>
            )}
          </div>
        )}

        {/* Kết quả sau khi đã bấm Đồng ý ghép nhạc vào video (giữ popup mở để xem qua rồi tự đóng / chuyển) */}
        {attachedResult ? (
          <div className="audio-result-box stack" style={{ gap: 10 }}>
            <div className="row between">
              <b>✅ Đã ghép nhạc vào video xong! ({fmtTime(attachedResult.duration)} · giữ nguyên 100% độ nét)</b>
              <span className="badge green">{attachedResult.audioMixMode === 'mix' ? 'Trộn nhạc' : 'Thay tiếng gốc'}</span>
            </div>
            <video
              src={attachedResult.url}
              controls
              autoPlay
              style={{ width: '100%', maxHeight: 330, borderRadius: 8, background: '#000' }}
            />
            <div className="row" style={{ gap: 8 }}>
              {go && (
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    stopAllMedia();
                    onClose?.();
                    go('publish', [attachedResult.id]);
                  }}
                >
                  🚀 Chuyển sang Đăng TikTok →
                </button>
              )}
              <a
                href={attachedResult.url}
                download={`${attachedResult.name}.mp4`}
                style={{ padding: '7px 12px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--panel2)' }}
              >
                ⬇ Tải về MP4
              </a>
              <button type="button" onClick={() => setAttachedResult(null)}>
                🔄 Chọn đoạn khác để ghép lại
              </button>
              <span className="grow" />
              <button
                type="button"
                onClick={() => {
                  stopAllMedia();
                  onClose?.();
                }}
              >
                ✕ Đóng popup
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Khu vực chính: (Nếu có Video -> Preview trái + Sóng âm phải) */}
            {srcAudio ? (
              <div className={activeVideo ? 'audio-video-workspace' : 'stack'} style={{ gap: 12 }}>
                {activeVideo && (
                  <div className="audio-video-preview-box">
                    <div className="row between small">
                      <b className="ellipsis" title={activeVideo.name}>{activeVideo.name}</b>
                      {videoDur > 0 && <span className="badge">{fmtTime(videoDur)}</span>}
                    </div>
                    <video
                      ref={videoRef}
                      key={activeVideo.url}
                      src={activeVideo.url}
                      playsInline
                      preload="metadata"
                      muted={attachMixMode === 'replace'}
                      onLoadedMetadata={(e) => {
                        const d = e.currentTarget.duration || 0;
                        if (d > 0) setVideoMetaDur(d);
                      }}
                      onEnded={() => {
                        if (syncedPlayingRef.current) stopSyncedPreview();
                      }}
                    />
                    <button
                      type="button"
                      className="small-btn primary"
                      disabled={!singleValid}
                      onClick={toggleMainRangePreview}
                    >
                      {syncedPlaying ? '⏹ Dừng xem thử' : '▶ Xem Video + Nhạc'}
                    </button>
                  </div>
                )}

                <div className="stack" style={{ gap: 10, minWidth: 0 }}>
                  <div className="waveform-box">
                    <div className="row between small muted" style={{ marginBottom: 4 }}>
                      <span>
                        {activeVideo ? (
                          <>
                            Đoạn nhạc khớp video:{' '}
                            <b style={{ color: '#9db2ff' }}>{fmtTime(inSec)} → {fmtTime(outSec)}</b>{' '}
                            / {fmtTime(dur)}
                          </>
                        ) : (
                          <>
                            Vị trí đang nghe: <b style={{ color: 'var(--text)' }}>{fmtTime(curTime)}</b> / {fmtTime(dur)}
                          </>
                        )}
                        {waveLoading && ' · đang vẽ sóng âm…'}
                      </span>
                      <span>
                        {activeVideo
                          ? 'Kéo ngang khối Video hoặc bấm thẳng lên sóng âm'
                          : 'Kéo hoặc bấm trực tiếp lên sóng âm để tua nhanh'}
                      </span>
                    </div>

                    <div className="waveform-stage" ref={stageRef}>
                      <canvas
                        ref={canvasRef}
                        className="waveform-canvas"
                        onPointerDown={(e) => {
                          if (activeVideo) {
                            seekFromPointer(e.clientX, { triggerPlay: true });
                            return;
                          }
                          scrubbingRef.current = true;
                          e.currentTarget.setPointerCapture?.(e.pointerId);
                          seekFromPointer(e.clientX);
                        }}
                        onPointerMove={(e) => {
                          if (!activeVideo && scrubbingRef.current) seekFromPointer(e.clientX);
                        }}
                        onPointerUp={(e) => {
                          scrubbingRef.current = false;
                          e.currentTarget.releasePointerCapture?.(e.pointerId);
                        }}
                        onPointerCancel={() => {
                          scrubbingRef.current = false;
                        }}
                      />

                      {activeVideo && dur > 0 && (
                        <div
                          className={'video-window-block' + (isDraggingVideo ? ' dragging' : '')}
                          style={{ left: `${blockLeftPct}%`, width: `${blockWidthPct}%`, minWidth: 52 }}
                          title="Giữ và kéo ngang để đặt Video vào đoạn nhạc mong muốn"
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            e.currentTarget.setPointerCapture?.(e.pointerId);
                            stopSyncedPreview();
                            dragRef.current = {
                              startClientX: e.clientX,
                              startInSec: inSec,
                              currentInSec: inSec,
                            };
                            setIsDraggingVideo(true);
                          }}
                          onPointerMove={(e) => {
                            if (!dragRef.current || !stageRef.current) return;
                            const rect = stageRef.current.getBoundingClientRect();
                            const dx = e.clientX - dragRef.current.startClientX;
                            const deltaSec = (dx / Math.max(1, rect.width)) * dur;
                            const nextIn = round1(Math.max(0, Math.min(maxInSec, dragRef.current.startInSec + deltaSec)));
                            dragRef.current.currentInSec = nextIn;
                            moveVideoWindowTo(nextIn, { triggerPlay: false });
                          }}
                          onPointerUp={(e) => {
                            if (!dragRef.current) return;
                            const finalIn = dragRef.current.currentInSec;
                            dragRef.current = null;
                            setIsDraggingVideo(false);
                            e.currentTarget.releasePointerCapture?.(e.pointerId);
                            if (autoPlayOnDrop) {
                              playSyncedPreview(finalIn);
                            }
                          }}
                          onPointerCancel={() => {
                            dragRef.current = null;
                            setIsDraggingVideo(false);
                          }}
                        >
                          <span className="video-window-label">
                            ⋮⋮ {fmtTime(videoDur || (outSec - inSec))} ⋮⋮
                          </span>
                        </div>
                      )}
                    </div>

                    {musicShorterThanVideo && (
                      <div className="small" style={{ color: 'var(--amber)', marginTop: 6 }}>
                        ℹ️ Nhạc ({fmtTime(dur)}) ngắn hơn video ({fmtTime(videoDur)}) — mặc định sẽ tự lặp mượt cho đủ thời lượng video.
                      </div>
                    )}
                  </div>

                  <audio
                    ref={mainAudioRef}
                    controls
                    src={srcAudio.url}
                    preload="metadata"
                    style={{ width: '100%' }}
                    onLoadedMetadata={(e) => {
                      const d = round1(e.currentTarget.duration || 0);
                      if (d > 0) {
                        setMetaDur(d);
                        setOutSec((prev) => (activeVideo && videoDur > 0 ? round1(Math.min(d, videoDur)) : (prev <= 0 || prev > d + 0.2 ? d : prev)));
                      }
                    }}
                    onTimeUpdate={(e) => {
                      const t = e.currentTarget.currentTime;
                      setCurTime(t);
                      if (!syncedPlayingRef.current && mainRangePreview && t >= outSec - 0.03) {
                        e.currentTarget.pause();
                        setMainRangePreview(false);
                        setMainPlaying(false);
                      }
                    }}
                    onPlay={() => {
                      stopSegAudio();
                      setMainPlaying(true);
                    }}
                    onPause={() => {
                      if (syncedPlayingRef.current) {
                        const vEl = videoRef.current;
                        if (vEl && !vEl.paused) vEl.pause();
                        syncedPlayingRef.current = false;
                        setSyncedPlaying(false);
                      }
                      setMainPlaying(false);
                      setMainRangePreview(false);
                    }}
                    onEnded={() => {
                      if (syncedPlayingRef.current && musicShorterThanVideo && attachLoop && videoRef.current && !videoRef.current.ended) {
                        e.currentTarget.currentTime = 0;
                        e.currentTarget.play().catch(() => {});
                        return;
                      }
                      if (syncedPlayingRef.current) stopSyncedPreview();
                      setMainPlaying(false);
                      setMainRangePreview(false);
                    }}
                  />

                  {/* Nút điều khiển nhanh tuỳ chế độ */}
                  {activeVideo ? (
                    <div className="row between" style={{ gap: 8 }}>
                      <div className="row" style={{ gap: 6 }}>
                        <span className="small muted">Dịch nhanh:</span>
                        {[-2, -0.5, 0.5, 2].map((delta) => (
                          <button
                            key={delta}
                            type="button"
                            className="small-btn"
                            disabled={busy || musicShorterThanVideo}
                            onClick={() => moveVideoWindowTo(inSec + delta, { triggerPlay: true })}
                          >
                            {delta > 0 ? `+${delta}s` : `${delta}s`}
                          </button>
                        ))}
                      </div>
                      <label className="check small" style={{ gap: 6 }}>
                        <input
                          type="checkbox"
                          checked={autoPlayOnDrop}
                          onChange={(e) => setAutoPlayOnDrop(e.target.checked)}
                        />
                        <span>Tự phát Hình + Nhạc khi thả chuột</span>
                      </label>
                    </div>
                  ) : (
                    <div className="row" style={{ gap: 8 }}>
                      <button
                        type="button"
                        className="primary-outline"
                        onClick={cutIntroFromHere}
                        title="Đặt điểm bắt đầu tại mốc đang nghe và giữ đến hết bài — bỏ toàn bộ đoạn dạo đầu phía trước"
                      >
                        ✂️ Bỏ dạo đầu (từ {fmtTime(curTime)} → hết bài)
                      </button>
                      {Number(defaultClipSec) > 0 && (
                        <button
                          type="button"
                          onClick={takeFixedClipFromHere}
                          title={`Chọn đúng ${Number(defaultClipSec).toFixed(1)} giây bắt đầu từ vị trí đang nghe`}
                        >
                          ⏱️ Lấy đúng {Number(defaultClipSec).toFixed(1)}s từ đây
                        </button>
                      )}
                      <button type="button" onClick={toggleMainRangePreview} disabled={!singleValid}>
                        {mainRangePreview ? '⏹ Dừng nghe đoạn chọn' : '▶ Nghe đoạn đang chọn'}
                      </button>
                    </div>
                  )}

                  {/* Nhập số Bắt đầu / Kết thúc */}
                  <div className="row" style={{ gap: 8, background: 'var(--panel2)', padding: '10px 12px', borderRadius: 8 }}>
                    <label className="inline">
                      <span className="small">Bắt đầu (s):</span>
                      <input
                        type="number"
                        min={0}
                        max={activeVideo ? maxInSec : round1(dur)}
                        step={0.1}
                        style={{ width: 82 }}
                        value={inSec}
                        onChange={(e) => {
                          const v = round1(e.target.value);
                          if (activeVideo) moveVideoWindowTo(v, { triggerPlay: false });
                          else setInSec(Math.min(v, round1(dur)));
                          setLocalError('');
                        }}
                      />
                    </label>
                    {!activeVideo && (
                      <button type="button" className="small-btn" onClick={markIn}>📍 Lấy đầu</button>
                    )}

                    <label className="inline">
                      <span className="small">Kết thúc (s):</span>
                      <input
                        type="number"
                        min={0}
                        max={round1(dur)}
                        step={0.1}
                        style={{ width: 82 }}
                        value={outSec}
                        disabled={!!activeVideo}
                        onChange={(e) => {
                          const v = round1(e.target.value);
                          setOutSec(Math.min(v, round1(dur || v)));
                          setLocalError('');
                        }}
                      />
                    </label>
                    {!activeVideo && (
                      <button type="button" className="small-btn" onClick={markOut}>📍 Lấy cuối</button>
                    )}

                    <span className="badge blue">
                      Độ dài chọn: {fmtTime(Math.max(0, outSec - inSec))}
                    </span>

                    {!activeVideo && (
                      <button
                        type="button"
                        style={{ marginLeft: 'auto' }}
                        disabled={!singleValid || busy}
                        onClick={addSegment}
                        title="Thêm đoạn đang chọn vào danh sách để ghép nhiều đoạn hoặc nhiều bài nhạc"
                      >
                        ➕ Thêm vào danh sách ghép
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="muted small">Chưa có file nhạc nào. Hãy tải lên 1 file MP3/M4A/WAV ở nút phía trên.</div>
            )}

            {/* Hộp xác nhận 2 bước khi gắn nhạc trực tiếp vào Video */}
            {activeVideo && confirmAttachOpen && (
              <div className="audio-confirm-box stack" ref={confirmBoxRef} style={{ gap: 10 }}>
                <b>🎵 Xác nhận ghép âm thanh vào video:</b>
                <div className="small">
                  🎬 <b>{activeVideo.name}</b> ({fmtTime(videoDur)}) + 🎵 <b>{srcAudio?.name}</b> (đoạn{' '}
                  <b style={{ color: '#9db2ff' }}>{fmtTime(inSec)} → {fmtTime(outSec)}</b>)
                </div>

                <div className="row" style={{ gap: 14 }}>
                  <label className="check small">
                    <input
                      type="radio"
                      checked={attachMixMode === 'replace'}
                      onChange={() => handleMixModeSwitch('replace')}
                    />
                    <span><b>Thay toàn bộ tiếng gốc</b> (mặc định)</span>
                  </label>
                  <label className="check small">
                    <input
                      type="radio"
                      checked={attachMixMode === 'mix'}
                      onChange={() => handleMixModeSwitch('mix')}
                    />
                    <span><b>Trộn với tiếng gốc</b></span>
                  </label>
                </div>

                {attachMixMode === 'mix' && (
                  <div className="grid2" style={{ gap: 10 }}>
                    <label className="small">
                      Âm lượng nhạc nền: <b>{attachMusicVolPct}%</b>
                      <input type="range" min={0} max={200} value={attachMusicVolPct} onChange={(e) => setAttachMusicVolPct(Number(e.target.value))} />
                    </label>
                    <label className="small">
                      Âm lượng tiếng gốc: <b>{attachOrigVolPct}%</b>
                      <input type="range" min={0} max={200} value={attachOrigVolPct} onChange={(e) => setAttachOrigVolPct(Number(e.target.value))} />
                    </label>
                  </div>
                )}

                <div className="row" style={{ gap: 10, alignItems: 'flex-end' }}>
                  <label style={{ flex: '1 1 220px' }}>
                    <span className="small">Tên video xuất ra (tuỳ chọn)</span>
                    <input
                      value={attachOutName}
                      onChange={(e) => setAttachOutName(e.target.value)}
                      placeholder={`${activeVideo.name} + ${srcAudio?.name || ''}`}
                      disabled={busy}
                    />
                  </label>
                  <label style={{ width: 130 }}>
                    <span className="small">Fade-out cuối (s)</span>
                    <input
                      type="number"
                      min={0}
                      max={5}
                      step={0.5}
                      value={attachFadeOut}
                      onChange={(e) => setAttachFadeOut(Number(e.target.value))}
                      disabled={busy}
                    />
                  </label>
                  <label className="check small" style={{ paddingBottom: 8 }}>
                    <input type="checkbox" checked={attachLoop} onChange={(e) => setAttachLoop(e.target.checked)} disabled={busy} />
                    <span>Tự lặp nếu nhạc ngắn</span>
                  </label>
                </div>

                <div className="row between">
                  <button type="button" disabled={busy} onClick={() => setConfirmAttachOpen(false)}>
                    Quay lại chỉnh đoạn
                  </button>
                  <button type="button" className="primary" disabled={busy} onClick={handleConfirmAttachVideo}>
                    {busy ? '⏳ Đang ghép nhạc vào video…' : '✅ Đồng ý — Ghép nhạc vào video luôn'}
                  </button>
                </div>
              </div>
            )}

            {/* Audio ẩn riêng để nghe thử đoạn hoặc playlist ghép */}
            <audio
              ref={segAudioRef}
              preload="auto"
              style={{ display: 'none' }}
              onLoadedMetadata={handleSegLoadedMetadata}
              onTimeUpdate={handleSegTimeUpdate}
              onEnded={() => {
                const st = segPlayRef.current;
                if (st?.mode === 'playlist' && st.index + 1 < segments.length) playSegmentAt(st.index + 1, 'playlist');
                else stopSegAudio();
              }}
            />

            {/* Danh sách ghép nhiều đoạn MP3 (chỉ hiện khi KHÔNG ở chế độ kéo video) */}
            {!activeVideo && (
              <>
                {segments.length === 0 ? (
                  <div className="muted small" style={{ background: 'var(--panel2)', padding: '8px 12px', borderRadius: 8 }}>
                    💡 <b>Chỉ cần bỏ dạo đầu / cắt 1 đoạn?</b> Chỉnh điểm <b>Bắt đầu / Kết thúc</b> rồi bấm <b>💾 Cắt &amp; Dùng nhạc này</b>. Muốn <b>kéo Video khớp beat &amp; ghép thẳng vào video</b>? Chọn Video ở hàng phía trên!
                  </div>
                ) : (
                  <div className="seg-editor-list stack" style={{ gap: 8 }}>
                    <div className="row between">
                      <b className="small">Danh sách ghép ({segments.length} đoạn · tổng {fmtTime(totalSegDur)})</b>
                      <div className="row gap-xs">
                        <button type="button" className="small-btn" onClick={togglePlayPlaylist}>
                          {segPlaying?.mode === 'playlist' ? '⏹ Dừng nghe ghép' : '▶ Nghe ghép thử cả danh sách'}
                        </button>
                        <button
                          type="button"
                          className="link small"
                          onClick={() => {
                            stopSegAudio();
                            setSegments([]);
                          }}
                        >
                          Xoá danh sách
                        </button>
                      </div>
                    </div>
                    {segments.map((seg, i) => {
                      const isPlayingThis = segPlaying?.mode === 'single' && segPlaying.index === i;
                      const isActivePlaylist = segPlaying?.mode === 'playlist' && segPlaying.index === i;
                      const segDur = Math.max(0, Number(seg.end) - Number(seg.start));
                      const maxDur = audiosById[seg.audioId]?.duration || Math.max(seg.end, 600);
                      return (
                        <div key={seg.key} className={'seg-editor-row row' + (isPlayingThis || isActivePlaylist ? ' playing' : '')}>
                          <b>#{i + 1}</b>
                          <span className="grow ellipsis" title={seg.audioName}>{seg.audioName}</span>
                          <input type="number" min={0} max={round1(maxDur)} step={0.1} style={{ width: 72, padding: '4px 6px' }} value={seg.start} onChange={(e) => updateSegment(i, { start: round1(e.target.value) })} />
                          <span className="muted">→</span>
                          <input type="number" min={0} max={round1(maxDur)} step={0.1} style={{ width: 72, padding: '4px 6px' }} value={seg.end} onChange={(e) => updateSegment(i, { end: Math.min(round1(maxDur), round1(e.target.value)) })} />
                          <span className="badge gray">{fmtTime(segDur)}</span>
                          <button type="button" className="small-btn" onClick={() => togglePlaySegment(i)}>{isPlayingThis ? '⏹' : '▶'}</button>
                          <button type="button" className="small-btn" disabled={i === 0} onClick={() => moveSegment(i, -1)}>↑</button>
                          <button type="button" className="small-btn" disabled={i === segments.length - 1} onClick={() => moveSegment(i, 1)}>↓</button>
                          <button type="button" className="small-btn danger" onClick={() => removeSegment(i)}>×</button>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="row" style={{ gap: 10 }}>
                  <label style={{ flex: '1 1 260px' }}>
                    <span className="small">Tên file nhạc mới (lưu vào thư viện)</span>
                    <input value={outName} onChange={(e) => setOutName(e.target.value)} placeholder={defaultPlaceholder} disabled={busy} />
                  </label>
                  <label style={{ minWidth: 230 }}>
                    <span className="small">Làm mượt điểm cắt (Fade)</span>
                    <select value={fadeMs} disabled={busy} onChange={(e) => setFadeMs(Number(e.target.value))}>
                      <option value={0}>Không fade (giữ nguyên nhịp)</option>
                      <option value={150}>Fade nhẹ 150ms (khuyên dùng)</option>
                      <option value={400}>Fade vừa 400ms</option>
                      <option value={800}>Fade sâu 800ms</option>
                    </select>
                  </label>
                </div>
              </>
            )}

            {(localError || error) && <div className="err">{localError || error}</div>}

            {/* Footer buttons */}
            <div className="row between">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  stopAllMedia();
                  onClose?.();
                }}
              >
                Huỷ
              </button>

              {activeVideo ? (
                <div className="row" style={{ gap: 8 }}>
                  <button type="button" className="small-btn" disabled={busy || !canExport} onClick={handleExport}>
                    💾 Chỉ lưu MP3 đoạn này
                  </button>
                  {!confirmAttachOpen && (
                    <button
                      type="button"
                      className="primary"
                      disabled={busy || !singleValid}
                      onClick={() => {
                        stopSyncedPreview();
                        setConfirmAttachOpen(true);
                        setTimeout(() => confirmBoxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50);
                      }}
                    >
                      🎵 Chọn âm thanh đoạn này để thêm vào video ({fmtTime(inSec)} → {fmtTime(outSec)})
                    </button>
                  )}
                </div>
              ) : (
                <button type="button" className="primary" disabled={busy || !canExport} onClick={handleExport}>
                  {busy
                    ? '⏳ Đang cắt ghép FFmpeg…'
                    : segments.length > 0
                      ? `💾 Ghép ${segments.length} đoạn & Dùng ngay (${fmtTime(totalSegDur)})`
                      : `💾 Cắt & Dùng nhạc này (${fmtTime(Math.max(0, outSec - inSec))})`}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
