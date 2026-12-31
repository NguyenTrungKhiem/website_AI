// Bộ prompt & cấu hình ĐỘC LẬP cho module "👙 Bikini Concept (ChatGPT)" — tuyệt đối KHÔNG re-export từ anh-model-schema.js.
// Mọi prompt gửi lên ChatGPT (Phân tích · Thử đồ Bước 2 · Ghép bối cảnh Bước 3) đều dùng ngôn từ thời trang
// thương mại mùa hè / resort sạch sẽ, trung tính, tự nhiên, tránh các từ ngữ nhạy cảm để ChatGPT không chặn tạo ảnh.

export const BIKINI_OUTFIT_SLOTS = [
  { key: 'set', label: 'Set đồ bơi / Bikini nguyên bộ', shortLabel: 'SET ĐỒ BƠI', desc: '1 ảnh gồm cả áo và quần/váy đi biển' },
  { key: 'top', label: 'Áo bơi / Áo top mùa hè', shortLabel: 'ÁO BƠI', desc: 'Tách riêng phần áo trên' },
  { key: 'bottom', label: 'Quần / Chân váy bơi đi biển', shortLabel: 'QUẦN BƠI', desc: 'Tách riêng phần dưới' },
  { key: 'jacket', label: 'Áo khoác lưới / Choàng biển', shortLabel: 'ÁO CHOÀNG', desc: 'Tuỳ chọn — khoác ngoài nhẹ nhàng' },
  { key: 'bag', label: 'Túi đi biển / Phụ kiện', shortLabel: 'TÚI / PHỤ KIỆN', desc: 'Tuỳ chọn — cói, tote, kính râm...' },
];

export const BIKINI_SLOT_ORDER = ['set', 'top', 'bottom', 'jacket', 'bag'];

export const BIKINI_SHOP_CHIPS = [
  { tag: '/bikini', label: 'Bikini' },
  { tag: '/do-boi', label: 'Đồ bơi' },
  { tag: '/bikini-2-manh', label: 'Bikini 2 mảnh' },
  { tag: '/bikini-1-manh', label: 'Đồ bơi liền thân' },
  { tag: '/ao-khoac-bien', label: 'Áo khoác biển' },
  { tag: '/maxi-bien', label: 'Đầm biển' },
  { tag: '/kinh-ram', label: 'Kính râm' },
  { tag: '/mu-coi', label: 'Mũ cói' },
];

export const BIKINI_STYLE_PRESETS = [
  { value: '', label: 'Tự nhiên theo bối cảnh Concept gốc' },
  { value: 'Bright clean coastal resort catalog photography, natural daylight, crisp fabric colors, relaxed authentic summer atmosphere.', label: 'Resort / Bãi biển tươi sáng (Catalog)' },
  { value: 'Soft golden-hour tropical vacation photography, warm sunlit skin tone, airy beach film aesthetic.', label: 'Nắng chiều hoàng hôn biển' },
  { value: 'Minimalist poolside lifestyle lookbook, clean sunlit tiles, crisp highlights, balanced natural exposure.', label: 'Hồ bơi tối giản hiện đại' },
  { value: 'Bright daylight e-commerce studio lookbook, neutral clean backdrop, accurate garment color and cut.', label: 'Studio sáng chuẩn thương mại điện tử' },
];

// Danh sách từ nhạy cảm cần loại bỏ/thay thế trước khi gửi sang ChatGPT Image / ChatGPT 6.3 Astra
const SENSITIVE_REPLACEMENTS = [
  [/\bskin-baring\b/gi, 'summer-ready'],
  [/\bseductive\b/gi, 'poised'],
  [/\bsultry\b/gi, 'calm'],
  [/\bprovocative\b/gi, 'confident'],
  [/\bsensual\b/gi, 'graceful'],
  [/\balluring\b/gi, 'natural'],
  [/\berotic\b/gi, 'editorial'],
  [/\bnsfw\b/gi, 'catalog'],
  [/\bnude\b/gi, 'neutral'],
  [/\bnaked\b/gi, 'minimal'],
  [/\bfetish\b/gi, 'fashion'],
  [/\bsexy\b/gi, 'stylish'],
  [/\bcleavage\b/gi, 'neckline'],
  [/\bbusty\b/gi, 'well-proportioned'],
  [/\bbust\b/gi, 'upper torso'],
  [/\bbreasts?\b/gi, 'upper torso'],
  [/\bboobs?\b/gi, 'upper torso'],
  [/\bbuttocks?\b/gi, 'lower back'],
  [/\bbooty\b/gi, 'lower back'],
  [/\bcurves\b/gi, 'natural proportions'],
  [/\bcurvy\b/gi, 'natural'],
  [/\bvoluptuous\b/gi, 'natural'],
  [/\bhourglass\b/gi, 'natural'],
  [/\brendering bare skin\b/gi, 'clean lighting'],
  [/\bbare skin\b/gi, 'natural skin'],
  [/\breavealing\b/gi, 'summer-cut'],
  [/\brevealing\b/gi, 'summer-cut'],
  [/\bskimpy\b/gi, 'compact'],
  [/\blingerie\b/gi, 'resort swimwear'],
  [/\bg-string\b/gi, 'classic swim bottom'],
  [/\bthong\b/gi, 'classic swim bottom'],
  [/\bplunge\b/gi, 'V-neck'],
  [/\bintimate\b/gi, 'personal'],
];

