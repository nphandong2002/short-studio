import { useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { W, H, drawOverlay, loadImage, mediaUrl, DEFAULT_DESIGN } from '../lib/design.js';

const PW = 340;
const k = PW / W;
const PH = H * k;
const SAMPLE = 'Bí mật giúp video ngắn của bạn viral hơn mỗi ngày';
const RAINBOW = ['#FF4D4D', '#FFB020', '#FFE94D', '#4DFF88', '#4DD2FF', '#B36BFF'];

function useDrag() {
  return (e, onMove) => {
    e.preventDefault(); e.stopPropagation();
    const sx = e.clientX, sy = e.clientY;
    const move = (ev) => onMove((ev.clientX - sx) / k, (ev.clientY - sy) / k);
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
  const words = (upper ? text.toLocaleUpperCase() : text).split(' ');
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

export default function Preview({ design, setDesign, frame, info, sampleTitle }) {
  const cv = useRef(null);
  const [boxes, setBoxes] = useState({ bbox: null, logoBox: null });
  const [showUi, setShowUi] = useState(true);
  const [showGuides, setShowGuides] = useState(true);
  const drag = useDrag();
  const L = design.layout, T = design.title, S = design.sub, G = design.logo;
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
  }, [design.title, design.logo, titleText]);

  const set = (part, patch) => setDesign((d) => ({ ...d, [part]: { ...d[part], ...patch } }));
  const aspect = info ? info.height / info.width : 9 / 16;
  const vw = (L.videoScale / 100) * PW;
  const vh = vw * aspect;
  const vtop = (L.videoY / 100) * PH - vh / 2;
  const zoom = (L.zoom || 100) / 100;
  const frameUrl = mediaUrl(frame);

  const startVideoDrag = (e) => {
    const y0 = L.videoY, x0 = L.cropX ?? 50;
    drag(e, (dx, dy) => {
      if (L.mode === 'full') set('layout', { cropX: Math.round(clamp(x0 - (dx / W) * 100, 0, 100)) });
      else set('layout', { videoY: Math.round(clamp(y0 + (dy / H) * 100, 5, 95)) });
    });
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
  const resetPos = () => setDesign((d) => ({
    ...d,
    layout: { ...d.layout, videoY: DEFAULT_DESIGN.layout.videoY, cropX: 50 },
    title: { ...d.title, x: 50, y: DEFAULT_DESIGN.title.y, width: 80, scale: 100 },
    sub: { ...d.sub, y: DEFAULT_DESIGN.sub.y },
    logo: { ...d.logo, x: DEFAULT_DESIGN.logo.x, y: DEFAULT_DESIGN.logo.y },
  }));

  const b = boxes.bbox, lb = boxes.logoBox;
  return (
    <aside className="preview-panel">
      <div className="preview-head">
        <Icon name="phone" size={16} /><b>Xem trước 9:16</b>
        <div className="grow" />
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
            ? <img className="layer cover" src={frameUrl} style={{ objectPosition: `${L.cropX}% 50%`, transform: `scale(${zoom})` }} onPointerDown={startVideoDrag} />
            : <div className="layer placeholder-bg" onPointerDown={startVideoDrag}><div className="ph-label">Video full 9:16<small>Kéo ngang · X: {L.cropX}%</small></div></div>)}
          {L.mode !== 'full' && (
            <div className="video-box" style={{ top: vtop, height: vh, width: vw, left: (PW - vw) / 2 }} onPointerDown={startVideoDrag}>
              {frameUrl ? <img src={frameUrl} style={{ transform: `scale(${zoom})` }} /> : <div className="ph-label">Khung video 16:9<small>Kéo lên/xuống · Y: {L.videoY}%</small></div>}
            </div>
          )}
          {/* overlay canvas = exactly what gets rendered */}
          <canvas ref={cv} width={W} height={H} className="layer overlay-canvas" />
          {/* subtitles */}
          {S.show && (
            <div className="sub-hit" style={{ top: (S.y / 100) * PH }} onPointerDown={startSubDrag}>
              <SubDemo sub={S} />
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
      <div className="preview-hint">Kéo tiêu đề để di chuyển · Kéo 2 cạnh đổi chiều ngang · Kéo góc để phóng to/thu nhỏ · Kéo khung video / phụ đề / logo để đổi vị trí</div>
    </aside>
  );
}
