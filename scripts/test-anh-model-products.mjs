// Kiểm thử đầu-cuối "Ảnh model mặc đồ → Mã & sản phẩm → Excel cho DiamondShop" trên server thật với engine giả (mock),
// dữ liệu riêng trong thư mục tạm (không đụng data/ thật), không cần mạng / Flow:
//   nhập ảnh trang phục kèm metadata Shopee (như sau khi bóc link) → "làm mới ảnh" (làm sạch bằng Flow, engine giả) vẫn giữ
//   metadata (kể cả hoa hồng Shopee) → chạy quy trình → bảng sản phẩm có sẵn tên / giá / hoa hồng / link → lưu mã (sổ mã chung
//   VAY_01…) → bước "In mã lên ảnh" (ffmpeg) → đổi vị trí in lại, bỏ mã thì dọn → Excel 5 cột (ảnh = ảnh render có mã) →
//   DiamondShop (parseProductRows, nếu repo nằm cạnh): hiện báo thiếu cột Tên / Link cho tới khi productImport.ts bên đó cập nhật.
// Chạy: node scripts/test-anh-model-products.mjs
//   DIAMONDSHOP_DIR=<thư mục repo DiamondShop> (mặc định ../web-site-aff) · TEST_PORT=<cổng> (mặc định 3188)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import ffmpegPath from 'ffmpeg-static';
import ExcelJS from 'exceljs';
import { probe } from '../server/ffmpeg.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = Number(process.env.TEST_PORT || 3188);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wv-anh-model-'));
const DIAMONDSHOP_DIR = process.env.DIAMONDSHOP_DIR || path.resolve(ROOT, '..', 'web-site-aff');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (bin, args, opts = {}) =>
  new Promise((resolve, reject) => {
    const p = spawn(bin, args, { windowsHide: true, ...opts });
    let out = '';
    let err = '';
    p.stdout?.on('data', (d) => (out += d));
    p.stderr?.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(err.split('\n').slice(-6).join('\n') || `exit ${code}`))));
  });
const makePng = (file, size, color, rgba = false) =>
  run(ffmpegPath, ['-y', '-f', 'lavfi', '-i', `color=c=${color}:s=${size}`, ...(rgba ? ['-vf', 'format=rgba'] : []), '-frames:v', '1', file]);

async function api(method, url, body) {
  const isForm = body instanceof FormData;
  const res = await fetch(BASE + url, {
    method,
    headers: body && !isForm ? { 'content-type': 'application/json' } : undefined,
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  if (!res.ok) throw new Error(`${method} ${url} -> HTTP ${res.status} ${data?.error || ''}`);
  return data;
}
const state = () => api('GET', '/api/state');
const runOf = async (id) => (await state()).runs.find((r) => r.id === id);
async function waitFor(fn, { timeout = 90_000, every = 500, what = 'điều kiện' } = {}) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error(`Hết ${timeout / 1000}s chờ ${what}`);
    await sleep(every);
  }
}
// Lần chạy xong (ném lỗi nếu lần chạy dừng vì lỗi); extra(r) = điều kiện thêm
const waitRun = (id, what, extra = () => true) =>
  waitFor(async () => {
    const r = await runOf(id);
    if (r.status === 'failed') throw new Error(`Lần chạy lỗi ở bước ${r.stage}: ${r.error}`);
    return r.status === 'done' && extra(r) ? r : null;
  }, { what });
