import { useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';

const LEVEL_CLASS = { info: '', ok: 'ok', warn: 'warn', error: 'err' };

export default function LogPanel({ logs, onClear, toast }) {
  const [onlyErr, setOnlyErr] = useState(false);
  const [big, setBig] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const ref = useRef(null);
  const shown = onlyErr ? logs.filter((l) => l.level === 'error' || l.level === 'warn') : logs;
  useEffect(() => { if (ref.current) ref.current.scrollTop = ref.current.scrollHeight; }, [shown.length, collapsed]);
  const text = () => shown.map((l) => `${l.t}  ${l.tag.padEnd(10)} ${l.msg}`).join('\n');
  return (
    <section className={'log-panel' + (big ? ' big' : '') + (collapsed ? ' collapsed' : '')}>
      <div className="log-head">
        <button className="log-title" onClick={() => setCollapsed(!collapsed)}>
          <Icon name="terminal" size={15} /> Nhật ký xử lý <span className="muted">({logs.length})</span>
          <Icon name="chevronDown" size={14} style={{ transform: collapsed ? 'rotate(180deg)' : '' }} />
        </button>
        <div className="grow" />
        <button className={'link-btn' + (onlyErr ? ' on' : '')} onClick={() => setOnlyErr(!onlyErr)}>Chỉ xem lỗi</button>
        <button className="icon-btn" title="Phóng to" onClick={() => setBig(!big)}><Icon name="expand" /></button>
        <button className="icon-btn" title="Sao chép" onClick={() => { navigator.clipboard.writeText(text()); toast('Đã sao chép nhật ký'); }}><Icon name="copy" /></button>
        <button className="icon-btn" title="Tải file log" onClick={() => window.api.saveLog(text())}><Icon name="download" /></button>
        <button className="icon-btn" title="Xóa nhật ký" onClick={onClear}><Icon name="trash" /></button>
      </div>
      {!collapsed && (
        <div className="log-body" ref={ref}>
          {shown.map((l, i) => (
            <div key={i} className={'log-row ' + (LEVEL_CLASS[l.level] || '')}>
              <span className="log-t">{l.t}</span>
              <span className="log-tag">{l.tag}</span>
              <span className="log-msg">{l.msg}</span>
            </div>
          ))}
          {!shown.length && <div className="muted" style={{ padding: 12 }}>Chưa có nhật ký.</div>}
        </div>
      )}
    </section>
  );
}
