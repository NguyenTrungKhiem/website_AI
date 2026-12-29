// Tự động hoá Muse AI (https://muse.ai/) bằng Playwright trên Chrome profile riêng (data/muse-chrome, CDP port 9338).
// KHÔNG dùng --headless=new hoặc --enable-automation; tự bung cửa sổ Chrome thật khi người dùng bấm mở để đăng nhập
// hoặc khi gặp màn hình đăng nhập / xác minh. Không bao giờ tự vượt CAPTCHA hay màn hình xác minh.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { DATA_DIR } from './db.js';
import { chromePath } from './flow.js';
import {
  findBrowserPidByPort,
  launchVisibleViaTaskScheduler,
  activateWindowOnInteractiveDesktop,
  raiseWindowViaCdp,
  recenterIfOffPrimary,
} from './winDesktop.js';

export const DEFAULT_MUSE_WEB_URL = 'https://muse.ai/';
const MUSE_PORT = 9338;
const PROFILE_DIR = path.join(DATA_DIR, 'muse-chrome');

const LOGIN_RE = /log\s*in\s+or\s+create\s+an\s+account|mobile\s+number\s+or\s+email|enter\s+(?:verification|confirmation)\s+code|two-factor|\blog\s*in\b|\bsign\s*in\b/i;
const CAPTCHA_RE = /just a moment|checking your browser|verify you are human|cf-turnstile|challenges\.cloudflare\.com|\bcaptcha\b/i;
const REFUSAL_RE = /\b(i\s+(?:can'?t|cannot|am unable to|won'?t)\s+(?:generate|create|produce|make|render)\s+(?:this|that|the)?\s*video|violates?\s+(?:our\s+)?(?:content\s+)?polic|content\s+polic|safety\s+(?:filter|guidelines|system))\b|không thể tạo video|vi phạm chính sách/i;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ownBrowser = null;
let ownPage = null;
let ownMode = null; // null | 'visible'
let queue = Promise.resolve();

/**
 * Chuyển prompt chuẩn Flow (`@Image1`, `@Image2`...) thành prompt rõ ràng cho Muse AI Agent,
 * kèm chỉ dẫn tạo video dọc 9:16, thời lượng & im lặng (không voice / không nhạc).
 */
export function adaptPromptForMuse(prompt, imageCount = 0, { duration = '10s', aspectRatio = '9:16', silent = true } = {}) {
  let body = String(prompt || '').trim();
  body = body
    .replace(/\bth?@+Image(\d+)/gi, 'the @Image$1')
    .replace(/@+Image(\d+)/gi, (_, idx) => (imageCount === 1 ? 'the attached image' : `attached image ${idx}`))
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  const refClause = imageCount > 0
    ? `using the ${imageCount} attached reference image${imageCount > 1 ? 's' : ''} in exact attachment order`
    : 'following the description below';
  const audioClause = silent
    ? ', completely silent: no voice, no speech, no background music, no sound effects'
    : '';
  const header = `Create a vertical ${aspectRatio} photorealistic fashion video (${duration}${audioClause}) ${refClause}.`;
  return body ? `${header}\n\n${body}` : header;
}

export function isMusePolicyRefusal(text) {
  return REFUSAL_RE.test(String(text || ''));
}

