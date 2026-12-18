import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'web-video-flow-img-'));
process.env.DATA_DIR = TMP_DATA;

const { db } = await import('../server/db.js');
const {
  DEFAULT_IMAGE_MODEL,
  DEFAULT_IMAGE_QUALITY,
  DEFAULT_IMAGE_DOWNLOAD_QUALITY,
  FLOW_IMAGE_MODELS,
  matchesImageModel,
  findImageModelIndex,
  supportsImageQualityOption,
  normalizeImageQuality,
  resolvePanelImageQuality,
  resolveDownloadImageQuality,
  matchesAspectRatio,
  fullSizeFlowImageUrl,
  readImageDimensions,
  meetsImageQuality,
  disableChromeDownloadPrompt,
  TILE,
} = await import('../server/flow.js');

try {
  // 1. Mặc định db.settings & flow.js đều là Nano Banana 3 (2K), và không đụng key cũ imageModel
  assert.equal(db.settings.flowImageModel, 'Nano Banana 3');
  assert.equal(db.settings.flowImageQuality, '2K');
  assert.equal(db.settings.imageModel, undefined);
  assert.equal(DEFAULT_IMAGE_MODEL, 'Nano Banana 3');
  assert.equal(DEFAULT_IMAGE_QUALITY, '2K');
  assert.equal(DEFAULT_IMAGE_DOWNLOAD_QUALITY, '2K');
  assert.equal(FLOW_IMAGE_MODELS[0], 'Nano Banana 3');
  assert.equal(FLOW_IMAGE_MODELS[1], 'Nano Banana 2.1');

  // 2. Khớp chặt cho Nano Banana 3 (kể cả phụ đề nhiều dòng / số credit / badge)
  assert.equal(matchesImageModel('Nano Banana 3', 'Nano Banana 3'), true);
  assert.equal(matchesImageModel('Nano Banana 3.0', 'Nano Banana 3'), true);
  assert.equal(matchesImageModel('Nano Banana 3\nNew', 'Nano Banana 3'), true);
  assert.equal(matchesImageModel('Nano Banana 3 · 0 credits', 'Nano Banana 3'), true);
  assert.equal(matchesImageModel('Nano Banana 3 arrow_drop_down', 'Nano Banana 3'), true);
  assert.equal(matchesImageModel('🍌 Nano Banana 3 arrow_drop_down', 'Nano Banana 3'), true);
  assert.equal(matchesImageModel('Nano Banana 3\nFast generation · 0 credits', 'Nano Banana 3'), true);

  // 3. Không khớp nhầm bản cũ hoặc khác biến thể
  assert.equal(matchesImageModel('Nano Banana', 'Nano Banana 3'), false);
  assert.equal(matchesImageModel('Nano Banana 2', 'Nano Banana 3'), false);
  assert.equal(matchesImageModel('Nano Banana Pro', 'Nano Banana 3'), false);
  assert.equal(matchesImageModel('Nano Banana 3 Pro', 'Nano Banana 3'), false);
  assert.equal(matchesImageModel('Nano Banana 3.1', 'Nano Banana 3'), false);
  assert.equal(matchesImageModel('Nano Banana 30', 'Nano Banana 3'), false);

  // 4. Khớp biến thể Nano Banana 3 Pro và bản gốc không số phiên bản
  assert.equal(matchesImageModel('Nano Banana 3 Pro', 'Nano Banana 3 Pro'), true);
  assert.equal(matchesImageModel('Nano Banana 3.0 Pro', 'Nano Banana 3 Pro'), true);
  assert.equal(matchesImageModel('Nano Banana 3', 'Nano Banana 3 Pro'), false);
  assert.equal(matchesImageModel('Nano Banana Pro', 'Nano Banana 3 Pro'), false);
  assert.equal(matchesImageModel('Nano Banana 2', 'Nano Banana'), false);
  assert.equal(matchesImageModel('Nano Banana 3', 'Nano Banana'), false);

  // 5. Chọn trong danh sách menuitem trên Flow: ưu tiên đúng bản, chỉ fallback cùng đời 3, không rơi về đời 2/cũ
  assert.equal(
    findImageModelIndex(['Nano Banana 2', 'Nano Banana 3 Pro', 'Nano Banana 3'], 'Nano Banana 3'),
    2,
  );
  assert.equal(
    findImageModelIndex(['Nano Banana 2', 'Nano Banana 3 Pro', 'Nano Banana Pro'], 'Nano Banana 3'),
    1,
  );
  assert.equal(
    findImageModelIndex(['Nano Banana 2', 'Nano Banana Pro', 'Nano Banana'], 'Nano Banana 3'),
    -1,
  );

  // 5b. Nano Banana 2.1 khớp chặt, không nhầm bản 2 / 3 / 2.10; và phân biệt tuỳ chọn 1K/2K theo model
  assert.equal(matchesImageModel('Nano Banana 2.1', 'Nano Banana 2.1'), true);
  assert.equal(matchesImageModel('🍌 Nano Banana 2.1 arrow_drop_down', 'Nano Banana 2.1'), true);
  assert.equal(matchesImageModel('Nano Banana 2.1\nNew', 'Nano Banana 2.1'), true);
  assert.equal(matchesImageModel('Nano Banana 2', 'Nano Banana 2.1'), false);
  assert.equal(matchesImageModel('Nano Banana 3', 'Nano Banana 2.1'), false);
  assert.equal(matchesImageModel('Nano Banana 2.10', 'Nano Banana 2.1'), false);
  assert.equal(
    findImageModelIndex(['Nano Banana 3', 'Nano Banana 2.1', 'Nano Banana 2'], 'Nano Banana 2.1'),
    1,
  );

  // Chỉ dòng Nano Banana 3 mới có tuỳ chọn 1K/2K trên bảng Flow; Nano Banana 2.1 thì không
  assert.equal(supportsImageQualityOption('Nano Banana 3'), true);
  assert.equal(supportsImageQualityOption('Nano Banana 3 Pro'), true);
  assert.equal(supportsImageQualityOption('Nano Banana 3.0'), true);
  assert.equal(supportsImageQualityOption('Nano Banana 2.1'), false);
  assert.equal(supportsImageQualityOption('Nano Banana 2'), false);
  assert.equal(supportsImageQualityOption('Nano Banana Pro'), false);
  assert.equal(supportsImageQualityOption('Nano Banana'), false);

  assert.equal(normalizeImageQuality('1k'), '1K');
  assert.equal(normalizeImageQuality('2k'), '2K');
  assert.equal(resolvePanelImageQuality({ model: 'Nano Banana 3', settingQuality: '1K' }), '1K');
  assert.equal(resolvePanelImageQuality({ model: 'Nano Banana 3', settingQuality: '2K' }), '2K');
  assert.equal(resolvePanelImageQuality({ model: 'Nano Banana 2.1', settingQuality: '2K' }), null);
  assert.equal(resolvePanelImageQuality({ model: 'Nano Banana 2.1', settingQuality: '1K' }), null);

  // Khi tải về: cả Nano Banana 3 lẫn Nano Banana 2.1 đều luôn tải bản 2K (trừ khi yêu cầu 4K)
  assert.equal(resolveDownloadImageQuality(), '2K');
  assert.equal(resolveDownloadImageQuality({ jobQuality: null }), '2K');
  assert.equal(resolveDownloadImageQuality({ jobQuality: '1K' }), '2K');
  assert.equal(resolveDownloadImageQuality({ jobQuality: '2K' }), '2K');
  assert.equal(resolveDownloadImageQuality({ jobQuality: '4K' }), '4K');

  assert.equal(meetsImageQuality({ width: 768, height: 1344 }, '1K'), true);
  assert.equal(meetsImageQuality({ width: 320, height: 320 }, '1K'), false);

  // 6. Khớp tỉ lệ khung hình trên nút dropdown mới của Flow ("Aspect ratio: 9:16", "16:9 arrow_drop_down")
  assert.equal(matchesAspectRatio('Aspect ratio: 9:16 9:16 arrow_drop_down', '9:16'), true);
  assert.equal(matchesAspectRatio('9:16\nPortrait', '9:16'), true);
  assert.equal(matchesAspectRatio('Aspect ratio: 16:9 16:9 arrow_drop_down', '9:16'), false);
  assert.equal(matchesAspectRatio('Aspect ratio: 16:9 16:9 arrow_drop_down', '16:9'), true);
  assert.equal(matchesAspectRatio('19:16', '9:16'), false);

  // 7. Chuyển URL thumbnail Flow (=s512-rw) -> =s0 (tải thẳng ảnh gốc, tránh hộp thoại Save As)
  assert.equal(
    fullSizeFlowImageUrl('https://flow.google.com/asb/abc123=s512-rw'),
    'https://flow.google.com/asb/abc123=s0',
  );
  assert.equal(
    fullSizeFlowImageUrl('https://flow.google.com/asb/abc123=s512-rw?authuser=0'),
    'https://flow.google.com/asb/abc123=s0?authuser=0',
  );
  assert.equal(
    fullSizeFlowImageUrl('https://flow.google.com/asb/abc123'),
    'https://flow.google.com/asb/abc123',
  );

  // 8. Đọc kích thước PNG / JPEG / WebP trực tiếp và kiểm tra ngưỡng 2K / 4K
  const pngHdr = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(pngHdr, 0);
  pngHdr.writeUInt32BE(1530, 16);
  pngHdr.writeUInt32BE(2720, 20);
  const pngPath = path.join(TMP_DATA, 'sample.png');
  fs.writeFileSync(pngPath, pngHdr);
  assert.deepEqual(readImageDimensions(pngPath), { width: 1530, height: 2720 });
  assert.equal(meetsImageQuality({ width: 1530, height: 2720 }, '2K'), true);
  assert.equal(meetsImageQuality({ width: 1530, height: 2720 }, '4K'), false);
  assert.equal(meetsImageQuality({ width: 768, height: 1344 }, '2K'), false);
  assert.equal(meetsImageQuality({ width: 768, height: 1344 }, null), true);

  const jpgHdr = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x07, 0x80, 0x04, 0x38, 0x00, 0x00, 0x00, 0x00]);
  assert.deepEqual(readImageDimensions(jpgHdr), { width: 1080, height: 1920 });

  const webpHdr = Buffer.alloc(30);
  webpHdr.write('RIFF', 0, 'ascii');
  webpHdr.write('WEBP', 8, 'ascii');
  webpHdr.write('VP8X', 12, 'ascii');
  const wMinus1 = 1536 - 1;
  const hMinus1 = 2752 - 1;
  webpHdr[24] = wMinus1 & 0xff;
  webpHdr[25] = (wMinus1 >> 8) & 0xff;
  webpHdr[26] = (wMinus1 >> 16) & 0xff;
  webpHdr[27] = hMinus1 & 0xff;
  webpHdr[28] = (hMinus1 >> 8) & 0xff;
  webpHdr[29] = (hMinus1 >> 16) & 0xff;
  assert.deepEqual(readImageDimensions(webpHdr), { width: 1536, height: 2752 });

  // 9. Tắt prompt_for_download trong Default/Preferences mà không làm mất key khác
  const mockProfile = path.join(TMP_DATA, 'chrome-prof');
  fs.mkdirSync(path.join(mockProfile, 'Default'), { recursive: true });
  fs.writeFileSync(
    path.join(mockProfile, 'Default', 'Preferences'),
    JSON.stringify({ profile: { name: 'Tester' }, download: { prompt_for_download: true, keep_flag: 1 } }),
  );
  const patchRes = disableChromeDownloadPrompt(mockProfile, 'C:\\temp\\dl');
  assert.equal(patchRes.ok, true);
  const patched = JSON.parse(fs.readFileSync(path.join(mockProfile, 'Default', 'Preferences'), 'utf8'));
  assert.equal(patched.download.prompt_for_download, false);
  assert.equal(patched.download.default_directory, 'C:\\temp\\dl');
  assert.equal(patched.download.keep_flag, 1);
  assert.equal(patched.profile.name, 'Tester');

  // 10. TILE phải loại trừ thanh lọc Media filters (.filter-capsule) để before.above không lệch +1
  assert.ok(TILE.includes(':not(.filter-capsule)'), 'TILE phải loại trừ .filter-capsule');
  assert.ok(TILE.includes('Media filters'), 'TILE phải loại trừ Media filters');

  console.log('✓ Test flowImageModel & Nano Banana 3 selector: PASS');
} finally {
  fs.rmSync(TMP_DATA, { recursive: true, force: true });
}
