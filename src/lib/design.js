// Design model, 24 templates, and the canvas renderer for the title/logo overlay.
// The SAME drawOverlay() is used for the live preview and for the final render → WYSIWYG.

export const W = 1080, H = 1920;

export const DEFAULT_DESIGN = {
  layout: { mode: 'blur', videoY: 50, videoScale: 100, zoom: 100, blur: 20, dim: 35, cropX: 50, cropY: 50, bgColor: '#000000',
    // "game" mode: camera region of the source (fractions) shown on top (split) or as a floating box (pip)
    cam: { x: 0.7, y: 0.05, w: 0.28, h: 0.3 }, camAr: 0, camLayout: 'split', camSplit: 40, camPos: 'top',
    pipX: 74, pipY: 16, pipW: 42, camShape: 'rect', camBorder: true, camBorderColor: '#FFFFFF' },
  title: { show: true, aiWrite: true, upper: false, text: 'Tiêu đề hook thu hút sẽ nằm ở đây', font: 'Segoe UI', size: 56, bold: true,
    color: '#111111', outline: false, outlineColor: '#000000', outlineWidth: 2, box: true, boxColor: '#FFFFFF', boxOpacity: 100, radius: 18,
    width: 80, scale: 100, x: 50, y: 18 },
  sub: { show: true, upper: false, style: 'hormozi', font: 'Segoe UI', size: 58, wordsPerLine: 4, color: '#FFFFFF', accent: '#FFD400', outline: '#000000', outlineWidth: 4, y: 72 },
  audio: { volume: 100, bgm: '', bgmVolume: 15, fadeIn: true, fadeOut: true },
  logo: { show: true, path: '', x: 86, y: 6, size: 16, opacity: 90 },
  chat: { show: false, x: 5, y: 50, w: 62, h: 20, size: 40, font: 'Segoe UI', color: '#FFFFFF', nameColor: '#FFD400', outline: false,
    bg: '#000000', bgOpacity: 45, radius: 18 },
};

export const FONTS = ['Segoe UI', 'Segoe UI Black', 'Arial', 'Arial Black', 'Tahoma', 'Verdana', 'Bahnschrift', 'Calibri', 'Cambria', 'Times New Roman', 'Georgia', 'Trebuchet MS', 'Impact'];

export const SUB_STYLES = [
  { id: 'auto', name: 'Tự động (AI chọn theo cảm xúc)' },
  { id: 'karaoke', name: 'Karaoke Highlight' },
  { id: 'wordpop', name: 'Word-by-Word Pop' },
  { id: 'yellowbox', name: 'Yellow Box Active' },
  { id: 'bounce', name: 'Bounce / Scale-In' },
  { id: 'hormozi', name: 'Hormozi Dual-Color' },
  { id: 'typewriter', name: 'Typewriter' },
  { id: 'neon', name: 'Neon Glow / Spotlight' },
  { id: 'classic', name: 'Classic Clean Box' },
  { id: 'rainbow', name: 'Multi-Color Rainbow' },
  { id: 'minimal', name: 'Minimalist Cinematic' },
  { id: 'dualline', name: 'Dual-Line Alternating' },
];

export const FRAME_MODES = [
  { id: 'blur', name: 'Nền mờ 16:9' },
  { id: 'full', name: 'Full dọc 9:16' },
  { id: 'black', name: 'Nền màu trơn' },
  { id: 'game', name: 'Camera + Game' },
];

