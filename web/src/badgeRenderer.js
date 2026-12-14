// Bộ vẽ khung mã & chữ ký vector sắc nét 2K (phong cách Laurel calligraphy, cành hoa lá & chế độ không khung).
// Xuất cả hàm preview & render PNG chuẩn 2K để giao diện kéo thả khớp 100% với ảnh FFmpeg in thật.

export const BADGE_FONTS = {
  laurel_script: {
    label: '🌿 Laurel Script',
    hint: 'Alex Brush — chữ ký thanh thoát kiểu mẫu Laurel',
    font: "'Alex Brush', cursive",
    loadSpec: "400 48px 'Alex Brush'",
    weight: 400,
    scaleMult: 1.42,
    script: true,
  },
  great_vibes: {
    label: '✒️ Romantic Script',
    hint: 'Great Vibes — chữ ký bay bổng mềm mại',
    font: "'Great Vibes', cursive",
    loadSpec: "400 48px 'Great Vibes'",
    weight: 400,
    scaleMult: 1.42,
    script: true,
  },
  parisienne: {
    label: '🌸 Parisienne',
    hint: 'Nét bút mảnh kiểu Pháp, thoáng mắt',
    font: "'Parisienne', cursive",
    loadSpec: "400 48px 'Parisienne'",
    weight: 400,
    scaleMult: 1.34,
    script: true,
  },
  allura: {
    label: '🎀 Allura',
    hint: 'Chữ ký dịu dàng, dễ đọc số mã',
    font: "'Allura', cursive",
    loadSpec: "400 48px 'Allura'",
    weight: 400,
    scaleMult: 1.44,
    script: true,
  },
  sacramento: {
    label: '🪶 Sacramento',
    hint: 'Nét viết tay mảnh hiện đại',
    font: "'Sacramento', cursive",
    loadSpec: "400 48px 'Sacramento'",
    weight: 400,
    scaleMult: 1.48,
    script: true,
  },
  dancing_script: {
    label: '🕊️ Boutique Script',
    hint: 'Dancing Script — nét đậm vừa, cực rõ trên điện thoại',
    font: "'Dancing Script', cursive",
    loadSpec: "700 48px 'Dancing Script'",
    weight: 700,
    scaleMult: 1.26,
    script: true,
  },
  cormorant: {
    label: '👑 Luxury Serif',
    hint: 'Cormorant Garamond — nét chân mảnh tạp chí cao cấp',
    font: "'Cormorant Garamond', Georgia, serif",
    loadSpec: "700 48px 'Cormorant Garamond'",
    weight: 700,
    scaleMult: 1.18,
    script: false,
  },
  cinzel: {
    label: '✨ Editorial Cinzel',
    hint: 'Chữ in hoa thanh lịch kiểu thương hiệu Romantic Couple',
    font: "'Cinzel', Georgia, serif",
    loadSpec: "700 48px 'Cinzel'",
    weight: 700,
    scaleMult: 0.98,
    script: false,
  },
  boutique_female: {
    label: '🌷 Quicksand',
    hint: 'Bo tròn nữ tính dễ đọc',
    font: "'Quicksand', 'Segoe UI', sans-serif",
    loadSpec: "700 48px 'Quicksand'",
    weight: 700,
    scaleMult: 1.0,
    script: false,
  },
  modern_male: {
    label: '⚡ Space Grotesk',
    hint: 'Hiện đại gọn sắc (hợp tab Nam)',
    font: "'Space Grotesk', 'Montserrat', 'Segoe UI', sans-serif",
    loadSpec: "700 48px 'Space Grotesk'",
    weight: 700,
    scaleMult: 1.0,
    script: false,
  },
};

export const LEGACY_BADGE_FONTS = {
  editorial_serif: {
    label: 'Tạp chí (Playfair)',
    font: "'Playfair Display', Georgia, serif",
    loadSpec: "700 48px 'Playfair Display'",
    weight: 700,
    scaleMult: 1.04,
    script: false,
  },
  classic: {
    label: 'Cổ điển',
    font: "'Segoe UI', Roboto, Arial, sans-serif",
    loadSpec: '',
    weight: 700,
    scaleMult: 1.0,
    script: false,
  },
};

