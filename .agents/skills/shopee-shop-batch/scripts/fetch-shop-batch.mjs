// CLI điều khiển bởi AI Agent Skill `.agents/skills/shopee-shop-batch/SKILL.md`.
// Gọi API local của Video Studio (http://127.0.0.1:3001) để gom sản phẩm bán chạy từ Shop Shopee theo lệnh /shop.
const BASE_URL = (process.env.VIDEO_STUDIO_URL || 'http://127.0.0.1:3001').replace(/\/+$/, '');

async function apiCall(method, pathUrl, body = null) {
  let res;
  try {
    res = await fetch(`${BASE_URL}${pathUrl}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(120_000),
    });
  } catch (e) {
    throw new Error(`Không kết nối được server Video Studio tại ${BASE_URL} (${e.message}). Hãy bật "npm run dev" trước.`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function parseCli(argv) {
  const args = argv.slice(2);
  let mode = 'create';
  let wfId = 'anh-model';
  let gender;
  let count;
  let slot;
  let deleteItemId = '';
  const free = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--status') {
      mode = 'status';
      if (args[i + 1] && !args[i + 1].startsWith('--')) wfId = args[++i];
    } else if (a === '--history') {
      mode = 'history';
    } else if (a === '--delete-history' && args[i + 1]) {
      mode = 'delete-history';
      deleteItemId = args[++i];
    } else if (a === '--reset-bg') {
      mode = 'reset-bg';
      if (args[i + 1] && !args[i + 1].startsWith('--')) wfId = args[++i];
    } else if ((a === '--gender' || a === '-g') && args[i + 1]) {
      gender = args[++i];
    } else if ((a === '--count' || a === '-n') && args[i + 1]) {
      count = Number(args[++i]);
    } else if ((a === '--slot' || a === '-s') && args[i + 1]) {
      slot = args[++i];
    } else {
      free.push(a);
    }
  }
  return { mode, wfId, gender, count, slot, deleteItemId, command: free.join(' ').trim() };
}

async function main() {
  const opt = parseCli(process.argv);

  if (opt.mode === 'status') {
    const res = await apiCall('GET', `/api/lookbook/auto-setup?workflowId=${encodeURIComponent(opt.wfId)}&count=${opt.count || 5}`);
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (opt.mode === 'history') {
    const res = await apiCall('GET', '/api/shopee/history');
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (opt.mode === 'delete-history') {
    const res = await apiCall('DELETE', `/api/shopee/history/${encodeURIComponent(opt.deleteItemId)}`);
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (opt.mode === 'reset-bg') {
    const res = await apiCall('POST', '/api/lookbook/backgrounds/reset', { workflowId: opt.wfId, cursor: 0 });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (!opt.command) {
    console.error('Thiếu lệnh. Ví dụ: node fetch-shop-batch.mjs "/shop https://shopee.vn/ten_shop /aodai"');
    process.exit(1);
  }

  const res = await apiCall('POST', '/api/shop-batch/create', {
    command: opt.command,
    ...(opt.gender ? { gender: opt.gender } : {}),
    ...(opt.count ? { count: opt.count } : {}),
    ...(opt.slot ? { slot: opt.slot } : {}),
  });
  console.log(JSON.stringify(res, null, 2));
}

main().catch((err) => {
  console.error('❌ Lỗi:', err.message);
  process.exit(1);
});
