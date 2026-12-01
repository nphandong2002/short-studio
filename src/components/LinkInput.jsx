import { useEffect, useState } from 'react';
import Icon from './Icon.jsx';
import { Btn, Select, Toggle } from './ui.jsx';

const QUALITIES = [{ id: '720', name: '720p' }, { id: '1080', name: '1080p' }, { id: 'best', name: 'Cao nhất' }];

export const parseLinks = (text) => [...new Set(text.split(/\s+/).map((s) => s.trim()).filter((s) => /^https?:\/\/\S+\.\S+/i.test(s)))];

// Paste YouTube / TikTok / Facebook / Instagram links → download with yt-dlp → add to the input list.
const fmtLen = (t) => (t ? `${Math.floor(t / 3600) ? Math.floor(t / 3600) + ':' : ''}${String(Math.floor((t % 3600) / 60)).padStart(Math.floor(t / 3600) ? 2 : 1, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}` : '');

// Two modes:
//  analyze  → AI reads the link (captions / chat / Gemini watching) and only the chosen parts get downloaded
//  download → download the whole video first (works for any site)
export default function LinkInput({ settings, saveSettings, onFiles, onRemote, disabled, toast }) {
  const [text, setText] = useState('');
  const [rows, setRows] = useState([]); // {url, status, pct, speed, size, error, done}
  const busy = rows.some((r) => !r.done && !r.error);
  const quality = settings.linkQuality || '1080';
  const mode = settings.linkMode || 'download';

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
      setRows((rs) => rs.map((r) => (r.url === url ? { ...r, status: mode === 'analyze' ? 'Đang đọc thông tin link' : 'Đang chuẩn bị' } : r)));
      if (mode === 'analyze') {
        try {
          const entries = await window.api.expandUrl(url);
          onRemote(entries);
          const one = entries.length === 1 ? entries[0] : null;
          setRows((rs) => rs.map((r) => (r.url === url ? { ...r, done: true, pct: 100, status: one ? `Đã thêm · ${one.title}${one.duration ? ' · ' + fmtLen(one.duration) : ''}` : `Đã thêm ${entries.length} video từ playlist` } : r)));
        } catch (e) { setRows((rs) => rs.map((r) => (r.url === url ? { ...r, error: e.message.split('|').pop().trim() } : r))); }
        continue;
      }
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
        <div className="seg link-mode">
          <button className={mode === 'download' ? 'on' : ''} onClick={() => saveSettings({ linkMode: 'download' })} title="Tải nguyên video về máy (kèm phụ đề + chat) — dùng được cả Tự chỉnh và AI">Tải cả video</button>
          <button className={mode === 'analyze' ? 'on' : ''} onClick={() => saveSettings({ linkMode: 'analyze' })} title="Chỉ cho AI tự cắt: AI đọc phụ đề qua link, chỉ tải các đoạn được chọn">AI cắt qua link</button>
        </div>
        <Select value={quality} onChange={(v) => saveSettings({ linkQuality: v })} options={QUALITIES} style={{ width: 120 }} />
        {busy && mode === 'download'
          ? <Btn icon="stop" variant="danger-ghost" onClick={stop}>Dừng tải</Btn>
          : <Btn icon={mode === 'analyze' ? 'plus' : 'download'} variant="primary" onClick={start} disabled={disabled || busy || !text.trim()}>{mode === 'analyze' ? 'Thêm link' : 'Tải về'}</Btn>}
      </div>
      {mode === 'download' && (
        <div className="row gap16 link-opts">
          <span className="muted small">Tải video về máy rồi tự cắt trên timeline hoặc để AI cắt. Phụ đề và chat replay được lưu cạnh file video.</span>
          <div className="grow" />
          <Toggle checked={settings.dlSubs !== false} onChange={(v) => saveSettings({ dlSubs: v })} label="Kèm phụ đề" />
          <Toggle checked={settings.dlChat !== false} onChange={(v) => saveSettings({ dlChat: v })} label="Kèm chat replay (stream)" />
        </div>
      )}
      {mode === 'analyze' && (
        <div className="row gap16 link-opts">
          <span className="muted small">Chỉ dùng với "AI tự cắt": AI đọc phụ đề YouTube (hoặc Gemini xem qua link) → chỉ tải đúng các đoạn được chọn. Hợp với stream dài nhiều giờ.</span>
          <div className="grow" />
          <Toggle checked={!!settings.useChat} onChange={(v) => saveSettings({ useChat: v })} label="Dùng chat replay của stream (chậm hơn)" />
        </div>
      )}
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
