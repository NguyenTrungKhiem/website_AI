// Kiểm thử tự động: parser /shop, auto KOL (kol-nu / kol-nam), xoay vòng bối cảnh tăng dần (riêng từng tab),
// lọc trùng itemId + xếp hạng bán chạy, và quy trình Khay Chờ Làm Sạch (createShopBatch / update / replace / history).
// Dùng DATA_DIR tạm, không đụng data/ thật và không mở Chrome. Chạy: node scripts/test-shop-batch.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wv-shop-batch-'));
process.env.DATA_DIR = DATA_DIR;
process.env.FLOW_NO_SHOW = '1';

const { db, DIRS, save } = await import('../server/db.js');
const { cancelJob } = await import('../server/queue.js');
const { parseShopCommand, inferSlotFromKeyword } = await import('../server/shopeeKeywordMap.js');
const { syncDiskKols, resolveDefaultKol, listUniqueBackgrounds, pickNextBackgrounds, resetBackgroundCursor, commitBackgroundUsage } = await import('../server/lookbookAutoSetup.js');
const {
  parseSoldCount,
  extractShopItemsFromApiPayload,
  filterAndSortShopItems,
  collectUsedShopeeItemIds,
  createShopBatch,
  updateShopBatchItem,
  replaceShopBatchItem,
  removeShopeeHistoryItem,
} = await import('../server/shopeeShopCrawler.js');
const { createRun } = await import('../server/workflows/runner.js');

function writeDummyImg(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
}

