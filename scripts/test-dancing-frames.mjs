import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wv-df-test-'));
process.env.DATA_DIR = tmpDir;

try {
  const { probe } = await import('../server/ffmpeg.js');
  const {
    extractClipFramesAndGrids,
    measureImageLuma,
    splitGridToFrames,
    prepareAudioTrackForClips,
    assembleFramesToVideo,
  } = await import('../server/dancingFrames.js');
  const { default: dancingFrames } = await import('../server/workflows/dancing-frames.js');
  const { db } = await import('../server/db.js');

  // 1. Synthesize 2s 9:16 test MP4 with moving white box + 440Hz audio
  const sampleMp4 = path.join(tmpDir, 'dance-sample.mp4');
  execFileSync(ffmpegPath, [
    '-y',
    '-f', 'lavfi', '-i', 'color=c=navy:s=360x640:d=2:r=30',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-vf', "drawbox=x='40+100*t':y='120+80*sin(t*3)':w=90:h=160:color=white:t=fill",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k',
    '-shortest', sampleMp4,
  ], { stdio: 'ignore', windowsHide: true });

  const clips = [{ id: 'c1', path: sampleMp4, start: 0, end: 2 }];

  // 2. Test 2x2 @ 10fps -> 20 frames -> 5 grids (each 1080x1920)
  const w2 = path.join(tmpDir, 'work-2x2');
  const ext2 = await extractClipFramesAndGrids({ clips, workDir: w2, fps: 10, layout: '2x2' });
  assert.equal(ext2.aspectRatio, '9:16');
  assert.equal(ext2.outW, 1080);
  assert.equal(ext2.outH, 1920);
  assert.equal(ext2.totalFrames, 20);
  assert.equal(ext2.grids.length, 5);
  assert.ok(fs.existsSync(ext2.anchorFramePath));
  const g0Info = await probe(ext2.grids[0].gridPath);
  assert.equal(g0Info.width, 1080);
  assert.equal(g0Info.height, 1920);

  // 3. Test 3x3 @ 8fps -> 16 frames -> 2 grids (last validCount = 7)
  const w3 = path.join(tmpDir, 'work-3x3');
  const ext3 = await extractClipFramesAndGrids({ clips, workDir: w3, fps: 8, layout: '3x3' });
  assert.equal(ext3.totalFrames, 16);
  assert.equal(ext3.grids.length, 2);
  assert.equal(ext3.grids[0].validCount, 9);
  assert.equal(ext3.grids[1].validCount, 7);

  // 4. Split all 5 2x2 grids back into 20 Full HD 1080x1920 frames
  const outFramesDir = path.join(w2, 'out-frames');
  let cursor = 1;
  for (const g of ext2.grids) {
    const emitted = await splitGridToFrames({
      gridImagePath: g.gridPath,
      cols: ext2.cols,
      rows: ext2.rows,
      validCount: g.validCount,
      outDir: outFramesDir,
      startNumber: cursor,
      outW: ext2.outW,
      outH: ext2.outH,
      trimPct: 0.012,
    });
    cursor += emitted.length;
  }
  assert.equal(cursor - 1, 20);
  const f1Info = await probe(path.join(outFramesDir, 'frame_00001.png'));
  assert.equal(f1Info.width, 1080);
  assert.equal(f1Info.height, 1920);

  // 5. Luma probe sanity check
  const luma = await measureImageLuma(ext2.grids[0].gridPath);
  assert.ok(luma > 0 && luma < 255, `Unexpected luma: ${luma}`);

  // 6. Prepare synced audio track
  const audioFile = await prepareAudioTrackForClips({
    clips,
    sourceAudioPath: null,
    dest: path.join(w2, 'synced-audio.m4a'),
  });
  assert.ok(audioFile && fs.existsSync(audioFile));

  // 7. Assemble all 3 smooth modes: raw, blend, mci
  for (const mode of ['raw', 'blend', 'mci']) {
    const dest = path.join(w2, `out-${mode}.mp4`);
    const res = await assembleFramesToVideo({
      framesDir: outFramesDir,
      frameCount: 20,
      extractFps: 10,
      targetFps: 30,
      smoothMode: mode,
      targetDuration: ext2.totalDuration,
      outW: 1080,
      outH: 1920,
      audioFile,
      dest,
    });
    assert.equal(res.width, 1080, `${mode} width`);
    assert.equal(res.height, 1920, `${mode} height`);
    assert.equal(res.hasAudio, true, `${mode} hasAudio`);
    assert.ok(Math.abs(res.duration - ext2.totalDuration) <= 0.25, `${mode} duration ${res.duration} vs ${ext2.totalDuration}`);
    if (mode !== 'raw') {
      assert.equal(res.fps, 30, `${mode} fps must be 30`);
    }
  }

  // 8. Test dancingFrames.sync(run): changing grid:2 resets ONLY merge stage
  db.jobs.push(
    { id: 'dfg0', outputPath: '/tmp/g0.png', attempts: [] },
    { id: 'dfg1', outputPath: '/tmp/g1.png', attempts: [] },
    { id: 'dfg2', outputPath: '/tmp/g2-v2.png', attempts: [] },
  );
  db.merges.push({ id: 'dfm1', inputPaths: ['/tmp/g0.png', '/tmp/g1.png', '/tmp/g2-v1.png'] });
  const run = {
    id: 'dfr1',
    status: 'done',
    stages: {
      _jobs: { 'grid:0': 'dfg0', 'grid:1': 'dfg1', 'grid:2': 'dfg2' },
      extract: { grids: [{ index: 0 }, { index: 1 }, { index: 2 }] },
      merge: { status: 'done', mergeId: 'dfm1' },
    },
  };
  assert.equal(dancingFrames.sync(run), true);
  assert.equal(run.stages.merge.status, 'pending');
  assert.equal(run.stages._jobs['grid:0'], 'dfg0');
  assert.equal(run.stages._jobs['grid:1'], 'dfg1');
  assert.equal(run.stages._jobs['grid:2'], 'dfg2');

  console.log('ALL_DANCING_FRAMES_TESTS_PASSED');
} finally {
  await new Promise((r) => setTimeout(r, 200));
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
