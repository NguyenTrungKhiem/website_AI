// ---- Prompt mẫu cho từng bước ----

// Prompt mẫu sửa được ở Cài đặt. {prompt} = prompt riêng của từng lần tạo (không có thì nối vào cuối).
// Ảnh luôn gửi theo thứ tự: ảnh model -> ảnh sản phẩm (motion) | ảnh bối cảnh (thay bối cảnh), rồi tới video.
export const DEFAULT_MOTION_TEMPLATE = `[PROTOCOL: TOTAL_VISUAL_RECONSTRUCTION]
IDENTITY_FUSION (MULTI-VIEW): Using 3D skeletal motion transfer.
[CORE DIRECTIVE: SKELETAL_IDENTITY_ANCHORING]
1. KINETIC_PRIORITY: The rhythmic timing, speed, and spatial translation of the source video are SACROSANCT. Do not alter the dance path.
2. GEOMETRIC_RECONSTRUCTION: Sculpt the target face's bone structure (jawline, brow, eye sockets) EXACTLY as the reference photo.
3. MOTION_MAP: Anchor every facial pixel onto the source video's head-skeleton. The face must "slide" perfectly with the original dance movement.
4. IDENTITY_OVER_EXPRESSION: If there is a conflict, prioritize the static geometry of the reference face over the fluid expressions of the source.
5. SILENT_WORKFLOW: Ignore all audio data. No lip-sync or speech editing.

STRICT MOTION LOCK: Maintain 100% original skeletal movement. Zero spatial distortion. Keep limb and torso trajectories identical to source.
STRICT KOL/KOC BODY LOCK: Keep 1:1 the exact real body proportions, height, build, shoulders, bust/chest, waist, hips, thighs and head-to-body ratio of the reference KOL/KOC in image 1 in every frame; never slim, flatten, shrink, bulk up or copy the source video body's physique.
FINAL_OBJECTIVE: Transfer only the source movement onto the reference KOL/KOC's exact face and real body from image 1, wearing the reference outfit. The face, body proportions and outfit MUST match the reference photos while the motion matches the source.
{prompt}`;

export const DEFAULT_BACKGROUND_TEMPLATE = `Keep the person, their exact body proportions and silhouette, their motion, the product and the camera movement exactly the same as the input video.
Replace only the background and environment with the scene shown in the reference image, with matching lighting, shadows and perspective so it looks naturally filmed there.
{prompt}`;

// Tạo lại ảnh sản phẩm "sạch" từ ảnh gốc (vd. ảnh lấy từ Shopee có người mẫu / vật thể khác)
export const DEFAULT_PRODUCT_CLEAN_PROMPT = `Recreate a sharp, high-resolution product photo that is faithful to the provided reference image.
Keep the exact same product: same design, cut, color, pattern, fabric texture, print, logo and details. Do not redesign or alter it.
If the reference contains a person, mannequin, hands, or any other objects, text or props, remove them and show only the main product (usually a clothing item) by itself.
Present the product cleanly on a plain, neutral, evenly lit background, front view, fully visible, centered, with natural shadows and no cropping.`;

// Tạo ảnh mặt sau dựa trên ảnh mặt trước của trang phục
export const DEFAULT_BACK_VIEW_PROMPT = `Create a clean, photorealistic product photo of the BACK VIEW of the exact clothing garment shown in the reference image (front view).
Keep the exact same garment: same color, fabric, pattern, texture, neckline style from the back, sleeve length, hemline, and design language.
Show the back details naturally (e.g. back zipper, back seams, back cut, back buttons) faithful to the front garment's style.
If the reference contains a person, mannequin, hands, or any other objects, text or props, remove them and show only the back view of the garment by itself.
Present the back-view garment cleanly on a plain, neutral, evenly lit background, fully visible, centered, with natural shadows and no cropping.`;

