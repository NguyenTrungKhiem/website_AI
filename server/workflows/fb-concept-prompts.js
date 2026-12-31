// Bộ ghép prompt ĐỘC LẬP 100% dành riêng cho "Sao chép Concept FB" (Nữ & Nam).
// Tách biệt hoàn toàn khỏi logic "full-body từ đầu đến chân" của module "Ảnh model mặc đồ" (anh-model-schema.js):
// - Nếu ảnh Concept gốc cắt cận / bán thân / ngang đùi -> khoá cứng đường cắt đáy theo mốc nền & cấm lùi máy ảnh hay vẽ thừa gấu váy/chân.
// - Nếu ảnh Concept gốc là toàn thân -> hiển thị đủ đầu tới chân & giày hài hoà.
// - Tách riêng khối Biểu cảm khuôn mặt & Ánh mắt (ghi đè nụ cười/ánh mắt mặc định của ảnh mẫu #1).
// - Hỗ trợ Phụ kiện & Đạo cụ Concept gốc (quạt, túi, máy ảnh, điện thoại, ly cafe, kẹp hoa cài tóc, kính...) song song với sản phẩm túi xách nếu người dùng nạp riêng.
import { SLOT_ORDER, MODEL_OUTFIT_SLOTS, STYLE_PRESETS } from './anh-model-schema.js';

function conceptGarmentRoleInstruction(gender, slot, imgNum, items, { showFullLength = true } = {}) {
  switch (slot) {
    case 'set':
      return showFullLength
        ? `image ${imgNum} = COMPLETE MATCHING OUTFIT SET (one image containing both top and ${gender === 'female' ? 'skirt/trousers' : 'trousers'}): reproduce BOTH pieces faithfully (exact colors, prints, fabric, neckline, straps/sleeves, waist, length and cut).`
        : `image ${imgNum} = COMPLETE MATCHING OUTFIT SET: reproduce ONLY the upper and mid-body portions visible inside this cropped framing faithfully (exact colors, prints, fabric sheen, neckline, collar, straps/sleeves, waist tailoring), allowing everything below the bottom crop line to continue naturally past and exit below the bottom frame edge — NEVER shrink the subject or zoom out to reveal lower trouser/skirt hems.`;
    case 'dress':
      if (items.top) {
        const topImgNum = 2 + SLOT_ORDER.filter((k) => items[k]).indexOf('top');
        return showFullLength
          ? `image ${imgNum} = SKIRT / LOWER PIECE: reproduce this exact skirt faithfully (pattern, pleats/cut, fabric, length) paired together with the top from image ${topImgNum}.`
          : `image ${imgNum} = SKIRT / LOWER PIECE: reproduce ONLY the visible upper waist/hip section of this skirt faithfully paired with the top from image ${topImgNum}, letting the lower skirt continue past and be cleanly cropped off by the bottom frame edge.`;
      }
      return showFullLength
        ? `image ${imgNum} = DRESS or SKIRT: if image ${imgNum} is a full dress/gown/jumpsuit, wear ONLY this exact dress cleanly down toward the hem; if it is a standalone skirt (with no upper garment attached), keep the skirt 100% exact and pair it with a stylish, complementary women's top/blouse.`
        : `image ${imgNum} = DRESS or SKIRT (CROPPED FRAMING): reproduce the exact upper bodice, collar/neckline, frog buttons/piping, sleeves, waist tailoring, fabric sheen, color tone, and pattern/print of this dress/skirt faithfully onto the upper and mid body; allow the lower skirt to continue naturally past and get cleanly sliced off by the bottom frame edge at the target crop line — NEVER pull the camera backward, zoom out, or shrink the subject to fit the lower dress hem inside the frame.`;
    case 'top':
      return `image ${imgNum} = TOP (shirt/blouse/t-shirt/knit): reproduce this exact top faithfully (neckline, collar, sleeves, print, fabric sheen, fit and cropped/tucked/untucked proportions).`;
    case 'bottom':
      return showFullLength
        ? `image ${imgNum} = TROUSERS / PANTS / SHORTS: reproduce these exact bottoms faithfully (cut, wide/slim silhouette, waist height, wash/color, length and hem details).`
        : `image ${imgNum} = TROUSERS / PANTS / SHORTS (CROPPED FRAMING): reproduce ONLY the visible waist, hip, and upper-thigh portion above the target bottom crop line faithfully; allow the lower legs/pant hems to remain cropped below the bottom edge without zooming out.`;
    case 'jacket':
      return showFullLength
        ? `image ${imgNum} = OUTER JACKET / COAT: wear this exact jacket layered naturally over the outfit (slightly open/relaxed in front so the inner top remains visible, accurate collar, lapels, sleeves, buttons/zipper, fabric and length).`
        : `image ${imgNum} = OUTER JACKET / COAT: wear this exact outer jacket layered naturally over the inner outfit within this cropped framing, letting any portion below the target crop line exit naturally off the bottom border.`;
    case 'bag':
      return `image ${imgNum} = HANDBAG / PURSE: carry this exact product bag faithfully (same shape, size, hardware, strap and color) in hand, over the forearm or on the shoulder without obscuring garment details.`;
    default:
      return `image ${imgNum} = GARMENT: reproduce faithfully.`;
  }
}

