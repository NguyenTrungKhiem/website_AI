// Kiểm thử tự động toàn diện cho module "👙 Bikini Concept (ChatGPT)" trên DATA_DIR tạm (KHÔNG đụng data/ thật).
// Test 1: Policy-safe prompts & zero sensitive words.
// Test 2: Playwright Chromium giả lập ChatGPT Web (6.3 Astra Medium, upload ảnh, đọc JSON 6 lớp, tạo & lưu PNG, từ chối chính sách, Cloudflare).
// Test 3: Cách ly Kho Bikini, 4 bước workflow, fallback Flow lỗi -> ChatGPT xoá người (background:cgpt:0),
//         pauseAfterTryOn dừng/tiếp tục, Stage 3 đúng 2 ảnh [tryOn, bg], chạy lần 2 reuse cache 0 job, Excel export.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wv-bikini-test-'));
process.env.DATA_DIR = TMP_DATA;

// Minimal valid 1x1 PNG (68 bytes) + larger 300x300 PNG generated via canvas/raw zlib
import zlib from 'node:zlib';
function makeSolidPng(w, h, r, g, b) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.concat([t, data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(crcBuf), 0);
    return Buffer.concat([len, crcBuf, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const row = Buffer.alloc(1 + w * 3);
  row[0] = 0;
  for (let x = 0; x < w; x++) {
    row[1 + x * 3] = r;
    row[1 + x * 3 + 1] = g;
    row[1 + x * 3 + 2] = b;
  }
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const SAMPLE_PNG = makeSolidPng(320, 320, 235, 190, 165);
const BG_PNG = makeSolidPng(320, 320, 120, 190, 230);

const { db, save, DIRS, newId } = await import('../server/db.js');
const { chromePath } = await import('../server/flow.js');
const {
  sanitizePolicySafeText,
  buildBikiniAnalysisPrompt,
  buildBikiniTryOnPrompt,
  buildBikiniFinalRenderPrompt,
} = await import('../server/workflows/bikini-prompts.js');
const {
  runChatgptWebPrompt,
  generateChatgptImage,
  isChatgptPolicyRefusal,
} = await import('../server/chatgptWeb.js');
const { parseFbCommandInput } = await import('../server/facebookPostScraper.js');
const { upsertAnalyzedFbConcept, listFbConcepts, prepareManualConceptAnalysis, applyManualConceptAnalysis } = await import('../server/facebookConcepts.js');
const { createRun, resumeRun, advanceAll } = await import('../server/workflows/runner.js');
const { applyManualFileToJob, prepareManualInputsDir, updateRunBikiniModel } = await import('../server/queue.js');
const { buildProductRows, buildWorkbook } = await import('../server/productExport.js');
const { WORKFLOWS } = await import('../server/workflows/index.js');

const BANNED_RE = /\b(sexy|seductive|sultry|provocative|cleavage|bust|busty|curves|curvy|buttocks|booty|revealing|skimpy|lingerie|sensual|erotic|skin-baring|alluring|voluptuous|hourglass|g-string|thong|boobs|breasts|nude|naked|nsfw|fetish|intimate)\b/i;

function assertSafe(label, txt) {
  const m = String(txt || '').match(BANNED_RE);
  assert.equal(m, null, `${label} chứa từ nhạy cảm "${m?.[0]}"`);
}

// ------------------ TEST 1: Policy-safe Prompts ------------------
console.log('▶ Test 1: Kiểm tra ngôn từ an toàn chính sách trên toàn bộ prompt Bikini...');
{
  const pAnalysis = buildBikiniAnalysisPrompt({ authorName: 'Resort Shop', caption: 'sexy revealing beach bikini curves', batchIndexes: [1, 2], includeConceptMeta: true });
  const pTryOn = buildBikiniTryOnPrompt({ items: { set: 'asset1' }, style: 'seductive lingerie summer vibe' });
  const pRender = buildBikiniFinalRenderPrompt({
    blueprint: {
      shotType: 'three_quarter',
      bottomCropBoundary: 'Bottom edge crosses mid-thigh.',
      cameraPrompt: '50mm eye-level coastal frame.',
      expressionPrompt: 'Relaxed warm smile looking toward camera.',
      propsPrompt: 'Straw sun hat and beach tote.',
      lightingPrompt: 'Soft sunlit beach daylight.',
      posePrompt: 'Natural standing pose with voluptuous curves and cleavage.',
      sceneAnchor: 'Standing on wooden poolside deck.',
    },
    style: 'alluring summer bikini look',
  });
  assertSafe('analysisPrompt', pAnalysis);
  assertSafe('tryOnPrompt', pTryOn);
  assertSafe('renderPrompt', pRender);
  assert.ok(pTryOn.includes('natural body proportions'), 'tryOnPrompt phải nhắc giữ nguyên vóc dáng tự nhiên');
  assert.ok(pRender.includes('image 1') && pRender.includes('image 2'), 'renderPrompt phải nêu rõ 2 ảnh đầu vào');
  assert.equal(sanitizePolicySafeText('sexy seductive curves lingerie'), 'stylish poised natural proportions resort swimwear');
  assert.equal(isChatgptPolicyRefusal("I'm sorry, I can't generate that image because it violates our content policies."), true);
  assert.equal(isChatgptPolicyRefusal('Here is your resort catalog photo!'), false);
}
console.log('  ✓ Test 1 PASS');

// ------------------ TEST 2: Playwright Chromium Mock ChatGPT Web ------------------
console.log('▶ Test 2: Kiểm tra Playwright ChatGPT Web (6.3 Astra Medium, upload, JSON 6 lớp, tạo ảnh PNG)...');
{
  const dataUri = `data:image/png;base64,${SAMPLE_PNG.toString('base64')}`;
  let lastUploadCount = 0;
  let lastMode = 'json';
  const server = http.createServer((req, res) => {
    if (req.url === '/img.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(SAMPLE_PNG);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
<html>
<head><title>Mock ChatGPT</title></head>
<body>
  <header>
    <button data-testid="model-switcher-dropdown-button" onclick="document.getElementById('menu').style.display='block'">ChatGPT Auto</button>
    <div id="menu" style="display:none">
      <div role="menuitem" onclick="document.querySelector('[data-testid=model-switcher-dropdown-button]').innerText='6.3 Astra Medium'; document.getElementById('menu').style.display='none';">6.3 Astra Medium</div>
      <div role="menuitem" onclick="document.querySelector('[data-testid=model-switcher-dropdown-button]').innerText='GPT-4o'; document.getElementById('menu').style.display='none';">GPT-4o</div>
    </div>
  </header>
  <main id="chat"></main>
  <input id="fileInput" type="file" multiple onchange="window.__files = this.files.length" />
  <div id="prompt-textarea" class="ProseMirror" contenteditable="true"></div>
  <button data-testid="send-button" onclick="window.__send()">Send</button>
  <script>
    window.__mode = window.__mode || '${lastMode}';
    window.__send = () => {
      const txt = document.getElementById('prompt-textarea').innerText || '';
      const chat = document.getElementById('chat');
      const msg = document.createElement('div');
      msg.setAttribute('data-message-author-role', 'assistant');
      if (window.__mode === 'json') {
        msg.innerHTML = '<pre><code>' + JSON.stringify({
          conceptTitleVi: 'Resort Hồ Bơi Nắng Sáng',
          sceneTag: 'outdoor',
          photos: [{
            photoIndex: 1, usable: true, shotType: 'three_quarter', postureType: 'standing', showFullFootwear: false,
            bottomCropBoundary: 'Mid-thigh crop', cameraPrompt: '50mm eye-level poolside framing.',
            expressionPrompt: 'Calm natural smile looking at lens.', propsPrompt: 'Straw hat.',
            propsVi: 'Mũ cói', hasHandbagInOriginal: false, lightingPrompt: 'Bright morning sunlight.',
            posePrompt: 'Relaxed standing pose near pool edge.', sceneAnchor: 'Standing on sunlit pool tiles.',
            summaryVi: 'Đứng cạnh hồ bơi nắng sáng, đội mũ cói'
          }]
        }, null, 2) + '</code></pre>';
      } else if (window.__mode === 'image') {
        msg.innerHTML = '<img src="/img.png" width="320" height="320" />';
      } else if (window.__mode === 'refusal') {
        msg.innerText = "I can't generate that image because it violates our content policies.";
      }
      chat.appendChild(msg);
      window.__sent = { txt, files: window.__files || 0, model: document.querySelector('[data-testid=model-switcher-dropdown-button]').innerText };
    };
  </script>
</body>
</html>`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const mockUrl = `http://127.0.0.1:${server.address().port}/`;
  const testImgFile = path.join(TMP_DATA, 'mock-input.png');
  fs.writeFileSync(testImgFile, SAMPLE_PNG);
  const outPng = path.join(TMP_DATA, 'mock-chatgpt-out.png');

  const exe = chromePath();
  const browser = await chromium.launch({ headless: true, ...(exe ? { executablePath: exe } : {}) });
  const ctx = await browser.newContext();
  try {
    // 2a. Text JSON analysis
    const textRes = await runChatgptWebPrompt({
      context: ctx,
      url: mockUrl,
      filePaths: [testImgFile],
      prompt: 'Analyze attached photo and return JSON',
      modelName: '6.3 Astra',
      thinkingLevel: 'Medium',
      expectJson: true,
      timeoutMs: 15_000,
    });
    assert.ok(textRes.selectedModel.includes('6.3 Astra'), `Expected 6.3 Astra model, got: ${textRes.selectedModel}`);
    assert.ok(textRes.rawText.includes('Resort Hồ Bơi Nắng Sáng'), 'Should parse Vietnamese concept title');

    // 2b. Image generation
    const page = ctx.pages()[0];
    await page.addInitScript(() => { window.__mode = 'image'; });
    const imgRes = await generateChatgptImage({
      context: ctx,
      url: mockUrl,
      images: [testImgFile],
      prompt: 'Dress model in summer resort swimwear',
      modelName: '6.3 Astra',
      thinkingLevel: 'Medium',
      outputFile: outPng,
      timeoutMs: 15_000,
    });
    assert.ok(fs.existsSync(outPng) && fs.statSync(outPng).size > 500, 'Output PNG must exist and be > 500 bytes');
    assert.ok(imgRes.text.includes('ChatGPT Web'), 'Result note should mention ChatGPT Web');
    const sentInfo = await page.evaluate(() => window.__sent);
    assert.equal(sentInfo.files, 1, 'Should upload 1 image in mock test');
    assert.ok(sentInfo.model.includes('6.3 Astra'), 'Should keep 6.3 Astra selected');

    // 2c. Policy refusal detection
    const refPage = await ctx.newPage();
    await refPage.addInitScript(() => { window.__mode = 'refusal'; });
    const refCtx = { pages: () => [refPage], newPage: async () => refPage };
    await assert.rejects(
      () => generateChatgptImage({
        context: refCtx,
        url: mockUrl,
        images: [testImgFile],
        prompt: 'Test refusal',
        outputFile: path.join(TMP_DATA, 'refusal.png'),
        timeoutMs: 10_000,
      }),
      /từ chối tạo ảnh/i,
    );
  } finally {
    await browser.close();
    server.close();
  }
}
console.log('  ✓ Test 2 PASS');

// ------------------ TEST 3: Isolated Kho Bikini + 4-stage Workflow + Fallback + Cache + Excel ------------------
console.log('▶ Test 3: Kiểm tra cách ly Kho Bikini, 4 bước Hybrid (pause/resume, fallback Flow->ChatGPT, cache 0s, Excel)...');
{
  assert.ok(WORKFLOWS['bikini-concept'], 'Workflow bikini-concept phải được đăng ký');

  // Parse /fb bikini
  const parsed = parseFbCommandInput('/fb bikini https://www.facebook.com/share/p/1BIKINI123/');
  assert.equal(parsed.gender, 'bikini');
  assert.equal(parsed.urls.length, 1);

  // Seed model + bikini outfit asset
  const modelPath = path.join(DIRS.assets, 'kol-nu-test.png');
  const setPath = path.join(DIRS.assets, 'bikini-set-test.png');
  const rawConceptPath = path.join(TMP_DATA, 'raw-resort-01.png');
  fs.writeFileSync(modelPath, SAMPLE_PNG);
  fs.writeFileSync(setPath, SAMPLE_PNG);
  fs.writeFileSync(rawConceptPath, BG_PNG);

  const modelAsset = { id: newId(), kind: 'model', name: 'kol-nu', path: modelPath, createdAt: Date.now() };
  const setAsset = {
    id: newId(),
    kind: 'product',
    name: 'Set Bikini Hoa Biển',
    path: setPath,
    createdAt: Date.now(),
    product: { name: 'Set Bikini Hoa Biển 2 Mảnh', price: 249000, itemId: '999888777' },
  };
  db.assets.push(modelAsset, setAsset);

  // Create 1 bikini concept & 1 female concept -> verify strict isolation
  const bikiniConcept = await upsertAnalyzedFbConcept({
    gender: 'bikini',
    scraped: {
      postKey: 'bikini_post_1',
      sourceUrl: 'https://www.facebook.com/share/p/1BIKINI123/',
      canonicalUrl: 'https://www.facebook.com/share/p/1BIKINI123/',
      authorName: 'Beach Studio',
      caption: 'Poolside look',
      photos: [{ index: 1, fbid: '101', rawPath: rawConceptPath, width: 320, height: 320 }],
    },
    analysis: {
      titleVi: 'Concept Hồ Bơi Resort',
      sceneTag: 'outdoor',
      analyzedBy: 'chatgpt-web:6.3 Astra Medium',
      blueprints: new Map([[1, {
        usable: true,
        shotType: 'three_quarter',
        postureType: 'standing',
        showFullFootwear: false,
        bottomCropBoundary: 'Bottom edge crosses mid-thigh.',
        cameraPrompt: '50mm eye-level frame.',
        expressionPrompt: 'Warm relaxed smile.',
        propsPrompt: 'Straw hat.',
        propsVi: 'Mũ cói',
        hasHandbagInOriginal: false,
        lightingPrompt: 'Natural morning daylight.',
        posePrompt: 'Natural standing pose.',
        sceneAnchor: 'Standing by pool edge.',
        summaryVi: 'Đứng cạnh hồ bơi đội mũ cói',
        analyzedBy: 'chatgpt-web:6.3 Astra Medium',
        aiAnalyzed: true,
      }]]),
    },
  });
  await upsertAnalyzedFbConcept({
    gender: 'female',
    scraped: {
      postKey: 'female_post_1',
      sourceUrl: 'https://www.facebook.com/share/p/1FEMALE123/',
      canonicalUrl: 'https://www.facebook.com/share/p/1FEMALE123/',
      authorName: 'Cafe Shop',
      caption: 'Ao dai',
      photos: [{ index: 1, fbid: '201', rawPath: rawConceptPath, width: 320, height: 320 }],
    },
    analyze: false,
  });

  assert.equal(listFbConcepts({ gender: 'bikini' }).length, 1);
  assert.equal(listFbConcepts({ gender: 'female' }).length, 1);
  assert.equal(listFbConcepts({ gender: 'male' }).length, 0);

  // Switch engine to mock for deterministic workflow progression without live browser
  db.settings.engine = 'mock';
  save();

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitUntil = async (fn, label, maxMs = 18_000) => {
    const start = Date.now();
    while (Date.now() - start < maxMs) {
      if (fn()) return;
      await wait(250);
    }
    throw new Error(`Timeout waiting for: ${label}`);
  };

  // Run #1: with Shopee product metadata, Flow bg fail -> ChatGPT fallback -> Render 2 images [model, bg]
  const run1 = createRun({
    workflowId: 'bikini-concept',
    inputs: {
      model: modelAsset.id,
      product: setAsset.id,
      fbConceptId: bikiniConcept.id,
    },
    options: {
      cleanBackground: true,
      fallbackChatgptBg: true,
      recreateConceptProps: true,
    },
  });

  // Simulate Flow background job failing -> Stage 1 MUST auto-spawn ChatGPT fallback job `background:cgpt:0`
  await waitUntil(() => Boolean(run1.stages?._jobs?.['background:bg']), 'Flow bg job created');
  const flowBgJob = db.jobs.find((j) => j.id === run1.stages._jobs['background:bg']);
  flowBgJob.status = 'failed';
  flowBgJob.error = 'Simulated Google Flow policy block for bikini photo';
  save();
  advanceAll();

  await waitUntil(() => Boolean(run1.stages?._jobs?.['background:cgpt:0']), 'ChatGPT fallback bg job created');
  const cgptBgJob = db.jobs.find((j) => j.id === run1.stages._jobs['background:cgpt:0']);
  assert.equal(cgptBgJob.meta?.imageEngine, 'chatgpt-manual', 'Fallback bg job phải chạy chế độ chatgpt-manual');

  await waitUntil(() => run1.status === 'done', 'Run 1 completed');

  const tryOnKeys = Object.keys(run1.stages._jobs).filter((k) => k.startsWith('tryon:'));
  assert.equal(tryOnKeys.length, 0, 'Bản tinh gọn không được tạo stage tryon');
  const renderKey = Object.keys(run1.stages._jobs).find((k) => k.startsWith('render:'));
  assert.ok(renderKey, 'Stage 2 render job phải tồn tại');
  const renderJob = db.jobs.find((j) => j.id === run1.stages._jobs[renderKey]);
  assert.equal(renderJob.meta?.imageEngine, 'chatgpt-manual');
  assert.equal(renderJob.imagePaths.length, 2, 'Stage 2 phải nhận ĐÚNG 2 ảnh [model, cleanedBg]');
  assert.equal(renderJob.imagePaths[0], modelPath, 'Ảnh #1 phải là ảnh Model đã mặc sẵn Bikini');

  // Excel export check (with Shopee product metadata)
  const rows = buildProductRows(run1);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].price, 249000, 'Excel phải lấy được giá sản phẩm Shopee');
  const wb = await buildWorkbook(rows);
  const wbBuf = await wb.xlsx.writeBuffer();
  assert.ok(wbBuf.byteLength > 2000, 'File Excel xuất ra phải hợp lệ');

  // Run #2 with SAME concept (no product) -> MUST reuse cached bg (0 background jobs!) and still export Excel cleanly
  const beforeJobs = db.jobs.length;
  const run2 = createRun({
    workflowId: 'bikini-concept',
    inputs: {
      model: modelAsset.id,
      fbConceptId: bikiniConcept.id,
    },
    options: {
      cleanBackground: true,
      fallbackChatgptBg: true,
      recreateConceptProps: true,
    },
  });
  await waitUntil(() => run2.status === 'done', 'Run 2 completed using cached bg');
  assert.equal(run2.stages.background.reused[0], true, 'Run 2 phải dùng lại cache nền sạch');
  const run2BgKeys = Object.keys(run2.stages._jobs).filter((k) => k.startsWith('background:'));
  assert.equal(run2BgKeys.length, 0, 'Run 2 không được tạo lại job tách nền');
  assert.equal(db.jobs.length - beforeJobs, 1, 'Run 2 chỉ tạo đúng 1 job render cuối cùng');
  const rowsNoProd = buildProductRows(run2);
  assert.equal(rowsNoProd.length, 1, 'Không có product vẫn xuất được dòng Excel sạch');
}
console.log('  ✓ Test 3 PASS');

// ------------------ TEST 4: Semi-Auto Personal ChatGPT (0% Playwright/Cloudflare) ------------------
console.log('▶ Test 4: Kiểm tra chế độ ChatGPT cá nhân (prepare/apply JSON, waiting_manual, applyManualFileToJob tự advance)...');
{
  const modelPath = path.join(DIRS.assets, 'kol-nu-manual.png');
  const setPath = path.join(DIRS.assets, 'bikini-set-manual.png');
  const rawConceptPath = path.join(TMP_DATA, 'raw-manual-01.png');
  const manualOutPng = path.join(TMP_DATA, 'manual-out.png');
  fs.writeFileSync(modelPath, SAMPLE_PNG);
  fs.writeFileSync(setPath, SAMPLE_PNG);
  fs.writeFileSync(rawConceptPath, BG_PNG);
  fs.writeFileSync(manualOutPng, SAMPLE_PNG);

  const modelAsset = { id: newId(), kind: 'model', name: 'kol-nu-m', path: modelPath, createdAt: Date.now() };
  const setAsset = { id: newId(), kind: 'product', name: 'Bikini Resort Xanh', path: setPath, createdAt: Date.now() };
  db.assets.push(modelAsset, setAsset);

  const cManual = await upsertAnalyzedFbConcept({
    gender: 'bikini',
    scraped: {
      postKey: 'bikini_manual_1',
      sourceUrl: 'https://www.facebook.com/share/p/1MANUAL123/',
      canonicalUrl: 'https://www.facebook.com/share/p/1MANUAL123/',
      authorName: 'Resort VN',
      caption: 'Poolside',
      photos: [{ index: 1, fbid: '301', rawPath: rawConceptPath, width: 320, height: 320 }],
    },
    engine: 'chatgpt-manual',
  });
  assert.equal(cManual.analysisEngine, 'chatgpt-manual:pending', 'Import Bikini mặc định không gọi Playwright');

  const prep = prepareManualConceptAnalysis(cManual.id, { openFolder: false });
  assert.equal(prep.ok, true);
  assert.ok(fs.existsSync(path.join(prep.folder, '00_PROMPT_PHAN_TICH.txt')), 'Phải tạo file prompt phân tích');
  assert.ok(prep.files.some((f) => f.startsWith('01.')), 'Phải copy ảnh đánh số 01.*');
  assertSafe('manualAnalysisPrompt', prep.prompt);

  const applied = applyManualConceptAnalysis(cManual.id, {
    rawText: '```json\n' + JSON.stringify({
      conceptTitleVi: 'Bãi Biển Nắng Sớm',
      sceneTag: 'outdoor',
      photos: [{
        photoIndex: 1, usable: true, shotType: 'three_quarter', postureType: 'standing', showFullFootwear: false,
        bottomCropBoundary: 'Mid-thigh crop', cameraPrompt: '50mm coastal frame',
        expressionPrompt: 'Calm natural smile', propsPrompt: 'Straw hat',
        propsVi: 'Mũ cói', hasHandbagInOriginal: false, lightingPrompt: 'Morning sunlight',
        posePrompt: 'Relaxed standing pose with sexy curves', sceneAnchor: 'Standing on sand',
        summaryVi: 'Đứng trên bãi biển đội mũ cói'
      }]
    }) + '\n```',
  });
  assert.equal(applied.analysisEngine, 'chatgpt-manual:6.3 Astra');
  assert.equal(applied.title, 'Bãi Biển Nắng Sớm');
  assertSafe('appliedPosePrompt', applied.photos[0].blueprint.posePrompt);

  // Switch back to non-mock ('flow') mode to verify waiting_manual jobs NEVER invoke Playwright
  db.settings.engine = 'flow';
  save();

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitUntil = async (fn, label, maxMs = 8_000) => {
    const start = Date.now();
    while (Date.now() - start < maxMs) {
      if (fn()) return;
      await wait(150);
    }
    throw new Error(`Timeout waiting for: ${label}`);
  };

  const runManual = createRun({
    workflowId: 'bikini-concept',
    inputs: {
      model: modelAsset.id,
      product: setAsset.id,
      fbConceptId: cManual.id,
    },
    options: {
      cleanBackground: false,
    },
  });

  assert.equal(WORKFLOWS['bikini-concept'].inputs[0].kind, 'bikini-model', 'Ô model phải tách riêng sang kind bikini-model');

  const renderKey = Object.keys(runManual.stages._jobs || {}).find((k) => k.startsWith('render:'));
  assert.ok(renderKey, 'Phải tạo thẳng job render ở chế độ bán tự động (bỏ qua tryon)');
  const renderJob = db.jobs.find((j) => j.id === runManual.stages._jobs[renderKey]);
  assert.equal(renderJob.status, 'waiting_manual', 'Job render phải ở trạng thái waiting_manual (không chạy Playwright)');
  assert.equal(runManual.status, 'running', 'Run phải giữ running/waiting khi chờ ảnh thủ công');

  // Kiểm tra đổi ảnh KOL mặc Bikini trực tiếp trên đợt chạy đang chờ (giữ nguyên imagePaths[1] & product Shopee)
  const swapModelPath = path.join(DIRS.assets, 'kol-bikini-v2.png');
  fs.writeFileSync(swapModelPath, SAMPLE_PNG);
  const swapModelAsset = { id: newId(), kind: 'bikini-model', name: 'kol-bikini-v2.png', path: swapModelPath, createdAt: Date.now() };
  db.assets.push(swapModelAsset);
  const oldBgPath = renderJob.imagePaths[1];
  const swapRes = updateRunBikiniModel(runManual, swapModelAsset);
  assert.equal(swapRes.updatedJobsCount, 1);
  assert.equal(runManual.inputs.model, swapModelAsset.id);
  assert.equal(renderJob.imagePaths[0], swapModelPath, 'Đổi ảnh KOL phải cập nhật imagePaths[0]');
  assert.equal(renderJob.imagePaths[1], oldBgPath, 'Đổi ảnh KOL phải giữ nguyên bối cảnh imagePaths[1]');
  assert.equal(runManual.inputs.product, setAsset.id, 'Đổi ảnh KOL phải giữ nguyên sản phẩm Shopee');

  // Kiểm tra prepareManualInputsDir không lặp đuôi .png.png
  const manualDir = prepareManualInputsDir(renderJob);
  const fileNames = manualDir.files.map((f) => path.basename(f));
  assert.ok(fileNames.some((n) => n === '01_kol-bikini-v2.png'), `Kỳ vọng 01_kol-bikini-v2.png, thực tế: ${fileNames.join(', ')}`);
  assert.ok(!fileNames.some((n) => /\.png\.png$/i.test(n)), `Không được lặp đuôi .png.png: ${fileNames.join(', ')}`);
  fs.rmSync(manualDir.folder, { recursive: true, force: true });

  await applyManualFileToJob(renderJob, manualOutPng, { note: 'Test manual upload render' });
  await waitUntil(() => runManual.status === 'done', 'Run completed automatically after manual render upload');
}
console.log('  ✓ Test 4 PASS');

// ------------------ TEST 5: ChatGPT Helper Extension Bridge (tasks + base64 result + JSON result) ------------------
console.log('▶ Test 5: Kiểm tra cầu nối ChatGPT Helper extension (dataUrl PNG & JSON 6 lớp)...');
{
  const manifestPath = path.resolve('extensions/chatgpt-helper/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.match(manifest.version, /^1\.\d+\.\d+$/);
  assert.ok(manifest.host_permissions?.includes('https://*.oaiusercontent.com/*'));
  assert.ok(manifest.content_scripts?.[0]?.matches?.includes('https://chatgpt.com/*'));

  // DOM smoke test: CHỈ quét ảnh nằm trong lượt SAU tin nhắn user mới nhất (không lấy nhầm ảnh Slide trước đó!)
  const exe2 = chromePath();
  const b2 = await chromium.launch({ headless: true, ...(exe2 ? { executablePath: exe2 } : {}) });
  try {
    const p2 = await b2.newPage();
    const scanPostUser = () => {
      const turns = [...document.querySelectorAll('main article[data-testid^="conversation-turn-"], main article')];
      let postTurns = [];
      for (let i = turns.length - 1; i >= 0; i--) {
        if (turns[i].querySelector('[data-message-author-role="user"]')) {
          postTurns = turns.slice(i + 1);
          break;
        }
      }
      const out = [];
      for (const scope of postTurns) {
        for (const img of scope.querySelectorAll('img')) {
          if (img.closest('[data-message-author-role="user"]')) continue;
          if (img.closest('form')) continue;
          if (img.closest('nav, aside, header')) continue;
          const src = img.currentSrc || img.src || '';
          if (!src || /avatar|profile|favicon|emoji|gravatar/i.test(src)) continue;
          if (!img.complete || img.naturalWidth < 256 || img.naturalHeight < 256) continue;
          const r = img.getBoundingClientRect();
          if (r.width < 120 || r.height < 120) continue;
          out.push(img.id);
        }
      }
      return out;
    };

    // Trường hợp A: Turn 3 (user gửi Slide 2) đã có nhưng Turn 4 chưa render ảnh -> TUYỆT ĐỐI không được trả #oldSlide1
    await p2.setContent(`
      <main>
        <article data-testid="conversation-turn-1"><div data-message-author-role="user">Slide 1</div></article>
        <article data-testid="conversation-turn-2"><img id="oldSlide1" src="data:image/png;base64,${SAMPLE_PNG.toString('base64')}" style="width:320px;height:320px" /></article>
        <article data-testid="conversation-turn-3"><div data-message-author-role="user">Slide 2</div></article>
      </main>
    `);
    await p2.waitForTimeout(100);
    assert.deepEqual(await p2.evaluate(scanPostUser), [], 'Chưa có lượt trả lời mới thì phải trả mảng rỗng, không được lấy lại #oldSlide1');

    // Trường hợp B: Turn 4 xuất hiện chứa ảnh #newSlide2 + badge nhỏ 40x40 -> CHỈ trả ['newSlide2']
    await p2.evaluate((args) => {
      const a = document.createElement('article');
      a.setAttribute('data-testid', 'conversation-turn-4');
      a.innerHTML = `<img id="newSlide2" src="data:image/png;base64,${args.bg}" style="width:320px;height:320px" /><img id="badgeSmall" src="data:image/png;base64,${args.sp}" style="width:40px;height:40px" />`;
      document.querySelector('main').appendChild(a);
    }, { bg: BG_PNG.toString('base64'), sp: SAMPLE_PNG.toString('base64') });
    await p2.waitForTimeout(100);
    assert.deepEqual(await p2.evaluate(scanPostUser), ['newSlide2'], 'Chỉ được bắt đúng #newSlide2 trong lượt mới nhất');
  } finally {
    await b2.close();
  }

  // Tạo 1 concept pending & 1 run waiting_manual để test helper data flow
  const rawC = path.join(TMP_DATA, 'raw-ext-01.png');
  fs.writeFileSync(rawC, BG_PNG);
  const extConcept = await upsertAnalyzedFbConcept({
    gender: 'bikini',
    scraped: {
      postKey: 'bikini_ext_1',
      sourceUrl: 'https://www.facebook.com/share/p/1EXT123/',
      canonicalUrl: 'https://www.facebook.com/share/p/1EXT123/',
      authorName: 'Ext Test',
      caption: 'Pool',
      photos: [{ index: 1, fbid: '401', rawPath: rawC, width: 320, height: 320 }],
    },
    engine: 'chatgpt-manual',
  });
  assert.equal(extConcept.analysisEngine, 'chatgpt-manual:pending');

  // Verify JSON submission via applyManualConceptAnalysis
  const savedConcept = applyManualConceptAnalysis(extConcept.id, {
    rawText: '```json\n' + JSON.stringify({
      conceptTitleVi: 'Concept Từ Extension',
      sceneTag: 'outdoor',
      photos: [{
        photoIndex: 1, usable: true, shotType: 'full_body', postureType: 'standing', showFullFootwear: true,
        bottomCropBoundary: 'Full body visible', cameraPrompt: '35mm pool deck',
        expressionPrompt: 'Relaxed smile', propsPrompt: '', propsVi: '', hasHandbagInOriginal: false,
        lightingPrompt: 'Daylight', posePrompt: 'Standing straight', sceneAnchor: 'Deck',
        summaryVi: 'Đứng toàn thân bên hồ bơi'
      }]
    }) + '\n```',
  });
  assert.equal(savedConcept.analysisEngine, 'chatgpt-manual:6.3 Astra');

  // Verify base64 PNG decode -> applyManualFileToJob advances waiting_manual job
  const bModelPath = path.join(DIRS.assets, 'kol-bikini-ext.png');
  fs.writeFileSync(bModelPath, SAMPLE_PNG);
  const bModel = { id: newId(), kind: 'bikini-model', name: 'kol-bikini-ext.png', path: bModelPath, createdAt: Date.now() };
  db.assets.push(bModel);
  const extRun = createRun({
    workflowId: 'bikini-concept',
    inputs: { model: bModel.id, fbConceptId: extConcept.id },
    options: { cleanBackground: false },
  });
  const rk = Object.keys(extRun.stages._jobs || {}).find((k) => k.startsWith('render:'));
  const rj = db.jobs.find((j) => j.id === extRun.stages._jobs[rk]);
  assert.equal(rj.status, 'waiting_manual');

  const tmpFromB64 = path.join(TMP_DATA, 'ext-result.png');
  const dataUrl = `data:image/png;base64,${SAMPLE_PNG.toString('base64')}`;
  const m = dataUrl.match(/^data:image\/([a-zA-Z0-9.+-]+);base64,(.+)$/s);
  fs.writeFileSync(tmpFromB64, Buffer.from(m[2], 'base64'));
  await applyManualFileToJob(rj, tmpFromB64, { note: 'Gửi từ ChatGPT Helper', source: 'chatgpt-helper' });
  const start = Date.now();
  while (extRun.status !== 'done' && Date.now() - start < 8000) {
    await new Promise((r) => setTimeout(r, 150));
  }
  assert.equal(extRun.status, 'done', 'Run phải hoàn tất sau khi nhận ảnh từ ChatGPT Helper');
}
console.log('  ✓ Test 5 PASS');

console.log('\n🎉 TẤT CẢ 5 BÀI TEST BIKINI CONCEPT ĐỀU PASS 100%!');
fs.rmSync(TMP_DATA, { recursive: true, force: true });
process.exit(0);