// Tạo ảnh mặt sau cho món không phải quần áo (giày, túi, phụ kiện…) từ ảnh mặt trước
export const DEFAULT_ITEM_BACK_VIEW_PROMPT = `Create a clean, photorealistic product photo of the BACK VIEW of the exact item shown in the reference image (front view): the same item turned 180 degrees.
Keep the exact same item: same shape, color, material, texture, pattern, stitching, hardware, logo placement and proportions.
Show the back details naturally (e.g. heel counter and back tab of shoes, back panel, straps and zipper of a bag) faithful to the item's design.
If the reference contains a person, mannequin, hands, or any other objects, text or props, remove them and show only the back view of the item by itself.
Present it cleanly on a plain, neutral, evenly lit background, fully visible, centered, with natural shadows and no cropping.`;

// Làm sạch ảnh MẶT SAU (ảnh tải từ máy / lấy từ sàn còn dính người, tay, móc, chữ…): giữ đúng góc nhìn mặt sau, không lật về mặt trước
export const DEFAULT_BACK_CLEAN_PROMPT = `Recreate a sharp, high-resolution product photo that is faithful to the provided reference image, which shows the BACK VIEW of a product.
Keep the exact same product seen from the back: same design, cut, color, pattern, fabric texture, print, logo, seams, zipper and back details. Do not redesign or alter it, and do NOT turn it around to its front.
If the reference contains a person, mannequin, hands, hangers, or any other objects, text or props, remove them and show only the back view of the product by itself.
Present it cleanly on a plain, neutral, evenly lit background, back view, fully visible, centered, with natural shadows and no cropping.`;

// Câu khoá vóc dáng KOL/KOC 1:1 bắt buộc cho mọi job tạo ảnh / video có nhân vật.
export const KOL_BODY_LOCK_CLAUSE = (ref = 'image 1') =>
  `STRICT KOL/KOC BODY LOCK: Preserve 1:1 the exact real body proportions, stature, height, build, shoulder width, bust/chest, waist, hips, thigh/arm fullness, and head-to-body ratio of ${ref} in every frame; never slim, flatten, shrink, bulk up, elongate, reshape, or copy another person's body.`;

export const KOL_BODY_LOCK_SAFE_CLAUSE = (ref = 'image 1') =>
  `STRICT KOL/KOC BODY LOCK: Preserve 1:1 the exact natural body proportions, stature, height, shoulder width, waist-to-hip silhouette, limb proportions, and build of ${ref} in every frame; do not slim, flatten, shrink, bulk up, elongate, or reshape their natural build.`;

const HAS_KOL_BODY_LOCK_RE = /STRICT KOL\/KOC BODY LOCK|BODY-PROPORTION LOCK|Keep (?:her|his|the model'?s) (?:exact )?(?:real )?body|keep (?:his|her) real body|exact natural body (?:shape|proportions|build)|never slim(?:med)?,? flatten|do not slim,? flatten|never slim, flatten, shrink|1:1 natural body proportions from image 1/i;

/**
 * Đảm bảo prompt luôn chứa quy tắc giữ nguyên vóc dáng KOL/KOC 1:1 (không nhân đôi nếu prompt đã có).
 */
export function ensureKolBodyLock(prompt, { useAtImage1 = false, policySafe = false } = {}) {
  const base = String(prompt || '').trim();
  if (!base) return base;
  if (HAS_KOL_BODY_LOCK_RE.test(base)) return base;
  const ref = useAtImage1 ? '@Image1' : 'image 1';
  const clause = policySafe ? KOL_BODY_LOCK_SAFE_CLAUSE(ref) : KOL_BODY_LOCK_CLAUSE(ref);
  return `${base}\n${clause}`;
}

export function fillTemplate(template, userPrompt) {
  const p = (userPrompt || '').trim();
  const out = template.includes('{prompt}') ? template.replace('{prompt}', p) : `${template}\n${p}`;
  return out.trim();
}

// Flow hiểu ảnh tham chiếu theo thứ tự ảnh trong ô prompt nên không cần đánh nhãn từng ảnh
export function buildMotionPrompt({ userPrompt, raw, template }) {
  if (raw) return userPrompt;
  return fillTemplate(template || DEFAULT_MOTION_TEMPLATE, userPrompt);
}

export function buildBackgroundPrompt({ userPrompt, raw, template }) {
  if (raw) return userPrompt;
  return fillTemplate(template || DEFAULT_BACKGROUND_TEMPLATE, userPrompt);
}
