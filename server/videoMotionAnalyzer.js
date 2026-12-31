// Sinh prompt phân tích chuyển động video gửi sang ChatGPT (qua Extension ChatGPT Helper),
// bóc tách JSON trả về, lọc từ ngữ an toàn cho Google Flow, và biên dịch thành prompt nhịp giây cho Flow.

const SHOT_TYPES = new Set(['medium-full', 'full-body', 'waist-up', 'close-up', 'back-view', 'medium', 'medium-wide', 'wide']);
const SETTING_TYPES = new Set(['cafe', 'street', 'indoor', 'outdoor', 'studio', 'mirror', 'boutique']);

export function fmtSec(t) {
  const n = Math.max(0, Number(t) || 0);
  return (Math.round(n * 10) / 10).toFixed(1);
}

/**
 * Quy đổi mọi hành động/danh từ đặc thù trang phục từ video gốc (cầm móc, vạt váy, dây áo, quần jean, áo khoác...)
 * sang ngôn ngữ chuyển động cơ thể trung tính để 1 chuyển động trong kho áp dụng được cho MỌI loại outfit.
 * Bảo toàn nguyên vẹn các placeholder `{MODEL}`, `{OUTFIT}`, `{BACK}`, `{BG}`, `{CODE}`.
 */
export function neutralizeGarmentTerms(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';

  // 1. Bảo vệ các placeholder để regex không đụng vào
  const tokens = [];
  s = s.replace(/\{(MODEL|OUTFIT2|OUTFIT|BACK2|BACK|BG|CODE|START|PART|DUR)\}/g, (m) => {
    const idx = tokens.length;
    tokens.push(m);
    return `__PLH_${idx}__`;
  });

  // 2. Đoạn mở đầu cầm móc / vung váy / đẩy đồ vào ống kính -> đứng tạo dáng đã mặc sẵn {OUTFIT}
  s = s
    .replace(/\b(?:holds?|lifting|lifts|raises?)\s+(?:the\s+)?hangers?\s+(?:of|with)\s+[^,.;]+/gi, 'stands poised already wearing the outfit')
    .replace(/\b(?:holds?|holding)\s+(?:a|one|the|two)?\s*(?:hanger|hangers)\b[^,.;]*/gi, 'stands poised already wearing the outfit')
    .replace(/\bswings?\s+(?:the\s+)?(?:dresses|skirts|garments|outfits)\b[^,.;]*/gi, 'shifts weight gently side-to-side')
    .replace(/\b(?:pushes?|pulls?)\s+(?:the\s+)?(?:dress|skirt|gown|garment|outfit)\s+(?:toward|in front of)\s+(?:the\s+)?(?:camera|body|her|him)[^,.;]*/gi, 'steps slightly closer with relaxed posture');

  // 3. CHỈ trung tính hóa tên bộ phận đặc thù loại trang phục (vd. "skirt hem", "dress straps")
  //    NHƯNG GIỮ NGUYÊN 100% động tác tay/cơ thể/phụ kiện thật (kéo khóa sau lưng, nhấc vạt, cài cúc, búi tóc, đeo bông tai, cài vòng tay...).
  s = s
    .replace(/(?<![\p{L}\p{N}])(?:skirt|dress|gown|áo\s+dài|ao\s+dai)\s+hem\b/giu, 'lower side fabric of the outfit')
    .replace(/\b(?:dress|shoulder)\s+straps?\b/gi, 'shoulder line of the outfit')
    .replace(/\bstraps?\b/gi, 'shoulder line')
    .replace(/(?<![\p{L}\p{N}])(?:áo\s+dài|ao\s+dai)(?![\p{L}\p{N}])/giu, 'the outfit');

  // 4. Thay thế danh từ loại trang phục cụ thể (giữ cụm từ chung "the outfit")
  s = s.replace(/\b(?:evening gown|ball gown|maxi dress|mini dress|midi dress|party dress|long dress|short dress|dress|dresses|gown|mini skirt|pleated skirt|long skirt|skirt|skirts|jeans|denim|trousers|pants|shorts|leggings|hoodie|sweater|blouse|cardigan|blazer|trench coat|coat|jacket|shawl|jumpsuit|romper)\b/gi, 'the outfit');

  // 5. Dọn lặp từ do thay thế
  s = s
    .replace(/\b(the|her|his|this|that|a|an)\s+the\s+outfit\b/gi, (_, det) => `${det} outfit`)
    .replace(/\bof\s+the\s+outfit\s+of\s+the\s+outfit\b/gi, 'of the outfit')
    .replace(/\bthe\s+the\s+/gi, 'the ')
    .replace(/\bher\s+her\s+/gi, 'her ')
    .replace(/\bhis\s+his\s+/gi, 'his ')
    .replace(/\s+/g, ' ')
    .trim();

  // 6. Khôi phục placeholder
  s = s.replace(/__PLH_(\d+)__/g, (_, i) => tokens[Number(i)] || '');
  return s;
}

/**
 * Làm sạch câu chữ tiếng Anh tránh các từ dễ bị bộ lọc Google Flow từ chối,
 * vẫn giữ trọn ngôn ngữ tạo dáng thời trang tự nhiên.
 */
