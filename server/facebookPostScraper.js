// Thu thập ảnh gốc Full-HD và thông tin bài đăng Facebook (share/p/..., posts/..., permalink.php, photo...).
// Dùng profile Chrome riêng `data/fb-chrome` (CDP cổng 9336) chạy thu nhỏ dưới nền để giữ phiên đăng nhập 1 lần,
// duyệt Photo Viewer lấy trọn bộ ảnh gốc không bị cắt vuông (590x590) và không sót ảnh ẩn (+N) sau login wall.
// Nguyên tắc an toàn: KHÔNG vượt CAPTCHA / xác minh người dùng. Khi cần đăng nhập hoặc xác minh,
// mở cửa sổ Chrome Facebook trên màn hình chính để người dùng tự xử lý trực tiếp rồi thử lại.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { fetch } from 'undici';
import { DATA_DIR } from './db.js';
import { chromePath } from './flow.js';
import {
  findBrowserPidByPort,
  launchVisibleViaTaskScheduler,
  activateWindowOnInteractiveDesktop,
  recenterIfOffPrimary,
  shouldRelaunchOnDesktop,
  raiseWindowViaCdp,
} from './winDesktop.js';

export const FB_ORIGIN = 'https://www.facebook.com';
export const FB_PORT = 9336;
const PROFILE_DIR = path.join(DATA_DIR, 'fb-chrome');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ownBrowser = null;
let ownCtx = null;
let fbQueue = Promise.resolve();
let showingPromise = null;

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'");
}

function normalizeFbUrl(rawUrl) {
  let u = String(rawUrl || '').trim().replace(/[),.;]+$/, '');
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try {
    const parsed = new URL(u);
    const host = parsed.hostname.toLowerCase();
    if (!/(^|\.)(facebook\.com|fb\.com|fb\.watch)$/i.test(host)) return '';
    if (/(^|\.)(m|mbasic|web|touch|free)\.facebook\.com$/i.test(host)) {
      parsed.hostname = 'www.facebook.com';
    }
    return parsed.href;
  } catch {
    return '';
  }
}