function buildConceptGarmentAndProps({
  gender = 'female',
  items = {},
  blueprint = {},
  showFullLength = true,
  recreateConceptProps = true,
  autoBag = false,
}) {
  const presentSlots = SLOT_ORDER.filter((k) => items[k]);
  const isFemale = gender === 'female';
  const subjectLabel = isFemale
    ? 'the same woman photographed from several angles (use ONLY for facial structure and exact body build — completely IGNORE her default smile/camera gaze and old clothes from image 1)'
    : 'the same man photographed from several angles (use ONLY for facial structure and exact body build — completely IGNORE his default expression and old clothes from image 1)';

  const garmentDescs = presentSlots.map((slot, idx) => {
    const imgNum = idx + 2;
    const roleShort = MODEL_OUTFIT_SLOTS[gender]?.find((s) => s.key === slot)?.label || slot;
    return `image ${imgNum} = ${roleShort}`;
  });
  const bgImgNum = presentSlots.length + 2;
  const inputList = `Inputs, in exact order: image 1 = model identity sheet (${subjectLabel}); ${garmentDescs.join('; ')}; image ${bgImgNum} = the background scene.`;

  const garmentLines = presentSlots.map((slot, idx) => `- ${conceptGarmentRoleInstruction(gender, slot, idx + 2, items, { showFullLength })}`);
  const missingLines = [];
  const hasTopOrDressOrSet = !!(items.set || items.top || items.dress);
  const hasLowerOrSet = !!(items.set || items.bottom || items.dress);

  if (!items.set) {
    if (!hasLowerOrSet) {
      missingLines.push(
        isFemale
          ? '- MISSING BOTTOM (not provided): dress her with stylish, well-fitted matching trousers, jeans or a skirt selected by AI to complement the provided top/jacket within the visible frame.'
          : '- MISSING TROUSERS (not provided): dress him with well-tailored matching trousers, chinos, jeans or shorts selected by AI to match the provided top/jacket within the visible frame.',
      );
    } else if (!items.top && !items.dress) {
      missingLines.push(
        isFemale
          ? '- MISSING TOP (not provided): dress her with a chic, flattering top/blouse/tee selected by AI that harmonizes cleanly with the provided bottoms/jacket.'
          : '- MISSING TOP (not provided): dress him with a clean, stylish shirt/t-shirt/polo/knitwear selected by AI that harmonizes with the provided trousers/jacket.',
      );
    }
  }
  if (!hasTopOrDressOrSet && !items.bottom && items.jacket) {
    missingLines.push(
      isFemale
        ? '- ONLY OUTER JACKET PROVIDED: style a clean inner top and matching bottoms selected by AI underneath the exact outer jacket.'
        : '- ONLY OUTER JACKET PROVIDED: style a sharp inner top and matching trousers selected by AI underneath the exact outer jacket.',
    );
  }
  if (isFemale && presentSlots.length === 1 && items.bag) {
    missingLines.push('- ONLY HANDBAG PROVIDED: style a cohesive chic women’s outfit (without outerwear) that pairs seamlessly with the exact handbag from image 2.');
  }

  const jacketRule = items.jacket
    ? '- OUTERWEAR RULE: Keep the exact jacket/coat provided as the ONLY outer layer.'
    : '- NO OUTERWEAR / NO JACKET (STRICT): Do NOT add any jacket, blazer, coat, cardigan, vest, overshirt or extra outer layer.';

  const outfitBlock = [
    `OUTFIT & GARMENT FIDELITY (${presentSlots.length} provided item${presentSlots.length > 1 ? 's' : ''}):`,
    'Reproduce every provided product faithfully onto the model’s exact body: exact color palette, pattern, print, fabric sheen/texture, neckline, straps/sleeves, waist cut and drape — wearing ONLY this target outfit and NEVER wearing image 1’s old clothing.',
    ...garmentLines,
    ...(missingLines.length ? ['AUTO-COMPLETED GARMENTS (ONLY for missing pieces):', ...missingLines] : []),
    jacketRule,
  ].join('\n');

  const rawPropsPrompt = String(blueprint?.propsPrompt || '').trim();
  const hasBagInConcept = Boolean(blueprint?.hasHandbagInOriginal);
  let propsBlock;

  if (isFemale && items.bag) {
    const bagImgNum = presentSlots.indexOf('bag') + 2;
    const bagRule = `PROPS & HANDBAG (PRODUCT PRIORITY): Carry ONLY the exact product handbag from image ${bagImgNum} naturally without hiding neckline/waist garment details.`;
    propsBlock = (recreateConceptProps !== false && rawPropsPrompt && !hasBagInConcept)
      ? `${bagRule}\nADDITIONAL CONCEPT STYLING PROPS: Also preserve the non-bag concept props/hair accessories: ${rawPropsPrompt}`
      : bagRule;
  } else if (recreateConceptProps !== false && rawPropsPrompt) {
    propsBlock = isFemale
      ? `CONCEPT PROPS & STYLING ACCESSORIES (REQUIRED): Faithfully recreate the exact props, handheld items, and styling/hair accessories from this concept blueprint (exact object type, aesthetic finish, scale, and finger grip): ${rawPropsPrompt}`
      : `CONCEPT PROPS & STYLING ACCESSORIES (REQUIRED): Faithfully recreate the exact concept props and accessories described here (keeping styling cleanly masculine with zero feminine purse): ${rawPropsPrompt}`;
  } else if (isFemale && autoBag === true) {
    propsBlock = 'PROPS & HANDBAG (AI-STYLED): Add ONE realistic chic women’s handbag (shoulder bag or mini structured purse) complementing the outfit without hiding neckline/waist details.';
  } else {
    propsBlock = isFemale
      ? 'PROPS & ACCESSORIES: Keep hands, hair, and shoulders free of extra bags, phones, fans, cameras, or unrequested props unless already part of the provided garment.'
      : 'PROPS & ACCESSORIES: Keep it clean and masculine (subtle watch or belt only if natural). Do NOT add any handbag, purse, phone, or unrequested handheld props.';
  }

  return { inputList, outfitBlock, propsBlock };
}

