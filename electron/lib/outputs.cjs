// Output manager: list grouped clips, quick re-export, delete.
const fs = require('fs');
const path = require('path');
const { shell } = require('electron');
const { getSettings, logger, paths } = require('./core.cjs');
const render = require('./render.cjs');
const ass = require('./ass.cjs');

function readSpec(json) { try { return JSON.parse(fs.readFileSync(json, 'utf8')); } catch { return null; } }

function list() {
  const root = getSettings().outputDir;
  if (!fs.existsSync(root)) return [];
  const groups = [];
  for (const d of fs.readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const dir = path.join(root, d.name);
    const clips = [];
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      const spec = readSpec(path.join(dir, f));
      if (!spec || !fs.existsSync(path.join(dir, f.replace(/\.json$/, '.mp4')))) continue;
      spec.file = path.join(dir, f.replace(/\.json$/, '.mp4'));
      spec.thumb = spec.file.replace(/\.mp4$/, '.jpg');
      spec.size = fs.statSync(spec.file).size;
      delete spec.words; delete spec.sourceInfo;
      clips.push(spec);
    }
    if (!clips.length) continue;
    clips.sort((a, b) => (b.score || 0) - (a.score || 0));
    const latest = clips.map((c) => c.createdAt || '').sort().pop();
    groups.push({ name: d.name, dir, clips, createdAt: latest });
  }
  groups.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return groups;
}

function getClip(file) {
  const spec = readSpec(file.replace(/\.mp4$/i, '.json'));
  if (!spec) throw new Error('Không đọc được thông tin clip');
  spec.file = file;
  spec.lines = ass.groupLines(spec.words || [], spec.design?.sub?.wordsPerLine || 4).map((l) => ({ s: l.s, e: l.e, text: l.words.map((w) => w.w).join(' ') }));
  return spec;
}

// Rebuild word timings from edited lines.
function applyLines(words, perLine, editedLines) {
  const lines = ass.groupLines(words, perLine);
  const out = [];
  lines.forEach((ln, i) => {
    const txt = editedLines[i] != null ? String(editedLines[i]).trim() : ln.words.map((w) => w.w).join(' ');
    const toks = txt.split(/\s+/).filter(Boolean);
    if (!toks.length) return;
    if (toks.length === ln.words.length) toks.forEach((t, k) => out.push({ ...ln.words[k], w: t }));
    else {
      const s = ln.words[0].s, e = ln.words[ln.words.length - 1].e, d = (e - s) / toks.length;
      toks.forEach((t, k) => out.push({ w: t, s: s + k * d, e: s + (k + 1) * d }));
    }
  });
  return out;
}

async function reexport(file, patch, overlayProvider) {
  const spec = readSpec(file.replace(/\.mp4$/i, '.json'));
  if (!spec) throw new Error('Không tìm thấy dữ liệu clip');
  const missing = (spec.segments || []).map((g) => g.file || spec.source).find((p) => !fs.existsSync(p));
  if (missing) throw new Error('Video gốc đã bị xóa/di chuyển: ' + missing);
  if (patch.title != null) spec.title = patch.title;
  if (patch.caption != null) spec.caption = patch.caption;
  if (patch.design) spec.design = { ...spec.design, ...patch.design };
  if (patch.lines) spec.words = applyLines(spec.words || [], spec.design?.sub?.wordsPerLine || 4, patch.lines);
  if (patch.design?.sub && !patch.lines) {/* style change only */}
  spec.file = file;
  const t0 = Date.now();
  const overlay = overlayProvider ? await overlayProvider(spec.design, spec.title, path.join(paths.tmp, spec.id + '-re.png')) : null;
  const tmpOut = file.replace(/\.mp4$/i, '.tmp.mp4');
  const real = spec.file;
  spec.file = tmpOut;
  await render.renderClip(spec, { overlayPng: overlay });
  fs.renameSync(tmpOut, real);
  const thumbTmp = tmpOut.replace(/\.mp4$/, '.jpg');
  if (fs.existsSync(thumbTmp)) fs.renameSync(thumbTmp, real.replace(/\.mp4$/, '.jpg'));
  spec.file = real; spec.thumb = real.replace(/\.mp4$/, '.jpg');
  if (overlay) try { fs.unlinkSync(overlay); } catch {}
  fs.writeFileSync(real.replace(/\.mp4$/i, '.json'), JSON.stringify(spec, null, 2));
  logger.ok('XUẤT LẠI', `${path.basename(real)} (${((Date.now() - t0) / 1000).toFixed(1)}s · ${spec.encoder})`);
  return true;
}

async function removeClip(file) {
  for (const ext of ['.mp4', '.json', '.jpg']) {
    const f = file.replace(/\.mp4$/i, ext);
    if (fs.existsSync(f)) await shell.trashItem(f);
  }
  logger.info('ĐẦU RA', 'Đã chuyển vào Thùng rác: ' + path.basename(file));
}

async function removeGroup(dir) {
  await shell.trashItem(dir);
  logger.info('ĐẦU RA', 'Đã chuyển nhóm vào Thùng rác: ' + path.basename(dir));
}

module.exports = { list, getClip, reexport, removeClip, removeGroup };
