// Full job pipeline: probe → STT → AI analyze → render clips (parallel).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { paths, logger, getSettings, broadcast, semaphore, hashFile, safeName, ensureDir } = require('./core.cjs');
const render = require('./render.cjs');
const whisper = require('./whisper.cjs');
const gemini = require('./gemini.cjs');

let overlayProvider = null; // (design, title, outPath) => Promise<path|null>
function setOverlayProvider(fn) { overlayProvider = fn; }

let current = null;
const sttLock = semaphore(1);

function emit() { if (current) broadcast('job', { running: current.running, videos: current.videos }); }

function snapSegments(segs, words, duration) {
  const out = [];
  for (const sg of segs) {
    let s = Number(sg.start), e = Number(sg.end);
    if (!(e > s)) continue;
    const inside = words.filter((w) => w.e > s - 0.3 && w.s < e + 0.3);
    if (inside.length) { s = Math.max(0, inside[0].s - 0.12); e = Math.min(duration, inside[inside.length - 1].e + 0.25); }
    if (e - s >= 1.5) out.push({ start: +s.toFixed(3), end: +e.toFixed(3) });
  }
  // remove overlaps inside one clip
  return out.filter((a, i) => !out.slice(0, i).some((b) => a.start < b.end && a.end > b.start));
}

