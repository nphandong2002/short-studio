// Full job pipeline: probe → STT → AI analyze → render clips (parallel), with weighted step progress.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { paths, logger, getSettings, broadcast, semaphore, hashFile, safeName, ensureDir } = require('./core.cjs');
const render = require('./render.cjs');
const whisper = require('./whisper.cjs');
const gemini = require('./gemini.cjs');
const remote = require('./remote.cjs');
const sidecar = require('./sidecar.cjs');
const { Tracker } = require('./progress.cjs');

// The chat box (and its background in the overlay PNG) only shows on clips that have chat.
const designFor = (design, chat) => (design.chat?.show && !chat?.length ? { ...design, chat: { ...design.chat, show: false } } : design);

// Chat replay next to a local video → per-minute activity, AI hint, and the activity scorer for the fallback.
async function chatContext(file) {
  const msgs = await sidecar.chat(file).catch(() => null);
  if (!msgs?.length) return { msgs: null, extra: '', activity: null };
  const per = sidecar.chatBuckets(msgs, 0, 60);
  const sp = remote.chatSpikes(per);
  const activity = sp.spikes.length ? (a, b) => Math.max(0, ...per.slice(Math.floor(a / 60), Math.floor(b / 60) + 2)) / Math.max(1, sp.median) / 4 : null;
  return { msgs, extra: sp.hint, activity, spikes: sp.spikes.length };
}

let overlayProvider = null; // (design, title, outPath) => Promise<path|null>
function setOverlayProvider(fn) { overlayProvider = fn; }

let current = null;
const sttLock = semaphore(1);
const trackers = new WeakMap();

// Throttled broadcast: progress callbacks fire many times per second.
let emitTimer = null, lastEmit = 0;
function snapshot() {
  return current && { running: current.running, startedAt: current.startedAt, endedAt: current.endedAt, videos: current.videos };
}
function emit(force) {
  if (!current) return;
  const now = Date.now();
  if (force || now - lastEmit > 200) { lastEmit = now; clearTimeout(emitTimer); emitTimer = null; broadcast('job', snapshot()); return; }
  if (!emitTimer) emitTimer = setTimeout(() => { emitTimer = null; lastEmit = Date.now(); broadcast('job', snapshot()); }, 200 - (now - lastEmit));
}

const isUrl = (f) => /^https?:\/\//i.test(f);
const hms = (t) => `${Math.floor(t / 3600)}:${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
// Rough Gemini wait time from transcript size, used only to animate the estimated bar.
const aiSeconds = (words) => 8 + (words || 0) / 2000;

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

async function transcribeCached(v, info, signal, T) {
  const h = hashFile(v.file);
  const cacheFile = path.join(paths.cache, h + '.transcript.json');
  if (fs.existsSync(cacheFile)) {
    logger.info('STT', `${v.name}: dùng lời thoại đã lưu cache`);
    T.skip('audio', 'đã có cache'); T.done('stt', 'đã có cache');
    return JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  }
  const side = sidecar.subtitles(v.file);
  if (side) {
    logger.ok('STT', `${v.name}: dùng phụ đề tải kèm (${side.source}, ${side.words.length} từ) — bỏ qua bước nhận diện`);
    T.skip('audio', 'có phụ đề'); T.done('stt', 'phụ đề tải kèm');
    return side;
  }
  if (!info.hasAudio) { T.skip('audio'); T.skip('stt', 'không có âm thanh'); return { language: 'auto', words: [] }; }
  const st = whisper.status();
  const work = ensureDir(path.join(paths.tmp, 'stt-' + h));
  let tr;
  try {
    if (st.ready) {
      T.begin('audio');
      const wav = await render.extractAudio(v.file, path.join(work, 'audio.wav'), { signal, duration: info.duration, onProgress: (p) => T.set('audio', p) });
      T.done('audio');
      T.begin('stt', 'đang chờ lượt');
      const t0 = Date.now();
      tr = await sttLock(() => { T.set('stt', 0, ''); return whisper.transcribe(wav, { signal, onProgress: (p) => T.set('stt', p) }); });
      T.done('stt', `${tr.words.length} từ`);
      logger.ok('STT', `${v.name}: ${tr.words.length} từ, ngôn ngữ "${tr.language}" (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    } else if (gemini.hasKey()) {
      logger.warn('STT', 'Chưa có model Whisper → dùng Gemini nhận diện lời thoại (chậm & kém chính xác hơn)');
      T.begin('audio');
      const mp3 = await render.extractAudio(v.file, path.join(work, 'audio.mp3'), { mp3: true, signal, duration: info.duration, onProgress: (p) => T.set('audio', p) });
      T.done('audio');
      T.estimate('stt', 15 + info.duration / 20, 'Gemini nghe lời thoại');
      tr = await gemini.transcribeAudio(mp3, signal);
      T.done('stt', `${tr.words.length} từ`);
    } else {
      throw new Error('Chưa có model Whisper và chưa có Gemini key — vào Cài đặt để tải model');
    }
  } finally { try { fs.rmSync(work, { recursive: true, force: true }); } catch {} }
  fs.writeFileSync(cacheFile, JSON.stringify(tr));
  return tr;
}

