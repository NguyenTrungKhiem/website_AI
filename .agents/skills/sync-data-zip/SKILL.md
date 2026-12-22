---
name: sync-data-zip
description: >-
  Use this skill whenever the user drops or mentions a data backup zip file inside `data/`
  (e.g. `web-video-data-2026-12-21.zip`, `web-video-data-*.zip`), or asks to extract/restore/sync
  data from their home computer / another machine and start Video Studio. Handles both zip layouts
  automatically (`data/...` prefix or root-level `db.json` layout), preserves local Chrome profiles,
  rewrites absolute paths in `data/db.json`, verifies asset & FB concept integrity, and restarts the app.
---

# Sync Data Zip (`web-video-data-*.zip`)

Restores a Video Studio portable data archive from `data/` onto the current machine cleanly with zero
manual explanation required from the user.

## Helper Script

Use [scripts/restore-data-zip.mjs](./scripts/restore-data-zip.mjs).

## Workflow Steps

1. **Stop running servers on ports `3001` and `5173`** (so nothing holds locks or stale in-memory state on `data/db.json`):
   ```powershell
   Get-NetTCPConnection -LocalPort 3001,5173 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
   ```
2. **Optional code sync** (only if working tree is clean and remote branch has newer commits matching the home machine):
   ```powershell
   git pull --ff-only origin (git rev-parse --abbrev-ref HEAD).Trim()
   ```
   If frontend files changed, run `npm run build`.
3. **Restore the zip into `data/`** (auto-detects whether zip entries start with `data/` or sit at zip root, backs up existing `data/db.json`, preserves `flow-chrome`, `fb-chrome`, `gemini-chrome`, `shopee-chrome`, `models`, and `.zip` files, and rewrites all absolute paths via `data/fix-paths.mjs`):
   ```powershell
   node .agents/skills/sync-data-zip/scripts/restore-data-zip.mjs <zip-filename>
   ```
   *(If `<zip-filename>` is omitted, the script automatically picks the newest `.zip` file in `data/`.)*
4. **Start backend & frontend as background daemons**:
   - Backend: `npm start` (`http://127.0.0.1:3001`)
   - Frontend: `npx vite` (`http://localhost:5173/`)
5. **Verify live API & report concise Vietnamese summary**:
   - Check `GET http://127.0.0.1:3001/api/state` and `GET http://127.0.0.1:3001/api/fb-concepts`.
   - Report: zip restored, layout detected (`data-prefix` vs `root-level`), counts (`assetsFound/assetsTotal`, `fbConceptsCount`, `fbPhotosFound/fbPhotosTotal`, `runsCount`, `audiosCount`, `shopeeHistoryCount`), backup file created, and confirmation that both `http://localhost:5173/` and `http://127.0.0.1:3001` are running.
