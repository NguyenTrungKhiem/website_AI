---
name: facebook-post-cloner
description: >-
  Use this skill whenever the user runs a /fb command with gender and Facebook post link(s)
  (e.g. "/fb nu https://www.facebook.com/share/p/...", "/fb nam https://www.facebook.com/share/p/...",
  "/fb nữ <url1> <url2>"), or asks to extract, analyze, or clone poses, camera angles, and scenes
  from Facebook posts into Video Studio's separated Female or Male Concept Library ("Sao chép Concept FB").
---

# Facebook Post Concept Cloner (`/fb`)

Automates scraping full-resolution photos from Facebook posts (via `data/fb-chrome`), analyzing each
photo's scene, camera framing/angle, lighting & color harmony, detailed pose anatomy, and physical contact anchor
objectively with **Playwright Gemini Web (`https://gemini.google.com/app`, Model `Neon`)** into a 4-layer `PhotoBlueprint`,
and storing them permanently into Video Studio's **strictly separated Concept Libraries**:
- **Kho Concept Nữ** (`fb-concept-nu` — `/fb nu ...` or `/fb nữ ...`)
- **Kho Concept Nam** (`fb-concept-nam` — `/fb nam ...`)

> **Safety Rule:** NEVER attempt to bypass, defeat, or solve a Facebook or Google CAPTCHA, security checkpoint,
> or anti-bot gate. If the script returns `needLogin` / `needVerification` (Facebook) or `needGeminiLogin` (Google Gemini Web),
> stop immediately and tell the user the visible Chrome window (`data/fb-chrome` or `data/gemini-chrome`) has been opened
> so they can log in or verify directly, then re-run the command.

## Helper Script

Use [scripts/clone-fb-post.mjs](./scripts/clone-fb-post.mjs) to talk to the local Video Studio API (`http://127.0.0.1:3001`).

## Workflow Steps

1. **Ensure Video Studio backend is running** at `http://127.0.0.1:3001` (`npm start` if unreachable).
2. **Execute the Concept Cloner** passing the user's `/fb nam|nu <links...>` command verbatim (always require explicit `nam` or `nu`; if the user omitted gender, ask whether it goes into **Kho Nam** or **Kho Nữ** before running):
   ```powershell
   node .agents/skills/facebook-post-cloner/scripts/clone-fb-post.mjs "/fb nu https://www.facebook.com/share/p/1D7VVBJTgr/"
   ```
   Optional management flags:
   - `--list [nam|nu]` — list stored Concepts in Kho Nam / Kho Nữ (with IDs, titles, photo counts, cached cleaned-bg status, and usage count).
   - `--status` / `--open-browser` — check or visibly open the Facebook Chrome window (`data/fb-chrome`) to log in once.
   - `--gemini-status` / `--open-gemini` — check or visibly open the Gemini Web Chrome window (`data/gemini-chrome`, `https://gemini.google.com/app`) to log in to Google once for Model `Neon`.
   - `--thinking <Cao|Trung bình>` — set Neon thinking depth (defaults to `Cao`).
   - `--preview` — allow unlogged-in cropped SSR preview fallback if explicitly requested.
3. **Check the script output:**
   - If `ok: false` and `needLogin`, `needVerification`, or `needGeminiLogin` is true: stop immediately, relay `message` to the user, and tell them to complete login/verification in the opened Chrome window before re-running `/fb ...`.
   - If `ok: true`: present a concise Vietnamese summary:
     - Target library (`Kho Concept Nữ` or `Kho Concept Nam`).
     - Concept ID, Title, Scene Tag, Total vs Selected photo count.
     - Table of each analyzed photo (`#`, Cỡ cảnh `shotType`, Tư thế `postureType`, Chọn/Bỏ, Mô tả `summaryVi`).
     - Direct next step: open Video Studio → **📋 Sao chép Concept FB** (tab **Nữ** or **Nam**), preview the collage card, pick Model + Trang phục (`1 Bộ đồ chụp trọn N dáng` or `Nhiều bộ`), and click **Chạy** (renders 2K images and auto-groups all $N$ images into 1 TikTok Slide post).