async function upload(kind, file) {
  const fd = new FormData();
  fd.append('kind', kind);
  fd.append('file', new Blob([fs.readFileSync(file)], { type: 'image/png' }), path.basename(file));
  return api('POST', '/api/assets', fd);
}
const localPath = (mediaUrl) => path.join(DATA_DIR, ...mediaUrl.replace(/^\/media\//, '').split('/'));

let server = null;
let stopping = false;
let serverLog = '';
async function startServer() {
  server = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], {
    // SHOPEE_AFFILIATE_TAB=0: không đụng tới Chrome Flow / Shopee thật khi test
    env: { ...process.env, DATA_DIR, PORT: String(PORT), HOST: '127.0.0.1', SHOPEE_AFFILIATE_TAB: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  server.stdout.on('data', (d) => (serverLog += d));
  server.stderr.on('data', (d) => (serverLog += d));
  server.on('exit', (code) => { if (!stopping) console.error('Server thoát sớm, mã', code, '\n', serverLog); });
  await waitFor(async () => { try { await state(); return true; } catch { return false; } }, { timeout: 30_000, every: 300, what: 'server khởi động' });
}
function stopServer() {
  stopping = true;
  if (server && !server.killed) server.kill();
}

// DiamondShop đọc ma trận ô bằng parseProductRows (chạy bằng tsx của repo đó). null = không có repo bên cạnh -> bỏ qua.
async function parseWithDiamondShop(matrix) {
  const tsx = path.join(DIAMONDSHOP_DIR, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const lib = path.join(DIAMONDSHOP_DIR, 'src', 'lib', 'productImport.ts');
  if (!fs.existsSync(tsx) || !fs.existsSync(lib)) return null;
  const matrixFile = path.join(DATA_DIR, 'tmp', 'matrix.json');
  fs.writeFileSync(matrixFile, JSON.stringify(matrix));
  const helper = path.join(DATA_DIR, 'tmp', 'diamondshop-parse.mts');
  fs.writeFileSync(
    helper,
    `import fs from 'node:fs';\nimport { parseProductRows } from ${JSON.stringify(pathToFileURL(lib).href)};\n` +
      `const m = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));\nconsole.log('@@' + JSON.stringify(parseProductRows(m, { existingCodes: [] })));\n`,
  );
  const out = await run(process.execPath, [tsx, helper, matrixFile], { cwd: DIAMONDSHOP_DIR });
  const line = out.split('\n').map((l) => l.trim()).find((l) => l.startsWith('@@'));
  return JSON.parse(line.slice(2));
}

async function main() {
  console.log('--- KIỂM THỬ ĐẦU-CUỐI: ẢNH MODEL MẶC ĐỒ → MÃ & SẢN PHẨM → EXCEL DIAMONDSHOP ---');
  console.log(`Dữ liệu tạm: ${DATA_DIR} · server ${BASE}\n`);

  console.log('▶ 1. Khởi động server với engine giả + ảnh mẫu');
  await startServer();
  await api('PUT', '/api/settings', { engine: 'mock' });
  const fx = path.join(DATA_DIR, 'tmp');
  await makePng(path.join(fx, 'model.png'), '720x1280', 'gray');
  await makePng(path.join(fx, 'bg.png'), '720x1280', 'blue');
  await makePng(path.join(fx, 'outfit-src.png'), '600x800', 'red');
  await makePng(path.join(fx, 'outfit2.png'), '600x800', 'green');
  await makePng(path.join(fx, 'badge.png'), '240x72', 'black@0.55', true);
  const model = await upload('model', path.join(fx, 'model.png'));
  const bg = await upload('background', path.join(fx, 'bg.png'));
  const outfit2 = await upload('product', path.join(fx, 'outfit2.png')); // ảnh tải từ máy: không có metadata
  console.log('  ✔ server chạy, engine giả, 3 ảnh đã tải lên');

  console.log('\n▶ 2. Nhập ảnh trang phục từ link Shopee (giả lập kết quả bóc tách) kèm tên / giá / link');
  const found = {
    title: 'Đầm hoa nhí dáng xoè', rawTitle: '[HOT] Đầm hoa nhí dáng xoè', description: '<p>Chất <b>voan</b> mát</p><br>Form xoè nhẹ',
    features: ['Voan'], price: '259.000', url: 'https://shopee.vn/product-i.1908715934.41434228389',
    affiliateUrl: 'https://s.shopee.vn/testAff123', platform: 'shopee',
    shopId: '1908715934', itemId: '41434228389',
    commission: 27195, commissionRateBps: 1050, // hoa hồng đọc từ affiliate.shopee.vn lúc bóc link (259.000đ × 10,5%)
    images: ['https://down-vn.img.susercontent.com/file/test-a', 'https://down-vn.img.susercontent.com/file/test-b'],
  };
  // ảnh gốc được tải từ URL http của chính server (thay cho CDN Shopee); đây là bước ExtractPopup.ensureAsset (ảnh nháp)
  const [src] = await api('POST', '/api/product/import', {
    kind: 'product', staging: true, product: found,
    images: [{ url: `${BASE}/media/tmp/outfit-src.png`, name: 'Đầm hoa nhí dáng xoè – ảnh 1' }],
  });
  assert.equal(src.staging, true);
  assert.equal(src.product.title, 'Đầm hoa nhí dáng xoè');
  assert.equal(src.product.price, 259000);
  assert.equal(src.product.itemId, '41434228389');
  assert.equal(src.product.affiliateUrl, 'https://s.shopee.vn/testAff123', 'link Shopee Aff lưu vào asset.product');
  assert.equal(src.product.commission, 27195, 'hoa hồng lưu vào asset.product');
  assert.equal(src.product.commissionRateBps, 1050);
  console.log('  ✔ asset.product có tên, giá 259.000đ, hoa hồng 27.195đ, Link Shopee Aff, shopId/itemId');

  console.log('\n▶ 3. Làm mới ảnh (✨ Làm sạch bằng Flow, engine giả): ảnh mới phải giữ metadata rồi bấm Dùng');
  await api('POST', `/api/assets/${src.id}/clean`, { prompt: 'Clean product photo, keep only the garment' });
  const cleaned = await waitFor(async () => (await state()).assets.find((a) => a.fromAssetId === src.id), { what: 'ảnh làm sạch' });
  assert.equal(cleaned.staging, true, 'kết quả làm sạch là ảnh nháp cho tới khi bấm Dùng');
  assert.equal(cleaned.product?.title, 'Đầm hoa nhí dáng xoè', 'ảnh làm sạch kế thừa asset.product');
  assert.equal(cleaned.product?.price, 259000);
  assert.equal(cleaned.product?.shopId, '1908715934');
  assert.equal(cleaned.product?.affiliateUrl, 'https://s.shopee.vn/testAff123', 'link Shopee Aff đi theo ảnh làm sạch');
  assert.equal(cleaned.product?.commission, 27195, 'hoa hồng đi theo ảnh làm sạch');
  await api('POST', `/api/assets/${cleaned.id}/use`);
  console.log('  ✔ ảnh làm sạch mang theo tên / giá / hoa hồng / Link Shopee Aff / shopId / itemId');

  console.log('\n▶ 4. Chạy Ảnh model mặc đồ: 2 trang phục (1 từ Shopee đã làm mới, 1 tải từ máy)');
  const run0 = await api('POST', '/api/runs', {
    workflowId: 'anh-model',
    inputs: { model: model.id, outfits: [cleaned.id, outfit2.id], background: bg.id },
    options: { cleanBackground: false, saveAsModel: false },
  });
  assert.equal(run0.hasProductInputs, true);
  assert.equal(run0.productMode, 'modelOutfits');
  assert.equal(run0.productItemCount, 2);
  assert.ok(run0.stageList.some((s) => s.id === 'badge'), 'có bước "In mã lên ảnh"');
  const run1 = await waitRun(run0.id, 'render xong');
  assert.equal(run1.outputs.length, 2);
  assert.ok(run1.outputs.every((o) => o.status === 'done' && o.outputUrl));
  assert.equal(run1.stageList.find((s) => s.id === 'badge').status, 'skipped', 'chưa có mã -> bước in mã bỏ qua');
  assert.equal(run1.outputs.length, 2);
  const lookbook = (await state()).assets.find((a) => a.id === run1.outputs[0].assetId);
  assert.equal(lookbook.kind, 'lookbook');
  assert.equal(lookbook.product?.title, 'Đầm hoa nhí dáng xoè', 'ảnh kết quả mang theo metadata của trang phục');
  assert.equal(lookbook.product?.affiliateUrl, 'https://s.shopee.vn/testAff123', 'ảnh kết quả mang theo link Shopee Aff');
  assert.equal(lookbook.product?.commission, 27195, 'ảnh kết quả mang theo hoa hồng');
  console.log('  ✔ 2 ảnh kết quả, ảnh lookbook kế thừa metadata (kể cả hoa hồng & link Aff), bước In mã bỏ qua khi chưa có mã');

  console.log('\n▶ 5. Bảng Mã & sản phẩm: tên / giá / link Shopee Aff có sẵn, mã gợi ý theo sổ mã chung');
  const pr = await api('GET', `/api/runs/${run0.id}/products`);
  assert.equal(pr.mode, 'modelOutfits');
  assert.equal(pr.rows.length, 2);
  assert.deepEqual({ w: pr.frame.width, h: pr.frame.height, probed: pr.frame.probed }, { w: 720, h: 1280, probed: true }, 'khung = kích thước ảnh render');
  const [r0, r1] = pr.rows;
  const k0 = r0.key;
  const k1 = r1.key;
  assert.equal(r0.assetId, cleaned.id);
  assert.equal(r0.name, 'Đầm hoa nhí dáng xoè');
  assert.equal(r0.price, 259000);
  assert.equal(r0.description, 'Chất voan mát\nForm xoè nhẹ');
  assert.equal(r0.shopeeUrl, 'https://shopee.vn/product/1908715934/41434228389');
  assert.equal(r0.affiliateUrl, 'https://s.shopee.vn/testAff123');
  assert.equal(r0.linkOk, true);
  assert.equal(r0.commission, 27195, 'hoa hồng có sẵn trong bảng');
  assert.equal(r0.commissionRateBps, 1050);
  assert.deepEqual(r0.images, found.images, 'ảnh CDN Shopee chỉ để tham khảo trên giao diện');
  assert.equal(r0.renderUrl, run1.outputs[0].outputUrl, 'ảnh Excel = ảnh model đã render (chưa in mã)');
  assert.equal(r0.renderCoded, false);
  assert.equal(r0.hasMeta, true);
  assert.equal(r0.code, 'VAY_01', 'gợi ý theo tên "Đầm…" -> VAY_01 (sổ mã trống)');
  assert.equal(r0.codeSaved, false);
  assert.ok(r0.outputUrl && r0.frameUrl, 'có ảnh render để xem trước khung mã');
  assert.equal(r0.codedUrl, null);
  assert.match(r0.note, /^Ảnh model mặc đồ – Nữ – model – Bộ 1/);
  assert.equal(r1.assetId, outfit2.id);
  assert.equal(r1.name, 'outfit2');
  assert.equal(r1.hasMeta, false);
  assert.equal(r1.price, null);
  assert.equal(r1.commission, null);
  assert.equal(r1.shopeeUrl, null);
  assert.equal(r1.affiliateUrl, null);
  assert.deepEqual(r1.images, []);
  assert.equal(r1.code, 'SP_01');
  const sug = await api('GET', `/api/products/suggest-code?title=${encodeURIComponent('Đầm dạ hội')}&taken=VAY_01`);
  assert.equal(sug.code, 'VAY_02', 'gợi ý bỏ qua mã đang đặt trên giao diện');
  // Lấy lại hoa hồng qua Chrome: ảnh từ máy không có itemId -> báo rõ; ảnh Shopee -> Chrome Flow chưa mở trong test -> ok:false kèm hướng dẫn
  await assert.rejects(api('POST', `/api/assets/${outfit2.id}/commission`, {}), /itemId/);
  const noChrome = await api('POST', `/api/assets/${cleaned.id}/commission`, {});
  assert.equal(noChrome.ok, false);
  assert.match(noChrome.message, /cookie/i, 'không có cookie (và không dùng Chrome trong test) -> hướng dẫn dán cookie vào Cài đặt');
  console.log('  ✔ dòng 1 đủ tên / giá / hoa hồng / link Aff, mã VAY_01; dòng 2 (ảnh từ máy) báo thiếu dữ liệu; lấy lại hoa hồng báo đúng lý do');

  console.log('\n▶ 6. Lưu mã → bước "In mã lên ảnh" in khung mã lên từng ảnh kết quả (ảnh gốc giữ nguyên)');
  const badgePng = 'data:image/png;base64,' + fs.readFileSync(path.join(fx, 'badge.png')).toString('base64');
  const badge = (x, y) => ({ x, y, scale: 1, png: badgePng, frameWidth: 720, frameHeight: 1280 });
  await assert.rejects(
    api('PUT', `/api/runs/${run0.id}/products`, { products: { [k0]: { code: 'AO-1', badge: badge(0.5, 0.12) } } }),
    /LOAI_SO/,
    'mã kiểu cũ "AO-1" bị từ chối, phải dạng VAY_01',
  );
  const saved = await api('PUT', `/api/runs/${run0.id}/products`, {
    products: {
      [k0]: { code: 'VAY_01', badge: badge(0.5, 0.12) },
      [k1]: { code: 'AO_01', name: 'Áo thun trơn', price: 99000, commission: 4500, affiliateUrl: 'https://s.shopee.vn/aoThunAff', badge: badge(0.5, 0.12) },
    },
  });
  assert.equal(saved.remerge, true, 'mã mới -> phải in mã lên ảnh');
  assert.equal(saved.rows[1].name, 'Áo thun trơn');
  assert.equal(saved.rows[1].commission, 4500, 'hoa hồng nhập tay');
  assert.equal(saved.rows[1].affiliateUrl, 'https://s.shopee.vn/aoThunAff', 'link Shopee Aff nhập tay');
  const run2 = await waitRun(run0.id, 'in mã lên ảnh', (r) => r.outputs.every((o) => o.codedUrl && !o.codedStale));
  assert.equal(run2.stageList.find((s) => s.id === 'badge').status, 'done');
  assert.deepEqual(run2.outputs.map((o) => o.code), ['VAY_01', 'AO_01']);
  assert.equal(run2.productCount, 2);
  const coded0 = localPath(run2.outputs[0].codedUrl);
  const orig0 = localPath(run2.outputs[0].outputUrl);
  assert.ok(fs.existsSync(coded0) && fs.existsSync(orig0));
  assert.notEqual(coded0, orig0, 'ảnh có mã là file riêng');
  const pc = await probe(coded0);
  assert.deepEqual({ w: pc.width, h: pc.height }, { w: 720, h: 1280 }, 'ảnh có mã cùng kích thước ảnh render');
  assert.ok(!fs.readFileSync(coded0).equals(fs.readFileSync(orig0)), 'ảnh có mã khác ảnh gốc (đã đè khung)');
  const st = await state();
  const outfitNow = st.assets.find((a) => a.id === cleaned.id);
  assert.equal(outfitNow.productCode, 'VAY_01', 'mã được cấp cho ảnh trang phục trong sổ mã chung');
  assert.equal(outfitNow.product.code, 'VAY_01', 'ghi ngược mã vào metadata ảnh trang phục');
  assert.equal(outfitNow.product.title, 'Đầm hoa nhí dáng xoè', 'ghi ngược không làm mất metadata');
  assert.equal(st.assets.find((a) => a.id === outfit2.id).product?.commission, 4500, 'hoa hồng nhập tay ghi lên ảnh trang phục');
  assert.equal(st.assets.find((a) => a.id === outfit2.id).product?.affiliateUrl, 'https://s.shopee.vn/aoThunAff', 'link Aff nhập tay ghi lên ảnh trang phục');
  const pr2a = await api('GET', `/api/runs/${run0.id}/products`);
  assert.equal(pr2a.rows[0].renderUrl, run2.outputs[0].codedUrl, 'đã in mã -> ảnh Excel = bản có mã');
  assert.equal(pr2a.rows[0].renderCoded, true);
  const codes = await api('GET', '/api/codes');
  assert.deepEqual(codes.codes.map((c) => c.code).sort(), ['AO_01', 'VAY_01'], 'sổ mã (xuất .txt cho máy khác) có cả 2 mã');
  const pr2 = await api('GET', `/api/runs/${run0.id}/products`);
  assert.equal(pr2.rows[0].codedUrl, run2.outputs[0].codedUrl);
  assert.equal(pr2.rows[0].codedStale, false);
  assert.equal(pr2.rows[0].codeSaved, true);
  console.log('  ✔ 2 ảnh có mã (720×1280, file riêng), bước In mã ✓, mã + link Aff vào ảnh trang phục');

  console.log('\n▶ 7. Đổi vị trí khung → in lại; bỏ mã của ảnh 2 → xoá ảnh có mã của nó');
  const before0 = fs.readFileSync(coded0);
  await api('PUT', `/api/runs/${run0.id}/products`, { products: { [k0]: { code: 'VAY_01', badge: { x: 0.5, y: 0.85 } } } });
  await waitFor(async () => {
    const r = await runOf(run0.id);
    return r.status === 'done' && !r.outputs[0].codedStale && !fs.readFileSync(coded0).equals(before0);
  }, { what: 'in lại sau khi đổi vị trí' });
  const coded1 = localPath(run2.outputs[1].codedUrl);
  assert.ok(fs.existsSync(coded1));
  await api('PUT', `/api/runs/${run0.id}/products`, { products: { [k1]: { code: '' } } });
  const run3 = await waitRun(run0.id, 'dọn ảnh có mã', (r) => !r.outputs[1].codedUrl && !r.outputs[1].codedStale);
  assert.equal(run3.outputs[1].code, null);
  assert.ok(!fs.existsSync(coded1), 'file ảnh có mã của ảnh 2 đã xoá');
  assert.ok(run3.outputs[0].codedUrl, 'ảnh 1 vẫn có mã');
  assert.equal(run3.productCount, 1);
  console.log('  ✔ in lại khi đổi vị trí, dọn khi bỏ mã, lần chạy quay về Hoàn thành');

  console.log('\n▶ 8. Excel 6 cột: Mã · Giá · Tên sản phẩm · Ảnh · Hoa hồng · Link Shopee Aff (dữ liệu đang sửa cũng xuất được)');
  const buf = await api('POST', `/api/runs/${run0.id}/products.xlsx`, { products: { [k1]: { code: 'AO_07', commission: 5200, affiliateUrl: 'https://s.shopee.vn/ao07Edit' } } });
  assert.ok(Buffer.isBuffer(buf) && buf.length > 2000);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.getWorksheet('San pham');
  assert.ok(ws, 'sheet "San pham"');
  const cellText = (c) => (c.value && typeof c.value === 'object' && 'text' in c.value ? c.value.text : c.value);
  const headers = ws.getRow(1).values.slice(1);
  assert.deepEqual(headers, ['Mã sản phẩm', 'Giá (đ)', 'Tên sản phẩm', 'Ảnh', 'Hoa hồng Shopee (đ)', 'Link Shopee Aff']);
  assert.equal(ws.rowCount, 3, '1 tiêu đề + 2 sản phẩm');
  const x2 = ws.getRow(2);
  assert.equal(x2.getCell(1).value, 'VAY_01');
  assert.equal(x2.getCell(2).value, 259000);
  assert.equal(x2.getCell(3).value, 'Đầm hoa nhí dáng xoè');
  assert.equal(cellText(x2.getCell(4)), path.basename(coded0), 'ô Ảnh = tên file ảnh có mã của bộ 1');
  assert.equal(x2.getCell(4).value.hyperlink, `${BASE}${run2.outputs[0].codedUrl}`, 'link ảnh theo host của request');
  assert.equal(x2.getCell(5).value, 27195, 'hoa hồng đọc lúc bóc link');
  assert.equal(x2.getCell(6).value.hyperlink, 'https://s.shopee.vn/testAff123', 'cột 6 = link Shopee Aff đi theo ảnh');
  const x3 = ws.getRow(3);
  assert.equal(x3.getCell(1).value, 'AO_07', 'mã đang sửa (chưa lưu) vẫn xuất');
  assert.equal(x3.getCell(2).value, 99000);
  assert.equal(x3.getCell(3).value, 'Áo thun trơn');
  assert.equal(cellText(x3.getCell(4)), path.basename(localPath(run3.outputs[1].outputUrl)), 'bộ 2 đã bỏ mã -> ảnh render gốc');
  assert.equal(x3.getCell(5).value, 5200, 'hoa hồng đang sửa (chưa lưu) vẫn xuất');
  assert.equal(x3.getCell(6).value.hyperlink, 'https://s.shopee.vn/ao07Edit', 'link Shopee Aff đang sửa (chưa lưu) vẫn xuất');
  assert.equal(ws.getImages().length, 2, '2 ảnh model nhúng trong cột Ảnh');
  assert.ok(ws.getImages().every((im) => Math.floor(im.range.tl.col) === 3), 'ảnh nhúng đúng cột Ảnh');
  console.log('  ✔ 6 cột đúng thứ tự, giá / hoa hồng là số, ô Ảnh = file render có mã + link, cột 6 = Link Shopee Aff');

  console.log('\n▶ 9. DiamondShop (Admin Tab 5 "Nhập từ Excel" → parseProductRows) CHƯA nhập được file 5 cột — xác nhận hệ quả');
  const matrix = [];
  ws.eachRow((row) => {
    const cells = [];
    for (let c = 1; c <= 5; c++) {
      const v = cellText(row.getCell(c));
      cells.push(v == null ? '' : String(v));
    }
    matrix.push(cells);
  });
  const parsed = await parseWithDiamondShop(matrix);
  if (!parsed) {
    console.log(`  (bỏ qua: không thấy repo DiamondShop ở ${DIAMONDSHOP_DIR} — đặt DIAMONDSHOP_DIR để kiểm)`);
  } else if (parsed.errors.length === 0 && parsed.rows[0]?.status === 'new') {
    // Bộ nhập DiamondShop đã được cập nhật cho file 5 cột
    assert.equal(parsed.rows[0].draft.code, 'VAY_01');
    assert.equal(parsed.rows[0].draft.commission, 27195);
    console.log('  ✔ DiamondShop đã nhận file 5 cột (productImport.ts đã cập nhật): mã VAY_01, hoa hồng 27.195đ');
  } else {
    assert.ok(parsed.errors.some((e) => /Tên sản phẩm|Link Shopee|cột/i.test(e)) || parsed.rows.every((r) => r.status === 'error'), 'DiamondShop phải báo thiếu cột: ' + JSON.stringify(parsed.errors));
    console.log(`  ✔ Đúng như dự kiến, DiamondShop hiện báo: "${parsed.errors[0] || parsed.rows[0]?.errors?.[0]}" → cần sửa web-site-aff/src/lib/productImport.ts trước khi nhập`);
  }

  stopServer();
  await sleep(500);
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  console.log('\n🎉 KIỂM THỬ ĐẦU-CUỐI ẢNH MODEL MẶC ĐỒ ĐÃ VƯỢT QUA!');
}

main().catch((err) => {
  console.error('\n❌ TEST THẤT BẠI:', err);
  if (serverLog) console.error('\n--- log server ---\n' + serverLog.slice(-3000));
  stopServer();
  process.exit(1);
});
