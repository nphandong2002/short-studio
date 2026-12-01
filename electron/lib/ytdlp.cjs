// Download videos from YouTube / TikTok / Facebook... links with yt-dlp (auto-installed).
const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { paths, run, logger, getSettings, ensureDir } = require('./core.cjs');
const { download } = require('./download.cjs');

const EXE_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe';
const exePath = () => path.join(paths.engines, 'yt-dlp.exe');

function downloadDir() {
  const s = getSettings();
  return ensureDir(s.downloadDir || path.join(app.getPath('videos'), 'Short Studio Downloads'));
}

async function ensure(onProgress, signal) {
  if (fs.existsSync(exePath())) return exePath();
  logger.info('TẢI LINK', 'Cài công cụ tải video yt-dlp (lần đầu)...');
  await download(EXE_URL, exePath(), (g, t) => onProgress && onProgress({ status: 'Cài yt-dlp', pct: t ? (g / t) * 100 : 0 }), signal);
  logger.ok('TẢI LINK', 'Đã cài yt-dlp');
  return exePath();
}

async function update() {
  const exe = await ensure();
  const { out } = await run(exe, ['-U']);
  const line = out.trim().split('\n').pop();
  logger.ok('TẢI LINK', 'yt-dlp: ' + line);
  return line;
}

const FORMATS = {
  '720': 'bv*[height<=720][ext=mp4]+ba[ext=m4a]/bv*[height<=720]+ba/b[height<=720]/b',
  '1080': 'bv*[height<=1080][ext=mp4]+ba[ext=m4a]/bv*[height<=1080]+ba/b[height<=1080]/b',
  best: 'bv*+ba/b',
};

let current = null;

// Optional cookies (Settings) — needed when YouTube asks "Sign in to confirm you're not a bot" or for age-restricted videos.
function cookieArgs() {
  const s = getSettings();
  if (s.ytCookiesFile && fs.existsSync(s.ytCookiesFile)) return ['--cookies', s.ytCookiesFile];
  if (s.ytCookies) return ['--cookies-from-browser', s.ytCookies];
  return [];
}

function friendly(stderr, fallback) {
  const line = String(stderr || '').split('\n').filter((l) => /ERROR/.test(l)).pop() || String(fallback || '');
  if (/confirm you.re not a bot|Sign in to confirm/i.test(line)) return 'YouTube đang yêu cầu xác minh chống bot — vào Cài đặt → Tải video từ link → chọn "Lấy cookie từ trình duyệt" (trình duyệt đã đăng nhập YouTube), hoặc đợi ít phút rồi thử lại';
  if (/could not copy .*cookie|failed to decrypt|cookies? database/i.test(line)) return 'Không đọc được cookie trình duyệt — đóng hẳn trình duyệt rồi thử lại, hoặc dùng Firefox / file cookies.txt';
  if (/Private video|members-only|Join this channel/i.test(line)) return 'Video riêng tư / chỉ dành cho hội viên — cần cookie của tài khoản có quyền xem';
  if (/Video unavailable|is not available/i.test(line)) return 'Video không khả dụng (đã xóa, bị chặn vùng hoặc sai link)';
  return line.replace(/^.*?ERROR:\s*(\[[^\]]+\]\s*)?/, '') + ' — thử "Cập nhật yt-dlp" trong Cài đặt nếu link vẫn mở được trên trình duyệt';
}

// Run yt-dlp with the cookie settings; errors come back in plain Vietnamese.
async function ytRun(args, opts = {}) {
  const exe = await ensure(null, opts.signal);
  try { return await run(exe, [...cookieArgs(), ...args], opts); }
  catch (e) {
    if (opts.signal?.aborted) throw e;
    const err = new Error(friendly(e.stderr, e.message));
    err.stderr = e.stderr;
    throw err;
  }
}

