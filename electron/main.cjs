const { app, BrowserWindow, ipcMain, dialog, shell, protocol, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const { getSettings, saveSettings, logger, logBuffer, paths, ensureDir } = require('./lib/core.cjs');
const system = require('./lib/system.cjs');
const whisper = require('./lib/whisper.cjs');
const gemini = require('./lib/gemini.cjs');
const pipeline = require('./lib/pipeline.cjs');
const outputs = require('./lib/outputs.cjs');
const render = require('./lib/render.cjs');
const ytdlp = require('./lib/ytdlp.cjs');

const VIDEO_EXT = /\.(mp4|mkv|mov|avi|webm|m4v|flv|wmv)$/i;
let win;

protocol.registerSchemesAsPrivileged([{ scheme: 'media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } }]);

const MIME = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.svg': 'image/svg+xml' };

function mediaHandler(req) {
  const url = new URL(req.url);
  const file = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!fs.existsSync(file)) return new Response('not found', { status: 404 });
  const size = fs.statSync(file).size;
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const range = req.headers.get('range');
  const { Readable } = require('stream');
  if (range) {
    const m = range.match(/bytes=(\d*)-(\d*)/);
    let start = m[1] ? parseInt(m[1], 10) : 0;
    let end = m[2] ? parseInt(m[2], 10) : size - 1;
    end = Math.min(end, size - 1);
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), {
      status: 206, headers: { 'Content-Type': type, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes' },
    });
  }
  return new Response(Readable.toWeb(fs.createReadStream(file)), { headers: { 'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes' } });
}

function createWindow() {
  nativeTheme.themeSource = 'dark';
  win = new BrowserWindow({
    width: 1600, height: 980, minWidth: 1200, minHeight: 720, backgroundColor: '#0b1220', show: false,
    title: 'Short Studio', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  if (process.env.SS_DEV) win.loadURL('http://localhost:5173');
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  // Dev helper: SS_SHOT=out.png [SS_JS="..."] captures the window then quits (used for automated UI checks).
  if (process.env.SS_SHOT) {
    win.webContents.once('did-finish-load', async () => {
      await new Promise((r) => setTimeout(r, Number(process.env.SS_WAIT || 2500)));
      if (process.env.SS_JS) { const r = await win.webContents.executeJavaScript(process.env.SS_JS).catch((e) => 'JSERR ' + e.message); console.log('SS_JS result:', r); await new Promise((r) => setTimeout(r, Number(process.env.SS_WAIT2 || 1200))); }
      const img = await win.webContents.capturePage();
      fs.writeFileSync(process.env.SS_SHOT, img.toPNG());
      if (!process.env.SS_KEEP) app.quit();
    });
  }
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
}

// Ask the renderer to rasterize the title+logo overlay (same code as the live preview → WYSIWYG).
let reqSeq = 0;
const pendingOverlay = new Map();
ipcMain.on('overlay:result', (_e, { reqId, dataUrl, error }) => {
  const p = pendingOverlay.get(reqId);
  if (!p) return;
  pendingOverlay.delete(reqId);
  if (error || !dataUrl) p.resolve(null);
  else { fs.writeFileSync(p.out, Buffer.from(dataUrl.split(',')[1], 'base64')); p.resolve(p.out); }
});
function overlayProvider(design, title, out) {
  if (!win || win.isDestroyed()) return Promise.resolve(null);
  return new Promise((resolve) => {
    const reqId = ++reqSeq;
    pendingOverlay.set(reqId, { resolve, out });
    win.webContents.send('overlay:request', { reqId, design, title });
    setTimeout(() => { if (pendingOverlay.has(reqId)) { pendingOverlay.delete(reqId); logger.warn('RENDER', 'Hết thời gian vẽ tiêu đề'); resolve(null); } }, 20000);
  });
}
pipeline.setOverlayProvider(overlayProvider);

function listVideosIn(dir, depth = 0) {
  let out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && depth < 2) out = out.concat(listVideosIn(p, depth + 1));
    else if (e.isFile() && VIDEO_EXT.test(e.name)) out.push(p);
  }
  return out;
}

function handle(ch, fn) {
  ipcMain.handle(ch, async (_e, ...args) => {
    try { return { ok: true, data: await fn(...args) }; }
    catch (err) { if (!/^Đã hủy/.test(err.message)) logger.error('LỖI', err.message); return { ok: false, error: err.message }; }
  });
}

function registerIpc() {
  handle('app:init', async () => ({ settings: getSettings(), logs: logBuffer, version: app.getVersion(), job: pipeline.state(), system: system.cached }));
  handle('settings:save', (patch) => saveSettings(patch));
  handle('sys:check', async (force) => { const info = await system.check(force); if (force) logger.ok('HỆ THỐNG', system.summaryLine(info)); return info; });
  handle('dialog:videos', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Video', extensions: ['mp4', 'mkv', 'mov', 'avi', 'webm', 'm4v', 'flv', 'wmv'] }] });
    return r.canceled ? [] : r.filePaths;
  });
  handle('dialog:folderVideos', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
    if (r.canceled) return [];
    const files = listVideosIn(r.filePaths[0]);
    logger.info('ĐẦU VÀO', `Thư mục ${r.filePaths[0]}: ${files.length} video`);
    return files;
  });
  handle('dialog:dir', async (def) => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], defaultPath: def });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('dialog:file', async (kind) => {
    const filters = kind === 'text' ? [{ name: 'cookies.txt', extensions: ['txt'] }] : kind === 'image' ? [{ name: 'Ảnh', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'] }] : [{ name: 'Âm thanh', extensions: ['mp3', 'wav', 'm4a', 'aac', 'ogg'] }];
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('files:filter', (list) => list.filter((f) => VIDEO_EXT.test(f) && fs.existsSync(f)));
  handle('stt:install', async (model) => {
    await system.check();
    await whisper.installModel(model, (kind, got, total) => win.webContents.send('stt:progress', { model, kind, got, total }));
    saveSettings({ sttModel: model });
    return await system.check(true);
  });
  handle('stt:use', async (model) => { saveSettings({ sttModel: model }); return await system.check(true); });
  handle('url:download', async (url, quality) => {
    const files = await ytdlp.fetchUrl(url, { quality, onProgress: (p) => win.webContents.send('url:progress', { url, ...p }) });
    if (!files.length) throw new Error('Không tải được video nào từ link này');
    return files;
  });
  handle('url:cancel', () => ytdlp.cancel());
  handle('url:expand', (url) => require('./lib/remote.cjs').expand(url));
  handle('url:update', () => ytdlp.update());
  handle('url:dir', () => ytdlp.downloadDir());
  handle('gemini:models', (key) => gemini.listModels(key));
  handle('gemini:rewrite', (title) => gemini.rewriteTitle(title));
  handle('job:start', async (opts) => {
    const s = getSettings();
    const outputDir = opts.outputDir || s.outputDir;
    pipeline.start({ ...opts, outputDir }).catch((e) => logger.error('LỖI', e.message));
    return true;
  });
  handle('job:cancel', () => pipeline.cancel());
  const probeCache = new Map();
  const probeOnce = async (file) => {
    const key = file + '|' + fs.statSync(file).mtimeMs;
    if (!probeCache.has(key)) probeCache.set(key, await render.probe(file));
    return probeCache.get(key);
  };
  handle('frame:grab', async (file, t) => {
    const info = await probeOnce(file);
    const at = t == null ? Math.min(info.duration * 0.3, 60) : Math.max(0, Math.min(info.duration - 0.1, t));
    const out = path.join(ensureDir(path.join(paths.cache, 'frames')), require('./lib/core.cjs').hashFile(file) + (t == null ? '' : '_' + at.toFixed(1)) + '.jpg');
    if (!fs.existsSync(out)) await render.grabFrame(file, at, out);
    return { frame: out, info, t: at };
  });
  // Everything the manual editor needs about one local video: chat heat, subtitles, most-replayed.
  handle('source:load', async (file) => {
    const sidecar = require('./lib/sidecar.cjs');
    const info = await probeOnce(file);
    const msgs = await sidecar.chat(file).catch((e) => { logger.warn('CHAT', e.message); return null; });
    const subs = sidecar.subtitles(file);
    const meta = sidecar.meta(file);
    const bucket = Math.max(2, Math.ceil(info.duration / 1500));
    return {
      info,
      chat: msgs?.length ? { count: msgs.length, bucket, buckets: sidecar.chatBuckets(msgs, info.duration, bucket) } : null,
      subs: subs ? { count: subs.words.length, source: subs.source, language: subs.language } : null,
      heatmap: meta?.heatmap || [], chapters: meta?.chapters || [],
    };
  });
  handle('source:chat', async (file, t0, t1, max) => require('./lib/sidecar.cjs').chatRange(await require('./lib/sidecar.cjs').chat(file), t0, t1, max || 40));
  handle('source:subs', async (file, t0, t1) => (require('./lib/sidecar.cjs').subtitles(file)?.words || []).filter((w) => w.e > t0 && w.s < t1));
  handle('outputs:list', () => outputs.list());
  handle('outputs:get', (file) => outputs.getClip(file));
  handle('outputs:reexport', (file, patch) => outputs.reexport(file, patch, overlayProvider));
  handle('outputs:removeClip', (file) => outputs.removeClip(file));
  handle('outputs:removeGroup', (dir) => outputs.removeGroup(dir));
  handle('shell:open', (p) => shell.openPath(p));
  handle('shell:show', (p) => shell.showItemInFolder(p));
  handle('shell:external', (u) => shell.openExternal(u));
  handle('log:save', async (text) => {
    const r = await dialog.showSaveDialog(win, { defaultPath: `short-studio-log-${Date.now()}.txt` });
    if (!r.canceled) fs.writeFileSync(r.filePath, text, 'utf8');
    return !r.canceled;
  });
}

app.whenReady().then(async () => {
  protocol.handle('media', mediaHandler);
  registerIpc();
  createWindow();
  logger.info('HỆ THỐNG', `Khởi động Short Studio (v${app.getVersion()})`);
  try {
    const info = await system.check(true);
    logger.info('HỆ THỐNG', system.summaryLine(info));
    logger.ok('HOÀN TẤT', `Hệ thống sẵn sàng — Render: ${info.encoder.label} | Lời thoại: ${info.sttLabel} | Gemini AI: ${info.geminiReady ? 'Sẵn sàng' : 'Chưa có key'}`);
    win.webContents.send('sys:info', info);
  } catch (e) { logger.error('HỆ THỐNG', e.message); }
});

app.on('window-all-closed', () => { pipeline.cancel(); app.quit(); });
