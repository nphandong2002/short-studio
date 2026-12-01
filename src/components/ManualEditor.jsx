import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import Icon from './Icon.jsx';
import { Btn, Select } from './ui.jsx';
import { mediaUrl } from '../lib/design.js';

const hms = (t, ms) => {
  t = Math.max(0, t || 0);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60);
  const base = (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(s).padStart(2, '0');
  return ms ? base + '.' + Math.floor((t % 1) * 10) : base;
};
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const uid = () => Math.random().toString(36).slice(2, 9);
const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200];

const loadCuts = (file) => { try { return JSON.parse(localStorage.getItem('ss-cuts:' + file) || '[]'); } catch { return []; } };
const saveCuts = (file, cuts) => { try { localStorage.setItem('ss-cuts:' + file, JSON.stringify(cuts)); } catch {} };

// Rolling-window chat peaks → suggested cuts (the funny moment is usually just before the chat explodes).
function chatPeaks(chat, duration, n = 6, win = 30) {
  if (!chat) return [];
  const b = chat.buckets, size = chat.bucket;
  const w = Math.max(1, Math.round(win / size));
  const sums = b.map((_, i) => b.slice(i, i + w).reduce((a, x) => a + x, 0));
  const order = sums.map((v, i) => ({ v, t: i * size })).sort((x, y) => y.v - x.v);
  const out = [];
  for (const p of order) {
    if (out.length >= n || p.v <= 0) break;
    if (out.some((q) => Math.abs(q.t - p.t) < win * 2)) continue;
    out.push(p);
  }
  return out.map((p) => ({ t: p.t, v: p.v, start: clamp(p.t - 25, 0, duration), end: clamp(p.t + win - 5, 0, duration) }));
}

