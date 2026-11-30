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

async function ensure(onProgress) {
  if (fs.existsSync(exePath())) return exePath();
  logger.info('TẢI LINK', 'Cài công cụ tải video yt-dlp (lần đầu)...');
  await download(EXE_URL, exePath(), (g, t) => onProgress && onProgress({ status: 'Cài yt-dlp', pct: t ? (g / t) * 100 : 0 }));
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

// Downloads one link (video or playlist). Returns the list of local files.
async function fetchUrl(url, { quality = '1080', onProgress } = {}) {
  const exe = await ensure(onProgress);
  const dir = downloadDir();
  const ctrl = new AbortController();
  current = ctrl;
  const files = [];
  let item = '';
  const args = [
    '--newline', '--no-mtime', '--no-part', '--windows-filenames', '--no-colors',
    '-f', FORMATS[quality] || FORMATS['1080'], '--merge-output-format', 'mp4',
    '--ffmpeg-location', path.dirname(paths.ffmpeg),
    '--playlist-end', '50',
    '-o', path.join(dir, '%(title).90B [%(id)s].%(ext)s'),
    '--progress-template', 'download:SSPROG %(progress._percent_str)s|%(progress._speed_str)s|%(progress._total_bytes_str)s%(progress._total_bytes_estimate_str)s',
    '--print', 'after_move:SSFILE %(filepath)s',
    url,
  ];
  logger.info('TẢI LINK', `Bắt đầu tải: ${url}`);
  const handle = (text) => {
    for (const ln of text.split(/\r?\n/)) {
      let m;
      if ((m = ln.match(/^SSFILE (.+)$/))) files.push(m[1].trim());
      else if ((m = ln.match(/Downloading item (\d+) of (\d+)/))) item = `${m[1]}/${m[2]}`;
      else if ((m = ln.match(/^SSPROG\s*([\d.]+)%\|([^|]*)\|(.*)$/))) {
        onProgress && onProgress({ status: 'Đang tải' + (item ? ` (${item})` : ''), pct: parseFloat(m[1]), speed: m[2].trim(), size: m[3].replace(/N\/A/g, '').trim() });
      } else if (/\[Merger\]|\[VideoConvertor\]|\[FixupM3u8\]/.test(ln)) onProgress && onProgress({ status: 'Ghép hình + tiếng', pct: 100 });
      else if (/has already been downloaded/.test(ln)) onProgress && onProgress({ status: 'Đã có sẵn', pct: 100 });
    }
  };
  try {
    await run(exe, args, { signal: ctrl.signal, onStdout: handle, onStderr: (t) => { if (/ERROR/.test(t)) logger.warn('TẢI LINK', t.trim().slice(0, 300)); } });
  } catch (e) {
    if (ctrl.signal.aborted) throw new Error('Đã hủy tải');
    const msg = (e.stderr || e.message).split('\n').filter((l) => /ERROR/.test(l)).pop() || e.message;
    // keep what finished in a playlist, otherwise fail
    if (!files.length) throw new Error(msg.replace(/^ERROR:\s*/, '') + ' — thử "Cập nhật yt-dlp" trong Cài đặt nếu link vẫn mở được trên trình duyệt');
    logger.warn('TẢI LINK', msg);
  } finally { current = null; }
  const ok = [...new Set(files)].filter((f) => fs.existsSync(f));
  ok.forEach((f) => logger.ok('TẢI LINK', `Đã tải: ${path.basename(f)} (${(fs.statSync(f).size / 1048576).toFixed(1)} MB)`));
  return ok;
}

function cancel() { if (current) current.abort(); }

module.exports = { fetchUrl, cancel, update, downloadDir, installed: () => fs.existsSync(exePath()) };