// Downloads one link (video or playlist). Returns the list of local files.
async function fetchUrl(url, { quality = '1080', onProgress } = {}) {
  const ctrl = new AbortController();
  current = ctrl;
  const files = [];
  const ids = new Set();
  let exe;
  try { exe = await ensure(onProgress, ctrl.signal); }
  catch (e) { current = null; throw ctrl.signal.aborted ? new Error('Đã hủy tải') : e; }
  if (ctrl.signal.aborted) { current = null; throw new Error('Đã hủy tải'); }
  const dir = downloadDir();
  let item = '';
  const args = [
    '--newline', '--progress', '--no-mtime', '--no-part', '--windows-filenames', '--no-colors',
    '-f', FORMATS[quality] || FORMATS['1080'], '--merge-output-format', 'mp4',
    '--ffmpeg-location', path.dirname(paths.ffmpeg),
    '--playlist-end', '50',
    '-o', path.join(dir, '%(title).90B [%(id)s].%(ext)s'),
    '--progress-template', 'download:SSPROG %(progress._percent_str)s|%(progress._speed_str)s|%(progress._total_bytes_str)s%(progress._total_bytes_estimate_str)s',
    '--print', 'before_dl:SSID %(id)s',
    '--print', 'after_move:SSFILE %(filepath)s',
    ...cookieArgs(), url,
  ];
  logger.info('TẢI LINK', `Bắt đầu tải: ${url}`);
  const handle = (text) => {
    for (const ln of text.split(/\r?\n/)) {
      let m;
      if ((m = ln.match(/^SSFILE (.+)$/))) files.push(m[1].trim());
      else if ((m = ln.match(/^SSID (.+)$/))) ids.add(m[1].trim());
      else if ((m = ln.match(/Downloading item (\d+) of (\d+)/))) item = `${m[1]}/${m[2]}`;
      else if ((m = ln.match(/^SSPROG\s*([\d.]+)%\|([^|]*)\|(.*)$/))) {
        onProgress && onProgress({ status: 'Đang tải' + (item ? ` (${item})` : ''), pct: parseFloat(m[1]), speed: m[2].trim(), size: m[3].replace(/N\/A/g, '').trim() });
      } else if (/\[Merger\]|\[VideoConvertor\]|\[FixupM3u8\]/.test(ln)) onProgress && onProgress({ status: 'Ghép hình + tiếng', pct: 100 });
      else if (/has already been downloaded/.test(ln)) onProgress && onProgress({ status: 'Đã có sẵn', pct: 100 });
    }
  };
  try {
    await run(exe, args, { signal: ctrl.signal, onStdout: handle, onStderr: (t) => { handle(t); if (/ERROR/.test(t)) logger.warn('TẢI LINK', t.trim().slice(0, 300)); } });
  } catch (e) {
    if (ctrl.signal.aborted) {
      setTimeout(() => removePartials(dir, ids), 800); // wait for taskkill to release file handles
      logger.warn('TẢI LINK', 'Đã dừng tải: ' + url);
      current = null;
      throw new Error('Đã hủy tải');
    }
    const msg = friendly(e.stderr, e.message);
    // keep what finished in a playlist, otherwise fail
    if (!files.length) { current = null; throw new Error(msg); }
    logger.warn('TẢI LINK', msg);
  }
  const ok = [...new Set(files)].filter((f) => fs.existsSync(f));
  ok.forEach((f) => logger.ok('TẢI LINK', `Đã tải: ${path.basename(f)} (${(fs.statSync(f).size / 1048576).toFixed(1)} MB)`));
  try {
    for (const [i, f] of ok.entries()) {
      if (ctrl.signal.aborted) break;
      const id = (path.basename(f).match(/\[([^\]]+)\]\.[^.]+$/) || [])[1];
      const link = ok.length === 1 ? url : id && /youtu/i.test(url) ? `https://www.youtube.com/watch?v=${id}` : null;
      if (link) await fetchExtras(f, link, ctrl.signal, (p) => onProgress && onProgress({ ...p, status: p.status + (ok.length > 1 ? ` (${i + 1}/${ok.length})` : '') }));
    }
  } finally { current = null; }
  if (ctrl.signal.aborted) logger.warn('TẢI LINK', 'Đã dừng tải phụ đề / chat — video vẫn được giữ');
  return ok;
}

