// Files downloaded next to a video (same name stem):
//   "<stem>.<lang>.json3|srt|vtt"  subtitles  → word list
//   "<stem>.live_chat.json"        YouTube live-chat replay (raw, JSON lines) → compact "<stem>.chat.json"
//   "<stem>.info.json"             yt-dlp metadata → compact "<stem>.meta.json" (most-replayed heatmap, chapters)
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { logger } = require('./core.cjs');

const stemOf = (file) => file.replace(/\.[^.\\/]+$/, '');
function siblings(file) {
  const dir = path.dirname(file), stem = path.basename(stemOf(file));
  try { return fs.readdirSync(dir).filter((f) => f.startsWith(stem + '.')).map((f) => ({ name: f.slice(stem.length + 1), full: path.join(dir, f) })); }
  catch { return []; }
}

// ---------- subtitles ----------
function parseJson3(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  const words = [];
  for (const ev of j.events || []) {
    if (!ev.segs) continue;
    const t0 = (ev.tStartMs || 0) / 1000, dur = (ev.dDurationMs || 0) / 1000;
    const segs = ev.segs.filter((s) => s.utf8 && s.utf8.trim());
    if (!segs.length) continue;
    if (segs.length === 1 && segs[0].tOffsetMs == null) {
      const toks = segs[0].utf8.replace(/\n/g, ' ').split(/\s+/).filter(Boolean);
      const d = Math.max(0.15, dur / Math.max(1, toks.length));
      toks.forEach((w, i) => words.push({ w, s: t0 + i * d, e: t0 + (i + 1) * d }));
    } else {
      for (const s of segs) for (const w of s.utf8.trim().split(/\s+/)) words.push({ w, s: t0 + (s.tOffsetMs || 0) / 1000, e: 0 });
    }
  }
  return finishWords(words);
}

const tsec = (s) => { const p = s.replace(',', '.').split(':').map(Number); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]; };
// SRT / VTT: spread each cue's words over its duration. Rolling auto-caption VTT repeats lines → keep only new words.
function parseCues(file) {
  const txt = fs.readFileSync(file, 'utf8').replace(/\r/g, '');
  const words = [];
  let prevTail = [];
  for (const block of txt.split(/\n\n+/)) {
    const m = block.match(/(\d[\d:.,]+)\s*-->\s*(\d[\d:.,]+)/);
    if (!m) continue;
    const s = tsec(m[1]), e = tsec(m[2]);
    const body = block.slice(block.indexOf(m[0]) + m[0].length).split('\n').slice(1).join(' ')
      .replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&gt;/g, '>').replace(/&lt;/g, '<').trim();
    let toks = body.split(/\s+/).filter(Boolean);
    // drop the overlap with the previous cue (rolling captions)
    for (let k = Math.min(prevTail.length, toks.length); k > 0; k--) {
      if (prevTail.slice(-k).join(' ') === toks.slice(0, k).join(' ')) { toks = toks.slice(k); break; }
    }
    if (!toks.length || e <= s) continue;
    prevTail = body.split(/\s+/).filter(Boolean);
    const d = (e - s) / toks.length;
    toks.forEach((w, i) => words.push({ w, s: s + i * d, e: s + (i + 1) * d }));
  }
  return finishWords(words);
}

