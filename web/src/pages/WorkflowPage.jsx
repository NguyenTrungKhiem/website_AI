// Trang chạy 1 quy trình tự động (AI Dancing…). Giao diện dựng từ mô tả quy trình do server gửi (wf),
// nên thêm quy trình mới ở server/workflows là tự có trang riêng.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { AssetPicker, BackViewControl, CAPTION_COLORS, CAPTION_FONTS, CaptionModePicker, ConfirmButton, FileDrop, FlowImageModelBar, ImageZoom, JobCard, JobList, MAX_CAPTION_TEXT, PromptVersionPicker, SmartProductCodeField, cleanCaptionText, extractPrefixFromInput, fmt, isValidCode, normalizeCodeInput, useAction } from '../components.jsx';
import FashionSalesView from './FashionSalesView.jsx';
import MaleOutfits, { emptyLook } from './MaleOutfits.jsx';
import ModelOutfitsEditor, { emptyModelOutfit, validateModelOutfitsClient } from './ModelOutfitsEditor.jsx';
import SetPieces, { BOTTOM_LABELS } from './SetPieces.jsx';
import SunoAudioPanel from './SunoAudioPanel.jsx';
import ShopBatchPanel from './ShopBatchPanel.jsx';
import FbConceptPanel from './FbConceptPanel.jsx';
import VideoMotionLibraryPanel from './VideoMotionLibraryPanel.jsx';
import ExternalImagesPanel from './ExternalImagesPanel.jsx';
import TikTokSlidesModal from './TikTokSlidesModal.jsx';
import DancingPatchModal from './DancingPatchModal.jsx';
import { BADGE_FONTS, BADGE_FRAMES, BADGE_TONES, DEFAULT_BRAND_LOGO_POS, ensureBadgeFontLoaded, fontConfigOf, renderBadgeData, renderBadgePng, renderBrandTextData, renderBrandTextPng } from '../badgeRenderer.js';

function initInputsForWorkflow(wf, saved = {}) {
  const next = { ...(saved || {}) };
  if (wf?.modelOutfits) {
    if (!next.backgrounds && next.background) next.backgrounds = [next.background];
    if ((!Array.isArray(next.modelOutfits) || !next.modelOutfits.length) && Array.isArray(next.outfits) && next.outfits.length) {
      const slotKey = wf.modelOutfits.gender === 'female' ? 'dress' : 'set';
      next.modelOutfits = next.outfits.map((id, i) => ({ id: `o${i + 1}`, items: { [slotKey]: id }, style: '' }));
    }
    if (!Array.isArray(next.modelOutfits) || !next.modelOutfits.length) {
      next.modelOutfits = [emptyModelOutfit()];
    }
  }
  return next;
}