export function sanitizeFlowMotionText(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  s = s
    .replace(/\b(sexy|seductive|sultry|provocative|sensual|erotic|nude|naked|lingerie|underwear|cleavage|breasts?|boobs?|buttocks?|ass)\b/gi, (m) => {
      const low = m.toLowerCase();
      if (low === 'cleavage') return 'neckline';
      if (low === 'breasts' || low === 'breast' || low === 'boobs' || low === 'boob') return 'upper torso';
      if (low === 'buttocks' || low === 'buttock' || low === 'ass') return 'back silhouette';
      return 'graceful';
    })
    .replace(/\b(watermark|tiktok logo|facebook logo|subtitles?|captions? overlay)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

/**
 * Tạo prompt chuẩn gửi cho ChatGPT kèm 1–2 ảnh Contact Sheet 4×4 có mốc giây.
 */
export function buildMotionAnalysisPrompt({
  gender = 'female',
  durationSec = 10,
  platform = 'tiktok',
  authorName = '',
  caption = '',
  sheetCount = 1,
  frameTimestamps = [],
} = {}) {
  const who = gender === 'male' ? 'male fashion model (he/him/his)' : 'female fashion model (she/her/hers)';
  const vnWho = gender === 'male' ? 'nam' : 'nữ';
  const tsNote = frameTimestamps.length
    ? `Timestamp markers printed on frames: ${frameTimestamps.slice(0, 8).map((t) => `${t}s`).join(', ')} ... ${frameTimestamps.slice(-3).map((t) => `${t}s`).join(', ')}.`
    : '';
  const metaLines = [
    platform ? `Source: ${platform}` : '',
    authorName ? `Creator: ${authorName}` : '',
    caption ? `Original caption (context only, do NOT copy text into video): ${String(caption).slice(0, 220)}` : '',
  ].filter(Boolean).join('\n');

  return `Bạn là đạo diễn chuyển động video thời trang bán hàng không thoại (silent 9:16 lookbook/try-on video cho người mẫu ${vnWho}).
Tôi đính kèm ${sheetCount} ảnh Contact Sheet (lưới 4×4 khung hình theo thứ tự thời gian, có in mốc giây màu vàng ở góc trên trái mỗi ô). Tổng thời lượng video gốc khoảng ${fmtSec(durationSec)} giây.
${tsNote}
${metaLines ? `\n${metaLines}\n` : ''}
NHIỆM VỤ QUAN TRỌNG:
1. Chỉ phân tích **CHUYỂN ĐỘNG CƠ THỂ, ĐỘNG TÁC TAY/CHÂN/ĐẦU, HƯỚNG NHÌN, CỠ CẢNH & GÓC MÁY, NHỊP JUMP CUT / MATCH CUT, VÀ ĐẶC ĐIỂM BỐI CẢNH**.
2. KHÔNG sao chép khuôn mặt, kiểu tóc, **vóc dáng/số đo cơ thể**, màu sắc/hoạ tiết trang phục gốc (vì Google Flow sẽ thay bằng khuôn mặt + **đúng vóc dáng thật 1:1** của KOL \`{MODEL}\` và trang phục \`{OUTFIT}\`/\`{BACK}\` của tôi).
3. **QUY TẮC TRUNG TÍNH LOẠI TRANG PHỤC — NHƯNG PHẢI GIỮ NGUYÊN 100% ĐỘNG TÁC CHI TIẾT:**
   - Kịch bản này sẽ dùng lại cho **MỌI loại outfit** (váy liền, chân váy + áo, áo + quần, áo dài, đồ bộ, áo khoác...).
   - **CHỈ trung tính hóa TÊN LOẠI TRANG PHỤC GỐC** (không viết: \`dress\`, \`gown\`, \`skirt\`, \`áo dài\`, \`jeans\`, \`trousers\`, \`pants\`, \`blazer\`, \`jacket\`, \`cardigan\`, \`straps\`, \`hanger\`, \`vạt váy\`, \`dây váy\`, \`móc treo\`) → thay bằng \`the outfit\`, \`the lower side fabric of the outfit\`, \`the back closure of the outfit\`, \`the shoulder line of the outfit\`.
   - **TUYỆT ĐỐI KHÔNG ĐƯỢC XOÁ HOẶC LÀM MỜ HÀNH ĐỘNG TAY / ĐẠO CỤ THẬT** thấy trong Contact Sheet! Phải tả ĐẦY ĐỦ, CỤ THỂ từng thao tác nhỏ:
     - Kéo khóa sau lưng từ eo lên gáy → viết rõ \`zips up the back closure of {OUTFIT} from waist toward the nape\`.
     - Búi tóc / buộc tóc cao sau gáy → viết rõ \`gathers and pins her hair up into a neat bun\`.
     - Dặm phấn cushion / soi gương hộp phấn → viết rõ \`holds an open round compact cushion mirror and dabs powder puff on cheek\`.
     - Chuốt mascara → viết rõ \`applies mascara wand to her upper eyelashes\`.
     - Đeo / gắn bông tai → viết rõ \`puts on and fastens earrings on her earlobes\`.
     - Cài vòng tay ngọc trai / đồng hồ → viết rõ \`fastens a bracelet around her left wrist\`.
     - Cầm ví clutch / túi xách / tựa tay vào cửa tủ kính / lan can → tả đúng vật và tư thế tay.
     - Nhấc nhẹ vạt bên hông khoe độ rủ → viết rõ \`lightly lifts and sweeps out the lower side fabric of {OUTFIT}\`.
4. **ĐOẠN MỞ ĐẦU CẦM ĐỒ BIẾN HÌNH (NẾU CÓ):**
   - Nếu video gốc mở đầu bằng cảnh người mẫu cầm / giơ sản phẩm lên rồi jump cut biến hình sang đã mặc sẵn đồ: hãy **giữ đúng beat mở đầu cầm \`{OUTFIT}\`** (dùng từ chung \`the garment / {OUTFIT}\`, KHÔNG gọi tên loại váy/áo/quần), sau đó dùng beat tiếp theo là \`clean jump cut revealing {MODEL} wearing {OUTFIT}\`.
   - Nếu video gốc đã mặc sẵn ngay từ 0.0s thì giữ mặc sẵn từ 0.0s.
5. **GIỮ ĐÚNG MỐC GIÂY THẬT & TẢ RÕ BƯỚC TIẾN GẦN MÁY:**
   - **KHÔNG nén video 16s / 20s / 30s xuống 15.0s!** Hãy ghi mốc giây THẬT từ \`0.0s\` tới đúng \`${fmtSec(durationSec)}s\` (hệ thống sẽ tự tách thành nhiều đoạn ≤ 10s theo đúng ranh giới động tác).
   - Mỗi beat \`promptEn\` viết **1–2 câu hành động cơ thể + đạo cụ sắc nét, cụ thể** (KHÔNG viết chung chung kiểu "delicate accessory adjustment"). **KHÔNG** lặp lại câu \`"Silent, mouth closed, no dialogue, no lip-sync, no text overlay."\` ở cuối từng beat (hệ thống tự thêm chung 1 lần ở cuối prompt).
   - **KHÔNG** viết câu meta kiểu \`"Camera motion and exact cut points are inferred from sampled frames."\` trong \`cameraStyle\`.
   - Mỗi khi chuyển từ toàn thân (\`full-body\`) sang trung cảnh gần hơn (\`medium-full\` / \`waist-up\` / \`close-up\`), PHẢI tả rõ động tác bước chân vật lý: ví dụ \`walks 2-3 smooth steps forward closer to the camera\`.
6. Video tạo ra là video IM LẶNG (no voice, no lip-sync, mouth closed, no on-screen text/subtitles) và **PHẢI giữ nguyên 1:1 vóc dáng thật của KOL/KOC trong \`{MODEL}\`** (không bóp dáng, không làm gầy/phẳng/phóng đại).
7. Chọn **bestBackgroundSec**: mốc giây nào thấy bối cảnh rõ, thoáng, dễ xoá người nhất (ưu tiên góc rộng, ít bị che mặt nền).
   - **introBaseOutfit**: \`true\` CHỈ KHI video gốc mở đầu bằng đồ mặc định/đồ thường rồi biến hình sang trang phục mới; \`false\` nếu ngay giây 0.0s đã mặc sẵn sản phẩm.
   - **holdProductIntro**: \`true\` CHỈ KHI giây 0.0s nhân vật cầm/giơ sản phẩm rời lên trước khi biến hình (đi kèm \`introBaseOutfit: true\`).
   - **startsFromBack**: \`true\` nếu giây 0.0s bắt đầu ở tư thế quay lưng về máy quay.
8. Trong **promptEn** và **part1PromptEn** / **part2PromptEn**, dùng đúng placeholder \`{MODEL}\`, \`{OUTFIT}\`, \`{BACK}\`, \`{BG}\` và viết cho ${who}. Ngôn từ lịch sự, an toàn cho Google Flow (không nhắc từ nhạy cảm).

CHỈ TRẢ VỀ DUY NHẤT 1 BLOCK JSON HỢP LỆ (không viết thêm chữ giải thích ngoài JSON):
\`\`\`json
{
  "title": "Tên ngắn gọn tiếng Việt cho chuyển động (<= 60 ký tự)",
  "summaryVi": "Tóm tắt chuỗi mũi tên dễ hiểu: Bước tới → xoay nhẹ → khoe lưng → cận chi tiết → kết dáng",
  "vibe": "nàng thơ | thanh lịch | năng động | quyến rũ | streetwear | tối giản | công sở",
  "settingType": "cafe | street | indoor | outdoor | studio | mirror | boutique",
  "bestBackgroundSec": 1.2,
  "recommendedDurationSec": 10,
  "hasBackView": true,
  "hasBag": false,
  "introBaseOutfit": false,
  "holdProductIntro": false,
  "startsFromBack": false,
  "cameraStyle": "handheld steady portrait 9:16, eye-level slight slow push-in",
  "backgroundDescriptionEn": "Short English description of lighting and setting atmosphere",
  "beats": [
    {
      "startSec": 0.0,
      "endSec": 2.5,
      "shot": "medium-full | full-body | waist-up | close-up | back-view",
      "actionVi": "Mô tả ngắn động tác tiếng Việt",
      "promptEn": "Detailed English motion and camera beat using {MODEL}, {OUTFIT}, {BACK}; silent, no dialogue, no text overlay"
    }
  ],
  "part1PromptEn": "Complete 0.0-10.0s (or 0.0-15.0s) beat-by-beat English choreography block with timestamps",
  "part2PromptEn": "Complete 0.0-10.0s continuation choreography block for 2-part / multi-outfit mode"
}
\`\`\``;
}

/**
 * Tìm chuỗi JSON hợp lệ trong phản hồi của ChatGPT (hỗ trợ cả ```json ... ``` lẫn text lẫn lộn).
 */
export function extractJsonObjectText(rawText) {
  const s = String(rawText || '').trim();
  if (!s) throw new Error('Nội dung JSON trống.');

  // 1. Ưu tiên code block ```json ... ``` hoặc ``` ... ```
  const fences = [...s.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  for (const f of fences.reverse()) {
    const inner = f[1].trim();
    if (inner.startsWith('{') && inner.endsWith('}')) return inner;
  }

  // 2. Cân bằng dấu ngoặc { ... } lấy object lớn nhất
  let best = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '{') continue;
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let j = i; j < s.length; j++) {
      const ch = s[j];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const cand = s.slice(i, j + 1);
          if (cand.length > best.length) best = cand;
          break;
        }
      }
    }
  }
  if (!best) throw new Error('Không tìm thấy block JSON hợp lệ trong câu trả lời của ChatGPT.');
  return best;
}