async function processVideo(v, opts, renderLock, signal) {
  const { cut, design, outputDir } = opts;
  const T = new Tracker(v, emit, [
    ['probe', 'Đọc video', 2], ['audio', 'Tách âm thanh', 6], ['stt', 'Nhận diện lời thoại', 37],
    ['ai', 'AI chọn highlight', 10], ['render', 'Xuất video', 45],
  ]);
  trackers.set(v, T); // not on v: v is broadcast over IPC
  T.begin('probe');
  const info = await render.probe(v.file);
  T.done('probe');
  logger.info('VIDEO', `${v.name}: ${info.width}x${info.height}, ${info.duration.toFixed(1)}s${info.hasAudio ? '' : ' (không có âm thanh)'}`);
  const tr = await transcribeCached(v, info, signal, T);
  const cc = await chatContext(v.file);
  if (cc.msgs) logger.ok('CHAT', `${v.name}: ${cc.msgs.length} tin nhắn chat, ${cc.spikes} đỉnh hype → gửi kèm cho AI`);
  let extra = cc.extra;
  const meta = sidecar.meta(v.file);
  if (!extra && meta?.heatmap?.length) {
    const top = [...meta.heatmap].sort((a, b) => b.v - a.v).slice(0, 10);
    extra = `YOUTUBE "MOST REPLAYED" PEAKS (viewers rewatched these the most):\n` + top.map((h) => `- ${Math.round(h.s)}s-${Math.round(h.e)}s (intensity ${h.v.toFixed(2)})`).join('\n');
  }

  let clips;
  if (gemini.hasKey() && tr.words.length) {
    T.estimate('ai', aiSeconds(tr.words.length), 'Gemini đang đọc lời thoại');
    try {
      clips = await gemini.analyze({ words: tr.words, duration: info.duration, language: tr.language, cut, videoName: v.name, extra, signal });
      logger.ok('AI', `${v.name}: Gemini chọn ${clips.length} đoạn`);
    } catch (e) {
      if (signal.aborted) throw e;
      logger.error('AI', `Gemini lỗi: ${e.message} → dùng thuật toán dự phòng`);
    }
  } else {
    T.begin('ai', 'thuật toán dự phòng');
    if (!gemini.hasKey()) logger.warn('AI', 'Chưa có Gemini key → dùng thuật toán chọn đoạn dự phòng');
  }
  if (!clips || !clips.length) {
    clips = tr.words.length ? gemini.heuristicClips({ words: tr.words, duration: info.duration, cut, activity: cc.activity })
      : [{ title: v.name, caption: '', hashtags: ['#shorts'], score: 60, emotion: 'calm', segments: [{ start: 0, end: Math.min(info.duration, 45) }] }];
  }
  clips = clips.map((c) => ({ ...c, segments: snapSegments(c.segments || [], tr.words, info.duration) })).filter((c) => c.segments.length);
  if (cut.count !== 'auto') clips = clips.slice(0, Number(cut.count));
  if (!clips.length) throw new Error('Không tìm được đoạn phù hợp để cắt');
  T.done('ai', `${clips.length} đoạn`);

  const groupDir = ensureDir(path.join(outputDir, safeName(path.parse(v.file).name, 80)));
  v.total = clips.length; v.done = 0;
  const stamp = new Date().toISOString();
  const pcts = clips.map(() => 0);
  const upd = () => T.set('render', avg(pcts), `${v.done}/${clips.length} clip`);
  upd();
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
      words: render.mapWords(tr.words, c.segments), chat: sidecar.mapChat(cc.msgs, c.segments), file, createdAt: stamp,
    };
    spec.design = designFor(design, spec.chat);
    const overlay = overlayProvider ? await overlayProvider(spec.design, title, path.join(paths.tmp, id + '-overlay.png')) : null;
    await render.renderClip(spec, { overlayPng: overlay, signal, onProgress: (p) => { pcts[i] = p; upd(); } });
    if (overlay) try { fs.unlinkSync(overlay); } catch {}
    fs.writeFileSync(file.replace(/\.mp4$/i, '.json'), JSON.stringify(spec, null, 2));
    pcts[i] = 100; v.done++; upd();
    logger.ok('XUẤT', `[${v.done}/${clips.length}] ${path.basename(file)} — ${duration.toFixed(1)}s, ${spec.encoder}, ${spec.renderSec.toFixed(1)}s`);
  })));
  T.done('render', `${clips.length} clip`);
  T.finish();
  v.stage = 'Hoàn tất'; emit(true);
}

