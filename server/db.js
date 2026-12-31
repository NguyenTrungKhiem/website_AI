// Lưu trữ đơn giản bằng file JSON (data/db.json). Đủ cho 1 người dùng chạy local.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// DATA_DIR=<thư mục> (biến môi trường) để chạy thử với dữ liệu riêng, không đụng data/ thật
export const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.resolve(import.meta.dirname, '../data');
export const DIRS = {
  sources: path.join(DATA_DIR, 'sources'),
  clips: path.join(DATA_DIR, 'clips'),
  assets: path.join(DATA_DIR, 'assets'),
  cleanedBackgrounds: path.join(DATA_DIR, 'cleaned-backgrounds'),
  outputs: path.join(DATA_DIR, 'outputs'),
  audio: path.join(DATA_DIR, 'audio'),
  merged: path.join(DATA_DIR, 'merged'),
  tmp: path.join(DATA_DIR, 'tmp'),
  fbConcepts: path.join(DATA_DIR, 'fb-concepts'),
  exportSlides: path.join(DATA_DIR, 'export-slides'),
  videoMotions: path.join(DATA_DIR, 'video-motions'),
  bin: path.join(DATA_DIR, 'bin'),
};
for (const d of Object.values(DIRS)) fs.mkdirSync(d, { recursive: true });

const DB_FILE = path.join(DATA_DIR, 'db.json');

const DEFAULT_SETTINGS = {
  engine: 'flow', // flow = tự động hoá Google Flow (dùng credit Flow) | mock = engine giả để thử quy trình
  flowResolution: '720p', // 360p rẻ hơn 1 nửa credit
  // Tải video về: '1080p' = mục "1080p Upscaled" của Flow (chờ lâu hơn, Flow tính thêm credit — menu ghi "· 5 credits") | '720p' = bản gốc
  flowVideoDownload: '1080p',
  flowVideoModel: 'Omni 1.1 Flash', // 'Omni 1.2 Flash' | 'Omni 1.1 Flash' | 'Veo 3.1 - Fast' | 'Veo 3.1 - Quality' | 'Veo 3.1 - Lite'
  flowImageModel: 'Nano Banana 3', // 'Nano Banana 3' | 'Nano Banana 2.1' | 'Nano Banana 3 Pro' | 'Nano Banana 2' | 'Nano Banana Pro' | 'Nano Banana'
  flowImageQuality: '2K', // '2K' | '1K' — chỉ áp dụng khi chọn Nano Banana 3 (Nano Banana 2.1 không có tuỳ chọn này trên bảng Flow)
  flowDuration: '10s',
  flowVideoAudio: 'flow', // công tắc "Trả về video không có âm thanh" của Flow: 'flow' = để nguyên | 'mute' = bật (video câm) | 'sound' = tắt (có âm thanh) // '10s' | '8s' | '6s' | '4s'
  flowProjectUrl: '', // dự án Flow dùng chung, tự tạo lần đầu
  flowAutoAgree: false, // người dùng tự bật: tự bấm "I agree" ở hộp thoại "Rights to use" mỗi lần tải lên
  museWebUrl: 'https://muse.ai/', // URL nền tảng tạo video Muse AI (Playwright, profile data/muse-chrome, port 9338)
  aspectRatio: '9:16',
  // Cookie phiên đăng nhập affiliate.shopee.vn (dán từ DevTools) để server gọi thẳng API hoa hồng offer/product, không cần
  // mở tab Chrome (shopeeAffiliate.js). Chỉ lưu trên máy này (data/db.json). Trống = dùng tab affiliate.shopee.vn trong Chrome Flow.
  shopeeAffiliateCookie: '',
  shopeeAffiliateCookieLoadedHash: '', // hash chuỗi cookie đã nạp vào Chrome Flow (để khởi động lại server không nạp đè phiên đang tốt)
  geminiApiKey: '', // Google AI Studio key để làm sạch tên, trích xuất tính năng và chuẩn hóa giá sản phẩm TMĐT
  geminiModel: 'gemini-3.8-flash',
  productCleanPrompt: '', // prompt tạo lại ảnh sản phẩm sạch; trống = mặc định (server/prompts.js)
  zernioApiKey: '', // API key từ Zernio để kết nối và lên lịch đăng đa nền tảng
  removeWatermark: true, // Tự động xoá logo Gemini / Google Flow khi ghép video
  autoCleanGeminiWatermark: true, // Tự động xoá sạch ngôi sao Gemini không làm mờ trên mọi ảnh Flow tải về (Reverse-Alpha)
  watermarkMode: 'unblend', // 'unblend' (khử ngược Alpha không mờ) | 'brand' (đè logo riêng) | 'delogo' (nội suy cũ) | 'off'
  watermarkEngineVersion: 2, // Đánh dấu nâng cấp 1 lần từ 'delogo' cũ sang 'unblend' không làm mờ
  watermarkType: 'text', // 'text' | 'image'
  watermarkText: '', // ví dụ '@bubine1601' hoặc tên Shop
  watermarkImageId: '', // ID của ảnh logo trong thư viện assets
  watermarkFontSize: 20, // kích thước chữ mặc định
  motionTemplate: '', // trống = dùng prompt mẫu mặc định (server/prompts.js)
  backgroundTemplate: '',
  workflows: {}, // prompt mẫu người dùng đã sửa cho từng quy trình: { dancing: { prompts: { background: '...' } } }
  publicBaseUrl: '', // URL public (ngrok/cloudflared) — Threads cần để tải video
  youtube: { clientId: '', clientSecret: '', refreshToken: '', privacy: 'private' },
  facebook: { pageId: '', pageToken: '' },
  instagram: { igUserId: '', accessToken: '' },
  threads: { userId: '', accessToken: '' },
  tiktok: { accessToken: '', privacy: 'SELF_ONLY' },
  tiktokShop: {
    enabled: false,
    defaultLink: '',
    defaultCta: '🛒 Xem ngay sản phẩm trong giỏ hàng hoặc tại:',
    autoAppendCaption: true,
    postMode: 'draft', // 'draft' | 'direct'
  },
};

