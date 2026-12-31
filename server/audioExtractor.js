// Bóc tách âm thanh MP3 (192k) + tên bài gốc từ YouTube / TikTok / Facebook.
// YouTube dùng yt-dlp.exe (tự tải bản chính chủ vào data/bin/yt-dlp.exe) + --js-runtimes node + ffmpeg-static.
// TikTok ưu tiên API tikwm.com lấy thẳng data.music + music_info.title -> fallback yt-dlp -> Playwright.
// Facebook ưu tiên yt-dlp -> fallback Chrome data/fb-chrome (extractFbDashAudioUrls).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fetch } from 'undici';
import ffmpegPath from 'ffmpeg-static';
import { DIRS, newId } from './db.js';
import { probe, extractAudioMp3 } from './ffmpeg.js';
import { withFbBrowserContext } from './facebookPostScraper.js';
import {
  downloadTikTokVideo,
  extractFbDashAudioUrls,
  stripFbByteRange,
  decodeHtmlEntities,
} from './videoMotionScraper.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const YTDLP_RELEASE_URL = process.platform === 'win32'
  ? 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe'
  : 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp';
const MANAGED_YTDLP_PATH = path.join(DIRS.bin, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function runCmd(bin, args, { timeoutMs = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = timeoutMs > 0 ? setTimeout(() => {
      if (settled) return;
      settled = true;
      try { p.kill('SIGKILL'); } catch {}
      reject(new Error(`Quá thời gian xử lý (${Math.round(timeoutMs / 1000)}s)`));
    }, timeoutMs) : null;

    p.stdout.on('data', (d) => (stdout += d.toString('utf8')));
    p.stderr.on('data', (d) => (stderr += d.toString('utf8')));
    p.on('error', (err) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      reject(err);
    });
    p.on('close', (code) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else {
        const tail = stderr.trim().split('\n').slice(-6).join('\n') || stdout.trim().split('\n').slice(-4).join('\n');
        reject(new Error(tail || `${path.basename(bin)} thoát với mã ${code}`));
      }
    });
  });
}

/**
 * Nhận diện nền tảng hỗ trợ bóc âm thanh: 'youtube' | 'tiktok' | 'facebook' | null
 */
export function detectAudioPlatform(rawUrl) {
  let u = String(rawUrl || '').trim();
  if (!u) return null;
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try {
    const parsed = new URL(u);
    const host = parsed.hostname.toLowerCase();
    if (/(^|\.)(youtube\.com|youtu\.be|music\.youtube\.com|m\.youtube\.com)$/i.test(host)) return 'youtube';
    if (/(^|\.)(tiktok\.com|vt\.tiktok\.com|vm\.tiktok\.com|tiktokv\.com)$/i.test(host)) return 'tiktok';
    if (/(^|\.)(facebook\.com|fb\.com|fb\.watch)$/i.test(host)) return 'facebook';
    return null;
  } catch {
    return null;
  }
}

export function normalizeAudioUrl(rawUrl) {
  let u = String(rawUrl || '').trim().replace(/[),.;]+$/, '');
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try {
    const parsed = new URL(u);
    const platform = detectAudioPlatform(parsed.href);
    if (!platform) return '';
    if (platform === 'facebook' && /(^|\.)(m|mbasic|web|touch|free)\.facebook\.com$/i.test(parsed.hostname)) {
      parsed.hostname = 'www.facebook.com';
    }
    if (platform === 'youtube') {
      // Giữ nguyên watch?v=..., shorts/..., music.youtube.com, youtu.be/...
      if (parsed.hostname.toLowerCase() === 'm.youtube.com') parsed.hostname = 'www.youtube.com';
    }
    return parsed.href;
  } catch {
    return '';
  }
}

/**
 * Bóc danh sách link YouTube / TikTok / Facebook hợp lệ (chống trùng) từ chuỗi dán nhiều dòng.
 */
