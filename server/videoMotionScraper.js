// Tải video mẫu từ TikTok / Facebook (hoặc file MP4 local) và cắt bộ ảnh Contact Sheet có mốc giây
// + poster + khung hình bối cảnh ban đầu để gửi sang Chrome Extension ChatGPT Helper phân tích.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { fetch } from 'undici';
import ffmpegPath from 'ffmpeg-static';
import { probe } from './ffmpeg.js';
import { chromePath } from './flow.js';
import { withFbBrowserContext } from './facebookPostScraper.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, args, { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) resolve(true);
      else reject(new Error(err.split('\n').slice(-8).join('\n') || `ffmpeg exit ${code}`));
    });
  });
}

export function unescapeFbJsonUrl(raw) {
  if (!raw) return '';
  return String(raw)
    .replace(/\\u0025/g, '%')
    .replace(/\\u0026/g, '&')
    .replace(/\\u003C/gi, '<')
    .replace(/\\u003E/gi, '>')
    .replace(/\\u002F/gi, '/')
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&')
    .trim();
}

export function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'");
}

/**
 * Nhận diện nền tảng video từ URL: 'tiktok' | 'facebook' | null
 */
export function detectVideoPlatform(rawUrl) {
  let u = String(rawUrl || '').trim();
  if (!u) return null;
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try {
    const parsed = new URL(u);
    const host = parsed.hostname.toLowerCase();
    if (/(^|\.)(tiktok\.com|vt\.tiktok\.com|vm\.tiktok\.com|tiktokv\.com)$/i.test(host)) return 'tiktok';
    if (/(^|\.)(facebook\.com|fb\.com|fb\.watch)$/i.test(host)) return 'facebook';
    return null;
  } catch {
    return null;
  }
}

export function normalizeVideoUrl(rawUrl) {
  let u = String(rawUrl || '').trim().replace(/[),.;]+$/, '');
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try {
    const parsed = new URL(u);
    if (!detectVideoPlatform(parsed.href)) return '';
    if (/(^|\.)(m|mbasic|web|touch|free)\.facebook\.com$/i.test(parsed.hostname)) {
      parsed.hostname = 'www.facebook.com';
    }
    return parsed.href;
  } catch {
    return '';
  }
}

/**
 * Bóc danh sách link video TikTok / Facebook hợp lệ từ chuỗi dán nhiều dòng.
 */