function Timeline({ duration, chat, heatmap, cuts, selected, setSelected, onCutChange, t, inPoint, onSeek, peaks }) {
  const wrap = useRef(null);
  const cv = useRef(null);
  const [width, setWidth] = useState(800);
  const [view, setView] = useState({ start: 0, span: duration || 60 });
  useEffect(() => { setView({ start: 0, span: duration || 60 }); }, [duration]);
  useEffect(() => {
    if (!wrap.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(200, e.contentRect.width)));
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, []);
  const H = 92;
  const x = (time) => ((time - view.start) / view.span) * width;
  const timeAt = (px) => view.start + (px / width) * view.span;

  // keep the playhead visible while playing
  useEffect(() => {
    if (t < view.start || t > view.start + view.span) setView((v) => ({ ...v, start: clamp(t - v.span * 0.1, 0, Math.max(0, duration - v.span)) }));
  }, [t]);

  // heat bars
  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = width * dpr; c.height = H * dpr;
    const ctx = c.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, H);
    if (chat) {
      const { buckets, bucket } = chat;
      const i0 = Math.max(0, Math.floor(view.start / bucket)), i1 = Math.min(buckets.length, Math.ceil((view.start + view.span) / bucket) + 1);
      const step = Math.max(1, Math.floor((i1 - i0) / width)); // merge buckets narrower than 1px
      let max = 1;
      for (let i = i0; i < i1; i += step) { let s = 0; for (let j = i; j < i + step && j < i1; j++) s += buckets[j]; max = Math.max(max, s); }
      for (let i = i0; i < i1; i += step) {
        let s = 0; for (let j = i; j < i + step && j < i1; j++) s += buckets[j];
        const v = s / max, bx = x(i * bucket), bw = Math.max(1, x((i + step) * bucket) - bx - (step === 1 && bucket / view.span * width > 3 ? 1 : 0));
        const hh = v * (H - 22);
        ctx.fillStyle = v > 0.66 ? '#ff5a36' : v > 0.33 ? '#ffa13a' : '#3b5b8f';
        ctx.fillRect(bx, H - hh, bw, hh);
      }
    } else if (heatmap?.length) {
      ctx.fillStyle = 'rgba(96,165,250,.55)';
      ctx.beginPath();
      ctx.moveTo(x(0), H);
      for (const h of heatmap) { ctx.lineTo(x(h.s), H - h.v * (H - 22)); ctx.lineTo(x(h.e), H - h.v * (H - 22)); }
      ctx.lineTo(x(duration), H);
      ctx.fill();
    }
  }, [chat, heatmap, view, width, duration]);

  const onWheel = (e) => {
    const rect = wrap.current.getBoundingClientRect();
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const d = (e.deltaX || e.deltaY) / width * view.span;
      setView((v) => ({ ...v, start: clamp(v.start + d, 0, Math.max(0, duration - v.span)) }));
      return;
    }
    const at = timeAt(e.clientX - rect.left);
    const span = clamp(view.span * (e.deltaY > 0 ? 1.25 : 0.8), 10, duration || 60);
    const frac = (at - view.start) / view.span;
    setView({ span, start: clamp(at - frac * span, 0, Math.max(0, duration - span)) });
  };
  const dragTime = (e, fn) => {
    e.preventDefault(); e.stopPropagation();
    const sx = e.clientX;
    const move = (ev) => fn(((ev.clientX - sx) / width) * view.span);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); document.body.classList.remove('dragging'); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    document.body.classList.add('dragging');
  };
  const startCut = (e, c, part) => {
    setSelected(c.id);
    const s0 = c.start, e0 = c.end, len = e0 - s0;
    dragTime(e, (dt) => {
      if (part === 'move') { const s = clamp(s0 + dt, 0, duration - len); onCutChange(c.id, { start: s, end: s + len }); }
      else if (part === 'l') onCutChange(c.id, { start: clamp(s0 + dt, 0, e0 - 1) });
      else onCutChange(c.id, { end: clamp(e0 + dt, s0 + 1, duration) });
    });
  };
  const scrubStart = (e) => {
    const rect = wrap.current.getBoundingClientRect();
    onSeek(clamp(timeAt(e.clientX - rect.left), 0, duration));
    dragTime(e, (dt) => onSeek(clamp(timeAt(e.clientX - rect.left) + dt, 0, duration)));
  };

  const step = STEPS.find((s) => (s / view.span) * width >= 70) || 7200;
  const ticks = [];
  for (let tt = Math.ceil(view.start / step) * step; tt <= view.start + view.span; tt += step) ticks.push(tt);
  const ovStart = (view.start / (duration || 1)) * 100, ovW = (view.span / (duration || 1)) * 100;
  const dragOverview = (e) => {
    e.preventDefault();
    const rect = e.currentTarget.parentElement.getBoundingClientRect();
    const s0 = view.start;
    const sx = e.clientX;
    const move = (ev) => setView((v) => ({ ...v, start: clamp(s0 + ((ev.clientX - sx) / rect.width) * duration, 0, Math.max(0, duration - v.span)) }));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const jumpOverview = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const at = ((e.clientX - rect.left) / rect.width) * duration;
    setView((v) => ({ ...v, start: clamp(at - v.span / 2, 0, Math.max(0, duration - v.span)) }));
  };

  return (
    <div className="tl">
      <div className="tl-main" ref={wrap} style={{ height: H + 22 }} onWheel={onWheel}>
        <div className="tl-ruler" onPointerDown={scrubStart}>
          {ticks.map((tt) => <span key={tt} style={{ left: x(tt) }}>{hms(tt)}</span>)}
        </div>
        <div className="tl-track" style={{ height: H }} onPointerDown={scrubStart}>
          <canvas ref={cv} style={{ width, height: H }} />
          {!chat && !heatmap?.length && <div className="tl-empty">Video không có chat replay / dữ liệu "xem lại nhiều nhất" — vẫn cắt tay bình thường</div>}
          {peaks.map((p, i) => <span key={i} className="tl-peak" style={{ left: x(p.t) }} title={`Chat sôi động: ${p.v} tin / 30s`}>🔥</span>)}
          {cuts.map((c, i) => (
            <div key={c.id} className={'tl-cut' + (selected === c.id ? ' on' : '')} style={{ left: x(c.start), width: Math.max(4, x(c.end) - x(c.start)) }}
              onPointerDown={(e) => startCut(e, c, 'move')} onDoubleClick={() => onSeek(c.start)}>
              <b>{i + 1}</b>
              <i className="l" onPointerDown={(e) => startCut(e, c, 'l')} />
              <i className="r" onPointerDown={(e) => startCut(e, c, 'r')} />
            </div>
          ))}
          {inPoint != null && <div className="tl-in" style={{ left: x(inPoint) }} />}
          <div className="tl-head" style={{ left: x(t) }} />
        </div>
      </div>
      <div className="tl-overview" onPointerDown={jumpOverview}>
        {cuts.map((c) => <i key={c.id} style={{ left: `${(c.start / duration) * 100}%`, width: `${Math.max(0.3, ((c.end - c.start) / duration) * 100)}%` }} />)}
        <b style={{ left: `${(t / (duration || 1)) * 100}%` }} />
        <span style={{ left: `${ovStart}%`, width: `${Math.max(1, ovW)}%` }} onPointerDown={(e) => { e.stopPropagation(); dragOverview(e); }} />
      </div>
      <div className="row between muted small">
        <span>{chat ? `Chat replay: ${chat.count.toLocaleString('vi-VN')} tin nhắn · cột cam/đỏ = chat sôi động` : heatmap?.length ? 'Biểu đồ "xem lại nhiều nhất" của YouTube' : ''}</span>
        <span>Lăn chuột để phóng to timeline · Shift + lăn để kéo ngang · Kéo đoạn / 2 mép để chỉnh</span>
      </div>
    </div>
  );
}

