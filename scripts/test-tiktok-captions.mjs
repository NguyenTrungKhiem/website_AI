// Kiểm thử nhận diện loại trang phục & sinh tiêu đề/caption TikTok Slide ngắn (~60 ký tự) + hashtag chung.
import assert from 'node:assert/strict';
import {
  CAPTION_CATEGORIES,
  DEFAULT_TIKTOK_HASHTAGS,
  buildSlidePostCopy,
  composeSlideCaption,
  detectPackCategory,
  formatTemplateText,
} from '../web/src/tiktokCaptions.js';

const mkSlide = (id, title, { slot = 'set', code = null, label = null } = {}) => ({
  key: `render:${id}`,
  label: label || `Bộ ${id}: ${title}`,
  codes: code ? [code] : [],
  code,
  outfitItems: { [slot]: `asset_${id}` },
});

const mkAsset = (id, title) => ({
  id: `asset_${id}`,
  name: `${title} (Flow)`,
  product: { title },
});

console.log('▶ Test 1: Độ dài mọi mẫu tiêu đề (~60 ký tự) & hashtag mặc định');
assert.equal(DEFAULT_TIKTOK_HASHTAGS, '#thoitrang #outfit #trending #tet2027 #fyp');
assert.equal(CAPTION_CATEGORIES.length, 11);
for (const cat of CAPTION_CATEGORIES) {
  assert.ok(cat.templates.length >= 4, `${cat.id} phải có ít nhất 4 mẫu`);
  for (const tpl of cat.templates) {
    const txt = formatTemplateText(tpl, { count: 5 });
    assert.ok(txt.length >= 40 && txt.length <= 72, `"${txt}" (${txt.length} ký tự) vượt khoảng 40–72 ký tự`);
    assert.ok(!txt.includes('{n}'), 'phải thay thế {n} bằng số slide');
  }
}
console.log('  ✔ Tất cả 11 nhóm & 47 mẫu tiêu đề đều gọn (40–72 ký tự) và đúng chuẩn');

console.log('\n▶ Test 2: Nhận diện chính xác từng loại mặt hàng từ tên sản phẩm Shopee');
{
  const assets = [
    mkAsset('ad1', 'Áo dài gấm lụa thêu hoa tay lỡ'),
    mkAsset('ad2', 'Áo dài cách tân 4 tà du xuân'),
    mkAsset('sx1', 'SIMIHOUSE Váy Body Sườn Xám V51 Thun Ép Nhung'),
    mkAsset('sx2', 'Váy body sườn xám thun ép nhung cao cấp V53'),
    mkAsset('sx3', 'Sườn xám cách tân xẻ tà quyến rũ'),
    mkAsset('vd1', 'Váy body len gân dáng xoè tay ngắn'),
    mkAsset('vd2', 'Váy body sát nách viền cột tà thun tăm'),
    mkAsset('vd3', 'SIMI.STUDIO Váy Body Lưới Trơn Xoắn Vai Cột Eo V026'),
    mkAsset('cv1', 'Chân váy xếp ly chữ A lưng cao'),
    mkAsset('cv2', 'Chân váy midi dáng dài xẻ tà'),
    mkAsset('db1', 'Set đồ bộ lụa mặc nhà cao cấp'),
    mkAsset('db2', 'Đồ bộ tiểu thư áo kiểu quần ống suông'),
    mkAsset('ak1', 'Áo khoác blazer dạ tweed 2 lớp'),
    mkAsset('ak2', 'Áo khoác cardigan len mỏng Hàn Quốc'),
    mkAsset('sm1', 'Áo sơ mi nam form rộng chống nhăn'),
    mkAsset('sm2', 'Áo sơ mi lụa tay dài công sở'),
    mkAsset('pl1', 'Áo polo nam cổ bẻ vải cá sấu'),
    mkAsset('pl2', 'Áo thun cotton 2 chiều basic'),
    mkAsset('q1', 'Quần jean ống rộng hack dáng'),
    mkAsset('q2', 'Quần tây nam ống suông co giãn'),
  ];

  assert.equal(detectPackCategory([mkSlide('ad1', ''), mkSlide('ad2', '')], { assets }), 'aodai');
  assert.equal(detectPackCategory([mkSlide('sx1', ''), mkSlide('sx2', ''), mkSlide('sx3', '')], { assets }), 'suonxam');

  // Bộ 5 váy trộn 3 váy body + 2 váy sườn xám (giống run thực tế) -> nhận diện vay_dam
  assert.equal(
    detectPackCategory([mkSlide('vd1', ''), mkSlide('sx1', ''), mkSlide('vd2', ''), mkSlide('sx2', ''), mkSlide('vd3', '')], { assets }),
    'vay_dam',
  );

  // Label chứa chữ "ĐỒ BỘ:" (nhãn slot) không được nhận nhầm sang do_bo khi không có asset
  assert.equal(
    detectPackCategory([
      { key: 'r1', label: 'Bộ 2: ĐỒ BỘ: SIMIHOUSE Váy Body Sườn Xám V51', outfitItems: { set: 'missing' } },
      { key: 'r2', label: 'Bộ 3: ĐỒ BỘ: Váy body sườn xám cao cấp V53', outfitItems: { set: 'missing' } },
    ]),
    'suonxam',
  );

  assert.equal(detectPackCategory([mkSlide('cv1', ''), mkSlide('cv2', '')], { assets }), 'chan_vay');
  assert.equal(detectPackCategory([mkSlide('db1', ''), mkSlide('db2', '')], { assets }), 'do_bo');
  assert.equal(detectPackCategory([mkSlide('ak1', ''), mkSlide('ak2', '')], { assets, slot: 'jacket' }), 'ao_khoac');
  assert.equal(detectPackCategory([mkSlide('sm1', ''), mkSlide('sm2', '')], { assets, slot: 'top', gender: 'male' }), 'ao_somi');
  assert.equal(detectPackCategory([mkSlide('pl1', ''), mkSlide('pl2', '')], { assets, slot: 'top', gender: 'male' }), 'ao_polo_thun');
  assert.equal(detectPackCategory([mkSlide('q1', ''), mkSlide('q2', '')], { assets, slot: 'bottom' }), 'quan');

  // Trộn nhiều loại ở tab Nam -> nam_outfit; tab Nữ -> general
  assert.equal(
    detectPackCategory([mkSlide('sm1', ''), mkSlide('q2', ''), mkSlide('ak1', '')], { assets, gender: 'male' }),
    'nam_outfit',
  );
  assert.equal(
    detectPackCategory([mkSlide('ad1', ''), mkSlide('q1', ''), mkSlide('ak1', '')], { assets, gender: 'female' }),
    'general',
  );
}
console.log('  ✔ Nhận diện chuẩn xác cả 11 nhóm sản phẩm và không nhầm slot "ĐỒ BỘ:"');

