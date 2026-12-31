// Test tự động cho Studio Âm thanh:
// 1. Nhận diện & bóc URL YouTube / TikTok / Facebook
// 2. Bóc luồng DASH audio / progressive từ HTML Facebook
// 3. FFmpeg attachAudioToVideo (replace + loop, mix + offset, replace + no-loop giữ trọn video)
// 4. Live test tải 1 link YouTube công khai bằng yt-dlp.exe chính chủ (lưu sẵn vào d:\work\website_ai\data\bin\yt-dlp.exe)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';

// Cô lập dữ liệu test vào thư mục tạm (không đụng data/db.json thật)
const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'audio-studio-test-'));
process.env.DATA_DIR = TMP_DATA;

// Đảm bảo yt-dlp.exe thật ở workspace vẫn dùng được (copy vào tmp nếu có, hoặc tải mới vào workspace data/bin)
const REAL_BIN_DIR = path.resolve(import.meta.dirname, '../data/bin');
const REAL_YTDLP = path.join(REAL_BIN_DIR, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
fs.mkdirSync(REAL_BIN_DIR, { recursive: true });

const { probe, attachAudioToVideo, extractAudioMp3 } = await import('../server/ffmpeg.js');
const { extractFbDashAudioUrls } = await import('../server/videoMotionScraper.js');
const {
  detectAudioPlatform,
  extractAudioUrlsFromText,
  cleanAudioTitle,
  ensureYtDlp,
  extractAudioFromUrl,
} = await import('../server/audioExtractor.js');

function genMedia(args) {
  const r = spawnSync(ffmpegPath, ['-y', ...args], { stdio: 'pipe' });
  assert.equal(r.status, 0, `ffmpeg failed: ${r.stderr?.toString()}`);
}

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
  await test('1. detectAudioPlatform & extractAudioUrlsFromText (YT / TT / FB)', async () => {
    assert.equal(detectAudioPlatform('https://www.youtube.com/watch?v=jNQXAC9IVRw'), 'youtube');
    assert.equal(detectAudioPlatform('https://youtu.be/jNQXAC9IVRw?si=abc'), 'youtube');
    assert.equal(detectAudioPlatform('https://youtube.com/shorts/abcdef12345'), 'youtube');
    assert.equal(detectAudioPlatform('https://music.youtube.com/watch?v=abc'), 'youtube');
    assert.equal(detectAudioPlatform('https://www.tiktok.com/@user/video/123456789'), 'tiktok');
    assert.equal(detectAudioPlatform('https://vt.tiktok.com/ZS2abc/'), 'tiktok');
    assert.equal(detectAudioPlatform('https://www.facebook.com/reel/1234567890'), 'facebook');
    assert.equal(detectAudioPlatform('https://m.facebook.com/watch/?v=999'), 'facebook');
    assert.equal(detectAudioPlatform('https://fb.watch/xyz123/'), 'facebook');
    assert.equal(detectAudioPlatform('https://example.com/video.mp4'), null);

    const text = `
      https://www.youtube.com/watch?v=jNQXAC9IVRw
      https://www.youtube.com/watch?v=jNQXAC9IVRw
      https://vt.tiktok.com/ZS2abc/
      https://m.facebook.com/reel/555666/
      https://google.com/search?q=music
    `;
    const list = extractAudioUrlsFromText(text);
    assert.equal(list.length, 3);
    assert.ok(list[0].includes('youtube.com/watch?v=jNQXAC9IVRw'));
    assert.ok(list[1].includes('vt.tiktok.com/ZS2abc/'));
    assert.ok(list[2].startsWith('https://www.facebook.com/reel/555666/'));
    assert.equal(cleanAudioTitle('Bài hát hay nhất - YouTube'), 'Bài hát hay nhất');
    assert.equal(cleanAudioTitle('Nhạc nền chill | TikTok'), 'Nhạc nền chill');
  });

  await test('2. extractFbDashAudioUrls (DASH JSON + XML + progressive)', async () => {
    const html = `
      <script>
        {"base_url":"https:\\/\\/scontent.xx.fbcdn.net\\/aud_low.mp4?bytestart=0&byteend=99","mime_type":"audio\\/mp4","bandwidth":64000}
        {"mime_type":"audio\\/mp4","bandwidth":128000,"base_url":"https:\\/\\/scontent.xx.fbcdn.net\\/aud_high.mp4?bytestart=0&byteend=199"}
        "playable_url":"https:\\/\\/scontent.xx.fbcdn.net\\/prog.mp4"
      </script>
      <AdaptationSet contentType="audio">
        <Representation bandwidth="96000"><BaseURL>https://scontent.xx.fbcdn.net/aud_mid.mp4?bytestart=0&amp;byteend=50</BaseURL></Representation>
      </AdaptationSet>
    `;
    const urls = extractFbDashAudioUrls(html);
    assert.equal(urls.length, 4);
    assert.equal(urls[0], 'https://scontent.xx.fbcdn.net/aud_high.mp4');
    assert.equal(urls[1], 'https://scontent.xx.fbcdn.net/aud_mid.mp4');
    assert.equal(urls[2], 'https://scontent.xx.fbcdn.net/aud_low.mp4');
    assert.equal(urls[3], 'https://scontent.xx.fbcdn.net/prog.mp4');
  });

  const workDir = path.join(TMP_DATA, 'media');
  fs.mkdirSync(workDir, { recursive: true });
  const silentVideo = path.join(workDir, 'silent5s.mp4');
  const voicedVideo = path.join(workDir, 'voiced5s.mp4');
  const audio3s = path.join(workDir, 'tone3s.mp3');
  const audio8s = path.join(workDir, 'tone8s.mp3');

  genMedia(['-f', 'lavfi', '-i', 'color=c=black:s=360x640:d=5:r=30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', silentVideo]);
  genMedia([
    '-f', 'lavfi', '-i', 'color=c=navy:s=360x640:d=5:r=30',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', voicedVideo,
  ]);
  genMedia(['-f', 'lavfi', '-i', 'sine=frequency=660:duration=3', '-c:a', 'libmp3lame', '-b:a', '128k', audio3s]);
  genMedia(['-f', 'lavfi', '-i', 'sine=frequency=880:duration=8', '-c:a', 'libmp3lame', '-b:a', '128k', audio8s]);

  await test('3. attachAudioToVideo (Case A: replace + loopIfShorter + fadeOut)', async () => {
    const out = path.join(workDir, 'out-replace-loop.mp4');
    const meta = await attachAudioToVideo({
      videoPath: silentVideo,
      audioPath: audio3s,
      dest: out,
      mode: 'replace',
      loopIfShorter: true,
      fadeOutSec: 1.0,
    });
    assert.equal(meta.hasAudio, true);
    assert.equal(meta.width, 360);
    assert.equal(meta.height, 640);
    assert.ok(meta.duration >= 4.8 && meta.duration <= 5.2, `Expected ~5s, got ${meta.duration}`);
  });

  await test('4. attachAudioToVideo (Case B: mix + audioStartSec + volume)', async () => {
    const out = path.join(workDir, 'out-mix.mp4');
    const meta = await attachAudioToVideo({
      videoPath: voicedVideo,
      audioPath: audio8s,
      dest: out,
      audioStartSec: 2.0,
      mode: 'mix',
      musicVolume: 0.4,
      originalVolume: 1.0,
      fadeOutSec: 1.0,
    });
    assert.equal(meta.hasAudio, true);
    assert.equal(meta.width, 360);
    assert.equal(meta.height, 640);
    assert.ok(meta.duration >= 4.8 && meta.duration <= 5.2, `Expected ~5s, got ${meta.duration}`);
  });

  await test('5. attachAudioToVideo (Case C: replace + no loop preserves full 5s video)', async () => {
    const out = path.join(workDir, 'out-no-loop.mp4');
    const meta = await attachAudioToVideo({
      videoPath: silentVideo,
      audioPath: audio3s,
      dest: out,
      mode: 'replace',
      loopIfShorter: false,
      fadeOutSec: 0.5,
    });
    assert.equal(meta.hasAudio, true);
    assert.ok(meta.duration >= 4.8 && meta.duration <= 5.2, `Video must NOT be truncated to 3s, got ${meta.duration}`);
  });

  await test('6. extractAudioMp3 converts video to valid 192k mp3', async () => {
    const out = path.join(workDir, 'extracted.mp3');
    await extractAudioMp3(voicedVideo, out);
    const meta = await probe(out);
    assert.equal(meta.hasAudio, true);
    assert.ok(meta.duration >= 4.8 && meta.duration <= 5.3, `Expected ~5s mp3, got ${meta.duration}`);
  });

  await test('7. Live yt-dlp.exe download & YouTube audio extraction', async () => {
    const ytStatus = await ensureYtDlp();
    assert.equal(ytStatus.available, true);
    console.log(`   yt-dlp ready: ${ytStatus.path} (v${ytStatus.version})`);

    // Sao chép bản vừa tải sang d:\work\website_ai\data\bin\yt-dlp.exe để app thật dùng luôn
    if (ytStatus.path && fs.existsSync(ytStatus.path) && !fs.existsSync(REAL_YTDLP)) {
      fs.copyFileSync(ytStatus.path, REAL_YTDLP);
    }

    const res = await extractAudioFromUrl('https://www.youtube.com/watch?v=jNQXAC9IVRw');
    assert.equal(res.platform, 'youtube');
    assert.ok(fs.existsSync(res.path), 'Output mp3 must exist');
    assert.ok(res.duration > 15 && res.duration < 25, `Expected ~19s, got ${res.duration}`);
    assert.ok(res.name && /zoo/i.test(res.name), `Expected title containing "zoo", got "${res.name}"`);
    console.log(`   extracted: "${res.name}" (${res.duration.toFixed(1)}s, method=${res.method})`);
  });

  console.log(`\nSummary: ${passed}/7 tests passed.`);
} finally {
  fs.rmSync(TMP_DATA, { recursive: true, force: true });
}
process.exit(process.exitCode || 0);