export const BASE_CONCEPT_RENDER_TEMPLATE_FEMALE = `Photorealistic editorial fashion concept photo recreated 1:1 in camera crop, foreground scale, facial expression, lighting, and mood from a reference concept blueprint, vertical 9:16 portrait format. {INPUT_LIST}

Output ONE single photograph of this woman (not a collage, not a sheet, not multiple views, not multiple people) wearing ONLY the provided target outfit inside the exact background scene.

{CROP_LOCK_HEADER}

BODY & STATURE — STRICT 1:1 BODY-PROPORTION LOCK: preserve her exact natural body build and hourglass proportions from image 1 faithfully — keep the exact full bust volume, narrow defined waist, full rounded hips and lower-body/thigh fullness, shoulder width, and natural arm/leg thickness shown in image 1, plus her exact facial bone structure (face shape, eyes, eyebrows, nose, lips, skin tone, hair color). Do NOT slim down, flatten, narrow, compress, or normalize her bust, waist-to-hip ratio, or hips into a generic skinny fashion model. Same woman and exact same silhouette, instantly recognizable.

{EXPRESSION_BLOCK}

{OUTFIT_BLOCK}

{FOOTWEAR_BLOCK}

{PROPS_BLOCK}

{POSE_BLOCK}
{VIBE_BLOCK}
{SCENE_BLOCK}

{CAMERA_BLOCK}

Do not add text, logos, watermarks, captions, extra people or mannequins. Hands, fingers, and eye irises must look natural.
{prompt}`;