async function portVersion() {
  try {
    const res = await fetch(`http://127.0.0.1:${MUSE_PORT}/json/version`, { signal: AbortSignal.timeout(1200) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function isMusePortRunning() {
  return !!(await portVersion());
}

/** Trạng thái hiện tại của Chrome Muse AI để hiển thị trên giao diện (đồng bộ). */
export function museWebStatus() {
  let pageUrl = null;
  try {
    if (ownPage && !ownPage.isClosed()) pageUrl = ownPage.url();
  } catch {}
  return {
    browserOpen: !!(ownBrowser?.isConnected?.()),
    visible: ownMode === 'visible',
    profileExists: fs.existsSync(PROFILE_DIR),
    port: MUSE_PORT,
    url: pageUrl,
  };
}

/** Đóng hoàn toàn Chrome Muse AI và chờ giải phóng port 9338 / profile lock. */
export async function closeMuseBrowser() {
  const b = ownBrowser;
  ownBrowser = null;
  ownPage = null;
  ownMode = null;
  try {
    const conn = b?.isConnected?.()
      ? b
      : (await isMusePortRunning())
        ? await chromium.connectOverCDP(`http://127.0.0.1:${MUSE_PORT}`).catch(() => null)
        : null;
    const ctx = conn?.contexts?.()?.[0];
    const p = ctx?.pages?.()?.[0];
    if (ctx && p) {
      const cdp = await ctx.newCDPSession(p).catch(() => null);
      if (cdp) {
        await cdp.send('Browser.close').catch(() => {});
        await cdp.detach().catch(() => {});
      }
    }
    await conn?.close?.().catch(() => {});
  } catch {}
  for (let i = 0; i < 40 && (await isMusePortRunning()); i++) await sleep(100);
}

async function ensureConnectedPage(url = DEFAULT_MUSE_WEB_URL) {
  let alreadyRunning = await isMusePortRunning();
  if (!alreadyRunning) {
    const exe = chromePath();
    if (!exe) throw new Error('Không tìm thấy Chrome/Edge trên máy');
    fs.mkdirSync(PROFILE_DIR, { recursive: true });
    const launchArgs = [
      `--remote-debugging-port=${MUSE_PORT}`,
      `--user-data-dir=${PROFILE_DIR}`,
      '--no-first-run',
      '--no-default-browser-check',
      url,
    ];
    let launched = false;
    if (process.platform === 'win32') {
      launched = await launchVisibleViaTaskScheduler(exe, launchArgs, 'WebVideoMuseChrome');
    }
    if (!launched) {
      const p = spawn(exe, launchArgs, { detached: true, stdio: 'ignore' });
      p.unref();
    }
    for (let i = 0; i < 30 && !(await isMusePortRunning()); i++) await sleep(400);
    if (!(await isMusePortRunning())) {
      throw new Error('Không mở được cửa sổ Chrome cho Muse AI (port 9338).');
    }
  }

  if (!ownBrowser?.isConnected?.()) {
    ownBrowser = await chromium.connectOverCDP(`http://127.0.0.1:${MUSE_PORT}`);
  }
  const ctx = ownBrowser.contexts()[0];
  if (!ctx) throw new Error('Không tìm thấy browser context trong Chrome Muse AI.');
  const pages = ctx.pages();
  ownPage = pages.find((p) => /muse\.ai/i.test(p.url())) || pages[0] || await ctx.newPage();
  if (!/muse\.ai/i.test(ownPage.url())) {
    await ownPage.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {});
  }
  ownMode = 'visible';
  await raiseWindowViaCdp(ctx, ownPage).catch(() => {});
  await recenterIfOffPrimary(ctx, ownPage).catch(() => {});
  const pid = findBrowserPidByPort(MUSE_PORT);
  if (pid && process.platform === 'win32') {
    await activateWindowOnInteractiveDesktop(pid, 'WebVideoMuseActivate').catch(() => {});
  }
  return { page: ownPage, ctx, alreadyRunning };
}

/** Mở cửa sổ Chrome Muse AI để người dùng đăng nhập lần đầu hoặc kiểm tra kết quả. */
export async function showMuseWindow(url = DEFAULT_MUSE_WEB_URL) {
  const { page, alreadyRunning } = await ensureConnectedPage(url || DEFAULT_MUSE_WEB_URL);
  if (url && !page.url().startsWith(url.replace(/\/$/, ''))) {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {});
  }
  await page.bringToFront().catch(() => {});
  return { ...museWebStatus(), alreadyRunning };
}

async function detectAuthOrChallenge(page) {
  const url = page.url();
  const body = await page.evaluate(() => (document.body?.innerText || '').slice(0, 3000)).catch(() => '');
  if (CAPTCHA_RE.test(body) || CAPTCHA_RE.test(url)) {
    return { blocked: true, reason: 'Muse AI đang yêu cầu xác minh (CAPTCHA/Cloudflare) trong cửa sổ Chrome Muse AI — hãy hoàn thành xác minh rồi bấm Thử lại.' };
  }
  const hasComposer = await page.locator('textarea, [contenteditable="true"], [role="textbox"]').first().isVisible({ timeout: 1000 }).catch(() => false);
  const hasLoginForm = LOGIN_RE.test(body) && !hasComposer;
  if (hasLoginForm || /\/login|\/signin|auth\./i.test(url)) {
    return { blocked: true, reason: 'Chưa đăng nhập Muse AI (https://muse.ai/) — hãy đăng nhập tài khoản trong cửa sổ Chrome Muse AI vừa mở rồi bấm Thử lại.' };
  }
  return { blocked: false, reason: null };
}

/** Chụp cấu trúc DOM thật trên tab Muse AI (sau khi người dùng đăng nhập) để chốt selector chính xác. */
export async function inspectMuseDom() {
  const { page } = await ensureConnectedPage(DEFAULT_MUSE_WEB_URL);
  const auth = await detectAuthOrChallenge(page);
  const info = await page.evaluate(() => {
    const pick = (el) => ({
      tag: el.tagName,
      role: el.getAttribute('role') || '',
      type: el.getAttribute('type') || '',
      aria: el.getAttribute('aria-label') || '',
      placeholder: el.getAttribute('placeholder') || '',
      accept: el.getAttribute('accept') || '',
      multiple: !!el.multiple,
      text: (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
    });
    return {
      url: location.href,
      title: document.title,
      inputs: [...document.querySelectorAll('textarea, input:not([type="hidden"]), [contenteditable="true"], [role="textbox"]')].slice(0, 25).map(pick),
      fileInputs: [...document.querySelectorAll('input[type="file"]')].slice(0, 10).map(pick),
      buttons: [...document.querySelectorAll('button, [role="button"]')].filter((b) => {
        const r = b.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      }).slice(0, 40).map(pick),
      videos: [...document.querySelectorAll('video')].map((v) => ({
        src: v.currentSrc || v.src || v.querySelector('source')?.src || '',
        readyState: v.readyState,
        duration: v.duration || 0,
      })),
      textSnippet: (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 1000),
    };
  });
  return { ...info, needsLogin: auth.blocked, authReason: auth.reason };
}

const UI_MASCOT_URL_RE = /mascot|avatar|plush|buddy|character|loading|spinner|thinking|idle|onboarding|intro|hero|banner|promo|placeholder|\/assets\/|\/static\/|_next\/static|\/public\/|\/icons?\/|\/ui\//i;

/** Kiểm tra video tải về từ Muse AI có phải video mascot/UI hình vuông thay vì video kết quả 9:16 hay không. */
export function validateMuseVideoProbe({ width = 0, height = 0, duration = 0, sizeBytes = 0, aspectRatio = '9:16' } = {}) {
  const w = Number(width || 0);
  const h = Number(height || 0);
  const bytes = Number(sizeBytes || 0);
  if (aspectRatio === '9:16' && w > 0 && h > 0) {
    if (Math.abs(w / h - 1) < 0.08 && (w <= 512 || (bytes > 0 && bytes < 250_000))) {
      return {
        ok: false,
        reason: `Video gửi về là hình vuông ${w}×${h} (${Math.round(bytes / 1024)} KB — video mascot/loading của Muse AI), không phải video dọc 9:16! Hãy reload extension (v1.3.2), bấm MỞ TO video kết quả trên tab Muse AI rồi bấm "Gửi video mới nhất" lại.`,
      };
    }
    if (h < w * 1.15) {
      return {
        ok: false,
        reason: `Video gửi về có tỉ lệ ${w}×${h} không phải dọc 9:16 — hãy kiểm tra đúng video kết quả trên Muse AI rồi gửi lại.`,
      };
    }
  }
  return { ok: true, duration: Number(duration || 0) };
}

async function listPageVideos(page) {
  return page.evaluate(() => {
    const mascotRe = /mascot|avatar|plush|buddy|character|loading|spinner|thinking|idle|onboarding|intro|hero|banner|promo|placeholder|\/assets\/|\/static\/|_next\/static|\/public\/|\/icons?\/|\/ui\//i;
    const out = [];
    for (const v of document.querySelectorAll('video')) {
      const src = v.currentSrc || v.getAttribute('src') || v.querySelector('source')?.getAttribute('src') || '';
      if (!src || mascotRe.test(src)) continue;
      const w = Number(v.videoWidth || 0);
      const h = Number(v.videoHeight || 0);
      if (w > 0 && h > 0 && Math.abs(w / h - 1) < 0.08 && (w <= 512 || (v.loop && !v.controls))) continue;
      out.push({
        src,
        readyState: v.readyState,
        duration: Number(v.duration || 0),
        width: w,
        height: h,
        loop: !!v.loop,
        controls: !!v.controls,
        type: 'video',
      });
    }
    for (const a of document.querySelectorAll('a[download], a[href*=".mp4"], a[href*=".webm"]')) {
      const href = a.href || a.getAttribute('href') || '';
      if (href && /^https?:|^blob:/i.test(href) && !mascotRe.test(href)) {
        out.push({ src: href, readyState: 4, duration: 0, width: 0, height: 0, loop: false, controls: true, type: 'link' });
      }
    }
    return out;
  }).catch(() => []);
}

function isValidVideoBuffer(buf) {
  if (!buf || buf.length < 20_000) return false;
  // MP4/MOV ('ftyp' at bytes 4..7) or WebM (0x1A 0x45 0xDF 0xA3)
  const ftyp = buf.length > 12 && buf.toString('ascii', 4, 8) === 'ftyp';
  const webm = buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  return ftyp || webm || buf.length > 100_000;
}

async function downloadVideoFromPage(page, videoSrc, outputFile) {
  // Thử fetch trực tiếp trong ngữ cảnh trình duyệt (giữ nguyên cookie/blob)
  if (/^https?:|^blob:/i.test(videoSrc)) {
    const b64 = await page.evaluate(async (u) => {
      try {
        const res = await fetch(u, { credentials: 'include' });
        if (!res.ok) return null;
        const ab = await res.arrayBuffer();
        const bytes = new Uint8Array(ab);
        let bin = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
          bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        }
        return btoa(bin);
      } catch {
        return null;
      }
    }, videoSrc).catch(() => null);
    if (b64) {
      const buf = Buffer.from(b64, 'base64');
      if (isValidVideoBuffer(buf)) {
        fs.mkdirSync(path.dirname(outputFile), { recursive: true });
        fs.writeFileSync(outputFile, buf);
        return outputFile;
      }
    }
  }

  // Fallback: bấm nút Download / Tải xuống gần video mới nhất
  const dlBtn = page.locator('button[aria-label*="download" i], a[download], button:has-text("Download"), button:has-text("Tải")').last();
  if (await dlBtn.isVisible({ timeout: 2500 }).catch(() => false)) {
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 30_000 }),
      dlBtn.click(),
    ]);
    fs.mkdirSync(path.dirname(outputFile), { recursive: true });
    await download.saveAs(outputFile);
    return outputFile;
  }

  throw new Error('Không tải được file MP4 từ Muse AI (có thể cần kiểm tra lại selector nút tải hoặc URL video).');
}