function finishWords(words) {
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

// Pick the best subtitle file: manual > "-orig" auto > anything.
function subtitleFile(file) {
  const subs = siblings(file).filter((s) => /\.(json3|srt|vtt)$/i.test(s.name) && !/^live_chat\./.test(s.name));
  if (!subs.length) return null;
  const score = (s) => (/-orig\./.test(s.name) ? 1 : 2) + (/\.json3$/i.test(s.name) ? 0.5 : 0);
  return subs.sort((a, b) => score(b) - score(a))[0];
}

const subCache = new Map();
function subtitles(file) {
  const sf = subtitleFile(file);
  if (!sf) return null;
  const key = sf.full + '|' + fs.statSync(sf.full).mtimeMs;
  if (subCache.has(key)) return subCache.get(key);
  let words = [];
  try { words = /\.json3$/i.test(sf.name) ? parseJson3(sf.full) : parseCues(sf.full); }
  catch (e) { logger.warn('PHỤ ĐỀ', `Không đọc được ${path.basename(sf.full)}: ${e.message}`); return null; }
  if (!words.length) return null;
  const res = { language: sf.name.split('.')[0].split('-')[0], words, source: path.basename(sf.full) };
  subCache.set(key, res);
  return res;
}

// ---------- live chat ----------
function runsText(runs) {
  return (runs || []).map((r) => {
    if (r.text != null) return r.text;
    const em = r.emoji;
    if (!em) return '';
    if (em.emojiId && [...em.emojiId].length <= 3) return em.emojiId;
    return em.shortcuts?.[0] || '';
  }).join('').trim();
}

async function convertRawChat(raw, out) {
  const msgs = [];
  const rl = readline.createInterface({ input: fs.createReadStream(raw), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    const rep = j.replayChatItemAction;
    if (!rep) continue;
    const t = Number(rep.videoOffsetTimeMsec ?? j.videoOffsetTimeMsec) / 1000;
    if (!(t >= 0)) continue;
    for (const a of rep.actions || []) {
      const it = a.addChatItemAction?.item;
      if (!it) continue;
      const r = it.liveChatTextMessageRenderer || it.liveChatPaidMessageRenderer || it.liveChatMembershipItemRenderer;
      if (!r) continue;
      let m = runsText(r.message?.runs);
      const paid = r.purchaseAmountText?.simpleText;
      if (paid) m = `[${paid}] ${m}`.trim();
      if (!m && it.liveChatMembershipItemRenderer) m = runsText(r.headerSubtext?.runs) || 'thành viên mới';
      if (!m) continue;
      const msg = { t: +t.toFixed(2), a: (r.authorName?.simpleText || '').replace(/^@/, ''), m };
      if (paid) msg.p = 1;
      msgs.push(msg);
    }
  }
  msgs.sort((x, y) => x.t - y.t);
  fs.writeFileSync(out, JSON.stringify(msgs));
  return msgs;
}

const chatCache = new Map();
// Messages sorted by time ({t, a, m}). Converts the raw yt-dlp file on first use.
async function chat(file) {
  const stem = stemOf(file);
  const compact = stem + '.chat.json';
  const raw = siblings(file).find((s) => s.name === 'live_chat.json');
  if (chatCache.has(compact)) return chatCache.get(compact);
  let msgs = null;
  if (fs.existsSync(compact)) { try { msgs = JSON.parse(fs.readFileSync(compact, 'utf8')); } catch {} }
  if (!msgs && raw) {
    logger.info('CHAT', `Đang đọc chat replay ${path.basename(raw.full)}...`);
    msgs = await convertRawChat(raw.full, compact);
    logger.ok('CHAT', `${msgs.length} tin nhắn chat`);
    try { fs.unlinkSync(raw.full); } catch {}
  }
  if (msgs) chatCache.set(compact, msgs);
  return msgs;
}

function chatBuckets(msgs, duration, size) {
  const n = Math.max(1, Math.ceil((duration || (msgs.length ? msgs[msgs.length - 1].t : 60)) / size));
  const b = new Array(n).fill(0);
  for (const x of msgs) { const k = Math.floor(x.t / size); if (k >= 0 && k < n) b[k]++; }
  return b;
}

// Binary search: first message with t >= v.
function lowerBound(msgs, v) {
  let lo = 0, hi = msgs.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (msgs[mid].t < v) lo = mid + 1; else hi = mid; }
  return lo;
}
function chatRange(msgs, t0, t1, max = 500) {
  if (!msgs) return [];
  const a = lowerBound(msgs, t0), b = lowerBound(msgs, t1);
  return msgs.slice(Math.max(a, b - max), b);
}

// Messages of the given source segments, on the output timeline. Messages shortly before the clip
// start show up at t=0 so the chat box isn't empty when the clip opens.
function mapChat(msgs, segments, lead = 20) {
  if (!msgs?.length) return [];
  const out = [];
  let off = 0;
  segments.forEach((g, i) => {
    const from = i === 0 ? g.start - lead : g.start;
    for (const x of chatRange(msgs, from, g.end, 4000)) out.push({ t: +(Math.max(0, x.t - g.start) + off).toFixed(2), a: x.a, m: x.m, ...(x.p ? { p: 1 } : {}) });
    off += g.end - g.start;
  });
  return out;
}

// ---------- metadata (heatmap) ----------
function meta(file) {
  const stem = stemOf(file);
  const compact = stem + '.meta.json';
  if (fs.existsSync(compact)) { try { return JSON.parse(fs.readFileSync(compact, 'utf8')); } catch {} }
  const info = siblings(file).find((s) => s.name === 'info.json');
  if (!info) return null;
  try {
    const j = JSON.parse(fs.readFileSync(info.full, 'utf8'));
    const m = {
      id: j.id, title: j.title, url: j.webpage_url, duration: j.duration,
      heatmap: (j.heatmap || []).map((h) => ({ s: h.start_time, e: h.end_time, v: h.value })),
      chapters: (j.chapters || []).map((c) => ({ s: c.start_time, e: c.end_time, title: c.title })),
    };
    fs.writeFileSync(compact, JSON.stringify(m));
    fs.unlinkSync(info.full);
    return m;
  } catch { return null; }
}

module.exports = { subtitles, chat, chatBuckets, chatRange, mapChat, meta, parseJson3 };