export default function ManualEditor({ files, settings, design, job, toast, onFocus }) {
  const locals = files.filter((f) => !/^https?:/.test(f));
  const [file, setFile] = useState(locals[0] || '');
  const [src, setSrc] = useState(null);
  const [loading, setLoading] = useState(false);
  const [cuts, setCuts] = useState([]);
  const [selected, setSelected] = useState(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [inPoint, setInPoint] = useState(null);
  const [stopAt, setStopAt] = useState(null);
  const vid = useRef(null);
  const running = job?.running;

  useEffect(() => { if (!locals.includes(file)) setFile(locals[0] || ''); }, [files.join('|')]);
  useEffect(() => {
    setSrc(null); setInPoint(null); setT(0); setSelected(null);
    if (!file) return;
    setCuts(loadCuts(file));
    setLoading(true);
    window.api.loadSource(file).then(setSrc).catch((e) => toast(e.message, 'err')).finally(() => setLoading(false));
  }, [file]);
  useEffect(() => { if (file) saveCuts(file, cuts); }, [cuts]);

  // smooth playhead while playing
  useEffect(() => {
    if (!playing) return;
    let raf;
    const tick = () => {
      const v = vid.current;
      if (v) {
        setT(v.currentTime);
        if (stopAt != null && v.currentTime >= stopAt) { v.pause(); setStopAt(null); }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, stopAt]);

  // tell the 9:16 preview where we are (frame + chat + subtitles at the playhead)
  const lastFocus = useRef(0);
  useEffect(() => {
    if (!file) return;
    const now = Date.now();
    const delay = playing ? Math.max(0, 1500 - (now - lastFocus.current)) : 250;
    const h = setTimeout(() => { lastFocus.current = Date.now(); onFocus({ file, t }); }, delay);
    return () => clearTimeout(h);
  }, [file, Math.round(t * 2), playing]);
  useEffect(() => () => onFocus(null), []);

  const duration = src?.info?.duration || vid.current?.duration || 0;
  const peaks = useMemo(() => chatPeaks(src?.chat, duration), [src, duration]);
  const seek = useCallback((time) => { if (vid.current) vid.current.currentTime = time; setT(time); }, []);
  const addCut = (start, end) => {
    start = clamp(start, 0, duration); end = clamp(end, start + 1, duration);
    const c = { id: uid(), start, end, title: '' };
    setCuts((cs) => [...cs, c].sort((a, b) => a.start - b.start));
    setSelected(c.id);
  };
  const changeCut = (id, patch) => setCuts((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const markIn = () => setInPoint(t);
  const markOut = () => {
    if (inPoint != null && t > inPoint + 1) addCut(inPoint, t);
    else addCut(t - 30, t);
    setInPoint(null);
  };
  const suggest = () => {
    if (!peaks.length) return toast('Không có dữ liệu chat để gợi ý', 'err');
    const fresh = peaks.filter((p) => !cuts.some((c) => p.start < c.end && p.end > c.start));
    setCuts((cs) => [...cs, ...fresh.map((p) => ({ id: uid(), start: p.start, end: p.end, title: '' }))].sort((a, b) => a.start - b.start));
    toast(`Đã thêm ${fresh.length} đoạn quanh các đỉnh chat`);
  };
  const playCut = (c) => { setSelected(c.id); seek(c.start); setStopAt(c.end); vid.current?.play(); };
  const togglePlay = () => { const v = vid.current; if (!v) return; if (v.paused) v.play(); else v.pause(); };

  // keyboard: Space play/pause, I / O mark, ← → 5s, Delete removes the selected cut
  useEffect(() => {
    const onKey = (e) => {
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || !file) return;
      if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
      else if (e.key === 'i' || e.key === 'I') markIn();
      else if (e.key === 'o' || e.key === 'O') markOut();
      else if (e.key === 'ArrowLeft') seek(Math.max(0, t - (e.shiftKey ? 1 : 5)));
      else if (e.key === 'ArrowRight') seek(Math.min(duration, t + (e.shiftKey ? 1 : 5)));
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) setCuts((cs) => cs.filter((c) => c.id !== selected));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const exportCuts = async () => {
    if (running) return window.api.cancelJob();
    if (!cuts.length) return toast('Hãy thêm ít nhất 1 đoạn cắt', 'err');
    try {
      await window.api.startJob({ manual: { file, clips: cuts.map((c) => ({ start: c.start, end: c.end, title: c.title })) }, cut: settings.cut, design, outputDir: settings.outputDir });
      toast(`Đang xuất ${cuts.length} short`);
    } catch (e) { toast(e.message, 'err'); }
  };

  if (!locals.length) {
    return (
      <div className="empty" style={{ padding: 36 }}>
        <Icon name="fileVideo" size={28} />
        <b>Chưa có video trên máy</b>
        <span>Tải video từ link (chế độ "Tải cả video") hoặc chọn file ở bước 1 để cắt tay trên timeline.</span>
      </div>
    );
  }
  const total = cuts.reduce((a, c) => a + c.end - c.start, 0);
  return (
    <div className="editor">
      <div className="row gap8 wrap">
        <Select value={file} onChange={setFile} options={locals.map((f) => ({ id: f, name: f.split(/[\\/]/).pop() }))} className="grow" />
        {src?.subs && <span className="pill ok" title={src.subs.source}>Phụ đề · {src.subs.count} từ</span>}
        {src?.chat && <span className="pill ok">Chat · {src.chat.count.toLocaleString('vi-VN')}</span>}
        {src && !src.subs && <span className="pill" title="Clip sẽ dùng Whisper nhận diện lời thoại (nếu đã tải model)">Không có phụ đề</span>}
        {loading && <span className="muted small">Đang đọc video / chat...</span>}
      </div>
      <div className="editor-player">
        <video ref={vid} src={mediaUrl(file)} preload="metadata"
          onPlay={() => setPlaying(true)} onPause={() => { setPlaying(false); setT(vid.current.currentTime); }}
          onSeeked={() => !playing && setT(vid.current.currentTime)} onClick={togglePlay} />
        <div className="editor-bar">
          <button className="icon-btn" onClick={togglePlay} title="Phát / dừng (Space)"><Icon name={playing ? 'stop' : 'play'} /></button>
          <span className="mono">{hms(t, true)} / {hms(duration)}</span>
          <div className="grow" />
          <Btn onClick={markIn} title="Đánh dấu điểm đầu (phím I)">[ Đầu đoạn <kbd>I</kbd></Btn>
          <Btn onClick={markOut} title="Đánh dấu điểm cuối và thêm đoạn (phím O)">Cuối đoạn ] <kbd>O</kbd></Btn>
          <Btn icon="plus" onClick={() => addCut(t, t + 30)}>30s từ đây</Btn>
          {src?.chat && <Btn icon="sparkles" onClick={suggest}>Gợi ý từ chat</Btn>}
        </div>
      </div>
      <Timeline duration={duration} chat={src?.chat} heatmap={src?.heatmap} cuts={cuts} selected={selected} setSelected={setSelected}
        onCutChange={changeCut} t={t} inPoint={inPoint} onSeek={seek} peaks={peaks} />
      <div className="cut-list">
        {!cuts.length && <div className="muted small" style={{ padding: 12 }}>Chưa có đoạn nào — phát video rồi bấm <b>I</b> ở điểm đầu và <b>O</b> ở điểm cuối, hoặc "Gợi ý từ chat".</div>}
        {cuts.map((c, i) => (
          <div key={c.id} className={'cut-row' + (selected === c.id ? ' on' : '')} onClick={() => { setSelected(c.id); seek(c.start); }}>
            <b className="cut-n">{i + 1}</b>
            <button className="icon-btn sm" title="Phát đoạn này" onClick={(e) => { e.stopPropagation(); playCut(c); }}><Icon name="play" size={14} /></button>
            <span className="mono cut-time">
              <button className="nudge" onClick={(e) => { e.stopPropagation(); changeCut(c.id, { start: t < c.end - 1 ? t : c.start }); }} title="Đặt điểm đầu = vị trí đang xem">{hms(c.start, true)}</button>
              →
              <button className="nudge" onClick={(e) => { e.stopPropagation(); changeCut(c.id, { end: t > c.start + 1 ? t : c.end }); }} title="Đặt điểm cuối = vị trí đang xem">{hms(c.end, true)}</button>
            </span>
            <span className={'cut-len' + (c.end - c.start > 180 ? ' warn-text' : '')}>{Math.round(c.end - c.start)}s</span>
            <input className="input sm grow" placeholder={design.title?.text ? `Tiêu đề (mặc định: ${design.title.text})` : 'Tiêu đề short'} value={c.title}
              onClick={(e) => e.stopPropagation()} onChange={(e) => changeCut(c.id, { title: e.target.value })} />
            <button className="icon-btn sm" title="Xóa đoạn" onClick={(e) => { e.stopPropagation(); setCuts(cuts.filter((x) => x.id !== c.id)); }}><Icon name="trash" size={14} /></button>
          </div>
        ))}
      </div>
      <div className="row between">
        <span className="muted small">{cuts.length} đoạn · tổng {Math.round(total)}s · mỗi đoạn thành 1 short 9:16 theo giao diện ở bước 3</span>
        <div className="row gap8">
          {cuts.length > 0 && !running && <button className="link-btn" onClick={() => setCuts([])}>Xóa hết</button>}
          <Btn icon={running ? 'stop' : 'play'} variant={running ? 'danger' : 'primary'} className="start-btn" onClick={exportCuts} disabled={!running && !cuts.length}>
            {running ? 'Dừng xử lý' : `Xuất ${cuts.length || ''} short`}
          </Btn>
        </div>
      </div>
    </div>
  );
}
