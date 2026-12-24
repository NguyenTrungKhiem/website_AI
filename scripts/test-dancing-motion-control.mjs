// Test tự động cho quy trình AI Dancing (luồng V2V gốc + chọn 2 bản prompt 26fdc9d / ca11089):
//   Test 1: Cả 2 bản prompt gốc nguyên văn, 2 input (model, product), tuỳ chọn promptPreset & 5 case decideAudioSwitchAction.
//   Test 2: FFmpeg colorMatchVideo thật trên 2 clip tổng hợp (includeTop + matchSaturation + ngưỡng ±18).
//   Test 3: Mock E2E 2 đoạn với preset mặc định v2_clear (gửi thẳng model/product, muteAiAudio=true, cân màu & unblend).
//   Test 4: Mock E2E với preset v1_protocol & muteAiAudio=false (dùng nguyên văn ca11089, không ép mute).
//   Test 5: syncRun khi đổi kết quả Đoạn 1 (chỉ ghép lại, không làm hỏng Đoạn 2, không lặp vô hạn).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-dancing-test-'));
process.env.DATA_DIR = TMP_DATA;

const { db, save, DIRS, newId } = await import('../server/db.js');
const { backgroundStats, colorMatchVideo } = await import('../server/ffmpeg.js');
const { decideAudioSwitchAction } = await import('../server/flow.js');
const dancingMod = await import('../server/workflows/dancing.js');
const dancing = dancingMod.default;
const { MOTION_PROMPT_V2, MOTION_PROMPT_V1 } = dancingMod;
const { createRun, resyncRun } = await import('../server/workflows/runner.js');

const waitUntil = async (fn, timeoutMs = 30_000, stepMs = 150) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error('Timeout waiting for condition');
};

function makePng(file, color = '0xE8DCD0') {
  const r = spawnSync(ffmpegPath, [
    '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=360x640:d=0.1`,
    '-frames:v', '1', file,
  ], { windowsHide: true });
  if (r.status !== 0) throw new Error('ffmpeg makePng failed: ' + r.stderr?.toString());
}

function makeClip(file, { color = '0xE5D8CA', duration = 1.0 } = {}) {
  const r = spawnSync(ffmpegPath, [
    '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=360x640:d=${duration}:r=24`,
    '-f', 'lavfi', '-i', `sine=frequency=440:duration=${duration}`,
    '-vf', `drawbox=x=120:y=160:w=120:h=360:color=0x333333:t=fill`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest', file,
  ], { windowsHide: true });
  if (r.status !== 0) throw new Error('ffmpeg makeClip failed: ' + r.stderr?.toString());
}

