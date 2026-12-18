import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'web-video-manual-kit-'));
process.env.DATA_DIR = TMP_DATA;

const { db, DIRS } = await import('../server/db.js');
const {
  createJob,
  retryJob,
  settledHooks,
  buildManualFlowPrompt,
  prepareManualInputsDir,
  applyManualFileToJob,
  findLatestDownloadForJob,
  markDownloadImported,
} = await import('../server/queue.js');

const waitFor = async (pred, timeoutMs = 6000) => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('Timeout waiting for condition');
};

try {
  // 1. Không còn flowJobCooldownSec trong DEFAULT_SETTINGS
  assert.equal(db.settings.flowJobCooldownSec, undefined);

  // 2. buildManualFlowPrompt bỏ sạch thẻ @Image / @flowTitle / <IMAGE_REF_n> và giữ đúng thứ tự ảnh
  const img1 = path.join(TMP_DATA, 'model_nu.png');
  const img2 = path.join(TMP_DATA, 'ao_dai_trang.jpg');
  fs.writeFileSync(img1, Buffer.from('fake-png-1'));
  fs.writeFileSync(img2, Buffer.from('fake-jpg-2'));
  db.assets.push(
    { id: 'a1', name: 'KOL Nữ Xinh: Đứng Thẳng', path: img1, flowTitle: 'vs-00d8a16a1b731ace' },
    { id: 'a2', name: 'Áo Dài Tết "2027" <Đỏ>', path: img2 },
  );

  const rawPrompt = 'The @Image1 model wears @Image2 garment. Ref t@@Image1 and @vs-00d8a16a1b731ace and <IMAGE_REF_2>.';
  const manualPrompt = buildManualFlowPrompt(rawPrompt, [img1, img2], { [img1]: 'vs-00d8a16a1b731ace' });
  assert.equal(manualPrompt.includes('@'), false, 'manualPrompt không được còn dấu @');
  assert.ok(manualPrompt.includes('image 1 = KOL Nữ Xinh: Đứng Thẳng; image 2 = Áo Dài Tết "2027" <Đỏ>'));
  assert.ok(manualPrompt.includes('The image 1 model wears image 2 garment. Ref the image 1 and image 1 and image 2.'));
  // Gọi lần 2 không nhân đôi header
  const manualPrompt2 = buildManualFlowPrompt(manualPrompt, [img1, img2]);
  assert.equal(manualPrompt2.match(/Reference images attached in exact order:/g)?.length, 1);

  // 3. prepareManualInputsDir đánh số 01_, 02_, loại bỏ ký tự cấm Windows và ghi file 00_PROMPT_DAN_THANG.txt
  const imageJob = {
    id: 'job_test_1',
    type: 'image',
    status: 'failed',
    error: 'unusual activity',
    imagePaths: [img1, img2],
    prompt: rawPrompt,
    rawPrompt: true,
    attempts: [],
  };
  db.jobs.unshift(imageJob);

  const prep = prepareManualInputsDir(imageJob);
  assert.equal(prep.inputCount, 2);
  const basenames = prep.files.map((f) => path.basename(f));
  assert.equal(basenames[0], '00_PROMPT_DAN_THANG.txt');
  assert.ok(basenames[1].startsWith('01_'));
  assert.ok(basenames[2].startsWith('02_'));
  assert.equal(/[<>:"/\\|?*]/.test(basenames[1]), false);
  assert.equal(/[<>:"/\\|?*]/.test(basenames[2]), false);
  assert.ok(fs.readFileSync(prep.files[0], 'utf8').includes('Reference images attached in exact order:'));

  // 4. findLatestDownloadForJob + markDownloadImported + applyManualFileToJob + settledHooks
  const downloadsDir = path.join(TMP_DATA, 'Downloads');
  fs.mkdirSync(downloadsDir, { recursive: true });
  const oldImg = path.join(downloadsDir, 'older.png');
  const newImg = path.join(downloadsDir, 'flow_result.png');
  const crFile = path.join(downloadsDir, 'partial.png.crdownload');
  const wrongVid = path.join(downloadsDir, 'video.mp4');
  fs.writeFileSync(oldImg, Buffer.from('old-image-data'));
  fs.writeFileSync(newImg, Buffer.from('new-image-data'));
  fs.writeFileSync(crFile, Buffer.from('partial'));
  fs.writeFileSync(wrongVid, Buffer.from('video'));
  const tOld = new Date(Date.now() - 5000);
  const tNew = new Date(Date.now() - 1000);
  fs.utimesSync(oldImg, tOld, tOld);
  fs.utimesSync(newImg, tNew, tNew);

  const found1 = findLatestDownloadForJob(imageJob, { downloadsDir });
  assert.equal(found1?.name, 'flow_result.png');

  let hookedJobId = null;
  const hook = (j) => {
    if (j.id === imageJob.id) hookedJobId = j.id;
  };
  settledHooks.push(hook);
  await applyManualFileToJob(imageJob, found1.path, { note: 'Lấy từ Downloads: ' + found1.name, source: 'manual-downloads' });
  markDownloadImported(found1.fingerprint);
  await new Promise((r) => setTimeout(r, 20));
  const hookIdx = settledHooks.indexOf(hook);
  if (hookIdx >= 0) settledHooks.splice(hookIdx, 1);

  assert.equal(imageJob.status, 'done');
  assert.equal(imageJob.error, null);
  assert.ok(imageJob.outputPath && fs.existsSync(imageJob.outputPath));
  assert.equal(hookedJobId, imageJob.id);

  const found2 = findLatestDownloadForJob(imageJob, { downloadsDir });
  assert.equal(found2?.name, 'older.png', 'File đã nạp phải bị bỏ qua ở lần tìm tiếp theo');

  // 5. createJob + retryJob chạy bình thường ngay lập tức không bị pause hay cooldown
  db.settings.engine = 'mock';
  const autoJob = createJob({
    type: 'image',
    videoLabel: 'Job chạy ngay',
    imagePaths: [img1],
    prompt: 'Direct run prompt',
    rawPrompt: true,
  });
  await waitFor(() => autoJob.status === 'done');

  const manualFailed = {
    id: 'job_failed_retry',
    type: 'image',
    status: 'failed',
    error: 'some error',
    imagePaths: [img1],
    prompt: 'Retry me',
    rawPrompt: true,
    attempts: [],
  };
  db.jobs.unshift(manualFailed);
  retryJob(manualFailed);
  await waitFor(() => manualFailed.status === 'done');

  // DIRS vẫn thuộc TMP_DATA
  assert.ok(DIRS.outputs.startsWith(TMP_DATA));
  await new Promise((r) => setTimeout(r, 150));
  console.log('test-manual-flow-kit: OK');
} finally {
  fs.rmSync(TMP_DATA, { recursive: true, force: true });
}
