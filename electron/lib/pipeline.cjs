// Full job pipeline: probe → STT → AI analyze → render clips (parallel).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { paths, logger, getSettings, broadcast, semaphore, hashFile, safeName, ensureDir } = require('./core.cjs');
const render = require('./render.cjs');
const whisper = require('./whisper.cjs');
const gemini = require('./gemini.cjs');
const remote = require('./remote.cjs');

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

const isUrl = (f) => /^https?:\/\//i.test(f);
const hms = (t) => `${Math.floor(t / 3600)}:${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

// Remote link: never downloads the whole video.
// metadata → captions (+chat) → AI picks clips → download only those sections → STT on sections → render.
async function processRemote(v, opts, renderLock, signal) {
  const { cut, design, outputDir } = opts;
  const s = getSettings();
  v.stage = 'Đọc thông tin link'; emit();
  const inf = await remote.info(v.file, signal);
  v.name = inf.title; emit();
  if (inf.live_status === 'is_live' || inf.live_status === 'is_upcoming') throw new Error('Stream đang phát trực tiếp — đợi stream kết thúc để có bản ghi rồi thử lại');
  const duration = inf.duration;
  logger.info('LINK', `${inf.title} · ${hms(duration)} · ${inf.live_status === 'was_live' ? 'bản ghi livestream' : 'video'}`);
  const work = remote.cacheDir(inf);

  v.stage = 'Lấy phụ đề YouTube'; emit();
  let tr = null;
  try { tr = await remote.captions(inf, work, signal); } catch (e) { if (signal.aborted) throw e; logger.warn('LINK', 'Không lấy được phụ đề: ' + e.message); }
  if (tr) logger.ok('LINK', `Phụ đề ${tr.source === 'auto' ? 'tự động' : 'chính thức'} "${tr.language}": ${tr.words.length} từ — không cần tải video`);
  else logger.warn('LINK', 'Video không có phụ đề');

  let extra = '', activity = null;
  if (s.useChat && inf.hasChat) {
    v.stage = 'Tải chat replay'; emit();
    try {
      const per = await remote.chatActivity(inf, work, signal, (n) => { v.stage = `Tải chat replay (${n} đoạn)`; emit(); });
      const sp = remote.chatSpikes(per);
      extra = sp.hint;
      if (sp.spikes.length) {
        logger.ok('LINK', `Chat replay: ${sp.spikes.length} đỉnh hype (trung vị ${sp.median} tin/phút)`);
        activity = (a, b) => Math.max(0, ...per.slice(Math.floor(a / 60), Math.floor(b / 60) + 2)) / Math.max(1, sp.median) / 4;
      }
    } catch (e) { if (signal.aborted) throw e; logger.warn('LINK', 'Bỏ qua chat replay: ' + e.message); }
  }
  if (!extra && inf.heatmap.length) {
    const top = [...inf.heatmap].sort((a, b) => b.v - a.v).slice(0, 10);
    extra = `YOUTUBE "MOST REPLAYED" PEAKS (viewers rewatched these the most):\n` + top.map((h) => `- ${Math.round(h.s)}s-${Math.round(h.e)}s (intensity ${h.v.toFixed(2)})`).join('\n');
  }

  v.stage = 'AI phân tích highlight'; emit();
  let clips;
  if (gemini.hasKey()) {
    try {
      if (tr) clips = await gemini.analyze({ words: tr.words, duration, language: tr.language, cut, videoName: inf.title, extra, signal });
      else if (/youtube/i.test(inf.extractor)) {
        v.stage = 'Gemini xem video qua link'; emit();
        clips = await gemini.analyzeYoutube({ url: inf.url, duration, cut, videoName: inf.title, extra, signal });
      }
      if (clips) logger.ok('AI', `${inf.title}: Gemini chọn ${clips.length} đoạn`);
    } catch (e) { if (signal.aborted) throw e; logger.error('AI', `Gemini lỗi: ${e.message}`); }
  } else logger.warn('AI', 'Chưa có Gemini key → dùng thuật toán chọn đoạn dự phòng');
  if (!clips || !clips.length) {
    if (!tr) throw new Error('Video không có phụ đề và Gemini không phân tích được — hãy dùng chế độ "Tải cả video"');
    clips = gemini.heuristicClips({ words: tr.words, duration, cut, activity });
  }
  clips = clips.map((c) => ({ ...c, segments: tr ? snapSegments(c.segments || [], tr.words, duration)
    : (c.segments || []).filter((g) => g.end - g.start >= 1.5).map((g) => ({ start: Math.max(0, g.start), end: Math.min(duration || g.end, g.end) })) }))
    .filter((c) => c.segments.length);
  if (cut.count !== 'auto') clips = clips.slice(0, Number(cut.count));
  if (!clips.length) throw new Error('Không tìm được đoạn phù hợp để cắt');
  const totalSec = clips.reduce((a, c) => a + c.segments.reduce((x, g) => x + g.end - g.start, 0), 0);
  logger.info('LINK', `Chỉ tải ${clips.length} đoạn (~${Math.round(totalSec)}s) thay vì cả ${hms(duration)}`);

  const groupDir = ensureDir(path.join(outputDir, safeName(inf.title, 80)));
  const secDir = remote.sectionsDir(inf);
  const quality = s.linkQuality || '1080';
  const dlLock = semaphore(2);
  const stt = whisper.status();
  v.stage = 'Tải đoạn được chọn & xuất video'; v.total = clips.length; v.done = 0; v.pct = 0; emit();
  const stamp = new Date().toISOString();
  const pcts = clips.map(() => 0);

  await Promise.all(clips.map(async (c, i) => {
    // 1. download only this clip's segments
    const parts = await Promise.all(c.segments.map((g) => dlLock(() => remote.section(inf, g.start, g.end, secDir, quality, signal))));
    pcts[i] = 30; v.pct = pcts.reduce((a, b) => a + b, 0) / clips.length; emit();
    // 2. word timings inside each downloaded part (Whisper if available, else shifted captions)
    const words = [];
    let acc = 0;
    for (const p of parts) {
      let pw = null;
      if (stt.ready) {
        const cacheW = p.file.replace(/\.mp4$/i, '.words.json');
        if (fs.existsSync(cacheW)) pw = JSON.parse(fs.readFileSync(cacheW, 'utf8'));
        else {
          try {
            const wav = await render.extractAudio(p.file, p.file.replace(/\.mp4$/i, '.wav'), { signal });
            pw = (await sttLock(() => whisper.transcribe(wav, { lang: tr?.language || inf.language || 'auto', signal }))).words;
            fs.writeFileSync(cacheW, JSON.stringify(pw));
            for (const x of [wav, wav.replace(/\.wav$/, '.json')]) try { fs.unlinkSync(x); } catch {}
          } catch (e) { if (signal.aborted) throw e; logger.warn('STT', 'Whisper lỗi trên đoạn, dùng phụ đề YouTube: ' + e.message); }
        }
      }
      if (!pw && tr) pw = tr.words.filter((w) => w.s >= p.srcStart - 0.05 && w.e <= p.srcEnd + 0.15).map((w) => ({ w: w.w, s: w.s - p.srcStart + p.start, e: w.e - p.srcStart + p.start }));
      for (const w of pw || []) {
        if (w.s >= p.start - 0.05 && w.e <= p.end + 0.15) words.push({ w: w.w, s: Math.max(0, w.s - p.start) + acc, e: Math.min(p.end, w.e) - p.start + acc });
      }
      acc += p.end - p.start;
    }
    // 3. render
    await renderLock(async () => {
      if (signal.aborted) throw new Error('Đã hủy');
      const id = crypto.randomBytes(6).toString('hex');
      const title = design.title?.aiWrite !== false ? (c.title || design.title?.text || '') : (design.title?.text || '');
      const file = path.join(groupDir, `${String(i + 1).padStart(3, '0')}_${safeName(c.title, 50)}_${id.slice(0, 4)}.mp4`);
      const spec = {
        id, source: inf.url, sourceName: inf.title, group: path.basename(groupDir),
        segments: parts.map((p) => ({ start: p.start, end: p.end, file: p.file, srcStart: p.srcStart, srcEnd: p.srcEnd })),
        duration: acc, title, caption: c.caption || '', hashtags: c.hashtags || [], score: c.score ?? 0,
        emotion: c.emotion || 'excited', reason: c.reason || '', language: tr?.language || inf.language || '',
        words, design, file, createdAt: stamp,
      };
      const overlay = overlayProvider ? await overlayProvider(design, title, path.join(paths.tmp, id + '-overlay.png')) : null;
      await render.renderClip(spec, { overlayPng: overlay, signal, onProgress: (p) => { pcts[i] = 30 + p * 0.7; v.pct = pcts.reduce((a, b) => a + b, 0) / clips.length; emit(); } });
      if (overlay) try { fs.unlinkSync(overlay); } catch {}
      delete spec.sourceInfo;
      fs.writeFileSync(file.replace(/\.mp4$/i, '.json'), JSON.stringify(spec, null, 2));
      pcts[i] = 100; v.done++; emit();
      logger.ok('XUẤT', `[${v.done}/${clips.length}] ${path.basename(file)} — ${acc.toFixed(1)}s (đoạn gốc ${hms(c.segments[0].start)}), ${spec.encoder}, ${spec.renderSec.toFixed(1)}s`);
    });
  }));
  v.stage = 'Hoàn tất'; v.pct = 100; emit();
}

async function start(opts) {
  if (current?.running) throw new Error('Đang có tiến trình chạy');
  const s = getSettings();
  const threads = Math.max(1, Number(opts.cut.threads) || 2);
  const ctrl = new AbortController();
  current = { running: true, ctrl, videos: opts.files.map((f) => ({ file: f, name: opts.titles?.[f] || (isUrl(f) ? f : path.basename(f)), stage: 'Chờ', pct: 0, done: 0, total: 0, error: null })) };
  emit();
  const renderLock = semaphore(threads);
  const videoLock = semaphore(threads);
  const t0 = Date.now();
  logger.info('BẮT ĐẦU', `${current.videos.length} video · ${threads} luồng · Kiểu cắt: ${opts.cut.mode} · Lưu: ${opts.outputDir}`);
  ensureDir(opts.outputDir);
  await Promise.all(current.videos.map((v) => videoLock(async () => {
    try { await (isUrl(v.file) ? processRemote : processVideo)(v, opts, renderLock, ctrl.signal); }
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