// codes: sổ mã sản phẩm (VAY_01, AO_02…) đã cấp cho ảnh mặt trước hoặc nhập từ file .txt (xem productCodes.js)
// shopeeHistory: lịch sử itemId Shopee đã gom / dùng / bỏ qua (chống trùng tuyệt đối giữa các lần chạy /shop)
// shopBatches: các lô sản phẩm vừa gom từ Shop Shopee đang chờ người dùng làm sạch ảnh
// bgRotation: con trỏ xoay vòng bối cảnh tăng dần cho từng tab ({ [workflowId]: { cursor, lastPickedIds, updatedAt } })
// fbConcepts: kho Concept bài post Facebook đã bóc tách & phân tích (tách biệt từng bộ Nam / Nữ)
// videoMotions: kho Chuyển động video mẫu từ TikTok / Facebook (tách biệt từng bộ Nam / Nữ)
const EMPTY = { settings: DEFAULT_SETTINGS, sources: [], clips: [], assets: [], jobs: [], audios: [], merges: [], posts: [], runs: [], codes: [], shopeeHistory: [], shopBatches: [], bgRotation: {}, fbConcepts: [], videoMotions: [] };

// Cài đặt của Gemini API cũ (đã bỏ) -> xoá khỏi db.json cũ
const REMOVED_SETTINGS = ['resolution', 'task', 'imageModel', 'concurrency'];

const DATA_SUBDIR_RE = /^(?:[A-Za-z]:[\\/]|\/).*?[\\/]data[\\/]((?:sources|clips|assets|cleaned-backgrounds|outputs|audio|merged|tmp|fb-concepts|export-slides|video-motions)(?:[\\/].*)?)$/i;

function relocatePath(str) {
  const m = str.match(DATA_SUBDIR_RE);
  if (!m) return str;
  const rel = m[1].replace(/[\\/]+/g, path.sep);
  const candidate = path.join(DATA_DIR, rel);
  if (candidate.toLowerCase() === str.toLowerCase()) return str;
  if (fs.existsSync(candidate) || !fs.existsSync(str)) return candidate;
  return str;
}

function relocateDataPaths(node) {
  let changed = false;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      const v = node[i];
      if (typeof v === 'string') {
        const next = relocatePath(v);
        if (next !== v) { node[i] = next; changed = true; }
      } else if (v && typeof v === 'object') {
        if (relocateDataPaths(v)) changed = true;
      }
    }
  } else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (typeof v === 'string') {
        const next = relocatePath(v);
        if (next !== v) { node[k] = next; changed = true; }
      } else if (v && typeof v === 'object') {
        if (relocateDataPaths(v)) changed = true;
      }
    }
  }
  return changed;
}

let relocatedOnLoad = false;

function load() {
  if (!fs.existsSync(DB_FILE)) return structuredClone(EMPTY);
  const data = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  relocatedOnLoad = relocateDataPaths(data);
  const settings = deepMerge(structuredClone(DEFAULT_SETTINGS), data.settings || {});
  for (const k of REMOVED_SETTINGS) delete settings[k];
  if (settings.engine !== 'mock') settings.engine = 'flow';
  // Nâng cấp 1 lần cho db.json cũ: đổi chế độ mặc định video từ 'delogo' (làm mờ) sang 'unblend' (khử ngược Alpha sắc nét)
  if ((data.settings?.watermarkEngineVersion || 0) < 2) {
    if (settings.watermarkMode === 'delogo') settings.watermarkMode = 'unblend';
    settings.watermarkEngineVersion = 2;
    relocatedOnLoad = true;
  }
  return { ...structuredClone(EMPTY), ...data, settings };
}

function deepMerge(base, extra) {
  for (const [k, v] of Object.entries(extra)) {
    base[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object'
      ? deepMerge(base[k], v)
      : v;
  }
  return base;
}

export const db = load();

let saveTimer = null;
export function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DB_FILE);
  }, 100);
}
if (relocatedOnLoad) save();

export function updateSettings(patch) {
  deepMerge(db.settings, patch);
  save();
  return db.settings;
}

// Model Omni dùng cho quy trình cần Omni (vd. Video bán hàng thời trang: thời lượng 10s/6s của Omni):
// theo "Mô hình video trên Flow" trong Cài đặt nếu đó là Omni (1.1 / 1.2…), còn Cài đặt chọn Veo thì dùng Omni 1.1 Flash
export const omniModel = () => (/omni/i.test(db.settings.flowVideoModel || '') ? db.settings.flowVideoModel : 'Omni 1.1 Flash');

export const newId = () => crypto.randomBytes(6).toString('hex');

// Đường dẫn file trong data/ -> URL /media/... cho trình duyệt
export function mediaUrl(absPath) {
  if (!absPath) return null;
  return '/media/' + path.relative(DATA_DIR, relocatePath(absPath)).split(path.sep).join('/');
}