// Manual mode: the user marked the cuts on the timeline. Words come from the downloaded subtitles,
// else Whisper on just those parts.
async function processManual(v, opts, renderLock, signal) {
  const { design, outputDir } = opts;
  const cuts = (opts.manual.clips || []).filter((c) => c.end - c.start >= 1);
  if (!cuts.length) throw new Error('Chưa có đoạn cắt nào');
  const T = new Tracker(v, emit, [['probe', 'Đọc video', 3], ['stt', 'Lời thoại', 30], ['render', 'Xuất video', 67]]);
  trackers.set(v, T);
  T.begin('probe');
  const info = await render.probe(v.file);
  const cc = await chatContext(v.file);
  T.done('probe');
  const side = sidecar.subtitles(v.file);
  const stt = whisper.status();
  const wordsOf = [];
  if (side) { cuts.forEach((c, i) => { wordsOf[i] = render.mapWords(side.words, [c]); }); T.done('stt', 'phụ đề tải kèm'); }
  else if (stt.ready && info.hasAudio) {
    const h = hashFile(v.file);
    const pr = cuts.map(() => 0);
    const upd = () => T.set('stt', avg(pr), `${pr.filter((x) => x >= 100).length}/${cuts.length} đoạn`);
    T.begin('stt');
    for (const [i, c] of cuts.entries()) {
      const cache = path.join(paths.cache, `${h}_${c.start.toFixed(2)}-${c.end.toFixed(2)}.words.json`);
      let ws = null;
      if (fs.existsSync(cache)) ws = JSON.parse(fs.readFileSync(cache, 'utf8'));
      else {
        const wav = path.join(paths.tmp, `${h}_${i}.wav`);
        try {
          await render.extractAudio(v.file, wav, { signal, ss: c.start, t: c.end - c.start });
          ws = (await sttLock(() => whisper.transcribe(wav, { signal, onProgress: (x) => { pr[i] = Math.min(99, x); upd(); } }))).words;
          fs.writeFileSync(cache, JSON.stringify(ws));
        } catch (e) { if (signal.aborted) throw e; logger.warn('STT', 'Whisper lỗi trên đoạn: ' + e.message); }
        for (const x of [wav, wav.replace(/\.wav$/, '.json')]) try { fs.unlinkSync(x); } catch {}
      }
      wordsOf[i] = (ws || []).filter((w) => w.e > 0 && w.s < c.end - c.start).map((w) => ({ ...w, e: Math.min(w.e, c.end - c.start) }));
      pr[i] = 100; upd();
    }
    T.done('stt', `${cuts.length} đoạn`);
  } else { T.skip('stt', 'không có phụ đề'); if (design.sub?.show !== false) logger.warn('STT', 'Không có phụ đề tải kèm và chưa có model Whisper → clip sẽ không có phụ đề'); }

  const groupDir = ensureDir(path.join(outputDir, safeName(path.parse(v.file).name, 80)));
  v.total = cuts.length; v.done = 0;
  const stamp = new Date().toISOString();
  const pcts = cuts.map(() => 0);
  const upd = () => T.set('render', avg(pcts), `${v.done}/${cuts.length} clip`);
  upd();
  await Promise.all(cuts.map((c, i) => renderLock(async () => {
    if (signal.aborted) throw new Error('Đã hủy');
    const id = crypto.randomBytes(6).toString('hex');
    const segments = [{ start: +c.start.toFixed(3), end: +c.end.toFixed(3) }];
    const title = (c.title || '').trim() || design.title?.text || '';
    const file = path.join(groupDir, `${String(i + 1).padStart(3, '0')}_${safeName(title || 'clip', 50)}_${id.slice(0, 4)}.mp4`);
    const spec = {
      id, source: v.file, sourceName: path.basename(v.file), sourceInfo: info, group: path.basename(groupDir),
      segments, duration: c.end - c.start, title, caption: '', hashtags: ['#shorts'], score: 0, emotion: 'excited', reason: 'Tự chỉnh',
      language: side?.language || '', words: wordsOf[i] || [], chat: sidecar.mapChat(cc.msgs, segments), file, createdAt: stamp,
    };
    spec.design = designFor(design, spec.chat);
    const overlay = overlayProvider ? await overlayProvider(spec.design, title, path.join(paths.tmp, id + '-overlay.png')) : null;
    await render.renderClip(spec, { overlayPng: overlay, signal, onProgress: (p) => { pcts[i] = p; upd(); } });
    if (overlay) try { fs.unlinkSync(overlay); } catch {}
    delete spec.sourceInfo;
    fs.writeFileSync(file.replace(/\.mp4$/i, '.json'), JSON.stringify(spec, null, 2));
    pcts[i] = 100; v.done++; upd();
    logger.ok('XUẤT', `[${v.done}/${cuts.length}] ${path.basename(file)} — ${hms(c.start)} → ${hms(c.end)}, ${spec.encoder}, ${spec.renderSec.toFixed(1)}s`);
  })));
  T.done('render', `${cuts.length} clip`);
  T.finish();
  v.stage = 'Hoàn tất'; emit(true);
}