// siblings = các quy trình cùng nhóm tab (wf.tab.group, vd. không voice Nữ / Nam): hiện thanh tab trên đầu trang
export default function WorkflowPage({ state, refresh, go, wf, siblings = [] }) {
  if (wf?.id === 'video-thoi-trang') {
    return <FashionSalesView wf={wf} state={state} refresh={refresh} go={go} />;
  }

  const draftKey = `wf_draft_${wf.id}`;
  const savedWfDraft = useMemo(() => {
    try {
      const raw = localStorage.getItem(draftKey);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }, [draftKey]);

  const [sourceId, setSourceId] = useState(() => savedWfDraft?.sourceId || state.sources[0]?.id || null);
  const [clipIds, setClipIds] = useState(() => savedWfDraft?.clipIds || []);
  const [inputs, setInputs] = useState(() => initInputsForWorkflow(wf, savedWfDraft?.inputs));
  const [clipInputs, setClipInputs] = useState(() => savedWfDraft?.clipInputs || {}); // ảnh riêng từng đoạn: { [clipId]: { [key]: assetId } }
  const [options, setOptions] = useState(() => savedWfDraft?.options || Object.fromEntries(wf.options.map((o) => [o.key, o.default])));
  const [autoOpenRunId, setAutoOpenRunId] = useState(null);
  const { busy, error, run } = useAction();

  // Chế độ "Ảnh ngoài & Excel" (nạp ảnh ChatGPT / máy tính trực tiếp, 0s, không qua Google Flow)
  const isExternalImages = !!wf.externalImagesMode;
  // Tự động chọn KOL (kol-nu / kol-nam) & lấy con trỏ xoay vòng bối cảnh cho module Ảnh model mặc đồ
  const hasVisibleModelOutfits = !!wf.modelOutfits && !wf.modelOutfits.hidden;
  const isLookbook = hasVisibleModelOutfits && !isExternalImages;
  const lookbookOutfitLen = isLookbook && Array.isArray(inputs[wf.modelOutfits.key]) && inputs[wf.modelOutfits.key].length ? inputs[wf.modelOutfits.key].length : 5;
  const [autoSetup, setAutoSetup] = useState(null);
  const autoKolRef = useRef({});
  const refreshAutoSetup = (cnt = lookbookOutfitLen) => {
    if (!isLookbook) return;
    api.lookbookAutoSetup(wf.id, Math.max(1, cnt || 5)).then(setAutoSetup).catch(() => {});
  };
  useEffect(() => {
    refreshAutoSetup(lookbookOutfitLen);
  }, [wf.id, isLookbook, lookbookOutfitLen, state.assets.length, JSON.stringify(state.bgRotation?.[wf.id] || null)]);
  useEffect(() => {
    if (!isLookbook || !autoSetup?.kol?.assetId) return;
    const hasCurrentModel = inputs.model && state.assets.some((a) => a.id === inputs.model);
    if (!hasCurrentModel && !autoKolRef.current[wf.id]) {
      autoKolRef.current[wf.id] = true;
      setInputs((prev) => ({ ...(prev || {}), model: autoSetup.kol.assetId }));
    }
  }, [isLookbook, wf.id, autoSetup?.kol?.assetId, inputs.model, state.assets]);

  // Xoá bản nháp cũ nếu ô model của Bikini Concept từng lưu nhầm kol-nu.png (kind !== 'bikini-model')
  useEffect(() => {
    if (wf.id !== 'bikini-concept' || !inputs?.model) return;
    const asset = state.assets.find((a) => a.id === inputs.model);
    if (asset && asset.kind !== 'bikini-model') {
      setInputs((prev) => ({ ...(prev || {}), model: null }));
    }
  }, [wf.id, inputs?.model, state.assets]);

  // Tự động lưu nháp dữ liệu vào localStorage khi người dùng chọn/nhập
  useEffect(() => {
    try {
      localStorage.setItem(draftKey, JSON.stringify({ sourceId, clipIds, inputs, clipInputs, options }));
    } catch {}
  }, [draftKey, sourceId, clipIds, inputs, clipInputs, options]);

  const source = state.sources.find((s) => s.id === sourceId);
  const clips = useMemo(() => state.clips.filter((c) => c.sourceId === sourceId).slice().sort((a, b) => a.start - b.start), [state.clips, sourceId]);
  const runs = state.runs.filter((r) => r.workflow === wf.id);
  const engine = state.settings.engine;

  // Đổi video gốc -> chọn sẵn tất cả đoạn đã cắt
  useEffect(() => {
    if (!source && state.sources[0]) setSourceId(state.sources[0].id);
  }, [state.sources, source]);
  useEffect(() => setClipIds(clips.map((c) => c.id)), [sourceId, clips.length]);

  const redirectedRef = useRef(new Set());

  // Tự động chuyển sang trang Đăng video khi quy trình hoàn tất nếu bật tuỳ chọn autoPublish
  useEffect(() => {
    for (const r of runs) {
      if (
        r.status === 'done' &&
        r.merge?.status === 'done' &&
        r.options?.autoPublish &&
        !redirectedRef.current.has(r.id)
      ) {
        // Chỉ tự chuyển nếu hoàn thành gần đây (trong vòng 60 giây)
        const justFinished = r.finishedAt && (Date.now() - r.finishedAt < 60000);
        if (justFinished) {
          redirectedRef.current.add(r.id);
          go('publish', [r.merge.id]);
          break;
        }
      }
    }
  }, [runs, go]);

  const toggleClip = (id) => setClipIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const selectedClips = clips.filter((c) => clipIds.includes(c.id));
  const perClip = wf.perClipInputs || [];
  const noVideo = !!wf.noVideo; // quy trình chỉ làm ảnh / video không cần video gốc
  const selectedVideoMotion = useMemo(() => {
    if (!wf.videoMotionMode) return null;
    const mk = options?.motion;
    if (typeof mk !== 'string' || !mk.startsWith('lib:')) return null;
    const id = mk.slice(4);
    return (state.videoMotions || []).find((m) => m.id === id && m.gender === wf.videoMotionMode.gender) || null;
  }, [wf.videoMotionMode, options?.motion, state.videoMotions]);
  const lastAppliedMotionSigRef = useRef('');
  const pinnedBgId = wf.pinnedBackgroundId || null;
  const pinnedBgSyncedRef = useRef('');
  useEffect(() => {
    if (!pinnedBgId) return;
    const exists = state.assets.some((a) => a.id === pinnedBgId && !a.staging);
    if (!exists) return;
    const syncKey = `${wf.id}:${pinnedBgId}`;
    if (pinnedBgSyncedRef.current === syncKey) return;
    pinnedBgSyncedRef.current = syncKey;
    setInputs((prev) => ({ ...(prev || {}), background: pinnedBgId }));
    setOptions((prev) => ({ ...(prev || {}), useMotionBackground: false }));
  }, [wf.id, pinnedBgId, state.assets]);

  const applyRecommendedMotionOptions = (motion) => {
    const rec = motion?.recommendedOptions;
    if (!rec) return;
    setOptions((prev) => ({
      ...prev,
      duration: rec.duration || `${motion.recommendedDurationSec || 10}s`,
      autoSplitParts: rec.autoSplitParts ?? true,
      introBaseOutfit: Boolean(rec.introBaseOutfit),
      holdProductIntro: Boolean(rec.introBaseOutfit && rec.holdProductIntro),
      useMotionBackground: pinnedBgId ? false : (rec.useMotionBackground ?? (prev.useMotionBackground !== false)),
    }));
  };
  useEffect(() => {
    if (!selectedVideoMotion?.id || !selectedVideoMotion?.recommendedOptions) {
      lastAppliedMotionSigRef.current = '';
      return;
    }
    const sig = `${selectedVideoMotion.id}:${selectedVideoMotion.updatedAt || 0}`;
    if (lastAppliedMotionSigRef.current === sig) return;
    lastAppliedMotionSigRef.current = sig;
    applyRecommendedMotionOptions(selectedVideoMotion);
  }, [selectedVideoMotion?.id, selectedVideoMotion?.updatedAt]);
  const usingMotionAutoBg = Boolean(selectedVideoMotion && options.useMotionBackground !== false);
  const isLibFemaleStructured = Boolean(wf.videoMotionMode?.gender === 'female' && Array.isArray(wf.videoMotionMode?.slots) && selectedVideoMotion);
  const motionModelOutfits = useMemo(() => {
    if (!isLibFemaleStructured) return [];
    const list = Array.isArray(inputs.modelOutfits) && inputs.modelOutfits.length ? inputs.modelOutfits : [emptyModelOutfit()];
    return list.slice(0, 3);
  }, [isLibFemaleStructured, inputs.modelOutfits]);
  const motionOutfitConfig = useMemo(() => (
    isLibFemaleStructured
      ? { key: 'modelOutfits', gender: 'female', slots: wf.videoMotionMode.slots, stylePresets: wf.videoMotionMode.stylePresets || [] }
      : null
  ), [isLibFemaleStructured, wf.videoMotionMode]);
  const isEmpty = (inp) => (inp.multiple ? !(inputs[inp.key]?.length) : !inputs[inp.key]);
  const missing = wf.inputs.filter((i) => {
    if (wf.videoMotionMode && i.key === 'background') return !usingMotionAutoBg && isEmpty(i);
    if (isLibFemaleStructured && i.key === wf.codedInput) return false;
    return (i.required || i.requiredUi) && isEmpty(i);
  }).map((i) => i.label);
  if (isLibFemaleStructured && motionOutfitConfig) {
    for (const msg of validateModelOutfitsClient(motionOutfitConfig, motionModelOutfits, state.assets)) missing.push(msg);
  }
  if (selectedVideoMotion && selectedVideoMotion.analysisStatus !== 'done') {
    missing.push('Chờ Extension ChatGPT phân tích xong chuyển động đang chọn');
  }
  if (wf.sunoMode && (!options.audioId || !state.audios.some((a) => a.id === options.audioId))) {
    missing.push('File nhạc Suno (.mp3)');
  }
  const modelOutfitsKey = hasVisibleModelOutfits ? wf.modelOutfits.key : null;
  const modelOutfits = modelOutfitsKey
    ? (Array.isArray(inputs[modelOutfitsKey]) && inputs[modelOutfitsKey].length ? inputs[modelOutfitsKey] : [emptyModelOutfit()])
    : null;
  const isFbConcept = !!wf.fbConceptMode;
  const fbOutfitMode = (inputs.fbOutfitMode || options.outfitMode) === 'multi' ? 'multi' : 'single';
  const effectiveModelOutfits = (isFbConcept && fbOutfitMode === 'single' && modelOutfits)
    ? [modelOutfits[0] || emptyModelOutfit()]
    : modelOutfits;
  const selectedFbConcept = isFbConcept
    ? (state.fbConcepts || []).find((c) => c.id === inputs.fbConceptId && c.gender === wf.fbConceptMode.gender) || null
    : null;
  const fbSlideCount = selectedFbConcept
    ? (Array.isArray(inputs.fbPhotoIds) && inputs.fbPhotoIds.length
      ? selectedFbConcept.photos.filter((p) => inputs.fbPhotoIds.includes(p.id)).length
      : selectedFbConcept.selectedCount)
    : 0;
  if (isFbConcept) {
    if (!selectedFbConcept) missing.push('Concept Facebook trong kho');
    else if (fbSlideCount === 0) missing.push('Ảnh mẫu trong Concept Facebook');
  }
  if (hasVisibleModelOutfits) {
    for (const msg of validateModelOutfitsClient(wf.modelOutfits, effectiveModelOutfits, state.assets)) missing.push(msg);
  }
  // Quy trình cần ảnh mặt sau cho từng trang phục: chưa chọn và cũng chưa có ảnh mặt sau tạo từ ảnh đó -> chưa chạy được
  // (bỏ qua khi dùng Kho Chuyển Động Nữ có Bộ trang phục thông minh — hệ thống tự tạo ảnh Look mặt sau 0 credit khi cần!)
  if (wf.backInput && wf.codedInput && !isLibFemaleStructured && !(selectedVideoMotion && selectedVideoMotion.hasBackView === false)) {
    const backOf = (frontId) => inputs[wf.backInput]?.[frontId] || state.assets.find((a) => a.fromAssetId === frontId && (a.isBackView || /Mặt sau Flow/.test(a.name || '')))?.id;
    (inputs[wf.codedInput] || []).forEach((id, i) => { if (!backOf(id)) missing.push(`Mặt sau trang phục ${i + 1}`); });
  }
  // Tuỳ chọn đang chọn có ràng buộc riêng (vd. Chuyển động 3: ĐÚNG 2 trang phục, chỉ có bản 15s): giới hạn ô chọn trang phục,
  // báo thiếu / thừa, và chỉ cho chọn các thời lượng chuyển động đó có
  // Giá trị đang chọn của tuỳ chọn dạng danh sách; giá trị không còn trong danh sách (nháp cũ, vd. Chuyển động 5 đã chuyển
  // sang tab Nam) thì về mặc định. Riêng `motion = 'lib:<id>'` được giữ nguyên nếu mẫu còn trong kho.
  const choiceOf = (o) => {
    const v = options[o.key] ?? o.default;
    if (o.key === 'motion' && typeof v === 'string' && v.startsWith('lib:') && selectedVideoMotion) return v;
    return o.options.some((x) => (typeof x === 'string' ? x : x.value) === v) ? v : o.default;
  };
  const validOptions = { ...options, ...Object.fromEntries(wf.options.filter((o) => Array.isArray(o.options)).map((o) => [o.key, choiceOf(o)])) };
  const rule = wf.options
    .map((o) => (Array.isArray(o.options) ? o.options.find((x) => typeof x === 'object' && x.value === validOptions[o.key]) : null))
    .find((x) => x && x.minOutfits) || null;
  const ruleName = rule ? rule.label.split(' – ')[0] : '';
  const ruleNeed = rule ? (rule.minOutfits === rule.maxOutfits ? `đúng ${rule.minOutfits}` : `${rule.minOutfits}–${rule.maxOutfits}`) : '';
  const pickedCount = wf.codedInput ? inputs[wf.codedInput]?.length || 0 : 0;
  if (rule && pickedCount > 0 && (pickedCount < rule.minOutfits || pickedCount > rule.maxOutfits)) {
    missing.push(`${ruleName} cần ${ruleNeed} trang phục (đang chọn ${pickedCount})`);
  }
  const allowedDurations = rule?.durations || null; // [] = chuyển động 2 phân cảnh, không dùng ô Thời lượng
  const effectiveOptions = allowedDurations?.length && !allowedDurations.includes(validOptions.duration)
    ? { ...validOptions, duration: allowedDurations[0] }
    : validOptions;
  // Chữ trên video: với Kho Chuyển Động (lib:) mặc định 'none' (Không chữ); chuyển động cũ mặc định 'code' (Mã sản phẩm)
  const isLibMotion = typeof validOptions.motion === 'string' && validOptions.motion.startsWith('lib:');
  const captionMode = wf.captionModes ? (options.captionMode || (isLibMotion ? 'none' : 'code')) : null;
  const captionFont = options.captionFont || 'serif';
  const captionColor = options.captionColor || 'white';
  const firstOutfit = wf.codedInput && inputs[wf.codedInput]?.[0];
  if (isLibFemaleStructured && captionMode === 'text' && !cleanCaptionText(motionModelOutfits[0]?.text).trim()) missing.push('Chữ trên video (Bộ #1)');
  else if (!isLibFemaleStructured && captionMode === 'text' && firstOutfit && !cleanCaptionText(options.captionTexts?.[firstOutfit]).trim()) missing.push('Chữ trên video (bộ 1)');
  // Quy trình có khối outfit nhiều món (tab Nam): inputs[key] = [{ items, style, main, text }], luôn có ít nhất 1 outfit
  const looksKey = wf.outfitSets?.key || null;
  const looks = looksKey ? (Array.isArray(inputs[looksKey]) && inputs[looksKey].length ? inputs[looksKey] : [emptyLook()]) : null;
  // Số outfit tối đa có thể khác theo thời lượng (vd. Chuyển động Nam 2: 10s tối đa 4, 15s tối đa 6)
  const maxLooks = rule?.maxOutfitsByDuration?.[effectiveOptions.duration] || rule?.maxOutfits || 3;
  if (looks && looks.length > maxLooks) missing.push(`${ruleName}${rule?.maxOutfitsByDuration ? ` bản ${effectiveOptions.duration}` : ''} nhận tối đa ${maxLooks} outfit (đang có ${looks.length})`);
  if (looks && captionMode === 'text' && !cleanCaptionText(looks[0]?.text).trim()) missing.push('Chữ trên video (outfit 1)');
  const outfitCount = isFbConcept
    ? fbSlideCount
    : modelOutfits
      ? modelOutfits.length
      : wf.inputs.find((i) => i.multiple)
        ? (inputs[wf.inputs.find((i) => i.multiple).key]?.length || 0)
        : 0;
  const missingClips = perClip.length
    ? selectedClips.filter((c) => perClip.some((inp) => inp.required && !clipInputs[c.id]?.[inp.key])).length
    : 0;

  const start = (overrideInputs = null) =>
    run(async () => {
      const cleanOverride = overrideInputs && typeof overrideInputs === 'object' && !overrideInputs.nativeEvent && !overrideInputs.preventDefault ? overrideInputs : null;
      const base = cleanOverride || inputs;
      const payloadInputs = modelOutfitsKey
        ? { ...base, [modelOutfitsKey]: cleanOverride?.[modelOutfitsKey] || effectiveModelOutfits }
        : isLibFemaleStructured
          ? { ...base, modelOutfits: motionModelOutfits }
          : looksKey
            ? { ...base, [looksKey]: looks }
            : base;
      const payloadOptions = wf.captionModes
        ? { ...effectiveOptions, captionMode, ...(captionMode !== 'none' ? { captionFont, captionColor } : {}) }
        : effectiveOptions;
      const created = await api.createRun({ workflowId: wf.id, sourceId, clipIds, inputs: payloadInputs, clipInputs, options: payloadOptions });
      await refresh();
      return created;
    });

  if (isExternalImages) {
    return (
      <section>
        {siblings.length > 1 && (
          <div className="tabs wf-tabs" role="tablist" aria-label="Chọn tab của quy trình">
            {siblings.map((sib) => (
              <button key={sib.id} type="button" role="tab" aria-selected={sib.id === wf.id} className={sib.id === wf.id ? 'on' : ''} onClick={() => go('wf:' + sib.id)}>
                {sib.tab?.label || sib.name}
              </button>
            ))}
          </div>
        )}
        <h1>{wf.icon} {wf.tab ? `${wf.tab.title} – ${wf.tab.label}` : wf.name}</h1>
        <p className="muted">{wf.description}</p>

        <ExternalImagesPanel
          gender={wf.externalImagesMode.gender}
          state={state}
          refresh={refresh}
          onCreated={(runId) => setAutoOpenRunId(runId)}
        />

        <h2>Các bộ ảnh đã nạp ({runs.length})</h2>
        {runs.length === 0 ? (
          <p className="muted">Chưa có bộ ảnh ngoài nào. Chọn ảnh ChatGPT ở khung trên rồi bấm tạo bộ ảnh.</p>
        ) : (
          runs.map((r) => (
            <RunCard
              key={r.id}
              run={r}
              state={state}
              refresh={refresh}
              go={go}
              autoOpenProducts={autoOpenRunId === r.id}
              onAutoOpened={() => setAutoOpenRunId(null)}
            />
          ))
        )}
      </section>
    );
  }

  const isVideoNoVoice = wf.id === 'video-thoi-trang-khong-voice' || wf.id === 'video-thoi-trang-khong-voice-nam';
  const videoNoVoiceMode = !isVideoNoVoice
    ? null
    : wf.id === 'video-thoi-trang-khong-voice-nam'
      ? 'male-looks'
      : (isLibFemaleStructured ? 'model-outfits' : 'flat-outfits');
  const videoNoVoiceMaxOutfits = videoNoVoiceMode === 'flat-outfits' ? (rule?.maxOutfits || 4) : 3;
  const videoNoVoiceSlots = wf.id === 'video-thoi-trang-khong-voice-nam'
    ? (wf.outfitSets?.slots || [])
    : (wf.videoMotionMode?.slots || []);

  return (
    <section>
      {siblings.length > 1 && (
        <div className="tabs wf-tabs" role="tablist" aria-label="Chọn tab của quy trình">
          {siblings.map((sib) => (
            <button key={sib.id} type="button" role="tab" aria-selected={sib.id === wf.id} className={sib.id === wf.id ? 'on' : ''} onClick={() => go('wf:' + sib.id)}>
              {sib.tab?.label || sib.name}
            </button>
          ))}
        </div>
      )}
      <h1>{wf.icon} {wf.tab ? `${wf.tab.title} – ${wf.tab.label}` : wf.name}</h1>
      <p className="muted">{wf.description}</p>
      <p className="small muted">
        {wf.id === 'bikini-concept'
          ? <>Đang chạy Bán tự động: <b>Tách nền = Google Flow tự động</b> · <b>Phân tích &amp; tạo ảnh Bikini = ChatGPT trên Chrome cá nhân của bạn (0% Cloudflare)</b></>
          : <>Đang tạo bằng: <b>{engine === 'mock' ? 'engine giả (thử nghiệm)' : 'Google Flow tự động'}</b></>}
        {' · '}<a onClick={() => go('settings')}>cài đặt</a>
      </p>
      {engine !== 'mock' && <FlowImageModelBar state={state} refresh={refresh} />}

      {!noVideo && <div className="card stack">
        <div className="row between">
          <b>1. Video gốc và các đoạn đã cắt ({clipIds.length}/{clips.length})</b>
          <div className="row">
            <select value={sourceId || ''} onChange={(e) => setSourceId(e.target.value)}>
              {state.sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <a onClick={() => setClipIds(clips.map((c) => c.id))}>Chọn tất cả</a>
            <a onClick={() => setClipIds([])}>Bỏ chọn</a>
          </div>
        </div>
        {!source ? (
          <p className="muted">Chưa có video gốc. <a onClick={() => go('cut')}>Tải và cắt video trước</a>.</p>
        ) : clips.length === 0 ? (
          <p className="muted">Video này chưa cắt đoạn nào. <a onClick={() => go('cut')}>Sang trang Cắt video</a>.</p>
        ) : (
          <div className="thumbs">
            {clips.map((c) => (
              <div key={c.id} className={'thumb wide' + (clipIds.includes(c.id) ? ' selected' : '')} onClick={() => toggleClip(c.id)} title={c.name}>
                <img src={c.thumbUrl} alt="" />
                <span className="cap">{c.name} · {fmt(c.end - c.start)}</span>
              </div>
            ))}
          </div>
        )}
        {perClip.length > 0 && selectedClips.length > 0 && (
          <ClipInputsTable
            clips={selectedClips}
            perClipInputs={perClip}
            value={clipInputs}
            onChange={setClipInputs}
            state={state}
            refresh={refresh}
          />
        )}
      </div>}

      {wf.videoMotionMode && (
        <VideoMotionLibraryPanel
          gender={wf.videoMotionMode.gender}
          state={state}
          refresh={refresh}
          options={effectiveOptions}
          setOptions={setOptions}
          pinnedBackgroundId={pinnedBgId}
        />
      )}

      <div className="card stack">
        <b>{noVideo ? '1' : '2'}. Ảnh tham chiếu</b>
        {isVideoNoVoice && (
          <ShopBatchPanel
            wfId={wf.id}
            gender={wf.id === 'video-thoi-trang-khong-voice-nam' ? 'male' : 'female'}
            slots={videoNoVoiceSlots}
            state={state}
            refresh={refresh}
            inputs={inputs}
            setInputs={setInputs}
            modelOutfits={videoNoVoiceMode === 'model-outfits' ? motionModelOutfits : []}
            autoSetup={autoSetup}
            onStartRun={start}
            videoNoVoiceMode={videoNoVoiceMode}
            maxOutfits={videoNoVoiceMaxOutfits}
            emptyLookFn={emptyLook}
          />
        )}
        <div className="grid2">
          {wf.inputs.map((inp) => {
            // Ô trang phục: số ảnh tối đa và chữ "chọn 1–4" theo chuyển động đang chọn (vd. Chuyển động 3: đúng 2)
            const limited = rule && inp.key === wf.codedInput;
            // Chuyển động đồ bộ: ô trang phục thay bằng khối riêng (ô Áo, ô Quần / Váy, tách ảnh đồ bộ) ở ngay dưới
            if (limited && rule.set) return null;
            // Khi dùng Kho Chuyển Động Nữ: thay ô chọn ảnh phẳng bằng khối Bộ trang phục thông minh (ModelOutfitsEditor)
            if (isLibFemaleStructured && inp.key === wf.codedInput) return null;
            const max = limited ? Math.min(inp.max || rule.maxOutfits, rule.maxOutfits) : inp.max;
            // Chuyển động cần đúng món theo thứ tự (đồ bộ): ghi rõ ảnh 1 = áo, ảnh 2 = quần / váy
            const label = (limited ? inp.label.replace(/chọn \d+[–-]\d+/, `chọn ${ruleNeed}`) : inp.label)
              + (limited && rule.outfitLabels ? ` — ${rule.outfitLabels.map((l, i) => `ảnh ${i + 1} = ${l.toUpperCase()}`).join(', ')}` : '');
            return (
              <div key={inp.key} className="stack" style={{ gap: 6 }}>
                {isLookbook && inp.key === 'backgrounds' && (
                  <div className="bg-rotation-bar">
                    <div className="small">
                      <b>🔄 Xoay vòng bối cảnh ({wf.tab?.label || 'Tab'}):</b>{' '}
                      {autoSetup?.backgrounds?.total > 0 ? (
                        <>
                          tiếp theo <b>#{autoSetup.backgrounds.startNumber}–#{autoSetup.backgrounds.endNumber}</b> / {autoSetup.backgrounds.total} cảnh (ưu tiên bản sạch)
                        </>
                      ) : (
                        <span className="muted">chưa có bối cảnh</span>
                      )}
                    </div>
                    <div className="row gap-xs">
                      {autoSetup?.backgrounds?.ids?.length > 0 && (
                        <button
                          type="button"
                          className="small-btn primary-outline"
                          onClick={() => setInputs((s) => ({ ...s, backgrounds: autoSetup.backgrounds.ids.slice() }))}
                          title="Chọn đúng bộ bối cảnh tăng dần tiếp theo theo số Bộ trang phục"
                        >
                          Chọn nhanh {autoSetup.backgrounds.ids.length} cảnh tiếp theo
                        </button>
                      )}
                      {autoSetup?.backgrounds?.total > 0 && (
                        <button
                          type="button"
                          className="small-btn"
                          disabled={busy}
                          onClick={() => run(async () => {
                            const next = await api.resetLookbookBackgrounds(wf.id, 0);
                            setAutoSetup(next);
                            if (next?.backgrounds?.ids?.length) {
                              setInputs((s) => ({ ...s, backgrounds: next.backgrounds.ids.slice() }));
                            }
                            await refresh();
                          })}
                          title="Đưa con trỏ xoay vòng bối cảnh của tab này về lại #1"
                        >
                          ↺ Về #1
                        </button>
                      )}
                    </div>
                  </div>
                )}
                {wf.videoMotionMode && inp.key === 'background' && pinnedBgId && !usingMotionAutoBg && (
                  <div className="bg-rotation-bar" style={{ background: 'rgba(16, 185, 129, 0.12)', borderColor: 'rgba(16, 185, 129, 0.4)' }}>
                    <div className="small">
                      📌 Đang ghim cố định bối cảnh riêng cho Tab Nữ (không dùng nền video gốc để tránh bản quyền).
                    </div>
                  </div>
                )}
                {wf.videoMotionMode && inp.key === 'background' && usingMotionAutoBg && (
                  <div className="bg-rotation-bar" style={{ background: 'rgba(99, 102, 241, 0.12)', borderColor: 'rgba(99, 102, 241, 0.35)' }}>
                    <div className="small">
                      ✨ Đang tự lấy bối cảnh từ video mẫu <b>«{selectedVideoMotion.title}»</b>
                      {selectedVideoMotion.hasCleanedBg ? ' (đã cache nền sạch — 0 giây)' : ' (Flow tự xoá người 0 credit ở lần đầu)'}. Chọn ảnh khác bên dưới nếu muốn ghi đè.
                    </div>
                  </div>
                )}
                <AssetPicker
                  kind={inp.kind}
                  label={label + ((inp.required || inp.requiredUi || (wf.videoMotionMode && inp.key === 'background' && !usingMotionAutoBg)) ? ' *' : '')}
                  assets={state.assets}
                  multiple={!!inp.multiple}
                  hide={inp.hideBackViews ? (a) => a.isBackView || /Mặt sau Flow/.test(a.name || '') : null}
                  workflowId={wf.id}
                  pinnedIds={inp.key === 'background' && pinnedBgId ? [pinnedBgId] : null}
                  value={inputs[inp.key] || (inp.multiple ? [] : null)}
                  onChange={(v) => setInputs((s) => ({ ...s, [inp.key]: inp.multiple && max && Array.isArray(v) ? v.slice(0, max) : v }))}
                  refresh={refresh}
                  state={state}
                />
              </div>
            );
          })}
        </div>
        {rule?.set && wf.codedInput && (
          <SetPieces
            wfId={wf.id}
            codedKey={wf.codedInput}
            inputs={inputs}
            setInputs={setInputs}
            bottomType={effectiveOptions.bottomType}
            onBottomType={(v) => setOptions((s) => ({ ...s, bottomType: v }))}
            state={state}
            refresh={refresh}
          />
        )}
        {isLibFemaleStructured && motionOutfitConfig && (
          <div className="stack" style={{ gap: 8 }}>
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div className="small">
                <b>👗 Bộ trang phục cho video (chọn 1–3 bộ)</b>
                <span className="muted"> — thiếu món nào AI tự phối ở bước Ảnh Look (0 credit), giữ nguyên 1:1 mặt & vóc dáng KOL/KOC.</span>
              </div>
              {captionMode && (
                <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <CaptionModePicker
                    value={captionMode}
                    onChange={(m) => setOptions((s) => ({ ...s, captionMode: m }))}
                  />
                  {captionMode !== 'none' && (
                    <>
                      <select
                        value={captionFont}
                        onChange={(e) => setOptions((s) => ({ ...s, captionFont: e.target.value }))}
                        title="Font chữ in trên video"
                        style={{ padding: '4px 8px', fontSize: 12 }}
                      >
                        {CAPTION_FONTS.map((f) => <option key={f.value} value={f.value}>Font: {f.label}</option>)}
                      </select>
                      <select
                        value={captionColor}
                        onChange={(e) => setOptions((s) => ({ ...s, captionColor: e.target.value }))}
                        title="Màu chữ in trên video"
                        style={{ padding: '4px 8px', fontSize: 12 }}
                      >
                        {CAPTION_COLORS.map((c) => <option key={c.value} value={c.value}>Màu: {c.label}</option>)}
                      </select>
                      <span
                        title="Xem trước màu chữ"
                        style={{
                          display: 'inline-block',
                          width: 16,
                          height: 16,
                          borderRadius: 4,
                          border: '1px solid rgba(255,255,255,0.35)',
                          background: CAPTION_COLORS.find((c) => c.value === captionColor)?.swatch || '#ffffff',
                        }}
                      />
                    </>
                  )}
                </div>
              )}
            </div>
            <ModelOutfitsEditor
              config={motionOutfitConfig}
              value={motionModelOutfits}
              captionMode={captionMode}
              onChange={(v) => {
                const next = Array.isArray(v) ? v.slice(0, 3) : [emptyModelOutfit()];
                setInputs((s) => ({ ...s, modelOutfits: next }));
              }}
              state={state}
              refresh={refresh}
            />
          </div>
        )}
        {!isLibFemaleStructured && wf.codedInput && (inputs[wf.codedInput]?.length || 0) > 0 && (
          <OutfitCodes
            ids={inputs[wf.codedInput]}
            backs={wf.backInput ? inputs[wf.backInput] || {} : null}
            onBacks={wf.backInput ? (v) => setInputs((s) => ({ ...s, [wf.backInput]: v })) : null}
            caption={captionMode ? { mode: captionMode, texts: options.captionTexts || {} } : null}
            onCaption={(patch) => setOptions((s) => ({ ...s, ...patch }))}
            // đồ bộ: tên từng dòng theo ô đang có ảnh (Áo / Quần hoặc Váy)
            labels={rule?.set
              ? [inputs.setTop && 'Áo', inputs.setBottom && (BOTTOM_LABELS[effectiveOptions.bottomType] || 'Quần')].filter(Boolean)
              : rule?.outfitLabels || null}
            isSet={!!rule?.set}
            gender={wf.id.includes('-nam') ? 'male' : 'female'}
            state={state}
            refresh={refresh}
          />
        )}
        {looks && (
          <div className="stack" style={{ gap: 8 }}>
            {isLibMotion && captionMode && captionMode !== 'none' && (
              <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <small className="muted">Kiểu chữ in trên video:</small>
                <select
                  value={captionFont}
                  onChange={(e) => setOptions((s) => ({ ...s, captionFont: e.target.value }))}
                  title="Font chữ in trên video"
                  style={{ padding: '4px 8px', fontSize: 12 }}
                >
                  {CAPTION_FONTS.map((f) => <option key={f.value} value={f.value}>Font: {f.label}</option>)}
                </select>
                <select
                  value={captionColor}
                  onChange={(e) => setOptions((s) => ({ ...s, captionColor: e.target.value }))}
                  title="Màu chữ in trên video"
                  style={{ padding: '4px 8px', fontSize: 12 }}
                >
                  {CAPTION_COLORS.map((c) => <option key={c.value} value={c.value}>Màu: {c.label}</option>)}
                </select>
                <span
                  title="Xem trước màu chữ"
                  style={{
                    display: 'inline-block',
                    width: 16,
                    height: 16,
                    borderRadius: 4,
                    border: '1px solid rgba(255,255,255,0.35)',
                    background: CAPTION_COLORS.find((c) => c.value === captionColor)?.swatch || '#ffffff',
                  }}
                />
              </div>
            )}
            <MaleOutfits
              slots={wf.outfitSets.slots}
              value={looks}
              onChange={(v) => setInputs((st) => ({ ...st, [looksKey]: typeof v === 'function' ? v(st[looksKey]) : v }))}
              modelId={inputs.model || null}
              wfId={wf.id}
              bag={rule ? (rule.bag ?? true) : true}
              bagNote={rule?.bagNote || null}
              motion={rule?.value || null}
              backOutfits={rule?.backOutfits?.[rule?.dynamic ? 'auto' : effectiveOptions.duration]?.[looks.length] ?? null}
              max={maxLooks}
              captionMode={captionMode || 'none'}
              onCaptionMode={(v) => setOptions((st) => ({ ...st, captionMode: v }))}
              state={state}
              refresh={refresh}
            />
          </div>
        )}
        {wf.fbConceptMode && (
          <FbConceptPanel
            wfId={wf.id}
            gender={wf.fbConceptMode.gender}
            analyzer={wf.fbConceptMode.analyzer || 'gemini'}
            state={state}
            refresh={refresh}
            inputs={inputs}
            setInputs={setInputs}
            options={options}
            setOptions={setOptions}
          />
        )}
        {hasVisibleModelOutfits && (
          <>
            <ShopBatchPanel
              wfId={wf.id}
              gender={wf.modelOutfits.gender}
              slots={wf.modelOutfits.slots}
              state={state}
              refresh={refresh}
              inputs={inputs}
              setInputs={setInputs}
              modelOutfits={effectiveModelOutfits}
              autoSetup={autoSetup}
              onRefreshAuto={refreshAutoSetup}
              onStartRun={start}
              isFbConcept={isFbConcept}
              fbOutfitMode={fbOutfitMode}
              onChangeFbOutfitMode={(mode) => {
                setInputs((s) => ({ ...s, fbOutfitMode: mode }));
                setOptions((o) => ({ ...o, outfitMode: mode }));
              }}
            />
            <ModelOutfitsEditor
              config={wf.modelOutfits}
              value={effectiveModelOutfits}
              singleModeSlideCount={isFbConcept && fbOutfitMode === 'single' ? fbSlideCount : 0}
              onChange={(v) => setInputs((s) => {
                if (isFbConcept && fbOutfitMode === 'single') {
                  const prev = Array.isArray(s[wf.modelOutfits.key]) ? s[wf.modelOutfits.key] : [];
                  const nextFirst = Array.isArray(v) && v.length ? v[0] : emptyModelOutfit();
                  return { ...s, [wf.modelOutfits.key]: [nextFirst, ...prev.slice(1)] };
                }
                return { ...s, [wf.modelOutfits.key]: v };
              })}
              state={state}
              refresh={refresh}
            />
          </>
        )}
      </div>

      {wf.promptWriter && (
        <ExercisePromptBox
          wf={wf}
          value={{ exercise: options.exercise || '', prompt: options.customPrompt || '', note: options.exerciseNote || '' }}
          onChange={(patch) => setOptions((s) => ({ ...s, ...patch }))}
        />
      )}

      {wf.sunoMode && (
        <SunoAudioPanel
          state={state}
          refresh={refresh}
          wf={wf}
          options={effectiveOptions}
          onChange={(patch) => setOptions((s) => ({ ...s, ...patch }))}
        />
      )}

      <div className="card stack">
        <b>{noVideo ? (wf.sunoMode ? '3' : '2') : '3'}. Tuỳ chọn</b>
        {wf.options.map((o) => {
          // Ô "Thời lượng": chỉ hiện các bản chuyển động đang chọn có; chuyển động 2 phân cảnh (không có bản nào) thì ẩn
          const isDuration = o.key === 'duration' && allowedDurations;
          if (isDuration && !allowedDurations.length) {
            // Chuyển động thời lượng tự tính (vd. Chuyển động Nam 2): hiện số giây theo số outfit, giống server (dynamicSeconds)
            const dyn = rule?.dynamic;
            if (!dyn || !looks) return null;
            const n = Math.max(1, looks.length);
            const sec = Math.min(dyn.max, Math.max(3, Math.ceil(dyn.intro + dyn.per * (n - 1) - 1e-6)));
            const per = n > 1 ? String(Math.round(((sec - dyn.intro) / (n - 1)) * 100) / 100).replace('.', ',') : null;
            return (
              <small key={o.key} className="muted" style={{ display: 'block' }}>
                ⏱ Thời lượng video tự tính theo số outfit: <b>{n} outfit → {sec}s</b>
                {per ? ` (mở đầu ${String(dyn.intro).replace('.', ',')}s + ${n - 1} outfit × ~${per}s)` : ' (chỉ đoạn mở đầu)'}
                . Cần mô hình Omni 1.2 Flash (chọn độ dài 3–{dyn.max}s từng giây).
              </small>
            );
          }
          // showFor: tuỳ chọn chỉ dùng cho một số lựa chọn của tuỳ chọn khác (vd. món dưới / màu quần gym chỉ cho Chuyển động 5 – đồ bộ)
          if (o.key === 'useMotionBackground' && !selectedVideoMotion) return null;
          if (o.key === 'autoSplitParts' && !(selectedVideoMotion && (selectedVideoMotion.recommendedOptions?.partCount || 1) > 1)) return null;
          if (o.key === 'introBaseOutfit' && !selectedVideoMotion) return null;
          if (o.key === 'holdProductIntro' && (!selectedVideoMotion || !options.introBaseOutfit)) return null;
          if (o.key === 'reviewLook' && !selectedVideoMotion) return null;
          if (isDuration && isLibMotion && options.autoSplitParts !== false && (selectedVideoMotion?.recommendedOptions?.partCount || 1) > 1) {
            const sp = selectedVideoMotion.recommendedOptions.splitPlan || [];
            return (
              <small key={o.key} className="muted" style={{ display: 'block' }}>
                ✂ Video mẫu dài {Number(selectedVideoMotion.durationSec || 0).toFixed(1)}s → tự tách <b>{sp.length} đoạn ≤10s</b>: {sp.map((p, idx) => `Đoạn ${idx + 1} (${p.duration})`).join(' + ')} (tắt ô &quot;Tự tách nhiều đoạn&quot; bên dưới nếu muốn ép chạy 1 đoạn 15s).
              </small>
            );
          }
          if (o.showFor && !Object.entries(o.showFor).every(([k, vals]) => vals.includes(effectiveOptions[k]))) return null;
          if (o.inline) return null; // tuỳ chọn đã có nút chọn ngay ở khối khác (vd. "Món dưới là" trong khối Đồ bộ)
          // Tuỳ chọn dạng ô nhập chữ ngắn (type: 'text')
          if (o.type === 'text') {
            return (
              <label key={o.key} className="row" style={{ gap: 8, alignItems: 'center' }}>
                <span style={{ flex: '0 0 auto' }}>{o.label}</span>
                <input
                  style={{ flex: '0 1 220px', minWidth: 0 }}
                  maxLength={o.maxLength || 60}
                  placeholder={o.placeholder || ''}
                  value={options[o.key] ?? o.default ?? ''}
                  onChange={(e) => setOptions((s) => ({ ...s, [o.key]: e.target.value }))}
                />
              </label>
            );
          }
          const choices = Array.isArray(o.options) && isDuration ? o.options.filter((opt) => allowedDurations.includes(typeof opt === 'string' ? opt : opt.value)) : o.options;
          return Array.isArray(o.options) ? (
            // Tuỳ chọn dạng chọn 1 trong danh sách (vd. Chuyển động, Mô hình Flow, Nền tảng tạo video)
            <React.Fragment key={o.key}>
              <label className="row" style={{ gap: 8, alignItems: 'center' }}>
                <span style={{ flex: '0 0 auto' }}>{o.label}</span>
                {/* tên chuyển động dài: ô chọn co theo khung, không đẩy cả trang tràn ngang */}
                <select style={{ flex: '1 1 0', minWidth: 0, maxWidth: '100%' }} value={effectiveOptions[o.key] ?? o.default ?? ''} onChange={(e) => setOptions((s) => ({ ...s, [o.key]: e.target.value }))}>
                  {o.key === 'motion' && selectedVideoMotion && (
                    <option value={`lib:${selectedVideoMotion.id}`}>🎬 {selectedVideoMotion.title} (Kho mẫu)</option>
                  )}
                  {choices.map((opt) => {
                    const v = typeof opt === 'string' ? opt : opt.value;
                    return <option key={v} value={v}>{typeof opt === 'string' ? opt : opt.label}</option>;
                  })}
                </select>
              </label>
              {o.key === 'motion' && selectedVideoMotion?.recommendedOptions && (() => {
                const rec = selectedVideoMotion.recommendedOptions;
                const splitPlan = rec.splitPlan || [];
                const isDiff = Boolean(options.introBaseOutfit) !== Boolean(rec.introBaseOutfit)
                  || Boolean(options.holdProductIntro) !== Boolean(rec.holdProductIntro)
                  || (splitPlan.length > 1 && (options.autoSplitParts !== false) !== Boolean(rec.autoSplitParts))
                  || (effectiveOptions.duration && rec.duration && effectiveOptions.duration !== rec.duration);
                return (
                  <div
                    className="row"
                    style={{
                      gap: 6,
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      padding: '7px 10px',
                      borderRadius: 8,
                      fontSize: 12,
                      background: 'rgba(99, 102, 241, 0.12)',
                      border: '1px solid rgba(99, 102, 241, 0.35)',
                    }}
                  >
                    <span>✨ <b>Hồ sơ tự nhận diện:</b></span>
                    <span className="motion-chip" style={rec.introBaseOutfit ? { background: 'rgba(168,85,247,0.2)' } : { background: 'rgba(34,197,94,0.18)' }}>
                      {rec.introBaseOutfit ? '🪄 Mở đầu đồ mặc định → biến hình' : '👗 Mặc sẵn sản phẩm từ 0.0s'}
                    </span>
                    {rec.holdProductIntro && <span className="motion-chip">🛍 Cầm sản phẩm rời</span>}
                    {rec.startsFromBack && <span className="motion-chip">🔄 Mở đầu quay lưng</span>}
                    {rec.hasBackView && <span className="motion-chip">🔁 Có quay lưng</span>}
                    {rec.hasBag && <span className="motion-chip">👜 Có túi</span>}
                    {splitPlan.length > 1 ? (
                      <span className="motion-chip" style={{ background: 'rgba(14,165,233,0.2)' }}>
                        ✂ {splitPlan.length} đoạn: {splitPlan.map((p) => p.duration).join(' + ')}
                      </span>
                    ) : (
                      <span className="motion-chip">⏱ {rec.duration}</span>
                    )}
                    {selectedVideoMotion.refinedBy === 'Antigravity' && (
                      <span className="motion-chip" style={{ background: 'rgba(234,179,8,0.2)' }}>✨ Antigravity ✓</span>
                    )}
                    {isDiff && (
                      <button
                        type="button"
                        className="small-btn"
                        style={{ marginLeft: 'auto', padding: '2px 8px', fontSize: 11 }}
                        onClick={() => applyRecommendedMotionOptions(selectedVideoMotion)}
                      >
                        ↺ Áp lại gợi ý
                      </button>
                    )}
                  </div>
                );
              })()}
              {o.key === 'videoEngine' && effectiveOptions.videoEngine === 'muse' && (
                <MuseTrackingBanner go={go} />
              )}
            </React.Fragment>
          ) : (
            <label key={o.key} className="check">
              <input type="checkbox" checked={!!options[o.key]} onChange={(e) => setOptions((s) => ({ ...s, [o.key]: e.target.checked }))} />
              {o.label}
            </label>
          );
        })}
        <PromptEditor wf={wf} settings={state.settings} refresh={refresh} />
      </div>

      <div className="row">
        <button className="primary big" disabled={busy || (!noVideo && !clipIds.length) || missing.length > 0 || missingClips > 0} onClick={start}>
          {wf.runLabel || (
            <>
              ▶ Chạy {wf.name}{' '}
              {noVideo
                ? (outfitCount
                    ? isFbConcept
                      ? outfitCount >= 2
                        ? `– ${outfitCount} ảnh (1 bài TikTok ${Math.min(35, outfitCount)} slide)`
                        : `– 1 ảnh`
                      : modelOutfits && outfitCount >= 2
                        ? `– ${outfitCount} bộ (${Math.ceil(outfitCount / 5)} bài TikTok 5 slide)`
                        : `– ${outfitCount} ảnh`
                    : '')
                : `cho ${clipIds.length} đoạn`}
            </>
          )}
        </button>
        {missing.length > 0 && <span className="muted small">Cần chọn: {missing.join(', ')}</span>}
        {missingClips > 0 && <span className="muted small">Còn {missingClips} đoạn chưa chọn trang phục</span>}
      </div>
      {error && <div className="err">{error}</div>}

      <h2>Các lần chạy</h2>
      {runs.length === 0 ? (
        <p className="muted">Chưa chạy lần nào.</p>
      ) : (
        runs.map((r) => <RunCard key={r.id} run={r} state={state} refresh={refresh} go={go} />)
      )}
    </section>
  );
}

function MuseTrackingBanner({ go }) {
  const [st, setSt] = useState(null);
  useEffect(() => {
    const check = () => api.museWebStatus().then(setSt).catch(() => setSt(null));
    check();
    const t = setInterval(check, 4000);
    return () => clearInterval(t);
  }, []);
  const connected = !!st?.extensionConnected;
  return (
    <div
      className="row between"
      style={{
        gap: 8,
        flexWrap: 'wrap',
        padding: '8px 10px',
        borderRadius: 8,
        background: connected ? 'rgba(16, 185, 129, 0.10)' : 'rgba(245, 158, 11, 0.10)',
        border: connected ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid rgba(245, 158, 11, 0.35)',
        alignItems: 'center',
      }}
    >
      <small className="muted" style={{ flex: '1 1 240px' }}>
        {connected ? (
          <>
            <b>🟢 Tab Muse AI cá nhân đang kết nối</b>
            {st?.autoTrack ? ' (Auto-Track ON)' : ''} — bấm Chạy, extension sẽ tự nhận job ngay trong tab <code>muse.ai</code> đang mở (không mở tab mới).
          </>
        ) : (
          <>
            <b>🟠 Chưa thấy tab muse.ai kết nối</b> — mở sẵn <code>https://muse.ai/</code> trên Chrome cá nhân (đang bật VPN Mỹ) &amp; Reload extension <code>extensions/chatgpt-helper</code>.
          </>
        )}
      </small>
      <button type="button" className="small-btn" onClick={() => go?.('settings')}>
        ⚙ Cài đặt Muse AI
      </button>
    </div>
  );
}

// Quy trình có promptWriter (Video tập gym): nhập tên động tác -> Gemini viết lại phần động tác của prompt gốc (góc quay theo
// nhóm cơ) -> prompt hiện trong ô để xem / sửa tay rồi chạy. value = { exercise, prompt (trống = dùng prompt gốc), note };
// onChange(patch) ghi vào options (exercise, customPrompt, exerciseNote) nên được lưu nháp và gửi theo lần chạy.
function ExercisePromptBox({ wf, value, onChange }) {
  const { busy, error, run } = useAction();
  const [name, setName] = useState(value.exercise);
  const pw = wf.promptWriter;
  const base = wf.prompts?.[pw.baseKey]?.text || '';
  const usingBase = !value.prompt.trim();
  const shown = usingBase ? base : value.prompt;
  const write = () =>
    run(async () => {
      const res = await api.exercisePrompt(wf.id, name.trim());
      const view = { rear: 'từ phía sau', 'rear-three-quarter': 'chéo từ phía sau', side: 'quay ngang', front: 'từ phía trước', 'front-three-quarter': 'chéo từ phía trước' }[res.view] || res.view;
      onChange({
        exercise: res.exercise,
        customPrompt: res.prompt,
        exerciseNote: [res.exerciseEn?.split('.')[0], res.muscleGroup && `nhóm cơ: ${res.muscleGroup}`, view && `góc quay: ${view}`, res.note].filter(Boolean).join(' · '),
      });
    });
  const reset = () => { setName(''); onChange({ exercise: '', customPrompt: '', exerciseNote: '' }); };
  return (
    <div className="card stack exercise-box">
      <b>🏋️ Động tác tập</b>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input
          style={{ flex: '1 1 240px', minWidth: 0 }}
          maxLength={120}
          placeholder={pw.placeholder || 'Tên động tác'}
          value={name}
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && name.trim() && !busy && write()}
          title="Nhập tên động tác (tiếng Việt hoặc tiếng Anh) rồi bấm nút để Gemini viết prompt mới từ prompt gốc"
        />
        <button className="primary" disabled={busy || !name.trim()} onClick={write}>
          {busy ? '⏳ Gemini đang viết…' : '✨ Viết prompt cho động tác này'}
        </button>
        {!usingBase && <button disabled={busy} onClick={reset} title="Bỏ prompt đã viết, quay về prompt gốc">↩ Về prompt gốc</button>}
      </div>
      <small className="muted">
        {usingBase
          ? <>Đang dùng <b>prompt gốc</b>: {pw.defaultExercise}. Nhập tên động tác khác rồi bấm nút: Gemini (API key trong Cài đặt) viết lại phần động tác — thiết bị, tư thế, kỹ thuật, các nhịp theo giây và <b>góc quay theo nhóm cơ</b> (chân / mông: từ phía sau · ngực: quay ngang · tay: phía trước…); các dòng nhân vật, đồ tập, bối cảnh giữ nguyên.</>
          : <>Đang dùng prompt cho <b>{value.exercise || 'động tác tuỳ chỉnh'}</b>{value.note ? <> — {value.note}</> : null}</>}
      </small>
      <textarea
        className="mono small"
        rows={14}
        value={shown}
        disabled={busy}
        onChange={(e) => onChange({ customPrompt: e.target.value })}
        title="Prompt sẽ gửi Flow (sửa tay được). {MODEL} {OUTFIT} {BACK} {BG} {CAPTION} là chỗ điền, giữ nguyên."
      />
      <small className="muted">
        {shown.length.toLocaleString('vi-VN')} ký tự · video {`15s`}, 1 phân cảnh, máy quay cố định. Xem lại dòng <code>Camera:</code> và các mốc giây trước khi chạy; sửa tay trong ô nếu cần. Giữ nguyên các chỗ điền <code>{'{MODEL} {OUTFIT} {BACK} {BG} {CAPTION}'}</code>.
      </small>
      {error && <div className="err small">{error}</div>}
    </div>
  );
}

// Từng ảnh trang phục đã chọn (quy trình có codedInput, vd. Video thời trang không voice): mã sản phẩm in làm caption
// (ảnh chưa có mã thì server tự cấp khi chạy; sửa ở đây lưu lên ảnh) và, khi quy trình cần (backInput), ảnh MẶT SAU của bộ đó:
// tự lấy ảnh mặt sau đã tạo từ ảnh mặt trước, hoặc chọn / tải từ máy / AI tạo / AI làm sạch / lấy từ Flow (BackViewControl).
// caption (quy trình có captionModes): { mode: 'code' | 'text' | 'none', texts: { [ảnh mặt trước]: chữ } } — chọn in mã sản
// phẩm, chữ tuỳ ý hay không chữ; onCaption(patch) ghi vào options (captionMode, captionTexts).
// labels = tên từng ảnh khi chuyển động cần đúng món (đồ bộ: ['Áo', 'Quần / váy']); isSet = 2 ảnh là 1 bộ mặc cùng lúc ->
// chỉ ảnh đầu (áo) có mã / chữ, in cho cả video
function OutfitCodes({ ids, backs, onBacks, caption, onCaption, labels = null, isSet = false, gender = 'female', state, refresh }) {
  const mode = caption?.mode || 'code';
  const setText = (id, v) => onCaption({ captionTexts: { ...(caption?.texts || {}), [id]: cleanCaptionText(v) } });
  const { busy, error, run } = useAction();
  const [drafts, setDrafts] = useState({});
  const assetOf = (id) => state.assets.find((a) => a.id === id);
  const save = (id, explicitCode = null) =>
    run(async () => {
      const code = normalizeCodeInput(explicitCode ?? drafts[id]).replace(/^_+|_+$/g, '');
      if (!code || !isValidCode(code)) return;
      const curAsset = assetOf(id);
      if (curAsset?.productCode === code) {
        setDrafts((d) => { const n = { ...d }; delete n[id]; return n; });
        return;
      }
      await api.assignCode(id, code, gender);
      setDrafts((d) => { const n = { ...d }; delete n[id]; return n; });
      await refresh();
    });
  const assign = (id) => run(async () => { await api.assignCode(id, null, gender); await refresh(); });

  return (
    <div className="stack outfit-codes">
      <div className="row" style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <b className="small">
          {caption ? '🏷️ Từng trang phục: chữ trên video' : '🏷️ Từng trang phục: mã sản phẩm in trên video'}
          {backs ? ' · ảnh mặt sau (cho đoạn quay lưng)' : ''}
        </b>
        {caption && <CaptionModePicker value={mode} onChange={(v) => onCaption({ captionMode: v })} />}
      </div>
      <div className="stack" style={{ gap: 8 }}>
        {ids.map((id, i) => {
          const a = assetOf(id);
          if (!a) return null;
          const value = drafts[id] ?? a.productCode ?? '';
          return (
            <div key={id} className="row outfit-code" style={{ gap: 10, alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <img src={a.url} alt="" className="mini-thumb" title={a.name} />
              <div className="stack" style={{ gap: 4 }}>
                <small className="muted">{labels?.[i] ? <b>{labels[i]}</b> : `Bộ ${i + 1}`} · {a.name.slice(0, 28)}</small>
                {isSet && i > 0 && mode !== 'none' && <span className="small muted">cùng bộ với ảnh 1: dùng chung {mode === 'code' ? 'mã' : 'chữ'} của áo</span>}
                {mode === 'code' && !(isSet && i > 0) && (
                  <SmartProductCodeField
                    compact
                    gender={gender}
                    codeIndex={state.codeIndex}
                    assetId={id}
                    initialSavedCode={a.productCode || null}
                    value={value}
                    placeholder={gender === 'male' ? 'AOM_01' : 'VAY_01'}
                    onChange={(v) => setDrafts((d) => ({ ...d, [id]: v }))}
                    onCommit={(c) => save(id, c)}
                    rightSlot={!a.productCode && (
                      <button type="button" className="small-btn" disabled={busy} onClick={() => assign(id)} title="Server cấp mã tiếp theo theo loại sản phẩm">Cấp mã</button>
                    )}
                  />
                )}
                {mode === 'text' && !(isSet && i > 0) && (
                  <input
                    className="caption-text"
                    maxLength={MAX_CAPTION_TEXT}
                    placeholder={i === 0 ? 'VD: NEW ARRIVAL' : '(để trống = giống bộ trên)'}
                    value={caption.texts[id] || ''}
                    onChange={(e) => setText(id, e.target.value)}
                    onBlur={(e) => setText(id, e.target.value.trim())}
                    title={`Chữ in lên video khi mặc bộ này (tối đa ${MAX_CAPTION_TEXT} ký tự, không dùng dấu nháy kép)`}
                  />
                )}
                {mode === 'none' && <span className="small muted">Không in chữ</span>}
              </div>
              {backs && (
                <BackViewControl
                  frontId={id}
                  backId={backs[id] || null}
                  auto
                  onChange={(v) => onBacks({ ...(backs || {}), [id]: v || undefined })}
                  state={state}
                  refresh={refresh}
                  backPrompt={state.defaults?.backViewPrompt}
                />
              )}
            </div>
          );
        })}
      </div>
      <small className="muted">
        {mode === 'code' && 'Mã: ảnh chưa có mã sẽ được cấp tự động khi chạy; mã gắn với ảnh nên lần sau dùng lại là có.'}
        {mode === 'text' && `Chữ tuỳ ý: tối đa ${MAX_CAPTION_TEXT} ký tự, in ở giữa phía trên video; bộ để trống dùng chữ của bộ trên. Model video hay vẽ sai chữ có dấu — nên viết ngắn, không dấu.`}
        {mode === 'none' && 'Không chữ: prompt dặn video không có chữ nào trên màn hình.'}
        {backs && <> Mặt sau: không chọn thì quy trình tự lấy ảnh mặt sau mới nhất đã tạo từ ảnh mặt trước đó; chưa có thì chọn trong thư viện, tải ảnh từ máy hoặc để AI tạo trước khi chạy. Ảnh mặt sau còn dính người / tay / móc thì bấm 🧹 AI làm sạch.</>}
      </small>
      {error && <div className="err small">{error}</div>}
    </div>
  );
}

// Bảng chọn ảnh riêng cho từng đoạn (vd. Thay trang phục: mặt trước bắt buộc, mặt sau tuỳ chọn).
// Bấm ô ảnh để mở thư viện chọn; "↓ áp cho các đoạn sau" chép ảnh của đoạn này xuống các đoạn kế tiếp.
function ClipInputsTable({ clips, perClipInputs, value, onChange, state, refresh }) {
  const [picking, setPicking] = useState(null); // { clipId, key }
  const assetOf = (id) => state.assets.find((a) => a.id === id);
  const set = (clipId, key, assetId) => onChange((v) => ({ ...v, [clipId]: { ...(v[clipId] || {}), [key]: assetId } }));
  const fillDown = (fromIdx, key) => {
    const src = value[clips[fromIdx].id]?.[key];
    if (!src) return;
    onChange((v) => {
      const next = { ...v };
      for (const c of clips.slice(fromIdx + 1)) next[c.id] = { ...(next[c.id] || {}), [key]: src };
      return next;
    });
  };
  const inp = picking && perClipInputs.find((i) => i.key === picking.key);
  return (
    <div className="stack">
      <b>Trang phục cho từng đoạn</b>
      <table className="table clip-inputs">
        <thead>
          <tr>
            <th>Đoạn</th>
            {perClipInputs.map((i) => <th key={i.key}>{i.label}{i.required ? ' *' : ''}</th>)}
          </tr>
        </thead>
        <tbody>
          {clips.map((c, idx) => (
            <tr key={c.id}>
              <td className="clip-name">
                <div className="row">
                  <img className="mini-thumb" src={c.thumbUrl} alt="" />
                  <div><b>#{idx + 1}</b><div className="small muted">{c.name} · {fmt(c.end - c.start)}</div></div>
                </div>
              </td>
              {perClipInputs.map((i) => {
                const a = assetOf(value[c.id]?.[i.key]);
                return (
                  <td key={i.key}>
                    <div className="row">
                      <div className={'thumb pick' + (a ? '' : ' empty') + (i.required && !a ? ' missing' : '')} onClick={() => setPicking({ clipId: c.id, key: i.key })} title={a ? a.name : 'Bấm để chọn ảnh'}>
                        {a ? <img src={a.url} alt="" /> : <span>+ Chọn</span>}
                      </div>
                      <div className="stack gap-xs">
                        {a && <a onClick={() => set(c.id, i.key, null)}>Bỏ</a>}
                        {a && idx < clips.length - 1 && <a onClick={() => fillDown(idx, i.key)} title="Dùng ảnh này cho các đoạn sau">↓ áp cho đoạn sau</a>}
                      </div>
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {picking && (
        <div className="lightbox" onClick={() => setPicking(null)}>
          <div className="lightbox-body chooser" onClick={(e) => e.stopPropagation()}>
            <button className="lightbox-close" onClick={() => setPicking(null)} title="Đóng">×</button>
            <div className="lightbox-side stack">
              <b>Chọn {inp?.label} cho {clips.find((c) => c.id === picking.clipId)?.name}</b>
              <AssetPicker
                kind={inp?.kind || 'product'}
                label="Thư viện ảnh"
                assets={state.assets}
                value={value[picking.clipId]?.[picking.key] || null}
                onChange={(id) => { if (id) { set(picking.clipId, picking.key, id); setPicking(null); } }}
                refresh={refresh}
                state={state}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Prompt mẫu của quy trình, lưu trong Cài đặt (settings.workflows[wf.id].prompts); trống = mặc định
function PromptEditor({ wf, settings, refresh }) {
  const saved = settings.workflows?.[wf.id]?.prompts || {};
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(saved);
  const [ok, setOk] = useState(false);
  const { busy, error, run } = useAction();
  useEffect(() => setDraft(saved), [JSON.stringify(saved)]);

  const save = () =>
    run(async () => {
      await api.saveSettings({ workflows: { [wf.id]: { prompts: draft } } });
      await refresh();
      setOk(true);
      setTimeout(() => setOk(false), 2000);
    });

  const hasCustom = Object.keys(draft).some((k) => (draft[k] || '').trim() && draft[k] !== wf.prompts[k]?.text);

  return (
    <div className="stack">
      <div className="row between" style={{ alignItems: 'center' }}>
        <a onClick={() => setOpen(!open)}>{open ? '▾' : '▸'} Prompt mẫu của quy trình ({Object.keys(wf.prompts).length} bước)</a>
        {open && hasCustom && (
          <button
            type="button"
            className="small"
            onClick={() => setDraft({})}
            style={{ padding: '2px 8px', fontSize: 11 }}
            title="Khôi phục toàn bộ các bước về prompt mẫu gốc"
          >
            🔄 Reset tất cả về prompt gốc
          </button>
        )}
      </div>
      {open && (
        <div className="stack wf-prompts">
          {Object.entries(wf.prompts).map(([key, p]) => {
            const custom = (draft[key] || '').trim() && draft[key] !== p.text;
            return (
              <label key={key}>
                <span className="row between">
                  <b>{p.label}</b>
                  {custom && (
                    <button
                      type="button"
                      className="small"
                      onClick={() => setDraft((d) => ({ ...d, [key]: '' }))}
                      style={{ padding: '2px 8px', fontSize: 11 }}
                      title="Khôi phục bước này về prompt gốc"
                    >
                      🔄 Reset về prompt gốc
                    </button>
                  )}
                </span>
                <textarea rows={8} className="mono" value={draft[key] || p.text} onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))} />
                <PromptVersionPicker wfId={wf.id} promptKey={key} reload={saved[key] || ''} onRestored={(t) => { setDraft((d) => ({ ...d, [key]: t })); refresh(); }} />
              </label>
            );
          })}
          <div className="row">
            <button className="primary" disabled={busy} onClick={save}>💾 Lưu prompt mẫu</button>
            {ok && <span className="ok">Đã lưu</span>}
            {error && <span className="err">{error}</span>}
            <small className="muted">Prompt được "đóng băng" vào từng lần chạy: sửa ở đây chỉ ảnh hưởng lần chạy mới.</small>
          </div>
        </div>
      )}
    </div>
  );
}

// Từng đoạn của lần chạy: video motion → video đã thay nền. Mỗi ô là thẻ video thu gọn:
// xem video, các lần tạo (chọn bản tốt nhất), Thử lại / Sửa prompt. Có nút thay video motion bằng file từ máy.
function ClipTable({ run: r, jobs, refresh }) {
  const [open, setOpen] = useState(true);
  const { busy, error, run } = useAction();
  const byId = useMemo(() => Object.fromEntries(jobs.map((j) => [j.id, j])), [jobs]);
  const hasReplaceCol = r.clipRows.some((row) => row.replace) || r.stageList?.some((s) => s.id === 'replace' && !s.hidden && s.status !== 'skipped');
  const replaceWith = (clipId, files) =>
    run(async () => {
      await api.replaceRunClip(r.id, clipId, files);
      await refresh();
    });
  const cell = (b) => {
    const job = b && byId[b.id];
    if (!job) return <span className="muted">– chưa tới bước này –</span>;
    return <JobCard compact job={job} refresh={refresh} />;
  };
  return (
    <div className="stack">
      <a onClick={() => setOpen(!open)}>{open ? '▾' : '▸'} Từng đoạn ({r.clipRows.length}): xem video, thử lại, chọn bản tốt nhất</a>
      {open && (
        <>
          <table className="table clip-table">
            <thead>
              <tr>
                <th>Đoạn</th>
                <th>{hasReplaceCol ? 'Video motion (thay người + sản phẩm)' : 'Video Motion Control'}</th>
                {hasReplaceCol && <th>Đã thay bối cảnh</th>}
              </tr>
            </thead>
            <tbody>
              {r.clipRows.map((row, i) => (
                <tr key={row.clipId}>
                  <td className="clip-name">
                    <b>#{i + 1}</b>
                    <div className="small muted">{row.name}</div>
                    {row.inputs && Object.values(row.inputs).some(Boolean) && (
                      <div className="row gap-xs" title="Ảnh riêng của đoạn này">
                        {Object.entries(row.inputs).map(([k, a]) => a && <img key={k} className="mini-thumb" src={a.url} alt="" title={a.name} />)}
                      </div>
                    )}
                    <div className="row gap-xs" style={{ marginTop: 4, flexWrap: 'wrap' }}>
                      <FileDrop accept="video/*" multiple onFiles={(files) => replaceWith(row.clipId, files)}>
                        <button disabled={busy} className="small-btn" title="Thay video motion của đoạn này bằng file từ máy; chọn nhiều file thì các file sau thay các đoạn kế tiếp">
                          📁 Từ máy
                        </button>
                      </FileDrop>
                      <button
                        type="button"
                        disabled={busy}
                        className="small-btn"
                        title="Lấy video mới nhất vừa render xong trên Google Flow gán cho đoạn này"
                        onClick={() => run(async () => {
                          await api.importFlowRun(r.id, { clipId: row.clipId });
                          await refresh();
                        })}
                      >
                        📥 Lấy từ Flow
                      </button>
                    </div>
                  </td>
                  <td>{cell(row.motion)}</td>
                  {hasReplaceCol && <td>{cell(row.replace)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          <small className="muted">
            {hasReplaceCol
              ? 'Thử lại hoặc chọn lần tạo khác ở cột trái → web dừng lại để bạn kiểm tra, bấm Tiếp tục mới thay bối cảnh lại cho đoạn đó và ghép lại. Đổi ở cột phải → chỉ ghép lại.'
              : 'Thử lại hoặc chọn lần tạo khác → web tự đồng bộ đoạn kế tiếp (nếu bật khoá màu) và ghép lại.'}
          </small>
          {error && <div className="err">{error}</div>}
        </>
      )}
    </div>
  );
}

function PartQaPanel({ run: r, partKey, qa, job, totalScenes = 1, refresh }) {
  const { busy, error, run } = useAction();
  const [userNote, setUserNote] = useState(qa?.userNote || '');
  const [msg, setMsg] = useState('');
  const [zoomUrl, setZoomUrl] = useState(null);
  const [showHist, setShowHist] = useState(false);

  const isMalePart = partKey.startsWith('scene');
  const partIdx = Number(partKey.replace(/\D+/g, '')) || 1;
  const isLastPart = partIdx >= totalScenes;
  const nextLabel = isLastPart ? 'Ghép video cuối' : (isMalePart ? `Phân cảnh ${partIdx + 1}` : `Part ${partIdx + 1}`);
  const prevLabel = partIdx > 1 ? (isMalePart ? `Phân cảnh ${partIdx - 1}` : `Part ${partIdx - 1}`) : null;
  const cmd = `/qv ${r.id} ${partKey}`;

  const isPausedHere = r.status === 'paused' && r.stage === `qa_${partKey}`;
  const isWaitingRetry = r.status === 'running' && job?.status !== 'done' && qa?.status === 'pending' && (qa?.history?.length || 0) > 0;
  const canRequestQa = Boolean(job?.status === 'done' || isPausedHere);

  if (!canRequestQa && !qa?.requestedByUser && !qa?.history?.length && !isWaitingRetry) return null;

  const approve = () =>
    run(async () => {
      await api.approvePartQa(r.id, partKey, { note: `Duyệt tay — tiếp tục ${nextLabel}` });
      setMsg(`✅ Đã duyệt! Đang chạy tiếp ${nextLabel}.`);
      await refresh();
    });

  const askAntigravity = () =>
    run(async () => {
      const res = await api.requestPartQa(r.id, partKey, { userNote: userNote.trim() });
      const copiedCmd = res.command || cmd;
      try { await navigator.clipboard?.writeText(copiedCmd); } catch {}
      setMsg(
        res.seam?.seamCompareUrl
          ? `✓ Đã cắt Contact Sheet + 🔗 ảnh so sánh điểm nối & copy "${copiedCmd}" — dán vào chat Antigravity!`
          : `✓ Đã cắt Contact Sheet & copy "${copiedCmd}" — dán vào chat Antigravity!`
      );
      await refresh();
    });

  const copyCmd = async () => {
    try { await navigator.clipboard?.writeText(cmd); } catch {}
    setMsg(`📋 Đã copy "${cmd}" — dán vào chat Antigravity.`);
  };

  const placeholder = prevLabel
    ? `Ghi chú lỗi hoặc lỗi điểm nối ${prevLabel}→${partIdx} (vd: 0:00 bị zoom cắt đầu, mất ví…)`
    : `Ghi chú lỗi nếu chưa ổn (tuỳ chọn, vd: 0:02 hai tay sau lưng kẹp sai, lệch màu áo…)`;

  return (
    <div
      className="stack"
      style={{
        gap: 8,
        padding: '10px 12px',
        borderRadius: 10,
        background: isPausedHere
          ? (qa?.requestedByUser ? 'rgba(56, 189, 248, 0.12)' : 'rgba(245, 158, 11, 0.10)')
          : qa?.requestedByUser
            ? 'rgba(56, 189, 248, 0.12)'
            : 'rgba(15, 23, 42, 0.45)',
        border: isPausedHere
          ? (qa?.requestedByUser ? '1px solid rgba(56, 189, 248, 0.45)' : '1px solid rgba(245, 158, 11, 0.45)')
          : qa?.requestedByUser
            ? '1px solid rgba(56, 189, 248, 0.45)'
            : '1px solid var(--line)',
      }}
    >
      <div className="row between" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <small>
          {qa?.requestedByUser && <b>🔍 Đã yêu cầu Antigravity kiểm tra — dán <code>{cmd}</code> vào chat</b>}
          {!qa?.requestedByUser && isPausedHere && <b>⏸ Dừng chờ bạn duyệt trước khi {isLastPart ? 'ghép video cuối' : `chạy ${nextLabel}`}</b>}
          {!qa?.requestedByUser && !isPausedHere && isWaitingRetry && <b>🔄 Đang chạy lại trên Muse AI / Flow theo bản sửa của Antigravity…</b>}
          {!qa?.requestedByUser && !isPausedHere && !isWaitingRetry && <b>🔍 Kiểm tra chất lượng{prevLabel ? ` & điểm nối ${prevLabel}→${partIdx}` : ''}</b>}
        </small>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {qa?.seamCompareUrl && (
            <button type="button" className="small-btn" onClick={() => setZoomUrl({ url: qa.seamCompareUrl, name: `So sánh điểm nối ${prevLabel || 'trước'} → ${partKey}` })}>
              🔗 Soi điểm nối
            </button>
          )}
          {(qa?.sheetUrls || []).map((u, idx) => (
            <button key={u} type="button" className="small-btn" onClick={() => setZoomUrl({ url: u, name: `Contact Sheet #${idx + 1} (${partKey})` })}>
              🖼️ Soi Sheet #{idx + 1}
            </button>
          ))}
          {qa?.lastFrameUrl && (
            <button type="button" className="small-btn" onClick={() => setZoomUrl({ url: qa.lastFrameUrl, name: `Khung hình cuối (${partKey})` })}>
              🎯 Khung cuối
            </button>
          )}
        </div>
      </div>

      {canRequestQa && (
        <div className="stack" style={{ gap: 6 }}>
          <input
            type="text"
            value={userNote}
            onChange={(e) => setUserNote(e.target.value)}
            placeholder={placeholder}
            disabled={busy}
          />
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {isPausedHere && (
              <button
                type="button"
                className="primary"
                style={{ background: '#16a34a', borderColor: '#16a34a' }}
                disabled={busy}
                onClick={approve}
              >
                ✅ Ổn rồi — {isLastPart ? 'Ghép video cuối' : `Chạy tiếp ${nextLabel}`}
              </button>
            )}
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={askAntigravity}
            >
              🔍 Nhờ Antigravity kiểm tra &amp; sửa chạy lại
            </button>
            {qa?.requestedByUser && (
              <button type="button" className="small-btn" onClick={copyCmd}>
                📋 Copy {cmd}
              </button>
            )}
          </div>
        </div>
      )}

      {qa?.history?.length > 0 && (
        <div className="stack" style={{ gap: 4 }}>
          <a className="small" onClick={() => setShowHist(!showHist)}>
            {showHist ? '▾' : '▸'} Lịch sử kiểm tra &amp; sửa prompt ({qa.history.length} lượt)
          </a>
          {showHist && (
            <div className="stack" style={{ gap: 4, paddingLeft: 8, borderLeft: '2px solid var(--line)' }}>
              {qa.history.slice().reverse().map((h) => (
                <small key={h.id || h.createdAt} className="muted">
                  <b>{h.action === 'approve' ? '✅ Duyệt' : '🔧 Sửa & chạy lại'} (v{h.attemptN} · {h.reviewer || 'AI'}):</b>{' '}
                  {h.diagnosisVi || h.userNote || '(không ghi chú)'}
                  {h.issues?.length > 0 && <> · [{h.issues.join(' ; ')}]</>}
                </small>
              ))}
            </div>
          )}
        </div>
      )}

      {msg && <small className="ok">{msg}</small>}
      {error && <small className="err">{error}</small>}
      {zoomUrl && <ImageZoom url={zoomUrl.url} name={zoomUrl.name} downloadUrl={zoomUrl.url} onClose={() => setZoomUrl(null)} />}
    </div>
  );
}

// Từng phân cảnh của quy trình tạo video từ ảnh (run.scenes): mỗi phân cảnh 1 thẻ video thu gọn. Thử lại -> thêm lần tạo
// 1, 2, 3… trên CÙNG thẻ; bấm số để chốt bản tốt nhất (server tự làm lại bước phía sau / ghép lại).
function SceneTable({ run: r, jobs, refresh }) {
  const [open, setOpen] = useState(true);
  const { busy, error, run: runAct } = useAction();
  const [syncMsg, setSyncMsg] = useState('');
  const byId = useMemo(() => Object.fromEntries(jobs.map((j) => [j.id, j])), [jobs]);
  const hasUnfinishedScene = r.scenes.some((s) => byId[s.job.id]?.status !== 'done');
  const handleSyncMotion = () => runAct(async () => {
    setSyncMsg('');
    const res = await api.syncRunMotion(r.id);
    await refresh();
    const count = res?.rebuiltStages?.length || 0;
    setSyncMsg(count > 0
      ? `✓ Đã cập nhật prompt & thời lượng mới nhất từ Kho Chuyển Động (${count} phân cảnh chưa render).`
      : '✓ Đã đồng bộ snapshot chuyển động mới nhất.');
  });
  return (
    <div className="stack">
      <a onClick={() => setOpen(!open)}>{open ? '▾' : '▸'} Từng phân cảnh ({r.scenes.length}): xem video, thử lại, chọn bản tốt nhất</a>
      {open && (
        <>
          {r.motionLibId && hasUnfinishedScene && (
            <div
              className="row"
              style={{
                gap: 8,
                flexWrap: 'wrap',
                alignItems: 'center',
                padding: '7px 10px',
                borderRadius: 8,
                background: r.motionOutdated ? 'rgba(168,85,247,0.14)' : 'rgba(148,163,184,0.08)',
                border: r.motionOutdated ? '1px solid rgba(168,85,247,0.45)' : '1px solid var(--line)',
              }}
            >
              <button
                type="button"
                className={r.motionOutdated ? 'small-btn primary-outline' : 'small-btn'}
                disabled={busy}
                onClick={handleSyncMotion}
              >
                {busy ? '⏳ Đang cập nhật…' : '🔄 Cập nhật phân tích chuyển động mới nhất'}
              </button>
              {r.motionOutdated && (
                <small className="muted">
                  Kho chuyển động vừa có bản phân tích mới hơn — bấm để nạp prompt &amp; thời lượng mới thẳng vào phân cảnh chưa render (KHÔNG tạo lại ảnh mẫu).
                </small>
              )}
              {syncMsg && <small className="ok">{syncMsg}</small>}
              {error && <small className="err">{error}</small>}
            </div>
          )}
          <div className="scene-grid">
          {r.scenes.map((s) => {
            const job = byId[s.job.id];
            const made = job ? job.attempts.filter((a) => a.outputPath).length : 0;
            const partKey = s.key.includes(':') ? s.key.split(':')[1] : s.key;
            const qa = r.partQa?.[`qa_${partKey}`] || null;
            return (
              <div key={s.key} className="stack scene-cell">
                <b className="small">{s.label}{made > 1 ? ` · ${made} bản` : ''}</b>
                {job ? <JobCard compact job={job} refresh={refresh} /> : <span className="muted">–</span>}
                {job && (job.status === 'done' || qa) && (
                  <PartQaPanel run={r} partKey={partKey} qa={qa} job={job} totalScenes={r.scenes.length} refresh={refresh} />
                )}
                {s.note && <small className="muted">{s.note}</small>}
              </div>
            );
          })}
          </div>
        </>
      )}
    </div>
  );
}

// Ảnh kết quả của quy trình chỉ làm ảnh: mỗi ảnh là thẻ job thu gọn (xem, Thử lại, chọn lần tạo) + tải về + lưu làm ảnh model
// + chế độ gom bài TikTok Photo Mode (mặc định 5 slide/bài): Tải ZIP theo bài hoặc Đăng/Lên lịch Carousel qua Zernio.
function OutputGallery({ run: r, jobs, state, refresh, onOpenProducts = null }) {
  const { busy, error, run } = useAction();
  const byId = useMemo(() => Object.fromEntries(jobs.map((j) => [j.id, j])), [jobs]);
  const [savedMsg, setSavedMsg] = useState('');
  const [zoom, setZoom] = useState(null); // { key, coded } ảnh kết quả đang phóng to (coded = xem bản có mã)
  const isFbConceptRun = r.workflow === 'fb-concept-nu' || r.workflow === 'fb-concept-nam' || r.workflow === 'bikini-concept';
  const defaultPerPost = isFbConceptRun ? Math.min(35, Math.max(2, r.outputs.length || 5)) : 5;
  const [slideMode, setSlideMode] = useState(false);
  const [perPost, setPerPost] = useState(defaultPerPost);
  const [perPostCustom, setPerPostCustom] = useState(false);
  useEffect(() => {
    if (isFbConceptRun && !perPostCustom && r.outputs.length >= 2) {
      setPerPost(Math.min(35, r.outputs.length));
    }
  }, [isFbConceptRun, perPostCustom, r.outputs.length]);
  const [useCodedZip, setUseCodedZip] = useState(true);
  const [slideModalPacks, setSlideModalPacks] = useState(null);
  const [copiedPath, setCopiedPath] = useState(false);
  const [syncedFolder, setSyncedFolder] = useState(null);
  const folderPath = syncedFolder?.dirPath || r.exportFolder?.path || '';
  const folderCount = syncedFolder?.count ?? r.exportFolder?.count ?? 0;

  const zoomOut = zoom && r.outputs.find((o) => o.key === zoom.key);
  const doneOutputs = useMemo(() => r.outputs.filter((o) => o.status === 'done' && o.outputUrl), [r.outputs]);
  const slidePacks = useMemo(() => {
    const n = Math.max(2, Math.min(35, Number(perPost) || 5));
    const chunks = [];
    for (let i = 0; i < doneOutputs.length; i += n) chunks.push(doneOutputs.slice(i, i + n));
    return chunks;
  }, [doneOutputs, perPost]);

  const saveAs = (assetId, kind) =>
    run(async () => {
      await api.copyAsset(assetId, kind);
      await refresh();
      setSavedMsg(kind === 'model' ? 'Đã lưu vào thư viện ảnh model' : 'Đã lưu');
      setTimeout(() => setSavedMsg(''), 2500);
    });

  const cleanAllWatermarks = () =>
    run(async () => {
      const res = await api.removeRunWatermark(r.id);
      await refresh();
      const msg = res.cleaned > 0
        ? `✨ Đã xoá sạch sao Gemini trên ${res.cleaned}/${res.total} ảnh (không làm mờ)`
        : `✓ Tất cả ${res.total} ảnh đều đã sạch ngôi sao Gemini`;
      setSavedMsg(msg);
      setTimeout(() => setSavedMsg(''), 4000);
    });

  const cleanOneWatermark = (jobId) =>
    run(async () => {
      const res = await api.removeJobWatermark(jobId);
      await refresh();
      setSavedMsg(res.applied ? `✨ Đã xoá sạch sao Gemini (α=${Math.round((res.alpha || 0) * 100)}%)` : '✓ Ảnh này đã sạch sao Gemini');
      setTimeout(() => setSavedMsg(''), 3000);
    });

  const openExportFolder = () =>
    run(async () => {
      const res = await api.openRunExportFolder(r.id, { coded: useCodedZip });
      setSyncedFolder(res);
      await refresh();
      setSavedMsg(`📂 Đã mở thư mục (${res.count} ảnh .jpg đánh số 01..${String(res.count).padStart(2, '0')})`);
      setTimeout(() => setSavedMsg(''), 4000);
    });

  const copyExportFolderPath = () =>
    run(async () => {
      const res = await api.syncRunExportFolder(r.id, { coded: useCodedZip });
      setSyncedFolder(res);
      const p = res.dirPath || folderPath;
      if (p) await navigator.clipboard.writeText(p);
      setCopiedPath(true);
      setTimeout(() => setCopiedPath(false), 2500);
      await refresh();
    });

  const downloadZip = (postIndex = 'all') =>
    run(async () => {
      const { blob, filename } = await api.downloadTiktokZip(r.id, {
        perPost: Math.max(1, Math.min(35, Number(perPost) || 5)),
        coded: useCodedZip,
        format: 'jpg',
        postIndex,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    });

  const renderOutputCard = (o, slideNum = null) => {
    const job = byId[o.id];
    const codes = o.codes?.length ? o.codes : o.code ? [o.code] : [];
    return (
      <div key={o.key} className="output stack">
        <small className="ellipsis" title={o.label}>
          {slideNum != null && <span className="slide-num-pill">#{slideNum}</span>}
          {codes.map((c) => <span key={c} className="code-chip" style={{ marginTop: 0, marginRight: 4 }}>{c}</span>)}
          {o.label}
        </small>
        {job ? (
          <div className="zoomable" onClick={(e) => { if (o.outputUrl && e.target.tagName === 'IMG') setZoom({ key: o.key, coded: false }); }} title={o.outputUrl ? 'Bấm vào ảnh để phóng to' : undefined}>
            <JobCard compact job={job} refresh={refresh} />
          </div>
        ) : <span className="muted">–</span>}
        {o.outputUrl && (
          <div className="row gap-xs" style={{ flexWrap: 'wrap' }}>
            <a onClick={() => setZoom({ key: o.key, coded: false })} title="Xem ảnh to">🔍 Phóng to</a>
            <a href={o.outputUrl} download>Tải về</a>
            {job?.id && (
              <a onClick={() => cleanOneWatermark(job.id)} title="Xoá sạch ngôi sao Gemini ở góc phải dưới không làm mờ (Reverse-Alpha)">
                ✨ Xoá sao
              </a>
            )}
            {o.codedUrl && (
              <a href={o.codedUrl} download title={o.codedHasLogo ? 'Ảnh kết quả đã in mã & logo thương hiệu' : 'Ảnh kết quả đã in đủ mã sản phẩm'}>
                {codes.length > 0 ? '🏷️ Tải ảnh có mã' : '🖼️ Tải ảnh có logo'}
              </a>
            )}
            {(codes.length > 0 || o.codedWantedLogo) && o.codedStale && <span className="warn-text" title="Mã / logo / vị trí / font đổi — sẽ in lại khi lần chạy tiếp tục">⚠ chưa in bản mới</span>}
            {o.assetId && <a onClick={() => saveAs(o.assetId, 'model')} title="Sao chép vào thư viện ảnh model để dùng cho AI Dancing / Thay trang phục">Lưu làm ảnh model</a>}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="stack">
      <div className="row between" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <b>Ảnh kết quả ({doneOutputs.length}/{r.outputs.length})</b>
          {r.outputs.length >= 2 && (
            <div className="tabs" style={{ marginBottom: 0 }}>
              <button type="button" className={!slideMode ? 'on' : ''} onClick={() => setSlideMode(false)}>🖼️ Tất cả ảnh</button>
              <button type="button" className={slideMode ? 'on' : ''} onClick={() => setSlideMode(true)}>🎞️ Bài TikTok Slide ({slidePacks.length})</button>
            </div>
          )}
        </div>
        {doneOutputs.length >= 1 && (
          <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {slideMode && (
              <label className="row small" style={{ gap: 4, alignItems: 'center' }} title="Mặc định 5 slide cho 1 bài đăng TikTok Photo Mode">
                <span>Slide/bài:</span>
                <input type="number" min={2} max={35} style={{ width: 52 }} value={perPost} onChange={(e) => { setPerPostCustom(true); setPerPost(e.target.value); }} />
              </label>
            )}
            <label className="check small" title="Ưu tiên đóng gói / đăng bản đã in mã sản phẩm & logo thương hiệu (nếu có)">
              <input type="checkbox" checked={useCodedZip} onChange={(e) => setUseCodedZip(e.target.checked)} />
              Bản có mã / logo
            </label>
            <button type="button" className="small-btn" disabled={busy} onClick={cleanAllWatermarks} title="Quét và xoá sạch ngôi sao Gemini (không làm mờ) cho toàn bộ ảnh cũ trong đợt chạy này">
              {busy ? '⏳ Đang xử lý…' : '✨ Xoá sao Gemini'}
            </button>
            <button type="button" className="small-btn primary" disabled={busy} onClick={openExportFolder} title="Tự gom toàn bộ ảnh .jpg (01..N) vào thư mục riêng của bộ này và mở ngay trong Windows Explorer để đăng lên TikTok / Facebook">
              📂 Mở thư mục ảnh
            </button>
            <button type="button" className="small-btn" disabled={busy} onClick={() => downloadZip('all')} title="Tải toàn bộ ảnh dạng .jpg chia sẵn từng thư mục Bài-01, Bài-02…">
              {busy ? '⏳ Đang nén ZIP…' : `📦 Tải ZIP (${slidePacks.length} bài)`}
            </button>
            {doneOutputs.length >= 2 && (
              <button type="button" className="small-btn" disabled={busy} onClick={() => setSlideModalPacks(slidePacks)} title="Đăng hoặc lên lịch bài TikTok Photo Carousel qua Zernio API">
                🚀 Đăng TikTok Slide
              </button>
            )}
          </div>
        )}
      </div>

      {doneOutputs.length >= 1 && folderPath && (
        <div
          className="row between"
          style={{
            background: 'var(--panel2)',
            border: '1px solid var(--line)',
            borderRadius: 8,
            padding: '7px 10px',
            gap: 8,
            flexWrap: 'wrap',
            alignItems: 'center',
          }}
        >
          <div className="row" style={{ gap: 6, alignItems: 'center', flex: '1 1 280px', minWidth: 0 }}>
            <small className="muted" style={{ whiteSpace: 'nowrap' }}>📁 Thư mục ảnh đăng{folderCount > 0 ? ` (${folderCount} ảnh .jpg)` : ''}:</small>
            <code
              onClick={openExportFolder}
              title="Bấm để mở ngay thư mục này trong Windows Explorer"
              style={{
                cursor: 'pointer',
                fontSize: 12,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                color: '#93c5fd',
                textDecoration: 'underline',
              }}
            >
              {folderPath}
            </code>
          </div>
          <div className="row" style={{ gap: 6, flexShrink: 0 }}>
            <button type="button" className="small-btn" disabled={busy} onClick={copyExportFolderPath} title="Đồng bộ ảnh mới nhất và chép đường dẫn để dán (Ctrl+V) vào hộp thoại chọn ảnh trên TikTok / Facebook Web">
              {copiedPath ? '✓ Đã copy đường dẫn' : '📋 Copy đường dẫn'}
            </button>
            <button type="button" className="small-btn primary" disabled={busy} onClick={openExportFolder} title="Mở thẳng thư mục chứa các ảnh .jpg đánh số 01..N">
              📂 Mở thư mục
            </button>
          </div>
        </div>
      )}

      {!slideMode ? (
        <div className="outputs">
          {r.outputs.map((o) => renderOutputCard(o))}
        </div>
      ) : (
        <div className="stack" style={{ gap: 10 }}>
          {slidePacks.map((pack, pi) => {
            const packCodes = [...new Set(pack.flatMap((o) => (o.codes?.length ? o.codes : o.code ? [o.code] : [])))];
            return (
              <div key={pi} className="tiktok-slide-pack stack">
                <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <b>🎞️ Bài {pi + 1} · {pack.length} slide</b>
                    {packCodes.length > 0 && (
                      <span className="small muted">Mã trong bài: {packCodes.join(' · ')}</span>
                    )}
                  </div>
                  <div className="row gap-xs">
                    <button type="button" className="small-btn" disabled={busy} onClick={() => downloadZip(pi)}>
                      📦 Tải ZIP bài {pi + 1} (.jpg)
                    </button>
                    {pack.length >= 2 && (
                      <button type="button" className="small-btn primary" disabled={busy} onClick={() => setSlideModalPacks([pack])}>
                        🚀 Đăng bài này
                      </button>
                    )}
                  </div>
                </div>
                <div className="outputs">
                  {pack.map((o, si) => renderOutputCard(o, si + 1))}
                </div>
              </div>
            );
          })}
          {r.outputs.some((o) => o.status !== 'done' || !o.outputUrl) && (
            <div className="stack">
              <small className="muted">Ảnh đang chờ / chưa hoàn thành:</small>
              <div className="outputs">
                {r.outputs.filter((o) => o.status !== 'done' || !o.outputUrl).map((o) => renderOutputCard(o))}
              </div>
            </div>
          )}
        </div>
      )}

      {savedMsg && <span className="ok small">{savedMsg}</span>}
      {error && <div className="err">{error}</div>}
      {zoomOut?.outputUrl && (
        <ImageZoom
          url={zoom.coded && zoomOut.codedUrl ? zoomOut.codedUrl : zoomOut.outputUrl}
          name={`${zoomOut.code ? `[${zoomOut.code}] ` : ''}${zoomOut.label}${zoom.coded ? ' (có mã)' : ''}`}
          downloadUrl={zoom.coded && zoomOut.codedUrl ? zoomOut.codedUrl : zoomOut.outputUrl}
          onClose={() => setZoom(null)}
        >
          {zoomOut.codedUrl && (
            <button className="small" onClick={() => setZoom((z) => ({ ...z, coded: !z.coded }))}>
              {zoom.coded ? 'Xem ảnh gốc' : (zoomOut.codes?.length ? '🏷️ Xem ảnh có mã' : '🖼️ Xem ảnh có logo')}
            </button>
          )}
        </ImageZoom>
      )}
      {slideModalPacks && (
        <TikTokSlidesModal
          run={r}
          packs={slideModalPacks}
          state={state}
          refresh={refresh}
          onClose={() => setSlideModalPacks(null)}
          onOpenProducts={onOpenProducts}
        />
      )}
      <small className="muted">Bấm vào ảnh hoặc 🔍 để phóng to. Ảnh được tải về từ Flow ở bản 2K Upscaled (≈1536×2752). Chọn chế độ <b>🎞️ Bài TikTok Slide</b> để gom {perPost} ảnh thành 1 bài trượt Photo Mode, tải ZIP JPG hoặc đăng thẳng qua Zernio.{r.hasProductInputs && <> Bấm <b>🏷️ Mã & sản phẩm</b> để đặt mã cho từng món và xuất Excel DiamondShop.</>}</small>
    </div>
  );
}

// Ảnh xem trước của lần chạy (quy trình khai báo previewJobs, vd. tab Nam: KOL/KOC mặc từng outfit, mặt trước + mặt sau):
// mỗi ảnh là thẻ job thu gọn (Thử lại / Sửa prompt / chọn lần tạo), bấm ảnh hoặc 🔍 để phóng to. Người dùng duyệt xong mới
// bấm Tiếp tục trên thẻ lần chạy.
function PreviewGallery({ run: r, jobs, refresh }) {
  const byId = useMemo(() => Object.fromEntries(jobs.map((j) => [j.id, j])), [jobs]);
  const [zoom, setZoom] = useState(null); // key ảnh đang phóng to
  const groups = [...new Set(r.previews.map((p) => p.group))];
  const zoomed = zoom && r.previews.find((p) => p.key === zoom);
  return (
    <div className="stack">
      <b>Ảnh xem trước ({r.previews.filter((p) => p.status === 'done').length}/{r.previews.length})</b>
      {groups.map((g) => (
        <div key={g} className="stack" style={{ gap: 4 }}>
          <small className="muted">{g}</small>
          <div className="outputs">
            {r.previews.filter((p) => p.group === g).map((p) => {
              const job = byId[p.id];
              return (
                <div key={p.key} className="output stack">
                  <small className="ellipsis" title={p.label}>{p.label}</small>
                  {job ? (
                    <div className="zoomable" onClick={(e) => { if (p.outputUrl && e.target.tagName === 'IMG') setZoom(p.key); }} title={p.outputUrl ? 'Bấm vào ảnh để phóng to' : undefined}>
                      <JobCard compact job={job} refresh={refresh} />
                    </div>
                  ) : p.preset && p.outputUrl ? (
                    // Ảnh outfit người dùng tạo sẵn ở ô nhập: lần chạy dùng thẳng, không có job nên không có Thử lại
                    <img className="preset-shot" src={p.outputUrl} alt="" onClick={() => setZoom(p.key)} title="Ảnh tạo sẵn ở thẻ outfit — muốn đổi thì tạo lại ở đó rồi chạy lần mới. Bấm để phóng to" />
                  ) : <span className="muted">–</span>}
                  {p.outputUrl && (
                    <div className="row gap-xs" style={{ flexWrap: 'wrap' }}>
                      <a onClick={() => setZoom(p.key)} title="Xem ảnh to">🔍 Phóng to</a>
                      <a href={p.outputUrl} download>Tải về</a>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
      {zoomed?.outputUrl && <ImageZoom url={zoomed.outputUrl} name={zoomed.label} downloadUrl={zoomed.outputUrl} onClose={() => setZoom(null)} />}
    </div>
  );
}

// ---------- Mã & sản phẩm (Ảnh model mặc đồ): nhiều font chữ ký kiểu Laurel + khung hoa lá / không khung + Excel ----------
// Giá & Hoa hồng luôn là số nguyên dương (không dấu chấm, phẩy, số âm hay 0)
const parsePositiveInt = (raw) => {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'number') {
    const n = Math.round(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  const s = String(raw).trim();
  if (!s || s.startsWith('-')) return null;
  const digits = s.replace(/\D/g, '').replace(/^0+/, '');
  if (!digits) return null;
  const n = Number(digits);
  return Number.isFinite(n) && n > 0 ? n : null;
};

const INT_NAV_KEYS = new Set(['Backspace', 'Delete', 'Tab', 'Enter', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);
const handlePositiveIntKeyDown = (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || INT_NAV_KEYS.has(e.key) || /^[0-9]$/.test(e.key)) return;
  e.preventDefault();
};

function badgeDisplayText(row, codeVal, showSlotPrefix) {
  const cleanCode = codeVal || '';
  if (row?.outfitItemCount >= 2 && showSlotPrefix && row?.slotShort) {
    return `${row.slotShort} · ${cleanCode || 'MÃ'}`;
  }
  return cleanCode || row?.slotShort || 'MÃ';
}

// Xem trước đồng thời TẤT CẢ khung mã + Logo thương hiệu của 1 Bộ bằng chính canvas renderer (WYSIWYG 100% khớp ảnh 2K); kéo thả trực tiếp!
function MultiBadgePreview({ frameUrl, frame, badges, activeKey, badgePrefs, fontTick, onSelectKey, onChange, brandLogo = null, onBrandLogoChange = null }) {
  const ref = useRef();
  const dragKeyRef = useRef(null);
  const [draggingKey, setDraggingKey] = useState(null);

  const ar = frame.width / frame.height || 9 / 16;
  let h = 260;
  let pw = Math.round(h * ar);
  if (pw > 330) { pw = 330; h = Math.round(pw / ar); }
  const k = h / frame.height;

  const badgeVisuals = useMemo(
    () => badges.map((b) => ({ ...b, rendered: renderBadgeData(b.text, frame, b.scale, badgePrefs) })),
    [badges, frame.height, frame.width, badgePrefs.style, badgePrefs.frame, badgePrefs.tone, badgePrefs.softCase, fontTick],
  );

  const coordsOf = (e) => {
    const rect = ref.current.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    return { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 };
  };

  const activeInGroup = badges.some((b) => b.key === activeKey) ? activeKey : badges[0]?.key;

  const down = (e, targetKey = null) => {
    e.preventDefault();
    e.stopPropagation();
    if (targetKey === '__brand_logo__') {
      dragKeyRef.current = '__brand_logo__';
      setDraggingKey('__brand_logo__');
      ref.current.setPointerCapture?.(e.pointerId);
      onBrandLogoChange?.(coordsOf(e));
      return;
    }
    const chosen = targetKey || activeInGroup;
    if (!chosen) return;
    dragKeyRef.current = chosen;
    setDraggingKey(chosen);
    onSelectKey(chosen);
    ref.current.setPointerCapture?.(e.pointerId);
    onChange(chosen, coordsOf(e));
  };
  const move = (e) => {
    if (!dragKeyRef.current) return;
    if (dragKeyRef.current === '__brand_logo__') {
      onBrandLogoChange?.(coordsOf(e));
      return;
    }
    onChange(dragKeyRef.current, coordsOf(e));
  };
  const up = () => {
    dragKeyRef.current = null;
    setDraggingKey(null);
  };

  return (
    <div
      ref={ref}
      className={'badge-preview' + (draggingKey ? ' dragging' : '')}
      style={{ width: pw, height: h }}
      onPointerDown={(e) => down(e, null)}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      title="Kéo từng khung mã hoặc logo thương hiệu để đặt đúng vị trí"
    >
      {frameUrl ? <img src={frameUrl} alt="" draggable={false} /> : <div className="no-frame">Chưa có ảnh kết quả (đang render)</div>}
      {badgeVisuals.map((b) => {
        const isActive = badges.length > 1 && b.key === activeKey;
        return (
          <div
            key={b.key}
            className={'code-badge canvas-badge' + (isActive ? ' active-badge' : '')}
            onPointerDown={(e) => down(e, b.key)}
            style={{
              left: `${b.x * 100}%`,
              top: `${b.y * 100}%`,
              width: Math.max(12, Math.round(b.rendered.width * k)),
              height: Math.max(8, Math.round(b.rendered.height * k)),
              opacity: b.hasCode ? 1 : 0.45,
            }}
            title={`Kéo để đặt vị trí cho ${b.rendered.displayText || b.text}`}
          >
            <img src={b.rendered.dataUrl} alt="" draggable={false} />
          </div>
        );
      })}
      {brandLogo?.enabled && brandLogo.previewUrl && (() => {
        const bwPx = Math.max(18, Math.round((brandLogo.widthPx || 100) * k));
        const bhPx = brandLogo.type === 'text' && brandLogo.heightPx
          ? Math.max(10, Math.round(brandLogo.heightPx * k))
          : null;
        const halfW = Math.min(0.49, (bwPx / 2 + 2) / (pw || 1));
        const halfH = Math.min(0.49, ((bhPx || bwPx * 0.55) / 2 + 2) / (h || 1));
        const cx = Math.min(1 - halfW, Math.max(halfW, brandLogo.x ?? DEFAULT_BRAND_LOGO_POS.x));
        const cy = Math.min(1 - halfH, Math.max(halfH, brandLogo.y ?? DEFAULT_BRAND_LOGO_POS.y));
        return (
          <div
            className={'code-badge canvas-badge brand-logo-badge' + (draggingKey === '__brand_logo__' ? ' active-badge' : '')}
            onPointerDown={(e) => down(e, '__brand_logo__')}
            style={{
              left: `${cx * 100}%`,
              top: `${cy * 100}%`,
              width: bwPx,
              ...(bhPx ? { height: bhPx } : { height: 'auto' }),
              opacity: brandLogo.opacity ?? 1,
            }}
            title="Kéo logo thương hiệu để đặt đè lên ngôi sao Gemini ở góc phải dưới"
          >
            <img src={brandLogo.previewUrl} alt="Logo thương hiệu" draggable={false} />
          </div>
        );
      })()}
    </div>
  );
}

// Bảng "Mã & sản phẩm": hỗ trợ nhiều sản phẩm trên cùng 1 ảnh (Áo Trái trên, Quần/Váy Phải trên, Khoác/Túi đối xứng)
// + 10 font chữ ký & serif + 6 kiểu khung hoa lá / không khung + logo thương hiệu che Gemini + xuất Excel 6 cột DiamondShop.
function ProductCodeSheet({ run: r, state, refresh, onClose }) {
  const isMale = r.workflow === 'anh-model-nam' || r.workflow === 'fb-concept-nam' || r.workflow === 'anh-ngoai-nam';
  const [frame, setFrame] = useState(null);
  const [rows, setRows] = useState(null);
  const [showCode, setShowCode] = useState(true);
  const [badgeStyle, setBadgeStyle] = useState(() => (isMale ? 'modern_male' : 'laurel_script'));
  const [badgeFrame, setBadgeFrame] = useState(() => (isMale ? 'boutique_pill' : 'laurel_wreath'));
  const [badgeTone, setBadgeTone] = useState('light');
  const [softCase, setSoftCase] = useState(() => !isMale);
  const [showSlotPrefix, setShowSlotPrefix] = useState(true);
  const [brandLogo, setBrandLogo] = useState(() => ({ ...DEFAULT_BRAND_LOGO_POS, enabled: false, type: 'image', assetId: null, text: '' }));
  const [saveLogoDefault, setSaveLogoDefault] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadedLogos, setUploadedLogos] = useState({});
  const [fontTick, setFontTick] = useState(0);
  const [activeKey, setActiveKey] = useState(null);
  const [codeIndex, setCodeIndex] = useState({ catalog: [], prefixes: [], codeOwners: {} });
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(null);
  const [copied, setCopied] = useState(false);
  const { busy, error, run, setError } = useAction();

  const logoAssets = useMemo(() => (state?.assets || []).filter((a) => a.kind === 'logo'), [state?.assets]);

  useEffect(() => {
    let alive = true;
    ensureBadgeFontLoaded(badgeStyle).then(() => alive && setFontTick((n) => n + 1));
    return () => { alive = false; };
  }, [badgeStyle]);

  useEffect(() => {
    let alive = true;
    api.runProducts(r.id)
      .then((d) => {
        if (!alive) return;
        setFrame(d.frame);
        setRows((d.rows || []).map((x) => ({ ...x, initialSavedCode: x.codeSaved ? x.code : null })));
        if (d.codeIndex) setCodeIndex(d.codeIndex);
        if (typeof d.badgePrefs?.showCode === 'boolean') setShowCode(d.badgePrefs.showCode);
        if (d.badgePrefs?.style) setBadgeStyle(d.badgePrefs.style);
        if (d.badgePrefs?.frame) setBadgeFrame(d.badgePrefs.frame);
        if (d.badgePrefs?.tone) setBadgeTone(d.badgePrefs.tone);
        if (typeof d.badgePrefs?.softCase === 'boolean') setSoftCase(d.badgePrefs.softCase);
        if (typeof d.badgePrefs?.showSlotPrefix === 'boolean') setShowSlotPrefix(d.badgePrefs.showSlotPrefix);
        if (d.badgePrefs?.brandLogo) setBrandLogo(d.badgePrefs.brandLogo);
        if (typeof d.brandLogoDefaultSaved === 'boolean') setSaveLogoDefault(d.brandLogoDefaultSaved);
      })
      .catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [r.id]);

  const patchLogo = (patch) => {
    setBrandLogo((cur) => ({ ...(cur || DEFAULT_BRAND_LOGO_POS), ...patch }));
    setDirty(true);
  };

  const handleToggleLogo = (enabled) => {
    const firstLogoId = logoAssets[0]?.id || state?.settings?.watermarkImageId || null;
    if (enabled && brandLogo?.type !== 'text' && !brandLogo?.assetId && firstLogoId) {
      patchLogo({ enabled, type: 'image', assetId: firstLogoId });
    } else if (enabled && brandLogo?.type !== 'text' && !brandLogo?.assetId && !firstLogoId && brandLogo?.text?.trim()) {
      patchLogo({ enabled, type: 'text' });
    } else {
      patchLogo({ enabled });
    }
  };

  const handleUploadLogo = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingLogo(true);
    setError(null);
    try {
      const asset = await api.uploadAsset('logo', file);
      if (asset?.id && asset?.url) {
        setUploadedLogos((m) => ({ ...m, [asset.id]: asset.url }));
      }
      await refresh();
      patchLogo({ enabled: true, type: 'image', assetId: asset.id });
    } catch (err) {
      setError(err.message);
    } finally {
      setUploadingLogo(false);
    }
  };

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'INPUT') onClose(); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);

  const codedSig = (r.outputs || []).map((o) => `${o.outfitId}:${o.codedUrl || ''}:${o.codedStale ? 1 : 0}`).join('|');
  useEffect(() => {
    if (!rows || dirty) return;
    let alive = true;
    api.runProducts(r.id).then((d) => {
      if (!alive) return;
      setRows((d.rows || []).map((x) => ({ ...x, initialSavedCode: x.codeSaved ? x.code : null })));
      if (d.codeIndex) setCodeIndex(d.codeIndex);
    }).catch(() => {});
    return () => { alive = false; };
  }, [codedSig]);

  const update = (key, patch) => {
    setRows((rs) => {
      const target = rs.find((x) => x.key === key);
      // Nếu Mix & Match dùng cùng 1 ảnh sản phẩm ở nhiều Bộ -> tự đồng bộ mã sản phẩm & Link Shopee Aff theo cùng ảnh
      if (target?.assetId && (patch.code !== undefined || patch.affiliateUrl !== undefined)) {
        const sharedPatch = {
          ...(patch.code !== undefined ? { code: patch.code } : {}),
          ...(patch.affiliateUrl !== undefined ? { affiliateUrl: patch.affiliateUrl } : {}),
        };
        return rs.map((x) => (x.key === key ? { ...x, ...patch } : x.assetId === target.assetId ? { ...x, ...sharedPatch } : x));
      }
      return rs.map((x) => (x.key === key ? { ...x, ...patch } : x));
    });
    setDirty(true);
  };
  const updateBadge = (key, patch) => {
    setRows((rs) => rs.map((x) => (x.key === key ? { ...x, badge: { ...x.badge, ...patch } } : x)));
    setDirty(true);
  };
  const resetOutfitLayout = (outfitKey) => {
    setRows((rs) => rs.map((x) => {
      if (x.outfitKey !== outfitKey) return x;
      const d = x.defaultBadge || { x: 0.5, y: 0.12, scale: 1 };
      return { ...x, badge: { ...x.badge, x: d.x, y: d.y, scale: d.scale } };
    }));
    setDirty(true);
  };
  const applyScaleAll = (scale) => {
    setRows((rs) => rs.map((x) => ({ ...x, badge: { ...x.badge, scale } })));
    setDirty(true);
  };

  const codeOf = (row) => normalizeCodeInput(row.code).replace(/^_+|_+$/g, '');
  const takenCodesForRow = (row) =>
    new Set(
      (rows || [])
        .filter((x) => x.key !== row.key && (!row.assetId || x.assetId !== row.assetId))
        .map((x) => codeOf(x))
        .filter(Boolean),
    );

  const resuggest = (row) =>
    run(async () => {
      const taken = [...takenCodesForRow(row)];
      const prefix = extractPrefixFromInput(row.code || '');
      const { code } = await api.suggestProductCode(row.name, taken, prefix, isMale ? 'male' : 'female');
      update(row.key, { code });
    });

  // Chỉ báo trùng mã khi 2 SẢN PHẨM KHÁC NHAU đặt cùng 1 mã (Mix & Match cùng assetId dùng chung mã là hợp lệ!)
  const dupCodes = useMemo(() => {
    if (!rows) return new Set();
    const owner = new Map();
    const dups = new Set();
    for (const row of rows) {
      const c = codeOf(row);
      if (!c) continue;
      const aId = row.assetId || row.key;
      if (owner.has(c) && owner.get(c) !== aId) dups.add(c);
      else owner.set(c, aId);
    }
    return dups;
  }, [rows]);

  const dbAssetConflictOf = (row) => {
    const c = codeOf(row);
    if (!c || !isValidCode(c) || c === row.initialSavedCode) return false;
    const owners = codeIndex?.codeOwners || {};
    const ownerAsset = owners[c];
    return !!ownerAsset && (!row.assetId || ownerAsset !== row.assetId);
  };
  const badCode = (row) => {
    const c = codeOf(row);
    return c && (!isValidCode(c) || dupCodes.has(c) || dbAssetConflictOf(row));
  };
  const invalid = rows ? rows.filter(badCode).length : 0;
  const withCode = rows ? rows.filter((x) => codeOf(x)).length : 0;

  const outfitGroups = useMemo(() => {
    if (!rows) return [];
    const map = new Map();
    for (const row of rows) {
      const gk = row.outfitKey || row.key;
      if (!map.has(gk)) map.set(gk, { outfitKey: gk, outfitLabel: row.outfitLabel || `Bộ #${map.size + 1}`, rows: [] });
      map.get(gk).rows.push(row);
    }
    return [...map.values()];
  }, [rows]);

  const badgePrefs = { showCode, style: badgeStyle, frame: badgeFrame, tone: badgeTone, softCase, showSlotPrefix };

  const brandTextRendered = useMemo(() => {
    if (!brandLogo?.enabled || brandLogo.type !== 'text') return null;
    return renderBrandTextData(brandLogo.text || '@shop', frame || { width: 720, height: 1280 }, brandLogo.scale, { style: badgeStyle, tone: badgeTone });
  }, [brandLogo?.enabled, brandLogo?.type, brandLogo?.text, brandLogo?.scale, frame?.width, frame?.height, badgeStyle, badgeTone, fontTick]);

  const previewBrandLogo = useMemo(() => {
    if (!brandLogo?.enabled) return null;
    if (brandLogo.type === 'text') {
      if (!brandTextRendered) return null;
      return {
        enabled: true,
        type: 'text',
        previewUrl: brandTextRendered.dataUrl,
        widthPx: brandTextRendered.width,
        heightPx: brandTextRendered.height,
        x: brandLogo.x,
        y: brandLogo.y,
        scale: brandLogo.scale,
        opacity: brandLogo.opacity,
      };
    }
    const asset = logoAssets.find((a) => a.id === brandLogo.assetId);
    const previewUrl = asset?.url || uploadedLogos[brandLogo.assetId] || null;
    if (!previewUrl) return null;
    return {
      enabled: true,
      type: 'image',
      previewUrl,
      widthPx: Math.max(36, Math.round((frame?.width || 720) * 0.14 * (brandLogo.scale || 1))),
      x: brandLogo.x,
      y: brandLogo.y,
      scale: brandLogo.scale,
      opacity: brandLogo.opacity,
    };
  }, [brandLogo, brandTextRendered, logoAssets, uploadedLogos, frame?.width]);

  const logoValidationErr = useMemo(() => {
    if (!brandLogo?.enabled) return null;
    if (brandLogo.type === 'text') return !(brandLogo.text || '').trim() ? 'Nhập chữ thương hiệu trước khi lưu' : null;
    return !brandLogo.assetId ? 'Chọn hoặc tải ảnh logo thương hiệu trước khi lưu' : null;
  }, [brandLogo?.enabled, brandLogo?.type, brandLogo?.assetId, brandLogo?.text]);

  const payload = (withPng) =>
    Object.fromEntries(
      rows.map((x) => {
        const c = codeOf(x);
        const text = badgeDisplayText(x, c, showSlotPrefix);
        return [
          x.key,
          {
            code: c,
            name: x.name,
            price: x.price,
            commission: x.commission,
            affiliateUrl: x.affiliateUrl ?? '',
            badge: {
              x: x.badge.x,
              y: x.badge.y,
              scale: x.badge.scale,
              png: withPng && showCode && c && frame ? renderBadgePng(text, frame, x.badge.scale, badgePrefs) : null,
              frameWidth: frame?.width,
              frameHeight: frame?.height,
            },
          },
        ];
      }),
    );

  const fetchCommission = (row) =>
    run(async () => {
      const res = await api.fetchAssetCommission(row.assetId, true);
      if (!res.ok) throw new Error(res.message || 'Không lấy được hoa hồng');
      update(row.key, { commission: parsePositiveInt(res.commission), commissionRateText: res.commissionRateText });
    });

  const fetchShopeeMeta = (row) =>
    run(async () => {
      const url = (row.affiliateUrl || row.shopeeUrl || '').trim();
      if (!/^https?:\/\//i.test(url)) throw new Error('Dán link sản phẩm Shopee (https://...) vào ô Link trước khi bấm Lấy TT Shopee');
      const res = await api.fetchProduct(url);
      const patch = {};
      if (res?.title) patch.name = res.title;
      const p = parsePositiveInt(res?.price);
      if (p != null) patch.price = p;
      const c = parsePositiveInt(res?.commission);
      if (c != null) patch.commission = c;
      if (res?.commissionRateText) patch.commissionRateText = res.commissionRateText;
      if (res?.commissionRateBps) patch.commissionRateBps = res.commissionRateBps;
      if (res?.itemId) patch.itemId = res.itemId;
      if (res?.platform) patch.platform = res.platform;
      if (res?.affiliateUrl && !row.affiliateUrl) patch.affiliateUrl = res.affiliateUrl;
      if (res?.title && !row.initialSavedCode) {
        try {
          const taken = [...takenCodesForRow(row)];
          const sug = await api.suggestProductCode(res.title, taken, '', isMale ? 'male' : 'female');
          if (sug?.code) patch.code = sug.code;
        } catch {}
      }
      update(row.key, patch);
    });

  const save = () =>
    run(async () => {
      await ensureBadgeFontLoaded(badgeStyle);
      const logoPayload = brandLogo
        ? {
            enabled: !!brandLogo.enabled,
            type: brandLogo.type === 'text' ? 'text' : 'image',
            assetId: brandLogo.assetId || null,
            text: (brandLogo.text || '').trim(),
            x: brandLogo.x,
            y: brandLogo.y,
            scale: brandLogo.scale,
            opacity: brandLogo.opacity,
            coverGemini: brandLogo.coverGemini !== false,
            ...(brandLogo.enabled && brandLogo.type === 'text' && (brandLogo.text || '').trim() && frame
              ? {
                  png: renderBrandTextPng(brandLogo.text.trim(), frame, brandLogo.scale, { style: badgeStyle, tone: badgeTone }),
                  frameWidth: frame.width,
                  frameHeight: frame.height,
                }
              : {}),
          }
        : null;
      const res = await api.saveRunProducts(r.id, {
        products: payload(true),
        badgePrefs: { ...badgePrefs, ...(logoPayload ? { brandLogo: logoPayload } : {}) },
        saveBrandLogoDefault: saveLogoDefault,
      });
      setRows((res.rows || []).map((x) => ({ ...x, initialSavedCode: x.codeSaved ? x.code : null })));
      if (res.codeIndex) setCodeIndex(res.codeIndex);
      if (typeof res.badgePrefs?.showCode === 'boolean') setShowCode(res.badgePrefs.showCode);
      if (res.badgePrefs?.brandLogo) setBrandLogo(res.badgePrefs.brandLogo);
      setDirty(false);
      setSaved({ at: Date.now(), remerge: res.remerge });
      await refresh();
    });

  const download = () =>
    run(async () => {
      const { blob, filename } = await api.exportRunProducts(r.id, dirty ? { products: payload(false) } : null);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    });

  const copyCodes = async () => {
    try {
      await navigator.clipboard.writeText(rows.map((x) => `${codeOf(x)}\t${x.name}`).join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) { setError('Không sao chép được: ' + e.message); }
  };

  const badgeSt = r.stages?.badge?.status;
  const printing = r.status === 'running' && (r.stage === 'badge' || badgeSt === 'running' || badgeSt === 'pending');
  const outputs = r.outputs || [];
  const codedCodes = [...new Set(outputs.filter((o) => o.codedUrl && !o.codedStale).flatMap((o) => (o.codes?.length ? o.codes : o.code ? [o.code] : [])))];
  const codedLogosCount = outputs.filter((o) => o.codedUrl && !o.codedStale && o.codedHasLogo).length;
  const codedStale = outputs.some((o) => o.codedStale);
  const rendered = outputs.some((o) => o.status === 'done');
  let note = null;
  if (printing) note = ['busy', '⏳ Đang cập nhật ảnh kết quả… (xem bước "In mã lên ảnh" trên thẻ lần chạy)'];
  else if (r.status === 'failed' && r.stage === 'badge') note = ['warn', `In mã / logo lên ảnh lỗi: ${r.error || ''}`];
  else if (codedStale) note = ['warn', r.status === 'running' ? '⚠ Ảnh kết quả chưa cập nhật cấu hình mới — sẽ áp dụng khi render xong.' : '⚠ Ảnh kết quả chưa cập nhật cấu hình mã / logo / font mới (bấm Lưu hoặc tiếp tục lần chạy để cập nhật).'];
  else if (!showCode && codedLogosCount) note = ['ok', `✓ Đang tắt in mã sản phẩm — chỉ gắn logo thương hiệu trên ${codedLogosCount} ảnh (không có chữ mã).`];
  else if (!showCode && rendered) note = ['ok', '✓ Đang để nguyên ảnh gốc (không in mã sản phẩm) — tải ảnh, gói ZIP & đăng TikTok/Facebook sẽ dùng ảnh sạch không chữ.'];
  else if (codedCodes.length && codedLogosCount) note = ['ok', `✓ Đã in mã (${codedCodes.join(', ')}) + logo thương hiệu che Gemini lên ${codedLogosCount} ảnh — dùng sẵn cho ZIP & TikTok Slide.`];
  else if (codedCodes.length) note = ['ok', `✓ Đã in mã lên ảnh: ${codedCodes.join(', ')} — tải "ảnh có mã" ở Ảnh kết quả hoặc gói ZIP TikTok.`];
  else if (codedLogosCount) note = ['ok', `✓ Đã gắn logo thương hiệu che logo Gemini trên ${codedLogosCount} ảnh — tải hoặc đăng TikTok Slide sẽ tự dùng ảnh đã che logo.`];
  else if (rendered) note = ['', 'Ảnh kết quả hiện chưa in mã hoặc logo nào — đặt mã / bật logo thương hiệu rồi bấm Lưu & in lên ảnh. Ảnh gốc vẫn giữ nguyên.'];
  else note = ['', 'Chưa có ảnh kết quả (đang render). Vẫn đặt mã / bật logo / tải Excel được; hệ thống sẽ tự in khi render xong.'];

  return (
    <div className="lightbox" onClick={onClose}>
      <div className="products-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row between">
          <div>
            <h2>🏷️ Mã & sản phẩm — {outfitGroups.length} Bộ ({rows ? rows.length : r.productItemCount || 0} sản phẩm)</h2>
            <small className="muted">
              Khi 1 ảnh mặc 2–4 món (VD Áo + Quần/Váy), hệ thống tự chia vị trí Trái trên (Áo/Bộ) · Phải trên (Quần/Váy) · Tầng 2 (Khoác/Túi) và in đủ các mã lên cùng 1 ảnh 2K. Excel 6 cột (Mã · Giá · Tên sản phẩm · Ảnh · Hoa hồng Shopee · Link Shopee Aff) xuất đủ từng món.
              {frame && ` Ảnh ${frame.width}×${frame.height}${frame.probed ? '' : ' (ước lượng)'}.`}
            </small>
          </div>
          <button className="lightbox-close" onClick={onClose} title="Đóng (Esc)">×</button>
        </div>

        {!rows ? (
          <p className="muted">{error ? '' : 'Đang tải…'}</p>
        ) : (
          <>
            {/* Thanh chọn Font chữ ký / Khung hoa lá / Tông màu */}
            <div className="badge-style-bar stack" style={{ gap: 8 }}>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <b className="small">Font chữ:</b>
            <button
              type="button"
              className={'small-btn' + (!showCode ? ' on primary-outline' : '')}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
              title="Không in chữ mã sản phẩm lên ảnh — để nguyên ảnh gốc sạch chữ đăng TikTok / Facebook (vẫn giữ dữ liệu xuất Excel)"
              onClick={() => { setShowCode(false); setDirty(true); }}
            >
              🚫 Không in mã
            </button>
            {Object.entries(BADGE_FONTS).map(([id, s]) => (
              <button
                key={id}
                type="button"
                className={'small-btn' + (showCode && badgeStyle === id ? ' on primary-outline' : '')}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                title={s.hint}
                onClick={() => { setShowCode(true); setBadgeStyle(id); setDirty(true); }}
              >
                <span style={{ fontFamily: s.font, fontSize: s.script ? 17 : 12, fontWeight: s.weight || 700, lineHeight: 1.1 }}>
                  {s.script ? 'Aodai_01' : 'AODAI_01'}
                </span>
                <span style={{ opacity: 0.78 }}>{s.label}</span>
              </button>
            ))}
          </div>
          {!showCode ? (
            <small className="muted" style={{ background: 'rgba(59,130,246,0.08)', border: '1px solid rgba(59,130,246,0.22)', borderRadius: 6, padding: '6px 10px' }}>
              🖼️ Đang bật <b>Không in mã lên ảnh</b>: ảnh tải về, gói ZIP và bài đăng TikTok/Facebook sẽ để nguyên ảnh sạch không chữ (mã sản phẩm &amp; thông tin trong bảng vẫn giữ nguyên để xuất Excel). Bấm chọn lại bất kỳ font nào ở trên để bật in mã lại.
            </small>
          ) : (
            <>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <b className="small">Kiểu khung:</b>
                {Object.entries(BADGE_FRAMES).map(([id, f]) => (
                  <button
                    key={id}
                    type="button"
                    className={'small-btn' + (badgeFrame === id ? ' on primary-outline' : '')}
                    title={f.hint}
                    onClick={() => { setBadgeFrame(id); setDirty(true); }}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <div className="row between" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <b className="small">Màu sắc:</b>
                  {Object.entries(BADGE_TONES).map(([id, t]) => (
                    <button
                      key={id}
                      type="button"
                      className={'small-btn' + (badgeTone === id ? ' on primary-outline' : '')}
                      onClick={() => { setBadgeTone(id); setDirty(true); }}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <div className="row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                  {fontConfigOf(badgeStyle).script && (
                    <label className="check small" title="Hiển thị chữ mềm kiểu chữ ký (VD: Aodai_01 thay vì AODAI_01) — Excel vẫn xuất chữ in hoa">
                      <input type="checkbox" checked={softCase} onChange={(e) => { setSoftCase(e.target.checked); setDirty(true); }} />
                      Chữ mềm chữ ký (<code>Aodai_01</code>)
                    </label>
                  )}
                  <label className="check small" title="Khi 1 ảnh có từ 2 sản phẩm trở lên, tự thêm nhãn món ở trước mã để khách dễ phân biệt (VD: ÁO · AO_01)">
                    <input type="checkbox" checked={showSlotPrefix} onChange={(e) => { setShowSlotPrefix(e.target.checked); setDirty(true); }} />
                    Hiện tên món khi ảnh có ≥ 2 mã
                  </label>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Thanh chèn Logo thương hiệu góc phải dưới để che logo Gemini trên toàn bộ slide */}
        <div className="brand-logo-bar stack" style={{ gap: 8 }}>
          <div className="row between" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <label className="check" title="Tự động xoá ngôi sao Gemini ở góc phải dưới và dán logo thương hiệu của bạn lên toàn bộ ảnh kết quả & slide TikTok">
              <input type="checkbox" checked={!!brandLogo?.enabled} onChange={(e) => handleToggleLogo(e.target.checked)} />
              <b>🖼️ Chèn logo thương hiệu góc phải dưới (che logo Gemini)</b>
            </label>
            {brandLogo?.enabled && (
              <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  type="button"
                  className={'small-btn' + (brandLogo.type !== 'text' ? ' on primary-outline' : '')}
                  onClick={() => patchLogo({ type: 'image', assetId: brandLogo.assetId || logoAssets[0]?.id || null })}
                >
                  🖼️ Ảnh logo
                </button>
                <button
                  type="button"
                  className={'small-btn' + (brandLogo.type === 'text' ? ' on primary-outline' : '')}
                  onClick={() => patchLogo({ type: 'text' })}
                >
                  ✍️ Chữ thương hiệu
                </button>
                <a onClick={() => patchLogo({ x: DEFAULT_BRAND_LOGO_POS.x, y: DEFAULT_BRAND_LOGO_POS.y, scale: 1 })} title="Đặt lại đúng vị trí che ngôi sao Gemini góc phải dưới">
                  ↺ Góc phải dưới
                </a>
              </div>
            )}
          </div>

          {brandLogo?.enabled && (
            <>
              {brandLogo.type !== 'text' ? (
                <div className="brand-logo-thumb-list">
                  {logoAssets.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      className={'brand-logo-thumb' + (brandLogo.assetId === a.id ? ' on' : '')}
                      onClick={() => patchLogo({ assetId: a.id })}
                      title={a.name}
                    >
                      <img src={a.url} alt="" />
                      <span className="ellipsis" style={{ maxWidth: 110 }}>{a.name}</span>
                    </button>
                  ))}
                  <label className="small-btn" style={{ cursor: uploadingLogo ? 'wait' : 'pointer' }} title="Tải ảnh PNG nền trong suốt hoặc JPG logo shop (lưu vào thư viện Logo)">
                    {uploadingLogo ? '⏳ Đang tải logo…' : '+ Tải ảnh logo'}
                    <input type="file" accept="image/*" hidden disabled={uploadingLogo} onChange={handleUploadLogo} />
                  </label>
                  {logoAssets.length === 0 && !uploadingLogo && (
                    <small className="muted">Chưa có logo nào — bấm <b>+ Tải ảnh logo</b> (nên dùng PNG nền trong suốt) hoặc chọn <b>Chữ thương hiệu</b>.</small>
                  )}
                </div>
              ) : (
                <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <input
                    style={{ width: 260, padding: '5px 8px', fontSize: 12 }}
                    placeholder="@ten_shop hoặc Tên Thương Hiệu"
                    maxLength={80}
                    value={brandLogo.text || ''}
                    onChange={(e) => patchLogo({ text: e.target.value })}
                  />
                  <small className="muted">Gõ tên shop — tự vẽ khung gọn đẹp che ngôi sao Gemini ở góc phải dưới.</small>
                </div>
              )}

              <div className="row brand-logo-sliders" style={{ gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
                <label title="Tăng giảm kích thước logo trên ảnh 2K">
                  <span>Cỡ logo: ×{Number(brandLogo.scale ?? 1).toFixed(2)}</span>
                  <input type="range" min="0.4" max="2.5" step="0.05" value={brandLogo.scale ?? 1} onChange={(e) => patchLogo({ scale: Number(e.target.value) })} />
                </label>
                <label title="Độ rõ nét của logo (100% = che kín hoàn toàn)">
                  <span>Độ đậm: {Math.round((brandLogo.opacity ?? 1) * 100)}%</span>
                  <input type="range" min="0.3" max="1" step="0.05" value={brandLogo.opacity ?? 1} onChange={(e) => patchLogo({ opacity: Number(e.target.value) })} />
                </label>
                <label className="check small" title="Xoá mờ ngôi sao Gemini trắng bên dưới trước khi dán logo PNG trong suốt để không bị hở viền sao">
                  <input type="checkbox" checked={brandLogo.coverGemini !== false} onChange={(e) => patchLogo({ coverGemini: e.target.checked })} />
                  Xoá mờ sao Gemini bên dưới
                </label>
                <label className="check small" title="Ghi nhớ logo và vị trí này để các lần chạy mới trong Ảnh model mặc đồ tự áp dụng sẵn">
                  <input type="checkbox" checked={saveLogoDefault} onChange={(e) => { setSaveLogoDefault(e.target.checked); setDirty(true); }} />
                  Nhớ làm mặc định cho các lần chạy sau
                </label>
              </div>
              {logoValidationErr && <small className="warn-text">⚠ {logoValidationErr}</small>}
            </>
          )}
        </div>

        <table className="table products-table">
            <thead>
              <tr>
                <th className="clip-col">Sản phẩm</th>
                <th>Thông tin & Mã sản phẩm</th>
                <th className="badge-col">Khung mã trên ảnh kết quả</th>
              </tr>
            </thead>
            <tbody>
              {outfitGroups.map((group) => {
                const first = group.rows[0];
                const previewBadges = group.rows.map((x) => {
                  const c = codeOf(x);
                  return {
                    key: x.key,
                    text: badgeDisplayText(x, c, showSlotPrefix),
                    hasCode: !!c,
                    x: x.badge.x,
                    y: x.badge.y,
                    scale: x.badge.scale,
                  };
                });
                const activeRow = group.rows.find((x) => x.key === activeKey) || first;

                return group.rows.map((row, ri) => (
                  <tr key={row.key} className={ri === 0 ? 'outfit-group-start' : ''}>
                    <td className="clip-col">
                      <b>#{row.index}</b>{' '}
                      {row.slotLabel && <span className="slot-pill">{row.slotLabel}</span>}
                      <div className="small muted">{group.outfitLabel} · {row.clipName}</div>
                      <div className="row gap-xs" style={{ marginTop: 4, alignItems: 'flex-start' }}>
                        {row.thumbUrl ? <img className="mini-thumb" src={row.thumbUrl} alt="" title={row.assetName || 'Ảnh sản phẩm'} style={{ width: 64, height: 86 }} /> : <div className="small muted">Không có ảnh SP</div>}
                        {ri === 0 && (row.codedUrl || row.outputUrl) && (
                          <img className="mini-thumb" src={row.codedUrl || row.outputUrl} alt="" title={row.codedUrl ? 'Ảnh kết quả đã in mã — đây là ảnh xuất vào Excel' : 'Ảnh kết quả (chưa in mã)'} style={{ width: 64, height: 86 }} />
                        )}
                      </div>
                      <div className="small muted" style={{ marginTop: 2 }}>{row.renderName ? `Ảnh Excel: ${row.renderCoded ? 'bản có mã' : 'ảnh render'}` : 'Ảnh Excel: chưa render'}</div>
                      {!row.hasMeta && <div className="warn-text">⚠ Chưa có dữ liệu SP</div>}
                    </td>
                    <td>
                      <div className="field-grid">
                        <label>
                          <span>Mã sản phẩm * (chọn danh mục hoặc gõ tiền tố, vd. AO_)</span>
                          <SmartProductCodeField
                            gender={isMale ? 'male' : 'female'}
                            codeIndex={codeIndex}
                            takenCodes={takenCodesForRow(row)}
                            initialSavedCode={row.initialSavedCode}
                            assetId={row.assetId}
                            value={row.code || ''}
                            placeholder={row.suggestedCode}
                            dupInBatch={dupCodes.has(codeOf(row))}
                            onFocus={() => setActiveKey(row.key)}
                            onChange={(next) => update(row.key, { code: next })}
                            rightSlot={(
                              <button
                                type="button"
                                className="small-btn"
                                disabled={busy}
                                onClick={() => resuggest(row)}
                                title="Gợi ý số +1 mới nhất theo danh mục / tiền tố đang chọn"
                              >
                                Gợi ý lại
                              </button>
                            )}
                          />
                        </label>
                        <label>
                          <span>Giá (đ)</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            placeholder="VD: 224640"
                            value={row.price ?? ''}
                            onKeyDown={handlePositiveIntKeyDown}
                            onChange={(e) => update(row.key, { price: parsePositiveInt(e.target.value) })}
                          />
                        </label>
                        <label className="full">
                          <span>Tên sản phẩm (xuất ra cột 3 Excel)</span>
                          <input value={row.name || ''} onChange={(e) => update(row.key, { name: e.target.value })} />
                        </label>
                        <label className="full">
                          <span>
                            Hoa hồng Shopee (đ){row.commissionRateBps ? ` · ${(row.commissionRateBps / 100).toLocaleString('vi-VN')}%` : ''}
                            {row.commissionRateText ? ` (${row.commissionRateText})` : ''}
                          </span>
                          <div className="code-row">
                            <input
                              type="text"
                              inputMode="numeric"
                              pattern="[0-9]*"
                              placeholder="số nguyên dương hoặc lấy từ Shopee"
                              value={row.commission ?? ''}
                              onKeyDown={handlePositiveIntKeyDown}
                              onChange={(e) => update(row.key, { commission: parsePositiveInt(e.target.value) })}
                            />
                            {row.itemId && row.platform === 'shopee' && (
                              <button className="small-btn" disabled={busy} onClick={() => fetchCommission(row)}>🔄 Lấy hoa hồng</button>
                            )}
                          </div>
                        </label>
                        <label className="full">
                          <span>🔗 Link Shopee Aff (đi theo ảnh sản phẩm · xuất ra cột 6 Excel)</span>
                          <div className="code-row">
                            <input
                              type="url"
                              value={row.affiliateUrl || ''}
                              placeholder="https://s.shopee.vn/... (tự điền khi bóc link, hoặc dán tay)"
                              onChange={(e) => update(row.key, { affiliateUrl: e.target.value })}
                            />
                            {/^https?:\/\//i.test((row.affiliateUrl || '').trim()) && (
                              <>
                                <button
                                  type="button"
                                  className="small-btn"
                                  disabled={busy}
                                  onClick={() => fetchShopeeMeta(row)}
                                  title="Tự bóc Tên sản phẩm, Giá, Hoa hồng Shopee và gợi ý Mã +1 từ link vừa dán"
                                  style={{ whiteSpace: 'nowrap' }}
                                >
                                  🔍 Lấy TT Shopee
                                </button>
                                <a className="small" href={row.affiliateUrl.trim()} target="_blank" rel="noreferrer" style={{ whiteSpace: 'nowrap' }}>Mở ↗</a>
                              </>
                            )}
                          </div>
                          {row.shopeeUrl && row.shopeeUrl !== row.affiliateUrl && (
                            <small className="muted">Link gốc SP: <a href={row.shopeeUrl} target="_blank" rel="noreferrer">{row.shopeeUrl}</a></small>
                          )}
                        </label>
                      </div>
                    </td>
                    {ri === 0 && (
                      <td className="badge-col" rowSpan={group.rows.length}>
                        <div className="stack" style={{ gap: 8 }}>
                          {frame && (
                            <MultiBadgePreview
                              frameUrl={first.frameUrl}
                              frame={frame}
                              badges={showCode ? previewBadges : []}
                              activeKey={activeRow.key}
                              badgePrefs={badgePrefs}
                              fontTick={fontTick}
                              brandLogo={previewBrandLogo}
                              onSelectKey={(k) => setActiveKey(k)}
                              onChange={(k, p) => updateBadge(k, p)}
                              onBrandLogoChange={(pos) => patchLogo(pos)}
                            />
                          )}
                          <div className="badge-tools small">
                            {showCode ? (
                              <>
                                <span className="muted">
                                  {group.rows.length > 1
                                    ? <>Đang chỉnh: <b>{activeRow.slotLabel || activeRow.clipName}</b> (bấm trực tiếp từng khung mã trên ảnh để kéo)</>
                                    : 'Kéo khung mã trên hình để đổi vị trí.'}
                                </span>
                                <label>
                                  <span>Cỡ chữ ({activeRow.slotShort || 'Mã'}): ×{Number(activeRow.badge.scale).toFixed(2)}</span>
                                  <input type="range" min="0.45" max="2" step="0.05" value={activeRow.badge.scale} onChange={(e) => updateBadge(activeRow.key, { scale: Number(e.target.value) })} />
                                </label>
                                <div className="row gap-xs" style={{ flexWrap: 'wrap' }}>
                                  <a onClick={() => resetOutfitLayout(group.outfitKey)} title="Đặt lại vị trí Trái/Phải trên gọn đẹp">↺ Vị trí mặc định</a>
                                  {rows.length > 1 && (
                                    <a onClick={() => applyScaleAll(activeRow.badge.scale)} title="Áp cỡ chữ đang chỉnh cho toàn bộ các mã">Áp cỡ chữ cho tất cả</a>
                                  )}
                                </div>
                              </>
                            ) : (
                              <span className="muted">
                                🚫 Không in chữ mã lên ảnh{brandLogo?.enabled ? ' (chỉ chèn logo thương hiệu — kéo logo trên hình để đặt vị trí).' : ' — giữ nguyên ảnh gốc sạch chữ.'}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                    )}
                  </tr>
                ));
              })}
            </tbody>
          </table>
          </>
        )}

        {note && <div className={'merge-note ' + note[0]}>{note[1]}</div>}
        {saved && !dirty && !printing && <small className="ok">Đã lưu lúc {new Date(saved.at).toLocaleTimeString('vi-VN')}{saved.remerge ? ' · đã yêu cầu in mã lên ảnh' : ' · không có gì đổi so với ảnh đã in mã'}</small>}
        {error && <div className="err">{error}</div>}

        <div className="row">
          <button
            className="primary"
            disabled={busy || !rows || invalid > 0 || !frame || !!logoValidationErr}
            onClick={save}
            title={showCode ? 'Lưu mã / thông tin / logo thương hiệu và in lên từng ảnh kết quả' : 'Lưu cấu hình không in mã lên ảnh (giữ nguyên ảnh sạch chữ)'}
          >
            {!showCode
              ? (brandLogo?.enabled ? '💾 Lưu & chỉ chèn logo (không in mã)' : '💾 Lưu (để nguyên ảnh không in mã)')
              : `💾 Lưu & in lên ảnh${withCode && brandLogo?.enabled ? ` (${withCode} mã + logo)` : withCode ? ` (${withCode} mã)` : brandLogo?.enabled ? ' (logo)' : ''}`}
          </button>
          <button disabled={busy || !rows} onClick={download} title="Tải file Excel 6 cột (kèm Link Shopee Aff)">📊 Tải Excel</button>
          <button disabled={!rows} onClick={copyCodes}>{copied ? '✓ Đã sao chép' : '📋 Sao chép mã'}</button>
          {dirty && <small className="muted">Có thay đổi chưa lưu</small>}
          {invalid > 0 && <small className="err">Sửa {invalid} mã không hợp lệ / trùng trước khi lưu</small>}
          {!invalid && logoValidationErr && <small className="err">{logoValidationErr}</small>}
          <span className="grow" />
          <button onClick={onClose}>Đóng</button>
        </div>
      </div>
    </div>
  );
}

const RUN_STATUS = { running: ['Đang chạy', 'blue'], paused: ['Chờ bạn kiểm tra', 'amber'], done: ['Hoàn thành', 'green'], failed: ['Dừng vì lỗi', 'red'], cancelled: ['Đã huỷ', 'gray'] };

function RunCard({ run: r, state, refresh, go, autoOpenProducts = false, onAutoOpened = null }) {
  const [showJobs, setShowJobs] = useState(false);
  const [showProducts, setShowProducts] = useState(false); // bảng Mã & sản phẩm (Ảnh model mặc đồ / Ảnh ngoài)
  const [showDancePatch, setShowDancePatch] = useState(false); // modal So sánh & Vá đoạn sai AI Dancing (0 credit)
  const [syncMs, setSyncMs] = useState(Number(r.options?.syncOffsetMs) || 0);
  useEffect(() => {
    setSyncMs(Number(r.options?.syncOffsetMs) || 0);
  }, [r.options?.syncOffsetMs]);
  useEffect(() => {
    if (autoOpenProducts) {
      setShowProducts(true);
      if (onAutoOpened) onAutoOpened();
    }
  }, [autoOpenProducts, onAutoOpened]);
  const isExternalRun = r.workflow === 'anh-ngoai-nu' || r.workflow === 'anh-ngoai-nam';
  const canProducts = r.hasProductInputs && r.productItemCount > 0;
  const { busy, error, run } = useAction();
  const source = state.sources.find((s) => s.id === r.sourceId);
  const jobs = state.jobs.filter((j) => j.runId === r.id);
  const [label, color] = RUN_STATUS[r.status] || [r.status, 'gray'];
  const bgJob = r.background && jobs.find((j) => j.id === r.background.id);
  const trJob = r.turnaround && jobs.find((j) => j.id === r.turnaround.id); // Fashion V2V: ảnh vóc dáng 16:9
  const kfJob = r.keyframe && jobs.find((j) => j.id === r.keyframe.id); // AI Dancing: Ảnh Bước 2 khớp góc camera video
  // Đang dừng chờ kiểm tra ở bước nào (trước khi tạo video, hay sau khi thay nhân vật)
  const pausedBeforeMotion = r.status === 'paused' && r.stageList.some((s) => s.id === 'motion' && s.status !== 'done');
  const act = (fn) => run(async () => { await fn(); await refresh(); });
  const isSuno = r.workflow === 'nhac-suno';
  const failedImageJobs = jobs.filter((j) => j.type === 'image' && j.status === 'failed');
  const hasLimitErr = failedImageJobs.some((j) => /usage limit|quota|exceeded|limit/i.test(j.error || ''))
    || /usage limit|quota|exceeded|limit/i.test(r.error || '');
  const curImgModel = state.settings?.flowImageModel || 'Nano Banana 3';
  const altImgModel = /nano\s*banana\s*2\.1\b/i.test(curImgModel) ? 'Nano Banana 3' : 'Nano Banana 2.1';

  return (
    <div className={'card stack run' + (r.status === 'failed' ? ' failed' : '')}>
      <div className="row between">
        <div>
          <b>{r.sourceId ? (source?.name || 'Video gốc đã xoá') : (r.name || r.workflowName)}</b>{' '}
          <small className="muted">
            · {r.sourceId
              ? `${r.clipIds.length} đoạn`
              : isSuno
                ? `${r.options?.duration || '10s'} · ${r.options?.aspectRatio || '16:9'}`
                : r.previews?.length
                  ? `${r.previews.length} ảnh xem trước`
                  : `${r.outputs?.length || 0} ảnh`} · {new Date(r.createdAt).toLocaleString('vi-VN')}
          </small>
        </div>
        <span className={`badge ${color}`}>{label}</span>
      </div>

      <div className="stages">
        {r.stageList.filter((s) => !s.hidden).map((s, i) => (
          <React.Fragment key={s.id}>
            {i > 0 && <span className="arrow">→</span>}
            <span className={'stage ' + s.status} title={s.label}>
              {s.status === 'done' ? '✓' : s.status === 'running' ? '⏳' : s.status === 'paused' ? '⏸' : s.status === 'skipped' ? '–' : '○'} {s.label}
              {s.total > 1 && <small> {s.done}/{s.total}</small>}
            </span>
          </React.Fragment>
        ))}
      </div>

      {(r.frameUrl || kfJob || bgJob || r.backgrounds?.length > 0 || trJob || r.backgroundUrl || r.merge?.url) && (
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {r.frameUrl && <figure className="mini"><img src={r.frameUrl} alt="" /><figcaption>Khung hình gốc</figcaption></figure>}
          {kfJob && (
            <div className="stack bg-job">
              <small className="muted">Ảnh Bước 2 – KOL mặc đồ trên nền gốc (0 credit)</small>
              <JobCard compact job={kfJob} refresh={refresh} />
              <small className="muted">So sánh với Khung hình gốc bên cạnh; chưa ưng thì Thử lại / Sửa prompt (0 credit) rồi mới bấm Tiếp tục.</small>
            </div>
          )}
          {trJob && (
            // Thẻ job ảnh vóc dáng 16:9: Thử lại / Sửa prompt / chọn lần tạo. Đổi ảnh → mọi đoạn tạo video lại.
            <div className="stack bg-job wide">
              <small className="muted">Ảnh 1 – vóc dáng toàn thân 16:9 (mặc sản phẩm)</small>
              <JobCard compact job={trJob} refresh={refresh} />
              <small className="muted">Thử lại hoặc chọn lần tạo khác → kiểm tra lại, rồi mọi đoạn tạo video lại (≈20 credit/đoạn).</small>
            </div>
          )}
          {r.anchorUrl && (
            <figure className="mini">
              <img src={r.anchorUrl} alt="" />
              <figcaption>{r.workflow === 'dancing' ? 'Khung cuối Đoạn 1 (khoá màu & ánh sáng sang Đoạn 2)' : 'Mặt đã render (đoạn 1) làm mẫu cho đoạn sau'}</figcaption>
            </figure>
          )}
          {(r.backgrounds?.length > 1 || r.backgrounds?.some((b) => b.reused)) ? (
            r.backgrounds.map((bgItem) => {
              if (bgItem.reused) {
                return (
                  <figure key={bgItem.key} className="mini" title={bgItem.name || 'Bối cảnh sạch dùng lại'}>
                    <img src={bgItem.url || bgItem.thumbUrl} alt={bgItem.name || ''} />
                    <figcaption>
                      ✓ Bối cảnh sạch{r.backgrounds.length > 1 ? ` #${bgItem.index}` : ''} (dùng lại)
                      {bgItem.name && <small className="muted" style={{ display: 'block', wordBreak: 'break-all' }}>{bgItem.name}</small>}
                    </figcaption>
                  </figure>
                );
              }
              const j = jobs.find((x) => x.id === bgItem.id);
              return j ? (
                <div key={bgItem.key} className="stack bg-job">
                  <small className="muted">Bối cảnh sạch #{bgItem.index}</small>
                  <JobCard compact job={j} refresh={refresh} />
                </div>
              ) : null;
            })
          ) : bgJob ? (
            // Thẻ job ảnh bối cảnh: Thử lại / Sửa prompt / chọn lần tạo. Đổi bối cảnh → web tự thay nền lại cho mọi đoạn.
            <div className="stack bg-job">
              <small className="muted">Bối cảnh mới</small>
              <JobCard compact job={bgJob} refresh={refresh} />
              <small className="muted">Thử lại hoặc chọn lần tạo khác → mọi đoạn phải thay bối cảnh lại (≈20 credit/đoạn) và ghép lại.</small>
            </div>
          ) : r.backgroundUrl && <figure className="mini"><img src={r.backgroundUrl} alt="" /><figcaption>Bối cảnh mới</figcaption></figure>}
          {r.merge?.url && (isSuno ? (
            <div className="suno-final-wrap row">
              <figure className="suno-final-fig" style={{ margin: 0 }}>
                <video
                  className={'suno-final-video' + (r.options?.aspectRatio === '9:16' ? ' portrait' : '')}
                  src={r.merge.url}
                  controls
                  preload="metadata"
                  poster={r.merge.thumbUrl}
                />
                <figcaption className="small muted">
                  Video hoàn chỉnh (100% nhạc gốc Suno)
                  {r.merge?.watermarkRemoved !== false && <span style={{ display: 'block', color: 'var(--green)', fontSize: 10 }}>✓ Đã xoá logo Gemini</span>}
                </figcaption>
              </figure>
              <div className="suno-resync-box stack">
                <b className="small">🎚️ Dịch khớp nhạc (0 credit)</b>
                <small className="muted">
                  Nếu miệng mở sớm/trễ hơn nhạc gốc, chỉnh độ dịch âm thanh (ms) rồi bấm Ghép lại — chỉ chạy FFmpeg (~1s), không tốn credit Flow.
                </small>
                <div className="row gap-xs" style={{ flexWrap: 'wrap' }}>
                  {[-500, -200, 0, 200, 500].map((v) => (
                    <button
                      key={v}
                      type="button"
                      className={'small-btn' + (syncMs === v ? ' primary-outline' : '')}
                      disabled={busy}
                      onClick={() => setSyncMs(v)}
                    >
                      {v > 0 ? `+${v}ms` : `${v}ms`}
                    </button>
                  ))}
                </div>
                <div className="row gap-xs" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
                  <input
                    type="number"
                    min={-1500}
                    max={1500}
                    step={50}
                    style={{ width: 90 }}
                    disabled={busy}
                    value={syncMs}
                    onChange={(e) => setSyncMs(Math.max(-1500, Math.min(1500, Number(e.target.value) || 0)))}
                  />
                  <button
                    type="button"
                    className="small-btn primary"
                    disabled={busy || r.status === 'running'}
                    onClick={() => act(() => api.resyncRunAudio(r.id, syncMs))}
                  >
                    🔄 Ghép lại nhạc (0 credit)
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <figure className="mini">
              <video src={r.merge.url} controls preload="metadata" poster={r.merge.thumbUrl} />
              <figcaption>
                Video hoàn chỉnh
                {r.merge?.watermarkRemoved !== false && <span style={{ display: 'block', color: 'var(--green)', fontSize: 10 }}>✓ Đã xoá logo Gemini</span>}
              </figcaption>
            </figure>
          ))}
        </div>
      )}

      {r.stageList.filter((s) => s.note && !s.hidden).map((s) => (
        <small key={s.id} className="muted">ℹ {s.label}: {s.note}</small>
      ))}
      {r.workflow === 'bikini-concept' && (() => {
        const bikiniModelAsset = r.inputs?.model ? state.assets.find((a) => a.id === r.inputs.model) : null;
        const isWrongModel = !bikiniModelAsset || bikiniModelAsset.kind !== 'bikini-model';
        const bikiniModels = state.assets.filter((a) => a.kind === 'bikini-model' && !a.staging);
        const swapModel = (payload) =>
          act(async () => {
            await api.setRunBikiniModel(r.id, payload);
            await refresh();
          });
        return (
          <div
            className="row between"
            style={{
              gap: 10,
              flexWrap: 'wrap',
              padding: '8px 12px',
              borderRadius: 10,
              background: isWrongModel ? 'rgba(245, 158, 11, 0.14)' : 'rgba(236, 72, 153, 0.10)',
              border: `1px solid ${isWrongModel ? 'rgba(245, 158, 11, 0.45)' : 'rgba(244, 114, 182, 0.4)'}`,
              alignItems: 'center',
            }}
          >
            <div className="row" style={{ gap: 10, alignItems: 'center', flex: '1 1 260px', minWidth: 0 }}>
              {bikiniModelAsset?.url ? (
                <img
                  src={bikiniModelAsset.url}
                  alt={bikiniModelAsset.name}
                  style={{ width: 42, height: 56, objectFit: 'cover', borderRadius: 6, border: isWrongModel ? '2px solid #f59e0b' : '2px solid #f472b6', flexShrink: 0 }}
                />
              ) : (
                <div className="muted small" style={{ width: 42, height: 56, borderRadius: 6, border: '1px dashed rgba(255,255,255,0.25)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>?</div>
              )}
              <div className="stack" style={{ gap: 2, minWidth: 0 }}>
                <b className="small">
                  {isWrongModel
                    ? '⚠ Đợt chạy này đang dùng ảnh cũ (chưa phải ảnh KOL mặc Bikini)'
                    : '👙 Ảnh #1 (KOL mặc sẵn Bikini) đang dùng:'}
                </b>
                <small className="muted ellipsis">
                  {isWrongModel
                    ? `Hiện tại: ${bikiniModelAsset?.name || 'chưa chọn'} — nạp ảnh KOL mặc Bikini của bạn để cập nhật ngay cho tất cả slide đang chờ (giữ nguyên bối cảnh đã sạch)!`
                    : `${bikiniModelAsset.name} — bấm "Mở ảnh + Copy Prompt" bên dưới sẽ lấy đúng ảnh này làm Ảnh 01.`}
                </small>
              </div>
            </div>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <FileDrop accept="image/*" onFiles={(files) => files?.[0] && swapModel(files[0])}>
                <button type="button" className="small-btn primary" disabled={busy}>
                  📤 Tải / Đổi ảnh KOL mặc Bikini
                </button>
              </FileDrop>
              <button type="button" className="small-btn" disabled={busy} onClick={() => swapModel({ fromDownloads: true })}>
                📥 Lấy từ Downloads
              </button>
              {bikiniModels.length > 0 && (
                <select
                  className="small"
                  style={{ padding: '4px 6px', maxWidth: 180 }}
                  disabled={busy}
                  value={bikiniModelAsset?.kind === 'bikini-model' ? bikiniModelAsset.id : ''}
                  onChange={(e) => e.target.value && swapModel({ assetId: e.target.value })}
                >
                  <option value="">Chọn ảnh đã tải…</option>
                  {bikiniModels.map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
              )}
            </div>
          </div>
        );
      })()}

      {r.previews?.length > 0 && <PreviewGallery run={r} jobs={jobs} refresh={refresh} />}

      {r.error && <div className="err">{r.error}</div>}
      {r.status === 'paused' && (r.reviewNote ? (
        <div className="alert warn small">⏸ {r.reviewNote}</div>
      ) : pausedBeforeMotion ? (
        <div className="alert warn small">
          ⏸ Ảnh vóc dáng 16:9 đã tạo xong (0 credit). Xem ảnh ở trên; chưa ưng thì <b>Thử lại</b> / <b>Sửa prompt</b> hoặc chọn lần tạo khác.
          Ưng rồi bấm <b>▶ Tiếp tục</b> để tạo video cho từng đoạn (bước này bắt đầu tốn credit, ≈20 credit/đoạn).
        </div>
      ) : (
        <div className="alert warn small">
          ⏸ Đã thay nhân vật + sản phẩm xong. Xem video ở bảng <b>Từng đoạn</b> bên dưới; chưa ưng thì <b>Thử lại</b> / <b>Sửa prompt</b> hoặc thay bằng video từ máy.
          Ưng rồi bấm <b>▶ Tiếp tục</b> để thay bối cảnh (bước này bắt đầu tốn credit).
        </div>
      ))}

      {r.clipRows.length > 0 && <ClipTable run={r} jobs={jobs} refresh={refresh} />}
      {r.scenes?.length > 0 && <SceneTable run={r} jobs={jobs} refresh={refresh} />}
      {r.outputs?.length > 0 && <OutputGallery run={r} jobs={jobs} state={state} refresh={refresh} onOpenProducts={() => setShowProducts(true)} />}
      {showProducts && <ProductCodeSheet run={r} state={state} refresh={refresh} onClose={() => setShowProducts(false)} />}

      <div className="row" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        {r.status === 'paused' && (
          <button
            className="primary"
            disabled={busy}
            onClick={() => act(() => (String(r.stage || '').startsWith('qa_')
              ? api.approvePartQa(r.id, String(r.stage).slice(3), { note: 'Duyệt tay — chạy tiếp phân cảnh sau' })
              : api.resumeRun(r.id)))}
          >
            {String(r.stage || '').startsWith('qa_')
              ? '✅ Duyệt & chạy tiếp phân cảnh sau'
              : (r.resumeLabel || (pausedBeforeMotion ? '▶ Tiếp tục: tạo video' : '▶ Tiếp tục: thay bối cảnh'))}
          </button>
        )}
        {r.status === 'failed' && <button className="primary" disabled={busy} onClick={() => act(() => api.resumeRun(r.id))}>▶ Tiếp tục</button>}
        {r.status === 'failed' && failedImageJobs.length > 0 && state.settings?.engine !== 'mock' && (
          <button
            type="button"
            className={hasLimitErr ? 'primary-outline' : ''}
            disabled={busy}
            title={`Chuyển nhanh sang ${altImgModel} và chạy lại các thẻ ảnh bị lỗi`}
            onClick={() => act(async () => {
              await api.saveSettings({ flowImageModel: altImgModel });
              await api.resumeRun(r.id);
            })}
          >
            ⚡ Đổi sang {altImgModel} &amp; Tiếp tục
          </button>
        )}
        {r.status === 'cancelled' && <button disabled={busy} onClick={() => act(() => api.resumeRun(r.id))}>▶ Chạy tiếp</button>}
        {r.status !== 'done' && (
          <button
            type="button"
            className="small-btn"
            disabled={busy}
            style={{ background: '#0284c7', color: '#fff', border: 'none', fontWeight: 600, padding: '5px 12px' }}
            title="Tải video mới nhất vừa render xong trong cửa sổ Chrome Google Flow về để tiếp tục quy trình này"
            onClick={() => act(async () => {
              await api.importFlowRun(r.id);
              await refresh();
            })}
          >
            📥 Tải video từ Google Flow về
          </button>
        )}
        {(r.status === 'running' || r.status === 'paused') && <button disabled={busy} onClick={() => act(() => api.cancelRun(r.id))}>⏹ Huỷ</button>}
        {r.merge?.status === 'done' && (r.workflow === 'dancing' || r.workflow === 'dancing-frames') && (
          <button
            type="button"
            className="small-btn"
            style={{ background: r.dancePatch?.activePatched ? '#15803d' : '#7c3aed', color: '#fff', border: 'none', fontWeight: 600, padding: '6px 12px' }}
            onClick={() => setShowDancePatch(true)}
            title="So sánh song song Video Gốc vs Video V2V (Extension ChatGPT), gom đúng đoạn sai ra lưới 0 credit và ghép mượt 4 lớp không lag"
          >
            {r.dancePatch?.activePatched ? '✓ Đã vá mượt · Mở lại' : '🩹 So sánh & Vá đoạn sai (0 credit)'}
          </button>
        )}
        {r.merge?.status === 'done' && <button className="primary" onClick={() => go('publish', [r.merge.id])}>🚀 Đăng video →</button>}
        {r.merge?.status === 'done' && <button onClick={() => go('audio', { kind: 'merge', id: r.merge.id })}>🎵 Ghép nhạc</button>}
        {r.merge?.status === 'done' && <button onClick={() => go('merge')}>Xem ở Ghép video</button>}
        {canProducts && (
          <button className={isExternalRun ? 'primary' : ''} onClick={() => setShowProducts(true)} title="Đặt mã sản phẩm, chèn logo thương hiệu lên từng ảnh kết quả và xuất Excel cho DiamondShop">
            🏷️ Mã & sản phẩm{r.productCount ? ` (${r.productCount})` : ''}{r.brandLogoEnabled ? ' · logo' : ''}{(r.outputs || []).some((o) => o.codedStale) ? ' ⚠' : ''}
          </button>
        )}
        {isExternalRun && (
          <label className="small-btn" style={{ cursor: busy ? 'wait' : 'pointer', padding: '6px 10px' }} title="Tải thêm ảnh ChatGPT / ảnh ngoài vào bộ này">
            {busy ? '⏳ Đang thêm…' : '+ Thêm ảnh từ máy'}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              hidden
              disabled={busy}
              onChange={(e) => {
                const files = Array.from(e.target.files || []);
                e.target.value = '';
                if (!files.length) return;
                act(() => api.addExternalImagesToRun(r.id, files));
              }}
            />
          </label>
        )}
        <button className="link" onClick={() => setShowJobs(!showJobs)}>{showJobs ? 'Ẩn' : 'Xem'} {jobs.length} video của lần chạy</button>
        <span className="grow" />
        <ConfirmButton disabled={r.status === 'running'} armedText="Xoá cả lần chạy và video?" onConfirm={() => act(() => api.deleteRun(r.id))}>Xoá</ConfirmButton>
      </div>
      {error && <div className="err">{error}</div>}

      {showJobs && <JobList jobs={jobs} refresh={refresh} />}
      {showDancePatch && <DancingPatchModal run={r} refresh={refresh} onClose={() => setShowDancePatch(false)} />}
    </div>
  );
}
