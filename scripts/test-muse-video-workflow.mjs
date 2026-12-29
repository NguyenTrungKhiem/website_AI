// Test tự động cho tích hợp Muse AI (Playwright) trong Video thời trang không voice (Nữ & Nam):
//   Test 1: adaptPromptForMuse, isMusePolicyRefusal, jobEngineBucket tách riêng 'muse' khỏi 'flow' / 'chatgpt'.
//   Test 2: Mock E2E Tab Nữ (video-thoi-trang-khong-voice, motion2, videoEngine: 'muse') -> video:part1 dùng muse & merge không chạy xoá sao Gemini.
//   Test 3: Mock E2E Tab Nam (video-thoi-trang-khong-voice-nam, videoEngine: 'muse') -> duyệt xem trước -> video:scene1 dùng muse & hoàn thành.
//   Test 4: Mặc định videoEngine = 'flow' & removeWatermark giữ nguyên hành vi cũ.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-muse-test-'));
process.env.DATA_DIR = TMP_DATA;

const { db, save, DIRS, newId } = await import('../server/db.js');
const { adaptPromptForMuse, isMusePolicyRefusal, DEFAULT_MUSE_WEB_URL } = await import('../server/museWeb.js');
const { jobEngineBucket, createJob, retryJob, getJobManualInfo, applyManualFileToJob } = await import('../server/queue.js');
const { createRun, resumeRun } = await import('../server/workflows/runner.js');
const wfNu = (await import('../server/workflows/video-thoi-trang-khong-voice.js')).default;
const wfNam = (await import('../server/workflows/video-thoi-trang-khong-voice-nam.js')).default;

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

function makeMp4(file, dur = 1) {
  const r = spawnSync(ffmpegPath, [
    '-y', '-f', 'lavfi', '-i', `testsrc=size=360x640:rate=24:duration=${dur}`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file,
  ], { windowsHide: true });
  if (r.status !== 0) throw new Error('ffmpeg makeMp4 failed: ' + r.stderr?.toString());
}

