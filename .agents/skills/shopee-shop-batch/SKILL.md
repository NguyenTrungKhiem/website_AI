---
name: shopee-shop-batch
description: >-
  Use this skill whenever the user runs a /shop command with a Shopee shop link and product keyword
  (e.g. "/shop https://shopee.vn/... /aodai", "/shop <url> /ao-so-mi nam 5", "/shop <url> /dam-lua"),
  or asks to automatically gather best-selling, non-duplicate Shopee products from a shop into
  Video Studio's "Ảnh model mặc đồ" module (Female or Male), auto-selecting kol-nu / kol-nam and
  next rotating backgrounds.
---

# Shopee Shop Batch Collector (`/shop`)

Automates fetching top-selling products matching any keyword from a Shopee shop using Playwright
(`data/shopee-chrome`), deduplicating strictly by Shopee `itemId` against previous history and existing
assets, resolving product images/prices/affiliate commission, auto-selecting `kol-nu` (Female) or
`kol-nam` (Male), picking the next sequential batch of non-overlapping backgrounds, and staging all
items into Video Studio's **Khay Chờ Làm Sạch** (`http://127.0.0.1:3001/`).

> **Safety Rule:** NEVER attempt to bypass, defeat, or solve a Shopee CAPTCHA or anti-bot gate. If
> Shopee requires login or manual verification (`needLogin` / `needVerification`), stop and tell the user
> the visible Shopee Chrome window has been opened so they can sign in or verify directly.

## Helper Script

Use [scripts/fetch-shop-batch.mjs](./scripts/fetch-shop-batch.mjs) to talk to the local Video Studio API (`http://127.0.0.1:3001`).

## Workflow Steps

1. **Ensure Video Studio backend is running** at `http://127.0.0.1:3001` (`npm run dev` or `npm start` if unreachable).
2. **Execute the batch collector** passing the user's command verbatim (you can add `--gender nam|nu` or `--count N` if inferred separately):
   ```powershell
   node .agents/skills/shopee-shop-batch/scripts/fetch-shop-batch.mjs "/shop https://shopee.vn/<shop> /aodai"
   ```
   Optional management flags:
   - `--status [anh-model|anh-model-nam]` — inspect resolved KOL (`kol-nu` / `kol-nam`) and next background rotation range (`#start–#end`).
   - `--history` — list previously recorded Shopee `itemId`s.
   - `--delete-history <itemId>` — remove an `itemId` from deduplication history so it can be fetched again.
   - `--reset-bg [anh-model|anh-model-nam]` — reset the tab's background rotation cursor back to `#1`.
3. **Check the script output:**
   - If `ok: false` and `reason` is `needLogin` or `needVerification`: stop immediately, relay the message to the user, and ask them to complete login/verification in the Shopee Chrome window before retrying.
   - If `ok: true`: present a concise Markdown summary showing:
     - Shop name, search keyword, gender tab (`Nữ` / `Nam`), number of duplicates skipped by `itemId`.
     - Auto-selected KOL (`kol-nu.jpg` / `kol-nam.jpg`) and rotating background range (e.g. `#1–#5 / 29`).
     - Table of fetched products (`#`, `itemId`, Tên sản phẩm, Lượt bán, Giá, Hoa hồng, Ô trang phục, Link SP).
     - Direct next step: open `http://127.0.0.1:3001/` → **Ảnh model mặc đồ**, click **✨ Làm sạch ảnh** on each card in **Khay Chờ Làm Sạch**, pick the cleaned result to auto-fill the outfits, and click **Chạy quy trình**.
