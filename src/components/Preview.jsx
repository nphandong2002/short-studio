import { useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { Modal, Btn } from './ui.jsx';
import { W, H, drawOverlay, loadImage, mediaUrl, DEFAULT_DESIGN, camGeometry, chatLayout, wrapChat, SAMPLE_CHAT } from '../lib/design.js';

const PW = 340;
const k = PW / W;
const PH = H * k;
const SAMPLE = 'Bí mật giúp video ngắn của bạn viral hơn mỗi ngày';
const RAINBOW = ['#FF4D4D', '#FFB020', '#FFE94D', '#4DFF88', '#4DD2FF', '#B36BFF'];

function useDrag(scale = k) {
  return (e, onMove) => {
    e.preventDefault(); e.stopPropagation();
    const sx = e.clientX, sy = e.clientY;
    const move = (ev) => onMove((ev.clientX - sx) / scale, (ev.clientY - sy) / scale);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); document.body.classList.remove('dragging'); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    document.body.classList.add('dragging');
  };
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r1 = (v) => Math.round(v * 10) / 10;

export function SubDemo({ sub, scale = k, text = SAMPLE }) {
  const [tick, setTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick((x) => x + 1), 480); return () => clearInterval(t); }, []);
  let style = sub.style === 'auto' ? 'hormozi' : sub.style;
  const upper = sub.upper || style === 'hormozi';
  const words = (upper ? text.toLocaleUpperCase() : text).split(' ').filter(Boolean);
  if (!words.length) return null;
  const per = Math.max(1, sub.wordsPerLine || 4);
  const lines = [];
  for (let i = 0; i < words.length; i += per) lines.push(words.slice(i, i + per));
  const total = words.length;
  const pos = tick % total;
  const li = Math.floor(pos / per), wi = pos % per;
  const fsz = (sub.size || 58) * scale * 0.78 * (style === 'minimal' ? 0.75 : 1);
  const bord = style === 'minimal' ? 0 : style === 'hormozi' ? 7 : (sub.outlineWidth ?? 4);
  const base = {
    fontFamily: `"${sub.font}"`, fontWeight: 800, fontSize: fsz, color: sub.color,
    WebkitTextStroke: bord ? `${Math.max(0.6, bord * scale * 2)}px ${sub.outline}` : undefined,
    paintOrder: 'stroke fill', textShadow: style === 'minimal' ? '0 2px 4px rgba(0,0,0,.8)' : `0 ${2 * scale}px ${3 * scale}px rgba(0,0,0,.5)`,
  };
  const renderLine = (ln, lIdx, active) => ln.map((w, i) => {
    const cur = active && i === wi;
    const s = { display: 'inline-block', margin: `0 ${fsz * 0.2}px`, transition: 'transform .12s' };
    if (style === 'karaoke' && active && i <= wi) s.color = sub.accent;
    if (style === 'wordpop' && cur) { s.color = sub.accent; s.animation = 'pop .25s ease-out'; }
    if (style === 'yellowbox' && cur) { s.background = sub.accent; s.color = '#000'; s.WebkitTextStroke = '0'; s.padding = `0 ${fsz * 0.18}px`; s.borderRadius = fsz * 0.15; }
    if (style === 'bounce' && cur) s.color = sub.accent;
    if (style === 'hormozi' && cur) { s.color = lIdx % 2 === 0 ? sub.accent : '#3CF56B'; s.transform = 'scale(1.1)'; }
    if (style === 'typewriter' && active) { if (i > wi) s.visibility = 'hidden'; if (cur) s.color = sub.accent; }
    if (style === 'neon') { s.textShadow = `0 0 ${fsz * 0.3}px ${sub.accent}, 0 0 ${fsz * 0.6}px ${sub.accent}`; s.WebkitTextStroke = `1px ${sub.accent}`; if (cur) s.color = sub.accent; }
    if (style === 'rainbow') { s.color = RAINBOW[(lIdx * 2 + i) % RAINBOW.length]; if (cur) s.transform = 'scale(1.15)'; }
    if (style === 'dualline' && !active) s.opacity = 0.5;
    if (style === 'dualline' && cur) s.color = sub.accent;
    return <span key={i} style={s}>{w}</span>;
  });
  let content;
  if (style === 'dualline') {
    const pair = li - (li % 2);
    content = [pair, pair + 1].filter((x) => lines[x]).map((x) => <div key={x}>{renderLine(lines[x], x, x === li)}</div>);
  } else {
    content = <div key={li} style={style === 'bounce' ? { animation: 'bounceIn .3s ease-out' } : style === 'minimal' ? { animation: 'fadeIn .3s' } : undefined}>{renderLine(lines[li], li, true)}</div>;
  }
  return (
    <div className="sub-demo" style={base}>
      <div style={style === 'classic' ? { background: 'rgba(0,0,0,.55)', padding: `${fsz * 0.12}px ${fsz * 0.3}px`, borderRadius: 4, WebkitTextStroke: 0 } : undefined}>{content}</div>
    </div>
  );
}

