// Kiểm thử toàn diện hệ thống Kho Concept Facebook (tách biệt Nam & Nữ, phân tích PhotoBlueprint,
// ghép prompt theo cỡ cảnh/góc chụp/tư thế, cache nền sạch tái sử dụng 0 giây, chạy thử engine mock
// cả chế độ 1 bộ đồ chụp trọn N dáng và nhiều bộ đồ, in mã/xuất Excel, và parser lệnh /fb).
// CHẠY AN TOÀN VỚI DATA_DIR TẠM — KHÔNG chạm data/db.json thật hay mở Chrome thật.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-video-fb-concept-test-'));
process.env.DATA_DIR = tempDir;

const { db, DIRS } = await import('../server/db.js');
const { parseFbCommandInput, extractPostKey } = await import('../server/facebookPostScraper.js');
const { buildDynamicRenderPrompt } = await import('../server/workflows/anh-model-schema.js');
const { buildFbConceptRenderPrompt } = await import('../server/workflows/fb-concept-prompts.js');
const { WORKFLOWS } = await import('../server/workflows/index.js');
const {
  upsertAnalyzedFbConcept,
  listFbConcepts,
  updateFbConcept,
  deleteFbConcept,
} = await import('../server/facebookConcepts.js');
const { createRun, viewRun } = await import('../server/workflows/runner.js');
const { buildProductRows, badgePrefsOf, buildWorkbook } = await import('../server/productExport.js');
const { getLookbookAutoSetup } = await import('../server/lookbookAutoSetup.js');
const { chromePath } = await import('../server/flow.js');
const { runGeminiWebPrompt } = await import('../server/geminiWeb.js');
const { analyzeFacebookConceptPhotos } = await import('../server/facebookConceptAnalyzer.js');
const { resolveShopRequestArgs, createShopBatchFromItems, buildShopBestSellersUrl } = await import('../server/shopeeShopCrawler.js');

const TINY_PNG_BUF = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function makeFakeAsset(kind, filename, extra = {}) {
  const p = path.join(DIRS.assets, filename);
  fs.writeFileSync(p, TINY_PNG_BUF);
  const a = {
    id: `ast_${filename.replace(/[^a-z0-9]/gi, '')}`,
    kind,
    name: filename,
    path: p,
    createdAt: Date.now(),
    ...extra,
  };
  db.assets.push(a);
  return a;
}

async function waitRunSettled(runId, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const r = db.runs.find((x) => x.id === runId);
    if (r && (r.status === 'done' || r.status === 'failed' || r.status === 'cancelled')) return r;
    await new Promise((res) => setTimeout(res, 150));
  }
  const r = db.runs.find((x) => x.id === runId);
  throw new Error(`Run ${runId} timeout (status=${r?.status}, stage=${r?.stage}, error=${r?.error})`);
}