export const BADGE_FRAMES = {
  none: { label: '🚫 Không khung', hint: 'Chỉ in chữ trực tiếp lên ảnh (không nền, không viền)' },
  laurel_wreath: { label: '🌿 Vòng lá nguyệt quế', hint: 'Khung mảnh với 2 nhánh lá nguyệt quế đối xứng' },
  botanical_corners: { label: '🌸 Hoa lá cổ điển', hint: 'Khung viền đôi điểm cụm hoa nhỏ & lá ở góc chéo' },
  vine_arch: { label: '🍃 Cành lá dây leo', hint: 'Không đóng hộp kín — cành hoa lá mảnh uốn trên dưới chữ' },
  floral_oval: { label: '🌼 Khung oval cành hoa', hint: 'Khung oval bo mềm điểm nhánh hoa 2 đầu' },
  boutique_pill: { label: '✨ Khung tối giản', hint: 'Khung bo tròn kính mờ hiện đại' },
};

export const BADGE_TONES = {
  light: {
    label: '🤍 Trắng ngọc',
    color: '#ffffff',
    stroke: 'rgba(255, 248, 240, 0.90)',
    accent: '#fff1dc',
    bg: 'rgba(22, 16, 26, 0.48)',
    shadow: 'rgba(0, 0, 0, 0.70)',
    noFrameStroke: 'rgba(18, 12, 22, 0.50)',
  },
  champagne: {
    label: '✨ Vàng champagne',
    color: '#fbf0d8',
    stroke: 'rgba(245, 218, 164, 0.92)',
    accent: '#f7dba0',
    bg: 'rgba(26, 20, 14, 0.54)',
    shadow: 'rgba(0, 0, 0, 0.72)',
    noFrameStroke: 'rgba(24, 18, 10, 0.52)',
  },
  ink: {
    label: '🖤 Đen mực',
    color: '#1f1a17',
    stroke: 'rgba(42, 34, 28, 0.84)',
    accent: '#5c4635',
    bg: 'rgba(255, 250, 244, 0.80)',
    shadow: 'rgba(255, 255, 255, 0.85)',
    noFrameStroke: 'rgba(255, 252, 246, 0.88)',
  },
};

export function fontConfigOf(styleId) {
  return BADGE_FONTS[styleId] || LEGACY_BADGE_FONTS[styleId] || BADGE_FONTS.laurel_script;
}

export function toneConfigOf(toneId) {
  return BADGE_TONES[toneId] || BADGE_TONES.light;
}

/** Chuyển mã in hoa sang dạng chữ mềm (Aodai_01) khi dùng font chữ ký viết tay. */
export function formatBadgeVisualText(text, styleId = 'laurel_script', softCase = true) {
  const raw = String(text || '');
  const cfg = fontConfigOf(styleId);
  if (!raw || !softCase || !cfg.script) return raw;
  return raw
    .toLowerCase()
    .replace(/(^|[\s·_/+-])([a-zà-ỹ])/giu, (_, sep, ch) => sep + ch.toUpperCase());
}

/** Đảm bảo Google Font đã nạp xong trước khi vẽ Canvas (giúp preview & PNG 2K khớp nét 100%). */
export async function ensureBadgeFontLoaded(styleId) {
  const cfg = fontConfigOf(styleId);
  if (typeof document === 'undefined' || !document.fonts) return;
  try {
    const loads = [];
    if (cfg.loadSpec) loads.push(document.fonts.load(cfg.loadSpec));
    loads.push(document.fonts.load("600 36px 'Cormorant Garamond'"));
    await Promise.all(loads);
    await document.fonts.ready;
  } catch {}
}

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) return ctx.roundRect(x, y, w, h, r);
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawLeaf(ctx, x, y, len, wid, angle, fillStyle, strokeStyle, lw) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(len * 0.45, -wid, len, 0);
  ctx.quadraticCurveTo(len * 0.45, wid, 0, 0);
  ctx.closePath();
  ctx.fillStyle = fillStyle;
  ctx.globalAlpha = 0.36;
  ctx.fill();
  ctx.globalAlpha = 0.96;
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lw * 1.15;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(len * 0.78, 0);
  ctx.globalAlpha = 0.65;
  ctx.lineWidth = lw * 0.85;
  ctx.stroke();
  ctx.restore();
}

