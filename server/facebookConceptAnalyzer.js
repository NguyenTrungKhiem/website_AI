// Phân tích ảnh mẫu bài đăng Facebook bằng Playwright Gemini Web (mặc định Model Neon — chuyên sâu 4 lớp)
// hoặc Gemini API dự phòng (khách quan: không ép biến đổi ngôn ngữ hình thể theo giới tính).
// Trích xuất từng ảnh thành PhotoBlueprint: usable, shotType, postureType, showFullFootwear,
// cameraPrompt (góc máy/tiêu cự/cắt khung), lightingPrompt (hướng sáng/nhiệt màu/bóng đổ),
// posePrompt (giải phẫu từng khớp tay chân/ánh mắt), sceneAnchor (tiếp xúc vật lý/bóng tiếp xúc) & summaryVi.
import fs from 'node:fs';
import path from 'node:path';
import { callGeminiWithFallback } from './geminiFashion.js';
import { DEFAULT_GEMINI_WEB_URL, collectJsonCandidates, runGeminiWebPrompt } from './geminiWeb.js';
import { DEFAULT_CHATGPT_WEB_URL, runChatgptWebPrompt } from './chatgptWeb.js';
import { buildBikiniAnalysisPrompt, sanitizePolicySafeText } from './workflows/bikini-prompts.js';
import { db } from './db.js';

export const SCENE_TAGS = ['cafe', 'street', 'indoor', 'outdoor', 'studio', 'other'];
export const SHOT_TYPES = ['full_body', 'three_quarter', 'waist_up', 'close_up', 'mirror_selfie'];
export const POSTURE_TYPES = ['standing', 'sitting', 'walking', 'leaning', 'crouching'];

function mimeOf(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

function fileToInlinePart(filePath) {
  return {
    inlineData: {
      mimeType: mimeOf(filePath),
      data: fs.readFileSync(filePath).toString('base64'),
    },
  };
}

export function defaultBlueprintForPhoto(index = 1) {
  return {
    usable: true,
    skipReason: '',
    shotType: 'full_body',
    postureType: 'standing',
    showFullFootwear: true,
    bottomCropBoundary: '',
    cameraPrompt: 'Slightly low-angle full-body lookbook camera positioned around waist-to-hip height (~50mm natural portrait lens), keeping the full subject centered with clean headroom and natural depth of field.',
    expressionPrompt: 'Natural poised editorial expression with relaxed brows and authentic concept gaze.',
    propsPrompt: '',
    propsVi: '',
    hasHandbagInOriginal: false,
    lightingPrompt: 'Soft natural ambient daylight matching the environment direction with gentle fill light, realistic contact shadows, and faithful skin and fabric color temperature.',
    posePrompt: 'Natural relaxed standing lookbook pose facing toward the camera, weight shifted comfortably onto one leg, shoulders relaxed, arms and hands positioned naturally without blocking the garment.',
    sceneAnchor: 'Standing naturally on the ground surface in the background scene with realistic contact shadows and matching ambient lighting.',
    summaryVi: `Ảnh #${index}: Dáng đứng toàn thân tự nhiên (chưa phân tích Neon)`,
    analyzedBy: 'default',
    aiAnalyzed: false,
  };
}

export function normalizeBlueprint(raw, index = 1) {
  const fb = defaultBlueprintForPhoto(index);
  if (!raw || typeof raw !== 'object') return fb;
  const shotType = SHOT_TYPES.includes(raw.shotType) ? raw.shotType : fb.shotType;
  const postureType = POSTURE_TYPES.includes(raw.postureType) ? raw.postureType : fb.postureType;
  const usable = typeof raw.usable === 'boolean' ? raw.usable : true;
  const showFullFootwear = typeof raw.showFullFootwear === 'boolean'
    ? raw.showFullFootwear
    : (shotType === 'full_body');
  const aiAnalyzed = raw.aiAnalyzed !== false;

  return {
    usable,
    skipReason: usable ? '' : String(raw.skipReason || 'Không có nhân vật chính rõ ràng trong khung hình').trim().slice(0, 140),
    shotType,
    postureType,
    showFullFootwear,
    bottomCropBoundary: String(raw.bottomCropBoundary || '').trim().slice(0, 320),
    cameraPrompt: String(raw.cameraPrompt || fb.cameraPrompt).trim().slice(0, 1400),
    expressionPrompt: String(raw.expressionPrompt || (aiAnalyzed ? '' : fb.expressionPrompt)).trim().slice(0, 900),
    propsPrompt: String(raw.propsPrompt || '').trim().slice(0, 900),
    propsVi: String(raw.propsVi || '').trim().slice(0, 160),
    hasHandbagInOriginal: Boolean(raw.hasHandbagInOriginal),
    lightingPrompt: String(raw.lightingPrompt || '').trim().slice(0, 900),
    posePrompt: String(raw.posePrompt || fb.posePrompt).trim().slice(0, 1400),
    sceneAnchor: String(raw.sceneAnchor || fb.sceneAnchor).trim().slice(0, 900),
    summaryVi: String(raw.summaryVi || fb.summaryVi).trim().slice(0, 180),
    analyzedBy: String(raw.analyzedBy || (aiAnalyzed ? 'gemini-web:Neon' : 'default')).trim().slice(0, 60),
    aiAnalyzed,
  };
}

/** Tách JSON phân tích Concept từ phản hồi Gemini Web (hỗ trợ cả ```json và văn bản thô). */
export function parseConceptAnalysisJson(rawText, codeBlocks = []) {
  const candidates = collectJsonCandidates(rawText, codeBlocks);
  for (let i = candidates.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(candidates[i]);
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.photos)) {
        return parsed;
      }
    } catch {
      /* thử ứng viên tiếp theo */
    }
  }
  return null;
}

