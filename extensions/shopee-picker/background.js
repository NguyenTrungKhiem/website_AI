const BASES = ['http://127.0.0.1:3001', 'http://localhost:3001'];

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

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'GET_CONTEXT') {
    callStudio('/api/shop-batch/context').then(sendResponse);
    return true;
  }
  if (msg.type === 'CLEAR_CONTEXT') {
    callStudio('/api/shop-batch/clear-context', { method: 'POST', body: {} }).then(sendResponse);
    return true;
  }
  if (msg.type === 'IMPORT_ITEMS') {
    callStudio('/api/shop-batch/import-items', { method: 'POST', body: msg.payload || {} }).then(sendResponse);
    return true;
  }
  if (msg.type === 'IMPORT_PRODUCT_IMAGES') {
    callStudio('/api/shop-batch/import-product-images', { method: 'POST', body: msg.payload || {} }).then(sendResponse);
    return true;
  }
  return false;
});