function parsePromptTextToBeats(blockText, defaultDur = 10) {
  const lines = String(blockText || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const beats = [];
  for (const l of lines) {
    const m = l.match(/^(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)s?\s*:\s*(.+)$/);
    if (m) {
      const startSec = Number(m[1]);
      const endSec = Math.max(startSec + 0.2, Number(m[2]));
      const text = sanitizeFlowMotionText(m[3]);
      beats.push({
        startSec: Math.round(startSec * 10) / 10,
        endSec: Math.round(endSec * 10) / 10,
        shot: /back\b|from behind|turns? away/i.test(text) ? 'back-view' : /close[- ]?up/i.test(text) ? 'close-up' : /full[- ]?body/i.test(text) ? 'full-body' : 'medium-full',
        actionVi: text.slice(0, 100),
        promptEn: text,
      });
    }
  }
  if (!beats.length && lines.length) {
    beats.push({
      startSec: 0,
      endSec: defaultDur,
      shot: 'medium-full',
      actionVi: 'Chuyển động thời trang theo video mẫu',
      promptEn: sanitizeFlowMotionText(lines.join(' ')),
    });
  }
  return beats;
}

const TRANSITION_LABELS = {
  'jump-cut': 'Hard jump cut',
  'match-cut': 'Clean instant match cut',
  continuous: 'Continuous smooth motion',
};

function normalizeTransition(raw, promptText = '') {
  const s = String(raw || '').trim().toLowerCase();
  if (s.includes('match')) return 'match-cut';
  if (s.includes('jump') || s === 'cut' || s === 'hard-cut') return 'jump-cut';
  if (s.includes('cont') || s.includes('smooth')) return 'continuous';
  if (/\bmatch\s+cut\b/i.test(promptText)) return 'match-cut';
  if (/\bjump\s+cut\b/i.test(promptText)) return 'jump-cut';
  return '';
}

function normalizeBeatExtras(b = {}, promptEn = '') {
  const transition = normalizeTransition(b.transition, promptEn);
  const framing = sanitizeFlowMotionText(b.framing || '').slice(0, 180);
  const handsProps = sanitizeFlowMotionText(b.handsProps || '').slice(0, 260);
  const facialArc = sanitizeFlowMotionText(b.facialArc || '').slice(0, 180);
  const gazeExpression = sanitizeFlowMotionText(b.gazeExpression || '').slice(0, 220);
  const microExpressions = sanitizeFlowMotionText(b.microExpressions || '').slice(0, 260);
  const hairFabricPhysics = sanitizeFlowMotionText(b.hairFabricPhysics || '').slice(0, 240);
  const pacing = sanitizeFlowMotionText(b.pacing || '').slice(0, 120);
  return {
    ...(transition ? { transition } : {}),
    ...(framing ? { framing } : {}),
    ...(handsProps ? { handsProps } : {}),
    ...(facialArc ? { facialArc } : {}),
    ...(gazeExpression ? { gazeExpression } : {}),
    ...(microExpressions ? { microExpressions } : {}),
    ...(hairFabricPhysics ? { hairFabricPhysics } : {}),
    ...(pacing ? { pacing } : {}),
  };
}

export function normalizeMotionBeat(b, idx = 0) {
  if (!b || typeof b !== 'object') return null;
  const promptEn = neutralizeGarmentTerms(sanitizeFlowMotionText(b.promptEn || b.prompt || b.motion || ''));
  const actionVi = String(b.actionVi || b.action || b.description || '').trim();
  if (!promptEn && !actionVi) return null;
  const startSec = Number.isFinite(Number(b.startSec)) ? Math.max(0, Number(b.startSec)) : idx * 2;
  const endSec = Number.isFinite(Number(b.endSec)) ? Math.max(startSec + 0.2, Number(b.endSec)) : startSec + 2;
  const rawShot = String(b.shot || 'medium-full').trim().toLowerCase();
  const basePrompt = promptEn || actionVi;
  return {
    startSec: Math.round(startSec * 10) / 10,
    endSec: Math.round(endSec * 10) / 10,
    shot: SHOT_TYPES.has(rawShot) ? rawShot : 'medium-full',
    actionVi: actionVi || basePrompt.slice(0, 90),
    promptEn: basePrompt,
    ...normalizeBeatExtras(b, basePrompt),
  };
}

/**
 * Chuẩn hoá và kiểm tra JSON kết quả phân tích từ ChatGPT hoặc Antigravity.
 */
export function parseMotionAnalysisJson(rawText, { durationSec = 10, gender = 'female' } = {}) {
  const jsonText = extractJsonObjectText(rawText);
  let data;
  try {
    data = JSON.parse(jsonText);
  } catch (e) {
    throw new Error(`JSON không hợp lệ (${e.message}). Hãy kiểm tra lại phản hồi phân tích.`);
  }
  if (!data || typeof data !== 'object') {
    throw new Error('Dữ liệu phân tích phải là 1 JSON object.');
  }

  const maxDur = Math.max(0.5, Number(durationSec) || 10);
  const rawBeats = Array.isArray(data.beats) ? data.beats : [];
  let beats = rawBeats.map((b, idx) => normalizeMotionBeat(b, idx)).filter(Boolean);

  let part1PromptEn = neutralizeGarmentTerms(sanitizeFlowMotionText(data.part1PromptEn || data.part1 || ''));
  // Giữ xuống dòng cho part1PromptEn / part2PromptEn nếu ChatGPT trả nhiều dòng mốc giây
  if (typeof data.part1PromptEn === 'string' && data.part1PromptEn.includes('\n')) {
    part1PromptEn = data.part1PromptEn
      .split('\n')
      .map((l) => neutralizeGarmentTerms(sanitizeFlowMotionText(l)))
      .filter(Boolean)
      .join('\n');
  }
  let part2PromptEn = '';
  if (typeof data.part2PromptEn === 'string') {
    part2PromptEn = data.part2PromptEn
      .split('\n')
      .map((l) => neutralizeGarmentTerms(sanitizeFlowMotionText(l)))
      .filter(Boolean)
      .join('\n');
  }

  if (!beats.length && part1PromptEn) {
    beats = parsePromptTextToBeats(part1PromptEn, maxDur);
  }
  if (!beats.length && !part1PromptEn) {
    throw new Error('JSON thiếu cả mảng `beats` lẫn `part1PromptEn` — không có kịch bản chuyển động để lưu.');
  }

  // Sắp xếp lại beats theo startSec
  beats.sort((a, b) => a.startSec - b.startSec);

  if (!part1PromptEn) {
    part1PromptEn = beats.map((b) => `${fmtSec(b.startSec)}-${fmtSec(b.endSec)}s: ${b.promptEn}`).join('\n');
  }
  if (!part2PromptEn) {
    const half = Math.max(1, Math.floor(beats.length / 2));
    const tail = beats.slice(half);
    const t0 = tail[0]?.startSec || 0;
    const tEnd = Math.max(...tail.map((b) => b.endSec), t0 + 1);
    const span = Math.max(0.5, tEnd - t0);
    part2PromptEn = tail
      .map((b) => {
        const a = ((b.startSec - t0) / span) * 10;
        const c = ((b.endSec - t0) / span) * 10;
        return `${fmtSec(a)}-${fmtSec(c)}s: ${b.promptEn}`;
      })
      .join('\n');
  }

  const backRe = /\bback (?:fully |turned |is )?to (?:the )?camera\b|\bfrom behind\b|\bback view\b|\bturns? (?:around|away)\b|\bspin\b|quay lưng|mặt sau|nhìn sau/i;
  const detectedBack = beats.some((b) => b.shot === 'back-view' || backRe.test(`${b.promptEn} ${b.actionVi}`))
    || backRe.test(part1PromptEn);
  const bagRe = /\b(bag|handbag|clutch|tote|backpack|purse|shoulder bag|crossbody)\b|túi xách|ba lô|ví cầm tay/i;
  const detectedBag = beats.some((b) => bagRe.test(`${b.promptEn} ${b.actionVi}`));

  const rawBestBg = Number(data.bestBackgroundSec);
  const bestBackgroundSec = Number.isFinite(rawBestBg)
    ? Math.round(Math.max(0, Math.min(maxDur - 0.1, rawBestBg)) * 10) / 10
    : Math.round(Math.min(1.5, maxDur * 0.2) * 10) / 10;

  const rawRecDur = Number(data.recommendedDurationSec);
  const recommendedDurationSec = rawRecDur >= 12 || (!Number.isFinite(rawRecDur) && maxDur >= 12) ? 15 : 10;

  const rawSetting = String(data.settingType || '').trim().toLowerCase();
  const title = String(data.title || '').trim().slice(0, 80) || `Chuyển động ${gender === 'male' ? 'Nam' : 'Nữ'} mẫu`;
  const summaryVi = String(data.summaryVi || '').trim().slice(0, 260)
    || beats.slice(0, 6).map((b) => b.actionVi.slice(0, 40)).join(' → ');

  const baseParsed = {
    title,
    summaryVi,
    vibe: String(data.vibe || 'thanh lịch').trim().slice(0, 60),
    settingType: SETTING_TYPES.has(rawSetting) ? rawSetting : 'indoor',
    bestBackgroundSec,
    recommendedDurationSec,
    hasBackView: typeof data.hasBackView === 'boolean' ? (data.hasBackView || detectedBack) : detectedBack,
    hasBag: typeof data.hasBag === 'boolean' ? data.hasBag : detectedBag,
    ...(typeof data.introBaseOutfit === 'boolean' ? { introBaseOutfit: data.introBaseOutfit } : {}),
    ...(typeof data.holdProductIntro === 'boolean' ? { holdProductIntro: data.holdProductIntro } : {}),
    ...(typeof data.startsFromBack === 'boolean' ? { startsFromBack: data.startsFromBack } : {}),
    cameraStyle: sanitizeFlowMotionText(data.cameraStyle || 'steady vertical 9:16 portrait camera, natural light'),
    backgroundDescriptionEn: sanitizeFlowMotionText(data.backgroundDescriptionEn || ''),
    inSceneFramingEn: sanitizeFlowMotionText(data.inSceneFramingEn || ''),
    facialActingArcEn: sanitizeFlowMotionText(data.facialActingArcEn || '').slice(0, 500),
    museDirectivesEn: sanitizeFlowMotionText(data.museDirectivesEn || ''),
    seamNotes: String(data.seamNotes || '').trim().slice(0, 600),
    partPlan: normalizePartPlan(data.partPlan, beats.length),
    beats,
    part1PromptEn,
    part2PromptEn,
  };
  const profile = deriveMotionOptionProfile(baseParsed);
  return {
    ...baseParsed,
    introBaseOutfit: profile.introBaseOutfit,
    holdProductIntro: profile.holdProductIntro,
    startsFromBack: profile.startsFromBack,
  };
}

/**
 * Làm tròn thời lượng 1 phân cảnh con về bước giây hợp lệ của Engine (vd. Omni 1.1: [4, 6, 8, 10]; Omni 1.2 / Muse: số nguyên 4..10).
 */
export function snapPartDurationSec(sec, { allowedSec = null, minSec = 4, maxSec = 10 } = {}) {
  const n = Math.max(minSec, Math.min(maxSec, Number(sec) || minSec));
  if (Array.isArray(allowedSec) && allowedSec.length) {
    const sorted = allowedSec.map(Number).filter((x) => Number.isFinite(x) && x >= minSec && x <= maxSec).sort((a, b) => a - b);
    if (sorted.length) {
      // Ưu tiên làm tròn lên để không bị thiếu/nén nhịp; nếu vượt nấc lớn nhất thì lấy nấc lớn nhất.
      const ceilPick = sorted.find((x) => x + 0.25 >= n);
      if (ceilPick != null) return ceilPick;
      return sorted.at(-1);
    }
  }
  return Math.max(minSec, Math.min(maxSec, Math.round(n)));
}

/**
 * Chuẩn hoá kế hoạch chia hồi tường minh `partPlan` do Antigravity thiết kế khi chạy `/cm`.
 * Trả về mảng liên tục phủ đúng `[0, beatCount]`, hoặc `null` nếu không hợp lệ / rỗng.
 */
export function normalizePartPlan(rawPlan, beatCount, { maxPartSec = 12, minSec = 4 } = {}) {
  if (!Array.isArray(rawPlan) || !rawPlan.length || !Number.isInteger(beatCount) || beatCount <= 0) {
    return null;
  }
  const clean = [];
  let expectedStart = 0;
  for (const item of rawPlan) {
    if (!item || typeof item !== 'object') return null;
    const range = Array.isArray(item.beatRange) && item.beatRange.length === 2 ? item.beatRange : null;
    const startBeat = range ? Number(range[0]) : Number(item.startBeat);
    const endBeat = range ? Number(range[1]) : Number(item.endBeat);
    if (!Number.isInteger(startBeat) || !Number.isInteger(endBeat)) return null;
    if (startBeat !== expectedStart || endBeat <= startBeat || endBeat > beatCount) return null;
    const clampDur = (v, cap = maxPartSec) => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? Math.max(minSec, Math.min(cap, Math.round(n))) : null;
    };
    const museDurationSec = clampDur(item.museDurationSec, 12);
    const flowDurationSec = clampDur(item.flowDurationSec, 10);
    const durationSec = clampDur(item.durationSec, maxPartSec);
    clean.push({
      labelVi: String(item.labelVi || '').trim().slice(0, 120),
      beatRange: [startBeat, endBeat],
      startBeat,
      endBeat,
      ...(durationSec != null ? { durationSec } : {}),
      ...(museDurationSec != null ? { museDurationSec } : {}),
      ...(flowDurationSec != null ? { flowDurationSec } : {}),
      ...(item.reasonVi ? { reasonVi: String(item.reasonVi).trim().slice(0, 240) } : {}),
    });
    expectedStart = endBeat;
  }
  if (expectedStart !== beatCount) return null;
  return clean;
}

