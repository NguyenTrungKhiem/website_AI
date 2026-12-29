const BASES = ['http://127.0.0.1:3001', 'http://localhost:3001'];

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function callStudio(path, { method = 'GET', body } = {}) {
  let lastErr = 'Không kết nối được Video Studio (http://127.0.0.1:3001)';
  for (const base of BASES) {
    try {
      const res = await fetch(`${base}${path}`, {
        method,
        headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { ok: false, message: text || `HTTP ${res.status}` };
      }
      if (!res.ok) {
        return { ok: false, error: data?.error || data?.message || `HTTP ${res.status}` };
      }
      return { ok: true, data };
    } catch (e) {
      lastErr = e?.message || lastErr;
    }
  }
  return { ok: false, error: `Video Studio chưa bật hoặc không phản hồi (${lastErr}).` };
}

async function fetchFileAsBase64(url, name) {
  let lastErr = 'Không tải được ảnh từ Video Studio';
  for (const base of BASES) {
    try {
      const fullUrl = /^https?:\/\//i.test(url) ? url : `${base}${url.startsWith('/') ? '' : '/'}${url}`;
      const res = await fetch(fullUrl);
      if (!res.ok) {
        lastErr = `HTTP ${res.status}`;
        continue;
      }
      const mime = res.headers.get('content-type') || 'image/png';
      const buf = await res.arrayBuffer();
      return { ok: true, base64: arrayBufferToBase64(buf), mime, name: name || 'image.png' };
    } catch (e) {
      lastErr = e?.message || lastErr;
    }
  }
  return { ok: false, error: lastErr };
}

async function fetchRemoteDataUrl(url) {
  try {
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const rawMime = res.headers.get('content-type') || 'image/png';
    const mime = rawMime.split(';')[0].trim() || 'image/png';
    const buf = await res.arrayBuffer();
    if (!buf || buf.byteLength < 500) {
      return { ok: false, error: `Ảnh tải về quá nhỏ (${buf?.byteLength || 0} bytes)` };
    }
    return { ok: true, dataUrl: `data:${mime};base64,${arrayBufferToBase64(buf)}` };
  } catch (e) {
    return { ok: false, error: e?.message || 'Lỗi fetch ảnh từ xa' };
  }
}

async function postFormToStudio(path, formData) {
  let lastErr = 'Không kết nối được Video Studio (http://127.0.0.1:3001)';
  for (const base of BASES) {
    try {
      const res = await fetch(`${base}${path}`, {
        method: 'POST',
        body: formData,
      });
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { ok: false, message: text || `HTTP ${res.status}` };
      }
      if (!res.ok) {
        return { ok: false, error: data?.error || data?.message || `HTTP ${res.status}` };
      }
      return { ok: true, data };
    } catch (e) {
      lastErr = e?.message || lastErr;
    }
  }
  return { ok: false, error: `Video Studio chưa bật hoặc không phản hồi (${lastErr}).` };
}