try {
  db.settings.engine = 'mock';

  // 1. Kiểm tra parseFbCommandInput
  const cmdNam = parseFbCommandInput('/fb nam https://m.facebook.com/share/p/1D7VVBJTgr/ https://www.facebook.com/share/p/1D7VVBJTgr/');
  assert.equal(cmdNam.gender, 'male');
  assert.equal(cmdNam.urls.length, 1);
  assert.equal(cmdNam.urls[0], 'https://www.facebook.com/share/p/1D7VVBJTgr/');

  const cmdNu = parseFbCommandInput('/fb nữ https://www.facebook.com/a/posts/pfbid01\nhttps://web.facebook.com/b/posts/pfbid02');
  assert.equal(cmdNu.gender, 'female');
  assert.equal(cmdNu.urls.length, 2);
  assert.equal(cmdNu.urls[1], 'https://www.facebook.com/b/posts/pfbid02');

  const cmdDefault = parseFbCommandInput('https://www.facebook.com/share/p/abc123/', 'female');
  assert.equal(cmdDefault.gender, 'female');
  assert.equal(cmdDefault.urls.length, 1);

  // 1b. Kiểm tra extractPostKey không bao giờ trả về 'fb_post' cho trang chủ / trang cá nhân và phân biệt đúng từng bài
  assert.equal(extractPostKey('https://www.facebook.com/'), '');
  assert.equal(extractPostKey('https://www.facebook.com/nhi.2808'), '');
  assert.equal(extractPostKey('https://www.facebook.com/nhi.2808/posts/pfbid0Z9ZTtQVfuT4iRwZJ96'), 'pfbid0Z9ZTtQVfuT4iRwZJ96');
  assert.equal(extractPostKey('https://www.facebook.com/share/p/18qtnYJnzt/'), 'share_18qtnYJnzt');
  assert.equal(extractPostKey('https://www.facebook.com/share/p/1J6PLR88eX/'), 'share_1J6PLR88eX');

  // 2. Kiểm tra tách biệt tuyệt đối giữa Ảnh model mặc đồ (full-body) và Sao chép Concept FB (6 lớp: crop đáy, biểu cảm ghi đè, đạo cụ/phụ kiện)
  const regularFullPrompt = buildDynamicRenderPrompt({
    gender: 'female',
    items: { dress: 'd1' },
    autoBag: true,
    outfitIndex: 0,
  });
  assert.ok(regularFullPrompt.includes('Photorealistic full-body fashion photo'));
  assert.ok(regularFullPrompt.includes('wear ONLY this exact dress from top to hem'));

  const promptMidThighFemale = buildFbConceptRenderPrompt({
    gender: 'female',
    items: { dress: 'd1' },
    blueprint: {
      shotType: 'three_quarter',
      postureType: 'standing',
      showFullFootwear: false,
      bottomCropBoundary: 'Mid-thigh cutoff — knees, lower dress hem, shins, and feet MUST be 100% outside below frame',
      expressionPrompt: 'Lips softly relaxed and parted ~2mm with zero smile, dreamy gaze angled off-camera left.',
      propsPrompt: 'Wearing a small white floral hair clip on right temple and holding an ivory silk round fan in right hand.',
      propsVi: 'Kẹp hoa trắng & quạt tròn lụa',
      hasHandbagInOriginal: false,
      posePrompt: 'Standing turned 40 degrees toward camera-right.',
      cameraPrompt: 'Chest-high 50mm close foreground shot, top of head at Y~8% aligned with 2nd pillar character.',
      sceneAnchor: 'Standing in the close foreground ~1.3m from camera.',
    },
    recreateConceptProps: true,
    autoBag: false,
  });
  assert.ok(!promptMidThighFemale.includes('from top to hem'), 'Concept FB cắt đùi tuyệt đối KHÔNG được chứa lệnh ép vẽ hết tới gấu váy');
  assert.ok(!promptMidThighFemale.includes('Photorealistic full-body fashion photo'), 'Concept FB không được dùng header full-body của Ảnh model mặc đồ');
  assert.ok(promptMidThighFemale.includes('STRICT CAMERA CROP & FOREGROUND SCALE LOCK (THREE_ARTER'.replace('THREE_ARTER', 'THREE_QUARTER')));
  assert.ok(promptMidThighFemale.includes('Mid-thigh cutoff'));
  assert.ok(promptMidThighFemale.includes('OVERRIDE IMAGE 1 DEFAULT EXPRESSION'));
  assert.ok(promptMidThighFemale.includes('Lips softly relaxed and parted ~2mm with zero smile'));
  assert.ok(promptMidThighFemale.includes('CONCEPT PROPS & STYLING ACCESSORIES (REQUIRED)'));
  assert.ok(promptMidThighFemale.includes('ivory silk round fan'));

  // Khi người dùng tự nạp ảnh túi xách sản phẩm của shop -> ưu tiên giữ đúng túi sản phẩm đó + vẫn giữ phụ kiện không xung đột (kẹp hoa)
  const promptWithShopBag = buildFbConceptRenderPrompt({
    gender: 'female',
    items: { dress: 'd1', bag: 'bag1' },
    blueprint: {
      shotType: 'waist_up',
      postureType: 'sitting',
      showFullFootwear: false,
      propsPrompt: 'Small white floral hair clip above right ear.',
      hasHandbagInOriginal: false,
      posePrompt: 'Seated angled 20 degrees left, elbow on marble table.',
      cameraPrompt: 'Eye-level medium waist-up 50mm shot.',
      sceneAnchor: 'Seated on the rattan cafe chair on the right.',
    },
    recreateConceptProps: true,
    autoBag: false,
  });
  assert.ok(promptWithShopBag.includes('PROPS & HANDBAG (PRODUCT PRIORITY)'));
  assert.ok(promptWithShopBag.includes('ADDITIONAL CONCEPT STYLING PROPS'));
  assert.ok(!promptWithShopBag.includes('FOOTWEAR (AI-STYLED)'));

  const promptFullMale = buildFbConceptRenderPrompt({
    gender: 'male',
    items: { top: 't1', bottom: 'b1' },
    blueprint: {
      shotType: 'full_body',
      postureType: 'standing',
      showFullFootwear: true,
      expressionPrompt: 'Calm stoic gaze straight into camera with relaxed closed lips.',
      propsPrompt: 'Holding a retro silver film camera in right hand at chest height.',
      posePrompt: 'Confident upright stance with left hand in pocket.',
      cameraPrompt: 'Low-angle full-body street shot.',
      sceneAnchor: 'Standing centered on the stone pavement.',
    },
    recreateConceptProps: true,
    autoBag: false,
  });
  assert.ok(promptFullMale.includes('FOOTWEAR (AI-STYLED)'));
  assert.ok(promptFullMale.includes('retro silver film camera'));
  assert.ok(promptFullMale.includes('zero feminine purse'));
  assert.ok(promptFullMale.includes('Do NOT slim, bulk up'));

  // 3. Tạo 2 Kho Concept tách biệt (Nữ: 4 ảnh trong đó 1 ảnh unusable; Nam: 3 ảnh)
  const rawDirNu = path.join(DIRS.tmp, 'seed-nu');
  const rawDirNam = path.join(DIRS.tmp, 'seed-nam');
  fs.mkdirSync(rawDirNu, { recursive: true });
  fs.mkdirSync(rawDirNam, { recursive: true });
  const mkRaw = (dir, n) => Array.from({ length: n }, (_, i) => {
    const f = path.join(dir, `${String(i + 1).padStart(2, '0')}.jpg`);
    fs.writeFileSync(f, TINY_PNG_BUF);
    return { index: i + 1, fbid: `fb_${i + 1}`, rawPath: f, width: 1080, height: 1920, sourceUrl: `https://example.com/${i + 1}.jpg` };
  });

  const nuConcept = await upsertAnalyzedFbConcept({
    gender: 'female',
    scraped: {
      postKey: 'pfbidNuTest01',
      sourceUrl: 'https://www.facebook.com/share/p/1D7VVBJTgr/',
      canonicalUrl: 'https://www.facebook.com/nhi/posts/pfbidNuTest01',
      authorName: 'Yến Nhi',
      caption: 'Cafe cuối tuần',
      photos: mkRaw(rawDirNu, 4),
    },
    analysis: {
      titleVi: 'Cafe sân vườn nắng chiều – Yến Nhi',
      sceneTag: 'cafe',
      blueprints: new Map([
        [1, { usable: true, shotType: 'full_body', postureType: 'standing', showFullFootwear: true, summaryVi: 'Toàn thân đứng trước quán' }],
        [2, { usable: false, skipReason: 'Ảnh ly trà sữa không có người mẫu', shotType: 'close_up', postureType: 'standing', showFullFootwear: false, summaryVi: 'Ảnh đồ uống' }],
        [3, { usable: true, shotType: 'three_quarter', postureType: 'sitting', showFullFootwear: false, sceneAnchor: 'Ngồi ghế mây bên phải', summaryVi: 'Ngồi ghế cafe góc 3/4' }],
        [4, { usable: true, shotType: 'waist_up', postureType: 'leaning', showFullFootwear: false, summaryVi: 'Bán thân tựa lan can' }],
      ]),
    },
  });

  const namConcept = await upsertAnalyzedFbConcept({
    gender: 'male',
    scraped: {
      postKey: 'pfbidNamTest01',
      sourceUrl: 'https://www.facebook.com/share/p/NamTest01/',
      canonicalUrl: 'https://www.facebook.com/kocnam/posts/pfbidNamTest01',
      authorName: 'Minh Khôi',
      caption: 'Outfit dạo phố',
      photos: mkRaw(rawDirNam, 3),
    },
    analysis: {
      titleVi: 'Phố đi bộ tối giản – Minh Khôi',
      sceneTag: 'street',
      blueprints: new Map([
        [1, { usable: true, shotType: 'full_body', postureType: 'walking', showFullFootwear: true, summaryVi: 'Bước đi toàn thân' }],
        [2, { usable: true, shotType: 'three_quarter', postureType: 'leaning', showFullFootwear: false, summaryVi: 'Tựa cột góc 3/4' }],
        [3, { usable: true, shotType: 'full_body', postureType: 'standing', showFullFootwear: true, summaryVi: 'Đứng đút túi quần' }],
      ]),
    },
  });

  assert.equal(nuConcept.selectedCount, 4, 'Mặc định giữ và chọn trọn bộ 100% (4/4) ảnh đã tải của bài viết');
  assert.equal(nuConcept.photos[1].blueprint.usable, false, 'Vẫn giữ nhãn gợi ý usable=false để hiển thị cảnh báo trong modal');
  assert.equal(listFbConcepts({ gender: 'female' }).length, 1);
  assert.equal(listFbConcepts({ gender: 'male' }).length, 1);
  assert.equal(listFbConcepts({ gender: 'female' })[0].id, nuConcept.id);
  assert.equal(listFbConcepts({ gender: 'male' })[0].id, namConcept.id);

  // Tắt tạm ảnh #2 (usable=false) rồi #4 và bật lại qua updateFbConcept
  const toggledUsable = updateFbConcept(nuConcept.id, {
    photos: [{ id: nuConcept.photos[1].id, selected: false }],
  });
  assert.equal(toggledUsable.selectedCount, 3);
  const toggled = updateFbConcept(nuConcept.id, {
    photos: [{ id: nuConcept.photos[3].id, selected: false }],
  });
  assert.equal(toggled.selectedCount, 2);
  const restored = updateFbConcept(nuConcept.id, {
    photos: [{ id: nuConcept.photos[3].id, selected: true }],
  });
  assert.equal(restored.selectedCount, 3);

  // 4. Chuẩn bị Model & Trang phục + kiểm tra tách biệt auto-setup Nữ/Nam
  const kolNu = makeFakeAsset('model', 'kol-nu.jpg');
  const kolNam = makeFakeAsset('model', 'kol-nam.jpg');
  const dressNu = makeFakeAsset('product', 'vay-lua-do.jpg', {
    product: { title: 'Váy Lụa Đỏ Dự Tiệc', price: 420000, shopId: '111', itemId: '222', commission: 42000 },
  });
  const topNam = makeFakeAsset('product', 'so-mi-nam.jpg', {
    product: { title: 'Áo Sơ Mi Nam Linen', price: 290000, shopId: '333', itemId: '444' },
  });
  const pantsNam = makeFakeAsset('product', 'quan-tay-nam.jpg', {
    product: { title: 'Quần Tây Nam Ống Suông', price: 350000, shopId: '333', itemId: '555' },
  });

  const setupNu = getLookbookAutoSetup('fb-concept-nu', 3);
  const setupNam = getLookbookAutoSetup('fb-concept-nam', 3);
  assert.equal(setupNu.kol.assetId, kolNu.id);
  assert.equal(setupNam.kol.assetId, kolNam.id);

  // Kiểm tra chặn nhầm kho giới tính (không cho chạy Concept Nam trong quy trình Nữ)
  assert.throws(() => {
    createRun({
      workflowId: 'fb-concept-nu',
      inputs: {
        model: kolNu.id,
        fbConceptId: namConcept.id,
        modelOutfits: [{ id: 'o1', items: { dress: dressNu.id } }],
      },
    });
  }, /Kho Nam/);

  // 5. Chạy thử quy trình Nữ (Chế độ 1 bộ đồ chụp trọn 3 dáng đã chọn của Concept FB)
  assert.ok(WORKFLOWS['fb-concept-nu'] && WORKFLOWS['fb-concept-nam']);
  const runNu1 = createRun({
    workflowId: 'fb-concept-nu',
    inputs: {
      model: kolNu.id,
      fbConceptId: nuConcept.id,
      fbOutfitMode: 'single',
      modelOutfits: [{ id: 'o1', items: { dress: dressNu.id } }],
    },
    options: { outfitMode: 'single', cleanBackground: true, autoBag: true },
  });
  const doneNu1 = await waitRunSettled(runNu1.id);
  assert.equal(doneNu1.status, 'done');
  const viewNu1 = viewRun(doneNu1);
  assert.equal(viewNu1.outputs.length, 3, 'Chế độ 1 bộ đồ phải sinh đúng 3 ảnh ứng với 3 dáng được chọn');
  assert.equal(doneNu1.stages.background.reused.filter(Boolean).length, 0);

  // Xác nhận nền sạch đã được cache ngược vào Kho Concept Nữ
  const afterNuConcept = listFbConcepts({ gender: 'female' })[0];
  assert.equal(afterNuConcept.usedCount, 1);
  assert.equal(afterNuConcept.allCleaned, true, 'Sau lần chạy đầu, toàn bộ ảnh đã chọn phải có sẵn nền sạch cache');

  // Chạy lần 2 cùng Concept Nữ với bộ đồ mới -> phải dùng lại 3/3 nền sạch (0 giây chờ xoá nền)
  const runNu2 = createRun({
    workflowId: 'fb-concept-nu',
    inputs: {
      model: kolNu.id,
      fbConceptId: nuConcept.id,
      fbOutfitMode: 'single',
      modelOutfits: [{ id: 'o1', items: { dress: dressNu.id } }],
    },
    options: { outfitMode: 'single', cleanBackground: true },
  });
  const doneNu2 = await waitRunSettled(runNu2.id);
  assert.equal(doneNu2.status, 'done');
  assert.equal(doneNu2.stages.background.reused.filter(Boolean).length, 3, 'Lần chạy thứ 2 phải tái sử dụng 100% nền sạch cache');

  // 6. Chạy thử quy trình Nam (Chế độ Nhiều bộ đồ ghép lần lượt vào 3 dáng Concept Nam)
  const runNam = createRun({
    workflowId: 'fb-concept-nam',
    inputs: {
      model: kolNam.id,
      fbConceptId: namConcept.id,
      fbOutfitMode: 'multi',
      modelOutfits: [
        { id: 'm1', items: { top: topNam.id } },
        { id: 'm2', items: { top: topNam.id, bottom: pantsNam.id } },
      ],
    },
    options: { outfitMode: 'multi', cleanBackground: true },
  });
  const doneNam = await waitRunSettled(runNam.id);
  assert.equal(doneNam.status, 'done');
  assert.equal(viewRun(doneNam).outputs.length, 3, 'Concept Nam 3 ảnh phải render đủ 3 slide');

  // 7. Kiểm tra xuất Excel / Badge prefs tách biệt Nữ vs Nam
  const prefsNu = badgePrefsOf(doneNu1);
  const prefsNam = badgePrefsOf(doneNam);
  assert.equal(prefsNu.style, 'laurel_script');
  assert.equal(prefsNam.style, 'modern_male');

  const rowsNu = buildProductRows(doneNu1);
  const rowsNam = buildProductRows(doneNam);
  assert.equal(rowsNu.length, 3);
  assert.ok(rowsNam.length >= 4);
  const wbNu = await buildWorkbook(rowsNu, { baseUrl: 'http://127.0.0.1:3001' });
  const wbNam = await buildWorkbook(rowsNam, { baseUrl: 'http://127.0.0.1:3001' });
  assert.ok(wbNu.worksheets.length >= 1 && wbNam.worksheets.length >= 1);

  // 8. Xoá Concept sạch sẽ
  deleteFbConcept(nuConcept.id);
  assert.equal(listFbConcepts({ gender: 'female' }).length, 0);
  assert.equal(listFbConcepts({ gender: 'male' }).length, 1);

  // 9. Kiểm thử Playwright Gemini Web (Multi-Image Upload + chọn Model Neon / Tư duy Cao + 4 lớp PhotoBlueprint)
  const exe = chromePath();
  assert.ok(exe, 'Phải tìm thấy Chrome/Edge trên máy để chạy test Playwright Gemini Web');
  const mockHtml = `<!DOCTYPE html><html><body>
    <input-area-v2>
      <button class="input-area-switch" id="modeBtn">Gemini Nhanh</button>
      <button id="uploadBtn" aria-label="Tải tệp lên" type="button">+</button>
      <input id="fileInput" type="file" multiple accept="image/*" style="display:none" />
      <div id="previews"></div>
      <rich-textarea><div contenteditable="true" role="textbox" style="min-height:30px;border:1px solid #ccc"></div></rich-textarea>
      <button aria-label="Send message" class="send-button" type="button">Send</button>
    </input-area-v2>
    <div id="responses"></div>
    <script>
      window.__uploadedFiles = [];
      window.__pickedModel = '';
      window.__pickedThinking = '';
      const modeBtn = document.getElementById('modeBtn');
      const fileInput = document.getElementById('fileInput');
      document.getElementById('uploadBtn').onclick = () => fileInput.click();
      fileInput.onchange = () => {
        const prev = document.getElementById('previews');
        prev.innerHTML = '';
        window.__uploadedFiles = [...fileInput.files].map((f) => f.name);
        for (const f of fileInput.files) {
          const card = document.createElement('div');
          card.className = 'attachment-preview';
          card.textContent = f.name;
          const img = document.createElement('img');
          img.src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
          card.appendChild(img);
          prev.appendChild(card);
        }
      };
      modeBtn.onclick = () => {
        let ov = document.querySelector('.cdk-overlay-container');
        if (!ov) {
          ov = document.createElement('div');
          ov.className = 'cdk-overlay-container';
          document.body.appendChild(ov);
        }
        ov.innerHTML = \`
          <div role="menu">
            <button role="menuitem">Nhanh</button>
            <button role="menuitem">Gemini 4 Neon</button>
            <button role="menuitemradio">Thấp</button>
            <button role="menuitemradio">Trung bình</button>
            <button role="menuitemradio">Cao</button>
          </div>
        \`;
        ov.querySelectorAll('[role="menuitem"]').forEach((b) => {
          b.onclick = () => { window.__pickedModel = b.innerText.trim(); modeBtn.innerText = window.__pickedModel; };
        });
        ov.querySelectorAll('[role="menuitemradio"]').forEach((b) => {
          b.onclick = () => { window.__pickedThinking = b.innerText.trim(); };
        });
      };
      document.querySelector('.send-button').onclick = () => {
        const mr = document.createElement('model-response');
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        code.textContent = JSON.stringify({
          conceptTitleVi: 'Quán cafe nắng sớm phong cách Neon',
          sceneTag: 'cafe',
          photos: [
            {
              photoIndex: 1,
              usable: true,
              shotType: 'full_body',
              postureType: 'standing',
              showFullFootwear: true,
              bottomCropBoundary: 'Full body with shoes and ~5% stone margin visible at bottom edge',
              cameraPrompt: 'Slightly low-angle 35mm full-body framing from hip elevation, subject centered vertically with 10% headroom and full shoes cleanly inside bottom margin.',
              expressionPrompt: 'Soft serene closed-lip smile with warm relaxed gaze directly toward the camera lens.',
              propsPrompt: 'White pleated folding fan held gracefully in right hand at waist height.',
              propsVi: 'Quạt xếp trắng cầm tay phải',
              hasHandbagInOriginal: false,
              lightingPrompt: 'Soft 45-degree warm morning window key light from camera-left paired with subtle skylight fill on the right side, producing gentle warm skin highlights and soft contact shadows.',
              posePrompt: 'Weight balanced on right leg, left knee relaxed slightly forward, torso turned 15 degrees right, chin level looking softly at lens, left arm relaxed beside waist and right fingers gripping folded fan handle.',
              sceneAnchor: 'Standing centered on dark wooden floorboards beside a cafe arch, casting a soft diagonal shadow toward the rear right wall.',
              summaryVi: 'Toàn thân góc 35mm hơi thấp · Cầm quạt xếp trắng trước cửa vòm quán cafe'
            },
            {
              photoIndex: 2,
              usable: true,
              shotType: 'three_quarter',
              postureType: 'sitting',
              showFullFootwear: false,
              bottomCropBoundary: 'Lower-thigh / upper-calf cutoff below chair seat — feet cropped out below bottom edge',
              cameraPrompt: 'Eye-level 50mm three-quarter portrait framing cropped cleanly just below chair seat, warm shallow depth of field melting background foliage.',
              expressionPrompt: 'Subtle dreamy neutral expression with lips barely parted and gaze angled ~20 degrees off-camera right.',
              propsPrompt: '',
              propsVi: '',
              hasHandbagInOriginal: false,
              lightingPrompt: 'Diffused golden daylight backlighting creating soft hair rim glow with neutral creamy bounce fill across front plane.',
              posePrompt: 'Seated slightly angled on the front edge of the chair, torso upright with relaxed shoulders, left elbow bent resting lightly near tabletop height, right hand resting gracefully on lap.',
              sceneAnchor: 'Seated naturally on the woven rattan cafe chair at center-left with soft underside chair shadows.',
              summaryVi: 'Góc 3/4 ngang mắt · Ngồi ghế mây tay tựa bàn nhẹ nhàng'
            }
          ]
        }, null, 2);
        pre.appendChild(code);
        mr.appendChild(pre);
        const act = document.createElement('message-actions');
        const cp = document.createElement('button');
        cp.setAttribute('aria-label', 'Copy');
        cp.textContent = 'Copy';
        act.appendChild(cp);
        mr.appendChild(act);
        document.getElementById('responses').appendChild(mr);
      };
    </script>
  </body></html>`;

  const mockSrv = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(mockHtml);
  });
  await new Promise((r) => mockSrv.listen(0, '127.0.0.1', r));
  const mockUrl = `http://127.0.0.1:${mockSrv.address().port}/`;
  const neonDir = path.join(DIRS.tmp, 'seed-neon');
  fs.mkdirSync(neonDir, { recursive: true });
  const neonPhotos = mkRaw(neonDir, 2);
  const neonBrowser = await chromium.launch({ executablePath: exe, headless: true });
  let neonState = null;
  try {
    const neonCtx = await neonBrowser.newContext();
    await neonCtx.newPage();
    const aiRes = await analyzeFacebookConceptPhotos({
      photos: neonPhotos,
      authorName: 'Test Neon Author',
      caption: 'Test deep Neon analysis',
      engine: 'gemini-web',
      modelName: 'Neon',
      thinkingLevel: 'Cao',
      geminiWebUrl: mockUrl,
      runWeb: (opts) => runGeminiWebPrompt({ ...opts, context: neonCtx, showOnError: false }),
    });
    const pg = neonCtx.pages()[0];
    neonState = await pg.evaluate(() => ({
      uploadedFiles: window.__uploadedFiles,
      pickedModel: window.__pickedModel,
      pickedThinking: window.__pickedThinking,
    }));

    assert.equal(neonState.uploadedFiles.length, 2, 'Phải upload nhiều ảnh (2 ảnh) trong 1 lần gửi lên Gemini Web');
    assert.ok(/neon/i.test(neonState.pickedModel), `Phải chọn đúng model Neon (got ${neonState.pickedModel})`);
    assert.equal(neonState.pickedThinking, 'Cao', 'Phải chọn đúng mức tư duy Cao');
    assert.equal(aiRes.titleVi, 'Quán cafe nắng sớm phong cách Neon');
    assert.equal(aiRes.sceneTag, 'cafe');
    const bp1 = aiRes.blueprints.get(1);
    const bp2 = aiRes.blueprints.get(2);
    assert.ok(bp1?.lightingPrompt?.includes('Soft 45-degree warm morning window'), 'Phải giữ nguyên lớp lightingPrompt từ Model Neon');
    assert.ok(bp1?.expressionPrompt?.includes('Soft serene closed-lip smile'), 'Phải giữ nguyên lớp expressionPrompt từ Model Neon');
    assert.ok(bp1?.propsPrompt?.includes('White pleated folding fan'), 'Phải giữ nguyên lớp propsPrompt đạo cụ từ Model Neon');
    assert.equal(bp1?.propsVi, 'Quạt xếp trắng cầm tay phải');
    assert.ok(bp2?.posePrompt?.includes('left elbow bent'), 'Phải giữ nguyên lớp posePrompt giải phẫu chi tiết');
    assert.ok(bp1?.analyzedBy?.toLowerCase().includes('neon'));

    const neonRenderPrompt = buildFbConceptRenderPrompt({ gender: 'female', items: { dress: dressNu.id }, blueprint: bp1 });
    assert.ok(neonRenderPrompt.includes('LIGHTING & COLOR HARMONY: Soft 45-degree warm morning window'));
    assert.ok(neonRenderPrompt.includes('White pleated folding fan'));
  } finally {
    await neonBrowser.close().catch(() => {});
    await new Promise((r) => mockSrv.close(r));
  }

  // 10. Kiểm thử tích hợp ShopBatchPanel cho fb-concept-nu & fb-concept-nam (tách biệt giới tính, chống trùng ID, không đụng xoay bối cảnh)
  makeFakeAsset('background', 'bg-regular-1.jpg');
  const prevCursor = db.lookbookCursor?.['anh-model'] || 0;

  const prepNu = buildShopBestSellersUrl({ command: '/shop https://shopee.vn/shop/998877 /vay 1', gender: 'female', workflowId: 'fb-concept-nu' });
  const prepNam = buildShopBestSellersUrl({ command: '/shop https://shopee.vn/shop/998877 /ao-so-mi 3', gender: 'male', workflowId: 'fb-concept-nam' });
  assert.equal(prepNu.workflowId, 'fb-concept-nu');
  assert.equal(prepNam.workflowId, 'fb-concept-nam');
  assert.equal(prepNu.count, 1);
  assert.equal(prepNam.count, 3);

  const batchNu = createShopBatchFromItems({
    items: [
      { itemId: '900111222', shopId: '998877', title: 'Váy lụa test Concept Nữ', price: 320000, sold: 1500, images: ['https://down-vn.img.susercontent.com/file/test1'] },
    ],
    gender: 'female',
    workflowId: 'fb-concept-nu',
    count: 1,
    source: 'chrome_extension_manual',
  });
  assert.equal(batchNu.ok, true);
  assert.equal(batchNu.batch.workflowId, 'fb-concept-nu');
  assert.equal(batchNu.batch.gender, 'female');
  assert.equal(batchNu.batch.backgroundIds.length, 0, 'Lô Shopee trong Concept FB không được lấy hay làm lệch bối cảnh thường');

  const dupNu = createShopBatchFromItems({
    items: [
      { itemId: '900111222', shopId: '998877', title: 'Trùng ID', sold: 999 },
    ],
    gender: 'female',
    workflowId: 'fb-concept-nu',
  });
  assert.equal(dupNu.ok, false);
  assert.equal(dupNu.skippedDuplicateCount, 1);

  const batchNam = createShopBatchFromItems({
    items: [
      { itemId: '900333444', shopId: '998877', title: 'Áo sơ mi nam test Concept', price: 250000, sold: 800, images: ['https://down-vn.img.susercontent.com/file/test2'] },
    ],
    gender: 'male',
    workflowId: 'fb-concept-nam',
    count: 1,
    source: 'chrome_extension_manual',
  });
  assert.equal(batchNam.ok, true);
  assert.equal(batchNam.batch.workflowId, 'fb-concept-nam');
  assert.equal(batchNam.batch.gender, 'male');
  assert.equal(batchNam.batch.backgroundIds.length, 0);
  assert.equal(db.lookbookCursor?.['anh-model'] || 0, prevCursor);

  console.log('✅ ALL FB CONCEPT CLONER TESTS PASSED (Playwright Gemini Neon 4-Layer, Shopee Female/Male Integration, Strict Isolation, Caching, Mock Runs, Export)');
} finally {
  // Chờ timer save() debounce 100ms của db.js ghi xong trước khi xoá tempDir
  await new Promise((r) => setTimeout(r, 250));
  fs.rmSync(tempDir, { recursive: true, force: true });
}
process.exit(0);