async function uploadImagesToMuse(page, images, log) {
  const valid = (images || []).filter((f) => f && fs.existsSync(f));
  if (!valid.length) return;
  log(`Muse AI: tải ${valid.length} ảnh tham chiếu…`);
  const fileInput = page.locator('input[type="file"]').first();
  if (await fileInput.count().catch(() => 0)) {
    const accept = (await fileInput.getAttribute('accept').catch(() => '')) || '';
    const multiple = await fileInput.getAttribute('multiple').catch(() => null);
    if (!accept || /image|\*/i.test(accept)) {
      if (multiple !== null || valid.length === 1) {
        await fileInput.setInputFiles(valid);
      } else {
        for (const f of valid) {
          await fileInput.setInputFiles(f);
          await sleep(500);
        }
      }
      await sleep(1200);
      return;
    }
  }

  const attachBtn = page.locator('button[aria-label*="attach" i], button[aria-label*="upload" i], button[aria-label*="image" i], button[aria-label*="media" i], button[aria-label*="đính kèm" i], button:has-text("Upload"), button:has-text("+")').first();
  if (await attachBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser', { timeout: 10_000 }),
      attachBtn.click(),
    ]);
    await chooser.setFiles(valid);
    await sleep(1200);
    return;
  }
  throw new Error('Không tìm thấy ô đính kèm ảnh trên giao diện Muse AI — bấm "Kiểm tra DOM" hoặc mở Chrome Muse AI để xác nhận đã đăng nhập.');
}

