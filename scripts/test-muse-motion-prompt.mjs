// Test tự động cho:
// 1. Direct Antigravity motion analysis (antigravity:pending -> updateVideoMotion -> done, 0% ChatGPT)
// 2. Muse-Pro cinematography compiler (engine: 'muse' vs 'flow', Female & Male)
// 3. HAIR PLACEMENT (STRICT) rule on all 5 front-view female image prompts (and NOT on back-view)
// 4. In-Scene camera angle matching (inSceneFramingEn) + strict 1:1 body lock
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-motion-prompt-test-'));
process.env.DATA_DIR = TMP_DATA;

const { db, DIRS, save } = await import('../server/db.js');
const { compileMotionBeatsToPrompt, parseMotionAnalysisJson, splitMotionIntoParts, rebalanceBeatsForSmoothPacing } = await import('../server/videoMotionAnalyzer.js');
const { updateVideoMotion, previewMusePrompt, viewVideoMotion, snapshotVideoMotion } = await import('../server/videoMotions.js');
const { syncRunMotion, viewRun } = await import('../server/workflows/runner.js');
const { buildFemaleLookPrompt, buildFemaleLookIntroPrompt, buildLibInScenePrompt } = await import('../server/workflows/video-thoi-trang-khong-voice.js');
const { BASE_RENDER_TEMPLATE_FEMALE } = await import('../server/workflows/anh-model-schema.js');
const { buildFbConceptRenderPrompt } = await import('../server/workflows/fb-concept-prompts.js');
const { buildBikiniTryOnPrompt, BASE_BIKINI_RENDER_TEMPLATE } = await import('../server/workflows/bikini-prompts.js');
const { ANCHOR_PROMPT } = await import('../server/workflows/dancing-frames.js');

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (e) {
    console.error(`FAIL: ${name} ->`, e.message);
    process.exitCode = 1;
  }
}