const HAND_PROP_RE = /\b(zipper|zip|hair|bun|pin|cushion|powder|puff|mascara|earring|bracelet|clutch|bag|purse|button|pocket|glasses|sunglasses|hat|cap|watch|ring|necklace)\b/i;
const MOTION_SHIFT_RE = /\b(turn|turns|pivot|pivots|spin|spins|rotate|rotates|walk|walks|step|steps)\b/i;

/**
 * Chấm trọng số độ phức tạp của 1 nhịp để chia đoạn cân bằng theo mật độ động tác thật
 * thay vì cắt cứng theo mốc đồng hồ.
 */
export function scoreBeatComplexity(beat = {}) {
  let w = 1.0;
  const text = `${beat?.promptEn || ''} ${beat?.handsProps || ''}`;
  if ((beat?.handsProps && String(beat.handsProps).trim()) || HAND_PROP_RE.test(text)) {
    w += 0.25;
  }
  if (beat?.transition === 'jump-cut' || beat?.transition === 'match-cut') {
    w += 0.15;
  }
  if (beat?.shot === 'close-up' || MOTION_SHIFT_RE.test(beat?.promptEn || '')) {
    w += 0.15;
  }
  return Math.round(w * 100) / 100;
}

/**
 * Nắn thời lượng từng nhịp trong 1 phân cảnh sao cho liền mạch 0.0 → targetDur,
 * giữ nguyên từng nhịp riêng biệt (không gộp) và đảm bảo mỗi nhịp >= minBeatSec (mặc định 1.2s)
 * bất cứ khi nào ngân sách thời lượng cho phép.
 */