export function extractVideoUrlsFromText(text) {
  const s = String(text || '');
  const matches = s.match(/https?:\/\/[^\s"'<>]+|(?:www\.|m\.|vt\.|vm\.|web\.)?(?:tiktok\.com|facebook\.com|fb\.watch)\/[^\s"'<>]+/gi) || [];
  const out = [];
  const seen = new Set();
  for (const m of matches) {
    const norm = normalizeVideoUrl(m);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

/**
 * Xoá các tham số byte-range (`bytestart`, `byteend`) trên URL fbcdn.net của Facebook
 * để tải trọn file MP4 đầy đủ header `moov`/`trex` thay vì 1 mảnh DASH cụt.
 */
export function stripFbByteRange(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    u.searchParams.delete('bytestart');
    u.searchParams.delete('byteend');
    return u.href;
  } catch {
    return s;
  }
}

/**
 * Bóc các URL video MP4 đầy đủ từ HTML/JSON trang Facebook Reel hiện đại theo thứ tự ưu tiên:
 * 1. Progressive HD/SD (`playable_url_quality_hd`, `browser_native_hd_url`, `progressive_url`...)
 * 2. Relay/GraphQL DASH JSON (`base_url` kèm `mime_type: "video/mp4"` hoặc `width`)
 * 3. DASH XML manifest nhúng (`<AdaptationSet ... video/mp4>...<BaseURL>...</BaseURL>`)
 */
export function extractFbDashVideoUrls(html) {
  const src = String(html || '');
  if (!src) return [];

  const progressive = [];
  const pushUnique = (arr, u) => {
    const clean = stripFbByteRange(unescapeFbJsonUrl(decodeHtmlEntities(u)));
    if (/^https?:\/\//i.test(clean) && !arr.includes(clean)) arr.push(clean);
  };

  // 1. Progressive HD / SD keys
  const keys = [
    'playable_url_quality_hd',
    'browser_native_hd_url',
    'progressive_url',
    'hd_src_no_ratelimit',
    'hd_src',
    'playable_url',
    'browser_native_sd_url',
    'sd_src_no_ratelimit',
    'sd_src',
  ];
  for (const k of keys) {
    const re = new RegExp(`"${k}"\\s*:\\s*"([^"]+)"`, 'g');
    let m;
    while ((m = re.exec(src)) !== null) {
      pushUnique(progressive, m[1]);
    }
  }

  // 2. Modern Relay/GraphQL DASH JSON representations
  const dashScored = [];
  const repJsonRe = /"base_url"\s*:\s*"([^"]+)"([^}]{0,420})/g;
  let rm;
  while ((rm = repJsonRe.exec(src)) !== null) {
    const rawU = rm[1];
    const ctx = rm[2] || '';
    if (/audio\//i.test(ctx)) continue;
    const isVideo = /video\/mp4/i.test(ctx) || /"width"\s*:\s*(\d+)/.test(ctx) || /"height"\s*:\s*(\d+)/.test(ctx);
    if (!isVideo) continue;
    const w = Number(ctx.match(/"width"\s*:\s*(\d+)/)?.[1] || 0);
    const h = Number(ctx.match(/"height"\s*:\s*(\d+)/)?.[1] || 0);
    const bw = Number(ctx.match(/"bandwidth"\s*:\s*(\d+)/)?.[1] || 0);
    const clean = stripFbByteRange(unescapeFbJsonUrl(decodeHtmlEntities(rawU)));
    if (/^https?:\/\//i.test(clean)) {
      dashScored.push({ url: clean, score: Math.max(w, h) * 1_000_000 + bw });
    }
  }

  // Also check reversed key ordering ("mime_type":"video/mp4"..."base_url":"...")
  const repJsonRevRe = /"mime_type"\s*:\s*"video\/[^"]+"([^}]{0,420})"base_url"\s*:\s*"([^"]+)"/g;
  while ((rm = repJsonRevRe.exec(src)) !== null) {
    const ctx = rm[1] || '';
    const rawU = rm[2];
    const w = Number(ctx.match(/"width"\s*:\s*(\d+)/)?.[1] || 0);
    const h = Number(ctx.match(/"height"\s*:\s*(\d+)/)?.[1] || 0);
    const bw = Number(ctx.match(/"bandwidth"\s*:\s*(\d+)/)?.[1] || 0);
    const clean = stripFbByteRange(unescapeFbJsonUrl(decodeHtmlEntities(rawU)));
    if (/^https?:\/\//i.test(clean)) {
      dashScored.push({ url: clean, score: Math.max(w, h) * 1_000_000 + bw });
    }
  }

  // 3. Embedded DASH XML manifests (unescape JSON/HTML escapes first)
  const xmlLike = unescapeFbJsonUrl(src).replace(/\\"/g, '"');
  const adaptRe = /<AdaptationSet\b[^>]*>([\s\S]*?)<\/AdaptationSet>/gi;
  let am;
  while ((am = adaptRe.exec(xmlLike)) !== null) {
    const openTag = am[0].slice(0, am[0].indexOf('>') + 1);
    const body = am[1] || '';
    if (/audio\//i.test(openTag) && !/video\//i.test(openTag)) continue;
    const isVideoAdapt = /contentType="video"|mimeType="video\//i.test(openTag) || /mimeType="video\//i.test(body);
    if (!isVideoAdapt) continue;
    const repRe = /<Representation\b([^>]*)>([\s\S]*?)<\/Representation>/gi;
    let rp;
    while ((rp = repRe.exec(body)) !== null) {
      const attrs = rp[1] || '';
      const inner = rp[2] || '';
      if (/audio\//i.test(attrs)) continue;
      const baseM = inner.match(/<BaseURL[^>]*>([^<]+)<\/BaseURL>/i);
      if (!baseM) continue;
      const clean = stripFbByteRange(decodeHtmlEntities(baseM[1].trim()));
      if (!/^https?:\/\//i.test(clean)) continue;
      const w = Number(attrs.match(/\bwidth="(\d+)"/i)?.[1] || 0);
      const h = Number(attrs.match(/\bheight="(\d+)"/i)?.[1] || 0);
      const bw = Number(attrs.match(/\bbandwidth="(\d+)"/i)?.[1] || 0);
      dashScored.push({ url: clean, score: Math.max(w, h) * 1_000_000 + bw });
    }
  }

  dashScored.sort((a, b) => b.score - a.score);
  const out = [...progressive];
  for (const item of dashScored) {
    if (!out.includes(item.url)) out.push(item.url);
  }
  return out;
}

/**
 * Bóc các URL luồng âm thanh (DASH audio/mp4 ưu tiên + progressive MP4 fallback)
 * từ HTML/JSON trang Facebook Reel / Watch / Post.
 */
export function extractFbDashAudioUrls(html) {
  const src = String(html || '');
  if (!src) return [];

  const audioScored = [];
  const progressive = [];
  const pushUnique = (arr, u) => {
    const clean = stripFbByteRange(unescapeFbJsonUrl(decodeHtmlEntities(u)));
    if (/^https?:\/\//i.test(clean) && !arr.includes(clean)) arr.push(clean);
  };

  // 1. Relay/GraphQL DASH JSON audio representations ("base_url":"..."..."mime_type":"audio/..." hoặc "audio\/...")
  const repJsonRe = /"base_url"\s*:\s*"([^"]+)"([^}]{0,420})/g;
  let rm;
  while ((rm = repJsonRe.exec(src)) !== null) {
    const ctx = rm[2] || '';
    if (!/audio\\?\//i.test(ctx)) continue;
    const bw = Number(ctx.match(/"bandwidth"\s*:\s*(\d+)/)?.[1] || 0);
    const clean = stripFbByteRange(unescapeFbJsonUrl(decodeHtmlEntities(rm[1])));
    if (/^https?:\/\//i.test(clean)) {
      audioScored.push({ url: clean, score: bw });
    }
  }

  // Reversed key ordering ("mime_type":"audio/..."..."base_url":"...")
  const repJsonRevRe = /"mime_type"\s*:\s*"audio\\?\/[^"]+"([^}]{0,420})"base_url"\s*:\s*"([^"]+)"/g;
  while ((rm = repJsonRevRe.exec(src)) !== null) {
    const ctx = rm[1] || '';
    const bw = Number(ctx.match(/"bandwidth"\s*:\s*(\d+)/)?.[1] || 0);
    const clean = stripFbByteRange(unescapeFbJsonUrl(decodeHtmlEntities(rm[2])));
    if (/^https?:\/\//i.test(clean)) {
      audioScored.push({ url: clean, score: bw });
    }
  }

  // 2. Embedded DASH XML manifests (<AdaptationSet contentType="audio" / mimeType="audio/...">)
  const xmlLike = unescapeFbJsonUrl(src).replace(/\\"/g, '"');
  const adaptRe = /<AdaptationSet\b[^>]*>([\s\S]*?)<\/AdaptationSet>/gi;
  let am;
  while ((am = adaptRe.exec(xmlLike)) !== null) {
    const openTag = am[0].slice(0, am[0].indexOf('>') + 1);
    const body = am[1] || '';
    if (/video\//i.test(openTag) && !/audio\//i.test(openTag)) continue;
    const isAudioAdapt = /contentType="audio"|mimeType="audio\//i.test(openTag) || /mimeType="audio\//i.test(body);
    if (!isAudioAdapt) continue;
    const repRe = /<Representation\b([^>]*)>([\s\S]*?)<\/Representation>/gi;
    let rp;
    while ((rp = repRe.exec(body)) !== null) {
      const attrs = rp[1] || '';
      const inner = rp[2] || '';
      const baseM = inner.match(/<BaseURL[^>]*>([^<]+)<\/BaseURL>/i);
      if (!baseM) continue;
      const clean = stripFbByteRange(decodeHtmlEntities(baseM[1].trim()));
      if (!/^https?:\/\//i.test(clean)) continue;
      const bw = Number(attrs.match(/\bbandwidth="(\d+)"/i)?.[1] || 0);
      audioScored.push({ url: clean, score: bw });
    }
  }

  // 3. Progressive HD/SD fallback (contains both video + audio)
  const keys = [
    'playable_url_quality_hd',
    'browser_native_hd_url',
    'progressive_url',
    'playable_url',
    'browser_native_sd_url',
    'hd_src_no_ratelimit',
    'hd_src',
    'sd_src_no_ratelimit',
    'sd_src',
  ];
  for (const k of keys) {
    const re = new RegExp(`"${k}"\\s*:\\s*"([^"]+)"`, 'g');
    let m;
    while ((m = re.exec(src)) !== null) {
      pushUnique(progressive, m[1]);
    }
  }

  audioScored.sort((a, b) => b.score - a.score);
  const out = [];
  for (const item of audioScored) {
    if (!out.includes(item.url)) out.push(item.url);
  }
  for (const u of progressive) {
    if (!out.includes(u)) out.push(u);
  }
  return out;
}

async function downloadBinaryToFile(url, destPath, { headers = {}, minBytes = 40_000 } = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, ...headers },
    redirect: 'follow',
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} khi tải video`);
  const ct = String(res.headers.get('content-type') || '');
  if (/^audio\//i.test(ct)) {
    throw new Error(`Luồng tải về chỉ có âm thanh (${ct}), bỏ qua`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < minBytes) {
    throw new Error(`File video tải về quá nhỏ (${Math.round(buf.length / 1024)} KB)`);
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, buf);
  return { size: buf.length, contentType: ct || 'video/mp4' };
}

async function downloadAndVerifyVideo(url, destPath, opts = {}) {
  await downloadBinaryToFile(url, destPath, opts);
  try {
    const info = await probe(destPath);
    if (!info?.width || !info?.height || info.width <= 0 || info.height <= 0) {
      throw new Error('File không chứa track hình ảnh (có thể chỉ là audio DASH)');
    }
    if (!info.duration || info.duration < 0.5) {
      throw new Error(`Thời lượng video quá ngắn hoặc hỏng (${info.duration || 0}s)`);
    }
    return info;
  } catch (e) {
    fs.rmSync(destPath, { force: true });
    throw new Error(`MP4 không hợp lệ: ${e.message}`);
  }
}

/**
 * Tải video TikTok HD không watermark.
 * Tầng 1: API công khai tikwm.com (nhanh, sạch logo).
 * Tầng 2: Playwright Chrome bắt trực tiếp luồng video/mp4 nếu API lỗi.
 */
export async function downloadTikTokVideo(rawUrl, destPath) {
  const url = normalizeVideoUrl(rawUrl);
  if (!url || detectVideoPlatform(url) !== 'tiktok') {
    throw new Error(`Link TikTok không hợp lệ: ${rawUrl}`);
  }

  let meta = { platform: 'tiktok', sourceUrl: url, canonicalUrl: url, authorName: '', caption: '' };

  // Tầng 1: tikwm API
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
        const pick = data.hdplay || data.play || data.wmplay;
        if (pick) {
          const mediaUrl = /^https?:\/\//i.test(pick) ? pick : `https://www.tikwm.com${pick.startsWith('/') ? '' : '/'}${pick}`;
          await downloadBinaryToFile(mediaUrl, destPath, {
            headers: { Referer: 'https://www.tikwm.com/' },
            minBytes: 50_000,
          });
          meta = {
            ...meta,
            authorName: data.author?.nickname || data.author?.unique_id || '',
            caption: String(data.title || '').trim(),
          };
          return { ok: true, path: destPath, ...meta };
        }
      }
    }
  } catch (e) {
    console.warn('[VideoMotion] tikwm API thất bại, chuyển fallback Playwright:', e.message);
  }

  // Tầng 2: Playwright Chrome bắt luồng MP4
  const exe = chromePath();
  if (!exe) {
    throw new Error('Không tải được video TikTok qua API và không tìm thấy Chrome/Edge trên máy để fallback.');
  }
  let browser = null;
  try {
    browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--no-sandbox', '--disable-blink-features=AutomationControlled'] });
    const ctx = await browser.newContext({ userAgent: UA, viewport: { width: 1280, height: 860 }, locale: 'vi-VN' });
    const page = await ctx.newPage();
    const captured = [];
    page.on('response', async (resp) => {
      try {
        const ct = String(resp.headers()['content-type'] || '');
        const len = Number(resp.headers()['content-length'] || 0);
        const rUrl = resp.url();
        if ((/video\/mp4/i.test(ct) || /\/video\/tos\//i.test(rUrl)) && resp.status() >= 200 && resp.status() < 400) {
          if (len === 0 || len > 80_000) {
            captured.push({ url: rUrl, len: len || 1 });
          }
        }
      } catch {}
    });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 28_000 }).catch(() => {});
    await sleep(3500);
    const domInfo = await page.evaluate(() => {
      const video = document.querySelector('video');
      const src = video?.currentSrc || video?.src || video?.querySelector('source')?.src || '';
      const caption = document.querySelector('[data-e2e="browse-video-desc"], [data-e2e="video-desc"]')?.textContent?.trim()
        || document.querySelector('meta[property="og:description"]')?.getAttribute('content') || '';
      const author = document.querySelector('[data-e2e="browse-username"], [data-e2e="video-author-uniqueid"]')?.textContent?.trim() || '';
      return { src, caption, author, finalUrl: location.href };
    }).catch(() => ({ src: '', caption: '', author: '', finalUrl: url }));

    captured.sort((a, b) => b.len - a.len);
    const candidates = [
      ...captured.map((c) => c.url),
      ...(domInfo.src && /^https?:\/\//i.test(domInfo.src) ? [domInfo.src] : []),
    ];
    const cookies = await ctx.cookies().catch(() => []);
    const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');

    let downloaded = false;
    let lastErr = 'Không tìm thấy luồng video MP4 trên trang TikTok';
    for (const cUrl of candidates.slice(0, 6)) {
      try {
        await downloadAndVerifyVideo(cUrl, destPath, {
          headers: { Referer: 'https://www.tiktok.com/', ...(cookieHeader ? { Cookie: cookieHeader } : {}) },
          minBytes: 50_000,
        });
        downloaded = true;
        break;
      } catch (e) {
        lastErr = e.message;
      }
    }
    if (!downloaded) throw new Error(`${lastErr}. Bạn có thể tải file MP4 về máy rồi bấm "Tải MP4 từ máy".`);

    return {
      ok: true,
      path: destPath,
      ...meta,
      canonicalUrl: domInfo.finalUrl || url,
      authorName: domInfo.author || meta.authorName,
      caption: domInfo.caption || meta.caption,
    };
  } finally {
    await browser?.close?.().catch(() => {});
  }
}

/**
 * Tải video Facebook Reel / Watch / Post dùng chung profile `data/fb-chrome` (CDP cổng 9336).
 * Không vượt CAPTCHA / login wall — báo rõ để người dùng tự mở cửa sổ Chrome Facebook đăng nhập.
 */
export async function downloadFacebookVideo(rawUrl, destPath) {
  const url = normalizeVideoUrl(rawUrl);
  if (!url || detectVideoPlatform(url) !== 'facebook') {
    throw new Error(`Link Facebook không hợp lệ: ${rawUrl}`);
  }

  const scraped = await withFbBrowserContext(async ({ ctx, loggedIn }) => {
    const page = await ctx.newPage();
    const captured = [];
    page.on('response', (resp) => {
      try {
        const ct = String(resp.headers()['content-type'] || '');
        if (/^audio\//i.test(ct)) return;
        const rUrl = resp.url();
        const len = Number(resp.headers()['content-length'] || 0);
        if (/video\/mp4/i.test(ct) || (/fbcdn\.net/i.test(rUrl) && /\.mp4/i.test(rUrl))) {
          const fullUrl = stripFbByteRange(rUrl);
          if (fullUrl && !captured.some((c) => c.url === fullUrl)) {
            captured.push({ url: fullUrl, len: len || 0 });
          } else if (fullUrl && len > 0) {
            const existing = captured.find((c) => c.url === fullUrl);
            if (existing && len > existing.len) existing.len = len;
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

      // Thu thập URL video HD/SD (progressive + DASH JSON + DASH XML manifest)
      const manifestUrls = extractFbDashVideoUrls(html);

      const domMeta = await page.evaluate(() => {
        const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content') || '';
        const ogDesc = document.querySelector('meta[property="og:description"]')?.getAttribute('content') || '';
        const video = document.querySelector('video');
        const src = video?.currentSrc || video?.src || '';
        return { ogTitle, ogDesc, videoSrc: src };
      }).catch(() => ({ ogTitle: '', ogDesc: '', videoSrc: '' }));

      const sortedCaptured = captured
        .slice()
        .sort((a, b) => b.len - a.len)
        .map((c) => c.url);

      const candidates = [
        ...manifestUrls,
        ...sortedCaptured,
        ...(domMeta.videoSrc && /^https?:\/\//i.test(domMeta.videoSrc) ? [stripFbByteRange(domMeta.videoSrc)] : []),
      ].filter((u, idx, arr) => /^https?:\/\//i.test(u) && arr.indexOf(u) === idx);

      if (!candidates.length) {
        if (!loggedIn || loginWall) {
          return {
            ok: false,
            reason: 'needLogin',
            message: 'Facebook yêu cầu đăng nhập để lấy video này. Hãy bấm "Mở Chrome FB" để đăng nhập 1 lần rồi thử lại.',
          };
        }
        if (hasChallenge) {
          return {
            ok: false,
            reason: 'checkpoint',
            message: 'Facebook yêu cầu xác minh tài khoản. Hãy bấm "Mở Chrome FB" để tự xác minh rồi thử lại.',
          };
        }
        return {
          ok: false,
          reason: 'noVideoStream',
          message: 'Không tìm thấy luồng MP4 HD trong link Facebook này (có thể là bài ảnh hoặc video riêng tư). Bạn có thể tải MP4 về máy rồi dùng nút "Tải MP4 từ máy".',
        };
      }

      const cookies = await ctx.cookies('https://www.facebook.com').catch(() => []);
      const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');

      return {
        ok: true,
        canonicalUrl: finalUrl || url,
        candidates,
        cookieHeader,
        authorName: decodeHtmlEntities(domMeta.ogTitle || '').split('|')[0].trim().slice(0, 80),
        caption: decodeHtmlEntities(domMeta.ogDesc || '').trim().slice(0, 500),
      };
    } finally {
      await page.close().catch(() => {});
    }
  }, { minimized: true, url });

  if (!scraped.ok) {
    throw new Error(scraped.message || 'Không tải được video Facebook');
  }

  let downloaded = false;
  let lastErr = 'Không tải được luồng video Facebook';
  for (const cUrl of scraped.candidates.slice(0, 12)) {
    try {
      await downloadAndVerifyVideo(cUrl, destPath, {
        headers: {
          Referer: 'https://www.facebook.com/',
          ...(scraped.cookieHeader ? { Cookie: scraped.cookieHeader } : {}),
        },
        minBytes: 40_000,
      });
      downloaded = true;
      break;
    } catch (e) {
      lastErr = e.message;
    }
  }
  if (!downloaded) {
    throw new Error(`${lastErr}. Bạn có thể tải video MP4 về máy rồi bấm "Tải MP4 từ máy".`);
  }

  return {
    ok: true,
    path: destPath,
    platform: 'facebook',
    sourceUrl: url,
    canonicalUrl: scraped.canonicalUrl,
    authorName: scraped.authorName,
    caption: scraped.caption,
  };
}

/**
 * Chuẩn hoá video upload local (.mp4 / .mov / .webm) về MP4 H.264 phát mượt trên trình duyệt.
 */
export async function normalizeUploadedVideo(srcPath, destMp4) {
  fs.mkdirSync(path.dirname(destMp4), { recursive: true });
  const ext = path.extname(srcPath).toLowerCase();
  if (ext === '.mp4') {
    fs.copyFileSync(srcPath, destMp4);
    return destMp4;
  }
  await runFfmpeg([
    '-y', '-i', srcPath,
    '-c:v', 'libx264', '-preset', 'fast', '-crf', '22', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    '-an',
    destMp4,
  ]);
  return destMp4;
}

/**
 * Cắt 1 khung hình PNG tại mốc giây `sec` (dùng làm poster hoặc ảnh bối cảnh `raw-bg.png`).
 */
export async function extractMotionFrameAt(videoPath, sec, destPath, { jpeg = false } = {}) {
  const safeSec = Math.max(0, Number(sec) || 0);
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const args = ['-y', '-ss', safeSec.toFixed(2), '-i', videoPath, '-frames:v', '1'];
  if (jpeg) args.push('-q:v', '3');
  args.push(destPath);
  await runFfmpeg(args);
  if (!fs.existsSync(destPath) || fs.statSync(destPath).size < 200) {
    // Fallback cắt frame đầu tiên nếu mốc giây sát cuối video
    await runFfmpeg(['-y', '-i', videoPath, '-frames:v', '1', ...(jpeg ? ['-q:v', '3'] : []), destPath]);
  }
  return destPath;
}

function resolveDrawtextFont() {
  const candidates = [
    'C:/Windows/Fonts/arialbd.ttf',
    'C:/Windows/Fonts/arial.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  ];
  for (const f of candidates) {
    if (fs.existsSync(f)) return f.replace(/:/g, '\\:');
  }
  return null;
}

export async function buildSingleContactSheet(videoPath, timestamps, outPng, { tileW = 270, tileH = 480 } = {}) {
  const tmpDir = path.join(path.dirname(outPng), `_sheet_tmp_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  const fontEsc = resolveDrawtextFont();
  try {
    const frameFiles = [];
    for (let i = 0; i < timestamps.length; i++) {
      const t = timestamps[i];
      const fOut = path.join(tmpDir, `f_${String(i).padStart(2, '0')}.png`);
      const label = `${t.toFixed(1)}s`.replace(/:/g, '\\:');
      const baseScale = `scale=${tileW}:${tileH}:force_original_aspect_ratio=decrease,pad=${tileW}:${tileH}:(ow-iw)/2:(oh-ih)/2:black`;
      let drawn = false;
      if (fontEsc) {
        try {
          const vf = `${baseScale},drawtext=fontfile='${fontEsc}':text='${label}':x=10:y=10:fontsize=26:fontcolor=yellow:box=1:boxcolor=black@0.72:boxborderw=6`;
          await runFfmpeg(['-y', '-ss', t.toFixed(2), '-i', videoPath, '-frames:v', '1', '-vf', vf, fOut]);
          drawn = fs.existsSync(fOut) && fs.statSync(fOut).size > 200;
        } catch {
          drawn = false;
        }
      }
      if (!drawn) {
        await runFfmpeg(['-y', '-ss', t.toFixed(2), '-i', videoPath, '-frames:v', '1', '-vf', baseScale, fOut]);
      }
      frameFiles.push(fOut);
    }

    const cols = 4;
    const rows = Math.ceil(frameFiles.length / cols);
    // Đệm đủ 4x4 nếu thiếu khung cuối
    while (frameFiles.length < cols * rows) {
      frameFiles.push(frameFiles[frameFiles.length - 1]);
    }
    const inputs = frameFiles.flatMap((f) => ['-i', f]);
    const layout = Array.from({ length: cols * rows }, (_, i) => {
      const r = Math.floor(i / cols);
      const c = i % cols;
      return `${c * tileW}_${r * tileH}`;
    }).join('|');
    const tags = frameFiles.map((_, i) => `[${i}:v]`).join('');
    const fc = `${tags}xstack=inputs=${frameFiles.length}:layout=${layout}[out]`;
    await runFfmpeg(['-y', ...inputs, '-filter_complex', fc, '-map', '[out]', '-frames:v', '1', outPng]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  return outPng;
}

/**
 * Tạo ảnh so sánh điểm nối 2 hàng × 3 cột giữa cuối phân cảnh trước (prevVideoPath)
 * và đầu phân cảnh hiện tại (currVideoPath). Mọi ô được scale+pad đồng kích thước trước khi xstack.
 */
export async function buildSeamCompareSheet({
  prevVideoPath,
  prevTimestamps = [],
  prevLabels = [],
  currVideoPath,
  currTimestamps = [],
  currLabels = [],
  outPng,
  tileW = 320,
  tileH = 568,
}) {
  fs.mkdirSync(path.dirname(outPng), { recursive: true });
  const tmpDir = path.join(path.dirname(outPng), `_seam_tmp_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  const fontEsc = resolveDrawtextFont();
  const renderTile = async (srcVideo, sec, labelText, boxColor, fileOut) => {
    const t = Math.max(0, Number(sec) || 0);
    const baseScale = `scale=${tileW}:${tileH}:force_original_aspect_ratio=decrease,pad=${tileW}:${tileH}:(ow-iw)/2:(oh-ih)/2:black`;
    const safeLabel = String(labelText || `${t.toFixed(1)}s`).replace(/:/g, '\\:').replace(/'/g, "\\'");
    let drawn = false;
    if (fontEsc) {
      try {
        const vf = `${baseScale},drawtext=fontfile='${fontEsc}':text='${safeLabel}':x=10:y=10:fontsize=24:fontcolor=white:box=1:boxcolor=${boxColor}@0.82:boxborderw=7`;
        await runFfmpeg(['-y', '-ss', t.toFixed(2), '-i', srcVideo, '-frames:v', '1', '-vf', vf, fileOut]);
        drawn = fs.existsSync(fileOut) && fs.statSync(fileOut).size > 200;
      } catch {
        drawn = false;
      }
    }
    if (!drawn) {
      await runFfmpeg(['-y', '-ss', t.toFixed(2), '-i', srcVideo, '-frames:v', '1', '-vf', baseScale, fileOut]);
    }
    // Phòng trường hợp -ss quá sát EOF (video ít fps như 15fps) khiến FFmpeg xuất 0 frame -> lùi nhẹ bằng -sseof
    if (!fs.existsSync(fileOut) || fs.statSync(fileOut).size === 0) {
      await runFfmpeg(['-y', '-sseof', '-0.25', '-i', srcVideo, '-frames:v', '1', '-vf', baseScale, fileOut]).catch(() => {});
    }
    if (!fs.existsSync(fileOut) || fs.statSync(fileOut).size === 0) {
      await runFfmpeg(['-y', '-ss', '0.00', '-i', srcVideo, '-frames:v', '1', '-vf', baseScale, fileOut]);
    }
  };
  try {
    const tiles = [];
    for (let i = 0; i < 3; i++) {
      const fOut = path.join(tmpDir, `p_${i}.png`);
      await renderTile(prevVideoPath, prevTimestamps[i] ?? 0, prevLabels[i] || `P-1 #${i + 1}`, '0x1e3a8a', fOut);
      tiles.push(fOut);
    }
    for (let i = 0; i < 3; i++) {
      const fOut = path.join(tmpDir, `c_${i}.png`);
      await renderTile(currVideoPath, currTimestamps[i] ?? 0, currLabels[i] || `P #${i + 1}`, '0x7c2d12', fOut);
      tiles.push(fOut);
    }
    const inputs = tiles.flatMap((f) => ['-i', f]);
    const layout = [
      `0_0`, `${tileW}_0`, `${tileW * 2}_0`,
      `0_${tileH}`, `${tileW}_${tileH}`, `${tileW * 2}_${tileH}`,
    ].join('|');
    const tags = tiles.map((_, i) => `[${i}:v]`).join('');
    const fc = `${tags}xstack=inputs=6:layout=${layout}[out]`;
    await runFfmpeg(['-y', ...inputs, '-filter_complex', fc, '-map', '[out]', '-frames:v', '1', outPng]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  return outPng;
}

/**
 * Phân tích kích thước/thời lượng video + sinh poster.jpg, raw-bg.png và 1–2 ảnh Contact Sheet 4×4 có mốc giây.
 */
export async function buildVideoMotionAssets(videoPath, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const info = await probe(videoPath);
  const durationSec = Math.max(0.5, Number(info.duration || 0) || 10);
  const width = info.width || 0;
  const height = info.height || 0;

  const posterSec = Math.min(1.0, Math.max(0, durationSec * 0.15));
  const defaultBgSec = Math.min(1.5, Math.max(0, durationSec * 0.2));

  const posterPath = path.join(outDir, 'poster.jpg');
  const rawBgPath = path.join(outDir, 'raw-bg.png');
  await extractMotionFrameAt(videoPath, posterSec, posterPath, { jpeg: true });
  await extractMotionFrameAt(videoPath, defaultBgSec, rawBgPath, { jpeg: false });

  // Cắt tối đa 32 giây (16 frame cho video <= 16s; 2 tờ 4x4 = 32 frame cho video dài hơn)
  const span = Math.min(durationSec, 32);
  const sheetCount = durationSec > 16.5 ? 2 : 1;
  const totalFrames = sheetCount === 2 ? 32 : 16;
  const endLimit = Math.max(0.1, span - 0.1);
  const frameTimestamps = Array.from({ length: totalFrames }, (_, i) =>
    Math.round(((i / Math.max(1, totalFrames - 1)) * endLimit) * 10) / 10,
  );

  const sheetPaths = [];
  for (let s = 0; s < sheetCount; s++) {
    const slice = frameTimestamps.slice(s * 16, (s + 1) * 16);
    const outPng = path.join(outDir, `sheet-${String(s + 1).padStart(2, '0')}.png`);
    await buildSingleContactSheet(videoPath, slice, outPng);
    sheetPaths.push(outPng);
  }

  return {
    durationSec: Math.round(durationSec * 10) / 10,
    width,
    height,
    posterPath,
    rawBgPath,
    defaultBgSec: Math.round(defaultBgSec * 10) / 10,
    sheetPaths,
    frameTimestamps,
  };
}
