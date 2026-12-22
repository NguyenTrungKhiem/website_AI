// Tự động giải nén gói dữ liệu nén từ máy khác (web-video-data-*.zip) vào đúng thư mục data/
// — hỗ trợ cả 2 kiểu đóng gói:
//   (A) Có thư mục gốc "data/..." bên trong zip (ví dụ: data/db.json, data/assets/...)
//   (B) Trực tiếp ở gốc zip (ví dụ: db.json, assets/...)
// — Bảo toàn tuyệt đối hồ sơ Chrome riêng của máy này (flow-chrome, fb-chrome, gemini-chrome, shopee-chrome),
//   thư mục models và các file .zip.
// — Tự động backup data/db.json hiện tại, giải nén an toàn, rồi chạy data/fix-paths.mjs và kiểm tra toàn vẹn file.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SCRIPT_DIR, '../../../..');
const DATA_DIR = path.join(PROJECT_ROOT, 'data');

const PROTECTED_TOP_DIRS = new Set([
  'flow-chrome',
  'fb-chrome',
  'gemini-chrome',
  'chatgpt-chrome',
  'shopee-chrome',
  'models',
]);

function resolveZipPath(arg) {
  if (arg) {
    const candidates = [
      path.resolve(arg),
      path.join(DATA_DIR, arg),
      path.join(PROJECT_ROOT, arg),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    }
    throw new Error(`Không tìm thấy file zip "${arg}" (đã tìm tại data/${arg} và ${PROJECT_ROOT}).`);
  }
  if (!fs.existsSync(DATA_DIR)) {
    throw new Error(`Không tìm thấy thư mục data/: ${DATA_DIR}`);
  }
  const zips = fs.readdirSync(DATA_DIR)
    .filter((f) => /\.zip$/i.test(f))
    .map((f) => {
      const full = path.join(DATA_DIR, f);
      return { full, mtime: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
  if (!zips.length) throw new Error('Không tìm thấy file .zip nào trong thư mục data/.');
  return zips[0].full;
}

function makeTimestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function extractViaPowerShell(zipPath, targetDataDir) {
  const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zipPath = $env:WV_ZIP_PATH
$destRoot = [System.IO.Path]::GetFullPath($env:WV_DEST_DIR)
if (-not (Test-Path $destRoot)) { New-Item -ItemType Directory -Path $destRoot -Force | Out-Null }
$destPrefix = $destRoot.TrimEnd('\\', '/') + [System.IO.Path]::DirectorySeparatorChar
$protected = @('flow-chrome', 'fb-chrome', 'gemini-chrome', 'chatgpt-chrome', 'shopee-chrome', 'models')

$zip = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
try {
  $hasDataPrefix = $false
  $hasRootDb = $false
  foreach ($e in $zip.Entries) {
    $norm = $e.FullName.Replace('\\', '/')
    if ($norm -eq 'data/db.json' -or $norm.StartsWith('data/')) { $hasDataPrefix = $true }
    if ($norm -eq 'db.json') { $hasRootDb = $true }
  }
  $stripDataPrefix = $hasDataPrefix -and (-not $hasRootDb)

  $extracted = 0
  $skipped = 0
  foreach ($e in $zip.Entries) {
    $norm = $e.FullName.Replace('\\', '/').TrimStart('/')
    if ([string]::IsNullOrWhiteSpace($norm) -or $norm.EndsWith('/')) { continue }
    $rel = if ($stripDataPrefix -and $norm.StartsWith('data/')) { $norm.Substring(5) } else { $norm }
    if ([string]::IsNullOrWhiteSpace($rel)) { continue }
    $parts = $rel -split '/'
    if ($parts -contains '..') { continue }
    $top = $parts[0].ToLowerInvariant()
    if ($protected -contains $top) { $skipped++; continue }
    if ($rel.ToLowerInvariant().EndsWith('.zip')) { $skipped++; continue }

    $outPath = [System.IO.Path]::GetFullPath((Join-Path $destRoot ($rel -replace '/', '\\')))
    if (-not $outPath.StartsWith($destPrefix, [System.StringComparison]::OrdinalIgnoreCase)) { $skipped++; continue }
    $parent = [System.IO.Path]::GetDirectoryName($outPath)
    if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, $outPath, $true)
    $extracted++
  }

  $layout = if ($stripDataPrefix) { 'data-prefix' } else { 'root-level' }
  [PSCustomObject]@{ layout = $layout; extractedCount = $extracted; skippedCount = $skipped } | ConvertTo-Json -Compress
} finally {
  $zip.Dispose()
}
`;
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
    env: { ...process.env, WV_ZIP_PATH: zipPath, WV_DEST_DIR: targetDataDir },
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
  const lines = out.trim().split(/\r?\n/).filter(Boolean);
  return JSON.parse(lines[lines.length - 1]);
}

function rewriteDataPathsFallback(dbFile, dataDir) {
  const raw = fs.readFileSync(dbFile, 'utf8');
  const db = JSON.parse(raw);
  const re = /^(?:[a-zA-Z]:[\\/]|\/).*?[\\/]data[\\/](assets|cleaned-backgrounds|outputs|sources|clips|audio|merged|tmp|prompt-versions|fb-concepts|flow-tu-tao)([\\/].*)$/i;
  let updated = 0;
  function walk(val) {
    if (typeof val === 'string') {
      const m = val.match(re);
      if (!m) return val;
      const parts = m[2].replace(/^[\\/]+/, '').split(/[\\/]+/).filter(Boolean);
      const next = path.join(dataDir, m[1], ...parts);
      if (next !== val) { updated++; return next; }
      return val;
    }
    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i++) val[i] = walk(val[i]);
      return val;
    }
    if (val && typeof val === 'object') {
      for (const k of Object.keys(val)) val[k] = walk(val[k]);
      return val;
    }
    return val;
  }
  walk(db);
  if (updated > 0) fs.writeFileSync(dbFile, JSON.stringify(db, null, 2), 'utf8');
  return updated;
}

function main() {
  const zipArg = process.argv[2] || '';
  const zipPath = resolveZipPath(zipArg);
  fs.mkdirSync(DATA_DIR, { recursive: true });

  const dbFile = path.join(DATA_DIR, 'db.json');
  let backupFile = null;
  if (fs.existsSync(dbFile)) {
    backupFile = path.join(DATA_DIR, `db.json.bak-before-${makeTimestamp()}`);
    fs.copyFileSync(dbFile, backupFile);
  }

  const extractInfo = extractViaPowerShell(zipPath, DATA_DIR);

  // Chạy fix-paths.mjs có sẵn trong data/ (nếu có) và bổ sung rewrite cho thư mục mở rộng như flow-tu-tao
  let fixPathsOutput = '';
  const fixPathsScript = path.join(DATA_DIR, 'fix-paths.mjs');
  if (fs.existsSync(fixPathsScript)) {
    fixPathsOutput = execFileSync(process.execPath, [fixPathsScript], { cwd: PROJECT_ROOT, encoding: 'utf8' });
  }
  const extraUpdatedPaths = fs.existsSync(dbFile) ? rewriteDataPathsFallback(dbFile, DATA_DIR) : 0;

  // Kiểm tra toàn vẹn db.assets & db.fbConcepts
  let assetsTotal = 0;
  let assetsFound = 0;
  let fbConceptsCount = 0;
  let fbPhotosTotal = 0;
  let fbPhotosFound = 0;
  let runsCount = 0;
  let audiosCount = 0;
  let shopeeHistoryCount = 0;

  if (fs.existsSync(dbFile)) {
    const db = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
    runsCount = (db.runs || []).length;
    audiosCount = (db.audios || []).length;
    shopeeHistoryCount = (db.shopeeHistory || []).length;
    for (const a of db.assets || []) {
      assetsTotal++;
      if (a?.path && fs.existsSync(a.path)) assetsFound++;
    }
    const concepts = db.fbConcepts || [];
    fbConceptsCount = concepts.length;
    for (const c of concepts) {
      for (const p of c.photos || []) {
        fbPhotosTotal++;
        if (p?.rawPath && fs.existsSync(p.rawPath)) fbPhotosFound++;
      }
    }
  }

  const preservedDirs = [...PROTECTED_TOP_DIRS].filter((d) => fs.existsSync(path.join(DATA_DIR, d)));
  console.log(JSON.stringify({
    ok: true,
    zipFile: zipPath,
    backupFile,
    ...extractInfo,
    extraUpdatedPaths,
    assetsFound,
    assetsTotal,
    assetsMissing: assetsTotal - assetsFound,
    fbConceptsCount,
    fbPhotosFound,
    fbPhotosTotal,
    fbPhotosMissing: fbPhotosTotal - fbPhotosFound,
    runsCount,
    audiosCount,
    shopeeHistoryCount,
    preservedDirs,
    fixPathsSummary: fixPathsOutput.trim().split(/\r?\n/).slice(0, 6),
  }, null, 2));
}

main();
