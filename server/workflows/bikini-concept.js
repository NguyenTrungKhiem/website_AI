// Quy trình "👙 Bikini Concept (ChatGPT cá nhân)" — bản tinh gọn 3 bước:
//   • Đầu vào chỉ gồm:
//       1) Ảnh Model đã mặc sẵn Bikini (tạo từ ChatGPT — bắt buộc)
//       2) Sản phẩm Shopee (tuỳ chọn — dùng để gắn tên, giá, link, hoa hồng khi xuất Excel DiamondShop)
//   • Bước 1 (background): Xoá người khỏi ảnh bối cảnh Concept FB — ưu tiên Google Flow (0 credit + cache 0s);
//     tấm nào bị Flow chặn/lỗi tự tạo thẻ chờ ChatGPT cá nhân (`background:cgpt:<idx>`).
//   • Bước 2 (render): Ghép ĐÚNG 2 ảnh [ảnh Model đã mặc sẵn Bikini, bối cảnh sạch] + blueprint 6 lớp an toàn
//     trên Chrome ChatGPT cá nhân (`waiting_manual`, 0% Cloudflare).
//   • Bước 3 (badge): In mã / logo, đồng bộ thư mục slide TikTok & xuất Excel DiamondShop.
import fs from 'node:fs';
import { db, save } from '../db.js';
import { getFbConcept, ensureConceptRawBgAsset } from '../facebookConcepts.js';
import { codedImagesOf, codedImagesStale, ensureCodedImages, productMetaOf } from '../productExport.js';
import { findExistingCleanedBackground, saveCleanedBackground } from '../cleanedBackgrounds.js';
import {
  BIKINI_STYLE_PRESETS,
  BIKINI_CLEAN_BG_PROMPT,
  BASE_BIKINI_RENDER_TEMPLATE,
  buildBikiniFinalRenderPrompt,
} from './bikini-prompts.js';

function resolveBikiniOutfits(run) {
  const list = Array.isArray(run?.inputs?.modelOutfits) ? run.inputs.modelOutfits : [];
  return list.map((o, idx) => ({
    id: String(o?.id || `s${idx + 1}_bikini`),
    items: o?.items || {},
    style: o?.style || '',
    fbPhotoId: o?.fbPhotoId || null,
    fbPhotoIndex: o?.fbPhotoIndex || null,
  }));
}