function drawBlossom(ctx, x, y, r, strokeStyle, accentStyle, lw) {
  ctx.save();
  ctx.translate(x, y);
  for (let i = 0; i < 5; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI * 2) / 5 - Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-r * 0.55, -r * 0.45, -r * 0.42, -r * 1.1, 0, -r);
    ctx.bezierCurveTo(r * 0.42, -r * 1.1, r * 0.55, -r * 0.45, 0, 0);
    ctx.fillStyle = strokeStyle;
    ctx.globalAlpha = 0.22;
    ctx.fill();
    ctx.globalAlpha = 0.92;
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lw * 0.85;
    ctx.stroke();
    ctx.restore();
  }
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(1.2, r * 0.24), 0, Math.PI * 2);
  ctx.fillStyle = accentStyle;
  ctx.globalAlpha = 0.95;
  ctx.fill();
  ctx.restore();
}

function drawLaurelSide(ctx, ax, cy, spanH, dir, tone, lw) {
  ctx.save();
  ctx.strokeStyle = tone.stroke;
  ctx.lineWidth = lw * 1.15;
  ctx.lineCap = 'round';

  const tipX = ax - dir * spanH * 0.08;
  const topY = cy - spanH * 0.44;
  const botY = cy + spanH * 0.44;
  const ctrlX = ax + dir * spanH * 0.40;

  // Thân cành uốn cong ôm hai bên chữ, chừa thoáng hoàn toàn phần chữ ở giữa
  ctx.beginPath();
  ctx.moveTo(tipX, topY);
  ctx.quadraticCurveTo(ctrlX, cy, tipX, botY);
  ctx.globalAlpha = 0.92;
  ctx.stroke();

  const pts = [0.14, 0.32, 0.50, 0.68, 0.86];
  const quadPt = (t) => {
    const omt = 1 - t;
    return {
      x: omt * omt * tipX + 2 * omt * t * ctrlX + t * t * tipX,
      y: omt * omt * topY + 2 * omt * t * cy + t * t * botY,
    };
  };
  for (let i = 0; i < pts.length; i++) {
    const t = pts[i];
    const p = quadPt(t);
    const lLen = spanH * (0.20 - Math.abs(t - 0.5) * 0.08);
    const lWid = lLen * 0.36;
    const outAngle = dir < 0 ? Math.PI : 0;
    drawLeaf(ctx, p.x, p.y, lLen, lWid, outAngle + dir * (t - 0.5) * 0.85 - 0.42, tone.accent, tone.stroke, lw);
    drawLeaf(ctx, p.x, p.y, lLen * 0.86, lWid * 0.86, outAngle + dir * (t - 0.5) * 0.85 + 0.46, tone.accent, tone.stroke, lw);
  }
  ctx.beginPath();
  ctx.arc(tipX, topY - lw * 1.5, Math.max(1.8, lw * 1.35), 0, Math.PI * 2);
  ctx.fillStyle = tone.accent;
  ctx.globalAlpha = 0.95;
  ctx.fill();
  ctx.restore();
}