export const BASE_CONCEPT_RENDER_TEMPLATE_MALE = `Photorealistic editorial menswear concept photo recreated 1:1 in camera crop, foreground scale, facial expression, lighting, and mood from a reference concept blueprint, vertical 9:16 portrait format. {INPUT_LIST}

Output ONE single photograph of this man (not a collage, not a sheet, not multiple views, not multiple people) wearing ONLY the provided target outfit inside the exact background scene.

{CROP_LOCK_HEADER}

BODY & IDENTITY — strict rule: preserve his exact body build, shoulder breadth, chest/torso-to-leg ratio, and facial structure from image 1 (jawline, eyes, eyebrows, nose, lips, skin tone, hair color). Do NOT slim, bulk up, elongate, or change his head-to-body ratio. Same man, instantly recognizable.

{EXPRESSION_BLOCK}

{OUTFIT_BLOCK}

{FOOTWEAR_BLOCK}

{PROPS_BLOCK}

{POSE_BLOCK}
{VIBE_BLOCK}
{SCENE_BLOCK}

{CAMERA_BLOCK}

Do not add text, logos, watermarks, captions, extra people or mannequins. Hands, fingers, and eye irises must look natural.
{prompt}`;

/**
 * Ghép prompt render RIÊNG BIỆT cho Concept Facebook:
 * 1) Khoá cứng khung cắt & tỷ lệ tiền cảnh theo mốc vật thể trên nền (`bottomCropBoundary` + `cameraPrompt`) — không bao giờ kéo lùi máy để vẽ hết gấu váy khi ảnh cắt đùi/eo.
 * 2) Tách riêng khối biểu cảm khuôn mặt & ánh mắt (`expressionPrompt`) — ép ghi đè nụ cười mặc định của ảnh mẫu #1.
 * 3) Tái hiện chính xác phụ kiện & đạo cụ Concept (`propsPrompt`: túi, quạt, máy ảnh, điện thoại, kẹp hoa tóc, ly cafe...) hoặc ưu tiên ảnh túi sản phẩm của shop.
 */