async function transcribeCached(v, info, signal) {
  const h = hashFile(v.file);
  const cacheFile = path.join(paths.cache, h + '.transcript.json');
  if (fs.existsSync(cacheFile)) {
    logger.info('STT', `${v.name}: dùng lời thoại đã lưu cache`);
    return JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  }
  if (!info.hasAudio) return { language: 'auto', words: [] };
  const st = whisper.status();
  const work = ensureDir(path.join(paths.tmp, 'stt-' + h));
  let tr;
  try {
    if (st.ready) {
      v.stage = 'Tách âm thanh'; emit();
      const wav = await render.extractAudio(v.file, path.join(work, 'audio.wav'), { signal });
      v.stage = 'Đồng bộ lời thoại'; v.pct = 0; emit();
      const t0 = Date.now();
      tr = await sttLock(() => whisper.transcribe(wav, { signal, onProgress: (p) => { v.pct = p; emit(); } }));
      logger.ok('STT', `${v.name}: ${tr.words.length} từ, ngôn ngữ "${tr.language}" (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    } else if (gemini.hasKey()) {
      logger.warn('STT', 'Chưa có model Whisper → dùng Gemini nhận diện lời thoại (chậm & kém chính xác hơn)');
      v.stage = 'Tách âm thanh'; emit();
      const mp3 = await render.extractAudio(v.file, path.join(work, 'audio.mp3'), { mp3: true, signal });
      v.stage = 'Gemini nghe lời thoại'; emit();
      tr = await gemini.transcribeAudio(mp3, signal);
    } else {
      throw new Error('Chưa có model Whisper và chưa có Gemini key — vào Cài đặt để tải model');
    }
  } finally { try { fs.rmSync(work, { recursive: true, force: true }); } catch {} }
  fs.writeFileSync(cacheFile, JSON.stringify(tr));
  return tr;
}

async function processVideo(v, opts, renderLock, signal) {
  const { cut, design, outputDir } = opts;
  v.stage = 'Đọc video'; emit();
  const info = await render.probe(v.file);
  logger.info('VIDEO', `${v.name}: ${info.width}x${info.height}, ${info.duration.toFixed(1)}s${info.hasAudio ? '' : ' (không có âm thanh)'}`);
  const tr = await transcribeCached(v, info, signal);
  v.stage = 'AI phân tích highlight'; v.pct = 0; emit();
  let clips;
  if (gemini.hasKey() && tr.words.length) {
    try {
      clips = await gemini.analyze({ words: tr.words, duration: info.duration, language: tr.language, cut, videoName: v.name, signal });
      logger.ok('AI', `${v.name}: Gemini chọn ${clips.length} đoạn`);
    } catch (e) {
      if (signal.aborted) throw e;
      logger.error('AI', `Gemini lỗi: ${e.message} → dùng thuật toán dự phòng`);
    }
  } else if (!gemini.hasKey()) logger.warn('AI', 'Chưa có Gemini key → dùng thuật toán chọn đoạn dự phòng');
  if (!clips || !clips.length) {
    clips = tr.words.length ? gemini.heuristicClips({ words: tr.words, duration: info.duration, cut })
      : [{ title: v.name, caption: '', hashtags: ['#shorts'], score: 60, emotion: 'calm', segments: [{ start: 0, end: Math.min(info.duration, 45) }] }];
  }
  clips = clips.map((c) => ({ ...c, segments: snapSegments(c.segments || [], tr.words, info.duration) })).filter((c) => c.segments.length);
  if (cut.count !== 'auto') clips = clips.slice(0, Number(cut.count));
  if (!clips.length) throw new Error('Không tìm được đoạn phù hợp để cắt');

  const groupDir = ensureDir(path.join(outputDir, safeName(path.parse(v.file).name, 80)));
  v.stage = 'Xuất video'; v.total = clips.length; v.done = 0; v.pct = 0; emit();
  const stamp = new Date().toISOString();
  const pcts = clips.map(() => 0);
  await Promise.all(clips.map((c, i) => renderLock(async () => {
    if (signal.aborted) throw new Error('Đã hủy');
    const id = crypto.randomBytes(6).toString('hex');
    const duration = c.segments.reduce((a, s) => a + s.end - s.start, 0);
    const title = design.title?.aiWrite !== false ? (c.title || design.title?.text || '') : (design.title?.text || '');
    const file = path.join(groupDir, `${String(i + 1).padStart(3, '0')}_${safeName(c.title, 50)}_${id.slice(0, 4)}.mp4`);
    const spec = {
      id, source: v.file, sourceName: path.basename(v.file), sourceInfo: info, group: path.basename(groupDir),
      segments: c.segments, duration, title, caption: c.caption || '', hashtags: c.hashtags || [], score: c.score ?? 0,
      emotion: c.emotion || 'excited', reason: c.reason || '', language: tr.language,
      words: render.mapWords(tr.words, c.segments), design, file, createdAt: stamp,
    };
    const overlay = overlayProvider ? await overlayProvider(design, title, path.join(paths.tmp, id + '-overlay.png')) : null;
    await render.renderClip(spec, { overlayPng: overlay, signal, onProgress: (p) => { pcts[i] = p; v.pct = pcts.reduce((a, b) => a + b, 0) / clips.length; emit(); } });
    if (overlay) try { fs.unlinkSync(overlay); } catch {}
    fs.writeFileSync(file.replace(/\.mp4$/i, '.json'), JSON.stringify(spec, null, 2));
    pcts[i] = 100; v.done++; emit();
    logger.ok('XUẤT', `[${v.done}/${clips.length}] ${path.basename(file)} — ${duration.toFixed(1)}s, ${spec.encoder}, ${spec.renderSec.toFixed(1)}s`);
  })));
  v.stage = 'Hoàn tất'; v.pct = 100; emit();
}

async function start(opts) {
  if (current?.running) throw new Error('Đang có tiến trình chạy');
  const s = getSettings();
  const threads = Math.max(1, Number(opts.cut.threads) || 2);
  const ctrl = new AbortController();
  current = { running: true, ctrl, videos: opts.files.map((f) => ({ file: f, name: path.basename(f), stage: 'Chờ', pct: 0, done: 0, total: 0, error: null })) };
  emit();
  const renderLock = semaphore(threads);
  const videoLock = semaphore(threads);
  const t0 = Date.now();
  logger.info('BẮT ĐẦU', `${current.videos.length} video · ${threads} luồng · Kiểu cắt: ${opts.cut.mode} · Lưu: ${opts.outputDir}`);
  ensureDir(opts.outputDir);
  await Promise.all(current.videos.map((v) => videoLock(async () => {
    try { await processVideo(v, opts, renderLock, ctrl.signal); }
    catch (e) { v.error = e.message; v.stage = ctrl.signal.aborted ? 'Đã hủy' : 'Lỗi'; logger.error('LỖI', `${v.name}: ${e.message}`); emit(); }
  })));
  const ok = current.videos.reduce((a, v) => a + (v.done || 0), 0);
  logger.ok('HOÀN TẤT', `Đã xuất ${ok} short trong ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  current.running = false; emit();
  broadcast('outputs-changed', {});
}

function cancel() {
  if (current?.running) { current.ctrl.abort(); require('./core.cjs').killAll(); logger.warn('HỆ THỐNG', 'Đã yêu cầu dừng tiến trình'); }
}

module.exports = { start, cancel, setOverlayProvider, state: () => current && { running: current.running, videos: current.videos } };
