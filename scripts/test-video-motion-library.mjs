import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wv-motion-test-'));
process.env.DATA_DIR = tmpDir;

try {
  const { detectVideoPlatform, extractVideoUrlsFromText, stripFbByteRange, extractFbDashVideoUrls } = await import('../server/videoMotionScraper.js');
  const { buildMotionAnalysisPrompt, parseMotionAnalysisJson, compileMotionBeatsToPrompt, neutralizeGarmentTerms, detectIntroHoldProduct, deriveMotionOptionProfile, splitMotionIntoParts, snapPartDurationSec } = await import('../server/videoMotionAnalyzer.js');
  const { libCaptionModeOf, formatCaptionLine, NO_TEXT_RULE } = await import('../server/caption.js');
  const { importVideoMotionFromFile, applyMotionAnalysisResult, listVideoMotions, deleteVideoMotion } = await import('../server/videoMotions.js');
  const { default: femaleWf, buildFemaleLookPrompt, buildLibInSceneImages, buildLibInScenePrompt } = await import('../server/workflows/video-thoi-trang-khong-voice.js');
  const { db } = await import('../server/db.js');
  const { default: maleWf, buildLibMotionDescriptorNam } = await import('../server/workflows/video-thoi-trang-khong-voice-nam.js');
  const { extractFlowMediaKey, pickBestFlowTile, pickDetailMediaFromSnapshot } = await import('../server/flow.js');

  // 1. Platform detection & URL extraction
  assert.equal(detectVideoPlatform('https://www.tiktok.com/@shop/video/123456'), 'tiktok');
  assert.equal(detectVideoPlatform('https://vt.tiktok.com/ZS12345/'), 'tiktok');
  assert.equal(detectVideoPlatform('https://www.facebook.com/reel/987654321'), 'facebook');
  assert.equal(detectVideoPlatform('https://fb.watch/abcd1234/'), 'facebook');
  assert.equal(detectVideoPlatform('https://www.facebook.com/share/r/1ABCdef/'), 'facebook');
  assert.equal(detectVideoPlatform('https://example.com/video.mp4'), null);

  const extracted = extractVideoUrlsFromText(`
    https://vt.tiktok.com/ZS111/
    https://www.facebook.com/reel/222222
    https://vt.tiktok.com/ZS111/
    https://google.com
  `);
  assert.equal(extracted.length, 2);

  // 1b. Facebook DASH byte-range stripping & manifest extraction
  const stripped = stripFbByteRange('https://video.fsgn5-1.fna.fbcdn.net/v/t42/test.mp4?_nc_cat=1&bytestart=800&byteend=99999&oh=abc');
  assert.ok(stripped.includes('_nc_cat=1'));
  assert.ok(stripped.includes('oh=abc'));
  assert.ok(!stripped.includes('bytestart='));
  assert.ok(!stripped.includes('byteend='));

  const fakeHtml = `
    <script>
      {"browser_native_hd_url":"https:\\/\\/video.fbcdn.net\\/prog_hd.mp4?a=1\\u0026bytestart=0\\u0026byteend=500"}
      {"base_url":"https:\\/\\/video.fbcdn.net\\/dash_audio.mp4","mime_type":"audio/mp4"}
      {"base_url":"https:\\/\\/video.fbcdn.net\\/dash_720.mp4","mime_type":"video/mp4","width":720,"height":1280,"bandwidth":1200000}
      {"base_url":"https:\\/\\/video.fbcdn.net\\/dash_1080.mp4?bytestart=0&byteend=100","mime_type":"video/mp4","width":1080,"height":1920,"bandwidth":3500000}
      "dash_manifest":"\\u003CAdaptationSet contentType=\\"video\\"\\u003E\\u003CRepresentation width=\\"1440\\" height=\\"2560\\" bandwidth=\\"5000000\\"\\u003E\\u003CBaseURL\\u003Ehttps:\\/\\/video.fbcdn.net\\/xml_1440.mp4?x=1&amp;bytestart=10&amp;byteend=20\\u003C\\/BaseURL\\u003E\\u003C\\/Representation\\u003E\\u003C\\/AdaptationSet\\u003E"
    </script>
  `;
  const fbUrls = extractFbDashVideoUrls(fakeHtml);
  assert.equal(fbUrls[0], 'https://video.fbcdn.net/prog_hd.mp4?a=1');
  assert.ok(fbUrls.includes('https://video.fbcdn.net/dash_1080.mp4'));
  assert.ok(fbUrls.includes('https://video.fbcdn.net/xml_1440.mp4?x=1'));
  assert.ok(!fbUrls.some((u) => u.includes('dash_audio.mp4')));
  assert.ok(!fbUrls.some((u) => u.includes('bytestart=')));

  // 2. Synthesize 4s 9:16 sample MP4 & import via upload flow
  const sampleMp4 = path.join(tmpDir, 'sample.mp4');
  execFileSync(ffmpegPath, [
    '-y',
    '-f', 'lavfi', '-i', 'testsrc=duration=4:size=360x640:rate=24',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    '-an', sampleMp4,
  ], { stdio: 'ignore', windowsHide: true });

  const femaleItem = await importVideoMotionFromFile({
    tempPath: sampleMp4,
    originalName: 'vay-nang-tho.mp4',
    gender: 'female',
    sourceUrl: 'https://www.tiktok.com/@shop/video/123',
    analyzer: 'chatgpt',
  });
  assert.equal(femaleItem.analysisStatus, 'chatgpt-helper:pending');
  assert.equal(femaleItem.platform, 'tiktok');
  assert.ok(fs.existsSync(femaleItem.videoPath) && fs.statSync(femaleItem.videoPath).size > 1000);
  assert.ok(fs.existsSync(femaleItem.posterPath) && fs.statSync(femaleItem.posterPath).size > 500);
  assert.ok(fs.existsSync(femaleItem.rawBgPath) && fs.statSync(femaleItem.rawBgPath).size > 500);
  assert.equal(femaleItem.sheetPaths.length, 1);
  assert.ok(fs.existsSync(femaleItem.sheetPaths[0]) && fs.statSync(femaleItem.sheetPaths[0]).size > 2000);

  // 3. Prompt & JSON parser (noisy text wrapping fenced JSON)
  const prompt = buildMotionAnalysisPrompt({
    gender: 'female',
    durationSec: femaleItem.durationSec,
    platform: 'tiktok',
    sheetCount: 1,
    frameTimestamps: femaleItem.frameTimestamps,
  });
  assert.ok(prompt.includes('Contact Sheet'));
  assert.ok(prompt.includes('bestBackgroundSec'));

  const noisyResponse = `Đây là phân tích chi tiết video của bạn:\n\`\`\`json\n${JSON.stringify({
    title: 'Váy dài dạo phố xoay nhẹ',
    summaryVi: 'Bước tới → xoay lưng → cận cổ áo → kết dáng',
    vibe: 'nàng thơ',
    settingType: 'cafe',
    bestBackgroundSec: 2.5,
    recommendedDurationSec: 15,
    hasBackView: true,
    hasBag: false,
    cameraStyle: 'steady 9:16 portrait, soft sunlight',
    backgroundDescriptionEn: 'quiet minimalist cafe terrace in morning light',
    beats: [
      { startSec: 0, endSec: 2, shot: 'full-body', actionVi: 'Bước tới nhẹ', promptEn: '{MODEL} wearing {OUTFIT} walks slowly forward in {BG}' },
      { startSec: 2, endSec: 4, shot: 'back-view', actionVi: 'Xoay lưng khoe dáng', promptEn: 'Back to camera showing {BACK}, gentle pause' },
    ],
  })}\n\`\`\`\nChúc bạn render đẹp!`;

  const parsed = parseMotionAnalysisJson(noisyResponse, { durationSec: femaleItem.durationSec, gender: 'female' });
  assert.equal(parsed.title, 'Váy dài dạo phố xoay nhẹ');
  assert.equal(parsed.hasBackView, true);
  assert.equal(parsed.bestBackgroundSec, 2.5);
  assert.equal(parsed.recommendedDurationSec, 15);
  assert.equal(parsed.beats.length, 2);

  // Apply JSON via Extension callback path
  const updated = await applyMotionAnalysisResult(femaleItem.id, {
    rawText: noisyResponse,
    modelLabel: 'ChatGPT Extension Test',
  });
  assert.equal(updated.analysisStatus, 'done');
  assert.equal(updated.rawBgSec, 2.5);
  assert.ok(updated.rawBgUrl.includes('?t='));

  // 4. Compile beats to 10s & 15s prompts
  const p10 = compileMotionBeatsToPrompt({ motion: updated, targetSec: 10, vars: { MODEL: '@Image1', OUTFIT: '@Image2', BACK: '@Image3', BG: '@Image4' } });
  const p15 = compileMotionBeatsToPrompt({ motion: updated, targetSec: 15, vars: { MODEL: '@Image1', OUTFIT: '@Image2', BACK: '@Image3', BG: '@Image4' } });
  assert.ok(p10.includes('0.0-5.0s: @Image1 wearing @Image2'));
  assert.ok(p15.includes('7.5-15.0s: Back to camera showing @Image3'));

  // 5. Female prepareInputs auto-background + structured modelOutfits
  const dummySkirt = path.join(tmpDir, 'skirt.png');
  const dummyTop = path.join(tmpDir, 'top.png');
  fs.writeFileSync(dummySkirt, Buffer.alloc(512, 2));
  fs.writeFileSync(dummyTop, Buffer.alloc(512, 3));
  db.assets.push(
    { id: 'skirt1', kind: 'product', name: 'Váy xanh mint', path: dummySkirt },
    { id: 'top1', kind: 'product', name: 'Áo trắng', path: dummyTop },
  );

  // Neutralizer tests: neutralize garment nouns BUT preserve concrete human/prop actions
  assert.ok(/TRUNG TÍNH LOẠI TRANG PHỤC|CHI TIẾT/i.test(prompt));
  assert.ok(/0\.0s/.test(prompt));
  const neut1 = neutralizeGarmentTerms('{MODEL} holds the hangers of dresses and swings the dresses, then lifts the skirt hem and adjusts the dress straps.');
  assert.ok(!/\b(hanger|hangers|dress|dresses|skirt|hem|straps)\b/i.test(neut1), `Unexpected garment noun left in: ${neut1}`);
  assert.ok(/\blifts\b/i.test(neut1), `Action verb 'lifts' must be preserved: ${neut1}`);
  assert.ok(/\badjusts\b/i.test(neut1), `Action verb 'adjusts' must be preserved: ${neut1}`);
  assert.ok(neut1.includes('{MODEL}'));
  const neut2 = neutralizeGarmentTerms('{MODEL} wears jeans and a blazer in {BG}, unbuttons the jacket.');
  assert.ok(!/\b(jeans|blazer|jacket)\b/i.test(neut2), `Unexpected garment noun left in: ${neut2}`);
  assert.ok(/\bunbuttons\b/i.test(neut2), `Action verb 'unbuttons' must be preserved: ${neut2}`);
  assert.ok(neut2.includes('{BG}'));
  const neut3 = neutralizeGarmentTerms('{MODEL} zips up the back closure of the áo dài, puts on earrings, fastens a pearl bracelet, dabs compact powder puff on cheek, and applies mascara.');
  assert.ok(!/áo dài/i.test(neut3));
  assert.ok(/zips up the back closure/i.test(neut3));
  assert.ok(/earrings/i.test(neut3));
  assert.ok(/pearl bracelet/i.test(neut3));
  assert.ok(/powder puff/i.test(neut3));
  assert.ok(/mascara/i.test(neut3));

  // Female Look prompt builder tests
  const lpSkirt = buildFemaleLookPrompt({ items: { dress: 'skirt1' }, hasBag: false });
  assert.ok(lpSkirt.includes('DRESS or STANDALONE SKIRT'));
  assert.ok(lpSkirt.includes('STRICT 1:1 BODY-PROPORTION LOCK'));
  assert.ok(lpSkirt.includes('NO OUTERWEAR / NO JACKET'));
  assert.ok(lpSkirt.includes('NO BAG'));
  const lpTop = buildFemaleLookPrompt({ items: { top: 'top1' }, hasBag: true });
  assert.ok(lpTop.includes('MISSING BOTTOM'));
  assert.ok(lpTop.includes('HANDBAG (AI-styled)'));
  const lpSet = buildFemaleLookPrompt({ items: { set: 'top1' }, hasBag: false });
  assert.ok(lpSet.includes('COMPLETE MATCHING SET'));
  assert.ok(!lpSet.includes('MISSING TOP'));
  assert.ok(!lpSet.includes('MISSING BOTTOM'));

  // Structured modelOutfits with standalone skirt (no legacy outfits, no background, no outfitBacks)
  const fPrep = femaleWf.prepareInputs(
    { model: 'm1', modelOutfits: [{ id: 'o1', items: { dress: 'skirt1' } }], background: null },
    { motion: `lib:${femaleItem.id}`, useMotionBackground: true },
  );
  assert.ok(fPrep.background);
  assert.equal(fPrep.motionBgSourceId, femaleItem.id);
  assert.equal(fPrep.motionSnapshot.id, femaleItem.id);
  assert.equal(fPrep.modelOutfits.length, 1);
  assert.equal(fPrep.outfits[0], 'skirt1');

  assert.throws(() => {
    femaleWf.prepareInputs(
      { model: 'm1', modelOutfits: [{ id: 'o1', items: { dress: 'skirt1' } }], background: null },
      { motion: `lib:${femaleItem.id}`, useMotionBackground: false },
    );
  }, /Thiếu Ảnh bối cảnh/);

  // Legacy motion1 still requires outfits & background
  assert.throws(() => {
    femaleWf.prepareInputs({ model: 'm1', outfits: [], background: 'bg1' }, { motion: 'motion1' });
  }, /Thiếu Ảnh trang phục/);
  assert.throws(() => {
    femaleWf.prepareInputs({ model: 'm1', outfits: ['skirt1'], background: null }, { motion: 'motion1' });
  }, /Thiếu Ảnh bối cảnh/);

  // Compiled prompt includes Outfit Lock + Body Lock + Scene & Camera Lock + Silent rule
  assert.ok(p10.includes('Outfit Lock: @Image1 is ALREADY wearing'));
  assert.ok(p10.includes('Scene & Camera Lock: Strictly preserve the exact background'));
  assert.ok(p10.includes('Completely silent video'));

  // Both no-voice workflows use CLEAN_BACKGROUND_PROMPT (not DEFAULT_BACKGROUND_TEMPLATE) and mute Flow video audio
  for (const wfRel of [
    'server/workflows/video-thoi-trang-khong-voice.js',
    'server/workflows/video-thoi-trang-khong-voice-nam.js',
  ]) {
    const wfSrc = fs.readFileSync(path.resolve(wfRel), 'utf8');
    assert.ok(wfSrc.includes('template: CLEAN_BACKGROUND_PROMPT'), `${wfRel} must use CLEAN_BACKGROUND_PROMPT`);
    assert.ok(!wfSrc.includes('DEFAULT_BACKGROUND_TEMPLATE'), `${wfRel} must NOT use DEFAULT_BACKGROUND_TEMPLATE`);
    assert.ok(wfSrc.includes("flowVideoAudio: 'mute'"), `${wfRel} must set flowVideoAudio: 'mute'`);
  }

  // 6. Male workflow import + prepareInputs auto-background
  const maleItem = await importVideoMotionFromFile({
    tempPath: sampleMp4,
    originalName: 'nam-streetwear.mp4',
    gender: 'male',
  });
  await applyMotionAnalysisResult(maleItem.id, {
    rawText: JSON.stringify({
      title: 'Streetwear nam bước tự tin',
      summaryVi: 'Bước tới → chỉnh cổ áo → dừng dáng',
      bestBackgroundSec: 1.5,
      recommendedDurationSec: 10,
      hasBackView: false,
      hasBag: false,
      beats: [{ startSec: 0, endSec: 4, shot: 'full-body', actionVi: 'Bước tới', promptEn: '{MODEL} walks forward in {BG}' }],
    }),
  });
  const mPrep = maleWf.prepareInputs(
    { model: 'm1', looks: [{ items: {} }], background: null },
    { motion: `lib:${maleItem.id}`, useMotionBackground: true },
  );
  assert.ok(mPrep.background);
  assert.equal(mPrep.motionBgSourceId, maleItem.id);
  assert.equal(mPrep.motionSnapshot.gender, 'male');

  // 7. Separation & deletion
  assert.equal(listVideoMotions('female').length, 1);
  assert.equal(listVideoMotions('male').length, 1);
  assert.equal(deleteVideoMotion(femaleItem.id).ok, true);
  assert.equal(listVideoMotions('female').length, 0);

  // 8. Global KOL/KOC 1:1 Body-Proportion Lock assertions
  const { ensureKolBodyLock, DEFAULT_MOTION_TEMPLATE, DEFAULT_BACKGROUND_TEMPLATE } = await import('../server/prompts.js');
  const { getJobManualInfo } = await import('../server/queue.js');

  const lockedBasic = ensureKolBodyLock('A woman walking down the street wearing a red dress.');
  assert.ok(lockedBasic.includes('STRICT KOL/KOC BODY LOCK'));
  assert.ok(lockedBasic.includes('image 1'));
  // Idempotent when already locked
  assert.equal(ensureKolBodyLock(lockedBasic), lockedBasic);
  // Uses @Image1 when prompt uses @Image1
  const lockedAt = ensureKolBodyLock('@Image1 stands gracefully in @Image2.', { useAtImage1: true });
  assert.ok(lockedAt.includes('of @Image1 in every frame'));
  // Policy-safe wording omits sensitive words
  const lockedSafe = ensureKolBodyLock('Summer resort photo of model.', { policySafe: true });
  assert.ok(lockedSafe.includes('natural body proportions'));
  assert.ok(!/\bbust\b/i.test(lockedSafe));

  // compileMotionBeatsToPrompt always includes Body Lock
  assert.ok(p10.includes('Body Lock: Preserve 1:1 the exact real body proportions'));
  assert.ok(p15.includes('Body Lock: Preserve 1:1 the exact real body proportions'));

  // Default templates have no old contradictory body phrases
  assert.ok(!/Force the source body/i.test(DEFAULT_MOTION_TEMPLATE));
  assert.ok(/STRICT KOL\/KOC BODY LOCK/i.test(DEFAULT_MOTION_TEMPLATE));
  assert.ok(/exact body proportions/i.test(DEFAULT_BACKGROUND_TEMPLATE));

  for (const rel of [
    'server/workflows/dancing.js',
    'server/workflows/thay-trang-phuc.js',
    'server/workflows/hat-nhep.js',
    'server/workflows/fashion-v2v.js',
    'server/workflows/video-thoi-trang.js',
    'server/geminiFashion.js',
    'server/sunoAnalyzer.js',
    'server/workflows/bikini-prompts.js',
    'server/prompts.js',
  ]) {
    const src = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/Force the source body/i.test(src), `${rel} still says "Force the source body"`);
    assert.ok(!/The same body proportions and silhouette as the (?:dancer|person in the source)/i.test(src), `${rel} still copies source body proportions`);
  }

  // queue.js global safeguard via getJobManualInfo: adds lock for KOL image/video job, skips utility jobs
  const dummyImg = path.join(tmpDir, 'kol.png');
  fs.writeFileSync(dummyImg, Buffer.alloc(1024, 1));
  const kolJobInfo = getJobManualInfo({
    id: 'test-kol-img',
    type: 'image',
    imagePaths: [dummyImg],
    prompt: 'Make her wave at the camera in a sunny cafe.',
    rawPrompt: true,
    attempts: [],
  });
  assert.ok(kolJobInfo.rawPrompt.includes('STRICT KOL/KOC BODY LOCK'), 'KOL image job must get body lock');

  const bgJobInfo = getJobManualInfo({
    id: 'test-bg-clean',
    type: 'image',
    imagePaths: [dummyImg],
    prompt: 'Remove every person from this photo.',
    rawPrompt: true,
    meta: { stage: 'motion-bg-clean' },
    attempts: [],
  });
  assert.ok(!bgJobInfo.rawPrompt.includes('STRICT KOL/KOC BODY LOCK'), 'BG clean job must NOT get body lock');

  // In-scene Look preview & direct video without kol-nu.png / grey studio background
  const lpInScene = buildFemaleLookPrompt({ items: { dress: 'skirt1' }, hasBag: false, hasSceneBg: true });
  assert.ok(lpInScene.includes('image 3 = the background scene'));
  assert.ok(!lpInScene.includes('plain light-grey seamless studio background'));

  const imgsNoBack = buildLibInSceneImages({
    outfits: [{ front: '/tmp/look-front.png', back: '/tmp/look-front.png' }],
    hasBackView: false,
    single: true,
  });
  assert.deepEqual(imgsNoBack.p1, ['/tmp/look-front.png']);
  assert.equal(imgsNoBack.p1.length, 1);

  const imgsWithBack = buildLibInSceneImages({
    outfits: [{ front: '/tmp/look-front.png', back: '/tmp/look-back.png' }],
    hasBackView: true,
    single: true,
  });
  assert.deepEqual(imgsWithBack.p1, ['/tmp/look-front.png', '/tmp/look-back.png']);
  assert.equal(imgsWithBack.p1.length, 2);

  const inSceneVideoPrompt = buildLibInScenePrompt({
    motion: updated,
    outfits: [{ caption: 'VAY_01', p1: { front: '@Image1', back: '@Image2' } }],
    duration: '10s',
    captionMode: 'code',
    part: 'single',
  });
  assert.ok(inSceneVideoPrompt.length < 2200, `Prompt too long: ${inSceneVideoPrompt.length}`);
  assert.ok(inSceneVideoPrompt.includes('@Image1'));
  assert.ok(inSceneVideoPrompt.includes('@Image2'));
  assert.ok(!/grey studio background|plain base clothes/i.test(inSceneVideoPrompt));
  assert.ok(/never slim, flatten, shrink/i.test(inSceneVideoPrompt));
  assert.ok(/Completely silent video/i.test(inSceneVideoPrompt));

  // Anchor (look_intro) -> direct outfit swap -> [intro, lookFront, lookBack] video without kol-nu.png
  const lpAnchor = buildFemaleLookPrompt({ items: { dress: 'skirt1' }, hasBag: false, fromInSceneAnchor: true });
  assert.ok(lpAnchor.includes('anchor photograph of the woman already standing in the exact target room'));
  assert.ok(lpAnchor.includes('SCENE & ANCHOR LOCK'));
  assert.ok(!lpAnchor.includes('plain light-grey seamless studio background'));

  const imgsIntroNoBack = buildLibInSceneImages({
    outfits: [{ front: '/tmp/look-front.png', back: '/tmp/look-front.png' }],
    hasBackView: false,
    single: true,
    introPath: '/tmp/look-intro.png',
  });
  assert.deepEqual(imgsIntroNoBack.p1, ['/tmp/look-intro.png', '/tmp/look-front.png']);

  const imgsIntroWithBack = buildLibInSceneImages({
    outfits: [{ front: '/tmp/look-front.png', back: '/tmp/look-back.png' }],
    hasBackView: true,
    single: true,
    introPath: '/tmp/look-intro.png',
  });
  assert.deepEqual(imgsIntroWithBack.p1, ['/tmp/look-intro.png', '/tmp/look-front.png', '/tmp/look-back.png']);

  const introVideoPrompt = buildLibInScenePrompt({
    motion: updated,
    outfits: [{ caption: 'VAY_01', p1: { front: '@Image2', back: '@Image3' } }],
    duration: '10s',
    captionMode: 'code',
    part: 'single',
    introTag: '@Image1',
  });
  assert.ok(introVideoPrompt.includes('starting directly from @Image1'));
  assert.ok(introVideoPrompt.includes('instant match cut'));
  assert.ok(introVideoPrompt.includes('@Image2'));
  assert.ok(introVideoPrompt.includes('@Image3'));
  assert.ok(/Completely silent video/i.test(introVideoPrompt));

  // Default captionMode='none' for lib: runs + custom font/color formatting
  assert.equal(libCaptionModeOf({}), 'none');
  assert.equal(libCaptionModeOf({ captionMode: 'code' }), 'code');
  assert.equal(formatCaptionLine({ text: 'VAY_17', font: 'editorial', color: 'gold' }), 'Caption: small champagne gold chic editorial high-contrast serif text "VAY_17" at the top-center (clean subtle legibility shadow, no background box).');

  // Held-product intro detection, 4-image ordering, cutSec sync, grammar cleanup, boilerplate stripping & step-closer boost
  const realisticMotion = {
    id: 'm-hold-19',
    cameraStyle: 'Locked-off tripod-style portrait 9:16. Camera motion and exact cut points are inferred from sampled frames.',
    hasBackView: true,
    beats: [
      {
        startSec: 0,
        endSec: 1.3,
        shot: 'medium-full',
        actionVi: 'Đứng gần máy, hai tay nâng trang phục ngang ngực.',
        promptEn: 'In front of {BG}, the female fashion model {MODEL} holds {OUTFIT} at chest height with both hands. Preserve the garment design from {OUTFIT} and {BACK}. Silent, mouth closed, no dialogue, no lip-sync, no text overlay.',
      },
      {
        startSec: 1.3,
        endSec: 3.8,
        shot: 'full-body',
        actionVi: 'Jump cut sang cảnh đã mặc trang phục.',
        promptEn: 'Use a clean jump cut to reveal {MODEL} wearing {OUTFIT}, with rear construction consistent with {BACK}, against {BG}. Fixed full-body framing, silent, mouth closed, no dialogue, no lip-sync, no text overlay.',
      },
      {
        startSec: 12.0,
        endSec: 13.3,
        shot: 'medium-full',
        actionVi: 'Tiến gần máy, một tay đặt cạnh eo.',
        promptEn: 'Cut to a closer medium-full view of {MODEL} wearing {OUTFIT} in {BG}, preserving all garment details from {OUTFIT} and {BACK}. She rests one hand near her waist. Silent, mouth closed, no dialogue, no lip-sync, no text overlay.',
      },
      {
        startSec: 15.2,
        endSec: 19.7,
        shot: 'back-view',
        actionVi: 'Quay lưng khoe dáng.',
        promptEn: 'Show a complete full-body rear view of {MODEL} in {BG}. The visible garment back follows {BACK}. Silent, mouth closed, no dialogue, no lip-sync, no text overlay.',
      },
    ],
  };

  const holdInfo = detectIntroHoldProduct(realisticMotion);
  assert.equal(holdInfo.hasHoldIntro, true);
  assert.equal(holdInfo.cutBeatIndex, 1);
  assert.equal(holdInfo.rawCutSec, 1.3);
  assert.equal(holdInfo.baseMax, 19.7);

  const imgsWithProduct = buildLibInSceneImages({
    outfits: [{ front: '/tmp/look-front.png', back: '/tmp/look-back.png' }],
    hasBackView: true,
    single: true,
    introPath: '/tmp/look-intro.png',
    productPaths: ['/tmp/red-dress.png'],
  });
  assert.deepEqual(imgsWithProduct.p1, ['/tmp/look-intro.png', '/tmp/red-dress.png', '/tmp/look-front.png', '/tmp/look-back.png']);

  const nonePrompt = buildLibInScenePrompt({
    motion: realisticMotion,
    outfits: [{ caption: 'VAY_01', p1: { front: '@Image3', back: '@Image4' } }],
    duration: '15s',
    captionMode: 'none',
    part: 'single',
    introTag: '@Image1',
    productTags: ['@Image2'],
  });
  assert.ok(nonePrompt.includes(NO_TEXT_RULE), 'captionMode none must include NO_TEXT_RULE');
  assert.ok(!nonePrompt.includes('VAY_01'), 'captionMode none must NOT include product code');
  assert.ok(nonePrompt.includes('holds up the exact garment shown in @Image2'), 'open must reference held product @Image2');
  assert.ok(nonePrompt.includes('At 1.0s, perform ONE clean instant match cut'), `cutSec must match scaled 1.3*15/19.7=1.0s, got:\n${nonePrompt}`);
  assert.ok(nonePrompt.includes('0.0-1.0s:') && nonePrompt.includes('holds @Image2'), 'beat 0 must reference @Image2');
  assert.ok(nonePrompt.includes('1.0-2.9s:') && nonePrompt.includes('wearing @Image3'), 'beat 1 must reference @Image3');
  assert.ok(nonePrompt.includes('@Image4'), 'rear beat must keep @Image4');
  assert.ok(!/the female fashion model (?:the woman|she)/i.test(nonePrompt), 'must fix redundant model grammar');
  assert.ok(!/\bCut to she\b/i.test(nonePrompt), 'must fix Cut to she');
  assert.ok(!/inferred from sampled frames/i.test(nonePrompt), 'must strip meta camera disclaimer');
  assert.ok(!/no dialogue, no lip-sync, no text overlay/i.test(nonePrompt), 'must strip repeated per-beat boilerplate');
  assert.ok(!/in the exact same spot/i.test(nonePrompt), 'must NOT lock standing distance');
  assert.ok(nonePrompt.includes('walks 2-3 smooth steps forward closer to the camera'), 'must boost approach beat');
  assert.ok(nonePrompt.length < 3200, `Prompt too long: ${nonePrompt.length}`);

  const styledCodePrompt = buildLibInScenePrompt({
    motion: realisticMotion,
    outfits: [{ caption: 'VAY_01', p1: { front: '@Image3', back: '@Image4' } }],
    duration: '15s',
    captionMode: 'code',
    captionFont: 'script',
    captionColor: 'gold',
    part: 'single',
    introTag: '@Image1',
    productTags: ['@Image2'],
  });
  assert.ok(styledCodePrompt.includes('champagne gold delicate cursive script text "VAY_01"'));

  // Per-motion auto option profiles: mirror-start already-wearing back-view vs hold-and-reveal
  const mirrorMotion = {
    id: 'm-mirror-back',
    durationSec: 16.3,
    recommendedDurationSec: 15,
    hasBackView: true,
    hasBag: true,
    beats: [
      {
        startSec: 0,
        endSec: 1.2,
        shot: 'back-view',
        actionVi: 'Đứng quay lưng về máy, hai tay đặt sau eo.',
        promptEn: '{MODEL} is already wearing {OUTFIT} in {BG}, standing with her back to the camera to showcase the {BACK} back silhouette.',
      },
      {
        startSec: 1.2,
        endSec: 2.4,
        shot: 'waist-up',
        actionVi: 'Xoay người về phía máy.',
        promptEn: '{MODEL} pivots to face the camera and walks 2-3 smooth steps forward.',
      },
    ],
  };
  const mirrorProfile = deriveMotionOptionProfile(mirrorMotion);
  assert.equal(mirrorProfile.introBaseOutfit, false);
  assert.equal(mirrorProfile.holdProductIntro, false);
  assert.equal(mirrorProfile.startsFromBack, true);
  assert.equal(mirrorProfile.duration, '15s');

  const holdProfile = deriveMotionOptionProfile(realisticMotion);
  assert.equal(holdProfile.introBaseOutfit, true);
  assert.equal(holdProfile.holdProductIntro, true);
  assert.equal(holdProfile.startsFromBack, false);
  assert.equal(holdProfile.duration, '15s');

  // When introBaseOutfit is false & startsFromBack is true, open directly from back view (@Image2)
  const mirrorPrompt = buildLibInScenePrompt({
    motion: mirrorMotion,
    outfits: [{ caption: '', p1: { front: '@Image1', back: '@Image2' } }],
    duration: '15s',
    captionMode: 'none',
    part: 'single',
    introTag: null,
  });
  assert.ok(mirrorPrompt.includes('starting directly from @Image2'), `mirror prompt must open from @Image2, got:\n${mirrorPrompt}`);
  assert.ok(mirrorPrompt.includes('match her exact face, hair, front outfit and pose style shown in @Image1'));

  // look_intro stage must skip when introBaseOutfit is false, and run when true
  const lookIntroStage = femaleWf.stages.find((s) => s.id === 'look_intro');
  assert.equal(lookIntroStage.when({
    options: { motion: 'lib:m-mirror-back', introBaseOutfit: false },
    inputs: { modelOutfits: [{ items: { dress: 'd1' } }], motionSnapshot: mirrorMotion },
  }), false);
  assert.equal(lookIntroStage.when({
    options: { motion: 'lib:m-hold-19', introBaseOutfit: true },
    inputs: { modelOutfits: [{ items: { dress: 'd1' } }], motionSnapshot: realisticMotion },
  }), true);

  // Flow media key normalization & visual top-left duplicate-excluding picker
  const k1 = extractFlowMediaKey('https://lh3.googleusercontent.com/aida/AEOJRHd9XywGNMhhV12345=s512-rw');
  const k2 = extractFlowMediaKey('https://lh3.googleusercontent.com/aida/AEOJRHd9XywGNMhhV12345=s0');
  const k3 = extractFlowMediaKey('https://lh3.googleusercontent.com/aida/AEOJRHd9XywGNMhhV12345?Expires=999&Signature=abc');
  assert.equal(k1, k2);
  assert.equal(k2, k3);

  const mockTiles = [
    { i: 0, key: 'old-bottom', text: '', icons: '', hasVideo: false, src: '', isrc: 'https://lh3.googleusercontent.com/aida/AEOJRHOldTile00001=s512-rw', rect: { top: 420, left: 20, width: 200, height: 300 } },
    { i: 1, key: 'dup-top-left', text: '', icons: '', hasVideo: false, src: '', isrc: 'https://lh3.googleusercontent.com/aida/AEOJRHd9XywGNMhhV12345=s512-rw', rect: { top: 100, left: 20, width: 200, height: 300 } },
    { i: 2, key: 'fresh-top-right', text: '', icons: '', hasVideo: false, src: '', isrc: 'https://lh3.googleusercontent.com/aida/AEOJRHFreshTile999=s512-rw', rect: { top: 112, left: 240, width: 200, height: 300 } },
    { i: 3, key: 'vs-upload', text: '', icons: '', hasVideo: false, src: '', isrc: 'https://lh3.googleusercontent.com/aida/AEOJRHUpload000001=s512-rw', rect: { top: 100, left: 0, width: 200, height: 300 } },
  ];
  const picked = pickBestFlowTile(mockTiles, {
    kind: 'image',
    excludeKeys: new Set(['https://lh3.googleusercontent.com/aida/AEOJRHd9XywGNMhhV12345=s0']),
  });
  assert.equal(picked.candidate?.key, 'fresh-top-right');
  assert.equal(picked.skippedDuplicate, true);

  const allDup = pickBestFlowTile([mockTiles[1]], {
    kind: 'image',
    excludeKeys: new Set(['https://lh3.googleusercontent.com/aida/AEOJRHd9XywGNMhhV12345=s0']),
  });
  assert.equal(allDup.candidate, null);
  assert.equal(allDup.skippedDuplicate, true);

  // Detail/Edit view snapshot picker (Flow renders main image onto <canvas>, URL lives in history/filmstrip)
  const histUrl = 'https://flow.google.com/asb/AEOJRHe3iDWHsTiLSQO3UmkP60_wy_XgR=s512-rw?authuser=1';
  const stripUrl = 'https://flow.google.com/asb/AEOJRHFilmstripActive00001=s512-rw?authuser=1';
  const detailHist = pickDetailMediaFromSnapshot({
    isEditUrl: true,
    historySelectedSrc: histUrl,
    filmstripActiveSrc: stripUrl,
    largeMediaSrc: null,
    title: 'vs-cb00dfaaf0bb2a61.png',
  }, { kind: 'image' });
  assert.equal(detailHist.src, histUrl);
  assert.equal(detailHist.isEditUrl, true);
  assert.equal(detailHist.skippedDuplicate, false);

  const detailStrip = pickDetailMediaFromSnapshot({
    isEditUrl: true,
    historySelectedSrc: null,
    filmstripActiveSrc: stripUrl,
    largeMediaSrc: null,
    title: 'vs-cb00dfaaf0bb2a61.png',
  }, { kind: 'image' });
  assert.equal(detailStrip.src, stripUrl);
  assert.equal(detailStrip.skippedDuplicate, false);

  // Calling without excludeKeys (explicit /edit/ view) always honors the open image even if historically seen
  const detailExplicitNoExclude = pickDetailMediaFromSnapshot({
    isEditUrl: true,
    historySelectedSrc: histUrl,
    filmstripActiveSrc: histUrl,
    largeMediaSrc: null,
    title: 'vs-cb00dfaaf0bb2a61.png',
  }, { kind: 'image' });
  assert.equal(detailExplicitNoExclude.src, histUrl);
  assert.equal(detailExplicitNoExclude.isEditUrl, true);
  assert.equal(detailExplicitNoExclude.skippedDuplicate, false);

  const detailDup = pickDetailMediaFromSnapshot({
    isEditUrl: true,
    historySelectedSrc: histUrl,
    filmstripActiveSrc: histUrl,
    largeMediaSrc: null,
    title: 'vs-cb00dfaaf0bb2a61.png',
  }, { kind: 'image', excludeKeys: new Set(['https://flow.google.com/asb/AEOJRHe3iDWHsTiLSQO3UmkP60_wy_XgR=s0?authuser=1']) });
  assert.equal(detailDup.src, null);
  assert.equal(detailDup.isEditUrl, true);
  assert.equal(detailDup.skippedDuplicate, true);

  // Non-destructive sync(run) on paused Female lib: run (must NOT delete look_back or unpause!)
  const oldFrontFile = path.join(tmpDir, 'front-v1.png');
  const newFrontFile = path.join(tmpDir, 'front-v2.png');
  const backFile = path.join(tmpDir, 'back-v1.png');
  fs.writeFileSync(oldFrontFile, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  fs.writeFileSync(newFrontFile, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]));
  fs.writeFileSync(backFile, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 2]));
  const fJob = { id: 'jf-sync-1', outputPath: newFrontFile, attempts: [{ outputPath: newFrontFile, flowTitle: 'New Front' }] };
  const bJob = { id: 'jb-sync-1', outputPath: backFile, attempts: [{ outputPath: backFile, flowTitle: 'Keep Back' }] };
  db.jobs.push(fJob, bJob);

  const femaleLibRun = {
    id: 'run-sync-f-1',
    status: 'paused',
    options: { motion: `lib:${updated.id}` },
    inputs: { model: 'm1', modelOutfits: [{ items: { dress: 'd1' } }] },
    stages: {
      _jobs: { 'look:front:0': fJob.id, 'look_back:back:0': bJob.id },
      look: { status: 'done', assets: { 0: { id: 'old-front-asset', from: oldFrontFile } } },
      look_back: { status: 'done', assets: { 0: { id: 'back-asset', from: backFile } } },
      review_look: { status: 'paused' },
    },
  };
  const fChanged = femaleWf.sync(femaleLibRun);
  assert.equal(fChanged, true);
  assert.equal(femaleLibRun.status, 'paused', 'sync must NOT unpause paused lib: run');
  assert.equal(femaleLibRun.stages._jobs['look_back:back:0'], bJob.id, 'sync must NOT delete look_back job');
  assert.equal(femaleLibRun.stages.look_back.status, 'done', 'sync must NOT reset look_back status');
  assert.equal(femaleLibRun.stages.look.assets[0].from, newFrontFile, 'sync must update front asset from path in-place');
  assert.notEqual(femaleLibRun.stages.look.assets[0].id, 'old-front-asset');

  // If video:part1 ALREADY exists, changing look:front:0 invalidates video/review but STILL keeps look_back and stays paused
  const newFrontFile2 = path.join(tmpDir, 'front-v3.png');
  fs.writeFileSync(newFrontFile2, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 3]));
  fJob.outputPath = newFrontFile2;
  fJob.attempts.push({ outputPath: newFrontFile2, flowTitle: 'New Front 3' });
  femaleLibRun.stages._jobs['video:part1'] = 'jv-1';
  femaleLibRun.stages.part1 = { status: 'done' };
  femaleLibRun.stages.merge = { status: 'done', mergeId: 'mg-1' };
  femaleLibRun.stages.review_look = { status: 'done', approved: true };
  femaleWf.sync(femaleLibRun);
  assert.equal(femaleLibRun.status, 'paused');
  assert.equal(femaleLibRun.stages._jobs['look_back:back:0'], bJob.id);
  assert.equal(femaleLibRun.stages._jobs['video:part1'], undefined);
  assert.equal(femaleLibRun.stages.part1.status, 'pending');
  assert.equal(femaleLibRun.stages.review_look.status, 'pending');
  assert.equal(femaleLibRun.stages.merge.status, 'pending');

  // Non-destructive sync(run) on paused Male lib: run
  const mNewFront = path.join(tmpDir, 'm-front-v2.png');
  fs.writeFileSync(mNewFront, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 4]));
  const mfJob = { id: 'jmf-sync-1', outputPath: mNewFront, attempts: [{ outputPath: mNewFront, flowTitle: 'Male New Front' }] };
  const mbJob = { id: 'jmb-sync-1', outputPath: backFile, attempts: [{ outputPath: backFile, flowTitle: 'Male Keep Back' }] };
  db.jobs.push(mfJob, mbJob);
  const maleLibRun = {
    id: 'run-sync-m-1',
    status: 'paused',
    options: { motion: `lib:${updated.id}` },
    inputs: { model: 'mm1', looks: [{ items: {} }] },
    stages: {
      _jobs: { 'look:front:0': mfJob.id, 'look_back:back:0': mbJob.id },
      look: { status: 'done', assets: { 0: { id: 'old-m-front', from: oldFrontFile } } },
      look_back: { status: 'done', assets: { 0: { id: 'm-back', from: backFile } } },
      review: { status: 'paused' },
    },
  };
  assert.equal(maleWf.sync(maleLibRun), true);
  assert.equal(maleLibRun.status, 'paused');
  assert.equal(maleLibRun.stages._jobs['look_back:back:0'], mbJob.id);
  assert.equal(maleLibRun.stages.look_back.status, 'done');
  assert.equal(maleLibRun.stages.look.assets[0].from, mNewFront);

  // 9. Multi-part <=10s auto-split tests (9s / 16.3s / 27.4s) + Omni 1.1 snapping
  assert.equal(snapPartDurationSec(6.3), 6);
  assert.equal(snapPartDurationSec(7.4), 7);
  assert.equal(snapPartDurationSec(7.4, { allowedSec: [4, 6, 8, 10] }), 8);
  assert.equal(snapPartDurationSec(3.1), 4);

  const m9 = {
    durationSec: 9.0,
    beats: [
      { startSec: 0, endSec: 4.5, shot: 'full-body', actionVi: 'Bước tới', promptEn: 'Walks forward' },
      { startSec: 4.5, endSec: 9.0, shot: 'waist-up', actionVi: 'Cười', promptEn: 'Smiles at camera' },
    ],
  };
  const sp9 = splitMotionIntoParts(m9);
  assert.equal(sp9.partCount, 1);
  assert.equal(sp9.parts[0].duration, '9s');

  const m16 = {
    durationSec: 16.3,
    startsFromBack: true,
    hasBackView: true,
    hasBag: true,
    introBaseOutfit: false,
    beats: [
      { startSec: 0.0, endSec: 1.5, shot: 'back-view', actionVi: 'Kéo khóa lưng', promptEn: 'Back turned, zips up the back closure of {OUTFIT}' },
      { startSec: 1.5, endSec: 3.6, shot: 'waist-up', actionVi: 'Búi tóc', promptEn: 'Gathers hair into a high bun' },
      { startSec: 3.6, endSec: 4.8, shot: 'close-up', actionVi: 'Dặm phấn', promptEn: 'Dabs compact powder puff on cheek' },
      { startSec: 4.8, endSec: 5.9, shot: 'close-up', actionVi: 'Chuốt mascara', promptEn: 'Applies mascara wand to eyelashes' },
      { startSec: 5.9, endSec: 7.0, shot: 'close-up', actionVi: 'Đeo bông tai', promptEn: 'Fastens earrings on earlobes' },
      { startSec: 7.0, endSec: 8.1, shot: 'full-body', actionVi: 'Tựa tủ kính', promptEn: 'Rests hand on glass cabinet door' },
      { startSec: 8.1, endSec: 9.2, shot: 'full-body', actionVi: 'Đeo vòng tay', promptEn: 'Fastens pearl bracelet on left wrist' },
      { startSec: 9.2, endSec: 10.2, shot: 'full-body', actionVi: 'Cầm ví clutch', promptEn: 'Holds white clutch with both hands' },
      { startSec: 10.2, endSec: 11.3, shot: 'close-up', actionVi: 'Cận thân ví', promptEn: 'Close-up of torso and white clutch' },
      { startSec: 11.3, endSec: 12.4, shot: 'full-body', actionVi: 'Bước chính diện', promptEn: 'Steps forward with clutch' },
      { startSec: 12.4, endSec: 13.6, shot: 'full-body', actionVi: 'Nhấc nhẹ vạt', promptEn: 'Lightly lifts the lower side fabric of {OUTFIT}' },
      { startSec: 13.6, endSec: 14.7, shot: 'full-body', actionVi: 'Thả vạt đổi tay', promptEn: 'Releases fabric, switches clutch to left hand' },
      { startSec: 14.7, endSec: 15.8, shot: 'full-body', actionVi: 'Xoay nghiêng 90°', promptEn: 'Turns 90-degree side profile looking back' },
      { startSec: 15.8, endSec: 16.3, shot: 'full-body', actionVi: 'Kết dáng', promptEn: 'Returns front pose holding clutch' },
    ],
  };
  const sp16 = splitMotionIntoParts(m16);
  assert.equal(sp16.partCount, 2);
  assert.equal(sp16.parts[0].beats.length + sp16.parts[1].beats.length, 14, 'No beats may be lost when splitting');
  assert.equal(sp16.parts[0].origEndSec, sp16.parts[1].origStartSec, 'Should cut cleanly at an exact beat boundary');
  assert.ok(sp16.parts[0].origEndSec <= 10.2, `Smart splitter should balance beats instead of forcing rigid 10s+6s (got ${sp16.parts[0].origEndSec}s)`);
  assert.ok(sp16.parts[0].durationSec <= 10 && sp16.parts[1].durationSec <= 10, 'Flow parts must stay <= 10s');
  assert.ok(sp16.parts[0].minBeatSecActual >= 1.2, `Part 1 min beat should be >= 1.2s, got ${sp16.parts[0].minBeatSecActual}`);
  assert.ok(sp16.parts[1].minBeatSecActual >= 1.2, `Part 2 min beat should be >= 1.2s, got ${sp16.parts[1].minBeatSecActual}`);

  const prof16 = deriveMotionOptionProfile(m16);
  assert.equal(prof16.autoSplitParts, true);
  assert.equal(prof16.partCount, 2);
  assert.equal(prof16.splitPlan.length, 2);
  assert.equal(prof16.museSplitPlan.length, 2);
  assert.ok(prof16.splitPlan.every((p) => p.durationSec <= 10));
  assert.ok(prof16.museSplitPlan.every((p) => p.durationSec <= 12));

  const m27 = {
    durationSec: 27.4,
    beats: Array.from({ length: 12 }, (_, i) => ({
      startSec: Math.round(i * 2.28 * 10) / 10,
      endSec: Math.round(Math.min(27.4, (i + 1) * 2.28) * 10) / 10,
      shot: i % 3 === 0 ? 'back-view' : 'full-body',
      actionVi: `Beat ${i + 1}`,
      promptEn: `Performs fashion action ${i + 1}`,
    })),
  };
  const sp27Omni12 = splitMotionIntoParts(m27);
  assert.equal(sp27Omni12.partCount, 3);
  assert.equal(sp27Omni12.parts.reduce((s, p) => s + p.beats.length, 0), 12);
  assert.ok(sp27Omni12.parts.every((p) => p.durationSec <= 10 && p.minBeatSecActual >= 1.2));
  const sp27Omni11 = splitMotionIntoParts(m27, { allowedSec: [4, 6, 8, 10] });
  assert.equal(sp27Omni11.partCount, 3);
  assert.ok(sp27Omni11.parts.every((p) => [4, 6, 8, 10].includes(p.durationSec)));

  // Female 3-part buildLibInScenePrompt & buildLibInSceneImages
  const imgs3 = buildLibInSceneImages({
    outfits: [{ front: 'f1.png', back: 'b1.png' }],
    hasBackView: true,
    single: false,
    startFrame: 'last2.png',
  });
  assert.deepEqual(imgs3.p1, ['f1.png', 'b1.png']);
  assert.deepEqual(imgs3.p2, ['f1.png', 'b1.png', 'last2.png']);
  assert.deepEqual(imgs3.p3, ['f1.png', 'b1.png', 'last2.png']);

  const pr1 = buildLibInScenePrompt({
    motion: m16,
    outfits: [{ p1: { front: '@Image1', back: '@Image2' }, p2: { front: '@Image1', back: '@Image2' } }],
    duration: '10s',
    partIndex: 0,
    partCount: 3,
    customBeats: sp27Omni12.parts[0].beats,
  });
  assert.ok(pr1.includes('(Part 1 of 3)'));
  assert.ok(pr1.includes('starting directly from @Image2'));
  assert.ok(pr1.includes('first frame of Part 2'));

  const pr2 = buildLibInScenePrompt({
    motion: m16,
    outfits: [{ p1: { front: '@Image1', back: '@Image2' }, p2: { front: '@Image1', back: '@Image2' } }],
    duration: '10s',
    partIndex: 1,
    partCount: 3,
    startTag: '@Image3',
    customBeats: sp27Omni12.parts[1].beats,
  });
  assert.ok(pr2.includes('(Part 2 of 3)'));
  assert.ok(pr2.includes('continuing smoothly from @Image3'));
  assert.ok(!pr2.includes('starting directly from @Image2'));
  assert.ok(pr2.includes('first frame of Part 3'));

  const pr3 = buildLibInScenePrompt({
    motion: m16,
    outfits: [{ p1: { front: '@Image1', back: '@Image2' }, p2: { front: '@Image1', back: '@Image2' } }],
    duration: '7s',
    partIndex: 2,
    partCount: 3,
    startTag: '@Image3',
    customBeats: sp27Omni12.parts[2].beats,
  });
  assert.ok(pr3.includes('(Part 3 of 3)'));
  assert.ok(pr3.includes('continuing smoothly from @Image3'));
  assert.ok(!pr3.includes('first frame of Part 4'));

  // Male descriptor auto-splits >10.5s motions into 2 / 3 balanced smooth scenes
  const maleDesc16 = buildLibMotionDescriptorNam(m16, { autoSplitParts: true, flowModel: 'Omni 1.2 Flash' });
  assert.equal(maleDesc16.layouts['10s'].length, 2);
  assert.ok(maleDesc16.splitPlan.parts.every((p) => p.durationSec <= 10 && p.minBeatSecActual >= 1.2));
  assert.equal(maleDesc16.splitPlan.parts.reduce((s, p) => s + p.beats.length, 0), 14);
  const maleDesc16Muse = buildLibMotionDescriptorNam(m16, { autoSplitParts: true, videoEngine: 'muse' });
  assert.equal(maleDesc16Muse.layouts['10s'].length, 2);
  assert.ok(maleDesc16Muse.splitPlan.parts.every((p) => p.durationSec <= 12 && p.minBeatSecActual >= 1.2));
  const maleDesc27 = buildLibMotionDescriptorNam(m27, { autoSplitParts: true, flowModel: 'Omni 1.1 Flash' });
  assert.equal(maleDesc27.layouts['10s'].length, 3);
  assert.ok(maleDesc27.splitPlan.parts.every((p) => [4, 6, 8, 10].includes(p.durationSec)));

  console.log('ALL_VIDEO_MOTION_TESTS_PASSED');
} finally {
  // Small delay in case async db save timer is pending, then clean up
  await new Promise((r) => setTimeout(r, 200));
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
