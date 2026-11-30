// Speech-to-text with whisper.cpp (word timestamps). Downloads models + engine on demand.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { paths, run, logger, getSettings, ensureDir } = require('./core.cjs');
const { download } = require('./download.cjs');

const MODELS = {
  base: { file: 'ggml-base-q5_1.bin', label: 'Whisper Base', sizeMB: 57 },
  small: { file: 'ggml-small-q5_1.bin', label: 'Whisper Small', sizeMB: 181 },
  large: { file: 'ggml-large-v3-turbo-q5_0.bin', label: 'Whisper Large-v3 Turbo', sizeMB: 547 },
};
const MODEL_URL = (f) => `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${f}`;

function findExe(dir) {
  if (!fs.existsSync(dir)) return null;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { const r = findExe(p); if (r) return r; }
    else if (/^whisper-cli\.exe$/i.test(e.name)) return p;
  }
  return null;
}

function engines() {
  const s = getSettings();
  return {
    custom: s.whisperCustomPath && fs.existsSync(s.whisperCustomPath) ? s.whisperCustomPath : null,
    cuda: findExe(path.join(paths.engines, 'cuda')),
    cpu: findExe(path.join(paths.engines, 'cpu')),
  };
}

function modelPath(id) { return path.join(paths.models, MODELS[id].file); }

function status() {
  const s = getSettings();
  const models = {};
  for (const id of Object.keys(MODELS)) models[id] = fs.existsSync(modelPath(id));
  const eng = engines();
  const sys = require('./system.cjs').cached;
  const hasNvidia = !!sys?.gpus?.some((g) => g.vendor === 'nvidia');
  let engineKind = null;
  if (eng.custom) engineKind = 'custom';
  else if (eng.cuda && hasNvidia && s.gpuStt) engineKind = 'cuda';
  else if (eng.cpu) engineKind = 'cpu';
  const active = models[s.sttModel] ? s.sttModel : Object.keys(models).find((k) => models[k]) || null;
  return { models, active, engines: { custom: !!eng.custom, cuda: !!eng.cuda, cpu: !!eng.cpu }, engineKind, gpu: engineKind === 'cuda' || engineKind === 'custom', ready: !!(active && engineKind) };
}

async function latestAssets() {
  const res = await fetch('https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=6', { headers: { 'User-Agent': 'ShortStudio/1.0' } });
  if (!res.ok) throw new Error('Không lấy được danh sách bản phát hành whisper.cpp');
  const rels = await res.json();
  return rels.flatMap((r) => r.assets || []);
}

async function extractZip(zip, dest) {
  ensureDir(dest);
  await run('powershell.exe', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zip.replace(/'/g, "''")}' -DestinationPath '${dest.replace(/'/g, "''")}' -Force`]);
}

async function installEngine(kind, onProgress) {
  const assets = await latestAssets();
  const re = kind === 'cuda' ? /^whisper-bin-win-cuda-12[\d.]*-x64\.zip$/ : /^whisper-bin-x64\.zip$/;
  const asset = assets.find((a) => re.test(a.name));
  if (!asset) throw new Error('Không tìm thấy gói whisper.cpp phù hợp (' + kind + ')');
  logger.info('STT', `Tải lõi nhận diện ${kind.toUpperCase()}: ${asset.name} (${(asset.size / 1048576).toFixed(0)} MB)`);
  const zip = path.join(paths.engines, asset.name);
  await download(asset.browser_download_url, zip, (g, t) => onProgress && onProgress('engine', g, t));
  await extractZip(zip, path.join(paths.engines, kind));
  fs.unlinkSync(zip);
  if (!findExe(path.join(paths.engines, kind))) throw new Error('Giải nén xong nhưng không thấy whisper-cli.exe');
  logger.ok('STT', `Đã cài lõi ${kind.toUpperCase()}`);
}

async function installModel(id, onProgress) {
  const m = MODELS[id];
  if (!m) throw new Error('Model không hợp lệ');
  const sys = require('./system.cjs').cached;
  const hasNvidia = !!sys?.gpus?.some((g) => g.vendor === 'nvidia');
  const eng = engines();
  if (!eng.cpu) await installEngine('cpu', onProgress);
  if (hasNvidia && getSettings().gpuStt && !eng.cuda) {
    try { await installEngine('cuda', onProgress); } catch (e) { logger.warn('STT', 'Không cài được lõi CUDA, dùng CPU: ' + e.message); }
  }
  if (!fs.existsSync(modelPath(id))) {
    logger.info('STT', `Tải model ${m.label} (~${m.sizeMB} MB)...`);
    await download(MODEL_URL(m.file), modelPath(id), (g, t) => onProgress && onProgress('model', g, t));
  }
  logger.ok('STT', `${m.label} sẵn sàng`);
}

function threadsFor(mode) {
  const n = os.cpus().length;
  if (mode === 'light') return Math.max(2, Math.floor(n / 4));
  if (mode === 'power') return Math.min(16, Math.max(4, n - 2));
  return Math.min(8, Math.max(2, Math.floor(n / 2)));
}

async function runWhisper(exe, wav, lang, outBase, useGpu, onProgress, signal) {
  const s = getSettings();
  const st = status();
  const args = ['-m', modelPath(st.active), '-f', wav, '-l', lang || 'auto', '-ml', '1', '-sow', '-oj', '-of', outBase,
    '-t', String(threadsFor(s.perfMode)), '-pp'];
  if (!useGpu) args.push('-ng');
  await run(exe, args, {
    cwd: path.dirname(exe), signal,
    onStderr: (t) => { const m = t.match(/progress\s*=\s*(\d+)%/g); if (m && onProgress) onProgress(parseInt(m[m.length - 1].replace(/\D/g, ''), 10)); },
  });
  const json = JSON.parse(fs.readFileSync(outBase + '.json', 'utf8'));
  const words = [];
  for (const seg of json.transcription || []) {
    const w = (seg.text || '').trim();
    if (!w || /^\[.*\]$/.test(w)) continue;
    const s0 = seg.offsets.from / 1000, e0 = seg.offsets.to / 1000;
    // punctuation-only token: glue to previous word
    if (/^[.,!?;:…"'”)»\-]+$/.test(w) && words.length) { words[words.length - 1].w += w; continue; }
    words.push({ w, s: s0, e: Math.max(e0, s0 + 0.05) });
  }
  return { language: json.result?.language || lang || 'auto', words };
}

async function transcribe(wav, { lang, onProgress, signal } = {}) {
  const st = status();
  if (!st.active) throw new Error('Chưa tải model nhận diện lời thoại (vào Cài đặt → Tải & Dùng)');
  const eng = engines();
  const outBase = wav.replace(/\.wav$/i, '');
  const order = [];
  if (st.engineKind === 'custom') order.push([eng.custom, true]);
  if (st.engineKind === 'cuda') order.push([eng.cuda, true]);
  if (eng.cpu) order.push([eng.cpu, false]);
  if (!order.length) throw new Error('Chưa cài lõi whisper.cpp');
  let lastErr;
  for (const [exe, gpu] of order) {
    try {
      return await runWhisper(exe, wav, lang, outBase, gpu, onProgress, signal);
    } catch (e) {
      if (signal?.aborted) throw e;
      lastErr = e;
      logger.warn('STT', `${gpu ? 'GPU' : 'CPU'} lỗi, thử phương án khác: ${e.message}`);
    }
  }
  throw lastErr;
}

module.exports = { MODELS, status, installModel, transcribe };
