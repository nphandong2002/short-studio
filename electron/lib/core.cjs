// Shared core: settings store, logger, process helpers, paths.
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const crypto = require('crypto');

const isPackaged = app.isPackaged;

function unpacked(p) {
  // binaries inside asar must be read from app.asar.unpacked
  return p.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
}

const paths = {
  get userData() { return app.getPath('userData'); },
  get cache() { return ensureDir(path.join(app.getPath('userData'), 'cache')); },
  get models() { return ensureDir(path.join(app.getPath('userData'), 'models')); },
  get engines() { return ensureDir(path.join(app.getPath('userData'), 'engines')); },
  get tmp() { return ensureDir(path.join(app.getPath('temp'), 'short-studio')); },
  get ffmpeg() { return unpacked(require('ffmpeg-static')); },
  get ffprobe() { return unpacked(require('ffprobe-static').path); },
};

function ensureDir(d) { fs.mkdirSync(d, { recursive: true }); return d; }

// ---------------- settings ----------------
const DEFAULTS = {
  licenseKey: '',
  perfMode: 'balanced', // light | balanced | power
  gpuStt: true,
  sttModel: 'base',
  whisperCustomPath: '',
  geminiKeys: [],
  geminiModel: 'gemini-2.5-flash',
  outputDir: '',
  cut: { mode: 'viral', length: 'auto', count: 'auto', titleLang: 'source', threads: 2 },
  design: null,
  userTemplates: [],
  encoderOverride: 'auto',
};

let settings = null;
function settingsFile() { return path.join(paths.userData, 'settings.json'); }
function getSettings() {
  if (!settings) {
    try { settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) }; }
    catch { settings = { ...DEFAULTS }; }
    if (!settings.outputDir) settings.outputDir = path.join(app.getPath('videos'), 'Short Studio');
  }
  return settings;
}
function saveSettings(patch) {
  settings = { ...getSettings(), ...patch };
  fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  return settings;
}

// ---------------- logger ----------------
const logBuffer = [];
function log(level, tag, msg) {
  const d = new Date();
  const entry = { t: d.toTimeString().slice(0, 8), level, tag, msg: String(msg) };
  logBuffer.push(entry);
  if (logBuffer.length > 3000) logBuffer.shift();
  broadcast('log', entry);
  if (!isPackaged) console.log(`[${entry.t}] ${level} ${tag}: ${entry.msg}`);
}
const logger = {
  info: (tag, m) => log('info', tag, m),
  ok: (tag, m) => log('ok', tag, m),
  warn: (tag, m) => log('warn', tag, m),
  error: (tag, m) => log('error', tag, m),
};

function broadcast(channel, payload) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(channel, payload);
  }
}

// ---------------- process runner ----------------
const running = new Set();
function run(cmd, args, { onStderr, onStdout, cwd, signal } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, windowsHide: true });
    running.add(p);
    let out = '', err = '';
    p.stdout.on('data', (d) => { const s = d.toString(); out += s; onStdout && onStdout(s); });
    p.stderr.on('data', (d) => { const s = d.toString(); err += s; if (err.length > 200000) err = err.slice(-100000); onStderr && onStderr(s); });
    const onAbort = () => killTree(p);
    if (signal) { if (signal.aborted) onAbort(); signal.addEventListener('abort', onAbort, { once: true }); }
    p.on('error', (e) => { running.delete(p); reject(e); });
    p.on('close', (code) => {
      running.delete(p);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (signal && signal.aborted) return reject(new Error('Đã hủy'));
      if (code === 0) resolve({ out, err });
      else { const e = new Error(`${path.basename(cmd)} lỗi (code ${code}): ${err.split('\n').filter(Boolean).slice(-4).join(' | ')}`); e.stderr = err; reject(e); }
    });
  });
}
// Kill a process and everything it spawned (e.g. yt-dlp → ffmpeg); p.kill() alone leaves children holding the pipes.
function killTree(p) {
  if (!p || p.exitCode != null) return;
  if (process.platform === 'win32' && p.pid) {
    try { spawn('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true }); return; } catch {}
  }
  try { p.kill(); } catch {}
}
function killAll() { for (const p of running) killTree(p); }

// simple semaphore
function semaphore(n) {
  let active = 0; const q = [];
  const next = () => { if (active < n && q.length) { active++; const { fn, res, rej } = q.shift(); fn().then(res, rej).finally(() => { active--; next(); }); } };
  const s = (fn) => new Promise((res, rej) => { q.push({ fn, res, rej }); next(); });
  s.setLimit = (m) => { n = m; next(); };
  return s;
}

function hashFile(file) {
  const st = fs.statSync(file);
  return crypto.createHash('md5').update(file + '|' + st.size + '|' + st.mtimeMs).digest('hex').slice(0, 16);
}

function safeName(s, max = 60) {
  return String(s || 'clip').normalize('NFC').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || 'clip';
}

module.exports = { paths, ensureDir, getSettings, saveSettings, logger, logBuffer, broadcast, run, killAll, semaphore, hashFile, safeName };
