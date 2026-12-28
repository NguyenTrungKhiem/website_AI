#!/usr/bin/env node
// CLI helper cho skill /va (Antigravity trực tiếp soi lỗi AI Dancing & đẩy kết quả vào Video Studio)
import fs from 'node:fs';

const BASE = 'http://127.0.0.1:3001';

async function api(method, urlPath, body) {
  const res = await fetch(`${BASE}${urlPath}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  return data;
}

function getArgFlag(args, name, fallback) {
  const idx = args.indexOf(name);
  if (idx >= 0 && args[idx + 1] !== undefined) return args[idx + 1];
  return fallback;
}

const [, , cmd, ...rest] = process.argv;

try {
  if (cmd === 'latest') {
    const state = await api('GET', '/api/state');
    const runs = (state.runs || [])
      .filter((r) => (r.workflow === 'dancing' || r.workflow === 'dancing-frames') && r.merge?.status === 'done')
      .sort((a, b) => (b.finishedAt || b.createdAt || 0) - (a.finishedAt || a.createdAt || 0));
    if (!runs.length) {
      console.log(JSON.stringify({ ok: false, error: 'Chưa có lần chạy AI Dancing nào đã render xong video.' }, null, 2));
      process.exit(1);
    }
    const r = runs[0];
    console.log(JSON.stringify({
      ok: true,
      runId: r.id,
      workflow: r.workflow,
      sourceName: r.sourceName || r.id,
      mergeUrl: r.merge?.url || null,
      dancePatch: r.dancePatch || null,
    }, null, 2));
  } else if (cmd === 'status') {
    const runId = rest[0];
    if (!runId) throw new Error('Thiếu <runId>');
    const data = await api('GET', `/api/runs/${encodeURIComponent(runId)}/dance-patch`);
    console.log(JSON.stringify({ ok: true, ...data }, null, 2));
  } else if (cmd === 'sheets') {
    const runId = rest[0];
    if (!runId) throw new Error('Thiếu <runId>');
    const stepSec = Number(getArgFlag(rest, '--step', '0.5')) || 0.5;
    const data = await api('POST', `/api/runs/${encodeURIComponent(runId)}/dance-patch/analyze`, {
      mode: 'agent',
      stepSec,
    });
    console.log(JSON.stringify({
      ok: true,
      runId,
      durationSec: data.durationSec,
      compareSheetPaths: data.compareSheetPaths || [],
      compareSheetUrls: data.compareSheetUrls || [],
    }, null, 2));
  } else if (cmd === 'zoom') {
    const [runId, startSec, endSec] = rest;
    if (!runId || startSec === undefined || endSec === undefined) {
      throw new Error('Cú pháp: zoom <runId> <startSec> <endSec> [--step 0.2]');
    }
    const stepSec = Number(getArgFlag(rest, '--step', '0.2')) || 0.2;
    const data = await api('POST', `/api/runs/${encodeURIComponent(runId)}/dance-patch/zoom`, {
      startSec: Number(startSec),
      endSec: Number(endSec),
      stepSec,
    });
    console.log(JSON.stringify(data, null, 2));
  } else if (cmd === 'submit') {
    const [runId, jsonArg] = rest;
    if (!runId || !jsonArg) throw new Error('Cú pháp: submit <runId> <jsonStringOrFilePath>');
    const rawText = fs.existsSync(jsonArg) ? fs.readFileSync(jsonArg, 'utf8') : jsonArg;
    const data = await api('POST', `/api/runs/${encodeURIComponent(runId)}/dance-patch/result`, {
      rawText,
      modelLabel: 'Antigravity (Phân tích trực tiếp)',
    });
    console.log(JSON.stringify(data, null, 2));
  } else if (cmd === 'prepare') {
    const runId = rest[0];
    if (!runId) throw new Error('Thiếu <runId>');
    const layout = getArgFlag(rest, '--layout', '2x2');
    const fps = Number(getArgFlag(rest, '--fps', '10')) || 10;
    const fadeDur = Number(getArgFlag(rest, '--fade', '0.08')) || 0.08;
    const cur = await api('GET', `/api/runs/${encodeURIComponent(runId)}/dance-patch`);
    const data = await api('POST', `/api/runs/${encodeURIComponent(runId)}/dance-patch/prepare`, {
      segments: cur.badSegments || [],
      layout,
      fps,
      fadeDur,
    });
    console.log(JSON.stringify({ ok: true, runId, patchPlan: data.patchPlan, gridJobCount: (data.gridJobs || []).length }, null, 2));
  } else if (cmd === 'stitch') {
    const runId = rest[0];
    if (!runId) throw new Error('Thiếu <runId>');
    const smoothMode = getArgFlag(rest, '--smooth', 'mci');
    const fadeDur = Number(getArgFlag(rest, '--fade', '0.08')) || 0.08;
    const data = await api('POST', `/api/runs/${encodeURIComponent(runId)}/dance-patch/stitch`, {
      smoothMode,
      fadeDur,
    });
    console.log(JSON.stringify({ ok: true, runId, activePatched: data.activePatched, lastStitchNote: data.lastStitchNote, patchedMergeUrl: data.patchedMergeUrl }, null, 2));
  } else {
    console.log('Cách dùng: node dance-patch-cli.mjs <latest|status|sheets|zoom|submit|prepare|stitch> [...]');
    process.exit(1);
  }
} catch (err) {
  console.error(JSON.stringify({ ok: false, error: err.message }));
  process.exit(1);
}