function drawFrameArt(ctx, w, h, m, frameId, tone) {
  const lw = Math.max(1.4, m.font * 0.036);
  if (frameId === 'none') return;

  if (frameId === 'boutique_pill') {
    roundRectPath(ctx, lw / 2, lw / 2, w - lw, h - lw, Math.max(2, h / 2 - lw / 2));
    ctx.fillStyle = tone.bg;
    ctx.fill();
    ctx.strokeStyle = tone.stroke;
    ctx.lineWidth = lw * 1.15;
    ctx.stroke();
    return;
  }

  if (frameId === 'laurel_wreath') {
    const padOuter = m.font * 0.54;
    const bx = padOuter;
    const by = lw * 1.8;
    const bw = w - padOuter * 2;
    const bh = h - lw * 3.6;
    roundRectPath(ctx, bx, by, bw, bh, bh / 2);
    ctx.fillStyle = tone.bg;
    ctx.fill();
    ctx.strokeStyle = tone.stroke;
    ctx.globalAlpha = 0.65;
    ctx.lineWidth = lw * 0.95;
    ctx.stroke();
    ctx.globalAlpha = 1;
    drawLaurelSide(ctx, padOuter, h / 2, bh * 0.98, -1, tone, lw);
    drawLaurelSide(ctx, w - padOuter, h / 2, bh * 0.98, 1, tone, lw);
    return;
  }

  if (frameId === 'botanical_corners') {
    const inset = m.font * 0.24;
    const bx = inset;
    const by = inset;
    const bw = w - inset * 2;
    const bh = h - inset * 2;
    const r = Math.min(m.radius, bh * 0.34);

    roundRectPath(ctx, bx, by, bw, bh, r);
    ctx.fillStyle = tone.bg;
    ctx.fill();
    ctx.strokeStyle = tone.stroke;
    ctx.lineWidth = lw;
    ctx.stroke();

    // Đường viền mảnh thứ 2 bên trong
    const gap = lw * 2.3;
    roundRectPath(ctx, bx + gap, by + gap, bw - gap * 2, bh - gap * 2, Math.max(2, r - gap));
    ctx.strokeStyle = tone.accent;
    ctx.globalAlpha = 0.6;
    ctx.lineWidth = lw * 0.7;
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Cụm hoa nhỏ & lá ở góc trên trái và góc dưới phải
    const br = m.font * 0.19;
    drawLeaf(ctx, bx + bw * 0.03, by + lw * 0.4, br * 2.1, br * 0.68, -0.25, tone.accent, tone.stroke, lw * 0.85);
    drawLeaf(ctx, bx + lw * 0.5, by + bh * 0.22, br * 1.9, br * 0.65, 1.35, tone.accent, tone.stroke, lw * 0.85);
    drawBlossom(ctx, bx + lw * 1.2, by + lw * 1.2, br, tone.stroke, tone.accent, lw);

    drawLeaf(ctx, bx + bw * 0.97, by + bh - lw * 0.4, br * 2.1, br * 0.68, Math.PI - 0.25, tone.accent, tone.stroke, lw * 0.85);
    drawLeaf(ctx, bx + bw - lw * 0.5, by + bh * 0.78, br * 1.9, br * 0.65, -Math.PI / 2 - 0.22, tone.accent, tone.stroke, lw * 0.85);
    drawBlossom(ctx, bx + bw - lw * 1.2, by + bh - lw * 1.2, br, tone.stroke, tone.accent, lw);
    return;
  }

  if (frameId === 'vine_arch') {
    // Không đóng hộp: vầng sáng mềm + dây leo hoa lá uốn nhẹ phía trên và dưới dòng chữ
    const cx = w / 2;
    const cy = h / 2;
    const grad = ctx.createRadialGradient(cx, cy, h * 0.1, cx, cy, w * 0.55);
    grad.addColorStop(0, tone.bg);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const drawBranch = (yBase, flip) => {
      const s = flip ? -1 : 1;
      const halfSpan = Math.min(w * 0.43, w * 0.36 + m.font * 0.3);
      ctx.save();
      ctx.strokeStyle = tone.stroke;
      ctx.lineWidth = lw * 0.95;
      ctx.lineCap = 'round';
      for (const dir of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(cx + dir * m.font * 0.2, yBase);
        ctx.quadraticCurveTo(cx + dir * halfSpan * 0.55, yBase - s * m.font * 0.12, cx + dir * halfSpan, yBase + s * m.font * 0.05);
        ctx.globalAlpha = 0.85;
        ctx.stroke();
        const leaf1X = cx + dir * halfSpan * 0.44;
        const leaf2X = cx + dir * halfSpan * 0.74;
        const aBase = dir > 0 ? 0 : Math.PI;
        drawLeaf(ctx, leaf1X, yBase - s * lw * 1.5, m.font * 0.26, m.font * 0.085, aBase - dir * s * 0.55, tone.accent, tone.stroke, lw * 0.8);
        drawLeaf(ctx, leaf2X, yBase - s * lw * 0.8, m.font * 0.22, m.font * 0.075, aBase + dir * s * 0.45, tone.accent, tone.stroke, lw * 0.8);
      }
      drawBlossom(ctx, cx, yBase, m.font * 0.13, tone.stroke, tone.accent, lw * 0.9);
      ctx.restore();
    };
    drawBranch(m.font * 0.26, false);
    drawBranch(h - m.font * 0.26, true);
    return;
  }

  if (frameId === 'floral_oval') {
    const padX = m.font * 0.34;
    const bx = padX;
    const by = lw * 2;
    const bw = w - padX * 2;
    const bh = h - lw * 4;
    roundRectPath(ctx, bx, by, bw, bh, bh / 2);
    ctx.fillStyle = tone.bg;
    ctx.fill();
    ctx.strokeStyle = tone.stroke;
    ctx.lineWidth = lw;
    ctx.stroke();

    const r = m.font * 0.15;
    for (const [edgeX, dir] of [[bx, -1], [bx + bw, 1]]) {
      const a0 = dir < 0 ? Math.PI : 0;
      drawLeaf(ctx, edgeX, h * 0.5, m.font * 0.30, m.font * 0.10, a0 - 0.52, tone.accent, tone.stroke, lw * 0.85);
      drawLeaf(ctx, edgeX, h * 0.5, m.font * 0.30, m.font * 0.10, a0 + 0.52, tone.accent, tone.stroke, lw * 0.85);
      drawBlossom(ctx, edgeX, h * 0.5, r, tone.stroke, tone.accent, lw * 0.85);
    }
  }
}

