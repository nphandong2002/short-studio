// Analyze a video straight from its link without downloading it:
// metadata + YouTube captions (+ optional live-chat activity) → AI picks clips → download only those sections.
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { logger, paths, ensureDir } = require('./core.cjs');
const ytdlp = require('./ytdlp.cjs');

const infoCache = new Map();
const COMMON = ['--no-colors', '--no-warnings', '--no-playlist'];

async function info(url, signal) {
  if (infoCache.has(url)) return infoCache.get(url);
  const { out } = await ytdlp.ytRun([...COMMON, '-J', '--skip-download', url], { signal });
  const j = JSON.parse(out);
  const subs = Object.keys(j.subtitles || {});
  const res = {
    id: j.id, title: j.title || j.id, duration: j.duration || 0, url: j.webpage_url || url,
    extractor: j.extractor_key || j.extractor || '', live_status: j.live_status || 'not_live',
    language: (j.language || '').split('-')[0] || null,
    subtitles: subs.filter((k) => k !== 'live_chat'),
    autoCaptions: Object.keys(j.automatic_captions || {}),
    hasChat: subs.includes('live_chat'),
    heatmap: (j.heatmap || []).map((h) => ({ s: h.start_time, e: h.end_time, v: h.value })),
    chapters: (j.chapters || []).map((c) => ({ s: c.start_time, e: c.end_time, title: c.title })),
  };
  infoCache.set(url, res);
  return res;
}

// Expand a playlist/channel link into video entries (fast, no per-video probing).
async function expand(url) {
  const { out } = await ytdlp.ytRun(['--no-colors', '--no-warnings', '--flat-playlist', '--playlist-end', '50', '-J', url]);
  const j = JSON.parse(out);
  if (j._type === 'playlist' && Array.isArray(j.entries)) {
    return j.entries.filter(Boolean).map((e) => ({
      url: e.url && /^https?:/.test(e.url) ? e.url : `https://www.youtube.com/watch?v=${e.id}`,
      title: e.title || e.id, duration: e.duration || 0,
    }));
  }
  return [{ url: j.webpage_url || url, title: j.title || url, duration: j.duration || 0, live: j.live_status }];
}

function pickCaption(inf) {
  const lang = inf.language;
  const manual = inf.subtitles, auto = inf.autoCaptions;
  const pre = (k) => k.split('-')[0];
  if (lang) {
    const m = manual.find((k) => k === lang) || manual.find((k) => pre(k) === lang);
    if (m) return { key: m, auto: false };
    const a = auto.find((k) => k === `${lang}-orig`) || auto.find((k) => k === lang);
    if (a) return { key: a, auto: true };
  }
  const orig = auto.find((k) => k.endsWith('-orig'));
  if (orig) return { key: orig, auto: true };
  if (manual.length) return { key: manual[0], auto: false };
  const en = auto.find((k) => k === 'en');
  return en ? { key: en, auto: true } : null;
}

function parseJson3(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  const words = [];
  for (const ev of j.events || []) {
    if (!ev.segs) continue;
    const t0 = (ev.tStartMs || 0) / 1000, dur = (ev.dDurationMs || 0) / 1000;
    const segs = ev.segs.filter((s) => s.utf8 && s.utf8.trim());
    if (!segs.length) continue;
    if (segs.length === 1 && segs[0].tOffsetMs == null) {
      // manual caption line: spread words over the line duration
      const toks = segs[0].utf8.replace(/\n/g, ' ').split(/\s+/).filter(Boolean);
      const d = Math.max(0.15, dur / Math.max(1, toks.length));
      toks.forEach((w, i) => words.push({ w, s: t0 + i * d, e: t0 + (i + 1) * d }));
    } else {
      for (const s of segs) for (const w of s.utf8.trim().split(/\s+/)) words.push({ w, s: t0 + (s.tOffsetMs || 0) / 1000, e: 0 });
    }
  }
  // drop [Music]-style tags and ">>" speaker-change markers of auto captions
  const clean = words.map((w) => ({ ...w, w: w.w.replace(/^(>>|&gt;&gt;)+/, '') }))
    .filter((w) => w.w && !/^\[.*\]$/.test(w.w)).sort((a, b) => a.s - b.s);
  clean.forEach((w, i) => {
    const next = clean[i + 1];
    if (!w.e || w.e <= w.s) w.e = next ? Math.min(next.s, w.s + 1.2) : w.s + 0.6;
    else if (next && w.e > next.s) w.e = next.s;
    w.e = Math.max(w.e, w.s + 0.05);
  });
  return clean;
}

// Captions as word list (source timeline). Returns null if the video has none.
async function captions(inf, dir, signal) {
  const cache = path.join(dir, 'captions.words.json');
  if (fs.existsSync(cache)) return JSON.parse(fs.readFileSync(cache, 'utf8'));
  const pick = pickCaption(inf);
  if (!pick) return null;
  await ytdlp.ytRun([...COMMON, '--skip-download', pick.auto ? '--write-auto-subs' : '--write-subs', '--sub-langs', pick.key,
    '--sub-format', 'json3', '-o', path.join(dir, 'cap.%(ext)s'), inf.url], { signal });
  const file = fs.readdirSync(dir).map((f) => path.join(dir, f)).find((f) => /^cap\..*\.json3$/.test(path.basename(f)));
  if (!file) return null;
  const tr = { language: pick.key.split('-')[0], words: parseJson3(file), source: pick.auto ? 'auto' : 'manual' };
  fs.unlinkSync(file);
  if (!tr.words.length) return null;
  fs.writeFileSync(cache, JSON.stringify(tr));
  return tr;
}

