// Test tự động cho quy trình AI Dancing — Motion Control V2V 3 bước:
//   Test 1: An toàn chính sách (BANNED_DANCING_POLICY_RE) & độ dài prompt < 2200 ký tự cho mọi tổ hợp.
//   Test 2: FFmpeg colorMatchVideo thật trên 2 clip tổng hợp (lệch độ sáng / cân bằng trắng / độ bão hoà).
//   Test 3: Mock E2E 2 đoạn + KOL + trang phục + bối cảnh tự chọn (dừng duyệt 0 credit -> neo màu PNG -> cân màu & ghép).
//   Test 4: Mock E2E KOL mặc sẵn đồ + tắt Bước 2 (đi thẳng sang Motion Control dùng thẳng ảnh KOL).
//   Test 5: syncRun khi đổi Ảnh Bước 2 hoặc đổi kết quả Đoạn 1 (không lặp vô hạn).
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
const dancingMod = await import('../server/workflows/dancing.js');
const dancing = dancingMod.default;
const { BANNED_DANCING_POLICY_RE, buildKeyframePrompt, buildMotionPrompt } = dancingMod;
const { createRun, resumeRun, advance, resyncRun, viewRun } = await import('../server/workflows/runner.js');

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
  // ---- Test 1: Policy Safety & Prompt Length ----
  console.log('▶ Test 1: Kiểm tra an toàn chính sách & độ dài prompt...');
  const kfVariants = [];
  for (const hasProduct of [false, true]) {
    for (const hasBackground of [false, true]) {
      kfVariants.push({
        label: `keyframe(product=${hasProduct},bg=${hasBackground})`,
        text: buildKeyframePrompt(dancing.prompts.keyframe.text, { hasProduct, hasBackground }),
      });
    }
  }
  const mtVariants = [];
  for (const hasAnchor of [false, true]) {
    for (const hasBack of [false, true]) {
      for (const hasCustomBackground of [false, true]) {
        mtVariants.push({
          label: `motion(anchor=${hasAnchor},back=${hasBack},bg=${hasCustomBackground})`,
          text: buildMotionPrompt(dancing.prompts.motion.text, { hasAnchor, hasBack, hasCustomBackground }),
        });
      }
    }
  }
  for (const v of [...kfVariants, ...mtVariants]) {
    assert.ok(!BANNED_DANCING_POLICY_RE.test(v.text), `Từ khoá cấm xuất hiện trong ${v.label}: ${v.text.match(BANNED_DANCING_POLICY_RE)?.[0]}`);
    assert.ok(v.text.length < 2200, `${v.label} quá dài (${v.text.length} >= 2200)`);
    assert.ok(!/\{[a-z_]+\}/i.test(v.text), `${v.label} còn placeholder chưa điền`);
    assert.ok(!/same body proportions and silhouette as the dancer/i.test(v.text), `${v.label} còn câu ép dáng dancer gốc`);
  }
  assert.ok(!('replace' in dancing.prompts), 'Không dùng khoá prompt "replace" cũ (tránh custom prompt cũ trong db.json đè)');
  console.log('  ✓ Test 1 PASS (12 biến thể prompt đều an toàn chính sách & < 2200 ký tự)');

  // ---- Test 2: Real FFmpeg colorMatchVideo ----
  console.log('▶ Test 2: Kiểm tra FFmpeg colorMatchVideo (includeTop + matchSaturation)...');
  const cmClip1 = path.join(TMP_DATA, 'cm1.mp4');
  const cmClip2 = path.join(TMP_DATA, 'cm2.mp4');
  const cmOut = path.join(TMP_DATA, 'cm2-matched.mp4');
  makeClip(cmClip1, { color: '0xDECBB8', duration: 1.0 }); // sáng ấm
  makeClip(cmClip2, { color: '0xB6B6BD', duration: 1.0 }); // tối hơn + ám xanh lạnh mức thực tế (trong ngưỡng ±14)
  const refStats = await backgroundStats(cmClip1, { start: 0.55, dur: 0.4, includeTop: true });
  const rawStats = await backgroundStats(cmClip2, { start: 0.05, dur: 0.4, includeTop: true });
  const cmRes = await colorMatchVideo(cmClip1, cmClip2, cmOut, { includeTop: true, matchSaturation: true });
  assert.equal(cmRes.applied, true, 'colorMatchVideo phải áp dụng cân màu cho 2 clip lệch sáng/màu');
  assert.ok(fs.existsSync(cmOut), 'File cân màu đầu ra phải tồn tại');
  const postStats = await backgroundStats(cmOut, { start: 0.05, dur: 0.4, includeTop: true });
  const beforeDist = Math.abs(refStats.y - rawStats.y) + Math.abs(refStats.u - rawStats.u) + Math.abs(refStats.v - rawStats.v);
  const afterDist = Math.abs(refStats.y - postStats.y) + Math.abs(refStats.u - postStats.u) + Math.abs(refStats.v - postStats.v);
  console.log(`  · Sai lệch Y/U/V: trước=${beforeDist.toFixed(1)} -> sau=${afterDist.toFixed(1)} (ΔY=${(postStats.y - refStats.y).toFixed(1)}, ΔU=${(postStats.u - refStats.u).toFixed(1)}, ΔV=${(postStats.v - refStats.v).toFixed(1)})`);
  assert.ok(afterDist < beforeDist * 0.35, `Cân màu phải giảm mạnh sai lệch (${afterDist.toFixed(1)} vs ${beforeDist.toFixed(1)})`);
  assert.ok(Math.abs(postStats.y - refStats.y) < 5, 'Độ sáng Y sau cân màu phải lệch < 5');
  assert.ok(Math.abs(postStats.u - refStats.u) < 4, 'Kênh U sau cân màu phải lệch < 4');
  assert.ok(Math.abs(postStats.v - refStats.v) < 4, 'Kênh V sau cân màu phải lệch < 4');
  console.log('  ✓ Test 2 PASS');

  // Chuẩn bị dữ liệu mock chung cho Test 3–5
  db.settings.engine = 'mock';
  db.settings.watermarkMode = 'unblend';
  const modelImg = path.join(DIRS.assets, 'kol.png');
  const productImg = path.join(DIRS.assets, 'outfit-front.png');
  const backImg = path.join(DIRS.assets, 'outfit-back.png');
  const bgImg = path.join(DIRS.assets, 'bg-new.png');
  makePng(modelImg, '0xEAD9CE');
  makePng(productImg, '0x992233');
  makePng(backImg, '0x881F2F');
  makePng(bgImg, '0xDDD6CC');
  const modelAsset = { id: newId(), kind: 'model', name: 'kol.png', path: modelImg, createdAt: Date.now() };
  const productAsset = { id: newId(), kind: 'product', name: 'outfit-front.png', path: productImg, createdAt: Date.now() };
  const backAsset = { id: newId(), kind: 'product', name: 'outfit-back.png', path: backImg, createdAt: Date.now() };
  const bgAsset = { id: newId(), kind: 'background', name: 'bg-new.png', path: bgImg, createdAt: Date.now() };
  db.assets.push(modelAsset, productAsset, backAsset, bgAsset);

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

  // ---- Test 3: Mock E2E 2 đoạn + KOL + đồ + nền tự chọn ----
  console.log('▶ Test 3: Mock E2E 3 bước (2 đoạn + nền tự chọn + dừng duyệt + neo màu PNG + cân màu FFmpeg)...');
  const run3 = createRun({
    workflowId: 'dancing',
    sourceId: source.id,
    clipIds: [clip1.id, clip2.id],
    inputs: {
      model: modelAsset.id,
      product: productAsset.id,
      productBack: backAsset.id,
      background: bgAsset.id,
    },
  });
  await waitUntil(() => run3.status === 'paused' || run3.status === 'failed');
  assert.equal(run3.status, 'paused', `Phải dừng duyệt ở review_keyframe, thực tế: ${run3.status} (${run3.error})`);
  assert.equal(run3.stage, 'review_keyframe');
  const kfJob = db.jobs.find((j) => j.id === run3.stages._jobs['keyframe:first']);
  assert.ok(kfJob, 'Phải có job keyframe:first');
  assert.equal(kfJob.imagePaths.length, 4, 'Bước 2 phải nhận đủ 4 ảnh [frame, model, product, background]');
  assert.ok(kfJob.imagePaths[0].includes('first-frame'), 'Ảnh đầu tiên phải cắt từ clips[0]');

  const viewedPaused = viewRun(run3);
  assert.ok(viewedPaused.keyframe?.id === kfJob.id, 'viewRun phải trả field keyframe');
  assert.ok(viewedPaused.frameUrl, 'viewRun phải trả frameUrl');

  resumeRun(run3);
  await waitUntil(() => run3.status === 'done' || run3.status === 'failed');
  assert.equal(run3.status, 'done', `Run 3 phải hoàn thành, lỗi: ${run3.error}`);
  const mj1 = db.jobs.find((j) => j.id === run3.stages._jobs[`motion:${clip1.id}`]);
  const mj2 = db.jobs.find((j) => j.id === run3.stages._jobs[`motion:${clip2.id}`]);
  assert.equal(mj1.imagePaths.length, 2, 'Đoạn 1 phải nhận [keyframe, productBack]');
  assert.equal(mj2.imagePaths.length, 3, 'Đoạn 2 phải nhận [keyframe, anchorPNG, productBack]');
  assert.ok(mj2.imagePaths[1].endsWith('.png'), 'Neo màu Continuity Anchor phải là file PNG rgb24');
  assert.ok(run3.stages.merge?.note?.includes('cân màu'), `Bước merge phải có note cân màu: ${run3.stages.merge?.note}`);
  const mergeObj = db.merges.find((m) => m.id === run3.stages.merge?.mergeId);
  assert.ok(mergeObj?.outputPath && fs.existsSync(mergeObj.outputPath), 'Video ghép cuối cùng phải tồn tại');
  assert.equal(mergeObj.watermarkMode, 'unblend', 'Phải dùng watermarkMode unblend thay vì delogo cũ');
  console.log('  ✓ Test 3 PASS ·', run3.stages.merge.note);

  // ---- Test 4: Mock E2E tắt Bước 2 (ảnh KOL mặc sẵn đồ + nền) ----
  console.log('▶ Test 4: Mock E2E tắt Bước 2 (dùng thẳng ảnh KOL đã mặc sẵn đồ & đúng nền)...');
  const run4 = createRun({
    workflowId: 'dancing',
    sourceId: source.id,
    clipIds: [clip1.id],
    inputs: { model: modelAsset.id },
    options: { generateKeyframe: false },
  });
  await waitUntil(() => run4.status === 'done' || run4.status === 'failed');
  assert.equal(run4.status, 'done', `Run 4 phải xong, lỗi: ${run4.error}`);
  assert.equal(run4.stages.frame.status, 'skipped');
  assert.equal(run4.stages.keyframe.status, 'skipped');
  assert.equal(run4.stages.review_keyframe.status, 'skipped');
  const r4m = db.jobs.find((j) => j.id === run4.stages._jobs[`motion:${clip1.id}`]);
  assert.deepEqual(r4m.imagePaths, [modelAsset.path], 'Tắt Bước 2 phải gửi thẳng ảnh model vào Motion Control');
  console.log('  ✓ Test 4 PASS');

  // ---- Test 5: syncRun khi đổi Ảnh Bước 2 hoặc đổi kết quả Đoạn 1 ----
  console.log('▶ Test 5: Kiểm tra syncRun (đổi Ảnh Bước 2 & đổi kết quả Đoạn 1)...');
  const oldMj1Out = mj1.outputPath;
  const fakeV2 = path.join(DIRS.outputs, 'fake-mj1-v2.mp4');
  fs.copyFileSync(oldMj1Out, fakeV2);
  mj1.outputPath = fakeV2;
  const stale1 = resyncRun(run3);
  assert.equal(stale1, true, 'Đổi Đoạn 1 phải đánh dấu stale');
  assert.ok(!run3.stages._jobs[`motion:${clip2.id}`], 'Đổi Đoạn 1 phải xoá job Đoạn 2 cũ để chạy lại theo neo màu mới');
  assert.equal(run3.stages.merge.status, 'pending');
  await waitUntil(() => run3.status === 'done' || run3.status === 'failed');
  assert.equal(run3.status, 'done', 'Run 3 phải tự chạy lại Đoạn 2 và ghép xong');
  const stale1Repeat = resyncRun(run3);
  assert.equal(stale1Repeat, false, 'Gọi resyncRun lặp lại khi không đổi gì phải trả false (không lặp vô hạn)');

  const fakeKfV2 = path.join(DIRS.outputs, 'fake-kf-v2.png');
  fs.copyFileSync(kfJob.outputPath, fakeKfV2);
  kfJob.outputPath = fakeKfV2;
  const stale2 = resyncRun(run3);
  assert.equal(stale2, true, 'Đổi Ảnh Bước 2 phải đánh dấu stale');
  assert.ok(!run3.stages._jobs[`motion:${clip1.id}`], 'Đổi Ảnh Bước 2 phải làm lại cả Đoạn 1');
  await waitUntil(() => run3.status === 'paused' || run3.status === 'failed');
  assert.equal(run3.status, 'paused', 'Đổi Ảnh Bước 2 phải dừng duyệt lại');
  assert.equal(run3.stage, 'review_keyframe', 'Đổi Ảnh Bước 2 phải quay lại bước review_keyframe');
  assert.equal(run3.stages.review_keyframe.status, 'paused', 'Bước review_keyframe phải ở trạng thái paused');
  assert.ok(!run3.stages.review_keyframe.approved, 'Không được giữ cờ approved cũ sau khi đổi Ảnh Bước 2');
  console.log('  ✓ Test 5 PASS');

  console.log('\n🎉 TẤT CẢ 5 BÀI TEST AI DANCING MOTION CONTROL ĐỀU PASS 100%!');
} catch (e) {
  console.log('❌ TEST FAILED:', e?.stack || e);
  exitCode = 1;
} finally {
  fs.rmSync(TMP_DATA, { recursive: true, force: true });
  setTimeout(() => process.exit(exitCode), 50);
}