export function badgeMetrics(frameH, scale = 1) {
  const font = Math.max(10, Math.round((frameH || 1280) * 0.036 * (Number(scale) || 1)));
  return { font, padX: Math.round(font * 0.62), padY: Math.round(font * 0.34), radius: Math.round(font * 0.38) };
}

/**
 * Vẽ badge PNG vector và trả `{ dataUrl, width, height, displayText }` ở đúng độ phân giải ảnh thật.
 * Hỗ trợ truyền styleId dạng chuỗi (cũ) hoặc object `{ style, frame, tone, softCase }`.
 */
export function renderBadgeData(text, frame, scale, styleOrPrefs = 'laurel_script') {
  const prefs = typeof styleOrPrefs === 'object' && styleOrPrefs
    ? styleOrPrefs
    : { style: styleOrPrefs, frame: styleOrPrefs === 'modern_male' ? 'boutique_pill' : 'laurel_wreath', tone: 'light', softCase: styleOrPrefs !== 'modern_male' };
  const styleId = prefs.style || 'laurel_script';
  const frameId = BADGE_FRAMES[prefs.frame] ? prefs.frame : 'laurel_wreath';
  const tone = toneConfigOf(prefs.tone);
  const fcfg = fontConfigOf(styleId);
  const displayText = formatBadgeVisualText(text, styleId, prefs.softCase !== false);

  const base = badgeMetrics(frame?.height || 1280, scale);
  const fontPx = Math.max(12, Math.round(base.font * (fcfg.scaleMult || 1)));
  const m = {
    font: fontPx,
    padX: Math.round(fontPx * (frameId === 'none' ? 0.24 : frameId === 'laurel_wreath' ? 1.28 : frameId === 'floral_oval' ? 0.95 : frameId === 'botanical_corners' ? 0.86 : frameId === 'vine_arch' ? 0.62 : 0.65)),
    padY: Math.round(fontPx * (frameId === 'none' ? 0.22 : frameId === 'vine_arch' ? 0.58 : frameId === 'botanical_corners' ? 0.44 : 0.36)),
    radius: Math.round(fontPx * 0.36),
  };

  const canvas = document.createElement('canvas');
  let ctx = canvas.getContext('2d');
  const fontDecl = `${fcfg.weight || 400} ${fontPx}px ${fcfg.font}`;
  ctx.font = fontDecl;
  const tm = ctx.measureText(displayText);
  const bboxW = (tm.actualBoundingBoxLeft || 0) + (tm.actualBoundingBoxRight || 0);
  const textW = Math.ceil(Math.max(tm.width, bboxW));
  const textH = Math.ceil(Math.max(fontPx * 1.24, (tm.actualBoundingBoxAscent || 0) + (tm.actualBoundingBoxDescent || 0) + fontPx * 0.2));

  canvas.width = Math.max(8, textW + m.padX * 2);
  canvas.height = Math.max(8, textH + m.padY * 2);
  ctx = canvas.getContext('2d');

  drawFrameArt(ctx, canvas.width, canvas.height, m, frameId, tone);

  ctx.font = fontDecl;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const shiftLeft = ((tm.actualBoundingBoxRight || tm.width / 2) - (tm.actualBoundingBoxLeft || tm.width / 2)) * 0.08;
  const tx = canvas.width / 2 - (fcfg.script ? shiftLeft : 0);
  const ty = canvas.height / 2 + fontPx * 0.03;

  if (frameId === 'none') {
    ctx.lineJoin = 'round';
    ctx.strokeStyle = tone.noFrameStroke;
    ctx.lineWidth = Math.max(2, Math.round(fontPx * 0.09));
    ctx.strokeText(displayText, tx, ty);
  }

  ctx.fillStyle = tone.color;
  ctx.shadowColor = tone.shadow;
  ctx.shadowBlur = Math.max(2, Math.round(fontPx * (frameId === 'none' ? 0.16 : 0.09)));
  ctx.shadowOffsetY = Math.max(1, Math.round(fontPx * 0.025));
  ctx.fillText(displayText, tx, ty);

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: canvas.width,
    height: canvas.height,
    displayText,
  };
}

