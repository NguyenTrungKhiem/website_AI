---
name: dance-patch-analyzer
description: >-
  Use this skill whenever the user runs /va (e.g. "/va", "/va <runId>", "/va auto"),
  or asks Antigravity directly to compare an AI Dancing V2V video against the original video,
  identify exact wrong/good timestamps, and patch only the broken segments using FFmpeg + 0-credit Flow grids.
---

# AI Dancing Direct Visual QA & Patch (`/va`)

Directly inspect side-by-side **`[VIDEO GỐC | VIDEO V2V]`** frames using Antigravity's own vision (`read_file`), nail exact `0.1s` error boundaries with a high-resolution zoom strip, push the verified `badSegments` directly into Video Studio (`http://127.0.0.1:3001`), and optionally enqueue 0-credit Flow `2×2` patch grids & 4-layer seamless 30fps stitching.

Zero external API keys and zero ChatGPT extension hops required.

## Helper CLI

Use [scripts/dance-patch-cli.mjs](./scripts/dance-patch-cli.mjs).

## Workflow Steps

1. **Resolve the target run** (`<runId>` if provided, otherwise latest completed `dancing` / `dancing-frames` run with a rendered video):
   ```powershell
   node .agents/skills/dance-patch-analyzer/scripts/dance-patch-cli.mjs latest
   ```
2. **Pass 1 — Full overview (`0.5s` step, `mode: 'agent'`):**
   ```powershell
   node .agents/skills/dance-patch-analyzer/scripts/dance-patch-cli.mjs sheets <runId> --step 0.5
   ```
   Call `read_file` on **every** returned path in `compareSheetPaths`. Note every timestamp where:
   - Arms, legs, torso angle, or dance trajectory clearly diverge from the left (original) frame.
   - Hands/fingers/face are distorted, flickering, or identity drifts.
   - Outfit color/silhouette breaks badly.
   Ignore tiny harmless lighting differences.
3. **Pass 2 — High-res zoom (`0.2s` step) for every suspect window:**
   ```powershell
   node .agents/skills/dance-patch-analyzer/scripts/dance-patch-cli.mjs zoom <runId> <start-0.4> <end+0.4> --step 0.2
   ```
   Call `read_file` on the returned `sheetPath` to lock exact start/end timestamps to `0.1s` (minimizing unnecessary Flow grid work while fully covering every bad frame).
4. **Push finalized analysis directly into Video Studio:**
   ```powershell
   node .agents/skills/dance-patch-analyzer/scripts/dance-patch-cli.mjs submit <runId> '{"summaryVi":"...","badSegments":[{"startSec":1.2,"endSec":2.1,"severity":"high","reason":"..."}]}'
   ```
   Then report a concise Vietnamese QA table in chat showing **Đúng ✅** and **Sai ❌** timestamp ranges with concrete reasons.
5. **Optional patch execution (when user specifies `/va auto` or confirms):**
   - Generate 0-credit Flow `2×2` patch grids:
     ```powershell
     node .agents/skills/dance-patch-analyzer/scripts/dance-patch-cli.mjs prepare <runId> --layout 2x2 --fps 10
     ```
   - Once all `gridJobs` are `done`, stitch seamlessly with 4 anti-lag layers (Optical Flow boundary bridge + Color Match + `xfade` 0.08s + original audio):
     ```powershell
     node .agents/skills/dance-patch-analyzer/scripts/dance-patch-cli.mjs stitch <runId> --smooth mci --fade 0.08
     ```