function dataUrlToBlob(dataUrl, fallbackMime = 'video/mp4') {
  const m = String(dataUrl || '').match(/^data:([^;,]+)?(?:;base64)?,(.*)$/s);
  if (!m) throw new Error('dataUrl video không hợp lệ');
  const mime = (m[1] || fallbackMime).trim();
  const binary = atob(m[2]);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

async function submitMuseVideoFromUrl(jobId, videoUrl, filename, note) {
  try {
    const res = await fetch(videoUrl, { credentials: 'include' });
    if (!res.ok) return { ok: false, error: `Không tải được video từ Muse (HTTP ${res.status})` };
    const blob = await res.blob();
    if (!blob || blob.size < 512) {
      return { ok: false, error: `Video tải về quá nhỏ (${blob?.size || 0} bytes)` };
    }
    const fd = new FormData();
    const guessedExt = blob.type.includes('webm') ? '.webm' : blob.type.includes('quicktime') ? '.mov' : '.mp4';
    fd.append('file', blob, filename || `muse-${jobId}${guessedExt}`);
    fd.append('note', note || 'Tự động lấy từ tab Muse AI (Extension)');
    return await postFormToStudio(`/api/muse-helper/jobs/${encodeURIComponent(jobId)}/result`, fd);
  } catch (e) {
    return { ok: false, error: e?.message || 'Lỗi tải video từ URL Muse' };
  }
}

async function submitMuseVideoFromB64(jobId, dataUrl, filename, note) {
  try {
    const blob = dataUrlToBlob(dataUrl, 'video/mp4');
    if (!blob || blob.size < 512) {
      return { ok: false, error: `Video gửi về quá nhỏ (${blob?.size || 0} bytes)` };
    }
    const fd = new FormData();
    const guessedExt = blob.type.includes('webm') ? '.webm' : blob.type.includes('quicktime') ? '.mov' : '.mp4';
    fd.append('file', blob, filename || `muse-${jobId}${guessedExt}`);
    fd.append('note', note || 'Tự động lấy từ tab Muse AI (Extension)');
    return await postFormToStudio(`/api/muse-helper/jobs/${encodeURIComponent(jobId)}/result`, fd);
  } catch (e) {
    return { ok: false, error: e?.message || 'Lỗi giải mã video base64' };
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'GET_TASKS') {
    callStudio('/api/chatgpt-helper/tasks').then(sendResponse);
    return true;
  }
  if (msg.type === 'MUSE_GET_TASKS') {
    const q = new URLSearchParams({
      url: String(msg.tabUrl || ''),
      autoTrack: msg.autoTrack ? '1' : '0',
      v: '1.3.2',
    });
    callStudio(`/api/muse-helper/tasks?${q.toString()}`).then(sendResponse);
    return true;
  }
  if (msg.type === 'MUSE_SUBMIT_VIDEO_URL') {
    submitMuseVideoFromUrl(msg.jobId, msg.videoUrl, msg.filename, msg.note).then(sendResponse);
    return true;
  }
  if (msg.type === 'MUSE_SUBMIT_VIDEO_B64') {
    submitMuseVideoFromB64(msg.jobId, msg.dataUrl, msg.filename, msg.note).then(sendResponse);
    return true;
  }
  if (msg.type === 'MUSE_SEND_DOM_SNAPSHOT') {
    callStudio('/api/muse-helper/dom-snapshot', {
      method: 'POST',
      body: msg.snapshot || {},
    }).then(sendResponse);
    return true;
  }
  if (msg.type === 'FETCH_FILE_B64') {
    fetchFileAsBase64(msg.url, msg.name).then(sendResponse);
    return true;
  }
  if (msg.type === 'FETCH_REMOTE_DATAURL') {
    fetchRemoteDataUrl(msg.url).then(sendResponse);
    return true;
  }
  if (msg.type === 'SUBMIT_JOB_IMAGE') {
    callStudio(`/api/chatgpt-helper/jobs/${encodeURIComponent(msg.id)}/result`, {
      method: 'POST',
      body: {
        dataUrl: msg.dataUrl,
        filename: msg.filename || 'chatgpt-result.png',
        note: msg.note || 'Gửi tự động từ ChatGPT Helper',
      },
    }).then(sendResponse);
    return true;
  }
  if (msg.type === 'SUBMIT_CONCEPT_JSON') {
    callStudio(`/api/chatgpt-helper/concepts/${encodeURIComponent(msg.id)}/result`, {
      method: 'POST',
      body: {
        rawText: msg.rawText || '',
        modelLabel: msg.modelLabel || '6.3 Astra',
      },
    }).then(sendResponse);
    return true;
  }
  if (msg.type === 'SUBMIT_MOTION_JSON') {
    callStudio(`/api/chatgpt-helper/video-motions/${encodeURIComponent(msg.id)}/result`, {
      method: 'POST',
      body: {
        rawText: msg.rawText || '',
        modelLabel: msg.modelLabel || 'ChatGPT Extension',
      },
    }).then(sendResponse);
    return true;
  }
  if (msg.type === 'SUBMIT_DANCE_PATCH_JSON') {
    callStudio(`/api/chatgpt-helper/dance-patches/${encodeURIComponent(msg.id)}/result`, {
      method: 'POST',
      body: {
        rawText: msg.rawText || '',
        modelLabel: msg.modelLabel || 'ChatGPT Extension',
      },
    }).then(sendResponse);
    return true;
  }
  return false;
});