// Remote link: never downloads the whole video.
// metadata → captions (+chat) → AI picks clips → download only those sections → STT on sections → render.
async function processRemote(v, opts, renderLock, signal) {
  const { cut, design, outputDir } = opts;
  const s = getSettings();
  const stt = whisper.status();
  const T = new Tracker(v, emit, [
    ['info', 'Đọc thông tin link', 2], ['captions', 'Lấy phụ đề YouTube', 4], ['chat', 'Tải chat replay', 14],
    ['ai', 'AI chọn highlight', 12], ['download', 'Tải đoạn được chọn', 28], ['stt', 'Nhận diện lời thoại', 12], ['render', 'Xuất video', 28],
  ]);
  trackers.set(v, T); // not on v: v is broadcast over IPC
  T.begin('info');
  const inf = await remote.info(v.file, signal);
  v.name = inf.title;
  T.done('info', hms(inf.duration));
  if (inf.live_status === 'is_live' || inf.live_status === 'is_upcoming') throw new Error('Stream đang phát trực tiếp — đợi stream kết thúc để có bản ghi rồi thử lại');
  const duration = inf.duration;
  logger.info('LINK', `${inf.title} · ${hms(duration)} · ${inf.live_status === 'was_live' ? 'bản ghi livestream' : 'video'}`);
  const work = remote.cacheDir(inf);

  T.estimate('captions', 6);
  let tr = null;
  try { tr = await remote.captions(inf, work, signal); } catch (e) { if (signal.aborted) throw e; logger.warn('LINK', 'Không lấy được phụ đề: ' + e.message); }
  if (tr) { T.done('captions', `${tr.words.length} từ`); logger.ok('LINK', `Phụ đề ${tr.source === 'auto' ? 'tự động' : 'chính thức'} "${tr.language}": ${tr.words.length} từ — không cần tải video`); }
  else { T.done('captions', 'không có'); logger.warn('LINK', 'Video không có phụ đề'); }

  let extra = '', activity = null;
  if (s.useChat && inf.hasChat) {
    T.estimate('chat', 30 + duration / 30);
    try {
      const per = await remote.chatActivity(inf, work, signal, (n) => T.begin('chat', `${n} đoạn`));
      const sp = remote.chatSpikes(per);
      extra = sp.hint;
      if (sp.spikes.length) {
        logger.ok('LINK', `Chat replay: ${sp.spikes.length} đỉnh hype (trung vị ${sp.median} tin/phút)`);
        activity = (a, b) => Math.max(0, ...per.slice(Math.floor(a / 60), Math.floor(b / 60) + 2)) / Math.max(1, sp.median) / 4;
      }
      T.done('chat', `${sp.spikes.length} đỉnh hype`);
    } catch (e) { if (signal.aborted) throw e; logger.warn('LINK', 'Bỏ qua chat replay: ' + e.message); T.skip('chat', 'lỗi'); }
  } else T.skip('chat');
  if (!extra && inf.heatmap.length) {
    const top = [...inf.heatmap].sort((a, b) => b.v - a.v).slice(0, 10);
    extra = `YOUTUBE "MOST REPLAYED" PEAKS (viewers rewatched these the most):\n` + top.map((h) => `- ${Math.round(h.s)}s-${Math.round(h.e)}s (intensity ${h.v.toFixed(2)})`).join('\n');
  }

  let clips;
  if (gemini.hasKey()) {
    try {
      if (tr) {
        T.estimate('ai', aiSeconds(tr.words.length), 'Gemini đang đọc lời thoại');
        clips = await gemini.analyze({ words: tr.words, duration, language: tr.language, cut, videoName: inf.title, extra, signal });
      } else if (/youtube/i.test(inf.extractor)) {
        T.estimate('ai', 30 + duration / 60, 'Gemini đang xem video qua link');
        clips = await gemini.analyzeYoutube({ url: inf.url, duration, cut, videoName: inf.title, extra, signal });
      }
      if (clips) logger.ok('AI', `${inf.title}: Gemini chọn ${clips.length} đoạn`);
    } catch (e) { if (signal.aborted) throw e; logger.error('AI', `Gemini lỗi: ${e.message}`); }
  } else { T.begin('ai', 'thuật toán dự phòng'); logger.warn('AI', 'Chưa có Gemini key → dùng thuật toán chọn đoạn dự phòng'); }
  if (!clips || !clips.length) {
    if (!tr) throw new Error('Video không có phụ đề và Gemini không phân tích được — hãy dùng chế độ "Tải cả video"');
    clips = gemini.heuristicClips({ words: tr.words, duration, cut, activity });
  }
  clips = clips.map((c) => ({ ...c, segments: tr ? snapSegments(c.segments || [], tr.words, duration)
    : (c.segments || []).filter((g) => g.end - g.start >= 1.5).map((g) => ({ start: Math.max(0, g.start), end: Math.min(duration || g.end, g.end) })) }))
    .filter((c) => c.segments.length);
  if (cut.count !== 'auto') clips = clips.slice(0, Number(cut.count));
  if (!clips.length) throw new Error('Không tìm được đoạn phù hợp để cắt');
  T.done('ai', `${clips.length} đoạn`);
  const totalSec = clips.reduce((a, c) => a + c.segments.reduce((x, g) => x + g.end - g.start, 0), 0);
  logger.info('LINK', `Chỉ tải ${clips.length} đoạn (~${Math.round(totalSec)}s) thay vì cả ${hms(duration)}`);

  const groupDir = ensureDir(path.join(outputDir, safeName(inf.title, 80)));
  const secDir = remote.sectionsDir(inf);
  const quality = s.linkQuality || '1080';
  const dlLock = semaphore(2);
  v.total = clips.length; v.done = 0;
  const stamp = new Date().toISOString();

  // per-part progress for download / stt, per-clip for render
  const allParts = clips.flatMap((c, i) => c.segments.map((_, k) => `${i}.${k}`));
  const dl = Object.fromEntries(allParts.map((k) => [k, 0]));
  const sp = Object.fromEntries(allParts.map((k) => [k, 0]));
  const rp = clips.map(() => 0);
  const nDone = (o) => Object.values(o).filter((x) => x >= 100).length;
  const updDl = () => T.set('download', avg(Object.values(dl)), `${nDone(dl)}/${allParts.length} đoạn`);
  const updStt = () => T.set('stt', avg(Object.values(sp)), `${nDone(sp)}/${allParts.length} đoạn`);
  const updRender = () => T.set('render', avg(rp), `${v.done}/${clips.length} clip`);
  updDl();
  if (!stt.ready) T.skip('stt', 'dùng phụ đề YouTube');

  await Promise.all(clips.map(async (c, i) => {
    // 1. download only this clip's segments
    const parts = await Promise.all(c.segments.map((g, k) => dlLock(async () => {
      const p = await remote.section(inf, g.start, g.end, secDir, quality, signal, (pct) => { dl[`${i}.${k}`] = pct; updDl(); });
      dl[`${i}.${k}`] = 100; updDl();
      if (nDone(dl) === allParts.length) T.done('download', `${allParts.length} đoạn`);
      return p;
    })));
    // 2. word timings inside each downloaded part (Whisper if available, else shifted captions)
    const words = [];
    let acc = 0;
    for (const [k, p] of parts.entries()) {
      let pw = null;
      if (stt.ready) {
        const cacheW = p.file.replace(/\.mp4$/i, '.words.json');
        if (fs.existsSync(cacheW)) pw = JSON.parse(fs.readFileSync(cacheW, 'utf8'));
        else {
          try {
            const wav = await render.extractAudio(p.file, p.file.replace(/\.mp4$/i, '.wav'), { signal });
            pw = (await sttLock(() => whisper.transcribe(wav, { lang: tr?.language || inf.language || 'auto', signal, onProgress: (x) => { sp[`${i}.${k}`] = Math.min(99, x); updStt(); } }))).words;
            fs.writeFileSync(cacheW, JSON.stringify(pw));
            for (const x of [wav, wav.replace(/\.wav$/, '.json')]) try { fs.unlinkSync(x); } catch {}
          } catch (e) { if (signal.aborted) throw e; logger.warn('STT', 'Whisper lỗi trên đoạn, dùng phụ đề YouTube: ' + e.message); }
        }
        sp[`${i}.${k}`] = 100; updStt();
        if (nDone(sp) === allParts.length) T.done('stt', `${allParts.length} đoạn`);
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
      await render.renderClip(spec, { overlayPng: overlay, signal, onProgress: (p) => { rp[i] = p; updRender(); } });
      if (overlay) try { fs.unlinkSync(overlay); } catch {}
      delete spec.sourceInfo;
      fs.writeFileSync(file.replace(/\.mp4$/i, '.json'), JSON.stringify(spec, null, 2));
      rp[i] = 100; v.done++; updRender();
      logger.ok('XUẤT', `[${v.done}/${clips.length}] ${path.basename(file)} — ${acc.toFixed(1)}s (đoạn gốc ${hms(c.segments[0].start)}), ${spec.encoder}, ${spec.renderSec.toFixed(1)}s`);
    });
  }));
  T.done('render', `${clips.length} clip`);
  T.finish();
  v.stage = 'Hoàn tất'; emit(true);
}

