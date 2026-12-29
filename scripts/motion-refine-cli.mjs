#!/usr/bin/env node
// CLI helper cho Antigravity Skill `/cm` (motion-prompt-refiner):
// - list [--gender female|male]
// - inspect <id|latest> [--extract-fine]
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

function extractFineContactSheet(videoPath, durationSec, outPath, stepSec = 0.5) {
  if (!videoPath || !fs.existsSync(videoPath)) {
    throw new Error(`Không tìm thấy file video gốc: ${videoPath}`);
  }
  const dur = Math.max(1, Number(durationSec) || 10);
  const step = Math.max(0.25, Math.min(2, Number(stepSec) || 0.5));
  const fps = 1 / step;
  const count = Math.min(48, Math.max(4, Math.ceil(dur / step)));
  const cols = 6;
  const rows = Math.ceil(count / cols);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const fontArg = process.platform === 'win32'
    ? "fontfile='C\\:/Windows/Fonts/arial.ttf'"
    : '';
  const vf = [
    `fps=${fps.toFixed(4)}`,
    'scale=320:-2',
    `drawtext=${fontArg ? `${fontArg}:` : ''}text='%{pts\\:flt}s':x=8:y=8:fontsize=20:fontcolor=yellow:box=1:boxcolor=black@0.65`,
    `tile=${cols}x${rows}:padding=4:margin=4:color=0x111111`,
  ].join(',');
  execFileSync(ffmpegPath, [
    '-y',
    '-i', videoPath,
    '-vf', vf,
    '-frames:v', '1',
    '-q:v', '3',
    outPath,
  ], { stdio: 'pipe', windowsHide: true });
  return outPath;
}

function formatSplitSummary(rec) {
  const plan = rec?.splitPlan;
  if (!Array.isArray(plan) || !plan.length) return '1 đoạn';
  return plan.map((p, i) => `Đoạn ${i + 1}: ${p.duration} (${Number(p.origStartSec).toFixed(1)}–${Number(p.origEndSec).toFixed(1)}s, ${p.beatCount} nhịp)`).join(' | ');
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
      parts: m.recommendedOptions?.partCount || 1,
      title: String(m.title || '').slice(0, 48),
    }));
    console.table(rows);
    return;
  }

  if (cmd === 'inspect') {
    const target = args[0] || 'latest';
    const list = await loadMotions(flags.gender || '');
    if (!list.length) throw new Error('Kho chuyển động đang trống.');
    let m = null;
    if (target === 'latest') {
      m = list
        .slice()
        .sort((a, b) => (b.analyzedAt || b.updatedAt || b.createdAt || 0) - (a.analyzedAt || a.updatedAt || a.createdAt || 0))[0];
    } else {
      m = list.find((x) => x.id === target || x.id.startsWith(target));
    }
    if (!m) throw new Error(`Không tìm thấy chuyển động "${target}".`);

    let fineSheetPath = null;
    if (flags.extractFine && m.videoPath) {
      const out = path.join(path.dirname(m.videoPath), 'fine-sheet.jpg');
      fineSheetPath = extractFineContactSheet(m.videoPath, m.durationSec, out, flags.step || 0.5);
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
      hasBackView: m.hasBackView,
      hasBag: m.hasBag,
      introBaseOutfit: m.introBaseOutfit,
      holdProductIntro: m.holdProductIntro,
      startsFromBack: m.startsFromBack,
      bestBackgroundSec: m.bestBackgroundSec,
      cameraStyle: m.cameraStyle,
      backgroundDescriptionEn: m.backgroundDescriptionEn,
      videoPath: m.videoPath,
      sheetPaths: m.sheetPaths || [],
      fineSheetPath,
      splitSummary: formatSplitSummary(m.recommendedOptions),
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
      refinedBy: payload.refinedBy || 'Antigravity',
      refinedAt: payload.refinedAt || Date.now(),
    };
    const resData = await fetchJson(`${API_BASE}/api/video-motions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const updated = resData?.item || resData;
    console.log(JSON.stringify({
      ok: true,
      id: updated.id,
      title: updated.title,
      beatCount: Array.isArray(updated.beats) ? updated.beats.length : 0,
      refinedBy: updated.refinedBy,
      introBaseOutfit: updated.introBaseOutfit,
      holdProductIntro: updated.holdProductIntro,
      startsFromBack: updated.startsFromBack,
      hasBackView: updated.hasBackView,
      hasBag: updated.hasBag,
      splitSummary: formatSplitSummary(updated.recommendedOptions),
      splitPlan: updated.recommendedOptions?.splitPlan || [],
    }, null, 2));
    return;
  }

  throw new Error(`Lệnh không hợp lệ: "${cmd}". Hỗ trợ: list | inspect | apply`);
}

main().catch((err) => {
  console.error('[motion-refine-cli] LỖI:', err.message);
  process.exit(1);
});
