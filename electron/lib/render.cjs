// FFmpeg rendering: 9:16 layout, overlay (title+logo PNG), animated ASS subtitles, audio mix.
const fs = require('fs');
const path = require('path');
const { paths, run, logger, getSettings, ensureDir } = require('./core.cjs');
const system = require('./system.cjs');
const ass = require('./ass.cjs');

async function probe(file) {
  const { out } = await run(paths.ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
  const j = JSON.parse(out);
  const v = (j.streams || []).find((s) => s.codec_type === 'video');
  const a = (j.streams || []).find((s) => s.codec_type === 'audio');
  let fps = 30;
  if (v?.avg_frame_rate) { const [n, d] = v.avg_frame_rate.split('/').map(Number); if (n && d) fps = n / d; }
  return { duration: Number(j.format?.duration) || 0, width: v?.width || 1920, height: v?.height || 1080, fps, hasAudio: !!a, size: Number(j.format?.size) || 0 };
}

async function extractAudio(src, out, { mp3 = false, signal, duration, onProgress, ss, t } = {}) {
  const args = ['-hide_banner', '-loglevel', 'error', '-progress', 'pipe:2', '-y'];
  if (ss != null) args.push('-ss', Number(ss).toFixed(3));
  args.push('-i', src);
  if (t != null) { args.push('-t', Number(t).toFixed(3)); duration = duration || t; }
  args.push('-vn', '-ac', '1', '-ar', '16000');
  if (mp3) args.push('-c:a', 'libmp3lame', '-b:a', '24k'); else args.push('-c:a', 'pcm_s16le');
  args.push(out);
  await run(paths.ffmpeg, args, {
    signal,
    onStderr: (t) => {
      const m = duration && onProgress && t.match(/time=(\d+):(\d+):(\d+\.\d+)/);
      if (m) onProgress(Math.min(99, ((+m[1] * 3600 + +m[2] * 60 + +m[3]) / duration) * 100));
    },
  });
  return out;
}

async function grabFrame(src, t, out) {
  await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(Math.max(0, t)), '-i', src, '-frames:v', '1', '-vf', 'scale=960:-2', '-q:v', '3', out]);
  return out;
}

function even(n) { return Math.max(2, Math.round(n / 2) * 2); }

// Words (source timeline) → output timeline for given segments.
function mapWords(words, segments) {
  const out = [];
  let offset = 0;
  for (const seg of segments) {
    for (const w of words) {
      if (w.s >= seg.start - 0.05 && w.e <= seg.end + 0.15) {
        out.push({ w: w.w, s: Math.max(0, w.s - seg.start) + offset, e: Math.min(seg.end, w.e) - seg.start + offset });
      }
    }
    offset += seg.end - seg.start;
  }
  return out;
}

// Camera box for the "game" layout (1080x1920 units). Shared shape with the preview (src/lib/design.js camGeometry).
function camGeometry(L, info) {
  const r = { x: 0.7, y: 0.05, w: 0.28, h: 0.3, ...(L.cam || {}) };
  const ar = L.camAr || ((r.h * (info?.height || 1080)) / (r.w * (info?.width || 1920)));
  if ((L.camLayout || 'split') === 'split') {
    const camH = even(1920 * (L.camSplit ?? 40) / 100);
    return { region: r, split: true, camH, gameH: 1920 - camH, camBottom: L.camPos === 'bottom' };
  }
  const circle = L.camShape === 'circle';
  const w = even(1080 * (L.pipW ?? 38) / 100);
  const h = circle ? w : even(w * ar);
  const x = Math.round(1080 * (L.pipX ?? 75) / 100 - w / 2), y = Math.round(1920 * (L.pipY ?? 15) / 100 - h / 2);
  return { region: r, split: false, circle, w, h, x, y };
}