export const CUT_MODES = [
  { id: 'viral', name: 'Ghép kịch bản Viral' },
  { id: 'highlight', name: 'Highlight liền mạch' },
  { id: 'podcast', name: 'Trích dẫn Podcast' },
  { id: 'funny', name: 'Khoảnh khắc hài / Reaction' },
  { id: 'edu', name: 'Kiến thức / Mẹo hay' },
  { id: 'story', name: 'Kể chuyện cảm xúc' },
];
export const LENGTHS = [
  { id: 'auto', name: 'Tự động (AI quyết định)' }, { id: 'short', name: '15 – 30 giây' }, { id: 'medium', name: '30 – 60 giây' },
  { id: 'long', name: '60 – 90 giây' }, { id: 'xlong', name: '90 – 180 giây' },
];
export const COUNTS = [{ id: 'auto', name: 'Tự động (AI chọn)' }, ...[1, 2, 3, 5, 8, 10, 15].map((n) => ({ id: String(n), name: `${n} clip` }))];
export const LANGS = [
  { id: 'source', name: 'Theo video gốc (99 tiếng)' }, { id: 'vi', name: 'Tiếng Việt' }, { id: 'en', name: 'English' }, { id: 'ja', name: '日本語' },
  { id: 'zh', name: '中文' }, { id: 'ko', name: '한국어' }, { id: 'es', name: 'Español' }, { id: 'fr', name: 'Français' }, { id: 'de', name: 'Deutsch' },
  { id: 'pt', name: 'Português' }, { id: 'th', name: 'ไทย' }, { id: 'id', name: 'Bahasa Indonesia' }, { id: 'hi', name: 'हिन्दी' }, { id: 'ru', name: 'Русский' },
];
export const THREADS = [
  { id: 1, name: '1 luồng (Máy nhẹ)' }, { id: 2, name: '2 luồng (Cân bằng)' }, { id: 3, name: '3 luồng' }, { id: 4, name: '4 luồng (Máy khỏe)' }, { id: 6, name: '6 luồng (Card mạnh)' },
];

// ---------- templates ----------
const T = (id, name, desc, cat, o = {}) => ({ id, name, desc, cat, frame: o.layout?.mode || 'blur', o });
const whiteBox = { box: true, boxColor: '#FFFFFF', color: '#111111', outline: false };
const yellowBox = { box: true, boxColor: '#FFD400', color: '#111111', outline: false };
const noBoxWhite = { box: false, color: '#FFFFFF', outline: true, outlineColor: '#000000', outlineWidth: 6 };

