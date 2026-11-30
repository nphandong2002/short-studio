import { useEffect, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { Btn, Modal, Field, Select, Toggle, fmtDur, fmtSize } from '../components/ui.jsx';
import { mediaUrl, SUB_STYLES } from '../lib/design.js';

function PlayModal({ clip, onClose }) {
  return (
    <Modal title={clip.title} onClose={onClose} width={440}>
      <video className="player" src={mediaUrl(clip.file, clip.createdAtV)} controls autoPlay />
    </Modal>
  );
}

function EditModal({ file, onClose, onDone, toast }) {
  const [clip, setClip] = useState(null);
  const [title, setTitle] = useState('');
  const [caption, setCaption] = useState('');
  const [lines, setLines] = useState([]);
  const [subStyle, setSubStyle] = useState('');
  const [showTitle, setShowTitle] = useState(true);
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    window.api.getClip(file).then((c) => {
      setClip(c); setTitle(c.title || ''); setCaption(c.caption || '');
      setLines(c.lines.map((l) => l.text)); setSubStyle(c.design?.sub?.style || 'karaoke'); setShowTitle(c.design?.title?.show !== false);
    }).catch((e) => { toast(e.message, 'err'); onClose(); });
  }, [file]);
  const save = async () => {
    setBusy(true);
    const t0 = Date.now();
    const timer = setInterval(() => setElapsed((Date.now() - t0) / 1000), 100);
    try {
      await window.api.reexport(file, {
        title, caption, lines,
        design: { sub: { ...clip.design.sub, style: subStyle }, title: { ...clip.design.title, show: showTitle } },
      });
      toast(`Đã xuất lại trong ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      onDone();
    } catch (e) { toast(e.message, 'err'); }
    clearInterval(timer); setBusy(false);
  };
  const rewrite = async () => {
    try { setTitle(await window.api.rewriteTitle(title)); } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <Modal title="Sửa nhanh tiêu đề / phụ đề" onClose={() => !busy && onClose()} width={720}
      footer={<>
        <span className="muted small grow">{busy ? `Đang xuất lại... ${elapsed.toFixed(1)}s` : 'Chỉ render lại đoạn này từ video gốc — không cần chạy AI lại.'}</span>
        <Btn onClick={onClose} disabled={busy}>Hủy</Btn>
        <Btn variant="primary" icon="refresh" onClick={save} disabled={busy || !clip}>{busy ? 'Đang xuất...' : 'Xuất lại'}</Btn>
      </>}>
      {!clip ? <div className="muted">Đang tải...</div> : (
        <div className="edit-grid">
          <div>
            <Field label="Tiêu đề hook">
              <div className="row gap8">
                <input className="input grow" value={title} onChange={(e) => setTitle(e.target.value)} />
                <Btn icon="wand" title="Gemini viết lại" onClick={rewrite}>AI</Btn>
              </div>
            </Field>
            <div className="row gap16" style={{ margin: '10px 0' }}>
              <Toggle checked={showTitle} onChange={setShowTitle} label="Hiện tiêu đề" />
            </div>
            <Field label="Caption đăng bài"><textarea className="input" rows={3} value={caption} onChange={(e) => setCaption(e.target.value)} /></Field>
            <Field label="Kiểu phụ đề"><Select value={subStyle} onChange={setSubStyle} options={SUB_STYLES} /></Field>
          </div>
          <div>
            <div className="field-label">Phụ đề ({lines.length} dòng) — sửa chữ sai chính tả</div>
            <div className="lines-edit">
              {lines.map((l, i) => (
                <div key={i} className="line-row">
                  <span className="mono muted">{fmtDur(clip.lines[i].s)}</span>
                  <input className="input sm" value={l} onChange={(e) => setLines(lines.map((x, j) => (j === i ? e.target.value : x)))} />
                </div>
              ))}
              {!lines.length && <div className="muted small">Clip không có phụ đề.</div>}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

export default function OutputView({ toast, refreshKey }) {
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(null);
  const [editing, setEditing] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [ver, setVer] = useState(Date.now());
  const load = async () => {
    setLoading(true);
    try { setGroups(await window.api.listOutputs()); setVer(Date.now()); } catch (e) { toast(e.message, 'err'); }
    setLoading(false);
  };
  useEffect(() => { load(); }, [refreshKey]);
  const total = groups.reduce((a, g) => a + g.clips.length, 0);
  const copyCaption = (c) => {
    navigator.clipboard.writeText([c.title, c.caption, (c.hashtags || []).join(' ')].filter(Boolean).join('\n\n'));
    toast('Đã sao chép caption');
  };
  const doConfirm = async () => {
    const c = confirm; setConfirm(null);
    try { c.group ? await window.api.removeGroup(c.dir) : await window.api.removeClip(c.file); load(); } catch (e) { toast(e.message, 'err'); }
  };

  return (
    <div className="view">
      <div className="row between" style={{ marginBottom: 14 }}>
        <div>
          <h2 className="page-title">Video đã xuất ({total})</h2>
          <p className="muted">Phát trực tiếp, sửa nhanh tiêu đề / phụ đề &amp; xuất lại tức thì, sao chép Caption hoặc xóa file</p>
        </div>
        <Btn icon="refresh" onClick={load} disabled={loading}>{loading ? 'Đang tải...' : 'Làm mới'}</Btn>
      </div>
      {!groups.length && !loading && (
        <div className="empty card"><Icon name="folderOut" size={34} /><b>Chưa có video nào</b><span>Vào Tạo Short để bắt đầu biến video dài thành short viral.</span></div>
      )}
      {groups.map((g) => (
        <section key={g.dir} className="card group">
          <div className="card-head">
            <div>
              <h3 className="ellipsis">{g.name}</h3>
              <p>{g.clips.length} video short · {g.createdAt ? new Date(g.createdAt).toLocaleString('vi-VN') : ''}</p>
            </div>
            <div className="row gap8">
              <span className="pill">{g.clips.length} short</span>
              <Btn icon="folder" onClick={() => window.api.openPath(g.dir)}>Thư mục</Btn>
              <Btn icon="trash" variant="danger-ghost" onClick={() => setConfirm({ group: true, dir: g.dir, name: g.name })}>Xóa nhóm</Btn>
            </div>
          </div>
          <div className="clip-grid">
            {g.clips.map((c) => (
              <div key={c.file} className="clip">
                <div className="clip-thumb" onClick={() => setPlaying({ ...c, createdAtV: ver })}>
                  <img src={mediaUrl(c.thumb, ver)} loading="lazy" />
                  <span className="badge tl mono">{fmtDur(c.duration)}</span>
                  <span className="badge tr"><Icon name="fire" size={12} /> {c.score}</span>
                  <span className="play-fab"><Icon name="play" size={22} /></span>
                </div>
                <div className="clip-info">
                  <b title={c.title}>{c.title}</b>
                  <span className="mono muted small">{fmtDur(c.duration)} · {fmtSize(c.size)}{c.segments?.length > 1 ? ` · ghép ${c.segments.length} đoạn` : ''}</span>
                </div>
                <div className="clip-actions">
                  <button title="Xem" onClick={() => setPlaying({ ...c, createdAtV: ver })}><Icon name="play" size={14} /></button>
                  <button title="Sửa nhanh & xuất lại" onClick={() => setEditing(c.file)}><Icon name="edit" size={14} /></button>
                  <button title="Sao chép caption" onClick={() => copyCaption(c)}><Icon name="copy" size={14} /></button>
                  <button title="Mở vị trí file" onClick={() => window.api.showItem(c.file)}><Icon name="folder" size={14} /></button>
                  <button title="Xóa" className="danger" onClick={() => setConfirm({ file: c.file, name: c.title })}><Icon name="trash" size={14} /></button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
      {playing && <PlayModal clip={playing} onClose={() => setPlaying(null)} />}
      {editing && <EditModal file={editing} toast={toast} onClose={() => setEditing(null)} onDone={() => { setEditing(null); load(); }} />}
      {confirm && (
        <Modal title="Xác nhận xóa" onClose={() => setConfirm(null)} width={420}
          footer={<><Btn onClick={() => setConfirm(null)}>Hủy</Btn><Btn variant="danger" icon="trash" onClick={doConfirm}>Chuyển vào Thùng rác</Btn></>}>
          <p>{confirm.group ? 'Xóa toàn bộ nhóm' : 'Xóa clip'} <b>{confirm.name}</b>? File sẽ được chuyển vào Thùng rác (có thể khôi phục).</p>
        </Modal>
      )}
    </div>
  );
}
