import { useEffect, useState } from 'react';
import Icon from './Icon.jsx';

export function useNow(active, ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [active, ms]);
  return now;
}

const isFinished = (v) => v.stage === 'Hoàn tất' || !!v.error;

export function fmtClock(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
}
function fmtEta(ms) {
  const s = ms / 1000;
  if (s < 45) return 'dưới 1 phút';
  if (s < 3600) return `~${Math.round(s / 60)} phút`;
  return `~${Math.floor(s / 3600)} giờ ${Math.round((s % 3600) / 60)} phút`;
}

export function jobStats(job, now) {
  const vids = job?.videos || [];
  if (!vids.length) return null;
  const overall = vids.reduce((a, v) => a + (v.error ? 100 : v.progress || 0), 0) / vids.length;
  const finished = vids.filter(isFinished).length;
  const errors = vids.filter((v) => v.error).length;
  const clips = vids.reduce((a, v) => a + (v.done || 0), 0);
  const elapsed = (job.endedAt || now) - (job.startedAt || now);
  // ETA from the observed rate; hidden until there is enough signal to be meaningful.
  const eta = job.running && overall > 3 && elapsed > 8000 ? (elapsed * (100 - overall)) / overall : null;
  return { overall, finished, errors, clips, elapsed, eta, total: vids.length };
}

export function etaText(st) {
  if (!st) return '';
  return st.eta != null ? `còn ${fmtEta(st.eta)}` : 'đang ước tính thời gian...';
}

export function JobSummary({ job }) {
  const now = useNow(job?.running);
  const st = jobStats(job, now);
  if (!st) return null;
  const running = job.running;
  return (
    <div className={'job-sum' + (running ? '' : st.errors ? ' warn' : ' ok')}>
      <div className="row between gap8">
        <b>
          {running ? 'Đang xử lý' : st.errors === st.total ? 'Thất bại' : 'Hoàn tất'}
          <span className="muted"> · {st.finished}/{st.total} video{st.clips ? ` · ${st.clips} short` : ''}{st.errors ? ` · ${st.errors} lỗi` : ''}</span>
        </b>
        <span className="mono job-pct">{st.overall.toFixed(0)}%</span>
      </div>
      <div className="bar big"><i style={{ width: `${st.overall}%` }} /></div>
      <div className="row between small muted">
        <span>Đã chạy {fmtClock(st.elapsed)}</span>
        {running && <span>{etaText(st)}</span>}
      </div>
    </div>
  );
}

function StepChip({ s, now }) {
  if (s.state === 'skip') return null;
  const active = s.state === 'active';
  const secs = active && s.startedAt ? Math.max(0, Math.round((now - s.startedAt) / 1000)) : 0;
  let detail = '';
  if (active) detail = s.estimated ? `${secs}s` : `${Math.floor(s.pct)}%`;
  return (
    <span className={'step ' + s.state} title={s.note || ''}>
      {s.state === 'done' ? <Icon name="check" size={12} stroke={2.6} /> : s.state === 'error' ? <Icon name="x" size={12} stroke={2.6} />
        : active ? <span className="spin" /> : <span className="dot-o" />}
      {s.label}
      {detail && <em>{detail}</em>}
      {s.note && (active || s.state === 'done') && <small>{s.note}</small>}
    </span>
  );
}

export function VideoProgress({ v }) {
  const running = !isFinished(v);
  const now = useNow(running && (v.steps || []).some((s) => s.state === 'active'));
  const act = (v.steps || []).find((s) => s.state === 'active' && s.estimated);
  return (
    <div className="vprog">
      <div className="row gap8">
        <div className={'bar' + (act ? ' striped' : '') + (v.error ? ' err' : '')}><i style={{ width: `${v.error ? 100 : v.progress || 0}%` }} /></div>
        <span className={'mono small vpct' + (v.error ? ' err-text' : v.stage === 'Hoàn tất' ? ' ok-icon' : '')}>{v.error ? 'Lỗi' : `${Math.floor(v.progress || 0)}%`}</span>
      </div>
      {v.error ? <div className="err-text small vprog-err">{v.error}</div>
        : v.steps?.length ? <div className="steps">{v.steps.map((s) => <StepChip key={s.id} s={s} now={now} />)}</div>
          : <div className="muted small">{v.stage}</div>}
    </div>
  );
}

// Compact version for the bottom status bar (visible on every tab).
export function StatusJob({ job }) {
  const now = useNow(job?.running);
  const st = jobStats(job, now);
  if (!job?.running || !st) return <span>Sẵn sàng</span>;
  return (
    <span className="status-job">
      <span className="bar mini"><i style={{ width: `${st.overall}%` }} /></span>
      Đang xử lý {st.finished}/{st.total} video · {st.overall.toFixed(0)}% · {etaText(st)}
    </span>
  );
}