export function extractPostKey(urlStr) {
  const s = String(urlStr || '').trim();
  if (!s) return '';
  const pfbid = s.match(/(pfbid[A-Za-z0-9]+)/);
  if (pfbid) return pfbid[1];
  try {
    const u = new URL(s);
    const story = u.searchParams.get('story_fbid');
    const id = u.searchParams.get('id');
    if (story) return id ? `story_${id}_${story}` : `story_${story}`;
    const setParam = u.searchParams.get('set') || '';
    const pcbM = setParam.match(/^(pcb\.\d+)/i);
    if (pcbM) return `pcb_${pcbM[1].slice(4)}`;
    const fbid = u.searchParams.get('fbid');
    if (fbid) return `fbid_${fbid}`;
    const shareM = u.pathname.match(/\/share\/(?:p|v|r)\/([A-Za-z0-9_-]+)/i);
    if (shareM) return `share_${shareM[1]}`;
    const postM = u.pathname.match(/\/posts\/([^/?#]+)/i);
    if (postM) return `post_${postM[1]}`;
    const permM = u.pathname.match(/\/(?:permalink|videos|photos)\/([^/?#]+)/i);
    if (permM) return `perm_${permM[1]}`;
    return '';
  } catch {
    return '';
  }
}

/**
 * Phân tích chuỗi lệnh người dùng hoặc danh sách link dán vào:
 * - "/fb nam https://www.facebook.com/share/p/..." -> { gender: 'male', urls: [...] }
 * - "/fb nữ <url1>\n<url2>" -> { gender: 'female', urls: [...] }
 * - "<url1>\n<url2>" -> { gender: defaultGender, urls: [...] }
 */
export function parseFbCommandInput(raw, defaultGender = null) {
  const text = String(raw || '').trim();
  let gender = (defaultGender === 'male' || defaultGender === 'female' || defaultGender === 'bikini') ? defaultGender : null;

  // Nhận diện token giới tính ngay sau /fb (hoặc ở đầu chuỗi)
  let rest = text.replace(/^\s*\/fb\b/i, '').trim();
  const tokens = rest.split(/\s+/).filter(Boolean);
  if (tokens.length > 0 && !/^https?:\/\//i.test(tokens[0]) && !/facebook\.com|fb\.com/i.test(tokens[0])) {
    const gNorm = tokens[0].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (/^(bikini|doboi|swimwear)$/.test(gNorm)) {
      gender = 'bikini';
      tokens.shift();
    } else if (/^(nam|male|men|man)$/.test(gNorm)) {
      gender = 'male';
      tokens.shift();
    } else if (/^(nu|female|women|woman)$/.test(gNorm)) {
      gender = 'female';
      tokens.shift();
    }
  }
  rest = tokens.join(' ');

  const rawMatches = rest.match(/https?:\/\/[^\s"'<>]+|(?:www\.|m\.|web\.)?facebook\.com\/[^\s"'<>]+/gi) || [];
  const urls = [];
  const seen = new Set();
  for (const m of rawMatches) {
    const norm = normalizeFbUrl(m);
    if (!norm) continue;
    if (seen.has(norm)) continue;
    seen.add(norm);
    urls.push(norm);
  }
  return { gender, urls, raw: text };
}

// ── Chrome riêng cho Facebook (CDP cổng 9336) ────────────────────────────────

async function isFbPortRunning() {
  if (process.env.FB_SCRAPER_BROWSER === '0') return false;
  try {
    const res = await fetch(`http://127.0.0.1:${FB_PORT}/json/version`, { signal: AbortSignal.timeout(1200) });
    return res.ok;
  } catch {
    return false;
  }
}

async function launchFbChrome({ minimized = true, url = `${FB_ORIGIN}/` } = {}) {
  const exe = chromePath();
  if (!exe) return false;
  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  const args = [
    `--remote-debugging-port=${FB_PORT}`,
    `--user-data-dir=${PROFILE_DIR}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--lang=vi-VN',
    '--window-size=1280,860',
  ];
  if (minimized) args.push('--start-minimized');
  args.push(url || `${FB_ORIGIN}/`);

  const launchedViaTask = process.platform === 'win32'
    && (await launchVisibleViaTaskScheduler(exe, args, 'WebVideoFbChrome'));
  if (!launchedViaTask) {
    const p = spawn(exe, args, { detached: true, stdio: 'ignore' });
    p.unref();
  }
  for (let i = 0; i < 30 && !(await isFbPortRunning()); i++) await sleep(400);
  if (!(await isFbPortRunning())) {
    throw new Error('Không khởi động được Chrome Facebook (cổng 9336 không phản hồi).');
  }
  return true;
}

async function shutdownFbChrome() {
  const b = ownBrowser;
  ownBrowser = null;
  ownCtx = null;
  try {
    const conn = b?.isConnected?.()
      ? b
      : (await isFbPortRunning())
        ? await chromium.connectOverCDP(`http://127.0.0.1:${FB_PORT}`).catch(() => null)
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
  for (let i = 0; i < 30 && (await isFbPortRunning()); i++) await sleep(125);
}

async function fbContext({ minimized = true, url = `${FB_ORIGIN}/` } = {}) {
  if (ownBrowser?.isConnected?.() && ownCtx) return ownCtx;
  if (!(await isFbPortRunning())) {
    const ok = await launchFbChrome({ minimized, url });
    if (!ok) return null;
  }
  ownBrowser = await chromium.connectOverCDP(`http://127.0.0.1:${FB_PORT}`);
  ownBrowser.on('disconnected', () => {
    ownBrowser = null;
    ownCtx = null;
  });
  ownCtx = ownBrowser.contexts()[0] || null;
  return ownCtx;
}

async function hasFacebookLoginCookie(ctx) {
  try {
    const cookies = await ctx.cookies('https://www.facebook.com');
    return cookies.some((c) => c.name === 'c_user' && /^\d+$/.test(String(c.value || '')));
  } catch {
    return false;
  }
}

export async function fbBrowserStatus() {
  const running = await isFbPortRunning();
  let loggedIn = false;
  let connected = false;
  if (running) {
    try {
      const ctx = await fbContext({ minimized: true });
      connected = !!ctx;
      if (ctx) loggedIn = await hasFacebookLoginCookie(ctx);
    } catch {}
  }
  return {
    running,
    connected,
    loggedIn,
    profileExists: fs.existsSync(PROFILE_DIR),
    port: FB_PORT,
  };
}

/** Mở / đưa cửa sổ Chrome Facebook ra màn hình chính để người dùng đăng nhập hoặc xác minh 1 lần. */
export async function showFbBrowser(targetUrl = `${FB_ORIGIN}/`) {
  if (showingPromise) return showingPromise;
  const openUrl = normalizeFbUrl(targetUrl) || `${FB_ORIGIN}/`;
  showingPromise = (async () => {
    try {
      const wasUp = await isFbPortRunning();
      if (!wasUp) {
        const ok = await launchFbChrome({ minimized: false, url: openUrl });
        if (!ok) return { ok: false, message: 'Không tìm thấy Chrome / Edge trên máy.' };
        const ctx = await fbContext({ minimized: false, url: openUrl });
        const page = ctx?.pages?.()?.[0];
        if (ctx && page) {
          await recenterIfOffPrimary(ctx, page);
          await page.bringToFront?.().catch(() => {});
        }
        const pid = findBrowserPidByPort(FB_PORT);
        if (pid) await activateWindowOnInteractiveDesktop(pid, 'WebVideoFbActivate').catch(() => {});
        return {
          ok: true,
          opened: true,
          url: openUrl,
          status: await fbBrowserStatus(),
          message: 'Đã mở cửa sổ Chrome Facebook trên màn hình — hãy đăng nhập tài khoản Facebook của bạn, xong quay lại bấm Nạp lại.',
        };
      }

      const ctx = await fbContext({ minimized: false, url: openUrl });
      if (!ctx) return { ok: false, message: 'Không kết nối được cửa sổ Chrome Facebook.' };
      let page = ctx.pages().find((p) => !p.isClosed()) || (await ctx.newPage());
      if (openUrl !== `${FB_ORIGIN}/` || !/facebook\.com/i.test(page.url())) {
        await page.goto(openUrl, { waitUntil: 'domcontentloaded', timeout: 20_000 }).catch(() => {});
      }
      await page.bringToFront?.().catch(() => {});

      if (process.platform === 'win32') {
        const pid = findBrowserPidByPort(FB_PORT);
        const act = pid ? await activateWindowOnInteractiveDesktop(pid, 'WebVideoFbActivate') : 'error';
        if (act === 'activated') {
          if (typeof ctx.newCDPSession === 'function') {
            let cdp = null;
            try {
              cdp = await ctx.newCDPSession(page);
              const { windowId, bounds } = await cdp.send('Browser.getWindowForTarget');
              if (bounds?.windowState === 'minimized') {
                await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
                await activateWindowOnInteractiveDesktop(pid, 'WebVideoFbActivate').catch(() => {});
              }
            } catch {
            } finally {
              await cdp?.detach?.().catch(() => {});
            }
          }
          return {
            ok: true,
            activated: true,
            url: page.url(),
            status: await fbBrowserStatus(),
            message: 'Đã đưa cửa sổ Chrome Facebook lên màn hình chính — bạn có thể đăng nhập hoặc xác minh trực tiếp.',
          };
        }
        if (shouldRelaunchOnDesktop(act)) {
          await shutdownFbChrome();
          const nctx = await fbContext({ minimized: false, url: openUrl });
          const npage = nctx?.pages?.()?.[0];
          if (nctx && npage) {
            await recenterIfOffPrimary(nctx, npage);
            await npage.bringToFront?.().catch(() => {});
          }
          const newPid = findBrowserPidByPort(FB_PORT);
          if (newPid) await activateWindowOnInteractiveDesktop(newPid, 'WebVideoFbActivate').catch(() => {});
          return {
            ok: true,
            relaunchedOnDesktop: true,
            url: npage?.url() || openUrl,
            status: await fbBrowserStatus(),
            message: 'Đã mở lại cửa sổ Chrome Facebook trên màn hình chính.',
          };
        }
      }

      await raiseWindowViaCdp(ctx, page);
      return {
        ok: true,
        url: page.url(),
        status: await fbBrowserStatus(),
        message: 'Đã mở cửa sổ Chrome Facebook.',
      };
    } catch (e) {
      return { ok: false, message: `Không mở được cửa sổ Chrome Facebook (${e.message}).` };
    }
  })().finally(() => {
    showingPromise = null;
  });
  return showingPromise;
}

/** Ngắt kết nối CDP khi tắt server — giữ nguyên profile `data/fb-chrome` để không mất phiên đăng nhập */
export async function closeFbBrowser() {
  const b = ownBrowser;
  const c = ownCtx;
  ownBrowser = null;
  ownCtx = null;
  if (b) await b.close().catch(() => {});
  else if (c) await c.close().catch(() => {});
}

// ── Tầng A: Dò nhanh SSR HTML (không cần mở Chrome) ──────────────────────────

function parseSsrHtml(html, finalUrl) {
  const ogTitle = decodeHtmlEntities(
    html.match(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i)?.[1]
    || html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:title["']/i)?.[1]
    || '',
  ).trim();
  const ogDesc = decodeHtmlEntities(
    html.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["']/i)?.[1]
    || html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:description["']/i)?.[1]
    || '',
  ).trim();

  const countMatches = [...html.matchAll(/"all_subattachments"\s*:\s*\{\s*"count"\s*:\s*(\d+)/g)].map((m) => Number(m[1]));
  const expectedCount = countMatches.length ? Math.max(...countMatches) : 0;

  const idx = html.indexOf('"all_subattachments"');
  const slice = idx >= 0 ? html.slice(idx, idx + 20_000) : '';
  const subattachmentFbids = [...new Set([...slice.matchAll(/"id"\s*:\s*"(\d{10,25})"/g)].map((m) => m[1]))]
    .filter((id) => !/^1000\d{10,12}$/.test(id)); // loại bỏ userId dạng 1000...

  const rawUris = [...html.matchAll(/"(?:uri|viewer_image|photo_image)"\s*:\s*(?:\{"uri"\s*:\s*)?"(https?:\\\/\\\/scontent[^"]+)"/gi)]
    .map((m) => {
      try {
        return JSON.parse(`"${m[1]}"`);
      } catch {
        return m[1].replace(/\\\//g, '/');
      }
    });
  const postPhotos = rawUris.filter((u) => /\/t39\.30808-6\/|\/t51\.|\/t1\./.test(u) && !/[?&]ctp=s(?:32|40|60|100)x/.test(u));
  const byFile = new Map();
  for (const u of postPhotos) {
    const fn = u.match(/\/(\d+_\d+_\d+_[no]\.[a-z]+)/i)?.[1] || u;
    const prev = byFile.get(fn);
    const score = (x) => (/[?&]ctp=/.test(x) ? 0 : 10) + (x.includes('_o.') ? 5 : 0);
    if (!prev || score(u) > score(prev)) byFile.set(fn, u);
  }
  const ssrPhotos = [...byFile.values()];
  const hasOnlyCropped = ssrPhotos.length > 0 && ssrPhotos.every((u) => /[?&]ctp=(?:s|p)\d+x\d+/i.test(u));

  return {
    finalUrl,
    postKey: extractPostKey(finalUrl),
    authorName: ogTitle,
    caption: ogDesc,
    expectedCount,
    subattachmentFbids,
    ssrPhotos,
    hasOnlyCropped,
  };
}

async function probeSsr(inputUrl) {
  const res = await fetch(inputUrl, {
    redirect: 'follow',
    headers: {
      'user-agent': UA,
      'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
      'sec-fetch-dest': 'document',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-site': 'none',
    },
    signal: AbortSignal.timeout(20_000),
  });
  const html = await res.text();
  return parseSsrHtml(html, res.url || inputUrl);
}

// ── Tầng B: Duyệt Photo Viewer qua Chrome đã đăng nhập để lấy trọn bộ Full-HD ─

function isCheckpointOrCaptcha(url, title = '', bodyText = '') {
  if (/\/checkpoint\/|\/recover\/|anti_bot|captcha/i.test(url)) return true;
  if (/security check|xác minh danh tính|tài khoản tạm thời bị khoá|confirm your identity/i.test(`${title} ${bodyText}`)) return true;
  return false;
}

function fbImageKey(u) {
  return String(u || '').match(/\/(\d+_\d+_\d+_[no]\.[a-z]+)/i)?.[1] || String(u || '').split('?')[0];
}

function extractPhotoFbid(urlStr) {
  const s = String(urlStr || '');
  return s.match(/[?&]fbid=(\d{8,25})/)?.[1]
    || s.match(/\/photos\/(?:[^/]+\/)?(\d{8,25})/)?.[1]
    || '';
}

async function scrapeWithBrowser(inputUrl, ssr, { maxPhotos = 35, allowPreviewFallback = false } = {}) {
  const ctx = await fbContext({ minimized: true });
  if (!ctx) {
    throw new Error('Không tìm thấy Google Chrome / Microsoft Edge trên máy để đọc bài viết Facebook.');
  }

  const hasCUser = await hasFacebookLoginCookie(ctx);
  if (!hasCUser) {
    const missingHidden = ssr.expectedCount > ssr.ssrPhotos.length || ssr.ssrPhotos.length === 0 || ssr.hasOnlyCropped;
    if (!allowPreviewFallback && missingHidden) {
      await showFbBrowser(ssr.finalUrl || inputUrl).catch(() => {});
      return {
        ok: false,
        needLogin: true,
        reason: 'needLogin',
        canonicalUrl: ssr.finalUrl || inputUrl,
        postKey: ssr.postKey,
        authorName: ssr.authorName,
        caption: ssr.caption,
        expectedCount: ssr.expectedCount,
        message: 'Cần đăng nhập Facebook 1 lần trong cửa sổ Chrome Facebook vừa mở để lấy đủ trọn bộ ảnh gốc Full-HD (không bị cắt vuông hoặc ẩn ảnh +N). Đăng nhập xong bạn bấm Nạp lại nhé!',
      };
    }
  }

  const page = await ctx.newPage();
  try {
    const targetUrl = ssr.finalUrl || inputUrl;
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 });
    await sleep(2200);

    const curUrl = page.url();
    const pageMeta = await page.evaluate(() => ({
      title: document.title || '',
      bodyText: (document.body?.innerText || '').slice(0, 600),
    })).catch(() => ({ title: '', bodyText: '' }));

    if (isCheckpointOrCaptcha(curUrl, pageMeta.title, pageMeta.bodyText)) {
      await showFbBrowser(curUrl).catch(() => {});
      return {
        ok: false,
        needVerification: true,
        reason: 'needVerification',
        canonicalUrl: curUrl,
        postKey: extractPostKey(curUrl),
        message: 'Facebook yêu cầu xác minh bảo mật — đã mở cửa sổ Chrome Facebook để bạn xác nhận trực tiếp, xong bấm Nạp lại nhé.',
      };
    }

    // Tuyệt đối KHÔNG bấm nút Close chung khi đã đăng nhập — Facebook mở bài /posts/pfbid... dạng [role="dialog"],
    // bấm Close sẽ đóng mất bài viết và đẩy URL về trang chủ. Chỉ đóng nếu chưa đăng nhập và đúng là hộp thoại login nổi.
    if (!hasCUser) {
      const loginDialog = page.locator('[role="dialog"]').filter({ has: page.locator('input[name="email"], input[name="pass"]') }).first();
      if (await loginDialog.isVisible().catch(() => false)) {
        await loginDialog.locator('[aria-label="Close"], [aria-label="Đóng"]').first().click({ timeout: 1200 }).catch(() => {});
        await sleep(300);
      }
    }

    // Đọc metadata + danh sách link photo kèm ?set=pcb... của ĐÚNG bài viết đang mở
    const postDom = await page.evaluate((knownFbids) => {
      const knownSet = new Set((knownFbids || []).map((x) => String(x)));
      const dialogs = [...document.querySelectorAll('[role="dialog"]')].filter((d) => !d.querySelector('input[name="email"], input[name="pass"]'));
      const postDialog = dialogs.find((d) => d.querySelector('a[href*="/photo"], [data-ad-preview="message"], [data-ad-comet-preview="message"]')) || null;
      const mainArticle = document.querySelector('[role="main"] [role="article"]') || document.querySelector('[role="article"]') || document.querySelector('[role="main"]') || document.body;

      const allAnchors = [];
      const seenHref = new Set();
      for (const a of document.querySelectorAll('a[href*="/photo"], a[href*="fbid="]')) {
        if (a.closest('[aria-label*="Comment"], [aria-label*="Bình luận"]')) continue;
        const href = a.href || '';
        if (!/\/photo\/?\?fbid=\d+|\/photos\/.*\/\d+|photo\.php\?fbid=\d+/i.test(href)) continue;
        if (seenHref.has(href)) continue;
        seenHref.add(href);
        const fbid = href.match(/[?&]fbid=(\d+)/)?.[1] || href.match(/\/photos\/[^/]+\/(\d+)/)?.[1] || '';
        const set = href.match(/[?&]set=([^&#]+)/i)?.[1] || '';
        allAnchors.push({
          href,
          fbid,
          set,
          text: (a.innerText || '').trim(),
          inDialog: postDialog ? postDialog.contains(a) : !!a.closest('[role="dialog"]'),
          inMainArticle: mainArticle ? mainArticle.contains(a) : false,
        });
      }

      // Ưu tiên 1: link khớp fbid từ SSR all_subattachments (kèm đúng &set=pcb.<id>)
      let picked = allAnchors.filter((x) => x.fbid && knownSet.has(x.fbid));
      // Nếu thấy set=pcb... từ link khớp SSR thì gom mọi link cùng set=pcb... đó
      const pcbAnchor = picked.find((x) => /^(?:pcb|gm|oa)\./i.test(x.set)) || (postDialog && allAnchors.find((x) => x.inDialog && /^(?:pcb|gm|oa)\./i.test(x.set)));
      if (pcbAnchor?.set) {
        const sameSet = allAnchors.filter((x) => x.set === pcbAnchor.set);
        if (sameSet.length) picked = sameSet;
      } else if (!picked.length) {
        // Ưu tiên 2: link bên trong dialog của chính bài viết
        picked = allAnchors.filter((x) => x.inDialog);
      }
      if (!picked.length) {
        // Ưu tiên 3: bài viết đầu tiên trong main
        picked = allAnchors.filter((x) => x.inMainArticle);
      }

      let plusHidden = 0;
      for (const x of picked) {
        const m = String(x.text || '').match(/^\+(\d+)$/);
        if (m) plusHidden = Math.max(plusHidden, Number(m[1]) || 0);
      }
      const domExpectedCount = picked.length > 0 ? picked.length + plusHidden : 0;

      const scope = postDialog || mainArticle;
      const msgEl = scope.querySelector('[data-ad-preview="message"], [data-ad-comet-preview="message"]');
      const caption = (msgEl?.innerText || '').trim();
      const authorEl = scope.querySelector('h2 a, h3 a, strong a');
      const authorName = (authorEl?.innerText || '').trim();
      const inlineImgs = [...scope.querySelectorAll('img[src*="scontent"]')]
        .filter((im) => !im.closest('[aria-label*="Comment"], [aria-label*="Bình luận"]'))
        .filter((im) => (im.naturalWidth || 0) >= 350 && !/\/t39\.30808-1\//.test(im.src))
        .map((im) => ({ src: im.src, width: im.naturalWidth, height: im.naturalHeight }));
      return {
        viewerLinks: picked.map((x) => x.href),
        domExpectedCount,
        caption,
        authorName,
        inlineImgs,
      };
    }, ssr.subattachmentFbids || []).catch(() => ({ viewerLinks: [], domExpectedCount: 0, caption: '', authorName: '', inlineImgs: [] }));

    const pcbSetFromDom = postDom.viewerLinks[0]?.match(/[?&]set=(pcb\.\d+|gm\.\d+|oa\.\d+)/i)?.[1] || '';
    const liveUrl = page.url();
    const canonicalUrl = [liveUrl, ssr.finalUrl, inputUrl].find((u) => !!extractPostKey(u)) || ssr.finalUrl || inputUrl;
    const postKey = extractPostKey(ssr.finalUrl)
      || extractPostKey(liveUrl)
      || (pcbSetFromDom ? `pcb_${pcbSetFromDom.slice(4)}` : '')
      || extractPostKey(inputUrl)
      || `url_${Buffer.from(inputUrl).toString('base64url').slice(0, 24)}`;
    const authorName = postDom.authorName || ssr.authorName || '';
    const caption = postDom.caption || ssr.caption || '';

    const firstViewerUrl = postDom.viewerLinks[0]
      || (ssr.subattachmentFbids[0]
        ? `https://www.facebook.com/photo/?fbid=${ssr.subattachmentFbids[0]}${pcbSetFromDom ? `&set=${pcbSetFromDom}` : ''}`
        : null);

    const expectedTotal = Math.max(ssr.expectedCount || 0, postDom.domExpectedCount || 0, postDom.viewerLinks.length || 0);
    const collected = [];
    const seenFbids = new Set();
    const seenFileKeys = new Set();

    const readViewerSpotlight = () =>
      page.evaluate(() => {
        const vc = document.querySelector('img[data-visualcompletion="media-vc-image"]');
        const list = vc
          ? [vc]
          : [...document.querySelectorAll('img[src*="scontent"]')].filter((im) => (im.naturalWidth || 0) >= 350 && !/\/t39\.30808-1\//.test(im.src));
        list.sort((a, b) => (b.naturalWidth * b.naturalHeight) - (a.naturalWidth * a.naturalHeight));
        const best = list[0];
        if (!best || !best.src || (best.naturalWidth || 0) < 250) return null;
        return { src: best.src, width: best.naturalWidth || 0, height: best.naturalHeight || 0 };
      }).catch(() => null);

    let lockedSet = firstViewerUrl?.match(/[?&]set=([^&#]+)/i)?.[1] || pcbSetFromDom || '';
    const allowMultiTraverse = /^(?:pcb|gm|oa)\./i.test(lockedSet)
      || postDom.viewerLinks.length > 1
      || expectedTotal > 1;

    async function traverseViewerFrom(startUrl) {
      if (!startUrl) return;
      await page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 22_000 }).catch(() => {});
      // Đợi React hydrate ảnh spotlight + nút điều hướng trước khi duyệt
      const initDeadline = Date.now() + 2800;
      while (Date.now() < initDeadline) {
        const hasNextBtn = await page.locator('[aria-label="Next photo"], [aria-label="Ảnh tiếp theo"], [aria-label="Next"]').first().isVisible().catch(() => false);
        const s0 = await readViewerSpotlight();
        if (s0 && (!allowMultiTraverse || hasNextBtn)) break;
        await sleep(250);
      }
      await sleep(750);

      for (let step = 0; step < maxPhotos && collected.length < maxPhotos; step++) {
        const nowUrl = page.url();
        const nowSet = nowUrl.match(/[?&]set=([^&#]+)/i)?.[1] || '';
        // Khoá cứng ranh giới album set=pcb...: sang set khác thì dừng ngay trước khi ghi ảnh!
        if (collected.length > 0 && lockedSet && nowSet && nowSet !== lockedSet) {
          break;
        }
        if (!lockedSet && step === 0 && /^(?:pcb|gm|oa)\./i.test(nowSet)) {
          lockedSet = nowSet;
        }

        const realFbid = extractPhotoFbid(nowUrl);
        if (collected.length > 0 && realFbid && seenFbids.has(realFbid)) {
          break; // đã quay vòng về fbid cũ của chính album này
        }

        // Chờ ĐÚNG ảnh của fbid hiện tại tải xong — KHÔNG lấy nhầm ảnh cũ khi fbid vừa chuyển sang ảnh ẩn (+N)
        let shot = null;
        const shotDeadline = Date.now() + 8000;
        while (Date.now() < shotDeadline) {
          const cand = await readViewerSpotlight();
          if (cand && (!seenFileKeys.has(fbImageKey(cand.src)) || collected.length === 0)) {
            shot = cand;
            break;
          }
          await sleep(280);
        }
        if (!shot) break;

        const fileKey = fbImageKey(shot.src);
        if (seenFileKeys.has(fileKey)) break;
        if (realFbid) seenFbids.add(realFbid);
        seenFileKeys.add(fileKey);
        collected.push({
          fbid: realFbid || `step_${collected.length + 1}`,
          url: shot.src,
          width: shot.width,
          height: shot.height,
        });

        if (!allowMultiTraverse) break; // bài đơn không có set=pcb -> chỉ lấy đúng 1 ảnh
        if (expectedTotal > 0 && collected.length >= expectedTotal) break;
        if (collected.length >= maxPhotos) break;

        const clickNextOnce = async () => {
          const nextBtn = page.locator('[aria-label="Next photo"], [aria-label="Ảnh tiếp theo"], [aria-label="Next"]').first();
          if (await nextBtn.isVisible().catch(() => false)) {
            await nextBtn.click({ timeout: 2500 }).catch(async () => {
              await page.keyboard.press('ArrowRight').catch(() => {});
            });
          } else {
            await page.keyboard.press('ArrowRight').catch(() => {});
          }
        };

        await clickNextOnce();

        let moved = false;
        let retried = false;
        let wrappedToSeenFbid = false;
        const moveDeadline = Date.now() + 7500;
        const moveStart = Date.now();
        while (Date.now() < moveDeadline) {
          await sleep(250);
          const u2 = page.url();
          const s2 = await readViewerSpotlight();
          const f2 = extractPhotoFbid(u2);
          const srcChanged = Boolean(s2?.src && fbImageKey(s2.src) !== fileKey);

          if (u2 !== nowUrl && f2 && seenFbids.has(f2)) {
            wrappedToSeenFbid = true;
            break;
          }
          if ((u2 !== nowUrl && srcChanged) || (u2 === nowUrl && srcChanged)) {
            moved = true;
            await sleep(200);
            break;
          }
          if (!retried && u2 === nowUrl && !srcChanged && (Date.now() - moveStart) >= 2000) {
            retried = true;
            await clickNextOnce();
          }
        }
        if (wrappedToSeenFbid || !moved) break;
      }
    }

    if (firstViewerUrl && hasCUser) {
      await traverseViewerFrom(firstViewerUrl);
    }

    // Dự phòng 1: nếu chưa đủ expectedTotal (thường do dừng ở ảnh #4/+N), mở trực tiếp các link còn lại và duyệt tiếp từ ô +N (#4)
    if (collected.length < expectedTotal && hasCUser && postDom.viewerLinks.length > 1) {
      for (const vu of postDom.viewerLinks) {
        if (collected.length >= maxPhotos || (expectedTotal > 0 && collected.length >= expectedTotal)) break;
        const vSet = vu.match(/[?&]set=([^&#]+)/i)?.[1] || '';
        if (lockedSet && vSet && vSet !== lockedSet) continue;
        const vFbid = extractPhotoFbid(vu);
        if (vFbid && seenFbids.has(vFbid)) continue;
        await page.goto(vu, { waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => {});
        await sleep(1200);
        const shot = await readViewerSpotlight();
        if (shot && !seenFileKeys.has(fbImageKey(shot.src))) {
          if (vFbid) seenFbids.add(vFbid);
          seenFileKeys.add(fbImageKey(shot.src));
          collected.push({ fbid: vFbid || `p_${collected.length + 1}`, url: shot.src, width: shot.width, height: shot.height });
        }
      }
      if (allowMultiTraverse && collected.length < expectedTotal && collected.length < maxPhotos) {
        const lastTileUrl = postDom.viewerLinks[postDom.viewerLinks.length - 1];
        if (lastTileUrl) await traverseViewerFrom(lastTileUrl);
      }
    }

    // Dự phòng 2: ảnh trên bài viết DOM hoặc SSR
    if (collected.length === 0) {
      const fallbackUrls = postDom.inlineImgs.length ? postDom.inlineImgs.map((x) => ({ url: x.src, width: x.width, height: x.height })) : ssr.ssrPhotos.map((u) => ({ url: u, width: 0, height: 0 }));
      for (const it of fallbackUrls) {
        const fk = fbImageKey(it.url);
        if (seenFileKeys.has(fk)) continue;
        seenFileKeys.add(fk);
        collected.push({ fbid: `img_${collected.length + 1}`, url: it.url, width: it.width || 0, height: it.height || 0 });
      }
    }

    if (collected.length === 0) {
      return {
        ok: false,
        reason: 'noPhotos',
        canonicalUrl,
        postKey,
        authorName,
        caption,
        message: 'Không tìm thấy ảnh nào trong bài viết Facebook này (link có thể là bài chỉ có chữ, video reels hoặc ở chế độ riêng tư).',
      };
    }

    return {
      ok: true,
      postKey,
      canonicalUrl,
      authorName,
      caption,
      expectedCount: Math.max(ssr.expectedCount || 0, expectedTotal || 0, collected.length),
      isPreview: !hasCUser,
      photos: collected,
    };
  } finally {
    await page.close().catch(() => {});
  }
}

async function downloadImageFile(urlStr, destPath) {
  const res = await fetch(urlStr, {
    headers: {
      'user-agent': UA,
      'accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      'referer': `${FB_ORIGIN}/`,
    },
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} khi tải ảnh Facebook`);
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  let ext = '.jpg';
  if (ct.includes('png')) ext = '.png';
  else if (ct.includes('webp')) ext = '.webp';
  const finalPath = destPath.replace(/\.[a-z0-9]+$/i, '') + ext;
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(finalPath, buf);
  return finalPath;
}

export async function withFbBrowserContext(fn, { minimized = true, url = `${FB_ORIGIN}/` } = {}) {
  const runTask = async () => {
    const ctx = await fbContext({ minimized, url });
    if (!ctx) return { ok: false, reason: 'noBrowser', message: 'Không tìm thấy Chrome / Edge trên máy để mở Facebook.' };
    const loggedIn = await hasFacebookLoginCookie(ctx);
    return fn({ ctx, loggedIn });
  };
  const job = fbQueue.then(runTask, runTask);
  fbQueue = job.then(() => {}, () => {});
  return job;
}

/**
 * Thu thập trọn bộ ảnh gốc + metadata của 1 bài post Facebook và tải về thư mục `destDir`.
 */
export async function scrapeFacebookPost(inputUrl, { destDir, maxPhotos = 35, allowPreviewFallback = false } = {}) {
  const url = normalizeFbUrl(inputUrl);
  if (!url) {
    return { ok: false, reason: 'invalidUrl', message: `Link Facebook không hợp lệ: ${inputUrl}` };
  }

  let ssr = { finalUrl: url, postKey: extractPostKey(url), authorName: '', caption: '', expectedCount: 0, subattachmentFbids: [], ssrPhotos: [], hasOnlyCropped: false };
  try {
    ssr = await probeSsr(url);
  } catch (e) {
    console.warn('[FB Scraper] Lỗi SSR probe:', e.message);
  }

  const runTask = () => scrapeWithBrowser(url, ssr, { maxPhotos, allowPreviewFallback });
  const job = fbQueue.then(runTask, runTask);
  fbQueue = job.then(() => {}, () => {});
  const scraped = await job;
  if (!scraped.ok) return scraped;

  if (!destDir) throw new Error('Thiếu thư mục lưu ảnh concept Facebook');
  fs.mkdirSync(destDir, { recursive: true });

  const downloaded = [];
  const seenMd5 = new Set();
  for (let i = 0; i < scraped.photos.length; i++) {
    const p = scraped.photos[i];
    const nextIdx = downloaded.length + 1;
    const baseTarget = path.join(destDir, `${String(nextIdx).padStart(2, '0')}.jpg`);
    try {
      const savedPath = await downloadImageFile(p.url, baseTarget);
      const md5 = crypto.createHash('md5').update(fs.readFileSync(savedPath)).digest('hex');
      if (seenMd5.has(md5)) {
        fs.rmSync(savedPath, { force: true });
        continue;
      }
      seenMd5.add(md5);
      downloaded.push({
        index: nextIdx,
        fbid: p.fbid || null,
        rawPath: savedPath,
        width: p.width || 0,
        height: p.height || 0,
        sourceUrl: p.url,
      });
    } catch (e) {
      console.warn(`[FB Scraper] Bỏ qua ảnh #${i + 1} do lỗi tải:`, e.message);
    }
  }

  if (!downloaded.length) {
    return { ok: false, reason: 'downloadFailed', message: 'Không tải được file ảnh nào từ bài viết Facebook này.' };
  }

  return {
    ok: true,
    postKey: scraped.postKey || ssr.postKey,
    sourceUrl: url,
    canonicalUrl: scraped.canonicalUrl || ssr.finalUrl || url,
    authorName: scraped.authorName || ssr.authorName || '',
    caption: scraped.caption || ssr.caption || '',
    expectedCount: scraped.expectedCount || downloaded.length,
    isPreview: !!scraped.isPreview,
    photos: downloaded,
  };
}
