#!/usr/bin/env node
// CLI helper cho Antigravity Skill `/cm` (motion-prompt-refiner — Chuẩn Muse Pro, KHÔNG cần ChatGPT):
// - list [--gender female|male]
// - import <url1> [url2...] [--gender female|male] [--step 0.5]
// - inspect <id|latest|pending> [--extract-fine] [--step 0.5]
// - apply <id> <jsonFilePath>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';

const API_BASE = process.env.VIDEO_STUDIO_API || 'http://127.0.0.1:3001';
const DB_PATH = path.resolve(process.cwd(), 'data', 'db.json');

function parseArgs(argv) {
  const args = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--gender' && argv[i + 1]) {
      flags.gender = argv[++i];
    } else if (a === '--extract-fine') {
      flags.extractFine = true;
    } else if (a === '--step' && argv[i + 1]) {
      flags.step = Number(argv[++i]);
    } else {
      args.push(a);
    }
  }
  return { cmd: args[0] || 'list', args: args.slice(1), flags };
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, opts);
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${typeof data === 'string' ? data : (data?.error || JSON.stringify(data))}`);
  }
  return data;
}

async function loadMotions(gender = '') {
  try {
    const qs = gender ? `?gender=${encodeURIComponent(gender)}` : '';
    const data = await fetchJson(`${API_BASE}/api/video-motions${qs}`);
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.items)) return data.items;
  } catch {}
  if (fs.existsSync(DB_PATH)) {
    const raw = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
    const list = Array.isArray(raw?.videoMotions) ? raw.videoMotions : [];
    return gender ? list.filter((m) => m.gender === gender) : list;
  }
  return [];
}

/**
 * Cắt bộ lưới ảnh HD 4×3 (12 khung/tấm, mỗi ô rộng 360px, mốc giây vàng rõ nét)
 * giúp Antigravity soi chính xác ngón tay, ánh mắt, tóc, đạo cụ và giây cắt cảnh.
 */
function extractFineMultiSheets(videoPath, durationSec, outDir, stepSec = 0.5) {
  if (!videoPath || !fs.existsSync(videoPath)) {
    throw new Error(`Không tìm thấy file video gốc: ${videoPath}`);
  }
  const dur = Math.max(1, Number(durationSec) || 10);
  const step = Math.max(0.25, Math.min(2, Number(stepSec) || 0.5));
  const cols = 4;
  const rows = 3;
  const perSheet = cols * rows;
  const sheetDur = perSheet * step;
  const sheetCount = Math.max(1, Math.min(10, Math.ceil(dur / sheetDur)));
  const fontArg = process.platform === 'win32'
    ? "fontfile='C\\:/Windows/Fonts/arial.ttf':"
    : '';

  fs.mkdirSync(outDir, { recursive: true });
  // Xoá fine-sheet cũ để tránh lẫn tấm thừa
  for (const f of fs.readdirSync(outDir)) {
    if (/^fine-sheet-\d+\.jpg$/i.test(f)) {
      fs.rmSync(path.join(outDir, f), { force: true });
    }
  }

  const paths = [];
  for (let i = 0; i < sheetCount; i++) {
    const startSec = i * sheetDur;
    const remain = Math.max(0.4, dur - startSec);
    const segDur = Math.min(sheetDur, remain);
    const outPath = path.join(outDir, `fine-sheet-${String(i + 1).padStart(2, '0')}.jpg`);
    const fps = 1 / step;
    const vf = [
      `fps=${fps.toFixed(4)}`,
      'scale=360:-2',
      `drawtext=${fontArg}text='%{eif\\:${startSec.toFixed(2)}+t\\:d}.%{eif\\:mod(floor((${startSec.toFixed(2)}+t)*10)\\,10)\\:d}s':x=8:y=8:fontsize=22:fontcolor=yellow:box=1:boxcolor=black@0.72`,
      `tile=${cols}x${rows}:padding=4:margin=4:color=0x111111`,
    ].join(',');
    execFileSync(ffmpegPath, [
      '-y',
      '-ss', startSec.toFixed(2),
      '-t', (segDur + 0.05).toFixed(2),
      '-i', videoPath,
      '-vf', vf,
      '-frames:v', '1',
      '-q:v', '2',
      outPath,
    ], { stdio: 'pipe', windowsHide: true });
    if (fs.existsSync(outPath)) paths.push(outPath);
  }
  return paths;
}

function formatSplitSummary(plan) {
  if (!Array.isArray(plan) || !plan.length) return '1 đoạn';
  return plan.map((p, i) => {
    const label = p.labelVi ? ` [${p.labelVi}]` : '';
    const minTxt = p.minBeatSecActual != null ? `, min ${p.minBeatSecActual}s/nhịp` : '';
    return `Đoạn ${i + 1}${label}: ${p.duration} (${Number(p.origStartSec).toFixed(1)}–${Number(p.origEndSec).toFixed(1)}s, ${p.beatCount} nhịp${minTxt})`;
  }).join(' | ');
}

async function main() {
  const { cmd, args, flags } = parseArgs(process.argv.slice(2));

  if (cmd === 'list') {
    const list = await loadMotions(flags.gender || '');
    if (!list.length) {
      console.log('Chưa có mẫu chuyển động nào trong kho.');
      return;
    }
    const rows = list.map((m) => ({
      id: m.id,
      gender: m.gender,
      dur: `${Number(m.durationSec || 0).toFixed(1)}s`,
      status: m.analysisStatus || '?',
      refinedBy: m.refinedBy || '-',
      musePro: m.musePro ? 'YES' : '-',
      parts: m.recommendedOptions?.partCount || 1,
      title: String(m.title || '').slice(0, 44),
    }));
    console.table(rows);
    return;
  }

  if (cmd === 'import') {
    const urls = args.filter((u) => /^https?:\/\//i.test(u) || /tiktok\.com|facebook\.com|fb\.watch/i.test(u));
    if (!urls.length) throw new Error('Cú pháp: node scripts/motion-refine-cli.mjs import <url1> [url2...] [--gender female|male]');
    const gender = flags.gender === 'male' ? 'male' : 'female';
    let imported;
    try {
      imported = await fetchJson(`${API_BASE}/api/video-motions/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ urls, gender, analyzer: 'antigravity' }),
      });
    } catch {
      const { importVideoMotionsBatch } = await import('../server/videoMotions.js');
      imported = await importVideoMotionsBatch({ urls, gender, analyzer: 'antigravity' });
      await new Promise((r) => setTimeout(r, 250));
    }
    const step = flags.step || 0.5;
    const enriched = [];
    for (const item of (imported.items || [])) {
      const fineSheetPaths = item.videoPath
        ? extractFineMultiSheets(item.videoPath, item.durationSec, path.dirname(item.videoPath), step)
        : [];
      enriched.push({
        id: item.id,
        gender: item.gender,
        platform: item.platform,
        durationSec: item.durationSec,
        analysisStatus: item.analysisStatus,
        videoPath: item.videoPath,
        rawBgPath: item.rawBgPath,
        sheetPaths: item.sheetPaths || [],
        fineSheetPaths,
      });
    }
    console.log(JSON.stringify({ ok: enriched.length > 0, items: enriched, errors: imported.errors || [] }, null, 2));
    return;
  }

  if (cmd === 'inspect') {
    const target = args[0] || 'latest';
    const list = await loadMotions(flags.gender || '');
    if (!list.length) throw new Error('Kho chuyển động đang trống.');
    let m = null;
    if (target === 'pending') {
      m = list
        .filter((x) => x.analysisStatus === 'antigravity:pending' || x.analysisStatus === 'chatgpt-helper:pending')
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0] || null;
      if (!m) throw new Error('Không có mẫu chuyển động nào đang chờ phân tích.');
    } else if (target === 'latest') {
      m = list
        .slice()
        .sort((a, b) => (b.analyzedAt || b.updatedAt || b.createdAt || 0) - (a.analyzedAt || a.updatedAt || a.createdAt || 0))[0];
    } else {
      m = list.find((x) => x.id === target || x.id.startsWith(target));
    }
    if (!m) throw new Error(`Không tìm thấy chuyển động "${target}".`);

    let fineSheetPaths = [];
    if (flags.extractFine && m.videoPath) {
      fineSheetPaths = extractFineMultiSheets(m.videoPath, m.durationSec, path.dirname(m.videoPath), flags.step || 0.5);
    }

    const report = {
      id: m.id,
      gender: m.gender,
      platform: m.platform,
      title: m.title,
      summaryVi: m.summaryVi,
      vibe: m.vibe,
      settingType: m.settingType,
      durationSec: m.durationSec,
      analysisStatus: m.analysisStatus,
      refinedBy: m.refinedBy || null,
      refinedAt: m.refinedAt || null,
      musePro: Boolean(m.musePro),
      hasBackView: m.hasBackView,
      hasBag: m.hasBag,
      introBaseOutfit: m.introBaseOutfit,
      holdProductIntro: m.holdProductIntro,
      startsFromBack: m.startsFromBack,
      bestBackgroundSec: m.bestBackgroundSec,
      cameraStyle: m.cameraStyle,
      backgroundDescriptionEn: m.backgroundDescriptionEn,
      inSceneFramingEn: m.inSceneFramingEn || '',
      facialActingArcEn: m.facialActingArcEn || '',
      museDirectivesEn: m.museDirectivesEn || '',
      seamNotes: m.seamNotes || '',
      partPlan: m.partPlan || null,
      videoPath: m.videoPath,
      rawBgPath: m.rawBgPath,
      sheetPaths: m.sheetPaths || [],
      fineSheetPath: fineSheetPaths[0] || null,
      fineSheetPaths,
      splitSummary: formatSplitSummary(m.recommendedOptions?.museSplitPlan || m.recommendedOptions?.splitPlan),
      museSplitSummary: formatSplitSummary(m.recommendedOptions?.museSplitPlan),
      flowSplitSummary: formatSplitSummary(m.recommendedOptions?.splitPlan),
      recommendedOptions: m.recommendedOptions || null,
      beats: m.beats || [],
    };
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  if (cmd === 'apply') {
    const id = args[0];
    const jsonFile = args[1];
    if (!id || !jsonFile) throw new Error('Cú pháp: node scripts/motion-refine-cli.mjs apply <id> <jsonFilePath>');
    const absFile = path.resolve(jsonFile);
    if (!fs.existsSync(absFile)) throw new Error(`Không tìm thấy file JSON: ${absFile}`);
    const payload = JSON.parse(fs.readFileSync(absFile, 'utf8'));
    const patch = {
      ...payload,
      analysisStatus: 'done',
      analysisModel: payload.analysisModel || 'Antigravity',
      refinedBy: payload.refinedBy || 'Antigravity',
      refinedAt: payload.refinedAt || Date.now(),
    };
    const resData = await fetchJson(`${API_BASE}/api/video-motions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const updated = resData?.motion || resData?.item || resData;
    console.log(JSON.stringify({
      ok: true,
      id: updated.id,
      title: updated.title,
      analysisStatus: updated.analysisStatus,
      beatCount: Array.isArray(updated.beats) ? updated.beats.length : 0,
      refinedBy: updated.refinedBy,
      musePro: Boolean(updated.musePro),
      introBaseOutfit: updated.introBaseOutfit,
      holdProductIntro: updated.holdProductIntro,
      startsFromBack: updated.startsFromBack,
      hasBackView: updated.hasBackView,
      hasBag: updated.hasBag,
      bestBackgroundSec: updated.bestBackgroundSec,
      partPlan: updated.partPlan || null,
      splitSummary: formatSplitSummary(updated.recommendedOptions?.museSplitPlan || updated.recommendedOptions?.splitPlan),
      museSplitSummary: formatSplitSummary(updated.recommendedOptions?.museSplitPlan),
      flowSplitSummary: formatSplitSummary(updated.recommendedOptions?.splitPlan),
      museSplitPlan: updated.recommendedOptions?.museSplitPlan || [],
      splitPlan: updated.recommendedOptions?.splitPlan || [],
    }, null, 2));
    return;
  }

  throw new Error(`Lệnh không hợp lệ: "${cmd}". Hỗ trợ: list | import | inspect | apply`);
}

main().catch((err) => {
  console.error('[motion-refine-cli] LỖI:', err.message);
  process.exit(1);
});