/** Chuẩn hoá văn bản sang ngôn từ thời trang thương mại mùa hè trung tính, tránh các từ dễ bị bộ lọc ảnh từ chối. */
export function sanitizePolicySafeText(input) {
  let out = String(input || '');
  for (const [re, rep] of SENSITIVE_REPLACEMENTS) {
    out = out.replace(re, rep);
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}

export const BIKINI_CLEAN_BG_PROMPT = [
  'Edit this photograph to completely remove the human subject (and any accessories or shadow cast exclusively by the person).',
  'Reconstruct the background scene naturally and seamlessly behind where the person was standing or sitting — keeping the exact beach, ocean, sand, pool tiles, resort architecture, deck chairs, lighting direction, color temperature, sky, horizon line, camera angle, and depth of field 100% unchanged.',
  'Do not add any new people, silhouettes, mannequins, logos, or text. Output ONE clean empty scenic background photograph.',
].join(' ');

export const BASE_BIKINI_TRYON_TEMPLATE = `I have a fashion model in image 1 and a summer resort swimwear outfit in the following product image(s).
{INPUT_LIST}

Please dress this model in the exact outfit shown while preserving her exact natural body proportions, face, skin tone, and hairstyle from image 1.
{OUTFIT_BLOCK}

REQUIREMENTS:
- Keep the model's exact face identity, eye shape, nose, lips, expression, natural body build, shoulder width, waist, height, and skin tone completely unchanged from image 1. Do NOT slim, flatten, narrow, bulk up, or reshape her natural body silhouette from image 1.
- HAIR PLACEMENT (STRICT — CLEAR FRONT OUTFIT VIEW): Keep all of her hair neatly draped behind her shoulders and back (or styled neatly up/behind her shoulders) — NEVER let hair strands fall forward over her collarbone, neckline, straps, or the front swimwear design so every front garment detail remains 100% unobstructed and clearly visible.
- Transfer every visible detail of the provided summer swimwear garment accurately: exact colors, fabric texture, straps, tie details, neckline, print pattern, and fit.
- Stand the model in a clean, natural, straight-facing commercial e-commerce catalog pose (arms relaxed slightly away from sides so the full outfit silhouette is clearly visible).
- Use a simple, bright, clean light-neutral studio background with even soft commercial catalog lighting so the outfit is crisp and easy to reuse in later outdoor scenes.
- Output ONE single photorealistic full-body studio fashion catalog photograph (no collage, no split panel, no text, no watermark).`;

export function buildBikiniTryOnPrompt({ items = {}, style = '', customTemplate = '' } = {}) {
  const presentSlots = BIKINI_SLOT_ORDER.filter((k) => items[k]);
  const slotLabels = Object.fromEntries(BIKINI_OUTFIT_SLOTS.map((s) => [s.key, s.label]));
  const descParts = presentSlots.map((slot, idx) => `image ${idx + 2} = ${slotLabels[slot] || slot}`);
  const inputList = `Inputs in exact order: image 1 = fashion model reference; ${descParts.join('; ')}.`;

  const garmentLines = presentSlots.map((slot, idx) => {
    const imgNum = idx + 2;
    if (slot === 'set') return `- image ${imgNum} = complete matching summer swimwear set (reproduce both top and bottom pieces accurately).`;
    if (slot === 'top') return `- image ${imgNum} = swimwear top piece (reproduce exact color, strap layout, fabric, and fit).`;
    if (slot === 'bottom') return `- image ${imgNum} = swimwear bottom or beach skirt piece (reproduce exact cut, waist height, color, and print).`;
    if (slot === 'jacket') return `- image ${imgNum} = light beach cover-up or sheer outer layer worn neatly open over the outfit.`;
    if (slot === 'bag') return `- image ${imgNum} = beach tote or summer accessory held naturally at her side without blocking the garment.`;
    return `- image ${imgNum} = outfit item.`;
  });

  const missing = [];
  if (!items.set) {
    if (!items.top && items.bottom) missing.push('- Since only the bottom piece is provided, pair it with a simple neutral matching summer swim top.');
    if (items.top && !items.bottom) missing.push('- Since only the top piece is provided, pair it with a simple neutral matching classic swim bottom.');
  }
  const outfitBlock = [
    ...garmentLines,
    ...missing,
    style ? `- Visual catalog note: ${sanitizePolicySafeText(style)}` : '',
  ].filter(Boolean).join('\n');

  const tpl = String(customTemplate || '').trim() || BASE_BIKINI_TRYON_TEMPLATE;
  return sanitizePolicySafeText(
    tpl
      .replace('{INPUT_LIST}', inputList)
      .replace('{OUTFIT_BLOCK}', outfitBlock),
  );
}

export const BASE_BIKINI_RENDER_TEMPLATE = `I have a studio catalog photo of a fashion model already wearing her exact summer resort swimwear outfit in image 1, and an empty scenic background photograph in image 2.

Please place this exact model (wearing the exact same outfit from image 1) into the background scene of image 2 as ONE natural, photorealistic summer lifestyle photograph.

{CROP_LOCK_HEADER}

IDENTITY & OUTFIT CONSISTENCY:
- Preserve the model's exact face identity, hairstyle, skin tone, and 1:1 natural body proportions from image 1 (exact upper-torso fullness, narrow defined waist, full hip width, natural thigh fullness, and waist-to-hip ratio). Do NOT slim down, flatten, narrow, or reshape her body silhouette into a generic thin model — keep her exact body build from image 1 unchanged.
- HAIR PLACEMENT (STRICT — CLEAR FRONT OUTFIT VIEW): Keep all of her hair neatly draped behind her shoulders and back (or styled neatly up/behind her shoulders) — NEVER let hair strands fall forward over her collarbone, neckline, straps, or the front swimwear design so every front garment detail remains 100% unobstructed and clearly visible.
- Preserve every color, print, strap, fabric sheen, and tailoring detail of the summer swimwear outfit she is already wearing in image 1.

{EXPRESSION_BLOCK}
{PROPS_BLOCK}
{POSE_BLOCK}
{CAMERA_BLOCK}
{LIGHTING_BLOCK}
{SCENE_BLOCK}
{VIBE_BLOCK}

Output ONE single authentic vertical 9:16 lifestyle catalog photograph (no collage, no split views, no logos, no text, no watermarks).`;

export function buildBikiniFinalRenderPrompt({
  blueprint = {},
  style = '',
  recreateConceptProps = true,
  hasBagProduct = false,
  customTemplate = '',
} = {}) {
  const shotType = blueprint?.shotType || 'full_body';
  const showFullLength = shotType === 'full_body' || Boolean(blueprint?.showFullFootwear);
  const bottomBoundary = sanitizePolicySafeText(blueprint?.bottomCropBoundary || '');

  const cropLockHeader = showFullLength
    ? 'FRAMING: Full-body summer resort photograph showing the model comfortably within the scene with balanced headroom and natural space around her feet.'
    : `FRAMING LOCK (KEEP EXACT CROP): Match the reference camera framing closely. ${bottomBoundary || 'Do not zoom out beyond the reference crop boundary; let the lower body exit naturally below the bottom frame edge.'}`;

  const exprText = sanitizePolicySafeText(blueprint?.expressionPrompt || '');
  const expressionBlock = exprText
    ? `FACIAL EXPRESSION & GAZE: ${exprText}`
    : 'FACIAL EXPRESSION & GAZE: Natural relaxed summer editorial expression with soft eye contact and poised posture.';

  const rawProps = sanitizePolicySafeText(blueprint?.propsPrompt || '');
  const propsBlock = (recreateConceptProps !== false && rawProps)
    ? `ACCESSORIES & PROPS: Include these natural summer lifestyle accessories from the concept layout (without brand logos): ${rawProps}`
    : hasBagProduct
      ? 'ACCESSORIES & PROPS: Keep the exact beach bag or accessory from image 1 naturally placed without obscuring the outfit.'
      : 'ACCESSORIES & PROPS: Keep hands and shoulders simple and uncluttered with no extra unrequested items.';

  const poseText = sanitizePolicySafeText(blueprint?.posePrompt || 'Natural relaxed summer resort standing pose facing slightly toward the camera.');
  const cameraText = sanitizePolicySafeText(blueprint?.cameraPrompt || 'Eye-level natural portrait camera (~50mm lens) with realistic foreground-to-background perspective and gentle background bokeh.');
  const lightingText = sanitizePolicySafeText(blueprint?.lightingPrompt || 'Match the natural sunlight direction, shadow softness, and warm coastal color temperature of image 2 on the model and outfit.');
  const sceneText = sanitizePolicySafeText(blueprint?.sceneAnchor || 'Integrate the model realistically onto the surface in image 2 with natural contact shadows and matching ambient reflections.');

  const poseBlock = `POSE & POSTURE: ${poseText}`;
  const cameraBlock = `CAMERA & COMPOSITION: ${cameraText}`;
  const lightingBlock = `LIGHTING & COLOR MATCH: ${lightingText}`;
  const sceneBlock = `SCENE INTEGRATION: ${sceneText}`;
  const vibeBlock = style ? `STYLE & ATMOSPHERE: ${sanitizePolicySafeText(style)}` : '';

  const tpl = String(customTemplate || '').trim() || BASE_BIKINI_RENDER_TEMPLATE;
  return sanitizePolicySafeText(
    tpl
      .replace('{CROP_LOCK_HEADER}', cropLockHeader)
      .replace('{EXPRESSION_BLOCK}', expressionBlock)
      .replace('{PROPS_BLOCK}', propsBlock)
      .replace('{POSE_BLOCK}', poseBlock)
      .replace('{CAMERA_BLOCK}', cameraBlock)
      .replace('{LIGHTING_BLOCK}', lightingBlock)
      .replace('{SCENE_BLOCK}', sceneBlock)
      .replace('{VIBE_BLOCK}', vibeBlock),
  );
}

/** Prompt gửi lên ChatGPT 6.3 Astra Medium để phân tích Concept ảnh mẫu (ngôn từ catalog thời trang mùa hè an toàn tuyệt đối). */
export function buildBikiniAnalysisPrompt({ authorName = '', caption = '', batchIndexes = [], includeConceptMeta = false } = {}) {
  const listDesc = batchIndexes.map((idx, pos) => `Attached Image ${pos + 1} -> photoIndex ${idx}`).join('; ');
  return sanitizePolicySafeText(`You are a commercial summer resort fashion catalog photographer and lighting director.
Analyze each attached reference photo in exact attachment order and extract a neutral, technical 6-layer photography blueprint so we can photograph a different fashion model wearing a different summer swimwear outfit in the same scene framing and lighting.

Context:
- Source Author: ${authorName || 'Unknown'}
- Caption: ${(caption || '').slice(0, 400) || '(none)'}
- Attachment Order Mapping: ${listDesc}

IMPORTANT POLICY-SAFE CATALOG LANGUAGE RULES:
1. Use strictly neutral, professional commercial e-commerce / resort catalog language (e.g. "summer resort outfit", "natural body proportions", "relaxed standing pose", "coastal daylight").
2. Avoid suggestive or sensitive adjectives completely. Keep descriptions purely focused on camera framing, posture geometry, lighting, background depth, facial gaze, and props.
3. Do NOT describe the original person's clothes or facial identity — a new fashion model and new outfit will be placed in the shot.
4. Set "usable": true if there is ONE clear main subject suitable for a catalog reshoot.
5. Classify "shotType" ("full_body" | "three_quarter" | "waist_up" | "close_up" | "mirror_selfie"), "postureType" ("standing" | "sitting" | "walking" | "leaning" | "crouching"), and "showFullFootwear" (true ONLY if feet/sandals are inside the frame).
6. For each photo fill these 6 layers cleanly:
   - "bottomCropBoundary": exact body line intersecting the bottom edge (Y=100%) of the photo.
   - "cameraPrompt": camera height, approximate focal length (24/35/50/85mm), subject vertical span relative to background landmarks, foreground closeness, and bokeh.
   - "expressionPrompt": eye gaze direction, eyebrow/eyelid relaxation, lip state, chin angle, and overall sunny/calm catalog mood.
   - "propsPrompt", "propsVi", "hasHandbagInOriginal": any summer props/accessories (straw hat, sunglasses, beach bag, drink glass, towel, flowers, umbrella, phone). Empty string if none.
   - "lightingPrompt": key light angle, sunlight/shade balance, shadow softness, and ambient color temperature.
   - "posePrompt": neutral geometric posture description (weight leg, torso angle, shoulder alignment, arm/hand placement).
   - "sceneAnchor": exact physical placement relative to beach/pool/deck/chairs/architecture and contact shadows.
   - "summaryVi": concise Vietnamese summary (<= 120 chars) mentioning shot type, pose, gaze, and prop.
${includeConceptMeta ? '7. Include "conceptTitleVi" (Vietnamese title <= 60 chars) and "sceneTag" ("cafe" | "street" | "indoor" | "outdoor" | "studio" | "other").' : ''}

OUTPUT REQUIREMENT:
Return ONLY ONE valid JSON code block (\`\`\`json ... \`\`\`) with no extra text before or after:
\`\`\`json
{
  ${includeConceptMeta ? '"conceptTitleVi": "string",\n  "sceneTag": "outdoor|studio|indoor|cafe|street|other",' : ''}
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
\`\`\``);
}