// Live-chat replay → messages per minute.
async function chatActivity(inf, dir, signal, onProgress) {
  const cache = path.join(dir, 'chat.perminute.json');
  if (fs.existsSync(cache)) return JSON.parse(fs.readFileSync(cache, 'utf8'));
  let n = 0;
  await ytdlp.ytRun([...COMMON, '--newline', '--skip-download', '--write-subs', '--sub-langs', 'live_chat', '-o', path.join(dir, 'chat.%(ext)s'), inf.url], {
    signal, onStdout: (t) => { const m = t.match(/frag(?:ment)? (\d+)/gi); if (m) { n = parseInt(m[m.length - 1].replace(/\D/g, ''), 10); onProgress && onProgress(n); } },
  });
  const file = fs.readdirSync(dir).map((f) => path.join(dir, f)).find((f) => /^chat\.live_chat\.json$/.test(path.basename(f)));
  if (!file) return null;
  const per = new Array(Math.ceil((inf.duration || 60) / 60) + 1).fill(0);
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) {
    const m = line.match(/"videoOffsetTimeMsec":"(\d+)"/);
    if (m) { const k = Math.floor(Number(m[1]) / 60000); if (k >= 0 && k < per.length) per[k]++; }
  }
  fs.unlinkSync(file);
  fs.writeFileSync(cache, JSON.stringify(per));
  return per;
}

function chatSpikes(per, top = 15) {
  if (!per || !per.length) return { hint: '', spikes: [] };
  const sorted = [...per].filter((x) => x > 0).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] || 0;
  const spikes = per.map((v, m) => ({ m, v })).filter((x) => x.v > Math.max(5, median * 2)).sort((a, b) => b.v - a.v).slice(0, top);
  if (!spikes.length) return { hint: '', spikes: [] };
  const fmt = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:00`;
  const hint = `LIVE CHAT ACTIVITY (messages per minute; median ${median}/min). Big spikes usually mark hype/funny/shocking moments worth clipping — the moment itself is usually 0-60s BEFORE the spike:\n` +
    spikes.map((x) => `- minute starting ${fmt(x.m)} (${x.m * 60}s): ${x.v} msgs/min`).join('\n');
  return { hint, spikes, median };
}

// Download only [start-pad, end+pad] of the video. Returns where the wanted part sits inside the file.
const PAD = 1.5;
async function section(inf, start, end, dir, quality, signal, onProgress) {
  const s0 = Math.max(0, start - PAD);
  const e0 = inf.duration ? Math.min(inf.duration, end + PAD) : end + PAD;
  const base = `${inf.id}_${s0.toFixed(1)}-${e0.toFixed(1)}`;
  const file = path.join(dir, base + '.mp4');
  if (!fs.existsSync(file)) {
    // Sections are fetched by ffmpeg (video pass, then audio pass): read its time= lines;
    // the progress template covers the native downloader.
    let pass = 0, last = 0;
    const len = e0 - s0;
    const report = (t) => {
      if (!onProgress) return;
      for (const m of t.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)) {
        const sec = +m[1] * 3600 + +m[2] * 60 + +m[3];
        if (sec + 1 < last) pass++;
        last = sec;
        onProgress(Math.min(97, ((Math.min(pass, 1) * 100 + Math.min(100, (sec / len) * 100)) / 2)));
      }
      const p = t.match(/SSPROG\s*([\d.]+)%/);
      if (p) onProgress(Math.min(97, parseFloat(p[1])));
    };
    await ytdlp.ytRun([...COMMON, '--newline', '--progress', '--progress-template', 'download:SSPROG %(progress._percent_str)s',
      '--no-part', '-f', ytdlp.FORMATS[quality] || ytdlp.FORMATS['1080'], '--merge-output-format', 'mp4',
      '--ffmpeg-location', path.dirname(paths.ffmpeg), '--download-sections', `*${s0.toFixed(2)}-${e0.toFixed(2)}`, '--force-keyframes-at-cuts',
      '-o', path.join(dir, base + '.%(ext)s'), inf.url], { signal, onStdout: report, onStderr: report });
    if (!fs.existsSync(file)) {
      const alt = fs.readdirSync(dir).find((f) => f.startsWith(base + '.') && !/\.f\d+/.test(f));
      if (!alt) throw new Error('Không tải được đoạn ' + base);
      fs.renameSync(path.join(dir, alt), file);
    }
  }
  return { file, start: start - s0, end: start - s0 + (end - start), srcStart: start, srcEnd: end };
}

function cacheDir(inf) { return ensureDir(path.join(paths.cache, 'remote', inf.id)); }
function sectionsDir(inf) { return ensureDir(path.join(ytdlp.downloadDir(), 'sections', inf.id)); }

module.exports = { info, expand, pickCaption, captions, chatActivity, chatSpikes, section, cacheDir, sectionsDir };
