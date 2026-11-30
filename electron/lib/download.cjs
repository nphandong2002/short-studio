// HTTP download with progress + redirects (Node fetch streams).
const fs = require('fs');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

async function download(url, dest, onProgress, signal) {
  const res = await fetch(url, { redirect: 'follow', signal, headers: { 'User-Agent': 'ShortStudio/1.0' } });
  if (!res.ok) throw new Error(`Tải thất bại HTTP ${res.status}: ${url}`);
  const total = Number(res.headers.get('content-length')) || 0;
  let got = 0, last = 0;
  const tmp = dest + '.part';
  const body = Readable.fromWeb(res.body);
  body.on('data', (c) => {
    got += c.length;
    const now = Date.now();
    if (onProgress && now - last > 250) { last = now; onProgress(got, total); }
  });
  await pipeline(body, fs.createWriteStream(tmp));
  fs.renameSync(tmp, dest);
  onProgress && onProgress(total || got, total || got);
  return dest;
}

module.exports = { download };
