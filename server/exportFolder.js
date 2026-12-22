// Tự động gom ảnh kết quả (.jpg sạch theo thứ tự 01..N) của từng đợt chạy / concept vào 1 thư mục riêng
// trong data/export-slides/<YYYY-MM-DD>_<TenConcept>_<runId>/ để mở nhanh trên máy tính và đăng thẳng lên TikTok / Facebook.
import fs from 'node:fs';
import path from 'node:path';
import { db, save, DIRS } from './db.js';
import { codedImagesOf } from './productExport.js';
import { ensureTikTokJpeg } from './zernio.js';

function slugifyFolderPart(text, maxLen = 44) {
  const s = String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen)
    .replace(/-+$/, '');
  return s || 'concept';
}

function datePrefixOf(ts) {
  const d = new Date(ts || Date.now());
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function resolveRunFolderLabel(run) {
  // 1. Nếu là đợt chạy Sao chép Concept FB -> lấy tên Concept FB gốc
  if (run?.inputs?.fbConceptId) {
    const c = (db.fbConcepts || []).find((x) => x.id === run.inputs.fbConceptId);
    if (c?.title) return c.title;
  }
  // 2. Nếu run có tên riêng
  if (run?.name && String(run.name).trim()) return run.name.trim();
  // 3. Nếu là đợt chạy Lookbook ảnh -> lấy tên sản phẩm đầu tiên hoặc tên workflow
  if (run?.products) {
    const firstProd = Object.values(run.products).find((p) => p?.name);
    if (firstProd?.name) return firstProd.name;
  }
  const wfMap = {
    'anh-model': 'Anh-Model-Nu',
    'anh-model-nam': 'Anh-Model-Nam',
    'fb-concept-nu': 'FB-Concept-Nu',
    'fb-concept-nam': 'FB-Concept-Nam',
    'bikini-concept': 'Bikini-Concept',
    'anh-ngoai-nu': 'Anh-Ngoai-Nu',
    'anh-ngoai-nam': 'Anh-Ngoai-Nam',
  };
  return wfMap[run?.workflow] || run?.workflow || 'Bo-Anh';
}

/**
 * Đường dẫn tuyệt đối cố định cho thư mục ảnh đăng của 1 đợt chạy / concept.
 * Nếu đợt chạy đã từng lưu đường dẫn cũ trong data/export-slides thì dùng lại đúng thư mục đó.
 */
export function runExportFolderPath(run) {
  const existing = run?.exportFolder?.path;
  if (existing && path.resolve(existing).toLowerCase().startsWith(path.resolve(DIRS.exportSlides).toLowerCase())) {
    return existing;
  }
  const datePart = datePrefixOf(run?.createdAt);
  const slug = slugifyFolderPart(resolveRunFolderLabel(run));
  const shortId = String(run?.id || 'run').slice(0, 6);
  return path.join(DIRS.exportSlides, `${datePart}_${slug}_${shortId}`);
}

/**
 * Lấy danh sách ảnh kết quả đã hoàn thành của 1 đợt chạy theo đúng thứ tự slide 01..N.
 */
export function getRunDoneImageSlides(run, { useCoded = true } = {}) {
  const jobsMap = run?.stages?._jobs || {};
  const codedMap = Object.fromEntries(codedImagesOf(run).map((c) => [c.outfitKey, c]));
  return Object.entries(jobsMap)
    .filter(([k]) => k.startsWith('render:'))
    .map(([key, jid]) => ({ key, job: db.jobs.find((j) => j.id === jid) }))
    .filter((x) => x.job?.status === 'done' && x.job.type === 'image' && x.job.outputPath && fs.existsSync(x.job.outputPath))
    .sort((a, b) => (a.job.meta?.outfitIndex ?? 0) - (b.job.meta?.outfitIndex ?? 0) || a.key.localeCompare(b.key, undefined, { numeric: true }))
    .map(({ key, job }) => {
      const outfitId = job.meta?.outfitId;
      const coded = outfitId ? codedMap[outfitId] : null;
      const codedPath = useCoded && coded?.current?.path && fs.existsSync(coded.current.path) ? coded.current.path : null;
      return {
        key,
        outfitId,
        codes: coded?.codes || [],
        filePath: codedPath || job.outputPath,
        label: job.videoLabel || outfitId || 'slide',
      };
    });
}

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

/**
 * Đồng bộ toàn bộ ảnh đã hoàn thành của 1 đợt chạy vào thư mục riêng `data/export-slides/<folder>/`
 * ở định dạng .jpg sắc nét, đánh số 01..N sạch sẽ (chỉ chứa đúng ảnh để Ctrl+A đăng TikTok / Facebook ngay).
 */
export async function syncRunExportFolder(run, { useCoded = true, format = 'jpg' } = {}) {
  if (!run) throw new Error('Không tìm thấy đợt chạy');
  const slides = getRunDoneImageSlides(run, { useCoded });
  const dirPath = runExportFolderPath(run);
  if (!slides.length) {
    return { dirPath, count: 0, files: [], updatedAt: run.exportFolder?.updatedAt || null };
  }

  fs.mkdirSync(dirPath, { recursive: true });

  // Dọn ảnh cũ trong thư mục trước khi chép bộ mới nhất (tránh sót ảnh thừa hoặc ảnh cũ chưa xoá sao/mã)
  try {
    for (const name of fs.readdirSync(dirPath)) {
      if (IMAGE_EXTS.has(path.extname(name).toLowerCase())) {
        try { fs.unlinkSync(path.join(dirPath, name)); } catch {}
      }
    }
  } catch {}

  const asJpg = format !== 'png';
  const written = [];
  for (let i = 0; i < slides.length; i++) {
    const it = slides[i];
    const src = asJpg ? await ensureTikTokJpeg(it.filePath) : it.filePath;
    const ext = path.extname(src).toLowerCase() || (asJpg ? '.jpg' : '.png');
    const codeTag = (it.codes.length ? it.codes.join('_') : it.outfitId || `slide_${i + 1}`)
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 48);
    const filename = `${String(i + 1).padStart(2, '0')}-${codeTag}${ext}`;
    const dest = path.join(dirPath, filename);
    fs.copyFileSync(src, dest);
    written.push(filename);
  }

  const updatedAt = Date.now();
  run.exportFolder = {
    path: dirPath,
    count: written.length,
    useCoded: !!useCoded,
    updatedAt,
  };
  save();

  return { dirPath, count: written.length, files: written, updatedAt };
}
