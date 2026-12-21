// Quy trình "Ảnh ngoài & Excel" (tách riêng Tab Nữ 'anh-ngoai-nu' và Tab Nam 'anh-ngoai-nam'):
// Nạp trực tiếp ảnh tạo từ ChatGPT / Midjourney / Canva / máy tính (0 giây, không qua Google Flow)
// để dùng đầy đủ bảng "🏷️ Mã & sản phẩm", in mã/logo tuỳ chọn, mở thư mục ảnh đăng và xuất Excel 6 cột DiamondShop.
import { MODEL_OUTFIT_SLOTS } from './anh-model-schema.js';
import { codedImagesOf, codedImagesStale, ensureCodedImages } from '../productExport.js';

export function createExternalImagesWorkflow(gender) {
  const isFemale = gender === 'female';
  const id = isFemale ? 'anh-ngoai-nu' : 'anh-ngoai-nam';
  const name = isFemale ? 'Ảnh ngoài & Excel – Nữ' : 'Ảnh ngoài & Excel – Nam';
  const slots = MODEL_OUTFIT_SLOTS[gender] || MODEL_OUTFIT_SLOTS.female;

  return {
    id,
    name,
    icon: '📤',
    noVideo: true,
    tab: { group: 'anh-ngoai', title: 'Ảnh ngoài & Excel', label: isFemale ? 'Nữ' : 'Nam' },
    description: isFemale
      ? 'Tải thẳng ảnh tạo từ ChatGPT / máy tính (đồ Nữ) vào không cần qua Google Flow: gắn mã +1 theo danh mục Nữ, lấy thông tin Shopee, in chữ/logo hoặc giữ nguyên ảnh sạch, xuất Excel 6 cột DiamondShop & mở thư mục đăng TikTok/Facebook.'
      : 'Tải thẳng ảnh tạo từ ChatGPT / máy tính (đồ Nam) vào không cần qua Google Flow: gắn mã +1 theo danh mục Nam, lấy thông tin Shopee, in chữ/logo hoặc giữ nguyên ảnh sạch, xuất Excel 6 cột DiamondShop & mở thư mục đăng TikTok/Facebook.',
    externalImagesMode: { gender },
    modelOutfits: {
      key: 'modelOutfits',
      gender,
      slots,
      stylePresets: [],
    },
    inputs: [],
    prompts: {},
    options: [],
    stages: [
      {
        id: 'render',
        label: 'Nạp ảnh từ máy',
        async run(ctx) {
          const outfits = Array.isArray(ctx.run.inputs?.modelOutfits) ? ctx.run.inputs.modelOutfits : [];
          if (!outfits.length) throw new Error('Chưa có ảnh nào trong bộ ảnh ngoài');
          const jobs = outfits
            .map((o, pos) => ctx.job(`render:${pos}:${o.id}`))
            .filter(Boolean);
          if (!jobs.length) throw new Error('Không tìm thấy ảnh đã nạp');
          return ctx.waitAll(jobs);
        },
      },
      {
        id: 'badge',
        label: 'In mã / logo lên ảnh',
        when: (run) => codedImagesOf(run).some((c) => c.wanted || c.current),
        async run(ctx) {
          await ensureCodedImages(ctx.run);
          return 'done';
        },
      },
    ],

    sync(run) {
      if (codedImagesStale(run)) {
        run.stages ||= {};
        const st = (run.stages.badge ||= { status: 'pending' });
        if (st.status !== 'pending' && st.status !== 'running') {
          st.status = 'pending';
          return true;
        }
      }
      return false;
    },
  };
}
