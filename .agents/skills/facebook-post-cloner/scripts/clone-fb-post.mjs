// CLI điều khiển bởi AI Agent Skill `.agents/skills/facebook-post-cloner/SKILL.md`.
// Gọi API local của Video Studio (http://127.0.0.1:3001) để bóc ảnh bài viết Facebook & phân tích chuyên sâu bằng Playwright Gemini Web (Model Neon) vào Kho Concept Nam/Nữ.
const BASE_URL = (process.env.VIDEO_STUDIO_URL || 'http://127.0.0.1:3001').replace(/\/+$/, '');

async function apiCall(method, pathUrl, body = null) {
  let res;
  try {
    res = await fetch(`${BASE_URL}${pathUrl}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(420_000),
    });
  } catch (e) {
    throw new Error(`Không kết nối được server Video Studio tại ${BASE_URL} (${e.message}). Hãy bật backend trước.`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function parseCli(argv) {
  const args = argv.slice(2);
  let mode = 'import';
  let gender = '';
  let preview = false;
  let modelName = 'Neon';
  let thinkingLevel = 'Cao';
  let engine = 'gemini-web';
  const free = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--list') {
      mode = 'list';
      if (args[i + 1] && !args[i + 1].startsWith('--')) gender = args[++i];
    } else if (a === '--status') {
      mode = 'status';
    } else if (a === '--open-browser') {
      mode = 'open';
    } else if (a === '--gemini-status') {
      mode = 'gemini-status';
    } else if (a === '--open-gemini') {
      mode = 'open-gemini';
    } else if ((a === '--gender' || a === '-g') && args[i + 1]) {
      gender = args[++i];
    } else if (a === '--model' && args[i + 1]) {
      modelName = args[++i];
    } else if (a === '--thinking' && args[i + 1]) {
      thinkingLevel = args[++i];
    } else if (a === '--engine' && args[i + 1]) {
      engine = args[++i];
    } else if (a === '--preview') {
      preview = true;
    } else {
      free.push(a);
    }
  }
  return { mode, gender, preview, modelName, thinkingLevel, engine, command: free.join(' ').trim() };
}

async function main() {
  const opt = parseCli(process.argv);

  if (opt.mode === 'status') {
    console.log(JSON.stringify(await apiCall('GET', '/api/fb/status'), null, 2));
    return;
  }

  if (opt.mode === 'open') {
    console.log(JSON.stringify(await apiCall('POST', '/api/fb/open', {}), null, 2));
    return;
  }

  if (opt.mode === 'gemini-status') {
    console.log(JSON.stringify(await apiCall('GET', '/api/gemini-web/status'), null, 2));
    return;
  }

  if (opt.mode === 'open-gemini') {
    console.log(JSON.stringify(await apiCall('POST', '/api/gemini-web/open', {}), null, 2));
    return;
  }

  if (opt.mode === 'list') {
    const qs = opt.gender ? `?gender=${encodeURIComponent(opt.gender)}` : '';
    console.log(JSON.stringify(await apiCall('GET', `/api/fb-concepts${qs}`), null, 2));
    return;
  }

  if (!opt.command) {
    console.error('Thiếu lệnh. Ví dụ: node clone-fb-post.mjs "/fb nu https://www.facebook.com/share/p/1D7VVBJTgr/"');
    process.exit(1);
  }

  const res = await apiCall('POST', '/api/fb-concepts/import', {
    command: opt.command,
    ...(opt.gender ? { gender: opt.gender } : {}),
    allowPreviewFallback: opt.preview,
    engine: opt.engine,
    modelName: opt.modelName,
    thinkingLevel: opt.thinkingLevel,
  });
  console.log(JSON.stringify(res, null, 2));
}

main().catch((err) => {
  console.error('❌ Lỗi:', err.message);
  process.exit(1);
});