function buildAnalysisPrompt({ authorName = '', caption = '', batchIndexes = [], includeConceptMeta = false }) {
  const listDesc = batchIndexes.map((idx, pos) => `Attached Image ${pos + 1} -> photoIndex ${idx}`).join('; ');
  return `Phân tích ngay giúp tôi bộ ảnh mẫu đính kèm bên dưới theo đúng yêu cầu chi tiết sau đây nhé (trả lời thẳng và nhanh):

You are a master fashion photography director, cinematographer, facial-expression coach, prop stylist, lighting gaffer, and body-pose choreographer performing deep 6-layer reverse engineering of reference social concept photos.

Context:
- Source Author: ${authorName || 'Unknown'}
- Caption: ${(caption || '').slice(0, 500) || '(none)'}
- Attachment Order Mapping: ${listDesc}

CRITICAL EXCLUSION RULES:
1. Analyze EACH attached image objectively in the exact attachment order mapped above.
2. NEVER describe the original person's primary clothes (shirt, top, dress, qipao, skirt, trousers, coat, shoes) or facial bone structure/skin tone/hair color — a new model and new target outfit will replace them.
3. HOWEVER, you MUST analyze:
   (a) exact 2D background-landmark framing & bottom crop cutoff so the camera distance is reproduced 1:1,
   (b) detailed facial expression, eyelid/brow/lip tension, and eye-gaze direction, AND
   (c) ALL concept props and styling accessories (bags, folding/round fans, cameras, phones, drink cups, flowers, umbrellas, books, sunglasses/glasses, hats, floral hairpins/clips, jewelry).
4. Mark "usable": true ONLY if there is ONE clear main human subject whose pose, expression, and camera framing can be recreated. Mark "usable": false for pure objects/scenery/collages/dense crowds.
5. Classify "shotType" ("full_body" | "three_quarter" | "waist_up" | "close_up" | "mirror_selfie"), "postureType" ("standing" | "sitting" | "walking" | "leaning" | "crouching"), and "showFullFootwear" (true ONLY if shoes/feet are clearly inside the frame).

6. LAYER 1 — "bottomCropBoundary" & "cameraPrompt" (LANDMARK-LOCKED SCALE):
   - "bottomCropBoundary" (English, 1 concise exact sentence): Name the EXACT body line intersected by the very bottom edge (Y=100%) of the photo and explicitly state what lies outside below the frame (e.g. "Mid-thigh cutoff — bottom edge Y=100% slices directly across upper-to-mid thighs; knees, lower dress hem, shins, and feet are 100% cropped out below the frame", OR "Full body with shoes and ~5% stone pavement margin visible above the bottom edge").
   - "cameraPrompt" (English, 3-4 rich sentences): Measure the true vertical span from crown Y% down to Y=100% (if the subject touches the bottom edge Y=100%, measure accurately — e.g. crown at Y~8% down to Y=100% = ~92% vertical span, NOT an underestimated 65%!). Explicitly anchor the subject's crown, chin, shoulders, and hips horizontally against concrete visible background landmarks (e.g. pillars, calligraphy characters, window frames, stair edges, table heights) plus camera elevation, focal length feel (24/35/50/85mm), foreground closeness, and background bokeh.

7. LAYER 2 — "expressionPrompt" (DEDICATED FACIAL EXPRESSION, EYE GAZE & MOOD):
   - (English, 3-4 detailed sentences): Specify exact eye gaze vector (direct lens contact vs gazing ~20 degrees off-camera left/right vs serene downward look), upper/lower eyelid softness (dreamy half-relaxed lids, attentive wide gaze, eyes gently closed), eyebrow alignment, EXACT lip and mouth state ("lips softly relaxed and slightly parted ~2mm with zero smile", "gentle closed-lip smile", "serene neutral mouth", "bright open smile"), chin angle, and overall emotional mood/vibe.

8. LAYER 3 — "propsPrompt", "propsVi", "hasHandbagInOriginal" (CONCEPT PROPS & ACCESSORIES):
   - Inspect carefully for ANY handheld prop, carried bag, hair ornament, eyewear, headwear, or styling prop (e.g. handbag/tote/clutch, folding or silk round fan, camera, smartphone, coffee cup/tea glass, flower bouquet, umbrella, book, glasses/sunglasses, beret/hat, white floral hair clip / wooden hairpin).
   - If present:
     * "propsPrompt" (English, 2-3 sentences): Describe each prop/accessory (style, generic color/material with NO brand logos), exact placement on head/shoulder/hand, size relative to body, and exact finger contact.
     * "propsVi" (Vietnamese, <= 80 chars): concise label (e.g. "Kẹp hoa cài tóc trắng bên phải", "Quạt tròn lụa & túi kẹp nách").
     * "hasHandbagInOriginal": true ONLY if a handbag/purse/tote/backpack/clutch is present; otherwise false.
   - If NO handheld prop or distinctive styling accessory exists: set "propsPrompt": "", "propsVi": "", "hasHandbagInOriginal": false.

9. LAYER 4 — "lightingPrompt" (LIGHTING & COLOR HARMONY, English, 2-3 sentences): Key light direction/angle, shadow quality, fill bounce, color temperature, and skin/fabric highlight wrap.

10. LAYER 5 — "posePrompt" (BODY & LIMB GEOMETRY, English, 4-5 sentences): Weight-bearing leg, hip tilt, torso angle in degrees, shoulder slope, neck turn, left arm -> elbow -> wrist -> hand -> fingers, right arm -> elbow -> wrist -> hand -> fingers (plus how fingers hold any prop if present), leg stance.

11. LAYER 6 — "sceneAnchor" (PHYSICAL CONTACT & FOREGROUND/MIDGROUND DEPTH, English, 2-3 sentences): Exact foreground plane depth vs background elements, physical contact with furniture/architecture (if standing freely in close foreground near camera, explicitly state foreground closeness rather than pushing the subject back onto midground floor steps), and visible shadows.

12. "summaryVi" (Vietnamese, <= 125 chars): Summary mentioning shot framing, pose, facial gaze/mood, and notable prop if any.
${includeConceptMeta ? '13. Include "conceptTitleVi" (Vietnamese title <= 60 chars) and "sceneTag" ("cafe" | "street" | "indoor" | "outdoor" | "studio" | "other").' : ''}

OUTPUT REQUIREMENT:
Return ONLY ONE valid JSON code block (\`\`\`json ... \`\`\`) with zero conversational text before or after. Follow this exact schema:
\`\`\`json
{
  ${includeConceptMeta ? '"conceptTitleVi": "string",\n  "sceneTag": "cafe|street|indoor|outdoor|studio|other",' : ''}
  "photos": [
    {
      "photoIndex": ${batchIndexes[0] || 1},
      "usable": true,
      "skipReason": "",
      "shotType": "three_quarter",
      "postureType": "standing",
      "showFullFootwear": false,
      "bottomCropBoundary": "string",
      "cameraPrompt": "string",
      "expressionPrompt": "string",
      "propsPrompt": "string",
      "propsVi": "string",
      "hasHandbagInOriginal": false,
      "lightingPrompt": "string",
      "posePrompt": "string",
      "sceneAnchor": "string",
      "summaryVi": "string"
    }
  ]
}
\`\`\`

Phân tích ngay giúp tôi các ảnh đính kèm trên và trả về đúng 1 khối JSON hoàn chỉnh nhé.`;
}