try {
  await test('1. parseMotionAnalysisJson & updateVideoMotion support Muse-Pro fields and direct completion', async () => {
    const rawJson = JSON.stringify({
      title: 'Test Muse Pro Motion',
      summaryVi: 'Quay lưng → búi tóc → kết dáng',
      inSceneFramingEn: 'full-body eye-level tripod centered in front of dark glass wardrobe',
      facialActingArcEn: 'Candid focused concentration while styling hair -> warm poised eye-contact smile reveal',
      museDirectivesEn: 'Keep hair neatly pinned up after 3.0s; solid silk fabric with zero invented prints.',
      seamNotes: 'End Part 1 centered holding white clutch; start Part 2 with torso close-up of same outfit.',
      beats: [
        {
          startSec: 0,
          endSec: 2,
          shot: 'back-view',
          transition: 'continuous',
          framing: 'medium-full rear view, eye-level fixed mirror camera',
          handsProps: 'right hand steadies lower back, left hand pulls back zipper up smoothly',
          facialArc: 'back turned away (no face visible)',
          gazeExpression: 'head upright facing mirror ahead',
          hairFabricPhysics: 'long hair parted over left shoulder before zipping; smooth clean solid fabric',
          pacing: 'calm unhurried motion',
          actionVi: 'Quay lưng kéo khóa',
          promptEn: 'Standing with back to camera, she zips up the back closure of {OUTFIT}.',
        },
        {
          startSec: 2,
          endSec: 5,
          shot: 'waist-up',
          transition: 'jump-cut',
          framing: 'waist-up front mirror shot, eye-level fixed camera',
          handsProps: 'both hands lift behind head to twist hair into high bun',
          facialArc: 'focused candid concentration (NOT smiling)',
          gazeExpression: 'eyes focused upward/mirror reflection, lips relaxed',
          microExpressions: 'relaxed brows, subtle natural blink, lips gently closed without forced grin',
          hairFabricPhysics: 'all hair gathered upward into clean high bun, leaving collarbone clear',
          pacing: 'steady poised tempo',
          actionVi: 'Búi tóc cao',
          promptEn: 'Facing the mirror, she gathers her hair into a neat high bun.',
        },
      ],
    });
    const parsed = parseMotionAnalysisJson(rawJson, { durationSec: 5, gender: 'female' });
    assert.equal(parsed.inSceneFramingEn.includes('dark glass wardrobe'), true);
    assert.equal(parsed.beats[0].transition, 'continuous');
    assert.equal(parsed.beats[1].transition, 'jump-cut');
    assert.equal(parsed.beats[0].handsProps.includes('left hand pulls back zipper'), true);

    // Seed pending antigravity record (0% ChatGPT)
    db.videoMotions = [{
      id: 'agtest01',
      gender: 'female',
      platform: 'tiktok',
      durationSec: 5,
      analysisStatus: 'antigravity:pending',
      rawBgPath: path.join(DIRS.videoMotions, 'fake-bg.png'),
      beats: [],
      createdAt: Date.now(),
    }];
    save();
    assert.equal(viewVideoMotion(db.videoMotions[0]).pendingAntigravity, true);

    const updated = await updateVideoMotion('agtest01', {
      ...parsed,
      refinedBy: 'Antigravity',
      refinedAt: Date.now(),
    });
    assert.equal(updated.analysisStatus, 'done');
    assert.equal(updated.analysisModel, 'Antigravity');
    assert.equal(updated.musePro, true);
    assert.equal(updated.pendingAntigravity, false);

    const preview = previewMusePrompt('agtest01');
    assert.ok(preview.parts[0].prompt.includes('[Hard jump cut | waist-up front mirror shot'));
    assert.ok(preview.parts[0].prompt.includes('Hands/props:'));
    assert.ok(preview.parts[0].prompt.includes('Muse Continuity & Realism Directives:'));
  });

  await test('2. compileMotionBeatsToPrompt & buildLibInScenePrompt separate Muse vs Flow', async () => {
    const motion = db.videoMotions[0];
    const flowPrompt = compileMotionBeatsToPrompt({ motion, targetSec: 5, inScene: true, engine: 'flow' });
    const musePrompt = compileMotionBeatsToPrompt({ motion, targetSec: 5, inScene: true, engine: 'muse' });

    assert.equal(flowPrompt.includes('Hands/props:'), false, 'Flow prompt must remain compact');
    assert.equal(musePrompt.includes('[Continuous smooth motion | medium-full rear view'), true);
    assert.equal(musePrompt.includes('[Hard jump cut | waist-up front mirror shot'), true);
    assert.equal(musePrompt.includes('Facial acting & gaze:'), true);
    assert.equal(musePrompt.includes('Micro-expressions:'), true);
    assert.equal(musePrompt.includes('Facial Acting Arc:'), true);
    assert.equal(musePrompt.includes('Hair & fabric:'), true);
    assert.equal(musePrompt.includes('Pacing:'), true);
    assert.equal(musePrompt.includes('Muse Continuity & Realism Directives:'), true);

    const fullMuse = buildLibInScenePrompt({
      motion,
      outfits: [{ p1: { front: '@Image1', back: '@Image2' }, p2: { front: '@Image1', back: '@Image2' }, caption: '' }],
      duration: '10s',
      captionMode: 'none',
      part: 'part2',
      partIndex: 1,
      partCount: 2,
      startTag: '@Image3',
      videoEngine: 'muse',
    });
    assert.ok(fullMuse.includes('MUSE REALISM, BODY & CONTINUITY LOCK:'));
    assert.ok(fullMuse.includes('FACIAL ACTING & ANTI-FROZEN-FACE LOCK:'));
    assert.ok(fullMuse.includes('Seam continuity from previous part:'));
    assert.ok(fullMuse.includes('full bust volume, narrow waist, full rounded hips'));

    const fullFlow = buildLibInScenePrompt({
      motion,
      outfits: [{ p1: { front: '@Image1', back: '@Image2' }, p2: { front: '@Image1', back: '@Image2' }, caption: '' }],
      duration: '10s',
      captionMode: 'none',
      part: 'single',
      videoEngine: 'flow',
    });
    assert.ok(fullFlow.includes('never a frozen static smile'));
  });

  await test('3. HAIR PLACEMENT rule & inSceneFramingEn on all front-view female prompts', async () => {
    const intro = buildFemaleLookIntroPrompt({
      inSceneFramingEn: 'eye-level 9:16 tripod, full body head-to-toe',
      cameraStyle: 'steady indoor mirror camera',
    });
    assert.ok(intro.includes('HAIR PLACEMENT (STRICT'));
    assert.ok(intro.includes('CAMERA ANGLE & SUBJECT PLACEMENT MATCH'));
    assert.ok(intro.includes('full body head-to-toe'));

    const lookFront = buildFemaleLookPrompt({
      items: { dress: 'a1' },
      hasSceneBg: true,
      inSceneFramingEn: 'centered full-body shot at 2.5m distance',
    });
    assert.ok(lookFront.includes('HAIR PLACEMENT (STRICT'));
    assert.ok(lookFront.includes('CAMERA ANGLE & SUBJECT PLACEMENT MATCH'));
    assert.ok(lookFront.includes('2.5m distance'));

    assert.ok(BASE_RENDER_TEMPLATE_FEMALE.includes('HAIR PLACEMENT (STRICT'));

    const fbFront = buildFbConceptRenderPrompt({
      gender: 'female',
      items: { dress: 'a1' },
      blueprint: { shotType: 'full_body', posePrompt: 'Standing facing camera with soft smile' },
    });
    assert.ok(fbFront.includes('HAIR PLACEMENT (STRICT'));

    const fbBack = buildFbConceptRenderPrompt({
      gender: 'female',
      items: { dress: 'a1' },
      blueprint: { shotType: 'full_body', posePrompt: 'Standing back view facing away from camera' },
    });
    assert.equal(fbBack.includes('HAIR PLACEMENT (STRICT'), false, 'Back-view concept must NOT force hair-behind-front-outfit rule');

    assert.ok(buildBikiniTryOnPrompt({ items: { set: 'b1' } }).includes('HAIR PLACEMENT (STRICT'));
    assert.ok(BASE_BIKINI_RENDER_TEMPLATE.includes('HAIR PLACEMENT (STRICT'));
    assert.ok(ANCHOR_PROMPT.includes('HAIR PLACEMENT (STRICT'));
  });

  await test('4. splitMotionIntoParts respects explicit partPlan (Muse 12s / Flow 10s) and keeps every beat >= 1.2s', async () => {
    const dense13 = {
      durationSec: 16.3,
      beats: [
        { startSec: 0, endSec: 1.5, transition: 'continuous', shot: 'back-view', handsProps: 'zipper', actionVi: 'Kéo khóa', promptEn: 'Zips up back closure' },
        { startSec: 1.5, endSec: 3.5, transition: 'jump-cut', shot: 'waist-up', handsProps: 'hair pin', actionVi: 'Búi tóc', promptEn: 'Gathers hair into high bun' },
        { startSec: 3.5, endSec: 4.8, transition: 'jump-cut', shot: 'close-up', handsProps: 'cushion puff', actionVi: 'Dặm phấn', promptEn: 'Dabs cushion puff' },
        { startSec: 4.8, endSec: 5.5, transition: 'continuous', shot: 'close-up', handsProps: 'mascara', actionVi: 'Chuốt mascara', promptEn: 'Applies mascara' },
        { startSec: 5.5, endSec: 7.0, transition: 'jump-cut', shot: 'close-up', handsProps: 'earrings', actionVi: 'Đeo bông tai', promptEn: 'Fastens earrings' },
        { startSec: 7.0, endSec: 8.1, transition: 'jump-cut', shot: 'full-body', actionVi: 'Tựa tủ', promptEn: 'Leans lightly near glass cabinet' },
        { startSec: 8.1, endSec: 9.0, transition: 'jump-cut', shot: 'full-body', handsProps: 'bracelet', actionVi: 'Cài vòng', promptEn: 'Fastens pearl bracelet' },
        { startSec: 9.0, endSec: 9.8, transition: 'continuous', shot: 'full-body', handsProps: 'clutch', actionVi: 'Cầm ví', promptEn: 'Holds white clutch' },
        { startSec: 9.8, endSec: 10.9, transition: 'jump-cut', shot: 'close-up', handsProps: 'clutch', actionVi: 'Cận ví', promptEn: 'Close-up of clutch and waist' },
        { startSec: 10.9, endSec: 12.2, transition: 'jump-cut', shot: 'full-body', actionVi: 'Bước tiến', promptEn: 'Steps forward gracefully' },
        { startSec: 12.2, endSec: 13.7, transition: 'jump-cut', shot: 'full-body', actionVi: 'Quét vạt', promptEn: 'Sweeps lower side fabric' },
        { startSec: 13.7, endSec: 15.2, transition: 'continuous', shot: 'full-body', actionVi: 'Xoay nghiêng', promptEn: 'Turns 90-degree side profile' },
        { startSec: 15.2, endSec: 16.3, transition: 'jump-cut', shot: 'full-body', actionVi: 'Chốt dáng', promptEn: 'Returns front pose' },
      ],
      partPlan: [
        { labelVi: 'Hồi 1: Chuẩn bị trước gương', beatRange: [0, 5], museDurationSec: 9, flowDurationSec: 8, reasonVi: 'Dừng đúng jump-cut 7.0s' },
        { labelVi: 'Hồi 2: Toàn thân tạo dáng', beatRange: [5, 13], museDurationSec: 12, flowDurationSec: 10, reasonVi: 'Giãn 12s trên Muse AI' },
      ],
    };

    const muse = splitMotionIntoParts(dense13, { engine: 'muse', minBeatSec: 1.2 });
    assert.equal(muse.source, 'partPlan');
    assert.equal(muse.partCount, 2);
    assert.deepEqual(muse.parts.map((p) => p.duration), ['9s', '12s']);
    assert.equal(muse.parts[0].beats.length, 5);
    assert.equal(muse.parts[1].beats.length, 8);
    assert.equal(muse.parts[0].beats.length + muse.parts[1].beats.length, 13);
    assert.ok(muse.parts[0].minBeatSecActual >= 1.2, `Part 1 Muse min beat must be >= 1.2s, got ${muse.parts[0].minBeatSecActual}`);
    assert.ok(muse.parts[1].minBeatSecActual >= 1.2, `Part 2 Muse min beat must be >= 1.2s, got ${muse.parts[1].minBeatSecActual}`);
    assert.equal(muse.parts[0].labelVi, 'Hồi 1: Chuẩn bị trước gương');

    const flow = splitMotionIntoParts(dense13, { engine: 'flow', minBeatSec: 1.2 });
    assert.equal(flow.source, 'partPlan');
    assert.equal(flow.partCount, 2);
    assert.deepEqual(flow.parts.map((p) => p.duration), ['8s', '10s']);
    assert.ok(flow.parts[0].minBeatSecActual >= 1.2, `Part 1 Flow min beat must be >= 1.2s, got ${flow.parts[0].minBeatSecActual}`);
    assert.ok(flow.parts[1].minBeatSecActual >= 1.2, `Part 2 Flow min beat must be >= 1.2s, got ${flow.parts[1].minBeatSecActual}`);
  });

  await test('5. Auto smart splitter cuts at balanced jump-cut seam (NOT rigid 10s+6s) and allows Muse up to 12s', async () => {
    const denseAuto = {
      durationSec: 16.3,
      beats: [
        { startSec: 0, endSec: 1.5, transition: 'continuous', shot: 'back-view', handsProps: 'zipper', actionVi: 'Kéo khóa', promptEn: 'Zips up back closure' },
        { startSec: 1.5, endSec: 3.5, transition: 'jump-cut', shot: 'waist-up', handsProps: 'hair pin', actionVi: 'Búi tóc', promptEn: 'Gathers hair into high bun' },
        { startSec: 3.5, endSec: 4.8, transition: 'jump-cut', shot: 'close-up', handsProps: 'cushion puff', actionVi: 'Dặm phấn', promptEn: 'Dabs cushion puff' },
        { startSec: 4.8, endSec: 5.5, transition: 'continuous', shot: 'close-up', handsProps: 'mascara', actionVi: 'Chuốt mascara', promptEn: 'Applies mascara' },
        { startSec: 5.5, endSec: 7.0, transition: 'jump-cut', shot: 'close-up', handsProps: 'earrings', actionVi: 'Đeo bông tai', promptEn: 'Fastens earrings' },
        { startSec: 7.0, endSec: 8.1, transition: 'jump-cut', shot: 'full-body', actionVi: 'Tựa tủ', promptEn: 'Leans lightly near glass cabinet' },
        { startSec: 8.1, endSec: 9.0, transition: 'jump-cut', shot: 'full-body', handsProps: 'bracelet', actionVi: 'Cài vòng', promptEn: 'Fastens pearl bracelet' },
        { startSec: 9.0, endSec: 9.8, transition: 'continuous', shot: 'full-body', handsProps: 'clutch', actionVi: 'Cầm ví', promptEn: 'Holds white clutch' },
        { startSec: 9.8, endSec: 10.9, transition: 'jump-cut', shot: 'close-up', handsProps: 'clutch', actionVi: 'Cận ví', promptEn: 'Close-up of clutch and waist' },
        { startSec: 10.9, endSec: 12.2, transition: 'jump-cut', shot: 'full-body', actionVi: 'Bước tiến', promptEn: 'Steps forward gracefully' },
        { startSec: 12.2, endSec: 13.7, transition: 'jump-cut', shot: 'full-body', actionVi: 'Quét vạt', promptEn: 'Sweeps lower side fabric' },
        { startSec: 13.7, endSec: 15.2, transition: 'continuous', shot: 'full-body', actionVi: 'Xoay nghiêng', promptEn: 'Turns 90-degree side profile' },
        { startSec: 15.2, endSec: 16.3, transition: 'jump-cut', shot: 'full-body', actionVi: 'Chốt dáng', promptEn: 'Returns front pose' },
      ],
    };
    const muse = splitMotionIntoParts(denseAuto, { engine: 'muse', minBeatSec: 1.2 });
    assert.equal(muse.source, 'auto');
    assert.equal(muse.partCount, 2);
    assert.equal(muse.parts[0].beats.length + muse.parts[1].beats.length, 13);
    assert.ok(muse.parts[0].origEndSec < 9.8, `Should cut at a balanced jump-cut earlier than 9.8s, got ${muse.parts[0].origEndSec}`);
    assert.ok(muse.parts[0].durationSec <= 12 && muse.parts[1].durationSec <= 12);
    assert.ok(muse.parts[0].minBeatSecActual >= 1.2, `Part 1 auto Muse min beat must be >= 1.2s, got ${muse.parts[0].minBeatSecActual}`);
    assert.ok(muse.parts[1].minBeatSecActual >= 1.2, `Part 2 auto Muse min beat must be >= 1.2s, got ${muse.parts[1].minBeatSecActual}`);
  });

  await test('6. rebalanceBeatsForSmoothPacing preserves contiguous 0 -> targetDur and enforces >= 1.2s floor', async () => {
    const slice = [
      { startSec: 0.0, endSec: 1.5, actionVi: 'A' },
      { startSec: 1.5, endSec: 3.5, actionVi: 'B' },
      { startSec: 3.5, endSec: 4.8, actionVi: 'C' },
      { startSec: 4.8, endSec: 5.5, actionVi: 'D' },
      { startSec: 5.5, endSec: 7.0, actionVi: 'E' },
    ];
    const out = rebalanceBeatsForSmoothPacing(slice, 0, 7.0, 9, { minBeatSec: 1.2 });
    assert.equal(out.length, 5);
    assert.equal(out[0].startSec, 0);
    assert.equal(out.at(-1).endSec, 9);
    for (let i = 0; i < out.length; i++) {
      const d = Math.round((out[i].endSec - out[i].startSec) * 10) / 10;
      assert.ok(d >= 1.2, `Beat ${i} duration ${d}s must be >= 1.2s`);
      if (i > 0) assert.equal(out[i].startSec, out[i - 1].endSec, `Beat ${i} must start exactly at previous end`);
    }
  });

  await test('7. syncRunMotion updates waiting_manual Part 1 to latest partPlan without redoing looks/review', async () => {
    const oldTime = Date.now() - 60_000;
    const dense13 = {
      id: 'syncm01',
      gender: 'female',
      platform: 'facebook',
      title: 'Sync Motion Test',
      durationSec: 16.3,
      hasBackView: true,
      hasBag: true,
      introBaseOutfit: false,
      holdProductIntro: false,
      startsFromBack: true,
      analysisStatus: 'done',
      refinedBy: 'Antigravity',
      refinedAt: oldTime,
      updatedAt: oldTime,
      beats: [
        { startSec: 0, endSec: 1.5, transition: 'continuous', shot: 'back-view', handsProps: 'zipper', actionVi: 'Kéo khóa', promptEn: 'Zips up back closure' },
        { startSec: 1.5, endSec: 3.5, transition: 'jump-cut', shot: 'waist-up', handsProps: 'hair pin', actionVi: 'Búi tóc', promptEn: 'Gathers hair into high bun' },
        { startSec: 3.5, endSec: 4.8, transition: 'jump-cut', shot: 'close-up', handsProps: 'cushion puff', actionVi: 'Dặm phấn', promptEn: 'Dabs cushion puff' },
        { startSec: 4.8, endSec: 5.5, transition: 'continuous', shot: 'close-up', handsProps: 'mascara', actionVi: 'Chuốt mascara', promptEn: 'Applies mascara' },
        { startSec: 5.5, endSec: 7.0, transition: 'jump-cut', shot: 'close-up', handsProps: 'earrings', actionVi: 'Đeo bông tai', promptEn: 'Fastens earrings' },
        { startSec: 7.0, endSec: 8.1, transition: 'jump-cut', shot: 'full-body', actionVi: 'Tựa tủ', promptEn: 'Leans lightly near glass cabinet' },
        { startSec: 8.1, endSec: 9.0, transition: 'jump-cut', shot: 'full-body', handsProps: 'bracelet', actionVi: 'Cài vòng', promptEn: 'Fastens pearl bracelet' },
        { startSec: 9.0, endSec: 9.8, transition: 'continuous', shot: 'full-body', handsProps: 'clutch', actionVi: 'Cầm ví', promptEn: 'Holds white clutch' },
        { startSec: 9.8, endSec: 10.9, transition: 'jump-cut', shot: 'close-up', handsProps: 'clutch', actionVi: 'Cận ví', promptEn: 'Close-up of clutch and waist' },
        { startSec: 10.9, endSec: 12.2, transition: 'jump-cut', shot: 'full-body', actionVi: 'Bước tiến', promptEn: 'Steps forward gracefully' },
        { startSec: 12.2, endSec: 13.7, transition: 'jump-cut', shot: 'full-body', actionVi: 'Quét vạt', promptEn: 'Sweeps lower side fabric' },
        { startSec: 13.7, endSec: 15.2, transition: 'continuous', shot: 'full-body', actionVi: 'Xoay nghiêng', promptEn: 'Turns 90-degree side profile' },
        { startSec: 15.2, endSec: 16.3, transition: 'jump-cut', shot: 'full-body', actionVi: 'Chốt dáng', promptEn: 'Returns front pose' },
      ],
      partPlan: null,
    };
    db.videoMotions.push(dense13);

    const modelPath = path.join(TMP_DATA, 'model.png');
    const bgPath = path.join(TMP_DATA, 'bg.png');
    const dressPath = path.join(TMP_DATA, 'dress.png');
    const lookFPath = path.join(TMP_DATA, 'look-f.png');
    const lookBPath = path.join(TMP_DATA, 'look-b.png');
    for (const p of [modelPath, bgPath, dressPath, lookFPath, lookBPath]) fs.writeFileSync(p, 'png');
    db.assets.push(
      { id: 'm1', kind: 'model', name: 'model.png', path: modelPath },
      { id: 'bg1', kind: 'background', name: 'bg.png', path: bgPath },
      { id: 'd1', kind: 'product', name: 'dress.png', path: dressPath },
      { id: 'lf1', kind: 'model', name: 'look-f.png', path: lookFPath },
      { id: 'lb1', kind: 'model', name: 'look-b.png', path: lookBPath },
    );

    const oldJob = {
      id: 'oldp1job',
      type: 'video',
      runId: 'syncrun1',
      stage: 'part1',
      status: 'waiting_manual',
      videoLabel: '[D1] Part 1/2 (10s) · Muse AI',
      template: 'OLD 10S PROMPT',
      meta: { videoEngine: 'muse', flowDuration: '10s' },
      attempts: [],
      outputPath: null,
      createdAt: oldTime,
    };
    const lookFJob = {
      id: 'lookfjob',
      type: 'image',
      runId: 'syncrun1',
      stage: 'looks',
      status: 'done',
      outputPath: lookFPath,
      attempts: [{ n: 1, status: 'done', outputPath: lookFPath }],
      createdAt: oldTime,
    };
    const lookBJob = {
      id: 'lookbjob',
      type: 'image',
      runId: 'syncrun1',
      stage: 'looks',
      status: 'done',
      outputPath: lookBPath,
      attempts: [{ n: 1, status: 'done', outputPath: lookBPath }],
      createdAt: oldTime,
    };
    db.jobs.push(oldJob, lookFJob, lookBJob);

    const run = {
      id: 'syncrun1',
      workflow: 'video-thoi-trang-khong-voice',
      sourceId: null,
      clipIds: [],
      inputs: {
        model: 'm1',
        background: 'bg1',
        outfits: ['d1'],
        modelOutfits: [{ id: 'o1', items: { dress: 'd1' } }],
        motionSnapshot: snapshotVideoMotion(dense13),
      },
      clipInputs: {},
      options: {
        motion: 'lib:syncm01',
        videoEngine: 'muse',
        autoSplitParts: true,
        captionMode: 'none',
        useMotionBackground: false,
      },
      prompts: {},
      status: 'running',
      stage: 'part1',
      stages: {
        background: { status: 'skipped' },
        look_intro: { status: 'skipped' },
        look: { status: 'done', assets: { 0: { id: 'lf1', from: lookFPath } } },
        look_back: { status: 'done', assets: { 0: { id: 'lb1', from: lookBPath } } },
        review_look: { status: 'done', approved: true },
        part1: { status: 'running' },
        _jobs: {
          'look:front:0': 'lookfjob',
          'look_back:back:0': 'lookbjob',
          'video:part1': 'oldp1job',
        },
      },
      createdAt: oldTime,
    };
    db.runs.push(run);
    db.settings.engine = 'playwright';
    save();

    // Update library motion with smart 9s + 12s partPlan
    await updateVideoMotion('syncm01', {
      partPlan: [
        { labelVi: 'Hồi 1: Chuẩn bị trước gương', beatRange: [0, 5], museDurationSec: 9, flowDurationSec: 8, reasonVi: 'Dừng đúng jump-cut 7.0s' },
        { labelVi: 'Hồi 2: Toàn thân tạo dáng', beatRange: [5, 13], museDurationSec: 12, flowDurationSec: 10, reasonVi: 'Giãn 12s trên Muse AI' },
      ],
      seamNotes: 'NEW SEAM NOTE AT 7.0s',
    });

    assert.equal(viewRun(run).motionOutdated, true, 'Run should detect newer motion analysis');

    const res = await syncRunMotion(run);
    assert.deepEqual(res.rebuiltStages, ['part1']);
    assert.equal(run.stages.look.status, 'done', 'look stage must NOT be reset');
    assert.equal(run.stages.look_back.status, 'done', 'look_back stage must NOT be reset');
    assert.equal(run.stages.review_look.status, 'done', 'review_look stage must NOT be reset');
    assert.equal(db.jobs.some((j) => j.id === 'oldp1job'), false, 'Old unstarted 10s job must be removed');

    const newP1Id = run.stages._jobs['video:part1'];
    assert.ok(newP1Id && newP1Id !== 'oldp1job', `part1 job not created; status=${run.status} stage=${run.stage} error=${run.error}`);
    const newP1 = db.jobs.find((j) => j.id === newP1Id);
    assert.equal(newP1.status, 'waiting_manual');
    assert.equal(newP1.meta.flowDuration, '9s');
    assert.ok(newP1.videoLabel.includes('Part 1/2 (9s)'), `Unexpected label: ${newP1.videoLabel}`);
    assert.ok(newP1.template.includes('0.0-1.9s:') && newP1.template.includes('5.9-7.1s:'), 'Prompt must carry rebalanced 9s beats');
    assert.equal(viewRun(run).motionOutdated, false, 'After sync, motionOutdated must be false');
  });

  console.log(`\nSummary: ${passed}/7 tests passed.`);
} finally {
  fs.rmSync(TMP_DATA, { recursive: true, force: true });
}
process.exit(process.exitCode || 0);