console.log('\n▶ Test 3: buildSlidePostCopy ghép mã SP, thay {n}, xoay mẫu & gắn hashtag chung');
{
  const pack = [
    mkSlide('ad1', 'Áo dài gấm lụa', { code: 'AODAI_01' }),
    mkSlide('ad2', 'Áo dài cách tân', { code: 'AODAI_02' }),
    mkSlide('ad3', 'Áo dài gấm lụa 2', { code: 'AODAI_01' }),
    mkSlide('ad4', 'Áo dài tơ tằm', { code: 'AODAI_03' }),
  ];
  const assets = [
    mkAsset('ad1', 'Áo dài gấm lụa'),
    mkAsset('ad2', 'Áo dài cách tân'),
    mkAsset('ad3', 'Áo dài gấm lụa 2'),
    mkAsset('ad4', 'Áo dài tơ tằm'),
  ];
  const copy0 = buildSlidePostCopy(pack, { packIndex: 0, assets });
  const copy1 = buildSlidePostCopy(pack, { packIndex: 1, assets });

  assert.equal(copy0.categoryId, 'aodai');
  assert.ok(copy0.title.startsWith('4 mẫu áo dài'), `phải thay {n} thành 4 (thực tế: "${copy0.title}")`);
  assert.notEqual(copy0.title, copy1.title, 'Bài 1 và Bài 2 tự xoay sang mẫu khác nhau');
  assert.ok(copy0.caption.includes('🏷️ Mã sản phẩm: AODAI_01 · AODAI_02 · AODAI_03'));
  assert.ok(copy0.caption.includes(copy0.title));
  assert.ok(copy0.caption.endsWith('#thoitrang #outfit #trending #tet2027 #fyp'));

  const customCap = composeSlideCaption(pack, { title: 'Tiêu đề tự sửa', hashtags: '#thoitrang #tet2027' });
  assert.equal(customCap, '🏷️ Mã sản phẩm: AODAI_01 · AODAI_02 · AODAI_03\nTiêu đề tự sửa\n#thoitrang #tet2027');
}
console.log('  ✔ buildSlidePostCopy & composeSlideCaption hoạt động chính xác');

console.log('\n🎉 TẤT CẢ BÀI TEST TIÊU ĐỀ & CAPTION TIKTOK SLIDE ĐÃ ĐẠT!');
