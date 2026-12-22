// Tự động hoá ChatGPT Web (https://chatgpt.com/) bằng Playwright trên Chrome profile riêng (data/chatgpt-chrome, CDP port 9337).
// KHÔNG dùng --headless=new (dùng --start-minimized khi chạy nền) để hạn chế kích hoạt Cloudflare Turnstile.
// KHÔNG bao giờ tự vượt CAPTCHA / Turnstile / màn hình đăng nhập: khi gặp xác minh hoặc chưa đăng nhập,
// tự động bung cửa sổ Chrome thật lên màn hình để người dùng tự xử lý rồi chạy lại.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { DATA_DIR } from './db.js';
import { chromePath } from './flow.js';
import { collectJsonCandidates, hasParseableJsonObject, setWindowState } from './geminiWeb.js';

export const DEFAULT_CHATGPT_WEB_URL = 'https://chatgpt.com/';
const CHATGPT_PORT = 9337;
const PROFILE_DIR = path.join(DATA_DIR, 'chatgpt-chrome');

const LOGIN_URL_RE = /auth\.openai\.com|auth0\.openai\.com|\/auth\/login/i;
const CLOUDFLARE_RE = /just a moment|checking your browser|verify you are human|cf-turnstile|challenges\.cloudflare\.com/i;
const REFUSAL_RE = /\b(i (?:can'?t|cannot|am unable to|won'?t) (?:generate|create|produce|make|edit) (?:this|that|the) image|violates? (?:our )?(?:content )?polic(?:y|ies)|content polic(?:y|ies)|against (?:our )?(?:usage|content) polic|safety (?:filter|guidelines|system)|doesn'?t follow our content policies)\b|không thể tạo (?:hình )?ảnh|vi phạm chính sách/i;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ownBrowser = null;
let ownPage = null;
let ownMode = null; // null | 'minimized' | 'visible'
let queue = Promise.resolve();

async function portVersion() {
  try {
    const res = await fetch(`http://127.0.0.1:${CHATGPT_PORT}/json/version`, { signal: AbortSignal.timeout(1200) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function isChatgptPortRunning() {
  return !!(await portVersion());
}

/** Trạng thái hiện tại của Chrome ChatGPT Web để hiển thị trên giao diện (hàm đồng bộ). */
export function chatgptWebStatus() {
  let pageUrl = null;
  try {
    if (ownPage && !ownPage.isClosed()) pageUrl = ownPage.url();
  } catch {}
  return {
    browserOpen: !!(ownBrowser?.isConnected?.()),
    visible: ownMode === 'visible',
    profileExists: fs.existsSync(PROFILE_DIR),
    port: CHATGPT_PORT,
    url: pageUrl,
  };
}

export function isChatgptPolicyRefusal(text) {
  return REFUSAL_RE.test(String(text || ''));
}

export function isChatgptLoginOrChallengeError(err) {
  return /Chưa đăng nhập ChatGPT|Cloudflare|xác minh|Log in/i.test(String(err?.message || err || ''));
}

const escapeXml = (s) =>
  String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Trên Windows, chạy qua Task Scheduler (InteractiveToken) để cửa sổ Chrome hiện rõ trên Desktop thật (WinSta0\Default).
function launchVisibleViaTaskScheduler(exe, args) {
  if (process.platform !== 'win32') return false;
  const taskName = 'WebVideoChatGptChrome';
  const xmlPath = path.join(os.tmpdir(), `wv-chatgpt-task-${process.pid}.xml`);
  const argLine = args.map((a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '')}"` : a)).join(' ');
  const xml = `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <Principals>
    <Principal id="Author">
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowStartOnDemand>true</AllowStartOnDemand>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${escapeXml(exe)}</Command>
      <Arguments>${escapeXml(argLine)}</Arguments>
    </Exec>
  </Actions>
</Task>`;
  try {
    fs.writeFileSync(xmlPath, Buffer.from(`\uFEFF${xml}`, 'utf16le'));
    execFileSync('schtasks', ['/create', '/tn', taskName, '/xml', xmlPath, '/f'], { stdio: 'ignore', windowsHide: true });
    execFileSync('schtasks', ['/run', '/tn', taskName], { stdio: 'ignore', windowsHide: true });
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(xmlPath, { force: true });
    try { execFileSync('schtasks', ['/delete', '/tn', taskName, '/f'], { stdio: 'ignore', windowsHide: true }); } catch {}
  }
}

/** Đóng hoàn toàn Chrome ChatGPT Web và chờ giải phóng port/lock hồ sơ data/chatgpt-chrome. */
export async function closeChatgptBrowser() {
  const b = ownBrowser;
  ownBrowser = null;
  ownPage = null;
  ownMode = null;
  try {
    const conn = b?.isConnected?.()
      ? b
      : (await isChatgptPortRunning())
        ? await chromium.connectOverCDP(`http://127.0.0.1:${CHATGPT_PORT}`).catch(() => null)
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
  for (let i = 0; i < 40 && (await isChatgptPortRunning()); i++) await sleep(100);
}

async function launchChatgptChrome({ visible = false, url = DEFAULT_CHATGPT_WEB_URL } = {}) {
  const exe = chromePath();
  if (!exe) throw new Error('Không tìm thấy Google Chrome hoặc Microsoft Edge trên máy.');
  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  const target = String(url || '').trim() || DEFAULT_CHATGPT_WEB_URL;
  const args = [
    `--remote-debugging-port=${CHATGPT_PORT}`,
    `--user-data-dir=${PROFILE_DIR}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1280,860',
  ];
  if (visible) {
    args.push(target);
  } else {
    // Tuyệt đối không dùng --headless=new với ChatGPT để tránh kích hoạt Cloudflare Turnstile.
    args.push('--start-minimized', target);
  }
  const launchedViaTask = launchVisibleViaTaskScheduler(exe, args);
  if (!launchedViaTask) {
    const p = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false });
    p.unref();
  }
  for (let i = 0; i < 30 && !(await isChatgptPortRunning()); i++) await sleep(500);
  if (!(await isChatgptPortRunning())) throw new Error('Không khởi động được Chrome ChatGPT.');
  ownMode = visible ? 'visible' : 'minimized';
}

async function connectChatgptBrowser({ visible = false, url = DEFAULT_CHATGPT_WEB_URL } = {}) {
  if (!(await isChatgptPortRunning())) {
    await launchChatgptChrome({ visible, url });
  }
  if (!ownBrowser?.isConnected?.()) {
    ownBrowser = await chromium.connectOverCDP(`http://127.0.0.1:${CHATGPT_PORT}`);
    ownBrowser.on('disconnected', () => {
      ownBrowser = null;
      ownPage = null;
      ownMode = null;
    });
  }
  const ctx = ownBrowser.contexts()[0];
  if (!ctx) throw new Error('Không kết nối được context của Chrome ChatGPT.');
  if (visible) ownMode = 'visible';
  return { browser: ownBrowser, ctx };
}

async function chatgptPage(ctx) {
  const pages = ctx.pages();
  let page = ownPage && !ownPage.isClosed() && pages.includes(ownPage)
    ? ownPage
    : pages.find((p) => !p.isClosed() && /chatgpt\.com|openai\.com/i.test(p.url() || '')) || pages.find((p) => !p.isClosed()) || null;
  if (!page) page = await ctx.newPage();
  ownPage = page;
  return page;
}

/** Mở cửa sổ Chrome ChatGPT hiện rõ lên màn hình để người dùng đăng nhập lần đầu hoặc vượt xác minh Cloudflare. */
export async function showChatgptWindow(url = DEFAULT_CHATGPT_WEB_URL) {
  const target = String(url || '').trim() || DEFAULT_CHATGPT_WEB_URL;
  const { ctx } = await connectChatgptBrowser({ visible: true, url: target });
  const page = await chatgptPage(ctx);
  if (!/chatgpt\.com|openai\.com/i.test(page.url() || '')) {
    await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {});
  }
  await setWindowState(ctx, page, 'normal');
  await page.bringToFront?.().catch(() => {});
  return chatgptWebStatus();
}

const PROMPT_SELECTORS = [
  '#prompt-textarea',
  'div.ProseMirror[contenteditable="true"]',
  '[role="textbox"][contenteditable="true"]',
  'textarea[placeholder*="Ask" i]',
  'textarea[placeholder*="Hỏi" i]',
  'textarea[placeholder*="Message" i]',
  'textarea',
].join(', ');

const SEND_SELECTORS = [
  '[data-testid="send-button"]',
  'button[aria-label*="Send prompt" i]',
  'button[aria-label*="Send message" i]',
  'button[aria-label*="Send" i]',
  'button[aria-label*="Gửi" i]',
  'button[type="submit"]',
].join(', ');

const STOP_SELECTORS = [
  '[data-testid="stop-button"]',
  'button[aria-label*="Stop streaming" i]',
  'button[aria-label*="Stop generating" i]',
  'button[aria-label*="Stop" i]',
  'button[aria-label*="Dừng" i]',
].join(', ');

const ASSISTANT_MSG_SEL = '[data-message-author-role="assistant"], article[data-testid^="conversation-turn-"]:has([data-message-author-role="assistant"]), .assistant-message';

const MODEL_SWITCHER_SELECTORS = [
  '[data-testid="model-switcher-dropdown-button"]',
  'button[aria-label*="Model selector" i]',
  'button[aria-label*="Chọn mô hình" i]',
  'header button:has-text("ChatGPT")',
  'header button:has-text("GPT")',
  'header button:has-text("Astra")',
];

async function findVisible(page, selectors, timeout = 4000) {
  const list = Array.isArray(selectors) ? selectors : [selectors];
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    for (const sel of list) {
      const loc = page.locator(sel);
      const count = await loc.count().catch(() => 0);
      for (let i = 0; i < count; i++) {
        const el = loc.nth(i);
        if (await el.isVisible().catch(() => false)) return el;
      }
    }
    await sleep(200);
  }
  return null;
}

async function detectLoginOrChallenge(page) {
  const url = page.url() || '';
  if (LOGIN_URL_RE.test(url)) {
    return 'Chưa đăng nhập ChatGPT — cửa sổ Chrome ChatGPT vừa được mở lên, hãy đăng nhập tài khoản xong bấm chạy lại.';
  }
  const snap = await page.evaluate(() => {
    const title = document.title || '';
    const bodyText = (document.body?.innerText || '').slice(0, 2000);
    const hasTurnstile = !!document.querySelector('iframe[src*="challenges.cloudflare.com"], .cf-turnstile, #challenge-form');
    const loginBtn = [...document.querySelectorAll('button, a')].some((el) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      const t = (el.textContent || '').trim();
      const testId = el.getAttribute('data-testid') || '';
      return testId === 'login-button' || /^(log in|sign in|đăng nhập)$/i.test(t);
    });
    const hasEditor = !!document.querySelector('#prompt-textarea, div.ProseMirror[contenteditable="true"], textarea');
    return { title, bodyText, hasTurnstile, loginBtn, hasEditor };
  }).catch(() => ({ title: '', bodyText: '', hasTurnstile: false, loginBtn: false, hasEditor: false }));

  if (snap.hasTurnstile || CLOUDFLARE_RE.test(snap.title) || CLOUDFLARE_RE.test(snap.bodyText)) {
    return 'ChatGPT yêu cầu xác minh Cloudflare — cửa sổ Chrome ChatGPT vừa được mở lên, vui lòng hoàn tất bước xác minh thủ công rồi bấm chạy lại.';
  }
  if (!snap.hasEditor && snap.loginBtn) {
    return 'Chưa đăng nhập ChatGPT — cửa sổ Chrome ChatGPT vừa được mở lên, hãy đăng nhập tài khoản xong bấm chạy lại.';
  }
  return null;
}

async function ensureReadyAndLoggedIn(page) {
  const firstCheck = await detectLoginOrChallenge(page);
  if (firstCheck) throw new Error(firstCheck);

  const editor = await findVisible(page, PROMPT_SELECTORS, 15_000);
  if (!editor) {
    const secondCheck = await detectLoginOrChallenge(page);
    if (secondCheck) throw new Error(secondCheck);
    throw new Error('Chưa đăng nhập ChatGPT hoặc không tìm thấy ô nhập prompt — hãy bấm "Mở Chrome ChatGPT" để kiểm tra.');
  }
  // Kiểm tra nút Log in hiển thị bên cạnh composer (chế độ khách không tạo ảnh / không dùng 6.3 Astra)
  const guestMode = await page.evaluate(() => {
    return [...document.querySelectorAll('[data-testid="login-button"], button[data-testid="mobile-login-button"]')].some((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
  }).catch(() => false);
  if (guestMode) {
    throw new Error('Chưa đăng nhập ChatGPT (đang ở chế độ khách) — cửa sổ Chrome ChatGPT vừa được mở lên, hãy đăng nhập tài khoản để dùng model 6.3 Astra & tạo ảnh.');
  }
  return editor;
}

function normalizeEffortTokens(level) {
  const s = String(level || 'Medium').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  if (s === 'low' || s === 'thap' || s === 'nhanh') return ['low', 'thấp', 'thap', 'fast'];
  if (s === 'high' || s === 'cao' || s === 'chuyen sau') return ['high', 'cao', 'deep'];
  return ['medium', 'trung bình', 'trung binh', 'standard', 'balanced'];
}

async function selectChatgptModelAndEffort(page, modelName = '6.3 Astra', thinkingLevel = 'Medium', onProgress = () => {}) {
  const wantModel = String(modelName || '').trim();
  const wantEffort = String(thinkingLevel || 'Medium').trim();
  const effortTokens = normalizeEffortTokens(wantEffort);

  const switcher = await findVisible(page, MODEL_SWITCHER_SELECTORS, 3500);
  if (!switcher) return { selectedModel: wantModel || 'default', selectedEffort: wantEffort };

  const curText = ((await switcher.innerText().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
  onProgress?.(`Đang kiểm tra model ChatGPT (mục tiêu: ${wantModel} · ${wantEffort})…`);

  // Nếu switcher đã khớp sẵn model + effort -> khỏi cần bấm lại
  const modelKey = wantModel.toLowerCase();
  const curLower = curText.toLowerCase();
  const hasModelAlready = !modelKey || curLower.includes(modelKey) || (modelKey.includes('astra') && curLower.includes('astra'));
  const hasEffortAlready = effortTokens.some((tok) => curLower.includes(tok));
  if (hasModelAlready && hasEffortAlready) {
    return { selectedModel: curText, selectedEffort: wantEffort };
  }

  await switcher.click({ timeout: 3000 }).catch(() => {});
  await sleep(450);

  let selectedModel = curText || wantModel;
  // Chọn dòng model phù hợp trong dropdown/popover
  const clickedModel = await page.evaluate(({ want, effortToks }) => {
    const isVis = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const items = [...document.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="option"], [data-testid^="model-switcher-"], button, li')].filter(isVis);
    const wantLow = (want || '').toLowerCase();
    const parts = wantLow.split(/\s+/).filter(Boolean);

    // Ưu tiên item khớp cả tên model lẫn mức effort (vd. "6.3 Astra Medium")
    let best = items.find((el) => {
      const t = (el.innerText || el.textContent || '').trim().toLowerCase();
      return t.length > 0 && t.length < 120 && parts.every((p) => t.includes(p)) && effortToks.some((e) => t.includes(e));
    });
    // Tiếp theo khớp đủ token tên model (vd. "6.3 Astra")
    if (!best && parts.length) {
      best = items.find((el) => {
        const t = (el.innerText || el.textContent || '').trim().toLowerCase();
        return t.length > 0 && t.length < 120 && parts.every((p) => t.includes(p));
      });
    }
    // Tiếp theo khớp từ khoá chính (vd. "astra")
    if (!best && wantLow.includes('astra')) {
      best = items.find((el) => {
        const t = (el.innerText || el.textContent || '').trim().toLowerCase();
        return t.length > 0 && t.length < 120 && t.includes('astra');
      });
    }
    if (best) {
      best.click();
      return (best.innerText || best.textContent || '').replace(/\s+/g, ' ').trim();
    }
    return null;
  }, { want: wantModel, effortToks: effortTokens }).catch(() => null);

  if (clickedModel) {
    selectedModel = clickedModel;
    await sleep(400);
  }

  // Nếu có nút/mục chọn mức Effort (Low / Medium / High) tách riêng -> bấm chọn luôn
  const clickedEffort = await page.evaluate((effortToks) => {
    const isVis = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const menuItems = [...document.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="option"], [role="tab"], [data-testid*="effort" i], [data-testid*="thinking" i], button')].filter(isVis);
    const match = menuItems.find((el) => {
      const t = (el.innerText || el.textContent || '').trim().toLowerCase();
      return t.length > 0 && t.length <= 40 && effortToks.some((tok) => t === tok || t.startsWith(tok + ' '));
    });
    if (match) {
      match.click();
      return (match.innerText || match.textContent || '').replace(/\s+/g, ' ').trim();
    }
    return null;
  }, effortTokens).catch(() => null);

  // Đóng dropdown nếu vẫn đang mở
  await page.keyboard.press('Escape').catch(() => {});
  await sleep(250);

  return { selectedModel: selectedModel || wantModel, selectedEffort: clickedEffort || wantEffort };
}

async function uploadFilesToChatgpt(page, filePaths, onProgress = () => {}) {
  const files = (Array.isArray(filePaths) ? filePaths : [filePaths])
    .map((p) => String(p || '').trim())
    .filter((p) => p && fs.existsSync(p));
  if (!files.length) return;

  onProgress?.(`Đang tải ${files.length} ảnh lên ChatGPT…`);

  // Tìm input[type="file"] có sẵn (nhận ảnh)
  let fileInput = page.locator('input[type="file"]').first();
  if ((await fileInput.count().catch(() => 0)) === 0) {
    // Bấm nút + / Attach để ChatGPT gắn input[type="file"] vào DOM
    const attachBtn = await findVisible(page, [
      '[data-testid="composer-plus-btn"]',
      'button[aria-label*="Attach" i]',
      'button[aria-label*="Upload" i]',
      'button[aria-label*="Đính kèm" i]',
      'button[aria-label*="Add photos" i]',
    ], 3000);
    if (attachBtn) {
      await attachBtn.click().catch(() => {});
      await sleep(400);
    }
    fileInput = page.locator('input[type="file"]').first();
  }
  if ((await fileInput.count().catch(() => 0)) === 0) {
    throw new Error('Không tìm thấy nút đính kèm ảnh trên ChatGPT Web.');
  }

  await fileInput.setInputFiles(files);
  // Chờ ảnh thumbnail hiện ra & hết trạng thái upload spinner
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    const busy = await page.evaluate(() => {
      const spinners = [...document.querySelectorAll('[role="progressbar"], .animate-spin')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      return spinners.length > 0;
    }).catch(() => false);
    if (!busy) break;
    await sleep(400);
  }
  await sleep(600);
}

async function fillPromptAndSubmit(page, editor, prompt, onProgress = () => {}, submitMsg = 'Đang gửi prompt cho ChatGPT…', { autoSubmit = true } = {}) {
  onProgress?.(submitMsg);
  await editor.click({ timeout: 3000 }).catch(() => {});
  const isTextarea = (await editor.evaluate((el) => el.tagName === 'TEXTAREA').catch(() => false)) === true;

  if (isTextarea) {
    await editor.fill(prompt);
  } else {
    // Contenteditable (ProseMirror)
    await page.keyboard.press('Control+a').catch(() => {});
    await page.keyboard.press('Backspace').catch(() => {});
    await page.keyboard.insertText(prompt).catch(async () => {
      await editor.evaluate((el, txt) => {
        el.focus();
        el.textContent = txt;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: txt }));
      }, prompt);
    });
  }
  await sleep(300);

  if (!autoSubmit) return;

  // Chờ nút Gửi bật (hết disabled sau khi upload ảnh)
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const sendBtn = await findVisible(page, SEND_SELECTORS, 1000);
    if (sendBtn) {
      const disabled = await sendBtn.isDisabled().catch(() => false);
      if (!disabled) {
        await sendBtn.click({ timeout: 3000 }).catch(() => {});
        return;
      }
    }
    await sleep(350);
  }
  // Fallback: nhấn Enter nếu không thấy nút Gửi riêng
  await page.keyboard.press('Enter').catch(() => {});
}

async function waitForChatgptTextResponse(page, beforeCount, timeoutMs, onProgress, { expectJson = false, waitLabel = 'ChatGPT đang phân tích…' } = {}) {
  onProgress?.(waitLabel);
  const deadline = Date.now() + timeoutMs;
  let lastText = '';
  let stableRounds = 0;

  while (Date.now() < deadline) {
    await sleep(1100);
    const snap = await page.evaluate(({ msgSel, stopSel, prev }) => {
      const isVis = (el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      const generating = [...document.querySelectorAll(stopSel)].some(isVis);
      const msgs = [...document.querySelectorAll(msgSel)];
      if (msgs.length <= prev && !generating) {
        return { hasNew: false, generating: false, text: '', codes: [] };
      }
      const last = msgs.at(-1);
      if (!last) return { hasNew: false, generating, text: '', codes: [] };

      const seen = new Set();
      const codes = [];
      for (const node of last.querySelectorAll('pre code, pre')) {
        const c = (node.innerText || node.textContent || '').trim();
        if (c && !seen.has(c)) {
          seen.add(c);
          codes.push(c);
        }
      }
      const text = (last.innerText || last.textContent || '').trim();
      return { hasNew: msgs.length > prev, generating, text, codes };
    }, { msgSel: ASSISTANT_MSG_SEL, stopSel: STOP_SELECTORS, prev: beforeCount })
      .catch(() => ({ hasNew: false, generating: false, text: '', codes: [] }));

    if (!snap.hasNew && !snap.generating) continue;

    const candidate = snap.codes.at(-1) || snap.text;
    if (snap.generating) {
      stableRounds = 0;
      if (candidate) lastText = candidate;
      continue;
    }

    if (candidate && candidate === lastText) {
      stableRounds++;
      const jsonReady = hasParseableJsonObject(snap.text, snap.codes);
      if (expectJson) {
        if (jsonReady && stableRounds >= 1) {
          return { rawText: snap.text || candidate, codeBlocks: snap.codes };
        }
        if (snap.text.length >= 20 && stableRounds >= 3) {
          return { rawText: snap.text || candidate, codeBlocks: snap.codes };
        }
      } else if (snap.text.length >= 10 && stableRounds >= 2) {
        return { rawText: snap.text || candidate, codeBlocks: snap.codes };
      }
    } else {
      lastText = candidate;
      stableRounds = 0;
    }
  }
  throw new Error(`ChatGPT Web không trả kết quả sau ${Math.round(timeoutMs / 1000)} giây.`);
}

function isPngBuffer(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
}

function ensureSavedAsTargetFormat(tmpFile, outputFile) {
  const buf = fs.readFileSync(tmpFile);
  if (buf.length < 500) {
    throw new Error(`Ảnh tải từ ChatGPT quá nhỏ (${buf.length} bytes), có thể bị lỗi.`);
  }
  fs.mkdirSync(path.dirname(outputFile), { recursive: true });
  const wantPng = path.extname(outputFile).toLowerCase() === '.png';
  if (wantPng && !isPngBuffer(buf)) {
    try {
      execFileSync('ffmpeg', ['-y', '-i', tmpFile, outputFile], { stdio: 'ignore', windowsHide: true });
      if (fs.existsSync(outputFile) && fs.statSync(outputFile).size >= 500) {
        if (path.resolve(tmpFile) !== path.resolve(outputFile)) fs.rmSync(tmpFile, { force: true });
        return;
      }
    } catch {
      /* fallback: lưu nguyên bytes gốc */
    }
  }
  if (path.resolve(tmpFile) !== path.resolve(outputFile)) {
    fs.copyFileSync(tmpFile, outputFile);
    fs.rmSync(tmpFile, { force: true });
  }
}

async function saveImageFromAssistant(page, imgInfo, outputFile) {
  fs.mkdirSync(path.dirname(outputFile), { recursive: true });
  const tmpFile = `${outputFile}.dl-${Date.now()}`;
  try {
    // 1. Ưu tiên bấm nút Download gốc của ChatGPT (độ phân giải đầy đủ)
    if (imgInfo.hasDownloadBtn) {
      try {
        const dlPromise = page.waitForEvent('download', { timeout: 10_000 });
        await page.evaluate((src) => {
          const imgs = [...document.querySelectorAll('img')];
          const img = imgs.find((i) => i.currentSrc === src || i.src === src);
          const container = img?.closest?.('[data-message-author-role="assistant"], article, div.group') || document;
          const btn = container.querySelector('a[download], button[aria-label*="Download" i], button[aria-label*="Tải" i]');
          if (btn) btn.click();
        }, imgInfo.src);
        const dl = await dlPromise;
        await dl.saveAs(tmpFile);
        if (fs.existsSync(tmpFile) && fs.statSync(tmpFile).size >= 500) {
          ensureSavedAsTargetFormat(tmpFile, outputFile);
          return { method: 'download-button' };
        }
      } catch {
        fs.rmSync(tmpFile, { force: true });
      }
    }

    // 2. Fallback: fetch base64 ngay trong ngữ cảnh trang (giữ nguyên cookie/blob)
    if (imgInfo.src) {
      const b64 = await page.evaluate(async (url) => {
        try {
          if (url.startsWith('data:image/')) {
            return url.split(',')[1] || null;
          }
          const res = await fetch(url, { credentials: 'include' });
          if (!res.ok) return null;
          const blob = await res.blob();
          return await new Promise((resolve) => {
            const fr = new FileReader();
            fr.onload = () => {
              const s = String(fr.result || '');
              const idx = s.indexOf(',');
              resolve(idx >= 0 ? s.slice(idx + 1) : null);
            };
            fr.onerror = () => resolve(null);
            fr.readAsDataURL(blob);
          });
        } catch {
          return null;
        }
      }, imgInfo.src).catch(() => null);

      if (b64) {
        fs.writeFileSync(tmpFile, Buffer.from(b64, 'base64'));
        if (fs.statSync(tmpFile).size >= 500) {
          ensureSavedAsTargetFormat(tmpFile, outputFile);
          return { method: 'in-page-fetch' };
        }
        fs.rmSync(tmpFile, { force: true });
      }
    }

    // 3. Fallback: page.request.get
    if (imgInfo.src && /^https?:\/\//i.test(imgInfo.src)) {
      const resp = await page.request.get(imgInfo.src).catch(() => null);
      if (resp && resp.ok()) {
        const body = await resp.body();
        if (body && body.length >= 500) {
          fs.writeFileSync(tmpFile, body);
          ensureSavedAsTargetFormat(tmpFile, outputFile);
          return { method: 'request-get' };
        }
      }
    }

    throw new Error('Không tải được ảnh full-res từ ChatGPT Web.');
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
}

async function waitForChatgptImageResult(page, beforeMsgCount, beforeImgSrcs, timeoutMs, log, isCancelled) {
  log?.('ChatGPT đang tạo ảnh…');
  const deadline = Date.now() + timeoutMs;
  const known = new Set(beforeImgSrcs || []);
  let stableRounds = 0;
  let lastSrc = '';

  while (Date.now() < deadline) {
    if (isCancelled?.()) throw new Error('Đã huỷ theo yêu cầu.');
    await sleep(1400);

    const snap = await page.evaluate(({ msgSel, stopSel, prevMsgs }) => {
      const isVis = (el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      const generating = [...document.querySelectorAll(stopSel)].some(isVis);
      const msgs = [...document.querySelectorAll(msgSel)];
      const newMsgs = msgs.slice(prevMsgs);
      const last = msgs.at(-1);
      const lastText = newMsgs.map((m) => (m.innerText || m.textContent || '').trim()).join('\n');

      const imgs = [];
      for (const m of (newMsgs.length ? newMsgs : (last ? [last] : []))) {
        for (const img of m.querySelectorAll('img')) {
          const src = img.currentSrc || img.src || '';
          const w = img.naturalWidth || 0;
          const h = img.naturalHeight || 0;
          const complete = img.complete;
          const container = img.closest?.('[data-message-author-role="assistant"], article, div.group') || m;
          const hasDownloadBtn = !!container.querySelector('a[download], button[aria-label*="Download" i], button[aria-label*="Tải" i]');
          if (src && !/avatar|profile|favicon|emoji/i.test(src)) {
            imgs.push({ src, w, h, complete, hasDownloadBtn });
          }
        }
      }
      return { generating, msgCount: msgs.length, lastText, imgs };
    }, { msgSel: ASSISTANT_MSG_SEL, stopSel: STOP_SELECTORS, prevMsgs: beforeMsgCount })
      .catch(() => ({ generating: false, msgCount: beforeMsgCount, lastText: '', imgs: [] }));

    // Nếu ChatGPT từ chối chính sách rõ ràng và không có ảnh nào -> báo lỗi ngay để sửa prompt
    if (!snap.generating && snap.lastText && isChatgptPolicyRefusal(snap.lastText)) {
      const hasBigImg = snap.imgs.some((i) => i.w >= 256 && i.h >= 256);
      if (!hasBigImg) {
        throw new Error(`ChatGPT từ chối tạo ảnh (chính sách): ${snap.lastText.slice(0, 220)}`);
      }
    }

    const freshImgs = snap.imgs.filter((i) => !known.has(i.src) && i.complete && i.w >= 256 && i.h >= 256);
    if (freshImgs.length && !snap.generating) {
      const picked = freshImgs.at(-1);
      if (picked.src === lastSrc) {
        stableRounds++;
        if (stableRounds >= 1) return picked;
      } else {
        lastSrc = picked.src;
        stableRounds = 0;
      }
    } else if (snap.generating) {
      stableRounds = 0;
    }
  }
  throw new Error(`ChatGPT Web không trả về ảnh sau ${Math.round(timeoutMs / 1000)} giây.`);
}

async function listAssistantImgSrcs(page) {
  return page.evaluate((msgSel) => {
    const out = [];
    for (const m of document.querySelectorAll(msgSel)) {
      for (const img of m.querySelectorAll('img')) {
        const src = img.currentSrc || img.src || '';
        if (src) out.push(src);
      }
    }
    return out;
  }, ASSISTANT_MSG_SEL).catch(() => []);
}

async function executeChatgptWebPrompt(opts = {}) {
  const {
    filePaths = [],
    filePath = null,
    prompt,
    modelName = '6.3 Astra',
    thinkingLevel = 'Medium',
    url = DEFAULT_CHATGPT_WEB_URL,
    timeoutMs = 240_000,
    onProgress = () => {},
    context = null,
    expectJson = false,
    manualSubmit = false,
    showOnError = true,
  } = opts;

  if (!String(prompt || '').trim()) throw new Error('Thiếu prompt gửi ChatGPT Web');
  const allFiles = [
    ...(Array.isArray(filePaths) ? filePaths : (filePaths ? [filePaths] : [])),
    ...(filePath ? [filePath] : []),
  ].map((p) => String(p || '').trim()).filter(Boolean);

  const isMock = !!context;
  const targetUrl = String(url || '').trim() || DEFAULT_CHATGPT_WEB_URL;
  const ctx = context || (await connectChatgptBrowser({ visible: !!manualSubmit, url: targetUrl })).ctx;
  const page = isMock ? (ctx.pages()[0] || (await ctx.newPage())) : await chatgptPage(ctx);

  try {
    onProgress?.(manualSubmit
      ? 'Đang mở cửa sổ Chrome ChatGPT để điền sẵn ảnh & prompt…'
      : 'Đang mở cuộc trò chuyện mới trên ChatGPT Web…');
    if (manualSubmit && !isMock) {
      await setWindowState(ctx, page, 'normal');
      await page.bringToFront?.().catch(() => {});
    }
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});

    const editor = await ensureReadyAndLoggedIn(page);
    const { selectedModel, selectedEffort } = await selectChatgptModelAndEffort(page, modelName, thinkingLevel, onProgress);

    if (allFiles.length) await uploadFilesToChatgpt(page, allFiles, onProgress);
    const beforeCount = await page.locator(ASSISTANT_MSG_SEL).count().catch(() => 0);

    const submitMsg = manualSubmit
      ? `Đã điền sẵn ${allFiles.length} ảnh & prompt vào ChatGPT (${selectedModel}) — hãy bấm Gửi…`
      : `Đang gửi ${allFiles.length} ảnh & prompt cho ChatGPT (${selectedModel})…`;
    const waitLabel = manualSubmit
      ? `Đã điền sẵn ảnh & prompt vào ChatGPT — chờ bạn bấm Gửi, hệ thống sẽ tự đọc kết quả JSON…`
      : `ChatGPT (${selectedModel} · ${selectedEffort}) đang phân tích 6 lớp concept…`;

    await fillPromptAndSubmit(page, editor, prompt, onProgress, submitMsg, { autoSubmit: !manualSubmit });
    const { rawText, codeBlocks } = await waitForChatgptTextResponse(page, beforeCount, timeoutMs, onProgress, { expectJson, waitLabel });

    if (!isMock && !manualSubmit && ownMode === 'visible') {
      await setWindowState(ctx, page, 'minimized');
    }
    return { rawText, codeBlocks, selectedModel, selectedEffort };
  } catch (err) {
    if (showOnError && !isMock) {
      await setWindowState(ctx, page, 'normal').catch(() => {});
      await page.bringToFront?.().catch(() => {});
    }
    throw err;
  }
}

async function executeChatgptImage(opts = {}) {
  const {
    images = [],
    prompt,
    outputFile,
    modelName = '6.3 Astra',
    thinkingLevel = 'Medium',
    url = DEFAULT_CHATGPT_WEB_URL,
    timeoutMs = 300_000,
    log = () => {},
    onProgress = () => {},
    onResult = null,
    isCancelled = null,
    context = null,
    showOnError = true,
  } = opts;

  if (!String(prompt || '').trim()) throw new Error('Thiếu prompt tạo ảnh ChatGPT');
  if (!outputFile) throw new Error('Thiếu đường dẫn lưu ảnh đầu ra (outputFile)');

  const isMock = !!context;
  const emit = (msg) => { log?.(msg); onProgress?.(msg); };
  const targetUrl = String(url || '').trim() || DEFAULT_CHATGPT_WEB_URL;
  const ctx = context || (await connectChatgptBrowser({ visible: false, url: targetUrl })).ctx;
  const page = isMock ? (ctx.pages()[0] || (await ctx.newPage())) : await chatgptPage(ctx);

  try {
    emit('Đang mở ChatGPT Web (chat mới)…');
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});

    const editor = await ensureReadyAndLoggedIn(page);
    const { selectedModel } = await selectChatgptModelAndEffort(page, modelName, thinkingLevel, emit);

    if (images?.length) await uploadFilesToChatgpt(page, images, emit);
    const beforeMsgCount = await page.locator(ASSISTANT_MSG_SEL).count().catch(() => 0);
    const beforeImgSrcs = await listAssistantImgSrcs(page);

    await fillPromptAndSubmit(page, editor, prompt, emit, `Đang gửi yêu cầu tạo ảnh lên ChatGPT (${selectedModel})…`, { autoSubmit: true });
    const imgInfo = await waitForChatgptImageResult(page, beforeMsgCount, beforeImgSrcs, timeoutMs, emit, isCancelled);
    onResult?.(imgInfo.src, { title: `ChatGPT · ${selectedModel}` });

    emit('Đang tải ảnh kết quả từ ChatGPT…');
    const saved = await saveImageFromAssistant(page, imgInfo, outputFile);
    return {
      id: `chatgpt-${Date.now()}`,
      text: `ChatGPT Web (${selectedModel}) · ${saved.method}`,
      src: imgInfo.src,
      selectedModel,
    };
  } catch (err) {
    if (showOnError && !isMock) {
      await setWindowState(ctx, page, 'normal').catch(() => {});
      await page.bringToFront?.().catch(() => {});
    }
    throw err;
  }
}

/** Tải ảnh MỚI NHẤT đã hiển thị trong tab ChatGPT hiện tại (dùng khi người dùng tự render tay hoặc job bị lỗi tải về). */
export async function downloadLatestFromChatgpt(outputFile, onSrc = null, { context = null } = {}) {
  const ctx = context || (await connectChatgptBrowser({ visible: true })).ctx;
  const page = context ? (ctx.pages()[0] || null) : await chatgptPage(ctx);
  if (!page) throw new Error('Không thấy tab ChatGPT nào đang mở.');

  const imgs = await page.evaluate((msgSel) => {
    const out = [];
    for (const m of document.querySelectorAll(msgSel)) {
      for (const img of m.querySelectorAll('img')) {
        const src = img.currentSrc || img.src || '';
        const w = img.naturalWidth || 0;
        const h = img.naturalHeight || 0;
        const container = img.closest?.('[data-message-author-role="assistant"], article, div.group') || m;
        const hasDownloadBtn = !!container.querySelector('a[download], button[aria-label*="Download" i], button[aria-label*="Tải" i]');
        if (src && w >= 256 && h >= 256 && !/avatar|profile|favicon|emoji/i.test(src)) {
          out.push({ src, w, h, hasDownloadBtn });
        }
      }
    }
    return out;
  }, ASSISTANT_MSG_SEL).catch(() => []);

  const latest = imgs.at(-1);
  if (!latest) throw new Error('Chưa thấy ảnh kết quả nào đủ lớn (>=256px) trong cửa sổ ChatGPT.');
  onSrc?.(latest.src);
  const saved = await saveImageFromAssistant(page, latest, outputFile);
  return { title: `ChatGPT (${latest.w}×${latest.h})`, method: saved.method, src: latest.src };
}

/** Hàng đợi tuần tự riêng cho ChatGPT Web (không chặn hàng đợi Flow hay Gemini). */
export function runChatgptWebPrompt(opts = {}) {
  const job = queue.then(() => executeChatgptWebPrompt(opts));
  queue = job.then(() => {}, () => {});
  return job;
}

export function generateChatgptImage(opts = {}) {
  const job = queue.then(() => executeChatgptImage(opts));
  queue = job.then(() => {}, () => {});
  return job;
}

// Dùng lại helper JSON cho phân tích Concept Bikini
export { collectJsonCandidates, hasParseableJsonObject };
