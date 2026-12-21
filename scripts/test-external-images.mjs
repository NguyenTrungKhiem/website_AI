import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import ExcelJS from 'exceljs';

const BASE = 'http://127.0.0.1:3001';
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-extimg-test-'));

function makeTestPng(filename, color) {
  const full = path.join(tmpDir, filename);
  const r = spawnSync(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=256x384`, '-frames:v', '1', full]);
  assert.equal(r.status, 0, 'failed generating png ' + filename);
  return full;
}

const createdRunIds = [];
const createdExportFolders = [];

try {
  const p1 = makeTestPng('chatgpt-vay-1.png', '0x446655');
  const p2 = makeTestPng('chatgpt-vay-2.png', '0x885544');
  const p3 = makeTestPng('chatgpt-vay-3.png', '0x334477');

  // 1. Tạo bộ ảnh ngoài (Nữ) bằng multipart upload -> không qua Google Flow
  const form = new FormData();
  form.append('gender', 'female');
  form.append('name', 'Test Bo Anh ChatGPT Nu');
  form.append('defaultNoCode', '1');
  form.append('files', new Blob([fs.readFileSync(p1)], { type: 'image/png' }), 'chatgpt-vay-1.png');
  form.append('files', new Blob([fs.readFileSync(p2)], { type: 'image/png' }), 'chatgpt-vay-2.png');

  const createRes = await fetch(`${BASE}/api/workflows/external-images/create`, { method: 'POST', body: form });
  assert.equal(createRes.status, 200, 'Create external-images run should return 200');
  const created = await createRes.json();
  assert.equal(created.ok, true);
  assert.equal(created.count, 2);
  assert.equal(created.run.workflow, 'anh-ngoai-nu');
  assert.equal(created.run.status, 'done');
  createdRunIds.push(created.runId);
  if (created.run.exportFolder?.path) createdExportFolders.push(created.run.exportFolder.path);
  console.log(`PASS [1] Created anh-ngoai-nu run ${created.runId} with 2 external PNGs`);

  // 2. Kiểm tra thư mục export-slides đã tự đồng bộ 2 ảnh .jpg
  assert.ok(created.run.exportFolder?.path && fs.existsSync(created.run.exportFolder.path), 'Export folder must exist immediately');
  const exportedFiles = fs.readdirSync(created.run.exportFolder.path).filter((f) => f.endsWith('.jpg'));
  assert.equal(exportedFiles.length, 2, 'Export folder should contain 2 .jpg slides');
  console.log(`PASS [2] Export folder auto-synced: ${exportedFiles.join(', ')}`);

  // 3. Mở bảng Mã & sản phẩm -> kiểm tra showCode=false mặc định & sổ mã Nữ
  const prodRes = await fetch(`${BASE}/api/runs/${created.runId}/products`);
  assert.equal(prodRes.status, 200);
  const prodData = await prodRes.json();
  assert.equal(prodData.rows.length, 2);
  assert.equal(prodData.badgePrefs.showCode, false, 'Default showCode should be false when defaultNoCode=1');
  assert.ok(prodData.codeIndex.catalog.some((c) => c.prefix === 'VAY'), 'Female catalog must include VAY');
  console.log('PASS [3] ProductCodeSheet data loaded with showCode=false & female catalog');

  // 4. Bật showCode=true + gửi PNG khung mã qua PUT /api/runs/:id/products -> phải tự trigger remerge=true & in codedUrl!
  const badgePngPath = makeTestPng('badge-sample.png', '0xffffff');
  const badgeDataUrl = 'data:image/png;base64,' + fs.readFileSync(badgePngPath).toString('base64');
  const saveProducts = {};
  prodData.rows.forEach((row, idx) => {
    saveProducts[row.key] = {
      code: `TESTEXT_${901 + idx}`,
      name: `Váy ChatGPT Test #${idx + 1}`,
      price: 299000 + idx * 10000,
      commission: 25000 + idx * 5000,
      affiliateUrl: `https://s.shopee.vn/testExt${idx + 1}`,
      badge: { x: 0.5, y: 0.12, scale: 1, png: badgeDataUrl, frameWidth: 256, frameHeight: 384 },
    };
  });
  const putRes = await fetch(`${BASE}/api/runs/${created.runId}/products`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      products: saveProducts,
      badgePrefs: { ...prodData.badgePrefs, showCode: true },
    }),
  });
  assert.equal(putRes.status, 200, 'PUT products should return 200');
  const putData = await putRes.json();
  assert.equal(putData.remerge, true, 'Enabling showCode=true on external run MUST trigger remerge=true');
  // Đợi bước badge hoàn tất
  let codedReady = false;
  for (let t = 0; t < 20; t++) {
    await new Promise((r) => setTimeout(r, 250));
    const st = await (await fetch(`${BASE}/api/state`)).json();
    const curRun = st.runs.find((x) => x.id === created.runId);
    if (curRun?.status === 'done' && curRun.outputs.every((o) => o.codedUrl && !o.codedStale)) {
      codedReady = true;
      break;
    }
  }
  assert.equal(codedReady, true, 'Coded PNGs must finish printing after PUT save');

  // Xuất Excel 6 cột (dùng ảnh đã in mã vừa tạo)
  const xlsxRes = await fetch(`${BASE}/api/runs/${created.runId}/products.xlsx`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(xlsxRes.status, 200, 'Excel export should return 200');
  const xlsxBuf = Buffer.from(await xlsxRes.arrayBuffer());
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(xlsxBuf);
  const ws = wb.worksheets[0];
  assert.equal(ws.rowCount, 3, 'Excel should have 1 header row + 2 product rows');
  assert.equal(ws.getRow(2).getCell(1).value, 'TESTEXT_901');
  assert.equal(ws.getRow(2).getCell(2).value, 299000);
  assert.equal(ws.getRow(2).getCell(3).value, 'Váy ChatGPT Test #1');
  assert.equal(ws.getRow(2).getCell(5).value, 25000);
  assert.ok(String(ws.getRow(2).getCell(4).value?.text || ws.getRow(2).getCell(4).value).startsWith('coded-'), 'Excel column 4 must reference coded PNG');
  assert.ok(ws.getImages().length >= 2, 'Excel must embed both coded external ChatGPT images');
  console.log(`PASS [4] PUT save triggered remerge=true, printed coded PNGs & Excel embedded ${ws.getImages().length} coded images`);

  // 5. Thêm ảnh thứ 3 vào bộ đang có
  const addForm = new FormData();
  addForm.append('files', new Blob([fs.readFileSync(p3)], { type: 'image/png' }), 'chatgpt-vay-3.png');
  const addRes = await fetch(`${BASE}/api/runs/${created.runId}/external-images/add`, { method: 'POST', body: addForm });
  assert.equal(addRes.status, 200);
  const added = await addRes.json();
  assert.equal(added.added, 1);
  assert.equal(added.run.outputs.length, 3);
  const exportedAfterAdd = fs.readdirSync(created.run.exportFolder.path).filter((f) => f.endsWith('.jpg'));
  assert.equal(exportedAfterAdd.length, 3, 'Export folder should auto-update to 3 .jpg slides');
  console.log('PASS [5] Appended 3rd external image & export folder synced to 3 slides');

  // 6. Kiểm tra tạo bộ Nam (anh-ngoai-nam) dùng danh mục Nam
  const maleForm = new FormData();
  maleForm.append('gender', 'male');
  maleForm.append('name', 'Test Bo Anh ChatGPT Nam');
  maleForm.append('files', new Blob([fs.readFileSync(p1)], { type: 'image/png' }), 'chatgpt-ao-nam.png');
  const maleRes = await fetch(`${BASE}/api/workflows/external-images/create`, { method: 'POST', body: maleForm });
  assert.equal(maleRes.status, 200);
  const maleCreated = await maleRes.json();
  assert.equal(maleCreated.run.workflow, 'anh-ngoai-nam');
  createdRunIds.push(maleCreated.runId);
  if (maleCreated.run.exportFolder?.path) createdExportFolders.push(maleCreated.run.exportFolder.path);
  console.log(`PASS [6] Created anh-ngoai-nam run ${maleCreated.runId}`);

  console.log('\nALL EXTERNAL IMAGES & EXCEL TESTS PASSED!');
} finally {
  // Dọn sạch các run test khỏi server thật để không để lại dữ liệu rác
  for (const id of createdRunIds) {
    try { await fetch(`${BASE}/api/runs/${id}?withJobs=1`, { method: 'DELETE' }); } catch {}
  }
  for (const dir of createdExportFolders) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
