// Nhà máy tạo định nghĩa quy trình "Sao chép Concept FB" tách biệt hoàn toàn cho Tab Nữ ('fb-concept-nu') và Tab Nam ('fb-concept-nam').
// Đọc Concept từ db.fbConcepts (đã bóc ảnh gốc + phân tích PhotoBlueprint bằng Gemini Vision),
// xoá người mẫu gốc (có cache tái sử dụng 0 giây), ghép Model + Trang phục người dùng theo từng góc chụp/dáng pose,
// in mã/logo và gom đúng N slide đăng TikTok Photo Mode.
import fs from 'node:fs';
import {
  SLOT_ORDER,
  MODEL_OUTFIT_SLOTS,
  STYLE_PRESETS,
  CLEAN_BACKGROUND_PROMPT,
  validateOutfitItems,
  resolveOutfitList,
} from './anh-model-schema.js';
import {
  BASE_CONCEPT_RENDER_TEMPLATE_FEMALE,
  BASE_CONCEPT_RENDER_TEMPLATE_MALE,
  buildFbConceptRenderPrompt,
} from './fb-concept-prompts.js';
import { db, save } from '../db.js';
import { getFbConcept, ensureConceptRawBgAsset } from '../facebookConcepts.js';
import { codedImagesOf, codedImagesStale, ensureCodedImages, productMetaOf } from '../productExport.js';
import { findExistingCleanedBackground, saveCleanedBackground } from '../cleanedBackgrounds.js';

function assetShortListLabel(ctx, outfit, gender) {
  const slots = MODEL_OUTFIT_SLOTS[gender] || MODEL_OUTFIT_SLOTS.female;
  const parts = SLOT_ORDER
    .filter((s) => outfit.items?.[s])
    .map((s) => {
      const sl = slots.find((x) => x.key === s);
      const name = ctx.assetName(outfit.items[s]);
      return `${sl?.shortLabel || s.toUpperCase()}: ${name}`;
    });
  return parts.join(' + ');
}