export function rebalanceBeatsForSmoothPacing(slice, origStart, origEnd, targetDur, { minBeatSec = 1.2 } = {}) {
  if (!Array.isArray(slice) || !slice.length) return [];
  const totalT = Math.round(Math.max(0.5, Number(targetDur) || 4) * 10) / 10;
  const rawDurs = slice.map((b) => Math.max(0.2, (Number(b.endSec) || 0) - (Number(b.startSec) || 0)));
  const rawSum = rawDurs.reduce((s, x) => s + x, 0) || slice.length;

  // Khi slice.length * minBeatSec <= totalT thì giữ sàn đúng 1.2s; ngược lại hạ sàn tối đa có thể
  const canHonorFloor = slice.length * minBeatSec <= totalT + 1e-6;
  const floor = canHonorFloor
    ? minBeatSec
    : Math.max(0.4, (totalT / slice.length) * 0.96);

  const cur = rawDurs.map((d) => (d / rawSum) * totalT);
  const locked = new Array(slice.length).fill(false);

  for (let iter = 0; iter < slice.length + 2; iter++) {
    let newlyLocked = false;
    for (let i = 0; i < slice.length; i++) {
      if (!locked[i] && cur[i] < floor - 1e-9) {
        cur[i] = floor;
        locked[i] = true;
        newlyLocked = true;
      }
    }
    if (!newlyLocked) break;
    const lockedCount = locked.filter(Boolean).length;
    const remBudget = Math.max(0, totalT - lockedCount * floor);
    let unlockedSum = 0;
    for (let i = 0; i < slice.length; i++) {
      if (!locked[i]) unlockedSum += rawDurs[i];
    }
    if (unlockedSum <= 0) break;
    for (let i = 0; i < slice.length; i++) {
      if (!locked[i]) cur[i] = (rawDurs[i] / unlockedSum) * remBudget;
    }
  }

  // Làm tròn theo bước 0.1s bằng đơn vị tenths để tổng chính xác tuyệt đối và không rớt dưới sàn
  const totalTenths = Math.round(totalT * 10);
  const floorTenths = canHonorFloor
    ? Math.round(minBeatSec * 10)
    : Math.max(4, Math.floor(floor * 10));

  let tenths = cur.map((x) => Math.max(floorTenths, Math.round(x * 10)));
  let diff = totalTenths - tenths.reduce((s, x) => s + x, 0);

  let guard = 0;
  while (diff !== 0 && guard < 200) {
    guard++;
    if (diff > 0) {
      // Cộng 0.1s vào nhịp có sai số phần dư dương lớn nhất (hoặc nhịp dài nhất)
      let pick = 0;
      let bestScore = -Infinity;
      for (let i = 0; i < tenths.length; i++) {
        const s = cur[i] * 10 - tenths[i];
        if (s > bestScore) { bestScore = s; pick = i; }
      }
      tenths[pick] += 1;
      diff -= 1;
    } else {
      // Trừ 0.1s từ nhịp có slack > floorTenths lớn nhất
      let pick = -1;
      let maxVal = floorTenths;
      for (let i = 0; i < tenths.length; i++) {
        if (tenths[i] > maxVal) {
          maxVal = tenths[i];
          pick = i;
        }
      }
      if (pick < 0) break;
      tenths[pick] -= 1;
      diff += 1;
    }
  }

  let cursor = 0;
  return slice.map((b, i) => {
    const startSec = cursor / 10;
    cursor += tenths[i];
    const endSec = i === slice.length - 1 ? totalT : cursor / 10;
    return {
      ...b,
      startSec: Math.round(startSec * 10) / 10,
      endSec: Math.round(Math.max(startSec + 0.2, endSec) * 10) / 10,
    };
  });
}

/**
 * Chia kịch bản chuyển động thành các phân cảnh con mượt mà, không cắt cứng tại 10s:
 * - Ưu tiên `motion.partPlan` do Antigravity thiết kế khi chạy `/cm`.
 * - Fallback tự động cân bằng mật độ động tác + ưu tiên ranh giới `jump-cut` / đổi cỡ cảnh.
 * - Muse AI hỗ trợ tới `12s/đoạn`, Flow hỗ trợ tới `10s/đoạn` (Omni 1.1: [4,6,8,10]).
 * - Giữ nguyên từng beat riêng biệt và tự nắn thời gian mỗi nhịp >= `minBeatSec` (1.2s).
 */
