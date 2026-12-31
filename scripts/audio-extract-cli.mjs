// CLI bóc tách âm thanh từ link YouTube / TikTok / Facebook thẳng vào Kho Âm thanh của Video Studio.
// Dùng: node scripts/audio-extract-cli.mjs <url1> [url2...] [--name "Tên tuỳ chọn"]
import fs from 'node:fs';
import path from 'node:path';
import { fetch } from 'undici';

const API_BASE = process.env.VIDEO_STUDIO_API || 'http://127.0.0.1:3001';

function parseArgs(argv) {
  const urls = [];
  let customName = '';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--name' || arg === '-n') {
      customName = String(argv[++i] || '').trim();
    } else if (arg.startsWith('--name=')) {
      customName = arg.slice(7).trim();
    } else if (arg.trim()) {
      urls.push(arg.trim());
    }
  }
  return { urls, customName };
}

async function runViaApi(urls, customName) {
  const res = await fetch(`${API_BASE}/api/audios/extract-url`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ urls, customName }),
    signal: AbortSignal.timeout(180_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `API lỗi ${res.status}`);
  }
  return { via: 'api', ...data };
}

async function runDirect(urls, customName) {
  const { db, save, mediaUrl } = await import('../server/db.js');
  const { extractAudioFromUrl, extractAudioUrlsFromText } = await import('../server/audioExtractor.js');

  const list = extractAudioUrlsFromText(urls.join('\n'));
  if (!list.length) {
    throw new Error('Không tìm thấy link YouTube, TikTok hoặc Facebook hợp lệ.');
  }
  const items = [];
  const errors = [];
  for (const link of list) {
    try {
      const audio = await extractAudioFromUrl(link, {
        customName: list.length === 1 ? customName : '',
      });
      db.audios.unshift(audio);
      save();
      items.push({ ...audio, url: mediaUrl(audio.path) });
    } catch (e) {
      errors.push({ url: link, error: e.message || String(e) });
    }
  }
  // Đợi save() flush xuống đĩa (db.js dùng debounce 100ms)
  await new Promise((r) => setTimeout(r, 250));
  return { via: 'direct', ok: items.length > 0, items, errors };
}

async function main() {
  const { urls, customName } = parseArgs(process.argv.slice(2));
  if (!urls.length) {
    console.error('Cách dùng: node scripts/audio-extract-cli.mjs <url1> [url2...] [--name "Tên tuỳ chọn"]');
    process.exit(1);
  }

  let result;
  let serverOnline = false;
  try {
    const ping = await fetch(`${API_BASE}/api/audios/extractor-status`, { signal: AbortSignal.timeout(2500) });
    serverOnline = ping.ok;
  } catch {
    serverOnline = false;
  }

  if (serverOnline) {
    result = await runViaApi(urls, customName);
  } else {
    result = await runDirect(urls, customName);
  }

  console.log(JSON.stringify(result, null, 2));
  if (!result.items?.length) process.exit(1);
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err.message || String(err) }, null, 2));
  process.exit(1);
});
