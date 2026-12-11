// Kiểm thử tự động tính năng lưu & tái sử dụng bối cảnh đã làm sạch theo tên file (cleaned_bg__).
// CHẠY AN TOÀN VỚI DATA_DIR TẠM — KHÔNG chạm data/db.json thật.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-video-cleaned-bg-test-'));
process.env.DATA_DIR = tempDir;

const { db, DIRS } = await import('../server/db.js');
const {
  CLEANED_BG_PREFIX,
  sanitizeBgSlug,
  cleanedBgFilename,
  isCleanedBackgroundFilename,
  isCleanedBackgroundAsset,
  findExistingCleanedBackground,
  saveCleanedBackground,
  uniqueCleanedBgUploadPath,
} = await import('../server/cleanedBackgrounds.js');
const { WORKFLOWS } = await import('../server/workflows/index.js');
const { viewRun } = await import('../server/workflows/runner.js');

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function seedAsset(id, kind, name, { dir = DIRS.assets, fileName = `${id}.png`, extra = {} } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, fileName);
  fs.writeFileSync(filePath, TINY_PNG);
  const a = { id, kind, name, path: filePath, createdAt: Date.now(), ...extra };
  db.assets.push(a);
  return a;
}

function makeFakeStageCtx(run) {
  const createdJobs = [];
  const jobsMap = (run.stages._jobs ||= {});
  return {
    createdJobs,
    ctx: {
      run,
      inputs: run.inputs,
      stages: run.stages,
      state: (run.stages.background ||= { status: 'running' }),
      prompt: () => 'clean background prompt',
      asset: (id) => db.assets.find((a) => a.id === id) || null,
      assetPath: (id) => db.assets.find((a) => a.id === id)?.path || null,
      assetName: (id) => db.assets.find((a) => a.id === id)?.name || '',
      job: (key) => db.jobs.find((j) => j.id === jobsMap[key]) || null,
      ensureJob: (key, spec) => {
        let j = db.jobs.find((x) => x.id === jobsMap[key]);
        if (!j) {
          j = { id: `job_${createdJobs.length + 1}_${key}`, status: 'queued', attempts: [], ...spec };
          db.jobs.push(j);
          jobsMap[key] = j.id;
          createdJobs.push(j);
        }
        return j;
      },
      waitAll: (jobs) => (jobs.every((j) => j.status === 'done') ? 'done' : 'waiting'),
    },
  };
}

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (err) {
    results.push({ name, ok: false, err });
    console.error(`FAIL: ${name}\n`, err);
  }
}

