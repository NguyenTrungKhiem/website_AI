async function req(method, url, body) {
  const isForm = body instanceof FormData;
  const res = await fetch(url, {
    method,
    headers: body && !isForm ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Lỗi ${res.status}`);
  return data;
}

export const api = {
  state: () => req('GET', '/api/state'),
  saveSettings: (s) => req('PUT', '/api/settings', s),
  promptVersions: (wfId, key) => req('GET', `/api/workflows/${wfId}/prompts/${key}/versions`), // lịch sử prompt gốc của 1 bước
  // Video tập gym: Gemini viết prompt cho động tác mới từ prompt gốc (góc quay theo nhóm cơ)
  exercisePrompt: (wfId, exercise) => req('POST', `/api/workflows/${wfId}/exercise-prompt`, { exercise }),
  rollbackPrompt: (wfId, key, file) => req('POST', `/api/workflows/${wfId}/prompts/${key}/rollback`, { file }),
  uploadSource: (file) => {
    const f = new FormData();
    f.append('file', file);
    return req('POST', '/api/sources', f);
  },
  deleteSource: (id) => req('DELETE', `/api/sources/${id}`),
  cut: (id, body) => req('POST', `/api/sources/${id}/cut`, body),
  // kind: 'merge' (video ghép) | 'job' (video lẻ) — ghi nhận video đã được tải xuống
  markDownloaded: (kind, id) => req('POST', `/api/${kind === 'merge' ? 'merges' : 'jobs'}/${id}/downloaded`),
  mergeSource: (id, body) => req('POST', `/api/sources/${id}/merge`, body),
  deleteMergedSource: (id) => req('DELETE', `/api/sources/${id}/merge`),
  deleteClip: (id) => req('DELETE', `/api/clips/${id}`),
  // extra (tuỳ chọn): { backOf: id ảnh mặt trước } hoặc { isBackView: '1' } -> ảnh tải lên là ảnh MẶT SAU
  uploadAsset: (kind, file, extra = {}) => {
    const f = new FormData();
    f.append('kind', kind);
    for (const [k, v] of Object.entries(extra)) if (v != null) f.append(k, v);
    f.append('file', file);
    return req('POST', '/api/assets', f);
  },
  importAssetFromDownloads: (kind = 'bikini-model') => req('POST', '/api/assets/import-downloads', { kind }),
  setRunBikiniModel: (runId, payload) => {
    if (payload instanceof File) {
      const f = new FormData();
      f.append('file', payload);
      return req('POST', `/api/runs/${runId}/bikini-model`, f);
    }
    return req('POST', `/api/runs/${runId}/bikini-model`, payload || {});
  },
  deleteAsset: (id) => req('DELETE', `/api/assets/${id}`),
  cleanAsset: (id, prompt, opts = {}) => req('POST', `/api/assets/${id}/clean`, { prompt, ...opts }),
  cleanFromFlow: (id) => req('POST', `/api/assets/${id}/clean-from-flow`),
  copyAsset: (id, kind) => req('POST', `/api/assets/${id}/copy`, { kind }),
  fetchProduct: (url, opts = {}) => req('POST', '/api/product/fetch', { url, ...opts }),
  // product = kết quả bóc tách (found) để server lưu metadata (tên, giá, mô tả, link…) vào asset.product
  importProduct: (kind, images, staging = false, product = null) => req('POST', '/api/product/import', { kind, images, staging, product }),
  useAsset: (id) => req('POST', `/api/assets/${id}/use`),
  // Mã sản phẩm in lên video thời trang (VAY_01…): cấp / đổi mã cho ảnh, sổ mã, nhập từ file .txt
  assignCode: (id, code, gender = null) => req('POST', `/api/assets/${id}/code`, { code: code || undefined, ...(gender ? { gender } : {}) }),
  codes: () => req('GET', '/api/codes'),
  importCodes: (text) => req('POST', '/api/codes/import', { text }),
  shopeeProduct: (url) => req('POST', '/api/product/fetch', { url }),
  shopeeImport: (kind, images) => req('POST', '/api/product/import', { kind, images }),
  motion: (body) => req('POST', '/api/jobs/motion', body),
  background: (body) => req('POST', '/api/jobs/background', body),
  retry: (id, prompt) => req('POST', `/api/jobs/${id}/retry`, { prompt }),
  cancelJob: (id, reason) => req('POST', `/api/jobs/${id}/cancel`, reason ? { reason } : {}),
  importFlowJob: (id) => req('POST', `/api/jobs/${id}/import-flow`),
  importChatgptJob: (id) => req('POST', `/api/jobs/${id}/from-chatgpt`),
  selectAttempt: (id, n) => req('POST', `/api/jobs/${id}/select`, { n }),
  deleteJob: (id) => req('DELETE', `/api/jobs/${id}`),
  deleteAttempt: (id, n) => req('DELETE', `/api/jobs/${id}/attempts/${n}`),
  post: (body) => req('POST', '/api/posts', body),
  zernioAccounts: (apiKey) => req('GET', apiKey ? `/api/zernio/accounts?apiKey=${encodeURIComponent(apiKey)}` : '/api/zernio/accounts'),
  syncZernioPosts: () => req('POST', '/api/posts/sync-zernio'),
  importVideos: (files, clipId) => {
    const f = new FormData();
    if (clipId) f.append('clipId', clipId);
    for (const file of files) f.append('files', file);
    return req('POST', '/api/jobs/import', f);
  },
  setJobRange: (id, clipId) => req('PATCH', `/api/jobs/${id}/range`, { clipId }),
  replaceRunClip: (runId, clipId, files) => {
    const f = new FormData();
    f.append('clipId', clipId);
    for (const file of files) f.append('files', file);
    return req('POST', `/api/runs/${runId}/replace`, f);
  },
  createRun: (body) => req('POST', '/api/runs', body),
  resumeRun: (id) => req('POST', `/api/runs/${id}/resume`),
  // Mã sản phẩm trên ảnh kết quả & Excel cho DiamondShop (Ảnh model mặc đồ)
  runProducts: (id) => req('GET', `/api/runs/${id}/products`), // { mode: 'input', rows, frame: { width, height }, products }
  saveRunProducts: (id, body) => req('PUT', `/api/runs/${id}/products`, body), // { products: { [assetId]: {...} } } -> { rows, remerge, run }
  // Lấy (lại) hoa hồng Shopee cho ảnh trang phục có itemId -> { ok, commission, commissionRateText, message }
  fetchAssetCommission: (id, force = false) => req('POST', `/api/assets/${id}/commission`, { force }),
  // Thử cookie affiliate.shopee.vn (Cài đặt): cookie đang gõ (chưa lưu) hoặc '' = cookie đã lưu -> { ok, message, name, commissionVnd }
  testShopeeAffiliate: (cookie = '') => req('POST', '/api/shopee/affiliate/test', { cookie }),
  shopeeAffiliateStatus: () => req('GET', '/api/shopee/affiliate/status'),
  showShopeeAffiliateBrowser: () => req('POST', '/api/shopee/affiliate/show'),
  suggestProductCode: (title, taken = [], prefix = '', gender = '') => {
    const qs = new URLSearchParams({
      title: title || '',
      taken: (taken || []).join(','),
    });
    if (prefix) qs.set('prefix', prefix);
    if (gender) qs.set('gender', gender);
    return req('GET', `/api/products/suggest-code?${qs.toString()}`);
  },
  // Tải file Excel (blob). body.products (tuỳ chọn) = dữ liệu đang sửa để xuất thử chưa cần lưu
  exportRunProducts: async (id, body = null) => {
    const res = await fetch(`/api/runs/${id}/products.xlsx`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Lỗi ${res.status}`);
    }
    const m = /filename\*?=(?:UTF-8'')?"?([^";]+)/i.exec(res.headers.get('content-disposition') || '');
    return { blob: await res.blob(), filename: m ? decodeURIComponent(m[1]) : 'san-pham.xlsx' };
  },
  // Tải gói ZIP chia thư mục từng bài TikTok Photo Mode (mặc định 5 slide/bài, ảnh JPG sắc nét)
  downloadTiktokZip: async (id, { perPost = 5, coded = true, format = 'jpg', postIndex = 'all' } = {}) => {
    const qs = new URLSearchParams({
      perPost: String(perPost),
      coded: coded ? '1' : '0',
      format,
      postIndex: String(postIndex),
    });
    const res = await fetch(`/api/runs/${id}/tiktok-zip?${qs.toString()}`);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Lỗi ${res.status}`);
    }
    const m = /filename\*?=(?:UTF-8'')?"?([^";]+)/i.exec(res.headers.get('content-disposition') || '');
    return { blob: await res.blob(), filename: m ? decodeURIComponent(m[1]) : `tiktok-slides-${id}.zip` };
  },
  // Đăng / lên lịch bài TikTok Photo Mode Carousel (2..35 ảnh/bài) qua Zernio
  publishTiktokSlides: (id, body) => req('POST', `/api/runs/${id}/publish-tiktok-slides`, body),
  cancelRun: (id) => req('POST', `/api/runs/${id}/cancel`),
  resyncRunAudio: (id, syncOffsetMs) => req('POST', `/api/runs/${id}/resync-audio`, { syncOffsetMs }),
  syncRunMotion: (id) => req('POST', `/api/runs/${id}/sync-motion`),
  importFlowRun: (id, body = {}) => req('POST', `/api/runs/${id}/import-flow`, body),
  deleteRun: (id, withJobs = true) => req('DELETE', `/api/runs/${id}?withJobs=${withJobs ? 1 : 0}`),
  fetchLatestFlowVideo: () => req('POST', '/api/flow/latest-video'),
  flowStatus: () => req('GET', '/api/flow/status'),
  flowLaunch: () => req('POST', '/api/flow/launch'),
  flowShow: () => req('POST', '/api/flow/show'),
  flowPreset: (body) => req('POST', '/api/flow/preset', body),
  extractAudio: (sourceId) => req('POST', `/api/sources/${sourceId}/extract-audio`),
  audioExtractorStatus: () => req('GET', '/api/audios/extractor-status'),
  updateYtDlp: () => req('POST', '/api/audios/update-ytdlp', {}),
  extractAudioFromUrl: (body) => req('POST', '/api/audios/extract-url', body),
  renameAudio: (id, name) => req('PATCH', `/api/audios/${id}`, { name }),
  attachAudioToVideo: (body) => req('POST', '/api/audios/attach', body),
  attachAudioToUploadedVideo: (file, opts = {}) => {
    const f = new FormData();
    f.append('file', file);
    for (const [k, v] of Object.entries(opts)) {
      if (v != null && v !== '') f.append(k, String(v));
    }
    return req('POST', '/api/audios/attach-upload', f);
  },
  uploadAudio: (file) => {
    const f = new FormData();
    f.append('file', file);
    return req('POST', '/api/audios', f);
  },
  editAudio: (body) => req('POST', '/api/audios/concat', body),
  deleteAudio: (id) => req('DELETE', `/api/audios/${id}`),
  merge: (body) => req('POST', '/api/merges', body),
  deleteMerge: (id) => req('DELETE', `/api/merges/${id}`),
  delogoMerge: (id, watermarkMode) => req('POST', `/api/merges/${id}/delogo`, watermarkMode ? { watermarkMode } : {}),
  removeJobWatermark: (id, watermarkMode) => req('POST', `/api/jobs/${id}/remove-watermark`, watermarkMode ? { watermarkMode } : {}),
  removeRunWatermark: (id) => req('POST', `/api/runs/${id}/remove-watermark`),
  syncRunExportFolder: (id, body = {}) => req('POST', `/api/runs/${id}/export-folder`, body),
  openRunExportFolder: (id, body = {}) => req('POST', `/api/runs/${id}/open-export-folder`, body),
  createExternalImagesRun: ({ files = [], gender = 'female', name = '', linkedProductAssetId = '', defaultNoCode = true }) => {
    const f = new FormData();
    f.append('gender', gender);
    if (name) f.append('name', name);
    if (linkedProductAssetId) f.append('linkedProductAssetId', linkedProductAssetId);
    f.append('defaultNoCode', defaultNoCode ? '1' : '0');
    for (const file of files) f.append('files', file);
    return req('POST', '/api/workflows/external-images/create', f);
  },
  addExternalImagesToRun: (runId, files = [], linkedProductAssetId = '') => {
    const f = new FormData();
    if (linkedProductAssetId) f.append('linkedProductAssetId', linkedProductAssetId);
    for (const file of files) f.append('files', file);
    return req('POST', `/api/runs/${runId}/external-images/add`, f);
  },
  removeGeminiWatermarkTool: (file) => {
    const f = new FormData();
    f.append('file', file);
    return req('POST', '/api/tools/remove-gemini-watermark', f);
  },
  cropAsset: (body) => req('POST', '/api/assets/crop', body),
  renderBackAsset: (id, prompt) => req('POST', `/api/assets/${id}/render-back`, { prompt }),
  backFromFlow: (id) => req('POST', `/api/assets/${id}/back-from-flow`),
  // Tab Nam: tạo ảnh KOL/KOC mặc đủ outfit ngay ở thẻ outfit (job ảnh Flow, 0 credit). body = { model, look: { items, style } }
  lookPreview: (wfId, body) => req('POST', `/api/workflows/${wfId}/look-preview`, body),
  // Tab Nữ – Chuyển động 5 (đồ bộ): AI tách 1 ảnh đồ bộ thành ảnh áo + ảnh quần / váy (mặt trước + mặt sau) -> { group, jobs }
  splitSet: (wfId, body) => req('POST', `/api/workflows/${wfId}/split-set`, body),
  // Tab Nam: lấy ảnh mới nhất đã tạo xong trên Flow về làm ảnh outfit (cùng body với lookPreview) -> trả ảnh đã lưu vào thư viện
  lookFromFlow: (wfId, body) => req('POST', `/api/workflows/${wfId}/look-from-flow`, body),
  // AI làm sạch ảnh mặt sau :id (frontId = ảnh mặt trước của món đó, nếu có) -> job ảnh Flow, kết quả là ảnh mặt sau mới
  cleanBackAsset: (id, frontId, prompt) => req('POST', `/api/assets/${id}/clean-back`, { frontId: frontId || undefined, prompt }),
  // Kho Concept Facebook (tách biệt Nam / Nữ)
  fbStatus: () => req('GET', '/api/fb/status'),
  fbOpen: (url = '') => req('POST', '/api/fb/open', url ? { url } : {}),
  fbConcepts: (gender = '') => req('GET', gender ? `/api/fb-concepts?gender=${encodeURIComponent(gender)}` : '/api/fb-concepts'),
  importFbConcepts: (body) => req('POST', '/api/fb-concepts/import', body),
  updateFbConcept: (id, patch) => req('PATCH', `/api/fb-concepts/${id}`, patch),
  reanalyzeFbConcept: (id, body = {}) => req('POST', `/api/fb-concepts/${id}/reanalyze`, body),
  prepareManualConceptAnalysis: (id) => req('POST', `/api/fb-concepts/${id}/prepare-manual-analysis`, {}),
  applyManualConceptAnalysis: (id, rawText) => req('POST', `/api/fb-concepts/${id}/apply-manual-analysis`, { rawText }),
  deleteFbConcept: (id) => req('DELETE', `/api/fb-concepts/${id}`),
  // Kho Chuyển Động Video Mẫu (TikTok / Facebook / MP4 local) — phân tích 100% qua Chrome Extension ChatGPT Helper
  videoMotions: (gender = '') => req('GET', gender ? `/api/video-motions?gender=${encodeURIComponent(gender)}` : '/api/video-motions'),
  importVideoMotions: (body) => req('POST', '/api/video-motions/import', body),
  uploadVideoMotion: (file, gender = 'female', sourceUrl = '', analyzer = 'antigravity') => {
    const f = new FormData();
    f.append('file', file);
    f.append('gender', gender);
    f.append('analyzer', analyzer);
    if (sourceUrl) f.append('sourceUrl', sourceUrl);
    return req('POST', '/api/video-motions/upload', f);
  },
  videoMotionMusePreview: (id) => req('GET', `/api/video-motions/${encodeURIComponent(id)}/muse-preview`),
  reanalyzeVideoMotion: (id) => req('POST', `/api/video-motions/${id}/reanalyze`, {}),
  applyVideoMotionJson: (id, rawText) => req('POST', `/api/video-motions/${id}/manual-json`, { rawText }),
  recutVideoMotionBg: (id, sec) => req('POST', `/api/video-motions/${id}/recut-bg`, { sec }),
  updateVideoMotion: (id, patch) => req('PATCH', `/api/video-motions/${id}`, patch),
  deleteVideoMotion: (id) => req('DELETE', `/api/video-motions/${id}`),
  // AI Dancing Smart Patch (so sánh Gốc vs V2V qua Extension ChatGPT + vá đoạn sai 0 credit + nối mượt 4 lớp)
  getDancePatch: (id) => req('GET', `/api/runs/${id}/dance-patch`),
  analyzeDancePatch: (id, body = {}) => req('POST', `/api/runs/${id}/dance-patch/analyze`, body),
  submitDancePatchResult: (id, rawText) => req('POST', `/api/runs/${id}/dance-patch/result`, { rawText }),
  prepareDancePatch: (id, body) => req('POST', `/api/runs/${id}/dance-patch/prepare`, body),
  stitchDancePatch: (id, body = {}) => req('POST', `/api/runs/${id}/dance-patch/stitch`, body),
  restoreDancePatch: (id, usePatched) => req('POST', `/api/runs/${id}/dance-patch/restore`, { usePatched }),
  analyzeFashionGarment: (body) => req('POST', '/api/fashion/analyze-and-prompt', body),
  // Tự động chọn KOL + Xoay vòng bối cảnh + Gom sản phẩm bán chạy từ Shop Shopee
  lookbookAutoSetup: (workflowId, count = 5) =>
    req('GET', `/api/lookbook/auto-setup?workflowId=${encodeURIComponent(workflowId)}&count=${count}`),
  nextLookbookBackgrounds: (body) => req('POST', '/api/lookbook/backgrounds/next', body),
  resetLookbookBackgrounds: (workflowId, cursor = 0) => req('POST', '/api/lookbook/backgrounds/reset', { workflowId, cursor }),
  prepareShopBatch: (body) => req('POST', '/api/shop-batch/prepare', body),
  clearShopBatchContext: () => req('POST', '/api/shop-batch/clear-context', {}),
  importShopBatchLinks: (body) => req('POST', '/api/shop-batch/import-links', body),
  createShopBatch: (body) => req('POST', '/api/shop-batch/create', body),
  updateShopBatchItem: (batchId, itemId, patch) => req('PATCH', `/api/shop-batch/${batchId}/items/${itemId}`, patch),
  replaceShopBatchItem: (batchId, itemId) => req('POST', `/api/shop-batch/${batchId}/items/${itemId}/replace`),
  deleteShopBatch: (batchId) => req('DELETE', `/api/shop-batch/${batchId}`),
  shopeeHistory: () => req('GET', '/api/shopee/history'),
  deleteShopeeHistoryItem: (itemId) => req('DELETE', `/api/shopee/history/${encodeURIComponent(itemId)}`),

  // Nhạc Suno + Playwright Gemini Web (chạy ngầm, bung cửa sổ khi lỗi)
  geminiWebStatus: () => req('GET', '/api/gemini-web/status'),
  openGeminiWeb: (url) => req('POST', '/api/gemini-web/open', url ? { url } : {}),
  // Playwright ChatGPT Web (profile riêng data/chatgpt-chrome, port 9337)
  chatgptWebStatus: () => req('GET', '/api/chatgpt-web/status'),
  openChatgptWeb: (url) => req('POST', '/api/chatgpt-web/open', url ? { url } : {}),
  closeChatgptWeb: () => req('POST', '/api/chatgpt-web/close', {}),
  // Playwright Muse AI Web (profile riêng data/muse-chrome, port 9338)
  museWebStatus: () => req('GET', '/api/muse-web/status'),
  openMuseWeb: (url) => req('POST', '/api/muse-web/open', url ? { url } : {}),
  closeMuseWeb: () => req('POST', '/api/muse-web/close', {}),
  inspectMuseWeb: () => req('POST', '/api/muse-web/inspect', {}),
  analyzeSunoAudio: (body) => req('POST', '/api/workflows/nhac-suno/analyze-audio', body),
  rebuildSunoPrompt: (body) => req('POST', '/api/workflows/nhac-suno/rebuild-prompt', body),

  // Bộ công cụ chạy tay trên trình duyệt khác
  openJobInputs: (id) => req('POST', `/api/jobs/${id}/open-inputs`, {}),
  importJobFromDownloads: (id) => req('POST', `/api/jobs/${id}/import-downloads`, {}),
  uploadJobResult: (id, file) => {
    const fd = new FormData();
    fd.append('file', file);
    return req('POST', `/api/jobs/${id}/manual-result`, fd);
  },

  // Duyệt & QA từng phân cảnh (Antigravity /qv + Duyệt tay trước khi chạy Part 2)
  qaPending: () => req('GET', '/api/qa/pending'),
  requestPartQa: (runId, partKey, body = {}) => req('POST', `/api/runs/${runId}/qa/${partKey}/request`, body),
  inspectPartQa: (runId, partKey, { step = 0.5, force = false } = {}) =>
    req('GET', `/api/runs/${runId}/qa/${partKey}/inspect?step=${step}${force ? '&force=1' : ''}`),
  retryPartQa: (runId, partKey, body = {}) => req('POST', `/api/runs/${runId}/qa/${partKey}/retry`, body),
  approvePartQa: (runId, partKey, body = {}) => req('POST', `/api/runs/${runId}/qa/${partKey}/approve`, body),
};
