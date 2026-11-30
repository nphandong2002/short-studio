import Icon from './Icon.jsx';

export function Select({ value, onChange, options, className = '', style }) {
  return (
    <div className={'select ' + className} style={style}>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
      <Icon name="chevronDown" size={14} className="select-caret" />
    </div>
  );
}

export function Field({ label, children, className = '' }) {
  return (
    <label className={'field ' + className}>
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}

export function Toggle({ checked, onChange, label }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle-track"><span className="toggle-thumb" /></span>
      {label && <span>{label}</span>}
    </label>
  );
}

export function Slider({ label, value, min = 0, max = 100, step = 1, onChange, unit = '' }) {
  return (
    <div className="slider">
      <div className="slider-label">{label} ({value}{unit})</div>
      <input type="range" min={min} max={max} step={step} value={value}
        style={{ '--p': `${((value - min) / (max - min)) * 100}%` }}
        onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

export function ColorBtn({ label, value, onChange }) {
  return (
    <label className="btn btn-ghost color-btn">
      <span className="swatch" style={{ background: value }} />
      {label}
      <input type="color" value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} />
    </label>
  );
}

export function Btn({ icon, children, variant = 'ghost', className = '', ...rest }) {
  return (
    <button className={`btn btn-${variant} ${className}`} {...rest}>
      {icon && <Icon name={icon} size={16} />}
      {children}
    </button>
  );
}

export function Modal({ title, onClose, children, width = 560, footer }) {
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ width }}>
        <div className="modal-head">
          <b>{title}</b>
          <button className="icon-btn" onClick={onClose}><Icon name="x" /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export const fmtDur = (s) => {
  s = Math.round(s || 0);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
export const fmtSize = (b) => (b > 1073741824 ? (b / 1073741824).toFixed(2) + ' GB' : (b / 1048576).toFixed(1) + ' MB');