export function createFbConceptWorkflow(gender) {
  const isFemale = gender === 'female';
  const id = isFemale ? 'fb-concept-nu' : 'fb-concept-nam';
  const name = isFemale ? 'Sao chép Concept FB – Nữ' : 'Sao chép Concept FB – Nam';
  const slots = MODEL_OUTFIT_SLOTS[gender];

  return {
    id,
    name,
    icon: '📋',
    noVideo: true,
    tab: { group: 'fb-concept', title: 'Sao chép Concept FB', label: isFemale ? 'Nữ' : 'Nam' },
    description: isFemale
      ? 'Kho Concept Nữ riêng biệt từ bài đăng Facebook: giữ nguyên bối cảnh, dáng pose và cỡ cảnh/góc máy từng tấm của bài mẫu — chỉ cần chọn Model nữ + Trang phục, xuất 2K 0 credit + gom đúng N slide đăng TikTok.'
      : 'Kho Concept Nam riêng biệt từ bài đăng Facebook: giữ nguyên bối cảnh, dáng pose và cỡ cảnh/góc máy từng tấm của bài mẫu — chỉ cần chọn Model nam + Trang phục (khoá chuẩn đồ nam), xuất 2K 0 credit + gom đúng N slide đăng TikTok.',
    fbConceptMode: { gender },
    modelOutfits: {
      key: 'modelOutfits',
      gender,
      slots,
      stylePresets: STYLE_PRESETS,
    },
    inputs: [
      { key: 'model', kind: 'model', label: isFemale ? 'Ảnh model nữ toàn thân' : 'Ảnh model nam toàn thân', required: true },
    ],
    prompts: {
      background: { label: '1. Làm sạch bối cảnh bài FB (xoá người mẫu gốc, giữ nguyên khung cảnh)', text: CLEAN_BACKGROUND_PROMPT },
      render: {
        label: `2. Render model ${isFemale ? 'nữ' : 'nam'} theo Concept FB 2K ({INPUT_LIST}/{OUTFIT_BLOCK}/{FOOTWEAR_BLOCK}/{HANDBAG_BLOCK}/{POSE_BLOCK}/{SCENE_BLOCK}/{CAMERA_BLOCK} = tự điền theo từng ảnh FB)`,
        text: isFemale ? BASE_CONCEPT_RENDER_TEMPLATE_FEMALE : BASE_CONCEPT_RENDER_TEMPLATE_MALE,
      },
    },
    options: [
      {
        key: 'outfitMode',
        label: 'Cách phối trang phục trên Concept FB',
        options: [
          { value: 'single', label: '1 Bộ trang phục chụp trọn N dáng của Concept FB' },
          { value: 'multi', label: 'Nhiều bộ trang phục (ghép lần lượt vào N dáng)' },
        ],
        default: 'single',
        inline: true,
      },
      { key: 'stylePreset', label: 'Phong cách tổng thể (đồng bộ giày & chất ảnh)', options: STYLE_PRESETS.map(({ value, label }) => ({ value, label })), default: '' },
      { key: 'cleanBackground', label: 'Xoá người khỏi bối cảnh bài FB trước (tự dùng lại tức thì nếu Concept đã làm sạch trước đó)', default: true },
      { key: 'recreateConceptProps', label: 'Tự tái hiện phụ kiện & đạo cụ theo ảnh Concept gốc (quạt, máy ảnh, điện thoại, kẹp hoa cài tóc, ly cafe, túi...)', default: true },
      ...(isFemale
        ? [{ key: 'autoBag', label: 'Ép thêm túi xách AI kể cả khi ảnh Concept gốc tay không (nếu không nhập ảnh túi)', default: false }]
        : []),
      { key: 'saveAsModel', label: 'Lưu luôn ảnh kết quả thành ảnh model (để dùng cho quy trình video)', default: false },
    ],

    prepareInputs(rawInputs = {}, rawOptions = {}) {
      const conceptId = String(rawInputs?.fbConceptId || '').trim();
      const concept = getFbConcept(conceptId);
      if (!concept) throw new Error('Chưa chọn Concept Facebook trong kho');
      if (concept.gender !== gender) {
        throw new Error(`Concept "${concept.title}" đang thuộc Kho ${concept.gender === 'male' ? 'Nam' : 'Nữ'}, không khớp tab ${isFemale ? 'Nữ' : 'Nam'}`);
      }

      const wantIds = Array.isArray(rawInputs?.fbPhotoIds) && rawInputs.fbPhotoIds.length
        ? new Set(rawInputs.fbPhotoIds.map((x) => String(x)))
        : null;
      const selectedPhotos = (concept.photos || []).filter((p) => (wantIds ? wantIds.has(p.id) : p.selected !== false));
      if (!selectedPhotos.length) {
        throw new Error('Concept đang chọn chưa có ảnh mẫu nào được tích chọn');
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

      const hasAsset = (assetId) => db.assets.some((a) => a.id === assetId);
      if (!Array.isArray(rawInputs?.modelOutfits) || !rawInputs.modelOutfits.length) {
        throw new Error('Chọn ít nhất 1 bộ trang phục');
      }
      const baseOutfits = rawInputs.modelOutfits.map((entry, idx) => ({
        id: String(entry?.id || `o${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || `o${idx + 1}`,
        items: validateOutfitItems(gender, entry?.items || entry || {}, hasAsset),
        style: String(entry?.style || '').trim().slice(0, 200),
      }));

      const outfitMode = (rawInputs?.fbOutfitMode || rawOptions?.outfitMode) === 'multi' ? 'multi' : 'single';
      const modelOutfits = fbSlideSnapshots.map((snap, idx) => {
        const srcOutfit = outfitMode === 'single' ? baseOutfits[0] : baseOutfits[idx % baseOutfits.length];
        return {
          id: `s${idx + 1}_${srcOutfit.id}`.slice(0, 32),
          items: structuredClone(srcOutfit.items),
          ...(srcOutfit.style ? { style: srcOutfit.style } : {}),
          fbPhotoId: snap.photoId,
          fbPhotoIndex: snap.index,
        };
      });

      return {
        fbConceptId: concept.id,
        fbConceptTitle: concept.title,
        fbOutfitMode: outfitMode,
        fbSlideSnapshots,
        backgrounds: fbSlideSnapshots.map((s) => s.rawBgAssetId),
        background: fbSlideSnapshots[0]?.rawBgAssetId || null,
        modelOutfits,
      };
    },

    stages: [
      {
        id: 'background',
        label: 'Làm sạch bối cảnh bài FB',
        when: (run) => run.options.cleanBackground !== false,
        async run(ctx) {
          const snaps = Array.isArray(ctx.inputs.fbSlideSnapshots) ? ctx.inputs.fbSlideSnapshots : [];
          if (!snaps.length) throw new Error('Thiếu danh sách ảnh bối cảnh Concept FB');

          ctx.state.assetIds ||= [];
          ctx.state.assetFroms ||= [];
          ctx.state.reused ||= [];

          const concept = getFbConcept(ctx.inputs.fbConceptId);
          const jobsToWait = [];

          snaps.forEach((snap, idx) => {
            const rawAsset = ctx.asset(snap.rawBgAssetId);
            if (!rawAsset?.path || !fs.existsSync(rawAsset.path)) {
              throw new Error(`Ảnh mẫu FB #${snap.index || idx + 1} không còn trong thư viện`);
            }

            const jobKey = snaps.length === 1 ? 'background:bg' : `background:bg:${idx}`;
            const existingJob = ctx.job(jobKey);
            if (!existingJob) {
              const cachedById = snap.cleanedBgAssetId
                ? db.assets.find((a) => a.id === snap.cleanedBgAssetId && a.path && fs.existsSync(a.path))
                : null;
              const cached = cachedById ? { asset: cachedById } : findExistingCleanedBackground(rawAsset);
              if (cached?.asset) {
                ctx.state.assetIds[idx] = cached.asset.id;
                ctx.state.assetFroms[idx] = cached.asset.path;
                ctx.state.reused[idx] = true;
                return;
              }
            }

            const job = ctx.ensureJob(jobKey, {
              type: 'image',
              imagePaths: [rawAsset.path],
              template: ctx.prompt('background'),
              videoLabel: `Nền FB #${snap.index || idx + 1} – ${ctx.inputs.fbConceptTitle || 'Concept'}`,
              meta: { aspectRatio: '9:16', bgIndex: idx, fbPhotoId: snap.photoId },
            });
            jobsToWait.push({ job, idx, rawAsset, snap });
          });

          if (jobsToWait.length > 0) {
            const status = ctx.waitAll(jobsToWait.map((x) => x.job));
            if (status !== 'done') return status;

            let conceptUpdated = false;
            for (const { job, idx, rawAsset, snap } of jobsToWait) {
              if (!job.outputPath || ctx.state.assetFroms[idx] === job.outputPath) continue;
              const att = job.attempts.find((a) => a.outputPath === job.outputPath);
              const a = saveCleanedBackground({
                sourceAsset: rawAsset,
                outputPath: job.outputPath,
                flowTitle: att?.flowTitle || null,
                runId: ctx.run.id,
              });
              ctx.state.assetIds[idx] = a.id;
              ctx.state.assetFroms[idx] = job.outputPath;
              ctx.state.reused[idx] = false;
              snap.cleanedBgAssetId = a.id;

              const targetPhoto = concept?.photos?.find((p) => p.id === snap.photoId);
              if (targetPhoto && targetPhoto.cleanedBgAssetId !== a.id) {
                targetPhoto.cleanedBgAssetId = a.id;
                conceptUpdated = true;
              }
            }
            if (conceptUpdated && concept) {
              concept.updatedAt = Date.now();
              save();
            }
          }

          ctx.state.assetId = ctx.state.assetIds[0] || null;
          ctx.state.assetFrom = ctx.state.assetFroms[0] || null;
          const reusedCount = ctx.state.reused.filter(Boolean).length;
          ctx.state.note = reusedCount > 0
            ? `Dùng lại ${reusedCount}/${snaps.length} nền sạch từ Kho Concept`
            : null;
          return 'done';
        },
      },
      {
        id: 'render',
        label: 'Render model theo từng dáng FB',
        async run(ctx) {
          const model = ctx.assetPath(ctx.inputs.model);
          if (!model) throw new Error('Ảnh model không còn trong thư viện');

          const snaps = Array.isArray(ctx.inputs.fbSlideSnapshots) ? ctx.inputs.fbSlideSnapshots : [];
          if (!snaps.length) throw new Error('Thiếu danh sách ảnh mẫu Concept FB');

          const cleanedIds = ctx.stages.background?.assetIds || [];
          const useClean = ctx.run.options.cleanBackground !== false;
          const outfits = resolveOutfitList(ctx.run, gender);
          const baseTemplate = ctx.prompt('render');
          const stylePreset = ctx.run.options.stylePreset || '';
          const recreateConceptProps = ctx.run.options.recreateConceptProps !== false;
          const autoBag = isFemale ? Boolean(ctx.run.options.autoBag) : false;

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
            if (!bgPath) throw new Error(`Bối cảnh slide #${i + 1} không còn trong thư viện`);

            const outfit = outfits[i] || outfits[0];
            const presentSlots = SLOT_ORDER.filter((k) => outfit?.items?.[k]);
            if (!presentSlots.length) throw new Error(`Slide #${i + 1} chưa có ảnh trang phục`);
            const garmentPaths = presentSlots.map((k) => {
              const p = ctx.assetPath(outfit.items[k]);
              if (!p) throw new Error(`Ảnh món "${k}" của slide #${i + 1} không còn trong thư viện`);
              return p;
            });

            const imagePaths = [model, ...garmentPaths, bgPath];
            const promptText = buildFbConceptRenderPrompt({
              gender,
              items: outfit.items,
              blueprint: snap.blueprint || {},
              stylePreset,
              outfitStyle: outfit.style || '',
              recreateConceptProps,
              autoBag,
              baseTemplate,
              slideIndex: i,
            });
            const mainSlot = presentSlots[0];
            const mainAssetId = outfit.items[mainSlot];
            const jobKey = `render:${i}:${outfit.id}`;
            const labelSummary = assetShortListLabel(ctx, outfit, gender);

            return ctx.ensureJob(jobKey, {
              type: 'image',
              imagePaths,
              template: promptText,
              videoLabel: `Slide ${i + 1} (FB #${snap.index}): ${labelSummary || ctx.assetName(mainAssetId)}`,
              meta: {
                outfitId: outfit.id,
                outfitIndex: i,
                bgIndex: i,
                fbPhotoId: snap.photoId,
                fbPhotoIndex: snap.index,
                items: outfit.items,
                mainAssetId,
                kind: 'lookbook',
                aspectRatio: '9:16',
                imageQuality: '2K',
              },
            });
          });

          const saveKind = ctx.run.options.saveAsModel ? 'model' : 'lookbook';
          for (const job of jobs) {
            if (job.status !== 'done' || !job.outputPath) continue;
            if (job.meta?.assetFrom === job.outputPath) continue;
            const att = job.attempts.find((a) => a.outputPath === job.outputPath);
            const mainAsset = ctx.asset(job.meta?.mainAssetId);
            const product = mainAsset ? productMetaOf(mainAsset) : null;
            const a = ctx.registerAsset(saveKind, job.outputPath, job.videoLabel, {
              flowTitle: att?.flowTitle || null,
              fromJobId: job.id,
              outfitId: job.meta?.outfitId || null,
              outfitItems: job.meta?.items || null,
              ...(product ? { product } : {}),
            });
            job.meta = { ...(job.meta || {}), assetId: a.id, assetFrom: job.outputPath };
          }
          return ctx.waitAll(jobs);
        },
      },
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
          const k = snaps.length === 1 ? 'background:bg' : `background:bg:${idx}`;
          const j = db.jobs.find((x) => x.id === jobsMap[k]);
          const aid = bgState.assetIds[idx];
          const from = bgState.assetFroms[idx];
          if (aid && j?.outputPath && from && from !== j.outputPath) {
            const a = db.assets.find((x) => x.id === aid);
            if (a && fs.existsSync(j.outputPath)) {
              fs.copyFileSync(j.outputPath, a.path);
              a.flowTitle = j.attempts.find((x) => x.outputPath === j.outputPath)?.flowTitle || null;
            }
            bgState.assetFroms[idx] = j.outputPath;
            if (idx === 0) bgState.assetFrom = j.outputPath;
            for (const [rk, rid] of Object.entries(jobsMap)) {
              if (!rk.startsWith('render:')) continue;
              const rj = db.jobs.find((x) => x.id === rid);
              if (rj && (rj.meta?.bgIndex ?? 0) === idx) delete jobsMap[rk];
            }
            if (run.stages?.render && run.stages.render.status !== 'pending') {
              run.stages.render.status = 'pending';
            }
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
}