export default {
  id: 'bikini-concept',
  name: 'Bikini Concept (ChatGPT cá nhân)',
  icon: '👙',
  noVideo: true,
  tab: { group: 'fb-concept', title: 'Sao chép Concept FB', label: '👙 Bikini (ChatGPT)' },
  description: 'Quy trình tinh gọn cho đồ bơi / bikini (0% Cloudflare): bạn tự tạo sẵn ảnh Model mặc Bikini trên ChatGPT rồi nạp thẳng vào đây → tách nền Concept FB bằng Google Flow (tự tạo thẻ chờ ChatGPT nếu Flow chặn) → ghép ĐÚNG 2 ảnh [Model mặc sẵn Bikini, Bối cảnh sạch] vào N dáng Concept → gắn mã & xuất Excel.',
  fbConceptMode: { gender: 'bikini', analyzer: 'chatgpt-manual' },
  // Giữ cấu trúc modelOutfits (hidden: true) để productExport.js / Excel DiamondShop / in mã chạy tự nhiên
  // mà KHÔNG hiện 5 ô Bộ trang phục hay ShopBatchPanel trên giao diện.
  modelOutfits: {
    key: 'modelOutfits',
    gender: 'bikini',
    slots: [{ key: 'set', label: 'Sản phẩm Bikini', shortLabel: 'BIKINI' }],
    stylePresets: BIKINI_STYLE_PRESETS,
    hidden: true,
  },
  inputs: [
    { key: 'model', kind: 'bikini-model', label: '👙 Ảnh KOL đã mặc sẵn Bikini (tạo từ ChatGPT)', required: true },
    { key: 'product', kind: 'product', label: 'Sản phẩm Shopee (tuỳ chọn — bóc tên, giá, hoa hồng xuất Excel)', required: false },
  ],
  prompts: {
    background: {
      label: '1. Xoá người khỏi bối cảnh Concept (Google Flow ưu tiên · tự tạo thẻ chờ ChatGPT nếu bị chặn)',
      text: BIKINI_CLEAN_BG_PROMPT,
    },
    render: {
      label: '2. Ghép Model đã mặc sẵn Bikini (ảnh 1) vào bối cảnh sạch (ảnh 2)',
      text: BASE_BIKINI_RENDER_TEMPLATE,
    },
  },
  options: [
    {
      key: 'stylePreset',
      label: 'Phong cách ảnh tổng thể',
      options: BIKINI_STYLE_PRESETS.map(({ value, label }) => ({ value, label })),
      default: '',
    },
    { key: 'cleanBackground', label: 'Xoá người khỏi bối cảnh trước (ưu tiên Google Flow, có cache 0s)', default: true },
    { key: 'fallbackChatgptBg', label: 'Tự tạo thẻ chờ ChatGPT cá nhân xoá người cho riêng tấm bị Flow chặn/lỗi', default: true },
    { key: 'recreateConceptProps', label: 'Tự tái hiện phụ kiện mùa hè theo Concept gốc (mũ cói, kính râm, túi cói, ly nước...)', default: true },
    { key: 'saveAsModel', label: 'Lưu ảnh kết quả vào thư viện Model', default: false },
  ],

  prepareInputs(rawInputs = {}) {
    const modelId = String(rawInputs?.model || '').trim();
    if (!modelId || !db.assets.some((a) => a.id === modelId)) {
      throw new Error('Chọn ảnh Model đã mặc sẵn Bikini');
    }

    const conceptId = String(rawInputs?.fbConceptId || '').trim();
    const concept = getFbConcept(conceptId);
    if (!concept) throw new Error('Chưa chọn Concept Bikini trong kho');
    if (concept.gender !== 'bikini') {
      throw new Error(`Concept "${concept.title}" đang thuộc Kho ${concept.gender === 'male' ? 'Nam' : 'Nữ'}, không khớp tab Bikini.`);
    }

    const wantIds = Array.isArray(rawInputs?.fbPhotoIds) && rawInputs.fbPhotoIds.length
      ? new Set(rawInputs.fbPhotoIds.map((x) => String(x)))
      : null;
    const selectedPhotos = (concept.photos || []).filter((p) => (wantIds ? wantIds.has(p.id) : p.selected !== false));
    if (!selectedPhotos.length) {
      throw new Error('Concept Bikini đang chọn chưa có ảnh mẫu nào được tích chọn');
    }

    const productId = String(rawInputs?.product || '').trim();
    if (productId && !db.assets.some((a) => a.id === productId)) {
      throw new Error('Ảnh sản phẩm Shopee đã chọn không còn trong thư viện');
    }

    let assetsChanged = false;
    const fbSlideSnapshots = selectedPhotos.map((p) => {
      const prevBgId = p.rawBgAssetId;
      const rawAsset = ensureConceptRawBgAsset(concept, p);
      if (!rawAsset) {
        throw new Error(`Ảnh mẫu #${p.index} của Concept "${concept.title}" không còn tồn tại trên đĩa`);
      }
      if (prevBgId !== rawAsset.id) assetsChanged = true;
      return {
        photoId: p.id,
        index: p.index,
        rawBgAssetId: rawAsset.id,
        cleanedBgAssetId: p.cleanedBgAssetId || null,
        blueprint: structuredClone(p.blueprint || {}),
      };
    });
    if (assetsChanged) save();

    const metaAssetId = productId || modelId;
    const modelOutfits = fbSlideSnapshots.map((snap, idx) => ({
      id: `s${idx + 1}_bikini`,
      items: { set: metaAssetId },
      fbPhotoId: snap.photoId,
      fbPhotoIndex: snap.index,
    }));

    return {
      model: modelId,
      ...(productId ? { product: productId } : {}),
      fbConceptId: concept.id,
      fbConceptTitle: concept.title,
      fbOutfitMode: 'single',
      fbSlideSnapshots,
      backgrounds: fbSlideSnapshots.map((s) => s.rawBgAssetId),
      background: fbSlideSnapshots[0]?.rawBgAssetId || null,
      modelOutfits,
    };
  },

  stages: [
    // Bước 1: Làm sạch bối cảnh (Flow ưu tiên + cache 0s + tự fallback sang ChatGPT cá nhân cho riêng tấm bị Flow lỗi/chặn)
    {
      id: 'background',
      label: 'Tách bối cảnh (Flow → fallback ChatGPT)',
      when: (run) => run.options.cleanBackground !== false,
      async run(ctx) {
        const snaps = Array.isArray(ctx.inputs.fbSlideSnapshots) ? ctx.inputs.fbSlideSnapshots : [];
        if (!snaps.length) throw new Error('Thiếu danh sách ảnh bối cảnh Concept Bikini');

        ctx.state.assetIds ||= [];
        ctx.state.assetFroms ||= [];
        ctx.state.reused ||= [];
        ctx.state.engines ||= [];

        const concept = getFbConcept(ctx.inputs.fbConceptId);
        const allowFallback = ctx.run.options.fallbackChatgptBg !== false;

        let conceptUpdated = false;
        let waitingCount = 0;
        let failedCount = 0;
        let fallbackCount = 0;

        for (let idx = 0; idx < snaps.length; idx++) {
          const snap = snaps[idx];
          const rawAsset = ctx.asset(snap.rawBgAssetId);
          if (!rawAsset?.path || !fs.existsSync(rawAsset.path)) {
            throw new Error(`Ảnh mẫu Bikini #${snap.index || idx + 1} không còn trong thư viện`);
          }

          const flowKey = snaps.length === 1 ? 'background:bg' : `background:bg:${idx}`;
          const cgptKey = `background:cgpt:${idx}`;
          const existingFlowJob = ctx.job(flowKey);
          const existingCgptJob = ctx.job(cgptKey);

          if (!existingFlowJob && !existingCgptJob) {
            const cachedById = snap.cleanedBgAssetId
              ? db.assets.find((a) => a.id === snap.cleanedBgAssetId && a.path && fs.existsSync(a.path))
              : null;
            const cached = cachedById ? { asset: cachedById } : findExistingCleanedBackground(rawAsset);
            if (cached?.asset) {
              ctx.state.assetIds[idx] = cached.asset.id;
              ctx.state.assetFroms[idx] = cached.asset.path;
              ctx.state.reused[idx] = true;
              ctx.state.engines[idx] = 'cache';
              continue;
            }
          }

          let activeDoneJob = null;
          if (existingCgptJob) {
            fallbackCount++;
            if (existingCgptJob.status === 'done' && existingCgptJob.outputPath) {
              activeDoneJob = existingCgptJob;
              ctx.state.engines[idx] = 'chatgpt-fallback';
              if (ctx.run.stages?._jobs?.[flowKey]) delete ctx.run.stages._jobs[flowKey];
            } else if (existingCgptJob.status === 'failed') {
              failedCount++;
            } else {
              waitingCount++;
            }
          } else {
            const flowJob = ctx.ensureJob(flowKey, {
              type: 'image',
              imagePaths: [rawAsset.path],
              template: ctx.prompt('background'),
              videoLabel: `Nền Bikini #${snap.index || idx + 1} (Flow) – ${ctx.inputs.fbConceptTitle || 'Concept'}`,
              meta: { aspectRatio: '9:16', bgIndex: idx, fbPhotoId: snap.photoId },
            });

            if (flowJob.status === 'done' && flowJob.outputPath) {
              activeDoneJob = flowJob;
              ctx.state.engines[idx] = 'flow';
            } else if (flowJob.status === 'failed' && allowFallback) {
              const cgptJob = ctx.ensureJob(cgptKey, {
                type: 'image',
                imagePaths: [rawAsset.path],
                template: BIKINI_CLEAN_BG_PROMPT,
                videoLabel: `Nền Bikini #${snap.index || idx + 1} (ChatGPT cá nhân) – ${ctx.inputs.fbConceptTitle || 'Concept'}`,
                meta: {
                  aspectRatio: '9:16',
                  bgIndex: idx,
                  fbPhotoId: snap.photoId,
                  imageEngine: 'chatgpt-manual',
                  fallbackFromJobId: flowJob.id,
                },
              });
              fallbackCount++;
              if (cgptJob.status === 'done' && cgptJob.outputPath) {
                activeDoneJob = cgptJob;
                ctx.state.engines[idx] = 'chatgpt-fallback';
                if (ctx.run.stages?._jobs?.[flowKey]) delete ctx.run.stages._jobs[flowKey];
              } else if (cgptJob.status === 'failed') {
                failedCount++;
              } else {
                waitingCount++;
              }
            } else if (flowJob.status === 'failed') {
              failedCount++;
            } else {
              waitingCount++;
            }
          }

          if (activeDoneJob && activeDoneJob.outputPath && ctx.state.assetFroms[idx] !== activeDoneJob.outputPath) {
            const att = activeDoneJob.attempts.find((a) => a.outputPath === activeDoneJob.outputPath);
            const a = saveCleanedBackground({
              sourceAsset: rawAsset,
              outputPath: activeDoneJob.outputPath,
              flowTitle: att?.flowTitle || null,
              runId: ctx.run.id,
            });
            ctx.state.assetIds[idx] = a.id;
            ctx.state.assetFroms[idx] = activeDoneJob.outputPath;
            ctx.state.reused[idx] = false;
            snap.cleanedBgAssetId = a.id;

            const targetPhoto = concept?.photos?.find((p) => p.id === snap.photoId);
            if (targetPhoto && targetPhoto.cleanedBgAssetId !== a.id) {
              targetPhoto.cleanedBgAssetId = a.id;
              conceptUpdated = true;
            }
          }
        }

        if (conceptUpdated && concept) {
          concept.updatedAt = Date.now();
          save();
        }

        ctx.state.assetId = ctx.state.assetIds[0] || null;
        ctx.state.assetFrom = ctx.state.assetFroms[0] || null;

        if (waitingCount > 0) return 'waiting';
        if (failedCount > 0) return 'failed';

        const reusedCount = ctx.state.reused.filter(Boolean).length;
        const notes = [];
        if (reusedCount > 0) notes.push(`dùng lại ${reusedCount}/${snaps.length} nền sạch cache`);
        if (fallbackCount > 0) notes.push(`${fallbackCount} tấm chuyển sang ChatGPT cá nhân xoá người`);
        ctx.state.note = notes.length ? notes.join(' · ') : null;
        return 'done';
      },
    },

    // Bước 2: Ghép ĐÚNG 2 ảnh [Model đã mặc sẵn Bikini, bối cảnh sạch] trên ChatGPT cá nhân
    {
      id: 'render',
      label: 'Ghép vào N bối cảnh (ChatGPT cá nhân)',
      async run(ctx) {
        const snaps = Array.isArray(ctx.inputs.fbSlideSnapshots) ? ctx.inputs.fbSlideSnapshots : [];
        if (!snaps.length) throw new Error('Thiếu danh sách ảnh mẫu Concept Bikini');

        const modelPath = ctx.assetPath(ctx.inputs.model);
        if (!modelPath || !fs.existsSync(modelPath)) {
          throw new Error('Ảnh Model đã mặc sẵn Bikini không còn trong thư viện');
        }

        const cleanedIds = ctx.stages.background?.assetIds || [];
        const useClean = ctx.run.options.cleanBackground !== false;
        const outfits = resolveBikiniOutfits(ctx.run);
        const stylePreset = ctx.run.options.stylePreset || '';
        const recreateConceptProps = ctx.run.options.recreateConceptProps !== false;
        const customTemplate = ctx.prompt('render');
        const mainAssetId = ctx.inputs.product || ctx.inputs.model;
        const slideLabelBase = ctx.inputs.product ? ctx.assetName(ctx.inputs.product) : ctx.assetName(ctx.inputs.model);

        if (!ctx.state.countedUsage) {
          const concept = getFbConcept(ctx.inputs.fbConceptId);
          if (concept) {
            concept.usedCount = (Number(concept.usedCount) || 0) + 1;
            concept.lastUsedAt = Date.now();
            save();
          }
          ctx.state.countedUsage = true;
        }

        const jobs = snaps.map((snap, i) => {
          const bgId = (useClean && cleanedIds[i]) ? cleanedIds[i] : snap.rawBgAssetId;
          const bgPath = ctx.assetPath(bgId);
          if (!bgPath) throw new Error(`Bối cảnh Bikini slide #${i + 1} không còn trong thư viện`);

          const outfit = outfits[i] || { id: `s${i + 1}_bikini`, items: { set: mainAssetId } };
          // Hợp đồng ĐÚNG 2 ảnh: [ảnh 1 = Model đã mặc sẵn Bikini, ảnh 2 = Bối cảnh sạch từ Bước 1]
          const imagePaths = [modelPath, bgPath];
          const promptText = buildBikiniFinalRenderPrompt({
            blueprint: snap.blueprint || {},
            style: outfit.style || stylePreset,
            recreateConceptProps,
            hasBagProduct: false,
            customTemplate,
          });
          const jobKey = `render:${i}:${outfit.id}`;

          return ctx.ensureJob(jobKey, {
            type: 'image',
            imagePaths,
            template: promptText,
            videoLabel: `Slide ${i + 1} (Bikini #${snap.index}): ${slideLabelBase || 'Bikini'}`,
            meta: {
              imageEngine: 'chatgpt-manual',
              outfitId: outfit.id,
              outfitIndex: i,
              bgIndex: i,
              fbPhotoId: snap.photoId,
              fbPhotoIndex: snap.index,
              items: outfit.items,
              mainAssetId,
              kind: 'lookbook',
              aspectRatio: '9:16',
            },
          });
        });

        const saveKind = ctx.run.options.saveAsModel ? 'model' : 'lookbook';
        for (const job of jobs) {
          if (job.status !== 'done' || !job.outputPath) continue;
          if (job.meta?.assetFrom === job.outputPath) continue;
          const mainAsset = ctx.asset(job.meta?.mainAssetId);
          const product = mainAsset ? productMetaOf(mainAsset) : null;
          const a = ctx.registerAsset(saveKind, job.outputPath, job.videoLabel, {
            fromJobId: job.id,
            outfitId: job.meta?.outfitId || null,
            outfitItems: job.meta?.items || null,
            imageEngine: 'chatgpt-manual',
            ...(product ? { product } : {}),
          });
          job.meta = { ...(job.meta || {}), assetId: a.id, assetFrom: job.outputPath };
        }
        return ctx.waitAll(jobs);
      },
    },

    // Bước 3: In mã / logo & xuất Excel DiamondShop
    {
      id: 'badge',
      label: 'In mã lên ảnh',
      when: (run) => codedImagesOf(run).some((c) => c.wanted || c.stale),
      async run(ctx) {
        await ensureCodedImages(ctx.run);
        return 'done';
      },
    },
  ],

  sync(run) {
    let changed = false;
    const jobsMap = run.stages?._jobs || {};
    const bgState = run.stages?.background;
    const snaps = Array.isArray(run.inputs?.fbSlideSnapshots) ? run.inputs.fbSlideSnapshots : [];
    if (bgState && run.options?.cleanBackground !== false && snaps.length) {
      bgState.assetIds ||= [];
      bgState.assetFroms ||= [];
      snaps.forEach((_, idx) => {
        const flowK = snaps.length === 1 ? 'background:bg' : `background:bg:${idx}`;
        const cgptK = `background:cgpt:${idx}`;
        const j = db.jobs.find((x) => x.id === jobsMap[cgptK]) || db.jobs.find((x) => x.id === jobsMap[flowK]);
        const aid = bgState.assetIds[idx];
        const from = bgState.assetFroms[idx];
        if (aid && j?.outputPath && from && from !== j.outputPath) {
          const a = db.assets.find((x) => x.id === aid);
          if (a && fs.existsSync(j.outputPath)) fs.copyFileSync(j.outputPath, a.path);
          bgState.assetFroms[idx] = j.outputPath;
          if (idx === 0) bgState.assetFrom = j.outputPath;
          changed = true;
        }
      });
    }
    if (codedImagesStale(run)) {
      run.stages ||= {};
      const st = (run.stages.badge ||= { status: 'pending' });
      if (st.status !== 'pending' && st.status !== 'running') {
        st.status = 'pending';
        changed = true;
      }
    }
    return changed;
  },
};