export function renderBadgePng(text, frame, scale, styleOrPrefs = 'laurel_script') {
  return renderBadgeData(text, frame, scale, styleOrPrefs).dataUrl;
}

export const DEFAULT_BRAND_LOGO_POS = { x: 0.905, y: 0.95, scale: 1, opacity: 1, coverGemini: true };

/**
 * Vẽ logo dạng chữ thương hiệu gọn đẹp ở góc phải dưới (dùng khi người dùng chưa tải ảnh PNG logo).
 * Nền kính mờ nhẹ + viền mảnh giúp che trọn ngôi sao Gemini bên dưới mà vẫn sang mắt.
 */
export function renderBrandTextData(text, frame, scale = 1, prefs = {}) {
  const displayText = String(text || '').trim() || 'BRAND';
  const tone = toneConfigOf(prefs.tone);
  const fh = frame?.height || 1280;
  const fw = frame?.width || Math.round(fh * (9 / 16));
  const sc = Math.min(3, Math.max(0.3, Number(scale) || 1));
  const fontPx = Math.max(12, Math.round(fh * 0.022 * sc));
  const fcfg = fontConfigOf(prefs.style || 'modern_male');
  const useScript = !!fcfg.script;
  const weight = useScript ? 600 : (fcfg.weight || 700);
  const fontFamily = useScript ? "'Cormorant Garamond', Georgia, serif" : fcfg.font;
  const fontDecl = `${weight} ${fontPx}px ${fontFamily}`;

  const canvas = document.createElement('canvas');
  let ctx = canvas.getContext('2d');
  ctx.font = fontDecl;
  const tm = ctx.measureText(displayText);
  const minW = Math.round(fw * 0.125 * sc);
  const padX = Math.round(fontPx * 0.72);
  const padY = Math.round(fontPx * 0.42);
  const rawW = Math.ceil(tm.width) + padX * 2;
  canvas.width = Math.max(minW, rawW);
  canvas.height = Math.max(Math.round(fontPx * 2.1), Math.ceil(fontPx * 1.3) + padY * 2);
  ctx = canvas.getContext('2d');

  const lw = Math.max(1.2, fontPx * 0.05);
  const r = canvas.height / 2 - lw;
  roundRectPath(ctx, lw, lw, canvas.width - lw * 2, canvas.height - lw * 2, Math.max(4, r));
  ctx.fillStyle = prefs.tone === 'ink' ? 'rgba(255, 250, 244, 0.90)' : 'rgba(18, 14, 22, 0.78)';
  ctx.fill();
  ctx.strokeStyle = tone.stroke;
  ctx.lineWidth = lw;
  ctx.stroke();

  ctx.font = fontDecl;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = tone.color;
  ctx.shadowColor = tone.shadow;
  ctx.shadowBlur = Math.max(2, Math.round(fontPx * 0.1));
  ctx.fillText(displayText, canvas.width / 2, canvas.height / 2 + fontPx * 0.04);

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: canvas.width,
    height: canvas.height,
    displayText,
  };
}

export function renderBrandTextPng(text, frame, scale = 1, prefs = {}) {
  return renderBrandTextData(text, frame, scale, prefs).dataUrl;
}