async function findComposer(page) {
  const cands = [
    page.locator('textarea:visible').last(),
    page.locator('[contenteditable="true"]:visible').last(),
    page.locator('[role="textbox"]:visible').last(),
  ];
  for (const loc of cands) {
    if (await loc.isVisible({ timeout: 1500 }).catch(() => false)) return loc;
  }
  throw new Error('Không tìm thấy ô nhập prompt trên Muse AI — kiểm tra lại đã đăng nhập tài khoản https://muse.ai/ chưa.');
}

async function fillAndSubmitComposer(page, text, log) {
  const composer = await findComposer(page);
  await composer.click();
  await sleep(200);
  const tag = await composer.evaluate((e) => e.tagName.toLowerCase()).catch(() => '');
  if (tag === 'textarea' || tag === 'input') {
    await composer.fill(text);
  } else {
    await page.keyboard.press('Control+A').catch(() => {});
    await page.keyboard.press('Backspace').catch(() => {});
    await page.keyboard.insertText(text);
  }
  await sleep(400);
  log('Muse AI: gửi yêu cầu tạo video…');
  const sendBtn = page.locator('button[type="submit"]:visible, button[aria-label*="send" i]:visible, button[aria-label*="submit" i]:visible, button[aria-label*="generate" i]:visible, button[aria-label*="create" i]:visible, button[aria-label*="gửi" i]:visible').last();
  if (await sendBtn.isVisible({ timeout: 2000 }).catch(() => false) && await sendBtn.isEnabled().catch(() => false)) {
    await sendBtn.click();
  } else {
    await composer.press('Enter');
  }
}

