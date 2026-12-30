// Video Studio – Muse AI Helper (v1.3.4)
// Chạy trực tiếp bên trong tab https://muse.ai/ cá nhân của bạn (đã bật VPN Mỹ & đăng nhập sẵn).
// KHÔNG BAO GIỜ mở cửa sổ hay tab mới.
(() => {
  if (window.__vsMuseHelperLoaded) return;
  window.__vsMuseHelperLoaded = true;

  const AUTO_TRACK_KEY = 'vs_muse_auto_track';
  const POLL_MS = 4000;
  const VIDEO_POLL_MS = 3000;
  const VIDEO_TIMEOUT_MS = 420000; // 7 phút

  const state = {
    tasks: [],
    selectedId: '',
    autoTrack: localStorage.getItem(AUTO_TRACK_KEY) === '1',
    busy: false,
    collapsed: false,
    connected: false,
    invalidated: false,
    lastStatus: 'Đang kết nối Video Studio…',
    submittedFingerprints: new Set(),
    pollTimer: null,
  };

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function sendMsg(msg) {
    return new Promise((resolve) => {
      try {
        if (!chrome?.runtime?.id) {
          state.invalidated = true;
          resolve({ ok: false, error: 'Extension context invalidated' });
          return;
        }
        chrome.runtime.sendMessage(msg, (res) => {
          const err = chrome.runtime.lastError;
          if (err) {
            if (/context invalidated/i.test(err.message || '')) state.invalidated = true;
            resolve({ ok: false, error: err.message || 'Lỗi gửi message tới extension' });
            return;
          }
          resolve(res || { ok: false, error: 'Không nhận được phản hồi' });
        });
      } catch (e) {
        if (/context invalidated/i.test(e?.message || '')) state.invalidated = true;
        resolve({ ok: false, error: e?.message || 'Lỗi runtime' });
      }
    });
  }

  function base64ToFile(base64, mime, name) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new File([bytes], name || 'reference.png', { type: mime || 'image/png' });
  }

  function isVisible(el) {
    if (!el || !(el instanceof Element)) return false;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 8 && rect.height > 8;
  }

  function deepQueryAll(selector, root = document) {
    const out = [];
    try {
      out.push(...root.querySelectorAll(selector));
    } catch {}
    const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
    for (const el of all) {
      if (el.shadowRoot) out.push(...deepQueryAll(selector, el.shadowRoot));
    }
    return out;
  }

  function findComposer() {
    const selectors = [
      'textarea:not([disabled])',
      '[contenteditable="true"][role="textbox"]',
      '[contenteditable="true"]',
      'input[type="text"]:not([disabled])',
    ];
    const candidates = [];
    for (const sel of selectors) {
      for (const el of deepQueryAll(sel)) {
        if (el.closest('#vs-muse-helper-root')) continue;
        if (!isVisible(el)) continue;
        const r = el.getBoundingClientRect();
        // Ưu tiên ô nhập lớn, nằm thấp (composer chat/prompt)
        const score = (el.tagName === 'TEXTAREA' ? 300 : el.isContentEditable ? 250 : 100)
          + Math.min(r.width, 800) * 0.25
          + Math.min(r.top, window.innerHeight) * 0.25;
        candidates.push({ el, score });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0]?.el || null;
  }

  function findFileInput() {
    const inputs = deepQueryAll('input[type="file"]').filter((el) => !el.closest('#vs-muse-helper-root') && !el.disabled);
    if (!inputs.length) return null;
    const imgPref = inputs.find((el) => /image|\*/i.test(el.accept || ''));
    return imgPref || inputs[0];
  }

  async function ensureFileInput() {
    let input = findFileInput();
    if (input) return input;
    const attachBtns = deepQueryAll('button, [role="button"]').filter((el) => {
      if (el.closest('#vs-muse-helper-root') || !isVisible(el)) return false;
      const hint = [
        el.getAttribute('aria-label') || '',
        el.getAttribute('title') || '',
        el.getAttribute('data-testid') || '',
        el.textContent || '',
      ].join(' ');
      return /\b(attach|upload|image|media|add file|add image|reference|\+)\b/i.test(hint);
    });
    for (const btn of attachBtns.slice(0, 3)) {
      btn.click();
      await sleep(450);
      input = findFileInput();
      if (input) return input;
    }
    return null;
  }

  async function attachImages(files, composerEl) {
    if (!Array.isArray(files) || !files.length) return { attached: 0, method: 'none' };
    const loadedFiles = [];
    for (const f of files) {
      setStatus(`📎 Đang tải ảnh ${f.index}/${files.length} từ Studio…`);
      const res = await sendMsg({ type: 'FETCH_FILE_B64', url: f.url, name: f.name });
      if (!res?.ok || !res.base64) {
        throw new Error(`Không tải được ảnh ${f.name}: ${res?.error || 'lỗi không rõ'}`);
      }
      loadedFiles.push(base64ToFile(res.base64, res.mime, f.name));
    }

    const dt = new DataTransfer();
    for (const file of loadedFiles) dt.items.add(file);

    const fileInput = await ensureFileInput();
    if (fileInput) {
      try {
        fileInput.files = dt.files;
      } catch {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files')?.set;
        if (setter) setter.call(fileInput, dt.files);
      }
      fileInput.dispatchEvent(new Event('input', { bubbles: true }));
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(900);
      return { attached: loadedFiles.length, method: 'file-input' };
    }

    if (composerEl) {
      composerEl.focus();
      for (const file of loadedFiles) {
        const singleDt = new DataTransfer();
        singleDt.items.add(file);
        const pasteEvt = new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: singleDt,
        });
        composerEl.dispatchEvent(pasteEvt);
        await sleep(350);
      }
      await sleep(700);
      return { attached: loadedFiles.length, method: 'paste' };
    }

    throw new Error('Không tìm thấy ô đính kèm ảnh hoặc ô nhập trên trang Muse AI. Bấm "🔍 Gửi DOM về Studio" để tinh chỉnh.');
  }

  function fillComposer(el, text) {
    if (!el) throw new Error('Không tìm thấy ô nhập prompt trên Muse AI.');
    el.focus();
    const tag = el.tagName;
    if (tag === 'TEXTAREA' || tag === 'INPUT') {
      const proto = tag === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, text);
      else el.value = text;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    if (el.isContentEditable) {
      try {
        document.execCommand('selectAll', false, null);
        const ok = document.execCommand('insertText', false, text);
        if (!ok) el.textContent = text;
      } catch {
        el.textContent = text;
      }
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      return;
    }
    throw new Error('Ô nhập trên Muse AI không phải textarea hay contenteditable.');
  }

  function findSubmitButton(composerEl) {
    const scope = composerEl?.closest('form') || composerEl?.parentElement?.parentElement || document;
    const isSendLike = (btn) => {
      if (!isVisible(btn) || btn.disabled || btn.getAttribute('aria-disabled') === 'true') return false;
      if (btn.closest('#vs-muse-helper-root')) return false;
      const text = (btn.textContent || '').trim();
      const aria = [
        btn.getAttribute('aria-label') || '',
        btn.getAttribute('title') || '',
        btn.getAttribute('data-testid') || '',
      ].join(' ');
      if (btn.getAttribute('type') === 'submit') return true;
      if (/\b(send|generate|create|submit|run|gửi|tạo)\b/i.test(aria)) return true;
      if (/^(send|generate|create|tạo|gửi)$/i.test(text)) return true;
      return false;
    };
    const localBtns = [...scope.querySelectorAll('button, [role="button"]')].filter(isSendLike);
    if (localBtns.length) return localBtns[localBtns.length - 1];
    const allBtns = deepQueryAll('button, [role="button"]').filter(isSendLike);
    return allBtns[allBtns.length - 1] || null;
  }

  async function submitComposer(composerEl) {
    await sleep(350);
    const btn = findSubmitButton(composerEl);
    if (btn) {
      btn.click();
      return 'button';
    }
    composerEl.focus();
    composerEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    composerEl.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    return 'enter';
  }

  const UI_MASCOT_URL_RE = /mascot|avatar|plush|buddy|character|loading|spinner|thinking|idle|onboarding|intro|hero|banner|promo|placeholder|\/assets\/|\/static\/|_next\/static|\/public\/|\/icons?\/|\/ui\//i;

  function isLikelyMascotOrUiVideo(info, wantPortrait = true) {
    if (UI_MASCOT_URL_RE.test(info.src || '')) return true;
    const w = Number(info.width || 0);
    const h = Number(info.height || 0);
    if (!info.isLink) {
      if (w > 0 && w < 160) return true;
      if (h > 0 && h < 160) return true;
      const rw = Number(info.rectW || 0);
      const rh = Number(info.rectH || 0);
      if (rw > 0 && rh > 0 && rw < 80 && rh < 80) return true;
      if (rw === 0 && rh === 0 && !info.inDialog) return true;
      if (w > 0 && h > 0 && Math.abs(w / h - 1) < 0.08 && (w <= 512 || (info.loop && !info.controls))) {
        return true;
      }
      if (wantPortrait && w > 0 && h > 0 && h < w * 1.15) {
        return true;
      }
    }
    return false;
  }

  function collectVideoCandidates(task = null) {
    const wantPortrait = !task?.aspectRatio || task.aspectRatio === '9:16';
    const valid = [];
    const skipped = [];
    let domOrder = 0;

    const videos = deepQueryAll('video');
    for (const v of videos) {
      if (v.closest('#vs-muse-helper-root')) continue;
      const srcEl = v.querySelector('source');
      const src = v.currentSrc || v.src || srcEl?.src || '';
      if (!src) continue;
      const r = v.getBoundingClientRect();
      const inDialog = Boolean(v.closest('[role="dialog"], [aria-modal="true"], .modal, .lightbox, [class*="modal" i], [class*="preview" i], [class*="lightbox" i]'));
      const w = v.videoWidth || 0;
      const h = v.videoHeight || 0;
      const item = {
        src,
        width: w,
        height: h,
        duration: Number(v.duration || 0),
        readyState: v.readyState || 0,
        loop: !!v.loop,
        autoplay: !!v.autoplay,
        controls: !!v.controls,
        muted: !!v.muted,
        rectW: Math.round(r.width || 0),
        rectH: Math.round(r.height || 0),
        inDialog,
        isLink: false,
        domOrder: domOrder++,
        fingerprint: `${src}|${w}x${h}`,
      };
      if (isLikelyMascotOrUiVideo(item, wantPortrait)) {
        skipped.push(item);
      } else {
        valid.push(item);
      }
    }

    // Fallback: thẻ <a> download / link trực tiếp .mp4 / .webm (trường hợp Muse AI chưa mount <video> kết quả)
    const links = deepQueryAll('a[download], a[href*=".mp4"], a[href*=".webm"]');
    for (const a of links) {
      if (a.closest('#vs-muse-helper-root')) continue;
      const href = a.href || a.getAttribute('href') || '';
      if (!href || !/^https?:|^blob:/i.test(href)) continue;
      if (UI_MASCOT_URL_RE.test(href)) continue;
      if (valid.some((x) => x.src === href)) continue;
      const inDialog = Boolean(a.closest('[role="dialog"], [aria-modal="true"], .modal, .lightbox, [class*="modal" i], [class*="preview" i], [class*="lightbox" i]'));
      valid.push({
        src: href,
        width: 0,
        height: 0,
        duration: 0,
        readyState: 4,
        loop: false,
        autoplay: false,
        controls: true,
        muted: false,
        rectW: 0,
        rectH: 0,
        inDialog,
        isLink: true,
        domOrder: domOrder++,
        fingerprint: `${href}|link`,
      });
    }

    return { valid, skipped };
  }

  function pickBestVideoCandidate(valid) {
    if (!Array.isArray(valid) || !valid.length) return null;
    const score = (c) => {
      const dialogTier = c.inDialog ? 1000 : 0;
      const mediaTier = !c.isLink ? (c.height > c.width && c.width > 0 ? 200 : 100) : 0;
      return dialogTier + mediaTier;
    };
    return valid
      .slice()
      .sort((a, b) => score(b) - score(a) || b.domOrder - a.domOrder)[0];
  }

  async function blobUrlToDataUrl(blobUrl) {
    const res = await fetch(blobUrl, { credentials: 'include' });
    if (!res.ok) throw new Error(`Không đọc được video trong trang (HTTP ${res.status})`);
    const blob = await res.blob();
    if (!blob || blob.size < 512) throw new Error(`Video quá nhỏ (${blob?.size || 0} bytes)`);
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Không chuyển được video sang base64'));
      reader.readAsDataURL(blob);
    });
  }

  async function uploadVideoToStudio(jobId, videoSrc, label) {
    const safeName = `${String(label || jobId).replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48)}.mp4`;
    const note = `Tự động lấy từ tab Muse AI (Extension v1.3.2)`;

    if (/^https?:/i.test(videoSrc)) {
      setStatus('📤 Đang tải & gửi video MP4 về Video Studio…');
      const r1 = await sendMsg({
        type: 'MUSE_SUBMIT_VIDEO_URL',
        jobId,
        videoUrl: videoSrc,
        filename: safeName,
        note,
      });
      if (r1?.ok) return r1;
      // Fallback: tải ngay trong context trang (nếu CDN cần cookies/referrer của muse.ai)
      setStatus(`↪ Tải trực tiếp trong tab Muse (${r1?.error || 'fallback'})…`);
    }

    const dataUrl = await blobUrlToDataUrl(videoSrc);
    const r2 = await sendMsg({
      type: 'MUSE_SUBMIT_VIDEO_B64',
      jobId,
      dataUrl,
      filename: safeName,
      note,
    });
    if (!r2?.ok) throw new Error(r2?.error || 'Gửi video về Studio thất bại');
    return r2;
  }

  async function waitForNewVideo(beforeSet, task = null, timeoutMs = VIDEO_TIMEOUT_MS) {
    const start = Date.now();
    let lastFp = '';
    let stableHits = 0;
    while (Date.now() - start < timeoutMs) {
      if (state.invalidated) throw new Error('Extension vừa được reload — bấm F5 tải lại tab muse.ai');
      if (!state.autoTrack && state.busy === 'auto') {
        throw new Error('Đã dừng theo dõi tự động.');
      }
      const { valid } = collectVideoCandidates(task);
      const cands = valid.filter(
        (c) => !beforeSet.has(c.src) && !state.submittedFingerprints.has(c.fingerprint)
      );
      if (cands.length) {
        const newest = pickBestVideoCandidate(cands);
        const ready = newest.readyState >= 1 || /^https?:/i.test(newest.src);
        if (ready && newest.fingerprint === lastFp) {
          stableHits += 1;
          if (stableHits >= 2) return newest;
        } else {
          lastFp = newest.fingerprint;
          stableHits = ready ? 1 : 0;
        }
        const elapsed = Math.round((Date.now() - start) / 1000);
        const dim = newest.width > 0 ? `${newest.width}×${newest.height}` : 'video';
        const dur = newest.duration > 0 ? ` · ${Math.round(newest.duration)}s` : '';
        setStatus(`🎬 Thấy video mới (${dim}${dur} · ${elapsed}s) — đang đợi ổn định (${stableHits}/2)…`);
      } else {
        const elapsed = Math.round((Date.now() - start) / 1000);
        setStatus(`⏳ Đang chờ Muse AI render video 9:16… (${elapsed}s)`);
      }
      await sleep(VIDEO_POLL_MS);
    }
    throw new Error('Hết thời gian chờ (7 phút) chưa thấy video mới từ Muse AI.');
  }

  async function fillTask(task, { autoSubmit = false } = {}) {
    const composer = findComposer();
    if (!composer) {
      throw new Error('Chưa tìm thấy ô nhập prompt trên tab muse.ai. Hãy chắc chắn bạn đã đăng nhập xong.');
    }
    if (task.files?.length) {
      await attachImages(task.files, composer);
    }
    setStatus(`✍️ Đang điền prompt (${task.duration || '10s'} · ${task.aspectRatio || '9:16'})…`);
    fillComposer(composer, task.prompt || '');
    if (autoSubmit) {
      setStatus('🚀 Đang gửi yêu cầu tạo video trên Muse AI…');
      const how = await submitComposer(composer);
      setStatus(`✓ Đã gửi (${how}) — đang chờ Muse AI tạo video…`);
    } else {
      setStatus('✓ Đã đính kèm ảnh & điền prompt! Bạn kiểm tra rồi bấm Gửi trên Muse AI.');
    }
  }

  async function runTaskAuto(task) {
    state.busy = 'auto';
    render();
    try {
      const isRetry = (task.attemptCount || 0) > 0 || (task.qaRevision || 0) > 0;
      const nextNum = (task.attemptCount || 0) + 1;
      const beforeSet = new Set(collectVideoCandidates(task).valid.map((c) => c.src));
      if (isRetry) {
        setStatus(`🔄 Chạy lại lần ${nextNum} (QA sửa prompt) cho "${task.label}"…`);
      }
      await fillTask(task, { autoSubmit: true });
      const newVideo = await waitForNewVideo(beforeSet, task);
      await uploadVideoToStudio(task.id, newVideo.src, task.label);
      state.submittedFingerprints.add(newVideo.fingerprint);
      setStatus(`✅ Đã gửi video ${isRetry ? `v${nextNum} ` : ''}xong cho "${task.label}"!`);
      await sleep(1800);
      await pollTasks({ skipAuto: true });
    } catch (e) {
      setStatus(`⚠️ ${e?.message || 'Lỗi tự động chạy Muse AI'}`);
    } finally {
      state.busy = false;
      render();
    }
  }

  async function sendDomSnapshot() {
    setStatus('🔍 Đang thu thập DOM trang muse.ai…');
    const describe = (el) => {
      const r = el.getBoundingClientRect();
      return {
        tag: el.tagName.toLowerCase(),
        type: el.getAttribute('type') || '',
        role: el.getAttribute('role') || '',
        accept: el.getAttribute('accept') || '',
        placeholder: el.getAttribute('placeholder') || '',
        ariaLabel: el.getAttribute('aria-label') || '',
        title: el.getAttribute('title') || '',
        testId: el.getAttribute('data-testid') || '',
        contentEditable: !!el.isContentEditable,
        text: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80),
        disabled: !!el.disabled,
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      };
    };
    const keep = (el) => !el.closest('#vs-muse-helper-root');
    const snapshot = {
      url: location.href,
      title: document.title,
      viewport: { w: window.innerWidth, h: window.innerHeight },
      composers: deepQueryAll('textarea, input[type="text"], [contenteditable="true"]').filter(keep).slice(0, 20).map(describe),
      fileInputs: deepQueryAll('input[type="file"]').filter(keep).slice(0, 15).map(describe),
      buttons: deepQueryAll('button, [role="button"]').filter((el) => keep(el) && isVisible(el)).slice(0, 40).map(describe),
      videos: deepQueryAll('video').filter(keep).slice(0, 15).map((v) => ({
        ...describe(v),
        className: String(v.className || '').slice(0, 100),
        src: (v.currentSrc || v.src || '').slice(0, 160),
        videoWidth: v.videoWidth || 0,
        videoHeight: v.videoHeight || 0,
        duration: v.duration || 0,
        readyState: v.readyState || 0,
        loop: !!v.loop,
        autoplay: !!v.autoplay,
        controls: !!v.controls,
        inDialog: Boolean(v.closest('[role="dialog"], [aria-modal="true"], .modal, .lightbox, [class*="modal" i], [class*="preview" i], [class*="lightbox" i]')),
      })),
      downloadLinks: deepQueryAll('a[download], a[href*=".mp4"], a[href*=".webm"]').filter(keep).slice(0, 15).map((a) => ({
        href: (a.href || a.getAttribute('href') || '').slice(0, 160),
        text: (a.textContent || '').trim().slice(0, 60),
        download: a.getAttribute('download') || '',
      })),
    };
    const res = await sendMsg({ type: 'MUSE_SEND_DOM_SNAPSHOT', snapshot });
    if (res?.ok) setStatus('✅ Đã gửi DOM muse.ai về Studio (data/tmp/muse-dom-snapshot.json)');
    else setStatus(`⚠️ Lỗi gửi DOM: ${res?.error || 'không rõ'}`);
  }

  function getSelectedTask() {
    if (!state.tasks.length) return null;
    return state.tasks.find((t) => t.id === state.selectedId) || state.tasks[0];
  }

  function setStatus(text) {
    state.lastStatus = text;
    const el = document.getElementById('vs-muse-status');
    if (el) el.textContent = text;
  }

  async function pollTasks({ skipAuto = false } = {}) {
    if (state.invalidated) {
      clearInterval(state.pollTimer);
      setStatus('⚠️ Extension vừa được reload — bấm F5 tải lại tab muse.ai');
      return;
    }
    const res = await sendMsg({
      type: 'MUSE_GET_TASKS',
      tabUrl: location.href,
      autoTrack: state.autoTrack,
    });
    if (!res?.ok) {
      state.connected = false;
      if (!state.busy) {
        state.lastStatus = state.invalidated
          ? '⚠️ Extension vừa được reload — bấm F5 tải lại tab muse.ai'
          : `⚪ Chưa kết nối Studio (${res?.error || 'offline'})`;
      }
      render();
      return;
    }
    state.connected = true;
    const tasks = Array.isArray(res.data?.tasks) ? res.data.tasks : [];
    state.tasks = tasks;
    if (!tasks.some((t) => t.id === state.selectedId)) {
      state.selectedId = tasks[0]?.id || '';
    }
    if (!state.busy) {
      if (tasks.length === 0) {
        state.lastStatus = '🟢 Đã kết nối Studio · Không có job Muse nào đang chờ';
      } else if (!state.autoTrack) {
        state.lastStatus = `🟢 Có ${tasks.length} job Muse đang chờ — bấm "Điền ảnh & Prompt" hoặc bật Tự động`;
      }
    }
    render();

    if (!skipAuto && state.autoTrack && !state.busy && tasks.length > 0) {
      await runTaskAuto(tasks[0]);
    }
  }

  function ensureUi() {
    let root = document.getElementById('vs-muse-helper-root');
    if (root) return root;
    root = document.createElement('div');
    root.id = 'vs-muse-helper-root';
    root.style.cssText = [
      'position:fixed',
      'right:16px',
      'bottom:16px',
      'z-index:2147483647',
      'width:300px',
      'font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
      'font-size:12px',
      'color:#f1f5f9',
      'background:rgba(15,23,42,0.92)',
      'backdrop-filter:blur(10px)',
      'border:1px solid rgba(56,189,248,0.45)',
      'border-radius:12px',
      'box-shadow:0 12px 32px rgba(0,0,0,0.45)',
      'overflow:hidden',
    ].join(';');

    root.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 10px;background:rgba(30,41,59,0.9);border-bottom:1px solid rgba(148,163,184,0.2);">
        <div style="display:flex;align-items:center;gap:6px;font-weight:700;">
          <span>🎬 Video Studio · Muse AI</span>
          <span id="vs-muse-badge" style="font-size:10px;padding:1px 6px;border-radius:999px;background:#334155;color:#e2e8f0;">0 chờ</span>
        </div>
        <div style="display:flex;gap:4px;">
          <button id="vs-muse-refresh" title="Làm mới danh sách job" style="background:transparent;border:0;color:#cbd5e1;cursor:pointer;font-size:13px;padding:2px 5px;">↻</button>
          <button id="vs-muse-toggle" title="Thu gọn / Mở rộng" style="background:transparent;border:0;color:#cbd5e1;cursor:pointer;font-size:13px;padding:2px 5px;">−</button>
        </div>
      </div>
      <div id="vs-muse-body" style="padding:10px;display:flex;flex-direction:column;gap:8px;">
        <select id="vs-muse-select" style="width:100%;padding:6px 8px;border-radius:7px;background:#0f172a;color:#f1f5f9;border:1px solid rgba(148,163,184,0.35);font-size:12px;"></select>
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:12px;color:#e2e8f0;">
          <input id="vs-muse-auto" type="checkbox" style="accent-color:#38bdf8;" />
          <span>⚡ Tự động theo dõi &amp; chạy ngay trong tab này</span>
        </label>
        <div style="display:flex;gap:6px;">
          <button id="vs-muse-fill" style="flex:1;padding:6px 8px;border-radius:7px;border:0;background:#0284c7;color:#fff;font-weight:600;cursor:pointer;font-size:11px;">▶ Điền ảnh &amp; Prompt</button>
          <button id="vs-muse-grab" style="flex:1;padding:6px 8px;border-radius:7px;border:1px solid rgba(56,189,248,0.45);background:rgba(14,165,233,0.15);color:#bae6fd;font-weight:600;cursor:pointer;font-size:11px;">📥 Gửi video mới nhất</button>
        </div>
        <button id="vs-muse-dom" style="width:100%;padding:5px 8px;border-radius:7px;border:1px solid rgba(148,163,184,0.3);background:rgba(51,65,85,0.55);color:#e2e8f0;cursor:pointer;font-size:11px;">🔍 Gửi DOM về Studio</button>
        <div id="vs-muse-status" style="font-size:11px;line-height:1.4;color:#cbd5e1;background:rgba(2,6,23,0.55);padding:6px 8px;border-radius:6px;min-height:18px;word-break:break-word;"></div>
      </div>
    `;
    document.body.appendChild(root);

    root.querySelector('#vs-muse-toggle').addEventListener('click', () => {
      state.collapsed = !state.collapsed;
      render();
    });
    root.querySelector('#vs-muse-refresh').addEventListener('click', () => {
      pollTasks({ skipAuto: true });
    });
    root.querySelector('#vs-muse-select').addEventListener('change', (e) => {
      state.selectedId = e.target.value;
    });
    root.querySelector('#vs-muse-auto').addEventListener('change', (e) => {
      state.autoTrack = !!e.target.checked;
      localStorage.setItem(AUTO_TRACK_KEY, state.autoTrack ? '1' : '0');
      pollTasks();
    });
    root.querySelector('#vs-muse-fill').addEventListener('click', async () => {
      const task = getSelectedTask();
      if (!task || state.busy) return;
      state.busy = 'manual';
      render();
      try {
        await fillTask(task, { autoSubmit: false });
      } catch (e) {
        setStatus(`⚠️ ${e?.message || 'Lỗi điền prompt'}`);
      } finally {
        state.busy = false;
        render();
      }
    });
    root.querySelector('#vs-muse-grab').addEventListener('click', async () => {
      const task = getSelectedTask();
      if (!task || state.busy) return;
      state.busy = 'manual';
      render();
      try {
        const { valid, skipped } = collectVideoCandidates(task);
        if (!valid.length) {
          if (skipped.length > 0) {
            const dims = skipped.map((s) => `${s.width}×${s.height}`).join(', ');
            throw new Error(`Đã bỏ qua ${skipped.length} video mascot/UI (${dims}). Chưa thấy video kết quả 9:16 — hãy bấm MỞ TO video kết quả trong khung chat Muse AI rồi bấm lại "Gửi video mới nhất"!`);
          }
          throw new Error('Không thấy thẻ <video> kết quả nào trên trang muse.ai — hãy bấm mở video kết quả rồi thử lại.');
        }
        const newest = pickBestVideoCandidate(valid);
        const dim = newest.width > 0 ? `${newest.width}×${newest.height}` : 'video';
        setStatus(`📤 Đang gửi video ${dim} về "${task.label}"…`);
        await uploadVideoToStudio(task.id, newest.src, task.label);
        state.submittedFingerprints.add(newest.fingerprint);
        setStatus(`✅ Đã gửi video ${dim} về "${task.label}"!`);
        await pollTasks({ skipAuto: true });
      } catch (e) {
        setStatus(`⚠️ ${e?.message || 'Lỗi gửi video'}`);
      } finally {
        state.busy = false;
        render();
      }
    });
    root.querySelector('#vs-muse-dom').addEventListener('click', sendDomSnapshot);

    return root;
  }

  function render() {
    const root = ensureUi();
    const badge = root.querySelector('#vs-muse-badge');
    const body = root.querySelector('#vs-muse-body');
    const toggle = root.querySelector('#vs-muse-toggle');
    const sel = root.querySelector('#vs-muse-select');
    const auto = root.querySelector('#vs-muse-auto');
    const fillBtn = root.querySelector('#vs-muse-fill');
    const grabBtn = root.querySelector('#vs-muse-grab');
    const statusEl = root.querySelector('#vs-muse-status');

    badge.textContent = `${state.tasks.length} chờ`;
    badge.style.background = state.tasks.length > 0 ? '#0284c7' : state.connected ? '#15803d' : '#334155';
    body.style.display = state.collapsed ? 'none' : 'flex';
    toggle.textContent = state.collapsed ? '+' : '−';
    auto.checked = state.autoTrack;

    const existingVal = sel.value;
    sel.innerHTML = '';
    if (!state.tasks.length) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '(Chưa có job Muse AI đang chờ)';
      sel.appendChild(opt);
    } else {
      for (const t of state.tasks) {
        const opt = document.createElement('option');
        opt.value = t.id;
        const isRetry = (t.attemptCount || 0) > 0 || (t.qaRevision || 0) > 0;
        const retryTag = isRetry ? `🔄 Lần ${(t.attemptCount || 0) + 1} (QA sửa) · ` : '';
        const runTag = t.runId ? `[#${String(t.runId).slice(0, 6)}] ` : '';
        opt.textContent = `${retryTag}${runTag}${t.label} · ${t.duration || '10s'} · ${t.files?.length || 0} ảnh`;
        sel.appendChild(opt);
      }
      sel.value = state.tasks.some((t) => t.id === state.selectedId)
        ? state.selectedId
        : state.tasks.some((t) => t.id === existingVal)
          ? existingVal
          : state.tasks[0].id;
    }

    const noTask = !getSelectedTask();
    fillBtn.disabled = !!state.busy || noTask;
    grabBtn.disabled = !!state.busy || noTask;
    statusEl.textContent = state.lastStatus;
  }

  ensureUi();
  render();
  pollTasks();
  state.pollTimer = setInterval(() => {
    pollTasks();
  }, POLL_MS);
})();
