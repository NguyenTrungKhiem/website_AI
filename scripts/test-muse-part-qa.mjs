// Test E2E cho cổng Duyệt & QA từng phân cảnh (Antigravity /qv + Duyệt tay + Retry không giới hạn trên Muse AI):
//   Case 1: Tab Nữ (non-mock, videoEngine='muse', partReviewMode='muse-part1') nạp MP4 v1 -> dừng ở qa_part1, chưa tạo last_frame / video:part2.
//   Case 2: requestPartQaReview -> cắt thật Contact Sheet PNG + last-frame.png, lưu requestedByUser + userNote.
//   Case 3: applyPartQaRetry -> đưa video:part1 về waiting_manual, tăng qaRevision, getJobManualInfo trả ĐÚNG prompt mới (không dính prompt v1).
//   Case 4: Nạp MP4 v2 -> lại dừng ở qa_part1 (giữ lịch sử v1) -> approvePartQa -> tự cắt last_frame & tự tạo video:part2 ở waiting_manual.
//   Case 5: Tab Nam (partReviewMode='part1') + hồi quy partReviewMode='off' không dừng.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-part-qa-'));
process.env.DATA_DIR = TMP_DATA;

const { db, save, DIRS, newId } = await import('../server/db.js');
const { getJobManualInfo, applyManualFileToJob } = await import('../server/queue.js');
const { createRun, resumeRun } = await import('../server/workflows/runner.js');
const {
  requestPartQaReview,
  applyPartQaRetry,
  approvePartQa,
  listPendingPartQa,
} = await import('../server/videoPartQa.js');