function buildFilter(spec, info, inputs) {
  const d = spec.design;
  const L = d.layout || {};
  const n = spec.segments.length;
  const parts = [];
  const hasA = info.hasAudio;
  // 1. concat segments
  for (let i = 0; i < n; i++) {
    parts.push(`[${i}:v]setpts=PTS-STARTPTS,fps=30,format=yuv420p[sv${i}]`);
    if (hasA) parts.push(`[${i}:a]asetpts=PTS-STARTPTS,aresample=48000[sa${i}]`);
  }
  if (n > 1) {
    parts.push(Array.from({ length: n }, (_, i) => `[sv${i}]` + (hasA ? `[sa${i}]` : '')).join('') + `concat=n=${n}:v=1:a=${hasA ? 1 : 0}[vc]` + (hasA ? '[ac]' : ''));
  } else {
    parts.push(`[sv0]null[vc]`);
    if (hasA) parts.push(`[sa0]anull[ac]`);
  }
  // 2. zoom (crop center) — full / game modes handle zoom themselves
  const mode = L.mode || 'blur';
  const zoom = Math.max(1, (L.zoom || 100) / 100);
  let src = 'vc';
  if (zoom > 1.001 && mode !== 'full' && mode !== 'game') { parts.push(`[vc]crop=iw/${zoom.toFixed(3)}:ih/${zoom.toFixed(3)}[vz]`); src = 'vz'; }
  // 3. layout
  const fw = even(1080 * (L.videoScale || 100) / 100);
  const Y = Math.round(1920 * (L.videoY ?? 50) / 100);
  const cx = ((L.cropX ?? 50) / 100).toFixed(3), cy = ((L.cropY ?? 50) / 100).toFixed(3);
  if (mode === 'full') {
    // cover 9:16 scaled by zoom, then pan (same math as the preview: object-position + scale around it)
    parts.push(`[${src}]scale=${even(1080 * zoom)}:${even(1920 * zoom)}:force_original_aspect_ratio=increase,crop=1080:1920:(iw-1080)*${cx}:(ih-1920)*${cy}[v0]`);
  } else if (mode === 'game') {
    const g = camGeometry(L, info);
    const r = g.region;
    parts.push(`[${src}]split=2[gs][cs]`);
    parts.push(`[cs]crop=iw*${r.w.toFixed(4)}:ih*${r.h.toFixed(4)}:iw*${r.x.toFixed(4)}:ih*${r.y.toFixed(4)}[camraw]`);
    if (g.split) {
      parts.push(`[camraw]scale=1080:${g.camH}:force_original_aspect_ratio=increase,crop=1080:${g.camH}[cam]`);
      parts.push(`[gs]scale=1080:${g.gameH}:force_original_aspect_ratio=increase,crop=1080:${g.gameH}:(iw-1080)*${cx}:(ih-${g.gameH})/2[game]`);
      parts.push(g.camBottom ? `[game][cam]vstack=inputs=2[v0]` : `[cam][game]vstack=inputs=2[v0]`);
    } else {
      parts.push(`[gs]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920:(iw-1080)*${cx}:(ih-1920)/2[game]`);
      parts.push(`[camraw]scale=${g.w}:${g.h}:force_original_aspect_ratio=increase,crop=${g.w}:${g.h}` +
        (g.circle ? `,format=yuva420p,geq=lum='p(X,Y)':cb='p(X,Y)':cr='p(X,Y)':a='if(lte(hypot(X-W/2,Y-H/2),W/2-1),255,0)'` : '') + `[cam]`);
      parts.push(`[game][cam]overlay=${g.x}:${g.y}:format=auto[v0]`);
    }
  } else if (mode === 'black') {
    const bg = (L.bgColor || '#000000').replace('#', '0x');
    parts.push(`[${src}]scale=${fw}:-2[fg]`);
    parts.push(`color=c=${bg}:s=1080x1920:r=30[bgc]`);
    parts.push(`[bgc][fg]overlay=(W-w)/2:max(0\\,min(H-h\\,${Y}-h/2)):shortest=1[v0]`);
  } else {
    const blur = L.blur ?? 20, dim = (L.dim ?? 35) / 100;
    parts.push(`[${src}]split=2[vb][vf]`);
    parts.push(`[vb]scale=270:480:force_original_aspect_ratio=increase,crop=270:480,gblur=sigma=${Math.max(1, blur / 2)},eq=brightness=${(-dim * 0.5).toFixed(3)},scale=1080:1920[bg]`);
    parts.push(`[vf]scale=${fw}:-2[fg]`);
    parts.push(`[bg][fg]overlay=(W-w)/2:${Y}-h/2[v0]`);
  }
  // 4. overlay PNG (title + logo)
  let v = 'v0';
  if (inputs.overlay != null) { parts.push(`[v0][${inputs.overlay}:v]overlay=0:0:format=auto[v1]`); v = 'v1'; }
  // 5. live chat, then subtitles on top
  if (inputs.chat) { parts.push(`[${v}]ass=chat.ass[vch]`); v = 'vch'; }
  if (inputs.subs) { parts.push(`[${v}]ass=subs.ass[v2]`); v = 'v2'; }
  parts.push(`[${v}]format=yuv420p[vout]`);
  // 6. audio
  const A = d.audio || {};
  const dur = spec.duration;
  const vol = (A.volume ?? 100) / 100;
  const fadeIn = A.fadeIn ? `,afade=t=in:d=0.4` : '';
  const fadeOut = A.fadeOut ? `,afade=t=out:st=${Math.max(0, dur - 0.6).toFixed(2)}:d=0.6` : '';
  if (hasA) parts.push(`[ac]volume=${vol.toFixed(2)}${fadeIn}${fadeOut}[a0]`);
  else parts.push(`anullsrc=r=48000:cl=mono,atrim=0:${dur.toFixed(2)}[a0]`);
  if (inputs.bgm != null) {
    parts.push(`[${inputs.bgm}:a]volume=${((A.bgmVolume ?? 15) / 100).toFixed(2)},atrim=0:${dur.toFixed(2)},afade=t=out:st=${Math.max(0, dur - 1).toFixed(2)}:d=1,aresample=48000[bgm]`);
    parts.push(`[a0][bgm]amix=inputs=2:duration=first:normalize=0[aout]`);
  } else parts.push(`[a0]anull[aout]`);
  return parts.join(';');
}

