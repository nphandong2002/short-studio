import { useEffect, useState } from 'react';
import Icon from './Icon.jsx';
import { Btn, Select } from './ui.jsx';

const QUALITIES = [{ id: '720', name: '720p' }, { id: '1080', name: '1080p' }, { id: 'best', name: 'Cao nhất' }];

export const parseLinks = (text) => [...new Set(text.split(/\s+/).map((s) => s.trim()).filter((s) => /^https?:\/\/\S+\.\S+/i.test(s)))];

// Paste YouTube / TikTok / Facebook / Instagram links → download with yt-dlp → add to the input list.
export default function LinkInput({ settings, saveSettings, onFiles, disabled, toast }) {
  const [text, setText] = useState('');
  const [rows, setRows] = useState([]); // {url, status, pct, speed, size, error, done}
  const busy = rows.some((r) => !r.done && !r.error);
  const quality = settings.linkQuality || '1080';

  useEffect(() => window.api.on('url:progress', (p) => {
    setRows((rs) => rs.map((r) => (r.url === p.url && !r.done ? { ...r, ...p } : r)));
  }), []);

  const start = async () => {
    const links = parseLinks(text);
    if (!links.length) return toast('Dán link video hợp lệ (bắt đầu bằng https://)', 'err');
    setText('');
    const fresh = links.filter((u) => !rows.some((r) => r.url === u && !r.error));
    setRows((rs) => [...rs.filter((r) => !fresh.includes(r.url)), ...fresh.map((url) => ({ url, status: 'Chờ tải', pct: 0 }))]);
    for (const url of fresh) {
      setRows((rs) => rs.map((r) => (r.url === url ? { ...r, status: 'Đang chuẩn bị' } : r)));
      try {
        const files = await window.api.downloadUrl(url, quality);
        onFiles(files);
        setRows((rs) => rs.map((r) => (r.url === url ? { ...r, done: true, pct: 100, status: files.length > 1 ? `Xong · ${files.length} video` : 'Xong · ' + files[0].split(/[\\/]/).pop() } : r)));
      } catch (e) {
        if (/hủy/i.test(e.message)) {
          // stop the whole queue: current + waiting links
          setRows((rs) => rs.map((r) => (!r.done && !r.error ? { ...r, error: 'Đã hủy tải' } : r)));
          break;
        }
        setRows((rs) => rs.map((r) => (r.url === url ? { ...r, error: e.message } : r)));
      }
    }
  };
  const stop = () => {
    setRows((rs) => rs.map((r) => (!r.done && !r.error && r.status !== 'Chờ tải' ? { ...r, status: 'Đang dừng...', speed: '' } : r)));
    window.api.cancelDownload();
  };

  return (
    <div className="link-box">
      <div className="row gap8">
        <div className="link-input">
          <Icon name="link" size={16} />
          <input value={text} disabled={disabled} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !busy && start()}
            placeholder="Dán link YouTube / TikTok / Facebook / Instagram (video hoặc playlist, nhiều link cách nhau dấu cách)" />
        </div>
        <Select value={quality} onChange={(v) => saveSettings({ linkQuality: v })} options={QUALITIES} style={{ width: 130 }} />
        {busy
          ? <Btn icon="stop" variant="danger-ghost" onClick={stop}>Dừng tải</Btn>
          : <Btn icon="download" variant="primary" onClick={start} disabled={disabled || !text.trim()}>Tải về</Btn>}
      </div>
      {rows.length > 0 && (
        <div className="dl-list">
          {rows.map((r) => (
            <div key={r.url} className="dl-row">
              <Icon name={r.error ? 'x' : r.done ? 'checkCircle' : 'download'} size={14} className={r.error ? 'err-text' : r.done ? 'ok-icon' : 'muted'} />
              <span className="dl-url" title={r.url}>{r.url}</span>
              {r.error ? <span className="err-text dl-status" title={r.error}>{r.error}</span> : (
                <span className={'dl-status' + (r.done ? ' ok-icon' : '')} title={r.status}>
                  {r.status}{!r.done && r.pct > 0 ? ` · ${r.pct.toFixed(0)}%` : ''}{!r.done && r.speed ? ` · ${r.speed}` : ''}{!r.done && r.size ? ` · ${r.size}` : ''}
                  {!r.done && <span className="bar"><i style={{ width: `${r.pct || 0}%` }} /></span>}
                </span>
              )}
              {(r.done || r.error) && <button className="icon-btn sm" onClick={() => setRows(rows.filter((x) => x !== r))}><Icon name="x" size={13} /></button>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
