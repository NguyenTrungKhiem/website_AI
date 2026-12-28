import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wv-dp-test-'));
process.env.DATA_DIR = tmpDir;

try {
  const { probe } = await import('../server/ffmpeg.js');
  const {
    normalizePatchSegments,
    buildDanceDiffPrompt,
    parseDanceDiffJson,
    ensureSourceConcatVideo,
    buildCompareSheets,
    buildZoomCompareSheet,
    extractPatchGrids,
    stitchPatchedVideo,
  } = await import('../server/dancingPatch.js');

  // 1. Synthesize 4s 9:16 source MP4 (moving white box + 440Hz sine audio) & V2V MP4 (corrupted red flash at 1.0-1.8s & 2.6-3.2s)
  const srcMp4 = path.join(tmpDir, 'source.mp4');
  const renMp4 = path.join(tmpDir, 'rendered-v2v.mp4');
  execFileSync(ffmpegPath, [
    '-y',
    '-f', 'lavfi', '-i', 'color=c=navy:s=540x960:d=4:r=30',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
    '-vf', "drawbox=x='40+90*t':y='180+80*sin(t*3)':w=100:h=180:color=white:t=fill",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k',
    '-shortest', srcMp4,
  ], { stdio: 'ignore', windowsHide: true });

  execFileSync(ffmpegPath, [
    '-y',
    '-f', 'lavfi', '-i', 'color=c=navy:s=540x960:d=4:r=30',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
    '-vf', "drawbox=x='40+90*t':y='180+80*sin(t*3)':w=100:h=180:color=white:t=fill,drawbox=x=0:y=0:w=540:h=960:color=red@0.8:t=fill:enable='between(t,1.0,1.8)+between(t,2.6,3.2)'",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k',
    '-shortest', renMp4,
  ], { stdio: 'ignore', windowsHide: true });

  // 2. Test prompt + JSON parsing / clamping / merging
  const prompt = buildDanceDiffPrompt({ durationSec: 4, sheetCount: 1, timestamps: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5] });
  assert.ok(prompt.includes('VIDEO GỐC'));
  assert.ok(prompt.includes('VIDEO V2V'));

  const parsed = parseDanceDiffJson(`Đây là kết quả:\n\`\`\`json\n${JSON.stringify({
    summaryVi: 'Phát hiện 2 đoạn bị chớp đỏ lệch màu.',
    badSegments: [
      { startSec: 2.6, endSec: 3.2, reason: 'Chớp đỏ lần 2', severity: 'high' },
      { startSec: 1.0, endSec: 1.4, reason: 'Chớp đỏ 1a' },
      { startSec: 1.5, endSec: 1.8, reason: 'Chớp đỏ 1b' },
    ],
  })}\n\`\`\`\nXong!`, { durationSec: 4 });
  assert.equal(parsed.badSegments.length, 2, 'adjacent segments 1.0-1.4 & 1.5-1.8 must merge');
  assert.equal(parsed.badSegments[0].startSec, 1.0);
  assert.equal(parsed.badSegments[0].endSec, 1.8);
  assert.equal(parsed.badSegments[1].startSec, 2.6);

  const clamped = normalizePatchSegments([{ startSec: -1, endSec: 99 }], 4);
  assert.equal(clamped[0].startSec, 0);
  assert.equal(clamped[0].endSec, 4);

  // 3. Test source concat & side-by-side compare sheets
  const workDir = path.join(tmpDir, 'dp-work');
  const concatPath = await ensureSourceConcatVideo({ clips: [{ id: 'c1', path: srcMp4, start: 0, end: 4 }], workDir });
  assert.ok(fs.existsSync(concatPath));

  const sheets = await buildCompareSheets({ sourceVideoPath: concatPath, renderedVideoPath: renMp4, workDir, stepSec: 0.5 });
  assert.ok(sheets.sheetPaths.length >= 1);
  assert.ok(fs.existsSync(sheets.sheetPaths[0]) && fs.statSync(sheets.sheetPaths[0]).size > 2000);
  assert.ok(sheets.timestamps.length >= 6);

  // 3b. High-res zoom compare sheet (Pass 2 for Antigravity direct QA)
  const zoom = await buildZoomCompareSheet({ sourceVideoPath: concatPath, renderedVideoPath: renMp4, startSec: 0.8, endSec: 2.0, workDir, stepSec: 0.2 });
  assert.ok(fs.existsSync(zoom.sheetPath) && fs.statSync(zoom.sheetPath).size > 2000);
  assert.ok(zoom.timestamps.length >= 5);
  assert.ok(zoom.timestamps[0] >= 0.8 && zoom.timestamps[zoom.timestamps.length - 1] <= 2.0);

  // 4. Extract patch grids for the 2 corrupted segments
  const plan = await extractPatchGrids({
    sourceVideoPath: concatPath,
    renderedVideoPath: renMp4,
    segments: parsed.badSegments,
    workDir,
    fps: 10,
    layout: '2x2',
    fadeDur: 0.08,
  });
  assert.equal(plan.segmentPlans.length, 2);
  assert.ok(plan.grids.length >= 4);
  for (const sp of plan.segmentPlans) {
    assert.ok(fs.existsSync(sp.preFramePath));
    assert.ok(fs.existsSync(sp.postFramePath));
  }

  // Simulate Flow returning repaired grid images (use the clean extracted source grids directly!)
  const gridImagePathsByIndex = {};
  for (const g of plan.grids) gridImagePathsByIndex[g.index] = g.gridPath;

  // 5. Stitch patched video with all 4 anti-lag layers
  const stitchedPath = path.join(tmpDir, 'patched-final.mp4');
  const stitched = await stitchPatchedVideo({
    renderedVideoPath: renMp4,
    patchPlan: plan,
    gridImagePathsByIndex,
    workDir,
    smoothMode: 'mci',
    fadeDur: 0.08,
    dest: stitchedPath,
  });
  const outInfo = await probe(stitchedPath);
  assert.equal(outInfo.width, 540);
  assert.equal(outInfo.height, 960);
  assert.equal(outInfo.fps, 30);
  assert.equal(outInfo.hasAudio, true);
  assert.equal(stitched.patchedCount, 2);
  assert.ok(Math.abs(outInfo.duration - 4.0) <= 0.25, `Expected ~4.0s duration, got ${outInfo.duration}`);

  console.log('ALL_DANCING_PATCH_TESTS_PASSED');
} finally {
  await new Promise((r) => setTimeout(r, 200));
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