try {
  await test('1. Filename normalization & detection (cleaned_bg__ & backward-compat)', async () => {
    assert.equal(sanitizeBgSlug('Quán Cafe Hà Nội 01.jpg'), 'quan-cafe-ha-noi-01');
    assert.equal(sanitizeBgSlug('cleaned_bg__studio-nang.png'), 'studio-nang');
    assert.equal(sanitizeBgSlug('Bối cảnh sạch #2 – Đường phố Sài Gòn.png'), 'duong-pho-sai-gon');
    assert.equal(cleanedBgFilename('Phòng Studio Đẹp.JPG', '.png'), `${CLEANED_BG_PREFIX}phong-studio-dep.png`);

    assert.equal(isCleanedBackgroundFilename('cleaned_bg__quan-cafe.png'), true);
    assert.equal(isCleanedBackgroundFilename('CLEANED_BG__Studio.jpg'), true);
    assert.equal(isCleanedBackgroundFilename('Bối cảnh sạch – Studio.png'), true);
    assert.equal(isCleanedBackgroundFilename('quan-cafe.jpg'), false);
    assert.equal(isCleanedBackgroundFilename('studio_01.png'), false);
  });

  await test('2. saveCleanedBackground writes into data/cleaned-backgrounds/ with cleaned_bg__ name', async () => {
    const rawBg = seedAsset('bg_raw_1', 'background', 'Quán Cafe Sáng.jpg');
    const fakeOutput = path.join(DIRS.outputs, 'out_clean_1.png');
    fs.writeFileSync(fakeOutput, TINY_PNG);

    const saved = saveCleanedBackground({ sourceAsset: rawBg, outputPath: fakeOutput, flowTitle: 'flow-bg-1', runId: 'run1' });
    assert.equal(saved.name, 'cleaned_bg__quan-cafe-sang.png');
    assert.equal(path.dirname(saved.path), DIRS.cleanedBackgrounds);
    assert.equal(path.basename(saved.path), 'cleaned_bg__quan-cafe-sang.png');
    assert.equal(fs.existsSync(saved.path), true);
    assert.equal(saved.isCleanedBackground, true);
    assert.equal(saved.cleanedFromAssetId, 'bg_raw_1');
    assert.equal(isCleanedBackgroundAsset(saved), true);
  });

  await test('3. anh-model skips Flow when selecting already-cleaned background directly', async () => {
    const cleanedBg = db.assets.find((a) => a.name === 'cleaned_bg__quan-cafe-sang.png');
    assert.ok(cleanedBg);

    const wf = WORKFLOWS['anh-model'];
    const bgStage = wf.stages.find((s) => s.id === 'background');
    const run = {
      id: 'run_direct_clean',
      workflow: 'anh-model',
      clipIds: [],
      inputs: { backgrounds: [cleanedBg.id], background: cleanedBg.id },
      options: { cleanBackground: true },
      stages: {},
    };
    const { ctx, createdJobs } = makeFakeStageCtx(run);
    const res = await bgStage.run(ctx);

    assert.equal(res, 'done');
    assert.equal(createdJobs.length, 0);
    assert.deepEqual(run.stages.background.assetIds, [cleanedBg.id]);
    assert.deepEqual(run.stages.background.reused, [true]);

    const view = viewRun(run);
    assert.equal(view.backgrounds.length, 1);
    assert.equal(view.backgrounds[0].reused, true);
    assert.equal(view.backgrounds[0].name, 'cleaned_bg__quan-cafe-sang.png');
  });

  await test('4. anh-model reuses cached cleaned_bg__ file when original raw background is selected again', async () => {
    const rawBg = db.assets.find((a) => a.id === 'bg_raw_1');
    const cleanedBg = db.assets.find((a) => a.name === 'cleaned_bg__quan-cafe-sang.png');
    const wf = WORKFLOWS['anh-model'];
    const bgStage = wf.stages.find((s) => s.id === 'background');

    const run = {
      id: 'run_reuse_by_raw',
      workflow: 'anh-model',
      clipIds: [],
      inputs: { backgrounds: [rawBg.id], background: rawBg.id },
      options: { cleanBackground: true },
      stages: {},
    };
    const { ctx, createdJobs } = makeFakeStageCtx(run);
    const res = await bgStage.run(ctx);

    assert.equal(res, 'done');
    assert.equal(createdJobs.length, 0);
    assert.deepEqual(run.stages.background.assetIds, [cleanedBg.id]);
    assert.deepEqual(run.stages.background.reused, [true]);
  });

  await test('5. Disk-only cleaned_bg__ file in data/cleaned-backgrounds/ is auto-discovered by filename', async () => {
    const rawDiskBg = seedAsset('bg_raw_disk', 'background', 'Phố Cổ Hội An.jpg');
    const diskCleanFile = path.join(DIRS.cleanedBackgrounds, 'cleaned_bg__pho-co-hoi-an.png');
    fs.writeFileSync(diskCleanFile, TINY_PNG);

    const found = findExistingCleanedBackground(rawDiskBg);
    assert.ok(found);
    assert.equal(found.reused, true);
    assert.equal(found.reason, 'cached_file');
    assert.equal(found.asset.name, 'cleaned_bg__pho-co-hoi-an.png');
    assert.equal(found.asset.isCleanedBackground, true);
  });

  await test('6. Mixed selection: 1 already-cleaned + 1 brand-new background -> only 1 Flow job created', async () => {
    const cleanedBg = db.assets.find((a) => a.name === 'cleaned_bg__quan-cafe-sang.png');
    const brandNewBg = seedAsset('bg_new_99', 'background', 'Bãi Biển Đà Nẵng.jpg');
    const wf = WORKFLOWS['anh-model'];
    const bgStage = wf.stages.find((s) => s.id === 'background');

    const run = {
      id: 'run_mixed',
      workflow: 'anh-model',
      clipIds: [],
      inputs: { backgrounds: [cleanedBg.id, brandNewBg.id], background: cleanedBg.id },
      options: { cleanBackground: true },
      stages: {},
    };
    const { ctx, createdJobs } = makeFakeStageCtx(run);
    const res1 = await bgStage.run(ctx);
    assert.equal(res1, 'waiting');
    assert.equal(createdJobs.length, 1);
    assert.equal(createdJobs[0].imagePaths[0], brandNewBg.path);
    assert.equal(run.stages.background.assetIds[0], cleanedBg.id);
    assert.equal(run.stages.background.reused[0], true);

    // Giả lập job Flow hoàn thành
    const newOut = path.join(DIRS.outputs, 'out_clean_danang.png');
    fs.writeFileSync(newOut, TINY_PNG);
    createdJobs[0].status = 'done';
    createdJobs[0].outputPath = newOut;
    createdJobs[0].attempts = [{ outputPath: newOut, flowTitle: 'flow-danang' }];

    const res2 = await bgStage.run(ctx);
    assert.equal(res2, 'done');
    assert.equal(run.stages.background.reused[0], true);
    assert.equal(run.stages.background.reused[1], false);
    const savedNew = db.assets.find((a) => a.id === run.stages.background.assetIds[1]);
    assert.ok(savedNew);
    assert.equal(savedNew.name, 'cleaned_bg__bai-bien-da-nang.png');
    assert.equal(path.dirname(savedNew.path), DIRS.cleanedBackgrounds);
  });

  await test('7. Re-uploaded file with cleaned_bg__ filename is recognized & gets unique path', async () => {
    const u1 = uniqueCleanedBgUploadPath('cleaned_bg__quan-cafe-sang.png', '.png');
    // Đã tồn tại cleaned_bg__quan-cafe-sang.png nên tạo hậu tố tránh ghi đè file khác
    assert.notEqual(u1.fileName, 'cleaned_bg__quan-cafe-sang.png');
    assert.equal(isCleanedBackgroundFilename(u1.fileName), true);
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`\nKết quả: ${results.length - failed.length}/${results.length} PASS`);
  if (failed.length) process.exitCode = 1;
} finally {
  await new Promise((r) => setTimeout(r, 150));
  fs.rmSync(tempDir, { recursive: true, force: true });
}