async function main() {
  console.log('▶ Test 1: parseShopCommand() & inferSlotFromKeyword()');
  {
    const c1 = parseShopCommand('/shop https://shopee.vn/cayleo.design /aodai');
    assert.equal(c1.shopUrl, 'https://shopee.vn/cayleo.design');
    assert.equal(c1.keyword, 'áo dài');
    assert.equal(c1.gender, 'female');
    assert.equal(c1.workflowId, 'anh-model');
    assert.equal(c1.slot, 'dress');
    assert.equal(c1.count, 5);

    const c2 = parseShopCommand('/shop https://shopee.vn/cayleo.design /dam-lua 3');
    assert.equal(c2.keyword, 'đầm lụa');
    assert.equal(c2.slot, 'dress');
    assert.equal(c2.count, 3);

    const c3 = parseShopCommand('/shop https://shopee.vn/menwear.vn /ao-so-mi nam 5');
    assert.equal(c3.gender, 'male');
    assert.equal(c3.workflowId, 'anh-model-nam');
    assert.equal(c3.keyword, 'áo sơ mi');
    assert.equal(c3.slot, 'top');
    assert.equal(c3.count, 5);

    const c4 = parseShopCommand('/shop shopee.vn/shop/123456 /cardigan 4', { defaultGender: 'female' });
    assert.equal(c4.shopUrl, 'https://shopee.vn/shop/123456');
    assert.equal(c4.keyword, 'áo cardigan');
    assert.equal(c4.slot, 'jacket');
    assert.equal(c4.count, 4);

    assert.equal(inferSlotFromKeyword('váy ngủ lụa', 'female'), 'dress');
    assert.equal(inferSlotFromKeyword('đồ bộ mặc nhà', 'male'), 'set');
    assert.equal(inferSlotFromKeyword('quần jean ống suông', 'male'), 'bottom');
  }
  console.log('  ✔ phân tích đúng /shop, từ khoá Nữ/Nam, từ khoá tự do và slot');

  console.log('\n▶ Test 2: syncDiskKols() & resolveDefaultKol() tự quét kol-nu.jpg / kol-nam.jpg');
  {
    const kolNuPath = path.join(DIRS.assets, 'kol-nu.jpg');
    const kolNamPath = path.join(DIRS.assets, 'kol-nam.jpg');
    writeDummyImg(kolNuPath);
    writeDummyImg(kolNamPath);

    const added = syncDiskKols();
    assert.equal(added.length, 2, 'tự đăng ký 2 file kol-nu & kol-nam vào db.assets');
    // Chạy lại không nhân bản
    assert.equal(syncDiskKols().length, 0);

    const fKol = resolveDefaultKol('female');
    const mKol = resolveDefaultKol('male');
    assert.equal(fKol.name, 'kol-nu.jpg');
    assert.equal(mKol.name, 'kol-nam.jpg');
    assert.ok(fKol.assetId && mKol.assetId);
  }
  console.log('  ✔ tự nhận diện kol-nu.jpg (tab Nữ) và kol-nam.jpg (tab Nam)');

  console.log('\n▶ Test 3: listUniqueBackgrounds() khử trùng + xoay vòng 1-5 -> 6-8 -> quay lại #1 (riêng từng tab)');
  {
    // Tạo 8 cảnh: cảnh 1 & 2 có cả ảnh gốc lẫn bản đã làm sạch -> chỉ tính 8 cảnh duy nhất, ưu tiên bản sạch
    const rawBgIds = [];
    for (let i = 1; i <= 8; i++) {
      const id = `bgraw${i}`;
      const p = path.join(DIRS.assets, `scene_${i}.jpg`);
      writeDummyImg(p);
      db.assets.push({ id, kind: 'background', name: `scene_${i}.jpg`, path: p, createdAt: 1000 + i * 10 });
      rawBgIds.push(id);
    }
    const cleanP1 = path.join(DIRS.cleanedBackgrounds, 'cleaned_bg__scene-1.png');
    const cleanP2 = path.join(DIRS.cleanedBackgrounds, 'cleaned_bg__scene-2.png');
    writeDummyImg(cleanP1);
    writeDummyImg(cleanP2);
    db.assets.push({ id: 'bgclean1', kind: 'background', name: 'cleaned_bg__scene-1.png', path: cleanP1, isCleanedBackground: true, cleanedFromAssetId: 'bgraw1', createdAt: 2001 });
    db.assets.push({ id: 'bgclean2', kind: 'background', name: 'cleaned_bg__scene-2.png', path: cleanP2, isCleanedBackground: true, cleanedFromAssetId: 'bgraw2', createdAt: 2002 });
    save();

    const uniq = listUniqueBackgrounds();
    assert.equal(uniq.length, 8, '10 file trong DB -> gộp đúng còn 8 bối cảnh duy nhất');
    assert.equal(uniq[0].id, 'bgclean1', 'ưu tiên bản đã làm sạch cho cảnh #1');
    assert.equal(uniq[1].id, 'bgclean2', 'ưu tiên bản đã làm sạch cho cảnh #2');

    // Lượt 1 (Nữ): lấy 5 bối cảnh 1..5
    const r1 = pickNextBackgrounds('anh-model', 5, { commit: true });
    assert.deepEqual(r1.items.map((x) => x.index), [1, 2, 3, 4, 5]);
    assert.equal(r1.nextCursor, 5);

    // Tab Nam độc lập hoàn toàn: vẫn bắt đầu ở 1..3
    const m1 = pickNextBackgrounds('anh-model-nam', 3, { commit: false });
    assert.deepEqual(m1.items.map((x) => x.index), [1, 2, 3], 'tab Nam có con trỏ riêng');

    // Lượt 2 (Nữ): lấy 3 bối cảnh kế tiếp 6..8 -> hết vòng tự quay về cursor 0 (#1)
    const r2 = pickNextBackgrounds('anh-model', 3, { commit: true });
    assert.deepEqual(r2.items.map((x) => x.index), [6, 7, 8]);
    assert.equal(r2.nextCursor, 0, 'đi hết 8 cảnh -> quay lại #1');

    // Kiểm tra quay vòng giữa chừng (lấy 5 cảnh từ #7 -> 7,8,1,2,3)
    commitBackgroundUsage('anh-model', [uniq[5].id]); // chạy tới #6 -> con trỏ tiếp theo ở index 6 (#7)
    const rWrap = pickNextBackgrounds('anh-model', 5, { commit: true });
    assert.deepEqual(rWrap.items.map((x) => x.index), [7, 8, 1, 2, 3]);

    // Reset về #1
    const resetRes = resetBackgroundCursor('anh-model', 0);
    assert.equal(resetRes.cursor, 0);
    assert.deepEqual(resetRes.backgrounds.items.map((x) => x.index), [1, 2, 3, 4, 5]);

    // Kiểm tra createRun tiến con trỏ tự động (dùng engine mock để không chạm Chrome Flow thật)
    db.settings.engine = 'mock';
    const prodPath = path.join(DIRS.assets, 'ao_dai_test.jpg');
    writeDummyImg(prodPath);
    db.assets.push({ id: 'prod_1', kind: 'product', name: 'Áo dài 1', path: prodPath, createdAt: 3000 });
    const run = createRun({
      workflowId: 'anh-model',
      inputs: {
        model: resolveDefaultKol('female').assetId,
        backgrounds: resetRes.backgrounds.ids,
        modelOutfits: [{ id: 'o1', items: { dress: 'prod_1' }, style: '' }],
      },
      options: { cleanBackground: false },
    });
    assert.ok(run.id);
    const afterRun = pickNextBackgrounds('anh-model', 3, { commit: false });
    assert.deepEqual(afterRun.items.map((x) => x.index), [6, 7, 8], 'sau createRun dùng 1-5 -> tự tiến sang 6-7-8');
    for (const j of db.jobs) cancelJob(j.id, 'test cleanup');
  }
  console.log('  ✔ khử trùng ảnh gốc/sạch, xoay vòng tăng dần 1-5 -> 6-8 -> #1, riêng từng tab');

  console.log('\n▶ Test 4: extractShopItemsFromApiPayload() & filterAndSortShopItems() chống trùng ID + xếp bán chạy');
  {
    assert.equal(parseSoldCount('Đã bán 1,4k+'), 1400);
    assert.equal(parseSoldCount('Đã bán 2,5tr'), 2500000);
    assert.equal(parseSoldCount('Đã bán 350'), 350);

    // Giả lập item 111111 đã có sẵn trong db.assets (bóc link bằng tay trước đó)
    db.assets.push({
      id: 'old_hand_prod',
      kind: 'product',
      name: 'Áo dài tay cũ',
      path: path.join(DIRS.assets, 'ao_dai_test.jpg'),
      product: { itemId: '111111', shopId: '999', title: 'Áo dài cũ' },
      createdAt: 4000,
    });

    const apiPayload = {
      data: {
        items: [
          { itemid: 111111, shopid: 999, name: 'Mẫu đã làm (trùng assets)', historical_sold: 9999, price_min: '19900000000', images: ['hash1'] },
          { itemid: 222222, shopid: 999, name: 'Áo dài bán chạy #2', historical_sold: 450, price_min: '29900000000', images: ['hash2'] },
          { itemid: 333333, shopid: 999, name: 'Áo dài bán chạy #1', historical_sold: 1200, price_min: '35900000000', images: ['hash3'] },
          { itemid: 444444, shopid: 999, name: 'Áo dài bán chạy #3', historical_sold: 180, price_min: '24900000000', images: ['hash4'] },
        ],
      },
    };
    const extracted = extractShopItemsFromApiPayload(apiPayload);
    assert.equal(extracted.length, 4);

    const used = collectUsedShopeeItemIds();
    assert.ok(used.has('111111'));
    const filtered = filterAndSortShopItems(extracted, { excludeItemIds: used, count: 2 });
    assert.equal(filtered.skippedDuplicateCount, 1);
    assert.deepEqual(filtered.selected.map((x) => x.itemId), ['333333', '222222'], 'loại 111111, lấy 2 mẫu bán chạy cao nhất theo lượt bán');
  }
  console.log('  ✔ lọc bỏ itemId đã dùng trong db.assets & sắp xếp bán chạy nhất');

  console.log('\n▶ Test 5: createShopBatch() -> updateShopBatchItem() -> replaceShopBatchItem() -> xoá lịch sử');
  {
    resetBackgroundCursor('anh-model', 0);
    const pool = [
      { itemId: '555001', shopId: '888', title: 'Áo dài lụa Tố An #1', sold: 800, soldText: 'Đã bán 800', price: 450000, images: ['https://down-vn.img.susercontent.com/file/img1'], url: 'https://shopee.vn/product/888/555001' },
      { itemId: '555002', shopId: '888', title: 'Áo dài gấm #2', sold: 600, soldText: 'Đã bán 600', price: 520000, images: ['https://down-vn.img.susercontent.com/file/img2'], url: 'https://shopee.vn/product/888/555002' },
      { itemId: '555003', shopId: '888', title: 'Áo dài hoa nhí #3', sold: 400, soldText: 'Đã bán 400', price: 390000, images: ['https://down-vn.img.susercontent.com/file/img3'], url: 'https://shopee.vn/product/888/555003' },
    ];
    const mockCrawler = async ({ count, excludeItemIds }) => {
      const f = filterAndSortShopItems(pool, { excludeItemIds, count });
      return { ok: true, shopId: '888', shopName: 'Cayleo Design', shopUrl: 'https://shopee.vn/shop/888', items: f.selected, skippedDuplicateCount: f.skippedDuplicateCount, pagesScanned: 1 };
    };
    const mockFetcher = async (url) => {
      const id = url.split('/').pop();
      const it = pool.find((x) => x.itemId === id);
      return {
        title: it.title,
        price: it.price,
        commission: Math.round(it.price * 0.1),
        commissionRateBps: 1000,
        images: it.images.map((u) => ({ id: u, url: u, name: it.title, isFallback: false })),
      };
    };

    const res1 = await createShopBatch({
      command: '/shop https://shopee.vn/cayleo.design /aodai 2',
      crawler: mockCrawler,
      fetcher: mockFetcher,
    });
    assert.equal(res1.ok, true);
    assert.equal(res1.batch.items.length, 2);
    assert.deepEqual(res1.batch.items.map((x) => x.itemId), ['555001', '555002']);
    assert.equal(res1.batch.modelName, 'kol-nu.jpg');
    assert.equal(res1.batch.backgroundRange, '#1–#2/8');
    assert.equal(res1.batch.items[0].commission, 45000);

    // Đánh dấu mẫu #1 đã làm sạch
    const u1 = updateShopBatchItem(res1.batch.id, '555001', { status: 'cleaned', cleanedAssetId: 'prod_1' });
    assert.equal(u1.item.status, 'cleaned');

    // Bấm Đổi mẫu ở 555002 -> bỏ 555002 (giữ skipped trong lịch sử) và lấy bù 555003
    const rep = await replaceShopBatchItem(res1.batch.id, '555002', { crawler: mockCrawler, fetcher: mockFetcher });
    assert.equal(rep.ok, true);
    assert.equal(rep.replacement.itemId, '555003');
    assert.deepEqual(rep.batch.items.map((x) => x.itemId), ['555001', '555003']);

    // Cả 3 ID đều nằm trong danh sách chống trùng -> chạy lại /shop báo hết mẫu mới
    const resEmpty = await createShopBatch({
      command: '/shop https://shopee.vn/cayleo.design /aodai 2',
      crawler: mockCrawler,
      fetcher: mockFetcher,
    });
    assert.equal(resEmpty.ok, false);
    assert.equal(resEmpty.reason, 'empty');

    // Xoá 555002 khỏi lịch sử -> chạy lại lấy được đúng 555002
    removeShopeeHistoryItem('555002');
    const resReFetch = await createShopBatch({
      command: '/shop https://shopee.vn/cayleo.design /aodai 2',
      crawler: mockCrawler,
      fetcher: mockFetcher,
    });
    assert.equal(resReFetch.ok, true);
    assert.deepEqual(resReFetch.batch.items.map((x) => x.itemId), ['555002']);
  }
  console.log('  ✔ createShopBatch, đổi mẫu chống trùng, làm sạch và xoá lịch sử chạy chính xác');

  for (const j of db.jobs) cancelJob(j.id, 'test cleanup');
  await new Promise((r) => setTimeout(r, 200));
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  console.log('\n🎉 TẤT CẢ 5 BÀI TEST TỰ ĐỘNG HOÁ /SHOP & XOAY VÒNG HOÀN TẤT!');
  process.exit(0);
}

main().catch((err) => {
  console.error('\n❌ TEST THẤT BẠI:', err);
  process.exit(1);
});