// A region of the source frame (fractions) scaled to cover a box — same math as ffmpeg crop → scale(increase) → crop center.
function CropImg({ src, info, region, w, h, style }) {
  const Sw = info?.width || 1920, Sh = info?.height || 1080;
  const rw = region.w * Sw, rh = region.h * Sh;
  const s = Math.max(w / rw, h / rh);
  return (
    <div className="crop-box" style={{ width: w, height: h, ...style }}>
      {src && <img src={src} style={{ width: Sw * s, height: Sh * s, left: -region.x * Sw * s - (rw * s - w) / 2, top: -region.y * Sh * s - (rh * s - h) / 2 }} />}
    </div>
  );
}

function ChatText({ ch, msgs, scale = k }) {
  const C = chatLayout(ch);
  const lines = [];
  for (const m of msgs) {
    const { name, lines: ls } = wrapChat(m, C.maxChars);
    ls.forEach((ln, i) => lines.push({ name: i === 0 && name && ln.startsWith(name + ':') ? name : '', text: i === 0 && name && ln.startsWith(name + ':') ? ln.slice(name.length + 1) : ln, paid: m.p }));
  }
  const shown = lines.slice(-C.rows);
  return (
    <div className="chat-text" style={{ left: C.pad * scale, right: C.pad * scale, bottom: C.pad * scale, fontFamily: `"${ch.font}"`, fontSize: C.size * scale * 0.86, lineHeight: `${C.lh * scale}px`, color: ch.color,
      textShadow: ch.outline ? `0 0 ${2 * scale}px #000, 0 0 ${2 * scale}px #000` : `${scale * 2}px ${scale * 2}px ${scale * 2}px rgba(0,0,0,.6)` }}>
      {shown.map((l, i) => <div key={i}>{l.name && <b style={{ color: l.paid ? '#FFB020' : ch.nameColor }}>{l.name}:</b>}{l.text}</div>)}
    </div>
  );
}

// Pick the camera rectangle on the full source frame.
export function CamPicker({ frame, info, layout, onSave, onClose }) {
  const BW = 760;
  const ar = info ? info.height / info.width : 9 / 16;
  const BH = BW * ar;
  const [r, setR] = useState({ x: 0.7, y: 0.05, w: 0.28, h: 0.3, ...(layout.cam || {}) });
  const drag = useDrag(1);
  const move = (e) => { const r0 = r; drag(e, (dx, dy) => setR({ ...r0, x: clamp(r0.x + dx / BW, 0, 1 - r0.w), y: clamp(r0.y + dy / BH, 0, 1 - r0.h) })); };
  const resize = (e) => { const r0 = r; drag(e, (dx, dy) => setR({ ...r0, w: clamp(r0.w + dx / BW, 0.05, 1 - r0.x), h: clamp(r0.h + dy / BH, 0.05, 1 - r0.y) })); };
  const save = () => onSave({ cam: { x: +r.x.toFixed(4), y: +r.y.toFixed(4), w: +r.w.toFixed(4), h: +r.h.toFixed(4) }, camAr: +((r.h * (info?.height || 1080)) / (r.w * (info?.width || 1920))).toFixed(4) });
  return (
    <Modal title="Chọn vùng camera trên video gốc" onClose={onClose} width={BW + 44}
      footer={<><Btn onClick={() => setR({ x: 0, y: 0, w: 1, h: 1 })}>Cả khung</Btn><div className="grow" /><Btn onClick={onClose}>Hủy</Btn><Btn variant="primary" icon="check" onClick={save}>Dùng vùng này</Btn></>}>
      <p className="muted small" style={{ marginTop: 0 }}>Kéo khung xanh vào chỗ webcam của streamer · kéo góc dưới phải để đổi kích thước. Phần còn lại là màn hình game.</p>
      <div className="cam-pick" style={{ width: BW, height: BH }}>
        {frame ? <img src={mediaUrl(frame)} /> : <div className="ph-label">Chọn video để thấy khung hình</div>}
        <div className="cam-rect" style={{ left: r.x * BW, top: r.y * BH, width: r.w * BW, height: r.h * BH }} onPointerDown={move}>
          <span>CAMERA</span>
          <i onPointerDown={resize} />
        </div>
      </div>
    </Modal>
  );
}