export function buildFbConceptRenderPrompt({
  gender = 'female',
  items = {},
  blueprint = {},
  stylePreset = '',
  outfitStyle = '',
  recreateConceptProps = true,
  autoBag = false,
  baseTemplate = '',
  slideIndex = 0,
}) {
  const isFemale = gender === 'female';
  const shotType = String(blueprint?.shotType || 'full_body');
  const postureType = String(blueprint?.postureType || 'standing');
  const showFullFootwear = typeof blueprint?.showFullFootwear === 'boolean' ? blueprint.showFullFootwear : (shotType === 'full_body');
  const isFullBody = shotType === 'full_body' && showFullFootwear;

  const { inputList, outfitBlock, propsBlock } = buildConceptGarmentAndProps({
    gender,
    items,
    blueprint,
    showFullLength: isFullBody,
    recreateConceptProps,
    autoBag,
  });

  const defaultCropDesc = isFullBody
    ? 'full body from top of head down to shoes with a slight floor margin at the bottom edge'
    : shotType === 'waist_up'
      ? 'waist/hip level — lower hips, knees, skirt/dress hem, and feet MUST remain 100% cropped below the bottom edge'
      : shotType === 'close_up'
        ? 'chest/shoulder portrait level — torso below mid-chest, hips, and legs MUST remain 100% cropped below the bottom edge'
        : 'upper-to-mid thigh level — knees, lower dress/skirt hem, calves, and feet MUST remain 100% outside below the bottom frame edge';
  const bottomCropBoundary = String(blueprint?.bottomCropBoundary || '').trim() || defaultCropDesc;

  const cropLockHeader = isFullBody
    ? `CAMERA FRAMING (FULL-BODY CONCEPT): Keep the full subject cleanly visible from head to shoes (${bottomCropBoundary}), scaled accurately against the background scene.`
    : `STRICT CAMERA CROP & FOREGROUND SCALE LOCK (${shotType.toUpperCase()} — NOT FULL BODY): Match the close-cropped foreground scale against background landmarks so the bottom border (Y=100%) cuts cleanly across: ${bottomCropBoundary}. Everything below this cutoff line MUST stay cropped off below the bottom border — DO NOT zoom out, push the subject backward toward mid-ground steps/floor, or shrink the figure to fit knees, lower dress hem, shins, or shoes into frame.`;

  const expressionText = String(blueprint?.expressionPrompt || '').trim()
    || 'Natural poised editorial expression matching the target pose, relaxed lips, and exact off-camera or camera-facing gaze.';
  const expressionBlock = `FACIAL EXPRESSION, EYE GAZE & MOOD (CRITICAL — OVERRIDE IMAGE 1 DEFAULT EXPRESSION): Take ONLY bone structure and facial features from image 1; COMPLETELY IGNORE and REPLACE image 1's default smile or direct lens stare with this exact target expression, lip state, brow relaxation, and gaze direction: ${expressionText}`;

  const footwearBlock = isFullBody
    ? (isFemale
        ? 'FOOTWEAR (AI-STYLED): Do NOT leave her barefoot. Generate realistic, fashionable women’s footwear (strappy heels, minimalist mules, pointed flats, Mary Janes, ankle boots or clean fashion sneakers) matching her outfit.'
        : 'FOOTWEAR (AI-STYLED): Do NOT leave him barefoot. Generate realistic, stylish men’s footwear (minimalist leather sneakers, retro trainers, suede loafers, derbies or boots) matching his outfit.')
    : `STRICT CROP BOUNDARY ENFORCEMENT: The lower legs, knees, calves, ankles, and shoes fall below "${bottomCropBoundary}" — keep them cropped OUTSIDE the bottom border and NEVER zoom out to draw shoes.`;

  const lookNo = Math.max(1, (Math.floor(Number(slideIndex) || 0) + 1));
  const poseText = String(blueprint?.posePrompt || '').trim()
    || `Natural ${postureType} fashion concept pose matching the reference framing cleanly.`;
  const sceneAnchor = String(blueprint?.sceneAnchor || '').trim();
  const poseBlock = [
    `POSE & BODY GEOMETRY (Slide #${lookNo} — ${postureType}, ${shotType}): ${poseText}`,
    sceneAnchor ? `SCENE DEPTH & PHYSICAL PLACEMENT: ${sceneAnchor}` : '',
    'Keep hands, fingers, and garment silhouette crisp and natural.',
  ].filter(Boolean).join('\n');

  const styleEntry = STYLE_PRESETS.find((s) => s.value === stylePreset)?.prompt || '';
  const presetText = [styleEntry, outfitStyle || ''].filter(Boolean).join('. ');
  const vibeBlock = presetText ? `\nSTYLING VIBE: ${presetText}.\n` : '';

  const sceneBlock = `SCENE: use the background image (last input image) faithfully — keep the exact location, architectural elements, text/pillars, objects, colors, and shadows. Scale the subject to align horizontally and vertically with the exact background landmarks described below (do NOT place a close foreground subject way back in the mid-ground). If the background image is not 9:16, extend it naturally to fill the vertical 9:16 frame.`;
  const cameraText = String(blueprint?.cameraPrompt || '').trim()
    || 'Balanced portrait framing matching the perspective, landmark alignment, and depth of field of the reference photo.';
  const lightingText = String(blueprint?.lightingPrompt || '').trim();
  const cameraBlock = [
    `CAMERA ANGLE, LANDMARK ALIGNMENT & FRAMING: ${cameraText}`,
    lightingText ? `LIGHTING & COLOR HARMONY: ${lightingText}` : '',
    !isFullBody ? `BOTTOM FRAME EDGE LOCK: Confirm bottom edge Y=100% cuts right at ${bottomCropBoundary}.` : '',
  ].filter(Boolean).join('\n');

  const fallbackTpl = isFemale ? BASE_CONCEPT_RENDER_TEMPLATE_FEMALE : BASE_CONCEPT_RENDER_TEMPLATE_MALE;
  let tpl = (baseTemplate || '').trim() || fallbackTpl;

  const isBackViewConcept = /\b(back view|from behind|facing away|turned away|rear view|quay lưng)\b/i.test(`${poseText} ${shotType}`);
  const hairRuleBlock = (isFemale && !isBackViewConcept)
    ? '\n\nHAIR PLACEMENT (STRICT — CLEAR FRONT OUTFIT VIEW): Keep all of her hair neatly draped behind her shoulders and back (or styled neatly up/behind her shoulders) — NEVER let hair strands, locks, or waves fall forward over her collarbone, chest, neckline, straps, buttons, embroidery, or the front of the outfit so the entire front garment design remains 100% unobstructed and clearly visible.'
    : '';

  // Tương thích ngược nếu người dùng đã lưu template tuỳ chỉnh ở phần Cài đặt trước đó
  if (tpl.includes('{OUTFIT_BLOCK}')) {
    if (!tpl.includes('{CROP_LOCK_HEADER}')) {
      tpl = `${cropLockHeader}\n\n${tpl}`;
    }
    if (!tpl.includes('{EXPRESSION_BLOCK}')) {
      tpl = tpl.replace('{OUTFIT_BLOCK}', `{EXPRESSION_BLOCK}\n\n{OUTFIT_BLOCK}`);
    }
    return tpl
      .replace(/\{INPUT_LIST\}/g, inputList)
      .replace(/\{CROP_LOCK_HEADER\}/g, cropLockHeader)
      .replace(/\{EXPRESSION_BLOCK\}/g, expressionBlock + hairRuleBlock)
      .replace(/\{OUTFIT_BLOCK\}/g, outfitBlock)
      .replace(/\{FOOTWEAR_BLOCK\}/g, footwearBlock)
      .replace(/\{PROPS_BLOCK\}/g, propsBlock)
      .replace(/\{HANDBAG_BLOCK\}/g, propsBlock)
      .replace(/\{POSE_BLOCK\}/g, poseBlock)
      .replace(/\{VIBE_BLOCK\}/g, vibeBlock)
      .replace(/\{SCENE_BLOCK\}/g, sceneBlock)
      .replace(/\{CAMERA_BLOCK\}/g, cameraBlock);
  }
  const hasUserTag = tpl.includes('{prompt}');
  const cleaned = tpl.replace(/\{prompt\}/g, '').trim();
  return `${cleaned}\n\n${inputList}\n\n${cropLockHeader}\n\n${expressionBlock}\n\n${outfitBlock}\n\n${footwearBlock}\n\n${propsBlock}\n\n${poseBlock}${vibeBlock}\n\n${sceneBlock}\n\n${cameraBlock}${hasUserTag ? '\n{prompt}' : ''}`;
}