async function renderClip(spec, { overlayPng, onProgress, signal, encoderId } = {}) {
  const s = getSettings();
  const info = spec.sourceInfo || (spec.sourceInfo = await probe(spec.segments[0].file || spec.source));
  const work = ensureDir(path.join(paths.tmp, spec.id));
  const args = ['-hide_banner', '-y'];
  for (const seg of spec.segments) args.push('-ss', seg.start.toFixed(3), '-t', (seg.end - seg.start).toFixed(3), '-i', seg.file || spec.source); // seg.file: downloaded section of a remote video
  const inputs = {};
  let idx = spec.segments.length;
  if (overlayPng && fs.existsSync(overlayPng)) { args.push('-i', overlayPng); inputs.overlay = idx++; }
  const A = spec.design.audio || {};
  if (A.bgm && fs.existsSync(A.bgm)) { args.push('-stream_loop', '-1', '-i', A.bgm); inputs.bgm = idx++; }
  if (spec.design.sub?.show !== false && spec.words?.length) {
    fs.writeFileSync(path.join(work, 'subs.ass'), ass.build(spec.words, spec.design.sub || {}, { emotion: spec.emotion, duration: spec.duration }), 'utf8');
    inputs.subs = true;
  }
  if (spec.design.chat?.show && spec.chat?.length) {
    fs.writeFileSync(path.join(work, 'chat.ass'), ass.buildChat(spec.chat, spec.design.chat, spec.duration), 'utf8');
    inputs.chat = true;
  }
  const filter = buildFilter(spec, info, inputs);
  fs.writeFileSync(path.join(work, 'filter.txt'), filter);
  const sys = await system.check();
  const encList = [];
  const first = encoderId ? system.encoderById(encoderId) : sys.encoder;
  encList.push(first);
  if (first.id !== 'libx264') encList.push(system.encoderById('libx264'));
  const threadArgs = s.perfMode === 'light' ? ['-threads', '2', '-filter_complex_threads', '2'] : [];
  ensureDir(path.dirname(spec.file));
  let lastErr;
  for (const enc of encList) {
    const full = [...args, '-filter_complex_script', 'filter.txt', '-map', '[vout]', '-map', '[aout]', ...threadArgs,
      ...enc.args, '-pix_fmt', 'yuv420p', '-r', '30', '-g', '60', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000',
      '-t', spec.duration.toFixed(3), '-movflags', '+faststart', spec.file];
    const t0 = Date.now();
    try {
      await run(paths.ffmpeg, full, {
        cwd: work, signal,
        onStderr: (t) => {
          const m = t.match(/time=(\d+):(\d+):(\d+\.\d+)/);
          if (m && onProgress) onProgress(Math.min(99, ((+m[1] * 3600 + +m[2] * 60 + +m[3]) / spec.duration) * 100));
        },
      });
      spec.encoder = enc.label;
      spec.renderSec = (Date.now() - t0) / 1000;
      lastErr = null;
      break;
    } catch (e) {
      if (signal?.aborted) throw e;
      lastErr = e;
      logger.warn('RENDER', `${enc.label} lỗi, thử lại bằng CPU... (${e.message.slice(0, 200)})`);
    }
  }
  if (lastErr) throw lastErr;
  // thumbnail
  spec.thumb = spec.file.replace(/\.mp4$/i, '.jpg');
  try {
    await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', Math.min(1.5, spec.duration / 3).toFixed(2), '-i', spec.file, '-frames:v', '1', '-vf', 'scale=360:-2', '-q:v', '4', spec.thumb]);
  } catch {}
  try { fs.rmSync(work, { recursive: true, force: true }); } catch {}
  spec.size = fs.statSync(spec.file).size;
  return spec;
}

module.exports = { probe, extractAudio, grabFrame, mapWords, renderClip, camGeometry };