let exitCode = 0;
try {
  // ---- Test 1: Classic prompts, inputs, preset option & audio switch polarity ----
  console.log('▶ Test 1: Kiểm tra 2 bản prompt gốc, inputs & helper công tắc âm thanh...');
  assert.deepEqual(dancing.inputs.map((i) => i.key), ['model', 'product']);
  assert.deepEqual(dancing.stages.map((s) => s.id), ['motion', 'merge']);
  assert.equal(dancing.prompts.motion.text, MOTION_PROMPT_V2);
  assert.equal(dancing.prompts.motion_protocol.text, MOTION_PROMPT_V1);
  assert.ok(MOTION_PROMPT_V2.includes('KEEP EXACTLY FROM THE SOURCE VIDEO'));
  assert.ok(MOTION_PROMPT_V1.includes('[PROTOCOL: TOTAL_VISUAL_RECONSTRUCTION]'));
  const presetOpt = dancing.options.find((o) => o.key === 'promptPreset');
  assert.equal(presetOpt?.default, 'v2_clear');
  assert.deepEqual(presetOpt?.options.map((o) => o.value), ['v2_clear', 'v1_protocol']);

  assert.deepEqual(
    decideAudioSwitchAction({ label: 'Return videos without audio', checked: false, pref: 'mute' }),
    { known: true, polarity: 'inverted', wantChecked: true, needClick: true },
  );
  assert.deepEqual(
    decideAudioSwitchAction({ label: 'Trả về video không có âm thanh', checked: true, pref: 'mute' }),
    { known: true, polarity: 'inverted', wantChecked: true, needClick: false },
  );
  assert.deepEqual(
    decideAudioSwitchAction({ label: 'Generate audio', checked: true, pref: 'mute' }),
    { known: true, polarity: 'positive', wantChecked: false, needClick: true },
  );
  assert.deepEqual(
    decideAudioSwitchAction({ label: 'Audio', checked: false, pref: 'mute' }),
    { known: true, polarity: 'positive', wantChecked: false, needClick: false },
  );
  assert.deepEqual(
    decideAudioSwitchAction({ label: 'Agent mode', checked: false, pref: 'mute' }),
    { known: false, needClick: false, wantChecked: null, polarity: null },
  );
  console.log('  ✓ Test 1 PASS');

  // ---- Test 2: Real FFmpeg colorMatchVideo (wider ±18 clamp, 0.5s sample) ----
  console.log('▶ Test 2: Kiểm tra FFmpeg colorMatchVideo (includeTop + matchSaturation + ngưỡng ±18)...');
  const cmClip1 = path.join(TMP_DATA, 'cm1.mp4');
  const cmClip2 = path.join(TMP_DATA, 'cm2.mp4');
  const cmOut = path.join(TMP_DATA, 'cm2-matched.mp4');
  makeClip(cmClip1, { color: '0xDECBB8', duration: 1.0 });
  makeClip(cmClip2, { color: '0xB2BED1', duration: 1.0 }); // lệch mạnh hơn trước
  const refStats = await backgroundStats(cmClip1, { start: 0.45, dur: 0.5, includeTop: true });
  const rawStats = await backgroundStats(cmClip2, { start: 0.05, dur: 0.5, includeTop: true });
  const cmRes = await colorMatchVideo(cmClip1, cmClip2, cmOut, { includeTop: true, matchSaturation: true });
  assert.equal(cmRes.applied, true);
  assert.ok(fs.existsSync(cmOut));
  const postStats = await backgroundStats(cmOut, { start: 0.05, dur: 0.5, includeTop: true });
  const beforeDist = Math.abs(refStats.y - rawStats.y) + Math.abs(refStats.u - rawStats.u) + Math.abs(refStats.v - rawStats.v);
  const afterDist = Math.abs(refStats.y - postStats.y) + Math.abs(refStats.u - postStats.u) + Math.abs(refStats.v - postStats.v);
  console.log(`  · Sai lệch Y/U/V: trước=${beforeDist.toFixed(1)} -> sau=${afterDist.toFixed(1)} (ΔY=${(postStats.y - refStats.y).toFixed(1)}, ΔU=${(postStats.u - refStats.u).toFixed(1)}, ΔV=${(postStats.v - refStats.v).toFixed(1)})`);
  assert.ok(afterDist < beforeDist * 0.25, `Sai lệch sau cân màu phải giảm >75% (${afterDist.toFixed(1)} vs ${beforeDist.toFixed(1)})`);
  assert.ok(Math.abs(postStats.y - refStats.y) < 5);
  assert.ok(Math.abs(postStats.u - refStats.u) <= 4.5);
  assert.ok(Math.abs(postStats.v - refStats.v) <= 4.5);
  console.log('  ✓ Test 2 PASS');

  // Chuẩn bị dữ liệu mock chung
  db.settings.engine = 'mock';
  db.settings.watermarkMode = 'unblend';
  const modelImg = path.join(DIRS.assets, 'kol.png');
  const productImg = path.join(DIRS.assets, 'outfit.png');
  makePng(modelImg, '0xEAD9CE');
  makePng(productImg, '0x992233');
  const modelAsset = { id: newId(), kind: 'model', name: 'kol.png', path: modelImg, createdAt: Date.now() };
  const productAsset = { id: newId(), kind: 'product', name: 'outfit.png', path: productImg, createdAt: Date.now() };
  db.assets.push(modelAsset, productAsset);

  const srcVideo = path.join(DIRS.sources, 'dance-src.mp4');
  const clip1Path = path.join(DIRS.clips, 'clip1.mp4');
  const clip2Path = path.join(DIRS.clips, 'clip2.mp4');
  makeClip(srcVideo, { color: '0xDECBB8', duration: 2.0 });
  makeClip(clip1Path, { color: '0xDECBB8', duration: 1.0 });
  makeClip(clip2Path, { color: '0xB2BED1', duration: 1.0 });
  const source = { id: newId(), name: 'dance-src.mp4', path: srcVideo, duration: 2.0, width: 360, height: 640 };
  const clip1 = { id: newId(), sourceId: source.id, name: 'Đoạn 1', path: clip1Path, start: 0, end: 1.0 };
  const clip2 = { id: newId(), sourceId: source.id, name: 'Đoạn 2', path: clip2Path, start: 1.0, end: 2.0 };
  db.sources.push(source);
  db.clips.push(clip1, clip2);
  save();

  // ---- Test 3: Mock E2E 2 đoạn với preset mặc định v2_clear ----
  console.log('▶ Test 3: Mock E2E 2 đoạn (v2_clear mặc định + gửi thẳng model/product + muteAiAudio + cân màu)...');
  const run3 = createRun({
    workflowId: 'dancing',
    sourceId: source.id,
    clipIds: [clip1.id, clip2.id],
    inputs: { model: modelAsset.id, product: productAsset.id },
  });
  await waitUntil(() => run3.status === 'done' || run3.status === 'failed');
  assert.equal(run3.status, 'done', `Run 3 phải hoàn thành: ${run3.error}`);
  assert.ok(!run3.stages._jobs['keyframe:first'], 'Không được tạo job keyframe Bước 2');
  const mj1 = db.jobs.find((j) => j.id === run3.stages._jobs[`motion:${clip1.id}`]);
  const mj2 = db.jobs.find((j) => j.id === run3.stages._jobs[`motion:${clip2.id}`]);
  assert.deepEqual(mj1.assets, { model: modelAsset.id, product: productAsset.id });
  assert.deepEqual(mj2.assets, { model: modelAsset.id, product: productAsset.id });
  assert.equal(mj1.template, MOTION_PROMPT_V2);
  assert.equal(mj2.template, MOTION_PROMPT_V2);
  assert.equal(mj1.meta?.flowVideoAudio, 'mute');
  assert.equal(mj2.meta?.flowVideoAudio, 'mute');
  assert.ok(run3.stages.merge?.note?.includes('cân màu'), `Bước merge phải có note cân màu: ${run3.stages.merge?.note}`);
  const mergeObj = db.merges.find((m) => m.id === run3.stages.merge?.mergeId);
  assert.ok(mergeObj?.outputPath && fs.existsSync(mergeObj.outputPath));
  assert.equal(mergeObj.watermarkMode, 'unblend');
  assert.equal(mergeObj.keepOriginalAudio, false);
  console.log('  ✓ Test 3 PASS ·', run3.stages.merge.note);

  // ---- Test 4: Mock E2E với preset v1_protocol & muteAiAudio=false ----
  console.log('▶ Test 4: Mock E2E preset v1_protocol (ca11089) & muteAiAudio=false...');
  const run4 = createRun({
    workflowId: 'dancing',
    sourceId: source.id,
    clipIds: [clip1.id],
    inputs: { model: modelAsset.id, product: productAsset.id },
    options: { promptPreset: 'v1_protocol', muteAiAudio: false },
  });
  await waitUntil(() => run4.status === 'done' || run4.status === 'failed');
  assert.equal(run4.status, 'done', `Run 4 phải xong: ${run4.error}`);
  const r4m = db.jobs.find((j) => j.id === run4.stages._jobs[`motion:${clip1.id}`]);
  assert.equal(r4m.template, MOTION_PROMPT_V1);
  assert.ok(!r4m.meta?.flowVideoAudio, 'Khi tắt muteAiAudio thì không ép mute');
  console.log('  ✓ Test 4 PASS');

  // ---- Test 5: syncRun ----
  console.log('▶ Test 5: Kiểm tra syncRun (đổi Đoạn 1 chỉ ghép lại, không lặp vô hạn)...');
  const mj2IdBefore = run3.stages._jobs[`motion:${clip2.id}`];
  const fakeV2 = path.join(DIRS.outputs, 'fake-mj1-v2.mp4');
  fs.copyFileSync(mj1.outputPath, fakeV2);
  mj1.outputPath = fakeV2;
  assert.equal(resyncRun(run3), true);
  assert.equal(run3.stages._jobs[`motion:${clip2.id}`], mj2IdBefore);
  await waitUntil(() => run3.status === 'done' || run3.status === 'failed');
  assert.equal(run3.status, 'done');
  assert.equal(resyncRun(run3), false);
  console.log('  ✓ Test 5 PASS');

  console.log('\n🎉 TẤT CẢ 5 BÀI TEST AI DANCING CLASSIC + COLOR MATCH ĐỀU PASS 100%!');
} catch (e) {
  console.log('❌ TEST FAILED:', e?.stack || e);
  exitCode = 1;
} finally {
  fs.rmSync(TMP_DATA, { recursive: true, force: true });
  setTimeout(() => process.exit(exitCode), 50);
}
