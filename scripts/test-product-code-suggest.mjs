import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'web-video-code-suggest-'));
process.env.DATA_DIR = TMP_DATA;

const { db } = await import('../server/db.js');
const { CATALOG_CATEGORIES, getCodeIndex, nextCodeForPrefix, normalizePrefix, prefixFor } = await import('../server/productCodes.js');
const { posInt, suggestProductCode, buildProductRows, saveRunProducts, buildWorkbook } = await import('../server/productExport.js');

try {
  // 0. Kiểm tra catalog-categories-and-codes.json: 23 danh mục (9 Nữ, 9 Nam, 5 Chung)
  assert.equal(CATALOG_CATEGORIES.length, 23);
  assert.equal(CATALOG_CATEGORIES.filter((c) => c.gender === 'female').length, 9);
  assert.equal(CATALOG_CATEGORIES.filter((c) => c.gender === 'male').length, 9);
  assert.equal(CATALOG_CATEGORIES.filter((c) => c.gender === 'general').length, 5);

  // Kiểm tra ánh xạ tiền tố theo giới tính tab
  assert.equal(prefixFor('Áo dài nữ gấm lụa', { gender: 'female' }), 'AODAI');
  assert.equal(prefixFor('Áo khoác dạ nữ', { gender: 'female' }), 'AOKF');
  assert.equal(prefixFor('Chân váy xếp ly', { gender: 'female' }), 'QUANF');
  assert.equal(prefixFor('Áo polo nam cotton', { gender: 'male' }), 'AOM');
  assert.equal(prefixFor('Áo sơ mi nam trắng', { gender: 'male' }), 'SOMIM');
  assert.equal(prefixFor('Áo dài nam cách tân', { gender: 'male' }), 'AODAIM');
  assert.equal(prefixFor('Quần tây nam', { gender: 'male' }), 'QUANM');
  assert.equal(prefixFor('***'), 'SP');

  // 1. Seed sổ mã + ảnh có sẵn
  const dummyImg = path.join(TMP_DATA, 'item.png');
  fs.writeFileSync(dummyImg, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

  db.codes.push(
    { code: 'VAY_01', assetId: null, source: 'import', createdAt: 1 },
    { code: 'VAY_15', assetId: 'asset_vay_15', source: 'auto', createdAt: 2 },
    { code: 'AO_10', assetId: 'asset_ao_10', source: 'auto', createdAt: 3 },
    { code: 'AOM_05', assetId: 'asset_aom_05', source: 'auto', createdAt: 4 },
    { code: 'AODAI_16', assetId: 'asset_ad_16', source: 'auto', createdAt: 5 },
  );
  db.assets.push(
    { id: 'asset_vay_15', kind: 'product', name: 'Váy cũ 15', path: dummyImg, productCode: 'VAY_15' },
    { id: 'asset_ao_10', kind: 'product', name: 'Áo cũ 10', path: dummyImg, productCode: 'AO_10' },
    { id: 'asset_aom_05', kind: 'product', name: 'Áo nam 05', path: dummyImg, productCode: 'AOM_05' },
    { id: 'asset_ad_16', kind: 'product', name: 'Áo dài 16', path: dummyImg, productCode: 'AODAI_16' },
    { id: 'asset_new', kind: 'product', name: 'Áo Sweater Trễ Vai', path: dummyImg, product: { title: 'Áo Sweater Trễ Vai', price: 224640, commission: 15725 } },
  );

  // 2. normalizePrefix & getCodeIndex (kể cả ví dụ AO_10 -> gõ AO_ ra AO_11)
  assert.equal(normalizePrefix('váy_05'), 'VAY');
  assert.equal(normalizePrefix('AO_'), 'AO');
  assert.equal(normalizePrefix('áo dài.'), 'AO_DAI');
  assert.equal(normalizePrefix('ao_so_mi_09'), 'AO_SO_MI');

  const idxFemale = getCodeIndex({ gender: 'female' });
  const vayStat = idxFemale.catalog.find((p) => p.prefix === 'VAY');
  assert.equal(vayStat.max, 15);
  assert.equal(vayStat.latestCode, 'VAY_15');
  assert.equal(vayStat.nextCode, 'VAY_16');
  assert.equal(idxFemale.catalog.find((p) => p.prefix === 'AO').nextCode, 'AO_11');
  assert.equal(idxFemale.prefixes[0].gender, 'female');
  assert.equal(idxFemale.codeOwners.VAY_15, 'asset_vay_15');
  assert.equal(idxFemale.codeOwners.VAY_01, null);

  const idxMale = getCodeIndex({ gender: 'male' });
  assert.equal(idxMale.prefixes[0].gender, 'male');
  assert.equal(idxMale.catalog.find((p) => p.prefix === 'AOM').nextCode, 'AOM_06');

  // 3. nextCodeForPrefix & suggestProductCode theo prefix + taken
  assert.equal(nextCodeForPrefix('AO_'), 'AO_11');
  assert.equal(nextCodeForPrefix('AOM_'), 'AOM_06');
  assert.equal(nextCodeForPrefix('VAY'), 'VAY_16');
  assert.equal(nextCodeForPrefix('VAY', new Set(['VAY_16', 'VAY_17'])), 'VAY_18');
  assert.equal(nextCodeForPrefix('AOKHOAC'), 'AOKHOAC_01');
  assert.equal(suggestProductCode('Áo Sweater', { prefix: 'VAY', taken: new Set(['VAY_16']) }), 'VAY_17');
  assert.equal(suggestProductCode('Áo Sweater', { gender: 'female' }), 'AO_11');
  assert.equal(suggestProductCode('Áo Sweater', { gender: 'male' }), 'AOM_06');

  // 4. posInt chỉ giữ số nguyên dương (không chấm/phẩy/âm/0)
  assert.equal(posInt('224.640đ'), 224640);
  assert.equal(posInt('15,725'), 15725);
  assert.equal(posInt('00259000'), 259000);
  assert.equal(posInt(15725.6), 15726);
  assert.equal(posInt(0), null);
  assert.equal(posInt('0'), null);
  assert.equal(posInt(-500), null);
  assert.equal(posInt('-500'), null);
  assert.equal(posInt(''), null);

  // 5. saveRunProducts + buildProductRows + buildWorkbook (numFmt = '0', không chấm/phẩy)
  const runObj = {
    id: 'run_test_1',
    workflow: 'anh-model',
    inputs: {
      modelOutfits: [{ id: 'o1', items: { top: 'asset_new' } }],
    },
    stages: {},
    products: {},
  };
  const savedRows = saveRunProducts(runObj, {
    o1__top: {
      code: 'VAY_16',
      name: 'Áo Sweater Trễ Vai',
      price: '224.640đ',
      commission: '15,725',
    },
  });
  assert.equal(savedRows[0].code, 'VAY_16');
  assert.equal(savedRows[0].price, 224640);
  assert.equal(savedRows[0].commission, 15725);

  // Lưu 0 hoặc âm -> run.products lưu null (và với SP chưa có meta giá/hoa hồng thì rows cũng là null)
  db.assets.push({ id: 'asset_plain', kind: 'product', name: 'Sản phẩm nhập tay', path: dummyImg });
  const runPlain = {
    id: 'run_plain',
    workflow: 'anh-model',
    inputs: { modelOutfits: [{ id: 'o2', items: { top: 'asset_plain' } }] },
    stages: {},
    products: {},
  };
  const clearedRows = saveRunProducts(runPlain, {
    o2__top: { code: 'AO_13', price: 0, commission: '-100' },
  });
  assert.equal(runPlain.products.o2__top.price, null);
  assert.equal(runPlain.products.o2__top.commission, null);
  assert.equal(clearedRows[0].price, null);
  assert.equal(clearedRows[0].commission, null);

  // buildProductRows chuẩn hoá chuỗi có dấu chấm/phẩy sang số nguyên dương
  runObj.products.o1__top = { code: 'VAY_16', name: 'Test SP', price: '180.500', commission: '12,000' };
  const built = buildProductRows(runObj);
  assert.equal(built[0].price, 180500);
  assert.equal(built[0].commission, 12000);

  const wb = await buildWorkbook(built, { thumbnails: false });
  const buf = await wb.xlsx.writeBuffer();
  const wb2 = new ExcelJS.Workbook();
  await wb2.xlsx.load(buf);
  const ws = wb2.getWorksheet('San pham');
  const r2 = ws.getRow(2);
  assert.equal(r2.getCell(2).value, 180500);
  assert.equal(r2.getCell(2).numFmt, '0');
  assert.equal(r2.getCell(5).value, 12000);
  assert.equal(r2.getCell(5).numFmt, '0');

  await new Promise((r) => setTimeout(r, 150));
  console.log('✓ test-product-code-suggest: PASS');
} finally {
  fs.rmSync(TMP_DATA, { recursive: true, force: true });
}