let exitCode = 0;
try {
  // ---- Test 1: Pure helpers & queue bucket isolation ----
  console.log('▶ Test 1: Kiểm tra adaptPromptForMuse, refusal detector & queue bucket...');
  assert.equal(DEFAULT_MUSE_WEB_URL, 'https://muse.ai/');
  const p = adaptPromptForMuse('@Image1 wears @Image2 inside @Image3.', 3, { duration: '15s', aspectRatio: '9:16', silent: true });
  assert.ok(!/@Image\d+/i.test(p), 'Không còn thẻ @Image sau khi chuyển đổi cho Muse');
  assert.ok(p.includes('attached image 1') && p.includes('attached image 2') && p.includes('attached image 3'));
  assert.ok(p.includes('9:16') && p.includes('15s') && p.includes('completely silent'));

  const p1 = adaptPromptForMuse('Animate @Image1 smiling.', 1, { duration: '10s', aspectRatio: '9:16', silent: true });
  assert.ok(p1.includes('the attached image'));

  assert.equal(isMusePolicyRefusal("I can't generate this video due to content policy."), true);
  assert.equal(isMusePolicyRefusal('Video generated successfully!'), false);

  assert.equal(jobEngineBucket({ type: 'video', meta: { videoEngine: 'muse' } }), 'muse');
  assert.equal(jobEngineBucket({ type: 'video', meta: { videoEngine: 'flow' } }), 'flow');
  assert.equal(jobEngineBucket({ type: 'image', meta: { imageEngine: 'chatgpt' } }), 'chatgpt');
  assert.equal(jobEngineBucket({ type: 'video', meta: {} }), 'flow');

  assert.equal(wfNu.options.find((o) => o.key === 'videoEngine')?.default, 'flow');
  assert.equal(wfNam.options.find((o) => o.key === 'videoEngine')?.default, 'flow');
  console.log('  ✓ Test 1 PASS');

  // Chuẩn bị dữ liệu mock chung
  db.settings.engine = 'mock';
  db.settings.watermarkMode = 'unblend';
  const modelImg = path.join(DIRS.assets, 'model.png');
  const bgImg = path.join(DIRS.assets, 'bg.png');
  const frontImg = path.join(DIRS.assets, 'front.png');
  const backImg = path.join(DIRS.assets, 'back.png');
  makePng(modelImg, '0xEAD9CE');
  makePng(bgImg, '0xDDD6CC');
  makePng(frontImg, '0x992233');
  makePng(backImg, '0x881F2F');

  const modelAsset = { id: newId(), kind: 'model', name: 'model.png', path: modelImg, createdAt: Date.now() };
  const bgAsset = { id: newId(), kind: 'background', name: 'bg.png', path: bgImg, createdAt: Date.now() };
  const frontAsset = { id: newId(), kind: 'product', name: 'front.png', path: frontImg, createdAt: Date.now() };
  const backAsset = { id: newId(), kind: 'product', name: 'back.png', path: backImg, isBackView: true, fromAssetId: frontAsset.id, createdAt: Date.now() };
  db.assets.push(modelAsset, bgAsset, frontAsset, backAsset);
  save();

  // ---- Test 2: Mock E2E Tab Nữ với videoEngine: 'muse' ----
  console.log('▶ Test 2: Mock E2E Tab Nữ (video-thoi-trang-khong-voice, videoEngine=muse)...');
  const runNu = createRun({
    workflowId: 'video-thoi-trang-khong-voice',
    inputs: {
      model: modelAsset.id,
      background: bgAsset.id,
      outfits: [frontAsset.id],
      outfitBacks: { [frontAsset.id]: backAsset.id },
    },
    options: { motion: 'motion2', duration: '15s', videoEngine: 'muse', captionMode: 'none' },
  });
  await waitUntil(() => runNu.status === 'done' || runNu.status === 'failed');
  assert.equal(runNu.status, 'done', `Run Nữ (Muse) phải xong: ${runNu.error}`);
  const jNu = db.jobs.find((j) => j.id === runNu.stages._jobs['video:part1']);
  assert.equal(jNu?.meta?.videoEngine, 'muse', 'Job video Tab Nữ phải gắn videoEngine=muse');
  assert.ok(jNu?.videoLabel?.includes('Muse AI'));
  const mNu = db.merges.find((m) => m.id === runNu.stages.merge?.mergeId);
  assert.ok(mNu?.outputPath && fs.existsSync(mNu.outputPath));
  assert.equal(mNu.watermarkMode, 'off', 'Video Muse AI không được chạy xoá sao Gemini');
  assert.equal(mNu.watermarkRemoved, false);
  console.log('  ✓ Test 2 PASS');

  // ---- Test 3: Mock E2E Tab Nam với videoEngine: 'muse' ----
  console.log('▶ Test 3: Mock E2E Tab Nam (video-thoi-trang-khong-voice-nam, videoEngine=muse)...');
  const runNam = createRun({
    workflowId: 'video-thoi-trang-khong-voice-nam',
    inputs: {
      model: modelAsset.id,
      background: bgAsset.id,
      looks: [{ items: { top: { front: frontAsset.id, back: backAsset.id } }, style: 'casual', main: frontAsset.id, text: '' }],
    },
    options: { videoEngine: 'muse', captionMode: 'none' },
  });
  await waitUntil(() => runNam.status === 'paused' || runNam.status === 'failed');
  assert.equal(runNam.status, 'paused', `Run Nam phải dừng duyệt ảnh xem trước: ${runNam.error}`);
  resumeRun(runNam);
  await waitUntil(() => runNam.status === 'done' || runNam.status === 'failed');
  assert.equal(runNam.status, 'done', `Run Nam (Muse) phải xong: ${runNam.error}`);
  const jNam = db.jobs.find((j) => j.id === runNam.stages._jobs['video:scene1']);
  assert.equal(jNam?.meta?.videoEngine, 'muse', 'Job video Tab Nam phải gắn videoEngine=muse');
  const mNam = db.merges.find((m) => m.id === runNam.stages.merge?.mergeId);
  assert.ok(mNam?.outputPath && fs.existsSync(mNam.outputPath));
  assert.equal(mNam.watermarkMode, 'off', 'Video Muse AI Tab Nam không được chạy xoá sao Gemini');
  console.log('  ✓ Test 3 PASS');

  // ---- Test 4: Hồi quy mặc định flow ----
  console.log('▶ Test 4: Hồi quy mặc định videoEngine=flow...');
  const runFlow = createRun({
    workflowId: 'video-thoi-trang-khong-voice',
    inputs: {
      model: modelAsset.id,
      background: bgAsset.id,
      outfits: [frontAsset.id],
      outfitBacks: { [frontAsset.id]: backAsset.id },
    },
    options: { motion: 'motion2', duration: '10s', captionMode: 'none' },
  });
  await waitUntil(() => runFlow.status === 'done' || runFlow.status === 'failed');
  assert.equal(runFlow.status, 'done', `Run mặc định (Flow) phải xong: ${runFlow.error}`);
  const jFlow = db.jobs.find((j) => j.id === runFlow.stages._jobs['video:part1']);
  assert.equal(jFlow?.meta?.videoEngine, 'flow');
  const mFlow = db.merges.find((m) => m.id === runFlow.stages.merge?.mergeId);
  assert.equal(mFlow.watermarkRemoved, true);
  console.log('  ✓ Test 4 PASS');

  // ---- Test 5: Non-mock waiting_manual tracking + isolation + MP4 applyManualFileToJob ----
  console.log('▶ Test 5: Non-mock waiting_manual, ChatGPT isolation & applyManualFileToJob (MP4)...');
  db.settings.engine = 'flow';
  const museJob = createJob({
    type: 'video',
    videoLabel: 'Test Muse Tracking',
    prompt: 'Make @Image1 walk gracefully wearing @Image2.',
    imagePaths: [modelImg, frontImg],
    meta: { videoEngine: 'muse', flowDuration: '10s', aspectRatio: '9:16', flowVideoAudio: 'mute' },
  });
  assert.equal(museJob.status, 'waiting_manual', 'Non-mock Muse video job phải ở waiting_manual (không mở Playwright/Chrome)');

  const manualInfo = getJobManualInfo(museJob);
  assert.ok(!/@Image\d+/i.test(manualInfo.manualPrompt), 'manualPrompt cho Muse không được còn thẻ @Image');
  assert.ok(manualInfo.manualPrompt.includes('9:16') && manualInfo.manualPrompt.includes('10s'));
  assert.equal(manualInfo.inputFiles.filter((f) => f.kind === 'image').length, 2);

  // Kiểm tra lọc cách ly khỏi ChatGPT Helper
  const chatgptJobs = db.jobs.filter((j) => j.status === 'waiting_manual' && j.meta?.videoEngine !== 'muse');
  assert.ok(!chatgptJobs.some((j) => j.id === museJob.id), 'Muse job không được lọt vào danh sách ChatGPT Helper');
  const museJobs = db.jobs.filter((j) => j.status === 'waiting_manual' && j.meta?.videoEngine === 'muse');
  assert.ok(museJobs.some((j) => j.id === museJob.id), 'Muse job phải nằm trong danh sách Muse Helper');

  // Retry cũng phải giữ nguyên waiting_manual
  museJob.status = 'failed';
  retryJob(museJob);
  assert.equal(museJob.status, 'waiting_manual', 'retryJob của Muse phải về lại waiting_manual');

  // Nạp file MP4 thật giả lập extension upload về Studio
  const dummyMp4 = path.join(TMP_DATA, 'muse-out.mp4');
  makeMp4(dummyMp4, 1);
  await applyManualFileToJob(museJob, dummyMp4, { note: 'Test Muse Extension', source: 'muse-helper' });
  assert.equal(museJob.status, 'done');
  assert.ok(museJob.outputPath && museJob.outputPath.endsWith('.mp4') && fs.existsSync(museJob.outputPath));
  assert.equal(museJob.attempts.at(-1)?.engine, 'muse-helper');

  // Dọn test job
  db.jobs = db.jobs.filter((j) => j.id !== museJob.id);
  db.settings.engine = 'mock';
  save();
  console.log('  ✓ Test 5 PASS');

  // Test 6: validateMuseVideoProbe blocks Muse mascot 480x480 and allows 720x1280
  console.log('▶ Test 6: Chặn video mascot 480×480 của Muse AI...');
  const { validateMuseVideoProbe } = await import('../server/museWeb.js');
  const mascotCheck = validateMuseVideoProbe({ width: 480, height: 480, duration: 4.959, sizeBytes: 161763, aspectRatio: '9:16' });
  assert.equal(mascotCheck.ok, false);
  assert.ok(mascotCheck.reason.includes('480×480'));
  const landscapeCheck = validateMuseVideoProbe({ width: 1280, height: 720, duration: 5, sizeBytes: 900_000, aspectRatio: '9:16' });
  assert.equal(landscapeCheck.ok, false);
  const portraitCheck = validateMuseVideoProbe({ width: 720, height: 1280, duration: 10, sizeBytes: 2_500_000, aspectRatio: '9:16' });
  assert.equal(portraitCheck.ok, true);
  console.log('  ✓ Test 6 PASS');

  console.log('\n🎉 TẤT CẢ 6 BÀI TEST MUSE AI VIDEO WORKFLOW ĐỀU PASS 100%!');
} catch (e) {
  console.log('❌ TEST FAILED:', e?.stack || e);
  exitCode = 1;
} finally {
  fs.rmSync(TMP_DATA, { recursive: true, force: true });
  setTimeout(() => process.exit(exitCode), 50);
}