async function start(opts) {
  if (current?.running) throw new Error('Đang có tiến trình chạy');
  if (opts.manual) opts = { ...opts, files: [opts.manual.file], cut: { ...(opts.cut || {}), mode: 'manual' } };
  const threads = Math.max(1, Number(opts.cut.threads) || 2);
  const ctrl = new AbortController();
  current = {
    running: true, ctrl, startedAt: Date.now(), endedAt: null,
    videos: opts.files.map((f) => ({ file: f, name: opts.titles?.[f] || (isUrl(f) ? f : path.basename(f)), stage: 'Chờ', progress: 0, steps: [], done: 0, total: 0, error: null })),
  };
  emit(true);
  const renderLock = semaphore(threads);
  const videoLock = semaphore(threads);
  logger.info('BẮT ĐẦU', `${current.videos.length} video · ${threads} luồng · Kiểu cắt: ${opts.cut.mode} · Lưu: ${opts.outputDir}`);
  ensureDir(opts.outputDir);
  await Promise.all(current.videos.map((v) => videoLock(async () => {
    try { await (opts.manual ? processManual : isUrl(v.file) ? processRemote : processVideo)(v, opts, renderLock, ctrl.signal); }
    catch (e) {
      trackers.get(v)?.stop();
      v.error = e.message; v.stage = ctrl.signal.aborted ? 'Đã hủy' : 'Lỗi';
      const act = (v.steps || []).find((s) => s.state === 'active');
      if (act) act.state = 'error';
      logger.error('LỖI', `${v.name}: ${e.message}`); emit(true);
    }
  })));
  const ok = current.videos.reduce((a, v) => a + (v.done || 0), 0);
  current.endedAt = Date.now();
  logger.ok('HOÀN TẤT', `Đã xuất ${ok} short trong ${((current.endedAt - current.startedAt) / 1000).toFixed(0)}s`);
  current.running = false; emit(true);
  broadcast('outputs-changed', {});
}

function cancel() {
  if (current?.running) { current.ctrl.abort(); require('./core.cjs').killAll(); logger.warn('HỆ THỐNG', 'Đã yêu cầu dừng tiến trình'); }
}

module.exports = { start, cancel, setOverlayProvider, state: () => snapshot() };