export const TEMPLATES = [
  T('hormozi', 'Hormozi Chuẩn (16:9 Mờ)', 'Nền mờ 16:9 · Tiêu đề trắng sạch · Phụ đề đậm nổi', 'viral', { layout: { mode: 'blur' }, title: whiteBox, sub: { style: 'hormozi', accent: '#FFD400', wordsPerLine: 3, size: 64 } }),
  T('goldbox', 'Hộp Vàng Nổi Bật (Full 9:16)', 'Full dọc 9:16 · Tiêu đề vàng đậm · Hộp vàng nhấn từ', 'viral', { layout: { mode: 'full' }, title: yellowBox, sub: { style: 'yellowbox', accent: '#FFD400', wordsPerLine: 3, size: 62 } }),
  T('autoemo', 'AI Tự Chọn Theo Cảm Xúc', 'Nền mờ 16:9 · Gemini tự phối kiểu phụ đề theo nhịp clip', 'viral', { layout: { mode: 'blur' }, title: whiteBox, sub: { style: 'auto' } }),
  T('whitebold', 'Trắng Đậm Cổ Điển (Full 9:16)', 'Full 9:16 không tiêu đề · Chữ trắng nhấn vàng rõ nét', 'viral', { layout: { mode: 'full' }, title: { show: false }, sub: { style: 'karaoke', accent: '#FFD400', size: 64, y: 70 } }),
  T('wordpop', 'Bật Từng Từ Nhanh (Full 9:16)', 'Full 9:16 · 1 từ/nhịp cỡ lớn · Giữ mắt người xem cực lâu', 'viral', { layout: { mode: 'full' }, title: whiteBox, sub: { style: 'wordpop', wordsPerLine: 1, size: 92, upper: true, y: 62 } }),
  T('impact', 'Thể Thao & Kịch Tính (Impact)', 'Full 9:16 · Tiêu đề đen chữ trắng · Nhấn đỏ sắc nét', 'viral', { layout: { mode: 'full' }, title: { box: true, boxColor: '#111111', color: '#FFFFFF', font: 'Impact', bold: false }, sub: { style: 'hormozi', accent: '#FF3B3B', font: 'Impact' } }),
  T('neonnight', 'Neon Đêm Cyberpunk', 'Nền mờ tối · Phụ đề neon xanh phát sáng', 'viral', { layout: { mode: 'blur', dim: 60 }, title: { ...noBoxWhite, color: '#7DF9FF' }, sub: { style: 'neon', accent: '#00E5FF' } }),
  T('rainbow', 'Cầu Vồng Gen Z', 'Full 9:16 · Mỗi từ một màu · Năng lượng trẻ trung', 'viral', { layout: { mode: 'full' }, title: whiteBox, sub: { style: 'rainbow', size: 66, wordsPerLine: 3 } }),
  T('podmin', 'Podcast Tối Giản', 'Nền đen · Video giữa · Phụ đề điện ảnh nhẹ nhàng', 'podcast', { layout: { mode: 'black', videoY: 45 }, title: noBoxWhite, sub: { style: 'minimal', y: 66 } }),
  T('podkara', 'Podcast Karaoke Xanh', 'Nền mờ · Karaoke xanh lá dễ theo dõi lời', 'podcast', { layout: { mode: 'blur' }, title: whiteBox, sub: { style: 'karaoke', accent: '#3CF56B', wordsPerLine: 5 } }),
  T('poddual', 'Phỏng Vấn 2 Dòng', 'Nền đen · Phụ đề 2 dòng xen kẽ như hội thoại', 'podcast', { layout: { mode: 'black', videoY: 42 }, title: whiteBox, sub: { style: 'dualline', wordsPerLine: 5, size: 52, y: 68 } }),
  T('podbox', 'Podcast Hộp Cổ Điển', 'Nền mờ · Phụ đề trong hộp đen mờ chuyên nghiệp', 'podcast', { layout: { mode: 'blur' }, title: whiteBox, sub: { style: 'classic', wordsPerLine: 6, size: 50 } }),
  T('newsred', 'Bản Tin Đỏ', 'Nền xanh đậm · Tiêu đề đỏ nổi bật · Phụ đề hộp', 'news', { layout: { mode: 'black', bgColor: '#0B1A33', videoY: 46 }, title: { box: true, boxColor: '#E11D2E', color: '#FFFFFF', upper: true }, sub: { style: 'classic', size: 50, wordsPerLine: 6 } }),
  T('news24', 'Tin Nóng 24h', 'Nền mờ · Tiêu đề hộp vàng · Phụ đề đánh máy', 'news', { layout: { mode: 'blur' }, title: { ...yellowBox, upper: true }, sub: { style: 'typewriter', wordsPerLine: 5 } }),
  T('newsblue', 'Tin Tức Xanh Dương', 'Nền mờ · Tiêu đề hộp xanh · Karaoke xanh nhạt', 'news', { layout: { mode: 'blur' }, title: { box: true, boxColor: '#1D4ED8', color: '#FFFFFF' }, sub: { style: 'karaoke', accent: '#7CC4FF', wordsPerLine: 5 } }),
  T('newsdoc', 'Phóng Sự Điện Ảnh', 'Nền đen · Tiêu đề viền trắng · Phụ đề tối giản', 'news', { layout: { mode: 'black', videoY: 48 }, title: { ...noBoxWhite, font: 'Georgia', bold: false }, sub: { style: 'minimal', font: 'Georgia' } }),
  T('minwhite', 'Tối Giản Trắng', 'Nền mờ · Tiêu đề không hộp · Phụ đề mảnh', 'minimal', { layout: { mode: 'blur' }, title: noBoxWhite, sub: { style: 'minimal' } }),
  T('letterbox', 'Điện Ảnh Letterbox', 'Nền đen · Khung phim · Chữ nhỏ sang trọng', 'minimal', { layout: { mode: 'black', videoY: 50 }, title: { ...noBoxWhite, size: 44, bold: false, y: 24 }, sub: { style: 'minimal', y: 64 } }),
  T('typewriter', 'Chữ Đánh Máy', 'Full 9:16 · Chữ hiện dần từng từ', 'minimal', { layout: { mode: 'full' }, title: whiteBox, sub: { style: 'typewriter', wordsPerLine: 4 } }),
  T('notitle', 'Tối Giản Không Tiêu Đề', 'Full 9:16 · Chỉ phụ đề karaoke trắng', 'minimal', { layout: { mode: 'full' }, title: { show: false }, sub: { style: 'karaoke', accent: '#FFFFFF', color: '#BBBBBB' } }),
  T('reactbounce', 'Reaction Bật Nảy', 'Nền mờ · Tiêu đề vàng viền đen · Phụ đề nảy', 'reaction', { layout: { mode: 'blur' }, title: { ...noBoxWhite, color: '#FFD400' }, sub: { style: 'bounce', accent: '#FFD400' } }),
  T('reactzoom', 'Reaction Phóng To 130%', 'Nền mờ · Zoom cận mặt · Bật từng từ', 'reaction', { layout: { mode: 'blur', zoom: 130, videoScale: 100 }, title: whiteBox, sub: { style: 'wordpop', wordsPerLine: 2, size: 72 } }),
  T('meme', 'Meme Hài Hước', 'Full 9:16 · Tiêu đề hộp trắng to · Phụ đề nảy', 'reaction', { layout: { mode: 'full' }, title: { ...whiteBox, size: 64, font: 'Arial Black', bold: false }, sub: { style: 'bounce', accent: '#4DFF88' } }),
  T('gamingneon', 'Gaming Neon Tím', 'Full 9:16 · Neon tím · Năng lượng game thủ', 'reaction', { layout: { mode: 'full' }, title: { box: true, boxColor: '#7C3AED', color: '#FFFFFF' }, sub: { style: 'neon', accent: '#C084FC' } }),
];
export const TEMPLATE_CATS = [
  { id: 'all', name: 'Tất cả' }, { id: 'viral', name: 'Viral' }, { id: 'podcast', name: 'Podcast' }, { id: 'news', name: 'Tin tức' },
  { id: 'minimal', name: 'Tối giản' }, { id: 'reaction', name: 'Reaction' }, { id: 'mine', name: 'Của tôi' },
];