function enqueue(fn) {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
}

/**
 * Tạo 1 video thời trang qua Playwright trên https://muse.ai/.
 */
export function generateMuseVideo({
  images = [],
  prompt,
  duration = '10s',
  aspectRatio = '9:16',
  url = DEFAULT_MUSE_WEB_URL,
  outputFile,
  log = () => {},
  onResult = () => {},
  isCancelled,
}) {
  return enqueue(async () => {
    log('Muse AI: đang kết nối Chrome Muse AI…');
    const { page, ctx } = await ensureConnectedPage(url || DEFAULT_MUSE_WEB_URL);
    await sleep(800);

    const auth = await detectAuthOrChallenge(page);
    if (auth.blocked) {
      await raiseWindowViaCdp(ctx, page).catch(() => {});
      throw new Error(auth.reason);
    }

    const beforeVideos = await listPageVideos(page);
    const beforeSet = new Set(beforeVideos.map((v) => v.src));
    const beforeTextLen = await page.evaluate(() => (document.body?.innerText || '').length).catch(() => 0);

    await uploadImagesToMuse(page, images, log);
    const adaptedPrompt = adaptPromptForMuse(prompt, images.length, { duration, aspectRatio, silent: true });
    await fillAndSubmitComposer(page, adaptedPrompt, log);

    const startedAt = Date.now();
    const deadline = startedAt + 10 * 60_000;
    let lastSrc = '';
    let stableRounds = 0;

    while (Date.now() < deadline) {
      if (isCancelled?.()) throw new Error('Job đã huỷ theo yêu cầu.');
      await sleep(3000);
      if (isCancelled?.()) throw new Error('Job đã huỷ theo yêu cầu.');

      const tailText = await page.evaluate((len) => {
        const t = document.body?.innerText || '';
        return t.slice(Math.max(0, len - 50));
      }, beforeTextLen).catch(() => '');
      if (tailText && isMusePolicyRefusal(tailText)) {
        throw new Error(`Muse AI từ chối tạo video: ${tailText.trim().slice(0, 180)}`);
      }

      const curVideos = await listPageVideos(page);
      const fresh = curVideos.filter((v) => !beforeSet.has(v.src));
      const candidate = fresh.find((v) => v.type === 'video' && v.readyState >= 1) || fresh[0];
      if (!candidate) {
        const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
        if (elapsedSec % 15 < 3) log(`Muse AI: đang tạo video… (${elapsedSec}s)`);
        continue;
      }

      if (candidate.src === lastSrc) {
        stableRounds++;
      } else {
        lastSrc = candidate.src;
        stableRounds = 1;
      }
      if (stableRounds < 2) {
        log('Muse AI: phát hiện video mới, đang chờ ổn định…');
        continue;
      }

      log('Muse AI: đang tải video MP4 về…');
      await downloadVideoFromPage(page, candidate.src, outputFile);
      onResult(candidate.src, { title: 'Muse AI' });
      return {
        id: `muse-${Date.now()}`,
        outputFile,
        text: `Muse AI · ${duration} · ${aspectRatio}`,
        title: 'Muse AI',
      };
    }
    throw new Error('Quá 10 phút chưa nhận được video mới từ Muse AI.');
  });
}

/** Tải thủ công video mới nhất đang hiện trên tab Muse AI (dự phòng khi render xong nhưng tải lỗi). */
export async function downloadLatestFromMuse(outputFile, onResult = () => {}) {
  const { page } = await ensureConnectedPage(DEFAULT_MUSE_WEB_URL);
  const videos = await listPageVideos(page);
  const latest = videos.filter((v) => v.type === 'video').at(-1) || videos.at(-1);
  if (!latest) throw new Error('Không thấy video nào trên tab Muse AI đang mở.');
  await downloadVideoFromPage(page, latest.src, outputFile);
  onResult(latest.src, { title: 'Muse AI' });
  return { title: 'Muse AI', src: latest.src };
}
