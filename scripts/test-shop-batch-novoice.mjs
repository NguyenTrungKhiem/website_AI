// Test kiểm tra tích hợp Gom sản phẩm Shopee (ShopBatchPanel) cho Video bán hàng thời trang không voice (Nữ & Nam).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-novoice-test-'));
process.env.DATA_DIR = TMP_DATA;

const { resolveShopRequestArgs, buildShopBestSellersUrl } = await import('../server/shopeeShopCrawler.js');
const { getLookbookAutoSetup } = await import('../server/lookbookAutoSetup.js');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (e) {
    console.error(`FAIL: ${name} ->`, e.message);
    process.exitCode = 1;
  }
}

try {
  test('1. resolveShopRequestArgs hỗ trợ video-thoi-trang-khong-voice (Nữ)', () => {
    const args = resolveShopRequestArgs({
      command: '/shop https://shopee.vn/shop/89827530 /aodai 2',
      workflowId: 'video-thoi-trang-khong-voice',
      gender: 'female',
    });
    assert.equal(args.workflowId, 'video-thoi-trang-khong-voice');
    assert.equal(args.resolvedGender, 'female');
    assert.equal(args.resolvedCount, 2);

    const url = buildShopBestSellersUrl({
      command: '/shop https://shopee.vn/shop/89827530 /aodai 2',
      workflowId: 'video-thoi-trang-khong-voice',
      gender: 'female',
    });
    assert.equal(url.ok, true);
    assert.ok(url.openUrl.includes('shopee.vn'));
  });

  test('2. resolveShopRequestArgs hỗ trợ video-thoi-trang-khong-voice-nam (Nam)', () => {
    const args = resolveShopRequestArgs({
      command: '/shop https://shopee.vn/shop/123456 /ao-so-mi 3',
      workflowId: 'video-thoi-trang-khong-voice-nam',
      gender: 'male',
    });
    assert.equal(args.workflowId, 'video-thoi-trang-khong-voice-nam');
    assert.equal(args.resolvedGender, 'male');
    assert.equal(args.resolvedCount, 3);
  });

  test('3. Hồi quy các workflow cũ (anh-model, fb-concept-nu, bikini-concept)', () => {
    assert.equal(
      resolveShopRequestArgs({ workflowId: 'anh-model', gender: 'female' }).workflowId,
      'anh-model',
    );
    assert.equal(
      resolveShopRequestArgs({ workflowId: 'anh-model-nam', gender: 'male' }).workflowId,
      'anh-model-nam',
    );
    assert.equal(
      resolveShopRequestArgs({ workflowId: 'fb-concept-nu', gender: 'female' }).workflowId,
      'fb-concept-nu',
    );
    assert.equal(
      resolveShopRequestArgs({ workflowId: 'bikini-concept', gender: 'female' }).workflowId,
      'bikini-concept',
    );
  });

  test('4. getLookbookAutoSetup nhận đúng giới tính cho cả 2 tab Video không voice', () => {
    const f = getLookbookAutoSetup('video-thoi-trang-khong-voice', 1);
    const m = getLookbookAutoSetup('video-thoi-trang-khong-voice-nam', 1);
    assert.equal(f.gender, 'female');
    assert.equal(m.gender, 'male');
  });

  console.log(`\nSummary: ${passed}/4 tests passed.`);
} finally {
  fs.rmSync(TMP_DATA, { recursive: true, force: true });
}
process.exit(process.exitCode || 0);
