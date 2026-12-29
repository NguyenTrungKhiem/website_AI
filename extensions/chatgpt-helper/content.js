(() => {
  if (window.__VS_CHATGPT_HELPER__) return;
  window.__VS_CHATGPT_HELPER__ = true;

  const REFUSAL_RE = /\b(i (?:can'?t|cannot|am unable to|won'?t) (?:generate|create|produce|make|edit) (?:this|that|the) image|violates? (?:our )?(?:content )?polic(?:y|ies)|content polic(?:y|ies)|against (?:our )?(?:usage|content) polic|safety (?:filter|guidelines|system)|doesn'?t follow our content policies)\b|không thể tạo (?:hình )?ảnh|vi phạm chính sách/i;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const sendBg = (msg) =>
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) {
            const rawErr = chrome.runtime.lastError.message || 'Lỗi kết nối extension';
            resolve({
              ok: false,
              error: /context invalidated/i.test(rawErr)
                ? 'Tiện ích vừa cập nhật — hãy bấm F5 tải lại trang chatgpt.com rồi thử lại.'
                : rawErr,
            });
          } else {
            resolve(res || { ok: false, error: 'Không có phản hồi' });
          }
        });
      } catch (e) {
        const rawErr = e?.message || 'Lỗi gửi tin nhắn';
        resolve({
          ok: false,
          error: /context invalidated/i.test(rawErr)
            ? 'Tiện ích vừa cập nhật — hãy bấm F5 tải lại trang chatgpt.com rồi thử lại.'
            : rawErr,
        });
      }
    });

  // --------- State ---------
  let tasks = []; // merged jobs + concepts
  let selectedId = null;
  let collapsed = false;
  let busy = false;
  let autoStop = false;
  let autoSend = true;
  let newChatEachSlide = false;
  let statusText = 'Đang kết nối Video Studio…';
  let statusTone = 'muted'; // muted | ok | warn | err
  let connected = false;

  try {
    chrome.storage?.local?.get?.(['vs_cgpt_autoSend', 'vs_cgpt_newChat_v2', 'vs_cgpt_collapsed'], (s) => {
      if (typeof s?.vs_cgpt_autoSend === 'boolean') autoSend = s.vs_cgpt_autoSend;
      if (typeof s?.vs_cgpt_newChat_v2 === 'boolean') newChatEachSlide = s.vs_cgpt_newChat_v2;
      if (typeof s?.vs_cgpt_collapsed === 'boolean') collapsed = s.vs_cgpt_collapsed;
      render();
    });
  } catch {}

  const savePref = (patch) => {
    try {
      chrome.storage?.local?.set?.(patch);
    } catch {}
  };

  const setStatus = (text, tone = 'muted') => {
    statusText = text;
    statusTone = tone;
    render();
  };

  // --------- Shadow DOM UI ---------
  const host = document.createElement('div');
  host.id = 'vs-cgpt-helper-host';
  host.style.cssText = 'position:fixed;top:14px;right:14px;z-index:2147483647;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;';
  document.documentElement.appendChild(host);
  const shadow = host.attachShadow({ mode: 'open' });

  shadow.innerHTML = `
    <style>
      * { box-sizing: border-box; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
      .pill {
        display: inline-flex; align-items: center; gap: 6px;
        background: #18181b; color: #f4f4f5; border: 1px solid #f472b6;
        border-radius: 999px; padding: 7px 13px; font-size: 12px; font-weight: 600;
        cursor: pointer; box-shadow: 0 8px 24px rgba(0,0,0,.45);
      }
      .pill .dot { width: 8px; height: 8px; border-radius: 50%; background: #22c55e; }
      .pill .dot.off { background: #71717a; }
      .card {
        width: 318px; max-width: calc(100vw - 24px);
        background: #141418; color: #f4f4f5; border: 1px solid #2e2e38;
        border-radius: 12px; padding: 11px 12px; font-size: 12px;
        box-shadow: 0 12px 32px rgba(0,0,0,.55); display: flex; flex-direction: column; gap: 8px;
      }
      .head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
      .title { font-weight: 700; font-size: 13px; display: flex; align-items: center; gap: 6px; }
      .badge { background: #be185d; color: #fff; font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 999px; }
      .badge.zero { background: #27272a; color: #a1a1aa; }
      .icon-btn {
        background: #27272a; color: #e4e4e7; border: 1px solid #3f3f46;
        border-radius: 6px; padding: 2px 7px; font-size: 12px; cursor: pointer;
      }
      .icon-btn:hover { background: #3f3f46; }
      select {
        width: 100%; background: #0f0f12; color: #f4f4f5;
        border: 1px solid #3f3f46; border-radius: 7px; padding: 6px 8px; font-size: 12px;
      }
      .meta { font-size: 11px; color: #a1a1aa; display: flex; justify-content: space-between; gap: 6px; }
      .checks { display: flex; flex-direction: column; gap: 4px; font-size: 11px; color: #d4d4d8; }
      .checks label { display: flex; align-items: center; gap: 6px; cursor: pointer; }
      .btn-row { display: flex; gap: 6px; }
      button.act {
        flex: 1; border: 1px solid #3f3f46; background: #27272a; color: #f4f4f5;
        border-radius: 8px; padding: 7px 8px; font-size: 12px; font-weight: 600; cursor: pointer;
      }
      button.act:hover:not(:disabled) { background: #3f3f46; }
      button.act:disabled { opacity: .45; cursor: not-allowed; }
      button.primary { background: #db2777; border-color: #ec4899; color: #fff; }
      button.primary:hover:not(:disabled) { background: #be185d; }
      button.auto { background: #4f46e5; border-color: #6366f1; color: #fff; width: 100%; }
      button.auto:hover:not(:disabled) { background: #4338ca; }
      button.stop { background: #dc2626; border-color: #ef4444; color: #fff; width: 100%; }
      .status {
        font-size: 11px; line-height: 1.35; padding: 6px 8px; border-radius: 7px;
        background: #1f1f26; color: #a1a1aa; border: 1px solid #2e2e38;
        word-break: break-word;
      }
      .status.ok { color: #86efac; border-color: rgba(34,197,94,.35); background: rgba(34,197,94,.08); }
      .status.warn { color: #fde68a; border-color: rgba(245,158,11,.35); background: rgba(245,158,11,.08); }
      .status.err { color: #fca5a5; border-color: rgba(239,68,68,.35); background: rgba(239,68,68,.1); }
    </style>
    <div id="root"></div>
  `;
  const root = shadow.getElementById('root');

  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const currentTask = () => tasks.find((t) => `${t.kind}:${t.id}` === selectedId) || tasks[0] || null;
  const isAutoRunnable = (t) => t && (t.kind === 'image_job' || t.kind === 'video_motion_analysis' || t.kind === 'concept_analysis' || t.kind === 'dance_patch_diff');
  const autoRunnableCount = () => tasks.filter(isAutoRunnable).length;
  const taskIcon = (t) => (t?.kind === 'dance_patch_diff' ? '🩹 ' : t?.kind === 'video_motion_analysis' ? '🎬 ' : t?.kind === 'concept_analysis' ? '📋 ' : '🖼️ ');
  const taskMetaLabel = (t) => {
    if (!t) return '';
    if (t.kind === 'dance_patch_diff') return 'So sánh Video Gốc vs V2V (JSON)';
    if (t.kind === 'video_motion_analysis') return `Phân tích Chuyển động Video (JSON)`;
    if (t.kind === 'concept_analysis') return 'Phân tích JSON 6 lớp';
    return 'Ghép ảnh Bikini';
  };
  const fileUnitLabel = (t) => (t?.kind === 'dance_patch_diff' ? 'ảnh so sánh Gốc|V2V' : t?.kind === 'video_motion_analysis' ? 'ảnh Contact Sheet' : 'ảnh đầu vào');

  function render() {
    const total = tasks.length;
    if (collapsed) {
      root.innerHTML = `
        <button class="pill" id="btn-expand" title="Mở bảng Video Studio – ChatGPT Helper">
          <span class="dot ${connected ? '' : 'off'}"></span>
          <span>🎬 Video Studio (${total})</span>
        </button>
      `;
      root.getElementById?.('btn-expand')?.addEventListener?.('click', () => {
        collapsed = false;
        savePref({ vs_cgpt_collapsed: false });
        render();
      });
      shadow.getElementById('btn-expand')?.addEventListener('click', () => {
        collapsed = false;
        savePref({ vs_cgpt_collapsed: false });
        render();
      });
      return;
    }

    const cur = currentTask();
    const autoCount = autoRunnableCount();
    const optionsHtml = tasks.length
      ? tasks.map((t) => {
          const val = `${t.kind}:${t.id}`;
          return `<option value="${esc(val)}" ${cur && `${cur.kind}:${cur.id}` === val ? 'selected' : ''}>${esc(taskIcon(t) + t.label)}</option>`;
        }).join('')
      : '<option value="">(Không có slide / concept / video nào đang chờ)</option>';
    const sendBackLabel = (cur?.kind === 'video_motion_analysis' || cur?.kind === 'dance_patch_diff' || cur?.kind === 'concept_analysis')
      ? '📤 Gửi JSON về Studio'
      : '📤 Gửi về Studio';

    root.innerHTML = `
      <div class="card">
        <div class="head">
          <div class="title">
            <span>🎬 Video Studio</span>
            <span class="badge ${total ? '' : 'zero'}">${total} chờ</span>
          </div>
          <div style="display:flex;gap:4px;">
            <button class="icon-btn" id="btn-refresh" title="Tải lại hàng đợi">↻</button>
            <button class="icon-btn" id="btn-collapse" title="Thu gọn">—</button>
          </div>
        </div>

        <select id="sel-task" ${busy || !tasks.length ? 'disabled' : ''}>${optionsHtml}</select>
        ${cur ? `<div class="meta"><span>${esc(taskMetaLabel(cur))}</span><span>${cur.inputCount} ${esc(fileUnitLabel(cur))}</span></div>` : ''}

        <div class="checks">
          <label><input type="checkbox" id="chk-autosend" ${autoSend ? 'checked' : ''} ${busy ? 'disabled' : ''} /> Tự bấm Gửi sau khi điền</label>
          <label><input type="checkbox" id="chk-newchat" ${newChatEachSlide ? 'checked' : ''} ${busy ? 'disabled' : ''} /> Mở chat mới mỗi tác vụ (tắt = giữ nguyên chat hiện tại)</label>
        </div>

        <div class="btn-row">
          <button class="act primary" id="btn-fill" ${busy || !cur ? 'disabled' : ''}>▶ Điền vào ChatGPT</button>
          <button class="act" id="btn-sendback" ${busy || !cur ? 'disabled' : ''}>${sendBackLabel}</button>
        </div>

        ${busy && !autoStop
          ? `<button class="act stop" id="btn-stop">⏹ Dừng chạy tự động</button>`
          : `<button class="act auto" id="btn-auto" ${busy || autoCount === 0 ? 'disabled' : ''}>⚡ Chạy tự động tất cả (${autoCount} việc)</button>`
        }

        <div class="status ${statusTone}">${esc(statusText)}</div>
      </div>
    `;

    shadow.getElementById('btn-collapse')?.addEventListener('click', () => {
      collapsed = true;
      savePref({ vs_cgpt_collapsed: true });
      render();
    });
    shadow.getElementById('btn-refresh')?.addEventListener('click', () => refreshTasks(true));
    shadow.getElementById('sel-task')?.addEventListener('change', (e) => {
      selectedId = e.target.value;
      render();
    });
    shadow.getElementById('chk-autosend')?.addEventListener('change', (e) => {
      autoSend = !!e.target.checked;
      savePref({ vs_cgpt_autoSend: autoSend });
    });
    shadow.getElementById('chk-newchat')?.addEventListener('change', (e) => {
      newChatEachSlide = !!e.target.checked;
      savePref({ vs_cgpt_newChat_v2: newChatEachSlide });
    });
    shadow.getElementById('btn-fill')?.addEventListener('click', () => fillCurrentTask());
    shadow.getElementById('btn-sendback')?.addEventListener('click', () => sendLatestBack());
    shadow.getElementById('btn-auto')?.addEventListener('click', () => runAutoAll());
    shadow.getElementById('btn-stop')?.addEventListener('click', () => {
      autoStop = true;
      setStatus('Đang dừng sau thao tác hiện tại…', 'warn');
    });
  }

  // --------- ChatGPT DOM helpers ---------
  const isVisible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  function findComposer() {
    const sels = [
      '#prompt-textarea',
      'div.ProseMirror[contenteditable="true"]',
      '[role="textbox"][contenteditable="true"]',
      'textarea[placeholder*="Ask" i]',
      'textarea[placeholder*="Hỏi" i]',
      'textarea[placeholder*="Message" i]',
      'textarea',
    ];
    for (const s of sels) {
      for (const el of document.querySelectorAll(s)) {
        if (isVisible(el)) return el;
      }
    }
    return null;
  }

  function findSendButton() {
    const sels = [
      '[data-testid="send-button"]',
      'button[aria-label*="Send prompt" i]',
      'button[aria-label*="Send message" i]',
      'button[aria-label*="Send" i]',
      'button[aria-label*="Gửi" i]',
      'form button[type="submit"]',
    ];
    for (const s of sels) {
      for (const el of document.querySelectorAll(s)) {
        if (isVisible(el)) return el;
      }
    }
    return null;
  }

  function isGenerating() {
    const sels = [
      '[data-testid="stop-button"]',
      'form button[aria-label*="Stop streaming" i]',
      'form button[aria-label*="Stop generating" i]',
      'form button[aria-label*="Dừng tạo" i]',
      'form button[aria-label*="Dừng phát" i]',
    ];
    return sels.some((s) => [...document.querySelectorAll(s)].some(isVisible));
  }

  async function startNewChat() {
    const sels = [
      '[data-testid="create-new-chat-button"]',
      'a[href="/"][data-testid]',
      'button[aria-label*="New chat" i]',
      'button[aria-label*="Đoạn chat mới" i]',
      'button[aria-label*="Chat mới" i]',
      'nav a[href="/"]',
    ];
    for (const s of sels) {
      const btn = [...document.querySelectorAll(s)].find(isVisible);
      if (btn) {
        btn.click();
        await sleep(1200);
        return true;
      }
    }
    // Sidebar đang thu gọn -> dùng phím tắt mặc định của ChatGPT (Ctrl+Shift+O)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'O', code: 'KeyO', ctrlKey: true, shiftKey: true, bubbles: true }));
    await sleep(1200);
    return false;
  }

  function base64ToFile(base64, name, mime) {
    const bin = atob(base64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new File([arr], name || 'image.png', { type: mime || 'image/png' });
  }

  async function attachFilesToComposer(files) {
    if (!Array.isArray(files) || !files.length) return;
    setStatus(`Đang tải ${files.length} ảnh từ Video Studio…`, 'muted');

    const fileObjs = [];
    for (const f of files) {
      const res = await sendBg({ type: 'FETCH_FILE_B64', url: f.url, name: f.name });
      if (!res?.ok || !res.base64) {
        throw new Error(`Không tải được ảnh ${f.name}: ${res?.error || 'lỗi mạng'}`);
      }
      fileObjs.push(base64ToFile(res.base64, res.name, res.mime));
    }

    let fileInput = document.querySelector('form input[type="file"]') || document.querySelector('input[type="file"]');
    if (!fileInput) {
      const attachBtn = [...document.querySelectorAll('[data-testid="composer-plus-btn"], button[aria-label*="Attach" i], button[aria-label*="Upload" i], button[aria-label*="Đính kèm" i], button[aria-label*="Add photos" i]')].find(isVisible);
      if (attachBtn) {
        attachBtn.click();
        await sleep(450);
        fileInput = document.querySelector('form input[type="file"]') || document.querySelector('input[type="file"]');
      }
    }
    if (!fileInput) {
      throw new Error('Không tìm thấy ô đính kèm ảnh của ChatGPT — hãy tải lại trang chatgpt.com.');
    }

    const dt = new DataTransfer();
    for (const fo of fileObjs) dt.items.add(fo);
    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event('input', { bubbles: true }));
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));

    // Đợi ChatGPT upload xong thumbnail (tối đa 25s)
    const deadline = Date.now() + 25_000;
    await sleep(900);
    while (Date.now() < deadline) {
      const spinners = [...document.querySelectorAll('form [role="progressbar"], form .animate-spin')].filter(isVisible);
      if (!spinners.length) break;
      await sleep(400);
    }
    await sleep(600);
  }

  async function fillPromptText(prompt) {
    const editor = findComposer();
    if (!editor) throw new Error('Không tìm thấy ô nhập prompt của ChatGPT.');
    editor.focus();
    editor.click();
    await sleep(120);

    if (editor.tagName === 'TEXTAREA') {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter) setter.call(editor, prompt);
      else editor.value = prompt;
      editor.dispatchEvent(new Event('input', { bubbles: true }));
      editor.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      // Contenteditable (ProseMirror)
      try {
        document.execCommand('selectAll', false, null);
        document.execCommand('delete', false, null);
        const inserted = document.execCommand('insertText', false, prompt);
        if (!inserted) throw new Error('execCommand false');
      } catch {
        editor.textContent = '';
        for (const line of String(prompt || '').split('\n')) {
          const p = document.createElement('p');
          p.textContent = line;
          editor.appendChild(p);
        }
        editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: prompt }));
      }
    }
    await sleep(300);
  }

  async function clickSendButton() {
    const deadline = Date.now() + 18_000;
    while (Date.now() < deadline) {
      const btn = findSendButton();
      if (btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true') {
        btn.click();
        return true;
      }
      await sleep(350);
    }
    throw new Error('Nút Gửi của ChatGPT chưa sẵn sàng (có thể ảnh chưa upload xong).');
  }

  function isExcludedNode(el) {
    return !el || !!el.closest?.('form, nav, aside, header, #vs-cgpt-helper-host');
  }

  function isUserNode(el) {
    return !el || !!el.closest?.('[data-message-author-role="user"], [data-turn="user"], [data-testid*="user-message" i], .user-message-bubble-color');
  }

  function isUserTurn(turn) {
    if (!turn) return false;
    if (turn.matches?.('[data-message-author-role="user"], [data-turn="user"], [data-testid*="user-message" i]')) return true;
    return !!turn.querySelector?.('[data-message-author-role="user"], [data-turn="user"], [data-testid*="user-message" i]');
  }

  function listConversationTurns() {
    const sels = [
      'main article[data-testid^="conversation-turn-"]',
      'main [data-testid^="conversation-turn-"]',
      'main section[data-turn], main div[data-turn]',
      'main article',
    ];
    for (const sel of sels) {
      const found = [...document.querySelectorAll(sel)].filter((el) => !isExcludedNode(el));
      if (found.length) return found;
    }
    return [];
  }

  function listAssistantMsgs() {
    const legacy = [...document.querySelectorAll('[data-message-author-role="assistant"]')].filter((el) => !isExcludedNode(el) && !isUserNode(el));
    if (legacy.length) return legacy;

    const modern = [...document.querySelectorAll('[data-turn="assistant"], [data-testid*="assistant-message" i], [data-testid*="agent-turn" i], .agent-turn')]
      .filter((el) => !isExcludedNode(el) && !isUserNode(el));
    if (modern.length) return modern;

    return listConversationTurns().filter((t) => {
      if (isUserTurn(t)) return false;
      const hasContent = !!t.querySelector('pre, code, .cm-content, .markdown, [role="code"]');
      const txt = (t.textContent || '').trim();
      return hasContent || txt.length > 0;
    });
  }

  function listUserTurns(turns = null) {
    const list = turns || listConversationTurns();
    if (list.length) {
      return list.filter(isUserTurn);
    }
    return [...document.querySelectorAll('main [data-message-author-role="user"], main [data-turn="user"], [data-message-author-role="user"], [data-turn="user"]')]
      .filter((el) => !isExcludedNode(el));
  }

  function getTurnsAfterLastUser() {
    const turns = listConversationTurns();
    if (!turns.length) return null;
    for (let i = turns.length - 1; i >= 0; i--) {
      if (isUserTurn(turns[i])) {
        return turns.slice(i + 1);
      }
    }
    return null;
  }

  function fingerprintDataUrl(dataUrl) {
    const s = String(dataUrl || '');
    return `${s.length}:${s.slice(0, 128)}:${s.slice(-128)}`;
  }

  function listCandidateImages({ turns = null, requireBigRect = true } = {}) {
    const scopes = Array.isArray(turns) ? turns : [document.querySelector('main') || document.body].filter(Boolean);
    const seen = new Set();
    const out = [];
    for (const scope of scopes) {
      for (const img of scope.querySelectorAll('img')) {
        if (seen.has(img)) continue;
        seen.add(img);
        if (img.closest('[data-message-author-role="user"]')) continue;
        if (img.closest('form')) continue;
        if (img.closest('nav, aside, header')) continue;
        if (img.closest('#vs-cgpt-helper-host')) continue;
        const src = img.currentSrc || img.src || '';
        if (!src || /avatar|profile|favicon|emoji|gravatar/i.test(src)) continue;
        if (!img.complete || img.naturalWidth < 256 || img.naturalHeight < 256) continue;
        if (requireBigRect) {
          const r = img.getBoundingClientRect();
          if (r.width < 120 || r.height < 120) continue;
        }
        out.push(img);
      }
    }
    return out;
  }

  function listKnownImgSrcs() {
    const s = new Set();
    for (const img of listCandidateImages({ requireBigRect: false })) {
      const src = img.currentSrc || img.src || '';
      if (src) s.add(src);
    }
    return s;
  }

  async function imgToDataUrl(img) {
    const src = img.currentSrc || img.src || '';
    if (src.startsWith('data:image/') && src.length > 1000) return src;

    // 1. Fetch trực tiếp trong ngữ cảnh trang (giữ session cookie chatgpt.com)
    try {
      const res = await fetch(src, { credentials: 'include' });
      if (res.ok) {
        const blob = await res.blob();
        const dataUrl = await new Promise((resolve) => {
          const fr = new FileReader();
          fr.onload = () => resolve(typeof fr.result === 'string' ? fr.result : null);
          fr.onerror = () => resolve(null);
          fr.readAsDataURL(blob);
        });
        if (dataUrl && dataUrl.startsWith('data:image/') && dataUrl.length > 1000) return dataUrl;
      }
    } catch {}

    // 2. Fallback qua service worker background.js (bỏ qua CORS cho oaiusercontent.com / openai.com)
    try {
      const bgRes = await sendBg({ type: 'FETCH_REMOTE_DATAURL', url: src });
      if (bgRes?.ok && bgRes.dataUrl?.startsWith('data:image/') && bgRes.dataUrl.length > 1000) {
        return bgRes.dataUrl;
      }
    } catch {}

    // 3. Fallback vẽ lên canvas
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const dataUrl = canvas.toDataURL('image/png');
    if (dataUrl && dataUrl.startsWith('data:image/') && dataUrl.length > 1000) return dataUrl;
    throw new Error('Không đọc được dữ liệu ảnh kết quả (có thể do CORS hoặc ảnh chưa tải xong).');
  }

  function findNewestAssistantImage(knownSrcs = null, turns = null) {
    const candidates = listCandidateImages({ turns, requireBigRect: true }).filter((img) => {
      const src = img.currentSrc || img.src || '';
      return !knownSrcs || !knownSrcs.has(src);
    });
    if (!candidates.length) return null;
    // Ưu tiên ảnh lớn nhất nếu có nhiều ảnh trong cùng lượt cuối, sau đó mới tới thứ tự cuối DOM
    const scored = candidates.map((img, idx) => ({
      img,
      idx,
      area: (img.naturalWidth || 0) * (img.naturalHeight || 0),
    }));
    scored.sort((a, b) => b.idx - a.idx || b.area - a.area);
    return scored[0].img;
  }

  function extractValidJsonString(raw) {
    let s = String(raw || '').trim();
    if (!s) return null;
    const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence?.[1]) s = fence[1].trim();
    try {
      const parsed = JSON.parse(s);
      if (parsed && typeof parsed === 'object') return s;
    } catch {}
    const objStart = s.indexOf('{');
    const objEnd = s.lastIndexOf('}');
    if (objStart >= 0 && objEnd > objStart) {
      const sub = s.slice(objStart, objEnd + 1);
      try {
        const parsed = JSON.parse(sub);
        if (parsed && typeof parsed === 'object') return sub;
      } catch {}
    }
    const arrStart = s.indexOf('[');
    const arrEnd = s.lastIndexOf(']');
    if (arrStart >= 0 && arrEnd > arrStart) {
      const sub = s.slice(arrStart, arrEnd + 1);
      try {
        const parsed = JSON.parse(sub);
        if (parsed && typeof parsed === 'object') return sub;
      } catch {}
    }
    return null;
  }

  function readCodeElementText(el) {
    if (!el) return '';
    const cmLines = el.querySelectorAll?.('.cm-line');
    if (cmLines && cmLines.length) {
      return [...cmLines].map((l) => l.textContent || '').join('\n').trim();
    }
    if (el.matches?.('.cm-content')) {
      const lines = el.querySelectorAll('.cm-line');
      if (lines.length) return [...lines].map((l) => l.textContent || '').join('\n').trim();
    }
    return String(el.textContent || el.innerText || '').trim();
  }

  function extractBestJsonFromScopes(scopes) {
    if (!Array.isArray(scopes) || !scopes.length) return { json: null, partial: '', text: '' };
    let bestPartial = '';
    let fallbackText = '';

    for (let i = scopes.length - 1; i >= 0; i--) {
      const scope = scopes[i];
      if (!scope || isExcludedNode(scope) || isUserNode(scope)) continue;

      const codeEls = [...scope.querySelectorAll('pre code, pre, .cm-content, [role="code"], code')]
        .filter((el) => !isExcludedNode(el) && !isUserNode(el));

      // Pass 1: ưu tiên khối code chứa JSON hợp lệ hoàn chỉnh mới nhất
      for (let j = codeEls.length - 1; j >= 0; j--) {
        const txt = readCodeElementText(codeEls[j]);
        const valid = extractValidJsonString(txt);
        if (valid) return { json: valid, partial: txt, text: txt };
      }

      // Pass 2: lưu lại khối code dài/giống JSON nhất (phòng CodeMirror virtualize mất dòng đầu)
      for (let j = codeEls.length - 1; j >= 0; j--) {
        const txt = readCodeElementText(codeEls[j]);
        if (!txt) continue;
        const looksLikeJson = (txt.includes('{') && txt.includes('}')) || (/"[^"]+"\s*:/.test(txt) && txt.length >= 20);
        if (looksLikeJson && txt.length > bestPartial.length) bestPartial = txt;
      }

      // Pass 3: quét toàn bộ text của scope nếu JSON không nằm trong thẻ code chuẩn
      const scopeText = String(scope.innerText || scope.textContent || '').trim();
      if (scopeText) {
        if (!fallbackText) fallbackText = scopeText;
        const validInScope = extractValidJsonString(scopeText);
        if (validInScope) return { json: validInScope, partial: scopeText, text: scopeText };
        if (!bestPartial && scopeText.includes('{') && scopeText.includes('}')) {
          bestPartial = scopeText;
        }
      }
    }

    return { json: null, partial: bestPartial, text: fallbackText };
  }

  function captureLatestAssistantText() {
    const assistantRes = extractBestJsonFromScopes(listAssistantMsgs());
    if (assistantRes.json) return assistantRes.json;

    const postTurns = getTurnsAfterLastUser();
    if (Array.isArray(postTurns) && postTurns.length) {
      const postRes = extractBestJsonFromScopes(postTurns);
      if (postRes.json) return postRes.json;
      if (postRes.partial.length > assistantRes.partial.length) return postRes.partial;
      if (!assistantRes.text && postRes.text) return postRes.text;
    }

    // Fallback toàn khung main: quét thẳng các khối code </> JSON nếu ChatGPT đổi cấu trúc turn
    const mainRoot = document.querySelector('main') || document.body;
    if (mainRoot) {
      const globalCodeEls = [...mainRoot.querySelectorAll('pre code, pre, .cm-content, [role="code"]')]
        .filter((el) => !isExcludedNode(el) && !isUserNode(el));
      let globalPartial = '';
      for (let i = globalCodeEls.length - 1; i >= 0; i--) {
        const txt = readCodeElementText(globalCodeEls[i]);
        const valid = extractValidJsonString(txt);
        if (valid) return valid;
        if (!globalPartial && ((txt.includes('{') && txt.includes('}')) || (/"[^"]+"\s*:/.test(txt) && txt.length >= 20))) {
          globalPartial = txt;
        }
      }
      if (globalPartial.length > assistantRes.partial.length) return globalPartial;
    }

    return assistantRes.partial || assistantRes.text || '';
  }

  function findCopyButtonsForJson(turns = null) {
    const scopes = Array.isArray(turns) && turns.length
      ? turns
      : [document.querySelector('main') || document.body].filter(Boolean);
    const codeCardButtons = [];
    const turnButtons = [];

    const isCopyLike = (btn) => {
      if (!btn || isExcludedNode(btn) || isUserNode(btn) || !isVisible(btn)) return false;
      const hint = [
        btn.getAttribute('data-testid') || '',
        btn.getAttribute('aria-label') || '',
        btn.getAttribute('title') || '',
        btn.textContent || '',
      ].join(' ');
      return /copy-turn-action-button|\bcopy\b|sao\s*chép/i.test(hint);
    };

    for (const scope of scopes) {
      for (const codeEl of scope.querySelectorAll('pre, .cm-editor, .cm-content, [role="code"]')) {
        if (isExcludedNode(codeEl) || isUserNode(codeEl)) continue;
        const card = codeEl.closest('div.rounded-2xl, div.rounded-xl, div.rounded-md, div.border, pre')?.parentElement || codeEl.parentElement?.parentElement;
        if (!card || isUserNode(card)) continue;
        for (const btn of card.querySelectorAll('button')) {
          if (isCopyLike(btn) && !codeCardButtons.includes(btn)) codeCardButtons.push(btn);
        }
      }
      for (const btn of scope.querySelectorAll('[data-testid="copy-turn-action-button"], button[aria-label*="Copy" i], button[aria-label*="Sao chép" i], button[title*="Copy" i], button[title*="Sao chép" i]')) {
        if (isCopyLike(btn) && !codeCardButtons.includes(btn) && !turnButtons.includes(btn)) {
          turnButtons.push(btn);
        }
      }
    }

    // Ưu tiên nút Copy của thẻ </> JSON mới nhất, rồi mới tới nút Copy của tin nhắn
    return [...codeCardButtons.reverse(), ...turnButtons.reverse()];
  }

  async function captureLatestAssistantJsonAsync(turns = null) {
    const domText = Array.isArray(turns) && turns.length
      ? captureAssistantTextInTurns(turns)
      : captureLatestAssistantText();
    if (extractValidJsonString(domText)) return domText;

    // Fallback: bấm nút Copy của thẻ </> JSON / tin nhắn mới nhất để lấy full JSON (vượt virtualized CodeMirror)
    const copyBtns = findCopyButtonsForJson(turns);
    for (const btn of copyBtns.slice(0, 3)) {
      try {
        btn.click();
        await sleep(240);
        const clip = await navigator.clipboard?.readText?.();
        const valid = extractValidJsonString(clip);
        if (valid) return valid;
      } catch {}
    }

    // Fallback cuối: đọc clipboard hiện tại (phòng user vừa tự bấm nút Copy trên ChatGPT)
    try {
      const clip = await navigator.clipboard?.readText?.();
      const valid = extractValidJsonString(clip);
      if (valid) return valid;
    } catch {}

    return domText;
  }

  // --------- Queue & Actions ---------
  async function refreshTasks(manual = false) {
    const res = await sendBg({ type: 'GET_TASKS' });
    if (!res?.ok) {
      connected = false;
      if (manual) setStatus(`Không kết nối được Video Studio: ${res?.error || ''}`, 'err');
      else render();
      return [];
    }
    connected = true;
    const d = res.data || {};
    tasks = [...(d.jobs || []), ...(d.concepts || []), ...(d.motions || []), ...(d.dancePatches || [])];
    if (!tasks.some((t) => `${t.kind}:${t.id}` === selectedId)) {
      selectedId = tasks[0] ? `${tasks[0].kind}:${tasks[0].id}` : null;
    }
    if (manual) {
      setStatus(tasks.length ? `Đã tải ${tasks.length} việc đang chờ.` : 'Không có slide / concept / video nào đang chờ.', tasks.length ? 'ok' : 'muted');
    } else {
      if (!busy && statusText.startsWith('Đang kết nối')) {
        statusText = tasks.length ? `Sẵn sàng! Có ${tasks.length} việc đang chờ.` : 'Đã kết nối Video Studio (chưa có việc chờ).';
        statusTone = tasks.length ? 'ok' : 'muted';
      }
      render();
    }
    return tasks;
  }

  async function fillTask(task, { forceSend = null } = {}) {
    if (!task) return;
    if (newChatEachSlide) {
      setStatus('Đang mở cuộc trò chuyện mới…', 'muted');
      await startNewChat();
    }
    await attachFilesToComposer(task.files || []);
    setStatus('Đang điền prompt an toàn…', 'muted');
    await fillPromptText(task.prompt || '');
    const shouldSend = forceSend !== null ? forceSend : autoSend;
    if (shouldSend) {
      setStatus('Đang bấm Gửi…', 'muted');
      await clickSendButton();
      setStatus(`✓ Đã gửi "${task.label}"! Chờ ChatGPT tạo xong rồi bấm Gửi về Studio.`, 'ok');
    } else {
      setStatus(`✓ Đã gắn ${task.inputCount} ảnh & điền prompt! Hãy kiểm tra rồi tự bấm Gửi.`, 'ok');
    }
  }

  async function fillCurrentTask() {
    const cur = currentTask();
    if (!cur || busy) return;
    busy = true;
    autoStop = false;
    render();
    try {
      await fillTask(cur);
    } catch (e) {
      setStatus(`Lỗi: ${e?.message || e}`, 'err');
    } finally {
      busy = false;
      render();
    }
  }

  async function sendLatestBack() {
    const cur = currentTask();
    if (!cur || busy) return;
    busy = true;
    render();
    try {
      if (cur.kind === 'concept_analysis') {
        const rawText = await captureLatestAssistantJsonAsync();
        if (!rawText) throw new Error('Chưa thấy câu trả lời JSON nào của ChatGPT trong khung chat (hãy bấm nút Copy trên khối JSON rồi thử lại).');
        setStatus('Đang gửi JSON phân tích về Video Studio…', 'muted');
        const res = await sendBg({ type: 'SUBMIT_CONCEPT_JSON', id: cur.id, rawText });
        if (!res?.ok) throw new Error(res?.error || 'Lỗi lưu JSON phân tích');
        setStatus(`✓ Đã lưu phân tích 6 lớp cho "${cur.label}"!`, 'ok');
      } else if (cur.kind === 'dance_patch_diff') {
        const rawText = await captureLatestAssistantJsonAsync();
        if (!rawText) throw new Error('Chưa thấy câu trả lời JSON nào của ChatGPT trong khung chat (hãy bấm nút Copy trên khối JSON rồi thử lại).');
        setStatus('Đang gửi danh sách đoạn sai về Video Studio…', 'muted');
        const res = await sendBg({ type: 'SUBMIT_DANCE_PATCH_JSON', id: cur.id, rawText });
        if (!res?.ok) throw new Error(res?.error || 'Lỗi lưu JSON đoạn sai');
        setStatus(`✓ Đã gửi kết quả so sánh cho "${cur.label}"!`, 'ok');
      } else if (cur.kind === 'video_motion_analysis') {
        const rawText = await captureLatestAssistantJsonAsync();
        if (!rawText) throw new Error('Chưa thấy câu trả lời JSON nào của ChatGPT trong khung chat (hãy bấm nút Copy trên khối JSON rồi thử lại).');
        setStatus('Đang gửi JSON chuyển động video về Video Studio…', 'muted');
        const res = await sendBg({ type: 'SUBMIT_MOTION_JSON', id: cur.id, rawText });
        if (!res?.ok) throw new Error(res?.error || 'Lỗi lưu JSON chuyển động video');
        setStatus(`✓ Đã lưu kịch bản chuyển động cho "${cur.label}"!`, 'ok');
      } else {
        const postTurns = getTurnsAfterLastUser();
        const img = (postTurns && postTurns.length ? findNewestAssistantImage(null, postTurns) : null) || findNewestAssistantImage(null);
        if (!img) throw new Error('Chưa thấy ảnh kết quả nào đủ lớn (>=256px) trong khung chat.');
        setStatus('Đang lấy ảnh kết quả gửi về Video Studio…', 'muted');
        const dataUrl = await imgToDataUrl(img);
        const res = await sendBg({ type: 'SUBMIT_JOB_IMAGE', id: cur.id, dataUrl, filename: `${cur.id}.png` });
        if (!res?.ok) throw new Error(res?.error || 'Lỗi gửi ảnh về Studio');
        setStatus(`✓ Đã gửi xong "${cur.label}" về Video Studio!`, 'ok');
      }
      await refreshTasks(false);
    } catch (e) {
      setStatus(`Lỗi: ${e?.message || e}`, 'err');
    } finally {
      busy = false;
      render();
    }
  }

  async function waitForNewImage({ beforeUserCount = 0, beforeSrcs = null, submittedFingerprints = null, timeoutMs = 300_000, statusPrefix = '' } = {}) {
    const sentAt = Date.now();
    const deadline = sentAt + timeoutMs;
    let lastSrc = '';
    let stable = 0;
    let dupWarned = false;

    while (Date.now() < deadline) {
      if (autoStop) throw new Error('Đã dừng theo yêu cầu.');
      await sleep(1600);

      const allTurns = listConversationTurns();
      const userCount = listUserTurns(allTurns).length;
      const sawNewUserTurn = userCount > beforeUserCount;
      // Khi chạy trong cùng 1 đoạn chat, tuyệt đối chỉ quét các lượt SAU câu prompt vừa gửi
      if (allTurns.length > 0 && !sawNewUserTurn && Date.now() - sentAt < 20_000) {
        if (statusPrefix) setStatus(`${statusPrefix} (đang chờ tin nhắn mới xuất hiện trong chat…)`, 'muted');
        continue;
      }

      const postTurns = getTurnsAfterLastUser();
      const generating = isGenerating();

      if (Array.isArray(postTurns) && postTurns.length === 0) {
        if (statusPrefix) {
          setStatus(`${statusPrefix} (${generating ? 'ChatGPT đang suy luận…' : 'đang chờ ChatGPT bắt đầu trả lời…'})`, 'muted');
        }
        continue;
      }

      const freshText = Array.isArray(postTurns)
        ? postTurns.map((t) => (t.innerText || t.textContent || '').trim()).join('\n')
        : '';
      // Nếu có danh sách postTurns rõ ràng -> CHỈ lấy ảnh nằm trong postTurns (KHÔNG BAO GIỜ chạm ảnh lượt cũ!)
      const img = Array.isArray(postTurns)
        ? findNewestAssistantImage(beforeSrcs, postTurns)
        : findNewestAssistantImage(beforeSrcs, null);

      if (!generating && freshText && REFUSAL_RE.test(freshText) && !img) {
        throw new Error(`ChatGPT từ chối chính sách: ${freshText.slice(0, 140)}`);
      }

      if (img) {
        const src = img.currentSrc || img.src || '';
        if (src === lastSrc) {
          stable++;
        } else {
          lastSrc = src;
          stable = 0;
        }
        if (statusPrefix) {
          setStatus(`${statusPrefix} (đã thấy ảnh mới ${img.naturalWidth}×${img.naturalHeight} · ${generating ? 'chờ hoàn tất' : `xác nhận ${Math.min(stable, 2)}/2`}…)`, 'ok');
        }
        if ((!generating && stable >= 2) || stable >= 5) {
          const dataUrl = await imgToDataUrl(img);
          const fp = fingerprintDataUrl(dataUrl);
          if (submittedFingerprints && submittedFingerprints.has(fp)) {
            if (!dupWarned) {
              dupWarned = true;
              if (statusPrefix) setStatus(`${statusPrefix} (bỏ qua ảnh trùng lượt trước, tiếp tục chờ ảnh mới…)`, 'warn');
            }
            stable = 0;
            continue;
          }
          return { img, dataUrl, fp };
        }
      } else if (statusPrefix) {
        setStatus(`${statusPrefix} (${generating ? 'ChatGPT đang vẽ ảnh mới…' : 'đang chờ ảnh mới xuất hiện…'})`, 'muted');
      }
    }
    throw new Error('Hết thời gian chờ ChatGPT tạo ảnh mới (5 phút).');
  }

  function captureAssistantTextInTurns(turns) {
    if (!Array.isArray(turns) || !turns.length) return captureLatestAssistantText();
    const res = extractBestJsonFromScopes(turns);
    if (res.json) return res.json;
    return res.partial || res.text || '';
  }

  async function waitForNewAssistantJson({ beforeUserCount = 0, timeoutMs = 240_000, statusPrefix = '' } = {}) {
    const sentAt = Date.now();
    const deadline = sentAt + timeoutMs;
    let lastText = '';
    let stable = 0;

    while (Date.now() < deadline) {
      if (autoStop) throw new Error('Đã dừng theo yêu cầu.');
      await sleep(1600);

      const allTurns = listConversationTurns();
      const userCount = listUserTurns(allTurns).length;
      const sawNewUserTurn = userCount > beforeUserCount;
      if (allTurns.length > 0 && !sawNewUserTurn && Date.now() - sentAt < 20_000) {
        if (statusPrefix) setStatus(`${statusPrefix} (đang chờ tin nhắn mới xuất hiện trong chat…)`, 'muted');
        continue;
      }

      const postTurns = getTurnsAfterLastUser();
      const generating = isGenerating();
      if (Array.isArray(postTurns) && postTurns.length === 0) {
        if (statusPrefix) {
          setStatus(`${statusPrefix} (${generating ? 'ChatGPT đang phân tích khung hình…' : 'đang chờ ChatGPT trả lời…'})`, 'muted');
        }
        continue;
      }

      const txt = captureAssistantTextInTurns(postTurns);
      const validJson = extractValidJsonString(txt);
      const looksJson = Boolean(validJson) || (txt.includes('{') && txt.includes('}')) || (/"[a-zA-Z0-9_]+":/.test(txt) && txt.includes('}'));
      if (!generating && txt && REFUSAL_RE.test(txt) && !looksJson) {
        throw new Error(`ChatGPT từ chối: ${txt.slice(0, 140)}`);
      }
      if (!generating && looksJson) {
        if (txt === lastText) stable++;
        else {
          lastText = txt;
          stable = 0;
        }
        if (statusPrefix) {
          setStatus(`${statusPrefix} (đã nhận JSON, xác nhận ${Math.min(stable, 2)}/2…)`, 'ok');
        }
        if (stable >= 2) {
          if (validJson) return validJson;
          return await captureLatestAssistantJsonAsync(postTurns);
        }
      } else if (statusPrefix) {
        setStatus(`${statusPrefix} (${generating ? 'ChatGPT đang viết kịch bản JSON…' : 'chờ JSON hoàn chỉnh…'})`, 'muted');
      }
    }
    throw new Error('Hết thời gian chờ ChatGPT trả JSON phân tích (4 phút).');
  }

  async function runAutoAll() {
    if (busy) return;
    const queue = tasks.filter(isAutoRunnable);
    if (!queue.length) {
      setStatus('Không có tác vụ nào đang chờ để chạy tự động.', 'warn');
      return;
    }
    busy = true;
    autoStop = false;
    render();
    let doneCount = 0;
    const submittedFingerprints = new Set();
    try {
      for (let i = 0; i < queue.length; i++) {
        if (autoStop) break;
        const job = queue[i];
        selectedId = `${job.kind}:${job.id}`;
        setStatus(`⚡ [${i + 1}/${queue.length}] Đang chuẩn bị "${job.label}"…`, 'muted');

        const needNewChat = newChatEachSlide || job.kind === 'video_motion_analysis' || job.kind === 'concept_analysis' || job.kind === 'dance_patch_diff';
        if (needNewChat) {
          await startNewChat();
        }
        const beforeUserCount = listUserTurns().length;
        const beforeSrcs = listKnownImgSrcs();

        await attachFilesToComposer(job.files || []);
        await fillPromptText(job.prompt || '');
        await clickSendButton();

        const waitPrefix = `⚡ [${i + 1}/${queue.length}] "${job.label}"`;
        if (job.kind === 'video_motion_analysis' || job.kind === 'concept_analysis' || job.kind === 'dance_patch_diff') {
          setStatus(`${waitPrefix} — đang chờ ChatGPT phân tích trả JSON…`, 'muted');
          const rawText = await waitForNewAssistantJson({
            beforeUserCount,
            timeoutMs: 240_000,
            statusPrefix: waitPrefix,
          });
          setStatus(`⚡ [${i + 1}/${queue.length}] Đang gửi JSON về Video Studio…`, 'muted');
          const msgType = job.kind === 'dance_patch_diff'
            ? 'SUBMIT_DANCE_PATCH_JSON'
            : (job.kind === 'video_motion_analysis' ? 'SUBMIT_MOTION_JSON' : 'SUBMIT_CONCEPT_JSON');
          const res = await sendBg({ type: msgType, id: job.id, rawText });
          if (!res?.ok) throw new Error(res?.error || 'Lỗi lưu JSON về Studio');
        } else {
          setStatus(`${waitPrefix} — đang chờ ChatGPT tạo ảnh mới…`, 'muted');
          const { dataUrl, fp } = await waitForNewImage({
            beforeUserCount,
            beforeSrcs,
            submittedFingerprints,
            timeoutMs: 300_000,
            statusPrefix: waitPrefix,
          });
          setStatus(`⚡ [${i + 1}/${queue.length}] Đang gửi ảnh mới về Video Studio…`, 'muted');
          const res = await sendBg({ type: 'SUBMIT_JOB_IMAGE', id: job.id, dataUrl, filename: `${job.id}.png` });
          if (!res?.ok) throw new Error(res?.error || 'Lỗi gửi ảnh về Studio');
          submittedFingerprints.add(fp);
        }
        doneCount++;

        await refreshTasks(false);
        if (i < queue.length - 1 && !autoStop) {
          setStatus(`✓ Xong ${doneCount}/${queue.length} việc! Chờ 3 giây rồi chạy tiếp…`, 'ok');
          await sleep(3000);
        }
      }
      setStatus(
        autoStop
          ? `⏹ Đã dừng (đã hoàn thành ${doneCount}/${queue.length} việc).`
          : `🎉 Hoàn tất tự động ${doneCount}/${queue.length} việc! Quay lại Video Studio xem kết quả.`,
        autoStop ? 'warn' : 'ok',
      );
    } catch (e) {
      setStatus(`⚠ Dừng ở việc ${doneCount + 1}: ${e?.message || e}`, 'err');
    } finally {
      busy = false;
      autoStop = false;
      render();
    }
  }

  render();
  refreshTasks(false);
  setInterval(() => {
    if (!busy) refreshTasks(false);
  }, 4000);
})();