/**
 * Phân tích danh sách ảnh đã tải của 1 bài post Facebook theo lô 4 ảnh/lần gọi.
 * - `engine = 'gemini-web'` (mặc định): mở Playwright ngầm tới Gemini Web (https://gemini.google.com/app) chọn Model Neon phân tích chuyên sâu 4 lớp.
 * - `engine = 'api'`: dự phòng dùng Generative Language API khi được chỉ định rõ.
 */
export async function analyzeFacebookConceptPhotos({
  photos = [],
  authorName = '',
  caption = '',
  engine = db.settings?.fbConceptAnalyzerEngine || 'gemini-web',
  modelName = db.settings?.fbConceptWebModel || 'Neon',
  thinkingLevel = db.settings?.fbConceptThinkingLevel || 'Trung bình',
  manualSubmit = true,
  geminiWebUrl = db.settings?.geminiWebUrl || DEFAULT_GEMINI_WEB_URL,
  chatgptWebUrl = db.settings?.chatgptWebUrl || DEFAULT_CHATGPT_WEB_URL,
  runWeb = null,
  policySafe = false,
  onProgress = () => {},
  apiKey = db.settings?.geminiApiKey || process.env.GEMINI_API_KEY || '',
  model = db.settings?.geminiModel || 'gemini-2.5-flash',
} = {}) {
  const validPhotos = (photos || []).filter((p) => p?.rawPath && fs.existsSync(p.rawPath));
  if (!validPhotos.length) {
    return { titleVi: authorName ? `Concept – ${authorName}` : 'Concept Facebook', sceneTag: 'other', blueprints: new Map(), analyzedBy: 'none' };
  }

  const isChatgptWeb = engine === 'chatgpt-web';
  const useWebEngine = isChatgptWeb || engine !== 'api';
  const effectiveModel = isChatgptWeb ? (modelName && modelName !== 'Neon' ? modelName : '6.3 Astra') : modelName;
  const effectiveThinking = isChatgptWeb ? (thinkingLevel && thinkingLevel !== 'Trung bình' ? thinkingLevel : 'Medium') : thinkingLevel;
  const webRunner = runWeb || (isChatgptWeb ? runChatgptWebPrompt : runGeminiWebPrompt);
  const cleanKey = String(apiKey || '').trim();
  const blueprints = new Map();
  let titleVi = '';
  let sceneTag = 'other';
  let resolvedAnalyzer = isChatgptWeb
    ? `chatgpt-web:${effectiveModel}`
    : (useWebEngine ? `gemini-web:${effectiveModel}` : `gemini-api:${model}`);

  if (!useWebEngine && !cleanKey) {
    for (const p of validPhotos) blueprints.set(p.index, defaultBlueprintForPhoto(p.index));
    return {
      titleVi: authorName ? `Concept – ${authorName}` : `Concept Facebook (${validPhotos.length} ảnh)`,
      sceneTag,
      blueprints,
      analyzedBy: 'default',
    };
  }

  const BATCH_SIZE = useWebEngine ? 5 : 4;
  for (let start = 0; start < validPhotos.length; start += BATCH_SIZE) {
    const chunk = validPhotos.slice(start, start + BATCH_SIZE);
    const includeMeta = start === 0;
    const promptText = (isChatgptWeb || policySafe)
      ? buildBikiniAnalysisPrompt({
          authorName,
          caption,
          batchIndexes: chunk.map((p) => p.index),
          includeConceptMeta: includeMeta,
        })
      : buildAnalysisPrompt({
          authorName,
          caption,
          batchIndexes: chunk.map((p) => p.index),
          includeConceptMeta: includeMeta,
        });

    if (useWebEngine) {
      let json = null;
      let usedModelLabel = effectiveModel;
      try {
        const webRes = await webRunner({
          filePaths: chunk.map((p) => p.rawPath),
          prompt: promptText,
          modelName: effectiveModel,
          thinkingLevel: effectiveThinking,
          manualSubmit,
          url: isChatgptWeb ? chatgptWebUrl : geminiWebUrl,
          timeoutMs: 300_000,
          expectJson: true,
          onProgress: (m) => onProgress?.(`[Lô ${Math.floor(start / BATCH_SIZE) + 1}] ${m}`),
        });
        usedModelLabel = webRes?.selectedModel || effectiveModel;
        resolvedAnalyzer = isChatgptWeb ? `chatgpt-web:${usedModelLabel}` : `gemini-web:${usedModelLabel}`;
        json = parseConceptAnalysisJson(webRes?.rawText, webRes?.codeBlocks);
        if (!json) {
          throw new Error(`${isChatgptWeb ? 'ChatGPT' : 'Gemini Web'} (${usedModelLabel}) chưa trả về đúng định dạng JSON phân tích.`);
        }
      } catch (err) {
        const msg = String(err?.message || '');
        if (/Chưa đăng nhập (?:Google|ChatGPT)|CAPTCHA|Cloudflare|xác minh|Không tìm thấy Chrome|Không (?:tìm )?thấy model|Không (?:tìm )?thấy nút đính kèm|Không (?:tìm )?thấy ô nhập prompt/i.test(msg)) {
          throw err;
        }
        console.warn(`[FB Concept Analyzer · ${isChatgptWeb ? 'ChatGPT Web' : 'Neon Web'}] Lỗi phân tích lô ${start + 1}:`, msg);
        for (const p of chunk) blueprints.set(p.index, defaultBlueprintForPhoto(p.index));
        continue;
      }

      if (includeMeta) {
        if (json?.conceptTitleVi) titleVi = String(json.conceptTitleVi).trim().slice(0, 80);
        if (SCENE_TAGS.includes(json?.sceneTag)) sceneTag = json.sceneTag;
      }
      const rows = Array.isArray(json?.photos) ? json.photos : [];
      chunk.forEach((p, pos) => {
        const matched = rows.find((r) => Number(r?.photoIndex) === p.index) || rows[pos] || null;
        const normalized = normalizeBlueprint({ ...matched, analyzedBy: resolvedAnalyzer, aiAnalyzed: true }, p.index);
        if (isChatgptWeb || policySafe) {
          for (const field of ['bottomCropBoundary', 'cameraPrompt', 'expressionPrompt', 'propsPrompt', 'lightingPrompt', 'posePrompt', 'sceneAnchor']) {
            if (normalized[field]) normalized[field] = sanitizePolicySafeText(normalized[field]);
          }
        }
        blueprints.set(p.index, normalized);
      });
    } else {
      const parts = [
        { text: promptText },
        ...chunk.map((p) => fileToInlinePart(p.rawPath)),
      ];

      try {
        const json = await callGeminiWithFallback({
          apiKey: cleanKey,
          primaryModel: model,
          contents: [{ role: 'user', parts }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.2,
          },
          timeoutMs: 35_000,
        });

        if (includeMeta) {
          if (json?.conceptTitleVi) titleVi = String(json.conceptTitleVi).trim().slice(0, 80);
          if (SCENE_TAGS.includes(json?.sceneTag)) sceneTag = json.sceneTag;
        }
        const rows = Array.isArray(json?.photos) ? json.photos : [];
        chunk.forEach((p, pos) => {
          const matched = rows.find((r) => Number(r?.photoIndex) === p.index) || rows[pos] || null;
          blueprints.set(p.index, normalizeBlueprint({ ...matched, analyzedBy: resolvedAnalyzer, aiAnalyzed: true }, p.index));
        });
      } catch (err) {
        console.warn(`[FB Concept Analyzer · API] Lỗi phân tích lô ${start + 1}:`, err.message);
        for (const p of chunk) blueprints.set(p.index, defaultBlueprintForPhoto(p.index));
      }
    }
  }

  if (!titleVi) {
    titleVi = authorName ? `${authorName} (${validPhotos.length} ảnh)` : `Concept Facebook (${validPhotos.length} ảnh)`;
  }
  return { titleVi, sceneTag, blueprints, analyzedBy: resolvedAnalyzer };
}