export function splitMotionIntoParts(
  motion = {},
  { engine = 'flow', maxPartSec = null, maxParts = 3, allowedSec = null, minBeatSec = 1.2 } = {},
) {
  const isMuse = engine === 'muse';
  const partMaxSec = Number(maxPartSec) > 0 ? Number(maxPartSec) : (isMuse ? 12 : 10);
  const secPerWeightedBeat = isMuse ? 1.35 : 1.15;

  const rawBeats = Array.isArray(motion?.beats)
    ? motion.beats
        .map((b) => {
          const startSec = Math.max(0, Number(b?.startSec) || 0);
          const endSec = Math.max(startSec + 0.2, Number(b?.endSec) || startSec + 1);
          return {
            ...b,
            startSec: Math.round(startSec * 10) / 10,
            endSec: Math.round(endSec * 10) / 10,
          };
        })
        .sort((a, b) => a.startSec - b.startSec)
    : [];
  const maxBeatEnd = rawBeats.length ? Math.max(...rawBeats.map((b) => b.endSec)) : 0;
  const rawTotal = Math.max(Number(motion?.durationSec) || 0, maxBeatEnd, 4);

  const summarizeBeats = (beats, durationSec) => {
    if (!beats.length) return { minBeatSecActual: durationSec, avgSecPerBeat: durationSec };
    const durs = beats.map((b) => Math.round(Math.max(0.1, b.endSec - b.startSec) * 10) / 10);
    return {
      minBeatSecActual: Math.min(...durs),
      avgSecPerBeat: Math.round((durationSec / beats.length) * 100) / 100,
    };
  };

  // Branch A: Kế hoạch chia hồi tường minh `partPlan` do Antigravity thiết kế
  const explicitPlan = normalizePartPlan(motion?.partPlan, rawBeats.length, { maxPartSec: partMaxSec });
  if (explicitPlan && rawBeats.length > 0) {
    const parts = explicitPlan.map((p, i) => {
      const slice = rawBeats.slice(p.startBeat, p.endBeat);
      const origStart = i === 0 ? 0 : slice[0].startSec;
      const origEnd = Math.max(slice.at(-1).endSec, origStart + 0.5);
      const requested = isMuse
        ? (p.museDurationSec || p.durationSec)
        : (p.flowDurationSec || p.durationSec);
      const beatFloorDur = slice.length * minBeatSec;
      const rawDur = Math.max(requested || (origEnd - origStart), beatFloorDur);
      const durationSec = snapPartDurationSec(rawDur, { allowedSec, minSec: 4, maxSec: partMaxSec });
      const beats = rebalanceBeatsForSmoothPacing(slice, origStart, origEnd, durationSec, { minBeatSec });
      const stats = summarizeBeats(beats, durationSec);
      return {
        index: i,
        durationSec,
        duration: `${durationSec}s`,
        origStartSec: Math.round(origStart * 10) / 10,
        origEndSec: Math.round(origEnd * 10) / 10,
        labelVi: p.labelVi || '',
        reasonVi: p.reasonVi || '',
        ...stats,
        beats,
      };
    });
    return {
      partCount: parts.length,
      totalSec: parts.reduce((sum, p) => sum + p.durationSec, 0),
      rawTotalSec: Math.round(rawTotal * 10) / 10,
      engine: isMuse ? 'muse' : 'flow',
      maxPartSec: partMaxSec,
      source: 'partPlan',
      parts,
    };
  }

  // Branch B: Tự động chia cân bằng theo mật độ động tác + điểm cắt jump-cut
  const weights = rawBeats.map(scoreBeatComplexity);
  const totalWeight = weights.reduce((s, w) => s + w, 0) || rawBeats.length || 1;
  const singleBeatFloor = rawBeats.length * minBeatSec;
  const maxSingleBeats = isMuse ? 7 : 6;

  if (rawBeats.length < 2 || (rawTotal <= partMaxSec + 0.4 && singleBeatFloor <= partMaxSec + 0.05 && rawBeats.length <= maxSingleBeats)) {
    const rawComfort = Math.max(rawTotal, singleBeatFloor);
    const dur = snapPartDurationSec(rawComfort, { allowedSec, minSec: 4, maxSec: partMaxSec });
    const origEnd = Math.max(maxBeatEnd, 0.5);
    const beats = rawBeats.length
      ? rebalanceBeatsForSmoothPacing(rawBeats, 0, origEnd, dur, { minBeatSec })
      : [];
    const stats = summarizeBeats(beats, dur);
    return {
      partCount: 1,
      totalSec: dur,
      rawTotalSec: Math.round(rawTotal * 10) / 10,
      engine: isMuse ? 'muse' : 'flow',
      maxPartSec: partMaxSec,
      source: 'auto',
      parts: [{
        index: 0,
        durationSec: dur,
        duration: `${dur}s`,
        origStartSec: 0,
        origEndSec: Math.round(Math.max(maxBeatEnd, rawTotal) * 10) / 10,
        labelVi: '',
        reasonVi: '',
        ...stats,
        beats,
      }],
    };
  }

  const partCount = Math.min(
    maxParts,
    rawBeats.length,
    Math.max(2, Math.ceil(Math.max(rawTotal, singleBeatFloor) / partMaxSec)),
  );

  const evalSegment = (startIdx, endIdx) => {
    const slice = rawBeats.slice(startIdx, endIdx);
    const origStart = startIdx === 0 ? 0 : slice[0].startSec;
    const origEnd = Math.max(slice.at(-1).endSec, origStart + 0.5);
    const origSpan = origEnd - origStart;
    let weight = 0;
    for (let i = startIdx; i < endIdx; i++) weight += weights[i];
    const beatFloor = slice.length * minBeatSec;
    const comfortDur = Math.max(origSpan, beatFloor, Math.min(partMaxSec, weight * secPerWeightedBeat));
    const overflow = Math.max(0, Math.max(origSpan, beatFloor) - partMaxSec);
    return { slice, origStart, origEnd, origSpan, weight, beatFloor, comfortDur, overflow };
  };

  const isWideShot = (s) => s === 'full-body';
  const isTightShot = (s) => s === 'close-up' || s === 'waist-up' || s === 'back-view';
  const seamCost = (cutIdx) => {
    const prevBeat = rawBeats[cutIdx - 1] || {};
    const nextBeat = rawBeats[cutIdx] || {};
    let c = 0;
    if (nextBeat.transition === 'jump-cut') c -= 1.5;
    else if (nextBeat.transition === 'match-cut') c -= 1.1;
    else if (nextBeat.transition === 'continuous') c += 1.0;
    if (prevBeat.shot && nextBeat.shot && prevBeat.shot !== nextBeat.shot) {
      c -= 0.7;
      if ((isTightShot(prevBeat.shot) && isWideShot(nextBeat.shot)) || (isWideShot(prevBeat.shot) && isTightShot(nextBeat.shot))) {
        c -= 0.6;
      }
    }
    return c;
  };

  let bestSplits = [0, rawBeats.length];
  let bestCost = Infinity;
  const n = rawBeats.length;

  if (partCount === 2) {
    for (let idx = 1; idx < n; idx++) {
      const L = evalSegment(0, idx);
      const R = evalSegment(idx, n);
      const stubPenalty = n >= 4 && (L.slice.length < 2 || R.slice.length < 2) ? 3.0 : 0;
      const cost = (L.overflow + R.overflow) * 8.0
        + Math.abs(L.weight / totalWeight - 0.5) * 4.0
        + (Math.abs(L.slice.length - R.slice.length) / n) * 1.4
        + seamCost(idx)
        + stubPenalty;
      if (cost < bestCost) {
        bestCost = cost;
        bestSplits = [0, idx, n];
      }
    }
  } else if (partCount === 3) {
    for (let i = 1; i < n - 1; i++) {
      for (let j = i + 1; j < n; j++) {
        const A = evalSegment(0, i);
        const B = evalSegment(i, j);
        const C = evalSegment(j, n);
        const stubPenalty = n >= 6 && (A.slice.length < 2 || B.slice.length < 2 || C.slice.length < 2) ? 2.5 : 0;
        const bal = Math.abs(A.weight / totalWeight - 1 / 3)
          + Math.abs(B.weight / totalWeight - 1 / 3)
          + Math.abs(C.weight / totalWeight - 1 / 3);
        const cost = (A.overflow + B.overflow + C.overflow) * 8.0
          + bal * 3.5
          + seamCost(i)
          + seamCost(j)
          + stubPenalty;
        if (cost < bestCost) {
          bestCost = cost;
          bestSplits = [0, i, j, n];
        }
      }
    }
  } else {
    // Tổng quát nếu maxParts > 3 (hiếm dùng)
    bestSplits = [0];
    let prev = 0;
    for (let k = 1; k < partCount; k++) {
      const targetIdx = Math.round((k * n) / partCount);
      const minIdx = prev + 1;
      const maxIdx = n - (partCount - k);
      const pick = Math.max(minIdx, Math.min(maxIdx, targetIdx));
      bestSplits.push(pick);
      prev = pick;
    }
    bestSplits.push(n);
  }

  const parts = [];
  for (let i = 0; i < bestSplits.length - 1; i++) {
    const seg = evalSegment(bestSplits[i], bestSplits[i + 1]);
    const durationSec = snapPartDurationSec(seg.comfortDur, { allowedSec, minSec: 4, maxSec: partMaxSec });
    const beats = rebalanceBeatsForSmoothPacing(seg.slice, seg.origStart, seg.origEnd, durationSec, { minBeatSec });
    const stats = summarizeBeats(beats, durationSec);
    parts.push({
      index: i,
      durationSec,
      duration: `${durationSec}s`,
      origStartSec: Math.round(seg.origStart * 10) / 10,
      origEndSec: Math.round(seg.origEnd * 10) / 10,
      labelVi: '',
      reasonVi: '',
      ...stats,
      beats,
    });
  }

  return {
    partCount: parts.length,
    totalSec: parts.reduce((sum, p) => sum + p.durationSec, 0),
    rawTotalSec: Math.round(rawTotal * 10) / 10,
    engine: isMuse ? 'muse' : 'flow',
    maxPartSec: partMaxSec,
    source: 'auto',
    parts,
  };
}

/**
 * Tự suy luận bộ tuỳ chọn (hồ sơ option) phù hợp nhất cho từng chuyển động trong kho:
 * - `introBaseOutfit`: true nếu mở đầu mặc đồ mặc định / cầm đồ biến hình; false nếu mặc sẵn sản phẩm từ 0.0s.
 * - `holdProductIntro`: true nếu cần đính kèm ảnh sản phẩm rời cho đoạn mở đầu cầm đồ (chỉ bật khi introBaseOutfit = true).
 * - `startsFromBack`: true nếu giây 0.0s mở đầu ở góc quay lưng (không phải biến hình).
 * - `autoSplitParts` / `partCount` / `splitPlan`: kế hoạch tự động tách nhiều đoạn ≤10s cho video > 10.5s.
 * Giá trị boolean lưu tường minh trên motion (nếu người dùng đã tự chỉnh & lưu) luôn được ưu tiên.
 */
