import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import { db } from '../server/db.js';
import { badgePrefsOf, codedImagesOf, ensureCodedImages, buildProductRows } from '../server/productExport.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-nocode-test-'));

// Tạo nhanh 1 ảnh PNG 128x128 màu xanh + 1 badge PNG 64x32
function makePng(file, color, size) {
  const r = spawnSync(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=${size}`, '-frames:v', '1', file]);
  assert.equal(r.status, 0, 'failed creating png ' + file);
}

const srcImg = path.join(tmpDir, 'render.png');
const badgePng = path.join(tmpDir, 'badge.png');
const logoPng = path.join(tmpDir, 'logo.png');
makePng(srcImg, '0x334455', '128x128');
makePng(badgePng, '0xffffff', '64x32');
makePng(logoPng, '0xffaa00', '32x32');

// Backup db arrays in memory (we do not call save() except ensureCodedImages which debounces; restore right after)
const fakeAssetId = 'test_asset_nocode_1';
const fakeLogoId = 'test_logo_nocode_1';
const fakeJobId = 'test_job_nocode_1';
const origAssetsLen = db.assets.length;
const origJobsLen = db.jobs.length;

db.assets.push(
  { id: fakeAssetId, kind: 'product', name: 'Áo dài lụa test', path: srcImg, product: { title: 'Áo dài lụa test', price: 350000, affiliateUrl: 'https://s.shopee.vn/test' } },
  { id: fakeLogoId, kind: 'logo', name: 'Logo test', path: logoPng },
);
db.jobs.push({
  id: fakeJobId,
  type: 'image',
  status: 'done',
  outputPath: srcImg,
  thumbPath: srcImg,
});

const itemKey = 'o1__set';
const run = {
  id: 'testrun_nocode',
  workflow: 'anh-model',
  inputs: { modelOutfits: [{ id: 'o1', items: { set: fakeAssetId } }] },
  stages: { _jobs: { 'render:0:o1': fakeJobId } },
  products: {
    [itemKey]: {
      code: 'AD_99',
      name: 'Áo dài lụa test',
      price: 350000,
      commission: 25000,
      affiliateUrl: 'https://s.shopee.vn/test',
      badge: { x: 0.5, y: 0.12, scale: 1, file: badgePng, hash: 'h1', frameWidth: 128 },
    },
  },
  codedOutputs: {},
};

let createdCodedFile = null;
let exitCode = 0;
try {
  // 1. Mặc định run cũ phải có showCode === true
  const pDefault = badgePrefsOf(run);
  assert.equal(pDefault.showCode, true, 'Default showCode must be true');
  const c1 = codedImagesOf(run);
  assert.equal(c1.length, 1);
  assert.equal(c1[0].badges.length, 1, 'With showCode=true, badge must be included');
  assert.equal(c1[0].wanted, true);
  createdCodedFile = c1[0].dest;

  // In ảnh có mã thật
  await ensureCodedImages(run);
  assert.equal(fs.existsSync(createdCodedFile), true, 'Coded PNG should be created when showCode=true');
  console.log('PASS [1] Default showCode=true prints coded PNG');

  // 2. Chuyển sang showCode=false (không logo) -> badges=[], wanted=false -> ensureCodedImages xoá file coded cũ, nhưng dữ liệu Excel vẫn nguyên!
  run.badgePrefs = { ...pDefault, showCode: false, brandLogo: { ...pDefault.brandLogo, enabled: false } };
  assert.equal(badgePrefsOf(run).showCode, false);
  const c2 = codedImagesOf(run);
  assert.equal(c2[0].badges.length, 0, 'With showCode=false, badges must be empty');
  assert.equal(c2[0].wanted, false, 'With showCode=false and no logo, wanted must be false');
  assert.equal(c2[0].stale, true, 'Old coded file must be marked stale for cleanup');

  await ensureCodedImages(run);
  assert.equal(fs.existsSync(createdCodedFile), false, 'Old coded PNG must be deleted when showCode=false');
  assert.equal(run.codedOutputs.o1, undefined, 'codedOutputs entry must be removed');

  // Kiểm tra dữ liệu Excel vẫn giữ đủ mã/giá/hoa hồng/link và dùng ảnh gốc render
  const rows = buildProductRows(run);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].code, 'AD_99', 'Product code in Excel row must remain intact');
  assert.equal(rows[0].price, 350000);
  assert.equal(rows[0].commission, 25000);
  assert.equal(rows[0].renderPath, srcImg, 'Excel image should fall back to clean raw render image');
  assert.equal(rows[0].renderCoded, false);
  console.log('PASS [2] showCode=false cleans old coded PNG & preserves Excel data');

  // 3. showCode=false + brandLogo enabled -> chỉ in logo, không in mã
  run.badgePrefs = {
    ...pDefault,
    showCode: false,
    brandLogo: { enabled: true, type: 'image', assetId: fakeLogoId, x: 0.9, y: 0.9, scale: 1, opacity: 1, coverGemini: false },
  };
  const c3 = codedImagesOf(run);
  assert.equal(c3[0].badges.length, 0, 'No code badges when showCode=false');
  assert.equal(c3[0].hasLogo, true, 'Logo should still be active');
  assert.equal(c3[0].wanted, true, 'Logo-only output should be wanted');
  await ensureCodedImages(run);
  assert.equal(fs.existsSync(createdCodedFile), true, 'Logo-only coded PNG should be generated');
  console.log('PASS [3] showCode=false + brandLogo enabled renders logo-only PNG');

  // 4. Bật lại showCode=true -> khung mã hoạt động bình thường trở lại
  run.badgePrefs = { ...run.badgePrefs, showCode: true };
  const c4 = codedImagesOf(run);
  assert.equal(c4[0].badges.length, 1, 'Code badge restored when showCode=true');
  assert.equal(c4[0].hasLogo, true);
  console.log('PASS [4] Switching back to showCode=true restores code badges');

  console.log('\nALL NO-CODE BADGE TESTS PASSED!');
} catch (err) {
  console.error(err);
  exitCode = 1;
} finally {
  // Khôi phục db trong bộ nhớ & dọn file tạm
  db.assets.length = origAssetsLen;
  db.jobs.length = origJobsLen;
  if (createdCodedFile && fs.existsSync(createdCodedFile)) {
    try { fs.unlinkSync(createdCodedFile); } catch {}
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
  setTimeout(() => process.exit(exitCode), 20);
}