const waitUntil = async (fn, timeoutMs = 25_000, stepMs = 100) => {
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

function makeMp4(file, dur = 3, color = 'testsrc') {
  const src = color === 'testsrc'
    ? `testsrc=size=360x640:rate=15:duration=${dur}`
    : `color=c=${color}:s=360x640:r=15:d=${dur}`;
  const r = spawnSync(ffmpegPath, [
    '-y', '-f', 'lavfi', '-i', src,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file,
  ], { windowsHide: true });
  if (r.status !== 0) throw new Error('ffmpeg makeMp4 failed: ' + r.stderr?.toString());
}

let exitCode = 0;
try {
  const modelImg = path.join(DIRS.assets, 'model.png');
  const bgImg = path.join(DIRS.assets, 'bg.png');
  const frontImg = path.join(DIRS.assets, 'front.png');
  const backImg = path.join(DIRS.assets, 'back.png');
  makePng(modelImg, '0xEAD9CE');
  makePng(bgImg, '0xDDD6CC');
  makePng(frontImg, '0x992233');
  makePng(backImg, '0x881F2F');

  const mp4V1 = path.join(TMP_DATA, 'part1-v1.mp4');
  const mp4V2 = path.join(TMP_DATA, 'part1-v2.mp4');
  const mp4V3 = path.join(TMP_DATA, 'part1-v3.mp4');
  makeMp4(mp4V1, 2.5, 'testsrc');
  makeMp4(mp4V2, 2.5, '0x446688');
  makeMp4(mp4V3, 2.5, '0x337755');

  const modelAsset = { id: newId(), kind: 'model', name: 'model.png', path: modelImg, createdAt: Date.now() };
  const bgAsset = { id: newId(), kind: 'background', name: 'bg.png', path: bgImg, createdAt: Date.now() };
  const frontAsset = { id: newId(), kind: 'product', name: 'front.png', path: frontImg, createdAt: Date.now() };
  const backAsset = { id: newId(), kind: 'product', name: 'back.png', path: backImg, isBackView: true, fromAssetId: frontAsset.id, createdAt: Date.now() };
  db.assets.push(modelAsset, bgAsset, frontAsset, backAsset);

  // ---- Case 1: Non-mock Muse multi-part run (default muse-all) pauses at qa_part1 ----
  console.log('▶ Case 1: Tab Nữ Muse AI (default muse-all) nạp MP4 v1 -> dừng ở qa_part1 (chưa tạo last_frame / part2)...');
  db.settings.engine = 'flow';
  const runNu = createRun({
    workflowId: 'video-thoi-trang-khong-voice',
    inputs: {
      model: modelAsset.id,
      background: bgAsset.id,
      outfits: [frontAsset.id],
      outfitBacks: { [frontAsset.id]: backAsset.id },
    },
    options: { motion: 'motion1', duration: '10s', videoEngine: 'muse', captionMode: 'none' },
  });
  assert.equal(runNu.options.partReviewMode, 'muse-all', 'Mặc định phải là muse-all');
  const j1 = db.jobs.find((j) => j.id === runNu.stages._jobs['video:part1']);
  assert.equal(j1?.status, 'waiting_manual', 'Part 1 phải ở waiting_manual');
  const promptV1 = getJobManualInfo(j1).manualPrompt;

  await applyManualFileToJob(j1, mp4V1, { source: 'muse-helper', note: 'v1 from Muse' });
  await waitUntil(() => (runNu.status === 'paused' && runNu.stage === 'qa_part1') || runNu.status === 'failed' || runNu.status === 'done', 8000);
  assert.equal(runNu.stage, 'qa_part1', `Expected qa_part1, got status=${runNu.status} stage=${runNu.stage} err=${runNu.error} stages=${JSON.stringify(Object.fromEntries(Object.entries(runNu.stages).map(([k,v]) => [k, v?.status])))}`);
  assert.equal(runNu.stages.qa_part1?.status, 'paused');
  assert.ok(!runNu.stages.last_frame || runNu.stages.last_frame.status === 'pending', 'Chưa được chạy last_frame trước khi duyệt');
  assert.ok(!runNu.stages._jobs['video:part2'], 'Chưa được tạo job video:part2 trước khi duyệt');
  console.log('  ✓ Case 1 PASS');

  // ---- Case 2: Request Antigravity QA -> generates Contact Sheet + last-frame.png ----
  console.log('▶ Case 2: requestPartQaReview cắt Contact Sheet + last-frame.png & lưu ghi chú...');
  const bundle = await requestPartQaReview(runNu, 'part1', { userNote: '0:01 hai tay sau lưng kẹp sai', stepSec: 0.5 });
  assert.equal(bundle.requestedByUser, true);
  assert.equal(bundle.userNote, '0:01 hai tay sau lưng kẹp sai');
  assert.ok(bundle.sheetPaths.length >= 1 && bundle.sheetPaths.every((p) => fs.existsSync(p)), 'Phải tạo Contact Sheet PNG thật');
  assert.ok(bundle.lastFramePath && fs.existsSync(bundle.lastFramePath), 'Phải tạo last-frame.png thật');
  assert.equal(bundle.command, `/qv ${runNu.id} part1`);
  const pending = listPendingPartQa();
  assert.equal(pending[0]?.runId, runNu.id);
  assert.equal(pending[0]?.requestedByUser, true);
  console.log('  ✓ Case 2 PASS');

  // ---- Case 3: Retry with fixed prompt -> new manualPrompt (NO stale v1 prompt!) ----
  console.log('▶ Case 3: applyPartQaRetry cập nhật đúng prompt mới & tăng qaRevision...');
  const uniqueToken = 'FIXED_NATURAL_HANDS_V2_MARKER';
  const retryRes = await applyPartQaRetry(runNu, 'part1', {
    diagnosisVi: 'Sửa tư thế 2 tay sau lưng từ 0:01-0:02 cho tự nhiên hơn',
    issues: ['0:01 hai tay sau lưng bị gập không tự nhiên'],
    revisedPrompt: `Keep @Image1 face and @Image2 outfit exact. ${uniqueToken}: both arms rest relaxed along sides before turning smoothly.`,
    reviewer: 'Antigravity',
  });
  assert.equal(retryRes.qaRevision, 1);
  assert.equal(j1.status, 'waiting_manual');
  const promptV2 = getJobManualInfo(j1).manualPrompt;
  assert.ok(promptV2.includes(uniqueToken), `Prompt mới phải chứa ${uniqueToken}, thực tế: ${promptV2}`);
  assert.notEqual(promptV2, promptV1, 'Prompt retry không được dính lại prompt v1 cũ');
  assert.equal(runNu.stages.qa_part1.history.length, 1);
  console.log('  ✓ Case 3 PASS');

  // ---- Case 4: Unlimited retry (v2 -> retry v3) -> Approve v3 -> auto last_frame + video:part2 ----
  console.log('▶ Case 4: Nạp v2 dừng duyệt tiếp -> retry v3 -> duyệt v3 -> tự cắt last_frame & tạo video:part2...');
  await applyManualFileToJob(j1, mp4V2, { source: 'muse-helper', note: 'v2 from Muse' });
  await waitUntil(() => runNu.status === 'paused' && runNu.stage === 'qa_part1');
  assert.equal(runNu.stages.qa_part1.history.length, 1, 'Lịch sử v1 phải được giữ nguyên sau khi nạp v2');

  const retry2 = await applyPartQaRetry(runNu, 'part1', {
    diagnosisVi: 'Chỉnh tiếp ánh sáng & tay cuối clip',
    issues: ['0:02 khung cuối hơi mờ'],
    revisedPrompt: `Keep @Image1 face and @Image2 outfit exact. FIXED_FINAL_SHARP_V3_MARKER: crisp pause facing camera.`,
    reviewer: 'Antigravity',
  });
  assert.equal(retry2.qaRevision, 2);
  assert.ok(getJobManualInfo(j1).manualPrompt.includes('FIXED_FINAL_SHARP_V3_MARKER'));

  await applyManualFileToJob(j1, mp4V3, { source: 'muse-helper', note: 'v3 from Muse' });
  await waitUntil(() => runNu.status === 'paused' && runNu.stage === 'qa_part1');
  assert.equal(runNu.stages.qa_part1.history.length, 2);
  assert.ok(!runNu.stages._jobs['video:part2'], 'Vẫn chưa được tạo part2 khi chưa duyệt v3');

  await approvePartQa(runNu, 'part1', { note: 'v3 đẹp rồi, chạy tiếp Part 2!' });
  await waitUntil(() => Boolean(runNu.stages._jobs['video:part2']));
  assert.equal(runNu.stages.qa_part1.status, 'done');
  assert.equal(runNu.stages.last_frame.status, 'done');
  const j2 = db.jobs.find((j) => j.id === runNu.stages._jobs['video:part2']);
  assert.equal(j2?.status, 'waiting_manual', 'Sau khi duyệt Part 1 phải tự tạo video:part2 ở waiting_manual');
  console.log('  ✓ Case 4 PASS');

  // ---- Case 4b: Part 2 QA gate + Seam Compare (2×3) + duration retry + merge ----
  console.log('▶ Case 4b: Nạp Part 2 v1 -> dừng ở qa_part2 -> cắt seam-compare.png -> retry 12s -> duyệt ghép video cuối...');
  await applyManualFileToJob(j2, mp4V1, { source: 'muse-helper', note: 'part2 v1 from Muse' });
  await waitUntil(() => runNu.status === 'paused' && runNu.stage === 'qa_part2');
  assert.equal(runNu.stages.qa_part2?.status, 'paused', 'Với muse-all phải dừng duyệt Part 2 trước khi ghép');
  assert.ok(!runNu.stages.merge || runNu.stages.merge.status === 'pending', 'Chưa được ghép video khi chưa duyệt Part 2');

  const p2Bundle = await requestPartQaReview(runNu, 'part2', { userNote: '0:00 điểm nối bị zoom cắt đầu', stepSec: 0.5 });
  assert.equal(p2Bundle.command, `/qv ${runNu.id} part2`);
  assert.ok(p2Bundle.seam?.seamComparePath && fs.existsSync(p2Bundle.seam.seamComparePath), 'Phải tạo seam-compare.png thật');
  assert.ok(p2Bundle.seam?.prevEndFramePath && fs.existsSync(p2Bundle.seam.prevEndFramePath), 'Phải tạo prev-end.png thật');
  assert.ok(p2Bundle.seam?.currStartFramePath && fs.existsSync(p2Bundle.seam.currStartFramePath), 'Phải tạo curr-start.png thật');

  const p2Retry = await applyPartQaRetry(runNu, 'part2', {
    diagnosisVi: 'Sửa điểm nối 0.0s giữ nguyên toàn thân cầm ví clutch, giãn 12s cho mượt',
    issues: ['Điểm nối P1→P2 0:00 zoom cắt trán'],
    duration: '12s',
    revisedPrompt: 'Match @Image1 and @Image2 seamlessly. SEAM_LOCK_V2_MARKER: start exactly from the final full-body frame.',
    reviewer: 'Antigravity',
  });
  assert.equal(p2Retry.duration, '12s');
  assert.ok(getJobManualInfo(j2).manualPrompt.includes('SEAM_LOCK_V2_MARKER'));
  assert.ok(getJobManualInfo(j2).manualPrompt.includes('(12s'));

  await applyManualFileToJob(j2, mp4V2, { source: 'muse-helper', note: 'part2 v2 from Muse' });
  await waitUntil(() => runNu.status === 'paused' && runNu.stage === 'qa_part2');
  assert.equal(runNu.stages.qa_part2.history.length, 1, 'Giữ lịch sử sửa lỗi Part 2');

  await approvePartQa(runNu, 'part2', { note: 'Part 2 & điểm nối ổn rồi, ghép video!' });
  await waitUntil(() => runNu.status === 'done' || runNu.status === 'failed');
  assert.equal(runNu.status, 'done', `Sau khi duyệt qa_part2 phải tự ghép hoàn tất: ${runNu.error}`);
  console.log('  ✓ Case 4b PASS');

  // ---- Case 4c: Legacy finished run (muse-part1) still allows requesting QA on Part 2 via forcePauseOnce ----
  console.log('▶ Case 4c: Run cũ đã done (muse-part1) vẫn gửi QA Part 2 + retry -> tự dừng ở qa_part2...');
  runNu.options.partReviewMode = 'muse-part1';
  save();
  const legacyReq = await requestPartQaReview(runNu, 'part2', { userNote: 'Soi lại điểm nối run cũ' });
  assert.equal(legacyReq.requestedByUser, true);
  assert.ok(listPendingPartQa().some((x) => x.runId === runNu.id && x.partKey === 'part2'), 'listPendingPartQa phải trả cả run đã done khi user yêu cầu kiểm tra lại');
  await applyPartQaRetry(runNu, 'part2', {
    diagnosisVi: 'Sửa lại điểm nối cho run cũ',
    revisedPrompt: 'LEGACY_FORCE_PAUSE_MARKER: keep full body framing.',
    reviewer: 'Antigravity',
  });
  await applyManualFileToJob(j2, mp4V3, { source: 'muse-helper', note: 'part2 v3 from Muse' });
  await waitUntil(() => runNu.status === 'paused' && runNu.stage === 'qa_part2');
  assert.equal(runNu.stage, 'qa_part2', 'forcePauseOnce phải giữ run cũ dừng chờ duyệt lại Part 2 v3');
  console.log('  ✓ Case 4c PASS');

  // ---- Case 5: Tab Nam pause gate + partReviewMode='off' regression ----
  console.log('▶ Case 5: Tab Nam (partReviewMode=part1) dừng ở qa_scene1 & duyệt chạy tiếp scene2...');
  db.settings.engine = 'mock';
  const runOff = createRun({
    workflowId: 'video-thoi-trang-khong-voice',
    inputs: {
      model: modelAsset.id,
      background: bgAsset.id,
      outfits: [frontAsset.id],
      outfitBacks: { [frontAsset.id]: backAsset.id },
    },
    options: { motion: 'motion1', duration: '10s', videoEngine: 'muse', partReviewMode: 'off', captionMode: 'none' },
  });
  await waitUntil(() => runOff.status === 'done' || runOff.status === 'failed');
  assert.equal(runOff.status, 'done', 'partReviewMode=off phải chạy thẳng hoàn tất');
  assert.equal(runOff.stages.qa_part1?.status, 'skipped');

  // Test Tab Nam (dùng lib motion 16s tự tách 2 phân cảnh 10s + 6s) dừng ở qa_scene1 sau khi duyệt ảnh xem trước
  const maleMotionId = 'mot_test_nam_16s';
  db.videoMotions = db.videoMotions || [];
  db.videoMotions.push({
    id: maleMotionId,
    gender: 'male',
    title: 'Nam 16s Test',
    durationSec: 16,
    analysisStatus: 'done',
    hasBackView: false,
    hasBag: false,
    introBaseOutfit: false,
    holdProductIntro: false,
    startsFromBack: false,
    rawBgAssetId: bgAsset.id,
    rawBgPath: bgImg,
    sheetPaths: [],
    beats: [
      { startSec: 0, endSec: 5, shot: 'full-body', actionVi: 'Đứng tạo dáng', promptEn: '(MODEL) stands poised wearing {OUTFIT}' },
      { startSec: 5, endSec: 10, shot: 'full-body', actionVi: 'Bước tới nhẹ', promptEn: '(MODEL) steps slightly forward calmly' },
      { startSec: 10, endSec: 16, shot: 'full-body', actionVi: 'Xoay nghiêng chốt dáng', promptEn: '(MODEL) turns gently into a confident stance' },
    ],
  });
  save();
  const runNam = createRun({
    workflowId: 'video-thoi-trang-khong-voice-nam',
    inputs: {
      model: modelAsset.id,
      background: bgAsset.id,
      looks: [
        { items: { top: { front: frontAsset.id, back: backAsset.id } }, style: 'casual', main: frontAsset.id, text: '' },
      ],
    },
    options: { motion: `lib:${maleMotionId}`, autoSplitParts: true, videoEngine: 'muse', partReviewMode: 'part1', captionMode: 'none' },
  });
  await waitUntil(() => runNam.status === 'paused' || runNam.status === 'failed');
  if (runNam.status === 'paused' && runNam.stage === 'review') {
    resumeRun(runNam);
    await waitUntil(() => runNam.status === 'paused' || runNam.status === 'done' || runNam.status === 'failed');
  }
  assert.equal(runNam.stage, 'qa_scene1', `Tab Nam phải dừng ở qa_scene1 (thực tế: ${runNam.stage}, status: ${runNam.status}, err: ${runNam.error}, stages: ${JSON.stringify(Object.fromEntries(Object.entries(runNam.stages).map(([k,v])=>[k,v?.status])))})`);
  await approvePartQa(runNam, 'scene1', { note: 'Duyệt scene 1 nam' });
  await waitUntil(() => runNam.status === 'done' || runNam.status === 'failed');
  assert.equal(runNam.status, 'done', `Sau khi duyệt qa_scene1 Tab Nam phải chạy xong: ${runNam.error}`);
  console.log('  ✓ Case 5 PASS');

  console.log('\n🎉 TẤT CẢ 5 BÀI TEST MUSE PART QA & RETRY ĐỀU PASS 100%!');
} catch (e) {
  console.error('❌ TEST FAILED:', e?.stack || e);
  exitCode = 1;
} finally {
  fs.rmSync(TMP_DATA, { recursive: true, force: true });
  process.exit(exitCode);
}
