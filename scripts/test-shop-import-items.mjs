// Kiểm thử luồng gom sản phẩm Shopee từ Chrome thật (Extension / dán link):
// KHÔNG Playwright, KHÔNG affiliate.shopee.vn, lọc trùng itemId, xếp bán chạy, gắn KOL & bối cảnh xoay vòng.
// Dùng DATA_DIR tạm, không đụng data/ thật. Chạy: node scripts/test-shop-import-items.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wv-shop-ext-'));
process.env.DATA_DIR = DATA_DIR;

const { db, DIRS, save } = await import('../server/db.js');
const { syncDiskKols, resetBackgroundCursor } = await import('../server/lookbookAutoSetup.js');
const {
  parseShopIdentifier,
  buildShopBestSellersUrl,
  buildManualRefillFallback,
  setPendingShopContext,
  clearPendingShopContext,
  getShopPickerContext,
  collectUsedShopeeItemIds,
  createShopBatchFromItems,
  updateShopBatchItem,
  updateShopBatchItemImages,
  replaceShopBatchItem,
} = await import('../server/shopeeShopCrawler.js');

function writeDummyImg(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
}

async function main() {
  try {
    console.log('▶ Test 1: parseShopIdentifier() & buildShopBestSellersUrl()');
  {
    assert.deepEqual(parseShopIdentifier('https://shopee.vn/shop/89827530'), { shopId: '89827530', username: null });
    assert.deepEqual(parseShopIdentifier('89827530'), { shopId: '89827530', username: null });
    assert.deepEqual(parseShopIdentifier('https://shopee.vn/ao-dai-i.89827530.11223344'), { shopId: '89827530', username: null });
    assert.deepEqual(parseShopIdentifier('https://shopee.vn/cayleo.design'), { shopId: null, username: 'cayleo.design' });

    const p1 = buildShopBestSellersUrl({ command: '/shop https://shopee.vn/shop/89827530 /aodai', gender: 'female', count: 5 });
    assert.equal(p1.ok, true);
    assert.equal(p1.shopId, '89827530');
    assert.equal(p1.keyword, 'áo dài');
    assert.equal(p1.slot, 'dress');
    assert.equal(p1.count, 5);
    const u1 = new URL(p1.openUrl);
    assert.equal(u1.pathname, '/shop/89827530/search');
    assert.equal(u1.searchParams.get('sortBy'), 'sales');
    assert.equal(u1.searchParams.get('order'), 'desc');
    assert.equal(u1.searchParams.get('keyword'), 'áo dài');

    const p2 = buildShopBestSellersUrl({ command: '/shop https://shopee.vn/menwear.vn /ao-so-mi nam 3' });
    assert.equal(p2.ok, true);
    assert.equal(p2.gender, 'male');
    assert.equal(p2.slot, 'top');
    assert.equal(p2.count, 3);
    assert.ok(p2.openUrl.startsWith('https://shopee.vn/menwear.vn?sortBy=sales&order=desc'));
  }
  console.log('  ✔ dựng đúng URL bán chạy cho mọi dạng link shop');

  console.log('\n▶ Test 2: Chuẩn bị KOL + 8 bối cảnh + ngữ cảnh chờ cho Extension');
  {
    writeDummyImg(path.join(DIRS.assets, 'kol-nu.jpg'));
    writeDummyImg(path.join(DIRS.assets, 'kol-nam.jpg'));
    syncDiskKols();
    for (let i = 1; i <= 8; i++) {
      const p = path.join(DIRS.assets, `bg_${i}.jpg`);
      writeDummyImg(p);
      db.assets.push({ id: `bg_${i}`, kind: 'background', name: `bg_${i}.jpg`, path: p, createdAt: 100 + i });
    }
    db.shopeeHistory.push({ itemId: '100001', shopId: '89827530', status: 'used', createdAt: 100 });
    db.assets.push({ id: 'old_prod', kind: 'product', name: 'SP cũ', path: path.join(DIRS.assets, 'bg_1.jpg'), product: { itemId: '100002' }, createdAt: 200 });
    save();
    resetBackgroundCursor('anh-model', 0);

    setPendingShopContext({
      shopUrl: 'https://shopee.vn/shop/89827530',
      shopId: '89827530',
      keyword: 'áo dài',
      gender: 'female',
      slot: 'dress',
      count: 5,
    });
    const ctx = getShopPickerContext();
    assert.equal(ctx.pending.count, 5);
    assert.ok(ctx.usedItemIds.includes('100001'));
    assert.ok(ctx.usedItemIds.includes('100002'));
  }
  console.log('  ✔ trả ngữ cảnh & danh sách itemId đã dùng chính xác');

  console.log('\n▶ Test 3: createShopBatchFromItems() lọc trùng, xếp bán chạy, strip _tn, không gọi affiliate.shopee.vn');
  {
    const domItems = [
      { itemId: '100001', shopId: '89827530', title: 'Trùng history', soldText: 'Đã bán 9,9k', priceText: '₫199.000', images: ['https://down-vn.img.susercontent.com/file/dup1_tn'] },
      { itemId: '100002', shopId: '89827530', title: 'Trùng assets', soldText: 'Đã bán 5k', priceText: '₫299.000', images: ['https://down-vn.img.susercontent.com/file/dup2_tn'] },
      { itemId: '100003', shopId: '89827530', title: 'Áo dài C', soldText: 'Đã bán 350', priceText: '₫450.000', images: ['https://down-vn.img.susercontent.com/file/img103_tn@resize_w450_nl.webp'] },
      { itemId: '100004', shopId: '89827530', title: 'Áo dài A (top 1)', soldText: 'Đã bán 2,4k+', priceText: '₫520.000', images: ['https://down-vn.img.susercontent.com/file/img104_tn'] },
      { itemId: '100005', shopId: '89827530', title: 'Áo dài B (top 2)', soldText: 'Đã bán 1,2k', priceText: '₫380.000', images: ['https://down-vn.img.susercontent.com/file/img105'] },
      { itemId: '100006', shopId: '89827530', title: 'Áo dài D', soldText: 'Đã bán 120', priceText: '₫290.000', images: ['https://down-vn.img.susercontent.com/file/img106'] },
      { itemId: '100007', shopId: '89827530', title: 'Áo dài E (bị xếp dưới D nếu sold thấp)', soldText: 'Đã bán 90', priceText: '₫310.000', images: ['https://down-vn.img.susercontent.com/file/img107'] },
      { itemId: '100008', shopId: '89827530', title: 'Áo dài F (ngoài top 5)', soldText: 'Đã bán 20', priceText: '₫250.000', images: ['https://down-vn.img.susercontent.com/file/img108'] },
    ];

    const res = createShopBatchFromItems({ items: domItems, shopName: 'Tố An Boutique' });
    assert.equal(res.ok, true);
    assert.equal(res.skippedDuplicateCount, 2);
    assert.equal(res.batch.source, 'chrome_extension');
    assert.equal(res.batch.shopName, 'Tố An Boutique');
    assert.equal(res.batch.modelName, 'kol-nu.jpg');
    assert.equal(res.batch.backgroundRange, '#1–#5/8');
    assert.deepEqual(
      res.batch.items.map((x) => x.itemId),
      ['100004', '100005', '100003', '100006', '100007'],
      'sắp xếp đúng thứ tự lượt bán giảm dần và loại 2 mẫu trùng',
    );
    assert.equal(res.batch.items[2].price, 450000);
    assert.equal(res.batch.items[2].thumb, 'https://down-vn.img.susercontent.com/file/img103');
    assert.equal(res.batch.items[0].thumb, 'https://down-vn.img.susercontent.com/file/img104');
    assert.equal(res.batch.items[0].commission, null);

    // Gửi lại cùng danh sách -> tất cả 8 đều trùng -> báo empty rõ ràng
    const resAgain = createShopBatchFromItems({
      items: domItems.slice(0, 7),
      shopName: 'Tố An Boutique',
    });
    assert.equal(resAgain.ok, false);
    assert.equal(resAgain.reason, 'empty');
    assert.equal(resAgain.skippedDuplicateCount, 7);

    // Gửi bộ ảnh chi tiết cho 100003 -> cập nhật đúng item trong Khay Chờ
    const upd = updateShopBatchItemImages({
      itemId: '100003',
      shopId: '89827530',
      images: [
        'https://down-vn.img.susercontent.com/file/gal1_tn',
        'https://down-vn.img.susercontent.com/file/gal2',
        'https://down-vn.img.susercontent.com/file/gal3',
      ],
    });
    assert.equal(upd.ok, true);
    assert.equal(upd.mode, 'updated');
    assert.equal(upd.item.images.length, 3);
    assert.equal(upd.item.thumb, 'https://down-vn.img.susercontent.com/file/gal1');

    // Wizard lưu kết quả bóc tách đầy đủ (images, title, price, features, fetched: true)
    const wizUpd = updateShopBatchItem(res.batch.id, '100004', {
      title: 'Áo dài lụa tơ tằm cao cấp',
      price: 549000,
      features: ['Lụa mềm mịn', 'Dáng suông tôn dáng'],
      fetched: true,
      images: [
        'https://down-vn.img.susercontent.com/file/wiz1_tn',
        'https://down-vn.img.susercontent.com/file/wiz2',
      ],
    });
    assert.equal(wizUpd.ok, true);
    assert.equal(wizUpd.item.fetched, true);
    assert.equal(wizUpd.item.title, 'Áo dài lụa tơ tằm cao cấp');
    assert.equal(wizUpd.item.price, 549000);
    assert.equal(wizUpd.item.features.length, 2);
    assert.equal(wizUpd.item.images.length, 2);
    assert.equal(wizUpd.item.thumb, 'https://down-vn.img.susercontent.com/file/wiz1');

    // replaceShopBatchItem trên lô chrome_extension -> khoá ID & tự đặt chế độ bù 1 mẫu, KHÔNG bật Playwright
    const rep = await replaceShopBatchItem(res.batch.id, '100006');
    assert.equal(rep.ok, false);
    assert.equal(rep.reason, 'useExtension');
    assert.equal(rep.targetBatchId, res.batch.id);
    assert.ok(rep.openUrl.includes('sortBy=sales'));
    assert.equal(getShopPickerContext().pending?.targetBatchId, res.batch.id);
    assert.deepEqual(getShopPickerContext().pending?.replaceItemIds, ['100006']);
  }
    console.log('  ✔ gom từ Chrome thật, khử trùng, chuẩn hoá ảnh/giá, cập nhật bộ ảnh chi tiết hoạt động đúng');

    console.log('\n▶ Test 4: Bổ sung bù #1 & #3 bị bỏ qua/lỗi vào đúng lô cũ, giữ #2/#4/#5 và chống trùng ID lỗi');
    {
      resetBackgroundCursor('anh-model', 0);
      clearPendingShopContext();
      const batchRes = createShopBatchFromItems({
        shopUrl: 'https://shopee.vn/shop/777001',
        shopId: '777001',
        shopName: 'Áo Dài Vân An',
        keyword: 'áo dài',
        gender: 'female',
        slot: 'dress',
        count: 5,
        items: [
          { itemId: '700001', shopId: '777001', title: 'Quần lụa lỗi #1', sold: 30000, images: ['https://down-vn.img.susercontent.com/file/p701'] },
          { itemId: '700002', shopId: '777001', title: 'Áo dài Châu Sa #2', sold: 20000, images: ['https://down-vn.img.susercontent.com/file/p702'] },
          { itemId: '700003', shopId: '777001', title: 'Kẹp tóc lỗi #3', sold: 10000, images: ['https://down-vn.img.susercontent.com/file/p703'] },
          { itemId: '700004', shopId: '777001', title: 'Áo dài Trúc Xuân #4', sold: 9000, images: ['https://down-vn.img.susercontent.com/file/p704'] },
          { itemId: '700005', shopId: '777001', title: 'Áo dài Hoa Mộc Lan #5', sold: 8500, images: ['https://down-vn.img.susercontent.com/file/p705'] },
        ],
      });
      assert.equal(batchRes.ok, true);
      const bId = batchRes.batch.id;

      // Làm sạch #2, #4, #5; bỏ qua #1 và #3 (giống hệt tình huống thực tế)
      updateShopBatchItem(bId, '700001', { status: 'skipped' });
      updateShopBatchItem(bId, '700002', { status: 'cleaned', cleanedAssetId: 'clean_702' });
      updateShopBatchItem(bId, '700003', { status: 'skipped' });
      updateShopBatchItem(bId, '700004', { status: 'cleaned', cleanedAssetId: 'clean_704' });
      updateShopBatchItem(bId, '700005', { status: 'cleaned', cleanedAssetId: 'clean_705' });

      setPendingShopContext({
        shopUrl: 'https://shopee.vn/shop/777001',
        shopId: '777001',
        shopName: 'Áo Dài Vân An',
        keyword: 'áo dài',
        gender: 'female',
        slot: 'dress',
        count: 2,
        targetBatchId: bId,
        targetBatchName: 'Áo Dài Vân An',
        replaceItemIds: ['700001', '700003'],
      });

      // Nếu vô tình gửi lại SP lỗi 700001 từ trang chi tiết -> từ chối trùng ID
      const dupSingle = updateShopBatchItemImages({
        itemId: '700001',
        shopId: '777001',
        images: ['https://down-vn.img.susercontent.com/file/p701'],
      });
      assert.equal(dupSingle.ok, false);
      assert.equal(dupSingle.reason, 'empty');

      // Gửi bù 1 mẫu mới trước từ shop khác hoặc trang chi tiết -> bù vào vị trí #1, giảm count chờ từ 2 xuống 1
      const refillPart1 = updateShopBatchItemImages({
        itemId: '800001',
        shopId: '888002',
        title: 'Áo dài Bù Số 1',
        images: ['https://down-vn.img.susercontent.com/file/p801'],
      });
      assert.equal(refillPart1.ok, true);
      assert.equal(refillPart1.mode, 'refilled');
      assert.equal(refillPart1.batch.items[0].itemId, '800001', 'thế đúng chỗ #1');
      assert.equal(refillPart1.batch.items[0].status, 'pending_clean');
      assert.equal(refillPart1.batch.items[1].cleanedAssetId, 'clean_702', 'giữ nguyên #2 đã làm sạch');
      assert.equal(refillPart1.batch.items[2].status, 'skipped', 'vị trí #3 vẫn đang chờ bù');
      assert.equal(getShopPickerContext().pending?.count, 1, 'tự giảm số mẫu cần bù xuống còn 1');

      // Gửi bù tiếp từ shop list (cố tình trộn cả 700001/700003 lỗi + 800001 đã bù + 800002/800003 mới)
      const refillPart2 = createShopBatchFromItems({
        shopId: '777001',
        items: [
          { itemId: '700001', shopId: '777001', title: 'Quần lụa lỗi cũ', sold: 99999, images: ['https://down-vn.img.susercontent.com/file/p701'] },
          { itemId: '700003', shopId: '777001', title: 'Kẹp tóc lỗi cũ', sold: 88888, images: ['https://down-vn.img.susercontent.com/file/p703'] },
          { itemId: '800001', shopId: '888002', title: 'Đã bù trước đó', sold: 77777, images: ['https://down-vn.img.susercontent.com/file/p801'] },
          { itemId: '800002', shopId: '777001', title: 'Áo dài Lụa Mới Nhất', sold: 6500, images: ['https://down-vn.img.susercontent.com/file/p802'] },
          { itemId: '800003', shopId: '777001', title: 'Áo dài Dư', sold: 1000, images: ['https://down-vn.img.susercontent.com/file/p803'] },
        ],
      });
      assert.equal(refillPart2.ok, true);
      assert.equal(refillPart2.mode, 'refilled');
      assert.equal(refillPart2.addedCount, 1);
      assert.equal(refillPart2.remainingSkippedCount, 0);
      assert.equal(refillPart2.skippedDuplicateCount, 3, 'lọc đúng 2 ID lỗi + 1 ID đã bù');
      assert.deepEqual(
        refillPart2.batch.items.map((x) => x.itemId),
        ['800001', '700002', '800002', '700004', '700005'],
        'thay đúng #1 và #3 tại chỗ, giữ nguyên #2/#4/#5 và không trùng bất kỳ ID lỗi nào',
      );
      assert.equal(refillPart2.batch.items[1].cleanedAssetId, 'clean_702');
      assert.equal(refillPart2.batch.items[3].cleanedAssetId, 'clean_704');
      assert.equal(refillPart2.batch.items[4].cleanedAssetId, 'clean_705');
      assert.equal(getShopPickerContext().pending, null, 'bù đủ 2/2 -> tự tắt chế độ bù');
      const allUsed = collectUsedShopeeItemIds();
      assert.ok(allUsed.has('700001') && allUsed.has('700003'), '2 ID lỗi vẫn bị khoá vĩnh viễn trong chống trùng');
    }
    console.log('  ✔ bù 2 mẫu vào đúng vị trí #1/#3, giữ #2/#4/#5 và chặn trùng 100% ID bị bỏ qua');

    console.log('\n▶ Test 5: Chọn thủ công ngoài shop (nhiều shopId khác nhau, preserveOrder, lọc trùng & bật bù không cần link shop)');
    {
      resetBackgroundCursor('anh-model', 0);
      clearPendingShopContext();
      // Giả lập có pendingShopContext cũ từ 1 shop khác trước đó — chọn thủ công nhiều shop không được dính shopId cũ
      setPendingShopContext({
        shopUrl: 'https://shopee.vn/shop/89827530',
        shopId: '89827530',
        keyword: 'áo dài cũ',
        gender: 'female',
        slot: 'dress',
        count: 5,
      });

      const manualRes = createShopBatchFromItems({
        source: 'chrome_extension_manual',
        preserveOrder: true,
        shopId: null,
        shopUrl: 'https://shopee.vn/search?keyword=vay',
        shopName: 'Chọn thủ công · váy',
        keyword: 'váy',
        gender: 'female',
        slot: 'dress',
        count: 3,
        items: [
          { itemId: '100001', shopId: '901', title: 'Mẫu trùng history', sold: 99999, images: ['https://down-vn.img.susercontent.com/file/dup'] },
          { itemId: '900001', shopId: '901', title: 'Váy lụa chọn #1', sold: 10, images: ['https://down-vn.img.susercontent.com/file/m901'] },
          { itemId: '900002', shopId: '902', title: 'Váy hoa chọn #2', sold: 5000, images: ['https://down-vn.img.susercontent.com/file/m902'] },
          { itemId: '900003', shopId: '903', title: 'Váy midi chọn #3', sold: 200, images: ['https://down-vn.img.susercontent.com/file/m903'] },
        ],
      });
      assert.equal(manualRes.ok, true);
      assert.equal(manualRes.batch.source, 'chrome_extension_manual');
      assert.equal(manualRes.batch.shopId, null, 'lô gom từ nhiều shop không gắn cứng 1 shopId');
      assert.equal(manualRes.batch.shopName, 'Chọn thủ công · váy');
      assert.equal(manualRes.batch.modelName, 'kol-nu.jpg');
      assert.equal(manualRes.batch.backgroundRange, '#1–#3/8');
      assert.equal(manualRes.skippedDuplicateCount, 1);
      assert.deepEqual(
        manualRes.batch.items.map((x) => x.itemId),
        ['900001', '900002', '900003'],
        'giữ nguyên thứ tự người dùng đã chọn thay vì đảo theo lượt bán',
      );
      assert.deepEqual(
        manualRes.batch.items.map((x) => ({ shopId: x.shopId, url: x.url })),
        [
          { shopId: '901', url: 'https://shopee.vn/product/901/900001' },
          { shopId: '902', url: 'https://shopee.vn/product/902/900002' },
          { shopId: '903', url: 'https://shopee.vn/product/903/900003' },
        ],
      );
      const histById = new Map((db.shopeeHistory || []).map((h) => [h.itemId, h]));
      assert.equal(histById.get('900001')?.shopUrl, 'https://shopee.vn/shop/901');
      assert.equal(histById.get('900002')?.shopUrl, 'https://shopee.vn/shop/902');
      assert.equal(histById.get('900003')?.shopUrl, 'https://shopee.vn/shop/903');

      const fb = buildManualRefillFallback(manualRes.batch, { count: 1 });
      assert.equal(fb.ok, true);
      assert.equal(fb.openUrl, 'https://shopee.vn/search?keyword=vay');

      const repManual = await replaceShopBatchItem(manualRes.batch.id, '900002');
      assert.equal(repManual.ok, false);
      assert.equal(repManual.reason, 'useExtension');
      assert.equal(repManual.targetBatchId, manualRes.batch.id);
      assert.equal(repManual.openUrl, 'https://shopee.vn/search?keyword=vay');
      assert.equal(getShopPickerContext().pending?.targetBatchId, manualRes.batch.id);
      assert.deepEqual(getShopPickerContext().pending?.replaceItemIds, ['900002']);
      assert.ok(collectUsedShopeeItemIds().has('900002'));
    }
    console.log('  ✔ chọn thủ công nhiều shop giữ đúng thứ tự, lọc trùng ID, lưu lịch sử từng shop và bật bù hợp lệ');
    console.log('\n🎉 TẤT CẢ BÀI TEST EXTENSION SHOPEE PICKER ĐÃ ĐẠT!');
  } finally {
    await new Promise((r) => setTimeout(r, 200));
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('\n❌ TEST THẤT BẠI:', err);
  process.exit(1);
});
