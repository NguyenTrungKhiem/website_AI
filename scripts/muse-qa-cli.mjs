// CLI hỗ trợ skill `/qv` (Antigravity QA & sửa prompt chạy lại từng phân cảnh Muse AI / Flow).
// Usage:
//   node scripts/muse-qa-cli.mjs list
//   node scripts/muse-qa-cli.mjs inspect <runId|latest> [partKey] [--step 0.5] [--force]
//   node scripts/muse-qa-cli.mjs retry <runId> <partKey> <decision.json>
//   node scripts/muse-qa-cli.mjs approve <runId> <partKey> [--attempt N] [--note "..."]
import fs from 'node:fs';

const BASE = (process.env.STUDIO_URL || 'http://127.0.0.1:3001').replace(/\/+$/, '');

async function apiJson(method, pathname, body = null) {
  const res = await fetch(`${BASE}${pathname}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status} (${pathname})`);
  }
  return data;
}

function getFlag(args, name, fallback = null) {
  const idx = args.indexOf(name);
  if (idx < 0) return fallback;
  return args[idx + 1] ?? fallback;
}

function hasFlag(args, name) {
  return args.includes(name);
}

async function resolveTarget(runArg, partArg) {
  const isLatest = !runArg || runArg === 'latest';
  if (isLatest || !partArg) {
    const { items = [] } = await apiJson('GET', '/api/qa/pending');
    if (isLatest) {
      if (!items.length) throw new Error('Không có phân cảnh nào đang chờ duyệt / yêu cầu kiểm tra QA.');
      return { runId: items[0].runId, partKey: partArg || items[0].partKey };
    }
    const foundRequested = items.find((x) => x.runId === runArg && x.requestedByUser);
    const found = foundRequested || items.find((x) => x.runId === runArg);
    return { runId: runArg, partKey: found?.partKey || 'part1' };
  }
  return { runId: runArg, partKey: partArg };
}

const [, , cmd = 'list', ...rest] = process.argv;

try {
  if (cmd === 'list') {
    const { items = [] } = await apiJson('GET', '/api/qa/pending');
    if (!items.length) {
      console.log('Không có phân cảnh nào đang chờ duyệt QA.');
      process.exit(0);
    }
    for (const item of items) {
      const tag = item.requestedByUser ? '[YÊU CẦU KIỂM TRA]' : '[CHỜ DUYỆT]';
      console.log(`${tag} runId=${item.runId} part=${item.partKey} v${item.attemptN} engine=${item.videoEngine} workflow=${item.workflow}`);
      if (item.userNote) console.log(`  Ghi chú user: ${item.userNote}`);
      if (item.historyCount) console.log(`  Lịch sử QA: ${item.historyCount} lượt`);
      console.log(`  Lệnh: ${item.command}`);
    }
  } else if (cmd === 'inspect') {
    const pos = rest.filter((a, i) => !a.startsWith('--') && rest[i - 1] !== '--step');
    const step = Number(getFlag(rest, '--step', '0.5')) || 0.5;
    const force = hasFlag(rest, '--force');
    const { runId, partKey } = await resolveTarget(pos[0], pos[1]);
    const data = await apiJson('GET', `/api/runs/${encodeURIComponent(runId)}/qa/${encodeURIComponent(partKey)}/inspect?step=${step}${force ? '&force=1' : ''}`);
    console.log(JSON.stringify(data, null, 2));
  } else if (cmd === 'retry') {
    const [runId, partKey, jsonPath] = rest;
    if (!runId || !partKey || !jsonPath) {
      throw new Error('Cú pháp: node scripts/muse-qa-cli.mjs retry <runId> <partKey> <decision.json>');
    }
    const raw = fs.readFileSync(jsonPath, 'utf8');
    const payload = JSON.parse(raw);
    const out = await apiJson('POST', `/api/runs/${encodeURIComponent(runId)}/qa/${encodeURIComponent(partKey)}/retry`, {
      diagnosisVi: payload.diagnosisVi || '',
      issues: payload.issues || [],
      revisedPrompt: payload.revisedPrompt || '',
      duration: payload.duration || null,
      reviewer: payload.reviewer || 'Antigravity',
    });
    console.log(JSON.stringify(out, null, 2));
  } else if (cmd === 'approve') {
    const pos = rest.filter((a, i) => !a.startsWith('--') && rest[i - 1] !== '--attempt' && rest[i - 1] !== '--note');
    const runId = pos[0];
    const partKey = pos[1] || 'part1';
    if (!runId) throw new Error('Cú pháp: node scripts/muse-qa-cli.mjs approve <runId> [partKey] [--attempt N] [--note "..."]');
    const attemptRaw = getFlag(rest, '--attempt', null);
    const note = getFlag(rest, '--note', '');
    const out = await apiJson('POST', `/api/runs/${encodeURIComponent(runId)}/qa/${encodeURIComponent(partKey)}/approve`, {
      selectAttemptN: attemptRaw != null ? Number(attemptRaw) : null,
      note: note || '',
      reviewer: 'Antigravity',
    });
    console.log(JSON.stringify(out, null, 2));
  } else {
    throw new Error(`Lệnh không hợp lệ: ${cmd} (hỗ trợ: list, inspect, retry, approve)`);
  }
} catch (err) {
  console.error('❌', err?.message || err);
  process.exit(1);
}