export default function Preview({ design, setDesign, frame, info, chat, subText, sampleTitle }) {
  const cv = useRef(null);
  const [boxes, setBoxes] = useState({ bbox: null, logoBox: null, chatBox: null });
  const [showUi, setShowUi] = useState(true);
  const [showGuides, setShowGuides] = useState(true);
  const [camOpen, setCamOpen] = useState(false);
  const drag = useDrag();
  const L = design.layout, T = design.title, S = design.sub, G = design.logo, CH = design.chat || DEFAULT_DESIGN.chat;
  const titleText = T.text || sampleTitle || '';

  useEffect(() => {
    let alive = true;
    (async () => {
      await document.fonts.ready;
      const img = await loadImage(G.path);
      if (!alive || !cv.current) return;
      setBoxes(drawOverlay(cv.current.getContext('2d'), design, titleText, img));
    })();
    return () => { alive = false; };
  }, [design.title, design.logo, design.chat, design.layout, titleText]);

  const set = (part, patch) => setDesign((d) => ({ ...d, [part]: { ...d[part], ...patch } }));
  const aspect = info ? info.height / info.width : 9 / 16;
  const vw = (L.videoScale / 100) * PW;
  const vh = vw * aspect;
  const vtop = (L.videoY / 100) * PH - vh / 2;
  const zoom = (L.zoom || 100) / 100;
  const frameUrl = mediaUrl(frame);
  const cropY = L.cropY ?? 50;

  const startVideoDrag = (e) => {
    const y0 = L.videoY, x0 = L.cropX ?? 50, cy0 = cropY;
    drag(e, (dx, dy) => {
      if (L.mode === 'full') set('layout', { cropX: Math.round(clamp(x0 - (dx / W) * 100 * 1.5, 0, 100)), cropY: Math.round(clamp(cy0 - (dy / H) * 100 * 1.5 * zoom, 0, 100)) });
      else if (L.mode === 'game') set('layout', { cropX: Math.round(clamp(x0 - (dx / W) * 100 * 1.5, 0, 100)) });
      else set('layout', { videoY: Math.round(clamp(y0 + (dy / H) * 100, 5, 95)) });
    });
  };
  const onWheelZoom = (e) => {
    if (L.mode === 'game') return;
    const z = clamp(Math.round((L.zoom || 100) - Math.sign(e.deltaY) * 10), 100, L.mode === 'full' ? 400 : 200);
    if (z !== L.zoom) set('layout', { zoom: z });
  };
  const startTitleDrag = (e) => {
    const x0 = T.x, y0 = T.y;
    drag(e, (dx, dy) => set('title', { x: r1(clamp(x0 + (dx / W) * 100, 5, 95)), y: r1(clamp(y0 + (dy / H) * 100, 0, 95)) }));
  };
  const startEdge = (e, dir) => {
    const w0 = T.width;
    drag(e, (dx) => set('title', { width: Math.round(clamp(w0 + (dir * 2 * dx / W) * 100, 20, 100)) }));
  };
  const startCorner = (e) => {
    const s0 = T.scale;
    drag(e, (dx, dy) => set('title', { scale: Math.round(clamp(s0 * (1 + (dx + dy) / 600), 30, 300)) }));
  };
  const startSubDrag = (e) => {
    const y0 = S.y;
    drag(e, (_dx, dy) => set('sub', { y: r1(clamp(y0 + (dy / H) * 100, 5, 95)) }));
  };
  const startLogoDrag = (e) => {
    const x0 = G.x, y0 = G.y;
    drag(e, (dx, dy) => set('logo', { x: r1(clamp(x0 + (dx / W) * 100, 0, 100)), y: r1(clamp(y0 + (dy / H) * 100, 0, 100)) }));
  };
  const startChatDrag = (e) => {
    const x0 = CH.x, y0 = CH.y;
    drag(e, (dx, dy) => set('chat', { x: r1(clamp(x0 + (dx / W) * 100, 0, 100 - CH.w)), y: r1(clamp(y0 + (dy / H) * 100, 0, 100 - CH.h)) }));
  };
  const startChatResize = (e) => {
    const w0 = CH.w, h0 = CH.h;
    drag(e, (dx, dy) => set('chat', { w: r1(clamp(w0 + (dx / W) * 100, 20, 100 - CH.x)), h: r1(clamp(h0 + (dy / H) * 100, 5, 100 - CH.y)) }));
  };
  const startPipDrag = (e) => {
    const x0 = L.pipX, y0 = L.pipY;
    drag(e, (dx, dy) => set('layout', { pipX: r1(clamp(x0 + (dx / W) * 100, 5, 95)), pipY: r1(clamp(y0 + (dy / H) * 100, 3, 97)) }));
  };
  const startPipResize = (e) => {
    const w0 = L.pipW;
    drag(e, (dx) => set('layout', { pipW: Math.round(clamp(w0 + (dx * 2 / W) * 100, 15, 100)) }));
  };
  const startSplitDrag = (e) => {
    const s0 = L.camSplit;
    const dir = L.camPos === 'bottom' ? -1 : 1;
    drag(e, (_dx, dy) => set('layout', { camSplit: Math.round(clamp(s0 + dir * (dy / H) * 100, 15, 70)) }));
  };
  const resetPos = () => setDesign((d) => ({
    ...d,
    layout: { ...d.layout, videoY: DEFAULT_DESIGN.layout.videoY, cropX: 50, cropY: 50, zoom: 100 },
    title: { ...d.title, x: 50, y: DEFAULT_DESIGN.title.y, width: 80, scale: 100 },
    sub: { ...d.sub, y: DEFAULT_DESIGN.sub.y },
    logo: { ...d.logo, x: DEFAULT_DESIGN.logo.x, y: DEFAULT_DESIGN.logo.y },
    chat: { ...d.chat, x: DEFAULT_DESIGN.chat.x, y: DEFAULT_DESIGN.chat.y, w: DEFAULT_DESIGN.chat.w, h: DEFAULT_DESIGN.chat.h },
  }));

  const g = L.mode === 'game' ? camGeometry(L, info) : null;
  const b = boxes.bbox, lb = boxes.logoBox, cb = boxes.chatBox;
  const chatMsgs = chat?.length ? chat : SAMPLE_CHAT;
  return (
    <aside className="preview-panel">
      <div className="preview-head">
        <Icon name="phone" size={16} /><b>Xem trước 9:16</b>
        <div className="grow" />
        {L.mode === 'game' && <button className="icon-btn" title="Chọn vùng camera" onClick={() => setCamOpen(true)}><Icon name="image" /></button>}
        <button className={'icon-btn' + (showUi ? ' on' : '')} title="Giao diện điện thoại" onClick={() => setShowUi(!showUi)}><Icon name="columns" /></button>
        <button className={'icon-btn' + (showGuides ? ' on' : '')} title="Khung điều khiển" onClick={() => setShowGuides(!showGuides)}><Icon name="eye" /></button>
        <button className="icon-btn" title="Đặt lại vị trí" onClick={resetPos}><Icon name="rotate" /></button>
      </div>
      <div className="preview-stage">
        <div className={'phone' + (showGuides ? ' guides' : '')} style={{ width: PW, height: PH }}>
          {/* background */}
          {L.mode === 'black' && <div className="layer" style={{ background: L.bgColor }} />}
          {L.mode === 'blur' && (frameUrl
            ? <img className="layer cover" src={frameUrl} style={{ filter: `blur(${Math.max(2, L.blur * k * 2.2)}px) brightness(${1 - L.dim / 200})`, transform: 'scale(1.15)' }} />
            : <div className="layer placeholder-bg" />)}
          {L.mode === 'full' && (frameUrl
            ? <img className="layer cover grab" src={frameUrl} style={{ objectPosition: `${L.cropX}% ${cropY}%`, transform: `scale(${zoom})`, transformOrigin: `${L.cropX}% ${cropY}%` }} onPointerDown={startVideoDrag} onWheel={onWheelZoom} />
            : <div className="layer placeholder-bg" onPointerDown={startVideoDrag} onWheel={onWheelZoom}><div className="ph-label">Video full 9:16<small>Kéo để chọn khung · lăn chuột để zoom</small></div></div>)}
          {(L.mode === 'blur' || L.mode === 'black') && (
            <div className="video-box" style={{ top: vtop, height: vh, width: vw, left: (PW - vw) / 2 }} onPointerDown={startVideoDrag} onWheel={onWheelZoom}>
              {frameUrl ? <img src={frameUrl} style={{ transform: `scale(${zoom})` }} /> : <div className="ph-label">Khung video 16:9<small>Kéo lên/xuống · Y: {L.videoY}%</small></div>}
            </div>
          )}
          {g?.split && (() => {
            const camH = g.camH * k, gameH = g.gameH * k;
            const camTop = g.camBottom ? gameH : 0, gameTop = g.camBottom ? 0 : camH;
            return <>
              <div className="layer-abs grab" style={{ top: gameTop, height: gameH }} onPointerDown={startVideoDrag}>
                {frameUrl ? <img className="layer cover" src={frameUrl} style={{ objectPosition: `${L.cropX}% 50%` }} /> : <div className="layer placeholder-bg"><div className="ph-label">Màn hình game<small>Kéo ngang để chọn phần game</small></div></div>}
              </div>
              <CropImg src={frameUrl} info={info} region={g.region} w={PW} h={camH} style={{ position: 'absolute', left: 0, top: camTop }} />
              {!frameUrl && <div className="layer-abs ph-cam" style={{ top: camTop, height: camH }}>Camera</div>}
              <div className="split-handle" style={{ top: (g.camBottom ? gameH : camH) - 5 }} onPointerDown={startSplitDrag} title="Kéo để đổi tỉ lệ camera / game" />
            </>;
          })()}
          {g && !g.split && <>
            <div className="layer grab" onPointerDown={startVideoDrag}>
              {frameUrl ? <img className="layer cover" src={frameUrl} style={{ objectPosition: `${L.cropX}% 50%` }} /> : <div className="layer placeholder-bg"><div className="ph-label">Màn hình game</div></div>}
            </div>
            <div className="pip-hit" style={{ left: g.x * k, top: g.y * k, width: g.w * k, height: g.h * k, borderRadius: g.circle ? '50%' : 0 }} onPointerDown={startPipDrag}>
              <CropImg src={frameUrl} info={info} region={g.region} w={g.w * k} h={g.h * k} style={{ borderRadius: g.circle ? '50%' : 0 }} />
              {!frameUrl && <span className="ph-cam">Camera</span>}
              <i className="h-corner" onPointerDown={startPipResize} />
            </div>
          </>}
          {/* overlay canvas = exactly what gets rendered (title, logo, chat background, camera border) */}
          <canvas ref={cv} width={W} height={H} className="layer overlay-canvas" />
          {CH.show && cb && (
            <div className="chat-hit" style={{ left: cb.x * k, top: cb.y * k, width: cb.w * k, height: cb.h * k }} onPointerDown={startChatDrag}>
              <ChatText ch={CH} msgs={chatMsgs} />
              <i className="h-corner" onPointerDown={startChatResize} />
            </div>
          )}
          {/* subtitles */}
          {S.show && (
            <div className="sub-hit" style={{ top: (S.y / 100) * PH }} onPointerDown={startSubDrag}>
              <SubDemo sub={S} text={subText || SAMPLE} />
            </div>
          )}
          {/* title handles */}
          {T.show && b && (
            <div className="title-hit" style={{ left: b.x * k, top: b.y * k, width: b.w * k, height: b.h * k }} onPointerDown={startTitleDrag}>
              <span className="h-edge l" onPointerDown={(e) => startEdge(e, -1)} />
              <span className="h-edge r" onPointerDown={(e) => startEdge(e, 1)} />
              <span className="h-corner" onPointerDown={startCorner} />
            </div>
          )}
          {lb && <div className="logo-hit" style={{ left: lb.x * k, top: lb.y * k, width: lb.w * k, height: lb.h * k }} onPointerDown={startLogoDrag} />}
          {showUi && (
            <div className="phone-ui">
              <div className="pui-side"><i /><i /><i /></div>
              <div className="pui-bottom"><i style={{ width: '55%' }} /><i style={{ width: '80%' }} /></div>
            </div>
          )}
        </div>
      </div>
      <div className="preview-hint">
        {L.mode === 'full' ? 'Kéo video để chọn khung · Lăn chuột để zoom (podcast cận mặt) · ' : L.mode === 'game' ? 'Kéo khung camera / vạch chia · Bấm biểu tượng ảnh để chọn vùng camera · ' : 'Kéo khung video để đổi vị trí · '}
        Kéo tiêu đề, phụ đề, logo, khung chat để di chuyển · Kéo góc để đổi kích thước
      </div>
      {camOpen && <CamPicker frame={frame} info={info} layout={L} onClose={() => setCamOpen(false)} onSave={(p) => { set('layout', p); setCamOpen(false); }} />}
    </aside>
  );
}