export function deriveMotionOptionProfile(motion = {}) {
  const beats = Array.isArray(motion?.beats) ? motion.beats : [];
  const holdInfo = detectIntroHoldProduct(motion);
  const b0 = beats[0] || {};
  const b0Text = `${b0.promptEn || ''} ${b0.actionVi || ''}`;
  const explicitAlreadyWearing = /already wearing|mặc sẵn|đã mặc sẵn/i.test(b0Text) && !holdInfo.hasHoldIntro;
  const explicitBaseOutfit = !explicitAlreadyWearing && (
    holdInfo.hasHoldIntro ||
    /plain base clothes|casual base outfit|đồ mặc định|biến hình|thay đồ/i.test(b0Text)
  );
  const introBaseOutfit = typeof motion?.introBaseOutfit === 'boolean'
    ? motion.introBaseOutfit
    : Boolean(explicitBaseOutfit);
  const holdProductIntro = introBaseOutfit
    ? (typeof motion?.holdProductIntro === 'boolean' ? motion.holdProductIntro : Boolean(holdInfo.hasHoldIntro))
    : false;
  const startsFromBack = typeof motion?.startsFromBack === 'boolean'
    ? motion.startsFromBack
    : (!introBaseOutfit && (b0.shot === 'back-view' || /back (?:fully |turned |is )?to (?:the )?camera|rear view|from behind|quay lưng/i.test(b0Text)));
  const hasBackView = Boolean(motion?.hasBackView || startsFromBack);
  const hasBag = Boolean(motion?.hasBag);
  const effectiveDur = Number(motion?.durationSec) || holdInfo.baseMax || 0;
  const duration = (Number(motion?.recommendedDurationSec) >= 12 || (!motion?.recommendedDurationSec && effectiveDur >= 12))
    ? '15s'
    : '10s';
  const useMotionBackground = motion?.useMotionBackground !== false;
  const serializePlan = (sp) => sp.parts.map((p) => ({
    index: p.index,
    durationSec: p.durationSec,
    duration: p.duration,
    beatCount: p.beats.length,
    origStartSec: p.origStartSec,
    origEndSec: p.origEndSec,
    labelVi: p.labelVi || '',
    reasonVi: p.reasonVi || '',
    minBeatSecActual: p.minBeatSecActual,
    avgSecPerBeat: p.avgSecPerBeat,
  }));
  const museSplit = splitMotionIntoParts(motion, { engine: 'muse', maxPartSec: 12, maxParts: 3, minBeatSec: 1.2 });
  const flowSplit = splitMotionIntoParts(motion, { engine: 'flow', maxPartSec: 10, maxParts: 3, minBeatSec: 1.2 });
  const autoSplitParts = flowSplit.partCount > 1 || museSplit.partCount > 1;
  return {
    introBaseOutfit,
    holdProductIntro,
    startsFromBack,
    hasBackView,
    hasBag,
    duration,
    useMotionBackground,
    autoSplitParts,
    partCount: flowSplit.partCount,
    musePartCount: museSplit.partCount,
    splitSource: museSplit.source || flowSplit.source || 'auto',
    splitPlan: serializePlan(flowSplit),
    museSplitPlan: serializePlan(museSplit),
  };
}

/**
 * Nhận diện chuyển động có đoạn mở đầu cầm / giơ sản phẩm rời lên rồi jump cut biến hình sang đã mặc đồ.
 * Dùng để tự động đính kèm ảnh sản phẩm rời cho đoạn 0.0s -> cutSec và tính đúng mốc match cut khi co giãn thời lượng.
 */
export function detectIntroHoldProduct(motion) {
  const beats = Array.isArray(motion?.beats) ? motion.beats : [];
  if (!beats.length) return { hasHoldIntro: false, cutBeatIndex: -1, rawCutSec: 0, baseMax: 0 };
  const baseMax = Math.max(...beats.map((b) => Number(b.endSec) || 0), 0.5);
  const b0 = beats[0];
  const b0Text = `${b0?.promptEn || ''} ${b0?.actionVi || ''}`;
  const hasHoldIntro = /\b(?:holds?|holding|lifts?|lifting|raises?|spreads?|displays?|presents?|brings?)\b[\s\S]{0,60}\b(?:garment|outfit|piece|pieces|hanger|clothes|\{OUTFIT\})\b|cầm|giơ|nâng|đưa\s+trang\s+phục/i.test(b0Text);
  let cutBeatIndex = -1;
  if (hasHoldIntro && beats.length > 1) {
    const maxLook = Math.min(3, beats.length - 1);
    for (let i = 1; i <= maxLook; i++) {
      const bt = `${beats[i]?.promptEn || ''} ${beats[i]?.actionVi || ''}`;
      if (/jump cut|match cut|reveal|already wearing|biến hình|thay đồ|đã mặc/i.test(bt)) {
        cutBeatIndex = i;
        break;
      }
    }
    if (cutBeatIndex < 0) cutBeatIndex = 1;
  }
  const rawCutSec = cutBeatIndex > 0 ? (Number(beats[cutBeatIndex].startSec) || Number(beats[0].endSec) || 1.3) : 0;
  return {
    hasHoldIntro: Boolean(hasHoldIntro && cutBeatIndex > 0),
    cutBeatIndex,
    rawCutSec,
    baseMax,
  };
}

/**
 * Co giãn & biên dịch chuỗi beats của 1 chuyển động trong kho về đúng `targetSec` (10s hoặc 15s)
 * và điền placeholder `{MODEL}`, `{BG}`, `{OUTFIT}`, `{BACK}`, `{CODE}`.
 * Khi `inScene = true`: tinh gọn boilerplate lặp, sửa ngữ pháp `{MODEL}`, tách ảnh sản phẩm rời cho beat mở đầu cầm đồ,
 * và tăng cường động tác bước chân tiến gần máy quay khi beat chuyển sang góc trung/cận.
 */