// Subtitles (original language) + live-chat replay + heatmap saved next to the video.
// Failures here never fail the download.
async function fetchExtras(file, url, signal, onProgress) {
  const s = getSettings();
  const remote = require('./remote.cjs');
  const sidecar = require('./sidecar.cjs');
  const stem = file.replace(/\.[^.\\/]+$/, '');
  const base = path.basename(stem);
  let inf;
  try {
    onProgress({ status: 'Đọc thông tin phụ đề / chat', pct: 100 });
    inf = await remote.info(url, signal);
    fs.writeFileSync(stem + '.meta.json', JSON.stringify({ id: inf.id, title: inf.title, url: inf.url, duration: inf.duration, heatmap: inf.heatmap, chapters: inf.chapters }));
  } catch (e) { if (signal.aborted) return; logger.warn('TẢI LINK', 'Không đọc được thông tin phụ đề: ' + e.message); return; }
  if (s.dlSubs !== false) {
    const pick = remote.pickCaption(inf);
    if (!pick) logger.info('TẢI LINK', `${base}: video không có phụ đề`);
    else {
      try {
        onProgress({ status: 'Tải phụ đề', pct: 100 });
        await ytRun(['--no-colors', '--no-warnings', '--no-playlist', '--skip-download', pick.auto ? '--write-auto-subs' : '--write-subs', '--sub-langs', pick.key,
          '--sub-format', 'json3', '-o', stem + '.%(ext)s', inf.url], { signal });
        const n = sidecar.subtitles(file)?.words.length || 0;
        logger.ok('TẢI LINK', `Phụ đề ${pick.auto ? 'tự động' : 'chính thức'} "${pick.key}": ${n} từ`);
      } catch (e) { if (signal.aborted) return; logger.warn('TẢI LINK', 'Không tải được phụ đề: ' + e.message); }
    }
  }
  if (s.dlChat !== false && inf.hasChat) {
    try {
      onProgress({ status: 'Tải chat replay', pct: 0 });
      let n = 0;
      await ytRun(['--no-colors', '--no-warnings', '--no-playlist', '--newline', '--skip-download', '--write-subs', '--sub-langs', 'live_chat', '-o', stem + '.%(ext)s', inf.url], {
        signal, onStdout: (t) => { const m = t.match(/frag(?:ment)? (\d+)/gi); if (m) { n = parseInt(m[m.length - 1].replace(/\D/g, ''), 10); onProgress({ status: `Tải chat replay · ${n} đoạn`, pct: 0 }); } },
      });
      onProgress({ status: 'Đọc chat replay', pct: 100 });
      const msgs = await sidecar.chat(file);
      logger.ok('TẢI LINK', `Chat replay: ${msgs?.length || 0} tin nhắn`);
    } catch (e) { if (signal.aborted) return; logger.warn('TẢI LINK', 'Không tải được chat replay: ' + e.message); }
  }
}

// Delete leftover fragments (video/audio streams not yet merged) of cancelled downloads.
function removePartials(dir, ids) {
  if (!ids.size) return;
  for (const name of fs.readdirSync(dir)) {
    if (![...ids].some((id) => name.includes('[' + id + ']'))) continue;
    if (!/\.f\d+[^.]*\.\w+$|\.part$|\.ytdl$|\.temp\.\w+$/i.test(name)) continue;
    try { fs.unlinkSync(path.join(dir, name)); } catch {}
  }
}

function cancel() { if (current) current.abort(); }

module.exports = { ytRun, fetchUrl, cancel, update, downloadDir, ensure, FORMATS, installed: () => fs.existsSync(exePath()) };