export function extractAudioUrlsFromText(text) {
  const s = String(text || '');
  const re = /https?:\/\/[^\s"'<>]+|(?:www\.|m\.|music\.|vt\.|vm\.|web\.)?(?:youtube\.com|youtu\.be|tiktok\.com|facebook\.com|fb\.watch)\/[^\s"'<>]+/gi;
  const matches = s.match(re) || [];
  const out = [];
  const seen = new Set();
  for (const m of matches) {
    const norm = normalizeAudioUrl(m);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

/**
 * Làm sạch tên bài nhạc / tiêu đề video (UTF-8, bỏ đuôi nền tảng thừa, giới hạn 120 ký tự).
 */
export function cleanAudioTitle(rawTitle, fallback = 'Âm thanh tải về') {
  let s = decodeHtmlEntities(String(rawTitle || ''))
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s*[-|•]\s*(YouTube|TikTok|Facebook|Reels?|Watch)\s*$/i, '')
    .trim();
  if (!s) return fallback;
  if (s.length > 120) s = s.slice(0, 117).trim() + '…';
  return s;
}

async function findSystemYtDlp() {
  try {
    const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
    const { stdout } = await runCmd(cmd, ['yt-dlp'], { timeoutMs: 5000 });
    const first = stdout.trim().split(/\r?\n/)[0]?.trim();
    if (first && fs.existsSync(first)) return first;
  } catch {}
  return null;
}

export async function getYtDlpPath() {
  if (fs.existsSync(MANAGED_YTDLP_PATH) && fs.statSync(MANAGED_YTDLP_PATH).size > 1_000_000) {
    return MANAGED_YTDLP_PATH;
  }
  return await findSystemYtDlp();
}

export async function getYtDlpStatus() {
  const binPath = await getYtDlpPath();
  if (!binPath) {
    return { available: false, path: null, version: null, managedPath: MANAGED_YTDLP_PATH };
  }
  try {
    const { stdout } = await runCmd(binPath, ['--version'], { timeoutMs: 8000 });
    return {
      available: true,
      path: binPath,
      version: stdout.trim().split(/\r?\n/)[0]?.trim() || 'unknown',
      managedPath: MANAGED_YTDLP_PATH,
    };
  } catch {
    return { available: true, path: binPath, version: null, managedPath: MANAGED_YTDLP_PATH };
  }
}

let downloadingPromise = null;

/**
 * Đảm bảo đã có yt-dlp.exe chính chủ (tự tải từ GitHub Releases về data/bin/yt-dlp.exe nếu chưa có).
 */
export async function ensureYtDlp({ forceUpdate = false } = {}) {
  if (!forceUpdate) {
    const existing = await getYtDlpPath();
    if (existing) return await getYtDlpStatus();
  }
  if (downloadingPromise) return await downloadingPromise;

  downloadingPromise = (async () => {
    fs.mkdirSync(DIRS.bin, { recursive: true });
    const tmpPath = `${MANAGED_YTDLP_PATH}.${newId()}.tmp`;
    try {
      const res = await fetch(YTDLP_RELEASE_URL, {
        headers: { 'User-Agent': UA },
        redirect: 'follow',
        signal: AbortSignal.timeout(90_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} khi tải yt-dlp từ GitHub`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 5_000_000) {
        throw new Error(`File yt-dlp tải về không đầy đủ (${Math.round(buf.length / 1024)} KB)`);
      }
      fs.writeFileSync(tmpPath, buf);
      if (process.platform !== 'win32') fs.chmodSync(tmpPath, 0o755);
      fs.renameSync(tmpPath, MANAGED_YTDLP_PATH);
      return await getYtDlpStatus();
    } catch (e) {
      fs.rmSync(tmpPath, { force: true });
      throw new Error(`Không tải được yt-dlp: ${e.message}`);
    } finally {
      downloadingPromise = null;
    }
  })();

  return await downloadingPromise;
}

function parseLastJsonLine(text) {
  const lines = String(text || '').trim().split(/\r?\n/).reverse();
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) continue;
    try {
      return JSON.parse(trimmed);
    } catch {}
  }
  return null;
}

/**
 * Bóc tách âm thanh MP3 + metadata bằng yt-dlp (--no-simulate --print-json + --js-runtimes node).
 */
export async function extractAudioViaYtDlp(url, destMp3, { timeoutMs = 120_000 } = {}) {
  const status = await ensureYtDlp();
  if (!status.path) throw new Error('Không tìm thấy yt-dlp để tải âm thanh');

  const workDir = path.join(DIRS.tmp, `ytdlp-${newId()}`);
  fs.mkdirSync(workDir, { recursive: true });
  try {
    const args = [
      '--no-playlist',
      '--no-warnings',
      '--no-progress',
      '--no-simulate',
      '--ffmpeg-location', ffmpegPath,
      '--js-runtimes', 'node',
      '-f', 'bestaudio/best',
      '-x',
      '--audio-format', 'mp3',
      '--audio-quality', '192K',
      '--print-json',
      '-o', path.join(workDir, 'out.%(ext)s'),
      url,
    ];
    const { stdout } = await runCmd(status.path, args, { timeoutMs });
    const info = parseLastJsonLine(stdout);

    const files = fs.readdirSync(workDir).filter((f) => fs.statSync(path.join(workDir, f)).isFile());
    const mp3File = files.find((f) => /\.mp3$/i.test(f));
    const fallbackFile = files.find((f) => /\.(m4a|webm|opus|ogg|wav|mp4|mkv)$/i.test(f));
    if (!mp3File && !fallbackFile) {
      throw new Error('yt-dlp chạy xong nhưng không tìm thấy file âm thanh đầu ra');
    }

    fs.mkdirSync(path.dirname(destMp3), { recursive: true });
    if (mp3File) {
      fs.renameSync(path.join(workDir, mp3File), destMp3);
    } else {
      await extractAudioMp3(path.join(workDir, fallbackFile), destMp3);
    }

    const meta = await probe(destMp3);
    if (!meta?.hasAudio || !meta?.duration || meta.duration < 0.2) {
      fs.rmSync(destMp3, { force: true });
      throw new Error('File âm thanh tải về không hợp lệ');
    }

    const track = String(info?.track || '').trim();
    const artist = String(info?.artist || info?.creator || '').trim();
    const uploader = String(info?.uploader || info?.channel || '').trim();
    const title = track && artist ? `${track} - ${artist}` : (track || info?.title || '');

    return {
      ok: true,
      title,
      author: artist || uploader,
      canonicalUrl: info?.webpage_url || url,
      duration: meta.duration,
      method: 'yt-dlp',
    };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

async function downloadToFile(url, dest, { headers = {}, minBytes = 10_000 } = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, ...headers },
    redirect: 'follow',
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} khi tải âm thanh`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < minBytes) {
    throw new Error(`File tải về quá nhỏ (${Math.round(buf.length / 1024)} KB)`);
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  return buf.length;
}

/**
 * Bóc tách âm thanh từ TikTok:
 * Tầng 1: API tikwm.com (lấy thẳng data.music + tên nhạc music_info.title)
 * Tầng 2: yt-dlp
 * Tầng 3: Playwright downloadTikTokVideo + extractAudioMp3
 */
export async function extractTikTokAudio(url, destMp3) {
  let tikwmErr = null;
  try {
    const apiUrl = `https://www.tikwm.com/api/?url=${encodeURIComponent(url)}&hd=1`;
    const res = await fetch(apiUrl, {
      headers: {
        'User-Agent': UA,
        Accept: 'application/json, text/plain, */*',
        Referer: 'https://www.tikwm.com/',
      },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) {
      const json = await res.json().catch(() => null);
      const data = json?.data;
      if (json?.code === 0 && data) {
        const musicInfoTitle = String(data.music_info?.title || '').trim();
        const musicAuthor = String(data.music_info?.author || data.author?.nickname || data.author?.unique_id || '').trim();
        const videoTitle = String(data.title || '').trim();
        const isGeneric = !musicInfoTitle || /^(original sound|âm thanh gốc|nhạc nền)/i.test(musicInfoTitle);
        const pickedTitle = !isGeneric
          ? (musicAuthor && !musicInfoTitle.includes(musicAuthor) ? `${musicInfoTitle} - ${musicAuthor}` : musicInfoTitle)
          : (videoTitle || (musicAuthor ? `Âm thanh gốc - ${musicAuthor}` : musicInfoTitle));

        const urlsToTry = [data.music, data.music_info?.play, data.play, data.hdplay]
          .filter(Boolean)
          .map((u) => (/^https?:\/\//i.test(u) ? u : `https://www.tikwm.com${u.startsWith('/') ? '' : '/'}${u}`));

        for (const mediaUrl of urlsToTry) {
          const tmpSrc = path.join(DIRS.tmp, `tt-aud-${newId()}.bin`);
          try {
            await downloadToFile(mediaUrl, tmpSrc, {
              headers: { Referer: 'https://www.tikwm.com/' },
              minBytes: 12_000,
            });
            await extractAudioMp3(tmpSrc, destMp3);
            const meta = await probe(destMp3);
            if (meta?.hasAudio && meta?.duration >= 0.2) {
              return {
                ok: true,
                title: pickedTitle,
                author: musicAuthor,
                canonicalUrl: url,
                duration: meta.duration,
                method: 'tikwm',
              };
            }
          } catch (e) {
            tikwmErr = e.message;
          } finally {
            fs.rmSync(tmpSrc, { force: true });
          }
        }
      }
    }
  } catch (e) {
    tikwmErr = e.message;
  }

  // Tầng 2: yt-dlp
  try {
    return await extractAudioViaYtDlp(url, destMp3);
  } catch (ytErr) {
    console.warn('[AudioExtractor] TikTok yt-dlp lỗi, thử fallback Playwright:', ytErr.message);
  }

  // Tầng 3: Playwright tải video rồi tách MP3
  const tmpMp4 = path.join(DIRS.tmp, `tt-vid-${newId()}.mp4`);
  try {
    const vid = await downloadTikTokVideo(url, tmpMp4);
    await extractAudioMp3(tmpMp4, destMp3);
    const meta = await probe(destMp3);
    if (!meta?.hasAudio || !meta?.duration) {
      throw new Error('Video TikTok không có âm thanh');
    }
    return {
      ok: true,
      title: vid.caption || (vid.authorName ? `Âm thanh TikTok - ${vid.authorName}` : 'Âm thanh TikTok'),
      author: vid.authorName || '',
      canonicalUrl: vid.canonicalUrl || url,
      duration: meta.duration,
      method: 'tiktok-playwright',
    };
  } catch (pwErr) {
    throw new Error(`Không bóc được âm thanh TikTok (${tikwmErr || pwErr.message}).`);
  } finally {
    fs.rmSync(tmpMp4, { force: true });
  }
}

/**
 * Bóc tách âm thanh từ Facebook Reel / Watch / Post:
 * Tầng 1: yt-dlp (nhanh với bài công khai)
 * Tầng 2: Chrome data/fb-chrome (extractFbDashAudioUrls)
 */
export async function extractFacebookAudio(url, destMp3) {
  let ytErr = null;
  try {
    return await extractAudioViaYtDlp(url, destMp3);
  } catch (e) {
    ytErr = e.message;
    console.warn('[AudioExtractor] Facebook yt-dlp lỗi, chuyển fallback fb-chrome:', ytErr);
  }

  const scraped = await withFbBrowserContext(async ({ ctx, loggedIn }) => {
    const page = await ctx.newPage();
    const capturedAudio = [];
    const capturedVideo = [];
    page.on('response', (resp) => {
      try {
        const ct = String(resp.headers()['content-type'] || '');
        const rUrl = resp.url();
        const len = Number(resp.headers()['content-length'] || 0);
        if (/^audio\//i.test(ct) || (/fbcdn\.net/i.test(rUrl) && /audio/i.test(rUrl))) {
          const full = stripFbByteRange(rUrl);
          if (full && !capturedAudio.some((c) => c.url === full)) {
            capturedAudio.push({ url: full, len: len || 0 });
          }
        } else if (/video\/mp4/i.test(ct) || (/fbcdn\.net/i.test(rUrl) && /\.mp4/i.test(rUrl))) {
          const full = stripFbByteRange(rUrl);
          if (full && !capturedVideo.some((c) => c.url === full)) {
            capturedVideo.push({ url: full, len: len || 0 });
          }
        }
      } catch {}
    });

    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {});
      await sleep(3200);

      const finalUrl = page.url();
      const loginWall = /\/login|checkpoint|recover/i.test(finalUrl);
      const html = await page.content().catch(() => '');
      const hasChallenge = /security check|confirm your identity|xác minh danh tính|captcha/i.test(html);

      const manifestUrls = extractFbDashAudioUrls(html);
      const domMeta = await page.evaluate(() => {
        const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content') || '';
        const ogDesc = document.querySelector('meta[property="og:description"]')?.getAttribute('content') || '';
        return { ogTitle, ogDesc };
      }).catch(() => ({ ogTitle: '', ogDesc: '' }));

      capturedAudio.sort((a, b) => b.len - a.len);
      capturedVideo.sort((a, b) => b.len - a.len);

      const candidates = [
        ...manifestUrls,
        ...capturedAudio.map((c) => c.url),
        ...capturedVideo.map((c) => c.url),
      ].filter((u, idx, arr) => /^https?:\/\//i.test(u) && arr.indexOf(u) === idx);

      if (!candidates.length) {
        if (!loggedIn || loginWall) {
          return {
            ok: false,
            message: 'Facebook yêu cầu đăng nhập để lấy âm thanh bài này. Hãy bấm "Mở Chrome FB" để đăng nhập 1 lần rồi thử lại.',
          };
        }
        if (hasChallenge) {
          return {
            ok: false,
            message: 'Facebook yêu cầu xác minh tài khoản. Hãy bấm "Mở Chrome FB" để tự xác minh rồi thử lại.',
          };
        }
        return {
          ok: false,
          message: `Không tìm thấy luồng âm thanh trong link Facebook này (${ytErr || 'bài có thể không có video/âm thanh'}).`,
        };
      }

      const cookies = await ctx.cookies('https://www.facebook.com').catch(() => []);
      const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
      const rawTitle = decodeHtmlEntities(domMeta.ogTitle || '').split('|')[0].trim();
      const rawDesc = decodeHtmlEntities(domMeta.ogDesc || '').trim();

      return {
        ok: true,
        canonicalUrl: finalUrl || url,
        candidates,
        cookieHeader,
        title: rawTitle || rawDesc.slice(0, 80) || 'Âm thanh Facebook',
        author: rawTitle.slice(0, 60),
      };
    } finally {
      await page.close().catch(() => {});
    }
  }, { minimized: true, url });

  if (!scraped.ok) {
    throw new Error(scraped.message || 'Không tải được âm thanh Facebook');
  }

  let lastErr = 'Không tải được luồng âm thanh Facebook';
  for (const cUrl of scraped.candidates.slice(0, 12)) {
    const tmpSrc = path.join(DIRS.tmp, `fb-aud-${newId()}.bin`);
    try {
      await downloadToFile(cUrl, tmpSrc, {
        headers: {
          Referer: 'https://www.facebook.com/',
          ...(scraped.cookieHeader ? { Cookie: scraped.cookieHeader } : {}),
        },
        minBytes: 12_000,
      });
      await extractAudioMp3(tmpSrc, destMp3);
      const meta = await probe(destMp3);
      if (meta?.hasAudio && meta?.duration >= 0.2) {
        return {
          ok: true,
          title: scraped.title,
          author: scraped.author,
          canonicalUrl: scraped.canonicalUrl,
          duration: meta.duration,
          method: 'fb-chrome',
        };
      }
    } catch (e) {
      lastErr = e.message;
    } finally {
      fs.rmSync(tmpSrc, { force: true });
    }
  }
  throw new Error(`${lastErr}. Bạn có thể thử bấm "Mở Chrome FB" để đăng nhập rồi thử lại.`);
}

/**
 * Hàm tổng hợp bóc tách âm thanh từ URL YouTube / TikTok / Facebook -> lưu MP3 192k vào data/audio/.
 */
export async function extractAudioFromUrl(rawUrl, { customName = '' } = {}) {
  const url = normalizeAudioUrl(rawUrl);
  const platform = detectAudioPlatform(url);
  if (!url || !platform) {
    throw new Error(`Link không được hỗ trợ (chỉ nhận YouTube, TikTok, Facebook): ${rawUrl}`);
  }

  const id = newId();
  const dest = path.join(DIRS.audio, `${id}.mp3`);
  let result;
  if (platform === 'youtube') {
    result = await extractAudioViaYtDlp(url, dest);
  } else if (platform === 'tiktok') {
    result = await extractTikTokAudio(url, dest);
  } else {
    result = await extractFacebookAudio(url, dest);
  }

  const meta = await probe(dest);
  if (!meta?.hasAudio || !meta?.duration || meta.duration < 0.2) {
    fs.rmSync(dest, { force: true });
    throw new Error('File âm thanh đầu ra không hợp lệ');
  }

  const fallbackLabel = platform === 'youtube' ? 'Âm thanh YouTube' : platform === 'tiktok' ? 'Âm thanh TikTok' : 'Âm thanh Facebook';
  const name = String(customName || '').trim() || cleanAudioTitle(result.title, fallbackLabel);

  return {
    id,
    sourceId: null,
    name,
    path: dest,
    duration: meta.duration,
    platform,
    sourceUrl: result.canonicalUrl || url,
    author: result.author || '',
    method: result.method || platform,
    createdAt: Date.now(),
  };
}
