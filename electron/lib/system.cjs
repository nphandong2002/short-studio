// Hardware + toolchain detection: GPU, working video encoders, STT engine status.
const os = require('os');
const fs = require('fs');
const path = require('path');
const { paths, run, logger, getSettings } = require('./core.cjs');

let cache = null;

async function detectGpus() {
  try {
    const { out } = await run('powershell.exe', ['-NoProfile', '-Command',
      'Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM | ConvertTo-Json -Compress']);
    let arr = JSON.parse(out.trim() || '[]');
    if (!Array.isArray(arr)) arr = [arr];
    return arr.map((g) => {
      const name = g.Name || 'GPU';
      const vendor = /nvidia/i.test(name) ? 'nvidia' : /amd|radeon/i.test(name) ? 'amd' : /intel/i.test(name) ? 'intel' : 'other';
      return { name, vendor, vramMB: g.AdapterRAM ? Math.round(g.AdapterRAM / 1048576) : 0 };
    });
  } catch { return []; }
}

const ENCODERS = [
  { id: 'h264_nvenc', label: 'NVIDIA NVENC (GPU)', vendor: 'nvidia', args: ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', '23', '-b:v', '0'] },
  { id: 'h264_amf', label: 'AMD AMF (GPU)', vendor: 'amd', args: ['-c:v', 'h264_amf', '-quality', 'balanced', '-rc', 'cqp', '-qp_i', '22', '-qp_p', '24'] },
  { id: 'h264_qsv', label: 'Intel Quick Sync (GPU)', vendor: 'intel', args: ['-c:v', 'h264_qsv', '-preset', 'faster', '-global_quality', '24'] },
  { id: 'libx264', label: 'CPU x264', vendor: 'cpu', args: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21'] },
];

async function testEncoder(enc) {
  try {
    await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=black:s=320x240:d=0.5',
      '-pix_fmt', 'yuv420p', ...enc.args, '-f', 'null', '-']);
    return true;
  } catch { return false; }
}

async function check(force = false) {
  if (cache && !force) return cache;
  const s = getSettings();
  const gpus = await detectGpus();
  const ffmpegOk = fs.existsSync(paths.ffmpeg);
  const working = [];
  if (ffmpegOk) {
    for (const enc of ENCODERS) if (await testEncoder(enc)) working.push(enc.id);
  }
  const whisper = require('./whisper.cjs');
  const stt = whisper.status();
  const nvidia = gpus.find((g) => g.vendor === 'nvidia');
  const bestGpu = nvidia || gpus.find((g) => g.vendor === 'amd') || gpus.find((g) => g.vendor === 'intel') || null;
  cache = {
    cpuThreads: os.cpus().length,
    cpuName: os.cpus()[0]?.model?.trim() || 'CPU',
    ramGB: Math.round(os.totalmem() / 1073741824),
    gpus, bestGpu,
    ffmpegOk,
    encoders: working,
    encoder: pickEncoder(working, s.encoderOverride),
    stt,
    sttLabel: stt.ready ? (stt.gpu && s.gpuStt ? `GPU ${stt.engineKind.toUpperCase()}${bestGpu ? ' (' + bestGpu.name + ')' : ''}` : 'CPU') : 'Chưa cài',
    geminiReady: (s.geminiKeys || []).filter(Boolean).length > 0,
  };
  return cache;
}

function pickEncoder(working, override) {
  if (override && override !== 'auto' && working.includes(override)) return ENCODERS.find((e) => e.id === override);
  for (const id of ['h264_nvenc', 'h264_amf', 'h264_qsv', 'libx264']) if (working.includes(id)) return ENCODERS.find((e) => e.id === id);
  return ENCODERS[3];
}

function encoderById(id) { return ENCODERS.find((e) => e.id === id) || ENCODERS[3]; }

function summaryLine(info) {
  const gpu = info.bestGpu ? info.bestGpu.name : 'Không có card rời';
  return `GPU: ${gpu} | Video: ${info.encoder.label} | Lời thoại STT: ${info.sttLabel} | CPU: ${info.cpuThreads} luồng`;
}

module.exports = { check, ENCODERS, encoderById, summaryLine, get cached() { return cache; } };