export function compileMotionBeatsToPrompt({
  motion,
  targetSec = 10,
  vars = {},
  source = 'beats', // 'beats' | 'part1' | 'part2'
  inScene = false,
  heldProductTag = null,
  cutBeatIndex = -1,
  gender = 'female',
  customBeats = null,
  engine = 'flow', // 'flow' | 'muse'
} = {}) {
  const sec = Math.max(4, Number(targetSec) || 10);
  const isMuse = engine === 'muse';
  let lines = [];

  const mapBeat = (b, idx) => ({
    a: Math.max(0, Number(b.startSec) || 0),
    b: Math.max((Number(b.startSec) || 0) + 0.2, Number(b.endSec) || (Number(b.startSec) || 0) + 1.5),
    text: sanitizeFlowMotionText(b.promptEn || b.actionVi || ''),
    actionVi: String(b.actionVi || ''),
    shot: String(b.shot || 'medium-full'),
    transition: b.transition || '',
    framing: b.framing || '',
    handsProps: b.handsProps || '',
    facialArc: b.facialArc || '',
    gazeExpression: b.gazeExpression || '',
    microExpressions: b.microExpressions || '',
    hairFabricPhysics: b.hairFabricPhysics || '',
    pacing: b.pacing || '',
    index: idx,
  });

  if (Array.isArray(customBeats) && customBeats.length) {
    lines = customBeats.map(mapBeat);
  } else if (source === 'part2' && motion?.part2PromptEn) {
    lines = parsePromptTextToBeats(motion.part2PromptEn, sec).map((b, idx) => mapBeat(b, idx));
  } else if (Array.isArray(motion?.beats) && motion.beats.length) {
    lines = motion.beats.map(mapBeat);
  } else if (motion?.part1PromptEn) {
    lines = parsePromptTextToBeats(motion.part1PromptEn, sec).map((b, idx) => mapBeat(b, idx));
  }

  if (!lines.length) {
    return `0.0-${fmtSec(sec)}s: Medium-full shot. ${vars.MODEL || '{MODEL}'} wears ${vars.OUTFIT || '{OUTFIT}'}, poses naturally in ${vars.BG || '{BG}'}, smooth gentle turn, silent with mouth closed.`;
  }

  const baseMax = Math.max(...lines.map((l) => l.b), 0.5);
  const k = sec / baseMax;
  const pronoun = gender === 'male' ? 'He' : 'She';

  const replaceVars = (str, overrides = {}) => {
    const map = { ...vars, ...overrides };
    return String(str || '').replace(/\{(MODEL|BG|OUTFIT2|OUTFIT|BACK2|BACK|CODE|START|PART|DUR)\}/g, (m, key) =>
      map[key] != null ? String(map[key]) : m,
    );
  };

  const fixModelGrammar = (str) => String(str || '')
    .replace(/\bthe\s+(?:female|male)\s+fashion\s+model\s+(the\s+(?:woman|man)|she|he)\b/gi, '$1')
    .replace(/\bCut to she\b/gi, 'Cut to her')
    .replace(/\bCut to he\b/gi, 'Cut to him')
    .replace(/\bview of she\b/gi, 'view of her')
    .replace(/\bview of he\b/gi, 'view of him')
    .replace(/\bto she\b/gi, 'to her')
    .replace(/\bto he\b/gi, 'to him')
    .replace(/\s+,/g, ',')
    .replace(/,\s*\./g, '.')
    .replace(/\.{2,}/g, '.')
    .replace(/\s{2,}/g, ' ')
    .trim();

  const compiled = lines.map((l, idx) => {
    const a = l.a * k;
    const b = Math.min(sec, l.b * k);
    let txt = neutralizeGarmentTerms(sanitizeFlowMotionText(l.text));
    const isIntroHoldBeat = Boolean(heldProductTag && cutBeatIndex > 0 && idx < cutBeatIndex);

    if (isIntroHoldBeat) {
      txt = txt.replace(/\bPreserve the garment design from \{OUTFIT\}(?: and \{BACK\})?\.?/gi, '');
    }

    if (inScene) {
      txt = txt
        .replace(/\b(?:Fixed camera,\s*)?(?:Fixed (?:full-body|portrait|medium-full)\s*(?:portrait\s*)?framing,\s*)?silent,\s*mouth closed,\s*no dialogue,\s*no lip-sync,\s*no text overlay\.?/gi, '')
        .replace(/\bsilent,\s*mouth closed,\s*no dialogue,\s*no lip-sync,\s*no text overlay\.?/gi, '')
        .replace(/,?\s*\bpreserving\s+(?:all\s+)?(?:the\s+)?(?:garment|rear)\s+details\s+from\s+\{OUTFIT\}(?:\s+and\s+\{BACK\})?\.?/gi, '')
        .replace(/\s*\b(?:against|in|in front of)\s+\{BG\}(?=$|[\s,.;:])([,.;])?/gi, (_, p) => (p === '.' ? '.' : ''));

      const isRearBeat = l.shot === 'back-view' || /\bpivot|turns?\s+(?:around|away)|rear-facing|180-degree|back view|from behind\b/i.test(txt);
      if (!isRearBeat) {
        txt = txt
          .replace(/,?\s*\b(?:with|maintaining|maintain)\s+(?:the\s+)?(?:correct\s+|accurate\s+|unchanged\s+)?(?:side\s+and\s+)?(?:rear\s+)?(?:garment\s+)?(?:construction|details|design)\s+(?:consistent with|from|supplied by)\s+\{BACK\}(?=$|[\s,.;:])[,.]?/gi, '')
          .replace(/,?\s*\b(?:with|maintaining|maintain)\s+construction\s+consistent with\s+\{BACK\}(?=$|[\s,.;:])[,.]?/gi, '');
      }

      const prevShot = idx > 0 ? lines[idx - 1].shot : '';
      const wantsCloser = /tiến gần|bước tới|lại gần|đi tới/i.test(l.actionVi || '')
        || (prevShot === 'full-body' && /^(?:medium-full|waist-up|close-up)$/i.test(l.shot || '') && /\bcloser\b/i.test(txt));
      const hasStepVerb = /\b(?:walks?|steps?\s+(?:forward|closer|toward)|moves?\s+closer)\b/i.test(txt);
      if (wantsCloser && !hasStepVerb) {
        const framing = l.shot || 'medium-full';
        txt = `${pronoun} walks 2-3 smooth steps forward closer to the camera into a closer ${framing} framing (upper body and waist fill more of the frame) while keeping the camera fixed. ${txt}`;
      }
    }

    const overrides = isIntroHoldBeat ? { OUTFIT: heldProductTag } : {};
    let bodyText = fixModelGrammar(replaceVars(txt, overrides))
      .replace(/,\s*$/g, '.')
      .replace(/^[a-z]/, (c) => c.toUpperCase());

    if (isMuse) {
      const trLabel = TRANSITION_LABELS[l.transition] || '';
      const frameTag = [trLabel, l.framing ? sanitizeFlowMotionText(l.framing) : ''].filter(Boolean).join(' | ');
      const extras = [];
      const lowBody = bodyText.toLowerCase();
      if (l.handsProps) {
        const hp = sanitizeFlowMotionText(l.handsProps);
        if (hp && !lowBody.includes(hp.toLowerCase().slice(0, 18))) extras.push(`Hands/props: ${hp.replace(/\.$/, '')}.`);
      }
      const facialParts = [];
      if (l.facialArc) {
        const fa = sanitizeFlowMotionText(l.facialArc);
        if (fa && !lowBody.includes(fa.toLowerCase().slice(0, 16))) facialParts.push(fa.replace(/\.$/, ''));
      }
      if (l.gazeExpression) {
        const ge = sanitizeFlowMotionText(l.gazeExpression);
        if (ge && !lowBody.includes(ge.toLowerCase().slice(0, 18))) facialParts.push(ge.replace(/\.$/, ''));
      }
      if (facialParts.length) extras.push(`Facial acting & gaze: ${facialParts.join(' — ')}.`);
      if (l.microExpressions) {
        const me = sanitizeFlowMotionText(l.microExpressions);
        if (me && !lowBody.includes(me.toLowerCase().slice(0, 18))) extras.push(`Micro-expressions: ${me.replace(/\.$/, '')}.`);
      }
      if (l.hairFabricPhysics) {
        const hf = sanitizeFlowMotionText(l.hairFabricPhysics);
        if (hf && !lowBody.includes(hf.toLowerCase().slice(0, 18))) extras.push(`Hair & fabric: ${hf.replace(/\.$/, '')}.`);
      }
      if (l.pacing) {
        const pc = sanitizeFlowMotionText(l.pacing);
        if (pc && !lowBody.includes(pc.toLowerCase().slice(0, 14))) extras.push(`Pacing: ${pc.replace(/\.$/, '')}.`);
      }
      const prefix = frameTag ? `[${frameTag}] ` : '';
      const extraText = extras.length ? ' ' + fixModelGrammar(replaceVars(extras.join(' '), overrides)) : '';
      return `${fmtSec(a)}-${fmtSec(Math.max(a + 0.2, b))}s: ${prefix}${bodyText}${extraText}`;
    }

    return `${fmtSec(a)}-${fmtSec(Math.max(a + 0.2, b))}s: ${bodyText}`;
  });

  if (isMuse && motion?.facialActingArcEn) {
    const cleanArc = sanitizeFlowMotionText(motion.facialActingArcEn).trim();
    if (cleanArc) compiled.push(`Facial Acting Arc: ${cleanArc}`);
  }
  if (isMuse && motion?.museDirectivesEn) {
    let cleanMuse = sanitizeFlowMotionText(motion.museDirectivesEn).trim();
    if (cleanMuse) {
      if (!/\b(tempo|rush|speed-ramp|unhurried)\b/i.test(cleanMuse)) {
        cleanMuse = `${cleanMuse.replace(/\.$/, '')}. Smooth unhurried natural tempo: give every beat full graceful completion, never speed-ramp or rush hand/body actions.`;
      }
      compiled.push(`Muse Continuity & Realism Directives: ${cleanMuse}`);
    }
  }

  if (motion?.cameraStyle) {
    const cleanCam = sanitizeFlowMotionText(motion.cameraStyle)
      .replace(/Camera motion and exact cut points are inferred from sampled frames\.?/gi, '')
      .replace(/\.{2,}/g, '.')
      .replace(/\s*\.\s*$/, '')
      .trim();
    if (cleanCam) compiled.unshift(`Camera: ${cleanCam}.`);
  }
  if (!inScene) {
    const modelRef = vars.MODEL || '{MODEL}';
    const outfitRef = vars.OUTFIT || '{OUTFIT}';
    const bgRef = vars.BG || '{BG}';
    compiled.unshift(`Scene & Camera Lock: Strictly preserve the exact background room/location, furniture, lighting, color tone, camera angle, perspective and framing of ${bgRef} across every frame; never invent, swap or redesign the scene. Completely silent video (no voice, no music, no sound effects).`);
    compiled.unshift(`Outfit Lock: ${modelRef} is ALREADY wearing the exact complete outfit from ${outfitRef} from 0.0s to the final frame — never invent, add, or swap garment types.`);
    compiled.unshift(`Body Lock: Preserve 1:1 the exact real body proportions, height, build, shoulders, bust/chest, waist, hips, thighs and head-to-body ratio of ${modelRef} in every frame; never slim, flatten, shrink, bulk up, reshape or copy the reference video's body.`);
  }
  return compiled.join('\n');
}