export function applyTemplate(base, tpl) {
  const o = tpl.o || {};
  const d = structuredClone(DEFAULT_DESIGN);
  // keep user-specific stuff (title text, logo, audio)
  d.title.text = base.title.text;
  d.logo = { ...base.logo };
  d.audio = { ...base.audio };
  d.chat = { ...base.chat };
  d.layout.cam = { ...base.layout.cam }; d.layout.camAr = base.layout.camAr;
  for (const k of ['layout', 'title', 'sub']) Object.assign(d[k], o[k] || {});
  return d;
}

export function mergeDesign(saved) {
  const d = structuredClone(DEFAULT_DESIGN);
  if (!saved) return d;
  for (const k of Object.keys(d)) Object.assign(d[k], saved[k] || {});
  return d;
}

export const mediaUrl = (p, v) => (p ? `media://local/${encodeURIComponent(p)}${v ? `?v=${v}` : ''}` : '');

// ---------- overlay drawing ----------
function hexA(hex, a) {
  const h = (hex || '#000000').replace('#', '');
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${a})`;
}

function wrap(ctx, text, maxW) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? cur + ' ' + w : w;
    if (ctx.measureText(t).width <= maxW || !cur) cur = t;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}

// Returns layout info for the title (in 1080x1920 units).
export function layoutTitle(ctx, t, text) {
  const fs = Math.max(10, (t.size || 56) * (t.scale || 100) / 100);
  ctx.font = `${t.bold ? '800' : '500'} ${fs}px "${t.font || 'Segoe UI'}"`;
  const pad = t.box ? fs * 0.42 : 0;
  const wrapW = (W * (t.width || 80)) / 100;
  const str = t.upper ? text.toLocaleUpperCase() : text;
  const lines = wrap(ctx, str, wrapW - pad * 2);
  const lh = fs * 1.2;
  const textW = Math.max(...lines.map((l) => ctx.measureText(l).width), 0);
  const boxW = Math.min(wrapW, textW + pad * 2);
  const boxH = lines.length * lh + pad * 1.3;
  const cx = (W * (t.x ?? 50)) / 100;
  const top = (H * (t.y ?? 18)) / 100;
  return { fs, pad, lines, lh, boxW, boxH, cx, top, wrapW };
}

export function drawOverlay(ctx, design, title, logoImg) {
  ctx.clearRect(0, 0, W, H);
  const t = design.title;
  let bbox = null;
  if (t.show && title) {
    const L = layoutTitle(ctx, t, title);
    if (t.box) {
      ctx.fillStyle = hexA(t.boxColor, (t.boxOpacity ?? 100) / 100);
      const r = Math.min(t.radius ?? 18, L.boxH / 2);
      ctx.beginPath();
      ctx.roundRect(L.cx - L.boxW / 2, L.top, L.boxW, L.boxH, r);
      ctx.fill();
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    L.lines.forEach((ln, i) => {
      const y = L.top + L.pad * 0.65 + L.lh * (i + 0.5);
      if (t.outline) {
        ctx.strokeStyle = t.outlineColor || '#000';
        ctx.lineWidth = (t.outlineWidth || 2) * 2 * (L.fs / 56);
        ctx.strokeText(ln, L.cx, y);
      } else if (!t.box) {
        ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 2;
      }
      ctx.fillStyle = t.color || '#111';
      ctx.fillText(ln, L.cx, y);
      ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    });
    bbox = { x: L.cx - L.wrapW / 2, y: L.top, w: L.wrapW, h: L.boxH };
  }
  const ch = design.chat;
  let chatBox = null;
  if (ch?.show) {
    const C = chatLayout(ch);
    if ((ch.bgOpacity ?? 0) > 0) {
      ctx.fillStyle = hexA(ch.bg || '#000000', (ch.bgOpacity ?? 45) / 100);
      ctx.beginPath();
      ctx.roundRect(C.box.x, C.box.y, C.box.w, C.box.h, Math.min(ch.radius ?? 18, C.box.h / 2));
      ctx.fill();
    }
    chatBox = C.box;
  }
  const L = design.layout;
  if (L?.mode === 'game' && L.camLayout === 'pip' && L.camBorder) {
    const g = camGeometry(L);
    ctx.strokeStyle = L.camBorderColor || '#FFFFFF';
    ctx.lineWidth = 8;
    ctx.beginPath();
    if (g.circle) ctx.arc(g.x + g.w / 2, g.y + g.h / 2, g.w / 2 - 2, 0, Math.PI * 2);
    else ctx.rect(g.x - 2, g.y - 2, g.w + 4, g.h + 4);
    ctx.stroke();
  }
  let logoBox = null;
  const lg = design.logo;
  if (lg?.show && logoImg && logoImg.naturalWidth) {
    const w = (W * (lg.size || 16)) / 100;
    const h = w * (logoImg.naturalHeight / logoImg.naturalWidth);
    const x = (W * lg.x) / 100 - w / 2, y = (H * lg.y) / 100 - h / 2;
    ctx.globalAlpha = (lg.opacity ?? 100) / 100;
    ctx.drawImage(logoImg, x, y, w, h);
    ctx.globalAlpha = 1;
    logoBox = { x, y, w, h };
  }
  return { bbox, logoBox, chatBox };
}

// ---- shared with electron/lib/render.cjs + ass.cjs (keep in sync) ----
const even = (n) => Math.max(2, Math.round(n / 2) * 2);
export function camGeometry(L, info) {
  const r = { x: 0.7, y: 0.05, w: 0.28, h: 0.3, ...(L.cam || {}) };
  const ar = L.camAr || ((r.h * (info?.height || 1080)) / (r.w * (info?.width || 1920)));
  if ((L.camLayout || 'split') === 'split') {
    const camH = even(1920 * (L.camSplit ?? 40) / 100);
    return { region: r, split: true, camH, gameH: 1920 - camH, camBottom: L.camPos === 'bottom' };
  }
  const circle = L.camShape === 'circle';
  const w = even(1080 * (L.pipW ?? 38) / 100);
  const h = circle ? w : even(w * ar);
  const x = Math.round(1080 * (L.pipX ?? 75) / 100 - w / 2), y = Math.round(1920 * (L.pipY ?? 15) / 100 - h / 2);
  return { region: r, split: false, circle, w, h, x, y };
}
export function chatLayout(ch) {
  const size = ch.size || 34;
  const box = { x: (W * (ch.x ?? 5)) / 100, y: (H * (ch.y ?? 52)) / 100, w: (W * (ch.w ?? 62)) / 100, h: (H * (ch.h ?? 22)) / 100 };
  const pad = Math.round(size * 0.55);
  const lh = size * 1.28;
  const maxChars = Math.max(8, Math.floor((box.w - pad * 2) / (size * 0.5)));
  return { size, box, pad, lh, maxChars, rows: Math.max(1, Math.floor((box.h - pad * 2) / lh)) };
}
export function wrapChat(msg, maxChars) {
  const name = String(msg.a || '').slice(0, 20);
  const words = ((name ? name + ': ' : '') + msg.m).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (let w of words) {
    while (w.length > maxChars) { if (cur) { lines.push(cur); cur = ''; } lines.push(w.slice(0, maxChars)); w = w.slice(maxChars); }
    const t = cur ? cur + ' ' + w : w;
    if (t.length <= maxChars) cur = t; else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  if (lines.length > 2) { lines.length = 2; lines[1] = lines[1].slice(0, maxChars - 1) + '…'; }
  return { name, lines };
}
export const SAMPLE_CHAT = [
  { a: 'NhaThanh2569', m: 'đến 8tr' }, { a: 'Thesword33', m: '???' }, { a: 'giango4285', m: '🤣🤣🤣' },
  { a: 'heulkhongsuy', m: 'bằng lương stream' }, { a: 'trbnhi_luxubu', m: 'lương 7 8 tr' }, { a: 'hanpil0ltd', m: 'clm' },
  { a: 'inhucho581', m: '🔥🔥🔥' }, { a: 'Stormus_MinhDuy', m: 'lại 7tr' }, { a: 'TuongNguyennnn', m: 'ít hơn bây giờ 5 lớp thôi hả' },
  { a: 'phantuan8427', m: 'lương = bg' }, { a: 'HieuPham', m: 'thì ra lương 7tr từ đấy' }, { a: 'misterbeagaming', m: 'huyền thoại lương 7tr' },
];

const imgCache = new Map();
export function loadImage(path) {
  if (!path) return Promise.resolve(null);
  if (imgCache.has(path)) return imgCache.get(path);
  const p = new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = mediaUrl(path); });
  imgCache.set(path, p);
  return p;
}

export async function rasterizeOverlay(design, title) {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  await document.fonts.ready;
  const logo = await loadImage(design.logo?.path);
  drawOverlay(ctx, design, title, logo);
  return cv.toDataURL('image/png');
}
